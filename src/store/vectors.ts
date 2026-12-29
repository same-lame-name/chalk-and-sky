/**
 * SQLite VectorStore (`vector_embeddings` + `vector_meta` in `workbench.db`).
 *
 * Stores L2-normalized IEEE-754 Float16 BLOBs (`byteLength === dims * 2`) with:
 *  - Atomic swap (`BEGIN IMMEDIATE ... DELETE + INSERT ... COMMIT`) AFTER all
 *    vectors are validated and encoded (never deletes before embeddings succeed).
 *  - Exact rebuild skip check on `(content_sha256, model_id, dims)`.
 *  - Dimension & model guard on every cosine scan (`WHERE entity_type = ? AND model_id = ? AND dims = ?`).
 *  - In-process LRU cache of decoded `Float32Array` slices per `(resolvedDir, entityType, modelId, dims)`,
 *    invalidated immediately on any write or delete for that partition.
 */

import type { DatabaseSync } from "node:sqlite";
import {
	decodeFloat16,
	dotProductNormalized,
	encodeFloat16,
	normalizeVectorL2,
	type EmbeddingEntityType,
	type VectorSearchHit,
} from "../core/embeddings.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";

export interface VectorChunkWrite {
	readonly chunkIndex: number;
	readonly contentSha256: string;
	readonly vector: ArrayLike<number>;
}

export interface VectorEntityBatchWrite {
	readonly entityId: string;
	readonly scopeId: string | null;
	readonly chunks: readonly VectorChunkWrite[];
}

export interface VectorSearchOptions {
	readonly scopeIds?: readonly string[];
	readonly minScore?: number;
	readonly limit?: number;
}

export interface VectorStoreStats {
	readonly totalRows: number;
	readonly countsByType: Record<string, number>;
	readonly activeModelId: string | null;
	readonly activeDims: number | null;
}

interface CachedVectorRow {
	readonly entityId: string;
	readonly chunkIndex: number;
	readonly scopeId: string | null;
	readonly vec: Float32Array;
}

const MAX_CACHE_ENTRIES = 16;

interface VectorCacheGlobal {
	__lhVectorScanCache?: Map<string, CachedVectorRow[]>;
}

function scanCache(): Map<string, CachedVectorRow[]> {
	const g = globalThis as typeof globalThis & VectorCacheGlobal;
	return (g.__lhVectorScanCache ??= new Map());
}

function cacheKeyOf(resolvedDir: string, entityType: EmbeddingEntityType, modelId: string, dims: number): string {
	return `${resolvedDir}\0${entityType}\0${modelId}\0${dims}`;
}

function invalidateCache(resolvedDir: string, entityType?: EmbeddingEntityType): void {
	const cache = scanCache();
	const prefix = entityType ? `${resolvedDir}\0${entityType}\0` : `${resolvedDir}\0`;
	for (const key of cache.keys()) {
		if (key.startsWith(prefix)) cache.delete(key);
	}
}

/**
 * Invalidate in-process decoded vector scan caches (e.g. after deleting a chat
 * inside a shared SQLite transaction). When `resolvedDir` is omitted, clears
 * all cached partitions.
 */
export function invalidateVectorScanCache(resolvedDir?: string, entityType?: EmbeddingEntityType): void {
	if (!resolvedDir) {
		scanCache().clear();
		return;
	}
	invalidateCache(resolvedDir, entityType);
}

/**
 * Delete vectors scoped to `scopeId` inside an active SQLite transaction.
 * Callers MUST invoke `invalidateVectorScanCache(resolvedDir)` after commit so
 * decoded scan caches never serve deleted chat or side-note vectors.
 */
export function deleteVectorsByScopeTx(
	db: DatabaseSync,
	scopeId: string,
	entityTypes?: readonly EmbeddingEntityType[],
): number {
	if (entityTypes && entityTypes.length > 0) {
		const placeholders = entityTypes.map(() => "?").join(", ");
		const res = db
			.prepare(`DELETE FROM vector_embeddings WHERE scope_id = ? AND entity_type IN (${placeholders})`)
			.run(scopeId, ...entityTypes);
		return Number(res.changes);
	}
	const res = db.prepare(`DELETE FROM vector_embeddings WHERE scope_id = ?`).run(scopeId);
	return Number(res.changes);
}

function getCachedRows(
	resolvedDir: string,
	entityType: EmbeddingEntityType,
	modelId: string,
	dims: number,
	loader: () => CachedVectorRow[],
): CachedVectorRow[] {
	const cache = scanCache();
	const key = cacheKeyOf(resolvedDir, entityType, modelId, dims);
	const existing = cache.get(key);
	if (existing) {
		// LRU refresh
		cache.delete(key);
		cache.set(key, existing);
		return existing;
	}
	const loaded = loader();
	cache.set(key, loaded);
	while (cache.size > MAX_CACHE_ENTRIES) {
		const oldest = cache.keys().next().value;
		if (oldest === undefined) break;
		cache.delete(oldest);
	}
	return loaded;
}

function deleteEntityIdsTx(
	db: DatabaseSync,
	entityType: EmbeddingEntityType,
	entityIds: readonly string[],
): number {
	let deleted = 0;
	for (let i = 0; i < entityIds.length; i += 400) {
		const chunk = entityIds.slice(i, i + 400);
		const placeholders = chunk.map(() => "?").join(", ");
		const res = db
			.prepare(`DELETE FROM vector_embeddings WHERE entity_type = ? AND entity_id IN (${placeholders})`)
			.run(entityType, ...chunk);
		deleted += Number(res.changes);
	}
	return deleted;
}

export const vectorStore = {
	/**
	 * Atomically replace all chunks for `(entityType, entityId)`.
	 * Encodes & L2-normalizes every chunk FIRST so any invalid vector throws
	 * BEFORE touching SQLite.
	 */
	upsertEntityVectors(
		entityType: EmbeddingEntityType,
		entityId: string,
		scopeId: string | null,
		modelId: string,
		chunks: readonly VectorChunkWrite[],
	): void {
		if (chunks.length === 0) return;
		const encoded = chunks.map((chunk) => {
			const blob = encodeFloat16(chunk.vector);
			const dims = chunk.vector.length;
			if (blob.byteLength !== dims * 2) {
				throw new Error(`Float16 encoding invariant violated: byteLength ${blob.byteLength} !== ${dims * 2}`);
			}
			return {
				chunkIndex: chunk.chunkIndex,
				contentSha256: chunk.contentSha256,
				dims,
				blob,
			};
		});
		const expectedDims = encoded[0]!.dims;
		for (const item of encoded) {
			if (item.dims !== expectedDims) {
				throw new Error(`Inconsistent chunk dimensions (${item.dims} vs ${expectedDims}) for ${entityId}.`);
			}
		}

		const now = new Date().toISOString();
		withDb((db, resolvedDir) => {
			withTransaction(db, () => {
				db.prepare(`DELETE FROM vector_embeddings WHERE entity_type = ? AND entity_id = ?`).run(
					entityType,
					entityId,
				);
				const ins = db.prepare(
					`INSERT INTO vector_embeddings (
						entity_type, entity_id, chunk_index, scope_id, model_id, dims, content_sha256, vec_blob, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				);
				for (const item of encoded) {
					ins.run(
						entityType,
						entityId,
						item.chunkIndex,
						scopeId,
						modelId,
						item.dims,
						item.contentSha256,
						item.blob,
						now,
					);
				}
			});
			invalidateCache(resolvedDir, entityType);
		});
	},

	/**
	 * Atomically replace all chunks for a batch of entities of the same `entityType`
	 * inside a SINGLE SQLite transaction and ONE cache invalidation.
	 * Encodes & validates every chunk BEFORE opening the transaction.
	 */
	upsertEntityVectorsBatch(
		entityType: EmbeddingEntityType,
		modelId: string,
		items: readonly VectorEntityBatchWrite[],
	): void {
		if (items.length === 0) return;
		const prepared: Array<{
			entityId: string;
			scopeId: string | null;
			encoded: Array<{ chunkIndex: number; contentSha256: string; dims: number; blob: Uint8Array }>;
		}> = [];
		for (const item of items) {
			if (item.chunks.length === 0) continue;
			const encoded = item.chunks.map((chunk) => {
				const blob = encodeFloat16(chunk.vector);
				const dims = chunk.vector.length;
				if (blob.byteLength !== dims * 2) {
					throw new Error(`Float16 encoding invariant violated: byteLength ${blob.byteLength} !== ${dims * 2}`);
				}
				return {
					chunkIndex: chunk.chunkIndex,
					contentSha256: chunk.contentSha256,
					dims,
					blob,
				};
			});
			const expectedDims = encoded[0]!.dims;
			for (const entry of encoded) {
				if (entry.dims !== expectedDims) {
					throw new Error(`Inconsistent chunk dimensions (${entry.dims} vs ${expectedDims}) for ${item.entityId}.`);
				}
			}
			prepared.push({ entityId: item.entityId, scopeId: item.scopeId, encoded });
		}
		if (prepared.length === 0) return;

		const now = new Date().toISOString();
		withDb((db, resolvedDir) => {
			withTransaction(db, () => {
				const del = db.prepare(`DELETE FROM vector_embeddings WHERE entity_type = ? AND entity_id = ?`);
				const ins = db.prepare(
					`INSERT INTO vector_embeddings (
						entity_type, entity_id, chunk_index, scope_id, model_id, dims, content_sha256, vec_blob, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				);
				for (const item of prepared) {
					del.run(entityType, item.entityId);
					for (const chunk of item.encoded) {
						ins.run(
							entityType,
							item.entityId,
							chunk.chunkIndex,
							item.scopeId,
							modelId,
							chunk.dims,
							chunk.contentSha256,
							chunk.blob,
							now,
						);
					}
				}
			});
			invalidateCache(resolvedDir, entityType);
		});
	},

	/** Cheap O(1) indexed check for whether at least one vector row exists for `entityType`. */
	hasVectorsForEntityType(entityType: EmbeddingEntityType): boolean {
		return withDb((db) => {
			const row = db
				.prepare(`SELECT 1 AS found FROM vector_embeddings WHERE entity_type = ? LIMIT 1`)
				.get(entityType) as { found?: number } | undefined;
			return row?.found === 1;
		});
	},

	/**
	 * Rebuild-skip predicate: returns `true` ONLY when stored chunks match
	 * count AND every single `(content_sha256, model_id, dims)` matches.
	 * Never skips on `content_sha256` alone — switching `model_id` or `dims`
	 * always triggers re-embedding.
	 */
	hasMatchingEmbeddings(
		entityType: EmbeddingEntityType,
		entityId: string,
		modelId: string,
		dims: number,
		chunkShas: readonly string[],
	): boolean {
		if (chunkShas.length === 0) return false;
		return withDb((db) => {
			const rows = db
				.prepare(
					`SELECT chunk_index, model_id, dims, content_sha256
					 FROM vector_embeddings
					 WHERE entity_type = ? AND entity_id = ?
					 ORDER BY chunk_index ASC`,
				)
				.all(entityType, entityId) as Array<{
				chunk_index: number;
				model_id: string;
				dims: number;
				content_sha256: string;
			}>;
			if (rows.length !== chunkShas.length) return false;
			for (let i = 0; i < chunkShas.length; i++) {
				const r = rows[i]!;
				if (
					r.chunk_index !== i ||
					r.model_id !== modelId ||
					r.dims !== dims ||
					r.content_sha256 !== chunkShas[i]
				) {
					return false;
				}
			}
			return true;
		});
	},

	deleteEntity(entityType: EmbeddingEntityType, entityId: string): number {
		return withDb((db, resolvedDir) => {
			const res = db
				.prepare(`DELETE FROM vector_embeddings WHERE entity_type = ? AND entity_id = ?`)
				.run(entityType, entityId);
			const changes = Number(res.changes);
			if (changes > 0) invalidateCache(resolvedDir, entityType);
			return changes;
		});
	},

	deleteEntities(entityType: EmbeddingEntityType, entityIds: readonly string[]): number {
		if (entityIds.length === 0) return 0;
		const uniqueIds = [...new Set(entityIds)];
		return withDb((db, resolvedDir) => {
			const totalDeleted = withTransaction(db, () => deleteEntityIdsTx(db, entityType, uniqueIds));
			if (totalDeleted > 0) invalidateCache(resolvedDir, entityType);
			return totalDeleted;
		});
	},

	pruneOrphanEntities(entityType: EmbeddingEntityType, liveEntityIds: ReadonlySet<string>): number {
		return withDb((db, resolvedDir) => {
			const rows = db
				.prepare(`SELECT DISTINCT entity_id FROM vector_embeddings WHERE entity_type = ?`)
				.all(entityType) as Array<{ entity_id: string }>;
			const orphans: string[] = [];
			for (const row of rows) {
				if (!liveEntityIds.has(row.entity_id)) orphans.push(row.entity_id);
			}
			if (orphans.length === 0) return 0;
			const totalDeleted = withTransaction(db, () => deleteEntityIdsTx(db, entityType, orphans));
			if (totalDeleted > 0) invalidateCache(resolvedDir, entityType);
			return totalDeleted;
		});
	},

	deleteByScope(entityType: EmbeddingEntityType, scopeId: string): number {
		return withDb((db, resolvedDir) => {
			const res = db
				.prepare(`DELETE FROM vector_embeddings WHERE entity_type = ? AND scope_id = ?`)
				.run(entityType, scopeId);
			const changes = Number(res.changes);
			if (changes > 0) invalidateCache(resolvedDir, entityType);
			return changes;
		});
	},

	pruneModelMismatch(activeModelId: string, activeDims: number): number {
		return withDb((db, resolvedDir) => {
			const res = db
				.prepare(`DELETE FROM vector_embeddings WHERE model_id != ? OR dims != ?`)
				.run(activeModelId, activeDims);
			const changes = Number(res.changes);
			if (changes > 0) invalidateCache(resolvedDir);
			return changes;
		});
	},

	clearAll(): number {
		return withDb((db, resolvedDir) => {
			const res = db.prepare(`DELETE FROM vector_embeddings`).run();
			invalidateCache(resolvedDir);
			return Number(res.changes);
		});
	},

	/**
	 * Read the decoded primary vector (`chunk_index = 0`) for a single entity.
	 * Uses the explicit `(modelId, dims)` if supplied, otherwise the active
	 * indexed model metadata. Returns `null` if no matching vector is stored.
	 */
	getEntityVector(
		entityType: EmbeddingEntityType,
		entityId: string,
		modelId?: string,
		dims?: number,
	): { modelId: string; dims: number; vector: Float32Array } | null {
		let targetModel = modelId ?? null;
		let targetDims = dims ?? null;
		if (!targetModel || !targetDims) {
			const stats = vectorStore.getStats();
			targetModel = targetModel ?? stats.activeModelId;
			targetDims = targetDims ?? stats.activeDims;
		}
		if (!targetModel || !targetDims || targetDims <= 0) return null;
		return withDb((db) => {
			const row = db
				.prepare(
					`SELECT model_id, dims, vec_blob
					 FROM vector_embeddings
					 WHERE entity_type = ? AND entity_id = ? AND chunk_index = 0 AND model_id = ? AND dims = ?
					 LIMIT 1`,
				)
				.get(entityType, entityId, targetModel, targetDims) as
				| { model_id: string; dims: number; vec_blob: Uint8Array }
				| undefined;
			if (!row) return null;
			const bytes = row.vec_blob instanceof Uint8Array ? row.vec_blob : new Uint8Array(row.vec_blob);
			if (bytes.byteLength !== row.dims * 2) return null;
			return {
				modelId: row.model_id,
				dims: row.dims,
				vector: decodeFloat16(bytes),
			};
		});
	},

	/**
	 * Cosine scan over L2-normalized Float16 vectors matching `(entityType, modelId, dims)`.
	 */
	searchVectors(
		entityType: EmbeddingEntityType,
		modelId: string,
		dims: number,
		queryVector: ArrayLike<number>,
		options: VectorSearchOptions = {},
	): VectorSearchHit[] {
		if (queryVector.length !== dims || dims <= 0) return [];
		const qNorm = normalizeVectorL2(queryVector);
		const minScore = options.minScore ?? 0.35;
		const limit = Math.max(1, Math.min(options.limit ?? 30, 500));
		const scopeSet = options.scopeIds && options.scopeIds.length > 0 ? new Set(options.scopeIds) : null;

		const rows = withDb((db, resolvedDir) =>
			getCachedRows(resolvedDir, entityType, modelId, dims, () => {
				const raw = db
					.prepare(
						`SELECT entity_id, chunk_index, scope_id, vec_blob
						 FROM vector_embeddings
						 WHERE entity_type = ? AND model_id = ? AND dims = ?`,
					)
					.all(entityType, modelId, dims) as Array<{
					entity_id: string;
					chunk_index: number;
					scope_id: string | null;
					vec_blob: Uint8Array;
				}>;
				const decoded: CachedVectorRow[] = [];
				for (const r of raw) {
					const bytes = r.vec_blob instanceof Uint8Array ? r.vec_blob : new Uint8Array(r.vec_blob);
					if (bytes.byteLength !== dims * 2) continue;
					decoded.push({
						entityId: r.entity_id,
						chunkIndex: r.chunk_index,
						scopeId: r.scope_id,
						vec: decodeFloat16(bytes),
					});
				}
				return decoded;
			}),
		);

		const hits: VectorSearchHit[] = [];
		for (const row of rows) {
			if (scopeSet && (!row.scopeId || !scopeSet.has(row.scopeId))) continue;
			const score = dotProductNormalized(qNorm, row.vec);
			if (score >= minScore) {
				hits.push({
					entityType,
					entityId: row.entityId,
					chunkIndex: row.chunkIndex,
					scopeId: row.scopeId,
					score,
				});
			}
		}

		hits.sort((a, b) => b.score - a.score || a.entityId.localeCompare(b.entityId) || a.chunkIndex - b.chunkIndex);
		return hits.slice(0, limit);
	},

	getStats(): VectorStoreStats {
		return withDb((db) => {
			const typeRows = db
				.prepare(`SELECT entity_type, COUNT(*) AS cnt FROM vector_embeddings GROUP BY entity_type`)
				.all() as Array<{ entity_type: string; cnt: number }>;
			const countsByType: Record<string, number> = {};
			let totalRows = 0;
			for (const r of typeRows) {
				countsByType[r.entity_type] = Number(r.cnt);
				totalRows += Number(r.cnt);
			}
			const metaModel = db.prepare(`SELECT value_text FROM vector_meta WHERE key = 'active_model_id'`).get() as
				| { value_text: string }
				| undefined;
			const metaDims = db.prepare(`SELECT value_text FROM vector_meta WHERE key = 'active_dims'`).get() as
				| { value_text: string }
				| undefined;
			let activeModelId = metaModel?.value_text ?? null;
			let activeDims = metaDims?.value_text ? Number(metaDims.value_text) : null;
			if (!activeModelId && totalRows > 0) {
				const sample = db
					.prepare(`SELECT model_id, dims FROM vector_embeddings ORDER BY updated_at DESC LIMIT 1`)
					.get() as { model_id: string; dims: number } | undefined;
				if (sample) {
					activeModelId = sample.model_id;
					activeDims = Number(sample.dims);
				}
			}
			return {
				totalRows,
				countsByType,
				activeModelId,
				activeDims: Number.isFinite(activeDims) ? activeDims : null,
			};
		});
	},

	setActiveModelMeta(modelId: string, dims: number): void {
		withDb((db) => {
			withTransaction(db, () => {
				db.prepare(`INSERT OR REPLACE INTO vector_meta (key, value_text) VALUES ('active_model_id', ?)`).run(
					modelId,
				);
				db.prepare(`INSERT OR REPLACE INTO vector_meta (key, value_text) VALUES ('active_dims', ?)`).run(
					String(dims),
				);
			});
		});
	},

	getMeta(key: string): string | null {
		return withDb((db) => {
			const row = db.prepare(`SELECT value_text FROM vector_meta WHERE key = ?`).get(key) as
				| { value_text: string }
				| undefined;
			return row?.value_text ?? null;
		});
	},

	setMeta(key: string, value: string): void {
		withDb((db) => {
			db.prepare(`INSERT OR REPLACE INTO vector_meta (key, value_text) VALUES (?, ?)`).run(key, value);
		});
	},
};
