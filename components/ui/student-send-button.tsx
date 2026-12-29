"use client";

import * as React from "react";
import { CornerDownLeftIcon, SquareIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";

/**
 * Shared student submit / stop button for every learner writing surface
 * (main composer, Side Question, future plugins).
 *
 * State contract:
 *   - idle (no text/dictation, not busy): dull border, faint glyph, disabled
 *   - ready (canSend): solid `--ink` fill with `--on-ink` glyph
 *   - submitting (creating session / async handoff): `--ink` fill with BrailleSpinner, disabled
 *   - busy & !canSend: stop square in raised chalk/ink-wash
 */
export function StudentSendButton({
	canSend,
	busy,
	submitting = false,
	sendAriaLabel,
	stopAriaLabel = "Stop",
	type = "button",
	size = "md",
	onClick,
	className,
}: {
	canSend: boolean;
	busy: boolean;
	submitting?: boolean;
	sendAriaLabel: string;
	stopAriaLabel?: string;
	type?: "submit" | "button";
	size?: "md" | "sm";
	onClick?: () => void;
	className?: string;
}) {
	const isStop = !submitting && busy && !canSend;
	const state = submitting ? "submitting" : isStop ? "stop" : canSend ? "ready" : "idle";

	return (
		<button
			type={type}
			aria-label={isStop ? stopAriaLabel : sendAriaLabel}
			aria-busy={submitting || undefined}
			disabled={submitting || (!busy && !canSend)}
			data-student-send={state}
			onClick={onClick}
			className={cn(
				"flex shrink-0 items-center justify-center rounded-[10px] border transition-colors",
				size === "sm" ? "size-9" : "size-10",
				submitting
					? "cursor-wait border-transparent bg-[var(--ink)] text-[var(--on-ink)] opacity-90"
					: isStop
						? "cursor-pointer border-transparent bg-[var(--board-raised)] text-[var(--chalk)] hover:bg-[var(--ink-wash)]"
						: canSend
							? "cursor-pointer border-transparent bg-[var(--ink)] text-[var(--on-ink)] hover:opacity-90"
							: "cursor-default border-[color-mix(in_oklab,var(--chalk)_42%,var(--board))] bg-transparent text-[var(--dust-faint)]",
				className,
			)}
		>
			{submitting ? (
				<BrailleSpinner decorative className="text-sm text-[var(--on-ink)]" />
			) : isStop ? (
				<SquareIcon aria-hidden="true" className="size-4" />
			) : (
				<CornerDownLeftIcon aria-hidden="true" className="size-4" />
			)}
		</button>
	);
}
