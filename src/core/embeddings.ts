/**
 * Pure, browser-safe vector math, IEEE-754 Float16 serialization, mean pooling,
 * and Reciprocal Rank Fusion (RRF) for Chalk & Sky's hybrid semantic index.
 *
 * Mandatory invariants:
 *  - Every vector (single-chunk, mean-pooled, and query) is validated for
 *    finite values and L2-normalized in Float64 BEFORE Float16 encoding.
 *  - Encoded Float16 BLOBs are little-endian `Uint8Array` (`byteLength === dims * 2`).
 */

import type { EmbeddingProviderId } from "./settings.ts";

export const EMBEDDING_ENTITY_TYPES = [
	"sky_node",
	"chat_message",
	"side_note",
	"corpus_chunk",
	"study_note",
	"curriculum_unit",
] as const;

export type EmbeddingEntityType = (typeof EMBEDDING_ENTITY_TYPES)[number];

export interface EmbeddingModelCatalogEntry {
	readonly id: string;
	readonly provider: EmbeddingProviderId;
	/** Undefined selects the provider's default model. */
	readonly model?: string;
	readonly name: string;
	readonly providerLabel: string;
	/** Cloud API key id checked in `/api/keys`, or null for auto/local/custom. */
	readonly envVar: string | null;
	readonly dimsHint?: number;
	/** True ONLY for Matryoshka models that accept explicit `dimensions` / `outputDimensionality`. */
	readonly supportsCustomDims?: boolean;
}

/** Curated zero-native-dep embedding model catalog shared by Settings UI. */
export const EMBEDDING_MODEL_CATALOG: readonly EmbeddingModelCatalogEntry[] = [
	{
		id: "auto",
		provider: "auto",
		name: "Automatic (best available)",
		providerLabel: "Auto",
		envVar: null,
	},
	{
		id: "openai:text-embedding-3-small",
		provider: "openai",
		model: "text-embedding-3-small",
		name: "text-embedding-3-small",
		providerLabel: "OpenAI",
		envVar: "OPENAI_API_KEY",
		dimsHint: 768,
		supportsCustomDims: true,
	},
	{
		id: "openai:text-embedding-3-large",
		provider: "openai",
		model: "text-embedding-3-large",
		name: "text-embedding-3-large",
		providerLabel: "OpenAI",
		envVar: "OPENAI_API_KEY",
		dimsHint: 768,
		supportsCustomDims: true,
	},
	{
		id: "google:gemini-embedding-001",
		provider: "google",
		model: "gemini-embedding-001",
		name: "gemini-embedding-001",
		providerLabel: "Google",
		envVar: "GEMINI_API_KEY",
		dimsHint: 768,
		supportsCustomDims: true,
	},
	{
		id: "openrouter:openai/text-embedding-3-small",
		provider: "openrouter",
		model: "openai/text-embedding-3-small",
		name: "openai/text-embedding-3-small",
		providerLabel: "OpenRouter",
		envVar: "OPENROUTER_API_KEY",
		dimsHint: 768,
	},
	{
		id: "openrouter:openai/text-embedding-3-large",
		provider: "openrouter",
		model: "openai/text-embedding-3-large",
		name: "openai/text-embedding-3-large",
		providerLabel: "OpenRouter",
		envVar: "OPENROUTER_API_KEY",
		dimsHint: 768,
	},
	{
		id: "ollama_local:nomic-embed-text",
		provider: "ollama_local",
		model: "nomic-embed-text",
		name: "nomic-embed-text",
		providerLabel: "Ollama (local)",
		envVar: null,
	},
	{
		id: "ollama_local:mxbai-embed-large",
		provider: "ollama_local",
		model: "mxbai-embed-large",
		name: "mxbai-embed-large",
		providerLabel: "Ollama (local)",
		envVar: null,
	},
	{
		id: "ollama_local:bge-m3",
		provider: "ollama_local",
		model: "bge-m3",
		name: "bge-m3",
		providerLabel: "Ollama (local)",
		envVar: null,
	},
	{
		id: "ollama_local:all-minilm",
		provider: "ollama_local",
		model: "all-minilm",
		name: "all-minilm",
		providerLabel: "Ollama (local)",
		envVar: null,
	},
	{
		id: "custom",
		provider: "custom",
		name: "Custom endpoint default",
		providerLabel: "Custom",
		envVar: null,
	},
] as const;

/** Exact match against the curated catalog (returns undefined for custom/unlisted model overrides). */
export function findExactEmbeddingCatalogEntry(
	provider: EmbeddingProviderId,
	model: string | undefined,
): EmbeddingModelCatalogEntry | undefined {
	const trimmed = model?.trim();
	if (!trimmed) return undefined;
	return EMBEDDING_MODEL_CATALOG.find((e) => e.provider === provider && e.model === trimmed);
}

/** True ONLY when the exact `(provider, model)` entry supports custom Matryoshka output dimensions. */
export function supportsCustomEmbeddingDims(
	provider: EmbeddingProviderId,
	model: string | undefined,
): boolean {
	return findExactEmbeddingCatalogEntry(provider, model)?.supportsCustomDims === true;
}

/** Match persisted `{ provider, model }` settings to a curated catalog entry when present. */
export function findEmbeddingCatalogEntry(
	provider: EmbeddingProviderId,
	model: string | undefined,
): EmbeddingModelCatalogEntry | undefined {
	const trimmed = model?.trim();
	if (provider === "auto") {
		return EMBEDDING_MODEL_CATALOG.find((e) => e.provider === "auto");
	}
	if (trimmed) {
		const exact = EMBEDDING_MODEL_CATALOG.find((e) => e.provider === provider && e.model === trimmed);
		if (exact) return exact;
	}
	return EMBEDDING_MODEL_CATALOG.find((e) => e.provider === provider);
}

export interface VectorSearchHit {
	readonly entityType: EmbeddingEntityType;
	readonly entityId: string;
	readonly chunkIndex: number;
	readonly scopeId: string | null;
	readonly score: number;
}

export interface EmbeddingProviderStatus {
	readonly enabled: boolean;
	readonly available: boolean;
	readonly provider: string | null;
	readonly modelId: string | null;
	readonly dims: number | null;
	readonly reason?: string;
	readonly indexedCounts?: Record<string, number>;
	readonly activeIndexedModelId?: string | null;
	readonly activeIndexedDims?: number | null;
	readonly rebuilding?: boolean;
	readonly progress?: { processed: number; total: number };
}

/**
 * Validate that every component is finite and return an L2-normalized Float32Array
 * computed in Float64 precision. Throws on empty, non-finite, or zero-norm vectors.
 */
export function normalizeVectorL2(vec: ArrayLike<number>): Float32Array {
	const len = vec.length;
	if (len === 0) {
		throw new Error("Embedding vector must not be empty.");
	}
	let sumSq = 0;
	for (let i = 0; i < len; i++) {
		const v = vec[i]!;
		if (!Number.isFinite(v)) {
			throw new Error(`Embedding vector contains non-finite value at index ${i}.`);
		}
		sumSq += v * v;
	}
	const norm = Math.sqrt(sumSq);
	if (!(norm > 0) || !Number.isFinite(norm)) {
		throw new Error("Embedding vector has zero L2 norm.");
	}
	const out = new Float32Array(len);
	const inv = 1 / norm;
	for (let i = 0; i < len; i++) {
		out[i] = vec[i]! * inv;
	}
	return out;
}

const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);

/** Convert a single finite float32 to IEEE-754 binary16 (round-to-nearest-even). */
function float32ToHalfBits(val: number): number {
	f32View[0] = val;
	const x = u32View[0]!;
	const sign = (x >>> 16) & 0x8000;
	const exp = (x >>> 23) & 0xff;
	const mant = x & 0x007fffff;

	if (exp === 0xff) {
		// Inf or NaN (should never occur for normalized finite vectors, clamp to max finite)
		return sign | 0x7bff;
	}
	const newExp = exp - 127 + 15;
	if (newExp >= 31) {
		return sign | 0x7bff; // clamp to max finite half (65504)
	}
	if (newExp <= 0) {
		if (newExp < -10) return sign;
		const fullMant = mant | 0x00800000;
		const shift = 14 - newExp;
		let halfMant = fullMant >>> shift;
		const remainder = fullMant & ((1 << shift) - 1);
		const halfway = 1 << (shift - 1);
		if (remainder > halfway || (remainder === halfway && (halfMant & 1) === 1)) {
			halfMant++;
		}
		return sign | halfMant;
	}
	let half = sign | (newExp << 10) | (mant >>> 13);
	const rem = mant & 0x1fff;
	if (rem > 0x1000 || (rem === 0x1000 && (half & 1) === 1)) {
		half++;
	}
	return half;
}

/** Convert an IEEE-754 binary16 bit pattern back to float32. */
function halfBitsToFloat32(bits: number): number {
	const sign = (bits & 0x8000) !== 0 ? -1 : 1;
	const exp = (bits >>> 10) & 0x1f;
	const mant = bits & 0x03ff;
	if (exp === 0) {
		if (mant === 0) return sign === -1 ? -0 : 0;
		return sign * Math.pow(2, -14) * (mant / 1024);
	}
	if (exp === 31) {
		return mant === 0 ? sign * Infinity : NaN;
	}
	return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

/**
 * L2-normalize `vec` in Float64, then encode as little-endian IEEE-754 Float16 bytes.
 * Guaranteed output length: `vec.length * 2`.
 */
export function encodeFloat16(vec: ArrayLike<number>): Uint8Array {
	const normalized = normalizeVectorL2(vec);
	const bytes = new Uint8Array(normalized.length * 2);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let i = 0; i < normalized.length; i++) {
		view.setUint16(i * 2, float32ToHalfBits(normalized[i]!), true);
	}
	return bytes;
}

/** Decode little-endian IEEE-754 Float16 bytes back into a `Float32Array`. */
export function decodeFloat16(bytes: Uint8Array): Float32Array {
	if (bytes.byteLength % 2 !== 0) {
		throw new Error(`Invalid Float16 buffer length (${bytes.byteLength}); expected even byte count.`);
	}
	const dims = bytes.byteLength / 2;
	const out = new Float32Array(dims);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let i = 0; i < dims; i++) {
		out[i] = halfBitsToFloat32(view.getUint16(i * 2, true));
	}
	return out;
}

/** Cosine similarity for two L2-normalized Float32 vectors of identical dimension. */
export function dotProductNormalized(a: Float32Array, b: Float32Array): number {
	const len = a.length;
	if (len !== b.length || len === 0) return 0;
	let sum = 0;
	for (let i = 0; i < len; i++) {
		sum += a[i]! * b[i]!;
	}
	return sum;
}

/**
 * Mean-pool multiple chunk embeddings in Float64:
 *  1. L2-normalize each chunk vector individually in Float64.
 *  2. Average element-wise in Float64.
 *  3. L2-normalize the final pooled vector in Float64.
 */
export function meanPoolEmbeddings(vectors: readonly ArrayLike<number>[]): Float32Array {
	if (vectors.length === 0) {
		throw new Error("Cannot mean-pool an empty embedding list.");
	}
	const dims = vectors[0]!.length;
	if (dims === 0) {
		throw new Error("Cannot mean-pool zero-dimensional vectors.");
	}
	if (vectors.length === 1) {
		return normalizeVectorL2(vectors[0]!);
	}
	const acc = new Float64Array(dims);
	for (let vIdx = 0; vIdx < vectors.length; vIdx++) {
		const raw = vectors[vIdx]!;
		if (raw.length !== dims) {
			throw new Error(`Dimension mismatch during mean pooling: expected ${dims}, got ${raw.length}.`);
		}
		// Compute per-chunk L2 norm in Float64
		let sumSq = 0;
		for (let i = 0; i < dims; i++) {
			const val = raw[i]!;
			if (!Number.isFinite(val)) {
				throw new Error(`Non-finite embedding value at chunk ${vIdx}, index ${i}.`);
			}
			sumSq += val * val;
		}
		const norm = Math.sqrt(sumSq);
		if (!(norm > 0) || !Number.isFinite(norm)) {
			throw new Error(`Zero-norm embedding vector at chunk ${vIdx}.`);
		}
		const inv = 1 / norm;
		for (let i = 0; i < dims; i++) {
			acc[i]! += raw[i]! * inv;
		}
	}
	const scale = 1 / vectors.length;
	for (let i = 0; i < dims; i++) {
		acc[i]! *= scale;
	}
	return normalizeVectorL2(acc);
}

/**
 * Reciprocal Rank Fusion (`RRF(id) = sum(1 / (k + rank_i))`, 1-based ranks).
 */
export function reciprocalRankFusion(
	rankedLists: ReadonlyArray<ReadonlyArray<{ id: string }>>,
	k = 60,
): Map<string, number> {
	const scores = new Map<string, number>();
	for (const list of rankedLists) {
		const seenInList = new Set<string>();
		let rank = 0;
		for (const item of list) {
			if (seenInList.has(item.id)) continue;
			seenInList.add(item.id);
			rank++;
			scores.set(item.id, (scores.get(item.id) ?? 0) + 1 / (k + rank));
		}
	}
	return scores;
}
