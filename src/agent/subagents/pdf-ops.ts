import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { documentToMarkdown, joinPages, type PdfPage } from "./pdf-markdown.ts";

/**
 * PDF plumbing for the pdf-reader sub-agent — sources v0 (2026-09): Node
 * ports of the four pdf-reader skill scripts (pdf_info / pdf_extract /
 * pdf_search / pdf_render), on the user-chosen hybrid stack:
 *
 * - TEXT (info / extract / search): pdfjs-dist — pure JS, no native deps.
 *   extract and search read pdf-markdown's Markdown, so words and lines
 *   survive (the raw text items glued "lecture" + "Plants").
 * - RENDER: subagents/headless.ts uses the same pdfjs engine with
 *   @napi-rs/canvas (Skia), in-process — no browser needed.
 *
 * Doctrine (the skill's reading strategy, mirrored in the sub-agent's system
 * prompt): triage with pdf_info FIRST, then size-based strategy — short PDFs
 * render all pages, medium render flagged (math/image-heavy) pages, long
 * ones search for targeted lookups before reading anything at length.
 *
 * These are pure library functions — no model in sight. The pdf-reader
 * agent (pdf-reader.ts) drives them through its own tool loop.
 */

export interface PdfPageInfo {
	page: number;
	text_length: number;
	image_count: number;
	/** Fraction of math-flavored chars — the render-this-page signal (port
	 *  of the skill's unicode-range density heuristic). */
	math_density: number;
}

export interface PdfInfo {
	path: string;
	page_count: number;
	/** Mean chars/page — the size class the strategy branches on. */
	mean_text_length: number;
	pages: PdfPageInfo[];
}

/** Load the legacy pdfjs build (runs headless in plain node, no worker). */
async function loadPdfjs() {
	const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
	return pdfjs;
}

/** Standard-font data dir (live-smoke finding 2026-09-19: without it pdfjs
 *  warns and falls back on non-embedded standard fonts — Helvetica, Times…).
 *  The node side takes a plain filesystem path, shared by text and rendering.
 *  pdfjs checks endsWith("/") even on Windows: use a literal trailing slash,
 *  NOT path.sep ("\\" on Windows). Node fs accepts this path on every OS. */
export function standardFontsDir(): string {
	return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "node_modules", "pdfjs-dist", "standard_fonts") + "/";
}

/** pdfjs's bundled WASM image decoders (jbig2.wasm for JBIG2/CCITT fax
 *  and openjpeg.wasm for JPEG 2000; qcms_bg.wasm lives in the same dir).
 *  Without this dir pdfjs cannot load those decoders in node and paints
 *  the images as nothing, so scanned pages render blank. Same trailing
 *  slash rule as standardFontsDir. */
export function pdfWasmDir(): string {
	return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "node_modules", "pdfjs-dist", "wasm") + "/";
}

async function openDocument(source: string | Uint8Array, signal?: AbortSignal) {
	if (source instanceof Uint8Array) {
		// Copy bytes because pdfjs may transfer/detach the underlying ArrayBuffer on open.
		return openPdfBytes(new Uint8Array(source), signal);
	}
	return openPdfBytes(new Uint8Array(await fs.readFile(source)), signal);
}

type PdfLoadingTask = Pick<import("pdfjs-dist/legacy/build/pdf.mjs").PDFDocumentLoadingTask, "promise" | "destroy">;
type PdfTaskLoader = (data: Uint8Array, signal?: AbortSignal) => PdfLoadingTask | Promise<PdfLoadingTask>;

async function loadBytes(data: Uint8Array, signal?: AbortSignal): Promise<PdfLoadingTask> {
	signal?.throwIfAborted();
	const pdfjs = await loadPdfjs();
	signal?.throwIfAborted();
	// The legacy build in plain node runs on a main-thread fake worker (no
	// workerSrc needed); teardown is the loading task's destroy().
	// verbosity 0 = errors only — scanned PDFs (JBIG2 XObjects) otherwise
	// flood the log with per-page warnings (live-smoke finding 2026-09-19).
	return pdfjs.getDocument({ data, standardFontDataUrl: standardFontsDir(), wasmUrl: pdfWasmDir(), verbosity: 0 });
}

/** Open PDF bytes safely (clones input so pdfjs worker transfer never detaches the caller's Uint8Array). The caller owns task destruction. */
export async function openPdfBytes(data: Uint8Array, signal?: AbortSignal, loadTask: PdfTaskLoader = loadBytes) {
	signal?.throwIfAborted();
	const loadingTask = await loadTask(new Uint8Array(data), signal);
	let destruction: Promise<void> | undefined;
	const destroy = () => destruction ??= Promise.resolve().then(() => loadingTask.destroy()).finally(() => {
		signal?.removeEventListener("abort", onAbort);
	});
	const onAbort = () => { void destroy().catch(() => {}); };
	try {
		// Opening bytes is a cooperative checkpoint. pdfjs's Node fake worker
		// can leave the loading promise pending and reject internally without
		// a handler if destroyed between setup and readiness. Let it settle
		// before destroying, and never expose the opened doc after cancellation.
		const doc = await loadingTask.promise;
		signal?.throwIfAborted();
		signal?.addEventListener("abort", onAbort, { once: true });
		return { doc, task: { destroy } };
	} catch (error) {
		// Failed opens own a loading task too. Cleanup is best effort, without
		// replacing the parse error (or the caller's cancellation reason).
		await destroy().catch(() => {});
		signal?.throwIfAborted();
		throw error;
	}
}

/** Concatenate a page's text items into a body string. */
function itemsToText(items: unknown[]): string {
	let out = "";
	for (const it of items) {
		if (it && typeof it === "object" && "str" in (it as Record<string, unknown>)) {
			const str = (it as { str?: unknown }).str;
			if (typeof str === "string") out += str;
		}
	}
	return out;
}

/** Math-flavored char fraction — the skill's heuristic, verbatim ranges. */
function mathDensity(text: string): number {
	let mathChars = 0;
	for (const c of text) {
		const code = c.codePointAt(0)!;
		if (
			(code >= 0x2200 && code <= 0x22ff) || // Mathematical Operators
			(code >= 0x2100 && code <= 0x214f) || // Letterlike Symbols
			(code >= 0x2190 && code <= 0x21ff) || // Arrows
			(code >= 0x27c0 && code <= 0x27ef) || // Misc Mathematical Symbols-A
			(code >= 0x2980 && code <= 0x29ff) || // Misc Mathematical Symbols-B
			(code >= 0x2a00 && code <= 0x2aff) || // Supplemental Mathematical Operators
			(code >= 0x0370 && code <= 0x03ff) || // Greek
			(code >= 0x1d400 && code <= 0x1d7ff) || // Mathematical Alphanumeric Symbols
			"∫∑∏√∂∇∞≈≠≤≥±×÷∈∉⊂⊃∪∩∧∨¬∀∃∅".includes(c)
		) {
			mathChars++;
		}
	}
	return mathChars / Math.max(text.length, 1);
}

/** Cheap validity probe: getDocument resolves only for parseable PDFs —
 *  no page walk, no text extraction (unlike pdfInfo). Returns pageCount. */
export async function pdfProbe(source: string | Uint8Array, signal?: AbortSignal): Promise<number> {
	const { doc, task } = await openDocument(source, signal);
	try {
		return doc.numPages;
	} finally {
		await task.destroy().catch(() => {});
	}
}

/** pdf_info: page count + per-page triage signals. ALWAYS run first. */
export async function pdfInfo(source: string | Uint8Array, label?: string, signal?: AbortSignal): Promise<PdfInfo> {
	const pdfjs = await loadPdfjs(); // OPS constant for the operator-list scan
	const { doc, task } = await openDocument(source, signal);
	try {
		const pages: PdfPageInfo[] = [];
		let totalText = 0;
		for (let i = 1; i <= doc.numPages; i++) {
			signal?.throwIfAborted();
			const page = await doc.getPage(i);
			try {
				const content = await page.getTextContent();
				const text = itemsToText(content.items as unknown[]);
				// count page images: paintImageXObject ops in the operator list
				const ops = await page.getOperatorList();
				let imageCount = 0;
				for (const fn of ops.fnArray) {
					if (fn === pdfjs.OPS.paintImageXObject) imageCount++;
				}
				totalText += text.length;
				pages.push({
					page: i,
					text_length: text.length,
					image_count: imageCount,
					math_density: Math.round(mathDensity(text) * 10000) / 10000,
				});
			} finally {
				try {
					page.cleanup();
				} catch {
					/* best-effort page teardown */
				}
			}
		}
		return {
			path: label ?? (typeof source === "string" ? source : "attached.pdf"),
			page_count: doc.numPages,
			mean_text_length: Math.round(totalText / Math.max(doc.numPages, 1)),
			pages,
		};
	} finally {
		await task.destroy().catch(() => {});
	}
}

/** Parse 'all' | '1-5' | '1,3,7' | '3' into a sorted 1-indexed page list. */
export function parsePageSpec(spec: string, total: number): number[] {
	const trimmed = spec.trim().toLowerCase();
	if (trimmed === "all") return Array.from({ length: total }, (_, i) => i + 1);
	const pages = new Set<number>();
	for (const part of spec.split(",")) {
		const p = part.trim();
		if (!p) continue;
		if (p.includes("-")) {
			const [startRaw, endRaw] = p.split("-", 2) as [string, string];
			const start = Math.max(1, parseInt(startRaw, 10));
			const end = Math.min(total, parseInt(endRaw, 10));
			for (let pg = start; pg <= end; pg++) pages.add(pg);
		} else {
			const pg = parseInt(p, 10);
			if (pg >= 1 && pg <= total) pages.add(pg);
		}
	}
	return [...pages].sort((a, b) => a - b);
}

export type PdfConversion =
	| { kind: "converted"; pages: PdfPage[] }
	| { kind: "too-long"; pageCount: number }
	/** Broken, encrypted, or not a PDF at all: pdfjs could not read it. */
	| { kind: "unreadable" };

function isAbortError(error: unknown): boolean {
	return error instanceof Error && error.name === "AbortError";
}

/** Server-internal loading-task seam for lifecycle tests, not a plugin capability.
 * Both injected and default loaders use the same conversion and cleanup path. */
export function createPdfConverter(loadTask: PdfTaskLoader = loadBytes) {
	return async (data: Uint8Array, maxPages: number, options?: { signal?: AbortSignal }): Promise<PdfConversion> => {
		const signal = options?.signal;
		let opened: Awaited<ReturnType<typeof openPdfBytes>> | undefined;
		let result: PdfConversion | undefined;
		let failure: unknown;
		try {
			opened = await openPdfBytes(data, signal, loadTask);
			signal?.throwIfAborted();
			result = opened.doc.numPages > maxPages
				? { kind: "too-long", pageCount: opened.doc.numPages }
				: { kind: "converted", pages: await documentToMarkdown(opened.doc, undefined, signal) };
		} catch (error) {
			failure = error;
		} finally {
			try {
				await opened?.task.destroy();
			} catch (error) {
				if (!signal?.aborted && !isAbortError(failure)) throw error;
			}
		}
		// Also observe aborts arriving during final teardown. Never disguise
		// cancellation as a corrupt PDF, even when destroy rejects on abort.
		signal?.throwIfAborted();
		if (isAbortError(failure)) throw failure;
		return result ?? { kind: "unreadable" };
	};
}

const defaultPdfConverter = createPdfConverter();

/** An uploaded PDF's pages as Markdown (the notes import's door). The page
 * cap is checked before any page is read. Cancellation is cooperative: pdfjs's
 * Node fake worker cannot interrupt synchronous parsing/formatting. The promise
 * waits for opening/conversion and best-effort destruction, not a hard deadline. */
export async function convertPdf(data: Uint8Array, maxPages: number, options?: { signal?: AbortSignal }): Promise<PdfConversion> {
	return defaultPdfConverter(data, maxPages, options);
}

/** A page's Markdown, or "" for a page with no text (the agent renders those). */
function pageMarkdown(page: PdfPage): string {
	return page.kind === "text" ? page.markdown : "";
}

export interface PdfOutlineNode {
	title: string;
	pageNumber: number | null; // 1-based page number
	children: PdfOutlineNode[];
}

export interface PdfOutlineResult {
	pageCount: number;
	hasOutline: boolean;
	outline: PdfOutlineNode[];
}

type RawOutlineItem = {
	title?: string;
	dest?: string | unknown[] | null;
	items?: RawOutlineItem[];
};

const HEADING_LINE_RE = /^(#{1,3})\s+(.+)$/;

async function resolveOutlinePageNumber(
	doc: import("pdfjs-dist/legacy/build/pdf.mjs").PDFDocumentProxy,
	dest: string | unknown[] | null | undefined,
	signal?: AbortSignal,
): Promise<number | null> {
	if (!dest) return null;
	signal?.throwIfAborted();
	try {
		const resolved = typeof dest === "string" ? await doc.getDestination(dest) : dest;
		if (!Array.isArray(resolved) || resolved.length === 0) return null;
		const ref = resolved[0];
		if (typeof ref === "number" && Number.isInteger(ref) && ref >= 0) {
			return ref + 1;
		}
		if (ref && typeof ref === "object") {
			const pageIndex = await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0]);
			return Number.isInteger(pageIndex) && pageIndex >= 0 ? pageIndex + 1 : null;
		}
		return null;
	} catch {
		return null;
	}
}

async function resolveOutlineItems(
	doc: import("pdfjs-dist/legacy/build/pdf.mjs").PDFDocumentProxy,
	items: readonly RawOutlineItem[],
	signal?: AbortSignal,
): Promise<PdfOutlineNode[]> {
	const nodes: PdfOutlineNode[] = [];
	for (const item of items) {
		signal?.throwIfAborted();
		const title = typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim() : "";
		const pageNumber = await resolveOutlinePageNumber(doc, item.dest, signal);
		const children = Array.isArray(item.items) && item.items.length > 0
			? await resolveOutlineItems(doc, item.items, signal)
			: [];
		if (title || children.length > 0) {
			nodes.push({ title: title || "(Untitled section)", pageNumber, children });
		}
	}
	return nodes;
}

/** Zero-LLM PDF outline extractor: resolves embedded PDF bookmarks into 1-based page numbers
 *  in < 150 ms with strict handle cleanup. Optionally scans pages 1..10 headings as fallback. */
export async function extractPdfOutline(
	bytes: Uint8Array,
	options?: { signal?: AbortSignal; fallbackScan?: boolean; loadTask?: PdfTaskLoader },
): Promise<PdfOutlineResult> {
	const signal = options?.signal;
	const loadTask = options?.loadTask ?? loadBytes;
	let opened: Awaited<ReturnType<typeof openPdfBytes>> | undefined;
	try {
		opened = await openPdfBytes(bytes, signal, loadTask);
		signal?.throwIfAborted();
		const pageCount = opened.doc.numPages;
		const rawOutline = (await opened.doc.getOutline()) as RawOutlineItem[] | null;
		signal?.throwIfAborted();
		if (Array.isArray(rawOutline) && rawOutline.length > 0) {
			const outline = await resolveOutlineItems(opened.doc, rawOutline, signal);
			if (outline.length > 0) {
				return { pageCount, hasOutline: true, outline };
			}
		}
		if (options?.fallbackScan && pageCount > 0) {
			const scanCount = Math.min(10, pageCount);
			const pageNums = Array.from({ length: scanCount }, (_, i) => i + 1);
			const pages = await documentToMarkdown(opened.doc, pageNums, signal);
			const scanned: PdfOutlineNode[] = [];
			for (const p of pages) {
				if (p.kind !== "text") continue;
				for (const line of p.markdown.split("\n")) {
					const m = HEADING_LINE_RE.exec(line.trim());
					if (m) {
						scanned.push({ title: m[2]!.trim(), pageNumber: p.number, children: [] });
					}
				}
			}
			if (scanned.length > 0) {
				return { pageCount, hasOutline: true, outline: scanned };
			}
		}
		return { pageCount, hasOutline: false, outline: [] };
	} finally {
		await opened?.task.destroy().catch(() => {});
	}
}

export interface PdfStreamBatch {
	readonly startPage: number;
	readonly endPage: number;
	readonly markdown: string;
	readonly textPageCount: number;
	readonly imageOnlyPageCount: number;
}

/**
 * Memory-bounded streaming PDF outline + page-batch text extractor for large
 * textbooks (>64 MiB or >1,000 pages): opens the PDF once, resolves bookmarks,
 * and yields Markdown in bounded page windows (default 25 pages) while calling
 * pdfjs `page.cleanup()` between pages so RAM stays flat.
 */
export async function extractPdfInPageBatches(
	bytes: Uint8Array,
	onBatch: (batch: PdfStreamBatch) => void | Promise<void>,
	options?: {
		batchSize?: number;
		maxPages?: number;
		signal?: AbortSignal;
		loadTask?: PdfTaskLoader;
	},
): Promise<{
	pageCount: number;
	indexedPageCount: number;
	textPageCount: number;
	imageOnlyPageCount: number;
	imageOnlyPages: number[];
	visualOnly: boolean;
	truncated: boolean;
	outline: PdfOutlineNode[];
}> {
	const signal = options?.signal;
	const loadTask = options?.loadTask ?? loadBytes;
	const batchSize = Math.max(1, Math.min(options?.batchSize ?? 25, 100));
	let opened: Awaited<ReturnType<typeof openPdfBytes>> | undefined;
	try {
		opened = await openPdfBytes(new Uint8Array(bytes), signal, loadTask);
		signal?.throwIfAborted();
		const pageCount = opened.doc.numPages;
		const limitPages = options?.maxPages ? Math.min(pageCount, Math.max(1, options.maxPages)) : pageCount;
		const truncated = pageCount > limitPages;

		let outline: PdfOutlineNode[] = [];
		try {
			const rawOutline = (await opened.doc.getOutline()) as RawOutlineItem[] | null;
			if (Array.isArray(rawOutline) && rawOutline.length > 0) {
				outline = await resolveOutlineItems(opened.doc, rawOutline, signal);
			}
		} catch {
			// Best-effort bookmarks.
		}

		let textPageCount = 0;
		let imageOnlyPageCount = 0;
		const imageOnlyPages: number[] = [];
		const scannedOutline: PdfOutlineNode[] = [];

		for (let start = 1; start <= limitPages; start += batchSize) {
			signal?.throwIfAborted();
			const end = Math.min(limitPages, start + batchSize - 1);
			const pageNums: number[] = [];
			for (let p = start; p <= end; p++) pageNums.push(p);
			const pages = await documentToMarkdown(opened.doc, pageNums, signal);
			let batchTextPages = 0;
			let batchImagePages = 0;
			for (const p of pages) {
				if (p.kind === "text" && p.markdown.trim()) {
					batchTextPages++;
					if (outline.length === 0 && p.number <= 10) {
						for (const line of p.markdown.split("\n")) {
							const m = HEADING_LINE_RE.exec(line.trim());
							if (m) scannedOutline.push({ title: m[2]!.trim(), pageNumber: p.number, children: [] });
						}
					}
				} else if (p.kind === "image-only") {
					batchImagePages++;
					if (imageOnlyPages.length < 500) imageOnlyPages.push(p.number);
				}
			}
			textPageCount += batchTextPages;
			imageOnlyPageCount += batchImagePages;
			const md = joinPages(pages).replace(/\0/g, "");
			if (md.trim()) {
				await onBatch({
					startPage: start,
					endPage: end,
					markdown: md,
					textPageCount: batchTextPages,
					imageOnlyPageCount: batchImagePages,
				});
			}
		}

		if (outline.length === 0 && scannedOutline.length > 0) {
			outline = scannedOutline;
		}
		return {
			pageCount,
			indexedPageCount: limitPages,
			textPageCount,
			imageOnlyPageCount,
			imageOnlyPages,
			visualOnly: textPageCount === 0,
			truncated,
			outline,
		};
	} finally {
		await opened?.task.destroy().catch(() => {});
	}
}

/** pdf_extract: Markdown of the requested pages, `--- Page N ---` headed. */
export async function pdfExtract(source: string | Uint8Array, pageSpec: string, signal?: AbortSignal): Promise<string> {
	const { doc, task } = await openDocument(source, signal);
	try {
		const pages = parsePageSpec(pageSpec, doc.numPages);
		if (pages.length === 0) return "No pages selected — page spec matched nothing.";
		const converted = await documentToMarkdown(doc, pages, signal);
		return converted.map((page) => `--- Page ${page.number} ---\n${pageMarkdown(page)}`).join("\n");
	} finally {
		await task.destroy().catch(() => {});
	}
}

export interface PdfSearchHit {
	page: number;
	line: number;
	/** contextLines around the hit, `>>>` marking the hit line. */
	context: string;
}

/** pdf_search: keyword/regex across all pages with context lines.
 *  pageTexts rides along so the agent can extract a hit's full page without
 *  a second pass (the skill pipelines `search → extract` the same way). */
export async function pdfSearch(
	source: string | Uint8Array,
	query: string,
	opts?: { contextLines?: number; literal?: boolean; signal?: AbortSignal },
): Promise<{ hits: PdfSearchHit[]; pageTexts: Map<number, string> }> {
	const contextLines = opts?.contextLines ?? 3;
	let pattern: RegExp;
	if (opts?.literal) {
		pattern = new RegExp(escapeRegex(query), "i");
	} else {
		try {
			pattern = new RegExp(query, "i");
		} catch (err) {
			throw new Error(`Invalid regex: ${(err as Error).message}`);
		}
	}
	const { doc, task } = await openDocument(source, opts?.signal);
	try {
		const hits: PdfSearchHit[] = [];
		const pageTexts = new Map<number, string>();
		for (const page of await documentToMarkdown(doc, undefined, opts?.signal)) {
			const i = page.number;
			const text = pageMarkdown(page);
			pageTexts.set(i, text);
			const lines = text.split("\n");
			for (let ln = 0; ln < lines.length; ln++) {
				if (!pattern.test(lines[ln]!)) continue;
				const start = Math.max(0, ln - contextLines);
				const end = Math.min(lines.length, ln + contextLines + 1);
				const context = lines
					.slice(start, end)
					.map((l, j) => `${start + j === ln ? ">>>" : "   "} ${l}`)
					.join("\n");
				hits.push({ page: i, line: ln + 1, context });
			}
		}
		return { hits, pageTexts };
	} finally {
		await task.destroy().catch(() => {});
	}
}

function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Where rendered pages land (mirrors the skill's /tmp convention). */
export function renderDir(filePath: string): string {
	// FNV-1a short hash of the absolute path — stable per file, no deps.
	const abs = path.resolve(filePath);
	let h = 0x811c9dc5;
	for (let i = 0; i < abs.length; i++) {
		h ^= abs.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return path.join("/tmp", `lh-pdf-${h.toString(16).padStart(8, "0")}`);
}