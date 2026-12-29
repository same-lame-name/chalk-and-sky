"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConversationScrollButton, useConversationScroll } from "@/components/ai-elements/conversation";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { AcpPermissionPromptCard } from "@/components/acp-permission-prompt";
import { BOARD_DOCK_FLOOR, DOCK as BOARD_DOCK } from "@/components/board/layout";
import { ChatSessionComposer, COMPOSER_SHELL } from "@/components/composer";
import { AttachmentTray } from "@/components/attachment-tray";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";
import { useFileDropTarget } from "@/components/file-drop-context";
import { useDockHeight } from "@/components/dock-height";
import { createDockMorph } from "@/components/dock-morph";
import { dockStateKey } from "@/components/dock-state-key";
import { useEnterSubmits } from "@/components/enter-submits";
import { useFieldCycle } from "@/components/field-cycle";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { prefersReducedMotion } from "@/components/motion";
import { DictationMicButton, DictationStatusPill, dictationFieldState, dictationSurfaceClass, finishDictation, isMainDictationDestination, joinDictation, scopeDictation, type Dictation } from "@/components/dictation";
import { PluginProblemDock, type PluginProblemDockProps } from "@/components/plugin-problem-dock";
import { PluginQuestionDock } from "@/components/plugin-question-dock";
import { composingQuestionKey, pluginQuestionKeySuppressed } from "@/components/plugin-question-keys";
import { PracticeDock } from "@/components/practice-dock";
import { QuestionDock } from "@/components/question-dock";
import { QueuedSteersBody, type QueuedSteerLine } from "@/components/queued-steers";
import { ReadingThinkingField } from "@/components/reading-thinking";
import { SurfaceRegion } from "@/components/plugin-surfaces";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { StudentSendButton } from "@/components/ui/student-send-button";
import { cn } from "@/lib/utils";
import {
	BOARD_PHYSICS_DEFAULTS,
	computeDockSpacerHeight,
	isDockExpanded,
	isDockRevealPending,
	nextActiveDockStateOnScroll,
	pendingQuestionOf,
	pluginQuestionOccurrenceKey,
	resolveActiveDockArrival,
	shouldKeepDockReserveFloor,
	TRANSCRIPT_VIEWPORT_DEFAULTS,
	type ActiveDockState,
	type AntigravityPermissionPrompt,
	type ChatInput,
	type Phase3,
	type PluginPendingAttachment,
	type PluginQuestionSnapshot,
	type PluginSessionViewInput,
	type PluginSubmissionOccurrence,
	type QuestionAnswerData,
	type QuestionData,
	type QuestionFormDraft,
} from "@/src/core";
import type { PluginQuestionDraft } from "@/components/session-core";
import type { PrepareBuiltinSubmission, PreparePluginQuestionSubmission, PrepareThinkingSubmission } from "@/components/plugin-submission-adapters";
import type { NativeQuestionViewState, SessionInputViewReader, SessionViewTargets, ViewReaderRef } from "@/components/session-view-readers";

const DOCK = BOARD_DOCK;
// Single-sourced from TRANSCRIPT_VIEWPORT_DEFAULTS (matches h-10 fade band + breathing clearance).
const GRADIENT_H = TRANSCRIPT_VIEWPORT_DEFAULTS.gradientHeightPx;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The geometry-mute's growth rule (flicker round, 2026-09-26): a reserve
 * GROWTH while a question is pending is the dock stretching (the dictation
 * flush landing many lines at once) — the spacer lands in that commit, the
 * smooth catch-up lags by exactly the growth, and that lag is our own
 * motion, not the learner leaving, so the fold machine ignores scroll
 * events for the mute window after (reproduced d≈152 > COLLAPSE_DIST).
 * Shrinks never stamp — that path self-muted the at-bottom re-expand and
 * left the box stuck collapsed (resize round, verified live). Pure for
 * tests.
 */
export function shouldStampGeometryMute(nextH: number, prevH: number, pending: boolean): boolean {
	return pending && nextH > prevH + 1;
}

/** Host-only composition/test seam; never part of the plugin SDK. */
export function DockOverlay({
	viewReader, viewTargets, surfaceTarget, unavailableOccurrence,
	pending,
	onPrepareBuiltin, onBuiltinPendingInput, onBuiltinPendingAttachments, onPrepareThinking, pendingThinkingInput, pendingThinkingAttachments, onPreparePluginQuestion, pendingPluginQuestionAttachments, pendingPluginProblemAttachments, preparing, stoppingEvaluation = false, preparationStatus,
	pluginQuestion, pluginDraft, pluginAvailable, pluginReady, onPluginMicAvailable, onPluginSend, onPluginDismiss, unreadablePlugin, reconciliation, onRetrySync,
	initialQuestionDraft,
	onSaveQuestionDraft,
	workingRef,
	practice, pluginPractice,
	compactionRunning,
	citationAdded = false,
	onSubmitThinking,
	hasOpenSettledAnswer = false,
	requiresReveal,
	preferTuckedOnArrival = false,
	readingThinking,
	readingThinkingRevision,
	onReadingThinking,
	phase,
	composer,
	aboveComposerSlot,
	onSubmitAnswer,
	onDismissQuestion,
	onDismissProblem,
	chatId,
	initialPendingPermissions,
	onWaitingPermissionChange,
	onReserve,
	dictationSlot,
	dictation,
	dictationCancel,
	dockControlRef,
	setupCta,
	queuedSteers,
	dockInstrumentsSlot,
}: {
	viewReader?: SessionInputViewReader;
	viewTargets?: SessionViewTargets;
	surfaceTarget?: import("@/src/core").PluginSurfaceTarget;
	unavailableOccurrence?: import("@/src/core").PluginSubmissionOccurrence;
	pending: ReturnType<typeof pendingQuestionOf>;
	onPrepareBuiltin: PrepareBuiltinSubmission;
	onBuiltinPendingInput: (question: QuestionData) => boolean;
	onBuiltinPendingAttachments: (question: QuestionData) => readonly import("@/src/core").PluginPendingAttachment[];
	onPrepareThinking: PrepareThinkingSubmission;
	pendingThinkingInput: boolean;
	pendingThinkingAttachments: readonly import("@/src/core").PluginPendingAttachment[];
	dockInstrumentsSlot?: React.ReactNode;
	onPreparePluginQuestion: PreparePluginQuestionSubmission;
	pendingPluginQuestionAttachments?: readonly PluginPendingAttachment[];
	pendingPluginProblemAttachments?: readonly PluginPendingAttachment[];
	preparing: boolean;
	stoppingEvaluation?: boolean;
	preparationStatus: React.ReactNode;
	pluginQuestion?: PluginQuestionSnapshot;
	pluginDraft?: PluginQuestionDraft;
	pluginAvailable: boolean;
	pluginReady: boolean;
	onPluginMicAvailable(available: boolean): void;
	onPluginSend(input: ChatInput): Promise<boolean>;
	onPluginDismiss(): Promise<void>;
	unreadablePlugin: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	onRetrySync(): void;
	initialQuestionDraft?: QuestionFormDraft;
	onSaveQuestionDraft: (draft: QuestionFormDraft) => void;
	/** The dock's current unsubmitted working, for the side thread. */
	workingRef?: { current: string };
	/** Compaction running for this chat (round 14) — the docks' submit
	 *  affordance gate (the server's registry is the real one). */
	compactionRunning: boolean;
	/** Brief confirmation pulse when a citation lands while the dock is tucked. */
	citationAdded?: boolean;
	/** The ACTIVE practice problem (practice sessions, 2026-10-04):
	 *  {toolCallId, input} — dock ownership exactly like a pending
	 *  question (the composer is replaced); null in teaching sessions. */
	practice: { toolCallId: string; input: unknown } | null;
	pluginPractice?: Omit<PluginProblemDockProps, "expanded" | "onExpand" | "onTuck">;
	/** (commit, text) — the practice dock's two submit lanes. */
	onSubmitThinking: (text: string) => void;
	/**
	 * Universal "One Sheet, One Place" arrival law: true whenever a freshly
	 * settled `AnsweredCard` from the current sitting is open on the Board ahead
	 * of an incoming question, keeping the incoming question calmly tucked until
	 * the learner clicks the bar or presses Enter.
	 */
	hasOpenSettledAnswer?: boolean;
	/** Teach-phase pending question: arrives collapsed behind the reveal button (W5). */
	requiresReveal: boolean;
	/** Mid-session prompt arriving after substantial teacher prose: invite calmly
	 *  in the tucked bar instead of jumping open over unread text. */
	preferTuckedOnArrival?: boolean;
	/** The reading-thinking draft (owner 2026-10-03) — owned by ChatView so
	 *  the submit + dismissal seams (outside this overlay) can merge it. */
	readingThinking: string;
	readingThinkingRevision: number;
	onReadingThinking: (v: string) => void;
	/** Session phase at the pending question — scales the thinking field. */
	phase: Phase3;
	composer: React.ReactNode;
	aboveComposerSlot?: React.ReactNode;
	onSubmitAnswer: (output: QuestionAnswerData) => void;
	/** Explicit Skip/Discard levers (open AbortTurnDialog for safe confirmation). */
	onDismissQuestion?: () => void;
	onDismissProblem?: () => void;
	chatId: string;
	initialPendingPermissions?: AntigravityPermissionPrompt[];
	onWaitingPermissionChange?: (pending: boolean) => void;
	/** Reports the dock's settled height (block + gradient) — ChatView's
	 *  dockReserve state feeds the transcript's spacer from it. */
	onReserve: (h: number) => void;
	/** The dictation strip (STT wave): rendered in the stats bar's middle
	 *  slot — the mic button + live meter (components/dictation.tsx). */
	dictationSlot?: React.ReactNode;
	dictation?: Dictation;
	/** Esc in a pending question's field stops dictation (the strip is the
	 *  stats bar's; the stop belongs to the page-owned hook, threaded down). */
	dictationCancel?: () => void;
	/** Exposes the active dock's expanded state & tuck trigger for Option A Esc. */
	dockControlRef?: { current: { expanded: boolean; tuck: () => void } };
	/** The queued-steer indicator's lines (composer steering, 2026-10-03):
	 *  already filtered by visibleQueuedSteers — only undrained steers. */
	queuedSteers: QueuedSteerLine[];
	/** The persistent setup CTA (BYOK, owner 2026-09-22): the same pill
	 *  home and /chat/new carry, above the composer while slots are unset. */
	setupCta?: React.ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	const {
		isAtBottom,
		reconcileDockOpening,
		scrollRef,
		forwardWheel,
		reportOverlayGeometry,
		subscribeUserScroll,
		state: viewportState,
	} = useConversationScroll();
	const modalFrozenRef = useRef(viewportState.phase === "modal-frozen");
	modalFrozenRef.current = viewportState.phase === "modal-frozen";
	// Render-fresh bottom state (flicker round): the arrival block below reads
	// it DURING RENDER — the same value the after-paint effect used to read a
	// frame too late. Assigned per render like the other refs below.
	const atBottomRef = useRef(isAtBottom);
	atBottomRef.current = isAtBottom;
	const pendingId = pluginQuestion ? pluginQuestionOccurrenceKey(pluginQuestion.occurrence) : unreadablePlugin ? "unreadable-plugin-question" : pending?.key ?? null;
	const dockOwnerId = pendingId ?? (practice ? `practice:${pluginPractice?.snapshot.problemId ?? practice.toolCallId}` : null);
	const readingInputRef = useRef<HTMLDivElement>(null);
	const ownsDock = !!pending || !!pluginQuestion || unreadablePlugin || !!practice;
	const pluginOwnsActiveDock = Boolean(pluginQuestion || unreadablePlugin || pluginPractice);
	const pluginAllowsAttachments = Boolean(pluginPractice || pluginQuestion?.showThinking);

	// 3-state host fold machine (board-physics.ts §3.2): "open" | "tucked-reveal" | "tucked".
	// Arrival state is derived purely during render (zero render-phase setState) so first paint
	// already carries the exact dock posture while user expand/tuck writes an explicit override
	// keyed to the current arrival epoch.
	const prevCommittedOwnerRef = useRef<string | null>(dockOwnerId);
	const initialArrival = resolveActiveDockArrival({
		requiresReveal: Boolean(pendingId && requiresReveal),
		wasQuestion: false,
		isAtBottom: true,
		hasOpenSettledAnswer: Boolean((pending || pluginQuestion) && hasOpenSettledAnswer),
	});
	const arrivalRecordRef = useRef<{
		seq: number;
		ownerId: string | null;
		state: ActiveDockState;
		wasAtBottom: boolean;
	}>({
		seq: 0,
		ownerId: dockOwnerId,
		state: preferTuckedOnArrival && initialArrival === "open" ? "tucked" : initialArrival,
		wasAtBottom: true,
	});
	if (dockOwnerId !== arrivalRecordRef.current.ownerId) {
		const wasQuestion = prevCommittedOwnerRef.current !== null;
		const nextSeq = arrivalRecordRef.current.seq + 1;
		if (dockOwnerId) {
			const arrival = resolveActiveDockArrival({
				requiresReveal: Boolean(pendingId && requiresReveal),
				wasQuestion,
				isAtBottom: atBottomRef.current,
				hasOpenSettledAnswer: Boolean((pending || pluginQuestion) && hasOpenSettledAnswer),
			});
			// When a mid-session question follows substantial reading prose, land
			// calmly as a tucked invitation rather than jumping open over unread text.
			arrivalRecordRef.current = {
				seq: nextSeq,
				ownerId: dockOwnerId,
				state: !wasQuestion && preferTuckedOnArrival && arrival === "open" ? "tucked" : arrival,
				wasAtBottom: atBottomRef.current,
			};
		} else {
			arrivalRecordRef.current = {
				seq: nextSeq,
				ownerId: null,
				state: arrivalRecordRef.current.state,
				wasAtBottom: atBottomRef.current,
			};
		}
	}
	useIsoLayoutEffect(() => {
		prevCommittedOwnerRef.current = dockOwnerId;
	}, [dockOwnerId]);
	const arrivalSeqRef = useRef(arrivalRecordRef.current.seq);
	arrivalSeqRef.current = arrivalRecordRef.current.seq;
	const [dockOverride, setDockOverride] = useState<{ seq: number; state: ActiveDockState } | null>(null);
	const dockState: ActiveDockState =
		dockOverride && dockOverride.seq === arrivalRecordRef.current.seq
			? dockOverride.state
			: arrivalRecordRef.current.state;
	const setDockState = useCallback((next: ActiveDockState) => {
		setDockOverride({ seq: arrivalSeqRef.current, state: next });
	}, []);
	const expanded = isDockExpanded(dockState);
	const revealPending = requiresReveal && isDockRevealPending(dockState);

	const attachmentDraft = useOptionalAttachmentDraft();
	useFileDropTarget(
		attachmentDraft?.meta.dropDisabled
			? {
					active: true,
					priority: 200,
					policy: "none",
					label: attachmentDraft.meta.dropDisabledLabel ?? "This session is read-only",
					rejectReason: attachmentDraft.meta.dropDisabledReason ?? "This session is read-only while its plugin is disabled.",
				}
			: pluginOwnsActiveDock && !pluginAllowsAttachments
				? {
						active: true,
						priority: 200,
						policy: "none",
						label: "Attachments aren't supported on this question",
						rejectReason: "Attachments aren't supported on this interactive question.",
					}
				: {
						active: Boolean(attachmentDraft && attachmentDraft.meta.enabled),
						priority: ownsDock ? 200 : 100,
						policy: "chat",
						label: pending || pluginQuestion
							? revealPending
								? "Drop onto your check answer"
								: "Drop onto your answer"
							: practice
								? "Drop onto your working"
								: "Drop onto your reply",
						onAcceptFiles: (files, directories) => {
							attachmentDraft?.actions.ingestFiles(files, directories);
							if (ownsDock && !expandedRef.current && !revealPending) {
								expandAndRevealRef.current();
							}
						},
						onPasteFiles: (files) => {
							attachmentDraft?.actions.ingestFiles(files);
							if (ownsDock && !expandedRef.current && !revealPending) {
								expandAndRevealRef.current();
							}
						},
					},
	);
	const initialDockOwnerRef = useRef(dockOwnerId);
	const [nativeViewReader] = useState<ViewReaderRef<NativeQuestionViewState>>(() => ({ current: null }));
	const [practiceViewReader] = useState<ViewReaderRef<string>>(() => ({ current: null }));
	const [customViewReader] = useState<ViewReaderRef<{ available: boolean }>>(() => ({ current: null }));
	nativeViewReader.changed = practiceViewReader.changed = customViewReader.changed = viewReader?.changed;

	// New prompt/problem MID-SESSION: suppress fold during arrival scroll when
	// opening at bottom; tucked arrivals settle quietly in place without an
	// inked flash halo or competing bounce.
	useEffect(() => {
		if (!dockOwnerId || dockOwnerId === initialDockOwnerRef.current) return;
		if (dockStateRef.current === "open" && arrivalRecordRef.current.wasAtBottom) {
			void suppressFoldDuringReveal(true);
		}
		// fire only when a NEW prompt or problem lands
	}, [dockOwnerId]);

	// ── Fold machine (board-physics.ts §3.2) ──
	const dockStateRef = useRef(dockState);
	dockStateRef.current = dockState;
	const pendingRef = useRef(ownsDock);
	pendingRef.current = ownsDock;
	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	const dictationActiveRef = useRef(Boolean(dictation?.active));
	dictationActiveRef.current = Boolean(dictation?.active);

	const blockRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const shellRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const mode = pluginQuestion ? `plugin-question:${pendingId}` : unreadablePlugin ? "unreadable-plugin-question" : pending
		? `question:${pending.key}`
		: practice
			? `practice:${pluginPractice?.snapshot.problemId ?? practice.toolCallId}`
			: "chat";

	useLayoutEffect(() => {
		if (!viewReader || !viewTargets) return;
		const read = (): PluginSessionViewInput => {
			if (pluginQuestion && pluginDraft && viewTargets.pluginQuestion) return { ...viewTargets.pluginQuestion, input: pluginQuestion.input, expanded, revealed: !revealPending,
				available: customViewReader.current?.().available ?? false, draft: pluginDraft };
			if (unreadablePlugin) return { type: "unavailable", ...(unavailableOccurrence ? { occurrence: unavailableOccurrence } : {}), expanded, revealed: !revealPending };
			if (pending) {
				const state = nativeViewReader.current?.();
				const target = state && state.question.id === pending.toolCallId ? viewTargets.answer(state.question) : undefined;
				return target && state ? { ...target, expanded, revealed: !revealPending, available: true, draft: { ...state.draft, readingThinking } }
					: { type: "unavailable", occurrence: { messageId: pending.messageId, contentIndex: pending.contentIndex, toolCallId: pending.toolCallId, toolName: pending.tool }, expanded, revealed: !revealPending };
			}
			if (pluginPractice && viewTargets.pluginProblem) return { ...viewTargets.pluginProblem, input: pluginPractice.snapshot.input, expanded,
				available: customViewReader.current?.().available ?? false, draft: pluginPractice.draft };
			if (practice && viewTargets.thinking) return { ...viewTargets.thinking, expanded, draft: { thinking: practiceViewReader.current?.() ?? "" } };
			return viewTargets.text;
		};
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	});
	const unavailableViewKey = unavailableOccurrence ? pluginQuestionOccurrenceKey(unavailableOccurrence) : "";
	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, mode, expanded, revealPending, readingThinking, unavailableViewKey]);

	// The reserve grows immediately while open, never shrinks mid-edit while expanded,
	// holds the current bottom headroom whenever shrinking would clamp `scrollTop`
	// downward (both on manual "Peek at board" tuck AND on dock answer submit ->
	// composer transition), and sheds silently with 0px drift once the learner scrolls
	// up into safe territory.
	const reserveRef = useRef(0);
	const naturalBlockHeightRef = useRef(0);
	const offer = useCallback((blockH: number) => {
		naturalBlockHeightRef.current = blockH;
		const next = computeDockSpacerHeight({
			solidBlockHeightPx: blockH,
			gradientHeightPx: GRADIENT_H,
		});
		if (shouldKeepDockReserveFloor(next, reserveRef.current, pendingRef.current, expandedRef.current)) return;
		if (!expandedRef.current && next < reserveRef.current) {
			const scroller = scrollRef.current;
			if (scroller) {
				const shrinkPx = reserveRef.current - next;
				const currentMaxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
				const nextMaxScroll = Math.max(0, currentMaxScroll - shrinkPx);
				if (scroller.scrollTop > nextMaxScroll + 0.5) {
					return;
				}
			}
		}
		if (Math.abs(next - reserveRef.current) < 1) return;
		reserveRef.current = next;
		onReserve(next);
	}, [onReserve, scrollRef]);

	const handleOverlayGeometry = useCallback(
		(rect: { top: number; height: number; morphing?: boolean; settledOverlayTop?: number }) => {
			reportOverlayGeometry({
				overlayTop: rect.top,
				solidBlockHeight: rect.height,
				morphing: rect.morphing ?? false,
				...(rect.settledOverlayTop !== undefined ? { settledOverlayTop: rect.settledOverlayTop } : {}),
			});
		},
		[reportOverlayGeometry],
	);
	useEffect(() => () => reportOverlayGeometry(null), [reportOverlayGeometry]);

	// The overlay must not paint over the scroller's scrollbar (owner, scroll
	// round 2): the scroller reserves symmetric gutters (scrollbar-gutter:
	// stable both-edges), so inset the overlay's right edge by the gutter —
	// zero on macOS overlay scrollbars, the real width on classic platforms.
	// Budget the whole solid dock, leaving only its question area flexible.
	// The hook measures natural, visible content before the morph/reserve
	// effect below. Short windows scroll the reading/question/answer body;
	// the stats/model toolbar remains outside that overflow viewport.
	const [sbInset, setSbInset] = useState(0);
	const stateKey = dockStateKey(mode, ownsDock, expanded);
	const heightMorphRef = useRef<ReturnType<typeof createDockMorph> | null>(null);
	if (!heightMorphRef.current) heightMorphRef.current = createDockMorph();
	const retargetOpening = useCallback(() => {
		const el = shellRef.current;
		if (el) heightMorphRef.current?.syncHeight(el, stateKey);
		heightMorphRef.current?.retarget(stateKey);
	}, [stateKey]);
	useIsoLayoutEffect(() => () => heightMorphRef.current?.dispose(), []);
	useDockHeight({
		scrollRef, blockRef, viewportRef, bodyRef, shellRef, contentRef,
		expanded, enabled: ownsDock, mode, onScrollbarInset: setSbInset, onHeight: offer,
		onOverlayGeometry: handleOverlayGeometry,
		onLayout: retargetOpening,
	});

	// Wheel over a COLLAPSED dock (composer or 1-line tucked bar) routes through
	// TranscriptViewportController so the bottom edge is never a dead scroll zone.
	// An EXPANDED Question/Practice/Plugin dock is an active focused working
	// surface: overscrolling past its edge stays a calm no-op instead of leaking
	// into the transcript behind it and accidentally auto-tucking the modal.
	useEffect(() => {
		const root = blockRef.current;
		if (!root) return;
		const onWheel = (e: WheelEvent) => {
			if (pendingRef.current && expandedRef.current) return;
			forwardWheel(e, root);
		};
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, [forwardWheel]);

	// Explicit expand (bar click): the smooth scroll to the bottom takes up to
	// ~260ms, during which scrollTop is still legitimately inside the collapse
	// zone. `scrollToBottom()` returns a real Promise resolving ONLY once the
	// scroll finishes (or is interrupted by user wheel/touch), keeping
	// `expandIntentRef` pinned true for the entire reveal motion.
	const expandIntentRef = useRef(false);
	const intentTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const suppressFoldDuringReveal = (wasAtBottom = true) => {
		expandIntentRef.current = true;
		clearTimeout(intentTimerRef.current);
		intentTimerRef.current = setTimeout(() => {
			expandIntentRef.current = false;
		}, 2500);
		return reconcileDockOpening({ wasAtBottom }).finally(() => {
			clearTimeout(intentTimerRef.current);
			expandIntentRef.current = false;
		});
	};
	// Trigger monotonic collision-driven push AFTER layout effects have started
	// WAAPI morphing and populated live + settled overlay geometry (covers both
	// mid-session open arrival and deliberate manual expand via Answer/Resume ↑).
	const pendingExpandReconcileRef = useRef<{ wasAtBottom: boolean } | null>(null);
	useEffect(() => {
		if (pendingExpandReconcileRef.current && expanded) {
			const { wasAtBottom } = pendingExpandReconcileRef.current;
			pendingExpandReconcileRef.current = null;
			void suppressFoldDuringReveal(wasAtBottom);
		}
	}, [expanded]);
	const expandAndReveal = () => {
		pendingExpandReconcileRef.current = { wasAtBottom: atBottomRef.current };
		setDockState("open");
	};
	const focusBarOnTuckRef = useRef(false);
	const tuckManual = useCallback(() => {
		focusBarOnTuckRef.current = true;
		setDockState("tucked");
	}, []);
	if (dockControlRef) {
		dockControlRef.current = { expanded: ownsDock && expanded, tuck: tuckManual };
	}
	useEffect(() => () => {
		if (dockControlRef) dockControlRef.current = { expanded: false, tuck: () => {} };
	}, [dockControlRef]);
	useEffect(() => {
		if (dockState === "tucked" && focusBarOnTuckRef.current) {
			focusBarOnTuckRef.current = false;
			const barBtn = contentRef.current?.querySelector<HTMLButtonElement>(
				'[data-testid="question-dock-bar"], [data-testid="practice-dock-bar"], [data-testid="teach-check-reveal"]',
			);
			barBtn?.focus();
		}
	}, [dockState]);
	const expandAndRevealRef = useRef(expandAndReveal);
	expandAndRevealRef.current = expandAndReveal;
	// ENTER OPENS THE WAITING CHECK OR TUCKED DOCK (owner, keyboard round 2026-10-06):
	// while a question or practice problem waits with the dock CLOSED — behind its
	// reveal invitation or tucked — Enter is never dead. Any live
	// dictation FINISHES FIRST (the flush lands in the reading-thinking
	// field, its live claim — the nothing-gets-lost law), then the check/dock
	// opens. A typing surface or a focused button owns its own Enter (the
	// reading-thinking field opens from INSIDE when the check is closed;
	// a focused button activates natively) — this listener claims only
	// the dead case: plain focus with Enter doing nothing.
	useEffect(() => {
		if (!ownsDock || expanded) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Enter" || e.altKey || e.defaultPrevented || pluginQuestionKeySuppressed(e) || composingQuestionKey(e) || !isInteractionScopeEligible(blockRef.current, controller)) return;
			if (e.shiftKey && !e.metaKey && !e.ctrlKey) return;
			const t = e.target;
			if (
				t instanceof Element &&
				((t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") ||
				t.tagName === "TEXTAREA" ||
				(t instanceof HTMLElement && t.isContentEditable) ||
				Boolean(t.closest("button")))
			)
				return;
			e.preventDefault();
			void finishDictation().then(() => {
				expandAndRevealRef.current();
			});
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [ownsDock, expanded, controller]);

	// Subscribe exclusively to genuine manual user-scroll events from
	// TranscriptViewportController (zero duplicate listeners, zero blind mute
	// timers, zero false auto-tuck on container clamps, growth, or modal-frozen).
	useEffect(() => {
		return subscribeUserScroll((event) => {
			if (event.direction === "up") {
				expandIntentRef.current = false;
				// Silently shed any held bottom headroom (from tuck or dock-submit)
				// once the learner scrolls up into safe territory (0px visible prose drift).
				if (!expandedRef.current && naturalBlockHeightRef.current > 0) {
					offer(naturalBlockHeightRef.current);
				}
			}
			if (!pendingRef.current || modalFrozenRef.current) return;
			if (dockStateRef.current === "open" && event.direction !== "up") return;
			const next = nextActiveDockStateOnScroll({
				state: dockStateRef.current,
				distanceFromBottom: event.distanceFromBottom,
				isAtBottom: event.isAtBottom,
				muted: false,
				expandIntent: expandIntentRef.current,
				dictationActive: dictationActiveRef.current,
			});
			if (next !== dockStateRef.current) {
				setDockState(next);
				if (next === "open") void reconcileDockOpening({ wasAtBottom: event.isAtBottom });
			}
		});
	}, [subscribeUserScroll, reconcileDockOpening, offer]);

	// Compute live + settled overlay geometry cleanly across WAAPI height morphs:
	//  - `offer(...)` reserves the final settled block height immediately so `maxScroll`
	//    has full reachability headroom from frame 0.
	//  - `handleOverlayGeometry(...)` reports the LIVE animated `top`/`height` plus
	//    `settledOverlayTop` so `TranscriptViewportController` obeys the Physical
	//    Collision Law (0.00px move when clear, 1:1 upward push only upon contact).
	const reportBlockGeometry = (info?: { morphing: boolean; targetShellHeight: number; startShellHeight?: number }) => {
		const b = blockRef.current;
		const s = shellRef.current;
		if (!b) return;
		const blockRect = b.getBoundingClientRect();
		const morphing = info?.morphing ?? heightMorphRef.current?.isMorphing() ?? false;
		const targetShellH = info?.targetShellHeight ?? heightMorphRef.current?.activeTargetHeight() ?? null;
		let settledHeight = blockRect.height;
		let liveTop = blockRect.top;
		let liveHeight = blockRect.height;
		let settledOverlayTop = blockRect.top;
		if (morphing && s && targetShellH !== null) {
			const currentShellH = s.getBoundingClientRect().height;
			const chromeHeight = Math.max(0, blockRect.height - currentShellH);
			settledHeight = chromeHeight + targetShellH;
			settledOverlayTop = blockRect.bottom - settledHeight;
			if (info?.startShellHeight !== undefined) {
				// Frame 0 right after `shell.animate(...)`: report the true visual
				// starting edge even before the browser flushes the first composite frame.
				liveHeight = chromeHeight + info.startShellHeight;
				liveTop = blockRect.bottom - liveHeight;
			}
		}
		if (!morphing || info?.morphing) {
			offer(settledHeight);
		}
		handleOverlayGeometry({
			top: liveTop,
			height: liveHeight,
			morphing,
			settledOverlayTop,
		});
	};
	const measureBlockSettled = () => reportBlockGeometry({ morphing: false, targetShellHeight: shellRef.current?.getBoundingClientRect().height ?? 0 });
	const reportMorphFrame = (targetShellHeight: number) => reportBlockGeometry({ morphing: true, targetShellHeight });

	// The opening variant of a session appears instantly — the fade/rise is
	// reserved for mid-session transitions.
	const initialModeRef = useRef(mode);

	// Height morph: animate the shell from its previous height to its new one
	// whenever the variant (chat ↔ question ↔ collapsed bar) changes. Typing
	// growth keeps the same stateKey and is NOT animated.
	// The fold's CONTENT fade (owner round, 2026-10-05): the shell height
	// morphs, but the bar↔form content used to hard-swap. A WAAPI fade/rise
	// on the toggle — no remount, so the question form's state survives.
	const prevFadeStateRef = useRef<{ ownerId: string | null; expanded: boolean }>({
		ownerId: dockOwnerId,
		expanded,
	});
	useIsoLayoutEffect(() => {
		const prev = prevFadeStateRef.current;
		prevFadeStateRef.current = { ownerId: dockOwnerId, expanded };
		// Only run the bar↔form directional fade on an actual expand/tuck toggle of
		// the SAME active question/problem — never on composer → tucked-bar arrival
		// (where leftover `expanded` from composer mode previously fired a competing
		// tuck animation alongside the shell height settle).
		if (!ownsDock || prev.ownerId !== dockOwnerId || prev.expanded === expanded) return;
		if (prefersReducedMotion()) {
			contentRef.current?.animate(
				[{ opacity: 0 }, { opacity: 1 }],
				{ duration: BOARD_PHYSICS_DEFAULTS.motion.reducedMs, easing: "linear" },
			);
			return;
		}
		// Directional orientation (board-physics §3.2):
		// Expand rises upward (+6px -> 0); tuck settles downward (-3px -> 0).
		contentRef.current?.animate(
			expanded
				? [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }]
				: [{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "translateY(0)" }],
			{
				duration: expanded
					? BOARD_PHYSICS_DEFAULTS.motion.dockContentOpenMs
					: BOARD_PHYSICS_DEFAULTS.motion.dockContentCloseMs,
				easing: expanded
					? BOARD_PHYSICS_DEFAULTS.motion.dockOpenEasing
					: BOARD_PHYSICS_DEFAULTS.motion.dockCloseEasing,
			},
		);
	}, [ownsDock, dockOwnerId, expanded]);
	// The height-morph key (components/dock-state-key.ts): the expanded
	// term (the fold) belongs to EVERY docked variant — question AND
	// practice (owner fix, 2026-10-06). Typing growth keeps the key and
	// never animates; the fold/unfold morphs like teaching always has.
	const morphCallbacksRef = useRef({ reportBlockGeometry, measureBlockSettled, reportMorphFrame });
	morphCallbacksRef.current = { reportBlockGeometry, measureBlockSettled, reportMorphFrame };
	useIsoLayoutEffect(() => {
		const el = shellRef.current;
		if (!el) return;
		// The private controller owns only this shell's height animation. Late
		// child layout can retarget an opening over its remaining original time;
		// closing and ordinary typing retain their existing behavior.
		heightMorphRef.current?.layout(
			el,
			stateKey,
			ownsDock && expanded,
			(info) => morphCallbacksRef.current.reportBlockGeometry(info),
			() => morphCallbacksRef.current.measureBlockSettled(),
			(targetShellHeight) => morphCallbacksRef.current.reportMorphFrame(targetShellHeight),
		);
	}, [stateKey, ownsDock, expanded]);

	return (
		<div className="pointer-events-none absolute inset-x-0 bottom-0 z-20" style={{ right: Number.isFinite(sbInset) ? sbInset : 0 }}>
			<div className="h-10 bg-gradient-to-t from-[var(--board)] via-[color-mix(in_oklab,var(--board)_82%,transparent)] to-transparent" />
			<div ref={blockRef} className={cn("relative bg-[var(--board)]", BOARD_DOCK_FLOOR)}>
				<div className={DOCK}>
					<div ref={viewportRef} data-dock-viewport="" className="pointer-events-auto overscroll-contain">
					<div ref={bodyRef}>
					<AcpPermissionPromptCard chatId={chatId} initialPrompts={initialPendingPermissions} onPendingChange={onWaitingPermissionChange} />
					{setupCta}
					{dictationSlot && <div className="mb-2 flex justify-center empty:hidden">{dictationSlot}</div>}
					{reconciliation === "failed" && <div role="alert" className="mb-2 rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 text-sm text-[var(--chalk)]">Could not sync this lesson. <Button type="button" variant="ghost" onClick={onRetrySync}>Retry syncing</Button></div>}
					{/* The queued-steer indicator (owner spec 2026-10-03): quiet
					    one-liners above the shell - right-aligned to where its corner
					    rounding starts, truncated, no background, no container. A
					    line dies when its card lands (visibleQueuedSteers). */}
					<QueuedSteersBody steers={queuedSteers} />
					{/* Backward-compatible pre-reveal reading note: mounts ONLY when an
					    existing reading-note draft or active dictation is already present.
					    Fresh checks stay uncluttered (thinking belongs inside the open check
					    and Side-Chat handles questions while reading). */}
					{(pending || pluginQuestion) &&
						requiresReveal &&
						!expanded &&
						(readingThinking.trim().length > 0 || Boolean(dictation?.active)) && (
						<ReadingThinkingField
							inputRef={readingInputRef}
							value={readingThinking}
							revision={readingThinkingRevision}
							onChange={onReadingThinking}
							onEscape={dictationCancel}
							onOpen={
								!expanded
									? () => {
											void finishDictation().then(() => {
												expandAndRevealRef.current();
											});
										}
									: undefined
							}
							claim={revealPending}
							dictation={dictation}
							attachmentsEnabled={!pluginQuestion}
							attachmentSlot={
								!pluginQuestion && !expanded ? (
									<AttachmentTray
										compact
										returnFocusRef={readingInputRef}
										className="pt-1.5"
									/>
								) : undefined
							}
						/>
					)}
					{aboveComposerSlot}
					<div
						ref={shellRef}
						data-attachment-composer={!ownsDock ? "" : undefined}
						data-dock-state={ownsDock ? dockState : "composer"}
						data-dictation-state={!ownsDock ? dictationFieldState(dictation) : "idle"}
						className={cn(
							"pointer-events-auto",
							COMPOSER_SHELL,
							ownsDock && "bg-[var(--board-raised)]",
							!ownsDock && dictationSurfaceClass(dictation),
						)}
					>
						{preparationStatus}
						{/* Include descendant margins (notably practice thinking's
						    bottom margin) in the natural content measurement. */}
						<div
							ref={contentRef}
							key={mode}
							className={
								mode === initialModeRef.current
									? "relative flow-root"
									: ownsDock && !expanded
										? "relative flow-root lh-dock-tuck-in"
										: "relative flow-root dock-variant"
							}
						>
							{pluginQuestion && pluginDraft ? (
								<PluginQuestionDock
									viewReader={customViewReader}
									surfaceTarget={surfaceTarget}
									snapshot={pluginQuestion}
									chatId={chatId}
									draft={pluginDraft}
									expanded={expanded}
									reveal={revealPending}
									onExpand={expandAndReveal}
									onTuck={tuckManual}
									onDismiss={onDismissQuestion}
									citationAdded={citationAdded}
									tuckedActionLabel={hasOpenSettledAnswer ? "Next question" : undefined}
									drawSlot={pluginQuestion.showThinking ? dockInstrumentsSlot : undefined}
									pluginAttachments={pendingPluginQuestionAttachments}
									dictation={dictation}
									stoppingEvaluation={stoppingEvaluation}
									ready={pluginReady}
									available={pluginAvailable}
									reconciliation={reconciliation}
									readingRef={readingInputRef}
									onMicAvailable={onPluginMicAvailable}
									send={onPluginSend}
									dismiss={onPluginDismiss}
									prepareSubmission={onPreparePluginQuestion}
								/>
							) : unreadablePlugin ? (
								<div className="px-4 py-3">
									{reconciliation === "syncing" && <p role="status" className="text-sm text-muted-foreground">Preparing question…</p>}
									{reconciliation === "ready" && <><p role="status" className="text-sm text-muted-foreground">Question unavailable</p><Button type="button" variant="ghost" disabled={!pluginReady} onClick={() => { void finishDictation().then(onPluginDismiss); }}>Dismiss question</Button></>}
								</div>
							) : pending ? (
								<QuestionDock
									viewReader={nativeViewReader}
									toolName={pending.tool as "quiz" | "probe" | "ask_user_question" | "explain" | "recall"}
									toolCallId={pending.toolCallId}
									input={pending.input as never}
									expanded={expanded}
									reveal={revealPending}
									phase={phase}
									onExpand={expandAndReveal}
									onTuck={tuckManual}
									onDismiss={onDismissQuestion}
									onSubmit={onSubmitAnswer}
									onPrepareSubmission={onPrepareBuiltin}
									hasPendingInput={onBuiltinPendingInput}
									getAttachments={onBuiltinPendingAttachments}
									drawSlot={dockInstrumentsSlot}
									preparing={preparing}
									initialDraft={initialQuestionDraft}
									onSaveDraft={onSaveQuestionDraft}
									workingRef={workingRef}
									onEscape={dictationCancel}
									dictationClaim={!revealPending}
									dictation={dictation}
									compactionRunning={compactionRunning}
									citationAdded={citationAdded}
									tuckedActionLabel={hasOpenSettledAnswer ? "Next question" : undefined}
								/>
							) : pluginPractice ? (
								<PluginProblemDock
									{...pluginPractice}
									viewReader={customViewReader}
									surfaceTarget={surfaceTarget}
									expanded={expanded}
									statementOnBoard
									onExpand={expandAndReveal}
									onTuck={tuckManual}
									onDismiss={onDismissProblem}
									hasPendingInput={pendingThinkingInput}
									drawSlot={dockInstrumentsSlot}
									attachmentSlot={<AttachmentTray pluginAttachments={pendingPluginProblemAttachments ?? pendingThinkingAttachments} />}
									dictation={dictation}
									stoppingEvaluation={stoppingEvaluation}
									onSendCoachingNote={onPrepareThinking}
								/>
							) : practice ? (
								<PracticeDock
									viewReader={practiceViewReader}
									problemCallId={practice.toolCallId}
									input={practice.input as { statement: string }}
									expanded={expanded}
									statementOnBoard
									onExpand={expandAndReveal}
									onTuck={tuckManual}
									onDismiss={onDismissProblem}
									onSubmit={onSubmitThinking}
									onPrepareSubmission={onPrepareThinking}
									hasPendingInput={pendingThinkingInput}
									drawSlot={dockInstrumentsSlot}
									attachmentSlot={
										<AttachmentTray
											pluginAttachments={pendingThinkingAttachments}
										/>
									}
									preparing={preparing}
									onEscape={dictationCancel}
									dictation={dictation}
									compactionRunning={compactionRunning}
								/>
							) : (
								composer
							)}
						</div>
					</div>
					</div>
					</div>
					{/* The scroll-down disc (moved here from the Conversation,
					    owner refinement round 2026-09-24): anchored to the BLOCK's
					    top edge — above the composer shell AND the stats row, in
					    the gradient's transparent band — so it never overlaps
					    any dock element. Because the anchor is the block itself
					    (not the scroller's bottom), it rides every height change
					    LIVE: typing growth, a pending question expanding the
					    band, the 180ms fold morph. pointer-events-auto: the
					    overlay is none by default. The isAtBottom/scrollToBottom
					    context still reaches it — DockOverlay is a Conversation
					    child. */}
					<ConversationScrollButton className="pointer-events-auto bottom-full mb-2" />
				</div>
			</div>
		</div>
	);
}
