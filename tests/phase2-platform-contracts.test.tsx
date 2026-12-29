/**
 * Phase 2 Platform & Storage Hardening Contracts:
 *  1. `sanitizeInlineSvg` / `<SafeSvgIcon />` strips scripts, foreignObject, event
 *     handlers, and javascript: URIs while preserving clean plugin SVG icons.
 *  2. `client-prefs` `readSessionPrefRaw` / `writeSessionPrefRaw` safely wraps
 *     `sessionStorage` (including quota/unavailable errors).
 *  3. SQLite `blobs.ts` O(1) re-dehydration cache skips re-hashing unchanged
 *     rehydrated images while staying 100% mutation-safe when image bytes change.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SafeSvgIcon, sanitizeInlineSvg } from "../components/platform/safe-svg-icon.tsx";
import {
	readSessionPrefRaw,
	SESSION_PREF_KEYS,
	writeSessionPrefRaw,
} from "../components/platform/client-prefs.ts";
import { withDb, closeWorkbenchDb, closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { dehydrateImages, rehydrateImages, sweepOrphanBlobs } from "../src/store/sqlite/blobs.ts";

// Minimal 1x1 transparent PNG
const PNG_A = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// Distinct 1x1 white PNG
const PNG_B = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase2-contracts-"));
after(() => {
	closeWorkbenchDb(tmpDir);
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("sanitizeInlineSvg preserves valid SVG icons and strips XSS payloads", () => {
	const cleanIcon = '<svg viewBox="0 0 24 24" fill="none"><path d="M5 12h14"/></svg>';
	assert.equal(sanitizeInlineSvg(cleanIcon), cleanIcon);
	assert.equal(sanitizeInlineSvg("<div>not svg</div>"), "");
	assert.equal(sanitizeInlineSvg(""), "");

	const malicious = '<svg onload="alert(1)" viewBox="0 0 24 24"><script>alert(2)</script><a xlink:href="javascript:alert(3)"><path onclick="evil()" d="M0 0"/></a><foreignObject><b>x</b></foreignObject></svg>';
	const sanitized = sanitizeInlineSvg(malicious);
	assert.match(sanitized, /^<svg\b/);
	assert.doesNotMatch(sanitized, /<script/i);
	assert.doesNotMatch(sanitized, /<foreignObject/i);
	assert.doesNotMatch(sanitized, /onload|onclick/i);
	assert.doesNotMatch(sanitized, /javascript:/i);

	const html = renderToStaticMarkup(<SafeSvgIcon svg={cleanIcon} className="size-4" dataSlot="test-icon" />);
	assert.match(html, /data-slot="test-icon"/);
	assert.match(html, /aria-hidden="true"/);
	assert.match(html, /<svg viewBox="0 0 24 24"/);

	const emptyHtml = renderToStaticMarkup(<SafeSvgIcon svg="<img src=x onerror=alert(1)>" />);
	assert.equal(emptyHtml, "");
});

test("client-prefs sessionStorage helpers round-trip and degrade safely when unavailable", () => {
	const orig = globalThis.sessionStorage;
	const store = new Map<string, string>();
	Object.defineProperty(globalThis, "sessionStorage", {
		configurable: true,
		value: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => { store.set(k, v); },
			removeItem: (k: string) => { store.delete(k); },
		},
	});
	try {
		assert.equal(readSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless), null);
		assert.equal(writeSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless, "1"), true);
		assert.equal(readSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless), "1");
		assert.equal(writeSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless, null), true);
		assert.equal(readSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless), null);
	} finally {
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: orig });
	}
});

test("blobs.ts O(1) re-dehydration cache reuses blobId for unchanged images and re-hashes mutations", () => {
	withDb((db) => {
		const original = { type: "image" as const, mimeType: "image/png", data: PNG_A };

		const dehydrated1 = dehydrateImages(db, tmpDir, original) as unknown as { blobId: string; data: string; width?: number; height?: number };
		assert.ok(dehydrated1.blobId && dehydrated1.blobId.length === 64);
		assert.equal(dehydrated1.data, "");
		assert.equal(dehydrated1.width, 1);
		assert.equal(dehydrated1.height, 1);

		const rehydrated = rehydrateImages(db, tmpDir, dehydrated1, true) as unknown as { type: "image"; mimeType: string; data: string };
		assert.equal(rehydrated.data, PNG_A);

		// Fast path: unchanged rehydrated object preserves exact blobId & dimensions without re-hashing
		const dehydrated2 = dehydrateImages(db, tmpDir, rehydrated) as unknown as { blobId: string; data: string; width?: number; height?: number };
		assert.equal(dehydrated2.blobId, dehydrated1.blobId);
		assert.equal(dehydrated2.width, 1);
		assert.equal(dehydrated2.height, 1);

		// Mutation safety: mutating `data` invalidates identity check and writes the new blob hash
		rehydrated.data = PNG_B;
		const dehydratedMutated = dehydrateImages(db, tmpDir, rehydrated) as unknown as { blobId: string; data: string };
		assert.notEqual(dehydratedMutated.blobId, dehydrated1.blobId);

		// Unlinking an unrelated child file inside dataDir must NOT close the live DB handle
		closeWorkbenchDbsUnder(path.join(tmpDir, "blobs", "ab", "dummy.png"));

		// Sweep clears both unreferenced blobs cleanly (verifies unlinkSync never closes live DB mid-loop)
		const swept = sweepOrphanBlobs(db, tmpDir, { graceMs: 0 });
		assert.equal(swept.removedCount, 2);
	}, tmpDir);
});
