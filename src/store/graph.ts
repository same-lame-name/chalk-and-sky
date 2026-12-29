/**
 * GraphStore — SQLite WAL + FTS5 adapter (`workbench.db`).
 *
 * Preserves exact line-granular ledger semantics (`graph_node_lines`,
 * `graph_chain_lines`, `graph_checkpoints`, `graph_coverage`, `notes_sources`,
 * `graph_positions`) while replacing linear JSONL re-parses and full-file
 * rewrites with indexed transactional SQLite queries and a monotonic
 * `graph_meta.revision` counter.
 */

import { assertGraphFormat, ensureGraphFormat } from "./graph-format.ts";
import type {
	CoverageEntry,
	ExtractionRunUsage,
	GraphChain,
	GraphNode,
	NotesSource,
	Position,
	SessionCheckpoint,
} from "../core/contracts.ts";
import type { GraphStore } from "../core/ports.ts";
import { buildSafeFtsQuery } from "../core/fts-query.ts";
import { bumpGraphRevision, getGraphRevision, withDb, withTransaction } from "./sqlite/db.ts";
import { rebuildGraphNodesFtsTx, upsertGraphNodeFtsTx } from "./sqlite/migrate.ts";

export const graphStore: GraphStore = {
	appendNode(node: GraphNode): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(
					`INSERT INTO graph_node_lines (id, name, statement, aliases_json, created_at, provenance_json)
					 VALUES (?, ?, ?, ?, ?, ?)`,
				).run(
					node.id,
					node.name,
					node.statement,
					JSON.stringify(node.aliases),
					node.createdAt,
					JSON.stringify(node.provenance),
				);
				upsertGraphNodeFtsTx(db, node.id);
				bumpGraphRevision(db);
			});
		});
	},

	readNodes(): GraphNode[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT id, name, statement, aliases_json, created_at, provenance_json FROM graph_node_lines ORDER BY seq ASC`)
				.all() as Array<{
				id: string;
				name: string;
				statement: string;
				aliases_json: string;
				created_at: string;
				provenance_json: string;
			}>;
			return rows.map((r) => ({
				id: r.id,
				name: r.name,
				statement: r.statement,
				aliases: JSON.parse(r.aliases_json),
				createdAt: r.created_at,
				provenance: JSON.parse(r.provenance_json),
			}));
		});
	},

	hasAnyNodes(): boolean {
		assertGraphFormat();
		return withDb((db) => {
			const row = db.prepare(`SELECT 1 AS found FROM graph_node_lines LIMIT 1`).get() as { found?: number } | undefined;
			return row?.found === 1;
		});
	},

	appendChain(assertion: GraphChain): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(
					`INSERT INTO graph_chain_lines (id, premises_json, conclusion_id, created_at, provenance_json)
					 VALUES (?, ?, ?, ?, ?)`,
				).run(
					assertion.id,
					JSON.stringify(assertion.premises),
					assertion.conclusion,
					assertion.createdAt,
					JSON.stringify(assertion.provenance),
				);
				// Keep 1-hop context_neighbors fresh on every premise and conclusion node.
				const affected = new Set<string>([assertion.conclusion, ...assertion.premises]);
				for (const nodeId of affected) {
					upsertGraphNodeFtsTx(db, nodeId);
				}
				bumpGraphRevision(db);
			});
		});
	},

	readChains(): GraphChain[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT id, premises_json, conclusion_id, created_at, provenance_json FROM graph_chain_lines ORDER BY seq ASC`)
				.all() as Array<{
				id: string;
				premises_json: string;
				conclusion_id: string;
				created_at: string;
				provenance_json: string;
			}>;
			return rows.map((r) => ({
				id: r.id,
				premises: JSON.parse(r.premises_json),
				conclusion: r.conclusion_id,
				createdAt: r.created_at,
				provenance: JSON.parse(r.provenance_json),
			}));
		});
	},

	appendCheckpoint(checkpoint: SessionCheckpoint): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(`INSERT INTO graph_checkpoints (chat_id, folded_at) VALUES (?, ?)`).run(
					checkpoint.chatId,
					checkpoint.foldedAt,
				);
				bumpGraphRevision(db);
			});
		});
	},

	readCheckpoints(): SessionCheckpoint[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT chat_id, folded_at FROM graph_checkpoints ORDER BY seq ASC`)
				.all() as Array<{ chat_id: string; folded_at: string }>;
			return rows.map((r) => ({ chatId: r.chat_id, foldedAt: r.folded_at }));
		});
	},

	appendCoverage(entry: CoverageEntry): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(`INSERT INTO graph_coverage (chat_id, fp, tokens, folded_at) VALUES (?, ?, ?, ?)`).run(
					entry.chatId,
					entry.fp,
					entry.tokens,
					entry.foldedAt,
				);
				bumpGraphRevision(db);
			});
		});
	},

	readCoverage(): CoverageEntry[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT chat_id, fp, tokens, folded_at FROM graph_coverage ORDER BY seq ASC`)
				.all() as Array<{ chat_id: string; fp: string; tokens: number; folded_at: string }>;
			return rows.map((r) => ({
				chatId: r.chat_id,
				fp: r.fp,
				tokens: r.tokens,
				foldedAt: r.folded_at,
			}));
		});
	},

	readCoverageForChat(chatId: string): CoverageEntry[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT chat_id, fp, tokens, folded_at FROM graph_coverage WHERE chat_id = ? ORDER BY seq ASC`)
				.all(chatId) as Array<{ chat_id: string; fp: string; tokens: number; folded_at: string }>;
			return rows.map((r) => ({
				chatId: r.chat_id,
				fp: r.fp,
				tokens: r.tokens,
				foldedAt: r.folded_at,
			}));
		});
	},

	upsertSource(source: NotesSource): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				const existing = db
					.prepare(`SELECT extractions_json FROM notes_sources WHERE id = ?`)
					.get(source.id) as { extractions_json: string | null } | undefined;
				const extractionsJson = existing
					? existing.extractions_json
					: source.extractions
						? JSON.stringify(source.extractions)
						: null;
				const withFp = source as NotesSource & { contentFp?: string };
				db.prepare(
					`INSERT OR REPLACE INTO notes_sources (id, file_path, imported_at, content_fp, extractions_json)
					 VALUES (?, ?, ?, ?, ?)`,
				).run(source.id, source.filePath, source.importedAt, withFp.contentFp ?? null, extractionsJson);
				bumpGraphRevision(db);
			});
		});
	},

	readSources(): NotesSource[] {
		assertGraphFormat();
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT id, file_path, imported_at, content_fp, extractions_json FROM notes_sources`)
				.all() as Array<{
				id: string;
				file_path: string;
				imported_at: string;
				content_fp: string | null;
				extractions_json: string | null;
			}>;
			return rows.map((r) => ({
				id: r.id,
				filePath: r.file_path,
				importedAt: r.imported_at,
				...(r.content_fp ? { contentFp: r.content_fp } : {}),
				...(r.extractions_json ? { extractions: JSON.parse(r.extractions_json) as ExtractionRunUsage[] } : {}),
			}));
		});
	},

	deleteSources(ids: ReadonlySet<string>): number {
		if (ids.size === 0) return 0;
		assertGraphFormat();
		return withDb((db) => {
			return withTransaction(db, () => {
				const del = db.prepare(`DELETE FROM notes_sources WHERE id = ?`);
				let removed = 0;
				for (const id of ids) removed += Number(del.run(id).changes);
				if (removed > 0) bumpGraphRevision(db);
				return removed;
			});
		});
	},

	appendSourceUsage(id: string, entry: ExtractionRunUsage): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				const row = db
					.prepare(`SELECT extractions_json FROM notes_sources WHERE id = ?`)
					.get(id) as { extractions_json: string | null } | undefined;
				if (!row) return;
				const current: ExtractionRunUsage[] = row.extractions_json ? JSON.parse(row.extractions_json) : [];
				if (current.some((r) => r.startedAt === entry.startedAt)) return;
				const next = [...current, entry];
				db.prepare(`UPDATE notes_sources SET extractions_json = ? WHERE id = ?`).run(JSON.stringify(next), id);
			});
		});
	},

	readPositions(): Record<string, Position> {
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT node_id, x, y FROM graph_positions`)
				.all() as Array<{ node_id: string; x: number; y: number }>;
			const out: Record<string, Position> = {};
			for (const r of rows) {
				if (Number.isFinite(r.x) && Number.isFinite(r.y)) out[r.node_id] = { x: r.x, y: r.y };
			}
			return out;
		});
	},

	writePositions(positions: Record<string, Position>): void {
		withDb((db) => {
			withTransaction(db, () => {
				const now = new Date().toISOString();
				db.prepare(`DELETE FROM graph_positions`).run();
				const ins = db.prepare(
					`INSERT INTO graph_positions (node_id, x, y, updated_at) VALUES (?, ?, ?, ?)`,
				);
				for (const [id, pos] of Object.entries(positions)) {
					if (Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
						ins.run(id, pos.x, pos.y, now);
					}
				}
				bumpGraphRevision(db);
			});
		});
	},

	rewriteLedgers(next: {
		nodes?: GraphNode[];
		chains?: GraphChain[];
		coverage?: CoverageEntry[];
		checkpoints?: SessionCheckpoint[];
	}): void {
		assertGraphFormat();
		ensureGraphFormat();
		withDb((db) => {
			withTransaction(db, () => {
				let changed = false;
				if (next.nodes !== undefined) {
					db.prepare(`DELETE FROM graph_node_lines`).run();
					const ins = db.prepare(
						`INSERT INTO graph_node_lines (id, name, statement, aliases_json, created_at, provenance_json)
						 VALUES (?, ?, ?, ?, ?, ?)`,
					);
					for (const n of next.nodes) {
						ins.run(n.id, n.name, n.statement, JSON.stringify(n.aliases), n.createdAt, JSON.stringify(n.provenance));
					}
					changed = true;
				}
				if (next.chains !== undefined) {
					db.prepare(`DELETE FROM graph_chain_lines`).run();
					const ins = db.prepare(
						`INSERT INTO graph_chain_lines (id, premises_json, conclusion_id, created_at, provenance_json)
						 VALUES (?, ?, ?, ?, ?)`,
					);
					for (const c of next.chains) {
						ins.run(c.id, JSON.stringify(c.premises), c.conclusion, c.createdAt, JSON.stringify(c.provenance));
					}
					changed = true;
				}
				// Rebuild graph_nodes_fts AFTER both node and chain tables settle so context_neighbors is fresh.
				if (next.nodes !== undefined || next.chains !== undefined) {
					rebuildGraphNodesFtsTx(db);
				}
				if (next.coverage !== undefined) {
					db.prepare(`DELETE FROM graph_coverage`).run();
					const ins = db.prepare(`INSERT INTO graph_coverage (chat_id, fp, tokens, folded_at) VALUES (?, ?, ?, ?)`);
					for (const cov of next.coverage) ins.run(cov.chatId, cov.fp, cov.tokens, cov.foldedAt);
					changed = true;
				}
				if (next.checkpoints !== undefined) {
					db.prepare(`DELETE FROM graph_checkpoints`).run();
					const ins = db.prepare(`INSERT INTO graph_checkpoints (chat_id, folded_at) VALUES (?, ?)`);
					for (const cp of next.checkpoints) ins.run(cp.chatId, cp.foldedAt);
					changed = true;
				}
				if (changed) bumpGraphRevision(db);
			});
		});
	},

	getRevision(): number {
		return withDb((db) => getGraphRevision(db));
	},

	getRevisionKey(): string {
		return withDb((db, resolvedDir) => `${resolvedDir}:${getGraphRevision(db)}`);
	},

	resolveCanonicalNodeId(id: string): string {
		if (!id) return id;
		return withDb((db) => {
			let current = id;
			const seen = new Set<string>([current]);
			for (let hop = 0; hop < 8; hop++) {
				const row = db
					.prepare(`SELECT canonical_id FROM graph_node_aliases WHERE alias_id = ?`)
					.get(current) as { canonical_id: string } | undefined;
				if (!row || !row.canonical_id || seen.has(row.canonical_id)) break;
				current = row.canonical_id;
				seen.add(current);
			}
			return current;
		});
	},

	readNodeAliases(): Record<string, string> {
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT alias_id, canonical_id FROM graph_node_aliases`)
				.all() as Array<{ alias_id: string; canonical_id: string }>;
			const out: Record<string, string> = {};
			for (const r of rows) out[r.alias_id] = r.canonical_id;
			return out;
		});
	},

	recordNodeAlias(aliasId: string, canonicalId: string, mergedAt = new Date().toISOString()): void {
		if (!aliasId || !canonicalId || aliasId === canonicalId) return;
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(
					`INSERT OR REPLACE INTO graph_node_aliases (alias_id, canonical_id, merged_at) VALUES (?, ?, ?)`,
				).run(aliasId, canonicalId, mergedAt);
				// Collapse transitive merge chains (A -> B, then B -> C becomes A -> C) to 1 hop.
				db.prepare(`UPDATE graph_node_aliases SET canonical_id = ? WHERE canonical_id = ?`).run(
					canonicalId,
					aliasId,
				);
				bumpGraphRevision(db);
			});
		});
	},

	deleteNodeAliasesFor(deadNodeIds: ReadonlySet<string>): number {
		if (deadNodeIds.size === 0) return 0;
		return withDb((db) => {
			return withTransaction(db, () => {
				const ids = [...deadNodeIds];
				let removed = 0;
				for (let i = 0; i < ids.length; i += 400) {
					const chunk = ids.slice(i, i + 400);
					const ph = chunk.map(() => "?").join(", ");
					const res = db
						.prepare(`DELETE FROM graph_node_aliases WHERE alias_id IN (${ph}) OR canonical_id IN (${ph})`)
						.run(...chunk, ...chunk);
					removed += Number(res.changes);
				}
				if (removed > 0) bumpGraphRevision(db);
				return removed;
			});
		});
	},

	searchNodes(query: string, limit = 100): Array<{ nodeId: string; name: string; statement: string; rank?: number }> {
		assertGraphFormat();
		const andQuery = buildSafeFtsQuery(query, "and");
		if (!andQuery) return [];
		const clampedLimit = Math.max(1, Math.min(limit, 500));
		const sql = `SELECT node_id, name, statement, bm25(graph_nodes_fts, 0.0, 4.0, 2.0, 1.5, 0.5) AS rank
			FROM graph_nodes_fts
			WHERE graph_nodes_fts MATCH ?
			ORDER BY rank ASC
			LIMIT ?`;
		return withDb((db) => {
			try {
				let rows = db.prepare(sql).all(andQuery, clampedLimit) as Array<{
					node_id: string;
					name: string;
					statement: string;
					rank: number;
				}>;
				if (rows.length === 0) {
					const orQuery = buildSafeFtsQuery(query, "or");
					if (orQuery && orQuery !== andQuery) {
						rows = db.prepare(sql).all(orQuery, clampedLimit) as Array<{
							node_id: string;
							name: string;
							statement: string;
							rank: number;
						}>;
					}
				}
				return rows.map((r) => ({ nodeId: r.node_id, name: r.name, statement: r.statement, rank: r.rank }));
			} catch {
				return [];
			}
		});
	},
};
