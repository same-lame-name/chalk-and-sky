"use client";

import { VOICE } from "@/components/teacher-voice";
import { useCallback, useMemo, useState } from "react";
import { XIcon } from "lucide-react";
import { SketchMap, computeSketchLayout, type SketchMapExtent } from "@/components/platform/sketch-map";
import { PlanBlock } from "@/components/plan-block-trigger";
import {
	latestTree,
	mergePlanStatuses,
	planExists,
	resolvePlanPosition,
	topoFor,
	type LayoutNode,
	type PlanFallbackSeed,
	type PlanSteerAvailability,
	type PopupMessage,
} from "@/components/plan-model";
import type { LhMessage, PlanNodeStatus, SketchMapEdge, SketchMapNode } from "@/src/core";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { TeacherMark } from "@/components/teacher-mark";
import { ClassroomText } from "@/components/classroom-text";
import { AssetFocusStage } from "@/components/platform/asset-focus-stage";

export {
	PlanBlock,
	latestTree,
	mergePlanStatuses,
	planExists,
	topoFor,
	type LayoutNode,
	type PlanFallbackSeed,
	type PlanSteerAvailability,
	type PopupMessage,
};

/** SVG-unit padding around the layout extent so strokes never clip. */
export const GRAPH_PAD = 8;
/** Clearance padding for focus/popup views. */
export const GLOW_REACH = 23;
/** Maximum scale cap so plan node labels never exceed reading prose size. */
export const TEXT_CAP_SCALE = 16 / 12.5;

/**
 * Plan diagram skin: delegates to the reusable sketchbook `<SketchMap />` renderer.
 */
export function PlanDiagram({
	nodes,
	edges,
	statusOf,
	viewBoxOverride,
	pad: padUnits,
	textCapScale,
	naturalSize,
	monochrome,
	fill,
	selectedNodeId,
	onNodeSelect,
	onExtentChange,
}: {
	nodes: readonly LayoutNode[];
	edges: ReadonlyArray<{ from: string; to: string }>;
	statusOf: (id: string) => PlanNodeStatus;
	glowId?: string | null;
	markerId?: string;
	viewBoxOverride?: string;
	pad?: number;
	textCapScale?: number;
	naturalSize?: boolean;
	monochrome?: boolean;
	fill?: boolean;
	selectedNodeId?: string | null;
	onNodeSelect?: (node: LayoutNode) => void;
	onExtentChange?: (extent: SketchMapExtent) => void;
}) {
	const sketchNodes: SketchMapNode[] = useMemo(
		() =>
			nodes.map((n) => ({
				id: n.id,
				label: n.title,
				emphasis: monochrome ? "neutral" : statusOf(n.id),
			})),
		[nodes, monochrome, statusOf],
	);

	const sketchEdges: SketchMapEdge[] = useMemo(
		() =>
			edges.map((e) => ({
				from: e.from,
				to: e.to,
				dim: !monochrome && (statusOf(e.from) === "upcoming" || statusOf(e.to) === "upcoming"),
			})),
		[edges, monochrome, statusOf],
	);

	return (
		<SketchMap
			nodes={sketchNodes}
			edges={sketchEdges}
			pad={padUnits}
			viewBoxOverride={viewBoxOverride}
			textCapScale={textCapScale}
			naturalSize={naturalSize}
			fill={fill}
			ariaLabel="Plan diagram"
			nodeTestIdPrefix="plan-node"
			nodeStatusOf={statusOf}
			selectedNodeId={selectedNodeId}
			onExtentChange={onExtentChange}
			onNodeSelect={
				onNodeSelect
					? (sn) => {
							const orig = nodes.find((n) => n.id === sn.id);
							onNodeSelect(orig ?? { id: sn.id, title: sn.label });
						}
					: undefined
			}
		/>
	);
}

const POPUP_PAD = GLOW_REACH;

/**
 * The full plan, live: delegates directly to `computePlanPosition()` via
 * `resolvePlanPosition()` (`Obs. #9`, `INV-06`) so SSR-tail parity, monotonic
 * backfill cursor, and `Plan complete · N/N` match `PlanSlot` identically.
 */
export function PlanPopup({
	messages,
	nativeMessages,
	planFallback,
	onClose,
	onJumpToStep,
	onSteerStep,
	steerAvailability,
}: {
	messages: readonly PopupMessage[];
	nativeMessages?: readonly LhMessage[];
	planFallback?: PlanFallbackSeed | null;
	onClose: () => void;
	onJumpToStep?: (nodeId: string) => void;
	onSteerStep?: (node: LayoutNode, status: PlanNodeStatus) => void;
	steerAvailability?: PlanSteerAvailability;
}) {
	const resolved = useMemo(
		() => resolvePlanPosition(messages, planFallback, nativeMessages),
		[messages, planFallback, nativeMessages],
	);
	const tree = resolved?.tree ?? null;
	const position = resolved?.position ?? null;

	const statusOf = useCallback(
		(id: string): PlanNodeStatus => {
			if (!position) return "upcoming";
			if (position.current === id) return "current";
			if (position.visited.has(id)) return "visited";
			if (position.established.has(id)) return "established";
			return "upcoming";
		},
		[position],
	);

	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const selectedNode = useMemo(
		() => (tree && selectedNodeId ? tree.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
		[tree, selectedNodeId],
	);

	const initialLayout = useMemo(
		() =>
			tree
				? computeSketchLayout(
						tree.nodes.map((n) => ({ id: n.id, label: n.title, emphasis: statusOf(n.id) })),
						tree.edges.map((e) => ({ from: e.from, to: e.to })),
					)
				: null,
		[tree, statusOf],
	);
	const [measuredExtent, setMeasuredExtent] = useState<SketchMapExtent | null>(null);
	const effectiveExtent = measuredExtent ?? initialLayout;
	const box = useMemo(
		() => (effectiveExtent ? { w: effectiveExtent.width + 2 * POPUP_PAD, h: effectiveExtent.height + 2 * POPUP_PAD } : { w: 0, h: 0 }),
		[effectiveExtent],
	);

	const selectedStatus = selectedNode ? statusOf(selectedNode.id) : null;
	const hasActions = Boolean(onJumpToStep || onSteerStep);
	const steerAllowed = steerAvailability?.allowed ?? true;
	const steerDisabledReason =
		steerAvailability && !steerAvailability.allowed ? steerAvailability.reason : null;

	return (
		<AssetFocusStage
			mode="pan-zoom"
			testId="plan-popup"
			ariaLabel="The full plan"
			closeTestId="plan-popup-close"
			fitLabel="Fit plan to screen"
			fitTestId="plan-popup-fit"
			title={VOICE.plan.title}
			headerMeta={
				<span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--dust)]" data-testid="plan-legend">
					{position?.complete ? (
						<span data-testid="plan-popup-complete" className="font-ui font-medium tabular-nums text-[var(--chalk)]">
							{VOICE.plan.completeCount(position.total)}
						</span>
					) : null}
					{tree?.nodes.some((n) => statusOf(n.id) === "established") && (
						<TeacherMark kind="plan-established" size="sm" word={<span className="font-normal text-[var(--dust)]">{VOICE.plan.established}</span>} />
					)}
					<TeacherMark kind="plan-visited" size="sm" word={<span className="font-normal text-[var(--dust)]">{VOICE.plan.visited}</span>} />
					<TeacherMark kind="plan-current" size="sm" word={<span className="font-normal text-[var(--dust)]">{VOICE.plan.current}</span>} />
					<TeacherMark kind="plan-upcoming" size="sm" word={<span className="font-normal text-[var(--dust)]">{VOICE.plan.upcoming}</span>} />
				</span>
			}
			hintText={hasActions ? "Click any step · drag to pan · scroll to zoom" : "Drag to pan · scroll to zoom"}
			lockPanAtFloor={false}
			dragIgnoreSelector="button, [data-testid='plan-step-popover'], [role='button']"
			onViewportClick={() => setSelectedNodeId(null)}
			viewportClassName="bg-[var(--board)]"
			viewportStyle={{
				backgroundImage:
					"radial-gradient(color-mix(in oklab, var(--line-strong) 12%, transparent) 1px, transparent 1px)",
				backgroundSize: "24px 24px",
			}}
			box={box}
			hasContent={Boolean(tree)}
			onClose={onClose}
			fallback={
				<div className="flex h-full items-center justify-center text-sm text-[var(--dust)]">
					No plan in this lesson yet.
				</div>
			}
			footer={
				selectedNode && selectedStatus && hasActions ? (
					<div
						data-testid="plan-step-popover"
						onClick={(e) => e.stopPropagation()}
						className="flex shrink-0 flex-wrap items-center justify-between gap-3"
					>
						<div className="min-w-0">
							<div className="lh-sketch text-sm font-medium text-[var(--chalk)]">
								<ClassroomText variant="inline">{selectedNode.title}</ClassroomText>
							</div>
							<div className="font-ui text-xs text-[var(--dust)]">
								{selectedStatus === "established"
									? VOICE.plan.establishedSubline
									: selectedStatus === "visited"
										? VOICE.plan.visited
										: selectedStatus === "current"
											? VOICE.plan.current
											: VOICE.plan.upcoming}
							</div>
							{!steerAllowed &&
								steerDisabledReason &&
								(selectedStatus === "established" || selectedStatus === "visited" || selectedStatus === "upcoming") &&
								onSteerStep && (
									<div data-testid="plan-steer-blocked-reason" className="mt-1 font-ui text-xs text-[var(--dust)]">
										{steerDisabledReason}
									</div>
								)}
						</div>
						<div className="flex shrink-0 items-center gap-1.5">
							{selectedStatus === "established" && onSteerStep && (
								<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
									<span className="inline-flex">
										<Button
											type="button"
											size="xs"
											variant={steerAllowed ? "ink" : "quiet"}
											disabled={!steerAllowed}
											onClick={() => {
												if (!steerAllowed) return;
												onSteerStep(selectedNode, selectedStatus);
												setSelectedNodeId(null);
											}}
										>
											{VOICE.plan.reviewFoundation}
										</Button>
									</span>
								</Hint>
							)}
							{selectedStatus === "visited" && onJumpToStep && (
								<Button
									type="button"
									size="xs"
									variant={!steerAllowed || !onSteerStep ? "ink" : "quiet"}
									onClick={() => {
										onJumpToStep(selectedNode.id);
										setSelectedNodeId(null);
									}}
								>
									{VOICE.plan.jumpToPart}
								</Button>
							)}
							{selectedStatus === "visited" && onSteerStep && (
								<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
									<span className="inline-flex">
										<Button
											type="button"
											size="xs"
											variant={steerAllowed ? "ink" : "quiet"}
											disabled={!steerAllowed}
											onClick={() => {
												if (!steerAllowed) return;
												onSteerStep(selectedNode, selectedStatus);
												setSelectedNodeId(null);
											}}
										>
											{VOICE.plan.revisitStep}
										</Button>
									</span>
								</Hint>
							)}
							{selectedStatus === "current" && onJumpToStep && (
								<Button
									type="button"
									size="xs"
									variant="ink"
									onClick={() => {
										onJumpToStep(selectedNode.id);
										setSelectedNodeId(null);
									}}
								>
									{VOICE.plan.jumpToPart}
								</Button>
							)}
							{selectedStatus === "upcoming" && onSteerStep && (
								<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
									<span className="inline-flex">
										<Button
											type="button"
											size="xs"
											variant={steerAllowed ? "ink" : "quiet"}
											disabled={!steerAllowed}
											onClick={() => {
												if (!steerAllowed) return;
												onSteerStep(selectedNode, selectedStatus);
												setSelectedNodeId(null);
											}}
										>
											{VOICE.plan.moveAheadStep}
										</Button>
									</span>
								</Hint>
							)}
							<button
								type="button"
								aria-label="Clear step selection"
								onClick={() => setSelectedNodeId(null)}
								className="cursor-pointer rounded-md p-1 text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
							>
								<XIcon className="size-3.5" />
							</button>
						</div>
					</div>
				) : null
			}
		>
			{tree && (
				<PlanDiagram
					nodes={tree.nodes}
					edges={tree.edges}
					statusOf={statusOf}
					pad={POPUP_PAD}
					naturalSize
					selectedNodeId={selectedNodeId}
					onExtentChange={setMeasuredExtent}
					onNodeSelect={
						hasActions
							? (node) => setSelectedNodeId((cur) => (cur === node.id ? null : node.id))
							: undefined
					}
				/>
			)}
		</AssetFocusStage>
	);
}
