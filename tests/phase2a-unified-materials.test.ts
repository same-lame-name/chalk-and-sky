/**
 * Phase 2A — Single Attachment Invariant & Unified Study Material Pipeline tests.
 *
 * Verifies:
 *  1. SQLite `v6 -> v7` migration preserving existing rows & FKs while adding
 *     `folder` / `local_folder` and `source_meta_json`.
 *  2. `deleteChat` pruning unreferenced standalone `corpus_sources`, chunks, FTS, and vectors.
 *  3. `agent.materials` folder limits clamping & `embeddings.scopes.materials` independence.
 *  4. Scanned / visual-only PDF ingestion (no "OCR is not supported" error),
 *     text-only model vision guard on `inspect_page`, and `runPdfReaderAgent({ bytes })`
 *     succeeding under restricted File Access.
 *  5. Recursive `local_folder` ingestion, file caps / `skippedFileCount`, `pathMissing`
 *     directory checks, `POST /api/chats/[id]/sources`, and `read_material` `filePath` filtering.
 *  6. Streaming PDF page-batch extraction (`streamPdfToChunkRecords`).
 *  7. Flattened `pdfInputSchema` (no top-level `anyOf`) & zero-silent-drop client helpers.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, beforeEach, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { StagedAttachment } from "../src/core/attachments.ts";

// Isolate LH_DATA_DIR BEFORE importing config.ts / stores so SETTINGS_FILE and
// workbench.db never touch the repository's real data/ folder or race parallel workers.
const isolatedRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase2a-suite-")));
const prevDataDirEnv = process.env.LH_DATA_DIR;
process.env.LH_DATA_DIR = isolatedRoot;

const { PATHS, SETTINGS_FILE } = await import("../config.ts");
const { closeWorkbenchDb, CURRENT_DB_SCHEMA_VERSION, withDb, workbenchDbPath } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { curriculumStore } = await import("../src/store/curricula.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { countCorpusChunks, listChatSources, readCorpusChunks, searchCorpusChunksFts } = await import("../src/store/corpus-chunks.ts");
const { settingsStore } = await import("../src/store/settings.ts");
const { resolveSettings } = await import("../src/core/settings-resolution.ts");
const { sanitizeUserSettings } = await import("../src/core/settings-sanitize.ts");
const { parseAgentSettingsBody, parseEmbeddingsSettingsBody } = await import("../src/server/settings-body.ts");
const {
	attachLocalPathChatSource,
	attachLocalPathCurriculumSource,
	ingestUploadedBytesToCorpus,
} = await import("../src/server/curriculum-sources.ts");
const { inspectLocalFolderForCorpus, streamPdfToChunkRecords } = await import("../src/server/corpus-folder-ingest.ts");
const { createCurriculumMaterialContext } = await import("../src/server/turn-dispatch.ts");
const { createReadMaterialTool } = await import("../src/agent/tools/curriculum-material.ts");
const { pdfInputSchema } = await import("../src/agent/tools/jobs.ts");
const { runPdfReaderAgent } = await import("../src/agent/subagents/pdf-reader.ts");
const { POST: chatSourcesPOST } = await import("../app/api/chats/[id]/sources/route.ts");
const {
	attachCurriculumDroppedFiles,
	persistChatDocuments,
	persistCurriculumDocuments,
} = await import("../components/platform/start-curriculum.ts");

beforeEach(() => {
	fs.rmSync(SETTINGS_FILE, { force: true });
});

after(() => {
	closeWorkbenchDb(isolatedRoot);
	if (prevDataDirEnv === undefined) delete process.env.LH_DATA_DIR;
	else process.env.LH_DATA_DIR = prevDataDirEnv;
	fs.rmSync(isolatedRoot, { recursive: true, force: true });
});

const SAMPLE_PDF = path.join(import.meta.dirname, "fixtures", "sample-3page.pdf");

/** Build a minimal syntactically valid 1-page PDF with zero text (simulates a scanned/screenshot PDF). */
function makeBlankVisualOnlyPdfBytes(): Uint8Array {
	const objects = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>\nendobj\n",
		"4 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n",
	];
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(pdf, "utf8"));
		pdf += obj;
	}
	const xrefPos = Buffer.byteLength(pdf, "utf8");
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i < offsets.length; i++) {
		pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
	return new Uint8Array(Buffer.from(pdf, "utf8"));
}

async function withTempEnv<T>(
	fn: (dir: string) => Promise<T> | T,
	options: { desktop?: boolean } = { desktop: true },
): Promise<T> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase2a-"));
	const prevData = PATHS.data;
	const prevDesktopServer = process.env.LH_DESKTOP_SERVER;
	(PATHS as { data: string }).data = dir;
	if (options.desktop) {
		process.env.LH_DESKTOP_SERVER = "1";
	} else {
		delete process.env.LH_DESKTOP_SERVER;
	}
	try {
		return await fn(dir);
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prevData;
		if (prevDesktopServer === undefined) delete process.env.LH_DESKTOP_SERVER;
		else process.env.LH_DESKTOP_SERVER = prevDesktopServer;
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

describe("Phase 2A — Unified Study Material Pipeline & Single Attachment Invariant", () => {
	it("migrates workbench.db v6 -> v7 preserving corpus_sources & FKs while enabling folder + source_meta_json", async () => {
		await withTempEnv((dir) => {
			const dbPath = workbenchDbPath(dir);
			const raw = new DatabaseSync(dbPath);
			const now = new Date().toISOString();
			raw.exec(`
				PRAGMA journal_mode = WAL;
				PRAGMA foreign_keys = ON;
				CREATE TABLE chats (
					id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'teach',
					created_at TEXT NOT NULL, updated_at TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0,
					phase TEXT NOT NULL DEFAULT 'probe', pending_question INTEGER NOT NULL DEFAULT 0,
					pending_problem INTEGER NOT NULL DEFAULT 0, plan_step_index INTEGER, plan_step_total INTEGER,
					plan_current_title TEXT, settings_json TEXT, tree_json TEXT,
					curriculum_id TEXT, curriculum_unit_id TEXT, version INTEGER NOT NULL DEFAULT 2
				);
				CREATE TABLE curricula (
					id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '',
					status TEXT NOT NULL DEFAULT 'draft', architect_chat_id TEXT NOT NULL UNIQUE REFERENCES chats(id),
					current_revision INTEGER NOT NULL DEFAULT 0, milestones_json TEXT NOT NULL DEFAULT '[]',
					pending_patch_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
				);
				CREATE TABLE corpus_sources (
					id TEXT PRIMARY KEY, title TEXT NOT NULL,
					format TEXT NOT NULL CHECK (format IN ('pdf', 'docx', 'epub', 'markdown', 'html', 'text', 'url')),
					storage_kind TEXT NOT NULL CHECK (storage_kind IN ('blob', 'local_path', 'url')),
					blob_id TEXT, local_path TEXT, source_url TEXT, canonical_url TEXT,
					file_size_bytes INTEGER NOT NULL DEFAULT 0, file_mtime_ms INTEGER, content_fp TEXT,
					notes_source_id TEXT, outline_json TEXT NOT NULL DEFAULT '[]',
					page_count INTEGER, extracted_markdown TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
				);
				CREATE TABLE curriculum_sources (
					curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
					corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
					context_mode TEXT NOT NULL DEFAULT 'summary', added_at TEXT NOT NULL,
					PRIMARY KEY (curriculum_id, corpus_source_id)
				);
				CREATE TABLE corpus_chunks (
					id TEXT PRIMARY KEY, corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
					chunk_index INTEGER NOT NULL, section_path_json TEXT NOT NULL DEFAULT '[]',
					page_start INTEGER, page_end INTEGER, line_start INTEGER NOT NULL DEFAULT 1,
					line_end INTEGER NOT NULL DEFAULT 1, text TEXT NOT NULL, contextual_text TEXT NOT NULL,
					token_estimate INTEGER NOT NULL DEFAULT 0, content_sha256 TEXT NOT NULL DEFAULT '',
					UNIQUE(corpus_source_id, chunk_index)
				);
				CREATE TABLE chat_sources (
					chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
					corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
					added_at TEXT NOT NULL, PRIMARY KEY (chat_id, corpus_source_id)
				);
				CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value_int INTEGER NOT NULL DEFAULT 0, value_text TEXT);
				INSERT INTO graph_meta VALUES ('revision', 1, NULL);
			`);
			raw.prepare(`INSERT INTO chats (id, title, created_at, updated_at) VALUES ('c1', 'Arch', ?, ?)`).run(now, now);
			raw.prepare(`INSERT INTO curricula (id, title, architect_chat_id, created_at, updated_at) VALUES ('cur1', 'Path', 'c1', ?, ?)`).run(now, now);
			raw.prepare(
				`INSERT INTO corpus_sources (id, title, format, storage_kind, extracted_markdown, created_at, updated_at)
				 VALUES ('src_v6', 'Existing Notes', 'markdown', 'blob', '# Hello', ?, ?)`,
			).run(now, now);
			raw.prepare(`INSERT INTO curriculum_sources VALUES ('cur1', 'src_v6', 'summary', ?)`).run(now);
			raw.prepare(`INSERT INTO chat_sources VALUES ('c1', 'src_v6', ?)`).run(now);
			raw.prepare(
				`INSERT INTO corpus_chunks (id, corpus_source_id, chunk_index, text, contextual_text)
				 VALUES ('src_v6#c0', 'src_v6', 0, '# Hello', '# Hello')`,
			).run();
			raw.exec("PRAGMA user_version = 6");
			raw.close();

			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
				assert.ok(ver >= 7);

				// Existing rows & child FK rows survived table recreation intact!
				const preserved = db.prepare(`SELECT title, source_meta_json FROM corpus_sources WHERE id = 'src_v6'`).get() as {
					title: string;
					source_meta_json: string;
				};
				assert.equal(preserved.title, "Existing Notes");
				assert.equal(preserved.source_meta_json, "{}");
				assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM curriculum_sources`).get() as { n: number }).n, 1);
				assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM chat_sources`).get() as { n: number }).n, 1);
				assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM corpus_chunks`).get() as { n: number }).n, 1);

				// New v7 folder format + local_folder storage_kind + source_meta_json succeed.
				db.prepare(
					`INSERT INTO corpus_sources (id, title, format, storage_kind, local_path, source_meta_json, created_at, updated_at)
					 VALUES ('src_folder', 'Course Folder', 'folder', 'local_folder', '/tmp/course', '{"fileCount":3}', ?, ?)`,
				).run(now, now);
				const folderRow = db.prepare(`SELECT format, storage_kind, source_meta_json FROM corpus_sources WHERE id = 'src_folder'`).get() as {
					format: string;
					storage_kind: string;
					source_meta_json: string;
				};
				assert.equal(folderRow.format, "folder");
				assert.equal(folderRow.storage_kind, "local_folder");
				assert.equal(folderRow.source_meta_json, '{"fileCount":3}');
			}, dir);
		});
	});

	it("validates & clamps agent.materials folder limits and keeps embeddings.scopes.materials independent", () => {
		const defaults = resolveSettings(null);
		assert.equal(defaults.agent.materials.maxFolderFiles, 250);
		assert.equal(defaults.agent.materials.maxFolderTextMb, 50);
		assert.equal(defaults.embeddings.scopes.materials, true);

		// HTTP PUT parser rejects out-of-range values with clear 400 errors and accepts in-range values.
		const parsedLow = parseAgentSettingsBody({ materials: { maxFolderFiles: 2 } });
		assert.equal(parsedLow.ok, false);
		const parsedHigh = parseAgentSettingsBody({ materials: { maxFolderTextMb: 9_999 } });
		assert.equal(parsedHigh.ok, false);
		const parsedOk = parseAgentSettingsBody({ materials: { maxFolderFiles: 500, maxFolderTextMb: 120 } });
		assert.equal(parsedOk.ok, true);
		if (parsedOk.ok) {
			assert.equal(parsedOk.settings.materials?.maxFolderFiles, 500);
			assert.equal(parsedOk.settings.materials?.maxFolderTextMb, 120);
		}

		// Disk sanitizer / resolver clamps any out-of-range persisted values safely.
		const clampedLow = resolveSettings(
			sanitizeUserSettings({ version: 1, agent: { materials: { maxFolderFiles: 2, maxFolderTextMb: 1 } } }),
		);
		assert.equal(clampedLow.agent.materials.maxFolderFiles, 10);
		assert.equal(clampedLow.agent.materials.maxFolderTextMb, 5);

		const clampedHigh = resolveSettings(
			sanitizeUserSettings({ version: 1, agent: { materials: { maxFolderFiles: 99_999, maxFolderTextMb: 9_999 } } }),
		);
		assert.equal(clampedHigh.agent.materials.maxFolderFiles, 2_000);
		assert.equal(clampedHigh.agent.materials.maxFolderTextMb, 500);

		const parsedEmb = parseEmbeddingsSettingsBody({
			enabled: true,
			scopes: { sky: true, curricula: false, materials: true },
		});
		assert.equal(parsedEmb.ok, true);
		if (parsedEmb.ok) {
			assert.equal(parsedEmb.settings.scopes?.curricula, false);
			assert.equal(parsedEmb.settings.scopes?.materials, true);
		}

		const sanitized = sanitizeUserSettings({
			version: 1,
			agent: { materials: { maxFolderFiles: 120, maxFolderTextMb: 80 } },
			embeddings: { enabled: true, scopes: { sky: true, curricula: false, materials: true } },
		});
		const resolved = resolveSettings(sanitized);
		assert.equal(resolved.agent.materials.maxFolderFiles, 120);
		assert.equal(resolved.agent.materials.maxFolderTextMb, 80);
		assert.equal(resolved.embeddings.scopes.curricula, false);
		assert.equal(resolved.embeddings.scopes.materials, true);
	});

	it("accepts scanned/visual-only PDFs, guards text-only inspect_page, and reads bytes under restricted File Access", async () => {
		await withTempEnv(async (dir) => {
			const blankPdfBytes = makeBlankVisualOnlyPdfBytes();
			const { source, chunkCount, notices } = await ingestUploadedBytesToCorpus({
				name: "scanned-diagram.pdf",
				mimeType: "application/pdf",
				bytes: blankPdfBytes,
			});
			assert.equal(source.format, "pdf");
			assert.equal(source.pageCount, 1);
			assert.equal(source.sourceMeta?.visualOnly, true);
			assert.equal(chunkCount, 0);
			assert.ok(notices.some((n) => /visually/i.test(n)));

			// Attach to a chat and verify read_material list + text-only inspect_page delegation guard.
			const chat = chatStore.createChat("Visual PDF Study");
			withDb((db) => {
				db.prepare(`INSERT INTO chat_sources (chat_id, corpus_source_id, added_at) VALUES (?, ?, ?)`).run(
					chat.id,
					source.id,
					new Date().toISOString(),
				);
			}, dir);

			const matCtx = createCurriculumMaterialContext(null, chat.id, { supportsImages: false });
			const tool = createReadMaterialTool(matCtx);
			const listRes = await tool.execute("tc1", { action: "list" }, undefined, undefined);
			const listText = (listRes.content[0] as { text: string }).text;
			assert.match(listText, /visual-only PDF/i);

			const inspectRes = await tool.execute(
				"tc2",
				{ action: "inspect_page", sourceId: source.id, page: 1 },
				undefined,
				undefined,
			);
			const inspectText = (inspectRes.content[0] as { text: string }).text;
			assert.match(inspectText, /does not accept direct image inputs/i);
			assert.match(inspectText, new RegExp(source.id));

			// Restrict File Access to an empty unrelated directory and verify runPdfReaderAgent({ bytes })
			// STILL succeeds without hitting resolveSourcePath() on os.tmpdir()!
			const emptyAllowed = path.join(dir, "only-allowed");
			fs.mkdirSync(emptyAllowed, { recursive: true });
			settingsStore.writeSettings({
				version: 1,
				agent: { fileAccess: { restricted: true, folders: [emptyAllowed] } },
			});

			const sampleBytes = new Uint8Array(fs.readFileSync(SAMPLE_PDF));
			const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("pdf_info", {}, { id: "i1" })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxToolCall("pdf_extract", { pages: "1" }, { id: "e1" })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Verified page 1 directly from pre-authorized bytes (p. 1).")]),
			]);
			const readerResult = await runPdfReaderAgent(
				{ bytes: sampleBytes, label: "sample-3page.pdf", question: "Summarize page 1" },
				{ engine: { model: faux.getModel(), streamFn: faux.streamSimple } },
			);
			assert.equal(readerResult.path, "sample-3page.pdf");
			assert.match(readerResult.brief, /pre-authorized bytes/);
			assert.deepEqual(readerResult.pagesRead, [1]);
		});
	});

	it("ingests desktop study folders with caps, filePath filtering, pathMissing dir check, and chat orphan pruning", async () => {
		await withTempEnv(async (dir) => {
			const studyFolder = path.join(dir, "quantum-notes");
			fs.mkdirSync(path.join(studyFolder, "week1"), { recursive: true });
			fs.mkdirSync(path.join(studyFolder, "node_modules"), { recursive: true });
			fs.writeFileSync(
				path.join(studyFolder, "week1", "bra-ket.md"),
				"# Bra-Ket Notation\n\nInner products satisfy conjugate symmetry in Hilbert spaces.\n",
			);
			fs.writeFileSync(
				path.join(studyFolder, "week1", "operators.md"),
				"# Hermitian Operators\n\nEvery Hermitian operator has strictly real eigenvalues.\n",
			);
			fs.copyFileSync(SAMPLE_PDF, path.join(studyFolder, "syllabus.pdf"));
			// Ignored directory must be skipped.
			fs.writeFileSync(path.join(studyFolder, "node_modules", "ignored.md"), "# Should never be indexed\n");

			// Allow this temp directory under File Access.
			settingsStore.writeSettings({
				version: 1,
				agent: { fileAccess: { restricted: true, folders: [dir] } },
			});

			// 1. Cap enforcement check via inspectLocalFolderForCorpus.
			const capped = await inspectLocalFolderForCorpus({
				resolvedDir: studyFolder,
				maxFolderFiles: 2,
				maxFolderTextMb: 50,
			});
			assert.equal(capped.sourceMeta.fileCount, 2);
			assert.equal(capped.sourceMeta.skippedFileCount, 1);

			// 2. Attach full folder to a curriculum and verify pathMissing + filePath filtering.
			const archChat = chatStore.createChat("Quantum Architect", "curriculum-architect");
			const cur = curriculumStore.createCurriculum({
				title: "Quantum Path",
				goal: "Learn QM",
				architectChatId: archChat.id,
			});
			const att = await attachLocalPathCurriculumSource(cur.id, studyFolder, "summary");
			assert.equal(att.source.format, "folder");
			assert.equal(att.source.storageKind, "local_folder");
			assert.equal(att.pathMissing, false);
			assert.equal(att.source.sourceMeta?.fileCount, 3);
			assert.ok(countCorpusChunks(att.source.id) >= 3);

			// Search scoped to one filePath inside the folder.
			const ftsHits = searchCorpusChunksFts("eigenvalues", {
				sourceIds: [att.source.id],
				filePath: "week1/operators.md",
			});
			assert.ok(ftsHits.length >= 1);
			assert.equal(ftsHits[0]!.sectionPath[0], "week1/operators.md");

			const wrongFileHits = searchCorpusChunksFts("eigenvalues", {
				sourceIds: [att.source.id],
				filePath: "week1/bra-ket.md",
			});
			assert.equal(wrongFileHits.length, 0);

			// Read chunks scoped to a specific filePath.
			const readScoped = readCorpusChunks(att.source.id, { filePath: "week1/bra-ket.md" });
			assert.ok(readScoped.chunks.length >= 1);
			assert.match(readScoped.chunks[0]!.text, /Hilbert spaces/);

			// 3. Standalone chat attachment via POST /api/chats/[id]/sources + orphan pruning on deleteChat.
			const standaloneChat = chatStore.createChat("Standalone Lesson");
			const standaloneFile = path.join(dir, "standalone-only.md");
			fs.writeFileSync(standaloneFile, "# Standalone Topic\n\nUnique standalone note content for pruning test.\n");

			const postRes = await chatSourcesPOST(
				new Request(`http://localhost/api/chats/${standaloneChat.id}/sources`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ localPath: standaloneFile }),
				}),
				{ params: Promise.resolve({ id: standaloneChat.id }) },
			);
			assert.equal(postRes.status, 201);
			const postBody = (await postRes.json()) as { sourceId: string; chunkCount: number; text: string };
			assert.ok(postBody.sourceId);
			assert.ok(postBody.chunkCount >= 1);
			assert.match(postBody.text, /\[Attached material indexed:/);
			assert.equal(listChatSources(standaloneChat.id).length, 1);

			// Insert a synthetic corpus_chunk vector for the standalone source.
			vectorStore.upsertEntityVectors("corpus_chunk", postBody.sourceId, postBody.sourceId, "test:embed", [
				{ chunkIndex: 0, contentSha256: "abc", vector: new Float32Array([1, 0, 0, 0]) },
			]);

			// Deleting the standalone chat must prune the unreferenced corpus_source, chunks, FTS, and vectors!
			assert.equal(chatStore.deleteChat(standaloneChat.id), true);
			assert.equal(curriculumStore.getCorpusSource(postBody.sourceId), null);
			assert.equal(countCorpusChunks(postBody.sourceId), 0);
			assert.equal(
				searchCorpusChunksFts("Unique standalone note", { sourceIds: [postBody.sourceId] }).length,
				0,
			);
			assert.equal(vectorStore.getStats().countsByType.corpus_chunk ?? 0, 0);

			// Removing the attached folder on disk flips pathMissing to true on snapshot read.
			fs.rmSync(studyFolder, { recursive: true, force: true });
			const snapAfterMove = curriculumStore.getCurriculumSnapshot(cur.id);
			assert.equal(snapAfterMove?.sources[0]?.pathMissing, true);
		});
	});

	it("streams PDFs in page batches into corpus chunk records with page metadata", async () => {
		const sampleBytes = new Uint8Array(fs.readFileSync(SAMPLE_PDF));
		const streamed = await streamPdfToChunkRecords({
			corpusSourceId: "src_stream_test",
			title: "Sample Book",
			bytes: sampleBytes,
		});
		assert.equal(streamed.pageCount, 3);
		assert.equal(streamed.visualOnly, false);
		assert.ok(streamed.chunkRecords.length >= 1);
		assert.equal(streamed.chunkRecords[0]!.pageStart, 1);
		assert.ok(streamed.previewMarkdown && streamed.previewMarkdown.length > 0);
	});

	it("flattens pdfInputSchema (no top-level anyOf) and enforces zero silent drops in client helpers", async () => {
		const schemaObj = pdfInputSchema as unknown as Record<string, unknown>;
		assert.equal(schemaObj.type, "object");
		assert.equal("anyOf" in schemaObj, false);

		// persistCurriculumDocuments must surface HTTP 403 failures rather than swallowing them.
		const failingItem: StagedAttachment = {
			id: "att_1",
			kind: "path",
			name: "secret.pdf",
			status: "ready",
			localPath: "/restricted/secret.pdf",
		};
		const curRes = await persistCurriculumDocuments("cur_1", [failingItem], (async () =>
			new Response(JSON.stringify({ error: "Outside allowed folders." }), {
				status: 403,
				headers: { "content-type": "application/json" },
			})) as typeof fetch);
		assert.equal(curRes.attached, 0);
		assert.equal(curRes.failed.length, 1);
		assert.equal(curRes.failed[0]!.error, "Outside allowed folders.");

		// persistChatDocuments returns compact indexed stub when server succeeds.
		const okItem: StagedAttachment = {
			id: "att_2",
			kind: "path",
			name: "notes.md",
			status: "ready",
			localPath: "/study/notes.md",
		};
		const chatRes = await persistChatDocuments("chat_1", [okItem], (async () =>
			new Response(
				JSON.stringify({
					sourceId: "src_indexed_2",
					text: '[Attached material: "notes" (MARKDOWN, sourceId: src_indexed_2)]',
					notices: [],
				}),
				{ status: 201, headers: { "content-type": "application/json" } },
			)) as typeof fetch);
		assert.equal(chatRes.attached, 1);
		assert.equal(chatRes.failed.length, 0);
		assert.equal(chatRes.indexedItems[0]!.sourceId, "src_indexed_2");
		assert.match(chatRes.indexedItems[0]!.extractedText ?? "", /sourceId: src_indexed_2/);

		// attachCurriculumDroppedFiles reports error clearly when server rejects a dropped file.
		const fakeFile = new File(["hello"], "blocked.md", { type: "text/markdown" });
		const dropRes = await attachCurriculumDroppedFiles({
			curriculumId: "cur_1",
			files: [fakeFile],
			fetchLike: (async () =>
				new Response(JSON.stringify({ error: "Disk quota exceeded." }), {
					status: 413,
					headers: { "content-type": "application/json" },
				})) as typeof fetch,
		});
		assert.equal(dropRes.addedCount, 0);
		assert.match(dropRes.notice ?? "", /Disk quota exceeded/);
	});

	it("supports attachLocalPathChatSource directly without going through curriculum routes", async () => {
		await withTempEnv(async (dir) => {
			settingsStore.writeSettings({
				version: 1,
				agent: { fileAccess: { restricted: true, folders: [dir] } },
			});
			const chat = chatStore.createChat("Direct Attach");
			const notePath = path.join(dir, "direct.md");
			fs.writeFileSync(notePath, "# Direct Note\n\nLinear transformations preserve vector addition.\n");
			const { source, chunkCount } = await attachLocalPathChatSource(chat.id, notePath);
			assert.equal(source.title, "direct");
			assert.ok(chunkCount >= 1);
			assert.equal(listChatSources(chat.id)[0]?.id, source.id);
		});
	});
});
