"use client";

/**
 * Bounded client-side height memory LRU for async plugin code blocks
 * (e.g. client-compiled TikZ, SMILES, ABC).
 *
 * Keyed by `language + FNV-1a(source)` and stored as relative `rem` values
 * (zero hardcoded pixel locks) so revisiting a chat reserves the exact settled
 * height (`0px` CLS) while WASM/client rendering runs.
 */

import {
	CLIENT_PREF_KEYS,
	readClientPrefJson,
	resetClientPrefsCache,
	writeClientPrefJson,
	writeClientPrefRaw,
} from "@/components/platform/client-prefs";

const STORAGE_KEY = CLIENT_PREF_KEYS.pluginCodeBlockHeights;
const MAX_ENTRIES = 128;
const MIN_HEIGHT_REM = 4;
const MAX_HEIGHT_REM = 96;

interface StoredHeightMap {
	[key: string]: number;
}

/** Fast, deterministic 32-bit FNV-1a hash (pure, zero deps). */
export function hashCodeBlockSource(language: string, source: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < source.length; i++) {
		hash ^= source.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return `${language.trim().toLowerCase()}:${(hash >>> 0).toString(36)}:${source.length}`;
}

function readStorage(): Map<string, number> {
	const map = new Map<string, number>();
	const parsed = readClientPrefJson<StoredHeightMap | null>(
		STORAGE_KEY,
		(raw) => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as StoredHeightMap) : null),
		null,
	);
	if (!parsed) return map;
	for (const [k, v] of Object.entries(parsed)) {
		if (typeof v === "number" && Number.isFinite(v) && v >= MIN_HEIGHT_REM && v <= MAX_HEIGHT_REM) {
			map.set(k, v);
		}
	}
	return map;
}

function writeStorage(map: Map<string, number>): void {
	const out: StoredHeightMap = {};
	for (const [k, v] of map) out[k] = v;
	writeClientPrefJson(STORAGE_KEY, out);
}

let memoryCache: Map<string, number> | null = null;

function cache(): Map<string, number> {
	if (!memoryCache) memoryCache = readStorage();
	return memoryCache;
}

/** Look up a cached relative `rem` height for `(language, source)`. */
export function getCachedCodeBlockHeightRem(language: string, source: string): number | undefined {
	if (!language || !source) return undefined;
	const key = hashCodeBlockSource(language, source);
	const map = cache();
	const value = map.get(key);
	if (value === undefined) return undefined;
	// Refresh LRU recency
	map.delete(key);
	map.set(key, value);
	return value;
}

/** Record a measured rendered height (CSS px → relative `rem`) into the bounded 128-entry LRU. */
export function rememberCodeBlockHeightPx(language: string, source: string, heightPx: number): number | undefined {
	if (!language || !source || !Number.isFinite(heightPx) || heightPx <= 0) return undefined;
	const rootFontPx =
		typeof window !== "undefined" && typeof getComputedStyle === "function"
			? Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
			: 16;
	const rem = Math.round((heightPx / rootFontPx) * 100) / 100;
	if (!Number.isFinite(rem) || rem < MIN_HEIGHT_REM || rem > MAX_HEIGHT_REM) return undefined;
	const key = hashCodeBlockSource(language, source);
	const map = cache();
	map.delete(key);
	map.set(key, rem);
	while (map.size > MAX_ENTRIES) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
	writeStorage(map);
	return rem;
}

/** Test-only helper to clear in-memory LRU between test cases. */
export function resetCodeBlockHeightCache(): void {
	memoryCache = null;
	writeClientPrefRaw(STORAGE_KEY, null);
	resetClientPrefsCache(STORAGE_KEY);
}
