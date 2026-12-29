"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useConversationScroll, type ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import type { TranscriptJumpOptions } from "@/components/transcript-viewport-controller";
import { messageAnchorId, messageIdFromHash } from "@/src/core";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type SessionScrollContext = Pick<
	ConversationScrollContextValue,
	"scrollRef" | "stopScroll" | "jumpToTarget"
>;

/**
 * Single unified target-jump seam (Initiative 18): delegates directly to
 * `TranscriptViewportController.jumpToTarget()` so hash deep links, Find
 * matches, citation jumps, and Plan steps share one viewport owner, respect
 * dock/TopBar clearance, and cancel in 0ms on manual user scroll.
 */
export function scrollSessionTarget(
	target: Range | HTMLElement,
	scope: HTMLElement,
	context: SessionScrollContext | null,
	opts?: Omit<TranscriptJumpOptions, "scope">,
): void {
	if (!context) return;
	void context.jumpToTarget(target, {
		align: opts?.align ?? "top",
		instant: opts?.instant ?? true,
		highlight: opts?.highlight ?? "none",
		scope,
	});
}

const WATCHDOG_MS = 10_000;

/**
 * Hash deep-link navigator (`#message-<id>`).
 * Retires the legacy 64ms / 19.2s `setInterval` poller in favor of:
 *   1. Pre-paint synchronous jump inside `useLayoutEffect` when the anchor is
 *      already mounted on initial SSR.
 *   2. Event-driven `MutationObserver` on the transcript scroller (only while
 *      a hash target is pending, e.g. waiting for `ensureEarlierHistoryLoaded`
 *      or hydration) that disconnects the instant the target settles or the
 *      user manually scrolls.
 */
export function SessionMessageNavigation() {
	const context = useConversationScroll();
	const contextRef = useRef(context);
	contextRef.current = context;
	const lastJump = useRef<{ hash: string; target: HTMLElement } | null>(null);
	const userCancelledHashRef = useRef<string | null>(null);

	const jump = useCallback((instant = true): boolean => {
		const { scrollRef, jumpToTarget } = contextRef.current;
		const hash = typeof window !== "undefined" ? (window.location?.hash ?? "") : "";
		const messageId = messageIdFromHash(hash);
		const main = scrollRef.current;
		const escapedId =
			messageId && typeof CSS !== "undefined" && typeof CSS.escape === "function"
				? CSS.escape(messageId)
				: (messageId ?? "").replace(/"/g, '\\"');
		const target =
			messageId && main
				? document.getElementById(messageAnchorId(messageId)) ??
					main.querySelector<HTMLElement>(`[data-source-message-id="${escapedId}"]`)
				: null;
		if (!main || !target || !main.contains(target)) return false;
		if (userCancelledHashRef.current === hash) return true;
		if (lastJump.current?.hash === hash && lastJump.current.target === target) return true;
		lastJump.current = { hash, target };
		void jumpToTarget(target, {
			align: "center",
			instant,
			highlight: "step-arrival",
			scope: main,
		});
		return true;
	}, []);

	// If the learner scrolls manually while a hash is present, yield immediately
	// and never snap them back on subsequent DOM mutations.
	useEffect(() => {
		return context.subscribeUserScroll(() => {
			const hash = typeof window !== "undefined" ? (window.location?.hash ?? "") : "";
			if (hash) {
				userCancelledHashRef.current = hash;
			}
		});
	}, [context.subscribeUserScroll]);

	const activeWatcherRef = useRef<(() => void) | null>(null);

	const startHashWatch = useCallback(
		(targetHash: string, instant: boolean): (() => void) => {
			activeWatcherRef.current?.();
			activeWatcherRef.current = null;
			if (!targetHash || !messageIdFromHash(targetHash)) return () => {};
			const main = contextRef.current.scrollRef.current;
			const observeTarget = main ?? (typeof document !== "undefined" ? document.body : null);
			const landed = jump(instant);
			if (!observeTarget) return () => {};

			let settled = landed;
			let observer: MutationObserver | null = null;
			let settleTimer: number | null = null;
			const disconnect = () => {
				observer?.disconnect();
				observer = null;
				if (settleTimer !== null) {
					window.clearTimeout(settleTimer);
					settleTimer = null;
				}
				if (activeWatcherRef.current === disconnect) {
					activeWatcherRef.current = null;
				}
			};

			// Watch briefly even after first match in case initial record adoption
			// or async history fetch mounts/swaps the anchor DOM node, then disconnect cleanly.
			if (typeof MutationObserver !== "undefined") {
				observer = new MutationObserver(() => {
					const currentHash = window.location?.hash ?? "";
					if (currentHash !== targetHash || userCancelledHashRef.current === targetHash) {
						disconnect();
						return;
					}
					const hit = jump(instant);
					if (hit && !settled) {
						settled = true;
						if (settleTimer !== null) window.clearTimeout(settleTimer);
						settleTimer = window.setTimeout(disconnect, 1200);
					}
				});
				observer.observe(observeTarget, { childList: true, subtree: true });
			}
			settleTimer = window.setTimeout(disconnect, settled ? 1200 : WATCHDOG_MS);
			activeWatcherRef.current = disconnect;
			return disconnect;
		},
		[jump],
	);

	// Pre-paint arrival on mount + bounded MutationObserver fallback when earlier
	// history or hydration mounts the target asynchronously.
	useIsoLayoutEffect(() => {
		const initialHash = typeof window !== "undefined" ? (window.location?.hash ?? "") : "";
		if (!initialHash) return;
		return startHashWatch(initialHash, true);
	}, [startHashWatch]);

	useEffect(() => {
		const onHash = () => {
			lastJump.current = null;
			userCancelledHashRef.current = null;
			const nextHash = typeof window !== "undefined" ? (window.location?.hash ?? "") : "";
			startHashWatch(nextHash, false);
		};
		window.addEventListener("hashchange", onHash);
		window.addEventListener("popstate", onHash);
		window.addEventListener("lh:message-hash-jump", onHash);
		return () => {
			activeWatcherRef.current?.();
			window.removeEventListener("hashchange", onHash);
			window.removeEventListener("popstate", onHash);
			window.removeEventListener("lh:message-hash-jump", onHash);
		};
	}, [startHashWatch]);

	return null;
}
