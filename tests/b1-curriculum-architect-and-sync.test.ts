/**
 * Stage B-1 Curriculum Architect Tooling, Airtight `skip_challenge_passed` Gate,
 * Post-Turn Sync Engine, and Desktop vs. Browser Local-Path Source Security Suite.
 */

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
	PRACTICE_PROBLEM_TOOL,
	newUserMessage,
	subscribe,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import { concludeTool, createPracticeGate, type PracticeGate } from "../src/agent/tools/practice.ts";
import {
	createCurriculumProposeDraftTool,
	createSkipChallengePassedTool,
} from "../src/agent/tools/curriculum.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	stageCurriculumPatch,
	startUnitSession,
} from "../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { POST as sourcesRoutePost } from "../app/api/curricula/[id]/sources/route.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const ORIGINAL_DESKTOP_SERVER = process.env.LH_DESKTOP_SERVER;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	if (ORIGINAL_DESKTOP_SERVER === undefined) {
		delete process.env.LH_DESKTOP_SERVER;
	} else {
		process.env.LH_DESKTOP_SERVER = ORIGINAL_DESKTOP_SERVER;
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function makeAssistant(id: string, content: AssistantMessage["content"]): LhMessage {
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
		timestamp: Date.now(),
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
		content: [{ type: "text", text: isError ? "error" : CONCLUDE_ACK_TEXT }],
		details,
		isError,
		timestamp: Date.now(),
	} as ToolResultMessage & { id: string };
}

describe("B-1 — Architect `curriculum_propose_draft` & event emission", () => {
	it("creates validated draft units via tool execute and emits curriculum-changed", async () => {
		useIsolatedDataDir("lh-b1-arch-");
		const created = createDraftCurriculum({ title: "Probability", goal: "Reason cleanly with Bayes" });
		const events: Array<{ type: string; curriculumId?: string }> = [];
		const off = subscribe((ev) => {
			if (ev.type === "curriculum-changed") {
				events.push(ev);
			}
		});
		try {
			const tool = createCurriculumProposeDraftTool({
				curriculumId: created.curriculum.id,
				getSnapshot: () => curriculumStore.getCurriculumSnapshot(created.curriculum.id),
				proposeDraft: (input) => proposeDraftStructure(created.curriculum.id, input),
				stagePatch: (input) => stageCurriculumPatch(created.curriculum.id, input),
			});
			const result = await tool.execute(
				"tc_draft_1",
				{
					title: "Bayesian Probability",
					goal: "Derive and apply Bayes theorem from intuition",
					milestones: [{ id: "basics", title: "Foundations" }],
					units: [
						{
							slug: "conditional-prob",
							title: "Conditional Probability",
							milestoneId: "basics",
							objectives: ["Compute P(A|B) from joint counts", "Avoid base-rate fallacy"],
						},
						{
							slug: "bayes-rule",
							title: "Bayes' Rule",
							milestoneId: "basics",
							prereqSlugs: ["conditional-prob"],
							objectives: ["Update priors with likelihood ratios"],
						},
					],
				},
				new AbortController().signal,
			);
			assert.ok(!result.details || typeof result.details === "object");
			const snapshot = curriculumStore.getCurriculumSnapshot(created.curriculum.id);
			assert.equal(snapshot?.units.length, 2);
			assert.equal(snapshot?.curriculum.title, "Bayesian Probability");
			assert.ok(events.some((e) => e.curriculumId === created.curriculum.id));
		} finally {
			off();
		}
	});
});

describe("B-1 — Airtight `skip_challenge_passed` verification gate", () => {
	it("rejects mismatched unit, uncovered objectives, fabricated/hinted/retest/dismissed concludes, and accepts intra-turn clean concludes via live PracticeGate", async () => {
		useIsolatedDataDir("lh-b1-skip-");
		const created = createDraftCurriculum({ title: "Calculus", goal: "Master derivatives" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Calculus",
			goal: "Master derivatives",
			units: [
				{
					slug: "chain-rule",
					title: "The Chain Rule",
					objectives: ["Differentiate composite functions", "Identify inner and outer functions"],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;
		const [obj1, obj2] = unit.objectives;

		const skipSitting = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "skip_challenge",
		});

		// Seed persisted history with: (a) a hinted conclude, (b) a retest conclude, (c) a synthetic dismissal, (d) one clean conclude for obj1
		const persistedMessages: LhMessage[] = [
			newUserMessage("Verify me on the chain rule"),
			makeAssistant("a1", [
				{ type: "toolCall", id: "tc_hinted", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "solvedWithHints", verdict: "Needed hint", rung: "R1", missClass: "cue", retest: false } },
				{ type: "toolCall", id: "tc_retest", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "solved", verdict: "Lucky guess", rung: null, missClass: null, retest: true } },
				{ type: "toolCall", id: "dismiss_conclude_1", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "dismissed", verdict: "Dismissed", rung: null, missClass: null, retest: false } },
				{ type: "toolCall", id: "tc_clean_1", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "solved", verdict: "Clean derivation", rung: "R0", missClass: null, retest: false } },
			]),
			makeToolResult("tr1", "tc_hinted", PRACTICE_CONCLUDE_TOOL, null),
			makeToolResult("tr2", "tc_retest", PRACTICE_CONCLUDE_TOOL, null),
			makeToolResult("tr3", "dismiss_conclude_1", PRACTICE_CONCLUDE_TOOL, null),
			makeToolResult("tr4", "tc_clean_1", PRACTICE_CONCLUDE_TOOL, null),
		];
		chatStore.saveMessages(skipSitting.chat.id, persistedMessages);

		// Build a live turn PracticeGate and execute a live intra-turn `conclude` for obj2 (NOT yet persisted to SQLite!)
		const gate: PracticeGate = createPracticeGate({
			chatId: skipSitting.chat.id,
			chatStore,
		});
		gate.problemActive = true;
		const conclude = concludeTool(gate, { skipChallengeMode: true });
		await conclude.execute(
			"tc_live_clean_2",
			{ outcome: "solved", verdict: "Independent decomposition", rung: null, missClass: null, retest: false },
			new AbortController().signal,
		);

		const skipTool = createSkipChallengePassedTool(
			{
				chatId: skipSitting.chat.id,
				curriculumId: created.curriculum.id,
				unitId: unit.id,
				getMessages: () => chatStore.getChat(skipSitting.chat.id)?.messages ?? [],
				getUnit: () => curriculumStore.getUnit(created.curriculum.id, unit.id),
				markSkippedVerified: (objectives) => {
					curriculumStore.updateUnitProgress(created.curriculum.id, unit.id, {
						status: "skipped_verified",
						objectives: [...objectives],
					});
				},
			},
			gate,
		);

		const runSkip = (args: {
			unitId: string;
			evidence: Array<{ objectiveId: string; concludeToolCallId: string; note: string }>;
		}) => skipTool.execute("tc_skip_call", args, new AbortController().signal);

		// 1. Wrong unitId rejected
		const badUnit = await runSkip({
			unitId: "wrong_unit",
			evidence: [
				{ objectiveId: obj1!.id, concludeToolCallId: "tc_clean_1", note: "ok" },
				{ objectiveId: obj2!.id, concludeToolCallId: "tc_live_clean_2", note: "ok" },
			],
		});
		assert.equal((badUnit as { isError?: boolean }).isError, true);

		// 2. Missing unverified objective rejected
		const missingObj = await runSkip({
			unitId: unit.id,
			evidence: [{ objectiveId: obj1!.id, concludeToolCallId: "tc_clean_1", note: "only one" }],
		});
		assert.equal((missingObj as { isError?: boolean }).isError, true);

		// 3. Fabricated concludeToolCallId rejected
		const fakeId = await runSkip({
			unitId: unit.id,
			evidence: [
				{ objectiveId: obj1!.id, concludeToolCallId: "tc_clean_1", note: "ok" },
				{ objectiveId: obj2!.id, concludeToolCallId: "tc_never_happened", note: "fake" },
			],
		});
		assert.equal((fakeId as { isError?: boolean }).isError, true);

		// 4. Hinted / retest / synthetic dismissal concludes rejected
		for (const badCallId of ["tc_hinted", "tc_retest", "dismiss_conclude_1"]) {
			const res = await runSkip({
				unitId: unit.id,
				evidence: [
					{ objectiveId: obj1!.id, concludeToolCallId: "tc_clean_1", note: "ok" },
					{ objectiveId: obj2!.id, concludeToolCallId: badCallId, note: "bad" },
				],
			});
			assert.equal((res as { isError?: boolean }).isError, true, `Expected rejection for ${badCallId}`);
		}

		// Unit must still be untouched after all rejections (including A-5 prior-fail lockout in this sitting)
		assert.equal(curriculumStore.getUnit(created.curriculum.id, unit.id)?.status, "not_started");

		// 5. In a clean zero-hint sitting (with synthetic dismissal allowed), valid intra-turn + persisted clean concludes SUCCEED and NEVER terminate the turn
		const cleanMessages: LhMessage[] = [
			newUserMessage("Verify me on the chain rule"),
			makeAssistant("a1", [
				{ type: "toolCall", id: "dismiss_conclude_1", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "dismissed", verdict: "Dismissed", rung: null, missClass: null, retest: false } },
				{ type: "toolCall", id: "tc_clean_1", name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "solved", verdict: "Clean derivation", rung: "R0", missClass: null, retest: false } },
			]),
			makeToolResult("tr3", "dismiss_conclude_1", PRACTICE_CONCLUDE_TOOL, null),
			makeToolResult("tr4", "tc_clean_1", PRACTICE_CONCLUDE_TOOL, null),
		];
		chatStore.saveMessages(skipSitting.chat.id, cleanMessages);
		const pass = await runSkip({
			unitId: unit.id,
			evidence: [
				{ objectiveId: obj1!.id, concludeToolCallId: "tc_clean_1", note: "Solved composite derivative cleanly" },
				{ objectiveId: obj2!.id, concludeToolCallId: "tc_live_clean_2", note: "Identified inner/outer cleanly" },
			],
		});
		assert.equal((pass as { terminate?: boolean }).terminate, undefined);
		const updatedUnit = curriculumStore.getUnit(created.curriculum.id, unit.id)!;
		assert.equal(updatedUnit.status, "skipped_verified");
		assert.ok(updatedUnit.objectives.every((o) => o.status === "demonstrated"));
	});
});

describe("B-1 — Post-turn sync engine (Lesson → explored, Practice → solid / partial)", () => {
	it("advances unit Lesson to explored ONLY when evaluatePlanCompletion() is true, and Practice to partial/solid cleanly", () => {
		useIsolatedDataDir("lh-b1-sync-");
		const created = createDraftCurriculum({ title: "Graph Theory", goal: "Master traversals" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Graph Theory",
			goal: "Master traversals",
			units: [{ slug: "dfs", title: "Depth-First Search", objectives: ["Trace recursion stack"] }],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;

		// Lesson sitting
		const lesson = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "lesson",
		});

		const tree: PlanTree = {
			version: 1,
			nodes: [{ id: "n1", title: "Stack intuition", summary: "Trace DFS" }],
			edges: [],
		};
		chatStore.saveTree(lesson.chat.id, tree);

		// Incomplete lesson (visited without check evidence) → moves to in_progress, NOT explored
		const incompleteMessages: LhMessage[] = [
			newUserMessage("Teach me DFS"),
			makeAssistant("la1", [
				{ type: "toolCall", id: "tc_plan_1", name: "plan_step", arguments: { nodeId: "n1" } },
			]),
			makeToolResult("ltr1", "tc_plan_1", "plan_step", { nodeId: "n1" }),
		];
		chatStore.saveMessages(lesson.chat.id, incompleteMessages);
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id),
			stamped: incompleteMessages,
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(created.curriculum.id, unit.id)?.status, "in_progress");

		// Complete lesson (visited + answered check quiz + teacher follow-up wrap-up) → moves to explored
		const completeMessages: LhMessage[] = [
			...incompleteMessages,
			makeAssistant("la2", [
				{
					type: "toolCall",
					id: "tc_quiz_1",
					name: "quiz",
					arguments: { type: "check", nodeId: "n1", question: "LIFO or FIFO?" },
				},
			]),
			makeToolResult("ltr2", "tc_quiz_1", "quiz", {
				selected: [0],
				correct: true,
				dismissed: false,
				dontKnow: false,
			}),
			makeAssistant("la3", [{ type: "text", text: "Exactly right — DFS uses a LIFO stack." }]),
		];
		chatStore.saveMessages(lesson.chat.id, completeMessages);
		syncCurriculumFromTurnEvent({
			chatId: lesson.chat.id,
			kind: "teach",
			record: chatStore.getChat(lesson.chat.id),
			stamped: completeMessages,
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(created.curriculum.id, unit.id)?.status, "explored");

		// Practice sitting with clean solved conclusion → moves to solid
		const practice = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "practice",
		});
		const practiceMsgs: LhMessage[] = [
			newUserMessage("Practice DFS"),
			makeAssistant("pa1", [
				{ type: "toolCall", id: "tc_prob_1", name: PRACTICE_PROBLEM_TOOL, arguments: { statement: "Trace DFS" } },
			]),
			makeToolResult("ptr1", "tc_prob_1", PRACTICE_PROBLEM_TOOL, null),
			makeAssistant("pa2", [
				{
					type: "toolCall",
					id: "tc_conc_1",
					name: PRACTICE_CONCLUDE_TOOL,
					arguments: { outcome: "solved", verdict: "Perfect trace", rung: null, missClass: null, retest: false },
				},
			]),
			makeToolResult("ptr2", "tc_conc_1", PRACTICE_CONCLUDE_TOOL, null),
		];
		chatStore.saveMessages(practice.chat.id, practiceMsgs);
		syncCurriculumFromTurnEvent({
			chatId: practice.chat.id,
			kind: "practice",
			record: chatStore.getChat(practice.chat.id),
			stamped: practiceMsgs,
			isAborted: false,
		});
		const finalUnit = curriculumStore.getUnit(created.curriculum.id, unit.id)!;
		assert.equal(finalUnit.status, "solid");
	});
});

describe("B-1 — Curriculum Sources security guard (`browserOnlyMode`, sensitive paths, folders, valid file)", () => {
	it("blocks localPath with 403 in browser-only mode, rejects empty dirs & sensitive files, and attaches valid files & study folders in desktop mode", async () => {
		const dataDir = useIsolatedDataDir("lh-b1-sources-");
		const created = createDraftCurriculum({ title: "Systems", goal: "Read OS notes" });

		const emptyDir = path.join(dataDir, "empty-folder");
		fs.mkdirSync(emptyDir, { recursive: true });
		const sampleMd = path.join(dataDir, "os-chapters.md");
		fs.writeFileSync(sampleMd, "# Virtual Memory\n\n## Page Tables\n\nDetails here.\n", "utf8");
		const sensitiveEnv = path.join(dataDir, ".env");
		fs.writeFileSync(sensitiveEnv, "SECRET=123\n", "utf8");

		// 1. Browser-only mode (default when LH_DESKTOP_SERVER !== "1") → HTTP 403
		delete process.env.LH_DESKTOP_SERVER;
		const blockedRes = await sourcesRoutePost(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/sources`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ localPath: sampleMd }),
			}),
			{ params: Promise.resolve({ id: created.curriculum.id }) },
		);
		assert.equal(blockedRes.status, 403);

		// 2. Desktop mode (`LH_DESKTOP_SERVER="1"`)
		process.env.LH_DESKTOP_SERVER = "1";

		// Empty directory with no supported study files rejected (400)
		const emptyDirRes = await sourcesRoutePost(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/sources`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ localPath: emptyDir }),
			}),
			{ params: Promise.resolve({ id: created.curriculum.id }) },
		);
		assert.equal(emptyDirRes.status, 400);

		// Folder with supported study files accepted (201, local_folder)
		const studyDirRes = await sourcesRoutePost(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/sources`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ localPath: dataDir }),
			}),
			{ params: Promise.resolve({ id: created.curriculum.id }) },
		);
		assert.equal(studyDirRes.status, 201);
		const attachedFolder = (await studyDirRes.json()) as {
			attachment: { source: { storageKind: string; format: string } };
		};
		assert.equal(attachedFolder.attachment.source.storageKind, "local_folder");
		assert.equal(attachedFolder.attachment.source.format, "folder");

		// Sensitive .env rejected (403)
		const envRes = await sourcesRoutePost(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/sources`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ localPath: sensitiveEnv }),
			}),
			{ params: Promise.resolve({ id: created.curriculum.id }) },
		);
		assert.equal(envRes.status, 403);

		// Valid Markdown file accepted (201) with outline extracted
		const okRes = await sourcesRoutePost(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/sources`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ localPath: sampleMd, contextMode: "summary" }),
			}),
			{ params: Promise.resolve({ id: created.curriculum.id }) },
		);
		assert.equal(okRes.status, 201);
		const attached = (await okRes.json()) as {
			attachment: {
				source: { storageKind: string; outline: Array<{ title: string }>; localPath: string | null };
			};
		};
		assert.equal(attached.attachment.source.storageKind, "local_path");
		assert.ok(attached.attachment.source.outline.some((h) => h.title === "Virtual Memory"));
		assert.ok(attached.attachment.source.outline.some((h) => h.title === "Page Tables"));
	});
});
