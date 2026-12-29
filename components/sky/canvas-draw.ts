import { canvasFontForRun, drawMathLabelLines, type MathLabelLine } from "./canvas-math-label";
import type { GraphRenderSettings } from "@/src/core";
import { labelAlpha, placeNonOverlappingLabels, zoomRatioOf, type ScreenLabelCandidate } from "./canvas-labels.ts";
import { arrowGeometry } from "./canvas-layout.ts";
import {
	ARRIVAL_DURATION_MS,
	GLOW_ALPHA,
	LABEL_LINE_HEIGHT,
	LABEL_WEIGHT,
	REGION_LABEL_LINE_HEIGHT,
	isImpNodeId,
	rgbaFromHex,
	type CanvasData,
	type CanvasNode,
	type RegionMeta,
	type RegionRect,
	type WorldSizes,
} from "./canvas-types.ts";

export interface DrawFrameState {
	ctx: CanvasRenderingContext2D;
	w: number;
	h: number;
	dpr: number;
	transform: { x: number; y: number; k: number };
	kFit: number;
	data: CanvasData;
	nodeById: ReadonlyMap<string, CanvasNode>;
	settings: GraphRenderSettings;
	visible: ReadonlySet<string> | null;
	showLinks: boolean;
	ambientDrift: boolean;
	focusedNodeId: string | null;
	focusNeighbors: ReadonlySet<string>;
	spotlightIds: ReadonlySet<string> | null;
	arrivalIds: ReadonlySet<string> | null;
	arrivalStart: number;
	arrivalReducedMotion: boolean;
	hoverNode: CanvasNode | null;
	hoverFade: number;
	world: WorldSizes;
	nodesPath: Path2D;
	notesNodesPath: Path2D | null;
	shaftsPath: Path2D;
	headsPath: Path2D;
	regionCanvas: HTMLCanvasElement | null;
	regionRect: RegionRect | null;
	regionMeta: readonly RegionMeta[];
	labelLines: ReadonlyMap<string, MathLabelLine[]>;
	nodeDegree: ReadonlyMap<string, number>;
}

/**
 * Pure single-frame Canvas 2D draw pass: cluster regions -> edges -> nodes ->
 * recent stars -> focus spotlight -> arrival bloom -> node labels -> hover glow -> region labels.
 */
export function drawGraphFrame(s: DrawFrameState): void {
	const {
		ctx, w, h, dpr, transform, kFit, data, nodeById, settings, visible, showLinks,
		ambientDrift, focusedNodeId, focusNeighbors, spotlightIds, arrivalIds, arrivalStart,
		arrivalReducedMotion, hoverNode, hoverFade, world, nodesPath, notesNodesPath,
		shaftsPath, headsPath, regionCanvas, regionRect, regionMeta, labelLines, nodeDegree,
	} = s;

	const { x: tx, y: ty, k } = transform;
	ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);

	const ratio = zoomRatioOf(kFit, k);
	const visibleCount = visible ? visible.size : data.nodes.length;
	const nodeAlpha = visibleCount > 0 && visibleCount <= 8 ? 1 : labelAlpha(ratio, settings.labelZoom);
	const regionAlpha = 1 - nodeAlpha;
	const { nodeR, glowOuter } = world;

	// 1. Cluster regions: one tiny world-space bitmap blit.
	if (regionCanvas && regionRect) {
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(regionCanvas, regionRect.minX, regionRect.minY, regionRect.w, regionRect.h);
	}

	const isPaper = data.colors.resolvedMode === "light";

	// 2. Edges
	const hasSpotlight = focusedNodeId !== null && nodeById.has(focusedNodeId);
	if (showLinks && settings.edgeWidth > 0) {
		ctx.save();
		ctx.globalAlpha = isPaper
			? hasSpotlight
				? 0.16
				: ambientDrift
					? 0.30
					: 0.46
			: hasSpotlight
				? 0.14
				: ambientDrift
					? 0.28
					: 0.38;
		ctx.strokeStyle = data.colors.edge;
		ctx.fillStyle = data.colors.edge;
		ctx.lineWidth = settings.edgeWidth / k;
		ctx.lineCap = "round";
		ctx.stroke(shaftsPath);
		ctx.fill(headsPath);
		ctx.restore();
	}

	// 3. Nodes: solid discs for lesson stars, delicate mist-rings for notes-only stars.
	ctx.save();
	if (hasSpotlight) ctx.globalAlpha = 0.25;
	ctx.fillStyle = data.colors.node;
	ctx.fill(nodesPath);
	if (notesNodesPath) {
		ctx.fillStyle = rgbaFromHex(data.colors.board ?? "#1a1917", 0.58);
		ctx.fill(notesNodesPath);
		ctx.fillStyle = rgbaFromHex(data.colors.node, 0.08);
		ctx.fill(notesNodesPath);
		ctx.strokeStyle = rgbaFromHex(data.colors.node, ambientDrift ? 0.45 : 0.58);
		ctx.lineWidth = Math.max(nodeR * 0.24, 1.05 / k);
		ctx.stroke(notesNodesPath);
	}
	ctx.restore();

	// 3b. Recent lesson stars in student ink with gentle starlight glow.
	if (data.recentIds && data.recentIds.size > 0 && data.colors.ink) {
		ctx.save();
		if (hasSpotlight) ctx.globalAlpha = 0.25;
		const recentR = ambientDrift ? nodeR * 1.25 : nodeR * 1.15;
		const maxGlowWorld = 64 / Math.max(k, 0.05);
		const glowR = Math.min(recentR * 2.4, maxGlowWorld);
		const glowAlpha = ambientDrift ? 0.2 : 0.16;
		for (const id of data.recentIds) {
			if (visible && !visible.has(id)) continue;
			if (data.notesOnlyIds?.has(id)) continue;
			const n = nodeById.get(id);
			if (!n || isImpNodeId(id)) continue;
			const glow = ctx.createRadialGradient(n.x, n.y, recentR * 0.4, n.x, n.y, glowR);
			glow.addColorStop(0, rgbaFromHex(data.colors.ink, glowAlpha));
			glow.addColorStop(1, rgbaFromHex(data.colors.ink, 0));
			ctx.fillStyle = glow;
			ctx.beginPath();
			ctx.arc(n.x, n.y, glowR, 0, Math.PI * 2);
			ctx.fill();

			ctx.fillStyle = data.colors.ink;
			ctx.beginPath();
			ctx.arc(n.x, n.y, recentR, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}

	// 3c. Selected star & neighbors spotlighted at full brightness.
	if (hasSpotlight && focusedNodeId) {
		const arrowLen = settings.arrowLength;
		if (settings.edgeWidth > 0) {
			ctx.strokeStyle = data.colors.edge;
			ctx.fillStyle = data.colors.edge;
			ctx.lineWidth = settings.edgeWidth / k;
			ctx.lineCap = "round";
			for (const e of data.edges) {
				if (!focusNeighbors.has(e.from) || !focusNeighbors.has(e.to)) continue;
				if (visible && (!visible.has(e.from) || !visible.has(e.to))) continue;
				const a = nodeById.get(e.from);
				const b = nodeById.get(e.to);
				if (!a || !b) continue;
				const intoImp = isImpNodeId(e.to);
				const outOfImp = isImpNodeId(e.from);
				const g = arrowGeometry(a, b, outOfImp ? 0 : nodeR, intoImp ? 0 : nodeR, arrowLen);
				if (!g) continue;
				ctx.beginPath();
				ctx.moveTo(g.shaftFrom.x, g.shaftFrom.y);
				if (intoImp) {
					ctx.lineTo(g.tip.x, g.tip.y);
					ctx.stroke();
				} else {
					ctx.lineTo(g.shaftTo.x, g.shaftTo.y);
					ctx.stroke();
					ctx.beginPath();
					ctx.moveTo(g.tip.x, g.tip.y);
					ctx.lineTo(g.left.x, g.left.y);
					ctx.lineTo(g.right.x, g.right.y);
					ctx.closePath();
					ctx.fill();
				}
			}
		}
		for (const id of focusNeighbors) {
			if (visible && !visible.has(id)) continue;
			const n = nodeById.get(id);
			if (!n || isImpNodeId(id)) continue;
			const isSelected = id === focusedNodeId;
			const isNotes = Boolean(data.notesOnlyIds?.has(id));
			const radius = isSelected ? nodeR * 1.45 : nodeR;
			ctx.beginPath();
			ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
			if (isNotes) {
				ctx.fillStyle = data.colors.board ?? "#1a1917";
				ctx.fill();
				ctx.strokeStyle = isSelected && data.colors.ink ? data.colors.ink : data.colors.node;
				ctx.lineWidth = Math.max(radius * 0.38, 1.5 / k);
				ctx.stroke();
			} else {
				ctx.fillStyle = isSelected && data.colors.ink ? data.colors.ink : data.colors.node;
				ctx.fill();
			}
		}
	}

	// 3c-bis. Persistent room-spotlight rings/halos (`CS-WS4`, `Obs. #4`, `INV-09`, `A-4`):
	// calibrated for both Paper (#f7f4ec) and Chalk (#1d211f) via semantic `--ink` + `--board` tokens,
	// steady & non-distracting in both normal and Reduce Motion modes until explicitly cleared.
	if (!ambientDrift && spotlightIds && spotlightIds.size > 0 && data.colors.ink) {
		ctx.save();
		const boardHex = data.colors.board ?? (isPaper ? "#f7f4ec" : "#1d211f");
		const inkHex = data.colors.ink;
		const outerGlowR = Math.min(nodeR * 2.9, 58 / Math.max(k, 0.05));
		const ringR = nodeR * 1.68;
		const ringWidth = Math.max(nodeR * 0.28, (isPaper ? 2.2 : 2.0) / k);
		const backdropWidth = ringWidth + Math.max(nodeR * 0.2, 1.8 / k);
		const glowAlpha = isPaper ? 0.22 : 0.28;
		const ringAlpha = isPaper ? 0.94 : 0.90;
		for (const id of spotlightIds) {
			if (visible && !visible.has(id)) continue;
			const n = nodeById.get(id);
			if (!n || isImpNodeId(id)) continue;
			const glow = ctx.createRadialGradient(n.x, n.y, nodeR * 0.75, n.x, n.y, outerGlowR);
			glow.addColorStop(0, rgbaFromHex(inkHex, glowAlpha));
			glow.addColorStop(1, rgbaFromHex(inkHex, 0));
			ctx.fillStyle = glow;
			ctx.beginPath();
			ctx.arc(n.x, n.y, outerGlowR, 0, Math.PI * 2);
			ctx.fill();

			// Crisp board-tone separator halo keeps the ink ring legible over dense edges in Paper & Chalk
			ctx.strokeStyle = rgbaFromHex(boardHex, isPaper ? 0.88 : 0.78);
			ctx.lineWidth = backdropWidth;
			ctx.beginPath();
			ctx.arc(n.x, n.y, ringR, 0, Math.PI * 2);
			ctx.stroke();

			ctx.strokeStyle = rgbaFromHex(inkHex, ringAlpha);
			ctx.lineWidth = ringWidth;
			ctx.beginPath();
			ctx.arc(n.x, n.y, ringR, 0, Math.PI * 2);
			ctx.stroke();

			// Keep spotlighted star cores crisp at full ink contrast while preserving focus emphasis
			if (id !== focusedNodeId) {
				ctx.globalAlpha = hasSpotlight && !focusNeighbors.has(id) ? 0.78 : 1;
				const isNotes = Boolean(data.notesOnlyIds?.has(id));
				const coreR = nodeR * 1.15;
				ctx.beginPath();
				ctx.arc(n.x, n.y, coreR, 0, Math.PI * 2);
				if (isNotes) {
					ctx.fillStyle = boardHex;
					ctx.fill();
					ctx.strokeStyle = inkHex;
					ctx.lineWidth = Math.max(coreR * 0.32, 1.4 / k);
					ctx.stroke();
				} else {
					ctx.fillStyle = inkHex;
					ctx.fill();
				}
				ctx.globalAlpha = 1;
			}
		}
		ctx.restore();
	}

	// 3d. Arrival halo bloom for newly imported stars.
	if (arrivalIds && arrivalIds.size > 0 && data.colors.ink) {
		const progress = arrivalReducedMotion
			? 0.3
			: Math.min((performance.now() - arrivalStart) / ARRIVAL_DURATION_MS, 1);
		if (progress < 1) {
			ctx.save();
			ctx.strokeStyle = data.colors.ink;
			ctx.globalAlpha = arrivalReducedMotion ? 0.78 : (1 - progress) * 0.88;
			ctx.lineWidth = Math.max(nodeR * 0.28, 2 / k);
			const haloR = nodeR * (arrivalReducedMotion ? 1.85 : 1.5 + progress * 1.7);
			for (const id of arrivalIds) {
				if (visible && !visible.has(id)) continue;
				const n = nodeById.get(id);
				if (!n || isImpNodeId(id)) continue;
				ctx.beginPath();
				ctx.arc(n.x, n.y, haloR, 0, Math.PI * 2);
				ctx.stroke();
			}
			ctx.restore();
		}
	}

	// 4. Node labels (interactive Sky only; collision-culled)
	const labelHaloColor = rgbaFromHex(data.colors.board ?? "#1a1917", isPaper ? 0.92 : 0.78);
	const labelHaloWidth = Math.max(
		world.labelSize * (isPaper ? 0.34 : 0.28),
		(isPaper ? 3.2 : 2.4) / k,
	);
	if (!ambientDrift && nodeAlpha > 0.01) {
		ctx.save();
		const shouldCull = visibleCount > 8;
		let entriesToDraw: Array<{ id: string; n: CanvasNode; lines: MathLabelLine[] }>;
		if (shouldCull) {
			const lineStepWorld = world.labelSize * LABEL_LINE_HEIGHT;
			const candidates: ScreenLabelCandidate<{ id: string; n: CanvasNode; lines: MathLabelLine[] }>[] = [];
			for (const [id, lines] of labelLines) {
				const n = nodeById.get(id);
				if (!n || lines.length === 0) continue;
				let maxLineW = 0;
				for (const line of lines) if (line.width > maxLineW) maxLineW = line.width;
				const screenW = maxLineW * k;
				const screenH = lines.length * lineStepWorld * k;
				const sx = n.x * k + tx;
				const sy = (n.y + world.nodeR + world.labelGap) * k + ty + screenH / 2;
				if (sx + screenW / 2 < -24 || sx - screenW / 2 > w + 24 || sy + screenH / 2 < -24 || sy - screenH / 2 > h + 24) {
					continue;
				}
				let priority = nodeDegree.get(id) ?? 0;
				if (data.recentIds?.has(id)) priority += 10_000;
				if (spotlightIds?.has(id)) priority += 50_000;
				if (hasSpotlight && focusNeighbors.has(id)) priority += 100_000;
				if (id === focusedNodeId) priority += 1_000_000;
				candidates.push({
					item: { id, n, lines },
					priority,
					cx: sx,
					cy: sy,
					width: screenW,
					height: screenH,
				});
			}
			entriesToDraw = placeNonOverlappingLabels(candidates, 6).map((c) => c.item);
		} else {
			entriesToDraw = [];
			for (const [id, lines] of labelLines) {
				const n = nodeById.get(id);
				if (n && lines.length > 0) entriesToDraw.push({ id, n, lines });
			}
		}
		for (const { id, n, lines } of entriesToDraw) {
			ctx.globalAlpha = hasSpotlight && !focusNeighbors.has(id) ? nodeAlpha * 0.25 : nodeAlpha;
			drawMathLabelLines(ctx, n.x, n.y, lines, {
				fontWeight: LABEL_WEIGHT,
				fontFamily: data.fontFamily,
				labelSize: world.labelSize,
				lineHeight: LABEL_LINE_HEIGHT,
				nodeR: world.nodeR,
				labelGap: world.labelGap,
				color: data.colors.label,
				haloColor: labelHaloColor,
				haloWidth: labelHaloWidth,
			});
		}
		ctx.restore();
	}

	// 5. Hover glow (topmost)
	if (hoverNode && hoverFade > 0.02) {
		const n = visible && !visible.has(hoverNode.id) ? null : hoverNode;
		if (n) {
			const glow = ctx.createRadialGradient(n.x, n.y, nodeR, n.x, n.y, glowOuter);
			glow.addColorStop(0, rgbaFromHex(data.colors.node, GLOW_ALPHA * hoverFade));
			glow.addColorStop(1, rgbaFromHex(data.colors.node, 0));
			ctx.fillStyle = glow;
			ctx.beginPath();
			ctx.arc(n.x, n.y, glowOuter, 0, Math.PI * 2);
			ctx.arc(n.x, n.y, nodeR, 0, Math.PI * 2, true);
			ctx.fill("evenodd");
			ctx.save();
			ctx.globalAlpha = hoverFade;
			drawMathLabelLines(ctx, n.x, n.y, labelLines.get(n.id) ?? [], {
				fontWeight: LABEL_WEIGHT,
				fontFamily: data.fontFamily,
				labelSize: world.labelSize,
				lineHeight: LABEL_LINE_HEIGHT,
				nodeR: world.nodeR,
				labelGap: world.labelGap,
				color: data.colors.hoverText,
				haloColor: labelHaloColor,
				haloWidth: labelHaloWidth,
			});
			ctx.restore();
		}
	}

	// 6. Cluster region labels (collision-culled)
	const effectiveRegionAlpha = ambientDrift ? 0.56 : regionAlpha;
	if (settings.clusterLabels && effectiveRegionAlpha > 0.01) {
		ctx.save();
		ctx.globalAlpha = effectiveRegionAlpha;
		const screenPx = Math.max(11, Math.round(settings.clusterLabelSize * 0.88));
		ctx.font = `${LABEL_WEIGHT} ${screenPx / k}px ${data.fontFamily}`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		const lineH = (screenPx * REGION_LABEL_LINE_HEIGHT) / k;
		const screenLineH = screenPx * REGION_LABEL_LINE_HEIGHT;
		const padScreen = 24;

		const candidates: ScreenLabelCandidate<{ rm: RegionMeta; drawCx: number; drawCy: number }>[] = [];
		for (const rm of regionMeta) {
			const mathLines = rm.mathLines;
			const plainLines = rm.lines;
			if (!mathLines && !plainLines) continue;
			const lineCount = mathLines ? mathLines.length : plainLines!.length;
			if (lineCount === 0) continue;
			const screenW = mathLines
				? mathLines.reduce((max, line) => Math.max(max, line.width), 0)
				: plainLines!.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0) * k;
			const screenH = lineCount * screenLineH;
			let drawCx = rm.cx;
			let drawCy = rm.cy;
			let sx = rm.cx * k + tx;
			let sy = rm.cy * k + ty;
			if (ambientDrift && w > padScreen * 2 && h > padScreen * 2) {
				const halfScreenW = screenW / 2;
				const halfScreenH = screenH / 2;
				const minSx = padScreen + halfScreenW;
				const maxSx = Math.max(minSx, w - padScreen - halfScreenW);
				const minSy = padScreen + halfScreenH;
				const maxSy = Math.max(minSy, h - padScreen - halfScreenH);
				sx = Math.min(Math.max(sx, minSx), maxSx);
				sy = Math.min(Math.max(sy, minSy), maxSy);
				if (sx < w * 0.44 && sy < h * 0.44) continue;
				drawCx = (sx - tx) / k;
				drawCy = (sy - ty) / k;
			}
			candidates.push({
				item: { rm, drawCx, drawCy },
				priority: rm.memberCount,
				cx: sx,
				cy: sy,
				width: screenW,
				height: screenH,
			});
		}

		const placedAll = placeNonOverlappingLabels(candidates, ambientDrift ? 28 : 14);
		const placed = ambientDrift ? placedAll.slice(0, 3) : placedAll;
		ctx.strokeStyle = rgbaFromHex(data.colors.board ?? "#1a1917", isPaper ? 0.90 : 0.72);
		ctx.lineWidth = (isPaper ? 4.2 : 3.2) / k;
		ctx.lineJoin = "round";
		const worldFontPx = screenPx / k;
		for (const entry of placed) {
			const { rm, drawCx, drawCy } = entry.item;
			ctx.fillStyle = `hsla(${rm.hue}, 55%, ${data.colors.clusterLightness.label}%, 0.94)`;
			if (rm.mathLines && rm.mathLines.length > 0) {
				ctx.textAlign = "left";
				const firstOffset = (-(rm.mathLines.length - 1) / 2) * lineH;
				let activeFont = "";
				for (let i = 0; i < rm.mathLines.length; i++) {
					const line = rm.mathLines[i]!;
					const ly = drawCy + firstOffset + i * lineH;
					let cursorX = drawCx - line.width / (2 * k);
					for (const run of line.runs) {
						const nextFont = canvasFontForRun(run, LABEL_WEIGHT, worldFontPx, data.fontFamily);
						if (nextFont !== activeFont) {
							ctx.font = nextFont;
							activeFont = nextFont;
						}
						const yOffset =
							run.script === "sub"
								? worldFontPx * 0.24
								: run.script === "sup"
									? -worldFontPx * 0.22
									: 0;
						ctx.strokeText(run.text, cursorX, ly + yOffset);
						ctx.fillText(run.text, cursorX, ly + yOffset);
						cursorX += ctx.measureText(run.text).width;
					}
				}
			} else if (rm.lines) {
				ctx.textAlign = "center";
				ctx.font = `${LABEL_WEIGHT} ${worldFontPx}px ${data.fontFamily}`;
				const firstOffset = (-(rm.lines.length - 1) / 2) * lineH;
				for (let i = 0; i < rm.lines.length; i++) {
					const ly = drawCy + firstOffset + i * lineH;
					ctx.strokeText(rm.lines[i]!, drawCx, ly);
					ctx.fillText(rm.lines[i]!, drawCx, ly);
				}
			}
		}
		ctx.restore();
	}
}
