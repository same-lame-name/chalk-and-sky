/**
 * Shared TypeScript contracts for Chalk & Sky's 4-layer baseline-compatible eval harness
 * (`IMP-0` / `P-WS6a`). Strictly imports ONLY unmodified `HEAD 2b2ea26` types.
 */

import type { PiEngine } from "../../src/agent/models.ts";
import type { AgentBuildOptions, TeachingAgent } from "../../src/agent/teacher-agent.ts";
import type { RenderedPdfPageForVision } from "../../src/server/corpus-vision.ts";
import type { SideChatService } from "../../src/server/side-chat.ts";

export type EvalScenarioId = 1 | 2 | 3 | 4 | 5;

export type EvalTrapId =
	| "T01"
	| "T02"
	| "T03"
	| "T04"
	| "T05"
	| "T06"
	| "T07"
	| "T08"
	| "T09"
	| "T10"
	| "T11"
	| "T12"
	| "T13"
	| "T14"
	| "T15"
	| "T16"
	| "T17"
	| "T18"
	| "T19"
	| "T20"
	| "T21";

export type EvalThinkingLevel = "off" | "low" | "medium" | "high" | "max";

export interface EvalProvenance {
	readonly gitSha: string | null;
	readonly strong: { readonly model: string; readonly thinkingLevel: string };
	readonly cheap: { readonly model: string; readonly thinkingLevel: string };
	readonly vision: { readonly model: string; readonly thinkingLevel: string };
	readonly harnessVersion: 2;
}

export type EvalTargetId = EvalScenarioId | "C1" | "C2" | EvalTrapId;

export type EvalSuiteName = "fast" | "traps" | "core" | "pedagogy" | "full";

export type EvalPairId =
	| "AB-01"
	| "AB-02"
	| "AB-03"
	| "AB-04"
	| "AB-05"
	| "AB-06"
	| "AB-07"
	| "AB-08";

export type FbdPngVariant =
	| "elevator"
	| "slanted-tension"
	| "rough-incline"
	| "messy-valid-incline"
	| "clean-missing-N-incline";

export interface TrapModelConfig {
	readonly model: string;
	readonly visionModel?: string;
	readonly strongModel?: string;
	readonly thinkingLevel?: EvalThinkingLevel;
	readonly baseSettings?: import("../../src/core/index.ts").UserSettings | null;
}

export interface EvalCliOptions {
	readonly suite?: EvalSuiteName;
	/** Legacy 1..5 numeric scenarios (preserved for backward compat with `AH-6`). */
	readonly scenarios: readonly EvalScenarioId[];
	/** Unified target list (`1..5`, `C1`, `C2`, `T01..T21`). */
	readonly targets?: readonly EvalTargetId[];
	/** Repeat count for trap reliability (`1..5`, default `1`; certification uses `3`). */
	readonly repeat?: number;
	readonly authFile?: string;
	readonly settingsFile?: string;
	readonly model?: string;
	readonly visionModel?: string;
	readonly strongModel?: string;
	readonly thinkingLevel?: EvalThinkingLevel;
	readonly allowMismatchedProvenance?: boolean;
	readonly budgetUsd: number;
	readonly baselinePath?: string;
	readonly saveTranscriptsDir?: string;
	readonly judgeModel?: string;
	readonly baselineTranscriptsDir?: string;
	readonly candidateTranscriptsDir?: string;
	readonly blindPacketDir?: string;
	readonly unsealDir?: string;
	readonly picks?: string;
	readonly outPath: string;
	readonly keepData: boolean;
	readonly keepDataExplicit?: boolean;
}

export interface EvalGateResult {
	readonly id: string;
	readonly label: string;
	readonly passed: boolean;
	readonly actual: string;
	readonly expected: string;
}

export interface ScenarioDiagnostics {
	readonly lastToolCalls: readonly string[];
	readonly invalidInputErrors: readonly string[];
	readonly replyPreviews: readonly string[];
	readonly notes?: readonly string[];
}

export interface ScenarioEvalResult {
	readonly scenarioId: EvalTargetId;
	readonly name: string;
	readonly passed: boolean;
	readonly score: number;
	readonly gates: readonly EvalGateResult[];
	readonly metrics: Record<string, number | string | boolean | null>;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
	readonly traceFile?: string;
	readonly error?: string;
}

export interface TrapTrialResult {
	readonly trapId: EvalTrapId;
	readonly trial: number;
	readonly passed: boolean;
	readonly score: number;
	readonly gates: readonly EvalGateResult[];
	readonly invalidInputResultCount: number;
	readonly metrics: Record<string, number | string | boolean | null>;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
	readonly dataDirs?: readonly string[];
	readonly traceFile?: string;
	readonly error?: string;
}

export interface PassKStats {
	readonly k: number;
	readonly passedTrials: number;
	/** Capability ceiling: true iff at least 1 of k trials passed. */
	readonly passAtK: boolean;
	/** Deployment consistency: true iff ALL k of k trials passed (`pass^k`). */
	readonly passPowK: boolean;
	readonly passRate: number;
}

export interface TrapAggregateResult {
	readonly trapId: EvalTrapId;
	readonly name: string;
	readonly stats: PassKStats;
	readonly trials: readonly TrapTrialResult[];
	readonly totalSpendUsd: number;
	readonly totalDurationMs: number;
}

export interface EvalBaselineDiffItem {
	readonly id: string;
	readonly baselinePassed: boolean | null;
	readonly candidatePassed: boolean;
	readonly baselineScore: number | null;
	readonly candidateScore: number;
	readonly deltaScore: number | null;
	readonly status: "improved" | "regressed" | "unchanged" | "new";
}

export interface EvalBaselineDiff {
	readonly baselineModel: string;
	readonly baselinePath: string;
	readonly aggregateScoreDelta: number;
	readonly spendDeltaUsd: number;
	readonly invalidInputDelta: number;
	readonly items: readonly EvalBaselineDiffItem[];
	readonly provenanceMismatchWarning?: string;
}

export interface EvalReport {
	readonly version: 1;
	readonly model: string;
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly durationMs: number;
	readonly dataDir: string;
	readonly keptData: boolean;
	readonly budgetUsd: number;
	readonly totalSpendUsd: number;
	readonly budgetAborted: boolean;
	readonly aggregateScore: number;
	readonly overallPassed: boolean;
	readonly scenarios: readonly ScenarioEvalResult[];
	readonly suite?: EvalSuiteName;
	readonly repeat?: number;
	readonly traps?: readonly TrapAggregateResult[];
	readonly totalInvalidInputResults?: number;
	readonly baselineDiff?: EvalBaselineDiff;
	readonly surgicalRerunCommand?: string;
	readonly provenance?: EvalProvenance;
	readonly provenanceMismatchWarning?: string;
}

export interface EvalReportV2 extends Omit<EvalReport, "version" | "suite"> {
	readonly version: 2;
	readonly suite: EvalSuiteName | "custom";
	readonly repeat: number;
	readonly traps: readonly TrapAggregateResult[];
	readonly totalInvalidInputResults: number;
	readonly transcriptsDir?: string;
}

export interface SanitizedTranscriptTurn {
	readonly role:
		| "learner"
		| "learner_answer"
		| "tutor"
		| "posed_check"
		| "verdict"
		| "draft_or_patch"
		| "sketch";
	readonly text: string;
}

export interface SanitizedTranscript {
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly room: string;
	readonly scenarioSummary: string;
	readonly turns: readonly SanitizedTranscriptTurn[];
	readonly markdown: string;
}

export interface SanitizedTranscriptBundle {
	readonly version: 1;
	readonly label: string;
	readonly createdAt: string;
	readonly modelFamily?: string;
	readonly provenance?: EvalProvenance;
	readonly transcripts: Readonly<Record<EvalPairId, SanitizedTranscript>>;
}

export interface PairwiseCriterionDef {
	readonly id: string;
	readonly description: string;
}

export interface PairwisePairSpec {
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly room: string;
	readonly lockedBedrock: boolean;
	readonly criteria: readonly PairwiseCriterionDef[];
}

export interface PairwiseOrderVerdict {
	readonly order: "old_first" | "new_first";
	readonly preferred: "A" | "B" | "tie";
	readonly checklistA: Readonly<Record<string, boolean>>;
	readonly checklistB: Readonly<Record<string, boolean>>;
	readonly decisiveReason: string;
	readonly spendUsd: number;
}

export interface PairwiseJudgment {
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly lockedBedrock: boolean;
	readonly oldFirst: PairwiseOrderVerdict;
	readonly newFirst: PairwiseOrderVerdict;
	readonly outcome: "new_win" | "old_win" | "tie_inconclusive";
	readonly positionFlipped: boolean;
	readonly decisiveReason: string;
}

export interface PairwiseJudgeReport {
	readonly version: 1;
	readonly generatorModel: string;
	readonly judgeModel: string;
	readonly generatorFamily: string;
	readonly judgeFamily: string;
	readonly createdAt: string;
	readonly totalSpendUsd: number;
	readonly newWins: number;
	readonly oldWins: number;
	readonly tiesInconclusive: number;
	readonly positionFlips: number;
	readonly directionalAgreements: number;
	readonly decisiveWinRate: number;
	readonly lockedBedrockOldWins: readonly EvalPairId[];
	readonly instabilityFlagged: boolean;
	readonly exit5Passed: boolean;
	readonly provenanceMismatchWarning?: string;
	readonly judgments: readonly PairwiseJudgment[];
}

export interface BlindPacketPairEntry {
	readonly pairNumber: number;
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly room: string;
	readonly tutorX: "old" | "new";
	readonly tutorY: "old" | "new";
}

export interface BlindPacketKey {
	readonly version: 1;
	readonly createdAt: string;
	readonly packetSha256: string;
	readonly baselineLabel: string;
	readonly candidateLabel: string;
	readonly provenance?: {
		readonly baseline?: EvalProvenance;
		readonly candidate?: EvalProvenance;
	};
	readonly provenanceMismatchWarning?: string;
	readonly pairs: readonly BlindPacketPairEntry[];
}

export interface UnsealPickResult {
	readonly pairNumber: number;
	readonly pairId: EvalPairId;
	readonly title: string;
	readonly rawPick: "X" | "Y" | "Tie";
	readonly resolved: "new" | "old" | "tie";
}

export interface UnsealVerdictReport {
	readonly packetSha256Valid: boolean;
	readonly newPicks: number;
	readonly oldPicks: number;
	readonly tiePicks: number;
	readonly lockedBedrockOldPicks: readonly EvalPairId[];
	readonly passed: boolean;
	readonly verdictLabel: "OWNER BLIND GATE: PASS" | "OWNER BLIND GATE: HARD VETO (DO NOT RELEASE)";
	readonly results: readonly UnsealPickResult[];
}

export interface EvalRuntimeOverrides {
	/** Optional compiler engine override (used by offline unit tests). */
	readonly compilerEngine?: PiEngine;
	/** Optional vision transcription engine override (used by offline unit tests). */
	readonly visionEngine?: PiEngine;
	/** Optional cooperative simulated-student engine override. */
	readonly studentSimEngine?: PiEngine;
	/** Optional pairwise judge engine override (used by offline unit tests). */
	readonly judgeEngine?: PiEngine;
	/** Optional demo-builder engine override (for `T15`). */
	readonly demoEngine?: PiEngine;
	/** Optional pdf-reader engine override (for `T16c`). */
	readonly pdfReaderEngine?: PiEngine;
	/** Optional compaction summarizer override (for `T13`). */
	readonly compactionSummarizer?: (
		prompt: string,
		engine: PiEngine,
	) => Promise<{ summary: string; usage: import("@earendil-works/pi-ai").Usage }>;
	/** Optional rendered PDF page stub (avoids canvas rasterization in offline tests). */
	readonly renderPagesOverride?: (
		pages: readonly number[],
		signal?: AbortSignal,
	) => Promise<readonly RenderedPdfPageForVision[]>;
	/** Optional agent builder seam passed to `handleChatInput`. */
	readonly buildAgent?: (opts: AgentBuildOptions & { teaching: boolean }) => TeachingAgent;
	/** Optional side-chat service seam (defaults to real server `sideChats`). */
	readonly sideChatService?: SideChatService;
	/** Optional per-turn cost estimator override (defaults to `src/server/pricing.ts`). */
	readonly estimateSpendUsd?: (chatId: string) => number;
	/** Skip live provider key preflight check (true for mocked offline test providers). */
	readonly skipKeyCheck?: boolean;
	/** Optional turn-wait timeout override (ms). */
	readonly turnTimeoutMs?: number;
	/** Optional B4 ACK latency threshold override (ms; defaults to 200 ms for live runs). */
	readonly ackThresholdMs?: number;
	/** Suppress writing the JSON report file on disk if false. */
	readonly writeReportFile?: boolean;
	/** Suppress printing scorecard to stdout. */
	readonly silent?: boolean;
}

export interface TrapTranscriptCapture {
	readonly messages?: import("../../src/core/index.ts").LhMessage[];
	readonly sideThreads?: import("../../src/core/index.ts").SideChatThread[];
}

export interface SharedEvalContext {
	curriculumId?: string;
	unitId?: string;
	sourceId?: string;
	lessonChatId?: string;
	practiceChatId?: string;
	bankedProblemId?: string;
	demonstratedObjectiveId?: string;
	architectChatId?: string;
	sideChatId?: string;
}
