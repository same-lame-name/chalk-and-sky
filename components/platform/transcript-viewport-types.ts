import type { RefObject } from "react";
import type {
	OcclusionChangeSource,
	ScrollDirection,
	TargetJumpAlign,
	TranscriptScrollPillVariant,
	TranscriptViewportState,
} from "@/src/core";

export interface TranscriptUserScrollEvent {
	direction: ScrollDirection;
	distanceFromBottom: number;
	occludedPx: number;
	isAtBottom: boolean;
	scrollTop: number;
}

export interface TranscriptJumpOptions {
	align?: TargetJumpAlign;
	instant?: boolean;
	highlight?: "step-arrival" | "source" | "none";
	/** Optional scope element when jumping to matches inside nested scrollers (e.g. Find inside QuestionDock). */
	scope?: HTMLElement | null;
}

export interface OverlayGeometryReport {
	/** Viewport-relative top of solid dock block (`blockRef.getBoundingClientRect().top`). */
	overlayTop: number;
	/** Height of solid dock block (`blockRef.getBoundingClientRect().height`). */
	solidBlockHeight: number;
	/** True while the dock shell's WAAPI height morph is actively animating. */
	morphing?: boolean;
	/** Final settled `overlayTop` once the active WAAPI morph finishes (used for collision detection). */
	settledOverlayTop?: number;
	/** Optional fade clearance override (defaults to controller's `defaultFadeClearancePx`). */
	fadeClearancePx?: number;
}

export interface TranscriptViewportOptions {
	scrollRef: RefObject<HTMLDivElement | null>;
	contentRef: RefObject<HTMLDivElement | null>;
	/** Initial arrival behavior ("instant" for room load, "smooth" for overlays). */
	initial?: "instant" | "smooth";
	/** Top clearance when staging a submitted turn (24px main transcript, 12px SideThread). */
	stageTopPaddingPx?: number;
	/** Default fade clearance above overlayTop (24px main transcript with DockOverlay, 0px SideThread). */
	defaultFadeClearancePx?: number;
}

export interface StageUserTurnOptions {
	anchorEl?: HTMLElement | null;
	expectingStream?: boolean;
	reuseExistingAnchor?: boolean;
	/** Wait for a newly mounted turn anchor instead of falling back to `previousAnchorEl` on frame 0. */
	expectNewAnchor?: boolean;
	revealInPlace?: boolean;
	targetToolCallId?: string;
	/** Deterministic `<problemId>:<attemptNumber>` anchor shared by pending preview and settled submission card. */
	targetSubmissionAnchor?: string;
}

export interface TranscriptViewportControllerHandle {
	scrollRef: RefObject<HTMLDivElement | null>;
	contentRef: RefObject<HTMLDivElement | null>;
	state: TranscriptViewportState;
	/** True when real transcript tail is visually clear of the bottom bar/fade (not dummy spacer). */
	isAtBottom: boolean;
	/** True when pillVariant === "more-below" (kept for backward compatibility). */
	pausedAtAnchor: boolean;
	pillVariant: TranscriptScrollPillVariant;
	/** Current dynamic runway filler height (px) rendered BELOW `[data-transcript-tail]`. */
	stageRunwayPx: number;
	/** Backward-compatible jump-to-bottom returning true once arrived cleanly. */
	scrollToBottom: (opts?: { animation?: "instant" | "smooth" } | "instant" | "smooth") => Promise<boolean>;
	/** Explicit glide to clear `[data-transcript-tail]` cleanly above the dock (`occludedPx = -12`). */
	jumpToBottom: (mode?: "instant" | "smooth") => Promise<boolean>;
	/**
	 * Physical Collision Law for an opening bottom dock: never anticipates or pulls
	 * text downward (`0.00px` move when the tail sits clear of the settled dock or
	 * when the learner was scrolled up in history); pushes `scrollTop` strictly
	 * upward 1:1 ONLY once the rising dock edge meets the tail's breathing zone.
	 */
	reconcileDockOpening: (opts?: { wasAtBottom?: boolean }) => Promise<boolean>;
	/** Single unified jump API for Plan steps, #message-… deep links, Citations, and Cmd+F Find. */
	jumpToTarget: (target: HTMLElement | Range, opts?: TranscriptJumpOptions) => Promise<boolean>;
	/** Stage a newly committed learner turn (composer send, QuestionDock answer, Practice thinking, Next, SideThread).
	 *  Pass `revealInPlace: true` for dock submissions (`QuestionDock` / `PluginQuestionDock`) so the
	 *  settled `AnsweredCard` reveals calmly right where the dock lowered (`0.00px` background scroll
	 *  when already in view, minimal nudge when protruding) instead of yanking prose to the ceiling. */
	stageUserTurn: (opts?: StageUserTurnOptions) => void;
	/** Capture visible Reading Anchor before DOM mutation (history prepend, ID-swap sync) and compensate synchronously in useLayoutEffect. */
	preserveAnchor: (mutate?: () => void) => void;
	/** Pin the live reading anchor to a specific visible transcript element (used by the Click-Anchored Downward Disclosure Law). */
	pinAnchorElement: (element: HTMLElement | null) => void;
	/** Single wheel forwarder for floating overlays (`DockOverlay`) with full user-sovereignty accounting. */
	forwardWheel: (event: WheelEvent, overlayRoot: HTMLElement) => boolean;
	/** Feed live DockOverlay block geometry on every layout & morph frame. */
	reportOverlayGeometry: (geometry: OverlayGeometryReport | null) => void;
	/** Notify controller when live LLM streaming starts or ends. */
	notifyStreamState: (streaming: boolean) => void;
	/** Subscribe to genuine manual user-scroll events (used by DockOverlay's 3-state fold machine). */
	subscribeUserScroll: (listener: (event: TranscriptUserScrollEvent) => void) => () => void;
	/** Cancel any in-flight programmatic glide cleanly. */
	stopScroll: () => void;
	/** Force immediate occlusion & anchor reconciliation. */
	reconcileLayout: (source?: OcclusionChangeSource) => void;
}

export interface ReadingAnchor {
	element: HTMLElement | null;
	sourceMessageId: string | null;
	turnOrdinal: string | null;
	toolCallId?: string | null;
	submissionAnchor?: string | null;
	relTop: number;
}

export interface ActiveStageState {
	/** Committed anchor element (user prompt, AnsweredCard, ThinkingCard, SideThread learner message). */
	anchorEl: HTMLElement | null;
	/** Fallback ordinal so stage survives optimistic `c_...` -> server ID remounts. */
	turnOrdinal: string | null;
	/** Target minimum distance from anchor top to end of runway (retained until next learner commit). */
	stageMinHeightPx: number;
}

export interface ActiveGlide {
	kind: "turn-staging" | "reveal-answer" | "jump-bottom" | "jump-target";
	startScrollTop: number;
	targetScrollTop: number;
	startTs: number;
	durationMs: number;
	targetRef?: HTMLElement | Range;
	targetAlign?: TargetJumpAlign;
	/** Tracked anchor element + last content-top during `reveal-answer` so an above-fold Q1 collapse compensates smoothly without velocity kick. */
	revealAnchorEl?: HTMLElement | null;
	revealAnchorToolCallId?: string | null;
	lastRevealAnchorTopInContent?: number;
	rafId: number;
	resolvers: Array<(reached: boolean) => void>;
}

export interface VisibleViewportGeometry {
	scrollerRect: DOMRect;
	overlayTop: number;
	fadeClearancePx: number;
	overlayBandHeight: number;
	visibleHeight: number;
}

export interface DockCollisionTracker {
	active: boolean;
	moved: boolean;
	resolvers: Array<(moved: boolean) => void>;
}
