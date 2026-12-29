"use client";

import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, TargetIcon } from "lucide-react";
import { Patch } from "@/components/board/patch";
import { ClassroomText } from "@/components/classroom-text";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { TitleUnderline } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { isUnitCompletedStatus, type UnitRoomSnapshot } from "@/src/core";

export interface LessonClosureCardProps {
	readonly unitRoom: UnitRoomSnapshot | null;
	readonly totalParts: number;
	readonly practiceAgainHref: string;
	readonly launchingUnitAction?: "lesson" | "practice" | null;
	readonly onLaunchPractice?: (opts?: { fresh?: boolean }) => void;
	readonly onKeepExploring?: () => void;
}

/**
 * Calm terminal `<Patch>` closure card rendered at the tail of completed Lessons
 * (`Obs. #9`, `D9`, `A-1`). Mirrors `EndOfSittingCard`'s exact visual cadence:
 *  - `<= 3` actions, strictly `1` `--ink` primary button (`DESIGN.md` One Primary Ink Rule).
 *  - Covers all 4 states: Curriculum `0/N` cold, Curriculum `k/N` partial/explored,
 *    Curriculum `solid | skipped_verified`, and Standalone Lesson (*Bhishma* `8/8`).
 */
export function LessonClosureCard({
	unitRoom,
	totalParts,
	practiceAgainHref,
	launchingUnitAction = null,
	onLaunchPractice,
	onKeepExploring,
}: LessonClosureCardProps) {
	const partsCount = Math.max(1, totalParts);
	const launchingPractice = launchingUnitAction === "practice";

	// Variant 4: Standalone Lesson (e.g. Bhishma 8/8)
	if (!unitRoom) {
		return (
			<div data-testid="lesson-closure-card" data-closure-variant="standalone" className="lh-card-lift my-4">
				<Patch bleed={false} className="gap-4">
					<div>
						<h2 className="lh-title text-[var(--chalk)]">{VOICE.lessonClosure.headingComplete}</h2>
						<TitleUnderline className="mt-1 h-2.5 w-44" />
					</div>
					<p className="lh-prose m-0 text-[var(--chalk-soft)]">
						{VOICE.lessonClosure.bodyStandalone(partsCount)}
					</p>
					<div className="flex flex-wrap items-center gap-3 pt-1">
						<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
							<Link
								href={practiceAgainHref}
								data-testid="lesson-closure-practice-ideas"
								onClick={() => notifyNavigationPending(practiceAgainHref)}
							>
								<TargetIcon aria-hidden="true" className="size-4" />
								<span>{VOICE.lessonClosure.practiceTheseIdeas}</span>
							</Link>
						</Button>
						<Button
							type="button"
							variant="quiet"
							size="board"
							data-testid="lesson-closure-keep-exploring"
							onClick={onKeepExploring}
							className="[@media(pointer:coarse)]:min-h-11"
						>
							{VOICE.lessonClosure.keepExploring}
						</Button>
					</div>
				</Patch>
			</div>
		);
	}

	const k = unitRoom.demonstratedCount;
	const m = unitRoom.totalObjectives;
	const isCompleted = isUnitCompletedStatus(unitRoom.unitStatus);
	const isTestedOut = unitRoom.unitStatus === "skipped_verified";
	const hasPartialCold = !isCompleted && m > 0 && k > 0 && k < m;

	// Variant 3: Curriculum Lesson where step is already `solid` or `skipped_verified` (`Obs. #8`)
	if (isCompleted) {
		const nextStep = unitRoom.nextStep;
		return (
			<div data-testid="lesson-closure-card" data-closure-variant="curriculum-solid" className="lh-card-lift my-4">
				<Patch bleed={false} className="gap-4">
					<div>
						<h2 className="lh-title text-[var(--chalk)]">
							{isTestedOut ? VOICE.lessonClosure.headingTestedOut : VOICE.lessonClosure.headingSolid}
						</h2>
						<TitleUnderline className="mt-1 h-2.5 w-44" />
					</div>
					<p className="lh-prose m-0 text-[var(--chalk-soft)]">
						{isTestedOut
							? VOICE.lessonClosure.bodyCurriculumTestedOut(m)
							: VOICE.lessonClosure.bodyCurriculumSolid(m)}
					</p>
					<div className="flex flex-wrap items-center gap-3 pt-1">
						{nextStep ? (
							<>
								<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
									<Link
										href={nextStep.href}
										data-testid="lesson-closure-next-step"
										onClick={() => notifyNavigationPending(nextStep.href)}
									>
										<span>
											{VOICE.curricula.nextStepLinkPrefix}{" "}
											{nextStep.stepCode ? `${nextStep.stepCode} ` : ""}
											<ClassroomText variant="inline">{nextStep.title}</ClassroomText>
										</span>
										<ArrowRightIcon aria-hidden="true" className="size-4" />
									</Link>
								</Button>
								<Button asChild variant="quiet" size="board" className="[@media(pointer:coarse)]:min-h-11">
									<Link
										href={unitRoom.curriculumHref}
										data-testid="lesson-closure-back-curriculum"
										onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
									>
										<ArrowLeftIcon aria-hidden="true" className="size-4" />
										<span>
											Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
										</span>
									</Link>
								</Button>
							</>
						) : (
							<Button asChild variant="ink" size="board" className="[@media(pointer:coarse)]:min-h-11">
								<Link
									href={unitRoom.curriculumHref}
									data-testid="lesson-closure-back-curriculum"
									onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
								>
									<ArrowLeftIcon aria-hidden="true" className="size-4" />
									<span>
										Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
									</span>
								</Link>
							</Button>
						)}
						{onLaunchPractice ? (
							<button
								type="button"
								disabled={launchingUnitAction !== null}
								data-testid="lesson-closure-practice-again"
								onClick={() => onLaunchPractice({ fresh: true })}
								className="inline-flex min-h-9 cursor-pointer items-center px-1.5 font-ui text-sm text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] disabled:cursor-default disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
							>
								{launchingPractice ? VOICE.curricula.creating : VOICE.curricula.practiceAgain}
							</button>
						) : null}
					</div>
				</Patch>
			</div>
		);
	}

	// Variants 1 & 2: Curriculum Lesson `explored` `0/M` cold OR `explored | partial` `k/M` (`A-1`)
	const primaryLabel =
		hasPartialCold && unitRoom.activePracticeChat
			? VOICE.curricula.resumePracticeProgress(k, m)
			: unitRoom.activePracticeChat && m > 0 && k > 0
				? VOICE.curricula.resumePracticeProgress(k, m)
				: VOICE.curricula.startPractice;

	return (
		<div
			data-testid="lesson-closure-card"
			data-closure-variant={hasPartialCold ? "curriculum-partial" : "curriculum-cold"}
			className="lh-card-lift my-4"
		>
			<Patch bleed={false} className="gap-4">
				<div>
					<h2 className="lh-title text-[var(--chalk)]">{VOICE.lessonClosure.headingComplete}</h2>
					<TitleUnderline className="mt-1 h-2.5 w-44" />
				</div>
				<p className="lh-prose m-0 text-[var(--chalk-soft)]">
					{hasPartialCold
						? VOICE.lessonClosure.bodyCurriculumPartial(partsCount, k, m)
						: VOICE.lessonClosure.bodyCurriculumCold(partsCount, m)}
				</p>
				<div className="flex flex-wrap items-center gap-3 pt-1">
					<Button
						type="button"
						variant="ink"
						size="board"
						disabled={launchingUnitAction !== null || !onLaunchPractice}
						data-testid="lesson-closure-start-practice"
						onClick={() => onLaunchPractice?.({ fresh: false })}
						className="[@media(pointer:coarse)]:min-h-11"
					>
						<TargetIcon aria-hidden="true" className="size-4" />
						<span>{launchingPractice ? VOICE.curricula.creating : primaryLabel}</span>
					</Button>
					<Button asChild variant="quiet" size="board" className="[@media(pointer:coarse)]:min-h-11">
						<Link
							href={unitRoom.curriculumHref}
							data-testid="lesson-closure-back-curriculum"
							onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
						>
							<ArrowLeftIcon aria-hidden="true" className="size-4" />
							<span>
								Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
							</span>
						</Link>
					</Button>
				</div>
			</Patch>
		</div>
	);
}
