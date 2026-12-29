/**
 * Deterministic Your Sky Mastery Evidence Store (`workbench.db v6 -> v11`, `sky_node_evidence`).
 *
 * Strictly separates TWO epistemic planes (Workstream 5 — Pillar 1, `P-23`):
 *  - **Plane 1 — Inactive Retrieval Mastery** (`practice_conclude`, `skip_challenge`):
 *    `practiceCount`, `cleanSolves`, `hintedSolves`, `misses`, `structuralMisses`,
 *    `lastPracticedAt`, `recentMisconception`.
 *  - **Plane 2 — Active Comprehension Checks** (`lesson_check`):
 *    `lessonCheckCount`, `lessonChecksPassed`, `lessonChecksMissed`,
 *    `lastCheckedAt`, `recentLessonGap`.
 *
 * Active Lesson checks NEVER increment `practiceCount`/`cleanSolves` and NEVER
 * mask an unresolved Practice misconception. All reads resolve `graph_node_aliases`
 * and deduplicate merged alias collisions cleanly.
 */
import { randomUUID } from "node:crypto";
import type { SkyNodeEvidenceSummary } from "../core/contracts/graph.ts";
import type { SkyEvidenceAttributionKind } from "../core/sky-evidence-attribution.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";

export type { SkyEvidenceAttributionKind, SkyNodeEvidenceSummary };

export type SkyEvidenceSourceKind = "practice_conclude" | "lesson_check" | "skip_challenge" | "manual";

export interface SkyEvidenceInsert {
	readonly nodeId: string;
	readonly chatId: string;
	readonly toolCallId?: string | null;
	readonly sourceKind: SkyEvidenceSourceKind;
	readonly attributionKind?: SkyEvidenceAttributionKind;
	readonly outcome: string;
	readonly rung?: string | null;
	readonly missClass?: string | null;
	readonly misconception?: string | null;
	readonly objectiveId?: string | null;
	readonly objectiveIds?: readonly string[];
	readonly curriculumId?: string | null;
	readonly unitId?: string | null;
	readonly createdAt: string;
}

/**
 * Idempotently persist a batch of Sky evidence rows inside a single transaction.
 * Deduplicates atomically via `idx_sky_evidence_dedupe` (`INSERT OR IGNORE`) so
 * concurrent turn syncs and async extraction backfills never duplicate rows.
 */
export function recordSkyEvidenceBatch(entries: readonly SkyEvidenceInsert[]): number {
	if (entries.length === 0) return 0;
	return withDb((db) =>
		withTransaction(db, () => {
			const insStmt = db.prepare(
				`INSERT OR IGNORE INTO sky_node_evidence (
					id, node_id, chat_id, tool_call_id, source_kind, attribution_kind,
					outcome, rung, miss_class, misconception,
					objective_id, objective_ids_json, curriculum_id, unit_id, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);

			let inserted = 0;
			for (const e of entries) {
				const nodeId = e.nodeId.trim();
				if (!nodeId || !e.chatId) continue;
				const attributionKind: SkyEvidenceAttributionKind = e.attributionKind ?? "direct";
				const objList = [
					...new Set(
						[...(e.objectiveIds ?? []), ...(e.objectiveId ? [e.objectiveId] : [])]
							.map((id) => id.trim())
							.filter(Boolean),
					),
				];
				const primaryObjectiveId = e.objectiveId?.trim() || objList[0] || null;
				const res = insStmt.run(
					`skev_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
					nodeId,
					e.chatId,
					e.toolCallId ?? null,
					e.sourceKind,
					attributionKind,
					e.outcome,
					e.rung ?? null,
					e.missClass ?? null,
					e.misconception ?? null,
					primaryObjectiveId,
					JSON.stringify(objList),
					e.curriculumId ?? null,
					e.unitId ?? null,
					e.createdAt,
				);
				inserted += Number(res.changes ?? 0);
			}
			return inserted;
		}),
	);
}

/**
 * Purge orphaned `sky_node_evidence` rows when Sky star(s) are deleted.
 */
export function deleteSkyEvidenceForNodes(nodeIds: ReadonlySet<string> | readonly string[]): number {
	const ids = [...new Set([...nodeIds].map((id) => id.trim()).filter(Boolean))];
	if (ids.length === 0) return 0;
	return withDb((db) =>
		withTransaction(db, () => {
			let removed = 0;
			for (let i = 0; i < ids.length; i += 400) {
				const chunk = ids.slice(i, i + 400);
				const ph = chunk.map(() => "?").join(", ");
				const res = db
					.prepare(`DELETE FROM sky_node_evidence WHERE node_id IN (${ph})`)
					.run(...chunk);
				removed += Number(res.changes ?? 0);
			}
			return removed;
		}),
	);
}

/**
 * Atomically remap `sky_node_evidence` rows from a merged `sourceNodeId` onto
 * `targetNodeId`, removing any duplicate `(targetNodeId, chat_id, tool_call_id, source_kind)`
 * collisions first so `idx_sky_evidence_dedupe` stays satisfied.
 */
export function remapSkyEvidenceNode(sourceNodeId: string, targetNodeId: string): number {
	const src = sourceNodeId.trim();
	const dst = targetNodeId.trim();
	if (!src || !dst || src === dst) return 0;
	return withDb((db) =>
		withTransaction(db, () => {
			db.prepare(
				`DELETE FROM sky_node_evidence
				 WHERE node_id = ?
				   AND EXISTS (
					SELECT 1 FROM sky_node_evidence t
					 WHERE t.node_id = ?
					   AND t.chat_id = sky_node_evidence.chat_id
					   AND COALESCE(t.tool_call_id, '') = COALESCE(sky_node_evidence.tool_call_id, '')
					   AND t.source_kind = sky_node_evidence.source_kind
				   )`,
			).run(src, dst);
			const res = db
				.prepare(`UPDATE sky_node_evidence SET node_id = ? WHERE node_id = ?`)
				.run(dst, src);
			return Number(res.changes ?? 0);
		}),
	);
}

/**
 * Return distinct Sky node IDs already linked to the given unit objective(s)
 * via settled Lesson checks (`source_kind = 'lesson_check'`), enabling
 * objective-scoped Practice attribution before falling back to all unit stars.
 */
export function listUnitSkyNodesForObjectives(
	unitId: string,
	objectiveIds: readonly string[],
): string[] {
	const cleanUnitId = unitId.trim();
	const cleanObjIds = new Set(objectiveIds.map((id) => id.trim()).filter(Boolean));
	if (!cleanUnitId || cleanObjIds.size === 0) return [];
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT node_id, objective_id, objective_ids_json FROM sky_node_evidence
				 WHERE unit_id = ? AND source_kind = 'lesson_check'`,
			)
			.all(cleanUnitId) as Array<{
			node_id: string;
			objective_id: string | null;
			objective_ids_json?: string | null;
		}>;
		const matched: string[] = [];
		const seen = new Set<string>();
		for (const r of rows) {
			if (!r.node_id || seen.has(r.node_id)) continue;
			let hit = Boolean(r.objective_id && cleanObjIds.has(r.objective_id));
			if (!hit && r.objective_ids_json) {
				try {
					const parsed = JSON.parse(r.objective_ids_json) as unknown;
					if (Array.isArray(parsed)) {
						hit = parsed.some((id) => typeof id === "string" && cleanObjIds.has(id));
					}
				} catch {
					// Ignore malformed objective_ids_json.
				}
			}
			if (hit) {
				seen.add(r.node_id);
				matched.push(r.node_id);
			}
		}
		return matched;
	});
}

/**
 * Aggregate Two-Plane per-node mastery, active Lesson comprehension checks,
 * recent misconceptions, and linked curriculum steps across canonical IDs AND
 * historical merged aliases (`graph_node_aliases`).
 */
export function getSkyEvidenceSummaries(
	nodeIds: readonly string[],
	resolveCanonicalId?: (id: string) => string,
): Map<string, SkyNodeEvidenceSummary> {
	const out = new Map<string, SkyNodeEvidenceSummary>();
	if (nodeIds.length === 0) return out;

	const canonicalIds = [...new Set(nodeIds.map((id) => resolveCanonicalId?.(id) ?? id).filter(Boolean))];
	if (canonicalIds.length === 0) return out;

	return withDb((db) => {
		// Expand canonical IDs to include any merged alias IDs pointing to them.
		const aliasToCanonical = new Map<string, string>();
		const queryIds = new Set<string>(canonicalIds);
		for (const cid of canonicalIds) aliasToCanonical.set(cid, cid);

		const cPlaceholders = canonicalIds.map(() => "?").join(", ");
		const aliasRows = db
			.prepare(`SELECT alias_id, canonical_id FROM graph_node_aliases WHERE canonical_id IN (${cPlaceholders})`)
			.all(...canonicalIds) as Array<{ alias_id: string; canonical_id: string }>;
		for (const a of aliasRows) {
			queryIds.add(a.alias_id);
			aliasToCanonical.set(a.alias_id, a.canonical_id);
		}

		const allQueryIds = [...queryIds];
		const qPlaceholders = allQueryIds.map(() => "?").join(", ");
		const evRows = db
			.prepare(
				`SELECT e.id, e.node_id, e.chat_id, e.tool_call_id, e.source_kind, e.attribution_kind,
				        e.outcome, e.rung, e.miss_class, e.misconception, e.created_at,
				        u.title AS unit_title
				 FROM sky_node_evidence e
				 LEFT JOIN curriculum_units u ON u.id = e.unit_id
				 WHERE e.node_id IN (${qPlaceholders})
				 ORDER BY e.created_at DESC, e.rowid DESC`,
			)
			.all(...allQueryIds) as Array<{
			id: string;
			node_id: string;
			chat_id: string;
			tool_call_id: string | null;
			source_kind: SkyEvidenceSourceKind;
			attribution_kind: SkyEvidenceAttributionKind | null;
			outcome: string;
			rung: string | null;
			miss_class: string | null;
			misconception: string | null;
			created_at: string;
			unit_title: string | null;
		}>;

		// Also gather curriculum unit links directly from `curriculum_units.sky_node_ids_json`.
		const unitTitlesByCanonical = new Map<string, Set<string>>();
		const unitRows = db
			.prepare(`SELECT title, sky_node_ids_json FROM curriculum_units WHERE sky_node_ids_json != '[]'`)
			.all() as Array<{ title: string; sky_node_ids_json: string }>;
		for (const u of unitRows) {
			try {
				const ids = JSON.parse(u.sky_node_ids_json) as unknown;
				if (!Array.isArray(ids)) continue;
				for (const raw of ids) {
					if (typeof raw !== "string") continue;
					const mapped = aliasToCanonical.get(raw) ?? (resolveCanonicalId ? resolveCanonicalId(raw) : raw);
					if (!canonicalIds.includes(mapped)) continue;
					let set = unitTitlesByCanonical.get(mapped);
					if (!set) {
						set = new Set<string>();
						unitTitlesByCanonical.set(mapped, set);
					}
					set.add(u.title);
				}
			} catch {
				// Ignore malformed JSON.
			}
		}

		type Bucket = {
			// Plane 1: Inactive Retrieval Mastery
			practiceCount: number;
			cleanSolves: number;
			hintedSolves: number;
			misses: number;
			structuralMisses: number;
			lastPracticedAt: string | null;
			recentMisconception: string | null;
			practiceClearedByCleanSolve: boolean;
			// Plane 2: Active Comprehension Checks
			lessonCheckCount: number;
			lessonChecksPassed: number;
			lessonChecksMissed: number;
			lastCheckedAt: string | null;
			lessonClearedByPass: boolean;
			hasDirectOrSegmentLesson: boolean;
			directOrSegmentLessonGap: string | null;
			fallbackLessonGap: string | null;
			// Dedupe & linkage
			seenKeys: Set<string>;
			units: Set<string>;
		};
		const buckets = new Map<string, Bucket>();
		const getBucket = (cid: string): Bucket => {
			let b = buckets.get(cid);
			if (!b) {
				b = {
					practiceCount: 0,
					cleanSolves: 0,
					hintedSolves: 0,
					misses: 0,
					structuralMisses: 0,
					lastPracticedAt: null,
					recentMisconception: null,
					practiceClearedByCleanSolve: false,
					lessonCheckCount: 0,
					lessonChecksPassed: 0,
					lessonChecksMissed: 0,
					lastCheckedAt: null,
					lessonClearedByPass: false,
					hasDirectOrSegmentLesson: false,
					directOrSegmentLessonGap: null,
					fallbackLessonGap: null,
					seenKeys: new Set<string>(),
					units: new Set(unitTitlesByCanonical.get(cid) ?? []),
				};
				buckets.set(cid, b);
			}
			return b;
		};

		for (const cid of canonicalIds) {
			if ((unitTitlesByCanonical.get(cid)?.size ?? 0) > 0) {
				getBucket(cid);
			}
		}

		// Rows are ordered newest-first (`created_at DESC, rowid DESC`), so a newer clean
		// Practice/Skip solve sets `practiceClearedByCleanSolve = true` before older rows run.
		for (const row of evRows) {
			const cid = aliasToCanonical.get(row.node_id) ?? row.node_id;
			const b = getBucket(cid);

			// Dedupe across merged aliases so two stars that received the same check never double-count.
			const dedupeKey = `${row.chat_id}\u0000${row.tool_call_id ?? row.id}\u0000${row.source_kind}`;
			if (b.seenKeys.has(dedupeKey)) continue;
			b.seenKeys.add(dedupeKey);

			if (row.unit_title) b.units.add(row.unit_title);

			if (row.source_kind === "practice_conclude" || row.source_kind === "skip_challenge") {
				b.practiceCount += 1;
				if (!b.lastPracticedAt) b.lastPracticedAt = row.created_at;
				const isClean = row.outcome === "solved" && (row.rung === null || row.rung === "R0");
				if (isClean) {
					b.cleanSolves += 1;
					b.practiceClearedByCleanSolve = true;
				} else if (row.outcome === "solvedWithHints" || row.outcome === "solved") {
					b.hintedSolves += 1;
				} else if (row.outcome === "surrendered" || row.outcome === "movedOn" || row.outcome === "missed") {
					b.misses += 1;
				}
				if (row.miss_class === "structural") b.structuralMisses += 1;
				if (!b.practiceClearedByCleanSolve && !b.recentMisconception && row.misconception) {
					b.recentMisconception = row.misconception;
				}
			} else if (row.source_kind === "lesson_check") {
				b.lessonCheckCount += 1;
				if (!b.lastCheckedAt) b.lastCheckedAt = row.created_at;
				const attr: SkyEvidenceAttributionKind = row.attribution_kind ?? "direct";
				if (attr === "direct" || attr === "segment") {
					b.hasDirectOrSegmentLesson = true;
				}
				if (row.outcome === "solved") {
					b.lessonChecksPassed += 1;
					b.lessonClearedByPass = true;
				} else if (row.outcome === "missed") {
					b.lessonChecksMissed += 1;
					if (!b.practiceClearedByCleanSolve && !b.lessonClearedByPass && row.misconception) {
						if (attr === "unit_fallback") {
							if (!b.fallbackLessonGap) b.fallbackLessonGap = row.misconception;
						} else if (!b.directOrSegmentLessonGap) {
							b.directOrSegmentLessonGap = row.misconception;
						}
					}
				}
			}
		}

		for (const [cid, b] of buckets) {
			if (b.practiceCount === 0 && b.lessonCheckCount === 0 && b.units.size === 0) continue;
			const recentLessonGap = b.hasDirectOrSegmentLesson
				? b.directOrSegmentLessonGap
				: (b.directOrSegmentLessonGap ?? b.fallbackLessonGap);
			out.set(cid, {
				nodeId: cid,
				practiceCount: b.practiceCount,
				cleanSolves: b.cleanSolves,
				hintedSolves: b.hintedSolves,
				misses: b.misses,
				structuralMisses: b.structuralMisses,
				lastPracticedAt: b.lastPracticedAt,
				recentMisconception: b.recentMisconception,
				lessonCheckCount: b.lessonCheckCount,
				lessonChecksPassed: b.lessonChecksPassed,
				lessonChecksMissed: b.lessonChecksMissed,
				lastCheckedAt: b.lastCheckedAt,
				recentLessonGap,
				curriculumUnits: [...b.units].slice(0, 4),
			});
		}
		return out;
	});
}
