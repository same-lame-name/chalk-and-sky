"use client";

/**
 * THE BOARD HEADER (REVAMP-SPEC §3.4, F3; mock teaching-board.png). The
 * lesson title chalked top-left in Source Serif 4 600 at 28px with a
 * hand-drawn underline, and under it one dust line of facts the record
 * really has: the phase and how long the lesson has run. The tools sit at
 * the right of the header (chat.tsx places them). Title editing (rename)
 * stays in chat.tsx; this component only frames it.
 */

import type { ReactNode } from "react";
import { TitleUnderline } from "@/components/teacher-mark";

/** Title type: shared by the title button and the rename input. */
export const BOARD_TITLE = "min-w-0 lh-title text-[var(--chalk)]";

/** "40 minutes in" / "2 hours in" for a lesson started today; "started 12 Oct" otherwise. Null without a start. */
export function lessonElapsed(startedAt: number | undefined, now = Date.now()): string | null {
	if (!startedAt || !Number.isFinite(startedAt)) return null;
	const min = Math.max(0, Math.round((now - startedAt) / 60_000));
	if (min < 1) return "just started";
	if (min < 60) return `${min} ${min === 1 ? "minute" : "minutes"} in`;
	const h = Math.round(min / 60);
	if (h < 12) return `${h} ${h === 1 ? "hour" : "hours"} in`;
	return `started ${new Date(startedAt).toLocaleDateString("en-US", { day: "numeric", month: "short" })}`;
}

export function BoardTitleBlock({
	title,
	phase,
	startedAt,
	breadcrumb,
	subtitleExtra,
}: {
	title: ReactNode;
	phase?: ReactNode;
	startedAt?: number;
	breadcrumb?: ReactNode;
	/** Optional composable link or cue rendered inline on the subtitle spine below `<TitleUnderline />`. */
	subtitleExtra?: ReactNode;
}) {
	const elapsed = lessonElapsed(startedAt);
	const hasSubtitle = Boolean(phase || elapsed || subtitleExtra);
	return (
		<div data-board-title="" className="flex min-w-[140px] max-w-full flex-1 flex-col items-start overflow-hidden max-sm:min-w-[calc(100%-3.5rem)]">
			{breadcrumb ? (
				<div data-board-breadcrumb="" className="lh-no-drag mb-1 max-w-full">
					{breadcrumb}
				</div>
			) : null}
			<div className="relative inline-grid max-w-full pb-3">
				<h1 className="m-0 min-w-0 max-w-full">{title}</h1>
				<TitleUnderline className="absolute inset-x-0 bottom-0 h-2.5" />
			</div>
			{hasSubtitle ? (
				<p data-board-when="" className="lh-no-drag mt-1.5 flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 font-ui text-xs text-[var(--dust)]">
					{phase}
					{phase && elapsed ? <span aria-hidden className="shrink-0">·</span> : null}
					{elapsed ? <span suppressHydrationWarning className="shrink-0 whitespace-nowrap">{elapsed}</span> : null}
					{(phase || elapsed) && subtitleExtra ? <span aria-hidden className="shrink-0">·</span> : null}
					{subtitleExtra}
				</p>
			) : null}
		</div>
	);
}
