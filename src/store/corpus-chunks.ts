/**
 * Unified Study Corpus Chunk Store & FTS5 Index (`workbench.db v6`).
 *
 * Indexes the FULL extracted markdown of every `corpus_sources` record into
 * structure-preserving chunks (`corpus_chunks`) + Porter FTS5 (`corpus_chunks_fts`)
 * with zero SQLite triggers (imperative maintenance inside `withTransaction`).
 *
 * Also manages `chat_sources` (attachments uploaded into standalone chats so
 * `read_material` serves both Curriculum sources and Chat attachments) and
 * unified PDF byte loading across both `local_path` and SQLite `blobs`.
 */
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { chunkDocument } from "../core/chunker.ts";
import type { CorpusSource } from "../core/contracts/curriculum.ts";
import { buildSafeFtsQuery } from "../core/fts-query.ts";
import { normalizedContentSha256 } from "../core/url-normalize.ts";
import { resolvePolicy } from "../agent/tools/file-access.ts";
import { resolveSourcePath } from "../agent/tools/fs-shared.ts";
import { readBlob } from "./sqlite/blobs.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";
import { rebuildCorpusSectionsTx } from "./corpus-compilation.ts";
import { rowToCorpusSource, type CorpusSourceRow } from "./curriculum-sources-helpers.ts";

export const CORPUS_CHUNK_MAX_TOKENS = 450;
export const CORPUS_CHUNK_OVERLAP_RATIO = 0.12;
export const MAX_CORPUS_PDF_BYTES = 512 * 1024 * 1024;

export interface CorpusChunkRecord {
	readonly id: string;
	readonly corpusSourceId: string;
	readonly chunkIndex: number;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly lineStart: number;
	readonly lineEnd: number;
	readonly text: string;
	readonly contextualText: string;
	readonly tokenEstimate: number;
	readonly contentSha256: string;
}

export interface CorpusChunkSearchHit {
	readonly chunkId: string;
	readonly corpusSourceId: string;
	readonly sourceTitle: string;
	readonly chunkIndex: number;
	readonly sectionPath: readonly string[];
	readonly pageStart: number | null;
	readonly pageEnd: number | null;
	readonly lineStart: number;
	readonly lineEnd: number;
	readonly snippet: string;
	readonly score: number;
}

interface CorpusChunkRow {
	id: string;
	corpus_source_id: string;
	chunk_index: number;
	section_path_json: string;
	page_start: number | null;
	page_end: number | null;
	line_start: number;
	line_end: number;
	text: string;
	contextual_text: string;
	token_estimate: number;
	content_sha256: string;
}

function safeParseStringArray(raw: string | null | undefined): string[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

function rowToChunk(row: CorpusChunkRow): CorpusChunkRecord {
	return {
		id: row.id,
		corpusSourceId: row.corpus_source_id,
		chunkIndex: row.chunk_index,
		sectionPath: safeParseStringArray(row.section_path_json),
		pageStart: row.page_start,
		pageEnd: row.page_end,
		lineStart: row.line_start,
		lineEnd: row.line_end,
		text: row.text,
		contextualText: row.contextual_text,
		tokenEstimate: row.token_estimate,
		contentSha256: row.content_sha256,
	};
}

/**
 * Compute approximate 1-indexed line bounds for each chunk in the original
 * normalized markdown without O(N*M) rescans.
 */
function locateChunkLineSpan(
	normalizedMarkdown: string,
	lineOffsets: readonly number[],
	chunkText: string,
	searchFromChar: number,
): { lineStart: number; lineEnd: number; nextSearchFrom: number } {
	const firstLine = chunkText.split("\n").find((l) => l.trim().length > 0)?.trim() ?? "";
	const needle = firstLine.slice(0, 80);
	let pos = needle ? normalizedMarkdown.indexOf(needle, searchFromChar) : -1;
	if (pos < 0 && needle && searchFromChar > 0) {
		pos = normalizedMarkdown.indexOf(needle);
	}
	if (pos < 0) pos = Math.min(searchFromChar, normalizedMarkdown.length);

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

	const lineStart = charToLine(pos);
	const chunkLineCount = Math.max(1, chunkText.split("\n").length);
	const totalLines = lineOffsets.length;
	const lineEnd = Math.min(totalLines, lineStart + chunkLineCount - 1);
	return {
		lineStart,
		lineEnd,
		nextSearchFrom: Math.max(searchFromChar, pos + Math.min(chunkText.length, 64)),
	};
}

function buildLineStartOffsets(text: string): number[] {
	const offsets = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) offsets.push(i + 1);
	}
	return offsets;
}

/** Delete all chunk rows and FTS entries for one corpus source inside an active transaction. */
export function deleteCorpusSourceChunksTx(db: DatabaseSync, corpusSourceId: string): void {
	db.prepare(`DELETE FROM corpus_chunks_fts WHERE corpus_source_id = ?`).run(corpusSourceId);
	db.prepare(`DELETE FROM corpus_chunks WHERE corpus_source_id = ?`).run(corpusSourceId);
}

/**
 * Chunk and atomically index the FULL extracted markdown of a `corpus_sources` row
 * into `corpus_chunks` and `corpus_chunks_fts` (zero SQLite triggers).
 */
export function indexCorpusSourceChunks(
	corpusSourceId: string,
	title: string,
	fullMarkdown: string | null | undefined,
): CorpusChunkRecord[] {
	const normalized = (fullMarkdown ?? "").replace(/\r\n/g, "\n").trim();
	if (!normalized) {
		withDb((db) => {
			withTransaction(db, () => deleteCorpusSourceChunksTx(db, corpusSourceId));
		});
		return [];
	}

	const chunks = chunkDocument(normalized, {
		sourceTitle: title,
		maxTokens: CORPUS_CHUNK_MAX_TOKENS,
		overlapRatio: CORPUS_CHUNK_OVERLAP_RATIO,
	});
	const lineOffsets = buildLineStartOffsets(normalized);
	let cursor = 0;
	const records: CorpusChunkRecord[] = chunks.map((chunk) => {
		const span = locateChunkLineSpan(normalized, lineOffsets, chunk.text, cursor);
		cursor = span.nextSearchFrom;
		return {
			id: `${corpusSourceId}#c${chunk.index}`,
			corpusSourceId,
			chunkIndex: chunk.index,
			sectionPath: chunk.sectionPath,
			pageStart: chunk.pageStart,
			pageEnd: chunk.pageEnd,
			lineStart: span.lineStart,
			lineEnd: span.lineEnd,
			text: chunk.text,
			contextualText: chunk.contextualText,
			tokenEstimate: chunk.tokenEstimate,
			contentSha256: normalizedContentSha256(chunk.contextualText),
		};
	});

	withDb((db) => {
		withTransaction(db, () => {
			deleteCorpusSourceChunksTx(db, corpusSourceId);
			const insChunk = db.prepare(
				`INSERT INTO corpus_chunks (
					id, corpus_source_id, chunk_index, section_path_json,
					page_start, page_end, line_start, line_end,
					text, contextual_text, token_estimate, content_sha256
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
			const insFts = db.prepare(
				`INSERT INTO corpus_chunks_fts (
					chunk_id, corpus_source_id, title, section_path, body
				) VALUES (?, ?, ?, ?, ?)`,
			);
			for (const rec of records) {
				insChunk.run(
					rec.id,
					rec.corpusSourceId,
					rec.chunkIndex,
					JSON.stringify(rec.sectionPath),
					rec.pageStart,
					rec.pageEnd,
					rec.lineStart,
					rec.lineEnd,
					rec.text,
					rec.contextualText,
					rec.tokenEstimate,
					rec.contentSha256,
				);
				insFts.run(
					rec.id,
					rec.corpusSourceId,
					title,
					rec.sectionPath.join(" > "),
					rec.text,
				);
			}
			rebuildCorpusSectionsTx(db, corpusSourceId);
		});
	});

	return records;
}

export interface FolderFileChunkInput {
	readonly relPath: string;
	readonly markdown: string;
}

/**
 * Chunk and atomically index multiple files belonging to a single attached
 * `local_folder` corpus source. Each chunk carries `sectionPath = [relPath, ...headings]`
 * so `read_material` can search across the whole folder OR filter by `filePath`.
 */
export function indexCorpusFolderChunks(
	corpusSourceId: string,
	folderTitle: string,
	files: readonly FolderFileChunkInput[],
): { totalChunks: number; chunkCountsByFile: Map<string, number> } {
	const records: CorpusChunkRecord[] = [];
	const chunkCountsByFile = new Map<string, number>();
	let nextIndex = 0;

	for (const file of files) {
		const relPath = file.relPath.replace(/\\/g, "/").replace(/^\/+/, "");
		const normalized = (file.markdown ?? "").replace(/\r\n/g, "\n").trim();
		if (!normalized) {
			chunkCountsByFile.set(relPath, 0);
			continue;
		}
		const chunks = chunkDocument(normalized, {
			sourceTitle: `${folderTitle} / ${relPath}`,
			maxTokens: CORPUS_CHUNK_MAX_TOKENS,
			overlapRatio: CORPUS_CHUNK_OVERLAP_RATIO,
		});
		const lineOffsets = buildLineStartOffsets(normalized);
		let cursor = 0;
		let fileCount = 0;
		for (const chunk of chunks) {
			const span = locateChunkLineSpan(normalized, lineOffsets, chunk.text, cursor);
			cursor = span.nextSearchFrom;
			const sectionPath = [relPath, ...chunk.sectionPath];
			const contextualText = chunk.contextualText.includes(relPath)
				? chunk.contextualText
				: `[${folderTitle} > ${sectionPath.join(" > ")}]\n${chunk.text}`;
			const idx = nextIndex++;
			records.push({
				id: `${corpusSourceId}#c${idx}`,
				corpusSourceId,
				chunkIndex: idx,
				sectionPath,
				pageStart: chunk.pageStart,
				pageEnd: chunk.pageEnd,
				lineStart: span.lineStart,
				lineEnd: span.lineEnd,
				text: chunk.text,
				contextualText,
				tokenEstimate: chunk.tokenEstimate,
				contentSha256: normalizedContentSha256(contextualText),
			});
			fileCount++;
		}
		chunkCountsByFile.set(relPath, fileCount);
	}

	writeCorpusChunkRecords(corpusSourceId, folderTitle, records);
	return { totalChunks: records.length, chunkCountsByFile };
}

export function writeCorpusChunkRecordsTx(
	db: DatabaseSync,
	corpusSourceId: string,
	title: string,
	records: readonly CorpusChunkRecord[],
	options?: { preserveSectionSummaries?: boolean },
): void {
	deleteCorpusSourceChunksTx(db, corpusSourceId);
	if (records.length > 0) {
		const insChunk = db.prepare(
			`INSERT INTO corpus_chunks (
				id, corpus_source_id, chunk_index, section_path_json,
				page_start, page_end, line_start, line_end,
				text, contextual_text, token_estimate, content_sha256
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		const insFts = db.prepare(
			`INSERT INTO corpus_chunks_fts (
				chunk_id, corpus_source_id, title, section_path, body
			) VALUES (?, ?, ?, ?, ?)`,
		);
		for (const rec of records) {
			insChunk.run(
				rec.id,
				rec.corpusSourceId,
				rec.chunkIndex,
				JSON.stringify(rec.sectionPath),
				rec.pageStart,
				rec.pageEnd,
				rec.lineStart,
				rec.lineEnd,
				rec.text,
				rec.contextualText,
				rec.tokenEstimate,
				rec.contentSha256,
			);
			insFts.run(
				rec.id,
				rec.corpusSourceId,
				title,
				rec.sectionPath.join(" > "),
				rec.text,
			);
		}
	}
	rebuildCorpusSectionsTx(db, corpusSourceId, {
		preserveSummaries: options?.preserveSectionSummaries,
	});
}

function writeCorpusChunkRecords(
	corpusSourceId: string,
	title: string,
	records: readonly CorpusChunkRecord[],
): void {
	withDb((db) => {
		withTransaction(db, () => {
			writeCorpusChunkRecordsTx(db, corpusSourceId, title, records);
		});
	});
}

/**
 * Append a batch of pre-chunked markdown pages into `corpus_chunks` + `corpus_chunks_fts`
 * for streaming ingestion of large PDFs without holding the entire textbook string in RAM.
 */
export function buildChunksForMarkdownSegment(params: {
	corpusSourceId: string;
	title: string;
	markdown: string;
	startChunkIndex: number;
	lineOffsetBase?: number;
}): CorpusChunkRecord[] {
	const normalized = (params.markdown ?? "").replace(/\r\n/g, "\n").trim();
	if (!normalized) return [];
	const chunks = chunkDocument(normalized, {
		sourceTitle: params.title,
		maxTokens: CORPUS_CHUNK_MAX_TOKENS,
		overlapRatio: CORPUS_CHUNK_OVERLAP_RATIO,
	});
	const lineOffsets = buildLineStartOffsets(normalized);
	const lineBase = Math.max(0, params.lineOffsetBase ?? 0);
	let cursor = 0;
	return chunks.map((chunk, i) => {
		const span = locateChunkLineSpan(normalized, lineOffsets, chunk.text, cursor);
		cursor = span.nextSearchFrom;
		const idx = params.startChunkIndex + i;
		return {
			id: `${params.corpusSourceId}#c${idx}`,
			corpusSourceId: params.corpusSourceId,
			chunkIndex: idx,
			sectionPath: chunk.sectionPath,
			pageStart: chunk.pageStart,
			pageEnd: chunk.pageEnd,
			lineStart: lineBase + span.lineStart,
			lineEnd: lineBase + span.lineEnd,
			text: chunk.text,
			contextualText: chunk.contextualText,
			tokenEstimate: chunk.tokenEstimate,
			contentSha256: normalizedContentSha256(chunk.contextualText),
		};
	});
}

export function replaceCorpusChunkRecords(
	corpusSourceId: string,
	title: string,
	records: readonly CorpusChunkRecord[],
): void {
	writeCorpusChunkRecords(corpusSourceId, title, records);
}

export function countCorpusChunks(corpusSourceId: string): number {
	return withDb((db) => {
		const row = db
			.prepare(`SELECT COUNT(*) AS n FROM corpus_chunks WHERE corpus_source_id = ?`)
			.get(corpusSourceId) as { n?: number } | undefined;
		return Number(row?.n ?? 0);
	});
}

/** Lazy backfill for pre-v6 `corpus_sources` rows that have stored markdown but 0 indexed chunks. */
export function ensureCorpusSourceIndexed(source: Pick<CorpusSource, "id" | "title" | "extractedMarkdown">): number {
	const existing = countCorpusChunks(source.id);
	if (existing > 0) return existing;
	if (!source.extractedMarkdown?.trim()) return 0;
	return indexCorpusSourceChunks(source.id, source.title, source.extractedMarkdown).length;
}

export function listCorpusChunksForSource(corpusSourceId: string): CorpusChunkRecord[] {
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT id, corpus_source_id, chunk_index, section_path_json,
				        page_start, page_end, line_start, line_end,
				        text, contextual_text, token_estimate, content_sha256
				 FROM corpus_chunks
				 WHERE corpus_source_id = ?
				 ORDER BY chunk_index ASC`,
			)
			.all(corpusSourceId) as unknown as CorpusChunkRow[];
		return rows.map(rowToChunk);
	});
}

export function listAllIndexedCorpusSourceIds(): string[] {
	return withDb((db) => {
		const rows = db
			.prepare(`SELECT DISTINCT corpus_source_id FROM corpus_chunks ORDER BY corpus_source_id ASC`)
			.all() as Array<{ corpus_source_id: string }>;
		return rows.map((r) => r.corpus_source_id);
	});
}

function normalizeRelFilePath(raw: string | undefined): string | null {
	if (!raw) return null;
	const cleaned = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
	return cleaned.length > 0 ? cleaned : null;
}

function chunkMatchesFilePath(sectionPath: readonly string[], filePath: string): boolean {
	const first = sectionPath[0];
	if (!first) return false;
	const normFirst = first.replace(/\\/g, "/");
	if (normFirst === filePath) return true;
	return normFirst.toLowerCase() === filePath.toLowerCase();
}

export function readCorpusChunks(
	corpusSourceId: string,
	options: {
		chunkIndex?: number;
		span?: number;
		pageStart?: number;
		pageEnd?: number;
		filePath?: string;
	} = {},
): { chunks: CorpusChunkRecord[]; totalChunks: number } {
	const fileFilter = normalizeRelFilePath(options.filePath);
	return withDb((db) => {
		if (fileFilter) {
			const allRows = db
				.prepare(
					`SELECT id, corpus_source_id, chunk_index, section_path_json,
					        page_start, page_end, line_start, line_end,
					        text, contextual_text, token_estimate, content_sha256
					 FROM corpus_chunks
					 WHERE corpus_source_id = ?
					 ORDER BY chunk_index ASC`,
				)
				.all(corpusSourceId) as unknown as CorpusChunkRow[];
			const matching = allRows.map(rowToChunk).filter((c) => chunkMatchesFilePath(c.sectionPath, fileFilter));
			const totalChunks = allRows.length;
			if (matching.length === 0) return { chunks: [], totalChunks };
			if (options.pageStart !== undefined || options.pageEnd !== undefined) {
				const pStart = Math.max(1, Math.floor(options.pageStart ?? options.pageEnd ?? 1));
				const pEnd = Math.max(pStart, Math.floor(options.pageEnd ?? pStart));
				return {
					chunks: matching
						.filter((c) => c.pageStart !== null && c.pageStart <= pEnd && (c.pageEnd ?? c.pageStart) >= pStart)
						.slice(0, 16),
					totalChunks,
				};
			}
			if (options.chunkIndex !== undefined) {
				const startIdx = Math.max(0, Math.floor(options.chunkIndex));
				const span = Math.max(1, Math.min(Math.floor(options.span ?? 3), 16));
				const fromPos = matching.findIndex((c) => c.chunkIndex >= startIdx);
				return {
					chunks: fromPos >= 0 ? matching.slice(fromPos, fromPos + span) : [],
					totalChunks,
				};
			}
			const span = Math.max(1, Math.min(Math.floor(options.span ?? 4), 16));
			return { chunks: matching.slice(0, span), totalChunks };
		}

		const countRow = db
			.prepare(`SELECT COUNT(*) AS n FROM corpus_chunks WHERE corpus_source_id = ?`)
			.get(corpusSourceId) as { n?: number } | undefined;
		const totalChunks = Number(countRow?.n ?? 0);
		if (totalChunks === 0) return { chunks: [], totalChunks: 0 };

		if (options.pageStart !== undefined || options.pageEnd !== undefined) {
			const pStart = Math.max(1, Math.floor(options.pageStart ?? options.pageEnd ?? 1));
			const pEnd = Math.max(pStart, Math.floor(options.pageEnd ?? pStart));
			const rows = db
				.prepare(
					`SELECT id, corpus_source_id, chunk_index, section_path_json,
					        page_start, page_end, line_start, line_end,
					        text, contextual_text, token_estimate, content_sha256
					 FROM corpus_chunks
					 WHERE corpus_source_id = ?
					   AND page_start IS NOT NULL
					   AND page_start <= ?
					   AND COALESCE(page_end, page_start) >= ?
					 ORDER BY chunk_index ASC
					 LIMIT 24`,
				)
				.all(corpusSourceId, pEnd, pStart) as unknown as CorpusChunkRow[];
			return { chunks: rows.map(rowToChunk), totalChunks };
		}

		const startIdx = Math.max(0, Math.floor(options.chunkIndex ?? 0));
		const span = Math.max(1, Math.min(Math.floor(options.span ?? 3), 16));
		const rows = db
			.prepare(
				`SELECT id, corpus_source_id, chunk_index, section_path_json,
				        page_start, page_end, line_start, line_end,
				        text, contextual_text, token_estimate, content_sha256
				 FROM corpus_chunks
				 WHERE corpus_source_id = ? AND chunk_index >= ? AND chunk_index < ?
				 ORDER BY chunk_index ASC`,
			)
			.all(corpusSourceId, startIdx, startIdx + span) as unknown as CorpusChunkRow[];
		return { chunks: rows.map(rowToChunk), totalChunks };
	});
}

/**
 * Weighted Porter FTS5 search over `corpus_chunks_fts` (title=2.0, section_path=1.5, body=1.0).
 * Tries strict AND first, falling back to OR when fewer than 3 hits match unless `strictAnd` is true.
 */
export function searchCorpusChunksFts(
	rawQuery: string,
	options: { sourceIds?: readonly string[]; filePath?: string; limit?: number; strictAnd?: boolean } = {},
): CorpusChunkSearchHit[] {
	const trimmed = rawQuery.trim();
	if (!trimmed) return [];
	const limit = Math.max(1, Math.min(options.limit ?? 8, 40));
	const fileFilter = normalizeRelFilePath(options.filePath);
	const sqlLimit = fileFilter ? Math.min(limit * 8, 120) : limit;
	const sourceIds = options.sourceIds?.filter(Boolean);
	if (options.sourceIds && (!sourceIds || sourceIds.length === 0)) return [];

	const andQuery = buildSafeFtsQuery(trimmed, "and");
	if (!andQuery) return [];
	const rawOr = buildSafeFtsQuery(trimmed, "or");
	const orQuery = rawOr && rawOr !== andQuery ? rawOr : null;

	return withDb((db) => {
		const applyFileFilter = (hits: CorpusChunkSearchHit[]): CorpusChunkSearchHit[] => {
			if (!fileFilter) return hits.slice(0, limit);
			return hits.filter((h) => chunkMatchesFilePath(h.sectionPath, fileFilter)).slice(0, limit);
		};
		const runMatch = (matchExpr: string): CorpusChunkSearchHit[] => {
			const scopeClause =
				sourceIds && sourceIds.length > 0
					? `AND f.corpus_source_id IN (${sourceIds.map(() => "?").join(", ")})`
					: "";
			const sql = `
				SELECT f.chunk_id,
				       c.corpus_source_id,
				       s.title AS source_title,
				       c.chunk_index,
				       c.section_path_json,
				       c.page_start,
				       c.page_end,
				       c.line_start,
				       c.line_end,
				       snippet(corpus_chunks_fts, 4, '', '', '…', 26) AS snippet,
				       bm25(corpus_chunks_fts, 0.0, 0.0, 2.0, 1.5, 1.0) AS rank
				FROM corpus_chunks_fts f
				JOIN corpus_chunks c ON c.id = f.chunk_id
				JOIN corpus_sources s ON s.id = c.corpus_source_id
				WHERE corpus_chunks_fts MATCH ?
				${scopeClause}
				ORDER BY rank ASC, c.corpus_source_id ASC, c.chunk_index ASC
				LIMIT ?
			`;
			const params: (string | number)[] = [matchExpr, ...(sourceIds ?? []), sqlLimit];
			const rows = db.prepare(sql).all(...params) as Array<{
				chunk_id: string;
				corpus_source_id: string;
				source_title: string;
				chunk_index: number;
				section_path_json: string;
				page_start: number | null;
				page_end: number | null;
				line_start: number;
				line_end: number;
				snippet: string;
				rank: number;
			}>;
			return applyFileFilter(rows.map((r) => ({
				chunkId: r.chunk_id,
				corpusSourceId: r.corpus_source_id,
				sourceTitle: r.source_title,
				chunkIndex: r.chunk_index,
				sectionPath: safeParseStringArray(r.section_path_json),
				pageStart: r.page_start,
				pageEnd: r.page_end,
				lineStart: r.line_start,
				lineEnd: r.line_end,
				snippet: (r.snippet || "").replace(/\s+/g, " ").trim(),
				// bm25() in SQLite is negative (more negative = better match); convert to positive score.
				score: Number.isFinite(r.rank) ? Math.max(0.001, -r.rank + 1) : 1,
			})));
		};

		try {
			const strict = runMatch(andQuery);
			if (options.strictAnd || strict.length >= Math.min(3, limit) || !orQuery) return strict;
			const broadened = runMatch(orQuery);
			const seen = new Set(strict.map((h) => h.chunkId));
			const merged = [...strict];
			for (const hit of broadened) {
				if (seen.has(hit.chunkId)) continue;
				seen.add(hit.chunkId);
				merged.push(hit);
				if (merged.length >= limit) break;
			}
			return merged;
		} catch {
			// Safe LIKE fallback for punctuation-only queries.
			const escaped = trimmed.replace(/[\\%_]/g, "\\$&");
			const like = `%${escaped}%`;
			const scopeClause =
				sourceIds && sourceIds.length > 0
					? `AND c.corpus_source_id IN (${sourceIds.map(() => "?").join(", ")})`
					: "";
			const rows = db
				.prepare(
					`SELECT c.id AS chunk_id, c.corpus_source_id, s.title AS source_title,
					        c.chunk_index, c.section_path_json, c.page_start, c.page_end,
					        c.line_start, c.line_end, substr(c.text, 1, 240) AS snippet
					 FROM corpus_chunks c
					 JOIN corpus_sources s ON s.id = c.corpus_source_id
					 WHERE c.text LIKE ? ESCAPE '\\' ${scopeClause}
					 ORDER BY c.corpus_source_id ASC, c.chunk_index ASC
					 LIMIT ?`,
				)
				.all(like, ...(sourceIds ?? []), limit) as Array<{
				chunk_id: string;
				corpus_source_id: string;
				source_title: string;
				chunk_index: number;
				section_path_json: string;
				page_start: number | null;
				page_end: number | null;
				line_start: number;
				line_end: number;
				snippet: string;
			}>;
			return rows.map((r) => ({
				chunkId: r.chunk_id,
				corpusSourceId: r.corpus_source_id,
				sourceTitle: r.source_title,
				chunkIndex: r.chunk_index,
				sectionPath: safeParseStringArray(r.section_path_json),
				pageStart: r.page_start,
				pageEnd: r.page_end,
				lineStart: r.line_start,
				lineEnd: r.line_end,
				snippet: r.snippet.replace(/\s+/g, " ").trim(),
				score: 1,
			}));
		}
	});
}

export function getCorpusChunkBySourceAndIndex(
	corpusSourceId: string,
	chunkIndex: number,
): (CorpusChunkRecord & { sourceTitle: string }) | null {
	return withDb((db) => {
		const row = db
			.prepare(
				`SELECT c.id, c.corpus_source_id, c.chunk_index, c.section_path_json,
				        c.page_start, c.page_end, c.line_start, c.line_end,
				        c.text, c.contextual_text, c.token_estimate, c.content_sha256,
				        s.title AS source_title
				 FROM corpus_chunks c
				 JOIN corpus_sources s ON s.id = c.corpus_source_id
				 WHERE c.corpus_source_id = ? AND c.chunk_index = ?`,
			)
			.get(corpusSourceId, chunkIndex) as (CorpusChunkRow & { source_title: string }) | undefined;
		if (!row) return null;
		return { ...rowToChunk(row), sourceTitle: row.source_title };
	});
}

export {
	detachChatSource,
	linkChatSource,
	listChatSourceAttachments,
	listChatSources,
} from "./chat-sources.ts";

/** Resolve attached `corpus_source_id`s visible under optional curriculum / chat scope filters (for Global Enquiry). */
export function listScopedCorpusSourceIds(options: {
	curriculumId?: string | null;
	chatIds?: readonly string[];
}): string[] {
	const curriculumId = options.curriculumId?.trim() || null;
	const chatIds = options.chatIds?.filter(Boolean) ?? [];
	return withDb((db) => {
		const out = new Set<string>();
		if (curriculumId) {
			const rows = db
				.prepare(`SELECT corpus_source_id FROM curriculum_sources WHERE curriculum_id = ? AND context_mode != 'off'`)
				.all(curriculumId) as Array<{ corpus_source_id: string }>;
			for (const r of rows) out.add(r.corpus_source_id);
		}
		if (chatIds.length > 0) {
			const placeholders = chatIds.map(() => "?").join(", ");
			const rows = db
				.prepare(`SELECT corpus_source_id FROM chat_sources WHERE chat_id IN (${placeholders})`)
				.all(...chatIds) as Array<{ corpus_source_id: string }>;
			for (const r of rows) out.add(r.corpus_source_id);
		}
		return [...out];
	});
}

/** Resolve the best navigation target (`curriculum` or `chat`) for each `corpus_source_id` in one batched SQL lookup. */
export function getCorpusSourceNavTargets(
	sourceIds: readonly string[],
): Map<string, { href: string; containerTitle: string; curriculumId?: string; chatId?: string }> {
	const clean = [...new Set(sourceIds.filter(Boolean))];
	const out = new Map<string, { href: string; containerTitle: string; curriculumId?: string; chatId?: string }>();
	if (clean.length === 0) return out;
	return withDb((db) => {
		const placeholders = clean.map(() => "?").join(", ");
		const currRows = db
			.prepare(
				`SELECT cs.corpus_source_id, c.id AS curriculum_id, c.title AS curriculum_title
				 FROM curriculum_sources cs
				 JOIN curricula c ON c.id = cs.curriculum_id
				 WHERE cs.corpus_source_id IN (${placeholders})
				 ORDER BY c.updated_at DESC`,
			)
			.all(...clean) as Array<{ corpus_source_id: string; curriculum_id: string; curriculum_title: string }>;
		for (const r of currRows) {
			if (!out.has(r.corpus_source_id)) {
				out.set(r.corpus_source_id, {
					href: `/curricula/${encodeURIComponent(r.curriculum_id)}`,
					containerTitle: r.curriculum_title,
					curriculumId: r.curriculum_id,
				});
			}
		}
		const remaining = clean.filter((id) => !out.has(id));
		if (remaining.length > 0) {
			const chatPlaceholders = remaining.map(() => "?").join(", ");
			const chatRows = db
				.prepare(
					`SELECT chs.corpus_source_id, c.id AS chat_id, c.title AS chat_title
					 FROM chat_sources chs
					 JOIN chats c ON c.id = chs.chat_id
					 WHERE chs.corpus_source_id IN (${chatPlaceholders})
					 ORDER BY c.updated_at DESC`,
				)
				.all(...remaining) as Array<{ corpus_source_id: string; chat_id: string; chat_title: string }>;
			for (const r of chatRows) {
				if (!out.has(r.corpus_source_id)) {
					out.set(r.corpus_source_id, {
						href: `/chat/${encodeURIComponent(r.chat_id)}`,
						containerTitle: r.chat_title,
						chatId: r.chat_id,
					});
				}
			}
		}
		const remainingNotes = clean.filter((id) => !out.has(id));
		if (remainingNotes.length > 0) {
			const notePlaceholders = remainingNotes.map(() => "?").join(", ");
			const noteRows = db
				.prepare(
					`SELECT id AS corpus_source_id, notes_source_id
					 FROM corpus_sources
					 WHERE id IN (${notePlaceholders}) AND notes_source_id IS NOT NULL`,
				)
				.all(...remainingNotes) as Array<{ corpus_source_id: string; notes_source_id: string }>;
			for (const r of noteRows) {
				if (!out.has(r.corpus_source_id)) {
					out.set(r.corpus_source_id, {
						href: "/knowledge",
						containerTitle: "Your Sky · Imported Notes",
					});
				}
			}
		}
		return out;
	});
}

/**
 * Load raw PDF bytes for a `corpus_sources` record regardless of whether it is
 * stored on disk (`storageKind === "local_path"`), nested inside an attached
 * desktop folder (`storageKind === "local_folder"` + `filePath`), or in SQLite (`storageKind === "blob"`).
 */
export async function readCorpusSourcePdfBytes(
	source: Pick<CorpusSource, "id" | "title" | "format" | "storageKind" | "blobId" | "localPath">,
	options?: { filePath?: string },
): Promise<{ bytes: Uint8Array; label: string }> {
	if (source.storageKind === "local_folder" && source.localPath) {
		const rel = normalizeRelFilePath(options?.filePath);
		if (!rel) {
			throw new Error(`Folder source "${source.title}" (${source.id}) requires \`filePath\` pointing to a PDF inside the folder.`);
		}
		if (!/\.pdf$/i.test(rel)) {
			throw new Error(`File "${rel}" inside "${source.title}" is not a PDF.`);
		}
		const rootResolved = resolveSourcePath(source.localPath, resolvePolicy());
		const realRoot = fsSync.realpathSync(/* turbopackIgnore: true */ rootResolved);
		const candidate = path.resolve(/* turbopackIgnore: true */ realRoot, /* turbopackIgnore: true */ rel);
		const realTarget = fsSync.realpathSync(/* turbopackIgnore: true */ candidate);
		const normRoot = process.platform === "win32" ? realRoot.toLowerCase() : realRoot;
		const normTarget = process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
		const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
		if (normTarget !== normRoot && !normTarget.startsWith(prefix)) {
			throw new Error(`Path "${rel}" escapes attached folder "${source.title}".`);
		}
		const stat = await fs.stat(/* turbopackIgnore: true */ realTarget);
		if (!stat.isFile()) throw new Error(`"${rel}" is not a regular file.`);
		if (stat.size > MAX_CORPUS_PDF_BYTES) {
			throw new Error(`PDF "${rel}" exceeds the 512 MiB limit.`);
		}
		const buf = await fs.readFile(/* turbopackIgnore: true */ realTarget);
		return { bytes: new Uint8Array(buf), label: `${source.title}/${rel}` };
	}
	if (source.format !== "pdf") {
		throw new Error(`Source "${source.title}" (${source.id}) is not a PDF (format: ${source.format}).`);
	}
	if (source.storageKind === "blob" && source.blobId) {
		const blob = withDb((db, dataDir) => readBlob(db, dataDir, source.blobId!));
		if (!blob) {
			throw new Error(`Stored PDF blob for "${source.title}" (${source.id}) could not be found.`);
		}
		if (blob.bytes.byteLength > MAX_CORPUS_PDF_BYTES) {
			throw new Error(`PDF "${source.title}" exceeds the 512 MiB limit.`);
		}
		return { bytes: new Uint8Array(blob.bytes), label: source.title };
	}
	if (source.storageKind === "local_path" && source.localPath) {
		const resolved = resolveSourcePath(source.localPath, resolvePolicy());
		const stat = await fs.stat(/* turbopackIgnore: true */ resolved);
		if (!stat.isFile()) throw new Error(`Local PDF "${resolved}" is not a regular file.`);
		if (stat.size > MAX_CORPUS_PDF_BYTES) {
			throw new Error(`PDF "${source.title}" exceeds the 512 MiB limit.`);
		}
		const buf = await fs.readFile(/* turbopackIgnore: true */ resolved);
		return { bytes: new Uint8Array(buf), label: resolved };
	}
	throw new Error(`No readable PDF file or blob is stored for "${source.title}" (${source.id}).`);
}
