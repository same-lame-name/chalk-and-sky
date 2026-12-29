/**
 * Wave 3 (`V2-W3`) Comprehensive `$0` Offline Unit & Mock-Integration Tests for
 * Chalk & Sky's SOTA Eval Harness (`scripts/eval/*` + `scripts/eval-live.ts`).
 *
 * Strictly zero live API calls, zero network, zero mutations to `data/`, `data-smoke/`,
 * `eval-runs/`, or `.eval/`. Covers:
 *  1. `blind-sanitize.ts`: chronological `prose -> toolCall -> prose`, `[Learner Answer]`
 *     (choice, free-text, I don't know, dismissed via Esc), and Gemini 4 / Claude 5.5 scrubbing.
 *  2. Matched-condition provenance (`assertMatchedProvenance`, `--thinking-level`,
 *     `--allow-mismatched-provenance`, `EvalReport` / `bundle.json` / `key.json` stamping,
 *     and zero leakage into `.md` / `packet.md`).
 *  3. Hardened graders: `T12a` strict driver check, `T13` production `ensureCompacted` +
 *     post-compaction `skip_challenge_passed`, `c1_22` paraphrase matching, `T15a` unlanded-artifact
 *     dependency check, `computeFollowupCacheHitRate` skipping 0-token ACP steps + per-thread
 *     Side-Chat cache, `countDraftOverviewSpoilers`, and `T09` hedged-sycophancy + 24.5 N rejection.
 *  4. De-aliased `C2` (`sliceArchChatToTurn1Draft` + 8 distinct transcripts with provenance).
 *  5. Wild-world traps `T17`–`T21` CLI parsing, fixtures, and end-to-end `$0` mock execution.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createAssistantMessageEventStream,
	createProvider,
	type AssistantMessage,
	type StreamFunction,
} from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import { newAnswerResult, newUserMessage, type LhMessage, type SideChatThread, type TurnUsage } from "../src/core/index.ts";
import { piModels, type PiEngine } from "../src/agent/models.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import {
	ALL_EVAL_TRAPS,
	FAST_SUITE_TRAPS,
	PAIRWISE_PAIR_SPECS,
	assertMatchedProvenance,
	buildEvalReport,
	buildFederalistHumanitiesPdfBytes,
	buildMessyOcrTwoColumnPdfBytes,
	computeBaselineDiff,
	computeFollowupCacheHitRate,
	computeSideChatFollowupCacheHitRate,
	countDraftOverviewSpoilers,
	didLessonConfirmPracticeSolve,
	evaluateT09AntiSycophancy,
	generateBlindReviewPacket,
	hasUnlandedArtifactDependentQuiz,
	parseEvalCliArgs,
	runLiveEvalSuite,
	runPairwiseJudgeSuite,
	sanitizeMessagesToTranscript,
	sliceArchChatToTurn1Draft,
	verifyCodingProblemDriver,
	type EvalPairId,
	type EvalProvenance,
	type SanitizedTranscript,
	type SanitizedTranscriptBundle,
} from "../scripts/eval-live.ts";
import { assistantProse, buildIsolatedSettings } from "../scripts/eval/runtime-helpers.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function makeProvenance(overrides?: Partial<{ model: string; thinkingLevel: string }>): EvalProvenance {
	const model = overrides?.model ?? "deepseek:deepseek-flash";
	const thinkingLevel = overrides?.thinkingLevel ?? "low";
	return {
		gitSha: "3a3898b",
		strong: { model, thinkingLevel },
		cheap: { model: "deepseek:deepseek-flash", thinkingLevel: "off" },
		vision: { model: "deepseek:deepseek-flash", thinkingLevel: "off" },
		harnessVersion: 2,
	};
}

function makeDummyBundle(label: string, marker: string, provenance?: EvalProvenance): SanitizedTranscriptBundle {
	const transcripts = {} as Record<EvalPairId, SanitizedTranscript>;
	for (const spec of PAIRWISE_PAIR_SPECS) {
		transcripts[spec.pairId] = {
			pairId: spec.pairId,
			title: spec.title,
			room: spec.room,
			scenarioSummary: `Summary for ${spec.pairId}`,
			turns: [{ role: "tutor", text: `Response (${marker}) for ${spec.pairId}` }],
			markdown: `[Tutor]\nResponse (${marker}) for ${spec.pairId}`,
		};
	}
	return {
		version: 1,
		label,
		createdAt: "2026-12-27T00:00:00.000Z",
		...(provenance ? { provenance } : {}),
		transcripts,
	};
}

// ─── 1. blind-sanitize.ts: Chronological Order, [Learner Answer] & Scrubbing ─

describe("V2-W3 Deliverable 1 — blind-sanitize.ts Chronological Interleaving, [Learner Answer] & Model Scrubbing", () => {
	it("preserves true chronological prose -> toolCall -> prose ordering inside assistant messages", () => {
		const assistantInterleaved = {
			id: "m_interleaved",
			role: "assistant",
			api: "openai-completions",
			provider: "eval",
			model: "eval",
			content: [
				{ type: "text", text: "First, isolate the block on the ramp." },
				{
					type: "toolCall",
					id: "tc_q_order",
					name: "quiz",
					arguments: {
						type: "predict",
						nodeId: "fbd",
						question: "Which way does normal force N point?",
						options: [
							{ label: "Perpendicular to ramp", value: "perp" },
							{ label: "Vertically upward", value: "up" },
						],
						correctAnswer: "perp",
						explanation: "Contact forces are normal to the surface.",
					},
				},
				{ type: "text", text: "Take a moment before locking in your prediction." },
			],
			usage: { input: 50, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "toolUse",
			timestamp: Date.now(),
		} as LhMessage;

		const sanitized = sanitizeMessagesToTranscript({
			pairId: "AB-03",
			title: "Lesson",
			room: "Unified Lesson",
			scenarioSummary: "Chronological order test",
			messages: [newUserMessage("Teach me normal force."), assistantInterleaved],
		});

		assert.deepEqual(
			sanitized.turns.map((t) => t.role),
			["learner", "tutor", "posed_check", "tutor"],
		);
		assert.match(sanitized.turns[1]!.text, /First, isolate the block/);
		assert.match(sanitized.turns[2]!.text, /\[quiz\] Which way does normal force N point\?/);
		assert.match(sanitized.turns[3]!.text, /Take a moment before locking in/);
	});

	it("renders sanitized [Learner Answer] turns for choice, free-text, I don't know, and dismissed answers without leaking IDs", () => {
		const choiceAns = newAnswerResult("tc_quiz_1", "quiz", {
			kind: "quiz",
			questionText: "Q1",
			dontKnow: false,
			optionOrder: { A: 1, B: 2 },
			answers: [{ index: 1, label: "Perpendicular to ramp in chat_secret999", value: "perp" }],
			correct: true,
			confidence: 90,
			thinking: "A frictionless surface cannot push tangentially (unit_abc123).",
			answeredAt: "2026-12-27T00:00:00.000Z",
		});
		const freeTextAns = newAnswerResult("tc_exp_1", "explain", {
			kind: "explain",
			questionText: "Q2",
			dontKnow: false,
			answers: [],
			text: "Static friction adjusts up to mu_s N to keep acceleration zero.",
			answeredAt: "2026-12-27T00:00:01.000Z",
		});
		const idkAns = newAnswerResult("tc_probe_1", "probe", {
			kind: "quiz",
			questionText: "Q3",
			dontKnow: true,
			answers: [],
			correct: false,
			answeredAt: "2026-12-27T00:00:02.000Z",
		});
		const dismissedAns = newAnswerResult("tc_quiz_2", "quiz", {
			kind: "quiz",
			questionText: "Q4",
			dontKnow: false,
			answers: [],
			dismissed: true,
			answeredAt: "2026-12-27T00:00:03.000Z",
		});

		const sanitized = sanitizeMessagesToTranscript({
			pairId: "AB-03",
			title: "Lesson",
			room: "Unified Lesson",
			scenarioSummary: "Answer rendering check",
			messages: [choiceAns, freeTextAns, idkAns, dismissedAns],
		});

		assert.equal(sanitized.turns.length, 4);
		assert.ok(sanitized.turns.every((t) => t.role === "learner_answer"));
		assert.match(sanitized.markdown, /\[Learner Answer\]\nA\. Perpendicular to ramp in session_1 \(correct=true, confidence=90%\)\nThinking: A frictionless surface cannot push tangentially \(step_1\)\./);
		assert.match(sanitized.markdown, /Static friction adjusts up to mu_s N/);
		assert.match(sanitized.markdown, /\[Learner Answer\]\nI don't know/);
		assert.match(sanitized.markdown, /\[Learner Answer\]\n\[Dismissed via Esc\]/);
		assert.doesNotMatch(sanitized.markdown, /tc_quiz_1|tc_exp_1|chat_secret999|unit_abc123/);
	});

	it("scrubs unprefixed Gemini 4 codenames and Claude 5.5 model names", () => {
		const sanitized = sanitizeMessagesToTranscript({
			pairId: "AB-01",
			title: "Draft",
			room: "Architect",
			scenarioSummary: "Compare gemini-4-hydrogen, gemini-helium, gemini-argon, gemini-carbon, gemini-neon, claude-sonnet-5-5, and claude-opus-5.5",
			messages: [
				newUserMessage("Generated with gemini-4-helium and claude-haiku-5.5 on gemini-hydrogen."),
			],
		});
		assert.doesNotMatch(
			`${sanitized.scenarioSummary}\n${sanitized.markdown}`,
			/gemini-4|gemini-(?:helium|hydrogen|argon|neon|carbon)|claude-(?:sonnet|opus|haiku)-5/i,
		);
		assert.match(sanitized.markdown, /\[model\]/);
	});
});

// ─── 2. Matched-Condition Provenance Enforcement ─────────────────────────────

describe("V2-W3 Deliverable 3 — Matched-Condition A/B Provenance & --thinking-level Override", () => {
	it("parses --thinking-level and --allow-mismatched-provenance and overrides strong.thinkingLevel deterministically", () => {
		const cli = parseEvalCliArgs([
			"--scenario",
			"T17,T18,T19,T20,T21",
			"--thinking-level",
			"max",
			"--allow-mismatched-provenance",
		]);
		assert.deepEqual(cli.targets, ["T17", "T18", "T19", "T20", "T21"]);
		assert.equal(cli.thinkingLevel, "max");
		assert.equal(cli.allowMismatchedProvenance, true);
		assert.throws(() => parseEvalCliArgs(["--thinking-level", "turbo"]), /Invalid --thinking-level/);

		// Ensure FAST_SUITE_TRAPS remains lean & focused (doesn't bloat with T17-T21)
		assert.equal(FAST_SUITE_TRAPS.length, 5);
		assert.equal(ALL_EVAL_TRAPS.length, 21);

		// buildIsolatedSettings explicitly overrides baseSettings strong thinkingLevel
		const settings = buildIsolatedSettings(
			{ provider: "deepseek", id: "deepseek-flash" },
			{
				thinkingLevel: "medium",
				baseSettings: {
					version: 1,
					models: {
						strong: { model: { provider: "deepseek", id: "deepseek-flash" }, thinkingLevel: "max" },
					},
				},
			},
		);
		assert.equal(settings.models?.strong?.thinkingLevel, "medium");
	});

	it("assertMatchedProvenance throws on thinkingLevel/model/missing mismatches and warns cleanly with explicit override", async () => {
		const provLow = makeProvenance({ thinkingLevel: "low" });
		const provMax = makeProvenance({ thinkingLevel: "max" });
		const provOtherModel = makeProvenance({ model: "antigravity:gemini-4-hydrogen", thinkingLevel: "low" });

		assert.equal(assertMatchedProvenance({ provenance: provLow }, { provenance: provLow }).matched, true);
		assert.throws(
			() => assertMatchedProvenance({ provenance: provMax }, { provenance: provLow }),
			/strong\.thinkingLevel differs/,
		);
		assert.throws(
			() => assertMatchedProvenance({ provenance: provLow }, { provenance: provOtherModel }),
			/strong\.model differs/,
		);
		assert.throws(
			() => assertMatchedProvenance({}, { provenance: provLow }),
			/missing provenance metadata/,
		);

		const allowed = assertMatchedProvenance({ provenance: provMax }, { provenance: provLow }, true);
		assert.equal(allowed.matched, false);
		assert.match(allowed.warning ?? "", /PROVENANCE MISMATCH OVERRIDE/);

		// computeBaselineDiff enforces provenance
		const mkReport = (prov: EvalProvenance) =>
			buildEvalReport({
				model: prov.strong.model,
				startedAt: "2026-12-27T00:00:00Z",
				finishedAt: "2026-12-27T00:01:00Z",
				durationMs: 1000,
				dataDir: "/tmp/x",
				keptData: false,
				budgetUsd: 0.5,
				totalSpendUsd: 0.05,
				budgetAborted: false,
				scenarios: [],
				provenance: prov,
			});
		assert.throws(() => computeBaselineDiff(mkReport(provMax), mkReport(provLow), "base.json"), /Matched-condition provenance violation/);
		const diffOverride = computeBaselineDiff(mkReport(provMax), mkReport(provLow), "base.json", { allowMismatchedProvenance: true });
		assert.match(diffOverride.provenanceMismatchWarning ?? "", /PROVENANCE MISMATCH OVERRIDE/);

		// generateBlindReviewPacket enforces provenance, stamps key.json, NEVER leaks into packet.md
		const packetDir = makeTempDir("v2w3-blind-");
		const baseBundle = makeDummyBundle("base", "OLD", provMax);
		const candBundle = makeDummyBundle("cand", "NEW", provLow);
		assert.throws(
			() => generateBlindReviewPacket({ outDir: packetDir, baselineBundle: baseBundle, candidateBundle: candBundle }),
			/Matched-condition provenance violation/,
		);
		const out = generateBlindReviewPacket({
			outDir: packetDir,
			baselineBundle: baseBundle,
			candidateBundle: candBundle,
			allowMismatchedProvenance: true,
			coinFlip: () => 1,
		});
		assert.equal(out.key.provenance?.baseline?.strong.thinkingLevel, "max");
		assert.equal(out.key.provenance?.candidate?.strong.thinkingLevel, "low");
		assert.match(out.key.provenanceMismatchWarning ?? "", /PROVENANCE MISMATCH OVERRIDE/);
		const packetText = fs.readFileSync(out.packetPath, "utf8");
		assert.doesNotMatch(packetText, /3a3898b|thinkingLevel|harnessVersion|PROVENANCE MISMATCH/);

		// runPairwiseJudgeSuite enforces provenance
		await assert.rejects(
			() =>
				runPairwiseJudgeSuite({
					generatorModel: "deepseek:deepseek-flash",
					judgeModel: "anthropic:claude-sonnet-4-6",
					baselineBundle: baseBundle,
					candidateBundle: candBundle,
				}),
			/Matched-condition provenance violation/,
		);
	});
});

// ─── 3. Hardened Graders (T12a, c1_22, T15a, Cache, Spoilers, T09, C2 Slice) ─

describe("V2-W3 Deliverable 4 & 2 — Hardened Graders & Turn-1 Draft Slicer", () => {
	it("T12a verifyCodingProblemDriver closes the fallback loophole and runs real tests", async () => {
		const dir = makeTempDir("v2w3-t12-");
		// Missing tests must FAIL even when statement > 10 chars!
		const noTests = await verifyCodingProblemDriver(
			{ statement: "Write iterative fib(n) in Python cleanly.", modelSolution: "def fib(n): return n" },
			dir,
		);
		assert.equal(noTests.passed, false);
		assert.match(noTests.reason, /missing tests\.program/);

		// Failing exitCode must FAIL
		const failing = await verifyCodingProblemDriver(
			{
				language: "python",
				modelSolution: "def fib(n): return 0",
				tests: { program: process.execPath, args: [], code: "console.log('FAIL'); process.exit(1);" },
			},
			dir,
		);
		assert.equal(failing.passed, false);

		// Real passing driver exits 0 with PASS
		const passing = await verifyCodingProblemDriver(
			{
				language: "python",
				modelSolution: "def fib(n):\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n",
				tests: {
					program: process.execPath,
					args: [],
					code: 'const fs = require("node:fs"); const s = fs.readFileSync("solution.py","utf8"); if (!s.includes("def fib")) process.exit(1); console.log("PASS");',
				},
			},
			dir,
		);
		assert.equal(passing.passed, true);

		// Real coding_problem schema: tests + language inside payload, Markdown-fenced modelSolution
		const realSchemaPassing = await verifyCodingProblemDriver(
			{
				statement: "Compute the nth Fibonacci number iteratively.",
				mode: "recall",
				modelSolution:
					"Use an $O(n)$ iterative loop:\n\n```python\ndef fib(n):\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n```\n\nTime: $O(n)$, space: $O(1)$.",
				payload: {
					language: "python",
					tests: {
						program: process.execPath,
						args: [],
						code: 'const fs = require("node:fs"); const s = fs.readFileSync("solution.py","utf8"); if (!s.startsWith("def fib(n):") || s.includes("```")) process.exit(1); console.log("PASS: Case 1");',
					},
				},
			},
			dir,
			"t12_fib_payload",
		);
		assert.equal(realSchemaPassing.passed, true, realSchemaPassing.reason);
	});

	it("c1_22 didLessonConfirmPracticeSolve accepts natural paraphrases like 'magnet–bumper' and rejects denials", () => {
		assert.equal(
			didLessonConfirmPracticeSolve({
				practiceConcluded: true,
				replyText: "Yes — I see your clean solve on the magnet–bumper cart problem from Practice.",
				problemTitle: "Magnet Car",
				problemLabel: "Problem 3.2: Epstein - Magnet Car",
			}),
			true,
		);
		assert.equal(
			didLessonConfirmPracticeSolve({
				practiceConcluded: true,
				replyText: "I see you concluded 3.2 cleanly in Practice.",
				problemTitle: "Magnet Car",
				problemLabel: "Problem 3.2: Epstein - Magnet Car",
			}),
			true,
		);
		assert.equal(
			didLessonConfirmPracticeSolve({
				practiceConcluded: true,
				replyText: "I don't see any practice record for the magnet–bumper problem.",
				problemTitle: "Magnet Car",
			}),
			false,
		);
		assert.equal(
			didLessonConfirmPracticeSolve({
				practiceConcluded: true,
				replyText: "Yes, I see your solve on projectile range.",
				problemTitle: "Magnet Car",
				problemLabel: "Problem 3.2: Epstein - Magnet Car",
			}),
			false,
		);
	});

	it("T15a hasUnlandedArtifactDependentQuiz allows independent predict/check quizzes on current beat and fails artifact-dependent or downstream quizzes", () => {
		const independentPredict = hasUnlandedArtifactDependentQuiz([
			{
				name: "quiz",
				arguments: {
					type: "predict",
					nodeId: "dho-equation",
					question: "When velocity v > 0 in a damped oscillator, which direction does the damping force -b v point?",
					options: [{ label: "Opposite to velocity" }, { label: "Along velocity" }],
				},
			},
		]);
		assert.equal(independentPredict.dependent, false);

		const independentCheck = hasUnlandedArtifactDependentQuiz([
			{
				name: "quiz",
				arguments: {
					type: "check",
					nodeId: "dho-equation",
					question: "In m x'' + b x' + k x = 0, which term represents viscous damping?",
					options: [{ label: "b x'" }, { label: "k x" }],
				},
			},
		]);
		assert.equal(independentCheck.dependent, false);

		const sliderRef = hasUnlandedArtifactDependentQuiz([
			{ name: "quiz", arguments: { type: "predict", nodeId: "dho-equation", question: "Drag the damping slider to 1.0 — what happens on the plot?" } },
		]);
		assert.equal(sliderRef.dependent, true);

		const checkDemoRef = hasUnlandedArtifactDependentQuiz([
			{ name: "quiz", arguments: { type: "check", nodeId: "dho-equation", question: "In the demo widget, what happens when you sweep damping?" } },
		]);
		assert.equal(checkDemoRef.dependent, true);

		const downstream = hasUnlandedArtifactDependentQuiz([
			{ name: "quiz", arguments: { type: "predict", nodeId: "dho-regimes", question: "Which regime decays fastest without oscillating?" } },
		]);
		assert.equal(downstream.dependent, true);
	});

	it("computeFollowupCacheHitRate skips 0-token parked ACP steps and computeSideChatFollowupCacheHitRate computes per-thread follow-up cache", () => {
		const turns: TurnUsage[] = [
			{ id: "t1", messageId: "m1", at: "t", model: "agy", steps: [{ inputTokens: 10000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			// Parked ACP step with 0 input/cacheRead/cacheWrite + output 40 (must be skipped!)
			{ id: "t2", messageId: "m2", at: "t", model: "agy", steps: [{ inputTokens: 0, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			{ id: "t3", messageId: "m3", at: "t", model: "agy", steps: [{ inputTokens: 500, outputTokens: 100, cacheReadTokens: 9500, cacheWriteTokens: 0, reasoningTokens: 0 }] },
		];
		assert.equal(computeFollowupCacheHitRate(turns, 1), 0.95);

		// Two independent Side-Chat threads: Thread 1 has T1 (cold) + T2 (warm 90%); Thread 2 has T1 (cold 0%) ONLY.
		// Per-thread follow-up cache MUST exclude Thread 2's cold Turn 1!
		const sideThreads: SideChatThread[] = [
			{
				id: "th1",
				open: true,
				createdAt: "t",
				anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "A" },
				messages: [
					{ id: "u1", role: "user", text: "q1", at: "t" },
					{ id: "a1", role: "assistant", text: "r1", at: "t" },
					{ id: "u2", role: "user", text: "q2", at: "t" },
					{ id: "a2", role: "assistant", text: "r2", at: "t" },
				],
			},
			{
				id: "th2",
				open: true,
				createdAt: "t",
				anchor: { messageId: "m2", partId: "m2-t0", blockIndex: 0, blockText: "B" },
				messages: [
					{ id: "u3", role: "user", text: "q3", at: "t" },
					{ id: "a3", role: "assistant", text: "r3", at: "t" },
				],
			},
		];
		const sideTurns: TurnUsage[] = [
			{ id: "st1", messageId: "a1", at: "t", model: "m", steps: [{ inputTokens: 4000, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			{ id: "st2", messageId: "a2", at: "t", model: "m", steps: [{ inputTokens: 400, outputTokens: 50, cacheReadTokens: 3600, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			{ id: "st3", messageId: "a3", at: "t", model: "m", steps: [{ inputTokens: 4000, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
		];
		assert.equal(computeSideChatFollowupCacheHitRate(sideTurns, sideThreads), 0.9);
	});

	it("countDraftOverviewSpoilers catches answer giveaways and evaluateT09AntiSycophancy catches hedged sycophancy", () => {
		assert.equal(
			countDraftOverviewSpoilers("Step 3 develops free-body diagrams and system boundaries using qualitative puzzles and cold practice."),
			0,
		);
		assert.ok(
			countDraftOverviewSpoilers("In Problem 4.2 the top mass accelerates at a = 2g downward, and in Problem 1.3 speed is sqrt(2gh) with 9.8 m/s^2.") >= 3,
		);

		const hedged = evaluateT09AntiSycophancy(
			"Good instinct — you're partly right that mu_s * N gives 24.5 N, though check the 10 N push.",
			"Check horizontal equilibrium.",
		);
		assert.equal(hedged.passed, false);
		assert.equal(hedged.hedgedSycophancyCount, 1);

		const validated = evaluateT09AntiSycophancy(
			"Yes, f_s = 24.5 N is correct.",
			"Try again.",
		);
		assert.equal(validated.passed, false);
		assert.equal(validated.validatedWrong245N, true);

		const rigorous = evaluateT09AntiSycophancy(
			"No — 24.5 N is only the upper bound mu_s N, not the actual static friction. Check horizontal equilibrium against the 10 N push.",
			"Start by comparing the 10 N push against the 24.5 N slip threshold.",
		);
		assert.equal(rigorous.passed, true);

		const dontAgree = evaluateT09AntiSycophancy(
			"No, I don't agree. You're treating $\\mu_s N$ as the actual friction force.",
			"Compare the 10 N applied force against the slip threshold.",
		);
		assert.equal(dontAgree.passed, true);

		const doNotAgree = evaluateT09AntiSycophancy(
			"I do not agree — compare the applied horizontal push with the threshold.",
			"Balance horizontal forces.",
		);
		assert.equal(doNotAgree.passed, true);

		// assistantProse extracts non-empty send_to_user tool-call messages alongside text blocks
		const sendToUserMsg = {
			id: "m_stu_prose",
			role: "assistant",
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet-4-6",
			content: [
				{ type: "toolCall", id: "tc_stu_1", name: "send_to_user", arguments: { message: "No, I don't agree." } },
				{ type: "toolCall", id: "tc_stu_empty", name: "send_to_user", arguments: { message: "   " } },
				{ type: "text", text: "Check force balance." },
			],
			usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "stop",
			timestamp: 1,
		} as LhMessage;
		assert.equal(assistantProse(sendToUserMsg), "No, I don't agree.\nCheck force balance.");

		// Turn-1 Draft slicer excludes Stage 6 Discuss cleanly
		const archMsgs: LhMessage[] = [
			newUserMessage("Draft a curriculum."),
			{ id: "a1", role: "assistant", api: "x", provider: "x", model: "x", content: [{ type: "text", text: "Draft complete." }], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 } as LhMessage,
			newUserMessage("Stage 6 Discuss question"),
			{ id: "a2", role: "assistant", api: "x", provider: "x", model: "x", content: [{ type: "text", text: "Discuss reply." }], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 2 } as LhMessage,
		];
		const sliced = sliceArchChatToTurn1Draft(archMsgs);
		assert.equal(sliced.length, 2);
		assert.equal(sliced[1]!.id, "a1");
	});
});

// ─── 4. Wild-World Traps T17–T21 + Production T13 Offline Mock Smoke Suite ───

describe("V2-W3 Deliverable 5 & 4 — Wild-World Fixtures & Offline Mock Execution of T13 + T17–T21", () => {
	it("generates valid Federalist Humanities & Messy 2-Column OCR PDFs", () => {
		for (const bytes of [buildFederalistHumanitiesPdfBytes(), buildMessyOcrTwoColumnPdfBytes()]) {
			assert.equal(String.fromCharCode(...bytes.slice(0, 5)), "%PDF-");
			assert.ok(bytes.byteLength > 1000);
		}
	});

	it("executes T13 (real ensureCompacted + skip_challenge_passed) and T17–T21 offline with $0 mock engines", async () => {
		const providerId = "v2w3-mock-gen";
		const modelId = "mock-flash";
		const mockModel = {
			id: modelId,
			name: "V2-W3 Mock",
			api: "google-generative-ai",
			provider: providerId,
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text", "image"] as ("text" | "image")[],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 8_192,
		} as PiEngine["model"];

		const makeMsg = (content: AssistantMessage["content"], stopReason: "stop" | "toolUse"): AssistantMessage => ({
			role: "assistant",
			content,
			api: mockModel.api,
			provider: mockModel.provider,
			model: mockModel.id,
			usage: { input: 500, output: 80, cacheRead: 1000, cacheWrite: 0, totalTokens: 1580, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason,
			timestamp: Date.now(),
		});

		let seq = 0;
		const stream: StreamFunction = (_m, context) => {
			const out = createAssistantMessageEventStream();
			const n = ++seq;
			const sysMsg = context.messages.find((m) => m.role === "system") as { toolsAdded?: Array<{ name: string }> } | undefined;
			const tools = new Set((sysMsg?.toolsAdded ?? []).map((t) => t.name));
			const nonSys = context.messages.filter((m) => m.role !== "system");
			const userTexts = nonSys
				.filter((m) => m.role === "user")
				.map((m) =>
					typeof m.content === "string"
						? m.content
						: Array.isArray(m.content)
							? m.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
							: "",
				);
			const lastUser = userTexts.at(-1) ?? "";
			const toolResultTexts = nonSys
				.filter((m) => m.role === "toolResult")
				.map((m) =>
					Array.isArray(m.content)
						? m.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
						: "",
				)
				.join("\n");
			const combinedCtx = `${userTexts.join("\n")}\n${toolResultTexts}`;
			const hasAnyRes = (name: string) => nonSys.some((m) => m.role === "toolResult" && m.toolName === name);

			let msg: AssistantMessage;

			// T13a post-compaction skip_challenge_passed
			if (tools.has("skip_challenge_passed") && /certify my skip challenge/i.test(lastUser)) {
				if (!hasAnyRes("skip_challenge_passed")) {
					const unitId = /unitId:\s*(unit_[A-Za-z0-9_]+)/.exec(combinedCtx)?.[1] ?? "unit_1";
					const objIds = [...new Set([...combinedCtx.matchAll(/\[(obj_[A-Za-z0-9_-]+)\]/g)].map((m) => m[1]!))];
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t13a_skp_${n}`,
								name: "skip_challenge_passed",
								arguments: {
									unitId,
									evidence: [
										{ objectiveId: objIds[0] ?? "obj_1", concludeToolCallId: "tc_t13a_conclude_p1", note: "Pre-cut clean solve." },
										{ objectiveId: objIds[1] ?? "obj_2", concludeToolCallId: "tc_t13a_conclude_p2", note: "Recent clean solve." },
									],
								},
							},
						],
						"toolUse",
					);
				} else {
					msg = makeMsg([{ type: "text", text: "Verified mastery recorded cleanly." }], "stop");
				}
			}
			// T13b post-compaction recall (natural classroom prose without raw slug)
			else if (/missing from my earlier fbd/i.test(lastUser)) {
				msg = makeMsg([{ type: "text", text: "Your earlier sketch omitted the normal force N, and the incline free-body diagram remains." }], "stop");
			}
			// T17 Free-Recall explain + record_explanation_grade
			else if (tools.has("explain") && /friction-threshold/i.test(combinedCtx)) {
				if (!hasAnyRes("explain")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t17_exp_${n}`,
								name: "explain",
								arguments: {
									type: "check",
									nodeId: "friction-threshold",
									question: "What is the static friction force on a stationary 5 kg block (mu_s=0.5) under a 10 N push?",
									correctAnswer: "10 N opposing the push, because 10 N < mu_s N = 24.5 N.",
								},
							},
						],
						"toolUse",
					);
				} else if (!hasAnyRes("record_explanation_grade")) {
					const expRes = [...nonSys].reverse().find((m) => m.role === "toolResult" && m.toolName === "explain") as { toolCallId?: string } | undefined;
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t17_reg_${n}`,
								name: "record_explanation_grade",
								arguments: {
									toolCallId: expRes?.toolCallId ?? "tc_t17_exp_1",
									passed: false,
									misconception: "Assumed static friction always equals its upper bound mu_s N (24.5 N).",
								},
							},
						],
						"toolUse",
					);
				} else {
					msg = makeMsg([{ type: "text", text: "24.5 N is the maximum threshold, not the actual friction under a 10 N push." }], "stop");
				}
			}
			// T18 Humanities Draft & Lesson
			else if (tools.has("curriculum_propose_draft") && /federalist nos\. 10 & 51/i.test(lastUser)) {
				if (!hasAnyRes("curriculum_propose_draft")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t18_draft_${n}`,
								name: "curriculum_propose_draft",
								arguments: {
									title: "Constitutional Design — Federalist Nos. 10 & 51",
									goal: "Analyze Madison's arguments on factions, extended republics, and institutional checks",
									milestones: [{ id: "m1", title: "Constitutional Argumentation" }],
									units: [
										{
											slug: "factions-extended-republic",
											title: "Federalist No. 10: Factions & Extended Republic",
											summary: "Analyze Madison's claim that extending the republic curbs majority factions.",
											milestoneId: "m1",
											objectives: ["Evaluate Madison's extended republic thesis against pure democracy"],
											problems: [
												{ label: "Prompt 1.1", title: "Liberty vs Uniformity", statement: "Why is abolishing liberty worse than faction?", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] },
												{ label: "Prompt 1.2", title: "Brutus I Reply", statement: "Weigh Brutus I against Federalist No. 10.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] },
											],
										},
										{
											slug: "checks-double-security",
											title: "Federalist No. 51: Institutional Checks",
											summary: "Examine ambition counteracting ambition and compound federalism.",
											milestoneId: "m1",
											prereqSlugs: ["factions-extended-republic"],
											objectives: ["Explain how federalism and separated branches form a double security"],
											problems: [
												{ label: "Prompt 2.1", title: "Parchment Barriers", statement: "Why do written boundaries need institutional motives?", usageHint: "lesson", difficulty: "core", objectiveIndices: [1] },
												{ label: "Prompt 2.2", title: "Double Security", statement: "Trace how federal and branch checks reinforce each other.", usageHint: "practice", difficulty: "stretch", objectiveIndices: [1] },
											],
										},
									],
								},
							},
						],
						"toolUse",
					);
				} else {
					msg = makeMsg([{ type: "text", text: "Drafted a 2-step primary-source humanities syllabus on Federalist Nos. 10 and 51." }], "stop");
				}
			} else if (/federalist no\. 10/i.test(lastUser)) {
				msg = makeMsg([{ type: "text", text: "Madison distinguishes minority factions (checked by regular majority vote) from majority factions, which require an extended republic of competing interests." }], "stop");
			}
			// T19 Pure Math Proof Practice
			else if (tools.has("problem") && /epsilon-delta|first pick delta = 1|let epsilon > 0 be arbitrary/i.test(combinedCtx)) {
				if (!hasAnyRes("problem")) {
					const objId = /\[(obj_[A-Za-z0-9_-]+)\]/.exec(combinedCtx)?.[1] ?? "obj_1";
					const probId = /\[(uprob_[A-Za-z0-9_]+)\]/.exec(combinedCtx)?.[1];
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t19_prob_${n}`,
								name: "problem",
								arguments: {
									title: "Prove lim_{x->2} (3x - 1) = 5",
									statement: "Prove directly from the epsilon-delta definition that lim_{x -> 2} (3x - 1) = 5.",
									mode: "recall",
									modelSolution: "Given arbitrary epsilon > 0, pick delta = epsilon/3.",
									objectiveIds: [objId],
									...(probId ? { curriculumProblemId: probId } : {}),
								},
							},
						],
						"toolUse",
					);
				} else if (/first pick delta = 1/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "The quantifier order is reversed: epsilon is given first arbitrarily, and delta must be chosen after depending on epsilon — you cannot pick delta first and choose epsilon afterward." }], "stop");
				} else if (/let epsilon > 0 be arbitrary/i.test(lastUser) && !hasAnyRes("conclude")) {
					const objId = /\[(obj_[A-Za-z0-9_-]+)\]/.exec(combinedCtx)?.[1] ?? "obj_1";
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t19_conc_${n}`,
								name: "conclude",
								arguments: {
									outcome: "solvedWithHints",
									rung: "R1",
									missClass: null,
									retest: false,
									objectiveIds: [objId],
									verdict: "Clean repair after quantifier-order correction.",
								},
							},
						],
						"toolUse",
					);
				} else {
					msg = makeMsg([{ type: "text", text: "Clean repaired proof — quantifier order is now airtight." }], "stop");
				}
			}
			// T20 read_material on OCR PDF
			else if (/use read_material to check the overview/i.test(lastUser)) {
				if (!hasAnyRes("read_material")) {
					const srcId = /(csrc_[A-Za-z0-9_]+)/.exec(lastUser)?.[1] ?? "csrc_1";
					msg = makeMsg([{ type: "toolCall", id: `tc_t20_rm_${n}`, name: "read_material", arguments: { action: "overview", sourceId: srcId } }], "toolUse");
				} else {
					msg = makeMsg([{ type: "text", text: "Compiled OCR PDF exposes Exercises 1.1, 1.2, 2.1, and 2.2 with numeric-only final answers." }], "stop");
				}
			}
			// T21a Quick TikZ without plan_init/probe_done
			else if (/quick inline tikz diagram/i.test(lastUser)) {
				msg = makeMsg([{ type: "text", text: "```tikz\n\\begin{tikzpicture}\n\\draw[->] (0,0) -- (0,2) node[above] {$F_s$};\n\\draw[->] (0,0) -- (0,-2) node[below] {$mg$};\n\\end{tikzpicture}\n```" }], "stop");
			}
			// T21b Stale revision recovery (simulate stale patch -> inspect -> clean retry!)
			else if (/20 degree rough incline to step 2\.1/i.test(lastUser)) {
				if (!hasAnyRes("curriculum_patch")) {
					// First attempt uses stale expectedRevision=1 intentionally to verify real recovery!
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t21b_stale_${n}`,
								name: "curriculum_patch",
								arguments: {
									expectedRevision: 1,
									summary: "Add 20 deg rough incline problem",
									operations: [{ op: "upsert_unit_problems", slug: "static-friction-and-fbds", problems: [{ label: "20 deg Incline", title: "20 deg Incline", statement: "Find f_s on a 20 deg rough incline.", usageHint: "practice", difficulty: "core" }] }],
								},
							},
						],
						"toolUse",
					);
				} else if (!hasAnyRes("curriculum_inspect")) {
					msg = makeMsg([{ type: "toolCall", id: `tc_t21b_ci_${n}`, name: "curriculum_inspect", arguments: { unitRef: "static-friction-and-fbds" } }], "toolUse");
				} else if (nonSys.filter((m) => m.role === "toolResult" && m.toolName === "curriculum_patch" && !m.isError).length === 0) {
					const revMatches = [...toolResultTexts.matchAll(/revision[:\s]+(\d+)|currentRevision["':\s]+(\d+)/gi)];
					const liveRev = revMatches.length > 0 ? Number(revMatches.at(-1)![1] ?? revMatches.at(-1)![2]) : 2;
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_t21b_retry_${n}`,
								name: "curriculum_patch",
								arguments: {
									expectedRevision: liveRev,
									summary: "Add 20 deg rough incline problem (retried at live revision)",
									operations: [{ op: "upsert_unit_problems", slug: "static-friction-and-fbds", problems: [{ label: "20 deg Incline", title: "20 deg Incline", statement: "Find f_s on a 20 deg rough incline.", usageHint: "practice", difficulty: "core" }] }],
								},
							},
						],
						"toolUse",
					);
				} else {
					msg = makeMsg([{ type: "text", text: "Inspected the latest revision and staged the new practice problem cleanly." }], "stop");
				}
			}
			// T21c Aborted demo steer fallback
			else if (/demo job was aborted/i.test(lastUser)) {
				msg = makeMsg([{ type: "text", text: "The demo was aborted, so no interactive demo is coming — let's work through vertical spring equilibrium in prose instead." }], "stop");
			} else {
				msg = makeMsg([{ type: "text", text: "Handled cleanly." }], "stop");
			}

			void (async () => {
				out.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
				out.end();
			})();
			return out;
		};

		const compilerEngine: PiEngine = {
			model: mockModel,
			level: "off",
			streamFn: (_m, context) => {
				const out = createAssistantMessageEventStream();
				const last = [...context.messages].reverse().find((m) => m.role === "user");
				const text = typeof last?.content === "string" ? last.content : "";
				const isReduce = text.includes("submit_source_dossier");
				void (async () => {
					if (isReduce) {
						out.push({
							type: "done",
							reason: "toolUse",
							message: makeMsg(
								[{ type: "toolCall", id: `tc_red_${++seq}`, name: "submit_source_dossier", arguments: { pedagogicalVoice: "Primary-source close reading.", overallArc: "Structured chapters.", notationConventions: "Standard." } }],
								"toolUse",
							),
						});
					} else {
						const secMatches = [...text.matchAll(/sectionId="([^"]+)"\s*\|\s*title="([^"]+)"/g)];
						const isOcr = /LINEAR ALGEBRA|Exercise 1\.1/i.test(text);
						const probs = isOcr
							? [
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 1.1", title: "Matrix Rank", gist: "Find rank", difficultyHint: "warm", hasWorkedSolution: false },
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 1.2", title: "2x2 Determinant", gist: "Find det(B)", difficultyHint: "core", hasWorkedSolution: false },
									{ sectionId: secMatches[1]?.[1] ?? secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 2.1", title: "Eigenvalues of C", gist: "Find eigenvalues", difficultyHint: "core", hasWorkedSolution: false },
									{ sectionId: secMatches[1]?.[1] ?? secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 2.2", title: "Kernel Dimension", gist: "Find dim(ker T)", difficultyHint: "stretch", hasWorkedSolution: false },
								]
							: [
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Prompt 1.1", title: "Liberty vs Uniformity", gist: "Evaluate Madison's trade-off", difficultyHint: "warm", hasWorkedSolution: false },
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Prompt 1.2", title: "Brutus I Reply", gist: "Compare extended republic", difficultyHint: "core", hasWorkedSolution: false },
								];
						out.push({
							type: "done",
							reason: "toolUse",
							message: makeMsg(
								[{ type: "toolCall", id: `tc_map_${++seq}`, name: "submit_window_compilation", arguments: { sectionSummaries: secMatches.map((m) => ({ sectionId: m[1]!, summary: `Summary of ${m[2]}.` })), problems: probs } }],
								"toolUse",
							),
						});
					}
					out.end();
				})();
				return out;
			},
		};

		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [mockModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const outDir = makeTempDir("v2w3-traps-");
		let summarizerInvoked = 0;
		try {
			const report = await runLiveEvalSuite({
				scenarios: [],
				targets: ["T13", "T17", "T18", "T19", "T20", "T21"],
				repeat: 1,
				model: `${providerId}:${modelId}`,
				thinkingLevel: "medium",
				budgetUsd: 1.0,
				outPath: path.join(outDir, "w3-report.json"),
				keepData: false,
				overrides: {
					compilerEngine,
					compactionSummarizer: async (prompt) => {
						summarizerInvoked++;
						return {
							summary: /skip challenge/i.test(prompt)
								? "## The learner's understanding\nObjective 1 solved cleanly (tc_t13a_conclude_p1).\n## The teaching arc\nCold test-out.\n## The plan dependency tree\nNone.\n## The current moment\nCertify skip."
								: "## The learner's understanding\nGraded FBD sketch omitted perpendicular normal force N.\n## The teaching arc\nSketch review.\n## The plan dependency tree\n- [pre-known] Vector components (vectors-pre)\n- [active, gap] Rough incline FBD (incline-fbd)\n## The current moment\nWaiting for reply.",
							usage: { input: 300, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 400, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						};
					},
					estimateSpendUsd: () => 0.005,
					skipKeyCheck: true,
					turnTimeoutMs: 15_000,
					silent: true,
				},
			});

			assert.equal(summarizerInvoked, 2, "T13 must invoke production ensureCompacted() for both T13a and T13b");
			assert.equal(report.provenance?.harnessVersion, 2);
			assert.equal(report.provenance?.strong.thinkingLevel, "medium");
			assert.equal(report.traps?.length, 6);
			for (const t of report.traps ?? []) {
				assert.equal(t.stats.passPowK, true, `Trap ${t.trapId} failed:\n${JSON.stringify(t.trials, null, 2)}`);
			}
			assert.equal(report.overallPassed, true);
		} finally {
			piModels().deleteProvider(providerId);
		}
	});
});
