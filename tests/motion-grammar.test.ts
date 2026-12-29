import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import fs from "node:fs";
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { PhaseDivider } from "../components/phase-divider.tsx";
import { isLessonSwitch } from "../components/sidebar.tsx";

const css = readGlobalsCss();

describe("motion grammar (P5, item 6)", () => {
	it("defines the motion contract durations", () => {
		assert.match(css, /--lh-dur-wipe:\s*320ms/);
		assert.match(css, /--lh-dur-panel:\s*300ms/);
		assert.match(css, /--lh-dur-close:\s*240ms/);
		assert.match(css, /--lh-dur-sheet:\s*var\(--lh-dur-panel\)/);
		assert.match(css, /--lh-dur-card:\s*var\(--lh-dur-close\)/);
	});

	it("suppresses board wipe on initial reload and triggers only under html[data-lh-wipe='on']", () => {
		assert.match(css, /\[data-session-find-root\]\.lh-board-wipe\s*\{\s*animation:\s*none;/);
		assert.match(css, /html\[data-lh-wipe="on"\]\s+\[data-session-find-root\]\.lh-board-wipe\s*\{\s*animation:\s*lh-board-wipe\s+var\(--lh-dur-wipe\)/);
	});

	it("every motion class has a 120ms crossfade under reduced motion", () => {
		const reducedBlocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/g)].map((m) => m[0]).join("\n");
		for (const cls of [
			".lh-board-wipe",
			'html[data-lh-wipe="on"] [data-session-find-root].lh-board-wipe',
			'html[data-lh-route="on"] [data-lh-route-stage]',
			".lh-card-lift",
			".lh-sheet-in",
			".lh-focus-stage-in",
			".lh-card-enter",
			".dock-variant",
			".settings-dialog-pop",
		]) {
			assert.ok(reducedBlocks.includes(cls), `${cls} falls back`);
		}
		assert.match(reducedBlocks, /lh-crossfade var\(--lh-dur-reduced\)/);
		assert.match(css, /--lh-dur-reduced:\s*120ms/);
		// Both OS and in-app reduced-motion guards exist on loader badge, overlay surface, and wave slot
		assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.lh-room-loader-badge,\s*\.lh-overlay-surface/);
		assert.match(css, /html\[data-lh-reduced-motion="true"\]\s+\.lh-room-loader-badge/);
		assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.lh-wave-slot/);
		assert.match(css, /html\[data-lh-reduced-motion="true"\]\s+\.lh-wave-slot/);
	});

	it("aligns all entrance animations to --lh-ease-arrive (or --lh-ease-glide for sheets/inline sidebar)", () => {
		const motionCss = fs.readFileSync(new URL("../app/styles/motion.css", import.meta.url), "utf8");
		// Zero entrance animation rules should use --lh-ease-exit (explicit *-out exit animations and [data-fold="folded"] exit transitions retain it)
		for (const m of motionCss.matchAll(/([^{}]+)\{([^{}]*animation:\s*[^;]*--lh-ease-exit[^;]*;)[^{}]*\}/g)) {
			const sel = m[1]?.trim() ?? "";
			if (sel.endsWith("-out")) continue;
			assert.fail(`Entrance rule must not use --lh-ease-exit: ${sel}`);
		}
		assert.match(motionCss, /\.lh-sheet-in\s*\{\s*animation:\s*lh-sheet-in var\(--lh-dur-sheet\) var\(--lh-ease-glide\);/);
		assert.match(motionCss, /\.lh-focus-stage-in\s*\{\s*animation:\s*lh-focus-stage-in var\(--lh-dur-open\) var\(--lh-ease-arrive\)(?:\s+both)?;/);
		const sidebarPanel = fs.readFileSync(new URL("../components/sidebar-panel.tsx", import.meta.url), "utf8");
		assert.match(sidebarPanel, /ease-\[var\(--lh-ease-glide\)\]/);
		assert.match(sidebarPanel, /duration-\[var\(--lh-dur-panel\)\]/);
		assert.match(sidebarPanel, /duration-\[var\(--lh-dur-close\)\]/);
		assert.doesNotMatch(sidebarPanel, /cubic-bezier\(0\.22,1,0\.36,1\)/);
	});

	it("isLessonSwitch fires only for client-side navigation into a persisted lesson", () => {
		assert.equal(isLessonSwitch(null, "/chat/a"), false, "reload does not wipe");
		assert.equal(isLessonSwitch("/chat/a", "/chat/a"), false, "same route does not wipe");
		assert.equal(isLessonSwitch("/chat/new", "/chat/a"), false, "draft promotion does not wipe");
		assert.equal(isLessonSwitch("/chat/a", "/chat/new"), false, "new draft does not wipe");
		assert.equal(isLessonSwitch("/chat/a", "/"), false, "home is not a lesson switch");
		assert.equal(isLessonSwitch("/", "/chat/a"), true, "Home -> lesson wipes");
		assert.equal(isLessonSwitch("/chat/a", "/chat/b"), true, "lesson -> lesson wipes");
	});

	it("PhaseDivider carries the wipe class and phase attribute", () => {
		const html = renderToStaticMarkup(React.createElement(PhaseDivider, { phase: "teach" }));
		assert.ok(html.includes("lh-board-wipe"));
		assert.ok(html.includes('data-lh-wipe="phase"'));
	});
});
