/**
 * Workstream 2 Gate 6 — Sky Notes (`notes_sources`) <-> Study Corpus (`corpus_sources`) Unification:
 *  - Write-through into `corpus_sources` (`notes_source_id` set) + `corpus_chunks_fts` + `/knowledge` nav target
 *  - Deduplication on `content_fp` when attaching the same file to a Curriculum
 *  - Surfacing linked Sky stars (labeled as imported exposure) in `buildArchitectContextText` & `read_material`
 *  - Prune guard (`AND notes_source_id IS NULL`) protecting Sky-owned `corpus_sources` on curriculum detach
 *  - Clearing `notes_source_id` + pruning unreferenced `corpus_sources` + vector-cache/blob cleanup on `deleteSources`
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import { normalizedContentSha256 } from "../src/core/url-normalize.ts";
import { closeWorkbenchDbsUnder, withDb } from "../src/store/sqlite/db.ts";
import { sweepOrphanBlobs } from "../src/store/sqlite/blobs.ts";
import {
	getCorpusSourceNavTargets,
	searchCorpusChunksFts,
} from "../src/store/corpus-chunks.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { graphStore } from "../src/store/graph.ts";
import { vectorStore } from "../src/store/vectors.ts";
import {
	buildArchitectContextText,
	createDraftCurriculum,
} from "../src/server/curricula.ts";
import {
	detachCurriculumSource,
	ingestUploadedBytesToCorpus,
	linkNotesImportToCorpusSource,
} from "../src/server/curriculum-sources.ts";
import { deleteSources } from "../src/server/source-deletion.ts";
import { createCurriculumMaterialContext } from "../src/server/turn-dispatch.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";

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

describe("WS-2 Gate 6 — Sky Notes <-> Corpus Unification & Symmetric Lifecycle", () => {
	it("links Sky Notes imports into corpus_sources, deduplicates on curriculum attach, surfaces linked Sky stars, protects on detach, and prunes on Sky source delete", async () => {
		const dataDir = useIsolatedDataDir("lh-ws2-notes-unify-");

		const filePath = "lagrangian-notes.md";
		const markdown = "# Lagrangian Mechanics\nThe Euler-Lagrange equation states $\\frac{d}{dt}\\frac{\\partial L}{\\partial \\dot q} = \\frac{\\partial L}{\\partial q}$.";
		const bytes = new TextEncoder().encode(markdown);
		const contentSha256 = normalizedContentSha256(markdown);
		const notesSourceId = `src_${createHash("sha256").update(filePath).digest("hex").slice(0, 12)}`;

		// 1. Seed a Sky Notes import + Sky star provenanced to `notesSourceId`
		graphStore.upsertSource({
			id: notesSourceId,
			filePath,
			importedAt: new Date().toISOString(),
			contentFp: contentSha256,
		});
		graphStore.appendNode({
			id: "euler_lagrange_eq",
			name: "Euler-Lagrange Equation",
			statement: "Stationary action yields d/dt(dL/dq_dot) = dL/dq.",
			aliases: ["EL equation"],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: notesSourceId, messageId: "" }],
		});

		// Write-through into corpus_sources (as invoked by POST /api/graph/import)
		const bridged = linkNotesImportToCorpusSource({
			notesSourceId,
			filePath,
			format: "text",
			bytes,
			markdown,
			contentSha256,
		});
		assert.equal(bridged.deduplicated, false);
		assert.equal(bridged.source.notesSourceId, notesSourceId);
		assert.ok(bridged.chunkCount >= 1);

		// Searchable in corpus_chunks_fts and resolves `/knowledge` nav target!
		const ftsHits = searchCorpusChunksFts("Euler-Lagrange", { sourceIds: [bridged.source.id] });
		assert.equal(ftsHits.length, 1);
		const nav = getCorpusSourceNavTargets([bridged.source.id]).get(bridged.source.id);
		assert.equal(nav?.href, "/knowledge");
		assert.equal(nav?.containerTitle, "Your Sky · Imported Notes");

		// 2. Attach the exact same file to a Curriculum -> deduplicates on content_fp (zero duplicate blob/chunks!)
		const curr = createDraftCurriculum({ title: "Analytical Mechanics", goal: "Master variational principles" });
		const ingested = await ingestUploadedBytesToCorpus({
			name: filePath,
			mimeType: "text/markdown",
			bytes,
		});
		assert.equal(ingested.source.id, bridged.source.id, "curriculum upload must deduplicate onto Sky-bridged corpus_source");
		curriculumStore.attachSource(curr.curriculum.id, ingested.source.id, "summary");

		// 3. Architect context & read_material surface linked Sky stars explicitly as imported exposure
		const snap = curriculumStore.getCurriculumSnapshot(curr.curriculum.id)!;
		const archCtx = buildArchitectContextText(snap);
		assert.match(archCtx, /Linked Sky stars \(imported exposure, NOT verified mastery — 1 total\): id: euler_lagrange_eq; cite: \[sky:euler_lagrange_eq\]/);

		const tool = createReadMaterialTool(createCurriculumMaterialContext(curr.curriculum.id));
		const listRes = await tool.execute("tc_l", { action: "list" });
		assert.match((listRes.content[0] as { text: string }).text, /1 existing Sky stars \(exposure\)/);

		// 4. Detach from Curriculum -> Sky-owned corpus_source MUST survive (`AND notes_source_id IS NULL`)!
		const detach = detachCurriculumSource(curr.curriculum.id, bridged.source.id);
		assert.equal(detach.detached, true);
		assert.equal(detach.deletedCorpusSource, false, "Sky-owned corpus_source must NOT be pruned on curriculum detach");
		assert.ok(curriculumStore.getCorpusSource(bridged.source.id), "corpus_source row must remain alive");

		// Seed a corpus_chunk vector and warm cache so we also verify vector-cache invalidation on Sky delete
		vectorStore.upsertEntityVectors("corpus_chunk", bridged.source.id, bridged.source.id, "test-embed", [
			{ chunkIndex: 0, contentSha256: "sha_el", vector: new Float32Array([1, 0]) },
		]);
		assert.equal(
			vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([1, 0]), { minScore: 0.5, limit: 5 }).length,
			1,
		);
		const blobId = bridged.source.blobId!;
		assert.ok(blobId);

		// 5. Delete the Sky Notes source -> clears notes_source_id, prunes unreferenced corpus_source, invalidates vector cache, sweeps blob!
		deleteSources({ sourceIds: [notesSourceId], folderIds: [], deleteSessions: false });
		assert.equal(curriculumStore.getCorpusSource(bridged.source.id), null, "corpus_source must be pruned once unreferenced by both Curricula and Sky Notes");
		assert.equal(
			vectorStore.searchVectors("corpus_chunk", "test-embed", 2, new Float32Array([1, 0]), { minScore: 0.5, limit: 5 }).length,
			0,
			"corpus_chunk vector cache must be invalidated after Sky Notes deletion",
		);
		withDb((db) => sweepOrphanBlobs(db, dataDir, { graceMs: 0 }));
		withDb((db) => {
			const blobCount = Number(
				(db.prepare(`SELECT COUNT(*) AS n FROM blobs WHERE sha256 = ?`).get(blobId) as { n: number }).n,
			);
			assert.equal(blobCount, 0, "unreferenced blob must be reclaimed");
		});
	});
});
