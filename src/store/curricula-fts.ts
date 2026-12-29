/**
 * Imperative Porter FTS5 index for Curricula & Curriculum Units (`curricula_fts`, `workbench.db v8`).
 *
 * Zero SQLite triggers — maintained transactionally alongside `curricula` and
 * `curriculum_units` mutations (matching `corpus_chunks_fts` & `graph_nodes_fts`).
 * Enables stemmed O(1) lexical search ("eigenvalue" <-> "eigenvalues") with
 * weighted title vs. body BM25 ranking instead of N+1 snapshot scans.
 */
import type { DatabaseSync } from "node:sqlite";
import { buildSafeFtsQuery } from "../core/fts-query.ts";
import { withDb } from "./sqlite/db.ts";

export interface CurriculumFtsHit {
	readonly id: string;
	readonly kind: "curriculum" | "unit";
	readonly curriculumId: string;
	readonly curriculumTitle: string;
	readonly title: string;
	readonly snippet: string;
	readonly score: number;
}

function tableExists(db: DatabaseSync, tableName: string): boolean {
	const row = db
		.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`)
		.get(tableName) as { found?: number } | undefined;
	return row?.found === 1;
}

function extractObjectivesText(objectivesJson: string | null | undefined): string {
	if (!objectivesJson) return "";
	try {
		const parsed = JSON.parse(objectivesJson);
		if (!Array.isArray(parsed)) return "";
		return parsed
			.map((o) => (o && typeof o === "object" && typeof (o as { text?: unknown }).text === "string" ? (o as { text: string }).text : ""))
			.filter(Boolean)
			.join("; ");
	} catch {
		return "";
	}
}

function extractSpineText(spineJson: string | null | undefined): string {
	if (!spineJson) return "";
	try {
		const parsed = JSON.parse(spineJson) as {
			authorLens?: unknown;
			keyDerivations?: unknown;
			commonPitfalls?: unknown;
		};
		const parts: string[] = [];
		if (typeof parsed.authorLens === "string" && parsed.authorLens.trim()) parts.push(parsed.authorLens.trim());
		if (Array.isArray(parsed.keyDerivations)) {
			parts.push(...parsed.keyDerivations.filter((v): v is string => typeof v === "string" && v.trim().length > 0));
		}
		if (Array.isArray(parsed.commonPitfalls)) {
			parts.push(...parsed.commonPitfalls.filter((v): v is string => typeof v === "string" && v.trim().length > 0));
		}
		return parts.join("; ");
	} catch {
		return "";
	}
}

/** Delete all `curricula_fts` rows for one curriculum inside an active transaction. */
export function deleteCurriculumFtsTx(db: DatabaseSync, curriculumId: string): void {
	if (!tableExists(db, "curricula_fts")) return;
	db.prepare(`DELETE FROM curricula_fts WHERE curriculum_id = ?`).run(curriculumId);
}

/** Synchronize `curricula_fts` rows for a single curriculum and all of its units inside an active transaction. */
export function syncCurriculumFtsTx(db: DatabaseSync, curriculumId: string): void {
	if (!tableExists(db, "curricula_fts")) return;
	db.prepare(`DELETE FROM curricula_fts WHERE curriculum_id = ?`).run(curriculumId);

	const curr = db
		.prepare(`SELECT id, title, goal FROM curricula WHERE id = ?`)
		.get(curriculumId) as { id: string; title: string; goal: string } | undefined;
	if (!curr) return;

	const ins = db.prepare(
		`INSERT INTO curricula_fts (doc_id, kind, curriculum_id, title, body) VALUES (?, ?, ?, ?, ?)`,
	);
	ins.run(`curr:${curr.id}`, "curriculum", curr.id, curr.title, curr.goal ?? "");

	if (!tableExists(db, "curriculum_units")) return;
	const unitCols = new Set(
		(db.prepare(`PRAGMA table_info(curriculum_units)`).all() as Array<{ name: string }>).map((c) => c.name),
	);
	const spineCol = unitCols.has("pedagogical_spine_json") ? "pedagogical_spine_json" : "'{}' AS pedagogical_spine_json";
	const units = db
		.prepare(
			`SELECT id, title, summary, objectives_json, ${spineCol}
			 FROM curriculum_units WHERE curriculum_id = ? ORDER BY order_index ASC`,
		)
		.all(curriculumId) as Array<{
		id: string;
		title: string;
		summary: string;
		objectives_json: string;
		pedagogical_spine_json: string;
	}>;

	const problemsByUnit = new Map<string, string[]>();
	if (tableExists(db, "curriculum_problems")) {
		const probRows = db
			.prepare(`SELECT unit_id, label, title FROM curriculum_problems WHERE curriculum_id = ? ORDER BY order_index ASC`)
			.all(curriculumId) as Array<{ unit_id: string; label: string; title: string }>;
		for (const p of probRows) {
			const entry = [p.label, p.title].filter((s) => s && s.trim()).join(" ");
			if (!entry) continue;
			const list = problemsByUnit.get(p.unit_id) ?? [];
			list.push(entry);
			problemsByUnit.set(p.unit_id, list);
		}
	}

	for (const unit of units) {
		const objText = extractObjectivesText(unit.objectives_json);
		const spineText = extractSpineText(unit.pedagogical_spine_json);
		const probText = (problemsByUnit.get(unit.id) ?? []).join("; ");
		const body = [unit.summary, objText, spineText, probText, curr.title]
			.filter((s) => s && s.trim().length > 0)
			.join("\n");
		ins.run(`unit:${unit.id}`, "unit", curr.id, unit.title, body);
	}
}

/** Rebuild the entire `curricula_fts` table from `curricula` and `curriculum_units` (used in v7 -> v8 migration). */
export function rebuildAllCurriculaFtsTx(db: DatabaseSync): void {
	if (!tableExists(db, "curricula_fts") || !tableExists(db, "curricula")) return;
	db.exec(`DELETE FROM curricula_fts`);
	const ids = db.prepare(`SELECT id FROM curricula`).all() as Array<{ id: string }>;
	for (const row of ids) {
		syncCurriculumFtsTx(db, row.id);
	}
}

/**
 * Weighted Porter FTS5 search over `curricula_fts` (title=3.0, body=1.0).
 * Tries strict AND first, broadening to OR when fewer than 3 hits match, with a
 * safe LIKE fallback for punctuation-only queries.
 */
export function searchCurriculaFts(
	rawQuery: string,
	options: { curriculumId?: string | null; limit?: number } = {},
): CurriculumFtsHit[] {
	const trimmed = rawQuery.trim();
	if (!trimmed) return [];
	const limit = Math.max(1, Math.min(options.limit ?? 30, 100));
	const curriculumId = options.curriculumId?.trim() || null;

	const andQuery = buildSafeFtsQuery(trimmed, "and");
	const orQuery = buildSafeFtsQuery(trimmed, "or");

	return withDb((db) => {
		if (!tableExists(db, "curricula_fts")) return [];

		const hydrateRows = (
			rows: Array<{
				doc_id: string;
				kind: "curriculum" | "unit";
				curriculum_id: string;
				title: string;
				curr_title: string | null;
				curr_goal: string | null;
				curr_status: string | null;
				unit_summary: string | null;
				unit_objectives_json: string | null;
				rank: number;
			}>,
		): CurriculumFtsHit[] =>
			rows.map((r) => {
				const currTitle = r.curr_title ?? r.title;
				const snippet =
					r.kind === "curriculum"
						? r.curr_goal?.trim() || (r.curr_status === "draft" ? "Shaping path" : currTitle)
						: r.unit_summary?.trim() || extractObjectivesText(r.unit_objectives_json) || currTitle;
				return {
					id: r.doc_id,
					kind: r.kind,
					curriculumId: r.curriculum_id,
					curriculumTitle: currTitle,
					title: r.title,
					snippet,
					score: Number.isFinite(r.rank) ? Math.max(0.001, -r.rank + 1) : 1,
				};
			});

		const runMatch = (matchExpr: string): CurriculumFtsHit[] => {
			const scopeClause = curriculumId ? `AND f.curriculum_id = ?` : "";
			const sql = `
				SELECT f.doc_id,
				       f.kind,
				       f.curriculum_id,
				       f.title,
				       c.title AS curr_title,
				       c.goal AS curr_goal,
				       c.status AS curr_status,
				       u.summary AS unit_summary,
				       u.objectives_json AS unit_objectives_json,
				       bm25(curricula_fts, 0.0, 0.0, 0.0, 3.0, 1.0) AS rank
				FROM curricula_fts f
				JOIN curricula c ON c.id = f.curriculum_id
				LEFT JOIN curriculum_units u ON f.kind = 'unit' AND f.doc_id = ('unit:' || u.id)
				WHERE curricula_fts MATCH ?
				${scopeClause}
				ORDER BY rank ASC, f.doc_id ASC
				LIMIT ?
			`;
			const params: Array<string | number> = curriculumId
				? [matchExpr, curriculumId, limit]
				: [matchExpr, limit];
			const rows = db.prepare(sql).all(...params) as Array<{
				doc_id: string;
				kind: "curriculum" | "unit";
				curriculum_id: string;
				title: string;
				curr_title: string | null;
				curr_goal: string | null;
				curr_status: string | null;
				unit_summary: string | null;
				unit_objectives_json: string | null;
				rank: number;
			}>;
			return hydrateRows(rows);
		};

		if (andQuery) {
			try {
				const strict = runMatch(andQuery);
				if (strict.length >= Math.min(3, limit) || !orQuery || orQuery === andQuery) {
					return strict;
				}
				const broadened = runMatch(orQuery);
				const seen = new Set(strict.map((h) => h.id));
				const merged = [...strict];
				for (const hit of broadened) {
					if (seen.has(hit.id)) continue;
					seen.add(hit.id);
					merged.push(hit);
					if (merged.length >= limit) break;
				}
				return merged;
			} catch {
				// Fall through to LIKE fallback on syntax edge cases.
			}
		}

		// Safe LIKE fallback for punctuation-only queries.
		const escaped = trimmed.replace(/[\\%_]/g, "\\$&");
		const like = `%${escaped}%`;
		const scopeClause = curriculumId ? `AND c.id = ?` : "";
		const currRows = db
			.prepare(
				`SELECT ('curr:' || c.id) AS doc_id, 'curriculum' AS kind, c.id AS curriculum_id,
				        c.title AS title, c.title AS curr_title, c.goal AS curr_goal, c.status AS curr_status,
				        NULL AS unit_summary, NULL AS unit_objectives_json, -1.0 AS rank
				 FROM curricula c
				 WHERE (c.title LIKE ? ESCAPE '\\' OR c.goal LIKE ? ESCAPE '\\') ${scopeClause}
				 LIMIT ?`,
			)
			.all(...(curriculumId ? [like, like, curriculumId, limit] : [like, like, limit])) as Array<{
			doc_id: string;
			kind: "curriculum" | "unit";
			curriculum_id: string;
			title: string;
			curr_title: string | null;
			curr_goal: string | null;
			curr_status: string | null;
			unit_summary: string | null;
			unit_objectives_json: string | null;
			rank: number;
		}>;
		const unitRows = db
			.prepare(
				`SELECT ('unit:' || u.id) AS doc_id, 'unit' AS kind, u.curriculum_id AS curriculum_id,
				        u.title AS title, c.title AS curr_title, c.goal AS curr_goal, c.status AS curr_status,
				        u.summary AS unit_summary, u.objectives_json AS unit_objectives_json, -1.0 AS rank
				 FROM curriculum_units u
				 JOIN curricula c ON c.id = u.curriculum_id
				 WHERE (u.title LIKE ? ESCAPE '\\' OR u.summary LIKE ? ESCAPE '\\' OR u.objectives_json LIKE ? ESCAPE '\\') ${scopeClause}
				 LIMIT ?`,
			)
			.all(...(curriculumId ? [like, like, like, curriculumId, limit] : [like, like, like, limit])) as Array<{
			doc_id: string;
			kind: "curriculum" | "unit";
			curriculum_id: string;
			title: string;
			curr_title: string | null;
			curr_goal: string | null;
			curr_status: string | null;
			unit_summary: string | null;
			unit_objectives_json: string | null;
			rank: number;
		}>;
		return hydrateRows([...currRows, ...unitRows]).slice(0, limit);
	});
}
