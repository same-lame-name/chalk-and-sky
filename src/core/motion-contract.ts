/**
 * SINGLE MOTION INTUITION CONTRACT (vision.md Principle 9).
 *
 * One pure source of truth for classroom spatial continuity across core physics,
 * sidebars, disclosures, and arrival washes:
 *   - Arrivals and settles decelerate gently (`arrive`).
 *   - Collapses and exits clear crisply (`exit`, faster than arrival).
 *   - Reduced motion removes or shrinks travel cleanly (`reduced`).
 */

export const MOTION_CONTRACT = {
	easing: {
		arrive: "cubic-bezier(0.16, 1, 0.3, 1)",
		exit: "cubic-bezier(0.2, 0.8, 0.2, 1)",
		/** True rest-to-rest S-curve for all programmatic transcript & structural
		 *  room travel: exact 0 initial velocity from rest (y1=0), gentle mid-travel
		 *  cruise without whip-snap, and a long cushioned landing (x2=0.22, y2=1). */
		glide: "cubic-bezier(0.38, 0, 0.22, 1)",
		reduced: "linear",
	},
	durationMs: {
		micro: 140,
		close: 240,
		panel: 300,
		open: 300,
		/** Crossfade dissolve when a reserved ChalkWaveSlot reveals its live artifact. */
		artifactReveal: 240,
		/** Delay before showing the room spinner so fast (<150ms) rooms dissolve straight in. */
		roomLoaderShowDelayMs: 150,
		/** Minimum calm breath once the room spinner actually appears (never 1-frame strobes). */
		roomLoaderMinVisibleMs: 240,
		/** Serene opacity crossfade when the room curtain reveals the settled room. */
		roomCurtainFadeMs: 180,
		reduced: 120,
		/** Minimum perceptual settle dwell for user-triggered refresh/check buttons
		 *  so 3ms local responses never 1-frame strobe while slow calls add 0ms overhead. */
		minBusyDwellMs: 380,
		/** Hold duration for calm post-action confirmation labels ("Models updated"). */
		confirmHoldMs: 2200,
		sketchDraw: 380,
		noticeArrive: 950,
		dictationArrive: 600,
		stepArrival: 2100,
	},
	distancePx: {
		maxFlipTravel: 260,
		minFlipDelta: 4,
		contentRise: 6,
		contentTuck: -3,
	},
} as const;

/**
 * Visual FLIP travel (px) for the transcript column when shrinking `dockReserve`
 * clamps `scrollTop` upward. Returns 0 for sub-threshold shifts (e.g. reading
 * higher up in history where `scrollTop` did not clamp) and caps tall shifts so
 * prose settles calmly rather than streaking across the viewport.
 */
export function computeDockTuckFlipOffset(
	scrollClampDeltaPx: number,
	maxTravelPx: number = MOTION_CONTRACT.distancePx.maxFlipTravel,
): number {
	if (
		!Number.isFinite(scrollClampDeltaPx) ||
		scrollClampDeltaPx <= MOTION_CONTRACT.distancePx.minFlipDelta
	) {
		return 0;
	}
	return Math.min(scrollClampDeltaPx, maxTravelPx);
}
