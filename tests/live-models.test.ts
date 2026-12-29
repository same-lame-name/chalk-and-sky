import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import {
	getLiveDiscoveredModel,
	getLiveDiscoveredModels,
	getLiveDiscoveryErrors,
	invalidateLiveModelsCache,
	isUnpricedLiveModel,
	LIVE_MODELS_TTL_MS,
	refreshLiveProviderModels,
	verifyProviderApiKey,
} from "../src/server/live-models.ts";
import { cleanGeneratedTitle } from "../src/server/auto-title.ts";

afterEach(() => {
	invalidateLiveModelsCache();
	delete process.env.OPENAI_API_KEY;
	delete process.env.GEMINI_API_KEY;
});

test("discovers new OpenAI and Google models with TTL caching and force refresh", async () => {
	process.env.OPENAI_API_KEY = "sk-test-openai-live-1234";
	process.env.GEMINI_API_KEY = "AIza-test-google-live-5678";
	let calls = 0;
	let clock = 1_000_000;
	const fetchFn: typeof fetch = async (input) => {
		calls++;
		const url = String(input);
		if (url.includes("api.openai.com")) {
			return Response.json({
				data: [
					{ id: "gpt-9-turbo-preview" },
					{ id: "text-embedding-3-large" },
					{ id: "whisper-1" },
				],
			});
		}
		if (url.includes("generativelanguage.googleapis.com")) {
			return Response.json({
				models: [
					{
						name: "models/gemini-4.0-pro",
						displayName: "Gemini 4.0 Pro",
						inputTokenLimit: 2_000_000,
						outputTokenLimit: 65_536,
						supportedGenerationMethods: ["generateContent"],
					},
					{
						name: "models/text-embedding-004",
						supportedGenerationMethods: ["embedContent"],
					},
				],
			});
		}
		return new Response("not found", { status: 404 });
	};

	const envKeys: Record<string, string> = {
		OPENAI_API_KEY: "sk-test-openai-live-1234",
		GEMINI_API_KEY: "AIza-test-google-live-5678",
	};
	const readKey = (v: string) => envKeys[v];
	await refreshLiveProviderModels({ fetchFn, now: () => clock, readKey });
	assert.equal(calls, 2);
	const openaiNew = getLiveDiscoveredModels("openai");
	assert.deepEqual(openaiNew.map((m) => m.id), ["gpt-9-turbo-preview"]);
	const googleNew = getLiveDiscoveredModel("google", "gemini-4.0-pro");
	assert.ok(googleNew);
	assert.equal(googleNew.contextWindow, 2_000_000);
	assert.deepEqual(googleNew.input, ["text", "image"]);

	// Within TTL: no extra network calls.
	clock += LIVE_MODELS_TTL_MS - 1_000;
	await refreshLiveProviderModels({ fetchFn, now: () => clock, readKey });
	assert.equal(calls, 2);

	// Force refresh bypasses TTL for openai and resets openai's timestamp.
	await refreshLiveProviderModels({ provider: "openai", force: true, fetchFn, now: () => clock, readKey });
	assert.equal(calls, 3);

	// 2s later: google's original TTL expired, openai's refreshed TTL is still warm.
	clock += 2_000;
	await refreshLiveProviderModels({ fetchFn, now: () => clock, readKey });
	assert.equal(calls, 4);

	// After a full TTL window, both refresh again.
	clock += LIVE_MODELS_TTL_MS;
	await refreshLiveProviderModels({ fetchFn, now: () => clock, readKey });
	assert.equal(calls, 6);
});

test("network failure degrades gracefully without throwing", async () => {
	process.env.OPENAI_API_KEY = "sk-test-offline-9999";
	await refreshLiveProviderModels({
		provider: "openai",
		fetchFn: async () => { throw new Error("offline"); },
	});
	assert.deepEqual(getLiveDiscoveredModels("openai"), []);
});

test("Google hydrogen, neon, and API thinking-flagged models expose thinking levels", async () => {
	process.env.GEMINI_API_KEY = "AIza-test-google-thinking-4242";
	const fetchFn: typeof fetch = async () =>
		Response.json({
			models: [
				{
					name: "models/gemini-4-hydrogen",
					displayName: "Gemini 4 Hydrogen",
					supportedGenerationMethods: ["generateContent"],
					thinking: true,
				},
				{
					name: "models/gemini-4-neon",
					displayName: "Gemini 4 Neon",
					supportedGenerationMethods: ["generateContent"],
				},
				{
					name: "models/gemini-future-thinking-exp",
					displayName: "Gemini Future Thinking",
					supportedGenerationMethods: ["generateContent"],
					thinking: true,
				},
				{
					name: "models/gemini-2.0-flash-legacy",
					displayName: "Gemini 2.0 Flash Legacy",
					supportedGenerationMethods: ["generateContent"],
				},
			],
		});

	await refreshLiveProviderModels({ provider: "google", force: true, fetchFn });

	const hydrogen = getLiveDiscoveredModel("google", "gemini-4-hydrogen");
	assert.ok(hydrogen, "gemini-4-hydrogen should be discovered");
	assert.equal(hydrogen.reasoning, true);
	const hLevels = getSupportedThinkingLevels(hydrogen);
	assert.ok(hLevels.includes("low") && hLevels.includes("medium") && hLevels.includes("high"), `unexpected hydrogen levels: ${hLevels}`);

	const neon = getLiveDiscoveredModel("google", "gemini-4-neon");
	assert.ok(neon, "gemini-4-neon should be discovered");
	assert.equal(neon.reasoning, true);
	const nLevels = getSupportedThinkingLevels(neon);
	assert.ok(nLevels.includes("low") && nLevels.includes("medium") && nLevels.includes("high"), `unexpected neon levels: ${nLevels}`);

	const future = getLiveDiscoveredModel("google", "gemini-future-thinking-exp");
	assert.ok(future);
	assert.equal(future.reasoning, true);
	assert.ok(getSupportedThinkingLevels(future).includes("high"));

	const legacy = getLiveDiscoveredModel("google", "gemini-2.0-flash-legacy");
	assert.ok(legacy);
	assert.equal(legacy.reasoning, false);
	assert.deepEqual(getSupportedThinkingLevels(legacy), ["off"]);
	// Unbundled Google models without API pricing must be marked unpriced (never fake $0).
	assert.equal(isUnpricedLiveModel(future), true);
});

test("OpenRouter real pricing is parsed, Google paginates nextPageToken, and auto-title sanitizes output", async () => {
	process.env.OPENROUTER_API_KEY = "sk-or-test-pricing-1111";
	process.env.GEMINI_API_KEY = "AIza-test-google-pages-2222";
	const fetchFn: typeof fetch = async (input) => {
		const url = String(input);
		if (url.includes("openrouter.ai")) {
			return Response.json({
				data: [
					{
						id: "acme/live-priced-model",
						name: "Acme Live Priced",
						context_length: 128_000,
						supported_parameters: ["reasoning"],
						pricing: { prompt: "0.0000025", completion: "0.00001" },
					},
				],
			});
		}
		if (url.includes("pageToken=page2")) {
			return Response.json({
				models: [
					{
						name: "models/gemini-4-page2-model",
						displayName: "Gemini 4 Page 2",
						supportedGenerationMethods: ["generateContent"],
						thinking: true,
					},
				],
			});
		}
		return Response.json({
			nextPageToken: "page2",
			models: [
				{
					name: "models/gemini-4-page1-model",
					displayName: "Gemini 4 Page 1",
					supportedGenerationMethods: ["generateContent"],
					thinking: true,
				},
			],
		});
	};

	await refreshLiveProviderModels({ force: true, fetchFn });
	delete process.env.OPENROUTER_API_KEY;
	// Re-set to read cached OpenRouter model
	process.env.OPENROUTER_API_KEY = "sk-or-test-pricing-1111";
	const priced = getLiveDiscoveredModel("openrouter", "acme/live-priced-model");
	assert.ok(priced);
	assert.equal(isUnpricedLiveModel(priced), false);
	assert.equal(priced.cost.input, 2.5);
	assert.equal(priced.cost.output, 10);

	const p1 = getLiveDiscoveredModel("google", "gemini-4-page1-model");
	const p2 = getLiveDiscoveredModel("google", "gemini-4-page2-model");
	assert.ok(p1 && p2, "Google pagination should discover models from both pages");
	delete process.env.OPENROUTER_API_KEY;

	assert.equal(cleanGeneratedTitle('"Lesson: Relative Velocity & Acceleration."'), "Relative Velocity & Acceleration");
	assert.equal(cleanGeneratedTitle("  Codeforces 1920C — Partitioning\nExtra line  "), "Codeforces 1920C — Partitioning");
	assert.equal(cleanGeneratedTitle(""), null);
});

test("discovers non-gemini-prefixed Google models (hydrogen/neon) and surfaces 401 key errors", async () => {
	process.env.GEMINI_API_KEY = "AIza-hydrogen-key";
	process.env.OPENAI_API_KEY = "sk-bad-key";
	const fetchFn: typeof fetch = async (input) => {
		const url = String(input);
		if (url.includes("generativelanguage.googleapis.com")) {
			return Response.json({
				models: [
					{
						name: "models/hydrogen",
						displayName: "Gemini Hydrogen",
						supportedGenerationMethods: ["generateContent"],
						inputTokenLimit: 1_000_000,
						outputTokenLimit: 65_536,
						thinking: true,
					},
					{
						name: "models/text-embedding-004",
						displayName: "Embedding",
						supportedGenerationMethods: ["embedContent"],
					},
				],
			});
		}
		if (url.includes("api.openai.com")) {
			return new Response(JSON.stringify({ error: { message: "Invalid API key" } }), { status: 401 });
		}
		return new Response("not found", { status: 404 });
	};
	const readKey = (envVar: string) =>
		envVar === "GEMINI_API_KEY" ? "AIza-hydrogen-key" : envVar === "OPENAI_API_KEY" ? "sk-bad-key" : undefined;

	await refreshLiveProviderModels({ force: true, fetchFn, readKey });

	const hydrogen = getLiveDiscoveredModel("google", "hydrogen");
	assert.ok(hydrogen, "non-gemini-prefixed Google generateContent model (hydrogen) must be discovered");
	assert.equal(hydrogen.reasoning, true);
	assert.ok(getSupportedThinkingLevels(hydrogen).includes("high"));
	assert.equal(getLiveDiscoveredModel("google", "text-embedding-004"), undefined);

	const errors = getLiveDiscoveryErrors();
	assert.match(errors.openai ?? "", /rejected your API key/i);
	assert.equal(errors.google, undefined);
});

test("verifyProviderApiKey rejects Google HTTP 400 API_KEY_INVALID and passes transient offline errors", async () => {
	const googleBad = await verifyProviderApiKey("GEMINI_API_KEY", "AIza-invalid-key-0000", async () =>
		new Response(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } }), { status: 400 }),
	);
	assert.equal(googleBad.ok, false);
	if (!googleBad.ok) assert.match(googleBad.error, /Google rejected this API key/i);

	const offlinePass = await verifyProviderApiKey("GEMINI_API_KEY", "AIza-offline-key-0000", async () => {
		throw new TypeError("fetch failed");
	});
	assert.equal(offlinePass.ok, true);
});
