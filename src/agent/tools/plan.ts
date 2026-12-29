import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, serverExecute, toToolResult } from "../tool-execute.ts";
import { formatPlanMapStatusLine, type PlanToolResult, type PlanTree } from "../../core/contracts.ts";
import { evaluatePlanCompletion } from "../../core/contracts/plan.ts";
import { hasProbeDone, pluginQuestionResultMatches, type LhMessage } from "../../core/native-messages.ts";
import {
	readPluginQuestionAnswer,
	readPluginQuestionCancellation,
	readPluginQuestionMessageAnnotation,
} from "../../core/plugin-questions.ts";
import type { ChatStore } from "../../core/ports.ts";
import { createTree, PlanTreeError } from "../../core/plan-tree.ts";
import { parseMermaidPlan } from "./mermaid-plan.ts";

/** The binding-id reminder riding plan_init's slim content (owner,
 *  2026-10-09): plan_init is the exact moment the node ids become
 *  load-bearing — every later quiz/explain/record_lesson_evidence call must reference one. */
const PLAN_NODE_IDS_REMINDER =
	"These are the plan's node ids — the only valid nodeId values for every quiz, explain, and record_lesson_evidence call from here on. Reference them exactly.";

/** What the plan tools close over (the plan-tree half of the tool context). */
export interface PlanToolContext {
	chatId: string;
	/** The storage port plan tools persist through. */
	chatStore: ChatStore;
	/** Optional live unit objectives for validating `plan_init.nodeObjectives` in curriculum lessons. */
	unitObjectives?: () => ReadonlyArray<{ id: string; text: string }>;
	/** Optional read-only validator for `curriculumProblemId` on posed `quiz`/`explain` checks. */
	validateUnitProblemId?: (problemId: string) => { ok: true } | { ok: false; error: string };
	/** Optional WS-2 banked curriculum problem hook (`curriculum_problems.used_in_lesson = 1`). */
	markProblemUsedInLesson?: (problemId: string) => { ok: true; note?: string } | { ok: false; error: string };
}

/**
 * Turn-scoped live Plan Map ledger (WS-4 Pillar 2, mirroring `PracticeGate`):
 * captures intra-turn `plan_init`, `record_lesson_evidence`, and
 * `record_explanation_grade` events before `persistTurn()` commits so
 * same-turn `[Plan Map: ...]` status echoes always reflect millisecond-fresh truth.
 */
export interface LessonPlanLedger {
	/** Latest PlanTree saved in this turn (overrides stale chatStore tree if plan_init ran this turn). */
	tree?: PlanTree;
	/** Clean intra-turn tool calls + synthetic results not yet committed by persistTurn(). */
	inTurnEvents: LhMessage[];
}

export function createLessonPlanLedger(): LessonPlanLedger {
	return { inTurnEvents: [] };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function appendLedgerEvent(
	ledger: LessonPlanLedger | undefined,
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown>,
	details: Record<string, unknown>,
): void {
	if (!ledger) return;
	const now = Date.now();
	ledger.inTurnEvents.push(
		{
			id: `ledger_a_${toolCallId}_${ledger.inTurnEvents.length}`,
			role: "assistant",
			api: "faux",
			provider: "synthetic",
			model: "lesson-ledger",
			content: [{ type: "toolCall", id: toolCallId, name: toolName, arguments: args }],
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "toolUse",
			timestamp: now,
		} as LhMessage,
		{
			id: `ledger_tr_${toolCallId}_${ledger.inTurnEvents.length}`,
			role: "toolResult",
			toolCallId,
			toolName,
			content: [{ type: "text", text: "ok" }],
			details,
			isError: false,
			timestamp: now,
		} as LhMessage,
	);
}

function livePlanStatusLine(
	ctx: Pick<PlanToolContext, "chatId" | "chatStore">,
	ledger?: LessonPlanLedger,
	treeOverride?: PlanTree,
): string | null {
	const record = ctx.chatStore.getChat(ctx.chatId);
	const tree = treeOverride ?? ledger?.tree ?? record?.tree;
	if (!tree) return null;
	const messages = ledger?.inTurnEvents.length
		? [...(record?.messages ?? []), ...ledger.inTurnEvents]
		: (record?.messages ?? []);
	return formatPlanMapStatusLine(tree, messages);
}

/**
 * The plan tool — AUTHOR-ONCE protocol (2026-09-03 design pass): the teacher
 * WRITES the map and never tracks progress. One tool, plan_init, takes the
 * whole dependency map as a mermaid `graph TD` block:
 *
 *   - call it ONCE right after the probe concludes, to present the map (the
 *     LEARNER'S ACCEPTANCE of the presented plan, not this call, ends
 *     planning — docs/archive/probe-teach-split.md §4)
 *   - statuses (current / visited / upcoming) are DERIVED from the quiz
 *     nodeId tags the teacher fires (contracts.ts derivePlanStatuses) — the
 *     teacher never declares them, and there is no "done" bookkeeping
 *   - re-call it any time the map is wrong: the new block replaces the tree
 *     wholesale. Node slugs are permanent — the map tracks nothing between
 *     rewrites
 *   - checks name the node they assess (quiz nodeId, validated against the
 *     live tree at the call boundary) — that tag is the only thing statuses
 *     derive from
 *
 * The former mutation tools (add/update/remove node/edge, set_current,
 * mark_done) are gone by design: restructuring is a rewrite, tracking is
 * derived. SERVER-SIDE with execute: parse → validate → persist. The
 * result is CONTEXT-SLIM (owner, context diet 2026-10-09): the model
 * WROTE the mermaid one message ago, so content never echoes the tree —
 * it carries the validated nodeIds + the binding-nodeId reminder (the
 * exact moment the ids become load-bearing); `details` keeps the full
 * tree for the record and the plan popup (latestTree reads it — the
 * agent-invisible channel, serializer-verified).
 */
const planInitBaseProps = {
	mermaid: Type.String({
		minLength: 1,
		description:
			"Mermaid DAG (`graph TD`, `slug[Short Title] --> next[Title]`; lowercase slugs a-z/0-9/hyphens/underscores; no subgraphs/styles).",
	}),
	establishedNodeIds: Type.Optional(
		Type.Array(Type.String({ minLength: 1 }), {
			description: "Non-sink foundation slugs already established during Probe (downward-closed cut).",
		}),
	),
};

const planInitInput = Type.Object({
	...planInitBaseProps,
	nodeObjectives: Type.Optional(
		Type.Record(Type.String({ minLength: 1 }), Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }), {
			description: "Map plan node slug -> step objective id(s).",
		}),
	),
});

const planInitStandaloneInput = Type.Object(planInitBaseProps);

function hasAnsweredProbeEvidence(messages: readonly LhMessage[]): boolean {
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (m.role === "toolResult") {
			if (m.isError) continue;
			if (m.toolName === "probe" || m.toolName === "recall") {
				const details = isPlainRecord(m.details) ? m.details : undefined;
				if (details?.dismissed === true) continue;
				return true;
			}
			continue;
		}
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		if (!Array.isArray(m.content)) continue;
		for (const [contentIndex, block] of m.content.entries()) {
			if (block.type !== "toolCall") continue;
			const annotation = readPluginQuestionMessageAnnotation(m, contentIndex);
			if (annotation.status !== "posed" || annotation.snapshot.variant !== "probe") continue;
			const occurrence = {
				messageId: m.id,
				contentIndex,
				toolCallId: block.id,
				toolName: block.name,
			};
			for (let ri = i + 1; ri < messages.length; ri++) {
				const candidate = messages[ri]!;
				if (candidate.role !== "toolResult") continue;
				if (!pluginQuestionResultMatches(candidate, occurrence, annotation)) continue;
				if (readPluginQuestionCancellation(candidate.details, annotation.snapshot) !== null) continue;
				if (readPluginQuestionAnswer(candidate.details, annotation.snapshot) !== null) return true;
			}
		}
	}
	return false;
}

export const recordExplanationGradeInput = Type.Object({
	toolCallId: Type.String({ minLength: 1, description: "toolCallId of the graded `explain` check." }),
	passed: Type.Boolean({ description: "True if demonstrated; false if wrong or incomplete." }),
	misconception: Type.Optional(Type.String({ maxLength: 300, description: "Concise misconception when passed=false." })),
});

function validExplainToolCallIds(ctx: Pick<PlanToolContext, "chatId" | "chatStore">): string[] {
	const messages = ctx.chatStore.getChat(ctx.chatId)?.messages ?? [];
	const erroredIds = new Set<string>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "explain" && m.isError) {
			erroredIds.add(m.toolCallId);
		}
	}
	const ids: string[] = [];
	for (const m of messages) {
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		if (!Array.isArray(m.content)) continue;
		for (const block of m.content) {
			if (block.type === "toolCall" && block.name === "explain" && !erroredIds.has(block.id)) {
				ids.push(block.id);
			}
		}
	}
	return ids;
}

export const LESSON_EVIDENCE_MODALITIES = [
	"sketch",
	"derivation",
	"socratic",
	"worked_example",
] as const;

export const LESSON_EVIDENCE_STATUSES = [
	"in_progress",
	"demonstrated",
	"gap",
] as const;

const recordLessonEvidenceBaseProps = {
	nodeId: Type.String({ minLength: 1, description: "Exact plan_init node slug." }),
	modality: Type.Union(
		LESSON_EVIDENCE_MODALITIES.map((m) => Type.Literal(m)),
		{ description: "'sketch', 'derivation', 'socratic', or 'worked_example' (not for quiz/explain/coding_question)." },
	),
	status: Type.Union(
		LESSON_EVIDENCE_STATUSES.map((s) => Type.Literal(s)),
		{ description: "'in_progress' when starting; 'demonstrated' or 'gap' only after inspecting learner work." },
	),
	evidenceSummary: Type.String({ minLength: 4, maxLength: 320, description: "1-sentence factual observation." }),
	evidenceMessageId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "Optional learner message id (defaults to latest)." })),
	misconception: Type.Optional(Type.String({ maxLength: 300, description: "Only when status='gap' with an observed wrong model." })),
};

export const recordLessonEvidenceInput = Type.Object({
	...recordLessonEvidenceBaseProps,
	curriculumProblemId: Type.Optional(
		Type.String({ minLength: 1, maxLength: 120, description: "Banked problem id worked in this activity." }),
	),
});

const recordLessonEvidenceStandaloneInput = Type.Object(recordLessonEvidenceBaseProps);

function detailsHasImages(details: unknown): boolean {
	if (!isPlainRecord(details)) return false;
	const images = details.images;
	if (!images) return false;
	if (Array.isArray(images)) return images.length > 0;
	if (isPlainRecord(images)) {
		return Object.values(images).some((val) => Array.isArray(val) && val.length > 0);
	}
	return false;
}

function collectPostPlanLearnerEvidence(
	messages: readonly LhMessage[],
): Array<{ id: string; hasImage: boolean }> {
	// Scan FORWARD to the first clean `plan_init` so mid-lesson `plan_init` rewrites never invalidate earlier learner work.
	let boundaryIdx = -1;
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (
			m.role === "toolResult" &&
			m.toolName === "plan_init" &&
			!m.isError &&
			!(isPlainRecord(m.details) && m.details.ok === false)
		) {
			boundaryIdx = i;
			break;
		}
	}
	if (boundaryIdx < 0) {
		for (let i = 0; i < messages.length; i++) {
			const m = messages[i]!;
			if (
				m.role === "toolResult" &&
				m.toolName === "probe_done" &&
				!m.isError &&
				!(isPlainRecord(m.details) && m.details.ok === false)
			) {
				boundaryIdx = i;
				break;
			}
		}
	}

	const slice = boundaryIdx >= 0 ? messages.slice(boundaryIdx + 1) : messages;
	const qualifying: Array<{ id: string; hasImage: boolean }> = [];

	for (const m of slice) {
		if (m.role === "user") {
			const content = (m as { content?: unknown }).content;
			let hasText = false;
			let hasImage = false;
			if (typeof content === "string") {
				hasText = content.trim().length > 0;
			} else if (Array.isArray(content)) {
				for (const b of content as Array<{ type?: string; text?: string }>) {
					if (b?.type === "text" && typeof b.text === "string" && b.text.trim().length > 0) hasText = true;
					if (b?.type === "image") hasImage = true;
				}
			}
			if (hasText || hasImage) {
				qualifying.push({ id: m.id, hasImage });
			}
		} else if (
			m.role === "toolResult" &&
			!m.isError &&
			(m.toolName === "ask_user_question" || m.toolName === "explain")
		) {
			const details = isPlainRecord(m.details) ? m.details : undefined;
			if (details?.dismissed === true) continue;
			const contentHasImage =
				Array.isArray(m.content) && m.content.some((b) => b.type === "image");
			const hasImage = detailsHasImages(details) || contentHasImage;
			const hasText =
				(typeof details?.text === "string" && details.text.trim().length > 0) ||
				(typeof details?.thinking === "string" && details.thinking.trim().length > 0) ||
				(Array.isArray(details?.selected) && details.selected.length > 0) ||
				(m.toolName === "ask_user_question" &&
					Array.isArray(m.content) &&
					m.content.some((b) => b.type === "text" && typeof b.text === "string" && b.text.trim().length > 0));
			if (hasText || hasImage) {
				qualifying.push({ id: m.id, hasImage });
			}
		}
	}

	return qualifying;
}

export function createRecordLessonEvidenceTool(
	ctx: PlanToolContext,
	ledger?: LessonPlanLedger,
): AgentTool<any> {
	const curriculumLinked = Boolean(ctx.unitObjectives || ctx.markProblemUsedInLesson || ctx.validateUnitProblemId);
	const schema = curriculumLinked ? recordLessonEvidenceInput : recordLessonEvidenceStandaloneInput;
	return {
		name: "record_lesson_evidence",
		label: "record_lesson_evidence",
		description:
			"Silently log non-quiz work (sketch, derivation, socratic, worked_example) on a Plan Map node ('in_progress' on start; 'demonstrated'/'gap' after inspecting learner work).",
		parameters: schema,
		execute: async (toolCallId, input: {
			nodeId: string;
			modality: (typeof LESSON_EVIDENCE_MODALITIES)[number];
			status: (typeof LESSON_EVIDENCE_STATUSES)[number];
			evidenceSummary: string;
			evidenceMessageId?: string;
			misconception?: string;
			curriculumProblemId?: string;
		}) => {
			const record = ctx.chatStore.getChat(ctx.chatId);
			if (!record) {
				return invalidInputResult("record_lesson_evidence", [`Chat not found: ${ctx.chatId}`]);
			}
			const liveTree = ledger?.tree ?? record.tree;
			if (!liveTree || liveTree.nodes.length === 0) {
				return invalidInputResult("record_lesson_evidence", [
					"No plan map exists yet — call plan_init before recording lesson evidence.",
				]);
			}
			const knownIds = liveTree.nodes.map((n) => n.id);
			const errors: string[] = [];
			if (!knownIds.includes(input.nodeId)) {
				errors.push(
					`nodeId "${input.nodeId}" matches no node in this session's plan map. Copy one of your plan_init slugs exactly (${knownIds.slice(0, 8).join(", ")}${knownIds.length > 8 ? ", …" : ""}).`,
				);
			}

			const trimmedMisconception = input.misconception?.trim() || "";
			if (input.status === "demonstrated" && trimmedMisconception.length > 0) {
				errors.push(
					"Do not supply misconception when status is 'demonstrated'; use status='gap' if a misconception remains.",
				);
			}

			const allMessages = ledger?.inTurnEvents.length
				? [...record.messages, ...ledger.inTurnEvents]
				: record.messages;

			let resolvedEvidenceMessageId: string | undefined;
			if (input.status === "demonstrated" || input.status === "gap") {
				const qualifying = collectPostPlanLearnerEvidence(allMessages);
				if (qualifying.length === 0) {
					errors.push(
						`Cannot record status='${input.status}' before the learner has responded since plan_init — elicit a sketch, derivation, or reasoning response first (use status='in_progress' to move the Plan Map while prompting).`,
					);
				} else {
					const explicitId = input.evidenceMessageId?.trim();
					let resolvedEntry = qualifying.at(-1)!;
					let explicitValid = true;
					if (explicitId) {
						const found = qualifying.find((q) => q.id === explicitId);
						if (!found) {
							errors.push(
								`evidenceMessageId "${explicitId}" does not match any post-plan learner submission. Latest valid learner message id: "${resolvedEntry.id}".`,
							);
							explicitValid = false;
						} else {
							resolvedEntry = found;
						}
					}
					if (explicitValid) {
						resolvedEvidenceMessageId = resolvedEntry.id;
						if (input.modality === "sketch") {
							const hasImageProof = explicitId
								? resolvedEntry.hasImage
								: qualifying.some((q) => q.hasImage);
							if (!hasImageProof) {
								errors.push(
									"No learner sketch or image was found since plan_init — ask the learner to submit their sketch or photo before recording sketch evidence, or use modality='derivation' or 'socratic' if the demonstration was in text.",
								);
							}
						}
					}
				}
			}

			const trimmedProblemId = input.curriculumProblemId?.trim() || "";
			if (trimmedProblemId && ctx.validateUnitProblemId) {
				const validProb = ctx.validateUnitProblemId(trimmedProblemId);
				if (!validProb.ok) {
					errors.push(validProb.error);
				}
			}

			if (errors.length > 0) {
				return invalidInputResult("record_lesson_evidence", errors);
			}

			let problemUsageNote: string | undefined;
			if (trimmedProblemId && ctx.markProblemUsedInLesson) {
				const marked = ctx.markProblemUsedInLesson(trimmedProblemId);
				if (!marked.ok) {
					return invalidInputResult("record_lesson_evidence", [marked.error]);
				}
				if (marked.note?.trim()) problemUsageNote = marked.note.trim();
			}

			const summary = input.evidenceSummary.trim();
			const details: Record<string, unknown> = {
				ok: true,
				nodeId: input.nodeId,
				modality: input.modality,
				status: input.status,
				evidenceSummary: summary,
				...(resolvedEvidenceMessageId ? { evidenceMessageId: resolvedEvidenceMessageId } : {}),
				...(trimmedMisconception ? { misconception: trimmedMisconception } : {}),
				...(trimmedProblemId ? { curriculumProblemId: trimmedProblemId } : {}),
			};

			appendLedgerEvent(
				ledger,
				toolCallId,
				"record_lesson_evidence",
				{
					nodeId: input.nodeId,
					modality: input.modality,
					status: input.status,
					evidenceSummary: summary,
					...(resolvedEvidenceMessageId ? { evidenceMessageId: resolvedEvidenceMessageId } : {}),
					...(trimmedMisconception ? { misconception: trimmedMisconception } : {}),
					...(trimmedProblemId ? { curriculumProblemId: trimmedProblemId } : {}),
				},
				details,
			);

			const statusLine = livePlanStatusLine(ctx, ledger, liveTree);
			const baseText = `Recorded ${input.modality} (${input.status}) on "${input.nodeId}".`;
			const textLines = [baseText];
			if (problemUsageNote) textLines.push(problemUsageNote);
			if (statusLine) textLines.push(statusLine);
			return toToolResult({
				text: textLines.join("\n"),
				details,
			});
		},
	};
}

export function createRecordExplanationGradeTool(
	ctx?: Pick<PlanToolContext, "chatId" | "chatStore">,
	ledger?: LessonPlanLedger,
): AgentTool<typeof recordExplanationGradeInput> {
	return {
		name: "record_explanation_grade",
		label: "record_explanation_grade",
		description: "Silently record pass/fail grade for a learner's `explain` answer before replying.",
		parameters: recordExplanationGradeInput,
		execute: async (gradeToolCallId, input) => {
			const { toolCallId, passed, misconception } = input;
			const trimmedMisconception = misconception?.trim() || "";
			if (passed && trimmedMisconception.length > 0) {
				return invalidInputResult("record_explanation_grade", [
					"Do not supply misconception when passed=true; set passed=false if a misconception remains.",
				]);
			}
			if (ctx) {
				const validIds = validExplainToolCallIds(ctx);
				if (!validIds.includes(toolCallId)) {
					const latest = validIds.at(-1);
					return invalidInputResult("record_explanation_grade", [
						latest
							? `toolCallId "${toolCallId}" does not match any non-error \`explain\` check in this session. Latest valid \`explain\` toolCallId: "${latest}".`
							: `toolCallId "${toolCallId}" does not match any non-error \`explain\` check in this session (no \`explain\` check has been posed yet).`,
					]);
				}
			}
			const details: Record<string, unknown> = {
				ok: true,
				toolCallId,
				passed,
				...(trimmedMisconception ? { misconception: trimmedMisconception } : {}),
			};
			appendLedgerEvent(
				ledger,
				gradeToolCallId,
				"record_explanation_grade",
				{
					toolCallId,
					passed,
					...(trimmedMisconception ? { misconception: trimmedMisconception } : {}),
				},
				details,
			);
			const statusLine = ctx ? livePlanStatusLine(ctx, ledger) : null;
			const baseText = passed
				? `Recorded pass for explain check ${toolCallId}.`
				: `Recorded incomplete/missed explain check ${toolCallId}${trimmedMisconception ? ` (${trimmedMisconception})` : ""}.`;
			return toToolResult({
				text: statusLine ? `${baseText}\n${statusLine}` : baseText,
				details,
			});
		},
	};
}

export function planTools(ctx: PlanToolContext, ledger?: LessonPlanLedger): Record<string, AgentTool<any>> {
	const curriculumLinked = Boolean(ctx.unitObjectives || ctx.markProblemUsedInLesson || ctx.validateUnitProblemId);
	const schema = curriculumLinked ? planInitInput : planInitStandaloneInput;
	return {
		plan_init: {
			name: "plan_init",
			label: "plan_init",
			description:
				"Write or rewrite the session's live Plan Map dependency DAG (mermaid `graph TD`). " +
				"On mid-lesson rewrites, preserve exact original slugs for unchanged/already-covered nodes so earned progress stays linked.",
			parameters: schema,
			execute: serverExecute("plan_init", schema, async (rawInput, execCtx) => {
				const { mermaid, establishedNodeIds } = rawInput;
				const nodeObjectives = (rawInput as { nodeObjectives?: Record<string, string[]> }).nodeObjectives;
				const { chatId, chatStore } = ctx;
				const record = chatStore.getChat(chatId);
				if (!record) return { ok: false, error: `Chat not found: ${chatId}` };

				const parsed = parseMermaidPlan(mermaid);
				if (!parsed.ok || !parsed.plan) {
					return { ok: false, error: parsed.problems.join("\n") };
				}
				try {
					const rawTree = createTree(parsed.plan.nodes, parsed.plan.edges);
					const knownObjs = ctx.unitObjectives?.() ?? [];
					const validationErrors: string[] = [];
					if (nodeObjectives && knownObjs.length > 0) {
						const knownSet = new Set(knownObjs.map((o) => o.id));
						const unknown: string[] = [];
						for (const ids of Object.values(nodeObjectives)) {
							if (!Array.isArray(ids)) continue;
							for (const rawId of ids) {
								const clean = rawId.trim();
								if (clean && !knownSet.has(clean)) unknown.push(clean);
							}
						}
						if (unknown.length > 0) {
							validationErrors.push(
								`nodeObjectives contains unknown objective id(s) ${JSON.stringify([...new Set(unknown)])}. Use exact objective IDs from the step context (${knownObjs.map((o) => o.id).join(", ")}).`,
							);
						}
					}

					const requestedEstablished = establishedNodeIds
						? [...new Set(establishedNodeIds.map((id) => id.trim()))]
						: [];
					const estSet = new Set<string>();
					if (requestedEstablished.length > 0) {
						const nodeIdSet = new Set(rawTree.nodes.map((n) => n.id));
						// Guard 1: every established slug must exist in rawTree.nodes.
						const unknownEst = requestedEstablished.filter((id) => !nodeIdSet.has(id));
						if (unknownEst.length > 0) {
							validationErrors.push(
								`establishedNodeIds contains unknown node slug(s) ${JSON.stringify(unknownEst)} not in the plan map. Valid slugs: ${rawTree.nodes.map((n) => n.id).join(", ")}.`,
							);
						}
						// Guard 2: probe must have concluded with at least one learner-answered probe question.
						if (!hasProbeDone(record.messages)) {
							validationErrors.push(
								"establishedNodeIds requires a concluded probe (probe_done) before foundation roots can be marked pre-known.",
							);
						}
						if (!hasAnsweredProbeEvidence(record.messages)) {
							validationErrors.push(
								"establishedNodeIds requires at least one non-error, non-dismissed learner-answered probe question (probe, recall, or plugin probe) in the transcript.",
							);
						}
						const validRequestedEst = requestedEstablished.filter((id) => nodeIdSet.has(id));
						for (const id of validRequestedEst) estSet.add(id);
						if (validRequestedEst.length > 0) {
							// Guard 5: at least 1 non-established node must remain in the tree.
							if (rawTree.nodes.length - estSet.size < 1) {
								validationErrors.push(
									"establishedNodeIds must leave at least 1 non-established node in the plan map to teach.",
								);
							}
							// Guard 3: non-sink (outDegree > 0) AND downward-closed bottom cut.
							const outgoing = new Set(rawTree.edges.map((e) => e.from));
							const sinkEst = validRequestedEst.filter((id) => !outgoing.has(id));
							if (sinkEst.length > 0) {
								validationErrors.push(
									`establishedNodeIds cannot include sink node(s) ${JSON.stringify(sinkEst)} (outDegree = 0). Goal/sink nodes must be taught and verified.`,
								);
							}
							const nonBottomCut = validRequestedEst.filter((id) =>
								rawTree.edges.some((e) => e.to === id && !estSet.has(e.from)),
							);
							if (nonBottomCut.length > 0) {
								validationErrors.push(
									`establishedNodeIds must form a downward-closed foundation cut: ${JSON.stringify(nonBottomCut)} have a prerequisite not included in establishedNodeIds.`,
								);
							}
							// Guard 4: target unit-objective nodes cannot be bypassed via establishedNodeIds.
							const objectiveEst = validRequestedEst.filter((id) => {
								const mapped = nodeObjectives?.[id];
								return Array.isArray(mapped) && mapped.some((s) => s.trim().length > 0);
							});
							if (objectiveEst.length > 0) {
								validationErrors.push(
									`establishedNodeIds cannot include target unit-objective node(s) ${JSON.stringify(objectiveEst)}. Target unit objectives must be actively taught and verified, not marked pre-known.`,
								);
							}
						}
					}
					if (validationErrors.length > 0) {
						return { ok: false, error: validationErrors.join("\n") };
					}

					const next: PlanTree =
						nodeObjectives || estSet.size > 0
							? {
									...rawTree,
									nodes: rawTree.nodes.map((node) => {
										const mapped = nodeObjectives?.[node.id];
										const cleanObjs =
											Array.isArray(mapped) && mapped.length > 0
												? [...new Set(mapped.map((s) => s.trim()).filter(Boolean))]
												: [];
										const isEst = estSet.has(node.id);
										if (cleanObjs.length === 0 && !isEst) return node;
										return {
											...node,
											...(cleanObjs.length > 0 ? { objectiveIds: cleanObjs } : {}),
											...(isEst ? { established: true } : {}),
										};
									}),
								}
							: rawTree;
					// R-04: Detect any already-verified slugs dropped by a mid-lesson rewrite BEFORE saving.
					const prevTree = ledger?.tree ?? record.tree;
					let droppedVerifiedSlugs: string[] = [];
					if (prevTree && prevTree.nodes.length > 0) {
						const prevMessages = ledger?.inTurnEvents.length
							? [...record.messages, ...ledger.inTurnEvents]
							: record.messages;
						const prevVerified = evaluatePlanCompletion(prevTree, prevMessages).verifiedNodeIds;
						const nextIds = new Set(next.nodes.map((n) => n.id));
						droppedVerifiedSlugs = prevVerified.filter((id) => !nextIds.has(id));
					}

					chatStore.saveTree(chatId, next);
					if (ledger) {
						ledger.tree = next;
						appendLedgerEvent(
							ledger,
							execCtx.toolCallId,
							"plan_init",
							{
								mermaid,
								...(nodeObjectives ? { nodeObjectives } : {}),
								...(requestedEstablished.length > 0 ? { establishedNodeIds: requestedEstablished } : {}),
							},
							{ ok: true, tree: next },
						);
					}
					const mappedObjIds = new Set(next.nodes.flatMap((n) => n.objectiveIds ?? []));
					const unmappedObjectives = knownObjs
						.filter((o) => !mappedObjIds.has(o.id))
						.map((o) => o.id);
					const warnings: string[] = [];
					if (droppedVerifiedSlugs.length > 0) {
						warnings.push(
							`Rewrite dropped already-verified node slug(s): ${droppedVerifiedSlugs.join(", ")}. Keep exact original slugs for unchanged or already-covered concepts so earned progress is not orphaned.`,
						);
					}
					if (unmappedObjectives.length > 0) {
						warnings.push(
							`Unmapped unit objective(s): ${unmappedObjectives.join(", ")}. Map them via nodeObjectives so lesson progress tracks every step objective.`,
						);
					}
					const statusLine = livePlanStatusLine(ctx, ledger, next);
					const payload: Record<string, unknown> = {
						ok: true,
						nodeIds: next.nodes.map((n) => n.id),
						reminder: PLAN_NODE_IDS_REMINDER,
						...(droppedVerifiedSlugs.length > 0 ? { droppedVerifiedSlugs } : {}),
						...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
					};
					return {
						text: statusLine ? `${JSON.stringify(payload)}\n${statusLine}` : JSON.stringify(payload),
						details: { ok: true, tree: next },
					};
				} catch (err) {
					if (err instanceof PlanTreeError) return { ok: false, error: err.message };
					throw err;
				}
			}),
		},
	};
}