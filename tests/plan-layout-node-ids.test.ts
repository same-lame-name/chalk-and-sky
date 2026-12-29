/**
 * Plan ids are authoring data: a title like "func NewUser() *User" may
 * reasonably be keyed "constructor". dagre keys plain objects by node id
 * (order/sort-subgraph.js's `subgraphs` map among them), so an id naming an
 * Object.prototype member used to resolve to the prototype value instead of
 * the node. `computeSketchLayout` namespaces ids before handing them to dagre
 * so reserved Object.prototype names lay out like any other node.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { computeSketchLayout } from "../components/sketch-map.tsx";

const RESERVED_IDS = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];

const NODES = RESERVED_IDS.map((id) => ({ id, label: `Step ${id}`, emphasis: "upcoming" as const }));
const EDGES = RESERVED_IDS.slice(0, -1).map((id, index) => ({ from: id, to: RESERVED_IDS[index + 1]! }));

test("plan node ids that collide with Object.prototype keys lay out in SketchMap", () => {
	const layout = computeSketchLayout(NODES, EDGES);

	for (const node of NODES) {
		const x = layout.x.get(node.id);
		const y = layout.y.get(node.id);
		assert.ok(Number.isFinite(x), `x for ${node.id}`);
		assert.ok(Number.isFinite(y), `y for ${node.id}`);
		assert.ok(layout.nodeW.get(node.id)! > 0, `width for ${node.id}`);
		assert.ok(layout.nodeH.get(node.id)! > 0, `height for ${node.id}`);
	}

	for (const edge of EDGES) {
		const points = layout.edgePts.get(`${edge.from}->${edge.to}`);
		assert.ok(points && points.length >= 2, `route for ${edge.from}->${edge.to}`);
	}

	assert.ok(layout.width > 0);
	assert.ok(layout.height > 0);
});

test("ordinary plan node ids keep vertical top-to-bottom geometry", () => {
	const nodes = [
		{ id: "a", label: "A", emphasis: "visited" as const },
		{ id: "b", label: "B", emphasis: "current" as const },
	];
	const layout = computeSketchLayout(nodes, [{ from: "a", to: "b" }]);
	assert.ok(layout.y.get("b")! > layout.y.get("a")!);
});
