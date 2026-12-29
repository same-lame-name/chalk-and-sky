"use client";

import { useCallback, useRef, type MutableRefObject, type RefObject } from "react";
import { highlightArrivalElement } from "@/components/platform/arrival-spotlight";
import { prefersReducedMotion } from "@/components/motion";
import {
	computeGlideDurationMs,
	computeGlideScrollTop,
	computeTargetJumpScrollTop,
	computeTurnStageTarget,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type OcclusionChangeSource,
	type TargetJumpAlign,
	type TranscriptViewportIntent,
	type TranscriptViewportState,
} from "@/src/core";
import type {
	ActiveGlide,
	ActiveStageState,
	ReadingAnchor,
	TranscriptJumpOptions,
	VisibleViewportGeometry,
} from "@/components/platform/transcript-viewport-types";
import {
	findAnchorByToolCallId,
	findRunwayElement,
	measureRect,
	resolveStageAnchorElement,
} from "@/components/platform/transcript-viewport-dom";

export interface StartGlideOptions {
	kind: ActiveGlide["kind"];
	targetScrollTop: number;
	durationMs: number;
	instant?: boolean;
	targetRef?: HTMLElement | Range;
	targetAlign?: TargetJumpAlign;
	revealAnchorEl?: HTMLElement | null;
	revealAnchorToolCallId?: string | null;
	lastRevealAnchorTopInContent?: number;
}

/**
 * Owns programmatic velvet S-curve scroll glides (`startGlide`, `cancelGlide`),
 * target highlights (`applyHighlight`, `clearHighlight`), `jumpToBottom`,
 * `scrollToBottom`, `jumpToTarget`, and `stopScroll`.
 */
export function useTranscriptGlide({
	scrollRef,
	contentRef,
	stateRef,
	glideRef,
	activeStageRef,
	liveAnchorRef,
	stageTopPaddingPx,
	dispatch,
	writeScrollTop,
	measureOcclusion,
	refreshLiveAnchor,
	computeClearTailScrollTop,
	getVisibleGeometry,
	syncActiveStageRunway,
}: {
	scrollRef: RefObject<HTMLDivElement | null>;
	contentRef: RefObject<HTMLDivElement | null>;
	stateRef: RefObject<TranscriptViewportState>;
	glideRef: MutableRefObject<ActiveGlide | null>;
	activeStageRef: MutableRefObject<ActiveStageState | null>;
	liveAnchorRef: MutableRefObject<ReadingAnchor | null>;
	stageTopPaddingPx: number;
	dispatch: (intent: TranscriptViewportIntent) => TranscriptViewportState;
	writeScrollTop: (scroller: HTMLElement, nextTop: number) => void;
	measureOcclusion: (source?: OcclusionChangeSource) => { occludedPx: number; hasMoreBelow: boolean };
	refreshLiveAnchor: () => void;
	computeClearTailScrollTop: (scroller: HTMLElement, content: HTMLElement) => number;
	getVisibleGeometry: (scroller: HTMLElement) => VisibleViewportGeometry;
	syncActiveStageRunway: (scroller: HTMLElement, content: HTMLElement) => void;
}) {
	const highlightCleanupRef = useRef<(() => void) | null>(null);

	const clearHighlight = useCallback(() => {
		highlightCleanupRef.current?.();
		highlightCleanupRef.current = null;
	}, []);

	const applyHighlight = useCallback(
		(target: HTMLElement, kind: "step-arrival" | "source") => {
			clearHighlight();
			highlightCleanupRef.current = highlightArrivalElement(target, {
				kind,
				durationMs: kind === "step-arrival" ? 2200 : 2000,
			});
		},
		[clearHighlight],
	);

	const cancelGlide = useCallback(
		(reached: boolean) => {
			const active = glideRef.current;
			if (!active) return;
			glideRef.current = null;
			if (active.rafId) cancelAnimationFrame(active.rafId);
			for (const resolve of active.resolvers) resolve(reached);
		},
		[glideRef],
	);

	const startGlide = useCallback(
		(opts: StartGlideOptions): Promise<boolean> => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return Promise.resolve(false);
			if (stateRef.current.phase === "modal-frozen") return Promise.resolve(false);

			cancelGlide(false);

			const instant = Boolean(opts.instant || prefersReducedMotion() || opts.durationMs <= 0);
			if (instant || Math.abs(opts.targetScrollTop - scroller.scrollTop) <= 0.5) {
				writeScrollTop(scroller, opts.targetScrollTop);
				if (opts.kind === "turn-staging" || opts.kind === "reveal-answer") {
					dispatch({ type: "stage-arrived", stillStreaming: stateRef.current.isStreaming });
				} else {
					dispatch({ type: "jump-arrived", stillStreaming: stateRef.current.isStreaming });
				}
				measureOcclusion("scroll");
				if (opts.kind === "reveal-answer" && opts.revealAnchorEl && opts.revealAnchorEl.isConnected) {
					const sRect = scroller.getBoundingClientRect();
					const aRect = opts.revealAnchorEl.getBoundingClientRect();
					liveAnchorRef.current = {
						element: opts.revealAnchorEl,
						sourceMessageId: opts.revealAnchorEl.dataset.sourceMessageId ?? null,
						turnOrdinal: opts.revealAnchorEl.dataset.turnOrdinal ?? null,
						toolCallId: opts.revealAnchorToolCallId ?? opts.revealAnchorEl.dataset.toolCallId ?? null,
						relTop: aRect.top - sRect.top,
					};
				} else {
					refreshLiveAnchor();
				}
				return Promise.resolve(true);
			}

			return new Promise<boolean>((resolve) => {
				const glide: ActiveGlide = {
					kind: opts.kind,
					startScrollTop: scroller.scrollTop,
					targetScrollTop: opts.targetScrollTop,
					startTs: -1,
					durationMs: opts.durationMs,
					targetRef: opts.targetRef,
					targetAlign: opts.targetAlign,
					revealAnchorEl: opts.revealAnchorEl,
					revealAnchorToolCallId: opts.revealAnchorToolCallId,
					lastRevealAnchorTopInContent: opts.lastRevealAnchorTopInContent,
					rafId: 0,
					resolvers: [resolve],
				};
				glideRef.current = glide;

				const step = (now: number) => {
					if (glideRef.current !== glide) return;
					glide.rafId = 0;
					if (glide.startTs < 0) glide.startTs = now;
					const s = scrollRef.current;
					const c = contentRef.current;
					if (!s || !c || stateRef.current.phase === "modal-frozen") {
						cancelGlide(false);
						return;
					}

					if (glide.kind === "jump-bottom") {
						glide.targetScrollTop = computeClearTailScrollTop(s, c);
					} else if (glide.kind === "reveal-answer") {
						const anchorEl =
							glide.revealAnchorEl && glide.revealAnchorEl.isConnected && s.contains(glide.revealAnchorEl)
								? glide.revealAnchorEl
								: glide.revealAnchorToolCallId
									? findAnchorByToolCallId(s, glide.revealAnchorToolCallId)
									: null;
						if (anchorEl) {
							glide.revealAnchorEl = anchorEl;
							const sRect = s.getBoundingClientRect();
							const aRect = anchorEl.getBoundingClientRect();
							const currentTopInContent = s.scrollTop + (aRect.top - sRect.top);
							if (glide.lastRevealAnchorTopInContent !== undefined) {
								const shift = currentTopInContent - glide.lastRevealAnchorTopInContent;
								if (Math.abs(shift) >= 0.5) {
									glide.startScrollTop = Math.max(0, glide.startScrollTop + shift);
									glide.targetScrollTop = Math.max(0, glide.targetScrollTop + shift);
								}
							}
							glide.lastRevealAnchorTopInContent = currentTopInContent;
						}
					} else if (glide.kind === "turn-staging" && activeStageRef.current) {
						const liveAnchor = resolveStageAnchorElement(s, activeStageRef.current);
						if (liveAnchor) {
							activeStageRef.current.anchorEl = liveAnchor;
							const runwayEl = findRunwayElement(s);
							const prevRunwayH = runwayEl?.getBoundingClientRect().height ?? 0;
							const naturalH = Math.max(0, s.scrollHeight - prevRunwayH);
							const sRect = s.getBoundingClientRect();
							const aRect = liveAnchor.getBoundingClientRect();
							const promptTopInContent = s.scrollTop + (aRect.top - sRect.top);
							const { overlayBandHeight } = getVisibleGeometry(s);
							const recomputed = computeTurnStageTarget({
								promptTopInContent,
								promptHeight: aRect.height,
								viewportHeight: s.clientHeight,
								overlayBandHeight,
								naturalContentHeightWithoutRunway: naturalH,
								topPaddingPx: stageTopPaddingPx,
								preferTopAnchor: liveAnchor.dataset.stageAnchorKind === "answered-card",
							});
							activeStageRef.current.stageMinHeightPx = recomputed.runwayMinHeightPx;
							syncActiveStageRunway(s, c);
							glide.targetScrollTop = recomputed.targetScrollTop;
						}
					}

					const { scrollTop, done } = computeGlideScrollTop({
						startScrollTop: glide.startScrollTop,
						targetScrollTop: glide.targetScrollTop,
						elapsedMs: now - glide.startTs,
						durationMs: glide.durationMs,
						reducedMotion: prefersReducedMotion(),
					});

					writeScrollTop(s, scrollTop);

					if (done) {
						glideRef.current = null;
						if (glide.kind === "turn-staging" || glide.kind === "reveal-answer") {
							dispatch({ type: "stage-arrived", stillStreaming: stateRef.current.isStreaming });
						} else {
							dispatch({ type: "jump-arrived", stillStreaming: stateRef.current.isStreaming });
						}
						measureOcclusion("scroll");
						if (glide.kind === "reveal-answer" && glide.revealAnchorEl && glide.revealAnchorEl.isConnected) {
							const sRect = s.getBoundingClientRect();
							const aRect = glide.revealAnchorEl.getBoundingClientRect();
							liveAnchorRef.current = {
								element: glide.revealAnchorEl,
								sourceMessageId: glide.revealAnchorEl.dataset.sourceMessageId ?? null,
								turnOrdinal: glide.revealAnchorEl.dataset.turnOrdinal ?? null,
								toolCallId: glide.revealAnchorToolCallId ?? glide.revealAnchorEl.dataset.toolCallId ?? null,
								relTop: aRect.top - sRect.top,
							};
						} else {
							refreshLiveAnchor();
						}
						for (const r of glide.resolvers) r(true);
						return;
					}

					measureOcclusion("scroll");
					glide.rafId = requestAnimationFrame(step);
				};

				glide.rafId = requestAnimationFrame(step);
			});
		},
		[
			scrollRef,
			contentRef,
			stateRef,
			glideRef,
			activeStageRef,
			liveAnchorRef,
			cancelGlide,
			writeScrollTop,
			dispatch,
			measureOcclusion,
			refreshLiveAnchor,
			computeClearTailScrollTop,
			getVisibleGeometry,
			stageTopPaddingPx,
			syncActiveStageRunway,
		],
	);

	const jumpToBottom = useCallback(
		(mode: "instant" | "smooth" = "smooth"): Promise<boolean> => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return Promise.resolve(false);
			if (stateRef.current.phase === "modal-frozen") return Promise.resolve(false);

			dispatch({ type: "jump-bottom" });
			const targetScrollTop = computeClearTailScrollTop(scroller, content);
			const distancePx = Math.abs(targetScrollTop - scroller.scrollTop);
			return startGlide({
				kind: "jump-bottom",
				targetScrollTop,
				durationMs: computeGlideDurationMs(distancePx, "jump-bottom"),
				instant: mode === "instant",
			});
		},
		[scrollRef, contentRef, stateRef, dispatch, computeClearTailScrollTop, startGlide],
	);

	const scrollToBottom = useCallback(
		(opts?: { animation?: "instant" | "smooth" } | "instant" | "smooth"): Promise<boolean> => {
			const mode = typeof opts === "string" ? opts : opts?.animation ?? "smooth";
			return jumpToBottom(mode);
		},
		[jumpToBottom],
	);

	const jumpToTarget = useCallback(
		(target: HTMLElement | Range, opts?: TranscriptJumpOptions): Promise<boolean> => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return Promise.resolve(false);
			if (stateRef.current.phase === "modal-frozen") return Promise.resolve(false);

			const align = opts?.align ?? "top";
			const node = "startContainer" in target ? target.startContainer : target;

			if (opts?.scope) {
				for (
					let element = node.parentElement;
					element && opts.scope.contains(element);
					element = element.parentElement
				) {
					if (element === scroller) break;
					const view = element.ownerDocument.defaultView;
					const style = typeof view?.getComputedStyle === "function" ? view.getComputedStyle(element) : null;
					if (!style || !/(auto|scroll)/.test(style.overflowY) || element.scrollHeight <= element.clientHeight) {
						continue;
					}
					const rect = measureRect(target);
					const container = element.getBoundingClientRect();
					element.scrollTo({
						top: element.scrollTop + rect.top - container.top - TRANSCRIPT_VIEWPORT_DEFAULTS.targetTopMarginPx,
						behavior: "instant",
					});
				}
			}

			if (!scroller.contains(node)) {
				return Promise.resolve(false);
			}

			dispatch({ type: "jump-target" });
			const rect = measureRect(target);
			const { scrollerRect, visibleHeight } = getVisibleGeometry(scroller);
			const targetTopInContent = scroller.scrollTop + (rect.top - scrollerRect.top);
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const targetScrollTop = computeTargetJumpScrollTop({
				targetTopInContent,
				targetHeight: rect.height,
				currentScrollTop: scroller.scrollTop,
				viewportHeight: scroller.clientHeight,
				visibleHeight,
				maxScroll,
				align,
			});

			const distancePx = Math.abs(targetScrollTop - scroller.scrollTop);
			const highlightKind = opts?.highlight && opts.highlight !== "none" && target instanceof HTMLElement ? opts.highlight : null;
			const triggerHighlightNow = Boolean(highlightKind && (opts?.instant || prefersReducedMotion() || distancePx <= 48));
			if (triggerHighlightNow && highlightKind && target instanceof HTMLElement) {
				applyHighlight(target, highlightKind);
			}

			return startGlide({
				kind: "jump-target",
				targetScrollTop,
				durationMs: computeGlideDurationMs(distancePx, "jump-target"),
				instant: opts?.instant,
				targetRef: target,
				targetAlign: align,
			}).then((reached) => {
				if (reached && highlightKind && !triggerHighlightNow && target instanceof HTMLElement && target.isConnected) {
					applyHighlight(target, highlightKind);
				}
				return reached;
			});
		},
		[scrollRef, contentRef, stateRef, dispatch, getVisibleGeometry, applyHighlight, startGlide],
	);

	const stopScroll = useCallback(() => {
		cancelGlide(false);
		measureOcclusion("scroll");
	}, [cancelGlide, measureOcclusion]);

	return {
		clearHighlight,
		applyHighlight,
		cancelGlide,
		startGlide,
		jumpToBottom,
		scrollToBottom,
		jumpToTarget,
		stopScroll,
	};
}
