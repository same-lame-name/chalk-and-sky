"use client";

/**
 * LETTERED OPTIONS (REVAMP-SPEC §3.4, F2; mock `.opts` / `.opt`). Options
 * are lines on the board, not boxes: a serif-italic letter (a, b, c…) in
 * dust, the option in chalk, a 5% chalk wash on hover. The chosen line
 * turns ink and gets the hand-drawn ink ring. After marking, a TeacherMark
 * can sit at the row's end (`trailing`).
 *
 * Presentational and controlled: the caller owns selection, keyboard
 * walking and submission (question-dock's state machine stays the source of
 * truth). `kbdRow` is forwarded as data-kbdrow so existing keyboard code
 * that queries rows keeps working.
 */

import type { ReactNode } from "react";
import { InkRing } from "@/components/teacher-mark";
import { cn } from "@/lib/utils";

export const optionLetter = (i: number) => String.fromCharCode(97 + (i % 26));

export function OptionRow({
	letter,
	selected,
	onSelect,
	children,
	role = "radio",
	kbdRow,
	walked = false,
	trailing,
	disabled = false,
	dashed = false,
	className,
	as = "button",
}: {
	letter?: string;
	selected: boolean;
	onSelect?: () => void;
	children: ReactNode;
	role?: "radio" | "checkbox";
	kbdRow?: number;
	/** The keyboard-walked row (not yet chosen): a faint wash. */
	walked?: boolean;
	/** A mark or note at the end of the line (after grading). */
	trailing?: ReactNode;
	disabled?: boolean;
	/** The deliberate non-answer / free "other" row. */
	dashed?: boolean;
	className?: string;
	/** "div" when the row hosts its own input (an "Other…" field). */
	as?: "button" | "div";
}) {
	const Tag = as;
	return (
		<InkRing on={selected}>
			<Tag
				{...(as === "button" ? { type: "button" as const, disabled } : {})}
				role={role}
				aria-checked={selected}
				data-kbdrow={kbdRow}
				data-option-row=""
				data-selected={selected || undefined}
				onClick={disabled ? undefined : onSelect}
				className={cn(
					"relative flex min-h-12 w-full cursor-pointer items-baseline gap-3 rounded-[10px] border px-3.5 py-[10px] text-left lh-option text-[var(--chalk)] outline-none transition-colors",
					selected
						? "border-transparent bg-[var(--ink-wash)]/30 text-[var(--ink)]"
						: "border-[var(--line)]/65 bg-[var(--board)]/45 hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,var(--board))]",
					walked && !selected && "border-[var(--line-strong)] bg-[color-mix(in_oklab,var(--chalk)_5%,var(--board))]",
					dashed && "text-[var(--dust)]",
					disabled && "cursor-default hover:border-[var(--line)]/65 hover:bg-[var(--board)]/45",
					className,
				)}
			>
				{letter !== undefined && (
					<span
						aria-hidden="true"
						data-option-keycap=""
						className={cn(
							"inline-flex size-6 flex-none items-center justify-center self-center rounded-md border font-mono text-xs font-medium transition-colors",
							selected
								? "border-[var(--ink)]/50 bg-[var(--ink-wash)] text-[var(--ink)]"
								: "border-[var(--line)] bg-[var(--board-raised)] text-[var(--dust)]",
						)}
					>
						{letter}
					</span>
				)}
				<span className="min-w-0 flex-1">{children}</span>
				{trailing && <span className="flex shrink-0 items-center self-center pr-3">{trailing}</span>}
			</Tag>
		</InkRing>
	);
}

export function OptionList({
	children,
	multi = false,
	label,
	className,
}: {
	children: ReactNode;
	multi?: boolean;
	/** Accessible name of the group (usually the prompt's id via aria-labelledby is better). */
	label?: string;
	className?: string;
}) {
	return (
		<div role={multi ? "group" : "radiogroup"} aria-label={label} data-option-list="" className={cn("flex flex-col gap-1.5", className)}>
			{children}
		</div>
	);
}
