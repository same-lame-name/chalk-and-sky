import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import type { AssistantMessage, Message, Tool } from "@earendil-works/pi-ai";
import { resolveClaudeInstallation } from "../src/agent/claude-code/installation.ts";
import { toClaudeInput } from "../src/agent/claude-code/transcript.ts";
import { toClaudeArgs } from "../src/agent/claude-code/stream.ts";
import { assertConfirmedAntigravityModel } from "../src/agent/antigravity/acp-connection.ts";
import { appendAcpToolOrientation } from "../src/agent/antigravity/stream.ts";
import { practiceTools } from "../src/agent/tools/practice.ts";
import { formatConnectFailures } from "../app/api/stt/token/route.ts";
import { collectSavedDispatchOutcomes } from "../components/jobs-context.ts";
import type { LhViewMessage } from "../src/core/view.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

const QUIZ_TOOL: Tool = {
	name: "quiz",
	description: "Ask a quiz question",
	parameters: { type: "object", properties: {} },
};

describe("Phase U-2: Provider Fleet, Dictation, Practice show_image & DispatchCard Hardening", () => {
	it("U-2.1: Claude Code selects first candidate meeting minimum version, pins --permission-mode default, and replays harness tools with mcp__ names", async () => {
		const resolution = await resolveClaudeInstallation(
			() => ["/old/claude", "/broken/claude", "/good/claude"],
			async (bin) => {
				if (bin === "/old/claude") return "2.1.100 (Claude Code)";
				if (bin === "/broken/claude") throw new Error("ENOENT");
				return "2.1.310 (Claude Code)";
			},
		);
		assert.equal(resolution.binary, "/good/claude");
		assert.equal(resolution.status.state, "meets-minimum");
		assert.equal(resolution.status.version, "2.1.310");

		const args = toClaudeArgs({
			model: "opus",
			effort: "medium",
			systemPromptFile: "/tmp/sys.txt",
			mcpConfigFile: "/tmp/mcp.json",
			allowedTools: ["mcp__learnharness__quiz"],
		});
		const pmIdx = args.indexOf("--permission-mode");
		assert.ok(pmIdx >= 0 && args[pmIdx + 1] === "default", "toClaudeArgs must pin --permission-mode default");

		const claudeAssistant: AssistantMessage = {
			role: "assistant",
			api: "claude-code-cli",
			provider: "claude-code",
			model: "opus",
			content: [{ type: "toolCall", id: "tc_1", name: "quiz", arguments: { q: "2+2?" } }],
			usage: {
				input: 10,
				output: 10,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 20,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "toolUse",
			timestamp: 1,
		};
		const messages: Message[] = [
			{ role: "system", content: "sys", toolsAdded: [QUIZ_TOOL], timestamp: 0 },
			{ role: "user", content: "hi", timestamp: 0 },
			claudeAssistant,
			{ role: "toolResult", toolCallId: "tc_1", toolName: "quiz", content: [{ type: "text", text: "4" }], isError: false, timestamp: 2 },
		];
		const input = toClaudeInput(messages);
		const text = input.userContent.map((b) => (b.type === "text" ? b.text : "")).join("\n");
		assert.ok(text.includes("[tool call mcp__learnharness__quiz]"), "replayed Claude tool call uses MCP name");
		assert.ok(text.includes("[tool result mcp__learnharness__quiz]"), "replayed Claude tool result uses MCP name");
	});

	it("U-2.2: Antigravity rejects silent model drift, guides toward Chalk & Sky file tools, and keeps stream.ts modular (<800 LOC)", () => {
		// Matching or absent active model passes
		assert.doesNotThrow(() =>
			assertConfirmedAntigravityModel(
				{ configOptions: [{ id: "model", currentValue: "gemini-3-pro" }] },
				"gemini-3-pro",
			),
		);
		assert.doesNotThrow(() => assertConfirmedAntigravityModel({}, "gemini-3-pro"));

		// Mismatched model in configOptions or legacy models.currentModelId rejects
		assert.throws(
			() =>
				assertConfirmedAntigravityModel(
					{ configOptions: [{ id: "model", currentValue: "gemini-2-flash" }] },
					"gemini-3-pro",
				),
			/did not confirm the selected model/,
		);
		assert.throws(
			() =>
				assertConfirmedAntigravityModel(
					{ models: { currentModelId: "gemini-2-flash" } },
					"gemini-3-pro",
				),
			/did not confirm the selected model/,
		);

		const oriented = appendAcpToolOrientation("Base prompt", [
			{ name: "read", description: "read", parameters: { type: "object", properties: {} } },
			{ name: "pdf", description: "pdf", parameters: { type: "object", properties: {} } },
		]);
		assert.ok(oriented.includes("Chalk & Sky's bridged file tools (read, pdf)"));

		const streamLoc = fs.readFileSync(path.join(ROOT, "src/agent/antigravity/stream.ts"), "utf8").split(/\r?\n/).length;
		assert.ok(streamLoc < 800, `expected split antigravity/stream.ts to stay < 800 LOC, got ${streamLoc}`);
	});

	it("U-2.3: Deepgram connect failure formatting bounds recognized network errors and instrumentation sets Happy Eyeballs timeout", () => {
		const agg = new AggregateError([
			{ code: "ENETUNREACH", address: "2606:4700::1", port: 443 },
			{ code: "ETIMEDOUT", address: "104.18.1.2", port: 443 },
			{ code: "UNKNOWN_PRIVATE", address: "secret-host", port: 443 },
			{ code: "ENOTFOUND", hostname: "api.deepgram.com" },
		]);
		assert.deepEqual(formatConnectFailures(agg), [
			"ENETUNREACH [2606:4700::1]:443",
			"ETIMEDOUT 104.18.1.2:443",
			"ENOTFOUND api.deepgram.com",
		]);

		const instSrc = fs.readFileSync(path.join(ROOT, "instrumentation.ts"), "utf8");
		assert.ok(instSrc.includes("setDefaultAutoSelectFamilyAttemptTimeout(2000)"));
	});

	it("U-2.4: Practice registers show_image when saveImageSnapshot is present, and SavedDispatchReturnsContext settles missing-job dispatches", () => {
		const withoutSnapshots = practiceTools({
			chatId: "chat_1",
			chatStore: { getChat: () => null },
		});
		assert.equal("show_image" in withoutSnapshots, false);

		const withSnapshots = practiceTools({
			chatId: "chat_1",
			chatStore: {
				getChat: () => null,
				saveImageSnapshot: () => {},
			},
		});
		assert.equal("show_image" in withSnapshots, true);

		const messages: LhViewMessage[] = [
			{
				id: "m_done",
				role: "user",
				metadata: { subagentResult: { toolCallId: "tc_done", kind: "research" } },
				parts: [{ type: "data-subagent-artifact", data: { kind: "research", result: { ok: true } } }],
			},
			{
				id: "m_abort",
				role: "user",
				metadata: { subagentResult: { toolCallId: "tc_abort", kind: "pdf" } },
				parts: [{ type: "data-subagent-aborted", data: { aborted: true } }],
			},
			{
				id: "m_fail",
				role: "user",
				metadata: { subagentResult: { toolCallId: "tc_fail", kind: "visual" } },
				parts: [{ type: "data-subagent-aborted", data: { failure: "delivery failed" } }],
			},
		];
		const outcomes = collectSavedDispatchOutcomes(messages);
		assert.equal(outcomes.get("tc_done"), "done");
		assert.equal(outcomes.get("tc_abort"), "aborted");
		assert.equal(outcomes.get("tc_fail"), "error");
	});
});
