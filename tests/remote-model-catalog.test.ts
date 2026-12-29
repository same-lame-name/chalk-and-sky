import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkedModels, refreshModelCatalog } from "../src/server/remote-model-catalog.ts";
import { POST as refreshModelsPost } from "../app/api/models/route.ts";
import { CatalogNoticeStrip, RefreshModelsButton } from "../components/settings/refresh-models-button.tsx";

const BASE_GOOGLE_ROW = {
	type: "chat" as const,
	name: "Gemini 4.5 Test",
	provider: "google",
	api: "google-generative-ai",
	baseUrl: "https://generativelanguage.googleapis.com/v1beta",
	reasoning: true,
	thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: null, max: null },
	input: ["text", "image"] as ("text" | "image")[],
	cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 },
	contextWindow: 1_000_000,
	maxTokens: 65_536,
};

const BASE_MISTRAL_ROW = {
	type: "chat" as const,
	name: "Mistral Next Test",
	provider: "mistral",
	api: "mistral-conversations",
	baseUrl: "https://api.mistral.ai",
	reasoning: false,
	input: ["text"] as ("text" | "image")[],
	cost: { input: 0.5, output: 1.5, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 128_000,
	maxTokens: 16_384,
};

describe("remote-model-catalog Pi 1.10.0 compatibility & resilience", () => {
	it("accepts Pi 1.10.0 Google and Mistral compat flags while skipping unseen rows with future flags instead of aborting the shard", () => {
		const googleModels = checkedModels("google", [
			// Valid Pi 1.10.0 row
			{
				...BASE_GOOGLE_ROW,
				id: "gemini-4.5-test",
				compat: { supportsStrictMode: true },
			},
			// Live pi.dev specimen carrying future Pi 1.11+ compat keys
			{
				...BASE_GOOGLE_ROW,
				id: "gemini-helium-test",
				name: "Gemini Helium Test",
				compat: { thinkingConfig: "level", requiresToolCallId: true, supportsStrictMode: true },
			},
			// Another valid sibling after the skipped row must still import cleanly
			{
				...BASE_GOOGLE_ROW,
				id: "gemini-4.6-test",
				name: "Gemini 4.6 Test",
			},
			// Unseen row with non-empty samplingParams fails closed without killing the shard
			{
				...BASE_GOOGLE_ROW,
				id: "gemini-sampling-test",
				samplingParams: { temperature: 0.7 },
			},
		]);

		assert.deepEqual(
			googleModels.map((m) => m.id),
			["gemini-4.5-test", "gemini-4.6-test"],
		);
		assert.deepEqual(googleModels[0]!.compat, { supportsStrictMode: true });

		const mistralModels = checkedModels("mistral", [
			{
				...BASE_MISTRAL_ROW,
				id: "mistral-next-test",
				compat: { supportsMidConvoSystemMessages: true, supportsStrictMode: true },
			},
			{
				...BASE_MISTRAL_ROW,
				id: "mistral-bad-compat-test",
				compat: { unknownMistralFlag: true },
			},
		]);
		assert.deepEqual(mistralModels.map((m) => m.id), ["mistral-next-test"]);
		assert.deepEqual(mistralModels[0]!.compat, {
			supportsMidConvoSystemMessages: true,
			supportsStrictMode: true,
		});
	});

	it("rejects malformed shard envelopes without silently returning empty", async (t) => {
		const prev = process.env.GEMINI_API_KEY;
		process.env.GEMINI_API_KEY = "synthetic-gemini-key";
		t.after(() => {
			if (prev === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prev;
		});
		t.mock.method(globalThis, "fetch", async () => Response.json({ invalid: "not-a-model-array" }));
		await assert.rejects(() => refreshModelCatalog(), /Invalid pi\.dev catalog/);
	});

	it("POST /api/models degrades gracefully to 200 with remoteWarning when pi.dev is unreachable", async (t) => {
		const prev = process.env.GEMINI_API_KEY;
		process.env.GEMINI_API_KEY = "synthetic-gemini-key";
		t.after(() => {
			if (prev === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prev;
		});
		t.mock.method(globalThis, "fetch", async (input: unknown) => {
			const url = String(input);
			if (url.includes("pi.dev")) {
				return new Response("upstream error", { status: 503 });
			}
			return Response.json({ models: [] });
		});

		const res = await refreshModelsPost();
		assert.equal(res.status, 200);
		const body = (await res.json()) as {
			outcome: string;
			remoteWarning?: string;
			catalog?: { models: unknown[] };
		};
		assert.equal(body.outcome, "unchanged");
		assert.ok(body.remoteWarning && body.remoteWarning.includes("pi.dev"));
		assert.ok(body.catalog && Array.isArray(body.catalog.models));
	});

	it("RefreshModelsButton includes distinct 'Models updated' and 'Up to date' states and CatalogNoticeStrip uses calm raised Chalk & Sky chrome", () => {
		const btnHtml = renderToStaticMarkup(
			React.createElement(RefreshModelsButton, {
				refreshing: false,
				outcome: "unchanged",
				onRefresh: () => {},
				testId: "rm-btn",
			}),
		);
		assert.ok(btnHtml.includes("Refresh models"));
		assert.ok(btnHtml.includes("Refreshing…"));
		assert.ok(btnHtml.includes("Models updated"));
		assert.ok(btnHtml.includes("Up to date"));

		const stripHtml = renderToStaticMarkup(
			React.createElement(CatalogNoticeStrip, {
				tone: "error",
				testId: "notice-err",
				children: React.createElement("span", null, "Model catalog could not be loaded."),
			}),
		);
		assert.ok(stripHtml.includes('data-testid="notice-err"'));
		assert.ok(stripHtml.includes('role="alert"'));
		assert.ok(stripHtml.includes("bg-[var(--board-raised)]"));
		assert.ok(!stripHtml.includes("underline"), "no raw underlined inline retry links");
	});
});
