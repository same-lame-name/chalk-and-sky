"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ViewReaderRef } from "./session-view-readers";
import { ChevronDownIcon, ChevronUpIcon, Maximize2Icon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { QuestionPreview } from "@/components/question-preview";
import { prefersReducedMotion } from "@/components/motion";
import { Prompt } from "@/components/board/prompt";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Kbd } from "@/components/ui/kbd";
import { StableLabel } from "@/components/ui/stable-label";
import { VOICE } from "@/components/teacher-voice";
import { TeacherMark } from "@/components/teacher-mark";
import { DictationMicButton, joinDictation, scopeDictation, useDictationTarget, type Dictation } from "@/components/dictation";
import { useEnterSubmits } from "@/components/enter-submits";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { AttachFilesButton } from "@/components/attach-files-button";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";
import { QuestionNoteInput } from "./room/question-note-input";
import type { PrepareThinkingSubmission } from "./plugin-submission-adapters";
import { resolvePracticeProblemHeading } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * The practice dock (practice sessions, owner design 2026-10-04): an
 * ACTIVE problem replaces the chat composer — the persistent bottom blob
 * morphs into the problem. The agent's statement above; the learner's
 * half below — "Your thinking", a labeled field with ONE Send button
 * (owner round 2, 2026-10-05): Enter sends, Shift+Enter makes a newline.
 * There are no lanes — whether a submission claims an answer is apparent
 * from the thinking itself; the agent reads it. One problem may carry
 * many submissions; each starts a turn.
 *
 * Collapse (scroll-up → slim bar) is owned by the DockOverlay; this
 * component is content only, and the expanded form stays MOUNTED while
 * collapsed (hidden) so a half-written trace survives scrolling.
 *
 * The commitment (modelSolution, decisionPoints, …) rides the tool call's
 * arguments and is NOT rendered here — only the statement is the
 * learner's. Esc dismisses the problem (the layered-Esc chain; the
 * confirm dialog then the silent route) — claimed by the page, not here.
 */

export interface PracticeDockProps {
	viewReader?: ViewReaderRef<string>;
	/** The active problem's tool-call id (submissions target it). */
	problemCallId: string;
	/** The pose's arguments — only the statement is the learner's (the
	 *  mode badge would edge toward announcing the target; dropped). */
	input: { title?: string; statement: string };
	/** Collapse state, owned by the DockOverlay. */
	expanded: boolean;
	onExpand: () => void;
	/** Manual tuck trigger (board-physics §3.2): folds open dock into `tucked`. */
	onTuck?: () => void;
	/** Optional trigger to lift a plugin problem into the full-pane Split Workbench. */
	onExpandWorkbench?: () => void;
	/** Explicit Discard/Set-aside trigger opening confirmation dialog. */
	onDismiss?: () => void;
	/** Explicit dirty-draft override (e.g. plugin editor has ready submission). */
	hasDraft?: boolean;
	/** text — POST {type:"thinking"} (one lane; the register is read from the text). */
	onSubmit: (text: string) => void;
	onPrepareSubmission?: PrepareThinkingSubmission;
	/** Host-owned alternative editor. The native statement/thinking/controls stay shared. */
	customInput?: {
		editor: ReactNode;
		thinking: string;
		onThinkingChange(value: string): void;
		ready: boolean;
		prepare: PrepareThinkingSubmission;
		/** Coaching escape hatch ("Give me a nudge" / "I'm not sure yet", or typed thinking when code is unready)
		 *  sending `{ type: "thinking" }` without executing plugin tests. */
		onSendCoachingNote?: PrepareThinkingSubmission;
	};
	hasPendingInput?: boolean;
	attachmentSlot?: ReactNode;
	preparing?: boolean;
	stoppingEvaluation?: boolean;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onPasteFiles?: (files: File[]) => void;
	attachmentsBusy?: boolean;
	drawSlot?: ReactNode;
	/** Escape in the thinking field stops dictation (threaded from the page). */
	onEscape?: () => void;
	dictation?: Dictation;
	/** Compaction is running for this chat (owner round 14): the thinking
	 *  POST would block on the server's compaction gate — disable submit
	 *  and say so in the hint row. The server registry is the real gate;
	 *  this is the affordance. */
	compactionRunning?: boolean;
	/** When true, the full problem statement is already permanently rendered on the
	 *  Board above (`ProblemCard`), so the compact bottom dock renders a slim title
	 *  header instead of duplicating the multi-paragraph statement. */
	statementOnBoard?: boolean;
}

export function PracticeDock({ viewReader, problemCallId, input, expanded, onExpand, onTuck, onExpandWorkbench, onDismiss, hasDraft, onSubmit, onPrepareSubmission, customInput, hasPendingInput = false, attachmentSlot, preparing = false, stoppingEvaluation = false, onAttachFiles, onAttachFolder, onPasteFiles, attachmentsBusy: attachmentsBusyProp, drawSlot, onEscape, dictation, compactionRunning = false, statementOnBoard = false }: PracticeDockProps) {
	const controller = useOptionalInteractionLayers();
	const attachmentDraft = useOptionalAttachmentDraft();
	const canUseDraft = Boolean(attachmentDraft && attachmentDraft.meta.enabled && !attachmentDraft.meta.dropDisabled);
	const resolvedOnAttachFiles = onAttachFiles ?? (canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined);
	const resolvedOnAttachFolder = onAttachFolder ?? (canUseDraft ? (folderPath) => attachmentDraft!.actions.ingestFolderPath(folderPath) : undefined);
	const resolvedOnPasteFiles = onPasteFiles ?? (canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined);
	const attachmentsBusy = attachmentsBusyProp ?? (attachmentDraft ? attachmentDraft.state.busy : false);
	const effectiveHasPendingInput = hasPendingInput || Boolean(canUseDraft && attachmentDraft!.state.hasReadyItems);
	const rootRef = useRef<HTMLElement>(null);
	const inputRef = useRef<HTMLDivElement>(null);
	const [nativeThinking, setNativeThinking] = useState("");
	const custom = useRef(customInput); custom.current = customInput;
	const thinking = customInput ? customInput.thinking : nativeThinking;
	const setThinking = (value: string) => { if (custom.current) custom.current.onThinkingChange(value); else setNativeThinking(value); };
	// Ref MIRRORS the field ("nothing gets lost", the question-dock
	// discipline): a submit resuming after `await finishDictation()` reads
	// the tail, never a stale closure.
	const thinkingRef = useRef(thinking); thinkingRef.current = thinking;
	const editRevision = useRef(0);
	const scopedDictation = dictation
		? scopeDictation(
				dictation,
				{
					id: "main:practice",
					append: (t) => {
						const v = joinDictation(thinkingRef.current, t);
						thinkingRef.current = v;
						editRevision.current++;
						setThinking(v);
					},
				},
				{ fallbackClaimed: true },
			)
		: undefined;
	const arrivedAt = scopedDictation?.outcome?.kind === "inserted" ? scopedDictation.outcome.at : null;
	useEffect(() => {
		if (arrivedAt != null && isInteractionScopeEligible(inputRef.current, controller)) {
			inputRef.current?.focus();
		}
	}, [arrivedAt, controller]);
	useLayoutEffect(() => {
		if (!viewReader) return;
		const read = () => thinkingRef.current;
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	}, [viewReader]);

	useDictationTarget(
		useCallback(
			(t: string) => {
				const v = joinDictation(thinkingRef.current, t);
				thinkingRef.current = v; editRevision.current++;
				setThinking(v);
			},
			[],
		),
		true,
	);

	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, thinking]);
	const submit = () => {
		if (compactionRunning || preparing || stoppingEvaluation) return;
		// When a custom plugin editor is unready (empty code) but the learner wrote a note or
		// attached an image, route cleanly to the coaching turn instead of running tests on blank code.
		if (customInput && !customInput.ready && customInput.onSendCoachingNote) {
			if (!thinkingRef.current.trim() && !effectiveHasPendingInput) return;
			let capturedRevision = editRevision.current;
			customInput.onSendCoachingNote(
				() => {
					capturedRevision = editRevision.current;
					return thinkingRef.current.trim();
				},
				(captured) => {
					if (editRevision.current === capturedRevision && thinkingRef.current.trim() === captured) {
						thinkingRef.current = "";
						setThinking("");
					}
				},
			);
			return;
		}
		const prepare = customInput?.prepare ?? onPrepareSubmission;
		if (prepare) {
			if (customInput ? !customInput.ready : (!thinkingRef.current.trim() && !effectiveHasPendingInput)) return;
			let capturedRevision = editRevision.current;
			prepare(() => { capturedRevision = editRevision.current; return customInput ? thinkingRef.current : thinkingRef.current.trim(); }, captured => {
				if (editRevision.current === capturedRevision && (customInput ? thinkingRef.current : thinkingRef.current.trim()) === captured) { thinkingRef.current = ""; setThinking(""); }
			});
			return;
		}
		const text = thinkingRef.current.trim();
		if (text.length === 0) return;
		thinkingRef.current = "";
		setThinking("");
		onSubmit(text);
	};

	const sendPreset = (preset: string) => {
		if (compactionRunning || preparing || stoppingEvaluation) return;
		// Coaching presets ("I'm not sure yet" / "Give me a nudge") ALWAYS take the
		// coaching channel when wired — never executing tests on empty or stub code.
		if (customInput?.onSendCoachingNote) {
			customInput.onSendCoachingNote(() => preset, () => {});
			return;
		}
		const prepare = customInput?.prepare ?? onPrepareSubmission;
		if (prepare) {
			if (customInput && !customInput.ready) return;
			if (customInput) customInput.onThinkingChange(preset);
			prepare(() => preset, () => {});
			return;
		}
		onSubmit(preset);
	};

	/* ENTER SUBMITS FROM ANYWHERE (owner round 6, 2026-10-05): dictation
	 * means the field is often never focused — the window-level Enter
	 * (typing surfaces and buttons excluded) submits the trace. Mounted
	 * while the dock is — collapsed bar included (the trace survives). */
	useEnterSubmits(submit, rootRef);

	const dirtyDraft = hasDraft ?? (thinking.trim().length > 0 || effectiveHasPendingInput);
	const isCoachingNoteMode = Boolean(
		customInput &&
			!customInput.ready &&
			customInput.onSendCoachingNote &&
			(thinking.trim().length > 0 || effectiveHasPendingInput),
	);
	const submitAction: "submit" | "note" | "stopping" = stoppingEvaluation
		? "stopping"
		: isCoachingNoteMode
			? "note"
			: "submit";
	const scrollAreaRef = useRef<HTMLDivElement>(null);
	const [hasScrollable, setHasScrollable] = useState(false);
	const [hasMoreBelow, setHasMoreBelow] = useState(false);

	const syncScrollCue = useCallback(() => {
		const el = scrollAreaRef.current;
		if (!el) return;
		const overflow = el.scrollHeight - el.clientHeight;
		setHasScrollable(overflow > 10);
		setHasMoreBelow(overflow - el.scrollTop > 10);
	}, []);
	useLayoutEffect(() => {
		syncScrollCue();
		const el = scrollAreaRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(syncScrollCue);
		ro.observe(el);
		if (el.firstElementChild) ro.observe(el.firstElementChild);
		window.addEventListener("resize", syncScrollCue);
		return () => {
			ro.disconnect();
			window.removeEventListener("resize", syncScrollCue);
		};
	}, [syncScrollCue, input.title, input.statement, expanded]);

	const scrollForStatement = () => {
		const el = scrollAreaRef.current;
		if (!el) return;
		el.scrollBy({
			top: Math.max(el.clientHeight * 0.72, 160),
			behavior: prefersReducedMotion() ? "auto" : "smooth",
		});
	};
	const { title, body: statement } = resolvePracticeProblemHeading(input);

	/* ── the collapsed bar ── */
	const bar = (
		<button
			ref={element => { if (!customInput) rootRef.current = element; }}
			type="button"
			data-testid="practice-dock-bar"
			onClick={onExpand}
			className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] hover:text-[var(--chalk)]"
		>
			<span className="shrink-0 text-xs font-medium text-[var(--dust)]">Problem</span>
			<span className="min-w-0 flex-1 text-[var(--dust)]">
				<QuestionPreview>{title || statement}</QuestionPreview>
			</span>
			<span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--chalk)]">
				{dirtyDraft && (
					<span
						data-testid="dock-draft-dot"
						aria-hidden="true"
						className="size-1.5 rounded-full bg-[var(--ink)]"
					/>
				)}
				<StableLabel
					active={dirtyDraft ? "resume" : "answer"}
					align="end"
					labels={{ answer: "Answer", resume: "Resume" }}
				/>
				<ChevronUpIcon aria-hidden="true" className="size-3.5" />
			</span>
		</button>
	);
	const formWrapRef = useRef<HTMLDivElement>(null);
	const prevExpandedRef = useRef(expanded);
	const [tuckingForm, setTuckingForm] = useState(false);
	useEffect(() => {
		const wasExpanded = prevExpandedRef.current;
		prevExpandedRef.current = expanded;
		if (expanded) {
			setTuckingForm(false);
			return;
		}
		if (!wasExpanded || prefersReducedMotion()) return;
		setTuckingForm(true);
		const timer = window.setTimeout(() => setTuckingForm(false), 220);
		return () => window.clearTimeout(timer);
	}, [expanded]);
	useLayoutEffect(() => {
		const el = formWrapRef.current;
		if (!el || !tuckingForm || expanded || typeof el.animate !== "function") return;
		const anim = el.animate(
			[
				{ opacity: 1, transform: "translateY(0)" },
				{ opacity: 0, transform: "translateY(8px)" },
			],
			{ duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
		);
		return () => anim.cancel();
	}, [tuckingForm, expanded]);

	// Track whether the on-board ProblemCard above is unobstructed in the viewport
	// so we suppress the redundant dock title while the learner can already read it.
	const [problemCardVisible, setProblemCardVisible] = useState(true);
	useEffect(() => {
		if (!statementOnBoard || !expanded) {
			setProblemCardVisible(true);
			return;
		}
		if (typeof IntersectionObserver === "undefined") {
			setProblemCardVisible(true);
			return;
		}
		const surface = rootRef.current?.closest("[data-session-surface]") ?? document;
		const cards = surface.querySelectorAll<HTMLElement>('[data-testid="problem-card"]');
		const target = cards.length > 0 ? cards[cards.length - 1] : null;
		if (!target) {
			setProblemCardVisible(true);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				const entry = entries[entries.length - 1];
				if (entry) setProblemCardVisible(entry.isIntersecting && entry.intersectionRatio >= 0.35);
			},
			{ threshold: [0, 0.35, 1] },
		);
		observer.observe(target);
		return () => observer.disconnect();
	}, [statementOnBoard, expanded, problemCallId]);

	if (!expanded && !customInput && !tuckingForm) return bar;

	const showCompactTitle = !problemCardVisible;
	const showCompactHeader = statementOnBoard && (showCompactTitle || Boolean(onExpandWorkbench || onTuck));
	const submitDisabled =
		(customInput
			? !customInput.ready && !isCoachingNoteMode
			: (!thinking.trim() && !effectiveHasPendingInput)) ||
		compactionRunning ||
		preparing ||
		stoppingEvaluation ||
		attachmentsBusy;

	/* ── the expanded form ── */
	return (
		<div ref={element => { rootRef.current = element; }} data-testid="practice-dock" data-problem={problemCallId} className="rounded-[14px] bg-[var(--board-raised)] text-[var(--chalk)]">
			{!expanded && bar}
			<div
				ref={formWrapRef}
				hidden={!expanded && !tuckingForm}
				aria-hidden={!expanded || undefined}
				className={!expanded && tuckingForm ? "pointer-events-none absolute inset-x-0 top-0 overflow-hidden" : undefined}
			>
			{/* When the full problem statement is already permanently on the Board above,
			    suppress the redundant title while ProblemCard is unobstructed; reveal it
			    only when scrolled away. */}
			{statementOnBoard ? (
				showCompactHeader ? (
					<div
						data-testid="practice-dock-compact-header"
						className={cn(
							"flex items-center gap-2 px-5 sm:px-6",
							showCompactTitle
								? "justify-between border-b border-[var(--line)]/60 py-3"
								: "justify-end pb-0 pt-2.5",
						)}
					>
						{showCompactTitle && (
							<div className="min-w-0 flex-1 truncate font-ui text-sm font-medium text-[var(--chalk-soft)]">
								{title ? <ClassroomText variant="inline">{title}</ClassroomText> : "Your turn"}
							</div>
						)}
						{(onExpandWorkbench || onTuck) && (
							<div className="flex shrink-0 items-center gap-1.5">
								{onExpandWorkbench && (
									<Hint label="Open full-pane split workspace" side="bottom">
										<button
											type="button"
											data-testid="dock-expand-workbench"
											aria-label="Open split workspace"
											onClick={onExpandWorkbench}
											className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
										>
											<Maximize2Icon aria-hidden="true" className="size-3" />
											<span className="hidden sm:inline">Expand</span>
										</button>
									</Hint>
								)}
								{onTuck && (
									<Hint label="Tuck to read the board above" binding="escape" side="bottom">
										<button
											type="button"
											data-testid="dock-tuck-button"
											aria-label="Peek at board"
											onClick={onTuck}
											className="-mr-1 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
										>
											<span className="hidden sm:inline">Peek at board</span>
											<ChevronDownIcon aria-hidden="true" className="size-3.5" />
										</button>
									</Hint>
								)}
							</div>
						)}
					</div>
				) : null
			) : (
			<div className={cn("relative", hasScrollable && "border-b border-[var(--line)]/60")}>
				<div
					ref={scrollAreaRef}
					onScroll={syncScrollCue}
					data-dock-scroll-area=""
					className="max-h-[min(var(--dock-max-h,52dvh),54dvh)] overflow-y-auto overscroll-contain px-5 pb-3 pt-4 sm:px-6 sm:pt-5"
				>
					<div>
						<div className="flex items-start gap-2">
							<div className="min-w-0 flex-1">
								{title ? (
									<>
										<Prompt framing={VOICE.practice.framingRecall}>
											<ClassroomText variant="inline">{title}</ClassroomText>
										</Prompt>
										<div className="lh-prose mt-3 border-t border-[var(--line)]/60 pt-3 text-[length:var(--lh-size-side-prose)] leading-[1.62] text-[var(--chalk-soft)]">
											<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
												{statement}
											</ClassroomText>
										</div>
									</>
								) : (
									<>
										<div className="lh-prose text-[length:var(--lh-size-side-prose)] leading-[1.62] text-[var(--chalk)]">
											<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
												{statement}
											</ClassroomText>
										</div>
										<p data-framing="" className="lh-aside m-0 mt-2">{VOICE.practice.framingRecall}</p>
									</>
								)}
							</div>
							{(onExpandWorkbench || onTuck) && (
								<div className="flex shrink-0 items-center gap-1.5">
									{onExpandWorkbench && (
										<Hint label="Open full-pane split workspace" side="bottom">
											<button
												type="button"
												data-testid="dock-expand-workbench"
												aria-label="Open split workspace"
												onClick={onExpandWorkbench}
												className="-mt-0.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
											>
												<Maximize2Icon aria-hidden="true" className="size-3" />
												<span className="hidden sm:inline">Expand</span>
											</button>
										</Hint>
									)}
									{onTuck && (
										<Hint label="Tuck to read the board above" binding="escape" side="bottom">
											<button
												type="button"
												data-testid="dock-tuck-button"
												aria-label="Peek at board"
												onClick={onTuck}
												className="-mr-1 -mt-0.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
											>
												<span className="hidden sm:inline">Peek at board</span>
												<ChevronDownIcon aria-hidden="true" className="size-3.5" />
											</button>
										</Hint>
									)}
								</div>
							)}
						</div>
					</div>
				</div>
				{hasMoreBelow && (
					<div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-[var(--board-raised)] via-[color-mix(in_oklab,var(--board-raised)_88%,transparent)] to-transparent pb-1.5 pt-6">
						<button
							type="button"
							data-testid="practice-scroll-more"
							onClick={scrollForStatement}
							className="pointer-events-auto inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/95 px-2.5 py-0.5 font-ui text-xs font-medium text-[var(--ink)] shadow-sm transition-colors hover:border-[var(--ink)]/50"
						>
							<span>More below</span>
							<ChevronDownIcon aria-hidden="true" className="size-3" />
						</button>
					</div>
				)}
			</div>
			)}

			{customInput?.editor}

			{/* The learner's half: shared hairline-integrated QuestionNoteInput.
			    Enter sends, Shift+Enter makes a newline. */}
			<div className="space-y-3 px-5 pb-5 pt-2 sm:px-7 sm:pb-6">
				<QuestionNoteInput
					testId="practice-thinking-field"
					inputRef={inputRef}
					value={thinking}
					placeholder={VOICE.placeholders.practiceDockNote}
					dictation={scopedDictation}
					borderlessTop={statementOnBoard && !customInput?.editor}
					inputClassName="max-h-60 min-h-8"
					onPasteFiles={resolvedOnPasteFiles}
					onValueChange={(value) => {
						scopedDictation?.clearOutcome?.();
						thinkingRef.current = value;
						editRevision.current++;
						setThinking(value);
					}}
					onKeyDown={(e) => {
						if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
						if (e.key === "Escape" && onEscape) {
							controller?.claimEscape(e);
							e.preventDefault();
							e.stopPropagation();
							onEscape();
							return;
						}
						if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
							e.preventDefault();
							submit();
						}
					}}
					trailingTools={
						<>
							{scopedDictation && (
								<DictationMicButton
									dictation={scopedDictation}
									size="sm"
									testId="practice-field-mic"
								/>
							)}
							{resolvedOnAttachFiles && (
								<AttachFilesButton
									size="sm"
									mode="chat"
									onAttachFiles={resolvedOnAttachFiles}
									onAttachFolder={resolvedOnAttachFolder}
									disabled={attachmentsBusy}
								/>
							)}
							{drawSlot}
						</>
					}
				/>
				{attachmentSlot}
				<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="quiet"
							size="board"
							disabled={compactionRunning || preparing || stoppingEvaluation || (customInput && !customInput.onSendCoachingNote ? !customInput.ready : false)}
							onClick={() => sendPreset("I'm not sure yet — can we take a step back or try a simpler angle?")}
							className="whitespace-nowrap px-3.5 text-sm"
						>
							{VOICE.question.notSure}
						</Button>
						<Button
							type="button"
							variant="quiet"
							size="board"
							disabled={compactionRunning || preparing || stoppingEvaluation || (customInput && !customInput.onSendCoachingNote ? !customInput.ready : false)}
							onClick={() => sendPreset("Can I have a gentle nudge on how to start?")}
							className="whitespace-nowrap px-3.5 text-sm"
						>
							{VOICE.question.nudge}
						</Button>
						{onDismiss && (
							<Button
								type="button"
								variant="quiet"
								size="board"
								data-testid="practice-dismiss-button"
								disabled={compactionRunning || preparing || stoppingEvaluation}
								onClick={onDismiss}
								className="whitespace-nowrap border-[var(--line)]/80 px-3.5 text-sm font-medium text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)]"
							>
								<TeacherMark kind="set-aside" size="sm" srText="" />
								<span>Set aside</span>
							</Button>
						)}
						{compactionRunning && (
							<span aria-hidden className="text-xs text-[var(--dust)]">
								Gathering our notes…
							</span>
						)}
					</div>
					<Button
						type="button"
						data-testid="practice-send"
						variant="ink"
						size="board"
						disabled={submitDisabled}
						onClick={() => submit()}
						className="ml-auto whitespace-nowrap px-4 text-sm sm:text-[length:var(--lh-ui-group)]"
					>
						<StableLabel
							active={submitAction}
							labels={{
								submit: (
									<>
										{VOICE.question.handBack}
										{!submitDisabled && <>{" "}<Kbd className="max-sm:hidden">Enter</Kbd></>}
									</>
								),
								note: (
									<>
										Send note
										{!submitDisabled && <>{" "}<Kbd className="max-sm:hidden">Enter</Kbd></>}
									</>
								),
								stopping: "Stopping…",
							}}
						/>
					</Button>
				</div>
			</div>
			</div>
		</div>
	);
}
