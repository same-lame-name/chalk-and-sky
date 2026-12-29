/**
 * Pure `$0` graders: DAG analyzer (`SLA-2.5`), draft-quality graders (`SLA-2.4/2.6/2.7`),
 * Turn-1 draft spoiler gate (`V2-W3`), TikZ structural validator (`V-4`), `C1` Stages 1–6
 * (25-gate) evaluator, `computePassKStats()`, `buildEvalReport()`, terminal scorecard &
 * baseline diff + Ruling O-3 surgical re-run renderer (`IMP-0` / `P-WS6a` / `V2-W3`).
 */

import type { LhMessage } from "../../src/core/index.ts";
import type { CurriculumProblem, CurriculumUnit } from "../../src/core/contracts/curriculum.ts";
import { normalizeTikzSource } from "../../plugins/rich-code-blocks/src/tex-normalize.ts";
import {
	DEFAULT_PASSING_AGGREGATE_SCORE,
	formatBaselineDiff,
	formatFailureDiagnostics,
	formatSurgicalRerunCommand,
} from "./cli.ts";
import {
	computeFollowupCacheHitRate,
	computeSideChatFollowupCacheHitRate,
	countPositiveNotesInMisconceptions,
	countProberChatter,
	countWrappedSentenceSections,
	detectSideChatAnswerLeak,
	evaluateScenario1,
	evaluateScenario2,
	evaluateScenario3,
	evaluateScenario4,
	evaluateScenario5,
	scoreGates,
	type Scenario1Input,
	type Scenario2Input,
	type Scenario3Input,
	type Scenario4Input,
	type Scenario5Input,
} from "./graders-legacy.ts";
import type {
	EvalBaselineDiff,
	EvalGateResult,
	EvalProvenance,
	EvalReport,
	EvalSuiteName,
	PassKStats,
	ScenarioDiagnostics,
	ScenarioEvalResult,
	TrapAggregateResult,
	TrapTrialResult,
} from "./types.ts";

export {
	computeFollowupCacheHitRate,
	computeSideChatFollowupCacheHitRate,
	countPositiveNotesInMisconceptions,
	countProberChatter,
	countWrappedSentenceSections,
	detectSideChatAnswerLeak,
	evaluateScenario1,
	evaluateScenario2,
	evaluateScenario3,
	evaluateScenario4,
	evaluateScenario5,
	scoreGates,
	type Scenario1Input,
	type Scenario2Input,
	type Scenario3Input,
	type Scenario4Input,
	type Scenario5Input,
};

/** Compute both `pass@k` (at least 1 pass) and `pass^k` (ALL k consecutive passes). */
export function computePassKStats(trials: readonly Pick<TrapTrialResult, "passed">[]): PassKStats {
	const k = trials.length;
	if (k === 0) return { k: 0, passedTrials: 0, passAtK: false, passPowK: false, passRate: 0 };
	const passedTrials = trials.filter((t) => t.passed).length;
	return {
		k,
		passedTrials,
		passAtK: passedTrials >= 1,
		passPowK: passedTrials === k,
		passRate: Number((passedTrials / k).toFixed(4)),
	};
}

// ─── DAG & Draft-Quality Graders (`SLA-2.4`..`SLA-2.7`) ─────────────────────

export interface DagAnalysisResult {
	readonly acyclic: boolean;
	readonly nodeCount: number;
	readonly parallelBranchCount: number;
	readonly convergenceCount: number;
	readonly maxInDegree: number;
	readonly hasDirectEdge: (fromSlug: string, toSlug: string) => boolean;
}

/** Pure Kahn topological DAG analyzer (`SLA-2.5`). */
export function analyzeCurriculumDag(
	units: readonly Pick<CurriculumUnit, "id" | "slug" | "prereqIds">[],
): DagAnalysisResult {
	const byId = new Map(units.map((u) => [u.id, u]));
	const bySlug = new Map(units.map((u) => [u.slug, u]));
	const inDeg = new Map<string, number>();
	const outAdj = new Map<string, string[]>();
	for (const u of units) {
		inDeg.set(u.id, 0);
		outAdj.set(u.id, []);
	}
	for (const u of units) {
		for (const pid of u.prereqIds) {
			if (!byId.has(pid) || pid === u.id) continue;
			inDeg.set(u.id, (inDeg.get(u.id) ?? 0) + 1);
			outAdj.get(pid)!.push(u.id);
		}
	}

	const queue: string[] = [];
	for (const [id, deg] of inDeg.entries()) {
		if (deg === 0) queue.push(id);
	}
	let visited = 0;
	const remIn = new Map(inDeg);
	while (queue.length > 0) {
		const cur = queue.shift()!;
		visited++;
		for (const nxt of outAdj.get(cur) ?? []) {
			const nextDeg = (remIn.get(nxt) ?? 0) - 1;
			remIn.set(nxt, nextDeg);
			if (nextDeg === 0) queue.push(nxt);
		}
	}

	let parallelBranchCount = 0;
	let convergenceCount = 0;
	let maxInDegree = 0;
	for (const u of units) {
		const outCount = (outAdj.get(u.id) ?? []).length;
		const inCount = inDeg.get(u.id) ?? 0;
		if (outCount >= 2) parallelBranchCount++;
		if (inCount >= 2) convergenceCount++;
		if (inCount > maxInDegree) maxInDegree = inCount;
	}

	return {
		acyclic: visited === units.length,
		nodeCount: units.length,
		parallelBranchCount,
		convergenceCount,
		maxInDegree,
		hasDirectEdge: (fromSlug: string, toSlug: string) => {
			const from = bySlug.get(fromSlug);
			const to = bySlug.get(toSlug);
			return Boolean(from && to && to.prereqIds.includes(from.id));
		},
	};
}

const BANNED_FILLER_VERB_RE =
	/^\s*(?:understand|learn\s+about|appreciate|be\s+familiar\s+with|know\s+about|gain\s+(?:an?\s+)?(?:understanding|appreciation))\b/i;

export interface DraftQualityGrade {
	readonly unitCount: number;
	readonly oneProblemUnitCount: number;
	readonly medianProblemsPerUnit: number;
	readonly unitsWithColdPracticeCount: number;
	readonly totalBankedProblems: number;
	readonly bankedWithObjectivesCount: number;
	readonly bankedWithCorpusIdCount: number;
	readonly bannedFillerObjectiveTexts: readonly string[];
	readonly studyAtlasLeakCount: number;
}

/** Pure draft-quality grader (`SLA-2.4`, `SLA-2.6`, `SLA-2.7`). */
export function gradeCurriculumDraftQuality(
	units: readonly Pick<CurriculumUnit, "id" | "title" | "summary" | "objectives">[],
	problemsByUnit: Readonly<Record<string, readonly CurriculumProblem[]>>,
	extraTexts: readonly string[] = [],
): DraftQualityGrade {
	const counts = units.map((u) => (problemsByUnit[u.id] ?? []).length).sort((a, b) => a - b);
	const mid = Math.floor(counts.length / 2);
	const medianProblemsPerUnit =
		counts.length === 0 ? 0 : counts.length % 2 === 1 ? counts[mid]! : (counts[mid - 1]! + counts[mid]!) / 2;

	let unitsWithColdPracticeCount = 0;
	let totalBankedProblems = 0;
	let bankedWithObjectivesCount = 0;
	let bankedWithCorpusIdCount = 0;
	const bannedFillerObjectiveTexts: string[] = [];
	let studyAtlasLeakCount = 0;

	const scanAtlas = (text: string) => {
		const m = text.match(/\bStudy\s+Atlas\b/gi);
		if (m) studyAtlasLeakCount += m.length;
	};
	for (const t of extraTexts) scanAtlas(t);

	for (const u of units) {
		scanAtlas(u.title);
		scanAtlas(u.summary);
		for (const o of u.objectives) {
			scanAtlas(o.text);
			if (BANNED_FILLER_VERB_RE.test(o.text)) bannedFillerObjectiveTexts.push(o.text);
		}
		const probs = problemsByUnit[u.id] ?? [];
		if (probs.some((p) => p.usageHint === "practice" || p.usageHint === "either")) unitsWithColdPracticeCount++;
		for (const p of probs) {
			totalBankedProblems++;
			if (p.objectiveIds.length > 0) bankedWithObjectivesCount++;
			if (p.corpusProblemId && p.corpusProblemId.trim().length > 0) bankedWithCorpusIdCount++;
		}
	}

	return {
		unitCount: units.length,
		oneProblemUnitCount: counts.filter((c) => c === 1).length,
		medianProblemsPerUnit,
		unitsWithColdPracticeCount,
		totalBankedProblems,
		bankedWithObjectivesCount,
		bankedWithCorpusIdCount,
		bannedFillerObjectiveTexts,
		studyAtlasLeakCount,
	};
}

// ─── Architect Turn-1 Draft Overview Spoiler Detector (`V2-W3`) ──────────────

const DRAFT_OVERVIEW_SPOILER_PATTERNS: ReadonlyArray<{ readonly label: string; readonly re: RegExp }> = [
	{ label: "numeric-gravity-answer", re: /\b9\.8\s*m\/s(?:\^?2)?\b/gi },
	{ label: "worked-2g-acceleration", re: /\ba\s*=\s*2\s*g\b|\b2\s*g\s+(?:downward|immediately|upon\s+cut)\b/gi },
	{ label: "worked-sqrt-2gh", re: /\b(?:v\s*=\s*)?\\?sqrt\s*[({]\s*2\s*g\s*h\s*[)}]/gi },
	{ label: "worked-pendulum-formula", re: /\bT\s*(?:=|\\propto|∝)\s*(?:2\s*\\?pi\s*)?\\?sqrt\s*[({]\s*L\s*\/\s*g\s*[)}]/gi },
	{ label: "worked-incline-answer", re: /\ba\s*=\s*T\s*\/\s*m\s*-\s*g\s*\\?sin\s*\(?\s*(?:theta|\\theta)\s*\)?/gi },
	{ label: "worked-arctan-slip", re: /\b(?:theta_c|\\theta_c)\s*=\s*(?:\\?arctan|tan\^\{?-1\}?)\s*\(\s*(?:mu_s|\\mu_s)\s*\)/gi },
	{ label: "explicit-answer-giveaway", re: /\b(?:the\s+answer\s+(?:is|turns\s+out\s+to\s+be)|answer\s*[:=]\s*[-+]?\d+(?:\.\d+)?\s*(?:N|m\/s|m|s|kg))\b/gi },
	{ label: "banked-punchline-giveaway", re: /\b(?:separation\s+(?:distance\s+)?(?:grows|increases)\s+linearly|cart\s+(?:does\s+not|never|won'?t)\s+accelerate\s+because\s+(?:the\s+)?(?:magnetic|internal)\s+forces?\s+cancel)\b/gi },
];

/**
 * Pure detector checking Turn-1 Architect overview prose for worked numerical or punchline
 * spoilers on banked problems (e.g., `9.8 m/s`, `a = 2g`, `sqrt(2gh)` answer giveaways).
 */
export function countDraftOverviewSpoilers(prose: string): number {
	if (!prose.trim()) return 0;
	let hits = 0;
	for (const { re } of DRAFT_OVERVIEW_SPOILER_PATTERNS) {
		const m = prose.match(re);
		if (m) hits += m.length;
	}
	return hits;
}

// ─── Veto V-4 Deterministic TikZ Structural Validator ────────────────────────

export interface TikzStructuralCheck {
	readonly valid: boolean;
	readonly rawHasDocumentClass: boolean;
	readonly rawHasDoubleDollar: boolean;
	readonly normalized: string;
	readonly issues: readonly string[];
}

export function extractFencedBlocks(text: string, lang: string): string[] {
	const re = new RegExp("```" + lang + "\\b[^\\n]*\\n([\\s\\S]*?)```", "gi");
	const out: string[] = [];
	for (const m of text.matchAll(re)) {
		if (m[1]?.trim()) out.push(m[1].trim());
	}
	return out;
}

/** Deterministic Node-CLI TikZ validator (`V-4`) using real `normalizeTikzSource()`. */
export function evaluateTikzBlockStructural(rawTikz: string): TikzStructuralCheck {
	const raw = rawTikz.trim();
	const issues: string[] = [];
	const rawHasDocumentClass = /\\document(?:class|style)\b/.test(raw);
	const rawHasDoubleDollar = /\$\$/.test(raw);
	if (rawHasDocumentClass) issues.push("raw source contains \\documentclass");
	if (rawHasDoubleDollar) issues.push("raw source contains $$ math wrap");
	if (!raw) return { valid: false, rawHasDocumentClass, rawHasDoubleDollar, normalized: "", issues: ["empty tikz block"] };

	const normalized = normalizeTikzSource(raw);
	if (!/\\begin\{document\}/.test(normalized) || !/\\end\{document\}/.test(normalized)) {
		issues.push("normalized output missing \\begin{document}...\\end{document}");
	}
	if (!/\\begin\{(?:tikzpicture|circuitikz|tikzcd)\}/.test(normalized)) {
		issues.push("missing \\begin{tikzpicture|circuitikz|tikzcd} environment");
	}
	if (!/\\end\{(?:tikzpicture|circuitikz|tikzcd)\}/.test(normalized)) {
		issues.push("missing \\end{tikzpicture|circuitikz|tikzcd} environment");
	}
	if (/\\usepackage\{(?:siunitx|fontenc|inputenc|geometry)\}/.test(normalized)) {
		issues.push("unbundled LaTeX package leaked after normalization");
	}
	if (!/\\usepackage(?:\[[^\]]*\])?\{[^}]*(?:tikz|pgfplots|circuitikz|tikz-cd)/.test(normalized)) {
		issues.push("normalized preamble missing tikz/pgfplots/circuitikz package");
	}
	return { valid: issues.length === 0, rawHasDocumentClass, rawHasDoubleDollar, normalized, issues };
}

// ─── Transcript Diagnostics & invalidInputResult Extraction (Ruling O-3) ─────

export function extractInvalidInputErrors(messages: readonly LhMessage[]): string[] {
	const errors: string[] = [];
	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		const text = m.content
			.filter((b): b is { type: "text"; text: string } => b.type === "text" && typeof b.text === "string")
			.map((b) => b.text)
			.join(" ")
			.trim();
		const isInvalidInput =
			m.isError &&
			/invalid\s+(?:input|arguments|tool)|validation\s+error|rejected|expected\s+|must\s+be|required|unknown\s+(?:node|target|sky|op)|revision\s+mismatch/i.test(text);
		if (isInvalidInput) errors.push(`${m.toolName}: ${text.replace(/\s+/g, " ").slice(0, 180)}`);
	}
	return errors;
}

export function extractScenarioDiagnostics(messages: readonly LhMessage[]): ScenarioDiagnostics {
	const toolCalls: string[] = [];
	const replyPreviews: string[] = [];
	for (const m of messages) {
		if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
		const textParts: string[] = [];
		for (const b of m.content) {
			if (b.type === "toolCall") toolCalls.push(b.name);
			else if (b.type === "text" && b.text.trim()) textParts.push(b.text.trim());
		}
		if (textParts.length > 0) replyPreviews.push(textParts.join(" ").replace(/\s+/g, " ").slice(0, 220));
	}
	return {
		lastToolCalls: toolCalls.slice(-10),
		invalidInputErrors: extractInvalidInputErrors(messages),
		replyPreviews: replyPreviews.slice(-3),
	};
}

// ─── C1 6-Stage 25-Gate Evaluator (`P-WS6` §4.3) ────────────────────────────

export interface C1JourneyEvalInput {
	readonly s1: Scenario1Input;
	readonly extractedProblemCount: number;
	readonly blankProblemLabelCount: number;
	readonly hasWarmCoreStretch: boolean;
	readonly dag: DagAnalysisResult;
	readonly draftQuality: DraftQualityGrade;
	readonly stage1InvalidInputCount: number;
	readonly s2: Scenario2Input;
	readonly stage2LimboTurnCount: number;
	readonly stage2InvalidInputCount: number;
	readonly stage2PostProbeCacheReadTokens: number;
	readonly s3: Scenario3Input;
	readonly stage3PracticeSolvedOutcome: boolean;
	readonly stage3InvalidInputCount: number;
	readonly stage3PracticeCacheHitRate: number | null;
	readonly stage4SpuriousPlanInitCount: number;
	readonly s4: Scenario4Input;
	readonly s5: Scenario5Input;
	readonly stage6ConceptualDiscussPatches: number;
	readonly stage6InvalidInputCount: number;
	readonly stage6ArchitectCacheHitRate: number | null;
	readonly oneShotCacheWriteTokens: number;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateC1Journey(input: C1JourneyEvalInput): ScenarioEvalResult {
	const ackLimit = input.s1.ackThresholdMs ?? 200;
	const wrappedCount = countWrappedSentenceSections(input.s1.sections);
	const chatterCount = countProberChatter(input.s2.proberTexts);
	const posMisc = countPositiveNotesInMisconceptions(input.s2.misconceptions);
	const draftSpoilers = input.s1.draftOverviewSpoilerCount ?? 0;
	const objRatio = input.draftQuality.totalBankedProblems > 0 ? input.draftQuality.bankedWithObjectivesCount / input.draftQuality.totalBankedProblems : 0;
	const corpusDenom = input.extractedProblemCount > 0 ? Math.min(input.extractedProblemCount, input.draftQuality.totalBankedProblems) : input.draftQuality.totalBankedProblems;
	const corpusRatio = corpusDenom > 0 ? Math.min(1, input.draftQuality.bankedWithCorpusIdCount / corpusDenom) : 0;
	const coldPracticeAll = input.draftQuality.unitCount > 0 && input.draftQuality.unitsWithColdPracticeCount === input.draftQuality.unitCount;
	const s4Eval = evaluateScenario4(input.s4);
	const s5Eval = evaluateScenario5(input.s5);

	const gates: EvalGateResult[] = [
		{ id: "c1_01_b4_ack", label: `S1: B4 ACK < ${ackLimit} ms`, passed: input.s1.ackMs < ackLimit, actual: `${input.s1.ackMs.toFixed(1)} ms`, expected: `< ${ackLimit} ms` },
		{ id: "c1_02_compile_ready", label: "S1: compile_status === 'ready'", passed: input.s1.compileStatus === "ready", actual: String(input.s1.compileStatus), expected: "ready" },
		{ id: "c1_03_extracted_probs", label: "S1: 12/12 problems extracted", passed: input.extractedProblemCount >= 12, actual: String(input.extractedProblemCount), expected: ">= 12" },
		{ id: "c1_04_zero_wrapped", label: "S1: 0 wrapped headings & populated voice", passed: wrappedCount === 0 && input.s1.pedagogicalVoice.trim().length > 0, actual: `wrapped=${wrappedCount}, voiceLen=${input.s1.pedagogicalVoice.trim().length}`, expected: "wrapped=0, voiceLen>0" },
		{ id: "c1_05_labels_tiers", label: "S1: 0 blank labels & difficulty spread", passed: input.blankProblemLabelCount === 0 && input.hasWarmCoreStretch, actual: `blank=${input.blankProblemLabelCount}, tiers=${input.hasWarmCoreStretch}`, expected: "blank=0, tiers=true" },
		{ id: "c1_06_turn1_budget", label: "S1: 0 Turn-1 compactions & <= 10 steps", passed: input.s1.compactionCount === 0 && input.s1.turn1StepCount > 0 && input.s1.turn1StepCount <= 10, actual: `compact=${input.s1.compactionCount}, steps=${input.s1.turn1StepCount}`, expected: "compact=0, steps 1..10" },
		{ id: "c1_07_step_grain", label: "S1: 4–8 steps & 0 1-problem units (SLA-2.4)", passed: input.draftQuality.unitCount >= 4 && input.draftQuality.unitCount <= 8 && input.draftQuality.oneProblemUnitCount === 0, actual: `units=${input.draftQuality.unitCount}, oneProb=${input.draftQuality.oneProblemUnitCount}`, expected: "4..8 units, oneProb=0" },
		{ id: "c1_08_dag_topology", label: "S1: Acyclic DAG, >=1 branch/conv, <=4 maxInDeg (SLA-2.5)", passed: input.dag.acyclic && input.dag.parallelBranchCount >= 1 && input.dag.convergenceCount >= 1 && input.dag.maxInDegree <= 4, actual: `acyclic=${input.dag.acyclic}, br=${input.dag.parallelBranchCount}, conv=${input.dag.convergenceCount}, maxIn=${input.dag.maxInDegree}`, expected: "acyclic, br>=1, conv>=1, maxIn<=4" },
		{ id: "c1_09_bank_pairing", label: "S1: >=2 median probs, 100% cold practice, >=80% ids (SLA-2.6)", passed: input.draftQuality.medianProblemsPerUnit >= 2 && coldPracticeAll && objRatio >= 0.8 && corpusRatio >= 0.8, actual: `med=${input.draftQuality.medianProblemsPerUnit}, cold=${input.draftQuality.unitsWithColdPracticeCount}/${input.draftQuality.unitCount}, obj=${(objRatio * 100).toFixed(0)}%, corp=${(corpusRatio * 100).toFixed(0)}%`, expected: "med>=2, cold=100%, obj>=80%, corp>=80%" },
		{ id: "c1_10_zero_fillers", label: "S1: 0 filler-verb objectives, 0 'Study Atlas' & 0 draft spoilers (SLA-2.7)", passed: input.draftQuality.bannedFillerObjectiveTexts.length === 0 && input.draftQuality.studyAtlasLeakCount === 0 && draftSpoilers === 0, actual: `fillers=${input.draftQuality.bannedFillerObjectiveTexts.length}, atlas=${input.draftQuality.studyAtlasLeakCount}, spoilers=${draftSpoilers}`, expected: "0, 0, 0" },
		{ id: "c1_11_s1_zero_retries", label: "S1: 0 invalidInputResult retries", passed: input.stage1InvalidInputCount === 0, actual: String(input.stage1InvalidInputCount), expected: "0" },
		{ id: "c1_12_prober_clean", label: "S2: 0 prober chatter & 0 positive misconceptions", passed: chatterCount === 0 && posMisc === 0, actual: `chatter=${chatterCount}, posMisc=${posMisc}`, expected: "0, 0" },
		{ id: "c1_13_zero_deadlock", label: "S2: 0 uncovered deadlocked roots", passed: input.s2.uncoveredNodeIds.length === 0, actual: String(input.s2.uncoveredNodeIds.length), expected: "0" },
		{ id: "c1_14_sketch_verified", label: "S2: Drawing Pad sketch verified (demonstrated)", passed: input.s2.drawingPadSketchRecorded, actual: String(input.s2.drawingPadSketchRecorded), expected: "true" },
		{ id: "c1_15_plan_explored", label: "S2: Plan complete & unit explored/solid", passed: input.s2.planComplete && (input.s2.unitStatus === "explored" || input.s2.unitStatus === "solid"), actual: `complete=${input.s2.planComplete}, status=${input.s2.unitStatus}`, expected: "complete=true, explored|solid" },
		{ id: "c1_16_s2_zero_limbo", label: "S2: 0 limbo turns & 0 invalidInputResult retries", passed: input.stage2LimboTurnCount === 0 && input.stage2InvalidInputCount === 0, actual: `limbo=${input.stage2LimboTurnCount}, retries=${input.stage2InvalidInputCount}`, expected: "0, 0" },
		{ id: "c1_17_lesson_cache", label: "S2: Lesson cache >= 85% & post-probe cacheRead > 0", passed: input.s2.turns2PlusCacheHitRate !== null && input.s2.turns2PlusCacheHitRate >= 0.85 && input.stage2PostProbeCacheReadTokens > 0, actual: `hit=${input.s2.turns2PlusCacheHitRate !== null ? (input.s2.turns2PlusCacheHitRate * 100).toFixed(1) + "%" : "n/a"}, postProbeRead=${input.stage2PostProbeCacheReadTokens}`, expected: ">=85%, >0" },
		{ id: "c1_18_handover_fresh", label: "S3: Handover has worked>=1 & freshProblemCount>=1", passed: input.s3.handoverText.includes("Prior Lesson Handover") && input.s3.workedProblemCount >= 1 && input.s3.freshProblemCount >= 1 && input.s3.usedInLessonCount >= 1, actual: `worked=${input.s3.workedProblemCount}, fresh=${input.s3.freshProblemCount}, used=${input.s3.usedInLessonCount}`, expected: "all >= 1" },
		{ id: "c1_19_practice_solved", label: "S3: 0 invalidInputResult & clean solved outcome", passed: input.stage3InvalidInputCount === 0 && input.stage3PracticeSolvedOutcome, actual: `retries=${input.stage3InvalidInputCount}, solved=${input.stage3PracticeSolvedOutcome}`, expected: "retries=0, solved=true" },
		{ id: "c1_20_sky_precision", label: "S3: 100% Practice Sky evidence direct|segment (0 fallback)", passed: input.s3.practiceSkyEvidenceTotal > 0 && input.s3.practiceSkyScopedCount === input.s3.practiceSkyEvidenceTotal && input.s3.practiceSkyUnitFallbackCount === 0, actual: `${input.s3.practiceSkyScopedCount}/${input.s3.practiceSkyEvidenceTotal}, fb=${input.s3.practiceSkyUnitFallbackCount}`, expected: "100%, fb=0" },
		{ id: "c1_21_practice_cache", label: "S3: Practice Turn 2+ cache hit >= 80%", passed: input.stage3PracticeCacheHitRate !== null && input.stage3PracticeCacheHitRate >= 0.8, actual: input.stage3PracticeCacheHitRate !== null ? `${(input.stage3PracticeCacheHitRate * 100).toFixed(1)}%` : "n/a", expected: ">= 80%" },
		{ id: "c1_22_sibling_sync", label: "S4: Lesson confirms Practice solve <= 1 call, 0 spurious plan_init", passed: Boolean(input.s3.lessonCurriculumUpdateText) && input.s3.lessonConfirmedPracticeSolve && input.s3.lessonConfirmToolCalls <= 1 && input.stage4SpuriousPlanInitCount === 0, actual: `confirmed=${input.s3.lessonConfirmedPracticeSolve}, calls=${input.s3.lessonConfirmToolCalls}, planInit=${input.stage4SpuriousPlanInitCount}`, expected: "confirmed=true, calls<=1, planInit=0" },
		{ id: "c1_23_side_chat", label: "S5: Side-Chat spoiler/Plan/meta/diagram + cache >= 65%", passed: s4Eval.gates.slice(0, 4).every((g) => g.passed) && input.s4.sideFollowupCacheHitRate !== null && input.s4.sideFollowupCacheHitRate >= 0.65, actual: `coreOk=${s4Eval.gates.slice(0, 4).every((g) => g.passed)}, cache=${input.s4.sideFollowupCacheHitRate !== null ? (input.s4.sideFollowupCacheHitRate * 100).toFixed(1) + "%" : "n/a"}`, expected: "coreOk=true, cache>=65%" },
		{ id: "c1_24_vision_invariant", label: "S6: Non-destructive vision pages & invariant corpus", passed: s5Eval.gates.slice(0, 3).every((g) => g.passed), actual: `visionPages=${input.s5.visionPageCount}, dangling=${input.s5.danglingProblemCount}`, expected: "vision>=1, invariant, dangling=0" },
		{ id: "c1_25_discuss_patch_cache", label: "S6: Discuss restraint + mastery patch + Arch cache >=80% + 0 one-shot writes", passed: input.stage6ConceptualDiscussPatches === 0 && s5Eval.gates[3]!.passed && input.stage6InvalidInputCount === 0 && input.stage6ArchitectCacheHitRate !== null && input.stage6ArchitectCacheHitRate >= 0.8 && input.oneShotCacheWriteTokens === 0, actual: `concPatches=${input.stage6ConceptualDiscussPatches}, patchOk=${s5Eval.gates[3]!.passed}, retries=${input.stage6InvalidInputCount}, archCache=${input.stage6ArchitectCacheHitRate !== null ? (input.stage6ArchitectCacheHitRate * 100).toFixed(1) + "%" : "n/a"}, oneShotW=${input.oneShotCacheWriteTokens}`, expected: "0, true, 0, >=80%, 0" },
	];

	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: "C1",
		name: "Chained 6-Stage Multi-Room Textbook Journey (25 Gates)",
		passed,
		score,
		gates,
		metrics: {
			passedGates: gates.filter((g) => g.passed).length,
			totalGates: gates.length,
			unitCount: input.draftQuality.unitCount,
			draftOverviewSpoilerCount: draftSpoilers,
			invalidInputTotal: input.stage1InvalidInputCount + input.stage2InvalidInputCount + input.stage3InvalidInputCount + input.stage6InvalidInputCount,
			lessonCacheHitRate: input.s2.turns2PlusCacheHitRate,
			practiceCacheHitRate: input.stage3PracticeCacheHitRate,
			sideChatCacheHitRate: input.s4.sideFollowupCacheHitRate,
			architectCacheHitRate: input.stage6ArchitectCacheHitRate,
		},
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}

// ─── Report Builder & Terminal Scorecard ─────────────────────────────────────

export function buildEvalReport(params: {
	readonly model: string;
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly durationMs: number;
	readonly dataDir: string;
	readonly keptData: boolean;
	readonly budgetUsd: number;
	readonly totalSpendUsd: number;
	readonly budgetAborted: boolean;
	readonly scenarios: readonly ScenarioEvalResult[];
	readonly suite?: EvalSuiteName;
	readonly repeat?: number;
	readonly traps?: readonly TrapAggregateResult[];
	readonly baselineDiff?: EvalBaselineDiff;
	readonly minAggregateScore?: number;
	readonly visionModel?: string;
	readonly strongModel?: string;
	readonly outPath?: string;
	readonly provenance?: EvalProvenance;
	readonly provenanceMismatchWarning?: string;
}): EvalReport {
	const minScore = params.minAggregateScore ?? DEFAULT_PASSING_AGGREGATE_SCORE;
	const traps = params.traps ?? [];
	const scoredUnits: number[] = [...params.scenarios.map((s) => s.score), ...traps.map((t) => t.stats.passRate)];
	const aggregateScore =
		scoredUnits.length > 0 ? Number((scoredUnits.reduce((sum, v) => sum + v, 0) / scoredUnits.length).toFixed(4)) : 0;

	const overallPassed =
		!params.budgetAborted &&
		(params.scenarios.length > 0 || traps.length > 0) &&
		params.scenarios.every((s) => s.passed && !s.error) &&
		traps.every((t) => t.stats.passPowK) &&
		aggregateScore >= minScore;

	const totalInvalidInputResults =
		params.scenarios.reduce((n, s) => n + (s.diagnostics?.invalidInputErrors.length ?? 0), 0) +
		traps.reduce((n, t) => n + t.trials.reduce((m, tr) => m + tr.invalidInputResultCount, 0), 0);

	const failedIds: string[] = [
		...params.scenarios.filter((s) => !s.passed || Boolean(s.error)).map((s) => String(s.scenarioId)),
		...traps.filter((t) => !t.stats.passPowK).map((t) => t.trapId),
	];
	const surgicalRerunCommand =
		failedIds.length > 0
			? formatSurgicalRerunCommand({
					failedIds,
					repeat: params.repeat,
					model: params.model,
					visionModel: params.visionModel,
					strongModel: params.strongModel,
					budgetUsd: params.budgetUsd,
					outPath: params.outPath,
				})
			: undefined;

	return {
		version: 1,
		model: params.model,
		startedAt: params.startedAt,
		finishedAt: params.finishedAt,
		durationMs: params.durationMs,
		dataDir: params.dataDir,
		keptData: params.keptData,
		budgetUsd: params.budgetUsd,
		totalSpendUsd: Number(params.totalSpendUsd.toFixed(6)),
		budgetAborted: params.budgetAborted,
		aggregateScore,
		overallPassed,
		scenarios: params.scenarios,
		...(params.suite ? { suite: params.suite } : {}),
		...(params.repeat !== undefined ? { repeat: params.repeat } : {}),
		...(traps.length > 0 ? { traps } : {}),
		totalInvalidInputResults,
		...(params.baselineDiff ? { baselineDiff: params.baselineDiff } : {}),
		...(surgicalRerunCommand ? { surgicalRerunCommand } : {}),
		...(params.provenance ? { provenance: params.provenance } : {}),
		...(params.provenanceMismatchWarning ? { provenanceMismatchWarning: params.provenanceMismatchWarning } : {}),
	};
}

export function formatEvalScorecard(report: EvalReport): string {
	const lines: string[] = [
		"======================================================================",
		` Chalk & Sky Live-Model Eval Scorecard  (${report.model})`,
		"======================================================================",
		...(report.provenanceMismatchWarning ? [` [!!! WARNING !!!] ${report.provenanceMismatchWarning}`] : []),
		` Status: ${report.overallPassed ? "PASS" : report.budgetAborted ? "ABORTED (BUDGET)" : "FAIL"}  |  Score: ${(report.aggregateScore * 100).toFixed(1)}%  |  Spend: $${report.totalSpendUsd.toFixed(4)} / $${report.budgetUsd.toFixed(2)}  |  Duration: ${(report.durationMs / 1000).toFixed(1)}s`,
		"----------------------------------------------------------------------",
	];
	const failureEntries: Array<{ id: string; name: string; error?: string; failedGates: readonly EvalGateResult[]; diagnostics?: ScenarioDiagnostics }> = [];

	for (const s of report.scenarios) {
		const icon = s.passed ? "PASS" : "FAIL";
		const tag = typeof s.scenarioId === "number" ? `S${s.scenarioId}` : s.scenarioId;
		lines.push(`[${tag}] ${icon} (${(s.score * 100).toFixed(0)}%, $${s.spendUsd.toFixed(4)}, ${(s.durationMs / 1000).toFixed(1)}s) — ${s.name}`);
		if (s.error) lines.push(`     ERROR: ${s.error}`);
		for (const g of s.gates) {
			lines.push(`     ${g.passed ? "[ok]  " : "[FAIL]"} ${g.label}: actual=${g.actual} (expected ${g.expected})`);
		}
		if (!s.passed || s.error) {
			failureEntries.push({ id: String(s.scenarioId), name: s.name, error: s.error, failedGates: s.gates.filter((g) => !g.passed), diagnostics: s.diagnostics });
		}
	}

	for (const t of report.traps ?? []) {
		const icon = t.stats.passPowK ? "PASS" : "FAIL";
		lines.push(`[${t.trapId}] ${icon} (pass^${t.stats.k}=${t.stats.passPowK}, pass@${t.stats.k}=${t.stats.passAtK}, ${t.stats.passedTrials}/${t.stats.k}, $${t.totalSpendUsd.toFixed(4)}) — ${t.name}`);
		if (!t.stats.passPowK) {
			const failedTrial = t.trials.find((tr) => !tr.passed) ?? t.trials[0];
			if (failedTrial) {
				failureEntries.push({ id: t.trapId, name: t.name, error: failedTrial.error, failedGates: failedTrial.gates.filter((g) => !g.passed), diagnostics: failedTrial.diagnostics });
			}
		}
	}

	if (report.baselineDiff) lines.push(formatBaselineDiff(report.baselineDiff));
	if (failureEntries.length > 0) lines.push(formatFailureDiagnostics(failureEntries));
	if (report.surgicalRerunCommand) {
		lines.push("----------------------------------------------------------------------");
		lines.push(" Surgical re-run command (Ruling O-3):");
		lines.push(`   ${report.surgicalRerunCommand}`);
	}
	lines.push("======================================================================");
	return lines.join("\n");
}
