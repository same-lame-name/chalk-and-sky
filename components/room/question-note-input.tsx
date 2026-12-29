"use client";

import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { dictationFieldState, dictationSurfaceClass, type Dictation } from "@/components/dictation";
import { PathInput } from "@/components/path-input";
import { cn } from "@/lib/utils";

export interface QuestionNoteInputProps {
	inputRef: RefObject<HTMLDivElement | null>;
	value: string;
	placeholder: string;
	testId?: string;
	dictation?: Dictation;
	trailingTools?: ReactNode;
	inputClassName?: string;
	/** Omit the top hairline when rendered flush at the top of a dock without an above header. */
	borderlessTop?: boolean;
	onValueChange: (value: string) => void;
	onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
	onPasteFiles?: (files: File[]) => void;
	onFocusChange?: (focused: boolean) => void;
}

/**
 * Shared hairline-integrated student note surface used across `QuestionDockAnswerFooter`,
 * `PracticeDock`, `PluginQuestionDock`, and `PluginProblemDock`. Integrates cleanly into
 * its dock card without a nested sunken box or duplicate left pencil icon while keeping
 * Student `--ink`, dictation ring parity, and bolted `[Mic] [Attach] [Draw]` tools.
 */
export function QuestionNoteInput({
	inputRef,
	value,
	placeholder,
	testId = "thinking-field",
	dictation,
	trailingTools,
	inputClassName,
	borderlessTop = false,
	onValueChange,
	onKeyDown,
	onPasteFiles,
	onFocusChange,
}: QuestionNoteInputProps) {
	return (
		<div
			data-testid={testId}
			data-dictation-state={dictationFieldState(dictation)}
			onFocusCapture={onFocusChange ? () => onFocusChange(true) : undefined}
			onBlurCapture={
				onFocusChange
					? (event) => {
							if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
								onFocusChange(false);
							}
						}
					: undefined
			}
			className={cn(
				"group/note flex items-end gap-2 py-1.5 transition-colors",
				!borderlessTop &&
					"border-t border-[var(--line)]/65 pt-2.5 focus-within:border-[color-mix(in_oklab,var(--ink)_48%,var(--line))]",
				dictation?.active && "rounded-xl bg-[var(--ink-wash)]/25 px-2.5",
				dictationSurfaceClass(dictation),
			)}
		>
			<PathInput
				ref={inputRef}
				value={value}
				onPasteFiles={onPasteFiles}
				onValueChange={onValueChange}
				onKeyDown={onKeyDown}
				placeholder={placeholder}
				className={cn(
					"field-sizing-content lh-student-input max-h-48 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-0 py-0.5 leading-[1.55] text-[var(--ink)] outline-none placeholder:text-[var(--dust)]",
					inputClassName,
				)}
			/>
			{trailingTools ? (
				<div className="flex shrink-0 items-center gap-1 self-end">
					{trailingTools}
				</div>
			) : null}
		</div>
	);
}
