/**
 * Zero-native-dep EmbeddingProvider & background vector indexing service.
 *
 * Direct HTTP adapters (zero `@earendil-works/pi-ai` embedding dependency, zero
 * ONNX native binaries):
 *  - `"openai"`:       POST https://api.openai.com/v1/embeddings (`text-embedding-3-small`, 768d)
 *  - `"google"`:       POST https://generativelanguage.googleapis.com/v1beta/models/<m>:batchEmbedContents (`gemini-embedding-001`, 768d)
 *  - `"openrouter"`:   POST https://openrouter.ai/api/v1/embeddings (`openai/text-embedding-3-small`, 768d)
 *  - `"custom"`:       `readSettings()?.customProvider` ONLY when `customProviderUsable` +
 *                      `customAuthState` + `customBindingMatches` + `customKeyAuthorized` pass
 *                      (NEVER reads `OLLAMA_API_KEY`, which is hosted web-search only)
 *  - `"ollama_local"`: user-configured `baseUrl` validated through `selfHostedFetch` (DNS-pinned,
 *                      IMDS/link-local blocked), default model `nomic-embed-text`
 */

import { chunkDocument } from "../core/chunker.ts";
import { estimateTextTokens } from "../core/context-budget.ts";
import { customBindingMatches } from "../core/custom-provider-auth.ts";
import {
	meanPoolEmbeddings,
	normalizeVectorL2,
	supportsCustomEmbeddingDims,
	type EmbeddingProviderStatus,
} from "../core/embeddings.ts";
import { emit } from "../core/events.ts";
import { getCachedDerivedGraph } from "../core/graph.ts";
import { classifyProviderFailure, isRetryableProviderError } from "../core/provider-errors.ts";
import { birthSessionOf } from "../core/session-clusters.ts";
import {
	customProviderUsable,
	type EmbeddingProviderId,
	type UserSettings,
} from "../core/settings.ts";
import { resolveSettings } from "../core/settings-resolution.ts";
import { normalizedContentSha256 } from "../core/url-normalize.ts";
import { readSettings } from "../store/settings.ts";
import { countCorpusChunks, listAllIndexedCorpusSourceIds } from "../store/corpus-chunks.ts";
import { vectorStore } from "../store/vectors.ts";
import {
	runEnqueueCorpusChunkEmbeddings,
	runIndexCorpusChunkEmbeddings,
	runSearchCorpusChunksHybrid,
	type CorpusEmbeddingRuntime,
} from "./corpus-embeddings.ts";
import { customAuthState, customKeyAuthorized } from "./custom-provider-auth.ts";
import { registerEmbeddingsCapabilityProbe } from "./capabilities.ts";
import {
	BACKGROUND_REQUEST_TIMEOUT_MS,
	DEFAULT_BATCH_SIZE,
	DEFAULT_DIMS,
	DEFAULT_MODELS,
	INTERACTIVE_QUERY_COOLDOWN_MS,
	INTERACTIVE_QUERY_TIMEOUT_MS,
	MAX_RETRIES,
	MAX_SINGLE_CHUNK_TOKENS,
	OLLAMA_PROBE_TIMEOUT_MS,
	OLLAMA_PROBE_TTL_MS,
	callEmbeddingProviderBatchWithTimeout,
	defaultRetryDelayMs,
	embeddingLock,
	formatCurriculumUnitEmbeddingText,
	formatSkyNodeEmbeddingText,
	normalizeOllamaLocalBaseUrl,
	rebuildState,
	sharedRuntimeCaches,
	sleepAbortable,
	waitForActiveRebuild,
	type EmbeddingFetchLike,
	type ResolvedEmbeddingEndpoint,
} from "./embeddings-helpers.ts";
import { keyValue } from "./keys.ts";
import { selfHostedFetch, validateSelfHostedEndpointUrl } from "./self-hosted-url.ts";
import { stores } from "./stores.ts";

export {
	formatCurriculumUnitEmbeddingText,
	formatSkyNodeEmbeddingText,
	normalizeOllamaLocalBaseUrl,
	type EmbeddingFetchLike,
};

export interface EmbeddingServiceDeps {
	readSettings?: () => UserSettings | null;
	getKey?: (id: string) => string | undefined;
	readCustomAuth?: typeof customAuthState;
	fetch?: EmbeddingFetchLike;
	localFetch?: EmbeddingFetchLike;
	batchSize?: number;
	retryDelayMs?: (attempt: number) => number;
	/** Hard timeout in ms for interactive query embeddings (default 2,000ms). */
	queryTimeoutMs?: number;
	/** Cooldown in ms after an interactive query failure/timeout before retrying the network (default 25,000ms). */
	queryCooldownMs?: number;
}

export function createEmbeddingService(deps: EmbeddingServiceDeps = {}) {
	const getSettings = deps.readSettings ?? readSettings;
	const getKey = deps.getKey ?? keyValue;
	const getCustomAuth = deps.readCustomAuth ?? customAuthState;
	const remoteFetch: EmbeddingFetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
	const localFetch: EmbeddingFetchLike =
		deps.localFetch ?? deps.fetch ?? ((url, init) => selfHostedFetch(url, init));
	const batchSize = Math.max(1, Math.min(deps.batchSize ?? DEFAULT_BATCH_SIZE, 100));
	const retryDelayMs = deps.retryDelayMs ?? defaultRetryDelayMs;
	const defaultQueryTimeoutMs = Math.max(50, deps.queryTimeoutMs ?? INTERACTIVE_QUERY_TIMEOUT_MS);
	const defaultQueryCooldownMs = Math.max(0, deps.queryCooldownMs ?? INTERACTIVE_QUERY_COOLDOWN_MS);
	const useSharedCaches = Object.keys(deps).length === 0;
	const runtimeCaches = useSharedCaches
		? sharedRuntimeCaches()
		: {
				ollamaProbeCache: new Map<string, { reachable: boolean; checkedAt: number }>(),
				queryCooldownUntil: new Map<string, number>(),
			};
	const { ollamaProbeCache, queryCooldownUntil } = runtimeCaches;

	async function checkOllamaReachable(baseUrl: string, signal?: AbortSignal): Promise<boolean> {
		const now = Date.now();
		const cached = ollamaProbeCache.get(baseUrl);
		if (cached && now - cached.checkedAt < OLLAMA_PROBE_TTL_MS) {
			return cached.reachable;
		}
		try {
			validateSelfHostedEndpointUrl(baseUrl);
			const timeoutSignal = AbortSignal.timeout(OLLAMA_PROBE_TIMEOUT_MS);
			const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
			const res = await localFetch(`${baseUrl}/models`, { method: "GET", signal: combinedSignal });
			const reachable = res.ok;
			void res.body?.cancel?.().catch(() => {});
			ollamaProbeCache.set(baseUrl, { reachable, checkedAt: Date.now() });
			return reachable;
		} catch {
			ollamaProbeCache.set(baseUrl, { reachable: false, checkedAt: Date.now() });
			return false;
		}
	}

	function resolveSpecificProvider(
		provider: Exclude<EmbeddingProviderId, "auto">,
		settingsRecord: UserSettings | null,
		modelOverride: string | undefined,
		ollamaBaseUrl: string,
	): ResolvedEmbeddingEndpoint | null {
		const model = modelOverride?.trim() || DEFAULT_MODELS[provider];
		const customDims = supportsCustomEmbeddingDims(provider, model) ? DEFAULT_DIMS : null;
		if (provider === "openai") {
			const apiKey = getKey("OPENAI_API_KEY");
			if (!apiKey) return null;
			return {
				provider: "openai",
				model,
				modelId: `openai:${model}`,
				dims: customDims,
				apiKey,
				baseUrl: "https://api.openai.com/v1",
			};
		}
		if (provider === "google") {
			const apiKey = getKey("GEMINI_API_KEY");
			if (!apiKey) return null;
			return {
				provider: "google",
				model,
				modelId: `google:${model}`,
				dims: customDims,
				apiKey,
				baseUrl: "https://generativelanguage.googleapis.com/v1beta",
			};
		}
		if (provider === "openrouter") {
			const apiKey = getKey("OPENROUTER_API_KEY");
			if (!apiKey) return null;
			return {
				provider: "openrouter",
				model,
				modelId: `openrouter:${model}`,
				dims: customDims,
				apiKey,
				baseUrl: "https://openrouter.ai/api/v1",
			};
		}
		if (provider === "custom") {
			const cp = settingsRecord?.customProvider;
			if (!customProviderUsable(cp)) return null;
			const auth = getCustomAuth(cp.authMode === "apiKey", cp);
			const ready =
				auth.readable &&
				customBindingMatches(cp, auth.binding) &&
				(cp.authMode === "keyless" || customKeyAuthorized(cp, auth));
			if (!ready) return null;
			const normalizedBase = cp.baseUrl.replace(/\/+$/, "");
			try {
				validateSelfHostedEndpointUrl(normalizedBase);
			} catch {
				return null;
			}
			const chosenModel = modelOverride?.trim() || cp.models?.[0]?.id || DEFAULT_MODELS.custom;
			return {
				provider: "custom",
				model: chosenModel,
				modelId: `custom:${chosenModel}`,
				dims: null,
				apiKey: cp.authMode === "apiKey" ? auth.key : "not-needed",
				baseUrl: normalizedBase,
			};
		}
		if (provider === "ollama_local") {
			const normalizedBase = normalizeOllamaLocalBaseUrl(ollamaBaseUrl);
			try {
				validateSelfHostedEndpointUrl(normalizedBase);
			} catch {
				return null;
			}
			return {
				provider: "ollama_local",
				model,
				modelId: `ollama_local:${model}`,
				dims: null,
				baseUrl: normalizedBase,
			};
		}
		return null;
	}

	function resolveEndpoint(): { enabled: boolean; endpoint: ResolvedEmbeddingEndpoint | null; reason?: string } {
		const raw = getSettings();
		const effective = resolveSettings(raw);
		const cfg = effective.embeddings;
		if (!cfg.enabled) {
			return { enabled: false, endpoint: null, reason: "Hybrid semantic search is turned off." };
		}
		if (cfg.provider !== "auto") {
			const ep = resolveSpecificProvider(cfg.provider, raw, cfg.model, cfg.baseUrl);
			if (!ep) {
				const reason =
					cfg.provider === "ollama_local"
						? "Local embedding URL is invalid or blocked by the self-hosted URL guard."
						: `Configure credentials for ${cfg.provider} in Settings → Providers to use semantic embeddings.`;
				return { enabled: true, endpoint: null, reason };
			}
			return { enabled: true, endpoint: ep };
		}
		// Auto resolution order: openai -> google -> openrouter -> custom
		for (const candidate of ["openai", "google", "openrouter", "custom"] as const) {
			const ep = resolveSpecificProvider(candidate, raw, cfg.model, cfg.baseUrl);
			if (ep) return { enabled: true, endpoint: ep };
		}
		return {
			enabled: true,
			endpoint: null,
			reason: "Add an OpenAI, Google, OpenRouter, or local embedding endpoint to enable semantic search.",
		};
	}

	async function callProviderBatchWithRetry(
		endpoint: ResolvedEmbeddingEndpoint,
		inputs: readonly string[],
		options: { signal?: AbortSignal; maxRetries?: number; timeoutMs?: number } = {},
	): Promise<Float32Array[]> {
		const { signal } = options;
		const maxAttempts = Math.max(1, (options.maxRetries ?? MAX_RETRIES - 1) + 1);
		const timeoutMs = Math.max(50, options.timeoutMs ?? BACKGROUND_REQUEST_TIMEOUT_MS);
		let lastErr: unknown;
		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			signal?.throwIfAborted();
			try {
				const rawVectors = await callEmbeddingProviderBatchWithTimeout(
					endpoint,
					inputs,
					timeoutMs,
					{ remoteFetch, localFetch },
					signal,
				);
				// Universal Float64 L2 normalization on EVERY returned vector (single-chunk, Matryoshka, query).
				return rawVectors.map((v) => normalizeVectorL2(v));
			} catch (err) {
				if (signal?.aborted) throw err;
				lastErr = err;
				const classified = classifyProviderFailure(err);
				if (!isRetryableProviderError(classified.kind) || attempt >= maxAttempts - 1) {
					throw err;
				}
				await sleepAbortable(retryDelayMs(attempt), signal);
			}
		}
		throw lastErr;
	}

	async function embedTexts(
		texts: readonly string[],
		options: { signal?: AbortSignal; maxRetries?: number; timeoutMs?: number } = {},
	): Promise<{ modelId: string; dims: number; vectors: Float32Array[] } | null> {
		const { endpoint } = resolveEndpoint();
		if (!endpoint || texts.length === 0) return null;

		// Split oversized inputs (> 400 tokens) via WS-2 chunker, embed all pieces in batches, then mean-pool in Float64.
		const flatInputs: string[] = [];
		const ranges: Array<{ start: number; count: number }> = [];
		for (const text of texts) {
			const clean = text.trim();
			if (estimateTextTokens(clean) <= MAX_SINGLE_CHUNK_TOKENS) {
				ranges.push({ start: flatInputs.length, count: 1 });
				flatInputs.push(clean || " ");
			} else {
				const chunks = chunkDocument(clean, { maxTokens: MAX_SINGLE_CHUNK_TOKENS, overlapRatio: 0.1 });
				const pieces = chunks.length > 0 ? chunks.map((c) => c.contextualText) : [clean];
				ranges.push({ start: flatInputs.length, count: pieces.length });
				for (const p of pieces) flatInputs.push(p);
			}
		}

		const flatVectors: Float32Array[] = [];
		for (let offset = 0; offset < flatInputs.length; offset += batchSize) {
			const slice = flatInputs.slice(offset, offset + batchSize);
			const batchVecs = await callProviderBatchWithRetry(endpoint, slice, options);
			flatVectors.push(...batchVecs);
		}
		if (flatVectors.length !== flatInputs.length) {
			throw new Error(`Embedding batch count mismatch (${flatVectors.length} vs ${flatInputs.length}).`);
		}

		const vectors: Float32Array[] = [];
		for (const range of ranges) {
			if (range.count === 1) {
				vectors.push(normalizeVectorL2(flatVectors[range.start]!));
			} else {
				const chunkVecs = flatVectors.slice(range.start, range.start + range.count);
				vectors.push(meanPoolEmbeddings(chunkVecs));
			}
		}
		const dims = vectors[0]?.length ?? endpoint.dims ?? DEFAULT_DIMS;
		return { modelId: endpoint.modelId, dims, vectors };
	}

	async function embedQuery(
		query: string,
		options: { signal?: AbortSignal; timeoutMs?: number; bypassCooldown?: boolean } = {},
	): Promise<{ modelId: string; dims: number; vector: Float32Array } | null> {
		const trimmed = query.trim();
		if (!trimmed) return null;
		const { endpoint } = resolveEndpoint();
		if (!endpoint) return null;

		const now = Date.now();
		const cooldownUntil = queryCooldownUntil.get(endpoint.modelId) ?? 0;
		if (!options.bypassCooldown && now < cooldownUntil) {
			throw Object.assign(
				new Error("Semantic search temporarily paused after a recent timeout or connection error."),
				{ code: "embedding_cooldown" },
			);
		}

		try {
			const res = await embedTexts([trimmed], {
				signal: options.signal,
				maxRetries: 0,
				timeoutMs: options.timeoutMs ?? defaultQueryTimeoutMs,
			});
			if (!res || res.vectors.length === 0) return null;
			queryCooldownUntil.delete(endpoint.modelId);
			return { modelId: res.modelId, dims: res.dims, vector: res.vectors[0]! };
		} catch (err) {
			// Caller cancellation while typing fast is NOT a network/provider fault — do not trip cooldown.
			if (!options.signal?.aborted && defaultQueryCooldownMs > 0) {
				queryCooldownUntil.set(endpoint.modelId, Date.now() + defaultQueryCooldownMs);
			}
			throw err;
		}
	}

	function clearQueryCooldown(): void {
		queryCooldownUntil.clear();
	}

	function embeddingScopes() {
		return resolveSettings(getSettings()).embeddings.scopes;
	}

	async function indexSkyNodes(
		nodeIds?: readonly string[],
		options: { signal?: AbortSignal } = {},
	): Promise<{ indexed: number; skipped: number; modelId: string | null; dims: number | null }> {
		await waitForActiveRebuild(options.signal);
		const epochAtStart = rebuildState().epoch;
		const { endpoint } = resolveEndpoint();
		if (!endpoint || !embeddingScopes().sky) return { indexed: 0, skipped: 0, modelId: null, dims: null };

		const derived = getCachedDerivedGraph(stores.graphStore);
		const targetNodes =
			nodeIds && nodeIds.length > 0
				? [...new Set(nodeIds.map((id) => stores.graphStore.resolveCanonicalNodeId?.(id) ?? id))]
						.map((id) => derived.byId.get(id))
						.filter((n): n is NonNullable<typeof n> => Boolean(n))
				: derived.graph.nodes;
		if (targetNodes.length === 0) {
			return { indexed: 0, skipped: 0, modelId: endpoint.modelId, dims: endpoint.dims };
		}

		const stats = vectorStore.getStats();
		const knownDims = (stats.activeModelId === endpoint.modelId ? stats.activeDims : null) ?? endpoint.dims;

		const toEmbed: Array<{ nodeId: string; scopeId: string | null; text: string; sha: string }> = [];
		let skipped = 0;
		for (const node of targetNodes) {
			const text = formatSkyNodeEmbeddingText(node);
			const sha = normalizedContentSha256(text);
			if (
				knownDims &&
				vectorStore.hasMatchingEmbeddings("sky_node", node.id, endpoint.modelId, knownDims, [sha])
			) {
				skipped++;
				continue;
			}
			toEmbed.push({
				nodeId: node.id,
				scopeId: birthSessionOf(node) ?? null,
				text,
				sha,
			});
		}

		if (toEmbed.length === 0) {
			return { indexed: 0, skipped, modelId: endpoint.modelId, dims: knownDims };
		}

		let indexed = 0;
		let dims: number | null = knownDims;
		for (let offset = 0; offset < toEmbed.length; offset += batchSize) {
			if (rebuildState().running || rebuildState().epoch !== epochAtStart) {
				// A full rebuild superseded this background pass; stop so we neither double-bill nor overwrite pruned rows.
				break;
			}
			const batch = toEmbed.slice(offset, offset + batchSize);
			const embedded = await embedTexts(
				batch.map((b) => b.text),
				options,
			);
			if (!embedded) break;
			if (rebuildState().running || rebuildState().epoch !== epochAtStart) {
				break;
			}
			dims = embedded.dims;
			// Single-transaction atomic swap for the whole batch AFTER embedding succeeded cleanly.
			vectorStore.upsertEntityVectorsBatch(
				"sky_node",
				embedded.modelId,
				batch.map((item, i) => ({
					entityId: item.nodeId,
					scopeId: item.scopeId,
					chunks: [{ chunkIndex: 0, contentSha256: item.sha, vector: embedded.vectors[i]! }],
				})),
			);
			indexed += batch.length;
			vectorStore.setActiveModelMeta(embedded.modelId, embedded.dims);
		}
		return { indexed, skipped, modelId: endpoint.modelId, dims };
	}

	function enqueueSkyNodeEmbeddings(nodeIds?: readonly string[]): void {
		const { endpoint } = resolveEndpoint();
		if (!endpoint || !embeddingScopes().sky) return;
		const isTargeted = Boolean(nodeIds && nodeIds.length > 0);
		const key = isTargeted ? `sky_nodes_targeted:${endpoint.modelId}` : `sky_nodes_full:${endpoint.modelId}`;
		void embeddingLock()
			.run(key, async () => {
				try {
					await indexSkyNodes(nodeIds);
				} catch (err) {
					console.warn("[embeddings] background Sky node indexing skipped:", err instanceof Error ? err.message : String(err));
				}
			})
			.catch(() => {
				// Background indexing never throws unhandled rejections.
			});
	}

	async function indexCurriculumUnits(
		curriculumId?: string,
		options: { signal?: AbortSignal } = {},
	): Promise<{ indexed: number; skipped: number; modelId: string | null; dims: number | null }> {
		await waitForActiveRebuild(options.signal);
		const epochAtStart = rebuildState().epoch;
		const { endpoint } = resolveEndpoint();
		if (!endpoint || !embeddingScopes().curricula) {
			return { indexed: 0, skipped: 0, modelId: null, dims: null };
		}

		const snapshots = curriculumId
			? [stores.curriculumStore.getCurriculumSnapshot(curriculumId)].filter(
					(s): s is NonNullable<typeof s> => Boolean(s),
				)
			: stores.curriculumStore
					.listCurricula()
					.map((c) => stores.curriculumStore.getCurriculumSnapshot(c.id))
					.filter((s): s is NonNullable<typeof s> => Boolean(s));

		const stats = vectorStore.getStats();
		const knownDims = (stats.activeModelId === endpoint.modelId ? stats.activeDims : null) ?? endpoint.dims;

		const toEmbed: Array<{ unitId: string; curriculumId: string; text: string; sha: string }> = [];
		const liveUnitIdsByScope = new Map<string, Set<string>>();
		let skipped = 0;

		for (const snap of snapshots) {
			const liveSet = new Set<string>();
			liveUnitIdsByScope.set(snap.curriculum.id, liveSet);
			for (const unit of snap.units) {
				liveSet.add(unit.id);
				const text = formatCurriculumUnitEmbeddingText(snap.curriculum, unit);
				const sha = normalizedContentSha256(text);
				if (
					knownDims &&
					vectorStore.hasMatchingEmbeddings("curriculum_unit", unit.id, endpoint.modelId, knownDims, [sha])
				) {
					skipped++;
					continue;
				}
				toEmbed.push({ unitId: unit.id, curriculumId: snap.curriculum.id, text, sha });
			}
		}

		let indexed = 0;
		let dims: number | null = knownDims;
		for (let offset = 0; offset < toEmbed.length; offset += batchSize) {
			if (rebuildState().running || rebuildState().epoch !== epochAtStart) break;
			const batch = toEmbed.slice(offset, offset + batchSize);
			const embedded = await embedTexts(
				batch.map((b) => b.text),
				options,
			);
			if (!embedded) break;
			if (rebuildState().running || rebuildState().epoch !== epochAtStart) break;
			dims = embedded.dims;
			vectorStore.upsertEntityVectorsBatch(
				"curriculum_unit",
				embedded.modelId,
				batch.map((item, i) => ({
					entityId: item.unitId,
					scopeId: item.curriculumId,
					chunks: [{ chunkIndex: 0, contentSha256: item.sha, vector: embedded.vectors[i]! }],
				})),
			);
			indexed += batch.length;
			vectorStore.setActiveModelMeta(embedded.modelId, embedded.dims);
		}

		// Prune removed units cleanly when indexing a specific curriculum or full corpus.
		if (curriculumId) {
			const live = liveUnitIdsByScope.get(curriculumId) ?? new Set<string>();
			const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
			if (!snap) {
				vectorStore.deleteByScope("curriculum_unit", curriculumId);
			} else if (live.size === 0) {
				vectorStore.deleteByScope("curriculum_unit", curriculumId);
			}
		} else {
			const allLiveUnits = new Set<string>();
			for (const s of liveUnitIdsByScope.values()) for (const id of s) allLiveUnits.add(id);
			vectorStore.pruneOrphanEntities("curriculum_unit", allLiveUnits);
		}

		return { indexed, skipped, modelId: endpoint.modelId, dims };
	}

	function enqueueCurriculumUnitEmbeddings(curriculumId?: string): void {
		const { endpoint } = resolveEndpoint();
		if (!endpoint || !embeddingScopes().curricula) return;
		const key = curriculumId
			? `curriculum_units:${curriculumId}:${endpoint.modelId}`
			: `curriculum_units_full:${endpoint.modelId}`;
		void embeddingLock()
			.run(key, async () => {
				try {
					await indexCurriculumUnits(curriculumId);
				} catch (err) {
					console.warn(
						"[embeddings] background curriculum unit indexing skipped:",
						err instanceof Error ? err.message : String(err),
					);
				}
			})
			.catch(() => {});
	}

	const corpusRt: CorpusEmbeddingRuntime = {
		resolveEndpoint,
		materialsScopeEnabled: () => embeddingScopes().materials,
		batchSize,
		embedTexts,
		embedQuery,
	};

	function indexCorpusChunkEmbeddings(corpusSourceId?: string, options: { signal?: AbortSignal } = {}) {
		return runIndexCorpusChunkEmbeddings(corpusRt, corpusSourceId, options);
	}

	function enqueueCorpusChunkEmbeddings(corpusSourceId?: string): void {
		runEnqueueCorpusChunkEmbeddings(corpusRt, corpusSourceId);
	}

	function searchCorpusChunksHybrid(
		query: string,
		options: { sourceIds?: readonly string[]; filePath?: string; limit?: number; signal?: AbortSignal } = {},
	) {
		return runSearchCorpusChunksHybrid(corpusRt, query, options);
	}

	/**
	 * Bounded post-merge embedding flush: awaits indexing of newly merged Sky nodes
	 * up to `timeoutMs` (default 8s) so back-to-back extraction batches and multi-file
	 * imports see fresh vectors before the next Auditor pass, while never stalling if
	 * the embedding endpoint is slow or temporarily unavailable.
	 */
	async function flushSkyNodeEmbeddings(
		nodeIds?: readonly string[],
		options: { timeoutMs?: number; signal?: AbortSignal } = {},
	): Promise<boolean> {
		const { endpoint } = resolveEndpoint();
		if (!endpoint) return false;
		const callerSignal = options.signal;
		if (callerSignal?.aborted) return false;
		const timeoutMs = Math.max(50, options.timeoutMs ?? 8_000);
		const isTargeted = Boolean(nodeIds && nodeIds.length > 0);
		const key = isTargeted ? `sky_nodes_flush:${endpoint.modelId}` : `sky_nodes_full:${endpoint.modelId}`;
		const flushController = new AbortController();
		const onCallerAbort = () => flushController.abort(callerSignal?.reason);
		callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
		let timedOut = false;
		const work = embeddingLock()
			.run(key, async () => {
				try {
					await indexSkyNodes(nodeIds, { signal: flushController.signal });
					return true;
				} catch (err) {
					if (flushController.signal.aborted) return false;
					console.warn("[embeddings] post-merge Sky node flush skipped:", err instanceof Error ? err.message : String(err));
					return false;
				}
			})
			.catch(() => false);

		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<boolean>((resolve) => {
			timer = setTimeout(() => {
				timedOut = true;
				flushController.abort(new Error("flush_timeout"));
				console.warn(`[embeddings] post-merge Sky node flush timed out after ${timeoutMs}ms; continuing in background.`);
				resolve(false);
			}, timeoutMs);
			timer.unref?.();
		});
		try {
			const flushed = await Promise.race([work, timeout]);
			if (!flushed && timedOut && isTargeted && !callerSignal?.aborted) {
				enqueueSkyNodeEmbeddings(nodeIds);
			}
			return flushed;
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			callerSignal?.removeEventListener("abort", onCallerAbort);
		}
	}

	async function rebuildAllEmbeddings(options: { signal?: AbortSignal; pruneStaleModels?: boolean } = {}): Promise<{
		processed: number;
		skipped: number;
		total: number;
		modelId: string;
		dims: number | null;
	}> {
		const { endpoint, reason } = resolveEndpoint();
		if (!endpoint) {
			throw new Error(reason ?? "Embedding provider is not configured.");
		}
		const state = rebuildState();
		if (state.running) {
			throw new Error("An embedding rebuild is already running.");
		}

		const controller = new AbortController();
		const externalSignal = options.signal;
		const onExternalAbort = () => controller.abort(externalSignal?.reason);
		externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

		let resolveDone!: () => void;
		state.running = true;
		state.epoch += 1;
		state.processed = 0;
		state.total = 0;
		state.modelId = endpoint.modelId;
		state.controller = controller;
		state.donePromise = new Promise<void>((res) => {
			resolveDone = res;
		});

		try {
			return await embeddingLock().run(`sky_nodes_full:${endpoint.modelId}`, async () => {
				const scopes = embeddingScopes();
				const derived = getCachedDerivedGraph(stores.graphStore);
				const nodes = scopes.sky ? derived.graph.nodes : [];
				const curriculaSnaps = scopes.curricula
					? stores.curriculumStore
							.listCurricula()
							.map((c) => stores.curriculumStore.getCurriculumSnapshot(c.id))
							.filter((s): s is NonNullable<typeof s> => Boolean(s))
					: [];
				const stats = vectorStore.getStats();
				const knownDims = endpoint.dims ?? (stats.activeModelId === endpoint.modelId ? stats.activeDims : null);

				type WorkItem = {
					entityType: "sky_node" | "curriculum_unit";
					entityId: string;
					scopeId: string | null;
					text: string;
					sha: string;
				};

				const workItems: WorkItem[] = [
					...nodes.map((node) => {
						const text = formatSkyNodeEmbeddingText(node);
						return {
							entityType: "sky_node" as const,
							entityId: node.id,
							scopeId: birthSessionOf(node) ?? null,
							text,
							sha: normalizedContentSha256(text),
						};
					}),
					...curriculaSnaps.flatMap((snap) =>
						snap.units.map((unit) => {
							const text = formatCurriculumUnitEmbeddingText(snap.curriculum, unit);
							return {
								entityType: "curriculum_unit" as const,
								entityId: unit.id,
								scopeId: snap.curriculum.id,
								text,
								sha: normalizedContentSha256(text),
							};
						}),
					),
				];

				const liveCorpusSourceIdsList = scopes.materials ? listAllIndexedCorpusSourceIds() : [];
				const materialChunksTotal = liveCorpusSourceIdsList.reduce((acc, sid) => acc + countCorpusChunks(sid), 0);
				const totalWorkCount = workItems.length + materialChunksTotal;
				state.total = totalWorkCount;
				emit("embeddings-changed", {
					status: "running",
					processed: 0,
					total: totalWorkCount,
					modelId: endpoint.modelId,
				});

				let processed = 0;
				let skipped = 0;
				let finalDims: number | null = knownDims;

				const pending: WorkItem[] = [];
				for (const item of workItems) {
					if (
						knownDims &&
						vectorStore.hasMatchingEmbeddings(item.entityType, item.entityId, endpoint.modelId, knownDims, [item.sha])
					) {
						skipped++;
						processed++;
						state.processed = processed;
					} else {
						pending.push(item);
					}
				}

				for (let offset = 0; offset < pending.length; offset += batchSize) {
					controller.signal.throwIfAborted();
					const batch = pending.slice(offset, offset + batchSize);
					const embedded = await embedTexts(
						batch.map((b) => b.text),
						{ signal: controller.signal },
					);
					if (!embedded) break;
					finalDims = embedded.dims;
					const skyBatch: Array<{ entityId: string; scopeId: string | null; chunks: Array<{ chunkIndex: number; contentSha256: string; vector: Float32Array }> }> = [];
					const currBatch: Array<{ entityId: string; scopeId: string | null; chunks: Array<{ chunkIndex: number; contentSha256: string; vector: Float32Array }> }> = [];
					batch.forEach((item, i) => {
						const entry = {
							entityId: item.entityId,
							scopeId: item.scopeId,
							chunks: [{ chunkIndex: 0, contentSha256: item.sha, vector: embedded.vectors[i]! }],
						};
						if (item.entityType === "sky_node") skyBatch.push(entry);
						else currBatch.push(entry);
					});
					if (skyBatch.length > 0) {
						vectorStore.upsertEntityVectorsBatch("sky_node", embedded.modelId, skyBatch);
					}
					if (currBatch.length > 0) {
						vectorStore.upsertEntityVectorsBatch("curriculum_unit", embedded.modelId, currBatch);
					}
					processed += batch.length;
					state.processed = processed;
					vectorStore.setActiveModelMeta(embedded.modelId, embedded.dims);
					emit("embeddings-changed", {
						status: "running",
						processed,
						total: totalWorkCount,
						modelId: endpoint.modelId,
					});
				}

				// Index attached study materials (corpus_chunk) inside the same Sync index pass so progress is honest.
				if (scopes.materials && liveCorpusSourceIdsList.length > 0) {
					const corpusRes = await runIndexCorpusChunkEmbeddings(corpusRt, undefined, {
						signal: controller.signal,
						allowDuringRebuild: true,
						onBatchProgress: (delta) => {
							processed += delta;
							state.processed = processed;
							emit("embeddings-changed", {
								status: "running",
								processed,
								total: totalWorkCount,
								modelId: endpoint.modelId,
							});
						},
					});
					skipped += corpusRes.skipped;
					if (corpusRes.dims !== null) finalDims = corpusRes.dims;
				}

				if (finalDims !== null) {
					if (options.pruneStaleModels !== false) {
						vectorStore.pruneModelMismatch(endpoint.modelId, finalDims);
					}
					vectorStore.setActiveModelMeta(endpoint.modelId, finalDims);
				}

				// Always prune ghost vectors for sky_node, curriculum_unit, and corpus_chunk.
				const liveNodeIds = new Set(nodes.map((n) => n.id));
				vectorStore.pruneOrphanEntities("sky_node", liveNodeIds);
				const liveUnitIds = new Set(curriculaSnaps.flatMap((s) => s.units.map((u) => u.id)));
				vectorStore.pruneOrphanEntities("curriculum_unit", liveUnitIds);
				const liveCorpusSourceIds = new Set(listAllIndexedCorpusSourceIds());
				vectorStore.pruneOrphanEntities("corpus_chunk", liveCorpusSourceIds);

				emit("embeddings-changed", {
					status: "done",
					processed,
					total: totalWorkCount,
					modelId: endpoint.modelId,
				});

				return {
					processed,
					skipped,
					total: totalWorkCount,
					modelId: endpoint.modelId,
					dims: finalDims,
				};
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			emit("embeddings-changed", {
				status: "error",
				processed: state.processed,
				total: state.total,
				modelId: endpoint.modelId,
				error: message,
			});
			throw err;
		} finally {
			externalSignal?.removeEventListener("abort", onExternalAbort);
			state.running = false;
			state.controller = null;
			state.donePromise = null;
			resolveDone();
		}
	}

	function getEmbeddingStatus(): EmbeddingProviderStatus {
		const { enabled, endpoint, reason } = resolveEndpoint();
		const stats = vectorStore.getStats();
		const state = rebuildState();
		return {
			enabled,
			available: Boolean(endpoint),
			provider: endpoint?.provider ?? null,
			modelId: endpoint?.modelId ?? null,
			dims: endpoint?.dims ?? (stats.activeModelId === endpoint?.modelId ? stats.activeDims : null),
			...(reason ? { reason } : {}),
			indexedCounts: stats.countsByType,
			activeIndexedModelId: stats.activeModelId,
			activeIndexedDims: stats.activeDims,
			rebuilding: state.running,
			...(state.running ? { progress: { processed: state.processed, total: state.total } } : {}),
		};
	}

	async function getEmbeddingStatusAsync(options?: { signal?: AbortSignal }): Promise<EmbeddingProviderStatus> {
		const base = getEmbeddingStatus();
		if (!base.enabled || !base.available) return base;
		const { endpoint } = resolveEndpoint();
		if (endpoint?.provider === "ollama_local" && endpoint.baseUrl) {
			const reachable = await checkOllamaReachable(endpoint.baseUrl, options?.signal);
			if (!reachable) {
				return {
					...base,
					available: false,
					reason: `Ollama server unreachable at ${endpoint.baseUrl}. Start Ollama or check the URL.`,
				};
			}
		}
		return base;
	}

	return {
		resolveEndpoint,
		getEmbeddingStatus,
		getEmbeddingStatusAsync,
		embedTexts,
		embedQuery,
		clearQueryCooldown,
		indexSkyNodes,
		enqueueSkyNodeEmbeddings,
		flushSkyNodeEmbeddings,
		indexCurriculumUnits,
		enqueueCurriculumUnitEmbeddings,
		indexCorpusChunkEmbeddings,
		enqueueCorpusChunkEmbeddings,
		searchCorpusChunksHybrid,
		rebuildAllEmbeddings,
	};
}

export const embeddingService = createEmbeddingService();

registerEmbeddingsCapabilityProbe(async () => {
	const st = await embeddingService.getEmbeddingStatusAsync();
	const staleCount =
		st.activeIndexedModelId && st.modelId && st.activeIndexedModelId !== st.modelId
			? Object.values(st.indexedCounts ?? {}).reduce((a, b) => a + b, 0)
			: 0;
	return {
		enabled: st.enabled,
		available: st.available,
		provider: st.provider,
		model: st.modelId,
		dims: st.dims,
		reason: st.reason ?? (st.available ? `Ready (${st.modelId})` : "Semantic search embeddings are disabled (Porter FTS5 active)."),
		staleCount,
		indexedCounts: st.indexedCounts ?? {},
	};
});
