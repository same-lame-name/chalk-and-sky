/**
 * Workstream 4 Gate 1 — Modality-Aware Plan Map, `record_lesson_evidence`,
 * Anti-Rubber-Stamp Guards, Silent Surface Purity, Banked Problem Telemetry &
 * Unit 3.1 Drawing Pad FBD Empirical Replay (`P-12`).
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CORE_SILENT_TOOL_NAMES,
	CORE_TOOL_REGISTRY,
	classifyToolPart,
	derivePlanStatuses,
	derivePlanStatusesLh,
	evaluatePlanCompletion,
	formatPlanMapStatusLine,
	newUserMessage,
	phaseAt3,
	phaseAt3Lh,
	teachStepIndex,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	createLessonPlanLedger,
	createRecordLessonEvidenceTool,
	planTools,
} from "../src/agent/tools/plan.ts";
import { ToolPartRenderer } from "../components/plugin-renderers.tsx";
import { closeWorkbenchDbsUnder, withDb, withTransaction } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { getCurriculumProblem, recordCurriculumProblemAttempt, upsertUnitProblemsTx } from "../src/store/curriculum-problems.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { SYNTH_V8_IDS, seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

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

function makeAssistant(id: string, content: AssistantMessage["content"], ts = Date.now()): LhMessage {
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
		stopReason: "toolUse",
		timestamp: ts,
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: unknown,
	isError = false,
	ts = Date.now(),
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: isError ? "error" : "ok" }],
		details,
		isError,
		timestamp: ts,
	} as ToolResultMessage & { id: string };
}

const UNIT_3_1_TREE: PlanTree = {
	version: 1,
	nodes: [
		{ id: "inertia-and-mass", title: "Inertia & mass", objectiveIds: ["obj_newtons-laws_1"] },
		{ id: "real-interactions-only", title: "Real interactions only", objectiveIds: ["obj_newtons-laws_1"] },
		{ id: "f-equals-ma-accounting", title: "F = ma accounting", objectiveIds: ["obj_newtons-laws_1"] },
		{ id: "honest-fbds", title: "Honest Free-Body Diagrams", objectiveIds: ["obj_newtons-laws_2"] },
		{ id: "componentwise-dynamics", title: "Componentwise dynamics", objectiveIds: ["obj_newtons-laws_3"] },
	],
	edges: [
		{ from: "inertia-and-mass", to: "f-equals-ma-accounting" },
		{ from: "real-interactions-only", to: "f-equals-ma-accounting" },
		{ from: "f-equals-ma-accounting", to: "honest-fbds" },
		{ from: "honest-fbds", to: "componentwise-dynamics" },
	],
};

describe("WS-4 Gate 1 — Modality-Aware Plan Map & Anti-Rubber-Stamp Guards (P-12)", () => {
	it("replays Unit 3.1 Drawing Pad FBDs cleanly: in_progress moves map, demonstrated unlocks explored & clears obj_newtons-laws_2 gap", async () => {
		useIsolatedDataDir("lh-ws4-unit31-");

		const archChat = chatStore.createChat("Mechanics Architect", "curriculum-architect");
		const curriculum = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master Newtonian mechanics",
			architectChatId: archChat.id,
		});
		curriculumStore.replaceDraftStructure(curriculum.id, {
			title: "Mechanics",
			milestones: [{ id: "m1", title: "Forces", orderIndex: 0 }],
			units: [
				{
					id: "unit_newtons",
					slug: "newtons-laws",
					milestoneId: "m1",
					title: "Newton's Laws",
					summary: "Free-body diagrams and F = ma",
					orderIndex: 0,
					objectives: [
						{ id: "obj_newtons-laws_1", text: "Apply F = ma to real interactions", status: "unassessed" },
						{
							id: "obj_newtons-laws_2",
							text: "Draw honest Free-Body Diagrams without phantom ma forces",
							status: "gap",
							misconception: "Included ma as a real force vector on the FBD",
						},
						{ id: "obj_newtons-laws_3", text: "Solve componentwise accelerating systems", status: "unassessed" },
					],
					prereqIds: [],
				},
			],
		});
		curriculumStore.activateCurriculum(curriculum.id, "Activated");

		const lessonChat = chatStore.createChat("Unit 3.1 Lesson", "teach");
		curriculumStore.linkUnitSession({
			curriculumId: curriculum.id,
			unitId: "unit_newtons",
			chatId: lessonChat.id,
			role: "lesson",
		});
		chatStore.saveTree(lessonChat.id, UNIT_3_1_TREE);

		const now = Date.now();
		const quizPair = (n: number, nodeId: string): LhMessage[] => [
			makeAssistant(
				`a_q${n}`,
				[{ type: "toolCall", id: `tc_q${n}`, name: "quiz", arguments: { type: "check", nodeId, question: `Check ${nodeId}` } }],
				now + n * 100,
			),
			makeToolResult(`tr_q${n}`, `tc_q${n}`, "quiz", { correct: true, dismissed: false, dontKnow: false }, false, now + n * 100 + 10),
		];

		// 1. After probe_done + plan_init, Node 4 (honest-fbds) starts via `in_progress` Drawing Pad prompt
		const baseMessages: LhMessage[] = [
			newUserMessage("Let's do Unit 3.1"),
			makeAssistant("a_pd", [{ type: "toolCall", id: "tc_pd", name: "probe_done", arguments: { assessment: { strands: [{ strand: "FBDs", assessment: "Adds ma vector" }] } } }], now + 10),
			makeToolResult("tr_pd", "tc_pd", "probe_done", { ok: true }, false, now + 11),
			makeAssistant("a_pi", [{ type: "toolCall", id: "tc_pi", name: "plan_init", arguments: { mermaid: "graph TD\n a-->b" } }], now + 20),
			makeToolResult("tr_pi", "tc_pi", "plan_init", { ok: true, tree: UNIT_3_1_TREE }, false, now + 21),
		];
		chatStore.saveMessages(lessonChat.id, baseMessages);

		// First step via record_lesson_evidence(status='in_progress') flips plan -> teach immediately
		const ledger = createLessonPlanLedger();
		const evTool = createRecordLessonEvidenceTool({ chatId: lessonChat.id, chatStore }, ledger);
		const inProgRes = await evTool.execute("tc_ev_inprog", {
			nodeId: "honest-fbds",
			modality: "sketch",
			status: "in_progress",
			evidenceSummary: "Asked learner to draw 3 Free-Body Diagrams on the Drawing Pad.",
		});
		assert.equal((inProgRes as { isError?: boolean }).isError, undefined);
		const inProgText = (inProgRes.content[0] as { type: "text"; text: string }).text;
		assert.match(inProgText, /pending verification: honest-fbds/);

		const withInProgress: LhMessage[] = [
			...baseMessages,
			makeAssistant(
				"a_ev1",
				[
					{
						type: "toolCall",
						id: "tc_ev_inprog",
						name: "record_lesson_evidence",
						arguments: {
							nodeId: "honest-fbds",
							modality: "sketch",
							status: "in_progress",
							evidenceSummary: "Asked learner to draw 3 Free-Body Diagrams on the Drawing Pad.",
						},
					},
				],
				now + 30,
			),
			makeToolResult("tr_ev1", "tc_ev_inprog", "record_lesson_evidence", inProgRes.details, false, now + 31),
		];

		// Verify native and client folds both advance position & phase without verifying node
		assert.equal(phaseAt3Lh(withInProgress), "teach", "in_progress record_lesson_evidence flips plan -> teach");
		assert.equal(derivePlanStatusesLh(UNIT_3_1_TREE, withInProgress).current, "honest-fbds");
		assert.equal(evaluatePlanCompletion(UNIT_3_1_TREE, withInProgress).verifiedNodeIds.includes("honest-fbds"), false);

		const uiMessages = [
			{ parts: [{ type: "tool-probe_done", state: "output-available", output: { ok: true } }] },
			{
				parts: [
					{ type: "step-start" },
					{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree: UNIT_3_1_TREE } },
					{ type: "step-start" },
					{
						type: "tool-record_lesson_evidence",
						state: "output-available",
						input: { nodeId: "honest-fbds", modality: "sketch", status: "in_progress" },
						output: { ok: true },
					},
				],
			},
		];
		assert.equal(phaseAt3(uiMessages), "teach");
		assert.equal(teachStepIndex(uiMessages[1]!.parts), 2);
		assert.equal(derivePlanStatuses(UNIT_3_1_TREE, uiMessages).current, "honest-fbds");

		// 2. Learner submits 3 Drawing Pad FBD sketches & passes the other 4 nodes via quizzes
		const sketchMsg = newUserMessage("", [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }]);
		const preDemoMessages: LhMessage[] = [
			...baseMessages,
			...quizPair(1, "inertia-and-mass"),
			...quizPair(2, "real-interactions-only"),
			...quizPair(3, "f-equals-ma-accounting"),
			sketchMsg,
			...quizPair(5, "componentwise-dynamics"),
		];
		chatStore.saveMessages(lessonChat.id, preDemoMessages);

		// Before recording FBD evidence, honest-fbds is uncovered -> complete is false
		const beforeCompletion = evaluatePlanCompletion(UNIT_3_1_TREE, preDemoMessages);
		assert.equal(beforeCompletion.complete, false);
		assert.deepEqual(beforeCompletion.uncoveredNodeIds, ["honest-fbds"]);
		const beforeLine = formatPlanMapStatusLine(UNIT_3_1_TREE, preDemoMessages)!;
		assert.match(beforeLine, /4\/5 covered/);
		assert.match(beforeLine, /uncovered: honest-fbds \(obj_newtons-laws_2\)/);
		assert.match(beforeLine, /lesson incomplete/);

		// Now Teacher records verified sketch demonstration for honest-fbds
		const ledger2 = createLessonPlanLedger();
		const evTool2 = createRecordLessonEvidenceTool({ chatId: lessonChat.id, chatStore }, ledger2);
		const demoRes = await evTool2.execute("tc_ev_demo", {
			nodeId: "honest-fbds",
			modality: "sketch",
			status: "demonstrated",
			evidenceSummary: "Drew 3 clean FBDs with only real contact/field forces and no phantom ma vector.",
		});
		assert.equal((demoRes as { isError?: boolean }).isError, undefined);
		const demoText = (demoRes.content[0] as { type: "text"; text: string }).text;
		assert.match(demoText, /5\/5 covered/);
		assert.match(demoText, /sinks verified: 1\/1/);
		assert.match(demoText, /lesson ready to wrap up/);

		const completeMessages: LhMessage[] = [
			...preDemoMessages,
			makeAssistant(
				"a_ev_demo",
				[
					{
						type: "toolCall",
						id: "tc_ev_demo",
						name: "record_lesson_evidence",
						arguments: {
							nodeId: "honest-fbds",
							modality: "sketch",
							status: "demonstrated",
							evidenceSummary: "Drew 3 clean FBDs with only real contact/field forces and no phantom ma vector.",
						},
					},
				],
				now + 600,
			),
			makeToolResult("tr_ev_demo", "tc_ev_demo", "record_lesson_evidence", demoRes.details, false, now + 601),
		];
		chatStore.saveMessages(lessonChat.id, completeMessages);

		const afterCompletion = evaluatePlanCompletion(UNIT_3_1_TREE, completeMessages);
		assert.equal(afterCompletion.complete, true);
		assert.ok(afterCompletion.verifiedNodeIds.includes("honest-fbds"));
		assert.deepEqual(afterCompletion.uncoveredNodeIds, []);

		// Sync curriculum -> Unit 3.1 transitions cleanly to `explored` and clears obj_newtons-laws_2 gap!
		syncCurriculumFromTurnEvent({
			chatId: lessonChat.id,
			kind: "teach",
			record: chatStore.getChat(lessonChat.id)!,
			stamped: [],
			isAborted: false,
		});
		const syncedUnit = curriculumStore.getUnit(curriculum.id, "unit_newtons")!;
		assert.equal(syncedUnit.status, "explored");
		const obj2 = syncedUnit.objectives.find((o) => o.id === "obj_newtons-laws_2")!;
		assert.equal(obj2.status, "unassessed");
		assert.equal(obj2.misconception, undefined);
		assert.ok(!(syncedUnit.diagnosticState?.misconceptions ?? []).includes("Included ma as a real force vector on the FBD"));
	});

	it("enforces all anti-rubber-stamp guards and accepts toolResult.details.images as sketch proof", async () => {
		useIsolatedDataDir("lh-ws4-guards-");
		const chat = chatStore.createChat("Guard checks", "teach");
		const tree: PlanTree = {
			version: 1,
			nodes: [{ id: "node-a", title: "Node A" }],
			edges: [],
		};
		chatStore.saveTree(chat.id, tree);
		const postPlanNoReply: LhMessage[] = [
			newUserMessage("Start lesson"),
			makeAssistant("a_pi", [{ type: "toolCall", id: "tc_pi", name: "plan_init", arguments: { mermaid: "graph TD\n node-a" } }]),
			makeToolResult("tr_pi", "tc_pi", "plan_init", { ok: true, tree }),
		];
		chatStore.saveMessages(chat.id, postPlanNoReply);

		const tool = createRecordLessonEvidenceTool({ chatId: chat.id, chatStore });

		// 1. 0 learner turns since plan_init -> rejected
		const zeroTurns = await tool.execute("tc_bad_1", {
			nodeId: "node-a",
			modality: "socratic",
			status: "demonstrated",
			evidenceSummary: "Claimed learner understood without any response.",
		});
		assert.equal((zeroTurns as { isError?: boolean }).isError, true);
		assert.match((zeroTurns.content[0] as { type: "text"; text: string }).text, /before the learner has responded since plan_init/i);

		// Rejected call in transcript does NOT advance derivePlanStatuses or derivePlanStatusesLh or phaseAt3
		const withRejected: LhMessage[] = [
			makeAssistant("a_pd", [{ type: "toolCall", id: "tc_pd", name: "probe_done", arguments: {} }]),
			makeToolResult("tr_pd", "tc_pd", "probe_done", { ok: true }),
			...postPlanNoReply,
			makeAssistant("a_bad", [{ type: "toolCall", id: "tc_bad_1", name: "record_lesson_evidence", arguments: { nodeId: "node-a", modality: "socratic", status: "demonstrated" } }]),
			makeToolResult("tr_bad", "tc_bad_1", "record_lesson_evidence", zeroTurns.details, true),
		];
		assert.equal(derivePlanStatusesLh(tree, withRejected).current, null);
		assert.equal(phaseAt3Lh(withRejected), "plan");
		assert.equal(
			derivePlanStatuses(tree, [
				{ parts: [{ type: "tool-record_lesson_evidence", state: "output-error", input: { nodeId: "node-a" } }] },
			]).current,
			null,
		);

		// 2. Text-only learner reply -> modality='sketch' rejects with fallback hint
		chatStore.saveMessages(chat.id, [...postPlanNoReply, newUserMessage("I think F=ma holds here.")]);
		const noImgSketch = await tool.execute("tc_bad_sketch", {
			nodeId: "node-a",
			modality: "sketch",
			status: "demonstrated",
			evidenceSummary: "Drew an FBD cleanly.",
		});
		assert.equal((noImgSketch as { isError?: boolean }).isError, true);
		const noImgText = (noImgSketch.content[0] as { type: "text"; text: string }).text;
		assert.match(noImgText, /No learner sketch or image was found since plan_init/i);
		assert.match(noImgText, /modality='derivation' or 'socratic'/i);

		// 3. Unknown nodeId -> rejected
		const badNode = await tool.execute("tc_bad_node", {
			nodeId: "ghost-node",
			modality: "socratic",
			status: "demonstrated",
			evidenceSummary: "Explained ghost node.",
		});
		assert.equal((badNode as { isError?: boolean }).isError, true);
		assert.match((badNode.content[0] as { type: "text"; text: string }).text, /matches no node/);

		// 4. status='demonstrated' + non-empty misconception -> rejected
		const contra = await tool.execute("tc_bad_contra", {
			nodeId: "node-a",
			modality: "socratic",
			status: "demonstrated",
			evidenceSummary: "Explained clearly.",
			misconception: "Still confused",
		});
		assert.equal((contra as { isError?: boolean }).isError, true);
		assert.match((contra.content[0] as { type: "text"; text: string }).text, /Do not supply misconception when status is 'demonstrated'/i);

		// 5. Sketch submitted inside toolResult.details.images (e.g. ask_user_question / explain) -> ACCEPTED!
		const askImgResult = makeToolResult("tr_ask_img", "tc_ask_1", "ask_user_question", {
			kind: "ask",
			text: "Here is my diagram",
			images: { answer: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }] },
		});
		chatStore.saveMessages(chat.id, [...postPlanNoReply, askImgResult]);
		const validSketch = await tool.execute("tc_ok_sketch", {
			nodeId: "node-a",
			modality: "sketch",
			status: "demonstrated",
			evidenceSummary: "Submitted clean diagram inside ask_user_question.",
		});
		assert.equal((validSketch as { isError?: boolean }).isError, undefined);
		assert.equal((validSketch.details as { evidenceMessageId?: string }).evidenceMessageId, "tr_ask_img");
	});

	it("keeps record_lesson_evidence strictly silent (zero leaked debug cards) and marks curriculum_problems.used_in_lesson = 1", async () => {
		useIsolatedDataDir("lh-ws4-surface-problem-");

		// Silent surface & registry purity
		assert.equal(CORE_TOOL_REGISTRY.record_lesson_evidence.surface, "silent");
		assert.equal(CORE_SILENT_TOOL_NAMES.has("record_lesson_evidence"), true);
		assert.equal(classifyToolPart("record_lesson_evidence", "output-available"), "silent");
		assert.equal(classifyToolPart("record_lesson_evidence", "input-streaming"), "silent");

		const rendered = renderToStaticMarkup(
			React.createElement(ToolPartRenderer, {
				part: {
					type: "tool-record_lesson_evidence",
					toolCallId: "tc_ev_ui",
					state: "output-available",
					input: { nodeId: "honest-fbds", modality: "sketch", status: "demonstrated", evidenceSummary: "Clean FBD" },
					output: { ok: true },
				},
			}),
		);
		assert.equal(rendered, "", "ToolPartRenderer must emit nothing for silent record_lesson_evidence");

		// Banked curriculum problem used_in_lesson = 1 integration
		const archChat = chatStore.createChat("Arch", "curriculum-architect");
		const curr = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master forces",
			architectChatId: archChat.id,
		});
		curriculumStore.replaceDraftStructure(curr.id, {
			title: "Mechanics",
			milestones: [{ id: "m1", title: "M1", orderIndex: 0 }],
			units: [
				{
					id: "u1",
					slug: "newtons-laws",
					milestoneId: "m1",
					title: "Newton's Laws",
					summary: "FBDs",
					orderIndex: 0,
					objectives: [{ id: "o1", text: "Draw FBDs", status: "unassessed" }],
					prereqIds: [],
				},
			],
		});
		const nowIso = new Date().toISOString();
		withDb((db) =>
			withTransaction(db, () => {
				upsertUnitProblemsTx(db, curr.id, "u1", [
					{
						id: "uprob_epstein_1",
						curriculumId: curr.id,
						unitId: "u1",
						origin: "banked",
						kind: "worked-example",
						label: "Epstein 3.1",
						title: "Falling Rocks",
						statement: "Two rocks fall...",
						mode: "recall",
						difficulty: "core",
						usageHint: "either",
						modelSolution: "Both accelerate at g.",
						sourceId: null,
						corpusProblemId: null,
						objectiveIds: ["o1"],
						orderIndex: 0,
						usedInLesson: false,
						attemptsCount: 0,
						solvedCleanCount: 0,
						lastOutcome: null,
						lastRung: null,
						lastMissClass: null,
						lastAttemptedAt: null,
						createdAt: nowIso,
						updatedAt: nowIso,
					},
				]);
			}),
		);
		assert.equal(getCurriculumProblem("uprob_epstein_1")?.usedInLesson, false);

		const lessonChat = chatStore.createChat("Lesson", "teach");
		chatStore.saveTree(lessonChat.id, { version: 1, nodes: [{ id: "fbds", title: "FBDs" }], edges: [] });
		chatStore.saveMessages(lessonChat.id, [newUserMessage("Here is my derivation for Falling Rocks: F = mg so a = g.")]);

		const tool = createRecordLessonEvidenceTool({
			chatId: lessonChat.id,
			chatStore,
			markProblemUsedInLesson: (problemId) => {
				const prob = getCurriculumProblem(problemId);
				if (!prob) return { ok: false, error: `Unknown problem ${problemId}` };
				recordCurriculumProblemAttempt(problemId, { usedInLesson: true });
				return { ok: true };
			},
		});
		const ok = await tool.execute("tc_prob_mark", {
			nodeId: "fbds",
			modality: "worked_example",
			status: "demonstrated",
			evidenceSummary: "Worked Epstein Falling Rocks cleanly on the board.",
			curriculumProblemId: "uprob_epstein_1",
		});
		assert.equal((ok as { isError?: boolean }).isError, undefined);
		assert.equal(getCurriculumProblem("uprob_epstein_1")?.usedInLesson, true);

		const bad = await tool.execute("tc_prob_bad", {
			nodeId: "fbds",
			modality: "worked_example",
			status: "demonstrated",
			evidenceSummary: "Worked unknown problem.",
			curriculumProblemId: "uprob_does_not_exist",
		});
		assert.equal((bad as { isError?: boolean }).isError, true);
	});

	it("replays synthetic v8 Unit 3.1 Drawing Pad transcript (`chat_synth_unit31`) and unlocks plan completion", async () => {
		const dir = useIsolatedDataDir("lh-ws4-synth-replay-");
		seedSyntheticV8Fixture(dir);

		const chat = chatStore.getChat(SYNTH_V8_IDS.chats.unit31Lesson);
		assert.ok(chat && chat.tree, "Expected synthetic Unit 3.1 chat with PlanTree");

		// Before WS-4 evidence: honest-fbds is uncovered & complete is false
		const before = evaluatePlanCompletion(chat.tree, chat.messages);
		assert.equal(before.complete, false);
		assert.ok(before.uncoveredNodeIds.includes("honest-fbds"));

		// Calling record_lesson_evidence(modality='sketch', status='demonstrated') against the
		// transcript with its 3 Drawing Pad image messages succeeds and unlocks completion!
		const ledger = createLessonPlanLedger();
		const tool = createRecordLessonEvidenceTool({ chatId: chat.id, chatStore }, ledger);
		const res = await tool.execute("tc_replay_fbd", {
			nodeId: "honest-fbds",
			modality: "sketch",
			status: "demonstrated",
			evidenceSummary: "Learner drew 3 clean Free-Body Diagrams on the Drawing Pad with only real forces.",
		});
		assert.equal((res as { isError?: boolean }).isError, undefined);
		const text = (res.content[0] as { type: "text"; text: string }).text;
		assert.match(text, /5\/5 covered/);
		assert.match(text, /lesson ready to wrap up/);
	});
});
