"use client";

import type { CSSProperties } from "react";
import { AlertCircleIcon, FileTextIcon } from "lucide-react";
import { BoardActivityDrawer, BoardActivityRow } from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import {
	deriveObjectiveVisualState,
	type ChatCurriculumBreadcrumb,
	type ObjectiveVisualState,
	type UnitRoomObjectiveItem,
	type UnitRoomSnapshot,
} from "@/src/core";

/**
 * Shared 4-state non-color-only objective mark (`WCAG 1.4.1 & 1.4.11`).
 * Reused across `CurriculumContextCard` ("From your path") and `CurriculumStepSheet`
 * ("What this covers") so every room speaks the exact same visual grammar.
 */
export function ObjectiveStateMark({
	visualState,
	testId,
}: {
	visualState: ObjectiveVisualState;
	testId?: string;
}) {
	if (visualState === "solid") {
		return (
			<span
				data-testid={testId}
				style={{ "--tick": "var(--curr-solid, var(--tick))" } as CSSProperties}
				className="inline-flex shrink-0 items-center justify-center"
			>
				<TeacherMark kind="tick" size="sm" srText={VOICE.curricula.objectiveStates.solid} />
			</span>
		);
	}
	if (visualState === "gap") {
		return (
			<span
				data-testid={testId}
				className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--curr-revisit,var(--caution))]"
			>
				<AlertCircleIcon aria-hidden="true" className="size-3.5" />
				<span className="sr-only">{VOICE.curricula.objectiveStates.gap}</span>
			</span>
		);
	}
	if (visualState === "lesson_covered") {
		return (
			<span
				data-testid={testId}
				className="inline-flex shrink-0 items-center justify-center text-[var(--chalk-soft)]"
			>
				<TeacherMark
					kind="plan-visited"
					size="sm"
					srText={VOICE.curricula.objectiveStates.lesson_covered}
				/>
			</span>
		);
	}
	return (
		<span
			data-testid={testId}
			className="inline-flex size-4 shrink-0 select-none items-center justify-center font-ui text-xs text-[var(--dust)]"
		>
			<span aria-hidden="true">—</span>
			<span className="sr-only">{VOICE.curricula.objectiveStates.unseen}</span>
		</span>
	);
}

/**
 * Curriculum path-context card — exact Tier 3 twin of `<GraphContextCard />`
 * (`From your Sky · N ideas · M connections`).
 *
 * Consumes live `UnitRoomSnapshot` (`Obs. #7`): displays live `tabular-nums`
 * `k of N solid` progress in its collapsed header and 4-state non-color-only
 * objective marks inside the drawer.
 */
export function CurriculumContextCard({
	unitRoom,
	breadcrumb,
}: {
	unitRoom?: UnitRoomSnapshot | null;
	breadcrumb?: ChatCurriculumBreadcrumb | null;
}) {
	const curriculumId = unitRoom?.curriculumId ?? breadcrumb?.curriculumId ?? "";
	const curriculumTitle = unitRoom?.curriculumTitle ?? breadcrumb?.curriculumTitle ?? "";
	const unitId = unitRoom?.unitId ?? breadcrumb?.unitId ?? "";
	const unitSummary = unitRoom?.unitSummary ?? breadcrumb?.unitSummary ?? "";
	const prereqs = unitRoom?.prereqTitles ?? breadcrumb?.prereqTitles ?? [];
	const materialCount = unitRoom?.materialCount ?? breadcrumb?.materialCount ?? 0;

	const goals: readonly UnitRoomObjectiveItem[] = unitRoom
		? unitRoom.objectives
		: (breadcrumb?.objectives ?? []).map((o) => ({
				id: o.id,
				text: o.text,
				status: o.status,
				visualState: deriveObjectiveVisualState(o, breadcrumb?.unitStatus ?? "not_started"),
			}));
	const demonstratedCount = unitRoom
		? unitRoom.demonstratedCount
		: goals.filter((o) => o.status === "demonstrated").length;
	const totalObjectives = unitRoom ? unitRoom.totalObjectives : goals.length;

	const metaParts: string[] = [];
	if (totalObjectives > 0) {
		metaParts.push(
			unitRoom || demonstratedCount > 0
				? VOICE.curricula.goalsSolidCount(demonstratedCount, totalObjectives)
				: `${totalObjectives} ${totalObjectives === 1 ? "goal" : "goals"}`,
		);
	}
	if (materialCount > 0) {
		metaParts.push(`${materialCount} ${materialCount === 1 ? "material" : "materials"}`);
	}
	const metaText = metaParts.length > 0 ? metaParts.join(" · ") : curriculumTitle;

	return (
		<BoardActivityRow
			state="expandable"
			testId="curriculum-context-card"
			buttonTestId="curriculum-context-toggle"
			disclosureKey={`curriculum-ctx:${curriculumId}:${unitId}`}
			label={VOICE.curricula.fromYourPath}
			statusNote={<span className="tabular-nums">{metaText}</span>}
		>
			<BoardActivityDrawer testId="curriculum-context-body" className="space-y-3">
				{unitSummary ? (
					<p className="lh-prose text-[var(--chalk-soft)]">
						<ClassroomText variant="inline">{unitSummary}</ClassroomText>
					</p>
				) : null}

				{goals.length > 0 ? (
					<ul className="space-y-2" data-testid="curriculum-context-goals">
						{goals.map((obj) => (
							<li
								key={obj.id}
								data-objective-id={obj.id}
								data-objective-visual-state={obj.visualState}
								className="flex items-start gap-2.5"
							>
								<span className="mt-0.5 shrink-0">
									<ObjectiveStateMark
										visualState={obj.visualState}
										testId={`context-goal-mark-${obj.id}`}
									/>
								</span>
								<span
									className={cn(
										"lh-prose min-w-0 flex-1",
										obj.visualState === "solid" ? "text-[var(--chalk)]" : "text-[var(--chalk-soft)]",
									)}
								>
									<ClassroomText variant="inline">{obj.text}</ClassroomText>
								</span>
							</li>
						))}
					</ul>
				) : null}

				{prereqs.length > 0 || materialCount > 0 ? (
					<div className="space-y-1.5 border-t border-[var(--line)] pt-2.5 font-ui text-xs text-[var(--dust)]">
						{prereqs.length > 0 ? (
							<p>
								<span className="font-medium text-[var(--chalk-soft)]">{VOICE.curricula.buildsOn}: </span>
								<ClassroomText variant="inline">{prereqs.join(", ")}</ClassroomText>
							</p>
						) : null}
						{materialCount > 0 ? (
							<p className="inline-flex items-center gap-1.5">
								<FileTextIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--dust)]" />
								<span>
									{materialCount} attached {materialCount === 1 ? "material" : "materials"} available to your teacher
								</span>
							</p>
						) : null}
					</div>
				) : null}
			</BoardActivityDrawer>
		</BoardActivityRow>
	);
}
