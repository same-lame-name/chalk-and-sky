"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
	armRoomTransitionClock,
	NAV_PENDING_EVENT,
	normalizeRoomPathname,
	type NavigationPendingEventDetail,
} from "@/components/room-loading-shell";

/**
 * Signal a programmatic `router.push()` / `router.replace()` navigation so the
 * room-transition clock and room-stage `<RoomPendingOverlay>` arm cleanly.
 * Accepts an optional destination href (non-string arguments such as React
 * `MouseEvent` objects from `onClick={notifyNavigationPending}` are safely ignored).
 */
export function notifyNavigationPending(targetHref?: unknown): void {
	if (typeof window === "undefined") return;
	const href = typeof targetHref === "string" && targetHref.trim() ? targetHref.trim() : undefined;
	const CustomEventCtor = window.CustomEvent ?? CustomEvent;
	window.dispatchEvent(
		new CustomEventCtor<NavigationPendingEventDetail>(NAV_PENDING_EVENT, {
			detail: href ? { href } : {},
		}),
	);
}

/**
 * Headless navigation-intent listener: arms the shared room-transition clock
 * for same-origin cross-route navigations so central `<RoomPendingOverlay>`,
 * `<RoomLoadingShell>`, and `<RoomArrivalCurtain>` obey the delay-show +
 * min-dwell-if-shown contract.
 * Visual loading feedback belongs exclusively to the centered room loaders.
 */
export function NavigationPendingProvider() {
	const pathname = usePathname();
	const pathnameRef = useRef<string | null>(pathname);
	pathnameRef.current = pathname;

	useEffect(() => {
		const currentPath = () =>
			pathnameRef.current ?? (typeof window !== "undefined" ? window.location?.pathname || null : null);

		const onClick = (event: MouseEvent) => {
			if (event.defaultPrevented || event.button !== 0) return;
			if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
			if (!target) return;
			const anchor = target as HTMLAnchorElement;
			if (anchor.target && anchor.target !== "_self") return;
			if (anchor.hasAttribute("download")) return;
			let url: URL;
			try {
				url = new URL(anchor.href, window.location.href);
			} catch {
				return;
			}
			if (url.origin !== window.location.origin) return;
			if (url.pathname === currentPath()) return;
			notifyNavigationPending(url.pathname);
		};
		const onProgrammatic = (event: Event) => {
			const detail = (event as CustomEvent<NavigationPendingEventDetail | undefined>).detail;
			const href = typeof detail?.href === "string" && detail.href.trim() ? detail.href.trim() : undefined;
			if (href) {
				const destPath = normalizeRoomPathname(href);
				const cur = currentPath();
				if (destPath && cur && destPath === cur) return;
			}
			armRoomTransitionClock(href, event);
		};
		document.addEventListener("click", onClick, true);
		window.addEventListener(NAV_PENDING_EVENT, onProgrammatic);
		return () => {
			document.removeEventListener("click", onClick, true);
			window.removeEventListener(NAV_PENDING_EVENT, onProgrammatic);
		};
	}, []);

	return null;
}
