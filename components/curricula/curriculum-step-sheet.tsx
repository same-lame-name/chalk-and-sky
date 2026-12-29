"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
	AlertCircleIcon,
	ArrowRightIcon,
	ArrowUpLeftIcon,
	BookOpenCheckIcon,
	BookOpenIcon,
	ChevronRightIcon,
	ClockIcon,
	FastForwardIcon,
	MessageSquareIcon,
	MoreHorizontalIcon,
	RotateCcwIcon,
	ShieldCheckIcon,
	SparklesIcon,
	TargetIcon,
} from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { ObjectiveStateMark } from "@/components/curricula/curriculum-context-card";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { StableLabel } from "@/components/ui/stable-label";
import { cn } from "@/lib/utils";
import {
	deriveObjectiveVisualState,
	isPrereqSatisfiedStatus,
	isSessionBeforeReset,
	isUnitCompletedStatus,
	resolveNextStepForUnit,
	type CurriculumMilestone,
	type CurriculumProblem,
	type CurriculumSessionRole,
	type CurriculumUnit,
	type CurriculumUnitSessionLink,
} from "@/src/core";

export interface StepSheetProps {
	curriculumId: string;
	currentRevision: number;
	milestones?: readonly CurriculumMilestone[];
	unit: CurriculumUnit;
	allUnits: readonly CurriculumUnit[];
	upNextUnitIds: readonly string[];
	sessions: readonly CurriculumUnitSessionLink[];
	/** Banked/extracted practice problems attached to this step. */
	unitProblems?: readonly CurriculumProblem[];
	/** Pre-resolved Sky star names (`nodeId -> name`) from `CurriculumSnapshot` (zero N+1 fetches). */
	skyNodeNames?: Readonly<Record<string, string>>;
	/** Whether timed Cepeda spaced revisit day-counting is turned on in Settings. */
	spacedRevisitsEnabled: boolean;
	launchingAction: "lesson" | "practice" | "skip_challenge" | "fresh_lesson" | "fresh_practice" | null;
	onLaunch: (role: CurriculumSessionRole, opts?: { fresh?: boolean; problemId?: string }) => void;
	onMarkExplored: () => void;
	onBypass: () => void;
	onDismissRevisit: () => void;
	onResetProgress: () => void;
	onDiscussStep?: () => void;
	onSelectUnit: (unitId: string) => void;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function relativeAge(iso: string): string {
	const ms = Date.now() - Date.parse(iso);
	if (!Number.isFinite(ms) || ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 14) return `${d}d ago`;
	return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function revisitMetaSuffix(dueIso: string | null, nowMs: number): string | null {
	if (!dueIso) return null;
	const due = Date.parse(dueIso);
	if (!Number.isFinite(due)) return null;
	if (due <= nowMs) {
		const overdueDays = Math.floor((nowMs - due) / MS_PER_DAY);
		if (overdueDays <= 0) return "Revisit · due today";
		if (overdueDays === 1) return "Revisit · 1d overdue";
		if (overdueDays < 14) return `Revisit · ${overdueDays}d overdue`;
		return `Revisit · ${Math.floor(overdueDays / 7)}w overdue`;
	}
	const diffDays = Math.ceil((due - nowMs) / MS_PER_DAY);
	return diffDays === 1 ? "Next revisit in 1 day" : `Next revisit in ${diffDays} days`;
}

function formatPastSittingTally(
	session: CurriculumUnitSessionLink,
	beforeReset: boolean,
): { text: string; muted?: boolean } | null {
	if (beforeReset) return { text: VOICE.curricula.beforeResetBadge, muted: true };
	if (session.role === "lesson") {
		return session.planComplete ? { text: VOICE.curricula.planComplete } : null;
	}
	const ps = session.practiceSummary;
	if (!ps) return null;
	if (ps.ended) {
		return ps.concludedCount > 0
			? { text: VOICE.curricula.sittingPracticeFinished(ps.cleanCount, ps.concludedCount) }
			: { text: "Finished" };
	}
	if (ps.concludedCount > 0) {
		return { text: VOICE.curricula.sittingPracticeActive(ps.cleanCount, ps.concludedCount) };
	}
	return null;
}

/** Header `⋯` trigger + canonical `<MenuShell>` placed in `SidebarPanel.headerActions`. */
export function StepSheetOverflowButton({
	unit,
	hasPriorLesson,
	hasActivePractice = false,
	hasVisibleRevisit,
	busy,
	onStartFreshLesson,
	onStartFreshPractice,
	onTestOut,
	onMarkExplored,
	onSkipForNow,
	onDismissRevisit,
	onResetProgress,
}: {
	unit: CurriculumUnit;
	hasPriorLesson: boolean;
	hasActivePractice?: boolean;
	hasVisibleRevisit: boolean;
	busy: boolean;
	onStartFreshLesson: () => void;
	onStartFreshPractice?: () => void;
	onTestOut: () => void;
	onMarkExplored: () => void;
	onSkipForNow: () => void;
	onDismissRevisit: () => void;
	onResetProgress: () => void;
}) {
	const [open, setOpen] = useState(false);
	const anchorRef = useRef<HTMLButtonElement | null>(null);
	const completed = isUnitCompletedStatus(unit.status);

	return (
		<>
			<button
				ref={anchorRef}
				type="button"
				disabled={busy}
				aria-label={VOICE.curricula.moreActionsAria}
				aria-expanded={open}
				data-testid="step-sheet-more"
				onClick={() => setOpen((v) => !v)}
				className="flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)] disabled:opacity-40"
			>
				<MoreHorizontalIcon aria-hidden="true" className="size-4" />
			</button>

			{open && (
				<MenuShell
					anchorRef={anchorRef}
					align="right"
					preferredSide="down"
					testid="step-sheet-overflow-menu"
					onClose={() => {
						setOpen(false);
						return "closed";
					}}
					role="menu"
					menuClass="w-60 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
				>
					{hasPriorLesson && (
						<ContextMenuItem
							icon={<BookOpenIcon className="size-3.5" />}
							label={VOICE.curricula.startFreshLesson}
							testId="step-menu-fresh-lesson"
							onClick={() => {
								setOpen(false);
								onStartFreshLesson();
							}}
						/>
					)}
					{hasActivePractice && onStartFreshPractice && (
						<ContextMenuItem
							icon={<TargetIcon className="size-3.5" />}
							label={VOICE.curricula.startFreshPractice}
							testId="step-menu-fresh-practice"
							onClick={() => {
								setOpen(false);
								onStartFreshPractice();
							}}
						/>
					)}
					{!completed && (
						<ContextMenuItem
							icon={<ShieldCheckIcon className="size-3.5" />}
							label={VOICE.curricula.verifyToSkip}
							testId="step-menu-test-out"
							onClick={() => {
								setOpen(false);
								onTestOut();
							}}
						/>
					)}
					{unit.status === "in_progress" && (
						<ContextMenuItem
							icon={<BookOpenCheckIcon className="size-3.5" />}
							label={VOICE.curricula.markLessonExplored}
							testId="step-menu-mark-explored"
							onClick={() => {
								setOpen(false);
								onMarkExplored();
							}}
						/>
					)}
					{!completed && unit.status !== "bypassed" && (
						<ContextMenuItem
							icon={<FastForwardIcon className="size-3.5" />}
							label={VOICE.curricula.jumpPastUnverified}
							description={VOICE.curricula.jumpPastNote}
							testId="step-menu-skip"
							onClick={() => {
								setOpen(false);
								onSkipForNow();
							}}
						/>
					)}
					{hasVisibleRevisit && (
						<ContextMenuItem
							icon={<ClockIcon className="size-3.5" />}
							label={VOICE.curricula.dismissRevisit}
							testId="step-menu-dismiss-revisit"
							onClick={() => {
								setOpen(false);
								onDismissRevisit();
							}}
						/>
					)}
					{unit.status !== "not_started" && (
						<>
							<ContextMenuSeparator />
							<ContextMenuItem
								icon={<RotateCcwIcon className="size-3.5" />}
								label={VOICE.curricula.resetUnitStatus}
								tone="destructive"
								testId="step-menu-reset"
								onClick={() => {
									setOpen(false);
									onResetProgress();
								}}
							/>
						</>
					)}
				</MenuShell>
			)}
		</>
	);
}

/**
 * Distilled `SkyIdeaPanel`-twin Step Sheet hosted inside `<SidebarPanel side="right">`:
 *  - Calm breathing room, zero tab bar, zero bordered MCQ cards, zero empty-state noise.
 *  - Borderless read-only 4-state `What this covers` disclosure (collapsed by default).
 *  - Clickable banked practice problems (`POST /start-practice { problemId, fresh: true }`).
 *  - Walkable `Builds on` / `Unlocks` chips, `Next step` link when solid, `In your Sky`, & O(1) `Past sittings`.
 *  - Strictly 2 footer buttons (`Primary --ink` + `Secondary outline`).
 */
export function CurriculumStepSheetBody({
	currentRevision,
	milestones = [],
	unit,
	allUnits,
	upNextUnitIds,
	sessions,
	unitProblems = [],
	skyNodeNames,
	spacedRevisitsEnabled,
	launchingAction,
	onLaunch,
	onDismissRevisit,
	onDiscussStep,
	onSelectUnit,
}: Omit<
	StepSheetProps,
	"curriculumId" | "onMarkExplored" | "onBypass" | "onResetProgress"
>) {
	const devMode = useDeveloperMode();
	const [goalsOpen, setGoalsOpen] = useState(false);
	const [problemsOpen, setProblemsOpen] = useState(false);
	const [nowMs] = useState(() => Date.now());

	// Collapse disclosures automatically when switching steps so every step opens calm and uncluttered.
	useEffect(() => {
		setGoalsOpen(false);
		setProblemsOpen(false);
	}, [unit.id]);

	const byId = useMemo(() => new Map(allUnits.map((u) => [u.id, u])), [allUnits]);
	const prereqs = useMemo(
		() => unit.prereqIds.map((id) => byId.get(id)).filter((u): u is CurriculumUnit => Boolean(u)),
		[unit.prereqIds, byId],
	);
	const unmetPrereqs = useMemo(
		() => prereqs.filter((p) => !isPrereqSatisfiedStatus(p.status)),
		[prereqs],
	);
	const showOutOfOrderNudge =
		unmetPrereqs.length > 0 && !isUnitCompletedStatus(unit.status) && unit.status !== "bypassed";
	const unlocks = useMemo(
		() => allUnits.filter((u) => u.prereqIds.includes(unit.id)),
		[allUnits, unit.id],
	);
	const unitSessions = useMemo(
		() => sessions.filter((s) => s.unitId === unit.id),
		[sessions, unit.id],
	);
	const hasPriorLesson = unitSessions.some(
		(s) => s.role === "lesson" && !isSessionBeforeReset(s.createdAt, unit.resetAtMs),
	);

	const isUpNext = upNextUnitIds.includes(unit.id);
	const statusLabel =
		unit.status === "not_started" && isUpNext
			? VOICE.curricula.upNextLabel
			: VOICE.curricula.statusLabels[unit.status];

	const completed = isUnitCompletedStatus(unit.status);
	const revisitDueNow =
		spacedRevisitsEnabled &&
		Boolean(unit.revisitDueAt) &&
		Number.isFinite(Date.parse(unit.revisitDueAt!)) &&
		Date.parse(unit.revisitDueAt!) <= nowMs;
	const showRevisitCallout = Boolean(unit.revisitFlaggedReason) || (completed && revisitDueNow);
	const timedMeta = spacedRevisitsEnabled ? revisitMetaSuffix(unit.revisitDueAt, nowMs) : null;

	const demonstratedCount = unit.objectives.filter((o) => o.status === "demonstrated").length;
	const goalsCountLabel =
		demonstratedCount > 0
			? VOICE.curricula.goalsSolidCount(demonstratedCount, unit.objectives.length)
			: `${unit.objectives.length} ${unit.objectives.length === 1 ? "goal" : "goals"}`;

	const activePracticeSession = useMemo(
		() =>
			[...unitSessions]
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
				.find((s) => {
					if (s.role !== "practice") return false;
					if (isSessionBeforeReset(s.createdAt, unit.resetAtMs)) return false;
					if (s.practiceSummary?.ended) return false;
					const concluded = s.practiceSummary?.concludedCount ?? 0;
					if ((completed || showRevisitCallout) && concluded > 0) return false;
					return true;
				}) ?? null,
		[unitSessions, unit.resetAtMs, completed, showRevisitCallout],
	);

	const resumePracticeLabel = useMemo(() => {
		if (!activePracticeSession) return VOICE.curricula.practiceShort;
		const k = demonstratedCount > 0 ? demonstratedCount : activePracticeSession.practiceSummary?.cleanCount ?? 0;
		return k > 0 && unit.objectives.length > 0
			? VOICE.curricula.resumePracticeProgress(k, unit.objectives.length)
			: VOICE.curricula.resumePractice;
	}, [activePracticeSession, demonstratedCount, unit.objectives.length]);

	const nextStep = useMemo(
		() =>
			completed
				? resolveNextStepForUnit({
						curriculumId: unit.curriculumId,
						milestones,
						units: allUnits,
						upNextUnitIds,
						currentUnitId: unit.id,
						spacedRevisitsEnabled,
						nowMs,
					})
				: null,
		[completed, unit.curriculumId, unit.id, milestones, allUnits, upNextUnitIds, spacedRevisitsEnabled, nowMs],
	);

	const misconceptions = (unit.diagnosticState?.misconceptions ?? [])
		.map((m) => m.trim())
		.filter(Boolean)
		.slice(0, 3);
	const solvedProblemsCount = unitProblems.filter((p) => p.solvedCleanCount > 0).length;
	const showSolidWorkedBridge =
		completed &&
		unitProblems.length > 0 &&
		solvedProblemsCount === 0 &&
		unitProblems.some((p) => p.usedInLesson);
	const problemsCountLabel =
		solvedProblemsCount > 0
			? `${solvedProblemsCount} of ${unitProblems.length} solved`
			: `${unitProblems.length} banked`;

	// Strictly 2 calm footer buttons matching SkyIdeaPanel's rhythm (`N8`, `D7`, `A-1`).
	let primaryLabel: string;
	let primaryAction: () => void;
	let secondaryLabel: string;
	let secondaryAction: () => void;

	if (showRevisitCallout) {
		primaryLabel = VOICE.curricula.quickRevisit;
		primaryAction = () => onLaunch("practice");
		secondaryLabel = hasPriorLesson ? VOICE.curricula.revisitLesson : VOICE.curricula.startLesson;
		secondaryAction = () => onLaunch("lesson");
	} else if (
		unit.status === "explored" ||
		completed ||
		(unit.status === "partial" && activePracticeSession !== null)
	) {
		primaryLabel = activePracticeSession ? resumePracticeLabel : VOICE.curricula.practiceShort;
		primaryAction = () => onLaunch("practice");
		secondaryLabel = hasPriorLesson ? VOICE.curricula.revisitLesson : VOICE.curricula.startLesson;
		secondaryAction = () => onLaunch("lesson");
	} else {
		primaryLabel = hasPriorLesson
			? VOICE.curricula.continueLesson
			: showOutOfOrderNudge
				? "Start anyway"
				: VOICE.curricula.startLesson;
		primaryAction = () => onLaunch("lesson");
		secondaryLabel = activePracticeSession ? resumePracticeLabel : VOICE.curricula.practiceShort;
		secondaryAction = () => onLaunch("practice");
	}

	const busy = launchingAction !== null;

	return (
		<div data-testid="curriculum-step-sheet" className="flex h-full min-h-0 flex-col font-ui">
			{/* Permanently reserved transparent scrollbar gutter guarantees 0.000px horizontal shift when expanding disclosures */}
			<div className="min-h-0 flex-1 space-y-5 overflow-y-scroll [scrollbar-gutter:stable] px-5 pt-5 pb-8">
				{/* Quiet status metadata row */}
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dust)]">
					<span
						className={cn(
							"font-medium",
							completed
								? "text-[var(--curr-solid,var(--tick))]"
								: isUpNext ||
									  unit.status === "in_progress" ||
									  unit.status === "partial" ||
									  unit.status === "explored"
									? "text-[var(--curr-active,var(--ink))]"
									: "text-[var(--chalk-soft)]",
						)}
					>
						{statusLabel}
					</span>
					{timedMeta && (
						<>
							<span aria-hidden="true">·</span>
							<span className={revisitDueNow ? "text-[var(--curr-revisit,var(--caution))]" : undefined}>{timedMeta}</span>
						</>
					)}
				</div>

				{/* Walkable Next step link when step is solid / tested out */}
				{nextStep && (
					<button
						type="button"
						data-testid="step-next-step-link"
						onClick={() => onSelectUnit(nextStep.unitId)}
						className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--curr-active,var(--ink))]/60 hover:text-[var(--chalk)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [@media(pointer:coarse)]:min-h-11"
					>
						<span className="shrink-0 font-medium text-[var(--curr-active,var(--ink))]">
							{VOICE.curricula.nextStepLinkPrefix}
						</span>
						{nextStep.stepCode ? (
							<span className="shrink-0 tabular-nums text-[var(--dust)]">{nextStep.stepCode}</span>
						) : null}
						<span className="min-w-0 truncate text-[var(--chalk)]">
							<ClassroomText variant="inline">{nextStep.title}</ClassroomText>
						</span>
						<ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--curr-active,var(--ink))]" />
					</button>
				)}

				{/* Conditional Revisit / Structural Gap note */}
				{showRevisitCallout && (
					<div
						data-testid="step-revisit-callout"
						className="rounded-xl border border-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_45%,transparent)] bg-[color-mix(in_oklab,var(--curr-revisit,var(--caution))_8%,var(--board))] px-3.5 py-3 text-xs leading-relaxed text-[var(--chalk-soft)]"
					>
						<div className="flex items-start gap-2">
							{unit.revisitFlaggedReason ? (
								<AlertCircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--curr-revisit,var(--caution))]" />
							) : (
								<RotateCcwIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--curr-revisit,var(--caution))]" />
							)}
							<div className="min-w-0 flex-1 space-y-2">
								<p>
									{unit.revisitFlaggedReason ? (
										<ClassroomText variant="inline">{unit.revisitFlaggedReason}</ClassroomText>
									) : (
										"It’s been a few days since you practiced this step — a quick problem can keep it sharp."
									)}
								</p>
								<button
									type="button"
									data-testid="step-revisit-dismiss"
									onClick={onDismissRevisit}
									className="cursor-pointer font-medium text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)]"
								>
									{VOICE.curricula.notRightNow}
								</button>
							</div>
						</div>
					</div>
				)}

				{/* Gentle, non-blocking out-of-order prerequisite nudge */}
				{showOutOfOrderNudge && unmetPrereqs[0] && (
					<div
						data-testid="step-prereq-nudge"
						className="rounded-xl border border-[var(--line)] bg-[var(--board)] px-3.5 py-3 text-xs leading-relaxed text-[var(--chalk-soft)]"
					>
						<p>
							<span className="font-semibold text-[var(--chalk)]">Earlier step first. </span>
							This builds on{" "}
							<span className="font-medium text-[var(--chalk)]">
								<ClassroomText variant="inline">{unmetPrereqs[0].title}</ClassroomText>
							</span>
							{unmetPrereqs.length > 1
								? ` and ${unmetPrereqs.length - 1} other ${unmetPrereqs.length === 2 ? "step" : "steps"}`
								: ""}
							. You can still start here if you prefer.
						</p>
						<button
							type="button"
							data-testid="step-prereq-nudge-jump"
							onClick={() => onSelectUnit(unmetPrereqs[0]!.id)}
							className="mt-2 inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--curr-active,var(--ink))] underline-offset-4 hover:underline"
						>
							<span>
								Go to <ClassroomText variant="inline">{unmetPrereqs[0].title}</ClassroomText>
							</span>
							<ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />
						</button>
					</div>
				)}

				{/* Primary narrative lead: warm Teacher-serif summary (~15.8px --chalk) */}
				{unit.summary ? (
					<p className="lh-prose lh-drawer-prose text-[var(--chalk)]">
						<ClassroomText variant="inline">{unit.summary}</ClassroomText>
					</p>
				) : null}

				{/* Holistic inspector hierarchy: 13.5px semibold UI group headers > 13px regular contents */}
				{unit.objectives.length > 0 ? (
					<section className="border-t border-[var(--line)]/60 pt-5">
						<button
							type="button"
							aria-expanded={goalsOpen}
							data-testid="step-goals-toggle"
							onClick={() => setGoalsOpen((v) => !v)}
							className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
						>
							<span className="inline-flex items-center gap-1.5 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
								<ChevronRightIcon
									aria-hidden="true"
									className={cn(
										"size-3.5 shrink-0 text-[var(--dust)] group-hover:text-[var(--chalk)]",
										DISCLOSURE_CHEVRON_CLASS,
										goalsOpen && "rotate-90",
									)}
								/>
								<span>{VOICE.curricula.objectivesHeading}</span>
							</span>
							<span className="font-ui text-xs tabular-nums text-[var(--dust)]">{goalsCountLabel}</span>
						</button>
						<DisclosureMotion open={goalsOpen}>
							<ul className="mt-2.5 space-y-2 pl-5" data-testid="step-goals-list">
								{unit.objectives.map((obj) => {
									const visualState = deriveObjectiveVisualState(obj, unit.status);
									return (
										<li
											key={obj.id}
											data-objective-id={obj.id}
											data-objective-visual-state={visualState}
											className="flex items-start gap-2"
										>
											<span className="mt-[2px] shrink-0">
												<ObjectiveStateMark
													visualState={visualState}
													testId={
														visualState === "solid"
															? `step-goal-mark-done-${obj.id}`
															: `step-goal-mark-${visualState}-${obj.id}`
													}
												/>
											</span>
											<span
												className={cn(
													"font-ui text-[length:var(--lh-ui-body)] leading-[1.55]",
													visualState === "solid" ? "text-[var(--chalk)]" : "text-[var(--chalk-soft)]",
												)}
											>
												<ClassroomText variant="inline">{obj.text}</ClassroomText>
											</span>
										</li>
									);
								})}
							</ul>
						</DisclosureMotion>
					</section>
				) : null}

				{/* Diagnostic focus note (conditional — shown only when misconceptions recorded) */}
				{misconceptions.length > 0 && (
					<section
						data-testid="step-diagnostic-notes"
						className="border-t border-[var(--line)]/60 pt-5"
					>
						<h3 className="mb-2 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
							Watch out for
						</h3>
						<ul className="space-y-1.5">
							{misconceptions.map((note, idx) => (
								<li
									key={idx}
									className="flex items-start gap-2 font-ui text-[length:var(--lh-ui-body)] leading-[1.55] text-[var(--chalk-soft)]"
								>
									<span aria-hidden="true" className="mt-[2px] text-xs text-[var(--caution)]">
										•
									</span>
									<span className="min-w-0 flex-1">
										<ClassroomText variant="inline">{note}</ClassroomText>
									</span>
								</li>
							))}
						</ul>
					</section>
				)}

				{/* Clickable banked practice problems disclosure (`D16`, `A-8`) */}
				{unitProblems.length > 0 && (
					<section className="border-t border-[var(--line)]/60 pt-5">
						<button
							type="button"
							aria-expanded={problemsOpen}
							data-testid="step-problems-toggle"
							onClick={() => setProblemsOpen((v) => !v)}
							className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
						>
							<span className="inline-flex items-center gap-1.5 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
								<ChevronRightIcon
									aria-hidden="true"
									className={cn(
										"size-3.5 shrink-0 text-[var(--dust)] group-hover:text-[var(--chalk)]",
										DISCLOSURE_CHEVRON_CLASS,
										problemsOpen && "rotate-90",
									)}
								/>
								<span>Practice problems</span>
							</span>
							<span className="font-ui text-xs tabular-nums text-[var(--dust)]">
								{problemsCountLabel}
							</span>
						</button>
						<DisclosureMotion open={problemsOpen}>
							<div className="mt-2.5 space-y-2 pl-4">
								{showSolidWorkedBridge && (
									<p
										data-testid="step-solid-worked-bridge"
										className="lh-aside px-1.5 text-xs leading-relaxed text-[var(--dust)]"
									>
										{VOICE.curricula.solidWorkedInLessonBridge}
									</p>
								)}
								<ul className="space-y-1" data-testid="step-problems-list">
									{unitProblems.map((p) => {
										const displayName = p.label || p.title;
										const tag =
											p.solvedCleanCount > 0
												? { text: "Solved", cls: "text-[var(--curr-solid,var(--tick))]" }
												: p.usedInLesson
													? { text: "Worked in lesson", cls: "text-[var(--dust)]" }
													: p.attemptsCount > 0
														? { text: "Attempted", cls: "text-[var(--chalk-soft)]" }
														: p.difficulty
															? {
																	text:
																		p.difficulty === "warm"
																			? "Warm"
																			: p.difficulty === "stretch"
																				? "Stretch"
																				: "Core",
																	cls: "text-[var(--dust-faint)]",
																}
															: null;
										return (
											<li key={p.id}>
												<button
													type="button"
													disabled={busy}
													aria-label={VOICE.curricula.practiceProblemAria(displayName)}
													data-testid={`step-problem-launch-${p.id}`}
													onClick={() => onLaunch("practice", { problemId: p.id, fresh: true })}
													className="group/problem flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--line)]/75 bg-[var(--board)]/70 px-2.5 py-2 [@media(pointer:coarse)]:min-h-11 text-left font-ui text-[length:var(--lh-ui-body)] leading-[1.45] transition-colors hover:border-[var(--curr-active,var(--ink))]/50 hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:cursor-default disabled:opacity-50"
												>
													<span className="min-w-0 flex-1 truncate text-[var(--chalk-soft)] group-hover/problem:text-[var(--chalk)]">
														<ClassroomText variant="inline">{displayName}</ClassroomText>
													</span>
													<span className="flex shrink-0 items-center gap-2">
														{tag && (
															<span className={cn("text-xs font-medium", tag.cls)}>{tag.text}</span>
														)}
														<span className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--dust)] transition-colors group-hover/problem:text-[var(--curr-active,var(--ink))] group-focus-visible/problem:text-[var(--curr-active,var(--ink))]">
															<span>{VOICE.curricula.practiceAffordance}</span>
															<ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
														</span>
													</span>
												</button>
											</li>
										);
									})}
								</ul>
							</div>
						</DisclosureMotion>
					</section>
				)}

				{/* Walkable Connections (13.5px semibold group headings > 12.5px subordinate chips) */}
				{(prereqs.length > 0 || unlocks.length > 0) && (
					<div className="space-y-4 border-t border-[var(--line)]/60 pt-5">
						{prereqs.length > 0 && (
							<section>
								<h3 className="mb-2 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
									{VOICE.curricula.buildsOn}
								</h3>
								<div className="flex flex-wrap gap-1.5">
									{prereqs.map((p) => (
										<button
											key={p.id}
											type="button"
											data-testid={`step-prereq-${p.slug}`}
											onClick={() => onSelectUnit(p.id)}
											className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--curr-prereq,var(--line-strong))] hover:text-[var(--chalk)]"
										>
											<ArrowUpLeftIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--curr-prereq,var(--dust))]" />
											<span className="truncate">
												<ClassroomText variant="inline">{p.title}</ClassroomText>
											</span>
										</button>
									))}
								</div>
							</section>
						)}
						{unlocks.length > 0 && (
							<section>
								<h3 className="mb-2 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
									{VOICE.curricula.unlocks}
								</h3>
								<div className="flex flex-wrap gap-1.5">
									{unlocks.map((u) => (
										<button
											key={u.id}
											type="button"
											data-testid={`step-unlocks-${u.slug}`}
											onClick={() => onSelectUnit(u.id)}
											className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--curr-unlock,var(--ink))] hover:text-[var(--chalk)]"
										>
											<span className="truncate">
												<ClassroomText variant="inline">{u.title}</ClassroomText>
											</span>
											<ArrowRightIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--curr-unlock,var(--dust))]" />
										</button>
									))}
								</div>
							</section>
						)}
					</div>
				)}

				{/* In your Sky (conditional) */}
				{unit.skyNodeIds.length > 0 && (
					<section className="border-t border-[var(--line)]/60 pt-5" data-testid="step-sky-stars">
						<h3 className="mb-2 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
							{VOICE.curricula.inYourSky}
						</h3>
						<div className="flex flex-wrap gap-1.5">
							{unit.skyNodeIds.slice(0, 8).map((nodeId) => (
								<Link
									key={nodeId}
									href={`/knowledge?focus=${encodeURIComponent(nodeId)}`}
									onClick={notifyNavigationPending}
									className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1.5 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--curr-active,var(--ink))]/60 hover:text-[var(--chalk)]"
								>
									<SparklesIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--curr-active,var(--ink))]" />
									<span className="truncate">
										<ClassroomText variant="inline">
											{skyNodeNames?.[nodeId] ?? "Idea in Your Sky"}
										</ClassroomText>
									</span>
								</Link>
							))}
						</div>
					</section>
				)}

				{/* Past sittings with O(1) v13 tallies & Before reset badge */}
				{unitSessions.length > 0 && (
					<section className="border-t border-[var(--line)]/60 pt-5" data-testid="step-past-sittings">
						<h3 className="mb-2 font-ui text-[13.5px] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
							{VOICE.curricula.sittingsHeading}
						</h3>
						<ul className="space-y-1">
							{unitSessions.map((s) => {
								const beforeReset = isSessionBeforeReset(s.createdAt, unit.resetAtMs);
								const tally = formatPastSittingTally(s, beforeReset);
								const roleLabel =
									s.role === "skip_challenge"
										? "Test out"
										: s.role === "practice"
											? "Practice"
											: "Lesson";
								return (
									<li key={s.chatId}>
										<Link
											href={`/chat/${encodeURIComponent(s.chatId)}`}
											onClick={notifyNavigationPending}
											data-testid={`step-sitting-${s.chatId}`}
											className={cn(
												"flex flex-col gap-1 rounded-lg px-2 py-1.5 font-ui text-xs transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]",
												beforeReset && "opacity-75",
											)}
										>
											<span className="flex min-w-0 items-center justify-between gap-2">
												<span className="flex min-w-0 flex-1 items-center gap-2 text-[var(--chalk-soft)]">
													{s.role === "skip_challenge" ? (
														<ShieldCheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
													) : s.role === "practice" ? (
														<TargetIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
													) : (
														<BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
													)}
													<span className="min-w-0 flex-1 truncate font-medium">
														<ClassroomText variant="inline">{s.chatTitle || unit.title}</ClassroomText>
													</span>
												</span>
												<span className="shrink-0 text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--dust)]">
													{relativeAge(s.chatUpdatedAt || s.createdAt)}
												</span>
											</span>
											<span className="flex flex-wrap items-center gap-1.5 pl-5.5 text-[length:var(--lh-ui-micro)] text-[var(--dust)]">
												<span>{roleLabel}</span>
												{tally && (
													<span
														data-testid={`step-sitting-tally-${s.chatId}`}
														className={cn(
															"rounded-full border border-[var(--line)] bg-[var(--board)] px-1.5 py-0.5 text-[length:var(--lh-ui-micro)] tabular-nums",
															tally.muted ? "text-[var(--dust)]" : "text-[var(--chalk-soft)]",
														)}
													>
														{tally.text}
													</span>
												)}
											</span>
										</Link>
									</li>
								);
							})}
						</ul>
					</section>
				)}

				{/* Subtle Developer Mode telemetry (strictly hidden unless dev mode is ON) */}
				{devMode && (
					<p
						data-testid="step-dev-telemetry"
						className="border-t border-[var(--line)]/50 pt-3 font-mono text-xs text-[var(--dust)]"
					>
						slug: {unit.slug} · rev {currentRevision} · stage {unit.revisitStage}
					</p>
				)}
			</div>

			{/* Calm footer: visible "Discuss this step" hairline action + strict 2-button launch row */}
			<div className="shrink-0 space-y-2 border-t border-[var(--line)] bg-[var(--board-raised)] px-5 py-3.5">
				{onDiscussStep && (
					<button
						type="button"
						data-testid="step-discuss-action"
						disabled={busy}
						onClick={onDiscussStep}
						className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)]/70 px-3 py-1.5 font-ui text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--board)] hover:text-[var(--chalk)] disabled:opacity-50"
					>
						<MessageSquareIcon aria-hidden="true" className="size-3.5 text-[var(--dust)]" />
						<span>{VOICE.curricula.discussThisStep}</span>
					</button>
				)}
				<div className="flex items-center gap-2">
					<Button
						type="button"
						variant="ink"
						size="sm"
						disabled={busy}
						data-testid="step-primary-action"
						onClick={primaryAction}
						className="flex-1 [@media(pointer:coarse)]:min-h-11"
					>
						<StableLabel
							active={busy ? "busy" : "idle"}
							labels={{
								idle: primaryLabel,
								busy: VOICE.curricula.creating,
							}}
						/>
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						data-testid="step-secondary-action"
						onClick={secondaryAction}
						className="flex-1 [@media(pointer:coarse)]:min-h-11"
					>
						<StableLabel
							active={busy ? "busy" : "idle"}
							labels={{
								idle: secondaryLabel,
								busy: VOICE.curricula.creating,
							}}
						/>
					</Button>
				</div>
			</div>
		</div>
	);
}
