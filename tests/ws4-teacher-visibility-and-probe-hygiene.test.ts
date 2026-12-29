/**
 * Workstream 4 Gates 2, 3 & 4 — Live Teacher `[Plan Map]` Visibility, Turn-Scoped
 * `LessonPlanLedger`, Compaction Preservation (`P-13`), Probe Misconception Hygiene
 * (`P-14`), and Free-Recall `explain` Grading Handover (`P-15`).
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
	extractSessionInvariants,
	formatPlanMapStatusLine,
	inputAppends,
	newUserMessage,
	planTreeToText,
	preparePluginQuestionType,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	createLessonPlanLedger,
	createRecordExplanationGradeTool,
	createRecordLessonEvidenceTool,
	planTools,
} from "../src/agent/tools/plan.ts";
import { probeDoneTool } from "../src/agent/tools/probe.ts";
import { preparePluginQuestionSubmission } from "../src/server/plugin-questions.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";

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

function makeAssistant(id: string, content: AssistantMessage["content"], extra?: Partial<LhMessage>): LhMessage {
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
		timestamp: Date.now(),
		...extra,
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: unknown,
	isError = false,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: isError ? "error" : "ok" }],
		details,
		isError,
		timestamp: Date.now(),
	} as ToolResultMessage & { id: string };
}

describe("WS-4 Gate 2 — Teacher Visibility, Turn-Scoped LessonPlanLedger & Compaction (P-13)", () => {
	it("plan_init warns on unmapped unit objectives and returns [Plan Map: 0/N covered ...]", async () => {
		useIsolatedDataDir("lh-ws4-plan-init-");
		const chat = chatStore.createChat("Plan visibility", "teach");
		const ledger = createLessonPlanLedger();
		const tools = planTools(
			{
				chatId: chat.id,
				chatStore,
				unitObjectives: () => [
					{ id: "obj_1", text: "First objective" },
					{ id: "obj_2", text: "Second objective" },
				],
			},
			ledger,
		);

		const res = await tools.plan_init!.execute("tc_pi_1", {
			mermaid: "graph TD\n  step_a[Step A] --> step_b[Step B]\n",
			nodeObjectives: { step_a: ["obj_1"] },
		});
		const text = (res.content[0] as { type: "text"; text: string }).text;
		assert.match(text, /Unmapped unit objective\(s\): obj_2/);
		assert.match(text, /\[Plan Map: 0\/2 covered/);
		assert.match(text, /uncovered: step_a \(obj_1\), step_b/);
		assert.match(text, /sinks verified: 0\/1 \(unverified: step_b\)/);
		assert.match(text, /lesson incomplete\]/);
		assert.ok(ledger.tree, "ledger captures saved tree for same-turn calls");
	});

	it("appends live [Plan Map] on quiz, explain, and coding_question answers without mutating prior bytes or UI details", async () => {
		useIsolatedDataDir("lh-ws4-answer-echo-");
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "node-1", title: "Node 1", objectiveIds: ["obj_1"] },
				{ id: "node-2", title: "Node 2", objectiveIds: ["obj_2"] },
			],
			edges: [{ from: "node-1", to: "node-2" }],
		};

		// 1. Native quiz answer
		const quizCall = makeAssistant("a_q1", [
			{
				type: "toolCall",
				id: "tc_q1",
				name: "quiz",
				arguments: {
					type: "check",
					nodeId: "node-1",
					question: "Q1",
					options: [
						{ label: "A", value: "a" },
						{ label: "B", value: "b" },
					],
					explanation: "A is correct.",
					correctAnswer: "a",
				},
			},
		]);
		const priorSnapshot = JSON.stringify([quizCall]);
		const quizAnswer = {
			kind: "quiz" as const,
			questionText: "Q1",
			answers: [{ label: "A", value: "a", index: 1 }],
			correct: true,
			dontKnow: false,
			dismissed: false,
			answeredAt: new Date().toISOString(),
		};
		const quizAppends = inputAppends(
			{ messages: [quizCall], kind: "teach", tree },
			{
				type: "answer",
				toolCallId: "tc_q1",
				answer: quizAnswer,
			},
		);
		// Prior transcript bytes untouched (KV-cache invariance)
		assert.equal(JSON.stringify([quizCall]), priorSnapshot);
		const quizRes = quizAppends[0] as ToolResultMessage;
		const quizText = (quizRes.content[0] as { type: "text"; text: string }).text;
		assert.match(quizText, /\[Plan Map: 1\/2 covered · current: node-1 · uncovered: node-2 \(obj_2\) · sinks verified: 0\/1 \(unverified: node-2\) · lesson incomplete\]/);
		assert.deepEqual(quizRes.details, quizAnswer);

		// 2. Plugin teach question (coding_question) answer
		const codingDef = preparePluginQuestionType({
			id: "coding",
			label: "Coding check",
			contractVersion: 1,
			showThinking: false,
			teach: { toolName: "coding_question", description: "Pose a coding check" },
			questionSchema: Type.Object({ language: Type.String() }),
			answerSchema: Type.Object({ code: Type.String() }),
			gradeAnswer: () => ({ status: "passed", summary: "All tests passed" }),
		});
		const occurrence = { messageId: "a_code_2", contentIndex: 0, toolCallId: "tc_code_2", toolName: "coding_question" };
		const codePose = makeAssistant(
			"a_code_2",
			[{ type: "toolCall", id: "tc_code_2", name: "coding_question", arguments: { type: "check", nodeId: "node-2", question: "Implement" } }],
			{
				lhQuestions: {
					"0": {
						protocolVersion: 2,
						requiresGrading: true,
						pluginId: "coding-questions",
						typeId: "coding",
						label: "Coding check",
						variant: "teach",
						questionId: "q_code_2",
						occurrence,
						contractVersion: 1,
						input: { type: "check", nodeId: "node-2", question: "Implement", payload: { language: "python" } },
						questionSchema: codingDef.questionSchema,
						answerSchema: codingDef.answerSchema,
						showThinking: false,
						requiresAnswerRefinement: false,
					},
				},
			},
		);
		const history = [quizCall, quizAppends[0]!, codePose];
		const ac = new AbortController();
		const prepared = preparePluginQuestionSubmission(
			{ id: "chat_code", messages: history },
			{ type: "plugin-question-answer", questionId: "q_code_2", occurrence, answer: { code: "return 42" } },
			() => ({ status: "available", definition: codingDef, signal: ac.signal, requireActive: () => {} }),
		);
		const grading = await prepared.grade!(ac.signal);
		const pluginAppends = prepared.finish({ id: "chat_code", messages: history, tree }, grading);
		const pluginRes = pluginAppends[0] as ToolResultMessage;
		const pluginText = (pluginRes.content[0] as { type: "text"; text: string }).text;
		assert.match(pluginText, /\[Plan Map: 2\/2 covered · current: node-2 · sinks verified: 1\/1 · lesson ready to wrap up\]/);
		// UI details remain pure PluginQuestionAnswer without status line pollution
		assert.equal((pluginRes.details as { kind?: string }).kind, "plugin-question");
	});

	it("uses turn-scoped LessonPlanLedger for intra-turn status echoes and preserves evidence/verification through compaction", async () => {
		useIsolatedDataDir("lh-ws4-ledger-compact-");
		const chat = chatStore.createChat("Intra-turn ledger", "teach");
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "n1", title: "First", objectiveIds: ["obj_1"] },
				{ id: "n2", title: "Second", objectiveIds: ["obj_2"] },
			],
			edges: [{ from: "n1", to: "n2" }],
		};
		chatStore.saveTree(chat.id, tree);
		const learnerReply = newUserMessage("Derived both steps clearly.");
		chatStore.saveMessages(chat.id, [learnerReply]);

		// Two record_lesson_evidence calls inside ONE turn BEFORE persistTurn() saves messages
		const ledger = createLessonPlanLedger();
		const evTool = createRecordLessonEvidenceTool({ chatId: chat.id, chatStore }, ledger);

		const first = await evTool.execute("tc_e1", {
			nodeId: "n1",
			modality: "derivation",
			status: "demonstrated",
			evidenceSummary: "Derived step 1 cleanly.",
		});
		assert.match((first.content[0] as { type: "text"; text: string }).text, /1\/2 covered.*uncovered: n2 \(obj_2\).*lesson incomplete/);

		const secondInProg = await evTool.execute("tc_e2a", {
			nodeId: "n2",
			modality: "derivation",
			status: "in_progress",
			evidenceSummary: "Started step 2 derivation.",
		});
		assert.match(
			(secondInProg.content[0] as { type: "text"; text: string }).text,
			/sinks verified: 0\/1 \(pending verification: n2\).*lesson incomplete/,
		);

		const secondDemo = await evTool.execute("tc_e2b", {
			nodeId: "n2",
			modality: "derivation",
			status: "demonstrated",
			evidenceSummary: "Completed step 2 derivation accurately.",
		});
		assert.match(
			(secondDemo.content[0] as { type: "text"; text: string }).text,
			/2\/2 covered.*sinks verified: 1\/1 · lesson ready to wrap up/,
		);

		// Compaction preservation check
		const fullTranscript = [learnerReply, ...ledger.inTurnEvents];
		const treeText = planTreeToText(tree, fullTranscript)!;
		assert.match(treeText, /\[visited, verified\] First \(n1\) \{objectives: obj_1\}/);
		assert.match(treeText, /\[current, verified\] Second \(n2\) \{objectives: obj_2\}/);
		assert.match(treeText, /\[Plan Map: 2\/2 covered.*lesson ready to wrap up\]/);

		const invariants = extractSessionInvariants(fullTranscript, tree)!;
		assert.match(invariants, /Lesson evidence ledger:/);
		assert.match(invariants, /n1 \(derivation, demonstrated\): Derived step 1 cleanly/);
		assert.match(invariants, /n2 \(derivation, demonstrated\): Completed step 2 derivation accurately/);
	});
});

describe("WS-4 Gate 3 — Probe Misconception Hygiene (P-14)", () => {
	it("validates objectiveReads on probe_done and prevents general baseline notes from polluting diagnosticState.misconceptions[]", async () => {
		useIsolatedDataDir("lh-ws4-probe-hygiene-");

		const archChat = chatStore.createChat("Arch", "curriculum-architect");
		const curriculum = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master forces",
			architectChatId: archChat.id,
		});
		curriculumStore.replaceDraftStructure(curriculum.id, {
			title: "Mechanics",
			milestones: [{ id: "m1", title: "Forces", orderIndex: 0 }],
			units: [
				{
					id: "u_newton",
					slug: "newtons-laws",
					milestoneId: "m1",
					title: "Newton's Laws",
					summary: "FBDs and componentwise dynamics",
					orderIndex: 0,
					objectives: [
						{ id: "obj_newtons-laws_2", text: "Draw honest FBDs", status: "unassessed" },
						{ id: "obj_newtons-laws_3", text: "Decompose forces in accelerating frames", status: "unassessed" },
					],
					prereqIds: [],
				},
			],
		});
		curriculumStore.activateCurriculum(curriculum.id, "Activated");

		const lessonChat = chatStore.createChat("Unit 3.1 Probe", "teach");
		curriculumStore.linkUnitSession({
			curriculumId: curriculum.id,
			unitId: "u_newton",
			chatId: lessonChat.id,
			role: "lesson",
		});
		chatStore.saveMessages(lessonChat.id, [newUserMessage("Let's start Newton's Laws")]);

		const unitObjs = () => curriculumStore.getUnit(curriculum.id, "u_newton")?.objectives ?? [];
		const { probe_done } = probeDoneTool({
			chatId: lessonChat.id,
			chatStore,
			deliver: () => {},
			unitObjectives: unitObjs,
		});

		// 1. Unknown objectiveId -> refused with valid IDs listed
		const badId = await probe_done!.execute("tc_pd_bad1", {
			assessment: {
				strands: [{ strand: "FBDs", assessment: "Needs work" }],
				objectiveReads: [{ objectiveId: "obj_typo", status: "gap", note: "Typo" }],
			},
		});
		assert.equal((badId.details as { ok: boolean }).ok, false);
		assert.match((badId.details as { error: string }).error, /obj_typo/);
		assert.match((badId.details as { error: string }).error, /obj_newtons-laws_2/);

		// 2. status='demonstrated' + non-empty misconception -> refused
		const badContra = await probe_done!.execute("tc_pd_bad2", {
			assessment: {
				strands: [{ strand: "FBDs", assessment: "Solid" }],
				objectiveReads: [
					{
						objectiveId: "obj_newtons-laws_2",
						status: "demonstrated",
						note: "Solid",
						misconception: "Wait no, had a misconception",
					},
				],
			},
		});
		assert.equal((badContra.details as { ok: boolean }).ok, false);
		assert.match((badContra.details as { error: string }).error, /status="demonstrated" alongside a misconception/);

		// 3. Clean Unit 3.1 probe_done: obj_2 has explicit misconception; obj_3 has positive baseline note ONLY
		const cleanArgs = {
			assessment: {
				strands: [{ strand: "Forces & FBDs", assessment: "Strong static decomposition; adds ma on FBD." }],
				objectiveReads: [
					{
						objectiveId: "obj_newtons-laws_2",
						status: "gap" as const,
						note: "Drew ma as an extra applied force on the block.",
						misconception: "Treats ma as a real force vector on the Free-Body Diagram",
					},
					{
						objectiveId: "obj_newtons-laws_3",
						status: "gap" as const,
						note: "Cleanly decomposed angled tension (T sin theta + N = mg) and verified with limiting cases. Needs extension to dynamic accelerating systems.",
					},
				],
			},
		};
		const okRes = await probe_done!.execute("tc_pd_ok", cleanArgs);
		assert.equal((okRes.details as { ok: boolean }).ok, true);

		chatStore.saveMessages(lessonChat.id, [
			newUserMessage("Let's start Newton's Laws"),
			makeAssistant("a_pd", [{ type: "toolCall", id: "tc_pd_ok", name: "probe_done", arguments: JSON.parse(JSON.stringify(cleanArgs)) }]),
			makeToolResult("tr_pd", "tc_pd_ok", "probe_done", { ok: true }),
		]);

		syncCurriculumFromTurnEvent({
			chatId: lessonChat.id,
			kind: "teach",
			record: chatStore.getChat(lessonChat.id)!,
			stamped: [],
			isAborted: false,
		});

		const syncedUnit = curriculumStore.getUnit(curriculum.id, "u_newton")!;
		const obj2 = syncedUnit.objectives.find((o) => o.id === "obj_newtons-laws_2")!;
		const obj3 = syncedUnit.objectives.find((o) => o.id === "obj_newtons-laws_3")!;

		assert.equal(obj2.status, "gap");
		assert.equal(obj2.misconception, "Treats ma as a real force vector on the Free-Body Diagram");

		assert.equal(obj3.status, "gap");
		assert.equal(obj3.misconception, undefined, "positive baseline note must NEVER become obj3.misconception");

		const miscs = syncedUnit.diagnosticState?.misconceptions ?? [];
		assert.deepEqual(miscs, ["Treats ma as a real force vector on the Free-Body Diagram"]);
		assert.ok(!miscs.some((m) => /Cleanly decomposed/i.test(m)), "zero positive strength text in misconceptions[]");
	});
});

describe("WS-4 Gate 4 — Free-Recall `explain` Grading Handover (P-15)", () => {
	it("hands exact toolCallId + grading cue + [Plan Map] on substantive explain answers, and updates ledger on record_explanation_grade", async () => {
		useIsolatedDataDir("lh-ws4-explain-handover-");
		const chat = chatStore.createChat("Explain handover", "teach");
		const tree: PlanTree = {
			version: 1,
			nodes: [{ id: "impulse", title: "Impulse-Momentum" }],
			edges: [],
		};
		chatStore.saveTree(chat.id, tree);

		const explainCall = makeAssistant("a_exp", [
			{
				type: "toolCall",
				id: "tc_exp_42",
				name: "explain",
				arguments: { type: "check", nodeId: "impulse", question: "Explain impulse.", correctAnswer: "Integral of F dt = delta p" },
			},
		]);

		// 1. Substantive answer includes exact toolCallId + record_explanation_grade cue + [Plan Map]
		const subAppends = inputAppends(
			{ messages: [explainCall], kind: "teach", tree },
			{
				type: "answer",
				toolCallId: "tc_exp_42",
				answer: {
					kind: "explain",
					questionText: "Explain impulse.",
					answers: [],
					text: "Impulse equals the change in momentum.",
					dontKnow: false,
					dismissed: false,
					answeredAt: new Date().toISOString(),
				},
			},
		);
		const subText = ((subAppends[0] as ToolResultMessage).content[0] as { type: "text"; text: string }).text;
		assert.match(subText, /Free-recall check \(toolCallId: "tc_exp_42"\)/);
		assert.match(subText, /record_explanation_grade\(toolCallId="tc_exp_42"/);
		assert.match(subText, /\[Plan Map: 1\/1 covered/);

		// 2. dontKnow answer omits grading cue (still carries [Plan Map])
		const dkAppends = inputAppends(
			{ messages: [explainCall], kind: "teach", tree },
			{
				type: "answer",
				toolCallId: "tc_exp_42",
				answer: {
					kind: "explain",
					questionText: "Explain impulse.",
					answers: [],
					text: "",
					dontKnow: true,
					dismissed: false,
					answeredAt: new Date().toISOString(),
				},
			},
		);
		const dkText = ((dkAppends[0] as ToolResultMessage).content[0] as { type: "text"; text: string }).text;
		assert.doesNotMatch(dkText, /record_explanation_grade\(/);
		assert.match(dkText, /unresolved gap: impulse/);

		// 3. record_explanation_grade rejects passed=true + misconception, and updates LessonPlanLedger on valid call
		chatStore.saveMessages(chat.id, [explainCall, subAppends[0]!]);
		const ledger = createLessonPlanLedger();
		const gradeTool = createRecordExplanationGradeTool({ chatId: chat.id, chatStore }, ledger);

		const badGrade = await gradeTool.execute("tc_g_bad", {
			toolCallId: "tc_exp_42",
			passed: true,
			misconception: "Contradictory",
		});
		assert.equal((badGrade as { isError?: boolean }).isError, true);

		const failGrade = await gradeTool.execute("tc_g_fail", {
			toolCallId: "tc_exp_42",
			passed: false,
			misconception: "Missed force-time integral",
		});
		assert.equal((failGrade as { isError?: boolean }).isError, undefined);
		assert.match((failGrade.content[0] as { type: "text"; text: string }).text, /unresolved gap: impulse.*lesson incomplete/);

		const passGrade = await gradeTool.execute("tc_g_pass", {
			toolCallId: "tc_exp_42",
			passed: true,
		});
		assert.equal((passGrade as { isError?: boolean }).isError, undefined);
		assert.match((passGrade.content[0] as { type: "text"; text: string }).text, /sinks verified: 1\/1 · lesson ready to wrap up/);
	});
});
