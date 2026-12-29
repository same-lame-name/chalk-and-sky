/**
 * Read-pure Study Corpus Source Excerpt & Metadata Loader (WS-1 Pillar 2 — `P-33`).
 *
 * Strictly `SELECT`-only against `corpus_sources`, `corpus_chunks`,
 * `curriculum_sources`, and `chat_sources`:
 *  - Never mutates `updated_at` or backfills chunks on read.
 *  - Never invokes an LLM or reads arbitrary local disk paths.
 */

import type { CorpusSourceFormat } from "../core/contracts/curriculum.ts";
import { getCorpusSourceNavTargets, readCorpusChunks } from "../store/corpus-chunks.ts";
import { stores } from "./stores.ts";

const SAFE_SOURCE_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
export const MAX_SOURCE_EXCERPT_CHARS = 4_000;

export interface CorpusSourceMetaResponse {
	readonly sourceId: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly pageCount: number | null;
	readonly visualOnly: boolean;
}

export interface CorpusSourceExcerptResponse {
	readonly sourceId: string;
	readonly title: string;
	readonly format: CorpusSourceFormat;
	readonly pageCount: number | null;
	readonly visualOnly: boolean;
	readonly locationLabel: string;
	readonly sectionPath: readonly string[];
	readonly excerpt: string;
	readonly totalChunks: number;
	readonly navHref: string | null;
	readonly containerTitle: string | null;
}

function clampExcerptText(raw: string, maxChars: number = MAX_SOURCE_EXCERPT_CHARS): string {
	const cleaned = raw.trim();
	if (cleaned.length <= maxChars) return cleaned;
	const slice = cleaned.slice(0, maxChars - 1);
	const breakAt = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
	const cut = breakAt > maxChars * 0.7 ? slice.slice(0, breakAt) : slice;
	return `${cut.trimEnd()}…`;
}

export function getCorpusSourceMeta(sourceId: string): CorpusSourceMetaResponse | null {
	if (!SAFE_SOURCE_ID_RE.test(sourceId)) return null;
	const source = stores.curriculumStore.getCorpusSource(sourceId);
	if (!source) return null;
	return {
		sourceId: source.id,
		title: source.title,
		format: source.format,
		pageCount: source.pageCount ?? null,
		visualOnly: Boolean(source.sourceMeta?.visualOnly),
	};
}

export function getCorpusSourceExcerpt(
	sourceId: string,
	options: {
		page?: number;
		pageEnd?: number;
		chunk?: number;
		span?: number;
	} = {},
): CorpusSourceExcerptResponse | null {
	if (!SAFE_SOURCE_ID_RE.test(sourceId)) return null;
	const source = stores.curriculumStore.getCorpusSource(sourceId);
	if (!source) return null;

	const visualOnly = Boolean(source.sourceMeta?.visualOnly);
	const span = Math.max(1, Math.min(Math.floor(options.span ?? 2), 4));

	const hasPage = options.page !== undefined;
	const hasChunk = !hasPage && options.chunk !== undefined;

	const chunkResult = hasPage
		? readCorpusChunks(source.id, {
				pageStart: options.page,
				pageEnd: options.pageEnd ?? options.page,
			})
		: hasChunk
			? readCorpusChunks(source.id, { chunkIndex: options.chunk, span })
			: readCorpusChunks(source.id, { chunkIndex: 0, span });

	const nav = getCorpusSourceNavTargets([source.id]).get(source.id);

	let locationLabel = "Opening excerpt";
	if (hasPage) {
		const pEnd = options.pageEnd && options.pageEnd > options.page! ? options.pageEnd : null;
		locationLabel = pEnd ? `pp. ${options.page}–${pEnd}` : `p. ${options.page}`;
	} else if (hasChunk) {
		locationLabel = `Section §${options.chunk! + 1}`;
	} else if (chunkResult.chunks.length > 0) {
		const first = chunkResult.chunks[0]!;
		const last = chunkResult.chunks[chunkResult.chunks.length - 1]!;
		if (first.pageStart !== null) {
			const pEnd = last.pageEnd ?? last.pageStart ?? first.pageStart;
			locationLabel = pEnd > first.pageStart ? `pp. ${first.pageStart}–${pEnd}` : `p. ${first.pageStart}`;
		} else {
			locationLabel = `Section §${first.chunkIndex + 1}`;
		}
	} else if (visualOnly) {
		locationLabel = source.pageCount ? `Visual PDF (${source.pageCount} pp.)` : "Visual PDF";
	} else {
		locationLabel = "Overview";
	}

	const firstChunkWithPath = chunkResult.chunks.find((c) => c.sectionPath.length > 0);
	const sectionPath: readonly string[] = firstChunkWithPath?.sectionPath ?? [];

	let excerpt = "";
	if (chunkResult.chunks.length > 0) {
		excerpt = clampExcerptText(chunkResult.chunks.map((c) => c.text.trim()).filter(Boolean).join("\n\n"));
	} else if (visualOnly) {
		const outlineLines = source.outline
			.slice(0, 12)
			.map((h) => `- ${h.title}${h.page ? ` (p. ${h.page})` : ""}`);
		const note = source.pageCount
			? `This is a scanned/visual PDF (${source.pageCount} pages) without extracted text chunks yet.`
			: "This is a scanned/visual PDF without extracted text chunks yet.";
		excerpt = clampExcerptText(
			outlineLines.length > 0 ? `${note}\n\nContents:\n${outlineLines.join("\n")}` : note,
		);
	} else if (source.extractedMarkdown?.trim()) {
		excerpt = clampExcerptText(source.extractedMarkdown);
	} else if (source.outline.length > 0) {
		const outlineLines = source.outline
			.slice(0, 16)
			.map((h) => `- ${h.title}${h.page ? ` (p. ${h.page})` : ""}`);
		excerpt = clampExcerptText(`Outline:\n${outlineLines.join("\n")}`);
	} else if (source.format === "folder" && source.sourceMeta?.fileManifest?.length) {
		const files = source.sourceMeta.fileManifest.slice(0, 16).map((f) => `- ${f.relPath}`);
		excerpt = clampExcerptText(`Attached study folder files:\n${files.join("\n")}`);
	} else {
		excerpt = "No text excerpt is indexed for this passage yet.";
	}

	return {
		sourceId: source.id,
		title: source.title,
		format: source.format,
		pageCount: source.pageCount ?? null,
		visualOnly,
		locationLabel,
		sectionPath,
		excerpt,
		totalChunks: chunkResult.totalChunks,
		navHref: nav?.href ?? null,
		containerTitle: nav?.containerTitle ?? null,
	};
}
