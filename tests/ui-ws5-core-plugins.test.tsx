import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const lineCount = (rel: string) => readRel(rel).split(/\r?\n/).length;

describe("UI-WS5 Gate 1: Core plugins token cohesion, reduced-motion parity, SDK build & LOC budgets", () => {
	it("enforces R8 OS + in-app reduced-motion parity across flashcards, drawing-pad, coding-questions, and competitive-arena", () => {
		const cssFiles = [
			"../plugins/flashcards/src/styles.css",
			"../plugins/drawing-pad/src/styles.css",
			"../plugins/coding-questions/src/styles.css",
			"../plugins/competitive-arena/src/styles/base.css",
		];
		for (const rel of cssFiles) {
			const css = readRel(rel);
			assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"), `${rel} honors OS reduced motion`);
			assert.ok(css.includes('html[data-lh-reduced-motion="true"]'), `${rel} honors in-app reduced motion toggle`);
		}
	});

	it("ensures rich-code-blocks enables plateToggle on smiles/abc/tikz, honors paper/chalk plate tones, and uses 1.04em TikZ calibration", () => {
		const manifest = JSON.parse(readRel("../plugins/rich-code-blocks/manifest.json")) as {
			codeBlocks: Array<{ language: string; plateToggle?: boolean }>;
		};
		for (const lang of ["smiles", "abc", "tikz"]) {
			const entry = manifest.codeBlocks.find((c) => c.language === lang);
			assert.ok(entry, `manifest declares ${lang}`);
			assert.equal(entry.plateToggle, true, `${lang} exposes Paper/Chalk plate toggle`);
		}
		const css = readRel("../plugins/rich-code-blocks/src/styles.css");
		assert.ok(css.includes('[data-plate-tone="paper"]'), "supports Paper plate tone override");
		assert.ok(css.includes('[data-plate-tone="chalk"]'), "supports Chalk plate tone override");
		const svgTs = readRel("../plugins/rich-code-blocks/src/svg.ts");
		assert.ok(svgTs.includes("1.04 / 10"), "calibrates TikZ labels to Chalk & Sky 1.04em optical scale");
	});

	it("ensures flashcards, drawing-pad, and competitive-arena align to Paper & Chalk tokens, 1.75 icon stroke, and zero middle-dot chrome", () => {
		const fcCss = readRel("../plugins/flashcards/src/styles.css");
		for (const token of ["--board", "--board-raised", "--chalk", "--dust", "--line", "--ink", "--tick", "--miss", "--caution"]) {
			assert.ok(fcCss.includes(`var(${token}`), `flashcards styles.css reads ${token}`);
		}
		assert.ok(fcCss.includes(".fc-spinner"), "flashcards includes Braille spinner styling");
		const fcMain = readRel("../plugins/flashcards/src/main.js");
		assert.ok(fcMain.includes('stroke-width="1.75"'), "flashcards icons use 1.75 stroke weight");
		assert.ok(!fcMain.includes('stroke-width="1.5"'), "legacy 1.5 stroke removed in flashcards main.js");

		const dpIcons = readRel("../plugins/drawing-pad/src/icons.ts");
		assert.ok(dpIcons.includes('stroke-width="1.75"'), "drawing-pad icons match 1.75 stroke weight");
		assert.ok(dpIcons.includes("ZOOM_IN") && dpIcons.includes("ZOOM_OUT"), "drawing-pad exposes zoom capsule icons");
		const dpMain = readRel("../plugins/drawing-pad/src/main.ts");
		assert.ok(dpMain.includes("allowDraft: true"), "preserves UI-WS2 draft-sketch capability");
		assert.ok(!dpMain.includes("Draw · sketch ready"), "purged middle-dot from drawing-pad action label");
		const dpToolbar = readRel("../plugins/drawing-pad/src/sheet-toolbar.ts");
		assert.ok(!dpToolbar.includes("Undo (Mod+Z)"), "replaces raw Mod+Z with OS-formatted shortcut tooltip");
		assert.ok(dpToolbar.includes("drawing-pad-zoom-out") && dpToolbar.includes("drawing-pad-zoom-in"), "drawing-pad exposes unified [ - | 100% | + ] zoom capsule");
		const dpCss = readRel("../plugins/drawing-pad/src/styles.css");
		assert.ok(dpCss.includes("calc(14.5px * var(--lh-ui-scale, 1))"), "drawing-pad reference scales proportionally with host typography scale");
		assert.ok(dpCss.includes("max-height: calc(100dvh - 128px)"), "drawing-pad reference card clears bottom Desk Pill");
		const cqCss = readRel("../plugins/coding-questions/src/styles.css");
		assert.ok(!cqCss.includes("margin-inline: -1rem"), "coding-questions output well is self-contained with zero negative-margin coupling");

		const caDash = readRel("../plugins/competitive-arena/src/dashboard-view.ts");
		assert.ok(!caDash.includes(" · "), "purged middle-dots from competitive-arena dashboard");
	});

	it("verifies all 5 built core-plugins artifacts exist under core-plugins/", () => {
		for (const id of ["coding-questions", "competitive-arena", "drawing-pad", "flashcards", "rich-code-blocks"]) {
			assert.ok(existsSync(new URL(`../core-plugins/${id}/manifest.json`, import.meta.url)), `built ${id}/manifest.json`);
		}
	});

	it("enforces Gate 4 file-size budgets across refactored UI-WS5 files", () => {
		assert.ok(lineCount("../components/setup-dialog.tsx") < 650, "setup-dialog.tsx < 650 LOC");
		assert.ok(lineCount("../components/settings/agent-section.tsx") < 580, "agent-section.tsx < 580 LOC");
		assert.ok(lineCount("../plugins/coding-questions/src/styles.css") < 860, "coding-questions/src/styles.css < 860 LOC");
		assert.ok(lineCount("../plugins/competitive-arena/src/dashboard-view.ts") < 850, "competitive-arena/src/dashboard-view.ts < 850 LOC");
	});
});
