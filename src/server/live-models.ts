/**
 * Centralized live provider model & capability discovery with TTL caching.
 *
 * Fetches `/models` for connected API-key providers (OpenAI, Anthropic, Google,
 * OpenRouter, plus OpenAI-compatible providers like Groq, xAI, Mistral,
 * DeepSeek, Cerebras, Together, Fireworks) on demand with a 10-minute TTL
 * (bypassable with `{ force: true }`) and short 15-second error backoff so
 * transient network hiccups never poison discovery for 10 minutes.
 *
 * Live metadata merges OVER bundled `pi-ai` entries (preserving offline
 * bundled models as fallback), parses real pricing when the provider API
 * returns it (e.g. OpenRouter), and marks unpriced live-only models so the UI
 * never fabricates `$0.00` rates.
 */

import type { Api, Model } from "@earendil-works/pi-ai";
import { piModels } from "../agent/models.ts";
import { readBoundedJson } from "./custom-provider-body.ts";
import { keyValue } from "./keys.ts";

export const LIVE_MODELS_TTL_MS = 10 * 60_000;
const ERROR_BACKOFF_MS = 15_000;
const FETCH_TIMEOUT_MS = 10_000;
const GOOGLE_MAX_PAGES = 5;
const ANTHROPIC_MAX_PAGES = 5;
const MAX_MODELS_RESPONSE_BYTES = 4 * 1024 * 1024;

interface DiscoveredEntry {
	id: string;
	name?: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	input?: ("text" | "image")[];
	cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

interface ProviderLiveCache {
	keyFingerprint: string;
	fetchedAt: number;
	isError?: boolean;
	errorMessage?: string;
	models: Model<Api>[];
	inFlight?: Promise<void>;
}

const gLive = globalThis as typeof globalThis & {
	__lhLiveModelCaches?: Map<string, ProviderLiveCache>;
	__lhUnpricedLiveModels?: WeakSet<Model<Api>>;
	__lhUnknownModalityLiveModels?: WeakSet<Model<Api>>;
};

function caches(): Map<string, ProviderLiveCache> {
	return (gLive.__lhLiveModelCaches ??= new Map());
}

function unpricedSet(): WeakSet<Model<Api>> {
	return (gLive.__lhUnpricedLiveModels ??= new WeakSet());
}

function unknownModalitySet(): WeakSet<Model<Api>> {
	return (gLive.__lhUnknownModalityLiveModels ??= new WeakSet());
}

/** True when a live-discovered model had no real pricing reported by its provider API. */
export function isUnpricedLiveModel(model: Model<Api>): boolean {
	return unpricedSet().has(model);
}

/** True when a live-discovered model came from a provider `/models` API without input modality metadata. */
export function hasUnknownLiveModality(model: Model<Api>): boolean {
	return unknownModalitySet().has(model);
}

const PROVIDER_ENV_VARS: Readonly<Record<string, string>> = {
	openai: "OPENAI_API_KEY",
	anthropic: "ANTHROPIC_API_KEY",
	google: "GEMINI_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
	groq: "GROQ_API_KEY",
	xai: "XAI_API_KEY",
	mistral: "MISTRAL_API_KEY",
	deepseek: "DEEPSEEK_API_KEY",
	cerebras: "CEREBRAS_API_KEY",
	together: "TOGETHER_API_KEY",
	fireworks: "FIREWORKS_API_KEY",
};

const OPENAI_COMPAT_URLS: Readonly<Record<string, string>> = {
	openai: "https://api.openai.com/v1/models",
	groq: "https://api.groq.com/openai/v1/models",
	xai: "https://api.x.ai/v1/models",
	mistral: "https://api.mistral.ai/v1/models",
	deepseek: "https://api.deepseek.com/v1/models",
	cerebras: "https://api.cerebras.ai/v1/models",
	together: "https://api.together.xyz/v1/models",
	fireworks: "https://api.fireworks.ai/inference/v1/models",
};

function keyFingerprint(key: string): string {
	return `${key.length}:${key.slice(0, 4)}:${key.slice(-4)}`;
}

function isChatModelId(_provider: string, id: string): boolean {
	if (!id || id.length === 0) return false;
	if (/(?:embedding|embed|whisper|tts|dall-e|moderation|native-audio|audio-preview|realtime|transcribe|image-gen|imagen|veo|sora|lyria|robotics|aqa|search-preview|instruct|babbage|davinci|rerank|guard)/i.test(id)) {
		return false;
	}
	return true;
}

function inferReasoning(provider: string, id: string): boolean {
	if (provider === "openai") return /^(?:o1|o3|o4|gpt-[5-9])/i.test(id);
	if (provider === "anthropic") return /claude-(?:3-7|sonnet-4|opus-4|haiku-4|[4-9])/i.test(id);
	if (provider === "google") {
		return /gemini-(?:2\.5|[3-9]|2\.0-flash-thinking|exp|pro-latest|flash-latest|flash-lite-latest)|gemma-[4-9]|deep-research|hydrogen|neon|argon|thinking|reason/i.test(id);
	}
	if (provider === "xai") return /grok-(?:3-mini|4|reason|think)/i.test(id);
	if (provider === "deepseek") return /(?:deepseek-r1|deepseek-reasoner|reasoner)/i.test(id);
	return /(?:o1|o3|o4|gpt-[5-9]|claude-3\.7|claude-sonnet-4|claude-opus-4|claude-[4-9]|gemini-2\.5|gemini-[3-9]|hydrogen|neon|argon|deepseek-r1|qwq|qwen3|thinking|reasoner)/i.test(id);
}

function inferMultimodal(provider: string, id: string): ("text" | "image")[] {
	if (provider === "anthropic") return ["text", "image"];
	if (provider === "google") return ["text", "image"];
	if (provider === "openai") return /^(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-[5-9]|o1|o3|o4|chatgpt-4o)/i.test(id) ? ["text", "image"] : ["text"];
	if (/(?:vision|vl|pixtral|grok-2-vision|grok-4)/i.test(id)) return ["text", "image"];
	return ["text"];
}

function pickTemplate(provider: string, existing: readonly Model<Api>[], entry?: DiscoveredEntry): Model<Api> | undefined {
	if (existing.length === 0) return undefined;
	if (provider === "openai") {
		return existing.find((m) => m.api === "openai-responses" && m.reasoning)
			?? existing.find((m) => m.api === "openai-responses")
			?? existing[0];
	}
	if (provider === "anthropic") {
		return existing.find((m) => /sonnet/i.test(m.id) && m.reasoning)
			?? existing.find((m) => m.reasoning)
			?? existing[0];
	}
	if (provider === "google") {
		const id = entry?.id ?? "";
		if (/gemini-2\.5/i.test(id)) {
			return existing.find((m) => /gemini-2\.5-pro|gemini-2\.5-flash/i.test(m.id))
				?? existing.find((m) => m.reasoning)
				?? existing[0];
		}
		if (/flash/i.test(id)) {
			return existing.find((m) => /gemini-3\.5-flash|gemini-flash-latest|gemini-3-flash/i.test(m.id) && m.reasoning)
				?? existing.find((m) => m.reasoning && m.thinkingLevelMap)
				?? existing.find((m) => m.reasoning)
				?? existing[0];
		}
		return existing.find((m) => /gemini-4-argon|gemini-3\.1-pro|gemini-pro-latest/i.test(m.id) && m.reasoning)
			?? existing.find((m) => m.reasoning && m.thinkingLevelMap)
			?? existing.find((m) => /gemini-2\.5-pro|gemini-2\.5-flash/i.test(m.id))
			?? existing.find((m) => m.reasoning)
			?? existing[0];
	}
	return existing.find((m) => m.reasoning) ?? existing[0];
}

function mergeWithBundled(provider: string, entry: DiscoveredEntry, bundled: Model<Api>, template?: Model<Api>): Model<Api> {
	const reasoning = entry.reasoning ?? bundled.reasoning;
	// Preserve curated bundled display names whenever the provider API only returns the bare id.
	const name = entry.name && entry.name !== entry.id ? entry.name : bundled.name;
	const merged: Model<Api> = {
		...bundled,
		name,
		reasoning,
		input: entry.input ?? bundled.input,
		contextWindow: entry.contextWindow && entry.contextWindow > 0 ? entry.contextWindow : bundled.contextWindow,
		maxTokens: entry.maxTokens && entry.maxTokens > 0 ? entry.maxTokens : bundled.maxTokens,
		cost: entry.cost ?? bundled.cost,
	};
	if (reasoning && !bundled.reasoning && provider === "google" && template?.thinkingLevelMap) {
		merged.thinkingLevelMap = template.thinkingLevelMap;
	}
	if (!reasoning) {
		delete merged.thinkingLevelMap;
	}
	return merged;
}

function synthesizeModel(provider: string, entry: DiscoveredEntry, template: Model<Api>): Model<Api> {
	const reasoning = entry.reasoning ?? inferReasoning(provider, entry.id);
	const input = entry.input ?? inferMultimodal(provider, entry.id);
	// Never clone arbitrary model-specific `compat`, `thinkingLevelMap`, `inputLimits`,
	// or `samplingParams` from another model onto an unknown/foreign live-discovered model.
	// Only copy verified transport coordinates (api, baseUrl, headers) plus Google's
	// family-matched thinkingLevelMap when reasoning is enabled.
	const synthesized: Model<Api> = {
		id: entry.id,
		name: entry.name || entry.id,
		provider,
		api: template.api,
		baseUrl: template.baseUrl,
		...(template.headers ? { headers: template.headers } : {}),
		reasoning,
		...(reasoning && provider === "google" && template.thinkingLevelMap
			? { thinkingLevelMap: template.thinkingLevelMap }
			: {}),
		input,
		contextWindow: entry.contextWindow && entry.contextWindow > 0 ? entry.contextWindow : template.contextWindow,
		maxTokens: entry.maxTokens && entry.maxTokens > 0 ? entry.maxTokens : template.maxTokens,
		cost: entry.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	if (!entry.cost) {
		unpricedSet().add(synthesized);
	}
	if (!entry.input && provider !== "anthropic" && provider !== "google") {
		unknownModalitySet().add(synthesized);
	}
	return synthesized;
}

function parseOpenRouterPricePerMillion(raw: unknown): number | null {
	if (typeof raw !== "string" && typeof raw !== "number") return null;
	const n = Number(raw);
	if (!Number.isFinite(n) || n < 0) return null;
	return Math.round(n * 1_000_000 * 10_000) / 10_000;
}

async function httpErrorDetail(provider: string, res: Response): Promise<Error> {
	let bodySnippet = "";
	try {
		const raw = await res.text();
		if (/API_KEY_INVALID|API key not valid|invalid_api_key|Incorrect API key|authentication_error|invalid x-api-key|unauthorized/i.test(raw)) {
			bodySnippet = " [AUTH_REJECTED]";
		}
	} catch {}
	return new Error(`${provider} models HTTP ${res.status}${bodySnippet}`);
}

function isAuthRejectedError(rawMsg: string): boolean {
	return /\bHTTP (?:401|403)\b|\[AUTH_REJECTED\]/.test(rawMsg);
}

const PROVIDER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
	openai: "OpenAI",
	anthropic: "Anthropic",
	google: "Google",
	openrouter: "OpenRouter",
	groq: "Groq",
	xai: "xAI",
	mistral: "Mistral",
	deepseek: "DeepSeek",
	cerebras: "Cerebras",
	together: "Together",
	fireworks: "Fireworks",
};

export type KeyVerificationOutcome = "verified" | "format-only" | "offline-saved";

/** Live-verify a newly pasted provider API key before saving it.
 *  Rejects strictly on explicit provider auth failure (401/403 or Google 400
 *  API_KEY_INVALID); network errors, rate limits, and unknown providers pass so
 *  offline or transient issues never block saving a valid key. */
export async function verifyProviderApiKey(
	envVar: string,
	apiKey: string,
	fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: true; verification: KeyVerificationOutcome } | { ok: false; error: string }> {
	const provider = Object.entries(PROVIDER_ENV_VARS).find(([, v]) => v === envVar)?.[0];
	if (!provider) return { ok: true, verification: "format-only" };
	if (typeof fetchFn !== "function") return { ok: true, verification: "offline-saved" };
	try {
		await fetchProviderModels(provider, apiKey.trim(), fetchFn, 6_000);
		return { ok: true, verification: "verified" };
	} catch (err) {
		const rawMsg = err instanceof Error ? err.message : String(err);
		if (isAuthRejectedError(rawMsg)) {
			const label = PROVIDER_DISPLAY_NAMES[provider] ?? provider;
			return {
				ok: false,
				error: `${label} rejected this API key — check that it is valid and active.`,
			};
		}
		return { ok: true, verification: "offline-saved" };
	}
}

async function fetchProviderModels(provider: string, apiKey: string, fetchFn: typeof fetch, timeoutMs = FETCH_TIMEOUT_MS): Promise<DiscoveredEntry[]> {
	const signal = AbortSignal.timeout(timeoutMs);
	const openAiUrl = OPENAI_COMPAT_URLS[provider];
	if (openAiUrl) {
		const res = await fetchFn(openAiUrl, {
			headers: { Authorization: `Bearer ${apiKey}` },
			signal,
		});
		if (!res.ok) throw await httpErrorDetail(provider, res);
		const body = (await readBoundedJson(res, MAX_MODELS_RESPONSE_BYTES)) as { data?: Array<{ id?: string; context_window?: number; max_completion_tokens?: number }> };
		return (body.data ?? [])
			.filter((m): m is { id: string; context_window?: number; max_completion_tokens?: number } => typeof m.id === "string" && isChatModelId(provider, m.id))
			.map((m) => ({
				id: m.id,
				name: m.id,
				contextWindow: typeof m.context_window === "number" ? m.context_window : undefined,
				maxTokens: typeof m.max_completion_tokens === "number" ? m.max_completion_tokens : undefined,
			}));
	}
	if (provider === "anthropic") {
		const out: DiscoveredEntry[] = [];
		let afterId: string | undefined;
		for (let page = 0; page < ANTHROPIC_MAX_PAGES; page++) {
			const cursor = afterId ? `&after_id=${encodeURIComponent(afterId)}` : "";
			const res = await fetchFn(`https://api.anthropic.com/v1/models?limit=100${cursor}`, {
				headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
				signal,
			});
			if (!res.ok) throw await httpErrorDetail("anthropic", res);
			const body = (await readBoundedJson(res, MAX_MODELS_RESPONSE_BYTES)) as {
				data?: Array<{ id?: string; display_name?: string }>;
				has_more?: boolean;
				last_id?: string;
			};
			for (const m of body.data ?? []) {
				if (typeof m.id === "string" && /^claude-/i.test(m.id)) {
					out.push({ id: m.id, name: m.display_name || m.id });
				}
			}
			if (!body.has_more || !body.last_id) break;
			afterId = body.last_id;
		}
		return out;
	}
	if (provider === "google") {
		const out: DiscoveredEntry[] = [];
		let pageToken: string | undefined;
		for (let page = 0; page < GOOGLE_MAX_PAGES; page++) {
			const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
			const res = await fetchFn(
				`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100${tokenParam}`,
				{ signal },
			);
			if (!res.ok) throw await httpErrorDetail("google", res);
			const body = (await readBoundedJson(res, MAX_MODELS_RESPONSE_BYTES)) as {
				nextPageToken?: string;
				models?: Array<{
					name?: string;
					displayName?: string;
					inputTokenLimit?: number;
					outputTokenLimit?: number;
					supportedGenerationMethods?: string[];
					thinking?: boolean;
				}>;
			};
			for (const m of body.models ?? []) {
				if (
					typeof m.name !== "string" ||
					!Array.isArray(m.supportedGenerationMethods) ||
					!m.supportedGenerationMethods.includes("generateContent")
				) continue;
				const id = m.name.replace(/^models\//, "");
				// Never apply a brittle prefix allowlist (`^gemini-`): any Google model advertising
				// generateContent (including hydrogen, neon, gemma, learnlm, future families) is kept;
				// only explicit non-chat modalities are excluded.
				if (/(?:embedding|embed|aqa|imagen|veo|tts|lyria|robotics|native-audio|bisociate)/i.test(id)) continue;
				out.push({
					id,
					name: m.displayName || id,
					contextWindow: typeof m.inputTokenLimit === "number" ? m.inputTokenLimit : undefined,
					maxTokens: typeof m.outputTokenLimit === "number" ? m.outputTokenLimit : undefined,
					reasoning: m.thinking === true ? true : undefined,
				});
			}
			if (!body.nextPageToken) break;
			pageToken = body.nextPageToken;
		}
		return out;
	}
	if (provider === "openrouter") {
		const res = await fetchFn("https://openrouter.ai/api/v1/models", {
			headers: { Authorization: `Bearer ${apiKey}` },
			signal,
		});
		if (!res.ok) throw await httpErrorDetail("openrouter", res);
		const body = (await readBoundedJson(res, MAX_MODELS_RESPONSE_BYTES)) as {
			data?: Array<{
				id?: string;
				name?: string;
				context_length?: number;
				top_provider?: { max_completion_tokens?: number };
				architecture?: { input_modalities?: string[]; output_modalities?: string[]; modality?: string };
				supported_parameters?: string[];
				pricing?: { prompt?: string | number; completion?: string | number; input_cache_read?: string | number; input_cache_write?: string | number };
			}>;
		};
		return (body.data ?? [])
			.filter((m): m is NonNullable<typeof m> & { id: string } => {
				if (typeof m.id !== "string" || !m.id.includes("/") || !isChatModelId("openrouter", m.id)) return false;
				const outMods = m.architecture?.output_modalities;
				if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes("text")) return false;
				return true;
			})
			.map((m) => {
				const mods = m.architecture?.input_modalities ?? [];
				const hasImage = mods.includes("image") || Boolean(m.architecture?.modality?.includes("image"));
				const hasReasoning = Array.isArray(m.supported_parameters)
					? m.supported_parameters.includes("reasoning") || m.supported_parameters.includes("include_reasoning")
					: undefined;
				const inCost = parseOpenRouterPricePerMillion(m.pricing?.prompt);
				const outCost = parseOpenRouterPricePerMillion(m.pricing?.completion);
				const cacheRead = parseOpenRouterPricePerMillion(m.pricing?.input_cache_read) ?? 0;
				const cacheWrite = parseOpenRouterPricePerMillion(m.pricing?.input_cache_write) ?? 0;
				const cost = inCost !== null && outCost !== null
					? { input: inCost, output: outCost, cacheRead, cacheWrite }
					: undefined;
				return {
					id: m.id,
					name: m.name || m.id,
					contextWindow: typeof m.context_length === "number" ? m.context_length : undefined,
					maxTokens: typeof m.top_provider?.max_completion_tokens === "number" ? m.top_provider.max_completion_tokens : undefined,
					input: hasImage ? ["text", "image"] : ["text"],
					reasoning: hasReasoning,
					...(cost ? { cost } : {}),
				};
			});
	}
	return [];
}

export function invalidateLiveModelsCache(): void {
	caches().clear();
}

export async function refreshLiveProviderModels(options?: {
	provider?: string;
	force?: boolean;
	fetchFn?: typeof fetch;
	now?: () => number;
	readKey?: (envVar: string) => string | undefined;
}): Promise<void> {
	const fetchFn = options?.fetchFn ?? globalThis.fetch;
	if (typeof fetchFn !== "function") return;
	const now = options?.now ?? Date.now;
	const readKey = options?.readKey ?? keyValue;
	const targets = options?.provider
		? (Object.hasOwn(PROVIDER_ENV_VARS, options.provider) ? [options.provider] : [])
		: Object.keys(PROVIDER_ENV_VARS);

	const allModels = piModels({ syncCustom: false });
	await Promise.all(
		targets.map(async (provider) => {
			const envVar = PROVIDER_ENV_VARS[provider]!;
			const apiKey = readKey(envVar);
			const store = caches();
			if (!apiKey) {
				store.delete(provider);
				return;
			}
			const fp = keyFingerprint(apiKey);
			const existing = store.get(provider);
			const ttl = existing?.isError ? ERROR_BACKOFF_MS : LIVE_MODELS_TTL_MS;
			if (!options?.force && existing && existing.keyFingerprint === fp && now() - existing.fetchedAt < ttl) {
				return;
			}
			if (existing?.inFlight && existing.keyFingerprint === fp && !options?.force) {
				return existing.inFlight;
			}
			const run = (async () => {
				try {
					const discovered = await fetchProviderModels(provider, apiKey, fetchFn);
					const bundled = allModels.getModels(provider);
					const bundledById = new Map(bundled.map((m) => [m.id, m]));
					const liveModels: Model<Api>[] = [];
					for (const item of discovered) {
						const existingBundled = bundledById.get(item.id);
						const template = pickTemplate(provider, bundled, item);
						if (existingBundled) {
							liveModels.push(mergeWithBundled(provider, item, existingBundled, template));
						} else if (template) {
							liveModels.push(synthesizeModel(provider, item, template));
						}
					}
					store.set(provider, { keyFingerprint: fp, fetchedAt: now(), isError: false, errorMessage: undefined, models: liveModels });
				} catch (err) {
					const rawMsg = err instanceof Error ? err.message : String(err);
					const label = PROVIDER_DISPLAY_NAMES[provider] ?? provider;
					const errorMessage = isAuthRejectedError(rawMsg)
						? `${label} rejected your API key — check that it is valid and active.`
						: /\bHTTP 429\b/.test(rawMsg)
							? `${label} rate-limited model refresh — showing bundled models for now.`
							: `Could not reach ${label} to refresh live models — showing bundled models for now.`;
					// Short backoff on transient error; preserve last-known-good models across consecutive hiccups.
					if (existing && existing.keyFingerprint === fp && existing.models.length > 0) {
						store.set(provider, { keyFingerprint: fp, fetchedAt: now(), isError: true, errorMessage, models: existing.models });
					} else {
						store.set(provider, { keyFingerprint: fp, fetchedAt: now(), isError: true, errorMessage, models: [] });
					}
				}
			})();
			store.set(provider, {
				keyFingerprint: fp,
				fetchedAt: existing?.keyFingerprint === fp ? existing.fetchedAt : 0,
				isError: existing?.keyFingerprint === fp ? existing.isError : undefined,
				models: existing?.keyFingerprint === fp ? existing.models : [],
				inFlight: run,
			});
			await run;
		}),
	);
}

export function getLiveDiscoveredModels(provider: string): Model<Api>[] {
	const envVar = PROVIDER_ENV_VARS[provider];
	if (!envVar) return [];
	const apiKey = keyValue(envVar);
	if (!apiKey) return [];
	const entry = caches().get(provider);
	if (!entry || entry.keyFingerprint !== keyFingerprint(apiKey)) return [];
	return entry.models;
}

export function getLiveDiscoveredModel(provider: string, id: string): Model<Api> | undefined {
	return getLiveDiscoveredModels(provider).find((m) => m.id === id);
}

/** Per-provider live discovery errors (e.g. HTTP 401 rejected key or timeout) for currently keyed providers. */
export function getLiveDiscoveryErrors(): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [provider, envVar] of Object.entries(PROVIDER_ENV_VARS)) {
		const apiKey = keyValue(envVar);
		if (!apiKey) continue;
		const entry = caches().get(provider);
		if (entry && entry.keyFingerprint === keyFingerprint(apiKey) && entry.isError && entry.errorMessage) {
			out[provider] = entry.errorMessage;
		}
	}
	return out;
}
