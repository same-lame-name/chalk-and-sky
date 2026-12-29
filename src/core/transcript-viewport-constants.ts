import { MOTION_CONTRACT } from "./motion-contract.ts";

export const TRANSCRIPT_VIEWPORT_DEFAULTS = {
	stageDurationMs: MOTION_CONTRACT.durationMs.open,
	glideMinDurationMs: 380,
	glideMaxDurationMs: 620,
	glideShortDistancePx: 250,
	glideLongDistancePx: 2200,
	jumpDurationMs: 380,
	stageTopPaddingPx: 24,
	sideThreadTopPaddingPx: 12,
	shortSessionTopTolerancePx: 4,
	tallCommitHeightRatio: 0.38,
	tallCommitBottomRatio: 0.42,
	minVisibleHeightPx: 120,
	fadeClearancePx: 24,
	gradientHeightPx: 56,
	dockReachabilityPadPx: 16,
	occlusionShowThresholdPx: 12,
	occlusionHideThresholdPx: 4,
	glideTargetClearancePx: 12,
	programmaticEpsilonPx: 1.5,
	shrinkClampEpsilonPx: 0.5,
	targetTopMarginPx: 16,
	targetBottomMarginPx: 16,
	anchorTopMarginPx: 8,
} as const;

export type TranscriptViewportPhase =
	| "settled-reading"
	| "turn-staging"
	| "reading-turn"
	| "jumping"
	| "modal-frozen";

export type TranscriptScrollPillVariant = "hidden" | "more-below" | "jump-latest";

export type OcclusionChangeSource = "scroll" | "stream" | "overlay" | "layout";

export type ScrollEventKind = "user-scroll" | "programmatic" | "container-clamp";
export type ScrollDirection = "up" | "down" | "neutral";

export function finiteNonNeg(value: number, fallback = 0): number {
	return Number.isFinite(value) ? Math.max(0, value) : fallback;
}

export function resolveScrollPillVariant(input: {
	hasMoreBelow: boolean;
	phase: TranscriptViewportPhase;
	isStreaming: boolean;
	tailOccludedByNewContentOrGrowth: boolean;
}): TranscriptScrollPillVariant {
	if (!input.hasMoreBelow) return "hidden";
	if (input.isStreaming || input.phase === "reading-turn" || input.tailOccludedByNewContentOrGrowth) {
		return "more-below";
	}
	return "jump-latest";
}

export function applyOcclusionHysteresis(
	occludedPx: number,
	prevHasMoreBelow: boolean,
	showThresholdPx: number = TRANSCRIPT_VIEWPORT_DEFAULTS.occlusionShowThresholdPx,
	hideThresholdPx: number = TRANSCRIPT_VIEWPORT_DEFAULTS.occlusionHideThresholdPx,
): boolean {
	if (!Number.isFinite(occludedPx)) return false;
	return prevHasMoreBelow ? occludedPx > hideThresholdPx : occludedPx > showThresholdPx;
}
