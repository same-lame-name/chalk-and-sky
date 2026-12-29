"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { readClientPrefJson, writeClientPrefJson } from "@/components/platform/client-prefs";
import { SESSION_DRAG_MIME } from "@/components/sidebar/sidebar-session-row";

export const NOTEBOOK_COLLAPSED_KEY = "lh:notebook-collapsed";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Persisted set of collapsed Notebook (and loose-tray) IDs in the sidebar drawer. */
export function useCollapsedNotebooks() {
	const [collapsedNotebooks, setCollapsedNotebooks] = useState<Set<string>>(() => new Set());
	const [hydrated, setHydrated] = useState(false);

	// Run synchronously before first painted frame on the client to eliminate the
	// 1-frame open -> collapse visual flash while keeping SSR HTML mismatch-free.
	useIsomorphicLayoutEffect(() => {
		const ids = readClientPrefJson<string[]>(
			NOTEBOOK_COLLAPSED_KEY,
			(parsed) => (Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : null),
			[],
		);
		if (ids.length > 0) setCollapsedNotebooks(new Set(ids));
		setHydrated(true);
	}, []);

	const toggleNotebookCollapsed = useCallback((folderId: string) => {
		setCollapsedNotebooks((prev) => {
			const next = new Set(prev);
			if (next.has(folderId)) next.delete(folderId);
			else next.add(folderId);
			writeClientPrefJson(NOTEBOOK_COLLAPSED_KEY, [...next]);
			return next;
		});
	}, []);

	const setAllCollapsed = useCallback((keys: readonly string[], collapse: boolean) => {
		if (keys.length === 0) return;
		setCollapsedNotebooks((prev) => {
			const next = new Set(prev);
			for (const key of keys) {
				if (collapse) next.add(key);
				else next.delete(key);
			}
			writeClientPrefJson(NOTEBOOK_COLLAPSED_KEY, [...next]);
			return next;
		});
	}, []);

	const pruneCollapsed = useCallback((validKeys: ReadonlySet<string>) => {
		setCollapsedNotebooks((prev) => {
			let changed = false;
			const next = new Set<string>();
			for (const id of prev) {
				if (validKeys.has(id)) next.add(id);
				else changed = true;
			}
			if (!changed) return prev;
			writeClientPrefJson(NOTEBOOK_COLLAPSED_KEY, [...next]);
			return next;
		});
	}, []);

	return { collapsedNotebooks, hydrated, toggleNotebookCollapsed, setAllCollapsed, pruneCollapsed };
}

/**
 * HTML5 drag-and-drop state for dragging session rows into a Notebook group
 * (`targetFolderId: string`) or back into the Loose tray (`targetFolderId: null`).
 */
export function useSidebarSessionDrop(onMoveChat?: (chatId: string, folderId: string | null) => void) {
	const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);

	const dropHandlers = useCallback(
		(targetFolderId: string | null) =>
			onMoveChat
				? {
						onDragOver: (e: React.DragEvent) => {
							if (!Array.from(e.dataTransfer.types).includes(SESSION_DRAG_MIME)) return;
							e.preventDefault();
							e.stopPropagation();
							e.dataTransfer.dropEffect = "move";
							setDropTarget(targetFolderId);
						},
						onDragLeave: (e: React.DragEvent) => {
							if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
							setDropTarget((prev) => (prev === targetFolderId ? undefined : prev));
						},
						onDrop: (e: React.DragEvent) => {
							const chatId = e.dataTransfer.getData(SESSION_DRAG_MIME);
							setDropTarget(undefined);
							if (!chatId) return;
							e.preventDefault();
							e.stopPropagation();
							onMoveChat(chatId, targetFolderId);
						},
					}
				: {},
		[onMoveChat],
	);

	return { dropTarget, dropHandlers };
}
