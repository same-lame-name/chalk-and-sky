import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { Type } from "typebox";
import { clampThinkingLevel, createModels, getSupportedThinkingLevels, type Api, type Message, type Model, type Tool, type ToolResultMessage } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { AcpConnection, AGY_ACP_SPAWN_ARGS, type AcpSessionListener } from "../src/agent/antigravity/acp-connection.ts";
import { createWorkerRequestScope } from "../src/agent/worker-request-admission.ts";
import { PATHS } from "../config.ts";
import { ANTIGRAVITY_API, ANTIGRAVITY_PROVIDER } from "../src/agent/antigravity/constants.ts";
import { resolveAgyBinary } from "../src/agent/antigravity/binary.ts";
import { BRIDGE_TOKEN_HEADER, createAntigravityToolBridge } from "../src/agent/antigravity/mcp-bridge.ts";
import {
	normalizeAcpModels,
	resetAntigravityModelCacheForTests,
	setDiscoveredAntigravityModels,
} from "../src/agent/antigravity/models-catalog.ts";
import { evaluateAcpPermission } from "../src/agent/antigravity/permissions.ts";
import { resetAcpPermissionBrokerForTests } from "../src/agent/antigravity/permission-broker.ts";
import { createAntigravityProvider } from "../src/agent/antigravity/provider.ts";
import { createAntigravityStreamFunction, streamAntigravity, toAcpThoughtLevel, type AcpClient } from "../src/agent/antigravity/stream.ts";
import { detectInlineProviderErrorNotice } from "../src/core/provider-errors.ts";
import { configurationForReuse, toAntigravityInput, type AcpPromptBlock } from "../src/agent/antigravity/transcript.ts";

const testData = fs.mkdtempSync(path.join(os.tmpdir(), "lh-agy-provider-test-"));
process.env.LH_DATA_DIR = testData;
after(() => fs.rmSync(testData, { recursive: true, force: true }));

const { SETTINGS_FILE } = await import("../config.ts");
const { readSettings, writeSettings } = await import("../src/store/settings.ts");
const { catalogProviders, modelCatalog, validateChatSettings } = await import("../src/server/model-catalog.ts");
const { providerKeyPresent } = await import("../src/server/keys.ts");
const { callCost } = await import("../src/server/pricing.ts");
const { antigravityInstallationResponse } = await import("../src/server/antigravity.ts");
const {
	antigravityPermissionsGetResponse,
	antigravityPermissionsPostResponse,
} = await import("../src/server/antigravity-permissions.ts");

const SAMPLE_SESSION_NEW = {
	sessionId: "sess-1",
	models: {
		availableModels: [
			{ modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
			{ modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
			{ modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
			{ modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
			{ modelId: "gemini-4-argon-low", name: "Gemini 4 Argon (Low)" },
			{ modelId: "gemini-4-argon-medium", name: "Gemini 4 Argon (Medium)" },
			{ modelId: "gemini-4-argon-high", name: "Gemini 4 Argon (High)" },
			{ modelId: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
			{ modelId: "claude-opus-5-5-low", name: "Claude Opus 5.5 (Low)" },
			{ modelId: "claude-opus-5-5-medium", name: "Claude Opus 5.5 (Medium)" },
			{ modelId: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)" },
			{ modelId: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
		],
	},
	configOptions: [
		{
			id: "model",
			options: [
				{ value: "gemini-4-neon", name: "Gemini 4 Neon" },
				{ value: "gemini-4-argon", name: "Gemini 4 Argon" },
				{ value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
				{ value: "claude-opus-5-5", name: "Claude Opus 5.5" },
				{ value: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
			],
		},
	],
};

describe("Antigravity ACP models-catalog & binary resolution", () => {
	beforeEach(() => resetAntigravityModelCacheForTests());

	it("normalizes live session/new catalog into per-model thinking maps and capabilities", () => {
		const models = normalizeAcpModels(SAMPLE_SESSION_NEW);
		assert.deepEqual(
			models.map((m) => m.id),
			["gemini-4-neon", "gemini-4-argon", "gemini-pro-orchestrator-neon", "claude-opus-5-5", "gpt-oss-120b-medium"],
		);

		const neon = models.find((m) => m.id === "gemini-4-neon")!;
		assert.equal(neon.reasoning, true);
		assert.deepEqual(getSupportedThinkingLevels(neon), ["low", "medium", "high", "xhigh"]);
		assert.equal(neon.contextWindow, 1_048_576);
		assert.deepEqual(neon.input, ["text", "image"]);

		const argon = models.find((m) => m.id === "gemini-4-argon")!;
		assert.deepEqual(getSupportedThinkingLevels(argon), ["low", "medium", "high"]);
		assert.equal(clampThinkingLevel(argon, "xhigh"), "high");

		const orch = models.find((m) => m.id === "gemini-pro-orchestrator-neon")!;
		assert.equal(orch.reasoning, false);
		assert.deepEqual(getSupportedThinkingLevels(orch), ["off"]);

		const opus = models.find((m) => m.id === "claude-opus-5-5")!;
		assert.equal(opus.contextWindow, 200_000);
		assert.deepEqual(opus.input, ["text", "image"]);

		const gptOss = models.find((m) => m.id === "gpt-oss-120b-medium")!;
		assert.equal(gptOss.reasoning, false);
		assert.deepEqual(gptOss.input, ["text"]);
	});

	it("resolves AGY_BIN first, then PATH and standard install dirs", () => {
		const foundExplicit = resolveAgyBinary({
			env: { AGY_BIN: "/custom/bin/agy", PATH: "/usr/bin" },
			platform: "linux",
			homeDir: "/home/dexter",
			isExecutable: (p) => p === "/custom/bin/agy",
		});
		assert.equal(foundExplicit, "/custom/bin/agy");

		const foundKnown = resolveAgyBinary({
			env: { PATH: "/usr/bin" },
			platform: "linux",
			homeDir: "/home/dexter",
			isExecutable: (p) => p === "/home/dexter/.local/bin/agy",
		});
		assert.equal(foundKnown, "/home/dexter/.local/bin/agy");

		const foundWinLocalAppData = resolveAgyBinary({
			env: { PATH: "C:\\Windows\\System32", LOCALAPPDATA: "C:\\Users\\dexter\\AppData\\Local" },
			platform: "win32",
			homeDir: "C:\\Users\\dexter",
			cwd: "C:\\Users\\dexter",
			isExecutable: (p) => p === "C:\\Users\\dexter\\AppData\\Local\\agy\\bin\\agy.exe",
		});
		assert.equal(foundWinLocalAppData, "C:\\Users\\dexter\\AppData\\Local\\agy\\bin\\agy.exe");

		const foundWinFallbackLocalAppData = resolveAgyBinary({
			env: { PATH: "C:\\Windows\\System32" },
			platform: "win32",
			homeDir: "C:\\Users\\dexter",
			cwd: "C:\\Users\\dexter",
			isExecutable: (p) => p === "C:\\Users\\dexter\\AppData\\Local\\agy\\bin\\agy.exe",
		});
		assert.equal(foundWinFallbackLocalAppData, "C:\\Users\\dexter\\AppData\\Local\\agy\\bin\\agy.exe");
	});
});

describe("Antigravity non-cancelling permission gate", () => {
	const options = [
		{ optionId: "opt-allow", kind: "allow_once", name: "Allow" },
		{ optionId: "opt-deny", kind: "reject_once", name: "Reject" },
	];

	it("approves bridged LearnHarness MCP tools and denies native shell/fs tools without cancelled", () => {
		const bridged = new Set(["quiz", "plan_init"]);

		for (const allowedName of ["mcp__learnharness__quiz", "mcp_learnharness_quiz"]) {
			const mcpAllow = evaluateAcpPermission({ toolCall: { name: allowedName }, options }, bridged);
			assert.equal(mcpAllow.allowed, true);
			assert.deepEqual(mcpAllow.response, { outcome: { outcome: "selected", optionId: "opt-allow" } });
		}

		for (const nativeTool of ["run_command", "write_file", "edit_file", "read_file", "list_dir"]) {
			const denied = evaluateAcpPermission({ toolCall: { name: nativeTool }, options }, bridged);
			assert.equal(denied.allowed, false);
			assert.deepEqual(denied.response, { outcome: { outcome: "selected", optionId: "opt-deny" } });
			assert.notEqual(denied.response.outcome.outcome, "cancelled");
		}
	});
});

describe("Antigravity stateless HTTP MCP bridge", () => {
	it("enforces x-bridge-token, clamps headers, lists tools, and holds CallTool until resolved", async () => {
		const dummyTool: Tool = {
			name: "quiz",
			description: "Ask quiz question",
			parameters: Type.Object({ prompt: Type.String() }),
		};
		let calls = 0;
		const bridge = await createAntigravityToolBridge([dummyTool], {
			onCall: () => { calls += 1; },
			onError: () => {},
		});

		try {
			const badTokenRes = await fetch(bridge.mcpServer.url, {
				method: "POST",
				headers: { "content-type": "application/json", [BRIDGE_TOKEN_HEADER]: "wrong" },
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
			});
			assert.equal(badTokenRes.status, 403);

			const token = bridge.mcpServer.headers[0]!.value;
			const listRes = await fetch(bridge.mcpServer.url, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"accept": "application/json, text/event-stream",
					"mcp-protocol-version": "2099-01-01",
					[BRIDGE_TOKEN_HEADER]: token,
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
			});
			assert.equal(listRes.status, 200);
			const listText = await listRes.text();
			assert.match(listText, /"name":"quiz"/);

			// Held CallTool
			const callPromise = fetch(bridge.mcpServer.url, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"accept": "application/json, text/event-stream",
					[BRIDGE_TOKEN_HEADER]: token,
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 2,
					method: "tools/call",
					params: { name: "quiz", arguments: { prompt: "2+2?" } },
				}),
			});

			for (let i = 0; i < 40 && bridge.getPendingToolCalls().length === 0; i += 1) {
				await new Promise((r) => setTimeout(r, 10));
			}
			assert.equal(calls, 1);
			const pending = bridge.getPendingToolCalls();
			assert.equal(pending.length, 1);
			assert.equal(pending[0]!.name, "quiz");

			const toolResult: ToolResultMessage = {
				role: "toolResult",
				toolCallId: pending[0]!.id,
				toolName: "quiz",
				content: [{ type: "text", text: "Question posed." }],
				isError: false,
				timestamp: Date.now(),
			};
			bridge.resolveToolCall(pending[0]!, toolResult);

			const callRes = await callPromise;
			assert.equal(callRes.status, 200);
			const callText = await callRes.text();
			assert.match(callText, /Question posed\./);
		} finally {
			await bridge.close();
		}
	});
});

describe("Antigravity stream warm continuation, cold replay, and multi-session isolation", () => {
	const testTool: Tool = {
		name: "echo_tool",
		description: "Echo input",
		parameters: Type.Object({ x: Type.String() }),
	};
	const model: Model<Api> = {
		id: "gemini-4-argon",
		name: "Gemini 4 Argon",
		api: ANTIGRAVITY_API,
		provider: ANTIGRAVITY_PROVIDER,
		baseUrl: "",
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		reasoning: true,
		thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: null, max: null },
		contextWindow: 1_048_576,
		maxTokens: 65_536,
	};

	it("handles warm tool continuation, warm user continuation, cold transcript replay, and concurrent streams", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const promptCalls: Array<{ sessionId: string; blocks: AcpPromptBlock[]; mcpUrl?: string }> = [];
		const setConfigCalls: Array<{ sessionId: string; modelId?: string; thoughtLevel?: string }> = [];
		const mcpUrls = new Map<string, { url: string; token: string }>();
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `fake-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig(sessionId, modelId, thoughtLevel) {
				setConfigCalls.push({ sessionId, modelId, thoughtLevel });
			},
			async prompt(sessionId, blocks) {
				const listener = listeners.get(sessionId)!;
				const mcp = mcpUrls.get(sessionId)!;
				promptCalls.push({ sessionId, blocks, mcpUrl: mcp.url });

				// Concurrent check: SID 3 / 4 respond distinctly based on prompt text
				const joined = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
				if (joined.includes("CONCURRENT_A")) {
					await new Promise((r) => setTimeout(r, 25));
					listener.onDelta?.("RES_A", false);
					return { stopReason: "end_turn" };
				}
				if (joined.includes("CONCURRENT_B")) {
					listener.onDelta?.("RES_B", false);
					return { stopReason: "end_turn" };
				}

				// First turn calls MCP tool then waits for held resolution
				if (joined === "Run tool flow") {
					listener.onDelta?.("Thinking step", true);
					const res = await fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({
							jsonrpc: "2.0",
							id: 1,
							method: "tools/call",
							params: { name: "echo_tool", arguments: { x: "ping" } },
						}),
					});
					const text = await res.text();
					assert.match(text, /pong-result/);
					listener.onDelta?.("Final answer after tool.", false);
					return { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 3, totalTokens: 18 } };
				}

				// Warm user turn delta
				if (joined === "Follow-up user message") {
					listener.onDelta?.("Warm follow-up reply.", false);
					return { stopReason: "end_turn" };
				}

				// Cold replay verification
				listener.onDelta?.("Cold replayed: " + (joined.includes("pong-result") ? "saw pong" : "missing"), false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) {
				listeners.delete(sessionId);
			},
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const user1: Message = { role: "user", content: "Run tool flow", timestamp: Date.now() };
		const ctx1 = normalizeContext({ systemPrompt: "You tutor algorithms.", messages: [user1], tools: [testTool] });
		const s1 = streamFn(model, ctx1, { sessionId: "chat-1", reasoning: "medium" });
		const msg1 = await s1.result();
		assert.equal(msg1.stopReason, "toolUse");
		const toolCall = msg1.content.find((b) => b.type === "toolCall")!;
		assert.equal(toolCall.name, "echo_tool");

		// Warm toolResult continuation reuses fake-sid-1 without calling newSession
		const tr1: ToolResultMessage = {
			role: "toolResult",
			toolCallId: toolCall.id,
			toolName: "echo_tool",
			content: [{ type: "text", text: "pong-result" }],
			isError: false,
			timestamp: Date.now(),
		};
		const s2 = streamFn(model, normalizeContext({ systemPrompt: "You tutor algorithms.", messages: [user1, msg1, tr1], tools: [testTool] }), { sessionId: "chat-1", reasoning: "medium" });
		const msg2 = await s2.result();
		assert.equal(msg2.stopReason, "stop");
		assert.equal((msg2.content[0] as { type: "text"; text: string }).text, "Final answer after tool.");
		assert.equal(sidCounter, 1);

		// Warm user follow-up reuses fake-sid-1 and sends ONLY new user delta
		const user2: Message = { role: "user", content: "Follow-up user message", timestamp: Date.now() };
		const s3 = streamFn(model, normalizeContext({ systemPrompt: "You tutor algorithms.", messages: [user1, msg1, tr1, msg2, user2], tools: [testTool] }), { sessionId: "chat-1", reasoning: "medium" });
		const msg3 = await s3.result();
		assert.equal((msg3.content[0] as { type: "text"; text: string }).text, "Warm follow-up reply.");
		assert.equal(sidCounter, 1);

		// Cold replay when systemPrompt changes (or after restart on a fresh streamFn)
		const coldStreamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const user3: Message = { role: "user", content: "What did tool return?", timestamp: Date.now() };
		const s4 = coldStreamFn(model, normalizeContext({ systemPrompt: "Teacher mode", messages: [user1, msg1, tr1, msg2, user2, msg3, user3], tools: [testTool] }), { sessionId: "chat-1", reasoning: "low" });
		const msg4 = await s4.result();
		assert.equal((msg4.content[0] as { type: "text"; text: string }).text, "Cold replayed: saw pong");

		// Concurrent two-session delta isolation
		const sa = streamFn(model, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "CONCURRENT_A", timestamp: Date.now() }] }), { sessionId: "chat-a", reasoning: "low" });
		const sb = streamFn(model, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "CONCURRENT_B", timestamp: Date.now() }] }), { sessionId: "chat-b", reasoning: "low" });
		const [ma, mb] = await Promise.all([sa.result(), sb.result()]);
		assert.equal((ma.content[0] as { type: "text"; text: string }).text, "RES_A");
		assert.equal((mb.content[0] as { type: "text"; text: string }).text, "RES_B");

		// Verify non-reasoning model omits thoughtLevel in toAcpThoughtLevel & setConfig
		const nonReasoningModel: Model<Api> = { ...model, id: "gemini-pro-orchestrator-neon", reasoning: false };
		assert.equal(toAcpThoughtLevel(nonReasoningModel, "high"), undefined);
		assert.ok(configurationForReuse(nonReasoningModel, ctx1, undefined));
		assert.ok(toAntigravityInput([user1, msg1, tr1]).promptBlocks.length >= 1);
	});
});

describe("Antigravity server catalog opt-in, pricing, and HTTP installation route", () => {
	it("stays hidden when disabled and federates dynamically with null cost when enabled + binary present", async () => {
		const prevSettings = readSettings();
		const prevAgyBin = process.env.AGY_BIN;
		const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-fake-agy-"));
		const fakeAgy = path.join(binDir, "agy");
		fs.writeFileSync(fakeAgy, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

		try {
			resetAntigravityModelCacheForTests();
			setDiscoveredAntigravityModels(normalizeAcpModels(SAMPLE_SESSION_NEW), { version: "1.5.10", tier: "Google AI Pro" });

			// Disabled by default
			writeSettings({ ...(prevSettings ?? { version: 1 }), antigravity: { enabled: false } });
			process.env.AGY_BIN = fakeAgy;
			assert.equal(providerKeyPresent(ANTIGRAVITY_PROVIDER), false);
			assert.equal(catalogProviders().find((p) => p.id === ANTIGRAVITY_PROVIDER)?.keyPresent, false);
			assert.equal(modelCatalog().models.some((m) => m.provider === ANTIGRAVITY_PROVIDER), false);
			assert.equal(validateChatSettings({ model: { provider: ANTIGRAVITY_PROVIDER, id: "gemini-4-neon" } }).ok, false);

			// Enabled + binary present
			writeSettings({ ...(prevSettings ?? { version: 1 }), antigravity: { enabled: true } });
			assert.equal(providerKeyPresent(ANTIGRAVITY_PROVIDER), true);
			assert.equal(catalogProviders().find((p) => p.id === ANTIGRAVITY_PROVIDER)?.keyPresent, true);
			const agyRow = modelCatalog().models.find((m) => m.provider === ANTIGRAVITY_PROVIDER && m.id === "gemini-4-neon");
			assert.ok(agyRow, "antigravity discovered model exposed when enabled");
			assert.equal(agyRow!.cost, null);
			assert.equal(agyRow!.contextWindow, 1_048_576);
			assert.equal(callCost({ inputTokens: 100, outputTokens: 50 }, `${ANTIGRAVITY_PROVIDER}:gemini-4-neon`), null);
			assert.equal(validateChatSettings({ model: { provider: ANTIGRAVITY_PROVIDER, id: "gemini-4-neon" } }).ok, true);

			// HTTP same-origin check
			const badRes = await antigravityInstallationResponse(new Request("http://127.0.0.1:3000/api/antigravity"));
			assert.equal(badRes.status, 403);
			const okRes = await antigravityInstallationResponse(
				new Request("http://127.0.0.1:3000/api/antigravity", { headers: { host: "127.0.0.1:3000", "x-learnharness-antigravity": "1" } }),
				async () => ({ state: "ready", version: "1.5.10", binaryPath: fakeAgy, tier: "Google AI Pro", modelCount: 5 }),
				() => true,
			);
			assert.equal(okRes.status, 200);
			const body = await okRes.json() as { state: string; version: string; tier: string; modelCount: number };
			assert.equal(body.state, "ready");
			assert.equal(body.version, "1.5.10");
			assert.equal(body.tier, "Google AI Pro");
			assert.equal(body.modelCount, 5);
		} finally {
			if (prevAgyBin === undefined) delete process.env.AGY_BIN;
			else process.env.AGY_BIN = prevAgyBin;
			if (prevSettings) writeSettings(prevSettings);
			else fs.rmSync(SETTINGS_FILE, { force: true });
			fs.rmSync(binDir, { recursive: true, force: true });
			resetAntigravityModelCacheForTests();
		}
	});

	it("builds a valid pi provider directly", () => {
		const c = createModels();
		c.setProvider(createAntigravityProvider(streamAntigravity));
		assert.ok(c.getModels(ANTIGRAVITY_PROVIDER).length >= 5);
	});
});

describe("Antigravity ACP MVP-1 multi-session isolation, hash normalization, and 3-tier permissions", () => {
	const options = [
		{ optionId: "opt-allow", kind: "allow_once", name: "Allow" },
		{ optionId: "opt-deny", kind: "reject_once", name: "Reject" },
	];

	it("approves disambiguated mcp_learnharness_<hex>_* names while blocking third-party spoofs", () => {
		const bridged = new Set(["list_sessions", "quiz"]);

		for (const name of [
			"mcp_learnharness_25066cd7_list_sessions",
			"mcp__learnharness_25066cd7__quiz",
			"mcp_learnharness_deadbeef12_quiz",
		]) {
			const res = evaluateAcpPermission({ toolCall: { name }, options }, bridged);
			assert.equal(res.allowed, true, name);
			assert.equal(res.action, "allow", name);
		}

		// Third-party server name must never auto-approve via Tier 1
		const spoof = evaluateAcpPermission({ toolCall: { name: "mcp_other_quiz" }, options }, bridged);
		assert.equal(spoof.allowed, false);
		assert.equal(spoof.action, "prompt");
	});

	it("enforces Tier 2 safe read-only paths and permission modes (safe_prompt / prompt_native / turbo)", () => {
		const bridged = new Set<string>(["quiz"]);
		const safeFile = path.join(testData, "notes-sample.md");
		fs.writeFileSync(safeFile, "# Note\n", "utf-8");

		// safe_prompt auto-allows validated safe read_file
		const safeRead = evaluateAcpPermission(
			{ toolCall: { name: "read_file", rawInput: { AbsolutePath: safeFile } }, options },
			bridged,
			{ mode: "safe_prompt" },
		);
		assert.equal(safeRead.action, "allow");
		assert.equal(safeRead.allowed, true);

		// safe_prompt refuses auto-allow for relative paths (cwd vs os.homedir() mismatch)
		for (const relPath of ["data/auth.json", "notes-sample.md", "./.env", "../secret.txt"]) {
			const relRead = evaluateAcpPermission(
				{ toolCall: { name: "read_file", rawInput: { path: relPath } }, options },
				bridged,
				{ mode: "safe_prompt" },
			);
			assert.equal(relRead.action, "prompt", `relative path must prompt: ${relPath}`);
			assert.equal(relRead.allowed, false, `relative path must not auto-allow: ${relPath}`);
		}

		// safe_prompt refuses auto-allow for sensitive .env or .ssh paths
		const sensitiveEnv = evaluateAcpPermission(
			{ toolCall: { name: "read_file", rawInput: { AbsolutePath: path.join(os.homedir(), ".env") } }, options },
			bridged,
			{ mode: "safe_prompt" },
		);
		assert.equal(sensitiveEnv.action, "prompt");
		assert.equal(sensitiveEnv.allowed, false);

		// prompt_native holds even safe read_file for approval
		const promptRead = evaluateAcpPermission(
			{ toolCall: { name: "read_file", rawInput: { AbsolutePath: safeFile } }, options },
			bridged,
			{ mode: "prompt_native" },
		);
		assert.equal(promptRead.action, "prompt");

		// turbo auto-allows shell commands
		const turboShell = evaluateAcpPermission(
			{ toolCall: { name: "run_command", rawInput: { CommandLine: "echo hi" } }, options },
			bridged,
			{ mode: "turbo" },
		);
		assert.equal(turboShell.action, "allow");
		assert.equal(turboShell.allowed, true);

		// sessionAllowed skips prompt even under prompt_native
		const sessionAllow = evaluateAcpPermission(
			{ toolCall: { name: "run_command" }, options },
			bridged,
			{ mode: "prompt_native", sessionAllowed: new Set(["run_command"]) },
		);
		assert.equal(sessionAllow.action, "allow");
	});

	it("handles interactive chat permission prompts (Allow once / Allow for session / Deny), per-session client lifecycle, and never saves silent empty stops", async () => {
		resetAcpPermissionBrokerForTests();
		const createdClients: number[] = [];
		const stoppedClients: number[] = [];
		let clientSeq = 0;

		const model: Model<Api> = {
			id: "gemini-4-argon",
			name: "Gemini 4 Argon",
			api: ANTIGRAVITY_API,
			provider: ANTIGRAVITY_PROVIDER,
			baseUrl: "",
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			reasoning: false,
			contextWindow: 128_000,
			maxTokens: 16_384,
		};

		const streamFn = createAntigravityStreamFunction({
			getPermissionMode: () => "safe_prompt",
			createConnection: () => {
				const cid = ++clientSeq;
				createdClients.push(cid);
				let listener: AcpSessionListener | undefined;
				let sid = `s-${cid}`;
				return {
					async newSession(opts) {
						listener = opts.listener;
						return { sessionId: sid };
					},
					updateListener(_sid, patch) {
						if (listener) Object.assign(listener, patch);
					},
					async setConfig() {},
					async prompt(_sid, blocks) {
						const text = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
						if (text === "SILENT_STOP") {
							listener?.onDelta?.("thinking only...", true);
							return { stopReason: "end_turn" };
						}
						if (text === "PROMPT_DENY_STOP") {
							const resp = await listener!.onPermissionRequest!({
								sessionId: sid,
								toolCall: { name: "run_command", rawInput: { CommandLine: "rm -rf /tmp/x" } },
								options,
							});
							assert.deepEqual(resp, { outcome: { outcome: "selected", optionId: "opt-deny" } });
							return { stopReason: "end_turn" };
						}
						if (text === "PROMPT_SESSION_ALLOW") {
							const resp1 = await listener!.onPermissionRequest!({
								sessionId: sid,
								toolCall: { name: "write_file", rawInput: { TargetFile: "/tmp/out.txt" } },
								options,
							});
							assert.deepEqual(resp1, { outcome: { outcome: "selected", optionId: "opt-allow" } });
							// Second request for write_file in same session must auto-allow without prompting
							const resp2 = await listener!.onPermissionRequest!({
								sessionId: sid,
								toolCall: { name: "write_file", rawInput: { TargetFile: "/tmp/out2.txt" } },
								options,
							});
							assert.deepEqual(resp2, { outcome: { outcome: "selected", optionId: "opt-allow" } });
							listener?.onDelta?.("Wrote files with approval.", false);
							return { stopReason: "end_turn" };
						}
						listener?.onDelta?.("OK", false);
						return { stopReason: "end_turn" };
					},
					cancel() {},
					async closeSession() {},
					getRecentStderr() {
						return cid === 1 ? "fatal test stderr" : "";
					},
					async stop() {
						stoppedClients.push(cid);
					},
				};
			},
		});

		// 1. Silent thinking-only turn must fail with stderr context, not save empty stop
		const sEmpty = streamFn(
			model,
			normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "SILENT_STOP", timestamp: Date.now() }] }),
			{ sessionId: "perm-chat-1" },
		);
		const mEmpty = await sEmpty.result();
		assert.equal(mEmpty.stopReason, "error");
		assert.match(mEmpty.errorMessage ?? "", /fatal test stderr/);
		await new Promise((r) => setTimeout(r, 10));
		assert.ok(stoppedClients.includes(1));

		// 2. Denied native tool causing empty stop surfaces denied tool name after POST deny
		const pDenyStream = streamFn(
			model,
			normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "PROMPT_DENY_STOP", timestamp: Date.now() }] }),
			{ sessionId: "perm-chat-deny" },
		);
		let pendingList: Array<{ id: string; toolName: string }> = [];
		for (let i = 0; i < 40; i += 1) {
			const res = await antigravityPermissionsGetResponse(new Request("http://127.0.0.1:3000/api/antigravity/permissions?chatId=perm-chat-deny"));
			pendingList = ((await res.json()) as { pending: Array<{ id: string; toolName: string }> }).pending;
			if (pendingList.length > 0) break;
			await new Promise((r) => setTimeout(r, 10));
		}
		assert.equal(pendingList.length, 1);
		assert.equal(pendingList[0]!.toolName, "run_command");
		const denyPost = await antigravityPermissionsPostResponse(
			new Request("http://127.0.0.1:3000/api/antigravity/permissions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id: pendingList[0]!.id, decision: "deny" }),
			}),
		);
		assert.equal(denyPost.status, 200);
		const mDeny = await pDenyStream.result();
		assert.equal(mDeny.stopReason, "error");
		assert.match(mDeny.errorMessage ?? "", /run_command.*denied/);

		// 3. Allow for session unlocks repeat calls cleanly
		const pAllowStream = streamFn(
			model,
			normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "PROMPT_SESSION_ALLOW", timestamp: Date.now() }] }),
			{ sessionId: "perm-chat-allow" },
		);
		let allowPending: Array<{ id: string; toolName: string }> = [];
		for (let i = 0; i < 40; i += 1) {
			const res = await antigravityPermissionsGetResponse(new Request("http://127.0.0.1:3000/api/antigravity/permissions?chatId=perm-chat-allow"));
			allowPending = ((await res.json()) as { pending: Array<{ id: string; toolName: string }> }).pending;
			if (allowPending.length > 0) break;
			await new Promise((r) => setTimeout(r, 10));
		}
		assert.equal(allowPending.length, 1);
		assert.equal(allowPending[0]!.toolName, "write_file");
		const allowPost = await antigravityPermissionsPostResponse(
			new Request("http://127.0.0.1:3000/api/antigravity/permissions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id: allowPending[0]!.id, decision: "allow_session" }),
			}),
		);
		assert.equal(allowPost.status, 200);
		const mAllow = await pAllowStream.result();
		assert.equal(mAllow.stopReason, "stop");
		assert.equal((mAllow.content[0] as { type: "text"; text: string }).text, "Wrote files with approval.");

		// Three separate sessions created three independent AcpClients
		assert.deepEqual(createdClients, [1, 2, 3]);
		resetAcpPermissionBrokerForTests();
	});

	it("intercepts Antigravity inline quota headings as clean turn errors without persisting raw heading prose", async () => {
		assert.equal(
			detectInlineProviderErrorNotice("### ⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s."),
			"Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s.",
		);
		assert.equal(
			detectInlineProviderErrorNotice("A quota is an upper bound on how much of a resource a process may consume during an interval."),
			null,
		);

		const model: Model<Api> = {
			id: "gemini-4-argon",
			name: "Gemini 4 Argon",
			api: ANTIGRAVITY_API,
			provider: ANTIGRAVITY_PROVIDER,
			baseUrl: "",
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			reasoning: false,
			contextWindow: 128_000,
			maxTokens: 16_384,
		};

		let stopped = false;
		const streamFn = createAntigravityStreamFunction({
			createConnection: () => {
				let listener: AcpSessionListener | undefined;
				return {
					async newSession(opts) {
						listener = opts.listener;
						return { sessionId: "quota-sid" };
					},
					updateListener(_sid, patch) {
						if (listener) Object.assign(listener, patch);
					},
					async setConfig() {},
					async prompt() {
						listener?.onDelta?.("### ⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s.", false);
						return { stopReason: "end_turn" };
					},
					cancel() {},
					async closeSession() {},
					async stop() {
						stopped = true;
					},
				};
			},
		});

		const msg = await streamFn(
			model,
			normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }),
			{ sessionId: "quota-chat" },
		).result();
		assert.equal(msg.stopReason, "error");
		assert.deepEqual(msg.content, [], "quota heading text must not remain in assistant content");
		assert.equal(
			msg.errorMessage,
			"Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 23h49m27s.",
		);
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(stopped, true);
	});
});

describe("Antigravity ACP Pass-1 hardening (timeouts, send_to_user, worker handoff, UTF-8, isolation)", () => {
	const quizTool: Tool = {
		name: "quiz",
		description: "Ask a quiz question",
		parameters: Type.Object({ question: Type.String() }),
	};
	const probeDoneTool: Tool = {
		name: "probe_done",
		description: "Finish probe",
		parameters: Type.Object({ summary: Type.String() }),
	};
	const sendToUserToolDef: Tool = {
		name: "send_to_user",
		description: "Deliver message to learner",
		parameters: Type.Object({ message: Type.String() }),
	};
	const readTool: Tool = {
		name: "read",
		description: "Read file",
		parameters: Type.Object({ path: Type.String() }),
	};
	const model: Model<Api> = {
		id: "claude-sonnet-5-5",
		name: "Claude Sonnet 5.5",
		api: ANTIGRAVITY_API,
		provider: ANTIGRAVITY_PROVIDER,
		baseUrl: "",
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		reasoning: true,
		thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: null, max: null },
		contextWindow: 200_000,
		maxTokens: 65_536,
	};

	it("retires parked session on upstream MCP timeout so learner answer + sketch cold-replays without flushing stale probe_done", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		const cancelledSessions: string[] = [];
		const closedSessions: string[] = [];
		const replayedPrompts: AcpPromptBlock[][] = [];
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `timeout-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				const listener = listeners.get(sessionId)!;
				const mcp = mcpUrls.get(sessionId)!;
				replayedPrompts.push(blocks);

				if (sessionId === "timeout-sid-1") {
					// 1. Model calls `quiz` and holds open; simulate upstream 60s MCP client aborting it.
					const abort = new AbortController();
					const callPromise = fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({
							jsonrpc: "2.0",
							id: 1,
							method: "tools/call",
							params: { name: "quiz", arguments: { question: "lower_bound?" } },
						}),
						signal: abort.signal,
					}).catch(() => null);

					// Give stream.ts time to admit `quiz` and park the session.
					await new Promise((r) => setTimeout(r, 80));
					// Upstream MCP timeout aborts the open HTTP call!
					abort.abort();
					await callPromise;
					// Zombie model attempts to react with probe_done("Untested (timed out during probe)")
					await fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({
							jsonrpc: "2.0",
							id: 2,
							method: "tools/call",
							params: { name: "probe_done", arguments: { summary: "Untested (timed out during probe)" } },
						}),
					}).catch(() => null);
					return { stopReason: "cancelled" };
				}

				// Cold replay on sid-2 MUST receive the learner's submitted answer text AND sketch image!
				const hasAnswerText = blocks.some((b) => b.type === "text" && b.text.includes("returns n - 1 instead of n"));
				const hasSketchImage = blocks.some((b) => b.type === "image" && b.data === "SKETCH_BASE64");
				listener.onDelta?.(`Verified: text=${hasAnswerText} image=${hasSketchImage}`, false);
				return { stopReason: "end_turn" };
			},
			cancel(sessionId) {
				cancelledSessions.push(sessionId);
			},
			async closeSession(sessionId) {
				closedSessions.push(sessionId);
				listeners.delete(sessionId);
			},
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const user1: Message = { role: "user", content: "Probe me on binary search", timestamp: Date.now() };
		const ctx1 = normalizeContext({ systemPrompt: "Prober", messages: [user1], tools: [quizTool, probeDoneTool] });
		const msg1 = await streamFn(model, ctx1, { sessionId: "chat-timeout" }).result();
		assert.equal(msg1.stopReason, "toolUse");
		const quizCall = msg1.content.find((b) => b.type === "toolCall")!;
		assert.equal(quizCall.name, "quiz");

		// Wait until upstream abort + zombie cleanup completes.
		for (let i = 0; i < 40 && !closedSessions.includes("timeout-sid-1"); i += 1) {
			await new Promise((r) => setTimeout(r, 15));
		}
		assert.ok(cancelledSessions.includes("timeout-sid-1"), "cancelled zombie background ACP prompt");
		assert.ok(closedSessions.includes("timeout-sid-1"), "retired parked ACP session immediately on MCP cancel");

		// Learner submits their answer + Drawing Pad sketch later.
		const learnerResult: ToolResultMessage = {
			role: "toolResult",
			toolCallId: quizCall.id,
			toolName: "quiz",
			content: [
				{ type: "text", text: "Answer: It returns n - 1 instead of n when t > A[n - 1]." },
				{ type: "image", data: "SKETCH_BASE64", mimeType: "image/png" },
			],
			isError: false,
			timestamp: Date.now(),
		};
		const ctx2 = normalizeContext({
			systemPrompt: "Prober",
			messages: [user1, msg1, learnerResult],
			tools: [quizTool, probeDoneTool],
		});
		const msg2 = await streamFn(model, ctx2, { sessionId: "chat-timeout" }).result();
		assert.equal(sidCounter, 2, "must fall back to cold replay on a fresh ACP session");
		assert.equal(msg2.stopReason, "stop");
		assert.equal((msg2.content[0] as { type: "text"; text: string }).text, "Verified: text=true image=true");
	});

	it("preserves legitimate parallel tool siblings >20ms apart while still retiring if upstream emits deltas while parked", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		const cancelled: string[] = [];
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `par-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				const listener = listeners.get(sessionId)!;
				const mcp = mcpUrls.get(sessionId)!;
				const joined = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");

				if (joined === "PARALLEL_READS") {
					const call1 = fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read", arguments: { path: "a.md" } } }),
					});
					// Second parallel sibling arrives 60ms later (> BATCH_FLUSH_DELAY_MS = 20ms) while call1 is still live!
					await new Promise((r) => setTimeout(r, 60));
					const call2 = fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read", arguments: { path: "b.md" } } }),
					});
					const [r1, r2] = await Promise.all([call1, call2]);
					assert.match(await r1.text(), /content-a/);
					assert.match(await r2.text(), /content-b/);
					listener.onDelta?.("Both files read warmly.", false);
					return { stopReason: "end_turn" };
				}

				if (joined === "MOVED_ON_DELTA" && sessionId === "par-sid-2") {
					const call1 = fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "quiz", arguments: { question: "q1" } } }),
					}).catch(() => null);
					await new Promise((r) => setTimeout(r, 60));
					// Upstream starts talking while parked waiting for quiz answer -> must cancel & retire.
					listener.onDelta?.("Guessing you timed out...", true);
					await call1;
					return { stopReason: "cancelled" };
				}

				listener.onDelta?.("Cold recovery after moved-on delta.", false);
				return { stopReason: "end_turn" };
			},
			cancel(sessionId) { cancelled.push(sessionId); },
			async closeSession(sessionId) { listeners.delete(sessionId); },
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		// A. Legitimate staggered parallel calls stay warm on sid-1
		const uA: Message = { role: "user", content: "PARALLEL_READS", timestamp: Date.now() };
		const m1 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [uA], tools: [readTool] }), { sessionId: "chat-par" }).result();
		assert.equal(m1.stopReason, "toolUse");
		const c1 = m1.content.find((b) => b.type === "toolCall")!;
		// Wait past the 60ms arrival of sibling call2 before answering call1
		await new Promise((r) => setTimeout(r, 90));
		const tr1: ToolResultMessage = { role: "toolResult", toolCallId: c1.id, toolName: "read", content: [{ type: "text", text: "content-a" }], isError: false, timestamp: Date.now() };
		const m2 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [uA, m1, tr1], tools: [readTool] }), { sessionId: "chat-par" }).result();
		assert.equal(m2.stopReason, "toolUse");
		const c2 = m2.content.find((b) => b.type === "toolCall")!;
		assert.equal(sidCounter, 1, "parallel sibling preserved warm session");
		const tr2: ToolResultMessage = { role: "toolResult", toolCallId: c2.id, toolName: "read", content: [{ type: "text", text: "content-b" }], isError: false, timestamp: Date.now() };
		const m3 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [uA, m1, tr1, m2, tr2], tools: [readTool] }), { sessionId: "chat-par" }).result();
		assert.equal(sidCounter, 1);
		assert.equal((m3.content[0] as { type: "text"; text: string }).text, "Both files read warmly.");

		// B. Upstream delta while parked retires sid-2 and cold-replays on sid-3
		const uB: Message = { role: "user", content: "MOVED_ON_DELTA", timestamp: Date.now() };
		const mb1 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [uB], tools: [quizTool] }), { sessionId: "chat-moved" }).result();
		const qb1 = mb1.content.find((b) => b.type === "toolCall")!;
		await new Promise((r) => setTimeout(r, 90));
		assert.ok(cancelled.includes("par-sid-2"));
		const qtr1: ToolResultMessage = { role: "toolResult", toolCallId: qb1.id, toolName: "quiz", content: [{ type: "text", text: "my real answer" }], isError: false, timestamp: Date.now() };
		const mb2 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [uB, mb1, qtr1], tools: [quizTool] }), { sessionId: "chat-moved" }).result();
		assert.equal(sidCounter, 3);
		assert.equal((mb2.content[0] as { type: "text"; text: string }).text, "Cold recovery after moved-on delta.");
	});

	it("allows clean empty end_turn after send_to_user and never leaks shared singleton stderr into user errors", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		let sidCounter = 0;

		const sharedClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `stu-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				const mcp = mcpUrls.get(sessionId)!;
				const joined = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
				if (joined === "SEND_TO_USER_ONLY") {
					const res = await fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({
							jsonrpc: "2.0",
							id: 1,
							method: "tools/call",
							params: { name: "send_to_user", arguments: { message: "Here is your explanation." } },
						}),
					});
					await res.text();
					// Model obeys send_to_user rule: emits NO extra plain text after send_to_user!
					return { stopReason: "end_turn" };
				}
				// Silent stop on shared singleton must NOT leak other chats' stderr!
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) { listeners.delete(sessionId); },
			getRecentStderr() { return "SECRET_OTHER_CHAT_STDERR"; },
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => sharedClient });
		const u1: Message = { role: "user", content: "SEND_TO_USER_ONLY", timestamp: Date.now() };
		const ctx1 = normalizeContext({ systemPrompt: "Teacher", messages: [u1], tools: [sendToUserToolDef] });
		const m1 = await streamFn(model, ctx1, { sessionId: "chat-stu" }).result();
		assert.equal(m1.stopReason, "toolUse");
		const call = m1.content.find((b) => b.type === "toolCall")!;
		assert.equal(call.name, "send_to_user");
		const tr: ToolResultMessage = {
			role: "toolResult",
			toolCallId: call.id,
			toolName: "send_to_user",
			content: [{ type: "text", text: "Message received for display." }],
			isError: false,
			timestamp: Date.now(),
		};
		const m2 = await streamFn(model, normalizeContext({ systemPrompt: "Teacher", messages: [u1, m1, tr], tools: [sendToUserToolDef] }), { sessionId: "chat-stu" }).result();
		assert.equal(m2.stopReason, "stop", "empty end_turn after delivered send_to_user must succeed cleanly");

		// Silent stop on shared client (ownsClient = false) must not include shared stderr in errorMessage
		const mSilent = await streamFn(
			model,
			normalizeContext({ systemPrompt: "Teacher", messages: [{ role: "user", content: "SILENT", timestamp: Date.now() }] }),
			{ sessionId: "chat-silent-shared" },
		).result();
		assert.equal(mSilent.stopReason, "error");
		assert.doesNotMatch(mSilent.errorMessage ?? "", /SECRET_OTHER_CHAT_STDERR/);
	});

	it("hands parked worker continuations to WorkerRequestScope so subagent tool loops stay warm and retire on scope close", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		const closed: string[] = [];
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `worker-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId) {
				const listener = listeners.get(sessionId)!;
				const mcp = mcpUrls.get(sessionId)!;
				const res = await fetch(mcp.url, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"accept": "application/json, text/event-stream",
						[BRIDGE_TOKEN_HEADER]: mcp.token,
					},
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read", arguments: { path: "doc.md" } } }),
				});
				assert.match(await res.text(), /doc-body/);
				listener.onDelta?.("Worker done.", false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) {
				closed.push(sessionId);
				listeners.delete(sessionId);
			},
		};

		const baseStream = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const scope = createWorkerRequestScope(baseStream);
		try {
			const u1: Message = { role: "user", content: "Extract", timestamp: Date.now() };
			const m1 = await scope.streamFn(model, normalizeContext({ systemPrompt: "Extractor", messages: [u1], tools: [readTool] }), { sessionId: "worker-run-1" }).result();
			assert.equal(m1.stopReason, "toolUse");
			const call = m1.content.find((b) => b.type === "toolCall")!;
			// WorkerRequestStream aborted its per-step signal on done(toolUse), but handoff keeps worker-sid-1 alive!
			await new Promise((r) => setTimeout(r, 30));
			assert.equal(closed.length, 0, "worker handoff must keep warm ACP session alive across tool step");

			const tr: ToolResultMessage = { role: "toolResult", toolCallId: call.id, toolName: "read", content: [{ type: "text", text: "doc-body" }], isError: false, timestamp: Date.now() };
			const m2 = await scope.streamFn(model, normalizeContext({ systemPrompt: "Extractor", messages: [u1, m1, tr], tools: [readTool] }), { sessionId: "worker-run-1" }).result();
			assert.equal(sidCounter, 1, "subagent step 2 reused warm worker ACP session");
			assert.equal((m2.content[0] as { type: "text"; text: string }).text, "Worker done.");
		} finally {
			scope.close();
		}
	});

	it("retires transient parked prompt errors cleanly for cold replay, while surfacing parked protocol violations on matching config", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `err-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				const mcp = opts.mcpServers?.[0];
				if (mcp) mcpUrls.set(sessionId, { url: mcp.url, token: mcp.headers[0]!.value });
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				const listener = listeners.get(sessionId)!;
				const mcp = mcpUrls.get(sessionId)!;
				const joined = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
				if (joined === "TRANSIENT_PARKED_ERR" && sessionId === "err-sid-1") {
					void fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "quiz", arguments: { question: "q" } } }),
					}).catch(() => null);
					await new Promise((r) => setTimeout(r, 70));
					throw new Error("upstream socket reset while parked");
				}
				if (joined === "UNDECLARED_WHILE_PARKED" && sessionId === "err-sid-3") {
					void fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "quiz", arguments: { question: "q" } } }),
					}).catch(() => null);
					await new Promise((r) => setTimeout(r, 60));
					// Undeclared tool request hits bridge.onError while parked!
					await fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"accept": "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "evil_undeclared_tool", arguments: {} } }),
					}).catch(() => null);
					return { stopReason: "cancelled" };
				}
				listener.onDelta?.("Replayed cleanly after transient disconnect.", false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) { listeners.delete(sessionId); },
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });

		// 1. Transient parked error retires cleanly -> cold replay succeeds
		const u1: Message = { role: "user", content: "TRANSIENT_PARKED_ERR", timestamp: Date.now() };
		const m1 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [u1], tools: [quizTool] }), { sessionId: "chat-transient" }).result();
		const q1 = m1.content.find((b) => b.type === "toolCall")!;
		await new Promise((r) => setTimeout(r, 100));
		const tr1: ToolResultMessage = { role: "toolResult", toolCallId: q1.id, toolName: "quiz", content: [{ type: "text", text: "ans" }], isError: false, timestamp: Date.now() };
		const m2 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [u1, m1, tr1], tools: [quizTool] }), { sessionId: "chat-transient" }).result();
		assert.equal(m2.stopReason, "stop");
		assert.equal((m2.content[0] as { type: "text"; text: string }).text, "Replayed cleanly after transient disconnect.");

		// 2. Undeclared tool while parked IS surfaced on matching continuation
		const u2: Message = { role: "user", content: "UNDECLARED_WHILE_PARKED", timestamp: Date.now() };
		const m3 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [u2], tools: [quizTool] }), { sessionId: "chat-proto-err" }).result();
		const q2 = m3.content.find((b) => b.type === "toolCall")!;
		await new Promise((r) => setTimeout(r, 100));
		const tr2: ToolResultMessage = { role: "toolResult", toolCallId: q2.id, toolName: "quiz", content: [{ type: "text", text: "ans" }], isError: false, timestamp: Date.now() };
		const m4 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [u2, m3, tr2], tools: [quizTool] }), { sessionId: "chat-proto-err" }).result();
		assert.equal(m4.stopReason, "error");
		assert.match(m4.errorMessage ?? "", /evil_undeclared_tool/);
	});

	it("decodes split multi-byte UTF-8 bodies, emits progress keepalives, and returns accurate boolean from resolveToolCall", async () => {
		const bridge = await createAntigravityToolBridge([quizTool], {
			onCall: () => {},
			onError: () => {},
			progressKeepaliveMs: 25,
		});
		try {
			const token = bridge.mcpServer.headers[0]!.value;
			const mathText = "mid = ⌊(lo + hi) / 2⌋ → A[i] ≥ t";
			const payload = Buffer.from(
				JSON.stringify({
					jsonrpc: "2.0",
					id: 7,
					method: "tools/call",
					params: {
						name: "quiz",
						arguments: { question: mathText },
						_meta: { progressToken: "tok-1" },
					},
				}),
				"utf8",
			);
			// Split body directly inside the 3-byte UTF-8 sequence for `⌊` (E2 8C 8A)
			const floorOffset = payload.indexOf(Buffer.from("⌊", "utf8"));
			assert.ok(floorOffset > 0);
			const streamBody = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(payload.subarray(0, floorOffset + 1));
					setTimeout(() => {
						controller.enqueue(payload.subarray(floorOffset + 1));
						controller.close();
					}, 10);
				},
			});

			const reqPromise = fetch(bridge.mcpServer.url, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"accept": "application/json, text/event-stream",
					[BRIDGE_TOKEN_HEADER]: token,
				},
				body: streamBody,
				// @ts-expect-error Node fetch supports duplex: "half" for streaming bodies
				duplex: "half",
			});

			for (let i = 0; i < 40 && bridge.getPendingToolCalls().length === 0; i += 1) {
				await new Promise((r) => setTimeout(r, 10));
			}
			const pending = bridge.getPendingToolCalls();
			assert.equal(pending.length, 1);
			assert.equal(pending[0]!.arguments.question, mathText, "UTF-8 split across HTTP chunks preserved verbatim");
			assert.equal(bridge.hasPendingToolCall(pending[0]!), true);

			// Allow at least one progress keepalive notification to flush on SSE stream
			await new Promise((r) => setTimeout(r, 70));

			const tr: ToolResultMessage = {
				role: "toolResult",
				toolCallId: pending[0]!.id,
				toolName: "quiz",
				content: [{ type: "text", text: "Done." }],
				isError: false,
				timestamp: Date.now(),
			};
			assert.equal(bridge.resolveToolCall(pending[0]!, tr), true);
			assert.equal(bridge.hasPendingToolCall(pending[0]!), false);
			assert.equal(bridge.resolveToolCall(pending[0]!, tr), false, "second resolve returns false");

			const res = await reqPromise;
			const sseText = await res.text();
			assert.match(sseText, /notifications\/progress/);
			assert.match(sseText, /"progressToken":"tok-1"/);
			assert.match(sseText, /Done\./);
		} finally {
			await bridge.close();
		}
	});

	it("spawns AcpConnection in an isolated temp cwd with --include-default-customizations=false and decodes split UTF-8 stdout chunks", async () => {
		let spawnedArgs: readonly string[] = [];
		let spawnedCwd: string | undefined;
		const stdin = new PassThrough();
		const stdout = new PassThrough();
		const stderr = new PassThrough();
		const emitter = new EventEmitter();
		const fakeChild = Object.assign(emitter, {
			stdin,
			stdout,
			stderr,
			killed: false,
			unref() {},
			kill() {
				this.killed = true;
				emitter.emit("exit", 0, null);
				return true;
			},
		}) as unknown as ChildProcess;

		stdin.on("data", (chunk: Buffer) => {
			for (const line of chunk.toString("utf8").split("\n")) {
				if (!line.trim()) continue;
				const msg = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> };
				if (msg.method === "initialize") {
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { agentInfo: { name: "agy", version: "1.6.0" } } })}\n`);
				} else if (msg.method === "session/new") {
					assert.notEqual(msg.params?.cwd, PATHS.root, "session/new must not use repository root as cwd");
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "iso-sid-1" } })}\n`);
				} else if (msg.method === "session/prompt") {
					// Emit a notification containing `⌊(lo + hi) / 2⌋` split mid-character across two Buffers!
					const frame = Buffer.from(
						`${JSON.stringify({
							jsonrpc: "2.0",
							method: "session/update",
							params: {
								sessionId: "iso-sid-1",
								update: { sessionUpdate: "agent_message_chunk", content: { text: "⌊(lo + hi) / 2⌋" } },
							},
						})}\n`,
						"utf8",
					);
					const splitAt = frame.indexOf(Buffer.from("⌊", "utf8")) + 1;
					stdout.write(frame.subarray(0, splitAt));
					stdout.write(frame.subarray(splitAt));
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } })}\n`);
				} else if (msg.method === "session/close") {
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} })}\n`);
				}
			}
		});

		const conn = new AcpConnection({
			findBinary: () => "/fake/agy",
			spawnProcess: ((_bin: string, args: readonly string[], opts: { cwd?: string }) => {
				spawnedArgs = args;
				spawnedCwd = opts.cwd;
				return fakeChild;
			}) as unknown as typeof import("node:child_process").spawn,
		});

		let collected = "";
		try {
			const { sessionId } = await conn.newSession({
				listener: {
					bridgedToolNames: new Set(),
					onDelta: (delta) => { collected += delta; },
				},
			});
			assert.deepEqual(spawnedArgs, [...AGY_ACP_SPAWN_ARGS]);
			assert.ok(spawnedCwd && spawnedCwd !== PATHS.root, "spawned in isolated temp directory");
			await conn.prompt(sessionId, [{ type: "text", text: "hi" }]);
			assert.equal(collected, "⌊(lo + hi) / 2⌋", "split UTF-8 stdout decoded without corruption");
		} finally {
			await conn.stop();
		}
		assert.equal(fs.existsSync(spawnedCwd!), false, "isolated temp cwd cleaned up on stop");
	});

	it("respects model.thinkingLevelMap in toAcpThoughtLevel and frames multi-user warm deltas with [user] labels", async () => {
		const neonModel: Model<Api> = {
			...model,
			id: "gemini-4-neon",
			thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: null },
		};
		const nonReasoning: Model<Api> = {
			...model,
			id: "gemini-pro-orchestrator-neon",
			reasoning: false,
			thinkingLevelMap: undefined,
		};

		// model (claude-sonnet-5-5) supports only low|medium|high -> max/xhigh clamp to high
		assert.equal(toAcpThoughtLevel(model, "max"), "high");
		assert.equal(toAcpThoughtLevel(model, "xhigh"), "high");
		assert.equal(toAcpThoughtLevel(model, "minimal"), "low");
		assert.equal(toAcpThoughtLevel(model, "medium"), "medium");
		// neon supports xhigh -> max clamps to xhigh
		assert.equal(toAcpThoughtLevel(neonModel, "max"), "xhigh");
		assert.equal(toAcpThoughtLevel(neonModel, "xhigh"), "xhigh");
		// non-reasoning or undefined omits thought_level
		assert.equal(toAcpThoughtLevel(nonReasoning, "high"), undefined);
		assert.equal(toAcpThoughtLevel(model, undefined), undefined);

		// Multi-user warm delta framing preserves clean [user] separation + images
		const listeners = new Map<string, AcpSessionListener>();
		const seenPrompts: AcpPromptBlock[][] = [];
		let sidCounter = 0;
		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `delta-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				seenPrompts.push(blocks);
				listeners.get(sessionId)?.onDelta?.(`Ack #${seenPrompts.length}`, false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) { listeners.delete(sessionId); },
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const u1: Message = { role: "user", content: "Initial question", timestamp: Date.now() };
		const m1 = await streamFn(model, normalizeContext({ systemPrompt: "S", messages: [u1] }), { sessionId: "chat-delta" }).result();
		assert.equal(sidCounter, 1);

		const sideNote: Message = { role: "user", content: "Side note: checked invariant", timestamp: Date.now() };
		const followUp: Message = {
			role: "user",
			content: [
				{ type: "text", text: "Now check my sketch." },
				{ type: "image", data: "IMG_DELTA", mimeType: "image/png" },
			],
			timestamp: Date.now(),
		};
		const m2 = await streamFn(
			model,
			normalizeContext({ systemPrompt: "S", messages: [u1, m1, sideNote, followUp] }),
			{ sessionId: "chat-delta" },
		).result();
		assert.equal(sidCounter, 1, "reused warm ACP session for multi-user delta");
		assert.equal(m2.stopReason, "stop");
		assert.deepEqual(seenPrompts[1], [
			{ type: "text", text: "[user]\nSide note: checked invariant\n\n[user]\nNow check my sketch." },
			{ type: "image", data: "IMG_DELTA", mimeType: "image/png" },
		]);
	});
});
