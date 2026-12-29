"use client";

/**
 * THE PLAN SLOT (REVAMP-SPEC F3 → item 5, interactive sketchbook upgrade).
 *
 * Delegates directly to `computePlanPosition()` (`src/core/plan-position.ts`)
 * via `resolvePlanPosition()` so 5-state SSR-tail parity (`INV-06`), monotonic
 * backfill cursor (`Obs. #9`), and `Plan complete · N/N` stay 100% unified.
 */

import { useMemo, useState } from "react";
import { AlertCircleIcon, ChevronRightIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import {
	resolvePlanPosition,
	type LayoutNode,
	type PlanFallbackSeed,
	type PlanSteerAvailability,
	type PopupMessage,
} from "@/components/plan-model";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import type { LhMessage, PlanNodeCheckState, PlanNodeStatus } from "@/src/core";

export interface PlanCornerModel {
	established: LayoutNode[];
	visited: LayoutNode[];
	current: LayoutNode | null;
	currentIndex: number | null;
	upcoming: LayoutNode[];
	total: number;
	complete: boolean;
	nodeStates: Readonly<Record<string, PlanNodeCheckState>>;
	hasPendingQuestion: boolean;
}

/** Pure topological model for the corner plan and narrow one-line slot (`INV-06`, `Obs. #9`). */
export function planCornerModel(
	messages: readonly PopupMessage[],
	planFallback?: PlanFallbackSeed | null,
	nativeMessages?: readonly LhMessage[],
): PlanCornerModel | null {
	const resolved = resolvePlanPosition(messages, planFallback, nativeMessages);
	if (!resolved) return null;
	const { position } = resolved;
	const established: LayoutNode[] = [];
	const visited: LayoutNode[] = [];
	const upcoming: LayoutNode[] = [];
	let current: LayoutNode | null = null;
	let currentIndex: number | null = null;

	for (let i = 0; i < position.orderedNodes.length; i++) {
		const node = position.orderedNodes[i]!;
		if (position.current === node.id && current === null) {
			current = node;
			currentIndex = i + 1;
		} else if (position.visited.has(node.id)) {
			visited.push(node);
		} else if (position.established.has(node.id)) {
			established.push(node);
		} else {
			upcoming.push(node);
		}
	}

	return {
		established,
		visited,
		current,
		currentIndex,
		upcoming,
		total: position.total,
		complete: position.complete,
		nodeStates: position.nodeStates,
		hasPendingQuestion: position.hasPendingQuestion,
	};
}

/** Narrow (<1180px) one-line plan summary for below the lesson title. */
export function PlanOneLine({
	messages,
	nativeMessages,
	planFallback,
	onOpen,
	className,
}: {
	messages: readonly PopupMessage[];
	nativeMessages?: readonly LhMessage[];
	planFallback?: PlanFallbackSeed | null;
	onOpen?: () => void;
	className?: string;
}) {
	const model = useMemo(
		() => planCornerModel(messages, planFallback, nativeMessages),
		[messages, planFallback, nativeMessages],
	);
	if (!model) return null;
	const inner = (
		<span className="inline-flex min-w-0 max-w-full items-center gap-2 font-ui text-sm text-[var(--dust)]">
			<TeacherMark kind={model.complete ? "plan-visited" : "plan-current"} size="sm" />
			<span className="truncate">
				{model.complete ? (
					<span className="font-medium tabular-nums text-[var(--chalk)]">
						{VOICE.plan.completeCount(model.total)}
					</span>
				) : model.current && model.currentIndex !== null ? (
					<>
						{VOICE.plan.stepOf(model.currentIndex, model.total)} ·{" "}
						<b className="font-semibold text-[var(--ink)]">
							<ClassroomText variant="inline">{model.current.title}</ClassroomText>
						</b>
					</>
				) : (
					VOICE.plan.title
				)}
			</span>
		</span>
	);
	if (!onOpen) {
		return (
			<p data-testid="plan-one-line" className={cn("m-0", className)}>
				{inner}
			</p>
		);
	}
	return (
		<button
			type="button"
			data-testid="plan-one-line"
			aria-label={VOICE.plan.openFull}
			onClick={onOpen}
			className={cn(
				"inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-md text-left transition-colors hover:text-[var(--chalk)]",
				className,
			)}
		>
			{inner}
		</button>
	);
}

/** Right-corner plan rail (≥1180px), or embedded inside `CompanionSidebar`. Renders nothing until a plan exists. */
export function PlanSlot({
	messages,
	nativeMessages,
	planFallback,
	onOpen,
	onJumpToStep,
	onSteerStep,
	steerAvailability,
	sketchingIds,
	alwaysVisible = false,
	embedded = false,
	className,
}: {
	messages: readonly PopupMessage[];
	nativeMessages?: readonly LhMessage[];
	planFallback?: PlanFallbackSeed | null;
	onOpen?: () => void;
	onJumpToStep?: (nodeId: string) => void;
	onSteerStep?: (node: LayoutNode, status: PlanNodeStatus) => void;
	steerAvailability?: PlanSteerAvailability;
	/** Optional step ids that currently have an image/demo sketching job running. */
	sketchingIds?: ReadonlySet<string>;
	/** Always display even below 1180px (used in `/dev/showcase` preview). */
	alwaysVisible?: boolean;
	/** Omit outer `<aside>` width/border/title when hosted inside `CompanionSidebar`. */
	embedded?: boolean;
	className?: string;
}) {
	const model = useMemo(
		() => planCornerModel(messages, planFallback, nativeMessages),
		[messages, planFallback, nativeMessages],
	);
	const [establishedExpanded, setEstablishedExpanded] = useState(false);
	const [visitedExpanded, setVisitedExpanded] = useState(false);
	const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

	if (!model) return null;

	const { established, visited, current, upcoming, complete, nodeStates, total } = model;
	const collapseEstablished = established.length >= 3;
	const collapseVisited = visited.length >= 3;
	const rowCount =
		(collapseEstablished ? 1 : established.length) +
		(collapseVisited ? 1 : visited.length) +
		(current ? 1 : 0) +
		upcoming.length;
	const hasActions = Boolean(onJumpToStep || onSteerStep);
	const steerAllowed = steerAvailability?.allowed ?? true;
	const steerDisabledReason =
		steerAvailability && !steerAvailability.allowed ? steerAvailability.reason : null;

	const renderCheckIndicator = (nodeId: string, isCurrent: boolean) => {
		const checkState = nodeStates[nodeId];
		if (checkState === "gap") {
			return (
				<span
					data-plan-node-check="gap"
					className="mt-0.5 inline-flex items-center gap-1 font-ui text-xs font-normal text-[var(--curr-revisit,var(--caution))]"
				>
					<AlertCircleIcon aria-hidden="true" className="size-3 shrink-0" />
					<span>{VOICE.plan.gapCheck}</span>
				</span>
			);
		}
		if (checkState === "pending" && !isCurrent) {
			return (
				<span
					data-plan-node-check="pending"
					className="mt-0.5 block font-ui text-xs font-normal text-[var(--dust)]"
				>
					{VOICE.plan.pendingCheck}
				</span>
			);
		}
		return null;
	};

	const renderActions = (node: LayoutNode, status: PlanNodeStatus) => {
		if (!hasActions) return null;
		const isSelected = selectedStepId === node.id;
		return (
			<DisclosureMotion open={isSelected} unmountWhenClosed>
				<div
					data-testid="plan-slot-step-actions"
					className="mt-1.5 flex flex-wrap items-center gap-1.5"
				>
					{status === "established" && onSteerStep && (
						<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
							<span className="inline-flex">
								<Button
									type="button"
									size="xs"
									variant={steerAllowed ? "ink" : "quiet"}
									disabled={!steerAllowed}
									onClick={() => {
										if (!steerAllowed) return;
										onSteerStep(node, status);
										setSelectedStepId(null);
									}}
								>
									{VOICE.plan.reviewFoundation}
								</Button>
							</span>
						</Hint>
					)}
					{status === "visited" && onJumpToStep && (
						<Button
							type="button"
							size="xs"
							variant={!steerAllowed || !onSteerStep ? "ink" : "quiet"}
							onClick={() => {
								onJumpToStep(node.id);
								setSelectedStepId(null);
							}}
						>
							{VOICE.plan.jumpToPart}
						</Button>
					)}
					{status === "visited" && onSteerStep && (
						<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
							<span className="inline-flex">
								<Button
									type="button"
									size="xs"
									variant={steerAllowed ? "ink" : "quiet"}
									disabled={!steerAllowed}
									onClick={() => {
										if (!steerAllowed) return;
										onSteerStep(node, status);
										setSelectedStepId(null);
									}}
								>
									{VOICE.plan.revisitStep}
								</Button>
							</span>
						</Hint>
					)}
					{status === "current" && onJumpToStep && (
						<Button
							type="button"
							size="xs"
							variant="ink"
							onClick={() => {
								onJumpToStep(node.id);
								setSelectedStepId(null);
							}}
						>
							{VOICE.plan.jumpToPart}
						</Button>
					)}
					{status === "upcoming" && onSteerStep && (
						<Hint label={steerDisabledReason ?? ""} disabled={steerAllowed || !steerDisabledReason} side="top">
							<span className="inline-flex">
								<Button
									type="button"
									size="xs"
									variant={steerAllowed ? "ink" : "quiet"}
									disabled={!steerAllowed}
									onClick={() => {
										if (!steerAllowed) return;
										onSteerStep(node, status);
										setSelectedStepId(null);
									}}
								>
									{VOICE.plan.moveAheadStep}
								</Button>
							</span>
						</Hint>
					)}
					{!steerAllowed &&
						steerDisabledReason &&
						(status === "established" || status === "visited" || status === "upcoming") &&
						onSteerStep && (
							<p data-testid="plan-slot-steer-blocked" className="m-0 w-full font-ui text-xs text-[var(--dust)]">
								{steerDisabledReason}
							</p>
						)}
				</div>
			</DisclosureMotion>
		);
	};

	const completeHeader = complete ? (
		<div
			data-testid="plan-slot-complete-header"
			className="mb-3 flex items-center gap-2 border-b border-[var(--line)] pb-2.5 font-ui text-xs font-medium text-[var(--chalk)]"
		>
			<TeacherMark kind="plan-visited" size="sm" />
			<span className="tabular-nums">{VOICE.plan.completeCount(total)}</span>
		</div>
	) : null;

	const list = (
		<ol className="relative m-0 list-none p-0">
			{rowCount > 1 && (
				<span
					aria-hidden="true"
					className="pointer-events-none absolute bottom-3.5 left-[10px] top-3.5 border-l-[1.5px] border-dashed border-[var(--line-strong)] opacity-70"
				/>
			)}

			{established.length > 0 &&
				(collapseEstablished ? (
					<li
						data-plan-row="established"
						className="relative flex items-start gap-3.5 py-[7px] font-ui text-sm leading-[1.4] text-[var(--dust)]"
					>
						<span
							className={cn(
								"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
								embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
							)}
						>
							<TeacherMark kind="plan-established" size="lg" />
						</span>
						<div className="min-w-0 flex-1">
							<button
								type="button"
								data-testid="plan-established-toggle"
								aria-expanded={establishedExpanded}
								onClick={() => setEstablishedExpanded((v) => !v)}
								className="group flex w-full cursor-pointer items-start justify-between gap-2 rounded-md border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--chalk)]"
							>
								<span className="min-w-0">
									<span className="block">{VOICE.plan.establishedBehind(established.length)}</span>
									<span className="mt-0.5 block lh-aside text-xs">
										<ClassroomText variant="inline">
											{VOICE.plan.visitedRange(established[0]!.title, established[established.length - 1]!.title)}
										</ClassroomText>
									</span>
								</span>
								<ChevronRightIcon
									aria-hidden="true"
									className={cn(
										"mt-0.5 size-3.5 shrink-0 text-[var(--dust-faint)] group-hover:text-[var(--chalk)]",
										DISCLOSURE_CHEVRON_CLASS,
										establishedExpanded && "rotate-90",
									)}
								/>
							</button>
							<DisclosureMotion open={establishedExpanded} unmountWhenClosed>
								<ul className="m-0 mt-2 list-none space-y-1.5 border-l border-[var(--line)] pl-3">
									{established.map((node) => (
										<li key={node.id} data-plan-established-item={node.id}>
											{onSteerStep ? (
												<button
													type="button"
													onClick={() => setSelectedStepId((cur) => (cur === node.id ? null : node.id))}
													className={cn(
														"block w-full cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-1 text-left font-ui text-sm leading-[1.4] transition-colors",
														selectedStepId === node.id
															? "bg-[var(--ink-wash)]/55 text-[var(--chalk)]"
															: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)]",
													)}
												>
													<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
													<span className="mt-0.5 block font-ui text-xs text-[var(--dust-faint)]">{VOICE.plan.established}</span>
												</button>
											) : (
												<span className="block px-1.5 py-0.5 font-ui text-sm leading-[1.4] text-[var(--dust)]">
													<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
													<span className="mt-0.5 block font-ui text-xs text-[var(--dust-faint)]">{VOICE.plan.established}</span>
												</span>
											)}
											{renderActions(node, "established")}
										</li>
									))}
								</ul>
							</DisclosureMotion>
						</div>
					</li>
				) : (
					established.map((node) => (
						<li
							key={node.id}
							data-plan-row="established"
							data-plan-established-item={node.id}
							className="relative flex items-start gap-3.5 py-[7px] font-ui text-sm leading-[1.4] text-[var(--dust)]"
						>
							<span
								className={cn(
									"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
									embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
								)}
							>
								<TeacherMark kind="plan-established" size="lg" />
							</span>
							<div className="min-w-0 flex-1">
								{onSteerStep ? (
									<button
										type="button"
										onClick={() => setSelectedStepId((cur) => (cur === node.id ? null : node.id))}
										className={cn(
											"block w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--chalk)]",
											selectedStepId === node.id && "text-[var(--chalk)]",
										)}
									>
										<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
										<span className="mt-0.5 block font-ui text-xs text-[var(--dust-faint)]">{VOICE.plan.established}</span>
									</button>
								) : (
									<>
										<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
										<span className="mt-0.5 block font-ui text-xs text-[var(--dust-faint)]">{VOICE.plan.established}</span>
									</>
								)}
								{renderActions(node, "established")}
							</div>
						</li>
					))
				))}

			{visited.length > 0 &&
				(collapseVisited ? (
					<li
						data-plan-row="visited"
						className="relative flex items-start gap-3.5 py-[7px] font-ui text-sm leading-[1.4] text-[var(--dust)]"
					>
						<span
							className={cn(
								"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
								embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
							)}
						>
							<TeacherMark kind="plan-visited" size="lg" />
						</span>
						<div className="min-w-0 flex-1">
							<button
								type="button"
								data-testid="plan-visited-toggle"
								aria-expanded={visitedExpanded}
								onClick={() => setVisitedExpanded((v) => !v)}
								className="group flex w-full cursor-pointer items-start justify-between gap-2 rounded-md border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--chalk)]"
							>
								<span className="min-w-0">
									<span className="block">{VOICE.plan.behindUs(visited.length)}</span>
									<span className="mt-0.5 block lh-aside text-xs">
										<ClassroomText variant="inline">
											{VOICE.plan.visitedRange(visited[0]!.title, visited[visited.length - 1]!.title)}
										</ClassroomText>
									</span>
								</span>
								<ChevronRightIcon
									aria-hidden="true"
									className={cn(
										"mt-0.5 size-3.5 shrink-0 text-[var(--dust-faint)] group-hover:text-[var(--chalk)]",
										DISCLOSURE_CHEVRON_CLASS,
										visitedExpanded && "rotate-90",
									)}
								/>
							</button>
							<DisclosureMotion open={visitedExpanded} unmountWhenClosed>
								<ul className="m-0 mt-2 list-none space-y-1.5 border-l border-[var(--line)] pl-3">
									{visited.map((node) => (
										<li key={node.id} data-plan-visited-item={node.id}>
											{hasActions ? (
												<button
													type="button"
													onClick={() => setSelectedStepId((cur) => (cur === node.id ? null : node.id))}
													className={cn(
														"block w-full cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-1 text-left font-ui text-sm leading-[1.4] transition-colors",
														selectedStepId === node.id
															? "bg-[var(--ink-wash)]/55 text-[var(--chalk)]"
															: "text-[var(--chalk-soft)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)]",
													)}
												>
													<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
													{renderCheckIndicator(node.id, false)}
												</button>
											) : (
												<span className="block px-1.5 py-0.5 font-ui text-sm leading-[1.4] text-[var(--chalk-soft)]">
													<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
													{renderCheckIndicator(node.id, false)}
												</span>
											)}
											{renderActions(node, "visited")}
										</li>
									))}
								</ul>
							</DisclosureMotion>
						</div>
					</li>
				) : (
					visited.map((node) => (
						<li
							key={node.id}
							data-plan-row="visited"
							data-plan-visited-item={node.id}
							className="relative flex items-start gap-3.5 py-[7px] font-ui text-sm leading-[1.4] text-[var(--chalk-soft)]"
						>
							<span
								className={cn(
									"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
									embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
								)}
							>
								<TeacherMark kind="plan-visited" size="lg" />
							</span>
							<div className="min-w-0 flex-1">
								{hasActions ? (
									<button
										type="button"
										onClick={() => setSelectedStepId((cur) => (cur === node.id ? null : node.id))}
										className={cn(
											"block w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--chalk)]",
											selectedStepId === node.id && "text-[var(--chalk)]",
										)}
									>
										<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
										{renderCheckIndicator(node.id, false)}
									</button>
								) : (
									<span className="block">
										<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
										{renderCheckIndicator(node.id, false)}
									</span>
								)}
								{renderActions(node, "visited")}
							</div>
						</li>
					))
				))}

			{current && (
				<li
					data-plan-row="current"
					aria-current="step"
					className="relative flex items-start gap-3.5 py-[7px] font-ui text-[length:var(--lh-ui-group)] font-semibold leading-[1.4] text-[var(--ink)]"
				>
					<span
						className={cn(
							"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
							embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
						)}
					>
						<TeacherMark kind="plan-current" size="lg" />
					</span>
					<div className="min-w-0 flex-1">
						{hasActions && onJumpToStep ? (
							<button
								type="button"
								onClick={() => setSelectedStepId((cur) => (cur === current.id ? null : current.id))}
								className="block w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left font-semibold text-[var(--ink)] transition-opacity hover:opacity-85"
							>
								<span className="block"><ClassroomText variant="inline">{current.title}</ClassroomText></span>
								<span className="mt-0.5 block lh-aside text-xs font-normal">
									{VOICE.plan.youAreHere}
								</span>
								{renderCheckIndicator(current.id, true)}
							</button>
						) : (
							<>
								<span className="block"><ClassroomText variant="inline">{current.title}</ClassroomText></span>
								<span className="mt-0.5 block lh-aside text-xs font-normal">
									{VOICE.plan.youAreHere}
								</span>
								{renderCheckIndicator(current.id, true)}
							</>
						)}
						{renderActions(current, "current")}
					</div>
				</li>
			)}

			{upcoming.map((node) => (
				<li
					key={node.id}
					data-plan-row="upcoming"
					className="relative flex items-start gap-3.5 py-[7px] font-ui text-sm leading-[1.4] text-[var(--dust-faint)]"
				>
					<span
						className={cn(
							"relative z-[1] flex size-[22px] shrink-0 items-center justify-center",
							embedded ? "bg-[var(--board-raised)]" : "bg-[var(--board)]",
						)}
					>
						<TeacherMark kind="plan-upcoming" size="lg" />
					</span>
					<div className="min-w-0 flex-1">
						{hasActions && onSteerStep ? (
							<button
								type="button"
								onClick={() => setSelectedStepId((cur) => (cur === node.id ? null : node.id))}
								className={cn(
									"block w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left transition-colors hover:text-[var(--chalk)]",
									selectedStepId === node.id && "text-[var(--chalk)]",
								)}
							>
								<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
								{sketchingIds?.has(node.id) && (
									<span className="mt-0.5 block lh-aside text-xs">
										{VOICE.plan.sketching}
									</span>
								)}
							</button>
						) : (
							<>
								<span className="block"><ClassroomText variant="inline">{node.title}</ClassroomText></span>
								{sketchingIds?.has(node.id) && (
									<span className="mt-0.5 block lh-aside text-xs">
										{VOICE.plan.sketching}
									</span>
								)}
							</>
						)}
						{renderActions(node, "upcoming")}
					</div>
				</li>
			))}
		</ol>
	);

	if (embedded) {
		return (
			<div data-testid="plan-slot" className={cn("min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-4", className)}>
				{completeHeader}
				{list}
			</div>
		);
	}

	return (
		<aside
			aria-label={VOICE.plan.title}
			data-testid="plan-slot"
			className={cn(
				"w-[292px] shrink-0 overflow-y-auto px-6 pb-8 pt-6",
				!alwaysVisible && "hidden min-[1180px]:block",
				className,
			)}
		>
			{onOpen ? (
				<button
					type="button"
					onClick={onOpen}
					aria-label={VOICE.plan.openFull}
					className="group mb-3 inline-flex cursor-pointer items-baseline gap-2 border-0 bg-transparent p-0 text-left lh-aside font-medium text-[var(--chalk-soft)] transition-colors hover:text-[var(--chalk)]"
				>
					<span>{VOICE.plan.title}</span>
					<span className="font-ui text-xs not-italic text-[var(--dust)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
						Full map
					</span>
				</button>
			) : (
				<h2 className="mb-3 lh-aside font-medium text-[var(--chalk-soft)]">
					{VOICE.plan.title}
				</h2>
			)}

			{completeHeader}
			{list}
		</aside>
	);
}
