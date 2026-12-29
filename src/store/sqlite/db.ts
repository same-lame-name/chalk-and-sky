/**
 * SQLite WAL database lifecycle for Brain Workbench (`<LH_DATA_DIR>/workbench.db`).
 *
 * Uses Node.js's built-in `node:sqlite` (`DatabaseSync`) — natively available
 * in both Node 24+ and Electron 44 (`ELECTRON_RUN_AS_NODE=1`) with zero native
 * addon compilation.
 *
 * Connection policy:
 *  - Dev / prod / Electron / tests: maintains one persistent WAL connection per
 *    resolved `dataDir` on `globalThis` so route bundles and tests share a hot
 *    16 MB page cache (`< 0.5 ms` queries, fast Windows test execution).
 *  - Handles are released cleanly via `closeWorkbenchDb(dir)`,
 *    `closeWorkbenchDbsUnder(targetPath)`, `closeAllWorkbenchDbs()`, and process
 *    `exit` / `beforeExit` hooks so Windows temp-dir cleanup never hits `EPERM`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PATHS } from "../../../config.ts";
import { migrateLegacyDataIfNeeded } from "./migrate.ts";
import { applySchemaMigrationsTx } from "./schema-migrations.ts";

export const CURRENT_DB_SCHEMA_VERSION = 13;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS chats (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	kind TEXT NOT NULL DEFAULT 'teach',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	message_count INTEGER NOT NULL DEFAULT 0,
	phase TEXT NOT NULL DEFAULT 'probe',
	pending_question INTEGER NOT NULL DEFAULT 0,
	pending_problem INTEGER NOT NULL DEFAULT 0,
	plan_step_index INTEGER,
	plan_step_total INTEGER,
	plan_current_title TEXT,
	plan_complete INTEGER NOT NULL DEFAULT 0,
	practice_concluded_count INTEGER NOT NULL DEFAULT 0,
	practice_clean_count INTEGER NOT NULL DEFAULT 0,
	practice_ended INTEGER NOT NULL DEFAULT 0,
	settings_json TEXT,
	tree_json TEXT,
	curriculum_id TEXT,
	curriculum_unit_id TEXT,
	version INTEGER NOT NULL DEFAULT 2
);
CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chats_curriculum ON chats(curriculum_id) WHERE curriculum_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_messages (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	seq INTEGER NOT NULL,
	id TEXT NOT NULL,
	role TEXT NOT NULL,
	custom_type TEXT,
	created_ms INTEGER NOT NULL DEFAULT 0,
	has_heavy_details INTEGER NOT NULL DEFAULT 0,
	body_json TEXT NOT NULL,
	plain_text TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (chat_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_tail ON chat_messages(chat_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_id ON chat_messages(chat_id, id);

CREATE TABLE IF NOT EXISTS chat_tool_details (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	tool_call_id TEXT NOT NULL,
	message_id TEXT NOT NULL,
	byte_size INTEGER NOT NULL,
	details_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, tool_call_id)
);

CREATE TABLE IF NOT EXISTS chat_image_snapshots (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	snapshot_id TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	width INTEGER NOT NULL,
	height INTEGER NOT NULL,
	PRIMARY KEY (chat_id, snapshot_id)
);

CREATE TABLE IF NOT EXISTS chat_turns_usage (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	turn_id TEXT NOT NULL,
	seq INTEGER NOT NULL,
	message_id TEXT NOT NULL,
	at TEXT NOT NULL,
	model TEXT NOT NULL,
	steps_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, turn_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_turns_order ON chat_turns_usage(chat_id, seq ASC);

CREATE TABLE IF NOT EXISTS chat_extraction_usage (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	started_at INTEGER NOT NULL,
	seq INTEGER NOT NULL,
	at TEXT NOT NULL,
	duration_ms INTEGER NOT NULL,
	outcome TEXT,
	error TEXT,
	stats_json TEXT,
	stages_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, started_at)
);
CREATE INDEX IF NOT EXISTS idx_chat_extractions_order ON chat_extraction_usage(chat_id, seq ASC);

CREATE TABLE IF NOT EXISTS side_chat_threads (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	id TEXT NOT NULL,
	seq INTEGER NOT NULL,
	open INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	anchor_json TEXT NOT NULL,
	context_snapshot_json TEXT,
	lesson_context_json TEXT,
	PRIMARY KEY (chat_id, id)
);
CREATE INDEX IF NOT EXISTS idx_side_threads_order ON side_chat_threads(chat_id, seq ASC);

CREATE TABLE IF NOT EXISTS side_chat_messages (
	chat_id TEXT NOT NULL,
	thread_id TEXT NOT NULL,
	seq INTEGER NOT NULL,
	id TEXT NOT NULL,
	role TEXT NOT NULL,
	at TEXT NOT NULL,
	body_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, thread_id, seq),
	FOREIGN KEY (chat_id, thread_id) REFERENCES side_chat_threads(chat_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS jobs (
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
	plugin_json TEXT,
	attempt_count INTEGER NOT NULL DEFAULT 1,
	max_attempts INTEGER NOT NULL DEFAULT 2,
	step_budget INTEGER,
	token_budget INTEGER
);
CREATE INDEX IF NOT EXISTS idx_jobs_active ON jobs(updated_at ASC) WHERE status = 'running' OR delivery_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_jobs_blocked ON jobs(delivery_blocked_provider, updated_at ASC) WHERE delivery_status = 'blocked';
CREATE INDEX IF NOT EXISTS idx_jobs_chat ON jobs(chat_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_tool_call ON jobs(chat_id, tool_call_id);

CREATE TABLE IF NOT EXISTS graph_meta (
	key TEXT PRIMARY KEY,
	value_int INTEGER NOT NULL DEFAULT 0,
	value_text TEXT
);

CREATE TABLE IF NOT EXISTS graph_node_lines (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	statement TEXT NOT NULL,
	aliases_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	provenance_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_graph_node_lines_id ON graph_node_lines(id, seq ASC);

CREATE TABLE IF NOT EXISTS graph_chain_lines (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	id TEXT NOT NULL,
	premises_json TEXT NOT NULL,
	conclusion_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	provenance_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_graph_chain_lines_id ON graph_chain_lines(id, seq ASC);

CREATE TABLE IF NOT EXISTS graph_checkpoints (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	chat_id TEXT NOT NULL,
	folded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_coverage (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	chat_id TEXT NOT NULL,
	fp TEXT NOT NULL,
	tokens INTEGER NOT NULL,
	folded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coverage_chat ON graph_coverage(chat_id);

CREATE TABLE IF NOT EXISTS notes_sources (
	id TEXT PRIMARY KEY,
	file_path TEXT NOT NULL,
	imported_at TEXT NOT NULL,
	content_fp TEXT,
	extractions_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_notes_sources_fp ON notes_sources(content_fp) WHERE content_fp IS NOT NULL;

CREATE TABLE IF NOT EXISTS graph_positions (
	node_id TEXT PRIMARY KEY,
	x REAL NOT NULL,
	y REAL NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_folders (
	id TEXT PRIMARY KEY,
	seq INTEGER NOT NULL,
	name TEXT NOT NULL,
	parent_id TEXT,
	created_at TEXT NOT NULL,
	import_path TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_folders_order ON source_folders(seq ASC);

CREATE TABLE IF NOT EXISTS source_placements (
	source_id TEXT PRIMARY KEY,
	folder_id TEXT,
	name TEXT
);

CREATE TABLE IF NOT EXISTS blobs (
	sha256 TEXT PRIMARY KEY,
	mime_type TEXT NOT NULL,
	width INTEGER,
	height INTEGER,
	byte_size INTEGER NOT NULL,
	ext TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS chat_messages_fts USING fts5(
	chat_id UNINDEXED,
	message_id UNINDEXED,
	plain_text,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

CREATE VIRTUAL TABLE IF NOT EXISTS graph_nodes_fts USING fts5(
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
	reset_at_ms INTEGER,
	skip_valid_after_ms INTEGER,
	manual_status_floor TEXT CHECK (manual_status_floor IS NULL OR manual_status_floor IN ('explored')),
	source_anchors_json TEXT NOT NULL DEFAULT '[]',
	diagnostic_state_json TEXT NOT NULL DEFAULT '{}',
	pedagogical_spine_json TEXT NOT NULL DEFAULT '{}',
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
CREATE INDEX IF NOT EXISTS idx_corpus_sources_fp ON corpus_sources(content_fp) WHERE content_fp IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_corpus_sources_blob ON corpus_sources(blob_id) WHERE blob_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_corpus_sources_notes ON corpus_sources(notes_source_id) WHERE notes_source_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS curriculum_sources (
	curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
	corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
	context_mode TEXT NOT NULL DEFAULT 'summary' CHECK (context_mode IN ('off', 'summary', 'full')),
	added_at TEXT NOT NULL,
	PRIMARY KEY (curriculum_id, corpus_source_id)
);
CREATE INDEX IF NOT EXISTS idx_curr_sources_corpus ON curriculum_sources(corpus_source_id);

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
	attribution_kind TEXT NOT NULL DEFAULT 'direct' CHECK (attribution_kind IN ('direct', 'segment', 'unit_fallback')),
	outcome TEXT NOT NULL,
	rung TEXT,
	miss_class TEXT,
	misconception TEXT,
	objective_id TEXT,
	objective_ids_json TEXT NOT NULL DEFAULT '[]',
	curriculum_id TEXT,
	unit_id TEXT,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sky_evidence_node ON sky_node_evidence(node_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sky_evidence_chat ON sky_node_evidence(chat_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sky_evidence_dedupe ON sky_node_evidence(node_id, chat_id, COALESCE(tool_call_id, ''), source_kind);
CREATE INDEX IF NOT EXISTS idx_sky_evidence_unit ON sky_node_evidence(unit_id) WHERE unit_id IS NOT NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS curricula_fts USING fts5(
	doc_id UNINDEXED,
	kind UNINDEXED,
	curriculum_id UNINDEXED,
	title,
	body,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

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
`;

interface HandleState {
	persistent: Map<string, DatabaseSync>;
	active: Map<string, { db: DatabaseSync; depth: number }>;
	initializedDirs: Set<string>;
	exitHooked: boolean;
}

const g = globalThis as typeof globalThis & {
	__lhSqliteState?: HandleState;
	__lhCloseWorkbenchDbsUnder?: (targetPath: string) => void;
};

function handleState(): HandleState {
	if (!g.__lhSqliteState) {
		g.__lhSqliteState = {
			persistent: new Map(),
			active: new Map(),
			initializedDirs: new Set(),
			exitHooked: false,
		};
	}
	g.__lhCloseWorkbenchDbsUnder = closeWorkbenchDbsUnder;
	if (!g.__lhSqliteState.exitHooked) {
		g.__lhSqliteState.exitHooked = true;
		process.on("beforeExit", () => {
			closeAllWorkbenchDbs();
		});
		process.on("exit", () => {
			closeAllWorkbenchDbs();
		});
	}
	return g.__lhSqliteState;
}

export function workbenchDbPath(dataDir: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataDir, "workbench.db");
}

function isSqliteBusy(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const e = error as { code?: unknown; errcode?: unknown; message?: unknown };
	if (e.errcode === 5 || e.errcode === 6 || e.errcode === 261 || e.errcode === 517) return true;
	return typeof e.message === "string" && /database is locked|database table is locked|SQLITE_BUSY/i.test(e.message);
}

function sleepMs(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function openConfiguredDb(dataDir: string): DatabaseSync {
	fs.mkdirSync(/* turbopackIgnore: true */ dataDir, { recursive: true });
	const dbFile = workbenchDbPath(dataDir);
	const deadline = Date.now() + 10_000;
	let delay = 10;
	while (true) {
		const db = new DatabaseSync(dbFile);
		try {
			// busy_timeout MUST be set first so WAL / schema checks wait instead of throwing SQLITE_BUSY.
			db.exec(`PRAGMA busy_timeout = 10000;`);
			db.exec(`
				PRAGMA journal_mode = WAL;
				PRAGMA synchronous = NORMAL;
				PRAGMA foreign_keys = ON;
				PRAGMA temp_store = MEMORY;
				PRAGMA cache_size = -16000;
			`);
			const versionRow = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
			const version = Number(versionRow?.user_version ?? 0);
			if (version > CURRENT_DB_SCHEMA_VERSION) {
				db.close();
				throw new Error(
					`Workbench database schema version ${version} is newer than this build (${CURRENT_DB_SCHEMA_VERSION}). Upgrade the app before opening this data folder.`,
				);
			}
			if (version < CURRENT_DB_SCHEMA_VERSION) {
				// Only pre-v9 table-rebuild migrations (v6->v7 corpus_sources, v8->v9 jobs)
				// require PRAGMA foreign_keys = OFF; additive v9+ migrations keep FKs enforced.
				const needsFkOff = version > 0 && version < 9;
				if (needsFkOff) db.exec("PRAGMA foreign_keys = OFF");
				db.exec("BEGIN IMMEDIATE");
				try {
					const recheck = Number(
						((db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version) ?? 0,
					);
					applySchemaMigrationsTx(db, dataDir, recheck, SCHEMA_SQL, CURRENT_DB_SCHEMA_VERSION);
					db.exec("COMMIT");
					if (needsFkOff) db.exec("PRAGMA foreign_keys = ON");
				} catch (error) {
					try { db.exec("ROLLBACK"); } catch { /* ignore */ }
					if (needsFkOff) {
						try { db.exec("PRAGMA foreign_keys = ON"); } catch { /* ignore */ }
					}
					throw error;
				}
			}
			return db;
		} catch (error) {
			try { db.close(); } catch { /* ignore */ }
			if (isSqliteBusy(error) && Date.now() < deadline) {
				sleepMs(delay);
				delay = Math.min(delay * 2, 100);
				continue;
			}
			throw error;
		}
	}
}

function ensureInitialized(db: DatabaseSync, dataDir: string): void {
	const st = handleState();
	if (st.initializedDirs.has(dataDir)) return;
	st.initializedDirs.add(dataDir);
	try {
		migrateLegacyDataIfNeeded(db, dataDir);
	} catch (error) {
		st.initializedDirs.delete(dataDir);
		throw error;
	}
}

/**
 * Run a synchronous callback against the SQLite WAL database for `dataDir`.
 * Re-entrant: nested calls share the active handle.
 */
export function withDb<T>(fn: (db: DatabaseSync, dataDir: string) => T, dataDir: string = PATHS.data): T {
	const resolvedDir = path.resolve(/* turbopackIgnore: true */ dataDir);
	const st = handleState();
	const current = st.active.get(resolvedDir);
	if (current) {
		current.depth++;
		try {
			return fn(current.db, resolvedDir);
		} finally {
			current.depth--;
		}
	}

	let db = st.persistent.get(resolvedDir);
	if (!db) {
		db = openConfiguredDb(resolvedDir);
		st.persistent.set(resolvedDir, db);
	}

	const frame = { db, depth: 1 };
	st.active.set(resolvedDir, frame);
	try {
		ensureInitialized(db, resolvedDir);
		return fn(db, resolvedDir);
	} finally {
		st.active.delete(resolvedDir);
	}
}

/** True while `db` is currently inside an active `withTransaction` block. */
export function isInsideTransaction(db: DatabaseSync): boolean {
	return ((db as unknown as { __txDepth?: number }).__txDepth ?? 0) > 0;
}

/** Run `fn` inside a single `BEGIN IMMEDIATE ... COMMIT` transaction (nested-safe via SAVEPOINT). */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
	const txMap = ((db as unknown as { __txDepth?: number }).__txDepth ?? 0);
	const isNested = txMap > 0;
	const savepoint = isNested ? `sp_${txMap}` : null;
	(db as unknown as { __txDepth: number }).__txDepth = txMap + 1;
	db.exec(savepoint ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
	try {
		const out = fn();
		db.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT");
		return out;
	} catch (error) {
		try {
			db.exec(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}` : "ROLLBACK");
			if (savepoint) db.exec(`RELEASE SAVEPOINT ${savepoint}`);
		} catch {
			/* ignore rollback errors */
		}
		throw error;
	} finally {
		(db as unknown as { __txDepth: number }).__txDepth = txMap;
	}
}

export function getGraphRevision(db: DatabaseSync): number {
	const row = db.prepare(`SELECT value_int FROM graph_meta WHERE key = 'revision'`).get() as { value_int?: number } | undefined;
	return Number(row?.value_int ?? 1);
}

export function bumpGraphRevision(db: DatabaseSync): number {
	db.prepare(
		`INSERT INTO graph_meta (key, value_int) VALUES ('revision', 2)
		 ON CONFLICT(key) DO UPDATE SET value_int = value_int + 1`,
	).run();
	return getGraphRevision(db);
}

export function closeWorkbenchDb(dataDir: string = PATHS.data): void {
	const resolvedDir = path.resolve(/* turbopackIgnore: true */ dataDir);
	const st = handleState();
	const db = st.persistent.get(resolvedDir);
	if (db) {
		st.persistent.delete(resolvedDir);
		try { db.close(); } catch { /* ignore */ }
	}
	st.initializedDirs.delete(resolvedDir);
}

function normalizeForOverlap(p: string): string {
	const resolved = path.resolve(/* turbopackIgnore: true */ p);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

const SQLITE_DB_FILENAMES = new Set([
	"workbench.db",
	"workbench.db-wal",
	"workbench.db-shm",
	"workbench.db-journal",
]);

/**
 * True when deleting `targetPath` requires releasing the SQLite handle for `dbDir`:
 *  - `targetPath` equals `dbDir` or is an ancestor directory containing `dbDir`
 *    (e.g. `fs.rmSync(tmpRoot, { recursive: true })`), OR
 *  - `targetPath` is one of `dbDir`'s own SQLite database/WAL/SHM files.
 *
 * Unlinking unrelated child files inside `dbDir` (such as `blobs/<aa>/<sha>.png`,
 * `settings.json`, or atomic-write `.tmp` files) must NEVER close the live DB handle.
 */
function targetAffectsDbDir(dbDir: string, targetPath: string): boolean {
	const dir = normalizeForOverlap(dbDir);
	const target = normalizeForOverlap(targetPath);
	if (dir === target) return true;
	const sep = path.sep;
	// target is an ancestor directory of dbDir
	if (dir.startsWith(target.endsWith(sep) ? target : target + sep)) return true;
	// target is directly one of the SQLite files inside dbDir
	const dirPrefix = dir.endsWith(sep) ? dir : dir + sep;
	if (target.startsWith(dirPrefix)) {
		const rel = target.slice(dirPrefix.length);
		return SQLITE_DB_FILENAMES.has(rel);
	}
	return false;
}

/**
 * Close any cached SQLite handle whose directory equals, is contained within,
 * or owns the SQLite file named by `targetPath`. Used by Windows test teardown
 * before deleting temporary test directories or DB files so cached handles
 * never trigger `EPERM` without disrupting active queries when unlinking blobs
 * or sibling files.
 */
export function closeWorkbenchDbsUnder(targetPath: string): void {
	const st = g.__lhSqliteState;
	if (!st || (st.persistent.size === 0 && st.initializedDirs.size === 0)) return;
	for (const [dir, db] of [...st.persistent.entries()]) {
		if (targetAffectsDbDir(dir, targetPath)) {
			st.persistent.delete(dir);
			st.initializedDirs.delete(dir);
			try { db.close(); } catch { /* ignore */ }
		}
	}
	for (const dir of [...st.initializedDirs]) {
		if (targetAffectsDbDir(dir, targetPath)) {
			st.initializedDirs.delete(dir);
		}
	}
}

export function closeAllWorkbenchDbs(): void {
	const st = handleState();
	for (const [, db] of st.persistent) {
		try { db.close(); } catch { /* ignore */ }
	}
	st.persistent.clear();
	st.initializedDirs.clear();
}
