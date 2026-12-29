/**
 * PURE TRANSCRIPT VIEWPORT STATE MACHINE & GEOMETRY CONTRACT
 * (Initiative 18 — `transcript-contract.md`).
 */
import {
	applyOcclusionHysteresis,
	resolveScrollPillVariant,
	type OcclusionChangeSource,
	type ScrollDirection,
	type TranscriptScrollPillVariant,
	type TranscriptViewportPhase,
} from "./transcript-viewport-constants.ts";

export {
	applyOcclusionHysteresis,
	resolveScrollPillVariant,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type OcclusionChangeSource,
	type ScrollDirection,
	type ScrollEventKind,
	type TranscriptScrollPillVariant,
	type TranscriptViewportPhase,
} from "./transcript-viewport-constants.ts";

export * from "./transcript-viewport-geometry.ts";

export interface TranscriptViewportState {
	phase: TranscriptViewportPhase;
	frozenReturnPhase: Exclude<TranscriptViewportPhase, "modal-frozen"> | null;
	frozenScrollTop: number | null;
	isStreaming: boolean;
	hasMoreBelow: boolean;
	occludedPx: number;
	tailOccludedByNewContentOrGrowth: boolean;
	wasAtTail: boolean;
	pillVariant: TranscriptScrollPillVariant;
}

export type TranscriptViewportIntent =
	| { type: "user-send"; hasStageTarget: boolean; expectingStream?: boolean }
	| { type: "stage-arrived"; stillStreaming?: boolean }
	| { type: "stream-start"; userWasAtTail: boolean }
	| { type: "stream-end" }
	| { type: "user-scroll"; direction: ScrollDirection }
	| { type: "jump-bottom" }
	| { type: "jump-target" }
	| { type: "jump-arrived"; stillStreaming?: boolean }
	| { type: "overlay-clearance"; occludedPx: number; source?: OcclusionChangeSource }
	| { type: "modal-lock"; scrollTop: number }
	| { type: "modal-unlock" };

export function createTranscriptViewportState(
	overrides?: Partial<Pick<TranscriptViewportState, "isStreaming" | "hasMoreBelow" | "wasAtTail">>,
): TranscriptViewportState {
	const isStreaming = overrides?.isStreaming ?? false;
	const hasMoreBelow = overrides?.hasMoreBelow ?? false;
	const wasAtTail = overrides?.wasAtTail ?? !hasMoreBelow;
	const phase: TranscriptViewportPhase = isStreaming && wasAtTail ? "reading-turn" : "settled-reading";
	const tailOccludedByNewContentOrGrowth = hasMoreBelow && isStreaming;
	return {
		phase,
		frozenReturnPhase: null,
		frozenScrollTop: null,
		isStreaming,
		hasMoreBelow,
		occludedPx: 0,
		tailOccludedByNewContentOrGrowth,
		wasAtTail,
		pillVariant: resolveScrollPillVariant({
			hasMoreBelow,
			phase,
			isStreaming,
			tailOccludedByNewContentOrGrowth,
		}),
	};
}

function finalizeState(next: Omit<TranscriptViewportState, "pillVariant">): TranscriptViewportState {
	return {
		...next,
		pillVariant: resolveScrollPillVariant({
			hasMoreBelow: next.hasMoreBelow,
			phase: next.phase,
			isStreaming: next.isStreaming,
			tailOccludedByNewContentOrGrowth: next.tailOccludedByNewContentOrGrowth,
		}),
	};
}

/**
 * Pure finite-state reducer implementing the 16 × 5 Event × State Truth Table
 * in `transcript-contract.md §3`.
 */
export function reduceTranscriptViewportState(
	state: TranscriptViewportState,
	intent: TranscriptViewportIntent,
): TranscriptViewportState {
	switch (intent.type) {
		case "user-send": {
			if (state.phase === "modal-frozen") return state;
			const expectingStream = intent.expectingStream ?? true;
			const nextPhase: TranscriptViewportPhase = intent.hasStageTarget
				? "turn-staging"
				: expectingStream
					? "reading-turn"
					: "settled-reading";
			return finalizeState({
				...state,
				phase: nextPhase,
				isStreaming: expectingStream ? true : state.isStreaming,
				hasMoreBelow: false,
				occludedPx: 0,
				tailOccludedByNewContentOrGrowth: false,
				wasAtTail: true,
			});
		}

		case "stage-arrived": {
			const stillStreaming = intent.stillStreaming ?? state.isStreaming;
			const settledPhase: Exclude<TranscriptViewportPhase, "modal-frozen"> = stillStreaming
				? "reading-turn"
				: "settled-reading";
			if (state.phase === "modal-frozen") {
				if (state.frozenReturnPhase !== "turn-staging") return state;
				return finalizeState({
					...state,
					isStreaming: stillStreaming,
					frozenReturnPhase: settledPhase,
				});
			}
			if (state.phase !== "turn-staging") return state;
			return finalizeState({
				...state,
				phase: settledPhase,
				isStreaming: stillStreaming,
			});
		}

		case "stream-start": {
			if (state.phase === "modal-frozen") {
				const nextReturn: Exclude<TranscriptViewportPhase, "modal-frozen"> =
					state.frozenReturnPhase === "settled-reading" && intent.userWasAtTail
						? "reading-turn"
						: (state.frozenReturnPhase ?? "settled-reading");
				return finalizeState({
					...state,
					isStreaming: true,
					frozenReturnPhase: nextReturn,
					tailOccludedByNewContentOrGrowth: state.hasMoreBelow ? true : state.tailOccludedByNewContentOrGrowth,
				});
			}
			if (state.phase === "settled-reading") {
				if (intent.userWasAtTail) {
					return finalizeState({
						...state,
						phase: "reading-turn",
						isStreaming: true,
						wasAtTail: true,
					});
				}
				return finalizeState({
					...state,
					isStreaming: true,
					tailOccludedByNewContentOrGrowth: true,
				});
			}
			return finalizeState({
				...state,
				isStreaming: true,
			});
		}

		case "stream-end": {
			const keepMoreBelow = state.hasMoreBelow && (state.tailOccludedByNewContentOrGrowth || state.phase === "reading-turn");
			if (state.phase === "modal-frozen") {
				const nextReturn: Exclude<TranscriptViewportPhase, "modal-frozen"> =
					state.frozenReturnPhase === "reading-turn"
						? "settled-reading"
						: (state.frozenReturnPhase ?? "settled-reading");
				return finalizeState({
					...state,
					isStreaming: false,
					frozenReturnPhase: nextReturn,
					tailOccludedByNewContentOrGrowth: keepMoreBelow,
				});
			}
			const nextPhase: TranscriptViewportPhase =
				state.phase === "reading-turn" ? "settled-reading" : state.phase;
			return finalizeState({
				...state,
				phase: nextPhase,
				isStreaming: false,
				tailOccludedByNewContentOrGrowth: keepMoreBelow,
			});
		}

		case "user-scroll": {
			if (state.phase === "modal-frozen") return state;
			const cancelGlide = state.phase === "turn-staging" || state.phase === "jumping";
			const leftReadingTurn = state.phase === "reading-turn" && intent.direction === "up";
			const nextPhase: TranscriptViewportPhase =
				cancelGlide || leftReadingTurn ? "settled-reading" : state.phase;
			const nextWasAtTail = intent.direction === "up" ? false : state.wasAtTail;
			const nextGrowthFlag =
				intent.direction === "up" && !state.isStreaming && !state.hasMoreBelow
					? false
					: state.tailOccludedByNewContentOrGrowth;
			return finalizeState({
				...state,
				phase: nextPhase,
				wasAtTail: nextWasAtTail,
				tailOccludedByNewContentOrGrowth: nextGrowthFlag,
			});
		}

		case "jump-bottom":
		case "jump-target": {
			if (state.phase === "modal-frozen") return state;
			return finalizeState({
				...state,
				phase: "jumping",
			});
		}

		case "jump-arrived": {
			const stillStreaming = intent.stillStreaming ?? state.isStreaming;
			const settledPhase: Exclude<TranscriptViewportPhase, "modal-frozen"> = stillStreaming
				? "reading-turn"
				: "settled-reading";
			if (state.phase === "modal-frozen") {
				if (state.frozenReturnPhase !== "jumping") return state;
				return finalizeState({
					...state,
					isStreaming: stillStreaming,
					frozenReturnPhase: settledPhase,
				});
			}
			if (state.phase !== "jumping") return state;
			return finalizeState({
				...state,
				phase: settledPhase,
				isStreaming: stillStreaming,
			});
		}

		case "overlay-clearance": {
			const occludedPx = Number.isFinite(intent.occludedPx) ? intent.occludedPx : 0;
			const hasMoreBelow = applyOcclusionHysteresis(occludedPx, state.hasMoreBelow);
			if (!hasMoreBelow) {
				return finalizeState({
					...state,
					hasMoreBelow: false,
					occludedPx,
					tailOccludedByNewContentOrGrowth: false,
					wasAtTail: true,
				});
			}
			const source = intent.source ?? "layout";
			const causedByStreamOrGrowth =
				state.isStreaming ||
				state.phase === "reading-turn" ||
				source === "stream" ||
				source === "overlay" ||
				(source === "layout" && state.wasAtTail);
			const nextGrowthFlag = state.tailOccludedByNewContentOrGrowth || causedByStreamOrGrowth;
			return finalizeState({
				...state,
				hasMoreBelow: true,
				occludedPx,
				tailOccludedByNewContentOrGrowth: nextGrowthFlag,
				wasAtTail: source === "scroll" ? false : state.wasAtTail,
			});
		}

		case "modal-lock": {
			if (state.phase === "modal-frozen") return state;
			const safeTop = Number.isFinite(intent.scrollTop) ? Math.max(0, intent.scrollTop) : 0;
			const returnPhase: Exclude<TranscriptViewportPhase, "modal-frozen"> =
				state.phase === "turn-staging" || state.phase === "jumping"
					? state.isStreaming
						? "reading-turn"
						: "settled-reading"
					: state.phase;
			return finalizeState({
				...state,
				phase: "modal-frozen",
				frozenReturnPhase: returnPhase,
				frozenScrollTop: safeTop,
			});
		}

		case "modal-unlock": {
			if (state.phase !== "modal-frozen") return state;
			const restoredPhase =
				state.frozenReturnPhase ?? (state.isStreaming ? "reading-turn" : "settled-reading");
			return finalizeState({
				...state,
				phase: restoredPhase,
				frozenReturnPhase: null,
				frozenScrollTop: null,
			});
		}
	}
}
