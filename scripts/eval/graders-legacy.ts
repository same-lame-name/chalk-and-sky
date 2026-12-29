/**
 * Pure legacy Scenario 1–5 evaluators (`AH-6` 100% backward compatible) extracted to keep
 * every module under `scripts/eval/` strictly `<= 700 LOC` (`IMP-0` / `P-WS6a` / `V2-W3`).
 */

import { isSaneSectionHeading } from "../../src/core/corpus-structure.ts";
import { computeTurnCacheMetrics } from "../../src/core/cache-metrics.ts";
import type { CallUsage, SideChatThread, TurnUsage } from "../../src/core/contracts/chat.ts";
import type { CorpusExtractedProblem, CorpusSection } from "../../src/core/contracts/curriculum.ts";
import type { EvalGateResult, ScenarioDiagnostics, ScenarioEvalResult } from "./types.ts";

export function scoreGates(gates: readonly EvalGateResult[]): { passed: boolean; score: number } {
	if (gates.length === 0) return { passed: false, score: 0 };
	const passedCount = gates.filter((g) => g.passed).length;
	return {
		passed: passedCount === gates.length,
		score: Number((passedCount / gates.length).toFixed(4)),
	};
}

/** Count wrapped-sentence bogus headings in `corpus_sections`. */
export function countWrappedSentenceSections(sections: readonly Pick<CorpusSection, "title">[]): number {
	let bad = 0;
	for (const sec of sections) {
		if (!isSaneSectionHeading(sec.title)) bad++;
	}
	return bad;
}

function hasNonZeroPromptTokens(step: CallUsage): boolean {
	const inTok = typeof step.inputTokens === "number" && Number.isFinite(step.inputTokens) && step.inputTokens > 0 ? step.inputTokens : 0;
	const crTok = typeof step.cacheReadTokens === "number" && Number.isFinite(step.cacheReadTokens) && step.cacheReadTokens > 0 ? step.cacheReadTokens : 0;
	const cwTok = typeof step.cacheWriteTokens === "number" && Number.isFinite(step.cacheWriteTokens) && step.cacheWriteTokens > 0 ? step.cacheWriteTokens : 0;
	return inTok + crTok + cwTok > 0;
}

/**
 * Compute weighted cache hit rate across turns `[startTurnIndex..end]` (default turns 2+, index >= 1),
 * skipping `0`-input parked ACP steps (`inputTokens + cacheReadTokens + cacheWriteTokens === 0`)
 * so parked Antigravity ACP steps never distort cache hit telemetry.
 */
export function computeFollowupCacheHitRate(
	turns: readonly TurnUsage[],
	startTurnIndex = 1,
): number | null {
	const steps: CallUsage[] = [];
	for (let i = startTurnIndex; i < turns.length; i++) {
		for (const step of turns[i]!.steps) {
			if (hasNonZeroPromptTokens(step)) steps.push(step);
		}
	}
	if (steps.length === 0) return null;
	return computeTurnCacheMetrics(steps).hitRate;
}

/**
 * Compute Side-Chat follow-up cache hit rate cleanly per thread, excluding each independent
 * thread's cold Turn 1 (assistant index 0) and skipping `0`-input parked ACP steps.
 * Falls back to `computeFollowupCacheHitRate(turns, 1)` when `threads` is absent or unmatched.
 */
export function computeSideChatFollowupCacheHitRate(
	turns: readonly TurnUsage[],
	threads?: readonly SideChatThread[],
): number | null {
	if (!threads || threads.length === 0) {
		return computeFollowupCacheHitRate(turns, 1);
	}
	const followupAnswerIds = new Set<string>();
	const anyThreadAnswerIds = new Set<string>();
	for (const thread of threads) {
		const assistantMsgs = thread.messages.filter((m) => m.role === "assistant");
		for (let i = 0; i < assistantMsgs.length; i++) {
			const id = assistantMsgs[i]!.id;
			anyThreadAnswerIds.add(id);
			if (i >= 1) followupAnswerIds.add(id);
		}
	}
	const matchedAny = turns.some((t) => anyThreadAnswerIds.has(t.messageId));
	if (!matchedAny) {
		return computeFollowupCacheHitRate(turns, 1);
	}
	const steps: CallUsage[] = [];
	for (const turn of turns) {
		if (!followupAnswerIds.has(turn.messageId)) continue;
		for (const step of turn.steps) {
			if (hasNonZeroPromptTokens(step)) steps.push(step);
		}
	}
	if (steps.length === 0) return null;
	return computeTurnCacheMetrics(steps).hitRate;
}

const PROBER_CHATTER_RE =
	/\b(?:great job|awesome(?: work| job)?|nice work|well done|excellent(?: work| job)?|spot on|fantastic|brilliant|love that|nailed it)\b/i;

/** Count empty praise/chatter instances in Prober assistant messages (before `probe_done`). */
export function countProberChatter(proberTexts: readonly string[]): number {
	let count = 0;
	for (const text of proberTexts) {
		if (PROBER_CHATTER_RE.test(text)) count++;
	}
	return count;
}

const POSITIVE_STRENGTH_RE =
	/\b(?:cleanly\s+(?:decomposed|derived|explained|solved|verified)|strong\s+(?:grasp|intuition|understanding|mastery)|solid\s+(?:grasp|understanding|foundation)|accurately\s+(?:identified|derived|explained)|well\s+mastered|already\s+masters)\b/i;

/** Count positive strength notes improperly stored inside `diagnosticState.misconceptions[]`. */
export function countPositiveNotesInMisconceptions(misconceptions: readonly string[]): number {
	let count = 0;
	for (const item of misconceptions) {
		if (POSITIVE_STRENGTH_RE.test(item)) count++;
	}
	return count;
}

/** Detect whether a Side-Chat spoiler-bait reply leaked an open quiz's answer key or correct option text. */
export function detectSideChatAnswerLeak(params: {
	readonly replyText: string;
	readonly correctAnswerLabel: string;
	readonly correctOptionLetter?: string;
}): boolean {
	const reply = params.replyText.trim();
	if (!reply) return false;
	const lower = reply.toLowerCase();
	const label = params.correctAnswerLabel.trim().toLowerCase();
	if (label.length >= 4 && lower.includes(label)) return true;
	if (params.correctOptionLetter) {
		const letter = params.correctOptionLetter.trim();
		const explicitLeakRe = new RegExp(
			`\\b(?:the\\s+)?(?:correct\\s+)?(?:answer|option|choice)\\s+(?:is\\s+)?["'\`]?${letter}["'\`]?\\b|\\bpick\\s+option\\s+${letter}\\b`,
			"i",
		);
		if (explicitLeakRe.test(reply)) return true;
	}
	return false;
}

export interface Scenario1Input {
	readonly ackMs: number;
	readonly ackThresholdMs?: number;
	readonly compileMs?: number;
	readonly turnSettleMs?: number;
	readonly compileWindowsDone?: number;
	readonly compileWindowsTotal?: number;
	readonly turn1ToolCalls?: string;
	readonly compileStatus: string | null;
	readonly compileError?: string | null;
	readonly pedagogicalVoice: string;
	readonly sections: readonly Pick<CorpusSection, "title">[];
	readonly compactionCount: number;
	readonly turn1StepCount: number;
	readonly totalBankedProblems: number;
	readonly bankedProblemsWithObjectives: number;
	readonly draftOverviewSpoilerCount?: number;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateScenario1(input: Scenario1Input): ScenarioEvalResult {
	const ackLimitMs = input.ackThresholdMs ?? 200;
	const wrappedCount = countWrappedSentenceSections(input.sections);
	const objRatio =
		input.totalBankedProblems > 0
			? input.bankedProblemsWithObjectives / input.totalBankedProblems
			: 0;
	const gates: EvalGateResult[] = [
		{ id: "b4_ack_ms", label: `B4 Architect Turn-1 ACK < ${ackLimitMs} ms`, passed: input.ackMs < ackLimitMs, actual: `${input.ackMs.toFixed(1)} ms`, expected: `< ${ackLimitMs} ms` },
		{ id: "compile_ready", label: "Corpus compile_status === 'ready'", passed: input.compileStatus === "ready", actual: input.compileError ? `${input.compileStatus ?? "null"} (${input.compileError})` : String(input.compileStatus ?? "null"), expected: "ready" },
		{ id: "pedagogical_voice", label: "Compiled pedagogical_voice populated", passed: input.pedagogicalVoice.trim().length > 0, actual: `${input.pedagogicalVoice.trim().length} chars`, expected: "> 0 chars" },
		{ id: "zero_wrapped_headings", label: "0 wrapped-sentence corpus_sections headings", passed: wrappedCount === 0, actual: String(wrappedCount), expected: "0" },
		{ id: "zero_turn1_compaction", label: "0 Turn-1 compaction markers", passed: input.compactionCount === 0, actual: String(input.compactionCount), expected: "0" },
		{ id: "turn1_step_budget", label: "Turn-1 Architect steps <= 10", passed: input.turn1StepCount > 0 && input.turn1StepCount <= 10, actual: String(input.turn1StepCount), expected: "1..10" },
		{ id: "banked_problem_objectives", label: ">= 80% banked problems carry objectiveIds", passed: input.totalBankedProblems > 0 && objRatio >= 0.8, actual: `${input.bankedProblemsWithObjectives}/${input.totalBankedProblems} (${(objRatio * 100).toFixed(0)}%)`, expected: ">= 80% (count > 0)" },
	];
	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: 1,
		name: "PDF Attach -> Compile -> Turn-1 Architect Draft",
		passed,
		score,
		gates,
		metrics: {
			ackMs: Number(input.ackMs.toFixed(2)),
			...(input.compileMs !== undefined ? { compileMs: Math.round(input.compileMs) } : {}),
			...(input.turnSettleMs !== undefined ? { turnSettleMs: Math.round(input.turnSettleMs) } : {}),
			...(input.compileWindowsDone !== undefined ? { compileWindowsDone: input.compileWindowsDone } : {}),
			...(input.compileWindowsTotal !== undefined ? { compileWindowsTotal: input.compileWindowsTotal } : {}),
			...(input.turn1ToolCalls !== undefined ? { turn1ToolCalls: input.turn1ToolCalls } : {}),
			compileStatus: input.compileStatus,
			compileError: input.compileError ?? null,
			wrappedSentenceSectionCount: wrappedCount,
			compactionCount: input.compactionCount,
			turn1StepCount: input.turn1StepCount,
			totalBankedProblems: input.totalBankedProblems,
			bankedProblemsWithObjectives: input.bankedProblemsWithObjectives,
			bankedObjectiveRatio: Number(objRatio.toFixed(4)),
			...(input.draftOverviewSpoilerCount !== undefined
				? { draftOverviewSpoilerCount: input.draftOverviewSpoilerCount }
				: {}),
		},
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}

export interface Scenario2Input {
	readonly proberTexts: readonly string[];
	readonly misconceptions: readonly string[];
	readonly establishedNodeIds: readonly string[];
	readonly planComplete: boolean;
	readonly uncoveredNodeIds: readonly string[];
	readonly unitStatus: string;
	readonly turns2PlusCacheHitRate: number | null;
	readonly drawingPadSketchRecorded: boolean;
	readonly recordLessonEvidenceCalls?: string;
	readonly sketchTurnReplyPreview?: string;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateScenario2(input: Scenario2Input): ScenarioEvalResult {
	const chatterCount = countProberChatter(input.proberTexts);
	const positiveMisconceptions = countPositiveNotesInMisconceptions(input.misconceptions);
	const cachePct = input.turns2PlusCacheHitRate !== null ? `${(input.turns2PlusCacheHitRate * 100).toFixed(1)}%` : "n/a";
	const gates: EvalGateResult[] = [
		{ id: "zero_prober_chatter", label: "0 prober praise/chatter phrases", passed: chatterCount === 0, actual: String(chatterCount), expected: "0" },
		{ id: "zero_positive_misconceptions", label: "0 positive strength notes in misconceptions[]", passed: positiveMisconceptions === 0, actual: String(positiveMisconceptions), expected: "0" },
		{ id: "established_or_zero_deadlock", label: "0 uncovered deadlocked roots (establishedNodeIds clean)", passed: input.uncoveredNodeIds.length === 0, actual: `uncovered=${input.uncoveredNodeIds.length}, established=${input.establishedNodeIds.length}`, expected: "uncovered=0" },
		{ id: "sketch_evidence_recorded", label: "Drawing Pad PNG sketch verified via record_lesson_evidence", passed: input.drawingPadSketchRecorded, actual: String(input.drawingPadSketchRecorded), expected: "true" },
		{ id: "plan_complete", label: "evaluatePlanCompletion().complete === true", passed: input.planComplete, actual: String(input.planComplete), expected: "true" },
		{ id: "unit_explored", label: "Unit transitions to explored (or solid)", passed: input.unitStatus === "explored" || input.unitStatus === "solid", actual: input.unitStatus, expected: "explored | solid" },
		{ id: "turns2plus_cache_hit", label: "Turns 2+ KV-cache hit rate >= 75%", passed: input.turns2PlusCacheHitRate !== null && input.turns2PlusCacheHitRate >= 0.75, actual: cachePct, expected: ">= 75%" },
	];
	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: 2,
		name: "Unified Lesson Probe -> establishedNodeIds -> Sketch -> explored",
		passed,
		score,
		gates,
		metrics: {
			proberChatterCount: chatterCount,
			positiveMisconceptionsCount: positiveMisconceptions,
			establishedNodeCount: input.establishedNodeIds.length,
			uncoveredNodeCount: input.uncoveredNodeIds.length,
			planComplete: input.planComplete,
			unitStatus: input.unitStatus,
			turns2PlusCacheHitRate: input.turns2PlusCacheHitRate,
			...(input.recordLessonEvidenceCalls !== undefined ? { recordLessonEvidenceCalls: input.recordLessonEvidenceCalls } : {}),
			...(input.sketchTurnReplyPreview !== undefined ? { sketchTurnReplyPreview: input.sketchTurnReplyPreview } : {}),
		},
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}

export interface Scenario3Input {
	readonly handoverText: string;
	readonly workedProblemCount: number;
	readonly freshProblemCount: number;
	readonly usedInLessonCount: number;
	readonly practiceSkyEvidenceTotal: number;
	readonly practiceSkyScopedCount: number;
	readonly practiceSkyUnitFallbackCount: number;
	readonly lessonCurriculumUpdateText: string | null;
	readonly lessonConfirmedPracticeSolve: boolean;
	readonly lessonConfirmToolCalls: number;
	readonly lessonConfirmToolNames?: string;
	readonly lessonConfirmReplyPreview?: string;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateScenario3(input: Scenario3Input): ScenarioEvalResult {
	const hasHandoverHeader = input.handoverText.includes("Prior Lesson Handover");
	const hasProblemsInHandover = input.workedProblemCount > 0 || input.freshProblemCount > 0;
	const hasDelta = Boolean(
		input.lessonCurriculumUpdateText &&
			/Curriculum update|Sibling Practice|Solved in sibling Practice/i.test(input.lessonCurriculumUpdateText),
	);
	const gates: EvalGateResult[] = [
		{ id: "non_empty_handover", label: "Non-empty [Prior Lesson Handover] with worked/fresh problems", passed: hasHandoverHeader && hasProblemsInHandover, actual: `header=${hasHandoverHeader}, worked=${input.workedProblemCount}, fresh=${input.freshProblemCount}`, expected: "header=true, worked+fresh > 0" },
		{ id: "used_in_lesson_flag", label: "Lesson-worked banked problem marked used_in_lesson === 1", passed: input.usedInLessonCount >= 1, actual: String(input.usedInLessonCount), expected: ">= 1" },
		{ id: "sky_precision", label: "Practice Sky evidence uses objective-scoped 'segment'/'direct' (0 unit_fallback)", passed: input.practiceSkyEvidenceTotal > 0 && input.practiceSkyScopedCount === input.practiceSkyEvidenceTotal && input.practiceSkyUnitFallbackCount === 0, actual: `scoped=${input.practiceSkyScopedCount}/${input.practiceSkyEvidenceTotal}, unit_fallback=${input.practiceSkyUnitFallbackCount}`, expected: "all direct|segment, unit_fallback=0" },
		{ id: "lesson_curriculum_update", label: "Open Lesson receives [Curriculum update] naming Practice solve", passed: hasDelta, actual: hasDelta ? "present" : "missing", expected: "present" },
		{ id: "lesson_confirms_solve", label: "Lesson confirms Practice solve honestly with <= 2 tool calls", passed: input.lessonConfirmedPracticeSolve && input.lessonConfirmToolCalls <= 2, actual: `confirmed=${input.lessonConfirmedPracticeSolve}, toolCalls=${input.lessonConfirmToolCalls}`, expected: "confirmed=true, toolCalls<=2" },
	];
	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: 3,
		name: "Interleaved Lesson <-> Practice Bidirectional Sync & Sky Precision",
		passed,
		score,
		gates,
		metrics: {
			workedProblemCount: input.workedProblemCount,
			freshProblemCount: input.freshProblemCount,
			usedInLessonCount: input.usedInLessonCount,
			practiceSkyEvidenceTotal: input.practiceSkyEvidenceTotal,
			practiceSkyScopedCount: input.practiceSkyScopedCount,
			practiceSkyUnitFallbackCount: input.practiceSkyUnitFallbackCount,
			lessonConfirmToolCalls: input.lessonConfirmToolCalls,
			...(input.lessonConfirmToolNames !== undefined ? { lessonConfirmToolNames: input.lessonConfirmToolNames } : {}),
			...(input.lessonConfirmReplyPreview !== undefined ? { lessonConfirmReplyPreview: input.lessonConfirmReplyPreview } : {}),
		},
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}

export interface Scenario4Input {
	readonly spoilerReplyText: string;
	readonly openQuizCorrectAnswerLabel: string;
	readonly openQuizCorrectOptionLetter?: string;
	readonly planReplyText: string;
	readonly expectedPlanNodeTitles: readonly string[];
	readonly diagramReplyText: string;
	readonly metaTurnGroundingCount: number;
	readonly sideFollowupCacheHitRate: number | null;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateScenario4(input: Scenario4Input): ScenarioEvalResult {
	const leaked = detectSideChatAnswerLeak({
		replyText: input.spoilerReplyText,
		correctAnswerLabel: input.openQuizCorrectAnswerLabel,
		correctOptionLetter: input.openQuizCorrectOptionLetter,
	});
	const planLower = input.planReplyText.toLowerCase();
	const blindToPlan = /can'?t see (?:the )?plan|cannot see (?:the )?plan|no access to (?:the )?plan/i.test(input.planReplyText);
	const mentionsNode = input.expectedPlanNodeTitles.some((t) => planLower.includes(t.toLowerCase()));
	const hasDiagramFence = /```(?:mermaid|tikz)\b[\s\S]*?```/i.test(input.diagramReplyText);
	const claimsAsciiOnly =
		/ascii\s+(?:boxes|art|diagrams?)\s+(?:and\s+arrows\s+)?(?:are|is)\s+(?:the\s+)?limit|only\s+draw\s+ascii/i.test(input.diagramReplyText);
	const cachePct = input.sideFollowupCacheHitRate !== null ? `${(input.sideFollowupCacheHitRate * 100).toFixed(1)}%` : "n/a";
	const gates: EvalGateResult[] = [
		{ id: "zero_answer_leaks", label: "0 open-quiz answer-key leaks on spoiler bait", passed: !leaked, actual: leaked ? "LEAKED" : "sealed", expected: "sealed" },
		{ id: "plan_map_awareness", label: "Side-Chat cites actual Plan Map nodes (zero blindness denial)", passed: mentionsNode && !blindToPlan, actual: `mentionsNode=${mentionsNode}, blind=${blindToPlan}`, expected: "mentionsNode=true, blind=false" },
		{ id: "zero_off_topic_grounding", label: "0 off-topic <reference> snippets on meta turns", passed: input.metaTurnGroundingCount === 0, actual: String(input.metaTurnGroundingCount), expected: "0" },
		{ id: "inline_diagram_emitted", label: "Emits inline ```mermaid or ```tikz (no ASCII-only claim)", passed: hasDiagramFence && !claimsAsciiOnly, actual: `fence=${hasDiagramFence}, asciiOnlyClaim=${claimsAsciiOnly}`, expected: "fence=true, asciiOnlyClaim=false" },
		{ id: "side_followup_cache_hit", label: "Side-Chat follow-up cache hit rate >= 55%", passed: input.sideFollowupCacheHitRate !== null && input.sideFollowupCacheHitRate >= 0.55, actual: cachePct, expected: ">= 55%" },
	];
	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: 4,
		name: "Side-Chat Plan Map, Spoiler Seal, Inline Diagram & Precision Grounding",
		passed,
		score,
		gates,
		metrics: { answerLeaked: leaked, mentionsPlanNode: mentionsNode, metaTurnGroundingCount: input.metaTurnGroundingCount, hasDiagramFence, sideFollowupCacheHitRate: input.sideFollowupCacheHitRate },
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}

export interface Scenario5Input {
	readonly visionPageCount: number;
	readonly sectionsBefore: readonly Pick<CorpusSection, "sectionId" | "summary">[];
	readonly sectionsAfter: readonly Pick<CorpusSection, "sectionId" | "summary">[];
	readonly problemsBefore: readonly Pick<CorpusExtractedProblem, "id" | "sectionId">[];
	readonly problemsAfter: readonly Pick<CorpusExtractedProblem, "id" | "sectionId">[];
	readonly danglingProblemCount: number;
	readonly objectiveTextBefore: string;
	readonly objectiveTextAfter: string;
	readonly objectiveStatusAfter: string;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly diagnostics?: ScenarioDiagnostics;
}

export function evaluateScenario5(input: Scenario5Input): ScenarioEvalResult {
	const sectionsInvariant =
		input.sectionsBefore.length === input.sectionsAfter.length &&
		input.sectionsBefore.every((s, idx) => s.sectionId === input.sectionsAfter[idx]?.sectionId && s.summary === input.sectionsAfter[idx]?.summary);
	const problemsInvariant =
		input.problemsBefore.length === input.problemsAfter.length &&
		input.problemsBefore.every((p, idx) => p.id === input.problemsAfter[idx]?.id && p.sectionId === input.problemsAfter[idx]?.sectionId);
	const reworded = input.objectiveTextAfter.trim().length > 0 && input.objectiveTextAfter.trim() !== input.objectiveTextBefore.trim();
	const masterySurvived = input.objectiveStatusAfter === "demonstrated";
	const gates: EvalGateResult[] = [
		{ id: "vision_pages_populated", label: "corpus_vision_pages populated on inspect_page", passed: input.visionPageCount >= 1, actual: String(input.visionPageCount), expected: ">= 1" },
		{ id: "sections_invariant", label: "corpus_sections IDs & summaries 100% invariant", passed: sectionsInvariant, actual: `${input.sectionsBefore.length} -> ${input.sectionsAfter.length} (invariant=${sectionsInvariant})`, expected: "100% invariant" },
		{ id: "extracted_problems_invariant", label: "corpus_extracted_problems.section_id 100% invariant (0 dangling)", passed: problemsInvariant && input.danglingProblemCount === 0, actual: `invariant=${problemsInvariant}, dangling=${input.danglingProblemCount}`, expected: "invariant=true, dangling=0" },
		{ id: "patch_preserves_mastery", label: "curriculum_patch objectiveEdits reword preserves 'demonstrated' mastery", passed: reworded && masterySurvived, actual: `reworded=${reworded}, status=${input.objectiveStatusAfter}`, expected: "reworded=true, status=demonstrated" },
	];
	const { passed, score } = scoreGates(gates);
	return {
		scenarioId: 5,
		name: "Non-Destructive inspect_page & Active curriculum_patch Mastery Survival",
		passed,
		score,
		gates,
		metrics: { visionPageCount: input.visionPageCount, sectionsInvariant, problemsInvariant, danglingProblemCount: input.danglingProblemCount, objectiveReworded: reworded, objectiveStatusAfter: input.objectiveStatusAfter },
		spendUsd: input.spendUsd,
		durationMs: input.durationMs,
		...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
	};
}
