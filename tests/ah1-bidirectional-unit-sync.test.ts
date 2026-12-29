/**
 * Aftermath Package `AH-1` Acceptance Gate — Bidirectional Unit-State Truth,
 * Explicit + Safe Fallback `used_in_lesson`, Draft `objectiveIndices` Binding,
 * Spoiler-Free Problem/Quiz FTS5 + Sibling-First `session_evidence`, and
 * Objective-Scoped Practice Sky Attribution (`A-01`, `A-06`, `A-07`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createFauxCore,
	createProvider,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
	type StreamFunction,
} from "@earendil-works/pi-ai";
import { Value } from "typebox/value";

import { PATHS } from "../config.ts";
import {
	detectLessonWorkedProblemIds,
	explainDisplayInputSchema,
	extractUnitLessonHandover,
	formatLessonHandoverForContext,
	newUserMessage,
	quizDisplayInputSchema,
	type LhMarkerMessage,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import { piModels } from "../src/agent/models.ts";
import { createTeacherAgent } from "../src/agent/teacher-agent.ts";
import { teachExplainToolFor, teachQuizToolFor } from "../src/agent/tools.ts";
import { practiceTools } from "../src/agent/tools/practice.ts";
import { createSessionEvidenceTool } from "../src/agent/tools/session-evidence.ts";
import { closeWorkbenchDbsUnder, withDb } from "../src/store/sqlite/db.ts";
import { extractPlainText } from "../src/store/sqlite/chat-codec.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { getCurriculumProblem } from "../src/store/curriculum-problems.ts";
import { graphStore } from "../src/store/graph.ts";
import { listUnitSkyNodesForObjectives, recordSkyEvidenceBatch } from "../src/store/sky-evidence.ts";
import { stores } from "../src/server/stores.ts";
import { handleChatInput } from "../src/server/chat-handler.ts";
import {
	activateDraftCurriculum,
	buildUnitContextText,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
} from "../src/server/curricula.ts";
import {
	reconcileUnitAfterSessionDeleted,
	syncCurriculumFromTurnEvent,
} from "../src/server/curriculum-sync.ts";
import { reconcileSkyEvidenceForChat } from "../src/server/sky-evidence-sync.ts";
import { createSessionEvidenceContext } from "../src/server/turn-dispatch.ts";
import { runningTurn } from "../src/server/turn-runs.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

async function waitTurn(chatId: string): Promise<void> {
	const handle = runningTurn(chatId);
	if (handle) await new Response(handle.subscribe()).text();
}

function makeAssistant(
	id: string,
	content: Array<
		| { type: "text"; text: string }
		| { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> }
	>,
	timestamp = Date.now(),
): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test",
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

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: unknown,
	timestamp = Date.now(),
	isError = false,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details,
		isError,
		timestamp,
	} as LhMessage;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("AH-1 Gate 1 — Symmetrical Sibling-Aware `curriculum-delta` (Practice -> Open Lesson, 0 Self-Deltas)", () => {
	it("delivers sibling Practice solve + demonstrated objective to an open Lesson and emits 0 bytes on idle Lesson turns", async () => {
		useIsolatedDataDir("lh-ah1-delta-");

		const providerId = "ah1-delta-faux";
		const faux = createFauxCore({});
		const entry = { ...faux.getModel(), provider: providerId, id: "ah1-model", contextWindow: 128_000 };
		const capturedWireMessages: Message[][] = [];
		const stream: StreamFunction = (m, c, options) => {
			capturedWireMessages.push(structuredClone(c.messages));
			return faux.streamSimple(m, c, options);
		};
		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [entry],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const origReadSettings = stores.settingsStore.readSettings;
		try {
			stores.settingsStore.readSettings = () => ({
				version: 1,
				general: { autoTitle: false },
				graph: { enabled: false },
				models: { strong: { model: { provider: providerId, id: "ah1-model" } } },
			});

			const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Epstein puzzles" });
			const currId = created.curriculum.id;
			const drafted = proposeDraftStructure(currId, {
				title: "Mechanics",
				goal: "Master Epstein puzzles",
				milestones: [{ id: "m4", title: "Newton's Laws" }],
				units: [
					{
						slug: "inertia-systems",
						title: "Inertia, Systems, and Action-Reaction",
						milestoneId: "m4",
						objectives: [
							"Explain equal free-fall acceleration via weight-inertia cancellation",
							"Draw a system boundary showing internal action-reaction pairs cancel on Magnet Car",
						],
						problems: [
							{
								label: "Epstein: Falling Rocks",
								title: "Falling Rocks — why a boulder and pebble fall together",
								statement: "Why does a heavy boulder fall with the same acceleration as a pebble?",
								usageHint: "lesson",
								objectiveIndices: [1],
							},
							{
								label: "Epstein: Magnet Car",
								title: "Magnet Car — will a magnet hung in front of an iron car make it go?",
								statement: "A strong magnet is mounted on a rod attached to an iron car. Will it go?",
								usageHint: "lesson",
								objectiveIndices: [2],
							},
						],
					},
				],
			});
			assert.equal(drafted.ok, true);
			const activated = activateDraftCurriculum(currId);
			const unit = activated.units[0]!;
			const obj2 = unit.objectives[1]!;
			const magnetCar = activated.problemsByUnit![unit.id]!.find((p) => p.label.includes("Magnet Car"))!;

			// Open Lesson sitting and complete Turn 1 (idle).
			const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
			const lessonChatId = lesson.chat.id;
			faux.setResponses([fauxAssistantMessage([fauxText("Welcome to Inertia and Systems.")])]);
			const r1 = await handleChatInput(lessonChatId, { type: "text", text: "Let's begin." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r1.status, 200);
			await waitTurn(lessonChatId);

			// Idle Turn 2 -> 0 delta bytes and byte-identical KV prefix!
			faux.setResponses([fauxAssistantMessage([fauxText("Good framing.")])]);
			const r2 = await handleChatInput(lessonChatId, { type: "text", text: "Sounds good." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r2.status, 200);
			await waitTurn(lessonChatId);
			assert.equal(
				chatStore.getChat(lessonChatId)!.messages.filter((m) => m.role === "custom" && m.customType === "curriculum-delta")
					.length,
				0,
			);
			assert.deepEqual(capturedWireMessages[1]!.slice(0, capturedWireMessages[0]!.length), capturedWireMessages[0]!);

			// Now interleaved sibling Practice cleanly solves Magnet Car (`obj_2`)!
			const practice = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "practice" });
			const practiceChatId = practice.chat.id;
			const now = Date.now();
			chatStore.saveMessages(practiceChatId, [
				...practice.chat.messages,
				newUserMessage("Give me Magnet Car"),
				makeAssistant(
					"p_pose",
					[
						{
							type: "toolCall",
							id: "tc_prob_mc",
							name: "problem",
							arguments: {
								title: "Epstein: Magnet Car",
								statement: "Will the magnet mounted on the iron car make it move?",
								curriculumProblemId: magnetCar.id,
								objectiveIds: [obj2.id],
							},
						},
					],
					now,
				),
				makeToolResult("tr_prob_mc", "tc_prob_mc", "problem", { ok: true }, now + 1),
				makeAssistant(
					"p_conc",
					[
						{
							type: "toolCall",
							id: "tc_conc_mc",
							name: "conclude",
							arguments: {
								outcome: "solved",
								rung: "R0",
								retest: false,
								objectiveIds: [obj2.id],
								verdict: "Cleanly drew car+magnet system boundary and showed internal cancellation.",
							},
						},
					],
					now + 2,
				),
				makeToolResult("tr_conc_mc", "tc_conc_mc", "conclude", { ok: true }, now + 3),
			]);
			syncCurriculumFromTurnEvent({
				chatId: practiceChatId,
				kind: "practice",
				record: chatStore.getChat(practiceChatId)!,
				stamped: [],
				isAborted: false,
			});

			// Next turn in open Lesson MUST receive a `[Curriculum update]` delta naming Practice, Magnet Car, and obj_2!
			faux.setResponses([fauxAssistantMessage([fauxText("Yes! I see your clean Magnet Car solve in Practice.")])]);
			const r3 = await handleChatInput(
				lessonChatId,
				{ type: "text", text: "I solved Magnet Car in Practice — can you see it?" },
				(opts) => createTeacherAgent(undefined, opts),
			);
			assert.equal(r3.status, 200);
			await waitTurn(lessonChatId);

			const lessonMsgsAfterT3 = chatStore.getChat(lessonChatId)!.messages;
			const deltasAfterT3 = lessonMsgsAfterT3.filter(
				(m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-delta",
			);
			assert.equal(deltasAfterT3.length, 1);
			const deltaText = deltasAfterT3[0]!.content;
			assert.match(deltaText, /Sibling Practice/);
			assert.match(deltaText, new RegExp(`\\[chat:${practiceChatId}\\]`));
			assert.match(deltaText, new RegExp(magnetCar.id));
			assert.match(deltaText, /Magnet Car/);
			assert.match(deltaText, new RegExp(obj2.id));
			assert.match(deltaText, /Solved in sibling Practice:/);

			// Subsequent idle Lesson turn MUST emit 0 new delta bytes (100% KV-cache stability, 0 self-deltas)!
			faux.setResponses([fauxAssistantMessage([fauxText("Onward to Horse and Buggy.")])]);
			const r4 = await handleChatInput(lessonChatId, { type: "text", text: "Great, next puzzle." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r4.status, 200);
			await waitTurn(lessonChatId);
			assert.equal(
				chatStore.getChat(lessonChatId)!.messages.filter((m) => m.role === "custom" && m.customType === "curriculum-delta")
					.length,
				1,
				"Idle Lesson turn after consuming sibling Practice delta must emit 0 new delta bytes",
			);

			// Regression (Bug #3): a foreground text turn sent while a quiz card is still open/unanswered
			// MUST still receive `[Curriculum update]` AND produce valid wire order in `toLlmMessages()`.
			chatStore.saveTree(lessonChatId, {
				version: 1,
				nodes: [{ id: "internal-forces", title: "Internal Forces" }],
				edges: [],
			});
			faux.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall(
							"quiz",
							{
								type: "check",
								nodeId: "internal-forces",
								question: "Do internal action-reaction forces accelerate the center of mass?",
								options: [
									{ label: "No, they cancel", value: "no" },
									{ label: "Yes, always", value: "yes" },
								],
								explanation: "Newton's third law cancels internal pairs inside the system.",
								correctAnswer: "no",
							},
							{ id: "tc_open_quiz_delta" },
						),
					],
					{ stopReason: "toolUse" },
				),
			]);
			const r5 = await handleChatInput(lessonChatId, { type: "text", text: "Pose a quick check." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r5.status, 200);
			await waitTurn(lessonChatId);

			// Mutate curriculum learnerNotes while the quiz card remains open/unanswered.
			curriculumStore.updateUnitProgress(currId, unit.id, {
				learnerNotes: "Solved Magnet Car cold in Practice while Lesson quiz stayed open.",
			});

			faux.setResponses([fauxAssistantMessage([fauxText("Got your update even with the quiz card open!")])]);
			const r6 = await handleChatInput(
				lessonChatId,
				{ type: "text", text: "Quick update before I answer that quiz — can you see my notes?" },
				(opts) => createTeacherAgent(undefined, opts),
			);
			assert.equal(r6.status, 200);
			await waitTurn(lessonChatId);

			const afterOpenQuizMsgs = chatStore.getChat(lessonChatId)!.messages;
			const openQuizDeltas = afterOpenQuizMsgs.filter(
				(m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-delta",
			);
			assert.equal(openQuizDeltas.length, 2, "Foreground text over an open quiz must still deliver [Curriculum update]");
			assert.match(openQuizDeltas[1]!.content, /Solved Magnet Car cold in Practice/);

			const { toLlmMessages, INTERRUPTED_TEXT } = await import("../src/core/native-messages.ts");
			const wire = toLlmMessages(afterOpenQuizMsgs);
			const quizAssistIdx = wire.findIndex(
				(m) => m.role === "assistant" && Array.isArray(m.content) && m.content.some((b) => b.type === "toolCall" && b.id === "tc_open_quiz_delta"),
			);
			assert.ok(quizAssistIdx >= 0);
			const nextWire = wire[quizAssistIdx + 1];
			assert.equal(nextWire?.role, "toolResult", "Synthetic interrupted toolResult must immediately follow unanswered quiz toolCall");
			assert.equal((nextWire as { content?: Array<{ text?: string }> }).content?.[0]?.text, INTERRUPTED_TEXT);
			const deltaWire = wire[quizAssistIdx + 2];
			assert.equal(deltaWire?.role, "user", "curriculum-delta must land cleanly after the synthetic interrupted toolResult");
		} finally {
			stores.settingsStore.readSettings = origReadSettings;
			piModels().deleteProvider(providerId);
		}
	});
});

describe("AH-1 Gate 2 — `detectLessonWorkedProblemIds`, Explicit `quiz`/`explain` `curriculumProblemId`, Handover & Symmetric `used_in_lesson`", () => {
	it("ignores plan_init overview text, matches stripped core stems & explicit quiz tags, populates unworked lesson puzzles in freshProblemRefs, and resets used_in_lesson on Lesson deletion", async () => {
		useIsolatedDataDir("lh-ah1-used-in-lesson-");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Epstein puzzles" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Epstein puzzles",
			units: [
				{
					slug: "inertia-systems",
					title: "Inertia, Systems, and Action-Reaction",
					objectives: ["Falling rocks", "Magnet car", "Horse and buggy", "Getting a move on"],
					problems: [
						{
							label: "Epstein: Falling Rocks",
							title: "Falling Rocks — why a boulder and pebble fall together",
							statement: "Why do a heavy boulder and pebble fall together?",
							usageHint: "lesson",
							objectiveIndices: [1],
						},
						{
							label: "Epstein: Magnet Car",
							title: "Magnet Car — will a magnet hung in front of an iron car make it go?",
							statement: "Will a magnet on an iron car propel it?",
							usageHint: "lesson",
							objectiveIndices: [2],
						},
						{
							label: "Epstein: Horse and Buggy",
							title: "Horse and Buggy — classic Newton's third law paradox",
							statement: "If forces are equal and opposite, how can the horse pull the buggy?",
							usageHint: "lesson",
							objectiveIndices: [3],
						},
						{
							label: "Epstein: Getting a Move On",
							title: "Getting a Move On — four scaling questions",
							statement: "How does speed gain scale with force, time, mass, and gravity?",
							usageHint: "practice",
							objectiveIndices: [4],
						},
					],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const problems = activated.problemsByUnit![unit.id]!;
		const fallingRocks = problems.find((p) => p.label.includes("Falling Rocks"))!;
		const magnetCar = problems.find((p) => p.label.includes("Magnet Car"))!;
		const horseBuggy = problems.find((p) => p.label.includes("Horse and Buggy"))!;
		const moveOn = problems.find((p) => p.label.includes("Getting a Move On"))!;

		const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "free-fall", title: "Free Fall", objectiveIds: [unit.objectives[0]!.id] },
				{ id: "magnet-car", title: "Magnet Car", objectiveIds: [unit.objectives[1]!.id] },
			],
			edges: [{ from: "free-fall", to: "magnet-car" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);

		// Verify `teachQuizToolFor` and `teachExplainToolFor` validate `curriculumProblemId` cleanly
		// and that display schemas strip `curriculumProblemId`.
		let mutatedOnPose = false;
		const validator = (pid: string) =>
			pid === magnetCar.id
				? { ok: true as const }
				: { ok: false as const, error: `Unknown curriculumProblemId "${pid}"` };
		const planCtxWithBoth = {
			chatId: lesson.chat.id,
			chatStore,
			validateUnitProblemId: validator,
			markProblemUsedInLesson: () => {
				mutatedOnPose = true;
				return { ok: true as const };
			},
		};
		const quizTool = teachQuizToolFor(planCtxWithBoth);
		const explainTool = teachExplainToolFor({
			chatId: lesson.chat.id,
			chatStore,
			validateUnitProblemId: validator,
		});

		const badQuizRes = await quizTool.execute(
			"tc_bad_q",
			{
				type: "check",
				nodeId: "magnet-car",
				question: "Does the car go?",
				options: [
					{ label: "No", value: "no" },
					{ label: "Yes", value: "yes" },
				],
				explanation: "Internal forces cancel.",
				correctAnswer: "no",
				curriculumProblemId: "uprob_nonexistent",
			},
			new AbortController().signal,
		);
		assert.equal((badQuizRes as { isError?: boolean }).isError, true, "Unknown curriculumProblemId must be rejected on quiz");

		const okQuizRes = await quizTool.execute(
			"tc_ok_q",
			{
				type: "check",
				nodeId: "magnet-car",
				question: "Does the car go?",
				options: [
					{ label: "No", value: "no" },
					{ label: "Yes", value: "yes" },
				],
				explanation: "Internal forces cancel.",
				correctAnswer: "no",
				curriculumProblemId: magnetCar.id,
			},
			new AbortController().signal,
		);
		assert.notEqual((okQuizRes as { isError?: boolean }).isError, true);
		assert.equal(mutatedOnPose, false, "Posing a quiz must validate without mutating used_in_lesson before settlement");

		// Even if a caller passes `markProblemUsedInLesson` without `validateUnitProblemId`, posing a quiz must NEVER mutate used_in_lesson!
		const planCtxMutatorOnly = {
			chatId: lesson.chat.id,
			chatStore,
			markProblemUsedInLesson: () => {
				mutatedOnPose = true;
				return { ok: true as const };
			},
		};
		const quizWithoutValidator = teachQuizToolFor(planCtxMutatorOnly);
		const noValRes = await quizWithoutValidator.execute(
			"tc_ok_q_noval",
			{
				type: "check",
				nodeId: "magnet-car",
				question: "Does the car go?",
				options: [
					{ label: "No", value: "no" },
					{ label: "Yes", value: "yes" },
				],
				explanation: "Internal forces cancel.",
				correctAnswer: "no",
				curriculumProblemId: magnetCar.id,
			},
			new AbortController().signal,
		);
		assert.notEqual((noValRes as { isError?: boolean }).isError, true);
		assert.equal(mutatedOnPose, false);

		const badExplainRes = await explainTool.execute(
			"tc_bad_e",
			{
				type: "check",
				nodeId: "magnet-car",
				question: "Explain why the car stays put.",
				correctAnswer: "Magnet and iron car exert equal and opposite internal forces.",
				curriculumProblemId: "uprob_bogus",
			},
			new AbortController().signal,
		);
		assert.equal((badExplainRes as { isError?: boolean }).isError, true, "Unknown curriculumProblemId must be rejected on explain");

		const cleanedQuizDisplay = Value.Clean(quizDisplayInputSchema, {
			type: "check",
			nodeId: "magnet-car",
			curriculumProblemId: magnetCar.id,
			question: "Does it go?",
			options: [
				{ label: "No", value: "no" },
				{ label: "Yes", value: "yes" },
			],
			explanation: "Internal.",
			correctAnswer: "no",
		}) as Record<string, unknown>;
		assert.equal("curriculumProblemId" in cleanedQuizDisplay, false, "quizDisplayInputSchema must strip curriculumProblemId");

		const cleanedExplainDisplay = Value.Clean(explainDisplayInputSchema, {
			type: "check",
			nodeId: "magnet-car",
			curriculumProblemId: magnetCar.id,
			question: "Explain why.",
			correctAnswer: "Internal cancellation.",
		}) as Record<string, unknown>;
		assert.equal("curriculumProblemId" in cleanedExplainDisplay, false, "explainDisplayInputSchema must strip curriculumProblemId");

		// 1. Transcript with ONLY plan_init overview mentioning ALL 4 puzzles -> 0 false positives!
		const planOnlyMsgs: LhMessage[] = [
			...lesson.chat.messages,
			makeAssistant("a_plan_call", [
				{
					type: "text",
					text: "Overview: Falling Rocks builds free-fall, Magnet Car turns to systems, Horse and Buggy uses third law, Getting a Move On compresses scaling.",
				},
				{ type: "toolCall", id: "tc_plan", name: "plan_init", arguments: { mermaid: "graph TD\n free-fall --> magnet-car" } },
			]),
			makeToolResult("tr_plan", "tc_plan", "plan_init", { ok: true }),
			makeAssistant("a_plan_present", [
				{
					type: "text",
					text: "The plan is on the board. Otherwise the first puzzle — Falling Rocks — is next, followed by Magnet Car and Horse and Buggy.",
				},
			]),
		];
		const workedBeforeTeach = detectLessonWorkedProblemIds(
			[{ chatId: lesson.chat.id, tree, messages: planOnlyMsgs }],
			problems,
		);
		assert.equal(
			workedBeforeTeach.size,
			0,
			"plan_init call and plan presentation turn must NEVER false-positive problems as worked",
		);

		// 2. Post-plan teaching beat: prose mentions "**Puzzle 1 — Falling Rocks** (Epstein, p. 45)" AND
		//    a separate settled quiz carries explicit `curriculumProblemId: magnetCar.id` (without naming Magnet Car in prose!).
		const taughtMsgs: LhMessage[] = [
			...planOnlyMsgs,
			newUserMessage("Plan looks great, let's move ahead!"),
			makeAssistant("a_teach_1", [
				{ type: "text", text: "**Puzzle 1 — Falling Rocks** (Epstein, p. 45)\nWhy does a heavy boulder not outrun a pebble?" },
				{
					type: "toolCall",
					id: "tc_q_fr",
					name: "quiz",
					arguments: { type: "check", nodeId: "free-fall", question: "What resists the larger weight?" },
				},
			]),
			makeToolResult("tr_q_fr", "tc_q_fr", "quiz", { correct: true, dismissed: false, dontKnow: false }),
			makeAssistant("a_teach_2", [
				{
					type: "toolCall",
					id: "tc_q_mc",
					name: "quiz",
					arguments: {
						type: "check",
						nodeId: "magnet-car",
						curriculumProblemId: magnetCar.id,
						question: "Will the vehicle accelerate?",
					},
				},
			]),
			makeToolResult("tr_q_mc", "tc_q_mc", "quiz", { correct: true, dismissed: false, dontKnow: false }),
		];
		chatStore.saveMessages(lesson.chat.id, taughtMsgs);

		const workedAfterTeach = detectLessonWorkedProblemIds(
			[{ chatId: lesson.chat.id, tree, messages: taughtMsgs }],
			problems,
		);
		assert.equal(workedAfterTeach.has(fallingRocks.id), true, "Must match '**Puzzle 1 — Falling Rocks**' against 'Epstein: Falling Rocks'");
		assert.equal(workedAfterTeach.has(magnetCar.id), true, "Must honor explicit quiz(curriculumProblemId)");
		assert.equal(workedAfterTeach.has(horseBuggy.id), false, "Must NOT false-positive unworked Horse and Buggy");
		assert.equal(workedAfterTeach.has(moveOn.id), false, "Must NOT false-positive unworked Getting a Move On");

		// 3. Handover `freshProblemRefs` includes BOTH `practice` ("Getting a Move On") AND unworked `lesson` ("Horse and Buggy"),
		//    sorted with non-lesson first!
		const handover = extractUnitLessonHandover({
			unit,
			lessonChats: [{ chatId: lesson.chat.id, tree, messages: taughtMsgs, updatedAt: new Date().toISOString() }],
			unitProblems: problems,
		});
		assert.equal(handover.workedProblemLabels.length, 2);
		assert.deepEqual(
			handover.freshProblemRefs.map((p) => p.id),
			[moveOn.id, horseBuggy.id],
			"freshProblemRefs must place practice/either problems first, followed by unworked usageHint==='lesson' problems",
		);
		const handoverText = formatLessonHandoverForContext(handover);
		assert.match(handoverText, /unworked lesson puzzle/);

		// 4. Live sync writes `used_in_lesson = 1` symmetrically; deleting Lesson resets `used_in_lesson = 0`!
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(getCurriculumProblem(fallingRocks.id)!.usedInLesson, true);
		assert.equal(getCurriculumProblem(magnetCar.id)!.usedInLesson, true);
		assert.equal(getCurriculumProblem(horseBuggy.id)!.usedInLesson, false);

		// Regression (Bug #4): a mid-lesson `plan_init` rewrite MUST NOT wipe `used_in_lesson` for problems worked earlier!
		const rewrittenMsgs: LhMessage[] = [
			...taughtMsgs,
			makeAssistant("a_plan_rewrite", [
				{
					type: "toolCall",
					id: "tc_plan_rewrite",
					name: "plan_init",
					arguments: { mermaid: "graph TD\n free-fall --> magnet-car --> horse-buggy" },
				},
			]),
			makeToolResult("tr_plan_rewrite", "tc_plan_rewrite", "plan_init", { ok: true }),
			makeAssistant("a_post_rewrite", [{ type: "text", text: "Updated our map to add Horse and Buggy next." }]),
		];
		chatStore.saveMessages(lesson.chat.id, rewrittenMsgs);
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(
			getCurriculumProblem(fallingRocks.id)!.usedInLesson,
			true,
			"Mid-lesson plan_init rewrite must preserve Pass-2 used_in_lesson for problems worked before the rewrite",
		);
		assert.equal(
			getCurriculumProblem(magnetCar.id)!.usedInLesson,
			true,
			"Mid-lesson plan_init rewrite must preserve Pass-1 used_in_lesson",
		);

		chatStore.deleteChat(lesson.chat.id);
		reconcileUnitAfterSessionDeleted(currId, unit.id);
		assert.equal(getCurriculumProblem(fallingRocks.id)!.usedInLesson, false, "Deleting Lesson must reset used_in_lesson to 0");
		assert.equal(getCurriculumProblem(magnetCar.id)!.usedInLesson, false, "Deleting Lesson must reset used_in_lesson to 0");
	});
});

describe("AH-1 Gate 3 — Draft-Time `objectiveIndices` Binding & `problem(curriculumProblemId)` Auto-Inheritance", () => {
	it("resolves 1-based objectiveIndices in draft & patch, rejects out-of-range indices, and unblocks Practice problem objective auto-inheritance", async () => {
		useIsolatedDataDir("lh-ah1-obj-indices-");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian mechanics" });
		const currId = created.curriculum.id;

		// Out-of-range objectiveIndex is rejected cleanly.
		const badDraft = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master Newtonian mechanics",
			units: [
				{
					slug: "dynamics",
					title: "Dynamics",
					objectives: ["Objective A", "Objective B"],
					problems: [
						{
							label: "Morin 1",
							title: "Bad Index",
							statement: "Test statement",
							objectiveIndices: [3],
						},
					],
				},
			],
		});
		assert.equal(badDraft.ok, false);
		assert.match(badDraft.errors.join(" "), /out of range/i);

		// Valid 1-based objectiveIndices bind 100% of banked problems to minted objective IDs.
		const okDraft = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master Newtonian mechanics",
			units: [
				{
					slug: "dynamics",
					title: "Dynamics",
					objectives: ["Apply F = ma to coupled blocks", "Draw system boundaries for internal forces"],
					problems: [
						{
							label: "Morin 3.1",
							title: "Coupled Atwood",
							statement: "Two blocks connected over a pulley.",
							objectiveIndices: [1, 2],
						},
					],
				},
			],
		});
		assert.equal(okDraft.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const banked = activated.problemsByUnit![unit.id]![0]!;
		assert.deepEqual(banked.objectiveIds, [unit.objectives[0]!.id, unit.objectives[1]!.id]);

		// Also works in `curriculum_patch` (`add_unit` with `objectiveIndices`).
		const staged = stageCurriculumPatch(currId, {
			expectedRevision: activated.curriculum.currentRevision,
			summary: "Add energy step with objective-bound banked problem",
			operations: [
				{
					op: "add_unit",
					slug: "energy",
					title: "Work and Energy",
					objectives: ["Apply work-energy theorem", "Identify conservative forces"],
					problems: [
						{
							label: "Morin 5.1",
							title: "Loop the Loop",
							statement: "Find minimum height to complete a vertical loop.",
							objectiveIndices: [2],
						},
					],
				},
			],
		});
		assert.equal(staged.ok, true);
		const patched = resolvePendingCurriculumPatch(currId, "apply");
		const energyUnit = patched.units.find((u) => u.slug === "energy")!;
		const energyProb = patched.problemsByUnit![energyUnit.id]![0]!;
		assert.deepEqual(energyProb.objectiveIds, [energyUnit.objectives[1]!.id]);

		// Practice `problem({ curriculumProblemId })` now auto-inherits objectiveIds without needing explicit objectiveIds!
		const practice = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "practice" });
		const tools = practiceTools({
			chatId: practice.chat.id,
			chatStore,
			graphNodes: () => [],
			unitObjectives: () => unit.objectives,
			resolveBankedProblem: (pid: string) => {
				const p = getCurriculumProblem(pid);
				return p ? { id: p.id, objectiveIds: p.objectiveIds } : null;
			},
		});
		const rawPoseArgs = {
			title: "Coupled Atwood",
			statement: "Two blocks connected over a pulley.",
			mode: "composition" as const,
			modelSolution: "Write F=ma for each block and eliminate tension.",
			curriculumProblemId: banked.id,
		};
		const preparedPose = tools.problem!.prepareArguments!(rawPoseArgs) as Record<string, unknown>;
		assert.deepEqual(
			preparedPose.objectiveIds,
			[unit.objectives[0]!.id, unit.objectives[1]!.id],
			"problem.prepareArguments must auto-inherit objectiveIds from banked curriculumProblemId",
		);
		const poseRes = await tools.problem!.execute(
			"tc_pose_auto",
			rawPoseArgs,
			new AbortController().signal,
		);
		assert.notEqual(
			(poseRes as { isError?: boolean }).isError,
			true,
			"problem.execute must admit banked curriculumProblemId without explicit objectiveIds",
		);
	});
});

describe("AH-1 Gate 4 — Spoiler-Free FTS5 Problem/Quiz Indexing & Sibling-First `session_evidence`", () => {
	it("indexes posed problem title/statement and quiz question without leaking modelSolution/correctAnswer/explanation, and ranks sibling Practice above caller Side Notes", async () => {
		useIsolatedDataDir("lh-ah1-fts-evidence-");

		// 1. Spoiler-safety unit check on `extractPlainText()`.
		const posedProblemMsg = makeAssistant("a_prob_spoiler", [
			{
				type: "toolCall",
				id: "tc_p1",
				name: "problem",
				arguments: {
					title: "Epstein Magnet Car Challenge",
					statement: "An iron bumper sits on a frictionless car facing an onboard magnet.",
					modelSolution: "SECRET_MODEL_SOLUTION_TOKEN_9911: internal forces cancel identically.",
				},
			},
		]);
		const probPlain = extractPlainText(posedProblemMsg);
		assert.ok(probPlain.includes("Epstein Magnet Car Challenge"));
		assert.ok(probPlain.includes("iron bumper sits on a frictionless car"));
		assert.equal(probPlain.includes("SECRET_MODEL_SOLUTION_TOKEN_9911"), false, "extractPlainText MUST NEVER emit modelSolution");

		const posedCodingMsg = makeAssistant("a_code_spoiler", [
			{
				type: "toolCall",
				id: "tc_cp1",
				name: "coding_problem",
				arguments: {
					title: "Two Sum Linear Pass",
					statement: "Return indices of the two numbers adding to target.",
					modelSolution: "SECRET_CODE_SOLUTION_XYZ",
					hiddenTests: "SECRET_HIDDEN_TEST_ASSERT_42",
				},
			},
		]);
		const codePlain = extractPlainText(posedCodingMsg);
		assert.ok(codePlain.includes("Two Sum Linear Pass"));
		assert.ok(codePlain.includes("Return indices"));
		assert.equal(codePlain.includes("SECRET_CODE_SOLUTION_XYZ"), false);
		assert.equal(codePlain.includes("SECRET_HIDDEN_TEST_ASSERT_42"), false);

		const posedQuizMsg = makeAssistant("a_quiz_spoiler", [
			{
				type: "toolCall",
				id: "tc_q1",
				name: "quiz",
				arguments: {
					type: "check",
					nodeId: "magnet-car",
					question: "Which force boundary explains why the magnetic cart stays stationary?",
					correctAnswer: "SECRET_CORRECT_ANSWER_KEY_777",
					explanation: "SECRET_EXPLANATION_SPOILER_888",
				},
			},
		]);
		const quizPlain = extractPlainText(posedQuizMsg);
		assert.ok(quizPlain.includes("Which force boundary explains why the magnetic cart stays stationary?"));
		assert.equal(quizPlain.includes("SECRET_CORRECT_ANSWER_KEY_777"), false, "extractPlainText MUST NEVER emit correctAnswer");
		assert.equal(quizPlain.includes("SECRET_EXPLANATION_SPOILER_888"), false, "extractPlainText MUST NEVER emit explanation");

		// 2. Sibling-first `session_evidence` ranking in SQLite FTS5!
		const created = createDraftCurriculum({ title: "Mechanics", goal: "Epstein puzzles" });
		const currId = created.curriculum.id;
		proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Epstein puzzles",
			units: [{ slug: "inertia", title: "Inertia", objectives: ["Magnet car"] }],
		});
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;

		// Lesson chat has 4 noisy Side-Note messages mentioning "magnet car iron bumper".
		const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
		chatStore.saveMessages(lesson.chat.id, [
			...lesson.chat.messages,
			newUserMessage("Let's study inertia"),
			makeAssistant("l_a1", [{ type: "text", text: "Let's look at the map first." }]),
		]);
		chatStore.updateSideChats(lesson.chat.id, () => [
			{
				id: "side_noisy_1",
				open: false,
				createdAt: new Date().toISOString(),
				anchor: { messageId: "l_a1", partId: "l_a1-t0", blockIndex: 0, blockText: "Let's look at the map first." },
				messages: [
					{ id: "sn1", role: "user", text: "Why is magnet car iron bumper still ahead on the plan?", at: new Date().toISOString() },
					{ id: "sn2", role: "assistant", text: "The magnet car iron bumper node is still ahead.", at: new Date().toISOString() },
					{ id: "sn3", role: "user", text: "What about magnet car iron bumper in the textbook?", at: new Date().toISOString() },
					{ id: "sn4", role: "assistant", text: "Magnet car iron bumper comes after Falling Rocks.", at: new Date().toISOString() },
				],
			},
		]);

		// Sibling Practice posed the Magnet Car problem via `problem` toolCall (with zero surrounding prose!) + concluded it.
		const practice = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "practice" });
		chatStore.saveMessages(practice.chat.id, [
			...practice.chat.messages,
			newUserMessage("Ready for practice"),
			makeAssistant("p_pose_fts", [
				{
					type: "toolCall",
					id: "tc_fts_p",
					name: "problem",
					arguments: {
						title: "Epstein Magnet Car",
						statement: "An iron bumper faces a magnet bolted to the same car.",
						modelSolution: "NEVER_INDEX_THIS_SOLUTION",
					},
				},
			]),
			makeAssistant("p_conc_fts", [
				{
					type: "toolCall",
					id: "tc_fts_c",
					name: "conclude",
					arguments: {
						outcome: "solved",
						verdict: "Solved magnet car iron bumper via internal force cancellation.",
					},
				},
			]),
		]);

		const seTool = createSessionEvidenceTool(createSessionEvidenceContext(currId, lesson.chat.id));
		const res = await seTool.execute(
			"tc_se_sib",
			{ action: "search", query: "magnet car iron bumper", limit: 5 },
			new AbortController().signal,
		);
		const hits = (res.details as { hits: Array<{ chatId: string; role: string; snippet: string }> }).hits;
		assert.ok(hits.length >= 2, "Must return sibling Practice hits");
		assert.equal(hits[0]!.chatId, practice.chat.id, "Rank #1 hit must come from sibling Practice, NOT caller's own Side Notes");
		assert.equal(hits[0]!.role, "session");
		const callerSideHits = hits.filter((h) => h.chatId === lesson.chat.id && h.role === "side_note");
		assert.ok(callerSideHits.length <= 1, "Caller's own Side Notes must be capped at <= 1 when sibling primary hits exist");
	});
});

describe("AH-1 Gate 5 — Objective-Scoped Practice Sky Attribution (`segment` before `unit_fallback`)", () => {
	it("narrows untargeted Practice concludes to objective-matched Lesson stars (`segment`) with zero fan-out onto other objectives' stars", () => {
		useIsolatedDataDir("lh-ah1-sky-narrow-");

		const nowIso = new Date().toISOString();
		graphStore.appendNode({
			id: "n_drag_star",
			name: "Quadratic Air Drag",
			statement: "Drag scales with cross-sectional area and v^2.",
			aliases: [],
			createdAt: nowIso,
			provenance: [],
		});
		graphStore.appendNode({
			id: "n_boundary_star",
			name: "System Boundary Internal Cancellation",
			statement: "Internal action-reaction pairs cancel inside a closed system boundary.",
			aliases: [],
			createdAt: nowIso,
			provenance: [],
		});

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Newton's Laws" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Newton's Laws",
			units: [
				{
					slug: "inertia",
					title: "Inertia and Systems",
					objectives: [
						"Explain free-fall and air drag",
						"Draw system boundary showing internal forces cancel",
						"Scale delta-v with force, mass, and time",
					],
					skyNodeIds: ["n_drag_star", "n_boundary_star"],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const [obj1, obj2, obj3] = unit.objectives;

		// Seed Lesson checks linking n_drag_star -> obj1 and n_boundary_star -> obj2.
		const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
		recordSkyEvidenceBatch([
			{
				nodeId: "n_drag_star",
				chatId: lesson.chat.id,
				toolCallId: "tc_l1",
				sourceKind: "lesson_check",
				attributionKind: "segment",
				outcome: "solved",
				objectiveId: obj1!.id,
				curriculumId: currId,
				unitId: unit.id,
				createdAt: nowIso,
			},
			{
				nodeId: "n_boundary_star",
				chatId: lesson.chat.id,
				toolCallId: "tc_l2",
				sourceKind: "lesson_check",
				attributionKind: "segment",
				outcome: "solved",
				objectiveId: obj2!.id,
				curriculumId: currId,
				unitId: unit.id,
				createdAt: nowIso,
			},
		]);

		assert.deepEqual(listUnitSkyNodesForObjectives(unit.id, [obj2!.id]), ["n_boundary_star"]);

		// Practice concludes `obj2` WITHOUT explicit `target` Sky node IDs, and `obj3` (no Lesson stars yet).
		const practice = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "practice" });
		const practiceContext = buildUnitContextText(activated, unit, "practice");
		assert.match(
			practiceContext,
			/id: n_drag_star; cite: \[sky:n_drag_star\]/,
			"Practice unit context must surface bare Sky IDs alongside [sky:<id>] citations (R-05)",
		);

		const nowMs = Date.now();
		chatStore.saveMessages(practice.chat.id, [
			...practice.chat.messages,
			makeAssistant(
				"p_c_obj2",
				[
					{
						type: "toolCall",
						id: "tc_p_obj2",
						name: "conclude",
						arguments: {
							outcome: "solved",
							rung: "R0",
							objectiveIds: [obj2!.id],
							verdict: "Clean boundary analysis.",
						},
					},
				],
				nowMs,
			),
			makeToolResult("tr_p_obj2", "tc_p_obj2", "conclude", { ok: true }, nowMs + 1),
			makeAssistant(
				"p_c_obj3",
				[
					{
						type: "toolCall",
						id: "tc_p_obj3",
						name: "conclude",
						arguments: {
							outcome: "solved",
							rung: "R0",
							objectiveIds: [obj3!.id],
							verdict: "Clean scaling.",
						},
					},
				],
				nowMs + 2,
			),
			makeToolResult("tr_p_obj3", "tc_p_obj3", "conclude", { ok: true }, nowMs + 3),
		]);

		reconcileSkyEvidenceForChat(practice.chat.id);

		const obj2Rows = withDb((db) =>
			db
				.prepare(
					`SELECT node_id, attribution_kind FROM sky_node_evidence
					 WHERE chat_id = ? AND tool_call_id = 'tc_p_obj2' ORDER BY node_id`,
				)
				.all(practice.chat.id),
		) as Array<{ node_id: string; attribution_kind: string }>;
		assert.deepEqual(
			obj2Rows.map((r) => ({ node_id: r.node_id, attribution_kind: r.attribution_kind })),
			[{ node_id: "n_boundary_star", attribution_kind: "segment" }],
			"Untargeted Practice conclude on obj_2 must attribute ONLY to obj_2's Lesson star with attribution_kind='segment' (zero fan-out onto obj_1's drag star)",
		);

		// Objective with no Lesson-linked stars falls back cleanly to unit.skyNodeIds (`unit_fallback`).
		const obj3Rows = withDb((db) =>
			db
				.prepare(
					`SELECT node_id, attribution_kind FROM sky_node_evidence
					 WHERE chat_id = ? AND tool_call_id = 'tc_p_obj3' ORDER BY node_id`,
				)
				.all(practice.chat.id),
		) as Array<{ node_id: string; attribution_kind: string }>;
		assert.deepEqual(
			obj3Rows.map((r) => ({ node_id: r.node_id, attribution_kind: r.attribution_kind })),
			[
				{ node_id: "n_boundary_star", attribution_kind: "unit_fallback" },
				{ node_id: "n_drag_star", attribution_kind: "unit_fallback" },
			],
		);
	});
});
