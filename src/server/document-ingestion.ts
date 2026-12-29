/**
 * Unified, hardened document ingestion pipeline (WS-2.1).
 *
 * Single server-side converter shared by:
 *   - Chat attachments (`src/server/attachment-documents.ts`)
 *   - Plugin document conversions (`src/server/plugin-documents.ts`)
 *   - Sky notes import (`app/api/graph/import/route.ts`)
 *   - Future Curriculum syllabus/source uploads
 *
 * Security & resource guarantees:
 *   - Bounded 3-slot async semaphore (abort-aware; acquires BEFORE reading body;
 *     retains slot through converter teardown even after caller abort).
 *   - Pre-flight magic-byte & safety inspection (PDF, DOCX via mammoth+jszip,
 *     EPUB via jszip+linkedom+turndown, HTML via linkedom+readability+turndown,
 *     Web URL via safeFetch+readBoundedText, UTF-8 text/Markdown/code).
 *   - Strict ZIP-bomb & path-traversal pre-flight guard (<= 500 entries,
 *     <= 50 MiB uncompressed, <= 100:1 ratio, zero `..` / absolute paths).
 *   - Recursive NUL-byte rejection across metadata/text, `fs.realpathSync()`
 *     symlink-safe path containment (case-normalized on win32), `O_EXCL` atomic
 *     unique file writes (zero TOCTOU), and `application/octet-stream` + `nosniff`
 *     safe download headers.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { Readability } from "@mozilla/readability";
import JSZip from "jszip";
import { parseHTML } from "linkedom";
import mammoth from "mammoth";
import TurndownService from "turndown";
import { FormBodyLimitError, readBoundedFormData } from "../../lib/bounded-form-data.ts";
import { convertPdf, extractPdfOutline, type PdfOutlineResult } from "../agent/subagents/pdf-ops.ts";
import { joinPages } from "../agent/subagents/pdf-markdown.ts";
import { readBoundedText, safeFetch } from "../agent/tools/safe-fetch.ts";
import { normalizeCanonicalUrl, normalizedContentSha256 } from "../core/url-normalize.ts";
import { PluginHostError } from "./plugin-host.ts";

export const MAX_DOCUMENT_BODY_BYTES = 26 * 1024 * 1024;
export const MAX_DOCUMENT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENT_MARKDOWN_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_PDF_PAGES = 1000;
export const MAX_INGESTION_CONCURRENCY = 3;
export const MAX_URL_RESPONSE_BYTES = 5 * 1024 * 1024;

export const MAX_ZIP_ENTRIES = 500;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_COMPRESSION_RATIO = 100;
export const MAX_EPUB_CHAPTERS = 1000;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const; // PK\x03\x04
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/;
const HTML_SNIFF_RE = /^\s*(?:<!doctype\s+html|<html\b)/i;
const URL_FETCH_TIMEOUT_MS = 30_000;

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
turndown.addRule("drop-empty-or-data-images", {
	filter(node) {
		if (node.nodeName !== "IMG") return false;
		const src = (node.getAttribute("src") ?? "").trim();
		return !src || /^data:/i.test(src);
	},
	replacement: () => "",
});

function formatMiBLimit(bytes: number): string {
	const mib = bytes / (1024 * 1024);
	return Number.isInteger(mib) ? `${mib} MiB` : `${Math.round(mib * 10) / 10} MiB`;
}

export type IngestedDocumentFormat = "pdf" | "docx" | "epub" | "html" | "text";

export interface IngestedDocument {
	readonly name: string;
	readonly format: IngestedDocumentFormat;
	readonly markdown: string;
	readonly notices: string[];
	readonly contentSha256: string;
	readonly outline?: PdfOutlineResult;
	/** True when a PDF has 0 extractable text pages (scanned/screenshot book) and was admitted for visual page inspection. */
	readonly visualOnly?: boolean;
	/** Total page count for PDFs (even when visual-only or outline unavailable). */
	readonly pageCount?: number;
	/** Exact 1-based page numbers containing no extractable text (mixed or visual-only PDFs). */
	readonly imageOnlyPages?: readonly number[];
}

export interface IngestedUrlDocument {
	readonly url: string;
	readonly canonicalUrl: string;
	readonly title: string;
	readonly markdown: string;
	readonly notices: string[];
	readonly contentSha256: string;
}

// ── Bounded Async Semaphore (abort-aware) ───────────────────────────────────

interface SemaphoreWaiter {
	resolve: () => void;
	reject: (err: unknown) => void;
	signal?: AbortSignal;
	onAbort?: () => void;
}

class BoundedSemaphore {
	readonly #max: number;
	#active = 0;
	readonly #waiters: SemaphoreWaiter[] = [];

	constructor(max: number) {
		this.#max = Math.max(1, max);
	}

	async acquire(signal?: AbortSignal): Promise<() => void> {
		signal?.throwIfAborted();
		if (this.#active < this.#max) {
			this.#active++;
			return this.#makeReleaser();
		}
		await new Promise<void>((resolve, reject) => {
			const waiter: SemaphoreWaiter = { resolve, reject, signal };
			if (signal) {
				const onAbort = () => {
					const idx = this.#waiters.indexOf(waiter);
					if (idx >= 0) this.#waiters.splice(idx, 1);
					reject(signal.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" }));
				};
				waiter.onAbort = onAbort;
				signal.addEventListener("abort", onAbort, { once: true });
			}
			this.#waiters.push(waiter);
		});
		this.#active++;
		return this.#makeReleaser();
	}

	#makeReleaser(): () => void {
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.#active = Math.max(0, this.#active - 1);
			const next = this.#waiters.shift();
			if (next) {
				if (next.signal && next.onAbort) next.signal.removeEventListener("abort", next.onAbort);
				next.resolve();
			}
		};
	}
}

const INGESTION_SEMAPHORE_SYM = Symbol.for("lh.documentIngestion.semaphore");
type IngestionSemaphoreHolder = { [INGESTION_SEMAPHORE_SYM]?: BoundedSemaphore };

function sharedIngestionSemaphore(): BoundedSemaphore {
	const holder = globalThis as unknown as IngestionSemaphoreHolder;
	return (holder[INGESTION_SEMAPHORE_SYM] ??= new BoundedSemaphore(MAX_INGESTION_CONCURRENCY));
}

/** Recursively reject `\x00` NUL bytes across strings, arrays, and plain objects. */
export function assertNoNulBytes(value: unknown, fieldPath = "input"): void {
	if (typeof value === "string") {
		if (value.includes("\0")) {
			throw new PluginHostError(400, `Invalid NUL byte in ${fieldPath}.`);
		}
		return;
	}
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) {
			assertNoNulBytes(value[i], `${fieldPath}[${i}]`);
		}
		return;
	}
	if (value && typeof value === "object") {
		for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
			assertNoNulBytes(key, `${fieldPath}.${key}`);
			assertNoNulBytes(entry, `${fieldPath}.${key}`);
		}
	}
}

/**
 * Symlink-safe path containment check using `fs.realpathSync()` (never `path.resolve()`
 * alone) with trailing `path.sep` and `win32` case normalization.
 */
export function assertContainedPath(rootDir: string, targetPath: string): string {
	const realRoot = fs.realpathSync(/* turbopackIgnore: true */ rootDir);
	const realTarget = fs.realpathSync(/* turbopackIgnore: true */ targetPath);
	const normRoot = process.platform === "win32" ? realRoot.toLowerCase() : realRoot;
	const normTarget = process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
	const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
	if (normTarget !== normRoot && !normTarget.startsWith(prefix)) {
		throw new PluginHostError(403, "Path escapes allowed storage root.");
	}
	return realTarget;
}

function sanitizeDownloadFilename(rawName: string): string {
	const base = path.basename(rawName || "download").replace(/[\x00-\x1f\x7f"\\/;]/g, "_").trim();
	return base || "download";
}

/**
 * Atomically write bytes to a unique filename in `dir` using `O_EXCL` (`wx`)
 * so concurrent uploads of the same filename never clobber (zero TOCTOU race).
 */
export async function writeUniqueFileAtomic(
	dir: string,
	preferredName: string,
	bytes: Uint8Array,
): Promise<string> {
	await fsp.mkdir(dir, { recursive: true });
	const clean = sanitizeDownloadFilename(preferredName);
	const ext = path.extname(clean);
	const stem = ext ? clean.slice(0, -ext.length) : clean;

	for (let attempt = 0; attempt < 1000; attempt++) {
		const fileName = attempt === 0 ? `${stem}${ext}` : `${stem}-${attempt}${ext}`;
		const candidate = path.join(dir, fileName);
		try {
			const handle = await fsp.open(candidate, "wx", 0o600);
			try {
				await handle.writeFile(bytes);
			} finally {
				await handle.close();
			}
			return candidate;
		} catch (err) {
			if ((err as NodeJS.ErrnoException)?.code === "EEXIST") continue;
			throw err;
		}
	}
	throw new PluginHostError(500, "Could not allocate a unique filename.");
}

/** Build a safe raw-file download response preventing MIME sniffing and active HTML execution. */
export function createSafeAttachmentResponse(bytes: Uint8Array, filename: string): Response {
	const safeName = sanitizeDownloadFilename(filename);
	return new Response(new Uint8Array(bytes), {
		status: 200,
		headers: {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": `attachment; filename="${safeName}"`,
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-store",
		},
	});
}

// ── Format Conversion Helpers (ZIP-bomb Guard, DOCX, EPUB, HTML) ────────────

function hasMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
	if (bytes.byteLength < magic.length) return false;
	for (let i = 0; i < magic.length; i++) {
		if (bytes[i] !== magic[i]) return false;
	}
	return true;
}

function isSafeZipEntryPath(entryName: string): boolean {
	if (!entryName || entryName.includes("\0")) return false;
	if (entryName.startsWith("/") || entryName.startsWith("\\")) return false;
	if (/^[A-Za-z]:/.test(entryName)) return false;
	const parts = entryName.replace(/\\/g, "/").split("/");
	return parts.every((part) => part !== "..");
}

function measureZipEntryStreaming(
	entry: JSZip.JSZipObject,
	compressedSize: number,
	runningTotal: number,
	signal?: AbortSignal,
): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		let total = runningTotal;
		let settled = false;
		const stream = entry.nodeStream("nodebuffer") as NodeJS.ReadableStream & { destroy?: () => void };
		const finish = (err?: unknown) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			if (err !== undefined) {
				try {
					stream.destroy?.();
					stream.pause?.();
				} catch {
					/* ignore */
				}
				reject(err);
			} else {
				resolve(total);
			}
		};
		const onAbort = () => {
			finish(signal?.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" }));
		};
		if (signal?.aborted) {
			onAbort();
			return;
		}
		signal?.addEventListener("abort", onAbort, { once: true });
		stream.on("data", (chunk: Buffer | Uint8Array) => {
			if (settled) return;
			total += chunk.byteLength;
			if (total > MAX_ZIP_UNCOMPRESSED_BYTES) {
				finish(new PluginHostError(413, "Archive uncompressed content exceeds 50 MiB limit."));
				return;
			}
			if (total / compressedSize > MAX_ZIP_COMPRESSION_RATIO) {
				finish(new PluginHostError(400, "Archive rejected by compression ratio guard."));
				return;
			}
		});
		stream.on("error", (err) => {
			finish(err instanceof PluginHostError ? err : new PluginHostError(400, "Could not read archive entry."));
		});
		stream.on("end", () => finish());
	});
}

async function loadAndValidateZip(bytes: Uint8Array, signal?: AbortSignal): Promise<JSZip> {
	signal?.throwIfAborted();
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(bytes);
	} catch {
		throw new PluginHostError(400, "Could not open this archive file.");
	}
	signal?.throwIfAborted();

	const entries = Object.values(zip.files);
	if (entries.length > MAX_ZIP_ENTRIES) {
		throw new PluginHostError(413, `Archive has too many entries (max ${MAX_ZIP_ENTRIES}).`);
	}

	let reportedUncompressed = 0;
	for (const entry of entries) {
		if (!isSafeZipEntryPath(entry.name)) {
			throw new PluginHostError(400, "Archive contains an unsafe file path.");
		}
		const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
		if (typeof meta?.uncompressedSize === "number" && Number.isFinite(meta.uncompressedSize) && meta.uncompressedSize > 0) {
			reportedUncompressed += meta.uncompressedSize;
		}
	}

	const compressedSize = Math.max(1, bytes.byteLength);
	if (reportedUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
		throw new PluginHostError(413, "Archive uncompressed content exceeds 50 MiB limit.");
	}
	if (reportedUncompressed / compressedSize > MAX_ZIP_COMPRESSION_RATIO) {
		throw new PluginHostError(400, "Archive rejected by compression ratio guard.");
	}

	// Stream-verify real inflated bytes across entries (defends against spoofed ZIP headers without buffering bombs in RAM).
	let actualUncompressed = 0;
	for (const entry of entries) {
		if (entry.dir) continue;
		signal?.throwIfAborted();
		actualUncompressed = await measureZipEntryStreaming(entry, compressedSize, actualUncompressed, signal);
	}
	return zip;
}

function htmlToMarkdownDocument(html: string): { title: string; markdown: string } {
	const cleanedHtml = html.replace(/\0/g, "");
	const { document } = parseHTML(cleanedHtml);
	let title = "";
	let markdown = "";
	try {
		const article = new Readability(document as unknown as Document).parse();
		if (article?.content) {
			title = article.title?.trim() ?? "";
			markdown = turndown.turndown(article.content).trim();
		}
	} catch {
		// Fall through to direct body conversion.
	}
	if (!markdown) {
		const fallbackHtml = document.body?.innerHTML || cleanedHtml;
		title = title || document.title?.trim() || "";
		markdown = turndown.turndown(fallbackHtml).trim();
	}
	markdown = markdown.replace(/\0/g, "").trim();
	if (title && !markdown.startsWith("# ")) {
		markdown = `# ${title}\n\n${markdown}`;
	}
	return { title, markdown };
}

async function extractDocxMarkdown(
	bytes: Uint8Array,
	prevalidatedZip?: JSZip,
	signal?: AbortSignal,
): Promise<{ markdown: string; notices: string[] }> {
	if (!prevalidatedZip) {
		await loadAndValidateZip(bytes, signal);
	}
	signal?.throwIfAborted();
	let result: Awaited<ReturnType<typeof mammoth.convertToHtml>>;
	try {
		result = await mammoth.convertToHtml(
			{ buffer: Buffer.from(bytes) },
			{ convertImage: mammoth.images.imgElement(async () => ({ src: "" })) },
		);
	} catch {
		throw new PluginHostError(400, "Could not open this DOCX document.");
	}
	signal?.throwIfAborted();
	const html = result.value.replace(/\0/g, "");
	const markdown = turndown.turndown(html).replace(/\0/g, "").trim();
	if (!markdown) {
		throw new PluginHostError(400, "This DOCX document contains no extractable text.");
	}
	return { markdown, notices: [] };
}

function resolveZipRelativePath(baseFile: string, relHref: string): string {
	let cleanHref: string;
	try {
		cleanHref = decodeURIComponent(relHref.split("#", 1)[0] ?? "").trim();
	} catch {
		throw new PluginHostError(400, "Malformed path inside EPUB archive.");
	}
	const baseDir = path.posix.dirname(baseFile.replace(/\\/g, "/"));
	const joined = baseDir === "." ? cleanHref : path.posix.join(baseDir, cleanHref);
	return path.posix.normalize(joined).replace(/^\/+/, "");
}

async function extractEpubMarkdown(zip: JSZip, signal?: AbortSignal): Promise<{ markdown: string; notices: string[] }> {
	const containerEntry = zip.file("META-INF/container.xml");
	if (!containerEntry) {
		throw new PluginHostError(400, "This EPUB is missing META-INF/container.xml.");
	}
	const containerXml = await containerEntry.async("string");
	const opfMatch = /full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
	const opfPath = opfMatch?.[1]?.replace(/^\/+/, "");
	if (!opfPath || !isSafeZipEntryPath(opfPath)) {
		throw new PluginHostError(400, "Could not locate EPUB package manifest.");
	}
	const opfEntry = zip.file(opfPath);
	if (!opfEntry) {
		throw new PluginHostError(400, "EPUB package manifest file was not found.");
	}
	const opfXml = await opfEntry.async("string");

	// Parse manifest items (id -> href) and spine reading order (idref[])
	const manifest = new Map<string, { href: string; mediaType: string }>();
	const itemRe = /<item\b([^>]+)\/?>/gi;
	let im: RegExpExecArray | null;
	while ((im = itemRe.exec(opfXml)) !== null) {
		const attrs = im[1]!;
		const id = /\bid\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
		const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
		const mediaType = /\bmedia-type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
		if (id && href) manifest.set(id, { href, mediaType });
	}

	const spineIds: string[] = [];
	const itemrefRe = /<itemref\b([^>]+)\/?>/gi;
	let sm: RegExpExecArray | null;
	while ((sm = itemrefRe.exec(opfXml)) !== null) {
		const idref = /\bidref\s*=\s*["']([^"']+)["']/i.exec(sm[1]!)?.[1];
		if (idref) {
			spineIds.push(idref);
			if (spineIds.length > MAX_EPUB_CHAPTERS) {
				throw new PluginHostError(413, `EPUB spine has too many chapters (max ${MAX_EPUB_CHAPTERS}).`);
			}
		}
	}

	const seenChapters = new Set<string>();
	const chapterPaths: string[] = [];
	const pushChapter = (href: string) => {
		const resolved = resolveZipRelativePath(opfPath, href);
		if (!isSafeZipEntryPath(resolved)) {
			throw new PluginHostError(400, "EPUB contains an unsafe chapter path.");
		}
		if (seenChapters.has(resolved)) return;
		if (chapterPaths.length >= MAX_EPUB_CHAPTERS) {
			throw new PluginHostError(413, `EPUB spine has too many chapters (max ${MAX_EPUB_CHAPTERS}).`);
		}
		seenChapters.add(resolved);
		chapterPaths.push(resolved);
	};
	for (const idref of spineIds) {
		const item = manifest.get(idref);
		if (!item) continue;
		if (item.mediaType && !/html|xml/i.test(item.mediaType)) continue;
		pushChapter(item.href);
	}
	if (chapterPaths.length === 0) {
		for (const item of manifest.values()) {
			if (/xhtml|html/i.test(item.mediaType) || /\.(?:xhtml|html|htm)$/i.test(item.href)) {
				pushChapter(item.href);
			}
		}
	}

	const sections: string[] = [];
	let chapterNum = 0;
	for (const chapterPath of chapterPaths) {
		signal?.throwIfAborted();
		const entry = zip.file(chapterPath);
		if (!entry) continue;
		const xhtml = (await entry.async("string")).replace(/\0/g, "");
		const { document } = parseHTML(xhtml);
		const bodyHtml = document.body?.innerHTML || xhtml;
		const md = turndown.turndown(bodyHtml).replace(/\0/g, "").trim();
		if (!md) continue;
		chapterNum++;
		sections.push(`--- Chapter ${chapterNum} ---\n\n${md}`);
	}

	const markdown = sections.join("\n\n").trim();
	if (!markdown) {
		throw new PluginHostError(400, "This EPUB contains no extractable text.");
	}
	return { markdown, notices: [] };
}

// ── Unified Ingestion Service ───────────────────────────────────────────────

export interface DocumentIngestionDeps {
	maxConcurrency?: number;
	convertPdf?: typeof convertPdf;
	extractOutline?: typeof extractPdfOutline;
	fetchUrl?: typeof safeFetch;
}

export interface IngestBytesOptions {
	name: string;
	bytes: Uint8Array;
	signal?: AbortSignal;
	includeOutline?: boolean;
	/** Maximum allowed input file size in bytes (defaults to 25 MiB; Desktop local textbooks may raise this). */
	maxFileBytes?: number;
	/** Maximum allowed UTF-8 output Markdown size (defaults to 2 MiB; Sky notes import allows up to 25 MiB). */
	maxMarkdownBytes?: number;
	/** Maximum allowed PDF page count before rejecting (defaults to 1,000; corpus attachment may raise or stream). */
	maxPdfPages?: number;
	/** Allow image-only / scanned PDFs without throwing "OCR is not supported" (true for Curriculum & Chat study corpus). */
	allowVisualOnlyPdf?: boolean;
	/** Whether `.pdf` extension without `%PDF-` magic is treated as PDF (default `"magic-or-extension"`). */
	pdfDetection?: "magic-or-extension" | "magic-only";
}

export function createDocumentIngestionService(deps: DocumentIngestionDeps = {}) {
	const semaphore =
		deps.maxConcurrency !== undefined ? new BoundedSemaphore(deps.maxConcurrency) : sharedIngestionSemaphore();
	const pdfConverter = deps.convertPdf ?? convertPdf;
	const outlineExtractor = deps.extractOutline ?? extractPdfOutline;
	const urlFetcher = deps.fetchUrl ?? safeFetch;

	async function convertBytesInternal(opts: IngestBytesOptions): Promise<IngestedDocument> {
		const { name, bytes, signal, includeOutline } = opts;
		const maxFileBytes = opts.maxFileBytes ?? MAX_DOCUMENT_FILE_BYTES;
		const maxMarkdownBytes = opts.maxMarkdownBytes ?? MAX_DOCUMENT_MARKDOWN_BYTES;
		const maxPdfPages = opts.maxPdfPages ?? MAX_DOCUMENT_PDF_PAGES;
		const allowVisualOnlyPdf = opts.allowVisualOnlyPdf === true;
		const pdfDetection = opts.pdfDetection ?? "magic-or-extension";
		signal?.throwIfAborted();
		assertNoNulBytes(name, "filename");
		if (bytes.byteLength === 0) {
			throw new PluginHostError(400, "This document contains no text.");
		}
		if (bytes.byteLength > maxFileBytes) {
			throw new PluginHostError(413, `Too big. Max ${formatMiBLimit(maxFileBytes)}.`);
		}

		let format: IngestedDocumentFormat;
		let markdown: string;
		const notices: string[] = [];
		let outline: PdfOutlineResult | undefined;
		let visualOnly = false;
		let pageCount: number | undefined;
		let imageOnlyPages: number[] | undefined;

		const isPdf = hasMagic(bytes, PDF_MAGIC) || (pdfDetection === "magic-or-extension" && /\.pdf$/i.test(name));
		const isZip = hasMagic(bytes, ZIP_MAGIC);
		const lowerName = name.toLowerCase();

		if (isPdf) {
			format = "pdf";
			let pdf;
			try {
				pdf = await pdfConverter(bytes, maxPdfPages, { signal });
			} catch (err) {
				signal?.throwIfAborted();
				if (err instanceof Error && err.name === "AbortError") throw err;
				throw new PluginHostError(400, "Could not open this PDF.");
			}
			signal?.throwIfAborted();
			if (pdf.kind === "unreadable") throw new PluginHostError(400, "Could not open this PDF.");
			if (pdf.kind === "too-long") throw new PluginHostError(400, `Too long. Max ${maxPdfPages.toLocaleString()} pages.`);
			pageCount = pdf.pages.length;
			const detectedImageOnly = pdf.pages.filter((page) => page.kind === "image-only").map((page) => page.number);
			if (detectedImageOnly.length > 0) imageOnlyPages = detectedImageOnly;
			const skipped = detectedImageOnly.length;
			const hasText = pdf.pages.some((page) => page.kind === "text" && page.markdown.trim());
			if (!hasText) {
				if (allowVisualOnlyPdf && pageCount > 0) {
					visualOnly = true;
					markdown = "";
					notices.push("Image-only PDF attached — pages will be inspected visually by your teacher.");
				} else {
					throw new PluginHostError(
						400,
						skipped ? "OCR is not supported. This PDF has no extractable text." : "This PDF is blank or contains no extractable text.",
					);
				}
			} else {
				markdown = joinPages(pdf.pages).replace(/\0/g, "");
				notices.push("PDF text extraction may contain errors; check the result against the original.");
				if (skipped) {
					notices.push(`Skipped ${skipped} image-only ${skipped === 1 ? "page" : "pages"}; those pages can still be inspected visually.`);
				}
			}
			if (includeOutline) {
				try {
					outline = await outlineExtractor(bytes, { signal });
					if (outline?.pageCount && outline.pageCount > 0) pageCount = outline.pageCount;
				} catch {
					// Outline extraction is best-effort; never fail PDF conversion over broken bookmarks.
				}
			}
		} else if (isZip || lowerName.endsWith(".docx") || lowerName.endsWith(".epub")) {
			if (!isZip) {
				throw new PluginHostError(415, "File does not match expected DOCX/EPUB archive header.");
			}
			const zip = await loadAndValidateZip(bytes, signal);
			const isDocxArchive = Boolean(zip.file("word/document.xml")) || lowerName.endsWith(".docx");
			const isEpubArchive = Boolean(zip.file("META-INF/container.xml")) || lowerName.endsWith(".epub");
			if (isDocxArchive && !lowerName.endsWith(".epub")) {
				format = "docx";
				const docx = await extractDocxMarkdown(bytes, zip, signal);
				markdown = docx.markdown;
				notices.push(...docx.notices);
			} else if (isEpubArchive) {
				format = "epub";
				const epub = await extractEpubMarkdown(zip, signal);
				markdown = epub.markdown;
				notices.push(...epub.notices);
			} else {
				throw new PluginHostError(415, "Unsupported ZIP archive format. Use PDF, DOCX, EPUB, HTML, Markdown, or plain text.");
			}
		} else {
			let decoded: string;
			try {
				decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			} catch {
				throw new PluginHostError(400, "This document is not valid UTF-8 text.");
			}
			if (CONTROL_CHARS_RE.test(decoded)) {
				throw new PluginHostError(400, "This document contains binary or control characters, not supported text.");
			}
			if (!decoded.trim()) {
				throw new PluginHostError(400, "This document contains no text.");
			}
			if (HTML_SNIFF_RE.test(decoded.slice(0, 512)) || /\.(?:html|htm)$/i.test(name)) {
				format = "html";
				const converted = htmlToMarkdownDocument(decoded);
				if (!converted.markdown) {
					throw new PluginHostError(400, "This HTML document contains no extractable text.");
				}
				markdown = converted.markdown;
			} else {
				format = "text";
				markdown = decoded;
			}
		}

		signal?.throwIfAborted();
		if (new TextEncoder().encode(markdown).byteLength > maxMarkdownBytes) {
			throw new PluginHostError(413, `Converted Markdown is too large. Max ${formatMiBLimit(maxMarkdownBytes)}.`);
		}

		const contentSha256 =
			visualOnly || !markdown.trim()
				? crypto.createHash("sha256").update(bytes).digest("hex")
				: normalizedContentSha256(markdown);

		return {
			name,
			format,
			markdown,
			notices,
			contentSha256,
			...(outline ? { outline } : {}),
			...(visualOnly ? { visualOnly: true } : {}),
			...(pageCount !== undefined ? { pageCount } : {}),
			...(imageOnlyPages ? { imageOnlyPages } : {}),
		};
	}

	async function ingestBytes(opts: IngestBytesOptions): Promise<IngestedDocument> {
		const release = await semaphore.acquire(opts.signal);
		try {
			return await convertBytesInternal(opts);
		} finally {
			release();
		}
	}

	async function ingestRequest(request: Request, signal?: AbortSignal, options?: { includeOutline?: boolean }): Promise<IngestedDocument> {
		const release = await semaphore.acquire(signal);
		try {
			signal?.throwIfAborted();
			let form: FormData;
			try {
				form = await readBoundedFormData(request, MAX_DOCUMENT_BODY_BYTES, signal);
			} catch (error) {
				signal?.throwIfAborted();
				if (error instanceof FormBodyLimitError) {
					throw new PluginHostError(413, "Document upload is too large. Max 26 MiB including multipart metadata.");
				}
				throw new PluginHostError(400, "Could not read the upload. It may be incomplete; please select the file again.");
			}
			signal?.throwIfAborted();
			const entries = [...form.entries()];
			const entry = entries[0];
			if (entries.length !== 1 || !entry || entry[0] !== "file" || !(entry[1] instanceof File)) {
				throw new PluginHostError(400, "Upload exactly one file in the file field.");
			}
			const file = entry[1];
			if (file.size > MAX_DOCUMENT_FILE_BYTES) {
				throw new PluginHostError(413, "Too big. Max 25 MiB.");
			}
			const bytes = new Uint8Array(await file.arrayBuffer());
			return await convertBytesInternal({
				name: file.name,
				bytes,
				signal,
				includeOutline: options?.includeOutline,
			});
		} finally {
			release();
		}
	}

	async function ingestUrl(rawUrl: string, signal?: AbortSignal): Promise<IngestedUrlDocument> {
		assertNoNulBytes(rawUrl, "url");
		const release = await semaphore.acquire(signal);
		try {
			const timeoutSignal = AbortSignal.timeout(URL_FETCH_TIMEOUT_MS);
			const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
			const resp = await urlFetcher(rawUrl, {
				headers: {
					Accept: "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8",
				},
				signal: combinedSignal,
			});
			if (!resp.ok) {
				throw new PluginHostError(400, `Could not fetch URL (HTTP ${resp.status}).`);
			}
			const contentType = (resp.headers.get("content-type") ?? "").toLowerCase();
			if (contentType.includes("application/pdf")) {
				throw new PluginHostError(415, "Download the PDF and attach it as a file.");
			}
			if (/image\/|audio\/|video\/|zip|octet-stream/.test(contentType)) {
				throw new PluginHostError(415, `Unsupported content type: ${contentType.split(";")[0]}`);
			}
			const bodyText = await readBoundedText(resp, MAX_URL_RESPONSE_BYTES, combinedSignal);
			const finalUrl = resp.url || rawUrl;
			const canonicalUrl = normalizeCanonicalUrl(finalUrl);
			let title = canonicalUrl;
			let markdown: string;
			if (contentType.includes("html") || HTML_SNIFF_RE.test(bodyText.slice(0, 512))) {
				const parsed = htmlToMarkdownDocument(bodyText);
				if (!parsed.markdown) throw new PluginHostError(400, "Could not extract readable text from this URL.");
				title = parsed.title || canonicalUrl;
				markdown = parsed.markdown;
			} else {
				const cleaned = bodyText.replace(/\0/g, "").trim();
				if (!cleaned) throw new PluginHostError(400, "Fetched URL contained no text.");
				markdown = cleaned;
			}
			if (new TextEncoder().encode(markdown).byteLength > MAX_DOCUMENT_MARKDOWN_BYTES) {
				throw new PluginHostError(413, `Converted Markdown is too large. Max ${formatMiBLimit(MAX_DOCUMENT_MARKDOWN_BYTES)}.`);
			}
			return {
				url: finalUrl,
				canonicalUrl,
				title,
				markdown,
				notices: [],
				contentSha256: normalizedContentSha256(markdown),
			};
		} finally {
			release();
		}
	}

	return {
		ingestBytes,
		ingestRequest,
		ingestUrl,
	};
}

/** Shared process-wide ingestion service (3-slot bounded concurrency). */
export const documentIngestion = createDocumentIngestionService();
