import { zoomIdentity, type ZoomTransform } from "d3-zoom";
import {
	createGraphSimulation,
	type LayoutNode,
	type PhysicsTuning,
} from "@/src/core";
import type { Simulation, SimulationLinkDatum } from "d3-force";
import type { Pt } from "./cluster-geometry";
import { fitTransform } from "./canvas-layout.ts";
import {
	LIVE_ALPHA_DECAY,
	SIM_SETTLE_ALPHA,
	ZOOM_EASE_MS,
	isImpNodeId,
	type CanvasData,
	type CanvasNode,
} from "./canvas-types.ts";

export interface WorldBBox {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
}

export function computeWorldBBox(nodes: readonly CanvasNode[]): WorldBBox {
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (const n of nodes) {
		if (n.x < minX) minX = n.x;
		if (n.y < minY) minY = n.y;
		if (n.x > maxX) maxX = n.x;
		if (n.y > maxY) maxY = n.y;
	}
	return { minX, maxX, minY, maxY };
}

export function isBBoxInViewport(
	worldBBox: WorldBBox | null,
	viewW: number,
	viewH: number,
	transform: ZoomTransform,
): boolean {
	if (!worldBBox) return true;
	if (viewW < 10 || viewH < 10) return true;
	const { x: tx, y: ty, k } = transform;
	if (!Number.isFinite(k) || !Number.isFinite(tx) || !Number.isFinite(ty) || k < 0.02 || k > 40) return false;
	const sx0 = worldBBox.minX * k + tx;
	const sx1 = worldBBox.maxX * k + tx;
	const sy0 = worldBBox.minY * k + ty;
	const sy1 = worldBBox.maxY * k + ty;
	const pad = 20;
	return sx1 > pad && sx0 < viewW - pad && sy1 > pad && sy0 < viewH - pad;
}

export function computeCoreFitBox(nodes: readonly CanvasNode[], worldBBox: WorldBBox): WorldBBox {
	let targetBox = worldBBox;
	const realNodes = nodes.filter((n) => !isImpNodeId(n.id));
	if (realNodes.length >= 6) {
		const xs = realNodes.map((n) => n.x).sort((a, b) => a - b);
		const ys = realNodes.map((n) => n.y).sort((a, b) => a - b);
		const lo = Math.floor(realNodes.length * 0.05);
		const hi = Math.min(realNodes.length - 1, Math.ceil(realNodes.length * 0.95) - 1);
		const coreMinX = xs[lo]!;
		const coreMaxX = xs[hi]!;
		const coreMinY = ys[lo]!;
		const coreMaxY = ys[hi]!;
		const coreW = Math.max(coreMaxX - coreMinX, 1);
		const coreH = Math.max(coreMaxY - coreMinY, 1);
		const fullW = Math.max(worldBBox.maxX - worldBBox.minX, 1);
		const fullH = Math.max(worldBBox.maxY - worldBBox.minY, 1);
		if (fullW > coreW * 2.2 || fullH > coreH * 2.2) {
			targetBox = { minX: coreMinX, maxX: coreMaxX, minY: coreMinY, maxY: coreMaxY };
		}
	}
	return targetBox;
}

export function computeFocusNodeTransform(
	node: CanvasNode,
	w: number,
	h: number,
	currentK: number,
	kFit: number,
): ZoomTransform {
	const targetK = Math.min(40, Math.max(currentK, kFit * 1.4));
	const targetX = w > 720 ? (w - 380) / 2 : w / 2;
	const targetY = h / 2;
	return zoomIdentity.translate(targetX - node.x * targetK, targetY - node.y * targetK).scale(targetK);
}

export interface ViewportPadding {
	readonly top: number;
	readonly bottom: number;
	readonly left: number;
	readonly right: number;
}

/** Asymmetric Sky room-spotlight padding (`A-4`): clears top chrome (108px) and bottom command bar + spotlight banner stack (232px). */
export const SPOTLIGHT_VIEWPORT_PADDING: ViewportPadding = {
	top: 108,
	bottom: 232,
	left: 96,
	right: 96,
};

export function computeFitNodesTransform(
	matched: readonly CanvasNode[],
	w: number,
	h: number,
	kFit: number,
	padding?: number | ViewportPadding,
): ZoomTransform {
	const pad: ViewportPadding =
		typeof padding === "number"
			? { top: padding, bottom: padding, left: padding, right: padding }
			: (padding ?? { top: 88, bottom: 88, left: 88, right: 88 });
	const availW = Math.max(80, w - pad.left - pad.right);
	const availH = Math.max(80, h - pad.top - pad.bottom);
	const cxView = pad.left + availW / 2;
	const cyView = pad.top + availH / 2;

	if (matched.length === 1) {
		const n = matched[0]!;
		const targetK = Math.min(40, Math.max(kFit * 1.4, 0.5));
		return zoomIdentity.translate(cxView - n.x * targetK, cyView - n.y * targetK).scale(targetK);
	}

	const bbox = computeWorldBBox(matched);
	const rawW = bbox.maxX - bbox.minX;
	const rawH = bbox.maxY - bbox.minY;
	const bw = rawW < 1 ? Math.max(rawH, 320) : rawW;
	const bh = rawH < 1 ? Math.max(rawW, 320) : rawH;
	const fitK = Math.min(availW / bw, availH / bh);
	const targetK = Math.min(Math.max(fitK, kFit * 0.85), Math.min(40, Math.max(kFit * 2.2, 0.5)));
	const cx = (bbox.minX + bbox.maxX) / 2;
	const cy = (bbox.minY + bbox.maxY) / 2;
	return zoomIdentity.translate(cxView - cx * targetK, cyView - cy * targetK).scale(targetK);
}

export function collectFocusNeighbors(nodeId: string, data: CanvasData): Set<string> {
	const neighbors = new Set<string>([nodeId]);
	for (const e of data.edges) {
		if (e.from === nodeId) neighbors.add(e.to);
		if (e.to === nodeId) neighbors.add(e.from);
	}
	for (const e of data.logicalEdges ?? []) {
		if (e.from === nodeId) neighbors.add(e.to);
		if (e.to === nodeId) neighbors.add(e.from);
	}
	for (const imp of data.impLinks ?? []) {
		if (imp.conclusion === nodeId || imp.premises.includes(nodeId)) {
			neighbors.add(imp.conclusion);
			for (const p of imp.premises) neighbors.add(p);
		}
	}
	return neighbors;
}

export function stepZoomTransform(
	current: ZoomTransform,
	target: { k: number; x: number; y: number },
	dt: number,
	reducedMotion = false,
): { next: ZoomTransform; done: boolean } {
	if (reducedMotion) {
		const scale = target.k / current.k;
		const x = target.x - (target.x - current.x) * scale;
		const y = target.y - (target.y - current.y) * scale;
		return { next: zoomIdentity.translate(x, y).scale(target.k), done: true };
	}
	const blend = 1 - Math.exp(-dt / ZOOM_EASE_MS);
	let k = current.k + (target.k - current.k) * blend;
	let done = false;
	if (Math.abs(target.k - k) / target.k < 0.002) {
		k = target.k;
		done = true;
	}
	const scale = k / current.k;
	const x = target.x - (target.x - current.x) * scale;
	const y = target.y - (target.y - current.y) * scale;
	return { next: zoomIdentity.translate(x, y).scale(k), done };
}

export function physicsTuningChanged(a: PhysicsTuning, b: PhysicsTuning): boolean {
	return (
		a.chargeStrength !== b.chargeStrength ||
		a.linkStrength !== b.linkStrength ||
		a.linkDistance !== b.linkDistance ||
		a.gravity !== b.gravity ||
		a.clusterPull !== b.clusterPull ||
		a.velocityDecay !== b.velocityDecay ||
		a.depthMode !== b.depthMode ||
		a.depthStrength !== b.depthStrength ||
		a.depthSpacing !== b.depthSpacing ||
		a.depthBaseRadius !== b.depthBaseRadius
	);
}

export function buildGraphForceSim(
	data: CanvasData | null,
	physicsTuning: PhysicsTuning,
	simCenter: Pt,
): {
	sim: Simulation<LayoutNode, SimulationLinkDatum<LayoutNode>> | null;
	simById: Map<string, LayoutNode>;
} {
	if (!data || data.nodes.length === 0) {
		return { sim: null, simById: new Map() };
	}
	const t = physicsTuning;
	const sim = createGraphSimulation(data.nodes, data.edges, {
		logicalEdges: data.logicalEdges,
		impLinks: data.impLinks,
		gravity: { x: simCenter.x, y: simCenter.y, strength: t.gravity },
		alphaDecay: LIVE_ALPHA_DECAY,
		velocityDecay: t.velocityDecay,
		chargeStrength: t.chargeStrength,
		linkStrength: t.linkStrength,
		linkDistance: t.linkDistance,
		clusterPull:
			data.clusters.length > 0 ? { clusters: data.clusters, strength: t.clusterPull } : undefined,
		depthAnchor:
			t.depthMode === "off"
				? undefined
				: {
						mode: t.depthMode,
						strength: t.depthStrength,
						spacing: t.depthSpacing,
						baseRadius: t.depthBaseRadius,
						center: simCenter,
					},
	});
	const simById = new Map(data.nodes.map((n) => [n.id, n as LayoutNode]));
	sim.alpha(SIM_SETTLE_ALPHA);
	return { sim, simById };
}
