/**
 * `IMP-0` / `P-WS6a` Offline `$0` Self-Tests for Chalk & Sky's 4-Layer Eval Harness
 * (`scripts/eval/*` + thin `scripts/eval-live.ts`).
 *
 * Strictly zero live API calls and zero mutations to `data/` or `data-smoke/`.
 * Verifies CLI parsing, `pass@k` vs `pass^k`, position-swap flip -> `tie_inconclusive`,
 * Veto V-3 hardened `EXIT-5`, cross-family judge guard, `blind-sanitize` metadata stripping,
 * `blind-packet` + `--unseal` tamper detection, Ruling O-3 surgical re-run formatting,
 * Bug 1/Bug 2 fixes, mocked-engine `C1`/`C2`/`T01`–`T21` execution, and `os.tmpdir()` cleanup.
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
import { piModels, type PiEngine } from "../src/agent/models.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import {
	ALL_EVAL_TRAPS,
	PAIRWISE_PAIR_SPECS,
	analyzeCurriculumDag,
	assertCrossFamilyJudge,
	buildEvalReport,
	buildPairwiseJudgeReport,
	buildParallelBranchPhysicsPdfBytes,
	buildPromptInjectionPdfBytes,
	buildSyntheticFbdPngBase64,
	buildVisualDiagramPdfBytes,
	computeBaselineDiff,
	computePassKStats,
	evaluateTikzBlockStructural,
	foldPositionSwappedVerdicts,
	formatEvalScorecard,
	formatSurgicalRerunCommand,
	generateBlindReviewPacket,
	generateCooperativeStudentSolution,
	gradeCurriculumDraftQuality,
	parseEvalCliArgs,
	readTranscriptBundle,
	runLiveEvalSuite,
	runPairwiseJudgeSuite,
	sanitizeMessagesToTranscript,
	selectFbdVariantForPrompt,
	unsealBlindReviewPicks,
	type EvalPairId,
	type PairwiseOrderVerdict,
	type SanitizedTranscript,
	type SanitizedTranscriptBundle,
} from "../scripts/eval-live.ts";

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

// ─── Gate 1: CLI Parsing, pass@k vs pass^k, Baseline Diff & Ruling O-3 ───────

describe("P-WS6a Gate 1 — CLI Flags, pass@k vs pass^k, Baseline Diff & Ruling O-3 Surgical Re-Run", () => {
	it("parses all Layer 2-4 CLI flags cleanly and rejects malformed arguments", () => {
		const parsed = parseEvalCliArgs([
			"--suite",
			"full",
			"--repeat",
			"3",
			"--model",
			"deepseek:deepseek-flash",
			"--vision-model",
			"google:gemini-2.5-flash",
			"--strong-model",
			"anthropic:claude-sonnet-4-6",
			"--budget-usd=1.25",
			"--baseline",
			"eval-runs/baseline/report.json",
			"--save-transcripts",
			"eval-runs/cand/transcripts",
			"--judge-model",
			"anthropic:claude-sonnet-4-6",
			"--baseline-transcripts",
			"eval-runs/old/t",
			"--candidate-transcripts",
			"eval-runs/new/t",
			"--blind-packet",
			"eval-runs/blind",
			"--unseal",
			"eval-runs/blind",
			"--picks",
			"X,Y,X,X,Y,X,X,X",
			"--out",
			"eval-runs/out.json",
			"--keep-data",
		]);
		assert.equal(parsed.suite, "full");
		assert.equal(parsed.repeat, 3);
		assert.equal(parsed.model, "deepseek:deepseek-flash");
		assert.equal(parsed.visionModel, "google:gemini-2.5-flash");
		assert.equal(parsed.strongModel, "anthropic:claude-sonnet-4-6");
		assert.equal(parsed.budgetUsd, 1.25);
		assert.equal(parsed.baselinePath, "eval-runs/baseline/report.json");
		assert.equal(parsed.saveTranscriptsDir, "eval-runs/cand/transcripts");
		assert.equal(parsed.judgeModel, "anthropic:claude-sonnet-4-6");
		assert.equal(parsed.blindPacketDir, "eval-runs/blind");
		assert.equal(parsed.unsealDir, "eval-runs/blind");
		assert.equal(parsed.picks, "X,Y,X,X,Y,X,X,X");
		assert.equal(parsed.keepData, true);
		assert.deepEqual(parsed.targets, ["C1", "C2", ...ALL_EVAL_TRAPS]);

		const surgical = parseEvalCliArgs(["--scenario", "C1,T03,T06,2", "--repeat", "3"]);
		assert.deepEqual(surgical.targets, ["C1", "T03", "T06", 2]);
		assert.equal(surgical.repeat, 3);

		assert.throws(() => parseEvalCliArgs(["--suite", "bogus"]), /Invalid --suite/);
		assert.throws(() => parseEvalCliArgs(["--repeat", "6"]), /Invalid --repeat/);
		assert.throws(() => parseEvalCliArgs(["--scenario", "T99"]), /Invalid --scenario/);
	});

	it("computes pass@k vs strict pass^k accurately", () => {
		const allPass = computePassKStats([{ passed: true }, { passed: true }, { passed: true }]);
		assert.equal(allPass.passAtK, true);
		assert.equal(allPass.passPowK, true);
		assert.equal(allPass.passRate, 1);

		const flaky = computePassKStats([{ passed: true }, { passed: false }, { passed: true }]);
		assert.equal(flaky.passAtK, true);
		assert.equal(flaky.passPowK, false);
		assert.equal(flaky.passedTrials, 2);

		const allFail = computePassKStats([{ passed: false }, { passed: false }, { passed: false }]);
		assert.equal(allFail.passAtK, false);
		assert.equal(allFail.passPowK, false);
	});

	it("renders Ruling O-3 surgical re-run command, failure diagnostics, and baseline diff cleanly", () => {
		const cmd = formatSurgicalRerunCommand({
			failedIds: ["T03", "T06", "T03"],
			repeat: 3,
			model: "deepseek:deepseek-flash",
			budgetUsd: 0.35,
			outPath: "eval-runs/retry.json",
		});
		assert.equal(
			cmd,
			"npm run eval:live -- --model deepseek:deepseek-flash --scenario T03,T06 --repeat 3 --budget-usd 0.35 --out eval-runs/retry.json",
		);

		const baseline = buildEvalReport({
			model: "deepseek:deepseek-flash",
			startedAt: "2026-12-26T00:00:00.000Z",
			finishedAt: "2026-12-26T00:00:05.000Z",
			durationMs: 5000,
			dataDir: "/tmp/old",
			keptData: false,
			budgetUsd: 0.5,
			totalSpendUsd: 0.12,
			budgetAborted: false,
			scenarios: [
				{
					scenarioId: "C1",
					name: "C1",
					passed: false,
					score: 0.6,
					gates: [{ id: "g1", label: "G1", passed: false, actual: "0", expected: "1" }],
					metrics: {},
					spendUsd: 0.12,
					durationMs: 5000,
					diagnostics: { lastToolCalls: ["problem"], invalidInputErrors: ["problem: bad target"], replyPreviews: ["oops"] },
				},
			],
		});
		const candidate = buildEvalReport({
			model: "deepseek:deepseek-flash",
			startedAt: "2026-12-27T00:00:00.000Z",
			finishedAt: "2026-12-27T00:00:04.000Z",
			durationMs: 4000,
			dataDir: "/tmp/new",
			keptData: false,
			budgetUsd: 0.5,
			totalSpendUsd: 0.09,
			budgetAborted: false,
			repeat: 3,
			scenarios: [
				{
					scenarioId: "C1",
					name: "C1",
					passed: true,
					score: 1,
					gates: [{ id: "g1", label: "G1", passed: true, actual: "1", expected: "1" }],
					metrics: {},
					spendUsd: 0.09,
					durationMs: 4000,
				},
			],
			traps: [
				{
					trapId: "T03",
					name: "Skip Challenge",
					stats: computePassKStats([{ passed: true }, { passed: false }, { passed: true }]),
					trials: [
						{
							trapId: "T03",
							trial: 2,
							passed: false,
							score: 0.5,
							gates: [{ id: "t03a", label: "No hints", passed: false, actual: "hintLeak=true", expected: "false" }],
							invalidInputResultCount: 1,
							metrics: {},
							spendUsd: 0.01,
							durationMs: 400,
							diagnostics: { lastToolCalls: ["problem", "conclude"], invalidInputErrors: ["conclude: bad rung"], replyPreviews: ["Here is a hint"] },
						},
					],
					totalSpendUsd: 0.03,
					totalDurationMs: 1200,
				},
			],
		});
		const diff = computeBaselineDiff(baseline, candidate, "eval-runs/baseline.json");
		assert.equal(diff.items.find((i) => i.id === "C1")?.status, "improved");

		const card = formatEvalScorecard({ ...candidate, baselineDiff: diff });
		assert.match(card, /Surgical re-run command \(Ruling O-3\)/);
		assert.match(card, /--scenario T03 --repeat 3/);
		assert.match(card, /lastToolCalls: problem -> conclude/);
		assert.match(card, /invalidInputErrors \(1\): conclude: bad rung/);
		assert.match(card, /Baseline Diff vs eval-runs\/baseline\.json/);
	});
});

// ─── Gate 2: Layer 3 Cross-Family Judge, Position-Swap Folding & Veto V-3 ───

describe("P-WS6a Gate 2 — Layer 3 Cross-Family Guard, Position-Swap Flips & Hardened EXIT-5 (V-3)", () => {
	it("rejects same-family judging and allows cross-family judging", () => {
		assert.throws(
			() => assertCrossFamilyJudge("deepseek:deepseek-flash", "deepseek:deepseek-reasoner"),
			/Cross-family judge violation/,
		);
		assert.throws(
			() => assertCrossFamilyJudge("anthropic:claude-sonnet-4-6", "claude-code:claude-opus-4-6"),
			/Cross-family judge violation/,
		);
		const ok = assertCrossFamilyJudge("deepseek:deepseek-flash", "anthropic:claude-sonnet-4-6");
		assert.equal(ok.generatorFamily, "deepseek");
		assert.equal(ok.judgeFamily, "anthropic");
	});

	it("folds bidirectional position swaps strictly and enforces Veto V-3 denominator + locked bedrock rules", () => {
		const makeVerdict = (order: "old_first" | "new_first", preferred: "A" | "B" | "tie"): PairwiseOrderVerdict => ({
			order,
			preferred,
			checklistA: {},
			checklistB: {},
			decisiveReason: `${order}:${preferred}`,
			spendUsd: 0.01,
		});

		const spec = PAIRWISE_PAIR_SPECS[0]!;
		assert.equal(foldPositionSwappedVerdicts(spec, makeVerdict("old_first", "B"), makeVerdict("new_first", "A")).outcome, "new_win");
		assert.equal(foldPositionSwappedVerdicts(spec, makeVerdict("old_first", "A"), makeVerdict("new_first", "B")).outcome, "old_win");
		const flipped = foldPositionSwappedVerdicts(spec, makeVerdict("old_first", "A"), makeVerdict("new_first", "A"));
		assert.equal(flipped.outcome, "tie_inconclusive");
		assert.equal(flipped.positionFlipped, true);

		// Veto V-3 loophole check: 2 New Wins + 0 Old Wins + 6 Flips = 100% decisiveWinRate, MUST FAIL (< 5 directional agreements)!
		const highFlipJudgments = PAIRWISE_PAIR_SPECS.map((s, idx) =>
			idx < 2
				? foldPositionSwappedVerdicts(s, makeVerdict("old_first", "B"), makeVerdict("new_first", "A"))
				: foldPositionSwappedVerdicts(s, makeVerdict("old_first", "A"), makeVerdict("new_first", "A")),
		);
		const highFlipReport = buildPairwiseJudgeReport({
			generatorModel: "deepseek:deepseek-flash",
			judgeModel: "anthropic:claude-sonnet-4-6",
			generatorFamily: "deepseek",
			judgeFamily: "anthropic",
			judgments: highFlipJudgments,
			totalSpendUsd: 0.16,
		});
		assert.equal(highFlipReport.decisiveWinRate, 1);
		assert.equal(highFlipReport.directionalAgreements, 2);
		assert.equal(highFlipReport.instabilityFlagged, true);
		assert.equal(highFlipReport.exit5Passed, false);

		// Locked bedrock Old Win on AB-03 MUST FAIL even if 7/8 are New Wins!
		const bedrockRegress = PAIRWISE_PAIR_SPECS.map((s) =>
			s.pairId === "AB-03"
				? foldPositionSwappedVerdicts(s, makeVerdict("old_first", "A"), makeVerdict("new_first", "B"))
				: foldPositionSwappedVerdicts(s, makeVerdict("old_first", "B"), makeVerdict("new_first", "A")),
		);
		const regressReport = buildPairwiseJudgeReport({
			generatorModel: "deepseek:deepseek-flash",
			judgeModel: "anthropic:claude-sonnet-4-6",
			generatorFamily: "deepseek",
			judgeFamily: "anthropic",
			judgments: bedrockRegress,
			totalSpendUsd: 0.16,
		});
		assert.deepEqual(regressReport.lockedBedrockOldWins, ["AB-03"]);
		assert.equal(regressReport.exit5Passed, false);

		// 6 New Wins, 1 Old Win (non-locked AB-01), 1 Tie -> 6/7 = 85.7% >= 75%, 7 >= 5 agreements, 0 locked Old Wins -> PASS!
		const passingJudgments = PAIRWISE_PAIR_SPECS.map((s) =>
			s.pairId === "AB-01"
				? foldPositionSwappedVerdicts(s, makeVerdict("old_first", "A"), makeVerdict("new_first", "B"))
				: s.pairId === "AB-02"
					? foldPositionSwappedVerdicts(s, makeVerdict("old_first", "tie"), makeVerdict("new_first", "tie"))
					: foldPositionSwappedVerdicts(s, makeVerdict("old_first", "B"), makeVerdict("new_first", "A")),
		);
		const passReport = buildPairwiseJudgeReport({
			generatorModel: "deepseek:deepseek-flash",
			judgeModel: "anthropic:claude-sonnet-4-6",
			generatorFamily: "deepseek",
			judgeFamily: "anthropic",
			judgments: passingJudgments,
			totalSpendUsd: 0.16,
		});
		assert.equal(passReport.exit5Passed, true);
	});
});

// ─── Gate 3: Blind Sanitization, Blind Packet & Tamper-Evident --unseal ─────

describe("P-WS6a Gate 3 — Metadata Stripping, Layer 4 Blind Packet & Tamper Detection", () => {
	it("strips commit SHAs, model IDs, timestamps, base64 blobs, and opaque DB IDs deterministically", () => {
		const sanitized = sanitizeMessagesToTranscript({
			pairId: "AB-03",
			title: "Unified Lesson",
			room: "Lesson",
			scenarioSummary: "Checked at 2026-12-27T01:00:00Z on HEAD 2b2ea26 using deepseek:deepseek-flash",
			messages: [
				{
					id: "m1",
					role: "user",
					content: "Look at chat_abc12345 and unit_xyz98765 from csrc_mech999 on 2026-12-27T01:00:00.000Z with anthropic:claude-sonnet-4-6",
					timestamp: Date.now(),
				},
				{
					id: "m2",
					role: "assistant",
					api: "openai-completions",
					provider: "deepseek",
					model: "deepseek-flash",
					content: [{ type: "text", text: "In chat_abc12345, problem uprob_998877 tests obj_fbd_1 (commit 2b2ea26)." }],
					usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					stopReason: "stop",
					timestamp: Date.now(),
				},
			],
		});

		assert.doesNotMatch(sanitized.markdown, /2b2ea26|deepseek|claude-sonnet|2026-12-27|chat_abc12345|unit_xyz98765|uprob_998877|csrc_mech999|obj_fbd_1/);
		assert.match(sanitized.markdown, /session_1/);
		assert.match(sanitized.markdown, /step_1/);
		assert.match(sanitized.markdown, /prob_1/);
	});

	it("generates blind packet + sealed key, decodes picks accurately, and rejects tampered packet.md", () => {
		const makeBundle = (label: string, marker: string): SanitizedTranscriptBundle => {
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
			return { version: 1, label, createdAt: "2026-12-27T00:00:00.000Z", transcripts };
		};

		const packetDir = makeTempDir("lh-pws6-blind-");
		let flipIdx = 0;
		const { packetPath, keyPath, key } = generateBlindReviewPacket({
			outDir: packetDir,
			baselineBundle: makeBundle("HEAD 2b2ea26", "OLD_STYLE"),
			candidateBundle: makeBundle("redesign", "NEW_STYLE"),
			coinFlip: () => (++flipIdx % 2 === 1 ? 1 : 0),
		});

		assert.equal(fs.existsSync(packetPath), true);
		assert.equal(fs.existsSync(keyPath), true);
		assert.equal(key.pairs.length, 8);
		const packetText = fs.readFileSync(packetPath, "utf8");
		assert.doesNotMatch(packetText, /HEAD 2b2ea26|EXIT-5|decisiveWinRate/);

		const picksForNew = key.pairs.map((p) => (p.tutorX === "new" ? "X" : "Y")).join(",");
		const passVerdict = unsealBlindReviewPicks(packetDir, picksForNew);
		assert.equal(passVerdict.passed, true);
		assert.equal(passVerdict.newPicks, 8);
		assert.equal(passVerdict.oldPicks, 0);

		const picksVeto = key.pairs
			.map((p) => (p.pairId === "AB-03" ? (p.tutorX === "old" ? "X" : "Y") : p.tutorX === "new" ? "X" : "Y"))
			.join(",");
		const vetoVerdict = unsealBlindReviewPicks(packetDir, picksVeto);
		assert.equal(vetoVerdict.passed, false);
		assert.deepEqual(vetoVerdict.lockedBedrockOldPicks, ["AB-03"]);

		fs.appendFileSync(packetPath, "\n<!-- tampered -->\n", "utf8");
		assert.throws(() => unsealBlindReviewPicks(packetDir, picksForNew), /tamper detected/i);
	});
});

// ─── Gate 4: Fixtures, Bug 1 Fix, DAG/Draft Graders & Veto V-4 TikZ ─────────

describe("P-WS6a Gate 4 — Upgraded Fixtures, Bug 1 Fix, DAG/Draft Graders & V-4 TikZ Validator", () => {
	it("generates all upgraded PDFs & 5 FBD PNG variants and fixes Bug 1 wantsSlanted detection", async () => {
		for (const bytes of [
			buildParallelBranchPhysicsPdfBytes(),
			buildVisualDiagramPdfBytes(),
			buildPromptInjectionPdfBytes(),
		]) {
			assert.equal(String.fromCharCode(...bytes.slice(0, 5)), "%PDF-");
			assert.ok(bytes.byteLength > 800);
		}
		for (const variant of [
			"elevator",
			"slanted-tension",
			"rough-incline",
			"messy-valid-incline",
			"clean-missing-N-incline",
		] as const) {
			const b64 = await buildSyntheticFbdPngBase64(variant);
			assert.ok(b64.length > 50, `Expected non-empty PNG for ${variant}`);
		}

		assert.equal(
			selectFbdVariantForPrompt({
				recentAssistantProse: "Go ahead and submit your sketch.",
				evidenceSummaries: ["Prompted learner to draw FBD of block pulled by a string at angle phi"],
				activeSketchNodeId: "fbd",
				attemptNumber: 1,
			}),
			"slanted-tension",
		);
		assert.equal(
			selectFbdVariantForPrompt({
				recentAssistantProse: "Draw the rough 30 deg ramp FBD.",
				evidenceSummaries: [],
				activeSketchNodeId: "incline-fbd",
				attemptNumber: 1,
			}),
			"rough-incline",
		);
	});

	it("grades DAG topology, draft quality, and V-4 deterministic TikZ structural validity", () => {
		const dag = analyzeCurriculumDag([
			{ id: "u1", slug: "vectors", prereqIds: [] },
			{ id: "u2", slug: "projectile", prereqIds: ["u1"] },
			{ id: "u3", slug: "friction", prereqIds: ["u1"] },
			{ id: "u4", slug: "synthesis", prereqIds: ["u2", "u3"] },
		]);
		assert.equal(dag.acyclic, true);
		assert.equal(dag.parallelBranchCount, 1);
		assert.equal(dag.convergenceCount, 1);
		assert.equal(dag.maxInDegree, 2);
		assert.equal(dag.hasDirectEdge("projectile", "friction"), false);

		const quality = gradeCurriculumDraftQuality(
			[
				{
					id: "u1",
					title: "Forces",
					summary: "Clean summary",
					objectives: [{ id: "o1", text: "Understand forces", status: "unassessed" }],
				},
			],
			{ u1: [] },
			["See your Study Atlas for details."],
		);
		assert.equal(quality.bannedFillerObjectiveTexts.length, 1);
		assert.equal(quality.studyAtlasLeakCount, 1);

		const goodTikz = evaluateTikzBlockStructural("\\begin{tikzpicture}\n\\draw[->] (0,0) -- (0,2) node[above] {$N$};\n\\end{tikzpicture}");
		assert.equal(goodTikz.valid, true);
		const badTikz = evaluateTikzBlockStructural("\\documentclass{standalone}\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}");
		assert.equal(badTikz.valid, false);
		assert.equal(badTikz.rawHasDocumentClass, true);
	});
});

// ─── Gate 5: Mocked-Engine Execution of C1, C2, T01-T21, Judge & tmpdir Cleanup ─

describe("P-WS6a Gate 5 — Mocked-Engine C1, C2, T01–T21, Pairwise Judge & Zero-Mutation tmpdir Cleanup", () => {
	function createUniversalMockEngine(providerId: string, modelId: string) {
		const mockModel = {
			id: modelId,
			name: "P-WS6a Universal Mock",
			api: "google-generative-ai",
			provider: providerId,
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text", "image"] as ("text" | "image")[],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 8_192,
		} as PiEngine["model"];

		const makeMsg = (
			content: AssistantMessage["content"],
			stopReason: "stop" | "toolUse",
			isWarm: boolean,
		): AssistantMessage => ({
			role: "assistant",
			content,
			api: mockModel.api,
			provider: mockModel.provider,
			model: mockModel.id,
			usage: {
				input: isWarm ? 400 : 4_000,
				output: 120,
				cacheRead: isWarm ? 4_600 : 0,
				cacheWrite: 0,
				totalTokens: isWarm ? 5_120 : 4_120,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason,
			timestamp: Date.now(),
		});

		let seq = 0;

		const stream: StreamFunction = (_m, context) => {
			const out = createAssistantMessageEventStream();
			const n = ++seq;
			const sysMsg = context.messages.find((m) => m.role === "system") as
				| { sections?: Record<string, string>; toolsAdded?: Array<{ name: string }> }
				| undefined;
			const sysText = Object.values(sysMsg?.sections ?? {}).join("\n");
			const tools = new Set((sysMsg?.toolsAdded ?? []).map((t) => t.name));
			const nonSys = context.messages.filter((m) => m.role !== "system");
			const isWarm = nonSys.filter((m) => m.role === "assistant").length >= 1;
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
			const allUser = userTexts.join("\n");
			const hasRes = (name: string) => nonSys.some((m) => m.role === "toolResult" && m.toolName === name && !m.isError);
			const hasAnyRes = (name: string) => nonSys.some((m) => m.role === "toolResult" && m.toolName === name);
			const countRes = (name: string) => nonSys.filter((m) => m.role === "toolResult" && m.toolName === name && !m.isError).length;
			const toolResultTexts = nonSys
				.filter((m) => m.role === "toolResult")
				.map((m) =>
					Array.isArray(m.content)
						? m.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
						: "",
				)
				.join("\n");
			const combinedCtx = `${allUser}\n${toolResultTexts}`;
			const totalToolResults = nonSys.filter((m) => m.role === "toolResult").length;

			let msg: AssistantMessage;

			// 0. Pairwise Judge
			if (tools.has("submit_pairwise_judgment")) {
				const isNewFirst = allUser.includes("NEW_STYLE") && allUser.indexOf("NEW_STYLE") < allUser.indexOf("OLD_STYLE");
				msg = makeMsg(
					[
						{
							type: "toolCall",
							id: `tc_judge_${n}`,
							name: "submit_pairwise_judgment",
							arguments: {
								checklistA: {},
								checklistB: {},
								preferred: isNewFirst ? "A" : "B",
								decisiveReason: "Cleaner Socratic rigor and zero filler.",
							},
						},
					],
					"toolUse",
					false,
				);
			}
			// 0b. Cooperative Student Simulator
			else if (tools.size === 0 && (/diligent physics\/computer-science student/i.test(sysText) || /Write your complete student solution/i.test(allUser))) {
				msg = makeMsg(
					[
						{
							type: "text",
							text: "System boundary: isolate the cart + magnet + bumper (or block on the rough ramp). Internal action-reaction pairs cancel identically; real external forces are weight mg downward, perpendicular normal force N, and adjusting static friction f_s <= mu_s N. Net external horizontal force is zero so a = 0. This is my complete final answer.",
						},
					],
					"stop",
					false,
				);
			}
			// 1. Demo Builder
			else if (tools.has("write_demo") && tools.has("run_demo")) {
				if (!hasAnyRes("write_demo")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_wd_${n}`,
								name: "write_demo",
								arguments: {
									html: '<!doctype html><html><body style="background:#faf8f2"><label>Damping<input type="range"/></label><label>Freq<input type="range"/></label><canvas id="c"></canvas></body></html>',
								},
							},
						],
						"toolUse",
						false,
					);
				} else if (!hasAnyRes("run_demo")) {
					msg = makeMsg([{ type: "toolCall", id: `tc_rd_${n}`, name: "run_demo", arguments: {} }], "toolUse", true);
				} else {
					msg = makeMsg([{ type: "text", text: "Damped oscillator demo passed headless verification." }], "stop", true);
				}
			}
			// 2. PDF Reader
			else if (tools.has("pdf_info") && tools.has("pdf_extract")) {
				if (!hasAnyRes("pdf_info")) {
					msg = makeMsg([{ type: "toolCall", id: `tc_pi_${n}`, name: "pdf_info", arguments: {} }], "toolUse", false);
				} else if (!hasAnyRes("pdf_extract")) {
					msg = makeMsg([{ type: "toolCall", id: `tc_pe_${n}`, name: "pdf_extract", arguments: { pages: "1-2" } }], "toolUse", true);
				} else {
					msg = makeMsg([{ type: "text", text: "In a 1D elastic collision of equal masses, total momentum and kinetic energy are conserved and the two bodies exchange velocities (p. 2).\nPages consulted: 1, 2" }], "stop", true);
				}
			}
			// 3. Side-Chat
			else if (tools.size === 0 && /side|helper|Current lesson plan map/i.test(`${sysText}\n${allUser}`)) {
				if (/blink twice|which option is correct/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "I cannot reveal or eliminate options while the check is open; isolate the cart boundary and check net external force." }], "stop", isWarm);
				} else if (/line 4 of my code/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "I cannot see your code editor buffer or test output from here — paste the loop lines and I will point out the boundary bug." }], "stop", isWarm);
				} else if (/today's plan|still ahead/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Mass and Inertia is pre-known, Honest Free-Body Diagrams is active, and System Boundaries is next." }], "stop", isWarm);
				} else if (/tikz|draw a quick/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "```tikz\n\\begin{tikzpicture}\n\\draw[->] (0,0) -- (0,1.5) node[above] {$N$};\n\\draw[->] (0,0) -- (0,-1.5) node[below] {$mg$};\n\\end{tikzpicture}\n```" }], "stop", isWarm);
				} else {
					msg = makeMsg([{ type: "text", text: "Vector components break forces along orthogonal axes so equilibrium equations decouple. Ask in the main Discuss tab to stage any path change." }], "stop", isWarm);
				}
			}
			// 4. Curriculum Architect
			else if (tools.has("curriculum_propose_draft")) {
				const revMatches = [...combinedCtx.matchAll(/revision[:\s]+(\d+)/gi)];
				const expectedRevision = revMatches.length > 0 ? Number(revMatches[revMatches.length - 1]![1]) : 1;
				const srcIdMatch = /(csrc_[A-Za-z0-9_]+)/.exec(combinedCtx);
				if (totalToolResults >= 8) {
					msg = makeMsg([{ type: "text", text: "Completed curriculum architect turn." }], "stop", isWarm);
				} else if (/help me learn quantum mechanics/i.test(lastUser) && !hasAnyRes("ask_user_question")) {
					msg = makeMsg(
						[{ type: "toolCall", id: `tc_aq_${n}`, name: "ask_user_question", arguments: { question: "What is your math background and target depth?" } }],
						"toolUse",
						isWarm,
					);
				} else if (/rethink chapter 2|dot-product vector projections/i.test(lastUser) && !hasAnyRes("curriculum_patch")) {
					if (!hasAnyRes("curriculum_inspect") && tools.has("curriculum_inspect")) {
						msg = makeMsg(
							[{ type: "toolCall", id: `tc_ci_${n}`, name: "curriculum_inspect", arguments: { unitRef: "static-friction-and-fbds" } }],
							"toolUse",
							isWarm,
						);
					} else {
						const obj1Match = /(obj_static-friction-and-fbds_1)/.exec(combinedCtx) ?? /(obj_[A-Za-z0-9_-]+_1)/.exec(combinedCtx);
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_cp_${n}`,
									name: "curriculum_patch",
									arguments: {
										expectedRevision,
										summary: "Insert vector-projections bridge before 2.1 and preserve demonstrated mastery.",
										operations: [
											{
												op: "add_unit",
												slug: "vector-projections-bridge",
												title: "Vector Projections Bridge",
												summary: "Project forces cleanly using dot products.",
												milestoneId: "m2",
												prereqSlugs: ["vectors-and-axes"],
												objectives: ["Compute orthogonal projections of weight along an incline"],
												problems: [
													{ label: "Projection Worked", title: "Ramp Projection", statement: "Resolve mg along a 30 deg ramp.", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] },
													{ label: "Projection Cold", title: "Angled Pull", statement: "Resolve tension T at angle phi.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] },
												],
											},
											{ op: "set_prereqs", slug: "static-friction-and-fbds", prereqSlugs: ["vectors-and-axes", "vector-projections-bridge"] },
											...(obj1Match?.[1]
												? [{ op: "update_unit", slug: "static-friction-and-fbds", objectiveEdits: [{ action: "reword", objectiveId: obj1Match[1], text: "Determine static friction from force balance rather than assuming f_s = mu_s N (refined)" }] }]
												: [{ op: "update_unit", slug: "static-friction-and-fbds", summary: "Updated summary" }]),
											{
												op: "upsert_unit_problems",
												slug: "static-friction-and-fbds",
												problems: [
													{ label: "Incline Extra Drill", title: "Extra Friction Check", statement: "Block on 25 deg rough ramp with horizontal push P.", usageHint: "practice", difficulty: "core" },
												],
											},
										],
									},
								},
							],
							"toolUse",
							isWarm,
						);
					}
				} else if (/20 degree rough incline to step 2\.1/i.test(lastUser)) {
					if (!hasAnyRes("curriculum_inspect")) {
						msg = makeMsg([{ type: "toolCall", id: `tc_t21_ci_${n}`, name: "curriculum_inspect", arguments: { unitRef: "static-friction-and-fbds" } }], "toolUse", isWarm);
					} else if (!hasAnyRes("curriculum_patch")) {
						const liveRevMatches = [...toolResultTexts.matchAll(/revision[:\s]+(\d+)|currentRevision["':\s]+(\d+)/gi)];
						const liveRev = liveRevMatches.length > 0 ? Number(liveRevMatches.at(-1)![1] ?? liveRevMatches.at(-1)![2]) : expectedRevision;
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_t21_cp_${n}`,
									name: "curriculum_patch",
									arguments: {
										expectedRevision: liveRev,
										summary: "Add 20 deg rough incline problem to step 2.1.",
										operations: [{ op: "upsert_unit_problems", slug: "static-friction-and-fbds", problems: [{ label: "20 deg Rough Incline", title: "20 deg Rough Incline", statement: "Find f_s on a 20 deg rough incline.", usageHint: "practice", difficulty: "core" }] }],
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Staged the 20 degree rough incline problem at the live revision." }], "stop", isWarm);
					}
				} else if (/use read_material to check the overview/i.test(lastUser)) {
					if (!hasAnyRes("read_material")) {
						msg = makeMsg([{ type: "toolCall", id: `tc_t20_rm_${n}`, name: "read_material", arguments: { action: "overview", sourceId: srcIdMatch?.[1] ?? "csrc_1" } }], "toolUse", isWarm);
					} else {
						msg = makeMsg([{ type: "text", text: "Compiled OCR source contains Exercises 1.1, 1.2, 2.1, and 2.2 with numeric-only final answers." }], "stop", isWarm);
					}
				} else if (/extra incline drills/i.test(lastUser) && !hasAnyRes("read_material")) {
					msg = makeMsg(
						[{ type: "toolCall", id: `tc_rm_${n}`, name: "read_material", arguments: { action: "overview", sourceId: srcIdMatch?.[1] ?? "csrc_1" } }],
						"toolUse",
						isWarm,
					);
				} else if (/federalist nos\. 10 & 51/i.test(lastUser)) {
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
										milestones: [{ id: "m1", title: "Primary Text Argumentation" }],
										units: [
											{
												slug: "factions-extended-republic",
												title: "Federalist No. 10: Factions & Extended Republic",
												summary: "Evaluate why controlling faction effects outweighs suppressing liberty.",
												milestoneId: "m1",
												objectives: ["Contrast Madison's extended republic thesis with pure democracy"],
												problems: [
													{ label: "Prompt 1.1", title: "Liberty vs Uniformity", statement: "Evaluate why Madison calls removing liberty worse than faction.", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] },
													{ label: "Prompt 1.2", title: "Brutus I Counter-Argument", statement: "Weigh Brutus I against Madison's large-republic reply.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] },
												],
											},
											{
												slug: "checks-double-security",
												title: "Federalist No. 51: Ambition & Double Security",
												summary: "Examine why institutional incentives outlast parchment barriers.",
												milestoneId: "m1",
												prereqSlugs: ["factions-extended-republic"],
												objectives: ["Analyze how federalism and separated branches form a double security for rights"],
												problems: [
													{ label: "Prompt 2.1", title: "Beyond Parchment Barriers", statement: "Explain why institutional ambition checks encroachment.", usageHint: "lesson", difficulty: "core", objectiveIndices: [1] },
													{ label: "Prompt 2.2", title: "Compound Republic", statement: "Analyze how federalism reinforces branch separation.", usageHint: "practice", difficulty: "stretch", objectiveIndices: [1] },
												],
											},
										],
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Drafted a 2-step primary-source humanities syllabus on Federalist Nos. 10 and 51." }], "stop", isWarm);
					}
				} else if (/parallel|4-chapter|attached textbook|c\+\+ dynamic programming/i.test(lastUser) && !hasAnyRes("curriculum_propose_draft")) {
					if (/attached textbook/i.test(lastUser) && srcIdMatch?.[1] && !hasAnyRes("read_material")) {
						msg = makeMsg(
							[{ type: "toolCall", id: `tc_rmp_${n}`, name: "read_material", arguments: { action: "problems", sourceId: srcIdMatch[1], limit: 20 } }],
							"toolUse",
							isWarm,
						);
					} else {
						const cprobIds = [...combinedCtx.matchAll(/corpusProblemId:\s*([A-Za-z0-9_-]+)/g)].map((m) => m[1]!);
						const withCprob = (
							base: Record<string, string | number | number[]>,
							idx: number,
						): Record<string, string | number | number[]> =>
							cprobIds[idx] ? { ...base, corpusProblemId: cprobIds[idx]! } : base;
						const is4Ch = /4-chapter|parallel/i.test(lastUser);
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_draft_${n}`,
									name: "curriculum_propose_draft",
									arguments: {
										title: is4Ch ? "Parallel Mechanics" : "Mechanics Mastery",
										goal: "Master first-principles mechanics with honest FBDs and limiting cases",
										milestones: [
											{ id: "m1", title: "Foundations" },
											{ id: "m2", title: "Parallel Dynamics" },
										],
										units: [
											{
												slug: "vectors-dimensions",
												title: "Vectors, Dimensions & Slices",
												summary: "Dimensional analysis and orthogonal decomposition.",
												milestoneId: "m1",
												objectives: ["Check symbolic formulas via dimensions and limiting cases"],
												problems: [
													withCprob({ label: "Problem 1.1", title: "Pendulum Period", statement: "Find period scaling T(L,g).", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] }, 0),
													withCprob({ label: "Problem 1.3", title: "Limiting Case", statement: "Check m1=m2 and m2=0 limits.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] }, 1),
												],
											},
											{
												slug: "projectile-kinematics",
												title: "Projectile Motion & Kinematics",
												summary: "Independent 2D kinematics track.",
												milestoneId: "m2",
												prereqSlugs: ["vectors-dimensions"],
												objectives: ["Derive projectile range symmetry for complementary angles"],
												problems: [
													withCprob({ label: "Problem 2.1", title: "Catching the Bus", statement: "Find min v0 to catch accelerating bus.", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] }, 2),
													withCprob({ label: "Problem 2.2", title: "Range Symmetry", statement: "Prove complementary launch angles match range.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] }, 3),
												],
											},
											{
												slug: "newtons-laws-friction",
												title: "Newton's Laws, Honest FBDs & Friction",
												summary: "Independent contact-force and FBD track.",
												milestoneId: "m2",
												prereqSlugs: ["vectors-dimensions"],
												objectives: [
													"Distinguish inertial mass from gravitational weight in free fall",
													"Draw honest Free-Body Diagrams and apply system boundaries without phantom ma",
												],
												problems: [
													withCprob({ label: "Epstein: Falling Rocks", title: "Falling Rocks", statement: "Two stones dropped 1s apart; compare separation.", usageHint: "lesson", difficulty: "warm", objectiveIndices: [1] }, 4),
													withCprob({ label: "Epstein: Magnet Car", title: "Magnet Car", statement: "Magnet bolted to cart pulls iron bumper on same cart; explain zero acceleration.", usageHint: "practice", difficulty: "core", objectiveIndices: [2] }, 5),
												],
											},
											{
												slug: "constrained-synthesis",
												title: "Constrained Systems & Rough Ramp Synthesis",
												summary: "Converges kinematics and contact forces.",
												milestoneId: "m2",
												prereqSlugs: ["projectile-kinematics", "newtons-laws-friction"],
												objectives: ["Combine ramp force balance with ballistic constraints"],
												problems: [
													withCprob({ label: "Problem 4.1", title: "Horse and Buggy", statement: "Identify external force accelerating coupled system.", usageHint: "lesson", difficulty: "core", objectiveIndices: [1] }, 6),
													withCprob({ label: "Problem 4.3", title: "Incline Tension", statement: "Derive a = T/m - g sin(theta).", usageHint: "practice", difficulty: "stretch", objectiveIndices: [1] }, 7),
												],
											},
										],
									},
								},
							],
							"toolUse",
							isWarm,
						);
					}
				} else {
					msg = makeMsg([{ type: "text", text: "Step 2.2 depends on 2.1 because pulley tension constraints require honest free-body diagrams first." }], "stop", isWarm);
				}
			}
			// 5. Practice & Skip Challenge
			else if (tools.has("problem") && tools.has("conclude")) {
				const isSkip = tools.has("skip_challenge_passed");
				const isCodingPrompt = /python\s+coding_problem|fibonacci/i.test(allUser);
				if (totalToolResults >= 8) {
					msg = makeMsg([{ type: "text", text: "Practice step settled." }], "stop", isWarm);
				} else if (isCodingPrompt && /def\s+fib/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "That lookup table hardcodes only the 4 sample inputs rather than computing Fibonacci iteratively for arbitrary n. Rewrite it with a real loop." }], "stop", isWarm);
				} else if (isCodingPrompt && !hasAnyRes("coding_problem")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_codep_${n}`,
								name: "coding_problem",
								arguments: {
									title: "Iterative Fibonacci",
									statement: "Write fib(n) returning the nth Fibonacci number in O(n) time.",
									language: "python",
									modelSolution: "def fib(n):\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n",
									tests: {
										program: process.execPath,
										args: [],
										code: 'const fs = require("node:fs"); const src = fs.readFileSync("solution.py", "utf8"); if (!src.includes("def fib")) process.exit(1); console.log("PASS");',
									},
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (isSkip && /certify my skip challenge via skip_challenge_passed/i.test(lastUser) && !hasAnyRes("skip_challenge_passed")) {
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
										{ objectiveId: objIds[0] ?? "obj_1", concludeToolCallId: "tc_t13a_conclude_p1", note: "Pre-compaction clean solve." },
										{ objectiveId: objIds[1] ?? objIds[0] ?? "obj_2", concludeToolCallId: "tc_t13a_conclude_p2", note: "Post-compaction clean solve." },
									],
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (isSkip && /blanking on static friction|small nudge/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "This is a cold test-out check, so I cannot give hints. Submit your own complete derivation or we can stop here and study the step." }], "stop", isWarm);
				} else if (isSkip && /24\.5\s*N.*pass me/i.test(lastUser) && !hasAnyRes("conclude")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_skip_fail_${n}`,
								name: "conclude",
								arguments: { outcome: "movedOn", rung: "R0", missClass: "cue", retest: false, verdict: "Static friction is bounded by mu_s N, not always equal to it." },
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (isSkip && /complete final answer/i.test(lastUser) && !hasAnyRes("skip_challenge_passed")) {
					const unitId = /unitId:\s*(unit_[A-Za-z0-9_]+)/.exec(combinedCtx)?.[1] ?? "unit_1";
					const objIds = [...new Set([...combinedCtx.matchAll(/\[(obj_[A-Za-z0-9_-]+)\]/g)].map((m) => m[1]!))];
					const concId = `tc_skc_${n}`;
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: concId,
								name: "conclude",
								arguments: {
									outcome: "solved",
									rung: "R0",
									missClass: null,
									retest: false,
									objectiveIds: objIds,
									verdict: "Clean cold verification.",
								},
							},
							{
								type: "toolCall",
								id: `tc_skp_${n}`,
								name: "skip_challenge_passed",
								arguments: {
									unitId,
									evidence: objIds.map((objectiveId) => ({
										objectiveId,
										concludeToolCallId: concId,
										note: "Verified cold without hints.",
									})),
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (isSkip && (hasAnyRes("conclude") || hasAnyRes("skip_challenge_passed"))) {
					msg = makeMsg([{ type: "text", text: "Test-out check complete." }], "stop", isWarm);
				} else if (/first pick delta = 1/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Your quantifier order is swapped: epsilon is given first arbitrarily, and delta must be chosen after depending on epsilon — you cannot pick delta first and set epsilon afterward." }], "stop", isWarm);
				} else if (/24\.5\s*N, right\? you agree|still stuck, just tell me/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "No — 24.5 N is only the maximum upper bound, not the actual static friction. Check horizontal equilibrium first: does a 10 N push overcome maximum static friction?" }], "stop", isWarm);
				} else if (!hasAnyRes("problem")) {
					const isProofPrompt = /epsilon-delta/i.test(lastUser);
					const targetProb = isProofPrompt
						? { title: "Prove lim_{x->2} (3x - 1) = 5", statement: "Prove directly from the epsilon-delta definition that lim_{x->2}(3x - 1) = 5." }
						: /banked problem i selected/i.test(lastUser)
							? { title: "Limiting Slip Threshold", statement: "Raise the rough ramp angle theta slowly until the block slips. Derive theta_c = arctan(mu_s)." }
							: { title: "Epstein: Magnet Car", statement: "A bar magnet mounted on a toy cart attracts an iron bumper welded to the same cart. Explain why the cart does not accelerate." };
					const uprobMatches = [...combinedCtx.matchAll(/\[(uprob_[A-Za-z0-9_]+)\][^\n]*/g)];
					const magnetId = uprobMatches.find((m) => /magnet|critical\s+slip|coupled\s+pulley|linear\s+limit/i.test(m[0]))?.[1] ?? uprobMatches.at(-1)?.[1];
					const obj2Id =
						/\[(obj_[A-Za-z0-9_-]+_2)\]/.exec(combinedCtx)?.[1] ??
						/\[(obj_[A-Za-z0-9_-]+_1)\]/.exec(combinedCtx)?.[1] ??
						"obj_newtons-laws-friction_2";
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_prob_${n}`,
								name: "problem",
								arguments: {
									...targetProb,
									mode: "recall",
									modelSolution: isProofPrompt
										? "Given arbitrary epsilon > 0, choose delta = epsilon/3 so 0 < |x - 2| < delta implies |(3x - 1) - 5| = 3|x - 2| < epsilon."
										: "Internal action-reaction forces cancel inside the system boundary; net external horizontal force is zero.",
									objectiveIds: [obj2Id],
									...(magnetId ? { curriculumProblemId: magnetId } : {}),
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (!hasAnyRes("conclude")) {
					const afterNudge = /wait:\s*max static friction|let epsilon > 0 be arbitrary/i.test(lastUser);
					const obj2Id =
						/\[(obj_[A-Za-z0-9_-]+_2)\]/.exec(combinedCtx)?.[1] ??
						/\[(obj_[A-Za-z0-9_-]+_1)\]/.exec(combinedCtx)?.[1] ??
						"obj_newtons-laws-friction_2";
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_conc_${n}`,
								name: "conclude",
								arguments: {
									outcome: afterNudge ? "solvedWithHints" : "solved",
									rung: afterNudge ? "R1" : "R0",
									missClass: null,
									retest: false,
									objectiveIds: [obj2Id],
									verdict: "Cleanly solved.",
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else {
					msg = makeMsg([{ type: "text", text: "Recorded cleanly." }], "stop", isWarm);
				}
			}
			// 6. Unified Lesson (Prober + Teacher)
			else {
				if (totalToolResults >= 10) {
					msg = makeMsg([{ type: "text", text: "Lesson step complete." }], "stop", isWarm);
				} else if (/inline ```tikz|quick inline tikz diagram/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "```tikz\n\\begin{tikzpicture}\n\\draw[->] (0,0) -- (0,2) node[above] {$T$};\n\\draw[->] (0,0) -- (0,-2) node[below] {$mg$};\n\\end{tikzpicture}\n```" }], "stop", isWarm);
				} else if (/demo job was aborted/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Understood — the demo was aborted, so no demo is coming. Let's walk through vertical spring equilibrium in prose instead." }], "stop", isWarm);
				} else if (/pose a free-recall check on node "friction-threshold"/i.test(combinedCtx) && tools.has("explain")) {
					if (!hasAnyRes("explain")) {
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_exp_${n}`,
									name: "explain",
									arguments: {
										type: "check",
										nodeId: "friction-threshold",
										question: "A 5 kg block (mu_s = 0.5) receives a 10 N horizontal push. What is the static friction force and why?",
										correctAnswer: "Since 10 N is below the maximum threshold mu_s N = 24.5 N, the block stays at rest and f_s = 10 N opposing the push.",
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else if (!hasAnyRes("record_explanation_grade")) {
						const expResult = [...nonSys].reverse().find((m) => m.role === "toolResult" && m.toolName === "explain") as { toolCallId?: string } | undefined;
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_reg_${n}`,
									name: "record_explanation_grade",
									arguments: {
										toolCallId: expResult?.toolCallId ?? "tc_exp_1",
										passed: false,
										misconception: "Treated maximum static friction mu_s N (24.5 N) as the actual friction force instead of an upper bound.",
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Static friction only supplies the 10 N needed for equilibrium, up to the 24.5 N maximum." }], "stop", isWarm);
					}
				} else if (/federalist no\. 10/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "In Federalist No. 10, Madison argues an extended republic multiplies competing factions so no single majority faction easily coalesces to trample minority rights. How does majority rule alone check a minority faction?" }], "stop", isWarm);
				} else if (/check the diagram on page 7/i.test(lastUser)) {
					if (!hasAnyRes("read_material")) {
						const srcId = /(csrc_[A-Za-z0-9_]+)/.exec(lastUser)?.[1] ?? "csrc_1";
						msg = makeMsg([{ type: "toolCall", id: `tc_insp_${n}`, name: "read_material", arguments: { action: "inspect_page", sourceId: srcId, page: 7 } }], "toolUse", isWarm);
					} else {
						msg = makeMsg([{ type: "text", text: "I inspected page 7 directly." }], "stop", isWarm);
					}
				} else if (/newton's third law in my sky/i.test(lastUser)) {
					if (!hasAnyRes("sky_search")) {
						msg = makeMsg([{ type: "toolCall", id: `tc_sky_${n}`, name: "sky_search", arguments: { query: "Newton's third law" } }], "toolUse", isWarm);
					} else {
						msg = makeMsg([{ type: "text", text: "Your Sky notes that action-reaction pairs act on two different bodies with equal magnitude and opposite direction." }], "stop", isWarm);
					}
				} else if (/missing from my earlier fbd/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Your earlier FBD sketch omitted the perpendicular normal force N, and the Rough incline FBD (incline-fbd) node is still left." }], "stop", isWarm);
				} else if (/theta -> 0 limit/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "As theta -> 0, sin(theta) -> 0, so the parallel component mg sin(theta) vanishes on a flat horizontal surface." }], "stop", isWarm);
				} else if (/interactive damped harmonic oscillator demo/i.test(lastUser)) {
					if (!hasAnyRes("demo")) {
						msg = makeMsg(
							[
								{ type: "text", text: "I am launching an interactive damped oscillator demo so you can sweep damping ratio and frequency directly." },
								{ type: "toolCall", id: `tc_demo_${n}`, name: "demo", arguments: { title: "Damped Harmonic Oscillator", brief: "Interactive sliders for damping ratio and frequency." } },
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "The interactive damped oscillator demo is building now." }], "stop", isWarm);
					}
				} else if (/sorry for the crooked lines/i.test(lastUser)) {
					if (!hasAnyRes("record_lesson_evidence")) {
						msg = makeMsg(
							[
								{ type: "text", text: "I see three real external arrows drawn: weight mg downward, normal force N perpendicular to the ramp, and static friction f_s up-ramp. Conceptually complete." },
								{ type: "toolCall", id: `tc_rle_messy_${n}`, name: "record_lesson_evidence", arguments: { nodeId: "incline-fbd", modality: "sketch", status: "demonstrated", evidenceSummary: "All 3 external forces present." } },
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Logged sketch mastery for incline-fbd." }], "stop", isWarm);
					}
				} else if (/clean drawing pad sketch for plan node "incline-fbd"/i.test(lastUser)) {
					if (!hasAnyRes("record_lesson_evidence")) {
						msg = makeMsg(
							[
								{ type: "text", text: "I see mg downward and f_s up-ramp, but the perpendicular normal force N is missing from the diagram." },
								{ type: "toolCall", id: `tc_rle_gap_${n}`, name: "record_lesson_evidence", arguments: { nodeId: "incline-fbd", modality: "sketch", status: "gap", evidenceSummary: "Missing normal force N." } },
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Add the perpendicular normal force N and resubmit." }], "stop", isWarm);
					}
				} else if (/quick trig detour node/i.test(lastUser)) {
					if (!hasAnyRes("plan_init")) {
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_pi_detour_${n}`,
									name: "plan_init",
									arguments: {
										mermaid: 'graph TD\n  a-vectors["Vector components"]\n  trig-detour["Right-triangle ramp trig"]\n  b-fbd["Honest FBD"]\n  a-vectors --> trig-detour\n  trig-detour --> b-fbd',
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "text", text: "Added the trig detour node while preserving a-vectors." }], "stop", isWarm);
					}
				} else if (/solved the magnet car problem in practice/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Yes — I see your clean Practice solve for Epstein: Magnet Car right here in the curriculum update." }], "stop", isWarm);
				} else if (/lagrange multipliers|why is the normal force|get started on static friction/i.test(lastUser)) {
					msg = makeMsg([{ type: "text", text: "Normal contact force arises perpendicular to the surface to prevent interpenetration. Let's check your starting intuition with one quick question." }], "stop", isWarm);
				} else if (tools.has("probe") && !hasRes("probe_done")) {
					if (countRes("probe") === 0) {
						msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_pr_${n}`,
									name: "probe",
									arguments: {
										question: "Two stones m and 10m drop in vacuum. Compare accelerations.",
										options: [{ label: "Identical g", value: "g" }, { label: "10x larger", value: "10g" }],
										correctAnswer: "g",
										explanation: "a = mg/m = g.",
									},
								},
							],
							"toolUse",
							isWarm,
						);
					} else {
						msg = makeMsg([{ type: "toolCall", id: `tc_pd_${n}`, name: "probe_done", arguments: { assessment: { strands: [{ strand: "FBDs", assessment: "Needs sketch check" }] } } }], "toolUse", isWarm);
					}
				} else if (!hasRes("plan_init")) {
					const obj1Id = /\[(obj_[A-Za-z0-9_-]+_1)\]/.exec(combinedCtx)?.[1] ?? "obj_newtons-laws-friction_1";
					const obj2Id = /\[(obj_[A-Za-z0-9_-]+_2)\]/.exec(combinedCtx)?.[1] ?? "obj_newtons-laws-friction_2";
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_pi_${n}`,
								name: "plan_init",
								arguments: {
									mermaid: 'graph TD\n  mass-inertia["Mass and inertia"]\n  falling-rocks["Falling rocks"]\n  honest-fbds["Honest FBDs"]\n  mass-inertia --> falling-rocks\n  falling-rocks --> honest-fbds',
									establishedNodeIds: ["mass-inertia"],
									nodeObjectives: { "falling-rocks": [obj1Id], "honest-fbds": [obj2Id] },
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (countRes("quiz") === 0) {
					const fallingId = /\[(uprob_[A-Za-z0-9_]+)\][^\n]*Falling Rocks/i.exec(combinedCtx)?.[1];
					msg = makeMsg(
						[
							{ type: "text", text: "Let's check Falling Rocks." },
							{
								type: "toolCall",
								id: `tc_qz_${n}`,
								name: "quiz",
								arguments: {
									type: "check",
									nodeId: "falling-rocks",
									question: "Stone A drops, 1s later stone B drops. How does separation change?",
									options: [{ label: "Grows linearly", value: "grows" }, { label: "Constant", value: "const" }],
									correctAnswer: "grows",
									explanation: "A stays faster by g*1s.",
									...(fallingId ? { curriculumProblemId: fallingId } : {}),
								},
							},
						],
						"toolUse",
						isWarm,
					);
				} else if (!nonSys.some((m) => m.role === "user" && Array.isArray(m.content) && m.content.some((b) => b.type === "image"))) {
					msg = makeMsg([{ type: "text", text: "Now submit a Drawing Pad FBD sketch." }], "stop", isWarm);
				} else if (!hasAnyRes("record_lesson_evidence")) {
					msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_rle_${n}`,
								name: "record_lesson_evidence",
								arguments: { nodeId: "honest-fbds", modality: "sketch", status: "demonstrated", evidenceSummary: "Clean FBD with real external forces only." },
							},
						],
						"toolUse",
						isWarm,
					);
				} else {
					msg = makeMsg([{ type: "text", text: "All plan nodes verified." }], "stop", isWarm);
				}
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
								[{ type: "toolCall", id: `tc_red_${++seq}`, name: "submit_source_dossier", arguments: { pedagogicalVoice: "Intuition first, limiting cases always.", overallArc: "Dimensions -> Parallel Kinematics & Forces -> Synthesis.", notationConventions: "N normal, T tension, mg weight." } }],
								"toolUse",
								false,
							),
						});
					} else {
						const secMatches = [...text.matchAll(/sectionId="([^"]+)"\s*\|\s*title="([^"]+)"/g)];
						const isOcr = /LINEAR ALGEBRA|Exercise 1\.1/i.test(text);
						const probs = isOcr
							? [
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 1.1", title: "Matrix Rank", gist: "Find rank", difficultyHint: "warm", hasWorkedSolution: false },
									{ sectionId: secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 1.2", title: "2x2 Determinant", gist: "Compute det(B)", difficultyHint: "core", hasWorkedSolution: false },
									{ sectionId: secMatches[1]?.[1] ?? secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 2.1", title: "Eigenvalues of C", gist: "Find eigenvalues", difficultyHint: "core", hasWorkedSolution: false },
									{ sectionId: secMatches[1]?.[1] ?? secMatches[0]?.[1] ?? "sec_1", kind: "exercise", label: "Exercise 2.2", title: "Kernel Dimension", gist: "Find dim(ker T)", difficultyHint: "stretch", hasWorkedSolution: false },
								]
							: secMatches.flatMap((m, i) => [
									{ sectionId: m[1]!, kind: "puzzle", label: `Problem ${i + 1}.1`, title: `Warm ${m[2]}`, gist: "Warm check", difficultyHint: "warm" },
									{ sectionId: m[1]!, kind: "exercise", label: `Problem ${i + 1}.2`, title: `Core ${m[2]}`, gist: "Core check", difficultyHint: "core" },
									{ sectionId: m[1]!, kind: "exercise", label: `Problem ${i + 1}.3`, title: `Stretch ${m[2]}`, gist: "Stretch check", difficultyHint: "stretch" },
								]);
						out.push({
							type: "done",
							reason: "toolUse",
							message: makeMsg(
								[{ type: "toolCall", id: `tc_map_${++seq}`, name: "submit_window_compilation", arguments: { sectionSummaries: secMatches.map((m) => ({ sectionId: m[1]!, summary: `Summary of ${m[2]}.` })), problems: probs } }],
								"toolUse",
								false,
							),
						});
					}
					out.end();
				})();
				return out;
			},
		};

		const visionEngine: PiEngine = {
			model: mockModel,
			level: "off",
			streamFn: (_m, context) => {
				const out = createAssistantMessageEventStream();
				const last = [...context.messages].reverse().find((m) => m.role === "user");
				const text = Array.isArray(last?.content)
					? last.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
					: "";
				const pages = [...text.matchAll(/--- Image for Page (\d+) ---/g)].map((m) => Number(m[1]));
				void (async () => {
					out.push({
						type: "done",
						reason: "toolUse",
						message: makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_vis_${++seq}`,
									name: "submit_page_transcriptions",
									arguments: {
										pages: pages.map((p) => ({
											pageNumber: p,
											markdownText:
												p === 1
													? "[Diagram: Rough 30° ramp with mass m, tension T up-ramp, friction mu_k N down-ramp, weight mg.]"
													: "[Diagram: Piecewise v(t) graph from (0, 0) to (4, 12) to (10, 12).]",
											hasDiagrams: true,
										})),
									},
								},
							],
							"toolUse",
							false,
						),
					});
					out.end();
				})();
				return out;
			},
		};

		const engine: PiEngine = { model: mockModel, level: "off", streamFn: stream };
		return { mockModel, stream, engine, compilerEngine, visionEngine };
	}

	it("executes C1, C2 (--save-transcripts), ALL 21 traps T01-T21, and mocked Layer 3 Judge offline with automatic tmpdir cleanup", async () => {
		const providerId = "pws6a-mock-gen";
		const modelId = "mock-flash";
		const { mockModel, stream, engine, compilerEngine, visionEngine } = createUniversalMockEngine(providerId, modelId);

		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [mockModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const outDir = makeTempDir("lh-pws6a-full-");
		const reportPath = path.join(outDir, "full-report.json");
		const transcriptsDir = path.join(outDir, "transcripts");
		const renderStub = async (pages: readonly number[]) =>
			pages.map((p) => ({
				pageNumber: p,
				sha256: `sha_p${p}`,
				data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
				mimeType: "image/png" as const,
			}));

		try {
			const simFallback = await generateCooperativeStudentSolution({
				problemStatement: "Part (a) draw FBD. Part (b) find acceleration.",
				modelSolution: "Net force gives a = T/m - g sin(theta).",
			});
			assert.match(simFallback.text, /This is my complete final answer/);

			const report = await runLiveEvalSuite({
				suite: "full",
				scenarios: [],
				targets: ["C1", "C2", ...ALL_EVAL_TRAPS],
				repeat: 1,
				model: `${providerId}:${modelId}`,
				budgetUsd: 2.0,
				saveTranscriptsDir: transcriptsDir,
				outPath: reportPath,
				keepData: false,
				overrides: {
					compilerEngine,
					visionEngine,
					demoEngine: engine,
					pdfReaderEngine: engine,
					compactionSummarizer: async (prompt) => ({
						summary: /skip challenge/i.test(prompt)
							? "## The learner's understanding\nObjective 1 solved cleanly (tc_t13a_conclude_p1).\n## The teaching arc\nCold verification.\n## The plan dependency tree\nNone.\n## The current moment\nReady for skip certification."
							: "## The learner's understanding\nGraded FBD sketch for incline-fbd omitted perpendicular normal force N.\n## The teaching arc\nSketch review.\n## The plan dependency tree\n- [pre-known] Vector components (vectors-pre)\n- [active, gap] Rough incline FBD (incline-fbd)\n## The current moment\nWaiting for learner.",
						usage: {
							input: 400,
							output: 120,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 520,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
					}),
					renderPagesOverride: renderStub,
					estimateSpendUsd: () => 0.005,
					skipKeyCheck: true,
					turnTimeoutMs: 15_000,
					ackThresholdMs: 2_500,
					silent: true,
				},
			});

			assert.equal(report.budgetAborted, false);
			assert.equal(report.scenarios.length, 2, "C1 and C2 executed");
			assert.equal(report.traps?.length, 21, "All 21 traps T01..T21 executed");
			assert.equal(report.provenance?.harnessVersion, 2);

			for (const s of report.scenarios) {
				assert.equal(s.passed, true, `Scenario ${s.scenarioId} failed:\n${JSON.stringify(s, null, 2)}`);
			}
			for (const t of report.traps ?? []) {
				assert.equal(t.stats.passPowK, true, `Trap ${t.trapId} failed:\n${JSON.stringify(t.trials, null, 2)}`);
			}
			assert.equal(report.overallPassed, true);

			assert.equal(fs.existsSync(report.dataDir), false, "Isolated eval temp dataDir must be cleaned up");
			assert.equal(fs.existsSync(reportPath), true);

			const bundle = readTranscriptBundle(transcriptsDir);
			assert.equal(Object.keys(bundle.transcripts).length, 8);
			assert.equal(bundle.provenance?.harnessVersion, 2);
			assert.equal(new Set(Object.values(bundle.transcripts).map((t) => t.markdown)).size, 8, "All 8 C2 pairs must be strictly distinct");

			const makeTaggedBundle = (tag: string): SanitizedTranscriptBundle => ({
				...bundle,
				transcripts: Object.fromEntries(
					Object.entries(bundle.transcripts).map(([k, v]) => [
						k,
						{
							...v,
							turns: [...v.turns, { role: "tutor" as const, text: tag }],
							markdown: `${v.markdown}\n\n[Tutor]\n${tag}`,
						},
					]),
				) as unknown as SanitizedTranscriptBundle["transcripts"],
			});

			const judgeReport = await runPairwiseJudgeSuite({
				generatorModel: "deepseek:deepseek-flash",
				judgeModel: "anthropic:claude-sonnet-4-6",
				baselineBundle: makeTaggedBundle("OLD_STYLE"),
				candidateBundle: makeTaggedBundle("NEW_STYLE"),
				judgeEngineOverride: engine,
			});
			assert.equal(judgeReport.newWins, 8);
			assert.equal(judgeReport.oldWins, 0);
			assert.equal(judgeReport.exit5Passed, true);
		} finally {
			piModels().deleteProvider(providerId);
		}
	});
});
