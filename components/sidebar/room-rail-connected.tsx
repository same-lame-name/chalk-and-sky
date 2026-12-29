"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import {
	BookOpenIcon,
	HomeIcon,
	MoonIcon,
	SearchIcon,
	SettingsIcon,
	SunIcon,
	TargetIcon,
} from "lucide-react";
import {
	CurriculaPathIcon,
	KnowledgeConstellationIcon,
	RoomRail,
	type RailSessionRoomDoor,
	type RailSheet,
} from "@/components/room-rail";
import { usePluginSidePanels } from "@/components/sidebar-registry";
import { preloadSettingsDialog, useSettingsDialog } from "@/components/settings/settings-dialog-host.tsx";
import { useActiveSessionKind } from "@/components/active-session-context";
import { usePlugins } from "@/components/plugins";
import { activePluginSessionModes, type SessionModeSpec } from "@/components/plugin-chrome";
import { useLightSwitch, useSidebar } from "@/components/sidebar/sidebar-context";
import { cn } from "@/lib/utils";
import { kbdEventForAction, normalizeChatKind, type ChatKind } from "@/src/core";

/** Compact mobile/narrow room navigation bar (<760px where RoomRail hides). */
export function NarrowRoomNav({
	pathname,
	sheet,
	activeThemeMode,
	onClose,
	onNavigate,
	onToggleSheet,
	onSwitchLights,
	onOpenSettings,
	onSearch,
}: {
	pathname: string;
	sheet: RailSheet;
	activeThemeMode: string;
	onClose: () => void;
	onNavigate: (href: string) => void;
	onToggleSheet: (target: Exclude<RailSheet, null>) => void;
	onSwitchLights: () => void;
	onOpenSettings: () => void;
	onSearch?: () => void;
}) {
	return (
		<nav
			aria-label="Rooms"
			data-testid="narrow-room-nav"
			className="mb-2.5 grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-1 rounded-xl border border-[var(--line)] bg-[var(--board)] p-1 font-ui text-xs min-[760px]:hidden"
		>
			<button
				type="button"
				onClick={() => {
					onClose();
					onNavigate("/");
				}}
				className={cn(
					"flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-colors",
					pathname === "/" ? "bg-[var(--ink-wash)] font-medium text-[var(--ink)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
				)}
			>
				<HomeIcon aria-hidden="true" className="size-3.5" />
				<span>Home</span>
			</button>
			<button
				type="button"
				data-testid="narrow-rail-curricula"
				onClick={() => {
					if (sheet !== "curricula") onToggleSheet("curricula");
				}}
				className={cn(
					"flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-colors",
					sheet === "curricula" ? "bg-[var(--ink-wash)] font-medium text-[var(--ink)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
				)}
			>
				<CurriculaPathIcon className="size-3.5" />
				<span>Curricula</span>
			</button>
			<button
				type="button"
				onClick={() => {
					if (sheet !== "lessons") onToggleSheet("lessons");
				}}
				className={cn(
					"flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-colors",
					sheet === "lessons" ? "bg-[var(--ink-wash)] font-medium text-[var(--ink)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
				)}
			>
				<BookOpenIcon aria-hidden="true" className="size-3.5" />
				<span>Lessons</span>
			</button>
			<button
				type="button"
				onClick={() => {
					if (sheet !== "practice") onToggleSheet("practice");
				}}
				className={cn(
					"flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-colors",
					sheet === "practice" ? "bg-[var(--ink-wash)] font-medium text-[var(--ink)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
				)}
			>
				<TargetIcon aria-hidden="true" className="size-3.5" />
				<span>Practice</span>
			</button>
			<button
				type="button"
				onClick={() => {
					onClose();
					onNavigate("/knowledge");
				}}
				className={cn(
					"flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-colors",
					pathname.startsWith("/knowledge") ? "bg-[var(--ink-wash)] font-medium text-[var(--ink)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
				)}
			>
				<KnowledgeConstellationIcon className="size-3.5" />
				<span>Sky</span>
			</button>
			{onSearch && (
				<button
					type="button"
					data-testid="narrow-rail-search"
					onClick={() => {
						onClose();
						onSearch();
					}}
					className="flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
				>
					<SearchIcon aria-hidden="true" className="size-3.5" />
					<span>Search</span>
				</button>
			)}
			<button
				type="button"
				onClick={onSwitchLights}
				className="flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
			>
				{activeThemeMode === "dark" ? <SunIcon aria-hidden="true" className="size-3.5" /> : <MoonIcon aria-hidden="true" className="size-3.5" />}
				<span>{activeThemeMode === "dark" ? "Paper" : "Chalk"}</span>
			</button>
			<button
				type="button"
				onClick={() => {
					onClose();
					onOpenSettings();
				}}
				className="flex h-11 touch-manipulation cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
			>
				<SettingsIcon aria-hidden="true" className="size-3.5" />
				<span>Settings</span>
			</button>
		</nav>
	);
}

/** The left RoomRail connected to active route, sheets, plugin doors, and appearance lights. */
export function RoomRailConnected() {
	const pathname = usePathname();
	const { sheet, toggleSheet, close } = useSidebar();
	const leftPluginPanels = usePluginSidePanels("left");
	const { open: openSettings } = useSettingsDialog();
	const activeSessionKind = useActiveSessionKind();
	const { snapshot } = usePlugins();
	const { activeTheme, switchLights } = useLightSwitch();
	const [draftMode, setDraftMode] = useState<ChatKind | null>(null);
	useEffect(() => {
		if (!pathname.startsWith("/chat/new")) {
			setDraftMode(null);
			return;
		}
		const m = new URLSearchParams(window.location.search).get("mode");
		setDraftMode(normalizeChatKind(m));
	}, [pathname]);
	const effectiveSessionKind = activeSessionKind ?? draftMode;
	const onChatRoute = pathname.startsWith("/chat/");
	const sessionRoomDoors = useMemo<RailSessionRoomDoor[]>(
		() =>
			activePluginSessionModes(snapshot.plugins)
				.filter((m): m is SessionModeSpec & { pluginId: string; dashboardViewId: string } => Boolean(m.pluginId && m.dashboardViewId))
				.map((m) => ({
					id: m.id,
					label: m.label,
					href: `/plugins/${encodeURIComponent(m.pluginId)}/${encodeURIComponent(m.dashboardViewId)}`,
					iconSvg: m.icon,
					active:
						pathname.startsWith(`/plugins/${encodeURIComponent(m.pluginId)}`) ||
						(onChatRoute && effectiveSessionKind === m.id),
					onClick: close,
				})),
		[snapshot.plugins, pathname, onChatRoute, effectiveSessionKind, close],
	);
	const pluginDoors = useMemo(
		() =>
			leftPluginPanels.map((panel) => ({
				id: panel.id,
				label: panel.label ?? panel.title,
				title: panel.title,
				iconSvg: panel.iconSvg,
				active: sheet === panel.id,
				badge: panel.badge,
				onClick: () => toggleSheet(panel.id as Exclude<RailSheet, null>),
			})),
		[leftPluginPanels, sheet, toggleSheet],
	);
	return (
		<RoomRail
			pathname={pathname}
			activeSheet={sheet}
			sessionRoomDoors={sessionRoomDoors}
			mode={activeTheme.mode === "dark" ? "dark" : "light"}
			activeSessionKind={effectiveSessionKind}
			pluginDoors={pluginDoors}
			onHome={close}
			onToggleLessons={() => toggleSheet("lessons")}
			onTogglePractice={() => toggleSheet("practice")}
			onToggleCurricula={() => toggleSheet("curricula")}
			onKnowledge={close}
			onSearch={() => window.dispatchEvent(new CustomEvent(kbdEventForAction("global-search")))}
			onSettings={() => openSettings("appearance")}
			onSettingsHover={preloadSettingsDialog}
			onSwitchLights={() => void switchLights()}
		/>
	);
}
