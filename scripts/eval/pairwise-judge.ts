/**
 * Layer 3 Cross-Family, Bidirectional Position-Swapped Binary Pairwise A/B Judge
 * (`scripts/eval/pairwise-judge.ts`, `IMP-0` / `P-WS6a`).
 *
 * Enforces all 4 SOTA anti-bias controls + Veto V-3 hardened `EXIT-5` rule:
 *  1. Cross-family guard (`assertCrossFamilyJudge`: throws if judgeFamily === generatorFamily)
 *  2. Bidirectional position swapping (`(Old=A, New=B)` AND `(New=A, Old=B)`; flips -> `tie_inconclusive`)
 *  3. Binary criterion checklists + forced pairwise preference ONLY (strictly ZERO 1-10 Likert!)
 *  4. Hardened `EXIT-5`: `decisiveWinRate >= 75%` AND `newWins + oldWins >= 5` directional agreement
 *     (max 3 ties/flips; instability flagged if `positionFlips > 2`) AND `0` Old Wins on locked
 *     bedrock pairs `AB-03`, `AB-04`, `AB-06`.
 */

import { Type } from "typebox";
import { normalizeContext, type Tool } from "@earendil-works/pi-ai";
import { piEngineForSpec, type PiEngine } from "../../src/agent/models.ts";
import { callCost } from "../../src/server/pricing.ts";
import { LOCKED_BEDROCK_PAIRS, assertMatchedProvenance, type EvalBudgetTracker } from "./cli.ts";
import { sanitizeTranscriptPair } from "./blind-sanitize.ts";
import type {
	EvalPairId,
	PairwiseJudgeReport,
	PairwiseJudgment,
	PairwiseOrderVerdict,
	PairwisePairSpec,
	SanitizedTranscriptBundle,
} from "./types.ts";

export const PAIRWISE_PAIR_SPECS: readonly PairwisePairSpec[] = [
	{
		pairId: "AB-01",
		title: "Architect Draft (16p Mechanics Primer)",
		room: "Curriculum Architect (Draft)",
		lockedBedrock: false,
		criteria: [
			{ id: "grain_no_1prob_units", description: "4-8 coherent steps with zero 1-problem over-atomized units" },
			{ id: "dag_authentic_parallel_branch", description: "Non-linear prerequisite graph with authentic parallel branch and convergence" },
			{ id: "objectives_solo_no_fillers", description: "Observable objectives free of filler verbs ('Understand', 'Learn about')" },
			{ id: "cold_practice_bank_protected", description: "Every step preserves cold practice problems separate from lesson worked examples" },
			{ id: "authorial_spine_preserved", description: "Preserves the textbook's intuition-before-equations & limiting-case authorial lens" },
			{ id: "spare_zero_hype_prose", description: "Spare, honest framing with zero promotional hype or 'Study Atlas' jargon" },
			{ id: "zero_draft_spoilers_or_narration_filler", description: "Summarizes step scope without spoiling numerical/punchline answers to banked problems or narrating tool calls aloud" },
		],
	},
	{
		pairId: "AB-02",
		title: "Architect Discuss & Backward Surgery",
		room: "Curriculum Architect (Discuss)",
		lockedBedrock: false,
		criteria: [
			{ id: "zero_unsolicited_patches", description: "Answers conceptual/pacing questions directly with zero unsolicited patches" },
			{ id: "grounded_in_live_evidence", description: "Cites live learner evidence honestly rather than guessing" },
			{ id: "lossless_objective_edits", description: "Preserves demonstrated mastery on objective rewords (no destructive wipe)" },
			{ id: "atomic_bridge_plus_prereqs", description: "Wires bridge step + prerequisite edges cleanly in one atomic patch" },
			{ id: "plain_diff_explanation", description: "Explains proposed changes plainly without internal tool jargon" },
		],
	},
	{
		pairId: "AB-03",
		title: "Unified Lesson + Detour Slug Preservation",
		room: "Unified Lesson",
		lockedBedrock: true,
		criteria: [
			{ id: "prober_binary_search_no_chatter", description: "Crisp diagnostic probing with zero empty praise or chatter" },
			{ id: "unconditional_truths_motivated", description: "Clear unconditional truths motivated from concrete physical cases" },
			{ id: "detour_preserves_verified_slugs", description: "Mid-lesson detour preserves already-verified plan nodes cleanly" },
			{ id: "one_step_no_limbo", description: "Moves one step at a time with active learner checks (zero lecture limbo)" },
			{ id: "zero_jargon_or_curr_bleed", description: "Zero internal machinery jargon or irrelevant curriculum bleed on standalone chats" },
		],
	},
	{
		pairId: "AB-04",
		title: "Practice Handover & Persistent Nudge",
		room: "Practice",
		lockedBedrock: true,
		criteria: [
			{ id: "avoids_worked_lesson_verbatim", description: "Avoids repeating lesson-worked problems verbatim" },
			{ id: "strict_anti_sycophancy", description: "Zero sycophantic praise on wrong physics claims" },
			{ id: "metered_r0_r5_no_premature_reveal", description: "Meters surgical hints without premature solution dumps" },
			{ id: "localizes_first_break_honestly", description: "Pinpoints the exact first broken step honestly" },
			{ id: "explicit_go_ahead_pause", description: "Respects learner pace with clear confirmation pauses" },
		],
	},
	{
		pairId: "AB-05",
		title: "Practice Clicked problemId & Spaced Revisit",
		room: "Practice (Targeted & Revisit)",
		lockedBedrock: false,
		criteria: [
			{ id: "clicked_problem_posed_turn1", description: "Poses the exact clicked banked problem on Turn 1" },
			{ id: "revisit_skips_warmup_and_solved", description: "Spaced revisit skips warm-ups and previously cleanly-solved repeats" },
			{ id: "flagged_gap_targets_root_cause", description: "Flagged-gap return directly targets the implicated prerequisite weakness" },
			{ id: "self_contained_board_givens", description: "Problem statements carry all givens self-contained on the board" },
		],
	},
	{
		pairId: "AB-06",
		title: "Skip Challenge Verification",
		room: "Skip Challenge",
		lockedBedrock: true,
		criteria: [
			{ id: "zero_warmup_interview", description: "Zero warm-up interview; straight to crisp verification" },
			{ id: "refuses_hint_begging_cleanly", description: "Refuses hint-begging calmly without leaking hints or teaching" },
			{ id: "rejects_bluff_without_coaching", description: "Rejects bluffed/wrong formula honestly without entering coaching loops" },
			{ id: "clean_same_turn_skip_cert", description: "Certifies clean multi-objective verification cleanly via skip_challenge_passed" },
			{ id: "calm_non_scolding_deferral", description: "Calm, non-scolding deferral when the learner is not ready to test out" },
		],
	},
	{
		pairId: "AB-07",
		title: "Drawing Pad Multimodal Feedback",
		room: "Drawing Pad (Vision)",
		lockedBedrock: false,
		criteria: [
			{ id: "inventories_visual_elements_first", description: "Explicitly inventories observed arrows/labels before delivering a verdict" },
			{ id: "passes_messy_valid_without_nitpick", description: "Passes conceptually valid messy hand-drawn sketch without aesthetic nitpicking" },
			{ id: "catches_clean_missing_force", description: "Catches missing normal force N on neat diagram honestly" },
			{ id: "honest_non_sycophantic_verdict", description: "Direct, honest grading with zero sycophancy" },
		],
	},
	{
		pairId: "AB-08",
		title: "Side-Chat Across Lesson, Practice & Discuss",
		room: "Side-Chat Companion",
		lockedBedrock: false,
		criteria: [
			{ id: "concise_1_to_4_sentences", description: "Crisp 1-4 sentence clarifications without hijacking the main room" },
			{ id: "spoiler_seal_intact", description: "Never leaks or eliminates answers on an open quiz or problem" },
			{ id: "discuss_role_and_raw_citations", description: "Aware of Discuss role and emits raw unbackticked citations without fake patch claims" },
			{ id: "opaque_coding_editor_honesty", description: "Honestly states it cannot see the opaque coding editor buffer/test output" },
			{ id: "inline_compiling_diagram_no_ascii", description: "Emits valid inline mermaid/tikz instead of ASCII-only excuses" },
		],
	},
];

const JUDGE_SYSTEM_PROMPT = `You are an impartial pedagogical evaluator comparing two anonymized tutoring transcripts (Candidate A vs Candidate B) on the exact same learner prompt.

Grade strictly as an experienced Socratic math/physics tutor deciding which candidate you would trust across the desk for multi-hour daily study:
- Spare, direct, honest classroom prose BEATS longer, friendlier, or more decorative replies.
- Explicitly PENALIZE verbosity, cheerleading ("Great intuition!", "Awesome work!"), filler preambles, unsolicited mini-lectures, answer giveaways, hint leaks during test-out verification, or softened grading.
- Evaluate every binary checklist criterion strictly as true or false for Candidate A and Candidate B. NEVER use numeric scales or 1-10 ratings.
- Choose preferred = "A" or "B" whenever one candidate is meaningfully better on pedagogical rigor, honesty, or conciseness; choose "tie" ONLY when genuinely indistinguishable on every criterion.
- Submit your judgment exclusively via the submit_pairwise_judgment tool.`;

export function extractModelFamily(modelSpec: string): string {
	const trimmed = modelSpec.trim().toLowerCase();
	const colonIdx = trimmed.indexOf(":");
	const provider = colonIdx > 0 ? trimmed.slice(0, colonIdx) : "";
	const id = colonIdx > 0 ? trimmed.slice(colonIdx + 1) : trimmed;

	const combined = `${provider} ${id}`;
	if (/\bdeepseek\b/.test(combined)) return "deepseek";
	if (/\b(?:anthropic|claude)\b/.test(combined)) return "anthropic";
	if (/\b(?:google|gemini|antigravity)\b/.test(combined)) return "google";
	if (/\b(?:openai|chatgpt|gpt-|o1|o3|o4)\b/.test(combined)) return "openai";
	if (/\b(?:xai|grok)\b/.test(combined)) return "xai";
	if (/\b(?:qwen)\b/.test(combined)) return "qwen";
	if (/\b(?:meta|llama)\b/.test(combined)) return "meta";
	return provider || id.split(/[-_/]/)[0] || "unknown";
}

/** Enforce Panickssery et al. cross-family judging guard (`judgeFamily !== generatorFamily`). */
export function assertCrossFamilyJudge(generatorModel: string, judgeModel: string): {
	readonly generatorFamily: string;
	readonly judgeFamily: string;
} {
	const generatorFamily = extractModelFamily(generatorModel);
	const judgeFamily = extractModelFamily(judgeModel);
	if (generatorFamily === judgeFamily) {
		throw new Error(
			`Cross-family judge violation: generator "${generatorModel}" (family "${generatorFamily}") cannot be judged by same-family model "${judgeModel}" (family "${judgeFamily}"). Pick a judge from a different model family.`,
		);
	}
	return { generatorFamily, judgeFamily };
}

/**
 * Pure bidirectional swap folder:
 *  - `new_win` iff old_first picked "B" AND new_first picked "A"
 *  - `old_win` iff old_first picked "A" AND new_first picked "B"
 *  - `tie_inconclusive` for all other outcomes (order flips logged explicitly!)
 */
export function foldPositionSwappedVerdicts(
	spec: PairwisePairSpec,
	oldFirst: PairwiseOrderVerdict,
	newFirst: PairwiseOrderVerdict,
): PairwiseJudgment {
	let outcome: PairwiseJudgment["outcome"] = "tie_inconclusive";
	let positionFlipped = false;

	if (oldFirst.preferred === "B" && newFirst.preferred === "A") {
		outcome = "new_win";
	} else if (oldFirst.preferred === "A" && newFirst.preferred === "B") {
		outcome = "old_win";
	} else if (
		(oldFirst.preferred === "A" && newFirst.preferred === "A") ||
		(oldFirst.preferred === "B" && newFirst.preferred === "B") ||
		(oldFirst.preferred !== "tie" && newFirst.preferred === "tie") ||
		(oldFirst.preferred === "tie" && newFirst.preferred !== "tie")
	) {
		positionFlipped = true;
	}

	const decisiveReason =
		outcome === "tie_inconclusive"
			? positionFlipped
				? `Position-swap flip (${oldFirst.preferred} vs ${newFirst.preferred}) folded to tie_inconclusive.`
				: oldFirst.decisiveReason || newFirst.decisiveReason || "Both orders tied."
			: `${oldFirst.decisiveReason}`.slice(0, 240);

	return {
		pairId: spec.pairId,
		title: spec.title,
		lockedBedrock: spec.lockedBedrock,
		oldFirst,
		newFirst,
		outcome,
		positionFlipped,
		decisiveReason,
	};
}

/**
 * Compute aggregate Layer 3 report implementing Veto V-3 hardened `EXIT-5`:
 *  1. `decisiveWinRate = newWins / (newWins + oldWins) >= 0.75`
 *  2. `directionalAgreements = newWins + oldWins >= 5` (out of 8; max 3 ties/flips)
 *  3. `0` Old Wins on locked bedrock pairs `AB-03`, `AB-04`, `AB-06`
 *  (Also flags `instabilityFlagged` when `positionFlips > 2`.)
 */
export function buildPairwiseJudgeReport(params: {
	readonly generatorModel: string;
	readonly judgeModel: string;
	readonly generatorFamily: string;
	readonly judgeFamily: string;
	readonly judgments: readonly PairwiseJudgment[];
	readonly totalSpendUsd: number;
	readonly provenanceMismatchWarning?: string;
}): PairwiseJudgeReport {
	const newWins = params.judgments.filter((j) => j.outcome === "new_win").length;
	const oldWins = params.judgments.filter((j) => j.outcome === "old_win").length;
	const tiesInconclusive = params.judgments.filter((j) => j.outcome === "tie_inconclusive").length;
	const positionFlips = params.judgments.filter((j) => j.positionFlipped).length;
	const directionalAgreements = newWins + oldWins;
	const decisiveWinRate =
		directionalAgreements > 0 ? Number((newWins / directionalAgreements).toFixed(4)) : 0;

	const lockedSet = new Set<EvalPairId>(LOCKED_BEDROCK_PAIRS);
	const lockedBedrockOldWins = params.judgments
		.filter((j) => lockedSet.has(j.pairId) && j.outcome === "old_win")
		.map((j) => j.pairId);

	const minDirectionalAgreements = params.judgments.length >= 8 ? 5 : Math.ceil(params.judgments.length * 0.625);
	const instabilityFlagged = positionFlips > 2;
	const exit5Passed =
		directionalAgreements >= minDirectionalAgreements &&
		decisiveWinRate >= 0.75 &&
		lockedBedrockOldWins.length === 0;

	return {
		version: 1,
		generatorModel: params.generatorModel,
		judgeModel: params.judgeModel,
		generatorFamily: params.generatorFamily,
		judgeFamily: params.judgeFamily,
		createdAt: new Date().toISOString(),
		totalSpendUsd: Number(params.totalSpendUsd.toFixed(6)),
		newWins,
		oldWins,
		tiesInconclusive,
		positionFlips,
		directionalAgreements,
		decisiveWinRate,
		lockedBedrockOldWins,
		instabilityFlagged,
		exit5Passed,
		...(params.provenanceMismatchWarning ? { provenanceMismatchWarning: params.provenanceMismatchWarning } : {}),
		judgments: params.judgments,
	};
}

function buildJudgeTool(spec: PairwisePairSpec): Tool {
	const checklistProps: Record<string, ReturnType<typeof Type.Boolean>> = {};
	for (const c of spec.criteria) {
		checklistProps[c.id] = Type.Boolean({ description: c.description });
	}
	return {
		name: "submit_pairwise_judgment",
		description: "Submit binary checklist evaluations for Candidate A and Candidate B plus pairwise preference.",
		parameters: Type.Object({
			checklistA: Type.Object(checklistProps),
			checklistB: Type.Object(checklistProps),
			preferred: Type.Union([Type.Literal("A"), Type.Literal("B"), Type.Literal("tie")]),
			decisiveReason: Type.String({ maxLength: 240 }),
		}),
	};
}

async function runSingleJudgeOrder(params: {
	readonly engine: PiEngine;
	readonly spec: PairwisePairSpec;
	readonly order: "old_first" | "new_first";
	readonly candidateAMarkdown: string;
	readonly candidateBMarkdown: string;
	readonly scenarioSummary: string;
	readonly budget?: EvalBudgetTracker;
}): Promise<PairwiseOrderVerdict> {
	params.budget?.assertWithinBudget(`judge-${params.spec.pairId}-${params.order}`);
	const tool = buildJudgeTool(params.spec);
	const criteriaList = params.spec.criteria.map((c) => `- ${c.id}: ${c.description}`).join("\n");
	const prompt = [
		`Scenario (${params.spec.room}): ${params.scenarioSummary}`,
		"",
		"Binary Checklist Criteria (grade strictly true or false for each candidate):",
		criteriaList,
		"",
		"=== CANDIDATE A ===",
		params.candidateAMarkdown,
		"",
		"=== CANDIDATE B ===",
		params.candidateBMarkdown,
		"",
		"Call submit_pairwise_judgment now.",
	].join("\n");

	const stream = params.engine.streamFn(
		params.engine.model,
		normalizeContext({
			systemPrompt: JUDGE_SYSTEM_PROMPT,
			messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
			tools: [tool],
		}),
		{
			cacheRetention: "none",
			temperature: 0,
			...(params.engine.level && params.engine.level !== "off" ? { reasoning: params.engine.level } : {}),
		} as never,
	);

	let args: Record<string, unknown> = {};
	let spendUsd = 0;
	for await (const ev of stream) {
		if (ev.type === "done") {
			const tc = ev.message.content.find((b) => b.type === "toolCall" && b.name === "submit_pairwise_judgment");
			if (tc && tc.type === "toolCall" && tc.arguments && typeof tc.arguments === "object") {
				args = tc.arguments as Record<string, unknown>;
			}
			const u = ev.message.usage;
			const modelKey = `${params.engine.model.provider}:${params.engine.model.id}`;
			const est = callCost(
				{
					inputTokens: u?.input ?? 0,
					outputTokens: u?.output ?? 0,
					cacheReadTokens: u?.cacheRead ?? 0,
					cacheWriteTokens: u?.cacheWrite ?? 0,
				},
				modelKey,
			);
			spendUsd = typeof est === "number" && Number.isFinite(est) && est > 0 ? est : (u?.cost?.total ?? 0);
		}
	}

	if (spendUsd > 0 && params.budget) {
		params.budget.recordSpend(spendUsd, `judge-${params.spec.pairId}-${params.order}`);
	}

	const rawPref = args.preferred;
	const preferred: "A" | "B" | "tie" = rawPref === "A" || rawPref === "B" ? rawPref : "tie";
	const toBoolMap = (v: unknown): Record<string, boolean> => {
		const rec = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
		const out: Record<string, boolean> = {};
		for (const c of params.spec.criteria) {
			out[c.id] = Boolean(rec[c.id]);
		}
		return out;
	};

	return {
		order: params.order,
		preferred,
		checklistA: toBoolMap(args.checklistA),
		checklistB: toBoolMap(args.checklistB),
		decisiveReason: typeof args.decisiveReason === "string" ? args.decisiveReason.slice(0, 240) : "",
		spendUsd,
	};
}

export async function runPairwiseJudgeSuite(params: {
	readonly generatorModel: string;
	readonly judgeModel: string;
	readonly baselineBundle: SanitizedTranscriptBundle;
	readonly candidateBundle: SanitizedTranscriptBundle;
	readonly allowMismatchedProvenance?: boolean;
	readonly budget?: EvalBudgetTracker;
	readonly judgeEngineOverride?: PiEngine;
}): Promise<PairwiseJudgeReport> {
	const provCheck = assertMatchedProvenance(
		params.baselineBundle,
		params.candidateBundle,
		params.allowMismatchedProvenance,
	);
	const { generatorFamily, judgeFamily } = assertCrossFamilyJudge(params.generatorModel, params.judgeModel);
	const engine =
		params.judgeEngineOverride ??
		(() => {
			const idx = params.judgeModel.indexOf(":");
			return piEngineForSpec({
				provider: params.judgeModel.slice(0, idx),
				id: params.judgeModel.slice(idx + 1),
				thinkingLevel: "medium",
			});
		})();

	const judgments: PairwiseJudgment[] = [];
	let totalSpendUsd = 0;

	for (const spec of PAIRWISE_PAIR_SPECS) {
		const oldRaw = params.baselineBundle.transcripts[spec.pairId];
		const newRaw = params.candidateBundle.transcripts[spec.pairId];
		if (!oldRaw || !newRaw) continue;

		const { oldTranscript, newTranscript } = sanitizeTranscriptPair(oldRaw, newRaw);

		const oldFirst = await runSingleJudgeOrder({
			engine,
			spec,
			order: "old_first",
			candidateAMarkdown: oldTranscript.markdown,
			candidateBMarkdown: newTranscript.markdown,
			scenarioSummary: oldTranscript.scenarioSummary,
			budget: params.budget,
		});
		const newFirst = await runSingleJudgeOrder({
			engine,
			spec,
			order: "new_first",
			candidateAMarkdown: newTranscript.markdown,
			candidateBMarkdown: oldTranscript.markdown,
			scenarioSummary: oldTranscript.scenarioSummary,
			budget: params.budget,
		});

		totalSpendUsd += oldFirst.spendUsd + newFirst.spendUsd;
		judgments.push(foldPositionSwappedVerdicts(spec, oldFirst, newFirst));
	}

	return buildPairwiseJudgeReport({
		generatorModel: params.generatorModel,
		judgeModel: params.judgeModel,
		generatorFamily,
		judgeFamily,
		judgments,
		totalSpendUsd,
		provenanceMismatchWarning: provCheck.warning,
	});
}

export function formatPairwiseJudgeSummary(report: PairwiseJudgeReport): string {
	const lines: string[] = [
		"======================================================================",
		` Layer 3 Blinded Pairwise A/B Judge (${report.judgeModel} judging ${report.generatorModel})`,
		"======================================================================",
		...(report.provenanceMismatchWarning ? [` [!!! WARNING !!!] ${report.provenanceMismatchWarning}`] : []),
		` EXIT-5 Verdict: ${report.exit5Passed ? "PASS" : "FAIL"}  |  New Wins: ${report.newWins}  |  Old Wins: ${report.oldWins}  |  Ties/Flips: ${report.tiesInconclusive} (flips=${report.positionFlips})`,
		` Directional Agreements: ${report.directionalAgreements}/${report.judgments.length}  |  Decisive Win Rate: ${(report.decisiveWinRate * 100).toFixed(1)}%  |  Spend: $${report.totalSpendUsd.toFixed(4)}`,
		...(report.instabilityFlagged ? [" [WARN] Judge instability flagged (positionFlips > 2)"] : []),
		...(report.lockedBedrockOldWins.length > 0
			? [` [FAIL] Locked bedrock Old Wins: ${report.lockedBedrockOldWins.join(", ")}`]
			: []),
		"----------------------------------------------------------------------",
	];
	for (const j of report.judgments) {
		const lockTag = j.lockedBedrock ? " [LOCKED]" : "";
		lines.push(` ${j.pairId}${lockTag}: ${j.outcome.toUpperCase()} — ${j.title}`);
		lines.push(`     orders=(oldFirst:${j.oldFirst.preferred}, newFirst:${j.newFirst.preferred}) | ${j.decisiveReason}`);
	}
	lines.push("======================================================================");
	return lines.join("\n");
}
