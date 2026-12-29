import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, questionResult, serverExecute } from "./tool-execute.ts";
import {
	askInputSchema,
	askOptionProblems,
	explainInputBase,
	explainInputObject,
	explainInputProblems,
	explainInputStandaloneObject,
	parseOptionsIfString,
	probeQuizInputSchema,
	quizInputObject,
	quizInputProblems,
	quizInputStandaloneObject,
} from "../core/question-core.ts";
import { filterEnabledTools, type EnabledTools } from "../core/pending.ts";
import { hasProbeDone } from "../core/native-messages.ts";
import type { JobRecord } from "../core/contracts.ts";
import type { JobStore } from "../core/ports.ts";
import { jobTools, type DemoInput, type PdfInput, type ResearchInput, type VisualInput } from "./tools/jobs.ts";
import {
	createLessonPlanLedger,
	createRecordExplanationGradeTool,
	createRecordLessonEvidenceTool,
	planTools,
	type PlanToolContext,
} from "./tools/plan.ts";
import { probeDoneTool, type ProbeDoneContext } from "./tools/probe.ts";
import { skyTools } from "./tools/graph.ts";
import type { EnquiryPort } from "../core/sky-enquiry.ts";
import { readTool } from "./tools/read.ts";
import { lsTool } from "./tools/ls.ts";
import { findTool } from "./tools/find.ts";
import { grepTool } from "./tools/grep.ts";
import { createShowImageTool } from "./tools/show-image.ts";
import { createReadMaterialTool, type CurriculumMaterialContext } from "./tools/curriculum-material.ts";
import { createSessionEvidenceTool, type SessionEvidenceContext } from "./tools/session-evidence.ts";
import { createCurriculumInspectTool, type CurriculumInspectContext } from "./tools/curriculum.ts";
import { healToolRecord } from "./tools/heal.ts";
import type { ChatStore, GraphStore } from "../core/ports.ts";

export { jobTools };
export type { ProbeDoneContext } from "./tools/probe.ts";

/**
 * The agent-split tool composition (docs/archive/probe-teach-split.md §1): the
 * PROBER and the TEACHER are different agents with different tool sets.
 * The question tools share a NAME but are genuinely DIFFERENT tools —
 * the prober's quiz has NO nodeId field at all (its declaration is built
 * from quizInputBase; the model's schema never mentions nodeId), the
 * teacher's carries the validated position field.
 *
 * - Question tools (quiz / ask_user_question): CLIENT-ANSWERED. Their
 *   execute validates the authoring refinements (the cross-field rules no
 *   schema carries — quizInputProblems / askOptionProblems; a failure
 *   throws ToolInputError, which pi's loop converts to an error tool
 *   result the model retries on), then returns the synthetic
 *   "question posed" placeholder (questionResult: terminate: true — the
 *   turn ends; the call streams to the browser in `input-available`
 *   state; the learner answers in the dock; the client grades and sends
 *   the verdict with addToolOutput). Input schemas live in
 *   core/question-core. Question tools opt into SEQUENTIAL execution so
 *   parallel calls resolve in the model's call order (the dock's subject
 *   can never flip mid-turn).
 * - probe_done (src/agent/tools/probe.ts): SERVER-SIDE seam tool.
 * - planTools (src/agent/tools/plan.ts): SERVER-SIDE — author-once
 *   plan_init. Teacher only.
 * - jobTools (src/agent/tools/jobs.ts): SERVER-EXECUTED dispatch. Teacher
 *   only.
 */

/** GLM wobble guard (owner-approved, 2026-09-26): models sometimes emit
 *  `options` as a JSON-encoded string instead of an array; pi runs this
 *  BEFORE schema validation, so a double-encoded call lands instead of
 *  bouncing back as a validation error + wasted retry turn. NOTE: pi
 *  persists the tool call with its RAW arguments — the client coerces
 *  again in normalizeOptions (question-core), the same parseOptionsIfString.
 *  Anything unparseable passes through untouched: validation then reports
 *  honestly and the agent retries with a real error to learn from. */
function prepareQuestionArguments<T extends object>(args: unknown): T {
	if (args && typeof args === "object" && !Array.isArray(args)) {
		const o = args as { options?: unknown };
		if (typeof o.options === "string") {
			const parsed = parseOptionsIfString(o.options);
			if (parsed !== o.options) return { ...o, options: parsed } as T;
		}
		return o as T;
	}
	return args as T;
}

export const askUserQuestionTool: AgentTool<typeof askInputSchema> = {
	name: "ask_user_question",
	label: "ask_user_question",
	description:
		"Ask one ungraded question (preferences, clarification, or open response) and end your turn until the learner answers.",
	parameters: askInputSchema,
	prepareArguments: prepareQuestionArguments,
	executionMode: "sequential",
	execute: async (_toolCallId, input) => {
		const problems = askOptionProblems(input.options ?? []);
		if (problems.length > 0) return invalidInputResult("ask_user_question", problems);
		return questionResult();
	},
};

/**
 * Room-gated `ask_user_question`: rejects synchronously when an active room
 * surface (such as an active practice problem) owns the dock, preventing
 * dual-dock collisions. Spreads `askUserQuestionTool` so schema, sequential
 * execution, and GLM stringified-options healing (`prepareQuestionArguments`)
 * stay identical across every room.
 */
export function createGatedAskUserQuestionTool(
	isBlocked: () => string | null,
): AgentTool<typeof askInputSchema> {
	return {
		...askUserQuestionTool,
		execute: async (toolCallId, input, signal, onUpdate) => {
			const reason = isBlocked();
			if (reason) return invalidInputResult("ask_user_question", [reason]);
			return askUserQuestionTool.execute(toolCallId, input, signal, onUpdate);
		},
	};
}

// ─── the question tools ───────────────────────────────────────────────────────
//
// MECHANICAL DESCRIPTIONS ONLY (owner 2026-10-03): a tool's description
// carries what the tool DOES and how its fields work — nothing about what
// the questions should BE. The craft (option-building, free-recall
// grading, question roles) lives in the system prompt — a single-sourced
// chunk both agents compose (prompts/shared/20-question-tools.md and the
// teacher's question fragments), reversing the 2026-09-27 placement now
// that the question family has grown (predict/check roles, future
// quiz variants): duplicates stay honest by sharing SCHEMA ATOMS
// (question-core) + PROMPT CHUNKS, and each tool declares only its
// mechanical delta.
//
// ONE sanctioned exception (owner, 2026-10-12): each quiz tool's
// description ends with a COMPLETE example call — compact, phase-correct
// (probe carries no phase metadata; quiz leads with type+nodeId), doubling
// as the JSON-escaping exemplar (LaTeX backslashes double inside JSON
// strings). Placement ruling: WITH THE TOOL, beside its exact schema — a
// shared-prompt example is phase-ambiguous (the models fumbled exactly
// these metadata fields), per-agent prompt copies would drift. Serialized
// from ONE canonical body so the variants cannot disagree; craft doctrine
// stays in the prompts.

/** The canonical example body (owner-approved content, 2026-10-12): a
 *  compact applied question whose fields exercise the escaping hazards —
 *  braced commands (\frac, \cos), inline and display math, newlines —
 *  while doubling as an exemplar of good craft: uniform options, stable
 *  values, reasoning (explanation) committed before correctAnswer.
 *  JSON.stringify renders the wire text, so the escaping the model sees
 *  is by construction the correct one. Exported for the description pins. */
export const quizExampleBody = {
	question: "A signal is $y=\\sin(2x)$ and $\\frac{dx}{dt}=3$. What is $\\frac{dy}{dt}$?",
	options: [
		{ label: "$6\\cos(2x)$", value: "a" },
		{ label: "$2\\cos(2x)$", value: "b" },
		{ label: "$3\\cos(2x)$", value: "c" },
	],
	explanation:
		"The phase changes twice as fast as $x$; multiply by the sine's slope:\n$$\n\\frac{dy}{dt}=\\cos(2x)\\cdot2\\cdot3=6\\cos(2x)\n$$",
	correctAnswer: "a",
};

/** The quiz mechanics every variant shares; `delta` appends the variant's
 *  own fields (its NAME among them — the probe-phase tools self-reference
 *  as probe/recall, owner 2026-10-09). All mechanics, zero doctrine — plus
 *  the one sanctioned example (above). */
function quizDescription(delta: { name: "quiz" | "probe"; nodeId: boolean; types: boolean }): string {
	const base =
		`Pose a GRADED multiple-choice ${delta.name} question (options-only, auto 'I don't know', optional thinking; use ask_user_question for ungraded questions).` +
		(delta.types ? " Set `type` ('predict'|'check') and exact `nodeId` from plan_init." : "") +
		" ONE question per turn, then end your turn.";
	// Phase-correct shape: the teach example LEADS with the required pair
	// (type, nodeId — the 2026-10-09 drop-order ruling); the probe example
	// carries no phase metadata at all, exactly like the probe schema.
	const example = delta.nodeId ? { type: "check" as const, nodeId: "chain-rule", ...quizExampleBody } : quizExampleBody;
	return (
		base +
		"\nExample arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
		JSON.stringify(example, null, 2) +
		"\n```" +
		(delta.nodeId ? " The example's nodeId is illustrative — copy an exact id from this session's plan_init." : "")
	);
}

function explainDescription(name: "explain" | "recall", nodeId: boolean): string {
	return (
		`Pose a GRADED free-text ${name} question (ONE question per turn, then end your turn). ` +
		"correctAnswer is COMMITTED before posing (full reasoning included), shown on submit, and graded strictly against. " +
		(nodeId ? "Set `type` and exact `nodeId` from plan_init." : "")
	).trim();
}

/** The prober's multiple-choice quizzing tool — named `probe`, not
 *  `quiz` (owner, 2026-10-09): the probe and teach schemas differ
 *  (neither `type` nor `nodeId` exists while probing), and a shared name
 *  invited the model to carry its probe-phase call shape into teaching
 *  — the first teach quiz after plan_init dropped `nodeId` on exactly
 *  that habit (the tools_fails_2 incident). Distinct names make the
 *  phase boundary visible in the transcript itself: history written by
 *  `probe` never lies about what `quiz` requires. */
export const probeQuizTool: AgentTool<typeof probeQuizInputSchema> = {
	name: "probe",
	label: "probe",
	description: quizDescription({ name: "probe", nodeId: false, types: false }),
	parameters: probeQuizInputSchema,
	prepareArguments: prepareQuestionArguments,
	executionMode: "sequential",
	execute: async (_toolCallId, input) => {
		const problems = quizInputProblems(input);
		if (problems.length > 0) return invalidInputResult("probe", problems);
		return questionResult();
	},
};

/** Validate optional `curriculumProblemId` against the active unit's banked problem set (strictly read-only). */
function curriculumProblemIdProblem(
	ctx: Pick<PlanToolContext, "validateUnitProblemId">,
	rawProblemId: string | undefined,
): string | null {
	const trimmed = rawProblemId?.trim() || "";
	if (!trimmed) return null;
	if (!ctx.validateUnitProblemId) return null;
	const res = ctx.validateUnitProblemId(trimmed);
	return res.ok ? null : res.error;
}

/** The teacher's free-recall variant (nodeId-validated, same seam as the
 *  teach quiz — phases/plan recognize BOTH tool names). */
export function teachExplainToolFor(
	ctx: Pick<PlanToolContext, "chatId" | "chatStore" | "validateUnitProblemId" | "unitObjectives">,
): AgentTool<any> {
	const curriculumLinked = Boolean(ctx.validateUnitProblemId || ctx.unitObjectives);
	const schema = curriculumLinked ? explainInputObject : explainInputStandaloneObject;
	return {
		name: "explain",
		label: "explain",
		description: explainDescription("explain", true),
		parameters: schema,
		prepareArguments: prepareQuestionArguments,
		executionMode: "sequential",
		execute: async (_toolCallId, input: { nodeId: string; correctAnswer: string; curriculumProblemId?: string }) => {
			const problems = [...explainInputProblems(input)];
			const nodeIdProblemText = nodeIdProblem(ctx, input.nodeId);
			if (nodeIdProblemText) problems.push(nodeIdProblemText);
			const probIdErr = curriculumProblemIdProblem(ctx, input.curriculumProblemId);
			if (probIdErr) problems.push(probIdErr);
			if (problems.length > 0) return invalidInputResult("explain", problems);
			return questionResult();
		},
	};
}

/** The prober's free-recall variant (no nodeId — same pattern as the
 *  probe quiz). */
/** The prober's free-recall variant — named `recall`, not `explain`
 *  (owner, 2026-10-09), for the same phase-boundary reason as `probe`:
 *  the teach explain adds `type` and `nodeId`; a shared name carried the
 *  probe call shape into teaching. Old probe-phase records keep the
 *  `explain` name and parse identically (the display seam accepts
 *  both). */
export const probeExplainTool: AgentTool<typeof explainInputBase> = {
	name: "recall",
	label: "recall",
	description: explainDescription("recall", false),
	parameters: explainInputBase,
	prepareArguments: prepareQuestionArguments,
	executionMode: "sequential",
	execute: async (_toolCallId, input) => {
		const problems = explainInputProblems(input);
		if (problems.length > 0) return invalidInputResult("recall", problems);
		return questionResult();
	},
};

/** The prober's registry context: the probe's own needs (probe_done —
 *  ProbeDoneContext) PLUS the job-dispatch wiring, since the owner ruling
 *  (2026-09-20) puts research + pdf in the probe phase's registry too. */
export interface ProberToolContext extends ProbeDoneContext {
	/** Creates the job record (deduped by toolCallId). */
	jobStore: JobStore;
	/** Fire the background runner for a freshly created job. */
	spawn: (job: JobRecord, input: ResearchInput | DemoInput | VisualInput | PdfInput) => void;
	/** Retained search-status seam; research dispatch is available keylessly. */
	searchAvailable?: () => boolean;
	/** The prober's graph-map reader (wave 7): present = the two map tools
	 *  (list_sessions / list_propositions) are registered. The composition
	 *  root passes it only when graphToolsEnabled(effective) — the graph
	 *  master switch AND the agent.graphTools toggle (settings-resolution).
	 *  Absent = the gate is closed, no map tools (tests drive this seam). */
	graphStore?: GraphStore;
	/** Optional unified EnquiryPort for ranked/hybrid `sky_search`. */
	enquiry?: EnquiryPort;
	/** Optional read-only curriculum unit binding when this sitting belongs to a curriculum unit. */
	curriculumUnit?: {
		readonly curriculumId: string;
		readonly unitId: string;
		readonly mode: "lesson" | "practice" | "skip_challenge";
	};
	/** Optional format-agnostic reader over materials attached to this curriculum. */
	curriculumMaterials?: CurriculumMaterialContext;
	/** Optional native SQLite read-only cross-session evidence lookup for curriculum sittings. */
	sessionEvidence?: SessionEvidenceContext;
	/** Optional corpus/blob PDF loader for `pdf({ sourceId })` & `visual({ pdf: { sourceId, page } })`. */
	resolvePdfSource?: (sourceId: string, filePath?: string) => Promise<{ bytes: Uint8Array; label: string }>;
	/** True in browser-only deployment: omit raw local filesystem tools. */
	disableLocalFs?: boolean;
}

/** The prober's tool set: probe quiz (no nodeId) + ask + the learner-fs
 *  set + probe_done + the two phase-omnipresent job dispatch tools +
 *  (wave 7, gated) the graph-map reader. `enabled` is the resolved
 *  settings seam (core/pending.ts): any tool explicitly false is dropped
 *  from the registry. probe_done stays always-on regardless — it is how
 *  the phase ENDS; a prober that can never conclude is a lockout. */
export function createProberTools(
	ctx: ProberToolContext,
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	// probe_done is re-added AFTER the filter, always-on by construction — it
	// is how the phase ENDS; a prober that can never conclude is a lockout.
	const done = probeDoneTool(ctx);
	// The job tools build over the SAME context/gates as the teacher's
	// (one builder, one gating semantic); the prober carries a SUBSET:
	const jobs = jobTools({
		chatId: ctx.chatId,
		jobStore: ctx.jobStore,
		spawn: ctx.spawn,
		searchAvailable: ctx.searchAvailable,
	});
	// Quizzing mechanics (owner 2026-09-27): free-recall swaps the probe
	// quiz for the probe explain — one quizzing tool at a time, whichever
	// the settings arm. ask stays always-on. The registry keys are the
	// PHASE names (probe/recall, owner 2026-10-09) — distinct from the
	// teach tools so the schema boundary is visible to the model.
	const mechanics = quizMechanics(enabled);
	// The armed quizzing tool, widened to the registry's heterogeneous
	// AgentTool record BEFORE the filter (a conditional spread of two
	// differently-typed literals makes the whole object's type a union —
	// unusable as Record<string, AgentTool<any>> downstream).
	const quizzing: Record<string, AgentTool<any>> =
		mechanics === "free" ? { recall: probeExplainTool } : { probe: probeQuizTool };
	// healToolRecord (owner, 2026-10-09 — the whitehead generalization):
	// the standard argument heal over the WHOLE registry — every tool,
	// not just the one the latest wobble incident landed on.
	return healToolRecord({
		...filterEnabledTools(
			{
				...quizzing,
				ask_user_question: askUserQuestionTool,
				// The learner-filesystem set is always-on in desktop mode; omitted in browser-only mode.
				...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
				// Job dispatch in the probe phase (owner ruling, 2026-09-20):
				...(jobs.research ? { research: jobs.research } : {}),
				...(ctx.disableLocalFs ? {} : { pdf: jobs.pdf! }),
				// The map reader (wave 7): present only when the settings gate
				// opened.
				...(ctx.graphStore
					? skyTools({ chatStore: ctx.chatStore, graphStore: ctx.graphStore, enquiry: ctx.enquiry }, { includeStatements: false })
					: {}),
				...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
				...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
				...done,
			},
				withoutMechanics(enabled),
			),
			...done,
		});
}

// ─── the teacher's question tools (quiz carries the position field) ──────────

/** The nodeId-against-live-tree check the teacher's quiz chains after the
 *  shared authoring contract (the old superRefine, verbatim). */
function nodeIdProblem(ctx: Pick<PlanToolContext, "chatId" | "chatStore">, nodeId: string): string | null {
	const record = ctx.chatStore.getChat(ctx.chatId);
	const known = record?.tree?.nodes.map((n) => n.id) ?? [];
	if (!known.includes(nodeId)) {
		return (
			`nodeId "${nodeId}" matches no node in this session's plan map. ` +
			(known.length > 0
				? `Copy one of your plan_init slugs exactly (${known.slice(0, 5).join(", ")}${known.length > 5 ? ", …" : ""}).`
				: "No plan map exists yet — call plan_init before posing quizzes.")
		);
	}
	return null;
}

/** Build the teach-side quiz tool for one request (exported for tests): the authoring contract
 *  + the per-session plan-nodeId validation (both run in execute — the
 *  grading contract is untouched). Reads the LIVE chat record, so rewrites
 *  mid-turn are honored, and with no tree yet every nodeId is rejected.
 *  nodeId is REQUIRED (owner ruling 2026-09-26): the untagged ad-hoc quiz is
 *  gone — off-map checks route through ask_user_question, and the teach
 *  seam (first tagged quiz) is structurally guaranteed. */
export function teachQuizToolFor(
	ctx: Pick<PlanToolContext, "chatId" | "chatStore" | "validateUnitProblemId" | "unitObjectives">,
): AgentTool<any> {
	const curriculumLinked = Boolean(ctx.validateUnitProblemId || ctx.unitObjectives);
	const schema = curriculumLinked ? quizInputObject : quizInputStandaloneObject;
	return {
		name: "quiz",
		label: "quiz",
		description: quizDescription({ name: "quiz", nodeId: true, types: true }),
		parameters: schema,
		prepareArguments: prepareQuestionArguments,
		executionMode: "sequential",
		execute: async (_toolCallId, input: {
			nodeId: string;
			options: Array<{ label: string; value?: string }>;
			correctAnswer: string | string[];
			multiSelect?: boolean;
			curriculumProblemId?: string;
		}) => {
			const problems = [...quizInputProblems(input)];
			const nodeIdProblemText = nodeIdProblem(ctx, input.nodeId);
			if (nodeIdProblemText) problems.push(nodeIdProblemText);
			const probIdErr = curriculumProblemIdProblem(ctx, input.curriculumProblemId);
			if (probIdErr) problems.push(probIdErr);
			if (problems.length > 0) return invalidInputResult("quiz", problems);
			return questionResult();
		},
	};
}

export interface TeacherToolContext extends PlanToolContext {
	/** Job-tool wiring (sub-agent dispatch): the job store + the runner's
	 *  spawn seam. The composition root injects both. */
	jobStore: JobStore;
	/** Fire the background runner for a freshly created job. The tool input
	 *  rides along — the spawn fires mid-stream, before the tool part is
	 *  persisted to the transcript (a transcript scan would race it). */
	spawn: (job: JobRecord, input: ResearchInput | DemoInput | VisualInput | PdfInput) => void;
	/** Retained search-status seam; research dispatch is available keylessly. */
	searchAvailable?: () => boolean;
	/** Sky tools gate: present when `graphToolsEnabled(effective)` is true. */
	graphStore?: GraphStore;
	/** Optional unified EnquiryPort for ranked/hybrid `sky_search`. */
	enquiry?: EnquiryPort;
	/** Optional Sky mastery evidence summaries surfaced in `sky_search` & `sky_inspect`. */
	getEvidenceSummaries?: import("./tools/graph.ts").GraphToolContext["getEvidenceSummaries"];
	/** Optional read-only curriculum unit binding when this sitting belongs to a curriculum unit. */
	curriculumUnit?: {
		readonly curriculumId: string;
		readonly unitId: string;
		readonly mode: "lesson" | "practice" | "skip_challenge";
	};
	/** Optional live read-only curriculum inspector (mounted when linked to a curriculum unit). */
	curriculumInspect?: CurriculumInspectContext;
	/** Optional format-agnostic reader over materials attached to this curriculum. */
	curriculumMaterials?: CurriculumMaterialContext;
	/** Optional native SQLite read-only cross-session evidence lookup for curriculum sittings. */
	sessionEvidence?: SessionEvidenceContext;
	/** Optional corpus/blob PDF loader for `pdf({ sourceId })` & `visual({ pdf: { sourceId, page } })`. */
	resolvePdfSource?: (sourceId: string, filePath?: string) => Promise<{ bytes: Uint8Array; label: string }>;
	/** True in browser-only deployment: omit raw local filesystem tools. */
	disableLocalFs?: boolean;
}

/**
 * Per-request teacher tool registry: teach questions (validated nodeId) +
 * plan tools + job tools, all closing over the ctx.
 *
 * `enabled` is the resolved settings seam (core/pending.ts EnabledTools —
 * Platform's chat-handler wiring passes it through from settings). Today
 * only the sub-agent tools (research/demo/visual) are user-toggleable, but
 * the filtering is GENERIC: any name explicitly false is dropped, so
 * future toggleables (question-tool variants, …) need no change here.
 * Absent/undefined = enabled — tests and old records see today's set.
 */
/** The quizzing mechanics (owner 2026-09-27): `tools.explain === true` in
 *  the resolved settings ⇒ free-recall checks (explain armed, quiz dropped)
 *  — anything else ⇒ multiple choice, exactly today's set. Mechanics-
 *  managed, NOT individually toggleable: quiz/explain never pass through
 *  filterEnabledTools (the 2026-09-19 wedge ruling stands — a quiz-less
 *  prober collapses its assessment flow). */
export function quizMechanics(enabled?: EnabledTools): "choice" | "free" {
	return enabled?.explain === true ? "free" : "choice";
}

/** Strip the mechanics keys so filterEnabledTools can never drop the
 *  quizzing tools (the derivation above is their only switch). */
function withoutMechanics(enabled?: EnabledTools): EnabledTools | undefined {
	if (!enabled) return undefined;
	const { explain: _e, quiz: _q, ...rest } = enabled;
	return rest;
}

export function createTeacherTools(
	ctx: TeacherToolContext,
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	const ledger = createLessonPlanLedger();
	// Quizzing mechanics (owner 2026-09-27): free-recall swaps the teach
	// quiz for the teach explain — one quizzing tool at a time, whichever
	// the settings arm. ask stays always-on.
	const mechanics = quizMechanics(enabled);
	// Same widening as the prober's (see above) — the conditional spread of
	// two differently-typed literals collapses into an unusable union type.
	const quizzing: Record<string, AgentTool<any>> =
		mechanics === "free"
			? { explain: teachExplainToolFor(ctx), record_explanation_grade: createRecordExplanationGradeTool(ctx, ledger) }
			: { quiz: teachQuizToolFor(ctx) };
	// healToolRecord — same standard as the prober's registry (above).
	return healToolRecord(
		filterEnabledTools(
			{
			...quizzing,
			ask_user_question: askUserQuestionTool,
			// The learner-filesystem set is always-on in desktop mode; omitted in browser-only mode.
			...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
			...(!ctx.disableLocalFs ? { show_image: createShowImageTool(ctx) } : {}),
			...planTools(ctx, ledger),
			record_lesson_evidence: createRecordLessonEvidenceTool(ctx, ledger),
			...(() => {
				const j = jobTools({
					chatId: ctx.chatId,
					jobStore: ctx.jobStore,
					spawn: ctx.spawn,
					searchAvailable: ctx.searchAvailable,
					resolvePdfSource: ctx.resolvePdfSource,
				});
				if (!ctx.disableLocalFs || ctx.resolvePdfSource) return j;
				const { pdf: _pdf, ...rest } = j;
				return rest;
			})(),
			...(ctx.graphStore
				? skyTools(
						{
							chatStore: ctx.chatStore,
							graphStore: ctx.graphStore,
							enquiry: ctx.enquiry,
							getEvidenceSummaries: ctx.getEvidenceSummaries,
						},
						{ includeStatements: true },
					)
				: {}),
			...(ctx.curriculumInspect ? { curriculum_inspect: createCurriculumInspectTool(ctx.curriculumInspect) } : {}),
			...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
			...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
		},
		withoutMechanics(enabled),
		),
	);
}

export type LessonToolContext = TeacherToolContext & ProbeDoneContext;

export function phaseGatedTool<T extends AgentTool<any, any>>(
	tool: T,
	isBlocked: () => string | null,
): T {
	return {
		...tool,
		execute: async (toolCallId, input, signal, onUpdate) => {
			const reason = isBlocked();
			if (reason) return invalidInputResult(tool.name, [reason]);
			return tool.execute(toolCallId, input, signal, onUpdate);
		},
	};
}

/**
 * Unified, KV-cache-stable Lesson toolset spanning BOTH Probing and Teaching
 * phases without mutating the tool array across `probe_done`.
 *
 * Phase boundaries remain strictly enforced in code:
 *  - Before `probe_done` settles: `plan_init`, `quiz`/`explain`, `record_lesson_evidence`,
 *    `record_explanation_grade`, `show_image`, `demo`, and `visual` return a clear phase-gate refusal.
 *  - After `probe_done` settles: `probe`/`recall` and `probe_done` refuse.
 */
export function createLessonTools(
	ctx: LessonToolContext,
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	const ledger = createLessonPlanLedger();
	const isTeaching = () => hasProbeDone(ctx.chatStore.getChat(ctx.chatId)?.messages ?? []);
	const blockIfTeaching = () =>
		isTeaching()
			? "The probe is already concluded — use `plan_init` and `quiz`/`explain` for the teaching phase."
			: null;
	const blockIfProbing = () =>
		!isTeaching()
			? "Still in the probing phase — finish probing and call `probe_done` before using teaching tools."
			: null;

	const mechanics = quizMechanics(enabled);
	const probeQuizzing: Record<string, AgentTool<any>> =
		mechanics === "free"
			? { recall: phaseGatedTool(probeExplainTool, blockIfTeaching) }
			: { probe: phaseGatedTool(probeQuizTool, blockIfTeaching) };
	const teachQuizzing: Record<string, AgentTool<any>> =
		mechanics === "free"
			? {
					explain: phaseGatedTool(teachExplainToolFor(ctx), blockIfProbing),
					record_explanation_grade: phaseGatedTool(createRecordExplanationGradeTool(ctx, ledger), blockIfProbing),
				}
			: { quiz: phaseGatedTool(teachQuizToolFor(ctx), blockIfProbing) };

	const done = probeDoneTool(ctx);
	const plan = planTools(ctx, ledger);
	const jobs = jobTools({
		chatId: ctx.chatId,
		jobStore: ctx.jobStore,
		spawn: ctx.spawn,
		searchAvailable: ctx.searchAvailable,
		resolvePdfSource: ctx.resolvePdfSource,
	});

	return healToolRecord({
		...filterEnabledTools(
			{
				...probeQuizzing,
				...done,
				...teachQuizzing,
				ask_user_question: askUserQuestionTool,
				plan_init: phaseGatedTool(plan.plan_init!, blockIfProbing),
				record_lesson_evidence: phaseGatedTool(createRecordLessonEvidenceTool(ctx, ledger), blockIfProbing),
				...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
				...(!ctx.disableLocalFs ? { show_image: phaseGatedTool(createShowImageTool(ctx), blockIfProbing) } : {}),
				...(jobs.research ? { research: jobs.research } : {}),
				...((!ctx.disableLocalFs || ctx.resolvePdfSource) && jobs.pdf ? { pdf: jobs.pdf } : {}),
				...(jobs.demo ? { demo: phaseGatedTool(jobs.demo, blockIfProbing) } : {}),
				...(jobs.visual ? { visual: phaseGatedTool(jobs.visual, blockIfProbing) } : {}),
				...(ctx.graphStore
					? skyTools(
							{
								chatStore: ctx.chatStore,
								graphStore: ctx.graphStore,
								enquiry: ctx.enquiry,
								getEvidenceSummaries: ctx.getEvidenceSummaries,
							},
							{ includeStatements: true },
						)
					: {}),
				...(ctx.curriculumInspect ? { curriculum_inspect: createCurriculumInspectTool(ctx.curriculumInspect) } : {}),
				...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
				...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
			},
			withoutMechanics(enabled),
		),
		...done,
	});
}

export interface PluginModeToolContext {
	chatId: string;
	chatStore: ChatStore;
	jobStore: JobStore;
	spawn: (job: JobRecord, input: ResearchInput | DemoInput | VisualInput | PdfInput) => void;
	searchAvailable?: () => boolean;
	resolvePdfSource?: (sourceId: string, filePath?: string) => Promise<{ bytes: Uint8Array; label: string }>;
	graphStore?: GraphStore;
	enquiry?: EnquiryPort;
	getEvidenceSummaries?: import("./tools/graph.ts").GraphToolContext["getEvidenceSummaries"];
	curriculumMaterials?: CurriculumMaterialContext;
	sessionEvidence?: SessionEvidenceContext;
	disableLocalFs?: boolean;
}
export type ArenaToolContext = PluginModeToolContext;

/**
 * Built-in tool registry for plugin-declared session modes: setup/clarification
 * questions (`ask_user_question`), read-only workspace tools, research/pdf jobs,
 * and optional graph map readers. Domain-specific tools attach via pluginContributions.
 */
export function createPluginModeTools(
	ctx: PluginModeToolContext,
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	const jobs = jobTools({
		chatId: ctx.chatId,
		jobStore: ctx.jobStore,
		spawn: ctx.spawn,
		searchAvailable: ctx.searchAvailable,
		resolvePdfSource: ctx.resolvePdfSource,
	});
	return healToolRecord(
		filterEnabledTools(
			{
				ask_user_question: askUserQuestionTool,
				...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
				...(jobs.research ? { research: jobs.research } : {}),
				...((!ctx.disableLocalFs || ctx.resolvePdfSource) && jobs.pdf ? { pdf: jobs.pdf } : {}),
				...(ctx.graphStore
					? skyTools(
							{
								chatStore: ctx.chatStore,
								graphStore: ctx.graphStore,
								enquiry: ctx.enquiry,
								getEvidenceSummaries: ctx.getEvidenceSummaries,
							},
							{ includeStatements: true },
						)
					: {}),
				...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
				...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
			},
			withoutMechanics(enabled),
		),
	);
}
export const createArenaTools = createPluginModeTools;
