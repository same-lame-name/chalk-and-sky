/**
 * Unified Study Corpus attachment, relink, and detachment service (`Stage B-1` + Phase 2A).
 *
 * Enforces the Single Attachment Invariant across Curricula and Standalone Chats:
 *  - `{ localPath }` / `{ relinkLocalPath }` strictly rejected with HTTP 403 when
 *    `browserOnlyMode() === true`.
 *  - In Desktop mode, validates every path through `resolveSourcePath()` (`fs-shared.ts`
 *    including `isSensitivePath` + configured file-access policy).
 *  - Supports:
 *      • Regular files (PDF, DOCX, EPUB, HTML, MD, TXT, code) up to 512 MiB
 *      • Scanned / screenshot / visual-only PDFs (`visualOnly: true`, never rejected as "OCR not supported")
 *      • Massive >64 MiB / >1,000-page textbooks via streaming 25-page batch chunk indexing
 *      • Desktop study folders (`storageKind: "local_folder"`, `format: "folder"`) respecting
 *        configurable `agent.materials.maxFolderFiles` & `maxFolderTextMb`
 *      • Web multipart uploads stored in content-addressed `blobs` (`storageKind: "blob"`)
 */
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { emit } from "../core/events.ts";
import type {
	CorpusSource,
	CorpusSourceFormat,
	CorpusSourceMeta,
	CurriculumOutlineHeading,
	CurriculumSourceAttachment,
	CurriculumSourceContextMode,
} from "../core/contracts/curriculum.ts";
import { resolvePolicy } from "../agent/tools/file-access.ts";
import { resolveSourcePath } from "../agent/tools/fs-shared.ts";
import { FormBodyLimitError, readBoundedFormData } from "../../lib/bounded-form-data.ts";
import { storeBlobBytes } from "../store/sqlite/blobs.ts";
import { withDb } from "../store/sqlite/db.ts";
import {
	countCorpusChunks,
	ensureCorpusSourceIndexed,
	indexCorpusFolderChunks,
	indexCorpusSourceChunks,
	linkChatSource,
	replaceCorpusChunkRecords,
} from "../store/corpus-chunks.ts";
import { upsertCorpusSourceDossier } from "../store/corpus-compilation.ts";
import {
	extractMarkdownOutlineHeadings,
	flattenPdfOutline,
	inspectLocalFolderForCorpus,
	mapCorpusFormat,
	streamPdfToChunkRecords,
} from "./corpus-folder-ingest.ts";
import { enqueueCorpusCompilation } from "./corpus-compiler.ts";
import { browserOnlyMode } from "./desktop-access.ts";
import { embeddingService } from "./embeddings.ts";
import {
	documentIngestion,
	MAX_DOCUMENT_BODY_BYTES,
	MAX_DOCUMENT_FILE_BYTES,
	type IngestedDocumentFormat,
} from "./document-ingestion.ts";
import { PluginHostError } from "./plugin-host.ts";
import { effectiveSettings, stores } from "./stores.ts";

export const MAX_DESKTOP_LOCAL_SOURCE_BYTES = 512 * 1024 * 1024; // 512 MiB textbooks
const FULL_EXTRACTION_LOCAL_PDF_THRESHOLD_BYTES = 64 * 1024 * 1024;
const MAX_STORED_MARKDOWN_CHARS = 200_000;

export class CurriculumSourceError extends Error {
	constructor(
		public readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "CurriculumSourceError";
	}
}

function guessMimeForFormat(fmt: CorpusSourceFormat): string {
	switch (fmt) {
		case "pdf":
			return "application/pdf";
		case "docx":
			return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
		case "epub":
			return "application/epub+zip";
		case "html":
			return "text/html";
		case "markdown":
			return "text/markdown";
		default:
			return "text/plain";
	}
}

function boundExtractedMarkdown(markdown: string | undefined | null): string | null {
	if (!markdown) return null;
	if (markdown.length <= MAX_STORED_MARKDOWN_CHARS) return markdown;
	return `${markdown.slice(0, MAX_STORED_MARKDOWN_CHARS)}\n\n…[excerpt truncated at 200k characters]`;
}

function toSourceError(error: unknown): CurriculumSourceError {
	if (error instanceof CurriculumSourceError) return error;
	if (error instanceof PluginHostError) return new CurriculumSourceError(error.status, error.message);
	const msg = error instanceof Error ? error.message : "Could not attach source.";
	if (/sensitive|blocked|not allowed|outside|permission/i.test(msg)) {
		return new CurriculumSourceError(403, msg);
	}
	return new CurriculumSourceError(400, msg);
}

/**
 * Ingest and persist one uploaded binary file into `corpus_sources` + `corpus_chunks`
 * (allowing scanned/visual-only PDFs and streaming very large PDFs).
 * Shared by Curricula and Standalone Chats.
 */
export async function ingestUploadedBytesToCorpus(params: {
	name: string;
	mimeType?: string;
	bytes: Uint8Array;
	signal?: AbortSignal;
}): Promise<{ source: CorpusSource; chunkCount: number; notices: string[] }> {
	const { name, bytes, signal } = params;
	const isPdfExt = /\.pdf$/i.test(name) || (bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d);
	const title = path.basename(name, path.extname(name)) || name;

	try {
		const ingested = await documentIngestion.ingestBytes({
			name,
			bytes,
			signal,
			includeOutline: true,
			allowVisualOnlyPdf: true,
			maxMarkdownBytes: 16 * 1024 * 1024,
			maxPdfPages: 2_500,
		});
		const existing = stores.curriculumStore.findCorpusSourceByFingerprint(ingested.contentSha256);
		if (existing) {
			let chunkCount = ensureCorpusSourceIndexed(existing);
			if (chunkCount === 0 && ingested.markdown.trim()) {
				chunkCount = indexCorpusSourceChunks(existing.id, existing.title, ingested.markdown).length;
			}
			if (chunkCount > 0) embeddingService.enqueueCorpusChunkEmbeddings(existing.id);
			return { source: existing, chunkCount, notices: ingested.notices };
		}

		const format = mapCorpusFormat(ingested.format, name);
		const mimeType = params.mimeType || guessMimeForFormat(format);
		const blobId = withDb((db, dataDir) => storeBlobBytes(db, dataDir, Buffer.from(bytes), mimeType));
		const outline = ingested.outline?.outline?.length
			? flattenPdfOutline(ingested.outline.outline)
			: extractMarkdownOutlineHeadings(ingested.markdown);
		const sourceMeta: CorpusSourceMeta | undefined =
			ingested.visualOnly || ingested.imageOnlyPages?.length
				? {
						...(ingested.visualOnly ? { visualOnly: true } : {}),
						...(ingested.imageOnlyPages?.length
							? {
									imageOnlyPages: ingested.imageOnlyPages.slice(0, 500),
									imageOnlyPageCount: ingested.imageOnlyPages.length,
								}
							: {}),
					}
				: undefined;

		const created = stores.curriculumStore.createCorpusSource({
			title,
			format,
			storageKind: "blob",
			blobId,
			fileSizeBytes: bytes.byteLength,
			contentFp: ingested.contentSha256,
			outline,
			pageCount: ingested.pageCount ?? ingested.outline?.pageCount ?? null,
			extractedMarkdown: ingested.visualOnly ? null : boundExtractedMarkdown(ingested.markdown),
			sourceMeta,
		});
		const chunkCount = ingested.markdown.trim()
			? indexCorpusSourceChunks(created.id, created.title, ingested.markdown).length
			: 0;
		if (chunkCount > 0) embeddingService.enqueueCorpusChunkEmbeddings(created.id);
		return { source: created, chunkCount, notices: ingested.notices };
	} catch (err) {
		if (signal?.aborted) throw err;
		// Streaming fallback for unusually long uploaded PDFs (>2,500 pages or >16 MiB markdown).
		if (isPdfExt && err instanceof PluginHostError && (err.status === 413 || /too long/i.test(err.message))) {
			const fp = createHash("sha256").update(bytes).digest("hex");
			const existing = stores.curriculumStore.findCorpusSourceByFingerprint(fp);
			if (existing) {
				return { source: existing, chunkCount: countCorpusChunks(existing.id), notices: [] };
			}
			const blobId = withDb((db, dataDir) => storeBlobBytes(db, dataDir, Buffer.from(bytes), "application/pdf"));
			const created = stores.curriculumStore.createCorpusSource({
				title,
				format: "pdf",
				storageKind: "blob",
				blobId,
				fileSizeBytes: bytes.byteLength,
				contentFp: fp,
				outline: [],
				pageCount: null,
				extractedMarkdown: null,
			});
			const streamed = await streamPdfToChunkRecords({
				corpusSourceId: created.id,
				title,
				bytes,
				signal,
			});
			replaceCorpusChunkRecords(created.id, title, streamed.chunkRecords);
			const updated =
				stores.curriculumStore.updateCorpusSourceLocation(created.id, {
					outline: streamed.outline,
					pageCount: streamed.pageCount,
					extractedMarkdown: streamed.previewMarkdown,
					sourceMeta: streamed.sourceMeta,
				}) ?? created;
			if (streamed.chunkRecords.length > 0) embeddingService.enqueueCorpusChunkEmbeddings(updated.id);
			return {
				source: updated,
				chunkCount: streamed.chunkRecords.length,
				notices: streamed.visualOnly
					? ["Image-only PDF attached — pages will be inspected visually by your teacher."]
					: [],
			};
		}
		throw err;
	}
}

export async function attachUploadedCurriculumSource(
	curriculumId: string,
	request: Request,
	signal?: AbortSignal,
): Promise<CurriculumSourceAttachment> {
	if (!stores.curriculumStore.getCurriculum(curriculumId)) {
		throw new CurriculumSourceError(404, "Curriculum not found.");
	}
	let form: FormData;
	try {
		form = await readBoundedFormData(request, MAX_DOCUMENT_BODY_BYTES, signal);
	} catch (error) {
		if (error instanceof FormBodyLimitError) {
			throw new CurriculumSourceError(413, "File upload is too large. Max 25 MiB in browser mode.");
		}
		throw new CurriculumSourceError(400, "Could not read the uploaded file.");
	}
	const file = form.get("file");
	if (!(file instanceof File)) {
		throw new CurriculumSourceError(400, "Expected a file field in the multipart upload.");
	}
	if (file.size > MAX_DOCUMENT_FILE_BYTES) {
		throw new CurriculumSourceError(413, "File exceeds the 25 MiB upload limit.");
	}
	const rawContextMode = form.get("contextMode");
	const contextMode: CurriculumSourceContextMode =
		rawContextMode === "off" || rawContextMode === "full" ? rawContextMode : "summary";

	const bytes = new Uint8Array(await file.arrayBuffer());
	try {
		const { source } = await ingestUploadedBytesToCorpus({
			name: file.name,
			mimeType: file.type || undefined,
			bytes,
			signal,
		});
		const attached = stores.curriculumStore.attachSource(curriculumId, source.id, contextMode);
		if (!attached) throw new CurriculumSourceError(404, "Curriculum not found.");
		enqueueCorpusCompilation(source.id);
		emit("curriculum-changed", { curriculumId });
		return attached;
	} catch (error) {
		throw toSourceError(error);
	}
}

export async function attachUrlCurriculumSource(
	curriculumId: string,
	rawUrl: string,
	contextMode: CurriculumSourceContextMode = "summary",
	signal?: AbortSignal,
): Promise<CurriculumSourceAttachment> {
	if (!stores.curriculumStore.getCurriculum(curriculumId)) {
		throw new CurriculumSourceError(404, "Curriculum not found.");
	}
	try {
		const ingested = await documentIngestion.ingestUrl(rawUrl, signal);
		const existing =
			stores.curriculumStore.findCorpusSourceByCanonicalUrl(ingested.canonicalUrl) ??
			stores.curriculumStore.findCorpusSourceByFingerprint(ingested.contentSha256);
		if (existing) {
			if (ensureCorpusSourceIndexed(existing) === 0 && ingested.markdown.trim()) {
				indexCorpusSourceChunks(existing.id, existing.title, ingested.markdown);
			}
			embeddingService.enqueueCorpusChunkEmbeddings(existing.id);
			const attached = stores.curriculumStore.attachSource(curriculumId, existing.id, contextMode);
			if (!attached) throw new CurriculumSourceError(404, "Curriculum not found.");
			enqueueCorpusCompilation(existing.id);
			emit("curriculum-changed", { curriculumId });
			return attached;
		}

		const created = stores.curriculumStore.createCorpusSource({
			title: ingested.title || ingested.canonicalUrl,
			format: "url",
			storageKind: "url",
			sourceUrl: ingested.url,
			canonicalUrl: ingested.canonicalUrl,
			fileSizeBytes: Buffer.byteLength(ingested.markdown, "utf8"),
			contentFp: ingested.contentSha256,
			outline: extractMarkdownOutlineHeadings(ingested.markdown),
			extractedMarkdown: boundExtractedMarkdown(ingested.markdown),
		});
		indexCorpusSourceChunks(created.id, created.title, ingested.markdown);
		embeddingService.enqueueCorpusChunkEmbeddings(created.id);
		const attached = stores.curriculumStore.attachSource(curriculumId, created.id, contextMode);
		if (!attached) throw new CurriculumSourceError(404, "Curriculum not found.");
		enqueueCorpusCompilation(created.id);
		emit("curriculum-changed", { curriculumId });
		return attached;
	} catch (error) {
		throw toSourceError(error);
	}
}

interface InspectedLocalSource {
	readonly kind: "file" | "folder";
	readonly resolvedPath: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly storageKind: "local_path" | "local_folder";
	readonly fileSizeBytes: number;
	readonly fileMtimeMs: number;
	readonly contentFp: string;
	readonly outline: CurriculumOutlineHeading[];
	readonly pageCount: number | null;
	readonly extractedMarkdown: string | null;
	readonly fullMarkdown: string | null;
	readonly sourceMeta?: CorpusSourceMeta;
	readonly folderFiles?: readonly { relPath: string; markdown: string }[];
	readonly largePdfBytes?: Uint8Array;
}

async function inspectValidatedLocalPath(
	rawPath: string,
	signal?: AbortSignal,
	options?: { allowDirectory?: boolean },
): Promise<InspectedLocalSource> {
	if (browserOnlyMode()) {
		throw new CurriculumSourceError(403, "Local path links are available in the Chalk & Sky desktop app.");
	}
	let resolvedPath: string;
	try {
		resolvedPath = resolveSourcePath(rawPath, resolvePolicy());
	} catch (error) {
		throw toSourceError(error);
	}

	let stat: fs.Stats;
	try {
		stat = fs.statSync(/* turbopackIgnore: true */ resolvedPath);
	} catch {
		throw new CurriculumSourceError(404, "The selected local file or folder could not be found.");
	}

	if (stat.isDirectory()) {
		if (options?.allowDirectory === false) {
			throw new CurriculumSourceError(400, "Select a file to replace this material, not a folder.");
		}
		const limits = effectiveSettings().agent.materials;
		const folder = await inspectLocalFolderForCorpus({
			resolvedDir: resolvedPath,
			maxFolderFiles: limits.maxFolderFiles,
			maxFolderTextMb: limits.maxFolderTextMb,
			signal,
		});
		return {
			kind: "folder",
			resolvedPath: folder.resolvedPath,
			title: folder.title,
			format: "folder",
			storageKind: "local_folder",
			fileSizeBytes: folder.totalSizeBytes,
			fileMtimeMs: folder.folderMtimeMs,
			contentFp: folder.contentFp,
			outline: folder.outline,
			pageCount: null,
			extractedMarkdown: null,
			fullMarkdown: null,
			sourceMeta: folder.sourceMeta,
			folderFiles: folder.fileChunks,
		};
	}

	if (!stat.isFile()) {
		throw new CurriculumSourceError(400, "Local source path must point to a regular file or folder.");
	}
	if (stat.size > MAX_DESKTOP_LOCAL_SOURCE_BYTES) {
		throw new CurriculumSourceError(413, "Local file exceeds the 512 MiB textbook limit.");
	}

	const filename = path.basename(resolvedPath);
	const title = path.basename(resolvedPath, path.extname(resolvedPath)) || filename;
	const isPdfExt = /\.pdf$/i.test(filename);

	// Very large PDFs (>64 MiB): stream page-by-page into corpus_chunks rather than inflating one giant string.
	if (isPdfExt && stat.size > FULL_EXTRACTION_LOCAL_PDF_THRESHOLD_BYTES) {
		const pdfBytes = new Uint8Array(await fsp.readFile(/* turbopackIgnore: true */ resolvedPath));
		const fp = createHash("sha256")
			.update(`largepdf:${resolvedPath}:${stat.size}:${Math.trunc(stat.mtimeMs)}`)
			.digest("hex");
		return {
			kind: "file",
			resolvedPath,
			title,
			format: "pdf",
			storageKind: "local_path",
			fileSizeBytes: stat.size,
			fileMtimeMs: stat.mtimeMs,
			contentFp: fp,
			outline: [],
			pageCount: null,
			extractedMarkdown: null,
			fullMarkdown: null,
			largePdfBytes: pdfBytes,
		};
	}

	const bytes = new Uint8Array(await fsp.readFile(/* turbopackIgnore: true */ resolvedPath));
	try {
		const ingested = await documentIngestion.ingestBytes({
			name: filename,
			bytes,
			signal,
			includeOutline: true,
			allowVisualOnlyPdf: true,
			maxFileBytes: MAX_DESKTOP_LOCAL_SOURCE_BYTES,
			maxMarkdownBytes: 16 * 1024 * 1024,
			maxPdfPages: 2_500,
		});
		const format = mapCorpusFormat(ingested.format, filename);
		const outline = ingested.outline?.outline?.length
			? flattenPdfOutline(ingested.outline.outline)
			: extractMarkdownOutlineHeadings(ingested.markdown);
		const sourceMeta: CorpusSourceMeta | undefined =
			ingested.visualOnly || ingested.imageOnlyPages?.length
				? {
						...(ingested.visualOnly ? { visualOnly: true } : {}),
						...(ingested.imageOnlyPages?.length
							? {
									imageOnlyPages: ingested.imageOnlyPages.slice(0, 500),
									imageOnlyPageCount: ingested.imageOnlyPages.length,
								}
							: {}),
					}
				: undefined;

		return {
			kind: "file",
			resolvedPath,
			title,
			format,
			storageKind: "local_path",
			fileSizeBytes: stat.size,
			fileMtimeMs: stat.mtimeMs,
			contentFp: ingested.contentSha256,
			outline,
			pageCount: ingested.pageCount ?? ingested.outline?.pageCount ?? null,
			extractedMarkdown: ingested.visualOnly ? null : boundExtractedMarkdown(ingested.markdown),
			fullMarkdown: ingested.visualOnly ? null : ingested.markdown,
			sourceMeta,
		};
	} catch (err) {
		if (signal?.aborted) throw err;
		if (isPdfExt && err instanceof PluginHostError && (err.status === 413 || /too long/i.test(err.message))) {
			const fp = createHash("sha256")
				.update(`largepdf:${resolvedPath}:${stat.size}:${Math.trunc(stat.mtimeMs)}`)
				.digest("hex");
			return {
				kind: "file",
				resolvedPath,
				title,
				format: "pdf",
				storageKind: "local_path",
				fileSizeBytes: stat.size,
				fileMtimeMs: stat.mtimeMs,
				contentFp: fp,
				outline: [],
				pageCount: null,
				extractedMarkdown: null,
				fullMarkdown: null,
				largePdfBytes: bytes,
			};
		}
		throw err;
	}
}

async function persistInspectedLocalSource(
	inspected: InspectedLocalSource,
	signal?: AbortSignal,
): Promise<{ source: CorpusSource; chunkCount: number }> {
	const existing = stores.curriculumStore.findCorpusSourceByFingerprint(inspected.contentFp);
	if (existing) {
		let chunkCount = ensureCorpusSourceIndexed(existing);
		if (chunkCount === 0 && inspected.folderFiles?.length) {
			chunkCount = indexCorpusFolderChunks(existing.id, existing.title, inspected.folderFiles).totalChunks;
		} else if (chunkCount === 0 && inspected.fullMarkdown?.trim()) {
			chunkCount = indexCorpusSourceChunks(existing.id, existing.title, inspected.fullMarkdown).length;
		} else if (chunkCount === 0 && inspected.largePdfBytes) {
			const streamed = await streamPdfToChunkRecords({
				corpusSourceId: existing.id,
				title: existing.title,
				bytes: inspected.largePdfBytes,
				signal,
			});
			replaceCorpusChunkRecords(existing.id, existing.title, streamed.chunkRecords);
			stores.curriculumStore.updateCorpusSourceLocation(existing.id, {
				outline: streamed.outline,
				pageCount: streamed.pageCount,
				extractedMarkdown: streamed.previewMarkdown,
				sourceMeta: streamed.sourceMeta,
			});
			chunkCount = streamed.chunkRecords.length;
		}
		if (chunkCount > 0) embeddingService.enqueueCorpusChunkEmbeddings(existing.id);
		const refreshed = stores.curriculumStore.getCorpusSource(existing.id) ?? existing;
		return { source: refreshed, chunkCount };
	}

	const created = stores.curriculumStore.createCorpusSource({
		title: inspected.title,
		format: inspected.format,
		storageKind: inspected.storageKind,
		localPath: inspected.resolvedPath,
		fileSizeBytes: inspected.fileSizeBytes,
		fileMtimeMs: inspected.fileMtimeMs,
		contentFp: inspected.contentFp,
		outline: inspected.outline,
		pageCount: inspected.pageCount,
		extractedMarkdown: inspected.extractedMarkdown,
		sourceMeta: inspected.sourceMeta,
	});

	let finalSource = created;
	let chunkCount = 0;

	if (inspected.kind === "folder" && inspected.folderFiles) {
		const folderIdx = indexCorpusFolderChunks(created.id, created.title, inspected.folderFiles);
		chunkCount = folderIdx.totalChunks;
		if (inspected.sourceMeta?.fileManifest) {
			const enrichedManifest = inspected.sourceMeta.fileManifest.map((entry) => ({
				...entry,
				chunkCount: folderIdx.chunkCountsByFile.get(entry.relPath) ?? 0,
			}));
			finalSource =
				stores.curriculumStore.updateCorpusSourceLocation(created.id, {
					sourceMeta: { ...inspected.sourceMeta, fileManifest: enrichedManifest },
				}) ?? created;
		}
	} else if (inspected.largePdfBytes) {
		const streamed = await streamPdfToChunkRecords({
			corpusSourceId: created.id,
			title: created.title,
			bytes: inspected.largePdfBytes,
			signal,
		});
		replaceCorpusChunkRecords(created.id, created.title, streamed.chunkRecords);
		chunkCount = streamed.chunkRecords.length;
		finalSource =
			stores.curriculumStore.updateCorpusSourceLocation(created.id, {
				outline: streamed.outline,
				pageCount: streamed.pageCount,
				extractedMarkdown: streamed.previewMarkdown,
				sourceMeta: streamed.sourceMeta,
			}) ?? created;
	} else if (inspected.fullMarkdown?.trim()) {
		chunkCount = indexCorpusSourceChunks(created.id, created.title, inspected.fullMarkdown).length;
	}

	if (chunkCount > 0) {
		embeddingService.enqueueCorpusChunkEmbeddings(finalSource.id);
	}
	return { source: finalSource, chunkCount };
}

export async function attachLocalPathCurriculumSource(
	curriculumId: string,
	localPath: string,
	contextMode: CurriculumSourceContextMode = "summary",
	signal?: AbortSignal,
): Promise<CurriculumSourceAttachment> {
	if (!stores.curriculumStore.getCurriculum(curriculumId)) {
		throw new CurriculumSourceError(404, "Curriculum not found.");
	}
	try {
		const inspected = await inspectValidatedLocalPath(localPath, signal, { allowDirectory: true });
		const { source } = await persistInspectedLocalSource(inspected, signal);
		const attached = stores.curriculumStore.attachSource(curriculumId, source.id, contextMode);
		if (!attached) throw new CurriculumSourceError(404, "Curriculum not found.");
		enqueueCorpusCompilation(source.id);
		emit("curriculum-changed", { curriculumId });
		return attached;
	} catch (error) {
		throw toSourceError(error);
	}
}

/**
 * Unified Desktop local file or folder attachment for standalone Chats (Lessons, Practice, Plugin Modes).
 * Persists into `corpus_sources` + `corpus_chunks` + `chat_sources` identically to Curricula.
 */
export async function attachLocalPathChatSource(
	chatId: string,
	localPath: string,
	signal?: AbortSignal,
): Promise<{ source: CorpusSource; chunkCount: number }> {
	if (!(stores.chatStore.getChatMeta?.(chatId) ?? stores.chatStore.getChat(chatId))) {
		throw new CurriculumSourceError(404, "Session not found.");
	}
	try {
		const inspected = await inspectValidatedLocalPath(localPath, signal, { allowDirectory: true });
		const { source, chunkCount } = await persistInspectedLocalSource(inspected, signal);
		linkChatSource(chatId, source.id);
		enqueueCorpusCompilation(source.id);
		return { source, chunkCount };
	} catch (error) {
		throw toSourceError(error);
	}
}

export type RelinkCurriculumSourceResult =
	| {
			readonly status: "mismatch";
			readonly existingTitle: string;
			readonly pickedTitle: string;
			readonly sharedCurriculumCount: number;
	  }
	| {
			readonly status: "relinked";
			readonly attachment: CurriculumSourceAttachment;
			readonly healedCurriculumCount: number;
			readonly forked: boolean;
	  };

export async function relinkLocalPathCurriculumSource(
	curriculumId: string,
	sourceId: string,
	relinkLocalPath: string,
	options?: { confirmReplace?: boolean; signal?: AbortSignal } | AbortSignal,
): Promise<RelinkCurriculumSourceResult> {
	const confirmReplace =
		options && typeof options === "object" && "confirmReplace" in options
			? Boolean(options.confirmReplace)
			: false;
	const signal =
		options && typeof options === "object" && "signal" in options
			? options.signal
			: options instanceof AbortSignal
				? options
				: undefined;

	const snapshot = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snapshot) throw new CurriculumSourceError(404, "Curriculum not found.");
	const link = snapshot.sources.find((s) => s.corpusSourceId === sourceId);
	if (!link) throw new CurriculumSourceError(404, "Attached source not found.");
	const isFolderSource = link.source.storageKind === "local_folder";
	try {
		const inspected = await inspectValidatedLocalPath(relinkLocalPath, signal, { allowDirectory: isFolderSource });
		if (isFolderSource && inspected.kind !== "folder") {
			throw new CurriculumSourceError(400, "Select a folder to relink this folder material.");
		}
		const sharedCount = stores.curriculumStore.countCurriculaUsingSource?.(sourceId) ?? 1;
		const existingFp = link.source.contentFp;
		const fpDiffers = Boolean(existingFp && inspected.contentFp && existingFp !== inspected.contentFp);

		if (fpDiffers && !confirmReplace) {
			return {
				status: "mismatch",
				existingTitle: link.source.title,
				pickedTitle: inspected.title,
				sharedCurriculumCount: sharedCount,
			};
		}

		// Copy-on-relink safety net: if replacing with a DIFFERENT file while multiple
		// curricula share the original corpus_source, fork a fresh row for this curriculum only.
		if (fpDiffers && sharedCount > 1 && stores.curriculumStore.replaceCurriculumSourceLink) {
			const forked = stores.curriculumStore.replaceCurriculumSourceLink(curriculumId, sourceId, {
				title: inspected.title,
				format: inspected.format,
				storageKind: inspected.storageKind,
				localPath: inspected.resolvedPath,
				fileSizeBytes: inspected.fileSizeBytes,
				fileMtimeMs: inspected.fileMtimeMs,
				contentFp: inspected.contentFp,
				outline: inspected.outline,
				pageCount: inspected.pageCount,
				extractedMarkdown: inspected.extractedMarkdown,
				sourceMeta: inspected.sourceMeta,
			});
			if (!forked) throw new CurriculumSourceError(404, "Attached source not found.");
			if (inspected.kind === "folder" && inspected.folderFiles) {
				indexCorpusFolderChunks(forked.corpusSourceId, forked.source.title, inspected.folderFiles);
				embeddingService.enqueueCorpusChunkEmbeddings(forked.corpusSourceId);
			} else if (inspected.largePdfBytes) {
				const streamed = await streamPdfToChunkRecords({
					corpusSourceId: forked.corpusSourceId,
					title: forked.source.title,
					bytes: inspected.largePdfBytes,
					signal,
				});
				replaceCorpusChunkRecords(forked.corpusSourceId, forked.source.title, streamed.chunkRecords);
				stores.curriculumStore.updateCorpusSourceLocation(forked.corpusSourceId, {
					outline: streamed.outline,
					pageCount: streamed.pageCount,
					extractedMarkdown: streamed.previewMarkdown,
					sourceMeta: streamed.sourceMeta,
				});
				if (streamed.chunkRecords.length > 0) embeddingService.enqueueCorpusChunkEmbeddings(forked.corpusSourceId);
			} else if (inspected.fullMarkdown?.trim()) {
				indexCorpusSourceChunks(forked.corpusSourceId, forked.source.title, inspected.fullMarkdown);
				embeddingService.enqueueCorpusChunkEmbeddings(forked.corpusSourceId);
			}
			upsertCorpusSourceDossier({
				corpusSourceId: forked.corpusSourceId,
				contentFp: inspected.contentFp,
				compileStatus: "pending",
				compileError: null,
			});
			enqueueCorpusCompilation(forked.corpusSourceId);
			emit("curriculum-changed", { curriculumId });
			return {
				status: "relinked",
				attachment: forked,
				healedCurriculumCount: 1,
				forked: true,
			};
		}

		stores.curriculumStore.updateCorpusSourceLocation(sourceId, {
			...(fpDiffers ? { title: inspected.title } : {}),
			localPath: inspected.resolvedPath,
			fileSizeBytes: inspected.fileSizeBytes,
			fileMtimeMs: inspected.fileMtimeMs,
			contentFp: inspected.contentFp,
			outline: inspected.outline,
			pageCount: inspected.pageCount,
			extractedMarkdown: inspected.extractedMarkdown,
			sourceMeta: inspected.sourceMeta,
		});
		const refreshed = stores.curriculumStore.getCurriculumSnapshot(curriculumId)?.sources.find(
			(s) => s.corpusSourceId === sourceId,
		);
		if (!refreshed) throw new CurriculumSourceError(404, "Attached source not found.");
		if (inspected.kind === "folder" && inspected.folderFiles) {
			indexCorpusFolderChunks(sourceId, refreshed.source.title, inspected.folderFiles);
			embeddingService.enqueueCorpusChunkEmbeddings(sourceId);
		} else if (inspected.largePdfBytes) {
			const streamed = await streamPdfToChunkRecords({
				corpusSourceId: sourceId,
				title: refreshed.source.title,
				bytes: inspected.largePdfBytes,
				signal,
			});
			replaceCorpusChunkRecords(sourceId, refreshed.source.title, streamed.chunkRecords);
			stores.curriculumStore.updateCorpusSourceLocation(sourceId, {
				outline: streamed.outline,
				pageCount: streamed.pageCount,
				extractedMarkdown: streamed.previewMarkdown,
				sourceMeta: streamed.sourceMeta,
			});
			if (streamed.chunkRecords.length > 0) embeddingService.enqueueCorpusChunkEmbeddings(sourceId);
		} else if (inspected.fullMarkdown?.trim()) {
			indexCorpusSourceChunks(sourceId, refreshed.source.title, inspected.fullMarkdown);
			embeddingService.enqueueCorpusChunkEmbeddings(sourceId);
		}
		if (fpDiffers) {
			withDb((db) => {
				db.prepare(`DELETE FROM corpus_extracted_problems WHERE corpus_source_id = ?`).run(sourceId);
				db.prepare(`DELETE FROM corpus_vision_pages WHERE corpus_source_id = ?`).run(sourceId);
			});
			upsertCorpusSourceDossier({
				corpusSourceId: sourceId,
				contentFp: inspected.contentFp,
				compileStatus: "pending",
				compileError: null,
				pedagogicalVoice: "",
				overallArc: "",
				notationConventions: "",
				windowsTotal: 0,
				windowsDone: 0,
				extractedProblemCount: 0,
			});
			enqueueCorpusCompilation(sourceId, { force: true });
		}
		emit("curriculum-changed", { curriculumId });
		return {
			status: "relinked",
			attachment: refreshed,
			healedCurriculumCount: sharedCount,
			forked: false,
		};
	} catch (error) {
		throw toSourceError(error);
	}
}

export function updateCurriculumSourceContextMode(
	curriculumId: string,
	sourceId: string,
	contextMode: CurriculumSourceContextMode,
): CurriculumSourceAttachment {
	const updated = stores.curriculumStore.updateSourceContextMode(curriculumId, sourceId, contextMode);
	if (!updated) throw new CurriculumSourceError(404, "Attached source not found.");
	emit("curriculum-changed", { curriculumId });
	return updated;
}

export function detachCurriculumSource(
	curriculumId: string,
	sourceId: string,
): { detached: boolean; deletedCorpusSource: boolean } {
	const res = stores.curriculumStore.detachSource(curriculumId, sourceId);
	if (!res.detached) throw new CurriculumSourceError(404, "Attached source not found.");
	emit("curriculum-changed", { curriculumId });
	return res;
}

/**
 * Unify Sky Notes Import (`notes_sources`) with the Study Corpus (`corpus_sources`)
 * via the `corpus_sources.notes_source_id` bridge (`Workstream 2 — Pillar 5`):
 *  - Deduplicates on `content_fp` when the same document already exists in `corpus_sources`.
 *  - Otherwise stores content-addressed blob + `corpus_chunks` + `corpus_chunks_fts` +
 *    Tier-1 `corpus_sections` + optional `corpus_chunk` embeddings.
 */
export function linkNotesImportToCorpusSource(params: {
	notesSourceId: string;
	filePath: string;
	format: IngestedDocumentFormat;
	bytes: Uint8Array;
	markdown: string;
	contentSha256: string;
	pageCount?: number | null;
	outline?: readonly CurriculumOutlineHeading[];
}): { source: CorpusSource; deduplicated: boolean; chunkCount: number } {
	const existing = stores.curriculumStore.findCorpusSourceByFingerprint(params.contentSha256);
	if (existing) {
		const updated =
			stores.curriculumStore.updateCorpusSourceLocation(existing.id, {
				notesSourceId: params.notesSourceId,
			}) ?? existing;
		let chunkCount = ensureCorpusSourceIndexed(updated);
		if (chunkCount === 0 && params.markdown.trim()) {
			chunkCount = indexCorpusSourceChunks(updated.id, updated.title, params.markdown).length;
		}
		if (chunkCount > 0 && effectiveSettings().embeddings.scopes.materials) {
			embeddingService.enqueueCorpusChunkEmbeddings(updated.id);
		}
		return { source: updated, deduplicated: true, chunkCount };
	}

	const filename = path.basename(params.filePath);
	const title = path.basename(filename, path.extname(filename)) || filename;
	const corpusFormat = mapCorpusFormat(params.format, filename);
	const mimeType = guessMimeForFormat(corpusFormat);
	const blobId = withDb((db, dataDir) => storeBlobBytes(db, dataDir, Buffer.from(params.bytes), mimeType));
	const outline =
		params.outline && params.outline.length > 0
			? params.outline
			: extractMarkdownOutlineHeadings(params.markdown);

	const created = stores.curriculumStore.createCorpusSource({
		title,
		format: corpusFormat,
		storageKind: "blob",
		blobId,
		fileSizeBytes: params.bytes.byteLength,
		contentFp: params.contentSha256,
		notesSourceId: params.notesSourceId,
		outline,
		pageCount: params.pageCount ?? null,
		extractedMarkdown: boundExtractedMarkdown(params.markdown),
	});
	const chunkCount = params.markdown.trim()
		? indexCorpusSourceChunks(created.id, created.title, params.markdown).length
		: 0;
	if (chunkCount > 0 && effectiveSettings().embeddings.scopes.materials) {
		embeddingService.enqueueCorpusChunkEmbeddings(created.id);
	}
	return { source: created, deduplicated: false, chunkCount };
}
