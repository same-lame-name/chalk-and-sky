/**
 * Unified Kahn Topological Plan Position & Tail-First SSR Parity Engine (`CS-WS1`).
 *
 * Single browser-safe source of truth for:
 *  - Kahn topological node ordering (`topoOrderPlanNodes`, `topoLayoutPlanNodes`)
 *  - 5-state tail-first SSR prefix seeding (`computePlanPrefixSeed`, `INV-06`, `A-6`)
 *  - Monotonic-backfill plan position & completion (`computePlanPosition`, `INV-07`)
 */
import type { PlanEdge, PlanNode, PlanTree } from "./contracts/plan.ts";
import type { LhMessage } from "./native-messages.ts";
import { readPluginQuestionAnswer, readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { normalizeQuizType } from "./question-core.ts";

export type PlanNodeCheckState = "none" | "pending" | "gap" | "awaiting_followup" | "verified";

export interface PlanOpenCheckEntry {
	readonly nodeId: string;
	readonly kind: "quiz" | "explain" | "plugin";
	readonly requiresGrading?: boolean;
}

export interface PlanPrefixSeed {
	readonly visited: readonly string[];
	readonly established: readonly string[];
	readonly current: string | null;
	readonly prefixNodeStates: Readonly<Record<string, PlanNodeCheckState>>;
	readonly prefixOpenChecksByCallId: Readonly<Record<string, PlanOpenCheckEntry>>;
	readonly prefixMaxTopoIndex: number;
	readonly initialComplete: boolean;
	/** Optional unresolved question callIds posed in prefix (for exact cut-boundary parity). */
	readonly prefixPendingQuestionIds?: readonly string[];
	/** Optional `record_lesson_evidence` calls posed in prefix awaiting `toolResult` in tail. */
	readonly prefixPendingEvidenceByCallId?: Readonly<
		Record<string, { readonly nodeId: string; readonly status: "demonstrated" | "gap" | "in_progress" }>
	>;
	/** Optional `explain` callIds that already received a substantive answer in prefix. */
	readonly prefixSubstantiveExplainIds?: readonly string[];
	/** Optional latest check `toolCallId` per node for exact grade-ordering parity across cuts. */
	readonly prefixLatestCheckCallIdByNode?: Readonly<Record<string, string>>;
}

export interface PlanPositionResult {
	readonly orderedNodes: readonly PlanNode[];
	readonly complete: boolean;
	readonly current: string | null;
	readonly visited: ReadonlySet<string>;
	readonly established: ReadonlySet<string>;
	readonly displayIndex: number | null;
	readonly total: number;
	readonly currentTitle: string | null;
	readonly nodeStates: Readonly<Record<string, PlanNodeCheckState>>;
	readonly maxTopoIndex: number;
	readonly hasPendingQuestion: boolean;
}

/** Topological order + longest-path depth (Kahn, authoring tie-break). */
export function topoLayoutPlanNodes<T extends { readonly id: string }>(
	nodes: readonly T[],
	edges: ReadonlyArray<Pick<PlanEdge, "from" | "to">>,
): { order: T[]; depth: Map<string, number> } {
	const index = new Map(nodes.map((n, i) => [n.id, i] as const));
	const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0] as const));
	const dependents = new Map<string, string[]>();
	for (const e of edges) {
		if (!index.has(e.from) || !index.has(e.to)) continue;
		indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
		const list = dependents.get(e.from);
		if (list) list.push(e.to);
		else dependents.set(e.from, [e.to]);
	}
	const ready = nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
	const order: T[] = [];
	const depth = new Map<string, number>();
	const byId = new Map(nodes.map((n) => [n.id, n] as const));
	while (ready.length > 0) {
		ready.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
		const id = ready.shift()!;
		const node = byId.get(id);
		if (node) order.push(node);
		const d = depth.get(id) ?? 0;
		depth.set(id, d);
		for (const t of dependents.get(id) ?? []) {
			if ((depth.get(t) ?? -1) < d + 1) depth.set(t, d + 1);
			const left = (indegree.get(t) ?? 0) - 1;
			indegree.set(t, left);
			if (left === 0) ready.push(t);
		}
	}
	for (const n of nodes) {
		if (!depth.has(n.id)) {
			order.push(n);
			depth.set(n.id, 0);
		}
	}
	return { order, depth };
}

/** Single canonical Kahn topological order for a `PlanTree` (authoring tie-break). */
export function topoOrderPlanNodes(tree: PlanTree): PlanNode[] {
	return topoLayoutPlanNodes(tree.nodes, tree.edges).order;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExplainSubstance(details: Record<string, unknown> | undefined): boolean {
	if (!details || details.dismissed === true || details.dontKnow === true) return false;
	if (typeof details.text === "string" && details.text.trim().length > 0) return true;
	const images = details.images;
	if (isPlainRecord(images) && Array.isArray(images.answer) && images.answer.length > 0) return true;
	return false;
}

const EXPLAIN_NON_PASS_RE =
	/\b(?:not quite|incorrect|wrong|misconception|missed the key|missing the key|let(?:'s| us) revisit|try again|doesn't quite hold|does not quite hold|inverted|backwards)\b/i;

function assistantFollowupRejectsExplain(message: LhMessage): boolean {
	if (message.role !== "assistant" || !Array.isArray(message.content)) return false;
	const prose = message.content
		.filter((b): b is { type: "text"; text: string } => b.type === "text" && typeof b.text === "string")
		.map((b) => b.text)
		.join("\n");
	return prose.length > 0 && EXPLAIN_NON_PASS_RE.test(prose);
}

interface InternalFoldState {
	readonly orderedNodes: readonly PlanNode[];
	readonly complete: boolean;
	readonly current: string | null;
	readonly visited: Set<string>;
	readonly established: Set<string>;
	readonly nodeStates: Record<string, PlanNodeCheckState>;
	readonly openChecksByCallId: Map<string, PlanOpenCheckEntry>;
	readonly pendingQuestionIds: Set<string>;
	readonly pendingEvidenceByCallId: Map<string, { readonly nodeId: string; readonly status: "demonstrated" | "gap" | "in_progress" }>;
	readonly substantiveExplainIds: Set<string>;
	readonly latestCheckCallIdByNode: Map<string, string>;
	readonly maxTopoIndex: number;
}

function foldPlanState(
	tree: PlanTree,
	messages: readonly LhMessage[],
	prefixSeed?: PlanPrefixSeed | null,
): InternalFoldState {
	const orderedNodes = topoOrderPlanNodes(tree);
	const topoIdxById = new Map(orderedNodes.map((n, i) => [n.id, i] as const));
	const validIds = new Set(orderedNodes.map((n) => n.id));
	const outgoing = new Set(tree.edges.map((e) => e.from));
	const sinkIds = orderedNodes.filter((n) => !outgoing.has(n.id)).map((n) => n.id);
	const establishedRootIds = new Set(
		orderedNodes.filter((n) => n.established === true && outgoing.has(n.id)).map((n) => n.id),
	);

	const visited = new Set<string>();
	if (prefixSeed) {
		for (const id of prefixSeed.visited) {
			if (validIds.has(id)) visited.add(id);
		}
	}
	let current: string | null = prefixSeed?.current && validIds.has(prefixSeed.current) ? prefixSeed.current : null;
	let maxTopoIndex = typeof prefixSeed?.prefixMaxTopoIndex === "number" ? prefixSeed.prefixMaxTopoIndex : -1;

	const nodeStates: Record<string, PlanNodeCheckState> = {};
	for (const n of orderedNodes) {
		const seeded = prefixSeed?.prefixNodeStates?.[n.id];
		nodeStates[n.id] = seeded ?? "none";
	}

	const openChecksByCallId = new Map<string, PlanOpenCheckEntry>();
	if (prefixSeed?.prefixOpenChecksByCallId) {
		for (const [callId, entry] of Object.entries(prefixSeed.prefixOpenChecksByCallId)) {
			if (validIds.has(entry.nodeId)) {
				openChecksByCallId.set(callId, entry);
			}
		}
	}

	const pendingQuestionIds = new Set<string>();
	if (prefixSeed?.prefixPendingQuestionIds) {
		for (const cid of prefixSeed.prefixPendingQuestionIds) pendingQuestionIds.add(cid);
	} else if (prefixSeed?.prefixOpenChecksByCallId) {
		for (const [callId, entry] of Object.entries(prefixSeed.prefixOpenChecksByCallId)) {
			if (nodeStates[entry.nodeId] === "pending") pendingQuestionIds.add(callId);
		}
	}

	const pendingEvidenceByCallId = new Map<
		string,
		{ readonly nodeId: string; readonly status: "demonstrated" | "gap" | "in_progress" }
	>();
	if (prefixSeed?.prefixPendingEvidenceByCallId) {
		for (const [callId, entry] of Object.entries(prefixSeed.prefixPendingEvidenceByCallId)) {
			if (validIds.has(entry.nodeId)) pendingEvidenceByCallId.set(callId, entry);
		}
	}

	const substantiveExplainIds = new Set<string>(prefixSeed?.prefixSubstantiveExplainIds ?? []);
	const latestCheckCallIdByNode = new Map<string, string>();
	if (prefixSeed?.prefixLatestCheckCallIdByNode) {
		for (const [nid, cid] of Object.entries(prefixSeed.prefixLatestCheckCallIdByNode)) {
			if (validIds.has(nid)) latestCheckCallIdByNode.set(nid, cid);
		}
	} else {
		for (const [cid, entry] of openChecksByCallId) {
			latestCheckCallIdByNode.set(entry.nodeId, cid);
		}
	}

	const advanceCursor = (nodeId: string, allowBackwards: boolean): void => {
		const tIdx = topoIdxById.get(nodeId) ?? -1;
		if (!allowBackwards && tIdx < maxTopoIndex) {
			// Monotonic Backfill Rule (`INV-07`): retroactive `record_lesson_evidence`
			// marks the earlier node covered without pulling `current` backwards.
			visited.add(nodeId);
			return;
		}
		if (current && current !== nodeId) {
			visited.add(current);
		}
		current = nodeId;
		if (tIdx > maxTopoIndex) maxTopoIndex = tIdx;
	};

	const gradeErrorIds = new Set<string>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "record_explanation_grade" && m.isError) {
			gradeErrorIds.add(m.toolCallId);
		}
	}

	for (const message of messages) {
		if (message.role === "toolResult") {
			pendingQuestionIds.delete(message.toolCallId);

			const pendingEv = pendingEvidenceByCallId.get(message.toolCallId);
			if (pendingEv) {
				pendingEvidenceByCallId.delete(message.toolCallId);
				const ok = !message.isError && !(isPlainRecord(message.details) && message.details.ok === false);
				if (ok) {
					advanceCursor(pendingEv.nodeId, false);
					if (pendingEv.status === "demonstrated") {
						nodeStates[pendingEv.nodeId] = "verified";
						latestCheckCallIdByNode.set(pendingEv.nodeId, message.toolCallId);
					} else if (pendingEv.status === "gap") {
						nodeStates[pendingEv.nodeId] = "gap";
						latestCheckCallIdByNode.set(pendingEv.nodeId, message.toolCallId);
					} else if (pendingEv.status === "in_progress") {
						if (nodeStates[pendingEv.nodeId] === "none") {
							nodeStates[pendingEv.nodeId] = "pending";
						}
					}
				}
				continue;
			}

			const openRef = openChecksByCallId.get(message.toolCallId);
			if (!openRef || message.isError) continue;

			const isLatest =
				!latestCheckCallIdByNode.has(openRef.nodeId) ||
				latestCheckCallIdByNode.get(openRef.nodeId) === message.toolCallId;
			const details = isPlainRecord(message.details) ? message.details : undefined;

			if (openRef.kind === "quiz") {
				openChecksByCallId.delete(message.toolCallId);
				if (!isLatest) continue;
				if (details?.correct === true && details.dismissed !== true && details.dontKnow !== true) {
					nodeStates[openRef.nodeId] = "verified";
				} else if (details?.correct === false || details?.dontKnow === true) {
					nodeStates[openRef.nodeId] = "gap";
				}
			} else if (openRef.kind === "explain") {
				if (hasExplainSubstance(details)) {
					substantiveExplainIds.add(message.toolCallId);
				}
				if (details?.dontKnow === true) {
					openChecksByCallId.delete(message.toolCallId);
					if (isLatest) nodeStates[openRef.nodeId] = "gap";
				} else if (hasExplainSubstance(details)) {
					if (isLatest) nodeStates[openRef.nodeId] = "awaiting_followup";
					// Keep in `openChecksByCallId` so a later `record_explanation_grade` can settle it.
				}
			} else if (openRef.kind === "plugin") {
				openChecksByCallId.delete(message.toolCallId);
				if (!isLatest) continue;
				const answer = readPluginQuestionAnswer(message.details);
				if (!answer) continue;
				if (answer.grading !== undefined) {
					if ("result" in answer.grading && isPlainRecord(answer.grading.result)) {
						if (answer.grading.result.status === "passed") {
							nodeStates[openRef.nodeId] = "verified";
						} else if (answer.grading.result.status === "failed") {
							nodeStates[openRef.nodeId] = "gap";
						}
					}
				} else if (openRef.requiresGrading) {
					nodeStates[openRef.nodeId] = "pending";
				} else {
					const hasAnswer =
						answer.answer !== null &&
						answer.answer !== undefined &&
						(typeof answer.answer !== "string" || answer.answer.trim().length > 0);
					if (hasAnswer) {
						nodeStates[openRef.nodeId] = "awaiting_followup";
					}
				}
			}
			continue;
		}

		if (message.role !== "assistant") continue;
		if (message.stopReason === "error" || message.stopReason === "aborted") continue;
		if (!Array.isArray(message.content)) continue;

		let posedAnyQuestionInMessage = false;
		const posedNodeChecksInMessage = new Set<string>();

		for (const [contentIndex, block] of message.content.entries()) {
			if (block.type !== "toolCall") continue;
			const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);

			if (annotation.status === "absent") {
				if (block.name === "record_lesson_evidence") {
					const args = block.arguments as { nodeId?: unknown; status?: unknown } | undefined;
					if (
						typeof args?.nodeId === "string" &&
						validIds.has(args.nodeId) &&
						(args.status === "demonstrated" || args.status === "gap" || args.status === "in_progress")
					) {
						pendingEvidenceByCallId.set(block.id, { nodeId: args.nodeId, status: args.status });
					}
					continue;
				}

				if (block.name === "record_explanation_grade") {
					if (gradeErrorIds.has(block.id)) continue;
					const args = block.arguments as { toolCallId?: unknown; passed?: unknown } | undefined;
					if (typeof args?.toolCallId === "string" && typeof args?.passed === "boolean") {
						const ref = openChecksByCallId.get(args.toolCallId);
						if (ref && ref.kind === "explain") {
							const isLatest =
								!latestCheckCallIdByNode.has(ref.nodeId) ||
								latestCheckCallIdByNode.get(ref.nodeId) === args.toolCallId;
							if (isLatest) {
								if (args.passed && substantiveExplainIds.has(args.toolCallId)) {
									nodeStates[ref.nodeId] = "verified";
								} else if (!args.passed) {
									nodeStates[ref.nodeId] = "gap";
								}
							}
							openChecksByCallId.delete(args.toolCallId);
						}
					}
					continue;
				}

				if (block.name === "ask_user_question") {
					posedAnyQuestionInMessage = true;
					pendingQuestionIds.add(block.id);
					continue;
				}

				if (block.name !== "quiz" && block.name !== "explain") continue;
				posedAnyQuestionInMessage = true;
				pendingQuestionIds.add(block.id);

				const args = block.arguments as { nodeId?: unknown; type?: unknown } | undefined;
				if (typeof args?.nodeId !== "string" || !validIds.has(args.nodeId)) continue;
				const nodeId = args.nodeId;
				advanceCursor(nodeId, true);

				if (normalizeQuizType(args.type) === "predict") continue;
				posedNodeChecksInMessage.add(nodeId);
				nodeStates[nodeId] = "pending";
				openChecksByCallId.set(block.id, { nodeId, kind: block.name });
				latestCheckCallIdByNode.set(nodeId, block.id);
				continue;
			}

			if (annotation.status !== "posed") continue;
			posedAnyQuestionInMessage = true;
			pendingQuestionIds.add(block.id);

			if (annotation.snapshot.variant !== "teach") continue;
			const input = annotation.snapshot.input as { nodeId?: unknown; type?: unknown } | undefined;
			if (typeof input?.nodeId !== "string" || !validIds.has(input.nodeId)) continue;
			const nodeId = input.nodeId;
			advanceCursor(nodeId, true);

			if (normalizeQuizType(input.type) === "predict") continue;
			posedNodeChecksInMessage.add(nodeId);
			nodeStates[nodeId] = "pending";
			openChecksByCallId.set(block.id, {
				nodeId,
				kind: "plugin",
				...(annotation.snapshot.requiresGrading === true ? { requiresGrading: true } : {}),
			});
			latestCheckCallIdByNode.set(nodeId, block.id);
		}

		if (!posedAnyQuestionInMessage) {
			for (const n of orderedNodes) {
				if (nodeStates[n.id] !== "awaiting_followup" || posedNodeChecksInMessage.has(n.id)) continue;
				nodeStates[n.id] = assistantFollowupRejectsExplain(message) ? "gap" : "verified";
			}
		}
	}

	const established = new Set<string>();
	for (const id of establishedRootIds) {
		if (id !== current && !visited.has(id)) {
			established.add(id);
		}
	}

	let coveredCount = 0;
	for (const n of orderedNodes) {
		if (n.id === current || visited.has(n.id) || establishedRootIds.has(n.id)) {
			coveredCount++;
		}
	}
	const hasPendingQuestion = pendingQuestionIds.size > 0;
	const allSinksVerified = sinkIds.length > 0 && sinkIds.every((id) => nodeStates[id] === "verified");
	const complete =
		(coveredCount === orderedNodes.length && !hasPendingQuestion && allSinksVerified) ||
		(messages.length === 0 && prefixSeed?.initialComplete === true);

	return {
		orderedNodes,
		complete,
		current,
		visited,
		established,
		nodeStates,
		openChecksByCallId,
		pendingQuestionIds,
		pendingEvidenceByCallId,
		substantiveExplainIds,
		latestCheckCallIdByNode,
		maxTopoIndex,
	};
}

/**
 * Compute the 5-state SSR prefix seed over `fullMessages.slice(0, sliceStartIdx)`
 * so tail-first SSR (`SSR_TAIL_LIMIT = 20`) preserves bit-for-bit parity with
 * full-history `computePlanPosition(tree, fullMessages)` (`INV-06`, `A-6`).
 */
export function computePlanPrefixSeed(
	tree: PlanTree,
	fullMessages: readonly LhMessage[],
	sliceStartIdx: number,
): PlanPrefixSeed {
	const cut = Math.max(0, Math.min(sliceStartIdx, fullMessages.length));
	const state = foldPlanState(tree, fullMessages.slice(0, cut));
	const openChecksObj: Record<string, PlanOpenCheckEntry> = {};
	for (const [k, v] of state.openChecksByCallId) openChecksObj[k] = v;
	const pendingEvObj: Record<string, { readonly nodeId: string; readonly status: "demonstrated" | "gap" | "in_progress" }> = {};
	for (const [k, v] of state.pendingEvidenceByCallId) pendingEvObj[k] = v;
	const latestByNodeObj: Record<string, string> = {};
	for (const [k, v] of state.latestCheckCallIdByNode) latestByNodeObj[k] = v;

	return {
		visited: [...state.visited],
		established: [...state.established],
		current: state.current,
		prefixNodeStates: { ...state.nodeStates },
		prefixOpenChecksByCallId: openChecksObj,
		prefixMaxTopoIndex: state.maxTopoIndex,
		initialComplete: state.complete,
		...(state.pendingQuestionIds.size > 0 ? { prefixPendingQuestionIds: [...state.pendingQuestionIds] } : {}),
		...(Object.keys(pendingEvObj).length > 0 ? { prefixPendingEvidenceByCallId: pendingEvObj } : {}),
		...(state.substantiveExplainIds.size > 0 ? { prefixSubstantiveExplainIds: [...state.substantiveExplainIds] } : {}),
		...(Object.keys(latestByNodeObj).length > 0 ? { prefixLatestCheckCallIdByNode: latestByNodeObj } : {}),
	};
}

/**
 * Compute unified Kahn-ordered plan position, completion, and 5-state node checks
 * with monotonic backfill protection (`INV-06`, `INV-07`).
 */
export function computePlanPosition(
	tree: PlanTree | null | undefined,
	messages: readonly LhMessage[],
	prefixSeed?: PlanPrefixSeed | null,
): PlanPositionResult {
	if (!tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) {
		return {
			orderedNodes: [],
			complete: false,
			current: null,
			visited: new Set(),
			established: new Set(),
			displayIndex: null,
			total: 0,
			currentTitle: null,
			nodeStates: {},
			maxTopoIndex: -1,
			hasPendingQuestion: false,
		};
	}

	const state = foldPlanState(tree, messages, prefixSeed);
	const total = state.orderedNodes.length;
	if (state.complete) {
		const completedVisited = new Set(state.visited);
		if (state.current) completedVisited.add(state.current);
		return {
			orderedNodes: state.orderedNodes,
			complete: true,
			current: null,
			visited: completedVisited,
			established: state.established,
			displayIndex: total,
			total,
			currentTitle: null,
			nodeStates: state.nodeStates,
			maxTopoIndex: state.maxTopoIndex,
			hasPendingQuestion: state.pendingQuestionIds.size > 0,
		};
	}

	const curIdx = state.current ? state.orderedNodes.findIndex((n) => n.id === state.current) : -1;
	return {
		orderedNodes: state.orderedNodes,
		complete: false,
		current: state.current,
		visited: state.visited,
		established: state.established,
		displayIndex: curIdx >= 0 ? curIdx + 1 : null,
		total,
		currentTitle: curIdx >= 0 ? state.orderedNodes[curIdx]!.title : null,
		nodeStates: state.nodeStates,
		maxTopoIndex: state.maxTopoIndex,
		hasPendingQuestion: state.pendingQuestionIds.size > 0,
	};
}
