/**
 * Single-Flight, Crash-Resumable Tier-2 Corpus Compilation Queue (`Workstream 2 — Pillar 1`).
 *
 * Orchestrates:
 *  1. Tier-1 `$0` deterministic section tree (`ensureCorpusStructureBuilt`).
 *  2. Auto-transcription for `visualOnly` PDFs up to `materials.autoVisionMaxPages` (`corpus-vision.ts`).
 *  3. Content-fingerprinted dossier reuse (`findReusableCompiledDossierByFp`) at `$0`.
 *  4. Bounded-concurrency (`3`) crash-resumable map-reduce compilation using the `corpusCompiler`
 *     role (`cheap` slot, `cacheRetention: "none"`, isolated ephemeral per-window session UUIDs).
 *  5. Live `ActivityFeed` progress reporting (`SideWorkPill`) + 1-click abort (`abortCorpusCompilation`).
 */
import type { CallUsage } from "../core/contracts.ts";
import type { CorpusSectionNotes, CorpusSourceDossier } from "../core/contracts/curriculum.ts";
import {
	partitionSectionsIntoWindows,
	shouldCompileSource,
	type CorpusCompilationWindow,
} from "../core/corpus-structure.ts";
import { emit } from "../core/events.ts";
import { IncompleteGenerationError } from "../core/provider-errors.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import {
	runCorpusDossierReducer,
	runCorpusWindowCompiler,
	type CompiledExtractedProblem,
	type CompiledSectionSummary,
	type WindowCompilationOutput,
	type WindowSectionSlice,
} from "../agent/subagents/corpus-compiler.ts";
import { listCorpusChunksForSource } from "../store/corpus-chunks.ts";
import {
	cloneCompiledArtifactsFromSource,
	commitCompiledWindowTx,
	countExtractedProblems,
	CURRENT_CORPUS_COMPILER_VERSION,
	ensureCorpusStructureBuilt,
	findReusableCompiledDossierByFp,
	getCorpusSourceDossier,
	listAllCorpusSections,
	upsertCorpusSourceDossier,
} from "../store/corpus-compilation.ts";
import { withDb, withTransaction } from "../store/sqlite/db.ts";
import { probeVisionCapability } from "./capabilities.ts";
import { transcribeCorpusPdfPages } from "./corpus-vision.ts";
import { effectiveSettings, stores } from "./stores.ts";

const MAX_MAP_CONCURRENCY = 4;
const ONE_SHOT_CACHE_NONE = () => "none" as const;
const DEFAULT_AWAIT_COMPILATION_TIMEOUT_MS = 25_000;

export interface RunningCorpusCompilation {
	readonly sourceId: string;
	readonly title: string;
	readonly phase: "transcribing" | "indexing" | "synthesizing";
	readonly done: number;
	readonly total: number;
	readonly startedAt: number;
	readonly model: string;
}

interface InternalRunningCompilation extends RunningCorpusCompilation {
	phase: "transcribing" | "indexing" | "synthesizing";
	done: number;
	total: number;
	model: string;
	controller: AbortController;
	promise: Promise<CompileCorpusSourceResult>;
}

export interface CompileCorpusSourceOptions {
	readonly force?: boolean;
	readonly signal?: AbortSignal;
	/** Test/override seam for map-reduce compiler engine. */
	readonly engineOverride?: PiEngine;
	/** Test/override seam for visual-PDF transcription engine. */
	readonly visionEngineOverride?: PiEngine;
	/** Optional test hook to inject crash after N windows complete. */
	readonly onWindowCommitted?: (windowIndex: number) => void;
}

export interface CompileCorpusSourceResult {
	readonly ok: boolean;
	readonly status: CorpusSourceDossier["compileStatus"] | "source_not_found" | "model_unavailable";
	readonly reused?: boolean;
	readonly windowsRun: number;
	readonly windowsSkipped: number;
	readonly extractedProblemCount: number;
	readonly error?: string;
}

const gComp = globalThis as typeof globalThis & {
	__lhCorpusCompilations?: Map<string, InternalRunningCompilation>;
};

function compilationsMap(): Map<string, InternalRunningCompilation> {
	return (gComp.__lhCorpusCompilations ??= new Map());
}

/** Snapshot of currently running corpus compilations (oldest first) for ActivityFeed. */
export function corpusCompilationStatuses(): RunningCorpusCompilation[] {
	return [...compilationsMap().values()]
		.map(({ sourceId, title, phase, done, total, startedAt, model }) => ({
			sourceId,
			title,
			phase,
			done,
			total,
			startedAt,
			model,
		}))
		.sort((a, b) => a.startedAt - b.startedAt);
}

/** True mid-run cancellation for an active corpus compilation (idempotent). */
export function abortCorpusCompilation(sourceId: string): boolean {
	const active = compilationsMap().get(sourceId);
	if (!active) return false;
	active.controller.abort();
	compilationsMap().delete(sourceId);
	emit("activity-changed", {});
	return true;
}

/** Test-only reset for in-memory compilation handles. */
export function resetCorpusCompilerState(): void {
	for (const active of compilationsMap().values()) active.controller.abort();
	compilationsMap().clear();
}

function resolveCorpusCompilerEngine(): PiEngine | null {
	const spec = resolveRoleSpec("corpusCompiler", stores.settingsStore.readSettings());
	if (!spec) return null;
	// Strictly cacheRetention: "none" and thinkingLevel: "off" (fallback "minimal").
	try {
		return piEngineForSpec(
			{ provider: spec.provider, id: spec.id, thinkingLevel: "off" },
			true,
			undefined,
			ONE_SHOT_CACHE_NONE,
		);
	} catch {
		try {
			return piEngineForSpec(
				{ provider: spec.provider, id: spec.id, thinkingLevel: "minimal" },
				true,
				undefined,
				ONE_SHOT_CACHE_NONE,
			);
		} catch {
			try {
				return piEngineForSpec(spec, true, undefined, ONE_SHOT_CACHE_NONE);
			} catch {
				return null;
			}
		}
	}
}

function isHalfSplitRetryableError(err: unknown): boolean {
	if (err instanceof IncompleteGenerationError) return true;
	return err instanceof Error && /without invoking submit_window_compilation/i.test(err.message);
}

function mergeStringLists(a?: readonly string[], b?: readonly string[], cap = 10): string[] | undefined {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of [...(a ?? []), ...(b ?? [])]) {
		const trimmed = item.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(trimmed);
		if (out.length >= cap) break;
	}
	return out.length > 0 ? out : undefined;
}

function mergeSingleSectionOutputs(
	sectionId: string,
	left: WindowCompilationOutput,
	right: WindowCompilationOutput,
): WindowCompilationOutput {
	const leftSum = left.sectionSummaries.find((s) => s.sectionId === sectionId) ?? left.sectionSummaries[0];
	const rightSum = right.sectionSummaries.find((s) => s.sectionId === sectionId) ?? right.sectionSummaries[0];
	const mergedSummaries: CompiledSectionSummary[] = [];
	if (leftSum || rightSum) {
		const summaryText = [leftSum?.summary?.trim(), rightSum?.summary?.trim()]
			.filter(Boolean)
			.join(" ")
			.slice(0, 600);
		const keyConcepts = mergeStringLists(leftSum?.notes.keyConcepts, rightSum?.notes.keyConcepts, 10);
		const keyDerivations = mergeStringLists(leftSum?.notes.keyDerivations, rightSum?.notes.keyDerivations, 8);
		const pitfalls = mergeStringLists(leftSum?.notes.pitfalls, rightSum?.notes.pitfalls, 8);
		const lensText = [leftSum?.notes.authorLensNote?.trim(), rightSum?.notes.authorLensNote?.trim()]
			.filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
			.join(" ")
			.slice(0, 320);
		const notes: CorpusSectionNotes = {
			...(keyConcepts ? { keyConcepts } : {}),
			...(keyDerivations ? { keyDerivations } : {}),
			...(pitfalls ? { pitfalls } : {}),
			...(lensText ? { authorLensNote: lensText } : {}),
		};
		mergedSummaries.push({
			sectionId,
			summary: summaryText || leftSum?.summary || rightSum?.summary || "",
			notes,
		});
	}
	const seenProb = new Set<string>();
	const problems: CompiledExtractedProblem[] = [];
	for (const p of [...left.problems, ...right.problems]) {
		const key = `${p.sectionId}|${p.label.trim().toLowerCase()}|${p.title.trim().toLowerCase()}`;
		if (seenProb.has(key)) continue;
		seenProb.add(key);
		problems.push(p);
	}
	return { sectionSummaries: mergedSummaries, problems };
}

async function compileWindowWithHalfSplitRetry(opts: {
	sourceTitle: string;
	slices: readonly WindowSectionSlice[];
	engine: PiEngine;
	signal: AbortSignal;
	onStep: (usage: import("@earendil-works/pi-ai").Usage) => void;
}): Promise<WindowCompilationOutput> {
	try {
		return await runCorpusWindowCompiler({
			sourceTitle: opts.sourceTitle,
			slices: opts.slices,
			engine: opts.engine,
			signal: opts.signal,
			onStep: (u) => opts.onStep(u),
		});
	} catch (err) {
		if (opts.signal.aborted || (err instanceof Error && err.name === "AbortError")) throw err;
		if (!isHalfSplitRetryableError(err)) throw err;

		// 1-time automatic half-split retry: by sections if >= 2 sections, else by chunks if >= 6 chunks.
		if (opts.slices.length >= 2) {
			const mid = Math.ceil(opts.slices.length / 2);
			const left = await runCorpusWindowCompiler({
				sourceTitle: opts.sourceTitle,
				slices: opts.slices.slice(0, mid),
				engine: opts.engine,
				signal: opts.signal,
				onStep: (u) => opts.onStep(u),
			});
			const right = await runCorpusWindowCompiler({
				sourceTitle: opts.sourceTitle,
				slices: opts.slices.slice(mid),
				engine: opts.engine,
				signal: opts.signal,
				onStep: (u) => opts.onStep(u),
			});
			return {
				sectionSummaries: [...left.sectionSummaries, ...right.sectionSummaries],
				problems: [...left.problems, ...right.problems],
			};
		}

		const sole = opts.slices[0];
		if (sole && sole.chunks.length >= 6) {
			const mid = Math.ceil(sole.chunks.length / 2);
			const left = await runCorpusWindowCompiler({
				sourceTitle: opts.sourceTitle,
				slices: [{ section: sole.section, chunks: sole.chunks.slice(0, mid) }],
				engine: opts.engine,
				signal: opts.signal,
				onStep: (u) => opts.onStep(u),
			});
			const right = await runCorpusWindowCompiler({
				sourceTitle: opts.sourceTitle,
				slices: [{ section: sole.section, chunks: sole.chunks.slice(mid) }],
				engine: opts.engine,
				signal: opts.signal,
				onStep: (u) => opts.onStep(u),
			});
			return mergeSingleSectionOutputs(sole.section.sectionId, left, right);
		}

		throw err;
	}
}

/**
 * Wait strictly on active in-flight compilations for `sourceIds` up to `timeoutMs`
 * (`25_000` ms default), resolving immediately if none are active or if `signal` aborts.
 */
export async function awaitActiveCorpusCompilations(
	sourceIds: readonly string[],
	options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<{ waited: boolean; readyIds: string[]; timedOut: boolean }> {
	const cleanIds = [...new Set(sourceIds.filter(Boolean))];
	const collectReady = () =>
		cleanIds.filter((id) => getCorpusSourceDossier(id)?.compileStatus === "ready");
	if (cleanIds.length === 0) {
		return { waited: false, readyIds: [], timedOut: false };
	}

	const activeEntries = cleanIds
		.map((id) => compilationsMap().get(id))
		.filter((entry): entry is InternalRunningCompilation => entry !== undefined);
	if (activeEntries.length === 0 || options?.signal?.aborted) {
		return { waited: false, readyIds: collectReady(), timedOut: false };
	}

	const timeoutMs = Math.max(0, options?.timeoutMs ?? DEFAULT_AWAIT_COMPILATION_TIMEOUT_MS);
	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;

	try {
		await new Promise<void>((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				resolve();
			};
			if (options?.signal) {
				if (options.signal.aborted) {
					finish();
					return;
				}
				onAbort = () => finish();
				options.signal.addEventListener("abort", onAbort, { once: true });
			}
			timer = setTimeout(() => {
				timedOut = true;
				finish();
			}, timeoutMs);
			(timer as { unref?: () => void }).unref?.();
			void Promise.allSettled(activeEntries.map((e) => e.promise)).then(() => finish());
		});
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		if (onAbort && options?.signal) {
			options.signal.removeEventListener("abort", onAbort);
		}
	}

	return { waited: true, readyIds: collectReady(), timedOut };
}

function notifyCurriculaForSource(corpusSourceId: string): void {
	const currIds = withDb((db) => {
		const rows = db
			.prepare(`SELECT curriculum_id FROM curriculum_sources WHERE corpus_source_id = ?`)
			.all(corpusSourceId) as Array<{ curriculum_id: string }>;
		return rows.map((r) => r.curriculum_id);
	});
	for (const curriculumId of currIds) {
		emit("curriculum-changed", { curriculumId });
	}
}

function buildSlicesForWindow(
	window: CorpusCompilationWindow,
	chunksByIdx: Map<number, ReturnType<typeof listCorpusChunksForSource>[number]>,
): WindowSectionSlice[] {
	return window.sections.map((section) => {
		const chunks: Array<{
			chunkIndex: number;
			pageStart: number | null;
			pageEnd: number | null;
			text: string;
		}> = [];
		for (let idx = section.chunkStart; idx <= section.chunkEnd; idx++) {
			const ch = chunksByIdx.get(idx);
			if (!ch) continue;
			if (section.filePath && !section.filePath.endsWith("/")) {
				const chFile = (ch.sectionPath[0] ?? "").replace(/\\/g, "/");
				if (chFile && chFile.toLowerCase() !== section.filePath.toLowerCase()) continue;
			}
			chunks.push({
				chunkIndex: ch.chunkIndex,
				pageStart: ch.pageStart,
				pageEnd: ch.pageEnd,
				text: ch.text,
			});
		}
		return { section, chunks };
	});
}

/**
 * Compile one `corpus_sources` row into a reusable `CorpusSourceDossier`,
 * per-section summaries, and `corpus_extracted_problems` catalog.
 */
export async function compileCorpusSource(
	corpusSourceId: string,
	options: CompileCorpusSourceOptions = {},
): Promise<CompileCorpusSourceResult> {
	const existingActive = compilationsMap().get(corpusSourceId);
	if (existingActive && !options.force) {
		return existingActive.promise;
	}

	const source = stores.curriculumStore.getCorpusSource(corpusSourceId);
	if (!source) {
		return { ok: false, status: "source_not_found", windowsRun: 0, windowsSkipped: 0, extractedProblemCount: 0 };
	}

	const controller = new AbortController();
	const onCallerAbort = () => controller.abort();
	if (options.signal) {
		if (options.signal.aborted) controller.abort();
		else options.signal.addEventListener("abort", onCallerAbort, { once: true });
	}

	const activeEntry: InternalRunningCompilation = {
		sourceId: corpusSourceId,
		title: source.title,
		phase: "indexing",
		done: 0,
		total: 0,
		startedAt: Date.now(),
		model: "",
		controller,
		promise: Promise.resolve({
			ok: false,
			status: "failed",
			windowsRun: 0,
			windowsSkipped: 0,
			extractedProblemCount: 0,
		}),
	};

	const runPromise = (async (): Promise<CompileCorpusSourceResult> => {
		try {
			const contentFp = source.contentFp || `src:${source.id}`;
			const existingDossier = getCorpusSourceDossier(corpusSourceId);
			if (
				!options.force &&
				existingDossier &&
				existingDossier.compileStatus === "ready" &&
				existingDossier.contentFp === contentFp &&
				existingDossier.compilerVersion === CURRENT_CORPUS_COMPILER_VERSION
			) {
				return {
					ok: true,
					status: "ready",
					reused: true,
					windowsRun: 0,
					windowsSkipped: existingDossier.windowsTotal,
					extractedProblemCount: existingDossier.extractedProblemCount,
				};
			}

			// Step 1: Ensure Tier-1 structure exists.
			let sections = ensureCorpusStructureBuilt(corpusSourceId);

			// Step 2: For visual-only PDFs, auto-transcribe up to `autoVisionMaxPages` first.
			if (source.sourceMeta?.visualOnly && source.format === "pdf") {
				const maxAuto = effectiveSettings().agent.materials.autoVisionMaxPages;
				const visionReady = Boolean(options.visionEngineOverride) || probeVisionCapability().available;
				const totalPages = source.pageCount ?? 0;
				if (maxAuto > 0 && visionReady && totalPages > 0) {
					const targetCount = totalPages <= maxAuto ? totalPages : Math.min(10, maxAuto);
					const targetPages = Array.from({ length: targetCount }, (_, i) => i + 1);
					activeEntry.phase = "transcribing";
					activeEntry.total = targetPages.length;
					emit("activity-changed", {});
					await transcribeCorpusPdfPages({
						corpusSourceId,
						pages: targetPages,
						signal: controller.signal,
						engineOverride: options.visionEngineOverride,
						onProgress: (done, total) => {
							activeEntry.done = done;
							activeEntry.total = total;
							emit("activity-changed", {});
						},
					});
					sections = listAllCorpusSections(corpusSourceId);
				}
			}

			// Step 3: Check threshold policy.
			const allChunks = listCorpusChunksForSource(corpusSourceId);
			const totalTokens = allChunks.reduce((sum, c) => sum + c.tokenEstimate, 0);
			const fileCount = source.sourceMeta?.fileCount ?? 1;
			if (
				!options.force &&
				!shouldCompileSource({
					tokenEstimate: totalTokens,
					fileCount,
					visualOnly: Boolean(source.sourceMeta?.visualOnly),
				})
			) {
				upsertCorpusSourceDossier({
					corpusSourceId,
					contentFp,
					compileStatus: "not_needed",
					windowsTotal: 0,
					windowsDone: 0,
					extractedProblemCount: 0,
				});
				return {
					ok: true,
					status: "not_needed",
					windowsRun: 0,
					windowsSkipped: 0,
					extractedProblemCount: 0,
				};
			}

			// Step 4: Content-fingerprinted cross-source reuse at $0!
			if (!options.force) {
				const reusable = findReusableCompiledDossierByFp(contentFp, corpusSourceId, CURRENT_CORPUS_COMPILER_VERSION);
				if (reusable && cloneCompiledArtifactsFromSource(reusable.corpusSourceId, corpusSourceId, contentFp)) {
					notifyCurriculaForSource(corpusSourceId);
					return {
						ok: true,
						status: "ready",
						reused: true,
						windowsRun: 0,
						windowsSkipped: reusable.windowsTotal,
						extractedProblemCount: reusable.extractedProblemCount,
					};
				}
			}

			// Step 5: Partition into 10k-16k token windows.
			const windows = partitionSectionsIntoWindows(sections);
			if (windows.length === 0) {
				upsertCorpusSourceDossier({
					corpusSourceId,
					contentFp,
					compileStatus: "not_needed",
					windowsTotal: 0,
					windowsDone: 0,
					extractedProblemCount: 0,
				});
				return {
					ok: true,
					status: "not_needed",
					windowsRun: 0,
					windowsSkipped: 0,
					extractedProblemCount: 0,
				};
			}

			const engine = options.engineOverride ?? resolveCorpusCompilerEngine();
			if (!engine) {
				upsertCorpusSourceDossier({
					corpusSourceId,
					contentFp,
					compileStatus: "pending",
					compileError: "No cheap-slot model configured for corpus indexing.",
					windowsTotal: windows.length,
					windowsDone: 0,
				});
				return {
					ok: false,
					status: "model_unavailable",
					windowsRun: 0,
					windowsSkipped: 0,
					extractedProblemCount: countExtractedProblems(corpusSourceId),
					error: "No cheap-slot model configured for corpus indexing.",
				};
			}

			const modelId = `${engine.model.provider}:${engine.model.id}`;
			activeEntry.phase = "indexing";
			activeEntry.model = modelId;
			activeEntry.total = windows.length;

			// Identify windows already compiled (crash-resumable skip unless `force`).
			const pendingWindows: CorpusCompilationWindow[] = [];
			let windowsSkipped = 0;
			for (const w of windows) {
				const alreadyDone = !options.force && w.sections.every((s) => Boolean(s.summary && s.summary.trim()));
				if (alreadyDone) windowsSkipped++;
				else pendingWindows.push(w);
			}

			activeEntry.done = windowsSkipped;
			upsertCorpusSourceDossier({
				corpusSourceId,
				contentFp,
				compileStatus: "running",
				compileError: null,
				modelId,
				windowsTotal: windows.length,
				windowsDone: windowsSkipped,
				extractedProblemCount: countExtractedProblems(corpusSourceId),
			});
			emit("activity-changed", {});

			const chunksByIdx = new Map(allChunks.map((c) => [c.chunkIndex, c]));
			const usageSteps: CallUsage[] = [];
			const recordStepUsage = (usage: import("@earendil-works/pi-ai").Usage) => {
				usageSteps.push({
					inputTokens: usage.input,
					outputTokens: usage.output,
					cacheReadTokens: usage.cacheRead,
					cacheWriteTokens: usage.cacheWrite,
					cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
					reasoningTokens: usage.reasoning ?? 0,
				});
			};

			let windowsRun = 0;
			let firstWindowError: string | null = null;
			const queue = [...pendingWindows];

			const configuredConcurrency = effectiveSettings().agent.workerRequestConcurrency;
			const maxConcurrency = Math.min(
				MAX_MAP_CONCURRENCY,
				Math.max(1, Number.isFinite(configuredConcurrency) ? configuredConcurrency : MAX_MAP_CONCURRENCY),
			);
			const workerCount = Math.min(maxConcurrency, Math.max(1, queue.length));
			await Promise.all(
				Array.from({ length: workerCount }, async () => {
					for (;;) {
						if (controller.signal.aborted) return;
						const next = queue.shift();
						if (!next) return;
						const slices = buildSlicesForWindow(next, chunksByIdx);
						try {
							const compiled = await compileWindowWithHalfSplitRetry({
								sourceTitle: source.title,
								slices,
								engine,
								signal: controller.signal,
								onStep: recordStepUsage,
							});

							const baseProblemOrder = next.windowIndex * 100;
							withDb((db) => {
								withTransaction(db, () => {
									commitCompiledWindowTx(db, {
										corpusSourceId,
										windowSectionIds: next.sectionIds,
										sectionUpdates: compiled.sectionSummaries.map((s) => ({
											sectionId: s.sectionId,
											summary: s.summary,
											notes: s.notes,
										})),
										problems: compiled.problems.map((p, idx) => ({
											sectionId: p.sectionId,
											orderIndex: baseProblemOrder + idx,
											kind: p.kind,
											label: p.label,
											title: p.title,
											gist: p.gist,
											fullStatement: p.fullStatement,
											hasWorkedSolution: p.hasWorkedSolution,
											difficultyHint: p.difficultyHint,
											filePath: p.filePath,
											pageStart: p.pageStart,
											pageEnd: p.pageEnd,
											chunkStart: p.chunkStart,
											chunkEnd: p.chunkEnd,
										})),
									});
								});
							});

							windowsRun++;
							activeEntry.done = windowsSkipped + windowsRun;
							emit("activity-changed", {});
							options.onWindowCommitted?.(next.windowIndex);
						} catch (err) {
							if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
								return;
							}
							if (!firstWindowError) {
								firstWindowError = err instanceof Error ? err.message : String(err);
							}
						}
					}
				}),
			);

			const totalCompleted = windowsSkipped + windowsRun;
			const extractedProblemCount = countExtractedProblems(corpusSourceId);

			if (controller.signal.aborted || firstWindowError || totalCompleted < windows.length) {
				const finalStatus = totalCompleted > 0 ? "partial" : "failed";
				upsertCorpusSourceDossier({
					corpusSourceId,
					contentFp,
					compileStatus: finalStatus,
					compileError: controller.signal.aborted ? "Indexing stopped by learner." : firstWindowError,
					modelId,
					windowsTotal: windows.length,
					windowsDone: totalCompleted,
					extractedProblemCount,
					usageJson: JSON.stringify({ model: modelId, steps: usageSteps }),
				});
				notifyCurriculaForSource(corpusSourceId);
				return {
					ok: false,
					status: finalStatus,
					windowsRun,
					windowsSkipped,
					extractedProblemCount,
					error: firstWindowError ?? (controller.signal.aborted ? "aborted" : undefined),
				};
			}

			// Step 6: Reduce Stage (1 cheap call over section summaries — never raw chunks).
			activeEntry.phase = "synthesizing";
			emit("activity-changed", {});
			const refreshedSections = listAllCorpusSections(corpusSourceId);
			const reduced = await runCorpusDossierReducer({
				sourceTitle: source.title,
				format: source.format,
				sections: refreshedSections,
				totalExtractedProblems: extractedProblemCount,
				engine,
				signal: controller.signal,
				onStep: (u) => recordStepUsage(u),
			});

			const now = new Date().toISOString();
			upsertCorpusSourceDossier({
				corpusSourceId,
				contentFp,
				compileStatus: "ready",
				compileError: null,
				modelId,
				pedagogicalVoice: reduced.pedagogicalVoice,
				overallArc: reduced.overallArc,
				notationConventions: reduced.notationConventions,
				windowsTotal: windows.length,
				windowsDone: windows.length,
				extractedProblemCount,
				usageJson: JSON.stringify({ model: modelId, steps: usageSteps }),
				compiledAt: now,
			});
			notifyCurriculaForSource(corpusSourceId);

			return {
				ok: true,
				status: "ready",
				windowsRun,
				windowsSkipped,
				extractedProblemCount,
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			const prev = getCorpusSourceDossier(corpusSourceId);
			const status = (prev?.windowsDone ?? 0) > 0 ? "partial" : "failed";
			upsertCorpusSourceDossier({
				corpusSourceId,
				contentFp: source.contentFp || `src:${source.id}`,
				compileStatus: status,
				compileError: message,
				windowsTotal: prev?.windowsTotal ?? 0,
				windowsDone: prev?.windowsDone ?? 0,
				extractedProblemCount: countExtractedProblems(corpusSourceId),
			});
			return {
				ok: false,
				status,
				windowsRun: 0,
				windowsSkipped: prev?.windowsDone ?? 0,
				extractedProblemCount: countExtractedProblems(corpusSourceId),
				error: message,
			};
		} finally {
			options.signal?.removeEventListener("abort", onCallerAbort);
			if (compilationsMap().get(corpusSourceId) === activeEntry) {
				compilationsMap().delete(corpusSourceId);
				emit("activity-changed", {});
			}
		}
	})();

	activeEntry.promise = runPromise;
	compilationsMap().set(corpusSourceId, activeEntry);
	emit("activity-changed", {});
	return runPromise;
}

/**
 * Non-blocking background enqueue fired automatically on curriculum source attach
 * and incremental refresh. Skipped automatically during unit tests unless called
 * explicitly via `compileCorpusSource()`.
 */
export function enqueueCorpusCompilation(corpusSourceId: string, options?: { force?: boolean }): void {
	if (process.env.NODE_ENV === "test") return;
	if (compilationsMap().has(corpusSourceId)) return;
	void compileCorpusSource(corpusSourceId, { force: options?.force }).catch(() => {
		// Background compilation errors are captured on `corpus_source_dossiers.compile_error`.
	});
}
