/**
 * Pure Cepeda et al. (2008) Spaced Revisit Scheduler & Backward Structural
 * Prerequisite Remediation (`Core Curriculum Engine`, `workbench.db v5`).
 *
 * Zero Node/IO imports — pure deterministic math operating on `revisit_stage`,
 * `revisit_due_at`, and `revisit_flagged_reason` columns already present in `v5`.
 */
import type { CurriculumUnit } from "./contracts/curriculum.ts";

/** Clean-solve interval ladder in days (Cepeda et al. 2008 lag progression). */
export const CEPEDA_INTERVAL_DAYS = [3, 10, 28, 75] as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Minimum elapsed time between two clean solves before advancing the Cepeda
 *  retention stage again (12 hours). Prevents solving 4 problems in a single
 *  15-minute sitting from jumping stage 0 → 4 (+75 days). */
export const CEPEDA_MIN_STAGE_LAG_MS = 12 * 60 * 60 * 1000;

export interface RevisitOutcomeInput {
	readonly outcome: string;
	readonly rung: string | null;
	readonly retest: boolean;
}

export interface RevisitDecision {
	readonly nextStage: number;
	readonly dueAtIso: string;
	readonly intervalDays: number;
}

/**
 * Compute the next spaced revisit stage & due timestamp from a concluded practice outcome:
 *  - Clean solve (`outcome === "solved"`, `rung ∈ {null, "R0"}`, `!retest`):
 *    advances stage (`0→1: +3d`, `1→2: +10d`, `2→3: +28d`, `3→4: +75d`, capped at stage 4 / 75d).
 *  - Hint-assisted (`outcome === "solvedWithHints"` or `rung` is `R1..R5`):
 *    holds current stage steady and schedules `+2d`.
 *  - Surrendered / movedOn / retest:
 *    steps stage down (`Math.max(0, stage - 1)`) and schedules `+1d`.
 */
export function computeCepedaRevisit(
	currentStage: number,
	conclude: RevisitOutcomeInput,
	nowMs: number = Date.now(),
): RevisitDecision {
	const safeStage = Number.isFinite(currentStage) && currentStage >= 0 ? Math.trunc(currentStage) : 0;
	const isCleanSolve =
		conclude.outcome === "solved" &&
		(conclude.rung === null || conclude.rung === "R0") &&
		!conclude.retest;
	const isHinted =
		conclude.outcome === "solvedWithHints" ||
		(conclude.outcome === "solved" && conclude.rung !== null && conclude.rung !== "R0");

	let nextStage: number;
	let intervalDays: number;
	if (isCleanSolve) {
		const idx = Math.min(safeStage, CEPEDA_INTERVAL_DAYS.length - 1);
		intervalDays = CEPEDA_INTERVAL_DAYS[idx]!;
		nextStage = Math.min(safeStage + 1, CEPEDA_INTERVAL_DAYS.length);
	} else if (isHinted && !conclude.retest) {
		nextStage = safeStage;
		intervalDays = 2;
	} else {
		nextStage = Math.max(0, safeStage - 1);
		intervalDays = 1;
	}

	return {
		nextStage,
		intervalDays,
		dueAtIso: new Date(nowMs + intervalDays * MS_PER_DAY).toISOString(),
	};
}

/**
 * Backward structural remediation:
 * When `missClass === "structural"` lands on `unit`, return direct prerequisite units
 * currently marked `"solid"` or `"skipped_verified"` so they can be quietly flagged
 * for a revisit (without ever blocking navigation or nagging with modals).
 */
export function findStructuralRemediationPrereqs(
	unit: Pick<CurriculumUnit, "id" | "title" | "prereqIds">,
	allUnits: readonly CurriculumUnit[],
): CurriculumUnit[] {
	if (unit.prereqIds.length === 0) return [];
	const byId = new Map(allUnits.map((u) => [u.id, u]));
	const flagged: CurriculumUnit[] = [];
	for (const prereqId of unit.prereqIds) {
		const prereq = byId.get(prereqId);
		if (!prereq) continue;
		if (prereq.status === "solid" || prereq.status === "skipped_verified") {
			flagged.push(prereq);
		}
	}
	return flagged;
}

export interface TimedRevisitOutcomeInput extends RevisitOutcomeInput {
	readonly atMs: number;
}

export interface FoldedCepedaRevisit {
	readonly stage: number;
	readonly dueAtIso: string;
	readonly intervalDays: number;
	readonly lastConcludeMs: number;
}

/**
 * Deterministic, idempotent chronological Cepeda fold across all non-dismissed
 * settled practice `conclude` calls for a unit (fixes both P0 stage inflation
 * across post-turn ticks AND same-sitting stage inflation when multiple clean
 * solves occur within `CEPEDA_MIN_STAGE_LAG_MS`).
 */
export function foldCepedaRevisits(
	concludes: readonly TimedRevisitOutcomeInput[],
): FoldedCepedaRevisit | null {
	if (concludes.length === 0) return null;
	let stage = 0;
	let decision: RevisitDecision | null = null;
	let lastConcludeMs = 0;
	let lastStageAdvanceMs: number | null = null;
	for (const entry of concludes) {
		const atMs = Number.isFinite(entry.atMs) && entry.atMs > 0 ? entry.atMs : Date.now();
		const isCleanSolve =
			entry.outcome === "solved" &&
			(entry.rung === null || entry.rung === "R0") &&
			!entry.retest;
		if (
			isCleanSolve &&
			lastStageAdvanceMs !== null &&
			atMs - lastStageAdvanceMs < CEPEDA_MIN_STAGE_LAG_MS
		) {
			// Same-sitting clean solve: hold current stage steady (do not jump
			// multiple Cepeda lags within one sitting), refreshing dueAt from atMs.
			const heldIdx = Math.max(0, Math.min(stage - 1, CEPEDA_INTERVAL_DAYS.length - 1));
			const intervalDays = CEPEDA_INTERVAL_DAYS[heldIdx]!;
			decision = {
				nextStage: stage,
				intervalDays,
				dueAtIso: new Date(atMs + intervalDays * MS_PER_DAY).toISOString(),
			};
			lastConcludeMs = atMs;
			continue;
		}
		decision = computeCepedaRevisit(stage, entry, atMs);
		if (decision.nextStage > stage) {
			lastStageAdvanceMs = atMs;
		} else if (decision.nextStage < stage) {
			lastStageAdvanceMs = null;
		}
		stage = decision.nextStage;
		lastConcludeMs = atMs;
	}
	if (!decision) return null;
	return {
		stage: decision.nextStage,
		dueAtIso: decision.dueAtIso,
		intervalDays: decision.intervalDays,
		lastConcludeMs,
	};
}

/** Initial Cepeda revisit decision when a unit is verified via Skip Challenge. */
export function initialSkipVerifiedRevisit(nowMs: number = Date.now()): RevisitDecision {
	return computeCepedaRevisit(0, { outcome: "solved", rung: "R0", retest: false }, nowMs);
}

/** Quiet, human classroom copy explaining why an upstream step was flagged for revisit. */
export function structuralRemediationReason(downstreamUnitTitle: string): string {
	return `Worth a quick look — a foundational gap came up while practicing “${downstreamUnitTitle}”.`;
}
