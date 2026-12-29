"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "./motion";
import { MalformedQuestion } from "@/components/malformed-question";
import { QuestionDockBar } from "@/components/room/question-dock-bar";
import { QuestionDockForm, type QuestionDockProps } from "@/components/room/question-dock-form";
import { normalizeQuizType, parseAskInput, parseExplainInput, parseQuizInput } from "@/src/core";

export { QuestionDockBar, type QuestionDockProps };

/**
 * The question dock shell: parses model-authored question input, manages the
 * collapsed/reveal bar vs. mounted form fade morph, and delegates form state
 * to `QuestionDockForm`.
 */
export function QuestionDock({
	viewReader,
	toolName,
	toolCallId,
	input,
	expanded,
	reveal = false,
	onExpand,
	onTuck,
	onDismiss,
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
	attachmentsBusy,
	preparing,
	initialDraft,
	onSaveDraft,
	onEscape,
	phase = "probe",
	dictationClaim = true,
	dictation,
	compactionRunning = false,
	citationAdded = false,
	drawSlot,
	tuckedActionLabel,
	workingRef,
}: QuestionDockProps) {
	const [hasDraft, setHasDraft] = useState(() =>
		Boolean(
			initialDraft &&
				(initialDraft.selection.selected.size > 0 ||
					initialDraft.selection.dontKnow ||
					initialDraft.selection.otherSelected ||
					initialDraft.thinking.trim().length > 0 ||
					initialDraft.other.trim().length > 0 ||
					initialDraft.text.trim().length > 0),
		),
	);

	const canonical =
		toolName === "probe" ? "quiz" : toolName === "recall" ? "explain" : toolName;
	const toolLabel = toolName === "probe" ? "Probe" : toolName === "recall" ? "Recall" : undefined;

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

	const parsed = useMemo(
		() =>
			canonical === "quiz"
				? parseQuizInput(input)
				: canonical === "explain"
					? parseExplainInput(input)
					: parseAskInput(input),
		[canonical, input],
	);
	if (!parsed) {
		return <MalformedQuestion />;
	}
	return (
		<>
			{!expanded && (
				<QuestionDockBar
					toolName={canonical}
					question={parsed.question}
					onExpand={onExpand}
					variant={reveal ? "reveal" : "collapsed"}
					hasDraft={hasDraft}
					actionLabel={tuckedActionLabel}
					citationAdded={citationAdded}
					toolLabel={toolLabel}
					label={
						(canonical === "quiz" || canonical === "explain") &&
						normalizeQuizType((parsed as { type?: unknown }).type) === "predict"
							? "Prediction"
							: undefined
					}
				/>
			)}
			<div
				ref={formWrapRef}
				aria-hidden={!expanded || undefined}
				className={
					expanded
						? undefined
						: tuckingForm
							? "pointer-events-none absolute inset-x-0 top-0 overflow-hidden"
							: "invisible h-0 overflow-hidden"
				}
			>
				<QuestionDockForm
					viewReader={viewReader}
					toolName={toolName}
					toolCallId={toolCallId}
					input={parsed}
					phase={phase}
					active={expanded}
					onTuck={onTuck}
					onDismiss={onDismiss}
					onDraftChange={setHasDraft}
					onSubmit={onSubmit}
					onPrepareSubmission={onPrepareSubmission}
					hasPendingInput={hasPendingInput}
					getAttachments={getAttachments}
					stagedAttachments={stagedAttachments}
					attachmentNotice={attachmentNotice}
					attachmentNoticeSeq={attachmentNoticeSeq}
					attachmentHighlightedId={attachmentHighlightedId}
					attachmentAnnouncement={attachmentAnnouncement}
					onRemoveStagedAttachment={onRemoveStagedAttachment}
					onPreviewStagedAttachment={onPreviewStagedAttachment}
					onAnnotateStagedAttachment={onAnnotateStagedAttachment}
					onDismissAttachmentNotice={onDismissAttachmentNotice}
					onAttachFiles={onAttachFiles}
					onAttachFolder={onAttachFolder}
					onPasteFiles={onPasteFiles}
					attachmentsBusy={attachmentsBusy}
					drawSlot={drawSlot}
					preparing={preparing}
					initialDraft={initialDraft}
					onSaveDraft={onSaveDraft}
					onEscape={onEscape}
					workingRef={workingRef}
					dictationClaim={dictationClaim}
					dictation={dictation}
					compactionRunning={compactionRunning}
				/>
			</div>
		</>
	);
}
