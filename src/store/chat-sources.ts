/**
 * Standalone chat study-material attachments (`chat_sources` <-> `corpus_sources`).
 * Mandatory `R4` extraction out of `src/store/corpus-chunks.ts` to keep every store
 * module comfortably below the 1,000-LOC hygiene ceiling.
 */
import type { CorpusSource, CurriculumSourceAttachment } from "../core/contracts/curriculum.ts";
import { withDb, withTransaction as runSqliteTx } from "./sqlite/db.ts";
import { sweepOrphanBlobs } from "./sqlite/blobs.ts";
import {
	pruneUnreferencedCorpusSourcesTx,
	rowToAttachment,
	rowToCorpusSource,
	type CorpusSourceRow,
	type JoinedSourceRow,
} from "./curriculum-sources-helpers.ts";
import { invalidateVectorScanCache } from "./vectors.ts";

/** Link a `corpus_sources` row to a chat (used by uploaded chat document attachments). */
export function linkChatSource(chatId: string, corpusSourceId: string): boolean {
	return withDb((db) => {
		const chatExists = db.prepare(`SELECT 1 FROM chats WHERE id = ?`).get(chatId);
		const srcExists = db.prepare(`SELECT 1 FROM corpus_sources WHERE id = ?`).get(corpusSourceId);
		if (!chatExists || !srcExists) return false;
		db.prepare(
			`INSERT OR IGNORE INTO chat_sources (chat_id, corpus_source_id, added_at) VALUES (?, ?, ?)`,
		).run(chatId, corpusSourceId, new Date().toISOString());
		return true;
	});
}

/** List all `corpus_sources` attached directly to a chat via `chat_sources`. */
export function listChatSources(chatId: string): CorpusSource[] {
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT s.*
				 FROM chat_sources cs
				 JOIN corpus_sources s ON s.id = cs.corpus_source_id
				 WHERE cs.chat_id = ?
				 ORDER BY cs.added_at DESC`,
			)
			.all(chatId) as unknown as CorpusSourceRow[];
		return rows.map(rowToCorpusSource);
	});
}

/**
 * List standalone chat study materials as `CurriculumSourceAttachment[]` with
 * `LEFT JOIN corpus_source_dossiers`, vision-page counts, and desktop `pathMissing` checks.
 */
export function listChatSourceAttachments(chatId: string): CurriculumSourceAttachment[] {
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT '' AS curriculum_id, cs.corpus_source_id, 'summary' AS context_mode, cs.added_at,
				        (SELECT COUNT(*) FROM curriculum_sources cur WHERE cur.corpus_source_id = cs.corpus_source_id) AS shared_curriculum_count,
				        d.compile_status, d.windows_total, d.windows_done,
				        d.extracted_problem_count, d.compile_error,
				        (SELECT COUNT(*) FROM corpus_vision_pages vp WHERE vp.corpus_source_id = s.id) AS transcribed_page_count,
				        s.id, s.title, s.format, s.storage_kind, s.blob_id, s.local_path,
				        s.source_url, s.canonical_url, s.file_size_bytes, s.file_mtime_ms,
				        s.content_fp, s.notes_source_id, s.outline_json, s.page_count,
				        s.extracted_markdown, s.source_meta_json, s.created_at, s.updated_at
				 FROM chat_sources cs
				 JOIN corpus_sources s ON s.id = cs.corpus_source_id
				 LEFT JOIN corpus_source_dossiers d ON d.corpus_source_id = s.id
				 WHERE cs.chat_id = ?
				 ORDER BY cs.added_at DESC`,
			)
			.all(chatId) as unknown as JoinedSourceRow[];
		return rows.map(rowToAttachment);
	});
}

/**
 * Detach a study material from a standalone chat and prune any unreferenced
 * `corpus_sources` rows (plus their orphan blobs & cached vectors).
 */
export function detachChatSource(
	chatId: string,
	corpusSourceId: string,
): { detached: boolean; deletedCorpusSource: boolean } {
	let pruned = 0;
	const detached = withDb((db, dataDir) => {
		const didDetach = runSqliteTx(db, () => {
			const res = db
				.prepare(`DELETE FROM chat_sources WHERE chat_id = ? AND corpus_source_id = ?`)
				.run(chatId, corpusSourceId);
			if (Number(res.changes ?? 0) === 0) return false;
			pruned = pruneUnreferencedCorpusSourcesTx(db);
			return true;
		});
		if (pruned > 0) {
			invalidateVectorScanCache();
			sweepOrphanBlobs(db, dataDir);
		}
		return didDetach;
	});
	return { detached, deletedCorpusSource: pruned > 0 };
}
