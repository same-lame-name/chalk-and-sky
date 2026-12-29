/**
 * PURE SKETCHBOOK GEOMETRY & DETERMINISTIC HAND-INKED PATHS (browser-safe).
 *
 * Shared by Lesson Maps (`components/plan-block.tsx`) and any future inline
 * whiteboard diagrams (`components/sketch-map.tsx`). Deterministic from string
 * seeds so SSR and hydration never flicker, with `straight: true` support for
 * `prefers-reduced-motion: reduce`.
 */

export type SketchRankDir = "TB" | "LR";

export type SketchNodeEmphasis =
	| "visited"
	| "established"
	| "current"
	| "upcoming"
	| "solid"
	| "explored"
	| "partial"
	| "up_next"
	| "bypassed"
	| "revisit"
	| "neutral"
	| "accent";

export interface SketchMapGroup {
	readonly id: string;
	readonly title: string;
	readonly subtitle?: string;
	readonly collapsed?: boolean;
	readonly nodeIds: readonly string[];
}

export interface SketchMapNode {
	id: string;
	label: string;
	subtitle?: string;
	emphasis?: SketchNodeEmphasis;
	badge?: string;
	parentId?: string;
}

export interface SketchMapEdge {
	from: string;
	to: string;
	label?: string;
	dim?: boolean;
	kind?: "default" | "prereq" | "revisit";
}

/** FNV-1a 32-bit hash for deterministic wobble seeds per node/edge id. */
export function hashSeed(input: string): number {
	let h = 2166136261;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

/** Deterministic Mulberry32 PRNG returning values in [0, 1). */
export function createSeededRng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const SKETCH_NARROW_CHARS = new Set(" ijltfr.,:;'!|()[]-\\");
const SKETCH_WIDE_CHARS = new Set("mwMW@");
const SKETCH_CAP_DIGIT = /[A-Z0-9]/;

/**
 * Conservative SSR fallback width estimator (in px) calibrated for ~14px
 * handwriting/reading faces (`Shantell Sans`, `Source Serif 4`, `Iosevka`).
 * In live browser sessions, `<SketchMap />` replaces this with exact
 * `canvas.getContext("2d").measureText()` values.
 */
export function estimateSketchLineWidth(line: string, fontSize = 14): number {
	let w = 0;
	for (const ch of line) {
		if (SKETCH_NARROW_CHARS.has(ch)) w += 0.4 * fontSize;
		else if (SKETCH_WIDE_CHARS.has(ch)) w += 0.9 * fontSize;
		else if (SKETCH_CAP_DIGIT.test(ch)) w += 0.68 * fontSize;
		else w += 0.61 * fontSize;
	}
	return Math.ceil(w);
}

/** Greedy word wrapper that never truncates labels; chunks oversized words. */
export function wrapSketchLabel(label: string, maxChars = 24): string[] {
	const words = label.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [""];
	const atoms: string[] = [];
	for (const w of words) {
		for (let i = 0; i < w.length; i += maxChars) atoms.push(w.slice(i, i + maxChars));
	}
	const lines: string[] = [];
	for (const a of atoms) {
		const last = lines[lines.length - 1];
		if (last !== undefined && last.length + 1 + a.length <= maxChars) {
			lines[lines.length - 1] = `${last} ${a}`;
		} else {
			lines.push(a);
		}
	}
	return lines;
}

function buildHandRoundedPath(
	x: number,
	y: number,
	w: number,
	h: number,
	r: number,
	wobble: number,
	rng: () => number,
	straight: boolean,
): string {
	const cr = Math.max(2, Math.min(r, w / 3, h / 3));
	if (straight || wobble <= 0) {
		return [
			`M ${r2(x + cr)} ${r2(y)}`,
			`L ${r2(x + w - cr)} ${r2(y)}`,
			`Q ${r2(x + w)} ${r2(y)} ${r2(x + w)} ${r2(y + cr)}`,
			`L ${r2(x + w)} ${r2(y + h - cr)}`,
			`Q ${r2(x + w)} ${r2(y + h)} ${r2(x + w - cr)} ${r2(y + h)}`,
			`L ${r2(x + cr)} ${r2(y + h)}`,
			`Q ${r2(x)} ${r2(y + h)} ${r2(x)} ${r2(y + h - cr)}`,
			`L ${r2(x)} ${r2(y + cr)}`,
			`Q ${r2(x)} ${r2(y)} ${r2(x + cr)} ${r2(y)} Z`,
		].join(" ");
	}
	const j = (scale = 1) => (rng() - 0.5) * 2 * wobble * scale;
	const tl = { x: x + cr + j(0.45), y: y + j(0.45) };
	const trStart = { x: x + w - cr + j(0.45), y: y + j(0.45) };
	const trEnd = { x: x + w + j(0.45), y: y + cr + j(0.45) };
	const brStart = { x: x + w + j(0.45), y: y + h - cr + j(0.45) };
	const brEnd = { x: x + w - cr + j(0.45), y: y + h + j(0.45) };
	const blStart = { x: x + cr + j(0.45), y: y + h + j(0.45) };
	const blEnd = { x: x + j(0.45), y: y + h - cr + j(0.45) };
	const tlEnd = { x: x + j(0.45), y: y + cr + j(0.45) };

	const topMid = { x: x + w * 0.5 + j(0.5), y: y + j(1.1) };
	const rightMid = { x: x + w + j(1.1), y: y + h * 0.5 + j(0.5) };
	const bottomMid = { x: x + w * 0.5 + j(0.5), y: y + h + j(1.1) };
	const leftMid = { x: x + j(1.1), y: y + h * 0.5 + j(0.5) };

	return [
		`M ${r2(tl.x)} ${r2(tl.y)}`,
		`Q ${r2(topMid.x)} ${r2(topMid.y)} ${r2(trStart.x)} ${r2(trStart.y)}`,
		`Q ${r2(x + w + j(0.3))} ${r2(y + j(0.3))} ${r2(trEnd.x)} ${r2(trEnd.y)}`,
		`Q ${r2(rightMid.x)} ${r2(rightMid.y)} ${r2(brStart.x)} ${r2(brStart.y)}`,
		`Q ${r2(x + w + j(0.3))} ${r2(y + h + j(0.3))} ${r2(brEnd.x)} ${r2(brEnd.y)}`,
		`Q ${r2(bottomMid.x)} ${r2(bottomMid.y)} ${r2(blStart.x)} ${r2(blStart.y)}`,
		`Q ${r2(x + j(0.3))} ${r2(y + h + j(0.3))} ${r2(blEnd.x)} ${r2(blEnd.y)}`,
		`Q ${r2(leftMid.x)} ${r2(leftMid.y)} ${r2(tlEnd.x)} ${r2(tlEnd.y)}`,
		`Q ${r2(x + j(0.3))} ${r2(y + j(0.3))} ${r2(tl.x + j(0.3))} ${r2(tl.y + j(0.3))}`,
	].join(" ");
}

/**
 * Deterministic wobbly hand-inked rounded frame (`primary`) plus a subtle
 * offset echo pass (`echo`) for current/accented nodes.
 */
export function sketchRoundedFrame(
	x: number,
	y: number,
	w: number,
	h: number,
	seedKey: string,
	opts?: { radius?: number; wobble?: number; straight?: boolean },
): { primary: string; echo: string } {
	const radius = opts?.radius ?? 10;
	const wobble = opts?.wobble ?? 0.9;
	const straight = opts?.straight ?? false;
	const rng1 = createSeededRng(hashSeed(`frame:${seedKey}`));
	const rng2 = createSeededRng(hashSeed(`echo:${seedKey}`));
	const primary = buildHandRoundedPath(x, y, w, h, radius, wobble, rng1, straight);
	const echo = straight
		? primary
		: buildHandRoundedPath(x - 0.8, y + 0.7, w + 1.4, h - 0.3, radius + 0.8, wobble * 1.05, rng2, false);
	return { primary, echo };
}

/** Subtle hand-drawn underline used under box-free visited steps. */
export function sketchUnderline(
	x1: number,
	x2: number,
	y: number,
	seedKey: string,
	opts?: { straight?: boolean },
): string {
	if (opts?.straight) return `M ${r2(x1)} ${r2(y)} L ${r2(x2)} ${r2(y)}`;
	const rng = createSeededRng(hashSeed(`ul:${seedKey}`));
	const dy1 = (rng() - 0.5) * 1.1;
	const dy2 = (rng() - 0.5) * 1.1;
	const bow = (rng() - 0.5) * 2.4;
	const mx = (x1 + x2) * 0.5;
	return `M ${r2(x1)} ${r2(y + dy1)} Q ${r2(mx)} ${r2(y + bow)} ${r2(x2)} ${r2(y + dy2)}`;
}

/** Open-V hand-inked arrowhead pointing along `angleRad` with vertex at `tip`. */
export function sketchOpenArrowhead(
	tip: { x: number; y: number },
	angleRad: number,
	seedKey: string,
	opts?: { size?: number; straight?: boolean },
): string {
	const size = opts?.size ?? 9;
	const spread = (28 * Math.PI) / 180;
	const rng = createSeededRng(hashSeed(`head:${seedKey}`));
	const jitter = (n: number) => (opts?.straight ? 0 : (rng() - 0.5) * n);

	const a1 = angleRad + Math.PI - spread + jitter(0.08);
	const a2 = angleRad + Math.PI + spread + jitter(0.08);
	const b1 = { x: tip.x + Math.cos(a1) * size, y: tip.y + Math.sin(a1) * size };
	const b2 = { x: tip.x + Math.cos(a2) * size, y: tip.y + Math.sin(a2) * size };

	if (opts?.straight) {
		return `M ${r2(b1.x)} ${r2(b1.y)} L ${r2(tip.x)} ${r2(tip.y)} L ${r2(b2.x)} ${r2(b2.y)}`;
	}
	const c1 = {
		x: (b1.x + tip.x) * 0.5 + jitter(1.1),
		y: (b1.y + tip.y) * 0.5 + jitter(1.1),
	};
	const c2 = {
		x: (b2.x + tip.x) * 0.5 + jitter(1.1),
		y: (b2.y + tip.y) * 0.5 + jitter(1.1),
	};
	return `M ${r2(b1.x)} ${r2(b1.y)} Q ${r2(c1.x)} ${r2(c1.y)} ${r2(tip.x)} ${r2(tip.y)} Q ${r2(c2.x)} ${r2(c2.y)} ${r2(b2.x)} ${r2(b2.y)}`;
}

const ENTRY_CONE_RAD = (40 * Math.PI) / 180;

function targetFaceNormal(
	border: { x: number; y: number },
	box: { x: number; y: number; w: number; h: number },
): { x: number; y: number } {
	const d = {
		top: border.y - box.y,
		bottom: box.y + box.h - border.y,
		left: border.x - box.x,
		right: box.x + box.w - border.x,
	};
	const face = (Object.keys(d) as Array<keyof typeof d>).reduce((a, b) => (d[a] <= d[b] ? a : b));
	switch (face) {
		case "top":
			return { x: 0, y: -1 };
		case "bottom":
			return { x: 0, y: 1 };
		case "left":
			return { x: -1, y: 0 };
		default:
			return { x: 1, y: 0 };
	}
}

/**
 * Compute organic curve waypoints + docked open-V tip & entry angle.
 * Honors face-normal docking (`dockGap`) and clamps approach within ±40°
 * of the target face perpendicular so arrowheads always land cleanly.
 */
export function sketchEdgeGeometry(
	points: ReadonlyArray<{ x: number; y: number }>,
	target: { x: number; y: number; w: number; h: number } | undefined,
	seedKey: string,
	opts?: { dockGap?: number; straight?: boolean },
): { curvePoints: Array<{ x: number; y: number }>; tip: { x: number; y: number }; angle: number } {
	const pts = points.map((p) => ({ x: p.x, y: p.y }));
	if (pts.length < 2) {
		const fallback = pts[0] ?? { x: 0, y: 0 };
		return { curvePoints: pts, tip: fallback, angle: Math.PI / 2 };
	}

	const dockGap = opts?.dockGap ?? 6;
	const straight = opts?.straight ?? false;
	const last = pts[pts.length - 1]!;
	const prev = pts[pts.length - 2]!;
	const dx = last.x - prev.x;
	const dy = last.y - prev.y;
	const len = Math.hypot(dx, dy) || 1;
	let ux = dx / len;
	let uy = dy / len;

	let tipX: number;
	let tipY: number;
	if (target) {
		const n = targetFaceNormal(last, target);
		tipX = last.x + n.x * dockGap;
		tipY = last.y + n.y * dockGap;
		const v = { x: -ux, y: -uy };
		const vn = v.x * n.x + v.y * n.y;
		if (vn < Math.cos(ENTRY_CONE_RAD)) {
			const t = { x: v.x - vn * n.x, y: v.y - vn * n.y };
			const tl = Math.hypot(t.x, t.y);
			const tHat = tl > 0 ? { x: t.x / tl, y: t.y / tl } : { x: -n.y, y: n.x };
			const c = Math.cos(ENTRY_CONE_RAD);
			const s = Math.sin(ENTRY_CONE_RAD);
			ux = -(c * n.x + s * tHat.x);
			uy = -(c * n.y + s * tHat.y);
		}
	} else {
		tipX = last.x - ux * dockGap;
		tipY = last.y - uy * dockGap;
	}

	const rng = createSeededRng(hashSeed(`edge:${seedKey}`));
	// Gentle interior organic bow when straight is false; keep endpoints smooth.
	const interior: Array<{ x: number; y: number }> = [pts[0]!];
	for (let i = 1; i < pts.length - 1; i++) {
		const pt = pts[i]!;
		if (straight) {
			interior.push({ ...pt });
		} else {
			const a = pts[i - 1]!;
			const b = pts[i + 1]!;
			const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
			const nx = -(b.y - a.y) / segLen;
			const ny = (b.x - a.x) / segLen;
			const offset = (rng() - 0.5) * 2.2;
			interior.push({ x: pt.x + nx * offset, y: pt.y + ny * offset });
		}
	}

	const shaftEnd = { x: tipX - ux * 1, y: tipY - uy * 1 };
	// Ease the last interior waypoint smoothly toward the clamped entry vector
	// so long cross-column edges curve cleanly without a hard elbow kink.
	if (interior.length >= 2) {
		const prevInterior = interior[interior.length - 1]!;
		const dist = Math.max(8, Math.hypot(shaftEnd.x - prevInterior.x, shaftEnd.y - prevInterior.y));
		const idealX = shaftEnd.x - ux * dist;
		const idealY = shaftEnd.y - uy * dist;
		prevInterior.x = prevInterior.x * 0.65 + idealX * 0.35;
		prevInterior.y = prevInterior.y * 0.65 + idealY * 0.35;
	}

	const leadDist = Math.min(5, len * 0.2);
	const stub = { x: shaftEnd.x - ux * leadDist, y: shaftEnd.y - uy * leadDist };
	const curvePoints = [...interior, stub, shaftEnd];

	return {
		curvePoints,
		tip: { x: tipX, y: tipY },
		angle: Math.atan2(uy, ux),
	};
}
