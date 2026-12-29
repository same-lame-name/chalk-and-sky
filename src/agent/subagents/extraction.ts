/**
 * Extraction pipeline orchestrator (extractor → auditor → merger) for both
 * Teaching sessions and raw Notes imports. Stage schemas/prompts live in
 * `extraction-stages.ts`; status registry/locks/errors live in `extraction-registry.ts`.
 */
import * as crypto from "node:crypto";
import type { ModelRole } from "../../../config.ts";
import {
	FACTORY_SETTINGS,
	ModelsNotConfiguredError,
	ProviderKeyMissingError,
	ROLE_SLOT,
	type ModelSlotName,
	type ProviderKeyMissing,
} from "../../core/settings.ts";
import type { PiEngine } from "../models.ts";
import type {
	AuditVerdicts,
	ExtractionRunUsage,
	SessionFindings,
} from "../../core/contracts.ts";
import { getCachedDerivedGraph, mergeFindings, type EmissionStats, type GraphDeps } from "../../core/graph.ts";
import { emit } from "../../core/events.ts";
import { settleGraphLayout } from "../../core/layout-settle.ts";
import { batchRuns, coverageOf, messageViewLines } from "../../core/coverage.ts";
import { failedOutputCallIds } from "../../core/native-messages.ts";
import { classifyProviderFailure, isRetryableProviderError } from "../../core/provider-errors.ts";
import type { EnquiryPort } from "../../core/sky-enquiry.ts";
import { normalizedContentSha256 } from "../../core/url-normalize.ts";
import { prepareAuditorReview } from "../tools/graph.ts";
import {
	buildExtractionPedagogyNote,
	EXTRACTION_CORE,
	EXTRACTOR_INSTRUCTIONS,
	NOTES_EXTRACTOR_INSTRUCTIONS,
	NOTES_PREAMBLE,
	proseView,
	runAuditor,
	runExtractor,
	runNotesExtractor,
	SESSION_MESSAGE_ID_RULE,
	SESSION_PREAMBLE,
	sourceDigest,
	transcriptView,
	type NotesFindings,
} from "./extraction-stages.ts";
import {
	abortExtraction,
	aggregateExtractionJobs,
	callUsage,
	chunkNotes,
	clearChatRunningEntries,
	clearExtractionError,
	extractionError,
	extractionRunRegistry,
	ExtractionStageUnavailableError,
	extractionStatuses,
	finishExtractionJob,
	formatExtractionError,
	initExtractionStageModel,
	isChatExtractionRunning,
	NotesImportError,
	notesView,
	recordExtractionStep,
	setExtractionError,
	setExtractionPhase,
	withAuditLock,
	type ExtractionPhase,
	type RunningExtraction,
} from "./extraction-registry.ts";

export {
	abortExtraction,
	callUsage,
	clearExtractionError,
	EXTRACTION_CORE,
	extractionError,
	ExtractionStageUnavailableError,
	extractionStatuses,
	EXTRACTOR_INSTRUCTIONS,
	formatExtractionError,
	isChatExtractionRunning,
	NOTES_EXTRACTOR_INSTRUCTIONS,
	NOTES_PREAMBLE,
	NotesImportError,
	SESSION_MESSAGE_ID_RULE,
	SESSION_PREAMBLE,
	sourceDigest,
	transcriptView,
	type ExtractionPhase,
	type RunningExtraction,
};

export interface ExtractionModels {
	extractor?: PiEngine;
	auditor?: PiEngine;
	engineFor?: (role: ModelRole) => PiEngine | undefined;
	providerKeyMissing?: (provider: string, tier: ModelSlotName) => ProviderKeyMissing | null;
}

export interface ExtractionPipelineDeps extends GraphDeps, ExtractionModels {
	getChunkTokens?: () => number;
	stageProvider?: (role: ModelRole) => string | undefined;
	prepareStages?: () => Promise<void> | undefined;
	/** Optional unified enquiry port enabling Auditor `sky_search` hybrid lookups. */
	enquiry?: EnquiryPort;
	/** Optional opt-in batch semantic candidate retriever (wired in server composition root). */
	semanticCandidateSearch?: (
		propositions: ReadonlyArray<{ id: string; name: string; statement: string; aliases: readonly string[] }>,
		signal?: AbortSignal,
	) => Promise<ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>> | null>;
	/** Optional callback invoked after `mergeFindings` writes new/updated Sky nodes (awaited inside the audit lock so back-to-back batches see fresh embeddings). */
	onNodesMerged?: (info?: { chatId?: string; nodeIds?: readonly string[]; signal?: AbortSignal }) => void | Promise<void>;
}

export type StartChatExtractionResult =
	| { status: "started"; done: Promise<EmissionStats> }
	| { status: "already_running" }
	| { status: "nothing_uncovered" }
	| { status: "cancelled" }
	| { status: "not_found" };

export interface NotesImportInput {
	filePath: string;
	text: string;
}

export interface ExtractionPipeline {
	startExtraction(chatId: string): Promise<StartChatExtractionResult>;
	runExtraction(chatId: string): Promise<EmissionStats>;
	importNotes(input: NotesImportInput, onAdmitted?: () => void): Promise<EmissionStats>;
}

export function createExtractionPipeline(deps: ExtractionPipelineDeps): ExtractionPipeline {
	const { chatStore, graphStore } = deps;
	const stageEngine = (role: ModelRole, override?: PiEngine): PiEngine | undefined =>
		override ?? deps.engineFor?.(role);

	function refuseIfStagesUnready(): void {
		const roles: readonly [ModelRole, PiEngine | undefined][] = [
			["extractor", deps.extractor],
			["auditor", deps.auditor],
		];
		if (deps.stageProvider) {
			const configured: [ModelRole, PiEngine | undefined, string | undefined][] = roles.map(
				([role, override]) => [role, override, override ? override.model.provider : deps.stageProvider!(role)],
			);
			const missing = new Set<ModelSlotName>();
			for (const [role, , provider] of configured) {
				if (!provider) missing.add(ROLE_SLOT[role]);
			}
			if (missing.size > 0) {
				console.info(`[extraction] refused — no model configured for: ${[...missing].join(", ")}`);
				throw new ModelsNotConfiguredError([...missing]);
			}
			for (const [role, , provider] of configured) {
				const refusal = deps.providerKeyMissing?.(provider!, ROLE_SLOT[role]);
				if (refusal) {
					console.info(`[extraction] refused — ${JSON.stringify(refusal)}`);
					throw new ProviderKeyMissingError(refusal.provider, refusal.slots);
				}
			}
			for (const [role, override, provider] of configured) {
				if (override) continue;
				let resolved: PiEngine | undefined;
				try {
					resolved = stageEngine(role, undefined);
				} catch (err) {
					console.error(`[extraction] stage ${role} engine unavailable:`, err);
					throw new ExtractionStageUnavailableError(role, provider, { cause: err });
				}
				if (!resolved) throw new ExtractionStageUnavailableError(role, provider);
			}
			return;
		}
		const stages: [ModelRole, PiEngine | undefined][] = roles.map(([role, override]) => {
			try {
				return [role, stageEngine(role, override)];
			} catch (err) {
				console.error(`[extraction] stage ${role} engine unavailable:`, err);
				throw new ExtractionStageUnavailableError(role, undefined, { cause: err });
			}
		});
		const missing = new Set<ModelSlotName>();
		for (const [role, engine] of stages) if (!engine) missing.add(ROLE_SLOT[role]);
		if (missing.size > 0) {
			console.info(`[extraction] refused — no model configured for: ${[...missing].join(", ")}`);
			throw new ModelsNotConfiguredError([...missing]);
		}
		for (const [role, engine] of stages) {
			const refusal = deps.providerKeyMissing?.(engine!.model.provider, ROLE_SLOT[role]);
			if (refusal) {
				console.info(`[extraction] refused — ${JSON.stringify(refusal)}`);
				throw new ProviderKeyMissingError(refusal.provider, refusal.slots);
			}
		}
	}

	const runningExtractions = extractionRunRegistry().running;
	const inFlight = extractionRunRegistry().inFlight;

	async function extract(
		jobKey: string,
		sourceId: string,
		view: string,
		batchIds: ReadonlySet<string>,
	): Promise<SessionFindings> {
		const signal = runningExtractions.get(jobKey)?.controller.signal;
		signal?.throwIfAborted();
		const graph = getCachedDerivedGraph(graphStore).graph;
		const digest = sourceDigest(graph, sourceId);
		const prompt = digest === "" ? view : `${digest}\n\n${view}`;
		console.info(
			`[extraction ${jobKey}] extractor starting (${view.split("\n").length} markdown lines` +
				`${digest === "" ? "" : `, digest ${digest.split("\n").length} lines`})`,
		);
		const t0 = performance.now();
		const extractorEngine = stageEngine("extractor", deps.extractor);
		if (extractorEngine) {
			initExtractionStageModel(jobKey, "extractor", `${extractorEngine.model.provider}:${extractorEngine.model.id}`);
		}
		const findings = await runExtractor(
			extractorEngine,
			sourceId,
			prompt,
			new Set(graph.nodes.map((n) => n.id)),
			batchIds,
			signal,
			(usage, model, step, finishReason, tools) => {
				recordExtractionStep(jobKey, "extractor", callUsage(usage), model);
				console.info(`[extraction] extractor step ${step}: ${finishReason}, tools: ${tools}`);
			},
		);
		console.info(`[extraction ${jobKey}] extractor done in ${Math.round(performance.now() - t0)}ms`);
		return findings;
	}

	async function audit(jobKey: string, sourceId: string, findings: SessionFindings): Promise<AuditVerdicts> {
		const signal = runningExtractions.get(jobKey)?.controller.signal;
		signal?.throwIfAborted();
		const graph = getCachedDerivedGraph(graphStore).graph;
		console.info(
			`[extraction ${jobKey}] auditor starting (${findings.propositions.length} propositions, ` +
				`${graph.nodes.length} graph nodes)`,
		);
		const t0 = performance.now();
		let semanticHitsByPropId: ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>> | undefined;
		if (deps.semanticCandidateSearch && graph.nodes.length > 0 && findings.propositions.length > 0) {
			try {
				const hits = await deps.semanticCandidateSearch(findings.propositions, signal);
				if (hits && hits.size > 0) semanticHitsByPropId = hits;
			} catch (err) {
				if (signal?.aborted) throw err;
				console.warn(
					`[extraction ${jobKey}] semantic candidate lookup degraded to lexical FTS5:`,
					err instanceof Error ? err.message : String(err),
				);
			}
		}
		const review = prepareAuditorReview({ chatStore, graphStore, enquiry: deps.enquiry }, findings.propositions, {
			semanticHitsByPropId,
			semanticHintSearch:
				deps.semanticCandidateSearch && graph.nodes.length > 0
					? (reqs, sig) => deps.semanticCandidateSearch!(reqs, sig ?? signal)
					: undefined,
		});
		const auditorEngine = stageEngine("auditor", deps.auditor);
		if (auditorEngine) {
			initExtractionStageModel(jobKey, "auditor", `${auditorEngine.model.provider}:${auditorEngine.model.id}`);
		}
		const auditResult = await runAuditor(
			auditorEngine,
			sourceId,
			`Review these proposed findings against the supplied existing records. matches points from finding ids to candidateIds; candidates contains those records:\n\n` +
				`${JSON.stringify(
					{
						propositions: findings.propositions.map((p) => ({
							id: p.id,
							name: p.name,
							statement: p.statement,
							aliases: p.aliases,
						})),
						...review.initialCandidates,
					},
					null,
					2,
				)}`,
			signal,
			(usage, model, step, finishReason, tools) => {
				recordExtractionStep(jobKey, "auditor", callUsage(usage), model);
				console.info(`[extraction] auditor step ${step}: ${finishReason}, tools: ${tools}`);
			},
			review.tools,
			{
				validPropIds: new Set(findings.propositions.map((p) => p.id)),
				validNodeIds: new Set(graph.nodes.map((n) => n.id)),
			},
		);
		console.info(
			`[extraction ${jobKey}] audit: ${findings.propositions.length} propositions through, ` +
				`${auditResult.links.length} linked to existing nodes`,
		);
		console.info(`[extraction ${jobKey}] auditor done in ${Math.round(performance.now() - t0)}ms`);
		return auditResult;
	}

	function resolveStageModelLabel(role: "extractor" | "auditor"): string {
		try {
			const eng = stageEngine(role, role === "extractor" ? deps.extractor : deps.auditor);
			if (eng) return `${eng.model.provider}:${eng.model.id}`;
		} catch {
			// Best-effort label lookup for error logging.
		}
		return "unknown";
	}

	function persistRunUsage(
		jobKey: string,
		durationMs: number,
		stats: EmissionStats | undefined,
		failure?: unknown,
	): void {
		const run = runningExtractions.get(jobKey);
		if (!run) return;
		if (run.kind === "chat" && !chatStore.getChat(run.chatId)) return;
		const totalSteps =
			(run.usage.extractor?.steps.length ?? 0) + (run.usage.auditor?.steps.length ?? 0);
		if (failure !== undefined) {
			if (
				totalSteps === 0 &&
				(failure instanceof ModelsNotConfiguredError ||
					failure instanceof ProviderKeyMissingError)
			) {
				// Never write empty ghost rows on pre-dispatch unconfigured/keyless refusals (P-25).
				return;
			}
		}
		const isAbort = failure instanceof Error && failure.name === "AbortError";
		const outcome: ExtractionRunUsage["outcome"] =
			failure === undefined ? "ok" : isAbort ? "aborted" : "failed";
		const errorText = failure !== undefined && !isAbort ? formatExtractionError(failure) : undefined;
		const entry: ExtractionRunUsage = {
			startedAt: run.startedAt,
			at: new Date().toISOString(),
			durationMs,
			outcome,
			...(errorText ? { error: errorText } : {}),
			stats,
			stages: {
				extractor: run.usage.extractor ?? { model: resolveStageModelLabel("extractor"), steps: [] },
				auditor: run.usage.auditor ?? { model: resolveStageModelLabel("auditor"), steps: [] },
			},
		};
		if (run.kind === "notes") graphStore.appendSourceUsage(run.chatId, entry);
		else chatStore.appendExtractionUsage(run.chatId, entry);
	}

	async function runJob(
		source: { id: string; kind: "chat" | "notes"; label?: string; part?: { i: number; n: number } },
		body: (jobKey: string) => Promise<EmissionStats>,
	): Promise<EmissionStats> {
		const jobKey = source.part ? `${source.id}#${source.part.i}` : source.id;
		const t0 = performance.now();
		try {
			const stats = await body(jobKey);
			persistRunUsage(jobKey, Math.round(performance.now() - t0), stats);
			return stats;
		} catch (err) {
			persistRunUsage(jobKey, Math.round(performance.now() - t0), undefined, err);
			throw err;
		} finally {
			finishExtractionJob(jobKey);
		}
	}

const PERMANENT_EXTRACTION_KINDS = new Set(["quota_exhausted", "billing", "auth", "context_length"]);

function isPermanentExtractionError(err: unknown): boolean {
	if (err instanceof ModelsNotConfiguredError || err instanceof ProviderKeyMissingError) return true;
	return PERMANENT_EXTRACTION_KINDS.has(classifyProviderFailure(err).kind);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	if (signal?.aborted) {
		const aborted = new Error("aborted");
		aborted.name = "AbortError";
		return Promise.reject(aborted);
	}
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			const aborted = new Error("aborted");
			aborted.name = "AbortError";
			reject(aborted);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref?.();
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

async function retryTransientExtraction<T>(
	fn: () => Promise<T>,
	signal?: AbortSignal,
	maxAttempts = 3,
): Promise<T> {
	let attempt = 0;
	while (true) {
		attempt++;
		try {
			return await fn();
		} catch (err) {
			if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) throw err;
			const classified = classifyProviderFailure(err);
			if (attempt >= maxAttempts || !isRetryableProviderError(classified.kind)) {
				throw err;
			}
			const baseDelayMs = process.env.NODE_ENV === "test" ? 1 : 250 * 2 ** (attempt - 1);
			const jitterMs = process.env.NODE_ENV === "test" ? 0 : Math.floor(Math.random() * 150);
			await sleepAbortable(baseDelayMs + jitterMs, signal);
		}
	}
}

	async function executeChatBatches(params: {
		chatId: string;
		title: string | undefined;
		covered: ReturnType<typeof coverageOf>;
		failedOutputCalls: ReadonlySet<string>;
		chunkTokens: number;
		batches: ReturnType<typeof batchRuns>;
		t0: number;
	}): Promise<EmissionStats> {
		const { chatId, title, covered, failedOutputCalls, chunkTokens, batches, t0 } = params;
		try {
			console.info(
				`[extraction ${chatId}] pipeline start — ${covered.uncoveredTokens} uncovered tok, ` +
					`${covered.uncoveredCount} messages, ${batches.length} batch(es) of ≤${chunkTokens} tok`,
			);
			const settled: PromiseSettledResult<EmissionStats>[] = [];
			for (const [batchIndex, batch] of batches.entries()) {
				const part = batches.length > 1 ? { i: batchIndex + 1, n: batches.length } : undefined;
				try {
					settled.push({
						status: "fulfilled",
						value: await runJob({ id: chatId, kind: "chat", part }, async (jobKey) => {
							const messages = batch.map((slot) => slot.message);
							const baseView = proseView(messages, title, failedOutputCalls);
							const fullRecord = chatStore.getChat(chatId);
							const pedagogyNote = fullRecord ? buildExtractionPedagogyNote(fullRecord.messages) : "";
							const view = pedagogyNote ? `${pedagogyNote}\n\n${baseView}` : baseView;
							const batchIds = new Set(
								messages.filter((m) => messageViewLines(m, m.id, failedOutputCalls).length > 0).map((m) => m.id),
							);
							const jobSignal = runningExtractions.get(jobKey)?.controller.signal;
							setExtractionPhase(jobKey, "extracting", "chat", undefined, part);
							const findings = await retryTransientExtraction(
								() => extract(jobKey, chatId, view, batchIds),
								jobSignal,
							);
							return withAuditLock(jobKey, "chat", undefined, async () => {
								setExtractionPhase(jobKey, "auditing", "chat", undefined, part);
								const auditResult = await retryTransientExtraction(
									() => audit(jobKey, chatId, findings),
									jobSignal,
								);
								setExtractionPhase(jobKey, "merging", "chat", undefined, part);
								if (!chatStore.getChat(chatId)) {
									const gone = new Error(`chat deleted mid-run: ${chatId}`);
									gone.name = "AbortError";
									throw gone;
								}
								const foldedAt = new Date().toISOString();
								const touchedNodeIds = new Set<string>();
								const batchStats = mergeFindings(chatId, findings, auditResult, { chatStore, graphStore }, {
									foldedAt,
									coverage: batch
										.filter((slot) => slot.tokens > 0)
										.map((slot) => ({ chatId, fp: slot.fp, tokens: slot.tokens, foldedAt })),
									touchedNodeIds,
								});
								settleGraphLayout(graphStore);
								if (deps.onNodesMerged && touchedNodeIds.size > 0) {
									try {
										await deps.onNodesMerged({ chatId, nodeIds: [...touchedNodeIds], signal: jobSignal });
									} catch (err) {
										if (jobSignal?.aborted) throw err;
										console.warn(
											`[extraction ${jobKey}] post-merge hook warning:`,
											err instanceof Error ? err.message : String(err),
										);
									}
								}
								console.info(
									`[extraction ${jobKey}] merged: ${batchStats.nodes} nodes, ${batchStats.chains ?? 0} chains`,
								);
								return batchStats;
							});
						}),
					});
				} catch (err) {
					settled.push({ status: "rejected", reason: err });
					if ((err instanceof Error && err.name === "AbortError") || isPermanentExtractionError(err)) break;
				}
			}
			const stats = aggregateExtractionJobs(chatId, settled);
			const nonAbortFailures = settled.filter(
				(r): r is PromiseRejectedResult =>
					r.status === "rejected" && !(r.reason instanceof Error && r.reason.name === "AbortError"),
			);
			if (nonAbortFailures.length > 0 && chatStore.getChat(chatId)) {
				const reasonText = formatExtractionError(nonAbortFailures[0]!.reason);
				const summary =
					settled.some((r) => r.status === "fulfilled")
						? `Partial extraction: ${nonAbortFailures.length} of ${batches.length} batches failed. ${reasonText}`
						: reasonText;
				setExtractionError(chatId, summary);
			}
			console.info(
				`[extraction ${chatId}] merged: ${stats.nodes} nodes, ${stats.chains ?? 0} chains ` +
					`(${Math.round(performance.now() - t0)}ms total, ${batches.length} batch job(s))`,
			);
			return stats;
		} catch (err) {
			if (!(err instanceof Error && err.name === "AbortError") && chatStore.getChat(chatId)) {
				setExtractionError(chatId, formatExtractionError(err));
			}
			console.error(`[extraction ${chatId}] pipeline failed (${Math.round(performance.now() - t0)}ms):`, err);
			throw err;
		} finally {
			inFlight.delete(chatId);
			clearChatRunningEntries(chatId);
			emit("activity-changed", {});
		}
	}

	async function startExtraction(chatId: string): Promise<StartChatExtractionResult> {
		if (inFlight.has(chatId)) return { status: "already_running" };
		inFlight.add(chatId);
		const t0 = performance.now();
		let handedOff = false;
		let preparing: RunningExtraction | undefined;
		try {
			let record = chatStore.getChat(chatId);
			if (!record) return { status: "not_found" };
			clearExtractionError(chatId);
			let covered = coverageOf(record.messages, graphStore.readCoverage(), chatId);
			if (covered.uncovered.length === 0) return { status: "nothing_uncovered" };

			const preparation = deps.prepareStages?.();
			if (preparation) {
				setExtractionPhase(chatId, "queued", "chat");
				preparing = runningExtractions.get(chatId)!;
				await preparation;
				record = chatStore.getChat(chatId);
				if (!record) return { status: "not_found" };
				if (preparing.controller.signal.aborted) return { status: "cancelled" };
				covered = coverageOf(record.messages, graphStore.readCoverage(), chatId);
				if (covered.uncovered.length === 0) return { status: "nothing_uncovered" };
			}
			refuseIfStagesUnready();
			const failedOutputCalls = failedOutputCallIds(record.messages);
			const chunkTokens = deps.getChunkTokens?.() ?? FACTORY_SETTINGS.graph.extractionChunkTokens;
			const batches = batchRuns(covered.slots, covered.uncovered, chunkTokens);
			if (batches.length === 0) return { status: "nothing_uncovered" };

			const firstPart = batches.length > 1 ? { i: 1, n: batches.length } : undefined;
			const firstJobKey = firstPart ? `${chatId}#1` : chatId;
			if (preparing && firstJobKey !== chatId) {
				runningExtractions.delete(chatId);
				runningExtractions.set(firstJobKey, preparing);
			}
			setExtractionPhase(firstJobKey, "queued", "chat", undefined, firstPart);
			handedOff = true;
			const done = executeChatBatches({
				chatId,
				title: record.title,
				covered,
				failedOutputCalls,
				chunkTokens,
				batches,
				t0,
			});
			return { status: "started", done };
		} catch (err) {
			if (preparing?.controller.signal.aborted) return { status: "cancelled" };
			if (!(err instanceof ModelsNotConfiguredError) && !(err instanceof ProviderKeyMissingError)) {
				if (chatStore.getChat(chatId)) setExtractionError(chatId, formatExtractionError(err));
				console.error(`[extraction ${chatId}] pipeline failed (${Math.round(performance.now() - t0)}ms):`, err);
			}
			throw err;
		} finally {
			if (!handedOff) {
				inFlight.delete(chatId);
				clearChatRunningEntries(chatId);
				emit("activity-changed", {});
			}
		}
	}

	async function runExtraction(chatId: string): Promise<EmissionStats> {
		const started = await startExtraction(chatId);
		if (started.status === "not_found") {
			const err = new Error(`Chat not found: ${chatId}`);
			console.error(`[extraction ${chatId}] pipeline failed:`, err);
			throw err;
		}
		if (started.status !== "started") return { nodes: 0, chains: 0 };
		return await started.done;
	}

	async function notesExtract(
		jobKey: string,
		input: { id: string; filePath: string; text: string; part?: { i: number; n: number } },
	): Promise<NotesFindings> {
		const signal = runningExtractions.get(jobKey)?.controller.signal;
		signal?.throwIfAborted();
		const view = notesView(input);
		const graph = getCachedDerivedGraph(graphStore).graph;
		const digest = sourceDigest(graph, input.id);
		const prompt = digest === "" ? view : `${digest}\n\n${view}`;
		console.info(
			`[extraction ${jobKey}] notes extractor starting (${view.split("\n").length} source lines` +
				`${digest === "" ? "" : `, digest ${digest.split("\n").length} lines`})`,
		);
		const t0 = performance.now();
		const extractorEngine = stageEngine("extractor", deps.extractor);
		if (extractorEngine) {
			initExtractionStageModel(jobKey, "extractor", `${extractorEngine.model.provider}:${extractorEngine.model.id}`);
		}
		const findings = await runNotesExtractor(
			extractorEngine,
			input.id,
			prompt,
			new Set(graph.nodes.map((n) => n.id)),
			signal,
			(usage, model, step, finishReason, tools) => {
				recordExtractionStep(jobKey, "extractor", callUsage(usage), model);
				console.info(`[extraction] extractor step ${step}: ${finishReason}, tools: ${tools}`);
			},
		);
		console.info(`[extraction ${jobKey}] notes extractor done in ${Math.round(performance.now() - t0)}ms`);
		return findings;
	}

	async function runNotesExtraction(input: { id: string; filePath: string; text: string; importedAt: string }): Promise<EmissionStats> {
		const { id } = input;
		const t0 = performance.now();
		const mergedStats: EmissionStats = { nodes: 0, chains: 0 };
		try {
			const chunkTokens = deps.getChunkTokens?.() ?? FACTORY_SETTINGS.graph.extractionChunkTokens;
			const chunks = chunkNotes(input.text, chunkTokens);
			console.info(
				`[extraction ${id}] notes pipeline start (${input.filePath}) — ${chunks.length} chunk(s) of ≤${chunkTokens} tok`,
			);
			const settled: PromiseSettledResult<EmissionStats>[] = [];
			for (const [chunkIndex, chunk] of chunks.entries()) {
				const part = chunks.length > 1 ? { i: chunkIndex + 1, n: chunks.length } : undefined;
				if (chunkIndex === 0 && part) {
					const preparing = runningExtractions.get(id);
					if (preparing) {
						runningExtractions.delete(id);
						runningExtractions.set(`${id}#1`, preparing);
					}
				}
				let chunkSignal: AbortSignal | undefined;
				try {
					settled.push({
						status: "fulfilled",
						value: await runJob({ id, kind: "notes", label: input.filePath, part }, async (jobKey) => {
							setExtractionPhase(jobKey, "extracting", "notes", input.filePath, part);
							chunkSignal = runningExtractions.get(jobKey)?.controller.signal;
							const findings = await retryTransientExtraction(
								() => notesExtract(jobKey, { ...input, text: chunk, part }),
								chunkSignal,
							);
							return withAuditLock(jobKey, "notes", input.filePath, async () => {
								setExtractionPhase(jobKey, "auditing", "notes", input.filePath, part);
								const auditResult = await retryTransientExtraction(
									() => audit(jobKey, input.id, findings),
									chunkSignal,
								);
								setExtractionPhase(jobKey, "merging", "notes", input.filePath, part);
								const touchedNodeIds = new Set<string>();
								const merged = mergeFindings(
									id,
									findings,
									auditResult,
									{ chatStore, graphStore },
									{ foldedAt: input.importedAt, touchedNodeIds },
								);
								mergedStats.nodes += merged.nodes;
								mergedStats.chains! += merged.chains ?? 0;
								if (merged.droppedChains) {
									mergedStats.droppedChains = (mergedStats.droppedChains ?? 0) + merged.droppedChains;
								}
								settleGraphLayout(graphStore);
								if (deps.onNodesMerged && touchedNodeIds.size > 0) {
									try {
										await deps.onNodesMerged({ nodeIds: [...touchedNodeIds], signal: chunkSignal });
									} catch (err) {
										if (chunkSignal?.aborted) throw err;
										console.warn(
											`[extraction ${jobKey}] post-merge hook warning:`,
											err instanceof Error ? err.message : String(err),
										);
									}
								}
								console.info(`[extraction ${jobKey}] merged: ${merged.nodes} nodes, ${merged.chains ?? 0} chains`);
								return merged;
							});
						}),
					});
				} catch (err) {
					let failure = err;
					if (chunkSignal?.aborted && !(err instanceof Error && err.name === "AbortError")) {
						const aborted = new Error(
							`Notes import aborted; job cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
							{ cause: err },
						);
						aborted.name = "AbortError";
						failure = aborted;
					}
					settled.push({ status: "rejected", reason: failure });
					if ((failure instanceof Error && failure.name === "AbortError") || isPermanentExtractionError(failure)) break;
				}
			}
			const stats = aggregateExtractionJobs(id, settled);
			const rejected = settled.filter((r) => r.status === "rejected");
			if (rejected.length > 0 || settled.length !== chunks.length) {
				const aborted = rejected.some((r) => r.reason instanceof Error && r.reason.name === "AbortError");
				const outcome = aborted ? "aborted" : settled.some((r) => r.status === "fulfilled") ? "partial" : "failed";
				const details = rejected.map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason))).join("; ");
				throw new NotesImportError(outcome, mergedStats, details || "Notes import did not complete");
			}
			console.info(
				`[extraction ${id}] merged: ${stats.nodes} nodes, ${stats.chains ?? 0} chains ` +
					`(${Math.round(performance.now() - t0)}ms total, ${chunks.length} chunk job(s))`,
			);
			return stats;
		} catch (err) {
			console.error(`[extraction ${id}] notes pipeline failed (${Math.round(performance.now() - t0)}ms):`, err);
			if (err instanceof NotesImportError || err instanceof ModelsNotConfiguredError || err instanceof ProviderKeyMissingError) throw err;
			throw new NotesImportError(
				err instanceof Error && err.name === "AbortError" ? "aborted" : "failed",
				mergedStats,
				err instanceof Error ? err.message : String(err),
				{ cause: err },
			);
		}
	}

	async function importNotes(input: NotesImportInput, onAdmitted?: () => void): Promise<EmissionStats> {
		const id = `src_${crypto.createHash("sha256").update(input.filePath).digest("hex").slice(0, 12)}`;
		if (inFlight.has(id)) {
			throw new NotesImportError("busy", { nodes: 0, chains: 0 }, "This file is already being imported. Try again when it finishes.");
		}
		inFlight.add(id);
		try {
			let preparing: RunningExtraction | undefined;
			try {
				const preparation = deps.prepareStages?.();
				if (preparation) {
					setExtractionPhase(id, "queued", "notes", input.filePath);
					preparing = runningExtractions.get(id)!;
					await preparation;
				}
			} catch (err) {
				if (!preparing?.controller.signal.aborted) {
					throw new NotesImportError("failed", { nodes: 0, chains: 0 }, formatExtractionError(err), { cause: err });
				}
			}
			if (preparing?.controller.signal.aborted) {
				throw new NotesImportError("aborted", { nodes: 0, chains: 0 }, "Notes import cancelled before admission.");
			}
			refuseIfStagesUnready();
			onAdmitted?.();
			const importedAt = new Date().toISOString();
			const contentFp = normalizedContentSha256(input.text);
			graphStore.upsertSource({ id, filePath: input.filePath, importedAt, contentFp });
			return await runNotesExtraction({ id, ...input, importedAt });
		} catch (err) {
			if (err instanceof NotesImportError || err instanceof ModelsNotConfiguredError || err instanceof ProviderKeyMissingError) throw err;
			throw new NotesImportError("failed", { nodes: 0, chains: 0 }, err instanceof Error ? err.message : String(err), { cause: err });
		} finally {
			inFlight.delete(id);
			finishExtractionJob(id);
		}
	}

	return { startExtraction, runExtraction, importNotes };
}
