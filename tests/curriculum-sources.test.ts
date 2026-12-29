import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder, withDb } from "../src/store/sqlite/db.ts";
import { setFileAccessPolicy } from "../src/agent/tools/file-access.ts";
import { fileAccessPolicy } from "../src/server/file-access.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { createDraftCurriculum } from "../src/server/curricula.ts";
import {
	attachLocalPathCurriculumSource,
	attachUploadedCurriculumSource,
	CurriculumSourceError,
	detachCurriculumSource,
	relinkLocalPathCurriculumSource,
} from "../src/server/curriculum-sources.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const ORIGINAL_DESKTOP_SERVER = process.env.LH_DESKTOP_SERVER;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	setFileAccessPolicy(fileAccessPolicy);
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	if (ORIGINAL_DESKTOP_SERVER === undefined) delete process.env.LH_DESKTOP_SERVER;
	else process.env.LH_DESKTOP_SERVER = ORIGINAL_DESKTOP_SERVER;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("Curriculum sources — fileAccess allowlist, browser 403, copy-on-relink safety & deferred blob GC", () => {
	it("enforces browser-only 403 and Desktop fileAccess restricted allowlist 403", async () => {
		const dataDir = makeTempDir("lh-src-data-");
		const allowedDir = makeTempDir("lh-src-allow-");
		const blockedDir = makeTempDir("lh-src-block-");
		(PATHS as { data: string }).data = dataDir;

		const allowedFile = path.join(allowedDir, "syllabus.md");
		const blockedFile = path.join(blockedDir, "outside.md");
		fs.writeFileSync(allowedFile, "# Syllabus\n\n## Week 1\nVectors.\n", "utf8");
		fs.writeFileSync(blockedFile, "# Outside\nSecret.\n", "utf8");

		const c1 = createDraftCurriculum({ title: "Allowed Study", goal: "Test security" });

		// Browser-only mode strictly blocks localPath
		delete process.env.LH_DESKTOP_SERVER;
		await assert.rejects(
			() => attachLocalPathCurriculumSource(c1.curriculum.id, allowedFile),
			(err: unknown) => err instanceof CurriculumSourceError && err.status === 403,
		);

		// Desktop mode with restricted allowlist allows allowedDir and blocks blockedDir
		process.env.LH_DESKTOP_SERVER = "1";
		setFileAccessPolicy(() => ({ restricted: true, folders: [allowedDir] }));

		const attached = await attachLocalPathCurriculumSource(c1.curriculum.id, allowedFile);
		assert.equal(attached.source.title, "syllabus");
		assert.equal(attached.source.storageKind, "local_path");

		await assert.rejects(
			() => attachLocalPathCurriculumSource(c1.curriculum.id, blockedFile),
			(err: unknown) => err instanceof CurriculumSourceError && err.status === 403,
		);
	});

	it("heals shared curricula on identical contentFp relink, warns on mismatch, and copy-on-relink forks on confirmReplace", async () => {
		const dataDir = makeTempDir("lh-src-relink-data-");
		const docsDir = makeTempDir("lh-src-relink-docs-");
		(PATHS as { data: string }).data = dataDir;
		process.env.LH_DESKTOP_SERVER = "1";

		const origPath = path.join(docsDir, "algebra-v1.md");
		const movedPath = path.join(docsDir, "algebra-moved.md");
		const differentPath = path.join(docsDir, "topology.md");
		fs.writeFileSync(origPath, "# Linear Algebra\n\n## Chapter 1\nMatrices.\n", "utf8");
		fs.writeFileSync(movedPath, "# Linear Algebra\n\n## Chapter 1\nMatrices.\n", "utf8");
		fs.writeFileSync(differentPath, "# Topology\n\n## Chapter 1\nOpen sets.\n", "utf8");

		const c1 = createDraftCurriculum({ title: "Linear Algebra A", goal: "A" });
		const c2 = createDraftCurriculum({ title: "Linear Algebra B", goal: "B" });

		const a1 = await attachLocalPathCurriculumSource(c1.curriculum.id, origPath);
		const a2 = await attachLocalPathCurriculumSource(c2.curriculum.id, origPath);
		assert.equal(a1.corpusSourceId, a2.corpusSourceId, "Identical file shares one corpus_source row");

		// Identical bytes at movedPath -> heals BOTH curricula without forking
		const healed = await relinkLocalPathCurriculumSource(c1.curriculum.id, a1.corpusSourceId, movedPath);
		assert.equal(healed.status, "relinked");
		if (healed.status === "relinked") {
			assert.equal(healed.healedCurriculumCount, 2);
			assert.equal(healed.forked, false);
		}
		const c2AfterHeal = curriculumStore.getCurriculumSnapshot(c2.curriculum.id)!;
		assert.equal(c2AfterHeal.sources[0]!.source.localPath, movedPath);

		// Different file without confirmReplace -> returns mismatch warning without mutating either curriculum
		const mismatch = await relinkLocalPathCurriculumSource(c1.curriculum.id, a1.corpusSourceId, differentPath);
		assert.equal(mismatch.status, "mismatch");
		if (mismatch.status === "mismatch") {
			assert.equal(mismatch.sharedCurriculumCount, 2);
		}

		// Confirming replacement while shared -> forks a fresh corpus_source for c1, leaving c2 untouched
		const forked = await relinkLocalPathCurriculumSource(c1.curriculum.id, a1.corpusSourceId, differentPath, {
			confirmReplace: true,
		});
		assert.equal(forked.status, "relinked");
		if (forked.status === "relinked") {
			assert.equal(forked.forked, true);
			assert.equal(forked.healedCurriculumCount, 1);
			assert.notEqual(forked.attachment.corpusSourceId, a1.corpusSourceId);
		}
		const c1Final = curriculumStore.getCurriculumSnapshot(c1.curriculum.id)!;
		const c2Final = curriculumStore.getCurriculumSnapshot(c2.curriculum.id)!;
		assert.equal(c1Final.sources[0]!.source.localPath, differentPath);
		assert.equal(c2Final.sources[0]!.source.localPath, movedPath, "Other curriculum must stay untouched");
	});

	it("preserves detached uploaded blobs during the 60s Undo grace window", async () => {
		const dataDir = makeTempDir("lh-src-blob-");
		(PATHS as { data: string }).data = dataDir;

		const c = createDraftCurriculum({ title: "Blob Undo", goal: "Test grace" });
		const form = new FormData();
		form.append("file", new Blob(["# Notes\n\nProof sketch.\n"], { type: "text/markdown" }), "notes.md");
		form.append("contextMode", "summary");
		const req = new Request("http://localhost/api/curricula/test/sources", { method: "POST", body: form });
		const attached = await attachUploadedCurriculumSource(c.curriculum.id, req);
		assert.equal(attached.source.storageKind, "blob");
		const blobRowBefore = withDb((db) =>
			db.prepare("SELECT sha256 FROM blobs LIMIT 1").get() as { sha256: string } | undefined,
		);
		assert.ok(blobRowBefore?.sha256);

		const detached = detachCurriculumSource(c.curriculum.id, attached.corpusSourceId);
		assert.equal(detached.detached, true);

		// Deferred GC (graceMs: 60_000) keeps the freshly created blob row intact immediately after detach
		const row = withDb((db) =>
			db.prepare("SELECT sha256 FROM blobs WHERE sha256 = ?").get(blobRowBefore.sha256) as { sha256: string } | undefined,
		);
		assert.ok(row, "Recently uploaded blob must survive immediate detach for 6-second Undo window");
	});
});
