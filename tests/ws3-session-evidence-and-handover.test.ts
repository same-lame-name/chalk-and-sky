/**
 * Workstream 3 Gates 5 & 6 — Full-Coverage `session_evidence` (Architect `Discuss` +
 * Side-Note `threadId` Reading, Isolation Across Curricula) and Deterministic `$0`-LLM
 * Lesson -> Practice Pedagogical Handover (`P-09`, `P-21`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	LESSON_HANDOVER_MAX_CHARS,
	extractUnitLessonHandover,
	formatLessonHandoverForContext,
	newUserMessage,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	SESSION_EVIDENCE_MAX_EXCERPT_CHARS,
	createSessionEvidenceTool,
} from "../src/agent/tools/session-evidence.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { graphStore } from "../src/store/graph.ts";
import { recordCurriculumProblemAttempt } from "../src/store/curriculum-problems.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { enquiryService } from "../src/server/enquiry.ts";
import { createSessionEvidenceContext } from "../src/server/turn-dispatch.ts";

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

function makeAssistant(id: string, content: AssistantMessage["content"]): LhMessage {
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
		timestamp: Date.now(),
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: unknown,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details,
		isError: false,
		timestamp: Date.now(),
	} as ToolResultMessage & { id: string };
}

describe("WS-3 Gate 5 — Full-Coverage `session_evidence` (Architect `Discuss` + Side Notes `threadId`)", () => {
	it("searches and reads the active curriculum's Discuss chat and Side-Note threads while blocking unrelated curricula's architect chats and keeping global Ctrl+K clean", async () => {
		useIsolatedDataDir("lh-ws3-evidence-");

		// Curriculum A (Mechanics)
		const currA = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian forces" });
		proposeDraftStructure(currA.curriculum.id, {
			title: "Mechanics",
			goal: "Master Newtonian forces",
			units: [{ slug: "forces", title: "Newton's Laws", objectives: ["Draw FBDs"] }],
		});
		const actA = activateDraftCurriculum(currA.curriculum.id);
		const archAChatId = actA.curriculum.architectChatId;
		chatStore.saveMessages(archAChatId, [
			newUserMessage("Let's prioritize Epstein's Falling Rocks and Morin's helicopter problem."),
			makeAssistant("arch_a_1", [
				{ type: "text", text: "Agreed: we will anchor Step 1.1 on Epstein Falling Rocks and Morin helicopter." },
			]),
		]);

		// Unrelated Curriculum B (Thermodynamics)
		const currB = createDraftCurriculum({ title: "Thermodynamics", goal: "Master entropy" });
		const archBChatId = currB.curriculum.architectChatId;
		chatStore.saveMessages(archBChatId, [
			newUserMessage("Keep Carnot helicopter analogy in Thermodynamics Discuss."),
			makeAssistant("arch_b_1", [
				{ type: "text", text: "Noted: Carnot helicopter analogy for Thermodynamics." },
			]),
		]);

		// Verify global Ctrl+K (`includeArchitect` unset) STILL excludes internal architect chats!
		const globalCtrlK = await enquiryService.enquire({
			query: "helicopter",
			targets: ["chat"],
			useSemantic: false,
		});
		assert.equal(
			globalCtrlK.hits.some((h) => h.chatId === archAChatId || h.chatId === archBChatId),
			false,
			"Global Ctrl+K must exclude internal curriculum-architect chats by default",
		);

		// Lesson in Curriculum A with a margin Side-Note thread
		const lessonA = startUnitSession({
			curriculumId: actA.curriculum.id,
			unitId: actA.units[0]!.id,
			role: "lesson",
		});
		const anchorMsg = makeAssistant("tutor_m1", [
			{ type: "text", text: "In an accelerating elevator, the apparent weight equals m(g + a)." },
		]);
		chatStore.saveMessages(lessonA.chat.id, [
			...lessonA.chat.messages,
			newUserMessage("Explain apparent weight."),
			anchorMsg,
		]);
		chatStore.updateSideChats(lessonA.chat.id, () => [
			{
				id: "side_th_1",
				open: false,
				createdAt: new Date().toISOString(),
				anchor: {
					messageId: "tutor_m1",
					partId: "tutor_m1-t0",
					blockIndex: 0,
					blockText: "In an accelerating elevator, the apparent weight equals m(g + a).",
				},
				messages: [
					{
						id: "sm_1",
						role: "user",
						text: "Does a spring scale read normal force or gravity inside the elevator?",
						at: new Date().toISOString(),
					},
					{
						id: "sm_2",
						role: "assistant",
						text: "A spring scale reads the contact tension or normal force N = m(g + a), not mg directly.",
						at: new Date().toISOString(),
					},
				],
			},
		]);

		const tool = createSessionEvidenceTool(createSessionEvidenceContext(actA.curriculum.id));

		// 1. Search finds Curriculum A's Discuss agreement ("helicopter") AND excludes Curriculum B's Discuss!
		const archSearch = await tool.execute(
			"tc_se_1",
			{ action: "search", query: "helicopter" },
			new AbortController().signal,
		);
		const archDetails = archSearch.details as { hits: Array<{ chatId: string }> };
		assert.ok(archDetails.hits.some((h) => h.chatId === archAChatId), "Must find active curriculum's Discuss chat");
		assert.ok(!archDetails.hits.some((h) => h.chatId === archBChatId), "Must exclude unrelated curriculum's Discuss chat");

		// 2. Read active curriculum's Discuss chat -> returns `role: "learner"` / `"architect"`!
		const archRead = await tool.execute(
			"tc_se_2",
			{ action: "read", chatId: archAChatId, window: 4 },
			new AbortController().signal,
		);
		const archReadDet = archRead.details as { messages: Array<{ role: string; text: string }> };
		assert.ok(archReadDet.messages.some((m) => m.role === "learner" && m.text.includes("Falling Rocks")));
		assert.ok(archReadDet.messages.some((m) => m.role === "architect" && m.text.includes("Morin helicopter")));

		// 3. Reading unrelated curriculum B's architect chat is blocked!
		const blockedB = await tool.execute(
			"tc_se_3",
			{ action: "read", chatId: archBChatId, window: 4 },
			new AbortController().signal,
		);
		assert.equal((blockedB as { isError?: boolean }).isError, true);

		// 4. Search finds Side Note hit with threadId, and `action='read'` with `threadId` reads anchor + thread messages!
		const sideSearch = await tool.execute(
			"tc_se_4",
			{ action: "search", query: "spring scale" },
			new AbortController().signal,
		);
		const sideHits = (sideSearch.details as { hits: Array<{ chatId: string; threadId?: string; role: string }> }).hits;
		const hit = sideHits.find((h) => h.role === "side_note" && h.threadId === "side_th_1");
		assert.ok(hit, "Must find side_note hit with threadId");

		const sideRead = await tool.execute(
			"tc_se_5",
			{ action: "read", chatId: lessonA.chat.id, threadId: "side_th_1", aroundMessageId: "sm_2", window: 4 },
			new AbortController().signal,
		);
		const sideReadDet = sideRead.details as {
			threadId?: string;
			messages: Array<{ messageId: string; role: string; text: string }>;
			excerpt: string;
		};
		assert.equal(sideReadDet.threadId, "side_th_1");
		assert.equal(sideReadDet.messages[0]?.role, "tutor_anchor");
		assert.equal(sideReadDet.messages[0]?.messageId, "tutor_m1");
		assert.ok(sideReadDet.messages.some((m) => m.role === "side_learner" && m.text.includes("spring scale")));
		assert.ok(sideReadDet.messages.some((m) => m.role === "side_helper" && m.text.includes("N = m(g + a)")));
		assert.ok(sideReadDet.excerpt.length <= SESSION_EVIDENCE_MAX_EXCERPT_CHARS + 200);
	});
});

describe("WS-3 Gate 6 — Deterministic `$0`-LLM Lesson -> Practice Pedagogical Handover", () => {
	it("extracts probe strands, Plan Map progress, Lesson check misses, Sky stars, learnerNotes, worked vs fresh banked problems, and inactivity guidance into Practice Turn-0 context", () => {
		useIsolatedDataDir("lh-ws3-handover-");

		graphStore.appendNode({
			id: "n_spring_cont",
			name: "Spring Force Continuity",
			statement: "A massless spring's tension cannot jump instantaneously on string cut.",
			aliases: [],
			createdAt: new Date().toISOString(),
			provenance: [],
		});

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian forces" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master Newtonian forces",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Draw honest FBDs", "Analyze instantaneous spring cuts"],
					skyNodeIds: ["n_spring_cont"],
					problems: [
						{
							label: "Morin MCQ 1.1",
							title: "Spring Release",
							statement: "Two identical masses hang from a string and spring; cut the top string.",
							usageHint: "either",
							difficulty: "core",
						},
						{
							label: "Epstein 3",
							title: "Tension in Tug of War",
							statement: "Two teams pull a rope with 100 N each; what does a scale in the middle read?",
							usageHint: "practice",
							difficulty: "warm",
						},
						{
							label: "Morin 3.4",
							title: "Block on Wedge",
							statement: "Find the acceleration of a frictionless wedge as a block slides down.",
							usageHint: "practice",
							difficulty: "stretch",
						},
					],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const problems = activated.problemsByUnit![unit.id]!;
		const morinSpring = problems.find((p) => p.label === "Morin MCQ 1.1")!;

		// Mark Morin MCQ 1.1 as used in lesson via problem telemetry AND mention Epstein 3 in Lesson prose.
		recordCurriculumProblemAttempt(morinSpring.id, { usedInLesson: true });
		updateUnitManualProgress(currId, unit.id, {
			learnerNotes: "Re-check coordinate sign conventions on wedges.",
		});

		// Create a rich Unit Lesson sitting with probe_done, PlanTree, 1 passed check, 1 missed check, and prose mentioning Epstein 3.
		const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "fbd", title: "Honest FBDs" },
				{ id: "spring", title: "Spring Continuity" },
			],
			edges: [{ from: "fbd", to: "spring" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);
		const lessonMessages: LhMessage[] = [
			...lesson.chat.messages,
			newUserMessage("Teach me Newton's laws"),
			makeAssistant("p_1", [
				{
					type: "toolCall",
					id: "tc_probe",
					name: "probe_done",
					arguments: {
						assessment: {
							summary: "Solid on algebra, shaky on normal force direction and instantaneous spring cuts.",
							strands: [
								{ strand: "Free-body isolation", assessment: "Clean on single blocks, adds ma arrow on coupled blocks." },
								{ strand: "Spring vs string", assessment: "Assumed spring tension drops instantly to zero." },
							],
						},
					},
				},
			]),
			makeToolResult("tr_probe", "tc_probe", "probe_done", { ok: true }),
			makeAssistant("t_1", [
				{ type: "text", text: "Let's walk through Tension in Tug of War together first." },
				{
					type: "toolCall",
					id: "tc_q1",
					name: "quiz",
					arguments: { type: "check", nodeId: "fbd", question: "What forces act on the left block?" },
				},
			]),
			makeToolResult("tr_q1", "tc_q1", "quiz", { correct: true, dismissed: false, dontKnow: false }),
			makeAssistant("t_2", [
				{
					type: "toolCall",
					id: "tc_q2",
					name: "quiz",
					arguments: { type: "check", nodeId: "spring", question: "Does spring force drop to zero immediately?" },
				},
			]),
			makeToolResult("tr_q2", "tc_q2", "quiz", { correct: false, dismissed: false, dontKnow: false }),
		];
		chatStore.saveMessages(lesson.chat.id, lessonMessages);

		// 1. Direct pure extractor verification
		const freshSnap = curriculumStore.getCurriculumSnapshot(currId)!;
		const freshUnit = freshSnap.units[0]!;
		const freshLesson = chatStore.getChat(lesson.chat.id)!;
		const handover = extractUnitLessonHandover({
			unit: freshUnit,
			lessonChats: [{ chatId: freshLesson.id, tree: freshLesson.tree, messages: freshLesson.messages, updatedAt: freshLesson.updatedAt }],
			unitProblems: freshSnap.problemsByUnit![freshUnit.id]!,
			skyNodeNames: freshSnap.skyNodeNames,
		});
		assert.equal(handover.lessonCount, 1);
		assert.equal(handover.probeStrands.length, 2);
		assert.equal(handover.planProgress?.coveredCount, 2);
		assert.equal(handover.planProgress?.totalNodes, 2);
		assert.equal(handover.planProgress?.complete, false);
		assert.equal(handover.checkStats.passed, 1);
		assert.equal(handover.checkStats.missed, 1);
		assert.ok(handover.workedProblemLabels.some((l) => l.includes("Morin MCQ 1.1")));
		assert.ok(handover.workedProblemLabels.some((l) => l.includes("Epstein 3")));
		assert.equal(handover.freshProblemRefs.length, 1);
		assert.equal(handover.freshProblemRefs[0]!.label, "Morin 3.4");
		assert.equal(handover.skyRefs[0]?.id, "n_spring_cont");
		assert.ok(handover.lessonAgeMinutes !== null && handover.lessonAgeMinutes < 30);

		const formatted = formatLessonHandoverForContext(handover);
		assert.ok(formatted.length <= LESSON_HANDOVER_MAX_CHARS, "Formatted handover must stay <= 1,800 chars");

		// 2. Launching Unit Practice automatically injects `[Prior Lesson Handover]` into Turn-0 `curriculum-context`!
		const practice = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "practice" });
		const practiceCtx = practice.chat.messages[0]!.content as string;
		assert.match(practiceCtx, /\[Prior Lesson Handover\]/);
		assert.match(practiceCtx, /Free-body isolation/);
		assert.match(practiceCtx, /Lesson Plan Map: 2\/2 nodes covered/);
		assert.match(practiceCtx, /Lesson checks: 1 passed, 1 missed/);
		assert.match(practiceCtx, /Already worked in Lesson \(DO NOT re-ask verbatim\):.*Morin MCQ 1\.1.*Epstein 3/);
		assert.match(practiceCtx, /Fresh banked problems for Practice.*Morin 3\.4 — Block on Wedge/);
		assert.match(practiceCtx, /Inactivity constraint:/);
		assert.match(practiceCtx, /Spring Force Continuity \(id: n_spring_cont; cite: \[sky:n_spring_cont\]\)/);
		assert.match(practiceCtx, /Re-check coordinate sign conventions on wedges/);
	});
});
