"use client";

import type { ReactNode, RefObject } from "react";
import { SkipForwardIcon } from "lucide-react";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import type { Dictation } from "@/components/dictation";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { AttachmentTray } from "@/components/attachment-tray";
import { ChalkConfidenceScale } from "@/components/confidence-rail";
import { QuestionNoteInput } from "@/components/room/question-note-input";
import { cn } from "@/lib/utils";
import {
	CONFIDENCE_STOPS,
	type DockSelection,
	type PluginPendingAttachment,
	type QuestionData,
	type QuestionKind,
	type StagedAttachment,
} from "@/src/core";

export interface QuestionDockAnswerFooterProps {
	kind: QuestionKind;
	qd: QuestionData;
	sel: DockSelection;
	confIdx: number;
	optionCount: number;
	kbdIdx: number | null;
	text: string;
	thinking: string;
	answerInputRef: RefObject<HTMLDivElement | null>;
	thinkingRef: RefObject<HTMLDivElement | null>;
	fieldDictation?: Dictation;
	controller: InteractionLayersController | null;
	noteTools: ReactNode;
	stagedAttachments?: readonly StagedAttachment[];
	pluginAttachments: readonly PluginPendingAttachment[];
	attachmentNotice?: string;
	attachmentNoticeSeq?: number;
	attachmentHighlightedId?: string | null;
	attachmentAnnouncement?: string;
	onRemoveStagedAttachment?: (id: string) => void;
	onPreviewStagedAttachment?: (item: StagedAttachment) => void;
	onAnnotateStagedAttachment?: (item: StagedAttachment) => void;
	onDismissAttachmentNotice?: () => void;
	onPasteFiles?: (files: File[]) => void;
	onTextChange: (value: string) => void;
	onThinkingChange: (value: string) => void;
	onNoteFocusChange: (focused: boolean) => void;
	onConfidenceChange: (index: number) => void;
	onToggleDontKnow: () => void;
	onDismiss?: () => void;
	onEscape?: () => void;
	onSubmit: () => void;
	canSubmit: boolean;
	compactionRunning: boolean;
	attachmentsBusy: boolean;
	preparing?: boolean;
}

/**
 * Bottom form footer of `QuestionDockForm`: student answer / thinking note input,
 * confidence scale disclosure, `<AttachmentTray>`, and Not-sure / Skip / Submit actions.
 */
export function QuestionDockAnswerFooter({
	kind,
	qd,
	sel,
	confIdx,
	optionCount,
	kbdIdx,
	text,
	thinking,
	answerInputRef,
	thinkingRef,
	fieldDictation,
	controller,
	noteTools,
	stagedAttachments,
	pluginAttachments,
	attachmentNotice,
	attachmentNoticeSeq,
	attachmentHighlightedId,
	attachmentAnnouncement,
	onRemoveStagedAttachment,
	onPreviewStagedAttachment,
	onAnnotateStagedAttachment,
	onDismissAttachmentNotice,
	onPasteFiles,
	onTextChange,
	onThinkingChange,
	onNoteFocusChange,
	onConfidenceChange,
	onToggleDontKnow,
	onDismiss,
	onEscape,
	onSubmit,
	canSubmit,
	compactionRunning,
	attachmentsBusy,
	preparing,
}: QuestionDockAnswerFooterProps) {
	const submitDisabled = !canSubmit || compactionRunning || preparing || attachmentsBusy;

	return (
		<form
			className="space-y-2 px-5 pb-3.5 pt-2 sm:px-6 sm:pb-3.5"
			onSubmit={(e) => {
				e.preventDefault();
				onSubmit();
			}}
		>
			<QuestionNoteInput
				testId={qd.mode === "text" ? "answer-field" : "thinking-field"}
				inputRef={qd.mode === "text" ? answerInputRef : thinkingRef}
				value={qd.mode === "text" ? text : thinking}
				placeholder={qd.mode === "text" ? VOICE.placeholders.questionAnswer : VOICE.placeholders.questionNote}
				dictation={fieldDictation}
				trailingTools={noteTools}
				inputClassName={qd.mode === "text" ? "max-h-60 min-h-8" : undefined}
				onFocusChange={onNoteFocusChange}
				onPasteFiles={onPasteFiles}
				onValueChange={qd.mode === "text" ? onTextChange : onThinkingChange}
				onKeyDown={(e) => {
					if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
					if (e.key === "Escape" && onEscape) {
						e.preventDefault();
						e.stopPropagation();
						controller?.claimEscape(e);
						onEscape();
						return;
					}
					if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						onSubmit();
					}
				}}
			/>

			{kind === "quiz" && (
				<div data-testid="confidence-track" className="pt-0.5">
					<ChalkConfidenceScale
						value={CONFIDENCE_STOPS[confIdx]!}
						interactive
						disabled={sel.dontKnow || (sel.selected.size === 0 && !sel.otherSelected)}
						sliderTestId="confidence-slider"
						valueTestId="confidence-value"
						onChange={(pct) => {
							const idx = CONFIDENCE_STOPS.indexOf(pct);
							if (idx >= 0) onConfidenceChange(idx);
						}}
					/>
				</div>
			)}

			<AttachmentTray
				stagedItems={stagedAttachments}
				pluginAttachments={pluginAttachments}
				notice={attachmentNotice}
				noticeSeq={attachmentNoticeSeq}
				highlightedId={attachmentHighlightedId}
				announcement={attachmentAnnouncement}
				onRemoveStaged={onRemoveStagedAttachment}
				onPreview={onPreviewStagedAttachment}
				onAnnotate={onAnnotateStagedAttachment}
				onDismissNotice={onDismissAttachmentNotice}
				returnFocusRef={qd.mode === "text" ? answerInputRef : thinkingRef}
			/>

			<div className="flex flex-wrap items-center gap-2 pt-1 sm:flex-nowrap sm:gap-3">
				{kind === "quiz" && (
					<Button
						type="button"
						variant="quiet"
						size="board"
						data-kbdrow={optionCount}
						aria-pressed={sel.dontKnow}
						onClick={onToggleDontKnow}
						className={cn(
							"whitespace-nowrap max-sm:px-3 max-sm:text-xs",
							sel.dontKnow && "border-[var(--ink)] bg-[var(--ink-wash)] text-[var(--ink)] hover:border-[var(--ink)] hover:text-[var(--ink)]",
							kbdIdx === optionCount && !sel.dontKnow && "bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)]",
						)}
					>
						{VOICE.question.notSure}
					</Button>
				)}
				{onDismiss && (
					<Button
						type="button"
						variant="quiet"
						size="board"
						data-testid="question-dismiss-button"
						disabled={compactionRunning || preparing}
						onClick={onDismiss}
						className="whitespace-nowrap border-[var(--line)]/80 font-medium text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)] max-sm:px-3 max-sm:text-xs"
					>
						<SkipForwardIcon aria-hidden="true" className="size-4 text-[var(--dust)]" />
						<span>Skip</span>
					</Button>
				)}
				{(compactionRunning || attachmentsBusy || preparing) && (
					<span role="status" className="truncate text-xs text-[var(--dust)]">
						{compactionRunning
							? "Gathering our notes…"
							: attachmentsBusy
								? "Preparing attachment…"
								: "Getting your answer ready…"}
					</span>
				)}
				<span className="flex-1" />
				<Button
					type="submit"
					disabled={submitDisabled}
					variant="ink"
					size="board"
					className="whitespace-nowrap max-sm:px-3.5 max-sm:text-xs"
				>
					{VOICE.question.handBack}
					{!submitDisabled && <Kbd className="max-sm:hidden">Enter</Kbd>}
				</Button>
			</div>
		</form>
	);
}
