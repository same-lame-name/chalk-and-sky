/**
 * Self-contained deterministic SQLite `user_version = 8` fixture builder for
 * migration, integrity, Tier-1 structure, step-coordinate, Drawing Pad,
 * Sky-evidence backfill, and Antigravity ACP replay tests (`AH-6`).
 *
 * Replaces all test dependencies on personal `../data/workbench.db` snapshots
 * so `npm test` passes 100% cleanly on fresh checkouts and CI machines where
 * `../data/` and `../data-smoke/` do not exist.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SYNTH_V8_IDS = {
	curricula: {
		parity: "curr_synth_parity",
		fermi: "curr_synth_fermi",
		dp: "curr_synth_dp",
		mechanics: "curr_synth_mech",
	},
	units: {
		newtonsLaws: "unit_synth_newtons_laws",
		relativeMotion: "unit_synth_relative_motion",
	},
	chats: {
		parityArchitect: "chat_synth_arch_parity",
		fermiArchitect: "chat_synth_arch_fermi",
		dpArchitect: "chat_synth_arch_dp",
		mechArchitect: "chat_synth_arch_mech",
		unit31Lesson: "chat_synth_unit31",
		binarySearchLesson: "chat_synth_binsearch",
	},
	sources: {
		parityPdf: "csrc_synth_parity_pdf",
		fermiPdf: "csrc_synth_fermi_pdf",
		dpFolder: "csrc_synth_dp_folder",
		mechPdf: "csrc_synth_mech_pdf",
	},
} as const;

export interface SyntheticV8FixtureSummary {
	readonly dbPath: string;
	readonly ids: typeof SYNTH_V8_IDS;
	readonly counts: {
		readonly curricula: number;
		readonly units: number;
		readonly sources: number;
		readonly chunks: number;
		readonly orphanJobs: number;
		readonly orphanChatFts: number;
		readonly orphanPlacements: number;
		readonly unit31SkyNodes: number;
	};
}

/** 1×1 transparent PNG base64 used for deterministic Drawing Pad sketch turns. */
const TINY_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

/** Authentic pre-v9 (`user_version = 8`) SQLite DDL: `jobs` lacks `ON DELETE CASCADE`, and v9..v12 tables/columns do not exist yet. */
const V8_SCHEMA_SQL = `
CREATE TABLE blobs (
	sha256 TEXT PRIMARY KEY,
	mime_type TEXT NOT NULL,
	width INTEGER,
	height INTEGER,
	byte_size INTEGER NOT NULL,
	ext TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE TABLE chats (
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
	settings_json TEXT,
	tree_json TEXT,
	version INTEGER NOT NULL DEFAULT 2,
	curriculum_id TEXT,
	curriculum_unit_id TEXT
);
CREATE INDEX idx_chats_updated ON chats(updated_at DESC);
CREATE INDEX idx_chats_curriculum ON chats(curriculum_id) WHERE curriculum_id IS NOT NULL;

CREATE TABLE chat_messages (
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
CREATE INDEX idx_chat_messages_tail ON chat_messages(chat_id, seq DESC);
CREATE INDEX idx_chat_messages_id ON chat_messages(chat_id, id);

CREATE TABLE chat_tool_details (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	tool_call_id TEXT NOT NULL,
	message_id TEXT NOT NULL,
	byte_size INTEGER NOT NULL,
	details_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, tool_call_id)
);

CREATE TABLE chat_image_snapshots (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	snapshot_id TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	width INTEGER NOT NULL,
	height INTEGER NOT NULL,
	PRIMARY KEY (chat_id, snapshot_id)
);

CREATE TABLE chat_turns_usage (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	turn_id TEXT NOT NULL,
	seq INTEGER NOT NULL,
	message_id TEXT NOT NULL,
	at TEXT NOT NULL,
	model TEXT NOT NULL,
	steps_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, turn_id)
);
CREATE INDEX idx_chat_turns_order ON chat_turns_usage(chat_id, seq ASC);

CREATE TABLE chat_extraction_usage (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	started_at INTEGER NOT NULL,
	seq INTEGER NOT NULL,
	at TEXT NOT NULL,
	duration_ms INTEGER NOT NULL,
	stats_json TEXT,
	stages_json TEXT NOT NULL,
	PRIMARY KEY (chat_id, started_at)
);
CREATE INDEX idx_chat_extractions_order ON chat_extraction_usage(chat_id, seq ASC);

CREATE TABLE side_chat_threads (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	id TEXT NOT NULL,
	seq INTEGER NOT NULL,
	open INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	anchor_json TEXT NOT NULL,
	context_snapshot_json TEXT,
	PRIMARY KEY (chat_id, id)
);
CREATE INDEX idx_side_threads_order ON side_chat_threads(chat_id, seq ASC);

CREATE TABLE side_chat_messages (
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

-- Pre-v9 jobs table: intentionally NO FOREIGN KEY ON DELETE CASCADE on chat_id.
CREATE TABLE jobs (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	chat_id TEXT NOT NULL,
	tool_call_id TEXT NOT NULL,
	status TEXT NOT NULL,
	activity TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	delivery_kind TEXT,
	delivery_status TEXT,
	input_json TEXT,
	result_json TEXT,
	error TEXT,
	usage_json TEXT,
	plugin_json TEXT,
	delivery_blocked_reason TEXT,
	delivery_blocked_provider TEXT
);
CREATE INDEX idx_jobs_active ON jobs(updated_at ASC) WHERE status = 'running' OR delivery_status = 'pending';
CREATE INDEX idx_jobs_blocked ON jobs(delivery_blocked_provider, updated_at ASC) WHERE delivery_status = 'blocked';
CREATE INDEX idx_jobs_chat ON jobs(chat_id, updated_at DESC);
CREATE INDEX idx_jobs_tool_call ON jobs(chat_id, tool_call_id);

CREATE TABLE graph_meta (
	key TEXT PRIMARY KEY,
	value_int INTEGER NOT NULL DEFAULT 0,
	value_text TEXT
);

CREATE TABLE graph_node_lines (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	statement TEXT NOT NULL,
	aliases_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	provenance_json TEXT NOT NULL
);
CREATE INDEX idx_graph_node_lines_id ON graph_node_lines(id, seq ASC);

CREATE TABLE graph_chain_lines (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	id TEXT NOT NULL,
	premises_json TEXT NOT NULL,
	conclusion_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	provenance_json TEXT NOT NULL
);
CREATE INDEX idx_graph_chain_lines_id ON graph_chain_lines(id, seq ASC);

CREATE TABLE graph_checkpoints (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	chat_id TEXT NOT NULL,
	folded_at TEXT NOT NULL
);

CREATE TABLE graph_coverage (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	chat_id TEXT NOT NULL,
	fp TEXT NOT NULL,
	tokens INTEGER NOT NULL,
	folded_at TEXT NOT NULL
);
CREATE INDEX idx_coverage_chat ON graph_coverage(chat_id);

CREATE TABLE notes_sources (
	id TEXT PRIMARY KEY,
	file_path TEXT NOT NULL,
	imported_at TEXT NOT NULL,
	content_fp TEXT,
	extractions_json TEXT
);
CREATE INDEX idx_notes_sources_fp ON notes_sources(content_fp) WHERE content_fp IS NOT NULL;

CREATE TABLE graph_positions (
	node_id TEXT PRIMARY KEY,
	x REAL NOT NULL,
	y REAL NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE source_folders (
	id TEXT PRIMARY KEY,
	seq INTEGER NOT NULL,
	name TEXT NOT NULL,
	parent_id TEXT,
	created_at TEXT NOT NULL,
	import_path TEXT
);
CREATE INDEX idx_source_folders_order ON source_folders(seq ASC);

CREATE TABLE source_placements (
	source_id TEXT PRIMARY KEY,
	folder_id TEXT,
	name TEXT
);

CREATE VIRTUAL TABLE chat_messages_fts USING fts5(
	chat_id UNINDEXED,
	message_id UNINDEXED,
	plain_text,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

CREATE VIRTUAL TABLE graph_nodes_fts USING fts5(
	node_id UNINDEXED,
	name,
	statement,
	aliases,
	context_neighbors,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

CREATE VIRTUAL TABLE side_chat_messages_fts USING fts5(
	chat_id UNINDEXED,
	thread_id UNINDEXED,
	message_id UNINDEXED,
	plain_text,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

CREATE TABLE vector_embeddings (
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
CREATE INDEX idx_vec_type_model ON vector_embeddings(entity_type, model_id, dims);
CREATE INDEX idx_vec_scope ON vector_embeddings(entity_type, scope_id);

CREATE TABLE vector_meta (
	key TEXT PRIMARY KEY,
	value_text TEXT NOT NULL
);

CREATE TABLE graph_node_aliases (
	alias_id TEXT PRIMARY KEY,
	canonical_id TEXT NOT NULL,
	merged_at TEXT NOT NULL
);
CREATE INDEX idx_graph_node_aliases_canonical ON graph_node_aliases(canonical_id);

CREATE TABLE curricula (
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
CREATE INDEX idx_curricula_status_updated ON curricula(status, updated_at DESC);

CREATE TABLE curriculum_units (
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
	source_anchors_json TEXT NOT NULL DEFAULT '[]',
	diagnostic_state_json TEXT NOT NULL DEFAULT '{}',
	UNIQUE(curriculum_id, slug)
);
CREATE INDEX idx_curriculum_units_curr ON curriculum_units(curriculum_id, order_index ASC);

CREATE TABLE curriculum_unit_sessions (
	curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
	unit_id TEXT NOT NULL REFERENCES curriculum_units(id) ON DELETE CASCADE,
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	role TEXT NOT NULL CHECK (role IN ('lesson', 'practice', 'skip_challenge')),
	problem_id TEXT,
	created_at TEXT NOT NULL,
	PRIMARY KEY (unit_id, chat_id)
);
CREATE INDEX idx_curr_unit_sessions_chat ON curriculum_unit_sessions(chat_id);
CREATE INDEX idx_curr_unit_sessions_curr ON curriculum_unit_sessions(curriculum_id, created_at DESC);

CREATE TABLE curriculum_revisions (
	id TEXT PRIMARY KEY,
	curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
	revision INTEGER NOT NULL,
	summary TEXT NOT NULL,
	snapshot_json TEXT NOT NULL,
	created_at TEXT NOT NULL,
	UNIQUE(curriculum_id, revision)
);
CREATE INDEX idx_curr_revisions_curr ON curriculum_revisions(curriculum_id, revision DESC);

CREATE TABLE corpus_sources (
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
CREATE INDEX idx_corpus_sources_fp ON corpus_sources(content_fp) WHERE content_fp IS NOT NULL;
CREATE INDEX idx_corpus_sources_blob ON corpus_sources(blob_id) WHERE blob_id IS NOT NULL;

CREATE TABLE curriculum_sources (
	curriculum_id TEXT NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
	corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
	context_mode TEXT NOT NULL DEFAULT 'summary' CHECK (context_mode IN ('off', 'summary', 'full')),
	added_at TEXT NOT NULL,
	PRIMARY KEY (curriculum_id, corpus_source_id)
);
CREATE INDEX idx_curr_sources_corpus ON curriculum_sources(corpus_source_id);

CREATE TABLE corpus_chunks (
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
CREATE INDEX idx_corpus_chunks_source ON corpus_chunks(corpus_source_id, chunk_index ASC);
CREATE INDEX idx_corpus_chunks_pages ON corpus_chunks(corpus_source_id, page_start, page_end);

CREATE VIRTUAL TABLE corpus_chunks_fts USING fts5(
	chunk_id UNINDEXED,
	corpus_source_id UNINDEXED,
	title,
	section_path,
	body,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);

CREATE TABLE chat_sources (
	chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
	corpus_source_id TEXT NOT NULL REFERENCES corpus_sources(id) ON DELETE CASCADE,
	added_at TEXT NOT NULL,
	PRIMARY KEY (chat_id, corpus_source_id)
);
CREATE INDEX idx_chat_sources_corpus ON chat_sources(corpus_source_id);

CREATE TABLE sky_node_evidence (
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
CREATE INDEX idx_sky_evidence_node ON sky_node_evidence(node_id, created_at DESC);
CREATE INDEX idx_sky_evidence_chat ON sky_node_evidence(chat_id);

CREATE VIRTUAL TABLE curricula_fts USING fts5(
	doc_id UNINDEXED,
	kind UNINDEXED,
	curriculum_id UNINDEXED,
	title,
	body,
	tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
);
`;

function agyAssistant(
	id: string,
	content: unknown[],
	usage: { input: number; output: number; cacheRead: number; totalTokens: number },
	stopReason: "stop" | "toolUse",
	timestamp: number,
): Record<string, unknown> {
	return {
		id,
		role: "assistant",
		api: "antigravity-acp",
		provider: "antigravity",
		model: "gemini-4-neon",
		content,
		usage: {
			input: usage.input,
			output: usage.output,
			cacheRead: usage.cacheRead,
			cacheWrite: 0,
			totalTokens: usage.totalTokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp,
	};
}

function zeroUsage() {
	return { input: 0, output: 0, cacheRead: 0, totalTokens: 0 };
}

function quizToolResult(
	id: string,
	toolCallId: string,
	questionType: "check" | "predict",
	questionText: string,
	timestamp: number,
): Record<string, unknown> {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName: "quiz",
		content: [{ type: "text", text: "Answered correctly." }],
		details: {
			kind: "quiz",
			tool: "quiz",
			questionType,
			questionText,
			correct: true,
			dismissed: false,
			dontKnow: false,
			confidence: 100,
			answeredAt: new Date(timestamp).toISOString(),
		},
		isError: false,
		timestamp,
	};
}

/**
 * Seed a complete, deterministic `user_version = 8` `workbench.db` inside `targetDir`.
 * Never touches `../data/` or `../data-smoke/`.
 */
export function seedSyntheticV8Fixture(targetDir: string): SyntheticV8FixtureSummary {
	fs.mkdirSync(targetDir, { recursive: true });
	const dbPath = path.join(targetDir, "workbench.db");
	if (fs.existsSync(dbPath)) fs.rmSync(dbPath, { force: true });

	const db = new DatabaseSync(dbPath);
	const baseIso = "2026-12-24T12:00:00.000Z";
	const baseMs = Date.parse("2026-12-24T11:30:00.000Z");

	try {
		db.exec("PRAGMA journal_mode = WAL;");
		db.exec("PRAGMA foreign_keys = ON;");
		db.exec(V8_SCHEMA_SQL);
		db.prepare(`INSERT INTO graph_meta (key, value_int, value_text) VALUES ('revision', 1, NULL)`).run();

		const insertChat = db.prepare(
			`INSERT INTO chats (
				id, title, kind, created_at, updated_at, message_count, phase,
				pending_question, pending_problem, tree_json, curriculum_id, curriculum_unit_id
			) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
		);
		const insertMessage = db.prepare(
			`INSERT INTO chat_messages (
				chat_id, seq, id, role, custom_type, created_ms, has_heavy_details, body_json, plain_text
			) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
		);
		const insertChatFts = db.prepare(
			`INSERT INTO chat_messages_fts (chat_id, message_id, plain_text) VALUES (?, ?, ?)`,
		);
		const insertCurr = db.prepare(
			`INSERT INTO curricula (
				id, title, goal, status, architect_chat_id, current_revision, milestones_json, created_at, updated_at
			) VALUES (?, ?, ?, 'active', ?, 1, ?, ?, ?)`,
		);
		const insertUnit = db.prepare(
			`INSERT INTO curriculum_units (
				id, curriculum_id, slug, title, summary, milestone_id, order_index,
				prereq_ids_json, objectives_json, status, sky_node_ids_json,
				source_anchors_json, diagnostic_state_json, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		const insertUnitSession = db.prepare(
			`INSERT INTO curriculum_unit_sessions (curriculum_id, unit_id, chat_id, role, created_at)
			 VALUES (?, ?, ?, ?, ?)`,
		);
		const insertSource = db.prepare(
			`INSERT INTO corpus_sources (
				id, title, format, storage_kind, local_path, file_size_bytes,
				content_fp, outline_json, page_count, extracted_markdown, source_meta_json, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		const insertCurrSource = db.prepare(
			`INSERT INTO curriculum_sources (curriculum_id, corpus_source_id, context_mode, added_at)
			 VALUES (?, ?, 'summary', ?)`,
		);
		const insertChunk = db.prepare(
			`INSERT INTO corpus_chunks (
				id, corpus_source_id, chunk_index, section_path_json, page_start, page_end,
				line_start, line_end, text, contextual_text, token_estimate, content_sha256
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		const insertGraphNode = db.prepare(
			`INSERT INTO graph_node_lines (id, name, statement, aliases_json, created_at, provenance_json)
			 VALUES (?, ?, ?, '[]', ?, ?)`,
		);

		db.exec("BEGIN IMMEDIATE");

		// ── 1. Architect Chats + 4 Curricula (68 total units) ──────────────────
		insertChat.run(SYNTH_V8_IDS.chats.parityArchitect, "Parity Architect", "curriculum-architect", baseIso, baseIso, 0, "teach", null, SYNTH_V8_IDS.curricula.parity, null);
		insertChat.run(SYNTH_V8_IDS.chats.fermiArchitect, "Fermi Architect", "curriculum-architect", baseIso, baseIso, 0, "teach", null, SYNTH_V8_IDS.curricula.fermi, null);
		insertChat.run(SYNTH_V8_IDS.chats.dpArchitect, "DP Architect", "curriculum-architect", baseIso, baseIso, 0, "teach", null, SYNTH_V8_IDS.curricula.dp, null);
		insertChat.run(SYNTH_V8_IDS.chats.mechArchitect, "Mechanics Architect", "curriculum-architect", baseIso, baseIso, 0, "teach", null, SYNTH_V8_IDS.curricula.mechanics, null);

		const mechMilestones = [
			{ id: "toolkit", title: "I · The Toolkit: Quantities, Dimensions, and Tiny Slices", orderIndex: 0 },
			{ id: "motion", title: "II · Motion in One and Two Dimensions", orderIndex: 1 },
			{ id: "forces", title: "III · Newton's Laws and Constrained Motion", orderIndex: 2 },
			{ id: "statics", title: "IV · Statics: Torque and Rigid Bodies", orderIndex: 3 },
		];
		insertCurr.run(
			SYNTH_V8_IDS.curricula.parity,
			"Parity: Mathematical Circles",
			"Master parity invariants",
			SYNTH_V8_IDS.chats.parityArchitect,
			JSON.stringify([{ id: "m_p", title: "I · Parity", orderIndex: 0 }]),
			baseIso,
			baseIso,
		);
		insertCurr.run(
			SYNTH_V8_IDS.curricula.fermi,
			"Fermi Problems: Estimation",
			"Order-of-magnitude estimation",
			SYNTH_V8_IDS.chats.fermiArchitect,
			JSON.stringify([{ id: "m_f", title: "I · Estimation", orderIndex: 0 }]),
			baseIso,
			baseIso,
		);
		insertCurr.run(
			SYNTH_V8_IDS.curricula.dp,
			"Dynamic Programming: Recurrences to Optimization",
			"Master competitive DP",
			SYNTH_V8_IDS.chats.dpArchitect,
			JSON.stringify([{ id: "m_d", title: "I · DP Foundations", orderIndex: 0 }]),
			baseIso,
			baseIso,
		);
		insertCurr.run(
			SYNTH_V8_IDS.curricula.mechanics,
			"Mechanics: Intuition, First-Principles Calculus, and Rigor",
			"Master Newtonian mechanics from Epstein and Morin",
			SYNTH_V8_IDS.chats.mechArchitect,
			JSON.stringify(mechMilestones),
			baseIso,
			baseIso,
		);

		// 13 Parity units + 18 Fermi units + 20 DP units = 51 non-Mechanics units
		for (let i = 0; i < 13; i++) {
			insertUnit.run(
				`unit_synth_parity_${i + 1}`,
				SYNTH_V8_IDS.curricula.parity,
				`parity-u${i + 1}`,
				`Parity Unit ${i + 1}`,
				`Parity invariant topic ${i + 1}`,
				"m_p",
				i,
				"[]",
				JSON.stringify([{ id: `obj_p_${i + 1}_1`, text: `Apply parity check ${i + 1}`, status: "unassessed" }]),
				"not_started",
				"[]",
				"[]",
				"{}",
				baseIso,
				baseIso,
			);
		}
		for (let i = 0; i < 18; i++) {
			insertUnit.run(
				`unit_synth_fermi_${i + 1}`,
				SYNTH_V8_IDS.curricula.fermi,
				`fermi-u${i + 1}`,
				`Fermi Unit ${i + 1}`,
				`Estimation drill ${i + 1}`,
				"m_f",
				i,
				"[]",
				JSON.stringify([{ id: `obj_f_${i + 1}_1`, text: `Bound order of magnitude ${i + 1}`, status: "unassessed" }]),
				"not_started",
				"[]",
				"[]",
				"{}",
				baseIso,
				baseIso,
			);
		}
		for (let i = 0; i < 20; i++) {
			insertUnit.run(
				`unit_synth_dp_${i + 1}`,
				SYNTH_V8_IDS.curricula.dp,
				`dp-u${i + 1}`,
				`DP Unit ${i + 1}`,
				`Dynamic programming technique ${i + 1}`,
				"m_d",
				i,
				"[]",
				JSON.stringify([{ id: `obj_d_${i + 1}_1`, text: `Formulate DP state ${i + 1}`, status: "unassessed" }]),
				"not_started",
				"[]",
				"[]",
				"{}",
				baseIso,
				baseIso,
			);
		}

		// 17 Mechanics units (total units = 68). Chapter III Step 3.1 (`III.1`) is `newtons-laws` at orderIndex 8.
		const unit31SkyNodeIds = Array.from(
			{ length: 25 },
			(_, idx) => `n_synth_u31_${String(idx + 1).padStart(2, "0")}`,
		);
		const mechUnitSpecs: Array<{
			id: string;
			slug: string;
			title: string;
			milestone: string;
			orderIndex: number;
		}> = [
			{ id: "unit_synth_mech_1", slug: "what-quantities-are", title: "What Quantities Are", milestone: "toolkit", orderIndex: 0 },
			{ id: "unit_synth_mech_2", slug: "symbolic-toolkit", title: "Symbolic Toolkit", milestone: "toolkit", orderIndex: 1 },
			{ id: "unit_synth_mech_3", slug: "tiny-slice-calculus", title: "Tiny-Slice Calculus", milestone: "toolkit", orderIndex: 2 },
			{ id: "unit_synth_mech_4", slug: "kinematics-1d", title: "1D Kinematics", milestone: "toolkit", orderIndex: 3 },
			{ id: "unit_synth_mech_5", slug: "projectile-motion", title: "Projectile Motion", milestone: "motion", orderIndex: 4 },
			{ id: SYNTH_V8_IDS.units.relativeMotion, slug: "relative-motion", title: "Relative Motion (PDF §3.1)", milestone: "motion", orderIndex: 5 },
			{ id: "unit_synth_mech_7", slug: "tilted-frames", title: "Tilted Frames", milestone: "motion", orderIndex: 6 },
			{ id: "unit_synth_mech_8", slug: "circular-motion", title: "Circular Motion", milestone: "motion", orderIndex: 7 },
			{ id: SYNTH_V8_IDS.units.newtonsLaws, slug: "newtons-laws", title: "Newton's Laws and Honest FBDs", milestone: "forces", orderIndex: 8 },
			{ id: "unit_synth_mech_10", slug: "action-reaction", title: "Action-Reaction & Systems", milestone: "forces", orderIndex: 9 },
			{ id: "unit_synth_mech_11", slug: "tension-ropes-pulleys", title: "Tension, Ropes & Pulleys", milestone: "forces", orderIndex: 10 },
			{ id: "unit_synth_mech_12", slug: "springs", title: "Springs", milestone: "forces", orderIndex: 11 },
			{ id: "unit_synth_mech_13", slug: "friction", title: "Friction", milestone: "forces", orderIndex: 12 },
			{ id: "unit_synth_mech_14", slug: "constrained-systems", title: "Constrained Systems", milestone: "forces", orderIndex: 13 },
			{ id: "unit_synth_mech_15", slug: "circular-dynamics", title: "Circular Dynamics", milestone: "forces", orderIndex: 14 },
			{ id: "unit_synth_mech_16", slug: "torque-equilibrium", title: "Torque & Equilibrium", milestone: "statics", orderIndex: 15 },
			{ id: "unit_synth_mech_17", slug: "statics-structures", title: "Statics Structures", milestone: "statics", orderIndex: 16 },
		];

		for (const u of mechUnitSpecs) {
			const isNewtons = u.id === SYNTH_V8_IDS.units.newtonsLaws;
			const objectives = isNewtons
				? [
						{ id: "obj_newtons-laws_1", text: "Distinguish inertial mass from gravitational weight", status: "unassessed" },
						{ id: "obj_newtons-laws_2", text: "Draw honest Free-Body Diagrams with only real external forces", status: "gap", misconception: "Added downward pseudo-force ma arrow to elevator FBD" },
						{ id: "obj_newtons-laws_3", text: "Apply componentwise F = ma along accelerating axes", status: "unassessed" },
						{ id: "obj_newtons-laws_4", text: "Check limiting cases on coupled systems", status: "unassessed" },
					]
				: [{ id: `obj_${u.slug}_1`, text: `Master ${u.title}`, status: "unassessed" }];
			const anchors = isNewtons
				? [
						{
							sourceId: SYNTH_V8_IDS.sources.mechPdf,
							pageStart: 45,
							pageEnd: 51,
							section: "4.1, 4.3",
							note: "Falling rocks; inertia; Newton's laws; free-body diagrams",
						},
					]
				: [];
			const diagnostic = isNewtons
				? {
						misconceptions: [
							"Added downward pseudo-force ma arrow to elevator block FBD.",
						],
						weakObjectiveIds: ["obj_newtons-laws_2"],
						lastOutcome: "lesson_passed",
						lastAssessedAt: baseIso,
					}
				: {};
			insertUnit.run(
				u.id,
				SYNTH_V8_IDS.curricula.mechanics,
				u.slug,
				u.title,
				`Study unit for ${u.title}`,
				u.milestone,
				u.orderIndex,
				"[]",
				JSON.stringify(objectives),
				isNewtons ? "in_progress" : "not_started",
				JSON.stringify(isNewtons ? unit31SkyNodeIds : []),
				JSON.stringify(anchors),
				JSON.stringify(diagnostic),
				baseIso,
				baseIso,
			);
		}

		// ── 2. 4 Corpus Sources + 1,321 Chunks (Parity 9, Fermi 0, Mechanics 154, DP 1158) ──
		insertSource.run(
			SYNTH_V8_IDS.sources.parityPdf,
			"Mathematical Circles - Parity",
			"pdf",
			"local_path",
			"/synthetic/parity.pdf",
			12_000,
			"fp_synth_parity_pdf",
			"[]",
			5,
			"# Parity\nOdd and even invariants.",
			"{}",
			baseIso,
			baseIso,
		);
		insertCurrSource.run(SYNTH_V8_IDS.curricula.parity, SYNTH_V8_IDS.sources.parityPdf, baseIso);
		for (let i = 0; i < 9; i++) {
			const text = `Parity problem ${i + 1}: show that the sum of an odd number of odd integers is odd.`;
			insertChunk.run(
				`${SYNTH_V8_IDS.sources.parityPdf}#c${i}`,
				SYNTH_V8_IDS.sources.parityPdf,
				i,
				JSON.stringify(["Chapter 1: Parity"]),
				Math.floor(i / 2) + 1,
				Math.floor(i / 2) + 1,
				1,
				10,
				text,
				text,
				120,
				`sha_parity_${i}`,
			);
		}

		insertSource.run(
			SYNTH_V8_IDS.sources.fermiPdf,
			"fermi-problems",
			"pdf",
			"local_path",
			"/synthetic/fermi-problems.pdf",
			240_000,
			"fp_synth_fermi_pdf",
			"[]",
			21,
			null,
			JSON.stringify({ visualOnly: true }),
			baseIso,
			baseIso,
		);
		insertCurrSource.run(SYNTH_V8_IDS.curricula.fermi, SYNTH_V8_IDS.sources.fermiPdf, baseIso);

		// Mechanics PDF: 154 chunks across 6 chapters (89 pages) with authentic problem markers.
		const mechChapters = [
			{ title: "The Physicist's Toolkit", sub: "1.1 Quantities & Units", pages: [1, 14] },
			{ title: "1D Kinematics & First-Principles Calculus", sub: "2.1 Area Under Curves", pages: [15, 29] },
			{ title: "2D Motion & Relative Frames", sub: "3.1 Relative Motion", pages: [30, 44] },
			{ title: "Newton's Laws, Tension & Action-Reaction", sub: "4.1 Intuition Before Equations", pages: [45, 59] },
			{ title: "Friction & Circular Dynamics", sub: "5.1 Limiting Friction", pages: [60, 74] },
			{ title: "Statics: Torque & Rigid Bodies", sub: "6.1 Smart Pivots", pages: [75, 89] },
		];
		insertSource.run(
			SYNTH_V8_IDS.sources.mechPdf,
			"Mechanics_Intuition_First_Principles_and_Rigor",
			"pdf",
			"local_path",
			"/synthetic/Mechanics.pdf",
			1_250_000,
			"fp_synth_mech_pdf",
			JSON.stringify(mechChapters.map((c) => ({ title: c.title, page: c.pages[0], level: 1 }))),
			89,
			"# Mechanics: Intuition, First Principles & Rigor\nFree-body diagrams and Newton's laws.",
			"{}",
			baseIso,
			baseIso,
		);
		insertCurrSource.run(SYNTH_V8_IDS.curricula.mechanics, SYNTH_V8_IDS.sources.mechPdf, baseIso);

		for (let i = 0; i < 154; i++) {
			const chIdx = Math.min(mechChapters.length - 1, Math.floor((i * mechChapters.length) / 154));
			const ch = mechChapters[chIdx]!;
			const subIdx = i % 3 === 2 ? `${chIdx + 1}.4 Guided Walkthroughs: Morin Multiple-Choice Questions` : ch.sub;
			const page = Math.min(89, ch.pages[0]! + (i % 15));
			const text =
				i % 4 === 0
					? `Problem ${chIdx + 1}.${(i % 10) + 1}: Analyze the coupled blocks in ${ch.title}. Check limiting cases m1 -> 0.`
					: `Exposition for ${ch.title} (${subIdx}): isolate external forces acting on the system boundary.`;
			insertChunk.run(
				`${SYNTH_V8_IDS.sources.mechPdf}#c${i}`,
				SYNTH_V8_IDS.sources.mechPdf,
				i,
				JSON.stringify([ch.title, subIdx]),
				page,
				page,
				1,
				24,
				text,
				text,
				260,
				`sha_mech_${i}`,
			);
		}

		// Dynamic Programming 118-file local_folder manifest (article.md, index.md, 68 problems/*.md, 48 solutions/*.md) + 1,158 chunks!
		const dpFileManifest: Array<{ relPath: string; format: string; sizeBytes: number; chunkCount: number }> = [];
		// 1 article.md (48 chunks) + 1 index.md (8 chunks) + 68 problems (10 chunks each = 680) + 48 solutions (8 chunks each = 384; last one +38 = 422 -> total 48+8+680+422 = 1158!)
		dpFileManifest.push({ relPath: "article.md", format: "markdown", sizeBytes: 96_000, chunkCount: 48 });
		dpFileManifest.push({ relPath: "index.md", format: "markdown", sizeBytes: 9_800, chunkCount: 8 });
		for (let p = 1; p <= 68; p++) {
			dpFileManifest.push({
				relPath: `problems/dp-${String(p).padStart(2, "0")}-task.md`,
				format: "markdown",
				sizeBytes: 3_200,
				chunkCount: 10,
			});
		}
		for (let s = 1; s <= 48; s++) {
			dpFileManifest.push({
				relPath: `solutions/dp-${String(s).padStart(2, "0")}-sol.md`,
				format: "markdown",
				sizeBytes: 2_800,
				chunkCount: s === 48 ? 46 : 8,
			});
		}
		insertSource.run(
			SYNTH_V8_IDS.sources.dpFolder,
			"sources",
			"folder",
			"local_folder",
			"/synthetic/dp/sources",
			480_000,
			"fp_synth_dp_folder",
			"[]",
			null,
			null,
			JSON.stringify({ fileCount: dpFileManifest.length, fileManifest: dpFileManifest }),
			baseIso,
			baseIso,
		);
		insertCurrSource.run(SYNTH_V8_IDS.curricula.dp, SYNTH_V8_IDS.sources.dpFolder, baseIso);

		let dpChunkIdx = 0;
		for (const entry of dpFileManifest) {
			const heading = entry.relPath.startsWith("problems/")
				? `Problem ${entry.relPath}`
				: entry.relPath.startsWith("solutions/")
					? `Solution ${entry.relPath}`
					: "Dynamic Programming";
			for (let k = 0; k < entry.chunkCount; k++) {
				const text = `${heading} — recurrence chunk ${k + 1} over state transitions.`;
				insertChunk.run(
					`${SYNTH_V8_IDS.sources.dpFolder}#c${dpChunkIdx}`,
					SYNTH_V8_IDS.sources.dpFolder,
					dpChunkIdx,
					JSON.stringify([entry.relPath, heading]),
					null,
					null,
					k * 10 + 1,
					(k + 1) * 10,
					text,
					text,
					180,
					`sha_dp_${dpChunkIdx}`,
				);
				dpChunkIdx++;
			}
		}

		// ── 3. Unit 3.1 Lesson Chat (`chat_synth_unit31`) ──────────────────────
		const unit31Tree = {
			version: 1,
			nodes: [
				{ id: "inertia-and-mass", title: "Inertia, mass, and weight", objectiveIds: ["obj_newtons-laws_1", "obj_newtons-laws_4"] },
				{ id: "f-equals-ma-accounting", title: "Cause and effect in F = ma" },
				{ id: "real-interactions-only", title: "Forces are real external interactions" },
				{ id: "honest-fbds", title: "Honest free-body diagrams", objectiveIds: ["obj_newtons-laws_2"] },
				{ id: "componentwise-dynamics", title: "Componentwise dynamics in accelerating systems", objectiveIds: ["obj_newtons-laws_3"] },
			],
			edges: [
				{ from: "inertia-and-mass", to: "f-equals-ma-accounting" },
				{ from: "real-interactions-only", to: "f-equals-ma-accounting" },
				{ from: "f-equals-ma-accounting", to: "honest-fbds" },
				{ from: "honest-fbds", to: "componentwise-dynamics" },
			],
		};

		const unit31Messages: Array<Record<string, unknown>> = [
			{
				id: "u31_m00_ctx",
				role: "custom",
				customType: "curriculum-context",
				content: "[Curriculum context: Mechanics Unit 3.1 — Newton's Laws]",
				display: false,
				timestamp: baseMs,
			},
			{ id: "u31_m01_user", role: "user", content: "Let's start Unit 3.1 on Newton's Laws.", timestamp: baseMs + 1_000 },
			agyAssistant(
				"u31_m02_probe_done",
				[
					{
						type: "toolCall",
						id: "tc_u31_pd",
						name: "probe_done",
						arguments: {
							assessment: {
								strands: [{ strand: "FBDs", assessment: "Adds pseudo-force ma arrow in accelerating elevator" }],
							},
						},
					},
				],
				zeroUsage(),
				"toolUse",
				baseMs + 2_000,
			),
			{
				id: "u31_m03_probe_done_res",
				role: "toolResult",
				toolCallId: "tc_u31_pd",
				toolName: "probe_done",
				content: [{ type: "text", text: "Probe completed." }],
				details: { ok: true },
				isError: false,
				timestamp: baseMs + 2_100,
			},
			agyAssistant(
				"u31_m04_plan_init",
				[{ type: "toolCall", id: "tc_u31_pi", name: "plan_init", arguments: { mermaid: "graph TD\n inertia-and-mass-->f-equals-ma-accounting" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 3_000,
			),
			{
				id: "u31_m05_plan_init_res",
				role: "toolResult",
				toolCallId: "tc_u31_pi",
				toolName: "plan_init",
				content: [{ type: "text", text: "Plan initialized." }],
				details: { ok: true, tree: unit31Tree },
				isError: false,
				timestamp: baseMs + 3_100,
			},
			agyAssistant(
				"u31_m06_teach_inertia",
				[{ type: "text", text: "Inertial mass resists acceleration independently of gravity; weight is mg." }],
				{ input: 47_298, output: 3_317, cacheRead: 41_342, totalTokens: 90_610 },
				"stop",
				baseMs + 4_000,
			),
			// Settled check #1 (check): inertia-and-mass
			agyAssistant(
				"u31_m07_q1",
				[{ type: "toolCall", id: "tc_u31_q1", name: "quiz", arguments: { type: "check", nodeId: "inertia-and-mass", question: "Same force F on 10m boulder vs m pebble in deep space?" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 5_000,
			),
			quizToolResult("u31_m08_q1_res", "tc_u31_q1", "check", "Same force F on 10m boulder vs m pebble in deep space?", baseMs + 5_500),
			// Settled check #2 (check): real-interactions-only
			agyAssistant(
				"u31_m09_teach_real",
				[{ type: "text", text: "Internal action-reaction pairs cancel inside a system boundary; only external forces accelerate the center of mass." }],
				{ input: 48_100, output: 1_200, cacheRead: 1_000, totalTokens: 50_300 },
				"stop",
				baseMs + 6_000,
			),
			agyAssistant(
				"u31_m10_q2",
				[{ type: "toolCall", id: "tc_u31_q2", name: "quiz", arguments: { type: "check", nodeId: "real-interactions-only", question: "Push dashboard from inside car on frictionless ice?" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 7_000,
			),
			quizToolResult("u31_m11_q2_res", "tc_u31_q2", "check", "Push dashboard from inside car on frictionless ice?", baseMs + 7_500),
			// Settled check #3 (predict): f-equals-ma-accounting
			agyAssistant(
				"u31_m12_teach_fma",
				[{ type: "text", text: "F = ma equates real forces on the left to mass times acceleration on the right." }],
				{ input: 49_500, output: 1_100, cacheRead: 1_500, totalTokens: 52_100 },
				"stop",
				baseMs + 8_000,
			),
			agyAssistant(
				"u31_m13_q3",
				[{ type: "toolCall", id: "tc_u31_q3", name: "quiz", arguments: { type: "predict", nodeId: "f-equals-ma-accounting", question: "What happens if you add ma on the FBD and also set sum F = ma?" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 9_000,
			),
			quizToolResult("u31_m14_q3_res", "tc_u31_q3", "predict", "What happens if you add ma on the FBD and also set sum F = ma?", baseMs + 9_500),
			agyAssistant(
				"u31_m15_ask_fbds",
				[{ type: "text", text: "Now draw three honest Free-Body Diagrams on the Drawing Pad for honest-fbds." }],
				{ input: 51_033, output: 2_991, cacheRead: 0, totalTokens: 53_102 },
				"stop",
				baseMs + 10_000,
			),
			// 3 Drawing Pad image messages on `honest-fbds`
			{
				id: "u31_m16_fbd1",
				role: "user",
				content: [
					{ type: "text", text: "FBD 1: block on elevator floor" },
					{ type: "image", data: TINY_PNG_BASE64, mimeType: "image/png" },
				],
				timestamp: baseMs + 11_000,
			},
			agyAssistant(
				"u31_m17_fbd1_fb",
				[{ type: "text", text: "Clean FBD 1 — only real normal force N and weight mg." }],
				{ input: 3_287, output: 1_994, cacheRead: 51_034, totalTokens: 55_567 },
				"stop",
				baseMs + 12_000,
			),
			{
				id: "u31_m18_fbd2",
				role: "user",
				content: [
					{ type: "text", text: "FBD 2: stacked blocks with horizontal push" },
					{ type: "image", data: TINY_PNG_BASE64, mimeType: "image/png" },
				],
				timestamp: baseMs + 13_000,
			},
			agyAssistant(
				"u31_m19_fbd2_fb",
				[{ type: "text", text: "Clean FBD 2 — internal contact pair separated properly." }],
				{ input: 2_520, output: 2_094, cacheRead: 54_322, totalTokens: 58_231 },
				"stop",
				baseMs + 14_000,
			),
			{
				id: "u31_m20_fbd3",
				role: "user",
				content: [
					{ type: "text", text: "FBD 3: block on frictionless incline with rope tension" },
					{ type: "image", data: TINY_PNG_BASE64, mimeType: "image/png" },
				],
				timestamp: baseMs + 15_000,
			},
			// Turn 18–22 Antigravity cumulative ACP usage sequence: 59.5k -> 125.3k -> 199.2k across zero-usage tool steps!
			agyAssistant(
				"u31_m21_t18_59k",
				[{ type: "text", text: "All three FBDs are honest! Next, let's check componentwise dynamics on the incline." }],
				{ input: 2_644, output: 3_589, cacheRead: 56_843, totalTokens: 61_950 },
				"stop",
				baseMs + 16_000,
			),
			// Settled check #4 (check): componentwise-dynamics (zero-usage ACP tool step)
			agyAssistant(
				"u31_m22_t19_q4",
				[{ type: "toolCall", id: "tc_u31_q4", name: "quiz", arguments: { type: "check", nodeId: "componentwise-dynamics", question: "Acceleration of mass m pulled up a frictionless incline of angle theta by tension T?" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 17_000,
			),
			quizToolResult("u31_m23_q4_res", "tc_u31_q4", "check", "Acceleration of mass m pulled up a frictionless incline of angle theta by tension T?", baseMs + 17_500),
			agyAssistant(
				"u31_m24_t20_125k",
				[{ type: "text", text: "Right: a = T/m - g sin(theta). Let's do one final vertical spring check." }],
				{ input: 5_266, output: 2_418, cacheRead: 120_102, totalTokens: 126_947 },
				"stop",
				baseMs + 18_000,
			),
			// Turn 21–22: 2 consecutive zero-usage ACP tool steps (read_material + quiz) -> cumulative 3-step sum 199.2k!
			agyAssistant(
				"u31_m25_t21_read",
				[{ type: "toolCall", id: "tc_u31_read", name: "read_material", arguments: { sourceId: SYNTH_V8_IDS.sources.mechPdf, pageStart: 50, pageEnd: 51 } }],
				zeroUsage(),
				"toolUse",
				baseMs + 19_000,
			),
			{
				id: "u31_m26_read_res",
				role: "toolResult",
				toolCallId: "tc_u31_read",
				toolName: "read_material",
				content: [{ type: "text", text: "Page 50-51: Vertical spring release check." }],
				details: { ok: true },
				isError: false,
				timestamp: baseMs + 19_200,
			},
			// Settled check #5 (check): componentwise-dynamics
			agyAssistant(
				"u31_m27_t21_q5",
				[{ type: "toolCall", id: "tc_u31_q5", name: "quiz", arguments: { type: "check", nodeId: "componentwise-dynamics", question: "Vertical spring stretched by d = 3mg/k and released: initial upward acceleration?" } }],
				zeroUsage(),
				"toolUse",
				baseMs + 20_000,
			),
			quizToolResult("u31_m28_q5_res", "tc_u31_q5", "check", "Vertical spring stretched by d = 3mg/k and released: initial upward acceleration?", baseMs + 20_500),
			agyAssistant(
				"u31_m29_t22_199k",
				[{ type: "text", text: "Exact: 3mg - mg = 2mg gives a = 2g upward." }],
				{ input: 9_272, output: 2_147, cacheRead: 189_956, totalTokens: 200_838 },
				"stop",
				baseMs + 21_000,
			),
			// Historical false compaction marker triggered at ~199k before WS-6 normalization!
			{
				id: "u31_m30_compaction",
				role: "custom",
				customType: "compaction",
				content: "[Compacted earlier transcript]",
				display: true,
				details: {
					firstKeptMessageId: "u31_m24_t20_125k",
					tokensBefore: 199_228,
					model: "antigravity:gemini-4-neon",
					at: baseIso,
				},
				timestamp: baseMs + 22_000,
			},
			agyAssistant(
				"u31_m31_post_compact",
				[{ type: "text", text: "Unit 3.1 recap ready." }],
				{ input: 58_207, output: 583, cacheRead: 0, totalTokens: 58_584 },
				"stop",
				baseMs + 23_000,
			),
		];

		insertChat.run(
			SYNTH_V8_IDS.chats.unit31Lesson,
			"Unit 3.1: Newton's Laws and Honest FBDs",
			"teach",
			baseIso,
			baseIso,
			unit31Messages.length,
			"teach",
			JSON.stringify(unit31Tree),
			SYNTH_V8_IDS.curricula.mechanics,
			SYNTH_V8_IDS.units.newtonsLaws,
		);
		insertUnitSession.run(
			SYNTH_V8_IDS.curricula.mechanics,
			SYNTH_V8_IDS.units.newtonsLaws,
			SYNTH_V8_IDS.chats.unit31Lesson,
			"lesson",
			baseIso,
		);
		for (let seq = 0; seq < unit31Messages.length; seq++) {
			const msg = unit31Messages[seq]!;
			const plain =
				typeof msg.content === "string"
					? msg.content
					: Array.isArray(msg.content)
						? (msg.content as Array<{ text?: string }>).map((b) => b.text ?? "").join(" ")
						: "";
			insertMessage.run(
				SYNTH_V8_IDS.chats.unit31Lesson,
				seq,
				String(msg.id),
				String(msg.role),
				typeof msg.customType === "string" ? msg.customType : null,
				Number(msg.timestamp ?? baseMs),
				JSON.stringify(msg),
				plain,
			);
			if (plain.trim()) {
				insertChatFts.run(SYNTH_V8_IDS.chats.unit31Lesson, String(msg.id), plain);
			}
		}

		// 25 Sky nodes extracted from Unit 3.1 Lesson (0 sky_node_evidence rows pre-migration!)
		const u31ProvenanceAnchors = [
			"u31_m06_teach_inertia",
			"u31_m09_teach_real",
			"u31_m12_teach_fma",
			"u31_m15_ask_fbds",
			"u31_m21_t18_59k",
		];
		for (let i = 0; i < unit31SkyNodeIds.length; i++) {
			const nodeId = unit31SkyNodeIds[i]!;
			const anchorMsg = u31ProvenanceAnchors[i % u31ProvenanceAnchors.length]!;
			insertGraphNode.run(
				nodeId,
				`Mechanics Star ${i + 1}`,
				`Newtonian principle #${i + 1} verified during Unit 3.1.`,
				baseIso,
				JSON.stringify([{ chatId: SYNTH_V8_IDS.chats.unit31Lesson, messageId: anchorMsg }]),
			);
		}

		// ── 4. Standalone Binary Search Lesson Chat (`chat_synth_binsearch`) ────
		const bsTree = {
			version: 1,
			nodes: [
				{ id: "elimination-invariant", title: "Invariant-preserving elimination" },
				{ id: "open-sentinel-loop", title: "Open-sentinel loop termination" },
			],
			edges: [{ from: "elimination-invariant", to: "open-sentinel-loop" }],
		};
		const bsMessages: Array<Record<string, unknown>> = [
			{ id: "bs_m00_user", role: "user", content: "Teach me binary search intuition and implementation.", timestamp: baseMs - 60_000 },
			agyAssistant(
				"bs_m01_teach_inv",
				[{ type: "text", text: "Binary search only requires an invariant-preserving elimination test at mid, not global sortedness." }],
				{ input: 2_000, output: 300, cacheRead: 0, totalTokens: 2_300 },
				"stop",
				baseMs - 55_000,
			),
			agyAssistant(
				"bs_m02_q1",
				[{ type: "toolCall", id: "tc_bs_q1", name: "quiz", arguments: { type: "check", nodeId: "elimination-invariant", question: "Weakest condition for O(log n) binary search?" } }],
				zeroUsage(),
				"toolUse",
				baseMs - 50_000,
			),
			quizToolResult("bs_m03_q1_res", "tc_bs_q1", "check", "Weakest condition for O(log n) binary search?", baseMs - 49_000),
			agyAssistant(
				"bs_m04_teach_loop",
				[{ type: "text", text: "Use open sentinels lo = -1, hi = n with while (hi - lo > 1) so mid always stays strictly inside." }],
				{ input: 2_400, output: 350, cacheRead: 1_800, totalTokens: 4_550 },
				"stop",
				baseMs - 45_000,
			),
			agyAssistant(
				"bs_m05_q2",
				[{ type: "toolCall", id: "tc_bs_q2", name: "quiz", arguments: { type: "check", nodeId: "open-sentinel-loop", question: "Which loop guard terminates with lo = last False and hi = first True?" } }],
				zeroUsage(),
				"toolUse",
				baseMs - 40_000,
			),
			quizToolResult("bs_m06_q2_res", "tc_bs_q2", "check", "Which loop guard terminates with lo = last False and hi = first True?", baseMs - 39_000),
		];
		insertChat.run(
			SYNTH_V8_IDS.chats.binarySearchLesson,
			"Binary search intuition and implementation",
			"teach",
			baseIso,
			baseIso,
			bsMessages.length,
			"teach",
			JSON.stringify(bsTree),
			null,
			null,
		);
		for (let seq = 0; seq < bsMessages.length; seq++) {
			const msg = bsMessages[seq]!;
			const plain =
				typeof msg.content === "string"
					? msg.content
					: Array.isArray(msg.content)
						? (msg.content as Array<{ text?: string }>).map((b) => b.text ?? "").join(" ")
						: "";
			insertMessage.run(
				SYNTH_V8_IDS.chats.binarySearchLesson,
				seq,
				String(msg.id),
				String(msg.role),
				null,
				Number(msg.timestamp ?? baseMs),
				JSON.stringify(msg),
				plain,
			);
			if (plain.trim()) {
				insertChatFts.run(SYNTH_V8_IDS.chats.binarySearchLesson, String(msg.id), plain);
			}
		}

		const bsSkyNodes = [
			{ id: "n_synth_bs_01", name: "Binary search elimination invariant", msg: "bs_m01_teach_inv" },
			{ id: "n_synth_bs_02", name: "No sortedness requirement", msg: "bs_m01_teach_inv" },
			{ id: "n_synth_bs_03", name: "Open-sentinel loop termination", msg: "bs_m04_teach_loop" },
		];
		for (const n of bsSkyNodes) {
			insertGraphNode.run(
				n.id,
				n.name,
				`${n.name} — standalone binary search concept.`,
				baseIso,
				JSON.stringify([{ chatId: SYNTH_V8_IDS.chats.binarySearchLesson, messageId: n.msg }]),
			);
		}

		// ── 5. Empirical Pre-v9 Orphans (3 jobs, 23 chat_messages_fts, 3 source_placements) ──
		const insertOrphanJob = db.prepare(
			`INSERT INTO jobs (id, kind, chat_id, tool_call_id, status, activity, created_at, updated_at)
			 VALUES (?, 'research', ?, ?, 'done', 'finished', ?, ?)`,
		);
		for (let i = 1; i <= 3; i++) {
			insertOrphanJob.run(`job_synth_orphan_${i}`, `chat_deleted_orphan_${i}`, `tc_orph_${i}`, baseIso, baseIso);
		}

		for (let i = 1; i <= 23; i++) {
			insertChatFts.run(
				`chat_deleted_arch_${((i - 1) % 3) + 1}`,
				`msg_orphan_fts_${i}`,
				`Orphan FTS row ${i} from deleted architect chat`,
			);
		}

		const insertPlacement = db.prepare(
			`INSERT INTO source_placements (source_id, folder_id, name) VALUES (?, NULL, ?)`,
		);
		for (let i = 1; i <= 3; i++) {
			insertPlacement.run(`chat_deleted_orphan_${i}`, `Deleted Chat Placement ${i}`);
		}

		db.exec("PRAGMA user_version = 8;");
		db.exec("COMMIT");

		return {
			dbPath,
			ids: SYNTH_V8_IDS,
			counts: {
				curricula: 4,
				units: 68,
				sources: 4,
				chunks: 1321,
				orphanJobs: 3,
				orphanChatFts: 23,
				orphanPlacements: 3,
				unit31SkyNodes: unit31SkyNodeIds.length,
			},
		};
	} finally {
		db.close();
	}
}
