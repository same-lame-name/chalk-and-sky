"use client";

/**
 * THE TEACHER'S MARKS (REVAMP-SPEC §3.3, F2). The only ornament on the
 * board: drawn strokes, not icons. Every mark carries a word for screen
 * readers, and optionally a visible word; colour helps, it never carries
 * the meaning alone. Path data lives in teacher-mark-paths.ts.
 *
 *   <TeacherMark kind="tick" word="Right" />
 *   <TeacherMark kind="not-yet" />                     (sr: "Not yet")
 *   <CautionUnderline>This runs something.</CautionUnderline>
 *   <InkRing>…an option…</InkRing>                      (wraps a chosen row)
 *   <TitleUnderline />                                   (under a lesson title)
 *   <TeacherMark kind="plan-current" />                  (plan-visited / plan-upcoming)
 */

import { useId, type ReactNode } from "react";
import { CHALKY_FILTER, MARK_PATHS, type MarkPath } from "@/components/teacher-mark-paths";
import { cn } from "@/lib/utils";

export type MarkKind = "tick" | "not-yet" | "look-here" | "set-aside" | "plan-established" | "plan-visited" | "plan-current" | "plan-upcoming";

const MARK: Record<MarkKind, { color: string; sr: string }> = {
	tick: { color: "var(--tick)", sr: "Right" },
	"not-yet": { color: "var(--miss)", sr: "Not yet" },
	"look-here": { color: "var(--tick)", sr: "Look here" },
	"set-aside": { color: "var(--caution)", sr: "Set aside" },
	"plan-established": { color: "var(--dust)", sr: "Pre-known foundation" },
	"plan-visited": { color: "var(--chalk-soft)", sr: "We checked this step" },
	"plan-current": { color: "var(--ink)", sr: "You are here" },
	"plan-upcoming": { color: "var(--dust)", sr: "Still ahead" },
};

/** One stroke drawing. `chalky` passes it through the mock's chalk filter.
 *  When `animate` is true (live newly-settled verdict), strokes draw in cleanly
 *  over 180ms (`lh-mark-draw`, opacity-only under Reduce Motion). */
function Strokes({
	mark,
	chalky = true,
	animate = false,
	className,
	width = 2,
}: {
	mark: MarkPath;
	chalky?: boolean;
	animate?: boolean;
	className?: string;
	width?: number;
}) {
	const id = useId().replace(/[^a-zA-Z0-9-]/g, "");
	const filter = chalky ? `url(#chalky-${id})` : undefined;
	return (
		<svg
			aria-hidden
			viewBox={mark.viewBox}
			preserveAspectRatio={mark.stretch ? "none" : undefined}
			className={cn("overflow-visible", animate && "lh-mark-draw", className)}
			data-mark-svg=""
		>
			{chalky && (
				<defs>
					<filter id={`chalky-${id}`} x="-5%" y="-20%" width="110%" height="140%">
						<feTurbulence type="fractalNoise" baseFrequency={CHALKY_FILTER.baseFrequency} numOctaves={CHALKY_FILTER.numOctaves} result="n" />
						<feDisplacementMap in="SourceGraphic" in2="n" scale={CHALKY_FILTER.scale} />
					</filter>
				</defs>
			)}
			<g filter={filter}>
				{mark.paths.map((d) => (
					<path
						key={d}
						d={d}
						pathLength={animate ? 1 : undefined}
						fill="none"
						stroke="currentColor"
						strokeWidth={width}
						strokeLinecap="round"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				))}
			</g>
		</svg>
	);
}

/**
 * A mark with its meaning. `word` shows the word beside the mark (e.g.
 * "Right"); without it the word is screen-reader only. `srText` overrides
 * the spoken text ("Marked not yet. The answer was b.").
 */
export function TeacherMark({
	kind,
	word,
	srText,
	className,
	size = "md",
	animate = false,
}: {
	kind: MarkKind;
	word?: ReactNode;
	srText?: string;
	className?: string;
	size?: "sm" | "md" | "lg";
	/** Draw-in chalk stroke on live newly-settled answers (false on historical loads). */
	animate?: boolean;
}) {
	const m = MARK[kind];
	const box = size === "sm" ? "size-4" : size === "lg" ? "size-[22px]" : "size-[18px]";
	let drawing: ReactNode;
	if (kind === "plan-established") {
		drawing = (
			<span aria-hidden className={cn("flex items-center justify-center", box)}>
				<svg viewBox="0 0 12 12" className="size-3 overflow-visible">
					<path
						d="M 2.2 6.4 L 4.8 9 L 9.8 3.2"
						fill="none"
						stroke="currentColor"
						strokeWidth={1.8}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			</span>
		);
	} else if (kind === "plan-visited") {
		drawing = <span aria-hidden className={cn("flex items-center justify-center", box)}><span className="size-2 rounded-full bg-current" /></span>;
	} else if (kind === "plan-upcoming") {
		drawing = <span aria-hidden className={cn("flex items-center justify-center", box)}><span className="size-2 rounded-full border-[1.5px] border-current" /></span>;
	} else if (kind === "plan-current") {
		drawing = (
			<span aria-hidden className={cn("relative flex items-center justify-center", box)}>
				<Strokes mark={MARK_PATHS.planCurrent} className="absolute inset-0 size-full" width={1.8} />
				<span className="size-[6px] rounded-full bg-current" />
			</span>
		);
	} else {
		const path =
			kind === "tick"
				? MARK_PATHS.tick
				: kind === "not-yet"
					? MARK_PATHS.notYet
					: kind === "look-here"
						? MARK_PATHS.lookHere
						: MARK_PATHS.setAside;
		drawing = <Strokes mark={path} animate={animate} className={box} />;
	}
	return (
		<span data-teacher-mark={kind} className={cn("inline-flex shrink-0 items-center gap-1.5", className)} style={{ color: m.color }}>
			{drawing}
			{word ? <span className="font-ui font-semibold">{word}</span> : null}
			{srText ? <span className="sr-only">{srText}</span> : !word ? <span className="sr-only">{m.sr}</span> : null}
		</span>
	);
}

/** "Careful here": the words with a wavy caution underline drawn beneath. */
export function CautionUnderline({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<span data-teacher-mark="caution" className={cn("relative inline-block pb-1.5", className)}>
			{children}
			<span aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-0.5 h-2 text-[var(--caution)]">
				<Strokes mark={MARK_PATHS.caution} className="size-full" />
			</span>
			<span className="sr-only"> (careful here)</span>
		</span>
	);
}

/**
 * The ink ring around a chosen option. Wrap the option's content; the ring
 * is drawn around the whole box (as `.opt .ring` in the mock: 6px outside,
 * slightly rotated) and never intercepts the pointer.
 */
export function InkRing({ on, children, className }: { on: boolean; children: ReactNode; className?: string }) {
	return (
		<span className={cn("relative block", on && "z-10", className)}>
			{children}
			{on && (
				<span
					aria-hidden
					data-ink-ring=""
					className="pointer-events-none absolute -left-1.5 -top-1.5 z-10 h-[calc(100%+12px)] w-[calc(100%+4px)] -rotate-[0.7deg] text-[var(--ink)]"
				>
					<Strokes mark={MARK_PATHS.inkRing} className="size-full" width={2.2} />
				</span>
			)}
		</span>
	);
}

/** The hand-drawn chalk underline under a lesson title. */
export function TitleUnderline({ className }: { className?: string }) {
	return (
		<span aria-hidden className={cn("pointer-events-none block h-3 w-full text-[var(--chalk-soft)]", className)}>
			<Strokes mark={MARK_PATHS.titleUnderline} className="size-full" width={2.4} />
		</span>
	);
}
