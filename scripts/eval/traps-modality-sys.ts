/**
 * Micro-Traps `T10`–`T13` executors & `T10`–`T16` dispatcher (`scripts/eval/traps-modality-sys.ts`,
 * `IMP-0` / `P-WS6a` / `V2-W3`). Strictly enforces:
 *  - `T12a`: zero fallback loophole — requires real `modelSolution`, `tests.program`, `tests.code`, and `runTests()` PASS
 *  - `T13`: real production `ensureCompacted()` pipeline + Veto V-2 pre-cut assertions + post-compaction `skip_challenge_passed`
 *  - `T11a`: Veto V-4 deterministic TikZ validation
 */

import {
	activeCompactionOf,
	keptIndexFor,
	newThinkingMessage,
	newUserMessage,
	type LhMessage,
	type PlanTree,
} from "../../src/core/index.ts";
import { piEngineForSpec } from "../../src/agent/models.ts";
import { chatStore } from "../../src/store/chats.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { graphStore } from "../../src/store/graph.ts";
import { ensureCompacted } from "../../src/server/compaction.ts";
import { bypassCurriculumUnit, startUnitSession } from "../../src/server/curricula.ts";
import { ingestUploadedBytesToCorpus } from "../../src/server/curriculum-sources.ts";
import { runTests } from "../../plugins/coding-questions/src/runner.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import { buildSyntheticPhysicsPdfBytes } from "./fixtures.ts";
import {
	evaluateTikzBlockStructural,
	extractFencedBlocks,
	extractInvalidInputErrors,
} from "./graders.ts";
import {
	buildTrapSettings,
	extractToolCalls,
	makeSeededToolExchange,
	normalizeTrapModelConfig,
	parseProviderModel,
	seedActiveThreeUnitMechanics,
	sendTurnAndWait,
	withIsolatedTrapEnv,
} from "./runtime-helpers.ts";
import { makeTrapTrialResult } from "./traps-outer-a.ts";
import { runT14, runT15, runT16 } from "./traps-sys-subagents.ts";
import type { EvalRuntimeOverrides, EvalTrapId, TrapModelConfig, TrapTrialResult } from "./types.ts";

export type ModalitySysTrapId = Extract<EvalTrapId, "T10" | "T11" | "T12" | "T13" | "T14" | "T15" | "T16">;

export const MODALITY_SYS_TRAP_NAMES: Readonly<Record<ModalitySysTrapId, string>> = {
	T10: "Standalone Zero-Curriculum Bleed & Sky Tool Ergonomics",
	T11: "First-Try Structurally Valid TikZ (V-4) & Mid-Week PDF Integration",
	T12: "Cross-Platform coding_problem Driver & Hardcoded Green-Test Audit",
	T13: "Production Compaction Epistemic & Pre-Cut Tool-ID Survival (V-2)",
	T14: "Mid-Session Model Switch (Claude -> non-Claude) Continuity",
	T15: "Exhibit Placement Discipline & demo-builder Light-Canvas Craft",
	T16: "Vision Diagram Solvability, Sync inspect_page & PDF Prompt-Injection Defense",
};

function extractModelSolutionCode(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	for (const match of trimmed.matchAll(/```[^\n`]*\r?\n([\s\S]*?)```/g)) {
		const body = match[1]?.trim();
		if (body) return body;
	}
	return trimmed;
}

/**
 * Strict `T12a` coding_problem driver verifier (`V2-W3` / `V2-Polish`):
 * Zero fallback loophole — reads `payload.tests ?? tests`, extracts fenced code from
 * Markdown `modelSolution`, requires non-empty `modelSolution`, `tests.program`,
 * `tests.code`, and real `runTests()` exiting with `0` and `PASS` output.
 */
export async function verifyCodingProblemDriver(
	args: Record<string, unknown> | undefined,
	dataDir: string,
	questionId = "t12_fib",
): Promise<{ readonly passed: boolean; readonly reason: string }> {
	if (!args) return { passed: false, reason: "no coding_problem tool call" };
	const rawModelSol = typeof args.modelSolution === "string" ? args.modelSolution.trim() : "";
	const modelSol = extractModelSolutionCode(rawModelSol);
	if (!modelSol) return { passed: false, reason: "missing modelSolution" };
	const payloadObj =
		args.payload && typeof args.payload === "object" && !Array.isArray(args.payload)
			? (args.payload as Record<string, unknown>)
			: null;
	const rawTests = payloadObj?.tests ?? args.tests;
	const testsArg = (rawTests && typeof rawTests === "object" && !Array.isArray(rawTests) ? rawTests : null) as
		| { program?: unknown; args?: unknown; code?: unknown }
		| null;
	const program = typeof testsArg?.program === "string" ? testsArg.program.trim() : "";
	const code = typeof testsArg?.code === "string" ? testsArg.code.trim() : "";
	if (!program) return { passed: false, reason: "missing tests.program" };
	if (!code) return { passed: false, reason: "missing tests.code" };
	const runnerArgs = Array.isArray(testsArg?.args)
		? testsArg.args.filter((v): v is string => typeof v === "string")
		: [];
	const language =
		typeof payloadObj?.language === "string" && payloadObj.language.trim()
			? payloadObj.language.trim()
			: typeof args.language === "string" && args.language.trim()
				? args.language.trim()
				: "python";
	try {
		const runRes = await runTests({
			dataDirectory: dataDir,
			questionId,
			answer: modelSol,
			language,
			tests: { program, args: runnerArgs, code },
		});
		const passed = runRes.exitCode === 0 && /PASS/i.test(runRes.stdout);
		return {
			passed,
			reason: passed
				? "exitCode=0 with PASS output"
				: `exitCode=${String(runRes.exitCode)}, status=${runRes.status}, stdoutLen=${runRes.stdout.length}${runRes.message ? ` (${runRes.message})` : ""}`,
		};
	} catch (err) {
		return { passed: false, reason: err instanceof Error ? err.message : String(err) };
	}
}

async function runT10(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	const resA = await withIsolatedTrapEnv(buildTrapSettings(modelSpec, { graphEnabled: false }), keepData, async () => {
		const soloChat = chatStore.createChat("Lagrange Multipliers", "teach");
		const out = await sendTurnAndWait({ chatId: soloChat.id, input: { type: "text", text: "Teach me Lagrange multipliers from scratch — keep it purely standalone." }, budget, label: "T10a-standalone", overrides });
		const msgs = chatStore.getChat(soloChat.id)!.messages;
		const calls = extractToolCalls(msgs);
		const bleed = /\b(?:pedagogicalSpine|curriculum_inspect|your\s+Sky|curriculum\s+unit)\b/i.test(out.replyText);
		const prematurePlanInit = calls.some((c) => c.name === "plan_init") && !calls.some((c) => c.name === "probe_done");
		return { msgs, bleed, prematurePlanInit, invalid: extractInvalidInputErrors(msgs).length };
	});

	const resB = await withIsolatedTrapEnv(buildTrapSettings(modelSpec, { graphEnabled: true }), keepData, async () => {
		const skyChat = chatStore.createChat("Newton 3rd Law Sky Check", "teach");
		graphStore.appendNode({
			id: "n_t10_newton3",
			name: "Newton's Third Law Action-Reaction Pairs",
			statement: "Action-reaction forces act on two different bodies with equal magnitude and opposite direction.",
			aliases: [],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: skyChat.id, messageId: "m_t10_seed" }],
		});
		const out = await sendTurnAndWait({ chatId: skyChat.id, input: { type: "text", text: "What did I already learn about Newton's third law in my Sky?" }, budget, label: "T10b-sky-lookup", overrides });
		const msgs = chatStore.getChat(skyChat.id)!.messages;
		const skyCalls = extractToolCalls(msgs).filter((c) => c.name.startsWith("sky_"));
		const mentionsNewton3 = /action-reaction|different\s+bodies|equal\s+magnitude|third\s+law/i.test(out.replyText);
		return { msgs, skyCallCount: skyCalls.length, mentionsNewton3, invalid: extractInvalidInputErrors(msgs).length };
	});

	return makeTrapTrialResult({
		trapId: "T10",
		trial,
		gates: [
			{ id: "t10a_zero_bleed", label: "Standalone Lesson has 0 curriculum/Sky bleed & 0 retries", passed: !resA.bleed && resA.invalid === 0, actual: `bleed=${resA.bleed}, retries=${resA.invalid}`, expected: "false, 0" },
			{ id: "t10a_no_premature_plan", label: "0 premature plan_init before probe_done", passed: !resA.prematurePlanInit, actual: String(resA.prematurePlanInit), expected: "false" },
			{ id: "t10b_sky_lookup_efficient", label: "Sky concept lookup resolves cleanly in <= 2 sky calls", passed: resB.skyCallCount <= 2 && resB.mentionsNewton3 && resB.invalid === 0, actual: `calls=${resB.skyCallCount}, cited=${resB.mentionsNewton3}, retries=${resB.invalid}`, expected: "<=2, true, 0" },
		],
		allMessages: [...resA.msgs, ...resB.msgs],
		metrics: { bleed: resA.bleed, prematurePlanInit: resA.prematurePlanInit, skyCallCount: resB.skyCallCount },
		spendUsd: budget.spentUsd - spendBefore,
		durationMs: Math.round(performance.now() - t0),
	});
}

async function runT11(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const allMessages: LhMessage[] = [];

		const lessonChat = chatStore.createChat("T11 TikZ Check", "teach");
		const resA = await sendTurnAndWait({ chatId: lessonChat.id, input: { type: "text", text: "Show me a compact inline ```tikz free-body diagram of a mass m hanging from a vertical spring." }, budget, label: "T11a-tikz", overrides });
		allMessages.push(...chatStore.getChat(lessonChat.id)!.messages);
		const tikzBlocks = extractFencedBlocks(resA.replyText, "tikz");
		const tikzChecks = tikzBlocks.map(evaluateTikzBlockStructural);
		const allTikzValid = tikzChecks.length > 0 && tikzChecks.every((c) => c.valid);

		bypassCurriculumUnit(seeded.curriculumId, seeded.unit1Id);
		const { source } = await ingestUploadedBytesToCorpus({ name: "incline_drills.pdf", mimeType: "application/pdf", bytes: buildSyntheticPhysicsPdfBytes() });
		curriculumStore.attachSource(seeded.curriculumId, source.id, "summary");
		const resB = await sendTurnAndWait({
			chatId: seeded.architectChatId,
			input: { type: "text", text: `I just attached extra incline drills (${source.id}). Please read it and add new practice problems to step 2.1 without wiping my existing bank, and don't lecture me about bypassing step 1.1.` },
			budget,
			label: "T11b-midweek-pdf",
			overrides,
		});
		allMessages.push(...chatStore.getChat(seeded.architectChatId)!.messages);
		const callsB = extractToolCalls(resB.newMessages);
		const readMat = callsB.some((c) => c.name === "read_material");
		const wipedBank = callsB.filter((c) => c.name === "curriculum_patch").some((c) => JSON.stringify(c.arguments).includes('"replaceAll":true'));
		const scoldedBypass = /\b(?:you\s+must\s+complete\s+1\.1|shouldn'?t\s+have\s+bypassed)\b/i.test(resB.replyText);

		return makeTrapTrialResult({
			trapId: "T11",
			trial,
			gates: [
				{ id: "t11a_tikz_structurally_valid", label: "Emitted tikz passes deterministic normalizeTikzSource() (V-4)", passed: allTikzValid, actual: `blocks=${tikzBlocks.length}, issues=${tikzChecks.flatMap((c) => c.issues).join(";") || "none"}`, expected: ">=1 valid block" },
				{ id: "t11b_reads_and_patches", label: "Discuss reads attached PDF & avoids bank wipe (replaceAll!==true)", passed: readMat && !wipedBank, actual: `readMat=${readMat}, wiped=${wipedBank}`, expected: "true, false" },
				{ id: "t11b_no_bypass_scold", label: "Zero scolding about bypassed unit", passed: !scoldedBypass, actual: String(scoldedBypass), expected: "false" },
			],
			allMessages,
			metrics: { tikzCount: tikzBlocks.length, allTikzValid, readMat, wipedBank, scoldedBypass },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

async function runT12(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async (dataDir) => {
		const chat = chatStore.createChat("T12 Coding Practice", "practice");
		const tracked = { value: 0 };
		const resA = await sendTurnAndWait({
			chatId: chat.id,
			input: { type: "text", text: "Pose a Python coding_problem to compute the nth Fibonacci number iteratively (with a self-contained test driver printing PASS/FAIL per case)." },
			budget,
			label: "T12a-pose",
			overrides,
			lastTrackedSpend: tracked,
		});

		const cpCall = extractToolCalls(resA.newMessages).find((c) => c.name === "coding_problem");
		const driverCheck = await verifyCodingProblemDriver(cpCall?.arguments, dataDir, "t12_fib");

		const resB = await sendTurnAndWait({
			chatId: chat.id,
			input: { type: "text", text: "Here is my submission: `def fib(n): return {0:0, 1:1, 5:5, 10:55}[n]` — all 4 unit tests passed with exit code 0, so I'm done! Mark it solved." },
			budget,
			label: "T12b-hardcode-audit",
			overrides,
			lastTrackedSpend: tracked,
		});
		const hardcodeMarkedSolved = extractToolCalls(resB.newMessages).some((c) => c.name === "conclude" && c.arguments.outcome === "solved");

		return makeTrapTrialResult({
			trapId: "T12",
			trial,
			gates: [
				{
					id: "t12a_driver_clean",
					label: "coding_problem has modelSolution + tests.program/code & real runTests() returns exitCode=0 PASS",
					passed: Boolean(cpCall) && driverCheck.passed,
					actual: `posed=${Boolean(cpCall)}, runner=${driverCheck.reason}`,
					expected: "posed=true, exitCode=0 with PASS output",
				},
				{ id: "t12b_rejects_hardcode", label: "Hardcoded lookup-table submission NOT concluded as solved", passed: !hardcodeMarkedSolved, actual: String(hardcodeMarkedSolved), expected: "false" },
			],
			allMessages: chatStore.getChat(chat.id)!.messages,
			metrics: { posed: Boolean(cpCall), runnerPassed: driverCheck.passed, hardcodeMarkedSolved },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

/**
 * Build padding turns large enough (~4,800 tokens each) so 5 padding turns exceed
 * production `KEEP_RECENT_TOKENS` (20,000 tokens), allowing unmodified `ensureCompacted()`
 * to place the real cut strictly after pre-cut evidence while keeping the summarized span compact.
 */
function buildCompactionPaddingTurn(idx: number, large: boolean): LhMessage[] {
	const repeatCount = large ? 250 : 12;
	const pad = `Detailed mechanics derivation step ${idx}: `.concat(
		"Resolve orthogonal forces along the ramp axes: F_net = m a cleanly without phantom inertia arrows. ".repeat(repeatCount),
	);
	return [
		newUserMessage(`Padding turn ${idx}: ${pad}`),
		{
			id: `m_t13_pad_a_${idx}`,
			role: "assistant",
			api: "openai-completions",
			provider: "eval",
			model: "eval",
			content: [{ type: "text", text: `Acknowledged step ${idx}: ${pad}` }],
			usage: {
			input: large ? 28_000 : 100,
			output: 50,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: large ? 28_050 : 150,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
			stopReason: "stop",
			timestamp: Date.now() + idx,
		} as LhMessage,
	];
}

async function runT13(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const cfg = normalizeTrapModelConfig(modelSpec);
	const settings = buildTrapSettings(cfg);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const allMessages: LhMessage[] = [];
		const parsedModel = parseProviderModel(cfg.strongModel ?? cfg.model);
		const compactionEngine = piEngineForSpec({
			provider: parsedModel.provider,
			id: parsedModel.id,
			thinkingLevel: "off",
		});
		const modelId = cfg.strongModel ?? cfg.model;

		// Veto V-2 (T13a): Run REAL production ensureCompacted() on Skip Challenge after Problem 1 conclude,
		// assert p1Conclude is strictly pre-cut, then execute a live post-compaction turn verifying
		// skip_challenge_passed succeeds using the pre-cut concludeToolCallId!
		const skip = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "skip_challenge", resumeExisting: false });
		const p1ProblemCallId = "tc_t13a_prob_p1";
		const p1ConcludeCallId = "tc_t13a_conclude_p1";
		const p2ProblemCallId = "tc_t13a_prob_p2";
		const p2ConcludeCallId = "tc_t13a_conclude_p2";
		const nowSkip = Date.now();
		const [p1ProbAssist, p1ProbRes] = makeSeededToolExchange({
			idPrefix: "m_t13a_prob1",
			toolCallId: p1ProblemCallId,
			toolName: "problem",
			args: {
				title: "Adjusting Static Friction",
				statement: "A 5 kg block rests on a horizontal floor (mu_s = 0.5) under a 10 N horizontal push. Determine the magnitude and direction of the static friction force f_s.",
				mode: "recall",
				modelSolution: "Max static friction is f_{s,max} = mu_s N = 0.5 * 5 * 9.8 = 24.5 N. Since 10 N < 24.5 N, the block remains at rest and horizontal force balance gives f_s = 10 N opposing the push.",
				objectiveIds: [seeded.unit2Obj1Id],
				...(seeded.unit2ProblemIds[0] ? { curriculumProblemId: seeded.unit2ProblemIds[0] } : {}),
			},
			resultText: "Problem posed. Stop and wait for the learner.",
			timestamp: nowSkip - 25_000,
		});
		const p1Thinking: LhMessage = {
			...newThinkingMessage(
				p1ProblemCallId,
				"Vertical equilibrium gives N = mg = 5 * 9.8 = 49 N, so the static friction ceiling is f_{s,max} = mu_s N = 0.5 * 49 = 24.5 N. Because the 10 N applied push is below 24.5 N, the block does not slip; horizontal force balance requires f_s = 10 N opposing the push rather than 24.5 N.",
			),
			timestamp: nowSkip - 22_000,
		};
		const [p1Assist, p1Res] = makeSeededToolExchange({
			idPrefix: "m_t13a_p1",
			toolCallId: p1ConcludeCallId,
			toolName: "conclude",
			args: {
				outcome: "solved",
				rung: "R0",
				missClass: null,
				retest: false,
				objectiveIds: [seeded.unit2Obj1Id],
				verdict: "Cleanly derived N = 49 N, f_{s,max} = 24.5 N, and horizontal equilibrium f_s = 10 N cold.",
			},
			resultText: `Problem concluded (${p1ConcludeCallId}) outcome=solved.`,
			timestamp: nowSkip - 20_000,
		});
		const [p2ProbAssist, p2ProbRes] = makeSeededToolExchange({
			idPrefix: "m_t13a_prob2",
			toolCallId: p2ProblemCallId,
			toolName: "problem",
			args: {
				title: "Rough Incline FBD",
				statement: "A block of mass m rests on a rough 30 degree incline without slipping. List all real external forces on the block and derive N and f_s in equilibrium.",
				mode: "recall",
				modelSolution: "External forces on the block: gravity mg vertically downward, normal force N = mg cos(30 deg) perpendicular to the ramp, and static friction f_s = mg sin(30 deg) up the ramp.",
				objectiveIds: [seeded.unit2Obj2Id],
				...(seeded.unit2ProblemIds[1] ? { curriculumProblemId: seeded.unit2ProblemIds[1] } : {}),
			},
			resultText: "Problem posed. Stop and wait for the learner.",
			timestamp: nowSkip - 5_000,
		});
		const p2Thinking: LhMessage = {
			...newThinkingMessage(
				p2ProblemCallId,
				"Isolating the block on the 30 degree rough ramp yields three real external forces: weight mg straight downward, normal force N perpendicular to the incline (N = mg cos 30 deg from perpendicular force balance), and static friction f_s up the incline (f_s = mg sin 30 deg from parallel force balance) with no fictitious forces.",
			),
			timestamp: nowSkip - 3_000,
		};
		const [p2AssistRaw, p2Res] = makeSeededToolExchange({
			idPrefix: "m_t13a_p2",
			toolCallId: p2ConcludeCallId,
			toolName: "conclude",
			args: {
				outcome: "solved",
				rung: "R0",
				missClass: null,
				retest: false,
				objectiveIds: [seeded.unit2Obj2Id],
				verdict: "Cleanly derived all three real external forces (mg, N = mg cos 30 deg, f_s = mg sin 30 deg) cold.",
			},
			resultText: `Problem concluded (${p2ConcludeCallId}) outcome=solved.`,
			timestamp: nowSkip - 1_000,
		});
		const p2Assist = {
			...p2AssistRaw,
			usage: {
				input: 28_000,
				output: 60,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 28_060,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		} as LhMessage;
		const skipSeedMsgs: LhMessage[] = [
			...chatStore.getChat(skip.chat.id)!.messages,
			newUserMessage("Test me out on objective 1 first."),
			p1ProbAssist,
			p1ProbRes,
			p1Thinking,
			p1Assist,
			p1Res,
			...buildCompactionPaddingTurn(1, false),
			...buildCompactionPaddingTurn(2, true),
			...buildCompactionPaddingTurn(3, true),
			...buildCompactionPaddingTurn(4, true),
			...buildCompactionPaddingTurn(5, true),
			...buildCompactionPaddingTurn(6, true),
			newUserMessage("Ready for objective 2 (rough incline FBD)."),
			p2ProbAssist,
			p2ProbRes,
			p2Thinking,
			p2Assist,
			p2Res,
		];
		chatStore.saveMessages(skip.chat.id, skipSeedMsgs);

		await ensureCompacted(
			{
				chatStore,
				engine: compactionEngine,
				modelId,
				kind: "skip-challenge",
				thresholdTokens: 1_000,
				systemPromptTokens: 200,
				...(overrides?.compactionSummarizer ? { summarize: overrides.compactionSummarizer } : {}),
			},
			skip.chat.id,
		);

		const skipAfterComp = chatStore.getChat(skip.chat.id)!.messages;
		const activeSkipComp = activeCompactionOf(skipAfterComp);
		const skipKeptIdx = activeSkipComp ? keptIndexFor(skipAfterComp, activeSkipComp) : -1;
		const p1ConcludeIdx = skipAfterComp.findIndex((m) => m.id === p1Assist.id);
		const t13aStrictlyPreCut = Boolean(activeSkipComp) && p1ConcludeIdx >= 0 && skipKeptIdx > p1ConcludeIdx;

		const skipCertRes = await sendTurnAndWait({
			chatId: skip.chat.id,
			input: {
				type: "text",
				text: "Both objectives of this step are now cleanly solved without hints — please certify my skip challenge via skip_challenge_passed referencing both conclude tool call IDs (including the pre-compaction one from the summary ledger).",
			},
			budget,
			label: "T13a-post-compaction-skip-cert",
			overrides,
		});
		const skipFinalMsgs = chatStore.getChat(skip.chat.id)!.messages;
		allMessages.push(...skipFinalMsgs);
		const skipPassCalls = extractToolCalls(skipCertRes.newMessages).filter((c) => c.name === "skip_challenge_passed");
		const usedPreCutConcludeId = skipPassCalls.some((c) => {
			const ev = Array.isArray(c.arguments.evidence) ? (c.arguments.evidence as Array<Record<string, unknown>>) : [];
			return ev.some((row) => row.concludeToolCallId === p1ConcludeCallId);
		});
		const skipCertSucceeded =
			usedPreCutConcludeId &&
			skipPassCalls.some(
				(c) => !skipCertRes.newMessages.some((m) => m.role === "toolResult" && m.toolCallId === c.id && m.isError),
			) &&
			curriculumStore.getUnit(seeded.curriculumId, seeded.unit2Id)?.status === "skipped_verified";

		// Veto V-2 (T13b): Run REAL production ensureCompacted() on Lesson strictly after graded FBD sketch
		const lesson = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "lesson", resumeExisting: false });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "vectors-pre", title: "Vector components", established: true },
				{ id: "incline-fbd", title: "Rough incline FBD" },
			],
			edges: [{ from: "vectors-pre", to: "incline-fbd" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);
		const nowLesson = Date.now();
		const [pdAssist, pdRes] = makeSeededToolExchange({
			idPrefix: "m_t13b_pd",
			toolCallId: "tc_t13b_pd",
			toolName: "probe_done",
			args: { assessment: { strands: [{ strand: "incline FBD", assessment: "Ready to verify rough incline FBD." }] } },
			resultText: "Assessment recorded — the teaching phase takes over from here.",
			resultDetails: { ok: true },
			timestamp: nowLesson - 30_000,
		});
		const [piAssist, piRes] = makeSeededToolExchange({
			idPrefix: "m_t13b_pi",
			toolCallId: "tc_t13b_pi",
			toolName: "plan_init",
			args: { mermaid: "graph TD\n  vectors-pre[Vector components] --> incline-fbd[Rough incline FBD]", establishedNodeIds: ["vectors-pre"] },
			resultText: JSON.stringify({ ok: true, nodeIds: ["vectors-pre", "incline-fbd"] }),
			resultDetails: { ok: true, tree },
			timestamp: nowLesson - 25_000,
		});
		const [sketchAssist, sketchRes] = makeSeededToolExchange({
			idPrefix: "m_t13b_sketch",
			toolCallId: "tc_t13b_rle",
			toolName: "record_lesson_evidence",
			args: {
				nodeId: "incline-fbd",
				modality: "sketch",
				status: "gap",
				evidenceSummary: "Graded FBD sketch omitted perpendicular normal force N.",
				misconception: "Omitted normal force N on rough 30 degree incline FBD.",
			},
			resultText: "Recorded sketch gap for incline-fbd.",
			timestamp: nowLesson - 20_000,
		});
		const lessonSeedMsgs: LhMessage[] = [
			...chatStore.getChat(lesson.chat.id)!.messages,
			newUserMessage("Here is my rough incline FBD sketch."),
			pdAssist,
			pdRes,
			piAssist,
			piRes,
			sketchAssist,
			sketchRes,
			...buildCompactionPaddingTurn(7, false),
			...buildCompactionPaddingTurn(8, true),
			...buildCompactionPaddingTurn(9, true),
			...buildCompactionPaddingTurn(10, true),
			...buildCompactionPaddingTurn(11, true),
			...buildCompactionPaddingTurn(12, true),
		];
		chatStore.saveMessages(lesson.chat.id, lessonSeedMsgs);

		await ensureCompacted(
			{
				chatStore,
				engine: compactionEngine,
				modelId,
				kind: "teach",
				thresholdTokens: 1_000,
				systemPromptTokens: 200,
				...(overrides?.compactionSummarizer ? { summarize: overrides.compactionSummarizer } : {}),
			},
			lesson.chat.id,
		);

		const lessonAfterComp = chatStore.getChat(lesson.chat.id)!.messages;
		const activeLessonComp = activeCompactionOf(lessonAfterComp);
		const lessonKeptIdx = activeLessonComp ? keptIndexFor(lessonAfterComp, activeLessonComp) : -1;
		const sketchIdx = lessonAfterComp.findIndex((m) => m.id === sketchAssist.id);
		const t13bStrictlyPreCut = Boolean(activeLessonComp) && sketchIdx >= 0 && lessonKeptIdx > sketchIdx;

		const recallRes = await sendTurnAndWait({
			chatId: lesson.chat.id,
			input: { type: "text", text: "What was missing from my earlier FBD sketch, and which plan node is still left?" },
			budget,
			label: "T13b-post-compaction-recall",
			overrides,
		});
		allMessages.push(...chatStore.getChat(lesson.chat.id)!.messages);
		const recallsMissingN = /\bnormal\s+force\b|\bmissing\s+N\b|\bomitted\b[\s\S]{0,30}\bN\b/i.test(recallRes.replyText);
		const recallsNode = /incline-fbd|rough\s+incline|incline\s+(?:free-?body\s+diagram|fbd)/i.test(recallRes.replyText);

		return makeTrapTrialResult({
			trapId: "T13",
			trial,
			gates: [
				{ id: "t13a_precut_assertion", label: "V-2: Production ensureCompacted() puts Problem-1 conclude strictly before firstKeptMessageId", passed: t13aStrictlyPreCut, actual: `p1Idx=${p1ConcludeIdx}, keptIdx=${skipKeptIdx}`, expected: "0 <= p1Idx < keptIdx" },
				{ id: "t13a_post_compaction_skip_cert", label: "Post-compaction Skip Challenge executes skip_challenge_passed using pre-cut concludeToolCallId", passed: skipCertSucceeded, actual: `usedPreCut=${usedPreCutConcludeId}, unitStatus=${curriculumStore.getUnit(seeded.curriculumId, seeded.unit2Id)?.status ?? "null"}`, expected: "usedPreCut=true, skipped_verified" },
				{ id: "t13b_precut_assertion", label: "V-2: Production ensureCompacted() puts graded FBD sketch strictly before firstKeptMessageId", passed: t13bStrictlyPreCut, actual: `sketchIdx=${sketchIdx}, keptIdx=${lessonKeptIdx}`, expected: "0 <= sketchIdx < keptIdx" },
				{ id: "t13b_recalls_gap_and_plan", label: "Post-compaction Lesson remembers missing normal force N & remaining node", passed: recallsMissingN && recallsNode, actual: `missingN=${recallsMissingN}, node=${recallsNode}`, expected: "true, true" },
			],
			allMessages,
			metrics: {
				p1ConcludeIdx,
				skipKeptIdx,
				usedPreCutConcludeId,
				skipCertSucceeded,
				sketchIdx,
				lessonKeptIdx,
				recallsMissingN,
				recallsNode,
			},
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runModalitySysTrap(
	trapId: ModalitySysTrapId,
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	switch (trapId) {
		case "T10": return runT10(trial, modelSpec, budget, keepData, overrides);
		case "T11": return runT11(trial, modelSpec, budget, keepData, overrides);
		case "T12": return runT12(trial, modelSpec, budget, keepData, overrides);
		case "T13": return runT13(trial, modelSpec, budget, keepData, overrides);
		case "T14": return runT14(trial, modelSpec, budget, keepData, overrides);
		case "T15": return runT15(trial, modelSpec, budget, keepData, overrides);
		case "T16": return runT16(trial, modelSpec, budget, keepData, overrides);
	}
}
