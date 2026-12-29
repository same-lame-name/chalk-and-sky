/**
 * Layer 1 Offline Suite 1B — Full Runtime, Modality, Defensive-Healing,
 * v12 Golden Replay, Compaction, Auto-Titler & Full-Repo LOC Certification
 * (`IMP-5` / `P-WS6b`, `$0`).
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { fauxAssistantMessage, fauxToolCall, type AssistantMessage, type ToolResultMessage } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { PATHS } from "../config.ts";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import { DemoOutputCard } from "../components/artifacts/demo-card.tsx";
import { healEncodedArguments } from "../src/core/argument-heal.ts";
import {
	buildCorpusSections, buildCompactionPrompt, computeSessionCacheBreakdown,
	extractSessionInvariants, newUserMessage, parseQuestionInput,
	partitionSectionsIntoWindows, projectView, resolveBackgroundRoleCacheRetention,
	resolveTheme, SEND_TO_USER_TOOL, sideChatLessonDocument, SKIP_CONCLUDE_ACK_TEXT,
	stripChatCitationWrapper, stripSkyCitationWrapper, stripSourceCitationWrapper,
	toLlmMessages, type ChatRecord, type LhMessage, type PlanTree,
	type PluginProblemSnapshot, type PluginQuestionSnapshot,
} from "../src/core/index.ts";
import { composeSideChatInstructions } from "../src/agent/side-chat.ts";
import { clampAtSentenceBoundary, extractAuthorLabelFromTitle } from "../src/agent/subagents/corpus-compiler.ts";
import { formatRunResult } from "../src/agent/subagents/demo-builder.ts";
import { createCurriculumArchitectAgent, createLessonAgent, createPracticeAgent } from "../src/agent/teacher-agent.ts";
import {
	createCurriculumInspectTool,
	createSkipChallengePassedTool,
	healCurriculumSourceAnchorKinds,
	proposeDraftInputSchema,
	validatePatchOpInputs,
} from "../src/agent/tools/curriculum.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";
import { skyTools } from "../src/agent/tools/graph.ts";
import { createLessonPlanLedger, planTools } from "../src/agent/tools/plan.ts";
import { admitPracticeProblem, createPracticeGate, practiceTools, problemTool } from "../src/agent/tools/practice.ts";
import { createSessionEvidenceTool } from "../src/agent/tools/session-evidence.ts";
import { kickAutoTitle, resetAutoTitleState } from "../src/server/auto-title.ts";
import {
	activateDraftCurriculum, buildArchitectContextText, buildUnitContextText,
	bypassCurriculumUnit, createDraftCurriculum, proposeDraftStructure,
	startUnitSession, updateUnitManualProgress,
} from "../src/server/curricula.ts";
import {
	buildPromptCompositionContext, compactionKindFor,
	estimatePreConstructPrefixTokens, measureAgentPrefixTokens,
} from "../src/server/prompt-context.ts";
import { buildSidePerTurnReference } from "../src/server/side-chat-grounding.ts";
import { effectiveSettings } from "../src/server/stores.ts";
import { createCurriculumInspectContext } from "../src/server/turn-dispatch.ts";
import { chatStore } from "../src/store/chats.ts";
import { indexCorpusSourceChunks } from "../src/store/corpus-chunks.ts";
import { CURRENT_CORPUS_COMPILER_VERSION } from "../src/store/corpus-compilation.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { recordCurriculumProblemAttempt } from "../src/store/curriculum-problems.ts";
import { decodeMessageRows, insertFullChatRecordTx } from "../src/store/sqlite/chat-codec.ts";
import { closeWorkbenchDbsUnder, CURRENT_DB_SCHEMA_VERSION, withDb } from "../src/store/sqlite/db.ts";
import { normalizeTikzSource } from "../plugins/rich-code-blocks/src/tex-normalize.ts";
import { problemDefinition as CODING_PROBLEM_DEF } from "../plugins/coding-questions/src/contract.ts";
import { buildSafeRunnerEnv, runTests, submissionFilenameForLanguage } from "../plugins/coding-questions/src/runner.ts";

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
	api: "anthropic-messages", provider: "anthropic", model: "test-model",
	usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
} as const;
const FAUX_ENGINE = {
	model: { api: "faux", provider: "deepseek", id: "deepseek-flash", contextWindow: 128_000, input: ["text"] } as never,
	level: "off" as const,
	streamFn: (() => { throw new Error("offline test — streamFn unused"); }) as never,
};

describe("P-WS6b 1B.1 — Generalized E-01 Chunk Coverage & E-02 Clamping/Label Post-Fill", () => {
	it("covers 100% of leading, interstitial, and trailing chapter chunks without double-billing and honors E-02", () => {
		const chunks = [
			{ chunkIndex: 0, sectionPath: ["Chapter 1: Kinematics"], pageStart: 1, pageEnd: 1, text: "Problem 1.1: Opening train.", tokenEstimate: 350 },
			{ chunkIndex: 1, sectionPath: ["Chapter 1: Kinematics", "1.2 Acceleration"], pageStart: 2, pageEnd: 2, text: "Problem 1.2: Falling stone.", tokenEstimate: 350 },
			{ chunkIndex: 2, sectionPath: ["Chapter 1: Kinematics"], pageStart: 3, pageEnd: 3, text: "Interstitial graphical bridge.", tokenEstimate: 300 },
			{ chunkIndex: 3, sectionPath: ["Chapter 1: Kinematics", "1.3 Relative Motion"], pageStart: 4, pageEnd: 4, text: "Problem 1.3: River boat.", tokenEstimate: 350 },
			{ chunkIndex: 4, sectionPath: ["Chapter 1: Kinematics"], pageStart: 5, pageEnd: 5, text: "Problem 1.4: Trailing synthesis.", tokenEstimate: 400 },
		];
		const sections = buildCorpusSections({ corpusSourceId: "csrc_e01", title: "Mechanics", format: "markdown", storageKind: "blob", chunks });
		const seen = new Set<number>();
		for (const w of partitionSectionsIntoWindows(sections)) {
			for (const s of w.sections) {
				for (let idx = s.chunkStart; idx <= s.chunkEnd; idx++) {
					assert.equal(seen.has(idx), false, `Chunk ${idx} duplicated`);
					seen.add(idx);
				}
			}
		}
		assert.deepEqual([...seen].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
		assert.equal(CURRENT_CORPUS_COMPILER_VERSION, 2);
		assert.equal(
			clampAtSentenceBoundary("Sentence one ends cleanly. Sentence two derives momentum. Sentence three overflows.", 60),
			"Sentence one ends cleanly. Sentence two derives momentum.",
		);
		assert.equal(extractAuthorLabelFromTitle("Morin Problem 4.17 — Up and down an incline"), "Morin Problem 4.17");
		assert.equal(extractAuthorLabelFromTitle("Problem 2.1: Free-body diagram"), "Problem 2.1");
	});
});

describe("P-WS6b 1B.2 — Inner-Loop Contracts (R-01/R-06, R-02, R-03/E-04 Ruling O-1, R-04)", () => {
	it("R-01/R-06: Skip Challenge mounts coding_problem, stops on mixed batch, and emits SKIP_CONCLUDE_ACK_TEXT", async () => {
		const chatId = "c_skip_r01";
		const queriedAgents: string[] = [];
		const gate = createPracticeGate({ chatId, chatStore: { getChat: () => null } });
		const skipToolMap = practiceTools(
			{ chatId, chatStore: { getChat: () => null }, skipChallengeMode: true, unitObjectives: () => [{ id: "obj_1", text: "Binary search" }] },
			gate,
		);
		await skipToolMap.problem!.execute("tc_p1", { mode: "recall", objectiveIds: ["obj_1"], statement: "Find index.", modelSolution: "lo/hi" }, new AbortController().signal);
		const concRes = await skipToolMap.conclude!.execute("tc_c1", { outcome: "solved", rung: null, missClass: null, retest: false, objectiveIds: ["obj_1"], verdict: "Clean." }, new AbortController().signal);
		const concText = (concRes.content[0] as { text: string }).text;
		assert.ok(concText.startsWith(SKIP_CONCLUDE_ACK_TEXT));
		assert.ok(concText.includes("[concludeToolCallId: tc_c1]"));

		const skipAgent = createPracticeAgent(
			{ chatId, chatStore: { getChat: () => null }, skipChallengeMode: true },
			{
				engine: FAUX_ENGINE,
				chatId,
				pluginContributions: (ctx) => {
					queriedAgents.push(ctx.agent);
					return {
						instructions: [],
						tools: [],
						problemTypes: [{
							pluginId: "coding-questions",
							definition: CODING_PROBLEM_DEF as never,
							requireActive: () => {},
							signal: new AbortController().signal,
						}],
					};
				},
			},
		);
		assert.deepEqual(queriedAgents, ["practice"]);
		const codingTool = skipAgent.state.tools.find((t) => t.name === "coding_problem");
		assert.ok(codingTool, "Skip Challenge must mount coding_problem");
		const poseRes = await codingTool.execute(
			"tc_code_pose",
			{ mode: "composition", statement: "Implement binary search.", modelSolution: "def bs(): pass", payload: { language: "python", tests: { program: "python3", args: ["-"], code: "pass" } } } as never,
			new AbortController().signal,
		);
		const finishTurn = (skipAgent as unknown as { finishTurn?: (t: unknown) => { action: string } | undefined }).finishTurn;
		if (finishTurn) {
			assert.deepEqual(finishTurn({
				message: { content: [{ type: "toolCall", id: "tc_code_pose", name: "coding_problem" }, { type: "toolCall", id: "tc_other", name: "read_material" }] },
				toolResults: [{ toolCallId: "tc_code_pose", isError: false, details: poseRes.details }, { toolCallId: "tc_other", isError: false, details: null }],
			}), { action: "end" });
		}
	});

	it("R-02, R-03, E-04 & Ruling O-1: clicked problemId smart-resume and strict spacedRevisits false vs true opt-in", async () => {
		useIsolatedDataDir("lh-pws6b-r02-r03-");
		const currId = createDraftCurriculum({ title: "Mechanics", goal: "Master dynamics" }).curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master dynamics",
			units: [
				{
					slug: "friction", title: "Friction", objectives: ["Distinguish static and kinetic friction"],
					problems: [
						{ label: "P1", title: "Flat Table", statement: "Rest on flat table.", usageHint: "practice", difficulty: "warm", objectiveIndices: [1] },
						{ label: "P2", title: "Rough Incline", statement: "Slide on rough incline.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] },
					],
				},
				{ slug: "trig", title: "Trig", objectives: ["Decompose vectors"] },
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const u1 = activated.units.find((u) => u.slug === "friction")!;
		const u2 = activated.units.find((u) => u.slug === "trig")!;
		const [p1, p2] = activated.problemsByUnit![u1.id]!;

		// R-02 smart-resume + [Requested Problem]
		const s1 = startUnitSession({ curriculumId: currId, unitId: u1.id, role: "practice", problemId: p1!.id });
		const s1Same = startUnitSession({ curriculumId: currId, unitId: u1.id, role: "practice", problemId: p1!.id });
		const s2Diff = startUnitSession({ curriculumId: currId, unitId: u1.id, role: "practice", problemId: p2!.id });
		assert.equal(s1Same.resumed, true);
		assert.equal(s1Same.chat.id, s1.chat.id);
		assert.equal(s2Diff.resumed, false);
		assert.notEqual(s2Diff.chat.id, s1.chat.id);
		assert.match(s2Diff.chat.messages[0]!.content as string, /\[Requested Problem — Launch Focus\]/);
		assert.match(s2Diff.chat.messages[0]!.content as string, new RegExp(`curriculumProblemId: ${p2!.id}`));

		// R-03 + E-04 + curriculum_inspect spacedRevisits: false vs true (Ruling O-1)
		recordCurriculumProblemAttempt(p1!.id, { outcome: "solved", rung: "R0", solvedClean: true });
		updateUnitManualProgress(currId, u1.id, { status: "solid", revisitDueAt: new Date(Date.now() - 5 * 86_400_000).toISOString(), revisitStage: 2, revisitFlaggedReason: null });
		bypassCurriculumUnit(currId, u2.id);

		const snapTimed = curriculumStore.getCurriculumSnapshot(currId)!;
		const u1Timed = snapTimed.units.find((u) => u.id === u1.id)!;
		const baseInspectCtx = createCurriculumInspectContext(currId);
		const inspectOff = createCurriculumInspectTool({ ...baseInspectCtx, spacedRevisitsEnabled: () => false });
		const inspectOn = createCurriculumInspectTool({ ...baseInspectCtx, spacedRevisitsEnabled: () => true });

		assert.doesNotMatch(buildUnitContextText(snapTimed, u1Timed, "practice", { spacedRevisitsEnabled: false }), /\[Revisit Context\]/);
		assert.doesNotMatch(buildArchitectContextText(snapTimed, { spacedRevisitsEnabled: false }), /\[revisit due\]/);
		assert.doesNotMatch(((await inspectOff.execute("t1", { scope: "unit", unitRef: "friction" }, new AbortController().signal)).content[0] as { text: string }).text, /stage 2/);

		const ctxOn = buildUnitContextText(snapTimed, u1Timed, "practice", { spacedRevisitsEnabled: true });
		assert.match(ctxOn, /\[Revisit Context\]/);
		assert.match(ctxOn, new RegExp(`\\[${p1!.id}\\]`));
		assert.match(buildArchitectContextText(snapTimed, { spacedRevisitsEnabled: true }), /\[revisit due\]/);
		assert.match(((await inspectOn.execute("t2", { scope: "unit", unitRef: "friction" }, new AbortController().signal)).content[0] as { text: string }).text, /stage 2/);

		// Structural gap flag ALWAYS surfaces even when spacedRevisits === false (without leaking timed stage)
		updateUnitManualProgress(currId, u1.id, { revisitFlaggedReason: "Missing normal force on incline" });
		const snapFlag = curriculumStore.getCurriculumSnapshot(currId)!;
		const u1Flag = snapFlag.units.find((u) => u.id === u1.id)!;
		const ctxFlagOff = buildUnitContextText(snapFlag, u1Flag, "practice", { spacedRevisitsEnabled: false });
		assert.match(ctxFlagOff, /\[Revisit Context\]/);
		assert.match(ctxFlagOff, /Missing normal force on incline/);
		assert.doesNotMatch(ctxFlagOff, /stage 2/);
	});

	it("R-04: plan_init rewrite emits droppedVerifiedSlugs warning when dropping a verified slug and stays clean when preserved", async () => {
		useIsolatedDataDir("lh-pws6b-r04-");
		const chat = chatStore.createChat("Incline", "teach");
		const tree: PlanTree = { version: 1, nodes: [{ id: "a-vectors", title: "Vectors" }, { id: "b-fbd", title: "FBDs" }], edges: [{ from: "a-vectors", to: "b-fbd" }] };
		chatStore.saveTree(chat.id, tree);
		chatStore.saveMessages(chat.id, [
			newUserMessage("Start"),
			{ id: "a1", role: "assistant", content: [{ type: "toolCall", id: "q1", name: "quiz", arguments: { type: "check", nodeId: "a-vectors", question: "Q?" } }], stopReason: "toolUse", timestamp: 1, ...STAMPS } as AssistantMessage & { id: string },
			{ id: "tr1", role: "toolResult", toolCallId: "q1", toolName: "quiz", content: [{ type: "text", text: "ok" }], details: { correct: true, dismissed: false, dontKnow: false }, isError: false, timestamp: 2 } as ToolResultMessage & { id: string },
		]);
		const dropped = await planTools({ chatId: chat.id, chatStore }, createLessonPlanLedger()).plan_init!.execute(
			"p1", { mermaid: "graph TD\n  renamed[Vectors] --> b-fbd[FBDs]" }, new AbortController().signal,
		);
		const parsedDrop = JSON.parse((dropped.content[0] as { text: string }).text.split("\n")[0]!) as { ok: boolean; droppedVerifiedSlugs?: string[] };
		assert.equal(parsedDrop.ok, true);
		assert.deepEqual(parsedDrop.droppedVerifiedSlugs, ["a-vectors"]);

		chatStore.saveTree(chat.id, tree);
		const kept = await planTools({ chatId: chat.id, chatStore }, createLessonPlanLedger()).plan_init!.execute(
			"p2", { mermaid: "graph TD\n  a-vectors[Vectors] --> trig[Trig] --> b-fbd[FBDs]" }, new AbortController().signal,
		);
		const parsedKeep = JSON.parse((kept.content[0] as { text: string }).text.split("\n")[0]!) as { ok: boolean; droppedVerifiedSlugs?: string[] };
		assert.equal(parsedKeep.ok, true);
		assert.equal(parsedKeep.droppedVerifiedSlugs, undefined);
	});
});

describe("P-WS6b 1B.3 — Modality Contracts (16-Case TikZ, Side-Chat, Coding Runner, DemoFrame N-07)", () => {
	it("passes all 16 golden cases of normalizeTikzSource()", () => {
		const corpus: Array<[string, string, RegExp[], RegExp[]?]> = [
			["1. standard tikz", "\\begin{tikzpicture}\\draw[->] (0,0)--(1,0);\\end{tikzpicture}", [/\\usepackage\{tikz\}/, /\\begin\{document\}/]],
			["2. bare \\draw", "\\draw[->] (0,0)--(2,0) node[right] {$F$};", [/\\begin\{tikzpicture\}/, /\\end\{tikzpicture\}/]],
			["3. bare \\fill+\\coordinate", "\\coordinate (O) at (0,0);\\fill (O) circle (2pt);", [/\\begin\{tikzpicture\}/]],
			["4. bare axis", "\\begin{axis}\\addplot {x^2};\\end{axis}", [/\\usepackage\{pgfplots\}/, /compat=1\.16/, /\\begin\{tikzpicture\}/]],
			["5. bare semilogxaxis", "\\begin{semilogxaxis}\\addplot {ln(x)};\\end{semilogxaxis}", [/\\usepackage\{pgfplots\}/, /\\begin\{tikzpicture\}/]],
			["6. bare loglogaxis", "\\begin{loglogaxis}\\addplot {x^3};\\end{loglogaxis}", [/\\usepackage\{pgfplots\}/, /\\begin\{tikzpicture\}/]],
			["7. circuitikz", "\\begin{circuitikz}\\draw (0,0) to[R=$R$] (2,0);\\end{circuitikz}", [/\\usepackage\{circuitikz\}/]],
			["8. tikzcd", "\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}", [/\\usepackage\{tikz-cd\}/]],
			["9. coil spring", "\\begin{tikzpicture}\\draw[decorate,decoration={coil}] (0,0)--(2,0);\\end{tikzpicture}", [/decorations\.pathmorphing/]],
			["10. bare zigzag", "\\draw[decorate,decoration={zigzag}] (0,0)--(2,0);", [/decorations\.pathmorphing/, /\\begin\{tikzpicture\}/]],
			["11. matrix of math nodes", "\\begin{tikzpicture}\\matrix[matrix of math nodes]{1&0\\\\0&1\\\\};\\end{tikzpicture}", [/\\usetikzlibrary\{[^}]*\bmatrix\b/]],
			["12. Unicode θ ° μ ≤", "\\begin{tikzpicture}\\node {30° $μ ≤ θ$};\\end{tikzpicture}", [/\\mu/, /\\le/, /\\theta/], [/[°μ≤θ]/]],
			["13. strip \\documentclass & clamp compat=1.18", "\\documentclass{standalone}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\\begin{tikzpicture}\\begin{axis}\\addplot{x};\\end{axis}\\end{tikzpicture}\\end{document}", [/compat=1\.16/], [/\\documentclass/, /compat=1\.18/]],
			["14. unwrap $$", "$$\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\n$$", [/\\begin\{tikzpicture\}/], [/\$\$/]],
			["15. strip outer fence", "```tikz wide\n\\begin{tikzpicture}\\draw (0,0)--(1,0);\\end{tikzpicture}\n```", [/\\begin\{tikzpicture\}/], [/```/]],
			["16. multi-lib inference", "\\begin{tikzpicture}\\coordinate (A) at (0,0);\\coordinate (B) at (2,0);\\coordinate (C) at (1,1);\\draw[-{Stealth}] (A)--($(B)!0.5!(C)$) node[right=2pt of B]{m};\\pic[\"\\theta\",draw,angle=B--A--C]{angle};\\end{tikzpicture}", [/\bcalc\b/, /\barrows\.meta\b/, /\bpositioning\b/, /\bangles\b/, /\bquotes\b/]],
		];
		assert.equal(corpus.length, 16);
		for (const [label, src, expects, forbids] of corpus) {
			const out = normalizeTikzSource(src);
			assert.match(out, /\\begin\{document\}/, label);
			assert.match(out, /\\end\{document\}$/, label);
			for (const re of expects) assert.match(out, re, label);
			for (const re of forbids ?? []) assert.doesNotMatch(out, re, label);
		}
	});

	it("verifies Side-Chat opaque-editor notices, 12-query Discuss/Coding/Plan stopwords, and richCodeBlocksEnabled: false TikZ omission", () => {
		useIsolatedDataDir("lh-pws6b-side-");
		const qSnap: PluginQuestionSnapshot = {
			protocolVersion: 2, requiresGrading: true, pluginId: "coding-questions", typeId: "code", label: "Coding question", variant: "teach",
			questionId: "q1", contractVersion: 1, occurrence: { messageId: "p1", contentIndex: 0, toolCallId: "c1", toolName: "coding_question" },
			input: { type: "check", nodeId: "n1", question: "Write binary search", payload: { modelSolution: "SECRET_KEY" } },
			questionSchema: Type.Object({ modelSolution: Type.String() }), answerSchema: Type.String(), showThinking: true, requiresAnswerRefinement: false,
		};
		const doc = sideChatLessonDocument([{ ...fauxAssistantMessage([fauxToolCall("coding_question", { question: "Write binary search" }, { id: "c1" })], { stopReason: "toolUse" }), id: "p1", lhQuestions: { "0": qSnap } } as LhMessage]);
		assert.match(doc, /Opaque interactive editor/);
		assert.doesNotMatch(doc, /SECRET_KEY/);

		const pSnap: PluginProblemSnapshot = {
			protocolVersion: 1, problemId: "pr1", pluginId: "coding-questions", typeId: "code", label: "Coding problem", contractVersion: 1,
			input: { statement: "Sort array.", mode: "composition", modelSolution: "SECRET_PROB", payload: { language: "python" } },
			problemSchema: Type.Object({ language: Type.String() }), submissionSchema: Type.String(), requiresSubmissionRefinement: false, requiresProcessing: true,
		};
		const probDoc = sideChatLessonDocument([
			{ ...fauxAssistantMessage([fauxToolCall("coding_problem", { statement: pSnap.input.statement, mode: pSnap.input.mode, modelSolution: pSnap.input.modelSolution }, { id: "pc1" })], { stopReason: "toolUse" }), id: "pp1" } as LhMessage,
			{ id: "pa1", role: "toolResult", toolCallId: "pc1", toolName: "coding_problem", content: [{ type: "text", text: "SECRET_ACK" }], details: { pluginProblem: pSnap }, isError: false, timestamp: 0 } as unknown as LhMessage,
		]);
		assert.match(probDoc, /Opaque coding editor/);
		assert.doesNotMatch(probDoc, /SECRET_/);

		assert.doesNotMatch(composeSideChatInstructions({}, undefined, { sideParentKind: "teach", richCodeBlocksEnabled: false }), /Inline Technical Diagrams \(`tikz`\)/);
		assert.match(composeSideChatInstructions({}, undefined, { sideParentKind: "teach", richCodeBlocksEnabled: true }), /Inline Technical Diagrams \(`tikz`\)/);

		const curr = curriculumStore.createCurriculum({ title: "Algorithms", goal: "Master graphs", architectChatId: chatStore.createChat("Arch", "curriculum-architect").id });
		const src = curriculumStore.createCorpusSource({
			title: "Algo Notes", format: "markdown", storageKind: "blob", fileSizeBytes: 1024,
			extractedMarkdown: "<!-- page: 1 -->\n# Dijkstra Relaxation\nPriority queues relax shortest-path edges in weighted directed graphs.\n\n<!-- page: 2 -->\n# Syllabus Milestones\nRoadmap steps, draft prerequisites, editor code buffer, test cases, stdout stderr.",
		});
		indexCorpusSourceChunks(src.id, src.title, src.extractedMarkdown);
		curriculumStore.attachSource(curr.id, src.id, "full");
		const snap = curriculumStore.replaceDraftStructure(curr.id, {
			milestones: [],
			units: [{ slug: "dijkstra", title: "Dijkstra", summary: "", milestoneId: null, orderIndex: 0, prereqIds: [], objectives: [{ id: "o1", text: "Trace Dijkstra", status: "unassessed" }], skyNodeIds: [], sourceAnchors: [{ sourceId: src.id, pageStart: 1, pageEnd: 1 }] }],
		});
		const chat = chatStore.createChat("Discuss", "curriculum-architect");
		curriculumStore.linkUnitSession({ curriculumId: curr.id, unitId: snap!.units[0]!.id, chatId: chat.id, role: "lesson" });

		const meta12 = [
			"Should we patch the curriculum draft roadmap order?",
			"Why is this chapter after the prerequisite milestone step?",
			"Can you revisit the syllabus objectives in this track?",
			"Move this bridge chapter in the curriculum folio?",
			"Discuss the draft steps and prereqs order?",
			"Can you check my syntax error in the editor buffer?",
			"Why is my code failing test case 2 in the runner?",
			"Look at the compiler stderr output from my submitted snippet!",
			"Does the driver pass exit code on passing tests?",
			"Debug my coding program runtime errors and stdout?",
			"Which input cases passed in the coding editor?",
			"Show me the current lesson plan steps and syllabus order.",
		];
		assert.equal(meta12.length, 12);
		for (const q of meta12) assert.equal(buildSidePerTurnReference({ chatId: chat.id, questionText: q }), undefined, `Noise on: ${q}`);
		const domainHit = buildSidePerTurnReference({ chatId: chat.id, questionText: "How does Dijkstra priority queue edge relaxation work?" });
		assert.ok(domainHit && /#p1/.test(domainHit));
	});

	it("verifies cross-platform coding runner, DemoFrame N-07 Chalk light-token + inverted useMemo, and formatRunResult measuredHeight", async (t) => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-pws6b-code-"));
		t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
		assert.equal(submissionFilenameForLanguage("java", "public class Solution {}"), "Solution.java");
		assert.equal(submissionFilenameForLanguage("typescript", "export const n: number = 1;"), "solution.ts");
		const env = buildSafeRunnerEnv({ baseEnv: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-x", LH_DATA_DIR: "/secret" }, platform: "win32" });
		assert.equal(env.OPENAI_API_KEY, undefined);
		assert.equal(env.LH_DATA_DIR, undefined);

		const run = await runTests({
			dataDirectory: dataDir, questionId: "pws6b-js", language: "javascript", answer: "module.exports = (x) => x + 1;",
			tests: { program: process.execPath, args: ["-"], code: "const f=require('./solution.js');if(f(41)===42){console.log('PASS: 41');process.exit(0);}process.exit(1);" },
		});
		assert.equal(run.status, "passed");
		assert.match(formatRunResult({ ok: true, consoleErrors: [], pageErrors: [], failedRequests: [], measuredHeight: 380 }), /Measured height: 380px\./);

		const { window } = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
		const saved = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, Node: globalThis.Node, ResizeObserver: globalThis.ResizeObserver };
		Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
		const root = createRoot(window.document.getElementById("root")!);
		try {
			act(() => {
				const child = React.createElement(DemoOutputCard, { output: { title: "Spring", html: "<!doctype html><html><head></head><body>Hi</body></html>", tested: true }, messageId: "m_demo" });
				root.render(React.createElement(AppearanceProvider, { initialAppearance: { theme: "default" }, initialTheme: resolveTheme("default"), children: child }));
			});
			const iframe = window.document.querySelector('iframe[data-testid="demo-iframe"]') as (HTMLIFrameElement & { srcdoc?: string }) | null;
			assert.ok(iframe);
			const readDoc = () => iframe.srcdoc || iframe.getAttribute("srcdoc") || iframe.getAttribute("srcDoc") || "";
			assert.match(readDoc(), /color-scheme:light/);
			assert.match(readDoc(), /--board:#f7f4ec/i);
			const toggle = window.document.querySelector('[data-testid="toggle-invert-demo-brightness"]') as HTMLButtonElement | null;
			assert.ok(toggle);
			act(() => toggle.click());
			assert.match(readDoc(), /color-scheme:dark/);
			assert.match(readDoc(), /--board:#1d211f/i);
		} finally {
			act(() => root.unmount());
			Object.assign(globalThis, saved);
		}
	});
});

describe("P-WS6b 1B.4 — 20-Case Defensive-Healing Matrix, v12 Replay, Wire Parity, Compaction, Auto-Titler & Repo LOC", () => {
	it("passes all 20 defensive-healing & Poka-Yoke boundary cases (incl. empty-string C-8 guard)", async () => {
		const arrSchema = {
			properties: {
				objectiveIds: { type: "array", items: { type: "string" } },
				correctAnswer: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
			},
		};
		assert.deepEqual(healEncodedArguments({ objectiveIds: "obj_1" }, arrSchema), { objectiveIds: ["obj_1"] });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "" }, arrSchema), { objectiveIds: "" });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "   " }, arrSchema), { objectiveIds: "   " });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "[unclosed" }, arrSchema), { objectiveIds: "[unclosed" });
		assert.deepEqual(healEncodedArguments({ objectiveIds: "{bad}" }, arrSchema), { objectiveIds: "{bad}" });
		assert.deepEqual(healEncodedArguments({ objectiveIds: '["a","b"]' }, arrSchema), { objectiveIds: ["a", "b"] });
		assert.deepEqual(healEncodedArguments({ correctAnswer: "a" }, arrSchema), { correctAnswer: "a" });

		assert.equal(stripSkyCitationWrapper("[sky:n_1]"), "n_1");
		assert.equal(stripSkyCitationWrapper("sky:n_1"), "n_1");
		assert.equal(stripSourceCitationWrapper("[source:csrc_1#p4]"), "csrc_1");
		assert.equal(stripSourceCitationWrapper("source:csrc_1#c2"), "csrc_1");
		assert.deepEqual(stripChatCitationWrapper("[chat:c1#m2]"), { chatId: "c1", messageId: "m2" });
		assert.deepEqual(stripChatCitationWrapper("chat:c1"), { chatId: "c1" });

		const gate = createPracticeGate({ chatId: "c1", chatStore: { getChat: () => null } });
		const pTool = problemTool(gate, () => [{ id: "n_1", name: "N1" }], () => [{ id: "obj_1", text: "O1" }], (pid) => (pid === "uprob_1" ? { id: "uprob_1", objectiveIds: ["obj_1"] } : null));
		const preProb = pTool.prepareArguments!({ mode: "recall", curriculumProblemId: "uprob_1", statement: "S", modelSolution: "M", target: "[sky:n_1]" }) as Record<string, unknown>;
		assert.deepEqual(preProb.objectiveIds, ["obj_1"]);
		assert.deepEqual(preProb.target, ["n_1"]);
		assert.equal(Value.Check(pTool.parameters, preProb), true);

		const fgSky = skyTools({
			chatStore: { getChat: () => null, listChats: () => [] } as never,
			graphStore: { readNodes: () => [{ id: "n_1", name: "Inertia", statement: "Constant v.", aliases: [], createdAt: "2026-01-01T00:00:00Z", provenance: [] }], readChains: () => [], readSources: () => [], resolveCanonicalNodeId: (id: string) => id } as never,
		});
		assert.match((await fgSky.sky_inspect!.execute("s1", { nodeIds: ["[sky:n_1]"] })).details as string, /Inertia/);

		let rmId = "";
		const rm = createReadMaterialTool({ listMaterials: () => [], getMaterial: (id) => { rmId = id; return null; } });
		await rm.execute("r1", rm.prepareArguments!({ action: "overview", sourceId: "[source:csrc_9#p4]" }) as never);
		assert.equal(rmId, "csrc_9");

		let seReq: unknown = null;
		const se = createSessionEvidenceTool({ search: () => [], readExcerpt: (r) => { seReq = { chatId: r.chatId, aroundMessageId: r.aroundMessageId }; return null; } });
		await se.execute("e1", se.prepareArguments!({ action: "read", chatId: "[chat:chat_1#msg_5]" }) as never);
		assert.deepEqual(seReq, { chatId: "chat_1", aroundMessageId: "msg_5" });

		const ci = createCurriculumInspectTool({ curriculumId: "curr_1", getSnapshot: () => null });
		assert.deepEqual(ci.prepareArguments!({ scope: "unit", unitSlug: "fbd" }), { scope: "unit", unitRef: "fbd" });

		assert.ok(validatePatchOpInputs([{ op: "update_unit", slug: "u1", problems: [{ title: "P", statement: "S" }] }]).some((e) => e.includes("upsert_unit_problems")));
		const e20 = validatePatchOpInputs([
			{ op: "update_unit", slug: "u1", prereqSlugs: ["u0"] },
			{ op: "update_unit", slug: "u1", objectives: ["Aaa"], objectiveEdits: [{ action: "add", text: "Bbb" }] },
		]);
		assert.ok(e20.some((e) => e.includes("set_prereqs")));
		assert.ok(e20.some((e) => e.includes("never both")));

		// Batched admitPracticeProblem validation reports off-unit curriculumProblemId + objectiveIds in 1 turn
		const batchGate = createPracticeGate({ chatId: "c_batch", chatStore: { getChat: () => null } });
		const batchErr = admitPracticeProblem(
			batchGate,
			{ curriculumProblemId: "other_unit_prob", objectiveIds: ["other_unit_obj"], target: ["ghost_star"] },
			() => [{ id: "n_1", name: "N1" }],
			"problem",
			() => [{ id: "obj_1", text: "O1" }],
			() => null,
		);
		assert.equal(batchErr?.isError, true);
		const batchProblems = (batchErr?.details as { problems: string[] }).problems;
		assert.equal(batchProblems.length, 3, "Must report target, curriculumProblemId, and objectiveIds together");
		assert.equal(batchGate.problemActive, false);

		// Graceful optional sourceAnchor.kind synonym & unknown-badge healing before TypeBox validation
		const healedDraft = healCurriculumSourceAnchorKinds(
			{
				title: "Mechanics",
				goal: "Master forces",
				units: [
					{
						slug: "forces",
						title: "Forces",
						objectives: ["Draw honest FBDs"],
						sourceAnchors: [{ sourceId: "csrc_1", kind: "walkthrough" }],
						problems: [
							{
								title: "P1",
								statement: "Solve.",
								sourceAnchor: { sourceId: "csrc_1", kind: "workspace" },
							},
						],
					},
				],
			},
			"units",
		) as { units: Array<{ sourceAnchors: Array<{ kind?: string }>; problems: Array<{ sourceAnchor: { kind?: string } }> }> };
		assert.equal(healedDraft.units[0]!.sourceAnchors[0]!.kind, "worked-example");
		assert.equal(healedDraft.units[0]!.problems[0]!.sourceAnchor.kind, undefined);
		assert.equal(Value.Check(proposeDraftInputSchema, healedDraft), true);
	});

	it("verifies 100% v12 golden transcript replay and Claude -> non-Claude inlineSendToUser projection", () => {
		const dir = useIsolatedDataDir("lh-pws6b-v12-");
		const quizArgs = { type: "check", nodeId: "n1", question: "2+2?", options: [{ label: "4", value: "4" }, { label: "5", value: "5" }], explanation: "4", correctAnswer: "4" };
		const goldenMessages: LhMessage[] = [
			newUserMessage("Review everything"),
			{
				id: "m_a1", role: "assistant", stopReason: "toolUse", timestamp: 2, ...STAMPS,
				content: [
					{ type: "toolCall", id: "tc_ls", name: "list_sessions", arguments: {} },
					{ type: "toolCall", id: "tc_lp", name: "list_propositions", arguments: { session: "c0" } },
					{ type: "toolCall", id: "tc_stu", name: SEND_TO_USER_TOOL, arguments: { message: "Key derivation: a = g sin theta." } },
					{ type: "toolCall", id: "tc_stu_bad", name: SEND_TO_USER_TOOL, arguments: { message: "" } },
					{ type: "toolCall", id: "tc_cp", name: "curriculum_patch", arguments: { expectedRevision: 1, summary: "Add bridge", operations: [{ op: "remove_unit", slug: "old" }] } },
					{ type: "toolCall", id: "tc_qz", name: "quiz", arguments: quizArgs },
				],
			} as AssistantMessage & { id: string },
			{ id: "tr_ls", role: "toolResult", toolCallId: "tc_ls", toolName: "list_sessions", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 3 } as ToolResultMessage & { id: string },
			{ id: "tr_lp", role: "toolResult", toolCallId: "tc_lp", toolName: "list_propositions", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 4 } as ToolResultMessage & { id: string },
			{ id: "tr_stu", role: "toolResult", toolCallId: "tc_stu", toolName: SEND_TO_USER_TOOL, content: [{ type: "text", text: "delivered" }], isError: false, timestamp: 5 } as ToolResultMessage & { id: string },
			{ id: "tr_stu_bad", role: "toolResult", toolCallId: "tc_stu_bad", toolName: SEND_TO_USER_TOOL, content: [{ type: "text", text: "err" }], isError: true, timestamp: 6 } as ToolResultMessage & { id: string },
			{ id: "tr_cp", role: "toolResult", toolCallId: "tc_cp", toolName: "curriculum_patch", content: [{ type: "text", text: "staged" }], isError: false, timestamp: 7 } as ToolResultMessage & { id: string },
		];
		const rec: ChatRecord = { id: "chat_v12_golden", title: "v12 Golden", kind: "teach", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", messages: goldenMessages, version: 2 };
		const decoded = withDb((db, dataDir) => {
			insertFullChatRecordTx(db, dataDir, rec);
			const rows = db.prepare(`SELECT id, role, custom_type, created_ms, has_heavy_details, body_json FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`).all(rec.id) as never[];
			return decodeMessageRows(db, dataDir, rec.id, rows, { rehydrateBlobs: true, rehydrateHeavyDetails: true });
		}, dir);
		assert.equal(decoded.length, goldenMessages.length);
		assert.ok(projectView(decoded).length >= 2);
		assert.ok(parseQuestionInput("quiz", quizArgs));

		const beforeJson = JSON.stringify(decoded);
		const nonClaude = toLlmMessages(decoded, { inlineSendToUser: true });
		assert.equal(nonClaude.some((m) => m.role === "toolResult" && m.toolName === SEND_TO_USER_TOOL), false);
		const aWire = nonClaude.find((m) => m.role === "assistant") as AssistantMessage;
		assert.equal(aWire.content.some((b) => b.type === "toolCall" && b.name === SEND_TO_USER_TOOL), false);
		assert.ok(aWire.content.some((b) => b.type === "text" && b.text.includes("Key derivation: a = g sin theta.")));
		assert.equal(JSON.stringify(decoded), beforeJson);
		assert.ok(toLlmMessages(decoded, { inlineSendToUser: false }).some((m) => m.role === "toolResult" && m.toolName === SEND_TO_USER_TOOL));
	});

	it("verifies v12+ compaction invariants, W_cache === 0, prefix estimator ±10%, Auto-Titler guards, SCHEMA_VERSION === 13, and 0 non-test files >= 1,000 LOC", () => {
		useIsolatedDataDir("lh-pws6b-eng-");
		assert.equal(compactionKindFor({ kind: "practice", messages: [] }, { role: "skip_challenge" }), "skip-challenge");
		assert.match(buildCompactionPrompt({ spanText: "span", planTreeText: null, kind: "skip-challenge" }), /concludeToolCallId/);
		const compMsgs: LhMessage[] = [{
			id: "m1", role: "assistant", stopReason: "toolUse", timestamp: 1, ...STAMPS,
			content: [
				{ type: "toolCall", id: "c1", name: "conclude", arguments: { outcome: "solved", rung: null, missClass: null, retest: false, verdict: "Ok" } },
				{ type: "toolCall", id: "q1", name: "quiz", arguments: { type: "check", nodeId: "n1", curriculumProblemId: "uprob_used_1" } },
			],
		} as AssistantMessage & { id: string }];
		const inv = extractSessionInvariants(compMsgs, { version: 1, nodes: [{ id: "root_est", title: "Root", established: true }, { id: "n1", title: "Node 1" }], edges: [{ from: "root_est", to: "n1" }] });
		assert.ok(inv && inv.includes("[callId=c1]") && inv.includes("uprob_used_1") && inv.includes("root_est"));

		assert.equal(resolveBackgroundRoleCacheRetention("titler"), "none");
		assert.equal(resolveBackgroundRoleCacheRetention("extractor"), "none");
		assert.equal(resolveBackgroundRoleCacheRetention("corpusCompiler"), "none");
		const breakdown = computeSessionCacheBreakdown([
			{ id: "t1", messageId: "auto-title", at: "2026-10-01T00:00:00Z", model: "deepseek:deepseek-flash", steps: [{ inputTokens: 120, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			{ id: "t2", messageId: "compaction-1", at: "2026-10-01T00:01:00Z", model: "deepseek:deepseek-flash", steps: [{ inputTokens: 900, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
		]);
		assert.equal(breakdown.oneShotCacheWriteTokens, 0);

		const eff = effectiveSettings();
		const cs = { getChat: () => null, listChats: () => [], saveImageSnapshot: () => {}, saveTree: () => {} } as never;
		const gs = { readNodes: () => [], readChains: () => [], resolveCanonicalNodeId: (x: string) => x } as never;
		const js = { findJobByToolCallId: () => undefined, createJob: (() => ({ id: "j" })) as never } as never;
		const cm = { listMaterials: () => [], getMaterial: () => null };
		const se = { defaultCurriculumId: "c1", search: () => [], readExcerpt: () => null };
		const soloSe = { search: () => [], readExcerpt: () => null };
		const dummySnap = { curriculum: { id: "c1", title: "M", goal: "G", status: "active", currentRevision: 1, architectChatId: "a1", milestones: [], pendingPatch: null, createdAt: "", updatedAt: "" }, units: [{ id: "u1", curriculumId: "c1", slug: "s", title: "S", summary: "", milestoneId: null, orderIndex: 0, prereqIds: [], status: "not_started", objectives: [{ id: "o1", text: "Do X", status: "unassessed" }], skyNodeIds: [], revisitDueAt: null, revisitStage: 0, revisitFlaggedReason: null, learnerNotes: "", createdAt: "", updatedAt: "" }], sessions: [], sources: [], problemsByUnit: {}, upNextUnitIds: [] } as never;
		const ic = { curriculumId: "c1", getSnapshot: () => dummySnap };

		const ctxLS = buildPromptCompositionContext({ record: { kind: "teach" }, effective: eff, disableLocalFs: false });
		const ctxPC = buildPromptCompositionContext({ record: { kind: "practice", curriculumUnitId: "u1" }, unitLink: { curriculumId: "c1", unitId: "u1", role: "practice" }, effective: eff, disableLocalFs: false });
		const ctxSK = buildPromptCompositionContext({ record: { kind: "practice", curriculumUnitId: "u1" }, unitLink: { curriculumId: "c1", unitId: "u1", role: "skip_challenge" }, effective: eff, disableLocalFs: false });
		const ctxAR = buildPromptCompositionContext({ record: { kind: "curriculum-architect" }, effective: eff, disableLocalFs: false });
		const pairs = [
			["lesson-solo", createLessonAgent({ chatId: "1", chatStore: cs, deliver: () => {}, jobStore: js, spawn: () => {}, graphStore: gs, curriculumMaterials: cm, sessionEvidence: soloSe }, { engine: FAUX_ENGINE, promptContext: ctxLS }), estimatePreConstructPrefixTokens({ kind: "teach", effective: eff, promptContext: ctxLS })],
			["practice-curr", createPracticeAgent({ chatId: "2", chatStore: cs, graph: { chatStore: cs, graphStore: gs }, jobs: { chatId: "2", jobStore: js, spawn: () => {} }, curriculumInspect: ic, curriculumMaterials: cm, sessionEvidence: se, unitObjectives: () => [{ id: "o1", text: "O" }] }, { engine: FAUX_ENGINE, promptContext: ctxPC }), estimatePreConstructPrefixTokens({ kind: "practice", unitRole: "practice", effective: eff, promptContext: ctxPC })],
			["skip-challenge", createPracticeAgent({ chatId: "3", chatStore: cs, graph: { chatStore: cs, graphStore: gs }, jobs: { chatId: "3", jobStore: js, spawn: () => {} }, curriculumInspect: ic, curriculumMaterials: cm, sessionEvidence: se, unitObjectives: () => [{ id: "o1", text: "O" }], skipChallengeMode: true, extraTools: (g) => ({ skip_challenge_passed: createSkipChallengePassedTool({ chatId: "3", curriculumId: "c1", unitId: "u1", getMessages: () => [], getUnit: () => null, markSkippedVerified: () => {} }, g) }) }, { engine: FAUX_ENGINE, promptContext: ctxSK }), estimatePreConstructPrefixTokens({ kind: "practice", unitRole: "skip_challenge", effective: eff, promptContext: ctxSK })],
			["architect", createCurriculumArchitectAgent({ curriculumId: "c1", getSnapshot: () => dummySnap, proposeDraft: () => ({ ok: true, snapshot: dummySnap }), stagePatch: () => ({ ok: false, errors: [] }), graph: { chatStore: cs, graphStore: gs }, jobs: { chatId: "4", jobStore: js, spawn: () => {} }, curriculumMaterials: cm, sessionEvidence: se }, { engine: FAUX_ENGINE, promptContext: ctxAR }), estimatePreConstructPrefixTokens({ kind: "curriculum-architect", effective: eff, promptContext: ctxAR })],
		] as const;
		for (const [label, agent, est] of pairs) {
			const actual = measureAgentPrefixTokens(agent);
			const err = Math.abs(est - actual) / actual;
			assert.ok(err <= 0.1, `${label}: est=${est} vs actual=${actual} (${(err * 100).toFixed(1)}% off)`);
		}

		resetAutoTitleState();
		let titlerCalls = 0;
		const guardEngine = { model: { api: "faux", provider: "faux", id: "cheap" } as never, level: "off" as const, streamFn: (() => { titlerCalls++; throw new Error("must not run"); }) as never };
		kickAutoTitle("u_chat", "Unit Title", () => ({ chatStore: { getChat: () => ({ id: "u_chat", title: "Unit Title", kind: "teach", curriculumUnitId: "u1", messages: [newUserMessage("Hi")], turns: [] }) } as never, engine: guardEngine }));
		kickAutoTitle("draft_locked", "New curriculum", () => ({ chatStore: { getChat: () => ({ id: "draft_locked", title: "New curriculum", kind: "curriculum-architect", messages: [newUserMessage("Hi")], turns: [] }) } as never, engine: guardEngine, isTitleLocked: () => true }));
		assert.equal(titlerCalls, 0);

		assert.equal(CURRENT_DB_SCHEMA_VERSION, 13);
		const offenders: string[] = [];
		const walk = (d: string) => {
			if (!fs.existsSync(d)) return;
			for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
				if (["node_modules", "dist", ".next", ".sdk", "core-plugins"].includes(ent.name)) continue;
				const full = path.join(d, ent.name);
				if (ent.isDirectory()) walk(full);
				else if (/\.(ts|tsx)$/.test(ent.name) && !/\.test\.(ts|tsx)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) {
					const loc = fs.readFileSync(full, "utf8").split(/\r?\n/).length;
					if (loc >= 1_000) offenders.push(`${path.relative(PATHS.root, full)}: ${loc} LOC`);
				}
			}
		};
		for (const rootDir of ["src", "app", "components", "plugins", "scripts"]) walk(path.join(PATHS.root, rootDir));
		assert.deepEqual(offenders, [], `Found non-test files >= 1,000 LOC: ${offenders.join(", ")}`);
	});
});
