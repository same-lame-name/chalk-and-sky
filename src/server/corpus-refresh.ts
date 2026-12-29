/**
 * Fast Stat-Based Freshness Check & Incremental Desktop Folder/File Re-Sync (`Workstream 2 — Pillar 4`).
 *
 * - Passive reads honor `minIntervalMs` (default 30s) and perform a `<5 ms` stat-only walk.
 * - Unchanged folders/files return `{ changed: false }` with zero file reads, zero DB writes, zero LLM calls.
 * - Changed `local_folder` sources read & re-chunk ONLY added/modified files, preserving unchanged
 *   files' chunk rows & content hashes inside one atomic SQLite transaction.
 */
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { isBlockedExecutableFilename, isSupportedDocumentFilename } from "../core/attachments.ts";
import type {
	CorpusSourceFileEntry,
	CorpusSourceMeta,
	CurriculumOutlineHeading,
} from "../core/contracts/curriculum.ts";
import { emit } from "../core/events.ts";
import { chunkDocument } from "../core/chunker.ts";
import { normalizedContentSha256 } from "../core/url-normalize.ts";
import { resolvePolicy } from "../agent/tools/file-access.ts";
import { resolveSourcePath } from "../agent/tools/fs-shared.ts";
import {
	CORPUS_CHUNK_MAX_TOKENS,
	CORPUS_CHUNK_OVERLAP_RATIO,
	indexCorpusSourceChunks,
	listCorpusChunksForSource,
	replaceCorpusChunkRecords,
	writeCorpusChunkRecordsTx,
	type CorpusChunkRecord,
} from "../store/corpus-chunks.ts";
import { getCorpusSourceDossier, upsertCorpusSourceDossier } from "../store/corpus-compilation.ts";
import { withDb, withTransaction } from "../store/sqlite/db.ts";
import { invalidateVectorScanCache } from "../store/vectors.ts";
import { browserOnlyMode } from "./desktop-access.ts";
import {
	extractMarkdownOutlineHeadings,
	flattenPdfOutline,
	mapCorpusFormat,
	streamPdfToChunkRecords,
} from "./corpus-folder-ingest.ts";
import { enqueueCorpusCompilation } from "./corpus-compiler.ts";
import { assertContainedPath, documentIngestion } from "./document-ingestion.ts";
import { embeddingService } from "./embeddings.ts";
import { effectiveSettings, stores } from "./stores.ts";

const IGNORED_DIRS = new Set([
	".git",
	"node_modules",
	".next",
	"dist",
	"build",
	"out",
	"__pycache__",
	".venv",
	"venv",
	".cache",
	".idea",
	".vscode",
	"coverage",
	"target",
	".turbo",
]);

const MAX_WALK_DEPTH = 12;
const MAX_FOLDER_SINGLE_FILE_BYTES = 64 * 1024 * 1024;
const MAX_DESKTOP_LOCAL_FILE_BYTES = 512 * 1024 * 1024;

export interface RefreshLocalCorpusSourceResult {
	readonly ok: boolean;
	readonly changed: boolean;
	readonly recompiling?: boolean;
	readonly skipped?: "throttled" | "browser_only" | "unsupported_storage" | "not_found" | "path_missing";
	readonly added: readonly string[];
	readonly modified: readonly string[];
	readonly removed: readonly string[];
	readonly totalChunks?: number;
	readonly error?: string;
}

function maybeResumeIncompleteCompilation(sourceId: string): boolean {
	const dossier = getCorpusSourceDossier(sourceId);
	if (
		!dossier ||
		dossier.compileStatus === "partial" ||
		dossier.compileStatus === "failed" ||
		dossier.compileStatus === "pending"
	) {
		enqueueCorpusCompilation(sourceId);
		return true;
	}
	return false;
}

const gRefresh = globalThis as typeof globalThis & {
	__lhCorpusRefreshCheckedAt?: Map<string, number>;
};

function lastCheckedMap(): Map<string, number> {
	return (gRefresh.__lhCorpusRefreshCheckedAt ??= new Map());
}

/** Test-only helper to clear passive refresh throttle timestamps. */
export function resetCorpusRefreshThrottle(): void {
	lastCheckedMap().clear();
}

function notifyCurriculaForSource(corpusSourceId: string): void {
	const currIds = withDb((db) => {
		const rows = db
			.prepare(`SELECT curriculum_id FROM curriculum_sources WHERE corpus_source_id = ?`)
			.all(corpusSourceId) as Array<{ curriculum_id: string }>;
		return rows.map((r) => r.curriculum_id);
	});
	for (const curriculumId of currIds) {
		emit("curriculum-changed", { curriculumId });
	}
}

function walkFolderStats(
	realRoot: string,
	maxFolderFiles: number,
): { files: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }>; skippedFileCount: number } {
	const files: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }> = [];
	const visitedDirs = new Set<string>([process.platform === "win32" ? realRoot.toLowerCase() : realRoot]);
	let skippedFileCount = 0;

	const walk = (dirPath: string, relPrefix: string, depth: number): void => {
		if (depth > MAX_WALK_DEPTH) return;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(/* turbopackIgnore: true */ dirPath, { withFileTypes: true });
		} catch {
			return;
		}
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const ent of entries) {
			if (ent.name.startsWith(".") && ent.name !== ".env.example") continue;
			if (IGNORED_DIRS.has(ent.name)) continue;
			const full = path.join(/* turbopackIgnore: true */ dirPath, /* turbopackIgnore: true */ ent.name);
			let realTarget: string;
			try {
				realTarget = assertContainedPath(realRoot, full);
			} catch {
				continue;
			}
			let st: fs.Stats;
			try {
				st = fs.statSync(/* turbopackIgnore: true */ realTarget);
			} catch {
				continue;
			}
			const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
			if (st.isDirectory()) {
				const key = process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
				if (!visitedDirs.has(key)) {
					visitedDirs.add(key);
					walk(realTarget, rel, depth + 1);
				}
				continue;
			}
			if (!st.isFile()) continue;
			if (isBlockedExecutableFilename(ent.name)) continue;
			if (!isSupportedDocumentFilename(ent.name)) continue;
			if (files.length >= maxFolderFiles) {
				skippedFileCount++;
				continue;
			}
			files.push({
				absPath: realTarget,
				relPath: rel,
				sizeBytes: st.size,
				mtimeMs: st.mtimeMs,
			});
		}
	};

	walk(realRoot, "", 0);
	return { files, skippedFileCount };
}

function buildLineStartOffsets(text: string): number[] {
	const offsets = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) offsets.push(i + 1);
	}
	return offsets;
}

function buildChunksForOneFolderFile(
	corpusSourceId: string,
	folderTitle: string,
	relPath: string,
	markdown: string,
): CorpusChunkRecord[] {
	const normalized = markdown.replace(/\r\n/g, "\n").trim();
	if (!normalized) return [];
	const chunks = chunkDocument(normalized, {
		sourceTitle: `${folderTitle} / ${relPath}`,
		maxTokens: CORPUS_CHUNK_MAX_TOKENS,
		overlapRatio: CORPUS_CHUNK_OVERLAP_RATIO,
	});
	const lineOffsets = buildLineStartOffsets(normalized);
	const charToLine = (charIdx: number): number => {
		let lo = 0;
		let hi = lineOffsets.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (lineOffsets[mid]! <= charIdx) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
	let cursor = 0;
	return chunks.map((chunk, i) => {
		const firstLine = chunk.text.split("\n").find((l) => l.trim().length > 0)?.trim() ?? "";
		const needle = firstLine.slice(0, 80);
		let pos = needle ? normalized.indexOf(needle, cursor) : -1;
		if (pos < 0 && needle && cursor > 0) pos = normalized.indexOf(needle);
		if (pos < 0) pos = Math.min(cursor, normalized.length);
		const lineStart = charToLine(pos);
		const lineEnd = Math.min(lineOffsets.length, lineStart + Math.max(1, chunk.text.split("\n").length) - 1);
		cursor = Math.max(cursor, pos + Math.min(chunk.text.length, 64));

		const sectionPath = [relPath, ...chunk.sectionPath];
		const contextualText = chunk.contextualText.includes(relPath)
			? chunk.contextualText
			: `[${folderTitle} > ${sectionPath.join(" > ")}]\n${chunk.text}`;
		return {
			id: `${corpusSourceId}#c${i}`,
			corpusSourceId,
			chunkIndex: i,
			sectionPath,
			pageStart: chunk.pageStart,
			pageEnd: chunk.pageEnd,
			lineStart,
			lineEnd,
			text: chunk.text,
			contextualText,
			tokenEstimate: chunk.tokenEstimate,
			contentSha256: normalizedContentSha256(contextualText),
		};
	});
}

function markDossierPending(corpusSourceId: string, contentFp: string): void {
	const existing = getCorpusSourceDossier(corpusSourceId);
	if (!existing || existing.compileStatus === "not_needed") return;
	upsertCorpusSourceDossier({
		corpusSourceId,
		contentFp,
		compileStatus: "pending",
		compileError: null,
		pedagogicalVoice: existing.pedagogicalVoice,
		overallArc: existing.overallArc,
		notationConventions: existing.notationConventions,
		windowsTotal: existing.windowsTotal,
		windowsDone: 0,
		extractedProblemCount: existing.extractedProblemCount,
	});
}

/**
 * Stat-check and incrementally re-sync a Desktop `local_folder` or `local_path` corpus source.
 */
export async function refreshLocalCorpusSource(
	sourceId: string,
	options: { minIntervalMs?: number; force?: boolean; signal?: AbortSignal } = {},
): Promise<RefreshLocalCorpusSourceResult> {
	if (browserOnlyMode()) {
		return { ok: false, changed: false, skipped: "browser_only", added: [], modified: [], removed: [] };
	}

	const source = stores.curriculumStore.getCorpusSource(sourceId);
	if (!source) {
		return { ok: false, changed: false, skipped: "not_found", added: [], modified: [], removed: [] };
	}
	if ((source.storageKind !== "local_folder" && source.storageKind !== "local_path") || !source.localPath) {
		if (options.force && source.storageKind === "blob") {
			const recompiling = maybeResumeIncompleteCompilation(sourceId);
			return { ok: true, changed: false, ...(recompiling ? { recompiling: true } : {}), added: [], modified: [], removed: [] };
		}
		return { ok: true, changed: false, skipped: "unsupported_storage", added: [], modified: [], removed: [] };
	}

	const minIntervalMs = options.force ? 0 : (options.minIntervalMs ?? 30_000);
	const nowMs = Date.now();
	const lastChecked = lastCheckedMap().get(sourceId) ?? 0;
	if (minIntervalMs > 0 && nowMs - lastChecked < minIntervalMs) {
		return { ok: true, changed: false, skipped: "throttled", added: [], modified: [], removed: [] };
	}
	lastCheckedMap().set(sourceId, nowMs);

	let resolvedPath: string;
	try {
		resolvedPath = resolveSourcePath(source.localPath, resolvePolicy());
	} catch (err) {
		return {
			ok: false,
			changed: false,
			skipped: "path_missing",
			added: [],
			modified: [],
			removed: [],
			error: err instanceof Error ? err.message : "Local path inaccessible.",
		};
	}

	let rootStat: fs.Stats;
	try {
		rootStat = fs.statSync(/* turbopackIgnore: true */ resolvedPath);
	} catch {
		return { ok: false, changed: false, skipped: "path_missing", added: [], modified: [], removed: [] };
	}

	// ── Case A: local_folder incremental stat-diff sync ──────────────────────
	if (source.storageKind === "local_folder") {
		if (!rootStat.isDirectory()) {
			return { ok: false, changed: false, skipped: "path_missing", added: [], modified: [], removed: [] };
		}
		const realRoot = fs.realpathSync(/* turbopackIgnore: true */ resolvedPath);
		const limits = effectiveSettings().agent.materials;
		const walked = walkFolderStats(realRoot, limits.maxFolderFiles);

		const oldManifest = source.sourceMeta?.fileManifest ?? [];
		const oldByPath = new Map(oldManifest.map((e) => [e.relPath, e]));
		const newByPath = new Map(walked.files.map((f) => [f.relPath, f]));

		const added: string[] = [];
		const modified: string[] = [];
		const removed: string[] = [];

		for (const f of walked.files) {
			const prev = oldByPath.get(f.relPath);
			if (!prev) {
				added.push(f.relPath);
			} else if (
				prev.sizeBytes !== f.sizeBytes ||
				(prev.mtimeMs !== undefined && Math.trunc(prev.mtimeMs) !== Math.trunc(f.mtimeMs)) ||
				prev.mtimeMs === undefined
			) {
				modified.push(f.relPath);
			}
		}
		for (const prev of oldManifest) {
			if (!newByPath.has(prev.relPath)) {
				removed.push(prev.relPath);
			}
		}

		// Fast path: 0 changes -> <5ms, 0 file reads, 0 DB writes, 0 LLM calls.
		// When explicitly forced by the learner, still resume partial/failed compilation.
		if (added.length === 0 && modified.length === 0 && removed.length === 0) {
			const recompiling = options.force ? maybeResumeIncompleteCompilation(sourceId) : false;
			return { ok: true, changed: false, ...(recompiling ? { recompiling: true } : {}), added: [], modified: [], removed: [] };
		}

		const changedSet = new Set([...added, ...modified]);
		const existingChunks = listCorpusChunksForSource(sourceId);
		const existingChunksByFile = new Map<string, CorpusChunkRecord[]>();
		for (const ch of existingChunks) {
			const rel = (ch.sectionPath[0] ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
			if (!rel) continue;
			const list = existingChunksByFile.get(rel) ?? [];
			list.push(ch);
			existingChunksByFile.set(rel, list);
		}

		const maxTextBytes = Math.max(1, limits.maxFolderTextMb) * 1024 * 1024;
		let totalSizeBytes = 0;
		let extractedTextBytes = 0;
		let skippedFileCount = walked.skippedFileCount;
		let truncatedExtraction = false;

		const nextManifest: CorpusSourceFileEntry[] = [];
		const nextChunks: CorpusChunkRecord[] = [];
		const nextOutline: CurriculumOutlineHeading[] = [];
		const fpHash = createHash("sha256").update(`folder:${realRoot}\n`);

		for (const item of walked.files) {
			options.signal?.throwIfAborted();
			totalSizeBytes += item.sizeBytes;
			fpHash.update(`${item.relPath}:${item.sizeBytes}:${Math.trunc(item.mtimeMs)}\n`);

			if (!changedSet.has(item.relPath)) {
				// Preserve unchanged file's existing manifest entry & chunk rows verbatim!
				const prevEntry = oldByPath.get(item.relPath)!;
				const prevFileChunks = existingChunksByFile.get(item.relPath) ?? [];
				nextManifest.push({
					...prevEntry,
					mtimeMs: Math.trunc(item.mtimeMs),
					chunkCount: prevFileChunks.length,
				});
				for (const ch of prevFileChunks) {
					nextChunks.push(ch);
					extractedTextBytes += Buffer.byteLength(ch.text, "utf8");
				}
				if (nextOutline.length < 180) {
					nextOutline.push({
						title: item.relPath,
						...(prevEntry.pageCount ? { page: prevEntry.pageCount } : {}),
						level: 1,
					});
				}
				continue;
			}

			if (item.sizeBytes === 0 || item.sizeBytes > MAX_FOLDER_SINGLE_FILE_BYTES) {
				skippedFileCount++;
				continue;
			}
			if (extractedTextBytes >= maxTextBytes) {
				truncatedExtraction = true;
				skippedFileCount++;
				continue;
			}

			try {
				const bytes = new Uint8Array(await fsp.readFile(/* turbopackIgnore: true */ item.absPath));
				const ingested = await documentIngestion.ingestBytes({
					name: path.basename(item.absPath),
					bytes,
					signal: options.signal,
					includeOutline: false,
					allowVisualOnlyPdf: true,
					maxFileBytes: MAX_FOLDER_SINGLE_FILE_BYTES,
					maxMarkdownBytes: Math.min(10 * 1024 * 1024, Math.max(256 * 1024, maxTextBytes - extractedTextBytes)),
					maxPdfPages: 1_500,
				});
				const fmt = mapCorpusFormat(ingested.format, item.relPath);
				const fileChunks = ingested.markdown.trim()
					? buildChunksForOneFolderFile(sourceId, source.title, item.relPath, ingested.markdown)
					: [];
				extractedTextBytes += Buffer.byteLength(ingested.markdown, "utf8");
				nextChunks.push(...fileChunks);
				nextManifest.push({
					relPath: item.relPath,
					format: fmt,
					sizeBytes: item.sizeBytes,
					mtimeMs: Math.trunc(item.mtimeMs),
					contentSha256: ingested.contentSha256,
					...(ingested.pageCount !== undefined ? { pageCount: ingested.pageCount } : {}),
					...(ingested.visualOnly ? { visualOnly: true } : {}),
					chunkCount: fileChunks.length,
				});
				if (nextOutline.length < 180) {
					nextOutline.push({
						title: item.relPath,
						...(ingested.pageCount ? { page: ingested.pageCount } : {}),
						level: 1,
					});
					if (ingested.markdown) {
						for (const h of extractMarkdownOutlineHeadings(ingested.markdown, 3)) {
							if (nextOutline.length >= 180) break;
							nextOutline.push({ title: `${item.relPath} · ${h.title}`, level: 2 });
						}
					}
				}
			} catch (err) {
				if (options.signal?.aborted) throw err;
				skippedFileCount++;
			}
		}

		// Re-number contiguous chunk_index preserving unchanged contentSha256 hashes.
		const renumbered: CorpusChunkRecord[] = nextChunks.map((ch, idx) => ({
			...ch,
			id: `${sourceId}#c${idx}`,
			chunkIndex: idx,
		}));
		const nextFp = fpHash.digest("hex");
		const nextMeta: CorpusSourceMeta = {
			...(source.sourceMeta ?? {}),
			fileCount: nextManifest.length,
			...(skippedFileCount > 0 ? { skippedFileCount } : {}),
			fileManifest: nextManifest,
			...(truncatedExtraction ? { truncatedExtraction: true } : {}),
		};
		const nowIso = new Date().toISOString();

		withDb((db, dataDir) => {
			withTransaction(db, () => {
				db.prepare(
					`UPDATE corpus_sources
					 SET file_size_bytes = ?, file_mtime_ms = ?, content_fp = ?, outline_json = ?,
					     source_meta_json = ?, updated_at = ?
					 WHERE id = ?`,
				).run(
					totalSizeBytes,
					rootStat.mtimeMs,
					nextFp,
					JSON.stringify(nextOutline),
					JSON.stringify(nextMeta),
					nowIso,
					sourceId,
				);
				writeCorpusChunkRecordsTx(db, sourceId, source.title, renumbered, {
					preserveSectionSummaries: true,
				});
			});
			invalidateVectorScanCache(dataDir, "corpus_chunk");
		});

		markDossierPending(sourceId, nextFp);
		if (renumbered.length > 0) embeddingService.enqueueCorpusChunkEmbeddings(sourceId);
		enqueueCorpusCompilation(sourceId);
		notifyCurriculaForSource(sourceId);

		return {
			ok: true,
			changed: true,
			added,
			modified,
			removed,
			totalChunks: renumbered.length,
		};
	}

	// ── Case B: single local_path file stat check ────────────────────────────
	if (!rootStat.isFile()) {
		return { ok: false, changed: false, skipped: "path_missing", added: [], modified: [], removed: [] };
	}
	if (
		source.fileSizeBytes === rootStat.size &&
		source.fileMtimeMs !== null &&
		source.fileMtimeMs !== undefined &&
		Math.trunc(source.fileMtimeMs) === Math.trunc(rootStat.mtimeMs)
	) {
		const recompiling = options.force ? maybeResumeIncompleteCompilation(sourceId) : false;
		return { ok: true, changed: false, ...(recompiling ? { recompiling: true } : {}), added: [], modified: [], removed: [] };
	}
	if (rootStat.size > MAX_DESKTOP_LOCAL_FILE_BYTES) {
		return { ok: false, changed: false, added: [], modified: [], removed: [], error: "Local file exceeds 512 MiB limit." };
	}

	const filename = path.basename(resolvedPath);
	const bytes = new Uint8Array(await fsp.readFile(/* turbopackIgnore: true */ resolvedPath));
	const isPdf = /\.pdf$/i.test(filename);
	let totalChunks = 0;
	let nextFp = "";

	if (isPdf && rootStat.size > 64 * 1024 * 1024) {
		const streamed = await streamPdfToChunkRecords({
			corpusSourceId: sourceId,
			title: source.title,
			bytes,
			signal: options.signal,
		});
		nextFp = createHash("sha256")
			.update(`largepdf:${resolvedPath}:${rootStat.size}:${Math.trunc(rootStat.mtimeMs)}`)
			.digest("hex");
		stores.curriculumStore.updateCorpusSourceLocation(sourceId, {
			fileSizeBytes: rootStat.size,
			fileMtimeMs: rootStat.mtimeMs,
			contentFp: nextFp,
			outline: streamed.outline,
			pageCount: streamed.pageCount,
			extractedMarkdown: streamed.previewMarkdown,
			sourceMeta: streamed.sourceMeta,
		});
		replaceCorpusChunkRecords(sourceId, source.title, streamed.chunkRecords);
		totalChunks = streamed.chunkRecords.length;
	} else {
		const ingested = await documentIngestion.ingestBytes({
			name: filename,
			bytes,
			signal: options.signal,
			includeOutline: true,
			allowVisualOnlyPdf: true,
			maxFileBytes: MAX_DESKTOP_LOCAL_FILE_BYTES,
			maxMarkdownBytes: 16 * 1024 * 1024,
			maxPdfPages: 2_500,
		});
		nextFp = ingested.contentSha256;
		const outline = ingested.outline?.outline?.length
			? flattenPdfOutline(ingested.outline.outline)
			: extractMarkdownOutlineHeadings(ingested.markdown);
		const nextMeta: CorpusSourceMeta = {
			...(source.sourceMeta ?? {}),
			...(ingested.visualOnly ? { visualOnly: true } : { visualOnly: false }),
			...(ingested.imageOnlyPages?.length
				? {
						imageOnlyPages: ingested.imageOnlyPages.slice(0, 500),
						imageOnlyPageCount: ingested.imageOnlyPages.length,
					}
				: {}),
		};
		stores.curriculumStore.updateCorpusSourceLocation(sourceId, {
			fileSizeBytes: rootStat.size,
			fileMtimeMs: rootStat.mtimeMs,
			contentFp: nextFp,
			outline,
			pageCount: ingested.pageCount ?? ingested.outline?.pageCount ?? null,
			extractedMarkdown: ingested.visualOnly ? null : ingested.markdown.slice(0, 200_000),
			sourceMeta: nextMeta,
		});
		totalChunks = ingested.markdown.trim()
			? indexCorpusSourceChunks(sourceId, source.title, ingested.markdown).length
			: 0;
	}

	withDb((_db, dataDir) => invalidateVectorScanCache(dataDir, "corpus_chunk"));
	markDossierPending(sourceId, nextFp);
	if (totalChunks > 0) embeddingService.enqueueCorpusChunkEmbeddings(sourceId);
	enqueueCorpusCompilation(sourceId);
	notifyCurriculaForSource(sourceId);

	return {
		ok: true,
		changed: true,
		added: [],
		modified: [filename],
		removed: [],
		totalChunks,
	};
}
