/**
 * Workstream 4 Gate 5 — Complete Unified Lesson Plugin Phase Parity (`P-16`):
 *
 * Proves that plugins registering `agents: ["prober"]`, `agents: ["teacher"]`,
 * shared `agents: ["prober", "teacher"]` tools/instructions, AND both `probe`-
 * and `teach`-variant question types:
 *  1. Mount 100% stably on Turn 1 of Unified Lesson with byte-identical system
 *     prompt and wire tool array across `probe_done` (zero KV-cache cliff).
 *  2. Prefix phase-exclusive instructions cleanly while deduplicating shared text.
 *  3. Enforce strict execution-time phase gates:
 *     - Before `probe_done`: prober tools + shared tools + `probe` questions work;
 *       teacher tools + `teach` questions return clear phase-gate refusals.
 *     - After `probe_done`: teacher tools + shared tools + `teach` questions work;
 *       prober tools + `probe` questions return clear phase-gate refusals.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import {
	createAssistantMessageEventStream,
	type AssistantMessage,
	type JsonObject,
	type ToolResultMessage,
} from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";

import { PATHS } from "../config.ts";
import {
	newUserMessage,
	preparePluginQuestionType,
	type LhMessage,
} from "../src/core/index.ts";
import {
	createLessonAgent,
	LESSON_PHASE_GATE_HEADER,
} from "../src/agent/teacher-agent.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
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

function makeScriptedEngine(calls: Array<{ id: string; name: string; args: JsonObject }>) {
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
}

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

function makeToolResult(id: string, toolCallId: string, toolName: string): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details: { ok: true },
		isError: false,
		timestamp: Date.now(),
	} as ToolResultMessage & { id: string };
}

describe("WS-4 Gate 5 — Unified Lesson Dual-Phase Plugin Parity (P-16)", () => {
	it("mounts prober + teacher + shared plugin tools, instructions, and probe/teach question types stably with byte-identical prefix across probe_done", async () => {
		useIsolatedDataDir("lh-ws4-plugin-parity-");
		const chat = chatStore.createChat("Dual-phase plugins", "teach");
		chatStore.saveTree(chat.id, {
			version: 1,
			nodes: [{ id: "invariants", title: "Loop Invariants" }],
			edges: [],
		});

		const dualQuestionDef = preparePluginQuestionType({
			id: "dual_coding",
			label: "Coding check",
			contractVersion: 1,
			showThinking: false,
			probe: { toolName: "coding_probe", description: "Pose a diagnostic coding probe" },
			teach: { toolName: "coding_question", description: "Pose a teaching coding check" },
			questionSchema: Type.Object({ language: Type.String() }),
			answerSchema: Type.Object({ code: Type.String() }),
		});

		const toolLog: string[] = [];
		const makeTool = (name: string, tag: string): AgentTool<any> => ({
			name,
			label: name,
			description: `Plugin tool ${name}`,
			parameters: Type.Object({ q: Type.Optional(Type.String()) }),
			execute: async () => {
				toolLog.push(`${name}:${tag}`);
				return { content: [{ type: "text", text: `ran ${name} (${tag})` }], details: { ok: true, tag } };
			},
		});

		const ac = new AbortController();
		const pluginContributions = (ctx: { chatId: string; agent: string }) => {
			if (ctx.agent === "prober") {
				return {
					instructions: ["Shared plugin guidance.", "Prober-only plugin guidance."],
					tools: [makeTool("shared_lookup", "prober"), makeTool("prober_only_tool", "prober")],
					questionTypes: [
						{
							pluginId: "dual-plugin",
							definition: dualQuestionDef,
							variant: "probe" as const,
							signal: ac.signal,
							requireActive: () => {},
						},
					],
				};
			}
			return {
				instructions: ["Shared plugin guidance.", "Teacher-only plugin guidance."],
				tools: [makeTool("shared_lookup", "teacher"), makeTool("teacher_only_tool", "teacher")],
				questionTypes: [
					{
						pluginId: "dual-plugin",
						definition: dualQuestionDef,
						variant: "teach" as const,
						signal: ac.signal,
						requireActive: () => {},
					},
				],
			};
		};

		const baseCtx = {
			chatId: chat.id,
			chatStore,
			jobStore,
			spawn: () => {},
			deliver: () => {},
		};

		// Turn 1 (Probing phase — before probe_done)
		const probeAgent = createLessonAgent(baseCtx, {
			chatId: chat.id,
			messages: [],
			pluginContributions,
			engine: makeScriptedEngine([
				{ id: "c_shared_1", name: "shared_lookup", args: {} },
				{ id: "c_prober_ok", name: "prober_only_tool", args: {} },
				{ id: "c_teacher_blocked", name: "teacher_only_tool", args: {} },
				{
					id: "c_teach_q_blocked",
					name: "coding_question",
					args: { type: "check", nodeId: "invariants", question: "Write code", payload: { language: "ts" } },
				},
				{
					id: "c_probe_q_ok",
					name: "coding_probe",
					args: { question: "Trace loop", payload: { language: "ts" } },
				},
			]),
		});

		const postProbeHistory: LhMessage[] = [
			newUserMessage("Teach me loop invariants"),
			makeAssistant("a_pd", [
				{
					type: "toolCall",
					id: "tc_pd",
					name: "probe_done",
					arguments: { assessment: { strands: [{ strand: "loops", assessment: "knows basics" }] } },
				},
			]),
			makeToolResult("tr_pd", "tc_pd", "probe_done"),
		];
		chatStore.saveMessages(chat.id, postProbeHistory);

		// Turn 2 (Teaching phase — after probe_done)
		const teachAgent = createLessonAgent(baseCtx, {
			chatId: chat.id,
			messages: postProbeHistory,
			pluginContributions,
			engine: makeScriptedEngine([
				{ id: "c_shared_2", name: "shared_lookup", args: {} },
				{ id: "c_prober_blocked", name: "prober_only_tool", args: {} },
				{ id: "c_probe_q_blocked", name: "coding_probe", args: { question: "Late probe", payload: { language: "ts" } } },
				{ id: "c_teacher_ok", name: "teacher_only_tool", args: {} },
				{
					id: "c_teach_q_ok",
					name: "coding_question",
					args: { type: "check", nodeId: "invariants", question: "Implement invariant", payload: { language: "ts" } },
				},
			]),
		});

		// 1. KV-cache invariance: systemPrompt & wire tool array are 100% byte-identical across probe_done
		assert.equal(teachAgent.state.systemPrompt, probeAgent.state.systemPrompt);
		const wireShape = (agent: typeof probeAgent) =>
			JSON.stringify(agent.state.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
		assert.equal(wireShape(teachAgent), wireShape(probeAgent));

		// Verify instruction deduplication + phase prefixes + header sync
		assert.ok(LESSON_PHASE_GATE_HEADER.includes("record_lesson_evidence"));
		assert.ok(LESSON_PHASE_GATE_HEADER.includes("record_explanation_grade"));
		assert.equal(probeAgent.state.systemPrompt.split("Shared plugin guidance.").length - 1, 1, "shared text deduplicated once");
		assert.match(probeAgent.state.systemPrompt, /\[Plugin tool guidance — applies ONLY during Phase 1 \(Probing, before probe_done\)\]\nProber-only plugin guidance\./);
		assert.match(probeAgent.state.systemPrompt, /\[Plugin tool guidance — applies ONLY during Phase 2 \(Teaching, after probe_done\)\]\nTeacher-only plugin guidance\./);

		// Verify wire toolset contains every dual-phase plugin tool exactly once
		const toolNames = probeAgent.state.tools.map((t) => t.name);
		assert.equal(toolNames.filter((n) => n === "shared_lookup").length, 1);
		assert.ok(toolNames.includes("prober_only_tool"));
		assert.ok(toolNames.includes("teacher_only_tool"));
		assert.ok(toolNames.includes("coding_probe"));
		assert.ok(toolNames.includes("coding_question"));

		// 2. Execute Turn 1 (Probing): prober & shared succeed, teacher tool & coding_question refuse, coding_probe succeeds
		await probeAgent.prompt("Hi");
		const findRes = (agent: typeof probeAgent, id: string) =>
			agent.state.messages.find((m) => m.role === "toolResult" && m.toolCallId === id) as ToolResultMessage | undefined;

		assert.equal(findRes(probeAgent, "c_shared_1")?.isError, false);
		assert.equal(findRes(probeAgent, "c_prober_ok")?.isError, false);
		assert.equal(findRes(probeAgent, "c_teacher_blocked")?.isError, true);
		assert.match((findRes(probeAgent, "c_teacher_blocked")!.content[0] as { text: string }).text, /probing phase/i);
		assert.equal(findRes(probeAgent, "c_teach_q_blocked")?.isError, true);
		assert.match((findRes(probeAgent, "c_teach_q_blocked")!.content[0] as { text: string }).text, /probing phase/i);
		assert.equal(findRes(probeAgent, "c_probe_q_ok")?.isError, false);

		// 3. Execute Turn 2 (Teaching): shared & teacher succeed, prober tool & coding_probe refuse, coding_question succeeds
		await teachAgent.prompt("Ready to learn");
		assert.equal(findRes(teachAgent, "c_shared_2")?.isError, false);
		assert.equal(findRes(teachAgent, "c_prober_blocked")?.isError, true);
		assert.match((findRes(teachAgent, "c_prober_blocked")!.content[0] as { text: string }).text, /probe is already concluded/i);
		assert.equal(findRes(teachAgent, "c_probe_q_blocked")?.isError, true);
		assert.match((findRes(teachAgent, "c_probe_q_blocked")!.content[0] as { text: string }).text, /probe is already concluded/i);
		assert.equal(findRes(teachAgent, "c_teacher_ok")?.isError, false);
		assert.equal(findRes(teachAgent, "c_teach_q_ok")?.isError, false);

		// Shared tool routed cleanly to prober in Turn 1 and teacher in Turn 2
		assert.deepEqual(toolLog, [
			"shared_lookup:prober",
			"prober_only_tool:prober",
			"shared_lookup:teacher",
			"teacher_only_tool:teacher",
		]);
	});
});
