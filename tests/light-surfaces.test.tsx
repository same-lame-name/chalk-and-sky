/**
 * The surfaces that hardcoded dark (light-mode wave, 2026-10-29): each now
 * reads the active palette or the rendered mode.
 */

import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import React from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { confidenceRailStyle } from "../components/confidence-rail.tsx";
import { renderMermaid } from "../components/mermaid-render.ts";
import { CLUSTER_LIGHTNESS } from "../components/graph-canvas.ts";
import { BrandMark, LhMark } from "../components/lh-mark.tsx";

describe("confidence rail", () => {
	it("sits on the board background, ticks in chalk, and fills in ink", () => {
		const style = confidenceRailStyle(50);
		assert.equal(style.backgroundColor, "var(--board)");
		const tick = "color-mix(in oklab, var(--chalk) 35%, transparent)";
		assert.ok(String(style.backgroundImage).includes(`linear-gradient(90deg, ${tick}, ${tick})`));
		assert.ok(String(style.backgroundImage).includes("var(--ink)"));
		assert.ok(!String(style.backgroundImage).includes("rgba(230,230,230"));
	});
});

describe("mermaid (pele)", () => {
	it("renders synchronous theme-reactive SVGs bound to Chalk & Sky --pele-* CSS tokens", () => {
		const res = renderMermaid("graph TD\nA[Input] --> B[Output]");
		assert.equal(res.error, null);
		assert.ok(res.svg && /class="[^"]*\bpele\b/.test(res.svg));
		assert.ok(res.svg.includes("var(--pele-"));
		const css = readGlobalsCss();
		assert.ok(css.includes("--pele-bg: var(--board);"));
		assert.ok(css.includes("--pele-fg: var(--chalk);"));
		assert.ok(css.includes("--pele-surface: var(--board-raised);"));
		assert.ok(css.includes("--pele-accent: var(--ink);"));
		assert.ok(css.includes("--pele-font: var(--font-sketch);"));
	});
});

describe("graph clusters", () => {
	it("dark keeps high contrast lightness; light darkens rings and labels", () => {
		assert.deepEqual(CLUSTER_LIGHTNESS.dark, { ring: 62, label: 84 });
		assert.ok(CLUSTER_LIGHTNESS.light.ring < CLUSTER_LIGHTNESS.dark.ring);
		assert.ok(CLUSTER_LIGHTNESS.light.label < CLUSTER_LIGHTNESS.dark.label);
	});
});

describe("Brand mark", () => {
	it("renders the Chalk & Sky constellation stroke mark in currentColor", () => {
		assert.equal(LhMark, BrandMark);
		const html = renderToStaticMarkup(<BrandMark />);
		assert.ok(html.includes('viewBox="0 0 24 24"'));
		assert.ok(html.includes('stroke="currentColor"'));
		assert.ok(html.includes('fill="none"'));
		assert.equal((html.match(/<circle\b/g) ?? []).length, 3);
		assert.ok(html.includes('d="M7 10.2 10.1 7.45M14.2 7.05 16.7 8.45M4 18.8Q12 16.4 20 18.8"'));
		assert.ok(!html.includes("#fff"));
		assert.ok(!html.includes("rgb("));
	});
});
