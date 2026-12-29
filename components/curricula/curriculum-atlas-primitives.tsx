"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
	AlertCircleIcon,
	ArrowRightIcon,
	ArrowUpLeftIcon,
	ChevronRightIcon,
	GitForkIcon,
	MinusIcon,
	PencilIcon,
	PlusIcon,
	RotateCcwIcon,
	SparklesIcon,
} from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { DISCLOSURE_CHEVRON_CLASS } from "@/components/disclosure-motion";
import { prefersReducedMotion } from "@/components/motion";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	formatCurriculumProgressCount,
	isUnitCompletedStatus,
	isUnitRevisitDue,
	type AtlasPatchTag,
	type CurriculumSessionRole,
	type CurriculumUnit,
	type FolioChapter,
	type FolioStepItem,
	type StepLineage,
} from "@/src/core";

const MS_PER_DAY = 86_400_000;

/**
 * Single shared stage measure for BOTH Study Folio and Syllabus so switching
 * Path views in Settings preserves identical horizontal width and margins.
 */
export const CURRICULUM_STAGE_COLUMN = "mx-auto w-full max-w-[58rem] px-6 sm:px-10";

function foldedStorageKey(curriculumId: string): string {
	return `lh:curriculum-folded:${curriculumId}`;
}

export function readSavedFolded(curriculumId: string): Set<string> | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.localStorage.getItem(foldedStorageKey(curriculumId));
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return new Set(parsed.filter((v): v is string => typeof v === "string"));
		}
	} catch {
		// ignore storage errors
	}
	return null;
}

export function writeSavedFolded(curriculumId: string, set: ReadonlySet<string>): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(foldedStorageKey(curriculumId), JSON.stringify([...set]));
	} catch {
		// ignore storage errors
	}
}

/**
 * Scroll `el` smoothly to the vertical center of `scroller` ONLY — never calling
 * `el.scrollIntoView()`, which bubbles up to scroll `window` / outer `h-dvh` shells
 * and clips the TopBar & bottom edge on `?unit=` returns.
 */
export function scrollElementIntoScroller(
	scroller: HTMLElement | null,
	el: HTMLElement | null,
	options?: { onlyIfOutOfView?: boolean },
): void {
	if (!scroller || !el) return;
	const scRect = scroller.getBoundingClientRect();
	const elRect = el.getBoundingClientRect();
	if (options?.onlyIfOutOfView) {
		const outOfView = elRect.top < scRect.top + 32 || elRect.bottom > scRect.bottom - 32;
		if (!outOfView) return;
	}
	const targetTop =
		scroller.scrollTop + (elRect.top - scRect.top) - (scRect.height - elRect.height) / 2;
	scroller.scrollTo({
		top: Math.max(0, targetTop),
		behavior: prefersReducedMotion() ? "auto" : "smooth",
	});
}

export function formatRevisitTemporalCue(
	unit: Pick<CurriculumUnit, "revisitFlaggedReason" | "revisitDueAt">,
	spacedRevisitsEnabled: boolean,
	nowMs: number,
): string | null {
	if (unit.revisitFlaggedReason) return "Gap flagged";
	if (!spacedRevisitsEnabled || !unit.revisitDueAt) return null;
	const dueMs = Date.parse(unit.revisitDueAt);
	if (!Number.isFinite(dueMs) || dueMs > nowMs) return null;
	const overdueDays = Math.floor((nowMs - dueMs) / MS_PER_DAY);
	if (overdueDays <= 0) return "Revisit · due today";
	if (overdueDays === 1) return "Revisit · 1d overdue";
	if (overdueDays < 14) return `Revisit · ${overdueDays}d overdue`;
	const weeks = Math.floor(overdueDays / 7);
	return `Revisit · ${weeks}w overdue`;
}

export function isStepRevisitAlert(
	unit: CurriculumUnit,
	spacedRevisitsEnabled: boolean,
	nowMs: number,
): boolean {
	return isUnitRevisitDue(unit, spacedRevisitsEnabled, nowMs);
}

export type LineageRelation = "focused" | "prereq" | "unlock" | "ancestor" | "unrelated" | null;

export function resolveLineageRelation(
	unitId: string,
	lineage: StepLineage | null,
): LineageRelation {
	if (!lineage) return null;
	if (unitId === lineage.focusedId) return "focused";
	if (lineage.directPrereqIds.has(unitId)) return "prereq";
	if (lineage.directUnlockIds.has(unitId)) return "unlock";
	if (lineage.ancestorIds.has(unitId)) return "ancestor";
	return "unrelated";
}

export type BaselineTone = "solid" | "active" | "revisit" | "miss" | "dust" | "prereq" | "unlock";

export interface BaselineCue {
	readonly text: string;
	readonly tone: BaselineTone;
	readonly icon?: "prereq" | "unlock";
}

export function baselineToneColor(tone: BaselineTone): string {
	switch (tone) {
		case "solid":
			return "text-[var(--curr-solid,var(--tick))]";
		case "active":
			return "text-[var(--curr-active,var(--ink))]";
		case "revisit":
			return "text-[var(--curr-revisit,var(--caution))]";
		case "miss":
			return "text-[var(--miss)]";
		case "prereq":
			return "text-[var(--curr-prereq,var(--chalk-soft))]";
		case "unlock":
			return "text-[var(--curr-unlock,var(--ink))]";
		default:
			return "text-[var(--dust)]";
	}
}

export function resolveLineageCue(relation: LineageRelation): BaselineCue | null {
	if (relation === "prereq") return { text: "Builds on", tone: "prereq", icon: "prereq" };
	if (relation === "unlock") return { text: "Unlocks", tone: "unlock", icon: "unlock" };
	if (relation === "ancestor") return { text: "Earlier foundation", tone: "dust" };
	return null;
}

/**
 * Nimble, zero-overlap, exact-width opacity dissolve between resting status
 * (`Up next`, `Ready`, `In progress`, `Solid`) and lineage cues (`← Builds on`, `Unlocks →`).
 *
 * - Single in-flow span: exact text width at all times (zero ghost-width gap in Syllabus).
 * - Two-phase opacity dissolve: outgoing fades cleanly (`75ms`), swaps text, incoming glides
 *   in (`160ms` `cubic-bezier(0.16, 1, 0.3, 1)`). Zero vertical jump, zero text collision,
 *   zero clipping, and instant gentle swap under `motion-reduce`.
 */
export function SmoothBaselineCue({
	resting,
	lineage,
	align = "left",
}: {
	resting: BaselineCue | null;
	lineage: BaselineCue | null;
	align?: "left" | "right";
}) {
	const target = lineage ?? resting;
	const targetKey = target ? `${target.tone}:${target.text}` : "";
	const [shown, setShown] = useState<BaselineCue | null>(target);
	const [visible, setVisible] = useState<boolean>(target !== null);
	const shownKeyRef = useRef<string>(targetKey);
	const shownPresentRef = useRef<boolean>(target !== null);

	useEffect(() => {
		if (targetKey === shownKeyRef.current) {
			setVisible(target !== null);
			return;
		}
		if (prefersReducedMotion()) {
			shownKeyRef.current = targetKey;
			shownPresentRef.current = target !== null;
			setShown(target);
			setVisible(target !== null);
			return;
		}

		let raf = 0;
		let timer = 0;

		if (!shownPresentRef.current && target !== null) {
			// Appearing from empty baseline: mount hidden, glide in smoothly on next frame.
			shownKeyRef.current = targetKey;
			shownPresentRef.current = true;
			setShown(target);
			setVisible(false);
			raf = requestAnimationFrame(() => setVisible(true));
		} else {
			// Fade outgoing cleanly out in 75ms, swap, then glide incoming in (or clear to null).
			setVisible(false);
			timer = window.setTimeout(() => {
				shownKeyRef.current = targetKey;
				shownPresentRef.current = target !== null;
				setShown(target);
				if (target !== null) {
					raf = requestAnimationFrame(() => setVisible(true));
				}
			}, 75);
		}

		return () => {
			if (timer) window.clearTimeout(timer);
			if (raf) cancelAnimationFrame(raf);
		};
	}, [targetKey, target]);

	return (
		<span
			className={cn(
				"inline-flex min-h-[1.15rem] items-center gap-1 whitespace-nowrap font-ui text-xs font-medium leading-[1.15rem]",
				align === "right" ? "justify-end text-right" : "justify-start text-left",
				visible
					? "opacity-100 transition-opacity duration-[160ms] ease-[var(--lh-ease-arrive)] motion-reduce:duration-[var(--lh-dur-reduced)]"
					: "opacity-0 transition-opacity duration-[75ms] ease-[var(--lh-ease-exit)] motion-reduce:duration-[var(--lh-dur-reduced)]",
				shown ? baselineToneColor(shown.tone) : "pointer-events-none select-none",
			)}
		>
			{shown ? (
				<>
					{shown.icon === "prereq" && <ArrowUpLeftIcon aria-hidden="true" className="size-3 shrink-0" />}
					<span>{shown.text}</span>
					{shown.icon === "unlock" && <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />}
				</>
			) : (
				"\u00A0"
			)}
		</span>
	);
}

/**
 * Hand-drawn Chalk & Sky status mark reusing `<TeacherMark />` strokes
 * colored strictly by scoped Curricula ink tokens (`--curr-active`, `--curr-solid`,
 * `--curr-revisit`) which default to the active theme's semantic inks.
 */
export const FolioStepMark = memo(function FolioStepMark({
	unit,
	isUpNext,
	revisitAlert,
	patchTag,
}: {
	unit: CurriculumUnit;
	isUpNext: boolean;
	revisitAlert: boolean;
	patchTag: AtlasPatchTag;
}) {
	if (patchTag === "added") {
		return (
			<span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--curr-solid,var(--tick))]">
				<PlusIcon aria-hidden="true" className="size-3.5" />
			</span>
		);
	}
	if (patchTag === "removed") {
		return (
			<span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--miss)]">
				<MinusIcon aria-hidden="true" className="size-3.5" />
			</span>
		);
	}
	if (patchTag === "updated") {
		return (
			<span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--curr-active,var(--ink))]">
				<PencilIcon aria-hidden="true" className="size-3" />
			</span>
		);
	}
	if (revisitAlert) {
		return (
			<span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--curr-revisit,var(--caution))]">
				{unit.revisitFlaggedReason ? (
					<AlertCircleIcon aria-hidden="true" className="size-3.5" />
				) : (
					<RotateCcwIcon aria-hidden="true" className="size-3.5" />
				)}
			</span>
		);
	}
	if (isUnitCompletedStatus(unit.status)) {
		return (
			<span style={{ "--tick": "var(--curr-solid, var(--tick))" } as React.CSSProperties}>
				<TeacherMark kind="tick" size="sm" srText={VOICE.curricula.statusLabels[unit.status]} />
			</span>
		);
	}
	if (unit.status === "in_progress" || unit.status === "partial" || isUpNext) {
		return (
			<span style={{ "--ink": "var(--curr-active, var(--ink))" } as React.CSSProperties}>
				<TeacherMark
					kind="plan-current"
					size="sm"
					srText={isUpNext ? VOICE.curricula.upNextLabel : VOICE.curricula.statusLabels[unit.status]}
				/>
			</span>
		);
	}
	if (unit.status === "explored") {
		return <TeacherMark kind="plan-visited" size="sm" srText={VOICE.curricula.statusLabels.explored} />;
	}
	if (unit.status === "bypassed") {
		return <TeacherMark kind="set-aside" size="sm" srText={VOICE.curricula.statusLabels.bypassed} />;
	}
	return (
		<span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
			<span className="size-[5px] rounded-full bg-[var(--line-strong)]/70" />
		</span>
	);
});

export function restingStatusWhisper(
	unit: CurriculumUnit,
	isUpNext: boolean,
	isPrimaryFocus: boolean,
	revisitCue: string | null,
	patchTag: AtlasPatchTag,
): BaselineCue | null {
	if (patchTag === "added") return { text: "New step", tone: "solid" };
	if (patchTag === "updated") return { text: "Updated", tone: "active" };
	if (patchTag === "removed") return { text: "Removing", tone: "miss" };
	if (revisitCue) return { text: revisitCue, tone: "revisit" };
	if (unit.status === "solid") return { text: VOICE.curricula.statusLabels.solid, tone: "solid" };
	if (unit.status === "skipped_verified") return { text: VOICE.curricula.statusLabels.skipped_verified, tone: "solid" };
	if (unit.status === "explored") {
		const total = unit.objectives.length;
		const solid = unit.objectives.filter((o) => o.status === "demonstrated").length;
		if (total > 0 && solid > 0 && solid < total) {
			return { text: VOICE.curricula.exploredPartialWhisper(solid, total), tone: "active" };
		}
		if (total > 0 && solid === 0) {
			return { text: VOICE.curricula.exploredToCheckWhisper(total), tone: "active" };
		}
		return { text: VOICE.curricula.statusLabels.explored, tone: "active" };
	}
	if (unit.status === "in_progress") return { text: VOICE.curricula.statusLabels.in_progress, tone: "active" };
	if (unit.status === "partial") return { text: VOICE.curricula.statusLabels.partial, tone: "active" };
	if (unit.status === "bypassed") return { text: VOICE.curricula.statusLabels.bypassed, tone: "dust" };
	if (isPrimaryFocus) return { text: VOICE.curricula.upNextLabel, tone: "active" };
	if (isUpNext) return { text: "Ready", tone: "active" };
	return null;
}

export function resolvePrimaryLaunch(
	unit: CurriculumUnit,
	hasPriorLesson: boolean,
	revisitAlert: boolean,
): { label: string; role: CurriculumSessionRole } {
	if (revisitAlert) {
		return { label: VOICE.curricula.quickRevisit, role: "practice" };
	}
	if (unit.status === "explored") {
		const remaining = unit.objectives.filter((o) => o.status !== "demonstrated").length;
		return {
			label: remaining > 0 ? VOICE.curricula.practiceLeft(remaining) : VOICE.curricula.practiceShort,
			role: "practice",
		};
	}
	if (isUnitCompletedStatus(unit.status)) {
		return { label: VOICE.curricula.practiceShort, role: "practice" };
	}
	return {
		label: hasPriorLesson ? VOICE.curricula.continueLesson : VOICE.curricula.startLesson,
		role: "lesson",
	};
}

/**
 * Full-width untruncated opening epigraph (aligned cleanly with the chapter mastheads below)
 * + conditional due-revisit jump.
 */
export const PathOpeningBar = memo(function PathOpeningBar({
	goal,
	dueRevisitCount,
	onJumpToRevisit,
	revisitTestId = "atlas-revisit-chip",
	readOnly = false,
}: {
	goal?: string;
	dueRevisitCount: number;
	onJumpToRevisit?: () => void;
	revisitTestId?: string;
	readOnly?: boolean;
}) {
	const hasGoal = Boolean(goal && goal.trim().length > 0);
	const hasRevisit = Boolean(!readOnly && dueRevisitCount > 0 && onJumpToRevisit);
	if (!hasGoal && !hasRevisit) return null;

	return (
		<div
			data-testid="curriculum-opening-bar"
			className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2.5"
		>
			{hasGoal ? (
				<p className="lh-aside min-w-0 max-w-[58ch] flex-1 text-[calc(var(--lh-prose-size)*0.86)] leading-[1.58]">
					<ClassroomText variant="inline">{goal!.trim()}</ClassroomText>
				</p>
			) : (
				<span />
			)}

			{hasRevisit ? (
				<button
					type="button"
					data-testid={revisitTestId}
					onClick={onJumpToRevisit}
					className="inline-flex h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_48%,transparent)] bg-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_8%,var(--board))] px-3 font-ui text-xs font-medium text-[var(--curr-revisit,var(--caution))] transition-colors hover:border-[var(--curr-revisit,var(--caution))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
				>
					<RotateCcwIcon aria-hidden="true" className="size-3 shrink-0" />
					<span>{dueRevisitCount === 1 ? "1 to revisit" : `${dueRevisitCount} to revisit`}</span>
				</button>
			) : null}
		</div>
	);
});

/**
 * Golden-Ratio Editorial Chapter Header:
 *  - Folio: `1.28×` (~23px) Literata heading — a full √φ step above Desk Slip (`1.0×` = 18px)
 *    and regular steps (`0.92×` = 16.5px). Chapter subtitle sits tightly ABOVE the `1.5px`
 *    progress rule so Title + Summary bind as one unified Chapter Masthead.
 *  - Syllabus: `1.14×` (~20.5px) Literata heading — a full √φ step above single-line `0.89×` (16px) rows.
 */
export const FolioChapterHeader = memo(function FolioChapterHeader({
	chapter,
	collapsed,
	compact = false,
	hideSummary = false,
	onToggle,
}: {
	chapter: FolioChapter;
	collapsed: boolean;
	compact?: boolean;
	hideSummary?: boolean;
	onToggle: (chapterId: string) => void;
}) {
	const solidPct =
		chapter.totalCount > 0 ? Math.round((chapter.completedCount / chapter.totalCount) * 100) : 0;
	const exploredPct =
		chapter.totalCount > 0
			? Math.min(100 - solidPct, Math.round((chapter.exploredCount / chapter.totalCount) * 100))
			: 0;

	return (
		<div className="space-y-2.5">
			<button
				type="button"
				aria-expanded={!collapsed}
				data-testid={collapsed ? `atlas-chapter-folded-${chapter.id}` : `atlas-chapter-toggle-${chapter.id}`}
				onClick={() => onToggle(chapter.id)}
				className="group flex min-h-11 w-full cursor-pointer flex-col gap-1 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
			>
				<div className="flex w-full items-baseline justify-between gap-4">
					<div className="flex min-w-0 items-baseline gap-2.5">
						<ChevronRightIcon
							aria-hidden="true"
							className={cn(
								"relative top-[1px] size-3.5 shrink-0 text-[var(--dust)] transition-colors group-hover:text-[var(--chalk)]",
								DISCLOSURE_CHEVRON_CLASS,
								!collapsed && "rotate-90",
							)}
						/>
						<span
							className={cn(
								"shrink-0 font-title font-normal tabular-nums text-[var(--dust)]",
								compact
									? "text-[calc(var(--lh-prose-size)*0.96)]"
									: "text-[calc(var(--lh-prose-size)*1.08)]",
							)}
						>
							{chapter.roman}.
						</span>
						<h2
							className={cn(
								"lh-chrome-title min-w-0 leading-[1.22] tracking-[-0.018em] text-[var(--chalk)]",
								compact
									? "text-[calc(var(--lh-prose-size)*1.14)]"
									: "text-[calc(var(--lh-prose-size)*1.28)]",
							)}
						>
							<ClassroomText variant="inline">{chapter.title}</ClassroomText>
						</h2>
					</div>

					<span className="inline-flex shrink-0 items-center gap-1.5 font-ui text-xs tabular-nums text-[var(--dust)]">
						{chapter.allCompleted ? (
							<span style={{ "--tick": "var(--curr-solid, var(--tick))" } as React.CSSProperties}>
								<TeacherMark kind="tick" size="sm" srText="Chapter solid" />
							</span>
						) : null}
						<span>
							{formatCurriculumProgressCount(
								chapter.completedCount,
								chapter.totalCount,
								chapter.exploredCount,
							)}
						</span>
					</span>
				</div>

				{!collapsed && !compact && !hideSummary && chapter.summary ? (
					<p className="lh-aside max-w-[68ch] pl-6 text-[calc(var(--lh-prose-size)*0.82)] leading-[1.52] text-[var(--dust)]">
						<ClassroomText variant="inline">{chapter.summary}</ClassroomText>
					</p>
				) : null}
			</button>

			{/* Dual-tone 1.5px editorial chapter rule: --curr-solid for solid + muted --line-strong (55%) for explored */}
			<div
				aria-hidden="true"
				data-testid={`chapter-progress-rule-${chapter.id}`}
				className="relative flex h-[1.5px] w-full overflow-hidden bg-[var(--line)]/75"
			>
				{solidPct > 0 ? (
					<div
						data-testid={`chapter-rule-solid-${chapter.id}`}
						className="h-full shrink-0 bg-[var(--curr-solid,var(--tick))] opacity-80 transition-[width] duration-300 motion-reduce:transition-none"
						style={{ width: `${solidPct}%` }}
					/>
				) : null}
				{exploredPct > 0 ? (
					<div
						data-testid={`chapter-rule-explored-${chapter.id}`}
						className="h-full shrink-0 bg-[var(--line-strong)] opacity-55 transition-[width] duration-300 motion-reduce:transition-none"
						style={{ width: `${exploredPct}%` }}
					/>
				) : null}
			</div>
		</div>
	);
});

/**
 * Clear, classroom-voice tier connector between topological tiers inside a Folio chapter:
 *  - Parallel tier (2+ independent steps): crisp WCAG AA `Take in any order` cue with
 *    branch icon and balanced horizontal hairlines so the learner immediately knows
 *    these steps are independent choices.
 *  - Sequential step: quiet vertical stem connecting prerequisite tier to dependent tier.
 */
export const FolioTierConnector = memo(function FolioTierConnector({
	nextIsParallel,
}: {
	prevCompleted?: boolean;
	nextHasFocus?: boolean;
	nextIsParallel: boolean;
}) {
	if (!nextIsParallel) return null;

	return (
		<div
			aria-hidden="true"
			data-testid="folio-parallel-connector"
			className="relative z-[2] -my-5 flex items-center justify-center py-0.5 pointer-events-none"
		>
			<span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)]/70 bg-[var(--board)] px-2.5 py-0.5 font-ui text-xs font-medium text-[var(--dust)] shadow-2xs">
				<GitForkIcon aria-hidden="true" className="size-3.5 rotate-180 text-[var(--dust)]" />
				<span>Take in any order</span>
			</span>
		</div>
	);
});

/**
 * Graded-weight Study Folio Step:
 *  - Unified `gap-3` (12px) + `size-4` (16px) = `pl-7` (28px) across BOTH Desk Slip
 *    and regular cards so every baseline cue (`Ready`, `In progress`, `Unlocks →`,
 *    `← Builds on`) aligns to the exact pixel with the step title and summary above it.
 *  - Complete, unclipped in-box `border` on hero focus, Desk Slip, revisit, or Ghost Patch;
 *    borderless calm translucent wash on direct prerequisites/unlocks.
 */
export const FolioStepCard = memo(function FolioStepCard({
	item,
	stepCode,
	crossChapterPrereqs,
	crossChapterUnlocks,
	isPrimaryFocus,
	isSelected,
	isUpNext,
	revisitCue,
	lineageRelation,
	prereqSummary,
	hasPriorLesson,
	sheetOpen,
	arrived,
	readOnly,
	launching,
	onSelectUnit,
	onLaunchUnit,
	onHoverChange,
	registerRef,
}: {
	item: FolioStepItem;
	stepCode?: string;
	crossChapterPrereqs?: readonly string[];
	crossChapterUnlocks?: readonly string[];
	isPrimaryFocus: boolean;
	isSelected: boolean;
	isUpNext: boolean;
	revisitCue: string | null;
	lineageRelation: LineageRelation;
	prereqSummary: string;
	hasPriorLesson: boolean;
	sheetOpen: boolean;
	arrived: boolean;
	readOnly: boolean;
	launching: boolean;
	onSelectUnit: (unitId: string | null) => void;
	onLaunchUnit?: (unit: CurriculumUnit, role: CurriculumSessionRole) => void;
	onHoverChange: (unitId: string | null) => void;
	registerRef: (unitId: string, el: HTMLButtonElement | null) => void;
}) {
	const { unit, patchTag } = item;
	const revisitAlert = revisitCue !== null;
	const completed = isUnitCompletedStatus(unit.status);
	const isGhostNonSelectable = patchTag === "added" || patchTag === "removed";
	const showDeskSlip = isPrimaryFocus && !readOnly && !isGhostNonSelectable;
	const isHeroFocus = lineageRelation === "focused" || isSelected;

	const restingCue = restingStatusWhisper(unit, isUpNext, isPrimaryFocus, revisitCue, patchTag);
	const lineageCue = resolveLineageCue(lineageRelation);

	const opacityClass =
		lineageRelation === "unrelated"
			? "opacity-35"
			: lineageRelation === "ancestor"
				? "opacity-75"
				: lineageRelation === "prereq" || lineageRelation === "unlock"
					? "opacity-95"
					: patchTag === "removed"
						? "opacity-70"
						: "opacity-100";

	const statusHuman =
		unit.status === "not_started" && isUpNext
			? VOICE.curricula.upNextLabel
			: VOICE.curricula.statusLabels[unit.status];
	const ariaLabel = `${unit.title} — ${revisitCue ?? statusHuman}${
		prereqSummary ? `. Builds on ${prereqSummary}` : ""
	}${unit.skyNodeIds.length > 0 ? `. ${unit.skyNodeIds.length} stars in Your Sky` : ""}`;

	if (showDeskSlip) {
		const launch = resolvePrimaryLaunch(unit, hasPriorLesson, revisitAlert);
		return (
			<div
				data-atlas-step-id={unit.id}
				data-desk-slip="true"
				data-lineage-state={lineageRelation ?? "rest"}
				onPointerEnter={() => onHoverChange(unit.id)}
				onPointerLeave={() => onHoverChange(null)}
				className={cn(
					"group relative flex flex-col justify-between gap-3 rounded-2xl border px-5 py-4 transition-[opacity,border-color,background-color,box-shadow] duration-200 ease-[var(--lh-ease-arrive)] motion-reduce:transition-none",
					isHeroFocus
						? "border-[var(--curr-active,var(--ink))] bg-[var(--board-raised)] shadow-sm"
						: lineageRelation === "prereq"
							? "border-[color-mix(in_oklab,var(--curr-prereq,var(--chalk-soft))_40%,transparent)] bg-[color-mix(in_oklab,var(--curr-prereq,var(--chalk-soft))_7%,var(--board))]"
							: lineageRelation === "unlock"
								? "border-[color-mix(in_oklab,var(--curr-unlock,var(--ink))_45%,transparent)] bg-[color-mix(in_oklab,var(--curr-unlock,var(--ink))_8%,var(--board))]"
								: revisitAlert
									? "border-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_55%,transparent)] bg-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_6%,var(--board-raised))]"
									: "border-[color-mix(in_oklab,var(--curr-active,var(--ink))_45%,var(--line))] bg-[var(--board-raised)]",
					arrived ? "lh-step-arrival" : "",
					opacityClass,
				)}
			>
				<button
					ref={(el) => registerRef(unit.id, el)}
					type="button"
					data-testid={`atlas-step-${unit.slug}`}
					aria-label={ariaLabel}
					aria-pressed={isSelected}
					onClick={() => onSelectUnit(isSelected ? null : unit.id)}
					onFocus={() => onHoverChange(unit.id)}
					onBlur={() => onHoverChange(null)}
					className="flex w-full cursor-pointer items-start gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ink)]"
				>
					<span className="mt-1 shrink-0">
						<FolioStepMark
							unit={unit}
							isUpNext={isUpNext}
							revisitAlert={revisitAlert}
							patchTag={patchTag}
						/>
					</span>
					<span className="min-w-0 flex-1 space-y-1.5">
						<span className="flex items-baseline gap-2">
							{stepCode ? (
								<span
									data-testid={`folio-step-coord-${unit.slug}`}
									className="shrink-0 font-ui text-xs font-medium tabular-nums text-[var(--dust-faint)]"
								>
									{stepCode}
								</span>
							) : null}
							<span className="min-w-0 text-balance font-title text-[calc(var(--lh-prose-size)*1.0)] font-semibold leading-[1.3] text-[var(--chalk)]">
								<ClassroomText variant="inline">{unit.title}</ClassroomText>
							</span>
						</span>
						{unit.summary ? (
							<span className="lh-prose block text-[calc(var(--lh-prose-size)*0.78)] leading-[1.52] line-clamp-2 text-[var(--chalk-soft)]">
								<ClassroomText variant="inline">{unit.summary}</ClassroomText>
							</span>
						) : null}
					</span>
				</button>

				<div className="flex flex-wrap items-center justify-between gap-3 pl-7">
					<div className="flex min-h-[1.25rem] items-center gap-2.5">
						<SmoothBaselineCue resting={restingCue} lineage={lineageCue} />
						{unit.skyNodeIds.length > 0 ? (
							<Hint
								label={`${unit.skyNodeIds.length} ${unit.skyNodeIds.length === 1 ? "star" : "stars"} in Your Sky`}
								side="top"
							>
								<span className="inline-flex items-center gap-0.5 font-ui text-xs tabular-nums text-[var(--dust)]">
									<SparklesIcon aria-hidden="true" className="size-3 text-[var(--curr-active,var(--ink))]/80" />
									<span>{unit.skyNodeIds.length}</span>
								</span>
							</Hint>
						) : null}
					</div>

					{onLaunchUnit ? (
						<button
							type="button"
							disabled={launching}
							data-testid={`desk-slip-launch-${unit.slug}`}
							onClick={(e) => {
								e.stopPropagation();
								onLaunchUnit(unit, launch.role);
							}}
							className={cn(
								"inline-flex h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 font-ui text-xs font-medium transition-[opacity,background-color,color,border-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:opacity-50",
								sheetOpen
									? "border border-[var(--line-strong)] bg-[var(--board)] text-[var(--chalk-soft)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]"
									: "bg-[var(--curr-active,var(--ink))] text-[var(--on-ink)] hover:opacity-90",
							)}
						>
							<span>{launching ? VOICE.curricula.creating : launch.label}</span>
							<ArrowRightIcon aria-hidden="true" className="size-3.5" />
						</button>
					) : null}
				</div>
			</div>
		);
	}

	const ghostClass =
		patchTag === "added"
			? "border-dashed border-[color-mix(in_oklab,var(--curr-solid,var(--tick))_75%,transparent)] bg-[color-mix(in_oklab,var(--curr-solid,var(--tick))_7%,var(--board-raised))]"
			: patchTag === "removed"
				? "border-dashed border-[var(--miss)]/65 bg-[color-mix(in_oklab,var(--miss)_5%,var(--board))]"
				: patchTag === "updated"
					? "border-[color-mix(in_oklab,var(--curr-active,var(--ink))_55%,transparent)] bg-[color-mix(in_oklab,var(--curr-active,var(--ink))_9%,var(--board-raised))]"
					: "";

	const surfaceClass = ghostClass
		? ghostClass
		: isHeroFocus
			? "border-[var(--curr-active,var(--ink))] bg-[var(--board-raised)] shadow-xs"
			: lineageRelation === "unlock"
				? "border-[color-mix(in_oklab,var(--curr-unlock,var(--ink))_45%,transparent)] bg-[color-mix(in_oklab,var(--curr-unlock,var(--ink))_8%,var(--board))]"
				: lineageRelation === "prereq"
					? "border-[color-mix(in_oklab,var(--curr-prereq,var(--chalk-soft))_40%,transparent)] bg-[color-mix(in_oklab,var(--curr-prereq,var(--chalk-soft))_7%,var(--board))]"
					: revisitAlert
						? "border-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_45%,transparent)] bg-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_6%,var(--board))]"
						: "border-[var(--line)]/65 bg-[color-mix(in_oklab,var(--board-raised)_55%,var(--board))] hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)]";

	return (
		<button
			ref={(el) => registerRef(unit.id, el)}
			type="button"
			data-atlas-step-id={unit.id}
			data-lineage-state={lineageRelation ?? "rest"}
			data-testid={`atlas-step-${unit.slug}`}
			aria-label={ariaLabel}
			aria-pressed={isSelected}
			aria-disabled={isGhostNonSelectable || undefined}
			onClick={() => {
				if (isGhostNonSelectable) return;
				onSelectUnit(isSelected ? null : unit.id);
			}}
			onPointerEnter={() => onHoverChange(unit.id)}
			onPointerLeave={() => onHoverChange(null)}
			onFocus={() => onHoverChange(unit.id)}
			onBlur={() => onHoverChange(null)}
			className={cn(
				"group relative flex w-full cursor-pointer flex-col justify-between gap-2 rounded-xl border px-4 py-3.5 text-left transition-[opacity,border-color,background-color,box-shadow] duration-200 ease-[var(--lh-ease-arrive)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]",
				isGhostNonSelectable ? "cursor-default" : "",
				surfaceClass,
				arrived ? "lh-step-arrival" : "",
				opacityClass,
			)}
		>
			<div className="flex items-start gap-3">
				<span className="mt-1 shrink-0">
					<FolioStepMark
						unit={unit}
						isUpNext={isUpNext}
						revisitAlert={revisitAlert}
						patchTag={patchTag}
					/>
				</span>
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex items-baseline gap-2">
						{stepCode ? (
							<span
								data-testid={`folio-step-coord-${unit.slug}`}
								className="shrink-0 font-ui text-xs font-medium tabular-nums text-[var(--dust-faint)]"
							>
								{stepCode}
							</span>
						) : null}
						<p
							className={cn(
								"min-w-0 text-balance font-title text-[calc(var(--lh-prose-size)*0.92)] leading-[1.32]",
								patchTag === "removed"
									? "line-through text-[var(--dust)]"
									: isHeroFocus
										? "font-semibold text-[var(--chalk)]"
										: completed
											? "font-medium text-[var(--chalk-soft)]"
											: isUpNext ||
												  unit.status === "in_progress" ||
												  unit.status === "partial" ||
												  unit.status === "explored" ||
												  revisitAlert
												? "font-semibold text-[var(--chalk)]"
												: "font-medium text-[var(--chalk)]/92",
							)}
						>
							<ClassroomText variant="inline">{unit.title}</ClassroomText>
						</p>
					</div>
					{unit.summary ? (
						<p className="lh-prose max-w-[58ch] text-[calc(var(--lh-prose-size)*0.78)] leading-[1.52] line-clamp-2 text-[var(--dust)]">
							<ClassroomText variant="inline">{unit.summary}</ClassroomText>
						</p>
					) : null}
				</div>
			</div>

			{/* Exact pl-7 (28px = 16px icon + 12px gap) alignment with title & summary above */}
			<div className="flex min-h-[1.15rem] flex-wrap items-center justify-between gap-2 pl-7">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<SmoothBaselineCue resting={restingCue} lineage={lineageCue} />
					{isHeroFocus && crossChapterPrereqs && crossChapterPrereqs.length > 0 ? (
						<span
							data-testid="folio-cross-chapter-prereq"
							className="inline-flex items-center gap-1 rounded-md border border-[var(--line)]/80 bg-[var(--board)] px-1.5 py-0.25 font-ui text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--dust)]"
						>
							<ArrowUpLeftIcon aria-hidden="true" className="size-3 shrink-0" />
							<span>From {crossChapterPrereqs.slice(0, 2).join(", ")}</span>
						</span>
					) : null}
					{isHeroFocus && crossChapterUnlocks && crossChapterUnlocks.length > 0 ? (
						<span
							data-testid="folio-cross-chapter-unlock"
							className="inline-flex items-center gap-1 rounded-md border border-[var(--curr-unlock,var(--ink))]/35 bg-[var(--ink-wash)] px-1.5 py-0.25 font-ui text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--curr-unlock,var(--ink))]"
						>
							<span>Unlocks {crossChapterUnlocks.slice(0, 2).join(", ")}</span>
							<ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />
						</span>
					) : null}
				</div>
				{unit.skyNodeIds.length > 0 ? (
					<Hint
						label={`${unit.skyNodeIds.length} ${unit.skyNodeIds.length === 1 ? "star" : "stars"} in Your Sky`}
						side="top"
					>
						<span className="inline-flex shrink-0 items-center gap-0.5 font-ui text-xs tabular-nums text-[var(--dust)]">
							<SparklesIcon aria-hidden="true" className="size-3 text-[var(--curr-active,var(--ink))]/80" />
							<span>{unit.skyNodeIds.length}</span>
						</span>
					</Hint>
				) : null}
			</div>
		</button>
	);
});
