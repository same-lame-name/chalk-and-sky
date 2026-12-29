import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyOcclusionHysteresis,
	classifyScrollEvent,
	computeAnchorCompensation,
	computeDockCollisionScrollTop,
	computeDockSpacerHeight,
	computeGlideDurationMs,
	computeGlideScrollTop,
	computeRevealInPlaceTarget,
	computeScrollTopToClearTail,
	computeTailOcclusion,
	computeTargetJumpScrollTop,
	computeTurnStageTarget,
	createTranscriptViewportState,
	evaluateCubicBezierEase,
	MOTION_CONTRACT,
	reduceTranscriptViewportState,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
} from "../src/core/index.ts";

describe("TRANSCRIPT_VIEWPORT_DEFAULTS alignment", () => {
	it("derives staging duration from MOTION_CONTRACT and single-sources fade geometry", () => {
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.stageDurationMs, MOTION_CONTRACT.durationMs.open);
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.gradientHeightPx, 56);
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.fadeClearancePx, 24);
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.occlusionShowThresholdPx, 12);
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.occlusionHideThresholdPx, 4);
		assert.equal(TRANSCRIPT_VIEWPORT_DEFAULTS.programmaticEpsilonPx, 1.5);
	});
});

describe("reduceTranscriptViewportState — 5-state finite machine", () => {
	it("walks full user-send -> turn-staging -> reading-turn -> stream-end lifecycle and preserves 'More below ↓' past settle", () => {
		let s = createTranscriptViewportState();
		assert.equal(s.phase, "settled-reading");
		assert.equal(s.pillVariant, "hidden");

		// Learner sends a prompt -> enters turn-staging
		s = reduceTranscriptViewportState(s, { type: "user-send", hasStageTarget: true });
		assert.equal(s.phase, "turn-staging");
		assert.equal(s.isStreaming, true);
		assert.equal(s.pillVariant, "hidden");

		// Staging glide lands -> enters reading-turn (scrollTop now bolted)
		s = reduceTranscriptViewportState(s, { type: "stage-arrived", stillStreaming: true });
		assert.equal(s.phase, "reading-turn");
		assert.equal(s.pillVariant, "hidden");

		// Stream pours past visible bottom edge above dock -> "More below ↓" surfaces
		s = reduceTranscriptViewportState(s, { type: "overlay-clearance", occludedPx: 18, source: "stream" });
		assert.equal(s.hasMoreBelow, true);
		assert.equal(s.pillVariant, "more-below");

		// Stream finishes while unread tail is still occluded -> MUST keep "more-below" (never downgrade to bare icon)
		s = reduceTranscriptViewportState(s, { type: "stream-end" });
		assert.equal(s.phase, "settled-reading");
		assert.equal(s.isStreaming, false);
		assert.equal(s.hasMoreBelow, true);
		assert.equal(s.pillVariant, "more-below");

		// Learner clicks "More below ↓" -> jumping -> lands clear (-12px) -> hidden
		s = reduceTranscriptViewportState(s, { type: "jump-bottom" });
		assert.equal(s.phase, "jumping");
		s = reduceTranscriptViewportState(s, { type: "overlay-clearance", occludedPx: -12, source: "scroll" });
		assert.equal(s.hasMoreBelow, false);
		assert.equal(s.pillVariant, "hidden");
		s = reduceTranscriptViewportState(s, { type: "jump-arrived", stillStreaming: false });
		assert.equal(s.phase, "settled-reading");
		assert.equal(s.wasAtTail, true);
	});

	it("re-bolts in reading-turn after mid-stream 'More below ↓' click and re-lights pill if streaming continues", () => {
		let s = createTranscriptViewportState({ isStreaming: true, wasAtTail: true });
		assert.equal(s.phase, "reading-turn");

		s = reduceTranscriptViewportState(s, { type: "overlay-clearance", occludedPx: 40, source: "stream" });
		assert.equal(s.pillVariant, "more-below");

		// User clicks "More below ↓" mid-stream
		s = reduceTranscriptViewportState(s, { type: "jump-bottom" });
		assert.equal(s.phase, "jumping");
		s = reduceTranscriptViewportState(s, { type: "overlay-clearance", occludedPx: -12, source: "scroll" });
		s = reduceTranscriptViewportState(s, { type: "jump-arrived", stillStreaming: true });
		assert.equal(s.phase, "reading-turn");
		assert.equal(s.pillVariant, "hidden");

		// Teacher keeps pouring past the dock edge -> pill quietly returns without chasing scrollTop
		s = reduceTranscriptViewportState(s, { type: "overlay-clearance", occludedPx: 22, source: "stream" });
		assert.equal(s.phase, "reading-turn");
		assert.equal(s.pillVariant, "more-below");
	});

	it("distinguishes compact '↓' (scroll up in settled history) from 'More below ↓' (dock/composer growth over tail)", () => {
		// Case 1: Settled at bottom, user scrolls UP into history -> compact "jump-latest"
		let historyScroll = createTranscriptViewportState();
		historyScroll = reduceTranscriptViewportState(historyScroll, { type: "user-scroll", direction: "up" });
		historyScroll = reduceTranscriptViewportState(historyScroll, {
			type: "overlay-clearance",
			occludedPx: 240,
			source: "scroll",
		});
		assert.equal(historyScroll.hasMoreBelow, true);
		assert.equal(historyScroll.pillVariant, "jump-latest");

		// Case 2: Settled at bottom, composer grows / dictation pill opens over last lines -> labeled "more-below"
		let dockGrowth = createTranscriptViewportState();
		dockGrowth = reduceTranscriptViewportState(dockGrowth, {
			type: "overlay-clearance",
			occludedPx: 28,
			source: "overlay",
		});
		assert.equal(dockGrowth.hasMoreBelow, true);
		assert.equal(dockGrowth.pillVariant, "more-below");

		// Case 3: User scrolled up in history ("jump-latest"), then a background wake turn starts -> upgrades to "more-below" without yanking phase
		const wake = reduceTranscriptViewportState(historyScroll, { type: "stream-start", userWasAtTail: false });
		assert.equal(wake.phase, "settled-reading", "background wake turn must never yank scrolled-up reader");
		assert.equal(wake.isStreaming, true);
		assert.equal(wake.pillVariant, "more-below");
	});

	it("cancels in-flight turn-staging or jumping glides in 0ms on manual user-scroll", () => {
		let s = createTranscriptViewportState();
		s = reduceTranscriptViewportState(s, { type: "user-send", hasStageTarget: true });
		assert.equal(s.phase, "turn-staging");
		s = reduceTranscriptViewportState(s, { type: "user-scroll", direction: "up" });
		assert.equal(s.phase, "settled-reading");

		s = reduceTranscriptViewportState(s, { type: "jump-target" });
		assert.equal(s.phase, "jumping");
		s = reduceTranscriptViewportState(s, { type: "user-scroll", direction: "down" });
		assert.equal(s.phase, "settled-reading");
	});

	it("handles modal-frozen lock/unlock, nested modals, stream events behind modals, and input blocking", () => {
		let s = createTranscriptViewportState({ isStreaming: true, wasAtTail: true });
		assert.equal(s.phase, "reading-turn");

		// Open modal (e.g. Settings or PlanPopup) -> freezes scrollTop & return phase
		s = reduceTranscriptViewportState(s, { type: "modal-lock", scrollTop: 1420 });
		assert.equal(s.phase, "modal-frozen");
		assert.equal(s.frozenScrollTop, 1420);
		assert.equal(s.frozenReturnPhase, "reading-turn");

		// Nested modal lock must NOT overwrite original saved scrollTop or return phase
		s = reduceTranscriptViewportState(s, { type: "modal-lock", scrollTop: 0 });
		assert.equal(s.frozenScrollTop, 1420);
		assert.equal(s.frozenReturnPhase, "reading-turn");

		// Background scroll/jump/send attempts are blocked while frozen
		assert.equal(reduceTranscriptViewportState(s, { type: "user-scroll", direction: "up" }), s);
		assert.equal(reduceTranscriptViewportState(s, { type: "jump-bottom" }), s);
		assert.equal(reduceTranscriptViewportState(s, { type: "user-send", hasStageTarget: true }), s);

		// Stream settles while modal is still open -> return phase updates cleanly to settled-reading
		s = reduceTranscriptViewportState(s, { type: "stream-end" });
		assert.equal(s.phase, "modal-frozen");
		assert.equal(s.isStreaming, false);
		assert.equal(s.frozenReturnPhase, "settled-reading");

		// Close modal -> restores settled-reading and clears frozen markers
		s = reduceTranscriptViewportState(s, { type: "modal-unlock" });
		assert.equal(s.phase, "settled-reading");
		assert.equal(s.frozenScrollTop, null);
		assert.equal(s.frozenReturnPhase, null);
	});

	it("cancels in-flight glide cleanly if a modal opens mid-glide so unlock does not resume stale animation", () => {
		let s = createTranscriptViewportState();
		s = reduceTranscriptViewportState(s, { type: "jump-bottom" });
		assert.equal(s.phase, "jumping");

		s = reduceTranscriptViewportState(s, { type: "modal-lock", scrollTop: 500 });
		assert.equal(s.phase, "modal-frozen");
		assert.equal(s.frozenReturnPhase, "settled-reading");

		s = reduceTranscriptViewportState(s, { type: "modal-unlock" });
		assert.equal(s.phase, "settled-reading");
	});
});

describe("Law 1 — computeTurnStageTarget (short chats, normal prompts, tall prompts & tall AnsweredCards)", () => {
	it("returns 0px runway and 0 targetScrollTop on fresh Turn 1 exchanges (zero phantom scrollbar)", () => {
		const res = computeTurnStageTarget({
			promptTopInContent: 16,
			promptHeight: 54,
			viewportHeight: 800,
			overlayBandHeight: 160,
			naturalContentHeightWithoutRunway: 260,
		});
		assert.equal(res.runwayMinHeightPx, 0);
		assert.equal(res.targetScrollTop, 0);
		assert.equal(res.usedTallCommitCap, false);

		// Even sitting at 28px (within +4px of 24px topPad) stays 0px runway on short session
		const withinTolerance = computeTurnStageTarget({
			promptTopInContent: 28,
			promptHeight: 54,
			viewportHeight: 800,
			overlayBandHeight: 160,
			naturalContentHeightWithoutRunway: 260,
		});
		assert.equal(withinTolerance.runwayMinHeightPx, 0);
		assert.equal(withinTolerance.targetScrollTop, 0);
	});

	it("stages normal multi-turn prompts cleanly at topPaddingPx with exact reachable runway", () => {
		const res = computeTurnStageTarget({
			promptTopInContent: 1600,
			promptHeight: 60,
			viewportHeight: 800,
			overlayBandHeight: 160, // visibleHeight = 640
			naturalContentHeightWithoutRunway: 1820,
		});
		assert.equal(res.usedTallCommitCap, false);
		assert.equal(res.targetScrollTop, 1600 - 24);
		assert.equal(res.runwayMinHeightPx, 640 - 24);

		// Reachability proof: promptTop + runway + overlayBand - viewportHeight >= targetScrollTop
		const maxScrollWithStage = 1600 + res.runwayMinHeightPx + 160 - 800;
		assert.ok(maxScrollWithStage >= res.targetScrollTop);
	});

	it("applies the 38% / 42% tall-commit cap for long pasted prompts AND tall graded AnsweredCards", () => {
		// 460px tall graded AnsweredCard (options + confidence + thinking + explanation) in 640px visible viewport
		const res = computeTurnStageTarget({
			promptTopInContent: 1200,
			promptHeight: 460,
			viewportHeight: 800,
			overlayBandHeight: 160, // visibleHeight = 640; 38% = 243.2, 42% = 268.8
			naturalContentHeightWithoutRunway: 1820,
		});
		assert.equal(res.usedTallCommitCap, true);
		const expectedTarget = Math.round(1200 + 460 - 640 * 0.42);
		assert.equal(res.targetScrollTop, expectedTarget);

		// Verify bottom of AnsweredCard sits at ~42% of visibleHeight, leaving ~58% (~371px) open runway for teacher line 1
		const cardBottomInViewport = 1200 + 460 - res.targetScrollTop;
		assert.ok(Math.abs(cardBottomInViewport - 640 * 0.42) <= 1);
		const openRunwayBelowCard = 640 - cardBottomInViewport;
		assert.ok(openRunwayBelowCard >= 370);

		// Crucial reachability proof: runwayMinHeightPx must be tall enough to actually scroll to targetScrollTop!
		const maxScrollWithStage = 1200 + res.runwayMinHeightPx + 160 - 800;
		assert.ok(
			maxScrollWithStage >= res.targetScrollTop,
			`tall commit target ${res.targetScrollTop} must be reachable (maxScroll=${maxScrollWithStage})`,
		);
	});

	it("supports SideThread compact top padding and guards zero/NaN viewport sizes", () => {
		const side = computeTurnStageTarget({
			promptTopInContent: 500,
			promptHeight: 44,
			viewportHeight: 420,
			overlayBandHeight: 0,
			naturalContentHeightWithoutRunway: 560,
			topPaddingPx: TRANSCRIPT_VIEWPORT_DEFAULTS.sideThreadTopPaddingPx,
		});
		assert.equal(side.targetScrollTop, 488);
		assert.equal(side.runwayMinHeightPx, 408);

		const degenerate = computeTurnStageTarget({
			promptTopInContent: Number.NaN,
			promptHeight: -20,
			viewportHeight: 0,
			overlayBandHeight: 100,
			naturalContentHeightWithoutRunway: 0,
		});
		assert.deepEqual(degenerate, { targetScrollTop: 0, runwayMinHeightPx: 0, usedTallCommitCap: false });
	});
});

describe("Law 2 — computeTailOcclusion, hysteresis & dock-spacer reachability", () => {
	it("prevents 1px DPI/zoom flicker with asymmetric 12px show / 4px hide hysteresis", () => {
		// Initially hidden: 5px..12px stay hidden
		assert.equal(applyOcclusionHysteresis(5, false), false);
		assert.equal(applyOcclusionHysteresis(12, false), false);
		// Crosses > 12px -> shows
		assert.equal(applyOcclusionHysteresis(12.5, false), true);
		// While shown: stays visible down through 11px, 8px, 4.5px (no flicker!)
		assert.equal(applyOcclusionHysteresis(11, true), true);
		assert.equal(applyOcclusionHysteresis(4.5, true), true);
		// Clears <= 4px -> hides
		assert.equal(applyOcclusionHysteresis(4, true), false);
		assert.equal(applyOcclusionHysteresis(-12, true), false);
	});

	it("truthfully detects text occluded behind the bottom bar/fade while staying hidden on empty stage runway", () => {
		// 3-line reply inside an active Turn Stage: [data-transcript-tail] sits at y=340,
		// well above overlayTop=740 (visibleBottom=716) -> occludedPx = -376 -> hidden!
		const shortReply = computeTailOcclusion({
			tailBottom: 340,
			overlayTop: 740,
			prevHasMoreBelow: false,
			phase: "reading-turn",
			isStreaming: true,
		});
		assert.equal(shortReply.hasMoreBelow, false);
		assert.equal(shortReply.pillVariant, "hidden");
		assert.equal(shortReply.occludedPx, -376);

		// Last 2 lines sitting behind DockOverlay fade/bar (tailBottom = 735, visibleBottom = 716 -> occludedPx = 19)
		const hiddenBehindBar = computeTailOcclusion({
			tailBottom: 735,
			overlayTop: 740,
			prevHasMoreBelow: false,
			phase: "settled-reading",
			isStreaming: false,
			tailOccludedByNewContentOrGrowth: true,
		});
		assert.equal(hiddenBehindBar.occludedPx, 19);
		assert.equal(hiddenBehindBar.hasMoreBelow, true);
		assert.equal(hiddenBehindBar.pillVariant, "more-below");
	});

	it("computes scroll target to clear tail to -12px and maintains dock-spacer reachability", () => {
		assert.equal(
			computeScrollTopToClearTail({
				currentScrollTop: 500,
				occludedPx: 38,
				maxScroll: 700,
			}),
			550, // 500 + 38 + 12
		);
		// Clamps safely to maxScroll
		assert.equal(
			computeScrollTopToClearTail({
				currentScrollTop: 500,
				occludedPx: 300,
				maxScroll: 620,
			}),
			620,
		);

		assert.equal(computeDockSpacerHeight({ solidBlockHeightPx: 112 }), 112 + 56 + 16);
		assert.equal(computeDockSpacerHeight({ solidBlockHeightPx: 112, expandedDockFloorPx: 320 }), 320);

		// Monotonic guard: half-full / staged viewport with negative occlusion NEVER pulls text downward
		assert.equal(
			computeScrollTopToClearTail({
				currentScrollTop: 320,
				occludedPx: -260,
				maxScroll: 700,
			}),
			320,
		);
	});

	it("Physical Collision Law (computeDockCollisionScrollTop): 0px move until rising dock contacts tail, then strictly upward", () => {
		// Half-full viewport: tail sits 240px above the rising dock -> null (0px movement, zero dip)
		assert.equal(
			computeDockCollisionScrollTop({
				currentScrollTop: 250,
				occludedPx: -240,
				maxScroll: 800,
			}),
			null,
		);
		// Tail sits just outside the 12px breathing zone (occludedPx = -12) -> still null
		assert.equal(
			computeDockCollisionScrollTop({
				currentScrollTop: 250,
				occludedPx: -12,
				maxScroll: 800,
			}),
			null,
		);
		// Rising dock crosses into the 12px breathing band (occludedPx = -4 -> encroachment = +8px) -> monotonic push +8px
		assert.equal(
			computeDockCollisionScrollTop({
				currentScrollTop: 250,
				occludedPx: -4,
				maxScroll: 800,
			}),
			258,
		);
		// Rising dock overlaps tail by +90px -> pushes upward +102px, clamped to maxScroll
		assert.equal(
			computeDockCollisionScrollTop({
				currentScrollTop: 250,
				occludedPx: 90,
				maxScroll: 800,
			}),
			352,
		);
		assert.equal(
			computeDockCollisionScrollTop({
				currentScrollTop: 750,
				occludedPx: 90,
				maxScroll: 800,
			}),
			800,
		);
	});
});

describe("Law 3 — computeAnchorCompensation & classifyScrollEvent (including shrink-clamp guard)", () => {
	it("compensates above-fold height growth and shrink synchronously with 0px visible drift", () => {
		// Prepend/artifact expanded above viewport: anchor pushed down by +420px
		assert.equal(
			computeAnchorCompensation({
				savedRelTop: 32,
				currentRelTop: 452,
				currentScrollTop: 100,
				maxScroll: 2000,
			}),
			520,
		);
		// Fold collapsed above viewport: anchor pulled up by -180px
		assert.equal(
			computeAnchorCompensation({
				savedRelTop: 32,
				currentRelTop: -148,
				currentScrollTop: 600,
				maxScroll: 1800,
			}),
			420,
		);
		// Sub-0.5px subpixel rounding jitter is ignored
		assert.equal(
			computeAnchorCompensation({
				savedRelTop: 32,
				currentRelTop: 32.3,
				currentScrollTop: 600,
				maxScroll: 1800,
			}),
			600,
		);
	});

	it("classifies programmatic writes, direct user gestures, and container-shrink clamps accurately", () => {
		// 1. Matches controller's write within ±1.5px -> programmatic
		const prog = classifyScrollEvent({
			expectedScrollTop: 800,
			actualScrollTop: 801.2,
			prevScrollTop: 760,
			prevMaxScroll: 1500,
			currentMaxScroll: 1500,
			hasActiveUserGesture: false,
		});
		assert.equal(prog.kind, "programmatic");
		assert.equal(prog.direction, "down");

		// 2. Direct user gesture (wheel/touch/scrollbar/keys) -> always immediate user-scroll
		const gesture = classifyScrollEvent({
			expectedScrollTop: 800,
			actualScrollTop: 800,
			prevScrollTop: 800,
			prevMaxScroll: 1500,
			currentMaxScroll: 1500,
			hasActiveUserGesture: true,
		});
		assert.equal(gesture.kind, "user-scroll");

		// 3. Edge Case #4: Collapsing a tall <Fold> / DevTurnTrace near bottom clamps scrollTop
		//    from 2400 -> 2000 because maxScroll shrunk from 2400 -> 2000 (no user gesture).
		//    Must classify as "container-clamp", NEVER upward "user-scroll"!
		const clamp = classifyScrollEvent({
			expectedScrollTop: 2400,
			actualScrollTop: 2000,
			prevScrollTop: 2400,
			prevMaxScroll: 2400,
			currentMaxScroll: 2000,
			hasActiveUserGesture: false,
		});
		assert.equal(clamp.kind, "container-clamp");
		assert.equal(clamp.direction, "up");

		// 4. Unannounced scrollbar drag upward while maxScroll is unchanged -> user-scroll
		const drag = classifyScrollEvent({
			expectedScrollTop: 2400,
			actualScrollTop: 2150,
			prevScrollTop: 2400,
			prevMaxScroll: 2400,
			currentMaxScroll: 2400,
			hasActiveUserGesture: false,
		});
		assert.equal(drag.kind, "user-scroll");
		assert.equal(drag.direction, "up");

		// 5. Even if maxScroll shrunk slightly, dragging WELL above currentMaxScroll is user-scroll
		const dragDuringShrink = classifyScrollEvent({
			expectedScrollTop: 2400,
			actualScrollTop: 1500,
			prevScrollTop: 2400,
			prevMaxScroll: 2400,
			currentMaxScroll: 2000,
			hasActiveUserGesture: false,
		});
		assert.equal(dragDuringShrink.kind, "user-scroll");
	});
});

describe("Glide interpolation & target jump geometry", () => {
	it("uses one unified 380-620ms sqrt distance-scaled duration and true velvet rest-to-rest S-curve across all programmatic travels", () => {
		// All programmatic triggers share one identical duration curve
		for (const kind of ["turn-staging", "jump-bottom", "jump-target"] as const) {
			assert.equal(computeGlideDurationMs(0, kind), 380);
			assert.equal(computeGlideDurationMs(250, kind), 380);
			assert.equal(computeGlideDurationMs(2200, kind), 620);
			assert.equal(computeGlideDurationMs(6000, kind), 620);
			const midDur = computeGlideDurationMs(1225, kind);
			assert.ok(midDur > 530 && midDur < 570, `expected smooth sqrt mid duration around 550ms, got ${midDur}`);
		}

		let prev = -1;
		for (let i = 0; i <= 20; i++) {
			const y = evaluateCubicBezierEase(i / 20, 0.38, 0, 0.22, 1);
			assert.ok(y >= prev && y >= 0 && y <= 1, `expected monotone [0,1] at t=${i / 20}, got ${y}`);
			prev = y;
		}
		assert.equal(evaluateCubicBezierEase(0, 0.38, 0, 0.22, 1), 0);
		assert.equal(evaluateCubicBezierEase(1, 0.38, 0, 0.22, 1), 1);

		const reduced = computeGlideScrollTop({
			startScrollTop: 100,
			targetScrollTop: 1400,
			elapsedMs: 0,
			durationMs: 420,
			reducedMotion: true,
		});
		assert.deepEqual(reduced, { scrollTop: 1400, done: true });

		// Early launch (t=5%): starts gently from rest (< 2% of travel, zero frame-1 yank)
		const launch = computeGlideScrollTop({
			startScrollTop: 100,
			targetScrollTop: 1100,
			elapsedMs: 20,
			durationMs: 400,
			reducedMotion: false,
		});
		assert.equal(launch.done, false);
		assert.ok(launch.scrollTop - 100 < 20, `expected gentle start from rest (<20px at t=5%), got ${launch.scrollTop - 100}`);

		// Midpoint (t=50%): accelerated smoothly through middle and entering cushioned landing
		const mid = computeGlideScrollTop({
			startScrollTop: 100,
			targetScrollTop: 1100,
			elapsedMs: 200,
			durationMs: 400,
			reducedMotion: false,
		});
		assert.equal(mid.done, false);
		assert.ok(mid.scrollTop > 650 && mid.scrollTop < 1050, `expected cushioned cruise past midpoint, got ${mid.scrollTop}`);

		const end = computeGlideScrollTop({
			startScrollTop: 100,
			targetScrollTop: 1100,
			elapsedMs: 400,
			durationMs: 400,
			reducedMotion: false,
		});
		assert.deepEqual(end, { scrollTop: 1100, done: true });
	});

	it("computes top, center, and nearest jump targets respecting visible bottom clearance above DockOverlay", () => {
		assert.equal(
			computeTargetJumpScrollTop({
				targetTopInContent: 1200,
				targetHeight: 80,
				currentScrollTop: 0,
				viewportHeight: 800,
				visibleHeight: 620,
				maxScroll: 2000,
				align: "top",
			}),
			1184,
		);

		// Center aligns within visibleHeight (620), not full viewportHeight (800), so target never sits behind DockOverlay
		assert.equal(
			computeTargetJumpScrollTop({
				targetTopInContent: 1200,
				targetHeight: 80,
				currentScrollTop: 0,
				viewportHeight: 800,
				visibleHeight: 620,
				maxScroll: 2000,
				align: "center",
			}),
			1200 - 270, // (620 - 80) / 2 = 270
		);

		// Nearest: already visible above dock -> 0px scroll
		assert.equal(
			computeTargetJumpScrollTop({
				targetTopInContent: 500,
				targetHeight: 60,
				currentScrollTop: 400,
				viewportHeight: 800,
				visibleHeight: 620,
				maxScroll: 2000,
				align: "nearest",
			}),
			400,
		);

		// Nearest: target sits behind the dock (bottom = 1050 > 400 + 620 - 16 = 1004) -> nudges just clear
		assert.equal(
			computeTargetJumpScrollTop({
				targetTopInContent: 990,
				targetHeight: 60,
				currentScrollTop: 400,
				viewportHeight: 800,
				visibleHeight: 620,
				maxScroll: 2000,
				align: "nearest",
			}),
			1050 - (620 - 16), // 446
		);
	});
});

describe("Law 1b — computeRevealInPlaceTarget (nimble dock-answer landing)", () => {
	it("moves 0px when the newly settled AnsweredCard already fits in the space the dock just vacated", () => {
		// Viewport 800px, resting composer band 140px -> visibleHeight 660, visibleBottom 644 (topPad 24).
		// Card sits at relTop = 300, height = 280 -> relBottom = 580 <= 644.
		const res = computeRevealInPlaceTarget({
			cardTopInContent: 1500,
			cardHeight: 280,
			currentScrollTop: 1200,
			viewportHeight: 800,
			restingOverlayBandHeight: 140,
			maxScroll: 1800,
		});
		assert.deepEqual(res, { targetScrollTop: 1200, needsMove: false, extraRunwayPx: 0 });
	});

	it("nudges upward by ONLY the minimal protruding delta when the card extends slightly below the resting composer", () => {
		// Viewport 800px, resting band 140px -> visibleBottom = 644.
		// Card sits at relTop = 340, height = 420 -> relBottom = 760 (protrudes +116px below 644).
		// Must move ONLY +116px (keeping preceding teacher prose visible above!), NOT +316px to ceiling!
		const res = computeRevealInPlaceTarget({
			cardTopInContent: 1540,
			cardHeight: 420,
			currentScrollTop: 1200,
			viewportHeight: 800,
			restingOverlayBandHeight: 140,
			maxScroll: 1800,
		});
		assert.deepEqual(res, { targetScrollTop: 1316, needsMove: true, extraRunwayPx: 0 });
	});

	it("top-aligns cleanly when the card itself is taller than the visible window or clipped above topPad", () => {
		// Tall 700px card > usableSpan (620px): top-align to cardTop - 24 = 1476.
		const tall = computeRevealInPlaceTarget({
			cardTopInContent: 1500,
			cardHeight: 700,
			currentScrollTop: 1200,
			viewportHeight: 800,
			restingOverlayBandHeight: 140,
			maxScroll: 1400,
		});
		assert.deepEqual(tall, { targetScrollTop: 1476, needsMove: true, extraRunwayPx: 76 });

		// Card sitting scrolled above topPad (relTop = -80): gently reveal its top at 24px.
		const clippedTop = computeRevealInPlaceTarget({
			cardTopInContent: 1120,
			cardHeight: 260,
			currentScrollTop: 1200,
			viewportHeight: 800,
			restingOverlayBandHeight: 140,
			maxScroll: 1800,
		});
		assert.deepEqual(clippedTop, { targetScrollTop: 1096, needsMove: true, extraRunwayPx: 0 });
	});
});

