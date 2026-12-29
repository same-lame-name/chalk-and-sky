/**
 * Wave 2 (`V2-W2`) — First-Principles Harness, Tool Ergonomics, Side-Chat `$0` Grounding,
 * Batched Validation, JIT Edge-Case Notes & Prompt Guardrails Offline Verification Suite.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	DISMISSED_ANSWER_JIT_NOTE,
	concludedByDismissalPair,
	dismissedAnswer,
	newAnswerResult,
	newUserMessage,
	subscribe,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import {
	computeDraftQualityDiagnostics,
	createCurriculumPatchTool,
	createCurriculumProposeDraftTool,
	formatDraftQualityTelemetryLine,
} from "../src/agent/tools/curriculum.ts";
import {
	createReadMaterialTool,
	type CurriculumMaterialRecord,
} from "../src/agent/tools/curriculum-material.ts";
import {
	createLessonPlanLedger,
	createRecordLessonEvidenceTool,
	planTools,
} from "../src/agent/tools/plan.ts";
import {
	admitPracticeProblem,
	createPracticeGate,
} from "../src/agent/tools/practice.ts";
import { chatStore } from "../src/store/chats.ts";
import { indexCorpusSourceChunks } from "../src/store/corpus-chunks.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import {
	activateDraftCurriculum,
	buildUnitContextText,
	bypassCurriculumUnit,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
} from "../src/server/curricula.ts";
import { buildSidePerTurnReference } from "../src/server/side-chat-grounding.ts";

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
	api: "faux",
	provider: "deepseek",
	model: "deepseek-flash",
	usage: {
		input: 10,
		output: 10,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 20,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
} as const;

describe("V2-W2.1 — Draft in-place curriculum_patch, Wipe Protection & Linear-DAG Telemetry", () => {
	it("applies curriculum_patch directly in place during draft (bumping revision, 0 pendingPatch, emitting event), activates cleanly, and stages pendingPatch once active", async () => {
		useIsolatedDataDir("lh-v2w2-draft-patch-");
		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian dynamics" });
		const currId = created.curriculum.id;

		const proposeTool = createCurriculumProposeDraftTool({
			curriculumId: currId,
			getSnapshot: () => curriculumStore.getCurriculumSnapshot(currId),
			proposeDraft: (input) => proposeDraftStructure(currId, input),
			stagePatch: (input) => stageCurriculumPatch(currId, input),
		});
		const patchTool = createCurriculumPatchTool({
			curriculumId: currId,
			getSnapshot: () => curriculumStore.getCurriculumSnapshot(currId),
			proposeDraft: (input) => proposeDraftStructure(currId, input),
			stagePatch: (input) => stageCurriculumPatch(currId, input),
		});

		const draftRes = await proposeTool.execute("tc_draft", {
			title: "Mechanics",
			goal: "Master Newtonian dynamics",
			milestones: [{ id: "m1", title: "Foundations" }],
			units: [
				{ slug: "u1", title: "Kinematics", milestoneId: "m1", objectives: ["Compute velocity from position"] },
				{ slug: "u2", title: "Forces", milestoneId: "m1", prereqSlugs: ["u1"], objectives: ["Draw complete FBDs"] },
				{ slug: "u3", title: "Friction", milestoneId: "m1", prereqSlugs: ["u2"], objectives: ["Distinguish static and kinetic friction"] },
				{ slug: "u4", title: "Springs", milestoneId: "m1", prereqSlugs: ["u3"], objectives: ["Derive spring transient tension"] },
			],
		});
		const draftText = (draftRes.content[0] as { text: string }).text;
		assert.match(draftText, /revision 0/, "proposeDraft ack must echo currentRevision");
		assert.match(
			draftText,
			/0 parallel tiers \(if any steps are derivationally independent, consider parallelizing via curriculum_patch before beginning\)/,
			"Linear 4+ step draft must emit parallelization hint",
		);

		const changedEvents: string[] = [];
		const off = subscribe((ev) => {
			if (ev.type === "curriculum-changed" && ev.curriculumId) {
				changedEvents.push(ev.curriculumId);
			}
		});
		try {
			// Surgical Draft edit: parallelize u4 under u2 instead of u3 via curriculum_patch!
			const draftPatchRes = await patchTool.execute("tc_dp1", {
				expectedRevision: 0,
				summary: "Parallelize Springs alongside Friction under Forces",
				operations: [{ op: "set_prereqs", slug: "u4", prereqSlugs: ["u2"] }],
			});
			assert.equal((draftPatchRes as { isError?: boolean }).isError, undefined);
			const dpText = (draftPatchRes.content[0] as { text: string }).text;
			assert.match(dpText, /in place to revision 1/);
			assert.match(dpText, /Draft quality check:.*1 parallel tier;/);
			assert.ok(changedEvents.includes(currId), "Draft in-place patch must emit curriculum-changed");

			const afterDraftPatch = curriculumStore.getCurriculumSnapshot(currId)!;
			assert.equal(afterDraftPatch.curriculum.status, "draft");
			assert.equal(afterDraftPatch.curriculum.currentRevision, 1);
			assert.equal(afterDraftPatch.curriculum.pendingPatch, null);
			const u2 = afterDraftPatch.units.find((u) => u.slug === "u2")!;
			const u4 = afterDraftPatch.units.find((u) => u.slug === "u4")!;
			assert.deepEqual(u4.prereqIds, [u2.id]);

			// Activate after draft patch (currentRevision === 1 -> bumps monotonically to 2)
			const activated = activateDraftCurriculum(currId);
			assert.equal(activated.curriculum.status, "active");
			assert.equal(activated.curriculum.currentRevision, 2);
			assert.equal(activated.curriculum.pendingPatch, null);

			// Active curriculum_patch still stages pendingPatch without mutating live units
			const activePatchRes = await patchTool.execute("tc_ap1", {
				expectedRevision: 2,
				summary: "Add Circular Dynamics step",
				operations: [
					{
						op: "add_unit",
						slug: "u5",
						title: "Circular Dynamics",
						milestoneId: "m1",
						prereqSlugs: ["u3", "u4"],
						objectives: ["Compute centripetal acceleration in curved motion"],
					},
				],
			});
			const apText = (activePatchRes.content[0] as { text: string }).text;
			assert.match(apText, /Staged path update on base revision 2/);
			const afterActiveStage = curriculumStore.getCurriculumSnapshot(currId)!;
			assert.equal(afterActiveStage.units.length, 4, "Live units must not mutate before human Apply");
			assert.ok(afterActiveStage.curriculum.pendingPatch, "Active patch must stage pendingPatch");
			assert.equal(afterActiveStage.curriculum.pendingPatch.baseRevision, 2);
		} finally {
			off();
		}
	});

	it("enforces wipe protection on curriculum_propose_draft unless confirmFullReplace: true is explicitly passed", () => {
		useIsolatedDataDir("lh-v2w2-wipe-guard-");
		const currId = createDraftCurriculum({ title: "Physics", goal: "Master mechanics" }).curriculum.id;

		const initial = proposeDraftStructure(currId, {
			title: "Physics",
			goal: "Master mechanics",
			units: [
				{ slug: "s1", title: "S1", objectives: ["Derive kinematics"] },
				{ slug: "s2", title: "S2", prereqSlugs: ["s1"], objectives: ["Draw FBDs"] },
				{ slug: "s3", title: "S3", prereqSlugs: ["s2"], objectives: ["Apply friction laws"] },
				{ slug: "s4", title: "S4", prereqSlugs: ["s2"], objectives: ["Solve pulley constraints"] },
			],
		});
		assert.equal(initial.ok, true);

		// Accidental shrink (4 -> 1 without confirmFullReplace) MUST be refused
		const blocked = proposeDraftStructure(currId, {
			title: "Physics",
			goal: "Master mechanics",
			units: [{ slug: "s5", title: "Only One", objectives: ["Solve one thing"] }],
		});
		assert.equal(blocked.ok, false);
		if (!blocked.ok) {
			assert.match(blocked.errors.join(" "), /curriculum_patch/);
			assert.match(blocked.errors.join(" "), /confirmFullReplace/);
		}
		assert.equal(curriculumStore.getCurriculumSnapshot(currId)!.units.length, 4, "Draft must remain intact");

		// Explicit full reset with confirmFullReplace: true MUST succeed
		const confirmed = proposeDraftStructure(currId, {
			title: "Physics Reset",
			goal: "Compact focus",
			units: [{ slug: "s-only", title: "Focused Step", objectives: ["Solve focused dynamics"] }],
			confirmFullReplace: true,
		});
		assert.equal(confirmed.ok, true);
		assert.equal(curriculumStore.getCurriculumSnapshot(currId)!.units.length, 1);

		// Linear-DAG telemetry helper: <4 steps stays neutral; >=4 steps with 0 parallel branches emits hint
		const shortLine = formatDraftQualityTelemetryLine(
			computeDraftQualityDiagnostics(curriculumStore.getCurriculumSnapshot(currId)!),
		);
		assert.match(shortLine, /0 parallel tiers;/);
		assert.doesNotMatch(shortLine, /consider parallelizing/);
	});

	it("mints deterministic obj_<slug>_<idx> IDs for add_unit so add_unit + upsert_unit_problems succeeds first-try and matches stage vs. apply", () => {
		useIsolatedDataDir("lh-v2w2-add-unit-objid-");
		const currId = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian dynamics" }).curriculum.id;
		const draft = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master Newtonian dynamics",
			milestones: [{ id: "m1", title: "Foundations" }],
			units: [{ slug: "u1", title: "Kinematics", milestoneId: "m1", objectives: ["Compute velocity from position"] }],
		});
		assert.equal(draft.ok, true);

		// Draft in-place: single-call add_unit + upsert_unit_problems referencing obj_<slug>_1, objectiveIndices, and both
		const draftPatch = stageCurriculumPatch(currId, {
			expectedRevision: 0,
			summary: "Add energy step with problems referencing deterministic objectiveIds",
			operations: [
				{
					op: "add_unit",
					slug: "work-energy",
					title: "Work & Energy",
					milestoneId: "m1",
					prereqSlugs: ["u1"],
					objectives: [
						"Compute work from variable force integrals",
						"Apply conservation of mechanical energy with friction",
					],
				},
				{
					op: "upsert_unit_problems",
					slug: "work-energy",
					problems: [
						{
							label: "Spring Work",
							title: "Variable Spring Work",
							statement: "Integrate F(x) = -kx from 0 to A.",
							usageHint: "practice",
							objectiveIds: ["obj_work-energy_1"],
						},
						{
							label: "Rough Ramp Energy",
							title: "Energy With Friction",
							statement: "Find final speed down a rough ramp of height h.",
							usageHint: "practice",
							objectiveIndices: [1, 2],
						},
						{
							label: "Combined Work-Energy",
							title: "Combined Check",
							statement: "Solve both parts using work-energy theorem.",
							usageHint: "either",
							objectiveIds: ["obj_work-energy_1"],
							objectiveIndices: [2],
						},
					],
				},
			],
		});
		assert.equal(draftPatch.ok, true, !draftPatch.ok ? draftPatch.errors.join("; ") : "");
		if (draftPatch.ok && draftPatch.appliedInDraft) {
			const unit = draftPatch.snapshot.units.find((u) => u.slug === "work-energy")!;
			assert.deepEqual(
				unit.objectives.map((o) => o.id),
				["obj_work-energy_1", "obj_work-energy_2"],
			);
			const probs = draftPatch.snapshot.problemsByUnit?.[unit.id] ?? [];
			assert.equal(probs.length, 3);
			assert.deepEqual(probs[0]!.objectiveIds, ["obj_work-energy_1"]);
			assert.deepEqual(probs[1]!.objectiveIds, ["obj_work-energy_1", "obj_work-energy_2"]);
			assert.deepEqual(probs[2]!.objectiveIds, ["obj_work-energy_1", "obj_work-energy_2"]);
		}

		// Activate, then stage an Active curriculum_patch with add_unit + upsert_unit_problems using obj_<slug>_1
		const activated = activateDraftCurriculum(currId);
		const staged = stageCurriculumPatch(currId, {
			expectedRevision: activated.curriculum.currentRevision,
			summary: "Add momentum step and banked problem",
			operations: [
				{
					op: "add_unit",
					slug: "linear-momentum",
					title: "Linear Momentum",
					milestoneId: "m1",
					prereqSlugs: ["work-energy"],
					objectives: [
						"Apply impulse-momentum theorem to collisions",
						"Separate elastic and inelastic collision invariants",
					],
				},
				{
					op: "upsert_unit_problems",
					slug: "linear-momentum",
					problems: [
						{
							label: "Elastic Collision",
							title: "1D Elastic Collision",
							statement: "Find final velocities of two colliding carts.",
							usageHint: "practice",
							objectiveIds: ["obj_linear-momentum_1", "obj_linear-momentum_2"],
						},
					],
				},
			],
		});
		assert.equal(staged.ok, true, !staged.ok ? staged.errors.join("; ") : "");

		// Apply staged patch later — minted objective IDs must remain deterministically identical!
		const applied = resolvePendingCurriculumPatch(currId, "apply");
		const momUnit = applied.units.find((u) => u.slug === "linear-momentum")!;
		assert.deepEqual(
			momUnit.objectives.map((o) => o.id),
			["obj_linear-momentum_1", "obj_linear-momentum_2"],
		);
		const momProbs = applied.problemsByUnit?.[momUnit.id] ?? [];
		assert.equal(momProbs.length, 1);
		assert.deepEqual(momProbs[0]!.objectiveIds, ["obj_linear-momentum_1", "obj_linear-momentum_2"]);
	});

	it("counts cross-chapter DAG forks in computeDraftQualityDiagnostics and omits the 0 parallel tiers nudge", () => {
		useIsolatedDataDir("lh-v2w2-cross-ch-fork-");
		const currId = createDraftCurriculum({ title: "Cross-Chapter Fork", goal: "Verify cross-chapter parallelism" }).curriculum.id;
		const draft = proposeDraftStructure(currId, {
			title: "Cross-Chapter Fork",
			goal: "Verify cross-chapter parallelism",
			milestones: [
				{ id: "ch1", title: "Chapter 1" },
				{ id: "ch2", title: "Chapter 2" },
				{ id: "ch3", title: "Chapter 3" },
				{ id: "ch4", title: "Chapter 4" },
			],
			units: [
				{ slug: "s1-1", title: "Foundations", milestoneId: "ch1", objectives: ["Establish vectors"] },
				{ slug: "s2-1", title: "Newton Laws", milestoneId: "ch2", prereqSlugs: ["s1-1"], objectives: ["Apply F=ma"] },
				{ slug: "s3-1", title: "Core Energy", milestoneId: "ch3", prereqSlugs: ["s2-1"], objectives: ["Derive work-energy"] },
				// Cross-chapter fork: both s3-2 (Ch. 3) and s4-1 (Ch. 4) depend on s3-1 (Ch. 3),
				// so every intra-chapter tier has size 1, yet s3-1 has outDegree === 2!
				{ slug: "s3-2", title: "Energy Oscillators", milestoneId: "ch3", prereqSlugs: ["s3-1"], objectives: ["Analyze spring oscillators"] },
				{ slug: "s4-1", title: "Momentum Collisions", milestoneId: "ch4", prereqSlugs: ["s3-1"], objectives: ["Analyze collisions"] },
			],
		});
		assert.equal(draft.ok, true);
		const snap = curriculumStore.getCurriculumSnapshot(currId)!;
		const diag = computeDraftQualityDiagnostics(snap);
		assert.ok(diag.parallelBranches >= 1, `Expected parallelBranches >= 1, got ${diag.parallelBranches}`);
		const line = formatDraftQualityTelemetryLine(diag);
		assert.doesNotMatch(line, /0 parallel tiers/);
		assert.match(line, /1 parallel tier;/);
	});
});

describe("V2-W2.3 — read_material Single-Source Auto-Resolution & Indexing Notice", () => {
	const makeMat = (
		sourceId: string,
		format: CurriculumMaterialRecord["format"],
		compileStatus: CurriculumMaterialRecord["compileStatus"] = "ready",
	): CurriculumMaterialRecord => ({
		sourceId,
		title: `Doc ${sourceId}`,
		format,
		pageCount: format === "pdf" ? 20 : null,
		outline: [{ title: "Chapter 1", page: 1, level: 1 }],
		hasExtractedText: true,
		extractedMarkdown: "# Chapter 1\nLine two\nLine three",
		totalLines: 3,
		charCount: 30,
		chunkCount: 2,
		compileStatus,
		extractedProblemCount: 0,
	});

	it("auto-resolves omitted sourceId when exactly 1 material is attached and surfaces compileStatus: running guidance in overview", async () => {
		const single = makeMat("csrc_only", "pdf", "running");
		let inspectedSource = "";
		const tool = createReadMaterialTool({
			listMaterials: () => [single],
			getMaterial: (id) => (id === single.sourceId ? single : null),
			getOverview: (id) => ({
				dossier: {
					corpusSourceId: id,
					contentFp: "fp1",
					compilerVersion: 2,
					compileStatus: "running",
					compileError: null,
					modelId: null,
					pedagogicalVoice: "",
					overallArc: "",
					notationConventions: "",
					windowsTotal: 4,
					windowsDone: 1,
					extractedProblemCount: 0,
					usageJson: null,
					compiledAt: null,
					updatedAt: "2026-12-27T00:00:00Z",
				},
				sections: [],
				totalSections: 0,
				hasMore: false,
				extractedProblemCount: 0,
			}),
			listProblems: () => ({ problems: [], total: 0, hasMore: false, compileStatus: "running" }),
			readChunks: (id) => ({
				chunks: [
					{
						id: `${id}#c0`,
						corpusSourceId: id,
						chunkIndex: 0,
						sectionPath: ["Chapter 1"],
						pageStart: 1,
						pageEnd: 1,
						lineStart: 1,
						lineEnd: 3,
						text: "Chunk zero text",
						contextualText: "Chunk zero text",
					},
				],
				totalChunks: 1,
			}),
			supportsImages: false,
			getCachedVisionPages: (id, _fp, pages) => {
				inspectedSource = id;
				return new Map(
					pages.map((p) => [
						p,
						{
							corpusSourceId: id,
							filePath: "",
							pageNumber: p,
							pageRenderSha256: "sha",
							visionModelId: "v1",
							markdownText: `Page ${p} diagram`,
							hasDiagrams: true,
							createdAt: "2026-12-27T00:00:00Z",
							updatedAt: "2026-12-27T00:00:00Z",
						},
					]),
				);
			},
		});

		const ovRes = await tool.execute("t1", { action: "overview" });
		assert.equal((ovRes as { isError?: boolean }).isError, undefined);
		const ovText = (ovRes.content[0] as { text: string }).text;
		assert.match(ovText, /csrc_only/);
		assert.match(ovText, /Indexing in progress — use action='search' or targeted action='read'\(pageStart, pageEnd\)/);

		const probRes = await tool.execute("t2", { action: "problems" });
		assert.equal((probRes as { isError?: boolean }).isError, undefined);

		const readRes = await tool.execute("t3", { action: "read", chunkIndex: 0 });
		assert.equal((readRes as { isError?: boolean }).isError, undefined);
		assert.match((readRes.content[0] as { text: string }).text, /Chunk zero text/);

		const inspRes = await tool.execute("t4", { action: "inspect_page", page: 1 });
		assert.equal((inspRes as { isError?: boolean }).isError, undefined);
		assert.equal(inspectedSource, "csrc_only");

		// When >=2 materials exist and sourceId is omitted, still return actionable error listing available sourceIds
		const multiTool = createReadMaterialTool({
			listMaterials: () => [makeMat("csrc_a", "pdf"), makeMat("csrc_b", "markdown")],
			getMaterial: () => null,
		});
		const multiErr = await multiTool.execute("t5", { action: "overview" });
		assert.equal((multiErr as { isError?: boolean }).isError, true);
		assert.match((multiErr.content[0] as { text: string }).text, /csrc_a, csrc_b/);

		// inspect_page auto-resolves if there is 1 PDF among 2 materials (1 PDF + 1 markdown)
		let pdfAutoId = "";
		const mixedTool = createReadMaterialTool({
			listMaterials: () => [makeMat("csrc_pdf", "pdf"), makeMat("csrc_md", "markdown")],
			getMaterial: (id) => (id === "csrc_pdf" ? makeMat("csrc_pdf", "pdf") : makeMat("csrc_md", "markdown")),
			supportsImages: false,
			getCachedVisionPages: (id, _fp, pages) => {
				pdfAutoId = id;
				return new Map(
					pages.map((p) => [
						p,
						{
							corpusSourceId: id,
							filePath: "",
							pageNumber: p,
							pageRenderSha256: "sha",
							visionModelId: "v1",
							markdownText: "Cached PDF text",
							hasDiagrams: false,
							createdAt: "2026-12-27T00:00:00Z",
							updatedAt: "2026-12-27T00:00:00Z",
						},
					]),
				);
			},
		});
		const mixedInsp = await mixedTool.execute("t6", { action: "inspect_page", page: 2 });
		assert.equal((mixedInsp as { isError?: boolean }).isError, undefined);
		assert.equal(pdfAutoId, "csrc_pdf");
	});
});

describe("V2-W2.4 — Side-Chat Quotes Grounding, Spoiler-Safe Prior-Session FTS5 & Practice Guidance", () => {
	it("extracts terms from quotes on short questions, retrieves prior-session FTS5 only on cross-session cues, and stays silent on meta turns", () => {
		useIsolatedDataDir("lh-v2w2-side-grounding-");

		const curr = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master dynamics",
			architectChatId: chatStore.createChat("Architect", "curriculum-architect").id,
		});
		const src = curriculumStore.createCorpusSource({
			title: "Lagrangian Notes",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 2048,
			extractedMarkdown: [
				"<!-- page: 1 -->\n# Virtual Work\n\nFor ideal holonomic constraints, constraint forces do zero virtual work so the perpendicular reaction term vanishes cleanly.",
				"<!-- page: 2 -->\n# Generalized Coordinates\n\nIndependent generalized coordinates eliminate ideal constraint reactions automatically.",
				"<!-- page: 3 -->\n# Cyclic Coordinates\n\nWhen the Lagrangian is independent of a generalized coordinate, the conjugate momentum is conserved.",
			].join("\n\n"),
		});
		indexCorpusSourceChunks(src.id, src.title, src.extractedMarkdown);
		curriculumStore.attachSource(curr.id, src.id, "full");

		const snap = curriculumStore.replaceDraftStructure(curr.id, {
			milestones: [],
			units: [
				{
					slug: "virtual-work",
					title: "Virtual Work",
					summary: "",
					milestoneId: null,
					orderIndex: 0,
					prereqIds: [],
					objectives: [{ id: "o1", text: "Apply D'Alembert virtual work", status: "unassessed" }],
					skyNodeIds: [],
					sourceAnchors: [{ sourceId: src.id, pageStart: 1, pageEnd: 2 }],
				},
			],
		});
		const currentChat = chatStore.createChat("Current Lagrangian Lesson");
		curriculumStore.linkUnitSession({
			curriculumId: curr.id,
			unitId: snap!.units[0]!.id,
			chatId: currentChat.id,
			role: "lesson",
		});

		// Create an earlier session with searchable prose about Coriolis pseudo-force derivation
		const priorChat = chatStore.createChat("Rotating Frames Lesson");
		const priorMsg: LhMessage = {
			id: "msg_prior_coriolis",
			role: "assistant",
			content: [{ type: "text", text: "We proved that the Coriolis deflection term -2m omega cross v vanishes for stationary particles in rotating frames." }],
			stopReason: "stop",
			timestamp: Date.now(),
			...STAMPS,
		} as AssistantMessage & { id: string };
		chatStore.saveMessages(priorChat.id, [newUserMessage("Explain Coriolis deflection"), priorMsg]);

		// 1. Short questionText + highlighted quote -> pulls content terms from quotes and grounds in source #p1!
		const quoteRef = buildSidePerTurnReference({
			chatId: currentChat.id,
			questionText: "Why does this vanish?",
			quotes: ["For ideal holonomic constraints, constraint forces do zero virtual work."],
		});
		assert.ok(quoteRef, "Expected grounding from highlighted quotes when questionText is short");
		assert.match(quoteRef, /#p1/);

		// 2. Without cross-session cue, prior session is NOT queried
		const noCueRef = buildSidePerTurnReference({
			chatId: currentChat.id,
			questionText: "How does Coriolis deflection work in rotating frames?",
		});
		assert.equal(noCueRef, undefined, "Prior sessions must NOT be queried without a cross-session cue");

		// 3. With cross-session cue, spoiler-safe prior-session FTS5 admits <=1 tight snippet tagged [chat:<id>#<msgId>]
		const priorCueRef = buildSidePerTurnReference({
			chatId: currentChat.id,
			questionText: "Didn't we already prove Coriolis deflection in rotating frames earlier?",
		});
		assert.ok(priorCueRef, "Expected prior-session snippet on explicit cross-session recall cue");
		assert.match(priorCueRef, new RegExp(`\\[chat:${priorChat.id}#msg_prior_coriolis\\]`));
		assert.ok(priorCueRef.length <= 1_000);

		// 4. Meta turn with quotes attached stays strictly silent (undefined)
		const metaWithQuote = buildSidePerTurnReference({
			chatId: currentChat.id,
			questionText: "You have a better visual tool?",
			quotes: ["For ideal holonomic constraints, constraint forces do zero virtual work."],
		});
		assert.equal(metaWithQuote, undefined, "Meta turns must stay silent even when quotes are attached");
	});

	it("returns actionable cross-step guidance on other-unit curriculumProblemId and explicit empty-Sky message on target", () => {
		const gate = createPracticeGate({ chatId: "c_prac", chatStore: { getChat: () => null } });

		const emptySkyErr = admitPracticeProblem(
			gate,
			{ target: ["n_2"], objectiveIds: ["obj_1"] },
			() => [],
			"problem",
			() => [{ id: "obj_1", text: "Solve dynamics" }],
		);
		assert.equal(emptySkyErr?.isError, true);
		assert.deepEqual((emptySkyErr?.details as { problems: string[] }).problems, [
			"Your Sky is currently empty (0 ideas) — omit target entirely.",
		]);

		const crossStepErr = admitPracticeProblem(
			gate,
			{ curriculumProblemId: "uprob_step12", objectiveIds: ["obj_2"] },
			() => [],
			"problem",
			() => [{ id: "obj_2", text: "Apply Newton's laws" }],
			(pid) =>
				pid === "uprob_step12"
					? {
							otherUnit: {
								unitId: "u_12",
								unitSlug: "kinematics",
								unitTitle: "Kinematics",
								stepCode: "1.2",
							},
						}
					: null,
		);
		assert.equal(crossStepErr?.isError, true);
		const msg = (crossStepErr?.details as { problems: string[] }).problems[0]!;
		assert.match(msg, /belongs to step \[1\.2\] "Kinematics" \(not this step\)/);
		assert.match(msg, /Pose it unbanked without curriculumProblemId/);
	});
});

describe("V2-W2.5 — Batched Validation (plan_init & record_lesson_evidence) & JIT Edge-Case Notes", () => {
	it("batches all plan_init nodeObjectives + establishedNodeIds guard errors in one pass", async () => {
		useIsolatedDataDir("lh-v2w2-plan-batch-");
		const chat = chatStore.createChat("Batched Plan", "teach");
		chatStore.saveMessages(chat.id, [newUserMessage("Teach me forces")]);

		const tools = planTools(
			{
				chatId: chat.id,
				chatStore,
				unitObjectives: () => [{ id: "obj_real", text: "Draw FBDs" }],
			},
			createLessonPlanLedger(),
		);
		// Violates: unknown objectiveId, unknown established slug, missing probe_done, missing answered probe, sink node, target objective node!
		const res = await tools.plan_init!.execute("tc_pi_batch", {
			mermaid: "graph TD\n  root[Root] --> mid[Mid] --> goal[Goal]",
			nodeObjectives: {
				goal: ["obj_bogus"],
			},
			establishedNodeIds: ["ghost_slug", "goal"],
		});
		const details = res.details as { ok?: boolean; error?: string };
		assert.equal(details.ok, false);
		const text = details.error ?? (res.content[0] as { text: string }).text;
		assert.match(text, /nodeObjectives contains unknown objective id/);
		assert.match(text, /establishedNodeIds contains unknown node slug/);
		assert.match(text, /requires a concluded probe \(probe_done\)/);
		assert.match(text, /cannot include sink node/);
		assert.match(text, /cannot include target unit-objective node/);
	});

	it("batches record_lesson_evidence validation errors in one pass without prematurely mutating curriculumProblemId", async () => {
		useIsolatedDataDir("lh-v2w2-rle-batch-");
		const chat = chatStore.createChat("Batched RLE", "teach");
		const tree: PlanTree = {
			version: 1,
			nodes: [{ id: "fbd", title: "Free-Body Diagrams" }],
			edges: [],
		};
		chatStore.saveTree(chat.id, tree);
		chatStore.saveMessages(chat.id, [
			newUserMessage("Start"),
			{
				id: "tr_pi",
				role: "toolResult",
				toolCallId: "tc_pi",
				toolName: "plan_init",
				content: [{ type: "text", text: "{\"ok\":true}" }],
				details: { ok: true },
				isError: false,
				timestamp: 1,
			} as ToolResultMessage & { id: string },
			newUserMessage("I wrote text only, no image."),
		]);

		let markedCalls = 0;
		const rle = createRecordLessonEvidenceTool(
			{
				chatId: chat.id,
				chatStore,
				validateUnitProblemId: () => ({ ok: false, error: 'curriculumProblemId "bad_prob" not found.' }),
				markProblemUsedInLesson: () => {
					markedCalls++;
					return { ok: true };
				},
			},
			createLessonPlanLedger(),
		);
		const res = await rle.execute("tc_rle_bad", {
			nodeId: "wrong-slug",
			modality: "sketch",
			status: "demonstrated",
			evidenceSummary: "Learner drew FBD.",
			misconception: "Forgot normal force",
			curriculumProblemId: "bad_prob",
		});
		assert.equal((res as { isError?: boolean }).isError, true);
		assert.equal(markedCalls, 0, "Must never mark problem used in lesson when validation fails");
		const problems = (res.details as { problems: string[] }).problems;
		assert.equal(problems.length, 4, `Expected 4 batched errors, got: ${JSON.stringify(problems)}`);
		assert.ok(problems.some((p) => p.includes("wrong-slug")));
		assert.ok(problems.some((p) => p.includes("misconception")));
		assert.ok(problems.some((p) => p.includes("No learner sketch or image")));
		assert.ok(problems.some((p) => p.includes("bad_prob")));
	});

	it("delivers JIT dismissal note cleanly inside valid JSON toolResult and JIT bypassed reminder only when a prerequisite is bypassed", () => {
		useIsolatedDataDir("lh-v2w2-jit-");

		const dismissedResult = newAnswerResult("tc_q1", "quiz", dismissedAnswer("quiz", "Pick one"));
		const parsed = JSON.parse((dismissedResult.content[0] as { text: string }).text) as {
			kind: string;
			dismissed: boolean;
			note: string;
		};
		assert.equal(parsed.kind, "quiz");
		assert.equal(parsed.dismissed, true);
		assert.equal(parsed.note, DISMISSED_ANSWER_JIT_NOTE);

		const [, concRes] = concludedByDismissalPair("tc_prob_1");
		assert.match((concRes.content[0] as { text: string }).text, /never scold/i);

		const currId = createDraftCurriculum({ title: "Mechanics", goal: "Master forces" }).curriculum.id;
		proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{ slug: "u1", title: "Vectors", objectives: ["Decompose vectors"] },
				{ slug: "u2", title: "Inclines", prereqSlugs: ["u1"], objectives: ["Resolve forces on a ramp"] },
			],
		});
		const act = activateDraftCurriculum(currId);
		const u1 = act.units.find((u) => u.slug === "u1")!;
		const u2 = act.units.find((u) => u.slug === "u2")!;

		// Before bypass: NO bypassed JIT note
		const ctxBefore = buildUnitContextText(act, u2, "lesson");
		assert.doesNotMatch(ctxBefore, /bypassed = deferred & unverified/);

		// After bypassing u1: JIT reminder appears right beside Prerequisites:
		bypassCurriculumUnit(currId, u1.id);
		const snapAfter = curriculumStore.getCurriculumSnapshot(currId)!;
		const u2After = snapAfter.units.find((u) => u.id === u2.id)!;
		const ctxAfter = buildUnitContextText(snapAfter, u2After, "lesson");
		assert.match(
			ctxAfter,
			/Prerequisites: \(bypassed = deferred & unverified; never scold — verify quietly only if needed here\)/,
		);
	});
});

describe("V2-W2.6 — Surgical Prompt Guardrails, Placeholders, Quick-Ask & Arena Parity", () => {
	const readPrompt = (...parts: string[]) =>
		fs.readFileSync(path.join(PATHS.root, "src", "agent", "prompts", ...parts), "utf8");

	it("verifies all Wave 2 prompt guardrails and cleanups", () => {
		const formatting = readPrompt("shared", "40-formatting.md");
		assert.match(formatting, /\[sky:<id1>, sky:<id2>\]/);
		assert.doesNotMatch(formatting, /\[sky:n_1, sky:n_2\]/);

		const voice = readPrompt("shared", "10-voice.md");
		assert.match(voice, /raw node\/unit slugs/i);
		assert.match(voice, /revision integers/i);
		assert.match(voice, /DAG\/sink jargon/i);

		const design = readPrompt("curriculum-architect", "10-design-doctrine.md");
		assert.match(design, /Call inspection tools directly without narrating your tool steps aloud\./);
		assert.match(design, /Summarize what each step develops without spoiling answers, formulas, or punchlines to banked problems\./);

		const posture = readPrompt("curriculum-architect", "00-posture-gate.md");
		assert.match(posture, /curriculum_patch.*in-place/i);
		assert.match(posture, /NEVER call `curriculum_propose_draft`/);

		const phaseGate = readPrompt("lesson", "00-phase-gate.md");
		assert.match(phaseGate, /Standalone one-off quick ask/i);
		assert.match(phaseGate, /without calling `probe_done`/);

		const prober = readPrompt("prober", "10-probe-doctrine.md");
		assert.match(
			prober,
			/Zero praise, reaction, or social commentary between probe questions — move directly to the next diagnostic question or `probe_done`\./,
		);
		assert.match(prober, /Standalone one-off quick ask/i);

		const materials = readPrompt("shared", "29-study-materials.md");
		assert.doesNotMatch(materials, /\*\*6 actions:\*\*/);
		assert.match(materials, /Board Self-Containment Rule/);
		assert.match(materials, /Sync `inspect_page` vs\. Async `pdf`/);

		const arena = readPrompt("arena", "10-themecp-doctrine.md");
		assert.match(arena, /bug-free code in the chosen language under pressure/);
		assert.doesNotMatch(arena, /bug-free C\+\+ under pressure/);
	});
});
