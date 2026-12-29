import { clusterHue, type Pt } from "./cluster-geometry";
import {
	canvasFontForRun,
	parseMathLabelRuns,
	wrapMathClusterLines,
	wrapMathLabelRuns,
	type MathLabelLine,
	type MathTextRun,
} from "./canvas-math-label";
import type { GraphRenderSettings, RegionTuning } from "@/src/core";
import { wrapRegionLabel } from "./canvas-labels.ts";
import {
	GLOW_SCALE,
	LABEL_GAP,
	LABEL_MAX_WIDTH,
	LABEL_SIZE,
	LABEL_WEIGHT,
	REGION_LABEL_MAX_LINES,
	REGION_LABEL_MAX_WIDTH,
	isImpNodeId,
	type BuiltGeometry,
	type CanvasData,
	type CanvasNode,
	type RegionMeta,
	type RegionRect,
} from "./canvas-types.ts";

/** One horizontal+vertical box-blur round over PREMULTIPLIED RGBA (Float32, stride 4). */
export function boxBlurRound(
	src: Float32Array,
	tmp: Float32Array,
	dst: Float32Array,
	w: number,
	h: number,
	radius: number,
): void {
	if (radius <= 0) {
		dst.set(src);
		return;
	}
	const div = radius * 2 + 1;
	for (let y = 0; y < h; y++) {
		const row = y * w * 4;
		let sum0 = 0, sum1 = 0, sum2 = 0, sum3 = 0;
		for (let x = -radius; x <= radius; x++) {
			const i = row + Math.min(Math.max(x, 0), w - 1) * 4;
			sum0 += src[i]!;
			sum1 += src[i + 1]!;
			sum2 += src[i + 2]!;
			sum3 += src[i + 3]!;
		}
		for (let x = 0; x < w; x++) {
			const o = row + x * 4;
			tmp[o] = sum0 / div;
			tmp[o + 1] = sum1 / div;
			tmp[o + 2] = sum2 / div;
			tmp[o + 3] = sum3 / div;
			const addI = row + Math.min(x + radius + 1, w - 1) * 4;
			const subI = row + Math.max(x - radius, 0) * 4;
			sum0 += src[addI]! - src[subI]!;
			sum1 += src[addI + 1]! - src[subI + 1]!;
			sum2 += src[addI + 2]! - src[subI + 2]!;
			sum3 += src[addI + 3]! - src[subI + 3]!;
		}
	}
	for (let x = 0; x < w; x++) {
		const col = x * 4;
		let sum0 = 0, sum1 = 0, sum2 = 0, sum3 = 0;
		for (let y = -radius; y <= radius; y++) {
			const i = col + Math.min(Math.max(y, 0), h - 1) * w * 4;
			sum0 += tmp[i]!;
			sum1 += tmp[i + 1]!;
			sum2 += tmp[i + 2]!;
			sum3 += tmp[i + 3]!;
		}
		for (let y = 0; y < h; y++) {
			const o = col + y * w * 4;
			dst[o] = sum0 / div;
			dst[o + 1] = sum1 / div;
			dst[o + 2] = sum2 / div;
			dst[o + 3] = sum3 / div;
			const addI = col + Math.min(y + radius + 1, h - 1) * w * 4;
			const subI = col + Math.max(y - radius, 0) * w * 4;
			sum0 += tmp[addI]! - tmp[subI]!;
			sum1 += tmp[addI + 1]! - tmp[subI + 1]!;
			sum2 += tmp[addI + 2]! - tmp[subI + 2]!;
			sum3 += tmp[addI + 3]! - tmp[subI + 3]!;
		}
	}
}

/** Minimum world span for degenerate (1-star or collinear) bounding boxes. */
const MIN_DEGENERATE_WORLD_SPAN = 320;

/** The camera transform that frames `bbox` in a w×h viewport with padding. */
export function fitTransform(
	bbox: { minX: number; maxX: number; minY: number; maxY: number },
	w: number,
	h: number,
	padding: number,
): { x: number; y: number; k: number } {
	const rawW = bbox.maxX - bbox.minX;
	const rawH = bbox.maxY - bbox.minY;
	const bw = rawW < 1 ? Math.max(rawH, MIN_DEGENERATE_WORLD_SPAN) : rawW;
	const bh = rawH < 1 ? Math.max(rawW, MIN_DEGENERATE_WORLD_SPAN) : rawH;
	const k = Math.min((w - 2 * padding) / bw, (h - 2 * padding) / bh);
	const cx = (bbox.minX + bbox.maxX) / 2;
	const cy = (bbox.minY + bbox.maxY) / 2;
	return { x: w / 2 - cx * k, y: h / 2 - cy * k, k };
}

function sortedQuantile(sorted: readonly number[], q: number): number {
	if (sorted.length === 0) return 0;
	if (sorted.length === 1) return sorted[0]!;
	const pos = q * (sorted.length - 1);
	const lo = Math.floor(pos);
	const hi = Math.min(sorted.length - 1, Math.ceil(pos));
	const frac = pos - lo;
	return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac;
}

/**
 * Home ambient landing camera: frames the densest constellation bulk using an
 * outlier-resistant core bounding box (P10–P90) and kernel-density peak center,
 * anchored comfortably right of the top-left greeting.
 */
export function ambientFrameTransform(
	bbox: { minX: number; maxX: number; minY: number; maxY: number },
	w: number,
	h: number,
	nodes: ReadonlyArray<{ id?: string; x: number; y: number }>,
	_labelZoom: number,
	recentIds?: ReadonlySet<string>,
): { x: number; y: number; k: number; kFit: number; coreSpanW: number; coreSpanH: number } {
	const fullFit = fitTransform(bbox, w, h, 40);
	const n = nodes.length;
	if (n === 0) {
		return {
			x: fullFit.x,
			y: fullFit.y,
			k: fullFit.k,
			kFit: fullFit.k,
			coreSpanW: Math.max(bbox.maxX - bbox.minX, 1),
			coreSpanH: Math.max(bbox.maxY - bbox.minY, 1),
		};
	}

	const xs = nodes.map((p) => p.x).sort((a, b) => a - b);
	const ys = nodes.map((p) => p.y).sort((a, b) => a - b);

	if (n <= 5) {
		const k = Math.min(fullFit.k * 1.18, 2.5);
		const cx = sortedQuantile(xs, 0.5);
		const cy = sortedQuantile(ys, 0.5);
		return {
			x: w * 0.5 - cx * k,
			y: h * 0.5 - cy * k,
			k,
			kFit: fullFit.k,
			coreSpanW: Math.max(bbox.maxX - bbox.minX, 1),
			coreSpanH: Math.max(bbox.maxY - bbox.minY, 1),
		};
	}

	const coreBBox = {
		minX: sortedQuantile(xs, 0.1),
		maxX: sortedQuantile(xs, 0.9),
		minY: sortedQuantile(ys, 0.1),
		maxY: sortedQuantile(ys, 0.9),
	};
	const coreSpanW = Math.max(coreBBox.maxX - coreBBox.minX, MIN_DEGENERATE_WORLD_SPAN * 0.5);
	const coreSpanH = Math.max(coreBBox.maxY - coreBBox.minY, MIN_DEGENERATE_WORLD_SPAN * 0.5);

	const bandwidth = Math.max(48, Math.hypot(coreSpanW, coreSpanH) * 0.24);
	const invTwoSigma2 = 1 / (2 * bandwidth * bandwidth);
	let bestScore = -1;
	let peakIdx = 0;
	for (let i = 0; i < n; i++) {
		const a = nodes[i]!;
		let score = 0;
		for (let j = 0; j < n; j++) {
			const b = nodes[j]!;
			const dx = a.x - b.x;
			const dy = a.y - b.y;
			const weight = b.id && recentIds?.has(b.id) ? 1.35 : 1;
			score += weight * Math.exp(-(dx * dx + dy * dy) * invTwoSigma2);
		}
		if (score > bestScore) {
			bestScore = score;
			peakIdx = i;
		}
	}
	const peak = nodes[peakIdx]!;
	let sumW = 0;
	let sumX = 0;
	let sumY = 0;
	for (let j = 0; j < n; j++) {
		const b = nodes[j]!;
		const dx = peak.x - b.x;
		const dy = peak.y - b.y;
		const d2 = dx * dx + dy * dy;
		const base = b.id && recentIds?.has(b.id) ? 1.35 : 1;
		const wLocal = base * Math.exp(-d2 * invTwoSigma2);
		sumW += wLocal;
		sumX += b.x * wLocal;
		sumY += b.y * wLocal;
	}
	const cx = sumW > 0 ? sumX / sumW : peak.x;
	const cy = sumW > 0 ? sumY / sumW : peak.y;

	const growth = Math.min(1, Math.max(0, (n - 5) / 35));
	const targetW = Math.max(120, w * (0.64 - 0.08 * growth));
	const targetH = Math.max(120, h * (0.66 - 0.04 * growth));
	const framedK = Math.min(targetW / coreSpanW, targetH / coreSpanH);
	const k = Math.min(Math.max(framedK, fullFit.k * 1.18), 2.1);
	const anchorX = w * (0.5 + 0.14 * growth);
	const anchorY = h * (0.5 - 0.02 * growth);
	return {
		x: anchorX - cx * k,
		y: anchorY - cy * k,
		k,
		kFit: fullFit.k,
		coreSpanW,
		coreSpanH,
	};
}

/** One complete arrow glyph: shaft + head triangle. */
export interface ArrowGeom {
	shaftFrom: Pt;
	shaftTo: Pt;
	tip: Pt;
	left: Pt;
	right: Pt;
}

export function arrowGeometry(
	a: Pt,
	b: Pt,
	fromRadius: number,
	toRadius: number,
	headLength: number,
): ArrowGeom | null {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len = Math.hypot(dx, dy);
	if (len < 1e-6) return null;
	const ux = dx / len;
	const uy = dy / len;
	const tip = { x: b.x - ux * toRadius, y: b.y - uy * toRadius };
	const base = { x: tip.x - ux * headLength, y: tip.y - uy * headLength };
	const halfW = 0.4 * headLength;
	return {
		shaftFrom: { x: a.x + ux * fromRadius, y: a.y + uy * fromRadius },
		shaftTo: base,
		tip,
		left: { x: base.x - uy * halfW, y: base.y + ux * halfW },
		right: { x: base.x + uy * halfW, y: base.y - ux * halfW },
	};
}

/** Nearest node within `maxDist` of a screen point. */
export function pickNearest<T extends { id: string; x: number; y: number }>(
	nodes: T[],
	px: number,
	py: number,
	maxDist: number,
): T | null {
	let best: T | null = null;
	let bestD = maxDist * maxDist;
	for (const n of nodes) {
		const d = (n.x - px) ** 2 + (n.y - py) ** 2;
		if (d < bestD) {
			bestD = d;
			best = n;
		}
	}
	return best;
}

/** Derive cached world-space Path2D geometry, degrees, and wrapped math labels. */
export function buildCanvasGeometry(
	ctx: CanvasRenderingContext2D,
	data: CanvasData,
	nodeById: ReadonlyMap<string, CanvasNode>,
	settings: GraphRenderSettings,
	visible: ReadonlySet<string> | null,
): BuiltGeometry {
	const nodeR = settings.nodeSize;
	const worldLabelFont = `${LABEL_WEIGHT} ${settings.labelSize}px ${data.fontFamily}`;
	const world = {
		nodeR,
		glowOuter: nodeR * GLOW_SCALE,
		labelSize: settings.labelSize,
		labelGap: LABEL_GAP,
	};
	const isVisible = (id: string) => !visible || visible.has(id);

	const lessonPath = new Path2D();
	const notesPath = new Path2D();
	const notesOnly = data.notesOnlyIds;
	let hasNotesNodes = false;
	for (const n of data.nodes) {
		if (!isVisible(n.id) || isImpNodeId(n.id)) continue;
		if (notesOnly?.has(n.id)) {
			hasNotesNodes = true;
			notesPath.moveTo(n.x + nodeR, n.y);
			notesPath.arc(n.x, n.y, nodeR, 0, Math.PI * 2);
		} else {
			lessonPath.moveTo(n.x + nodeR, n.y);
			lessonPath.arc(n.x, n.y, nodeR, 0, Math.PI * 2);
		}
	}

	const arrowLen = settings.arrowLength;
	const shaftsPath = new Path2D();
	const headsPath = new Path2D();
	for (const e of data.edges) {
		if (!isVisible(e.from) || !isVisible(e.to)) continue;
		const a = nodeById.get(e.from);
		const b = nodeById.get(e.to);
		if (!a || !b) continue;
		const intoImp = isImpNodeId(e.to);
		const outOfImp = isImpNodeId(e.from);
		const g = arrowGeometry(a, b, outOfImp ? 0 : nodeR, intoImp ? 0 : nodeR, arrowLen);
		if (!g) continue;
		shaftsPath.moveTo(g.shaftFrom.x, g.shaftFrom.y);
		if (intoImp) {
			shaftsPath.lineTo(g.tip.x, g.tip.y);
		} else {
			shaftsPath.lineTo(g.shaftTo.x, g.shaftTo.y);
			headsPath.moveTo(g.tip.x, g.tip.y);
			headsPath.lineTo(g.left.x, g.left.y);
			headsPath.lineTo(g.right.x, g.right.y);
			headsPath.closePath();
		}
	}

	const nodeDegree = new Map<string, number>();
	for (const e of data.edges) {
		if (!isVisible(e.from) || !isVisible(e.to)) continue;
		if (!isImpNodeId(e.from)) nodeDegree.set(e.from, (nodeDegree.get(e.from) ?? 0) + 1);
		if (!isImpNodeId(e.to)) nodeDegree.set(e.to, (nodeDegree.get(e.to) ?? 0) + 1);
	}

	const labelLines = new Map<string, MathLabelLine[]>();
	const prevFont = ctx.font;
	const maxW = LABEL_MAX_WIDTH * (settings.labelSize / LABEL_SIZE);
	let measureFont = "";
	const measureRun = (run: MathTextRun): number => {
		const nextFont = canvasFontForRun(run, LABEL_WEIGHT, settings.labelSize, data.fontFamily);
		if (nextFont !== measureFont) {
			ctx.font = nextFont;
			measureFont = nextFont;
		}
		return ctx.measureText(run.text).width;
	};
	for (const n of data.nodes) {
		if (isVisible(n.id) && !isImpNodeId(n.id)) {
			const runs = parseMathLabelRuns(n.label);
			labelLines.set(n.id, wrapMathLabelRuns(runs, maxW, measureRun));
		}
	}
	ctx.font = prevFont;

	return {
		nodesPath: lessonPath,
		notesNodesPath: hasNotesNodes ? notesPath : null,
		shaftsPath,
		headsPath,
		nodeDegree,
		labelLines,
		worldLabelFont,
		world,
	};
}

/** Rasterize cluster regions into a low-res world-space blurred splat bitmap + label anchors. */
export function buildRegionBitmap(params: {
	ctx: CanvasRenderingContext2D;
	data: CanvasData | null;
	nodeById: ReadonlyMap<string, CanvasNode>;
	settings: GraphRenderSettings | null;
	visible: ReadonlySet<string> | null;
	tuning: RegionTuning;
	reuseCanvas: HTMLCanvasElement | null;
}): {
	regionCanvas: HTMLCanvasElement | null;
	regionRect: RegionRect | null;
	regionMeta: RegionMeta[];
} {
	const { ctx, data, nodeById, settings, visible, tuning, reuseCanvas } = params;
	if (!data || data.clusters.length === 0) {
		return { regionCanvas: null, regionRect: null, regionMeta: [] };
	}
	const isVisible = (id: string): boolean => !visible || visible.has(id);

	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (const c of data.clusters) {
		for (const id of c.members) {
			if (!isVisible(id)) continue;
			const n = nodeById.get(id);
			if (!n) continue;
			if (n.x < minX) minX = n.x;
			if (n.x > maxX) maxX = n.x;
			if (n.y < minY) minY = n.y;
			if (n.y > maxY) maxY = n.y;
		}
	}
	if (minX > maxX) {
		return { regionCanvas: null, regionRect: null, regionMeta: [] };
	}

	const clusterOf = new Map<string, number>();
	data.clusters.forEach((c, i) => {
		for (const id of c.members) clusterOf.set(id, i);
	});

	const regionMeta: RegionMeta[] = [];
	data.clusters.forEach((cluster) => {
		let members = 0;
		let sumX = 0;
		let sumY = 0;
		for (const id of cluster.members) {
			if (!isVisible(id)) continue;
			const n = nodeById.get(id);
			if (!n) continue;
			members++;
			sumX += n.x;
			sumY += n.y;
		}
		if (members > 0) {
			regionMeta.push({
				id: cluster.id,
				label: cluster.label || null,
				cx: sumX / members,
				cy: sumY / members,
				hue: clusterHue(cluster.id),
				lines: null,
				memberCount: members,
			});
		}
	});

	if (settings) {
		const prevFont = ctx.font;
		const screenPx = Math.max(11, Math.round(settings.clusterLabelSize * 0.88));
		ctx.font = `${LABEL_WEIGHT} ${screenPx}px ${data.fontFamily}`;
		const measureClusterRun = (run: MathTextRun) => {
			ctx.font = canvasFontForRun(run, LABEL_WEIGHT, screenPx, data.fontFamily);
			return ctx.measureText(run.text).width;
		};
		for (const rm of regionMeta) {
			ctx.font = `${LABEL_WEIGHT} ${screenPx}px ${data.fontFamily}`;
			rm.lines = rm.label
				? wrapRegionLabel(rm.label, REGION_LABEL_MAX_WIDTH, REGION_LABEL_MAX_LINES, (s) => ctx.measureText(s).width)
				: null;
			rm.mathLines = rm.label
				? wrapMathClusterLines(rm.label, REGION_LABEL_MAX_WIDTH, REGION_LABEL_MAX_LINES, measureClusterRun)
				: null;
		}
		ctx.font = prevFont;
	}

	if (!tuning.enabled) {
		return { regionCanvas: null, regionRect: null, regionMeta };
	}

	const dilationW = tuning.dilation;
	const blurW = tuning.blur;
	const padWorld = dilationW + blurW * 2;
	const spanNow = Math.max(maxX - minX, maxY - minY);
	const cell = Math.max(spanNow, padWorld * 2) / tuning.bitmap;
	minX -= padWorld;
	minY -= padWorld;
	maxX += padWorld;
	maxY += padWorld;
	const spanX = maxX - minX;
	const spanY = maxY - minY;
	const bw = Math.max(1, Math.ceil(spanX / cell));
	const bh = Math.max(1, Math.ceil(spanY / cell));
	const rc = reuseCanvas ?? document.createElement("canvas");
	if (rc.width !== bw || rc.height !== bh) {
		rc.width = bw;
		rc.height = bh;
	}
	const rctx = rc.getContext("2d", { willReadFrequently: true });
	if (!rctx) return { regionCanvas: rc, regionRect: null, regionMeta };
	rctx.clearRect(0, 0, bw, bh);
	rctx.lineCap = "round";
	rctx.lineWidth = (dilationW * 2) / cell;

	data.clusters.forEach((cluster, ci) => {
		const hue = clusterHue(cluster.id);
		rctx.strokeStyle = `hsla(${hue}, 65%, ${data.colors.clusterLightness.ring}%, 1)`;
		rctx.beginPath();
		const touched = new Set<string>();
		for (const e of data.edges) {
			if (clusterOf.get(e.from) !== ci) continue;
			if (clusterOf.get(e.to) !== ci) continue;
			if (!isVisible(e.from) || !isVisible(e.to)) continue;
			const a = nodeById.get(e.from);
			const b = nodeById.get(e.to);
			if (!a || !b) continue;
			rctx.moveTo((a.x - minX) / cell, (a.y - minY) / cell);
			rctx.lineTo((b.x - minX) / cell, (b.y - minY) / cell);
			touched.add(e.from);
			touched.add(e.to);
		}
		rctx.stroke();

		rctx.fillStyle = `hsla(${hue}, 65%, ${data.colors.clusterLightness.ring}%, 1)`;
		const discR = dilationW / cell;
		for (const id of cluster.members) {
			if (touched.has(id) || !isVisible(id)) continue;
			const n = nodeById.get(id);
			if (!n) continue;
			rctx.beginPath();
			rctx.arc((n.x - minX) / cell, (n.y - minY) / cell, discR, 0, Math.PI * 2);
			rctx.fill();
		}
	});

	const blurPx = tuning.blur > 0 ? Math.max(1, Math.round(blurW / cell)) : 0;
	const img = rctx.getImageData(0, 0, bw, bh);
	const n = bw * bh * 4;
	const a = new Float32Array(n);
	for (let i = 0; i < n; i += 4) {
		const alpha = img.data[i + 3]! / 255;
		a[i] = img.data[i]! * alpha;
		a[i + 1] = img.data[i + 1]! * alpha;
		a[i + 2] = img.data[i + 2]! * alpha;
		a[i + 3] = img.data[i + 3]!;
	}
	const b = new Float32Array(n);
	const tmp = new Float32Array(n);
	boxBlurRound(a, tmp, b, bw, bh, blurPx);
	boxBlurRound(b, tmp, a, bw, bh, blurPx);
	boxBlurRound(a, tmp, b, bw, bh, blurPx);
	for (let i = 0; i < n; i += 4) {
		const alpha = b[i + 3]!;
		if (alpha <= 0) {
			img.data[i] = 0;
			img.data[i + 1] = 0;
			img.data[i + 2] = 0;
			img.data[i + 3] = 0;
		} else {
			img.data[i] = Math.round((b[i]! / alpha) * 255);
			img.data[i + 1] = Math.round((b[i + 1]! / alpha) * 255);
			img.data[i + 2] = Math.round((b[i + 2]! / alpha) * 255);
			img.data[i + 3] = Math.round(alpha * tuning.edgeAlpha);
		}
	}
	rctx.putImageData(img, 0, 0);
	return {
		regionCanvas: rc,
		regionRect: { minX, minY, w: spanX, h: spanY },
		regionMeta,
	};
}
