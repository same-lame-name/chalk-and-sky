import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxThinking } from "@earendil-works/pi-ai";
import { externalCliEnv } from "../src/core/auth-env.ts";
import { serializeForSummary } from "../src/core/compaction.ts";
import { computeSketchLayout } from "../components/sketch-map.tsx";
import { needsContinuation, probeHandoffOwed, type LhMessage } from "../src/core/native-messages.ts";
import { messageMarkdown } from "../src/core/session-markdown.ts";
import { isProviderKeyRefusal, providerKeyMissing } from "../src/core/settings.ts";
import { toBlobs } from "../components/activity-dock.tsx";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase-a-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");

after(() => {
	try {
		fs.rmSync(root, { recursive: true, force: true });
	} catch {
		// Windows SQLite WAL handle cleanup
	}
});

describe("Phase A — Security, Data Safety & P0 Crash Shields", () => {
	it("A1: externalCliEnv strips LH_DESKTOP_API_SECRET and LH_DESKTOP_SERVER", () => {
		const env = externalCliEnv({
			NODE_ENV: "test",
			PATH: "/usr/bin",
			LH_DESKTOP_API_SECRET: "super-secret-token",
			LH_DESKTOP_SERVER: "http://127.0.0.1:4321",
			SAFE_VAR: "keep-me",
		});
		assert.equal(env.LH_DESKTOP_API_SECRET, undefined);
		assert.equal(env.LH_DESKTOP_SERVER, undefined);
		assert.equal(env.SAFE_VAR, "keep-me");
	});

	it("A3 (#851): corrupt auth.json rejects writes with AuthStorageError and preserves file bytes", async () => {
		const broken = "{ not valid json — hand edit typo";
		fs.writeFileSync(process.env.LH_AUTH_FILE!, broken, "utf8");
		const { AuthStorageError, authStore } = await import("../src/store/auth.ts");
		assert.deepEqual(authStore.authVars(), {});
		assert.throws(() => authStore.setAuthVar("OPENAI_API_KEY", "sk-test-1234567890"), AuthStorageError);
		assert.throws(() => authStore.deleteAuthVar("OPENAI_API_KEY"), AuthStorageError);
		assert.equal(fs.readFileSync(process.env.LH_AUTH_FILE!, "utf8"), broken);
	});

	it("A4 (#1004): serializeForSummary handles multipart user messages with images without crashing", () => {
		const messages: LhMessage[] = [
			{
				id: "u1",
				role: "user",
				content: [
					{ type: "text", text: "Look at this diagram:" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
				],
				timestamp: 1,
			},
		];
		const out = serializeForSummary(messages);
		assert.match(out, /\[LEARNER\] Look at this diagram:/);
		assert.match(out, /\[Learner sketch\/image #1 \(image\/png\)\]/);
	});

	it("A4 (#845): computeSketchLayout handles Object.prototype property names as node IDs", () => {
		const layout = computeSketchLayout(
			[
				{ id: "constructor", label: "Constructor", emphasis: "current" },
				{ id: "toString", label: "toString", emphasis: "upcoming" },
				{ id: "__proto__", label: "Proto", emphasis: "visited" },
			],
			[
				{ from: "constructor", to: "toString" },
				{ from: "toString", to: "__proto__" },
			],
		);
		assert.ok(layout.width > 0 && layout.height > 0);
		assert.equal(typeof layout.x.get("constructor"), "number");
		assert.equal(typeof layout.x.get("toString"), "number");
		assert.equal(typeof layout.x.get("__proto__"), "number");
		assert.ok((layout.edgePts.get("constructor->toString")?.length ?? 0) >= 2);
	});

	it("A4 (#1021/#1133): clean probe_done tail owes handoff and suppresses client continuation", () => {
		const messages: LhMessage[] = [
			{
				id: "a1",
				role: "assistant",
				api: "faux",
				provider: "faux",
				model: "faux",
				content: [{ type: "toolCall", id: "call_pd", name: "probe_done", arguments: { assessment: { strands: [{ strand: "limits", assessment: "solid" }] } } }],
				usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 1,
			},
			{
				id: "tr1",
				role: "toolResult",
				toolCallId: "call_pd",
				toolName: "probe_done",
				content: [{ type: "text", text: "Assessment recorded" }],
				details: { ok: true },
				isError: false,
				timestamp: 2,
			},
		];
		assert.equal(probeHandoffOwed(messages), true);
		assert.equal(needsContinuation(messages), false);
	});

	it("A4 (#972): empty length-truncated assistant response converts into retryable error", async () => {
		const { createProberAgent } = await import("../src/agent/teacher-agent.ts");
		const faux = createFauxCore({});
		faux.setResponses([
			fauxAssistantMessage([fauxThinking("spent entire output budget thinking...")], { stopReason: "length" }),
		]);
		const agent = createProberAgent(
			{
				chatId: "chat_empty_len",
				chatStore: { getChat: () => null } as never,
				jobStore: {} as never,
				spawn: () => undefined,
				deliver: () => undefined,
			},
			{
				engine: { model: faux.getModel(), streamFn: faux.streamSimple, level: "low" },
				tools: {},
			},
		);
		await agent.prompt("Explain eigenvalues");
		const last = agent.state.messages.at(-1);
		assert.equal(last?.role, "assistant");
		if (last?.role === "assistant") {
			assert.equal(last.stopReason, "error");
			assert.match(last.errorMessage ?? "", /hit an output limit/i);
		}
	});

	it("A5 (#1125): messageMarkdown formats ask_user_question option objects without [object Object]", () => {
		const msg: LhMessage = {
			id: "m1",
			role: "toolResult",
			toolCallId: "c1",
			toolName: "ask_user_question",
			content: [{ type: "text", text: "{}" }],
			details: {
				questionText: "Which theorem applies?",
				answers: [
					{ label: "Bolzano-Weierstrass", value: "bw", index: 0 },
					{ label: "Heine-Borel", value: "hb", index: 1 },
				],
			},
			isError: false,
			timestamp: 1,
		};
		const md = messageMarkdown(msg, "m1", false);
		assert.ok(md);
		assert.match(md, /Bolzano-Weierstrass, Heine-Borel/);
		assert.doesNotMatch(md, /\[object Object\]/);
	});

	it("A5 (#1047): notes extraction blobs carry no sessionId, chat blobs do", () => {
		const blobs = toBlobs({
			jobs: [],
			extractions: [
				{ id: "src_abc", chatId: "src_abc", title: "notes.md", phase: "extracting", startedAt: 10 },
				{ id: "chat_1", chatId: "chat_1", sessionId: "chat_1", title: "Calculus", phase: "auditing", startedAt: 20 },
			],
		});
		assert.equal(blobs[0]?.sessionId, undefined);
		assert.equal(blobs[1]?.sessionId, "chat_1");
	});

	it("A5 (#1128): providerKeyMissing directs users to Settings → Providers and matches both current & legacy copy", () => {
		const env = providerKeyMissing("openrouter", ["strong"]);
		assert.match(env.error, /Settings → Providers$/);
		assert.equal(isProviderKeyRefusal(env.error), true);
		assert.equal(isProviderKeyRefusal("No OpenRouter key is set — add one in Settings → Keys"), true);
	});
});
