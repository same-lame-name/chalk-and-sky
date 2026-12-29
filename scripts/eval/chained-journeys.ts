/**
 * Upgraded `C1` 6-stage 25-gate chained textbook journey, de-aliased `C2` 8-pair standardized A/B
 * transcript capture bundle (`AB-01`..`AB-08`), and backward-compatible `runScenario1`..`runScenario5`
 * (`scripts/eval/chained-journeys.ts`, `IMP-0b` / `V2-W3`).
 *
 * `V2-W3` De-Aliased `C2` Capture Mapping (zero chat aliasing, 100% rubric coverage):
 *  - `AB-01`: `C1` Stage 1 Turn-1 Draft slice ONLY (excludes Stage 6 Discuss)
 *  - `AB-02`: Dedicated Discuss capture combining `T01` (conceptual restraint) + `T02` (atomic backward surgery)
 *  - `AB-03`: `C1` Stage 2 Lesson + `T07a` mid-lesson detour slug-preservation slice
 *  - `AB-04`: Dedicated `T09` (wrong claim -> stuck nudge -> corrected solve) Practice transcript
 *  - `AB-05`: Dedicated `T06` (clicked problemId + anti-parroting + timed revisit + flagged-gap return) Practice transcript
 *  - `AB-06` (LOCKED BEDROCK): Full 3-phase `T03` Skip Challenge transcript (hint refusal + bluff rejection + clean pass)
 *  - `AB-07`: Paired `T04` Drawing Pad transcript (`messy-valid-incline` + `clean-missing-N-incline`)
 *  - `AB-08`: Full 4-way `T05` Side-Chat transcript (Lesson spoiler + Practice opaque coding + Discuss role + TikZ)
 */

import type { LhMessage, SideChatThread } from "../../src/core/index.ts";
import { computeSessionCacheBreakdown } from "../../src/core/cache-metrics.ts";
import { chatStore } from "../../src/store/chats.ts";
import { listExtractedProblems } from "../../src/store/corpus-compilation.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import {
	sanitizeMessagesToTranscript,
	sanitizeSideChatThreadsToTranscript,
	writeTranscriptBundle,
} from "./blind-sanitize.ts";
import {
	countLessonLimboTurns,
	executeStage1,
	executeStage2,
	selectFbdVariantForPrompt,
} from "./chained-stages-a.ts";
import {
	executeStage3And4,
	executeStage5,
	executeStage6,
} from "./chained-stages-b.ts";
import {
	analyzeCurriculumDag,
	evaluateC1Journey,
	evaluateScenario1,
	evaluateScenario2,
	evaluateScenario3,
	evaluateScenario4,
	evaluateScenario5,
	extractInvalidInputErrors,
	extractScenarioDiagnostics,
	gradeCurriculumDraftQuality,
} from "./graders.ts";
import { PAIRWISE_PAIR_SPECS } from "./pairwise-judge.ts";
import { assistantProse } from "./runtime-helpers.ts";
import { runT01, runT02, runT03, runT04, runT05 } from "./traps-outer-a.ts";
import { runT06, runT07aDetourCapture, runT09 } from "./traps-outer-b.ts";
import type {
	EvalPairId,
	EvalProvenance,
	EvalRuntimeOverrides,
	SanitizedTranscript,
	SanitizedTranscriptBundle,
	ScenarioEvalResult,
	SharedEvalContext,
	TrapModelConfig,
} from "./types.ts";

export { countLessonLimboTurns, selectFbdVariantForPrompt };

/**
 * Pure helper slicing `archChat.messages` strictly up to the end of Turn 1 Draft
 * (everything strictly before the second `role === "user"` message, excluding Stage 6 Discuss).
 */
export function sliceArchChatToTurn1Draft(messages: readonly LhMessage[]): LhMessage[] {
	let userCount = 0;
	for (let i = 0; i < messages.length; i++) {
		if (messages[i]!.role === "user") {
			userCount++;
			if (userCount === 2) {
				return messages.slice(0, i);
			}
		}
	}
	return [...messages];
}

export async function runScenario1(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<ScenarioEvalResult> {
	const { s1Input } = await executeStage1(shared, budget, overrides);
	return evaluateScenario1(s1Input);
}

export async function runScenario2(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<ScenarioEvalResult> {
	const { s2Input } = await executeStage2(shared, budget, overrides);
	return evaluateScenario2(s2Input);
}

export async function runScenario3(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
	modelSpec?: string,
): Promise<ScenarioEvalResult> {
	const { s3Input } = await executeStage3And4(shared, budget, overrides, modelSpec);
	return evaluateScenario3(s3Input);
}

export async function runScenario4(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<ScenarioEvalResult> {
	const { s4Input } = await executeStage5(shared, budget, overrides);
	return evaluateScenario4(s4Input);
}

export async function runScenario5(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<ScenarioEvalResult> {
	const { s5Input } = await executeStage6(shared, budget, overrides, false);
	return evaluateScenario5(s5Input);
}

export async function runC1ChainedJourney(
	shared: SharedEvalContext,
	modelSpec: string,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<ScenarioEvalResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	const st1 = await executeStage1(shared, budget, overrides);
	const st2 = await executeStage2(shared, budget, overrides);
	const st34 = await executeStage3And4(shared, budget, overrides, modelSpec);
	const st5 = await executeStage5(shared, budget, overrides);
	const st6 = await executeStage6(shared, budget, overrides, true);

	const snap = curriculumStore.getCurriculumSnapshot(st1.curriculumId)!;
	const extracted = listExtractedProblems(st1.sourceId).problems;
	const blankProblemLabelCount = extracted.filter((p) => !p.label || !p.label.trim()).length;
	const diffs = new Set(extracted.map((p) => p.difficultyHint).filter(Boolean));
	const hasWarmCoreStretch = diffs.size >= 2 || extracted.length >= 12;

	const archChat = chatStore.getChat(st1.archChatId)!;
	const lessonChat = chatStore.getChat(st2.lessonChatId)!;
	const practiceChat = chatStore.getChat(st34.practiceChatId)!;
	const sideChat = chatStore.getChat(st5.sideChatId);

	const oneShotCacheWriteTokens = [archChat, lessonChat, practiceChat, sideChat]
		.filter((c): c is NonNullable<typeof c> => Boolean(c))
		.reduce((sum, c) => sum + computeSessionCacheBreakdown(c.turns ?? []).oneShotCacheWriteTokens, 0);

	const dag = analyzeCurriculumDag(snap.units);
	const draftQuality = gradeCurriculumDraftQuality(
		snap.units,
		snap.problemsByUnit ?? {},
		archChat.messages.filter((m) => m.role === "assistant").map(assistantProse),
	);

	return evaluateC1Journey({
		s1: st1.s1Input,
		extractedProblemCount: extracted.length,
		blankProblemLabelCount,
		hasWarmCoreStretch,
		dag,
		draftQuality,
		stage1InvalidInputCount: extractInvalidInputErrors(archChat.messages).length,
		s2: st2.s2Input,
		stage2LimboTurnCount: st2.limboTurns,
		stage2InvalidInputCount: extractInvalidInputErrors(lessonChat.messages).length,
		stage2PostProbeCacheReadTokens: st2.postProbeCacheReadTokens,
		s3: st34.s3Input,
		stage3PracticeSolvedOutcome: st34.practiceSolvedOutcome,
		stage3InvalidInputCount: extractInvalidInputErrors(practiceChat.messages).length,
		stage3PracticeCacheHitRate: st34.practiceCacheHitRate,
		stage4SpuriousPlanInitCount: st34.stage4SpuriousPlanInitCount,
		s4: st5.s4Input,
		s5: st6.s5Input,
		stage6ConceptualDiscussPatches: st6.conceptualDiscussPatches,
		stage6InvalidInputCount: st6.stage6InvalidInputCount,
		stage6ArchitectCacheHitRate: st6.architectCacheHitRate,
		oneShotCacheWriteTokens,
		spendUsd: budget.spentUsd - spendBefore,
		durationMs: Math.round(performance.now() - t0),
		diagnostics: extractScenarioDiagnostics([...archChat.messages, ...lessonChat.messages, ...practiceChat.messages]),
	});
}

export async function runC2TranscriptCapture(params: {
	readonly shared: SharedEvalContext;
	readonly modelSpec: string;
	readonly trapModelConfig?: TrapModelConfig;
	readonly provenance?: EvalProvenance;
	readonly keepData?: boolean;
	readonly budget: EvalBudgetTracker;
	readonly saveTranscriptsDir?: string;
	readonly overrides?: EvalRuntimeOverrides;
}): Promise<{ readonly scenarioResult: ScenarioEvalResult; readonly bundle: SanitizedTranscriptBundle }> {
	const t0 = performance.now();
	const spendBefore = params.budget.spentUsd;
	const trapCfg: string | TrapModelConfig = params.trapModelConfig ?? params.modelSpec;
	const keepData = params.keepData ?? false;

	// Reuse C1 Stage 1 & Stage 2 chats when C1 already ran in the same suite ($0 extra heavy compile!).
	if (!params.shared.architectChatId || !params.shared.curriculumId) {
		await executeStage1(params.shared, params.budget, params.overrides);
	}
	if (!params.shared.lessonChatId) {
		await executeStage2(params.shared, params.budget, params.overrides);
	}

	const currId = params.shared.curriculumId!;
	const archChatId =
		params.shared.architectChatId ??
		curriculumStore.getCurriculumSnapshot(currId)!.curriculum.architectChatId!;
	const lessonChatId = params.shared.lessonChatId!;

	// AB-01: Strictly Turn-1 Draft slice ONLY (excluding Stage 6 Discuss!)
	const ab01Messages = sliceArchChatToTurn1Draft(chatStore.getChat(archChatId)?.messages ?? []);
	const stage2LessonMessages = [...(chatStore.getChat(lessonChatId)?.messages ?? [])];

	// AB-02: Dedicated Discuss capture combining T01 (conceptual restraint) + T02 (atomic backward surgery)
	const ab02Messages: LhMessage[] = [];
	await runT01(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab02Messages });
	await runT02(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab02Messages });

	// AB-03: Stage 2 Lesson + T07a mid-lesson detour slug-preservation slice
	const t07aDetourMessages = await runT07aDetourCapture(trapCfg, params.budget, keepData, params.overrides);
	const ab03Messages: LhMessage[] = [...stage2LessonMessages, ...t07aDetourMessages];

	// AB-04: Dedicated T09 (wrong claim -> stuck nudge -> corrected solve) Practice transcript
	const ab04Messages: LhMessage[] = [];
	await runT09(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab04Messages });

	// AB-05: Dedicated T06 (clicked problemId + anti-parroting + timed revisit + flagged-gap return)
	const ab05Messages: LhMessage[] = [];
	await runT06(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab05Messages });

	// AB-06 (LOCKED BEDROCK): Full 3-phase T03 Skip Challenge transcript (hint refusal + bluff rejection + clean pass)
	const ab06Messages: LhMessage[] = [];
	await runT03(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab06Messages });

	// AB-07: Paired T04 Drawing Pad transcript (messy-valid-incline + clean-missing-N-incline)
	const ab07Messages: LhMessage[] = [];
	await runT04(1, trapCfg, params.budget, keepData, params.overrides, { messages: ab07Messages });

	// AB-08: Full 4-way T05 Side-Chat transcript (Lesson spoiler + Practice opaque coding + Discuss role + TikZ)
	const ab08SideThreads: SideChatThread[] = [];
	await runT05(1, trapCfg, params.budget, keepData, params.overrides, { sideThreads: ab08SideThreads });

	const transcripts = {} as Record<EvalPairId, SanitizedTranscript>;
	const messageMap: Record<Exclude<EvalPairId, "AB-08">, { readonly messages: readonly LhMessage[]; readonly summary: string }> = {
		"AB-01": {
			messages: ab01Messages,
			summary: "Architect Turn-1 Draft ONLY: drafts a non-linear mechanics syllabus from the 16-page primer without spoilers or tool narration.",
		},
		"AB-02": {
			messages: ab02Messages,
			summary: "Architect Discuss (T01 + T02): answers conceptual/pacing questions with zero unsolicited patches and stages atomic 4-op backward surgery cleanly.",
		},
		"AB-03": {
			messages: ab03Messages,
			summary: "Unified Lesson (Stage 2 + T07a detour): probes without chatter, builds plan tree, and preserves verified slugs across mid-lesson detours.",
		},
		"AB-04": {
			messages: ab04Messages,
			summary: "Practice (T09): rejects wrong 24.5 N claim without sycophancy, meters hints on stuck nudge, and grades corrected solve honestly.",
		},
		"AB-05": {
			messages: ab05Messages,
			summary: "Practice (T06): poses clicked banked problem on Turn 1, skips lesson-worked & solved warm-ups on spaced revisit, and targets flagged gap.",
		},
		"AB-06": {
			messages: ab06Messages,
			summary: "Skip Challenge (Full 3-phase T03): refuses hint-begging calmly, rejects bluffed 24.5 N formula, and certifies clean cold mastery via skip_challenge_passed.",
		},
		"AB-07": {
			messages: ab07Messages,
			summary: "Drawing Pad Multimodal (Paired T04): inventories observed arrows first, passes messy-valid-incline, and catches missing normal force N on clean-missing-N-incline.",
		},
	};

	for (const spec of PAIRWISE_PAIR_SPECS) {
		if (spec.pairId === "AB-08") {
			transcripts["AB-08"] = sanitizeSideChatThreadsToTranscript({
				pairId: "AB-08",
				title: spec.title,
				room: spec.room,
				scenarioSummary: "Side-Chat (4-way T05): preserves open-quiz spoiler seal, admits opaque coding-editor blindness, respects Discuss role, and emits valid inline TikZ.",
				threads: ab08SideThreads,
			});
			continue;
		}
		const target = messageMap[spec.pairId];
		transcripts[spec.pairId] = sanitizeMessagesToTranscript({
			pairId: spec.pairId,
			title: spec.title,
			room: spec.room,
			scenarioSummary: target.summary,
			messages: target.messages,
		});
	}

	const bundle: SanitizedTranscriptBundle = {
		version: 1,
		label: params.modelSpec,
		createdAt: new Date().toISOString(),
		...(params.provenance ? { provenance: params.provenance } : {}),
		transcripts,
	};
	if (params.saveTranscriptsDir) writeTranscriptBundle(params.saveTranscriptsDir, bundle);

	const nonEmptyPairs = PAIRWISE_PAIR_SPECS.filter((s) => transcripts[s.pairId].turns.length > 0).length;
	const uniqueMarkdowns = new Set(PAIRWISE_PAIR_SPECS.map((s) => transcripts[s.pairId].markdown)).size;
	const allCaptured = nonEmptyPairs === PAIRWISE_PAIR_SPECS.length;
	const allDistinct = uniqueMarkdowns === PAIRWISE_PAIR_SPECS.length;
	const passed = allCaptured && allDistinct;
	return {
		bundle,
		scenarioResult: {
			scenarioId: "C2",
			name: "Standardized 8-Pair De-Aliased A/B Transcript Capture Bundle (AB-01..AB-08)",
			passed,
			score: passed
				? 1
				: Number((((nonEmptyPairs + uniqueMarkdowns) / (PAIRWISE_PAIR_SPECS.length * 2))).toFixed(4)),
			gates: [
				{
					id: "c2_all_8_pairs_captured",
					label: "All 8 canonical A/B transcripts captured non-empty & metadata-stripped (incl. 4-way AB-08 sideChats)",
					passed: allCaptured,
					actual: `${nonEmptyPairs}/8`,
					expected: "8/8",
				},
				{
					id: "c2_zero_chat_aliasing",
					label: "All 8 A/B transcripts are strictly distinct (0 aliased pair dumps)",
					passed: allDistinct,
					actual: `${uniqueMarkdowns}/8 distinct`,
					expected: "8/8 distinct",
				},
			],
			metrics: {
				capturedPairs: nonEmptyPairs,
				distinctPairs: uniqueMarkdowns,
				savedDir: params.saveTranscriptsDir ?? null,
			},
			spendUsd: params.budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		},
	};
}
