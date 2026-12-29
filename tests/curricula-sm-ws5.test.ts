/**
 * CS-WS5 Offline Verification Suite (`$0`):
 *  - Deterministic `[Step Progress: ...]` / `[Test-Out Progress: ...]` echoes inside
 *    `concludeResult()` including cross-turn `problem.objectiveIds` inheritance (`D12`).
 *  - 1-hop reconciled problem-bank ledger in `curriculum_inspect` across `unit`,
 *    `overview`, and `progress` scopes (`D4`).
 *  - Non-blocking factual note on Lesson `usageHint === "practice"` (`D6`) and
 *    anti-bundling note in `read_material(action='problems')` while indexing (`D10`).
 *  - Spoiler-safe Side-Chat unit status injection on curriculum chats + 100% byte-identity
 *    on standalone chats (`D5`, `A-8`).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
	createPracticeGate,
	practiceTools,
	type PracticeToolContext,
} from "../src/agent/tools/practice.ts";
import { createCurriculumInspectTool } from "../src/agent/tools/curriculum-inspect.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";
import { createRecordLessonEvidenceTool } from "../src/agent/tools/plan.ts";
import { CONCLUDE_ACK_TEXT } from "../src/core/contracts/chat.ts";
import type { CurriculumSnapshot } from "../src/core/contracts/curriculum.ts";
import {
	buildSideChatInitialContextState,
	sideChatLessonDelta,
} from "../src/core/side-chat.ts";
import { formatSideUnitStatusLine } from "../src/core/unit-room-projection.ts";
import {
	newUserMessage,
	PRACTICE_PROBLEM_TOOL,
	type LhMessage,
} from "../src/core/native-messages.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { stores } from "../src/server/stores.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	getUnitRoomSnapshot,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import { buildLiveStepProgressEcho } from "../src/server/curriculum-sync.ts";

const tempDirs: string[] = [];
const origDataDir = process.env.LH_DATA_DIR;

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	process.env.LH_DATA_DIR = dir;
	return dir;
}

after(() => {
	for (const d of tempDirs) {
		closeWorkbenchDbsUnder(d);
		fs.rmSync(d, { recursive: true, force: true });
	}
	if (origDataDir === undefined) delete process.env.LH_DATA_DIR;
	else process.env.LH_DATA_DIR = origDataDir;
});

function makePosedProblemHistory(problemCallId: string, objectiveIds: string[]): LhMessage[] {
	return [
		newUserMessage("Let's practice!"),
		{
			id: "m_asst_pose",
			role: "assistant",
			api: "faux",
			provider: "deepseek",
			model: "deepseek-flash",
			stopReason: "toolUse",
			timestamp: Date.now() - 10_000,
			usage: {
				input: 100,
				output: 50,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 150,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			content: [
				{
					type: "toolCall",
					id: problemCallId,
					name: PRACTICE_PROBLEM_TOOL,
					arguments: {
						mode: "recall",
						title: "Balance problem",
						statement: "Weigh 1 oz using 3 and 5 oz.",
						modelSolution: "Put 3+3 on left, 5+1 on right.",
						objectiveIds,
					},
				},
			],
		},
		{
			id: "m_tr_pose",
			role: "toolResult",
			toolCallId: problemCallId,
			toolName: PRACTICE_PROBLEM_TOOL,
			isError: false,
			timestamp: Date.now() - 9_500,
			content: [{ type: "text", text: "Problem posed." }],
		},
	];
}

function textOf(res: { content: Array<{ type: string; text?: string }> }): string {
	return res.content.map((c) => (c.type === "text" ? c.text ?? "" : "")).join("\n");
}

describe("CS-WS5 — KV-Cache-Safe Tool-Result Echoes & Side-Chat Unit Awareness", () => {
	it("1. Emits live [Step Progress] & [Test-Out Progress] echoes in concludeResult(), inheriting objectiveIds across turns, and leaves standalone Practice untouched (`D12`)", async () => {
		useIsolatedDataDir("lh-ws5-conclude-");
		const created = createDraftCurriculum({ title: "Weighing", goal: "Master two-pan weighings" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Weighing",
			goal: "Master two-pan weighings",
			units: [
				{
					slug: "two-pan",
					title: "Two-Pan Weighings",
					objectives: ["Construct 1-oz weighing", "Scale linear combinations", "Prove divisibility obstruction"],
				},
			],
		});
		const activated = activateDraftCurriculum(created.curriculum.id);
		const unit = activated.units[0]!;
		const [obj1, obj2, obj3] = unit.objectives.map((o) => o.id) as [string, string, string];

		// --- Curriculum Practice: 0/3 -> 1/3 -> 3/3 solid (inheriting objectiveIds from posed problem!) ---
		const { chat } = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "practice",
		});
		stores.chatStore.saveMessages(chat.id, [
			...chat.messages,
			...makePosedProblemHistory("tc_pose_1", [obj1]),
		]);

		const ctx1: PracticeToolContext = {
			chatId: chat.id,
			chatStore: stores.chatStore,
			unitObjectives: () => stores.curriculumStore.getUnit(created.curriculum.id, unit.id)?.objectives ?? [],
			formatStepProgressEcho: (gate, conclusion) =>
				buildLiveStepProgressEcho({
					curriculumId: created.curriculum.id,
					unitId: unit.id,
					role: "practice",
					chatId: chat.id,
					gate,
					conclusion,
					spacedRevisitsEnabled: false,
				}),
		};
		const gate1 = createPracticeGate(ctx1);
		assert.deepEqual(gate1.activeProblemObjectiveIds, [obj1], "gate must seed activeProblemObjectiveIds from persisted posed problem");

		const tools1 = practiceTools(ctx1, gate1);
		// Deliberately omit `objectiveIds` on conclude to prove inheritance from activeProblemObjectiveIds!
		const res1 = await tools1.conclude!.execute("tc_conc_1", {
			outcome: "solved",
			rung: null,
			missClass: null,
			retest: false,
			verdict: "Cleanly constructed 1-oz weighing.",
		});
		const txt1 = textOf(res1);
		assert.ok(txt1.includes(`[Step Progress: 1/3 solid · remaining: ${obj2}, ${obj3}]`), `got: ${txt1}`);

		// Second conclude inside same live turn (intra-turn pose + conclude covering obj2 & obj3 -> 3/3 solid!)
		await tools1.problem!.execute("tc_pose_2", {
			mode: "composition",
			title: "Scale and obstruct",
			statement: "Scale and prove parity obstruction.",
			modelSolution: "gcd(a,b) divides all combinations.",
			objectiveIds: [obj2, obj3],
		});
		const res2 = await tools1.conclude!.execute("tc_conc_2", {
			outcome: "solved",
			rung: "R0",
			missClass: null,
			retest: false,
			verdict: "Proved both scaling and divisibility obstruction cleanly.",
		});
		const txt2 = textOf(res2);
		assert.ok(txt2.includes("[Step Progress: 3/3 solid — step goals met; extra practice is optional]"), `got: ${txt2}`);

		// --- Skip Challenge: in-flight clean, all-clean pass prompt, and fail notice ---
		const created2 = createDraftCurriculum({ title: "Skip Path", goal: "Test out" });
		proposeDraftStructure(created2.curriculum.id, {
			title: "Skip Path",
			goal: "Test out",
			units: [{ slug: "basics", title: "Basics", objectives: ["Obj A", "Obj B"] }],
		});
		const act2 = activateDraftCurriculum(created2.curriculum.id);
		const u2 = act2.units[0]!;
		const [u2a, u2b] = u2.objectives.map((o) => o.id) as [string, string];
		const { chat: skipChat } = startUnitSession({
			curriculumId: created2.curriculum.id,
			unitId: u2.id,
			role: "skip_challenge",
		});

		const skipCtx: PracticeToolContext = {
			chatId: skipChat.id,
			chatStore: stores.chatStore,
			skipChallengeMode: true,
			unitObjectives: () => stores.curriculumStore.getUnit(created2.curriculum.id, u2.id)?.objectives ?? [],
			formatStepProgressEcho: (gate, conclusion) =>
				buildLiveStepProgressEcho({
					curriculumId: created2.curriculum.id,
					unitId: u2.id,
					role: "skip_challenge",
					chatId: skipChat.id,
					gate,
					conclusion,
					spacedRevisitsEnabled: false,
				}),
		};
		const skipGate = createPracticeGate(skipCtx);
		const skipTools = practiceTools(skipCtx, skipGate);
		await skipTools.problem!.execute("tc_sp_1", {
			mode: "recall",
			title: "Check A",
			statement: "Solve A",
			modelSolution: "Sol A",
			objectiveIds: [u2a],
		});
		const skipRes1 = await skipTools.conclude!.execute("tc_sc_1", {
			outcome: "solved",
			rung: null,
			missClass: null,
			retest: false,
			verdict: "Clean A.",
		});
		assert.ok(
			textOf(skipRes1).includes(`[Test-Out Progress: 1/2 verified clean · remaining: ${u2b} · concludeToolCallId: tc_sc_1]`),
		);

		await skipTools.problem!.execute("tc_sp_2", {
			mode: "recall",
			title: "Check B",
			statement: "Solve B",
			modelSolution: "Sol B",
			objectiveIds: [u2b],
		});
		const skipRes2 = await skipTools.conclude!.execute("tc_sc_2", {
			outcome: "solved",
			rung: null,
			missClass: null,
			retest: false,
			verdict: "Clean B.",
		});
		assert.ok(
			textOf(skipRes2).includes(
				"[Test-Out Progress: 2/2 verified clean — all remaining objectives passed; call skip_challenge_passed now (concludeToolCallIds: tc_sc_1, tc_sc_2)]",
			),
		);

		// Fail case on a fresh skip chat
		const { chat: failSkipChat } = startUnitSession({
			curriculumId: created2.curriculum.id,
			unitId: u2.id,
			role: "skip_challenge",
			resumeExisting: false,
		});
		const failGate = createPracticeGate({ chatId: failSkipChat.id, chatStore: stores.chatStore });
		const failTools = practiceTools(
			{
				...skipCtx,
				chatId: failSkipChat.id,
				formatStepProgressEcho: (gate, conclusion) =>
					buildLiveStepProgressEcho({
						curriculumId: created2.curriculum.id,
						unitId: u2.id,
						role: "skip_challenge",
						chatId: failSkipChat.id,
						gate,
						conclusion,
						spacedRevisitsEnabled: false,
					}),
			},
			failGate,
		);
		await failTools.problem!.execute("tc_fp_1", {
			mode: "recall",
			title: "Check A fail",
			statement: "Solve A",
			modelSolution: "Sol A",
			objectiveIds: [u2a],
		});
		const failRes = await failTools.conclude!.execute("tc_fc_1", {
			outcome: "surrendered",
			rung: "R2",
			missClass: "structural",
			retest: false,
			verdict: "Missed A.",
		});
		assert.ok(textOf(failRes).includes("zero-hint test-out cannot pass on this sitting"));

		// --- Standalone Practice: exact unchanged CONCLUDE_ACK_TEXT ---
		const solo = stores.chatStore.createChat("Solo Practice", "practice");
		const soloGate = createPracticeGate({ chatId: solo.id, chatStore: stores.chatStore });
		const soloTools = practiceTools({ chatId: solo.id, chatStore: stores.chatStore }, soloGate);
		await soloTools.problem!.execute("tc_solo_p", {
			mode: "recall",
			title: "Solo",
			statement: "2+2?",
			modelSolution: "4",
		});
		const soloRes = await soloTools.conclude!.execute("tc_solo_c", {
			outcome: "solved",
			rung: null,
			missClass: null,
			retest: false,
			verdict: "Correct.",
		});
		assert.equal(textOf(soloRes), CONCLUDE_ACK_TEXT);
	});

	it("2. Emits 1-hop reconciled problem-bank ledger in curriculum_inspect across unit, overview, and progress scopes (`D4`)", async () => {
		const snap: CurriculumSnapshot = {
			curriculum: {
				id: "curr_1",
				title: "Weighing",
				goal: "Master weighings",
				status: "active",
				architectChatId: "chat_arch",
				currentRevision: 1,
				pendingPatch: null,
				milestones: [{ id: "m1", title: "Foundations", orderIndex: 0 }],
				createdAt: "2026-12-28T00:00:00Z",
				updatedAt: "2026-12-28T00:00:00Z",
			},
			units: [
				{
					id: "u1",
					curriculumId: "curr_1",
					milestoneId: "m1",
					slug: "two-pan",
					title: "Two-Pan Weighings",
					summary: "Intro",
					orderIndex: 0,
					prereqIds: [],
					skyNodeIds: [],
					objectives: [{ id: "o1", text: "Obj 1", status: "demonstrated" }],
					status: "solid",
					learnerNotes: "",
					revisitDueAt: null,
					revisitStage: 1,
					revisitFlaggedReason: null,
					createdAt: "2026-12-28T00:00:00Z",
					updatedAt: "2026-12-28T00:00:00Z",
				},
			],
			upNextUnitIds: [],
			sessions: [],
			sources: [
				{
					curriculumId: "curr_1",
					corpusSourceId: "csrc_1",
					contextMode: "summary",
					addedAt: "2026-12-28T00:00:00Z",
					source: {
						id: "csrc_1",
						title: "Ch 3.pdf",
						format: "pdf",
						storageKind: "blob",
						fileSizeBytes: 1000,
						outline: [],
						createdAt: "2026-12-28T00:00:00Z",
						updatedAt: "2026-12-28T00:00:00Z",
					},
				},
			],
			problemsByUnit: {
				u1: [
					{
						id: "p1",
						curriculumId: "curr_1",
						unitId: "u1",
						origin: "banked",
						kind: "exercise",
						label: "Ex 1",
						title: "1-oz",
						statement: "...",
						mode: "recall",
						difficulty: "warm",
						usageHint: "lesson",
						modelSolution: "...",
						sourceId: "csrc_1",
						corpusProblemId: "cp_1",
						objectiveIds: ["o1"],
						orderIndex: 0,
						usedInLesson: true,
						attemptsCount: 0,
						solvedCleanCount: 0,
						lastOutcome: null,
						lastRung: null,
						lastMissClass: null,
						lastAttemptedAt: null,
						createdAt: "2026-12-28T00:00:00Z",
						updatedAt: "2026-12-28T00:00:00Z",
					},
					{
						id: "p2",
						curriculumId: "curr_1",
						unitId: "u1",
						origin: "banked",
						kind: "exercise",
						label: "Ex 2",
						title: "Scaling",
						statement: "...",
						mode: "recall",
						difficulty: "core",
						usageHint: "practice",
						modelSolution: "...",
						sourceId: "csrc_1",
						corpusProblemId: null,
						objectiveIds: ["o1"],
						orderIndex: 1,
						usedInLesson: false,
						attemptsCount: 1,
						solvedCleanCount: 1,
						lastOutcome: "solved",
						lastRung: null,
						lastMissClass: null,
						lastAttemptedAt: "2026-12-28T01:00:00Z",
						createdAt: "2026-12-28T00:00:00Z",
						updatedAt: "2026-12-28T00:00:00Z",
					},
					{
						id: "p3",
						curriculumId: "curr_1",
						unitId: "u1",
						origin: "banked",
						kind: "exercise",
						label: "Ex 3",
						title: "Obstruction",
						statement: "...",
						mode: "composition",
						difficulty: "stretch",
						usageHint: "practice",
						modelSolution: "...",
						sourceId: "csrc_1",
						corpusProblemId: null,
						objectiveIds: ["o1"],
						orderIndex: 2,
						usedInLesson: false,
						attemptsCount: 0,
						solvedCleanCount: 0,
						lastOutcome: null,
						lastRung: null,
						lastMissClass: null,
						lastAttemptedAt: null,
						createdAt: "2026-12-28T00:00:00Z",
						updatedAt: "2026-12-28T00:00:00Z",
					},
				],
			},
		};

		const tool = createCurriculumInspectTool({
			getSnapshot: () => snap,
			getSourceMetaSummaries: () => new Map([["csrc_1", { compileStatus: "ready", extractedProblemCount: 40 }]]),
		});

		const unitRes = textOf(await tool.execute("tc_u", { scope: "unit", unitRef: "two-pan" }));
		assert.ok(
			unitRes.includes("Problems: 3 banked (1 worked in lesson · 1 solved cold · 1 fresh for practice · 1 corpus-bound)"),
			`got: ${unitRes}`,
		);

		const overviewRes = textOf(await tool.execute("tc_o", { scope: "overview" }));
		assert.ok(
			overviewRes.includes("Curriculum problems: 3 banked (1 worked in lesson · 1 solved cold) · Compiled source index: 40 extracted across 1/1 sources"),
			`got: ${overviewRes}`,
		);

		const progressRes = textOf(await tool.execute("tc_p", { scope: "progress" }));
		assert.ok(
			progressRes.includes("Curriculum problems: 3 banked (1 worked in lesson · 1 solved cold) · Compiled source index: 40 extracted across 1/1 sources"),
			`got: ${progressRes}`,
		);
	});

	it("3. Emits factual non-blocking Lesson usageHint='practice' echo (`D6`) & anti-bundling read_material(problems) echo while compiling (`D10`)", async () => {
		const chatId = "chat_ev_1";
		const evTool = createRecordLessonEvidenceTool({
			chatId,
			chatStore: {
				getChat: () => ({
					id: chatId,
					title: "Lesson",
					kind: "teach",
					createdAt: "2026-12-28T00:00:00Z",
					updatedAt: "2026-12-28T00:00:00Z",
					messages: [
						{
							id: "m_pi",
							role: "toolResult",
							toolCallId: "tc_pi",
							toolName: "plan_init",
							isError: false,
							timestamp: Date.now() - 5000,
							details: { ok: true },
							content: [{ type: "text", text: "ok" }],
						},
						newUserMessage("Putting 3+3 on the left and 5+1 on the right balances to 1 oz."),
					],
					tree: { version: 1, nodes: [{ id: "n1", title: "Weighings" }], edges: [] },
					version: 2,
				}),
				saveTree: () => {},
			} as never,
			markProblemUsedInLesson: () => ({
				ok: true,
				note: '[Note: "Ex 3" is earmarked for cold Practice; marking it worked-in-lesson reduces fresh banked practice problems for this step.]',
			}),
		});
		const evRes = textOf(
			await evTool.execute("tc_ev", {
				nodeId: "n1",
				modality: "derivation",
				status: "demonstrated",
				evidenceSummary: "Correctly balanced both pans.",
				curriculumProblemId: "prob_3",
			}),
		);
		assert.ok(evRes.includes('Recorded derivation (demonstrated) on "n1".'));
		assert.ok(evRes.includes('earmarked for cold Practice'));

		const runningMat = {
			sourceId: "csrc_run",
			title: "Weighing.pdf",
			format: "pdf" as const,
			outline: [],
			extractedMarkdown: "",
			pageCount: 5,
			charCount: 0,
			totalLines: 0,
			chunkCount: 22,
			hasExtractedText: true,
			compileStatus: "running" as const,
			sectionCount: 1,
			extractedProblemCount: 0,
		};
		const matTool = createReadMaterialTool({
			listMaterials: () => [runningMat],
			getMaterial: () => runningMat,
			listProblems: () => ({
				problems: [],
				total: 0,
				hasMore: false,
				compileStatus: "running",
			}),
		});
		const matRes = textOf(await matTool.execute("tc_mat", { action: "problems", sourceId: "csrc_run" }));
		assert.ok(matRes.includes("avoid inventing composite multi-exercise inline problem bundles"));
	});

	it("4. Injects spoiler-safe Side-Chat unit progress on curriculum chats with zero-byte no-op delta, while keeping standalone Side-Chat 100% byte-identical (`D5`, `A-8`)", () => {
		useIsolatedDataDir("lh-ws5-side-");
		const created = createDraftCurriculum({ title: "Weighing", goal: "Master weighings" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Weighing",
			goal: "Master weighings",
			units: [
				{
					slug: "two-pan",
					title: "Two-Pan Weighings",
					objectives: ["Construct 1-oz", "Scale weights"],
				},
			],
		});
		const act = activateDraftCurriculum(created.curriculum.id);
		const unit = act.units[0]!;
		const { chat } = startUnitSession({
			curriculumId: created.curriculum.id,
			unitId: unit.id,
			role: "lesson",
		});

		const room0 = getUnitRoomSnapshot(created.curriculum.id, unit.id, chat.id);
		assert.ok(room0);
		const line0 = formatSideUnitStatusLine(room0);
		assert.ok(line0.includes("[1.1] Two-Pan Weighings"));
		assert.ok(!line0.includes("modelSolution"));

		const msgs: LhMessage[] = [newUserMessage("Explain balance")];
		// Standalone Side-Chat: zero extra bytes, no lastUnitStatusSig
		const soloInit = buildSideChatInitialContextState(msgs, undefined, undefined, null);
		assert.equal(soloInit.lastUnitStatusSig, undefined);
		assert.ok(!soloInit.frozenLessonDoc.includes("### Unit progress"));
		const soloDelta = sideChatLessonDelta(msgs, soloInit, undefined, { unitStatusText: null });
		assert.equal(soloDelta.deltaText, "");
		assert.equal(soloDelta.nextState.lastUnitStatusSig, undefined);

		// Curriculum Side-Chat: Turn 0 gets ### Unit progress, unchanged delta is "", updated status emits delta once
		const currInit = buildSideChatInitialContextState(msgs, undefined, undefined, line0);
		assert.ok(currInit.lastUnitStatusSig);
		assert.ok(currInit.frozenLessonDoc.includes("### Unit progress"));
		assert.ok(currInit.frozenLessonDoc.includes("[1.1] Two-Pan Weighings"));

		const noopDelta = sideChatLessonDelta(msgs, currInit, undefined, { unitStatusText: line0 });
		assert.equal(noopDelta.deltaText, "", "unchanged unit status must emit zero-byte delta");
		assert.equal(noopDelta.nextState.lastUnitStatusSig, currInit.lastUnitStatusSig);

		const line1 = "[1.1] Two-Pan Weighings · status=explored · 1/2 goals solid · open practice (1/1 clean)";
		const changedDelta = sideChatLessonDelta(msgs, noopDelta.nextState, undefined, { unitStatusText: line1 });
		assert.ok(changedDelta.deltaText.includes("### Unit progress update"));
		assert.ok(changedDelta.deltaText.includes("1/2 goals solid"));
		assert.notEqual(changedDelta.nextState.lastUnitStatusSig, currInit.lastUnitStatusSig);
	});
});
