/**
 * Shared embedding text formatters, runtime lock/rebuild state, and constants
 * extracted from `src/server/embeddings.ts` so every module stays cleanly under
 * the 1,000-LOC hygiene ceiling.
 */
import { KeyedAsyncLock } from "../core/async-lock.ts";
import { supportsCustomEmbeddingDims } from "../core/embeddings.ts";
import {
	DEFAULT_OLLAMA_LOCAL_BASE_URL,
	type EmbeddingProviderId,
} from "../core/settings.ts";
import { validateSelfHostedEndpointUrl } from "./self-hosted-url.ts";

export type EmbeddingFetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const DEFAULT_BATCH_SIZE = 50;
export const MAX_SINGLE_CHUNK_TOKENS = 400;
export const MAX_RETRIES = 3;
export const DEFAULT_DIMS = 768;
export const OLLAMA_PROBE_TTL_MS = 5_000;
export const OLLAMA_PROBE_TIMEOUT_MS = 2_000;
export const BACKGROUND_REQUEST_TIMEOUT_MS = 30_000;
export const INTERACTIVE_QUERY_TIMEOUT_MS = 2_000;
export const INTERACTIVE_QUERY_COOLDOWN_MS = 25_000;

/** Normalize an Ollama local base URL so bare hosts (`http://127.0.0.1:11434`) always target `/v1`. */
export function normalizeOllamaLocalBaseUrl(rawUrl: string | undefined): string {
	const stripped = (rawUrl || DEFAULT_OLLAMA_LOCAL_BASE_URL).trim().replace(/\/+$/, "");
	if (!stripped) return DEFAULT_OLLAMA_LOCAL_BASE_URL;
	return /\/v1$/i.test(stripped) ? stripped : `${stripped}/v1`;
}

export const DEFAULT_MODELS: Record<Exclude<EmbeddingProviderId, "auto">, string> = {
	openai: "text-embedding-3-small",
	google: "gemini-embedding-001",
	openrouter: "openai/text-embedding-3-small",
	custom: "text-embedding-3-small",
	ollama_local: "nomic-embed-text",
};

export interface ResolvedEmbeddingEndpoint {
	readonly provider: Exclude<EmbeddingProviderId, "auto">;
	readonly model: string;
	readonly modelId: string;
	readonly dims: number | null;
	readonly apiKey?: string;
	readonly baseUrl?: string;
}

export interface RebuildRuntimeState {
	running: boolean;
	epoch: number;
	processed: number;
	total: number;
	modelId: string | null;
	controller: AbortController | null;
	donePromise: Promise<void> | null;
}

export interface EmbeddingRuntimeCaches {
	ollamaProbeCache: Map<string, { reachable: boolean; checkedAt: number }>;
	queryCooldownUntil: Map<string, number>;
}

const RUNTIME_CACHES_SYM = Symbol.for("lh.embeddings.runtimeCaches");

const gEmbed = globalThis as typeof globalThis & {
	__lhEmbeddingLock?: KeyedAsyncLock;
	__lhEmbeddingRebuild?: RebuildRuntimeState;
	[RUNTIME_CACHES_SYM]?: EmbeddingRuntimeCaches;
};

export function embeddingLock(): KeyedAsyncLock {
	return (gEmbed.__lhEmbeddingLock ??= new KeyedAsyncLock());
}

export function rebuildState(): RebuildRuntimeState {
	return (gEmbed.__lhEmbeddingRebuild ??= {
		running: false,
		epoch: 0,
		processed: 0,
		total: 0,
		modelId: null,
		controller: null,
		donePromise: null,
	});
}

export function sharedRuntimeCaches(): EmbeddingRuntimeCaches {
	return (gEmbed[RUNTIME_CACHES_SYM] ??= {
		ollamaProbeCache: new Map(),
		queryCooldownUntil: new Map(),
	});
}

export async function waitForActiveRebuild(signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	const pending = rebuildState().donePromise;
	if (!pending) return;
	if (!signal) {
		await pending;
		return;
	}
	await new Promise<void>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" }));
		if (signal.aborted) {
			onAbort();
			return;
		}
		signal.addEventListener("abort", onAbort, { once: true });
		void pending.then(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		});
	});
}

export function defaultRetryDelayMs(attempt: number): number {
	const base = 300 * Math.pow(2, attempt);
	const jitter = Math.floor(Math.random() * 150);
	return base + jitter;
}

export async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	if (ms <= 0) return;
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref?.();
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" }));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export function formatSkyNodeEmbeddingText(node: {
	name: string;
	statement: string;
	aliases?: readonly string[];
}): string {
	const parts = [node.name.trim(), node.statement.trim()];
	if (node.aliases && node.aliases.length > 0) {
		const cleanAliases = node.aliases.map((a) => a.trim()).filter(Boolean);
		if (cleanAliases.length > 0) parts.push(`Aliases: ${cleanAliases.join("; ")}`);
	}
	return parts.filter(Boolean).join("\n");
}

export function formatCurriculumUnitEmbeddingText(
	curriculum: { title: string; goal?: string },
	unit: { title: string; summary?: string; objectives?: readonly { text: string }[] },
): string {
	const parts = [
		`Curriculum: ${curriculum.title.trim()}`,
		curriculum.goal?.trim() ? `Goal: ${curriculum.goal.trim()}` : "",
		`Step: ${unit.title.trim()}`,
		unit.summary?.trim() ? unit.summary.trim() : "",
		unit.objectives?.length
			? `Covers: ${unit.objectives.map((o) => o.text.trim()).filter(Boolean).join("; ")}`
			: "",
	];
	return parts.filter(Boolean).join("\n");
}

export async function callEmbeddingProviderBatchOnce(
	endpoint: ResolvedEmbeddingEndpoint,
	inputs: readonly string[],
	fetchers: { remoteFetch: EmbeddingFetchLike; localFetch: EmbeddingFetchLike },
	signal?: AbortSignal,
): Promise<number[][]> {
	signal?.throwIfAborted();
	if (endpoint.provider === "google") {
		const modelPath = endpoint.model.startsWith("models/") ? endpoint.model : `models/${endpoint.model}`;
		const url = `${endpoint.baseUrl}/${modelPath}:batchEmbedContents`;
		const sendCustomDims = endpoint.dims != null && supportsCustomEmbeddingDims("google", endpoint.model);
		const requests = inputs.map((text) => ({
			model: modelPath,
			content: { parts: [{ text }] },
			...(sendCustomDims ? { outputDimensionality: endpoint.dims } : {}),
		}));
		const res = await fetchers.remoteFetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-goog-api-key": endpoint.apiKey ?? "",
			},
			body: JSON.stringify({ requests }),
			signal,
		});
		if (!res.ok) {
			const errText = await res.text().catch(() => "");
			throw Object.assign(new Error(`Google embeddings HTTP ${res.status}: ${errText.slice(0, 240)}`), {
				status: res.status,
			});
		}
		const json = (await res.json()) as { embeddings?: Array<{ values?: number[] }> };
		const list = json.embeddings;
		if (!Array.isArray(list) || list.length !== inputs.length) {
			throw new Error(
				`Embedding count mismatch: sent ${inputs.length} inputs, received ${Array.isArray(list) ? list.length : 0}.`,
			);
		}
		return list.map((item, i) => {
			if (!Array.isArray(item?.values) || item.values.length === 0) {
				throw new Error(`Missing embedding vector at index ${i}.`);
			}
			return item.values;
		});
	}

	const isSelfHosted = endpoint.provider === "ollama_local" || endpoint.provider === "custom";
	if (isSelfHosted && endpoint.baseUrl) {
		validateSelfHostedEndpointUrl(endpoint.baseUrl);
	}
	const url = `${endpoint.baseUrl}/embeddings`;
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (endpoint.apiKey) headers.authorization = `Bearer ${endpoint.apiKey}`;
	const payload: Record<string, unknown> = {
		model: endpoint.model,
		input: inputs,
	};
	if (
		endpoint.dims != null &&
		supportsCustomEmbeddingDims(endpoint.provider, endpoint.model) &&
		(endpoint.provider === "openai" || endpoint.provider === "openrouter")
	) {
		payload.dimensions = endpoint.dims;
	}
	const fetcher = isSelfHosted ? fetchers.localFetch : fetchers.remoteFetch;
	const res = await fetcher(url, {
		method: "POST",
		headers,
		body: JSON.stringify(payload),
		signal,
	});
	if (!res.ok) {
		const errText = await res.text().catch(() => "");
		throw Object.assign(new Error(`${endpoint.provider} embeddings HTTP ${res.status}: ${errText.slice(0, 240)}`), {
			status: res.status,
		});
	}
	const json = (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
	if (!Array.isArray(json.data) || json.data.length !== inputs.length) {
		throw new Error(
			`Embedding count mismatch: sent ${inputs.length} inputs, received ${Array.isArray(json.data) ? json.data.length : 0}.`,
		);
	}
	const ordered: number[][] = new Array(inputs.length);
	for (let i = 0; i < json.data.length; i++) {
		const entry = json.data[i] as { index?: number; embedding?: number[] } | undefined;
		const idx = typeof entry?.index === "number" && entry.index >= 0 && entry.index < inputs.length ? entry.index : i;
		if (!Array.isArray(entry?.embedding) || entry.embedding.length === 0) {
			throw new Error(`Missing embedding vector at index ${idx}.`);
		}
		ordered[idx] = entry.embedding;
	}
	for (let i = 0; i < ordered.length; i++) {
		if (!ordered[i]) throw new Error(`Sparse embedding response missing index ${i}.`);
	}
	return ordered;
}

export async function callEmbeddingProviderBatchWithTimeout(
	endpoint: ResolvedEmbeddingEndpoint,
	inputs: readonly string[],
	timeoutMs: number,
	fetchers: { remoteFetch: EmbeddingFetchLike; localFetch: EmbeddingFetchLike },
	signal?: AbortSignal,
): Promise<number[][]> {
	signal?.throwIfAborted();
	const attemptController = new AbortController();
	const onCallerAbort = () => attemptController.abort(signal?.reason);
	signal?.addEventListener("abort", onCallerAbort, { once: true });
	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeoutPromise = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			timedOut = true;
			const err = Object.assign(new Error(`${endpoint.provider} embeddings timed out after ${timeoutMs}ms`), {
				code: "embedding_timeout",
			});
			attemptController.abort(err);
			reject(err);
		}, timeoutMs);
		timer.unref?.();
	});
	try {
		const callPromise = callEmbeddingProviderBatchOnce(endpoint, inputs, fetchers, attemptController.signal);
		callPromise.catch(() => {});
		return await Promise.race([callPromise, timeoutPromise]);
	} catch (err) {
		if (timedOut && !signal?.aborted) {
			throw Object.assign(new Error(`${endpoint.provider} embeddings timed out after ${timeoutMs}ms`), {
				code: "embedding_timeout",
			});
		}
		throw err;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		signal?.removeEventListener("abort", onCallerAbort);
	}
}
