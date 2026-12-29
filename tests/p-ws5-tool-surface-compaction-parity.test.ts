import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Value } from "typebox/value";
import { PATHS } from "../config.ts";
import { appendAcpToolOrientation } from "../src/agent/antigravity/stream.ts";
import {
	createCurriculumArchitectAgent,
	createLessonAgent,
	createPracticeAgent,
} from "../src/agent/teacher-agent.ts";
import { createLessonTools } from "../src/agent/tools.ts";
import {
	computeDraftQualityDiagnostics,
	createCurriculumArchitectTools,
	createCurriculumInspectTool,
	createCurriculumPatchTool,
	createCurriculumProposeDraftTool,
	createSkipChallengePassedTool,
	patchOpSchema,
	validatePatchOpInputs,
} from "../src/agent/tools/curriculum.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";
import { prepareAuditorReview, skyTools } from "../src/agent/tools/graph.ts";
import { grepTool } from "../src/agent/tools/grep.ts";
import { createPracticeGate, practiceTools, problemTool } from "../src/agent/tools/practice.ts";
import { createSessionEvidenceTool } from "../src/agent/tools/session-evidence.ts";
import { healEncodedArguments } from "../src/core/argument-heal.ts";
import { measurePrefixTokens } from "../src/core/cache-metrics.ts";
import {
	stripChatCitationWrapper,
	stripSkyCitationWrapper,
	stripSourceCitationWrapper,
} from "../src/core/chains.ts";
import { CORE_TOOL_PHRASES } from "../src/core/classroom-phrases.ts";
import { buildCompactionPrompt, extractSessionInvariants } from "../src/core/compaction.ts";
import type { CurriculumSnapshot } from "../src/core/contracts/curriculum.ts";
import type { GraphNode } from "../src/core/contracts/graph.ts";
import { SEND_TO_USER_TOOL, toLlmMessages, type LhMessage } from "../src/core/native-messages.ts";
import { parseQuestionInput } from "../src/core/tool-parts.ts";
import {
	CORE_REGISTRY_LOOKUP_TOOL_NAMES,
	CORE_RESERVED_TOOL_NAMES,
	CORE_TOOL_NAMES,
	CORE_TOOL_REGISTRY,
} from "../src/core/tool-registry.ts";
import { projectView } from "../src/core/view.ts";
import { cleanGeneratedTitle, kickAutoTitle, resetAutoTitleState } from "../src/server/auto-title.ts";
import {
	buildPromptCompositionContext,
	compactionKindFor,
	estimatePreConstructPrefixTokens,
	measureAgentPrefixTokens,
} from "../src/server/prompt-context.ts";
import { effectiveSettings } from "../src/server/stores.ts";
import { closeWorkbenchDb } from "../src/store/sqlite/db.ts";

function serializedChars(tool: { name: string; description: string; parameters: unknown }): number {
	return JSON.stringify({
		name: tool.name,
		description: tool.description,
		parameters: tool.parameters,
	}).length;
}

function makeStubStores() {
	const nodes: GraphNode[] = [
		{
			id: "n_newton2",
			name: "Newton's Second Law",
			statement: "Net force equals mass times acceleration.",
			aliases: ["F=ma"],
			createdAt: "2026-10-01T00:00:00Z",
			provenance: [{ chatId: "chat_1", messageId: "m1" }],
		},
	];
	const chatStore = {
		getChat: () => null,
		getChatMeta: () => ({ id: "chat_1", title: "Mechanics", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" }),
		listChats: () => [{ id: "chat_1", title: "Mechanics", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", messageCount: 2 }],
		saveImageSnapshot: () => {},
		saveTree: () => {},
	} as never;
	const graphStore = {
		readNodes: () => nodes,
		readChains: () => [],
		readCheckpoints: () => [],
		readCoverage: () => [],
		readSources: () => [],
		readPositions: () => ({}),
		writePositions: () => {},
		readClusterLabels: () => [],
		appendClusterLabel: () => {},
		appendNamingRun: () => {},
		resolveCanonicalNodeId: (id: string) => (id === "n_old" ? "n_newton2" : id),
	} as never;
	const jobStore = {
		createJob: (() => ({ id: "j1" })) as never,
		getJob: () => undefined,
		findJobByToolCallId: () => undefined,
		listJobs: () => [],
		updateJob: () => undefined,
	} as never;
	const curriculumMaterials = {
		listMaterials: () => [],
		getMaterial: () => null,
	};
	const sessionEvidence = {
		defaultCurriculumId: "curr_1",
		search: () => [],
		readExcerpt: () => null,
	};
	const standaloneEvidence = {
		search: () => [],
		readExcerpt: () => null,
	};
	return { chatStore, graphStore, jobStore, curriculumMaterials, sessionEvidence, standaloneEvidence };
}

function makeSnapshot(overrides?: Partial<CurriculumSnapshot>): CurriculumSnapshot {
	return {
		curriculum: {
			id: "curr_1",
			title: "Classical Mechanics",
			goal: "Master Newtonian dynamics",
			status: "active",
			currentRevision: 3,
			architectChatId: "arch_1",
			milestones: [{ id: "m1", title: "Dynamics", orderIndex: 0 }],
			pendingPatch: null,
			createdAt: "2026-10-01T00:00:00Z",
			updatedAt: "2026-10-10T00:00:00Z",
		},
		units: [
			{
				id: "u1",
				curriculumId: "curr_1",
				slug: "free-body-diagrams",
				title: "Free-Body Diagrams",
				summary: "Isolate bodies and enumerate forces.",
				milestoneId: "m1",
				orderIndex: 0,
				prereqIds: [],
				status: "solid",
				objectives: [
					{ id: "obj_1", text: "Draw complete free-body diagrams", status: "demonstrated" },
					{ id: "obj_2", text: "Understand vectors intuitively", status: "unassessed" },
				],
				skyNodeIds: ["n_newton2"],
				revisitDueAt: "2026-01-01T00:00:00Z",
				revisitStage: 2,
				revisitFlaggedReason: "Missed normal force on incline",
				learnerNotes: "",
				createdAt: "2026-10-01T00:00:00Z",
				updatedAt: "2026-10-10T00:00:00Z",
			},
			{
				id: "u2",
				curriculumId: "curr_1",
				slug: "inclined-planes",
				title: "Inclined Planes",
				summary: "Decompose gravity along tilted axes.",
				milestoneId: "m1",
				orderIndex: 1,
				prereqIds: ["u1"],
				status: "not_started",
				objectives: [{ id: "obj_3", text: "Resolve forces parallel and perpendicular to a ramp", status: "unassessed" }],
				skyNodeIds: [],
				revisitDueAt: null,
				revisitStage: 0,
				revisitFlaggedReason: null,
				learnerNotes: "",
				createdAt: "2026-10-01T00:00:00Z",
				updatedAt: "2026-10-10T00:00:00Z",
			},
		],
		sessions: [],
		sources: [],
		problemsByUnit: {
			u1: [
				{
					id: "uprob_1",
					curriculumId: "curr_1",
					unitId: "u1",
					origin: "banked",
					kind: "problem",
					label: "P1",
					title: "Hanging Block",
					statement: "Find tension.",
					mode: "recall",
					difficulty: "core",
					usageHint: "practice",
					modelSolution: "T = mg",
					sourceId: "csrc_1",
					corpusProblemId: "cprob_1",
					objectiveIds: ["obj_1"],
					orderIndex: 0,
					usedInLesson: false,
					attemptsCount: 0,
					solvedCleanCount: 0,
					lastOutcome: null,
					lastRung: null,
					lastMissClass: null,
					lastAttemptedAt: null,
					createdAt: "2026-10-01T00:00:00Z",
					updatedAt: "2026-10-01T00:00:00Z",
				},
			],
		},
		upNextUnitIds: ["u2"],
		...overrides,
	};
}

describe("P-WS5 — SLA-5.1 & SLA-5.2: Wire tool budgets, flat curriculum_patch & session-invariant trimming", () => {
	it("hits all per-room tool count/token ceilings and per-tool schema size caps with 0 nested anyOf in patchOpSchema", () => {
		const { chatStore, graphStore, jobStore, curriculumMaterials, sessionEvidence, standaloneEvidence } = makeStubStores();
		const snap = makeSnapshot();
		const inspectCtx = { curriculumId: "curr_1", getSnapshot: () => snap };

		const lessonCurr = createLessonTools({
			chatId: "c1",
			chatStore,
			deliver: () => {},
			jobStore,
			spawn: () => {},
			graphStore,
			curriculumInspect: inspectCtx,
			curriculumMaterials,
			sessionEvidence,
			unitObjectives: () => snap.units[0]!.objectives,
			validateUnitProblemId: () => ({ ok: true }),
			markProblemUsedInLesson: () => ({ ok: true }),
		});
		const lessonSolo = createLessonTools({
			chatId: "c2",
			chatStore,
			deliver: () => {},
			jobStore,
			spawn: () => {},
			graphStore,
			curriculumMaterials,
			sessionEvidence: standaloneEvidence,
		});
		const lessonFreeSolo = createLessonTools(
			{
				chatId: "c3",
				chatStore,
				deliver: () => {},
				jobStore,
				spawn: () => {},
				graphStore,
				curriculumMaterials,
				sessionEvidence: standaloneEvidence,
			},
			{ explain: true },
		);
		const practiceCurr = practiceTools({
			chatId: "c4",
			chatStore,
			graph: { chatStore, graphStore },
			jobs: { chatId: "c4", jobStore, spawn: () => {} },
			curriculumInspect: inspectCtx,
			curriculumMaterials,
			sessionEvidence,
			unitObjectives: () => snap.units[0]!.objectives,
			resolveBankedProblem: () => ({ id: "uprob_1", objectiveIds: ["obj_1"] }),
		});
		const practiceSolo = practiceTools({
			chatId: "c5",
			chatStore,
			graph: { chatStore, graphStore },
			jobs: { chatId: "c5", jobStore, spawn: () => {} },
			curriculumMaterials,
			sessionEvidence: standaloneEvidence,
		});
		const skipTools = practiceTools({
			chatId: "c6",
			chatStore,
			graph: { chatStore, graphStore },
			jobs: { chatId: "c6", jobStore, spawn: () => {} },
			curriculumInspect: inspectCtx,
			curriculumMaterials,
			sessionEvidence,
			unitObjectives: () => snap.units[0]!.objectives,
			resolveBankedProblem: () => ({ id: "uprob_1", objectiveIds: ["obj_1"] }),
			skipChallengeMode: true,
			extraTools: (gate) => ({
				skip_challenge_passed: createSkipChallengePassedTool(
					{
						chatId: "c6",
						curriculumId: "curr_1",
						unitId: "u1",
						getMessages: () => [],
						getUnit: () => snap.units[0]!,
						markSkippedVerified: () => {},
					},
					gate,
				),
			}),
		});
		const archTools = createCurriculumArchitectTools({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
			proposeDraft: () => ({ ok: true, snapshot: snap }),
			stagePatch: () => ({ ok: false, errors: [] }),
			graph: { chatStore, graphStore },
			jobs: { chatId: "c7", jobStore, spawn: () => {} },
			curriculumMaterials,
			sessionEvidence,
		});

		const measure = (reg: Record<string, { name: string; description: string; parameters: unknown }>) => {
			const b = measurePrefixTokens("", Object.values(reg) as never);
			return {
				count: b.toolCount,
				tokens4: Math.ceil(b.toolChars / 4),
				tokens35: b.toolTokens,
			};
		};

		const mLC = measure(lessonCurr);
		const mLS = measure(lessonSolo);
		const mLF = measure(lessonFreeSolo);
		const mPC = measure(practiceCurr);
		const mPS = measure(practiceSolo);
		const mSK = measure(skipTools);
		const mAR = measure(archTools);

		// Pin to Ruling O-2 tool ceilings (on measurePrefixTokens AND ceil(chars/4))
		assert.ok(mLC.count <= 20 && mLC.tokens4 <= 5_750 && mLC.tokens35 <= 6_300, `Lesson curr exceeded: ${JSON.stringify(mLC)}`);
		assert.ok(mLS.count <= 19 && mLS.tokens4 <= 5_250 && mLS.tokens35 <= 5_800, `Lesson solo exceeded: ${JSON.stringify(mLS)}`);
		assert.ok(mLF.count <= 20 && mLF.tokens4 <= 4_850 && mLF.tokens35 <= 5_400, `Lesson free solo exceeded: ${JSON.stringify(mLF)}`);
		assert.ok(mPC.count <= 15 && mPC.tokens4 <= 3_900 && mPC.tokens35 <= 4_200, `Practice curr exceeded: ${JSON.stringify(mPC)}`);
		assert.ok(mPS.count <= 14 && mPS.tokens4 <= 3_400 && mPS.tokens35 <= 3_800, `Practice solo exceeded: ${JSON.stringify(mPS)}`);
		assert.ok(mSK.count <= 16 && mSK.tokens4 <= 4_100 && mSK.tokens35 <= 4_400, `Skip Challenge exceeded: ${JSON.stringify(mSK)}`);
		assert.ok(mAR.count <= 14 && mAR.tokens4 <= 4_800 && mAR.tokens35 <= 5_300, `Architect exceeded: ${JSON.stringify(mAR)}`);

		// SLA-5.2 per-tool size caps
		assert.ok(serializedChars(archTools.curriculum_patch!) <= 4_200, `curriculum_patch=${serializedChars(archTools.curriculum_patch!)}`);
		assert.ok(serializedChars(archTools.curriculum_propose_draft!) <= 3_500, `curriculum_propose_draft=${serializedChars(archTools.curriculum_propose_draft!)}`);
		assert.ok(serializedChars(lessonCurr.quiz!) <= 3_400, `quiz=${serializedChars(lessonCurr.quiz!)}`);
		assert.ok(serializedChars(lessonCurr.read_material!) <= 2_500, `read_material=${serializedChars(lessonCurr.read_material!)}`);
		assert.ok(serializedChars(lessonCurr.visual!) <= 1_600, `visual=${serializedChars(lessonCurr.visual!)}`);

		// Flat patchOpSchema: 0 top-level anyOf branches
		assert.equal(patchOpSchema.type, "object");
		assert.equal("anyOf" in patchOpSchema, false);

		// Session-invariant schema stripping
		assert.equal("objectiveReads" in (lessonSolo.probe_done!.parameters as { properties: { assessment: { properties: Record<string, unknown> } } }).properties.assessment.properties, false);
		assert.equal("objectiveReads" in (lessonCurr.probe_done!.parameters as { properties: { assessment: { properties: Record<string, unknown> } } }).properties.assessment.properties, true);
		assert.equal("nodeObjectives" in (lessonSolo.plan_init!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("nodeObjectives" in (lessonCurr.plan_init!.parameters as { properties: Record<string, unknown> }).properties, true);
		assert.equal("curriculumProblemId" in (lessonSolo.quiz!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("curriculumProblemId" in (lessonCurr.quiz!.parameters as { properties: Record<string, unknown> }).properties, true);
		assert.equal("curriculumProblemId" in (lessonSolo.record_lesson_evidence!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("objectiveIds" in (practiceSolo.problem!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("objectiveIds" in (practiceCurr.problem!.parameters as { properties: Record<string, unknown> }).properties, true);
		assert.equal("objectiveIds" in (practiceSolo.conclude!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("curriculumId" in (lessonSolo.session_evidence!.parameters as { properties: Record<string, unknown> }).properties, false);
		assert.equal("curriculumId" in (lessonCurr.session_evidence!.parameters as { properties: Record<string, unknown> }).properties, true);

		// Required-first ordering on problem & conclude
		const probKeys = Object.keys((practiceCurr.problem!.parameters as { properties: Record<string, unknown> }).properties);
		assert.deepEqual(probKeys.slice(0, 3), ["mode", "objectiveIds", "curriculumProblemId"]);
		const concKeys = Object.keys((practiceCurr.conclude!.parameters as { properties: Record<string, unknown> }).properties);
		assert.deepEqual(concKeys.slice(0, 4), ["outcome", "rung", "missClass", "retest"]);
		assert.equal(concKeys.at(-1), "verdict");

		// Zero stale "LearnHarness" across all foreground tool descriptions
		for (const reg of [lessonCurr, lessonFreeSolo, practiceCurr, skipTools, archTools]) {
			for (const tool of Object.values(reg)) {
				assert.ok(
					!/learnharness/i.test(tool.description),
					`Tool "${tool.name}" leaked stale LearnHarness wording: ${tool.description}`,
				);
			}
		}
		assert.ok(grepTool.description.includes("Chalk & Sky credential stores"));
	});
});

describe("P-WS5 — W-01: Foreground Sky consolidation + Auditor & v12 replay preservation", () => {
	it("consolidates foreground Sky to 2 tools, keeps Auditor 4-tool set intact, and updates CORE_TOOL_REGISTRY", async () => {
		const { chatStore, graphStore } = makeStubStores();
		const fg = skyTools({ chatStore, graphStore });
		assert.deepEqual(Object.keys(fg).sort(), ["sky_inspect", "sky_search"]);

		const sessionsOut = (await fg.sky_search!.execute("tc1", { action: "sessions" })).details as string;
		assert.match(sessionsOut, /Mechanics/);
		const ideasOut = (await fg.sky_search!.execute("tc2", { sessionId: "chat_1" })).details as string;
		assert.match(ideasOut, /Newton's Second Law/);
		const inspectOut = (await fg.sky_inspect!.execute("tc3", { nodeIds: ["[sky:n_newton2]"] })).details as string;
		assert.match(inspectOut, /Newton's Second Law/);
		assert.doesNotMatch(inspectOut, /resolved from \[sky:/);

		const auditor = prepareAuditorReview({ chatStore, graphStore });
		assert.deepEqual(Object.keys(auditor.tools).sort(), [
			"find_candidates",
			"list_propositions",
			"list_sessions",
			"sky_search",
		]);

		assert.deepEqual(CORE_TOOL_REGISTRY.list_sessions.rooms, []);
		assert.deepEqual(CORE_TOOL_REGISTRY.list_propositions.rooms, []);
		assert.equal(CORE_TOOL_REGISTRY.list_sessions.legacyReplayOnly, true);
		assert.ok(CORE_TOOL_NAMES.includes("list_sessions"));
		assert.ok(CORE_RESERVED_TOOL_NAMES.has("list_propositions"));
		assert.ok(CORE_REGISTRY_LOOKUP_TOOL_NAMES.has("list_sessions"));
		assert.ok("list_sessions" in CORE_TOOL_PHRASES);
		assert.ok((CORE_TOOL_REGISTRY.skip_challenge_passed.rooms as readonly string[]).includes("skip-challenge"));
		assert.ok((CORE_TOOL_REGISTRY.conclude.rooms as readonly string[]).includes("skip-challenge"));
		assert.ok((CORE_TOOL_REGISTRY.problem.rooms as readonly string[]).includes("skip-challenge"));
	});
});

describe("P-WS5 — W-03 & C-8: Citation strippers, scalar-to-array healing & boundary aliases", () => {
	it("unwraps [sky:], [source:#p], [chat:#msg] and guards scalar-to-array empty-string C-8", async () => {
		assert.equal(stripSkyCitationWrapper("[sky:n_abc]"), "n_abc");
		assert.equal(stripSkyCitationWrapper("sky:n_abc"), "n_abc");
		assert.equal(stripSourceCitationWrapper("[source:csrc_42#p12]"), "csrc_42");
		assert.equal(stripSourceCitationWrapper("source:csrc_42"), "csrc_42");
		assert.deepEqual(stripChatCitationWrapper("[chat:chat_9#msg_7]"), { chatId: "chat_9", messageId: "msg_7" });
		assert.deepEqual(stripChatCitationWrapper("chat:chat_9"), { chatId: "chat_9" });

		const schema = {
			properties: {
				objectiveIds: { type: "array", items: { type: "string" } },
				correctAnswer: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
			},
		};
		assert.deepEqual(healEncodedArguments({ objectiveIds: "obj_1" }, schema), { objectiveIds: ["obj_1"] });
		// C-8 empty-string and broken-JSON guards
		assert.deepEqual(healEncodedArguments({ objectiveIds: "" }, schema), { objectiveIds: "" });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "   " }, schema), { objectiveIds: "   " });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "[unclosed" }, schema), { objectiveIds: "[unclosed" });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "{obj}" }, schema), { objectiveIds: "{obj}" });
		// Union accepting string stays string untouched
		assert.deepEqual(healEncodedArguments({ correctAnswer: "a" }, schema), { correctAnswer: "a" });

		// read_material unwraps [source:...#p4]
		let requestedSourceId = "";
		const rmTool = createReadMaterialTool({
			listMaterials: () => [],
			getMaterial: (id) => {
				requestedSourceId = id;
				return null;
			},
		});
		const preRm = rmTool.prepareArguments!({ action: "overview", sourceId: "[source:csrc_9#p4]" }) as { sourceId: string };
		assert.equal(preRm.sourceId, "csrc_9");
		await rmTool.execute("tc", preRm as never);
		assert.equal(requestedSourceId, "csrc_9");

		// session_evidence unwraps [chat:chat_1#msg_5]
		let readReq: { chatId: string; aroundMessageId?: string } | null = null;
		const seTool = createSessionEvidenceTool({
			search: () => [],
			readExcerpt: (req) => {
				readReq = { chatId: req.chatId, aroundMessageId: req.aroundMessageId };
				return null;
			},
		});
		const preSe = seTool.prepareArguments!({ action: "read", chatId: "[chat:chat_1#msg_5]" }) as never;
		await seTool.execute("tc", preSe);
		assert.deepEqual(readReq, { chatId: "chat_1", aroundMessageId: "msg_5" });

		// problem auto-inherits objectiveIds from curriculumProblemId and unwraps [sky:...] BEFORE validation
		const gate = createPracticeGate({ chatId: "c1", chatStore: { getChat: () => null } });
		const pTool = problemTool(
			gate,
			() => [{ id: "n_newton2", name: "Newton's Second Law" }],
			() => [{ id: "obj_1", text: "Draw FBDs" }],
			(pid) => (pid === "uprob_1" ? { id: "uprob_1", objectiveIds: ["obj_1"] } : null),
		);
		const preProb = pTool.prepareArguments!({
			mode: "recall",
			curriculumProblemId: "uprob_1",
			statement: "Find T.",
			modelSolution: "T = mg",
			target: "[sky:n_newton2]",
		}) as Record<string, unknown>;
		assert.deepEqual(preProb.objectiveIds, ["obj_1"]);
		assert.deepEqual(preProb.target, ["n_newton2"]);
		assert.equal(Value.Check(pTool.parameters, preProb), true);
	});
});

describe("P-WS5 — W-04, E-03 & Ruling O-1: Flat curriculum_patch validation, Draft telemetry & spacedRevisits opt-in", () => {
	it("enforces Poka-Yoke patch errors, emits E-03 telemetry echo, and honors spacedRevisits opt-in in curriculum_inspect", async () => {
		const errs = validatePatchOpInputs([
			{ op: "update_unit", slug: "u1", objectives: ["a"], objectiveEdits: [{ action: "add", text: "b" }] },
			{ op: "update_unit", slug: "u1", problems: [{ title: "P", statement: "S" }] },
			{ op: "update_unit", slug: "u1", prereqSlugs: ["u0"] },
		]);
		assert.ok(errs.some((e) => e.includes("never both")));
		assert.ok(errs.some((e) => e.includes("upsert_unit_problems")));
		assert.ok(errs.some((e) => e.includes("set_prereqs")));

		const snap = makeSnapshot();
		const diag = computeDraftQualityDiagnostics(snap);
		assert.equal(diag.steps, 2);
		assert.equal(diag.boundCorpusProblems, 1);
		assert.deepEqual(diag.starvedSteps, ["inclined-planes"]);
		assert.equal(diag.fillerVerbObjectives, 1);

		const proposeTool = createCurriculumProposeDraftTool({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
			proposeDraft: () => ({ ok: true, snapshot: snap }),
			stagePatch: () => ({ ok: false, errors: [] }),
		});
		const propRes = await proposeTool.execute("tc_p", {
			title: "Classical Mechanics",
			goal: "Master Newtonian dynamics",
			units: [{ slug: "free-body-diagrams", title: "FBDs", objectives: ["Draw complete FBDs"] }],
		});
		const propText = (propRes.content[0] as { text: string }).text;
		assert.match(propText, /Draft quality check:/);
		assert.match(propText, /inclined-planes/);

		let staged = false;
		const patchTool = createCurriculumPatchTool({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
			proposeDraft: () => ({ ok: true, snapshot: snap }),
			stagePatch: () => {
				staged = true;
				return {
					ok: true,
					pendingPatch: {
						baseRevision: 3,
						summary: "test",
						operations: [],
						proposedAt: "2026-10-10T00:00:00Z",
						diffPreview: { addedUnitSlugs: [], updatedUnitSlugs: ["u1"], removedUnitSlugs: [], edgesChanged: false },
					},
				};
			},
		});
		const badPatch = await patchTool.execute("tc_bad", {
			expectedRevision: 3,
			summary: "bad",
			operations: [{ op: "update_unit", slug: "u1", problems: [{ title: "P", statement: "S" }] }],
		});
		assert.equal(staged, false);
		assert.match((badPatch.content[0] as { text: string }).text, /upsert_unit_problems/);

		// Ruling O-1: spacedRevisits opt-in enforcement in curriculum_inspect
		const inspectOff = createCurriculumInspectTool({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
			spacedRevisitsEnabled: () => false,
		});
		const unitOffText = ((await inspectOff.execute("tc_i1", { scope: "unit", unitRef: "free-body-diagrams" })).content[0] as { text: string }).text;
		assert.ok(unitOffText.includes("FLAG: Missed normal force on incline"), "FLAG must always surface");
		assert.ok(!unitOffText.includes("due 2026-01-01"), "timed revisitDueAt must stay hidden when spacedRevisits is OFF");

		const inspectOn = createCurriculumInspectTool({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
			spacedRevisitsEnabled: () => true,
		});
		const unitOnText = ((await inspectOn.execute("tc_i2", { scope: "unit", unitRef: "free-body-diagrams" })).content[0] as { text: string }).text;
		assert.ok(unitOnText.includes("FLAG: Missed normal force on incline"));
		assert.ok(unitOnText.includes("due 2026-01-01T00:00:00Z"), "timed revisitDueAt surfaces when spacedRevisits is ON");
	});
});

describe("P-WS5 — W-05, W-06 & W-07: v12+ Compaction, Auto-Titler, ACP Orientation & Claude -> Non-Claude parity", () => {
	it("enriches compaction invariants, handles skip-challenge compaction kind, and recalibrates prefix estimation", () => {
		assert.equal(compactionKindFor({ kind: "practice", messages: [] }, { role: "skip_challenge" }), "skip-challenge");
		assert.equal(compactionKindFor({ kind: "practice", messages: [] }, { role: "practice" }), "practice");

		const msgs: LhMessage[] = [
			{
				id: "m1",
				role: "assistant",
				api: "faux",
				provider: "faux",
				model: "m",
				content: [
					{
						type: "toolCall",
						id: "tc_prob_1",
						name: "problem",
						arguments: {
							mode: "recall",
							title: "Inclined Block",
							curriculumProblemId: "uprob_1",
							objectiveIds: ["obj_1"],
							statement: "Find a",
							modelSolution: "g sin theta",
						},
					},
				],
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 1,
			},
			{
				id: "m2",
				role: "assistant",
				api: "faux",
				provider: "faux",
				model: "m",
				content: [
					{
						type: "toolCall",
						id: "tc_conc_1",
						name: "conclude",
						arguments: { outcome: "solved", rung: null, missClass: null, retest: false, verdict: "Clean." },
					},
					{
						type: "toolCall",
						id: "tc_quiz_1",
						name: "quiz",
						arguments: { type: "check", nodeId: "n1", curriculumProblemId: "uprob_lesson_2" },
					},
				],
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 2,
			},
		];
		const invariants = extractSessionInvariants(msgs, {
			version: 1,
			nodes: [
				{ id: "basics", title: "Basics", established: true },
				{ id: "target", title: "Target", objectiveIds: ["obj_1"] },
			],
			edges: [{ from: "basics", to: "target" }],
		});
		assert.ok(invariants);
		assert.ok(invariants.includes("[callId=tc_conc_1]"));
		assert.ok(invariants.includes("[prob=uprob_1]"));
		assert.ok(invariants.includes("Worked banked problems: [uprob_lesson_2]"));
		assert.ok(invariants.includes("Pre-known foundation nodes: basics"));

		const skipPrompt = buildCompactionPrompt({ spanText: "span", planTreeText: null, kind: "skip-challenge" });
		assert.match(skipPrompt, /concludeToolCallId/);
		assert.match(skipPrompt, /skip_challenge_passed/);
		assert.match(skipPrompt, /hand-drawn sketch, drawing, or uploaded photo/);
		assert.match(skipPrompt, /pedagogicalSpine/);
		assert.match(skipPrompt, /bypassed/);

		// Prefix estimator accuracy within ±15% across rooms
		const { chatStore, graphStore, jobStore, curriculumMaterials, sessionEvidence, standaloneEvidence } = makeStubStores();
		const snap = makeSnapshot();
		const inspectCtx = { curriculumId: "curr_1", getSnapshot: () => snap };
		const fauxEngine = {
			model: { api: "faux", provider: "deepseek", id: "deepseek-flash", contextWindow: 64_000, input: ["text"] } as never,
			level: "off" as const,
			streamFn: (() => {
				throw new Error("unused");
			}) as never,
		};
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p-ws5-est-"));
		const prevData = PATHS.data;
		(PATHS as { data: string }).data = dir;
		try {
			const eff = effectiveSettings();
			const checks = [
				{
					label: "lesson-solo",
					agent: createLessonAgent(
						{ chatId: "c1", chatStore, deliver: () => {}, jobStore, spawn: () => {}, graphStore, curriculumMaterials, sessionEvidence: standaloneEvidence },
						{ engine: fauxEngine, promptContext: buildPromptCompositionContext({ record: { kind: "teach" }, effective: eff, disableLocalFs: false }) },
					),
					est: estimatePreConstructPrefixTokens({
						kind: "teach",
						effective: eff,
						promptContext: buildPromptCompositionContext({ record: { kind: "teach" }, effective: eff, disableLocalFs: false }),
					}),
				},
				{
					label: "practice-curr",
					agent: createPracticeAgent(
						{
							chatId: "c2",
							chatStore,
							graph: { chatStore, graphStore },
							jobs: { chatId: "c2", jobStore, spawn: () => {} },
							curriculumInspect: inspectCtx,
							curriculumMaterials,
							sessionEvidence,
							unitObjectives: () => snap.units[0]!.objectives,
						},
						{
							engine: fauxEngine,
							promptContext: buildPromptCompositionContext({
								record: { kind: "practice", curriculumUnitId: "u1" },
								unitLink: { curriculumId: "curr_1", unitId: "u1", role: "practice" },
								effective: eff,
								disableLocalFs: false,
							}),
						},
					),
					est: estimatePreConstructPrefixTokens({
						kind: "practice",
						unitRole: "practice",
						effective: eff,
						promptContext: buildPromptCompositionContext({
							record: { kind: "practice", curriculumUnitId: "u1" },
							unitLink: { curriculumId: "curr_1", unitId: "u1", role: "practice" },
							effective: eff,
							disableLocalFs: false,
						}),
					}),
				},
				{
					label: "architect",
					agent: createCurriculumArchitectAgent(
						{
							curriculumId: "curr_1",
							getSnapshot: () => snap,
							proposeDraft: () => ({ ok: true, snapshot: snap }),
							stagePatch: () => ({ ok: false, errors: [] }),
							graph: { chatStore, graphStore },
							jobs: { chatId: "c3", jobStore, spawn: () => {} },
							curriculumMaterials,
							sessionEvidence,
						},
						{ engine: fauxEngine, promptContext: buildPromptCompositionContext({ record: { kind: "curriculum-architect" }, effective: eff, disableLocalFs: false }) },
					),
					est: estimatePreConstructPrefixTokens({
						kind: "curriculum-architect",
						effective: eff,
						promptContext: buildPromptCompositionContext({ record: { kind: "curriculum-architect" }, effective: eff, disableLocalFs: false }),
					}),
				},
			];
			for (const c of checks) {
				const actual = measureAgentPrefixTokens(c.agent);
				const relErr = Math.abs(c.est - actual) / actual;
				assert.ok(relErr <= 0.1, `${c.label}: est=${c.est} vs actual=${actual} (${(relErr * 100).toFixed(1)}% off)`);
			}
		} finally {
			closeWorkbenchDb(dir);
			(PATHS as { data: string }).data = prevData;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("skips auto-titler on curriculum unit sittings and widens cleanGeneratedTitle prefix stripping", () => {
		assert.equal(cleanGeneratedTitle("Curriculum: Newtonian Mechanics."), "Newtonian Mechanics");
		assert.equal(cleanGeneratedTitle("Topic: Linear Algebra"), "Linear Algebra");

		resetAutoTitleState();
		let streamCalls = 0;
		const unitChat = {
			id: "unit_chat_1",
			title: "Free-Body Diagrams",
			kind: "teach" as const,
			curriculumId: "curr_1",
			curriculumUnitId: "u1",
			messages: [{ id: "u1", role: "user", content: "Let's begin", timestamp: 1 }],
			turns: [],
		};
		kickAutoTitle("unit_chat_1", "Free-Body Diagrams", () => ({
			chatStore: { getChat: () => unitChat, renameChat: () => { throw new Error("must not rename"); } } as never,
			engine: {
				model: { api: "faux", provider: "faux", id: "cheap" } as never,
				level: "off",
				streamFn: (() => {
					streamCalls++;
					throw new Error("must not invoke model");
				}) as never,
			},
		}));
		assert.equal(streamCalls, 0);
	});

	it("cleans ACP tool orientation, projects send_to_user for Claude -> non-Claude switches, and replays v12 legacy tools", () => {
		const oriented = appendAcpToolOrientation("Prompt", [
			{ name: "read", description: "r", parameters: {} as never },
			{ name: "pdf", description: "p", parameters: {} as never },
			{ name: "read_material", description: "m", parameters: {} as never },
		]);
		assert.ok(oriented.includes("Chalk & Sky's bridged file tools (read, pdf)"));
		assert.ok(!/\b(?:catalog|lab|arena)\b/i.test(oriented), `Stale room token leaked: ${oriented}`);

		// SLA-5.5: mid-session Claude -> non-Claude projection
		const claudeHistory: LhMessage[] = [
			{ id: "m_u1", role: "user", content: "Explain friction.", timestamp: 1 },
			{
				id: "m_a1",
				role: "assistant",
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-sonnet",
				content: [
					{ type: "toolCall", id: "stu_ok", name: SEND_TO_USER_TOOL, arguments: { message: "Static friction matches applied force up to mu_s N." } },
					{ type: "toolCall", id: "stu_fail", name: SEND_TO_USER_TOOL, arguments: { message: "" } },
				],
				usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 2,
			},
			{
				id: "m_tr_ok",
				role: "toolResult",
				toolCallId: "stu_ok",
				toolName: SEND_TO_USER_TOOL,
				content: [{ type: "text", text: "Message received for display." }],
				isError: false,
				timestamp: 3,
			},
			{
				id: "m_tr_fail",
				role: "toolResult",
				toolCallId: "stu_fail",
				toolName: SEND_TO_USER_TOOL,
				content: [{ type: "text", text: "invalid" }],
				isError: true,
				timestamp: 4,
			},
		];
		const snapshotBefore = JSON.stringify(claudeHistory);

		// Non-Claude wire: inlined text, 0 send_to_user toolCalls or toolResults, failed call omitted
		const nonClaudeWire = toLlmMessages(claudeHistory, { inlineSendToUser: true });
		assert.equal(nonClaudeWire.length, 2);
		const assistantWire = nonClaudeWire[1]!;
		assert.equal(assistantWire.role, "assistant");
		assert.deepEqual(assistantWire.content, [
			{ type: "text", text: "Static friction matches applied force up to mu_s N." },
		]);
		assert.equal(JSON.stringify(claudeHistory), snapshotBefore, "persisted LhMessage[] must never mutate");

		// Claude -> Claude wire: byte-identical native replay
		const claudeWireA = toLlmMessages(claudeHistory, { inlineSendToUser: false });
		const claudeWireB = toLlmMessages(claudeHistory);
		assert.deepEqual(claudeWireA, claudeWireB);
		assert.equal(claudeWireA.length, 4);

		// SLA-5.4: v12 legacy transcript replay (list_sessions, list_propositions, quiz)
		const legacyTranscript: LhMessage[] = [
			{ id: "v_u1", role: "user", content: "What did I learn before?", timestamp: 1 },
			{
				id: "v_a1",
				role: "assistant",
				api: "faux",
				provider: "faux",
				model: "m",
				content: [
					{ type: "toolCall", id: "ls_1", name: "list_sessions", arguments: {} },
					{ type: "toolCall", id: "lp_1", name: "list_propositions", arguments: { session: "c1" } },
					{
						type: "toolCall",
						id: "q_1",
						name: "quiz",
						arguments: {
							type: "check",
							nodeId: "n1",
							question: "2+2?",
							options: [{ label: "4", value: "4" }, { label: "5", value: "5" }],
							explanation: "2+2=4",
							correctAnswer: "4",
						},
					},
				],
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 2,
			},
			{
				id: "v_tr1",
				role: "toolResult",
				toolCallId: "ls_1",
				toolName: "list_sessions",
				content: [{ type: "text", text: "1 session" }],
				isError: false,
				timestamp: 3,
			},
			{
				id: "v_tr2",
				role: "toolResult",
				toolCallId: "lp_1",
				toolName: "list_propositions",
				content: [{ type: "text", text: "1 idea" }],
				isError: false,
				timestamp: 4,
			},
		];
		const view = projectView(legacyTranscript);
		assert.ok(view.length >= 2);
		const parsedQuiz = parseQuestionInput("quiz", {
			type: "check",
			nodeId: "n1",
			question: "2+2?",
			options: [{ label: "4", value: "4" }, { label: "5", value: "5" }],
			explanation: "2+2=4",
			correctAnswer: "4",
		});
		assert.ok(parsedQuiz);
	});
});
