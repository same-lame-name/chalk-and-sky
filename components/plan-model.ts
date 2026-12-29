import {
	computePlanPosition,
	topoLayoutPlanNodes,
	type LhMessage,
	type PlanNodeCheckState,
	type PlanOpenCheckEntry,
	type PlanPositionResult,
	type PlanPrefixSeed,
	type PlanTree,
} from "@/src/core";

/**
 * Pure PlanTree helpers extracted out of `components/plan-block.tsx` so
 * initial `/chat/[id]` bundles NEVER pull in `dagre-d3-es` or `d3-shape`.
 */
export type PlanSteerAvailability = { allowed: true } | { allowed: false; reason: string };

/** A node for layout purposes — the payload's shape and the tree's shape agree. */
export interface LayoutNode {
	id: string;
	title: string;
}

/** Minimal structural message slice (same trick as phases.ts). */
export interface PopupMessage {
	parts: ReadonlyArray<{
		type: string;
		state?: string;
		toolCallId?: string;
		input?: unknown;
		output?: unknown;
		pluginQuestion?: unknown;
		text?: string;
	}>;
}

/** Serialized plan-tree & 5-state progress seed for tail-first SSR when earlier
 *  messages (including plan_init or earlier checks) sit before the loaded slice (`A-6`). */
export interface PlanFallbackSeed {
	tree: PlanTree;
	visited: string[];
	established?: string[];
	current: string | null;
	prefixNodeStates?: Readonly<Record<string, PlanNodeCheckState>>;
	prefixOpenChecksByCallId?: Readonly<Record<string, PlanOpenCheckEntry>>;
	prefixMaxTopoIndex?: number;
	initialComplete?: boolean;
	prefixPendingQuestionIds?: readonly string[];
	prefixPendingEvidenceByCallId?: Readonly<
		Record<string, { readonly nodeId: string; readonly status: "demonstrated" | "gap" | "in_progress" }>
	>;
	prefixSubstantiveExplainIds?: readonly string[];
	prefixLatestCheckCallIdByNode?: Readonly<Record<string, string>>;
}

/** Topological order + longest-path depth (Kahn, authoring tie-break). */
export function topoFor(nodes: readonly LayoutNode[], edges: ReadonlyArray<{ from: string; to: string }>) {
	return topoLayoutPlanNodes(nodes, edges);
}

/** Convert `PlanFallbackSeed` to `PlanPrefixSeed` for `computePlanPosition()` (`INV-06`). */
export function toPlanPrefixSeed(fallback?: PlanFallbackSeed | null): PlanPrefixSeed | null {
	if (!fallback) return null;
	return {
		visited: fallback.visited,
		established: fallback.established ?? [],
		current: fallback.current,
		prefixNodeStates: fallback.prefixNodeStates ?? {},
		prefixOpenChecksByCallId: fallback.prefixOpenChecksByCallId ?? {},
		prefixMaxTopoIndex: typeof fallback.prefixMaxTopoIndex === "number" ? fallback.prefixMaxTopoIndex : -1,
		initialComplete: fallback.initialComplete === true,
		...(fallback.prefixPendingQuestionIds ? { prefixPendingQuestionIds: fallback.prefixPendingQuestionIds } : {}),
		...(fallback.prefixPendingEvidenceByCallId
			? { prefixPendingEvidenceByCallId: fallback.prefixPendingEvidenceByCallId }
			: {}),
		...(fallback.prefixSubstantiveExplainIds
			? { prefixSubstantiveExplainIds: fallback.prefixSubstantiveExplainIds }
			: {}),
		...(fallback.prefixLatestCheckCallIdByNode
			? { prefixLatestCheckCallIdByNode: fallback.prefixLatestCheckCallIdByNode }
			: {}),
	};
}

/**
 * Pure adapter from UI `PopupMessage[]` to minimal `LhMessage[]` so callers
 * without `nativeMessages` still flow through `computePlanPosition()` (`Obs. #9`).
 */
export function popupMessagesToLhMessages(messages: readonly PopupMessage[]): LhMessage[] {
	const out: LhMessage[] = [];
	let seq = 0;
	for (const m of messages) {
		const content: Array<Record<string, unknown>> = [];
		const results: LhMessage[] = [];
		for (const part of m.parts) {
			if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
				content.push({ type: "text", text: part.text });
				continue;
			}
			if (!part.type.startsWith("tool-")) continue;
			const toolName = part.type.slice(5);
			if (
				toolName !== "quiz" &&
				toolName !== "explain" &&
				toolName !== "ask_user_question" &&
				toolName !== "record_lesson_evidence" &&
				toolName !== "record_explanation_grade"
			) {
				continue;
			}
			const id = part.toolCallId ?? `popup_tc_${++seq}`;
			content.push({
				type: "toolCall",
				id,
				name: toolName,
				arguments: (part.input ?? {}) as Record<string, unknown>,
			});
			if (part.state === "output-available" || part.state === "output-error") {
				results.push({
					id: `popup_res_${id}`,
					role: "toolResult",
					toolCallId: id,
					toolName,
					content: [{ type: "text", text: "" }],
					details: part.output ?? null,
					isError: part.state === "output-error",
					timestamp: seq,
				} as unknown as LhMessage);
			}
		}
		if (content.length > 0) {
			out.push({
				id: `popup_a_${++seq}`,
				role: "assistant",
				content,
				timestamp: seq,
			} as unknown as LhMessage);
			out.push(...results);
		}
	}
	return out;
}

/**
 * Compute unified plan position using `src/core/plan-position.ts`: prefers
 * authoritative `nativeMessages` when provided (100% SSR-tail `INV-06` parity)
 * and cleanly falls back to projecting `PopupMessage[]` otherwise.
 */
export function resolvePlanPosition(
	messages: readonly PopupMessage[],
	planFallback?: PlanFallbackSeed | null,
	nativeMessages?: readonly LhMessage[],
): { tree: PlanTree; position: PlanPositionResult } | null {
	const tree = latestTree(messages, planFallback?.tree);
	if (!tree || tree.nodes.length === 0) return null;
	const sourceMessages =
		nativeMessages && nativeMessages.length > 0 ? nativeMessages : popupMessagesToLhMessages(messages);
	const position = computePlanPosition(tree, sourceMessages, toPlanPrefixSeed(planFallback));
	return { tree, position };
}

/** Merge live statuses derived from currently loaded messages with an SSR seed. */
export function mergePlanStatuses(
	live: { current: string | null; visited: ReadonlySet<string>; established?: ReadonlySet<string> },
	fallback?: PlanFallbackSeed | null,
): { current: string | null; visited: Set<string>; established: Set<string> } {
	const current = live.current ?? fallback?.current ?? null;
	const visited = new Set<string>(live.visited);
	if (fallback) {
		for (const id of fallback.visited) visited.add(id);
		if (live.current && fallback.current && live.current !== fallback.current) {
			visited.add(fallback.current);
		}
	}
	const established = new Set<string>(live.established);
	if (fallback?.established) {
		for (const id of fallback.established) established.add(id);
	}
	if (current) established.delete(current);
	for (const id of visited) established.delete(id);
	return {
		current,
		visited,
		established,
	};
}

/** The latest plan tree in the transcript (latest tool-plan_ output),
 *  falling back to an SSR seed when `plan_init` sits before the loaded tail. */
export function latestTree(messages: readonly PopupMessage[], fallback?: PlanTree | null): PlanTree | null {
	for (let m = messages.length - 1; m >= 0; m--) {
		const parts = messages[m]?.parts;
		if (!parts) continue;
		for (let p = parts.length - 1; p >= 0; p--) {
			const part = parts[p]!;
			if (!part.type.startsWith("tool-plan_") || part.state !== "output-available") continue;
			const output = part.output as { tree?: PlanTree } | undefined;
			if (output?.tree && Array.isArray(output.tree.nodes)) return output.tree;
		}
	}
	return fallback ?? null;
}

/** True when the transcript holds a non-empty plan tree (pure, zero Dagre deps). */
export function planExists(messages: readonly PopupMessage[], planFallback?: PlanFallbackSeed | null): boolean {
	const tree = latestTree(messages, planFallback?.tree);
	return !!tree && tree.nodes.length > 0;
}
