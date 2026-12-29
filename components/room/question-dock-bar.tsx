"use client";

import { ChevronRightIcon, ChevronUpIcon, PlayIcon } from "lucide-react";
import { Kbd } from "@/components/ui/kbd";
import { QuestionPreview } from "@/components/question-preview";
import { cn } from "@/lib/utils";

/**
 * The collapsed question dock strip. Two species:
 *  - "collapsed": active prompt tucked upward-expandable bar (kind label + 1-line
 *    preview + optional --ink draft dot + Answer/Resume ↑).
 *  - "reveal": teach-check invitation ("Check your understanding").
 */
export function QuestionDockBar({
	toolName,
	question,
	onExpand,
	variant = "collapsed",
	hasDraft = false,
	actionLabel,
	citationAdded = false,
	label,
	toolLabel,
}: {
	toolName: "quiz" | "ask_user_question" | "explain";
	question: string;
	onExpand: () => void;
	variant?: "collapsed" | "reveal";
	hasDraft?: boolean;
	actionLabel?: string;
	citationAdded?: boolean;
	label?: string;
	toolLabel?: string;
}) {
	if (variant === "reveal") {
		return (
			<button
				type="button"
				data-testid="teach-check-reveal"
				onClick={onExpand}
				className={cn(
					"flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]",
					citationAdded && "lh-step-arrival bg-[var(--ink-wash)]/50",
				)}
			>
				<span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--ink-wash)] text-[var(--ink)]">
					<PlayIcon aria-hidden="true" className="size-3.5" />
				</span>
				<span className="min-w-0 flex-1">
					<span className="block text-sm font-medium">Check your understanding</span>
					<span className="block text-xs text-[var(--dust)]">
						<QuestionPreview>{question}</QuestionPreview>
					</span>
				</span>
				{citationAdded && (
					<span
						role="status"
						data-testid="dock-citation-added"
						className="shrink-0 rounded-full border border-[var(--ink)]/35 bg-[var(--ink-wash)] px-2 py-0.5 font-ui text-[length:var(--lh-ui-micro)] font-medium text-[var(--ink)]"
					>
						Citation added
					</span>
				)}
				<span className="flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--ink)]">
					Open <ChevronRightIcon aria-hidden="true" className="size-3.5" />
				</span>
			</button>
		);
	}
	return (
		<button
			type="button"
			data-testid="question-dock-bar"
			onClick={onExpand}
			className={cn(
				"flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]",
				citationAdded && "lh-step-arrival bg-[var(--ink-wash)]/50",
			)}
		>
			<span className="shrink-0 text-xs font-medium text-[var(--dust)]">
				{label ??
					toolLabel ??
					(toolName === "quiz" ? "Check" : toolName === "explain" ? "Explain" : "Question")}
			</span>
			<span className="min-w-0 flex-1 text-[var(--dust)]">
				<QuestionPreview>{question}</QuestionPreview>
			</span>
			{citationAdded && (
				<span
					role="status"
					data-testid="dock-citation-added"
					className="shrink-0 rounded-full border border-[var(--ink)]/35 bg-[var(--ink-wash)] px-2 py-0.5 font-ui text-[length:var(--lh-ui-micro)] font-medium text-[var(--ink)]"
				>
					Citation added
				</span>
			)}
			<span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--chalk)]">
				{hasDraft && (
					<span
						data-testid="dock-draft-dot"
						aria-hidden="true"
						className="size-1.5 rounded-full bg-[var(--ink)]"
					/>
				)}
				<span>{hasDraft ? "Resume" : (actionLabel ?? "Answer")}</span>
				{!hasDraft && actionLabel && <Kbd className="hidden sm:inline-flex">Enter</Kbd>}
				<ChevronUpIcon aria-hidden="true" className="size-3.5" />
			</span>
		</button>
	);
}
