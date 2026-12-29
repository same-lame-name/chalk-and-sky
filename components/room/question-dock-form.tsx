"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { VOICE } from "@/components/teacher-voice";
import type { ViewReaderRef, NativeQuestionViewState } from "@/components/session-view-readers";
import { prefersReducedMotion } from "@/components/motion";
import {
	DictationMicButton,
	finishDictation,
	isDictationActive,
	joinDictation,
	scopeDictation,
	useDictationTarget,
	type Dictation,
} from "@/components/dictation";
import { useEnterSubmits } from "@/components/enter-submits";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { AttachFilesButton } from "@/components/attach-files-button";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";
import type { PrepareBuiltinSubmission } from "@/components/plugin-submission-adapters";
import { QuestionDockPromptAndOptions } from "@/components/room/question-dock-options";
import { QuestionDockAnswerFooter } from "@/components/room/question-dock-footer";
import { cn } from "@/lib/utils";
import {
	buildAnswer,
	toClientQuestion,
	normalizeQuizType,
	CONFIDENCE_STOPS,
	DEFAULT_CONFIDENCE_INDEX,
	emptyDockSelection,
	questionDisplayOptions,
	resolveCorrect,
	toolQuestionKind,
	toggleOption,
	toggleOther,
	type AnswerRequest,
	type AskToolInput,
	type StagedAttachment,
	type DockSelection,
	type ExplainToolInput,
	type PluginPendingAttachment,
	type QuestionAnswerData,
	type QuestionFormDraft,
	type QuestionData,
	type QuestionMode,
	type QuizToolInput,
	type SelectMode,
	type Phase3,
} from "@/src/core";

export interface QuestionDockProps {
	viewReader?: ViewReaderRef<NativeQuestionViewState>;
	toolName: "quiz" | "probe" | "ask_user_question" | "explain" | "recall";
	toolCallId: string;
	input: QuizToolInput | AskToolInput | ExplainToolInput;
	expanded: boolean;
	reveal?: boolean;
	onExpand: () => void;
	onTuck?: () => void;
	onDismiss?: () => void;
	onSubmit: (output: QuestionAnswerData) => void;
	onPrepareSubmission?: PrepareBuiltinSubmission;
	hasPendingInput?: (question: QuestionData) => boolean;
	getAttachments?: (question: QuestionData) => readonly PluginPendingAttachment[];
	stagedAttachments?: readonly StagedAttachment[];
	attachmentNotice?: string;
	attachmentNoticeSeq?: number;
	attachmentHighlightedId?: string | null;
	attachmentAnnouncement?: string;
	onRemoveStagedAttachment?: (id: string) => void;
	onPreviewStagedAttachment?: (item: StagedAttachment) => void;
	onAnnotateStagedAttachment?: (item: StagedAttachment) => void;
	onDismissAttachmentNotice?: () => void;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onPasteFiles?: (files: File[]) => void;
	attachmentsBusy?: boolean;
	preparing?: boolean;
	initialDraft?: QuestionFormDraft;
	onSaveDraft?: (draft: QuestionFormDraft) => void;
	onEscape?: () => void;
	workingRef?: { current: string };
	active?: boolean;
	phase?: Phase3;
	dictationClaim?: boolean;
	dictation?: Dictation;
	compactionRunning?: boolean;
	citationAdded?: boolean;
	drawSlot?: React.ReactNode;
	tuckedActionLabel?: string;
}

/** The expanded question form controller: selection state, dictation, keyboard navigation, confidence, and submit. */
export function QuestionDockForm({
	viewReader,
	toolName,
	toolCallId,
	input,
	active,
	onTuck,
	onDismiss,
	onDraftChange,
	onSubmit,
	onPrepareSubmission,
	hasPendingInput,
	getAttachments,
	stagedAttachments,
	attachmentNotice,
	attachmentNoticeSeq,
	attachmentHighlightedId,
	attachmentAnnouncement,
	onRemoveStagedAttachment,
	onPreviewStagedAttachment,
	onAnnotateStagedAttachment,
	onDismissAttachmentNotice,
	onAttachFiles,
	onAttachFolder,
	onPasteFiles,
	attachmentsBusy: attachmentsBusyProp,
	drawSlot,
	preparing,
	initialDraft,
	onSaveDraft,
	onEscape,
	dictationClaim = true,
	dictation,
	compactionRunning = false,
	workingRef,
}: Omit<QuestionDockProps, "expanded" | "onExpand" | "reveal" | "tuckedActionLabel"> & {
	onDraftChange?: (dirty: boolean) => void;
}) {
	const kind = toolQuestionKind(toolName);
	const controller = useOptionalInteractionLayers();
	const attachmentDraft = useOptionalAttachmentDraft();
	const canUseDraft = Boolean(attachmentDraft && attachmentDraft.meta.enabled && !attachmentDraft.meta.dropDisabled);
	const resolvedStagedAttachments = stagedAttachments ?? (canUseDraft ? attachmentDraft!.state.items : undefined);
	const resolvedOnAttachFiles = onAttachFiles ?? (canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined);
	const resolvedOnAttachFolder = onAttachFolder ?? (canUseDraft ? (folderPath) => attachmentDraft!.actions.ingestFolderPath(folderPath) : undefined);
	const resolvedOnPasteFiles = onPasteFiles ?? (canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined);
	const attachmentsBusy = attachmentsBusyProp ?? (attachmentDraft ? attachmentDraft.state.busy : false);
	const rootRef = useRef<HTMLDivElement>(null);

	const qd = useMemo<QuestionData>(() => {
		const quizInput = kind === "quiz" ? (input as QuizToolInput) : null;
		const askInput = kind === "ask" ? (input as AskToolInput) : null;
		const explainInput = kind === "explain" ? (input as ExplainToolInput) : null;
		const multi = input instanceof Object && "multiSelect" in input ? input.multiSelect === true : false;
		const mode: QuestionMode =
			kind === "quiz"
				? multi ? "multi-select" : "single-select"
				: askInput?.options?.length
					? multi ? "multi-select" : "single-select"
					: "text";
		const { options: ordered, optionOrder } = questionDisplayOptions(
			quizInput?.options ?? askInput?.options,
			kind,
			multi,
			toolCallId,
		);
		const q: QuestionData = {
			id: toolCallId,
			kind,
			questionType: kind === "quiz" ? normalizeQuizType((input as { type?: unknown }).type) : undefined,
			question: input.question,
			context: input.details,
			mode,
			options: ordered,
			optionOrder,
			createdAt: new Date().toISOString(),
		};
		if (quizInput) {
			const resolved = resolveCorrect(quizInput.correctAnswer, ordered);
			if (resolved.error) console.error("[quiz] correctAnswer did not resolve:", resolved.error);
			q.correctIndices = resolved.indices;
			q.explanation = quizInput.explanation;
		}
		if (explainInput) q.committedAnswer = explainInput.correctAnswer;
		return q;
	}, [toolCallId, kind, input]);

	const [sel, setSel] = useState<DockSelection>(() => initialDraft?.selection ?? emptyDockSelection());
	const [thinking, setThinking] = useState(initialDraft?.thinking ?? "");
	const [other, setOther] = useState(initialDraft?.other ?? "");
	const [text, setText] = useState(initialDraft?.text ?? "");

	useEffect(() => {
		if (workingRef) workingRef.current = (qd.mode === "text" ? text : thinking).trim();
	}, [workingRef, qd.mode, text, thinking]);
	useEffect(() => () => { if (workingRef) workingRef.current = ""; }, [workingRef]);

	const formDirty =
		sel.selected.size > 0 ||
		sel.dontKnow ||
		sel.otherSelected ||
		thinking.trim().length > 0 ||
		other.trim().length > 0 ||
		text.trim().length > 0 ||
		(resolvedStagedAttachments?.length ?? 0) > 0;
	useEffect(() => { onDraftChange?.(formDirty); }, [formDirty, onDraftChange]);

	const thinkingTextRef = useRef(initialDraft?.thinking ?? "");
	const answerTextRef = useRef(initialDraft?.text ?? "");
	const otherTextRef = useRef(initialDraft?.other ?? "");
	const [confIdx, setConfIdx] = useState<number>(initialDraft?.confidenceIndex ?? DEFAULT_CONFIDENCE_INDEX);
	const selectMode: SelectMode = qd.mode === "multi-select" ? "multi-select" : "single-select";

	useDictationTarget(
		useCallback(
			(t: string) => {
				if (qd.mode === "text") {
					const v = joinDictation(answerTextRef.current, t);
					answerTextRef.current = v;
					setText(v);
				} else {
					const v = joinDictation(thinkingTextRef.current, t);
					thinkingTextRef.current = v;
					setThinking(v);
				}
			},
			[qd.mode],
		),
		dictationClaim,
	);

	const toggle = (idx: number) => setSel(toggleOption(selectMode, sel, idx));
	const selectOther = () => setSel(toggleOther(selectMode, sel));

	const nativeCanSubmit =
		qd.mode === "text"
			? text.trim().length > 0
			: sel.dontKnow || (sel.otherSelected && other.trim().length > 0) || sel.selected.size > 0;
	const canSubmit =
		nativeCanSubmit ||
		hasPendingInput?.(qd) === true ||
		(qd.mode === "text" && (resolvedStagedAttachments?.some((item) => item.status === "ready") ?? false));

	const currentQuestion = useRef(qd);
	currentQuestion.current = qd;
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	const formValues = useRef({ sel, other, confIdx });
	formValues.current = { sel, other, confIdx };

	useLayoutEffect(() => {
		if (!viewReader) return;
		const read = (): NativeQuestionViewState => {
			const { sel: s, other: o, confIdx: ci } = formValues.current;
			return {
				question: qd,
				draft: {
					dontKnow: s.dontKnow,
					values: [...s.selected].flatMap((index) => (qd.options[index] ? [qd.options[index]!.value] : [])),
					otherSelected: s.otherSelected,
					other: o,
					text: answerTextRef.current,
					thinking: thinkingTextRef.current,
					...(kind === "quiz" ? { confidence: CONFIDENCE_STOPS[ci] } : {}),
				},
			};
		};
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	}, [viewReader, qd, kind]);

	const viewPresentationKey = JSON.stringify({ ...toClientQuestion(qd), questionType: qd.questionType });
	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, sel, other, text, thinking, confIdx, viewPresentationKey]);

	const captureRequest = (): AnswerRequest => {
		const { sel: s, confIdx: ci } = formValues.current;
		const req: AnswerRequest = {
			dontKnow: s.dontKnow,
			values: [...s.selected].map((i) => qd.options[i]!.value),
			other: s.otherSelected ? otherTextRef.current : undefined,
			text: qd.mode === "text" ? answerTextRef.current : undefined,
			thinking: qd.mode !== "text" ? thinkingTextRef.current.trim() || undefined : undefined,
			confidence: kind === "quiz" ? CONFIDENCE_STOPS[ci] : undefined,
		};
		onSaveDraft?.({
			selection: { ...s, selected: new Set(s.selected) },
			thinking: thinkingTextRef.current,
			other: otherTextRef.current,
			text: answerTextRef.current,
			confidenceIndex: ci,
		});
		return req;
	};

	const doSubmit = () => {
		if (!canSubmit) return;
		onSubmit(buildAnswer(qd, captureRequest(), toolName));
	};

	const submit = () => {
		if (!canSubmit || compactionRunning || preparing || attachmentsBusy) return;
		if (onPrepareSubmission) {
			onPrepareSubmission({
				question: qd,
				isCurrent: () => mounted.current && currentQuestion.current === qd && isInteractionScopeEligible(rootRef.current, controller),
				capture: captureRequest,
			});
			return;
		}
		if (!isDictationActive()) {
			doSubmit();
			return;
		}
		void finishDictation().then(doSubmit);
	};

	useEnterSubmits(submit, rootRef);

	const [kbdIdx, setKbdIdx] = useState<number | null>(null);
	const [noteFocused, setNoteFocused] = useState(false);
	const [hasMoreBelow, setHasMoreBelow] = useState(false);
	const [hasScrollable, setHasScrollable] = useState(false);
	const scrollAreaRef = useRef<HTMLDivElement>(null);
	const otherInputRef = useRef<HTMLDivElement>(null);
	const answerInputRef = useRef<HTMLDivElement>(null);
	const thinkingRef = useRef<HTMLDivElement>(null);

	const otherDictation = dictation
		? scopeDictation(dictation, {
				id: "main:other",
				append: (t) => {
					const v = joinDictation(otherTextRef.current, t);
					otherTextRef.current = v;
					setOther(v);
					setSel((prev) => (prev.otherSelected ? prev : toggleOther(selectMode, prev)));
				},
			})
		: undefined;
	const fieldDictation = dictation
		? scopeDictation(
				dictation,
				{
					id: "main:question",
					append: (t) => {
						if (qd.mode === "text") {
							const v = joinDictation(answerTextRef.current, t);
							answerTextRef.current = v;
							setText(v);
						} else {
							const v = joinDictation(thinkingTextRef.current, t);
							thinkingTextRef.current = v;
							setThinking(v);
						}
					},
				},
				{ fallbackClaimed: dictationClaim },
			)
		: undefined;

	const otherArrivedAt = otherDictation?.outcome?.kind === "inserted" ? otherDictation.outcome.at : null;
	const fieldArrivedAt = fieldDictation?.outcome?.kind === "inserted" ? fieldDictation.outcome.at : null;
	useEffect(() => {
		if (otherArrivedAt != null && isInteractionScopeEligible(otherInputRef.current, controller)) otherInputRef.current?.focus();
	}, [otherArrivedAt, controller]);
	useEffect(() => {
		const target = qd.mode === "text" ? answerInputRef.current : thinkingRef.current;
		if (fieldArrivedAt != null && isInteractionScopeEligible(target, controller)) target?.focus();
	}, [fieldArrivedAt, qd.mode, controller]);

	const optionCount = qd.mode === "text" ? 0 : qd.options.length;
	const rowCount = qd.mode === "text" ? 0 : optionCount + 1;

	const kbdAct = (idx: number) => {
		if (idx < optionCount) toggle(idx);
		else if (kind === "quiz")
			setSel((prev) => ({ ...prev, selected: new Set(), otherSelected: false, dontKnow: !prev.dontKnow }));
		else if (sel.otherSelected) setSel((prev) => ({ ...prev, otherSelected: false, dontKnow: false }));
		else {
			otherInputRef.current?.focus();
			selectOther();
		}
	};

	const focusRow = (idx: number) => {
		const row = rootRef.current?.querySelector(`[data-kbdrow="${idx}"]`) as HTMLElement | null;
		if (!row) return;
		const el = (row.querySelector("input, [data-file-path-input]") as HTMLElement | null) ?? row;
		el.focus();
	};

	const onKeyDownRef = useRef<(e: KeyboardEvent) => void>(() => {});
	onKeyDownRef.current = (e: KeyboardEvent) => {
		if (!isInteractionScopeEligible(rootRef.current, controller)) return;
		const t = e.target as HTMLElement | null;
		const typing = !!t && ((t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") || t.tagName === "TEXTAREA" || t.isContentEditable);
		if (typing || e.altKey || e.metaKey || e.ctrlKey) return;
		if (e.key === "ArrowDown") {
			e.preventDefault();
			const next = Math.min((kbdIdx ?? -1) + 1, rowCount - 1);
			setKbdIdx(next);
			if (t?.closest?.("[data-kbdrow]")) focusRow(next);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			const next = Math.max((kbdIdx ?? rowCount) - 1, 0);
			setKbdIdx(next);
			if (t?.closest?.("[data-kbdrow]")) focusRow(next);
		} else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
			if (kind !== "quiz" || sel.dontKnow) return;
			e.preventDefault();
			setConfIdx((i) => Math.min(CONFIDENCE_STOPS.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1))));
		} else if (/^[1-9]$/.test(e.key)) {
			const idx = Number(e.key) - 1;
			if (idx < optionCount) { e.preventDefault(); toggle(idx); setKbdIdx(idx); }
		} else if (e.key === " ") {
			if (kbdIdx === null) return;
			e.preventDefault();
			kbdAct(kbdIdx);
		} else if (e.key === "Enter") {
			if (kbdIdx === null || !canSubmit) return;
			e.preventDefault();
			submit();
		}
	};
	useEffect(() => {
		if (!active || rowCount === 0) return;
		const handler = (e: KeyboardEvent) => onKeyDownRef.current(e);
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [active, rowCount]);

	useEffect(() => {
		if (kbdIdx === null) return;
		rootRef.current?.querySelector(`[data-kbdrow="${kbdIdx}"]`)?.scrollIntoView({ block: "nearest" });
	}, [kbdIdx]);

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
		let rafId: number | null = null;
		const scheduleSync = () => {
			if (rafId !== null) return;
			rafId = requestAnimationFrame(() => { rafId = null; syncScrollCue(); });
		};
		const ro = new ResizeObserver(scheduleSync);
		ro.observe(el);
		if (el.firstElementChild) ro.observe(el.firstElementChild);
		window.addEventListener("resize", scheduleSync);
		return () => {
			if (rafId !== null) cancelAnimationFrame(rafId);
			ro.disconnect();
			window.removeEventListener("resize", scheduleSync);
		};
	}, [syncScrollCue, qd.question, qd.options.length, qd.mode, noteFocused, thinking, sel.selected.size, sel.otherSelected, sel.dontKnow]);

	const scrollForChoices = () => {
		const el = scrollAreaRef.current;
		if (!el) return;
		el.scrollBy({ top: Math.max(el.clientHeight * 0.72, 160), behavior: prefersReducedMotion() ? "auto" : "smooth" });
	};

	const noteTools = (
		<>
			{fieldDictation && <DictationMicButton dictation={fieldDictation} size="sm" testId="question-field-mic" />}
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
	);

	const framingLine =
		toolName === "probe"
			? VOICE.framing.probe
			: toolName === "recall"
				? VOICE.framing.recall
				: kind === "quiz"
					? qd.questionType === "predict" ? VOICE.framing.predict : VOICE.framing.check
					: kind === "explain"
						? VOICE.framing.explain
						: VOICE.framing.ask;

	const cleanQuestionAriaLabel = useMemo(
		() =>
			qd.question
				.replace(/\$\$([\s\S]*?)\$\$/g, "$1")
				.replace(/\$([^$\n]+?)\$/g, "$1")
				.replace(/[*_`~]/g, "")
				.replace(/\s+/g, " ")
				.trim() || "Question choices",
		[qd.question],
	);

	return (
		<div ref={rootRef} data-testid="question-dock" className="rounded-[14px] bg-[var(--board-raised)] text-[var(--chalk)]">
			<div className={cn("relative", hasScrollable && "border-b border-[var(--line)]/60")}>
				<div
					ref={scrollAreaRef}
					onScroll={syncScrollCue}
					data-dock-scroll-area=""
					data-session-find-root=""
					className="max-h-[min(var(--dock-max-h,74dvh),74dvh)] overflow-y-auto overscroll-contain px-5 pb-2.5 pt-3.5 sm:px-6 sm:pt-4"
				>
					<QuestionDockPromptAndOptions
						toolCallId={toolCallId}
						kind={kind}
						qd={qd}
						framingLine={framingLine}
						cleanQuestionAriaLabel={cleanQuestionAriaLabel}
						sel={sel}
						kbdIdx={kbdIdx}
						optionCount={optionCount}
						other={other}
						otherInputRef={otherInputRef}
						otherDictation={otherDictation}
						onTuck={onTuck}
						onToggleOption={toggle}
						onSelectOther={selectOther}
						onOtherChange={(value) => {
							otherDictation?.clearOutcome?.();
							otherTextRef.current = value;
							setOther(value);
							setSel((prev) => (prev.otherSelected ? prev : toggleOther(selectMode, prev)));
						}}
						onOtherEscape={() => setKbdIdx(optionCount)}
						onSubmit={submit}
						onPasteFiles={onPasteFiles}
					/>
				</div>
				{hasMoreBelow && (
					<>
						<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-[var(--board-raised)] via-[var(--board-raised)]/85 to-transparent" />
						<div className="pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center">
							<button
								type="button"
								data-testid="dock-scroll-cue"
								onClick={scrollForChoices}
								className="pointer-events-auto inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board-raised)]/95 px-2.5 py-1 font-ui text-xs font-medium text-[var(--chalk-soft)] shadow-sm transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--chalk)]"
							>
								<span>{qd.mode !== "text" ? "Scroll for choices" : "More below"}</span>
								<ChevronDownIcon aria-hidden="true" className="size-3.5" />
							</button>
						</div>
					</>
				)}
			</div>

			<QuestionDockAnswerFooter
				kind={kind}
				qd={qd}
				sel={sel}
				confIdx={confIdx}
				optionCount={optionCount}
				kbdIdx={kbdIdx}
				text={text}
				thinking={thinking}
				answerInputRef={answerInputRef}
				thinkingRef={thinkingRef}
				fieldDictation={fieldDictation}
				controller={controller}
				noteTools={noteTools}
				stagedAttachments={stagedAttachments}
				pluginAttachments={getAttachments?.(qd) ?? []}
				attachmentNotice={attachmentNotice}
				attachmentNoticeSeq={attachmentNoticeSeq}
				attachmentHighlightedId={attachmentHighlightedId}
				attachmentAnnouncement={attachmentAnnouncement}
				onRemoveStagedAttachment={onRemoveStagedAttachment}
				onPreviewStagedAttachment={onPreviewStagedAttachment}
				onAnnotateStagedAttachment={onAnnotateStagedAttachment}
				onDismissAttachmentNotice={onDismissAttachmentNotice}
				onPasteFiles={resolvedOnPasteFiles}
				onTextChange={(value) => {
					fieldDictation?.clearOutcome?.();
					answerTextRef.current = value;
					setText(value);
				}}
				onThinkingChange={(value) => {
					fieldDictation?.clearOutcome?.();
					thinkingTextRef.current = value;
					setThinking(value);
				}}
				onNoteFocusChange={setNoteFocused}
				onConfidenceChange={setConfIdx}
				onToggleDontKnow={() =>
					setSel((prev) => ({ ...prev, selected: new Set(), otherSelected: false, dontKnow: !prev.dontKnow }))
				}
				onDismiss={onDismiss}
				onEscape={onEscape}
				onSubmit={submit}
				canSubmit={canSubmit}
				compactionRunning={compactionRunning}
				attachmentsBusy={attachmentsBusy}
				preparing={preparing}
			/>
		</div>
	);
}
