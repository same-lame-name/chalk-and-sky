import type { Pt } from "./cluster-geometry";
import type { MathLabelLine } from "./canvas-math-label";
import type { GraphRenderSettings, Position, RenderedMode } from "@/src/core";

export type { GraphRenderSettings };

/** One node to draw: world-space position + the short glanceable label. */
export interface CanvasNode {
	id: string;
	x: number;
	y: number;
	label: string;
}

/** One directed edge of the derived view: premise -> implication node -> conclusion. */
export interface CanvasEdge {
	from: string;
	to: string;
}

/** Implication-node ids (minted via newGraphChainId): invisible pure geometry, never picked. */
export const isImpNodeId = (id: string): boolean => id.startsWith("arg_");

/** One cluster region: member node ids + the coined label (or null). */
export interface CanvasCluster {
	id: string;
	label: string | null;
	members: string[];
}

/** Cluster region + label lightness (HSL %), per rendered mode. */
export interface ClusterLightness {
	ring: number;
	label: number;
}

/** Dark keeps luminous regions/labels; light darkens both so they read on paper. */
export const CLUSTER_LIGHTNESS: Record<RenderedMode, ClusterLightness> = {
	dark: { ring: 62, label: 84 },
	light: { ring: 42, label: 26 },
};

/** Theme colors, resolved to #rrggbb by the caller (canvas wants hex, not oklch). */
export interface CanvasColors {
	node: string;
	edge: string;
	label: string;
	hoverText: string;
	clusterLightness: ClusterLightness;
	/** Board background hex used to keep hollow imported-note rings clean over edges/regions. */
	board?: string;
	/** Optional student ink hex for highlighting recent lesson stars. */
	ink?: string;
	/** Active visual surface mode (`light` = Paper, `dark` = Chalk) for calibrated halo & edge alpha. */
	resolvedMode?: "light" | "dark";
}

export interface CanvasData {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
	logicalEdges?: CanvasEdge[];
	impLinks?: ReadonlyArray<{ id: string; premises: ReadonlyArray<string>; conclusion: string }>;
	clusters: CanvasCluster[];
	colors: CanvasColors;
	/** Body font family (labels must match the app typography). */
	fontFamily: string;
	/** Most recently learned lesson stars, highlighted softly in student ink. */
	recentIds?: ReadonlySet<string>;
	/** Stars whose provenance comes strictly from imported notes (drawn hollow). */
	notesOnlyIds?: ReadonlySet<string>;
}

export interface RendererCallbacks {
	/** A node was clicked (screen position included for card anchoring). */
	onSelect: (nodeId: string, screenPos: Pt) => void;
	/** Right-click: picked node (canvas-relative screen position) or null for empty stage. */
	onContext: (nodeId: string | null, screenPos: Pt) => void;
	/** The empty stage was clicked. */
	onStageClick: () => void;
	/** Any camera move (pan/zoom) — caller dismisses anchored UI and persists camera. */
	onCameraMove: (transform: { k: number; x: number; y: number; kFit?: number }) => void;
	/** Live sim settled after a drag: commit the new rest state to the positions ledger. */
	onCommit: (positions: Record<string, Position>) => void;
}

/** World-unit sizes for the label pass, derived once per geometry build. */
export interface WorldSizes {
	nodeR: number;
	glowOuter: number;
	labelSize: number;
	labelGap: number;
}

export interface RegionMeta {
	id: string;
	label: string | null;
	lines: string[] | null;
	/** Pre-parsed math runs for cluster labels (R6 — O(1) per 60fps redraw). */
	mathLines?: MathLabelLine[] | null;
	cx: number;
	cy: number;
	hue: number;
	memberCount: number;
}

export interface RegionRect {
	minX: number;
	minY: number;
	w: number;
	h: number;
}

export interface BuiltGeometry {
	nodesPath: Path2D;
	notesNodesPath: Path2D | null;
	shaftsPath: Path2D;
	headsPath: Path2D;
	nodeDegree: Map<string, number>;
	labelLines: Map<string, MathLabelLine[]>;
	worldLabelFont: string;
	world: WorldSizes;
}

// ─── Shared rendering constants ────────────────────────────────────────────

export const LABEL_SIZE = 12;
export const LABEL_WEIGHT = "500";
export const REGION_LABEL_MAX_WIDTH = 180; // screen px
export const REGION_LABEL_MAX_LINES = 2;
export const REGION_LABEL_LINE_HEIGHT = 1.28;
export const LABEL_MAX_WIDTH = 170; // world units at reference label size
export const LABEL_GAP = 2.9; // world units between node edge and first label line
export const LABEL_LINE_HEIGHT = 1.3;
export const LABELS_FADE_RATIO = 0.5;
export const GLOW_SCALE = 1.7;
export const GLOW_ALPHA = 0.3;
export const HOVER_FADE_MS = 180;
export const ZOOM_EASE_MS = 45;
export const PICKING_PAD = 10;
export const CLICK_SLOP = 4;
export const LIVE_ALPHA_DECAY = 0.05;
export const DRAG_ALPHA_TARGET = 0.3;
export const SIM_SETTLE_ALPHA = 0.005;
export const COMMIT_DEBOUNCE_MS = 250;
export const REGION_EVERY = 3;
export const ARRIVAL_DURATION_MS = 1800;

/** "#rrggbb" (or "#rgb") + alpha -> "rgba(...)". */
export function rgbaFromHex(hex: string, alpha: number): string {
	const clean = hex.trim();
	if (clean.length === 4 && clean.startsWith("#")) {
		const r = Number.parseInt(clean[1]! + clean[1]!, 16);
		const g = Number.parseInt(clean[2]! + clean[2]!, 16);
		const b = Number.parseInt(clean[3]! + clean[3]!, 16);
		return `rgba(${r}, ${g}, ${b}, ${alpha})`;
	}
	const r = Number.parseInt(clean.slice(1, 3), 16) || 128;
	const g = Number.parseInt(clean.slice(3, 5), 16) || 128;
	const b = Number.parseInt(clean.slice(5, 7), 16) || 128;
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
