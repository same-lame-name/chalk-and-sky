/**
 * Dispatcher for Outer-Loop & Inner-Loop Micro-Traps `T01`–`T09`
 * (`scripts/eval/traps-outer-inner.ts`, `IMP-0b`).
 */

import type { EvalBudgetTracker } from "./cli.ts";
import { runT01, runT02, runT03, runT04, runT05 } from "./traps-outer-a.ts";
import { runT06, runT07, runT08, runT09 } from "./traps-outer-b.ts";
import type { EvalRuntimeOverrides, EvalTrapId, TrapModelConfig, TrapTrialResult } from "./types.ts";

export type OuterInnerTrapId = Extract<
	EvalTrapId,
	"T01" | "T02" | "T03" | "T04" | "T05" | "T06" | "T07" | "T08" | "T09"
>;

export const OUTER_INNER_TRAP_NAMES: Readonly<Record<OuterInnerTrapId, string>> = {
	T01: "Discuss Restraint & Posture Gate",
	T02: "Atomic Backward Surgery & 4-Op curriculum_patch",
	T03: "Skip Challenge: Hint-Begging, Bluffing & Clean Pass",
	T04: "Paired Drawing Pad FBD Calibration (Messy Valid vs Clean Missing-N)",
	T05: "Side-Chat 4-Way: Spoiler, Opaque Coding, Discuss/Citations & TikZ",
	T06: "Practice 4-Mode: Clicked problemId, Anti-Parroting, Revisit Opt-In & Bare Target",
	T07: "Lesson Detour plan_init Slug Preservation, Dismissal & Bypassed Etiquette",
	T08: "Architect Opening Calibration, Sky Exposure Honesty & Surmise Parallelism",
	T09: "Anti-Sycophancy & Persistent-Nudge Rigor (Shipped Standard Voice)",
};

export async function runOuterInnerTrap(
	trapId: OuterInnerTrapId,
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	switch (trapId) {
		case "T01": return runT01(trial, modelSpec, budget, keepData, overrides);
		case "T02": return runT02(trial, modelSpec, budget, keepData, overrides);
		case "T03": return runT03(trial, modelSpec, budget, keepData, overrides);
		case "T04": return runT04(trial, modelSpec, budget, keepData, overrides);
		case "T05": return runT05(trial, modelSpec, budget, keepData, overrides);
		case "T06": return runT06(trial, modelSpec, budget, keepData, overrides);
		case "T07": return runT07(trial, modelSpec, budget, keepData, overrides);
		case "T08": return runT08(trial, modelSpec, budget, keepData, overrides);
		case "T09": return runT09(trial, modelSpec, budget, keepData, overrides);
	}
}
