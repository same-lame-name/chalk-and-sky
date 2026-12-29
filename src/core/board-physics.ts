import { MOTION_CONTRACT, computeDockTuckFlipOffset } from "./motion-contract.ts";
import type { LhViewMessage, LhViewPart } from "./view.ts";

export { computeDockTuckFlipOffset };

/**
 * CENTRAL BOARD PHYSICS & MOTION POLICY (teacher-at-work-and-on-board.md §3, §7).
 *
 * Single host-owned policy table governing:
 *   1. Active bottom dock lifecycle (QuestionDock, PracticeDock, PluginQuestionDock,
 *      PluginProblemDock) via the simplified 3-state ActiveDockState machine.
 *   2. Settled transcript disclosures (AnsweredCard, ConcludeCard, ProbeDoneCard,
 *      SettledWorkTrail, WorkerResultDetails / PluginWorkerResultSurface).
 *   3. Asymmetric motion timings and scroll hysteresis bands (zero blind stopwatches,
 *      zero uncommanded agent-triggered folding).
 *
 * Two unspoken learner-first laws for settled answers:
 *   - Law 1: Missed or reflective work (wrong / "Not sure yet" on probe or check,
 *     plus predict, explain, recall) NEVER auto-folds mid-sitting. It stays open
 *     until manually folded (starts folded on cold reload).
 *   - Law 2: Confirmed right answers (probe right, check right) fold ONLY on the
 *     learner's own next action (answering the next prompt or sending a message),
 *     never when the agent streams, plans, or poses a new question in the background.
 *
 * Plugins declare semantic traits (`variant`, `type`, `backgroundPresentation`,
 * `classroomActivity`) and inherit these host physics unchanged.
 */

export type ActiveDockState =
	| "open"
	| "tucked-reveal"
	| "tucked";

export type SettledDisclosureKind =
	| "probe"
	| "recall"
	| "ask"
	| "check"
	| "predict"
	| "explain"
	| "conclude"
	| "probe-done"
	| "work-trail"
	| "worker-result";

export const BOARD_PHYSICS_DEFAULTS = {
	scroll: {
		collapseDistPx: 96,
		expandDistPx: 16,
		geometryMuteMs: 400,
		growthMuteMs: 400,
	},
	motion: {
		dockOpenMs: MOTION_CONTRACT.durationMs.open,
		dockCloseMs: MOTION_CONTRACT.durationMs.close,
		dockOpenEasing: MOTION_CONTRACT.easing.glide,
		dockCloseEasing: MOTION_CONTRACT.easing.glide,
		dockContentOpenMs: 160,
		dockContentCloseMs: MOTION_CONTRACT.durationMs.reduced,
		dockTuckSettleMs: MOTION_CONTRACT.durationMs.panel,
		foldOpenMs: MOTION_CONTRACT.durationMs.open,
		foldCloseMs: MOTION_CONTRACT.durationMs.close,
		foldEasing: MOTION_CONTRACT.easing.arrive,
		reducedMs: MOTION_CONTRACT.durationMs.reduced,
	},
} as const;

export function isDockExpanded(state: ActiveDockState): boolean {
	return state === "open";
}

export function isDockRevealPending(state: ActiveDockState): boolean {
	return state === "tucked-reveal";
}

export interface ActiveDockArrivalInput {
	/** Teach-phase check waiting behind "Check your understanding". */
	requiresReveal: boolean;
	/** True when this prompt immediately follows another pending prompt (queued sibling). */
	wasQuestion: boolean;
	/** True when the transcript scroller is currently anchored at the bottom. */
	isAtBottom: boolean;
	/**
	 * Universal "One Sheet, One Place" arrival law: true whenever a freshly
	 * settled `AnsweredCard` from the current sitting is currently open on the
	 * Board right ahead of this incoming prompt (any outcome: Right, Not yet,
	 * Not sure yet, or Free-form Recall/Explain). The incoming prompt lands
	 * calmly tucked so the Board verdict stays 100% unobstructed until the
	 * learner presses Enter or clicks the bar on their own clock.
	 */
	hasOpenSettledAnswer?: boolean;
}

/**
 * Deterministic arrival state for any pending Question, Practice, or Plugin dock.
 * Applied during render so there is never a stale-open frame before paint.
 */
export function resolveActiveDockArrival(input: ActiveDockArrivalInput): ActiveDockState {
	if (input.hasOpenSettledAnswer) {
		return input.requiresReveal ? "tucked-reveal" : "tucked";
	}
	if (input.requiresReveal) {
		return input.wasQuestion ? "open" : "tucked-reveal";
	}
	return input.isAtBottom ? "open" : "tucked";
}

export interface ActiveDockScrollInput {
	state: ActiveDockState;
	/** Distance in px from the bottom of the transcript scroller. */
	distanceFromBottom: number;
	/** StickToBottom agreement that the learner is at the bottom. */
	isAtBottom: boolean;
	/** True during geometry-resize or live-turn growth mute windows. */
	muted: boolean;
	/** True while a programmatic reveal/expand scroll is in flight. */
	expandIntent: boolean;
	/** True while voice dictation is actively recording/transcribing (P4 guard). */
	dictationActive: boolean;
}

export function shouldKeepDockReserveFloor(
	nextH: number,
	prevH: number,
	pending: boolean,
	expanded: boolean,
): boolean {
	return pending && expanded && nextH <= prevH + 0.5;
}

/**
 * Pure scroll transition for DockOverlay's 3-state fold machine.
 * - Never auto-tucks while voice dictation is active or during mute windows.
 * - Once tucked (`tucked`, `tucked-reveal`), scroll never auto-reopens the dock:
 *   since dockReserve releases honestly on tuck, distanceFromBottom === 0 is
 *   where the teacher's final prose sits, so auto-reopening on scroll would
 *   cover the text the learner tucked the card to read. Re-opening is always
 *   deliberate via `Answer ^` / `Resume ^` or `Enter`.
 */
export function nextActiveDockStateOnScroll(input: ActiveDockScrollInput): ActiveDockState {
	const { state, distanceFromBottom, isAtBottom, muted, expandIntent, dictationActive } = input;
	if (muted || dictationActive) return state;

	if (state === "open") {
		if (distanceFromBottom > BOARD_PHYSICS_DEFAULTS.scroll.collapseDistPx && !expandIntent && !isAtBottom) {
			return "tucked";
		}
		return "open";
	}

	// `tucked` and `tucked-reveal` stay tucked until clicked or Enter-opened.
	return state;
}

export interface SettledDisclosureInput {
	kind: SettledDisclosureKind;
	/** Quiz outcome (relevant for `probe` and `check`). */
	correct?: boolean;
	/** True when learner selected "Not sure yet". */
	dontKnow?: boolean;
	/** True once the learner has taken a subsequent forward action (answered next prompt / sent message / started next problem). */
	isPastExchange?: boolean;
	/** True when rendered from persisted history on cold page reload. */
	isHistoricalLoad?: boolean;
}

export interface SettledDisclosurePolicy {
	/** Initial open state on mount. */
	defaultOpen: boolean;
	/** Whether this card kind participates in learner-driven auto-folding. */
	autoFold: boolean;
	/** Live learner-driven fold signal passed to `<Fold foldWhen={...}>`. */
	foldWhen: boolean;
}

/**
 * Simplified 2-Law Settled Disclosure Matrix (teacher-at-work-and-on-board.md §3.3 & §7.3).
 * Zero blind stopwatches, zero background-agent folding:
 *   - Quiet records (`ask`, `probe-done`, `work-trail`, `worker-result`) start shut.
 *   - `conclude` opens during the active pause and folds when the learner starts Problem N+1.
 *   - Right-answered `probe` / `check` stay open until the learner's next action (folded on reload).
 *   - Missed / unsure `probe` / `check`, plus `predict`, `explain`, `recall` stay open until
 *     manually folded mid-sitting (folded on reload).
 */
export function resolveSettledDisclosure(input: SettledDisclosureInput): SettledDisclosurePolicy {
	const {
		kind,
		correct = false,
		dontKnow = false,
		isPastExchange = false,
		isHistoricalLoad = false,
	} = input;

	switch (kind) {
		case "ask":
		case "probe-done":
		case "work-trail":
		case "worker-result":
			return { defaultOpen: false, autoFold: false, foldWhen: false };

		case "conclude":
			return {
				defaultOpen: !isPastExchange,
				autoFold: true,
				foldWhen: isPastExchange,
			};

		case "probe":
		case "check": {
			const answeredRight = correct && !dontKnow;
			if (answeredRight) {
				return {
					defaultOpen: !isHistoricalLoad && !isPastExchange,
					autoFold: true,
					foldWhen: isPastExchange,
				};
			}
			return {
				defaultOpen: !isHistoricalLoad,
				autoFold: false,
				foldWhen: false,
			};
		}

		case "predict":
		case "explain":
		case "recall":
			return {
				defaultOpen: !isHistoricalLoad,
				autoFold: false,
				foldWhen: false,
			};
	}
}

const QUESTION_PART_TYPES = new Set([
	"tool-quiz",
	"tool-probe",
	"tool-ask_user_question",
	"tool-explain",
	"tool-recall",
]);

function isLearnerSpeechMessage(m: LhViewMessage): boolean {
	if (m.role !== "user") return false;
	if ((m.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null) return false;
	if (m.parts.length > 0 && m.parts.every((p) => p.type.startsWith("data-"))) return false;
	return m.parts.some((p) => p.type === "text" || p.type === "image");
}

/** True ONLY once the learner has actually submitted an answer to a question part.
 *  A pending or streaming question posed by the agent NEVER counts as a learner move. */
function isAnsweredQuestionPart(part: LhViewPart): boolean {
	if (part.state !== "output-available") return false;
	return QUESTION_PART_TYPES.has(part.type) || Boolean(part.pluginQuestion);
}

function isProblemStartPart(part: LhViewPart): boolean {
	return part.type === "tool-problem" || Boolean(part.pluginProblem) || part.type === "data-practice-next";
}

/** Stable lookup key for a part inside `computePastExchangeKeys`. */
export function settledPartKey(part: LhViewPart, messageIndex: number, partIndex: number): string {
	if (part.toolCallId) return part.toolCallId;
	if (part.type === "data-plugin-problem-submission" && part.id) return part.id;
	return `${messageIndex}:${partIndex}`;
}

/**
 * Computes which settled question, problem-submission, and conclude parts have
 * been superseded strictly by a subsequent LEARNER action (`isPastExchange = true`):
 *
 * - Answered questions (`tool-probe`, `tool-quiz`, `tool-explain`, `tool-recall`,
 *   `tool-ask_user_question`, and `pluginQuestion`): past exchange ONLY once the
 *   learner answers a later question (`state === "output-available"`) or sends a
 *   later chat message. Agent prose, `probe_done`, `plan_init`, or a new pending
 *   question arriving in the dock NEVER folds an open card behind the learner's back.
 * - Plugin problem submissions (`data-plugin-problem-submission`): past exchange
 *   once a newer submission, `tool-conclude`, or next problem follows.
 * - `tool-conclude`: past exchange once the learner moves to Problem N+1
 *   (`data-practice-next`, or a subsequent `tool-problem` / `pluginProblem`).
 */
export function computePastExchangeKeys(messages: readonly LhViewMessage[]): Set<string> {
	const past = new Set<string>();
	let seenLearnerMove = false;
	let seenNextProblem = false;
	let seenLaterProblemAttemptOrEnd = false;

	for (let mi = messages.length - 1; mi >= 0; mi--) {
		const msg = messages[mi]!;
		const parts = msg.parts;
		for (let pi = parts.length - 1; pi >= 0; pi--) {
			const part = parts[pi]!;
			const key = settledPartKey(part, mi, pi);

			if (part.type === "tool-conclude") {
				if (seenNextProblem) past.add(key);
				seenLaterProblemAttemptOrEnd = true;
			} else if (part.type === "data-plugin-problem-submission") {
				if (seenLaterProblemAttemptOrEnd || seenNextProblem) past.add(key);
				seenLaterProblemAttemptOrEnd = true;
			} else if (QUESTION_PART_TYPES.has(part.type) || Boolean(part.pluginQuestion)) {
				if (seenLearnerMove) past.add(key);
			}

			if (isAnsweredQuestionPart(part)) seenLearnerMove = true;
			if (isProblemStartPart(part)) seenNextProblem = true;
		}

		if (isLearnerSpeechMessage(msg)) {
			seenLearnerMove = true;
		}
	}

	return past;
}
