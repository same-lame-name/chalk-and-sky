import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PlanMarginalia, planExists } from "../components/plan-window.tsx";
import { type LayoutNode, type PopupMessage } from "../components/plan-block.tsx";
import { computeSketchLayout } from "../components/sketch-map.tsx";
import type { PlanTree } from "../src/core/contracts.ts";

// The plan marginalia: the bare diagram in the dock band's right flank —
// full plan (padded viewBox, meet-fit), statuses + glow live by derivation,
// nothing until a tree exists. Positioning and fade live in DockOverlay.

const CHAIN: PlanTree = {
	nodes: [
		{ id: "a", title: "Alpha" },
		{ id: "b", title: "Beta" },
		{ id: "c", title: "Gamma" },
	],
	edges: [
		{ from: "a", to: "b" },
		{ from: "b", to: "c" },
	],
	version: 1,
};

/** A transcript with a successful plan_init (carrying `tree`) and
 *  optionally a tagged quiz call. */
function transcript(tree: PlanTree, taggedNodeId?: string): PopupMessage[] {
	return [
		{ id: "m1", role: "user", parts: [] } as never,
		{
			id: "m2",
			role: "assistant",
			parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree } }],
		} as never,
		...(taggedNodeId
			? [
					{
						id: "m3",
						role: "assistant",
						parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: taggedNodeId } }],
					} as never,
				]
			: []),
	];
}

describe("planExists", () => {
	it("false without a tree — the phantom-click gate (owner report, 2026-10-01)", () => {
		// A JSX element is always truthy; the WRAPPER must gate on real
		// presence or an invisible clickable button sits in the flank.
		assert.equal(planExists([]), false);
		assert.equal(planExists(transcript({ nodes: [], edges: [], version: 0 })), false);
	});

	it("true once the transcript holds a plan tree", () => {
		assert.equal(planExists(transcript(CHAIN)), true);
	});
});

describe("PlanMarginalia render", () => {
	it("renders nothing until a tree exists", () => {
		assert.equal(renderToStaticMarkup(<PlanMarginalia messages={[]} />), "");
	});

	it("renders the FULL plan (padded full-extent viewBox), not a windowed crop", () => {
		const html = renderToStaticMarkup(<PlanMarginalia messages={transcript(CHAIN)} />);
		// The viewBox covers the whole layout plus the glow-clearing pad —
		// never the retired window's 2:1 crop.
		const layout = computeSketchLayout(
			CHAIN.nodes.map((n) => ({ id: n.id, label: n.title, emphasis: "upcoming" as const })),
			CHAIN.edges.map((e) => ({ from: e.from, to: e.to })),
		);
		const pad = 24; // MARGIN_PAD: GRAPH_PAD + 16 (glow halo clearance)
		const vb = `viewBox="${layout.originX - pad} ${layout.originY - pad} ${layout.width + 2 * pad} ${layout.height + 2 * pad}"`;
		assert.ok(html.includes(vb), `expected ${vb} in the svg`);
		assert.ok(!/viewBox="-?\d+(\.\d+)? -?\d+(\.\d+)? 360 180"/.test(html), "the windowed viewBox is retired");
		// Meet-fit mode: uses centralized --font-sketch voice.
		assert.ok(html.includes('font-family:var(--font-sketch)'), "uses centralized sketch font");
	});

	it("highlights the current node with a double-inked frame and dims upcoming edges (live statuses)", () => {
		const html = renderToStaticMarkup(<PlanMarginalia messages={transcript(CHAIN, "b")} />);
		assert.ok(html.includes('data-sketch-frame="current"'), "double-inked frame on the current node");
		assert.ok(!html.includes("feGaussianBlur"), "no neon Gaussian blur halo");
		assert.ok(html.includes('data-testid="plan-node-b" data-status="current"'), "b is current");
		assert.ok(html.includes('data-dim="true"'), "dimmed edge into upcoming node");
	});
});

// ─── The canvas must cover the arrows (owner, 2026-10-10) ────────────────────
// The owner's REAL linear-algebra plan (chat_mv19m6xe, plan_init's mermaid
// parsed to nodes/edges — golden fixtures use real data, owner ruling
// 2026-10-10): a cross-column edge's bezier control points reached x=776
// while dagre's node-extent width was 754 — 14px of arrow clipped at the
// viewBox edge (the Hume plan cut 20px the same way).
const LINEAR_ALGEBRA_NODES: LayoutNode[] = [
{ id: "vector-space-axioms", title: "What a vector space is" },
	{ id: "span-basis-dimension", title: "Span, basis, dimension" },
	{ id: "matrix-as-map", title: "Matrices as maps" },
	{ id: "elimination-rank", title: "Elimination exposes rank" },
	{ id: "determinant-volume", title: "Det as volume scaling" },
	{ id: "orthogonality-complements", title: "Orthogonality and complements" },
	{ id: "projection-theorem", title: "The projection theorem" },
	{ id: "transpose-adjoint", title: "The transpose as bridge" },
	{ id: "normal-equations", title: "Least squares, normal equations" },
	{ id: "eigen-diagonalization", title: "Eigenvectors as coordinates" },
	{ id: "spectral-theorem", title: "The spectral theorem" },
	{ id: "pca-synthesis", title: "Goal: PCA and least-squares derivations" }
];
const LINEAR_ALGEBRA_EDGES: ReadonlyArray<{ from: string; to: string }> = [
{ from: "span-basis-dimension", to: "matrix-as-map" },
	{ from: "matrix-as-map", to: "elimination-rank" },
	{ from: "matrix-as-map", to: "determinant-volume" },
	{ from: "matrix-as-map", to: "orthogonality-complements" },
	{ from: "span-basis-dimension", to: "orthogonality-complements" },
	{ from: "orthogonality-complements", to: "projection-theorem" },
	{ from: "orthogonality-complements", to: "transpose-adjoint" },
	{ from: "matrix-as-map", to: "transpose-adjoint" },
	{ from: "projection-theorem", to: "normal-equations" },
	{ from: "transpose-adjoint", to: "normal-equations" },
	{ from: "matrix-as-map", to: "normal-equations" },
	{ from: "determinant-volume", to: "eigen-diagonalization" },
	{ from: "matrix-as-map", to: "eigen-diagonalization" },
	{ from: "span-basis-dimension", to: "eigen-diagonalization" },
	{ from: "eigen-diagonalization", to: "spectral-theorem" },
	{ from: "transpose-adjoint", to: "spectral-theorem" },
	{ from: "orthogonality-complements", to: "spectral-theorem" },
	{ from: "spectral-theorem", to: "pca-synthesis" },
	{ from: "normal-equations", to: "pca-synthesis" }
];

describe("computeSketchLayout ink extent", () => {
	it("covers every node and routed edge waypoint on the real linear-algebra plan", () => {
		const L = computeSketchLayout(
			LINEAR_ALGEBRA_NODES.map((n) => ({ id: n.id, label: n.title, emphasis: "upcoming" as const })),
			LINEAR_ALGEBRA_EDGES.map((e) => ({ from: e.from, to: e.to })),
		);
		let maxX = -Infinity;
		for (const n of LINEAR_ALGEBRA_NODES) {
			maxX = Math.max(maxX, (L.x.get(n.id) ?? 0) + (L.nodeW.get(n.id) ?? 0));
		}
		for (const pts of L.edgePts.values()) {
			for (const pt of pts) maxX = Math.max(maxX, pt.x);
		}
		assert.ok(maxX > -Infinity, "the fixture has nodes and edges");
		assert.ok(
			maxX <= L.originX + L.width + 0.5,
			`point ${maxX} exceeds the canvas right edge ${L.originX + L.width}`,
		);
	});
});
