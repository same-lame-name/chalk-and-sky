import { LABELS_FADE_RATIO } from "./canvas-types.ts";
import { wrapMathClusterLines, type MathLabelLine, type MathTextRun } from "./canvas-math-label.ts";

export { LABELS_FADE_RATIO };

export interface ScreenLabelCandidate<T> {
	item: T;
	priority: number;
	cx: number;
	cy: number;
	width: number;
	height: number;
}

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);

/**
 * Sigma-compatible "camera ratio": 1 at fit zoom, SMALLER when zoomed in
 * (`ratio = kFit / k`). Persisted `labelZoom` is denominated in these units.
 */
export function zoomRatioOf(kFit: number, k: number): number {
	return kFit / k;
}

/**
 * Node-label opacity at a given camera ratio: 1 at/below `labelZoom`, fading to 0
 * across `labelZoom * LABELS_FADE_RATIO`. Cluster labels use `1 - this` over the same span.
 */
export function labelAlpha(
	ratio: number,
	labelZoom: number,
	span = labelZoom * LABELS_FADE_RATIO,
): number {
	return clamp01(1 - (ratio - labelZoom) / span);
}

/**
 * Greedily keep higher-priority screen labels that do not overlap any already-placed
 * padded box, preventing clustered region or node names from crashing into each other.
 */
export function placeNonOverlappingLabels<T>(
	candidates: readonly ScreenLabelCandidate<T>[],
	pad = 14,
): ScreenLabelCandidate<T>[] {
	const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
	const placed: Array<{ candidate: ScreenLabelCandidate<T>; l: number; r: number; t: number; b: number }> = [];
	for (const candidate of sorted) {
		const halfW = candidate.width / 2 + pad;
		const halfH = candidate.height / 2 + pad;
		const l = candidate.cx - halfW;
		const r = candidate.cx + halfW;
		const t = candidate.cy - halfH;
		const b = candidate.cy + halfH;
		const collides = placed.some((p) => l < p.r && r > p.l && t < p.b && b > p.t);
		if (!collides) placed.push({ candidate, l, r, t, b });
	}
	return placed.map((entry) => entry.candidate);
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** User-perceived characters of `s` so emoji, flags, and accented letters stay whole. */
function graphemes(s: string): string[] {
	return Array.from(graphemeSegmenter.segment(s), (g) => g.segment);
}

/**
 * Wrap one region label: word-wise first (session names), then char-wise for
 * words alone wider than `maxWidth` (long file paths), capped at `maxLines`
 * with ellipsis on overflow. Pure — accepts `measure` from canvas or test double.
 */
export function wrapRegionLabel(
	text: string,
	maxWidth: number,
	maxLines: number,
	measure: (s: string) => number,
): string[] {
	if (maxLines < 1) return [text];
	if (measure(text) <= maxWidth) return [text];
	const lines: string[] = [];
	const pending: string[] = text.split(/\s+/).filter(Boolean);
	while (pending.length > 0 && lines.length < maxLines - 1) {
		let line = "";
		while (pending.length > 0) {
			let word = pending[0]!;
			const candidate = line ? `${line} ${word}` : word;
			if (measure(candidate) <= maxWidth) {
				line = candidate;
				pending.shift();
				continue;
			}
			if (!line) {
				const chars = graphemes(word);
				let chunk = "";
				let used = 0;
				while (used < chars.length && measure(chunk + chars[used]) <= maxWidth) chunk += chars[used++];
				word = chars.slice(used).join("");
				if (chunk) {
					lines.push(chunk);
					pending[0] = word;
				} else {
					lines.push(word);
					pending.shift();
				}
				line = "";
			}
			break;
		}
		if (line) lines.push(line);
		if (!line && lines.length > 0 && pending.length > 0) continue;
		if (!line && lines.length === 0) break;
	}
	const rest = pending.join(" ");
	if (!rest) return lines;
	if (measure(rest) <= maxWidth) {
		lines.push(rest);
		return lines;
	}
	const tail = graphemes(rest);
	while (tail.length > 1 && measure(`${tail.join("")}…`) > maxWidth) tail.pop();
	lines.push(`${tail.join("")}…`);
	return lines;
}

/**
 * Label-only cluster patch: applies live label updates to the data-side cluster
 * records and built region meta without touching positions or geometry.
 * Clusters whose current label is null stay silent (gone records).
 */
export function applyClusterLabels(
	clusters: { id: string; label: string | null }[],
	regionMeta: { id: string; label: string | null; lines: string[] | null; mathLines?: MathLabelLine[] | null }[],
	labels: ReadonlyMap<string, string | null>,
	maxWidth: number,
	maxLines: number,
	measure: (s: string) => number,
	measureRun?: (run: MathTextRun) => number,
): boolean {
	let changed = false;
	for (const cluster of clusters) {
		if (!labels.has(cluster.id)) continue;
		if (cluster.label == null) continue;
		const label = labels.get(cluster.id) ?? null;
		if (label === cluster.label) continue;
		cluster.label = label;
		changed = true;
	}
	if (!changed) return false;
	const runMeasure = measureRun ?? ((run: MathTextRun) => measure(run.text));
	for (const rm of regionMeta) {
		if (!labels.has(rm.id)) continue;
		if (rm.label == null) continue;
		const label = labels.get(rm.id) ?? null;
		rm.label = label;
		rm.lines = label
			? wrapRegionLabel(label, maxWidth, maxLines, measure)
			: null;
		rm.mathLines = label
			? wrapMathClusterLines(label, maxWidth, maxLines, runMeasure)
			: null;
	}
	return true;
}
