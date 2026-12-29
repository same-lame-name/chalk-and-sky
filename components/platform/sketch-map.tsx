"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { graphlib } from "dagre-d3-es";
import { layout as dagreLayout } from "dagre-d3-es/src/dagre/index.js";
import { curveBasis, line } from "d3-shape";
import { cn } from "@/lib/utils";
import { ClassroomText } from "@/components/classroom-text";
import { hasInlineFormatting, hasInlineMath } from "@/components/inline-math-text";
import { usePrefersReducedMotion } from "@/components/motion";
import { useAppearance } from "@/components/settings/appearance";
import { MARK_PATHS } from "@/components/teacher-mark-paths";
import {
	estimateSketchLineWidth,
	sketchEdgeGeometry,
	sketchOpenArrowhead,
	sketchRoundedFrame,
	wrapSketchLabel,
	type SketchMapEdge,
	type SketchMapGroup,
	type SketchMapNode,
	type SketchNodeEmphasis,
	type SketchRankDir,
} from "@/src/core";

export interface SketchMapExtent {
	originX: number;
	originY: number;
	width: number;
	height: number;
}

export interface SketchMapProps {
	nodes: readonly SketchMapNode[];
	edges: readonly SketchMapEdge[];
	rankdir?: SketchRankDir;
	groups?: readonly SketchMapGroup[];
	onToggleGroup?: (groupId: string) => void;
	onExtentChange?: (extent: SketchMapExtent) => void;
	onNodeSelect?: (node: SketchMapNode) => void;
	selectedNodeId?: string | null;
	pad?: number;
	viewBoxOverride?: string;
	textCapScale?: number;
	naturalSize?: boolean;
	fill?: boolean;
	ariaLabel?: string;
	nodeTestIdPrefix?: string;
	nodeStatusOf?: (id: string) => string | undefined;
}

export const SKETCH_PAD_X = 18;
export const SKETCH_PAD_Y = 10;
export const SKETCH_MIN_W = 116;
export const SKETCH_MIN_H = 44;
export const SKETCH_LINE_H = 19;
export const SKETCH_FONT_SIZE = 14;
export const SKETCH_GAP_X = 34;
export const SKETCH_GAP_Y = 54;
export const SKETCH_EDGE_SEP = 28;
export const SKETCH_MARK_RESERVE = 18;

const basisLine = line<{ x: number; y: number }>()
	.x((p) => p.x)
	.y((p) => p.y)
	.curve(curveBasis);

export interface ComputedSketchGroupRect {
	readonly id: string;
	readonly title: string;
	readonly subtitle?: string;
	readonly collapsed?: boolean;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface ComputedSketchLayout {
	x: Map<string, number>;
	y: Map<string, number>;
	nodeW: Map<string, number>;
	nodeH: Map<string, number>;
	linesByNode: Map<string, string[]>;
	edgePts: Map<string, Array<{ x: number; y: number }>>;
	groupRects: ComputedSketchGroupRect[];
	originX: number;
	originY: number;
	width: number;
	height: number;
}

function emphasisHasMark(emphasis?: SketchNodeEmphasis): boolean {
	return (
		emphasis === "visited" ||
		emphasis === "established" ||
		emphasis === "current" ||
		emphasis === "upcoming" ||
		emphasis === "solid" ||
		emphasis === "explored" ||
		emphasis === "partial" ||
		emphasis === "up_next" ||
		emphasis === "bypassed" ||
		emphasis === "revisit"
	);
}

/**
 * Pure Dagre placement + ink-extent calculation for `<SketchMap />`.
 * Supports both `"TB"` (Lesson Plan) and `"LR"` (Curriculum roadmaps),
 * optional milestone group frames, semantic badges, and live browser-measured
 * label widths so switching reading/sketch fonts never clips text.
 */
export function computeSketchLayout(
	nodes: readonly SketchMapNode[],
	edges: readonly SketchMapEdge[],
	measuredWidths?: ReadonlyMap<string, number> | null,
	straight = false,
	rankdir: SketchRankDir = "TB",
	groups?: readonly SketchMapGroup[],
): ComputedSketchLayout {
	const x = new Map<string, number>();
	const y = new Map<string, number>();
	const nodeW = new Map<string, number>();
	const nodeH = new Map<string, number>();
	const linesByNode = new Map<string, string[]>();
	const edgePts = new Map<string, Array<{ x: number; y: number }>>();
	const groupRects: ComputedSketchGroupRect[] = [];
	if (nodes.length === 0) {
		return { x, y, nodeW, nodeH, linesByNode, edgePts, groupRects, originX: 0, originY: 0, width: 0, height: 0 };
	}

	const ids = new Set(nodes.map((n) => n.id));
	const routed: SketchMapEdge[] = [];
	const g = new graphlib.Graph({ compound: false, multigraph: true });
	g.setGraph({
		rankdir,
		nodesep: rankdir === "LR" ? 32 : SKETCH_GAP_X,
		ranksep: rankdir === "LR" ? 64 : SKETCH_GAP_Y,
		edgesep: SKETCH_EDGE_SEP,
		marginx: 0,
		marginy: 0,
	});

	const dagreId = (id: string) => `node:${id}`;
	for (const n of nodes) {
		const lines = wrapSketchLabel(n.label);
		linesByNode.set(n.id, lines);
		const estimated = Math.max(1, ...lines.map((l) => estimateSketchLineWidth(l, SKETCH_FONT_SIZE)));
		const measured = measuredWidths?.get(n.id);
		const textW = Math.max(estimated, measured ?? 0);
		const hasMark = emphasisHasMark(n.emphasis);
		const badgeExtraH = n.badge ? 16 : 0;
		const w = Math.max(SKETCH_MIN_W, Math.ceil(textW) + SKETCH_PAD_X * 2 + (hasMark ? SKETCH_MARK_RESERVE : 0));
		const h = Math.max(SKETCH_MIN_H, SKETCH_PAD_Y * 2 + lines.length * SKETCH_LINE_H + badgeExtraH);
		nodeW.set(n.id, w);
		nodeH.set(n.id, h);
		g.setNode(dagreId(n.id), { width: w, height: h });
	}

	for (const e of edges) {
		if (ids.has(e.from) && ids.has(e.to)) {
			g.setEdge(dagreId(e.from), dagreId(e.to), { label: "", width: 0, height: 0 });
			routed.push(e);
		}
	}

	dagreLayout(g, undefined);

	for (const n of nodes) {
		const pos = g.node(dagreId(n.id));
		const w = nodeW.get(n.id) ?? SKETCH_MIN_W;
		const h = nodeH.get(n.id) ?? SKETCH_MIN_H;
		if (pos) {
			x.set(n.id, pos.x - w / 2);
			y.set(n.id, pos.y - h / 2);
		}
	}

	for (const e of routed) {
		const pts: Array<{ x: number; y: number }> | undefined = g.edge(dagreId(e.from), dagreId(e.to))?.points;
		if (pts) edgePts.set(`${e.from}->${e.to}`, pts.map((pt) => ({ x: pt.x, y: pt.y })));
	}

	let inkMinX = Infinity;
	let inkMinY = Infinity;
	let inkMaxX = -Infinity;
	let inkMaxY = -Infinity;
	const stretch = (px: number, py: number) => {
		if (px < inkMinX) inkMinX = px;
		if (py < inkMinY) inkMinY = py;
		if (px > inkMaxX) inkMaxX = px;
		if (py > inkMaxY) inkMaxY = py;
	};

	if (groups && groups.length > 0) {
		for (const group of groups) {
			let gxMin = Infinity;
			let gyMin = Infinity;
			let gxMax = -Infinity;
			let gyMax = -Infinity;
			for (const memberId of group.nodeIds) {
				const nx = x.get(memberId);
				const ny = y.get(memberId);
				if (nx === undefined || ny === undefined) continue;
				const nw = nodeW.get(memberId) ?? SKETCH_MIN_W;
				const nh = nodeH.get(memberId) ?? SKETCH_MIN_H;
				if (nx < gxMin) gxMin = nx;
				if (ny < gyMin) gyMin = ny;
				if (nx + nw > gxMax) gxMax = nx + nw;
				if (ny + nh > gyMax) gyMax = ny + nh;
			}
			if (gxMin !== Infinity) {
				const padX = 16;
				const padTop = 32;
				const padBottom = 16;
				const rect: ComputedSketchGroupRect = {
					id: group.id,
					title: group.title,
					subtitle: group.subtitle,
					collapsed: group.collapsed,
					x: gxMin - padX,
					y: gyMin - padTop,
					width: gxMax - gxMin + padX * 2,
					height: gyMax - gyMin + padTop + padBottom,
				};
				groupRects.push(rect);
				stretch(rect.x - 4, rect.y - 4);
				stretch(rect.x + rect.width + 4, rect.y + rect.height + 4);
			}
		}
	}

	for (const n of nodes) {
		const nx = x.get(n.id);
		const ny = y.get(n.id);
		if (nx === undefined || ny === undefined) continue;
		const w = nodeW.get(n.id) ?? SKETCH_MIN_W;
		const h = nodeH.get(n.id) ?? SKETCH_MIN_H;
		stretch(nx - 6, ny - 6);
		stretch(nx + w + 6, ny + h + 6);
	}

	for (const e of routed) {
		const pts = edgePts.get(`${e.from}->${e.to}`);
		if (!pts) continue;
		const tx = x.get(e.to);
		const ty = y.get(e.to);
		const target =
			tx !== undefined && ty !== undefined
				? {
						x: tx,
						y: ty,
						w: nodeW.get(e.to) ?? SKETCH_MIN_W,
						h: nodeH.get(e.to) ?? SKETCH_MIN_H,
					}
				: undefined;
		const geom = sketchEdgeGeometry(pts, target, `${e.from}->${e.to}`, { straight });
		const d = basisLine(geom.curvePoints) ?? "";
		const nums = d.match(/-?\d+(?:\.\d+)?/g);
		if (nums) {
			for (let i = 0; i + 1 < nums.length; i += 2) {
				stretch(parseFloat(nums[i]!), parseFloat(nums[i + 1]!));
			}
		}
		stretch(geom.tip.x - 10, geom.tip.y - 10);
		stretch(geom.tip.x + 10, geom.tip.y + 10);
	}

	const originX = Math.min(0, inkMinX === Infinity ? 0 : inkMinX);
	const originY = Math.min(0, inkMinY === Infinity ? 0 : inkMinY);
	return {
		x,
		y,
		nodeW,
		nodeH,
		linesByNode,
		edgePts,
		groupRects,
		originX,
		originY,
		width: Math.max((g.graph().width ?? 0) - originX, inkMaxX === -Infinity ? 0 : inkMaxX - originX, 1),
		height: Math.max((g.graph().height ?? 0) - originY, inkMaxY === -Infinity ? 0 : inkMaxY - originY, 1),
	};
}

function mapsEqual(a: ReadonlyMap<string, number> | null, b: ReadonlyMap<string, number>): boolean {
	if (!a || a.size !== b.size) return false;
	for (const [k, v] of b) {
		if (a.get(k) !== v) return false;
	}
	return true;
}

/** Content-based geometry signature so parent re-renders with identical Dagre geometry skip recomputation. */
export function sketchGeometryKey(
	nodes: readonly SketchMapNode[],
	edges: readonly SketchMapEdge[],
	rankdir: SketchRankDir = "TB",
	groups?: readonly SketchMapGroup[],
): string {
	const nKey = nodes.map((n) => `${n.id}\x1f${n.label}\x1f${n.emphasis ?? ""}\x1f${n.badge ?? ""}`).join("\x1e");
	const eKey = edges.map((e) => `${e.from}\x1f${e.to}\x1f${e.kind ?? ""}`).join("\x1e");
	const gKey = (groups ?? []).map((gr) => `${gr.id}\x1f${gr.title}\x1f${gr.collapsed ? "1" : "0"}\x1f${gr.nodeIds.join(",")}`).join("\x1e");
	return `${rankdir}\x1d${nKey}\x1d${eKey}\x1d${gKey}`;
}

/**
 * Shared reusable hand-drawn sketchbook DAG renderer on semantic Paper/Chalk tokens.
 * Powers BOTH Lesson Plan Map (`rankdir="TB"`) and Curriculum Roadmap (`rankdir="LR"`).
 */
export function SketchMap({
	nodes,
	edges,
	rankdir = "TB",
	groups,
	onToggleGroup,
	onExtentChange,
	onNodeSelect,
	selectedNodeId,
	pad: padUnits,
	viewBoxOverride,
	textCapScale,
	naturalSize,
	fill,
	ariaLabel = "Sketch map",
	nodeTestIdPrefix = "sketch-node",
	nodeStatusOf,
}: SketchMapProps) {
	const { appearance } = useAppearance();
	const svgRef = useRef<SVGSVGElement>(null);
	const [measuredWidths, setMeasuredWidths] = useState<ReadonlyMap<string, number> | null>(null);
	const reducedMotion = usePrefersReducedMotion();

	const geometryKey = useMemo(() => sketchGeometryKey(nodes, edges, rankdir, groups), [nodes, edges, rankdir, groups]);
	const latestRef = useRef({ nodes, edges, groups });
	latestRef.current = { nodes, edges, groups };

	useLayoutEffect(() => {
		if (typeof document === "undefined") return;
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const measureAll = () => {
			const el = svgRef.current ?? document.documentElement;
			const family = getComputedStyle(el).fontFamily || "sans-serif";
			const next = new Map<string, number>();
			for (const n of latestRef.current.nodes) {
				const weight = n.emphasis === "current" || n.emphasis === "up_next" || n.emphasis === "accent" ? "600" : "400";
				const fontSize = n.emphasis === "current" || n.emphasis === "up_next" ? 14.5 : SKETCH_FONT_SIZE;
				ctx.font = `${weight} ${fontSize}px ${family}`;
				const lines = wrapSketchLabel(n.label);
				let maxW = 0;
				for (const lineText of lines) {
					const w = ctx.measureText(lineText).width;
					if (w > maxW) maxW = w;
				}
				next.set(n.id, Math.ceil(maxW) + 6);
			}
			setMeasuredWidths((prev) => (mapsEqual(prev, next) ? prev : next));
		};

		measureAll();

		let cancelled = false;
		const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
		if (fonts) {
			void fonts.ready.then(() => {
				if (!cancelled) measureAll();
			});
			const onDone = () => {
				if (!cancelled) measureAll();
			};
			fonts.addEventListener?.("loadingdone", onDone);
			return () => {
				cancelled = true;
				fonts.removeEventListener?.("loadingdone", onDone);
			};
		}
		return () => {
			cancelled = true;
		};
	}, [geometryKey, appearance.sketchFont, appearance.fontFamily, appearance.uiFont]);

	const layout = useMemo(
		() => computeSketchLayout(latestRef.current.nodes, latestRef.current.edges, measuredWidths, reducedMotion, rankdir, latestRef.current.groups),
		[geometryKey, measuredWidths, reducedMotion, rankdir],
	);

	useLayoutEffect(() => {
		onExtentChange?.({
			originX: layout.originX,
			originY: layout.originY,
			width: layout.width,
			height: layout.height,
		});
	}, [layout.originX, layout.originY, layout.width, layout.height, onExtentChange]);

	const pad = viewBoxOverride ? 0 : (padUnits ?? 0);
	const w = Math.max(layout.width, 1);
	const h = Math.max(layout.height, 1);
	const vbW = w + 2 * pad;
	const vbH = h + 2 * pad;
	const ox = viewBoxOverride ? 0 : layout.originX;
	const oy = viewBoxOverride ? 0 : layout.originY;

	return (
		<svg
			ref={svgRef}
			viewBox={viewBoxOverride ?? `${ox - pad} ${oy - pad} ${vbW} ${vbH}`}
			data-rankdir={rankdir}
			className={cn(
				"block",
				fill ? "h-full w-full" : naturalSize ? "h-auto" : "h-auto w-full",
				textCapScale ? "mx-auto" : undefined,
			)}
			style={{
				fontFamily: "var(--font-sketch)",
				...(textCapScale
					? { maxWidth: `${Math.round(vbW * textCapScale * 100) / 100}px` }
					: naturalSize
						? { width: `${vbW}px` }
						: {}),
			}}
			role="img"
			aria-label={ariaLabel}
		>
			{/* Optional compound milestone bands */}
			{layout.groupRects.map((gr) => (
				<g key={gr.id} data-sketch-group={gr.id}>
					<rect
						x={gr.x}
						y={gr.y}
						width={gr.width}
						height={gr.height}
						rx={14}
						className="fill-[var(--board-raised)]/55 stroke-[var(--line)]"
						strokeWidth={1.1}
						strokeDasharray="6 4"
					/>
					<text
						x={gr.x + 12}
						y={gr.y + 19}
						className={cn(
							"fill-[var(--dust)] font-ui text-[length:var(--lh-ui-micro)] font-medium",
							onToggleGroup && "lh-no-drag cursor-pointer hover:fill-[var(--chalk)]",
						)}
						onClick={onToggleGroup ? () => onToggleGroup(gr.id) : undefined}
					>
						{gr.title}
					</text>
				</g>
			))}

			{/* Edges */}
			{edges.map((e) => {
				const pts = layout.edgePts.get(`${e.from}->${e.to}`);
				if (!pts) return null;
				const tx = layout.x.get(e.to);
				const ty = layout.y.get(e.to);
				const target =
					tx !== undefined && ty !== undefined
						? {
								x: tx,
								y: ty,
								w: layout.nodeW.get(e.to) ?? SKETCH_MIN_W,
								h: layout.nodeH.get(e.to) ?? SKETCH_MIN_H,
							}
						: undefined;
				const edgeKey = `${e.from}->${e.to}`;
				const geom = sketchEdgeGeometry(pts, target, edgeKey, { straight: reducedMotion });
				const d = basisLine(geom.curvePoints) ?? "";
				const headD = sketchOpenArrowhead(geom.tip, geom.angle, edgeKey, { straight: reducedMotion });
				const strokeClass =
					e.kind === "revisit"
						? "fill-none stroke-[var(--caution)] opacity-80"
						: e.dim
							? "fill-none stroke-[var(--line-strong)] opacity-55"
							: "fill-none stroke-[var(--chalk-soft)] opacity-85";

				return (
					<g key={edgeKey} data-sketch-edge={edgeKey} data-dim={e.dim ? "true" : "false"}>
						<path
							d={d}
							className={strokeClass}
							strokeWidth={e.dim ? 1.35 : 1.4}
							strokeLinecap="round"
							strokeDasharray={e.dim || e.kind === "revisit" ? "5 4" : undefined}
						/>
						<path
							d={headD}
							data-sketch-arrowhead="open"
							className={strokeClass}
							strokeWidth={e.dim ? 1.35 : 1.4}
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</g>
				);
			})}

			{/* Nodes */}
			{nodes.map((n) => {
				const emphasis: SketchNodeEmphasis = n.emphasis ?? "neutral";
				const statusAttr = nodeStatusOf?.(n.id) ?? emphasis;
				const nx = layout.x.get(n.id) ?? 0;
				const ny = layout.y.get(n.id) ?? 0;
				const nw = layout.nodeW.get(n.id) ?? SKETCH_MIN_W;
				const nh = layout.nodeH.get(n.id) ?? SKETCH_MIN_H;
				const lines = layout.linesByNode.get(n.id) ?? wrapSketchLabel(n.label);
				const selected = selectedNodeId === n.id;

				const frame = sketchRoundedFrame(0, 0, nw, nh, n.id, { straight: reducedMotion });
				const hasMark = emphasisHasMark(emphasis);
				const hasMath = hasInlineMath(n.label) || hasInlineFormatting(n.label);
				const badgeOffset = n.badge ? -7 : 0;
				const blockH = lines.length * SKETCH_LINE_H;
				const y0 = (nh - blockH) / 2 + SKETCH_LINE_H * 0.72 + badgeOffset;
				const textCenterX = hasMark ? (nw + 14) / 2 : nw / 2;

				const textClass =
					emphasis === "current" || emphasis === "up_next"
						? "fill-[var(--chalk)] text-[14.5px] font-medium"
						: emphasis === "upcoming" || emphasis === "bypassed" || emphasis === "established"
							? "fill-[var(--dust)] text-[length:var(--lh-ui-body)]"
							: emphasis === "visited" || emphasis === "explored"
								? "fill-[var(--chalk-soft)] text-[length:var(--lh-ui-body)]"
								: "fill-[var(--chalk)] text-[length:var(--lh-ui-body)]";

				return (
					<g
						key={n.id}
						transform={`translate(${nx}, ${ny})`}
						data-testid={`${nodeTestIdPrefix}-${n.id}`}
						data-status={statusAttr}
						role={onNodeSelect ? "button" : undefined}
						tabIndex={onNodeSelect ? 0 : undefined}
						aria-label={onNodeSelect ? n.label : undefined}
						className={onNodeSelect ? "lh-no-drag group cursor-pointer outline-none" : undefined}
						onClick={
							onNodeSelect
								? (e) => {
										e.stopPropagation();
										onNodeSelect(n);
									}
								: undefined
						}
						onKeyDown={
							onNodeSelect
								? (e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											e.stopPropagation();
											onNodeSelect(n);
										}
									}
								: undefined
						}
					>
						{(onNodeSelect || selected) && (
							<rect
								x={-4}
								y={-4}
								width={nw + 8}
								height={nh + 8}
								rx={13}
								className={cn(
									"transition-opacity",
									selected
										? "fill-[var(--ink-wash)]/55 stroke-[var(--ink)] opacity-100"
										: "fill-[var(--ink-wash)]/40 stroke-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-focus-visible:stroke-[var(--ink)] group-focus-visible:stroke-[1.6]",
								)}
								strokeWidth={selected ? 1.4 : 0}
								strokeDasharray={selected ? "4 3" : undefined}
							/>
						)}

						{/* Semantic Paper/Chalk contours */}
						{emphasis === "established" && (
							<path
								d={frame.primary}
								data-sketch-frame="established"
								className="fill-[var(--board)]/80 stroke-[var(--line-strong)]/80"
								strokeWidth={1.15}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{(emphasis === "visited" || emphasis === "explored") && (
							<path
								d={frame.primary}
								data-sketch-frame={emphasis}
								className="fill-[var(--board-raised)] stroke-[var(--line-strong)]"
								strokeWidth={1.25}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{emphasis === "solid" && (
							<path
								d={frame.primary}
								data-sketch-frame="solid"
								className="fill-[color-mix(in_oklab,var(--tick)_11%,var(--board-raised))] stroke-[var(--tick)]"
								strokeWidth={1.5}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{(emphasis === "partial" || emphasis === "revisit") && (
							<path
								d={frame.primary}
								data-sketch-frame={emphasis}
								className="fill-[color-mix(in_oklab,var(--caution)_10%,var(--board-raised))] stroke-[var(--caution)]"
								strokeWidth={1.45}
								strokeDasharray={emphasis === "revisit" ? "6 3" : undefined}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{(emphasis === "current" || emphasis === "up_next") && (
							<>
								<path
									d={frame.echo}
									pathLength={1}
									className="lh-sketch-circle-in fill-none stroke-[var(--ink)] opacity-40"
									strokeWidth={1.15}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
								<path
									d={frame.primary}
									data-sketch-frame={emphasis}
									className="fill-[var(--ink-wash)] stroke-[var(--ink)]"
									strokeWidth={1.9}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
							</>
						)}

						{(emphasis === "upcoming" || emphasis === "bypassed") && (
							<path
								d={frame.primary}
								data-sketch-frame={emphasis}
								className="fill-[var(--board)]/70 stroke-[var(--line-strong)] opacity-70"
								strokeWidth={1.2}
								strokeDasharray={emphasis === "bypassed" ? "3 4" : "6 4"}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{(emphasis === "neutral" || emphasis === "accent") && (
							<path
								d={frame.primary}
								data-sketch-frame={emphasis}
								className={
									emphasis === "accent"
										? "fill-[var(--ink-wash)] stroke-[var(--ink)]"
										: "fill-[var(--board-raised)] stroke-[var(--chalk-soft)]"
								}
								strokeWidth={1.5}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}

						{/* Semantic left status marks */}
						{emphasis === "established" && (
							<g data-mark="established" transform={`translate(16, ${nh / 2})`}>
								<path
									d="M -3.5 0.3 L -0.8 3 L 4 -2.6"
									className="fill-none stroke-[var(--dust)]"
									strokeWidth={1.75}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
							</g>
						)}
						{(emphasis === "visited" || emphasis === "explored") && (
							<g data-mark={emphasis} transform={`translate(16, ${nh / 2})`}>
								<path
									d="M -3.4 -0.4 C -3.6 -2.5, -1.6 -3.8, 0.5 -3.6 C 2.7 -3.4, 3.8 -1.4, 3.5 0.8 C 3.2 2.9, 1.1 3.9, -1.0 3.5 C -2.8 3.1, -3.2 1.4, -3.4 -0.4 Z"
									className="fill-[var(--chalk-soft)]"
								/>
							</g>
						)}
						{emphasis === "solid" && (
							<g data-mark="solid" transform={`translate(16, ${nh / 2})`}>
								<path
									d="M -4 0.5 L -1 3.5 L 4.5 -3"
									className="fill-none stroke-[var(--tick)]"
									strokeWidth={2}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
							</g>
						)}
						{(emphasis === "partial" || emphasis === "revisit") && (
							<g data-mark={emphasis} transform={`translate(16, ${nh / 2})`}>
								<circle r={4} className="fill-[var(--caution)]/25 stroke-[var(--caution)]" strokeWidth={1.5} />
							</g>
						)}
						{(emphasis === "current" || emphasis === "up_next") && (
							<g data-mark={emphasis} transform={`translate(16, ${nh / 2}) scale(0.64) translate(-11, -11)`}>
								<path
									d={MARK_PATHS.planCurrent.paths[0]}
									className="fill-none stroke-[var(--ink)]"
									strokeWidth={2.4}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
								<path
									d="M 11 7.6 C 13 7.4, 14.3 8.9, 14.1 11 C 13.9 13, 12.4 14.2, 10.6 14 C 8.6 13.8, 7.6 12.2, 7.9 10.4 C 8.2 8.7, 9.5 7.7, 11 7.6 Z"
									className="fill-[var(--ink)]"
								/>
							</g>
						)}
						{(emphasis === "upcoming" || emphasis === "bypassed") && (
							<g data-mark={emphasis} transform={`translate(16, ${nh / 2}) scale(0.48) translate(-11, -11)`}>
								<path
									d={MARK_PATHS.planCurrent.paths[0]}
									className="fill-[var(--board)] stroke-[var(--line-strong)]"
									strokeWidth={2.2}
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
							</g>
						)}

						{/* Label: inline math via foreignObject when $...$ present, else crisp SVG text */}
						{hasMath ? (
							<foreignObject
								x={hasMark ? 24 : 8}
								y={4}
								width={Math.max(20, nw - (hasMark ? 32 : 16))}
								height={Math.max(20, nh - (n.badge ? 22 : 8))}
								data-sketch-math-label="true"
							>
								<div className="flex h-full w-full items-center justify-center text-center text-[13.5px] leading-snug text-[var(--chalk)]">
									<ClassroomText variant="inline">{n.label}</ClassroomText>
								</div>
							</foreignObject>
						) : (
							lines.map((lineText, i) => (
								<text
									key={i}
									x={textCenterX}
									y={y0 + i * SKETCH_LINE_H}
									textAnchor="middle"
									textRendering="geometricPrecision"
									className={textClass}
								>
									{lineText}
								</text>
							))
						)}

						{n.badge && (
							<text
								x={textCenterX}
								y={nh - 7}
								textAnchor="middle"
								data-sketch-badge={n.badge}
								className="fill-[var(--dust)] font-ui text-[length:var(--lh-ui-micro)] font-medium"
							>
								{n.badge}
							</text>
						)}
					</g>
				);
			})}
		</svg>
	);
}
