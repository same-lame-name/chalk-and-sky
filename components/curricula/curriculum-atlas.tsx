"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { cn } from "@/lib/utils";
import {
	computeCurriculumFolioLayout,
	computeCurriculumFolioWithPatch,
	computeStepLineage,
	computeTransitiveReduction,
	computeUnitDisplayCoords,
	type CurriculumMilestone,
	type CurriculumPendingPatch,
	type CurriculumSessionRole,
	type CurriculumUnit,
	type FolioChapter,
	type StepLineage,
} from "@/src/core";
import {
	CURRICULUM_STAGE_COLUMN,
	FolioChapterHeader,
	FolioStepCard,
	FolioTierConnector,
	PathOpeningBar,
	formatRevisitTemporalCue,
	readSavedFolded,
	resolveLineageRelation,
	scrollElementIntoScroller,
	writeSavedFolded,
} from "./curriculum-atlas-primitives";
import { FolioChapterConnectors } from "./folio-connectors";

export { formatRevisitTemporalCue } from "./curriculum-atlas-primitives";

export interface CurriculumAtlasProps {
	curriculumId: string;
	goal?: string;
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	upNextUnitIds: readonly string[];
	selectedUnitId: string | null;
	/** Optional initial step to scroll into view with a calm arrival wash (`?unit=` return). */
	focusUnitId?: string | null;
	/** When set, renders live Ghost Patch visual diff (`New`, `Updated`, `Removing`) directly inside chapters. */
	pendingPatch?: CurriculumPendingPatch | null;
	/** Whether timed Cepeda spaced revisit indicators are enabled in Settings. */
	spacedRevisitsEnabled?: boolean;
	/** Number of steps currently due for revisit (structural gaps + timed revisits when enabled). */
	dueRevisitCount?: number;
	/** Called when the learner clicks the `N to revisit` jump button. */
	onJumpToRevisit?: () => void;
	/** True when right `<SidebarPanel>` Step Sheet is docked open (keeps parallel grids uncramped). */
	sheetOpen?: boolean;
	/** Read-only draft preview posture (hides direct lesson launch CTA). */
	readOnly?: boolean;
	/** Direct 1-click launch from the single primary Desk Slip. */
	onLaunchUnit?: (unit: CurriculumUnit, role: CurriculumSessionRole) => void;
	/** Check whether a step already has a prior lesson (`Continue lesson` vs `Start lesson`). */
	hasPriorLessonOf?: (unitId: string) => boolean;
	/** Non-null while a launch request is in flight. */
	launchingAction?: "lesson" | "practice" | "skip_challenge" | "fresh_lesson" | "fresh_practice" | null;
	/** Called when a step is clicked (re-clicking selected step passes `null` to toggle closed). */
	onSelectUnit: (unitId: string | null) => void;
	/** Optional ref map so parent can restore keyboard focus to the exact step when Escape closes the Step sheet. */
	tileRefs?: React.MutableRefObject<Map<string, HTMLButtonElement>>;
}

function FolioChapterBody({
	chapter,
	isCollapsed,
	allUnits,
	reducedPrereqs,
	unitCoords,
	primaryFocusUnitId,
	selectedUnitId,
	upNextSet,
	unitById,
	lineage,
	spacedRevisitsEnabled,
	nowMs,
	hasPriorLessonOf,
	sheetOpen,
	arrivedUnitId,
	readOnly,
	launching,
	onSelectUnit,
	onLaunchUnit,
	onHoverChange,
	registerTileRef,
}: {
	chapter: FolioChapter;
	isCollapsed: boolean;
	allUnits: readonly CurriculumUnit[];
	reducedPrereqs: ReadonlyMap<string, readonly string[]>;
	unitCoords: ReadonlyMap<string, { readonly stepCode: string }>;
	primaryFocusUnitId: string | null;
	selectedUnitId: string | null;
	upNextSet: ReadonlySet<string>;
	unitById: ReadonlyMap<string, CurriculumUnit>;
	lineage: StepLineage | null;
	spacedRevisitsEnabled: boolean;
	nowMs: number;
	hasPriorLessonOf?: (unitId: string) => boolean;
	sheetOpen: boolean;
	arrivedUnitId: string | null;
	readOnly: boolean;
	launching: boolean;
	onSelectUnit: (unitId: string | null) => void;
	onLaunchUnit?: (unit: CurriculumUnit, role: CurriculumSessionRole) => void;
	onHoverChange: (unitId: string | null) => void;
	registerTileRef: (unitId: string, el: HTMLButtonElement | null) => void;
}) {
	const bodyRef = useRef<HTMLDivElement | null>(null);
	const layoutKey = `${chapter.id}:${isCollapsed ? "closed" : "open"}:${sheetOpen ? "sheet" : "full"}:${allUnits.length}`;

	return (
		<DisclosureMotion open={!isCollapsed} className="-mx-2">
			<div ref={bodyRef} className="relative space-y-10 px-2 pb-2 pt-4">
				<FolioChapterConnectors
					containerRef={bodyRef}
					chapterUnitIds={chapter.unitIds}
					allUnits={allUnits}
					reducedPrereqs={reducedPrereqs}
					lineage={lineage}
					layoutKey={layoutKey}
				/>
				{chapter.tiers.map((tier, tIdx) => {
					const tierGridClass =
						tier.steps.length === 1
							? cn("w-full max-w-[42rem]", !sheetOpen && "mx-auto")
							: tier.steps.length === 2
								? "grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2"
								: sheetOpen
									? "grid grid-cols-1 gap-x-7 gap-y-4 md:grid-cols-2"
									: "grid grid-cols-1 gap-x-7 gap-y-4 sm:grid-cols-2 lg:grid-cols-3";

					return (
						<Fragment key={`${chapter.id}-t${tier.tierIndex}`}>
							{tIdx > 0 && tier.isParallel ? <FolioTierConnector nextIsParallel /> : null}
							<div
								data-testid={`folio-tier-${chapter.id}-${tier.tierIndex}`}
								data-parallel={tier.isParallel ? "true" : undefined}
								className={cn("relative z-[1]", tierGridClass)}
							>
								{tier.steps.map((item) => {
									const { unit } = item;
									const prereqSummary = item.directPrereqIds
										.map((pid) => unitById.get(pid)?.title)
										.filter((t): t is string => Boolean(t))
										.join(", ");
									const revisitCue = formatRevisitTemporalCue(unit, spacedRevisitsEnabled, nowMs);
									const chapterSet = new Set(chapter.unitIds);
									const crossPrereqs = (reducedPrereqs.get(unit.id) ?? [])
										.filter((pid) => !chapterSet.has(pid))
										.map((pid) => unitCoords.get(pid)?.stepCode)
										.filter((c): c is string => Boolean(c));
									const crossUnlocks = allUnits
										.filter((other) => !chapterSet.has(other.id) && (reducedPrereqs.get(other.id) ?? []).includes(unit.id))
										.map((other) => unitCoords.get(other.id)?.stepCode)
										.filter((c): c is string => Boolean(c));
									return (
										<FolioStepCard
											key={unit.id}
											item={item}
											stepCode={unitCoords.get(unit.id)?.stepCode}
											crossChapterPrereqs={crossPrereqs}
											crossChapterUnlocks={crossUnlocks}
											isPrimaryFocus={unit.id === primaryFocusUnitId}
											isSelected={unit.id === selectedUnitId}
											isUpNext={upNextSet.has(unit.id)}
											revisitCue={revisitCue}
											lineageRelation={resolveLineageRelation(unit.id, lineage)}
											prereqSummary={prereqSummary}
											hasPriorLesson={hasPriorLessonOf?.(unit.id) ?? false}
											sheetOpen={sheetOpen}
											arrived={unit.id === arrivedUnitId}
											readOnly={readOnly}
											launching={launching}
											onSelectUnit={onSelectUnit}
											onLaunchUnit={onLaunchUnit}
											onHoverChange={onHoverChange}
											registerRef={registerTileRef}
										/>
									);
								})}
							</div>
						</Fragment>
					);
				})}
			</div>
		</DisclosureMotion>
	);
}

/**
 * Chalk & Sky Vertical Study Folio (`workbench.db v5`):
 *  - Full-bleed scroller with permanently reserved transparent scrollbar gutter (`overflow-y-scroll`)
 *    so folding/unfolding chapters causes literally 0.000px horizontal layout shift.
 *  - Golden-ratio chapter hierarchy (`1.28×` Literata chapter masthead -> `1.0×` Desk Slip ->
 *    `0.92×` standard step -> `0.78×` summary teaser -> `12px` silky cross-faded cue).
 *  - Complete, unclipped outlines via in-box `border` + breathing inner gutter inside `<DisclosureMotion>`.
 *  - Silky hover transitions with 50ms pointer-exit grace so gliding across step gaps never flickers.
 */
export function CurriculumAtlas({
	curriculumId,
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
}: CurriculumAtlasProps) {
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const localTileRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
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

	const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(() => {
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

	const toggleChapter = useCallback(
		(chapterId: string) => {
			setCollapsedChapters((prev) => {
				const next = new Set(prev);
				if (next.has(chapterId)) next.delete(chapterId);
				else next.add(chapterId);
				writeSavedFolded(curriculumId, next);
				return next;
			});
		},
		[curriculumId],
	);

	const chapterByUnitId = useMemo(() => {
		const map = new Map<string, string>();
		for (const step of layout.steps) map.set(step.unit.id, step.chapterId);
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
		setCollapsedChapters((prev) => {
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
			const el = localTileRefs.current.get(focusUnitId);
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
			const el = localTileRefs.current.get(selectedUnitId) ?? null;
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

	const upNextSet = useMemo(() => new Set(upNextUnitIds), [upNextUnitIds]);
	const allLayoutUnits = useMemo(() => layout.steps.map((s) => s.unit), [layout.steps]);
	const unitById = useMemo(
		() => new Map(layout.steps.map((s) => [s.unit.id, s.unit])),
		[layout.steps],
	);
	const unitCoords = useMemo(
		() => computeUnitDisplayCoords(milestones, allLayoutUnits),
		[milestones, allLayoutUnits],
	);
	const reducedPrereqs = useMemo(
		() => computeTransitiveReduction(allLayoutUnits),
		[allLayoutUnits],
	);

	const activeLineageUnitId = hoveredUnitId ?? selectedUnitId;
	const lineage = useMemo(
		() => computeStepLineage(activeLineageUnitId, allLayoutUnits),
		[activeLineageUnitId, allLayoutUnits],
	);

	const registerTileRef = useCallback(
		(unitId: string, el: HTMLButtonElement | null) => {
			if (el) localTileRefs.current.set(unitId, el);
			else localTileRefs.current.delete(unitId);
			if (!tileRefs) return;
			if (el) tileRefs.current.set(unitId, el);
			else tileRefs.current.delete(unitId);
		},
		[tileRefs],
	);

	// 50ms hover-exit grace keeps gliding across card gutters silky without flashing back to rest.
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

	const handleStageClick = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			if (selectedUnitId === null) return;
			const target = e.target as HTMLElement | null;
			if (target?.closest("button, a, [data-atlas-step-id]")) return;
			onSelectUnit(null);
		},
		[selectedUnitId, onSelectUnit],
	);

	return (
		<div
			ref={scrollerRef}
			data-testid="curriculum-study-atlas"
			role="region"
			aria-label="Curriculum study folio"
			onClick={handleStageClick}
			className="h-full w-full overflow-y-scroll [scrollbar-gutter:stable] bg-[var(--board)]"
		>
			<div className={cn(CURRICULUM_STAGE_COLUMN, "space-y-12 pb-24 pt-7")}>
				<PathOpeningBar
					goal={goal}
					dueRevisitCount={dueRevisitCount}
					onJumpToRevisit={onJumpToRevisit}
					readOnly={readOnly}
				/>

				{layout.chapters.map((chapter) => {
					const isCollapsed = collapsedChapters.has(chapter.id);
					return (
						<section
							key={chapter.id}
							aria-label={`Chapter ${chapter.roman}: ${chapter.title}`}
							data-testid={`atlas-chapter-${chapter.id}`}
						>
							<FolioChapterHeader
								chapter={chapter}
								collapsed={isCollapsed}
								onToggle={toggleChapter}
							/>

							<FolioChapterBody
								chapter={chapter}
								isCollapsed={isCollapsed}
								allUnits={allLayoutUnits}
								reducedPrereqs={reducedPrereqs}
								unitCoords={unitCoords}
								primaryFocusUnitId={layout.primaryFocusUnitId}
								selectedUnitId={selectedUnitId}
								upNextSet={upNextSet}
								unitById={unitById}
								lineage={lineage}
								spacedRevisitsEnabled={spacedRevisitsEnabled}
								nowMs={nowMs}
								hasPriorLessonOf={hasPriorLessonOf}
								sheetOpen={sheetOpen}
								arrivedUnitId={arrivedUnitId}
								readOnly={readOnly}
								launching={launchingAction !== null}
								onSelectUnit={onSelectUnit}
								onLaunchUnit={onLaunchUnit}
								onHoverChange={handleHoverChange}
								registerTileRef={registerTileRef}
							/>
						</section>
					);
				})}
			</div>
		</div>
	);
}
