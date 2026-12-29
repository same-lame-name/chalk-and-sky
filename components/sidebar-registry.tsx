"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { SidebarPanelDescriptor, SidebarSide } from "@/src/core";

export interface RegisteredPluginSidePanel extends SidebarPanelDescriptor {
	source: "plugin";
	hostElement: HTMLElement;
	defaultOpen?: boolean;
	onOpenChange?: (open: boolean) => void;
}

export type SidebarRegistryCommand =
	| { type: "open"; side: SidebarSide; id: string }
	| { type: "close"; side: SidebarSide; id?: string }
	| { type: "toggle"; side: SidebarSide; id: string };

export interface SidebarRegistryStore {
	subscribe(listener: () => void): () => void;
	getSnapshot(): readonly RegisteredPluginSidePanel[];
	register(panel: RegisteredPluginSidePanel): () => void;
	update(id: string, patch: Partial<Omit<RegisteredPluginSidePanel, "id" | "source" | "hostElement">>): void;
	notifyOpenChange(side: SidebarSide, activeId: string | null): void;
	subscribeCommands(listener: (cmd: SidebarRegistryCommand) => void): () => void;
	dispatchCommand(cmd: SidebarRegistryCommand): void;
}

/** Reactive registry bridging plugin-registered left/right side panels with host sidebars. */
export function createSidebarRegistryStore(): SidebarRegistryStore {
	let panels: readonly RegisteredPluginSidePanel[] = [];
	const listeners = new Set<() => void>();
	const commandListeners = new Set<(cmd: SidebarRegistryCommand) => void>();
	const openState = new Map<string, boolean>();
	const publish = () => {
		for (const listener of listeners) listener();
	};
	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot() {
			return panels;
		},
		register(panel) {
			const without = panels.filter((entry) => entry.id !== panel.id);
			panels = [...without, panel].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title));
			openState.set(panel.id, false);
			publish();
			return () => {
				if (!panels.some((entry) => entry.id === panel.id)) return;
				panels = panels.filter((entry) => entry.id !== panel.id);
				openState.delete(panel.id);
				publish();
			};
		},
		update(id, patch) {
			let changed = false;
			panels = panels.map((entry) => {
				if (entry.id !== id) return entry;
				changed = true;
				return { ...entry, ...patch };
			});
			if (changed) publish();
		},
		notifyOpenChange(side, activeId) {
			for (const panel of panels) {
				if (panel.side !== side) continue;
				const nextOpen = activeId === panel.id;
				if (openState.get(panel.id) !== nextOpen) {
					openState.set(panel.id, nextOpen);
					panel.onOpenChange?.(nextOpen);
				}
			}
		},
		subscribeCommands(listener) {
			commandListeners.add(listener);
			return () => {
				commandListeners.delete(listener);
			};
		},
		dispatchCommand(cmd) {
			for (const listener of commandListeners) listener(cmd);
		},
	};
}

const EMPTY_PANELS: readonly RegisteredPluginSidePanel[] = [];
const SidebarRegistryContext = createContext<SidebarRegistryStore | null>(null);

export function SidebarRegistryProvider({
	store,
	children,
}: {
	store?: SidebarRegistryStore | null;
	children: ReactNode;
}) {
	const fallback = useMemo(() => createSidebarRegistryStore(), []);
	return (
		<SidebarRegistryContext.Provider value={store ?? fallback}>
			{children}
		</SidebarRegistryContext.Provider>
	);
}

export function useOptionalSidebarRegistry(): SidebarRegistryStore | null {
	return useContext(SidebarRegistryContext);
}

const emptySubscribe = () => () => {};
const emptySnapshot = () => EMPTY_PANELS;

/** Subscribe to plugin-registered panels for one side ("left" or "right"). */
export function usePluginSidePanels(side: SidebarSide): readonly RegisteredPluginSidePanel[] {
	const store = useContext(SidebarRegistryContext);
	const all = useSyncExternalStore(
		store?.subscribe ?? emptySubscribe,
		store?.getSnapshot ?? emptySnapshot,
		emptySnapshot,
	);
	return useMemo(() => all.filter((panel) => panel.side === side), [all, side]);
}

/** Convenience command dispatcher for host components. */
export function useSidebarRegistryActions() {
	const store = useContext(SidebarRegistryContext);
	const notifyOpenChange = useCallback(
		(side: SidebarSide, activeId: string | null) => {
			store?.notifyOpenChange(side, activeId);
		},
		[store],
	);
	return { store, notifyOpenChange };
}
