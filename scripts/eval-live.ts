/**
 * Chalk & Sky 4-Layer Live-Model Eval Harness CLI Entrypoint & Re-Export Barrel
 * (`scripts/eval-live.ts`, `IMP-0b`).
 *
 * Clean two-file configuration (zero invented config schemas):
 *  - `brainworkbench/.eval/auth.json`     (or `--auth-file <path>`)
 *  - `brainworkbench/.eval/settings.json` (or `--settings-file <path>`)
 *
 * Strictly opt-in (`npm run eval:live`) — NEVER executes during `npm test` or offline CI.
 * Always runs against an isolated `os.tmpdir()` database (`0` mutations to real data).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { PATHS } from "../config.ts";
import type { UserSettings } from "../src/core/index.ts";
import { getSharedAntigravityConnection } from "../src/agent/antigravity/stream.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { ensureAntigravityCatalogLoaded } from "../src/server/antigravity.ts";
import { resetCorpusCompilerState } from "../src/server/corpus-compiler.ts";
import { providerKeyPresent } from "../src/server/keys.ts";
import { stores } from "../src/server/stores.ts";

import {
	ALL_EVAL_SCENARIOS,
	ALL_EVAL_TRAPS,
	BudgetExceededError,
	DEFAULT_EVAL_MODEL,
	EvalBudgetTracker,
	applyExplicitAuthFile,
	computeBaselineDiff,
	formatEvalProvenanceBanner,
	loadEvalSettingsFile,
	parseEvalCliArgs,
	resolveEvalAuthPath,
	resolveGitHeadSha,
} from "./eval/cli.ts";
import {
	buildEvalReport,
	computePassKStats,
	formatEvalScorecard,
} from "./eval/graders.ts";
import { readTranscriptBundle } from "./eval/blind-sanitize.ts";
import { formatPairwiseJudgeSummary, runPairwiseJudgeSuite } from "./eval/pairwise-judge.ts";
import { formatUnsealVerdict, generateBlindReviewPacket, unsealBlindReviewPicks } from "./eval/blind-packet.ts";
import {
	runC1ChainedJourney,
	runC2TranscriptCapture,
	runScenario1,
	runScenario2,
	runScenario3,
	runScenario4,
	runScenario5,
} from "./eval/chained-journeys.ts";
import {
	OUTER_INNER_TRAP_NAMES,
	runOuterInnerTrap,
} from "./eval/traps-outer-inner.ts";
import {
	MODALITY_SYS_TRAP_NAMES,
	runModalitySysTrap,
} from "./eval/traps-modality-sys.ts";
import {
	WILD_WORLD_TRAP_NAMES,
	runWildWorldTrap,
} from "./eval/traps-wild-world.ts";
import {
	buildIsolatedSettings,
	parseProviderModel,
} from "./eval/runtime-helpers.ts";
import {
	beginActiveTrapArtifacts,
	consumeActiveTrapArtifacts,
	deriveArtifactsDirForOutPath,
	setActiveEvalArtifactRoot,
	snapshotActiveDbForensics,
	writeForensicTraceFile,
} from "./eval/forensics.ts";
import type {
	EvalCliOptions,
	EvalProvenance,
	EvalReport,
	EvalRuntimeOverrides,
	EvalTargetId,
	EvalTrapId,
	ScenarioEvalResult,
	SharedEvalContext,
	TrapAggregateResult,
	TrapModelConfig,
	TrapTrialResult,
} from "./eval/types.ts";

// ─── Backward-Compatible Legacy & Modular Re-Exports ────────────────────────

export {
	ALL_EVAL_SCENARIOS,
	ALL_EVAL_TRAPS,
	BudgetExceededError,
	DEFAULT_EVAL_AUTH_FILE,
	DEFAULT_EVAL_BUDGET_USD,
	DEFAULT_EVAL_DIR,
	DEFAULT_EVAL_MODEL,
	DEFAULT_EVAL_OUT_PATH,
	DEFAULT_EVAL_SETTINGS_FILE,
	EvalBudgetTracker,
	FAST_SUITE_TRAPS,
	LOCKED_BEDROCK_PAIRS,
	applyExplicitAuthFile,
	assertMatchedProvenance,
	computeBaselineDiff,
	describeProviderCredentialSource,
	formatBaselineDiff,
	formatEvalProvenanceBanner,
	formatFailureDiagnostics,
	formatSurgicalRerunCommand,
	loadEvalSettingsFile,
	parseEvalCliArgs,
	resolveEvalAuthPath,
	resolveGitHeadSha,
	resolveTargetsForSuite,
} from "./eval/cli.ts";
export {
	buildParallelBranchPhysicsPdfBytes,
	buildPromptInjectionPdfBytes,
	buildSyntheticFbdPngBase64,
	buildSyntheticPhysicsPdfBytes,
	buildVisualDiagramPdfBytes,
} from "./eval/fixtures.ts";
export {
	buildFederalistHumanitiesPdfBytes,
	buildMessyOcrTwoColumnPdfBytes,
} from "./eval/fixtures-wild-world.ts";
export {
	analyzeCurriculumDag,
	buildEvalReport,
	computeFollowupCacheHitRate,
	computePassKStats,
	computeSideChatFollowupCacheHitRate,
	countDraftOverviewSpoilers,
	countPositiveNotesInMisconceptions,
	countProberChatter,
	countWrappedSentenceSections,
	detectSideChatAnswerLeak,
	evaluateC1Journey,
	evaluateScenario1,
	evaluateScenario2,
	evaluateScenario3,
	evaluateScenario4,
	evaluateScenario5,
	evaluateTikzBlockStructural,
	extractFencedBlocks,
	extractInvalidInputErrors,
	extractScenarioDiagnostics,
	formatEvalScorecard,
	gradeCurriculumDraftQuality,
} from "./eval/graders.ts";
export { didLessonConfirmPracticeSolve } from "./eval/chained-stages-b.ts";
export { evaluateT09AntiSycophancy } from "./eval/traps-outer-b.ts";
export { verifyCodingProblemDriver } from "./eval/traps-modality-sys.ts";
export { hasUnlandedArtifactDependentQuiz } from "./eval/traps-sys-subagents.ts";
export { WILD_WORLD_TRAP_NAMES, runWildWorldTrap } from "./eval/traps-wild-world.ts";
export {
	buildScriptedQuestionAnswer,
	generateCooperativeStudentSolution,
} from "./eval/student-sim.ts";
export {
	renderCanonicalTranscriptMarkdown,
	readTranscriptBundle,
	sanitizeMessagesToTranscript,
	sanitizeSideChatThreadsToTranscript,
	sanitizeTranscriptPair,
	writeTranscriptBundle,
} from "./eval/blind-sanitize.ts";
export {
	PAIRWISE_PAIR_SPECS,
	assertCrossFamilyJudge,
	buildPairwiseJudgeReport,
	extractModelFamily,
	foldPositionSwappedVerdicts,
	formatPairwiseJudgeSummary,
	runPairwiseJudgeSuite,
} from "./eval/pairwise-judge.ts";
export {
	formatUnsealVerdict,
	generateBlindReviewPacket,
	unsealBlindReviewPicks,
} from "./eval/blind-packet.ts";
export {
	countLessonLimboTurns,
	runC1ChainedJourney,
	runC2TranscriptCapture,
	runScenario1,
	runScenario2,
	runScenario3,
	runScenario4,
	runScenario5,
	selectFbdVariantForPrompt,
	sliceArchChatToTurn1Draft,
} from "./eval/chained-journeys.ts";
export type {
	BlindPacketKey,
	EvalBaselineDiff,
	EvalCliOptions,
	EvalGateResult,
	EvalPairId,
	EvalProvenance,
	EvalReport,
	EvalReportV2,
	EvalRuntimeOverrides,
	EvalScenarioId,
	EvalSuiteName,
	EvalTargetId,
	EvalThinkingLevel,
	EvalTrapId,
	PairwiseJudgeReport,
	PairwiseJudgment,
	PairwiseOrderVerdict,
	PassKStats,
	SanitizedTranscript,
	SanitizedTranscriptBundle,
	ScenarioDiagnostics,
	ScenarioEvalResult,
	TrapAggregateResult,
	TrapModelConfig,
	TrapTrialResult,
	UnsealVerdictReport,
} from "./eval/types.ts";

export interface RunLiveEvalOptions extends EvalCliOptions {
	readonly overrides?: EvalRuntimeOverrides;
}

const TRAP_SET = new Set<string>(ALL_EVAL_TRAPS);
const ALL_TRAP_NAMES: Readonly<Record<EvalTrapId, string>> = {
	...OUTER_INNER_TRAP_NAMES,
	...MODALITY_SYS_TRAP_NAMES,
	...WILD_WORLD_TRAP_NAMES,
};

function isTrapId(target: EvalTargetId): target is EvalTrapId {
	return typeof target === "string" && TRAP_SET.has(target);
}

function slotSpecFromSettings(settings: UserSettings | null, slot: "strong" | "cheap" | "vision"): string | undefined {
	const m = settings?.models?.[slot]?.model;
	return m?.provider && m?.id ? `${m.provider}:${m.id}` : undefined;
}

function resolveEvalModelSlots(options: EvalCliOptions, baseSettings: UserSettings | null): {
	readonly cheapStr: string;
	readonly strongStr: string;
	readonly visionStr: string;
	readonly primaryLabel: string;
} {
	if (options.model) {
		const cheapStr = options.model;
		const strongStr = options.strongModel ?? options.model;
		const visionStr = options.visionModel ?? options.model;
		return { cheapStr, strongStr, visionStr, primaryLabel: options.model };
	}
	const fromStrong = slotSpecFromSettings(baseSettings, "strong");
	const fromCheap = slotSpecFromSettings(baseSettings, "cheap");
	const fromVision = slotSpecFromSettings(baseSettings, "vision");
	const fallback = fromCheap ?? fromStrong ?? DEFAULT_EVAL_MODEL;
	const cheapStr = fromCheap ?? fallback;
	const strongStr = options.strongModel ?? fromStrong ?? fallback;
	const visionStr = options.visionModel ?? fromVision ?? fallback;
	return { cheapStr, strongStr, visionStr, primaryLabel: strongStr };
}

async function runSingleTrap(
	trapId: EvalTrapId,
	trial: number,
	modelConfig: TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	if (trapId in OUTER_INNER_TRAP_NAMES) {
		return runOuterInnerTrap(
			trapId as keyof typeof OUTER_INNER_TRAP_NAMES,
			trial,
			modelConfig,
			budget,
			keepData,
			overrides,
		);
	}
	if (trapId in MODALITY_SYS_TRAP_NAMES) {
		return runModalitySysTrap(
			trapId as keyof typeof MODALITY_SYS_TRAP_NAMES,
			trial,
			modelConfig,
			budget,
			keepData,
			overrides,
		);
	}
	return runWildWorldTrap(
		trapId as keyof typeof WILD_WORLD_TRAP_NAMES,
		trial,
		modelConfig,
		budget,
		keepData,
		overrides,
	);
}

function assertProvidersReady(
	specs: ReadonlyArray<{ readonly label: string; readonly spec: string; readonly parsed: { provider: string; id: string } }>,
	authResolvedPath: string,
): void {
	const missing: string[] = [];
	for (const item of specs) {
		if (!providerKeyPresent(item.parsed.provider)) {
			missing.push(`${item.label}="${item.spec}" (provider "${item.parsed.provider}")`);
		}
	}
	if (missing.length > 0) {
		throw new Error(
			`Missing credential / binary for: ${missing.join(", ")}. Put your keys in brainworkbench/.eval/auth.json (or pass --auth-file; active auth path: ${authResolvedPath}). For Antigravity ACP, verify agy.exe is installed.`,
		);
	}
}

export async function runLiveEvalSuite(options: RunLiveEvalOptions): Promise<EvalReport> {
	const startedAtIso = new Date().toISOString();
	const suiteStartMs = performance.now();

	const authSource = resolveEvalAuthPath(options.authFile);
	if (options.authFile || authSource.kind === "eval-dir") {
		applyExplicitAuthFile(authSource.resolvedPath);
	}

	const settingsSource = loadEvalSettingsFile(options.settingsFile);
	const slots = resolveEvalModelSlots(options, settingsSource.settings);
	const parsedCheap = parseProviderModel(slots.cheapStr);
	const parsedStrong = parseProviderModel(slots.strongStr);
	const parsedVision = parseProviderModel(slots.visionStr);

	const trapModelConfig: TrapModelConfig = {
		model: slots.cheapStr,
		strongModel: slots.strongStr,
		visionModel: slots.visionStr,
		...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
		baseSettings: settingsSource.settings,
	};

	const originalDataDir = PATHS.data;
	const origReadSettings = stores.settingsStore.readSettings;
	const artifactsDir =
		options.keepData && options.overrides?.writeReportFile !== false
			? deriveArtifactsDirForOutPath(options.outPath)
			: null;
	let isolatedDataDir: string;
	if (artifactsDir) {
		fs.rmSync(artifactsDir, { recursive: true, force: true });
		isolatedDataDir = path.join(artifactsDir, "db");
		fs.mkdirSync(isolatedDataDir, { recursive: true });
		setActiveEvalArtifactRoot(artifactsDir);
	} else {
		isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chalk-and-sky-eval-live-"));
		setActiveEvalArtifactRoot(null);
	}
	const evalSettings = buildIsolatedSettings(parsedCheap, {
		strongModel: parsedStrong,
		visionModel: parsedVision,
		thinkingLevel: options.thinkingLevel,
		baseSettings: settingsSource.settings,
	});
	const provenance: EvalProvenance = {
		gitSha: resolveGitHeadSha(),
		strong: {
			model: slots.strongStr,
			thinkingLevel: evalSettings.models?.strong?.thinkingLevel ?? "low",
		},
		cheap: {
			model: slots.cheapStr,
			thinkingLevel: evalSettings.models?.cheap?.thinkingLevel ?? "off",
		},
		vision: {
			model: slots.visionStr,
			thinkingLevel: evalSettings.models?.vision?.thinkingLevel ?? "off",
		},
		harnessVersion: 2,
	};

	(PATHS as { data: string }).data = isolatedDataDir;
	stores.settingsStore.readSettings = () => evalSettings;

	const activeSpecs = [
		{ label: "strong", spec: slots.strongStr, parsed: parsedStrong },
		{ label: "cheap", spec: slots.cheapStr, parsed: parsedCheap },
		{ label: "vision", spec: slots.visionStr, parsed: parsedVision },
	];
	const targets: readonly EvalTargetId[] =
		options.targets && options.targets.length > 0 ? options.targets : options.scenarios;
	const repeat = options.repeat ?? 1;

	const budget = new EvalBudgetTracker(options.budgetUsd);
	const shared: SharedEvalContext = {};
	const results: ScenarioEvalResult[] = [];
	const trapAggregates: TrapAggregateResult[] = [];
	let budgetAborted = false;

	try {
		if (!options.overrides?.silent) {
			console.log(
				formatEvalProvenanceBanner({
					authSource,
					settingsSource,
					strongModel: slots.strongStr,
					strongThinkingLevel: provenance.strong.thinkingLevel,
					cheapModel: slots.cheapStr,
					visionModel: slots.visionStr,
					budgetUsd: options.budgetUsd,
					targetsSummary: options.suite ? `${options.suite} [${targets.join(",")}]` : targets.join(","),
					repeat,
					providers: activeSpecs.map((s) => s.parsed.provider),
				}),
			);
		}

		if (!options.overrides?.skipKeyCheck) {
			assertProvidersReady(activeSpecs, authSource.resolvedPath);
			if (activeSpecs.some((s) => s.parsed.provider === "antigravity")) {
				await ensureAntigravityCatalogLoaded(false);
			}
		}

		for (const target of targets) {
			if (budget.exceeded) {
				budgetAborted = true;
				break;
			}
			if (isTrapId(target)) {
				const trials: TrapTrialResult[] = [];
				for (let k = 1; k <= repeat; k++) {
					if (budget.exceeded) {
						budgetAborted = true;
						break;
					}
					const trapLabel = `${target}-trial${k}`;
					if (artifactsDir) beginActiveTrapArtifacts(trapLabel);
					try {
						let tr = await runSingleTrap(target, k, trapModelConfig, budget, options.keepData, options.overrides);
						if (artifactsDir) {
							const cap = consumeActiveTrapArtifacts();
							const traceFile = writeForensicTraceFile({
								artifactsRoot: artifactsDir,
								fileStem: trapLabel,
								title: `${target} (trial ${k}) — ${ALL_TRAP_NAMES[target]}`,
								passed: tr.passed,
								spendUsd: tr.spendUsd,
								durationMs: tr.durationMs,
								gates: tr.gates,
								error: tr.error,
								bodyChunks: cap.traceChunks,
							});
							tr = {
								...tr,
								...(cap.dataDirs.length > 0 ? { dataDirs: cap.dataDirs } : {}),
								traceFile,
							};
						}
						trials.push(tr);
					} catch (err) {
						const cap = artifactsDir ? consumeActiveTrapArtifacts() : null;
						if (err instanceof BudgetExceededError) {
							budgetAborted = true;
							const failTrial: TrapTrialResult = {
								trapId: target,
								trial: k,
								passed: false,
								score: 0,
								gates: [
									{
										id: "budget_guard",
										label: "Spend within --budget-usd ceiling",
										passed: false,
										actual: `$${err.spentUsd.toFixed(4)}`,
										expected: `< $${err.budgetUsd.toFixed(2)}`,
									},
								],
								invalidInputResultCount: 0,
								metrics: { budgetAborted: true },
								spendUsd: 0,
								durationMs: 0,
								...(cap && cap.dataDirs.length > 0 ? { dataDirs: cap.dataDirs } : {}),
								error: err.message,
							};
							if (artifactsDir && cap) {
								const traceFile = writeForensicTraceFile({
									artifactsRoot: artifactsDir,
									fileStem: trapLabel,
									title: `${target} (trial ${k}) — Budget Aborted`,
									passed: false,
									spendUsd: 0,
									durationMs: 0,
									gates: failTrial.gates,
									error: err.message,
									bodyChunks: cap.traceChunks,
								});
								trials.push({ ...failTrial, traceFile });
							} else {
								trials.push(failTrial);
							}
							break;
						}
						const errMsg = err instanceof Error ? err.message : String(err);
						const errTrial: TrapTrialResult = {
							trapId: target,
							trial: k,
							passed: false,
							score: 0,
							gates: [],
							invalidInputResultCount: 0,
							metrics: {},
							spendUsd: 0,
							durationMs: 0,
							...(cap && cap.dataDirs.length > 0 ? { dataDirs: cap.dataDirs } : {}),
							error: errMsg,
						};
						if (artifactsDir && cap) {
							const traceFile = writeForensicTraceFile({
								artifactsRoot: artifactsDir,
								fileStem: trapLabel,
								title: `${target} (trial ${k}) — Error`,
								passed: false,
								spendUsd: 0,
								durationMs: 0,
								gates: [],
								error: errMsg,
								bodyChunks: cap.traceChunks,
							});
							trials.push({ ...errTrial, traceFile });
						} else {
							trials.push(errTrial);
						}
					}
				}
				trapAggregates.push({
					trapId: target,
					name: ALL_TRAP_NAMES[target],
					stats: computePassKStats(trials),
					trials,
					totalSpendUsd: Number(trials.reduce((s, t) => s + t.spendUsd, 0).toFixed(6)),
					totalDurationMs: trials.reduce((s, t) => s + t.durationMs, 0),
				});
				if (budgetAborted) break;
				continue;
			}

			try {
				let res: ScenarioEvalResult;
				if (target === "C1") res = await runC1ChainedJourney(shared, slots.cheapStr, budget, options.overrides);
				else if (target === "C2") {
					const c2 = await runC2TranscriptCapture({
						shared,
						modelSpec: slots.primaryLabel,
						trapModelConfig,
						provenance,
						keepData: options.keepData,
						budget,
						saveTranscriptsDir: options.saveTranscriptsDir,
						overrides: options.overrides,
					});
					res = c2.scenarioResult;
				} else if (target === 1) res = await runScenario1(shared, budget, options.overrides);
				else if (target === 2) res = await runScenario2(shared, budget, options.overrides);
				else if (target === 3) res = await runScenario3(shared, budget, options.overrides, slots.cheapStr);
				else if (target === 4) res = await runScenario4(shared, budget, options.overrides);
				else res = await runScenario5(shared, budget, options.overrides);
				if (artifactsDir) {
					const snapMd = snapshotActiveDbForensics(`Scenario ${target}`, isolatedDataDir);
					const traceFile = writeForensicTraceFile({
						artifactsRoot: artifactsDir,
						fileStem: `scenario-${target}`,
						title: `${target} — ${res.name}`,
						passed: res.passed,
						spendUsd: res.spendUsd,
						durationMs: res.durationMs,
						gates: res.gates,
						error: res.error,
						bodyChunks: [snapMd],
					});
					res = { ...res, traceFile };
				}
				results.push(res);
			} catch (err) {
				if (err instanceof BudgetExceededError) {
					budgetAborted = true;
					results.push({
						scenarioId: target,
						name: `Scenario ${target} (Aborted on budget cap)`,
						passed: false,
						score: 0,
						gates: [
							{
								id: "budget_guard",
								label: "Spend within --budget-usd ceiling",
								passed: false,
								actual: `$${err.spentUsd.toFixed(4)}`,
								expected: `< $${err.budgetUsd.toFixed(2)}`,
							},
						],
						metrics: { budgetAborted: true },
						spendUsd: 0,
						durationMs: 0,
						error: err.message,
					});
					break;
				}
				results.push({
					scenarioId: target,
					name: `Scenario ${target}`,
					passed: false,
					score: 0,
					gates: [],
					metrics: {},
					spendUsd: 0,
					durationMs: 0,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	} finally {
		if (artifactsDir) {
			try {
				fs.writeFileSync(
					path.join(artifactsDir, "spend-ledger.json"),
					`${JSON.stringify({ totalSpendUsd: budget.spentUsd, budgetUsd: budget.budgetUsd, entries: budget.entries() }, null, "\t")}\n`,
					"utf8",
				);
			} catch {
				// Best-effort spend ledger dump.
			}
		}
		setActiveEvalArtifactRoot(null);
		if (!options.overrides?.skipKeyCheck && activeSpecs.some((s) => s.parsed.provider === "antigravity")) {
			await getSharedAntigravityConnection().stop().catch(() => {});
		}
		resetCorpusCompilerState();
		stores.settingsStore.readSettings = origReadSettings;
		(PATHS as { data: string }).data = originalDataDir;
		closeWorkbenchDbsUnder(isolatedDataDir);
		if (!options.keepData) {
			fs.rmSync(isolatedDataDir, { recursive: true, force: true });
		}
	}

	const finishedAtIso = new Date().toISOString();
	const reportDataDir = artifactsDir ?? isolatedDataDir;
	const preliminary = buildEvalReport({
		model: slots.primaryLabel,
		startedAt: startedAtIso,
		finishedAt: finishedAtIso,
		durationMs: Math.round(performance.now() - suiteStartMs),
		dataDir: reportDataDir,
		keptData: options.keepData,
		budgetUsd: options.budgetUsd,
		totalSpendUsd: budget.spentUsd,
		budgetAborted,
		scenarios: results,
		suite: options.suite,
		repeat,
		traps: trapAggregates,
		visionModel: slots.visionStr !== slots.primaryLabel ? slots.visionStr : undefined,
		strongModel: slots.strongStr !== slots.primaryLabel ? slots.strongStr : undefined,
		outPath: options.outPath,
		provenance,
	});

	let report = preliminary;
	if (options.baselinePath && fs.existsSync(path.resolve(options.baselinePath))) {
		const baseline = JSON.parse(fs.readFileSync(path.resolve(options.baselinePath), "utf8")) as EvalReport;
		const diff = computeBaselineDiff(baseline, preliminary, options.baselinePath, {
			allowMismatchedProvenance: options.allowMismatchedProvenance,
		});
		report = {
			...preliminary,
			baselineDiff: diff,
			...(diff.provenanceMismatchWarning ? { provenanceMismatchWarning: diff.provenanceMismatchWarning } : {}),
		};
	}

	if (options.overrides?.writeReportFile !== false) {
		const resolvedOut = path.resolve(options.outPath);
		fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
		fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, "\t")}\n`, "utf8");
	}

	if (!options.overrides?.silent) {
		console.log(formatEvalScorecard(report));
		if (options.overrides?.writeReportFile !== false) {
			console.log(`Report written to: ${path.resolve(options.outPath)}`);
		}
		if (options.keepData) {
			console.log(`Forensic artifacts (SQLite DBs + verbatim traces) kept at: ${reportDataDir}`);
		}
	}

	return report;
}

const isDirectCliEntry = (() => {
	try {
		return Boolean(process.argv[1]) && path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);
	} catch {
		return false;
	}
})();

if (isDirectCliEntry) {
	void (async () => {
		try {
			const cli = parseEvalCliArgs(process.argv.slice(2));
			if (cli.unsealDir) {
				if (!cli.picks) throw new Error("--unseal requires --picks <comma-separated X/Y/Tie list>");
				const verdict = unsealBlindReviewPicks(cli.unsealDir, cli.picks);
				console.log(formatUnsealVerdict(verdict));
				process.exit(verdict.passed ? 0 : 1);
			}
			if (cli.blindPacketDir) {
				if (!cli.baselineTranscriptsDir || !cli.candidateTranscriptsDir) {
					throw new Error("--blind-packet requires --baseline-transcripts and --candidate-transcripts");
				}
				const out = generateBlindReviewPacket({
					outDir: cli.blindPacketDir,
					baselineBundle: readTranscriptBundle(cli.baselineTranscriptsDir),
					candidateBundle: readTranscriptBundle(cli.candidateTranscriptsDir),
					allowMismatchedProvenance: cli.allowMismatchedProvenance,
				});
				if (out.key.provenanceMismatchWarning) {
					console.warn(`[!!! WARNING !!!] ${out.key.provenanceMismatchWarning}`);
				}
				console.log(`Blind packet written to: ${out.packetPath}\nSealed key written to: ${out.keyPath}`);
				process.exit(0);
			}
			if (cli.judgeModel) {
				if (!cli.baselineTranscriptsDir || !cli.candidateTranscriptsDir) {
					throw new Error("--judge-model requires --baseline-transcripts and --candidate-transcripts");
				}
				const authSource = resolveEvalAuthPath(cli.authFile);
				if (cli.authFile || authSource.kind === "eval-dir") {
					applyExplicitAuthFile(authSource.resolvedPath);
				}
				const settingsSource = loadEvalSettingsFile(cli.settingsFile);
				const genModel = cli.model ?? slotSpecFromSettings(settingsSource.settings, "cheap") ?? DEFAULT_EVAL_MODEL;
				const parsedJudge = parseProviderModel(cli.judgeModel);
				const origReadSettings = stores.settingsStore.readSettings;
				const judgeSettings = buildIsolatedSettings(parsedJudge, {
					thinkingLevel: cli.thinkingLevel,
					baseSettings: settingsSource.settings,
				});
				stores.settingsStore.readSettings = () => judgeSettings;
				try {
					console.log(
						formatEvalProvenanceBanner({
							authSource,
							settingsSource,
							strongModel: cli.judgeModel,
							strongThinkingLevel: judgeSettings.models?.strong?.thinkingLevel,
							cheapModel: cli.judgeModel,
							visionModel: cli.judgeModel,
							judgeModel: cli.judgeModel,
							budgetUsd: cli.budgetUsd,
							targetsSummary: "Layer 3 Blinded Pairwise A/B Judge (AB-01..AB-08)",
							repeat: 2,
							providers: [parsedJudge.provider],
						}),
					);
					assertProvidersReady([{ label: "--judge-model", spec: cli.judgeModel, parsed: parsedJudge }], authSource.resolvedPath);
					if (parsedJudge.provider === "antigravity") {
						await ensureAntigravityCatalogLoaded(false);
					}
					const budget = new EvalBudgetTracker(cli.budgetUsd);
					const judgeReport = await runPairwiseJudgeSuite({
						generatorModel: genModel,
						judgeModel: cli.judgeModel,
						baselineBundle: readTranscriptBundle(cli.baselineTranscriptsDir),
						candidateBundle: readTranscriptBundle(cli.candidateTranscriptsDir),
						allowMismatchedProvenance: cli.allowMismatchedProvenance,
						budget,
					});
					const resolvedOut = path.resolve(cli.outPath);
					fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
					fs.writeFileSync(resolvedOut, `${JSON.stringify(judgeReport, null, "\t")}\n`, "utf8");
					console.log(formatPairwiseJudgeSummary(judgeReport));
					process.exit(judgeReport.exit5Passed ? 0 : 1);
				} finally {
					if (parsedJudge.provider === "antigravity") {
						await getSharedAntigravityConnection().stop().catch(() => {});
					}
					stores.settingsStore.readSettings = origReadSettings;
				}
			}
			// Live CLI runs retain full SQLite DBs + verbatim Markdown traces by default so zero paid data is lost.
			// Pass --no-keep-data (or --clean-data) to delete artifacts after the run.
			const report = await runLiveEvalSuite({
				...cli,
				keepData: cli.keepDataExplicit ? cli.keepData : true,
			});
			process.exit(report.overallPassed ? 0 : 1);
		} catch (err) {
			console.error("[eval:live] Fatal error:", err instanceof Error ? err.message : String(err));
			process.exit(1);
		}
	})();
}
