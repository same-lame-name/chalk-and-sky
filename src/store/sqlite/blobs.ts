/**
 * Content-addressed binary blob store (`<LH_DATA_DIR>/blobs/<aa>/<sha256>.<ext>`).
 *
 * Eliminates multi-MB base64 duplication across SQLite chat rows and HTTP JSON
 * responses. UI/view reads carry `{ blobId, mimeType }` references served via
 * `/api/blobs/<sha256>` with 1-year immutable caching; LLM/agent reads
 * transparently rehydrate base64 `data` from disk.
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { checkImageDimensions } from "../../agent/tools/learner-image-dimensions.ts";
import { writeFileAtomicSync } from "../atomic-write.ts";

const SHA256_RE = /^[a-f0-9]{64}$/;

export const INLINE_RASTER_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const MIME_TO_EXT: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
};

const EXT_TO_MIME: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
};

export interface StoredBlob {
	sha256: string;
	mimeType: string;
	width: number | null;
	height: number | null;
	byteSize: number;
	bytes: Buffer;
}

export function isValidBlobId(id: unknown): id is string {
	return typeof id === "string" && SHA256_RE.test(id);
}

export function extForMime(mimeType: string): string {
	return MIME_TO_EXT[mimeType.toLowerCase()] ?? "bin";
}

export function mimeForExt(ext: string): string {
	return EXT_TO_MIME[ext.toLowerCase()] ?? "application/octet-stream";
}

export function blobFilePath(dataDir: string, sha256: string, ext: string): string {
	if (!SHA256_RE.test(sha256)) throw new Error(`Invalid blob hash: ${sha256}`);
	return path.join(/* turbopackIgnore: true */ dataDir, "blobs", sha256.slice(0, 2), `${sha256}.${ext}`);
}

/** Decode strict canonical base64 so synthetic non-base64 test fixtures stay untouched. */
function decodeCanonicalBase64(data: string): Buffer | null {
	if (!data || data.length < 4) return null;
	const clean = data.replace(/\s+/g, "");
	if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
	const buf = Buffer.from(clean, "base64");
	if (buf.length === 0 || buf.toString("base64") !== clean) return null;
	return buf;
}

const HEADER_PROBE_BYTES = 64 * 1024;

interface KnownBlobMeta {
	width: number | null;
	height: number | null;
}

/** Per-DatabaseSync set of blobs already confirmed on disk + in `blobs` table.
 *  Keyed by `DatabaseSync` instance so closed/recreated DBs never see stale entries. */
const KNOWN_DB_BLOBS = new WeakMap<DatabaseSync, Map<string, KnownBlobMeta>>();

function knownBlobsFor(db: DatabaseSync): Map<string, KnownBlobMeta> {
	let map = KNOWN_DB_BLOBS.get(db);
	if (!map) {
		map = new Map();
		KNOWN_DB_BLOBS.set(db, map);
	}
	return map;
}

interface RehydratedImageMeta {
	db: DatabaseSync;
	dataDir: string;
	blobId: string;
	mimeType: string;
	/** Immutable JS string reference restored by `rehydrateImages` — O(1) identity check. */
	data: string;
	width: number | null;
	height: number | null;
}

/** Tracks image blocks produced by `rehydrateImages` so saving unchanged historical
 *  messages skips base64 decode, SHA-256 hashing, disk stat, and SQLite blob writes
 *  in O(1) while remaining 100% mutation-safe (if `block.data` or `mimeType` changed,
 *  the check misses and falls through to full hash + store). */
const REHYDRATED_IMAGE_META = new WeakMap<object, RehydratedImageMeta>();

function positiveInt(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** Header-only image dimension extraction (zero pixel decoding, never throws). */
export function probeImageHeaderDimensions(
	bytes: Uint8Array,
	mimeType: string,
): { width: number; height: number } | null {
	try {
		return checkImageDimensions(bytes, mimeType.toLowerCase());
	} catch {
		return null;
	}
}

/** Write bytes once to `<dataDir>/blobs/<aa>/<sha256>.<ext>` and record metadata in SQLite. */
export function storeBlobBytes(
	db: DatabaseSync,
	dataDir: string,
	bytes: Buffer,
	mimeType: string,
	dims?: { width?: number | null; height?: number | null },
): string {
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	const ext = extForMime(mimeType);
	const file = blobFilePath(dataDir, sha256, ext);
	if (!fs.existsSync(/* turbopackIgnore: true */ file)) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		writeFileAtomicSync(file, bytes, { allowInPlaceFallback: true });
	}
	const resolvedDims =
		positiveInt(dims?.width) && positiveInt(dims?.height)
			? { width: dims.width, height: dims.height }
			: probeImageHeaderDimensions(bytes, mimeType);
	db.prepare(
		`INSERT OR IGNORE INTO blobs (sha256, mime_type, width, height, byte_size, ext, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
	).run(
		sha256,
		mimeType,
		resolvedDims?.width ?? null,
		resolvedDims?.height ?? null,
		bytes.byteLength,
		ext,
		new Date().toISOString(),
	);
	if (resolvedDims) {
		db.prepare(
			`UPDATE blobs SET width = ?, height = ? WHERE sha256 = ? AND (width IS NULL OR height IS NULL)`,
		).run(resolvedDims.width, resolvedDims.height, sha256);
	}
	knownBlobsFor(db).set(sha256, {
		width: resolvedDims?.width ?? null,
		height: resolvedDims?.height ?? null,
	});
	return sha256;
}

/** Read a content-addressed blob from SQLite metadata + disk. */
export function readBlob(db: DatabaseSync, dataDir: string, sha256: string): StoredBlob | null {
	if (!SHA256_RE.test(sha256)) return null;
	const row = db
		.prepare(`SELECT sha256, mime_type, width, height, byte_size, ext FROM blobs WHERE sha256 = ?`)
		.get(sha256) as
		| {
				sha256: string;
				mime_type: string;
				width: number | null;
				height: number | null;
				byte_size: number;
				ext: string;
		  }
		| undefined;
	if (!row) return null;
	const file = blobFilePath(dataDir, row.sha256, row.ext);
	try {
		const bytes = fs.readFileSync(/* turbopackIgnore: true */ file);
		return {
			sha256: row.sha256,
			mimeType: row.mime_type,
			width: row.width,
			height: row.height,
			byteSize: bytes.byteLength,
			bytes,
		};
	} catch {
		return null;
	}
}

const BLOB_LRU_MAX_ENTRIES = 64;
const BLOB_LRU_MAX_BYTES = 48 * 1024 * 1024;
const BLOB_LRU_MAX_ITEM_BYTES = 4 * 1024 * 1024;

interface BlobLruState {
	entries: Map<string, string>;
	totalBytes: number;
}
const BLOB_LRU_KEY = Symbol.for("lh.sqlite.blob-base64-lru");
function blobLru(): BlobLruState {
	const g = globalThis as typeof globalThis & { [BLOB_LRU_KEY]?: BlobLruState };
	return (g[BLOB_LRU_KEY] ??= { entries: new Map(), totalBytes: 0 });
}

function lruGet(key: string): string | undefined {
	const state = blobLru();
	const value = state.entries.get(key);
	if (value === undefined) return undefined;
	// Refresh recency (Map iteration order is insertion order).
	state.entries.delete(key);
	state.entries.set(key, value);
	return value;
}

function lruSet(key: string, base64: string): void {
	const byteLen = base64.length;
	if (byteLen > BLOB_LRU_MAX_ITEM_BYTES) return;
	const state = blobLru();
	const prev = state.entries.get(key);
	if (prev !== undefined) {
		state.totalBytes -= prev.length;
		state.entries.delete(key);
	}
	state.entries.set(key, base64);
	state.totalBytes += byteLen;
	while (state.entries.size > BLOB_LRU_MAX_ENTRIES || state.totalBytes > BLOB_LRU_MAX_BYTES) {
		const oldest = state.entries.entries().next().value as [string, string] | undefined;
		if (!oldest) break;
		state.entries.delete(oldest[0]);
		state.totalBytes -= oldest[1].length;
	}
}

export function readBlobBase64(db: DatabaseSync, dataDir: string, sha256: string): string | null {
	if (!SHA256_RE.test(sha256)) return null;
	const cacheKey = `${dataDir}:${sha256}`;
	const cached = lruGet(cacheKey);
	if (cached !== undefined) return cached;
	const blob = readBlob(db, dataDir, sha256);
	if (!blob) return null;
	const encoded = blob.bytes.toString("base64");
	lruSet(cacheKey, encoded);
	return encoded;
}

function isImageBlock(v: unknown): v is Record<string, unknown> & { type: "image"; mimeType: string; data?: string; blobId?: string } {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
	const rec = v as Record<string, unknown>;
	return rec.type === "image" && typeof rec.mimeType === "string" && (typeof rec.data === "string" || typeof rec.blobId === "string");
}

/**
 * Recursively replace inline base64 `{ type: "image", mimeType, data }` objects
 * (across `content[]`, `details.images`, `sideChats[].messages[].images[]`) with
 * `{ ...obj, data: "", blobId: "<sha256>" }` backed by `data/blobs/`.
 */
export function dehydrateImages<T>(db: DatabaseSync, dataDir: string, value: T): T {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) {
		let changed = false;
		const next = value.map((item) => {
			const out = dehydrateImages(db, dataDir, item);
			if (out !== item) changed = true;
			return out;
		});
		return (changed ? next : value) as unknown as T;
	}
	if (isImageBlock(value)) {
		const data = typeof value.data === "string" ? value.data : "";
		if (data.length > 0 && INLINE_RASTER_MIMES.has(value.mimeType.trim().toLowerCase())) {
			const rehydrated = REHYDRATED_IMAGE_META.get(value);
			if (
				rehydrated &&
				rehydrated.db === db &&
				rehydrated.dataDir === dataDir &&
				rehydrated.data === data &&
				rehydrated.mimeType === value.mimeType &&
				knownBlobsFor(db).has(rehydrated.blobId)
			) {
				const known = knownBlobsFor(db).get(rehydrated.blobId);
				const w = positiveInt(value.width) ? value.width : (rehydrated.width ?? known?.width ?? null);
				const h = positiveInt(value.height) ? value.height : (rehydrated.height ?? known?.height ?? null);
				return {
					...value,
					data: "",
					blobId: rehydrated.blobId,
					...(positiveInt(w) && positiveInt(h) ? { width: w, height: h } : {}),
				} as unknown as T;
			}
			const bytes = decodeCanonicalBase64(data);
			if (bytes) {
				const dims =
					positiveInt(value.width) && positiveInt(value.height)
						? { width: value.width, height: value.height }
						: probeImageHeaderDimensions(bytes, value.mimeType);
				const sha256 = storeBlobBytes(db, dataDir, bytes, value.mimeType, dims ?? undefined);
				return {
					...value,
					data: "",
					blobId: sha256,
					...(dims ? { width: dims.width, height: dims.height } : {}),
				} as unknown as T;
			}
		}
		return value;
	}
	const rec = value as Record<string, unknown>;
	let changed = false;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(rec)) {
		const nextV = dehydrateImages(db, dataDir, v);
		if (nextV !== v) changed = true;
		out[k] = nextV;
	}
	return (changed ? out : value) as unknown as T;
}

/**
 * Recursively restore base64 `data` for `{ type: "image", blobId }` blocks.
 * When `stripBlobId` is true (LLM / agent / canonical ChatRecord reads), the
 * internal `blobId` property is omitted so callers see exact `ImageContent`.
 */
export function rehydrateImages<T>(db: DatabaseSync, dataDir: string, value: T, stripBlobId = true): T {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) {
		let changed = false;
		const next = value.map((item) => {
			const out = rehydrateImages(db, dataDir, item, stripBlobId);
			if (out !== item) changed = true;
			return out;
		});
		return (changed ? next : value) as unknown as T;
	}
	if (isImageBlock(value) && isValidBlobId(value.blobId)) {
		const existingData = typeof value.data === "string" ? value.data : "";
		const restored = existingData.length > 0 ? existingData : readBlobBase64(db, dataDir, value.blobId);
		if (restored !== null) {
			const origWidth = positiveInt(value.width) ? value.width : null;
			const origHeight = positiveInt(value.height) ? value.height : null;
			const copy = { ...value, data: restored };
			if (stripBlobId) {
				delete copy.blobId;
				delete copy.width;
				delete copy.height;
			}
			knownBlobsFor(db).set(value.blobId, { width: origWidth, height: origHeight });
			REHYDRATED_IMAGE_META.set(copy, {
				db,
				dataDir,
				blobId: value.blobId,
				mimeType: value.mimeType,
				data: restored,
				width: origWidth,
				height: origHeight,
			});
			return copy as unknown as T;
		}
		return value;
	}
	const rec = value as Record<string, unknown>;
	let changed = false;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(rec)) {
		const nextV = rehydrateImages(db, dataDir, v, stripBlobId);
		if (nextV !== v) changed = true;
		out[k] = nextV;
	}
	return (changed ? out : value) as unknown as T;
}

/**
 * Resolve & backfill natural `{ width, height }` for dehydrated `{ blobId }`
 * image blocks during view reads (`rehydrateBlobs: false`) so historical chats
 * stored before Phase 4 also render with exact zero-CLS aspect ratios.
 */
function lookupOrBackfillBlobDimensions(
	db: DatabaseSync,
	dataDir: string,
	sha256: string,
	cache: Map<string, { width: number; height: number } | null>,
): { width: number; height: number } | null {
	if (cache.has(sha256)) return cache.get(sha256)!;
	const row = db
		.prepare(`SELECT width, height, ext, mime_type FROM blobs WHERE sha256 = ?`)
		.get(sha256) as
		| { width: number | null; height: number | null; ext: string; mime_type: string }
		| undefined;
	if (!row) {
		cache.set(sha256, null);
		return null;
	}
	if (positiveInt(row.width) && positiveInt(row.height)) {
		const dims = { width: row.width, height: row.height };
		cache.set(sha256, dims);
		return dims;
	}
	const file = blobFilePath(dataDir, sha256, row.ext);
	let dims: { width: number; height: number } | null = null;
	try {
		const fd = fs.openSync(/* turbopackIgnore: true */ file, "r");
		try {
			const buf = Buffer.alloc(HEADER_PROBE_BYTES);
			const bytesRead = fs.readSync(fd, buf, 0, HEADER_PROBE_BYTES, 0);
			if (bytesRead > 0) {
				dims = probeImageHeaderDimensions(buf.subarray(0, bytesRead), row.mime_type);
			}
		} finally {
			fs.closeSync(fd);
		}
		if (dims) {
			db.prepare(`UPDATE blobs SET width = ?, height = ? WHERE sha256 = ?`).run(
				dims.width,
				dims.height,
				sha256,
			);
		}
	} catch {
		dims = null;
	}
	cache.set(sha256, dims);
	return dims;
}

const BLOB_ID_JSON_RE = /"blobId"\s*:\s*"([a-f0-9]{64})"/g;

function collectBlobIdsFromJson(raw: string | null | undefined, out: Set<string>): void {
	if (!raw || !raw.includes('"blobId"')) return;
	BLOB_ID_JSON_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = BLOB_ID_JSON_RE.exec(raw)) !== null) {
		out.add(match[1]!);
	}
}

/**
 * Mark-and-sweep garbage collection for content-addressed blobs no longer
 * referenced by any chat message, tool detail, side-chat message, image
 * snapshot, or job record. A default 5-minute grace window protects freshly
 * uploaded blobs whose owning turn has not yet committed.
 */
export function sweepOrphanBlobs(
	db: DatabaseSync,
	dataDir: string,
	options?: { graceMs?: number },
): { removedCount: number; freedBytes: number } {
	const graceMs = options?.graceMs ?? 5 * 60 * 1000;
	const cutoffMs = Date.now() - Math.max(0, graceMs);
	const referenced = new Set<string>();

	for (const row of db.prepare(`SELECT DISTINCT sha256 FROM chat_image_snapshots`).all() as Array<{ sha256: string }>) {
		referenced.add(row.sha256);
	}
	for (const row of db.prepare(`SELECT body_json FROM chat_messages WHERE body_json LIKE '%"blobId"%'`).all() as Array<{ body_json: string }>) {
		collectBlobIdsFromJson(row.body_json, referenced);
	}
	for (const row of db.prepare(`SELECT details_json FROM chat_tool_details WHERE details_json LIKE '%"blobId"%'`).all() as Array<{ details_json: string }>) {
		collectBlobIdsFromJson(row.details_json, referenced);
	}
	for (const row of db.prepare(`SELECT body_json FROM side_chat_messages WHERE body_json LIKE '%"blobId"%'`).all() as Array<{ body_json: string }>) {
		collectBlobIdsFromJson(row.body_json, referenced);
	}
	for (const row of db
		.prepare(`SELECT input_json, result_json FROM jobs WHERE input_json LIKE '%"blobId"%' OR result_json LIKE '%"blobId"%'`)
		.all() as Array<{ input_json: string | null; result_json: string | null }>) {
		collectBlobIdsFromJson(row.input_json, referenced);
		collectBlobIdsFromJson(row.result_json, referenced);
	}
	const hasCorpusSources =
		(
			db
				.prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'corpus_sources'`)
				.get() as { found?: number } | undefined
		)?.found === 1;
	if (hasCorpusSources) {
		for (const row of db
			.prepare(`SELECT DISTINCT blob_id FROM corpus_sources WHERE blob_id IS NOT NULL`)
			.all() as Array<{ blob_id: string }>) {
			referenced.add(row.blob_id);
		}
	}

	const candidates = db
		.prepare(`SELECT sha256, ext, byte_size, created_at FROM blobs`)
		.all() as Array<{ sha256: string; ext: string; byte_size: number; created_at: string }>;

	const lru = blobLru();
	const known = KNOWN_DB_BLOBS.get(db);
	let removedCount = 0;
	let freedBytes = 0;
	const deleteStmt = db.prepare(`DELETE FROM blobs WHERE sha256 = ?`);

	for (const blob of candidates) {
		if (referenced.has(blob.sha256)) continue;
		const createdMs = Date.parse(blob.created_at);
		if (graceMs > 0 && Number.isFinite(createdMs) && createdMs > cutoffMs) continue;
		deleteStmt.run(blob.sha256);
		known?.delete(blob.sha256);
		const cacheKey = `${dataDir}:${blob.sha256}`;
		const cached = lru.entries.get(cacheKey);
		if (cached !== undefined) {
			lru.entries.delete(cacheKey);
			lru.totalBytes -= cached.length;
		}
		try {
			fs.unlinkSync(/* turbopackIgnore: true */ blobFilePath(dataDir, blob.sha256, blob.ext));
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
				// Best-effort file unlink; metadata row is already gone.
			}
		}
		removedCount++;
		freedBytes += Number(blob.byte_size) || 0;
	}

	return { removedCount, freedBytes };
}

export function enrichBlobDimensions<T>(
	db: DatabaseSync,
	dataDir: string,
	value: T,
	cache: Map<string, { width: number; height: number } | null> = new Map(),
): T {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) {
		let changed = false;
		const next = value.map((item) => {
			const out = enrichBlobDimensions(db, dataDir, item, cache);
			if (out !== item) changed = true;
			return out;
		});
		return (changed ? next : value) as unknown as T;
	}
	if (isImageBlock(value) && isValidBlobId(value.blobId)) {
		if (positiveInt(value.width) && positiveInt(value.height)) return value;
		const dims = lookupOrBackfillBlobDimensions(db, dataDir, value.blobId, cache);
		if (dims) {
			return { ...value, width: dims.width, height: dims.height } as unknown as T;
		}
		return value;
	}
	const rec = value as Record<string, unknown>;
	let changed = false;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(rec)) {
		const nextV = enrichBlobDimensions(db, dataDir, v, cache);
		if (nextV !== v) changed = true;
		out[k] = nextV;
	}
	return (changed ? out : value) as unknown as T;
}
