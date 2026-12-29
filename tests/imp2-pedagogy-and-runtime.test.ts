/**
 * IMP-2 (`P-WS2` + `P-WS3`) Unit Verification Suite:
 *  - Generalized E-01: 100% chunk coverage across leading, interstitial, AND trailing uncovered chapter spans
 *  - E-02: `clampAtSentenceBoundary`, deterministic author-label extraction, compiler version v2
 *  - E-05: `buildExtractionPedagogyNote` pitfall regex (`Book-specific` / `Common` / `Threshold` pitfalls)
 *  - R-02: Clicked `problemId` propagation, smart-resume guard, and `[Requested Problem — Launch Focus]`
 *  - R-03 & E-04 & Ruling O-1: Strict `spacedRevisits` opt-in gating (`false` vs `true`) across Turn-0 & `curriculum_inspect`
 *  - R-04: Mid-lesson `plan_init` rewrite `droppedVerifiedSlugs` non-blocking warning
 *  - R-05 & Prompt Hygiene: Data-only Turn-0, bare Sky IDs, `[p.id]` handover labels, zero `"Study Atlas"`
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	buildCorpusSections,
	formatLessonHandoverForContext,
	newUserMessage,
	partitionSectionsIntoWindows,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	clampAtSentenceBoundary,
	extractAuthorLabelFromTitle,
} from "../src/agent/subagents/corpus-compiler.ts";
import { buildExtractionPedagogyNote } from "../src/agent/subagents/extraction-stages.ts";
import { composeInstructions } from "../src/agent/teacher-agent.ts";
import { createCurriculumInspectTool } from "../src/agent/tools/curriculum.ts";
import { createLessonPlanLedger, planTools } from "../src/agent/tools/plan.ts";
import { CURRENT_CORPUS_COMPILER_VERSION } from "../src/store/corpus-compilation.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { recordCurriculumProblemAttempt } from "../src/store/curriculum-problems.ts";
import {
	activateDraftCurriculum,
	buildArchitectContextText,
	buildUnitContextText,
	bypassCurriculumUnit,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { createCurriculumInspectContext } from "../src/server/turn-dispatch.ts";
import { stores } from "../src/server/stores.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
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

const STAMPS = {
	api: "anthropic-messages",
	provider: "anthropic",
	model: "test-model",
	usage: {
		input: 10,
		output: 10,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 20,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
} as const;

describe("IMP-2 E-01 — Generalized 100% Leaf Chunk Coverage in corpus-structure.ts", () => {
	it("emits synthetic leaf subsections for leading, interstitial, AND trailing uncovered chunks so partitionSectionsIntoWindows achieves 100% coverage", () => {
		const chunks = [
			// Leading uncovered span (Problem 1.1 before first ## subsection)
			{
				chunkIndex: 0,
				sectionPath: ["Chapter 1: Kinematics"],
				pageStart: 1,
				pageEnd: 1,
				text: "Opening intuition before equations. Problem 1.1: Two trains approach.",
				tokenEstimate: 400,
			},
			// L2 subsection 1
			{
				chunkIndex: 1,
				sectionPath: ["Chapter 1: Kinematics", "1.2 Constant Acceleration"],
				pageStart: 2,
				pageEnd: 2,
				text: "Velocity and displacement slices. Problem 1.2: Falling stone.",
				tokenEstimate: 400,
			},
			// Interstitial uncovered span (between 1.2 and 1.3)
			{
				chunkIndex: 2,
				sectionPath: ["Chapter 1: Kinematics"],
				pageStart: 3,
				pageEnd: 3,
				text: "Interstitial bridge discussion on graphical areas.",
				tokenEstimate: 350,
			},
			// L2 subsection 2
			{
				chunkIndex: 3,
				sectionPath: ["Chapter 1: Kinematics", "1.3 Relative Motion"],
				pageStart: 4,
				pageEnd: 4,
				text: "Galilean frames. Problem 1.3: River crossing.",
				tokenEstimate: 400,
			},
			// Trailing uncovered span (end-of-chapter problems without ## heading)
			{
				chunkIndex: 4,
				sectionPath: ["Chapter 1: Kinematics"],
				pageStart: 5,
				pageEnd: 5,
				text: "Problem 1.4: End-of-chapter synthesis puzzle.",
				tokenEstimate: 450,
			},
			// Single-subsection chapter with leading uncovered chunk
			{
				chunkIndex: 5,
				sectionPath: ["Chapter 2: Forces"],
				pageStart: 6,
				pageEnd: 6,
				text: "Problem 2.1: Opening inertia teaser.",
				tokenEstimate: 400,
			},
			{
				chunkIndex: 6,
				sectionPath: ["Chapter 2: Forces", "2.2 Free-Body Diagrams"],
				pageStart: 7,
				pageEnd: 7,
				text: "Isolate each mass cleanly. Problem 2.2: Hanging blocks.",
				tokenEstimate: 400,
			},
		];

		const sections = buildCorpusSections({
			corpusSourceId: "csrc_e01_test",
			title: "Synthetic Mechanics",
			format: "markdown",
			storageKind: "blob",
			chunks,
		});

		const s1Opening = sections.find((s) => s.sectionId === "s1.0");
		assert.ok(s1Opening, "leading uncovered span must emit s1.0");
		assert.equal(s1Opening.title, "Chapter 1: Kinematics — Opening");
		assert.equal(s1Opening.chunkStart, 0);
		assert.equal(s1Opening.chunkEnd, 0);

		const s2Opening = sections.find((s) => s.sectionId === "s2.0");
		assert.ok(s2Opening, "single-subsection chapter with leading chunk must emit s2.0");
		assert.equal(s2Opening.chunkStart, 5);
		assert.equal(s2Opening.chunkEnd, 5);

		const windows = partitionSectionsIntoWindows(sections);
		const coveredChunkIndices = new Set<number>();
		for (const win of windows) {
			for (const sec of win.sections) {
				for (let idx = sec.chunkStart; idx <= sec.chunkEnd; idx++) {
					assert.equal(
						coveredChunkIndices.has(idx),
						false,
						`chunk ${idx} must not be double-billed across leaf sections`,
					);
					coveredChunkIndices.add(idx);
				}
			}
		}

		assert.deepEqual(
			[...coveredChunkIndices].sort((a, b) => a - b),
			[0, 1, 2, 3, 4, 5, 6],
			"partitionSectionsIntoWindows must achieve mathematically 100% chunk coverage across leading, interstitial, and trailing spans",
		);
	});
});

describe("IMP-2 E-02 & E-05 — Sentence-Boundary Clamping, Label Post-Fill, Compiler v2 & Pitfall Regex", () => {
	it("clamps at sentence boundaries or word boundaries without slicing mid-word", () => {
		const prose =
			"First sentence introduces kinematics clearly. Second sentence builds Newton's laws from momentum. Third sentence discusses double-counted pseudo forces in accelerating frames.";
		const clampedSentence = clampAtSentenceBoundary(prose, 110);
		assert.equal(
			clampedSentence,
			"First sentence introduces kinematics clearly. Second sentence builds Newton's laws from momentum.",
		);
		assert.ok(clampedSentence.length <= 110);

		const singleLongSentence =
			"An author lens focusing on limiting cases, dimensional consistency, and double-counted pseudo forces without premature algebra";
		const clampedWord = clampAtSentenceBoundary(singleLongSentence, 72);
		assert.ok(clampedWord.length <= 72);
		assert.ok(clampedWord.endsWith("…"));
		assert.ok(!clampedWord.endsWith("pseudo…") && !/\bconsist…$/.test(clampedWord), "must not cut mid-word");
	});

	it("extracts numbered and named author labels from problem titles deterministically and bumps compiler version to 2", () => {
		assert.equal(CURRENT_CORPUS_COMPILER_VERSION, 2);
		assert.equal(extractAuthorLabelFromTitle("Morin Problem 4.1 — Coefficients of friction"), "Morin Problem 4.1");
		assert.equal(extractAuthorLabelFromTitle("Problem 1.2: Atwood acceleration"), "Problem 1.2");
		assert.equal(extractAuthorLabelFromTitle("Epstein: Magnet Car — Newton's third law"), "Epstein: Magnet Car");
		assert.equal(extractAuthorLabelFromTitle("DP-A Frog 1"), "DP-A");
		assert.equal(extractAuthorLabelFromTitle("Compare static and kinetic friction"), null);
	});

	it("matches Book-specific, Common, and Threshold pitfalls in buildExtractionPedagogyNote (E-05)", () => {
		const msg: LhMessage = {
			id: "m_ctx",
			role: "custom",
			customType: "curriculum-context",
			content: [
				"[Curriculum context] Curriculum: \"Mechanics\"",
				"Pedagogical spine for this step:",
				"- Threshold pitfalls:",
				"- Common pitfalls:",
				"- Book-specific pitfalls:",
			].join("\n"),
			details: { curriculumId: "curr_e05", role: "lesson", revision: 1 },
			display: false,
			timestamp: Date.now(),
		};
		const note = buildExtractionPedagogyNote([msg]);
		assert.match(note, /- Threshold pitfalls:/);
		assert.match(note, /- Common pitfalls:/);
		assert.match(note, /- Book-specific pitfalls:/);
	});
});

describe("IMP-2 R-02, R-03, E-04 & Ruling O-1 — problemId Propagation & Strict spacedRevisits Gating", () => {
	it("guards smart-resume by problemId, enriches opening prompt, and renders [Requested Problem — Launch Focus]", () => {
		useIsolatedDataDir("lh-imp2-r02-");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master forces" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{
					slug: "friction",
					title: "Static and Kinetic Friction",
					objectives: ["Distinguish static bound from kinetic friction", "Compute equilibrium forces on inclines"],
					problems: [
						{
							label: "Morin 4.1",
							title: "Block on Flat Table",
							statement: "A block rests on a horizontal table with coefficient mu_s.",
							usageHint: "practice",
							difficulty: "warm",
							objectiveIndices: [1],
						},
						{
							label: "Morin 4.17",
							title: "Up and Down an Incline",
							statement: "Compare the time up vs. time down a rough incline of angle theta.",
							usageHint: "practice",
							difficulty: "core",
							objectiveIndices: [1, 2],
						},
					],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const [p1, p2] = activated.problemsByUnit![unit.id]!;

		// Launch Practice specifically for p1
		const s1 = startUnitSession({
			curriculumId: currId,
			unitId: unit.id,
			role: "practice",
			problemId: p1!.id,
		});
		assert.equal(s1.resumed, false);
		assert.match(s1.suggestedOpeningPrompt, /Morin 4\.1/);
		const s1Ctx = s1.chat.messages[0]!.content as string;
		assert.match(s1Ctx, /\[Requested Problem — Launch Focus\]/);
		assert.match(s1Ctx, new RegExp(`curriculumProblemId: ${p1!.id}`));
		assert.match(s1Ctx, new RegExp(unit.objectives[0]!.id));

		// Re-clicking the SAME p1 resumes the unfinished sitting
		const s1Again = startUnitSession({
			curriculumId: currId,
			unitId: unit.id,
			role: "practice",
			problemId: p1!.id,
		});
		assert.equal(s1Again.resumed, true);
		assert.equal(s1Again.chat.id, s1.chat.id);

		// Clicking a DIFFERENT problem p2 MUST NOT resume s1 — opens a fresh Practice sitting focused on p2!
		const s2 = startUnitSession({
			curriculumId: currId,
			unitId: unit.id,
			role: "practice",
			problemId: p2!.id,
		});
		assert.equal(s2.resumed, false);
		assert.notEqual(s2.chat.id, s1.chat.id);
		assert.match(s2.suggestedOpeningPrompt, /Morin 4\.17/);
		const s2Ctx = s2.chat.messages[0]!.content as string;
		assert.match(s2Ctx, /\[Requested Problem — Launch Focus\]/);
		assert.match(s2Ctx, new RegExp(`curriculumProblemId: ${p2!.id}`));
		assert.match(s2Ctx, /Up and Down an Incline/);
	});

	it("enforces Ruling O-1 strictly: timed revisitDueAt surfaces ONLY when spacedRevisits === true, while structural gap flags & bypassed always surface", async () => {
		useIsolatedDataDir("lh-imp2-r03-");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master forces" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{
					slug: "vectors",
					title: "Vector Components",
					objectives: ["Resolve vectors along tilted axes"],
					problems: [
						{ label: "Ex 1", title: "Demo Puzzle", statement: "Warm example.", usageHint: "lesson", difficulty: "warm" },
						{ label: "Ex 2", title: "Ramp Projection", statement: "Resolve weight.", usageHint: "practice", difficulty: "core" },
					],
				},
				{
					slug: "trig-review",
					title: "Trig Refresher",
					objectives: ["Compute sin and cos projections"],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const vecUnit = activated.units.find((u) => u.slug === "vectors")!;
		const trigUnit = activated.units.find((u) => u.slug === "trig-review")!;
		const vecPracticeProb = activated.problemsByUnit![vecUnit.id]!.find((p) => p.usageHint === "practice")!;

		// Mark problem cleanly solved and unit overdue for timed revisit (NO structural flag yet)
		recordCurriculumProblemAttempt(vecPracticeProb.id, { outcome: "solved", rung: "R0", solvedClean: true });
		const pastDue = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
		updateUnitManualProgress(currId, vecUnit.id, {
			status: "solid",
			revisitDueAt: pastDue,
			revisitStage: 2,
			revisitFlaggedReason: null,
		});
		bypassCurriculumUnit(currId, trigUnit.id);

		const snapTimedOnly = curriculumStore.getCurriculumSnapshot(currId)!;
		const vecTimedOnly = snapTimedOnly.units.find((u) => u.id === vecUnit.id)!;

		// 1. spacedRevisits === false (default): NO [Revisit Context] in Practice, NO [revisit due] in Architect, NO due/stage in curriculum_inspect!
		const ctxOff = buildUnitContextText(snapTimedOnly, vecTimedOnly, "practice", {
			spacedRevisitsEnabled: false,
		});
		assert.doesNotMatch(ctxOff, /\[Revisit Context\]/);
		assert.doesNotMatch(ctxOff, /Timed Cepeda spaced revisit/);

		const archOff = buildArchitectContextText(snapTimedOnly, { spacedRevisitsEnabled: false });
		assert.doesNotMatch(archOff, /\[revisit due\]/);
		assert.match(archOff, /\[bypassed\]/);
		assert.match(archOff, /2 probs: 1L\/1P/);

		const inspectOff = createCurriculumInspectTool(createCurriculumInspectContext(currId));
		const inspOffRes = await inspectOff.execute("tc_off", { scope: "unit", unitRef: "vectors" }, new AbortController().signal);
		const inspOffText = (inspOffRes.content[0] as { text: string }).text;
		assert.doesNotMatch(inspOffText, /stage 2/);

		// 2. spacedRevisits === true: [Revisit Context] surfaces with stage/due + solved-clean exclusion, Architect surfaces [revisit due], inspect surfaces due/stage!
		const ctxOn = buildUnitContextText(snapTimedOnly, vecTimedOnly, "practice", {
			spacedRevisitsEnabled: true,
		});
		assert.match(ctxOn, /\[Revisit Context\]/);
		assert.match(ctxOn, /Timed Cepeda spaced revisit — stage 2/);
		assert.match(ctxOn, new RegExp(`Already cleanly solved banked problems.*\\[${vecPracticeProb.id}\\]`));

		const archOn = buildArchitectContextText(snapTimedOnly, { spacedRevisitsEnabled: true });
		assert.match(archOn, /\[revisit due\]/);

		const curSettings = stores.settingsStore.readSettings();
		stores.settingsStore.writeSettings({
			...(curSettings ?? { version: 1 }),
			curricula: { ...(curSettings?.curricula ?? {}), spacedRevisits: true },
		});
		const inspOnRes = await inspectOff.execute("tc_on", { scope: "unit", unitRef: "vectors" }, new AbortController().signal);
		const inspOnText = (inspOnRes.content[0] as { text: string }).text;
		assert.match(inspOnText, /stage 2/);

		// 3. Structural gap flag ALWAYS surfaces even when spacedRevisits === false (WITHOUT leaking timed revisitDueAt/revisitStage!)
		updateUnitManualProgress(currId, vecUnit.id, {
			revisitFlaggedReason: "Foundational sin/cos swap surfaced in Inclined Planes.",
		});
		const snapFlagged = curriculumStore.getCurriculumSnapshot(currId)!;
		const vecFlagged = snapFlagged.units.find((u) => u.id === vecUnit.id)!;

		const ctxFlaggedOff = buildUnitContextText(snapFlagged, vecFlagged, "practice", {
			spacedRevisitsEnabled: false,
		});
		assert.match(ctxFlaggedOff, /\[Revisit Context\]/);
		assert.match(ctxFlaggedOff, /Flagged-gap return/);
		assert.match(ctxFlaggedOff, /Foundational sin\/cos swap/);
		assert.doesNotMatch(ctxFlaggedOff, /Timed Cepeda spaced revisit/);
		assert.doesNotMatch(ctxFlaggedOff, /stage 2/);

		const archFlaggedOff = buildArchitectContextText(snapFlagged, { spacedRevisitsEnabled: false });
		assert.match(archFlaggedOff, /\[FLAG: structural gap\]/);
		assert.doesNotMatch(archFlaggedOff, /\[revisit due\]/);
	});
});

describe("IMP-2 R-04 — plan_init Rewrite droppedVerifiedSlugs Warning", () => {
	it("returns non-blocking droppedVerifiedSlugs + warning when a mid-lesson rewrite drops an already-verified slug, and stays clean when preserved", async () => {
		useIsolatedDataDir("lh-imp2-r04-");

		const chat = chatStore.createChat("Incline Lesson", "teach");
		const initialTree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "a-vectors", title: "Vectors" },
				{ id: "b-fbd", title: "FBDs" },
				{ id: "c-incline", title: "Incline" },
			],
			edges: [
				{ from: "a-vectors", to: "b-fbd" },
				{ from: "b-fbd", to: "c-incline" },
			],
		};
		chatStore.saveTree(chat.id, initialTree);
		const messages: LhMessage[] = [
			newUserMessage("Let's begin"),
			{
				id: "m_a1",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "tc_q1",
						name: "quiz",
						arguments: { type: "check", nodeId: "a-vectors", question: "Decompose F along x?" },
					},
				],
				stopReason: "toolUse",
				timestamp: 1,
				...STAMPS,
			} as AssistantMessage & { id: string },
			{
				id: "m_tr1",
				role: "toolResult",
				toolCallId: "tc_q1",
				toolName: "quiz",
				content: [{ type: "text", text: "ok" }],
				details: { correct: true, dismissed: false, dontKnow: false },
				isError: false,
				timestamp: 2,
			} as ToolResultMessage & { id: string },
		];
		chatStore.saveMessages(chat.id, messages);

		const ledger = createLessonPlanLedger();
		const tools = planTools({ chatId: chat.id, chatStore }, ledger);

		// 1. Rewrite that renames `a-vectors` -> `vectors-renamed` triggers non-blocking droppedVerifiedSlugs warning
		const resDrop = await tools.plan_init!.execute(
			"tc_pi_drop",
			{
				mermaid: "graph TD\n  vectors-renamed[Vectors] --> trig[Trig] --> b-fbd[FBDs] --> c-incline[Incline]",
			},
			new AbortController().signal,
		);
		assert.equal((resDrop as { isError?: boolean }).isError, undefined, "rewrite warning must be non-blocking");
		const dropText = (resDrop.content[0] as { text: string }).text;
		const dropJson = JSON.parse(dropText.split("\n")[0]!) as {
			ok: boolean;
			droppedVerifiedSlugs?: string[];
			warning?: string;
		};
		assert.equal(dropJson.ok, true);
		assert.deepEqual(dropJson.droppedVerifiedSlugs, ["a-vectors"]);
		assert.match(dropJson.warning ?? "", /a-vectors/);

		// 2. Rewrite from initial state that preserves `a-vectors` emits NO droppedVerifiedSlugs
		chatStore.saveTree(chat.id, initialTree);
		const cleanLedger = createLessonPlanLedger();
		const cleanTools = planTools({ chatId: chat.id, chatStore }, cleanLedger);
		const resKeep = await cleanTools.plan_init!.execute(
			"tc_pi_keep",
			{
				mermaid: "graph TD\n  a-vectors[Vectors] --> trig[Trig] --> b-fbd[FBDs] --> c-incline[Incline]",
			},
			new AbortController().signal,
		);
		const keepText = (resKeep.content[0] as { text: string }).text;
		const keepJson = JSON.parse(keepText.split("\n")[0]!) as {
			ok: boolean;
			droppedVerifiedSlugs?: string[];
			warning?: string;
		};
		assert.equal(keepJson.ok, true);
		assert.equal(keepJson.droppedVerifiedSlugs, undefined);
		assert.equal(keepJson.warning, undefined);
	});
});

describe("IMP-2 Prompt Doctrines & R-05 Handover Hygiene", () => {
	it("verifies zero 'Study Atlas' across Architect prompts, restored LearnHarness §IV in practice/10, restored past-evidence in teacher/10, and [p.id] prefix in handover", () => {
		const arch = composeInstructions("curriculum-architect");
		assert.doesNotMatch(arch, /Study Atlas/i);
		assert.match(arch, /Surmise Test/);
		assert.match(arch, /Restraint Default/);
		assert.match(arch, /hand-drawn sketch, drawing, or whiteboard photo/);

		const practice = composeInstructions("practice");
		assert.match(practice, /Prior attempts can show where a fresh demand would be useful/);
		assert.match(practice, /relevant evidence from current or past work/);
		assert.match(practice, /\[Requested Problem\]/);
		assert.match(practice, /\[Revisit Context\]/);

		const teacher = composeInstructions("teacher");
		assert.match(teacher, /The probe, relevant past attempts, and reasoning during the lesson/);
		assert.match(teacher, /Preserve existing slugs across mid-lesson rewrites/);
		assert.doesNotMatch(teacher, /## Connecting to Your Sky/);

		const handoverText = formatLessonHandoverForContext({
			lessonCount: 1,
			latestLessonChatId: "chat_1",
			probeSummary: null,
			probeStrands: [],
			planProgress: null,
			checkStats: { passed: 1, missed: 0, unresolvedGaps: [] },
			workedProblemLabels: ["[uprob_1] Epstein: Falling Rocks"],
			freshProblemRefs: [],
			skyRefs: [{ id: "n_abc", name: "Newton's 2nd Law" }],
			learnerNotes: null,
			lessonAgeMinutes: 40,
		});
		assert.match(handoverText, /\[uprob_1\] Epstein: Falling Rocks/);
		assert.match(handoverText, /Newton's 2nd Law \(id: n_abc; cite: \[sky:n_abc\]\)/);
	});
});
