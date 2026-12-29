import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import {
	CONCLUDE_ACK_TEXT,
	PRACTICE_CONCLUDE_TOOL,
	newUserMessage,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	dismissCurriculumUnitRevisit,
	proposeDraftStructure,
	resetCurriculumUnitProgress,
	startUnitSession,
} from "../src/server/curricula.ts";
import {
	reconcileCurriculumCompletion,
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

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	timestamp: number,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: CONCLUDE_ACK_TEXT }],
		details: { ok: true },
		isError: false,
		timestamp,
	} as ToolResultMessage & { id: string };
}

describe("Curriculum sync — Cepeda fold idempotency, snooze preservation, plan exploration & completion lifecycle", () => {
	it("folds Cepeda revisit stage deterministically across 5x re-syncs without inflating, and preserves manual snooze", () => {
		useIsolatedDataDir("lh-cur-sync-");
		const created = createDraftCurriculum({ title: "Number Theory", goal: "Modular arithmetic" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Number Theory",
			goal: "Modular arithmetic",
			units: [
				{
					slug: "divisibility",
					title: "Divisibility",
					objectives: ["Prove Euclidean division"],
				},
				{
					slug: "congruences",
					title: "Congruences",
					prereqSlugs: ["divisibility"],
					objectives: ["Solve linear congruences"],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const u1 = act.units[0]!;
		const u2 = act.units[1]!;

		const p1 = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: u1.id,
			role: "practice",
		});

		const t1 = Date.parse("2026-06-01T10:00:00.000Z");
		const messages: LhMessage[] = [
			newUserMessage("Let's practice divisibility."),
			makeAssistant(
				"a1",
				[
					{
						type: "toolCall",
						id: "tc_c1",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", rung: "R0", retest: false },
					},
				],
				t1,
			),
			makeToolResult("tr1", "tc_c1", PRACTICE_CONCLUDE_TOOL, t1 + 1000),
		];
		chatStore.saveMessages(p1.chat.id, messages);

		// Run post-turn sync 5 times (simulating follow-up chat turns in the same sitting)
		for (let i = 0; i < 5; i++) {
			syncCurriculumFromTurnEvent({
				chatId: p1.chat.id,
				kind: "practice",
				record: chatStore.getChat(p1.chat.id)!,
				stamped: [],
				isAborted: false,
			});
		}
		const afterFive = curriculumStore.getUnit(created.curriculum.id, u1.id)!;
		assert.equal(afterFive.status, "solid");
		assert.equal(afterFive.revisitStage, 1, "5x re-sync after 1 conclude must stay at stage 1, never inflate");
		assert.ok(afterFive.revisitDueAt, "First conclude schedules initial revisit due timestamp");
		const firstDue = afterFive.revisitDueAt;

		// Manual dismiss ("Not right now") snoozes revisitDueAt forward and clears flagged reason,
		// and must persist across non-conclude follow-up syncs without snapping back to firstDue.
		dismissCurriculumUnitRevisit(created.curriculum.id, u1.id);
		const afterDismiss = curriculumStore.getUnit(created.curriculum.id, u1.id)!;
		assert.ok(afterDismiss.revisitDueAt, "Snooze sets a future due date");
		assert.equal(afterDismiss.revisitFlaggedReason, null);
		const snoozedDue = afterDismiss.revisitDueAt;
		assert.ok(Date.parse(snoozedDue) > Date.parse(firstDue), "Snooze pushes due date forward");

		messages.push(newUserMessage("One quick follow-up question"));
		messages.push(makeAssistant("a2", [{ type: "text", text: "Sure, here's why." }], t1 + 5000));
		chatStore.saveMessages(p1.chat.id, messages);
		syncCurriculumFromTurnEvent({
			chatId: p1.chat.id,
			kind: "practice",
			record: chatStore.getChat(p1.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(
			curriculumStore.getUnit(created.curriculum.id, u1.id)!.revisitDueAt,
			snoozedDue,
			"Manual snooze must not be clobbered when no newer conclude happened",
		);

		// A brand-new settled clean conclude later advances stage 1 -> 2 and schedules a newer due date
		const t2 = Date.parse("2026-06-05T10:00:00.000Z");
		messages.push(
			makeAssistant(
				"a3",
				[
					{
						type: "toolCall",
						id: "tc_c2",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", rung: "R0", retest: false },
					},
				],
				t2,
			),
			makeToolResult("tr2", "tc_c2", PRACTICE_CONCLUDE_TOOL, t2 + 1000),
		);
		chatStore.saveMessages(p1.chat.id, messages);
		syncCurriculumFromTurnEvent({
			chatId: p1.chat.id,
			kind: "practice",
			record: chatStore.getChat(p1.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		const afterSecond = curriculumStore.getUnit(created.curriculum.id, u1.id)!;
		assert.equal(afterSecond.revisitStage, 2);
		assert.ok(afterSecond.revisitDueAt && afterSecond.revisitDueAt !== firstDue);

		// Lesson plan completion promotes u2 to explored
		const l2 = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: u2.id,
			role: "lesson",
		});
		const tree: PlanTree = {
			version: 1,
			nodes: [{ id: "n1", title: "Definition", summary: "Modular equivalence" }],
			edges: [],
		};
		chatStore.saveTree(l2.chat.id, tree);
		chatStore.saveMessages(l2.chat.id, [
			newUserMessage("Teach me congruences."),
			makeAssistant(
				"l_a1",
				[{ type: "toolCall", id: "tc_ps1", name: "plan_step", arguments: { nodeId: "n1" } }],
				t2 + 10_000,
			),
			makeToolResult("l_tr1", "tc_ps1", "plan_step", t2 + 11_000),
			makeAssistant(
				"l_a2",
				[
					{
						type: "toolCall",
						id: "tc_q1",
						name: "quiz",
						arguments: { type: "check", nodeId: "n1", question: "Is 17 ≡ 2 (mod 5)?" },
					},
				],
				t2 + 12_000,
			),
			{
				id: "l_tr2",
				role: "toolResult",
				toolCallId: "tc_q1",
				toolName: "quiz",
				content: [{ type: "text", text: "Yes" }],
				details: { selected: [0], correct: true, dismissed: false, dontKnow: false },
				isError: false,
				timestamp: t2 + 13_000,
			} as ToolResultMessage & { id: string },
			makeAssistant("l_a3", [{ type: "text", text: "Spot on — 17 - 2 is divisible by 5." }], t2 + 14_000),
		]);
		syncCurriculumFromTurnEvent({
			chatId: l2.chat.id,
			kind: "teach",
			record: chatStore.getChat(l2.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(created.curriculum.id, u2.id)!.status, "explored");
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)!.status, "active");

		// Completing u2 transitions curriculum active -> completed; resetting u2 reverts completed -> active
		const p2 = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: u2.id,
			role: "practice",
		});
		chatStore.saveMessages(p2.chat.id, [
			newUserMessage("Practice congruences"),
			makeAssistant(
				"p2_a1",
				[
					{
						type: "toolCall",
						id: "tc_p2",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", rung: "R0", retest: false },
					},
				],
				t2 + 20_000,
			),
			makeToolResult("p2_tr1", "tc_p2", PRACTICE_CONCLUDE_TOOL, t2 + 21_000),
		]);
		syncCurriculumFromTurnEvent({
			chatId: p2.chat.id,
			kind: "practice",
			record: chatStore.getChat(p2.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)!.status, "completed");

		resetCurriculumUnitProgress(created.curriculum.id, u2.id);
		assert.equal(curriculumStore.getUnit(created.curriculum.id, u2.id)!.status, "not_started");
		assert.equal(curriculumStore.getUnit(created.curriculum.id, u2.id)!.revisitDueAt, null);
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)!.status, "active");

		// Direct reconcile call is idempotent
		assert.equal(reconcileCurriculumCompletion(created.curriculum.id), false);
	});

	it("preserves surviving Lesson check diagnostics and misconceptions when a Practice sitting is deleted (P-35)", () => {
		useIsolatedDataDir("lh-cur-sync-p35-");
		const created = createDraftCurriculum({ title: "Mechanics", goal: "Newton's Laws" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Mechanics",
			goal: "Newton's Laws",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Isolate bodies in FBDs", "Apply F = ma along axes"],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;
		const obj1 = unit.objectives[0]!.id;
		const obj2 = unit.objectives[1]!.id;

		// 1. Create a Lesson where obj1 fails a check and obj2 passes a check
		const lesson = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "lesson",
		});
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "fbds", title: "FBDs", objectiveIds: [obj1] },
				{ id: "fma", title: "F = ma", objectiveIds: [obj2] },
			],
			edges: [{ from: "fbds", to: "fma" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);
		const t0 = Date.parse("2026-07-01T10:00:00.000Z");
		chatStore.saveMessages(lesson.chat.id, [
			newUserMessage("Teach me Newton's laws"),
			makeAssistant(
				"la1",
				[
					{
						type: "toolCall",
						id: "tc_q_fbd",
						name: "quiz",
						arguments: { type: "check", nodeId: "fbds", question: "Does normal force act on the table or block?" },
					},
				],
				t0,
			),
			{
				id: "ltr1",
				role: "toolResult",
				toolCallId: "tc_q_fbd",
				toolName: "quiz",
				content: [{ type: "text", text: "Wrong" }],
				details: { selected: [1], correct: false, dismissed: false, dontKnow: false },
				isError: false,
				timestamp: t0 + 1000,
			} as ToolResultMessage & { id: string },
			makeAssistant(
				"la2",
				[
					{
						type: "toolCall",
						id: "tc_q_fma",
						name: "quiz",
						arguments: { type: "check", nodeId: "fma", question: "Net force on constant velocity block?" },
					},
				],
				t0 + 2000,
			),
			{
				id: "ltr2",
				role: "toolResult",
				toolCallId: "tc_q_fma",
				toolName: "quiz",
				content: [{ type: "text", text: "Zero" }],
				details: { selected: [0], correct: true, dismissed: false, dontKnow: false },
				isError: false,
				timestamp: t0 + 3000,
			} as ToolResultMessage & { id: string },
		]);
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id)!,
			stamped: [],
			isAborted: false,
		});

		const afterLesson = curriculumStore.getUnit(created.curriculum.id, unit.id)!;
		assert.equal(afterLesson.objectives.find((o) => o.id === obj1)?.status, "gap");
		assert.ok(afterLesson.diagnosticState?.misconceptions?.some((m) => m.includes("normal force")));

		// 2. Start & conclude a Practice sitting that marks obj1 demonstrated, then delete that Practice sitting
		const practice = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "practice",
		});
		chatStore.saveMessages(practice.chat.id, [
			newUserMessage("Practice FBDs"),
			makeAssistant(
				"pa1",
				[
					{
						type: "toolCall",
						id: "tc_pc1",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: {
							outcome: "solved",
							rung: "R0",
							retest: false,
							objectiveIds: [obj1],
							verdict: "Clean FBD",
						},
					},
				],
				t0 + 10_000,
			),
			makeToolResult("ptr1", "tc_pc1", PRACTICE_CONCLUDE_TOOL, t0 + 11_000),
		]);
		syncCurriculumFromTurnEvent({
			chatId: practice.chat.id,
			kind: "practice",
			record: chatStore.getChat(practice.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(created.curriculum.id, unit.id)!.objectives.find((o) => o.id === obj1)?.status, "demonstrated");

		// Delete the Practice sitting and reconcile -> surviving Lesson gap & misconception MUST be restored!
		chatStore.deleteChat(practice.chat.id);
		reconcileUnitAfterSessionDeleted(created.curriculum.id, unit.id);

		const afterDelete = curriculumStore.getUnit(created.curriculum.id, unit.id)!;
		assert.equal(afterDelete.status, "explored");
		assert.equal(afterDelete.objectives.find((o) => o.id === obj1)?.status, "gap");
		assert.ok(afterDelete.diagnosticState?.weakObjectiveIds?.includes(obj1));
		assert.ok(afterDelete.diagnosticState?.misconceptions?.some((m) => m.includes("normal force")));
	});
});
