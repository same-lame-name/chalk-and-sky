"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightIcon, SparklesIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	computeCurriculumFolioLayout,
	computeCurriculumFolioWithPatch,
	computeStepLineage,
	computeUnitDisplayCoords,
	isUnitCompletedStatus,
	type CurriculumMilestone,
	type CurriculumPendingPatch,
	type CurriculumSessionRole,
	type CurriculumUnit,
} from "@/src/core";
import {
	CURRICULUM_STAGE_COLUMN,
	FolioChapterHeader,
	FolioStepMark,
	PathOpeningBar,
	SmoothBaselineCue,
	formatRevisitTemporalCue,
	readSavedFolded,
	resolveLineageCue,
	resolveLineageRelation,
	resolvePrimaryLaunch,
	restingStatusWhisper,
	scrollElementIntoScroller,
	writeSavedFolded,
} from "./curriculum-atlas-primitives";

export interface CurriculumMobileAccordionProps {
	curriculumId?: string;
	goal?: string;
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	upNextUnitIds: readonly string[];
	selectedUnitId: string | null;
	focusUnitId?: string | null;
	pendingPatch?: CurriculumPendingPatch | null;
	spacedRevisitsEnabled?: boolean;
	dueRevisitCount?: number;
	onJumpToRevisit?: () => void;
	sheetOpen?: boolean;
	readOnly?: boolean;
	onLaunchUnit?: (unit: CurriculumUnit, role: CurriculumSessionRole) => void;
	hasPriorLessonOf?: (unitId: string) => boolean;
	launchingAction?: "lesson" | "practice" | "skip_challenge" | "fresh_lesson" | "fresh_practice" | null;
	onSelectUnit: (unitId: string | null) => void;
	tileRefs?: React.MutableRefObject<Map<string, HTMLButtonElement>>;
}

/**
 * High-Density Monograph Syllabus (Oxford Table-of-Contents Index):
 *  - Permanently reserved transparent scrollbar gutter (`overflow-y-scroll`) so folding/unfolding
 *    chapters produces literally 0.000px horizontal movement.
 *  - Zero duplicate top resume banner: the active primary step carries its own calm inline
 *    resume action (`Continue lesson ->` / `Start lesson ->`) directly on its Syllabus row.
 *  - Complete, unclipped outlines via in-box `border` + negative-margin bleed gutter inside
 *    `<DisclosureMotion>`, with borderless tinted washes for prereq/unlocks (zero box pileup).
 *  - Golden-ratio rhythm (`1.14×` chapter headings -> `0.89×` step rows -> `12px` silky cross-faded cue).
 */
export function CurriculumMobileAccordion({
	curriculumId = "syllabus",
	goal,
	milestones,
	units,
	upNextUnitIds,
	selectedUnitId,
	focusUnitId = null,
	pendingPatch = null,
	spacedRevisitsEnabled = false,
	dueRevisitCount = 0,
	onJumpToRevisit,
	sheetOpen = false,
	readOnly = false,
	onLaunchUnit,
	hasPriorLessonOf,
	launchingAction = null,
	onSelectUnit,
	tileRefs,
}: CurriculumMobileAccordionProps) {
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
	const hoverClearTimerRef = useRef<number | null>(null);
	const [hoveredUnitId, setHoveredUnitId] = useState<string | null>(null);
	const [arrivedUnitId, setArrivedUnitId] = useState<string | null>(null);
	const [nowMs] = useState(() => Date.now());

	useEffect(() => () => {
		if (hoverClearTimerRef.current !== null) window.clearTimeout(hoverClearTimerRef.current);
	}, []);

	const layout = useMemo(() => {
		if (pendingPatch) {
			return computeCurriculumFolioWithPatch({
				curriculumId,
				milestones,
				units,
				pendingPatch,
				upNextUnitIds,
				spacedRevisitsEnabled,
				nowMs,
			});
		}
		return computeCurriculumFolioLayout({
			milestones,
			units,
			upNextUnitIds,
			spacedRevisitsEnabled,
			nowMs,
		});
	}, [curriculumId, milestones, units, pendingPatch, upNextUnitIds, spacedRevisitsEnabled, nowMs]);

	const [collapsed, setCollapsed] = useState<Set<string>>(() => {
		const saved = readSavedFolded(curriculumId);
		if (saved) return saved;
		if (units.length > 12) {
			const auto = new Set<string>();
			for (const ch of layout.chapters) {
				if (ch.allCompleted && !ch.hasActiveFrontier && !ch.hasDueRevisit) {
					auto.add(ch.id);
				}
			}
			return auto;
		}
		return new Set();
	});

	const upNextSet = useMemo(() => new Set(upNextUnitIds), [upNextUnitIds]);
	const allLayoutUnits = useMemo(() => layout.steps.map((s) => s.unit), [layout.steps]);
	const unitCoords = useMemo(
		() => computeUnitDisplayCoords(milestones, allLayoutUnits),
		[milestones, allLayoutUnits],
	);

	const activeLineageUnitId = hoveredUnitId ?? selectedUnitId;
	const lineage = useMemo(
		() => computeStepLineage(activeLineageUnitId, allLayoutUnits),
		[activeLineageUnitId, allLayoutUnits],
	);

	const registerRowRef = useCallback(
		(unitId: string, el: HTMLButtonElement | null) => {
			if (el) rowRefs.current.set(unitId, el);
			else rowRefs.current.delete(unitId);
			if (!tileRefs) return;
			if (el) tileRefs.current.set(unitId, el);
			else tileRefs.current.delete(unitId);
		},
		[tileRefs],
	);

	const handleStageClick = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			if (selectedUnitId === null) return;
			const target = e.target as HTMLElement | null;
			if (target?.closest("button, a, li")) return;
			onSelectUnit(null);
		},
		[selectedUnitId, onSelectUnit],
	);

	const handleHoverChange = useCallback((unitId: string | null) => {
		if (hoverClearTimerRef.current !== null) {
			window.clearTimeout(hoverClearTimerRef.current);
			hoverClearTimerRef.current = null;
		}
		if (unitId !== null) {
			setHoveredUnitId(unitId);
		} else {
			hoverClearTimerRef.current = window.setTimeout(() => {
				hoverClearTimerRef.current = null;
				setHoveredUnitId(null);
			}, 50);
		}
	}, []);

	const toggle = useCallback(
		(groupId: string) => {
			setCollapsed((prev) => {
				const next = new Set(prev);
				if (next.has(groupId)) next.delete(groupId);
				else next.add(groupId);
				writeSavedFolded(curriculumId, next);
				return next;
			});
		},
		[curriculumId],
	);

	const chapterByUnitId = useMemo(() => {
		const map = new Map<string, string>();
		for (const s of layout.steps) map.set(s.unit.id, s.chapterId);
		return map;
	}, [layout.steps]);

	useEffect(() => {
		const mustOpen = new Set<string>();
		if (focusUnitId) {
			const ch = chapterByUnitId.get(focusUnitId);
			if (ch) mustOpen.add(ch);
		}
		if (selectedUnitId) {
			const ch = chapterByUnitId.get(selectedUnitId);
			if (ch) mustOpen.add(ch);
		}
		for (const ch of layout.chapters) {
			if (ch.patchHasChanges) mustOpen.add(ch.id);
		}
		if (mustOpen.size === 0) return;
		setCollapsed((prev) => {
			let changed = false;
			for (const id of mustOpen) {
				if (prev.has(id)) {
					changed = true;
					break;
				}
			}
			if (!changed) return prev;
			const next = new Set(prev);
			for (const id of mustOpen) next.delete(id);
			return next;
		});
	}, [focusUnitId, selectedUnitId, chapterByUnitId, layout.chapters]);

	const lastFocusedKeyRef = useRef<string | null>(null);
	useEffect(() => {
		if (!focusUnitId) return;
		const key = `${curriculumId}:${focusUnitId}`;
		if (lastFocusedKeyRef.current === key) return;
		const raf = requestAnimationFrame(() => {
			const el = rowRefs.current.get(focusUnitId);
			if (!el) return;
			lastFocusedKeyRef.current = key;
			scrollElementIntoScroller(scrollerRef.current, el);
			setArrivedUnitId(focusUnitId);
		});
		return () => cancelAnimationFrame(raf);
	}, [curriculumId, focusUnitId]);

	const lastSelectedScrollRef = useRef<string | null>(null);
	useEffect(() => {
		if (!selectedUnitId) {
			lastSelectedScrollRef.current = null;
			return;
		}
		if (lastSelectedScrollRef.current === selectedUnitId) return;
		const raf = requestAnimationFrame(() => {
			const el = rowRefs.current.get(selectedUnitId) ?? null;
			if (!el) return;
			lastSelectedScrollRef.current = selectedUnitId;
			scrollElementIntoScroller(scrollerRef.current, el, {
				onlyIfOutOfView: true,
			});
		});
		return () => cancelAnimationFrame(raf);
	}, [selectedUnitId]);

	useEffect(() => {
		if (!arrivedUnitId) return;
		const timer = window.setTimeout(() => setArrivedUnitId(null), 2200);
		return () => window.clearTimeout(timer);
	}, [arrivedUnitId]);

	return (
		<div
			ref={scrollerRef}
			data-testid="curriculum-mobile-accordion"
			onClick={handleStageClick}
			className="h-full w-full overflow-y-scroll [scrollbar-gutter:stable] bg-[var(--board)]"
		>
			<div className={cn(CURRICULUM_STAGE_COLUMN, "space-y-12 pb-24 pt-7")}>
				<PathOpeningBar
					goal={goal}
					dueRevisitCount={dueRevisitCount}
					onJumpToRevisit={onJumpToRevisit}
					revisitTestId="accordion-revisit-jump"
					readOnly={readOnly}
				/>

				{layout.chapters.map((chapter) => {
					const isCollapsed = collapsed.has(chapter.id);
					const flatSteps = chapter.tiers.flatMap((t) => t.steps);
					return (
						<section
							key={chapter.id}
							aria-label={`Chapter ${chapter.roman}: ${chapter.title}`}
						>
							<FolioChapterHeader
								chapter={chapter}
								collapsed={isCollapsed}
								hideSummary
								onToggle={toggle}
							/>

							{/* Negative-margin bleed gutter keeps every border, shadow, and focus outline 100% unclipped */}
							<DisclosureMotion
								open={!isCollapsed}
								className="-mx-2"
							>
								<ol className="space-y-1 px-2 pb-1 pt-2">
									{flatSteps.map((item, idx) => {
										const { unit, patchTag } = item;
										const isSelected = unit.id === selectedUnitId;
										const isUpNext = upNextSet.has(unit.id);
										const isPrimary = unit.id === layout.primaryFocusUnitId;
										const revisitCue = formatRevisitTemporalCue(unit, spacedRevisitsEnabled, nowMs);
										const revisitAlert = revisitCue !== null;
										const completed = isUnitCompletedStatus(unit.status);
										const isGhostNonSelectable = patchTag === "added" || patchTag === "removed";
										const showInlineDeskAction = isPrimary && !readOnly && !isGhostNonSelectable;
										const relation = resolveLineageRelation(unit.id, lineage);
										const isHeroFocus = relation === "focused" || isSelected;

										const restingCue = restingStatusWhisper(unit, isUpNext, isPrimary, revisitCue, patchTag);
										const lineageCue = resolveLineageCue(relation);

										const rowSurface =
											patchTag === "added"
												? "border-dashed border-[color-mix(in_oklab,var(--curr-solid,var(--tick))_70%,transparent)] bg-[color-mix(in_oklab,var(--curr-solid,var(--tick))_6%,var(--board-raised))]"
												: patchTag === "removed"
													? "border-dashed border-[var(--miss)]/60 bg-[color-mix(in_oklab,var(--miss)_5%,var(--board))] opacity-70"
													: patchTag === "updated"
														? "border-[color-mix(in_oklab,var(--curr-active,var(--ink))_50%,transparent)] bg-[color-mix(in_oklab,var(--curr-active,var(--ink))_7%,var(--board-raised))]"
														: isHeroFocus
															? "border-[var(--curr-active,var(--ink))] bg-[var(--board-raised)] shadow-xs"
															: relation === "unlock"
																? "border-transparent bg-[color-mix(in_oklab,var(--curr-unlock,var(--ink))_7%,var(--board))]"
																: relation === "prereq"
																	? "border-transparent bg-[color-mix(in_oklab,var(--curr-prereq,var(--chalk-soft))_6%,var(--board))]"
																	: showInlineDeskAction
																		? "border-[color-mix(in_oklab,var(--curr-active,var(--ink))_35%,var(--line))] bg-[var(--board-raised)]"
																		: "border-transparent bg-transparent";

										const launch = showInlineDeskAction
											? resolvePrimaryLaunch(unit, hasPriorLessonOf?.(unit.id) ?? false, revisitAlert)
											: null;

										return (
											<li
												key={unit.id}
												data-testid={showInlineDeskAction ? "syllabus-desk-slip" : undefined}
												onPointerEnter={() => handleHoverChange(unit.id)}
												onPointerLeave={() => handleHoverChange(null)}
												className={cn(
													"flex items-center gap-2 rounded-xl border shadow-[0_0_0_0px_transparent] transition-[opacity,border-color,background-color,box-shadow] duration-[180ms] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none",
													rowSurface,
													relation === "unrelated" ? "opacity-35" : "",
													unit.id === arrivedUnitId ? "lh-step-arrival" : "",
												)}
											>
												<button
													ref={(el) => registerRowRef(unit.id, el)}
													type="button"
													data-testid={`curriculum-mobile-unit-${unit.slug}`}
													aria-pressed={isSelected}
													aria-disabled={isGhostNonSelectable || undefined}
													onClick={() => {
														if (isGhostNonSelectable) return;
														onSelectUnit(isSelected ? null : unit.id);
													}}
													onFocus={() => handleHoverChange(unit.id)}
													onBlur={() => handleHoverChange(null)}
													className={cn(
														"group flex min-h-10 [@media(pointer:coarse)]:min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]",
														isGhostNonSelectable ? "cursor-default" : "",
													)}
												>
													<span className="shrink-0">
														<FolioStepMark
															unit={unit}
															isUpNext={isUpNext}
															revisitAlert={revisitAlert}
															patchTag={patchTag}
														/>
													</span>
													<span className="w-7 shrink-0 font-ui text-xs tabular-nums text-[var(--dust-faint)]">
														{unitCoords.get(unit.id)?.stepCode ?? `${chapter.index + 1}.${idx + 1}`}
													</span>
													<span
														className={cn(
															"min-w-0 truncate font-title text-[calc(var(--lh-prose-size)*0.89)] leading-snug",
															patchTag === "removed"
																? "line-through text-[var(--dust)]"
																: isHeroFocus
																	? "font-semibold text-[var(--chalk)]"
																	: completed
																		? "font-medium text-[var(--chalk-soft)]"
																		: isPrimary ||
																			  isUpNext ||
																			  unit.status === "in_progress" ||
																			  unit.status === "partial" ||
																			  unit.status === "explored" ||
																			  revisitAlert
																			? "font-semibold text-[var(--chalk)]"
																			: "font-medium text-[var(--chalk)]/92",
														)}
													>
														<ClassroomText variant="inline">{unit.title}</ClassroomText>
													</span>

													<span
														aria-hidden="true"
														className="hidden min-w-4 flex-1 border-b border-dotted border-[var(--line)]/65 sm:block"
													/>

													<span className="flex shrink-0 items-center gap-2">
														{unit.skyNodeIds.length > 0 ? (
															<Hint
																label={`${unit.skyNodeIds.length} ${unit.skyNodeIds.length === 1 ? "star" : "stars"} in Your Sky`}
																side="left"
															>
																<span className="inline-flex items-center gap-0.5 font-ui text-xs tabular-nums text-[var(--dust)]">
																	<SparklesIcon aria-hidden="true" className="size-3 text-[var(--curr-active,var(--ink))]/80" />
																	<span>{unit.skyNodeIds.length}</span>
																	<span className="sr-only">
																		{unit.skyNodeIds.length === 1 ? " Sky star" : " Sky stars"}
																	</span>
																</span>
															</Hint>
														) : null}
														<SmoothBaselineCue resting={restingCue} lineage={lineageCue} align="right" />
													</span>
												</button>

												{showInlineDeskAction && onLaunchUnit && launch ? (
													<button
														type="button"
														disabled={launchingAction !== null}
														data-testid="syllabus-desk-launch"
														onClick={() => onLaunchUnit(unit, launch.role)}
														className={cn(
															"mr-2 inline-flex h-7 [@media(pointer:coarse)]:min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 font-ui text-xs font-medium transition-[opacity,background-color,color,border-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:opacity-50",
															sheetOpen
																? "border border-[var(--line-strong)] bg-[var(--board)] text-[var(--chalk-soft)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]"
																: "bg-[var(--curr-active,var(--ink))] text-[var(--on-ink)] hover:opacity-90",
														)}
													>
														<span>{launchingAction !== null ? VOICE.curricula.creating : launch.label}</span>
														<ArrowRightIcon aria-hidden="true" className="size-3" />
													</button>
												) : null}
											</li>
										);
									})}
								</ol>
							</DisclosureMotion>
						</section>
					);
				})}
			</div>
		</div>
	);
}
