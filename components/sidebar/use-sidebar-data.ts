"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useServerEvent, useServerResync } from "@/components/server-events";
import type { ChatListItem, OrganizationAction, SourceDirectory } from "@/src/core";

/**
 * Owns live session list + notebook directory fetching, SSE/window liveness
 * synchronization, rename commits, and notebook organization mutations.
 */
export function useSidebarData({
	open,
	pathname,
}: {
	open: boolean;
	pathname: string;
}) {
	const [chats, setChats] = useState<ChatListItem[] | null>(null);
	const [directory, setDirectory] = useState<SourceDirectory | null>(null);
	const [notebookError, setNotebookError] = useState<string | null>(null);

	const refreshInFlightRef = useRef(false);
	const lastChatsJsonRef = useRef<string | null>(null);
	const lastDirJsonRef = useRef<string | null>(null);
	const refresh = useCallback(async () => {
		if (refreshInFlightRef.current) return;
		refreshInFlightRef.current = true;
		try {
			const [chatsRes, sourcesRes] = await Promise.all([
				fetch("/api/chats", { cache: "no-store" }),
				fetch("/api/graph/sources", { cache: "no-store" }).catch(() => null),
			]);
			if (chatsRes.ok) {
				const raw = await chatsRes.text();
				if (raw !== lastChatsJsonRef.current) {
					lastChatsJsonRef.current = raw;
					const d = JSON.parse(raw) as { chats: ChatListItem[] };
					setChats(d.chats);
				}
			}
			if (sourcesRes?.ok) {
				const raw = await sourcesRes.text();
				if (raw !== lastDirJsonRef.current) {
					lastDirJsonRef.current = raw;
					const dir = JSON.parse(raw) as SourceDirectory;
					setDirectory(dir);
				}
			}
		} catch {
			setChats((prev) => prev ?? []);
		} finally {
			refreshInFlightRef.current = false;
		}
	}, []);

	const mutateOrganization = useCallback(
		async (action: OrganizationAction): Promise<(SourceDirectory & { createdFolderId?: string }) | null> => {
			setNotebookError(null);
			try {
				const res = await fetch("/api/graph/sources", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(action),
				});
				const payload = (await res.json().catch(() => null)) as
					| (SourceDirectory & { createdFolderId?: string; error?: string })
					| null;
				if (!res.ok) {
					setNotebookError(payload?.error ?? "Could not update notebooks.");
					return null;
				}
				if (payload?.organization) setDirectory(payload);
				return payload;
			} catch {
				setNotebookError("Could not reach the server to update notebooks.");
				return null;
			}
		},
		[],
	);

	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, title } : c)) : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, []);

	const chatsRef = useRef(chats);
	chatsRef.current = chats;
	useEffect(() => {
		const onTurnState = (e: Event) => {
			const { id, running } = (e as CustomEvent<{ id: string; running: boolean }>).detail;
			if (running) {
				if (chatsRef.current?.some((c) => c.id === id)) {
					setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: true } : c)) : prev));
				} else {
					void refresh();
				}
				return;
			}
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: false } : c)) : prev));
			void refresh();
		};
		window.addEventListener("lh:turn-state", onTurnState);
		return () => window.removeEventListener("lh:turn-state", onTurnState);
	}, [refresh]);

	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	const eventDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const scheduleEventRefresh = () => {
		if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		eventDebounceRef.current = setTimeout(() => {
			eventDebounceRef.current = undefined;
			void refreshRef.current();
		}, 250);
	};

	useServerEvent("chats-changed", (p) => {
		if (p.chatId && p.title) {
			setChats((prev) =>
				prev ? prev.map((c) => (c.id === p.chatId ? { ...c, title: p.title! } : c)) : prev,
			);
		}
		scheduleEventRefresh();
	});
	useServerEvent("sources-changed", scheduleEventRefresh);
	useServerEvent("turn-started", ({ chatId }) => {
		if (chatsRef.current?.some((c) => c.id === chatId)) {
			setChats((prev) => (prev ? prev.map((c) => (c.id === chatId ? { ...c, busy: true } : c)) : prev));
		} else {
			scheduleEventRefresh();
		}
	});
	useServerEvent("turn-settled", ({ chatId }) => {
		setChats((prev) => (prev ? prev.map((c) => (c.id === chatId ? { ...c, busy: false } : c)) : prev));
		scheduleEventRefresh();
	});
	useServerEvent("compaction-changed", ({ chatId, running }) => {
		if (chatsRef.current?.some((c) => c.id === chatId)) {
			setChats((prev) => (prev ? prev.map((c) => (c.id === chatId ? { ...c, compacting: running } : c)) : prev));
		} else {
			scheduleEventRefresh();
		}
	});
	useServerResync(() => void refreshRef.current());
	useEffect(
		() => () => {
			if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		},
		[],
	);

	// Pre-warm sidebar sessions & notebooks once during idle after initial page load
	// so even the very first sidebar open glides at 120fps with zero mount/fetch stall.
	useEffect(() => {
		if (chatsRef.current !== null) return;
		const timer = window.setTimeout(() => {
			if (chatsRef.current === null) void refresh();
		}, 600);
		return () => window.clearTimeout(timer);
	}, [refresh]);

	useEffect(() => {
		if (!open) return;
		// When we already have warm cached chats, defer background refresh past
		// the 220ms slide so opening the sidebar never stutters mid-glide.
		if (chatsRef.current !== null) {
			const timer = window.setTimeout(() => void refresh(), 280);
			return () => window.clearTimeout(timer);
		}
		void refresh();
	}, [open, pathname, refresh]);

	const commitRename = useCallback(async (id: string, next: string) => {
		const t = next.trim();
		if (t === "") return;
		try {
			const res = await fetch(`/api/chats/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: t }),
			});
			if (!res.ok) throw new Error(`rename failed: ${res.status}`);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id, title: t } }));
		} catch (err) {
			console.error("rename failed:", err);
		}
	}, []);

	return {
		chats,
		setChats,
		directory,
		setDirectory,
		notebookError,
		setNotebookError,
		refresh,
		mutateOrganization,
		commitRename,
	};
}
