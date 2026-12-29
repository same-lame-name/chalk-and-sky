"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useActivity } from "@/components/activity-dock";
import { useServerEvent } from "@/components/server-events";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";

/**
 * Room title state, inline rename (`commitRename`, F2 keyboard shortcut),
 * post-Turn-1 auto-title bloom animation, and cross-surface `lh:chat-renamed` /
 * `chats-changed` synchronization.
 */
export function useChatTitle({
	chatId,
	initialTitle,
	scopeRef,
	controller,
	onRenameCommit,
}: {
	chatId: string;
	initialTitle: string;
	scopeRef: RefObject<HTMLDivElement | null>;
	controller: InteractionLayersController | null;
	onRenameCommit?: (nextTitle: string) => Promise<void> | void;
}) {
	const [titleText, setTitleText] = useState(initialTitle);
	const titleTextRef = useRef(titleText);
	titleTextRef.current = titleText;
	useEffect(() => {
		titleTextRef.current = initialTitle;
		setTitleText(initialTitle);
	}, [initialTitle]);
	const [titleSettleSeq, setTitleSettleSeq] = useState(0);
	const [titleBlooming, setTitleBlooming] = useState(false);
	const titleBloomTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const [lockedTitleWidthPx, setLockedTitleWidthPx] = useState<number | null>(null);
	const titleButtonRef = useRef<HTMLButtonElement | null>(null);
	const titleInputRef = useRef<HTMLInputElement | null>(null);
	const { feed: activityFeed } = useActivity();
	const isNamingRoom = (activityFeed.autoTitles ?? []).some((run) => run.chatId === chatId);

	const beginRename = useCallback(() => {
		const width = titleButtonRef.current?.getBoundingClientRect().width;
		setLockedTitleWidthPx(width && width > 0 ? Math.ceil(width) : null);
		setTitleDraft(titleText);
		setRenaming(true);
	}, [titleText]);

	useEffect(() => {
		return () => {
			if (titleBloomTimerRef.current) clearTimeout(titleBloomTimerRef.current);
		};
	}, []);

	const commitRename = useCallback(
		async (next: string) => {
			setRenaming(false);
			setLockedTitleWidthPx(null);
			const t = next.trim();
			if (t === "" || t === titleText) return; // empty commit = discard
			try {
				if (onRenameCommit) {
					await onRenameCommit(t);
					setTitleText(t);
					return;
				}
				const res = await fetch(`/api/chats/${chatId}`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: t }),
				});
				if (!res.ok) throw new Error(`rename failed: ${res.status}`);
				setTitleText(t);
				window.dispatchEvent(
					new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: t } }),
				);
			} catch (err) {
				console.error("rename failed:", err); // keep the old title
			}
		},
		[chatId, onRenameCommit, titleText],
	);

	// Select-all when edit mode opens: the click means "replace", so the whole title highlights on entry.
	useEffect(() => {
		if (renaming) {
			const el = titleInputRef.current;
			if (el) {
				el.focus();
				el.select();
			}
		}
	}, [renaming]);

	// F2 opens the title rename (the chat header owns the editing state).
	useEffect(() => {
		const onRename = () => {
			if (!isInteractionScopeEligible(scopeRef.current, controller)) return;
			beginRename();
		};
		window.addEventListener("lh:kbd-rename-session", onRename);
		return () => window.removeEventListener("lh:kbd-rename-session", onRename);
	}, [beginRename, scopeRef, controller]);

	// Sync when renamed from the sidebar's inline rename row.
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			if (id === chatId) setTitleText((prev) => (title !== prev ? title : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, [chatId]);

	// Keep the open Board Header in sync when server-side post-Turn-1 auto-titling renames this session.
	const applyServerTitle = useCallback((nextTitle: string) => {
		if (!nextTitle || nextTitle === titleTextRef.current) return;
		titleTextRef.current = nextTitle;
		setTitleText(nextTitle);
		setTitleSettleSeq((seq) => seq + 1);
		setTitleBlooming(true);
		if (titleBloomTimerRef.current) clearTimeout(titleBloomTimerRef.current);
		titleBloomTimerRef.current = setTimeout(() => {
			titleBloomTimerRef.current = null;
			setTitleBlooming(false);
		}, 750);
	}, []);

	const refreshTitleFromServer = useCallback(() => {
		if (renaming) return;
		fetch(`/api/chats/${encodeURIComponent(chatId)}`, { cache: "no-store" })
			.then((r) => (r.ok ? (r.json() as Promise<{ title?: string }>) : null))
			.then((data) => {
				if (data?.title) applyServerTitle(data.title);
			})
			.catch(() => {});
	}, [chatId, renaming, applyServerTitle]);

	useServerEvent("chats-changed", (p) => {
		if (renaming) return;
		if (p.chatId && p.chatId !== chatId) return;
		if (p.chatId === chatId && p.title) {
			applyServerTitle(p.title);
			return;
		}
		refreshTitleFromServer();
	});

	// Catch up if auto-title finished right before SSE attached on initial mount.
	useEffect(() => {
		const timer = setTimeout(() => {
			refreshTitleFromServer();
		}, 1200);
		return () => clearTimeout(timer);
	}, [chatId, refreshTitleFromServer]);

	const startRenaming = useCallback(() => {
		beginRename();
	}, [beginRename]);

	const cancelRenaming = useCallback(() => {
		setRenaming(false);
		setLockedTitleWidthPx(null);
	}, []);

	return {
		titleText,
		titleSettleSeq,
		titleBlooming,
		isNamingRoom,
		renaming,
		titleDraft,
		lockedTitleWidthPx,
		setTitleDraft,
		titleButtonRef,
		titleInputRef,
		commitRename,
		startRenaming,
		cancelRenaming,
	};
}
