"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { trustedSender } = require("./chatgpt-ipc.cjs");

/** Verify that an IPC event came from a registered app window's main frame at the exact loopback origin. */
function isTrustedIpcEvent(event, origin, trustedAppWindows, BrowserWindow) {
	if (!event || !event.sender) return false;
	const win = BrowserWindow.fromWebContents(event.sender);
	return trustedAppWindows.has(win) && trustedSender(event, origin, BrowserWindow);
}

/** Build the loopback Content-Security-Policy header for Chalk & Sky's desktop window. */
function loopbackCspHeader(isDev) {
	const scriptPolicy = isDev
		? "'self' 'unsafe-inline' 'unsafe-eval' blob:"
		: "'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:";
	const connectPolicy = isDev
		? "'self' ws://localhost:* ws://127.0.0.1:* wss://api.deepgram.com https://api.deepgram.com"
		: "'self' wss://api.deepgram.com https://api.deepgram.com";
	return [
		"default-src 'self'",
		`script-src ${scriptPolicy}`,
		"style-src 'self' 'unsafe-inline' blob: data:",
		"img-src 'self' data: blob:",
		"font-src 'self' data: blob:",
		`connect-src ${connectPolicy}`,
		"media-src 'self' blob: data:",
		"worker-src 'self' blob:",
		"frame-src 'self' blob: data:",
		"object-src 'none'",
		"base-uri 'self'",
		"frame-ancestors 'self'",
	].join("; ");
}

/** Clamp persisted window bounds into the display's usable work area with safe floors. */
function clampWindowBounds(raw, getWorkArea, fallback = { width: 1440, height: 900 }) {
	if (!raw || typeof raw !== "object") return { ...fallback };
	const width =
		typeof raw.width === "number" && Number.isFinite(raw.width)
			? Math.max(640, Math.round(raw.width))
			: fallback.width;
	const height =
		typeof raw.height === "number" && Number.isFinite(raw.height)
			? Math.max(600, Math.round(raw.height))
			: fallback.height;
	if (typeof raw.x === "number" && Number.isFinite(raw.x) && typeof raw.y === "number" && Number.isFinite(raw.y)) {
		const candidate = { x: Math.round(raw.x), y: Math.round(raw.y), width, height };
		const area = getWorkArea(candidate);
		if (area && typeof area.width === "number" && typeof area.height === "number") {
			const clampedW = Math.max(640, Math.min(width, area.width));
			const clampedH = Math.max(600, Math.min(height, area.height));
			const clampedX = Math.min(Math.max(candidate.x, area.x), area.x + Math.max(0, area.width - clampedW));
			const clampedY = Math.min(Math.max(candidate.y, area.y), area.y + Math.max(0, area.height - clampedH));
			return { x: clampedX, y: clampedY, width: clampedW, height: clampedH };
		}
	}
	return { width, height };
}

/**
 * One-time, non-destructive userData migration from legacy desktop product names
 * (e.g. "Brain Workbench") into the current product folder ("Chalk & Sky").
 * Runs strictly before the child server boots when target `data/` is absent and
 * a legacy `data/` directory exists; leaves the legacy directory intact on disk.
 */
function migrateLegacyUserDataDir({
	appDataDir,
	productName,
	legacyNames = ["Brain Workbench"],
	fsImpl = fs,
	log = () => {},
}) {
	if (!appDataDir || !productName) return { status: "skipped" };
	const targetRoot = path.join(appDataDir, productName);
	const targetDataDir = path.join(targetRoot, "data");
	if (fsImpl.existsSync(targetDataDir)) return { status: "current", to: targetRoot };

	for (const legacyName of legacyNames) {
		if (!legacyName || legacyName === productName) continue;
		const legacyRoot = path.join(appDataDir, legacyName);
		const legacyDataDir = path.join(legacyRoot, "data");
		if (!fsImpl.existsSync(legacyDataDir)) continue;
		try {
			fsImpl.mkdirSync(targetRoot, { recursive: true });
			fsImpl.cpSync(legacyDataDir, targetDataDir, { recursive: true, errorOnExist: false });
			for (const fileName of ["auth.json", "chatgpt-credentials.json", "window-state.json"]) {
				const legacyFile = path.join(legacyRoot, fileName);
				const targetFile = path.join(targetRoot, fileName);
				if (fsImpl.existsSync(legacyFile) && !fsImpl.existsSync(targetFile)) {
					fsImpl.copyFileSync(legacyFile, targetFile);
				}
			}
			log(`migrated legacy userData from "${legacyRoot}" to "${targetRoot}"`);
			return { status: "migrated", from: legacyRoot, to: targetRoot };
		} catch (err) {
			log(`legacy userData migration failed from "${legacyRoot}": ${err?.message ?? err}`);
			return { status: "failed", from: legacyRoot, to: targetRoot, error: String(err?.message ?? err) };
		}
	}
	return { status: "none", to: targetRoot };
}

module.exports = { isTrustedIpcEvent, loopbackCspHeader, clampWindowBounds, migrateLegacyUserDataDir };
