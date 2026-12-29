/**
 * Live turn execution, SSE handle registration, and post-turn settlement
 * (persistence, usage, Sky extraction, parked dismissal, background compaction,
 * and auto-titling) extracted from `src/server/chat-handler.ts`.
 */
import type { AgentBuildOptions, TeachingAgent } from "../agent/teacher-agent.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import { isSubscriptionProvider } from "../agent/subscription-connections.ts";
import { nativeSubscriptionError } from "../agent/subscription-stream.ts";
import { chatGPTStreamError } from "../agent/chatgpt-stream.ts";
import type { SubscriptionRequestCycle } from "../agent/subscription-request-cycle.ts";
import type { ExtractionPipeline } from "../agent/subagents/extraction.ts";
import type { CallUsage, ChatRecord } from "../core/contracts.ts";
import { sessionModeWritesToSky } from "../core/session-modes.ts";
import { sanitizeClassifiedProviderError } from "../core/provider-errors.ts";
import type { TurnInput } from "../core/input-events.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { extractionEnabled, resolveConversationSpec } from "../core/settings-resolution.ts";
import {
	noteSteersDurable,
	reconcileUserSteers,
	registerLiveAgent,
	settleSteers,
	unregisterLiveAgent,
} from "./jobs.ts";
import { runPiTurn } from "./pi/ui-stream.ts";
import { collectToolCallIds } from "./pi/call-ids.ts";
import { providerEventNote } from "../agent/provider-events.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import type { TurnPreparation } from "./turn-preparation.ts";
import { applyParkedDismissal } from "./dismissal-park.ts";
import { dispatchPostTurnHooks, registerPostTurnHook, type PostTurnEvent, type PostTurnHook } from "./post-turn-hooks.ts";
import { registerTurn, rememberTurnFailure } from "./turn-runs.ts";
import { persistTurn, triggerExtraction, TurnPersistenceError } from "./turn-service.ts";
import { evaluatePlanCompletion } from "../core/contracts/plan.ts";
import { emit } from "../core/events.ts";
import { newCurriculumContextMessage } from "../core/native-messages.ts";
import { kickAutoTitle } from "./auto-title.ts";
import { effectiveThresholdTokens, kickCompaction } from "./compaction.ts";
import { awaitActiveCorpusCompilations } from "./corpus-compiler.ts";
import { buildLiveCurriculumContextForChat } from "./curriculum-delta.ts";
import { buildFreshGraphContext } from "./graph.ts";
import { contextLimitForModel } from "./model-catalog.ts";
import {
	compactionKindFor,
	connectionBackgroundAllowed,
	measureAgentPrefixTokens,
} from "./turn-dispatch.ts";
import { computeTurnCacheMetrics, formatTurnCacheLogLine } from "../core/cache-metrics.ts";

export function settlementErrorText(error: unknown): string {
	return error instanceof TurnPersistenceError ? error.message : "An error occurred.";
}

export {
	dispatchPostTurnHooks,
	registerPostTurnHook,
	type PostTurnEvent,
	type PostTurnHook,
};

export async function launchRegisteredTurn(params: {
	chatId: string;
	initialRecord: ChatRecord;
	record: ChatRecord;
	effective: ReturnType<typeof effectiveSettings>;
	input: TurnInput;
	appends: readonly LhMessage[];
	merged: readonly LhMessage[];
	agentMessages: readonly LhMessage[];
	stagedAutomatic: boolean;
	getPersistBaseCount: () => number;
	conversation: { provider: string; id: string };
	modelId: string;
	steps: CallUsage[];
	turnUsageId: string;
	requestCycle?: SubscriptionRequestCycle;
	tentativeSideIds: ReadonlySet<string>;
	admittedSideIds: ReadonlySet<string>;
	hasPendingSideBudgetError: () => boolean;
	constructed: TeachingAgent;
	measuredPrefixTokens?: number;
	agentOpts: AgentBuildOptions;
	preparation?: TurnPreparation;
	extraction: ExtractionPipeline;
	releaseOwnership: () => void;
	onHandedOff: () => void;
}): Promise<Response> {
	const {
		chatId,
		initialRecord,
		record,
		effective,
		input,
		appends,
		merged,
		agentMessages,
		stagedAutomatic,
		getPersistBaseCount,
		conversation,
		modelId,
		steps,
		turnUsageId,
		requestCycle,
		tentativeSideIds,
		admittedSideIds,
		hasPendingSideBudgetError,
		constructed,
		measuredPrefixTokens,
		agentOpts,
		preparation,
		extraction,
		releaseOwnership,
		onHandedOff,
	} = params;

	registerLiveAgent(
		chatId,
		constructed,
		input.type !== "steers" && input.type !== "continue",
		input.type === "steers" ? new Set(appends.map((message) => message.id)) : undefined,
	);
	providerEventNote(chatId, "turn", `run start (base: ${agentMessages.length} messages)`);

	const kickAutoTitleForTurn = (targetRecord: ChatRecord) => {
		if (process.env.NODE_ENV === "test") return;
		kickAutoTitle(chatId, initialRecord.title, () => {
			const fresh = effectiveSettings();
			if (!fresh.general.autoTitle) return null;
			const titlerSpec = fresh.agent.models.titler;
			const conversationSpec = resolveConversationSpec(targetRecord.settings, fresh.models.strong);
			const candidates = [
				...(titlerSpec ? [{ spec: titlerSpec, slot: "cheap" as const }] : []),
				...(conversationSpec &&
				(!titlerSpec ||
					conversationSpec.provider !== titlerSpec.provider ||
					conversationSpec.id !== titlerSpec.id)
					? [{ spec: conversationSpec, slot: "strong" as const }]
					: []),
			];
			const built: PiEngine[] = [];
			for (const candidate of candidates) {
				if (!connectionBackgroundAllowed(candidate.spec.provider)) continue;
				try {
					built.push(
						piEngineForSpec(
							{ ...candidate.spec, thinkingLevel: "off" },
							true,
							undefined,
							// One-shot auto-title never gets a cache read — force "none" to avoid wasted write surcharge.
							() => "none",
						),
					);
				} catch {
					// Try next candidate spec.
				}
			}
			if (built.length === 0) {
				console.warn(`[chat ${chatId}] auto-title skipped: no background-permitted model engine available`);
				return null;
			}
			const isArchitectTitleLocked = (cid: string): boolean => {
				const curr = stores.curriculumStore.getCurriculumByArchitectChatId(cid);
				if (!curr) return false;
				if (stores.curriculumStore.isTitleUserLocked?.(curr.id)) return true;
				if (curr.status !== "draft") return true;
				const trimmedTitle = curr.title.trim();
				if (trimmedTitle !== "" && trimmedTitle !== "New curriculum") return true;
				const snap = stores.curriculumStore.getCurriculumSnapshot(curr.id);
				return (snap?.units.length ?? 0) > 0;
			};
			return {
				chatStore: stores.chatStore,
				engine: built[0]!,
				...(built[1] ? { fallbackEngine: built[1] } : {}),
				isTitleLocked: isArchitectTitleLocked,
				onRenamed: (cid, cleanTitle) => {
					const curr = stores.curriculumStore.getCurriculumByArchitectChatId(cid);
					if (!curr || isArchitectTitleLocked(cid)) return;
					stores.curriculumStore.updateCurriculumMeta(curr.id, { title: cleanTitle }, { lockTitle: false });
					emit("curriculum-changed", { curriculumId: curr.id });
				},
			};
		});
	};

	const handle = runPiTurn({
		agent: constructed,
		requestCycle,
		beforeCycle: () => {
			for (const message of agentOpts.contextUpdates!(constructed.state.messages)) constructed.steer(message);
		},
		...(process.env.LH_UPDATE_FLUSH_MS ? { updateFlushMs: Number(process.env.LH_UPDATE_FLUSH_MS) } : {}),
		usedToolCallIds: new Set(collectToolCallIds(merged)),
		onError: (error) => {
			if (conversation.provider === "chatgpt") return chatGPTStreamError(String(error));
			if (isSubscriptionProvider(conversation.provider)) return nativeSubscriptionError(conversation.provider, String(error));
			console.error(`[chat ${chatId}] turn error:`, error);
			return sanitizeClassifiedProviderError(error) ?? "An error occurred.";
		},
		onSettleError: settlementErrorText,
		onSettleFailure: (error, reportedErrorText) => {
			if (preparation && !preparation.isCurrent()) return;
			rememberTurnFailure(chatId, reportedErrorText ?? settlementErrorText(error));
			try {
				applyParkedDismissal(stores.chatStore, chatId);
			} catch (dismissalError) {
				console.error(`[chat ${chatId}] parked dismissal failed:`, dismissalError);
			} finally {
				unregisterLiveAgent(chatId);
				releaseOwnership();
			}
			const persisted = stores.chatStore.getChat(chatId)?.messages ?? [];
			reconcileUserSteers(chatId, persisted);
			settleSteers(chatId, persisted, true, constructed);
		},
		onFinish: (turnMessages, isAborted) => {
			if (preparation && !preparation.isCurrent()) return;
			const admittedMessages = turnMessages.filter(
				(message) => !tentativeSideIds.has((message as LhMessage).id) || admittedSideIds.has((message as LhMessage).id),
			);
			const stamped = persistTurn(stores.chatStore, chatId, getPersistBaseCount(), admittedMessages, isAborted);
			const settledRecord = stores.chatStore.getChat(chatId);
			noteSteersDurable(chatId, settledRecord?.messages ?? stamped);
			dispatchPostTurnHooks({
				chatId,
				kind: settledRecord?.kind ?? record.kind,
				record: settledRecord,
				stamped,
				isAborted,
			});

			const response = stamped.find((m) => (m as { role?: string }).role === "assistant");
			if (response && steps.length > 0) {
				stores.chatStore.appendTurnUsage(chatId, {
					id: turnUsageId,
					messageId: response.id,
					at: new Date().toISOString(),
					model: modelId,
					steps,
				});
				if (process.env.NODE_ENV !== "test") {
					const cacheLog = formatTurnCacheLogLine(chatId, modelId, computeTurnCacheMetrics(steps));
					if (cacheLog) console.info(cacheLog);
				}
			}

			if ((!requestCycle || requestCycle.dispatched) && sessionModeWritesToSky(record.kind) && extractionEnabled(effective.graph)) {
				const lessonJustCompleted =
					settledRecord?.kind !== "practice" &&
					Boolean(settledRecord?.tree) &&
					evaluatePlanCompletion(settledRecord?.tree, settledRecord?.messages ?? []).complete;
				triggerExtraction(stores, extraction, chatId, effective.graph.extractionChunkTokens, {
					flush: lessonJustCompleted,
				});
			}

			applyParkedDismissal(stores.chatStore, chatId);
			unregisterLiveAgent(chatId);
			releaseOwnership();
			settleSteers(chatId, stamped, false, constructed);
			reconcileUserSteers(chatId, stamped);

			if (process.env.NODE_ENV !== "test" && !hasPendingSideBudgetError() && (!requestCycle || requestCycle.dispatched)) {
				kickCompaction(() => {
					const fresh = effectiveSettings();
					const freshRecord = settledRecord ?? stores.chatStore.getChat(chatId);
					if (!freshRecord) return null;
					const spec = resolveConversationSpec(freshRecord.settings, fresh.models.strong);
					if (!spec || !connectionBackgroundAllowed(spec.provider)) return null;
					let kickEngine: PiEngine;
					try {
						// Compaction is a 1-shot non-reusable summary call — force "none" to avoid wasted cache-write surcharge.
						kickEngine = piEngineForSpec(spec, true, undefined, () => "none");
					} catch {
						return null;
					}
					const kickModelId = `${kickEngine.model.provider}:${kickEngine.model.id}`;
					const kickUnitLink = stores.curriculumStore.getUnitSessionByChatId(chatId);
					return {
						chatStore: stores.chatStore,
						engine: kickEngine,
						canStart: () => !isTurnRunning(chatId) && connectionBackgroundAllowed(spec.provider),
						modelId: kickModelId,
						kind: compactionKindFor(freshRecord, kickUnitLink),
						includeReasoning: fresh.compaction.includeReasoning,
						thresholdTokens: effectiveThresholdTokens(
							fresh.compaction?.thresholdTokens,
							contextLimitForModel(kickEngine.model.provider, kickEngine.model.id) ?? undefined,
						),
						systemPromptTokens: measuredPrefixTokens ?? measureAgentPrefixTokens(constructed),
						buildFreshCurriculumContext: () => buildLiveCurriculumContextForChat(chatId, freshRecord),
						buildFreshGraphContext: (msgs) => buildFreshGraphContext(msgs),
					};
				}, chatId);

				// Idempotent fallback for attachment-only opening prompts or transient
				// t=0 failures; O(1) no-op once t=0 auto-title has run or is in flight.
				kickAutoTitleForTurn(settledRecord ?? record);
			}
		},
	});

	if (preparation) preparation.handoff(handle);
	else registerTurn(chatId, handle);
	onHandedOff();

	// Single consistent t=0 auto-title launch: runs in parallel with Turn 1
	// immediately after the learner's opening prompt is persisted.
	if (!stagedAutomatic) {
		kickAutoTitleForTurn(record);
	}

	if (stagedAutomatic && requestCycle && !(await requestCycle.admission)) {
		return Response.json({ error: "Automatic follow-up remains deferred in its queue." }, { status: 403 });
	}
	return Response.json({ ok: true });
}

export const ARCHITECT_COMPILE_BARRIER_TIMEOUT_MS = 25_000;
const ARCHITECT_COMPILE_BARRIER_LABEL = "Reading and indexing attached materials…";

/**
 * Post-ACK Turn-1 Architect compile-readiness barrier (`AH-4` — preserves `B4` immediate HTTP 200 ACK).
 * Runs strictly detached after `POST /api/chat` returns `{ ok: true }`, wired to `preparation.signal`
 * so `Stop` (`abortTurn`) cancels cleanly and releases ownership with zero lock leaks.
 */
export function launchDeferredArchitectCompileBarrier(params: {
	chatId: string;
	activeSourceIds: readonly string[];
	preparation: TurnPreparation;
	timeoutMs?: number;
	releaseOwnership: () => void;
	launchTurn: (
		updatedRecord: ChatRecord,
		stampedMerged: readonly LhMessage[],
		onHandedOff: () => void,
	) => Promise<unknown>;
}): void {
	const {
		chatId,
		activeSourceIds,
		preparation,
		timeoutMs = ARCHITECT_COMPILE_BARRIER_TIMEOUT_MS,
		releaseOwnership,
		launchTurn,
	} = params;

	void (async () => {
		let barrierHandedOff = false;
		const activityId = `corpus-compile-barrier-${Date.now()}`;
		let activitySettled = false;
		const settleActivity = (status: "done" | "error") => {
			if (activitySettled) return;
			activitySettled = true;
			emit("turn-activity", {
				chatId,
				id: activityId,
				kind: "indexing",
				name: ARCHITECT_COMPILE_BARRIER_LABEL,
				status,
			});
		};

		try {
			emit("turn-activity", {
				chatId,
				id: activityId,
				kind: "indexing",
				name: ARCHITECT_COMPILE_BARRIER_LABEL,
				status: "running",
			});

			await awaitActiveCorpusCompilations(activeSourceIds, {
				timeoutMs,
				signal: preparation.signal,
			});

			if (preparation.signal.aborted || !preparation.isCurrent()) {
				settleActivity("error");
				return;
			}
			settleActivity("done");

			const latestRecord = stores.chatStore.getChat(chatId);
			if (!latestRecord || !preparation.isCurrent()) return;

			const initialArchCtx: LhMessage[] = [];
			if (!latestRecord.messages.some((m) => m.role === "custom" && m.customType === "curriculum-context")) {
				const liveArchCtx = buildLiveCurriculumContextForChat(chatId, latestRecord);
				if (liveArchCtx) {
					initialArchCtx.push(newCurriculumContextMessage(liveArchCtx.content, liveArchCtx.details));
				}
			}

			const stampedMerged =
				initialArchCtx.length > 0 ? [...initialArchCtx, ...latestRecord.messages] : [...latestRecord.messages];
			if (initialArchCtx.length > 0) {
				stores.chatStore.saveMessages(chatId, stampedMerged);
				noteSteersDurable(chatId, stampedMerged);
			}

			const updatedRecord = stores.chatStore.getChat(chatId) ?? { ...latestRecord, messages: stampedMerged };
			if (preparation.signal.aborted || !preparation.isCurrent()) return;

			await launchTurn(updatedRecord, stampedMerged, () => {
				barrierHandedOff = true;
			});
		} catch (err) {
			settleActivity("error");
			if (!preparation.signal.aborted) {
				console.error(`[chat ${chatId}] Turn-1 compile barrier launch failed:`, err);
				rememberTurnFailure(chatId, "Failed to start the turn");
			}
		} finally {
			settleActivity(preparation.signal.aborted ? "error" : "done");
			if (!barrierHandedOff) {
				try {
					if (preparation.isCurrent()) applyParkedDismissal(stores.chatStore, chatId);
				} catch (dismissalError) {
					console.error(`[chat ${chatId}] parked dismissal failed:`, dismissalError);
				} finally {
					if (preparation.isCurrent()) unregisterLiveAgent(chatId);
					releaseOwnership();
				}
			}
		}
	})();
}
