import {
	applyOcclusionHysteresis,
	finiteNonNeg,
	resolveScrollPillVariant,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type ScrollDirection,
	type ScrollEventKind,
	type TranscriptScrollPillVariant,
	type TranscriptViewportPhase,
} from "./transcript-viewport-constants.ts";

// ─── Law 1: Turn Stage Geometry ──────────────────────────────────────────────

export interface TurnStageTargetInput {
	promptTopInContent: number;
	promptHeight: number;
	viewportHeight: number;
	overlayBandHeight: number;
	naturalContentHeightWithoutRunway: number;
	topPaddingPx?: number;
	preferTopAnchor?: boolean;
}

export interface TurnStageTargetResult {
	targetScrollTop: number;
	runwayMinHeightPx: number;
	usedTallCommitCap: boolean;
}

export function computeTurnStageTarget(input: TurnStageTargetInput): TurnStageTargetResult {
	const promptTop = finiteNonNeg(input.promptTopInContent);
	const promptHeight = finiteNonNeg(input.promptHeight);
	const viewportHeight = finiteNonNeg(input.viewportHeight);
	const overlayBandHeight = finiteNonNeg(input.overlayBandHeight);
	const naturalContentHeight = finiteNonNeg(input.naturalContentHeightWithoutRunway);
	const requestedTopPad = finiteNonNeg(
		input.topPaddingPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.stageTopPaddingPx,
	);

	if (viewportHeight <= 0) {
		return { targetScrollTop: 0, runwayMinHeightPx: 0, usedTallCommitCap: false };
	}

	const visibleHeight = Math.max(
		TRANSCRIPT_VIEWPORT_DEFAULTS.minVisibleHeightPx,
		viewportHeight - overlayBandHeight,
	);
	const topPad = Math.min(requestedTopPad, visibleHeight * 0.25);

	const usedTallCommitCap =
		!input.preferTopAnchor &&
		promptHeight > visibleHeight * TRANSCRIPT_VIEWPORT_DEFAULTS.tallCommitHeightRatio;
	const desiredScrollTop = usedTallCommitCap
		? Math.max(
				0,
				promptTop + promptHeight - visibleHeight * TRANSCRIPT_VIEWPORT_DEFAULTS.tallCommitBottomRatio,
			)
		: Math.max(0, promptTop - topPad);

	const naturalMaxScroll = Math.max(0, naturalContentHeight - viewportHeight);

	if (
		naturalMaxScroll === 0 &&
		(desiredScrollTop <= 0.5 ||
			(!usedTallCommitCap &&
				promptTop <= topPad + TRANSCRIPT_VIEWPORT_DEFAULTS.shortSessionTopTolerancePx))
	) {
		return {
			targetScrollTop: 0,
			runwayMinHeightPx: 0,
			usedTallCommitCap,
		};
	}

	const runwayMinHeightPx =
		desiredScrollTop <= 0.5
			? 0
			: Math.max(0, Math.ceil(desiredScrollTop + visibleHeight - promptTop));

	return {
		targetScrollTop: Math.round(desiredScrollTop),
		runwayMinHeightPx,
		usedTallCommitCap,
	};
}

// ─── Law 1b: Reveal-In-Place Geometry (Submitted Dock Answers) ───────────────

export interface RevealInPlaceTargetInput {
	cardTopInContent: number;
	cardHeight: number;
	currentScrollTop: number;
	viewportHeight: number;
	restingOverlayBandHeight: number;
	maxScroll: number;
	topPaddingPx?: number;
	bottomPaddingPx?: number;
}

export interface RevealInPlaceTargetResult {
	targetScrollTop: number;
	needsMove: boolean;
	extraRunwayPx: number;
}

export function computeRevealInPlaceTarget(
	input: RevealInPlaceTargetInput,
): RevealInPlaceTargetResult {
	const cardTop = finiteNonNeg(input.cardTopInContent);
	const cardHeight = finiteNonNeg(input.cardHeight);
	const current = finiteNonNeg(input.currentScrollTop);
	const viewportHeight = finiteNonNeg(input.viewportHeight);
	const restingBand = finiteNonNeg(input.restingOverlayBandHeight);
	const maxScroll = finiteNonNeg(input.maxScroll);
	const requestedTopPad = finiteNonNeg(
		input.topPaddingPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.stageTopPaddingPx,
	);
	const requestedBottomPad = finiteNonNeg(
		input.bottomPaddingPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.targetBottomMarginPx,
	);

	if (viewportHeight <= 0) {
		return { targetScrollTop: Math.round(current), needsMove: false, extraRunwayPx: 0 };
	}

	const visibleHeight = Math.max(
		TRANSCRIPT_VIEWPORT_DEFAULTS.minVisibleHeightPx,
		viewportHeight - restingBand,
	);
	const topPad = Math.min(requestedTopPad, visibleHeight * 0.25);
	const bottomPad = Math.min(requestedBottomPad, visibleHeight * 0.15);
	const visibleBottom = Math.max(topPad + 40, visibleHeight - bottomPad);
	const usableSpan = visibleBottom - topPad;

	const cardRelTop = cardTop - current;
	const cardRelBottom = cardRelTop + cardHeight;

	if (cardRelTop >= topPad - 1 && cardRelBottom <= visibleBottom + 1) {
		return {
			targetScrollTop: Math.round(current),
			needsMove: false,
			extraRunwayPx: 0,
		};
	}

	let desired: number;
	if (cardHeight > usableSpan || cardRelTop < topPad - 1) {
		desired = Math.max(0, cardTop - topPad);
	} else {
		const minToClearBottom = cardTop + cardHeight - visibleBottom;
		desired = Math.max(0, Math.min(minToClearBottom, cardTop - topPad));
	}

	const rounded = Math.round(desired);
	const needsMove = Math.abs(rounded - current) > 1;
	const extraRunwayPx = rounded > maxScroll + 0.5 ? Math.ceil(rounded - maxScroll) : 0;

	return {
		targetScrollTop: needsMove ? rounded : Math.round(current),
		needsMove,
		extraRunwayPx: needsMove ? extraRunwayPx : 0,
	};
}

// ─── Law 2: True Visual Occlusion & Dock Spacer Reachability ─────────────────

export interface TailOcclusionInput {
	tailBottom: number;
	overlayTop: number;
	fadeClearancePx?: number;
	prevHasMoreBelow: boolean;
	phase?: TranscriptViewportPhase;
	isStreaming?: boolean;
	tailOccludedByNewContentOrGrowth?: boolean;
	showThresholdPx?: number;
	hideThresholdPx?: number;
}

export interface TailOcclusionResult {
	visibleBottom: number;
	occludedPx: number;
	hasMoreBelow: boolean;
	pillVariant: TranscriptScrollPillVariant;
}

export function computeTailOcclusion(input: TailOcclusionInput): TailOcclusionResult {
	const fadeClearancePx = finiteNonNeg(
		input.fadeClearancePx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.fadeClearancePx,
	);
	const overlayTop = Number.isFinite(input.overlayTop) ? input.overlayTop : 0;
	const tailBottom = Number.isFinite(input.tailBottom) ? input.tailBottom : 0;
	const visibleBottom = overlayTop - fadeClearancePx;
	const occludedPx = Number.isFinite(tailBottom - visibleBottom) ? tailBottom - visibleBottom : 0;
	const hasMoreBelow = applyOcclusionHysteresis(
		occludedPx,
		input.prevHasMoreBelow,
		input.showThresholdPx,
		input.hideThresholdPx,
	);
	const pillVariant = resolveScrollPillVariant({
		hasMoreBelow,
		phase: input.phase ?? "settled-reading",
		isStreaming: input.isStreaming ?? false,
		tailOccludedByNewContentOrGrowth: input.tailOccludedByNewContentOrGrowth ?? false,
	});
	return { visibleBottom, occludedPx, hasMoreBelow, pillVariant };
}

export function computeScrollTopToClearTail(input: {
	currentScrollTop: number;
	occludedPx: number;
	maxScroll: number;
	clearancePx?: number;
}): number {
	const current = finiteNonNeg(input.currentScrollTop);
	const maxScroll = finiteNonNeg(input.maxScroll);
	const clearance = finiteNonNeg(
		input.clearancePx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.glideTargetClearancePx,
	);
	if (!Number.isFinite(input.occludedPx)) return Math.min(current, maxScroll);
	const rawDelta = input.occludedPx + clearance;
	if (rawDelta <= 0) return Math.min(current, maxScroll);
	const target = current + rawDelta;
	return Math.max(Math.min(current, maxScroll), Math.min(maxScroll, Math.round(target)));
}

export function computeDockCollisionScrollTop(input: {
	currentScrollTop: number;
	occludedPx: number;
	maxScroll: number;
	clearancePx?: number;
}): number | null {
	const current = finiteNonNeg(input.currentScrollTop);
	const maxScroll = finiteNonNeg(input.maxScroll);
	const clearance = finiteNonNeg(
		input.clearancePx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.glideTargetClearancePx,
	);
	if (!Number.isFinite(input.occludedPx)) return null;
	const encroachmentPx = input.occludedPx + clearance;
	if (encroachmentPx <= 0.5) return null;
	const next = Math.min(maxScroll, Math.round(current + encroachmentPx));
	return next > current + 0.5 ? next : null;
}

export interface DockSpacerHeightInput {
	solidBlockHeightPx: number;
	gradientHeightPx?: number;
	reachabilityPadPx?: number;
	expandedDockFloorPx?: number;
}

export function computeDockSpacerHeight(input: DockSpacerHeightInput): number {
	const solid = finiteNonNeg(input.solidBlockHeightPx);
	const gradient = finiteNonNeg(
		input.gradientHeightPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.gradientHeightPx,
	);
	const pad = finiteNonNeg(
		input.reachabilityPadPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.dockReachabilityPadPx,
	);
	const floor = finiteNonNeg(input.expandedDockFloorPx ?? 0);
	return Math.ceil(Math.max(solid + gradient + pad, floor));
}

// ─── Law 3: Pre-Paint Anchor Compensation & User-Sovereignty Classifier ──────

export interface AnchorCompensationInput {
	savedRelTop: number;
	currentRelTop: number;
	currentScrollTop: number;
	maxScroll: number;
}

export function computeAnchorCompensation(input: AnchorCompensationInput): number {
	const currentScrollTop = finiteNonNeg(input.currentScrollTop);
	const maxScroll = finiteNonNeg(input.maxScroll);
	if (!Number.isFinite(input.savedRelTop) || !Number.isFinite(input.currentRelTop)) {
		return Math.min(currentScrollTop, maxScroll);
	}
	const delta = input.currentRelTop - input.savedRelTop;
	if (Math.abs(delta) < 0.5) return Math.min(currentScrollTop, maxScroll);
	return Math.max(0, Math.min(maxScroll, currentScrollTop + delta));
}

export interface ScrollEventClassificationInput {
	expectedScrollTop: number;
	actualScrollTop: number;
	prevScrollTop: number;
	prevMaxScroll: number;
	currentMaxScroll: number;
	hasActiveUserGesture: boolean;
	epsilonPx?: number;
	shrinkEpsilonPx?: number;
}

export interface ScrollEventClassification {
	kind: ScrollEventKind;
	direction: ScrollDirection;
	deltaPx: number;
}

export function classifyScrollEvent(
	input: ScrollEventClassificationInput,
): ScrollEventClassification {
	const epsilon = finiteNonNeg(
		input.epsilonPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.programmaticEpsilonPx,
	);
	const shrinkEps = finiteNonNeg(
		input.shrinkEpsilonPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.shrinkClampEpsilonPx,
	);
	const actual = finiteNonNeg(input.actualScrollTop);
	const prev = finiteNonNeg(input.prevScrollTop);
	const expected = finiteNonNeg(input.expectedScrollTop);
	const prevMax = finiteNonNeg(input.prevMaxScroll);
	const currentMax = finiteNonNeg(input.currentMaxScroll);

	const deltaPx = actual - prev;
	const direction: ScrollDirection =
		deltaPx < -0.5 ? "up" : deltaPx > 0.5 ? "down" : "neutral";

	if (input.hasActiveUserGesture) {
		return { kind: "user-scroll", direction, deltaPx };
	}

	if (Math.abs(actual - expected) <= epsilon) {
		return { kind: "programmatic", direction, deltaPx };
	}

	if (
		currentMax < prevMax - shrinkEps &&
		Math.abs(actual - currentMax) <= epsilon &&
		actual <= prev + epsilon
	) {
		return { kind: "container-clamp", direction, deltaPx };
	}

	return { kind: "user-scroll", direction, deltaPx };
}

// ─── Glide Interpolation & Target Jump Geometry ──────────────────────────────

export function evaluateCubicBezierEase(
	t: number,
	x1 = 0.16,
	y1 = 1,
	x2 = 0.3,
	y2 = 1,
): number {
	if (!Number.isFinite(t) || t <= 0) return 0;
	if (t >= 1) return 1;

	const sampleX = (u: number) =>
		((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
	const sampleY = (u: number) =>
		((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
	const sampleDX = (u: number) =>
		(3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;

	let u = t;
	for (let i = 0; i < 6; i++) {
		const err = sampleX(u) - t;
		if (Math.abs(err) < 1e-5) return sampleY(u);
		const dx = sampleDX(u);
		if (Math.abs(dx) < 1e-6) break;
		const next = u - err / dx;
		if (next < 0 || next > 1) break;
		u = next;
	}

	let lo = 0;
	let hi = 1;
	u = t;
	for (let i = 0; i < 12; i++) {
		const x = sampleX(u);
		if (Math.abs(x - t) < 1e-5) break;
		if (x < t) lo = u;
		else hi = u;
		u = (lo + hi) * 0.5;
	}
	return sampleY(u);
}

export interface GlideScrollTopInput {
	startScrollTop: number;
	targetScrollTop: number;
	elapsedMs: number;
	durationMs: number;
	reducedMotion: boolean;
}

export interface GlideScrollTopResult {
	scrollTop: number;
	done: boolean;
}

export function computeGlideDurationMs(
	distancePx: number,
	_kind: "turn-staging" | "jump-bottom" | "jump-target" = "jump-bottom",
): number {
	const dist = Math.abs(Number.isFinite(distancePx) ? distancePx : 0);
	const minMs = TRANSCRIPT_VIEWPORT_DEFAULTS.glideMinDurationMs;
	const maxMs = TRANSCRIPT_VIEWPORT_DEFAULTS.glideMaxDurationMs;
	const shortPx = TRANSCRIPT_VIEWPORT_DEFAULTS.glideShortDistancePx;
	const longPx = TRANSCRIPT_VIEWPORT_DEFAULTS.glideLongDistancePx;
	if (dist <= shortPx) return minMs;
	const ratio = Math.min(1, (dist - shortPx) / (longPx - shortPx));
	return Math.round(minMs + (maxMs - minMs) * Math.sqrt(ratio));
}

export function computeGlideScrollTop(input: GlideScrollTopInput): GlideScrollTopResult {
	const start = finiteNonNeg(input.startScrollTop);
	const target = finiteNonNeg(input.targetScrollTop);
	const duration = finiteNonNeg(input.durationMs);
	const elapsed = finiteNonNeg(input.elapsedMs);

	if (
		input.reducedMotion ||
		duration <= 0 ||
		elapsed >= duration ||
		Math.abs(target - start) <= 0.5
	) {
		return { scrollTop: target, done: true };
	}

	const progress = evaluateCubicBezierEase(elapsed / duration, 0.38, 0, 0.22, 1);
	const scrollTop = start + (target - start) * progress;
	if (Math.abs(target - scrollTop) <= 0.5) {
		return { scrollTop: target, done: true };
	}
	return { scrollTop, done: false };
}

export type TargetJumpAlign = "top" | "center" | "nearest";

export interface TargetJumpInput {
	targetTopInContent: number;
	targetHeight: number;
	currentScrollTop: number;
	viewportHeight: number;
	visibleHeight: number;
	maxScroll: number;
	align: TargetJumpAlign;
	topMarginPx?: number;
	bottomMarginPx?: number;
}

export function computeTargetJumpScrollTop(input: TargetJumpInput): number {
	const targetTop = finiteNonNeg(input.targetTopInContent);
	const targetHeight = finiteNonNeg(input.targetHeight);
	const current = finiteNonNeg(input.currentScrollTop);
	const visibleHeight = Math.max(
		TRANSCRIPT_VIEWPORT_DEFAULTS.minVisibleHeightPx,
		finiteNonNeg(input.visibleHeight, finiteNonNeg(input.viewportHeight)),
	);
	const maxScroll = finiteNonNeg(input.maxScroll);
	const topMargin = finiteNonNeg(
		input.topMarginPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.targetTopMarginPx,
	);
	const bottomMargin = finiteNonNeg(
		input.bottomMarginPx ?? TRANSCRIPT_VIEWPORT_DEFAULTS.targetBottomMarginPx,
	);

	let raw: number;
	if (input.align === "top") {
		raw = targetTop - topMargin;
	} else if (input.align === "center") {
		const centerOffset = Math.max(topMargin, (visibleHeight - Math.min(targetHeight, visibleHeight * 0.6)) / 2);
		raw = targetTop - centerOffset;
	} else {
		const targetBottom = targetTop + targetHeight;
		const visibleTop = current + topMargin;
		const visibleBottom = current + visibleHeight - bottomMargin;
		if (targetTop >= visibleTop && targetBottom <= visibleBottom) {
			return Math.min(current, maxScroll);
		}
		if (targetTop < visibleTop || targetHeight >= visibleHeight - topMargin - bottomMargin) {
			raw = targetTop - topMargin;
		} else {
			raw = targetBottom - (visibleHeight - bottomMargin);
		}
	}

	return Math.max(0, Math.min(maxScroll, Math.round(raw)));
}
