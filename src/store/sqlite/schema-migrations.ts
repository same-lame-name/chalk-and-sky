/**
 * Incremental SQLite schema migrations (`v1 -> v2 -> ... -> v12`) extracted from
 * `src/store/sqlite/db.ts` so the connection lifecycle module stays concise.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { GraphNode, ProvenancePoint } from "../../core/contracts/graph.ts";
import type { PlanTree } from "../../core/contracts/plan.ts";
import { collectCleanConcludeCalls, collectLessonCheckOutcomes } from "../../core/curriculum-mastery.ts";
import { attributeLessonChecksToSkyNodes } from "../../core/sky-evidence-attribution.ts";
import {
	backfillChatPlanPositionsTx,
	decodeMessageRows,
	rebuildChatMessagesFtsTx,
	rebuildSideChatMessagesFtsTx,
} from "./chat-codec.ts";
import { rebuildGraphNodesFtsTx } from "./migrate.ts";
import { rebuildAllCurriculaFtsTx } from "../curricula-fts.ts";
import { runV13MigrationTx } from "./v13-backfill.ts";

function tableExists(db: DatabaseSync, tableName: string): boolean {
	const row = db
		.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`)
		.get(tableName) as { found?: number } | undefined;
	return row?.found === 1;
}

/**
 * Deadlock-free `v10 -> v11` Sky evidence backfill operating STRICTLY on the
 * caller's active `DatabaseSync` handle (never calls `withDb()`, `stores.*`, or
 * `src/server/*`). Reconstructs provenance-attributed `lesson_check`,
 * `practice_conclude`, and `skip_challenge` evidence across both Curriculum and
 * Standalone chats via `INSERT OR IGNORE`.
 */
function backfillAllSkyEvidenceTx(db: DatabaseSync, dataDir: string): number {
	if (!tableExists(db, "sky_node_evidence") || !tableExists(db, "chats") || !tableExists(db, "chat_messages")) {
		return 0;
	}

	// 1. Load alias table for canonical node resolution.
	const aliasMap = new Map<string, string>();
	if (tableExists(db, "graph_node_aliases")) {
		const aliasRows = db
			.prepare(`SELECT alias_id, canonical_id FROM graph_node_aliases`)
			.all() as Array<{ alias_id: string; canonical_id: string }>;
		for (const row of aliasRows) {
			if (row.alias_id && row.canonical_id) aliasMap.set(row.alias_id, row.canonical_id);
		}
	}
	const resolveCanonical = (rawId: string): string => {
		let cur = rawId.trim();
		if (!cur) return cur;
		const seen = new Set<string>([cur]);
		for (let hop = 0; hop < 8; hop++) {
			const next = aliasMap.get(cur);
			if (!next || seen.has(next)) break;
			cur = next;
			seen.add(cur);
		}
		return cur;
	};

	// 2. Load merged live graph nodes & index provenance by chatId.
	const mergedNodes = new Map<string, Pick<GraphNode, "id" | "provenance">>();
	if (tableExists(db, "graph_node_lines")) {
		const nodeRows = db
			.prepare(`SELECT id, provenance_json FROM graph_node_lines ORDER BY seq ASC`)
			.all() as Array<{ id: string; provenance_json: string }>;
		for (const row of nodeRows) {
			const cid = resolveCanonical(row.id);
			if (!cid) continue;
			let pts: ProvenancePoint[] = [];
			try {
				const parsed = JSON.parse(row.provenance_json) as unknown;
				if (Array.isArray(parsed)) {
					pts = parsed.filter(
						(p): p is ProvenancePoint =>
							Boolean(p) && typeof p === "object" && typeof (p as ProvenancePoint).chatId === "string",
					);
				}
			} catch {
				// Ignore malformed provenance JSON.
			}
			const existing = mergedNodes.get(cid);
			if (!existing) {
				mergedNodes.set(cid, {
					id: cid,
					provenance: pts.map((p) => ({ chatId: p.chatId, messageId: p.messageId ?? "" })),
				});
			} else {
				for (const pt of pts) {
					const msgId = pt.messageId ?? "";
					if (!existing.provenance.some((q) => q.chatId === pt.chatId && q.messageId === msgId)) {
						existing.provenance.push({ chatId: pt.chatId, messageId: msgId });
					}
				}
			}
		}
	}

	const liveGraphNodeIds = new Set<string>(mergedNodes.keys());
	const nodesByChatId = new Map<string, Array<Pick<GraphNode, "id" | "provenance">>>();
	for (const node of mergedNodes.values()) {
		const seenChats = new Set<string>();
		for (const pt of node.provenance) {
			if (!pt.chatId || seenChats.has(pt.chatId)) continue;
			seenChats.add(pt.chatId);
			const list = nodesByChatId.get(pt.chatId) ?? [];
			list.push(node);
			nodesByChatId.set(pt.chatId, list);
		}
	}

	// 3. Load curriculum unit links & unit Sky node IDs.
	const unitLinkByChatId = new Map<string, { curriculumId: string; unitId: string; role: string }>();
	if (tableExists(db, "curriculum_unit_sessions")) {
		const linkRows = db
			.prepare(`SELECT curriculum_id, unit_id, chat_id, role FROM curriculum_unit_sessions`)
			.all() as Array<{ curriculum_id: string; unit_id: string; chat_id: string; role: string }>;
		for (const r of linkRows) {
			unitLinkByChatId.set(r.chat_id, {
				curriculumId: r.curriculum_id,
				unitId: r.unit_id,
				role: r.role,
			});
		}
	}

	const unitSkyNodeIdsByUnitId = new Map<string, string[]>();
	if (tableExists(db, "curriculum_units")) {
		const unitRows = db
			.prepare(`SELECT id, sky_node_ids_json FROM curriculum_units WHERE sky_node_ids_json != '[]'`)
			.all() as Array<{ id: string; sky_node_ids_json: string }>;
		for (const r of unitRows) {
			try {
				const parsed = JSON.parse(r.sky_node_ids_json) as unknown;
				if (!Array.isArray(parsed)) continue;
				const ids = [
					...new Set(
						parsed
							.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
							.map((v) => resolveCanonical(v)),
					),
				];
				if (ids.length > 0) unitSkyNodeIdsByUnitId.set(r.id, ids);
			} catch {
				// Ignore malformed JSON.
			}
		}
	}

	// 4. Scan all teach & practice chats and backfill via INSERT OR IGNORE.
	const chatRows = db
		.prepare(`SELECT id, kind, updated_at, tree_json FROM chats WHERE kind IN ('teach', 'practice')`)
		.all() as Array<{ id: string; kind: string; updated_at: string; tree_json: string | null }>;

	const selectMsgs = db.prepare(
		`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`,
	);
	const insertEv = db.prepare(
		`INSERT OR IGNORE INTO sky_node_evidence (
			id, node_id, chat_id, tool_call_id, source_kind, attribution_kind,
			outcome, rung, miss_class, misconception,
			objective_id, curriculum_id, unit_id, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);

	let inserted = 0;
	for (const chat of chatRows) {
		try {
			const msgRows = selectMsgs.all(chat.id) as Array<{ body_json: string; has_heavy_details: number }>;
			if (msgRows.length === 0) continue;
			const messages = decodeMessageRows(db, dataDir, chat.id, msgRows, {
				rehydrateBlobs: false,
				rehydrateHeavyDetails: true,
			});
			const fallbackMs = Date.parse(chat.updated_at) || Date.now();
			const link = unitLinkByChatId.get(chat.id);
			const unitSkyIds = link ? (unitSkyNodeIdsByUnitId.get(link.unitId) ?? []) : [];

			if (chat.kind === "practice") {
				const concludes = collectCleanConcludeCalls(messages, fallbackMs).filter(
					(c) => !c.isSyntheticDismissal,
				);
				const sourceKind = link?.role === "skip_challenge" ? "skip_challenge" : "practice_conclude";
				for (const c of concludes) {
					const hasDirectTargets = c.targetNodeIds.length > 0;
					const nodeTargets = hasDirectTargets ? c.targetNodeIds : unitSkyIds;
					if (nodeTargets.length === 0) continue;
					const attributionKind = hasDirectTargets ? "direct" : "unit_fallback";
					const createdAt = new Date(c.atMs || fallbackMs).toISOString();
					const primaryObj = c.objectiveIds[0] ?? null;
					const seenTargets = new Set<string>();
					for (const rawNodeId of nodeTargets) {
						const cid = resolveCanonical(rawNodeId);
						if (!cid || seenTargets.has(cid)) continue;
						seenTargets.add(cid);
						const res = insertEv.run(
							`skev_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
							cid,
							chat.id,
							c.toolCallId,
							sourceKind,
							attributionKind,
							c.outcome,
							c.rung,
							c.missClass,
							c.misconception,
							primaryObj,
							link?.curriculumId ?? null,
							link?.unitId ?? null,
							createdAt,
						);
						inserted += Number(res.changes ?? 0);
					}
				}
			} else {
				let tree: PlanTree | undefined;
				if (chat.tree_json) {
					try {
						tree = JSON.parse(chat.tree_json) as PlanTree;
					} catch {
						tree = undefined;
					}
				}
				const checks = collectLessonCheckOutcomes(tree, messages, fallbackMs);
				if (checks.length === 0) continue;
				const attributed = attributeLessonChecksToSkyNodes({
					chatId: chat.id,
					messages,
					checks,
					chatGraphNodes: nodesByChatId.get(chat.id) ?? [],
					unitSkyNodeIds: unitSkyIds,
					resolveCanonicalId: resolveCanonical,
					liveGraphNodeIds,
				});
				for (const row of attributed) {
					const createdAt = new Date(row.atMs || fallbackMs).toISOString();
					const res = insertEv.run(
						`skev_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
						row.nodeId,
						chat.id,
						row.toolCallId,
						row.sourceKind,
						row.attributionKind,
						row.outcome,
						row.rung,
						row.missClass,
						row.misconception,
						row.objectiveId,
						link?.curriculumId ?? null,
						link?.unitId ?? null,
						createdAt,
					);
					inserted += Number(res.changes ?? 0);
				}
			}
		} catch {
			// Isolate malformed legacy chat rows so schema migration never aborts.
		}
	}
	return inserted;
}

/**
 * Run all pending schema migrations from `startVersion` up to `targetVersion`.
 * Caller holds `BEGIN IMMEDIATE` with `PRAGMA foreign_keys = OFF` so table
 * recreations (e.g. `v6 -> v7` `corpus_sources`) never trigger cascade deletes.
 */
export function applySchemaMigrationsTx(
	db: DatabaseSync,
	dataDir: string,
	startVersion: number,
	schemaSql: string,
	targetVersion: number,
): void {
	let recheck = startVersion;

	if (recheck === 0) {
		db.exec(schemaSql);
		db.prepare(
			`INSERT OR IGNORE INTO graph_meta (key, value_int, value_text) VALUES ('revision', 1, NULL)`,
		).run();
		db.exec(`PRAGMA user_version = ${targetVersion}`);
		return;
	}

	if (recheck === 1) {
		const jobCols = new Set(
			(db.prepare(`PRAGMA table_info(jobs)`).all() as Array<{ name: string }>).map((c) => c.name),
		);
		if (!jobCols.has("delivery_blocked_reason")) {
			db.exec(`ALTER TABLE jobs ADD COLUMN delivery_blocked_reason TEXT`);
		}
		if (!jobCols.has("delivery_blocked_provider")) {
			db.exec(`ALTER TABLE jobs ADD COLUMN delivery_blocked_provider TEXT`);
		}
		db.exec(
			`CREATE INDEX IF NOT EXISTS idx_jobs_blocked ON jobs(delivery_blocked_provider, updated_at ASC) WHERE delivery_status = 'blocked'`,
		);
		backfillChatPlanPositionsTx(db, dataDir);
		db.exec(`PRAGMA user_version = 2`);
		recheck = 2;
	}

	if (recheck === 2) {
		db.exec(`
			DROP TABLE IF EXISTS chat_messages_fts;
			CREATE VIRTUAL TABLE chat_messages_fts USING fts5(
				chat_id UNINDEXED,
				message_id UNINDEXED,
				plain_text,
				tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
			);

			DROP TABLE IF EXISTS graph_nodes_fts;
			CREATE VIRTUAL TABLE graph_nodes_fts USING fts5(
				node_id UNINDEXED,
				name,
				statement,
				aliases,
				context_neighbors,
				tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
			);

			CREATE VIRTUAL TABLE IF NOT EXISTS side_chat_messages_fts USING fts5(
				chat_id UNINDEXED,
				thread_id UNINDEXED,
				message_id UNINDEXED,
				plain_text,
				tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
			);

			CREATE TABLE IF NOT EXISTS vector_embeddings (
				entity_type TEXT NOT NULL,
				entity_id TEXT NOT NULL,
				chunk_index INTEGER NOT NULL DEFAULT 0,
				scope_id TEXT,
				model_id TEXT NOT NULL,
				dims INTEGER NOT NULL,
				content_sha256 TEXT NOT NULL,
				vec_blob BLOB NOT NULL,
				updated_at TEXT NOT NULL,
				PRIMARY KEY (entity_type, entity_id, chunk_index)
			);
			CREATE INDEX IF NOT EXISTS idx_vec_type_model ON vector_embeddings(entity_type, model_id, dims);
			CREATE INDEX IF NOT EXISTS idx_vec_scope ON vector_embeddings(entity_type, scope_id);

			CREATE TABLE IF NOT EXISTS vector_meta (
				key TEXT PRIMARY KEY,
				value_text TEXT NOT NULL
			);

			CREATE TABLE IF NOT EXISTS graph_node_aliases (
				alias_id TEXT PRIMARY KEY,
				canonical_id TEXT NOT NULL,
				merged_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_graph_node_aliases_canonical ON graph_node_aliases(canonical_id);
		`);
		if (tableExists(db, "notes_sources")) {
			db.exec(
				`CREATE INDEX IF NOT EXISTS idx_notes_sources_fp ON notes_sources(content_fp) WHERE content_fp IS NOT NULL`,
			);
		}
		if (tableExists(db, "graph_node_lines") && tableExists(db, "graph_chain_lines")) {
			rebuildGraphNodesFtsTx(db);
		}
		if (tableExists(db, "side_chat_messages")) {
			rebuildSideChatMessagesFtsTx(db);
		}
		db.exec(`PRAGMA user_version = 3`);
		recheck = 3;
	}

	if (recheck === 3) {
		if (tableExists(db, "chat_messages") && tableExists(db, "chat_messages_fts")) {
			rebuildChatMessagesFtsTx(db);
		}
		db.exec(`PRAGMA user_version = 4`);
		recheck = 4;
	}

	if (recheck === 4) {
		const chatCols = new Set(
			(db.prepare(`PRAGMA table_info(chats)`).all() as Array<{ name: string }>).map((c) => c.name),
		);
		if (!chatCols.has("curriculum_id")) {
			db.exec(`ALTER TABLE chats ADD COLUMN curriculum_id TEXT`);
		}
		if (!chatCols.has("curriculum_unit_id")) {
			db.exec(`ALTER TABLE chats ADD COLUMN curriculum_unit_id TEXT`);
		}
		db.exec(`
			CREATE INDEX IF NOT EXISTS idx_chats_curriculum ON chats(curriculum_id) WHERE curriculum_id IS NOT NULL;

			CREATE TABLE IF NOT EXISTS curricula (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				goal TEXT NOT NULL DEFAULT '',
				status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed', 'archived')),
				architect_chat_id TEXT NOT NULL UNIQUE REFERENCES chats(id) ON DELETE RESTRICT,
				current_revision INTEGER NOT NULL DEFAULT 0,
				milestones_json TEXT NOT NULL DEFAULT '[]',
				pending_patch_json TEXT,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_curricula_status_updated ON curricula(status, updated_at DESC);

			CREATE TABLE IF NOT EXISTS curriculum_units (
				id TEXT PRIMARY KEY,
				curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
				slug TEXT NOT NULL,
				title TEXT NOT NULL,
				summary TEXT NOT NULL DEFAULT '',
				milestone_id TEXT,
				order_index INTEGER NOT NULL DEFAULT 0,
				prereq_ids_json TEXT NOT NULL DEFAULT '[]',
				objectives_json TEXT NOT NULL DEFAULT '[]',
				status TEXT NOT NULL DEFAULT 'not_started' CHECK (
					status IN ('not_started', 'partial', 'in_progress', 'explored', 'solid', 'skipped_verified', 'bypassed')
				),
				sky_node_ids_json TEXT NOT NULL DEFAULT '[]',
				revisit_due_at TEXT,
				revisit_stage INTEGER NOT NULL DEFAULT 0,
				revisit_flagged_reason TEXT,
				learner_notes TEXT NOT NULL DEFAULT '',
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				UNIQUE(curriculum_id, slug)
			);
			CREATE INDEX IF NOT EXISTS idx_curriculum_units_curr ON curriculum_units(curriculum_id, order_index ASC);

			CREATE TABLE IF NOT EXISTS curriculum_unit_sessions (
				curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
				unit_id TEXT NOT NULL REFERENCES curriculum_units(id) ON DELETE CASCADE,
				chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
				role TEXT NOT NULL CHECK (role IN ('lesson', 'practice', 'skip_challenge')),
				problem_id TEXT,
				created_at TEXT NOT NULL,
				PRIMARY KEY (unit_id, chat_id)
			);
			CREATE INDEX IF NOT EXISTS idx_curr_unit_sessions_chat ON curriculum_unit_sessions(chat_id);
			CREATE INDEX IF NOT EXISTS idx_curr_unit_sessions_curr ON curriculum_unit_sessions(curriculum_id, created_at DESC);

			CREATE TABLE IF NOT EXISTS curriculum_revisions (
				id TEXT PRIMARY KEY,
				curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
				revision INTEGER NOT NULL,
				summary TEXT NOT NULL,
				snapshot_json TEXT NOT NULL,
				created_at TEXT NOT NULL,
				UNIQUE(curriculum_id, revision)
			);
			CREATE INDEX IF NOT EXISTS idx_curr_revisions_curr ON curriculum_revisions(curriculum_id, revision DESC);

			CREATE TABLE IF NOT EXISTS corpus_sources (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				format TEXT NOT NULL CHECK (format IN ('pdf', 'docx', 'epub', 'markdown', 'html', 'text', 'url')),
				storage_kind TEXT NOT NULL CHECK (storage_kind IN ('blob', 'local_path', 'url')),
				blob_id TEXT,
				local_path TEXT,
				source_url TEXT,
				canonical_url TEXT,
				file_size_bytes INTEGER NOT NULL DEFAULT 0,
				file_mtime_ms INTEGER,
				content_fp TEXT,
				notes_source_id TEXT,
				outline_json TEXT NOT NULL DEFAULT '[]',
				page_count INTEGER,
				extracted_markdown TEXT,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_corpus_sources_fp ON corpus_sources(content_fp) WHERE content_fp IS NOT NULL;
			CREATE INDEX IF NOT EXISTS idx_corpus_sources_blob ON corpus_sources(blob_id) WHERE blob_id IS NOT NULL;

			CREATE TABLE IF NOT EXISTS curriculum_sources (
				curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				context_mode TEXT NOT NULL DEFAULT 'summary' CHECK (context_mode IN ('off', 'summary', 'full')),
				added_at TEXT NOT NULL,
				PRIMARY KEY (curriculum_id, corpus_source_id)
			);
			CREATE INDEX IF NOT EXISTS idx_curr_sources_corpus ON curriculum_sources(corpus_source_id);
		`);
		db.exec(`PRAGMA user_version = 5`);
		recheck = 5;
	}

	if (recheck === 5) {
		const unitCols = new Set(
			(db.prepare(`PRAGMA table_info(curriculum_units)`).all() as Array<{ name: string }>).map((c) => c.name),
		);
		if (!unitCols.has("source_anchors_json")) {
			db.exec(`ALTER TABLE curriculum_units ADD COLUMN source_anchors_json TEXT NOT NULL DEFAULT '[]'`);
		}
		if (!unitCols.has("diagnostic_state_json")) {
			db.exec(`ALTER TABLE curriculum_units ADD COLUMN diagnostic_state_json TEXT NOT NULL DEFAULT '{}'`);
		}
		db.exec(`
			CREATE TABLE IF NOT EXISTS corpus_chunks (
				id TEXT PRIMARY KEY,
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				chunk_index INTEGER NOT NULL,
				section_path_json TEXT NOT NULL DEFAULT '[]',
				page_start INTEGER,
				page_end INTEGER,
				line_start INTEGER NOT NULL DEFAULT 1,
				line_end INTEGER NOT NULL DEFAULT 1,
				text TEXT NOT NULL,
				contextual_text TEXT NOT NULL,
				token_estimate INTEGER NOT NULL DEFAULT 0,
				content_sha256 TEXT NOT NULL DEFAULT '',
				UNIQUE(corpus_source_id, chunk_index)
			);
			CREATE INDEX IF NOT EXISTS idx_corpus_chunks_source ON corpus_chunks(corpus_source_id, chunk_index ASC);
			CREATE INDEX IF NOT EXISTS idx_corpus_chunks_pages ON corpus_chunks(corpus_source_id, page_start, page_end);

			CREATE VIRTUAL TABLE IF NOT EXISTS corpus_chunks_fts USING fts5(
				chunk_id UNINDEXED,
				corpus_source_id UNINDEXED,
				title,
				section_path,
				body,
				tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
			);

			CREATE TABLE IF NOT EXISTS chat_sources (
				chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				added_at TEXT NOT NULL,
				PRIMARY KEY (chat_id, corpus_source_id)
			);
			CREATE INDEX IF NOT EXISTS idx_chat_sources_corpus ON chat_sources(corpus_source_id);

			CREATE TABLE IF NOT EXISTS sky_node_evidence (
				id TEXT PRIMARY KEY,
				node_id TEXT NOT NULL,
				chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
				tool_call_id TEXT,
				source_kind TEXT NOT NULL CHECK (source_kind IN ('practice_conclude', 'lesson_check', 'skip_challenge', 'manual')),
				outcome TEXT NOT NULL,
				rung TEXT,
				miss_class TEXT,
				misconception TEXT,
				objective_id TEXT,
				curriculum_id TEXT,
				unit_id TEXT,
				created_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_sky_evidence_node ON sky_node_evidence(node_id, created_at DESC);
			CREATE INDEX IF NOT EXISTS idx_sky_evidence_chat ON sky_node_evidence(chat_id);
		`);
		db.exec(`PRAGMA user_version = 6`);
		recheck = 6;
	}

	if (recheck === 6) {
		if (tableExists(db, "corpus_sources")) {
			const srcCols = new Set(
				(db.prepare(`PRAGMA table_info(corpus_sources)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			const metaExpr = srcCols.has("source_meta_json") ? "source_meta_json" : "'{}'";
			db.exec(`
				CREATE TABLE corpus_sources_v7 (
					id TEXT PRIMARY KEY,
					title TEXT NOT NULL,
					format TEXT NOT NULL CHECK (format IN ('pdf', 'docx', 'epub', 'markdown', 'html', 'text', 'url', 'folder')),
					storage_kind TEXT NOT NULL CHECK (storage_kind IN ('blob', 'local_path', 'local_folder', 'url')),
					blob_id TEXT,
					local_path TEXT,
					source_url TEXT,
					canonical_url TEXT,
					file_size_bytes INTEGER NOT NULL DEFAULT 0,
					file_mtime_ms INTEGER,
					content_fp TEXT,
					notes_source_id TEXT,
					outline_json TEXT NOT NULL DEFAULT '[]',
					page_count INTEGER,
					extracted_markdown TEXT,
					source_meta_json TEXT NOT NULL DEFAULT '{}',
					created_at TEXT NOT NULL,
					updated_at TEXT NOT NULL
				);
				INSERT INTO corpus_sources_v7 (
					id, title, format, storage_kind, blob_id, local_path, source_url,
					canonical_url, file_size_bytes, file_mtime_ms, content_fp, notes_source_id,
					outline_json, page_count, extracted_markdown, source_meta_json, created_at, updated_at
				)
				SELECT
					id, title, format, storage_kind, blob_id, local_path, source_url,
					canonical_url, file_size_bytes, file_mtime_ms, content_fp, notes_source_id,
					outline_json, page_count, extracted_markdown, ${metaExpr}, created_at, updated_at
				FROM corpus_sources;
				DROP TABLE corpus_sources;
				ALTER TABLE corpus_sources_v7 RENAME TO corpus_sources;
				CREATE INDEX IF NOT EXISTS idx_corpus_sources_fp ON corpus_sources(content_fp) WHERE content_fp IS NOT NULL;
				CREATE INDEX IF NOT EXISTS idx_corpus_sources_blob ON corpus_sources(blob_id) WHERE blob_id IS NOT NULL;
			`);
		}
		db.exec(`PRAGMA user_version = 7`);
		recheck = 7;
	}

	if (recheck === 7) {
		db.exec(`
			CREATE VIRTUAL TABLE IF NOT EXISTS curricula_fts USING fts5(
				doc_id UNINDEXED,
				kind UNINDEXED,
				curriculum_id UNINDEXED,
				title,
				body,
				tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
			);
		`);
		rebuildAllCurriculaFtsTx(db);
		db.exec(`PRAGMA user_version = 8`);
		recheck = 8;
	}

	if (recheck === 8) {
		// 1. Heal pre-existing production orphans before enforcing jobs.chat_id FK cascade.
		if (tableExists(db, "jobs")) {
			db.exec(`DELETE FROM jobs WHERE chat_id NOT IN (SELECT id FROM chats)`);
		}
		if (tableExists(db, "chat_messages_fts")) {
			db.exec(`DELETE FROM chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)`);
		}
		if (tableExists(db, "side_chat_messages_fts")) {
			db.exec(`DELETE FROM side_chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)`);
		}
		if (tableExists(db, "source_placements")) {
			const hasNotes = tableExists(db, "notes_sources");
			db.exec(
				hasNotes
					? `DELETE FROM source_placements
					   WHERE source_id NOT IN (SELECT id FROM chats)
					     AND source_id NOT IN (SELECT id FROM notes_sources)`
					: `DELETE FROM source_placements
					   WHERE source_id NOT IN (SELECT id FROM chats)`,
			);
		}

		// 2. Rebuild `jobs` with `chat_id REFERENCES chats(id) ON DELETE CASCADE`.
		if (tableExists(db, "jobs")) {
			db.exec(`
				CREATE TABLE jobs_v9 (
					id TEXT PRIMARY KEY,
					kind TEXT NOT NULL,
					chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
					tool_call_id TEXT NOT NULL,
					status TEXT NOT NULL,
					activity TEXT NOT NULL,
					created_at TEXT NOT NULL,
					updated_at TEXT NOT NULL,
					delivery_kind TEXT,
					delivery_status TEXT,
					delivery_blocked_reason TEXT,
					delivery_blocked_provider TEXT,
					input_json TEXT,
					result_json TEXT,
					error TEXT,
					usage_json TEXT,
					plugin_json TEXT
				);
				INSERT INTO jobs_v9 (
					id, kind, chat_id, tool_call_id, status, activity, created_at, updated_at,
					delivery_kind, delivery_status, delivery_blocked_reason, delivery_blocked_provider,
					input_json, result_json, error, usage_json, plugin_json
				)
				SELECT
					id, kind, chat_id, tool_call_id, status, activity, created_at, updated_at,
					delivery_kind, delivery_status, delivery_blocked_reason, delivery_blocked_provider,
					input_json, result_json, error, usage_json, plugin_json
				FROM jobs;
				DROP TABLE jobs;
				ALTER TABLE jobs_v9 RENAME TO jobs;
				CREATE INDEX IF NOT EXISTS idx_jobs_active ON jobs(updated_at ASC) WHERE status = 'running' OR delivery_status = 'pending';
				CREATE INDEX IF NOT EXISTS idx_jobs_blocked ON jobs(delivery_blocked_provider, updated_at ASC) WHERE delivery_status = 'blocked';
				CREATE INDEX IF NOT EXISTS idx_jobs_chat ON jobs(chat_id, updated_at DESC);
				CREATE INDEX IF NOT EXISTS idx_jobs_tool_call ON jobs(chat_id, tool_call_id);
			`);
			const fkViolations = db.prepare(`PRAGMA foreign_key_check(jobs)`).all();
			if (fkViolations.length > 0) {
				throw new Error(`Migration v8->v9 failed jobs foreign_key_check (${fkViolations.length} violation(s)).`);
			}
		}

		db.exec(`PRAGMA user_version = 9`);
		recheck = 9;
	}

	if (recheck === 9) {
		if (tableExists(db, "curriculum_units")) {
			const unitCols = new Set(
				(db.prepare(`PRAGMA table_info(curriculum_units)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			if (!unitCols.has("pedagogical_spine_json")) {
				db.exec(`ALTER TABLE curriculum_units ADD COLUMN pedagogical_spine_json TEXT NOT NULL DEFAULT '{}'`);
			}
		}

		if (tableExists(db, "corpus_sources")) {
			db.exec(
				`CREATE INDEX IF NOT EXISTS idx_corpus_sources_notes ON corpus_sources(notes_source_id) WHERE notes_source_id IS NOT NULL`,
			);
		}

		db.exec(`
			CREATE TABLE IF NOT EXISTS corpus_sections (
				id TEXT PRIMARY KEY,
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				section_id TEXT NOT NULL,
				parent_section_id TEXT,
				order_index INTEGER NOT NULL,
				depth INTEGER NOT NULL DEFAULT 1,
				title TEXT NOT NULL,
				section_kind TEXT NOT NULL DEFAULT 'section' CHECK (
					section_kind IN ('chapter', 'section', 'file', 'problem-file', 'problem-set', 'frontmatter')
				),
				file_path TEXT,
				page_start INTEGER,
				page_end INTEGER,
				chunk_start INTEGER NOT NULL DEFAULT 0,
				chunk_end INTEGER NOT NULL DEFAULT 0,
				token_estimate INTEGER NOT NULL DEFAULT 0,
				detected_problem_count INTEGER NOT NULL DEFAULT 0,
				summary TEXT,
				notes_json TEXT NOT NULL DEFAULT '{}',
				UNIQUE(corpus_source_id, section_id)
			);
			CREATE INDEX IF NOT EXISTS idx_corpus_sections_source ON corpus_sections(corpus_source_id, order_index ASC);

			CREATE TABLE IF NOT EXISTS corpus_source_dossiers (
				corpus_source_id TEXT PRIMARY KEY REFERENCES corpus_sources(id) ON DELETE CASCADE,
				content_fp TEXT NOT NULL,
				compiler_version INTEGER NOT NULL DEFAULT 1,
				compile_status TEXT NOT NULL DEFAULT 'pending' CHECK (
					compile_status IN ('not_needed', 'pending', 'running', 'ready', 'partial', 'failed')
				),
				compile_error TEXT,
				model_id TEXT,
				pedagogical_voice TEXT NOT NULL DEFAULT '',
				overall_arc TEXT NOT NULL DEFAULT '',
				notation_conventions TEXT NOT NULL DEFAULT '',
				windows_total INTEGER NOT NULL DEFAULT 0,
				windows_done INTEGER NOT NULL DEFAULT 0,
				extracted_problem_count INTEGER NOT NULL DEFAULT 0,
				usage_json TEXT,
				compiled_at TEXT,
				updated_at TEXT NOT NULL
			);

			CREATE TABLE IF NOT EXISTS corpus_extracted_problems (
				id TEXT PRIMARY KEY,
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				section_id TEXT,
				order_index INTEGER NOT NULL DEFAULT 0,
				kind TEXT NOT NULL DEFAULT 'problem' CHECK (
					kind IN ('problem', 'worked-example', 'mcq', 'exercise', 'puzzle')
				),
				label TEXT NOT NULL DEFAULT '',
				title TEXT NOT NULL,
				gist TEXT NOT NULL,
				full_statement TEXT,
				has_worked_solution INTEGER NOT NULL DEFAULT 0,
				difficulty_hint TEXT CHECK (difficulty_hint IS NULL OR difficulty_hint IN ('warm', 'core', 'stretch')),
				file_path TEXT,
				page_start INTEGER,
				page_end INTEGER,
				chunk_start INTEGER,
				chunk_end INTEGER,
				created_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_corpus_ext_probs_source ON corpus_extracted_problems(corpus_source_id, order_index ASC);
			CREATE INDEX IF NOT EXISTS idx_corpus_ext_probs_section ON corpus_extracted_problems(corpus_source_id, section_id);

			CREATE TABLE IF NOT EXISTS corpus_vision_pages (
				corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
				file_path TEXT NOT NULL DEFAULT '',
				page_number INTEGER NOT NULL,
				page_render_sha256 TEXT NOT NULL,
				vision_model_id TEXT NOT NULL,
				markdown_text TEXT NOT NULL,
				has_diagrams INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				PRIMARY KEY (corpus_source_id, file_path, page_number)
			);
			CREATE INDEX IF NOT EXISTS idx_corpus_vision_source ON corpus_vision_pages(corpus_source_id, file_path, page_number ASC);

			CREATE TABLE IF NOT EXISTS curriculum_problems (
				id TEXT PRIMARY KEY,
				curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
				unit_id TEXT NOT NULL REFERENCES curriculum_units(id) ON DELETE CASCADE,
				origin TEXT NOT NULL DEFAULT 'banked' CHECK (origin IN ('banked', 'generated-drill')),
				kind TEXT NOT NULL DEFAULT 'problem' CHECK (
					kind IN ('problem', 'worked-example', 'mcq', 'exercise', 'puzzle')
				),
				label TEXT NOT NULL DEFAULT '',
				title TEXT NOT NULL DEFAULT '',
				statement TEXT NOT NULL,
				mode TEXT NOT NULL DEFAULT 'recall' CHECK (mode IN ('recall', 'discrimination', 'composition')),
				difficulty TEXT CHECK (difficulty IS NULL OR difficulty IN ('warm', 'core', 'stretch')),
				usage_hint TEXT NOT NULL DEFAULT 'either' CHECK (usage_hint IN ('lesson', 'practice', 'either')),
				model_solution TEXT NOT NULL DEFAULT '',
				source_id TEXT REFERENCES corpus_sources(id) ON DELETE SET NULL,
				corpus_problem_id TEXT REFERENCES corpus_extracted_problems(id) ON DELETE SET NULL,
				source_anchor_json TEXT,
				objective_ids_json TEXT NOT NULL DEFAULT '[]',
				order_index INTEGER NOT NULL DEFAULT 0,
				used_in_lesson INTEGER NOT NULL DEFAULT 0,
				attempts_count INTEGER NOT NULL DEFAULT 0,
				solved_clean_count INTEGER NOT NULL DEFAULT 0,
				last_outcome TEXT,
				last_rung TEXT,
				last_miss_class TEXT,
				last_attempted_at TEXT,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_curr_problems_unit ON curriculum_problems(unit_id, origin, order_index ASC);
			CREATE INDEX IF NOT EXISTS idx_curr_problems_curr ON curriculum_problems(curriculum_id);
		`);

		db.exec(`PRAGMA user_version = 10`);
		recheck = 10;
	}

	if (recheck === 10) {
		// 1. Add attribution_kind on sky_node_evidence (guarded) and enforce DB-level dedupe uniqueness.
		if (tableExists(db, "sky_node_evidence")) {
			const evCols = new Set(
				(db.prepare(`PRAGMA table_info(sky_node_evidence)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			if (!evCols.has("attribution_kind")) {
				db.exec(
					`ALTER TABLE sky_node_evidence ADD COLUMN attribution_kind TEXT NOT NULL DEFAULT 'direct' CHECK (attribution_kind IN ('direct', 'segment', 'unit_fallback'))`,
				);
			}
			db.exec(`
				DELETE FROM sky_node_evidence
				 WHERE rowid NOT IN (
					SELECT MIN(rowid)
					  FROM sky_node_evidence
					 GROUP BY node_id, chat_id, COALESCE(tool_call_id, ''), source_kind
				 );
				CREATE UNIQUE INDEX IF NOT EXISTS idx_sky_evidence_dedupe
				  ON sky_node_evidence(node_id, chat_id, COALESCE(tool_call_id, ''), source_kind);
				CREATE INDEX IF NOT EXISTS idx_sky_evidence_unit
				  ON sky_node_evidence(unit_id) WHERE unit_id IS NOT NULL;
			`);
		}

		// 2. Honest extraction failure persistence on chat_extraction_usage (P-25, guarded).
		if (tableExists(db, "chat_extraction_usage")) {
			const extCols = new Set(
				(db.prepare(`PRAGMA table_info(chat_extraction_usage)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			if (!extCols.has("outcome")) {
				db.exec(`ALTER TABLE chat_extraction_usage ADD COLUMN outcome TEXT`);
			}
			if (!extCols.has("error")) {
				db.exec(`ALTER TABLE chat_extraction_usage ADD COLUMN error TEXT`);
			}
		}

		// 3. One-time deterministic historical Sky evidence backfill strictly on this db handle.
		backfillAllSkyEvidenceTx(db, dataDir);

		db.exec(`PRAGMA user_version = 11`);
		recheck = 11;
	}

	if (recheck === 11) {
		// 1. Persistent cross-respawn budgets on `jobs` (WS-6 P-29, guarded).
		if (tableExists(db, "jobs")) {
			const jobCols = new Set(
				(db.prepare(`PRAGMA table_info(jobs)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			if (!jobCols.has("attempt_count")) {
				db.exec(`ALTER TABLE jobs ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 1`);
			}
			if (!jobCols.has("max_attempts")) {
				db.exec(`ALTER TABLE jobs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 2`);
			}
			if (!jobCols.has("step_budget")) {
				db.exec(`ALTER TABLE jobs ADD COLUMN step_budget INTEGER`);
			}
			if (!jobCols.has("token_budget")) {
				db.exec(`ALTER TABLE jobs ADD COLUMN token_budget INTEGER`);
			}
		}

		// 2. Frozen Turn-0 lesson context + append-only delta watermark on `side_chat_threads` (WS-6 P-28, guarded).
		if (tableExists(db, "side_chat_threads")) {
			const sideCols = new Set(
				(db.prepare(`PRAGMA table_info(side_chat_threads)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			if (!sideCols.has("lesson_context_json")) {
				db.exec(`ALTER TABLE side_chat_threads ADD COLUMN lesson_context_json TEXT`);
			}
		}

		db.exec(`PRAGMA user_version = 12`);
		recheck = 12;
	}

	if (recheck === 12) {
		runV13MigrationTx(db, dataDir);
		db.exec(`PRAGMA user_version = 13`);
	}
}
