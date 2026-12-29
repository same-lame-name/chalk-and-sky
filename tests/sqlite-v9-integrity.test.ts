/**
 * Workstream 1 Gate 3 — SQLite `v8 → v9` Referential Integrity, Empirical
 * Production DB Copy Migration, `purgeChatRecordTx`, `deleteCurriculumById`
 * Liveness Guard (`409`), and Vector/Blob Hygiene (`P-34`, `P-36`, `P-39`).
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import { newUserMessage } from "../src/core/index.ts";
import {
	CURRENT_DB_SCHEMA_VERSION,
	closeWorkbenchDbsUnder,
	withDb,
} from "../src/store/sqlite/db.ts";
import { storeBlobBytes, sweepOrphanBlobs } from "../src/store/sqlite/blobs.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { jobStore } from "../src/store/jobs.ts";
import { vectorStore } from "../src/store/vectors.ts";
import {
	CurriculumError,
	createDraftCurriculum,
	deleteCurriculumById,
} from "../src/server/curricula.ts";
import { beginTurn, endTurn } from "../src/server/turn-liveness.ts";
import { seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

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

describe("WS-1 Gate 3 — SQLite v8 -> v9 Migration & Referential Integrity", () => {
	it("migrates a self-contained synthetic v8 fixture (v8 -> v9), heals all orphans, and passes PRAGMA foreign_key_check", () => {
		const isoDir = makeTempDir("lh-ws1-synth-v9-");
		seedSyntheticV8Fixture(isoDir);

		// Inspect pre-migration v8 orphan telemetry on the synthetic fixture
		const before = new DatabaseSync(path.join(isoDir, "workbench.db"));
		const preVer = Number((before.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
		assert.equal(preVer, 8);
		const preOrphanJobs = Number(
			(before.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE chat_id NOT IN (SELECT id FROM chats)`).get() as { n: number }).n,
		);
		const preOrphanFts = Number(
			(before.prepare(`SELECT COUNT(*) AS n FROM chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)`).get() as { n: number }).n,
		);
		const preOrphanPlacements = Number(
			(before.prepare(
				`SELECT COUNT(*) AS n FROM source_placements
				 WHERE source_id NOT IN (SELECT id FROM chats)
				   AND source_id NOT IN (SELECT id FROM notes_sources)`,
			).get() as { n: number }).n,
		);
		assert.equal(preOrphanJobs, 3, "expected 3 empirical orphan jobs in v8 snapshot");
		assert.equal(preOrphanFts, 23, "expected 23 empirical orphan chat_messages_fts rows in v8 snapshot");
		assert.equal(preOrphanPlacements, 3, "expected 3 empirical orphan source_placements rows in v8 snapshot");
		before.close();

		// Trigger real v8 -> v9 migration via withDb on the isolated copy
		withDb((db) => {
			const postVer = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(postVer, CURRENT_DB_SCHEMA_VERSION);
			assert.equal(postVer, 13);

			const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
			assert.equal(fkIssues.length, 0, `Unexpected FK violations: ${JSON.stringify(fkIssues)}`);

			const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string };
			assert.equal(integrity.integrity_check, "ok");

			const postOrphanJobs = Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE chat_id NOT IN (SELECT id FROM chats)`).get() as { n: number }).n,
			);
			const postOrphanFts = Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)`).get() as { n: number }).n,
			);
			const postOrphanSideFts = Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM side_chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)`).get() as { n: number }).n,
			);
			const postOrphanPlacements = Number(
				(db.prepare(
					`SELECT COUNT(*) AS n FROM source_placements
					 WHERE source_id NOT IN (SELECT id FROM chats)
					   AND source_id NOT IN (SELECT id FROM notes_sources)`,
				).get() as { n: number }).n,
			);
			assert.equal(postOrphanJobs, 0);
			assert.equal(postOrphanFts, 0);
			assert.equal(postOrphanSideFts, 0);
			assert.equal(postOrphanPlacements, 0);

			// Verify jobs table now has ON DELETE CASCADE FK to chats(id)
			const fkList = db.prepare(`PRAGMA foreign_key_list(jobs)`).all() as Array<{
				table: string;
				from: string;
				to: string;
				on_delete: string;
			}>;
			assert.ok(
				fkList.some((fk) => fk.table === "chats" && fk.from === "chat_id" && fk.to === "id" && fk.on_delete === "CASCADE"),
				`jobs.chat_id must have ON DELETE CASCADE FK; got ${JSON.stringify(fkList)}`,
			);
		}, isoDir);
	});

	it("returns 409 when deleting a curriculum with an active architect turn or running job, and purges FTS5/jobs/placements/sources/vectors/blobs when idle", async () => {
		const dataDir = useIsolatedDataDir("lh-ws1-curr-del-");
		const snap = createDraftCurriculum({ title: "Thermodynamics", goal: "Entropy & engines" });
		const currId = snap.curriculum.id;
		const archId = snap.curriculum.architectChatId;

		// Populate architect chat with messages (FTS5), side-chat (side FTS5), placement, job, corpus source + vector + blob
		chatStore.saveMessages(archId, [newUserMessage("Carnot cycle uniqueness token carnot_arch_99")]);
		chatStore.updateSideChats(archId, () => [
			{
				id: "st_arch_1",
				open: true,
				anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Carnot" },
				messages: [{ id: "sm_1", role: "assistant", text: "Side entropy token side_ent_99", at: new Date().toISOString() }],
				createdAt: new Date().toISOString(),
			},
		]);
		withDb((db) => {
			db.prepare(`INSERT INTO source_placements (source_id, folder_id, name) VALUES (?, NULL, 'Arch')`).run(archId);
		});

		const blobId = withDb((db) =>
			storeBlobBytes(db, dataDir, Buffer.from("thermo syllabus bytes"), "text/plain"),
		);
		const src = curriculumStore.createCorpusSource({
			title: "Thermo Notes",
			format: "text",
			storageKind: "blob",
			blobId,
			fileSizeBytes: 21,
			contentFp: "fp_thermo",
		});
		curriculumStore.attachSource(currId, src.id, "summary");
		vectorStore.upsertEntityVectors("corpus_chunk", src.id, src.id, "test-embed", [
			{
				chunkIndex: 0,
				contentSha256: "sha_1",
				vector: new Float32Array([1, 0]),
			},
		]);
		// Warm the vector scan cache so we verify cache invalidation after delete
		const warmHits = vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([1, 0]), {
			minScore: 0.5,
			limit: 5,
		});
		assert.equal(warmHits.length, 1);

		// 1. Active turn on architect chat -> 409
		assert.equal(beginTurn(archId), true);
		try {
			await assert.rejects(
				() => deleteCurriculumById(currId),
				(err: unknown) => err instanceof CurriculumError && err.status === 409,
			);
		} finally {
			endTurn(archId);
		}

		// 2. Running job on architect chat -> 409
		const job = jobStore.createJob({
			kind: "research",
			chatId: archId,
			toolCallId: "tc_job_arch",
			activity: "searching",
		});
		await assert.rejects(
			() => deleteCurriculumById(currId),
			(err: unknown) => err instanceof CurriculumError && err.status === 409,
		);

		// Finish the job so deletion is allowed (job row stays in DB until cascade-deleted!)
		jobStore.updateJob(job.id, { status: "done", activity: "done" });

		// 3. Delete idle curriculum -> purges architect chat, FTS5, side FTS5, placements, jobs, corpus source, vector cache
		const deleted = await deleteCurriculumById(currId);
		assert.equal(deleted, true);

		withDb((db) => {
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM chats WHERE id = ?`).get(archId) as { n: number }).n),
				0,
			);
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM chat_messages_fts WHERE chat_id = ?`).get(archId) as { n: number }).n),
				0,
			);
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM side_chat_messages_fts WHERE chat_id = ?`).get(archId) as { n: number }).n),
				0,
			);
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM source_placements WHERE source_id = ?`).get(archId) as { n: number }).n),
				0,
			);
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE chat_id = ?`).get(archId) as { n: number }).n),
				0,
			);
		});
		assert.equal(curriculumStore.getCorpusSource(src.id), null);

		// Vector scan cache MUST be invalidated (zero ghost hits)
		const postDeleteHits = vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([1, 0]), {
			minScore: 0.5,
			limit: 5,
		});
		assert.equal(postDeleteHits.length, 0);

		// Reclaim blob after grace=0 verifies no reference survived
		withDb((db) => sweepOrphanBlobs(db, dataDir, { graceMs: 0 }));
		withDb((db) => {
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM blobs WHERE sha256 = ?`).get(blobId) as { n: number }).n),
				0,
			);
		});
	});

	it("clears source_placements and cascaded jobs on chatStore.deleteChat, and invalidates corpus_chunk cache on replaceCurriculumSourceLink", () => {
		const dataDir = useIsolatedDataDir("lh-ws1-purge-relink-");

		// 1. Standalone chat purge cleans source_placements + cascaded jobs
		const chat = chatStore.createChat("Standalone chat", "teach");
		jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "tc_j1" });
		withDb((db) => {
			db.prepare(`INSERT INTO source_placements (source_id, folder_id, name) VALUES (?, NULL, 'Standalone')`).run(chat.id);
		});
		assert.equal(chatStore.deleteChat(chat.id), true);
		withDb((db) => {
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM source_placements WHERE source_id = ?`).get(chat.id) as { n: number }).n),
				0,
			);
			assert.equal(
				Number((db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE chat_id = ?`).get(chat.id) as { n: number }).n),
				0,
			);
		});

		// 2. replaceCurriculumSourceLink invalidates corpus_chunk vector scan cache
		const curr = createDraftCurriculum({ title: "Optics", goal: "Wave optics" });
		const oldBlob = withDb((db) => storeBlobBytes(db, dataDir, Buffer.from("old optics file"), "text/plain"));
		const oldSrc = curriculumStore.createCorpusSource({
			title: "Old Optics",
			format: "text",
			storageKind: "blob",
			blobId: oldBlob,
			fileSizeBytes: 15,
			contentFp: "fp_old_opt",
		});
		curriculumStore.attachSource(curr.curriculum.id, oldSrc.id, "summary");
		vectorStore.upsertEntityVectors("corpus_chunk", oldSrc.id, oldSrc.id, "test-embed", [
			{
				chunkIndex: 0,
				contentSha256: "sha_old",
				vector: new Float32Array([0, 1]),
			},
		]);
		assert.equal(
			vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([0, 1]), { minScore: 0.5, limit: 5 }).length,
			1,
		);

		const replaced = curriculumStore.replaceCurriculumSourceLink!(curr.curriculum.id, oldSrc.id, {
			title: "New Optics",
			format: "text",
			storageKind: "blob",
			fileSizeBytes: 15,
			contentFp: "fp_new_opt",
		});
		assert.ok(replaced);
		assert.equal(curriculumStore.getCorpusSource(oldSrc.id), null);
		assert.equal(
			vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([0, 1]), { minScore: 0.5, limit: 5 }).length,
			0,
			"replaceCurriculumSourceLink must invalidate corpus_chunk vector scan cache",
		);
	});
});
