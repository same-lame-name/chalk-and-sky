/**
 * Workstream 1 — Tool Registry Contract, Phase Gate, Tool Toggles,
 * `record_explanation_grade` Validation, Prompt Hygiene & Vision Preflight Gate.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Type } from "typebox";
import { createAssistantMessageEventStream, type AssistantMessage, type JsonObject, type ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CORE_BUILTIN_ARTIFACT_TOOL_NAMES,
	CORE_LOOKUP_TOOL_NAMES,
	CORE_SILENT_TOOL_NAMES,
	CORE_TOOL_REGISTRY,
	CUSTOM_PROVIDER,
	classifyToolPart,
	isReservedCoreTool,
	isVisionSelectable,
	newUserMessage,
	preparePluginQuestionType,
	type LhMessage,
	type ModelCatalogEntry,
	type PluginSubmission,
} from "../src/core/index.ts";
import {
	createLessonAgent,
	createPracticeAgent,
	CONVERSATION_TOOL_NAMES,
} from "../src/agent/teacher-agent.ts";
import { createLessonTools, createPluginModeTools } from "../src/agent/tools.ts";
import { practiceTools, createPracticeGate } from "../src/agent/tools/practice.ts";
import { createRecordExplanationGradeTool } from "../src/agent/tools/plan.ts";
import {
	createCurriculumArchitectTools,
	createSkipChallengePassedTool,
} from "../src/agent/tools/curriculum.ts";
import {
	ARCHITECT_SHARED_FRAGMENTS,
	listSourceSegments,
} from "../src/agent/prompt-segments.ts";
import { artifactRenderers } from "../components/artifacts/index.ts";
import { BUILTIN_ARTIFACT_TOOL_NAMES, reservedToolRendererNames } from "../components/plugin-renderer-meta.ts";
import { ToolPartRenderer } from "../components/plugin-renderers.tsx";
import { submissionHasImages } from "../components/room/use-chat-submission-prep.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { jobStore } from "../src/store/jobs.ts";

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

function makeAssistant(id: string, content: AssistantMessage["content"]): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		content,
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: Date.now(),
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	isError = false,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: isError ? "error" : "ok" }],
		details: { ok: !isError },
		isError,
		timestamp: Date.now(),
	} as ToolResultMessage & { id: string };
}

describe("WS-1 Gate 1 — Unified Core Tool Contract", () => {
	it("registers every built-in tool across Lesson (choice & free), Practice (incl. skip), Architect, and Plugin Mode in CORE_TOOL_REGISTRY", () => {
		useIsolatedDataDir("lh-ws1-registry-");
		const chat = chatStore.createChat("Registry audit", "teach");
		const dummySpawn = () => {};
		const dummyInspect = { getSnapshot: () => null };
		const dummyMaterials = {
			listMaterials: () => [],
			getMaterial: () => null,
			searchChunks: async () => ({ hits: [] }),
			readChunks: () => ({ chunks: [], totalChunks: 0 }),
		};
		const dummyEvidence = {
			search: () => [],
			readExcerpt: () => null,
		};

		const lessonChoice = createLessonTools(
			{
				chatId: chat.id,
				chatStore,
				jobStore,
				graphStore,
				spawn: dummySpawn,
				curriculumInspect: dummyInspect,
				curriculumMaterials: dummyMaterials,
				sessionEvidence: dummyEvidence,
				deliver: () => {},
			},
			{},
		);
		const lessonFree = createLessonTools(
			{
				chatId: chat.id,
				chatStore,
				jobStore,
				graphStore,
				spawn: dummySpawn,
				curriculumInspect: dummyInspect,
				curriculumMaterials: dummyMaterials,
				sessionEvidence: dummyEvidence,
				deliver: () => {},
			},
			{ explain: true },
		);

		const practiceCtx = {
			chatId: chat.id,
			chatStore,
			graph: { chatStore, graphStore },
			jobs: { chatId: chat.id, jobStore, spawn: dummySpawn },
			curriculumInspect: dummyInspect,
			curriculumMaterials: dummyMaterials,
			sessionEvidence: dummyEvidence,
			skipChallengeMode: true,
			extraTools: (gate: ReturnType<typeof createPracticeGate>) => ({
				skip_challenge_passed: createSkipChallengePassedTool(
					{
						chatId: chat.id,
						curriculumId: "curr_1",
						unitId: "unit_1",
						getMessages: () => [],
						getUnit: () => null,
						markSkippedVerified: () => {},
					},
					gate,
				),
			}),
		};
		const practice = practiceTools(practiceCtx);

		const architect = createCurriculumArchitectTools({
			curriculumId: "curr_1",
			getSnapshot: () => null,
			proposeDraft: () => ({ ok: false, errors: [] }),
			stagePatch: () => ({ ok: false, errors: [] }),
			graph: { chatStore, graphStore },
			jobs: { chatId: chat.id, jobStore, spawn: dummySpawn },
			curriculumMaterials: dummyMaterials,
			sessionEvidence: dummyEvidence,
		});

		const pluginMode = createPluginModeTools({
			chatId: chat.id,
			chatStore,
			jobStore,
			graphStore,
			spawn: dummySpawn,
			curriculumMaterials: dummyMaterials,
			sessionEvidence: dummyEvidence,
		});

		const allBuiltToolNames = new Set([
			...Object.keys(lessonChoice),
			...Object.keys(lessonFree),
			...Object.keys(practice),
			...Object.keys(architect),
			...Object.keys(pluginMode),
		]);

		for (const name of allBuiltToolNames) {
			assert.ok(
				Object.hasOwn(CORE_TOOL_REGISTRY, name),
				`Built-in tool "${name}" is missing from CORE_TOOL_REGISTRY`,
			);
			assert.ok(
				(CONVERSATION_TOOL_NAMES as readonly string[]).includes(name),
				`Built-in tool "${name}" is missing from CONVERSATION_TOOL_NAMES`,
			);
		}
	});

	it("eliminates curriculum_inspect and record_explanation_grade transcript leaks across classifyToolPart and ToolPartRenderer", () => {
		assert.equal(classifyToolPart("curriculum_inspect", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("curriculum_inspect", "input-streaming"), "activity-rail");
		assert.equal(CORE_LOOKUP_TOOL_NAMES.has("curriculum_inspect"), true);

		assert.equal(classifyToolPart("record_explanation_grade", "output-available"), "silent");
		assert.equal(classifyToolPart("record_explanation_grade", "input-streaming"), "silent");
		assert.equal(CORE_SILENT_TOOL_NAMES.has("record_explanation_grade"), true);

		// 1:1 parity between CORE_BUILTIN_ARTIFACT_TOOL_NAMES, BUILTIN_ARTIFACT_TOOL_NAMES, and artifactRenderers
		assert.deepEqual([...CORE_BUILTIN_ARTIFACT_TOOL_NAMES].sort(), Object.keys(artifactRenderers).sort());
		assert.deepEqual([...BUILTIN_ARTIFACT_TOOL_NAMES].sort(), Object.keys(artifactRenderers).sort());

		// Every core tool is reserved and never leaks to <ToolCallCard>
		const reserved = new Set(reservedToolRendererNames());
		for (const name of Object.keys(CORE_TOOL_REGISTRY)) {
			assert.equal(isReservedCoreTool(name), true, `${name} must be reserved`);
			assert.equal(reserved.has(name), true, `reservedToolRendererNames() must include ${name}`);
		}

		// Rendering ToolPartRenderer on settled curriculum_inspect or record_explanation_grade outputs nothing (zero raw debug cards)
		const inspectHtml = renderToStaticMarkup(
			React.createElement(ToolPartRenderer, {
				part: {
					type: "tool-curriculum_inspect",
					toolCallId: "tc_ci_1",
					state: "output-available",
					input: { scope: "overview" },
					output: { unitCount: 3 },
				},
			}),
		);
		assert.equal(inspectHtml, "");

		const gradeHtml = renderToStaticMarkup(
			React.createElement(ToolPartRenderer, {
				part: {
					type: "tool-record_explanation_grade",
					toolCallId: "tc_reg_1",
					state: "output-available",
					input: { toolCallId: "tc_exp_1", passed: true },
					output: { ok: true },
				},
			}),
		);
		assert.equal(gradeHtml, "");
	});

	it("honors toolToggles in practiceTools() and createPracticeAgent() while preserving core practice tools (P-19)", () => {
		useIsolatedDataDir("lh-ws1-practice-toggles-");
		const chat = chatStore.createChat("Practice toggles", "practice");
		const ctx = {
			chatId: chat.id,
			chatStore,
			jobs: { chatId: chat.id, jobStore, spawn: () => {} },
		};

		const full = practiceTools(ctx);
		assert.ok(full.research && full.pdf && full.problem && full.conclude && full.ask_user_question);

		const filtered = practiceTools(ctx, createPracticeGate(ctx), {
			research: false,
			pdf: false,
			problem: false,
			conclude: false,
			ask_user_question: false,
		});
		assert.equal(filtered.research, undefined, "disabled research must be dropped from practiceTools");
		assert.equal(filtered.pdf, undefined, "disabled pdf must be dropped from practiceTools");
		assert.ok(filtered.problem, "core problem tool must stay always-on");
		assert.ok(filtered.conclude, "core conclude tool must stay always-on");
		assert.ok(filtered.ask_user_question, "core ask_user_question tool must stay always-on");

		const agent = createPracticeAgent(ctx, {
			chatId: chat.id,
			toolToggles: { research: false, pdf: false },
			engine: {
				model: {
					id: "test-model",
					name: "Test",
					api: "openai-completions",
					provider: "openai",
					baseUrl: "http://localhost",
					reasoning: false,
					input: ["text"],
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					contextWindow: 128_000,
					maxTokens: 4096,
				},
				level: "off",
				streamFn: () => createAssistantMessageEventStream(),
			},
		});
		const agentToolNames = agent.state.tools.map((t) => t.name);
		assert.ok(!agentToolNames.includes("research"));
		assert.ok(!agentToolNames.includes("pdf"));
		assert.ok(agentToolNames.includes("problem"));
		assert.ok(agentToolNames.includes("conclude"));
	});

	it("phase-gates plugin teach questions (coding_question) before probe_done in Unified Lesson and admits them after (P-16)", async () => {
		useIsolatedDataDir("lh-ws1-plugin-phase-");
		const chat = chatStore.createChat("Unified coding lesson", "teach");
		chatStore.saveTree(chat.id, {
			version: 1,
			nodes: [{ id: "binary-search", title: "Binary Search" }],
			edges: [],
		});

		const codingDef = preparePluginQuestionType({
			id: "coding",
			label: "Coding check",
			contractVersion: 1,
			showThinking: true,
			teach: { toolName: "coding_question", description: "Pose a coding check" },
			questionSchema: Type.Object({ language: Type.String() }),
			answerSchema: Type.Object({ code: Type.String() }),
		});

		const makeScriptedEngine = (calls: Array<{ id: string; name: string; args: JsonObject }>) => {
			let step = 0;
			const model = {
				id: "test-model",
				name: "Test",
				api: "openai-completions" as const,
				provider: "openai" as const,
				baseUrl: "http://localhost",
				reasoning: false,
				input: ["text" as const],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				maxTokens: 4096,
			};
			return {
				model,
				level: "off" as const,
				streamFn: () => {
					const stream = createAssistantMessageEventStream();
					const call = calls[step++];
					const msg: AssistantMessage = {
						role: "assistant",
						api: model.api,
						provider: model.provider,
						model: model.id,
						content: call
							? [{ type: "toolCall", id: call.id, name: call.name, arguments: call.args }]
							: [{ type: "text", text: "Done." }],
						usage: {
							input: 10,
							output: 10,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 20,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
						stopReason: call ? "toolUse" : "stop",
						timestamp: Date.now(),
					};
					queueMicrotask(() => {
						stream.push({ type: "done", reason: call ? "toolUse" : "stop", message: msg });
						stream.end(msg);
					});
					return stream;
				},
			};
		};

		const pluginContribution = () => ({
			instructions: [],
			tools: [],
			questionTypes: [
				{
					pluginId: "coding-questions",
					definition: codingDef,
					variant: "teach" as const,
					signal: new AbortController().signal,
					requireActive: () => {},
				},
			],
		});

		// Phase 1 (before probe_done): calling coding_question MUST fail with phase-gate refusal, NOT nodeId error
		const probeAgent = createLessonAgent(
			{
				chatId: chat.id,
				chatStore,
				jobStore,
				spawn: () => {},
				deliver: () => {},
			},
			{
				chatId: chat.id,
				messages: [],
				pluginContributions: pluginContribution,
				engine: makeScriptedEngine([
					{
						id: "call_code_early",
						name: "coding_question",
						args: {
							question: "Write binary search",
							type: "check",
							nodeId: "binary-search",
							payload: { language: "python" },
						},
					},
				]),
			},
		);
		await probeAgent.prompt("Teach me binary search");
		const earlyResult = probeAgent.state.messages.find(
			(m) => m.role === "toolResult" && m.toolCallId === "call_code_early",
		) as ToolResultMessage | undefined;
		assert.ok(earlyResult, "toolResult should be recorded for early coding_question call");
		assert.equal(earlyResult.isError, true);
		const earlyText = (earlyResult.content[0] as { type: "text"; text: string }).text;
		assert.match(earlyText, /probing phase/i);
		assert.match(earlyText, /probe_done/i);

		// Phase 2 (after probe_done settled): calling coding_question succeeds cleanly
		const postProbeHistory: LhMessage[] = [
			newUserMessage("Teach me binary search"),
			makeAssistant("a_pd", [
				{
					type: "toolCall",
					id: "call_pd_1",
					name: "probe_done",
					arguments: { assessment: { goal: "binary search", floor: "loops", ceiling: "invariants" } },
				},
			]),
			makeToolResult("tr_pd", "call_pd_1", "probe_done", false),
		];
		chatStore.saveMessages(chat.id, postProbeHistory);
		const teachAgent = createLessonAgent(
			{
				chatId: chat.id,
				chatStore,
				jobStore,
				spawn: () => {},
				deliver: () => {},
			},
			{
				chatId: chat.id,
				messages: postProbeHistory,
				pluginContributions: pluginContribution,
				engine: makeScriptedEngine([
					{
						id: "call_code_teach",
						name: "coding_question",
						args: {
							question: "Write binary search",
							type: "check",
							nodeId: "binary-search",
							payload: { language: "python" },
						},
					},
				]),
			},
		);
		await teachAgent.prompt("Ready for the check");
		const teachResult = teachAgent.state.messages.find(
			(m) => m.role === "toolResult" && m.toolCallId === "call_code_teach",
		) as ToolResultMessage | undefined;
		assert.ok(teachResult);
		assert.equal(teachResult.isError, false);
	});

	it("validates record_explanation_grade.toolCallId against actual non-error explain calls (P-15)", async () => {
		useIsolatedDataDir("lh-ws1-explain-grade-");
		const chat = chatStore.createChat("Explain validation", "teach");
		chatStore.saveMessages(chat.id, [
			newUserMessage("Explain conservation of momentum."),
			makeAssistant("a1", [
				{
					type: "toolCall",
					id: "call_exp_err",
					name: "explain",
					arguments: { nodeId: "mom", question: "Bad call" },
				},
			]),
			makeToolResult("tr1", "call_exp_err", "explain", true),
			makeAssistant("a2", [
				{
					type: "toolCall",
					id: "call_exp_real",
					name: "explain",
					arguments: { nodeId: "mom", question: "Explain momentum conservation." },
				},
			]),
		]);

		const tool = createRecordExplanationGradeTool({ chatId: chat.id, chatStore });

		const bogus = await tool.execute("tc_g1", { toolCallId: "nonexistent_id", passed: true });
		assert.equal((bogus as { isError?: boolean }).isError, true);
		const bogusText = (bogus.content[0] as { type: "text"; text: string }).text;
		assert.ok(bogusText.includes("call_exp_real"), "rejection should hint the latest valid explain toolCallId");

		const errored = await tool.execute("tc_g2", { toolCallId: "call_exp_err", passed: true });
		assert.equal((errored as { isError?: boolean }).isError, true, "errored explain calls must not be gradeable");

		const valid = await tool.execute("tc_g3", {
			toolCallId: "call_exp_real",
			passed: false,
			misconception: "Omitted external impulse condition",
		});
		assert.equal((valid as { isError?: boolean }).isError, undefined);
		assert.deepEqual(valid.details, {
			ok: true,
			toolCallId: "call_exp_real",
			passed: false,
			misconception: "Omitted external impulse condition",
		});
	});
});

describe("WS-1 Gate 4 — Prompt Hygiene & Drawing Pad Vision Preflight", () => {
	it("aligns shared prompt allowlists and trims ~900 tokens (shared/20-question-tools.md) from Architect", () => {
		const archPaths = listSourceSegments("curriculum-architect").map((s) => s.path);
		assert.ok(!archPaths.includes("shared/20-question-tools.md"));
		assert.ok(archPaths.includes("shared/30-learner-files.md"));
		assert.ok(!(ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("20-question-tools.md"));
		assert.ok((ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("30-learner-files.md"));

		const practicePaths = listSourceSegments("practice").map((s) => s.path);
		assert.ok(practicePaths.includes("shared/30-learner-files.md"));

		const pluginModePaths = listSourceSegments("arena").map((s) => s.path);
		assert.ok(pluginModePaths.includes("shared/17-learning-evidence.md"));
		assert.ok(pluginModePaths.includes("shared/18-saved-session-evidence.md"));

		const questionToolsFile = path.join(PATHS.root, "src", "agent", "prompts", "shared", "20-question-tools.md");
		const freeRecallFile = path.join(PATHS.root, "src", "agent", "prompts", "shared", "21-free-recall.md");
		const choiceCraftFile = path.join(PATHS.root, "src", "agent", "prompts", "shared", "21-choice-craft.md");
		const questionBundleSize =
			fs.statSync(questionToolsFile).size + fs.statSync(freeRecallFile).size + fs.statSync(choiceCraftFile).size;
		assert.ok(questionBundleSize > 2_500, "split question-tool fragments savings should be substantial");

		const mentalModel = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "shared", "16-mental-model.md"),
			"utf8",
		);
		assert.match(mentalModel, /transcribed speech/i);
		assert.match(mentalModel, /hand-drawn sketch/i);

		const freeRecallText = fs.readFileSync(freeRecallFile, "utf8");
		assert.match(freeRecallText, /record_explanation_grade/);

		const curriculumRoom = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "shared", "19-curriculum-room.md"),
			"utf8",
		);
		assert.match(curriculumRoom, /curriculum_inspect/);
		assert.doesNotMatch(curriculumRoom, /objectiveReads/);

		const curriculumLesson = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "lesson", "19-curriculum-lesson.md"),
			"utf8",
		);
		assert.match(curriculumLesson, /objectiveReads/);

		const formatting = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "shared", "40-formatting.md"),
			"utf8",
		);
		assert.match(formatting, /\[source:<id>#p<N>\]/);
		assert.match(formatting, /\[chat:<chatId>#<messageId>\]/);
	});

	it("detects images across all PluginSubmission channels and blocks explicit text-only models (P-37)", () => {
		const img = { type: "image" as const, data: "AAAA", mimeType: "image/png" };
		const cases: Array<{ sub: PluginSubmission; expected: boolean }> = [
			{ sub: { type: "text", content: { text: "hi", images: [] } }, expected: false },
			{ sub: { type: "text", content: { text: "", images: [img] } }, expected: true },
			{ sub: { type: "thinking", content: { text: "", images: [img] } }, expected: true },
			{
				sub: {
					type: "answer",
					answer: { text: "ok", images: [] },
					thinking: { text: "", images: [img] },
					readingThinking: { text: "", images: [] },
				},
				expected: true,
			},
			{
				sub: {
					type: "plugin-problem-submission",
					submission: { code: "x" },
					submissionImages: [img],
					thinking: { text: "", images: [] },
				},
				expected: true,
			},
			{
				sub: {
					type: "plugin-question-answer",
					answer: { code: "x" },
					answerImages: [],
					thinking: { text: "", images: [] },
					readingThinking: { text: "", images: [img] },
				},
				expected: true,
			},
		];
		for (const c of cases) {
			assert.equal(submissionHasImages(c.sub), c.expected);
		}

		const textOnly: Pick<ModelCatalogEntry, "input" | "provider" | "modalityKnown"> = {
			provider: "deepseek",
			input: ["text"],
			modalityKnown: true,
		};
		const visionModel: Pick<ModelCatalogEntry, "input" | "provider" | "modalityKnown"> = {
			provider: "anthropic",
			input: ["text", "image"],
			modalityKnown: true,
		};
		const customModel: Pick<ModelCatalogEntry, "input" | "provider" | "modalityKnown"> = {
			provider: CUSTOM_PROVIDER.id,
			input: ["text"],
			modalityKnown: true,
		};
		const unknownLive: Pick<ModelCatalogEntry, "input" | "provider" | "modalityKnown"> = {
			provider: "openai",
			input: ["text"],
			modalityKnown: false,
		};
		assert.equal(isVisionSelectable(textOnly, CUSTOM_PROVIDER.id), false);
		assert.equal(isVisionSelectable(visionModel, CUSTOM_PROVIDER.id), true);
		assert.equal(isVisionSelectable(customModel, CUSTOM_PROVIDER.id), true);
		assert.equal(isVisionSelectable(unknownLive, CUSTOM_PROVIDER.id), true);
	});
});
