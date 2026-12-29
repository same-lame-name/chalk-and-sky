"use client";

import { useEffect, useLayoutEffect } from "react";
import { useConversationScroll } from "@/components/ai-elements/conversation";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrailleSpinner } from "@/components/braille-spinner";
import {
	isDockExpanded,
	isDockRevealPending,
	isProviderKeyRefusal,
	resolveActiveDockArrival,
	type ChatInput,
	type ModelSlotName,
} from "@/src/core";

/** useLayoutEffect that is silent during SSR (client components still render on the server in Next). */
export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The BYOK refusal envelope from the transport's error text: the
 *  DefaultChatTransport throws the 503 body VERBATIM as the error message,
 *  so the machine-readable {code, missing} shape survives to here. Real
 *  errors (any other text) read as null and keep the honest banner.
 *  Exported pure for tests. */
export function parseModelsRefusal(message: string | undefined): ModelSlotName[] | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; missing?: unknown };
		if (
			body.code === "models_not_configured" &&
			Array.isArray(body.missing) &&
			body.missing.every((s) => typeof s === "string")
		) {
			return body.missing as ModelSlotName[];
		}
		return null;
	} catch {
		return null;
	}
}

/** The provider-key refusal's transport seam (zero-keys wave): same discipline
 *  as parseModelsRefusal — the 503 body rides the thrown error message verbatim,
 *  so the envelope's own matcher decides; the wording can never drift client-side. */
export function parseProviderKeyRefusal(message: string | undefined): boolean {
	if (!message) return false;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === "provider_key_missing" && typeof body.error === "string" && isProviderKeyRefusal(body.error);
	} catch {
		return false;
	}
}

/** Retry sends no composer text. Its refusal must not resurrect the draft
 * from an earlier, already-durable text send over today's unsent composer.
 * Retire that fallback synchronously, never when the async Retry settles:
 * a later ordinary send may own a new recovery draft by then. */
export function retryFailedResponse(
	send: (input: ChatInput) => void,
	submittedDraft: { current: string | null },
): void {
	submittedDraft.current = null;
	void send({ type: "retry" });
}

/** The quiet system line: centered, muted, small — the transcript's voice
 *  for events that are not speech (wake scaffolding). */
export function SystemLine({ children, testId }: { children: React.ReactNode; testId?: string }) {
	return (
		<div
			data-testid={testId}
			className="flex items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground"
		>
			{children}
		</div>
	);
}

/** One immediate optimistic placeholder; only its wording changes during
 * host-managed submission evaluation. The spinner keeps its identity. */
export function PendingTurnIndicator({ evaluating }: { evaluating: boolean }) {
	return (
		<span className="flex items-center gap-2 font-prose text-sm italic text-[var(--dust)]">
			<BrailleSpinner label={evaluating ? "Evaluating" : "Thinking"} className="text-[var(--dust)]" />
			<Shimmer as="span" duration={1.4}>{evaluating ? "Checking your answer…" : "Writing…"}</Shimmer>
		</span>
	);
}

/** The layered-Esc ruling (owner, 2026-10-04): an open overlay claims Esc —
 *  closing itself — before the abort chain may open its confirm. */
export type EscAbortTarget = "side-thread" | "mermaid" | "plan" | "setup" | "tuck-dock" | "question" | "problem" | "turn" | null;

/** Does the opening topic still owe its first send? The gate is "no real
 *  conversation yet" (no user/assistant message) — NOT emptiness: a session
 *  started with map picks carries a graph-context marker as message[0]. */
export function initialPromptOwed(messages: readonly { role: string }[], prompt: string | undefined): boolean {
	if (!prompt) return false;
	return !messages.some((m) => m.role === "user" || m.role === "assistant");
}

export function escAbortTarget(s: {
	abortAsk: boolean;
	sideThread?: boolean;
	mermaidFocus: boolean;
	planOpen: boolean;
	setupOpen: boolean;
	dockExpanded?: boolean;
	pending: boolean;
	problem: boolean;
	busy: boolean;
}): EscAbortTarget {
	if (s.abortAsk) return null; // the popup's own Esc — claimed by the dialog
	if (s.sideThread) return "side-thread";
	if (s.mermaidFocus) return "mermaid";
	if (s.planOpen) return "plan";
	if (s.setupOpen) return "setup";
	if (s.dockExpanded && (s.pending || s.problem)) return "tuck-dock";
	if (s.busy) return "turn";
	return null;
}

export function revealArrival(wasQuestion: boolean): { expanded: boolean; revealed: boolean } {
	const state = resolveActiveDockArrival({ requiresReveal: true, wasQuestion, isAtBottom: true });
	return { expanded: isDockExpanded(state), revealed: !isDockRevealPending(state) };
}

/** A PROBE question's arrival state: open iff the learner is at the bottom
 *  following along; scrolled up in history → arrive as the collapsed bar. */
export function probeArrivalExpanded(isAtBottom: boolean): boolean {
	return isDockExpanded(resolveActiveDockArrival({ requiresReveal: false, wasQuestion: false, isAtBottom }));
}

/** Synchronizes live streaming status into the owning TranscriptViewportController
 *  directly inside <Conversation> and re-snaps initial bottom arrival synchronously
 *  once DockOverlay's real reserve height lands while the room curtain is holding. */
export function TranscriptViewportBridge({
	liveActive,
	holdingCurtain,
	dockMeasured,
	dockReserve,
}: {
	liveActive: boolean;
	holdingCurtain: boolean;
	dockMeasured: boolean;
	dockReserve: number;
}) {
	const { notifyStreamState, jumpToBottom } = useConversationScroll();
	useEffect(() => {
		notifyStreamState(liveActive);
	}, [liveActive, notifyStreamState]);
	useIsoLayoutEffect(() => {
		if (!holdingCurtain || !dockMeasured) return;
		const hasHashTarget =
			typeof window !== "undefined" &&
			typeof window.location?.hash === "string" &&
			window.location.hash.startsWith("#message-");
		if (hasHashTarget) return;
		void jumpToBottom("instant");
	}, [holdingCurtain, dockMeasured, dockReserve, jumpToBottom]);
	return null;
}

/** Reports the transcript's scroll element once StickToBottom attaches it. */
export function TranscriptElementReporter({ onElement }: { onElement: (element: HTMLElement | null) => void }) {
	const { scrollRef } = useConversationScroll();
	useEffect(() => {
		if (scrollRef.current) {
			onElement(scrollRef.current);
			return () => onElement(null);
		}
		let rafId: number | null = null;
		let frames = 0;
		const check = () => {
			rafId = null;
			if (scrollRef.current) {
				onElement(scrollRef.current);
				return;
			}
			if (++frames < 120) {
				rafId = window.requestAnimationFrame(check);
			}
		};
		rafId = window.requestAnimationFrame(check);
		return () => {
			if (rafId !== null) window.cancelAnimationFrame(rafId);
			onElement(null);
		};
	}, [scrollRef, onElement]);
	return null;
}
