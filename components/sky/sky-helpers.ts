import { planCostLabel } from "@/components/usage-format";
import type { GraphCostSummary, GraphNode, GraphSnapshot } from "@/src/core";

/** Uniform node color token (resolved to hex for Canvas 2D). */
export const NODE_COLOR_TOKEN = "--primary";

/** Per-device graph camera persistence key (`{ k, x, y }`). */
export const CAMERA_STORAGE_KEY = "lh.graph.camera.v1";

export interface SkySelection {
	node: GraphNode;
	/** Chat IDs and imported notes-source IDs ("src_...") that touched this star. */
	sourceIds: string[];
	/** Node position in container pixels at click time. */
	anchor: { x: number; y: number };
}

/**
 * Pure filter predicate for the search panel: a node is visible when the
 * query is empty or matches its name, aliases, or statement (case-insensitive).
 */
export function isNodeVisible(
	node: Pick<GraphNode, "name" | "statement"> & { aliases?: readonly string[] },
	query: string,
): boolean {
	const q = query.trim().toLowerCase();
	if (!q) return true;
	return (
		node.name.toLowerCase().includes(q) ||
		node.statement.toLowerCase().includes(q) ||
		Boolean(node.aliases?.some((alias) => alias.toLowerCase().includes(q)))
	);
}

/**
 * In-place sessions patch for a live rename — preserves snapshot identity so
 * the [snapshot]-keyed setData effect does not rebuild geometry or cancel pending drags.
 */
export function renameSessionsPatch(snapshot: Pick<GraphSnapshot, "sessions">, id: string, title: string): void {
	snapshot.sessions[id] = title;
}

/**
 * Seed positions for nodes not yet in the positions ledger on a deterministic
 * ring around the known positions' centroid (FNV-1a hash + golden-angle spiral).
 */
export function seedMissingNodePositions(
	nodes: readonly { id: string }[],
	positions: Map<string, { x: number; y: number }>,
): Map<string, { x: number; y: number }> {
	if (positions.size === 0 || nodes.every((n) => positions.has(n.id))) return positions;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of positions.values()) {
		if (p.x < minX) minX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.x > maxX) maxX = p.x;
		if (p.y > maxY) maxY = p.y;
	}
	const cx = (minX + maxX) / 2;
	const cy = (minY + maxY) / 2;
	const radius = Math.max(maxX - minX, maxY - minY, 40) * 0.7 + 20;
	const missing = nodes.filter((n) => !positions.has(n.id));
	missing.forEach((n, i) => {
		let h = 0x811c9dc5;
		for (let c = 0; c < n.id.length; c++) {
			h ^= n.id.charCodeAt(c);
			h = (h * 0x01000193) >>> 0;
		}
		const angle = ((h / 0xffffffff) * 2 * Math.PI + i * 2.39996323) % (2 * Math.PI);
		positions.set(n.id, {
			x: cx + Math.cos(angle) * radius,
			y: cy + Math.sin(angle) * radius,
		});
	});
	return positions;
}

/** Resolve a CSS color (including oklch) to #rrggbb via a 1×1 canvas. */
export function cssColorToHex(css: string): string {
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d");
	if (!ctx) return "#888888";
	ctx.fillStyle = css;
	ctx.fillRect(0, 0, 1, 1);
	const { data } = ctx.getImageData(0, 0, 1, 1);
	return `#${[data[0]!, data[1]!, data[2]!]
		.map((v) => v.toString(16).padStart(2, "0"))
		.join("")}`;
}

export function tokenHex(cssVar: string): string {
	const value = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
	return value ? cssColorToHex(value) : "#888888";
}

/** Keep card placement aligned as static Markdown, diagrams, or fonts reflow. */
export function observeNodeCardPosition(
	card: HTMLDivElement,
	container: HTMLDivElement,
	anchor: { x: number; y: number },
): () => void {
	const place = () => {
		const width = card.offsetWidth;
		const height = card.offsetHeight;
		const margin = 8;
		const gap = 12;
		const left = Math.min(
			Math.max(anchor.x - width / 2, margin),
			Math.max(container.clientWidth - width - margin, margin),
		);
		let top = anchor.y + gap;
		if (top + height > container.clientHeight - margin) {
			top = Math.max(anchor.y - gap - height, margin);
		}
		card.style.left = `${left}px`;
		card.style.top = `${top}px`;
		card.style.visibility = "visible";
	};
	place();
	const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
	observer?.observe(card);
	observer?.observe(container);
	return () => observer?.disconnect();
}

/** Compact token display: 45231 -> "45.2k"; absent -> "—". */
export function fmtTokens(n: number | undefined): string {
	if (n === undefined) return "—";
	if (n < 1000) return String(Math.round(n));
	if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
	return `${(n / 1_000_000).toFixed(2)}M`;
}

/** Relative time for run rows: "now", "12m", "3h", "2d". */
export function runTimeAgo(startedAt: number): string {
	const mins = Math.round((Date.now() - startedAt) / 60_000);
	if (mins < 1) return "now";
	if (mins < 60) return `${mins}m`;
	const hours = Math.round(mins / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.round(hours / 24)}d`;
}

export function fmtRunCost(dollars: number | null, providers: readonly string[] = []): string {
	return planCostLabel(dollars, providers, (value) => `$${value.toFixed(3)}`);
}

export function graphProviders(value: { subscriptionRuns?: number; subscriptionProviders?: string[] }): string[] {
	return value.subscriptionProviders ?? ((value.subscriptionRuns ?? 0) > 0 ? ["ChatGPT"] : []);
}

/** Displayed graph pipeline cost totals: extraction + audit only. */
export function displayCostTotals(costs: Pick<GraphCostSummary, "stages">): {
	totalDollars: number;
	unpricedRuns: number;
} {
	return {
		totalDollars: costs.stages.extraction.dollars + costs.stages.audit.dollars,
		unpricedRuns: costs.stages.extraction.unpricedRuns + costs.stages.audit.unpricedRuns,
	};
}

export function graphUsageLabel(costs: Pick<GraphCostSummary, "stages">): string {
	const stages = [costs.stages.extraction, costs.stages.audit];
	const providers = [...new Set(stages.flatMap(graphProviders))];
	const priced = stages.some((stage) => stage.runs - stage.unpricedRuns - (stage.subscriptionRuns ?? 0) > 0);
	const dollars = displayCostTotals(costs).totalDollars;
	return planCostLabel(priced ? dollars : null, providers, (value) => `$${value.toFixed(2)}`);
}

const SIMILARITY_STOP_WORDS = new Set([
	"the", "and", "for", "with", "that", "this", "from", "into", "over", "under",
	"when", "where", "which", "about", "what", "how", "why", "its", "are", "was",
	"were", "been", "being", "have", "has", "had", "does", "did", "can", "could",
	"will", "would", "should", "may", "might", "not", "only", "also", "more", "most",
	"one", "two", "all", "any", "each", "every", "other", "than", "then", "them",
]);

function meaningfulTokens(text: string): Set<string> {
	const tokens = new Set<string>();
	for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
		if (raw.length >= 3 && !SIMILARITY_STOP_WORDS.has(raw)) {
			tokens.add(raw);
		}
	}
	return tokens;
}

function normalizeTitle(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export interface StarSimilarityOverlap {
	readonly sharedTitleTokens: number;
	readonly sharedTotalTokens: number;
	readonly looksLikeDuplicate: boolean;
	readonly looksUnrelated: boolean;
}

/**
 * Deterministic lexical similarity check between two Sky stars:
 *  - `looksLikeDuplicate`: high-confidence near-duplicate title/alias match
 *    (used for the quiet inline suggestion in `SkyIdeaPanel`).
 *  - `looksUnrelated`: zero meaningful lexical/alias overlap
 *    (used to warn before permanently merging two distinct ideas).
 */
export function starSimilarityOverlap(
	a: Pick<GraphNode, "name" | "statement"> & { aliases?: readonly string[] },
	b: Pick<GraphNode, "name" | "statement"> & { aliases?: readonly string[] },
): StarSimilarityOverlap {
	const normA = normalizeTitle(a.name);
	const normB = normalizeTitle(b.name);
	const aliasesA = (a.aliases ?? []).map(normalizeTitle).filter(Boolean);
	const aliasesB = (b.aliases ?? []).map(normalizeTitle).filter(Boolean);

	const aliasMatch =
		(normA.length >= 3 && aliasesB.includes(normA)) ||
		(normB.length >= 3 && aliasesA.includes(normB));

	const titleTokensA = meaningfulTokens(a.name);
	const titleTokensB = meaningfulTokens(b.name);
	let sharedTitleTokens = 0;
	for (const tok of titleTokensA) {
		if (titleTokensB.has(tok)) sharedTitleTokens++;
	}
	const titleUnion = new Set([...titleTokensA, ...titleTokensB]).size;
	const titleJaccard = titleUnion > 0 ? sharedTitleTokens / titleUnion : 0;

	const titleContainment =
		normA.length >= 6 &&
		normB.length >= 6 &&
		(normA.includes(normB) || normB.includes(normA));

	const allTokensA = meaningfulTokens(`${a.name} ${(a.aliases ?? []).join(" ")} ${a.statement}`);
	const allTokensB = meaningfulTokens(`${b.name} ${(b.aliases ?? []).join(" ")} ${b.statement}`);
	let sharedTotalTokens = 0;
	for (const tok of allTokensA) {
		if (allTokensB.has(tok)) sharedTotalTokens++;
	}

	const looksLikeDuplicate =
		aliasMatch ||
		(normA.length >= 3 && normA === normB) ||
		titleContainment ||
		(sharedTitleTokens >= 2 && titleJaccard >= 0.6);

	const looksUnrelated = !aliasMatch && sharedTotalTokens === 0;

	return {
		sharedTitleTokens,
		sharedTotalTokens,
		looksLikeDuplicate,
		looksUnrelated,
	};
}

/** Return the single strongest near-duplicate Sky star for `node`, or `null` when unique. */
export function findLikelyDuplicateStar(
	node: Pick<GraphNode, "id" | "name" | "statement"> & { aliases?: readonly string[] },
	candidates: readonly GraphNode[],
): Pick<GraphNode, "id" | "name"> | null {
	let best: { candidate: GraphNode; score: number } | null = null;
	for (const cand of candidates) {
		if (cand.id === node.id || cand.id.startsWith("arg_")) continue;
		const overlap = starSimilarityOverlap(node, cand);
		if (!overlap.looksLikeDuplicate) continue;
		const score = overlap.sharedTitleTokens * 3 + overlap.sharedTotalTokens;
		if (!best || score > best.score) {
			best = { candidate: cand, score };
		}
	}
	return best ? { id: best.candidate.id, name: best.candidate.name } : null;
}
