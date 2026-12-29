"use client";

import { useEffect, useState } from "react";
import { ClassroomText } from "@/components/classroom-text";
import { SidebarPanel } from "@/components/sidebar-panel";
import {
	isSessionBeforeReset,
	isUnitCompletedStatus,
	SIDEBAR_PHYSICS,
	type CurriculumMilestone,
	type CurriculumProblem,
	type CurriculumSessionRole,
	type CurriculumUnit,
	type CurriculumUnitSessionLink,
	type SidebarMode,
} from "@/src/core";
import { CurriculumStepSheetBody, StepSheetOverflowButton } from "./curriculum-step-sheet";

export interface CurriculumStepSidebarProps {
	currentRevision: number;
	milestones?: readonly CurriculumMilestone[];
	selectedUnit: CurriculumUnit | null;
	allUnits: readonly CurriculumUnit[];
	upNextUnitIds: readonly string[];
	sessions: readonly CurriculumUnitSessionLink[];
	problemsByUnit?: Readonly<Record<string, readonly CurriculumProblem[]>>;
	skyNodeNames?: Readonly<Record<string, string>>;
	spacedRevisitsEnabled: boolean;
	nowMs: number;
	sidebarMode: SidebarMode;
	sidebarMounted: boolean;
	initialWidthPx?: number | null;
	launchingAction: "lesson" | "practice" | "skip_challenge" | "fresh_lesson" | "fresh_practice" | null;
	hasPriorLessonOf: (unitId: string) => boolean;
	onClose: () => void;
	onLaunchUnit: (
		unit: CurriculumUnit,
		role: CurriculumSessionRole,
		opts?: { fresh?: boolean; problemId?: string },
	) => void;
	onUnitPatch: (unitId: string, body: Record<string, unknown>) => void;
	onBypassUnit: (unitId: string) => void;
	onDiscussStep: (unit: CurriculumUnit) => void;
	onSelectUnit: (unitId: string) => void;
}

/**
 * Right-hand `<SidebarPanel side="right">` host for the Curriculum Step Sheet:
 * - Passes `wcoTopClearance={sidebarMode === "overlay"}` (zero inline dead WCO void below TopBar).
 * - Retains the previously selected unit across the close glide (`retainedUnit`) so content
 *   never flashes blank during `--lh-dur-close`.
 * - Forwards SSR `initialWidthPx` so resized right panels never snap on first paint.
 */
export function CurriculumStepSidebar({
	currentRevision,
	milestones = [],
	selectedUnit,
	allUnits,
	upNextUnitIds,
	sessions,
	problemsByUnit,
	skyNodeNames,
	spacedRevisitsEnabled,
	nowMs,
	sidebarMode,
	sidebarMounted,
	initialWidthPx = null,
	launchingAction,
	hasPriorLessonOf,
	onClose,
	onLaunchUnit,
	onUnitPatch,
	onBypassUnit,
	onDiscussStep,
	onSelectUnit,
}: CurriculumStepSidebarProps) {
	const [retainedUnit, setRetainedUnit] = useState<CurriculumUnit | null>(selectedUnit);

	useEffect(() => {
		if (selectedUnit) setRetainedUnit(selectedUnit);
	}, [selectedUnit]);

	// Keep retainedUnit fresh if snapshot updates while open/closing.
	const displayUnit =
		selectedUnit ??
		(retainedUnit ? allUnits.find((u) => u.id === retainedUnit.id) ?? retainedUnit : null);

	const hasPriorLesson = displayUnit ? hasPriorLessonOf(displayUnit.id) : false;
	const hasVisibleRevisit = displayUnit
		? Boolean(displayUnit.revisitFlaggedReason) ||
			(isUnitCompletedStatus(displayUnit.status) &&
				spacedRevisitsEnabled &&
				Boolean(displayUnit.revisitDueAt) &&
				Date.parse(displayUnit.revisitDueAt!) <= nowMs)
		: false;
	const hasActivePractice = displayUnit
		? sessions.some(
				(s) =>
					s.unitId === displayUnit.id &&
					s.role === "practice" &&
					!isSessionBeforeReset(s.createdAt, displayUnit.resetAtMs) &&
					!s.practiceSummary?.ended &&
					(!isUnitCompletedStatus(displayUnit.status) || (s.practiceSummary?.concludedCount ?? 0) === 0),
			)
		: false;

	return (
		<SidebarPanel
			side="right"
			open={selectedUnit !== null}
			mode={sidebarMode}
			mounted={sidebarMounted}
			widthPx={SIDEBAR_PHYSICS.rightWidthPx}
			initialWidthPx={initialWidthPx}
			ariaLabel={displayUnit ? displayUnit.title : "Step details"}
			testId="curriculum-step-panel"
			scrimTestId="curriculum-step-scrim"
			onClose={onClose}
			wcoTopClearance={sidebarMode === "overlay"}
			title={
				displayUnit ? (
					<h2 className="lh-chrome-title text-[calc(var(--lh-prose-size)*1.16)] leading-[1.26] text-[var(--chalk)]">
						<ClassroomText variant="inline">{displayUnit.title}</ClassroomText>
					</h2>
				) : undefined
			}
			headerActions={
				displayUnit ? (
					<StepSheetOverflowButton
						unit={displayUnit}
						hasPriorLesson={hasPriorLesson}
						hasActivePractice={hasActivePractice}
						hasVisibleRevisit={hasVisibleRevisit}
						busy={launchingAction !== null}
						onStartFreshLesson={() => onLaunchUnit(displayUnit, "lesson", { fresh: true })}
						onStartFreshPractice={() => onLaunchUnit(displayUnit, "practice", { fresh: true })}
						onTestOut={() => onLaunchUnit(displayUnit, "skip_challenge")}
						onMarkExplored={() => onUnitPatch(displayUnit.id, { status: "explored" })}
						onSkipForNow={() => onBypassUnit(displayUnit.id)}
						onDismissRevisit={() => onUnitPatch(displayUnit.id, { action: "dismiss_revisit" })}
						onResetProgress={() => onUnitPatch(displayUnit.id, { action: "reset" })}
					/>
				) : undefined
			}
		>
			{displayUnit ? (
				<CurriculumStepSheetBody
					currentRevision={currentRevision}
					milestones={milestones}
					unit={displayUnit}
					allUnits={allUnits}
					upNextUnitIds={upNextUnitIds}
					sessions={sessions}
					unitProblems={problemsByUnit?.[displayUnit.id] ?? []}
					skyNodeNames={skyNodeNames}
					spacedRevisitsEnabled={spacedRevisitsEnabled}
					launchingAction={launchingAction}
					onLaunch={(role, opts) => onLaunchUnit(displayUnit, role, opts)}
					onDismissRevisit={() => onUnitPatch(displayUnit.id, { action: "dismiss_revisit" })}
					onDiscussStep={() => onDiscussStep(displayUnit)}
					onSelectUnit={onSelectUnit}
				/>
			) : null}
		</SidebarPanel>
	);
}
