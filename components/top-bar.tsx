"use client";

/**
 * THE TOP BAR (owner standardization ruling, 2026-09-29): one element,
 * every surface — the same mechanics ALWAYS. Born from the chains-overlay
 * incident: its hand-rolled bar broke every rule at once (wrong height,
 * wrong title size, whole-bar no-drag so window drags fell through to
 * text selection, no sidebar reopen, traffic lights over content). The
 * law: whenever a surface has a top bar, it renders THIS component —
 * never a bespoke header.
 *
 * Mechanics baked in (the chat-session bar's proven pattern):
 * - h-15 (60px) — matches the sidebar's wordmark band, one border line.
 * - lh-drag — the window-drag band. NATIVE interactive children
 *   (button/input/a/…) carve out AUTOMATICALLY via the globals.css auto
 *   carve-out rule (owner standardization ruling, 2026-09-29 night) —
 *   "draggable anywhere that is not a clickable element" is structural,
 *   not per-child discipline; manual lh-no-drag is only for clickable
 *   non-natives (spans/divs with onClick).
 * - select-none — dragging never highlights the title.
 * - SidebarToggle FIRST — the sidebar reopen when closed, with its
 *   Electron traffic-light gutter (lh-closed-toggle). Host knowledge
 *   pickers omit the action and reserve only the overlapping native gutter.
 * - border-b border-border px-3, gap-3 rhythm.
 *
 * The consumer brings the title (font-title text-3xl tracking-tight) and
 * any right-side controls. THE TITLE LAW (owner round 11, 2026-10-05):
 * the serif title names a session or a registered plugin view (plugin UI
 * ruling, 2026-11-01); chrome-less creation surfaces (home, both /chat/new
 * drafts) and the chain table render NO title.
 * `drag={false}` is the one escape hatch —
 * chat's rename mode (app-region:drag would eat the mousedown that
 * exits the input; owner ask).
 *
 * THE OVERLAY TWIN OF THE MASK LAW (owner, 2026-09-29 night): app-region
 * subtraction resolves by DOM order, not z-index — a surface containing
 * a TopBar that COVERS other content (a full-bleed overlay) must be the
 * LAST child of its container, or later no-drag elements punch dead
 * zones through the bar (the chains-overlay bug: the graph chrome's
 * no-drag column killed drag over the counts/search/close area).
 */

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { SidebarToggle } from "@/components/sidebar";

export function TopBar({
	drag = true,
	onMouseDown,
	children,
	sidebarToggle = true,
	navigationArrows = true,
	board = false,
	bottomFade = board,
	style,
}: {
	drag?: boolean;
	onMouseDown?: React.MouseEventHandler<HTMLElement>;
	children?: ReactNode;
	/** Host picker chrome: native clearance without changing sidebar state. */
	sidebarToggle?: boolean;
	/** Reserve left clearance for the shell-owned universal Back/Forward arrows (disabled on overlay pickers). */
	navigationArrows?: boolean;
	/** The board header (REVAMP-SPEC §3.4): taller, no rule, the title block
	 *  chalked on the wall with the tools at the right. */
	board?: boolean;
	/** 16px pointer-events-none gradient veil below the header so scrolled prose dissolves gently. */
	bottomFade?: boolean;
	style?: CSSProperties;
}) {
	const header = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		if (sidebarToggle || !header.current) return;
		const element = header.current;
		let previous: number | undefined;
		const measure = () => {
			const left = element.getBoundingClientRect().left;
			if (left === previous) return;
			previous = left;
			element.style.setProperty("--lh-header-left", `${left}px`);
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(element);
		window.addEventListener("resize", measure);
		window.addEventListener("scroll", measure, { capture: true, passive: true });
		const offZoom = window.lh?.onZoom?.(measure);
		return () => {
			observer?.disconnect(); offZoom?.();
			window.removeEventListener("resize", measure);
			window.removeEventListener("scroll", measure, true);
		};
	}, [sidebarToggle]);
	const reserveNavSlot = sidebarToggle && navigationArrows;
	return (
		<header
			ref={header}
			style={style}
			onMouseDown={onMouseDown}
			className={`relative z-40 ${drag ? "lh-drag " : ""}${sidebarToggle ? "" : "lh-native-window-clearance "}lh-wco-gutter flex select-none gap-3 ${board ? `items-start border-b border-[var(--line)]/60 pb-3.5 pt-4 pr-6 [--lh-header-pr:1.5rem] max-sm:flex-wrap max-sm:items-center max-sm:gap-y-2 max-sm:pr-4 max-sm:[--lh-header-pr:1rem] lg:pr-10 lg:[--lh-header-pr:2.5rem] ${reserveNavSlot ? "pl-[var(--lh-nav-clearance)] max-[759px]:pl-4" : "pl-6 max-sm:pl-4 lg:pl-10"}` : `h-15 items-center border-b border-[var(--line)] pr-3 ${reserveNavSlot ? "pl-[var(--lh-nav-clearance)] max-[759px]:pl-3" : "pl-3"}`}`}
		>
			{sidebarToggle && <SidebarToggle />}
			{reserveNavSlot && <span aria-hidden="true" className="w-[3.75rem] shrink-0 min-[760px]:hidden" />}
			{children}
			{bottomFade && (
				<div
					aria-hidden="true"
					data-testid="topbar-bottom-fade"
					className="pointer-events-none absolute inset-x-0 top-full h-6 bg-gradient-to-b from-[var(--board)] via-[var(--board)]/75 to-transparent"
				/>
			)}
		</header>
	);
}
