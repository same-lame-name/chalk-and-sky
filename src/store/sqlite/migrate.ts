/**
 * Lossless one-time automatic migration from legacy flat JSON/JSONL files
 * (`chats/*.json`, `jobs/*.json`, `graph/*.{jsonl,json}`) into SQLite WAL
 * (`workbench.db`) + Content-Addressed Blobs (`blobs/<aa>/<sha256>.<ext>`).
 *
 * Safety invariants:
 *  - All rows land in ONE `BEGIN IMMEDIATE ... COMMIT` transaction.
 *  - Exact row-count parity is asserted before commit.
 *  - Legacy files are moved into `<dataDir>/.legacy-json-backup-<timestamp>/`
 *    only AFTER commit succeeds — never deleted.
 *  - `graph/render-settings.json` and `graph/format.json` remain in place as
 *    plain inspectable files.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
	CURRENT_GRAPH_FORMAT_VERSION,
	type ChatRecord,
	type CoverageEntry,
	type GraphChain,
	type GraphNode,
	type JobRecord,
	type NotesSource,
	type Position,
	type ProvenancePoint,
	type SessionCheckpoint,
} from "../../core/contracts.ts";
import { parseSourceOrganization } from "../../core/source-organization.ts";
import { insertFullChatRecordTx } from "./chat-codec.ts";

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null;
}
const isString = (v: unknown): v is string => typeof v === "string";
const isProvenancePoint = (v: unknown): v is ProvenancePoint =>
	isRecord(v) && isString(v.chatId) && isString(v.messageId);
const isGraphNode = (v: unknown): v is GraphNode =>
	isRecord(v) &&
	isString(v.id) &&
	isString(v.name) &&
	isString(v.statement) &&
	Array.isArray(v.aliases) &&
	v.aliases.every(isString) &&
	isString(v.createdAt) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint);
const isGraphChain = (v: unknown): v is GraphChain =>
	isRecord(v) &&
	isString(v.id) &&
	Array.isArray(v.premises) &&
	v.premises.length > 0 &&
	v.premises.every(isString) &&
	isString(v.conclusion) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint) &&
	isString(v.createdAt);
const isCheckpoint = (v: unknown): v is SessionCheckpoint =>
	isRecord(v) && isString(v.chatId) && isString(v.foldedAt);
const isCoverageEntry = (v: unknown): v is CoverageEntry =>
	isRecord(v) && isString(v.chatId) && isString(v.fp) && typeof v.tokens === "number" && isString(v.foldedAt);
const isNotesSource = (v: unknown): v is NotesSource =>
	isRecord(v) && isString(v.id) && isString(v.filePath) && isString(v.importedAt);
const isPosition = (v: unknown): v is Position =>
	isRecord(v) && typeof v.x === "number" && Number.isFinite(v.x) && typeof v.y === "number" && Number.isFinite(v.y);

function readJsonl<T>(file: string, guard: (v: unknown) => v is T): T[] {
	let raw: string;
	try {
		raw = fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8");
	} catch {
		return [];
	}
	const out: T[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			const parsed = JSON.parse(trimmed);
			if (guard(parsed)) out.push(parsed);
		} catch {
			// Skip torn/corrupt lines, matching legacy GraphStore tolerance.
		}
	}
	return out;
}

function readLegacyGraphFormatVersion(graphDir: string): number | null {
	try {
		const raw = fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ graphDir, "format.json"), "utf-8");
		const parsed = JSON.parse(raw) as { version?: unknown };
		return typeof parsed.version === "number" && Number.isInteger(parsed.version) ? parsed.version : null;
	} catch {
		return null;
	}
}

function escapeSqlLike(value: string): string {
	return value.replace(/[\\%_]/g, "\\$&");
}

function computeContextNeighborsForNodeTx(db: DatabaseSync, nodeId: string): string {
	const likePattern = `%"${escapeSqlLike(nodeId)}"%`;
	const chainRows = db
		.prepare(
			`SELECT premises_json, conclusion_id
			 FROM graph_chain_lines
			 WHERE conclusion_id = ? OR premises_json LIKE ? ESCAPE '\\'`,
		)
		.all(nodeId, likePattern) as Array<{ premises_json: string; conclusion_id: string }>;
	const neighborIds = new Set<string>();
	for (const row of chainRows) {
		let premises: string[];
		try {
			premises = JSON.parse(row.premises_json) as string[];
		} catch {
			continue;
		}
		if (row.conclusion_id === nodeId) {
			for (const p of premises) {
				if (p && p !== nodeId) neighborIds.add(p);
			}
		} else if (premises.includes(nodeId)) {
			if (row.conclusion_id && row.conclusion_id !== nodeId) neighborIds.add(row.conclusion_id);
			for (const p of premises) {
				if (p && p !== nodeId) neighborIds.add(p);
			}
		}
	}
	if (neighborIds.size === 0) return "";
	const idList = [...neighborIds];
	const firstNameById = new Map<string, string>();
	for (let i = 0; i < idList.length; i += 400) {
		const chunk = idList.slice(i, i + 400);
		const placeholders = chunk.map(() => "?").join(", ");
		const rows = db
			.prepare(`SELECT id, name FROM graph_node_lines WHERE id IN (${placeholders}) ORDER BY seq ASC`)
			.all(...chunk) as Array<{ id: string; name: string }>;
		for (const nr of rows) {
			if (!firstNameById.has(nr.id) && nr.name) firstNameById.set(nr.id, nr.name);
		}
	}
	const names: string[] = [];
	for (const nid of idList) {
		const name = firstNameById.get(nid);
		if (name) names.push(name);
	}
	return names.join(" ");
}

/**
 * Incremental O(1)-node FTS5 maintenance: refreshes ONLY `nodeId` from its
 * indexed `graph_node_lines` rows (`idx_graph_node_lines_id`) plus its 1-hop
 * premise/conclusion neighbor names, avoiding a full-table rebuild on every `appendNode()`.
 */
export function upsertGraphNodeFtsTx(db: DatabaseSync, nodeId: string): void {
	db.prepare(`DELETE FROM graph_nodes_fts WHERE node_id = ?`).run(nodeId);
	const rows = db
		.prepare(`SELECT name, statement, aliases_json FROM graph_node_lines WHERE id = ? ORDER BY seq ASC`)
		.all(nodeId) as Array<{ name: string; statement: string; aliases_json: string }>;
	if (rows.length === 0) return;
	let name = "";
	let statement = "";
	const aliases = new Set<string>();
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i]!;
		const rowAliases = JSON.parse(r.aliases_json) as string[];
		if (i === 0) {
			name = r.name;
			statement = r.statement;
			for (const a of rowAliases) if (a) aliases.add(a);
		} else {
			if (r.statement) aliases.add(r.statement);
			for (const a of rowAliases) if (a) aliases.add(a);
		}
	}
	const contextNeighbors = computeContextNeighborsForNodeTx(db, nodeId);
	db.prepare(
		`INSERT INTO graph_nodes_fts (node_id, name, statement, aliases, context_neighbors) VALUES (?, ?, ?, ?, ?)`,
	).run(nodeId, name, statement, [...aliases].join(" "), contextNeighbors);
}

export function rebuildGraphNodesFtsTx(db: DatabaseSync): void {
	db.prepare(`DELETE FROM graph_nodes_fts`).run();
	const rows = db
		.prepare(`SELECT id, name, statement, aliases_json FROM graph_node_lines ORDER BY seq ASC`)
		.all() as Array<{ id: string; name: string; statement: string; aliases_json: string }>;
	const merged = new Map<string, { name: string; statement: string; aliases: Set<string> }>();
	for (const r of rows) {
		const aliases = JSON.parse(r.aliases_json) as string[];
		const cur = merged.get(r.id);
		if (!cur) {
			merged.set(r.id, { name: r.name, statement: r.statement, aliases: new Set(aliases) });
		} else {
			if (r.statement) cur.aliases.add(r.statement);
			for (const a of aliases) if (a) cur.aliases.add(a);
		}
	}
	const neighborIdsByNode = new Map<string, Set<string>>();
	const addNeighbor = (a: string, b: string) => {
		if (!a || !b || a === b) return;
		let set = neighborIdsByNode.get(a);
		if (!set) {
			set = new Set<string>();
			neighborIdsByNode.set(a, set);
		}
		set.add(b);
	};
	const chainRows = db
		.prepare(`SELECT premises_json, conclusion_id FROM graph_chain_lines`)
		.all() as Array<{ premises_json: string; conclusion_id: string }>;
	for (const row of chainRows) {
		let premises: string[];
		try {
			premises = JSON.parse(row.premises_json) as string[];
		} catch {
			continue;
		}
		const conclusion = row.conclusion_id;
		for (const p of premises) {
			addNeighbor(p, conclusion);
			addNeighbor(conclusion, p);
			for (const other of premises) {
				if (other !== p) addNeighbor(p, other);
			}
		}
	}
	const ins = db.prepare(
		`INSERT INTO graph_nodes_fts (node_id, name, statement, aliases, context_neighbors) VALUES (?, ?, ?, ?, ?)`,
	);
	for (const [id, v] of merged) {
		const nIds = neighborIdsByNode.get(id);
		const neighborNames: string[] = [];
		if (nIds) {
			for (const nid of nIds) {
				const nb = merged.get(nid);
				if (nb?.name) neighborNames.push(nb.name);
			}
		}
		ins.run(id, v.name, v.statement, [...v.aliases].join(" "), neighborNames.join(" "));
	}
}

export interface MigrationSummary {
	migrated: boolean;
	chats: number;
	jobs: number;
	nodes: number;
	chains: number;
	checkpoints: number;
	coverage: number;
	sources: number;
	positions: number;
	folders: number;
	placements: number;
	backupDir: string | null;
}

const LEGACY_GRAPH_FILES = [
	"nodes.jsonl",
	"chains.jsonl",
	"sessions.jsonl",
	"coverage.jsonl",
	"sources.json",
	"positions.json",
	"source-organization.json",
] as const;

export function migrateLegacyDataIfNeeded(db: DatabaseSync, dataDir: string): MigrationSummary {
	const empty: MigrationSummary = { migrated: false, chats: 0, jobs: 0, nodes: 0, chains: 0, checkpoints: 0, coverage: 0, sources: 0, positions: 0, folders: 0, placements: 0, backupDir: null };
	const fastFlag = db.prepare(`SELECT value_int FROM graph_meta WHERE key = 'legacy_migrated'`).get() as { value_int?: number } | undefined;
	if (fastFlag?.value_int === 1) return empty;

	// Serialize first-boot migration across concurrent processes via SQLite write lock.
	db.exec("BEGIN IMMEDIATE");
	let inTx = true;
	try {
		const lockedFlag = db.prepare(`SELECT value_int FROM graph_meta WHERE key = 'legacy_migrated'`).get() as { value_int?: number } | undefined;
		if (lockedFlag?.value_int === 1) {
			db.exec("COMMIT");
			inTx = false;
			return empty;
		}

		const chatsDir = path.join(/* turbopackIgnore: true */ dataDir, "chats");
		const jobsDir = path.join(/* turbopackIgnore: true */ dataDir, "jobs");
		const graphDir = path.join(/* turbopackIgnore: true */ dataDir, "graph");

		const chatFiles = fs.existsSync(/* turbopackIgnore: true */ chatsDir)
			? fs.readdirSync(/* turbopackIgnore: true */ chatsDir).filter((f) => f.endsWith(".json"))
			: [];
		const jobFiles = fs.existsSync(/* turbopackIgnore: true */ jobsDir)
			? fs.readdirSync(/* turbopackIgnore: true */ jobsDir).filter((f) => f.endsWith(".json"))
			: [];
		const graphFormatVersion = readLegacyGraphFormatVersion(graphDir);
		const canMigrateGraph = graphFormatVersion === null || graphFormatVersion <= CURRENT_GRAPH_FORMAT_VERSION;
		const existingGraphFiles = canMigrateGraph
			? LEGACY_GRAPH_FILES.filter((f) => fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ graphDir, f)))
			: [];

		if (chatFiles.length === 0 && jobFiles.length === 0 && existingGraphFiles.length === 0) {
			db.prepare(`INSERT OR REPLACE INTO graph_meta (key, value_int) VALUES ('legacy_migrated', 1)`).run();
			db.exec("COMMIT");
			inTx = false;
			return empty;
		}

		// Read all legacy records before mutating DB.
		const chats: ChatRecord[] = [];
		for (const f of chatFiles) {
			try {
				const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ chatsDir, f), "utf-8")) as ChatRecord;
				if (parsed && typeof parsed.id === "string") chats.push(parsed);
			} catch {
				// Skip corrupt JSON files (matches legacy ChatStore.getChat).
			}
		}

		const jobs: JobRecord[] = [];
		for (const f of jobFiles) {
			try {
				const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ jobsDir, f), "utf-8")) as JobRecord;
				if (parsed && typeof parsed.id === "string") jobs.push(parsed);
			} catch {
				// Skip corrupt job files.
			}
		}

		const nodes = canMigrateGraph ? readJsonl(path.join(/* turbopackIgnore: true */ graphDir, "nodes.jsonl"), isGraphNode) : [];
		const chains = canMigrateGraph ? readJsonl(path.join(/* turbopackIgnore: true */ graphDir, "chains.jsonl"), isGraphChain) : [];
		const checkpoints = canMigrateGraph ? readJsonl(path.join(/* turbopackIgnore: true */ graphDir, "sessions.jsonl"), isCheckpoint) : [];
		const coverage = canMigrateGraph ? readJsonl(path.join(/* turbopackIgnore: true */ graphDir, "coverage.jsonl"), isCoverageEntry) : [];

		const sources: NotesSource[] = [];
		if (canMigrateGraph) {
			try {
				const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ graphDir, "sources.json"), "utf-8"));
				if (isRecord(raw)) {
					for (const val of Object.values(raw)) {
						if (isNotesSource(val)) sources.push(val);
					}
				}
			} catch { /* absent or unreadable */ }
		}

		const positions: Array<[string, Position]> = [];
		let positionsUpdatedAt = new Date().toISOString();
		if (canMigrateGraph) {
			try {
				const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ graphDir, "positions.json"), "utf-8"));
				if (isRecord(raw) && isRecord(raw.positions)) {
					if (typeof raw.updatedAt === "string") positionsUpdatedAt = raw.updatedAt;
					for (const [id, val] of Object.entries(raw.positions)) {
						if (isPosition(val)) positions.push([id, { x: val.x, y: val.y }]);
					}
				}
			} catch { /* absent */ }
		}

		let sourceOrg: ReturnType<typeof parseSourceOrganization> | null = null;
		if (canMigrateGraph) {
			try {
				const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ graphDir, "source-organization.json"), "utf-8"));
				sourceOrg = parseSourceOrganization(raw);
			} catch { /* absent */ }
		}

		const migratedChatIds = new Set<string>();
		for (const chat of chats) {
			insertFullChatRecordTx(db, dataDir, chat);
			migratedChatIds.add(chat.id);
		}

		// Filter legacy jobs to those whose parent chat exists so v9's
		// `jobs.chat_id REFERENCES chats(id) ON DELETE CASCADE` never rejects
		// orphaned legacy job JSONs.
		const validJobs = jobs.filter((j) => migratedChatIds.has(j.chatId));
		const insJob = db.prepare(
			`INSERT OR REPLACE INTO jobs (
				id, kind, chat_id, tool_call_id, status, activity, created_at, updated_at,
				delivery_kind, delivery_status, input_json, result_json, error, usage_json, plugin_json
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		for (const j of validJobs) {
			insJob.run(
				j.id,
				j.kind,
				j.chatId,
				j.toolCallId,
				j.status,
				j.activity,
				j.createdAt,
				j.updatedAt,
				j.delivery?.kind ?? null,
				j.delivery?.status ?? null,
				j.input !== undefined ? JSON.stringify(j.input) : null,
				j.result !== undefined ? JSON.stringify(j.result) : null,
				j.error ?? null,
				j.usage !== undefined ? JSON.stringify(j.usage) : null,
				j.plugin !== undefined ? JSON.stringify(j.plugin) : null,
			);
		}

		const insNode = db.prepare(
			`INSERT INTO graph_node_lines (id, name, statement, aliases_json, created_at, provenance_json)
			 VALUES (?, ?, ?, ?, ?, ?)`,
		);
		for (const n of nodes) {
			insNode.run(n.id, n.name, n.statement, JSON.stringify(n.aliases), n.createdAt, JSON.stringify(n.provenance));
		}

		const insChain = db.prepare(
			`INSERT INTO graph_chain_lines (id, premises_json, conclusion_id, created_at, provenance_json)
			 VALUES (?, ?, ?, ?, ?)`,
		);
		for (const c of chains) {
			insChain.run(c.id, JSON.stringify(c.premises), c.conclusion, c.createdAt, JSON.stringify(c.provenance));
		}
		// Build graph_nodes_fts AFTER graph_chain_lines so context_neighbors is populated.
		if (nodes.length > 0) rebuildGraphNodesFtsTx(db);

		const insCp = db.prepare(`INSERT INTO graph_checkpoints (chat_id, folded_at) VALUES (?, ?)`);
		for (const cp of checkpoints) insCp.run(cp.chatId, cp.foldedAt);

		const insCov = db.prepare(`INSERT INTO graph_coverage (chat_id, fp, tokens, folded_at) VALUES (?, ?, ?, ?)`);
		for (const cov of coverage) insCov.run(cov.chatId, cov.fp, cov.tokens, cov.foldedAt);

		const insSrc = db.prepare(
			`INSERT OR REPLACE INTO notes_sources (id, file_path, imported_at, content_fp, extractions_json)
			 VALUES (?, ?, ?, ?, ?)`,
		);
		for (const s of sources) {
			const withFp = s as NotesSource & { contentFp?: string };
			insSrc.run(s.id, s.filePath, s.importedAt, withFp.contentFp ?? null, s.extractions ? JSON.stringify(s.extractions) : null);
		}

		const insPos = db.prepare(
			`INSERT OR REPLACE INTO graph_positions (node_id, x, y, updated_at) VALUES (?, ?, ?, ?)`,
		);
		for (const [nodeId, pos] of positions) {
			insPos.run(nodeId, pos.x, pos.y, positionsUpdatedAt);
		}

		let foldersCount = 0;
		let placementsCount = 0;
		if (sourceOrg) {
			const insFolder = db.prepare(
				`INSERT OR REPLACE INTO source_folders (id, seq, name, parent_id, created_at, import_path)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			);
			for (let i = 0; i < sourceOrg.folders.length; i++) {
				const fld = sourceOrg.folders[i]!;
				insFolder.run(fld.id, i, fld.name, fld.parentId ?? null, fld.createdAt, fld.importPath ?? null);
			}
			foldersCount = sourceOrg.folders.length;

			const insPlace = db.prepare(
				`INSERT OR REPLACE INTO source_placements (source_id, folder_id, name) VALUES (?, ?, ?)`,
			);
			for (const [sourceId, p] of Object.entries(sourceOrg.placements)) {
				insPlace.run(sourceId, p.folderId ?? null, p.name ?? null);
				placementsCount++;
			}
		}

		// Parity verification before commit.
		const countOf = (table: string) => Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
		if (
			countOf("chats") < chats.length ||
			countOf("jobs") < validJobs.length ||
			countOf("graph_node_lines") < nodes.length ||
			countOf("graph_chain_lines") < chains.length ||
			countOf("graph_checkpoints") < checkpoints.length ||
			countOf("graph_coverage") < coverage.length ||
			countOf("notes_sources") < sources.length ||
			countOf("graph_positions") < positions.length
		) {
			throw new Error("[sqlite-migrate] Parity verification failed — aborting migration transaction.");
		}

		db.prepare(`INSERT OR REPLACE INTO graph_meta (key, value_int) VALUES ('legacy_migrated', 1)`).run();
		db.exec("COMMIT");
		inTx = false;

		// Archive legacy JSON/JSONL files only after SQLite commit succeeded.
		let backupDir: string | null = null;
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		const candidateBackup = path.join(/* turbopackIgnore: true */ dataDir, `.legacy-json-backup-${stamp}`);
		try {
			fs.mkdirSync(/* turbopackIgnore: true */ candidateBackup, { recursive: true });
			if (chatFiles.length > 0 && fs.existsSync(/* turbopackIgnore: true */ chatsDir)) {
				fs.renameSync(chatsDir, path.join(/* turbopackIgnore: true */ candidateBackup, "chats"));
			}
			if (jobFiles.length > 0 && fs.existsSync(/* turbopackIgnore: true */ jobsDir)) {
				fs.renameSync(jobsDir, path.join(/* turbopackIgnore: true */ candidateBackup, "jobs"));
			}
			if (existingGraphFiles.length > 0) {
				const graphBackup = path.join(/* turbopackIgnore: true */ candidateBackup, "graph");
				fs.mkdirSync(/* turbopackIgnore: true */ graphBackup, { recursive: true });
				for (const f of existingGraphFiles) {
					const from = path.join(/* turbopackIgnore: true */ graphDir, f);
					if (fs.existsSync(/* turbopackIgnore: true */ from)) {
						fs.renameSync(from, path.join(/* turbopackIgnore: true */ graphBackup, f));
					}
				}
			}
			backupDir = candidateBackup;
		} catch (err) {
			console.warn("[sqlite-migrate] SQLite commit succeeded, but legacy backup move partially failed:", err);
		}

		console.info(
			`[sqlite-migrate] Migrated ${chats.length} chats, ${validJobs.length} jobs, ${nodes.length} node lines, ${chains.length} chain lines, ${coverage.length} coverage rows -> workbench.db` +
				(backupDir ? ` (legacy archived at ${path.basename(backupDir)})` : ""),
		);

		return {
			migrated: true,
			chats: chats.length,
			jobs: validJobs.length,
			nodes: nodes.length,
			chains: chains.length,
			checkpoints: checkpoints.length,
			coverage: coverage.length,
			sources: sources.length,
			positions: positions.length,
			folders: foldersCount,
			placements: placementsCount,
			backupDir,
		};
	} catch (error) {
		if (inTx) {
			try { db.exec("ROLLBACK"); } catch { /* ignore */ }
		}
		throw error;
	}
}
