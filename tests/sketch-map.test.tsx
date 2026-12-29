import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SketchMap, computeSketchLayout } from "../components/sketch-map.tsx";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import {
	BUILTIN_THEMES,
	estimateSketchLineWidth,
	sketchEdgeGeometry,
	sketchOpenArrowhead,
	sketchRoundedFrame,
	sketchUnderline,
	wrapSketchLabel,
	type SketchMapEdge,
	type SketchMapNode,
} from "../src/core/index.ts";

const THEME = BUILTIN_THEMES[0]!;

describe("pure sketch-map geometry", () => {
	it("produces deterministic hand-inked contours and clean straight reduced-motion paths", () => {
		const a = sketchRoundedFrame(10, 20, 140, 48, "node-a");
		const b = sketchRoundedFrame(10, 20, 140, 48, "node-a");
		const c = sketchRoundedFrame(10, 20, 140, 48, "node-b");
		assert.equal(a.primary, b.primary);
		assert.equal(a.echo, b.echo);
		assert.notEqual(a.primary, c.primary);
		assert.ok(a.primary.includes("Q "), "organic mode uses quadratic curves");

		const straight = sketchRoundedFrame(10, 20, 140, 48, "node-a", { straight: true });
		assert.equal(straight.primary, straight.echo);
		assert.ok(straight.primary.endsWith("Z"));
	});

	it("draws open-V arrowheads and deterministic underlines", () => {
		const head = sketchOpenArrowhead({ x: 80, y: 100 }, Math.PI / 2, "e1");
		const headStraight = sketchOpenArrowhead({ x: 80, y: 100 }, Math.PI / 2, "e1", { straight: true });
		assert.ok(head.startsWith("M "));
		assert.ok(!head.endsWith("Z"), "open-V arrowhead never closes into a solid polygon");
		assert.ok(headStraight.includes("L 80 100 L"));

		const ul = sketchUnderline(10, 100, 38, "step-1");
		assert.ok(ul.includes("Q "));
	});

	it("clamps steep approaches to ±40° around the target face normal with docking gap", () => {
		const box = { x: 20, y: 100, w: 160, h: 48 };
		const geom = sketchEdgeGeometry([{ x: 60, y: 60 }, { x: 100, y: 100 }], box, "steep");
		assert.equal(geom.tip.x, 100);
		assert.equal(geom.tip.y, 94, "tip docks 6px outside top border");
		const slope = Math.cos(geom.angle) / Math.sin(geom.angle);
		assert.ok(Math.abs(slope - Math.tan((40 * Math.PI) / 180)) < 0.02);
	});

	it("wraps long labels without truncation and estimates conservative SSR widths", () => {
		assert.deepEqual(wrapSketchLabel("Predict, then correct carefully", 18), [
			"Predict, then",
			"correct carefully",
		]);
		assert.ok(estimateSketchLineWidth("MMMMMMMMMM") > estimateSketchLineWidth("iiiiiiiiii"));
	});
});

describe("<SketchMap /> rendering", () => {
	const nodes: SketchMapNode[] = [
		{ id: "v", label: "Mastery is hidden", emphasis: "visited" },
		{ id: "c", label: "Predict, then correct", emphasis: "current" },
		{ id: "u", label: "Why one scalar works", emphasis: "upcoming" },
		{ id: "n", label: "Whiteboard box", emphasis: "neutral" },
	];
	const edges: SketchMapEdge[] = [
		{ from: "v", to: "c", dim: false },
		{ from: "c", to: "u", dim: true },
		{ from: "u", to: "n", dim: true },
	];

	it("renders centralized --font-sketch, 3-tier hand-inked cards without blur halos, and open arrowheads", () => {
		const html = renderToStaticMarkup(
			<AppearanceProvider initialAppearance={{}} initialTheme={THEME}>
				<SketchMap nodes={nodes} edges={edges} pad={8} />
			</AppearanceProvider>,
		);
		assert.ok(html.includes("font-family:var(--font-sketch)"));
		assert.ok(html.includes('data-testid="sketch-node-v"'));
		assert.ok(html.includes('data-testid="sketch-node-c"'));
		assert.ok(html.includes('data-testid="sketch-node-u"'));
		assert.ok(html.includes('data-testid="sketch-node-n"'));
		assert.ok(html.includes('data-sketch-frame="visited"'));
		assert.ok(html.includes('data-sketch-frame="current"'));
		assert.ok(html.includes('data-sketch-frame="upcoming"'));
		assert.ok(html.includes('data-sketch-frame="neutral"'));
		assert.equal((html.match(/data-sketch-frame="/g) ?? []).length, 4, "every node renders a contoured card");
		assert.ok(!html.includes("feGaussianBlur"), "no neon Gaussian glow halo");
		assert.equal((html.match(/data-sketch-arrowhead="open"/g) ?? []).length, 3);
		assert.ok(html.includes('stroke-dasharray="6 4"'), "upcoming card uses dashed hand-inked border");
		assert.ok(html.includes('stroke-dasharray="5 4"'), "upcoming edges use dashed hand-drawn stroke");
	});

	it("expands node geometry cleanly when browser-measured widths exceed SSR estimates", () => {
		const ssrLayout = computeSketchLayout(nodes, edges);
		const wideMeasured = new Map([["c", 260]]);
		const wideLayout = computeSketchLayout(nodes, edges, wideMeasured);
		assert.ok((wideLayout.nodeW.get("c") ?? 0) > (ssrLayout.nodeW.get("c") ?? 0));
		assert.ok((wideLayout.nodeW.get("c") ?? 0) >= 300);
	});

	it("produces byte-identical SSR markup with hand-inked <g data-mark> and zero <circle data-mark>", () => {
		const renderOnce = () =>
			renderToStaticMarkup(
				<AppearanceProvider initialAppearance={{}} initialTheme={THEME}>
					<SketchMap nodes={nodes} edges={edges} pad={8} />
				</AppearanceProvider>,
			);
		const first = renderOnce();
		const second = renderOnce();
		assert.equal(first, second);
		assert.ok(first.includes('<g data-mark="visited"'));
		assert.ok(!first.includes("<circle data-mark="));
	});
});
