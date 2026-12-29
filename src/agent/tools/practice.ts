/**
 * THE PRACTICE TOOLS (practice sessions, owner design 2026-10-04): the
 * practice agent's ENTIRE toolset — `problem` (pose: terminates the turn;
 * the commitment rides the call's arguments, hidden from the learner UI)
 * and `conclude` (end the problem: normal result, the turn continues so
 * the same reply can reveal + pose the next). The gating law (owner
 * ruling): an agent cannot pose while a problem is active and cannot
 * conclude with nothing active — activeProblemOf is the single fold both
 * gates read.
 *
 * Mechanics-only descriptions (the doctrine ruling, 2026-10-04): the tool
 * descriptions carry WHAT to pass and WHAT happens — the theory, the
 * commit-before-pose law, the hint ladder all live in the system prompt
 * (prompts/practice/10-doctrine.md).
 */

import { Type, type Static } from "typebox";
import {
	practiceProblemCurriculumInputSchema,
	practiceProblemInputSchema,
	practiceProblemStandaloneInputSchema,
} from "../../core/practice-problems.ts";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { resolveTargetId, stripSkyCitationWrapper } from "../../core/chains.ts";
import { readTool } from "./read.ts";
import { lsTool } from "./ls.ts";
import { findTool } from "./find.ts";
import { grepTool } from "./grep.ts";
import { jobTools, type JobToolContext } from "./jobs.ts";
import { skyTools, type GraphToolContext } from "./graph.ts";
import { createShowImageTool } from "./show-image.ts";
import { createReadMaterialTool, type CurriculumMaterialContext } from "./curriculum-material.ts";
import { createSessionEvidenceTool, type SessionEvidenceContext } from "./session-evidence.ts";
import { createCurriculumInspectTool, type CurriculumInspectContext } from "./curriculum.ts";
import type { ChatStore } from "../../core/ports.ts";
import { activeProblemOf } from "../../core/native-messages.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { concludeResult, invalidInputResult, problemResult } from "../tool-execute.ts";
import { CONCLUDE_ACK_TEXT } from "../../core/contracts/chat.ts";
import { createGatedAskUserQuestionTool } from "../tools.ts";
import { filterEnabledTools, type EnabledTools } from "../../core/pending.ts";
import { healEncodedArguments, healToolRecord } from "./heal.ts";


export type BankedProblemResolution =
	| {
			readonly id: string;
			readonly objectiveIds: readonly string[];
			readonly otherUnit?: undefined;
	  }
	| {
			readonly otherUnit: {
				readonly unitId: string;
				readonly unitSlug: string;
				readonly unitTitle: string;
				readonly stepCode?: string;
			};
	  };

/** The record-reading context the gates need (the plan-tools idiom). */
export interface PracticeToolContext {
	chatId: string;
	chatStore: { getChat(id: string): { messages: LhMessage[]; kind?: string } | null } & Partial<Pick<ChatStore, "saveImageSnapshot">>;
	/** The WHOLE-graph node list, read fresh per pose (owner round 9 — the
	 *  mastery-trace contract): targets validate against every proposition,
	 *  not just the session's picks, so pickless sessions and future
	 *  graph-tools poses stay valid. Absent (tests) = no validation. */
	graphNodes?: () => ReadonlyArray<Pick<import("../../core/contracts/graph.ts").GraphNode, "id" | "name">>;
	/** THE RARELY-NEEDED SET (owner round 10, 2026-10-05): the map readers
	 *  behind the SAME settings gate as the prober's (graphToolsEnabled at
	 *  the composition root); the research + pdf jobs (both keyless).
	 *  Each absent context (tests) = absent from the registry. */
	graph?: GraphToolContext;
	jobs?: JobToolContext;
	/** True inside a Curriculum Skip Challenge sitting: allows calling `skip_challenge_passed` right after final `conclude`. */
	skipChallengeMode?: boolean;
	/** Optional turn-scoped extra tools sharing this turn's `PracticeGate` (e.g. `skip_challenge_passed`). */
	extraTools?: (gate: PracticeGate) => Record<string, AgentTool<any>>;
	/** Optional format-agnostic reader over materials attached to this curriculum. */
	curriculumMaterials?: CurriculumMaterialContext;
	/** Optional native SQLite read-only cross-session evidence lookup for curriculum practice sittings. */
	sessionEvidence?: SessionEvidenceContext;
	/** Optional live read-only curriculum snapshot inspector (mounted in curriculum-linked Practice sittings). */
	curriculumInspect?: CurriculumInspectContext;
	/** Optional live unit objectives for validating `objectiveIds` on `problem` & `conclude`. */
	unitObjectives?: () => ReadonlyArray<{ id: string; text: string }>;
	/** Optional banked curriculum problem resolver for validating `curriculumProblemId` & auto-inheriting `objectiveIds` (WS-5 P-18). */
	resolveBankedProblem?: (problemId: string) => BankedProblemResolution | null;
	/** Optional deterministic live progress echo appended to `concludeResult()` (`CS-WS5` `D12`, `0` static prompt tokens). */
	formatStepProgressEcho?: (gate: PracticeGate, conclusion: PracticeGateConclusion) => string | null;
	/** True in browser-only deployment: omit raw local filesystem tools (`read`/`ls`/`find`/`grep`/`show_image`/`pdf`). */
	disableLocalFs?: boolean;
}

export interface PracticeGateConclusion {
	readonly toolCallId: string;
	readonly outcome: string;
	readonly rung: string | null;
	readonly missClass?: string | null;
	readonly retest: boolean;
	readonly isSyntheticDismissal: boolean;
	readonly objectiveIds?: readonly string[];
	readonly misconception?: string | null;
	readonly verdict?: string;
}

/** TURN-SCOPED GATE STATE (the BKT incident, 2026-10-05): the gates used
 *  to read the STORED record — but the record freezes at the turn's
 *  write-ahead (persistTurn lands only at turn END), so a mid-turn
 *  conclude → pose pair could never see each other: every conclude
 *  succeeded against the stale record and every following pose died on
 *  "a problem is already active" until the model gave up ("the problem
 *  slot is stuck"). The gate seeds ONCE from the record at construction
 *  (one practiceTools per turn — chat-handler builds the agent per
 *  request, so there is no cross-turn leakage), and the executes flip
 *  this closure — the intra-turn truth the record cannot hold yet. */
export interface PracticeGate {
	problemActive: boolean;
	/** Objective IDs of the currently active posed problem (seeded from persisted record & updated on admit) for `conclude` inheritance (`CS-WS5` `D12`). */
	activeProblemObjectiveIds?: readonly string[];
	/** Clean `conclude` executions recorded within this live turn (before `persistTurn` commits). */
	conclusions?: Map<string, PracticeGateConclusion>;
}

function extractObjectiveIdsFromActiveInput(raw: unknown): readonly string[] | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const rawIds = (raw as { objectiveIds?: unknown }).objectiveIds;
	if (!Array.isArray(rawIds)) return undefined;
	const clean = [
		...new Set(
			rawIds
				.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
				.map((id) => id.trim()),
		),
	];
	return clean.length > 0 ? clean : undefined;
}

/** Seed the turn's gate from the record (result-aware activeProblemOf —
 *  only a cleanly-posed problem counts). */
export function createPracticeGate(ctx: PracticeToolContext): PracticeGate {
	const record = ctx.chatStore.getChat(ctx.chatId);
	const active = record ? activeProblemOf(record.messages) : null;
	const seededObjectiveIds = active
		? (extractObjectiveIdsFromActiveInput(active.pluginProblem?.input) ??
			extractObjectiveIdsFromActiveInput(active.input))
		: undefined;
	return {
		problemActive: active !== null,
		...(seededObjectiveIds ? { activeProblemObjectiveIds: seededObjectiveIds } : {}),
		conclusions: new Map(),
	};
}

// ─── problem: the pose ───────────────────────────────────────────────────────

export const problemInputObject = practiceProblemInputSchema;

export type ProblemInput = Static<typeof problemInputObject>;

export function validateUnitObjectiveIds(
	objectiveIds: readonly string[] | undefined,
	unitObjectives?: PracticeToolContext["unitObjectives"],
): string | null {
	if (!unitObjectives || !objectiveIds?.length) return null;
	const list = unitObjectives();
	if (list.length === 0) return null;
	const known = new Set(list.map((o) => o.id));
	const unknown = objectiveIds.filter((id) => !known.has(id));
	if (unknown.length === 0) return null;
	const validList = list.map((o) => o.id).join(", ");
	return `objectiveIds ${JSON.stringify(unknown)} do not match this step's objectives — use exact objective IDs from the step context (${validList}).`;
}

export function problemTool(
	gate: PracticeGate,
	graphNodes?: PracticeToolContext["graphNodes"],
	unitObjectives?: PracticeToolContext["unitObjectives"],
	resolveBankedProblem?: PracticeToolContext["resolveBankedProblem"],
): AgentTool<any> {
	const curriculumLinked = Boolean(unitObjectives || resolveBankedProblem);
	const schema = curriculumLinked
		? practiceProblemCurriculumInputSchema
		: practiceProblemStandaloneInputSchema;
	return {
		name: "problem",
		label: "problem",
		description:
			"Pose one practice problem and end your turn. modelSolution stays hidden until conclude reveals it verbatim. Only one problem may be active at a time.",
		parameters: schema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => {
			const healed = healEncodedArguments(args, schema);
			if (!healed || typeof healed !== "object" || Array.isArray(healed)) return healed as never;
			let next: Record<string, unknown> = healed as Record<string, unknown>;
			let mutated = false;

			// Auto-inherit `objectiveIds` from banked `curriculumProblemId` when omitted BEFORE TypeBox validation.
			if (
				resolveBankedProblem &&
				typeof next.curriculumProblemId === "string" &&
				next.curriculumProblemId.trim().length > 0 &&
				(!Array.isArray(next.objectiveIds) || next.objectiveIds.length === 0)
			) {
				const banked = resolveBankedProblem(next.curriculumProblemId.trim());
				if (banked && !banked.otherUnit && banked.objectiveIds.length > 0) {
					next = { ...next, objectiveIds: [...banked.objectiveIds] };
					mutated = true;
				}
			}

			// TARGET NORMALIZATION: unwrap `[sky:...]` / `sky:...`, normalize names to ids, heal empty [] away.
			const target = next.target;
			if (!Array.isArray(target) || target.length === 0) {
				if (Array.isArray(target) && target.length === 0) {
					return { ...next, target: undefined } as never;
				}
				return (mutated ? next : healed) as never;
			}
			const list = graphNodes?.();
			const normalized = target.map((t) => {
				if (typeof t !== "string") return t;
				if (list) return resolveTargetId(t, list) ?? stripSkyCitationWrapper(t);
				return stripSkyCitationWrapper(t) || t;
			});
			if (normalized.every((t, i) => t === target[i])) return (mutated ? next : healed) as never;
			return { ...next, target: normalized } as never;
		},
		execute: async (_toolCallId, input: ProblemInput) => {
			return (
				admitPracticeProblem(gate, input, graphNodes, "problem", unitObjectives, resolveBankedProblem) ??
				problemResult()
			);
		},
	};
}

/** One synchronous admission for native AND plugin poses; no await can split the gate. */
export function admitPracticeProblem(
	gate: PracticeGate,
	input: { target?: string[]; objectiveIds?: string[]; curriculumProblemId?: string },
	graphNodes?: PracticeToolContext["graphNodes"],
	toolName = "problem",
	unitObjectives?: PracticeToolContext["unitObjectives"],
	resolveBankedProblem?: PracticeToolContext["resolveBankedProblem"],
) {
	if (gate.problemActive) return invalidInputResult(toolName, ["a problem is already active — call conclude on it before posing the next one"]);
	const problems: string[] = [];
	if (graphNodes && input.target?.length) {
		const list = graphNodes();
		if (list.length === 0) {
			problems.push("Your Sky is currently empty (0 ideas) — omit target entirely.");
		} else {
			const unknown = input.target.filter((target) => resolveTargetId(target, list) === null);
			if (unknown.length) {
				problems.push(
					`target ${JSON.stringify(unknown)} is not a known proposition — targets must be proposition ids from the session context; if the material is not in the map, omit target entirely`,
				);
			}
		}
	}
	let effectiveObjectiveIds = input.objectiveIds;
	if (input.curriculumProblemId && resolveBankedProblem) {
		const banked = resolveBankedProblem(input.curriculumProblemId.trim());
		if (!banked) {
			problems.push(`curriculumProblemId '${input.curriculumProblemId}' does not belong to this step's problem bank.`);
		} else if (banked.otherUnit) {
			const codePrefix = banked.otherUnit.stepCode ? `[${banked.otherUnit.stepCode}] ` : "";
			problems.push(
				`curriculumProblemId '${input.curriculumProblemId}' belongs to step ${codePrefix}"${banked.otherUnit.unitTitle}" (not this step). Pose it unbanked without curriculumProblemId if practicing it here, or suggest opening that step's Practice.`,
			);
		} else if ((!effectiveObjectiveIds || effectiveObjectiveIds.length === 0) && banked.objectiveIds.length > 0) {
			effectiveObjectiveIds = [...banked.objectiveIds];
		}
	}
	if (unitObjectives) {
		const list = unitObjectives();
		if (list.length > 0 && (!effectiveObjectiveIds || effectiveObjectiveIds.length === 0)) {
			const validList = list.map((o) => o.id).join(", ");
			problems.push(
				`This is a curriculum step sitting — pass \`objectiveIds\` specifying which step objective(s) this problem tests (${validList}).`,
			);
		}
	}
	const objErr = validateUnitObjectiveIds(effectiveObjectiveIds, unitObjectives);
	if (objErr) problems.push(objErr);
	if (problems.length > 0) return invalidInputResult(toolName, problems);
	gate.problemActive = true;
	gate.activeProblemObjectiveIds =
		effectiveObjectiveIds && effectiveObjectiveIds.length > 0 ? [...effectiveObjectiveIds] : undefined;
	return undefined;
}

// ─── conclude: the end of a problem ──────────────────────────────────────────

// Required-first ordering: structured control fields first, long prose verdict last (W-02).
const concludeBaseHeadProps = {
	outcome: Type.Union(
		[
			Type.Literal("solved"),
			Type.Literal("solvedWithHints"),
			Type.Literal("movedOn"),
			Type.Literal("surrendered"),
			Type.Literal("dismissed"),
		],
		{ description: "solved, solvedWithHints, movedOn, or surrendered (dismissed is synthetic)." },
	),
	rung: Type.Union(
		[Type.Literal("R0"), Type.Literal("R1"), Type.Literal("R2"), Type.Literal("R3"), Type.Literal("R4"), Type.Literal("R5"), Type.Null()],
		{ description: "Hint rung used (R0-R5) or null if zero hints." },
	),
	missClass: Type.Union(
		[
			Type.Literal("cue"),
			Type.Literal("discrimination"),
			Type.Literal("execution"),
			Type.Literal("careless"),
			Type.Literal("structural"),
			Type.Null(),
		],
		{ description: "cue, discrimination, execution, careless, structural, or null if no miss." },
	),
	retest: Type.Boolean({ description: "True to schedule a fresh-surface retest." }),
};

const concludeObjectiveIdsProp = Type.Optional(
	Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
		minItems: 1,
		description: "Step objective id(s) assessed by this problem.",
	}),
);

const concludeBaseTailProps = {
	misconception: Type.Optional(
		Type.String({ maxLength: 300, description: "1-sentence misconception on a miss/hinted solve." }),
	),
	verdict: Type.String({
		description: "Plain-language verdict: what was credited, where it broke, and what the miss revealed.",
	}),
};

export const concludeInputObject = Type.Object({
	...concludeBaseHeadProps,
	objectiveIds: concludeObjectiveIdsProp,
	...concludeBaseTailProps,
});

export const concludeStandaloneInputObject = Type.Object({
	...concludeBaseHeadProps,
	...concludeBaseTailProps,
});

export type ConcludeInput = Static<typeof concludeInputObject>;

export function concludeTool(
	gate: PracticeGate,
	opts?: {
		skipChallengeMode?: boolean;
		unitObjectives?: PracticeToolContext["unitObjectives"];
		formatStepProgressEcho?: PracticeToolContext["formatStepProgressEcho"];
	},
): AgentTool<any> {
	const curriculumLinked = Boolean(opts?.unitObjectives || opts?.skipChallengeMode);
	const schema = curriculumLinked ? concludeInputObject : concludeStandaloneInputObject;
	const description = opts?.skipChallengeMode
		? "Conclude the active verification problem: records the outcome + verdict, reveals the committed solution, and frees the learner's composer. If all unverified objectives are now cleanly passed, call `skip_challenge_passed` in this same turn; otherwise END YOUR TURN. Nothing may conclude unless a problem is active."
		: `Conclude the active problem: records the outcome + verdict, reveals the committed solution, and frees the learner's composer. After the result, say your closing words about the learner's work if useful, then END YOUR TURN — no further tool calls. ${CONCLUDE_ACK_TEXT.slice(CONCLUDE_ACK_TEXT.indexOf("The next problem"))} Nothing may conclude unless a problem is active.`;
	return {
		name: "conclude",
		label: "conclude",
		description,
		parameters: schema,
		prepareArguments: (args: unknown) => healEncodedArguments(args, schema) as never,
		executionMode: "sequential",
		execute: async (toolCallId, input: ConcludeInput) => {
			if (!gate.problemActive) {
				return invalidInputResult("conclude", ["no active problem to conclude — pose one first"]);
			}
			const objErr = validateUnitObjectiveIds(input.objectiveIds, opts?.unitObjectives);
			if (objErr) {
				return invalidInputResult("conclude", [objErr]);
			}
			const inheritedObjectives =
				input.objectiveIds && input.objectiveIds.length > 0
					? [...input.objectiveIds]
					: gate.activeProblemObjectiveIds && gate.activeProblemObjectiveIds.length > 0
						? [...gate.activeProblemObjectiveIds]
						: undefined;
			gate.problemActive = false;
			gate.activeProblemObjectiveIds = undefined;
			const conclusion: PracticeGateConclusion = {
				toolCallId,
				outcome: input.outcome,
				rung: input.rung ?? null,
				missClass: input.missClass ?? null,
				retest: input.retest === true,
				isSyntheticDismissal: input.outcome === "dismissed",
				...(inheritedObjectives ? { objectiveIds: inheritedObjectives } : {}),
				...(typeof input.misconception === "string" && input.misconception.trim()
					? { misconception: input.misconception.trim() }
					: {}),
				...(typeof input.verdict === "string" && input.verdict.trim() ? { verdict: input.verdict.trim() } : {}),
			};
			(gate.conclusions ??= new Map()).set(toolCallId, conclusion);
			const stepProgressLine = conclusion.isSyntheticDismissal
				? null
				: (opts?.formatStepProgressEcho?.(gate, conclusion) ?? null);
			return concludeResult(opts?.skipChallengeMode, toolCallId, stepProgressLine);
		},
	};
}

/** The practice toolset (the practice agent's whole registry). */
export function practiceTools(
	ctx: PracticeToolContext,
	gate: PracticeGate = createPracticeGate(ctx),
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	// ONE gate per turn, shared by native/plugin poses and conclude.
	const jobs = ctx.jobs ? jobTools(ctx.jobs) : null;
	const extras = ctx.extraTools ? ctx.extraTools(gate) : {};
	const corePractice: Record<string, AgentTool<any>> = {
		problem: problemTool(gate, ctx.graphNodes, ctx.unitObjectives, ctx.resolveBankedProblem),
		conclude: concludeTool(gate, {
			skipChallengeMode: ctx.skipChallengeMode,
			unitObjectives: ctx.unitObjectives,
			formatStepProgressEcho: ctx.formatStepProgressEcho,
		}),
		ask_user_question: createGatedAskUserQuestionTool(() =>
			gate.problemActive
				? "a problem is already active — converse in text or conclude it before asking a setup question"
				: null,
		),
		...extras,
	};
	return healToolRecord({
		...filterEnabledTools(
			{
				...corePractice,
				...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
				...(!ctx.disableLocalFs && ctx.chatStore.saveImageSnapshot
					? { show_image: createShowImageTool({ chatId: ctx.chatId, chatStore: ctx.chatStore as Pick<ChatStore, "saveImageSnapshot"> }) }
					: {}),
				...(jobs?.research ? { research: jobs.research } : {}),
				...(jobs && (!ctx.disableLocalFs || ctx.jobs?.resolvePdfSource) ? { pdf: jobs.pdf! } : {}),
				...(ctx.graph ? skyTools(ctx.graph, { includeStatements: true }) : {}),
				...(ctx.curriculumInspect ? { curriculum_inspect: createCurriculumInspectTool(ctx.curriculumInspect) } : {}),
				...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
				...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
			},
			enabled,
		),
		// Core non-toggleable practice tools are always re-applied after settings filtering.
		...corePractice,
	});
}
