"use client";

import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { Simulation, SimulationLinkDatum } from "d3-force";
import { prefersReducedMotion, subscribeReducedMotion } from "@/components/motion";
import type { Pt } from "./cluster-geometry";
import { canvasFontForRun, type MathLabelLine, type MathTextRun } from "./canvas-math-label";
import {
	DEFAULT_PHYSICS_TUNING,
	DEFAULT_REGION_TUNING,
	sanitizePhysicsTuning,
	sanitizeRegionTuning,
	type GraphRenderSettings,
	type LayoutNode,
	type PhysicsTuning,
	type Position,
	type RegionTuning,
} from "@/src/core";
import { applyClusterLabels } from "./canvas-labels.ts";
import {
	ambientFrameTransform,
	buildCanvasGeometry,
	buildRegionBitmap,
	fitTransform,
	pickNearest,
} from "./canvas-layout.ts";
import { drawGraphFrame } from "./canvas-draw.ts";
import {
	buildGraphForceSim,
	collectFocusNeighbors,
	computeCoreFitBox,
	computeFitNodesTransform,
	computeFocusNodeTransform,
	computeWorldBBox,
	isBBoxInViewport,
	physicsTuningChanged,
	stepZoomTransform,
	SPOTLIGHT_VIEWPORT_PADDING,
	type ViewportPadding,
	type WorldBBox,
} from "./canvas-camera.ts";
import {
	ARRIVAL_DURATION_MS,
	CLICK_SLOP,
	COMMIT_DEBOUNCE_MS,
	DRAG_ALPHA_TARGET,
	HOVER_FADE_MS,
	LABEL_WEIGHT,
	PICKING_PAD,
	REGION_EVERY,
	REGION_LABEL_MAX_LINES,
	REGION_LABEL_MAX_WIDTH,
	SIM_SETTLE_ALPHA,
	isImpNodeId,
	type CanvasData,
	type CanvasNode,
	type RegionMeta,
	type RegionRect,
	type RendererCallbacks,
	type WorldSizes,
} from "./canvas-types.ts";

/**
 * Single-canvas graph renderer: owns camera (d3-zoom), pointer/wheel/drag input,
 * live d3-force relaxation, and the dirty-flagged requestAnimationFrame loop.
 * Delegates camera math, geometry builds, region splatting, and drawing to pure helpers.
 */
export class GraphCanvasRenderer {
	private canvas: HTMLCanvasElement;
	private ctx: CanvasRenderingContext2D;
	private callbacks: RendererCallbacks;
	private zoomBehavior: ZoomBehavior<HTMLCanvasElement, unknown>;
	private transform: ZoomTransform = zoomIdentity;
	private hasFit = false;
	private viewW = 0;
	private viewH = 0;
	private kFit = 1;
	private worldBBox: WorldBBox | null = null;

	private data: CanvasData | null = null;
	private nodeById = new Map<string, CanvasNode>();
	private settings: GraphRenderSettings | null = null;
	private visible: ReadonlySet<string> | null = null;
	private showLinks = true;

	private sim: Simulation<LayoutNode, SimulationLinkDatum<LayoutNode>> | null = null;
	private simById = new Map<string, LayoutNode>();
	private simActive = false;
	private dragId: string | null = null;
	private dragOrigin: Pt | null = null;
	private simMoved = false;
	private commitTimer: ReturnType<typeof setTimeout> | null = null;

	private frameId: number | null = null;
	private dirty = true;
	private inTick = false;

	private hoverId: string | null = null;
	private hoverNode: CanvasNode | null = null;
	private hoverFade = 0;
	private hoverFrom = 0;
	private hoverTarget = 0;
	private hoverStart = 0;
	private zoomTarget: { k: number; x: number; y: number } | null = null;
	private fitAnimTarget: { x: number; y: number; k: number } | null = null;
	private lastTickAt = 0;
	private animating = false;
	private ambientDrift = false;
	private ambientInteracting = false;
	private driftReducedMotion = false;
	private driftPhase = 0;
	private driftEase = 1;
	private driftResumeAt = 0;
	private hasAmbientFramed = false;
	private ambientCoreSpan: { w: number; h: number } | null = null;
	private checkedInitialVisibility = false;
	private focusedNodeId: string | null = null;
	private focusNeighbors = new Set<string>();
	private spotlightIds: ReadonlySet<string> | null = null;
	private pendingInitialSpotlight = false;
	private arrivalIds: ReadonlySet<string> | null = null;
	private arrivalStart = 0;
	private arrivalReducedMotion = false;
	private unsubReducedMotion: (() => void) | null = null;

	private resizeObserver: ResizeObserver;
	private inResize = false;
	private resizeCommitTimer: ReturnType<typeof setTimeout> | null = null;
	private downPos: Pt | null = null;

	private geoVersion = 0;
	private builtVersion = -1;
	private nodesPath: Path2D | null = null;
	private notesNodesPath: Path2D | null = null;
	private shaftsPath: Path2D = new Path2D();
	private headsPath: Path2D = new Path2D();
	private regionCanvas: HTMLCanvasElement | null = null;
	private regionRect: RegionRect | null = null;
	private regionMeta: RegionMeta[] = [];
	private regionTuning: RegionTuning = DEFAULT_REGION_TUNING;
	private physicsTuning: PhysicsTuning = DEFAULT_PHYSICS_TUNING;
	private simCenter: Pt = { x: 0, y: 0 };
	private regionBuiltVersion = -1;
	private frameCount = 0;
	private labelLines = new Map<string, MathLabelLine[]>();
	private nodeDegree = new Map<string, number>();
	private worldLabelFont = "";
	private world: WorldSizes = { nodeR: 0, glowOuter: 0, labelSize: 0, labelGap: 0 };

	constructor(
		canvas: HTMLCanvasElement,
		callbacks: RendererCallbacks,
		initialCamera?: { k: number; x: number; y: number } | null,
	) {
		this.canvas = canvas;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("2d context unavailable");
		this.ctx = ctx;
		this.callbacks = callbacks;

		this.zoomBehavior = zoom<HTMLCanvasElement, unknown>()
			.scaleExtent([0.02, 40])
			.filter((event: Event) => !("button" in event) || !(event as MouseEvent).button)
			.on("start", (event) => {
				if (this.ambientDrift && event.sourceEvent) {
					this.ambientInteracting = true;
					this.driftEase = 0;
					this.zoomTarget = null;
				}
			})
			.on("zoom", ({ transform }) => {
				this.transform = transform;
				if (!this.inResize) {
					this.markDirty();
					if (!this.ambientDrift) {
						this.callbacks.onCameraMove({
							k: transform.k,
							x: transform.x,
							y: transform.y,
							kFit: this.kFit,
						});
					}
				}
			})
			.on("end", (event) => {
				if (this.ambientDrift && event.sourceEvent) {
					this.ambientInteracting = false;
					this.driftResumeAt = performance.now() + 450;
					this.markDirty();
				}
			});
		select(canvas).call(this.zoomBehavior).on("dblclick.zoom", null).on("wheel.zoom", null);

		canvas.addEventListener("wheel", this.onWheel, { passive: false });
		canvas.addEventListener("pointermove", this.onPointerMove);
		canvas.addEventListener("pointerdown", this.onPointerDown);
		canvas.addEventListener("pointerup", this.onPointerUp);
		canvas.addEventListener("pointercancel", this.onPointerCancel);
		canvas.addEventListener("lostpointercapture", this.onPointerCancel);
		canvas.addEventListener("pointerleave", this.onPointerLeave);
		canvas.addEventListener("contextmenu", this.onContextMenu);
		window.addEventListener("blur", this.onPointerCancel);

		if (
			initialCamera &&
			typeof initialCamera.k === "number" && Number.isFinite(initialCamera.k) && initialCamera.k > 0 &&
			typeof initialCamera.x === "number" && Number.isFinite(initialCamera.x) &&
			typeof initialCamera.y === "number" && Number.isFinite(initialCamera.y)
		) {
			this.hasFit = true;
			select(canvas).call(
				this.zoomBehavior.transform,
				zoomIdentity.translate(initialCamera.x, initialCamera.y).scale(initialCamera.k),
			);
		}

		this.resizeObserver = new ResizeObserver(() => {
			const prevW = this.viewW;
			const prevH = this.viewH;
			const { x: tx, y: ty, k } = this.transform;
			const wx = (prevW / 2 - tx) / k;
			const wy = (prevH / 2 - ty) / k;
			this.syncSize();
			this.inResize = true;
			try {
				if (this.ambientDrift && !this.hasAmbientFramed) {
					this.frameAmbient();
				} else if (!this.hasFit || (!this.checkedInitialVisibility && this.viewW >= 10 && this.viewH >= 10 && !isBBoxInViewport(this.worldBBox, this.viewW, this.viewH, this.transform))) {
					if (this.viewW >= 10 && this.viewH >= 10) this.checkedInitialVisibility = true;
					this.fit();
				} else {
					if (this.viewW >= 10 && this.viewH >= 10) this.checkedInitialVisibility = true;
					this.refreshFitZoom();
					if (prevW > 0 && prevH > 0 && this.viewW > 0 && this.viewH > 0) {
						select(canvas).call(
							this.zoomBehavior.transform,
							zoomIdentity.translate(this.viewW / 2 - wx * k, this.viewH / 2 - wy * k).scale(k),
						);
					}
				}
			} finally {
				this.inResize = false;
			}
			// Draw once synchronously so resizing canvas never flashes blank;
			// debounce sessionStorage camera persistence past sidebar glides.
			this.draw();
			if (!this.ambientDrift) {
				if (this.resizeCommitTimer) clearTimeout(this.resizeCommitTimer);
				this.resizeCommitTimer = setTimeout(() => {
					this.resizeCommitTimer = null;
					this.callbacks.onCameraMove(this.transform);
				}, 260);
			}
		});
		this.resizeObserver.observe(canvas);
		this.syncSize();
		this.driftReducedMotion = prefersReducedMotion();
		this.arrivalReducedMotion = this.driftReducedMotion;
		this.unsubReducedMotion = subscribeReducedMotion((reduced) => {
			this.driftReducedMotion = reduced;
			this.arrivalReducedMotion = reduced;
			this.markDirty();
		});
	}

	setData(data: CanvasData): void {
		this.data = data;
		this.nodeById = new Map(data.nodes.map((n) => [n.id, n]));
		this.worldBBox = computeWorldBBox(data.nodes);
		const holdCameraForSpotlight =
			this.pendingInitialSpotlight || (this.spotlightIds !== null && this.spotlightIds.size > 0);
		if (this.ambientDrift && data.nodes.length > 0 && !this.hasAmbientFramed) this.frameAmbient();
		else if (
			!this.ambientDrift &&
			!holdCameraForSpotlight &&
			data.nodes.length > 0 &&
			(!this.hasFit || (!this.checkedInitialVisibility && !isBBoxInViewport(this.worldBBox, this.viewW, this.viewH, this.transform)))
		) {
			if (this.viewW >= 10 && this.viewH >= 10) this.checkedInitialVisibility = true;
			this.fit();
		} else this.refreshFitZoom();

		if (this.focusedNodeId) this.setFocusNode(this.focusedNodeId);
		if (this.commitTimer) {
			clearTimeout(this.commitTimer);
			this.commitTimer = null;
		}
		this.simActive = false;
		this.dragId = null;
		this.simMoved = false;
		this.simCenter = {
			x: (this.worldBBox.minX + this.worldBBox.maxX) / 2,
			y: (this.worldBBox.minY + this.worldBBox.maxY) / 2,
		};
		this.rebuildSim();
		this.geoVersion++;
		this.markDirty();
	}

	setSettings(settings: GraphRenderSettings): void {
		this.settings = settings;
		this.geoVersion++;
		this.markDirty();
	}

	setRegionTuning(input: Partial<RegionTuning>): void {
		this.regionTuning = sanitizeRegionTuning(input);
		this.regionBuiltVersion = -2;
		if (!this.regionTuning.enabled) {
			this.regionCanvas = null;
			this.regionRect = null;
		}
		this.markDirty();
	}

	setPhysicsTuning(input: Partial<PhysicsTuning>, opts?: { reheat?: boolean }): void {
		const next = sanitizePhysicsTuning(input);
		const changed = physicsTuningChanged(next, this.physicsTuning);
		this.physicsTuning = next;
		this.rebuildSim();
		if (this.sim && (opts?.reheat ?? true) && changed && !this.ambientDrift) {
			this.sim.alpha(1);
			this.simActive = true;
		}
		this.markDirty();
	}

	setClusterLabels(labels: ReadonlyMap<string, string | null>): void {
		const data = this.data;
		if (!data) return;
		const settings = this.settings;
		if (!settings) {
			applyClusterLabels(data.clusters, [], labels, REGION_LABEL_MAX_WIDTH, REGION_LABEL_MAX_LINES, () => 0);
			return;
		}
		const ctx = this.ctx;
		const prevFont = ctx.font;
		const screenPx = Math.max(11, Math.round(settings.clusterLabelSize * 0.88));
		ctx.font = `${LABEL_WEIGHT} ${screenPx}px ${data.fontFamily}`;
		const changed = applyClusterLabels(
			data.clusters,
			this.regionMeta,
			labels,
			REGION_LABEL_MAX_WIDTH,
			REGION_LABEL_MAX_LINES,
			(s) => {
				ctx.font = `${LABEL_WEIGHT} ${screenPx}px ${data.fontFamily}`;
				return ctx.measureText(s).width;
			},
			(run: MathTextRun) => {
				ctx.font = canvasFontForRun(run, LABEL_WEIGHT, screenPx, data.fontFamily);
				return ctx.measureText(run.text).width;
			},
		);
		ctx.font = prevFont;
		if (changed) this.markDirty();
	}

	setVisible(visible: ReadonlySet<string> | null): void {
		this.visible = visible;
		this.geoVersion++;
		this.markDirty();
	}

	setShowLinks(show: boolean): void {
		if (this.showLinks === show) return;
		this.showLinks = show;
		this.markDirty();
	}

	resetView(): void {
		this.zoomTarget = null;
		this.fit();
		this.markDirty();
	}

	/** Step zoom cleanly around the viewport center (honoring reducedMotion instant snap). */
	zoomBy(factor: number): void {
		if (!this.data || this.viewW < 10 || this.viewH < 10) return;
		const current = this.zoomTarget?.k ?? this.transform.k;
		const nextK = Math.min(Math.max(current * factor, 0.02), 40);
		const cx = this.viewW / 2;
		const cy = this.viewH / 2;
		if (this.driftReducedMotion) {
			const scale = nextK / this.transform.k;
			const nextX = cx - (cx - this.transform.x) * scale;
			const nextY = cy - (cy - this.transform.y) * scale;
			this.zoomTarget = null;
			select(this.canvas).call(
				this.zoomBehavior.transform,
				zoomIdentity.translate(nextX, nextY).scale(nextK),
			);
		} else {
			this.zoomTarget = { k: nextK, x: cx, y: cy };
			this.lastTickAt = performance.now();
		}
		this.markDirty();
	}

	/** Relative zoom ratio vs. fit view (`1.0` === 100% fit). */
	getZoomPercent(): number {
		if (!Number.isFinite(this.kFit) || this.kFit <= 0) return 100;
		return Math.max(5, Math.round((this.transform.k / this.kFit) * 100));
	}

	focusNode(nodeId: string): void {
		const n = this.nodeById.get(nodeId);
		if (!n) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		if (w < 10 || h < 10) return;
		this.zoomTarget = null;
		select(this.canvas).call(
			this.zoomBehavior.transform,
			computeFocusNodeTransform(n, w, h, this.transform.k, this.kFit),
		);
		this.markDirty();
	}

	fitNodes(nodeIds: ReadonlySet<string>, padding?: number | ViewportPadding): void {
		if (nodeIds.size === 0) return;
		const matched: CanvasNode[] = [];
		for (const id of nodeIds) {
			if (isImpNodeId(id)) continue;
			const n = this.nodeById.get(id);
			if (n) matched.push(n);
		}
		if (matched.length === 0) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		if (w < 10 || h < 10) return;
		this.zoomTarget = null;
		this.fitAnimTarget = null;
		this.hasFit = true;
		select(this.canvas).call(
			this.zoomBehavior.transform,
			computeFitNodesTransform(matched, w, h, this.kFit, padding),
		);
		this.markDirty();
	}

	setPendingInitialSpotlight(pending: boolean): void {
		this.pendingInitialSpotlight = pending;
	}

	setSpotlightNodes(nodeIds: ReadonlySet<string> | null): void {
		this.spotlightIds = nodeIds && nodeIds.size > 0 ? new Set(nodeIds) : null;
		this.markDirty();
	}

	reframeSpotlight(): void {
		if (!this.spotlightIds || this.spotlightIds.size === 0) return;
		this.fitNodes(this.spotlightIds, SPOTLIGHT_VIEWPORT_PADDING);
	}

	setArrivalNodes(nodeIds: ReadonlySet<string> | null, opts?: { reducedMotion?: boolean }): void {
		if (!nodeIds || nodeIds.size === 0) {
			this.arrivalIds = null;
			this.markDirty();
			return;
		}
		this.arrivalIds = new Set(nodeIds);
		this.arrivalStart = performance.now();
		this.arrivalReducedMotion = Boolean(opts?.reducedMotion) || prefersReducedMotion();
		if (!this.arrivalReducedMotion) this.animating = true;
		this.markDirty();
	}

	setFocusNode(nodeId: string | null): void {
		this.focusedNodeId = nodeId;
		this.focusNeighbors = nodeId && this.data ? collectFocusNeighbors(nodeId, this.data) : new Set();
		this.markDirty();
	}

	fit(): void {
		if (!this.data || this.data.nodes.length === 0 || !this.worldBBox) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		if (w < 10 || h < 10) return;
		const t = fitTransform(computeCoreFitBox(this.data.nodes, this.worldBBox), w, h, 56);
		this.kFit = t.k;
		const wasFit = this.hasFit;
		this.hasFit = true;
		this.zoomTarget = null;
		if (wasFit && !prefersReducedMotion()) {
			const moved =
				Math.abs(this.transform.k - t.k) / Math.max(t.k, 0.001) > 0.004 ||
				Math.hypot(this.transform.x - t.x, this.transform.y - t.y) > 1;
			if (moved) {
				this.fitAnimTarget = { x: t.x, y: t.y, k: t.k };
				this.lastTickAt = performance.now();
				this.markDirty();
				return;
			}
		}
		this.fitAnimTarget = null;
		select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(t.x, t.y).scale(t.k));
	}

	private refreshFitZoom(): void {
		if (!this.worldBBox) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		if (w >= 10 && h >= 10) this.kFit = fitTransform(this.worldBBox, w, h, 40).k;
	}

	private frameAmbient(): boolean {
		if (!this.worldBBox || !this.data) return false;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		if (w < 10 || h < 10) return false;
		const nonImpNodes = this.data.nodes.filter((n) => !isImpNodeId(n.id));
		const t = ambientFrameTransform(
			this.worldBBox,
			w,
			h,
			nonImpNodes,
			this.settings?.labelZoom ?? 0.5,
			this.data.recentIds,
		);
		this.kFit = t.kFit;
		this.ambientCoreSpan = { w: t.coreSpanW, h: t.coreSpanH };
		this.hasFit = true;
		this.hasAmbientFramed = true;
		select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(t.x, t.y).scale(t.k));
		return true;
	}

	setAmbientDrift(enabled: boolean): void {
		if (this.ambientDrift === enabled) return;
		this.ambientDrift = enabled;
		if (enabled) {
			this.driftReducedMotion = prefersReducedMotion();
			this.ambientInteracting = false;
			this.driftPhase = 0;
			this.driftEase = 1;
			this.driftResumeAt = 0;
			this.zoomTarget = null;
			this.dragId = null;
			this.dragOrigin = null;
			this.downPos = null;
			this.setHover(null);
			this.canvas.style.cursor = "";
			if (!this.hasAmbientFramed) this.frameAmbient();
		} else {
			this.ambientInteracting = false;
			this.hasAmbientFramed = false;
		}
		this.markDirty();
	}

	destroy(): void {
		this.ambientDrift = false;
		if (this.frameId !== null) cancelAnimationFrame(this.frameId);
		if (this.commitTimer) clearTimeout(this.commitTimer);
		if (this.resizeCommitTimer) clearTimeout(this.resizeCommitTimer);
		this.sim = null;
		this.simActive = false;
		this.dragId = null;
		this.unsubReducedMotion?.();
		this.unsubReducedMotion = null;
		this.resizeObserver.disconnect();
		select(this.canvas).on(".zoom", null);
		this.canvas.removeEventListener("wheel", this.onWheel);
		this.canvas.removeEventListener("pointermove", this.onPointerMove);
		this.canvas.removeEventListener("pointerdown", this.onPointerDown);
		this.canvas.removeEventListener("pointerup", this.onPointerUp);
		this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
		this.canvas.removeEventListener("lostpointercapture", this.onPointerCancel);
		this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
		this.canvas.removeEventListener("contextmenu", this.onContextMenu);
		window.removeEventListener("blur", this.onPointerCancel);
		this.canvas.style.cursor = "";
	}

	private onWheel = (e: WheelEvent) => {
		e.preventDefault();
		this.fitAnimTarget = null;
		if (this.ambientDrift) {
			this.driftEase = 0;
			this.driftResumeAt = performance.now() + 450;
		}
		const delta = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002);
		const { x, y } = this.eventPos(e);
		const current = this.zoomTarget?.k ?? this.transform.k;
		const k = Math.min(Math.max(current * Math.exp(delta), 0.02), 40);
		this.zoomTarget = { k, x, y };
		this.lastTickAt = performance.now();
		this.markDirty();
	};

	private onPointerMove = (e: PointerEvent) => {
		if (this.ambientDrift) return;
		const pos = this.eventPos(e);
		if (this.dragId) {
			const n = this.simById.get(this.dragId);
			if (n) {
				if (this.dragOrigin !== null && Math.hypot(pos.x - this.dragOrigin.x, pos.y - this.dragOrigin.y) > CLICK_SLOP) {
					if (this.commitTimer) {
						clearTimeout(this.commitTimer);
						this.commitTimer = null;
					}
					this.sim?.alphaTarget(DRAG_ALPHA_TARGET);
					this.simActive = true;
					this.markDirty();
				}
				const { x: tx, y: ty, k } = this.transform;
				n.fx = (pos.x - tx) / k;
				n.fy = (pos.y - ty) / k;
			}
			return;
		}
		const node = this.pickAt(pos.x, pos.y);
		if ((node?.id ?? null) !== this.hoverId) this.setHover(node?.id ?? null);
		this.canvas.style.cursor = node ? "pointer" : "";
	};

	private onPointerDown = (e: PointerEvent) => {
		if (this.ambientDrift || e.button !== 0) return;
		const pos = this.eventPos(e);
		const node = this.pickAt(pos.x, pos.y);
		if (node && this.sim) {
			e.preventDefault();
			try { this.canvas.setPointerCapture(e.pointerId); } catch { /* best-effort */ }
			this.dragId = node.id;
			this.dragOrigin = pos;
			const n = this.simById.get(node.id);
			if (n) { n.fx = n.x; n.fy = n.y; }
			this.canvas.style.cursor = "grabbing";
			this.markDirty();
			return;
		}
		this.downPos = pos;
		this.zoomTarget = null;
		this.fitAnimTarget = null;
	};

	private onPointerUp = (e: PointerEvent) => {
		if (e.button !== 0) return;
		if (this.dragId) {
			const id = this.dragId;
			this.dragId = null;
			this.dragOrigin = null;
			try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
			this.canvas.style.cursor = "";
			const n = this.simById.get(id);
			if (n) { n.fx = null; n.fy = null; }
			if (this.simActive) {
				this.sim?.alphaTarget(0);
				this.markDirty();
			} else {
				this.callbacks.onSelect(id, this.eventPos(e));
			}
			return;
		}
		if (!this.downPos) return;
		const pos = this.eventPos(e);
		const moved = Math.hypot(pos.x - this.downPos.x, pos.y - this.downPos.y);
		this.downPos = null;
		if (moved > CLICK_SLOP) return;
		const node = this.pickAt(pos.x, pos.y);
		if (node) this.callbacks.onSelect(node.id, pos);
		else this.callbacks.onStageClick();
	};

	private onPointerCancel = () => {
		if (this.dragId) {
			const n = this.simById.get(this.dragId);
			this.dragId = null;
			this.dragOrigin = null;
			if (n) { n.fx = null; n.fy = null; }
			if (this.simActive) {
				this.sim?.alphaTarget(0);
				this.markDirty();
			}
		}
		this.downPos = null;
		this.canvas.style.cursor = "";
	};

	private onContextMenu = (e: MouseEvent) => {
		if (this.ambientDrift) return;
		e.preventDefault();
		const pos = this.eventPos(e);
		const node = this.pickAt(pos.x, pos.y);
		this.callbacks.onContext(node?.id ?? null, pos);
	};

	private onPointerLeave = () => {
		if (this.dragId) return;
		this.downPos = null;
		this.setHover(null);
	};

	private eventPos(e: { clientX: number; clientY: number }): Pt {
		const rect = this.canvas.getBoundingClientRect();
		return { x: e.clientX - rect.left, y: e.clientY - rect.top };
	}

	private pickAt(px: number, py: number): CanvasNode | null {
		if (!this.data || !this.settings) return null;
		const { x: tx, y: ty, k } = this.transform;
		const maxDist = this.settings.nodeSize * k + PICKING_PAD;
		const projected: { id: string; x: number; y: number }[] = [];
		for (const n of this.data.nodes) {
			if (this.visible && !this.visible.has(n.id)) continue;
			if (isImpNodeId(n.id)) continue;
			projected.push({ id: n.id, x: n.x * k + tx, y: n.y * k + ty });
		}
		const hit = pickNearest(projected, px, py, maxDist);
		return hit ? (this.nodeById.get(hit.id) ?? null) : null;
	}

	private setHover(nodeId: string | null): void {
		if (nodeId === this.hoverId && this.hoverTarget === (nodeId ? 1 : 0)) return;
		this.hoverId = nodeId;
		if (nodeId) this.hoverNode = this.nodeById.get(nodeId) ?? null;
		this.hoverFrom = this.hoverFade;
		this.hoverTarget = nodeId ? 1 : 0;
		this.hoverStart = performance.now();
		this.animating = true;
		this.markDirty();
	}

	private markDirty(): void {
		this.dirty = true;
		if (this.frameId === null && !this.inTick) {
			this.frameId = requestAnimationFrame(() => {
				this.frameId = null;
				this.tick();
			});
		}
	}

	private tick(): void {
		this.inTick = true;
		try {
			const now = performance.now();
			const dt = Math.min(Math.max(now - this.lastTickAt, 8), 100);
			this.lastTickAt = now;
			const hoverAnim = this.advanceHover();
			const zoomAnim = this.advanceZoom(dt);
			const simAnim = this.advanceSim();
			const driftAnim = this.advanceDrift(now, dt);
			const arrivalAnim = this.advanceArrival(now);
			this.draw();
			this.animating = hoverAnim || zoomAnim || simAnim || driftAnim || arrivalAnim;
		} finally {
			this.inTick = false;
		}
		if (this.animating) {
			this.frameId = requestAnimationFrame(() => {
				this.frameId = null;
				this.tick();
			});
		}
	}

	private advanceSim(): boolean {
		if (!this.sim || !this.simActive) return false;
		this.sim.tick();
		for (const n of this.sim.nodes()) {
			if (n.vx || n.vy) { this.simMoved = true; break; }
		}
		this.geoVersion++;
		if (!this.dragId && this.sim.alpha() < SIM_SETTLE_ALPHA) {
			this.simActive = false;
			this.scheduleCommit();
			return false;
		}
		return true;
	}

	private scheduleCommit(): void {
		if (this.commitTimer) clearTimeout(this.commitTimer);
		this.commitTimer = setTimeout(() => {
			this.commitTimer = null;
			if (!this.data || !this.simMoved) return;
			this.simMoved = false;
			const positions: Record<string, Position> = {};
			for (const n of this.data.nodes) positions[n.id] = { x: n.x, y: n.y };
			this.callbacks.onCommit(positions);
		}, COMMIT_DEBOUNCE_MS);
	}

	private advanceDrift(now: number, dt: number): boolean {
		if (!this.ambientDrift || !this.worldBBox) return false;
		if (!this.hasAmbientFramed && !this.frameAmbient()) return false;
		if (this.driftReducedMotion || this.ambientInteracting) return false;
		if (this.zoomTarget) {
			this.driftResumeAt = now + 450;
			return true;
		}
		if (now < this.driftResumeAt) return true;
		this.driftEase = Math.min(1, this.driftEase + dt / 1200);
		this.driftPhase += dt * this.driftEase;
		const spanW = Math.max(this.ambientCoreSpan?.w ?? (this.worldBBox.maxX - this.worldBBox.minX), 1);
		const spanH = Math.max(this.ambientCoreSpan?.h ?? (this.worldBBox.maxY - this.worldBBox.minY), 1);
		const vx = -Math.sin(this.driftPhase * 0.000045) * spanW * 0.06 * 0.000045;
		const vy = Math.cos(this.driftPhase * 0.000031) * spanH * 0.045 * 0.000031;
		const k = this.transform.k;
		const next = zoomIdentity
			.translate(this.transform.x - vx * dt * this.driftEase * k, this.transform.y - vy * dt * this.driftEase * k)
			.scale(k);
		select(this.canvas).call(this.zoomBehavior.transform, next);
		return true;
	}

	private advanceArrival(now: number): boolean {
		if (!this.arrivalIds || this.arrivalIds.size === 0 || this.arrivalReducedMotion) return false;
		if (now - this.arrivalStart >= ARRIVAL_DURATION_MS) {
			this.arrivalIds = null;
			return false;
		}
		return true;
	}

	private advanceHover(): boolean {
		if (this.hoverFade === this.hoverTarget) return false;
		const t = Math.min((performance.now() - this.hoverStart) / HOVER_FADE_MS, 1);
		this.hoverFade = this.hoverFrom + (this.hoverTarget - this.hoverFrom) * t;
		if (this.hoverTarget === 0 && this.hoverFade === 0) this.hoverNode = null;
		return t < 1;
	}

	private advanceZoom(dt: number): boolean {
		const fitTarget = this.fitAnimTarget;
		if (fitTarget) {
			if (prefersReducedMotion()) {
				this.fitAnimTarget = null;
				select(this.canvas).call(
					this.zoomBehavior.transform,
					zoomIdentity.translate(fitTarget.x, fitTarget.y).scale(fitTarget.k),
				);
				return false;
			}
			const blend = 1 - Math.exp(-Math.max(dt, 1) / 85);
			const nextK = this.transform.k + (fitTarget.k - this.transform.k) * blend;
			const nextX = this.transform.x + (fitTarget.x - this.transform.x) * blend;
			const nextY = this.transform.y + (fitTarget.y - this.transform.y) * blend;
			const done =
				Math.abs(fitTarget.k - nextK) / Math.max(fitTarget.k, 0.001) < 0.003 &&
				Math.hypot(fitTarget.x - nextX, fitTarget.y - nextY) < 0.8;
			const finalT = done
				? zoomIdentity.translate(fitTarget.x, fitTarget.y).scale(fitTarget.k)
				: zoomIdentity.translate(nextX, nextY).scale(nextK);
			if (done) this.fitAnimTarget = null;
			select(this.canvas).call(this.zoomBehavior.transform, finalT);
			return !done;
		}
		const target = this.zoomTarget;
		if (!target) return false;
		const { next, done } = stepZoomTransform(this.transform, target, dt, this.driftReducedMotion);
		if (done) this.zoomTarget = null;
		select(this.canvas).call(this.zoomBehavior.transform, next);
		return !done;
	}

	private syncSize(): void {
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		const dpr = window.devicePixelRatio || 1;
		const bw = Math.max(1, Math.round(w * dpr));
		const bh = Math.max(1, Math.round(h * dpr));
		if (this.canvas.width !== bw || this.canvas.height !== bh) {
			this.canvas.width = bw;
			this.canvas.height = bh;
		}
		this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		this.viewW = w;
		this.viewH = h;
	}

	private buildGeometry(): void {
		this.builtVersion = this.geoVersion;
		if (!this.data || !this.settings) return;
		const built = buildCanvasGeometry(this.ctx, this.data, this.nodeById, this.settings, this.visible);
		this.nodesPath = built.nodesPath;
		this.notesNodesPath = built.notesNodesPath;
		this.shaftsPath = built.shaftsPath;
		this.headsPath = built.headsPath;
		this.nodeDegree = built.nodeDegree;
		this.labelLines = built.labelLines;
		this.worldLabelFont = built.worldLabelFont;
		this.world = built.world;
	}

	private rebuildSim(): void {
		const built = buildGraphForceSim(this.data, this.physicsTuning, this.simCenter);
		this.sim = built.sim;
		this.simById = built.simById;
	}

	private buildRegions(): void {
		const result = buildRegionBitmap({
			ctx: this.ctx,
			data: this.data,
			nodeById: this.nodeById,
			settings: this.settings,
			visible: this.visible,
			tuning: this.regionTuning,
			reuseCanvas: this.regionCanvas,
		});
		this.regionCanvas = result.regionCanvas;
		this.regionRect = result.regionRect;
		this.regionMeta = result.regionMeta;
	}

	private draw(): void {
		this.dirty = false;
		const data = this.data;
		const settings = this.settings;
		if (!data || !settings) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		const dpr = window.devicePixelRatio || 1;
		const ctx = this.ctx;

		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);

		this.frameCount++;
		if (this.regionBuiltVersion !== this.geoVersion && (!this.simActive || this.frameCount % REGION_EVERY === 0)) {
			this.buildRegions();
			this.regionBuiltVersion = this.geoVersion;
		}
		if (this.builtVersion !== this.geoVersion) this.buildGeometry();
		if (!this.nodesPath) return;

		drawGraphFrame({
			ctx,
			w,
			h,
			dpr,
			transform: this.transform,
			kFit: this.kFit,
			data,
			nodeById: this.nodeById,
			settings,
			visible: this.visible,
			showLinks: this.showLinks,
			ambientDrift: this.ambientDrift,
			focusedNodeId: this.focusedNodeId,
			focusNeighbors: this.focusNeighbors,
			spotlightIds: this.spotlightIds,
			arrivalIds: this.arrivalIds,
			arrivalStart: this.arrivalStart,
			arrivalReducedMotion: this.arrivalReducedMotion,
			hoverNode: this.hoverNode,
			hoverFade: this.hoverFade,
			world: this.world,
			nodesPath: this.nodesPath,
			notesNodesPath: this.notesNodesPath,
			shaftsPath: this.shaftsPath,
			headsPath: this.headsPath,
			regionCanvas: this.regionCanvas,
			regionRect: this.regionRect,
			regionMeta: this.regionMeta,
			labelLines: this.labelLines,
			nodeDegree: this.nodeDegree,
		});
	}
}
