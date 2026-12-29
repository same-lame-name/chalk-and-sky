"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { kbdEventForAction } from "@/src/core";
import { SettingsDialogProvider } from "@/components/settings/settings-dialog-host.tsx";
import { ActiveSessionProvider } from "@/components/active-session-context";
import { PluginWidgets } from "@/components/plugins";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import { InteractionLayersProvider } from "@/components/interaction-layers";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FileDropRegistryProvider } from "@/components/file-drop-context";
import { FilePathDropZone } from "@/components/file-path-drop-zone";
import { MarkdownReferenceProvider } from "@/components/platform/markdown-reference-context";
import { NavigationHistoryProvider } from "@/components/platform/navigation-history";
import { AppNavigationBar } from "@/components/platform/navigation-arrows";
import { RoomPendingOverlay } from "@/components/room-loading-shell";
import { trackInputModality } from "@/components/focus-hygiene";
import type { UpdateState } from "@/components/settings/update-settings.tsx";
import type { ChatGPTControlBridge, NativeSubscriptionControlBridge, ThemeMode } from "@/src/core";

import { SidebarProvider, SidebarToggle, useSidebar, useSidebarLayout, type SidebarContextValue } from "@/components/sidebar/sidebar-context";
import {
	LessonsKindFilter,
	RenameRow,
	SessionRow,
	recencyGroup,
	timeAgo,
	type SessionKindFilter,
} from "@/components/sidebar/sidebar-session-row";
import { LessonsList, collectVisibleNotebookChats } from "@/components/sidebar/sidebar-notebook-tree";
import { SessionsSidebar } from "@/components/sidebar/sessions-sidebar";
import { RoomRailConnected } from "@/components/sidebar/room-rail-connected";

export {
	SidebarProvider,
	SidebarToggle,
	useSidebar,
	useSidebarLayout,
	SessionRow,
	RenameRow,
	timeAgo,
	recencyGroup,
	LessonsKindFilter,
	LessonsList,
	collectVisibleNotebookChats,
	type SidebarContextValue,
	type SessionKindFilter,
};

declare global {
	interface Window {
		/** Preload bridge (electron/preload.cjs) — Electron only, absent in the browser. */
		lh?: {
			/** Read-only host OS; determines the native-control gutter. */
			platform?: string;
			/** Resolve an OS-backed File without copying/uploading its contents. */
			getPathForFile?: (file: File) => string;
			/** Choose one original directory path, without reading its contents. */
			chooseAttachmentFolder?: () => Promise<string | null>;
			/** Choose one local study document file path (PDF/Markdown/text), without copying bytes. */
			chooseAttachmentFile?: () => Promise<string | null>;
			/** Open the fixed app plugins directory in the native file manager. */
			openPluginsFolder?: () => Promise<void>;
			/** External Next desktop-dev uses the server's web connections. */
			subscriptionTransport?: "desktop" | "web";
			openSubscriptionBrowser?: (action: string) => Promise<void>;
			chatgpt?: ChatGPTControlBridge;
			subscriptions?: NativeSubscriptionControlBridge;
			expandWindow: () => void;
			/** Native chrome follows the active theme (theme wave): main sets
			 *  themeSource and repaints the window background / overlay. */
			setAppearance?: (a: { mode: ThemeMode; background: string }) => void;
			/** The zoom truth (owner round 7): subscribes to "lh:zoom" pushes; returns unsubscribe. */
			onZoom?: (cb: (factor: number) => void) => () => void;
			onNavigate?: (cb: (direction: "back" | "forward") => void) => () => void;
			getZoom?: () => Promise<number>;
			/** Observational update events and a snapshot for late subscribers. */
			onUpdateStatus?: (cb: (status: UpdateState) => void) => () => void;
			getUpdateState?: () => Promise<UpdateState>;
			/** Explicit manual check also downloads and stages available updates. */
			checkForUpdates?: () => Promise<void>;
			installUpdate?: () => void;
			onOpenSettings?: (cb: (section: string) => void) => () => void;
		};
	}
}

const CHAT_ROUTE = /^\/chat\/([^/]+)$/;

const LazyGlobalSearchDialog = dynamic(
	() => import("@/components/platform/global-search-dialog").then((m) => m.GlobalSearchDialog),
	{ ssr: false },
);

/** True when a client-side navigation enters a persisted lesson (/chat/<id>)
 *  from another route — excluding reloads (prevPath === null), same-chat URL
 *  updates, and promoting a /chat/new draft into its created session. */
export function isLessonSwitch(prevPath: string | null, nextPath: string | null): boolean {
	if (!prevPath || !nextPath || prevPath === nextPath) return false;
	const nextMatch = CHAT_ROUTE.exec(nextPath);
	if (!nextMatch || nextMatch[1] === "new") return false;
	if (prevPath === "/chat/new") return false;
	return true;
}

/** The app frame: rail + Lessons sheet + content. Rendered once in the root layout. */
export function AppShell({ children }: { children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
	const pathname = usePathname();
	const prevPathRef = useRef<string | null>(pathname);
	useEffect(() => trackInputModality(), []);
	useEffect(() => {
		const evName = kbdEventForAction("global-search");
		const onGlobalSearch = () => setGlobalSearchOpen((open) => !open);
		window.addEventListener(evName, onGlobalSearch);
		return () => window.removeEventListener(evName, onGlobalSearch);
	}, []);
	useEffect(() => {
		const prev = prevPathRef.current;
		prevPathRef.current = pathname;
		if (!prev || prev === pathname) return;
		const root = document.documentElement;
		if (isLessonSwitch(prev, pathname)) {
			root.dataset.lhWipe = "on";
			const timer = setTimeout(() => {
				delete root.dataset.lhWipe;
			}, 360);
			return () => {
				clearTimeout(timer);
				delete root.dataset.lhWipe;
			};
		}
		root.dataset.lhRoute = "on";
		const timer = setTimeout(() => {
			delete root.dataset.lhRoute;
		}, 180);
		return () => {
			clearTimeout(timer);
			delete root.dataset.lhRoute;
		};
	}, [pathname]);
	return (
		<HostRouteLifetimeProvider pathname={pathname}>
		<HostContentRootContext value={contentRoot}>
			<FileDropRegistryProvider globalGuard contentRoot={contentRoot}>
			<InteractionLayersProvider><TooltipProvider routeKey={pathname}><NavigationHistoryProvider><SettingsDialogProvider><ActiveSessionProvider><MarkdownReferenceProvider>
				<RoomRailConnected />
				<SessionsSidebar />
				<FilePathDropZone className="relative isolate min-w-0 flex-1" onContentRoot={setContentRoot}>
					{children}
					<RoomPendingOverlay />
					<AppNavigationBar />
				</FilePathDropZone>
				{/* The single document-level keydown listener (keyboard wave A) —
				    after the content in the tree, but it's window-level so order only
				    matters for the events it dispatches, never for DOM priority. */}
				<KeyboardShortcuts />
				{globalSearchOpen && (
					<LazyGlobalSearchDialog open={globalSearchOpen} onClose={() => setGlobalSearchOpen(false)} />
				)}
				<PluginWidgets />
			</MarkdownReferenceProvider></ActiveSessionProvider></SettingsDialogProvider></NavigationHistoryProvider></TooltipProvider></InteractionLayersProvider>
			</FileDropRegistryProvider>
		</HostContentRootContext>
		</HostRouteLifetimeProvider>
	);
}
