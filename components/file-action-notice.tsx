"use client";

import { AlertCircleIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shared classroom attachment notice with a calm `--miss` flash on arrival. */
export function FileActionNotice({
	message,
	seq,
	onDismiss,
	testId,
	floating = false,
	className,
}: {
	message: string;
	seq?: number;
	onDismiss?: () => void;
	testId?: string;
	floating?: boolean;
	className?: string;
}) {
	return (
		<div
			role="status"
			aria-live="assertive"
			aria-atomic="true"
			data-testid={testId}
			data-notice-seq={seq}
			className={cn(
				"lh-notice-arrive flex items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--miss)_45%,var(--line))] bg-[color-mix(in_oklab,var(--miss)_10%,var(--board-raised))] font-ui text-xs text-[var(--chalk)]",
				floating
					? "max-w-[min(92vw,30rem)] px-3.5 py-2 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.55)]"
					: "justify-between px-2.5 py-1.5",
				className,
			)}
		>
			<AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--miss)]" />
			<span className="min-w-0 flex-1 break-words leading-snug">{message}</span>
			{onDismiss && (
				<button
					type="button"
					aria-label="Dismiss attachment notice"
					onClick={onDismiss}
					className="shrink-0 cursor-pointer rounded-md p-0.5 text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--miss)_16%,transparent)] hover:text-[var(--chalk)]"
				>
					<XIcon aria-hidden="true" className="size-3" />
				</button>
			)}
		</div>
	);
}
