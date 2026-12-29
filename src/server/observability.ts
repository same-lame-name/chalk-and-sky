/**
 * Server-side observability surface — the barrel-approved exports the
 * transport layer (app/api/*) reads for background-process status.
 *
 * THE ACTIVITY FEED (2026-09 observability design): the bottom-right dock is
 * visible in every view, so it needs the complete running-process picture —
 * sub-agent jobs across ALL chats (not just the open one) plus the global
 * extraction runs — in one poll. The dock is BACKGROUND PROCESSES ONLY
 * (user decision, 2026-09-11): teaching sessions already have their own
 * observability, so in-flight teacher turns are deliberately NOT in the
 * feed. /api/jobs stays chat-scoped untouched: it is the transcript
 * machinery's poll and carries turnInFlight for the re-attach seam
 * (chat-transport); the dock is a different consumer with a different
 * shape, served here. Single sources of truth are unchanged: the job
 * store and the pipeline registry — this file only composes them.
 *
 * The extraction side of the dock's controls also surfaces here:
 * abortExtraction (true mid-run cancellation, user-decided) is exported
 * from the pipeline's module for the abort route to call.
 */

import { extractionStatuses, type ExtractionPhase } from "../agent/subagents/extraction.ts";
import { autoTitleStatuses, type RunningAutoTitle } from "./auto-title.ts";
import { corpusCompilationStatuses, type RunningCorpusCompilation } from "./corpus-compiler.ts";
import { graphRevision } from "./graph.ts";
import { catalogContextLimits } from "./model-catalog.ts";
import { recoverStaleJobs } from "./jobs.ts";
import { jobCost } from "./pricing.ts";
import { pluginWorkerActivities, type PluginWorkerActivity } from "./plugin-worker-activity.ts";
import { stores } from "./stores.ts";
import type { JobRecord } from "../core/contracts.ts";

export {
	abortExtraction,
	clearExtractionError,
	extractionError,
	ExtractionStageUnavailableError,
	extractionStatuses,
	formatExtractionError,
	isChatExtractionRunning,
	type ExtractionPhase,
	type RunningExtraction,
	type StartChatExtractionResult,
} from "../agent/subagents/extraction.ts";
export { abortAutoTitle, autoTitleStatuses, type RunningAutoTitle } from "./auto-title.ts";
export {
	abortCorpusCompilation,
	corpusCompilationStatuses,
	type RunningCorpusCompilation,
} from "./corpus-compiler.ts";
export const chatStore = stores.chatStore;

/** A running sub-agent job, joined with its chat's title for the dock.
 *  contextLimit (context-meter amendment, owner 2026-09-23): the model's
 *  live catalog limit, resolved SERVER-SIDE from pi's catalog — the dock
 *  reads it off the feed instead of any client-side table. Null when the
 *  model is missing from the catalog (the blob then renders no context
 *  line — never a fake window). */
export interface ActivityJob extends JobRecord {
	costUsd: number | null;
	title: string;
	contextLimit: number | null;
}

/** Standalone plugin task; deliberately has no session identity or result payload. */
export interface ActivityPluginWorker extends PluginWorkerActivity {
	costUsd: number | null;
	contextLimit: number | null;
}

/** One extraction-pipeline JOB (title joined), oldest first. Per-chunk
 *  jobs (owner, 2026-09-28): a multi-chunk source owns SEVERAL rows — id
 *  is the unique job key (source id, or "src#i"), chatId stays the SOURCE
 *  id (abort + chat links are source-scoped), and the title carries the
 *  "· i/N" part suffix. */
export interface ActivityExtraction {
	id: string;
	chatId: string;
	/** Present only when the source is an existing chat. */
	sessionId?: string;
	part?: { i: number; n: number };
	title: string;
	phase: ExtractionPhase;
	startedAt: number;
}

/** The dock's whole world in one payload: every running process, every view.
 *  Jobs are RUNNING-ONLY — finished jobs belong to their chat's transcript;
 *  the blob disappears when the process ends. Costs are joined here through
 *  the server-side Pi pricing adapter; clients never reconstruct rates. */
/** The dock's whole world + the graph's version stamp (wave 6 session
 *  deletion): the payload carries graphRevision (max mtime across the
 *  graph data files — see server/graph.ts) so any view can detect "the
 *  graph changed underneath me" (a merge landed, a deletion purged) and
 *  refetch clusters/layout. Reads never move it; the DELETE response
 *  returns the same stamp. */
export type ActivityAutoTitle = RunningAutoTitle;
export type ActivityCorpusCompilation = RunningCorpusCompilation;

export function activityFeed(): {
	jobs: ActivityJob[];
	pluginWorkers: ActivityPluginWorker[];
	extractions: ActivityExtraction[];
	autoTitles: ActivityAutoTitle[];
	corpusCompilations: ActivityCorpusCompilation[];
	graphRevision: number;
} {
	if (process.env.NODE_ENV !== "test") recoverStaleJobs();
	// Compute provider context limits lazily: idle polls have zero running
	// jobs/workers with usage and should not scan provider keys or catalogs.
	let cachedLimits: Map<string, number> | undefined;
	const contextLimitOf = (model: string): number | null => {
		cachedLimits ??= catalogContextLimits();
		return cachedLimits.get(model) ?? null;
	};
	const runningJobs = stores.jobStore.listRunningJobs
		? stores.jobStore.listRunningJobs()
		: stores.chatStore.listChats().flatMap((c) => stores.jobStore.listJobs(c.id).filter((j) => j.status === "running"));

	const titleCache = new Map<string, string>();
	const titleOf = (chatId: string): string => {
		const cached = titleCache.get(chatId);
		if (cached !== undefined) return cached;
		const meta = stores.chatStore.getChatMeta?.(chatId) ?? stores.chatStore.getChat(chatId);
		const title = meta?.title ?? chatId;
		titleCache.set(chatId, title);
		return title;
	};

	const jobs: ActivityJob[] = [];
	for (const job of runningJobs) {
		// Skip orphan jobs whose parent session was deleted (preserves legacy chat-loop semantics).
		const meta = stores.chatStore.getChatMeta?.(job.chatId) ?? stores.chatStore.getChat(job.chatId);
		if (!meta) continue;
		titleCache.set(job.chatId, meta.title ?? job.chatId);
		jobs.push({
			...job,
			costUsd: jobCost(job),
			title: meta.title ?? job.chatId,
			contextLimit: job.usage ? contextLimitOf(job.usage.model) : null,
		});
	}
	const extractions: ActivityExtraction[] = extractionStatuses().map((run) => {
		const chatExists = run.kind === "chat"
			&& Boolean(stores.chatStore.getChatMeta?.(run.chatId) ?? stores.chatStore.getChat(run.chatId));
		return {
			id: run.part ? `${run.chatId}#${run.part.i}` : run.chatId,
			chatId: run.chatId,
			...(chatExists ? { sessionId: run.chatId } : {}),
			part: run.part,
			title:
				(run.label ?? titleOf(run.chatId)) +
				(run.part ? ` · ${run.part.i}/${run.part.n}` : ""),
			phase: run.phase,
			startedAt: run.startedAt,
		};
	});
	// A native createBackgroundTool job already owns its worker row and durable END.
	// Acceptance and job linkage are synchronous, so the queued→running bridge
	// cannot briefly expose both representations.
	const linked = new Set(jobs.flatMap(job => job.kind === "plugin" && job.plugin?.taskId
		? [`${job.plugin.pluginId}:${job.plugin.taskId}`] : []));
	const pluginWorkers: ActivityPluginWorker[] = pluginWorkerActivities()
		.filter(task => !linked.has(task.id))
		.map(task => ({ ...task, costUsd: jobCost(task),
			contextLimit: task.usage ? contextLimitOf(task.usage.model) : null }))
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	// oldest-first on last activity: the stable blob order (ISO strings sort chronologically)
	jobs.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
	return {
		jobs,
		pluginWorkers,
		extractions: extractions.sort((a, b) => a.startedAt - b.startedAt),
		autoTitles: autoTitleStatuses(),
		corpusCompilations: corpusCompilationStatuses(),
		graphRevision: graphRevision(),
	};
}
