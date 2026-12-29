/**
 * Workstream 6 Gate 1 — Antigravity ACP Usage Accounting, Compaction Immunity (`P-27`),
 * Synthetic v8 Turn 18–22 Replay, Wire Stripping & `side:*` Pool Isolation.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import {
	normalizeContext,
	type Api,
	type AssistantMessage,
	type Message,
	type Model,
	type Tool,
	type ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
	computeTurnCacheMetrics,
	estimateContextTokens,
	lastAssistantUsageIndex,
	sessionCacheHitRate,
	toLlmMessages,
	type LhMessage,
} from "../src/core/index.ts";
import { AcpConnection, type AcpSessionListener, type AcpUsageUpdate } from "../src/agent/antigravity/acp-connection.ts";
import { ANTIGRAVITY_API, ANTIGRAVITY_PROVIDER } from "../src/agent/antigravity/constants.ts";
import { BRIDGE_TOKEN_HEADER } from "../src/agent/antigravity/mcp-bridge.ts";
import {
	ANTIGRAVITY_IDLE_TIMEOUT_MS,
	ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS,
	createAntigravityStreamFunction,
	MAX_WARM_ACP_MAIN_SESSIONS,
	MAX_WARM_ACP_SIDE_SESSIONS,
	type AcpClient,
} from "../src/agent/antigravity/stream.ts";
import { SYNTH_V8_IDS, seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

const tempDirs: string[] = [];
afterEach(() => {
	while (tempDirs.length > 0) {
		fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

const AGY_MODEL: Model<Api> = {
	id: "gemini-4-neon",
	name: "Gemini 4 Neon",
	api: ANTIGRAVITY_API,
	provider: ANTIGRAVITY_PROVIDER,
	baseUrl: "",
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	reasoning: true,
	thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: null },
	contextWindow: 1_048_576,
	maxTokens: 65_536,
};

const READ_TOOL: Tool = {
	name: "read_material",
	description: "Read material",
	parameters: Type.Object({ sourceId: Type.String() }),
};

describe("WS-6 Gate 1 — Antigravity ACP Multi-Step Accounting, usage_update & Compaction Immunity (P-27)", () => {
	it("preserves honest cumulative billing usage while stamping normalized acpContextTokens & acpUsageStepSpan on 3-step ACP RPCs, and uses exact usage_update when emitted", async () => {
		const listeners = new Map<string, AcpSessionListener>();
		const mcpUrls = new Map<string, { url: string; token: string }>();
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `acct-sid-${++sidCounter}`;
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
				const text = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");

				const callMcp = async (id: number, sourceId: string) => {
					const res = await fetch(mcp.url, {
						method: "POST",
						headers: {
							"content-type": "application/json",
							accept: "application/json, text/event-stream",
							[BRIDGE_TOKEN_HEADER]: mcp.token,
						},
						body: JSON.stringify({
							jsonrpc: "2.0",
							id,
							method: "tools/call",
							params: { name: "read_material", arguments: { sourceId } },
						}),
					});
					await res.text();
				};

				if (text === "THREE_STEP_NO_USAGE_UPDATE") {
					// 2 sequential tool calls + final text = 3 internal LLM steps inside ONE open session/prompt RPC
					await callMcp(1, "src_a");
					await callMcp(2, "src_b");
					listener.onDelta?.("Synthesized answer from both sections.", false);
					// Cumulative 3-step RPC sum (~3 × 63k prompt + 2k output = 199,228)
					return {
						stopReason: "end_turn",
						usage: {
							inputTokens: 12_000,
							cachedReadTokens: 185_228,
							cachedWriteTokens: 0,
							outputTokens: 1_500,
							thoughtTokens: 500,
							totalTokens: 199_228,
						},
					};
				}

				if (text === "USAGE_UPDATE_EXACT") {
					// Emit ACP usage_update BEFORE tool admission AND before final text!
					listener.onUsageUpdate?.({ usedTokens: 61_500, contextSizeTokens: 1_048_576 });
					await callMcp(1, "src_live");
					listener.onUsageUpdate?.({ usedTokens: 63_200, contextSizeTokens: 1_048_576 });
					listener.onDelta?.("Exact usage_update reply.", false);
					return {
						stopReason: "end_turn",
						usage: {
							inputTokens: 8_000,
							cachedReadTokens: 118_000,
							cachedWriteTokens: 0,
							outputTokens: 900,
							thoughtTokens: 100,
							totalTokens: 127_000,
						},
					};
				}

				listener.onDelta?.("OK", false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) {
				listeners.delete(sessionId);
			},
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });

		// Case A: 3-step RPC without usage_update -> normalized by stepSpan=3, honest billing usage preserved!
		const u1: Message = { role: "user", content: "THREE_STEP_NO_USAGE_UPDATE", timestamp: 1 };
		const m1 = (await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [u1], tools: [READ_TOOL] }), {
			sessionId: "chat-3step",
		}).result()) as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan">;
		assert.equal(m1.stopReason, "toolUse");
		const tc1 = m1.content.find((b) => b.type === "toolCall")!;
		const tr1: ToolResultMessage = {
			role: "toolResult",
			toolCallId: tc1.id,
			toolName: "read_material",
			content: [{ type: "text", text: "Section A" }],
			isError: false,
			timestamp: 2,
		};

		const m2 = (await streamFn(
			AGY_MODEL,
			normalizeContext({ systemPrompt: "S", messages: [u1, m1, tr1], tools: [READ_TOOL] }),
			{ sessionId: "chat-3step" },
		).result()) as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan">;
		assert.equal(m2.stopReason, "toolUse");
		const tc2 = m2.content.find((b) => b.type === "toolCall")!;
		const tr2: ToolResultMessage = {
			role: "toolResult",
			toolCallId: tc2.id,
			toolName: "read_material",
			content: [{ type: "text", text: "Section B" }],
			isError: false,
			timestamp: 3,
		};

		const m3 = (await streamFn(
			AGY_MODEL,
			normalizeContext({ systemPrompt: "S", messages: [u1, m1, tr1, m2, tr2], tools: [READ_TOOL] }),
			{ sessionId: "chat-3step" },
		).result()) as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan">;

		assert.equal(m3.stopReason, "stop");
		assert.equal(sidCounter, 1, "all 3 internal steps stayed inside one ACP session");
		// Honest cumulative billing usage is NOT divided:
		assert.equal(m3.usage.totalTokens, 199_228);
		assert.equal(m3.usage.cacheRead, 185_228);
		// Single-request occupancy IS normalized:
		assert.equal(m3.acpUsageStepSpan, 3);
		assert.equal(m3.acpContextTokens, Math.round((12_000 + 185_228) / 3) + 2_000);
		assert.ok(m3.acpContextTokens! > 65_000 && m3.acpContextTokens! < 70_000);

		const historyA: LhMessage[] = [
			{ ...u1, id: "u1" },
			{ ...m1, id: "m1" },
			{ ...tr1, id: "tr1" },
			{ ...m2, id: "m2" },
			{ ...tr2, id: "tr2" },
			{ ...m3, id: "m3" },
		];
		const estA = estimateContextTokens(historyA);
		assert.equal(estA.usageTokens, m3.acpContextTokens);
		assert.ok(estA.tokens < 150_000, `expected <150k (no false compaction), got ${estA.tokens}`);

		// Wire stripping: toLlmMessages() MUST strip acpContextTokens and acpUsageStepSpan completely!
		const wire = toLlmMessages(historyA);
		for (const msg of wire) {
			assert.equal("acpContextTokens" in msg, false, "acpContextTokens must never leak to provider wire");
			assert.equal("acpUsageStepSpan" in msg, false, "acpUsageStepSpan must never leak to provider wire");
		}

		// Case B: Exact ACP `usage_update` stamps BOTH admitted tool step (even with zero billing usage) and final text step!
		const uB: Message = { role: "user", content: "USAGE_UPDATE_EXACT", timestamp: 10 };
		const mb1 = (await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [uB], tools: [READ_TOOL] }), {
			sessionId: "chat-exact",
		}).result()) as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan" | "cliContextWindow">;
		assert.equal(mb1.stopReason, "toolUse");
		assert.equal(mb1.acpContextTokens, 61_500);
		assert.equal(mb1.acpUsageStepSpan, 0);
		assert.equal(mb1.cliContextWindow, 1_048_576);
		// Even with all-zero billing usage, lastAssistantUsageIndex & estimateContextTokens anchor on acpContextTokens!
		assert.equal(lastAssistantUsageIndex([{ ...uB, id: "ub" }, { ...mb1, id: "mb1" }]), 1);
		assert.equal(estimateContextTokens([{ ...uB, id: "ub" }, { ...mb1, id: "mb1" }]).usageTokens, 61_500);

		const tcb1 = mb1.content.find((b) => b.type === "toolCall")!;
		const trb1: ToolResultMessage = {
			role: "toolResult",
			toolCallId: tcb1.id,
			toolName: "read_material",
			content: [{ type: "text", text: "Live data" }],
			isError: false,
			timestamp: 11,
		};
		const mb2 = (await streamFn(
			AGY_MODEL,
			normalizeContext({ systemPrompt: "S", messages: [uB, mb1, trb1], tools: [READ_TOOL] }),
			{ sessionId: "chat-exact" },
		).result()) as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan">;
		assert.equal(mb2.acpContextTokens, 63_200, "exact usage_update.used overrides division heuristic");
		assert.equal(mb2.usage.totalTokens, 127_000, "honest billing sum preserved");
	});

	it("AcpConnection routes session/update usage_update notifications to listener.onUsageUpdate", async () => {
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
				const msg = JSON.parse(line) as { id?: number; method?: string };
				if (msg.method === "initialize") {
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { agentInfo: { name: "agy", version: "2.0" } } })}\n`);
				} else if (msg.method === "session/new") {
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "u-sid-1" } })}\n`);
				} else if (msg.method === "session/prompt") {
					stdout.write(
						`${JSON.stringify({
							jsonrpc: "2.0",
							method: "session/update",
							params: {
								sessionId: "u-sid-1",
								update: { sessionUpdate: "usage_update", used: 54_321, size: 1_048_576 },
							},
						})}\n`,
					);
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } })}\n`);
				} else if (msg.method === "session/close") {
					stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} })}\n`);
				}
			}
		});

		const conn = new AcpConnection({
			findBinary: () => "/fake/agy",
			spawnProcess: (() => fakeChild) as unknown as typeof import("node:child_process").spawn,
		});
		const updates: AcpUsageUpdate[] = [];
		try {
			const { sessionId } = await conn.newSession({
				listener: {
					bridgedToolNames: new Set(),
					onUsageUpdate: (u) => updates.push(u),
				},
			});
			await conn.prompt(sessionId, [{ type: "text", text: "hi" }]);
			assert.deepEqual(updates, [{ usedTokens: 54_321, contextSizeTokens: 1_048_576 }]);
		} finally {
			await conn.stop();
		}
	});

	it("replays the Turn 18–22 cumulative ACP message sequence from synthetic v8 fixture chat_synth_unit31 with 0 false compaction (< 150,000)", () => {
		const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ws6-synth-p27-"));
		tempDirs.push(isoDir);
		seedSyntheticV8Fixture(isoDir);

		const db = new DatabaseSync(path.join(isoDir, "workbench.db"), { readOnly: true });
		try {
			const rows = db
				.prepare(`SELECT seq, body_json FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
				.all(SYNTH_V8_IDS.chats.unit31Lesson) as Array<{ seq: number; body_json: string }>;
			assert.ok(rows.length > 0, "Expected messages for synthetic Unit 3.1 chat");

			const allMsgs = rows.map((r) => JSON.parse(r.body_json) as LhMessage);
			// Find the historical compaction marker that falsely fired at ~199k tokens, and inspect the prefix immediately before it!
			const compactionIdx = allMsgs.findIndex(
				(m) => m.role === "custom" && m.customType === "compaction",
			);
			assert.ok(compactionIdx > 0, "Expected historical compaction marker in synthetic Unit 3.1 chat");

			const preCompaction = allMsgs.slice(0, compactionIdx);
			const estimate = estimateContextTokens(preCompaction);
			assert.ok(
				estimate.usageTokens >= 55_000 && estimate.usageTokens <= 75_000,
				`Expected normalized Turn-22 usageTokens in ~65k-70k range (not 199,228), got ${estimate.usageTokens}`,
			);
			assert.ok(
				estimate.tokens < 150_000,
				`Turn-22 context (${estimate.tokens}) must NOT falsely cross 150,000 compaction threshold`,
			);
		} finally {
			db.close();
		}
	});

	it("isolates side:* ACP pool from main Lesson eviction, auto-denies native permissions on side:*, and skips all-zero placeholder steps in cache metrics", async () => {
		assert.equal(ANTIGRAVITY_IDLE_TIMEOUT_MS, 20 * 60_000);
		assert.equal(ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS, 5 * 60_000);
		assert.equal(MAX_WARM_ACP_MAIN_SESSIONS, 4);
		assert.equal(MAX_WARM_ACP_SIDE_SESSIONS, 2);

		const listeners = new Map<string, AcpSessionListener>();
		const closed: string[] = [];
		const sidToLabel = new Map<string, string>();
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `pool-sid-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId, blocks) {
				const listener = listeners.get(sessionId)!;
				const text = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
				sidToLabel.set(sessionId, text);
				if (text === "SIDE_PERM_TEST") {
					// Tool-less side:* session MUST immediately auto-deny any unexpected native permission request!
					const resp = await listener.onPermissionRequest!({
						sessionId,
						toolCall: { name: "run_command", rawInput: { CommandLine: "ls" } },
						options: [
							{ optionId: "allow", kind: "allow_once", name: "Allow" },
							{ optionId: "deny", kind: "reject_once", name: "Deny" },
						],
					});
					assert.deepEqual(resp, { outcome: { outcome: "selected", optionId: "deny" } });
				}
				listener.onDelta?.(`Reply:${text}`, false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) {
				closed.push(sidToLabel.get(sessionId) ?? sessionId);
				listeners.delete(sessionId);
			},
		};

		const streamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		// Park 2 main Lesson sessions
		await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "MAIN_1", timestamp: 1 }] }), {
			sessionId: "main-chat-1",
		}).result();
		await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "MAIN_2", timestamp: 2 }] }), {
			sessionId: "main-chat-2",
		}).result();

		// Open 3 side:* threads (exceeds MAX_WARM_ACP_SIDE_SESSIONS = 2)
		await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "SIDE_PERM_TEST", timestamp: 3 }] }), {
			sessionId: "side:main-chat-1:t1",
		}).result();
		await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "SIDE_2", timestamp: 4 }] }), {
			sessionId: "side:main-chat-1:t2",
		}).result();
		await streamFn(AGY_MODEL, normalizeContext({ systemPrompt: "S", messages: [{ role: "user", content: "SIDE_3", timestamp: 5 }] }), {
			sessionId: "side:main-chat-1:t3",
		}).result();

		// Oldest side session evicted; NEITHER main Lesson session was evicted!
		assert.deepEqual(closed, ["SIDE_PERM_TEST"]);

		// Zero-usage placeholder steps never falsely distort cache metrics or hit rate:
		const zeroPlaceholder = {
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			cacheWrite1hTokens: 0,
			reasoningTokens: 0,
		};
		const realStep = {
			inputTokens: 2_000,
			outputTokens: 400,
			cacheReadTokens: 18_000,
			cacheWriteTokens: 0,
			cacheWrite1hTokens: 0,
			reasoningTokens: 0,
		};
		assert.equal(computeTurnCacheMetrics([zeroPlaceholder]).hitRate, null);
		assert.equal(computeTurnCacheMetrics([zeroPlaceholder, realStep]).hitRate, 0.9);
		assert.equal(
			sessionCacheHitRate({
				turns: [
					{ id: "t1", messageId: "m1", at: "", model: "antigravity:gemini-4-neon", steps: [zeroPlaceholder] },
					{ id: "t2", messageId: "m2", at: "", model: "antigravity:gemini-4-neon", steps: [realStep] },
				],
			}),
			0.9,
		);
	});
});
