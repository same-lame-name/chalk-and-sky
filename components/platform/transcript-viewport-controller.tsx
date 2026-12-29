"use client";

import {
	createContext,
	use,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { computeForwardedDockWheelDelta } from "@/components/dock-height";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { prefersReducedMotion } from "@/components/motion";
import {
	classifyScrollEvent,
	computeAnchorCompensation,
	computeScrollTopToClearTail,
	computeTailOcclusion,
	createTranscriptViewportState,
	reduceTranscriptViewportState,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type OcclusionChangeSource,
	type ScrollDirection,
	type TranscriptViewportIntent,
	type TranscriptViewportState,
} from "@/src/core";
import type {
	ActiveGlide,
	ActiveStageState,
	DockCollisionTracker,
	OverlayGeometryReport,
	ReadingAnchor,
	TranscriptUserScrollEvent,
	TranscriptViewportControllerHandle,
	TranscriptViewportOptions,
	VisibleViewportGeometry,
} from "@/components/platform/transcript-viewport-types";
import {
	capturePinnedReadingAnchor,
	captureVisibleReadingAnchor,
	findRunwayElement,
	findTailElement,
	isEditableEventTarget,
	isInteractiveSpaceTarget,
	resolveDisclosureAnchorTarget,
	resolveReadingAnchorElement,
	resolveStageAnchorElement,
	SCROLL_KEYS,
	statesDifferForRender,
} from "@/components/platform/transcript-viewport-dom";
import { useTranscriptGlide } from "@/components/platform/use-transcript-glide";
import { useTranscriptStageAndDock } from "@/components/platform/use-transcript-stage";

export type {
	OverlayGeometryReport,
	StageUserTurnOptions,
	TranscriptJumpOptions,
	TranscriptUserScrollEvent,
	TranscriptViewportControllerHandle,
	TranscriptViewportOptions,
} from "@/components/platform/transcript-viewport-types";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Single Imperative Transcript Viewport Controller (Initiative 18).
 *
 * The ONLY module in `brainworkbench` permitted to read/write transcript
 * `scrollTop`, attach `ResizeObserver` to transcript content, or manage
 * programmatic scroll glides.
 */
export function useTranscriptViewportController({
	scrollRef,
	contentRef,
	initial = "instant",
	stageTopPaddingPx = TRANSCRIPT_VIEWPORT_DEFAULTS.stageTopPaddingPx,
	defaultFadeClearancePx = TRANSCRIPT_VIEWPORT_DEFAULTS.fadeClearancePx,
}: TranscriptViewportOptions): TranscriptViewportControllerHandle {
	const interactions = useOptionalInteractionLayers();

	const [state, setState] = useState<TranscriptViewportState>(() => createTranscriptViewportState());
	const stateRef = useRef<TranscriptViewportState>(state);
	const [stageRunwayPx, setStageRunwayPx] = useState(0);
	const stageRunwayRef = useRef(0);
	const activeStageRef = useRef<ActiveStageState | null>(null);

	const expectedScrollTopRef = useRef(0);
	const prevScrollTopRef = useRef(0);
	const prevMaxScrollRef = useRef(0);
	const activeUserGestureRef = useRef(false);
	const userGestureClearRef = useRef<number | null>(null);
	const initialDoneRef = useRef(false);

	const overlayGeometryRef = useRef<OverlayGeometryReport | null>(null);
	const baselineOverlayBandRef = useRef<number | null>(null);
	const dockCollisionRef = useRef<DockCollisionTracker>({
		active: false,
		moved: false,
		resolvers: [],
	});
	const glideRef = useRef<ActiveGlide | null>(null);
	const liveAnchorRef = useRef<ReadingAnchor | null>(null);
	const pendingAnchorLockRef = useRef<ReadingAnchor | null>(null);
	const [anchorCommitTick, setAnchorCommitTick] = useState(0);

	const userScrollListenersRef = useRef<Set<(event: TranscriptUserScrollEvent) => void>>(new Set());

	const dispatch = useCallback((intent: TranscriptViewportIntent): TranscriptViewportState => {
		const prev = stateRef.current;
		const next = reduceTranscriptViewportState(prev, intent);
		stateRef.current = next;
		if (statesDifferForRender(prev, next)) {
			setState(next);
		}
		return next;
	}, []);

	const writeScrollTop = useCallback((scroller: HTMLElement, nextTop: number) => {
		const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
		const clamped = Math.max(0, Math.min(maxScroll, nextTop));
		scroller.scrollTop = clamped;
		expectedScrollTopRef.current = scroller.scrollTop;
		prevScrollTopRef.current = scroller.scrollTop;
		prevMaxScrollRef.current = maxScroll;
	}, []);

	const applyRunwayFillerHeight = useCallback((scroller: HTMLElement, nextPx: number) => {
		const clamped = Math.max(0, Math.round(nextPx));
		const runwayEl = findRunwayElement(scroller);
		if (runwayEl) {
			runwayEl.style.height = clamped > 0 ? `${clamped}px` : "0px";
		}
		if (stageRunwayRef.current !== clamped) {
			stageRunwayRef.current = clamped;
			setStageRunwayPx(clamped);
		}
	}, []);

	const syncActiveStageRunway = useCallback(
		(scroller: HTMLElement, content: HTMLElement) => {
			const stage = activeStageRef.current;
			if (!stage || stage.stageMinHeightPx <= 0) return;
			const anchorEl = resolveStageAnchorElement(scroller, stage);
			const tailEl = findTailElement(scroller, content);
			if (!anchorEl || !tailEl) return;
			stage.anchorEl = anchorEl;
			const anchorRect = anchorEl.getBoundingClientRect();
			const tailRect = tailEl.getBoundingClientRect();
			const exchangeHeight = Math.max(0, tailRect.bottom - anchorRect.top);
			const neededFiller = Math.max(0, Math.ceil(stage.stageMinHeightPx - exchangeHeight));
			applyRunwayFillerHeight(scroller, neededFiller);
		},
		[applyRunwayFillerHeight],
	);

	const finishDockCollision = useCallback((moved?: boolean) => {
		const tracker = dockCollisionRef.current;
		if (!tracker.active && tracker.resolvers.length === 0) return;
		const didMove = moved ?? tracker.moved;
		tracker.active = false;
		tracker.moved = false;
		const pending = tracker.resolvers.splice(0, tracker.resolvers.length);
		for (const resolve of pending) resolve(didMove);
	}, []);

	const refreshLiveAnchor = useCallback(() => {
		const scroller = scrollRef.current;
		const content = contentRef.current;
		if (!scroller || !content) return;
		liveAnchorRef.current = captureVisibleReadingAnchor(scroller, content);
	}, [scrollRef, contentRef]);

	const pinAnchorElement = useCallback(
		(element: HTMLElement | null) => {
			const scroller = scrollRef.current;
			if (!scroller || !element) return;
			const pinned = capturePinnedReadingAnchor(scroller, element);
			if (pinned) {
				liveAnchorRef.current = pinned;
			}
		},
		[scrollRef],
	);

	const getVisibleGeometry = useCallback(
		(scroller: HTMLElement): VisibleViewportGeometry => {
			const scrollerRect = scroller.getBoundingClientRect();
			const overlay = overlayGeometryRef.current;
			const overlayTop = overlay && Number.isFinite(overlay.overlayTop) && overlay.overlayTop > 0
				? Math.min(scrollerRect.bottom, overlay.overlayTop)
				: scrollerRect.bottom;
			const fadeClearancePx = overlay?.fadeClearancePx ?? defaultFadeClearancePx;
			const overlayBandHeight = Math.max(0, scrollerRect.bottom - overlayTop + fadeClearancePx);
			const visibleHeight = Math.max(
				TRANSCRIPT_VIEWPORT_DEFAULTS.minVisibleHeightPx,
				scroller.clientHeight - overlayBandHeight,
			);
			return { scrollerRect, overlayTop, fadeClearancePx, overlayBandHeight, visibleHeight };
		},
		[defaultFadeClearancePx],
	);

	const measureOcclusion = useCallback(
		(source: OcclusionChangeSource = "layout") => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (!scroller || !content) return { occludedPx: 0, hasMoreBelow: false };
			const tail = findTailElement(scroller, content);
			if (!tail) {
				dispatch({ type: "overlay-clearance", occludedPx: 0, source });
				return { occludedPx: 0, hasMoreBelow: false };
			}
			const { overlayTop, fadeClearancePx } = getVisibleGeometry(scroller);
			const tailRect = tail.getBoundingClientRect();
			const result = computeTailOcclusion({
				tailBottom: tailRect.bottom,
				overlayTop,
				fadeClearancePx,
				prevHasMoreBelow: stateRef.current.hasMoreBelow,
				phase: stateRef.current.phase,
				isStreaming: stateRef.current.isStreaming,
				tailOccludedByNewContentOrGrowth: stateRef.current.tailOccludedByNewContentOrGrowth,
			});
			dispatch({ type: "overlay-clearance", occludedPx: result.occludedPx, source });
			return { occludedPx: result.occludedPx, hasMoreBelow: result.hasMoreBelow };
		},
		[scrollRef, contentRef, getVisibleGeometry, dispatch],
	);

	const computeClearTailScrollTop = useCallback(
		(scroller: HTMLElement, content: HTMLElement): number => {
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const tail = findTailElement(scroller, content);
			if (!tail) return maxScroll;
			const { overlayTop, fadeClearancePx } = getVisibleGeometry(scroller);
			const tailRect = tail.getBoundingClientRect();
			const visibleBottom = overlayTop - fadeClearancePx;
			const occludedPx = tailRect.bottom - visibleBottom;
			return computeScrollTopToClearTail({
				currentScrollTop: scroller.scrollTop,
				occludedPx,
				maxScroll,
			});
		},
		[getVisibleGeometry],
	);

	const {
		clearHighlight,
		cancelGlide,
		startGlide,
		jumpToBottom,
		scrollToBottom,
		jumpToTarget,
		stopScroll,
	} = useTranscriptGlide({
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
	});

	const {
		stageUserTurn,
		applyLiveDockCollision,
		reconcileDockOpening,
		reportOverlayGeometry,
	} = useTranscriptStageAndDock({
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
	});

	const preserveAnchor = useCallback(
		(mutate?: () => void) => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (scroller && content) {
				const captured = captureVisibleReadingAnchor(scroller, content) ?? liveAnchorRef.current;
				if (captured) {
					pendingAnchorLockRef.current = captured;
					setAnchorCommitTick((n) => n + 1);
				}
			}
			mutate?.();
		},
		[scrollRef, contentRef],
	);

	useIsoLayoutEffect(() => {
		const locked = pendingAnchorLockRef.current;
		if (!locked) return;
		pendingAnchorLockRef.current = null;
		const scroller = scrollRef.current;
		if (!scroller) return;
		const el = resolveReadingAnchorElement(scroller, locked);
		if (!el) return;
		const scrollerRect = scroller.getBoundingClientRect();
		const currentRelTop = el.getBoundingClientRect().top - scrollerRect.top;
		const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
		const compensated = computeAnchorCompensation({
			savedRelTop: locked.relTop,
			currentRelTop,
			currentScrollTop: scroller.scrollTop,
			maxScroll,
		});
		if (Math.abs(compensated - scroller.scrollTop) >= 0.5) {
			writeScrollTop(scroller, compensated);
		}
		measureOcclusion("layout");
		refreshLiveAnchor();
	}, [anchorCommitTick, scrollRef, writeScrollTop, measureOcclusion, refreshLiveAnchor]);

	const markUserGesture = useCallback(() => {
		activeUserGestureRef.current = true;
		if (userGestureClearRef.current !== null) {
			cancelAnimationFrame(userGestureClearRef.current);
		}
		userGestureClearRef.current = requestAnimationFrame(() => {
			userGestureClearRef.current = null;
			activeUserGestureRef.current = false;
		});
	}, []);

	const handleUserScrollDelta = useCallback(
		(scroller: HTMLElement, direction: ScrollDirection) => {
			cancelGlide(false);
			finishDockCollision(false);
			dispatch({ type: "user-scroll", direction });
			const { occludedPx, hasMoreBelow } = measureOcclusion("scroll");
			refreshLiveAnchor();
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const distanceFromBottom = Math.max(0, maxScroll - scroller.scrollTop);
			const payload: TranscriptUserScrollEvent = {
				direction,
				distanceFromBottom,
				occludedPx,
				isAtBottom: !hasMoreBelow,
				scrollTop: scroller.scrollTop,
			};
			for (const listener of userScrollListenersRef.current) {
				listener(payload);
			}
		},
		[cancelGlide, finishDockCollision, dispatch, measureOcclusion, refreshLiveAnchor],
	);

	const forwardWheel = useCallback(
		(event: WheelEvent, overlayRoot: HTMLElement): boolean => {
			const scroller = scrollRef.current;
			if (!scroller) return false;
			if (stateRef.current.phase === "modal-frozen") return false;
			const deltaPx = computeForwardedDockWheelDelta(event, overlayRoot, scroller.clientHeight);
			if (deltaPx === null) return false;
			event.preventDefault();
			markUserGesture();
			cancelGlide(false);
			const prevTop = scroller.scrollTop;
			const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const nextTop = Math.max(0, Math.min(maxScroll, prevTop + deltaPx));
			scroller.scrollTop = nextTop;
			expectedScrollTopRef.current = scroller.scrollTop;
			prevScrollTopRef.current = scroller.scrollTop;
			prevMaxScrollRef.current = maxScroll;
			const direction: ScrollDirection =
				deltaPx < -0.5 ? "up" : deltaPx > 0.5 ? "down" : "neutral";
			handleUserScrollDelta(scroller, direction);
			return true;
		},
		[scrollRef, markUserGesture, cancelGlide, handleUserScrollDelta],
	);

	const notifyStreamState = useCallback(
		(streaming: boolean) => {
			const prevStreaming = stateRef.current.isStreaming;
			if (streaming === prevStreaming) return;
			if (streaming) {
				dispatch({
					type: "stream-start",
					userWasAtTail: !stateRef.current.hasMoreBelow || stateRef.current.wasAtTail,
				});
			} else {
				dispatch({ type: "stream-end" });
			}
			measureOcclusion("stream");
			if (!streaming && !glideRef.current && !dockCollisionRef.current.active) {
				refreshLiveAnchor();
			}
		},
		[dispatch, measureOcclusion, refreshLiveAnchor],
	);

	const subscribeUserScroll = useCallback(
		(listener: (event: TranscriptUserScrollEvent) => void) => {
			userScrollListenersRef.current.add(listener);
			return () => {
				userScrollListenersRef.current.delete(listener);
			};
		},
		[],
	);

	const reconcileLayout = useCallback(
		(source: OcclusionChangeSource = "layout") => {
			const scroller = scrollRef.current;
			const content = contentRef.current;
			if (scroller && content) {
				syncActiveStageRunway(scroller, content);
			}
			measureOcclusion(source);
			if (stateRef.current.phase === "settled-reading" || stateRef.current.phase === "reading-turn") {
				refreshLiveAnchor();
			}
		},
		[scrollRef, contentRef, syncActiveStageRunway, measureOcclusion, refreshLiveAnchor],
	);

	// ── Declarative Modal Freeze (`InteractionLayers.hasTranscriptFreezeLayer()`) ──
	const hasFreezeLayer = useSyncExternalStore(
		interactions ? interactions.subscribe : NOOP_SUBSCRIBE,
		interactions ? interactions.hasTranscriptFreezeLayer : FALSE_SNAPSHOT,
		FALSE_SNAPSHOT,
	);
	const prevFreezeRef = useRef(false);
	useIsoLayoutEffect(() => {
		if (hasFreezeLayer === prevFreezeRef.current) return;
		prevFreezeRef.current = hasFreezeLayer;
		const scroller = scrollRef.current;
		if (hasFreezeLayer) {
			cancelGlide(false);
			finishDockCollision(false);
			dispatch({ type: "modal-lock", scrollTop: scroller?.scrollTop ?? 0 });
		} else {
			const savedTop = stateRef.current.frozenScrollTop;
			dispatch({ type: "modal-unlock" });
			if (scroller && savedTop !== null) {
				writeScrollTop(scroller, savedTop);
			}
			measureOcclusion("layout");
			refreshLiveAnchor();
		}
	}, [hasFreezeLayer, scrollRef, cancelGlide, finishDockCollision, dispatch, writeScrollTop, measureOcclusion, refreshLiveAnchor]);

	// ── Initial Pre-Paint Bottom Arrival (skipped when URL carries #message-… deep link) ──
	useIsoLayoutEffect(() => {
		const scroller = scrollRef.current;
		const content = contentRef.current;
		if (!scroller || !content || initialDoneRef.current) return;
		initialDoneRef.current = true;
		const hasHashTarget =
			typeof window !== "undefined" &&
			typeof window.location?.hash === "string" &&
			window.location.hash.startsWith("#message-");
		if (hasHashTarget) {
			expectedScrollTopRef.current = scroller.scrollTop;
			prevScrollTopRef.current = scroller.scrollTop;
			prevMaxScrollRef.current = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			measureOcclusion("layout");
			refreshLiveAnchor();
			return;
		}
		if (initial === "instant" || prefersReducedMotion()) {
			const target = computeClearTailScrollTop(scroller, content);
			writeScrollTop(scroller, target);
			measureOcclusion("layout");
			refreshLiveAnchor();
		} else {
			void jumpToBottom("smooth");
		}
	}, [scrollRef, contentRef, initial, computeClearTailScrollTop, writeScrollTop, measureOcclusion, refreshLiveAnchor, jumpToBottom]);

	// ── Single Scroller Listeners & Pre-Paint ResizeObserver ──
	useEffect(() => {
		const scroller = scrollRef.current;
		const content = contentRef.current;
		if (!scroller || !content) return;

		prevScrollTopRef.current = scroller.scrollTop;
		expectedScrollTopRef.current = scroller.scrollTop;
		prevMaxScrollRef.current = Math.max(0, scroller.scrollHeight - scroller.clientHeight);

		const onWheel = () => {
			if (stateRef.current.phase === "modal-frozen") return;
			markUserGesture();
			cancelGlide(false);
		};
		const onTouchStart = () => {
			if (stateRef.current.phase === "modal-frozen") return;
			markUserGesture();
			cancelGlide(false);
		};
		const onPointerDown = (e: PointerEvent) => {
			if (stateRef.current.phase === "modal-frozen") return;
			const rect = scroller.getBoundingClientRect();
			const onScrollbar = e.clientX >= rect.left + scroller.clientWidth || e.clientX <= rect.left;
			if (onScrollbar) {
				markUserGesture();
				cancelGlide(false);
			}
		};
		// Click-Anchored Downward Disclosure Law: capture any pointerdown, keyboard
		// activation (Enter / Space), or click on an in-flow transcript disclosure
		// trigger BEFORE its toggle handler runs so the clicked header and everything
		// above it stay bolted at 0.00px drift while content below glides smoothly
		// downward (and back upward on close).
		const onDisclosureIntentCapture = (e: Event) => {
			if (stateRef.current.phase === "modal-frozen") return;
			if (glideRef.current || dockCollisionRef.current.active) return;
			const anchorTarget = resolveDisclosureAnchorTarget(e.target, content);
			if (anchorTarget) {
				pinAnchorElement(anchorTarget);
			}
		};
		const onDisclosureKeyDownCapture = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
			if (e.key !== "Enter" && e.key !== " ") return;
			onDisclosureIntentCapture(e);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (stateRef.current.phase === "modal-frozen") return;
			if (!SCROLL_KEYS.has(e.key) || isEditableEventTarget(e.target)) return;
			if (e.key === " " && isInteractiveSpaceTarget(e.target)) return;
			markUserGesture();
			cancelGlide(false);
		};
		const onScroll = () => {
			const currentState = stateRef.current;
			if (currentState.phase === "modal-frozen") {
				if (currentState.frozenScrollTop !== null && Math.abs(scroller.scrollTop - currentState.frozenScrollTop) > 0.5) {
					writeScrollTop(scroller, currentState.frozenScrollTop);
				}
				return;
			}
			const actualScrollTop = scroller.scrollTop;
			const currentMaxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const classification = classifyScrollEvent({
				expectedScrollTop: expectedScrollTopRef.current,
				actualScrollTop,
				prevScrollTop: prevScrollTopRef.current,
				prevMaxScroll: prevMaxScrollRef.current,
				currentMaxScroll,
				hasActiveUserGesture: activeUserGestureRef.current,
			});
			prevScrollTopRef.current = actualScrollTop;
			prevMaxScrollRef.current = currentMaxScroll;
			expectedScrollTopRef.current = actualScrollTop;

			if (classification.kind === "programmatic") {
				measureOcclusion("scroll");
				if (!glideRef.current && !dockCollisionRef.current.active) {
					refreshLiveAnchor();
				}
				return;
			}
			if (classification.kind === "container-clamp") {
				measureOcclusion("layout");
				refreshLiveAnchor();
				return;
			}
			handleUserScrollDelta(scroller, classification.direction);
		};
		const handleLayoutMutation = () => {
			const currentPhase = stateRef.current.phase;
			if (currentPhase === "modal-frozen") {
				prevMaxScrollRef.current = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
				return;
			}
			syncActiveStageRunway(scroller, content);
			const currentMaxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);

			if (dockCollisionRef.current.active && overlayGeometryRef.current) {
				const overlay = overlayGeometryRef.current;
				const fade = overlay.fadeClearancePx ?? defaultFadeClearancePx;
				const targetOverlayTop =
					!overlay.morphing &&
					overlay.settledOverlayTop !== undefined &&
					Number.isFinite(overlay.settledOverlayTop) &&
					overlay.settledOverlayTop > 0
						? overlay.settledOverlayTop
						: overlay.overlayTop;
				if (applyLiveDockCollision(targetOverlayTop, fade)) {
					dockCollisionRef.current.moved = true;
				}
				if (!overlay.morphing) {
					finishDockCollision();
				}
			}

			if (
				!activeUserGestureRef.current &&
				!glideRef.current &&
				(currentPhase === "settled-reading" || currentPhase === "reading-turn") &&
				liveAnchorRef.current
			) {
				const anchorEl = resolveReadingAnchorElement(scroller, liveAnchorRef.current);
				if (anchorEl) {
					const scrollerRect = scroller.getBoundingClientRect();
					const currentRelTop = anchorEl.getBoundingClientRect().top - scrollerRect.top;
					const compensated = computeAnchorCompensation({
						savedRelTop: liveAnchorRef.current.relTop,
						currentRelTop,
						currentScrollTop: scroller.scrollTop,
						maxScroll: currentMaxScroll,
					});
					if (Math.abs(compensated - scroller.scrollTop) >= 0.5) {
						writeScrollTop(scroller, compensated);
					}
					liveAnchorRef.current = {
						...liveAnchorRef.current,
						element: anchorEl,
						relTop: anchorEl.getBoundingClientRect().top - scrollerRect.top,
					};
				}
			}

			prevMaxScrollRef.current = currentMaxScroll;
			measureOcclusion(stateRef.current.isStreaming ? "stream" : "layout");
		};

		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleLayoutMutation) : null;
		ro?.observe(content);
		ro?.observe(scroller);
		const vv = typeof window !== "undefined" ? window.visualViewport : null;
		vv?.addEventListener?.("resize", handleLayoutMutation);
		const offZoom = typeof window !== "undefined" ? window.lh?.onZoom?.(handleLayoutMutation) : undefined;
		scroller.addEventListener("wheel", onWheel, { passive: true });
		scroller.addEventListener("touchstart", onTouchStart, { passive: true });
		scroller.addEventListener("pointerdown", onPointerDown, { passive: true });
		scroller.addEventListener("pointerdown", onDisclosureIntentCapture, { capture: true, passive: true });
		scroller.addEventListener("keydown", onDisclosureKeyDownCapture, { capture: true, passive: true });
		scroller.addEventListener("click", onDisclosureIntentCapture, { capture: true, passive: true });
		window.addEventListener("keydown", onKeyDown, { passive: true });
		scroller.addEventListener("scroll", onScroll, { passive: true });

		return () => {
			cancelGlide(false);
			finishDockCollision(false);
			clearHighlight();
			if (userGestureClearRef.current !== null) {
				cancelAnimationFrame(userGestureClearRef.current);
				userGestureClearRef.current = null;
			}
			ro?.disconnect();
			vv?.removeEventListener?.("resize", handleLayoutMutation);
			offZoom?.();
			scroller.removeEventListener("wheel", onWheel);
			scroller.removeEventListener("touchstart", onTouchStart);
			scroller.removeEventListener("pointerdown", onPointerDown);
			scroller.removeEventListener("pointerdown", onDisclosureIntentCapture, { capture: true });
			scroller.removeEventListener("keydown", onDisclosureKeyDownCapture, { capture: true });
			scroller.removeEventListener("click", onDisclosureIntentCapture, { capture: true });
			window.removeEventListener("keydown", onKeyDown);
			scroller.removeEventListener("scroll", onScroll);
		};
	}, [
		scrollRef,
		contentRef,
		markUserGesture,
		cancelGlide,
		finishDockCollision,
		applyLiveDockCollision,
		defaultFadeClearancePx,
		clearHighlight,
		syncActiveStageRunway,
		writeScrollTop,
		measureOcclusion,
		refreshLiveAnchor,
		pinAnchorElement,
		handleUserScrollDelta,
	]);

	return useMemo<TranscriptViewportControllerHandle>(
		() => ({
			scrollRef,
			contentRef,
			state,
			isAtBottom: !state.hasMoreBelow,
			pausedAtAnchor: state.pillVariant === "more-below",
			pillVariant: state.pillVariant,
			stageRunwayPx,
			scrollToBottom,
			jumpToBottom,
			reconcileDockOpening,
			jumpToTarget,
			stageUserTurn,
			preserveAnchor,
			pinAnchorElement,
			forwardWheel,
			reportOverlayGeometry,
			notifyStreamState,
			subscribeUserScroll,
			stopScroll,
			reconcileLayout,
		}),
		[
			scrollRef,
			contentRef,
			state,
			stageRunwayPx,
			scrollToBottom,
			jumpToBottom,
			reconcileDockOpening,
			jumpToTarget,
			stageUserTurn,
			preserveAnchor,
			pinAnchorElement,
			forwardWheel,
			reportOverlayGeometry,
			notifyStreamState,
			subscribeUserScroll,
			stopScroll,
			reconcileLayout,
		],
	);
}

const NOOP_SUBSCRIBE = () => () => {};
const FALSE_SNAPSHOT = () => false;

const TranscriptViewportContext = createContext<TranscriptViewportControllerHandle | null>(null);

export const TranscriptViewportProvider = TranscriptViewportContext;

export function useOptionalTranscriptViewport(): TranscriptViewportControllerHandle | null {
	return use(TranscriptViewportContext);
}

export function useTranscriptViewport(): TranscriptViewportControllerHandle {
	const ctx = use(TranscriptViewportContext);
	if (!ctx) {
		throw new Error("useTranscriptViewport must be used within a <Conversation>");
	}
	return ctx;
}
