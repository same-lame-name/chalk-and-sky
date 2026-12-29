"use client";

/**
 * Centralized, SSR-safe, in-memory-cached client preference store (Phase 2C).
 *
 * Replaces scattered raw `window.localStorage` reads/writes across UI surfaces:
 * - Guards every storage access with `try/catch` (incognito/quota/SSR safe).
 * - Maintains an in-memory cache invalidated automatically on cross-tab
 *   `storage` events and local writes, eliminating redundant synchronous I/O.
 * - Preserves existing storage keys so learner preferences carry forward
 *   without data loss.
 */

const cache = new Map<string, string | null>();
const keyListeners = new Map<string, Set<() => void>>();
let storageListenerAttached = false;

function notifyKey(key: string) {
	const set = keyListeners.get(key);
	if (!set) return;
	for (const fn of set) fn();
}

function ensureStorageListener() {
	if (storageListenerAttached || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
	storageListenerAttached = true;
	window.addEventListener("storage", (event) => {
		if (event.key === null) {
			cache.clear();
			for (const set of keyListeners.values()) {
				for (const fn of set) fn();
			}
			return;
		}
		cache.set(event.key, event.newValue);
		notifyKey(event.key);
	});
}

/** Read a raw string preference (cached per key, SSR-safe). */
export function readClientPrefRaw(key: string): string | null {
	if (typeof window === "undefined") return null;
	ensureStorageListener();
	if (cache.has(key)) return cache.get(key) ?? null;
	try {
		const raw = window.localStorage.getItem(key);
		cache.set(key, raw);
		return raw;
	} catch {
		return null;
	}
}

/** Write (or remove when `null`) a raw string preference. */
export function writeClientPrefRaw(key: string, value: string | null): void {
	if (typeof window === "undefined") return;
	ensureStorageListener();
	cache.set(key, value);
	try {
		if (value === null) window.localStorage.removeItem(key);
		else window.localStorage.setItem(key, value);
	} catch {
		/* storage unavailable or quota exceeded — in-memory cache still tracks session */
	}
	notifyKey(key);
}

/** Read and validate a JSON-encoded preference, falling back cleanly on absence or corruption. */
export function readClientPrefJson<T>(
	key: string,
	validate: (raw: unknown) => T | null,
	fallback: T,
): T {
	const raw = readClientPrefRaw(key);
	if (raw === null) return fallback;
	try {
		const parsed: unknown = JSON.parse(raw);
		const valid = validate(parsed);
		return valid !== null ? valid : fallback;
	} catch {
		return fallback;
	}
}

/** Persist a JSON-encoded preference (or clear when `null`). */
export function writeClientPrefJson(key: string, value: unknown): void {
	if (value === null || value === undefined) {
		writeClientPrefRaw(key, null);
		return;
	}
	try {
		writeClientPrefRaw(key, JSON.stringify(value));
	} catch {
		/* ignore non-serializable value */
	}
}

/** Subscribe to local or cross-tab changes on one preference key. */
export function subscribeClientPref(key: string, listener: () => void): () => void {
	ensureStorageListener();
	let set = keyListeners.get(key);
	if (!set) {
		set = new Set();
		keyListeners.set(key, set);
	}
	set.add(listener);
	return () => {
		set?.delete(listener);
		if (set?.size === 0) keyListeners.delete(key);
	};
}

/** Clear in-memory preference cache (useful in hermetic tests). */
export function resetClientPrefsCache(key?: string): void {
	if (key === undefined) cache.clear();
	else cache.delete(key);
}

/** Canonical client-preference key registry (device-local UI view state only). */
export const CLIENT_PREF_KEYS = {
	companionOpen: "lh:companion-open",
	graphFolderFilter: "lh.graph.folder-filter.v1",
	graphCamera: "lh:graph-camera",
	keymap: "lh:keymap",
	notebookCollapsed: "lh:notebook-collapsed",
	pluginCodeBlockHeights: "lh:plugin-code-block-heights:v1",
	sideThreadPin: "lh:side-thread-pin:v1",
	workbenchSplitRatio: "lh:workbench-split-ratio:v1",
} as const;

/** Canonical tab-scoped sessionStorage key registry. */
export const SESSION_PREF_KEYS = {
	firstRunSetupDismissed: "lh:first-run-setup-dismissed",
	navHistory: "lh:nav-history:v1",
	sttKeyless: "lh:stt-keyless",
	openingPromptPrefix: "lh.openingPrompt.",
} as const;

/** Read a tab-scoped sessionStorage string (SSR/incognito safe). */
export function readSessionPrefRaw(key: string): string | null {
	try {
		return globalThis.sessionStorage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/**
 * Write (or remove when `null`) a tab-scoped sessionStorage string.
 * Returns `true` when storage accepted and verified the write/removal.
 */
export function writeSessionPrefRaw(key: string, value: string | null): boolean {
	try {
		const storage = globalThis.sessionStorage;
		if (!storage) return false;
		if (value === null) {
			storage.removeItem(key);
			return true;
		}
		storage.setItem(key, value);
		return storage.getItem(key) === value;
	} catch {
		return false;
	}
}
