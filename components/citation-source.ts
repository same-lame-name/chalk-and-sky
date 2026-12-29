import { collectCitations, messageAnchorId, type SideChatThread, type TutorCitation } from "@/src/core";
import { prefersReducedMotion } from "./motion";
import { scrollSessionTarget, type SessionScrollContext } from "./session-navigation";
import { indexSourceElements, resolveCitationRange, resolveCitationRangeInSources, sourceElements } from "./selection-text";

/**
 * Where a citation's words live in the transcript, shown with the CSS Custom
 * Highlight API (the same mechanism session find uses) so the transcript's
 * React-owned markup is never touched.
 */

type HighlightRegistry = { set(name: string, highlight: unknown): void; delete(name: string): boolean };

function registry(): HighlightRegistry | null {
	const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
	return css?.highlights && typeof (globalThis as { Highlight?: unknown }).Highlight === "function" ? css.highlights : null;
}

/** ::highlight() rules ship in an injected <style>, never globals.css —
 *  the PostCSS/Tailwind pipeline rejects the pseudo-element (session find's
 *  precedent). */
const STYLE_ID = "lh-citation-style";
export const CITATION_HIGHLIGHT_CSS = `
::highlight(lh-citation-comment) { background-color: color-mix(in oklab, var(--ink) 22%, transparent); }
::highlight(lh-citation) { background-color: color-mix(in oklab, var(--ink) 36%, transparent); }
::highlight(lh-side-note) {
	background-color: color-mix(in oklab, var(--ink-wash) 42%, transparent);
	text-decoration: underline;
	text-decoration-color: color-mix(in oklab, var(--ink) 52%, transparent);
	text-decoration-thickness: 1px;
	text-underline-offset: 4px;
}`;
function injectStyles(): void {
	const existing = document.getElementById(STYLE_ID);
	if (existing) {
		if (existing.textContent !== CITATION_HIGHLIGHT_CSS) {
			existing.textContent = CITATION_HIGHLIGHT_CSS;
		}
		return;
	}
	const style = document.createElement("style");
	style.id = STYLE_ID;
	style.textContent = CITATION_HIGHLIGHT_CSS;
	document.head.appendChild(style);
}

/** Paint a named highlight over a range; returns the cleanup. No-op where
 *  the Highlight API is missing. */
export function highlightRange(name: "lh-citation" | "lh-citation-comment", range: Range): () => void {
	const highlights = registry();
	if (!highlights) return () => {};
	injectStyles();
	const HighlightCtor = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
	highlights.set(name, new HighlightCtor(range));
	return () => { highlights.delete(name); };
}

// ─── Persistent Side-Note Highlights ─────────────────────────────────────────

export interface SideNoteCitationTarget {
	threadId: string;
	segmentId: string;
	citation: TutorCitation;
}

export interface ResolvedSideNoteRange {
	threadId: string;
	segmentId: string;
	range: Range;
}

/** Extract all quoted tutor citations across saved side threads for the
 *  current chat (canonical quoteCitations first, legacy quotes fallback). */
export function collectSideThreadCitations(
	threads: readonly SideChatThread[],
	currentChatId: string,
): SideNoteCitationTarget[] {
	const out: SideNoteCitationTarget[] = [];
	const seen = new Set<string>();
	const push = (threadId: string, segmentId: string, citation: TutorCitation) => {
		if (citation.chatId !== currentChatId || !citation.text.trim()) return;
		const key = `${segmentId}:${citation.messageId}:${citation.start}:${citation.end}:${citation.text}`;
		if (seen.has(key)) return;
		seen.add(key);
		out.push({ threadId, segmentId, citation });
	};
	for (const thread of threads) {
		for (const message of thread.messages) {
			if (message.role !== "user") continue;
			if (message.quoteCitations && message.quoteCitations.length > 0) {
				for (const raw of message.quoteCitations) {
					for (const { citation } of collectCitations(raw)) {
						push(thread.id, thread.anchor.messageId, citation);
					}
				}
			} else if (message.quotes && message.quotes.length > 0) {
				for (const quote of message.quotes) {
					const trimmed = quote.trim();
					if (!trimmed) continue;
					push(thread.id, thread.anchor.messageId, {
						version: 1,
						chatId: currentChatId,
						messageId: thread.anchor.messageId,
						text: trimmed,
						start: 0,
						end: trimmed.length,
						prefix: "",
						suffix: "",
					});
				}
			}
		}
	}
	return out;
}

/** Register persistent `lh-side-note` highlights over all resolved quoted
 *  passages without mutating React-owned Markdown/KaTeX DOM nodes. */
export function syncSideNoteHighlights(
	transcript: HTMLElement | null,
	items: readonly SideNoteCitationTarget[],
): { ranges: ResolvedSideNoteRange[]; cleanup: () => void } {
	const highlights = registry();
	const cleanup = () => {
		highlights?.delete("lh-side-note");
	};
	if (!transcript || items.length === 0) {
		cleanup();
		return { ranges: [], cleanup };
	}
	const resolved: ResolvedSideNoteRange[] = [];
	const byMessage = indexSourceElements(transcript);
	for (const item of items) {
		if (item.citation.messageId.startsWith("c_")) continue;
		const sources = byMessage.get(item.citation.messageId);
		if (!sources || sources.length === 0) continue;
		const range = resolveCitationRangeInSources(transcript.ownerDocument, sources, item.citation);
		if (range) resolved.push({ threadId: item.threadId, segmentId: item.segmentId, range });
	}
	if (highlights) {
		if (resolved.length > 0) {
			injectStyles();
			const HighlightCtor = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
			highlights.set("lh-side-note", new HighlightCtor(...resolved.map((entry) => entry.range)));
		} else {
			cleanup();
		}
	}
	return { ranges: resolved, cleanup };
}

/** Hit-test pointer coordinates against resolved side-note highlight line rects. */
export function hitTestSideNoteRanges(
	ranges: readonly ResolvedSideNoteRange[],
	clientX: number,
	clientY: number,
	pad = 2,
): ResolvedSideNoteRange | null {
	for (const entry of ranges) {
		for (const rect of Array.from(entry.range.getClientRects())) {
			if (rect.width <= 0 && rect.height <= 0) continue;
			if (
				clientX >= rect.left - pad &&
				clientX <= rect.right + pad &&
				clientY >= rect.top - pad &&
				clientY <= rect.bottom + pad
			) {
				return entry;
			}
		}
	}
	return null;
}

// ─── Go to source ────────────────────────────────────────────────────────────


export type RevealPlan = "navigate" | "highlight" | "message" | "missing";

export function revealPlan({ citationChatId, currentChatId, rangeFound, messageFound }: {
	citationChatId: string; currentChatId: string; rangeFound: boolean; messageFound: boolean;
}): RevealPlan {
	if (citationChatId !== currentChatId) return "navigate";
	if (rangeFound) return "highlight";
	return messageFound ? "message" : "missing";
}

/** The graph links' arrival path: the chat, scrolled to the message. */
export function citationSourceHref({ chatId, messageId }: Pick<TutorCitation, "chatId" | "messageId">): string {
	return `/chat/${encodeURIComponent(chatId)}#${encodeURIComponent(messageAnchorId(messageId))}`;
}

let stopPulse: (() => void) | null = null;

/** Exactly two quick pulses, then gone (one short steady hold under reduced motion). */
export function citationPulseSteps(reducedMotion: boolean): ReadonlyArray<readonly [on: boolean, at: number]> {
	return reducedMotion ? [[true, 0], [false, 750]] : [[true, 0], [false, 250], [true, 500], [false, 750]];
}
function pulse(range: Range, reducedMotion: boolean): void {
	stopPulse?.();
	const steps = citationPulseSteps(reducedMotion);
	let clear: () => void = () => {};
	const timers = steps.map(([on, at]) => window.setTimeout(() => {
		clear();
		clear = on ? highlightRange("lh-citation", range) : () => {};
	}, at));
	stopPulse = () => { timers.forEach((timer) => window.clearTimeout(timer)); clear(); stopPulse = null; };
}

/** Show a citation's words: highlight the quote, else flash its message,
 *  or open the other chat at that message. */
export function revealCitationSource({ transcript, scroll, citation, currentChatId, navigate }: {
	transcript: HTMLElement | null;
	scroll: SessionScrollContext | null;
	citation: TutorCitation;
	currentChatId: string;
	navigate: (href: string) => void;
}): RevealPlan {
	const range = transcript && citation.chatId === currentChatId ? resolveCitationRange(transcript, citation.messageId, citation) : null;
	const message = transcript
		? (transcript.ownerDocument.getElementById(messageAnchorId(citation.messageId)) ?? sourceElements(transcript, citation.messageId)[0] ?? null)
		: null;
	const plan = revealPlan({ citationChatId: citation.chatId, currentChatId, rangeFound: range !== null, messageFound: message !== null });
	if (plan === "navigate") navigate(citationSourceHref(citation));
	else if (plan === "highlight" && transcript) {
		scrollSessionTarget(range!, transcript, scroll, { align: "center", instant: false });
		pulse(range!, prefersReducedMotion());
	} else if (plan === "message" && transcript && message instanceof HTMLElement) {
		scrollSessionTarget(message, transcript, scroll, { align: "top", instant: false, highlight: "source" });
	}
	return plan;
}
