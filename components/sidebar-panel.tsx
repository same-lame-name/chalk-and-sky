"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PanelLeftCloseIcon, PanelRightCloseIcon } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { useInteractionLayer } from "@/components/interaction-layers";
import { VOICE } from "@/components/teacher-voice";
import { readClientPrefRaw, writeClientPrefRaw } from "@/components/platform/client-prefs";
import { cn } from "@/lib/utils";
import {
	clampSidebarWidthPx,
	serializeUiCookie,
	sidebarDefaultCssWidth,
	sidebarWidthCookieName,
	sidebarWidthStorageKey,
	type KeyAction,
	type SidebarMode,
	type SidebarSide,
} from "@/src/core";

const SIDEBAR_WIDTH_EVENT = "lh:sidebar-width-change";

function writeSidebarWidthCookie(side: SidebarSide, widthPx: number | null): void {
	if (typeof document === "undefined") return;
	try {
		document.cookie = serializeUiCookie(
			sidebarWidthCookieName(side),
			widthPx === null ? null : String(Math.round(widthPx)),
		);
	} catch {
		/* cookie best-effort */
	}
}

function readStoredSidebarWidth(side: SidebarSide): number | null {
	if (typeof window === "undefined") return null;
	const raw = readClientPrefRaw(sidebarWidthStorageKey(side));
	if (!raw) return null;
	const parsed = Number.parseFloat(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) return null;
	return clampSidebarWidthPx(side, parsed, window.innerWidth);
}

function writeStoredSidebarWidth(side: SidebarSide, widthPx: number | null): void {
	if (typeof window === "undefined") return;
	writeClientPrefRaw(sidebarWidthStorageKey(side), widthPx === null ? null : String(Math.round(widthPx)));
	writeSidebarWidthCookie(side, widthPx);
	window.dispatchEvent(new CustomEvent(SIDEBAR_WIDTH_EVENT, { detail: { side, widthPx } }));
}

export interface SidebarPanelTab {
	id: string;
	label: string;
	icon?: ReactNode;
	badge?: string | number;
	active: boolean;
	onSelect: () => void;
}

export interface SidebarPanelProps {
	side: SidebarSide;
	open: boolean;
	mode: SidebarMode;
	mounted: boolean;
	widthPx: number;
	ariaLabel: string;
	testId?: string;
	scrimTestId?: string;
	overlayLeftOffsetClass?: string;
	onClose: () => void;
	/** Primary title shown when there are 0 or 1 tabs. */
	title?: ReactNode;
	/** Optional actions rendered beside the collapse control. */
	headerActions?: ReactNode;
	/** When 2+ tabs exist, renders a unified pill-tab switcher in the header. */
	tabs?: readonly SidebarPanelTab[];
	/** Optional sub-header block (e.g. primary CTA + search input). */
	subHeader?: ReactNode;
	collapseLabel?: string;
	collapseShortcutAction?: KeyAction;
	/** Reserve top clearance below Windows/Linux Electron titleBarOverlay controls on full-height right panels. */
	wcoTopClearance?: boolean;
	/** SSR-hydrated custom width from cookie (`lh_sidebar_w_*`) for 0.000 CLS first paint. */
	initialWidthPx?: number | null;
	/** Responsive SSR breakpoint gating inline first paint (`960` when user explicitly opened, `1180` for default auto-open). */
	ssrInlineMinWidth?: 960 | 1180;
	className?: string;
	children: ReactNode;
}

/**
 * Shared collapsible sidebar shell for Left App Shelves, Right Companion
 * Panels, and plugin-registered sidebars.
 *
 * Motion contract:
 * - Desktop (`inline`): animates width smoothly between 0 and `widthPx` and
 *   gently nudges adjacent board content without ever slicing it.
 * - Narrow (`overlay`): slides smoothly from behind the Room Rail / edge over a
 *   subtle scrim and registers with `useInteractionLayer` so `Esc` closes it.
 * - Never applies `invisible` while closing so exit animations complete cleanly.
 */
export function SidebarPanel({
	side,
	open,
	mode,
	mounted,
	widthPx: _widthPx,
	ariaLabel,
	testId,
	scrimTestId,
	overlayLeftOffsetClass = "min-[760px]:left-[84px]",
	onClose,
	title,
	headerActions,
	tabs,
	subHeader,
	collapseLabel,
	collapseShortcutAction,
	wcoTopClearance = false,
	initialWidthPx = null,
	ssrInlineMinWidth = 960,
	className,
	children,
}: SidebarPanelProps) {
	const asideRef = useRef<HTMLElement>(null);
	const innerRef = useRef<HTMLDivElement>(null);
	const isOverlay = mode === "overlay";
	const showTabs = Boolean(tabs && tabs.length > 1);
	const CollapseIcon = side === "left" ? PanelLeftCloseIcon : PanelRightCloseIcon;
	const resolvedCollapseLabel =
		collapseLabel ?? (side === "left" ? VOICE.sidebar.collapseLeft : VOICE.sidebar.collapseRight);

	// Unified drag-resize contract across every sidebar on the same edge.
	// Starts from SSR-hydrated cookie width (if any) or proportional CSS clamp();
	// dragging updates DOM width directly (zero React re-renders per pixel),
	// commits to state + storage once on pointerup, and double-click resets.
	const [customWidthPx, setCustomWidthPx] = useState<number | null>(() =>
		initialWidthPx !== null && Number.isFinite(initialWidthPx) && initialWidthPx > 0
			? clampSidebarWidthPx(side, initialWidthPx)
			: null,
	);
	const [isDragging, setIsDragging] = useState(false);
	const dragCleanupRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		const stored = readStoredSidebarWidth(side);
		if (stored !== null) {
			setCustomWidthPx(stored);
			writeSidebarWidthCookie(side, stored);
		} else if (initialWidthPx !== null && Number.isFinite(initialWidthPx) && initialWidthPx > 0) {
			setCustomWidthPx(clampSidebarWidthPx(side, initialWidthPx, window.innerWidth));
		} else {
			setCustomWidthPx(null);
		}
		const onExternalChange = (event: Event) => {
			const detail = (event as CustomEvent<{ side: SidebarSide; widthPx: number | null }>).detail;
			if (!detail || detail.side !== side) return;
			setCustomWidthPx(
				detail.widthPx === null ? null : clampSidebarWidthPx(side, detail.widthPx, window.innerWidth),
			);
		};
		const onResize = () => {
			setCustomWidthPx((prev) => (prev === null ? null : clampSidebarWidthPx(side, prev, window.innerWidth)));
		};
		window.addEventListener(SIDEBAR_WIDTH_EVENT, onExternalChange);
		window.addEventListener("resize", onResize);
		return () => {
			window.removeEventListener(SIDEBAR_WIDTH_EVENT, onExternalChange);
			window.removeEventListener("resize", onResize);
		};
	}, [side, initialWidthPx]);

	useEffect(() => () => {
		dragCleanupRef.current?.();
	}, []);

	const startResize = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (isOverlay || !open || event.button !== 0) return;
			const aside = asideRef.current;
			const inner = innerRef.current;
			if (!aside) return;
			event.preventDefault();
			const startX = event.clientX;
			const startWidth = aside.getBoundingClientRect().width;
			const prevCursor = document.body.style.cursor;
			const prevUserSelect = document.body.style.userSelect;
			document.body.style.cursor = "col-resize";
			document.body.style.userSelect = "none";
			setIsDragging(true);

			let latestWidth = clampSidebarWidthPx(side, startWidth, window.innerWidth);

			const onMove = (moveEvent: PointerEvent) => {
				const delta = side === "left" ? moveEvent.clientX - startX : startX - moveEvent.clientX;
				latestWidth = clampSidebarWidthPx(side, startWidth + delta, window.innerWidth);
				const px = `${latestWidth}px`;
				aside.style.width = px;
				if (inner) inner.style.width = px;
			};
			const cleanup = () => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onEnd);
				window.removeEventListener("pointercancel", onEnd);
				document.body.style.cursor = prevCursor;
				document.body.style.userSelect = prevUserSelect;
				dragCleanupRef.current = null;
				setIsDragging(false);
			};
			const onEnd = () => {
				cleanup();
				setCustomWidthPx(latestWidth);
				writeStoredSidebarWidth(side, latestWidth);
			};
			dragCleanupRef.current = cleanup;
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onEnd);
			window.addEventListener("pointercancel", onEnd);
		},
		[isOverlay, open, side],
	);

	const resetResize = useCallback(() => {
		setCustomWidthPx(null);
		writeStoredSidebarWidth(side, null);
	}, [side]);

	const onResizeKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			if (isOverlay || !open) return;
			if (event.key === "Home") {
				event.preventDefault();
				resetResize();
				return;
			}
			const step = event.shiftKey ? 32 : 16;
			let delta = 0;
			if (event.key === "ArrowLeft") delta = side === "left" ? -step : step;
			else if (event.key === "ArrowRight") delta = side === "left" ? step : -step;
			else return;
			event.preventDefault();
			const current = asideRef.current?.getBoundingClientRect().width ?? (customWidthPx ?? 360);
			const next = clampSidebarWidthPx(side, current + delta, window.innerWidth);
			setCustomWidthPx(next);
			writeStoredSidebarWidth(side, next);
		},
		[customWidthPx, isOverlay, open, resetResize, side],
	);

	const openWidthCss = customWidthPx !== null ? `${customWidthPx}px` : sidebarDefaultCssWidth(side);
	const overlayWidthCss = side === "left" ? "min(84vw, 312px)" : "min(88vw, 400px)";

	// Synchronized Edge-Pinned Push Drawer (matches Antigravity / Notion / Obsidian):
	// The inner panel keeps a constant `openWidthCss` with `contain: layout style paint`
	// (zero internal reflow on any frame) and stays pinned to the edge touching <main>
	// (`items-end` for left -> slides smoothly from behind RoomRail; `items-start` for
	// right -> slides smoothly from the right window edge) while the outer <aside>
	// transitions `width` in 1:1 lockstep with the adjacent stage. Naturally interruptible
	// mid-flight with zero JS animation state machine and zero close-blip risk.
	useLayoutEffect(() => {
		const el = asideRef.current;
		if (el) el.inert = !open;
	}, [open]);

	useInteractionLayer({
		kind: "view",
		enabled: open && isOverlay,
		freezeTranscript: true,
		rootRef: asideRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	const innerContent = (
		<div
			ref={innerRef}
			style={
				isOverlay
					? undefined
					: {
							width: openWidthCss,
							contain: "layout style paint",
						}
			}
			className={cn(
				"flex h-full min-h-0 shrink-0 flex-col bg-[var(--board-raised)]",
				isOverlay
					? "w-full"
					: side === "left"
						? "border-r border-[var(--line)]"
						: "border-l border-[var(--line)]",
			)}
		>
			<div
				className={cn(
					"shrink-0 border-b border-[var(--line)]/70 px-4 pb-3 pt-4",
					side === "left" && open ? "lh-drag" : "lh-no-drag",
					side === "left" && isOverlay && "lh-lights-gutter",
					side === "right" && wcoTopClearance && "lh-wco-top-clearance",
				)}
			>
				<div className="flex items-center justify-between gap-2">
					{showTabs ? (
						<div
							role="tablist"
							aria-label={ariaLabel}
							className="lh-no-drag inline-flex min-w-0 flex-1 items-center gap-0.5 rounded-lg border border-[var(--line)]/70 bg-[var(--board)] p-0.5"
						>
							{tabs!.map((tab) => (
								<button
									key={tab.id}
									type="button"
									role="tab"
									aria-selected={tab.active}
									data-testid={`sidebar-tab-${tab.id}`}
									onClick={tab.onSelect}
									className={cn(
										"inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 font-ui text-xs font-medium transition-colors",
										tab.active
											? "bg-[var(--ink-wash)] text-[var(--ink)]"
											: "text-[var(--dust)] hover:text-[var(--chalk)]",
									)}
								>
									{tab.icon}
									<span className="truncate">{tab.label}</span>
									{tab.badge !== undefined && (
										<span className="lh-data shrink-0 rounded-full bg-[var(--board-raised)] px-1.5 text-[length:var(--lh-ui-micro)] text-[var(--dust)]">
											{tab.badge}
										</span>
									)}
								</button>
							))}
						</div>
					) : (
						<div className="min-w-0 flex-1">
							{typeof title === "string" ? (
								title.trim() ? (
									<h2 className="truncate font-title text-[20px] font-semibold leading-tight text-[var(--chalk)]">
										{title}
									</h2>
								) : null
							) : (
								title
							)}
						</div>
					)}

					<div className="lh-no-drag flex shrink-0 items-center gap-1">
						{headerActions}
						<Hint label={resolvedCollapseLabel} action={collapseShortcutAction} side="bottom">
							<button
								type="button"
								aria-label={resolvedCollapseLabel}
								data-testid={side === "left" ? "sidebar-collapse-left" : "sidebar-collapse-right"}
								onClick={onClose}
								className="inline-flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
							>
								<CollapseIcon aria-hidden="true" className="size-4" />
							</button>
						</Hint>
					</div>
				</div>

				{subHeader && <div className="lh-no-drag mt-3">{subHeader}</div>}
			</div>

			<div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
		</div>
	);

	if (isOverlay) {
		return (
			<>
				<div
					aria-hidden="true"
					data-testid={scrimTestId}
					onClick={onClose}
					className={cn(
						"fixed inset-0 z-30 bg-black/28 backdrop-blur-[1px] transition-opacity duration-[var(--lh-dur-close)] motion-reduce:duration-[var(--lh-dur-reduced)]",
						side === "left" && overlayLeftOffsetClass,
						open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
					)}
				/>
				<aside
					ref={asideRef}
					aria-label={ariaLabel}
					aria-hidden={!open}
					data-testid={testId}
					data-sidebar-side={side}
					data-sidebar-mode="overlay"
					data-sidebar-open={open ? "true" : "false"}
					style={{ width: overlayWidthCss }}
					className={cn(
						"fixed inset-y-0 z-40 flex max-w-[calc(100vw-3rem)] flex-col overflow-hidden bg-[var(--board-raised)]",
						side === "left"
							? cn("left-0 border-r border-[var(--line)] min-[760px]:max-w-[calc(100vw-84px)]", overlayLeftOffsetClass)
							: "right-0 border-l border-[var(--line)]",
						open
							? "pointer-events-auto translate-x-0 shadow-2xl"
							: side === "left"
								? "pointer-events-none -translate-x-full shadow-none"
								: "pointer-events-none translate-x-full shadow-none",
						mounted &&
							"transition-transform motion-reduce:translate-x-0 motion-reduce:transition-opacity motion-reduce:duration-[var(--lh-dur-reduced)]",
						mounted &&
							(open
								? "duration-[var(--lh-dur-panel)] ease-[var(--lh-ease-glide)]"
								: "duration-[var(--lh-dur-close)] ease-[var(--lh-ease-glide)]"),
						mounted && !open && "motion-reduce:opacity-0",
						mounted && open && "motion-reduce:opacity-100",
						className,
					)}
				>
					{innerContent}
				</aside>
			</>
		);
	}

	return (
		<aside
			ref={asideRef}
			aria-label={ariaLabel}
			aria-hidden={!open}
			data-testid={testId}
			data-sidebar-side={side}
			data-sidebar-mode="inline"
			data-sidebar-open={open ? "true" : "false"}
			data-sidebar-resizing={isDragging ? "true" : undefined}
			style={{ width: open ? openWidthCss : "0px" }}
			className={cn(
				"relative h-full shrink-0 flex-col overflow-hidden border-0 bg-[var(--board-raised)]",
				side === "left" ? "items-end" : "items-start",
				// Gate SSR/pre-hydration inline painting to desktop widths so narrow/mobile
				// viewports (<960px, or <1180px for default auto-open) NEVER squeeze inline
				// on frame 0 even when the desktop cookie is "1".
				!mounted
					? ssrInlineMinWidth === 1180
						? "hidden min-[1180px]:flex"
						: "hidden min-[960px]:flex"
					: "flex",
				mounted && !isDragging && "transition-[width] ease-[var(--lh-ease-glide)] motion-reduce:transition-none",
				mounted && !isDragging && (open ? "duration-[var(--lh-dur-panel)]" : "duration-[var(--lh-dur-close)]"),
				className,
			)}
		>
			{innerContent}
			{open && (
				<Hint label="Drag to resize · Double-click to reset" side={side === "left" ? "right" : "left"}>
					<div
						role="separator"
						aria-orientation="vertical"
						aria-label={`Resize ${ariaLabel}`}
						tabIndex={0}
						data-testid={`sidebar-resize-${side}`}
						onPointerDown={startResize}
						onDoubleClick={resetResize}
						onKeyDown={onResizeKeyDown}
						className={cn(
							"group/resize lh-no-drag absolute inset-y-0 z-20 flex w-[7px] cursor-col-resize touch-none select-none items-center justify-center focus-visible:outline-none",
							side === "left" ? "right-0" : "left-0",
						)}
					>
						<span
							aria-hidden="true"
							className={cn(
								"h-full w-[1.5px] transition-colors",
								isDragging
									? "bg-[var(--ink)]/75"
									: "bg-transparent group-hover/resize:bg-[var(--ink)]/45 group-focus-visible/resize:bg-[var(--ink)]/65",
							)}
						/>
					</div>
				</Hint>
			)}
		</aside>
	);
}

/** Mounts a live HTMLElement owned by a plugin side-panel registration without detaching its React portal on tab switches. */
export function PluginSidePanelMount({ element }: { element: HTMLElement }) {
	const hostRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		host.appendChild(element);
		return () => {
			if (element.parentElement === host) host.removeChild(element);
		};
	}, [element]);
	return <div ref={hostRef} data-plugin-side-panel-mount="" className="flex min-h-0 flex-1 flex-col overflow-y-auto" />;
}
