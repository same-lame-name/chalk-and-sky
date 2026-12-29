import {
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type TranscriptViewportState,
} from "@/src/core";
import type { ActiveStageState, ReadingAnchor } from "@/components/platform/transcript-viewport-types";

export const SCROLL_KEYS = new Set([
	"PageUp",
	"PageDown",
	"Home",
	"End",
	"ArrowUp",
	"ArrowDown",
	" ",
]);

/**
 * Selector identifying in-flow transcript disclosure triggers governed by the
 * Click-Anchored Downward Disclosure Law (`BoardActivityRow`, `Fold`,
 * `ThinkingBlock`, `TurnErrorBanner`, `<summary>`, and plugin disclosures).
 * Excludes popup/menu triggers (`[aria-haspopup]`) which open floating overlays.
 */
export const DISCLOSURE_TRIGGER_SELECTOR =
	'button[aria-expanded]:not([aria-haspopup]), summary, [data-fold-summary], [data-disclosure-trigger], [data-testid="coding-digest-show-all"]';

/**
 * Resolve the stable anchor element for a clicked disclosure trigger inside
 * `content`. Prefers the enclosing `[data-transcript-anchor]` block (whose top
 * edge is always at or above the expanding body and stays mounted even if an
 * inner plugin button replaces its own DOM), falling back to the trigger itself.
 */
export function resolveDisclosureAnchorTarget(
	target: EventTarget | null,
	content: HTMLElement,
): HTMLElement | null {
	if (!(target instanceof Element)) return null;
	const trigger = target.closest<HTMLElement>(DISCLOSURE_TRIGGER_SELECTOR);
	if (!trigger || !content.contains(trigger)) return null;
	// Ignore nested non-disclosure interactive controls inside a `<summary>` or
	// `[data-fold-summary]` header (e.g. an inline Copy or Stop button).
	const nearestInteractive = target.closest<HTMLElement>("button, a, input, select, textarea");
	if (nearestInteractive && nearestInteractive !== trigger && trigger.contains(nearestInteractive)) {
		return null;
	}
	const enclosingAnchor = trigger.closest<HTMLElement>("[data-transcript-anchor]");
	if (enclosingAnchor && content.contains(enclosingAnchor)) {
		return enclosingAnchor;
	}
	return trigger;
}

/**
 * Interactive elements where pressing Space activates the control rather than
 * scrolling the transcript viewport.
 */
export function isInteractiveSpaceTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	return Boolean(target.closest('button, summary, a, [role="button"], [data-fold-summary]'));
}

/**
 * Capture a `ReadingAnchor` pinned strictly to `element`'s own live viewport
 * offset and own dataset identifiers (never mixing an inner element's `relTop`
 * with a different ancestor's fallback ID).
 */
export function capturePinnedReadingAnchor(
	scroller: HTMLElement,
	element: HTMLElement,
): ReadingAnchor | null {
	if (!element.isConnected || !scroller.contains(element)) return null;
	const scrollerRect = scroller.getBoundingClientRect();
	const rect = element.getBoundingClientRect();
	if (rect.height <= 0 && rect.width <= 0) return null;
	return {
		element,
		sourceMessageId: element.dataset.sourceMessageId ?? null,
		turnOrdinal: element.dataset.turnOrdinal ?? null,
		toolCallId: element.dataset.toolCallId ?? null,
		submissionAnchor: element.dataset.submissionAnchor ?? null,
		relTop: rect.top - scrollerRect.top,
	};
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return Boolean(
		target.tagName === "INPUT" ||
			target.tagName === "TEXTAREA" ||
			target.tagName === "SELECT" ||
			target.isContentEditable ||
			target.closest("[contenteditable='true'], [contenteditable='']"),
	);
}

export function measureRect(target: HTMLElement | Range): DOMRect {
	return target.getBoundingClientRect();
}

export function findTailElement(scroller: HTMLElement, content: HTMLElement): HTMLElement | null {
	const sentinel = scroller.querySelector<HTMLElement>("[data-transcript-tail]");
	if (sentinel) return sentinel;
	for (let i = content.children.length - 1; i >= 0; i--) {
		const child = content.children[i];
		if (!(child instanceof HTMLElement)) continue;
		if (child.dataset.testid === "dock-spacer" || child.hasAttribute("data-turn-stage-runway")) continue;
		return child;
	}
	return null;
}

export function findRunwayElement(scroller: HTMLElement): HTMLElement | null {
	return scroller.querySelector<HTMLElement>("[data-turn-stage-runway]");
}

export function findAnchorByToolCallId(scroller: HTMLElement, toolCallId: string): HTMLElement | null {
	const escaped =
		typeof CSS !== "undefined" && typeof CSS.escape === "function"
			? CSS.escape(toolCallId)
			: toolCallId.replace(/"/g, '\\"');
	return scroller.querySelector<HTMLElement>(`[data-tool-call-id="${escaped}"]`);
}

export function findAnchorBySubmissionAnchor(scroller: HTMLElement, submissionAnchor: string): HTMLElement | null {
	const escaped =
		typeof CSS !== "undefined" && typeof CSS.escape === "function"
			? CSS.escape(submissionAnchor)
			: submissionAnchor.replace(/"/g, '\\"');
	return scroller.querySelector<HTMLElement>(`[data-submission-anchor="${escaped}"]`);
}

export function findStageAnchorElement(
	scroller: HTMLElement,
	explicit?: HTMLElement | null,
	targetToolCallId?: string | null,
	targetSubmissionAnchor?: string | null,
): HTMLElement | null {
	if (explicit && explicit.isConnected && scroller.contains(explicit)) return explicit;
	if (targetToolCallId) {
		return findAnchorByToolCallId(scroller, targetToolCallId);
	}
	if (targetSubmissionAnchor) {
		return findAnchorBySubmissionAnchor(scroller, targetSubmissionAnchor);
	}
	const marked = scroller.querySelectorAll<HTMLElement>('[data-turn-stage-anchor="true"]');
	if (marked.length > 0) return marked[marked.length - 1]!;
	const fallback = scroller.querySelectorAll<HTMLElement>(
		'[data-testid="user-message"], [data-testid="side-learner-message"], [data-testid="answered-fold"], [data-testid="practice-thinking-card"]',
	);
	if (fallback.length > 0) return fallback[fallback.length - 1]!;
	return null;
}

export function resolveStageAnchorElement(scroller: HTMLElement, stage: ActiveStageState): HTMLElement | null {
	if (stage.anchorEl && stage.anchorEl.isConnected && scroller.contains(stage.anchorEl)) {
		return stage.anchorEl;
	}
	if (stage.turnOrdinal) {
		const byOrdinal = scroller.querySelector<HTMLElement>(
			`[data-turn-stage-anchor="true"][data-turn-ordinal="${stage.turnOrdinal}"], [data-turn-ordinal="${stage.turnOrdinal}"]`,
		);
		if (byOrdinal) return byOrdinal;
	}
	return findStageAnchorElement(scroller);
}

export function captureVisibleReadingAnchor(scroller: HTMLElement, content: HTMLElement): ReadingAnchor | null {
	const scrollerRect = scroller.getBoundingClientRect();
	const cutoff = scrollerRect.top + TRANSCRIPT_VIEWPORT_DEFAULTS.anchorTopMarginPx;
	const upperHalfCutoff = scrollerRect.top + scrollerRect.height * 0.5;

	const candidates = content.querySelectorAll<HTMLElement>(
		"[data-transcript-anchor], [data-source-message-id], [data-testid='user-message'], [data-testid='side-learner-message'], [data-testid='side-helper-message']",
	);
	let firstCrossing: ReadingAnchor | null = null;
	for (let i = 0; i < candidates.length; i++) {
		const el = candidates[i]!;
		const rect = el.getBoundingClientRect();
		if (rect.height <= 0) continue;
		if (rect.bottom <= cutoff) continue;
		const relTop = rect.top - scrollerRect.top;
		const entry: ReadingAnchor = {
			element: el,
			sourceMessageId: el.dataset.sourceMessageId ?? null,
			turnOrdinal: el.dataset.turnOrdinal ?? null,
			toolCallId: el.dataset.toolCallId ?? null,
			submissionAnchor: el.dataset.submissionAnchor ?? null,
			relTop,
		};
		if (!firstCrossing) {
			if (relTop >= -24) return entry;
			firstCrossing = entry;
			continue;
		}
		if (rect.top >= scrollerRect.top - 8 && rect.top <= upperHalfCutoff) {
			return entry;
		}
		break;
	}
	return firstCrossing;
}

export function resolveReadingAnchorElement(scroller: HTMLElement, anchor: ReadingAnchor): HTMLElement | null {
	if (anchor.element && anchor.element.isConnected && scroller.contains(anchor.element)) {
		return anchor.element;
	}
	if (anchor.toolCallId) {
		const byTool = findAnchorByToolCallId(scroller, anchor.toolCallId);
		if (byTool) return byTool;
	}
	if (anchor.submissionAnchor) {
		const bySubmission = findAnchorBySubmissionAnchor(scroller, anchor.submissionAnchor);
		if (bySubmission) return bySubmission;
	}
	if (anchor.sourceMessageId) {
		const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
			? CSS.escape(anchor.sourceMessageId)
			: anchor.sourceMessageId.replace(/"/g, '\\"');
		const bySource = scroller.querySelector<HTMLElement>(`[data-source-message-id="${escaped}"]`);
		if (bySource) return bySource;
	}
	if (anchor.turnOrdinal) {
		const byOrdinal = scroller.querySelector<HTMLElement>(
			`[data-turn-ordinal="${anchor.turnOrdinal}"]`,
		);
		if (byOrdinal) return byOrdinal;
	}
	return null;
}

export function statesDifferForRender(a: TranscriptViewportState, b: TranscriptViewportState): boolean {
	return (
		a.phase !== b.phase ||
		a.isStreaming !== b.isStreaming ||
		a.hasMoreBelow !== b.hasMoreBelow ||
		a.pillVariant !== b.pillVariant ||
		a.tailOccludedByNewContentOrGrowth !== b.tailOccludedByNewContentOrGrowth
	);
}
