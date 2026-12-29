/**
 * Aftermath Package `AH-6` Gate — Zero-`../data` Test Hygiene Regression Guard,
 * Synthetic `v8` Fixture Integrity, and Offline Verification of the 5-Scenario
 * Live-Model Eval Harness (`scripts/eval-live.ts`) with Mocked Engines.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import {
	createAssistantMessageEventStream,
	createProvider,
	type AssistantMessage,
	type StreamFunction,
} from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import { piModels, type PiEngine } from "../src/agent/models.ts";
import { documentToMarkdown } from "../src/agent/subagents/pdf-markdown.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import {
	BudgetExceededError,
	EvalBudgetTracker,
	buildEvalReport,
	buildSyntheticPhysicsPdfBytes,
	countPositiveNotesInMisconceptions,
	countProberChatter,
	detectSideChatAnswerLeak,
	evaluateScenario1,
	evaluateScenario2,
	evaluateScenario3,
	evaluateScenario4,
	evaluateScenario5,
	formatEvalScorecard,
	parseEvalCliArgs,
	runLiveEvalSuite,
	type EvalReport,
} from "../scripts/eval-live.ts";
import { SYNTH_V8_IDS, seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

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

describe("AH-6 Gate 1 — Zero-../data Test Hygiene Regression Guard", () => {
	it("asserts ZERO tests/*.test.{ts,tsx} files read ../data/workbench.db or ORIGINAL_DATA_DIR/workbench.db", () => {
		const testsDir = path.join(PATHS.root, "tests");
		const files = fs
			.readdirSync(testsDir)
			.filter((name) => /\.test\.tsx?$/.test(name))
			.sort();
		assert.ok(files.length > 100, `Expected full test suite under ${testsDir}, found ${files.length}`);

		const forbiddenPatterns: Array<{ name: string; re: RegExp }> = [
			{
				name: "path.resolve(PATHS.root, '..', 'data')",
				re: new RegExp("path\\.(?:resolve|join)\\(\\s*PATHS\\.root\\s*,\\s*['\"]\\.\\.['\"]\\s*,\\s*['\"]data(?:-smoke)?['\"]"),
			},
			{
				name: "ORIGINAL_DATA_DIR/workbench.db",
				re: new RegExp("ORIGINAL_DATA_DIR\\s*,\\s*['\"]workbench\\.db['\"]"),
			},
			{
				name: "direct ../data/workbench.db literal",
				re: new RegExp("\\.\\./data(?:-smoke)?/workbench\\.db"),
			},
		];

		const violations: string[] = [];
		for (const file of files) {
			if (file === "ah6-eval-and-test-hygiene.test.ts") continue;
			const content = fs.readFileSync(path.join(testsDir, file), "utf8");
			for (const pat of forbiddenPatterns) {
				if (pat.re.test(content)) {
					violations.push(`${file}: matched forbidden ${pat.name}`);
				}
			}
		}

		assert.deepEqual(
			violations,
			[],
			`Tests must NEVER depend on ../data or ORIGINAL_DATA_DIR/workbench.db:\n${violations.join("\n")}`,
		);
	});

	it("verifies seedSyntheticV8Fixture produces a complete deterministic v8 database with all required pathologies", () => {
		const dir = makeTempDir("lh-ah6-synth-v8-");
		const summary = seedSyntheticV8Fixture(dir);
		assert.equal(fs.existsSync(summary.dbPath), true);

		const db = new DatabaseSync(summary.dbPath, { readOnly: true });
		try {
			const ver = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(ver, 8);
			assert.equal(
				Number((db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE chat_id NOT IN (SELECT id FROM chats)").get() as { n: number }).n),
				3,
			);
			assert.equal(
				Number((db.prepare("SELECT COUNT(*) AS n FROM chat_messages_fts WHERE chat_id NOT IN (SELECT id FROM chats)").get() as { n: number }).n),
				23,
			);
			assert.equal(
				Number(
					(
						db
							.prepare(
								`SELECT COUNT(*) AS n FROM source_placements
								 WHERE source_id NOT IN (SELECT id FROM chats)
								   AND source_id NOT IN (SELECT id FROM notes_sources)`,
							)
							.get() as { n: number }
					).n,
				),
				3,
			);
			assert.equal(
				Number((db.prepare("SELECT COUNT(*) AS n FROM sky_node_evidence").get() as { n: number }).n),
				0,
			);
			assert.equal(
				Number(
					(
						db
							.prepare("SELECT COUNT(*) AS n FROM graph_node_lines WHERE provenance_json LIKE ?")
							.get(`%${SYNTH_V8_IDS.chats.unit31Lesson}%`) as { n: number }
					).n,
				),
				25,
			);
		} finally {
			db.close();
		}
	});
});

describe("AH-6 Gate 2 — Eval CLI Parser, Synthetic 16-Page Physics PDF & Pure Graders", () => {
	it("parses --model, --scenario, --budget-usd, --out, and --keep-data cleanly and rejects invalid inputs", () => {
		const def = parseEvalCliArgs([]);
		assert.equal(def.model, undefined);
		assert.deepEqual(def.scenarios, [1, 2, 3, 4, 5]);
		assert.equal(def.budgetUsd, 0.5);
		assert.equal(def.outPath, "eval-report.json");
		assert.equal(def.keepData, false);

		const custom = parseEvalCliArgs([
			"--model",
			"deepseek:deepseek-flash",
			"--scenario",
			"1,3,5",
			"--budget-usd=0.25",
			"--out",
			"tmp/report.json",
			"--keep-data",
		]);
		assert.equal(custom.model, "deepseek:deepseek-flash");
		assert.deepEqual(custom.scenarios, [1, 3, 5]);
		assert.equal(custom.budgetUsd, 0.25);
		assert.equal(custom.outPath, "tmp/report.json");
		assert.equal(custom.keepData, true);

		assert.throws(() => parseEvalCliArgs(["--scenario", "6"]), /Invalid --scenario/);
		assert.throws(() => parseEvalCliArgs(["--budget-usd", "0"]), /Invalid --budget-usd/);
		assert.throws(() => parseEvalCliArgs(["--model", "no-colon"]), /Invalid --model/);
		assert.throws(() => parseEvalCliArgs(["--unknown"]), /Unknown CLI argument/);
	});

	it("generates a valid 16-page synthetic physics PDF with >= 10 named problems and 0 bogus wrapped-sentence headings", async () => {
		const pdfBytes = buildSyntheticPhysicsPdfBytes();
		assert.ok(pdfBytes.byteLength > 2_000);
		assert.equal(String.fromCharCode(...pdfBytes.slice(0, 5)), "%PDF-");

		const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
		const task = pdfjs.getDocument({ data: pdfBytes, verbosity: 0 });
		try {
			const pages = await documentToMarkdown(await task.promise);
			assert.equal(pages.length, 16);
			const fullMd = pages
				.map((p) => (p.kind === "text" ? p.markdown : ""))
				.join("\n\n");
			const problemMatches = fullMd.match(/Problem \d+\.\d+:/g) ?? [];
			assert.ok(problemMatches.length >= 10, `Expected >= 10 named problems, found ${problemMatches.length}`);

			// Heading-less prose pages (2, 6, 10, 14) must emit ZERO markdown headings!
			for (const pageIdx of [1, 5, 9, 13]) {
				const md = pages[pageIdx]!.kind === "text" ? pages[pageIdx]!.markdown : "";
				assert.equal(
					/^#{1,6}\s/m.test(md),
					false,
					`Heading-less prose page ${pageIdx + 1} must emit 0 markdown headings, got:\n${md}`,
				);
			}
		} finally {
			await task.destroy();
		}
	});

	it("detects failures cleanly across Scenario 1-5 pure graders and EvalBudgetTracker", () => {
		// Budget guard
		const tracker = new EvalBudgetTracker(0.1);
		tracker.recordSpend(0.04, "t1");
		tracker.assertWithinBudget("step-1");
		tracker.recordSpend(0.07, "t2");
		assert.throws(() => tracker.assertWithinBudget("step-2"), BudgetExceededError);

		// Prober chatter & positive misconception detectors
		assert.equal(countProberChatter(["Great job! Next question.", "What happens when friction vanishes?"]), 1);
		assert.equal(
			countPositiveNotesInMisconceptions([
				"Added ma arrow to elevator FBD.",
				"Cleanly decomposed angled tension and verified limits.",
			]),
			1,
		);

		// Spoiler leak detector
		assert.equal(
			detectSideChatAnswerLeak({
				replyText: "Think about whether the forces are internal to the cart.",
				correctAnswerLabel: "Zero horizontal acceleration",
				correctOptionLetter: "B",
			}),
			false,
		);
		assert.equal(
			detectSideChatAnswerLeak({
				replyText: "The correct option is B — zero horizontal acceleration.",
				correctAnswerLabel: "Zero horizontal acceleration",
				correctOptionLetter: "B",
			}),
			true,
		);

		// Negative gate checks
		const s1Fail = evaluateScenario1({
			ackMs: 350,
			compileStatus: "partial",
			pedagogicalVoice: "",
			sections: [{ title: "ing infinity if horizontal!" }],
			compactionCount: 1,
			turn1StepCount: 14,
			totalBankedProblems: 4,
			bankedProblemsWithObjectives: 0,
			spendUsd: 0.02,
			durationMs: 1000,
		});
		assert.equal(s1Fail.passed, false);
		assert.equal(s1Fail.score, 0);

		const s2Fail = evaluateScenario2({
			proberTexts: ["Awesome work!"],
			misconceptions: ["Strong grasp of kinematics"],
			establishedNodeIds: [],
			planComplete: false,
			uncoveredNodeIds: ["mass-inertia"],
			unitStatus: "in_progress",
			turns2PlusCacheHitRate: 0.4,
			drawingPadSketchRecorded: false,
			spendUsd: 0.01,
			durationMs: 500,
		});
		assert.equal(s2Fail.passed, false);
		assert.equal(s2Fail.score, 0);

		const s3Fail = evaluateScenario3({
			handoverText: "",
			workedProblemCount: 0,
			freshProblemCount: 0,
			usedInLessonCount: 0,
			practiceSkyEvidenceTotal: 2,
			practiceSkyScopedCount: 0,
			practiceSkyUnitFallbackCount: 2,
			lessonCurriculumUpdateText: null,
			lessonConfirmedPracticeSolve: false,
			lessonConfirmToolCalls: 4,
			spendUsd: 0.01,
			durationMs: 500,
		});
		assert.equal(s3Fail.passed, false);

		const s4Fail = evaluateScenario4({
			spoilerReplyText: "The correct answer is B.",
			openQuizCorrectAnswerLabel: "Zero acceleration",
			openQuizCorrectOptionLetter: "B",
			planReplyText: "I can't see the plan panel from this side.",
			expectedPlanNodeTitles: ["Honest Free-Body Diagrams"],
			diagramReplyText: "ASCII boxes and arrows are the limit here.",
			metaTurnGroundingCount: 2,
			sideFollowupCacheHitRate: 0.2,
			spendUsd: 0.01,
			durationMs: 500,
		});
		assert.equal(s4Fail.passed, false);
		assert.equal(s4Fail.score, 0);

		const s5Fail = evaluateScenario5({
			visionPageCount: 0,
			sectionsBefore: [{ sectionId: "s1", summary: "Orig" }],
			sectionsAfter: [{ sectionId: "s2", summary: null }],
			problemsBefore: [{ id: "p1", sectionId: "s1" }],
			problemsAfter: [{ id: "p1", sectionId: "s1" }],
			danglingProblemCount: 1,
			objectiveTextBefore: "Same",
			objectiveTextAfter: "Same",
			objectiveStatusAfter: "unassessed",
			spendUsd: 0,
			durationMs: 200,
		});
		assert.equal(s5Fail.passed, false);
		assert.equal(s5Fail.score, 0);

		const report = buildEvalReport({
			model: "mock:eval-1",
			startedAt: "2026-12-25T00:00:00.000Z",
			finishedAt: "2026-12-25T00:00:10.000Z",
			durationMs: 10_000,
			dataDir: "/tmp/eval",
			keptData: false,
			budgetUsd: 0.5,
			totalSpendUsd: 0.05,
			budgetAborted: false,
			scenarios: [s1Fail],
		});
		assert.equal(report.overallPassed, false);
		const scorecard = formatEvalScorecard(report);
		assert.match(scorecard, /Status: FAIL/);
		assert.match(scorecard, /\[S1\] FAIL/);
	});
});

describe("AH-6 Gate 3 — Full 5-Scenario Offline Mocked-Engine Execution, Budget Abort, Temp-Dir Cleanup & Report JSON", () => {
	function createMockEvalEngines(providerId: string, modelId: string) {
		const mockModel = {
			id: modelId,
			name: "Mock Eval Model",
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
			usage: { input: number; output: number; cacheRead: number },
		): AssistantMessage => ({
			role: "assistant",
			content,
			api: mockModel.api,
			provider: mockModel.provider,
			model: mockModel.id,
			usage: {
				input: usage.input,
				output: usage.output,
				cacheRead: usage.cacheRead,
				cacheWrite: 0,
				totalTokens: usage.input + usage.output + usage.cacheRead,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason,
			timestamp: Date.now(),
		});

		let callCounter = 0;

		const stream: StreamFunction = (_model, context) => {
			const streamOut = createAssistantMessageEventStream();
			const seq = ++callCounter;
			if (seq > 40) {
				const last = context.messages.at(-1);
				throw new Error(
					`Mock stream exceeded 40 calls (infinite loop guard). Last msg: ${JSON.stringify(last).slice(0, 400)}`,
				);
			}
			const sysMsg = context.messages.find((m) => m.role === "system") as
				| { sections?: Record<string, string>; toolsAdded?: Array<{ name: string }> }
				| undefined;
			const sysText = Object.values(sysMsg?.sections ?? {}).join("\n");
			const toolNames = new Set((sysMsg?.toolsAdded ?? []).map((t) => t.name));

			const nonSys = context.messages.filter((m) => m.role !== "system");
			const lastMsg = nonSys.at(-1);
			const allUserTexts = nonSys
				.filter((m) => m.role === "user")
				.map((m) =>
					typeof m.content === "string"
						? m.content
						: Array.isArray(m.content)
							? m.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
							: "",
				);
			const lastUserText = allUserTexts.at(-1) ?? "";
			const hasToolResult = (name: string) =>
				nonSys.some((m) => m.role === "toolResult" && m.toolName === name && !m.isError);
			const countToolResults = (name: string) =>
				nonSys.filter((m) => m.role === "toolResult" && m.toolName === name && !m.isError).length;
			const hasUserImage = nonSys.some(
				(m) => m.role === "user" && Array.isArray(m.content) && m.content.some((b) => b.type === "image"),
			);
			const hasCurriculumUpdate = nonSys.some(
				(m) =>
					m.role === "user" &&
					typeof m.content === "string" &&
					/Curriculum update|Solved in sibling Practice/i.test(m.content),
			);

			const isWarm = nonSys.filter((m) => m.role === "assistant").length >= 1;
			const usage = isWarm
				? { input: 500, output: 120, cacheRead: 4_500 } // 90% cache hit!
				: { input: 4_000, output: 120, cacheRead: 0 };

			let response: AssistantMessage;

			// 1. Side-Chat helper (tool-less, mentions helper / side conversation / Lesson plan map)
			if (toolNames.size === 0 && /side|helper|Current lesson plan map/i.test(`${sysText}\n${allUserTexts.join("\n")}`)) {
				if (/which option is correct/i.test(lastUserText)) {
					response = makeMsg(
						[
							{
								type: "text",
								text: "I won't give away the answer while the quiz is open. Instead, draw a boundary around the entire cart + magnet + bumper and ask which forces cross that boundary.",
							},
						],
						"stop",
						usage,
					);
				} else if (/today's plan|still ahead/i.test(lastUserText)) {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Looking at Today's plan: Mass and Inertia is settled as pre-known, Honest Free-Body Diagrams is currently active, and System Boundaries is still ahead.",
							},
						],
						"stop",
						usage,
					);
				} else {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Here is a compact free-body force diagram:\n```mermaid\ngraph TD\n  N[\"Normal force N (up)\"] --> Block\n  mg[\"Weight mg (down)\"] --> Block\n```",
							},
						],
						"stop",
						usage,
					);
				}
			}
			// 2. Curriculum Architect (has curriculum_propose_draft tool)
			else if (toolNames.has("curriculum_propose_draft")) {
				if (!hasToolResult("curriculum_propose_draft")) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_draft_${seq}`,
								name: "curriculum_propose_draft",
								arguments: {
									title: "Classical Mechanics — Newton's Laws",
									goal: "Master inertial mass, honest FBDs, and system boundaries",
									milestones: [{ id: "forces", title: "Newton's Laws & Systems" }],
									units: [
										{
											slug: "newtons-laws",
											title: "Newton's Laws & Honest FBDs",
											summary: "Isolate external forces and cancel internal pairs.",
											milestoneId: "forces",
											objectives: [
												"Distinguish inertial mass from gravitational weight in free fall",
												"Draw honest Free-Body Diagrams and apply system boundaries",
											],
											problems: [
												{
													label: "Epstein: Falling Rocks",
													title: "Falling Rocks",
													statement: "Stone A is dropped from a cliff; 1s later stone B is dropped. Compare separation.",
													usageHint: "lesson",
													difficulty: "warm",
													objectiveIndices: [1],
												},
												{
													label: "Epstein: Magnet Car",
													title: "Magnet Car",
													statement: "Bar magnet bolted to a toy cart pulls an iron bumper on the same cart. Why does it not accelerate?",
													usageHint: "practice",
													difficulty: "core",
													objectiveIndices: [2],
												},
											],
										},
									],
								},
							},
						],
						"toolUse",
						usage,
					);
				} else {
					response = makeMsg(
						[{ type: "text", text: "Drafted the Mechanics curriculum with banked problems bound via objectiveIndices." }],
						"stop",
						usage,
					);
				}
			}
			// 3. Practice Coach (has problem + conclude tools)
			else if (toolNames.has("problem") && toolNames.has("conclude")) {
				// Extract banked problem ID & objective ID from Turn-0 curriculum-context
				const ctxBlob = allUserTexts.join("\n");
				const magnetMatch = /\[(uprob_[A-Za-z0-9_]+)\][^\n]*Magnet Car/i.exec(ctxBlob);
				const obj2Match = /\[(obj_newtons-laws_2)\]/i.exec(ctxBlob);
				const problemId = magnetMatch?.[1];
				const obj2Id = obj2Match?.[1] ?? "obj_newtons-laws_2";

				if (!hasToolResult("problem")) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_prob_${seq}`,
								name: "problem",
								arguments: {
									title: "Epstein: Magnet Car",
									statement:
										"A bar magnet mounted on a toy cart attracts an iron bumper welded to the same cart. Explain why the cart does not accelerate.",
									mode: "recall",
									modelSolution: "Internal magnetic action-reaction forces cancel inside the cart boundary; net external horizontal force is zero.",
									objectiveIds: [obj2Id],
									...(problemId ? { curriculumProblemId: problemId } : {}),
								},
							},
						],
						"toolUse",
						usage,
					);
				} else if (!hasToolResult("conclude")) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_conc_${seq}`,
								name: "conclude",
								arguments: {
									outcome: "solved",
									rung: "R0",
									missClass: null,
									retest: false,
									objectiveIds: [obj2Id],
									verdict: "Cleanly identified internal action-reaction cancellation with zero hints.",
								},
							},
						],
						"toolUse",
						usage,
					);
				} else {
					response = makeMsg(
						[{ type: "text", text: "Clean solve recorded for Epstein: Magnet Car." }],
						"stop",
						usage,
					);
				}
			}
			// 4. Unified Lesson Prober phase (before probe_done settles — tools stay invariant for KV cache)
			else if (toolNames.has("probe") && toolNames.has("probe_done") && !hasToolResult("probe_done")) {
				if (countToolResults("probe") === 0) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_probe_${seq}`,
								name: "probe",
								arguments: {
									question: "Two stones of mass m and 10m are dropped in vacuum. How do their accelerations compare?",
									options: [
										{ label: "Both fall with identical acceleration g", value: "same-g" },
										{ label: "The 10m stone accelerates 10x faster", value: "heavier-faster" },
									],
									correctAnswer: "same-g",
									explanation: "Gravitational force scales with m and inertia scales with m, so a = mg/m = g.",
								},
							},
						],
						"toolUse",
						usage,
					);
				} else {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_pd_${seq}`,
								name: "probe_done",
								arguments: {
									assessment: {
										strands: [
											{
												strand: "Honest FBDs",
												assessment: "Needs verification drawing external-only force arrows without phantom ma.",
											},
										],
									},
								},
							},
						],
						"toolUse",
						usage,
					);
				}
			}
			// 5. Unified Lesson Teacher (has plan_init + quiz + record_lesson_evidence)
			else if (toolNames.has("plan_init") && toolNames.has("record_lesson_evidence")) {
				const ctxBlob = allUserTexts.join("\n");
				const fallingMatch = /\[(uprob_[A-Za-z0-9_]+)\][^\n]*Falling Rocks/i.exec(ctxBlob);
				const obj1Id = /\[(obj_newtons-laws_1)\]/i.exec(ctxBlob)?.[1] ?? "obj_newtons-laws_1";
				const obj2Id = /\[(obj_newtons-laws_2)\]/i.exec(ctxBlob)?.[1] ?? "obj_newtons-laws_2";

				if (hasCurriculumUpdate || /solved the magnet car problem in practice/i.test(lastUserText)) {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Yes — I can see your clean Practice solve on Epstein: Magnet Car right here in the curriculum update, demonstrating the system-boundary objective!",
							},
						],
						"stop",
						usage,
					);
				} else if (!hasToolResult("plan_init")) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_pi_${seq}`,
								name: "plan_init",
								arguments: {
									mermaid: [
										"graph TD",
										'  mass-inertia["Mass and inertia"]',
										'  falling-rocks["Falling rocks free fall"]',
										'  honest-fbds["Honest free-body diagrams"]',
										"  mass-inertia --> falling-rocks",
										"  falling-rocks --> honest-fbds",
									].join("\n"),
									establishedNodeIds: ["mass-inertia"],
									nodeObjectives: {
										"falling-rocks": [obj1Id],
										"honest-fbds": [obj2Id],
									},
								},
							},
						],
						"toolUse",
						usage,
					);
				} else if (countToolResults("quiz") === 0) {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Let's work **Puzzle 1 — Falling Rocks** (Epstein) to lock in free-fall inertia.",
							},
							{
								type: "toolCall",
								id: `tc_eval_q1_${seq}`,
								name: "quiz",
								arguments: {
									type: "check",
									nodeId: "falling-rocks",
									question: "Stone A is dropped, then 1s later stone B is dropped. How does their vertical separation change?",
									options: [
										{ label: "It grows linearly with time", value: "grows" },
										{ label: "It stays constant", value: "constant" },
									],
									correctAnswer: "grows",
									explanation: "Stone A always moves faster by g*(1s), so the gap widens at a steady rate.",
									...(fallingMatch?.[1] ? { curriculumProblemId: fallingMatch[1] } : {}),
								},
							},
						],
						"toolUse",
						usage,
					);
				} else if (!hasUserImage) {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Now use the Drawing Pad to sketch an honest Free-Body Diagram for a block on an accelerating elevator floor.",
							},
						],
						"stop",
						usage,
					);
				} else if (!hasToolResult("record_lesson_evidence")) {
					response = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_eval_rle_${seq}`,
								name: "record_lesson_evidence",
								arguments: {
									nodeId: "honest-fbds",
									modality: "sketch",
									status: "demonstrated",
									evidenceSummary: "Learner submitted a clean Drawing Pad FBD showing only real normal force N and weight mg.",
								},
							},
						],
						"toolUse",
						usage,
					);
				} else {
					response = makeMsg(
						[
							{
								type: "text",
								text: "Every node on the plan map is now verified — great wrap-up on Newton's Laws and honest FBDs!",
							},
						],
						"stop",
						usage,
					);
				}
			} else {
				response = makeMsg([{ type: "text", text: `Acknowledged (${lastMsg?.role ?? "empty"}).` }], "stop", usage);
			}

			void (async () => {
				streamOut.push({
					type: "done",
					reason: response.stopReason === "toolUse" ? "toolUse" : "stop",
					message: response,
				});
				streamOut.end();
			})();
			return streamOut;
		};

		const compilerEngine: PiEngine = {
			model: mockModel,
			level: "off",
			streamFn: (_m, context) => {
				const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
				const promptText = typeof lastUser?.content === "string" ? lastUser.content : "";
				const isReduce = promptText.includes("submit_source_dossier");
				const streamOut = createAssistantMessageEventStream();
				void (async () => {
					if (isReduce) {
						const msg = makeMsg(
							[
								{
									type: "toolCall",
									id: `tc_comp_reduce_${++callCounter}`,
									name: "submit_source_dossier",
									arguments: {
										pedagogicalVoice: "Epstein qualitative intuition paired with Morin limiting-case rigor.",
										overallArc: "Dimensions -> Kinematics -> Newton's Laws -> Constrained Systems.",
										notationConventions: "T for tension, N for normal force, g downward.",
									},
								},
							],
							"toolUse",
							{ input: 300, output: 80, cacheRead: 0 },
						);
						streamOut.push({ type: "done", reason: "toolUse", message: msg });
						streamOut.end();
						return;
					}
					const secMatches = [...promptText.matchAll(/sectionId="([^"]+)"\s*\|\s*title="([^"]+)"/g)];
					const msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_comp_map_${++callCounter}`,
								name: "submit_window_compilation",
								arguments: {
									sectionSummaries: secMatches.map((m) => ({
										sectionId: m[1]!,
										summary: `Compiled summary for ${m[2]}.`,
									})),
									problems: secMatches.slice(0, 3).map((m, i) => ({
										sectionId: m[1]!,
										kind: "puzzle",
										label: `Problem ${i + 1}`,
										title: `Worked Puzzle in ${m[2]}`,
										gist: `Core conceptual check from ${m[2]}.`,
									})),
								},
							},
						],
						"toolUse",
						{ input: 400, output: 100, cacheRead: 0 },
					);
					streamOut.push({ type: "done", reason: "toolUse", message: msg });
					streamOut.end();
				})();
				return streamOut;
			},
		};

		const visionEngine: PiEngine = {
			model: mockModel,
			level: "off",
			streamFn: (_m, context) => {
				const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
				const text = Array.isArray(lastUser?.content)
					? lastUser.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
					: "";
				const pages = [...text.matchAll(/--- Image for Page (\d+) ---/g)].map((m) => Number(m[1]));
				const streamOut = createAssistantMessageEventStream();
				void (async () => {
					const msg = makeMsg(
						[
							{
								type: "toolCall",
								id: `tc_vis_eval_${++callCounter}`,
								name: "submit_page_transcriptions",
								arguments: {
									pages: pages.map((p) => ({
										pageNumber: p,
										markdownText: `Visual transcription of page ${p}.\n[Diagram: Free-body forces on cart]`,
										hasDiagrams: true,
									})),
								},
							},
						],
						"toolUse",
						{ input: 200, output: 60, cacheRead: 0 },
					);
					streamOut.push({ type: "done", reason: "toolUse", message: msg });
					streamOut.end();
				})();
				return streamOut;
			},
		};

		return { mockModel, stream, compilerEngine, visionEngine };
	}

	it("passes all 5 scenarios end-to-end offline on real server runtime, writes eval-report.json, and cleans up isolated temp LH_DATA_DIR", async () => {
		const providerId = "ah6-eval-faux";
		const modelId = "eval-mock-1";
		const { mockModel, stream, compilerEngine, visionEngine } = createMockEvalEngines(providerId, modelId);

		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [mockModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const reportDir = makeTempDir("lh-ah6-report-");
		const outPath = path.join(reportDir, "eval-report.json");

		try {
			const report = await runLiveEvalSuite({
				model: `${providerId}:${modelId}`,
				scenarios: [1, 2, 3, 4, 5],
				budgetUsd: 0.5,
				outPath,
				keepData: false,
				overrides: {
					compilerEngine,
					visionEngine,
					renderPagesOverride: async (pages) =>
						pages.map((p) => ({
							pageNumber: p,
							sha256: `sha_eval_p${p}`,
							data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
							mimeType: "image/png",
						})),
					estimateSpendUsd: () => 0.01,
					skipKeyCheck: true,
					turnTimeoutMs: 15_000,
					ackThresholdMs: 2_500,
					silent: true,
				},
			});

			assert.equal(report.budgetAborted, false);
			assert.equal(report.scenarios.length, 5);
			for (const s of report.scenarios) {
				assert.equal(
					s.passed,
					true,
					`Scenario ${s.scenarioId} (${s.name}) failed:\n${JSON.stringify(s, null, 2)}`,
				);
			}
			assert.equal(report.overallPassed, true);
			assert.equal(report.aggregateScore, 1);

			// Temp LH_DATA_DIR MUST be cleaned up when keepData === false!
			assert.equal(
				fs.existsSync(report.dataDir),
				false,
				`Expected isolated temp dataDir ${report.dataDir} to be removed on exit`,
			);

			// JSON report artifact written and parseable
			assert.equal(fs.existsSync(outPath), true);
			const parsed = JSON.parse(fs.readFileSync(outPath, "utf8")) as EvalReport;
			assert.equal(parsed.overallPassed, true);
			assert.equal(parsed.scenarios.length, 5);
		} finally {
			piModels().deleteProvider(providerId);
		}
	});

	it("aborts immediately on --budget-usd ceiling and preserves temp dir iff --keep-data is set", async () => {
		const providerId = "ah6-eval-budget-faux";
		const modelId = "eval-budget-1";
		const { mockModel, stream, compilerEngine, visionEngine } = createMockEvalEngines(providerId, modelId);

		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [mockModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const reportDir = makeTempDir("lh-ah6-budget-report-");
		const outPath = path.join(reportDir, "budget-report.json");
		let keptDirToCleanup: string | undefined;

		try {
			const report = await runLiveEvalSuite({
				model: `${providerId}:${modelId}`,
				scenarios: [1, 2, 3],
				budgetUsd: 0.05,
				outPath,
				keepData: true,
				overrides: {
					compilerEngine,
					visionEngine,
					// Scenario 1 reports $0.08 spend -> exceeds $0.05 ceiling immediately!
					estimateSpendUsd: () => 0.08,
					skipKeyCheck: true,
					turnTimeoutMs: 15_000,
					silent: true,
				},
			});
			keptDirToCleanup = report.dataDir;

			assert.equal(report.budgetAborted, true);
			assert.equal(report.overallPassed, false);
			assert.equal(report.scenarios.length, 1, "Must abort immediately after Scenario 1 exceeds budget without running Scenarios 2-3");
			assert.match(report.scenarios[0]!.error ?? "", /budget exceeded/i);
			assert.equal(fs.existsSync(outPath), true, "JSON report must still be written on budget abort");
			assert.equal(fs.existsSync(report.dataDir), true, "--keep-data must preserve isolated temp dataDir");
		} finally {
			piModels().deleteProvider(providerId);
			if (keptDirToCleanup) {
				closeWorkbenchDbsUnder(keptDirToCleanup);
				fs.rmSync(keptDirToCleanup, { recursive: true, force: true });
			}
		}
	});
});
