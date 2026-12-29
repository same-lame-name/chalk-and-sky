/**
 * Workstream 1 Gate 2 — Read-Pure `GET /api/corpus/sources/[id]/excerpt`
 * Route Tests (`P-33`).
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { indexCorpusSourceChunks } from "../src/store/corpus-chunks.ts";
import { createDraftCurriculum } from "../src/server/curricula.ts";
import { MAX_SOURCE_EXCERPT_CHARS, type CorpusSourceExcerptResponse, type CorpusSourceMetaResponse } from "../src/server/corpus-excerpt.ts";
import { GET as getSourceExcerptRoute } from "../app/api/corpus/sources/[id]/excerpt/route.ts";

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

describe("WS-1 Gate 2 — GET /api/corpus/sources/[id]/excerpt (read-pure)", () => {
	it("serves bounded pages/chunks (200), ?meta=1 (200), visual-only fallback (200), 400 invalid params, and 404 missing with zero DB writes", async () => {
		useIsolatedDataDir("lh-ws1-excerpt-");

		const curr = createDraftCurriculum({ title: "Classical Mechanics", goal: "Newtonian intuition" });
		const bigMarkdown = [
			"<!-- page: 1 -->",
			"# Chapter 1: Kinematics",
			"Displacement and velocity in one dimension. ".repeat(40),
			"",
			"<!-- page: 49 -->",
			"# Chapter 3: Newton's Laws",
			"Morin Spring Release MCQ: Two masses connected by a massless spring are released from rest. ".repeat(35),
			"",
			"<!-- page: 50 -->",
			"At the instant the string is cut, tension drops to zero immediately while spring force is continuous. ".repeat(35),
		].join("\n");

		const textSrc = curriculumStore.createCorpusSource({
			title: "Morin Mechanics",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: bigMarkdown.length,
			pageCount: 89,
			extractedMarkdown: bigMarkdown,
			outline: [{ title: "Chapter 3: Newton's Laws", level: 1, page: 49 }],
		});
		curriculumStore.attachSource(curr.curriculum.id, textSrc.id, "summary");
		const indexed = indexCorpusSourceChunks(textSrc.id, textSrc.title, bigMarkdown);
		assert.ok(indexed.length >= 2, "expected multiple indexed chunks");

		const updatedBefore = curriculumStore.getCorpusSource(textSrc.id)!.updatedAt;

		// 1. Lightweight `?meta=1` pill-title hydration
		const metaRes = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${textSrc.id}/excerpt?meta=1`),
			{ params: Promise.resolve({ id: textSrc.id }) },
		);
		assert.equal(metaRes.status, 200);
		const meta = (await metaRes.json()) as CorpusSourceMetaResponse;
		assert.deepEqual(meta, {
			sourceId: textSrc.id,
			title: "Morin Mechanics",
			format: "pdf",
			pageCount: 89,
			visualOnly: false,
		});

		// 2. Page range excerpt `?page=49&pageEnd=50`
		const pageRes = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${textSrc.id}/excerpt?page=49&pageEnd=50`),
			{ params: Promise.resolve({ id: textSrc.id }) },
		);
		assert.equal(pageRes.status, 200);
		const pageBody = (await pageRes.json()) as CorpusSourceExcerptResponse;
		assert.equal(pageBody.sourceId, textSrc.id);
		assert.equal(pageBody.title, "Morin Mechanics");
		assert.equal(pageBody.locationLabel, "pp. 49–50");
		assert.ok(pageBody.excerpt.includes("Morin Spring Release MCQ"));
		assert.ok(pageBody.excerpt.length <= MAX_SOURCE_EXCERPT_CHARS);
		assert.equal(pageBody.navHref, `/curricula/${encodeURIComponent(curr.curriculum.id)}`);
		assert.equal(pageBody.containerTitle, "Classical Mechanics");

		// 3. Chunk index excerpt `?chunk=0&span=1`
		const chunkRes = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${textSrc.id}/excerpt?chunk=0&span=1`),
			{ params: Promise.resolve({ id: textSrc.id }) },
		);
		assert.equal(chunkRes.status, 200);
		const chunkBody = (await chunkRes.json()) as CorpusSourceExcerptResponse;
		assert.equal(chunkBody.locationLabel, "Section §1");
		assert.ok(chunkBody.excerpt.includes("Displacement and velocity"));
		assert.ok(chunkBody.totalChunks >= 2);

		// 4. Visual-only PDF fallback (0 chunks)
		const visualSrc = curriculumStore.createCorpusSource({
			title: "Fermi Problems (Scanned)",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 50_000,
			pageCount: 21,
			outline: [{ title: "Piano Tuners in Chicago", level: 1, page: 3 }],
			sourceMeta: { visualOnly: true },
		});
		curriculumStore.attachSource(curr.curriculum.id, visualSrc.id, "summary");

		const visRes = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${visualSrc.id}/excerpt?page=3`),
			{ params: Promise.resolve({ id: visualSrc.id }) },
		);
		assert.equal(visRes.status, 200);
		const visBody = (await visRes.json()) as CorpusSourceExcerptResponse;
		assert.equal(visBody.visualOnly, true);
		assert.equal(visBody.totalChunks, 0);
		assert.match(visBody.excerpt, /scanned\/visual PDF/i);
		assert.ok(visBody.excerpt.includes("Piano Tuners in Chicago"));

		// 5. Validation errors (400) and missing source (404)
		const badRange = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${textSrc.id}/excerpt?page=10&pageEnd=5`),
			{ params: Promise.resolve({ id: textSrc.id }) },
		);
		assert.equal(badRange.status, 400);

		const badParam = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/${textSrc.id}/excerpt?chunk=abc`),
			{ params: Promise.resolve({ id: textSrc.id }) },
		);
		assert.equal(badParam.status, 400);

		const missingRes = await getSourceExcerptRoute(
			new Request(`http://localhost/api/corpus/sources/csrc_does_not_exist/excerpt`),
			{ params: Promise.resolve({ id: "csrc_does_not_exist" }) },
		);
		assert.equal(missingRes.status, 404);

		// 6. Strict read purity: updatedAt must be untouched
		assert.equal(curriculumStore.getCorpusSource(textSrc.id)!.updatedAt, updatedBefore);
	});
});
