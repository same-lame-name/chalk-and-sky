/**
 * CLI argument parser, hard spend-budget guard, Before-vs.-After diff formatter,
 * and Ruling O-3 surgical re-run helper for `scripts/eval-live.ts` (`IMP-0` / `P-WS6a`).
 */

import type {
	EvalBaselineDiff,
	EvalBaselineDiffItem,
	EvalCliOptions,
	EvalGateResult,
	EvalPairId,
	EvalProvenance,
	EvalReport,
	EvalScenarioId,
	EvalSuiteName,
	EvalTargetId,
	EvalThinkingLevel,
	EvalTrapId,
	ScenarioDiagnostics,
} from "./types.ts";

export {
	DEFAULT_EVAL_AUTH_FILE,
	DEFAULT_EVAL_DIR,
	DEFAULT_EVAL_SETTINGS_FILE,
	applyExplicitAuthFile,
	describeProviderCredentialSource,
	formatEvalProvenanceBanner,
	loadEvalSettingsFile,
	resolveEvalAuthPath,
	resolveGitHeadSha,
} from "./config-auth.ts";

export const ALL_EVAL_SCENARIOS: readonly EvalScenarioId[] = [1, 2, 3, 4, 5];

export const ALL_EVAL_TRAPS: readonly EvalTrapId[] = [
	"T01",
	"T02",
	"T03",
	"T04",
	"T05",
	"T06",
	"T07",
	"T08",
	"T09",
	"T10",
	"T11",
	"T12",
	"T13",
	"T14",
	"T15",
	"T16",
	"T17",
	"T18",
	"T19",
	"T20",
	"T21",
];

export const FAST_SUITE_TRAPS: readonly EvalTrapId[] = ["T01", "T03", "T05", "T06", "T10"];

export const LOCKED_BEDROCK_PAIRS: readonly EvalPairId[] = ["AB-03", "AB-04", "AB-06"];

export const DEFAULT_EVAL_MODEL = "deepseek:deepseek-flash";
export const DEFAULT_EVAL_BUDGET_USD = 0.5;
export const DEFAULT_EVAL_OUT_PATH = "eval-report.json";
export const DEFAULT_PASSING_AGGREGATE_SCORE = 0.85;

const VALID_SUITES = new Set<EvalSuiteName>(["fast", "traps", "core", "pedagogy", "full"]);
const VALID_TRAP_SET = new Set<string>(ALL_EVAL_TRAPS);
const VALID_THINKING_LEVELS = new Set<EvalThinkingLevel>(["off", "low", "medium", "high", "max"]);

export class BudgetExceededError extends Error {
	constructor(
		public readonly spentUsd: number,
		public readonly budgetUsd: number,
		public readonly context: string,
	) {
		super(
			`Eval spend budget exceeded during ${context}: $${spentUsd.toFixed(4)} >= ceiling $${budgetUsd.toFixed(4)}`,
		);
		this.name = "BudgetExceededError";
	}
}

export class EvalBudgetTracker {
	private totalUsd = 0;
	private readonly ledger: Array<{ readonly source: string; readonly usd: number }> = [];

	constructor(public readonly budgetUsd: number) {
		if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) {
			throw new Error(`Invalid --budget-usd: expected finite number > 0, got ${budgetUsd}`);
		}
	}

	get spentUsd(): number {
		return this.totalUsd;
	}

	get remainingUsd(): number {
		return Math.max(0, this.budgetUsd - this.totalUsd);
	}

	get exceeded(): boolean {
		return this.totalUsd >= this.budgetUsd;
	}

	entries(): ReadonlyArray<{ readonly source: string; readonly usd: number }> {
		return this.ledger;
	}

	recordSpend(usd: number, source: string): number {
		if (Number.isFinite(usd) && usd > 0) {
			this.totalUsd += usd;
			this.ledger.push({ source, usd });
		}
		return this.totalUsd;
	}

	assertWithinBudget(context: string): void {
		if (this.exceeded) {
			throw new BudgetExceededError(this.totalUsd, this.budgetUsd, context);
		}
	}
}

function validateModelSpec(val: string, flag: string): string {
	const trimmed = val.trim();
	const idx = trimmed.indexOf(":");
	if (idx <= 0 || idx === trimmed.length - 1) {
		throw new Error(`Invalid ${flag} "${val}": expected "<provider>:<id>"`);
	}
	return trimmed;
}

export function resolveTargetsForSuite(suite: EvalSuiteName): readonly EvalTargetId[] {
	switch (suite) {
		case "fast":
			return [...FAST_SUITE_TRAPS];
		case "traps":
			return [...ALL_EVAL_TRAPS];
		case "core":
			return ["C1"];
		case "pedagogy":
			return ["C2"];
		case "full":
			return ["C1", "C2", ...ALL_EVAL_TRAPS];
	}
}

function defaultBudgetForSuite(suite?: EvalSuiteName): number {
	switch (suite) {
		case "fast":
			return 0.15;
		case "core":
			return 0.35;
		case "pedagogy":
			return 0.35;
		case "traps":
			return 0.6;
		case "full":
			return 1.5;
		default:
			return DEFAULT_EVAL_BUDGET_USD;
	}
}

/**
 * Parse CLI arguments for `npm run eval:live`.
 * Preserves 100% backward compatibility with legacy `--scenario 1,2,3,4,5` flags while adding
 * full `P-WS6` Layer 2–4 flags plus deterministic `--config <path>` and `--auth-file <path>`.
 */
export function parseEvalCliArgs(argv: readonly string[]): EvalCliOptions {
	let suite: EvalSuiteName | undefined;
	let authFile: string | undefined;
	let settingsFile: string | undefined;
	let model: string | undefined;
	let visionModel: string | undefined;
	let strongModel: string | undefined;
	let thinkingLevel: EvalThinkingLevel | undefined;
	let allowMismatchedProvenance = false;
	let budgetUsd: number | undefined;
	let baselinePath: string | undefined;
	let saveTranscriptsDir: string | undefined;
	let judgeModel: string | undefined;
	let baselineTranscriptsDir: string | undefined;
	let candidateTranscriptsDir: string | undefined;
	let blindPacketDir: string | undefined;
	let unsealDir: string | undefined;
	let picks: string | undefined;
	let repeat = 1;
	let outPath = DEFAULT_EVAL_OUT_PATH;
	let keepData = false;
	let keepDataExplicit = false;

	const numericScenarios: EvalScenarioId[] = [];
	const explicitTargets: EvalTargetId[] = [];

	const nextValue = (idx: number, flag: string): string => {
		const v = argv[idx + 1];
		if (!v || v.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return v;
	};

	const readFlag = (arg: string, flag: string, iRef: { i: number }): string => {
		if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
		return nextValue(iRef.i++, flag);
	};

	const iRef = { i: 0 };
	for (; iRef.i < argv.length; iRef.i++) {
		const arg = argv[iRef.i]!;
		if (arg === "--keep-data") {
			keepData = true;
			keepDataExplicit = true;
			continue;
		}
		if (arg === "--no-keep-data" || arg === "--clean-data") {
			keepData = false;
			keepDataExplicit = true;
			continue;
		}
		if (arg === "--allow-mismatched-provenance") {
			allowMismatchedProvenance = true;
			continue;
		}
		if (arg === "--thinking-level" || arg.startsWith("--thinking-level=")) {
			const val = readFlag(arg, "--thinking-level", iRef).trim().toLowerCase();
			if (!VALID_THINKING_LEVELS.has(val as EvalThinkingLevel)) {
				throw new Error(`Invalid --thinking-level "${val}": expected off|low|medium|high|max`);
			}
			thinkingLevel = val as EvalThinkingLevel;
			continue;
		}
		if (arg === "--auth-file" || arg.startsWith("--auth-file=")) {
			authFile = readFlag(arg, "--auth-file", iRef).trim();
			if (!authFile) throw new Error("Invalid --auth-file: path must be non-empty");
			continue;
		}
		if (arg === "--settings-file" || arg.startsWith("--settings-file=")) {
			settingsFile = readFlag(arg, "--settings-file", iRef).trim();
			if (!settingsFile) throw new Error("Invalid --settings-file: path must be non-empty");
			continue;
		}
		if (arg === "--suite" || arg.startsWith("--suite=")) {
			const val = readFlag(arg, "--suite", iRef).trim().toLowerCase();
			if (!VALID_SUITES.has(val as EvalSuiteName)) {
				throw new Error(`Invalid --suite "${val}": expected fast|traps|core|pedagogy|full`);
			}
			suite = val as EvalSuiteName;
			continue;
		}
		if (arg === "--model" || arg.startsWith("--model=")) {
			model = validateModelSpec(readFlag(arg, "--model", iRef), "--model");
			continue;
		}
		if (arg === "--vision-model" || arg.startsWith("--vision-model=")) {
			visionModel = validateModelSpec(readFlag(arg, "--vision-model", iRef), "--vision-model");
			continue;
		}
		if (arg === "--strong-model" || arg.startsWith("--strong-model=")) {
			strongModel = validateModelSpec(readFlag(arg, "--strong-model", iRef), "--strong-model");
			continue;
		}
		if (arg === "--judge-model" || arg.startsWith("--judge-model=")) {
			judgeModel = validateModelSpec(readFlag(arg, "--judge-model", iRef), "--judge-model");
			continue;
		}
		if (arg === "--repeat" || arg.startsWith("--repeat=")) {
			const raw = readFlag(arg, "--repeat", iRef);
			const n = Number(raw);
			if (!Number.isInteger(n) || n < 1 || n > 5) {
				throw new Error(`Invalid --repeat "${raw}": expected integer 1..5`);
			}
			repeat = n;
			continue;
		}
		if (arg === "--scenario" || arg.startsWith("--scenario=")) {
			const val = readFlag(arg, "--scenario", iRef);
			for (const raw of val.split(",")) {
				const token = raw.trim();
				if (!token) continue;
				const upper = token.toUpperCase();
				if (upper === "C1" || upper === "C2") {
					if (!explicitTargets.includes(upper)) explicitTargets.push(upper);
					continue;
				}
				if (VALID_TRAP_SET.has(upper)) {
					const tid = upper as EvalTrapId;
					if (!explicitTargets.includes(tid)) explicitTargets.push(tid);
					continue;
				}
				const num = Number(token);
				if (Number.isInteger(num) && num >= 1 && num <= 5) {
					const sid = num as EvalScenarioId;
					if (!numericScenarios.includes(sid)) numericScenarios.push(sid);
					if (!explicitTargets.includes(sid)) explicitTargets.push(sid);
					continue;
				}
				throw new Error(`Invalid --scenario entry "${raw}": expected 1..5, C1, C2, or T01..T21`);
			}
			continue;
		}
		if (arg === "--budget-usd" || arg.startsWith("--budget-usd=")) {
			const val = readFlag(arg, "--budget-usd", iRef);
			const num = Number(val);
			if (!Number.isFinite(num) || num <= 0) {
				throw new Error(`Invalid --budget-usd "${val}": expected positive number`);
			}
			budgetUsd = num;
			continue;
		}
		if (arg === "--baseline" || arg.startsWith("--baseline=")) {
			baselinePath = readFlag(arg, "--baseline", iRef).trim();
			if (!baselinePath) throw new Error("Invalid --baseline: path must be non-empty");
			continue;
		}
		if (arg === "--save-transcripts" || arg.startsWith("--save-transcripts=")) {
			saveTranscriptsDir = readFlag(arg, "--save-transcripts", iRef).trim();
			if (!saveTranscriptsDir) throw new Error("Invalid --save-transcripts: path must be non-empty");
			continue;
		}
		if (arg === "--baseline-transcripts" || arg.startsWith("--baseline-transcripts=")) {
			baselineTranscriptsDir = readFlag(arg, "--baseline-transcripts", iRef).trim();
			if (!baselineTranscriptsDir) throw new Error("Invalid --baseline-transcripts: path must be non-empty");
			continue;
		}
		if (arg === "--candidate-transcripts" || arg.startsWith("--candidate-transcripts=")) {
			candidateTranscriptsDir = readFlag(arg, "--candidate-transcripts", iRef).trim();
			if (!candidateTranscriptsDir) throw new Error("Invalid --candidate-transcripts: path must be non-empty");
			continue;
		}
		if (arg === "--blind-packet" || arg.startsWith("--blind-packet=")) {
			blindPacketDir = readFlag(arg, "--blind-packet", iRef).trim();
			if (!blindPacketDir) throw new Error("Invalid --blind-packet: path must be non-empty");
			continue;
		}
		if (arg === "--unseal" || arg.startsWith("--unseal=")) {
			unsealDir = readFlag(arg, "--unseal", iRef).trim();
			if (!unsealDir) throw new Error("Invalid --unseal: path must be non-empty");
			continue;
		}
		if (arg === "--picks" || arg.startsWith("--picks=")) {
			picks = readFlag(arg, "--picks", iRef).trim();
			if (!picks) throw new Error("Invalid --picks: comma-separated picks required");
			continue;
		}
		if (arg === "--out" || arg.startsWith("--out=")) {
			const val = readFlag(arg, "--out", iRef).trim();
			if (!val) throw new Error("Invalid --out: path must be non-empty");
			outPath = val;
			continue;
		}
		throw new Error(`Unknown CLI argument: ${arg}`);
	}

	const resolvedTargets: readonly EvalTargetId[] =
		explicitTargets.length > 0
			? explicitTargets
			: suite
				? resolveTargetsForSuite(suite)
				: [...ALL_EVAL_SCENARIOS];

	const resolvedNumericScenarios: readonly EvalScenarioId[] =
		explicitTargets.length > 0
			? numericScenarios
			: suite
				? []
				: [...ALL_EVAL_SCENARIOS];

	return {
		...(suite ? { suite } : {}),
		scenarios: resolvedNumericScenarios,
		targets: resolvedTargets,
		repeat,
		...(authFile ? { authFile } : {}),
		...(settingsFile ? { settingsFile } : {}),
		...(model ? { model } : {}),
		...(visionModel ? { visionModel } : {}),
		...(strongModel ? { strongModel } : {}),
		...(thinkingLevel ? { thinkingLevel } : {}),
		...(allowMismatchedProvenance ? { allowMismatchedProvenance: true } : {}),
		budgetUsd: budgetUsd ?? defaultBudgetForSuite(suite),
		...(baselinePath ? { baselinePath } : {}),
		...(saveTranscriptsDir ? { saveTranscriptsDir } : {}),
		...(judgeModel ? { judgeModel } : {}),
		...(baselineTranscriptsDir ? { baselineTranscriptsDir } : {}),
		...(candidateTranscriptsDir ? { candidateTranscriptsDir } : {}),
		...(blindPacketDir ? { blindPacketDir } : {}),
		...(unsealDir ? { unsealDir } : {}),
		...(picks ? { picks } : {}),
		outPath,
		keepData,
		...(keepDataExplicit ? { keepDataExplicit: true } : {}),
	};
}

// ─── Matched-Condition A/B Provenance Guard ──────────────────────────────────

export interface ProvenanceCheckResult {
	readonly matched: boolean;
	readonly warning?: string;
}

/**
 * Enforce matched-condition A/B provenance across `strong.model` and `strong.thinkingLevel`.
 * Throws a clear error when baseline and candidate disagree (or when only one carries
 * provenance), unless `allowMismatch === true` — in which case returns a loud warning string
 * to stamp into reports & banners.
 */
export function assertMatchedProvenance(
	baseline: { readonly provenance?: EvalProvenance; readonly model?: string; readonly label?: string },
	candidate: { readonly provenance?: EvalProvenance; readonly model?: string; readonly label?: string },
	allowMismatch = false,
): ProvenanceCheckResult {
	const baseProv = baseline.provenance;
	const candProv = candidate.provenance;
	if (!baseProv && !candProv) {
		return { matched: true };
	}

	const issues: string[] = [];
	if (!baseProv || !candProv) {
		const missingSide = !baseProv ? "baseline" : "candidate";
		issues.push(`${missingSide} is missing provenance metadata (unverifiable model/thinkingLevel)`);
	} else {
		if (baseProv.strong.model !== candProv.strong.model) {
			issues.push(`strong.model differs (baseline="${baseProv.strong.model}" vs candidate="${candProv.strong.model}")`);
		}
		if (baseProv.strong.thinkingLevel !== candProv.strong.thinkingLevel) {
			issues.push(
				`strong.thinkingLevel differs (baseline="${baseProv.strong.thinkingLevel}" vs candidate="${candProv.strong.thinkingLevel}")`,
			);
		}
	}

	if (issues.length === 0) return { matched: true };

	const detail = issues.join("; ");
	if (!allowMismatch) {
		throw new Error(
			`Matched-condition provenance violation: ${detail}. Re-run under matched --model / --thinking-level, or pass --allow-mismatched-provenance to explicitly override.`,
		);
	}
	return {
		matched: false,
		warning: `PROVENANCE MISMATCH OVERRIDE (--allow-mismatched-provenance): ${detail}`,
	};
}

// ─── Before-vs.-After Baseline Diff Engine ───────────────────────────────────

export function computeBaselineDiff(
	baseline: EvalReport,
	candidate: EvalReport,
	baselinePath: string,
	opts?: { readonly allowMismatchedProvenance?: boolean },
): EvalBaselineDiff {
	const provCheck = assertMatchedProvenance(baseline, candidate, opts?.allowMismatchedProvenance);
	const baseById = new Map<string, { passed: boolean; score: number }>();
	for (const s of baseline.scenarios) {
		baseById.set(String(s.scenarioId), { passed: s.passed, score: s.score });
	}
	for (const t of baseline.traps ?? []) {
		baseById.set(t.trapId, { passed: t.stats.passPowK, score: t.stats.passRate });
	}

	const items: EvalBaselineDiffItem[] = [];
	const pushItem = (id: string, passed: boolean, score: number) => {
		const prev = baseById.get(id);
		if (!prev) {
			items.push({
				id,
				baselinePassed: null,
				candidatePassed: passed,
				baselineScore: null,
				candidateScore: score,
				deltaScore: null,
				status: "new",
			});
			return;
		}
		const delta = Number((score - prev.score).toFixed(4));
		let status: EvalBaselineDiffItem["status"] = "unchanged";
		if ((!prev.passed && passed) || delta > 0.001) status = "improved";
		else if ((prev.passed && !passed) || delta < -0.001) status = "regressed";
		items.push({
			id,
			baselinePassed: prev.passed,
			candidatePassed: passed,
			baselineScore: prev.score,
			candidateScore: score,
			deltaScore: delta,
			status,
		});
	};

	for (const s of candidate.scenarios) {
		pushItem(String(s.scenarioId), s.passed, s.score);
	}
	for (const t of candidate.traps ?? []) {
		pushItem(t.trapId, t.stats.passPowK, t.stats.passRate);
	}

	const baseInvalid = baseline.totalInvalidInputResults ?? 0;
	const candInvalid = candidate.totalInvalidInputResults ?? 0;
	return {
		baselineModel: baseline.model,
		baselinePath,
		aggregateScoreDelta: Number((candidate.aggregateScore - baseline.aggregateScore).toFixed(4)),
		spendDeltaUsd: Number((candidate.totalSpendUsd - baseline.totalSpendUsd).toFixed(6)),
		invalidInputDelta: candInvalid - baseInvalid,
		items,
		...(provCheck.warning ? { provenanceMismatchWarning: provCheck.warning } : {}),
	};
}

export function formatBaselineDiff(diff: EvalBaselineDiff): string {
	const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
	const lines: string[] = [
		"----------------------------------------------------------------------",
		...(diff.provenanceMismatchWarning ? [` [!!! WARNING !!!] ${diff.provenanceMismatchWarning}`] : []),
		` Baseline Diff vs ${diff.baselinePath} (${diff.baselineModel})`,
		` Score Delta: ${sign(Number((diff.aggregateScoreDelta * 100).toFixed(1)))}%  |  Spend Delta: ${sign(Number(diff.spendDeltaUsd.toFixed(4)))} USD  |  invalidInputResult Delta: ${sign(diff.invalidInputDelta)}`,
	];
	for (const item of diff.items) {
		const prevStr =
			item.baselinePassed === null
				? "n/a"
				: `${item.baselinePassed ? "PASS" : "FAIL"} (${((item.baselineScore ?? 0) * 100).toFixed(0)}%)`;
		const nextStr = `${item.candidatePassed ? "PASS" : "FAIL"} (${(item.candidateScore * 100).toFixed(0)}%)`;
		const tag =
			item.status === "improved"
				? "[+]"
				: item.status === "regressed"
					? "[-]"
					: item.status === "new"
						? "[*]"
						: "[=]";
		lines.push(`   ${tag} ${item.id}: ${prevStr} -> ${nextStr}`);
	}
	return lines.join("\n");
}

// ─── Ruling O-3 Surgical Re-Run Command & Failure Diagnostics ────────────────

export function formatSurgicalRerunCommand(params: {
	readonly failedIds: readonly string[];
	readonly repeat?: number;
	readonly model?: string;
	readonly visionModel?: string;
	readonly strongModel?: string;
	readonly budgetUsd?: number;
	readonly outPath?: string;
}): string {
	const unique = [...new Set(params.failedIds.map((id) => id.trim()).filter(Boolean))];
	if (unique.length === 0) return "";
	const parts: string[] = ["npm run eval:live --"];
	if (params.model) parts.push(`--model ${params.model}`);
	if (params.visionModel) parts.push(`--vision-model ${params.visionModel}`);
	if (params.strongModel) parts.push(`--strong-model ${params.strongModel}`);
	parts.push(`--scenario ${unique.join(",")}`);
	if (params.repeat && params.repeat > 1) parts.push(`--repeat ${params.repeat}`);
	if (params.budgetUsd !== undefined) parts.push(`--budget-usd ${params.budgetUsd.toFixed(2)}`);
	if (params.outPath && params.outPath !== DEFAULT_EVAL_OUT_PATH) {
		parts.push(`--out ${params.outPath}`);
	}
	return parts.join(" ");
}

export function formatFailureDiagnostics(
	entries: readonly {
		readonly id: string;
		readonly name: string;
		readonly error?: string;
		readonly failedGates: readonly EvalGateResult[];
		readonly diagnostics?: ScenarioDiagnostics;
	}[],
): string {
	if (entries.length === 0) return "";
	const lines: string[] = [
		"----------------------------------------------------------------------",
		" Failure Diagnostics (Ruling O-3)",
	];
	for (const entry of entries) {
		lines.push(` * ${entry.id} — ${entry.name}`);
		if (entry.error) lines.push(`     error: ${entry.error}`);
		for (const g of entry.failedGates) {
			lines.push(`     gate[${g.id}]: actual=${g.actual} (expected ${g.expected})`);
		}
		if (entry.diagnostics) {
			if (entry.diagnostics.lastToolCalls.length > 0) {
				lines.push(`     lastToolCalls: ${entry.diagnostics.lastToolCalls.slice(-6).join(" -> ")}`);
			}
			if (entry.diagnostics.invalidInputErrors.length > 0) {
				lines.push(
					`     invalidInputErrors (${entry.diagnostics.invalidInputErrors.length}): ${entry.diagnostics.invalidInputErrors.slice(0, 3).join(" | ")}`,
				);
			}
			if (entry.diagnostics.replyPreviews.length > 0) {
				lines.push(`     replyPreview: "${entry.diagnostics.replyPreviews[entry.diagnostics.replyPreviews.length - 1]}"`);
			}
		}
	}
	return lines.join("\n");
}
