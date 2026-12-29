/**
 * Corpus-chunk vector indexing and hybrid (Porter FTS5 + Float16 cosine RRF)
 * retrieval extracted from `src/server/embeddings.ts` to keep every server
 * module cleanly under the 1,000-LOC hygiene ceiling.
 */
import { reciprocalRankFusion } from "../core/embeddings.ts";
import {
	getCorpusChunkBySourceAndIndex,
	listAllIndexedCorpusSourceIds,
	listCorpusChunksForSource,
	searchCorpusChunksFts,
	type CorpusChunkSearchHit,
} from "../store/corpus-chunks.ts";
import { vectorStore } from "../store/vectors.ts";
import { embeddingLock, rebuildState, waitForActiveRebuild, type ResolvedEmbeddingEndpoint } from "./embeddings-helpers.ts";

export interface CorpusEmbeddingRuntime {
	resolveEndpoint: () => { enabled: boolean; endpoint: ResolvedEmbeddingEndpoint | null; reason?: string };
	materialsScopeEnabled: () => boolean;
	batchSize: number;
	embedTexts: (
		texts: readonly string[],
		options?: { signal?: AbortSignal; maxRetries?: number; timeoutMs?: number },
	) => Promise<{ modelId: string; dims: number; vectors: Float32Array[] } | null>;
	embedQuery: (
		query: string,
		options?: { signal?: AbortSignal; timeoutMs?: number; bypassCooldown?: boolean },
	) => Promise<{ modelId: string; dims: number; vector: Float32Array } | null>;
}

export async function runIndexCorpusChunkEmbeddings(
	rt: CorpusEmbeddingRuntime,
	corpusSourceId?: string,
	options: { signal?: AbortSignal; allowDuringRebuild?: boolean; onBatchProgress?: (count: number) => void } = {},
): Promise<{ indexed: number; skipped: number; modelId: string | null; dims: number | null }> {
	if (!options.allowDuringRebuild) {
		await waitForActiveRebuild(options.signal);
	}
	const epochAtStart = rebuildState().epoch;
	const { endpoint } = rt.resolveEndpoint();
	if (!endpoint || !rt.materialsScopeEnabled()) {
		return { indexed: 0, skipped: 0, modelId: null, dims: null };
	}

	const sourceIds = corpusSourceId ? [corpusSourceId] : listAllIndexedCorpusSourceIds();
	const stats = vectorStore.getStats();
	const knownDims = (stats.activeModelId === endpoint.modelId ? stats.activeDims : null) ?? endpoint.dims;

	let indexed = 0;
	let skipped = 0;
	let dims: number | null = knownDims;

	for (const srcId of sourceIds) {
		if (!options.allowDuringRebuild && (rebuildState().running || rebuildState().epoch !== epochAtStart)) break;
		const chunks = listCorpusChunksForSource(srcId);
		if (chunks.length === 0) {
			vectorStore.deleteEntity("corpus_chunk", srcId);
			continue;
		}
		const shas = chunks.map((c) => c.contentSha256);
		if (knownDims && vectorStore.hasMatchingEmbeddings("corpus_chunk", srcId, endpoint.modelId, knownDims, shas)) {
			skipped += chunks.length;
			options.onBatchProgress?.(chunks.length);
			continue;
		}
		const vectors: Float32Array[] = [];
		let modelId = endpoint.modelId;
		let aborted = false;
		for (let offset = 0; offset < chunks.length; offset += rt.batchSize) {
			if (!options.allowDuringRebuild && (rebuildState().running || rebuildState().epoch !== epochAtStart)) {
				aborted = true;
				break;
			}
			const batch = chunks.slice(offset, offset + rt.batchSize);
			const embedded = await rt.embedTexts(
				batch.map((c) => c.contextualText),
				options,
			);
			if (!embedded) {
				aborted = true;
				break;
			}
			modelId = embedded.modelId;
			dims = embedded.dims;
			vectors.push(...embedded.vectors);
			options.onBatchProgress?.(batch.length);
		}
		if (aborted || vectors.length !== chunks.length) break;
		vectorStore.upsertEntityVectors(
			"corpus_chunk",
			srcId,
			srcId,
			modelId,
			chunks.map((c, idx) => ({
				chunkIndex: c.chunkIndex,
				contentSha256: c.contentSha256,
				vector: vectors[idx]!,
			})),
		);
		if (dims !== null) vectorStore.setActiveModelMeta(modelId, dims);
		indexed += chunks.length;
	}

	if (!corpusSourceId) {
		vectorStore.pruneOrphanEntities("corpus_chunk", new Set(sourceIds));
	}

	return { indexed, skipped, modelId: endpoint.modelId, dims };
}

export function runEnqueueCorpusChunkEmbeddings(rt: CorpusEmbeddingRuntime, corpusSourceId?: string): void {
	const { endpoint } = rt.resolveEndpoint();
	if (!endpoint || !rt.materialsScopeEnabled()) return;
	const key = corpusSourceId
		? `corpus_chunks:${corpusSourceId}:${endpoint.modelId}`
		: `corpus_chunks_full:${endpoint.modelId}`;
	void embeddingLock()
		.run(key, async () => {
			try {
				await runIndexCorpusChunkEmbeddings(rt, corpusSourceId);
			} catch (err) {
				console.warn(
					"[embeddings] background corpus chunk indexing skipped:",
					err instanceof Error ? err.message : String(err),
				);
			}
		})
		.catch(() => {});
}

export async function runSearchCorpusChunksHybrid(
	rt: CorpusEmbeddingRuntime,
	query: string,
	options: { sourceIds?: readonly string[]; filePath?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<{ hits: CorpusChunkSearchHit[]; semanticUsed: boolean }> {
	const limit = Math.max(1, Math.min(options.limit ?? 8, 30));
	const overFetch = Math.min(limit * 3, 40);
	const lexical = searchCorpusChunksFts(query, {
		sourceIds: options.sourceIds,
		filePath: options.filePath,
		limit: overFetch,
	});
	const fileFilter = options.filePath?.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "") || null;

	const canUseSemantic =
		rt.materialsScopeEnabled() &&
		vectorStore.hasVectorsForEntityType("corpus_chunk") &&
		rt.resolveEndpoint().endpoint !== null;
	if (!canUseSemantic) {
		return { hits: lexical.slice(0, limit), semanticUsed: false };
	}

	let queryVec: { modelId: string; dims: number; vector: Float32Array } | null = null;
	try {
		queryVec = await rt.embedQuery(query, { signal: options.signal });
	} catch {
		return { hits: lexical.slice(0, limit), semanticUsed: false };
	}
	if (!queryVec) {
		return { hits: lexical.slice(0, limit), semanticUsed: false };
	}

	const semantic = vectorStore.searchVectors(
		"corpus_chunk",
		queryVec.modelId,
		queryVec.dims,
		queryVec.vector,
		{
			...(options.sourceIds && options.sourceIds.length > 0 ? { scopeIds: options.sourceIds } : {}),
			minScore: 0.35,
			limit: fileFilter ? Math.min(overFetch * 3, 120) : overFetch,
		},
	);
	if (semantic.length === 0) {
		return { hits: lexical.slice(0, limit), semanticUsed: true };
	}

	const lexById = new Map(lexical.map((h) => [h.chunkId, h]));
	const semIds = semantic.map((h) => ({ id: `${h.entityId}#c${h.chunkIndex}` }));
	const lists: Array<ReadonlyArray<{ id: string }>> = [];
	if (lexical.length > 0) lists.push(lexical.map((h) => ({ id: h.chunkId })));
	lists.push(semIds);
	const fused = reciprocalRankFusion(lists, 60);

	const merged: CorpusChunkSearchHit[] = [];
	for (const [chunkId, rrfScore] of fused) {
		const lex = lexById.get(chunkId);
		if (lex) {
			merged.push({ ...lex, score: rrfScore });
		} else {
			const sep = chunkId.lastIndexOf("#c");
			if (sep <= 0) continue;
			const srcId = chunkId.slice(0, sep);
			const cIdx = Number(chunkId.slice(sep + 2));
			if (!Number.isInteger(cIdx)) continue;
			const rec = getCorpusChunkBySourceAndIndex(srcId, cIdx);
			if (!rec) continue;
			if (fileFilter) {
				const first = rec.sectionPath[0]?.replace(/\\/g, "/") ?? "";
				if (first !== fileFilter && first.toLowerCase() !== fileFilter.toLowerCase()) continue;
			}
			const rawSnippet = rec.text.replace(/\s+/g, " ").trim();
			merged.push({
				chunkId: rec.id,
				corpusSourceId: rec.corpusSourceId,
				sourceTitle: rec.sourceTitle,
				chunkIndex: rec.chunkIndex,
				sectionPath: rec.sectionPath,
				pageStart: rec.pageStart,
				pageEnd: rec.pageEnd,
				lineStart: rec.lineStart,
				lineEnd: rec.lineEnd,
				snippet: rawSnippet.length > 260 ? `${rawSnippet.slice(0, 259)}…` : rawSnippet,
				score: rrfScore,
			});
		}
		if (merged.length >= limit) break;
	}
	return { hits: merged, semanticUsed: true };
}
