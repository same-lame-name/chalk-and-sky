import type { GraphNode } from "./contracts.ts";

/** Provenance-based classification of a proposition star in Your Sky.
 *  - `"lesson"`: explored in at least one Teaching session (including notes ideas bridged into a lesson)
 *  - `"notes"`:  only present in imported reference notes (`src_…`) so far */
export type SkyNodeOrigin = "lesson" | "notes";

const isImplicationId = (id: string): boolean => id.startsWith("arg_");

/** Classify a Sky node honestly from its recorded source ids (`nodeSessions`
 *  plus `node.provenance`). Any presence of a real Teaching session makes it
 *  `"lesson"`; notes-only sources return `"notes"`. */
export function classifySkyNodeOrigin(
	node: Pick<GraphNode, "id" | "provenance">,
	sessions: Readonly<Record<string, string>>,
	fileSources: Readonly<Record<string, string>>,
	nodeSessionIds?: readonly string[],
): SkyNodeOrigin {
	const ids = nodeSessionIds && nodeSessionIds.length > 0
		? nodeSessionIds
		: (node.provenance ?? []).map((point) => point.chatId);
	if (ids.length === 0) return "lesson";
	let hasNotes = false;
	for (const id of ids) {
		if (Object.hasOwn(sessions, id)) return "lesson";
		if (Object.hasOwn(fileSources, id) || id.startsWith("src_")) {
			hasNotes = true;
		} else {
			// A deleted/unindexed chat session id (neither file source nor src_)
			// still came from a classroom conversation rather than notes.
			return "lesson";
		}
	}
	return hasNotes ? "notes" : "lesson";
}

/** Partition non-implication proposition ids by origin (`lesson` vs. `notes`-only). */
export function partitionSkyOrigins(
	nodes: readonly GraphNode[],
	sessions: Readonly<Record<string, string>>,
	fileSources: Readonly<Record<string, string>>,
	nodeSessions: Readonly<Record<string, readonly string[]>>,
): { lessonIds: Set<string>; notesOnlyIds: Set<string> } {
	const lessonIds = new Set<string>();
	const notesOnlyIds = new Set<string>();
	for (const node of nodes) {
		if (isImplicationId(node.id)) continue;
		const origin = classifySkyNodeOrigin(node, sessions, fileSources, nodeSessions[node.id]);
		if (origin === "notes") notesOnlyIds.add(node.id);
		else lessonIds.add(node.id);
	}
	return { lessonIds, notesOnlyIds };
}

/** Pick up to `limit` most recent stars that came from classroom lessons, so bulk
 *  imported note files never hijack the "brightest stars: from your recent lessons"
 *  highlight on Home or `/knowledge`. */
export function pickRecentLessonNodeIds(
	nodes: readonly GraphNode[],
	sessions: Readonly<Record<string, string>>,
	fileSources: Readonly<Record<string, string>>,
	nodeSessions: Readonly<Record<string, readonly string[]>>,
	limit = 25,
): Set<string> {
	if (limit <= 0) return new Set();
	return new Set(
		nodes
			.filter(
				(node) =>
					!isImplicationId(node.id) &&
					classifySkyNodeOrigin(node, sessions, fileSources, nodeSessions[node.id]) === "lesson",
			)
			.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
			.slice(0, limit)
			.map((node) => node.id),
	);
}

export interface PipelineRunRow {
	id: string;
	chatId: string;
	title: string;
	phase: string;
	startedAt: number;
	usage?: unknown;
}

export interface GroupedPipelineRun {
	chatId: string;
	title: string;
	phase: string;
	startedAt: number;
	totalParts: number;
	activeParts: number;
	currentPart?: number;
	parts: { id: string; partLabel?: string; phase: string }[];
	isNotes: boolean;
}

const PHASE_PRIORITY: Record<string, number> = {
	merging: 5,
	auditing: 4,
	extracting: 3,
	waiting: 2,
	queued: 1,
};

const CHUNK_SUFFIX_RE = /\s·\s(\d+)\/(\d+)$/;

/** Group per-chunk extraction status rows (`/api/graph/status`) by source `chatId`
 *  so multi-part files render as one calm inspectable row instead of N lines. */
export function groupPipelineRuns(runs: readonly PipelineRunRow[]): GroupedPipelineRun[] {
	const groups = new Map<string, GroupedPipelineRun & { bestPriority: number }>();
	for (const run of runs) {
		const match = CHUNK_SUFFIX_RE.exec(run.title);
		const cleanTitle = match ? run.title.slice(0, match.index) : run.title;
		const partNum = match ? Number(match[1]) : undefined;
		const totalNum = match ? Number(match[2]) : 1;
		const priority = PHASE_PRIORITY[run.phase] ?? 0;
		const partLabel = match ? `${match[1]}/${match[2]}` : undefined;

		const existing = groups.get(run.chatId);
		if (!existing) {
			groups.set(run.chatId, {
				chatId: run.chatId,
				title: cleanTitle,
				phase: run.phase,
				startedAt: run.startedAt,
				totalParts: totalNum,
				activeParts: 1,
				currentPart: partNum,
				parts: [{ id: run.id, partLabel, phase: run.phase }],
				isNotes: run.chatId.startsWith("src_"),
				bestPriority: priority,
			});
			continue;
		}
		existing.activeParts += 1;
		existing.totalParts = Math.max(existing.totalParts, totalNum, existing.activeParts);
		existing.startedAt = Math.min(existing.startedAt, run.startedAt);
		existing.parts.push({ id: run.id, partLabel, phase: run.phase });
		if (priority > existing.bestPriority) {
			existing.bestPriority = priority;
			existing.phase = run.phase;
			if (partNum !== undefined) existing.currentPart = partNum;
		} else if (priority === existing.bestPriority && partNum !== undefined) {
			existing.currentPart = existing.currentPart === undefined ? partNum : Math.min(existing.currentPart, partNum);
		}
	}
	return [...groups.values()]
		.sort((a, b) => a.startedAt - b.startedAt)
		.map(({ bestPriority: _ignored, ...rest }) => rest);
}
