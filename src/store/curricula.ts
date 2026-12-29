/**
 * SQLite WAL CurriculumStore adapter (`workbench.db v5`, `Stage B-1`).
 *
 * Manages `curricula`, `curriculum_units`, `curriculum_unit_sessions`,
 * `curriculum_revisions`, `corpus_sources`, and `curriculum_sources` with
 * transactional integrity, structural revision isolation, and orphan
 * `corpus_sources` + `blobs` cleanup.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { PATHS } from "../../config.ts";
import {
	computeUpNextUnitIds,
	isUnitCompletedStatus,
} from "../core/curriculum-dag.ts";
import type {
	CurriculumMilestone,
	CurriculumObjective,
	CurriculumPedagogicalSpine,
	CurriculumPendingPatch,
	CurriculumProblem,
	CurriculumRecord,
	CurriculumRevision,
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumSourceAnchor,
	CurriculumStatus,
	CurriculumSummary,
	CurriculumUnit,
	CurriculumUnitDiagnosticState,
	CurriculumUnitSessionLink,
	UnitStatus,
} from "../core/contracts/curriculum.ts";
import type {
	CommitPatchProblemMutation,
	CurriculumStore,
	UpsertDraftUnitInput,
} from "../core/ports.ts";
import { withDb, withTransaction as runSqliteTx } from "./sqlite/db.ts";
import { sweepOrphanBlobs } from "./sqlite/blobs.ts";
import { purgeChatRecordTx } from "./chats.ts";
import {
	curriculumSourcesStoreMethods,
	pruneUnreferencedCorpusSourcesTx,
	readSourcesTx,
} from "./curriculum-sources-helpers.ts";
import {
	readCurriculumProblemsByUnitTx,
	removeUnitProblemsTx,
	upsertUnitProblemsTx,
} from "./curriculum-problems.ts";
import { deleteCurriculumFtsTx, syncCurriculumFtsTx } from "./curricula-fts.ts";
import { invalidateVectorScanCache } from "./vectors.ts";

function withTransaction<T>(fn: (db: DatabaseSync, dataDir: string) => T): T {
	return withDb((db, dataDir) => runSqliteTx(db, () => fn(db, dataDir)));
}

interface CurriculumRow {
	id: string;
	title: string;
	goal: string;
	status: CurriculumStatus;
	architect_chat_id: string;
	current_revision: number;
	milestones_json: string;
	pending_patch_json: string | null;
	created_at: string;
	updated_at: string;
}

interface UnitRow {
	id: string;
	curriculum_id: string;
	slug: string;
	title: string;
	summary: string;
	milestone_id: string | null;
	order_index: number;
	prereq_ids_json: string;
	objectives_json: string;
	status: UnitStatus;
	sky_node_ids_json: string;
	revisit_due_at: string | null;
	revisit_stage: number;
	revisit_flagged_reason: string | null;
	learner_notes: string;
	reset_at_ms?: number | null;
	skip_valid_after_ms?: number | null;
	manual_status_floor?: "explored" | null;
	source_anchors_json?: string;
	diagnostic_state_json?: string;
	pedagogical_spine_json?: string;
	created_at: string;
	updated_at: string;
}

interface SessionLinkRow {
	curriculum_id: string;
	unit_id: string;
	chat_id: string;
	role: CurriculumSessionRole;
	problem_id: string | null;
	created_at: string;
	chat_title?: string | null;
	chat_updated_at?: string | null;
	plan_complete?: number | null;
	practice_concluded_count?: number | null;
	practice_clean_count?: number | null;
	practice_ended?: number | null;
}

interface RevisionRow {
	id: string;
	curriculum_id: string;
	revision: number;
	summary: string;
	snapshot_json: string;
	created_at: string;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToCurriculum(row: CurriculumRow): CurriculumRecord {
	return {
		id: row.id,
		title: row.title,
		goal: row.goal,
		status: row.status,
		architectChatId: row.architect_chat_id,
		currentRevision: row.current_revision,
		milestones: safeJson<CurriculumMilestone[]>(row.milestones_json, []),
		pendingPatch: safeJson<CurriculumPendingPatch | null>(row.pending_patch_json, null),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function rowToUnit(row: UnitRow): CurriculumUnit {
	const sourceAnchors = safeJson<CurriculumSourceAnchor[]>(row.source_anchors_json, []);
	const diagnosticState = safeJson<CurriculumUnitDiagnosticState>(row.diagnostic_state_json, {});
	const pedagogicalSpine = safeJson<CurriculumPedagogicalSpine>(row.pedagogical_spine_json, {});
	return {
		id: row.id,
		curriculumId: row.curriculum_id,
		slug: row.slug,
		title: row.title,
		summary: row.summary,
		milestoneId: row.milestone_id,
		orderIndex: row.order_index,
		prereqIds: safeJson<string[]>(row.prereq_ids_json, []),
		objectives: safeJson<CurriculumObjective[]>(row.objectives_json, []),
		status: row.status,
		skyNodeIds: safeJson<string[]>(row.sky_node_ids_json, []),
		revisitDueAt: row.revisit_due_at,
		revisitStage: row.revisit_stage,
		revisitFlaggedReason: row.revisit_flagged_reason,
		learnerNotes: row.learner_notes,
		...(typeof row.reset_at_ms === "number" ? { resetAtMs: row.reset_at_ms } : {}),
		...(typeof row.skip_valid_after_ms === "number" ? { skipValidAfterMs: row.skip_valid_after_ms } : {}),
		...(row.manual_status_floor === "explored" ? { manualStatusFloor: "explored" } : {}),
		...(sourceAnchors.length > 0 ? { sourceAnchors } : {}),
		...(Object.keys(diagnosticState).length > 0 ? { diagnosticState } : {}),
		...(Object.keys(pedagogicalSpine).length > 0 ? { pedagogicalSpine } : {}),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function readUnitsTx(db: DatabaseSync, curriculumId: string): CurriculumUnit[] {
	const rows = db
		.prepare(`SELECT * FROM curriculum_units WHERE curriculum_id = ? ORDER BY order_index ASC, slug ASC`)
		.all(curriculumId) as unknown as UnitRow[];
	return rows.map(rowToUnit);
}

function rowToSessionLink(r: SessionLinkRow): CurriculumUnitSessionLink {
	const isPracticeRole = r.role === "practice" || r.role === "skip_challenge";
	return {
		curriculumId: r.curriculum_id,
		unitId: r.unit_id,
		chatId: r.chat_id,
		role: r.role,
		problemId: r.problem_id,
		createdAt: r.created_at,
		...(r.chat_title ? { chatTitle: r.chat_title } : {}),
		...(r.chat_updated_at ? { chatUpdatedAt: r.chat_updated_at } : {}),
		...(r.plan_complete === 1 ? { planComplete: true } : {}),
		...(isPracticeRole
			? {
					practiceSummary: {
						concludedCount: Number(r.practice_concluded_count ?? 0),
						cleanCount: Number(r.practice_clean_count ?? 0),
						ended: r.practice_ended === 1,
					},
				}
			: {}),
	};
}

function readSessionsTx(db: DatabaseSync, curriculumId: string): CurriculumUnitSessionLink[] {
	const rows = db
		.prepare(
			`SELECT s.curriculum_id, s.unit_id, s.chat_id, s.role, s.problem_id, s.created_at,
			        c.title AS chat_title, c.updated_at AS chat_updated_at,
			        c.plan_complete, c.practice_concluded_count, c.practice_clean_count, c.practice_ended
			 FROM curriculum_unit_sessions s
			 LEFT JOIN chats c ON c.id = s.chat_id
			 WHERE s.curriculum_id = ?
			 ORDER BY s.created_at DESC`,
		)
		.all(curriculumId) as unknown as SessionLinkRow[];
	return rows.map(rowToSessionLink);
}

const TITLE_LOCK_PREFIX = "curriculum_title_lock:";
function titleLockKey(curriculumId: string): string {
	return `${TITLE_LOCK_PREFIX}${curriculumId}`;
}

function readSkyNodeNamesTx(db: DatabaseSync, units: readonly CurriculumUnit[]): Record<string, string> {
	const ids = new Set<string>();
	for (const unit of units) {
		for (const nodeId of unit.skyNodeIds) {
			if (nodeId) ids.add(nodeId);
		}
	}
	if (ids.size === 0) return {};
	const idList = [...ids];
	const placeholders = idList.map(() => "?").join(", ");
	const rows = db
		.prepare(`SELECT id, name FROM graph_node_lines WHERE id IN (${placeholders}) ORDER BY seq ASC`)
		.all(...idList) as Array<{ id: string; name: string }>;
	const names: Record<string, string> = {};
	for (const r of rows) {
		if (r.name) names[r.id] = r.name;
	}
	return names;
}

function readSnapshotTx(db: DatabaseSync, id: string): CurriculumSnapshot | null {
	const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
	if (!row) return null;
	const curriculum = rowToCurriculum(row);
	const units = readUnitsTx(db, id);
	const sessions = readSessionsTx(db, id);
	const sources = readSourcesTx(db, id);
	const upNextUnitIds = computeUpNextUnitIds(units);
	const skyNodeNames = readSkyNodeNamesTx(db, units);
	const problemsByUnit = readCurriculumProblemsByUnitTx(db, id);
	return {
		curriculum,
		units,
		sessions,
		sources,
		upNextUnitIds,
		skyNodeNames,
		...(Object.keys(problemsByUnit).length > 0 ? { problemsByUnit } : {}),
	};
}

function buildRevisionSnapshotPayload(
	curriculum: Pick<CurriculumRecord, "title" | "goal" | "milestones">,
	units: readonly CurriculumUnit[],
	problemsByUnit?: Readonly<Record<string, readonly CurriculumProblem[]>>,
): CurriculumRevision["snapshot"] {
	return {
		title: curriculum.title,
		goal: curriculum.goal,
		milestones: curriculum.milestones,
		units: units.map((u) => {
			const unitProbs = problemsByUnit?.[u.id] ?? [];
			return {
				id: u.id,
				slug: u.slug,
				title: u.title,
				summary: u.summary,
				milestoneId: u.milestoneId,
				orderIndex: u.orderIndex,
				prereqIds: u.prereqIds,
				objectives: u.objectives.map((o) => ({ id: o.id, text: o.text })),
				...(u.pedagogicalSpine ? { pedagogicalSpine: u.pedagogicalSpine } : {}),
				...(u.sourceAnchors && u.sourceAnchors.length > 0 ? { sourceAnchors: u.sourceAnchors } : {}),
				...(unitProbs.length > 0
					? {
							problems: unitProbs.map((p) => ({
								id: p.id,
								label: p.label,
								title: p.title,
								corpusProblemId: p.corpusProblemId,
							})),
						}
					: {}),
			};
		}),
	};
}

export const curriculumStore: CurriculumStore = {
	listCurricula(): CurriculumSummary[] {
		return withDb((db) => {
			const nowMs = Date.now();
			const rows = db
				.prepare(`SELECT * FROM curricula ORDER BY updated_at DESC`)
				.all() as unknown as CurriculumRow[];
			return rows.map((row) => {
				const rec = rowToCurriculum(row);
				const units = readUnitsTx(db, rec.id);
				const upNextIds = computeUpNextUnitIds(units);
				const nextUnitObj = upNextIds.length > 0 ? units.find((u) => u.id === upNextIds[0]) ?? null : null;
				let completedUnits = 0;
				let exploredUnits = 0;
				let exploredOnlyUnits = 0;
				let flaggedGapCount = 0;
				let timedRevisitDueCount = 0;
				let firstGapUnit: CurriculumUnit | null = null;
				let earliestTimedUnit: { unit: CurriculumUnit; dueMs: number } | null = null;
				for (const u of units) {
					if (isUnitCompletedStatus(u.status)) completedUnits++;
					if (u.status === "explored") exploredOnlyUnits++;
					if (u.status === "explored" || isUnitCompletedStatus(u.status)) exploredUnits++;
					if (u.revisitFlaggedReason) {
						flaggedGapCount++;
						if (!firstGapUnit) firstGapUnit = u;
					} else if (isUnitCompletedStatus(u.status) && u.revisitDueAt) {
						const dueMs = Date.parse(u.revisitDueAt);
						if (Number.isFinite(dueMs) && dueMs <= nowMs) {
							timedRevisitDueCount++;
							if (!earliestTimedUnit || dueMs < earliestTimedUnit.dueMs) {
								earliestTimedUnit = { unit: u, dueMs };
							}
						}
					}
				}
				const nextRevisitUnit = firstGapUnit
					? {
							id: firstGapUnit.id,
							slug: firstGapUnit.slug,
							title: firstGapUnit.title,
							dueAt: firstGapUnit.revisitDueAt,
							isStructuralGap: true,
						}
					: earliestTimedUnit
						? {
								id: earliestTimedUnit.unit.id,
								slug: earliestTimedUnit.unit.slug,
								title: earliestTimedUnit.unit.title,
								dueAt: earliestTimedUnit.unit.revisitDueAt,
								isStructuralGap: false,
							}
						: null;
				return {
					id: rec.id,
					title: rec.title,
					goal: rec.goal,
					status: rec.status,
					architectChatId: rec.architectChatId,
					currentRevision: rec.currentRevision,
					totalUnits: units.length,
					completedUnits,
					exploredUnits,
					exploredOnlyUnits,
					hasPendingPatch: rec.pendingPatch !== null,
					nextUnit: nextUnitObj
						? { id: nextUnitObj.id, slug: nextUnitObj.slug, title: nextUnitObj.title }
						: null,
					flaggedGapCount,
					timedRevisitDueCount,
					nextRevisitUnit,
					createdAt: rec.createdAt,
					updatedAt: rec.updatedAt,
				};
			});
		});
	},

	getCurriculum(id: string): CurriculumRecord | null {
		return withDb((db) => {
			const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			return row ? rowToCurriculum(row) : null;
		});
	},

	getCurriculumSnapshot(id: string): CurriculumSnapshot | null {
		return withDb((db) => readSnapshotTx(db, id));
	},

	getCurriculumByArchitectChatId(chatId: string): CurriculumRecord | null {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT * FROM curricula WHERE architect_chat_id = ?`)
				.get(chatId) as CurriculumRow | undefined;
			return row ? rowToCurriculum(row) : null;
		});
	},

	getUnit(curriculumId: string, unitId: string): CurriculumUnit | null {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT * FROM curriculum_units WHERE curriculum_id = ? AND id = ?`)
				.get(curriculumId, unitId) as UnitRow | undefined;
			return row ? rowToUnit(row) : null;
		});
	},

	getUnitSessionByChatId(chatId: string): CurriculumUnitSessionLink | null {
		return withDb((db) => {
			const row = db
				.prepare(
					`SELECT s.curriculum_id, s.unit_id, s.chat_id, s.role, s.problem_id, s.created_at,
					        c.title AS chat_title, c.updated_at AS chat_updated_at,
					        c.plan_complete, c.practice_concluded_count, c.practice_clean_count, c.practice_ended
					 FROM curriculum_unit_sessions s
					 LEFT JOIN chats c ON c.id = s.chat_id
					 WHERE s.chat_id = ?
					 LIMIT 1`,
				)
				.get(chatId) as SessionLinkRow | undefined;
			return row ? rowToSessionLink(row) : null;
		});
	},

	listRevisions(curriculumId: string): CurriculumRevision[] {
		return withDb((db) => {
			const rows = db
				.prepare(`SELECT * FROM curriculum_revisions WHERE curriculum_id = ? ORDER BY revision DESC`)
				.all(curriculumId) as unknown as RevisionRow[];
			return rows.map((r) => ({
				id: r.id,
				curriculumId: r.curriculum_id,
				revision: r.revision,
				summary: r.summary,
				snapshot: safeJson<CurriculumRevision["snapshot"]>(r.snapshot_json, {
					title: "",
					goal: "",
					milestones: [],
					units: [],
				}),
				createdAt: r.created_at,
			}));
		});
	},

	createCurriculum(input: { title: string; goal?: string; architectChatId: string }): CurriculumRecord {
		const id = `curr_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		const title = input.title.trim() || "Untitled curriculum";
		const goal = (input.goal ?? "").trim();
		return withTransaction((db) => {
			db.prepare(
				`INSERT INTO curricula (
					id, title, goal, status, architect_chat_id, current_revision,
					milestones_json, pending_patch_json, created_at, updated_at
				) VALUES (?, ?, ?, 'draft', ?, 0, '[]', NULL, ?, ?)`,
			).run(id, title, goal, input.architectChatId, now, now);
			db.prepare(`UPDATE chats SET curriculum_id = ? WHERE id = ?`).run(id, input.architectChatId);
			syncCurriculumFtsTx(db, id);
			return {
				id,
				title,
				goal,
				status: "draft",
				architectChatId: input.architectChatId,
				currentRevision: 0,
				milestones: [],
				pendingPatch: null,
				createdAt: now,
				updatedAt: now,
			};
		});
	},

	updateCurriculumMeta(
		id: string,
		patch: { title?: string; goal?: string; status?: CurriculumStatus },
		options?: { lockTitle?: boolean },
	): CurriculumRecord | null {
		return withTransaction((db) => {
			const existingRow = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			if (!existingRow) return null;
			const now = new Date().toISOString();
			const nextTitle = patch.title !== undefined && patch.title.trim() ? patch.title.trim() : existingRow.title;
			const nextGoal = patch.goal !== undefined ? patch.goal.trim() : existingRow.goal;
			const nextStatus = patch.status ?? existingRow.status;
			db.prepare(
				`UPDATE curricula SET title = ?, goal = ?, status = ?, updated_at = ? WHERE id = ?`,
			).run(nextTitle, nextGoal, nextStatus, now, id);
			if (nextTitle !== existingRow.title) {
				db.prepare(`UPDATE chats SET title = ? WHERE id = ?`).run(nextTitle, existingRow.architect_chat_id);
			}
			if (options?.lockTitle && patch.title !== undefined && patch.title.trim()) {
				db.prepare(
					`INSERT OR REPLACE INTO graph_meta (key, value_int, value_text) VALUES (?, 1, ?)`,
				).run(titleLockKey(id), now);
			}
			syncCurriculumFtsTx(db, id);
			const updated = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as unknown as CurriculumRow;
			return rowToCurriculum(updated);
		});
	},

	isTitleUserLocked(curriculumId: string): boolean {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT value_int FROM graph_meta WHERE key = ?`)
				.get(titleLockKey(curriculumId)) as { value_int?: number } | undefined;
			return row?.value_int === 1;
		});
	},

	replaceDraftStructure(
		id: string,
		input: {
			title?: string;
			goal?: string;
			milestones: readonly CurriculumMilestone[];
			units: readonly UpsertDraftUnitInput[];
		},
	): CurriculumSnapshot | null {
		return withTransaction((db) => {
			const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			if (!row) return null;
			const now = new Date().toISOString();
			const nextTitle = input.title !== undefined && input.title.trim() ? input.title.trim() : row.title;
			const nextGoal = input.goal !== undefined ? input.goal.trim() : row.goal;

			db.prepare(
				`UPDATE curricula
				 SET title = ?, goal = ?, milestones_json = ?, updated_at = ?
				 WHERE id = ?`,
			).run(nextTitle, nextGoal, JSON.stringify(input.milestones), now, id);
			if (nextTitle !== row.title) {
				db.prepare(`UPDATE chats SET title = ? WHERE id = ?`).run(nextTitle, row.architect_chat_id);
			}

			db.prepare(`DELETE FROM curriculum_units WHERE curriculum_id = ?`).run(id);
			const ins = db.prepare(
				`INSERT INTO curriculum_units (
					id, curriculum_id, slug, title, summary, milestone_id, order_index,
					prereq_ids_json, objectives_json, status, sky_node_ids_json,
					revisit_due_at, revisit_stage, revisit_flagged_reason, learner_notes,
					source_anchors_json, diagnostic_state_json, pedagogical_spine_json,
					created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_started', ?, NULL, 0, NULL, '', ?, '{}', ?, ?, ?)`,
			);
			for (const u of input.units) {
				const unitId = u.id ?? `unit_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
				ins.run(
					unitId,
					id,
					u.slug,
					u.title,
					u.summary,
					u.milestoneId,
					u.orderIndex,
					JSON.stringify(u.prereqIds),
					JSON.stringify(u.objectives),
					JSON.stringify(u.skyNodeIds ?? []),
					JSON.stringify(u.sourceAnchors ?? []),
					JSON.stringify(u.pedagogicalSpine ?? {}),
					now,
					now,
				);
				if (u.problems && u.problems.length > 0) {
					upsertUnitProblemsTx(db, id, unitId, u.problems, { replaceAll: true });
				}
			}
			syncCurriculumFtsTx(db, id);
			return readSnapshotTx(db, id);
		});
	},

	activateCurriculum(id: string, summary: string): CurriculumSnapshot | null {
		return withTransaction((db) => {
			const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			if (!row) return null;
			const now = new Date().toISOString();
			const nextRev = Math.max(1, row.current_revision + 1);
			db.prepare(
				`UPDATE curricula
				 SET status = 'active', current_revision = ?, pending_patch_json = NULL, updated_at = ?
				 WHERE id = ?`,
			).run(nextRev, now, id);

			const snapshot = readSnapshotTx(db, id);
			if (!snapshot) return null;
			db.prepare(
				`INSERT INTO curriculum_revisions (id, curriculum_id, revision, summary, snapshot_json, created_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			).run(
				`crev_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
				id,
				nextRev,
				summary.trim() || "Activated curriculum",
				JSON.stringify(
					buildRevisionSnapshotPayload(snapshot.curriculum, snapshot.units, snapshot.problemsByUnit),
				),
				now,
			);
			return snapshot;
		});
	},

	setPendingPatch(id: string, patch: CurriculumPendingPatch | null): CurriculumRecord | null {
		return withTransaction((db) => {
			const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			if (!row) return null;
			const now = new Date().toISOString();
			db.prepare(
				`UPDATE curricula SET pending_patch_json = ?, updated_at = ? WHERE id = ?`,
			).run(patch ? JSON.stringify(patch) : null, now, id);
			const updated = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as unknown as CurriculumRow;
			return rowToCurriculum(updated);
		});
	},

	commitAppliedPatch(
		id: string,
		input: {
			expectedRevision: number;
			summary: string;
			milestones: readonly CurriculumMilestone[];
			units: readonly CurriculumUnit[];
			problemMutations?: readonly CommitPatchProblemMutation[];
		},
	): CurriculumSnapshot | null {
		return withTransaction((db) => {
			const row = db.prepare(`SELECT * FROM curricula WHERE id = ?`).get(id) as CurriculumRow | undefined;
			if (!row || row.current_revision !== input.expectedRevision) return null;
			const now = new Date().toISOString();
			const nextRev = row.current_revision + 1;

			db.prepare(
				`UPDATE curricula
				 SET current_revision = ?, milestones_json = ?, pending_patch_json = NULL, updated_at = ?
				 WHERE id = ?`,
			).run(nextRev, JSON.stringify(input.milestones), now, id);

			const existingUnits = readUnitsTx(db, id);
			const nextById = new Map(input.units.map((u) => [u.id, u]));

			// Delete removed units first (cascades their curriculum_unit_sessions & curriculum_problems; chats stay intact).
			for (const oldUnit of existingUnits) {
				if (!nextById.has(oldUnit.id)) {
					db.prepare(`UPDATE chats SET curriculum_unit_id = NULL WHERE curriculum_id = ? AND curriculum_unit_id = ?`).run(
						id,
						oldUnit.id,
					);
					db.prepare(`DELETE FROM curriculum_units WHERE id = ? AND curriculum_id = ?`).run(oldUnit.id, id);
				}
			}

			// Upsert surviving and newly added units without breaking foreign keys or mastery state.
			const upsert = db.prepare(
				`INSERT INTO curriculum_units (
					id, curriculum_id, slug, title, summary, milestone_id, order_index,
					prereq_ids_json, objectives_json, status, sky_node_ids_json,
					revisit_due_at, revisit_stage, revisit_flagged_reason, learner_notes,
					reset_at_ms, skip_valid_after_ms, manual_status_floor,
					source_anchors_json, diagnostic_state_json, pedagogical_spine_json,
					created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET
					slug = excluded.slug,
					title = excluded.title,
					summary = excluded.summary,
					milestone_id = excluded.milestone_id,
					order_index = excluded.order_index,
					prereq_ids_json = excluded.prereq_ids_json,
					objectives_json = excluded.objectives_json,
					status = excluded.status,
					sky_node_ids_json = excluded.sky_node_ids_json,
					revisit_due_at = excluded.revisit_due_at,
					revisit_stage = excluded.revisit_stage,
					skip_valid_after_ms = excluded.skip_valid_after_ms,
					source_anchors_json = excluded.source_anchors_json,
					diagnostic_state_json = excluded.diagnostic_state_json,
					pedagogical_spine_json = excluded.pedagogical_spine_json,
					updated_at = excluded.updated_at`,
			);
			for (const u of input.units) {
				upsert.run(
					u.id,
					id,
					u.slug,
					u.title,
					u.summary,
					u.milestoneId,
					u.orderIndex,
					JSON.stringify(u.prereqIds),
					JSON.stringify(u.objectives),
					u.status,
					JSON.stringify(u.skyNodeIds),
					u.revisitDueAt,
					u.revisitStage,
					u.revisitFlaggedReason,
					u.learnerNotes,
					u.resetAtMs ?? null,
					u.skipValidAfterMs ?? null,
					u.manualStatusFloor ?? null,
					JSON.stringify(u.sourceAnchors ?? []),
					JSON.stringify(u.diagnosticState ?? {}),
					JSON.stringify(u.pedagogicalSpine ?? {}),
					u.createdAt,
					now,
				);
			}

			if (input.problemMutations && input.problemMutations.length > 0) {
				for (const mut of input.problemMutations) {
					if (!nextById.has(mut.unitId)) continue;
					if (mut.upsert && mut.upsert.length > 0) {
						upsertUnitProblemsTx(db, id, mut.unitId, mut.upsert, { replaceAll: mut.replaceAll });
					}
					if (mut.removeProblemIds && mut.removeProblemIds.length > 0) {
						removeUnitProblemsTx(db, id, mut.unitId, mut.removeProblemIds);
					}
				}
			}

			syncCurriculumFtsTx(db, id);
			const snapshot = readSnapshotTx(db, id);
			if (!snapshot) return null;
			db.prepare(
				`INSERT INTO curriculum_revisions (id, curriculum_id, revision, summary, snapshot_json, created_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			).run(
				`crev_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
				id,
				nextRev,
				input.summary.trim() || `Revision ${nextRev}`,
				JSON.stringify(
					buildRevisionSnapshotPayload(snapshot.curriculum, snapshot.units, snapshot.problemsByUnit),
				),
				now,
			);
			return snapshot;
		});
	},

	updateUnitProgress(
		curriculumId: string,
		unitId: string,
		patch: {
			status?: UnitStatus;
			objectives?: readonly CurriculumObjective[];
			skyNodeIds?: readonly string[];
			learnerNotes?: string;
			revisitDueAt?: string | null;
			revisitStage?: number;
			revisitFlaggedReason?: string | null;
			resetAtMs?: number | null;
			skipValidAfterMs?: number | null;
			manualStatusFloor?: "explored" | null;
			sourceAnchors?: readonly CurriculumSourceAnchor[];
			diagnosticState?: CurriculumUnitDiagnosticState;
		},
	): CurriculumUnit | null {
		return withTransaction((db) => {
			const row = db
				.prepare(`SELECT * FROM curriculum_units WHERE curriculum_id = ? AND id = ?`)
				.get(curriculumId, unitId) as UnitRow | undefined;
			if (!row) return null;
			const current = rowToUnit(row);
			const nextObjectives = patch.objectives ?? current.objectives;
			const nextStatus = patch.status ?? current.status;
			const nextSkyNodeIds = patch.skyNodeIds ?? current.skyNodeIds;
			const nextNotes = patch.learnerNotes ?? current.learnerNotes;
			const nextRevisitDueAt = patch.revisitDueAt !== undefined ? patch.revisitDueAt : current.revisitDueAt;
			const nextRevisitStage = patch.revisitStage !== undefined ? patch.revisitStage : current.revisitStage;
			const nextRevisitReason =
				patch.revisitFlaggedReason !== undefined ? patch.revisitFlaggedReason : current.revisitFlaggedReason;
			const nextResetAtMs = patch.resetAtMs !== undefined ? patch.resetAtMs : (current.resetAtMs ?? null);
			const nextSkipValidAfterMs =
				patch.skipValidAfterMs !== undefined ? patch.skipValidAfterMs : (current.skipValidAfterMs ?? null);
			const nextManualFloor =
				patch.manualStatusFloor !== undefined ? patch.manualStatusFloor : (current.manualStatusFloor ?? null);
			const nextSourceAnchors = patch.sourceAnchors !== undefined ? patch.sourceAnchors : (current.sourceAnchors ?? []);
			const nextDiagnosticState =
				patch.diagnosticState !== undefined ? patch.diagnosticState : (current.diagnosticState ?? {});
			const now = new Date().toISOString();

			// Structural Revision Isolation Law: progress updates NEVER increment `current_revision`!
			db.prepare(
				`UPDATE curriculum_units
				 SET status = ?, objectives_json = ?, sky_node_ids_json = ?, learner_notes = ?,
				     revisit_due_at = ?, revisit_stage = ?, revisit_flagged_reason = ?,
				     reset_at_ms = ?, skip_valid_after_ms = ?, manual_status_floor = ?,
				     source_anchors_json = ?, diagnostic_state_json = ?, updated_at = ?
				 WHERE curriculum_id = ? AND id = ?`,
			).run(
				nextStatus,
				JSON.stringify(nextObjectives),
				JSON.stringify(nextSkyNodeIds),
				nextNotes,
				nextRevisitDueAt,
				nextRevisitStage,
				nextRevisitReason,
				nextResetAtMs,
				nextSkipValidAfterMs,
				nextManualFloor,
				JSON.stringify(nextSourceAnchors),
				JSON.stringify(nextDiagnosticState),
				now,
				curriculumId,
				unitId,
			);
			db.prepare(`UPDATE curricula SET updated_at = ? WHERE id = ?`).run(now, curriculumId);
			if (patch.objectives !== undefined) {
				syncCurriculumFtsTx(db, curriculumId);
			}

			const updated = db
				.prepare(`SELECT * FROM curriculum_units WHERE curriculum_id = ? AND id = ?`)
				.get(curriculumId, unitId) as unknown as UnitRow;
			return rowToUnit(updated);
		});
	},

	linkUnitSession(input: {
		curriculumId: string;
		unitId: string;
		chatId: string;
		role: CurriculumSessionRole;
		problemId?: string | null;
	}): CurriculumUnitSessionLink {
		return withTransaction((db) => {
			const resetRow = db
				.prepare(`SELECT reset_at_ms FROM curriculum_units WHERE curriculum_id = ? AND id = ?`)
				.get(input.curriculumId, input.unitId) as { reset_at_ms?: number | null } | undefined;
			const floorMs = typeof resetRow?.reset_at_ms === "number" ? resetRow.reset_at_ms + 1 : 0;
			const now = new Date(Math.max(Date.now(), floorMs)).toISOString();
			db.prepare(
				`INSERT OR REPLACE INTO curriculum_unit_sessions (
					curriculum_id, unit_id, chat_id, role, problem_id, created_at
				) VALUES (?, ?, ?, ?, ?, ?)`,
			).run(input.curriculumId, input.unitId, input.chatId, input.role, input.problemId ?? null, now);
			db.prepare(`UPDATE chats SET curriculum_id = ?, curriculum_unit_id = ? WHERE id = ?`).run(
				input.curriculumId,
				input.unitId,
				input.chatId,
			);
			return {
				curriculumId: input.curriculumId,
				unitId: input.unitId,
				chatId: input.chatId,
				role: input.role,
				problemId: input.problemId ?? null,
				createdAt: now,
			};
		});
	},

	...curriculumSourcesStoreMethods,

	listLinkedSessions(curriculumId: string): CurriculumUnitSessionLink[] {
		return withDb((db) => readSessionsTx(db, curriculumId));
	},

	deleteCurriculum(id: string): { deleted: boolean; architectChatId?: string } {
		const outcome = withTransaction((db) => {
			const row = db
				.prepare(`SELECT architect_chat_id FROM curricula WHERE id = ?`)
				.get(id) as { architect_chat_id: string } | undefined;
			if (!row) return { deleted: false as const, prunedSources: 0, deletedVectors: 0 };

			// Preserve learner Teach/Practice transcripts by detaching their curriculum metadata.
			db.prepare(
				`UPDATE chats SET curriculum_id = NULL, curriculum_unit_id = NULL
				 WHERE curriculum_id = ? AND id != ?`,
			).run(id, row.architect_chat_id);

			// Delete curriculum (cascades units, unit_sessions, revisions, curriculum_sources).
			deleteCurriculumFtsTx(db, id);
			db.prepare(`DELETE FROM curricula WHERE id = ?`).run(id);

			// Clean up any user title-lock marker in graph_meta.
			db.prepare(`DELETE FROM graph_meta WHERE key = ?`).run(titleLockKey(id));

			// Purge the owned architect chat cleanly through the single transactional primitive
			// (cleans chat_messages_fts, side_chat_messages_fts, source_placements, scoped vectors,
			// cascaded jobs, and unreferenced corpus_sources).
			const purged = purgeChatRecordTx(db, row.architect_chat_id);
			const prunedSources = purged.removed
				? purged.prunedSources
				: pruneUnreferencedCorpusSourcesTx(db);
			return {
				deleted: true as const,
				architectChatId: row.architect_chat_id,
				prunedSources,
				deletedVectors: purged.deletedVectors,
			};
		});

		if (outcome.deleted) {
			withDb((db, dataDir) => {
				if (outcome.prunedSources > 0 || outcome.deletedVectors > 0) {
					invalidateVectorScanCache(dataDir, outcome.deletedVectors > 0 ? undefined : "corpus_chunk");
				}
				try {
					sweepOrphanBlobs(db, dataDir, { graceMs: 60_000 });
				} catch {
					/* Best-effort orphan blob sweep must never fail curriculum deletion. */
				}
			}, PATHS.data);
		}
		return outcome.deleted ? { deleted: true, architectChatId: outcome.architectChatId } : { deleted: false };
	},

	removeSkyNodesFromAllUnits(deadNodeIds: ReadonlySet<string>): string[] {
		if (deadNodeIds.size === 0) return [];
		return withTransaction((db) => {
			const rows = db
				.prepare(`SELECT id, curriculum_id, sky_node_ids_json FROM curriculum_units WHERE sky_node_ids_json != '[]'`)
				.all() as Array<{ id: string; curriculum_id: string; sky_node_ids_json: string }>;
			const touchedCurricula = new Set<string>();
			const now = new Date().toISOString();
			const stmt = db.prepare(`UPDATE curriculum_units SET sky_node_ids_json = ?, updated_at = ? WHERE id = ?`);
			for (const r of rows) {
				const list = safeJson<string[]>(r.sky_node_ids_json, []);
				const filtered = list.filter((nid) => !deadNodeIds.has(nid));
				if (filtered.length !== list.length) {
					stmt.run(JSON.stringify(filtered), now, r.id);
					touchedCurricula.add(r.curriculum_id);
				}
			}
			return [...touchedCurricula];
		});
	},

	remapSkyNodeAcrossAllUnits(sourceNodeId: string, targetNodeId: string): string[] {
		if (!sourceNodeId || !targetNodeId || sourceNodeId === targetNodeId) return [];
		return withTransaction((db) => {
			const rows = db
				.prepare(`SELECT id, curriculum_id, sky_node_ids_json FROM curriculum_units WHERE sky_node_ids_json != '[]'`)
				.all() as Array<{ id: string; curriculum_id: string; sky_node_ids_json: string }>;
			const touchedCurricula = new Set<string>();
			const now = new Date().toISOString();
			const stmt = db.prepare(`UPDATE curriculum_units SET sky_node_ids_json = ?, updated_at = ? WHERE id = ?`);
			for (const r of rows) {
				const list = safeJson<string[]>(r.sky_node_ids_json, []);
				if (!list.includes(sourceNodeId)) continue;
				const remapped = [...new Set(list.map((nid) => (nid === sourceNodeId ? targetNodeId : nid)))];
				stmt.run(JSON.stringify(remapped), now, r.id);
				touchedCurricula.add(r.curriculum_id);
			}
			return [...touchedCurricula];
		});
	},
};
