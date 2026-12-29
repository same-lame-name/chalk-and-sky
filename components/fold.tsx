"use client";

/**
 * THE FOLD (REVAMP-SPEC F2, teacher-at-work-and-on-board.md §3.3).
 *
 * One smooth, scroll-anchor-safe disclosure pattern for every settled board
 * card (AnsweredCard, ConcludeCard, ProbeDoneCard):
 * - Summary sits directly on the board canvas (no outer box, zero nested cards).
 * - Body interpolates height smoothly via CSS Grid `0fr <-> 1fr` (240ms open /
 *   180ms close, `cubic-bezier(0.16, 1, 0.3, 1)`), with `inert` when folded so
 *   Tab skips collapsed controls while DOM and find-in-page stay intact.
 * - `overflow-anchor: none` prevents historical auto-folds from yanking what
 *   the learner is reading below.
 * - `prefers-reduced-motion: reduce` swaps grid height immediately and fades
 *   opacity cleanly over 120ms linear.
 * - Folding is strictly event-driven (`foldWhen`), never overriding a manual
 *   user click (`touched.current = true`).
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { cn } from "@/lib/utils";

export function Fold({
	summary,
	openSummary,
	mark,
	hideMarkWhenOpen = false,
	trailing,
	children,
	defaultOpen = false,
	lazyBody = false,
	foldAfterMs,
	foldWhen,
	testId,
	className,
	bodyClassName,
}: {
	/** The one line: what happened, in the teacher's words. */
	summary: ReactNode;
	/** Optional condensed header shown while open so the body isn't duplicated verbatim. */
	openSummary?: ReactNode;
	/** A TeacherMark shown before the line. */
	mark?: ReactNode;
	/** Hide the outer mark while open when the expanded body itself carries the authoritative verdict mark. */
	hideMarkWhenOpen?: boolean;
	/** Optional compact `shrink-0` verdict/metadata pinned right before the chevron so it is never clipped. */
	trailing?: ReactNode;
	/** The full work, shown when open. */
	children: ReactNode;
	defaultOpen?: boolean;
	/** Defer mounting heavy folded body content (e.g. historical AnsweredCard
	 *  KaTeX trees) until the first time the learner expands it. */
	lazyBody?: boolean;
	/** Legacy showcase-only timer prop; production board cards use event-driven `foldWhen`. */
	foldAfterMs?: number;
	/** Event-driven fold signal (e.g. `isPastExchange`); ignored once manually toggled. */
	foldWhen?: boolean;
	testId?: string;
	className?: string;
	bodyClassName?: string;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const [hasOpened, setHasOpened] = useState(defaultOpen);
	const touched = useRef(false);

	useEffect(() => {
		if (open && !hasOpened) setHasOpened(true);
	}, [open, hasOpened]);

	useEffect(() => {
		if (!foldAfterMs || touched.current) return;
		const t = setTimeout(() => {
			if (!touched.current) setOpen(false);
		}, foldAfterMs);
		return () => clearTimeout(t);
	}, [foldAfterMs]);

	useEffect(() => {
		if (foldWhen && !touched.current) setOpen(false);
	}, [foldWhen]);

	const renderBody = !lazyBody || open || hasOpened;

	return (
		<div
			data-testid={testId}
			data-fold={open ? "open" : "folded"}
			className={cn("[overflow-anchor:none]", className)}
		>
			<button
				type="button"
				aria-expanded={open}
				data-fold-summary=""
				onClick={(e) => {
					blurAfterPointerClick(e);
					touched.current = true;
					setOpen((v) => {
						if (!v) setHasOpened(true);
						return !v;
					});
				}}
				className={cn(
					"group -mx-1.5 flex min-h-[var(--lh-activity-row-min-h)] w-[calc(100%+0.75rem)] touch-manipulation cursor-pointer gap-2.5 rounded-lg ps-1.5 pe-2 py-1.5 text-start lh-aside transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk-soft)]",
					open ? "items-start" : "items-center",
				)}
			>
				{mark && !(open && hideMarkWhenOpen) && <span className={cn("flex shrink-0", open && "mt-0.5")}>{mark}</span>}
				<span className={cn("min-w-0 flex-1", !open && "line-clamp-1")}>
					{open && openSummary !== undefined ? openSummary : summary}
				</span>
				{!open && trailing && (
					<span
						data-testid="fold-trailing-verdict"
						className="lh-data shrink-0 font-ui text-xs not-italic text-[var(--dust)]"
					>
						{trailing}
					</span>
				)}
				<ChevronRightIcon
					aria-hidden
					className={cn(
						"size-4 shrink-0 text-[var(--dust-faint)]",
						open && "mt-1",
						DISCLOSURE_CHEVRON_CLASS,
						open && "rotate-90",
					)}
				/>
			</button>
			<DisclosureMotion open={open} dataFoldBody className={bodyClassName}>
				{renderBody ? children : null}
			</DisclosureMotion>
		</div>
	);
}
