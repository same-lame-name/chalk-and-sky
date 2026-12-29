import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<InteractionLayersProvider>{node}</InteractionLayersProvider>);
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	PlanBlock,
	PlanDiagram,
	PlanPopup,
	topoFor,
	type PopupMessage,
} from "../components/plan-block.tsx";
import { computeSketchLayout } from "../components/sketch-map.tsx";
import type { PlanBlockData, PlanTree } from "../src/core/contracts.ts";

// Plan blocks: the pure layered layout, the frozen-snapshot rendering
// (full = borderless + column-filling
// with the glowing current), and the popup's LIVE derivation.

const CHAIN: PlanTree = {
	nodes: [
		{ id: "a", title: "Alpha node" },
		{ id: "b", title: "Beta node" },
		{ id: "c", title: "Gamma node" },
	],
	edges: [
		{ from: "a", to: "b" },
		{ from: "b", to: "c" },
	],
	version: 1,
};

describe("plan block layout (pure)", () => {
	it("layers a chain top-down, one node per depth row", () => {
		const { order, depth } = topoFor(CHAIN.nodes, CHAIN.edges);
		assert.deepEqual(order.map((n) => n.id), ["a", "b", "c"]);
		assert.equal(depth.get("c"), 2);
		const layout = computeSketchLayout(
			CHAIN.nodes.map((n) => ({ id: n.id, label: n.title, emphasis: "upcoming" as const })),
			CHAIN.edges.map((e) => ({ from: e.from, to: e.to })),
		);
		assert.ok(layout.y.get("a")! < layout.y.get("b")! && layout.y.get("b")! < layout.y.get("c")!);
		assert.ok(layout.width > 0 && layout.height > 0);
	});

	it("centers same-depth nodes over the widest row; tolerates dangling edges", () => {
		const nodes = [
			{ id: "r", label: "Root", emphasis: "upcoming" as const },
			{ id: "x", label: "Left", emphasis: "upcoming" as const },
			{ id: "y", label: "Right", emphasis: "upcoming" as const },
		];
		const layout = computeSketchLayout(nodes, [
			{ from: "r", to: "x" },
			{ from: "r", to: "y" },
			{ from: "ghost", to: "r" },
		]);
		assert.equal(layout.y.get("x"), layout.y.get("y"));
		assert.ok(layout.y.get("r")! < layout.y.get("x")!);
		assert.equal(layout.edgePts.size, 2, "dangling edge is ignored defensively");
	});
});

describe("plan block render", () => {
	it("full block: quiet borderless chapter trigger in the transcript", () => {
		const data: PlanBlockData = {
			kind: "full",
			at: "2026-09-09T12:00:00Z",
			current: null,
			nodes: [
				{ id: "a", title: "Alpha node", status: "visited" },
				{ id: "b", title: "Beta node", status: "upcoming" },
			],
			edges: [{ from: "a", to: "b" }],
		};
		const html = renderToStaticMarkup(<PlanBlock data={data} onOpen={() => {}} />);
		assert.match(html, /data-testid="plan-block-full"/);
		// Borderless trigger: carries no outer card border/rounded chrome.
		assert.ok(!/data-testid="plan-block-full"[^>]*\bborder\b/.test(html), "no wrapping card chrome");
		assert.match(html, /We mapped 2 steps/);
		assert.match(html, /open full map/);
		assert.ok(!/stroke-white|fill-white/.test(html), "no hardcoded white ink");
		assert.ok(html.includes('aria-label="Open the full plan"'), "the trigger names itself (tooltip copy)");
	});

});

describe("plan popup (live derivation)", () => {
	function messages(): PopupMessage[] {
		return [
			{
				parts: [
					{
						type: "tool-plan_init",
						state: "output-available",
						output: { ok: true, tree: CHAIN },
					},
				],
			},
			{
				parts: [
					{
						type: "tool-quiz",
						state: "output-available",
						input: { nodeId: "a" },
						output: { correct: true },
					},
				],
			},
			{
				parts: [
					{
						type: "tool-quiz",
						state: "input-available",
						input: { nodeId: "b" },
					},
				],
			},
		];
	}

	it("derives statuses at click time: latest tagged call → current, earlier → visited (double-inked frame, no blur halo)", () => {
		const html = renderToStaticMarkup(<PlanPopup messages={messages()} onClose={() => {}} />);
		assert.match(html, /data-testid="plan-popup"/);
		assert.match(html, /data-testid="plan-node-a" data-status="visited"/);
		assert.match(html, /data-testid="plan-node-b" data-status="current"/);
		assert.match(html, /data-testid="plan-node-c" data-status="upcoming"/);
		assert.ok(html.includes('data-sketch-frame="visited"'));
		assert.ok(html.includes('data-sketch-frame="current"'));
		assert.ok(html.includes('data-sketch-frame="upcoming"'));
		assert.match(html, /fill-\[var\(--ink-wash\)\]/);
		assert.doesNotMatch(html, /feGaussianBlur|animate-pulse/);
		assert.match(html, /data-dim="true"/);
		assert.match(html, /data-sketch-arrowhead="open"/);
		assert.match(html, /We checked this/);
		assert.match(html, /We are here/);
		assert.match(html, /Still ahead/);
		// No top-left flash: at static render settled=false, so the diagram
		// wrapper paints at opacity 0.
		assert.match(html, /opacity: ?0[;,}]/, "diagram hidden until the first fit applies");
	});

	it("dims an edge when EITHER end is upcoming — active needs both ends visited or current", () => {
		const tree: PlanTree = {
			nodes: [
				{ id: "x", title: "Gray origin" },
				{ id: "y", title: "Covered middle" },
				{ id: "z", title: "Covered latest" },
			],
			edges: [
				{ from: "x", to: "y" },
				{ from: "y", to: "z" },
			],
			version: 1,
		};
		const msgs: PopupMessage[] = [
			{ parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "y" }, output: { correct: true } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "z" }, output: { correct: true } }] },
		];
		const html = renderToStaticMarkup(<PlanPopup messages={msgs} onClose={() => {}} />);
		assert.match(html, /data-testid="plan-node-x" data-status="upcoming"/);
		assert.match(html, /data-testid="plan-node-y" data-status="visited"/);
		assert.match(html, /data-testid="plan-node-z" data-status="current"/);
		assert.equal((html.match(/data-dim="true"/g) ?? []).length, 1, "the upcoming-origin edge dims");
		assert.equal((html.match(/data-dim="false"/g) ?? []).length, 1, "the active edge stays crisp");
		assert.ok(html.includes('data-sketch-frame="visited"'), "visited renders a quiet solid hand-inked card");
		assert.ok(html.includes('data-sketch-frame="current"'), "current draws a double-inked frame");
		assert.ok(html.includes('data-sketch-frame="upcoming"'), "upcoming draws a dashed unfilled card");
		assert.ok(!/stroke-white|fill-white/.test(html), "no hardcoded white ink");
	});

	it("renders the empty state when the session has no plan", () => {
		const html = renderToStaticMarkup(<PlanPopup messages={[{ parts: [] }]} onClose={() => {}} />);
		assert.match(html, /No plan in this lesson yet\./);
	});
});
describe("plan step marks (revamp item 5)", () => {
	it("draws visited as a chalk dot, current as an ink circle, upcoming hollow, never a tick", () => {
		const nodes = [{ id: "a", title: "Start" }, { id: "b", title: "Middle" }, { id: "c", title: "End" }];
		const edges = [{ from: "a", to: "b" }, { from: "b", to: "c" }];
		const st: Record<string, "visited" | "current" | "upcoming"> = { a: "visited", b: "current", c: "upcoming" };
		const html = renderToStaticMarkup(
			<PlanDiagram nodes={nodes as never} edges={edges as never} statusOf={(id) => st[id]!} glowId="b" markerId="m" />,
		);
		assert.match(html, /data-mark="visited"/);
		assert.match(html, /data-mark="current"/);
		assert.match(html, /data-mark="upcoming"/);
		assert.ok(!/✓|✔|lucide-check/.test(html), "visited never reads as done");
	});
});
