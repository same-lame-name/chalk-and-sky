"use client";

/**
 * Compatibility barrel for the hand-rolled single-canvas graph renderer.
 * Implementation modules live under `components/sky/`.
 */

export {
	CLUSTER_LIGHTNESS,
	isImpNodeId,
	type CanvasCluster,
	type CanvasColors,
	type CanvasData,
	type CanvasEdge,
	type CanvasNode,
	type ClusterLightness,
	type GraphRenderSettings,
	type RendererCallbacks,
} from "./sky/canvas-types.ts";

export {
	LABELS_FADE_RATIO,
	applyClusterLabels,
	labelAlpha,
	placeNonOverlappingLabels,
	wrapRegionLabel,
	zoomRatioOf,
	type ScreenLabelCandidate,
} from "./sky/canvas-labels.ts";

export {
	ambientFrameTransform,
	arrowGeometry,
	boxBlurRound,
	fitTransform,
	pickNearest,
	type ArrowGeom,
} from "./sky/canvas-layout.ts";

export { GraphCanvasRenderer } from "./sky/graph-canvas-renderer.ts";
