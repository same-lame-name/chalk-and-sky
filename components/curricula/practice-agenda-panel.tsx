"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { ArrowLeftIcon, BookOpenIcon, ChevronRightIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { ObjectiveStateMark } from "@/components/curricula/curriculum-context-card";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { stashUnitDraftPrefill } from "@/components/platform/start-curriculum";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import { isUnitCompletedStatus, type UnitRoomProblemItem, type UnitRoomSnapshot } from "@/src/core";

export interface PracticeAgendaPanelProps {
	readonly unitRoom: UnitRoomSnapshot;
	/** Optional override for launching a banked problem (defaults to POST `/start-practice { problemId, fresh: true }`). */
	readonly onLaunchProblem?: (problem: UnitRoomProblemItem) => Promise<void> | void;
	readonly className?: string;
}

/**
 * Collapsible right companion panel twin of `PlanSlot`, mounted strictly for
 * Curriculum Practice & Skip Challenge rooms (`CS-WS3` §2.1, `A-8`).
 *
 * Design invariants (`DESIGN.md` + `@impeccable`):
 *  - ZERO `--ink` primary buttons inside the panel (never competes with dock/composer).
 *  - `overflow-y-scroll [scrollbar-gutter:stable]` for `0.00px` horizontal CLS on disclosure toggle.
 *  - 4-state non-color-only objective marks with `sr-only` text (`WCAG 1.4.1`).
 *  - Banked Problems section strictly omitted when `0` problems exist (Parity/DP/Fermi)
 *    and collapsed by default via `<DisclosureMotion>` when `> 3` problems exist (`A-8`).
 *  - Clickable banked problems POST `{ problemId, fresh: true }` to `/start-practice`.
 */
export function PracticeAgendaPanel({
	unitRoom,
	onLaunchProblem,
	className,
}: PracticeAgendaPanelProps) {
	const router = useRouter();
	const [bankedOpen, setBankedOpen] = useState<boolean>(() => unitRoom.bankedProblems.length <= 3);
	const [launchingProblemId, setLaunchingProblemId] = useState<string | null>(null);

	const isSkip = unitRoom.role === "skip_challenge";
	const isCompleted = isUnitCompletedStatus(unitRoom.unitStatus);
	const isRevisit = Boolean(unitRoom.revisitFlaggedReason) || unitRoom.revisitDueNow;
	const k = unitRoom.demonstratedCount;
	const n = unitRoom.totalObjectives;

	const counterText = isSkip
		? VOICE.curricula.agendaVerifiedCount(k, n)
		: VOICE.curricula.goalsSolidCount(k, n);

	const captionText = (() => {
		if (isSkip) {
			if (unitRoom.skipOutcome === "passed" || unitRoom.unitStatus === "skipped_verified") {
				return VOICE.curricula.agendaCaptionSkipPassed(n);
			}
			if (unitRoom.skipOutcome === "failed") {
				return VOICE.curricula.agendaCaptionSkipFailed(k, n);
			}
			return VOICE.curricula.agendaCaptionSkip;
		}
		if (isRevisit) {
			return VOICE.curricula.agendaCaptionRevisit(Boolean(unitRoom.revisitFlaggedReason));
		}
		if (isCompleted) {
			return VOICE.curricula.agendaCaptionSolid(n);
		}
		return VOICE.curricula.agendaCaptionUnmet(n);
	})();

	const handleProblemClick = useCallback(
		async (problem: UnitRoomProblemItem) => {
			if (launchingProblemId !== null) return;
			setLaunchingProblemId(problem.id);
			try {
				if (onLaunchProblem) {
					await onLaunchProblem(problem);
					return;
				}
				const res = await fetch(
					`/api/curricula/${encodeURIComponent(unitRoom.curriculumId)}/units/${encodeURIComponent(unitRoom.unitId)}/start-practice`,
					{
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ problemId: problem.id, fresh: true }),
					},
				);
				if (!res.ok) return;
				const data = (await res.json()) as {
					chatId?: string;
					resumed?: boolean;
					suggestedOpeningPrompt?: string;
				};
				if (data.chatId) {
					if (!data.resumed && data.suggestedOpeningPrompt) {
						stashUnitDraftPrefill(data.chatId, data.suggestedOpeningPrompt);
					}
					const chatHref = `/chat/${encodeURIComponent(data.chatId)}`;
					notifyNavigationPending(chatHref);
					router.push(chatHref);
				}
			} finally {
				setLaunchingProblemId(null);
			}
		},
		[launchingProblemId, onLaunchProblem, router, unitRoom.curriculumId, unitRoom.unitId],
	);

	const lessonHref = unitRoom.latestLessonChatId
		? `/chat/${encodeURIComponent(unitRoom.latestLessonChatId)}`
		: null;

	return (
		<div
			data-testid="practice-agenda-panel"
			className={cn(
				"min-h-0 flex-1 overflow-y-scroll [scrollbar-gutter:stable] px-5 pb-8 pt-4",
				className,
			)}
		>
			<div className="space-y-5">
				<header className="space-y-1.5">
					{n > 0 ? (
						<div className="flex items-center gap-2">
							{isCompleted ? <TeacherMark kind="tick" size="sm" /> : null}
							<span
								aria-live="polite"
								data-testid="practice-agenda-counter"
								className="font-ui text-xs font-semibold tabular-nums text-[var(--chalk)]"
							>
								{counterText}
							</span>
						</div>
					) : null}
					<p data-testid="practice-agenda-caption" className="lh-aside m-0 not-italic text-[var(--dust)]">
						{captionText}
					</p>
				</header>

				{unitRoom.objectives.length > 0 ? (
					<section aria-label={VOICE.curricula.agendaTitle}>
						<ul className="m-0 list-none space-y-2.5 p-0" data-testid="practice-agenda-goals">
							{unitRoom.objectives.map((obj) => (
								<li
									key={obj.id}
									data-objective-id={obj.id}
									data-objective-visual-state={obj.visualState}
									className="flex items-start gap-2.5 font-ui text-[length:var(--lh-ui-body)] leading-[1.45]"
								>
									<span className="mt-0.5 shrink-0">
										<ObjectiveStateMark
											visualState={obj.visualState}
											testId={`agenda-goal-mark-${obj.id}`}
										/>
									</span>
									<span className="min-w-0 flex-1">
										<span
											className={cn(
												"block",
												obj.visualState === "solid" ? "text-[var(--chalk)]" : "text-[var(--chalk-soft)]",
											)}
										>
											<ClassroomText variant="inline">{obj.text}</ClassroomText>
										</span>
										{obj.visualState === "gap" && obj.misconception ? (
											<span
												data-testid={`agenda-goal-misconception-${obj.id}`}
												className="mt-0.5 block text-xs text-[var(--curr-revisit,var(--caution))]"
											>
												<ClassroomText variant="inline">{obj.misconception}</ClassroomText>
											</span>
										) : null}
									</span>
								</li>
							))}
						</ul>
					</section>
				) : null}

				{unitRoom.bankedProblems.length > 0 ? (
					<section
						aria-label={VOICE.curricula.agendaBankedHeading}
						data-testid="practice-agenda-banked-section"
						className="border-t border-[var(--line)] pt-4"
					>
						<button
							type="button"
							data-testid="practice-agenda-banked-toggle"
							aria-expanded={bankedOpen}
							onClick={() => setBankedOpen((v) => !v)}
							className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left transition-colors hover:text-[var(--chalk)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [@media(pointer:coarse)]:min-h-11"
						>
							<span className="inline-flex min-w-0 items-center gap-1.5 font-ui text-[length:var(--lh-ui-body)] font-semibold tracking-[-0.005em] text-[var(--chalk)]">
								<ChevronRightIcon
									aria-hidden="true"
									className={cn(
										"size-3.5 shrink-0 text-[var(--dust)] group-hover:text-[var(--chalk)]",
										DISCLOSURE_CHEVRON_CLASS,
										bankedOpen && "rotate-90",
									)}
								/>
								<span className="truncate">{VOICE.curricula.agendaBankedHeading}</span>
							</span>
							<span className="shrink-0 font-ui text-xs tabular-nums text-[var(--dust)]">
								{unitRoom.bankedProblems.length}
							</span>
						</button>

						<DisclosureMotion open={bankedOpen} unmountWhenClosed>
							<ul
								className="m-0 mt-2 list-none space-y-1 p-0"
								data-testid="practice-agenda-banked-list"
							>
								{unitRoom.bankedProblems.map((p) => {
									const displayName = p.label ? `${p.label}${p.title ? ` · ${p.title}` : ""}` : p.title || "Practice problem";
									const isLaunching = launchingProblemId === p.id;
									return (
										<li key={p.id}>
											<button
												type="button"
												data-testid={`agenda-problem-launch-${p.id}`}
												aria-label={VOICE.curricula.practiceProblemAria(displayName)}
												disabled={launchingProblemId !== null}
												onClick={() => void handleProblemClick(p)}
												className="group flex w-full cursor-pointer items-start justify-between gap-2 rounded-md border border-transparent px-2 py-1.5 text-left font-ui text-[length:var(--lh-ui-body)] leading-[1.4] text-[var(--chalk-soft)] transition-colors hover:border-[var(--line)] hover:bg-[color-mix(in_oklab,var(--chalk)_4%,transparent)] hover:text-[var(--chalk)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:cursor-default disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
											>
												<span className="min-w-0 flex-1">
													<span className="block truncate font-medium text-[var(--chalk)]">
														<ClassroomText variant="inline">{displayName}</ClassroomText>
													</span>
													{p.usedInLesson && p.solvedCleanCount === 0 ? (
														<span className="mt-0.5 block text-xs text-[var(--dust)]">
															Worked in lesson
														</span>
													) : null}
												</span>
												<span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--dust)]">
													{p.solvedCleanCount > 0 ? (
														<TeacherMark kind="tick" size="sm" srText="Solved cleanly" />
													) : null}
													<span className="group-hover:text-[var(--ink)]">
														{isLaunching ? VOICE.curricula.creating : VOICE.curricula.practiceAffordance}
													</span>
												</span>
											</button>
										</li>
									);
								})}
							</ul>
						</DisclosureMotion>
					</section>
				) : null}

				<footer className="flex flex-col gap-1 border-t border-[var(--line)] pt-3.5 font-ui text-xs">
					{lessonHref ? (
						<Link
							href={lessonHref}
							data-testid="practice-agenda-open-lesson"
							onClick={() => notifyNavigationPending(lessonHref)}
							className="inline-flex min-h-8 items-center gap-2 rounded-md px-1 py-1 text-[var(--dust)] transition-colors hover:text-[var(--chalk)] hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [@media(pointer:coarse)]:min-h-11"
						>
							<BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0" />
							<span>{VOICE.curricula.openLesson}</span>
						</Link>
					) : null}
					<Link
						href={unitRoom.curriculumHref}
						data-testid="practice-agenda-back-curriculum"
						onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
						className="inline-flex min-h-8 items-center gap-2 rounded-md px-1 py-1 text-[var(--dust)] transition-colors hover:text-[var(--chalk)] hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] [@media(pointer:coarse)]:min-h-11"
					>
						<ArrowLeftIcon aria-hidden="true" className="size-3.5 shrink-0" />
						<span className="truncate">
							Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
						</span>
					</Link>
				</footer>
			</div>
		</div>
	);
}
