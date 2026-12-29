"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { MOTION_CONTRACT } from "@/src/core";

/**
 * Shared optical center geometry for every Next.js `loading.tsx` route shell,
 * room-stage `<RoomPendingOverlay>`, `<RoomArrivalCurtain>`, and `Chat`'s
 * unified room readiness curtain (Initiative 18 Law 5 + Phase 6 `@impeccable`
 * layout & delay-show refinement).
 *
 * Delay-show + min-dwell-if-shown contract (`MOTION_CONTRACT`):
 * - `0..149ms`: Warm `bg-[var(--board)]` curtain holds while `<RoomLoaderBadge>`
 *   stays hidden (`opacity-0`). Fast local SQLite rooms dissolve straight in over
 *   a serene `180ms` opacity crossfade with `0ms` fake wait and zero spinner flash.
 * - `>= 150ms`: `<RoomLoaderBadge>` fades in smoothly (`140ms`). Once shown, the
 *   room curtain lets it complete a calm `240ms` breath before dissolving curtain
 *   + badge out together over the exact same `180ms` opacity crossfade.
 *
 * A tiny module-level transition clock bridges `<RoomPendingOverlay>` /
 * `loading.tsx` -> `<RoomArrivalCurtain>` / `Chat` so the `150ms` threshold,
 * destination label, and visibility state stay seamless across route handoff.
 */
export const ROOM_LOADER_SHOW_DELAY_MS = MOTION_CONTRACT.durationMs.roomLoaderShowDelayMs;
export const ROOM_LOADER_MIN_VISIBLE_MS = MOTION_CONTRACT.durationMs.roomLoaderMinVisibleMs;
export const ROOM_CURTAIN_FADE_MS = MOTION_CONTRACT.durationMs.roomCurtainFadeMs;

export const NAV_PENDING_EVENT = "lh:navigation-pending";
export interface NavigationPendingEventDetail {
	href?: string;
}

const DEFAULT_ROOM_LOADER_LABEL = "Opening the room…";
const ROOM_TRANSITION_STALE_MS = 8000;
const DUPLICATE_EMPTY_ARM_WINDOW_MS = 50;
const FALLBACK_URL_ORIGIN = "https://chalk-and-sky.local";

let roomTransitionStartMs: number | null = null;
let roomLoaderShownAtMs: number | null = null;
let roomTransitionTargetLabel: string = DEFAULT_ROOM_LOADER_LABEL;
let roomTransitionExplicitHrefAtMs: number | null = null;
let roomTransitionLastEvent: Event | null = null;

function nowMs(): number {
	return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** Extract a clean pathname from a route path, relative href, or absolute URL. */
export function normalizeRoomPathname(hrefOrPath?: string | null): string | null {
	if (typeof hrefOrPath !== "string") return null;
	const trimmed = hrefOrPath.trim();
	if (!trimmed) return null;
	try {
		const base =
			typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
				? window.location.origin
				: FALLBACK_URL_ORIGIN;
		const url = new URL(trimmed, base);
		return url.pathname || "/";
	} catch {
		const noHash = trimmed.split("#")[0] ?? "";
		const pathOnly = noHash.split("?")[0] ?? "";
		return pathOnly.startsWith("/") ? pathOnly : null;
	}
}

/**
 * Single source of truth for destination room loader copy across
 * `<RoomPendingOverlay>`, every `app/**\/loading.tsx`, and `<RoomArrivalCurtain>`.
 */
export function roomLoaderLabelForPath(pathname?: string | null): string {
	const normalized = normalizeRoomPathname(pathname);
	if (!normalized) return DEFAULT_ROOM_LOADER_LABEL;
	if (normalized === "/knowledge" || normalized.startsWith("/knowledge/")) {
		return "Opening your Sky…";
	}
	if (normalized === "/curricula/new") {
		return "Opening the board…";
	}
	if (normalized === "/curricula") {
		return "Opening your curricula…";
	}
	if (normalized.startsWith("/curricula/")) {
		return "Opening the curriculum…";
	}
	if (normalized === "/chat/new") {
		return "Setting up the desk…";
	}
	if (normalized === "/settings" || normalized.startsWith("/settings/")) {
		return "Opening Settings…";
	}
	return DEFAULT_ROOM_LOADER_LABEL;
}

/** Arm a fresh transition clock for a new cross-route navigation. */
export function armRoomTransitionClock(
	targetHref?: string,
	sourceEvent?: Event,
): {
	startMs: number;
	shownAtMs: number | null;
	label: string;
} {
	const t = nowMs();
	// Exact event-instance deduplication when both NavigationPendingProvider and
	// RoomPendingOverlay receive the same dispatched NAV_PENDING_EVENT.
	if (
		sourceEvent &&
		sourceEvent === roomTransitionLastEvent &&
		roomTransitionStartMs !== null &&
		t - roomTransitionStartMs <= ROOM_TRANSITION_STALE_MS
	) {
		return {
			startMs: roomTransitionStartMs,
			shownAtMs: roomLoaderShownAtMs,
			label: roomTransitionTargetLabel,
		};
	}
	const hasExplicitHref = typeof targetHref === "string" && targetHref.trim().length > 0;
	// Preserve an immediately preceding explicit-href arm (e.g. capture-phase <a href>
	// click followed synchronously by a bubble-phase zero-arg onClick={notifyNavigationPending}).
	if (
		!hasExplicitHref &&
		roomTransitionStartMs !== null &&
		roomTransitionExplicitHrefAtMs !== null &&
		t - roomTransitionExplicitHrefAtMs < DUPLICATE_EMPTY_ARM_WINDOW_MS
	) {
		if (sourceEvent) roomTransitionLastEvent = sourceEvent;
		return {
			startMs: roomTransitionStartMs,
			shownAtMs: roomLoaderShownAtMs,
			label: roomTransitionTargetLabel,
		};
	}
	roomTransitionStartMs = t;
	roomLoaderShownAtMs = null;
	roomTransitionTargetLabel = hasExplicitHref ? roomLoaderLabelForPath(targetHref) : DEFAULT_ROOM_LOADER_LABEL;
	roomTransitionExplicitHrefAtMs = hasExplicitHref ? t : null;
	roomTransitionLastEvent = sourceEvent ?? null;
	return {
		startMs: roomTransitionStartMs,
		shownAtMs: roomLoaderShownAtMs,
		label: roomTransitionTargetLabel,
	};
}

export function ensureRoomTransitionClock(targetHref?: string): {
	startMs: number;
	shownAtMs: number | null;
	label: string;
} {
	const t = nowMs();
	const hasExplicitHref = typeof targetHref === "string" && targetHref.trim().length > 0;
	// Treat a stale clock (> 8s old, e.g. from an abandoned navigation) as fresh.
	if (roomTransitionStartMs === null || t - roomTransitionStartMs > ROOM_TRANSITION_STALE_MS) {
		roomTransitionStartMs = t;
		roomLoaderShownAtMs = null;
		roomTransitionTargetLabel = hasExplicitHref ? roomLoaderLabelForPath(targetHref) : DEFAULT_ROOM_LOADER_LABEL;
		roomTransitionExplicitHrefAtMs = hasExplicitHref ? t : null;
	} else if (hasExplicitHref) {
		roomTransitionTargetLabel = roomLoaderLabelForPath(targetHref);
		roomTransitionExplicitHrefAtMs = t;
	}
	return {
		startMs: roomTransitionStartMs,
		shownAtMs: roomLoaderShownAtMs,
		label: roomTransitionTargetLabel,
	};
}

export function markRoomLoaderVisible(): number {
	const t = nowMs();
	if (roomTransitionStartMs === null) roomTransitionStartMs = t;
	if (roomLoaderShownAtMs === null) roomLoaderShownAtMs = t;
	return roomLoaderShownAtMs;
}

export function resetRoomTransitionClock(): void {
	roomTransitionStartMs = null;
	roomLoaderShownAtMs = null;
	roomTransitionTargetLabel = DEFAULT_ROOM_LOADER_LABEL;
	roomTransitionExplicitHrefAtMs = null;
	roomTransitionLastEvent = null;
}

export function peekRoomTransitionClock(): {
	active: boolean;
	startMs: number | null;
	shownAtMs: number | null;
	label: string;
} {
	const t = nowMs();
	if (roomTransitionStartMs === null || t - roomTransitionStartMs > ROOM_TRANSITION_STALE_MS) {
		return { active: false, startMs: null, shownAtMs: null, label: DEFAULT_ROOM_LOADER_LABEL };
	}
	return {
		active: true,
		startMs: roomTransitionStartMs,
		shownAtMs: roomLoaderShownAtMs,
		label: roomTransitionTargetLabel,
	};
}

export const ROOM_LOADER_FRAME_CLASS =
	"flex items-center justify-center bg-[var(--board)] text-[var(--dust)]";

export const ROOM_LOADER_CENTER_CLASS =
	"pointer-events-none flex items-center gap-2.5 whitespace-nowrap font-ui text-sm text-[var(--dust)]";

export function RoomLoaderBadge({
	label = DEFAULT_ROOM_LOADER_LABEL,
	visible = true,
	className,
}: {
	label?: string;
	/** Controlled visibility for delay-show (`150ms`) without unmounting or shifting layout. */
	visible?: boolean;
	className?: string;
}) {
	return (
		<div
			data-testid="room-loader-badge"
			data-loader-visible={visible ? "true" : "false"}
			className={cn(
				ROOM_LOADER_CENTER_CLASS,
				"lh-room-loader-badge",
				visible ? "opacity-100" : "opacity-0",
				className,
			)}
		>
			<BrailleSpinner decorative />
			<span>{label}</span>
		</div>
	);
}

/**
 * Room-stage pending overlay mounted inside `AppShell`'s `<FilePathDropZone>`
 * so same-segment dynamic transitions (e.g. `Ctrl+K` -> `/chat/B` from `/chat/A`)
 * that bypass `loading.tsx` still honor the exact `150ms` delay-show contract at
 * the identical optical center as `loading.tsx` and `<RoomArrivalCurtain>`.
 */
export function RoomPendingOverlay() {
	const pathname = usePathname();
	const pathnameRef = useRef<string | null>(pathname);
	const prevPathnameRef = useRef<string | null>(pathname);
	const [visible, setVisible] = useState(false);
	const [label, setLabel] = useState(DEFAULT_ROOM_LOADER_LABEL);
	const showTimerRef = useRef<number | null>(null);
	const safetyTimerRef = useRef<number | null>(null);
	const lastExplicitTriggerAtRef = useRef<number | null>(null);

	pathnameRef.current = pathname;

	const clearTimers = useCallback(() => {
		if (showTimerRef.current !== null) {
			window.clearTimeout(showTimerRef.current);
			showTimerRef.current = null;
		}
		if (safetyTimerRef.current !== null) {
			window.clearTimeout(safetyTimerRef.current);
			safetyTimerRef.current = null;
		}
	}, []);

	useEffect(() => {
		const onPending = (event: Event) => {
			const detail = (event as CustomEvent<NavigationPendingEventDetail | undefined>).detail;
			const rawHref = typeof detail?.href === "string" && detail.href.trim() ? detail.href.trim() : undefined;
			const destPath = rawHref ? normalizeRoomPathname(rawHref) : null;
			const currentPath =
				pathnameRef.current ?? (typeof window !== "undefined" ? window.location?.pathname || null : null);

			// Never show or arm on same-pathname query/hash-only hops.
			if (destPath && currentPath && destPath === currentPath) {
				return;
			}

			const t = nowMs();
			if (
				!rawHref &&
				lastExplicitTriggerAtRef.current !== null &&
				t - lastExplicitTriggerAtRef.current < DUPLICATE_EMPTY_ARM_WINDOW_MS &&
				(showTimerRef.current !== null || safetyTimerRef.current !== null)
			) {
				return;
			}

			clearTimers();
			const clock = armRoomTransitionClock(rawHref, event);
			const nextLabel = rawHref ? roomLoaderLabelForPath(rawHref) : clock.label;
			lastExplicitTriggerAtRef.current = rawHref ? t : null;
			setLabel(nextLabel);

			if (clock.shownAtMs !== null) {
				setVisible(true);
			} else {
				setVisible(false);
				const remaining = Math.max(0, ROOM_LOADER_SHOW_DELAY_MS - (nowMs() - clock.startMs));
				showTimerRef.current = window.setTimeout(() => {
					showTimerRef.current = null;
					markRoomLoaderVisible();
					setVisible(true);
				}, remaining);
			}

			safetyTimerRef.current = window.setTimeout(() => {
				safetyTimerRef.current = null;
				clearTimers();
				setVisible(false);
				resetRoomTransitionClock();
			}, ROOM_TRANSITION_STALE_MS);
		};

		window.addEventListener(NAV_PENDING_EVENT, onPending);
		return () => {
			window.removeEventListener(NAV_PENDING_EVENT, onPending);
			clearTimers();
		};
	}, [clearTimers]);

	// Hide immediately when Next.js commits the incoming pathname, WITHOUT
	// resetting the transition clock so `<RoomArrivalCurtain>` / `Chat` inherit
	// `shownAtMs` and finish min-dwell + dissolve as one seamless motion.
	useEffect(() => {
		if (prevPathnameRef.current === pathname) return;
		prevPathnameRef.current = pathname;
		lastExplicitTriggerAtRef.current = null;
		clearTimers();
		setVisible(false);
	}, [pathname, clearTimers]);

	if (!visible) return null;

	return (
		<div
			data-testid="room-pending-overlay"
			role="status"
			aria-live="polite"
			className={cn("absolute inset-0 z-[25]", ROOM_LOADER_FRAME_CLASS)}
		>
			<RoomLoaderBadge label={label} visible={true} />
		</div>
	);
}

/**
 * Unified serene room-opening loader (Principle 11 & Initiative 18 Law 5).
 * Spans the full `h-dvh w-full` room stage so Home <-> Sky <-> Lesson <->
 * Practice transitions share one exact optical center with zero handoff jump.
 */
export function RoomLoadingShell({
	label = DEFAULT_ROOM_LOADER_LABEL,
	testId = "route-loading-shell",
}: {
	label?: string;
	testId?: string;
}) {
	const [badgeVisible, setBadgeVisible] = useState<boolean>(() =>
		typeof window !== "undefined" && peekRoomTransitionClock().shownAtMs !== null,
	);

	useEffect(() => {
		const { startMs, shownAtMs } = ensureRoomTransitionClock();
		if (shownAtMs !== null) {
			setBadgeVisible(true);
			return;
		}
		const remaining = Math.max(0, ROOM_LOADER_SHOW_DELAY_MS - (nowMs() - startMs));
		const timer = window.setTimeout(() => {
			markRoomLoaderVisible();
			setBadgeVisible(true);
		}, remaining);
		return () => window.clearTimeout(timer);
	}, []);

	return (
		<div
			data-testid={testId}
			role="status"
			aria-live="polite"
			className={cn("relative h-dvh w-full", ROOM_LOADER_FRAME_CLASS)}
		>
			<RoomLoaderBadge label={label} visible={badgeVisible} />
		</div>
	);
}

/**
 * Shared arrival curtain for non-Chat rooms so `<RoomPendingOverlay>` /
 * `loading.tsx` -> room handoff obeys the exact same `MOTION_CONTRACT`
 * delay-show (`150ms`) + min-dwell-if-shown (`240ms`) + opacity dissolve
 * (`180ms`) contract as Lesson & Practice rooms.
 *
 * - Direct cold loads / SSR: no active transition clock -> stays `"gone"` (zero flash).
 * - Fast in-app nav (`<150ms`): badge never shows; warm `--board` dissolves cleanly over `180ms`.
 * - Slow in-app nav (`>=150ms`): inherits visible `<RoomLoaderBadge>` at the identical optical
 *   center, lets it complete its calm `240ms` breath, then dissolves curtain + badge together.
 */
export function RoomArrivalCurtain({
	label,
	testId = "room-readiness-curtain",
}: {
	label?: string;
	testId?: string;
}) {
	const [resolvedLabel] = useState<string>(() =>
		label ?? (typeof window !== "undefined" ? peekRoomTransitionClock().label : DEFAULT_ROOM_LOADER_LABEL),
	);
	const [phase, setPhase] = useState<"holding" | "unfurling" | "gone">(() =>
		typeof window !== "undefined" && peekRoomTransitionClock().active ? "holding" : "gone",
	);
	const [badgeVisible, setBadgeVisible] = useState<boolean>(() =>
		typeof window !== "undefined" && peekRoomTransitionClock().shownAtMs !== null,
	);

	useEffect(() => {
		if (phase !== "holding") return;
		const { active, shownAtMs } = peekRoomTransitionClock();
		if (!active) {
			setPhase("gone");
			return;
		}
		if (shownAtMs !== null) {
			setBadgeVisible(true);
			const dwellRemaining = Math.max(0, ROOM_LOADER_MIN_VISIBLE_MS - (nowMs() - shownAtMs));
			const timer = window.setTimeout(() => setPhase("unfurling"), dwellRemaining);
			return () => window.clearTimeout(timer);
		}
		// Fast arrival (<150ms): never show the spinner badge; dissolve straight in on next frame.
		const raf = requestAnimationFrame(() => setPhase("unfurling"));
		return () => cancelAnimationFrame(raf);
	}, [phase]);

	useEffect(() => {
		if (phase !== "unfurling") return;
		resetRoomTransitionClock();
		const doneTimer = window.setTimeout(() => setPhase("gone"), ROOM_CURTAIN_FADE_MS + 20);
		return () => window.clearTimeout(doneTimer);
	}, [phase]);

	if (phase === "gone") return null;

	return (
		<div
			data-testid={testId}
			aria-hidden={phase === "unfurling" || undefined}
			className={cn(
				"lh-room-curtain absolute inset-0 z-30",
				ROOM_LOADER_FRAME_CLASS,
				phase === "unfurling" && "pointer-events-none opacity-0",
			)}
		>
			<RoomLoaderBadge label={label ?? resolvedLabel} visible={badgeVisible} />
		</div>
	);
}
