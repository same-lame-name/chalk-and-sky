/**
 * SQLite WAL store for first-class `curriculum_problems` (`workbench.db v10`).
 *
 * Links Curriculum Architect -> Unit Lesson -> Unit Practice with zero dilution
 * and preserves mastery telemetry (`attempts_count`, `solved_clean_count`,
 * `used_in_lesson`, `last_*`) across `upsert_unit_problems` patches.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	CurriculumProblem,
	CurriculumProblemDifficulty,
	CurriculumProblemKind,
	CurriculumProblemMode,
	CurriculumProblemUsageHint,
	CurriculumSourceAnchor,
} from "../core/contracts/curriculum.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";

interface CurriculumProblemRow {
	id: string;
	curriculum_id: string;
	unit_id: string;
	origin: "banked" | "generated-drill";
	kind: CurriculumProblemKind;
	label: string;
	title: string;
	statement: string;
	mode: CurriculumProblemMode;
	difficulty: CurriculumProblemDifficulty | null;
	usage_hint: CurriculumProblemUsageHint;
	model_solution: string;
	source_id: string | null;
	corpus_problem_id: string | null;
	source_anchor_json: string | null;
	objective_ids_json: string;
	order_index: number;
	used_in_lesson: number;
	attempts_count: number;
	solved_clean_count: number;
	last_outcome: string | null;
	last_rung: string | null;
	last_miss_class: string | null;
	last_attempted_at: string | null;
	created_at: string;
	updated_at: string;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToProblem(r: CurriculumProblemRow): CurriculumProblem {
	const anchor = r.source_anchor_json ? safeJson<CurriculumSourceAnchor | null>(r.source_anchor_json, null) : null;
	return {
		id: r.id,
		curriculumId: r.curriculum_id,
		unitId: r.unit_id,
		origin: r.origin,
		kind: r.kind,
		label: r.label,
		title: r.title,
		statement: r.statement,
		mode: r.mode,
		difficulty: r.difficulty,
		usageHint: r.usage_hint,
		modelSolution: r.model_solution,
		sourceId: r.source_id,
		corpusProblemId: r.corpus_problem_id,
		...(anchor ? { sourceAnchor: anchor } : {}),
		objectiveIds: safeJson<string[]>(r.objective_ids_json, []),
		orderIndex: r.order_index,
		usedInLesson: r.used_in_lesson === 1,
		attemptsCount: r.attempts_count,
		solvedCleanCount: r.solved_clean_count,
		lastOutcome: r.last_outcome,
		lastRung: r.last_rung,
		lastMissClass: r.last_miss_class,
		lastAttemptedAt: r.last_attempted_at,
		createdAt: r.created_at,
		updatedAt: r.updated_at,
	};
}

function tableExists(db: DatabaseSync, tableName: string): boolean {
	const row = db
		.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`)
		.get(tableName) as { found?: number } | undefined;
	return row?.found === 1;
}

function normalizeMatchKey(label: string, title: string): string {
	return `${label.trim().toLowerCase()}||${title.trim().toLowerCase()}`;
}

export function readCurriculumProblemsByUnitTx(
	db: DatabaseSync,
	curriculumId: string,
): Record<string, CurriculumProblem[]> {
	if (!tableExists(db, "curriculum_problems")) return {};
	const rows = db
		.prepare(
			`SELECT * FROM curriculum_problems
			 WHERE curriculum_id = ?
			 ORDER BY unit_id ASC, order_index ASC, created_at ASC`,
		)
		.all(curriculumId) as unknown as CurriculumProblemRow[];
	const grouped: Record<string, CurriculumProblem[]> = {};
	for (const r of rows) {
		const prob = rowToProblem(r);
		const list = grouped[prob.unitId] ?? [];
		list.push(prob);
		grouped[prob.unitId] = list;
	}
	return grouped;
}

export function listUnitProblems(unitId: string): CurriculumProblem[] {
	return withDb((db) => {
		if (!tableExists(db, "curriculum_problems")) return [];
		const rows = db
			.prepare(`SELECT * FROM curriculum_problems WHERE unit_id = ? ORDER BY order_index ASC, created_at ASC`)
			.all(unitId) as unknown as CurriculumProblemRow[];
		return rows.map(rowToProblem);
	});
}

export function listCurriculumProblems(curriculumId: string): CurriculumProblem[] {
	return withDb((db) => {
		if (!tableExists(db, "curriculum_problems")) return [];
		const rows = db
			.prepare(
				`SELECT * FROM curriculum_problems
				 WHERE curriculum_id = ?
				 ORDER BY unit_id ASC, order_index ASC, created_at ASC`,
			)
			.all(curriculumId) as unknown as CurriculumProblemRow[];
		return rows.map(rowToProblem);
	});
}

export function getCurriculumProblem(problemId: string): CurriculumProblem | null {
	return withDb((db) => {
		if (!tableExists(db, "curriculum_problems")) return null;
		const row = db
			.prepare(`SELECT * FROM curriculum_problems WHERE id = ?`)
			.get(problemId) as CurriculumProblemRow | undefined;
		return row ? rowToProblem(row) : null;
	});
}

function insertOrUpdateProblemTx(db: DatabaseSync, prob: CurriculumProblem): void {
	db.prepare(
		`INSERT INTO curriculum_problems (
			id, curriculum_id, unit_id, origin, kind, label, title, statement,
			mode, difficulty, usage_hint, model_solution, source_id, corpus_problem_id,
			source_anchor_json, objective_ids_json, order_index, used_in_lesson,
			attempts_count, solved_clean_count, last_outcome, last_rung, last_miss_class,
			last_attempted_at, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			kind = excluded.kind,
			label = excluded.label,
			title = excluded.title,
			statement = excluded.statement,
			mode = excluded.mode,
			difficulty = excluded.difficulty,
			usage_hint = excluded.usage_hint,
			model_solution = excluded.model_solution,
			source_id = excluded.source_id,
			corpus_problem_id = excluded.corpus_problem_id,
			source_anchor_json = excluded.source_anchor_json,
			objective_ids_json = excluded.objective_ids_json,
			order_index = excluded.order_index,
			used_in_lesson = excluded.used_in_lesson,
			attempts_count = excluded.attempts_count,
			solved_clean_count = excluded.solved_clean_count,
			last_outcome = excluded.last_outcome,
			last_rung = excluded.last_rung,
			last_miss_class = excluded.last_miss_class,
			last_attempted_at = excluded.last_attempted_at,
			updated_at = excluded.updated_at`,
	).run(
		prob.id,
		prob.curriculumId,
		prob.unitId,
		prob.origin,
		prob.kind,
		prob.label,
		prob.title,
		prob.statement,
		prob.mode,
		prob.difficulty,
		prob.usageHint,
		prob.modelSolution,
		prob.sourceId,
		prob.corpusProblemId,
		prob.sourceAnchor ? JSON.stringify(prob.sourceAnchor) : null,
		JSON.stringify(prob.objectiveIds),
		prob.orderIndex,
		prob.usedInLesson ? 1 : 0,
		prob.attemptsCount,
		prob.solvedCleanCount,
		prob.lastOutcome,
		prob.lastRung,
		prob.lastMissClass,
		prob.lastAttemptedAt,
		prob.createdAt,
		prob.updatedAt,
	);
}

/**
 * Upsert banked problems for one unit while preserving learner telemetry
 * (`attemptsCount`, `solvedCleanCount`, `usedInLesson`, `last_*`) on surviving
 * problems matched by `corpusProblemId`, `id`, or normalized `(label, title)`.
 */
export function upsertUnitProblemsTx(
	db: DatabaseSync,
	curriculumId: string,
	unitId: string,
	incoming: readonly CurriculumProblem[],
	options?: { replaceAll?: boolean },
): CurriculumProblem[] {
	if (!tableExists(db, "curriculum_problems")) return [];
	const existingRows = db
		.prepare(`SELECT * FROM curriculum_problems WHERE curriculum_id = ? AND unit_id = ? ORDER BY order_index ASC`)
		.all(curriculumId, unitId) as unknown as CurriculumProblemRow[];
	const existing = existingRows.map(rowToProblem);

	const byId = new Map(existing.map((p) => [p.id, p]));
	const byCorpusId = new Map<string, CurriculumProblem>();
	const byLabelTitle = new Map<string, CurriculumProblem>();
	for (const p of existing) {
		if (p.corpusProblemId) byCorpusId.set(p.corpusProblemId, p);
		byLabelTitle.set(normalizeMatchKey(p.label, p.title), p);
	}

	const now = new Date().toISOString();
	const survivingIds = new Set<string>();
	const baseOrder = options?.replaceAll ? 0 : existing.length;

	const merged: CurriculumProblem[] = incoming.map((inc, idx) => {
		const matched =
			(inc.corpusProblemId ? byCorpusId.get(inc.corpusProblemId) : undefined) ??
			byId.get(inc.id) ??
			byLabelTitle.get(normalizeMatchKey(inc.label, inc.title));

		const id = matched?.id ?? inc.id ?? `uprob_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
		survivingIds.add(id);

		return {
			...inc,
			id,
			curriculumId,
			unitId,
			orderIndex: matched && !options?.replaceAll ? matched.orderIndex : baseOrder + idx,
			usedInLesson: matched ? matched.usedInLesson : inc.usedInLesson,
			attemptsCount: matched ? matched.attemptsCount : inc.attemptsCount,
			solvedCleanCount: matched ? matched.solvedCleanCount : inc.solvedCleanCount,
			lastOutcome: matched ? matched.lastOutcome : inc.lastOutcome,
			lastRung: matched ? matched.lastRung : inc.lastRung,
			lastMissClass: matched ? matched.lastMissClass : inc.lastMissClass,
			lastAttemptedAt: matched ? matched.lastAttemptedAt : inc.lastAttemptedAt,
			createdAt: matched ? matched.createdAt : (inc.createdAt || now),
			updatedAt: now,
		};
	});

	if (options?.replaceAll) {
		for (const old of existing) {
			if (old.origin === "banked" && !survivingIds.has(old.id)) {
				db.prepare(`DELETE FROM curriculum_problems WHERE id = ? AND curriculum_id = ?`).run(old.id, curriculumId);
			}
		}
	}

	for (const prob of merged) {
		insertOrUpdateProblemTx(db, prob);
	}
	return merged;
}

export function removeUnitProblemsTx(
	db: DatabaseSync,
	curriculumId: string,
	unitId: string,
	problemIds: readonly string[],
): number {
	if (!tableExists(db, "curriculum_problems") || problemIds.length === 0) return 0;
	const stmt = db.prepare(
		`DELETE FROM curriculum_problems WHERE curriculum_id = ? AND unit_id = ? AND (id = ? OR corpus_problem_id = ?)`,
	);
	let removed = 0;
	for (const pid of problemIds) {
		const res = stmt.run(curriculumId, unitId, pid, pid);
		removed += Number(res.changes ?? 0);
	}
	return removed;
}

export function syncUnitProblemPracticeStats(
	curriculumId: string,
	unitId: string,
	statsByProblemId: ReadonlyMap<
		string,
		{
			readonly attemptsCount: number;
			readonly solvedCleanCount: number;
			readonly lastOutcome: string;
			readonly lastRung: string | null;
			readonly lastMissClass: string | null;
			readonly lastAttemptedAt: string;
		}
	>,
	lessonWorkedIds?: ReadonlySet<string>,
): number {
	return withDb((db) =>
		withTransaction(db, () => {
			if (!tableExists(db, "curriculum_problems")) return 0;
			const existing = db
				.prepare(
					`SELECT id, used_in_lesson, attempts_count, solved_clean_count, last_outcome, last_rung, last_miss_class, last_attempted_at
					 FROM curriculum_problems WHERE curriculum_id = ? AND unit_id = ?`,
				)
				.all(curriculumId, unitId) as Array<{
				id: string;
				used_in_lesson: number;
				attempts_count: number;
				solved_clean_count: number;
				last_outcome: string | null;
				last_rung: string | null;
				last_miss_class: string | null;
				last_attempted_at: string | null;
			}>;
			if (existing.length === 0) return 0;
			const now = new Date().toISOString();
			const updateStmt = db.prepare(
				`UPDATE curriculum_problems
				 SET used_in_lesson = ?,
				     attempts_count = ?,
				     solved_clean_count = ?,
				     last_outcome = ?,
				     last_rung = ?,
				     last_miss_class = ?,
				     last_attempted_at = ?,
				     updated_at = ?
				 WHERE id = ? AND curriculum_id = ? AND unit_id = ?`,
			);
			let updated = 0;
			for (const row of existing) {
				const stats = statsByProblemId.get(row.id);
				const nextUsedInLesson = lessonWorkedIds !== undefined ? (lessonWorkedIds.has(row.id) ? 1 : 0) : row.used_in_lesson;
				const nextAttempts = stats?.attemptsCount ?? 0;
				const nextClean = stats?.solvedCleanCount ?? 0;
				const nextOutcome = stats?.lastOutcome ?? null;
				const nextRung = stats?.lastRung ?? null;
				const nextMiss = stats?.lastMissClass ?? null;
				const nextAt = stats?.lastAttemptedAt ?? null;
				if (
					row.used_in_lesson === nextUsedInLesson &&
					row.attempts_count === nextAttempts &&
					row.solved_clean_count === nextClean &&
					row.last_outcome === nextOutcome &&
					row.last_rung === nextRung &&
					row.last_miss_class === nextMiss &&
					row.last_attempted_at === nextAt
				) {
					continue;
				}
				updateStmt.run(
					nextUsedInLesson,
					nextAttempts,
					nextClean,
					nextOutcome,
					nextRung,
					nextMiss,
					nextAt,
					now,
					row.id,
					curriculumId,
					unitId,
				);
				updated++;
			}
			return updated;
		}),
	);
}

export function recordCurriculumProblemAttempt(
	problemId: string,
	update: {
		usedInLesson?: boolean;
		outcome?: string | null;
		rung?: string | null;
		missClass?: string | null;
		solvedClean?: boolean;
	},
): CurriculumProblem | null {
	return withDb((db) =>
		withTransaction(db, () => {
			if (!tableExists(db, "curriculum_problems")) return null;
			const row = db
				.prepare(`SELECT * FROM curriculum_problems WHERE id = ?`)
				.get(problemId) as CurriculumProblemRow | undefined;
			if (!row) return null;
			const now = new Date().toISOString();
			db.prepare(
				`UPDATE curriculum_problems
				 SET used_in_lesson = CASE WHEN ? THEN 1 ELSE used_in_lesson END,
				     attempts_count = attempts_count + CASE WHEN ? IS NOT NULL THEN 1 ELSE 0 END,
				     solved_clean_count = solved_clean_count + CASE WHEN ? THEN 1 ELSE 0 END,
				     last_outcome = COALESCE(?, last_outcome),
				     last_rung = COALESCE(?, last_rung),
				     last_miss_class = COALESCE(?, last_miss_class),
				     last_attempted_at = CASE WHEN ? IS NOT NULL THEN ? ELSE last_attempted_at END,
				     updated_at = ?
				 WHERE id = ?`,
			).run(
				update.usedInLesson ? 1 : 0,
				update.outcome ?? null,
				update.solvedClean ? 1 : 0,
				update.outcome ?? null,
				update.rung ?? null,
				update.missClass ?? null,
				update.outcome ?? null,
				now,
				now,
				problemId,
			);
			const updated = db
				.prepare(`SELECT * FROM curriculum_problems WHERE id = ?`)
				.get(problemId) as unknown as CurriculumProblemRow;
			return rowToProblem(updated);
		}),
	);
}
