/**
 * Stage B-1 SQLite v5 Migration Continuity, DAG Engine, Staged Patch Isolation,
 * Blob GC Protection & Architect Chat Delete Guard (`409`) Suite.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import {
	computeUpNextUnitIds,
	derivePartialStatus,
	validateCurriculumDag,
	type CurriculumObjective,
	type CurriculumUnit,
} from "../src/core/index.ts";
import {
	CURRENT_DB_SCHEMA_VERSION,
	closeWorkbenchDbsUnder,
	withDb,
} from "../src/store/sqlite/db.ts";
import { storeBlobBytes, sweepOrphanBlobs } from "../src/store/sqlite/blobs.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	deleteCurriculumById,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { DELETE as deleteChatRoute } from "../app/api/chats/[id]/route.ts";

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

function assertHealthyV5Db(db: DatabaseSync): void {
	const version = Number(
		(db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0,
	);
	assert.equal(version, CURRENT_DB_SCHEMA_VERSION);
	assert.equal(CURRENT_DB_SCHEMA_VERSION, 13);

	const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
	assert.equal(fkIssues.length, 0, `Unexpected foreign key issues: ${JSON.stringify(fkIssues)}`);

	const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
	assert.equal(integrity?.integrity_check, "ok");

	const tableNames = new Set(
		(
			db
				.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
				.all() as Array<{ name: string }>
		).map((r) => r.name),
	);
	for (const required of [
		"curricula",
		"curricula_fts",
		"curriculum_units",
		"curriculum_unit_sessions",
		"curriculum_revisions",
		"corpus_sources",
		"curriculum_sources",
		"corpus_chunks",
		"corpus_chunks_fts",
		"chat_sources",
		"sky_node_evidence",
	]) {
		assert.ok(tableNames.has(required), `Missing required schema table: ${required}`);
	}

	const chatCols = new Set(
		(db.prepare(`PRAGMA table_info(chats)`).all() as Array<{ name: string }>).map((c) => c.name),
	);
	assert.ok(chatCols.has("curriculum_id"), "chats.curriculum_id must exist");
	assert.ok(chatCols.has("curriculum_unit_id"), "chats.curriculum_unit_id must exist");

	const unitCols = new Set(
		(db.prepare(`PRAGMA table_info(curriculum_units)`).all() as Array<{ name: string }>).map((c) => c.name),
	);
	assert.ok(unitCols.has("source_anchors_json"), "curriculum_units.source_anchors_json must exist");
	assert.ok(unitCols.has("diagnostic_state_json"), "curriculum_units.diagnostic_state_json must exist");
}

function seedV1Fixture(dbPath: string): void {
	const raw = new DatabaseSync(dbPath);
	raw.exec(`
		PRAGMA foreign_keys = ON;
		CREATE TABLE chats (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'teach',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			message_count INTEGER NOT NULL DEFAULT 0,
			phase TEXT NOT NULL DEFAULT 'probe',
			pending_question INTEGER NOT NULL DEFAULT 0,
			pending_problem INTEGER NOT NULL DEFAULT 0,
			plan_step_index INTEGER,
			plan_step_total INTEGER,
			plan_current_title TEXT,
			settings_json TEXT,
			tree_json TEXT,
			turns_json TEXT NOT NULL DEFAULT '[]',
			side_chats_json TEXT NOT NULL DEFAULT '[]',
			image_snapshots_json TEXT NOT NULL DEFAULT '{}',
			plugin_state_json TEXT
		);
		CREATE TABLE chat_messages (
			chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
			seq INTEGER NOT NULL,
			id TEXT NOT NULL,
			role TEXT NOT NULL,
			custom_type TEXT,
			created_ms INTEGER NOT NULL DEFAULT 0,
			has_heavy_details INTEGER NOT NULL DEFAULT 0,
			body_json TEXT NOT NULL,
			plain_text TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (chat_id, seq)
		);
		CREATE VIRTUAL TABLE chat_messages_fts USING fts5(chat_id UNINDEXED, msg_id UNINDEXED, plain_text);
		CREATE TABLE blobs (
			id TEXT PRIMARY KEY,
			mime_type TEXT NOT NULL,
			size_bytes INTEGER NOT NULL,
			rel_path TEXT NOT NULL,
			created_at TEXT NOT NULL
		);
		CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value_int INTEGER NOT NULL);
		CREATE TABLE graph_nodes (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			statement TEXT NOT NULL,
			learned_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			sources_json TEXT NOT NULL DEFAULT '[]',
			revisions_json TEXT NOT NULL DEFAULT '[]',
			search_text TEXT NOT NULL DEFAULT ''
		);
		CREATE VIRTUAL TABLE graph_nodes_fts USING fts5(node_id UNINDEXED, name, statement, search_text);
		CREATE TABLE graph_edges (
			from_id TEXT NOT NULL,
			to_id TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'uses',
			PRIMARY KEY (from_id, to_id)
		);
		CREATE TABLE graph_costs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			chat_id TEXT,
			model TEXT NOT NULL,
			input_tokens INTEGER NOT NULL DEFAULT 0,
			output_tokens INTEGER NOT NULL DEFAULT 0,
			cache_read INTEGER NOT NULL DEFAULT 0,
			cache_write INTEGER NOT NULL DEFAULT 0,
			cost_usd REAL NOT NULL DEFAULT 0,
			at TEXT NOT NULL
		);
		CREATE TABLE jobs (
			id TEXT PRIMARY KEY,
			chat_id TEXT NOT NULL,
			kind TEXT NOT NULL,
			tool_call_id TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL,
			activity TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			delivery_kind TEXT,
			delivery_status TEXT,
			delivery_blocked_reason TEXT,
			delivery_blocked_provider TEXT,
			input_json TEXT,
			result_json TEXT,
			error TEXT,
			usage_json TEXT,
			plugin_json TEXT
		);
		CREATE TABLE notebooks (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE TABLE notebook_sources (
			notebook_id TEXT NOT NULL,
			source_key TEXT NOT NULL,
			added_at TEXT NOT NULL,
			PRIMARY KEY (notebook_id, source_key)
		);
		CREATE TABLE notes_sources (
			id TEXT PRIMARY KEY,
			filename TEXT NOT NULL,
			imported_at TEXT NOT NULL,
			summary TEXT NOT NULL DEFAULT '',
			node_count INTEGER NOT NULL DEFAULT 0,
			content_fp TEXT
		);
		CREATE TABLE activity_log (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			category TEXT NOT NULL,
			summary TEXT NOT NULL,
			details_json TEXT,
			at TEXT NOT NULL
		);
		INSERT INTO chats (id, title, kind, created_at, updated_at, message_count)
		VALUES ('legacy_v1_chat', 'Legacy v1 Lesson', 'teach', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 0);
		PRAGMA user_version = 1;
	`);
	raw.close();
}

describe("B-1 — 4-path SQLite migration continuity (v0/v1/v4/v5 → v5)", () => {
	it("migrates fresh v0, legacy v1, and downgraded v4 databases cleanly to v5 and survives idempotent reopen", () => {
		// Path 1: Fresh v0 → v5
		const v0Dir = makeTempDir("lh-b1-v0-");
		withDb((db) => assertHealthyV5Db(db), v0Dir);

		// Path 2: Legacy v1 → v5 (preserving existing chats)
		const v1Dir = makeTempDir("lh-b1-v1-");
		seedV1Fixture(path.join(v1Dir, "workbench.db"));
		withDb((db) => {
			assertHealthyV5Db(db);
			const preserved = db.prepare(`SELECT title FROM chats WHERE id = 'legacy_v1_chat'`).get() as
				| { title?: string }
				| undefined;
			assert.equal(preserved?.title, "Legacy v1 Lesson");
		}, v1Dir);

		// Path 3: v4 → v5 (simulate a real v4 DB by creating a fresh DB, dropping v5 objects & setting user_version = 4)
		const v4Dir = makeTempDir("lh-b1-v4-");
		withDb((db) => {
			db.prepare(
				`INSERT INTO chats (id, title, kind, created_at, updated_at, message_count)
				 VALUES ('existing_v4_chat', 'Pre-v5 Lesson', 'teach', '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', 0)`,
			).run();
		}, v4Dir);
		closeWorkbenchDbsUnder(v4Dir);
		const rawV4 = new DatabaseSync(path.join(v4Dir, "workbench.db"));
		rawV4.exec(`
			PRAGMA foreign_keys = OFF;
			DROP TABLE IF EXISTS curriculum_sources;
			DROP TABLE IF EXISTS corpus_sources;
			DROP TABLE IF EXISTS curriculum_revisions;
			DROP TABLE IF EXISTS curriculum_unit_sessions;
			DROP TABLE IF EXISTS curriculum_units;
			DROP TABLE IF EXISTS curricula;
			DROP INDEX IF EXISTS idx_chats_curriculum;
			ALTER TABLE chats DROP COLUMN curriculum_unit_id;
			ALTER TABLE chats DROP COLUMN curriculum_id;
			PRAGMA user_version = 4;
		`);
		rawV4.close();
		withDb((db) => {
			assertHealthyV5Db(db);
			const preserved = db.prepare(`SELECT title FROM chats WHERE id = 'existing_v4_chat'`).get() as
				| { title?: string }
				| undefined;
			assert.equal(preserved?.title, "Pre-v5 Lesson");
		}, v4Dir);

		// Path 4: Idempotent reopen at v5
		closeWorkbenchDbsUnder(v4Dir);
		withDb((db) => assertHealthyV5Db(db), v4Dir);
	});
});

describe("B-1 — Pure DAG Engine (Kahn validation, Up-Next frontier, Partial derivation)", () => {
	it("rejects cycles with exact cycle slugs, self-loops, orphan prereqs, and duplicate slugs", () => {
		const cycle = validateCurriculumDag([
			{ id: "u1", slug: "vectors", prereqIds: ["u3"] },
			{ id: "u2", slug: "matrices", prereqIds: ["u1"] },
			{ id: "u3", slug: "eigenvalues", prereqIds: ["u2"] },
		]);
		assert.equal(cycle.ok, false);
		assert.ok(cycle.errors.some((e) => /cycle/i.test(e) && e.includes("vectors") && e.includes("eigenvalues")));
		assert.ok(cycle.cycleSlugs.includes("vectors") && cycle.cycleSlugs.includes("eigenvalues"));

		const selfLoop = validateCurriculumDag([{ id: "u1", slug: "limits", prereqIds: ["u1"] }]);
		assert.equal(selfLoop.ok, false);
		assert.ok(selfLoop.errors.some((e) => /itself|self/i.test(e)));

		const orphan = validateCurriculumDag([{ id: "u1", slug: "svd", prereqIds: ["missing-unit"] }]);
		assert.equal(orphan.ok, false);
		assert.ok(orphan.errors.some((e) => e.includes("missing-unit")));

		const duplicate = validateCurriculumDag([
			{ id: "u1", slug: "bases", prereqIds: [] },
			{ id: "u2", slug: "bases", prereqIds: [] },
		]);
		assert.equal(duplicate.ok, false);
		assert.ok(duplicate.errors.some((e) => /duplicate/i.test(e)));
	});

	it("computes topological order, Up-Next frontier, and derivePartialStatus cleanly", () => {
		const valid = validateCurriculumDag([
			{ id: "u1", slug: "vectors", prereqIds: [] },
			{ id: "u2", slug: "matrices", prereqIds: ["u1"] },
			{ id: "u3", slug: "eigen", prereqIds: ["u2"] },
		]);
		assert.equal(valid.ok, true);
		assert.deepEqual(valid.topoOrder, ["u1", "u2", "u3"]);

		const makeUnit = (id: string, slug: string, status: CurriculumUnit["status"], prereqIds: string[]): CurriculumUnit => ({
			id,
			curriculumId: "c1",
			slug,
			title: slug,
			summary: "",
			milestoneId: null,
			orderIndex: 0,
			prereqIds,
			objectives: [],
			status,
			skyNodeIds: [],
			revisitDueAt: null,
			revisitStage: 0,
			revisitFlaggedReason: null,
			learnerNotes: "",
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		});

		const upNext = computeUpNextUnitIds([
			makeUnit("u1", "vectors", "solid", []),
			makeUnit("u2", "matrices", "not_started", ["u1"]),
			makeUnit("u3", "eigen", "not_started", ["u2"]),
		]);
		assert.deepEqual(upNext, ["u2"]);

		const objs: CurriculumObjective[] = [
			{ id: "o1", text: "Obj 1", status: "demonstrated", evidence: "clean" },
			{ id: "o2", text: "Obj 2", status: "unassessed" },
		];
		assert.equal(derivePartialStatus("not_started", objs), "partial");
		assert.equal(derivePartialStatus("solid", objs), "solid");
	});
});

describe("B-1 — Staged curriculum_patch, Revision Isolation, Blob Protection & 409 Delete Guard", () => {
	it("isolates staged patches until applied, rejects stale revision, and keeps unit progress out of current_revision", () => {
		useIsolatedDataDir("lh-b1-patch-");

		const created = createDraftCurriculum({ title: "Linear Algebra", goal: "Understand SVD deeply" });
		const drafted = proposeDraftStructure(created.curriculum.id, {
			title: "Linear Algebra",
			goal: "Understand SVD deeply",
			milestones: [{ id: "foundations", title: "Foundations" }],
			units: [
				{
					slug: "vectors",
					title: "Vectors & Span",
					milestoneId: "foundations",
					objectives: ["Compute linear combinations", "Explain span geometrically"],
				},
				{
					slug: "matrices",
					title: "Matrices as Maps",
					milestoneId: "foundations",
					prereqSlugs: ["vectors"],
					objectives: ["Interpret columns as transformed basis vectors"],
				},
			],
		});
		assert.equal(drafted.ok, true);

		const activated = activateDraftCurriculum(created.curriculum.id);
		assert.equal(activated.curriculum.status, "active");
		assert.equal(activated.curriculum.currentRevision, 1);

		// Unit progress changes MUST NEVER bump currentRevision
		const u1 = activated.units.find((u) => u.slug === "vectors")!;
		updateUnitManualProgress(created.curriculum.id, u1.id, { status: "explored" });
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)?.currentRevision, 1);

		// Stale expectedRevision rejected
		const stale = stageCurriculumPatch(created.curriculum.id, {
			expectedRevision: 99,
			summary: "Stale attempt",
			operations: [{ op: "add_unit", slug: "svd", title: "SVD", objectives: ["Decompose A = U Σ V^T"] }],
		});
		assert.equal(stale.ok, false);

		// Stage patch #1: active units & revision remain untouched until Apply
		const stage1 = stageCurriculumPatch(created.curriculum.id, {
			expectedRevision: 1,
			summary: "Add eigenvalues unit",
			operations: [
				{
					op: "add_unit",
					slug: "eigenvalues",
					title: "Eigenvalues & Eigenvectors",
					milestoneId: "foundations",
					prereqSlugs: ["matrices"],
					objectives: ["Solve det(A - λI) = 0"],
				},
			],
		});
		assert.equal(stage1.ok, true);
		assert.equal(curriculumStore.getCurriculumSnapshot(created.curriculum.id)?.units.length, 2, "units stay unchanged before Apply");
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)?.currentRevision, 1);

		// Stage patch #2 overwrites single-active pending_patch_json cleanly
		const stage2 = stageCurriculumPatch(created.curriculum.id, {
			expectedRevision: 1,
			summary: "Add eigenvalues and SVD",
			operations: [
				{
					op: "add_unit",
					slug: "eigenvalues",
					title: "Eigenvalues & Eigenvectors",
					milestoneId: "foundations",
					prereqSlugs: ["matrices"],
					objectives: ["Solve det(A - λI) = 0"],
				},
				{
					op: "add_unit",
					slug: "svd",
					title: "Singular Value Decomposition",
					milestoneId: "foundations",
					prereqSlugs: ["eigenvalues"],
					objectives: ["Relate singular values to eigenvalues of A^T A"],
				},
			],
		});
		assert.equal(stage2.ok, true);
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)?.pendingPatch?.summary, "Add eigenvalues and SVD");

		// Apply commits atomically and bumps currentRevision to 2
		const applied = resolvePendingCurriculumPatch(created.curriculum.id, "apply");
		assert.equal(applied.curriculum.currentRevision, 2);
		assert.equal(applied.curriculum.pendingPatch, null);
		assert.equal(applied.units.length, 4);
		assert.equal(curriculumStore.listRevisions(created.curriculum.id).length, 2);

		// Discard clears pending patch without mutating revision
		const stage3 = stageCurriculumPatch(created.curriculum.id, {
			expectedRevision: 2,
			summary: "Temporary test removal",
			operations: [{ op: "remove_unit", slug: "svd" }],
		});
		assert.equal(stage3.ok, true);
		const discarded = resolvePendingCurriculumPatch(created.curriculum.id, "discard");
		assert.equal(discarded.curriculum.currentRevision, 2);
		assert.equal(discarded.curriculum.pendingPatch, null);
		assert.equal(discarded.units.length, 4);
	});

	it("protects corpus_sources blobs from sweepOrphanBlobs, preserves learner chats on curriculum delete, and returns 409 on architect chat delete", async () => {
		const dataDir = useIsolatedDataDir("lh-b1-gc-");

		const c1 = createDraftCurriculum({ title: "Algorithms", goal: "Master graphs" });
		const c2 = createDraftCurriculum({ title: "Algorithms Companion", goal: "Shared textbook" });
		proposeDraftStructure(c1.curriculum.id, {
			title: "Algorithms",
			goal: "Master graphs",
			units: [{ slug: "bfs", title: "Breadth-First Search", objectives: ["Trace BFS queue order"] }],
		});
		const act = activateDraftCurriculum(c1.curriculum.id);
		const bfsUnit = act.units[0]!;

		// Start a real learner lesson linked to BFS
		const started = startUnitSession({
			curriculumId: c1.curriculum.id,
			unitId: bfsUnit.id,
			role: "lesson",
		});
		const learnerChatId = started.chat.id;

		// Architect chat delete route MUST return HTTP 409
		const architectDeleteRes = await deleteChatRoute(
			new Request(`http://localhost/api/chats/${c1.curriculum.architectChatId}?mode=preserve-graph`, {
				method: "DELETE",
			}),
			{ params: Promise.resolve({ id: c1.curriculum.architectChatId }) },
		);
		assert.equal(architectDeleteRes.status, 409);

		// Create 3 blobs: exclusive to c1, shared between c1 & c2, and a true orphan
		const exclusiveBlobId = withDb((db) =>
			storeBlobBytes(db, dataDir, Buffer.from("exclusive textbook bytes"), "text/plain"),
		);
		const sharedBlobId = withDb((db) =>
			storeBlobBytes(db, dataDir, Buffer.from("shared textbook bytes"), "text/plain"),
		);
		const orphanBlobId = withDb((db) =>
			storeBlobBytes(db, dataDir, Buffer.from("unreferenced orphan bytes"), "text/plain"),
		);

		const exclusiveSource = curriculumStore.createCorpusSource({
			title: "Exclusive Notes",
			format: "text",
			storageKind: "blob",
			blobId: exclusiveBlobId,
			fileSizeBytes: 24,
			contentFp: "fp_exclusive",
		});
		const sharedSource = curriculumStore.createCorpusSource({
			title: "Shared Textbook",
			format: "text",
			storageKind: "blob",
			blobId: sharedBlobId,
			fileSizeBytes: 21,
			contentFp: "fp_shared",
		});
		curriculumStore.attachSource(c1.curriculum.id, exclusiveSource.id, "summary");
		curriculumStore.attachSource(c1.curriculum.id, sharedSource.id, "summary");
		curriculumStore.attachSource(c2.curriculum.id, sharedSource.id, "summary");

		// sweepOrphanBlobs removes ONLY orphanBlobId and preserves both corpus_sources blobs
		const swept = withDb((db) => sweepOrphanBlobs(db, dataDir, { graceMs: 0 }));
		assert.equal(swept.removedCount, 1);
		withDb((db) => {
			const ids = new Set(
				(db.prepare(`SELECT sha256 FROM blobs`).all() as Array<{ sha256: string }>).map((r) => r.sha256),
			);
			assert.ok(ids.has(exclusiveBlobId), "corpus_sources exclusive blob must be protected");
			assert.ok(ids.has(sharedBlobId), "corpus_sources shared blob must be protected");
			assert.ok(!ids.has(orphanBlobId), "true orphan blob must be swept");
		});

		// Delete c1: learner chat survives with curriculumId cleared, architect chat deleted,
		// exclusive source removed (blob eligible for sweep after grace), shared source & blob retained for c2!
		const deleted = await deleteCurriculumById(c1.curriculum.id);
		assert.equal(deleted, true);
		assert.equal(curriculumStore.getCurriculum(c1.curriculum.id), null);
		assert.equal(chatStore.getChat(c1.curriculum.architectChatId), null);

		const survivingLearnerChat = chatStore.getChat(learnerChatId);
		assert.ok(survivingLearnerChat, "learner lesson transcript must survive curriculum deletion");
		assert.equal(survivingLearnerChat?.curriculumId, undefined);
		assert.equal(survivingLearnerChat?.curriculumUnitId, undefined);

		assert.equal(curriculumStore.getCorpusSource(exclusiveSource.id), null);
		assert.ok(curriculumStore.getCorpusSource(sharedSource.id), "shared corpus source must remain for c2");
		withDb((db) => sweepOrphanBlobs(db, dataDir, { graceMs: 0 }));
		withDb((db) => {
			const ids = new Set(
				(db.prepare(`SELECT sha256 FROM blobs`).all() as Array<{ sha256: string }>).map((r) => r.sha256),
			);
			assert.ok(!ids.has(exclusiveBlobId), "exclusive blob must be reclaimed once grace expires");
			assert.ok(ids.has(sharedBlobId), "shared blob must stay alive while c2 references it");
		});
	});
});
