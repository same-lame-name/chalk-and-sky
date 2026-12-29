/**
 * Workstream 5 Gate 3 — Commutative Mastery & Diagnostic Fold (`P-17`),
 * Curriculum Practice `objectiveIds` + `curriculumProblemId` Boundary Across
 * Native `problem` and Plugin `coding_problem` (`P-18a`), Sibling-Chat Untagged
 * Parity (`P-18b`), and WS-2 `curriculum_problems` Telemetry Sync.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CONCLUDE_ACK_TEXT,
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	newUserMessage,
	preparePluginProblemType,
	type LhMessage,
	type PlanTree,
	type PluginProblemSnapshot,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { getCurriculumProblem } from "../src/store/curriculum-problems.ts";
import {
	createPracticeGate,
	problemTool,
} from "../src/agent/tools/practice.ts";
import { pluginProblemTools } from "../src/agent/plugin-problem-tools.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import {
	reconcileUnitAfterSessionDeleted,
	syncCurriculumFromTurnEvent,
} from "../src/server/curriculum-sync.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function makeAssistant(id: string, content: AssistantMessage["content"], timestamp: number): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		content,
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	} as LhMessage;
}

function makeConcludeResult(id: string, toolCallId: string, timestamp: number): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName: PRACTICE_CONCLUDE_TOOL,
		content: [{ type: "text", text: CONCLUDE_ACK_TEXT }],
		details: { ok: true },
		isError: false,
		timestamp,
	} as ToolResultMessage & { id: string };
}

describe("WS-5 Gate 3 — Commutative Mastery Fold (P-17), Practice Boundary (P-18a/b) & Problem Bank Stats", () => {
	it("preserves Lesson-discovered misconception on obj_2 when practicing obj_1 cleanly, then retires it when obj_2 is mastered cleanly (P-17)", () => {
		useIsolatedDataDir("lh-ws5-p17-");
		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newton's Laws" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Mechanics",
			goal: "Master Newton's Laws",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Apply inertia to equilibrium", "Draw honest Free-Body Diagrams"],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;
		const obj1 = unit.objectives[0]!.id;
		const obj2 = unit.objectives[1]!.id;

		// 1. Lesson discovers a misconception on obj2 via record_lesson_evidence(status: 'gap')
		const lesson = startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "lesson" });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "n1", title: "Equilibrium", objectiveIds: [obj1] },
				{ id: "n2", title: "FBDs", objectiveIds: [obj2] },
			],
			edges: [{ from: "n1", to: "n2" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);
		const t0 = Date.parse("2026-12-24T10:00:00.000Z");
		const lessonMsgs: LhMessage[] = [
			newUserMessage("Teach me"),
			makeAssistant(
				"la1",
				[
					{
						type: "toolCall",
						id: "tc_ev_gap",
						name: "record_lesson_evidence",
						arguments: {
							nodeId: "n2",
							modality: "drawing",
							status: "gap",
							evidenceSummary: "Learner drew ma as a separate force arrow on the FBD",
							misconception: "Drew ma as an extra force arrow on the free-body diagram",
						},
					},
				],
				t0,
			),
			{
				id: "ltr1",
				role: "toolResult",
				toolCallId: "tc_ev_gap",
				toolName: "record_lesson_evidence",
				content: [{ type: "text", text: "Recorded" }],
				details: { ok: true },
				isError: false,
				timestamp: t0 + 1000,
			} as ToolResultMessage & { id: string },
		];
		chatStore.saveMessages(lesson.chat.id, lessonMsgs);
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id)!,
			stamped: lessonMsgs,
			isAborted: false,
		});

		const afterLesson = curriculumStore.getUnit(act.curriculum.id, unit.id)!;
		assert.equal(afterLesson.objectives.find((o) => o.id === obj2)?.status, "gap");
		assert.ok(afterLesson.diagnosticState?.misconceptions?.includes("Drew ma as an extra force arrow on the free-body diagram"));

		// 2. Practice solves ONLY obj1 cleanly -> obj2's Lesson misconception MUST survive (P-17)!
		const practice = startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "practice" });
		const pMsgs1: LhMessage[] = [
			newUserMessage("Practice"),
			makeAssistant(
				"pa1",
				[
					{
						type: "toolCall",
						id: "p1",
						name: PRACTICE_PROBLEM_TOOL,
						arguments: { title: "Equilibrium", statement: "Solve.", mode: "recall", modelSolution: "0", objectiveIds: [obj1] },
					},
				],
				t0 + 10_000,
			),
			makeAssistant(
				"pa2",
				[
					{
						type: "toolCall",
						id: "c1",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", verdict: "Clean equilibrium balance", rung: "R0", missClass: null, retest: false, objectiveIds: [obj1] },
					},
				],
				t0 + 11_000,
			),
			makeConcludeResult("ptr1", "c1", t0 + 12_000),
		];
		chatStore.saveMessages(practice.chat.id, pMsgs1);
		syncCurriculumFromTurnEvent({
			chatId: practice.chat.id,
			kind: "practice",
			record: chatStore.getChat(practice.chat.id)!,
			stamped: pMsgs1,
			isAborted: false,
		});

		const afterObj1 = curriculumStore.getUnit(act.curriculum.id, unit.id)!;
		assert.equal(afterObj1.status, "partial");
		assert.equal(afterObj1.objectives.find((o) => o.id === obj1)?.status, "demonstrated");
		assert.equal(afterObj1.objectives.find((o) => o.id === obj2)?.status, "gap");
		assert.ok(
			afterObj1.diagnosticState?.misconceptions?.includes("Drew ma as an extra force arrow on the free-body diagram"),
			"Practice sync on obj1 must NEVER erase Lesson misconception on obj2",
		);
		assert.ok(afterObj1.diagnosticState?.weakObjectiveIds?.includes(obj2));

		// 3. Practice now solves obj2 cleanly -> retires obj2's Lesson misconception & promotes unit to solid!
		const pMsgs2: LhMessage[] = [
			...pMsgs1,
			makeAssistant(
				"pa3",
				[
					{
						type: "toolCall",
						id: "p2",
						name: PRACTICE_PROBLEM_TOOL,
						arguments: { title: "Honest FBD", statement: "Draw FBD.", mode: "recall", modelSolution: "T, N, mg", objectiveIds: [obj2] },
					},
				],
				t0 + 20_000,
			),
			makeAssistant(
				"pa4",
				[
					{
						type: "toolCall",
						id: "c2",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", verdict: "Clean honest FBD", rung: "R0", missClass: null, retest: false, objectiveIds: [obj2] },
					},
				],
				t0 + 21_000,
			),
			makeConcludeResult("ptr2", "c2", t0 + 22_000),
		];
		chatStore.saveMessages(practice.chat.id, pMsgs2);
		syncCurriculumFromTurnEvent({
			chatId: practice.chat.id,
			kind: "practice",
			record: chatStore.getChat(practice.chat.id)!,
			stamped: pMsgs2,
			isAborted: false,
		});

		const afterObj2 = curriculumStore.getUnit(act.curriculum.id, unit.id)!;
		assert.equal(afterObj2.status, "solid");
		assert.equal(afterObj2.objectives.every((o) => o.status === "demonstrated"), true);
		assert.equal(afterObj2.diagnosticState?.misconceptions, undefined, "Cleanly mastering obj2 retires its Lesson misconception");
		assert.equal(afterObj2.diagnosticState?.weakObjectiveIds, undefined);
	});

	it("enforces objectiveIds and auto-inherits banked curriculumProblemId across BOTH native problem and plugin coding_problem (P-18a)", async () => {
		useIsolatedDataDir("lh-ws5-p18a-");
		const unitObjectives = () => [
			{ id: "obj_dp_1", text: "Define DP state" },
			{ id: "obj_dp_2", text: "Write transition" },
		];
		const resolveBankedProblem = (problemId: string) =>
			problemId === "uprob_frog1" ? { id: "uprob_frog1", objectiveIds: ["obj_dp_1"] } : null;

		const chat = chatStore.createChat("DP Practice", "practice");
		const gate = createPracticeGate({ chatId: chat.id, chatStore });

		// 1. Native `problem` rejects omitted objectiveIds in curriculum sitting
		const nativeTool = problemTool(gate, undefined, unitObjectives, resolveBankedProblem);
		const nativeMissing = await nativeTool.execute("tc_m1", {
			statement: "Solve Frog 1",
			mode: "recall",
			modelSolution: "dp[i] = min(...)",
		});
		assert.equal((nativeMissing as { isError?: boolean }).isError, true);
		assert.match((nativeMissing.content[0] as { text: string }).text, /obj_dp_1, obj_dp_2/);
		assert.equal(gate.problemActive, false);

		// 2. Native `problem` rejects unknown curriculumProblemId
		const nativeUnknownBank = await nativeTool.execute("tc_u1", {
			statement: "Solve Frog 1",
			mode: "recall",
			modelSolution: "dp[i] = min(...)",
			curriculumProblemId: "uprob_bogus",
			objectiveIds: ["obj_dp_1"],
		});
		assert.equal((nativeUnknownBank as { isError?: boolean }).isError, true);
		assert.match((nativeUnknownBank.content[0] as { text: string }).text, /uprob_bogus/);

		// 3. Native `problem` auto-inherits objectiveIds from banked curriculumProblemId!
		const preparedNative = nativeTool.prepareArguments!({
			statement: "Solve Frog 1",
			mode: "recall",
			modelSolution: "dp[i] = min(...)",
			curriculumProblemId: "uprob_frog1",
		}) as { objectiveIds?: string[] };
		assert.deepEqual(preparedNative.objectiveIds, ["obj_dp_1"]);
		const nativeInherited = await nativeTool.execute("tc_ok1", {
			statement: "Solve Frog 1",
			mode: "recall",
			modelSolution: "dp[i] = min(...)",
			curriculumProblemId: "uprob_frog1",
		});
		assert.equal((nativeInherited as { isError?: boolean }).isError, undefined);
		assert.equal(gate.problemActive, true);

		// 4. Plugin `coding_problem` obeys the EXACT same rules!
		const pluginGate = createPracticeGate({ chatId: chat.id, chatStore });
		const codingDef = preparePluginProblemType({
			id: "coding-problem",
			label: "Coding problem",
			contractVersion: 1,
			tool: { toolName: "coding_problem", description: "Pose a coding problem" },
			problemSchema: Type.Object({ language: Type.String() }, { additionalProperties: false }),
			submissionSchema: Type.Object({ code: Type.String() }, { additionalProperties: false }),
		});
		const [codingTool] = pluginProblemTools(
			[
				{
					pluginId: "coding-questions",
					definition: codingDef,
					signal: new AbortController().signal,
					requireActive: () => {},
				},
			],
			chat.id,
			pluginGate,
			undefined,
			unitObjectives,
			resolveBankedProblem,
		);

		const pluginMissing = await codingTool!.execute("tc_pm1", {
			statement: "Implement Frog 1 in C++",
			mode: "recall",
			modelSolution: "dp[i] = ...",
			payload: { language: "cpp" },
		});
		assert.equal((pluginMissing as { isError?: boolean }).isError, true);
		assert.match((pluginMissing.content[0] as { text: string }).text, /obj_dp_1, obj_dp_2/);
		assert.equal(pluginGate.problemActive, false);

		const pluginInherited = await codingTool!.execute("tc_pok1", {
			statement: "Implement Frog 1 in C++",
			mode: "recall",
			modelSolution: "dp[i] = ...",
			curriculumProblemId: "uprob_frog1",
			payload: { language: "cpp" },
		});
		assert.equal((pluginInherited as { isError?: boolean }).isError, undefined);
		assert.equal(pluginGate.problemActive, true);
		const snap = (pluginInherited.details as { pluginProblem?: PluginProblemSnapshot })?.pluginProblem;
		assert.deepEqual(snap?.input.objectiveIds, ["obj_dp_1"]);
		assert.equal(snap?.input.curriculumProblemId, "uprob_frog1");

		// 5. Standalone Practice (unitObjectives === undefined) remains 100% unconstrained
		const standaloneGate = createPracticeGate({ chatId: chat.id, chatStore });
		const standaloneTool = problemTool(standaloneGate);
		const standaloneRes = await standaloneTool.execute("tc_standalone", {
			statement: "Standalone problem",
			mode: "recall",
			modelSolution: "Solution",
		});
		assert.equal((standaloneRes as { isError?: boolean }).isError, undefined);
	});

	it("counts sibling untagged Practice chats identically across live sync & deletion reconcile (P-18b) and syncs curriculum_problems telemetry symmetrically", () => {
		useIsolatedDataDir("lh-ws5-p18b-probs-");
		const created = createDraftCurriculum({ title: "DP", goal: "Master DP" });
		proposeDraftStructure(created.curriculum.id, {
			title: "DP",
			goal: "Master DP",
			units: [
				{
					slug: "frog",
					title: "Frog Jump DP",
					objectives: ["Define state", "Compute transitions"],
					problems: [
						{
							title: "Frog 1",
							statement: "Minimum cost to jump across stones.",
							usageHint: "practice",
							objectiveIds: ["obj_frog_1"],
						},
					],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;
		const bankedProb = act.problemsByUnit![unit.id]![0]!;
		const t0 = Date.parse("2026-12-24T14:00:00.000Z");

		// Two sibling untagged legacy Practice chats (1 clean solve each on a 2-objective unit)
		const pChat1 = chatStore.createChat("Practice 1", "practice");
		const pChat2 = chatStore.createChat("Practice 2", "practice");
		curriculumStore.linkUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, chatId: pChat1.id, role: "practice" });
		curriculumStore.linkUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, chatId: pChat2.id, role: "practice" });

		const msgs1: LhMessage[] = [
			makeAssistant(
				"p1a",
				[
					{
						type: "toolCall",
						id: "p1_pose",
						name: PRACTICE_PROBLEM_TOOL,
						arguments: {
							title: "Frog 1",
							statement: "Solve Frog 1",
							mode: "recall",
							modelSolution: "dp",
							curriculumProblemId: bankedProb.id,
						},
					},
				],
				t0,
			),
			makeAssistant(
				"p1b",
				[
					{
						type: "toolCall",
						id: "p1_c",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", verdict: "Clean", rung: "R0", missClass: null, retest: false },
					},
				],
				t0 + 1000,
			),
			makeConcludeResult("p1r", "p1_c", t0 + 2000),
		];
		chatStore.saveMessages(pChat1.id, msgs1);
		syncCurriculumFromTurnEvent({
			chatId: pChat1.id,
			kind: "practice",
			record: chatStore.getChat(pChat1.id)!,
			stamped: msgs1,
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(act.curriculum.id, unit.id)!.status, "partial");

		// Verify banked problem telemetry updated atomically!
		const probAfter1 = getCurriculumProblem(bankedProb.id)!;
		assert.equal(probAfter1.attemptsCount, 1);
		assert.equal(probAfter1.solvedCleanCount, 1);
		assert.equal(probAfter1.lastOutcome, "solved");
		assert.equal(probAfter1.lastRung, "R0");

		// Second sibling chat adds 2nd untagged clean solve -> live sync MUST count across BOTH sibling chats and reach "solid" (P-18b)!
		const msgs2: LhMessage[] = [
			makeAssistant(
				"p2a",
				[
					{
						type: "toolCall",
						id: "p2_c",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", verdict: "Clean 2", rung: null, missClass: null, retest: false },
					},
				],
				t0 + 10_000,
			),
			makeConcludeResult("p2r", "p2_c", t0 + 11_000),
		];
		chatStore.saveMessages(pChat2.id, msgs2);
		syncCurriculumFromTurnEvent({
			chatId: pChat2.id,
			kind: "practice",
			record: chatStore.getChat(pChat2.id)!,
			stamped: msgs2,
			isAborted: false,
		});
		assert.equal(
			curriculumStore.getUnit(act.curriculum.id, unit.id)!.status,
			"solid",
			"Live Practice sync must count untagged clean solves across ALL sibling practice chats",
		);

		// Deleting pChat1 drops back to partial AND symmetrically resets bankedProb stats to 0!
		chatStore.deleteChat(pChat1.id);
		reconcileUnitAfterSessionDeleted(act.curriculum.id, unit.id);
		assert.equal(curriculumStore.getUnit(act.curriculum.id, unit.id)!.status, "partial");
		const probAfterDel = getCurriculumProblem(bankedProb.id)!;
		assert.equal(probAfterDel.attemptsCount, 0);
		assert.equal(probAfterDel.solvedCleanCount, 0);
		assert.equal(probAfterDel.lastOutcome, null);
	});
});
