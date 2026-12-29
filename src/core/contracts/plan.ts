/**
 * Plan-tree contracts — the session-scoped dependency tree
 *
 * Part of the domain-split contracts (src/core/contracts/): each domain file
 * is owned outright by its stream — cross-domain schema changes go through
 * master. Pure types + protocol docs + tiny pure helpers; type-only imports
 * of "ai" (safe everywhere: server, client, tests). See docs/archive/vision.md.
 */
// ─── Plan tree (vision §2 "formal plan tree") ────────────────────────────────
// A session-scoped dependency tree authored by the teacher via plan tools.
// One substrate with the global graph: tree nodes fold into graph nodes.

export interface PlanNode {
	/** Opaque, agent-chosen slug, stable across edits: "chain-rule-intuition". */
	id: string;
	/** Short label for the tree panel. */
	title: string;
	/** 1-2 sentences: what this node covers. */
	summary?: string;
	/** Optional curriculum objective IDs mapped to this plan node. */
	objectiveIds?: string[];
	/** Optional probe-verified non-sink foundation root (rendered settled; not re-taught). */
	established?: boolean;
}

export interface PlanEdge {
	/** Prerequisite node id. */
	from: string;
	/** Node that depends on `from`. */
	to: string;
}

export interface PlanTree {
	nodes: PlanNode[];
	edges: PlanEdge[];
	/** Increments on every mutation — lets the UI animate/react to changes. */
	version: number;
}

// NOTE (2026-09-11 pivot, docs/archive/probe-teach-split.md): the tree once carried
// `currentNodeId` / `doneNodeIds` — progress fields. They are GONE by
// design: the tree carries structure ONLY; position and visited-ness derive
// from the transcript at render time (derivePlanStatuses below). There is no
// done ledger of any kind. No backwards compatibility for old records.

/** Derived, never stored: status of a node for the panel (vision §2). */
export type PlanNodeStatus = "current" | "visited" | "established" | "upcoming";

// ─── derived statuses: position from CALLS, never from results ─────────────
//
// (2026-09-11 pivot — docs/archive/probe-teach-split.md §3.) The teacher AUTHORS the
// map (plan_init, mermaid — re-callable rewrite) and never tracks progress.
// The quiz `nodeId` means "this question is ABOUT this node" — a position
// signal, never a completion signal. Derivation reads CALLS only:
//   current — the node of the most RECENT tagged quiz call (any state)
//   visited — every node referenced by an EARLIER tagged call
// Consequences: a node spans multiple turns/checks naturally (several
// questions may tag the same node — the map holds still); moving to a new
// node is the teacher's judgment the previous one is finished, regardless of
// check outcomes (a failed check then a move-on is still visited); results
// feed nothing; there is NO fallback current (before the first tagged check
// nothing is current). Untagged checks no longer exist (nodeId is required
// on the teach quiz, owner ruling 2026-09-26). NodeIds missing from the
// current tree are ignored (a rewrite may have dropped the node).

/** Minimal structural message slice — anything with typed parts (mirrors
 * phases.ts: pure, no runtime deps, safe on server, client, and in tests). */
interface PartsCarrier {
	parts: Array<{ type: string; state?: string; input?: unknown; output?: unknown; pluginQuestion?: unknown }>;
}

export interface DerivedPlanStatuses {
	/** The node the most recent tagged quiz/evidence call is about; null before any. */
	current: string | null;
	/** Nodes referenced by earlier tagged transcript calls — been there, monotonic. */
	visited: ReadonlySet<string>;
	/** Non-sink probe-verified foundation roots (`node.established === true && outDegree > 0`)
	 *  not explicitly tagged as current/visited in transcript runs. */
	established: ReadonlySet<string>;
}

/** Statuses of a node: the derived view the plan panel should render. */
export function derivedNodeStatus(statuses: DerivedPlanStatuses, nodeId: string): PlanNodeStatus {
	if (statuses.current === nodeId) return "current";
	if (statuses.visited.has(nodeId)) return "visited";
	if (statuses.established?.has(nodeId)) return "established";
	return "upcoming";
}

export function derivePlanStatuses(tree: PlanTree, messages: readonly PartsCarrier[]): DerivedPlanStatuses {
	const ids = new Set(tree.nodes.map((n) => n.id));
	const runs: string[] = []; // distinct tagged nodes in call order, CONSECUTIVE
	// duplicates collapsed (several checks on one node = one stay on it)
	for (const m of messages) {
		for (const part of m.parts) {
			// Either quizzing tool (quiz/explain), plugin teach question, or clean
			// `record_lesson_evidence` tags position — non-quiz modalities (Drawing Pad
			// sketches, derivations, Socratic exchanges) advance the live map too.
			const snapshot = posedPluginQuestionOfPart(part);
			const isEvidence = part.type === "tool-record_lesson_evidence";
			if (isEvidence) {
				if (part.state === "output-error") continue;
				if ((part.output as { ok?: unknown } | null | undefined)?.ok === false) continue;
			} else if (
				part.pluginQuestion !== undefined
					? snapshot?.variant !== "teach"
					: part.type !== "tool-quiz" && part.type !== "tool-explain"
			) {
				continue;
			}
			const nodeId = ((snapshot?.input ?? part.input) as { nodeId?: unknown } | undefined)?.nodeId;
			if (typeof nodeId !== "string" || !ids.has(nodeId)) continue; // untagged/unknown — moves nothing
			if (runs.at(-1) !== nodeId) runs.push(nodeId);
		}
	}
	const current = runs.at(-1) ?? null;
	const visited = new Set(runs.slice(0, -1));
	// Sink guard parity with `evaluatePlanCompletion`: only non-sink nodes (`outDegree > 0`)
	// may carry `established` status.
	const outgoing = new Set(tree.edges.map((e) => e.from));
	const established = new Set<string>();
	for (const node of tree.nodes) {
		if (node.established === true && outgoing.has(node.id) && node.id !== current && !visited.has(node.id)) {
			established.add(node.id);
		}
	}
	return { current, visited, established };
}

/**
 * The plan tool result (author-once protocol, 2026-09-03): ONE server-side
 * tool, plan_init (tools/plan.ts) — a mermaid `graph TD` block canonicalized
 * into the structured tree, called once at the probe→teach seam and
 * re-callable to rewrite. The former mutation/tracking tools are gone:
 * statuses derive from check outcomes (derivePlanStatuses above), so the
 * tree carries structure, never progress. The tree panel still derives its
 * display from the LATEST plan tool output in the transcript — plus the
 * derived statuses — with no separate state channel.
 */
export interface PlanToolResult {
	ok: boolean;
	error?: string;
	/** The saved tree — SUCCESS results only (owner, context diet
	 *  2026-10-09): this is the record/UI-facing `details` value. The
	 *  agent-facing content never carries it — content is the validated
	 *  nodeIds + reminder; failures carry just the error. The plan
	 *  popup's latestTree seam reads this field. */
	tree?: PlanTree;
}


// ─── the native fold (Wave D: derivePlanStatuses over LhMessage[]) ───────────

import type { LhMessage } from "../native-messages.ts";
import { hasUnresolvedQuestion, pluginQuestionResultMatches } from "../native-message-scans.ts";
import { posedPluginQuestionOfPart } from "../tool-parts.ts";
import { readPluginQuestionAnswer, readPluginQuestionMessageAnnotation } from "../plugin-questions.ts";
import { normalizeQuizType } from "../question-core.ts";

/** The same derivation over the NATIVE record: quiz/explain/plugin-teach CALLS
 *  plus clean `record_lesson_evidence` calls (rejected evidence calls never move position). */
export function derivePlanStatusesLh(tree: PlanTree, messages: readonly LhMessage[]): DerivedPlanStatuses {
	const ids = new Set(tree.nodes.map((n) => n.id));
	const errorEvidenceCallIds = new Set<string>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "record_lesson_evidence") {
			if (m.isError || (isPlainRecord(m.details) && m.details.ok === false)) {
				errorEvidenceCallIds.add(m.toolCallId);
			}
		}
	}
	const runs: string[] = [];
	for (const m of messages) {
		if ((m as { role?: string }).role !== "assistant") continue;
		const stopReason = (m as { stopReason?: string }).stopReason;
		const content = (m as { content?: unknown }).content;
		if (!Array.isArray(content)) continue;
		for (const [contentIndex, block] of (content as Array<{ type?: string; id?: string; name?: string; arguments?: unknown }>).entries()) {
			const annotation = readPluginQuestionMessageAnnotation(m, contentIndex);
			if (block.type !== "toolCall") continue;
			if (annotation.status === "absent" && block.name === "record_lesson_evidence") {
				if (stopReason === "error" || stopReason === "aborted") continue;
				if (typeof block.id === "string" && errorEvidenceCallIds.has(block.id)) continue;
			} else if (
				annotation.status !== "absent"
					? annotation.status !== "posed" || annotation.snapshot.variant !== "teach"
					: block.name !== "quiz" && block.name !== "explain"
			) {
				continue;
			}
			const input = annotation.status === "posed" ? annotation.snapshot.input : block.arguments;
			const nodeId = (input as { nodeId?: unknown } | undefined)?.nodeId;
			if (typeof nodeId !== "string" || !ids.has(nodeId)) continue;
			if (runs.at(-1) !== nodeId) runs.push(nodeId);
		}
	}
	const current = runs.at(-1) ?? null;
	const visited = new Set(runs.slice(0, -1));
	const outgoing = new Set(tree.edges.map((e) => e.from));
	const established = new Set<string>();
	for (const node of tree.nodes) {
		if (node.established === true && outgoing.has(node.id) && node.id !== current && !visited.has(node.id)) {
			established.add(node.id);
		}
	}
	return { current, visited, established };
}

export interface PlanCompletionResult {
	readonly complete: boolean;
	readonly totalNodes: number;
	readonly establishedNodeIds: readonly string[];
	readonly coveredNodeIds: readonly string[];
	readonly uncoveredNodeIds: readonly string[];
	readonly verifiedNodeIds: readonly string[];
	readonly gappedNodeIds: readonly string[];
	readonly sinkNodeIds: readonly string[];
	readonly verifiedSinkNodeIds: readonly string[];
	readonly unverifiedSinkNodeIds: readonly string[];
	readonly hasPendingQuestion: boolean;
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

/**
 * Airtight pure completion evaluator for a teaching `PlanTree` (`B-0C` Seam 4 + WS-4):
 *  1. 100% of `tree.nodes` must be covered (`visited ∪ {current}`).
 *  2. `!hasUnresolvedQuestion(messages)` must hold.
 *  3. Every sink node (`outDegree === 0`) must have a verified post-teaching
 *     check (`normalizeQuizType(type) !== "predict"`) or clean `record_lesson_evidence(status='demonstrated')`
 *     with NO subsequent retry/gap on that sink that has not itself settled cleanly:
 *     - Native `quiz`: non-error result with `correct === true && !dismissed && !dontKnow`.
 *     - Native `explain`: explicit `record_explanation_grade` (or legacy non-error result with
 *       text/images + settled non-rejecting assistant follow-up).
 *     - Clean `record_lesson_evidence`: `status === "demonstrated"` verifies; `status === "gap"`
 *       marks gap (blocks verification); `status === "in_progress"` marks pending without verifying.
 *     - Plugin teach question (e.g. `coding_question`): matched strictly via
 *       `pluginQuestionResultMatches`; if graded (or `requiresGrading`), requires
 *       `"result" in grading && grading.result.status === "passed"`; if ungraded,
 *       requires non-empty answer + settled non-error assistant follow-up without retry.
 */
export function evaluatePlanCompletion(
	tree: PlanTree | null | undefined,
	messages: readonly LhMessage[],
): PlanCompletionResult {
	const hasPendingQuestion = hasUnresolvedQuestion(messages);
	if (!tree || tree.nodes.length === 0) {
		return {
			complete: false,
			totalNodes: 0,
			establishedNodeIds: [],
			coveredNodeIds: [],
			uncoveredNodeIds: [],
			verifiedNodeIds: [],
			gappedNodeIds: [],
			sinkNodeIds: [],
			verifiedSinkNodeIds: [],
			unverifiedSinkNodeIds: [],
			hasPendingQuestion,
		};
	}

	const outgoing = new Set(tree.edges.map((e) => e.from));
	const sinkSet = new Set(tree.nodes.filter((n) => !outgoing.has(n.id)).map((n) => n.id));
	const sinkNodeIds = [...sinkSet];

	// Defensive guard: only non-sink (`outDegree > 0`) nodes may count as pre-established.
	// Sinks can never bypass coverage or verification via `established: true`.
	const establishedNodeIds = tree.nodes
		.filter((n) => n.established === true && outgoing.has(n.id))
		.map((n) => n.id);

	const transcriptOnlyTree: PlanTree = tree.nodes.some((n) => n.established === true)
		? { ...tree, nodes: tree.nodes.map((n) => (n.established ? { ...n, established: undefined } : n)) }
		: tree;
	const transcriptStatuses = derivePlanStatusesLh(transcriptOnlyTree, messages);
	const coveredSet = new Set<string>(transcriptStatuses.visited);
	if (transcriptStatuses.current) coveredSet.add(transcriptStatuses.current);
	for (const id of establishedNodeIds) coveredSet.add(id);
	const coveredNodeIds = tree.nodes.filter((n) => coveredSet.has(n.id)).map((n) => n.id);
	const uncoveredNodeIds = tree.nodes.filter((n) => !coveredSet.has(n.id)).map((n) => n.id);

	// Collect any explicit backstage `record_explanation_grade` outcomes for free-recall `explain` calls
	// and track clean vs errored `record_lesson_evidence` tool results.
	const explanationGrades = new Map<string, { passed: boolean; misconception?: string }>();
	const gradeErrorIds = new Set<string>();
	const cleanEvidenceCallIds = new Set<string>();
	const errorEvidenceCallIds = new Set<string>();

	for (const msg of messages) {
		if (msg.role !== "toolResult") continue;
		if (msg.toolName === "record_explanation_grade" && msg.isError) {
			gradeErrorIds.add(msg.toolCallId);
		} else if (msg.toolName === "record_lesson_evidence") {
			if (msg.isError || (isPlainRecord(msg.details) && msg.details.ok === false)) {
				errorEvidenceCallIds.add(msg.toolCallId);
			} else {
				cleanEvidenceCallIds.add(msg.toolCallId);
			}
		}
	}
	for (const msg of messages) {
		if (msg.role !== "assistant" || msg.stopReason === "error" || msg.stopReason === "aborted") continue;
		if (!Array.isArray(msg.content)) continue;
		for (const block of msg.content) {
			if (block.type !== "toolCall" || block.name !== "record_explanation_grade") continue;
			if (gradeErrorIds.has(block.id)) continue;
			const args = block.arguments as { toolCallId?: unknown; passed?: unknown; misconception?: unknown } | undefined;
			if (typeof args?.toolCallId === "string" && typeof args?.passed === "boolean") {
				explanationGrades.set(args.toolCallId, {
					passed: args.passed,
					...(typeof args.misconception === "string" && args.misconception.trim()
						? { misconception: args.misconception.trim() }
						: {}),
				});
			}
		}
	}

	const verifiedNodeIds: string[] = [];
	const gappedNodeIds: string[] = [];
	const verifiedSinkNodeIds: string[] = [];
	const unverifiedSinkNodeIds: string[] = [];

	for (const node of tree.nodes) {
		const targetNodeId = node.id;
		let state: "none" | "pending" | "gap" | "awaiting_followup" | "verified" = "none";
		let awaitingFollowupAfterIndex = -1;

		for (let mi = 0; mi < messages.length; mi++) {
			const message = messages[mi]!;
			if (message.role !== "assistant") continue;
			if (message.stopReason === "error" || message.stopReason === "aborted") continue;
			if (!Array.isArray(message.content)) continue;

			let posedNodeCheckInMessage = false;
			let posedAnyQuestionInMessage = false;

			for (const [contentIndex, block] of message.content.entries()) {
				if (block.type !== "toolCall") continue;
				const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);

				if (annotation.status === "absent") {
					if (block.name === "record_lesson_evidence") {
						if (errorEvidenceCallIds.has(block.id) || !cleanEvidenceCallIds.has(block.id)) continue;
						const args = block.arguments as { nodeId?: unknown; status?: unknown } | undefined;
						if (args?.nodeId !== targetNodeId) continue;
						if (args.status === "demonstrated") {
							state = "verified";
							awaitingFollowupAfterIndex = -1;
						} else if (args.status === "gap") {
							state = "gap";
							awaitingFollowupAfterIndex = -1;
						} else if (args.status === "in_progress") {
							if (state === "none") state = "pending";
						}
						continue;
					}

					if (block.name === "ask_user_question" || block.name === "quiz" || block.name === "explain") {
						posedAnyQuestionInMessage = true;
					}
					if (block.name !== "quiz" && block.name !== "explain") continue;
					const args = block.arguments as { nodeId?: unknown; type?: unknown } | undefined;
					if (args?.nodeId !== targetNodeId) continue;
					if (normalizeQuizType(args?.type) === "predict") continue;

					posedNodeCheckInMessage = true;
					state = "pending";
					awaitingFollowupAfterIndex = -1;

					let matchedIndex = -1;
					for (let ri = mi + 1; ri < messages.length; ri++) {
						const candidate = messages[ri]!;
						if (
							candidate.role === "toolResult" &&
							!candidate.isError &&
							candidate.toolCallId === block.id &&
							candidate.toolName === block.name
						) {
							matchedIndex = ri;
							break;
						}
					}
					if (matchedIndex < 0) continue;
					const result = messages[matchedIndex]!;
					if (result.role !== "toolResult") continue;
					const details = isPlainRecord(result.details) ? result.details : undefined;

					if (block.name === "quiz") {
						if (details?.correct === true && details.dismissed !== true && details.dontKnow !== true) {
							state = "verified";
						} else if (details?.correct === false || details?.dontKnow === true) {
							state = "gap";
						}
					} else {
						const explicitGrade = explanationGrades.get(block.id);
						if (explicitGrade !== undefined) {
							if (explicitGrade.passed && hasExplainSubstance(details)) {
								state = "verified";
							} else if (!explicitGrade.passed) {
								state = "gap";
							}
						} else if (details?.dontKnow === true) {
							state = "gap";
						} else if (hasExplainSubstance(details)) {
							state = "awaiting_followup";
							awaitingFollowupAfterIndex = matchedIndex;
						}
					}
					continue;
				}

				if (annotation.status === "posed") {
					posedAnyQuestionInMessage = true;
				}
				if (annotation.status !== "posed" || annotation.snapshot.variant !== "teach") continue;
				const input = annotation.snapshot.input as { nodeId?: unknown; type?: unknown } | undefined;
				if (input?.nodeId !== targetNodeId) continue;
				if (normalizeQuizType(input?.type) === "predict") continue;

				posedNodeCheckInMessage = true;
				state = "pending";
				awaitingFollowupAfterIndex = -1;

				const occurrence = {
					messageId: message.id,
					contentIndex,
					toolCallId: block.id,
					toolName: block.name,
				};
				let matchedIndex = -1;
				for (let ri = mi + 1; ri < messages.length; ri++) {
					if (pluginQuestionResultMatches(messages[ri]!, occurrence, annotation)) {
						matchedIndex = ri;
						break;
					}
				}
				if (matchedIndex < 0) continue;
				const result = messages[matchedIndex]!;
				if (result.role !== "toolResult") continue;
				const answer = readPluginQuestionAnswer(result.details, annotation.snapshot);
				if (!answer) continue;

				if (answer.grading !== undefined) {
					if (
						"result" in answer.grading &&
						isPlainRecord(answer.grading.result) &&
						answer.grading.result.status === "passed"
					) {
						state = "verified";
					} else if (
						"result" in answer.grading &&
						isPlainRecord(answer.grading.result) &&
						answer.grading.result.status === "failed"
					) {
						state = "gap";
					}
				} else if (annotation.snapshot.requiresGrading === true) {
					// Graded question missing a grading payload is never verified.
					state = "pending";
				} else {
					const hasAnswer =
						answer.answer !== null &&
						answer.answer !== undefined &&
						(typeof answer.answer !== "string" || answer.answer.trim().length > 0);
					if (hasAnswer) {
						state = "awaiting_followup";
						awaitingFollowupAfterIndex = matchedIndex;
					}
				}
			}

			if (
				!posedNodeCheckInMessage &&
				!posedAnyQuestionInMessage &&
				state === "awaiting_followup" &&
				mi > awaitingFollowupAfterIndex
			) {
				if (!assistantFollowupRejectsExplain(message)) {
					state = "verified";
				} else {
					state = "gap";
				}
			}
		}

		if (state === "verified") {
			verifiedNodeIds.push(targetNodeId);
			if (sinkSet.has(targetNodeId)) verifiedSinkNodeIds.push(targetNodeId);
		} else {
			if (state === "gap") gappedNodeIds.push(targetNodeId);
			if (sinkSet.has(targetNodeId)) unverifiedSinkNodeIds.push(targetNodeId);
		}
	}

	const complete =
		coveredNodeIds.length === tree.nodes.length &&
		!hasPendingQuestion &&
		sinkNodeIds.length > 0 &&
		unverifiedSinkNodeIds.length === 0;

	return {
		complete,
		totalNodes: tree.nodes.length,
		establishedNodeIds,
		coveredNodeIds,
		uncoveredNodeIds,
		verifiedNodeIds,
		gappedNodeIds,
		sinkNodeIds,
		verifiedSinkNodeIds,
		unverifiedSinkNodeIds,
		hasPendingQuestion,
	};
}

function capNodeList(items: readonly string[], max = 5): string {
	if (items.length <= max) return items.join(", ");
	return `${items.slice(0, max).join(", ")} +${items.length - max} more`;
}

/**
 * Pure, deterministic ~30-50 token `[Plan Map: ...]` status line injected strictly
 * into model-facing tool results (KV-cache-safe, zero UI exposure) so the Teacher
 * always knows exact covered/uncovered/gapped/sink-verified status before wrap-up.
 */
export function formatPlanMapStatusLine(
	tree: PlanTree | null | undefined,
	messages: readonly LhMessage[],
): string | null {
	if (!tree || tree.nodes.length === 0) return null;
	const statuses = derivePlanStatusesLh(tree, messages);
	const completion = evaluatePlanCompletion(tree, messages);
	const nodeById = new Map(tree.nodes.map((n) => [n.id, n]));
	const verifiedSet = new Set(completion.verifiedNodeIds);
	const gappedSet = new Set(completion.gappedNodeIds);

	// Detect nodes that have ONLY received `record_lesson_evidence(status='in_progress')`
	// and still await a verified demonstration or passed check.
	const cleanEvidenceIds = new Set<string>();
	for (const m of messages) {
		if (
			m.role === "toolResult" &&
			m.toolName === "record_lesson_evidence" &&
			!m.isError &&
			!(isPlainRecord(m.details) && m.details.ok === false)
		) {
			cleanEvidenceIds.add(m.toolCallId);
		}
	}
	const inProgressOnlyNodes = new Set<string>();
	for (const m of messages) {
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		if (!Array.isArray(m.content)) continue;
		for (const block of m.content) {
			if (block.type !== "toolCall" || block.name !== "record_lesson_evidence") continue;
			if (!cleanEvidenceIds.has(block.id)) continue;
			const args = block.arguments as { nodeId?: unknown; status?: unknown } | undefined;
			if (typeof args?.nodeId !== "string" || !nodeById.has(args.nodeId)) continue;
			if (args.status === "in_progress" && !verifiedSet.has(args.nodeId) && !gappedSet.has(args.nodeId)) {
				inProgressOnlyNodes.add(args.nodeId);
			} else if (args.status === "demonstrated" || args.status === "gap") {
				inProgressOnlyNodes.delete(args.nodeId);
			}
		}
	}

	const formatWithObj = (id: string): string => {
		const objs = nodeById.get(id)?.objectiveIds;
		return objs && objs.length > 0 ? `${id} (${objs.join(", ")})` : id;
	};

	const establishedSet = new Set(completion.establishedNodeIds);
	const segments: string[] = [];
	if (establishedSet.size > 0) {
		const taughtTotal = completion.totalNodes - establishedSet.size;
		const taughtCovered = completion.coveredNodeIds.filter((id) => !establishedSet.has(id)).length;
		segments.push(`${establishedSet.size} pre-known`);
		segments.push(`${taughtCovered}/${taughtTotal} taught covered`);
	} else {
		segments.push(`${completion.coveredNodeIds.length}/${completion.totalNodes} covered`);
	}
	if (statuses.current) {
		segments.push(`current: ${statuses.current}`);
	}
	if (completion.uncoveredNodeIds.length > 0) {
		segments.push(`uncovered: ${capNodeList(completion.uncoveredNodeIds.map(formatWithObj))}`);
	}

	const pendingSinks = completion.unverifiedSinkNodeIds.filter((id) => inProgressOnlyNodes.has(id));
	const otherUnverifiedSinks = completion.unverifiedSinkNodeIds.filter((id) => !inProgressOnlyNodes.has(id));
	const nonSinkPending = [...inProgressOnlyNodes].filter((id) => !pendingSinks.includes(id));

	if (nonSinkPending.length > 0) {
		segments.push(`pending verification: ${capNodeList(nonSinkPending)}`);
	}
	if (completion.gappedNodeIds.length > 0) {
		segments.push(`unresolved gap: ${capNodeList(completion.gappedNodeIds)}`);
	}

	let sinkDetail = "";
	if (pendingSinks.length > 0 && otherUnverifiedSinks.length > 0) {
		sinkDetail = ` (pending verification: ${capNodeList(pendingSinks)}; unverified: ${capNodeList(otherUnverifiedSinks)})`;
	} else if (pendingSinks.length > 0) {
		sinkDetail = ` (pending verification: ${capNodeList(pendingSinks)})`;
	} else if (otherUnverifiedSinks.length > 0) {
		sinkDetail = ` (unverified: ${capNodeList(otherUnverifiedSinks)})`;
	}
	segments.push(`sinks verified: ${completion.verifiedSinkNodeIds.length}/${completion.sinkNodeIds.length}${sinkDetail}`);

	if (completion.hasPendingQuestion) {
		segments.push("pending question open");
	}
	segments.push(completion.complete ? "lesson ready to wrap up" : "lesson incomplete");

	return `[Plan Map: ${segments.join(" · ")}]`;
}
