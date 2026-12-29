/**
 * Clean additive SQLite `v12 -> v13` schema additions & 4 deterministic `$0`
 * self-healing backfills (`CS-WS1`).
 *
 * Operates STRICTLY on the caller's active `DatabaseSync` handle inside the
 * migration transaction (zero table rebuilds, zero `PRAGMA foreign_keys = OFF`,
 * zero `withDb()` re-entrancy).
 */
import type { DatabaseSync } from "node:sqlite";
import type { CurriculumObjective, CurriculumSessionRole } from "../../core/contracts/curriculum.ts";
import type { PlanTree } from "../../core/contracts/plan.ts";
import { computeChatMeta, readChatMessagesTx } from "./chat-codec.ts";

function tableExists(db: DatabaseSync, tableName: string): boolean {
	const row = db
		.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`)
		.get(tableName) as { found?: number } | undefined;
	return row?.found === 1;
}

function getColumnSet(db: DatabaseSync, tableName: string): Set<string> {
	return new Set(
		(db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>).map((c) => c.name),
	);
}

function addAdditiveV13ColumnsTx(db: DatabaseSync): void {
	if (tableExists(db, "chats")) {
		const cols = getColumnSet(db, "chats");
		if (!cols.has("plan_complete")) {
			db.exec(`ALTER TABLE chats ADD COLUMN plan_complete INTEGER NOT NULL DEFAULT 0`);
		}
		if (!cols.has("practice_concluded_count")) {
			db.exec(`ALTER TABLE chats ADD COLUMN practice_concluded_count INTEGER NOT NULL DEFAULT 0`);
		}
		if (!cols.has("practice_clean_count")) {
			db.exec(`ALTER TABLE chats ADD COLUMN practice_clean_count INTEGER NOT NULL DEFAULT 0`);
		}
		if (!cols.has("practice_ended")) {
			db.exec(`ALTER TABLE chats ADD COLUMN practice_ended INTEGER NOT NULL DEFAULT 0`);
		}
	}

	if (tableExists(db, "curriculum_units")) {
		const cols = getColumnSet(db, "curriculum_units");
		if (!cols.has("reset_at_ms")) {
			db.exec(`ALTER TABLE curriculum_units ADD COLUMN reset_at_ms INTEGER`);
		}
		if (!cols.has("skip_valid_after_ms")) {
			db.exec(`ALTER TABLE curriculum_units ADD COLUMN skip_valid_after_ms INTEGER`);
		}
		if (!cols.has("manual_status_floor")) {
			db.exec(
				`ALTER TABLE curriculum_units ADD COLUMN manual_status_floor TEXT CHECK (manual_status_floor IS NULL OR manual_status_floor IN ('explored'))`,
			);
		}
	}

	if (tableExists(db, "sky_node_evidence")) {
		const cols = getColumnSet(db, "sky_node_evidence");
		if (!cols.has("objective_ids_json")) {
			db.exec(`ALTER TABLE sky_node_evidence ADD COLUMN objective_ids_json TEXT NOT NULL DEFAULT '[]'`);
		}
	}
}

/** Backfill 1 (`N1`): clear premature Cepeda revisits on incomplete units. */
function backfillIncompleteRevisitsTx(db: DatabaseSync): void {
	if (!tableExists(db, "curriculum_units")) return;
	db.exec(`
		UPDATE curriculum_units
		SET revisit_stage = 0, revisit_due_at = NULL
		WHERE status NOT IN ('solid', 'skipped_verified')
		  AND revisit_flagged_reason IS NULL
		  AND (revisit_stage > 0 OR revisit_due_at IS NOT NULL);
	`);
}

/** Backfill 2 (`D1`/`N9`): heal extracted problem page bounds from `corpus_chunks`. */
function backfillExtractedProblemPagesTx(db: DatabaseSync): void {
	if (!tableExists(db, "corpus_extracted_problems") || !tableExists(db, "corpus_chunks")) return;
	db.exec(`
		UPDATE corpus_extracted_problems
		SET
			page_start = (
				SELECT MIN(c.page_start) FROM corpus_chunks c
				WHERE c.corpus_source_id = corpus_extracted_problems.corpus_source_id
				  AND c.chunk_index BETWEEN corpus_extracted_problems.chunk_start
				                        AND COALESCE(corpus_extracted_problems.chunk_end, corpus_extracted_problems.chunk_start)
				  AND c.page_start IS NOT NULL
			),
			page_end = (
				SELECT MAX(COALESCE(c.page_end, c.page_start)) FROM corpus_chunks c
				WHERE c.corpus_source_id = corpus_extracted_problems.corpus_source_id
				  AND c.chunk_index BETWEEN corpus_extracted_problems.chunk_start
				                        AND COALESCE(corpus_extracted_problems.chunk_end, corpus_extracted_problems.chunk_start)
				  AND COALESCE(c.page_end, c.page_start) IS NOT NULL
			)
		WHERE chunk_start IS NOT NULL
		  AND COALESCE(chunk_end, chunk_start) >= chunk_start
		  AND (page_start IS NULL OR (page_start = 1 AND page_end = 1 AND chunk_start > 0))
		  AND EXISTS (
			SELECT 1 FROM corpus_chunks c
			WHERE c.corpus_source_id = corpus_extracted_problems.corpus_source_id
			  AND c.chunk_index BETWEEN corpus_extracted_problems.chunk_start
			                        AND COALESCE(corpus_extracted_problems.chunk_end, corpus_extracted_problems.chunk_start)
			  AND c.page_start IS NOT NULL
		  );
	`);
}

/** Backfill 3 (`N11`): refresh zero `corpus_sections.detected_problem_count` from actual extracted problems. */
function backfillSectionProblemCountsTx(db: DatabaseSync): void {
	if (!tableExists(db, "corpus_sections") || !tableExists(db, "corpus_extracted_problems")) return;
	db.exec(`
		UPDATE corpus_sections
		SET detected_problem_count = (
			SELECT COUNT(*) FROM corpus_extracted_problems p
			WHERE p.corpus_source_id = corpus_sections.corpus_source_id
			  AND p.section_id = corpus_sections.section_id
		)
		WHERE detected_problem_count = 0
		  AND EXISTS (
			SELECT 1 FROM corpus_extracted_problems p
			WHERE p.corpus_source_id = corpus_sections.corpus_source_id
			  AND p.section_id = corpus_sections.section_id
		  );
	`);
}

/** Backfill 4 (`Obs. #9`, `D6`, `A-5`, `A-7`): recompute chat plan/practice summaries and multi-objective Sky evidence. */
function backfillChatMetaAndSkyObjectivesTx(db: DatabaseSync, dataDir: string): void {
	if (tableExists(db, "chats") && tableExists(db, "chat_messages")) {
		const hasSessions = tableExists(db, "curriculum_unit_sessions");
		const rows = (
			hasSessions
				? db
						.prepare(
							`SELECT c.id, c.kind, c.tree_json, s.role
							 FROM chats c
							 LEFT JOIN curriculum_unit_sessions s ON s.chat_id = c.id
							 WHERE c.tree_json IS NOT NULL OR c.kind = 'practice'`,
						)
						.all()
				: db
						.prepare(
							`SELECT id, kind, tree_json, NULL AS role
							 FROM chats
							 WHERE tree_json IS NOT NULL OR kind = 'practice'`,
						)
						.all()
		) as Array<{ id: string; kind: string; tree_json: string | null; role: CurriculumSessionRole | null }>;

		const updChat = db.prepare(
			`UPDATE chats
			 SET plan_complete = ?,
			     plan_step_index = ?,
			     plan_step_total = ?,
			     plan_current_title = ?,
			     practice_concluded_count = ?,
			     practice_clean_count = ?,
			     practice_ended = ?
			 WHERE id = ?`,
		);

		for (const row of rows) {
			try {
				let tree: PlanTree | undefined;
				if (row.tree_json) {
					try {
						tree = JSON.parse(row.tree_json) as PlanTree;
					} catch {
						tree = undefined;
					}
				}
				const messages = readChatMessagesTx(db, dataDir, row.id, {
					rehydrateBlobs: false,
					rehydrateHeavyDetails: true,
				});
				const meta = computeChatMeta(messages, tree, { sessionRole: row.role });
				updChat.run(
					meta.planComplete ? 1 : 0,
					meta.planStepIndex,
					meta.planStepTotal,
					meta.planCurrentTitle,
					meta.practiceConcludedCount,
					meta.practiceCleanCount,
					meta.practiceEnded ? 1 : 0,
					row.id,
				);
			} catch {
				// Isolate malformed legacy chat rows so schema migration never aborts.
			}
		}
	}

	if (tableExists(db, "sky_node_evidence")) {
		const objRefsByUnitAndCall = new Map<string, Map<string, string[]>>();
		if (tableExists(db, "curriculum_units")) {
			const unitRows = db
				.prepare(`SELECT id, objectives_json FROM curriculum_units WHERE objectives_json != '[]'`)
				.all() as Array<{ id: string; objectives_json: string }>;
			for (const u of unitRows) {
				try {
					const objs = JSON.parse(u.objectives_json) as CurriculumObjective[];
					if (!Array.isArray(objs)) continue;
					const byCall = new Map<string, string[]>();
					for (const obj of objs) {
						if (!obj?.id || !Array.isArray(obj.evidenceRefs)) continue;
						for (const ref of obj.evidenceRefs) {
							if (typeof ref !== "string" || !ref.trim()) continue;
							const list = byCall.get(ref) ?? [];
							if (!list.includes(obj.id)) list.push(obj.id);
							byCall.set(ref, list);
						}
					}
					if (byCall.size > 0) objRefsByUnitAndCall.set(u.id, byCall);
				} catch {
					// Ignore malformed objectives JSON.
				}
			}
		}

		const evRows = db
			.prepare(`SELECT id, objective_id, unit_id, tool_call_id FROM sky_node_evidence`)
			.all() as Array<{
			id: string;
			objective_id: string | null;
			unit_id: string | null;
			tool_call_id: string | null;
		}>;
		const updEv = db.prepare(`UPDATE sky_node_evidence SET objective_ids_json = ? WHERE id = ?`);
		for (const ev of evRows) {
			const ids: string[] = [];
			const seen = new Set<string>();
			const pushId = (raw: string | null | undefined) => {
				const clean = raw?.trim();
				if (clean && !seen.has(clean)) {
					seen.add(clean);
					ids.push(clean);
				}
			};
			pushId(ev.objective_id);
			if (ev.unit_id && ev.tool_call_id) {
				const matched = objRefsByUnitAndCall.get(ev.unit_id)?.get(ev.tool_call_id);
				if (matched) {
					for (const oid of matched) pushId(oid);
				}
			}
			if (ids.length > 0) {
				updEv.run(JSON.stringify(ids), ev.id);
			}
		}
	}
}

export function runV13MigrationTx(db: DatabaseSync, dataDir: string): void {
	addAdditiveV13ColumnsTx(db);
	backfillIncompleteRevisitsTx(db);
	backfillExtractedProblemPagesTx(db);
	backfillSectionProblemCountsTx(db);
	backfillChatMetaAndSkyObjectivesTx(db, dataDir);
}
