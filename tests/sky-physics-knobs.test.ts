import assert from "node:assert/strict";
import { test } from "node:test";
import {
	createGraphSimulation,
	DEFAULT_PHYSICS_TUNING,
	incrementalLayout,
	type PhysicsTuning,
} from "../src/core/index.ts";

const NODES = [
	{ id: "n1" },
	{ id: "n2" },
	{ id: "n3" },
	{ id: "n4" },
	{ id: "n5" },
	{ id: "n6" },
];

const EDGES = [
	{ from: "n1", to: "n2" },
	{ from: "n2", to: "n3" },
	{ from: "n1", to: "n4" },
	{ from: "n4", to: "n5" },
	{ from: "n5", to: "n6" },
];

const CLUSTERS = [
	{ members: ["n1", "n2", "n3"] },
	{ members: ["n4", "n5", "n6"] },
];

function avgPairwiseDistance(pos: Map<string, { x: number; y: number }>): number {
	const pts = [...pos.values()];
	let sum = 0;
	let count = 0;
	for (let i = 0; i < pts.length; i++) {
		for (let j = i + 1; j < pts.length; j++) {
			sum += Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y);
			count++;
		}
	}
	return sum / Math.max(count, 1);
}

function avgEdgeLength(pos: Map<string, { x: number; y: number }>): number {
	let sum = 0;
	for (const e of EDGES) {
		const a = pos.get(e.from)!;
		const b = pos.get(e.to)!;
		sum += Math.hypot(a.x - b.x, a.y - b.y);
	}
	return sum / EDGES.length;
}

function maxCoordDelta(
	a: Map<string, { x: number; y: number }>,
	b: Map<string, { x: number; y: number }>,
): number {
	let best = 0;
	for (const [id, pa] of a) {
		const pb = b.get(id)!;
		best = Math.max(best, Math.hypot(pa.x - pb.x, pa.y - pb.y));
	}
	return best;
}

function runLayout(overrides: Partial<PhysicsTuning>) {
	const physics: PhysicsTuning = { ...DEFAULT_PHYSICS_TUNING, ...overrides };
	return incrementalLayout(NODES, EDGES, new Map(), {
		clusters: CLUSTERS,
		logicalEdges: EDGES,
		physics,
		anchorRetention: 1,
	});
}

test("all 10 Sky physics knobs produce measurable, physically consistent effects", () => {
	const base = runLayout({});

	// 1. chargeStrength (Repulsion): stronger repulsion spreads nodes further apart.
	const lowCharge = runLayout({ chargeStrength: -80 });
	const highCharge = runLayout({ chargeStrength: -1800 });
	assert.ok(
		avgPairwiseDistance(highCharge) > avgPairwiseDistance(lowCharge) * 1.4,
		`chargeStrength should expand pairwise spacing (${avgPairwiseDistance(lowCharge).toFixed(1)} -> ${avgPairwiseDistance(highCharge).toFixed(1)})`,
	);

	// 2. linkStrength (Edge pull): stronger spring pulls linked nodes tighter together.
	const weakLink = runLayout({ linkStrength: 0.05 });
	const strongLink = runLayout({ linkStrength: 2.0 });
	assert.ok(
		avgEdgeLength(strongLink) < avgEdgeLength(weakLink) * 0.9,
		`linkStrength should tighten edges (${avgEdgeLength(weakLink).toFixed(1)} -> ${avgEdgeLength(strongLink).toFixed(1)})`,
	);

	// 3. linkDistance (Edge length): larger target link distance stretches edges.
	const shortLink = runLayout({ linkDistance: 20 });
	const longLink = runLayout({ linkDistance: 220 });
	assert.ok(
		avgEdgeLength(longLink) > avgEdgeLength(shortLink) * 1.4,
		`linkDistance should lengthen edges (${avgEdgeLength(shortLink).toFixed(1)} -> ${avgEdgeLength(longLink).toFixed(1)})`,
	);

	// 4. gravity (Center pull): stronger gravity compresses the graph radius.
	const lowGrav = runLayout({ gravity: 0.005 });
	const highGrav = runLayout({ gravity: 0.35 });
	assert.ok(
		avgPairwiseDistance(highGrav) < avgPairwiseDistance(lowGrav) * 0.7,
		`gravity should compress graph span (${avgPairwiseDistance(lowGrav).toFixed(1)} -> ${avgPairwiseDistance(highGrav).toFixed(1)})`,
	);

	// 5. clusterPull (Cluster cohesion): higher clusterPull reduces intra-cluster spread.
	const intraSpread = (pos: Map<string, { x: number; y: number }>) => {
		const c1 = ["n1", "n2", "n3"].map((id) => pos.get(id)!);
		const cx = c1.reduce((s, p) => s + p.x, 0) / c1.length;
		const cy = c1.reduce((s, p) => s + p.y, 0) / c1.length;
		return c1.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / c1.length;
	};
	const noCluster = runLayout({ clusterPull: 0 });
	const tightCluster = runLayout({ clusterPull: 0.45 });
	assert.ok(
		intraSpread(tightCluster) < intraSpread(noCluster) * 0.85,
		`clusterPull should tighten intra-cluster spread (${intraSpread(noCluster).toFixed(1)} -> ${intraSpread(tightCluster).toFixed(1)})`,
	);

	// 6. velocityDecay (Damping): higher damping reduces node speed after identical early ticks.
	const simFast = createGraphSimulation(
		NODES.map((n, i) => ({ id: n.id, x: i * 10, y: 0 })),
		EDGES,
		{ velocityDecay: 0.1 },
	);
	const simDamped = createGraphSimulation(
		NODES.map((n, i) => ({ id: n.id, x: i * 10, y: 0 })),
		EDGES,
		{ velocityDecay: 0.8 },
	);
	for (let t = 0; t < 15; t++) {
		simFast.tick();
		simDamped.tick();
	}
	const speed = (sim: ReturnType<typeof createGraphSimulation>) =>
		sim.nodes().reduce((s, n) => s + Math.hypot(n.vx ?? 0, n.vy ?? 0), 0);
	assert.ok(
		speed(simDamped) < speed(simFast) * 0.5,
		`velocityDecay should damp kinetic velocity (${speed(simFast).toFixed(2)} -> ${speed(simDamped).toFixed(2)})`,
	);

	// 7. depthMode (Vertical & Radial) visibly reorganize nodes compared to Off.
	const vertical = runLayout({ depthMode: "vertical", depthStrength: 0.3, depthSpacing: 120 });
	const radial = runLayout({ depthMode: "radial", depthStrength: 0.3, depthSpacing: 120, depthBaseRadius: 60 });
	assert.ok(maxCoordDelta(base, vertical) > 40, "depthMode=vertical should reorganize nodes");
	assert.ok(maxCoordDelta(base, radial) > 40, "depthMode=radial should reorganize nodes");
	// Vertical places deeper node n6 (depth 3) higher (smaller y) than root n1 (depth 0).
	assert.ok(
		vertical.get("n6")!.y < vertical.get("n1")!.y - 100,
		`vertical depthMode should rank depth-3 n6 above depth-0 n1 (${vertical.get("n6")!.y.toFixed(1)} vs ${vertical.get("n1")!.y.toFixed(1)})`,
	);

	// 8. depthStrength: stronger pull locks nodes tighter to their depth line.
	const weakDepth = runLayout({ depthMode: "vertical", depthStrength: 0.02, depthSpacing: 140 });
	const strongDepth = runLayout({ depthMode: "vertical", depthStrength: 0.5, depthSpacing: 140 });
	assert.ok(maxCoordDelta(weakDepth, strongDepth) > 20, "depthStrength should measurably tighten depth alignment");

	// 9. depthSpacing: wider spacing increases vertical gap between depth 0 and depth 3.
	const tightSpace = runLayout({ depthMode: "vertical", depthStrength: 0.4, depthSpacing: 50 });
	const wideSpace = runLayout({ depthMode: "vertical", depthStrength: 0.4, depthSpacing: 220 });
	const tightGap = tightSpace.get("n1")!.y - tightSpace.get("n6")!.y;
	const wideGap = wideSpace.get("n1")!.y - wideSpace.get("n6")!.y;
	assert.ok(
		wideGap > tightGap * 2.5,
		`depthSpacing should stretch depth gap (${tightGap.toFixed(1)} -> ${wideGap.toFixed(1)})`,
	);

	// 10. depthBaseRadius (Radial): larger base radius pushes root ring further from center.
	const smallBase = runLayout({ depthMode: "radial", depthStrength: 0.4, depthSpacing: 80, depthBaseRadius: 20 });
	const largeBase = runLayout({ depthMode: "radial", depthStrength: 0.4, depthSpacing: 80, depthBaseRadius: 240 });
	const rSmall = Math.hypot(smallBase.get("n1")!.x, smallBase.get("n1")!.y);
	const rLarge = Math.hypot(largeBase.get("n1")!.x, largeBase.get("n1")!.y);
	assert.ok(
		rLarge > rSmall + 120,
		`depthBaseRadius should expand radial root ring (${rSmall.toFixed(1)} -> ${rLarge.toFixed(1)})`,
	);
});
