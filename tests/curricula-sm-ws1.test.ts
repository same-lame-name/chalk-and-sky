/**
 * `CS-WS1` Offline Verification Suite (`$0`):
 *  1. SQLite `v12 -> v13` Additive Migration & 4 Deterministic Self-Healing Backfills
 *  2. Disjoint Learning vs. Retention Queues (`INV-01`, `N1`, `A-7`)
 *  3. Skip Challenge Lifecycle Matrix (`INV-02`, `INV-03`, `N2/N3/N4`, `A-5`)
 *  4. Strict Chat-Level Reset Cutoff & Manual Floor Durability (`INV-04`, `A-2`)
 *  5. Smart Session Resume Matrix (`INV-05`, `D7`, `N8`, `start-skip-challenge` 200/201)
 *  6. Unified Plan Position, Backfill Monotonicity & Full `startIdx ∈ [0, L)` SSR Parity (`INV-06`, `INV-07`, `A-6`, `D8`)
 *  7. `pickPrimaryFocusUnitId()` (`OD-2`, `A-1`), `exploredOnlyUnits` & `FolioChapter.exploredCount`
 *  8. Corpus Compiler Chunk Pages, Section Counts, Inline Labels & Multi-Objective Sky Evidence (`D1`, `D3`, `D6`, `N6`, `N9`, `N11`)
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, JsonObject, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CONCLUDE_ACK_TEXT,
	END_SITTING_REQUEST_TEXT,
	MAX_FALLBACK_STARS,
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	attributeLessonChecksToSkyNodes,
	computeCurriculumFolioLayout,
	computePlanPosition,
	computePlanPrefixSeed,
	computeUpNextUnitIds,
	findResumableUnitSession,
	formatCurriculumProgressCount,
	newUserMessage,
	pickPrimaryFocusUnitId,
	type CurriculumObjective,
	type CurriculumUnit,
	type LhMessage,
	type PlanTree,
	type PluginQuestionSnapshot,
} from "../src/core/index.ts";
import { planBlocksFor } from "../src/core/plan-blocks.ts";
import { createPracticeGate } from "../src/agent/tools/practice.ts";
import { createSkipChallengePassedTool } from "../src/agent/tools/curriculum-skip.ts";
import { runCorpusWindowCompiler } from "../src/agent/subagents/corpus-compiler.ts";
import {
	CURRENT_DB_SCHEMA_VERSION,
	closeWorkbenchDbsUnder,
	withDb,
	withTransaction,
} from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { commitCompiledWindowTx, getCorpusSection } from "../src/store/corpus-compilation.ts";
import { listUnitProblems } from "../src/store/curriculum-problems.ts";
import { listUnitSkyNodesForObjectives, recordSkyEvidenceBatch } from "../src/store/sky-evidence.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	resetCurriculumUnitProgress,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { hydrateUnitProblemInputs } from "../src/server/curricula-context.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { POST as startSkipChallengeRoute } from "../app/api/curricula/[id]/units/[unitId]/start-skip-challenge/route.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function useIsolatedDataDir(prefix: string): string {
	const dir = makeTempDir(prefix);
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

const STAMPS = {
	api: "anthropic-messages",
	provider: "anthropic",
	model: "test-model",
	usage: {
		input: 10,
		output: 10,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 20,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
} as const;

function makeAssistantToolCall(
	id: string,
	toolCallId: string,
	toolName: string,
	args: JsonObject,
	timestamp = Date.now(),
	extraText?: string,
): LhMessage {
	return {
		id,
		role: "assistant",
		...STAMPS,
		stopReason: "toolUse",
		timestamp,
		content: [
			...(extraText ? [{ type: "text" as const, text: extraText }] : []),
			{ type: "toolCall" as const, id: toolCallId, name: toolName, arguments: args },
		],
	} satisfies AssistantMessage & { id: string };
}

function makeAssistantProse(id: string, text: string, timestamp = Date.now()): LhMessage {
	return {
		id,
		role: "assistant",
		...STAMPS,
		stopReason: "stop",
		timestamp,
		content: [{ type: "text", text }],
	} satisfies AssistantMessage & { id: string };
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: JsonObject = {},
	timestamp = Date.now(),
	isError = false,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: toolName === PRACTICE_CONCLUDE_TOOL ? CONCLUDE_ACK_TEXT : "ok" }],
		details,
		isError,
		timestamp,
	} satisfies ToolResultMessage & { id: string };
}

function makeUnitFixture(partial: Partial<CurriculumUnit> & { id: string; slug: string; title: string }): CurriculumUnit {
	return {
		curriculumId: "c1",
		summary: "",
		milestoneId: "m1",
		orderIndex: 0,
		prereqIds: [],
		objectives: [
			{ id: `${partial.slug}_o1`, text: "Obj 1", status: "unassessed" },
			{ id: `${partial.slug}_o2`, text: "Obj 2", status: "unassessed" },
			{ id: `${partial.slug}_o3`, text: "Obj 3", status: "unassessed" },
		],
		status: "not_started",
		skyNodeIds: [],
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		learnerNotes: "",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...partial,
	};
}

// ─── Group 1: v12 → v13 Migration & 4 Self-Healing Backfills ────────────────

describe("CS-WS1 Group 1 — v12 -> v13 Additive Migration & Deterministic Self-Heal", () => {
	it("migrates synthetic v12 DB cleanly to v13 with 0 FK violations and heals all 4 data-smoke defects", () => {
		const dir = makeTempDir("cs-ws1-v12-");
		// Create baseline schema first, then downgrade cleanly to exact v12 shape.
		withDb(() => {}, dir);
		closeWorkbenchDbsUnder(dir);

		const dbFile = path.join(dir, "workbench.db");
		const raw = new DatabaseSync(dbFile);
		raw.exec(`
			PRAGMA foreign_keys = OFF;
			ALTER TABLE chats DROP COLUMN plan_complete;
			ALTER TABLE chats DROP COLUMN practice_concluded_count;
			ALTER TABLE chats DROP COLUMN practice_clean_count;
			ALTER TABLE chats DROP COLUMN practice_ended;
			ALTER TABLE curriculum_units DROP COLUMN reset_at_ms;
			ALTER TABLE curriculum_units DROP COLUMN skip_valid_after_ms;
			ALTER TABLE curriculum_units DROP COLUMN manual_status_floor;
			ALTER TABLE sky_node_evidence DROP COLUMN objective_ids_json;
			PRAGMA user_version = 12;
			PRAGMA foreign_keys = ON;
		`);

		const now = "2026-12-20T00:00:00.000Z";
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "n_root", title: "Root Intuition", objectiveIds: ["obj_1"] },
				{ id: "n_mid", title: "Middle Derivation", objectiveIds: ["obj_2"] },
				{ id: "n_sink", title: "Sink Synthesis", objectiveIds: ["obj_1", "obj_2"] },
			],
			edges: [
				{ from: "n_root", to: "n_mid" },
				{ from: "n_mid", to: "n_sink" },
			],
		};

		// Seed architect chat + curriculum + unit with incomplete partial revisit defect (N1).
		raw.prepare(
			`INSERT INTO chats (id, title, kind, created_at, updated_at, message_count, phase, pending_question, pending_problem, version)
			 VALUES ('arch_1', 'Weighing', 'curriculum-architect', ?, ?, 0, 'probe', 0, 0, 2)`,
		).run(now, now);
		raw.prepare(
			`INSERT INTO curricula (id, title, goal, status, architect_chat_id, current_revision, milestones_json, created_at, updated_at)
			 VALUES ('curr_1', 'Weighing', 'Master weighing puzzles', 'active', 'arch_1', 1, '[]', ?, ?)`,
		).run(now, now);
		raw.prepare(
			`INSERT INTO curriculum_units (
				id, curriculum_id, slug, title, summary, milestone_id, order_index,
				prereq_ids_json, objectives_json, status, sky_node_ids_json,
				revisit_due_at, revisit_stage, revisit_flagged_reason, learner_notes, created_at, updated_at
			) VALUES (?, 'curr_1', 'weighing-1', 'Weighing 1', '', NULL, 0, '[]', ?, 'partial', '["star_1"]',
			          '2026-12-19T00:00:00.000Z', 1, NULL, '', ?, ?)`,
		).run(
			"unit_1",
			JSON.stringify([
				{ id: "obj_1", text: "O1", status: "demonstrated", evidenceRefs: ["tc_ev_multi"] },
				{ id: "obj_2", text: "O2", status: "unassessed", evidenceRefs: ["tc_ev_multi"] },
				{ id: "obj_3", text: "O3", status: "unassessed" },
				{ id: "obj_4", text: "O4", status: "unassessed" },
			]),
			now,
			now,
		);

		// Seed corpus source + chunks on pp. 3-5 + section s1 with detected_problem_count = 0 + 40 extracted problems at page_start = 1.
		raw.prepare(
			`INSERT INTO corpus_sources (id, title, format, storage_kind, file_size_bytes, outline_json, source_meta_json, created_at, updated_at)
			 VALUES ('csrc_1', 'Weighing PDF', 'pdf', 'blob', 1000, '[]', '{}', ?, ?)`,
		).run(now, now);
		for (let ci = 12; ci <= 16; ci++) {
			const pg = ci <= 13 ? 3 : ci <= 14 ? 4 : 5;
			raw.prepare(
				`INSERT INTO corpus_chunks (id, corpus_source_id, chunk_index, page_start, page_end, line_start, line_end, text, contextual_text)
				 VALUES (?, 'csrc_1', ?, ?, ?, 1, 10, 'Problem text', 'Problem text')`,
			).run(`chk_${ci}`, ci, pg, pg);
		}
		raw.prepare(
			`INSERT INTO corpus_sections (id, corpus_source_id, section_id, order_index, depth, title, section_kind, chunk_start, chunk_end, detected_problem_count)
			 VALUES ('sec_row_1', 'csrc_1', 's1', 0, 1, 'Exercises', 'problem-set', 12, 16, 0)`,
		).run();
		for (let i = 1; i <= 40; i++) {
			const chIdx = 12 + (i % 5);
			raw.prepare(
				`INSERT INTO corpus_extracted_problems (
					id, corpus_source_id, section_id, order_index, kind, label, title, gist,
					page_start, page_end, chunk_start, chunk_end, created_at
				) VALUES (?, 'csrc_1', 's1', ?, 'exercise', ?, ?, 'Gist', 1, 1, ?, ?, ?)`,
			).run(`cprob_${i}`, i, `Ex. ${i}`, `Exercise ${i}`, chIdx, chIdx, now);
		}

		// Seed a completed Lesson chat with regressed plan_step_index = 2 AND a heavy (>16 KB) plugin check in chat_tool_details (A-7).
		const pluginSnap: PluginQuestionSnapshot = {
			protocolVersion: 2,
			requiresGrading: true,
			pluginId: "coding-questions",
			typeId: "code",
			label: "Coding check",
			variant: "teach",
			questionId: "pq_1",
			contractVersion: 1,
			occurrence: { messageId: "m_sink", contentIndex: 0, toolCallId: "tc_sink", toolName: "coding_question" },
			input: { type: "check", nodeId: "n_sink", question: "Verify sink", payload: {} },
			questionSchema: {},
			answerSchema: {},
			showThinking: false,
			requiresAnswerRefinement: false,
		};
		const heavyPadding = "x".repeat(20_000);
		const heavyDetails = {
			kind: "plugin-question",
			questionId: "pq_1",
			pluginId: "coding-questions",
			typeId: "code",
			contractVersion: 1,
			answer: "solution",
			grading: { result: { status: "passed", summary: "Passed all tests", stdout: heavyPadding } },
			answeredAt: now,
		};
		raw.prepare(
			`INSERT INTO chats (
				id, title, kind, created_at, updated_at, message_count, phase,
				pending_question, pending_problem, plan_step_index, plan_step_total, plan_current_title,
				tree_json, curriculum_id, curriculum_unit_id, version
			) VALUES ('chat_lesson_1', 'Weighing Lesson', 'teach', ?, ?, 6, 'teach', 0, 0, 2, 3, 'Middle Derivation', ?, 'curr_1', 'unit_1', 2)`,
		).run(now, now, JSON.stringify(tree));
		const lessonMsgs = [
			makeAssistantToolCall("m1", "tc_q1", "quiz", { type: "check", nodeId: "n_root", question: "Q1" }, 1000),
			makeToolResult("m2", "tc_q1", "quiz", { correct: true, dismissed: false, dontKnow: false }, 1001),
			makeAssistantToolCall("m3", "tc_q2", "quiz", { type: "check", nodeId: "n_mid", question: "Q2" }, 1002),
			makeToolResult("m4", "tc_q2", "quiz", { correct: true, dismissed: false, dontKnow: false }, 1003),
			{
				...makeAssistantToolCall("m_sink", "tc_sink", "coding_question", { type: "check", nodeId: "n_sink", question: "Verify sink" }, 1004),
				lhQuestions: { "0": pluginSnap },
			},
			{
				...makeToolResult("m6", "tc_sink", "coding_question", { __lhHeavyDetail: true, detailKey: "tc_sink", byteSize: 20_200 }, 1005),
				lhQuestionOccurrence: pluginSnap.occurrence,
			},
			// Retroactive record_lesson_evidence on n_root (previously regressed cursor to step 1!)
			makeAssistantToolCall("m7", "tc_ev_multi", "record_lesson_evidence", { nodeId: "n_root", status: "demonstrated", evidenceSummary: "Clean" }, 1006),
			makeToolResult("m8", "tc_ev_multi", "record_lesson_evidence", { ok: true }, 1007),
		];
		lessonMsgs.forEach((m, seq) => {
			raw.prepare(
				`INSERT INTO chat_messages (chat_id, seq, id, role, custom_type, created_ms, has_heavy_details, body_json, plain_text)
				 VALUES ('chat_lesson_1', ?, ?, ?, NULL, ?, ?, ?, '')`,
			).run(seq, m.id, m.role, 1000 + seq, m.id === "m6" ? 1 : 0, JSON.stringify(m));
		});
		raw.prepare(
			`INSERT INTO chat_tool_details (chat_id, tool_call_id, message_id, byte_size, details_json)
			 VALUES ('chat_lesson_1', 'tc_sink', 'm6', 20200, ?)`,
		).run(JSON.stringify(heavyDetails));

		// Seed a failed skip_challenge sitting to confirm Backfill #4 marks practice_ended = 1 (A-5).
		raw.prepare(
			`INSERT INTO chats (id, title, kind, created_at, updated_at, message_count, phase, pending_question, pending_problem, curriculum_id, curriculum_unit_id, version)
			 VALUES ('chat_skip_1', 'Test out: Weighing 1', 'practice', ?, ?, 2, 'probe', 0, 0, 'curr_1', 'unit_1', 2)`,
		).run(now, now);
		raw.prepare(
			`INSERT INTO curriculum_unit_sessions (curriculum_id, unit_id, chat_id, role, created_at)
			 VALUES ('curr_1', 'unit_1', 'chat_skip_1', 'skip_challenge', ?)`,
		).run(now);
		const skipMsgs = [
			makeAssistantToolCall("sm1", "tc_sk1", PRACTICE_CONCLUDE_TOOL, { outcome: "solvedWithHints", rung: "R1", retest: false, verdict: "Hinted" }, 2000),
			makeToolResult("sm2", "tc_sk1", PRACTICE_CONCLUDE_TOOL, {}, 2001),
		];
		skipMsgs.forEach((m, seq) => {
			raw.prepare(
				`INSERT INTO chat_messages (chat_id, seq, id, role, custom_type, created_ms, has_heavy_details, body_json, plain_text)
				 VALUES ('chat_skip_1', ?, ?, ?, NULL, ?, 0, ?, '')`,
			).run(seq, m.id, m.role, 2000 + seq, JSON.stringify(m));
		});

		// Seed multi-objective sky_node_evidence row (only objective_id = 'obj_1' on v12, linked to tc_ev_multi on unit_1).
		raw.prepare(
			`INSERT INTO sky_node_evidence (
				id, node_id, chat_id, tool_call_id, source_kind, attribution_kind,
				outcome, objective_id, curriculum_id, unit_id, created_at
			) VALUES ('skev_1', 'star_1', 'chat_lesson_1', 'tc_ev_multi', 'lesson_check', 'direct', 'solved', 'obj_1', 'curr_1', 'unit_1', ?)`,
		).run(now);
		raw.close();

		// Open via withDb() -> triggers v12 -> v13 migration!
		withDb((db) => {
			const uv = Number((db.prepare(`PRAGMA user_version`).get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(uv, 13);
			assert.equal(CURRENT_DB_SCHEMA_VERSION, 13);
			assert.deepEqual(db.prepare(`PRAGMA foreign_key_check`).all(), []);

			// Backfill 1: incomplete partial unit revisit cleared
			const u = db.prepare(`SELECT revisit_stage, revisit_due_at FROM curriculum_units WHERE id = 'unit_1'`).get() as {
				revisit_stage: number;
				revisit_due_at: string | null;
			};
			assert.equal(u.revisit_stage, 0);
			assert.equal(u.revisit_due_at, null);

			// Backfill 2: all 40 extracted problems healed to pp. 3-5
			const healedProbs = db
				.prepare(`SELECT COUNT(*) AS n FROM corpus_extracted_problems WHERE page_start >= 3 AND page_end <= 5`)
				.get() as { n: number };
			assert.equal(healedProbs.n, 40);

			// Backfill 3: s1.detected_problem_count healed 0 -> 40
			const sec = db
				.prepare(`SELECT detected_problem_count FROM corpus_sections WHERE corpus_source_id = 'csrc_1' AND section_id = 's1'`)
				.get() as { detected_problem_count: number };
			assert.equal(sec.detected_problem_count, 40);

			// Backfill 4a: completed Lesson with heavy chat_tool_details plugin check healed to plan_complete = 1, 3/3
			const lessonRow = db
				.prepare(`SELECT plan_complete, plan_step_index, plan_step_total FROM chats WHERE id = 'chat_lesson_1'`)
				.get() as { plan_complete: number; plan_step_index: number | null; plan_step_total: number | null };
			assert.equal(lessonRow.plan_complete, 1);
			assert.equal(lessonRow.plan_step_index, 3);
			assert.equal(lessonRow.plan_step_total, 3);

			// Backfill 4b: failed skip_challenge sitting healed to practice_ended = 1, practice_concluded_count = 1, practice_clean_count = 0
			const skipRow = db
				.prepare(`SELECT practice_concluded_count, practice_clean_count, practice_ended FROM chats WHERE id = 'chat_skip_1'`)
				.get() as { practice_concluded_count: number; practice_clean_count: number; practice_ended: number };
			assert.equal(skipRow.practice_concluded_count, 1);
			assert.equal(skipRow.practice_clean_count, 0);
			assert.equal(skipRow.practice_ended, 1);

			// Backfill 4c: sky_node_evidence.objective_ids_json enriched with both obj_1 & obj_2
			const evRow = db.prepare(`SELECT objective_ids_json FROM sky_node_evidence WHERE id = 'skev_1'`).get() as {
				objective_ids_json: string;
			};
			assert.deepEqual(JSON.parse(evRow.objective_ids_json), ["obj_1", "obj_2"]);
		}, dir);
	});
});

// ─── Group 2: Retention Disjointness (INV-01) ───────────────────────────────

describe("CS-WS1 Group 2 — Retention Queue Disjointness (INV-01, N1, A-7)", () => {
	it("blocks Cepeda revisits on partial units, starts +3d on solid, advances +10d after >=12h, and clears on patch demotion", () => {
		useIsolatedDataDir("cs-ws1-revisit-");
		const draft = createDraftCurriculum({ title: "Mechanics", goal: "Dynamics" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Mechanics",
			goal: "Dynamics",
			units: [
				{
					slug: "dynamics",
					title: "Dynamics",
					objectives: ["O1", "O2", "O3", "O4"],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const [o1, o2, o3, o4] = unit.objectives;

		// Seed a stale revisit on an incomplete unit to verify live sync clears it (A-7).
		curriculumStore.updateUnitProgress(active.curriculum.id, unit.id, {
			status: "partial",
			revisitStage: 1,
			revisitDueAt: "2026-01-01T00:00:00.000Z",
		});

		const p = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		const t0 = Date.parse("2026-06-01T10:00:00.000Z");
		const baseMsgs = chatStore.getChat(p.chat.id)!.messages;
		const partialMsgs: LhMessage[] = [
			...baseMsgs,
			makeAssistantToolCall("a1", "tc1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o1!.id], verdict: "Clean 1" }, t0),
			makeToolResult("tr1", "tc1", PRACTICE_CONCLUDE_TOOL, {}, t0),
		];
		chatStore.saveMessages(p.chat.id, partialMsgs);
		syncCurriculumFromTurnEvent({ chatId: p.chat.id, kind: "practice", record: chatStore.getChat(p.chat.id)!, stamped: [], isAborted: false });

		const afterPartial = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterPartial.status, "partial");
		assert.equal(afterPartial.revisitStage, 0);
		assert.equal(afterPartial.revisitDueAt, null);

		// Complete remaining 3 objectives in same sitting -> stage = 1 (+3d from tSolid).
		const tSolid = t0 + 10 * 60_000;
		const solidMsgs: LhMessage[] = [
			...partialMsgs,
			makeAssistantToolCall("a2", "tc2", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o2!.id], verdict: "Clean 2" }, t0 + 2 * 60_000),
			makeToolResult("tr2", "tc2", PRACTICE_CONCLUDE_TOOL, {}, t0 + 2 * 60_000),
			makeAssistantToolCall("a3", "tc3", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o3!.id], verdict: "Clean 3" }, t0 + 5 * 60_000),
			makeToolResult("tr3", "tc3", PRACTICE_CONCLUDE_TOOL, {}, t0 + 5 * 60_000),
			makeAssistantToolCall("a4", "tc4", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o4!.id], verdict: "Clean 4" }, tSolid),
			makeToolResult("tr4", "tc4", PRACTICE_CONCLUDE_TOOL, {}, tSolid),
		];
		chatStore.saveMessages(p.chat.id, solidMsgs);
		syncCurriculumFromTurnEvent({ chatId: p.chat.id, kind: "practice", record: chatStore.getChat(p.chat.id)!, stamped: [], isAborted: false });

		const afterSolid = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterSolid.status, "solid");
		assert.equal(afterSolid.revisitStage, 1);
		assert.equal(afterSolid.revisitDueAt, new Date(tSolid + 3 * 86_400_000).toISOString());

		// Revisit >= 12h later advances stage 1 -> 2 (+10d).
		const tRevisit = tSolid + 4 * 86_400_000;
		const revisitMsgs: LhMessage[] = [
			...solidMsgs,
			makeAssistantToolCall("a5", "tc5", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o1!.id], verdict: "Revisit clean" }, tRevisit),
			makeToolResult("tr5", "tc5", PRACTICE_CONCLUDE_TOOL, {}, tRevisit),
		];
		chatStore.saveMessages(p.chat.id, revisitMsgs);
		syncCurriculumFromTurnEvent({ chatId: p.chat.id, kind: "practice", record: chatStore.getChat(p.chat.id)!, stamped: [], isAborted: false });

		const afterRevisit = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterRevisit.revisitStage, 2);
		assert.equal(afterRevisit.revisitDueAt, new Date(tRevisit + 10 * 86_400_000).toISOString());

		// Patch demotion clears revisitStage & revisitDueAt immediately.
		const staged = stageCurriculumPatch(active.curriculum.id, {
			expectedRevision: 1,
			summary: "Add 5th objective",
			operations: [{ op: "update_unit", slug: "dynamics", objectiveEdits: [{ action: "add", text: "O5" }] }],
		});
		assert.equal(staged.ok, true);
		const applied = resolvePendingCurriculumPatch(active.curriculum.id, "apply");
		const demoted = applied.units.find((u) => u.id === unit.id)!;
		assert.equal(demoted.status, "partial");
		assert.equal(demoted.revisitStage, 0);
		assert.equal(demoted.revisitDueAt, null);
	});
});

// ─── Group 3: Skip Challenge Matrix (INV-02, INV-03, A-5) ───────────────────

describe("CS-WS1 Group 3 — Skip Challenge Matrix (INV-02, INV-03, A-5)", () => {
	it("enforces clean pass telemetry, partial-fail lockout & credit, dismiss non-lockout, and skipValidAfterMs patch demotion", async () => {
		useIsolatedDataDir("cs-ws1-skip-");
		const draft = createDraftCurriculum({ title: "Algebra", goal: "Groups" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Algebra",
			goal: "Groups",
			units: [
				{
					slug: "groups",
					title: "Groups",
					objectives: ["Axioms", "Subgroups"],
					problems: [
						{ label: "G1", title: "Axioms check", statement: "Check axioms.", objectiveIndices: [1] },
						{ label: "G2", title: "Subgroup test", statement: "Check subgroup.", objectiveIndices: [2] },
					],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const [o1, o2] = unit.objectives;
		const [p1, p2] = active.problemsByUnit![unit.id]!;

		// Seed a prior misconception so we verify pass clears it cleanly (N4).
		curriculumStore.updateUnitProgress(active.curriculum.id, unit.id, {
			objectives: [
				{ ...o1!, status: "gap", misconception: "Forgot identity element" },
				o2!,
			],
			diagnosticState: { misconceptions: ["Forgot identity element"], weakObjectiveIds: [o1!.id] },
		});

		// 3A. Partial fail sitting: obj_1 clean + obj_2 hinted/surrendered -> partial, gap saved, practiceEnded=1, skip_challenge_passed rejected!
		const failSkip = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "skip_challenge" });
		const t1 = Date.now() - 10_000;
		const failMsgs: LhMessage[] = [
			...chatStore.getChat(failSkip.chat.id)!.messages,
			makeAssistantToolCall("fa0", "fp1", PRACTICE_PROBLEM_TOOL, { mode: "recall", statement: "P1", modelSolution: "M1", objectiveIds: [o1!.id], curriculumProblemId: p1!.id }, t1),
			makeToolResult("ftr0", "fp1", PRACTICE_PROBLEM_TOOL, {}, t1 + 1),
			makeAssistantToolCall("fa1", "fc1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o1!.id], verdict: "Clean axioms" }, t1 + 2),
			makeToolResult("ftr1", "fc1", PRACTICE_CONCLUDE_TOOL, {}, t1 + 3),
			makeAssistantToolCall("fa2", "fp2", PRACTICE_PROBLEM_TOOL, { mode: "recall", statement: "P2", modelSolution: "M2", objectiveIds: [o2!.id], curriculumProblemId: p2!.id }, t1 + 4),
			makeToolResult("ftr2", "fp2", PRACTICE_PROBLEM_TOOL, {}, t1 + 5),
			makeAssistantToolCall("fa3", "fc2", PRACTICE_CONCLUDE_TOOL, { outcome: "surrendered", rung: "R2", retest: false, objectiveIds: [o2!.id], misconception: "Confused closure", verdict: "Needs work" }, t1 + 6),
			makeToolResult("ftr3", "fc2", PRACTICE_CONCLUDE_TOOL, {}, t1 + 7),
		];
		chatStore.saveMessages(failSkip.chat.id, failMsgs);
		syncCurriculumFromTurnEvent({ chatId: failSkip.chat.id, kind: "practice", record: chatStore.getChat(failSkip.chat.id)!, stamped: [], isAborted: false });

		const afterFail = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterFail.status, "partial");
		assert.equal(afterFail.objectives.find((o) => o.id === o1!.id)?.status, "demonstrated");
		assert.equal(afterFail.objectives.find((o) => o.id === o2!.id)?.status, "gap");
		assert.equal(afterFail.objectives.find((o) => o.id === o2!.id)?.misconception, "Confused closure");
		assert.equal(chatStore.getChatMeta!(failSkip.chat.id)?.practiceEnded, true);
		assert.equal(listUnitProblems(unit.id).find((p) => p.id === p1!.id)?.solvedCleanCount, 1);

		// Calling skip_challenge_passed on that failed sitting must be rejected even if a subsequent clean conclude occurs (A-5).
		const failGate = createPracticeGate({ chatId: failSkip.chat.id, chatStore });
		failGate.conclusions!.set("fc3", { toolCallId: "fc3", outcome: "solved", rung: "R0", retest: false, isSyntheticDismissal: false });
		const failTool = createSkipChallengePassedTool(
			{
				chatId: failSkip.chat.id,
				curriculumId: active.curriculum.id,
				unitId: unit.id,
				getMessages: () => chatStore.getChat(failSkip.chat.id)!.messages,
				getUnit: () => curriculumStore.getUnit(active.curriculum.id, unit.id),
				markSkippedVerified: () => { throw new Error("must not pass"); },
			},
			failGate,
		);
		const rejectedRes = await failTool.execute(
			"skp_bad",
			{ unitId: unit.id, evidence: [{ objectiveId: o2!.id, concludeToolCallId: "fc3", note: "Retry" }] },
			new AbortController().signal,
		);
		assert.match((rejectedRes.content[0] as { text: string }).text, /already recorded a missed or hinted problem/i);

		// 3B. Dismissed problem in a fresh Skip Challenge causes zero lockout (practiceEnded stays false).
		const cleanSkip = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "skip_challenge", resumeExisting: false });
		const t2 = Date.now() - 5_000;
		const dismissMsgs: LhMessage[] = [
			...chatStore.getChat(cleanSkip.chat.id)!.messages,
			makeAssistantToolCall("da1", "dismiss_conclude_1", PRACTICE_CONCLUDE_TOOL, { outcome: "dismissed", rung: null, retest: false, verdict: "" }, t2),
			makeToolResult("dtr1", "dismiss_conclude_1", PRACTICE_CONCLUDE_TOOL, {}, t2 + 1),
		];
		chatStore.saveMessages(cleanSkip.chat.id, dismissMsgs);
		assert.equal(chatStore.getChatMeta!(cleanSkip.chat.id)?.practiceEnded, false);

		// 3C. Clean conclude on remaining obj_2 caps at partial BEFORE skip_challenge_passed, then passes cleanly!
		const prePassMsgs: LhMessage[] = [
			...dismissMsgs,
			makeAssistantToolCall("pa1", "pc_o2", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [o2!.id], verdict: "Clean subgroup" }, t2 + 2),
			makeToolResult("ptr1", "pc_o2", PRACTICE_CONCLUDE_TOOL, {}, t2 + 3),
		];
		chatStore.saveMessages(cleanSkip.chat.id, prePassMsgs);
		syncCurriculumFromTurnEvent({ chatId: cleanSkip.chat.id, kind: "practice", record: chatStore.getChat(cleanSkip.chat.id)!, stamped: [], isAborted: false });
		// Even though both objectives are demonstrated, skip_challenge alone caps below solid until skip_challenge_passed!
		assert.equal(curriculumStore.getUnit(active.curriculum.id, unit.id)?.status, "partial");

		let passedObjectives: readonly CurriculumObjective[] | null = null;
		const passGate = createPracticeGate({ chatId: cleanSkip.chat.id, chatStore });
		const passTool = createSkipChallengePassedTool(
			{
				chatId: cleanSkip.chat.id,
				curriculumId: active.curriculum.id,
				unitId: unit.id,
				getMessages: () => chatStore.getChat(cleanSkip.chat.id)!.messages,
				getUnit: () => curriculumStore.getUnit(active.curriculum.id, unit.id),
				markSkippedVerified: (objs) => {
					passedObjectives = objs;
					curriculumStore.updateUnitProgress(active.curriculum.id, unit.id, {
						status: "skipped_verified",
						objectives: objs,
						diagnosticState: { lastOutcome: "solved", lastAssessedAt: new Date(t2 + 5).toISOString() },
						revisitStage: 1,
						revisitDueAt: new Date(t2 + 3 * 86_400_000).toISOString(),
						revisitFlaggedReason: null,
					});
				},
			},
			passGate,
		);
		const passRes = await passTool.execute(
			"tc_skp_ok",
			{ unitId: unit.id, evidence: [{ objectiveId: o2!.id, concludeToolCallId: "pc_o2", note: "Verified subgroup" }] },
			new AbortController().signal,
		);
		assert.match((passRes.content[0] as { text: string }).text, /Verified mastery recorded/);
		const o2Verified = passedObjectives!.find((o) => o.id === o2!.id)!;
		assert.equal(o2Verified.misconception, undefined);
		assert.ok(o2Verified.evidenceRefs?.includes("pc_o2"));
		assert.ok(o2Verified.lastAssessedAt);

		// Persist the skip_challenge_passed toolCall + toolResult in the chat transcript.
		const postPassMsgs: LhMessage[] = [
			...prePassMsgs,
			makeAssistantToolCall(
				"pa2",
				"tc_skp_ok",
				"skip_challenge_passed",
				{
					unitId: unit.id,
					evidence: [
						{ objectiveId: o1!.id, concludeToolCallId: "fc1", note: "Axioms verified" },
						{ objectiveId: o2!.id, concludeToolCallId: "pc_o2", note: "Subgroups verified" },
					],
				},
				t2 + 4,
			),
			makeToolResult("ptr2", "tc_skp_ok", "skip_challenge_passed", { unitId: unit.id }, t2 + 5),
		];
		chatStore.saveMessages(cleanSkip.chat.id, postPassMsgs);
		assert.equal(chatStore.getChatMeta!(cleanSkip.chat.id)?.practiceEnded, true);

		// 3D. Patch demotion stamps skipValidAfterMs -> cannot resurrect skipped_verified while retaining o1 & o2 credit (N3, A-5).
		const staged = stageCurriculumPatch(active.curriculum.id, {
			expectedRevision: 1,
			summary: "Add Lagrange theorem objective",
			operations: [{ op: "update_unit", slug: "groups", objectiveEdits: [{ action: "add", text: "Lagrange theorem" }] }],
		});
		assert.equal(staged.ok, true);
		const applied = resolvePendingCurriculumPatch(active.curriculum.id, "apply");
		const demoted = applied.units.find((u) => u.id === unit.id)!;
		assert.equal(demoted.status, "partial");
		assert.ok(typeof demoted.skipValidAfterMs === "number" && demoted.skipValidAfterMs > 0);
		assert.equal(demoted.revisitStage, 0);
		assert.equal(demoted.revisitDueAt, null);

		// Re-syncing after demotion must NOT resurrect skipped_verified, and MUST retain o1 & o2 demonstrated credit!
		syncCurriculumFromTurnEvent({ chatId: cleanSkip.chat.id, kind: "practice", record: chatStore.getChat(cleanSkip.chat.id)!, stamped: [], isAborted: false });
		const afterSync = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterSync.status, "partial");
		assert.equal(afterSync.objectives.find((o) => o.id === o1!.id)?.status, "demonstrated");
		assert.equal(afterSync.objectives.find((o) => o.id === o2!.id)?.status, "demonstrated");
		assert.equal(afterSync.objectives.length, 3);
	});
});

// ─── Group 4: Reset Cutoff & Manual Floor Durability (INV-04, A-2) ──────────

describe("CS-WS1 Group 4 — Reset Chat-Level Cutoff & Manual Floor Durability (INV-04, A-2)", () => {
	it("excludes pre-reset chats whole, zeroes diagnosticState & curriculum_problems, and preserves manual explored floor", () => {
		useIsolatedDataDir("cs-ws1-reset-");
		const draft = createDraftCurriculum({ title: "Number Theory", goal: "Primes" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Number Theory",
			goal: "Primes",
			units: [
				{
					slug: "divisibility",
					title: "Divisibility",
					objectives: ["Division algorithm"],
					problems: [{ label: "NT 1", title: "Euclid lemma", statement: "Prove it.", objectiveIndices: [1] }],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const prob = active.problemsByUnit![unit.id]![0]!;

		// Work problem in pre-reset Lesson AND solve in pre-reset Practice.
		const oldLesson = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "lesson" });
		const oldLessonMsgs: LhMessage[] = [
			...chatStore.getChat(oldLesson.chat.id)!.messages,
			makeAssistantToolCall("la1", "lq1", "quiz", { type: "check", nodeId: "n1", curriculumProblemId: prob.id, question: "Q?" }),
			makeToolResult("ltr1", "lq1", "quiz", { correct: true, dismissed: false, dontKnow: false }),
		];
		chatStore.saveMessages(oldLesson.chat.id, oldLessonMsgs);
		syncCurriculumFromTurnEvent({ chatId: oldLesson.chat.id, kind: "teach", record: chatStore.getChat(oldLesson.chat.id)!, stamped: [], isAborted: false });

		const oldPractice = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		const oldPracticeMsgs: LhMessage[] = [
			...chatStore.getChat(oldPractice.chat.id)!.messages,
			makeAssistantToolCall("pa1", "pp1", PRACTICE_PROBLEM_TOOL, { mode: "recall", statement: "S", modelSolution: "M", objectiveIds: [unit.objectives[0]!.id], curriculumProblemId: prob.id }),
			makeToolResult("ptr0", "pp1", PRACTICE_PROBLEM_TOOL, {}),
			makeAssistantToolCall("pa2", "pc1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [unit.objectives[0]!.id], verdict: "Done" }),
			makeToolResult("ptr1", "pc1", PRACTICE_CONCLUDE_TOOL, {}),
		];
		chatStore.saveMessages(oldPractice.chat.id, oldPracticeMsgs);
		syncCurriculumFromTurnEvent({ chatId: oldPractice.chat.id, kind: "practice", record: chatStore.getChat(oldPractice.chat.id)!, stamped: [], isAborted: false });

		assert.equal(curriculumStore.getUnit(active.curriculum.id, unit.id)?.status, "solid");
		assert.equal(listUnitProblems(unit.id)[0]!.usedInLesson, true);
		assert.equal(listUnitProblems(unit.id)[0]!.solvedCleanCount, 1);

		// Reset unit progress -> clears everything and stamps resetAtMs.
		const resetUnit = resetCurriculumUnitProgress(active.curriculum.id, unit.id);
		assert.equal(resetUnit.status, "not_started");
		assert.deepEqual(resetUnit.diagnosticState ?? {}, {});
		assert.ok(typeof resetUnit.resetAtMs === "number" && resetUnit.resetAtMs > 0);
		assert.equal(listUnitProblems(unit.id)[0]!.usedInLesson, false);
		assert.equal(listUnitProblems(unit.id)[0]!.attemptsCount, 0);
		assert.equal(listUnitProblems(unit.id)[0]!.solvedCleanCount, 0);

		// Re-syncing on old pre-reset chat must NOT resurrect progress or used_in_lesson!
		syncCurriculumFromTurnEvent({ chatId: oldPractice.chat.id, kind: "practice", record: chatStore.getChat(oldPractice.chat.id)!, stamped: [], isAborted: false });
		assert.equal(curriculumStore.getUnit(active.curriculum.id, unit.id)?.status, "not_started");
		assert.equal(listUnitProblems(unit.id)[0]!.usedInLesson, false);

		// Manual "explored" sets manualStatusFloor = 'explored', survives a new Lesson turn, and promotes to solid on clean Practice!
		const manuallyExplored = updateUnitManualProgress(active.curriculum.id, unit.id, { status: "explored" });
		assert.equal(manuallyExplored.manualStatusFloor, "explored");

		const newLesson = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "lesson", resumeExisting: true });
		assert.equal(newLesson.resumed, false, "Must never resume pre-reset lesson");
		chatStore.saveMessages(newLesson.chat.id, [
			...chatStore.getChat(newLesson.chat.id)!.messages,
			makeAssistantProse("nl1", "Let's recap divisibility."),
		]);
		syncCurriculumFromTurnEvent({ chatId: newLesson.chat.id, kind: "teach", record: chatStore.getChat(newLesson.chat.id)!, stamped: [], isAborted: false });
		assert.equal(curriculumStore.getUnit(active.curriculum.id, unit.id)?.status, "explored");
		assert.equal(listUnitProblems(unit.id)[0]!.usedInLesson, false, "Pre-reset lesson must not resurrect used_in_lesson");

		// Clean solve in post-reset Practice promotes explored -> solid cleanly.
		const newPractice = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		assert.equal(newPractice.resumed, false, "Must never resume pre-reset practice");
		const npTs = (resetUnit.resetAtMs ?? Date.now()) + 10;
		chatStore.saveMessages(newPractice.chat.id, [
			...chatStore.getChat(newPractice.chat.id)!.messages,
			makeAssistantToolCall("np1", "npc1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [unit.objectives[0]!.id], verdict: "Clean" }, npTs),
			makeToolResult("nptr1", "npc1", PRACTICE_CONCLUDE_TOOL, {}, npTs + 1),
		]);
		syncCurriculumFromTurnEvent({ chatId: newPractice.chat.id, kind: "practice", record: chatStore.getChat(newPractice.chat.id)!, stamped: [], isAborted: false });
		assert.equal(curriculumStore.getUnit(active.curriculum.id, unit.id)?.status, "solid");
	});
});

// ─── Group 5: Smart Resume Matrix (INV-05) ──────────────────────────────────

describe("CS-WS1 Group 5 — Smart Session Resume Matrix (INV-05, D7, N8)", () => {
	it("resumes 1/3 Practice & in-flight Skip, refuses ended/pre-reset/failed/stale-revisit, matches problemId, and returns 200/201 on start-skip-challenge", async () => {
		useIsolatedDataDir("cs-ws1-resume-");
		const draft = createDraftCurriculum({ title: "Combinatorics", goal: "Counting" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Combinatorics",
			goal: "Counting",
			units: [
				{
					slug: "bijections",
					title: "Bijections",
					objectives: ["O1", "O2", "O3"],
					problems: [
						{ label: "C1", title: "Stars and bars", statement: "Count tuples.", objectiveIndices: [1] },
						{ label: "C2", title: "Catalan", statement: "Count paths.", objectiveIndices: [2] },
					],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const [p1, p2] = active.problemsByUnit![unit.id]!;

		// 5A. Practice 1/3 concluded (not ended, unit not completed) -> RESUMES!
		const pr1 = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		chatStore.saveMessages(pr1.chat.id, [
			...chatStore.getChat(pr1.chat.id)!.messages,
			makeAssistantToolCall("a1", "c1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, objectiveIds: [unit.objectives[0]!.id], verdict: "1/3" }),
			makeToolResult("tr1", "c1", PRACTICE_CONCLUDE_TOOL, {}),
		]);
		const pr1Resume = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		assert.equal(pr1Resume.resumed, true);
		assert.equal(pr1Resume.chat.id, pr1.chat.id);

		// 5B. Ended Practice -> does NOT resume!
		chatStore.saveMessages(pr1.chat.id, [
			...chatStore.getChat(pr1.chat.id)!.messages,
			newUserMessage(END_SITTING_REQUEST_TEXT),
		]);
		const pr2Fresh = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
		assert.equal(pr2Fresh.resumed, false);
		assert.notEqual(pr2Fresh.chat.id, pr1.chat.id);

		// 5C. Focused problemId resumes while unconcluded, spawns new once concluded.
		const focusP1 = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice", problemId: p1!.id });
		const focusP1Again = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice", problemId: p1!.id });
		assert.equal(focusP1Again.resumed, true);
		assert.equal(focusP1Again.chat.id, focusP1.chat.id);
		chatStore.saveMessages(focusP1.chat.id, [
			...chatStore.getChat(focusP1.chat.id)!.messages,
			makeAssistantToolCall("fp1a", "fpp1", PRACTICE_PROBLEM_TOOL, { mode: "recall", statement: "S", modelSolution: "M", curriculumProblemId: p1!.id }),
			makeToolResult("fp1t", "fpp1", PRACTICE_PROBLEM_TOOL, {}),
			makeAssistantToolCall("fp1c", "fpc1", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, verdict: "Done" }),
			makeToolResult("fp1ct", "fpc1", PRACTICE_CONCLUDE_TOOL, {}),
		]);
		const focusP1New = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice", problemId: p1!.id });
		assert.equal(focusP1New.resumed, false);
		const focusP2 = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice", problemId: p2!.id });
		assert.equal(focusP2.resumed, false);

		// 5D. Skip Challenge route returns 201 on new, 200 on in-flight resume, 201 on { fresh: true }, and never resumes failed Skip!
		const rNew = await startSkipChallengeRoute(
			new Request("http://localhost/api/curricula/x/units/y/start-skip-challenge", { method: "POST" }),
			{ params: Promise.resolve({ id: active.curriculum.id, unitId: unit.id }) },
		);
		assert.equal(rNew.status, 201);
		const dNew = (await rNew.json()) as { chatId: string; resumed: boolean };
		assert.equal(dNew.resumed, false);

		const rRes = await startSkipChallengeRoute(
			new Request("http://localhost/api/curricula/x/units/y/start-skip-challenge", { method: "POST" }),
			{ params: Promise.resolve({ id: active.curriculum.id, unitId: unit.id }) },
		);
		assert.equal(rRes.status, 200);
		const dRes = (await rRes.json()) as { chatId: string; resumed: boolean };
		assert.equal(dRes.resumed, true);
		assert.equal(dRes.chatId, dNew.chatId);

		const rFresh = await startSkipChallengeRoute(
			new Request("http://localhost/api/curricula/x/units/y/start-skip-challenge", {
				method: "POST",
				body: JSON.stringify({ fresh: true }),
			}),
			{ params: Promise.resolve({ id: active.curriculum.id, unitId: unit.id }) },
		);
		assert.equal(rFresh.status, 201);
		const dFresh = (await rFresh.json()) as { chatId: string; resumed: boolean };
		assert.equal(dFresh.resumed, false);
		assert.notEqual(dFresh.chatId, dNew.chatId);

		// Record a failed conclude in dFresh -> must refuse resume!
		chatStore.saveMessages(dFresh.chatId, [
			...chatStore.getChat(dFresh.chatId)!.messages,
			makeAssistantToolCall("skfa", "skfc", PRACTICE_CONCLUDE_TOOL, { outcome: "solvedWithHints", rung: "R1", retest: false, verdict: "Hinted" }),
			makeToolResult("skft", "skfc", PRACTICE_CONCLUDE_TOOL, {}),
		]);
		const afterFailedSkip = findResumableUnitSession({
			unit,
			role: "skip_challenge",
			candidates: [
				{
					link: { curriculumId: active.curriculum.id, unitId: unit.id, chatId: dFresh.chatId, role: "skip_challenge", createdAt: "2026-12-20T00:00:00.000Z" },
					messages: chatStore.getChat(dFresh.chatId)!.messages,
				},
			],
		});
		assert.equal(afterFailedSkip, null);

		// 5E. Stale pre-revisit Practice sitting on a solid unit with revisit due -> refused!
		const dueMs = Date.parse("2026-06-10T00:00:00.000Z");
		const staleUnit = makeUnitFixture({
			id: "u_rev",
			slug: "rev",
			title: "Rev",
			status: "solid",
			revisitDueAt: new Date(dueMs).toISOString(),
		});
		const staleCandidate = findResumableUnitSession({
			unit: staleUnit,
			role: "practice",
			spacedRevisitsEnabled: true,
			nowMs: dueMs + 3_600_000,
			candidates: [
				{
					link: { curriculumId: "c1", unitId: "u_rev", chatId: "old_pr", role: "practice", createdAt: "2026-06-07T00:00:00.000Z" },
					messages: [
						makeAssistantToolCall("old_a", "old_c", PRACTICE_CONCLUDE_TOOL, { outcome: "solved", rung: "R0", retest: false, verdict: "Old solve" }, dueMs - 3 * 86_400_000),
						makeToolResult("old_tr", "old_c", PRACTICE_CONCLUDE_TOOL, {}, dueMs - 3 * 86_400_000),
					],
				},
			],
		});
		assert.equal(staleCandidate, null);
	});
});

// ─── Group 6: Plan Position & Full SSR Parity Sweep (INV-06, INV-07, A-6) ───

describe("CS-WS1 Group 6 — Plan Position, Backfill Monotonicity & Tail-First SSR Parity (INV-06, INV-07, A-6)", () => {
	it("preserves monotonic cursor on retroactive record_lesson_evidence, preserves established in plan-blocks, and matches full history across EVERY slice cut startIdx in [0, L)", () => {
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "n_est", title: "Established Foundation", established: true },
				{ id: "n_1", title: "Part 1" },
				{ id: "n_2", title: "Part 2" },
				{ id: "n_3", title: "Part 3 (Sink)" },
			],
			edges: [
				{ from: "n_est", to: "n_1" },
				{ from: "n_1", to: "n_2" },
				{ from: "n_2", to: "n_3" },
			],
		};

		// 6A. plan-blocks.ts preserves "established" on foundation roots (D8).
		const initCall: LhMessage[] = [
			makeAssistantToolCall("pi_a", "tc_pi", "plan_init", { mermaid: "graph TD\n n_est --> n_1" }, 10),
			makeToolResult("pi_r", "tc_pi", "plan_init", { ok: true, tree: tree as unknown as JsonObject }, 11),
		];
		const blocks = planBlocksFor([], initCall, tree, initCall);
		assert.equal(blocks.length, 1);
		const blockData = (blocks[0] as { details?: { block?: { nodes?: Array<{ id: string; status: string }> } } }).details?.block;
		assert.equal(blockData?.nodes?.find((n) => n.id === "n_est")?.status, "established");

		// 6B. Build a 30-message Lesson exercising established roots, quiz, explain + awaiting_followup + record_explanation_grade,
		// retroactive record_lesson_evidence, explicit revisit quiz, and final sink verification.
		const messages: LhMessage[] = [
			...initCall,
			newUserMessage("Ready to learn!"),
			makeAssistantProse("p1", "Let's start with Part 1."),
			makeAssistantToolCall("a_q1", "tc_q1", "quiz", { type: "check", nodeId: "n_1", question: "Check 1" }, 20),
			makeToolResult("r_q1", "tc_q1", "quiz", { correct: false, dismissed: false, dontKnow: false }, 21),
			newUserMessage("Oops, let me retry."),
			makeAssistantToolCall("a_q1b", "tc_q1b", "quiz", { type: "check", nodeId: "n_1", question: "Check 1b" }, 22),
			makeToolResult("r_q1b", "tc_q1b", "quiz", { correct: true, dismissed: false, dontKnow: false }, 23),
			makeAssistantProse("p2", "Nice! Moving to Part 2."),
			newUserMessage("Tell me about Part 2."),
			makeAssistantToolCall("a_ex2", "tc_ex2", "explain", { type: "check", nodeId: "n_2", question: "Explain Part 2" }, 30),
			makeToolResult("r_ex2", "tc_ex2", "explain", { text: "Because of conservation laws.", dismissed: false, dontKnow: false }, 31),
			makeAssistantToolCall("a_gr2", "tc_gr2", "record_explanation_grade", { toolCallId: "tc_ex2", passed: false, misconception: "Too vague" }, 32, "Not quite — let's sharpen that."),
			makeToolResult("r_gr2", "tc_gr2", "record_explanation_grade", { ok: true }, 33),
			newUserMessage("Ah! Here is the sharper explanation."),
			makeAssistantToolCall("a_ex2b", "tc_ex2b", "explain", { type: "check", nodeId: "n_2", question: "Explain Part 2 cleanly" }, 34),
			makeToolResult("r_ex2b", "tc_ex2b", "explain", { text: "Full invariant derivation.", dismissed: false, dontKnow: false }, 35),
			makeAssistantToolCall("a_gr2b", "tc_gr2b", "record_explanation_grade", { toolCallId: "tc_ex2b", passed: true }, 36, "Exactly right!"),
			makeToolResult("r_gr2b", "tc_gr2b", "record_explanation_grade", { ok: true }, 37),
			// Retroactive record_lesson_evidence on n_1 must NOT pull cursor backwards from n_2!
			makeAssistantToolCall("a_ev1", "tc_ev1", "record_lesson_evidence", { nodeId: "n_1", status: "demonstrated", evidenceSummary: "Bookkeeping" }, 38),
			makeToolResult("r_ev1", "tc_ev1", "record_lesson_evidence", { ok: true }, 39),
		];

		// Verify monotonic backfill rule mid-lesson (cursor stays at n_2, not pulled back to n_1).
		const midPos = computePlanPosition(tree, messages);
		assert.equal(midPos.complete, false);
		assert.equal(midPos.current, "n_2");
		assert.equal(midPos.displayIndex, 3);

		// Explicit quiz on earlier node n_1 DOES move cursor honestly, then advance to sink n_3 and finish.
		messages.push(
			makeAssistantToolCall("a_q1_rev", "tc_q1_rev", "quiz", { type: "check", nodeId: "n_1", question: "Quick revisit" }, 40),
			makeToolResult("r_q1_rev", "tc_q1_rev", "quiz", { correct: true, dismissed: false, dontKnow: false }, 41),
		);
		assert.equal(computePlanPosition(tree, messages).current, "n_1");

		messages.push(
			newUserMessage("Now let's finish Part 3!"),
			makeAssistantToolCall("a_ex3", "tc_ex3", "explain", { type: "check", nodeId: "n_3", question: "Synthesize Part 3" }, 50),
			makeToolResult("r_ex3", "tc_ex3", "explain", { text: "Complete synthesis.", dismissed: false, dontKnow: false }, 51),
			makeAssistantProse("p_final", "Spot on — you have mastered the full arc.", 52),
			makeAssistantToolCall("a_ev_retro", "tc_ev_retro", "record_lesson_evidence", { nodeId: "n_1", status: "demonstrated", evidenceSummary: "Final bookkeeping" }, 53),
			makeToolResult("r_ev_retro", "tc_ev_retro", "record_lesson_evidence", { ok: true }, 54),
		);
		assert.equal(messages.length, 30);

		const full = computePlanPosition(tree, messages);
		assert.equal(full.complete, true);
		assert.equal(full.current, null);
		assert.equal(full.displayIndex, 4);
		assert.equal(full.total, 4);

		// Sweep EVERY slice cut startIdx ∈ [0, 30) and assert bit-for-bit parity with full history!
		for (let startIdx = 0; startIdx < messages.length; startIdx++) {
			const prefixSeed = computePlanPrefixSeed(tree, messages, startIdx);
			const sliced = computePlanPosition(tree, messages.slice(startIdx), prefixSeed);
			assert.equal(sliced.complete, full.complete, `complete mismatch at startIdx=${startIdx}`);
			assert.equal(sliced.current, full.current, `current mismatch at startIdx=${startIdx}`);
			assert.equal(sliced.displayIndex, full.displayIndex, `displayIndex mismatch at startIdx=${startIdx}`);
			assert.equal(sliced.total, full.total, `total mismatch at startIdx=${startIdx}`);
			assert.equal(sliced.maxTopoIndex, full.maxTopoIndex, `maxTopoIndex mismatch at startIdx=${startIdx}`);
			assert.deepEqual(sliced.nodeStates, full.nodeStates, `nodeStates mismatch at startIdx=${startIdx}`);
			assert.deepEqual([...sliced.visited].sort(), [...full.visited].sort(), `visited mismatch at startIdx=${startIdx}`);
			assert.deepEqual([...sliced.established].sort(), [...full.established].sort(), `established mismatch at startIdx=${startIdx}`);
		}
	});
});

// ─── Group 7: pickPrimaryFocusUnitId() (OD-2, A-1) & Explored Counts ────────

describe("CS-WS1 Group 7 — pickPrimaryFocusUnitId (OD-2, A-1) & Honest Explored Counts", () => {
	it("keeps 0/3 explored on Desk Slip until 1.2 starts, promotes 1/3 explored to Precedence 1, and tracks exploredOnlyUnits & FolioChapter.exploredCount", () => {
		const u1Cold = makeUnitFixture({ id: "u1", slug: "step-1", title: "Step 1", orderIndex: 0, status: "explored" });
		const u2NotStarted = makeUnitFixture({ id: "u2", slug: "step-2", title: "Step 2", orderIndex: 1, prereqIds: ["u1"], status: "not_started" });
		const u2InProgress = { ...u2NotStarted, status: "in_progress" as const };

		// 0/3 explored stays Desk Slip when 1.2 is not_started (Precedence 3 beats Precedence 5).
		assert.equal(
			pickPrimaryFocusUnitId({ units: [u1Cold, u2NotStarted], upNextUnitIds: computeUpNextUnitIds([u1Cold, u2NotStarted]) }),
			"u1",
		);
		// Once learner starts 1.2 (in_progress), Precedence 1 beats 0/3 explored (Precedence 3).
		assert.equal(
			pickPrimaryFocusUnitId({ units: [u1Cold, u2InProgress], upNextUnitIds: computeUpNextUnitIds([u1Cold, u2InProgress]) }),
			"u2",
		);
		// 1/3 explored stays Precedence 1 EVEN IF 1.2 is peeked (in_progress) (A-1)!
		const u1Warm: CurriculumUnit = {
			...u1Cold,
			objectives: [
				{ id: "o1", text: "O1", status: "demonstrated" },
				{ id: "o2", text: "O2", status: "unassessed" },
				{ id: "o3", text: "O3", status: "unassessed" },
			],
		};
		assert.equal(
			pickPrimaryFocusUnitId({ units: [u1Warm, u2InProgress], upNextUnitIds: computeUpNextUnitIds([u1Warm, u2InProgress]) }),
			"u1",
		);

		// Timed revisits strictly ignored on incomplete units.
		const uIncompletePastDue = makeUnitFixture({
			id: "u_inc",
			slug: "inc",
			title: "Inc",
			orderIndex: 0,
			status: "partial",
			revisitDueAt: "2020-01-01T00:00:00.000Z",
			revisitStage: 1,
		});
		const layout = computeCurriculumFolioLayout({
			milestones: [{ id: "m1", title: "Ch 1", orderIndex: 0 }],
			units: [u1Cold, u2NotStarted, { ...uIncompletePastDue, id: "u3", slug: "u3", orderIndex: 2, status: "solid" }],
			spacedRevisitsEnabled: true,
		});
		assert.equal(layout.chapters[0]!.exploredCount, 1);
		assert.equal(layout.chapters[0]!.completedCount, 1);
		assert.equal(formatCurriculumProgressCount(0, 6, 0), "0 of 6 solid");
		assert.equal(formatCurriculumProgressCount(0, 6, 1), "0 of 6 solid · 1 explored");

		// Verify listCurricula() exploredOnlyUnits strictly counts status === "explored".
		useIsolatedDataDir("cs-ws1-explored-only-");
		const curr = createDraftCurriculum({ title: "Counts", goal: "Verify" });
		proposeDraftStructure(curr.curriculum.id, {
			title: "Counts",
			goal: "Verify",
			units: [
				{ slug: "s1", title: "S1", objectives: ["O1"] },
				{ slug: "s2", title: "S2", objectives: ["O2"] },
			],
		});
		const act = activateDraftCurriculum(curr.curriculum.id);
		updateUnitManualProgress(curr.curriculum.id, act.units[0]!.id, { status: "solid" });
		updateUnitManualProgress(curr.curriculum.id, act.units[1]!.id, { status: "explored" });
		const summary = curriculumStore.listCurricula().find((c) => c.id === curr.curriculum.id)!;
		assert.equal(summary.completedUnits, 1);
		assert.equal(summary.exploredOnlyUnits, 1);
		assert.equal(summary.exploredUnits, 2);
	});
});

// ─── Group 8: Compiler, Inline Labels & Multi-Objective Sky Evidence ────────

describe("CS-WS1 Group 8 — Compiler Pages, Section Counts, Inline Labels & Multi-Objective Sky Evidence", () => {
	it("derives chunk-authoritative pages over LLM p.1, refreshes detected_problem_count, fills blank inline labels, and preserves multi-objective Sky evidence", async () => {
		useIsolatedDataDir("cs-ws1-compiler-sky-");

		// 8A. Chunk-authoritative pageStart/pageEnd beats LLM hallucinated pageStart: 1 (D1, N9).
		const fakeStream = (() => {
			const msg: AssistantMessage = {
				role: "assistant",
				...STAMPS,
				stopReason: "toolUse",
				timestamp: Date.now(),
				content: [
					{
						type: "toolCall",
						id: "tc_sub",
						name: "submit_window_compilation",
						arguments: {
							sectionSummaries: [{ sectionId: "s1", summary: "Weighing exercises." }],
							problems: [
								{
									sectionId: "s1",
									kind: "exercise",
									label: "Ex. 7",
									title: "Fake coin in 12",
									gist: "Find fake coin in 3 weighings.",
									pageStart: 1,
									pageEnd: 1,
									chunkStart: 14,
									chunkEnd: 15,
								},
							],
						},
					},
				],
			};
			return {
				async *[Symbol.asyncIterator]() {
					yield { type: "done", reason: "toolUse", message: msg };
				},
				result: async () => msg,
			};
		}) as never;

		const compiled = await runCorpusWindowCompiler({
			sourceTitle: "Weighing",
			slices: [
				{
					section: {
						id: "sec1",
						corpusSourceId: "csrc_test",
						sectionId: "s1",
						parentSectionId: null,
						orderIndex: 0,
						depth: 1,
						title: "Exercises",
						sectionKind: "problem-set",
						filePath: null,
						pageStart: 1,
						pageEnd: 5,
						chunkStart: 0,
						chunkEnd: 16,
						tokenEstimate: 2000,
						detectedProblemCount: 0,
						summary: null,
						notes: {},
					},
					chunks: [
						{ chunkIndex: 14, pageStart: 3, pageEnd: 4, text: "Ex. 7 setup" },
						{ chunkIndex: 15, pageStart: 4, pageEnd: 5, text: "Ex. 7 continuation" },
					],
				},
			],
			engine: {
				model: { api: "faux", provider: "deepseek", id: "deepseek-flash", contextWindow: 128_000, input: ["text"] } as never,
				level: "off",
				streamFn: fakeStream,
			},
		});
		assert.equal(compiled.problems[0]!.pageStart, 3);
		assert.equal(compiled.problems[0]!.pageEnd, 5);

		// 8B. commitCompiledWindowTx() refreshes corpus_sections.detected_problem_count (N11).
		const src = curriculumStore.createCorpusSource({
			title: "Weighing",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 500,
		});
		withDb((db) =>
			withTransaction(db, () => {
				db.prepare(
					`INSERT INTO corpus_sections (id, corpus_source_id, section_id, order_index, depth, title, section_kind, chunk_start, chunk_end, detected_problem_count)
					 VALUES ('srow_1', ?, 's1', 0, 1, 'Exercises', 'problem-set', 0, 5, 0)`,
				).run(src.id);
				db.prepare(
					`INSERT INTO corpus_source_dossiers (corpus_source_id, content_fp, compile_status, updated_at)
					 VALUES (?, 'fp1', 'running', ?)`,
				).run(src.id, new Date().toISOString());
				commitCompiledWindowTx(db, {
					corpusSourceId: src.id,
					sectionUpdates: [{ sectionId: "s1", summary: "Summary", notes: {} }],
					windowSectionIds: ["s1"],
					problems: [
						{ sectionId: "s1", orderIndex: 0, kind: "exercise", label: "Ex. 1", title: "One", gist: "G1" },
						{ sectionId: "s1", orderIndex: 1, kind: "exercise", label: "Ex. 2", title: "Two", gist: "G2" },
					],
				});
			}),
		);
		assert.equal(getCorpusSection(src.id, "s1")?.detectedProblemCount, 2);

		// 8C. hydrateUnitProblemInputs() fills blank inline labels via extractAuthorLabelFromTitle() (D3).
		const hydrated = hydrateUnitProblemInputs({
			curriculumId: "c1",
			unitId: "u1",
			unitSlug: "dynamics",
			problems: [
				{ title: "Morin Problem 4.17 — Up and down an incline", statement: "Find time ratio." },
			],
			attachedSources: [],
			nowIso: new Date().toISOString(),
		});
		assert.equal(hydrated.errors.length, 0);
		assert.equal(hydrated.problems[0]!.label, "Morin Problem 4.17");

		// 8D. Multi-objective sky_node_evidence persists objective_ids_json without dedupe collision (N6),
		// MAX_FALLBACK_STARS === 6, and unit_fallback is suppressed when check's nodeId already has direct/segment rows (D6).
		assert.equal(MAX_FALLBACK_STARS, 6);
		const chat = chatStore.createChat("Sky Evidence Chat", "teach");
		const inserted = recordSkyEvidenceBatch([
			{
				nodeId: "star_multi",
				chatId: chat.id,
				toolCallId: "tc_multi",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "solved",
				objectiveIds: ["obj_1", "obj_2"],
				curriculumId: "c1",
				unitId: "u_sky",
				createdAt: new Date().toISOString(),
			},
		]);
		assert.equal(inserted, 1);
		assert.deepEqual(listUnitSkyNodesForObjectives("u_sky", ["obj_1"]), ["star_multi"]);
		assert.deepEqual(listUnitSkyNodesForObjectives("u_sky", ["obj_2"]), ["star_multi"]);

		const tenStars = Array.from({ length: 10 }, (_, i) => `star_${i + 1}`);
		const attrMsgs: LhMessage[] = [
			makeAssistantToolCall("am1", "tc_dir", "quiz", { type: "check", nodeId: "plan_a", question: "About [sky:star_1]" }, 100),
			makeAssistantToolCall("am2", "tc_sup", "quiz", { type: "check", nodeId: "plan_a", question: "No sky ref on same node" }, 101),
			makeAssistantToolCall("am3", "tc_fb", "quiz", { type: "check", nodeId: "plan_b", question: "No sky ref on fresh node" }, 102),
		];
		const attributed = attributeLessonChecksToSkyNodes({
			chatId: chat.id,
			messages: attrMsgs,
			checks: [
				{ toolCallId: "tc_dir", toolName: "quiz", nodeId: "plan_a", objectiveIds: ["obj_1", "obj_2"], passed: true, misconception: null, atMs: 100, msgIndex: 0, contextText: "About [sky:star_1]" },
				{ toolCallId: "tc_sup", toolName: "quiz", nodeId: "plan_a", objectiveIds: ["obj_1"], passed: true, misconception: null, atMs: 101, msgIndex: 1, contextText: "No sky ref" },
				{ toolCallId: "tc_fb", toolName: "quiz", nodeId: "plan_b", objectiveIds: ["obj_3"], passed: true, misconception: null, atMs: 102, msgIndex: 2, contextText: "No sky ref" },
			],
			chatGraphNodes: [],
			unitSkyNodeIds: tenStars,
		});
		const dirRows = attributed.filter((r) => r.toolCallId === "tc_dir");
		const supRows = attributed.filter((r) => r.toolCallId === "tc_sup");
		const fbRows = attributed.filter((r) => r.toolCallId === "tc_fb");
		assert.equal(dirRows.length, 1);
		assert.deepEqual(dirRows[0]!.objectiveIds, ["obj_1", "obj_2"]);
		assert.equal(supRows.length, 0, "unit_fallback must be suppressed when plan nodeId already has direct/segment rows");
		assert.equal(fbRows.length, 6, "unit_fallback must cap at MAX_FALLBACK_STARS === 6");
	});
});
