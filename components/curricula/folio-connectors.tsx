"use client";

import { memo, useEffect, useMemo, useState, type RefObject } from "react";
import {
	computeTransitiveReduction,
	isUnitCompletedStatus,
	type CurriculumUnit,
	type StepLineage,
} from "@/src/core";

export interface FolioChapterConnectorsProps {
	/** Chapter body container ref (`position: relative`) wrapping the chapter's tiers & step cards. */
	containerRef: RefObject<HTMLDivElement | null>;
	/** All unit IDs belonging to this chapter. */
	chapterUnitIds: readonly string[];
	/** Full curriculum units (transitive reduction accounts for cross-chapter paths accurately). */
	allUnits: readonly CurriculumUnit[];
	/** Pre-computed transitive reduction map (optional; computed locally if omitted). */
	reducedPrereqs?: ReadonlyMap<string, readonly string[]>;
	/** Active ego-graph lineage from hover/focus/select, or null at rest. */
	lineage: StepLineage | null;
	/** Triggers clean re-measurement when chapter opens, sheet toggles, or layout changes. */
	layoutKey: string;
}

export interface IntraChapterEdge {
	readonly id: string;
	readonly fromId: string;
	readonly toId: string;
	readonly bothCompleted: boolean;
}

interface MeasuredBezier {
	readonly edge: IntraChapterEdge;
	readonly pathD: string;
	readonly arrowD: string;
}

/**
 * Pure helper computing minimal intra-chapter prerequisite edges using
 * `computeTransitiveReduction` (pure core graph math, zero external graph libs).
 */
export function computeIntraChapterEdges(
	chapterUnitIds: readonly string[],
	allUnits: readonly CurriculumUnit[],
	reducedPrereqs?: ReadonlyMap<string, readonly string[]>,
): readonly IntraChapterEdge[] {
	const localSet = new Set(chapterUnitIds);
	if (localSet.size < 2) return [];
	const reduced = reducedPrereqs ?? computeTransitiveReduction(allUnits);
	const unitById = new Map(allUnits.map((u) => [u.id, u]));
	const edges: IntraChapterEdge[] = [];
	for (const toId of chapterUnitIds) {
		const prereqs = reduced.get(toId) ?? [];
		for (const fromId of prereqs) {
			if (!localSet.has(fromId) || fromId === toId) continue;
			const fromUnit = unitById.get(fromId);
			const toUnit = unitById.get(toId);
			edges.push({
				id: `${fromId}->${toId}`,
				fromId,
				toId,
				bothCompleted: Boolean(
					fromUnit &&
						toUnit &&
						isUnitCompletedStatus(fromUnit.status) &&
						isUnitCompletedStatus(toUnit.status),
				),
			});
		}
	}
	return edges;
}

function spreadOffset(index: number, count: number, cardWidth: number): number {
	if (count <= 1) return 0;
	const maxSpread = Math.min(28, cardWidth * 0.14);
	const t = index / (count - 1) - 0.5;
	return t * 2 * maxSpread;
}

/**
 * Pure-SVG `ResizeObserver`-measured cubic Bezier prerequisite connectors for Study Folio.
 * Pure DOM geometry behind CSS grid tiers — zero external layout or camera libraries.
 */
export const FolioChapterConnectors = memo(function FolioChapterConnectors({
	containerRef,
	chapterUnitIds,
	allUnits,
	reducedPrereqs,
	lineage,
	layoutKey,
}: FolioChapterConnectorsProps) {
	const edges = useMemo(
		() => computeIntraChapterEdges(chapterUnitIds, allUnits, reducedPrereqs),
		[chapterUnitIds, allUnits, reducedPrereqs],
	);

	const [measured, setMeasured] = useState<readonly MeasuredBezier[]>([]);

	useEffect(() => {
		const container = containerRef.current;
		if (!container || edges.length === 0) {
			setMeasured([]);
			return;
		}

		let rafId: number | null = null;

		const compute = () => {
			rafId = null;
			const el = containerRef.current;
			if (!el) return;
			const cRect = el.getBoundingClientRect();
			if (cRect.width <= 0 || cRect.height <= 0) {
				setMeasured([]);
				return;
			}

			const cardRects = new Map<string, { x: number; y: number; w: number; h: number }>();
			const nodes = el.querySelectorAll<HTMLElement>("[data-atlas-step-id]");
			nodes.forEach((node) => {
				const id = node.getAttribute("data-atlas-step-id");
				if (!id) return;
				const r = node.getBoundingClientRect();
				cardRects.set(id, {
					x: r.left - cRect.left,
					y: r.top - cRect.top,
					w: r.width,
					h: r.height,
				});
			});

			const outgoing = new Map<string, IntraChapterEdge[]>();
			const incoming = new Map<string, IntraChapterEdge[]>();
			for (const edge of edges) {
				if (!cardRects.has(edge.fromId) || !cardRects.has(edge.toId)) continue;
				const outList = outgoing.get(edge.fromId) ?? [];
				outList.push(edge);
				outgoing.set(edge.fromId, outList);
				const inList = incoming.get(edge.toId) ?? [];
				inList.push(edge);
				incoming.set(edge.toId, inList);
			}

			for (const list of outgoing.values()) {
				list.sort((a, b) => {
					const ra = cardRects.get(a.toId)!;
					const rb = cardRects.get(b.toId)!;
					return ra.x + ra.w / 2 - (rb.x + rb.w / 2);
				});
			}
			for (const list of incoming.values()) {
				list.sort((a, b) => {
					const ra = cardRects.get(a.fromId)!;
					const rb = cardRects.get(b.fromId)!;
					return ra.x + ra.w / 2 - (rb.x + rb.w / 2);
				});
			}

			const next: MeasuredBezier[] = [];
			for (const edge of edges) {
				const from = cardRects.get(edge.fromId);
				const to = cardRects.get(edge.toId);
				if (!from || !to) continue;

				const outList = outgoing.get(edge.fromId) ?? [edge];
				const inList = incoming.get(edge.toId) ?? [edge];
				const outIdx = Math.max(0, outList.indexOf(edge));
				const inIdx = Math.max(0, inList.indexOf(edge));

				const x1 = from.x + from.w / 2 + spreadOffset(outIdx, outList.length, from.w);
				const y1 = from.y + from.h;
				const x2 = to.x + to.w / 2 + spreadOffset(inIdx, inList.length, to.w);
				const y2 = to.y;

				if (y2 <= y1 + 2) continue;
				const dy = Math.max(16, y2 - y1);
				const cOffset = Math.min(dy * 0.5, 42);
				const tipY = y2 - 1;
				const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + cOffset).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - cOffset).toFixed(1)}, ${x2.toFixed(1)} ${tipY.toFixed(1)}`;
				const arrowD = `M ${(x2 - 4).toFixed(1)} ${(tipY - 5).toFixed(1)} L ${x2.toFixed(1)} ${tipY.toFixed(1)} L ${(x2 + 4).toFixed(1)} ${(tipY - 5).toFixed(1)}`;
				next.push({ edge, pathD, arrowD });
			}
			setMeasured(next);
		};

		const schedule = () => {
			if (typeof requestAnimationFrame !== "function") {
				compute();
				return;
			}
			if (rafId !== null) return;
			rafId = requestAnimationFrame(compute);
		};

		schedule();
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
		if (ro) {
			ro.observe(container);
			container.querySelectorAll<HTMLElement>("[data-atlas-step-id]").forEach((node) => ro.observe(node));
		}
		return () => {
			if (rafId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
			ro?.disconnect();
		};
	}, [containerRef, edges, layoutKey]);

	if (measured.length === 0) return null;

	return (
		<svg
			aria-hidden="true"
			data-testid="folio-connectors-svg"
			className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
		>
			{measured.map(({ edge, pathD, arrowD }) => {
				let stroke = edge.bothCompleted
					? "var(--curr-solid, var(--tick))"
					: "var(--line-strong)";
				let strokeOpacity = edge.bothCompleted ? 0.48 : 0.34;
				let strokeWidth = 1.35;
				let relation = "rest";

				if (lineage) {
					if (edge.toId === lineage.focusedId) {
						stroke = "var(--curr-prereq, var(--chalk-soft))";
						strokeOpacity = 0.9;
						strokeWidth = 1.9;
						relation = "prereq";
					} else if (edge.fromId === lineage.focusedId) {
						stroke = "var(--curr-unlock, var(--ink))";
						strokeOpacity = 0.92;
						strokeWidth = 1.9;
						relation = "unlock";
					} else if (
						(lineage.ancestorIds.has(edge.fromId) || lineage.directPrereqIds.has(edge.fromId)) &&
						(lineage.ancestorIds.has(edge.toId) || lineage.directPrereqIds.has(edge.toId))
					) {
						strokeOpacity = 0.45;
						strokeWidth = 1.4;
						relation = "ancestor";
					} else {
						strokeOpacity = 0.12;
						strokeWidth = 1.2;
						relation = "unrelated";
					}
				}

				return (
					<g
						key={edge.id}
						data-edge-id={edge.id}
						data-edge-relation={relation}
					>
						<path
							d={pathD}
							fill="none"
							stroke={stroke}
							strokeOpacity={strokeOpacity}
							strokeWidth={strokeWidth}
							strokeLinecap="round"
							className="transition-[stroke-opacity,stroke] duration-[var(--lh-dur-micro)] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none"
						/>
						<path
							d={arrowD}
							fill="none"
							stroke={stroke}
							strokeOpacity={strokeOpacity}
							strokeWidth={1.5}
							strokeLinecap="round"
							strokeLinejoin="round"
							className="transition-[stroke-opacity,stroke] duration-[var(--lh-dur-micro)] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none"
						/>
					</g>
				);
			})}
		</svg>
	);
});
