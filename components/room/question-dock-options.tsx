"use client";

import type { RefObject } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Prompt } from "@/components/board/prompt";
import { OptionList, OptionRow, optionLetter } from "@/components/board/option-list";
import { InkRing } from "@/components/teacher-mark";
import { DictationMicButton, dictationFieldState, dictationSurfaceClass, type Dictation } from "@/components/dictation";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { PathInput } from "@/components/path-input";
import { ClassroomText } from "@/components/classroom-text";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import type { DockSelection, QuestionData } from "@/src/core";

export interface QuestionDockPromptAndOptionsProps {
	toolCallId: string;
	kind: "quiz" | "ask" | "explain";
	qd: QuestionData;
	framingLine: string;
	cleanQuestionAriaLabel: string;
	sel: DockSelection;
	kbdIdx: number | null;
	optionCount: number;
	other: string;
	otherInputRef: RefObject<HTMLDivElement | null>;
	otherDictation?: Dictation;
	onTuck?: () => void;
	onToggleOption: (idx: number) => void;
	onSelectOther: () => void;
	onOtherChange: (value: string) => void;
	onOtherEscape: () => void;
	onSubmit: () => void;
	onPasteFiles?: (files: File[]) => void;
}

/**
 * Pure presenter for the scrollable top half of the question dock:
 * optional context + Peek-at-board trigger + framing + focal prompt +
 * option rows (including the ask "Other…" inline input row).
 */
export function QuestionDockPromptAndOptions({
	toolCallId,
	kind,
	qd,
	framingLine,
	cleanQuestionAriaLabel,
	sel,
	kbdIdx,
	optionCount,
	other,
	otherInputRef,
	otherDictation,
	onTuck,
	onToggleOption,
	onSelectOther,
	onOtherChange,
	onOtherEscape,
	onSubmit,
	onPasteFiles,
}: QuestionDockPromptAndOptionsProps) {
	const controller = useOptionalInteractionLayers();

	const peekButton = onTuck ? (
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
	) : null;

	const framing = (
		<span data-testid="question-framing">
			{framingLine}
			{qd.mode === "multi-select" && ` · ${VOICE.framing.multi}`}
		</span>
	);

	return (
		<div>
			{qd.context ? (
				<>
					<div className="mb-3 flex items-start gap-2.5 border-b border-[var(--line)]/60 pb-3">
						<div data-testid="question-context" className="lh-prose min-w-0 flex-1 text-[length:var(--lh-size-side-prose)] leading-[1.6] text-[var(--chalk-soft)]">
							<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
								{qd.context}
							</ClassroomText>
						</div>
						{peekButton}
					</div>
					<Prompt id={`prompt-${toolCallId}`} className="min-w-0" framing={framing}>
						<ClassroomText className="text-[length:inherit]! font-[inherit]! leading-[inherit]! [&>*]:m-0">
							{qd.question}
						</ClassroomText>
					</Prompt>
				</>
			) : (
				<div className="flex items-start gap-2.5">
					<Prompt id={`prompt-${toolCallId}`} className="min-w-0 flex-1" framing={framing}>
						<ClassroomText className="text-[length:inherit]! font-[inherit]! leading-[inherit]! [&>*]:m-0">
							{qd.question}
						</ClassroomText>
					</Prompt>
					{peekButton}
				</div>
			)}

			{qd.mode !== "text" && (
				<OptionList multi={qd.mode === "multi-select"} label={cleanQuestionAriaLabel} className="mt-2.5">
					{qd.options.map((opt, i) => {
						const isSel = sel.selected.has(i);
						return (
							<OptionRow
								key={opt.value}
								letter={optionLetter(i)}
								selected={isSel}
								role={qd.mode === "multi-select" ? "checkbox" : "radio"}
								kbdRow={i}
								walked={i === kbdIdx && !isSel}
								onSelect={() => onToggleOption(i)}
							>
								<ClassroomText className="inline size-auto font-[inherit]! text-[length:inherit]! leading-[inherit]! text-inherit [&>*]:m-0 [&>*]:inline">
									{opt.label}
								</ClassroomText>
								{kind !== "quiz" && opt.description && (
									<ClassroomText className="lh-aside mt-0.5 block not-italic text-xs! leading-normal! text-[var(--dust)]">
										{opt.description}
									</ClassroomText>
								)}
							</OptionRow>
						);
					})}

					{kind === "ask" && (
						<InkRing on={sel.otherSelected}>
							<div
								role={qd.mode === "multi-select" ? "checkbox" : "radio"}
								aria-checked={sel.otherSelected}
								data-testid="other-option"
								data-dictation-state={dictationFieldState(otherDictation)}
								data-kbdrow={optionCount}
								onClick={onSelectOther}
								className={cn(
									"relative flex min-h-12 w-full cursor-pointer items-baseline gap-3 rounded-[10px] border px-3.5 py-[10px] text-left lh-option text-[var(--chalk)] outline-none transition-colors",
									sel.otherSelected
										? "border-transparent bg-[var(--ink-wash)]/30 text-[var(--ink)]"
										: "border-[var(--line)]/65 bg-[var(--board)]/45 hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,var(--board))]",
									kbdIdx === optionCount && !sel.otherSelected && "border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--chalk)_5%,var(--board))]",
									dictationSurfaceClass(otherDictation),
								)}
							>
								<span
									aria-hidden="true"
									data-option-keycap=""
									className={cn(
										"inline-flex size-6 flex-none items-center justify-center self-center rounded-md border font-mono text-xs font-medium transition-colors",
										sel.otherSelected
											? "border-[var(--ink)]/50 bg-[var(--ink-wash)] text-[var(--ink)]"
											: "border-[var(--line)] bg-[var(--board-raised)] text-[var(--dust)]",
									)}
								>
									{optionLetter(optionCount)}
								</span>
								<PathInput
									ref={otherInputRef}
									singleLine
									value={other}
									onPasteFiles={onPasteFiles}
									onValueChange={onOtherChange}
									onKeyDown={(e) => {
										if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
										if (e.key === "Escape") {
											controller?.claimEscape(e);
											e.preventDefault();
											e.stopPropagation();
											if (otherDictation?.active) {
												otherDictation.cancel();
												return;
											}
											e.currentTarget.blur();
											onOtherEscape();
										}
										if (e.key === "Enter") {
											e.preventDefault();
											onSubmit();
										}
									}}
									placeholder={VOICE.placeholders.questionOther}
									className="lh-input w-full min-w-0 flex-1 bg-transparent text-[length:var(--lh-size-option)] leading-[1.45] outline-none placeholder:text-[var(--dust-faint)]"
									onClick={(e) => e.stopPropagation()}
								/>
								{otherDictation && (
									<span className="self-center" onClick={(e) => e.stopPropagation()}>
										<DictationMicButton
											dictation={otherDictation}
											size="compact"
											testId="question-other-mic"
										/>
									</span>
								)}
							</div>
						</InkRing>
					)}
				</OptionList>
			)}
		</div>
	);
}
