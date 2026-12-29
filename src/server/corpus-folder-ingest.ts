/**
 * Shared ingestion helpers for large streaming PDFs and desktop study folders
 * under the Single Attachment Invariant.
 */
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { isBlockedExecutableFilename, isSupportedDocumentFilename } from "../core/attachments.ts";
import type {
	CorpusSourceFileEntry,
	CorpusSourceFormat,
	CorpusSourceMeta,
	CurriculumOutlineHeading,
} from "../core/contracts/curriculum.ts";
import type { PdfOutlineNode } from "../agent/subagents/pdf-ops.ts";
import { extractPdfInPageBatches } from "../agent/subagents/pdf-ops.ts";
import {
	buildChunksForMarkdownSegment,
	type CorpusChunkRecord,
	type FolderFileChunkInput,
} from "../store/corpus-chunks.ts";
import { assertContainedPath, documentIngestion, type IngestedDocumentFormat } from "./document-ingestion.ts";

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
const MAX_PREVIEW_MARKDOWN_CHARS = 200_000;
const MAX_STREAM_PDF_PAGES = 4_000;

export function flattenPdfOutline(nodes: readonly PdfOutlineNode[] | undefined, level = 1): CurriculumOutlineHeading[] {
	if (!nodes?.length) return [];
	const out: CurriculumOutlineHeading[] = [];
	for (const node of nodes) {
		out.push({
			title: node.title,
			...(typeof node.pageNumber === "number" ? { page: node.pageNumber } : {}),
			level,
		});
		if (node.children?.length && out.length < 250) {
			out.push(...flattenPdfOutline(node.children, level + 1));
		}
		if (out.length >= 250) break;
	}
	return out;
}

export function extractMarkdownOutlineHeadings(markdown: string, cap = 120): CurriculumOutlineHeading[] {
	const out: CurriculumOutlineHeading[] = [];
	for (const line of markdown.split(/\r?\n/)) {
		const match = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
		if (!match) continue;
		out.push({ title: match[2]!.trim(), level: match[1]!.length });
		if (out.length >= cap) break;
	}
	return out;
}

export function mapCorpusFormat(fmt: IngestedDocumentFormat, filename: string): Exclude<CorpusSourceFormat, "folder"> {
	if (fmt === "text" && /\.(?:md|markdown)$/i.test(filename)) return "markdown";
	return fmt;
}

export interface StreamedPdfIngestion {
	readonly outline: CurriculumOutlineHeading[];
	readonly pageCount: number;
	readonly visualOnly: boolean;
	readonly previewMarkdown: string | null;
	readonly chunkRecords: CorpusChunkRecord[];
	readonly sourceMeta: CorpusSourceMeta;
}

/**
 * Stream a large PDF (>64 MiB, >1,000 pages, or >2 MiB markdown) in 25-page
 * batches directly into `CorpusChunkRecord[]` without holding the entire
 * converted textbook string in memory.
 */
export async function streamPdfToChunkRecords(params: {
	corpusSourceId: string;
	title: string;
	bytes: Uint8Array;
	signal?: AbortSignal;
}): Promise<StreamedPdfIngestion> {
	const chunkRecords: CorpusChunkRecord[] = [];
	let previewMarkdown = "";
	let nextChunkIndex = 0;
	let lineOffsetBase = 0;

	const res = await extractPdfInPageBatches(
		params.bytes,
		(batch) => {
			if (previewMarkdown.length < MAX_PREVIEW_MARKDOWN_CHARS) {
				const remaining = MAX_PREVIEW_MARKDOWN_CHARS - previewMarkdown.length;
				const sep = previewMarkdown.length > 0 ? "\n\n" : "";
				previewMarkdown += (sep + batch.markdown).slice(0, remaining);
			}
			const built = buildChunksForMarkdownSegment({
				corpusSourceId: params.corpusSourceId,
				title: params.title,
				markdown: batch.markdown,
				startChunkIndex: nextChunkIndex,
				lineOffsetBase,
			});
			chunkRecords.push(...built);
			nextChunkIndex += built.length;
			lineOffsetBase += batch.markdown.split("\n").length + 1;
		},
		{ batchSize: 25, maxPages: MAX_STREAM_PDF_PAGES, signal: params.signal },
	);

	return {
		outline: flattenPdfOutline(res.outline),
		pageCount: res.pageCount,
		visualOnly: res.visualOnly,
		previewMarkdown: previewMarkdown.trim() ? previewMarkdown : null,
		chunkRecords,
		sourceMeta: {
			...(res.visualOnly ? { visualOnly: true } : {}),
			indexedPageCount: res.indexedPageCount,
			...(res.truncated ? { truncatedExtraction: true } : {}),
			...(res.imageOnlyPageCount > 0
				? {
						imageOnlyPages: res.imageOnlyPages.slice(0, 500),
						imageOnlyPageCount: res.imageOnlyPageCount,
					}
				: {}),
		},
	};
}

export interface InspectedFolderCorpus {
	readonly resolvedPath: string;
	readonly title: string;
	readonly totalSizeBytes: number;
	readonly folderMtimeMs: number;
	readonly contentFp: string;
	readonly outline: CurriculumOutlineHeading[];
	readonly fileChunks: FolderFileChunkInput[];
	readonly sourceMeta: CorpusSourceMeta;
}

/**
 * Recursively walk a validated desktop folder, extract text from supported
 * study files within configurable `maxFolderFiles` & `maxFolderTextMb` limits,
 * and return structured folder manifest + file markdown inputs for chunking.
 */
export async function inspectLocalFolderForCorpus(params: {
	resolvedDir: string;
	maxFolderFiles: number;
	maxFolderTextMb: number;
	signal?: AbortSignal;
}): Promise<InspectedFolderCorpus> {
	const { resolvedDir, maxFolderFiles, maxFolderTextMb, signal } = params;
	signal?.throwIfAborted();

	const realRoot = fs.realpathSync(/* turbopackIgnore: true */ resolvedDir);
	const rootStat = fs.statSync(/* turbopackIgnore: true */ realRoot);
	const maxTextBytes = Math.max(1, maxFolderTextMb) * 1024 * 1024;

	const discoveredFiles: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }> = [];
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
				// Ignore symlinks escaping the attached folder root.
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

			if (discoveredFiles.length >= maxFolderFiles) {
				skippedFileCount++;
				continue;
			}
			discoveredFiles.push({
				absPath: realTarget,
				relPath: rel,
				sizeBytes: st.size,
				mtimeMs: st.mtimeMs,
			});
		}
	};

	walk(realRoot, "", 0);

	if (discoveredFiles.length === 0) {
		throw new Error(
			"This folder contains no supported study files (Markdown, text, PDF, DOCX, EPUB, HTML, or code).",
		);
	}

	const manifest: CorpusSourceFileEntry[] = [];
	const fileChunks: FolderFileChunkInput[] = [];
	const outline: CurriculumOutlineHeading[] = [];
	const fpHash = createHash("sha256").update(`folder:${realRoot}\n`);
	let totalSizeBytes = 0;
	let extractedTextBytes = 0;
	let truncatedExtraction = false;

	for (const item of discoveredFiles) {
		signal?.throwIfAborted();
		totalSizeBytes += item.sizeBytes;
		fpHash.update(`${item.relPath}:${item.sizeBytes}:${Math.trunc(item.mtimeMs)}\n`);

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
				signal,
				includeOutline: false,
				allowVisualOnlyPdf: true,
				maxFileBytes: MAX_FOLDER_SINGLE_FILE_BYTES,
				maxMarkdownBytes: Math.min(10 * 1024 * 1024, Math.max(256 * 1024, maxTextBytes - extractedTextBytes)),
				maxPdfPages: 1_500,
			});
			const fmt = mapCorpusFormat(ingested.format, item.relPath);
			const mdBytes = Buffer.byteLength(ingested.markdown, "utf8");
			if (mdBytes > 0) {
				extractedTextBytes += mdBytes;
				fileChunks.push({ relPath: item.relPath, markdown: ingested.markdown });
			}
			manifest.push({
				relPath: item.relPath,
				format: fmt,
				sizeBytes: item.sizeBytes,
				mtimeMs: Math.trunc(item.mtimeMs),
				contentSha256: ingested.contentSha256,
				...(ingested.pageCount !== undefined ? { pageCount: ingested.pageCount } : {}),
				...(ingested.visualOnly ? { visualOnly: true } : {}),
			});
			if (outline.length < 180) {
				outline.push({
					title: item.relPath,
					...(ingested.pageCount ? { page: ingested.pageCount } : {}),
					level: 1,
				});
				if (ingested.markdown) {
					const topHeadings = extractMarkdownOutlineHeadings(ingested.markdown, 3);
					for (const h of topHeadings) {
						if (outline.length >= 180) break;
						outline.push({ title: `${item.relPath} · ${h.title}`, level: 2 });
					}
				}
			}
		} catch (err) {
			if (signal?.aborted) throw err;
			skippedFileCount++;
		}
	}

	if (manifest.length === 0) {
		throw new Error("Could not read any supported study files from this folder.");
	}

	const folderTitle = path.basename(realRoot) || realRoot;
	return {
		resolvedPath: realRoot,
		title: folderTitle,
		totalSizeBytes,
		folderMtimeMs: rootStat.mtimeMs,
		contentFp: fpHash.digest("hex"),
		outline,
		fileChunks,
		sourceMeta: {
			fileCount: manifest.length,
			...(skippedFileCount > 0 ? { skippedFileCount } : {}),
			fileManifest: manifest,
			...(truncatedExtraction ? { truncatedExtraction: true } : {}),
		},
	};
}
