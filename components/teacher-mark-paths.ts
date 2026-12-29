/**
 * THE TEACHER'S MARKS, as path data (REVAMP-SPEC §3.3, F2). Plain TS with no
 * React, so a plugin that renders vanilla DOM (the Arena) can copy these
 * strings verbatim. The strokes are the ones drawn in the signed-off mocks
 * (ux-teardown/mock/v2/answered, practice-end, teaching-board). Change them
 * here and nowhere else.
 *
 * Every path is a STROKE (fill none, round caps and joins, 2px,
 * non-scaling), coloured by a role variable, optionally through the
 * `chalky` displacement filter.
 */

export interface MarkPath {
	viewBox: string;
	paths: readonly string[];
	/** Stretch to the box instead of keeping the aspect ratio (rings, underlines). */
	stretch?: boolean;
}

export const MARK_PATHS = {
	/** Right. A chalk tick. */
	tick: { viewBox: "0 0 24 24", paths: ["M4 13l5 5L20 6"] },
	/** Not yet. A circle that doesn't close, with an arrowhead. */
	notYet: { viewBox: "0 0 24 24", paths: ["M20 12a8 8 0 1 1-4-6.9", "M16 2v4h4"] },
	/** Look here (pointing directly at the right answer on a missed check). A chalk left-pointing arrow. */
	lookHere: { viewBox: "0 0 24 24", paths: ["M20 12H6", "m11 7-5 5 5 5"] },
	/** Set aside / moved on. A plain arrow onward. */
	setAside: { viewBox: "0 0 24 24", paths: ["M4 12h14", "m14 7 5 5-5 5"] },
	/** Careful here. A loose wavy underline (stretch under the words). */
	caution: { viewBox: "0 0 180 10", paths: ["M2 6 C 50 3, 110 8, 178 4"], stretch: true },
	/** The ink circle around what you chose (stretch around the option). */
	inkRing: {
		viewBox: "0 0 600 60",
		paths: ["M44 15 C 180 3, 420 0, 562 9 C 597 12, 601 44, 571 52 C 420 65, 170 63, 38 55 C 6 51, -2 25, 26 15 C 60 3, 130 0, 196 3"],
		stretch: true,
	},
	/** The chalk underline under a lesson title. */
	titleUnderline: { viewBox: "0 0 420 14", paths: ["M3 9 C 70 4, 140 11, 210 7 S 340 4, 416 8"], stretch: true },
	/** "You are here" on the plan: a hand-drawn circle (the dot is drawn by the component). */
	planCurrent: {
		viewBox: "0 0 22 22",
		paths: ["M11 2.5 C 17 2, 20 6, 19.5 11 C 19 17, 14 20, 10 19.5 C 4.5 19, 2 15, 2.6 10 C 3.2 5.5, 7 2.8, 13 3.4"],
	},
} as const satisfies Record<string, MarkPath>;

/** The chalky filter from the mocks (feTurbulence + displacement). */
export const CHALKY_FILTER = {
	baseFrequency: "1.1",
	numOctaves: 2,
	scale: 2.4,
} as const;
