"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PanelLeftOpenIcon } from "lucide-react";
import { useActiveSessionKind } from "@/components/active-session-context";
import { SidebarRegistryProvider, useOptionalSidebarRegistry, useSidebarRegistryActions } from "@/components/sidebar-registry";
import { usePlugins } from "@/components/plugins";
import { useAppearance } from "@/components/settings/appearance.tsx";
import { notifySettingsSaved } from "@/components/settings-signal";
import type { RailSheet } from "@/components/room-rail";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { kbdEventForAction, resolveSidebarMode, SIDEBAR_PHYSICS, type SidebarMode } from "@/src/core";

/**
 * Mirrors SIDEBAR_AUTOCLOSE in electron/main.cjs — keep in sync.
 * Below 928px (640px content floor + 288px sidebar), the sidebar auto-closes in Electron.
 */
export const SIDEBAR_AUTOCLOSE = 928;

// Module scope, guarded for SSR (the server has no navigator).
const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

export interface SidebarContextValue {
	open: boolean;
	sheet: RailSheet;
	mode: SidebarMode;
	mounted: boolean;
	toggle: () => void;
	toggleSheet: (target: Exclude<RailSheet, null>) => void;
	close: () => void;
}

export interface SidebarLayoutValue {
	mode: SidebarMode;
	mounted: boolean;
}

const SidebarLayoutContext = createContext<SidebarLayoutValue>({
	mode: "inline",
	mounted: false,
});

export function useSidebarLayout(): SidebarLayoutValue {
	return use(SidebarLayoutContext);
}

const SidebarContext = createContext<SidebarContextValue>({
	open: false,
	sheet: null,
	mode: "inline",
	mounted: false,
	toggle: () => {},
	toggleSheet: () => {},
	close: () => {},
});

export function useSidebar(): SidebarContextValue {
	return use(SidebarContext);
}

/** Shared Paper ↔ Chalk light-switch action used by both RoomRail and narrow mobile room nav. */
export function useLightSwitch() {
	const { delta, activeTheme, onAppearanceChange } = useAppearance();
	const switchLights = useCallback(async () => {
		const theme = activeTheme.mode === "dark" ? "paper" : "default";
		try {
			const res = await fetch("/api/settings/appearance", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ ...(delta ?? {}), theme }),
			});
			if (!res.ok) return;
			const reply = (await res.json()) as { settings?: { appearance?: Parameters<typeof onAppearanceChange>[0] } };
			if (reply.settings) onAppearanceChange(reply.settings.appearance);
			notifySettingsSaved("appearance");
		} catch {
			/* lights stay as they were */
		}
	}, [activeTheme.mode, delta, onAppearanceChange]);
	return { activeTheme, switchLights };
}

export function SidebarProvider({ children }: { children: ReactNode }) {
	const { uiStore } = usePlugins();
	return (
		<SidebarRegistryProvider store={uiStore?.sidePanels}>
			<SidebarProviderInner>{children}</SidebarProviderInner>
		</SidebarRegistryProvider>
	);
}

function SidebarProviderInner({ children }: { children: ReactNode }) {
	useEffect(() => {
		const bridge = window.lh?.chatgpt;
		if (!bridge) return;
		const off = bridge.onChange(() => notifySettingsSaved("keys"));
		notifySettingsSaved("keys"); // cover changes missed before this root-lifetime subscription
		return off;
	}, []);

	// Start closed so server and client first-render agree (no hydration mismatch).
	const [sheet, setSheet] = useState<RailSheet>(null);
	const open = sheet !== null;
	const [mode, setMode] = useState<SidebarMode>("inline");
	const [, setNarrow] = useState(false);
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		if (IS_ELECTRON) {
			document.documentElement.classList.add("lh-electron");
			document.documentElement.dataset.lhPlatform = window.lh?.platform ?? "";
		}

		const setZoomVar = (factor: number) =>
			document.documentElement.style.setProperty("--lh-zoom", String(factor));
		const off = window.lh?.onZoom?.(setZoomVar);
		void window.lh?.getZoom?.().then(setZoomVar);

		const syncMode = () => setMode(resolveSidebarMode(window.innerWidth));
		syncMode();
		const mql = window.matchMedia?.(`(min-width: ${SIDEBAR_PHYSICS.desktopPushMinWidthPx}px)`);
		mql?.addEventListener?.("change", syncMode);
		window.addEventListener("resize", syncMode);

		setSheet(null);
		setMounted(true);
		return () => {
			off?.();
			mql?.removeEventListener?.("change", syncMode);
			window.removeEventListener("resize", syncMode);
		};
	}, []);

	useEffect(() => {
		if (!IS_ELECTRON) return;
		const onResize = () => setNarrow(window.innerWidth < SIDEBAR_AUTOCLOSE);
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const pathname = usePathname();
	const activeSessionKind = useActiveSessionKind();
	const close = useCallback(() => setSheet(null), []);
	const toggle = useCallback(() => {
		setSheet((cur) => {
			if (cur) return null;
			if (pathname?.startsWith("/curricula")) return "curricula";
			if (pathname?.startsWith("/chat/") && activeSessionKind === "practice") return "practice";
			return "lessons";
		});
	}, [pathname, activeSessionKind]);
	const toggleSheet = useCallback(
		(target: Exclude<RailSheet, null>) => setSheet((cur) => (cur === target ? null : target)),
		[],
	);

	// ⌘B: toggle the Lessons sheet via the shared kbdEventForAction helper.
	useEffect(() => {
		const event = kbdEventForAction("toggle-sidebar");
		const onToggle = () => toggle();
		window.addEventListener(event, onToggle);
		return () => window.removeEventListener(event, onToggle);
	}, [toggle]);

	// Listen to plugin side-panel open/close/toggle commands on the left side.
	const registry = useOptionalSidebarRegistry();
	const { notifyOpenChange } = useSidebarRegistryActions();
	useEffect(() => {
		if (!registry) return;
		return registry.subscribeCommands((cmd) => {
			if (cmd.side !== "left") return;
			if (cmd.type === "open") setSheet(cmd.id as RailSheet);
			else if (cmd.type === "close") setSheet((cur) => (!cmd.id || cur === cmd.id ? null : cur));
			else if (cmd.type === "toggle") setSheet((cur) => (cur === cmd.id ? null : (cmd.id as RailSheet)));
		});
	}, [registry]);
	useEffect(() => {
		notifyOpenChange("left", sheet);
	}, [sheet, notifyOpenChange]);

	const layoutValue = useMemo<SidebarLayoutValue>(() => ({ mode, mounted }), [mode, mounted]);
	const value = useMemo<SidebarContextValue>(
		() => ({ open, sheet, mode, mounted, toggle, toggleSheet, close }),
		[open, sheet, mode, mounted, toggle, toggleSheet, close],
	);

	return (
		<SidebarLayoutContext value={layoutValue}>
		<SidebarContext value={value}>
			{/* transitions gated on mount: no slide-in flash on page load;
			    overflow-x-clip prevents GPU-sliding right sidebars from creating a horizontal scrollbar */}
			<div className={cn("flex h-dvh overflow-x-clip", mounted && "[&_.sidebar-motion]:transition-[width,margin,opacity]")}>{children}</div>
		</SidebarContext>
		</SidebarLayoutContext>
	);
}

/**
 * Hamburger for page headers — only visible when the sidebar is closed on narrow widths.
 * Stays mounted so its width+margin animate in lockstep with the sidebar's own transition.
 */
export function SidebarToggle() {
	const { open, toggle } = useSidebar();
	return (
		<span
			className={cn(
				"sidebar-motion lh-no-drag relative flex h-9 shrink-0 overflow-hidden duration-200 min-[760px]:hidden",
				open ? "w-0 -mr-3" : "w-9 mr-0 lh-closed-toggle",
			)}
		>
			<Hint label="Open sidebar" action="toggle-sidebar">
				<Button
					variant="ghost"
					size="icon"
					aria-label="Open sidebar"
					aria-hidden={open}
					tabIndex={open ? -1 : 0}
					onClick={toggle}
					className={cn("sidebar-motion duration-200", open ? "pointer-events-none opacity-0" : "opacity-100")}
				>
					<PanelLeftOpenIcon className="size-4" />
				</Button>
			</Hint>
		</span>
	);
}
