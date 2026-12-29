import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase-b-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
process.env.LH_SETTINGS_FILE = path.join(root, "settings.json");

after(() => {
	try {
		fs.rmSync(root, { recursive: true, force: true });
	} catch {
		// Windows SQLite WAL handle cleanup best-effort
	}
});

describe("Phase B runtime & provider reliability invariants", () => {
	it("B1: ensureGeminiFunctionCallSignatures signs only the first unsigned model functionCall", async () => {
		const { ensureGeminiFunctionCallSignatures } = await import("../src/agent/models.ts");
		const payload = {
			contents: [
				{ role: "user", parts: [{ text: "solve it" }] },
				{
					role: "model",
					parts: [
						{ text: "thinking" },
						{ functionCall: { name: "read", args: {} } },
						{ functionCall: { name: "find", args: {} } },
					],
				},
			],
		};
		const repaired = ensureGeminiFunctionCallSignatures(payload) as typeof payload;
		assert.equal((repaired.contents[1]!.parts[1] as { thoughtSignature?: string }).thoughtSignature, "skip_thought_signature_validator");
		assert.equal((repaired.contents[1]!.parts[2] as { thoughtSignature?: string }).thoughtSignature, undefined);
		assert.equal(ensureGeminiFunctionCallSignatures(repaired), repaired);
	});

	it("B1: legacyEnvVar fallback works for Qwen Token Plan Intl via DASHSCOPE_API_KEY", async () => {
		const { providerKeyPresent } = await import("../src/server/keys.ts");
		const savedNew = process.env.QWEN_TOKEN_PLAN_INTL_API_KEY;
		const savedLegacy = process.env.DASHSCOPE_API_KEY;
		delete process.env.QWEN_TOKEN_PLAN_INTL_API_KEY;
		process.env.DASHSCOPE_API_KEY = "sk-legacy-dashscope-123456";
		try {
			assert.equal(providerKeyPresent("qwen-token-plan-intl"), true);
		} finally {
			if (savedNew === undefined) delete process.env.QWEN_TOKEN_PLAN_INTL_API_KEY;
			else process.env.QWEN_TOKEN_PLAN_INTL_API_KEY = savedNew;
			if (savedLegacy === undefined) delete process.env.DASHSCOPE_API_KEY;
			else process.env.DASHSCOPE_API_KEY = savedLegacy;
		}
	});

	it("B2: live-models preserves bundled names, paginates Anthropic, filters non-text OpenRouter, and preserves cache across consecutive errors", async () => {
		const {
			refreshLiveProviderModels,
			getLiveDiscoveredModel,
			getLiveDiscoveredModels,
			invalidateLiveModelsCache,
		} = await import("../src/server/live-models.ts");
		const { piModels } = await import("../src/agent/models.ts");
		invalidateLiveModelsCache();

		const bundledAnthropic = piModels({ syncCustom: false }).getModels("anthropic")[0]!;
		let anthropicPages = 0;
		const anthropicFetch: typeof fetch = async (input) => {
			anthropicPages++;
			const url = String(input);
			if (!url.includes("after_id=")) {
				return Response.json({
					data: [{ id: bundledAnthropic.id, display_name: bundledAnthropic.id }],
					has_more: true,
					last_id: bundledAnthropic.id,
				});
			}
			return Response.json({
				data: [{ id: "claude-synthetic-future-99", display_name: "Claude Synthetic 99" }],
				has_more: false,
			});
		};
		await refreshLiveProviderModels({
			provider: "anthropic",
			force: true,
			fetchFn: anthropicFetch,
			readKey: () => "sk-ant-test-key-0001",
		});
		assert.equal(anthropicPages, 2, "should follow has_more / after_id pagination");

		const savedAnt = process.env.ANTHROPIC_API_KEY;
		process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-0001";
		try {
			const merged = getLiveDiscoveredModel("anthropic", bundledAnthropic.id);
			assert.ok(merged);
			assert.equal(merged.name, bundledAnthropic.name, "curated bundled.name preserved when API returns raw id");
			const synth = getLiveDiscoveredModel("anthropic", "claude-synthetic-future-99");
			assert.ok(synth);
			assert.equal(synth.compat, undefined, "synthesized non-Google model must not inherit foreign compat");

			// Two consecutive transient errors must preserve cached models (never wipe to [])
			const failingFetch: typeof fetch = async () => {
				throw new Error("network blip");
			};
			await refreshLiveProviderModels({ provider: "anthropic", force: true, fetchFn: failingFetch, readKey: () => "sk-ant-test-key-0001" });
			await refreshLiveProviderModels({ provider: "anthropic", force: true, fetchFn: failingFetch, readKey: () => "sk-ant-test-key-0001" });
			assert.ok(getLiveDiscoveredModels("anthropic").length >= 2, "cached models survive consecutive transient errors");
		} finally {
			if (savedAnt === undefined) delete process.env.ANTHROPIC_API_KEY;
			else process.env.ANTHROPIC_API_KEY = savedAnt;
		}

		// OpenRouter filters out image-only output models
		const savedOr = process.env.OPENROUTER_API_KEY;
		process.env.OPENROUTER_API_KEY = "sk-or-test-filter-0001";
		try {
			await refreshLiveProviderModels({
				provider: "openrouter",
				force: true,
				readKey: () => "sk-or-test-filter-0001",
				fetchFn: async () =>
					Response.json({
						data: [
							{ id: "acme/text-chat", name: "Text Chat", architecture: { input_modalities: ["text"], output_modalities: ["text"] } },
							{ id: "acme/image-only-gen", name: "Image Gen", architecture: { input_modalities: ["text"], output_modalities: ["image"] } },
						],
					}),
			});
			assert.ok(getLiveDiscoveredModel("openrouter", "acme/text-chat"));
			assert.equal(getLiveDiscoveredModel("openrouter", "acme/image-only-gen"), undefined);
		} finally {
			if (savedOr === undefined) delete process.env.OPENROUTER_API_KEY;
			else process.env.OPENROUTER_API_KEY = savedOr;
		}
	});

	it("B2/B4: contextLimitForModel matches catalogContextLimits in O(1) and pricing does not cache misses", async () => {
		const { contextLimitForModel, catalogContextLimits } = await import("../src/server/model-catalog.ts");
		const { callCost } = await import("../src/server/pricing.ts");
		const { refreshLiveProviderModels, invalidateLiveModelsCache } = await import("../src/server/live-models.ts");

		const savedOpenAI = process.env.OPENAI_API_KEY;
		const savedOr = process.env.OPENROUTER_API_KEY;
		process.env.OPENAI_API_KEY = "sk-test-openai-limit-0001";
		process.env.OPENROUTER_API_KEY = "sk-or-test-pricing-miss-9999";
		try {
			const limits = catalogContextLimits();
			const first = limits.entries().next().value as [string, number] | undefined;
			assert.ok(first, "at least one keyed bundled model has a context limit");
			const [key, expected] = first;
			const idx = key.indexOf(":");
			assert.equal(contextLimitForModel(key.slice(0, idx), key.slice(idx + 1)), expected);

			// Pricing miss must NOT be permanently memoized
			invalidateLiveModelsCache();
			assert.equal(callCost({ inputTokens: 1_000_000, outputTokens: 0 }, "openrouter:acme/later-priced"), null);
			await refreshLiveProviderModels({
				provider: "openrouter",
				force: true,
				readKey: () => "sk-or-test-pricing-miss-9999",
				fetchFn: async () =>
					Response.json({
						data: [
							{
								id: "acme/later-priced",
								name: "Later Priced",
								pricing: { prompt: "0.000002", completion: "0.000006" },
							},
						],
					}),
			});
			const found = callCost({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, "openrouter:acme/later-priced");
			assert.equal(found, 8, "live pricing must resolve even after an earlier miss ($2 + $6 = $8)");
		} finally {
			if (savedOpenAI === undefined) delete process.env.OPENAI_API_KEY;
			else process.env.OPENAI_API_KEY = savedOpenAI;
			if (savedOr === undefined) delete process.env.OPENROUTER_API_KEY;
			else process.env.OPENROUTER_API_KEY = savedOr;
		}
	});

	it("B4: SQLite writeChatMessagesTx append-only fast path & tail-edit path keep messages and FTS5 exact", async () => {
		const { chatStore } = await import("../src/store/chats.ts");
		const chat = chatStore.createChat("Delta Test");

		const m1 = { id: "m1", role: "user" as const, content: "Explain Fourier series", timestamp: 1 };
		const m2 = {
			id: "m2",
			role: "assistant" as const,
			content: [{ type: "text" as const, text: "A Fourier series decomposes periodic signals into harmonics." }],
			provider: "openai",
			api: "openai-responses",
			model: "gpt-5",
			stopReason: "stop" as const,
			usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			timestamp: 2,
		};
		const m3 = { id: "m3", role: "user" as const, content: "What about Gibbs phenomenon?", timestamp: 3 };

		chatStore.saveMessages(chat.id, [m1, m2]);
		assert.equal(chatStore.getChat(chat.id)!.messages.length, 2);

		// Append-only delta save
		chatStore.saveMessages(chat.id, [m1, m2, m3]);
		const afterAppend = chatStore.getChat(chat.id)!;
		assert.equal(afterAppend.messages.length, 3);
		assert.equal(afterAppend.messages[2]!.id, "m3");
		assert.ok(chatStore.searchMessages!(chat.id, "Gibbs").some((hit) => hit.messageId === "m3"));

		// Tail-edit save (m3 rewritten, m1/m2 untouched)
		const m3Edited = { id: "m3", role: "user" as const, content: "What about Parseval identity?", timestamp: 4 };
		chatStore.saveMessages(chat.id, [m1, m2, m3Edited]);
		const afterEdit = chatStore.getChat(chat.id)!;
		assert.equal(afterEdit.messages.length, 3);
		assert.equal(afterEdit.messages[2]!.content, "What about Parseval identity?");
		assert.ok(chatStore.searchMessages!(chat.id, "Parseval").some((hit) => hit.messageId === "m3"));
		assert.equal(chatStore.searchMessages!(chat.id, "Gibbs").some((hit) => hit.messageId === "m3"), false);
	});

	it("B4: auto-title reads send_to_user replies, records TurnUsage, and retries after transient failure", async () => {
		const { kickAutoTitle } = await import("../src/server/auto-title.ts");
		const { chatStore } = await import("../src/store/chats.ts");
		const chat = chatStore.createChat("New session");
		const messages = [
			{ id: "u1", role: "user" as const, content: "Teach me spectral theorem for symmetric matrices", timestamp: 1 },
			{
				id: "a1",
				role: "assistant" as const,
				content: [
					{ type: "toolCall" as const, id: "tc1", name: "send_to_user", arguments: { message: "Every real symmetric matrix has an orthonormal eigenbasis." } },
				],
				provider: "claude-code",
				api: "claude-code",
				model: "sonnet",
				stopReason: "stop" as const,
				usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				timestamp: 2,
			},
		];
		chatStore.saveMessages(chat.id, messages);

		let attempts = 0;
		let capturedPrompt = "";
		const model = {
			id: "test-titler",
			name: "Test Titler",
			provider: "openai",
			api: "openai-responses",
			baseUrl: "http://127.0.0.1",
			reasoning: false,
			input: ["text"],
			contextWindow: 8000,
			maxTokens: 1000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		} as Model<Api>;
		const fakeEngine = {
			model,
			level: "off" as const,
			streamFn: (_m: Model<Api>, ctx: { messages: Array<{ role: string; content: unknown }> }) => {
				attempts++;
				const userMsg = ctx.messages.find((m) => m.role === "user");
				capturedPrompt = typeof userMsg?.content === "string" ? userMsg.content : JSON.stringify(userMsg?.content ?? "");
				const s = createAssistantMessageEventStream();
				queueMicrotask(() => {
					if (attempts === 1) {
						s.push({
							type: "error",
							reason: "error",
							error: {
								role: "assistant",
								content: [],
								api: model.api,
								provider: model.provider,
								model: model.id,
								stopReason: "error",
								errorMessage: "transient network error",
								usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
								timestamp: Date.now(),
							},
						});
						return;
					}
					const msg: AssistantMessage = {
						role: "assistant",
						content: [{ type: "text", text: "Spectral Theorem for Symmetric Matrices" }],
						api: model.api,
						provider: model.provider,
						model: model.id,
						stopReason: "stop",
						usage: { input: 42, output: 8, cacheRead: 0, cacheWrite: 0, totalTokens: 50, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						timestamp: Date.now(),
					};
					s.push({ type: "done", reason: "stop", message: msg });
				});
				return s;
			},
		};

		// First attempt fails transiently — must NOT poison done set
		kickAutoTitle(chat.id, "New session", () => ({ chatStore, engine: fakeEngine as never }));
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(attempts, 1);
		assert.match(capturedPrompt, /orthonormal eigenbasis/, "send_to_user reply must be passed into auto-title prompt");
		assert.equal(chatStore.getChat(chat.id)!.title, "New session");

		// Second attempt succeeds, renames chat, and logs TurnUsage
		kickAutoTitle(chat.id, "New session", () => ({ chatStore, engine: fakeEngine as never }));
		await new Promise((r) => setTimeout(r, 80));
		const updated = chatStore.getChat(chat.id)!;
		assert.equal(updated.title, "Spectral Theorem for Symmetric Matrices");
		assert.ok((updated.turns ?? []).some((t) => t.messageId === "auto-title" && t.steps[0]?.inputTokens === 42));
	});

	it("B5: custom-provider discoverModels reads nested limit.{context,output}", async () => {
		const { discoverModels } = await import("../src/server/custom-provider.ts");
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			Response.json({
				data: [{ id: "llama-nested", limit: { context: 65536, output: 8192 } }],
			})) as unknown as typeof fetch;
		try {
			const res = await discoverModels("http://127.0.0.1:11434/v1");
			assert.equal(res.ok, true);
			if (res.ok) {
				assert.equal(res.models[0]?.id, "llama-nested");
				assert.equal(res.models[0]?.context, 65536);
				assert.equal(res.models[0]?.maxTokens, 8192);
			}
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("B6: fs-shared **/ glob matches nested and root files without matching partial dir names", async () => {
		const { matchGlob } = await import("../src/agent/tools/fs-shared.ts");
		assert.equal(matchGlob("notes.md", "**/*.md"), true, "**/ should match zero leading dirs");
		assert.equal(matchGlob("a/b/notes.md", "**/*.md"), true, "**/ should match nested dirs");
		assert.equal(matchGlob("mynotes/a.txt", "**/notes/a.txt"), false, "**/ must respect directory boundary");
		assert.equal(matchGlob("sub/notes/a.txt", "**/notes/a.txt"), true);
	});
});
