"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { prefersReducedMotion } from "@/components/motion";
import {
	computeDockCollisionScrollTop,
	computeGlideDurationMs,
	computeRevealInPlaceTarget,
	computeTurnStageTarget,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type OcclusionChangeSource,
	type TranscriptViewportIntent,
	type TranscriptViewportState,
} from "@/src/core";
import type {
	ActiveStageState,
	DockCollisionTracker,
	OverlayGeometryReport,
	ReadingAnchor,
	StageUserTurnOptions,
	VisibleViewportGeometry,
} from "@/components/platform/transcript-viewport-types";
import type { StartGlideOptions } from "@/components/platform/use-transcript-glide";
import {
	findRunwayElement,
	findStageAnchorElement,
	findTailElement,
} from "@/components/platform/transcript-viewport-dom";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Owns Turn Stage runway alignment (`stageUserTurn`, `executePendingStage`),
 * Reveal-In-Place verdict landing, and Physical Collision dock opening
 * (`reconcileDockOpening`, `applyLiveDockCollision`, `reportOverlayGeometry`).
 */
export function useTranscriptStageAndDock({
	scrollRef,
	contentRef,
	stateRef,
	activeStageRef,
	liveAnchorRef,
	overlayGeometryRef,
	baselineOverlayBandRef,
	dockCollisionRef,
	stageTopPaddingPx,
	defaultFadeClearancePx,
	dispatch,
	writeScrollTop,
	applyRunwayFillerHeight,
	finishDockCollision,
	cancelGlide,
	startGlide,
	getVisibleGeometry,
	measureOcclusion,
	refreshLiveAnchor,
}: {
	scrollRef: RefObject<HTMLDivElement | null>;
	contentRef: RefObject<HTMLDivElement | null>;
	stateRef: RefObject<TranscriptViewportState>;
	activeStageRef: MutableRefObject<ActiveStageState | null>;
	liveAnchorRef: MutableRefObject<ReadingAnchor | null>;
	overlayGeometryRef: MutableRefObject<OverlayGeometryReport | null>;
	baselineOverlayBandRef: MutableRefObject<number | null>;
	dockCollisionRef: MutableRefObject<DockCollisionTracker>;
	stageTopPaddingPx: number;
	defaultFadeClearancePx: number;
	dispatch: (intent: TranscriptViewportIntent) => TranscriptViewportState;
	writeScrollTop: (scroller: HTMLElement, nextTop: number) => void;
	applyRunwayFillerHeight: (scroller: HTMLElement, nextPx: number) => void;
	finishDockCollision: (moved?: boolean) => void;
	cancelGlide: (reached: boolean) => void;
	startGlide: (opts: StartGlideOptions) => Promise<boolean>;
	getVisibleGeometry: (scroller: HTMLElement) => VisibleViewportGeometry;
	measureOcclusion: (source?: OcclusionChangeSource) => { occludedPx: number; hasMoreBelow: boolean };
	refreshLiveAnchor: () => void;
}) {
	const pendingStageRef = useRef<{
		anchorEl?: HTMLElement | null;
		previousAnchorEl?: HTMLElement | null;
		expectingStream: boolean;
		reuseExistingAnchor: boolean;
		expectNewAnchor: boolean;
		revealInPlace: boolean;
		targetToolCallId?: string | null;
		targetSubmissionAnchor?: string | null;
	} | null>(null);
	const [stageCommitTick, setStageCommitTick] = useState(0);

	const executePendingStage = useCallback(
		(allowFallbackToPrevious = false): boolean => {
			const pending = pendingStageRef.current;
			if (!pending) return false;
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return false;
			if (stateRef.current.phase === "modal-frozen") {
				pendingStageRef.current = null;
				return false;
			}

			const anchorEl = findStageAnchorElement(
				scroller,
				pending.anchorEl,
				pending.targetToolCallId,
				pending.targetSubmissionAnchor,
			);
			if (!anchorEl) return false;

			if (
				!pending.anchorEl &&
				!pending.targetToolCallId &&
				!pending.targetSubmissionAnchor &&
				!pending.reuseExistingAnchor &&
				!allowFallbackToPrevious &&
				pending.previousAnchorEl &&
				anchorEl === pending.previousAnchorEl
			) {
				return false;
			}

			pendingStageRef.current = null;

			const scrollerRect = scroller.getBoundingClientRect();
			const anchorRect = anchorEl.getBoundingClientRect();
			const promptTopInContent = scroller.scrollTop + (anchorRect.top - scrollerRect.top);
			const promptHeight = anchorRect.height;
			const { overlayBandHeight } = getVisibleGeometry(scroller);
			const effectiveOverlayBandHeight =
				pending.expectingStream && overlayBandHeight > 220
					? Math.min(overlayBandHeight, baselineOverlayBandRef.current ?? 140)
					: overlayBandHeight;

			if (pending.revealInPlace) {
				activeStageRef.current = null;
				const currentMaxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
				const reveal = computeRevealInPlaceTarget({
					cardTopInContent: promptTopInContent,
					cardHeight: promptHeight,
					currentScrollTop: scroller.scrollTop,
					viewportHeight: scroller.clientHeight,
					restingOverlayBandHeight: effectiveOverlayBandHeight,
					maxScroll: currentMaxScroll,
					topPaddingPx: stageTopPaddingPx,
				});

				if (reveal.extraRunwayPx > 0) {
					const runwayEl = findRunwayElement(scroller);
					const prevRunwayH = runwayEl?.getBoundingClientRect().height ?? 0;
					applyRunwayFillerHeight(scroller, prevRunwayH + reveal.extraRunwayPx);
				}

				const toolCallId = pending.targetToolCallId ?? anchorEl.dataset.toolCallId ?? null;
				const submissionAnchor = pending.targetSubmissionAnchor ?? anchorEl.dataset.submissionAnchor ?? null;
				if (!reveal.needsMove) {
					cancelGlide(false);
					dispatch({ type: "stage-arrived", stillStreaming: stateRef.current.isStreaming });
					liveAnchorRef.current = {
						element: anchorEl,
						sourceMessageId: anchorEl.dataset.sourceMessageId ?? null,
						turnOrdinal: anchorEl.dataset.turnOrdinal ?? null,
						toolCallId,
						submissionAnchor,
						relTop: anchorRect.top - scrollerRect.top,
					};
					measureOcclusion("layout");
					return true;
				}

				const distancePx = Math.abs(reveal.targetScrollTop - scroller.scrollTop);
				void startGlide({
					kind: "reveal-answer",
					targetScrollTop: reveal.targetScrollTop,
					durationMs: computeGlideDurationMs(distancePx, "turn-staging"),
					revealAnchorEl: anchorEl,
					revealAnchorToolCallId: toolCallId,
					lastRevealAnchorTopInContent: promptTopInContent,
				});
				return true;
			}

			const runwayEl = findRunwayElement(scroller);
			const prevRunwayHeight = runwayEl?.getBoundingClientRect().height ?? 0;
			const naturalContentHeightWithoutRunway = Math.max(0, scroller.scrollHeight - prevRunwayHeight);

			const { targetScrollTop, runwayMinHeightPx } = computeTurnStageTarget({
				promptTopInContent,
				promptHeight,
				viewportHeight: scroller.clientHeight,
				overlayBandHeight: effectiveOverlayBandHeight,
				naturalContentHeightWithoutRunway,
				topPaddingPx: stageTopPaddingPx,
				preferTopAnchor: anchorEl.dataset.stageAnchorKind === "answered-card",
			});

			activeStageRef.current = {
				anchorEl,
				turnOrdinal: anchorEl.dataset.turnOrdinal ?? null,
				stageMinHeightPx: runwayMinHeightPx,
			};

			const tailEl = findTailElement(scroller, content);
			const exchangeHeight = tailEl
				? Math.max(0, tailEl.getBoundingClientRect().bottom - anchorRect.top)
				: promptHeight;
			const neededFiller =
				runwayMinHeightPx > 0 ? Math.max(0, Math.ceil(runwayMinHeightPx - exchangeHeight)) : 0;
			applyRunwayFillerHeight(scroller, neededFiller);

			const distancePx = Math.abs(targetScrollTop - scroller.scrollTop);
			void startGlide({
				kind: "turn-staging",
				targetScrollTop,
				durationMs: computeGlideDurationMs(distancePx, "turn-staging"),
			});
			return true;
		},
		[
			scrollRef,
			contentRef,
			stateRef,
			activeStageRef,
			liveAnchorRef,
			baselineOverlayBandRef,
			getVisibleGeometry,
			stageTopPaddingPx,
			applyRunwayFillerHeight,
			cancelGlide,
			dispatch,
			measureOcclusion,
			startGlide,
		],
	);

	const stageUserTurn = useCallback(
		(opts?: StageUserTurnOptions) => {
			if (stateRef.current.phase === "modal-frozen") return;
			const expectingStream = opts?.expectingStream ?? true;
			const reuseExistingAnchor = opts?.reuseExistingAnchor ?? false;
			const expectNewAnchor = opts?.expectNewAnchor ?? false;
			const revealInPlace = opts?.revealInPlace ?? false;
			const targetToolCallId = opts?.targetToolCallId ?? null;
			const targetSubmissionAnchor = opts?.targetSubmissionAnchor ?? null;
			const scroller = scrollRef.current;
			const previousAnchorEl =
				!opts?.anchorEl && !targetToolCallId && !targetSubmissionAnchor && !reuseExistingAnchor && scroller
					? findStageAnchorElement(scroller)
					: null;
			dispatch({ type: "user-send", hasStageTarget: true, expectingStream });
			pendingStageRef.current = {
				anchorEl: opts?.anchorEl ?? null,
				previousAnchorEl,
				expectingStream,
				reuseExistingAnchor,
				expectNewAnchor,
				revealInPlace,
				targetToolCallId,
				targetSubmissionAnchor,
			};
			setStageCommitTick((n) => n + 1);
		},
		[stateRef, dispatch, scrollRef],
	);

	useIsoLayoutEffect(() => {
		const pending = pendingStageRef.current;
		if (!pending) return;
		if (executePendingStage(!pending.expectNewAnchor && !pending.revealInPlace && !pending.targetToolCallId && !pending.targetSubmissionAnchor)) return;
		if (typeof requestAnimationFrame !== "function") return;
		let frames = 0;
		let raf = 0;
		const retry = () => {
			raf = 0;
			const cur = pendingStageRef.current;
			if (!cur) return;
			// Never snap backward to `previousAnchorEl` when `expectNewAnchor === true`
			// (even on late frames); give React concurrent renders up to 12 frames (~200ms)
			// then clear cleanly if no new anchor ever mounted.
			const allowFallback = !cur.expectNewAnchor && !cur.revealInPlace && !cur.targetSubmissionAnchor && frames >= 7;
			if (executePendingStage(allowFallback)) return;
			frames += 1;
			const maxFrames = cur.expectNewAnchor ? 12 : 8;
			if (frames < maxFrames) {
				raf = requestAnimationFrame(retry);
			} else if (pendingStageRef.current === cur) {
				pendingStageRef.current = null;
			}
		};
		raf = requestAnimationFrame(retry);
		return () => {
			if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
		};
	}, [stageCommitTick, executePendingStage]);

	const applyLiveDockCollision = useCallback(
		(overlayTop: number, fadeClearancePx: number): boolean => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return false;
			const tail = findTailElement(scroller, content);
			if (!tail) return false;
			const visibleBottom = overlayTop - fadeClearancePx;
			const occludedPx = tail.getBoundingClientRect().bottom - visibleBottom;
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const nextScrollTop = computeDockCollisionScrollTop({
				currentScrollTop: scroller.scrollTop,
				occludedPx,
				maxScroll,
			});
			if (nextScrollTop === null) return false;
			writeScrollTop(scroller, nextScrollTop);
			refreshLiveAnchor();
			return true;
		},
		[scrollRef, contentRef, writeScrollTop, refreshLiveAnchor],
	);

	const reconcileDockOpening = useCallback(
		(opts?: { wasAtBottom?: boolean }): Promise<boolean> => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return Promise.resolve(false);
			if (stateRef.current.phase === "modal-frozen") return Promise.resolve(false);
			const tail = findTailElement(scroller, content);
			if (!tail) return Promise.resolve(false);

			const wasAtBottom = opts?.wasAtBottom ?? !stateRef.current.hasMoreBelow;
			if (!wasAtBottom) {
				finishDockCollision(false);
				return Promise.resolve(false);
			}

			const { scrollerRect, overlayTop, fadeClearancePx } = getVisibleGeometry(scroller);
			const overlay = overlayGeometryRef.current;
			const settledOverlayTop =
				overlay?.settledOverlayTop !== undefined &&
				Number.isFinite(overlay.settledOverlayTop) &&
				overlay.settledOverlayTop > 0
					? Math.min(scrollerRect.bottom, overlay.settledOverlayTop)
					: overlayTop;

			const tailBottom = tail.getBoundingClientRect().bottom;
			const settledOccludedPx = tailBottom - (settledOverlayTop - fadeClearancePx);
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);

			const willCollide =
				computeDockCollisionScrollTop({
					currentScrollTop: scroller.scrollTop,
					occludedPx: settledOccludedPx,
					maxScroll: Number.MAX_SAFE_INTEGER,
				}) !== null;
			if (!willCollide) {
				finishDockCollision(false);
				return Promise.resolve(false);
			}
			const settledPush = computeDockCollisionScrollTop({
				currentScrollTop: scroller.scrollTop,
				occludedPx: settledOccludedPx,
				maxScroll,
			});
			const desiredUnclamped = Math.round(
				scroller.scrollTop + settledOccludedPx + TRANSCRIPT_VIEWPORT_DEFAULTS.glideTargetClearancePx,
			);
			const needsSpacerHeadroom = maxScroll + 1 < desiredUnclamped;

			if (!overlay?.morphing || prefersReducedMotion()) {
				if (needsSpacerHeadroom) {
					cancelGlide(false);
					const tracker = dockCollisionRef.current;
					tracker.active = true;
					if (settledPush !== null) {
						writeScrollTop(scroller, settledPush);
						refreshLiveAnchor();
						tracker.moved = true;
					}
					return new Promise<boolean>((resolve) => {
						tracker.resolvers.push(resolve);
					});
				}
				finishDockCollision(false);
				if (settledPush === null) return Promise.resolve(false);
				if (prefersReducedMotion()) {
					writeScrollTop(scroller, settledPush);
					measureOcclusion("overlay");
					refreshLiveAnchor();
					return Promise.resolve(true);
				}
				const distancePx = Math.abs(settledPush - scroller.scrollTop);
				return startGlide({
					kind: "jump-bottom",
					targetScrollTop: settledPush,
					durationMs: computeGlideDurationMs(distancePx, "jump-bottom"),
				});
			}

			cancelGlide(false);
			const tracker = dockCollisionRef.current;
			tracker.active = true;
			if (applyLiveDockCollision(overlayTop, fadeClearancePx)) {
				tracker.moved = true;
			}
			return new Promise<boolean>((resolve) => {
				tracker.resolvers.push(resolve);
			});
		},
		[
			scrollRef,
			contentRef,
			stateRef,
			overlayGeometryRef,
			dockCollisionRef,
			getVisibleGeometry,
			finishDockCollision,
			writeScrollTop,
			measureOcclusion,
			refreshLiveAnchor,
			startGlide,
			cancelGlide,
			applyLiveDockCollision,
		],
	);

	const reportOverlayGeometry = useCallback(
		(geometry: OverlayGeometryReport | null) => {
			const prev = overlayGeometryRef.current;
			overlayGeometryRef.current = geometry;
			const scroller = scrollRef.current;
			if (geometry && !geometry.morphing && geometry.solidBlockHeight > 0 && geometry.solidBlockHeight <= 180 && scroller) {
				const scrollerBottom = scroller.getBoundingClientRect().bottom;
				const fade = geometry.fadeClearancePx ?? defaultFadeClearancePx;
				const band = Math.max(0, scrollerBottom - Math.min(scrollerBottom, geometry.overlayTop) + fade);
				if (band > 0) baselineOverlayBandRef.current = band;
			}
			if (geometry && dockCollisionRef.current.active && stateRef.current.phase !== "modal-frozen") {
				const fade = geometry.fadeClearancePx ?? defaultFadeClearancePx;
				if (applyLiveDockCollision(geometry.overlayTop, fade)) {
					dockCollisionRef.current.moved = true;
				}
				if (!geometry.morphing) {
					finishDockCollision();
					refreshLiveAnchor();
				}
			} else if (!geometry && dockCollisionRef.current.active) {
				finishDockCollision(false);
			} else if (prev?.morphing && geometry && !geometry.morphing && stateRef.current.phase !== "modal-frozen") {
				refreshLiveAnchor();
			}
			if (
				!prev ||
				!geometry ||
				Math.abs(prev.overlayTop - geometry.overlayTop) > 0.5 ||
				Math.abs(prev.solidBlockHeight - geometry.solidBlockHeight) > 0.5 ||
				prev.morphing !== geometry.morphing
			) {
				measureOcclusion("overlay");
			}
		},
		[
			scrollRef,
			stateRef,
			overlayGeometryRef,
			baselineOverlayBandRef,
			dockCollisionRef,
			defaultFadeClearancePx,
			applyLiveDockCollision,
			finishDockCollision,
			refreshLiveAnchor,
			measureOcclusion,
		],
	);

	return {
		stageUserTurn,
		applyLiveDockCollision,
		reconcileDockOpening,
		reportOverlayGeometry,
	};
}
