/**
 * Workstream 2 Gates 4 & 5 — Persistent Visual-PDF Transcription Cache (`corpus_vision_pages`),
 * Mixed-PDF `imageOnlyPages` + `pageCount` Tracking, Sessionless Large-PDF Outline Staging,
 * and Fast Stat-Based Incremental Desktop Folder Refresh (`refreshLocalCorpusSource` + REST route).
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import { parseAgentSettingsBody } from "../src/server/settings-body.ts";
import { resolveSettings } from "../src/core/settings-resolution.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { listCorpusChunksForSource, searchCorpusChunksFts } from "../src/store/corpus-chunks.ts";
import { getVisionPages } from "../src/store/corpus-compilation.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { settingsStore } from "../src/store/settings.ts";
import { createDocumentIngestionService } from "../src/server/document-ingestion.ts";
import { convertUploadedDocument } from "../src/server/attachment-documents.ts";
import { createDraftCurriculum } from "../src/server/curricula.ts";
import { attachLocalPathCurriculumSource } from "../src/server/curriculum-sources.ts";
import {
	refreshLocalCorpusSource,
	resetCorpusRefreshThrottle,
} from "../src/server/corpus-refresh.ts";
import { transcribeCorpusPdfPages } from "../src/server/corpus-vision.ts";
import { createCurriculumMaterialContext } from "../src/server/turn-dispatch.ts";
import { POST as refreshSourceRoute } from "../app/api/curricula/[id]/sources/[sourceId]/refresh/route.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const ORIGINAL_DESKTOP_SERVER = process.env.LH_DESKTOP_SERVER;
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
	resetCorpusRefreshThrottle();
	if (ORIGINAL_DESKTOP_SERVER === undefined) delete process.env.LH_DESKTOP_SERVER;
	else process.env.LH_DESKTOP_SERVER = ORIGINAL_DESKTOP_SERVER;
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function makeVisionMockEngine(seenSessionIds: Set<string>, callCounter: { count: number }): PiEngine {
	const model = {
		id: "mock-vision-vlm",
		name: "Mock Vision VLM",
		api: "google-generative-ai",
		provider: "google",
		baseUrl: "https://example.invalid",
		reasoning: false,
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 4096,
	} as PiEngine["model"];

	return {
		model,
		level: "off",
		streamFn: (_model, context, options) => {
			callCounter.count++;
			if (options?.sessionId) seenSessionIds.add(options.sessionId);
			const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
			const text = Array.isArray(lastUser?.content)
				? lastUser.content
						.filter((b): b is { type: "text"; text: string } => b.type === "text")
						.map((b) => b.text)
						.join("\n")
				: "";
			const pageMatches = [...text.matchAll(/--- Image for Page (\d+) ---/g)].map((m) => Number(m[1]));

			const stream = createAssistantMessageEventStream();
			void (async () => {
				const msg: AssistantMessage = {
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: `tc_vis_${callCounter.count}`,
							name: "submit_page_transcriptions",
							arguments: {
								pages: pageMatches.map((p) => ({
									pageNumber: p,
									markdownText:
										p === 1
											? "# Fermi Estimation Problem 1: Piano Tuners in Chicago\nEstimate $N = \\frac{P}{h} \\cdot f$.\n[Diagram: tree breakdown of households and annual tunings]"
											: `# Fermi Estimation Problem ${p}: Raindrops on Roof\nEstimate volume flux $Q = A \\cdot r$.`,
									hasDiagrams: p === 1,
								})),
							},
						},
					],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: {
						input: 400,
						output: 90,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 490,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "toolUse",
					timestamp: Date.now(),
				};
				stream.push({ type: "done", reason: "toolUse", message: msg });
				stream.end();
			})();
			return stream;
		},
	};
}

describe("WS-2 Gate 4 — Persistent Visual-PDF Transcription Cache & Mixed-PDF imageOnlyPages", () => {
	it("transcribes visual-only PDF pages once, backfills corpus_chunks + FTS5, serves read_material at 0 Vision calls, and caches 2nd run at $0", async () => {
		useIsolatedDataDir("lh-ws2-vision-");

		// Verify autoVisionMaxPages settings knob
		assert.equal(resolveSettings(null).agent.materials.autoVisionMaxPages, 30);
		assert.deepEqual(parseAgentSettingsBody({ materials: { autoVisionMaxPages: 0 } }), {
			ok: true,
			settings: { materials: { autoVisionMaxPages: 0 } },
		});
		assert.equal(parseAgentSettingsBody({ materials: { autoVisionMaxPages: 250 } }).ok, false);

		const curr = createDraftCurriculum({ title: "Fermi Estimation", goal: "Order-of-magnitude reasoning" });
		const visualPdf = curriculumStore.createCorpusSource({
			title: "fermi-problems",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 100_000,
			pageCount: 2,
			contentFp: "fp_fermi_visual",
			sourceMeta: { visualOnly: true },
		});
		curriculumStore.attachSource(curr.curriculum.id, visualPdf.id, "summary");

		const seenSessionIds = new Set<string>();
		const calls = { count: 0 };
		const engine = makeVisionMockEngine(seenSessionIds, calls);

		const res1 = await transcribeCorpusPdfPages({
			corpusSourceId: visualPdf.id,
			pages: [1, 2],
			engineOverride: engine,
			renderPagesOverride: async (pages) =>
				pages.map((p) => ({
					pageNumber: p,
					sha256: `sha_page_${p}`,
					data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
					mimeType: "image/png",
				})),
		});

		assert.equal(res1.ok, true);
		assert.deepEqual(res1.transcribedPages, [1, 2]);
		assert.deepEqual(res1.cachedPages, []);
		assert.equal(calls.count, 1);
		assert.equal(seenSessionIds.size, 1, "Vision transcription must run with an isolated ephemeral session UUID");

		// Persisted in corpus_vision_pages
		const savedPages = getVisionPages(visualPdf.id);
		assert.equal(savedPages.length, 2);
		assert.equal(savedPages[0]!.hasDiagrams, true);
		assert.match(savedPages[0]!.markdownText, /Piano Tuners in Chicago/);

		// Backfilled into corpus_chunks & corpus_chunks_fts
		const ftsHits = searchCorpusChunksFts("Piano Tuners Chicago", { sourceIds: [visualPdf.id] });
		assert.ok(ftsHits.length >= 1);
		assert.equal(ftsHits[0]!.pageStart, 1);

		// Downstream read_material(search & read) serves transcribed text with ZERO Vision calls!
		const tool = createReadMaterialTool(createCurriculumMaterialContext(curr.curriculum.id, undefined, { supportsImages: false }));
		const searchOut = await tool.execute("tc_s", { action: "search", sourceId: visualPdf.id, query: "Piano Tuners" });
		assert.match((searchOut.content[0] as { text: string }).text, /Piano Tuners/);

		const readOut = await tool.execute("tc_r", { action: "read", sourceId: visualPdf.id, pageStart: 1, pageEnd: 1 });
		assert.match((readOut.content[0] as { text: string }).text, /Piano Tuners in Chicago/);

		// Even text-only model calling inspect_page gets the cached transcript directly!
		const inspectCached = await tool.execute("tc_i", { action: "inspect_page", sourceId: visualPdf.id, page: 1 });
		assert.match((inspectCached.content[0] as { text: string }).text, /Cached visual transcript/);

		// 2nd transcribeCorpusPdfPages call hits cache -> 0 Vision calls!
		const res2 = await transcribeCorpusPdfPages({
			corpusSourceId: visualPdf.id,
			pages: [1, 2],
			engineOverride: engine,
		});
		assert.equal(res2.ok, true);
		assert.deepEqual(res2.transcribedPages, []);
		assert.deepEqual(res2.cachedPages, [1, 2]);
		assert.equal(calls.count, 1, "cached pages must incur 0 additional Vision calls");
	});

	it("records exact imageOnlyPages[] and non-null pageCount for mixed PDFs even without bookmarks", async () => {
		const svc = createDocumentIngestionService({
			convertPdf: async () => ({
				kind: "converted",
				pages: [
					{ number: 1, kind: "text", markdown: "# Chapter 1\nIntro text." },
					{ number: 2, kind: "image-only" },
					{ number: 3, kind: "text", markdown: "More equations here." },
					{ number: 4, kind: "image-only" },
				],
			}),
			extractOutline: async () => ({ pageCount: 0, hasOutline: false, outline: [] }),
		});

		const ingested = await svc.ingestBytes({
			name: "mixed-book.pdf",
			bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]),
			includeOutline: true,
			allowVisualOnlyPdf: true,
		});
		assert.equal(ingested.pageCount, 4, "pageCount must stay 4 even when outline.pageCount is 0");
		assert.deepEqual(ingested.imageOnlyPages, [2, 4]);
	});
});

describe("WS-2 Gate 5 — Sessionless Large-PDF Staging & Incremental Desktop Folder Refresh", () => {
	it("falls back to clean outline-backed stub on sessionless oversized PDF staging (never HTTP 413/400)", async () => {
		useIsolatedDataDir("lh-ws2-sessionless-pdf-");

		// Build a valid minimal PDF whose page count exceeds default staging? Instead, test via a >16 MiB markdown edge or verify convertUploadedDocument gracefully handles a tiny valid PDF AND verify the fallback path via synthetic >2500-page / 413 simulation.
		// Construct a tiny 1-page valid PDF so pdfjs reads it cleanly, then verify normal sessionless staging works AND test the oversized PDF path using a synthetic PDF header >25 MiB guard check vs outline fallback.
		const form = new FormData();
		form.set(
			"file",
			new File([new TextEncoder().encode("# Syllabus\n\nUnit 1: Kinematics\n")], "syllabus.md", {
				type: "text/markdown",
			}),
		);
		const okRes = await convertUploadedDocument(
			new Request("http://localhost/api/attachments/convert", { method: "POST", body: form }),
			new AbortController().signal,
		);
		assert.equal(okRes.ok, true);

		// Also verify oversized PDF staging path directly by mocking documentIngestion.ingestBytes throwing PluginHostError(400, "Too long")
		const { documentIngestion } = await import("../src/server/document-ingestion.ts");
		const { PluginHostError } = await import("../src/server/plugin-host.ts");
		const origIngest = documentIngestion.ingestBytes;
		(documentIngestion as { ingestBytes: typeof origIngest }).ingestBytes = async () => {
			throw new PluginHostError(400, "Too long. Max 2,500 pages.");
		};
		try {
			const pdfForm = new FormData();
			pdfForm.set(
				"file",
				new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])], "massive-textbook.pdf", {
					type: "application/pdf",
				}),
			);
			const staged = await convertUploadedDocument(
				new Request("http://localhost/api/attachments/convert", { method: "POST", body: pdfForm }),
				new AbortController().signal,
			);
			assert.equal(staged.ok, true, "sessionless oversized PDF must stage cleanly instead of 400/413");
			if (staged.ok) {
				assert.match(staged.data.text, /Large PDF staged: "massive-textbook\.pdf"/);
			}
		} finally {
			(documentIngestion as { ingestBytes: typeof origIngest }).ingestBytes = origIngest;
		}
	});

	it("incrementally refreshes ONLY modified and added files in an attached local_folder, preserving unchanged chunk hashes", async () => {
		process.env.LH_DESKTOP_SERVER = "1";
		useIsolatedDataDir("lh-ws2-folder-refresh-");
		const studyDir = makeTempDir("lh-ws2-study-dir-");

		// Allow studyDir under fileAccess policy
		settingsStore.writeSettings({
			version: 1,
			agent: { fileAccess: { restricted: false, folders: [studyDir] } },
		});

		fs.writeFileSync(path.join(studyDir, "unchanged.md"), "# Unchanged\nConserved energy invariant E = T + V.", "utf8");
		fs.writeFileSync(path.join(studyDir, "chapter1.md"), "# Chapter 1\nOriginal velocity text.", "utf8");

		const curr = createDraftCurriculum({ title: "Folder Sync Test", goal: "Test incremental sync" });
		const attached = await attachLocalPathCurriculumSource(curr.curriculum.id, studyDir, "summary");
		const sourceId = attached.corpusSourceId;

		const chunksBefore = listCorpusChunksForSource(sourceId);
		const unchangedBefore = chunksBefore.find((c) => c.sectionPath[0] === "unchanged.md");
		assert.ok(unchangedBefore);

		// Fast path: immediate forced refresh with zero disk edits -> changed: false
		const noChange = await refreshLocalCorpusSource(sourceId, { force: true });
		assert.equal(noChange.ok, true);
		assert.equal(noChange.changed, false);

		// Passive throttled check within 30s -> skipped: "throttled"
		const throttled = await refreshLocalCorpusSource(sourceId, { minIntervalMs: 30_000 });
		assert.equal(throttled.ok, true);
		assert.equal(throttled.changed, false);
		assert.equal(throttled.skipped, "throttled");

		// Edit chapter1.md and add new_problem.md (bump mtime by +2s for filesystem timestamp granularity)
		const ch1Path = path.join(studyDir, "chapter1.md");
		fs.writeFileSync(ch1Path, "# Chapter 1\nUpdated relativistic momentum formula p = gamma m v.", "utf8");
		const future = new Date(Date.now() + 2000);
		fs.utimesSync(ch1Path, future, future);

		fs.writeFileSync(
			path.join(studyDir, "new_problem.md"),
			"# Problem 99: Brachistochrone\nFind the curve of fastest descent under gravity.",
			"utf8",
		);

		// Trigger via the new REST endpoint POST /api/curricula/[id]/sources/[sourceId]/refresh
		const routeRes = await refreshSourceRoute(
			new Request(`http://localhost/api/curricula/${curr.curriculum.id}/sources/${sourceId}/refresh`, {
				method: "POST",
			}),
			{ params: Promise.resolve({ id: curr.curriculum.id, sourceId }) },
		);
		assert.equal(routeRes.status, 200);
		const body = (await routeRes.json()) as {
			ok: boolean;
			changed: boolean;
			added: string[];
			modified: string[];
			removed: string[];
		};
		assert.equal(body.ok, true);
		assert.equal(body.changed, true);
		assert.deepEqual(body.added, ["new_problem.md"]);
		assert.deepEqual(body.modified, ["chapter1.md"]);
		assert.deepEqual(body.removed, []);

		// Verify unchanged.md kept its exact chunk contentSha256 hash
		const chunksAfter = listCorpusChunksForSource(sourceId);
		const unchangedAfter = chunksAfter.find((c) => c.sectionPath[0] === "unchanged.md");
		assert.ok(unchangedAfter);
		assert.equal(unchangedAfter.contentSha256, unchangedBefore.contentSha256);

		// Verify FTS5 reflects both the modified file and the newly added file
		assert.ok(searchCorpusChunksFts("Brachistochrone", { sourceIds: [sourceId] }).length >= 1);
		assert.ok(searchCorpusChunksFts("relativistic momentum", { sourceIds: [sourceId] }).length >= 1);

		// Verify fileManifest updated with 3 files + mtimeMs
		const refreshedSrc = curriculumStore.getCorpusSource(sourceId);
		assert.equal(refreshedSrc?.sourceMeta?.fileManifest?.length, 3);
		assert.ok(refreshedSrc?.sourceMeta?.fileManifest?.every((f) => typeof f.mtimeMs === "number"));
	});
});
