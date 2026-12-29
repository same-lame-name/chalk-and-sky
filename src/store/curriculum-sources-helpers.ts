/**
 * Corpus source SQLite helpers extracted from `src/store/curricula.ts` to keep
 * every source file cleanly under the 1,000-LOC hygiene ceiling.
 */
import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { PATHS } from "../../config.ts";
import type {
	CorpusCompileStatus,
	CorpusSource,
	CorpusSourceDossierSummary,
	CorpusSourceMeta,
	CurriculumOutlineHeading,
	CurriculumSourceAttachment,
	CurriculumSourceContextMode,
} from "../core/contracts/curriculum.ts";
import type { CreateCorpusSourceInput, CurriculumStore } from "../core/ports.ts";
import { withDb, withTransaction as runSqliteTx } from "./sqlite/db.ts";
import { sweepOrphanBlobs } from "./sqlite/blobs.ts";
import { invalidateVectorScanCache } from "./vectors.ts";

function withTransaction<T>(fn: (db: DatabaseSync, dataDir: string) => T): T {
	return withDb((db, dataDir) => runSqliteTx(db, () => fn(db, dataDir)));
}

export interface CorpusSourceRow {
	id: string;
	title: string;
	format: CorpusSource["format"];
	storage_kind: CorpusSource["storageKind"];
	blob_id: string | null;
	local_path: string | null;
	source_url: string | null;
	canonical_url: string | null;
	file_size_bytes: number;
	file_mtime_ms: number | null;
	content_fp: string | null;
	notes_source_id: string | null;
	outline_json: string;
	page_count: number | null;
	extracted_markdown: string | null;
	source_meta_json?: string | null;
	created_at: string;
	updated_at: string;
}

export interface JoinedSourceRow extends CorpusSourceRow {
	curriculum_id: string;
	corpus_source_id: string;
	context_mode: CurriculumSourceContextMode;
	added_at: string;
	shared_curriculum_count?: number;
	compile_status?: CorpusCompileStatus | null;
	windows_total?: number | null;
	windows_done?: number | null;
	extracted_problem_count?: number | null;
	compile_error?: string | null;
	transcribed_page_count?: number | null;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export function rowToCorpusSource(row: CorpusSourceRow): CorpusSource {
	const parsedMeta = safeJson<CorpusSourceMeta>(row.source_meta_json, {});
	const hasMeta = parsedMeta && typeof parsedMeta === "object" && Object.keys(parsedMeta).length > 0;
	return {
		id: row.id,
		title: row.title,
		format: row.format,
		storageKind: row.storage_kind,
		blobId: row.blob_id,
		localPath: row.local_path,
		sourceUrl: row.source_url,
		canonicalUrl: row.canonical_url,
		fileSizeBytes: row.file_size_bytes,
		fileMtimeMs: row.file_mtime_ms,
		contentFp: row.content_fp,
		notesSourceId: row.notes_source_id,
		outline: safeJson<CurriculumOutlineHeading[]>(row.outline_json, []),
		pageCount: row.page_count,
		extractedMarkdown: row.extracted_markdown,
		...(hasMeta ? { sourceMeta: parsedMeta } : {}),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export function rowToAttachment(row: JoinedSourceRow): CurriculumSourceAttachment {
	const source = rowToCorpusSource(row);
	let pathMissing = false;
	if ((source.storageKind === "local_path" || source.storageKind === "local_folder") && source.localPath) {
		try {
			const stat = fs.statSync(/* turbopackIgnore: true */ source.localPath);
			pathMissing = source.storageKind === "local_folder" ? !stat.isDirectory() : !stat.isFile();
		} catch {
			pathMissing = true;
		}
	}
	const hasDossierRow = typeof row.compile_status === "string" && row.compile_status.length > 0;
	const transcribedPageCount =
		typeof row.transcribed_page_count === "number" ? Number(row.transcribed_page_count) : 0;
	const dossier: CorpusSourceDossierSummary | undefined =
		hasDossierRow || transcribedPageCount > 0
			? {
					compileStatus: (row.compile_status ?? "not_needed") as CorpusCompileStatus,
					windowsTotal: Number(row.windows_total ?? 0),
					windowsDone: Number(row.windows_done ?? 0),
					extractedProblemCount: Number(row.extracted_problem_count ?? 0),
					transcribedPageCount,
					...(row.compile_error ? { compileError: row.compile_error } : {}),
				}
			: undefined;

	return {
		curriculumId: row.curriculum_id,
		corpusSourceId: row.corpus_source_id,
		contextMode: row.context_mode,
		addedAt: row.added_at,
		source,
		pathMissing,
		...(typeof row.shared_curriculum_count === "number"
			? { sharedCurriculumCount: Number(row.shared_curriculum_count) }
			: {}),
		...(dossier ? { dossier } : {}),
	};
}

export function readSourcesTx(db: DatabaseSync, curriculumId: string): CurriculumSourceAttachment[] {
	const rows = db
		.prepare(
			`SELECT cs.curriculum_id, cs.corpus_source_id, cs.context_mode, cs.added_at,
			        (SELECT COUNT(*) FROM curriculum_sources cs2 WHERE cs2.corpus_source_id = cs.corpus_source_id) AS shared_curriculum_count,
			        d.compile_status, d.windows_total, d.windows_done,
			        d.extracted_problem_count, d.compile_error,
			        (SELECT COUNT(*) FROM corpus_vision_pages vp WHERE vp.corpus_source_id = s.id) AS transcribed_page_count,
			        s.id, s.title, s.format, s.storage_kind, s.blob_id, s.local_path,
			        s.source_url, s.canonical_url, s.file_size_bytes, s.file_mtime_ms,
			        s.content_fp, s.notes_source_id, s.outline_json, s.page_count,
			        s.extracted_markdown, s.source_meta_json, s.created_at, s.updated_at
			 FROM curriculum_sources cs
			 JOIN corpus_sources s ON s.id = cs.corpus_source_id
			 LEFT JOIN corpus_source_dossiers d ON d.corpus_source_id = s.id
			 WHERE cs.curriculum_id = ?
			 ORDER BY cs.added_at DESC`,
		)
		.all(curriculumId) as unknown as JoinedSourceRow[];
	return rows.map(rowToAttachment);
}

export function pruneUnreferencedCorpusSourcesTx(db: DatabaseSync): number {
	const hasChatSources =
		(
			db
				.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'chat_sources'`)
				.get() as { found?: number } | undefined
		)?.found === 1;
	const chatClause = hasChatSources
		? `AND NOT EXISTS (SELECT 1 FROM chat_sources chs WHERE chs.corpus_source_id = corpus_sources.id)`
		: "";
	const doomed = db
		.prepare(
			`SELECT id FROM corpus_sources
			 WHERE notes_source_id IS NULL
			   AND NOT EXISTS (
			     SELECT 1 FROM curriculum_sources cs WHERE cs.corpus_source_id = corpus_sources.id
			   ) ${chatClause}`,
		)
		.all() as Array<{ id: string }>;
	if (doomed.length === 0) return 0;

	const hasChunksFts =
		(
			db
				.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'corpus_chunks_fts'`)
				.get() as { found?: number } | undefined
		)?.found === 1;
	const delFts = hasChunksFts ? db.prepare(`DELETE FROM corpus_chunks_fts WHERE corpus_source_id = ?`) : null;
	const delVec = db.prepare(`DELETE FROM vector_embeddings WHERE entity_type = 'corpus_chunk' AND scope_id = ?`);
	const delSrc = db.prepare(`DELETE FROM corpus_sources WHERE id = ?`);

	for (const row of doomed) {
		delFts?.run(row.id);
		delVec.run(row.id);
		delSrc.run(row.id);
	}
	return doomed.length;
}

export const curriculumSourcesStoreMethods: Pick<
	CurriculumStore,
	| "findCorpusSourceByFingerprint"
	| "findCorpusSourceByCanonicalUrl"
	| "getCorpusSource"
	| "countCurriculaUsingSource"
	| "createCorpusSource"
	| "updateCorpusSourceLocation"
	| "replaceCurriculumSourceLink"
	| "attachSource"
	| "updateSourceContextMode"
	| "detachSource"
> = {
	findCorpusSourceByFingerprint(contentFp: string): CorpusSource | null {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT * FROM corpus_sources WHERE content_fp = ? LIMIT 1`)
				.get(contentFp) as CorpusSourceRow | undefined;
			return row ? rowToCorpusSource(row) : null;
		});
	},

	findCorpusSourceByCanonicalUrl(canonicalUrl: string): CorpusSource | null {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT * FROM corpus_sources WHERE canonical_url = ? LIMIT 1`)
				.get(canonicalUrl) as CorpusSourceRow | undefined;
			return row ? rowToCorpusSource(row) : null;
		});
	},

	getCorpusSource(sourceId: string): CorpusSource | null {
		return withDb((db) => {
			const row = db.prepare(`SELECT * FROM corpus_sources WHERE id = ?`).get(sourceId) as CorpusSourceRow | undefined;
			return row ? rowToCorpusSource(row) : null;
		});
	},

	countCurriculaUsingSource(sourceId: string): number {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT COUNT(*) AS n FROM curriculum_sources WHERE corpus_source_id = ?`)
				.get(sourceId) as { n?: number } | undefined;
			return Number(row?.n ?? 0);
		});
	},

	createCorpusSource(input: CreateCorpusSourceInput): CorpusSource {
		const id = input.id ?? `csrc_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		return withTransaction((db) => {
			db.prepare(
				`INSERT INTO corpus_sources (
					id, title, format, storage_kind, blob_id, local_path, source_url,
					canonical_url, file_size_bytes, file_mtime_ms, content_fp, notes_source_id,
					outline_json, page_count, extracted_markdown, source_meta_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				id,
				input.title.trim() || "Untitled source",
				input.format,
				input.storageKind,
				input.blobId ?? null,
				input.localPath ?? null,
				input.sourceUrl ?? null,
				input.canonicalUrl ?? null,
				input.fileSizeBytes,
				input.fileMtimeMs ?? null,
				input.contentFp ?? null,
				input.notesSourceId ?? null,
				JSON.stringify(input.outline ?? []),
				input.pageCount ?? null,
				input.extractedMarkdown ?? null,
				JSON.stringify(input.sourceMeta ?? {}),
				now,
				now,
			);
			const row = db.prepare(`SELECT * FROM corpus_sources WHERE id = ?`).get(id) as unknown as CorpusSourceRow;
			return rowToCorpusSource(row);
		});
	},

	updateCorpusSourceLocation(sourceId, patch): CorpusSource | null {
		return withTransaction((db) => {
			const existing = db.prepare(`SELECT * FROM corpus_sources WHERE id = ?`).get(sourceId) as
				| CorpusSourceRow
				| undefined;
			if (!existing) return null;
			const now = new Date().toISOString();
			db.prepare(
				`UPDATE corpus_sources
				 SET title = ?, local_path = ?, file_size_bytes = ?, file_mtime_ms = ?, content_fp = ?,
				     notes_source_id = ?, outline_json = ?, page_count = ?, extracted_markdown = ?, source_meta_json = ?, updated_at = ?
				 WHERE id = ?`,
			).run(
				patch.title !== undefined && patch.title.trim() ? patch.title.trim() : existing.title,
				patch.localPath !== undefined ? patch.localPath : existing.local_path,
				patch.fileSizeBytes ?? existing.file_size_bytes,
				patch.fileMtimeMs !== undefined ? patch.fileMtimeMs : existing.file_mtime_ms,
				patch.contentFp !== undefined ? patch.contentFp : existing.content_fp,
				patch.notesSourceId !== undefined ? patch.notesSourceId : existing.notes_source_id,
				patch.outline !== undefined ? JSON.stringify(patch.outline) : existing.outline_json,
				patch.pageCount !== undefined ? patch.pageCount : existing.page_count,
				patch.extractedMarkdown !== undefined ? patch.extractedMarkdown : existing.extracted_markdown,
				patch.sourceMeta !== undefined ? JSON.stringify(patch.sourceMeta) : (existing.source_meta_json ?? "{}"),
				now,
				sourceId,
			);
			const updated = db.prepare(`SELECT * FROM corpus_sources WHERE id = ?`).get(sourceId) as unknown as CorpusSourceRow;
			return rowToCorpusSource(updated);
		});
	},

	replaceCurriculumSourceLink(curriculumId, oldSourceId, newSourceInput): CurriculumSourceAttachment | null {
		const newId = newSourceInput.id ?? `csrc_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		const outcome = withTransaction((db) => {
			const existingLink = db
				.prepare(`SELECT context_mode FROM curriculum_sources WHERE curriculum_id = ? AND corpus_source_id = ?`)
				.get(curriculumId, oldSourceId) as { context_mode: CurriculumSourceContextMode } | undefined;
			if (!existingLink) return { attachment: null, pruned: 0 };

			db.prepare(
				`INSERT INTO corpus_sources (
					id, title, format, storage_kind, blob_id, local_path, source_url,
					canonical_url, file_size_bytes, file_mtime_ms, content_fp, notes_source_id,
					outline_json, page_count, extracted_markdown, source_meta_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				newId,
				newSourceInput.title.trim() || "Untitled source",
				newSourceInput.format,
				newSourceInput.storageKind,
				newSourceInput.blobId ?? null,
				newSourceInput.localPath ?? null,
				newSourceInput.sourceUrl ?? null,
				newSourceInput.canonicalUrl ?? null,
				newSourceInput.fileSizeBytes,
				newSourceInput.fileMtimeMs ?? null,
				newSourceInput.contentFp ?? null,
				newSourceInput.notesSourceId ?? null,
				JSON.stringify(newSourceInput.outline ?? []),
				newSourceInput.pageCount ?? null,
				newSourceInput.extractedMarkdown ?? null,
				JSON.stringify(newSourceInput.sourceMeta ?? {}),
				now,
				now,
			);

			db.prepare(
				`DELETE FROM curriculum_sources WHERE curriculum_id = ? AND corpus_source_id = ?`,
			).run(curriculumId, oldSourceId);
			db.prepare(
				`INSERT INTO curriculum_sources (curriculum_id, corpus_source_id, context_mode, added_at)
				 VALUES (?, ?, ?, ?)`,
			).run(curriculumId, newId, existingLink.context_mode, now);
			db.prepare(`UPDATE curricula SET updated_at = ? WHERE id = ?`).run(now, curriculumId);
			const pruned = pruneUnreferencedCorpusSourcesTx(db);

			const row = db
				.prepare(
					`SELECT cs.curriculum_id, cs.corpus_source_id, cs.context_mode, cs.added_at,
					        (SELECT COUNT(*) FROM curriculum_sources cs2 WHERE cs2.corpus_source_id = cs.corpus_source_id) AS shared_curriculum_count,
					        s.id, s.title, s.format, s.storage_kind, s.blob_id, s.local_path,
					        s.source_url, s.canonical_url, s.file_size_bytes, s.file_mtime_ms,
					        s.content_fp, s.notes_source_id, s.outline_json, s.page_count,
					        s.extracted_markdown, s.source_meta_json, s.created_at, s.updated_at
					 FROM curriculum_sources cs
					 JOIN corpus_sources s ON s.id = cs.corpus_source_id
					 WHERE cs.curriculum_id = ? AND cs.corpus_source_id = ?`,
				)
				.get(curriculumId, newId) as JoinedSourceRow | undefined;
			return { attachment: row ? rowToAttachment(row) : null, pruned };
		});
		if (outcome.pruned > 0) {
			withDb((db, dataDir) => {
				invalidateVectorScanCache(dataDir, "corpus_chunk");
				try {
					sweepOrphanBlobs(db, dataDir, { graceMs: 60_000 });
				} catch {
					/* Best-effort orphan blob sweep must never fail source relink. */
				}
			}, PATHS.data);
		}
		return outcome.attachment;
	},

	attachSource(curriculumId, corpusSourceId, contextMode = "summary"): CurriculumSourceAttachment | null {
		return withTransaction((db) => {
			const existsCurr = db.prepare(`SELECT 1 FROM curricula WHERE id = ?`).get(curriculumId);
			const existsSrc = db.prepare(`SELECT 1 FROM corpus_sources WHERE id = ?`).get(corpusSourceId);
			if (!existsCurr || !existsSrc) return null;
			const now = new Date().toISOString();
			db.prepare(
				`INSERT INTO curriculum_sources (curriculum_id, corpus_source_id, context_mode, added_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(curriculum_id, corpus_source_id) DO UPDATE SET context_mode = excluded.context_mode`,
			).run(curriculumId, corpusSourceId, contextMode, now);
			db.prepare(`UPDATE curricula SET updated_at = ? WHERE id = ?`).run(now, curriculumId);
			const row = db
				.prepare(
					`SELECT cs.curriculum_id, cs.corpus_source_id, cs.context_mode, cs.added_at,
					        (SELECT COUNT(*) FROM curriculum_sources cs2 WHERE cs2.corpus_source_id = cs.corpus_source_id) AS shared_curriculum_count,
					        s.id, s.title, s.format, s.storage_kind, s.blob_id, s.local_path,
					        s.source_url, s.canonical_url, s.file_size_bytes, s.file_mtime_ms,
					        s.content_fp, s.notes_source_id, s.outline_json, s.page_count,
					        s.extracted_markdown, s.source_meta_json, s.created_at, s.updated_at
					 FROM curriculum_sources cs
					 JOIN corpus_sources s ON s.id = cs.corpus_source_id
					 WHERE cs.curriculum_id = ? AND cs.corpus_source_id = ?`,
				)
				.get(curriculumId, corpusSourceId) as JoinedSourceRow | undefined;
			return row ? rowToAttachment(row) : null;
		});
	},

	updateSourceContextMode(curriculumId, corpusSourceId, contextMode): CurriculumSourceAttachment | null {
		return withTransaction((db) => {
			const res = db
				.prepare(
					`UPDATE curriculum_sources SET context_mode = ? WHERE curriculum_id = ? AND corpus_source_id = ?`,
				)
				.run(contextMode, curriculumId, corpusSourceId);
			if ((res.changes ?? 0) === 0) return null;
			db.prepare(`UPDATE curricula SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), curriculumId);
			const row = db
				.prepare(
					`SELECT cs.curriculum_id, cs.corpus_source_id, cs.context_mode, cs.added_at,
					        (SELECT COUNT(*) FROM curriculum_sources cs2 WHERE cs2.corpus_source_id = cs.corpus_source_id) AS shared_curriculum_count,
					        s.id, s.title, s.format, s.storage_kind, s.blob_id, s.local_path,
					        s.source_url, s.canonical_url, s.file_size_bytes, s.file_mtime_ms,
					        s.content_fp, s.notes_source_id, s.outline_json, s.page_count,
					        s.extracted_markdown, s.source_meta_json, s.created_at, s.updated_at
					 FROM curriculum_sources cs
					 JOIN corpus_sources s ON s.id = cs.corpus_source_id
					 WHERE cs.curriculum_id = ? AND cs.corpus_source_id = ?`,
				)
				.get(curriculumId, corpusSourceId) as JoinedSourceRow | undefined;
			return row ? rowToAttachment(row) : null;
		});
	},

	detachSource(curriculumId, corpusSourceId): { detached: boolean; deletedCorpusSource: boolean } {
		const outcome = withTransaction((db) => {
			const res = db
				.prepare(`DELETE FROM curriculum_sources WHERE curriculum_id = ? AND corpus_source_id = ?`)
				.run(curriculumId, corpusSourceId);
			const detached = Number(res.changes ?? 0) > 0;
			if (!detached) return { detached: false, deletedCorpusSource: false };
			db.prepare(`UPDATE curricula SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), curriculumId);
			const pruned = pruneUnreferencedCorpusSourcesTx(db);
			return { detached: true, deletedCorpusSource: pruned > 0 };
		});
		if (outcome.deletedCorpusSource) {
			withDb((db, dataDir) => {
				invalidateVectorScanCache(dataDir, "corpus_chunk");
				sweepOrphanBlobs(db, dataDir, { graceMs: 60_000 });
			}, PATHS.data);
		}
		return outcome;
	},
};
