"use client";

import {
	createContext,
	use,
	useCallback,
	useEffect,
	useEffectEvent,
	useId,
	useMemo,
	useRef,
	useState,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeftIcon, Minimize2Icon } from "lucide-react";
import { InteractionLayerOwner, useInteractionLayer, type CloseOutcome } from "@/components/interaction-layers";
import { CLIENT_PREF_KEYS, readClientPrefRaw, writeClientPrefRaw } from "@/components/platform/client-prefs";
import { findSurfaceBoundary, type SurfaceBoundary } from "@/components/plugin-surface-targets";
import { cn } from "@/lib/utils";
import type { PluginSurfaceTarget } from "@/src/core";

export type WorkbenchMobileTab = "problem" | "code";

export const DEFAULT_WORKBENCH_SPLIT_RATIO = 40;
export const MIN_WORKBENCH_SPLIT_RATIO = 25;
export const MAX_WORKBENCH_SPLIT_RATIO = 60;
const MIN_PROMPT_PANE_PX = 260;
const MIN_CODE_PANE_PX = 340;

/** Clamp desktop split percentage to safe bounds and per-pane pixel floors. */
export function clampWorkbenchSplitRatio(ratioPercent: number, containerWidthPx?: number): number {
	const safe = Number.isFinite(ratioPercent) ? ratioPercent : DEFAULT_WORKBENCH_SPLIT_RATIO;
	let minPct = MIN_WORKBENCH_SPLIT_RATIO;
	let maxPct = MAX_WORKBENCH_SPLIT_RATIO;
	if (
		typeof containerWidthPx === "number" &&
		Number.isFinite(containerWidthPx) &&
		containerWidthPx > MIN_PROMPT_PANE_PX + MIN_CODE_PANE_PX
	) {
		minPct = Math.max(MIN_WORKBENCH_SPLIT_RATIO, (MIN_PROMPT_PANE_PX / containerWidthPx) * 100);
		maxPct = Math.min(MAX_WORKBENCH_SPLIT_RATIO, ((containerWidthPx - MIN_CODE_PANE_PX) / containerWidthPx) * 100);
		if (minPct > maxPct) {
			minPct = MIN_WORKBENCH_SPLIT_RATIO;
			maxPct = MAX_WORKBENCH_SPLIT_RATIO;
		}
	}
	const clamped = Math.min(maxPct, Math.max(minPct, safe));
	return Math.round(clamped * 10) / 10;
}

function readStoredWorkbenchSplitRatio(): number {
	const raw = readClientPrefRaw(CLIENT_PREF_KEYS.workbenchSplitRatio);
	if (!raw) return DEFAULT_WORKBENCH_SPLIT_RATIO;
	const parsed = Number.parseFloat(raw);
	return Number.isFinite(parsed) ? clampWorkbenchSplitRatio(parsed) : DEFAULT_WORKBENCH_SPLIT_RATIO;
}

function writeStoredWorkbenchSplitRatio(ratio: number | null): void {
	writeClientPrefRaw(
		CLIENT_PREF_KEYS.workbenchSplitRatio,
		ratio === null ? null : String(clampWorkbenchSplitRatio(ratio)),
	);
}

export interface PluginWorkbenchState {
	readonly title: string;
	readonly framing: ReactNode;
	readonly hasDraft: boolean;
	readonly mobileTab: WorkbenchMobileTab;
	readonly splitRatio: number;
	readonly isResizing: boolean;
}

export interface PluginWorkbenchActions {
	readonly setMobileTab: (tab: WorkbenchMobileTab) => void;
	readonly backToBoard: () => void;
	readonly compact?: () => void;
	readonly startResize: (event: ReactPointerEvent<HTMLDivElement>) => void;
	readonly resetResize: () => void;
	readonly nudgeResize: (deltaPercent: number) => void;
}

export interface PluginWorkbenchMeta {
	readonly layerId: string;
	readonly layerOrder: number;
	readonly problemTabId: string;
	readonly codeTabId: string;
	readonly problemPanelId: string;
	readonly codePanelId: string;
}

export interface PluginWorkbenchContextValue {
	readonly state: PluginWorkbenchState;
	readonly actions: PluginWorkbenchActions;
	readonly meta: PluginWorkbenchMeta;
}

const PluginWorkbenchContext = createContext<PluginWorkbenchContextValue | null>(null);

function usePluginWorkbench(): PluginWorkbenchContextValue {
	const value = use(PluginWorkbenchContext);
	if (!value) throw new Error("PluginWorkbench subcomponents must be used inside <PluginWorkbench.Root>.");
	return value;
}

export interface PluginWorkbenchRootProps {
	open: boolean;
	surfaceTarget?: PluginSurfaceTarget;
	title: string;
	framing: ReactNode;
	hasDraft?: boolean;
	onBackToBoard: () => void;
	onCompact?: () => void;
	/** Optional focus override on open. When omitted, focuses the workbench frame calmly (never rushing cursor into the editor). */
	onInitialFocus?: () => void;
	children: ReactNode;
}

/**
 * Full-pane Split Coding Workbench portaled inside the room's `SurfaceRegion`
 * (`absolute inset-0` inside the main pane, keeping App Rail, Board Header, and
 * Right Companion live). Guards the portal mount before subscribing to
 * `interaction-layers` so isolated unit tests without `InteractionLayersProvider`
 * stay clean while live rooms get full view-layer stacking (Drawing Pad stacks
 * cleanly as layer 2, `freezeTranscript: true`, layered `Esc` returns cleanly).
 *
 * Scope Rule: shared by `PluginQuestionDock` and `PluginProblemDock` (`usage = 2`).
 */
function PluginWorkbenchRoot(props: PluginWorkbenchRootProps) {
	if (!props.open || !props.surfaceTarget) return null;
	const boundary = findSurfaceBoundary(props.surfaceTarget);
	const mountHost = boundary?.stack?.querySelector<HTMLElement>("[data-session-surface-mounts]") ?? null;
	if (!boundary || !mountHost) return null;
	return <PluginWorkbenchPortal {...props} boundary={boundary} mountHost={mountHost} />;
}

function PluginWorkbenchPortal({
	title,
	framing,
	hasDraft = false,
	onBackToBoard,
	onCompact,
	onInitialFocus,
	children,
	boundary,
	mountHost,
}: PluginWorkbenchRootProps & {
	boundary: SurfaceBoundary;
	mountHost: HTMLElement;
}) {
	const rootRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const gridRef = useRef<HTMLDivElement>(null);
	const portalRef = useRef<HTMLDivElement>(null);
	const layerId = useId();
	const problemTabId = useId();
	const codeTabId = useId();
	const problemPanelId = useId();
	const codePanelId = useId();
	// Narrow (<1024px) viewports open on the Problem statement first so learners read before switching to Code.
	const [mobileTab, setMobileTab] = useState<WorkbenchMobileTab>("problem");
	const [splitRatio, setSplitRatio] = useState<number>(() => readStoredWorkbenchSplitRatio());
	const [isResizing, setIsResizing] = useState(false);
	const splitRatioRef = useRef(splitRatio);
	splitRatioRef.current = splitRatio;
	const dragCleanupRef = useRef<(() => void) | null>(null);

	const handleBackToBoard = useEffectEvent(onBackToBoard);
	const handleInitialFocus = useEffectEvent(() => {
		if (onInitialFocus) onInitialFocus();
		else frameRef.current?.focus({ preventScroll: true });
	});

	const layer = useInteractionLayer({
		id: layerId,
		kind: "view",
		enabled: true,
		freezeTranscript: true,
		ownerId: boundary.controller.ownerOf(boundary.body)?.id ?? null,
		rootRef,
		portalRef,
		onClose: (): CloseOutcome => {
			handleBackToBoard();
			return "closed";
		},
	});

	// Focus the workbench frame calmly on open (Esc & scrolling work immediately without forcing cursor into code).
	useEffect(() => {
		if (!layer.isTop) return;
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			if (rootRef.current && active instanceof HTMLElement && rootRef.current.contains(active)) return;
			handleInitialFocus();
		});
		return () => cancelAnimationFrame(frame);
	}, [layer.isTop]);

	useEffect(() => () => {
		dragCleanupRef.current?.();
	}, []);

	const startResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || dragCleanupRef.current) return;
		const grid = gridRef.current;
		if (!grid) return;
		const rect = grid.getBoundingClientRect();
		if (rect.width <= 0) return;

		event.preventDefault();
		const targetEl = event.currentTarget;
		const pointerId = event.pointerId;
		try {
			targetEl.setPointerCapture?.(pointerId);
		} catch {
			/* ignore synthetic test events without active pointer */
		}

		const prevCursor = document.body.style.cursor;
		const prevUserSelect = document.body.style.userSelect;
		document.body.style.cursor = "col-resize";
		document.body.style.userSelect = "none";
		setIsResizing(true);

		let latestRatio = splitRatioRef.current;

		const updateFromClientX = (clientX: number) => {
			const liveRect = grid.getBoundingClientRect();
			const width = liveRect.width || rect.width;
			if (width <= 0) return;
			const rawPct = ((clientX - liveRect.left) / width) * 100;
			latestRatio = clampWorkbenchSplitRatio(rawPct, width);
			// Transient per-frame CSS variable write avoids React re-renders during drag.
			grid.style.setProperty("--workbench-left", `${latestRatio}%`);
		};

		const onMove = (moveEvent: PointerEvent) => {
			if (moveEvent.pointerId !== pointerId) return;
			updateFromClientX(moveEvent.clientX);
		};

		let cleaned = false;
		const finish = (commit: boolean) => {
			if (cleaned) return;
			cleaned = true;
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onCancel);
			window.removeEventListener("blur", onBlur);
			targetEl.removeEventListener("lostpointercapture", onLostCapture);
			try {
				if (targetEl.hasPointerCapture?.(pointerId)) targetEl.releasePointerCapture(pointerId);
			} catch {
				/* ignore */
			}
			document.body.style.cursor = prevCursor;
			document.body.style.userSelect = prevUserSelect;
			dragCleanupRef.current = null;
			setIsResizing(false);
			if (commit) {
				setSplitRatio(latestRatio);
				writeStoredWorkbenchSplitRatio(latestRatio);
			} else {
				grid.style.setProperty("--workbench-left", `${splitRatioRef.current}%`);
			}
		};

		const onUp = (upEvent: PointerEvent) => {
			if (upEvent.pointerId !== pointerId) return;
			finish(true);
		};
		const onCancel = (cancelEvent: PointerEvent) => {
			if (cancelEvent.pointerId !== pointerId) return;
			finish(false);
		};
		const onLostCapture = () => finish(true);
		const onBlur = () => finish(true);

		dragCleanupRef.current = () => finish(false);
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onCancel);
		window.addEventListener("blur", onBlur);
		targetEl.addEventListener("lostpointercapture", onLostCapture);
	}, []);

	const resetResize = useCallback(() => {
		setSplitRatio(DEFAULT_WORKBENCH_SPLIT_RATIO);
		gridRef.current?.style.setProperty("--workbench-left", `${DEFAULT_WORKBENCH_SPLIT_RATIO}%`);
		writeStoredWorkbenchSplitRatio(null);
	}, []);

	const nudgeResize = useCallback((deltaPercent: number) => {
		const width = gridRef.current?.getBoundingClientRect().width;
		const next = clampWorkbenchSplitRatio(splitRatioRef.current + deltaPercent, width && width > 0 ? width : undefined);
		setSplitRatio(next);
		gridRef.current?.style.setProperty("--workbench-left", `${next}%`);
		writeStoredWorkbenchSplitRatio(next);
	}, []);

	const contextValue = useMemo<PluginWorkbenchContextValue>(
		() => ({
			state: { title, framing, hasDraft, mobileTab, splitRatio, isResizing },
			actions: {
				setMobileTab,
				backToBoard: onBackToBoard,
				compact: onCompact,
				startResize,
				resetResize,
				nudgeResize,
			},
			meta: {
				layerId,
				layerOrder: layer.order,
				problemTabId,
				codeTabId,
				problemPanelId,
				codePanelId,
			},
		}),
		[
			title,
			framing,
			hasDraft,
			mobileTab,
			splitRatio,
			isResizing,
			onBackToBoard,
			onCompact,
			startResize,
			resetResize,
			nudgeResize,
			layerId,
			layer.order,
			problemTabId,
			codeTabId,
			problemPanelId,
			codePanelId,
		],
	);

	return createPortal(
		<InteractionLayerOwner value={layer.id}>
			<PluginWorkbenchContext value={contextValue}>
				<div
					ref={rootRef}
					data-plugin-session-surface=""
					data-testid="plugin-workbench-surface"
					data-interaction-layer={layer.id}
					role="region"
					aria-label={title}
					style={{ display: "contents" }}
				>
					<div
						ref={frameRef}
						data-plugin-session-surface-frame=""
						tabIndex={-1}
						aria-label={title}
						style={{ zIndex: 100 + layer.order }}
						className="lh-workbench-enter pointer-events-auto absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-[var(--board)] text-[var(--chalk)] outline-none"
					>
						<PluginWorkbenchMobileHeader />
						<div
							ref={gridRef}
							data-testid="workbench-split-grid"
							data-resizing={isResizing ? "true" : undefined}
							style={{ "--workbench-left": `${splitRatio}%` } as React.CSSProperties}
							className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[var(--workbench-left,40%)_minmax(0,1fr)]"
						>
							{children}
						</div>
					</div>
					<div
						ref={portalRef}
						data-interaction-popup-host={layer.id}
						className="pointer-events-none [&>*]:pointer-events-auto"
						style={{ position: "absolute", inset: 0, zIndex: 100 + layer.order }}
					/>
				</div>
			</PluginWorkbenchContext>
		</InteractionLayerOwner>,
		mountHost,
	);
}

/** Narrow (<1024px) 44px header with WAI-ARIA Problem | Code tablist and coarse-pointer hit targets. */
function PluginWorkbenchMobileHeader() {
	const { state, actions, meta } = usePluginWorkbench();
	const problemTabRef = useRef<HTMLButtonElement>(null);
	const codeTabRef = useRef<HTMLButtonElement>(null);

	const switchTabWithFocus = (next: WorkbenchMobileTab) => {
		actions.setMobileTab(next);
		if (next === "problem") problemTabRef.current?.focus();
		else codeTabRef.current?.focus();
	};

	const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
		if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
			event.preventDefault();
			switchTabWithFocus(state.mobileTab === "problem" ? "code" : "problem");
		} else if (event.key === "Home") {
			event.preventDefault();
			switchTabWithFocus("problem");
		} else if (event.key === "End") {
			event.preventDefault();
			switchTabWithFocus("code");
		}
	};

	return (
		<div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--board)] px-3.5 py-1 lg:hidden">
			<button
				type="button"
				data-testid="workbench-back-to-board-mobile"
				onClick={actions.backToBoard}
				className="inline-flex h-8 touch-manipulation shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/70 px-3 font-ui text-xs font-medium text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)] motion-reduce:transition-none [@media(pointer:coarse)]:min-h-11"
			>
				<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
				<span>Board</span>
			</button>
			<div
				role="tablist"
				aria-label="Workbench view"
				className="inline-flex items-center rounded-full border border-[var(--line)] bg-[var(--board-raised)] p-0.5 font-ui text-xs"
			>
				<button
					ref={problemTabRef}
					id={meta.problemTabId}
					type="button"
					role="tab"
					tabIndex={state.mobileTab === "problem" ? 0 : -1}
					aria-selected={state.mobileTab === "problem"}
					aria-controls={meta.problemPanelId}
					data-testid="workbench-tab-problem"
					onClick={() => actions.setMobileTab("problem")}
					onKeyDown={onTabKeyDown}
					className={cn(
						"cursor-pointer touch-manipulation rounded-full px-3 py-1 font-medium transition-colors motion-reduce:transition-none [@media(pointer:coarse)]:min-h-10",
						state.mobileTab === "problem"
							? "bg-[var(--board)] text-[var(--chalk)]"
							: "text-[var(--dust)] hover:text-[var(--chalk)]",
					)}
				>
					Problem
				</button>
				<button
					ref={codeTabRef}
					id={meta.codeTabId}
					type="button"
					role="tab"
					tabIndex={state.mobileTab === "code" ? 0 : -1}
					aria-selected={state.mobileTab === "code"}
					aria-controls={meta.codePanelId}
					data-testid="workbench-tab-code"
					onClick={() => actions.setMobileTab("code")}
					onKeyDown={onTabKeyDown}
					className={cn(
						"inline-flex cursor-pointer touch-manipulation items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors motion-reduce:transition-none [@media(pointer:coarse)]:min-h-10",
						state.mobileTab === "code"
							? "bg-[var(--board)] text-[var(--chalk)]"
							: "text-[var(--dust)] hover:text-[var(--chalk)]",
					)}
				>
					{state.hasDraft ? (
						<span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--ink)]" />
					) : null}
					<span>Code</span>
				</button>
			</div>
			{actions.compact ? (
				<button
					type="button"
					data-testid="workbench-compact-mobile"
					aria-label="Compact desk"
					title="Return to compact desk"
					onClick={actions.compact}
					className="inline-flex size-8 touch-manipulation shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--line)] text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)] motion-reduce:transition-none [@media(pointer:coarse)]:size-11"
				>
					<Minimize2Icon aria-hidden="true" className="size-3.5" />
				</button>
			) : (
				<span aria-hidden="true" className="w-8 shrink-0" />
			)}
		</div>
	);
}

/** Left resizable reading pane with unified 44px desktop header datum and 56ch reading measure. */
function PluginWorkbenchPromptPane({ children }: { children: ReactNode }) {
	const { state, actions, meta } = usePluginWorkbench();

	const onSeparatorKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Home") {
			event.preventDefault();
			actions.resetResize();
			return;
		}
		const step = event.shiftKey ? 5 : 2;
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			actions.nudgeResize(-step);
		} else if (event.key === "ArrowRight") {
			event.preventDefault();
			actions.nudgeResize(step);
		}
	};

	return (
		<section
			id={meta.problemPanelId}
			aria-label="Problem statement"
			className={cn(
				"relative min-h-0 flex-col border-[var(--line)] bg-[var(--board)] lg:flex lg:border-r",
				state.mobileTab === "problem" ? "flex flex-1" : "hidden",
			)}
		>
			<div className="hidden h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-5 lg:flex">
				<div className="min-w-0 truncate font-ui text-xs font-medium text-[var(--dust)]">
					{state.framing}
				</div>
				<div className="flex shrink-0 items-center gap-1.5">
					{actions.compact ? (
						<button
							type="button"
							data-testid="workbench-compact-button"
							aria-label="Compact desk"
							title="Return to compact desk"
							onClick={actions.compact}
							className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/60 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)] motion-reduce:transition-none"
						>
							<Minimize2Icon aria-hidden="true" className="size-3" />
							<span>Compact</span>
						</button>
					) : null}
					<button
						type="button"
						data-testid="workbench-back-to-board"
						aria-label="Back to board"
						title="Tuck to read the board (Esc)"
						onClick={actions.backToBoard}
						className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/60 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)] motion-reduce:transition-none"
					>
						<ArrowLeftIcon aria-hidden="true" className="size-3" />
						<span>Board</span>
					</button>
				</div>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6 sm:px-8">
				<div className="mx-auto max-w-[56ch]">
					{children}
				</div>
			</div>
			{/* Desktop hairline drag-resize seam matching SidebarPanel's unified resize contract. */}
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize problem statement and code workspace"
				aria-valuemin={MIN_WORKBENCH_SPLIT_RATIO}
				aria-valuemax={MAX_WORKBENCH_SPLIT_RATIO}
				aria-valuenow={Math.round(state.splitRatio)}
				tabIndex={0}
				title="Drag to resize · Double-click to reset"
				data-testid="workbench-split-resize"
				onPointerDown={actions.startResize}
				onDoubleClick={actions.resetResize}
				onKeyDown={onSeparatorKeyDown}
				className="group/resize lh-no-drag absolute inset-y-0 -right-[3.5px] z-20 hidden w-[7px] cursor-col-resize touch-none select-none items-center justify-center focus-visible:outline-none lg:flex"
			>
				<span
					aria-hidden="true"
					className={cn(
						"h-full w-[1.5px] transition-colors motion-reduce:transition-none",
						state.isResizing
							? "bg-[var(--ink)]/75"
							: "bg-transparent group-hover/resize:bg-[var(--ink)]/45 group-focus-visible/resize:bg-[var(--ink)]/65",
					)}
				/>
			</div>
		</section>
	);
}

/** Right flush code workspace hosting the full-height imperative editor slot and footer. */
function PluginWorkbenchCodePane({
	editorSlotRef,
	editorFallback,
	editorHidden = false,
	children,
}: {
	editorSlotRef: RefObject<HTMLDivElement | null>;
	editorFallback?: ReactNode;
	editorHidden?: boolean;
	children?: ReactNode;
}) {
	const { state, meta } = usePluginWorkbench();
	return (
		<section
			id={meta.codePanelId}
			aria-label="Code workspace"
			className={cn(
				"min-h-0 flex-col bg-[var(--board-raised)] lg:flex",
				state.mobileTab === "code" ? "flex flex-1" : "hidden",
			)}
		>
			<div className="flex min-h-0 flex-1 flex-col">
				{editorFallback ? <div className="px-4 py-3">{editorFallback}</div> : null}
				<div
					ref={editorSlotRef}
					data-workbench-editor-fill=""
					hidden={editorHidden}
					className={editorHidden ? "hidden" : "flex min-h-0 flex-1 flex-col"}
				/>
			</div>
			{children}
		</section>
	);
}

/** Bolted hairline footer bar anchored beneath the full-height code editor. */
function PluginWorkbenchFooter({ children }: { children: ReactNode }) {
	return (
		<div className="shrink-0 border-t border-[var(--line)] bg-[var(--board-raised)]">
			{children}
		</div>
	);
}

export const PluginWorkbench = {
	Root: PluginWorkbenchRoot,
	PromptPane: PluginWorkbenchPromptPane,
	CodePane: PluginWorkbenchCodePane,
	Footer: PluginWorkbenchFooter,
} as const;
