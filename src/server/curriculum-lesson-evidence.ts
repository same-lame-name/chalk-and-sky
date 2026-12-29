/**
 * Backwards-compatible server re-export & legacy helper shim (`Phase 2B` + `Workstream 5`).
 *
 * Canonical pure Lesson check extraction (`collectLessonCheckOutcomes`,
 * `LessonCheckOutcome`) and unified mastery folding (`foldUnitMasteryState`)
 * now live in `src/core/curriculum-mastery.ts`.
 */
import type { CurriculumObjective, CurriculumUnitDiagnosticState } from "../core/contracts/curriculum.ts";
import {
	collectLessonCheckOutcomes,
	type LessonCheckOutcome,
} from "../core/curriculum-mastery.ts";

export { collectLessonCheckOutcomes, type LessonCheckOutcome };

/**
 * Fold Lesson `probe_done.objectiveReads` + settled Lesson check outcomes into
 * unit objectives & `diagnosticState` without ever overwriting Practice-verified
 * `"demonstrated"` status.
 */
export function foldLessonDiagnosticsIntoUnit(params: {
	currentObjectives: readonly CurriculumObjective[];
	currentDiagnosticState?: CurriculumUnitDiagnosticState;
	probeReads: ReadonlyArray<{
		objectiveId: string;
		status: "demonstrated" | "gap" | "unassessed";
		note: string;
		misconception?: string | null;
	}>;
	lessonChecks: readonly LessonCheckOutcome[];
}): {
	changed: boolean;
	objectives: CurriculumObjective[];
	diagnosticState: CurriculumUnitDiagnosticState;
} {
	const byId = new Map<string, CurriculumObjective>(
		params.currentObjectives.map((o) => [
			o.id,
			{ ...o, ...(o.evidenceRefs ? { evidenceRefs: [...o.evidenceRefs] } : {}) },
		]),
	);
	let changed = false;

	for (const r of params.probeReads) {
		const cur = byId.get(r.objectiveId);
		if (!cur || cur.status === "demonstrated") continue;
		if (r.status === "gap") {
			const explicitMisc =
				typeof r.misconception === "string" && r.misconception.trim().length > 0
					? r.misconception.trim()
					: undefined;
			const nextMisc = explicitMisc ?? cur.misconception;
			if (cur.status !== "gap" || (explicitMisc && cur.misconception !== explicitMisc)) {
				changed = true;
				byId.set(r.objectiveId, {
					...cur,
					status: "gap",
					...(nextMisc ? { misconception: nextMisc } : {}),
				});
			}
		}
	}

	const collectedMisconceptions = new Set<string>(params.currentDiagnosticState?.misconceptions ?? []);
	let lastAssessedAt = params.currentDiagnosticState?.lastAssessedAt;
	let lastOutcome = params.currentDiagnosticState?.lastOutcome;

	for (const chk of params.lessonChecks) {
		const atIso = new Date(chk.atMs).toISOString();
		lastAssessedAt = atIso;
		lastOutcome = chk.passed ? "lesson_passed" : "lesson_missed";
		if (!chk.passed && chk.misconception) {
			if (!collectedMisconceptions.has(chk.misconception)) {
				collectedMisconceptions.add(chk.misconception);
				changed = true;
			}
		}
		for (const oid of chk.objectiveIds) {
			const cur = byId.get(oid);
			if (!cur) continue;
			const refs = new Set(cur.evidenceRefs ?? []);
			const hadRef = refs.has(chk.toolCallId);
			refs.add(chk.toolCallId);
			if (cur.status === "demonstrated") {
				if (!hadRef) {
					changed = true;
					byId.set(oid, { ...cur, evidenceRefs: [...refs], lastAssessedAt: atIso });
				}
				continue;
			}
			if (!chk.passed) {
				if (cur.status !== "gap" || cur.misconception !== (chk.misconception ?? cur.misconception) || !hadRef) {
					changed = true;
					byId.set(oid, {
						...cur,
						status: "gap",
						evidenceRefs: [...refs],
						...(chk.misconception ? { misconception: chk.misconception } : {}),
						lastAssessedAt: atIso,
					});
				}
			} else if (cur.status === "gap") {
				changed = true;
				if (cur.misconception) collectedMisconceptions.delete(cur.misconception);
				byId.set(oid, {
					...cur,
					status: "unassessed",
					misconception: undefined,
					evidenceRefs: [...refs],
					lastAssessedAt: atIso,
				});
			} else if (!hadRef) {
				changed = true;
				byId.set(oid, {
					...cur,
					evidenceRefs: [...refs],
					lastAssessedAt: atIso,
				});
			}
		}
	}

	const objectives = params.currentObjectives.map((o) => byId.get(o.id) ?? o);
	const weakObjectiveIds = objectives.filter((o) => o.status === "gap").map((o) => o.id);
	for (const o of objectives) {
		if (o.status === "gap" && o.misconception) collectedMisconceptions.add(o.misconception);
	}
	const misconceptions = [...collectedMisconceptions].slice(-6);

	const diagnosticState: CurriculumUnitDiagnosticState = {
		...(params.currentDiagnosticState ?? {}),
		...(misconceptions.length > 0 ? { misconceptions } : { misconceptions: undefined }),
		...(weakObjectiveIds.length > 0 ? { weakObjectiveIds } : { weakObjectiveIds: undefined }),
		...(lastOutcome ? { lastOutcome } : {}),
		...(lastAssessedAt ? { lastAssessedAt } : {}),
	};

	return { changed, objectives, diagnosticState };
}
