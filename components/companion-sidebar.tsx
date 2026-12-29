"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { BlocksIcon } from "lucide-react";
import { PluginSidePanelMount, SidebarPanel, type SidebarPanelTab } from "@/components/sidebar-panel";
import { SafeSvgIcon } from "@/components/platform/safe-svg-icon";
import { usePluginSidePanels, useSidebarRegistryActions } from "@/components/sidebar-registry";
import { VOICE } from "@/components/teacher-voice";
import {
	resolveActivePanelId,
	resolveSidebarWidthPx,
	type SidebarMode,
	type SidebarPanelDescriptor,
	type SidebarPanelWidth,
} from "@/src/core";

export interface CompanionPanelItem {
	id: string;
	label: string;
	title: string;
	icon?: ReactNode;
	badge?: string | number;
	width?: SidebarPanelWidth;
	headerAction?: ReactNode;
	content: ReactNode;
}

export interface CompanionSidebarProps {
	panels: readonly CompanionPanelItem[];
	open: boolean;
	activeId: string | null;
	onSelect: (id: string) => void;
	onClose: () => void;
	mode: SidebarMode;
	mounted: boolean;
	initialWidthPx?: number | null;
	ssrInlineMinWidth?: 960 | 1180;
	className?: string;
}

/**
 * Unified collapsible Right Companion Panel hosting `Today's plan`, docked
 * `Side question`, and any plugin-registered right sidebars inside one shared
 * `SidebarPanel` slot — never stacking two sidebars on the right edge.
 */
export function CompanionSidebar({
	panels,
	open,
	activeId,
	onSelect,
	onClose,
	mode,
	mounted,
	initialWidthPx,
	ssrInlineMinWidth,
	className,
}: CompanionSidebarProps) {
	const rightPluginPanels = usePluginSidePanels("right");
	const { notifyOpenChange } = useSidebarRegistryActions();

	const descriptors: SidebarPanelDescriptor[] = useMemo(
		() => [
			...panels.map((p, idx) => ({
				id: p.id,
				side: "right" as const,
				title: p.title,
				label: p.label,
				badge: p.badge,
				width: p.width,
				order: idx,
				source: "core" as const,
			})),
			...rightPluginPanels,
		],
		[panels, rightPluginPanels],
	);

	const resolvedActiveId = resolveActivePanelId(descriptors, activeId);
	const activeCore = panels.find((p) => p.id === resolvedActiveId) ?? null;
	const activePlugin = rightPluginPanels.find((p) => p.id === resolvedActiveId) ?? null;
	const activeDescriptor = descriptors.find((d) => d.id === resolvedActiveId) ?? null;

	useEffect(() => {
		notifyOpenChange("right", open ? resolvedActiveId : null);
	}, [open, resolvedActiveId, notifyOpenChange]);

	if (descriptors.length === 0) return null;

	const widthPx = resolveSidebarWidthPx("right", activeDescriptor?.width ?? "default");
	const tabs: SidebarPanelTab[] = [
		...panels.map((p) => ({
			id: p.id,
			label: p.label,
			icon: p.icon,
			badge: p.badge,
			active: p.id === resolvedActiveId,
			onSelect: () => onSelect(p.id),
		})),
		...rightPluginPanels.map((p) => ({
			id: p.id,
			label: p.label ?? p.title,
			icon: p.iconSvg ? (
				<SafeSvgIcon svg={p.iconSvg} className="size-3.5 [&>svg]:size-3.5" />
			) : (
				<BlocksIcon aria-hidden="true" className="size-3.5" />
			),
			badge: p.badge,
			active: p.id === resolvedActiveId,
			onSelect: () => onSelect(p.id),
		})),
	];

	return (
		<SidebarPanel
			side="right"
			open={open}
			mode={mode}
			mounted={mounted}
			widthPx={widthPx}
			ariaLabel={activeDescriptor?.title ?? VOICE.plan.title}
			testId="companion-sidebar"
			scrimTestId="companion-scrim"
			onClose={onClose}
			title={activeDescriptor?.title ?? VOICE.plan.title}
			headerActions={activeCore?.headerAction}
			tabs={tabs}
			collapseLabel={VOICE.sidebar.collapseRight}
			collapseShortcutAction="toggle-companion"
			wcoTopClearance={mode === "overlay"}
			initialWidthPx={initialWidthPx}
			ssrInlineMinWidth={ssrInlineMinWidth}
			className={className}
		>
			{activePlugin ? (
				<PluginSidePanelMount element={activePlugin.hostElement} />
			) : (
				activeCore?.content ?? null
			)}
		</SidebarPanel>
	);
}
