/**
 * Workstream 5 Gates 1 & 2 — Synthetic `v8 → v11` Backfill,
 * Zero-Race Commutative Sky Evidence Sync (`P-22`), 3-Tier Provenance Precision,
 * Deletion/Merge Hygiene, and Epistemic Two-Plane Purity (`P-23`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	attributeLessonChecksToSkyNodes,
	collectLessonCheckOutcomes,
	newUserMessage,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	CURRENT_DB_SCHEMA_VERSION,
	closeWorkbenchDbsUnder,
	withDb,
} from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { graphStore } from "../src/store/graph.ts";
import {
	getSkyEvidenceSummaries,
	recordSkyEvidenceBatch,
} from "../src/store/sky-evidence.ts";
import { skyTools } from "../src/agent/tools/graph.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	getCurriculumSnapshot,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
} from "../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { deleteGraphNode, mergeGraphNodes } from "../src/server/graph.ts";
import {
	reconcileSkyEvidenceForChat,
	reconcileSkyEvidenceForUnit,
} from "../src/server/sky-evidence-sync.ts";
import { SYNTH_V8_IDS, seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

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

function makeQuizResult(
	id: string,
	toolCallId: string,
	correct: boolean,
	timestamp: number,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName: "quiz",
		content: [{ type: "text", text: correct ? "Right" : "Wrong" }],
		details: { selected: [0], correct, dismissed: false, dontKnow: false },
		isError: false,
		timestamp,
	} as ToolResultMessage & { id: string };
}

describe("WS-5 Gate 1 — Synthetic v8 -> v11 Migration & Backfill", () => {
	it("migrates synthetic v8 fixture to v13 with 0 FK errors and backfills sky_node_evidence across Unit 3.1 and standalone Binary Search", () => {
		const isoDir = makeTempDir("lh-ws5-synth-v11-");
		seedSyntheticV8Fixture(isoDir);

		// Confirm pre-migration v8 DB had 0 sky_node_evidence rows.
		const before = new DatabaseSync(path.join(isoDir, "workbench.db"));
		const preVer = Number((before.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
		assert.equal(preVer, 8);
		const preEvCount = Number(
			(before.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence`).get() as { n: number }).n,
		);
		assert.equal(preEvCount, 0, "Synthetic v8 fixture starts with 0 sky_node_evidence rows");
		before.close();

		// Open via withDb to trigger v8 -> v9 -> v10 -> v11 -> v12 -> v13 migration & backfill.
		withDb((db) => {
			const postVer = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(postVer, CURRENT_DB_SCHEMA_VERSION);
			assert.equal(postVer, 13);

			const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
			assert.equal(fkIssues.length, 0, `Unexpected FK violations: ${JSON.stringify(fkIssues)}`);

			const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string };
			assert.equal(integrity.integrity_check, "ok");

			// Verify v11 columns & indexes
			const evCols = new Set(
				(db.prepare(`PRAGMA table_info(sky_node_evidence)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			assert.ok(evCols.has("attribution_kind"), "sky_node_evidence.attribution_kind must exist");

			const extCols = new Set(
				(db.prepare(`PRAGMA table_info(chat_extraction_usage)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			assert.ok(extCols.has("outcome"), "chat_extraction_usage.outcome must exist");
			assert.ok(extCols.has("error"), "chat_extraction_usage.error must exist");

			const indexes = new Set(
				(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as Array<{ name: string }>).map(
					(r) => r.name,
				),
			);
			assert.ok(indexes.has("idx_sky_evidence_dedupe"), "idx_sky_evidence_dedupe must exist");
			assert.ok(indexes.has("idx_sky_evidence_unit"), "idx_sky_evidence_unit must exist");

			// Backfill verification: Unit 3.1 AND standalone Binary Search both gain real evidence!
			const totalEv = Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence`).get() as { n: number }).n,
			);
			assert.ok(totalEv > 0, `Expected >0 backfilled sky_node_evidence rows, got ${totalEv}`);

			const unit31Count = Number(
				(
					db
						.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence WHERE chat_id = ?`)
						.get(SYNTH_V8_IDS.chats.unit31Lesson) as { n: number }
				).n,
			);
			const binarySearchCount = Number(
				(
					db
						.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence WHERE chat_id = ?`)
						.get(SYNTH_V8_IDS.chats.binarySearchLesson) as { n: number }
				).n,
			);
			assert.ok(unit31Count > 0, `Expected Unit 3.1 backfilled evidence, got ${unit31Count}`);
			assert.ok(binarySearchCount > 0, `Expected standalone Binary Search backfilled evidence, got ${binarySearchCount}`);

			// Every backfilled lesson check must use source_kind='lesson_check' (epistemic purity).
			const unit31PracticeRows = Number(
				(
					db
						.prepare(
							`SELECT COUNT(*) AS n FROM sky_node_evidence
							 WHERE chat_id = ? AND source_kind != 'lesson_check'`,
						)
						.get(SYNTH_V8_IDS.chats.unit31Lesson) as { n: number }
				).n,
			);
			assert.equal(unit31PracticeRows, 0);
		}, isoDir);
	});
});

describe("WS-5 Gate 1 — Commutativity, 3-Tier Provenance Precision, Snapshot/Patch Sync & Delete/Merge Hygiene", () => {
	it("produces bit-identical sky_node_evidence for Check->Extract vs Extract->Check and inserts 0 duplicates on 5x re-runs", () => {
		const runOrder = (order: "check-first" | "extract-first") => {
			useIsolatedDataDir(`lh-ws5-comm-${order}-`);
			const created = createDraftCurriculum({ title: "Mechanics", goal: "Forces" });
			proposeDraftStructure(created.curriculum.id, {
				title: "Mechanics",
				goal: "Forces",
				units: [
					{
						slug: "newtons-laws",
						title: "Newton's Laws",
						objectives: ["Explain inertia", "Draw honest FBDs"],
					},
				],
			});
			const act = activateDraftCurriculum(created.curriculum.id);
			const unit = act.units[0]!;
			const lesson = startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "lesson" });
			const tree: PlanTree = {
				version: 1,
				nodes: [
					{ id: "inertia", title: "Inertia", objectiveIds: [unit.objectives[0]!.id] },
					{ id: "fbds", title: "Honest FBDs", objectiveIds: [unit.objectives[1]!.id] },
				],
				edges: [{ from: "inertia", to: "fbds" }],
			};
			chatStore.saveTree(lesson.chat.id, tree);
			const t0 = Date.parse("2026-12-24T11:00:00.000Z");
			const msgs: LhMessage[] = [
				newUserMessage("Teach me Newton's laws"),
				makeAssistant("m_n1_teach", [{ type: "text", text: "Inertia keeps velocity constant when net force is zero." }], t0),
				makeAssistant(
					"m_n1_check",
					[{ type: "toolCall", id: "tc_q1", name: "quiz", arguments: { type: "check", nodeId: "inertia", question: "What does zero net force imply?" } }],
					t0 + 1_000,
				),
				makeQuizResult("m_n1_res", "tc_q1", true, t0 + 2_000),
				makeAssistant("m_n4_teach", [{ type: "text", text: "A Free-Body Diagram includes ONLY forces acting on the chosen body." }], t0 + 3_000),
				makeAssistant(
					"m_n4_check",
					[{ type: "toolCall", id: "tc_q4", name: "quiz", arguments: { type: "check", nodeId: "fbds", question: "Include ma on an FBD?" } }],
					t0 + 4_000,
				),
				makeQuizResult("m_n4_res", "tc_q4", false, t0 + 5_000),
			];
			chatStore.saveMessages(lesson.chat.id, msgs);

			const doCheckSync = () => {
				syncCurriculumFromTurnEvent({
					chatId: lesson.chat.id,
					kind: "teach",
					record: chatStore.getChat(lesson.chat.id)!,
					stamped: msgs,
					isAborted: false,
				});
			};

			const doAsyncExtractMerge = () => {
				graphStore.appendNode({
					id: "n_inertia",
					name: "Law of Inertia",
					statement: "A body maintains constant velocity iff net external force is zero.",
					aliases: [],
					createdAt: new Date(t0 + 10_000).toISOString(),
					provenance: [{ chatId: lesson.chat.id, messageId: "m_n1_teach" }],
				});
				graphStore.appendNode({
					id: "n_fbd",
					name: "Free-Body Diagram Isolation",
					statement: "An FBD includes only external forces acting on the isolated body, never ma.",
					aliases: [],
					createdAt: new Date(t0 + 10_000).toISOString(),
					provenance: [{ chatId: lesson.chat.id, messageId: "m_n4_teach" }],
				});
				curriculumStore.updateUnitProgress(act.curriculum.id, unit.id, {
					skyNodeIds: ["n_inertia", "n_fbd"],
				});
				reconcileSkyEvidenceForChat(lesson.chat.id);
				reconcileSkyEvidenceForUnit(act.curriculum.id, unit.id);
			};

			if (order === "check-first") {
				doCheckSync();
				doAsyncExtractMerge();
			} else {
				doAsyncExtractMerge();
				doCheckSync();
			}

			// Re-run reconciler 5x -> MUST insert 0 duplicate rows!
			for (let i = 0; i < 5; i++) {
				assert.equal(reconcileSkyEvidenceForChat(lesson.chat.id), 0);
			}

			return withDb((db) =>
				db
					.prepare(
						`SELECT node_id, tool_call_id, source_kind, attribution_kind, outcome, rung, miss_class, misconception
						 FROM sky_node_evidence
						 ORDER BY node_id ASC, tool_call_id ASC`,
					)
					.all(),
			);
		};

		const rowsCheckFirst = runOrder("check-first");
		const rowsExtractFirst = runOrder("extract-first");

		assert.deepEqual(rowsCheckFirst, rowsExtractFirst, "Check->Extract and Extract->Check must produce bit-identical rows");
		assert.equal(rowsCheckFirst.length, 2, "Node 1 check attributes strictly to n_inertia, Node 4 miss attributes strictly to n_fbd");
		const fbdRow = rowsCheckFirst.find((r) => (r as { node_id: string }).node_id === "n_fbd") as Record<string, unknown>;
		const inertiaRow = rowsCheckFirst.find((r) => (r as { node_id: string }).node_id === "n_inertia") as Record<string, unknown>;
		assert.equal(fbdRow.attribution_kind, "segment");
		assert.equal(fbdRow.outcome, "missed");
		assert.equal(inertiaRow.attribution_kind, "segment");
		assert.equal(inertiaRow.outcome, "solved");
	});

	it("attributes standalone Lessons via Tier 1/2, reconciles on getCurriculumSnapshot read-backfill & patch skyNodeIds, and cleans up on delete/merge", () => {
		useIsolatedDataDir("lh-ws5-standalone-del-");

		// 1. Standalone Lesson (not linked to any curriculum) gets Tier-1 & Tier-2 sky_node_evidence!
		const standalone = chatStore.createChat("Binary Search Lesson", "teach");
		const t0 = Date.parse("2026-12-24T12:00:00.000Z");
		graphStore.appendNode({
			id: "n_loop_inv",
			name: "Loop Invariant",
			statement: "Maintain target in [lo, hi].",
			aliases: [],
			createdAt: new Date(t0).toISOString(),
			provenance: [{ chatId: standalone.id, messageId: "bs_teach_1" }],
		});
		graphStore.appendNode({
			id: "n_mid_overflow",
			name: "Midpoint Overflow Avoidance",
			statement: "Compute lo + (hi - lo) / 2.",
			aliases: [],
			createdAt: new Date(t0).toISOString(),
			provenance: [{ chatId: standalone.id, messageId: "bs_teach_2" }],
		});
		const bsMsgs: LhMessage[] = [
			newUserMessage("Teach me binary search"),
			makeAssistant("bs_teach_1", [{ type: "text", text: "Keep [sky:n_loop_inv] true at every step." }], t0),
			makeAssistant(
				"bs_q1",
				[{ type: "toolCall", id: "tc_bs1", name: "quiz", arguments: { type: "check", nodeId: "inv", question: "Invariant check?" } }],
				t0 + 1000,
			),
			makeQuizResult("bs_r1", "tc_bs1", true, t0 + 2000),
			makeAssistant("bs_teach_2", [{ type: "text", text: "Avoid signed overflow in midpoint computation." }], t0 + 3000),
			makeAssistant(
				"bs_q2",
				[{ type: "toolCall", id: "tc_bs2", name: "quiz", arguments: { type: "check", nodeId: "ovf", question: "Why lo + (hi-lo)/2?" } }],
				t0 + 4000,
			),
			makeQuizResult("bs_r2", "tc_bs2", true, t0 + 5000),
		];
		chatStore.saveMessages(standalone.id, bsMsgs);
		const inserted = reconcileSkyEvidenceForChat(standalone.id);
		assert.equal(inserted, 2);

		const standaloneRows = withDb((db) =>
			db
				.prepare(`SELECT node_id, attribution_kind FROM sky_node_evidence WHERE chat_id = ? ORDER BY node_id`)
				.all(standalone.id) as Array<{ node_id: string; attribution_kind: string }>,
		);
		assert.deepEqual(
			standaloneRows.map((r) => ({ node_id: r.node_id, attribution_kind: r.attribution_kind })),
			[
				{ node_id: "n_loop_inv", attribution_kind: "direct" },
				{ node_id: "n_mid_overflow", attribution_kind: "segment" },
			],
		);

		// 2. Deleting a Sky star purges its sky_node_evidence rows!
		const delRes = deleteGraphNode("n_mid_overflow");
		assert.equal(delRes.ok, true);
		const afterDelCount = withDb((db) =>
			Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence WHERE node_id = 'n_mid_overflow'`).get() as { n: number }).n,
			),
		);
		assert.equal(afterDelCount, 0, "deleteGraphNode must purge orphaned sky_node_evidence rows");

		// 3. Merging two Sky stars remaps & deduplicates evidence without double-counting!
		graphStore.appendNode({
			id: "n_loop_dup",
			name: "Binary Search Interval Invariant",
			statement: "Target remains in [lo, hi].",
			aliases: [],
			createdAt: new Date(t0 + 6000).toISOString(),
			provenance: [{ chatId: standalone.id, messageId: "bs_teach_1" }],
		});
		recordSkyEvidenceBatch([
			{
				nodeId: "n_loop_dup",
				chatId: standalone.id,
				toolCallId: "tc_bs1",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "solved",
				rung: "R0",
				createdAt: new Date(t0 + 2000).toISOString(),
			},
			{
				nodeId: "n_loop_dup",
				chatId: standalone.id,
				toolCallId: "tc_extra_p",
				sourceKind: "practice_conclude",
				attributionKind: "direct",
				outcome: "solved",
				rung: null,
				createdAt: new Date(t0 + 9000).toISOString(),
			},
		]);
		const mergeRes = mergeGraphNodes("n_loop_dup", "n_loop_inv");
		assert.equal(mergeRes.ok, true);
		const mergedSummary = getSkyEvidenceSummaries(["n_loop_inv"], (id) =>
			graphStore.resolveCanonicalNodeId?.(id) ?? id,
		).get("n_loop_inv")!;
		assert.equal(mergedSummary.lessonCheckCount, 1, "Merged duplicate lesson check must NOT double-count");
		assert.equal(mergedSummary.practiceCount, 1, "Unique practice evidence from merged source star must be preserved");
		assert.equal(mergedSummary.cleanSolves, 1);

		// 4. getCurriculumSnapshot() read-backfill & resolvePendingCurriculumPatch() skyNodeIds binding reconcile evidence!
		const curr = createDraftCurriculum({ title: "Search Algorithms", goal: "Master search" });
		proposeDraftStructure(curr.curriculum.id, {
			title: "Search Algorithms",
			goal: "Master search",
			units: [{ slug: "bsearch", title: "Binary Search", objectives: ["Prove termination"] }],
		});
		const act = activateDraftCurriculum(curr.curriculum.id);
		const unit = act.units[0]!;
		const uLesson = startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "lesson" });
		const uMsgs: LhMessage[] = [
			newUserMessage("Teach termination"),
			makeAssistant(
				"ul_q1",
				[{ type: "toolCall", id: "tc_ul1", name: "quiz", arguments: { type: "check", nodeId: "term", question: "Does hi-lo strictly shrink?" } }],
				t0 + 10_000,
			),
			makeQuizResult("ul_r1", "tc_ul1", true, t0 + 11_000),
		];
		chatStore.saveMessages(uLesson.chat.id, uMsgs);
		// Attach a star born in uLesson while unit.skyNodeIds is still [] -> getCurriculumSnapshot backfills BOTH skyNodeIds and sky_node_evidence!
		graphStore.appendNode({
			id: "n_term",
			name: "Strict Interval Shrinkage",
			statement: "Each iteration strictly reduces hi - lo.",
			aliases: [],
			createdAt: new Date(t0 + 12_000).toISOString(),
			provenance: [{ chatId: uLesson.chat.id, messageId: "" }],
		});
		const snap = getCurriculumSnapshot(act.curriculum.id)!;
		assert.ok(snap.units[0]!.skyNodeIds.includes("n_term"));
		const termEv = getSkyEvidenceSummaries(["n_term"]).get("n_term");
		assert.equal(termEv?.lessonCheckCount, 1);
		assert.equal(termEv?.practiceCount, 0);

		// Architect pre-binds another star via curriculum_patch -> resolvePendingCurriculumPatch reconciles evidence!
		graphStore.appendNode({
			id: "n_patch_bound",
			name: "Pre-bound Star",
			statement: "Bound via architect patch.",
			aliases: [],
			createdAt: new Date(t0 + 13_000).toISOString(),
			provenance: [],
		});
		const staged = stageCurriculumPatch(act.curriculum.id, {
			expectedRevision: 1,
			summary: "Link pre-bound star",
			operations: [{ op: "update_unit", slug: "bsearch", skyNodeIds: ["n_patch_bound"] }],
		});
		assert.equal(staged.ok, true);
		resolvePendingCurriculumPatch(act.curriculum.id, "apply");
		const boundEv = getSkyEvidenceSummaries(["n_patch_bound"]).get("n_patch_bound");
		assert.equal(boundEv?.lessonCheckCount, 1);
	});
});

describe("WS-5 Gate 2 — Epistemic Two-Plane Purity & Honest Classroom Formatting (P-23)", () => {
	it("keeps lesson_check strictly separated from practiceCount/cleanSolves, never lets a Lesson pass clear a Practice gap, and formats sky_inspect honestly", async () => {
		useIsolatedDataDir("lh-ws5-epistemic-");
		const chat = chatStore.createChat("Physics", "teach");
		graphStore.appendNode({
			id: "n_lesson_only",
			name: "Pseudo-Force Check",
			statement: "Fictitious forces appear only in non-inertial frames.",
			aliases: [],
			createdAt: "2026-12-20T00:00:00.000Z",
			provenance: [{ chatId: chat.id, messageId: "m1" }],
		});
		graphStore.appendNode({
			id: "n_both",
			name: "Newton's Second Law",
			statement: "$\\sum \\vec{F} = m\\vec{a}$ in inertial frames.",
			aliases: [],
			createdAt: "2026-12-20T00:00:00.000Z",
			provenance: [{ chatId: chat.id, messageId: "m1" }],
		});

		// 1. Lesson checks ONLY -> practiceCount MUST be 0!
		recordSkyEvidenceBatch([
			{
				nodeId: "n_lesson_only",
				chatId: chat.id,
				toolCallId: "lc_1",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "solved",
				rung: "R0",
				createdAt: "2026-12-21T10:00:00.000Z",
			},
			{
				nodeId: "n_lesson_only",
				chatId: chat.id,
				toolCallId: "lc_2",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "missed",
				rung: null,
				missClass: "execution",
				misconception: "Added centrifugal force in an inertial frame",
				createdAt: "2026-12-21T10:05:00.000Z",
			},
		]);

		const lessonOnlyEv = getSkyEvidenceSummaries(["n_lesson_only"]).get("n_lesson_only")!;
		assert.equal(lessonOnlyEv.practiceCount, 0);
		assert.equal(lessonOnlyEv.cleanSolves, 0);
		assert.equal(lessonOnlyEv.misses, 0);
		assert.equal(lessonOnlyEv.lessonCheckCount, 2);
		assert.equal(lessonOnlyEv.lessonChecksPassed, 1);
		assert.equal(lessonOnlyEv.lessonChecksMissed, 1);
		assert.equal(lessonOnlyEv.recentLessonGap, "Added centrifugal force in an inertial frame");
		assert.equal(lessonOnlyEv.recentMisconception, null);

		// 2. Practice miss followed by a LATER passed lesson_check MUST NOT clear recentMisconception!
		recordSkyEvidenceBatch([
			{
				nodeId: "n_both",
				chatId: chat.id,
				toolCallId: "pc_miss",
				sourceKind: "practice_conclude",
				attributionKind: "direct",
				outcome: "surrendered",
				rung: "R3",
				missClass: "structural",
				misconception: "Dropped normal force component along ramp",
				createdAt: "2026-12-21T11:00:00.000Z",
			},
			{
				nodeId: "n_both",
				chatId: chat.id,
				toolCallId: "lc_later_pass",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "solved",
				rung: "R0",
				createdAt: "2026-12-22T11:00:00.000Z",
			},
		]);

		const beforeClean = getSkyEvidenceSummaries(["n_both"]).get("n_both")!;
		assert.equal(beforeClean.practiceCount, 1);
		assert.equal(beforeClean.misses, 1);
		assert.equal(beforeClean.cleanSolves, 0);
		assert.equal(beforeClean.lessonCheckCount, 1);
		assert.equal(beforeClean.lessonChecksPassed, 1);
		assert.equal(
			beforeClean.recentMisconception,
			"Dropped normal force component along ramp",
			"A later passed lesson_check must NEVER erase an unresolved cold Practice misconception",
		);

		// Verify sky_inspect honest formatting for both stars
		const tools = skyTools({
			chatStore,
			graphStore,
			getEvidenceSummaries: (ids) => getSkyEvidenceSummaries(ids),
		});
		const inspectLessonOnly = await tools.sky_inspect!.execute("tc_i1", { nodeIds: ["n_lesson_only"] });
		const text1 = (inspectLessonOnly.content[0] as { text: string }).text;
		assert.match(text1, /mastery: not yet practiced cold · lesson checks 1\/2 passed/);
		assert.match(text1, /lesson gap: "Added centrifugal force in an inertial frame"/);

		const inspectBoth = await tools.sky_inspect!.execute("tc_i2", { nodeIds: ["n_both"] });
		const text2 = (inspectBoth.content[0] as { text: string }).text;
		assert.match(text2, /mastery: practiced 1× \(0 clean, 1 miss/);
		assert.match(text2, /lesson checks 1\/1 passed/);
		assert.match(text2, /active practice gap: "Dropped normal force component along ramp"/);

		// 3. A later clean zero-hint Practice solve DOES clear both recentMisconception and recentLessonGap!
		recordSkyEvidenceBatch([
			{
				nodeId: "n_both",
				chatId: chat.id,
				toolCallId: "lc_old_gap",
				sourceKind: "lesson_check",
				attributionKind: "direct",
				outcome: "missed",
				misconception: "Old lesson gap",
				createdAt: "2026-12-21T09:00:00.000Z",
			},
			{
				nodeId: "n_both",
				chatId: chat.id,
				toolCallId: "pc_clean",
				sourceKind: "practice_conclude",
				attributionKind: "direct",
				outcome: "solved",
				rung: "R0",
				createdAt: "2026-12-23T11:00:00.000Z",
			},
		]);
		const afterClean = getSkyEvidenceSummaries(["n_both"]).get("n_both")!;
		assert.equal(afterClean.practiceCount, 2);
		assert.equal(afterClean.cleanSolves, 1);
		assert.equal(afterClean.recentMisconception, null);
		assert.equal(afterClean.recentLessonGap, null);
	});
});
