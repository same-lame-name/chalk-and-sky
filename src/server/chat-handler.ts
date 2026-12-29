/**
 * Turn composition root (`handleChatRequest` / `handleChatInput`), wiring
 * `jobRunner`, `extraction`, preflight/dispatch (`turn-dispatch.ts`), and
 * live turn execution/settlement (`turn-stream.ts`).
 */
import type { Usage } from "@earendil-works/pi-ai";
import type { AgentBuildOptions, TeachingAgent } from "../agent/teacher-agent.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { connectionScopeCurrent, isSubscriptionProvider } from "../agent/subscription-connections.ts";
import { SubscriptionRequestCycle, type SubscriptionDispatchLifecycle } from "../agent/subscription-request-cycle.ts";
import {
	asAgentMessages,
	hasProbeDone,
	hasUnresolvedQuestion,
	pendingPluginQuestionOf,
	pluginQuestionCallsOf,
	questionCallsOf,
	reconstructRequestCause,
	type LhMessage,
} from "../core/native-messages.ts";
import { createJobRunner } from "../agent/subagents/runner.ts";
import { createExtractionPipeline } from "../agent/subagents/extraction.ts";
import {
	deliverJobResult,
	noteSteersDurable,
	restoreUncommittedAutomatic,
	setJobRespawn,
	setTurnRunner,
	unregisterLiveAgent,
} from "./jobs.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { getPluginAgentContributions, getPluginHost, resolveSessionModeGate } from "./plugins.ts";
import {
	preparePluginQuestionSubmission,
	reconcilePluginQuestionCompatibility,
	type QuestionTypeResolver,
} from "./plugin-questions.ts";
import { searchProvider } from "./search.ts";
import { submissionImagePolicyKey } from "./submission-images.ts";
import {
	preparePluginProblemSubmission,
	requirePluginProblemTarget,
	type ProblemTypeResolver,
} from "./plugin-problems.ts";
import { providerKeyPresent } from "./keys.ts";
import { CLAUDE_CODE_PROVIDER } from "../core/contracts/claude-code.ts";
import { ANTIGRAVITY_PROVIDER } from "../core/contracts/antigravity.ts";
import { ensureAntigravityCatalogLoaded } from "./antigravity.ts";
import { resolvePersona } from "../core/personas.ts";
import { resolveConversationSpec } from "../core/settings-resolution.ts";
import { modelsNotConfigured, providerKeyMissing as providerKeyMissingEnvelope } from "../core/settings.ts";
import { beginTurn, endTurn, isTurnRunning } from "./turn-liveness.ts";
import { claimPreparingTurn, type TurnPreparation } from "./turn-preparation.ts";
import { applyParkedDismissal } from "./dismissal-park.ts";
import { sideConversationEntries } from "../core/side-chat.ts";
import { sideChats, type SideChatService } from "./side-chat.ts";
import { SIDE_CONTEXT_BUDGET_ERROR, sideBudgetRetryDrops, sideContextWindow } from "./side-context-budget.ts";
import { rememberTurnFailure, settledTurnResponse, unregisterTurn } from "./turn-runs.ts";
import { samePluginQuestionOccurrence } from "../core/plugin-questions.ts";
import { compactionInFlight, effectiveThresholdTokens, ensureCompacted, projectedContextTokens } from "./compaction.ts";
import { COMPACTION_RESERVE_TOKENS } from "../core/compaction.ts";
import { contextLimitForModel, refreshConnectionCatalog } from "./model-catalog.ts";
import { emit } from "../core/events.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";
import {
	assertNativeSubmissionTarget,
	assertPluginQuestionInputAllowed,
	ChatInputError,
	inputAppends,
	parseChatInput,
	questionRecoveryAppends,
	retryDrops,
	type TurnInput,
} from "../core/input-events.ts";
import { steerDelivered, type CallUsage, type ChatRecord } from "../core/contracts.ts";
import { corpusCompilationStatuses } from "./corpus-compiler.ts";
import {
	buildPromptCompositionContext,
	compactionKindFor,
	connectionBackgroundAllowed,
	constructSessionAgent,
	estimatePreConstructPrefixTokens,
	measureAgentPrefixTokens,
	prepareTurnInputImages,
	resolveConversationEngines,
	resolveCorpusPdfSource,
	resolveEngine,
	resolveStageProvider,
	retentionForSlot,
} from "./turn-dispatch.ts";
import { persistJobBriefToChatCorpus } from "./job-brief-corpus.ts";
import { embeddingService, formatSkyNodeEmbeddingText } from "./embeddings.ts";
import { enquiryService } from "./enquiry.ts";
import { buildFreshGraphContext, searchLiveCanonicalSkyVectors } from "./graph.ts";
import { launchDeferredArchitectCompileBarrier, launchRegisteredTurn } from "./turn-stream.ts";
import { dispatchPostTurnHooks } from "./post-turn-hooks.ts";
import { newCurriculumContextMessage } from "../core/native-messages.ts";
import { buildLiveCurriculumContextForChat, computeLiveCurriculumDeltaForChat } from "./curriculum-delta.ts";
import { setLessonExtractionFlusher } from "./curricula.ts";
import { reconcileSkyEvidenceForChat, reconcileSkyEvidenceForUnit } from "./sky-evidence-sync.ts";
import { triggerExtraction } from "./turn-service.ts";
import "./curriculum-sync.ts";

const jobRunner = createJobRunner({
	chatStore: stores.chatStore,
	jobStore: stores.jobStore,
	deliver: deliverJobResult,
	engineFor: (role) => resolveEngine(role),
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
	searchProvider,
	resolvePdfSource: resolveCorpusPdfSource,
	onJobCompleted: (job, result) => {
		persistJobBriefToChatCorpus(job, result);
	},
});

export const extraction = createExtractionPipeline({
	...stores,
	enquiry: enquiryService,
	getChunkTokens: () => effectiveSettings().graph.extractionChunkTokens,
	stageProvider: (role) => resolveStageProvider(role),
	prepareStages: () => {
		const providers = [resolveStageProvider("extractor"), resolveStageProvider("auditor")];
		if (providers.some((provider) => !provider)) return undefined;
		const chatGPT = providers.includes("chatgpt");
		const native = providers.find((provider) => provider !== "chatgpt" && isSubscriptionProvider(provider));
		const antigravity = providers.includes(ANTIGRAVITY_PROVIDER);
		const tasks: Promise<void>[] = [];
		if (chatGPT || native) {
			tasks.push(refreshConnectionCatalog(chatGPT && native ? undefined : chatGPT ? "chatgpt" : native));
		}
		if (antigravity) {
			tasks.push(ensureAntigravityCatalogLoaded().then(() => undefined));
		}
		return tasks.length > 0 ? Promise.all(tasks).then(() => undefined) : undefined;
	},
	engineFor: (role) => resolveEngine(role),
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
	semanticCandidateSearch: async (propositions, signal) => {
		const texts = propositions.map((p) => formatSkyNodeEmbeddingText(p));
		const embedded = await embeddingService.embedTexts(texts, { signal });
		if (!embedded) return null;
		const map = new Map<string, Array<{ nodeId: string; score: number }>>();
		for (let i = 0; i < propositions.length; i++) {
			const liveHits = searchLiveCanonicalSkyVectors(embedded.modelId, embedded.dims, embedded.vectors[i]!, {
				minScore: 0.35,
				limit: 10,
				overFetchLimit: 20,
			});
			if (liveHits.length > 0) {
				map.set(propositions[i]!.id, liveHits);
			}
		}
		return map;
	},
	onNodesMerged: async (info) => {
		const nodeIds = info?.nodeIds;
		if (!nodeIds || nodeIds.length === 0) return;
		if (info?.chatId) {
			const link = stores.curriculumStore.getUnitSessionByChatId(info.chatId);
			if (link) {
				const unit = stores.curriculumStore.getUnit(link.curriculumId, link.unitId);
				if (unit) {
					const merged = [...new Set([...unit.skyNodeIds, ...nodeIds])];
					if (merged.length !== unit.skyNodeIds.length) {
						stores.curriculumStore.updateUnitProgress(link.curriculumId, link.unitId, {
							skyNodeIds: merged,
						});
						emit("curriculum-changed", { curriculumId: link.curriculumId });
					}
				}
			}
			// Zero-race symmetric Sky evidence backfill after async extraction merges stars (WS-5 P-22).
			reconcileSkyEvidenceForChat(info.chatId);
			if (link) {
				reconcileSkyEvidenceForUnit(link.curriculumId, link.unitId);
			}
		}
		await embeddingService.flushSkyNodeEmbeddings(nodeIds, { timeoutMs: 8_000, signal: info?.signal });
	},
});

setLessonExtractionFlusher((lessonChatId, chunkTokens) => {
	triggerExtraction(stores, extraction, lessonChatId, chunkTokens, { flush: true });
});

setTurnRunner(async (chatId, input) => {
	const res = await handleChatInput(chatId, input);
	if (res.status === 503 || res.status === 403) {
		const body = (await res.json().catch(() => null)) as { code?: unknown; provider?: unknown } | null;
		return {
			status: res.status,
			...(typeof body?.code === "string" ? { code: body.code } : {}),
			...(typeof body?.provider === "string" ? { provider: body.provider } : {}),
		};
	}
	await res.arrayBuffer().catch(() => undefined);
	return res.status;
});

setJobRespawn((jobId) => void jobRunner.runJob(jobId));

function activeArchitectTurn1CompilationSourceIds(
	chatId: string,
	record: Pick<ChatRecord, "kind" | "curriculumId" | "messages">,
): string[] {
	if (record.kind !== "curriculum-architect") return [];
	if (record.messages.some((m) => m.role === "assistant")) return [];
	if (record.messages.some((m) => m.role === "custom" && m.customType === "curriculum-context")) return [];
	const curr =
		stores.curriculumStore.getCurriculumByArchitectChatId(chatId) ??
		(record.curriculumId ? stores.curriculumStore.getCurriculum(record.curriculumId) : null);
	if (!curr) return [];
	const snap = stores.curriculumStore.getCurriculumSnapshot(curr.id);
	if (!snap || snap.sources.length === 0) return [];
	const activeSet = new Set(corpusCompilationStatuses().map((c) => c.sourceId));
	if (activeSet.size === 0) return [];
	return snap.sources
		.filter((att) => att.contextMode !== "off" && activeSet.has(att.corpusSourceId))
		.map((att) => att.corpusSourceId);
}

export async function handleChatRequest(
	req: Request,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean }) => TeachingAgent,
	sideContext: Pick<SideChatService, "snapshot"> = sideChats,
): Promise<Response> {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	if (body === null || typeof body !== "object" || Array.isArray(body)) {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const recordBody = body as { chatId?: unknown; input?: unknown };
	const chatId = typeof recordBody.chatId === "string" ? recordBody.chatId : "";
	if (!chatId) return Response.json({ error: "Unknown chat" }, { status: 404 });
	let input: TurnInput;
	try {
		input = parseChatInput(recordBody.input);
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}
	return handleChatInput(chatId, input, buildAgent, sideContext);
}

export async function handleChatInput(
	chatId: string,
	input: TurnInput,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean }) => TeachingAgent,
	sideContext: Pick<SideChatService, "snapshot"> = sideChats,
): Promise<Response> {
	await reconcilePluginQuestionCompatibility(stores.chatStore, chatId);
	const initialRecord = stores.chatStore.getChat(chatId);
	if (!initialRecord) return Response.json({ error: "Unknown chat" }, { status: 404 });
	let record = initialRecord;
	if (!buildAgent) {
		const modeGate = await resolveSessionModeGate(record.kind, "continue");
		if (!modeGate.allowed) {
			return Response.json(
				{ error: modeGate.error, code: "plugin_disabled", ...(modeGate.pluginId ? { pluginId: modeGate.pluginId } : {}) },
				{ status: 403 },
			);
		}
	}

	const capturedSession = { createdAt: record.createdAt, kind: record.kind };
	const freshSubmission =
		input.type === "text" ||
		input.type === "thinking" ||
		input.type === "answer" ||
		input.type === "plugin-question-answer" ||
		input.type === "plugin-problem-submission";
	try {
		assertPluginQuestionInputAllowed(record.messages, input);
		if (input.type !== "steers") assertNativeSubmissionTarget(record.messages, input);
		if (input.type === "plugin-problem-submission") requirePluginProblemTarget(record, input);
		if (input.type === "plugin-question-answer") {
			const pending = pendingPluginQuestionOf(record.messages);
			if (!pending || pending.questionId !== input.questionId || !samePluginQuestionOccurrence(pending.occurrence, input.occurrence)) {
				throw new ChatInputError("This question is no longer pending. Sync the saved session before trying again.");
			}
		}
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}
	if ((input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") && isTurnRunning(chatId)) {
		return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
	}
	let questionResolver: QuestionTypeResolver | undefined;
	let problemResolver: ProblemTypeResolver | undefined;
	if (input.type === "plugin-problem-submission") {
		try {
			const host = await getPluginHost();
			problemResolver = (pluginId, typeId, version) => host.resolveProblemType(pluginId, typeId, version);
		} catch {
			return Response.json({ error: "Problem unavailable" }, { status: 400 });
		}
	}
	if (input.type === "plugin-question-answer") {
		try {
			const host = await getPluginHost();
			questionResolver = (pluginId, typeId, version) => host.resolveQuestionType(pluginId, typeId, version);
		} catch {
			return Response.json({ error: "Question unavailable" }, { status: 400 });
		}
	}

	if (input.type === "retry") {
		try { retryDrops(record.messages); }
		catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}
	if (input.type === "retry-question") {
		try { questionRecoveryAppends(record.messages, input); }
		catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}

	const effective = effectiveSettings();
	const conversation = resolveConversationSpec(record.settings, effective.models.strong);
	if (!conversation) {
		const envelope = modelsNotConfigured(["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	if (isSubscriptionProvider(conversation.provider)) {
		await refreshConnectionCatalog(conversation.provider);
		if (input.type === "steers" && !connectionBackgroundAllowed(conversation.provider)) {
			return Response.json({ error: "Background use is off for this connection. Automatic follow-up remains deferred in its queue." }, { status: 403 });
		}
	}
	if (!providerKeyPresent(conversation.provider)) {
		const envelope = providerKeyMissingEnvelope(conversation.provider, ["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	const callPurpose = {
		background: input.type === "steers" || (input.type === "continue" && reconstructRequestCause(record.messages) !== "foreground"),
	};
	let requestCycle: SubscriptionRequestCycle | undefined;
	const tentativeSideIds = new Set<string>();
	const admittedSideIds = new Set<string>();
	let preparedSideIds = new Set<string>();
	const admitSideContext = () => {
		for (const id of preparedSideIds) admittedSideIds.add(id);
	};
	const lifecycle: SubscriptionDispatchLifecycle = {
		captured: (scope) => requestCycle?.captured(scope),
		beforeDispatch: (scope) => { requestCycle?.beforeDispatch(scope); admitSideContext(); },
		noDispatch: (kind) => requestCycle?.noDispatch(kind),
	};
	const engineResolution = await resolveConversationEngines(conversation, callPurpose, lifecycle, chatId);
	if (!engineResolution.ok) return engineResolution.response;
	const { conversationEngine, compactionEngine } = engineResolution;

	const capturedPolicy = submissionImagePolicyKey(conversationEngine);
	const capturedConversation = JSON.stringify(conversation);
	try {
		input = await prepareTurnInputImages(input, conversationEngine);
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}

	const modelIdForCompaction = `${conversationEngine.model.provider}:${conversationEngine.model.id}`;
	const contextWindow = contextLimitForModel(conversationEngine.model.provider, conversationEngine.model.id) ?? undefined;
	const thresholdTokens = effectiveThresholdTokens(effective.compaction?.thresholdTokens, contextWindow);
	const preUnitLink = stores.curriculumStore.getUnitSessionByChatId(chatId);
	const prePromptContext = buildPromptCompositionContext({
		record,
		unitLink: preUnitLink,
		effective,
	});
	let systemPromptTokens = estimatePreConstructPrefixTokens({
		kind: record.kind,
		unitRole: preUnitLink?.role,
		effective,
		promptContext: prePromptContext,
	});
	const estimateModel = effective.compaction.includeReasoning ? conversationEngine.model : undefined;
	const fitsSideContext = (messages: readonly LhMessage[]) => {
		const live = messages.filter((message) => (message as { role: string }).role !== "system");
		const saved = conversation.provider === CLAUDE_CODE_PROVIDER ? stores.chatStore.getChat(chatId)?.messages ?? [] : [];
		const savedIds = new Set(saved.map((message) => message.id));
		const reportHistory = saved.length ? [...saved, ...live.filter((message) => !savedIds.has(message.id))] : live;
		const window = sideContextWindow(reportHistory, conversationEngine.model, contextWindow, input.type === "retry");
		const budget = window === undefined ? thresholdTokens : Math.max(1, window - Math.min(COMPACTION_RESERVE_TOKENS, conversationEngine.model.maxTokens));
		return projectedContextTokens(live, systemPromptTokens, estimateModel) <= budget;
	};
	const sideBudgetError = () => new Error(SIDE_CONTEXT_BUDGET_ERROR);
	const beforeCompaction = record.messages;

	await ensureCompacted(
		{
			chatStore: stores.chatStore,
			engine: compactionEngine,
			canStart: () => !isTurnRunning(chatId) && connectionBackgroundAllowed(conversation.provider),
			modelId: modelIdForCompaction,
			kind: compactionKindFor(record, preUnitLink),
			includeReasoning: effective.compaction.includeReasoning,
			thresholdTokens,
			systemPromptTokens,
			buildFreshCurriculumContext: () => buildLiveCurriculumContextForChat(chatId, record),
			buildFreshGraphContext: (msgs) => buildFreshGraphContext(msgs),
			projectMessages: (current) => {
				try {
					if (input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") {
						if (input.type === "plugin-question-answer") {
							const pending = pendingPluginQuestionOf(current.messages);
							if (!pending || pending.questionId !== input.questionId || !samePluginQuestionOccurrence(pending.occurrence, input.occurrence)) return current.messages;
							if (questionCallsOf(current.messages).length || pluginQuestionCallsOf(current.messages).some((call) =>
								(call.status === "answerable" || call.status === "unreadable") && !samePluginQuestionOccurrence(call.occurrence, pending.occurrence))) return current.messages;
						} else {
							requirePluginProblemTarget(current, input);
							if (hasUnresolvedQuestion(current.messages)) return current.messages;
						}
						const updates = sideConversationEntries({ messages: current.messages, sideChats: sideContext.snapshot(chatId) });
						return updates.length ? [...current.messages, ...updates] : current.messages;
					}
					const next = input.type === "steers" ? input.steers.filter((entry) => !steerDelivered(current.messages, entry.id)) : inputAppends(current, input);
					const after = [...current.messages, ...next];
					if (hasUnresolvedQuestion(after)) return current.messages;
					const updates = sideConversationEntries({ messages: current.messages, sideChats: sideContext.snapshot(chatId) }, after);
					if (!updates.length) return current.messages;
					const projected = [...current.messages, ...(input.type === "answer" || input.type === "retry-question" ? [...next, ...updates] : [...updates, ...next])];
					const omitted = input.type === "retry" ? retryDrops(current.messages) : new Set<string>();
					return projected.filter((message) => !omitted.has(message.id));
				} catch (error) {
					if (error instanceof ChatInputError) return current.messages;
					throw error;
				}
			},
		},
		chatId,
	);

	let pluginContributions: AgentBuildOptions["pluginContributions"];
	if (!buildAgent) {
		try { pluginContributions = await getPluginAgentContributions(); }
		catch (error) { console.error("[plugins] Agent contributions unavailable:", error); }
	}
	const compactedRecord = stores.chatStore.getChat(chatId);
	if (!compactedRecord) return Response.json({ error: "Unknown chat" }, { status: 404 });
	record = compactedRecord;

	const staleSubmission = () => Response.json({ code: "submission-stale", error: "The submission target or selected model changed. Your input has been kept." }, { status: 412 });
	const submissionIsCurrent = (checkModel = true) => {
		if (!freshSubmission) return true;
		if (record.createdAt !== capturedSession.createdAt || record.kind !== capturedSession.kind) return false;
		try {
			if (checkModel) {
				const spec = resolveConversationSpec(record.settings, effectiveSettings().models.strong);
				if (!spec || JSON.stringify(spec) !== capturedConversation) return false;
				const checked = piEngineForSpec(spec, () => callPurpose.background, lifecycle, retentionForSlot("strong"));
				if (submissionImagePolicyKey(checked) !== capturedPolicy || checked.level !== conversationEngine.level) return false;
			}
			assertPluginQuestionInputAllowed(record.messages, input);
			if (input.type !== "steers") assertNativeSubmissionTarget(record.messages, input);
			if (input.type === "plugin-problem-submission") requirePluginProblemTarget(record, input);
			if (input.type === "plugin-question-answer") {
				const pending = pendingPluginQuestionOf(record.messages);
				if (!pending || pending.questionId !== input.questionId || !samePluginQuestionOccurrence(pending.occurrence, input.occurrence)) return false;
			}
		} catch { return false; }
		return true;
	};
	if (!submissionIsCurrent()) return staleSubmission();

	let retryOmissions = new Set<string>();
	if (input.type === "retry") {
		try { retryOmissions = sideBudgetRetryDrops(beforeCompaction, record.messages) ?? retryDrops(record.messages); }
		catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}

	let preparation: TurnPreparation | undefined;
	let turnClaimed = false;
	let handedOff = false;
	let inputSaved = false;
	const releaseOwnership = () => {
		if (preparation) preparation.finish();
		else { endTurn(chatId); unregisterTurn(chatId); }
	};

	try {
		let appends;
		try {
			assertPluginQuestionInputAllowed(record.messages, input);
			if (compactionInFlight(chatId)) return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
			if ((input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") && isTurnRunning(chatId)) {
				return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
			}
			if (input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") {
				const questionSubmission = input.type === "plugin-question-answer" ? preparePluginQuestionSubmission({ id: chatId, messages: record.messages }, input, questionResolver!) : undefined;
				const problemSubmission = input.type === "plugin-problem-submission" ? preparePluginProblemSubmission(record, input, problemResolver!) : undefined;
				const submission = questionSubmission ?? problemSubmission!;
				const work = questionSubmission?.grade ?? problemSubmission?.process;
				if (work) {
					const claim = claimPreparingTurn(chatId);
					if (!claim) return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
					preparation = claim;
					turnClaimed = true;
					const outcome = await work(preparation.signal);
					const current = stores.chatStore.getChat(chatId);
					if (!current || !preparation.isCurrent()) return staleSubmission();
					record = current;
					if (!submissionIsCurrent(false)) return staleSubmission();
					preparation.signal.throwIfAborted();
					appends = submission.finish({ id: chatId, kind: record.kind, messages: record.messages, tree: record.tree }, outcome);
				} else appends = submission.finish({ id: chatId, kind: record.kind, messages: record.messages, tree: record.tree });
			} else {
				appends = input.type === "steers"
					? input.steers.filter((s) => !steerDelivered(record.messages, s.id))
					: inputAppends(record, input);
			}
		} catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}

		if ((input.type === "answer" || input.type === "plugin-question-answer") && hasUnresolvedQuestion([...record.messages, ...appends])) {
			const merged = [...record.messages, ...appends];
			try { stores.chatStore.saveMessages(chatId, merged); inputSaved = true; }
			catch (err) {
				console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
				return new Response("Your input could not be saved. Please try again.", { status: 500 });
			}
			emit("record-changed", { chatId });
			dispatchPostTurnHooks({
				chatId,
				kind: record.kind,
				record: stores.chatStore.getChat(chatId),
				stamped: appends,
				isAborted: false,
			});
			return settledTurnResponse();
		}

		const stagedAutomatic = isSubscriptionProvider(conversation.provider) && input.type === "steers";
		const activeCompileSourceIds =
			!preparation && !stagedAutomatic && input.type !== "retry"
				? activeArchitectTurn1CompilationSourceIds(chatId, record)
				: [];

		if (activeCompileSourceIds.length > 0) {
			const claim = claimPreparingTurn(chatId);
			if (!claim) {
				console.info(`[chat ${chatId}] turn already in flight — request rejected`);
				return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
			}
			preparation = claim;
			turnClaimed = true;
		} else {
			if (!preparation && !beginTurn(chatId)) {
				console.info(`[chat ${chatId}] turn already in flight — request rejected`);
				return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
			}
			turnClaimed = true;
		}

		const sideContextSnapshots = sideContext.snapshot(chatId);
		const afterInput = [...record.messages, ...appends];
		const sideQuestions = hasUnresolvedQuestion(afterInput)
			? []
			: sideConversationEntries({ messages: record.messages, sideChats: sideContextSnapshots }, afterInput);
		const withSideQuestions =
			input.type === "answer" || input.type === "retry-question" || input.type === "plugin-question-answer"
				? [...appends, ...sideQuestions]
				: [...sideQuestions, ...appends];
		const prospective = [...record.messages, ...withSideQuestions].filter((message) => !retryOmissions.has(message.id));
		const sideContextBlocked = sideQuestions.length > 0 && !fitsSideContext(prospective);
		if (sideContextBlocked && isSubscriptionProvider(conversation.provider) && input.type === "steers") {
			// Ownership release runs in `finally` after parked-dismissal + live-agent cleanup.
			return new Response(sideBudgetError().message, { status: 400 });
		}

		const startConstructedTurn = async (
			turnRecord: ChatRecord,
			turnMerged: readonly LhMessage[],
			turnAgentMessages: readonly LhMessage[],
			onTurnHandedOff: () => void,
		): Promise<Response> => {
			let persistBaseCount = stagedAutomatic ? turnRecord.messages.length : turnAgentMessages.length;
			const turnUsageId = crypto.randomUUID();
			const steps: CallUsage[] = [];
			const collectUsage = (usage: Usage) => {
				steps.push({
					inputTokens: usage.input,
					outputTokens: usage.output,
					cacheReadTokens: usage.cacheRead,
					cacheWriteTokens: usage.cacheWrite,
					cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
					reasoningTokens: usage.reasoning ?? 0,
				});
			};

			const teaching = hasProbeDone(turnAgentMessages);
			const modelId = `${conversationEngine.model.provider}:${conversationEngine.model.id}`;
			if (isSubscriptionProvider(conversation.provider)) {
				requestCycle = new SubscriptionRequestCycle({
					initialMessages: asAgentMessages(turnAgentMessages),
					staged: stagedAutomatic ? asAgentMessages(appends) : undefined,
					foregroundOwed: !callPurpose.background,
					purpose: callPurpose,
					scopeCurrent: (scope) => connectionScopeCurrent(conversation.provider, scope),
					commitStaged: () => {
						const mutableMerged = [...turnMerged];
						stores.chatStore.saveMessages(chatId, mutableMerged);
						persistBaseCount = mutableMerged.length;
						noteSteersDurable(chatId, mutableMerged);
					},
					restoreAutomatic: (automaticIds, retainedIds) =>
						restoreUncommittedAutomatic(chatId, constructed, automaticIds, retainedIds),
				});
			}

			let pendingSideBudgetError: Error | undefined;
			const agentOpts: AgentBuildOptions = {
				pluginContributions,
				engine: conversationEngine,
				callPurpose,
				requestCycle,
				messages: asAgentMessages(turnAgentMessages),
				validateContext: (messages) => {
					preparedSideIds = new Set(
						messages.map((message) => (message as LhMessage).id).filter((id) => tentativeSideIds.has(id)),
					);
					if (pendingSideBudgetError || (preparedSideIds.size > 0 && !fitsSideContext(messages as readonly LhMessage[]))) {
						pendingSideBudgetError = sideBudgetError();
						const rejected = new Set([...tentativeSideIds].filter((id) => !admittedSideIds.has(id)));
						constructed.state.messages = constructed.state.messages.filter(
							(message) => !rejected.has((message as LhMessage).id),
						);
						requestCycle?.rejectLocalRequest(rejected);
						throw pendingSideBudgetError;
					}
					if (!requestCycle) admitSideContext();
				},
				contextUpdates: (messages) => {
					pendingSideBudgetError = undefined;
					const current = stores.chatStore.getChat(chatId);
					if (!current) return [];
					const saved = new Set(current.messages.map((message) => message.id));
					const live = messages.filter(
						(message) =>
							message.role !== "toolResult" ||
							message.isError ||
							message.details !== null ||
							saved.has((message as LhMessage).id) ||
							!(QUESTION_TOOLS as readonly string[]).includes(message.toolName),
					) as LhMessage[];
					if (hasUnresolvedQuestion(live)) return [];
					const pending = live.filter(
						(message) => message.role === "custom" && message.customType === "side-question" && !saved.has(message.id),
					);
					const history = [...current.messages, ...pending];
					const updates = sideConversationEntries({ messages: history, sideChats: sideContext.snapshot(chatId) });
					if (updates.length && !fitsSideContext([...live, ...updates])) {
						pendingSideBudgetError = sideBudgetError();
						return [];
					}
					for (const update of updates) tentativeSideIds.add(update.id);
					return asAgentMessages(updates);
				},
				onUsage: collectUsage,
				toolToggles: effective.agent.tools,
				chatId,
				promptSwitches: effective.agent.prompts,
				persona: resolvePersona(effective.agent.personaId),
			};

			const constructed = constructSessionAgent({
				chatId,
				record: turnRecord,
				effective,
				agentOpts,
				teaching,
				runJob: (jobId, jobInput) => void jobRunner.runJob(jobId, jobInput),
				buildAgent,
			});
			// Switch immediately to exact measured prefix tokens (systemPrompt + serialized live tool schemas).
			systemPromptTokens = measureAgentPrefixTokens(constructed);

			return await launchRegisteredTurn({
				chatId,
				initialRecord,
				record: turnRecord,
				effective,
				input,
				appends,
				merged: turnMerged,
				agentMessages: turnAgentMessages,
				stagedAutomatic,
				getPersistBaseCount: () => persistBaseCount,
				conversation,
				modelId,
				steps,
				turnUsageId,
				requestCycle,
				tentativeSideIds,
				admittedSideIds,
				hasPendingSideBudgetError: () => Boolean(pendingSideBudgetError),
				constructed,
				measuredPrefixTokens: systemPromptTokens,
				agentOpts,
				preparation,
				extraction,
				releaseOwnership,
				onHandedOff: onTurnHandedOff,
			});
		};

		if (activeCompileSourceIds.length > 0 && preparation) {
			const writeAheadMerged = [...record.messages, ...appends];
			try {
				stores.chatStore.saveMessages(chatId, writeAheadMerged);
				inputSaved = true;
			} catch (err) {
				console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
				return new Response("Your input could not be saved. Please try again.", { status: 500 });
			}
			try {
				noteSteersDurable(chatId, writeAheadMerged);
			} catch (err) {
				console.error(`[chat ${chatId}] input visibility bookkeeping failed:`, err);
			}
			handedOff = true;
			launchDeferredArchitectCompileBarrier({
				chatId,
				activeSourceIds: activeCompileSourceIds,
				preparation,
				releaseOwnership,
				launchTurn: (updatedRecord, stampedMerged, onBarrierHandedOff) =>
					startConstructedTurn(updatedRecord, stampedMerged, stampedMerged, onBarrierHandedOff),
			});
			return Response.json({ ok: true });
		}

		const initialArchitectContext: LhMessage[] = [];
		if (
			record.kind === "curriculum-architect" &&
			!record.messages.some((m) => m.role === "custom" && m.customType === "curriculum-context")
		) {
			const liveArchCtx = buildLiveCurriculumContextForChat(chatId, record);
			if (liveArchCtx) {
				initialArchitectContext.push(
					newCurriculumContextMessage(liveArchCtx.content, liveArchCtx.details),
				);
			}
		}

		const curriculumDeltas: LhMessage[] = [];
		if (
			initialArchitectContext.length === 0 &&
			!stagedAutomatic &&
			input.type !== "retry" &&
			(input.type !== "steers" || !hasUnresolvedQuestion(afterInput))
		) {
			const delta = computeLiveCurriculumDeltaForChat(chatId, record);
			if (delta) curriculumDeltas.push(delta);
		}
		const orderedTail =
			input.type === "answer" || input.type === "retry-question" || input.type === "plugin-question-answer"
				? [...appends, ...curriculumDeltas]
				: [...curriculumDeltas, ...appends];

		const merged = [...initialArchitectContext, ...record.messages, ...orderedTail];
		const agentMessages = input.type === "retry" ? merged.filter((m) => !retryOmissions.has(m.id)) : merged;
		try {
			if (!stagedAutomatic) {
				stores.chatStore.saveMessages(chatId, merged);
				inputSaved = true;
			}
		} catch (err) {
			console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
			return new Response("Your input could not be saved. Please try again.", { status: 500 });
		}
		try {
			if (!stagedAutomatic) noteSteersDurable(chatId, merged);
		} catch (err) {
			console.error(`[chat ${chatId}] input visibility bookkeeping failed:`, err);
		}

		try {
			return await startConstructedTurn(record, merged, agentMessages, () => {
				handedOff = true;
			});
		} catch (err) {
			console.error(`[chat ${chatId}] turn failed to start:`, err);
			if (inputSaved) {
				dispatchPostTurnHooks({
					chatId,
					kind: record.kind,
					record: stores.chatStore.getChat(chatId),
					stamped: appends,
					isAborted: false,
				});
			}
			if (preparation && inputSaved) {
				rememberTurnFailure(chatId, "Failed to start the turn");
				return Response.json({ ok: true });
			}
			return Response.json({ error: "Failed to start the turn" }, { status: 500 });
		}
	} catch (err) {
		if (preparation && inputSaved) {
			console.error(`[chat ${chatId}] accepted answer continuation failed:`, err);
			dispatchPostTurnHooks({
				chatId,
				kind: initialRecord.kind,
				record: stores.chatStore.getChat(chatId),
				stamped: [],
				isAborted: false,
			});
			rememberTurnFailure(chatId, "Failed to start the turn");
			return Response.json({ ok: true });
		}
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		if (preparation?.signal.aborted) {
			return Response.json(
				{ error: preparation.signal.reason instanceof Error ? preparation.signal.reason.message : "Question unavailable" },
				{ status: 409 },
			);
		}
		if (turnClaimed) {
			console.error(`[chat ${chatId}] turn failed to start:`, err);
			return Response.json({ error: "Failed to start the turn" }, { status: 500 });
		}
		throw err;
	} finally {
		if (turnClaimed && !handedOff) {
			try {
				if (!preparation || preparation.isCurrent()) applyParkedDismissal(stores.chatStore, chatId);
			} catch (err) {
				console.error(`[chat ${chatId}] parked dismissal failed:`, err);
			} finally {
				if (!preparation || preparation.isCurrent()) unregisterLiveAgent(chatId);
				releaseOwnership();
			}
		}
	}
}
