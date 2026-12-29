"use client";

import { useMemo, useState } from "react";
import { ChevronRightIcon, Maximize2Icon, MessageSquareIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import {
	chapterRoman,
	groupUnitsByMilestone,
	type CurriculumMilestone,
	type CurriculumUnit,
} from "@/src/core";

export interface CurriculumShapingOutlineProps {
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	onOpenFullMap: () => void;
	onAskToTweak: (unit: CurriculumUnit) => void;
}

/**
 * Calm borderless vertical timeline inside Shaping's `<CompanionSidebar>`,
 * matching `PlanSlot` ("Today's plan") in visual grammar, rhythm, and typography:
 *  - Quiet chapter heading (`Roman` + Literata `font-title`) with dashed vertical rail.
 *  - Borderless step rows with subtle timeline dots (zero pill-box walls, zero false-radio circles).
 *  - Expanding a step reveals its Teacher-serif summary (`.lh-prose.lh-drawer-prose`),
 *    read-only syllabus dashes for goals, and a quiet `Ask to tweak` composer seed.
 */
export function CurriculumShapingOutline({
	milestones,
	units,
	onOpenFullMap,
	onAskToTweak,
}: CurriculumShapingOutlineProps) {
	const groups = useMemo(() => groupUnitsByMilestone(milestones, units), [milestones, units]);
	const [expandedUnitId, setExpandedUnitId] = useState<string | null>(null);

	return (
		<div data-testid="curriculum-shaping-outline" className="flex h-full min-h-0 flex-col font-ui">
			<div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)]/70 px-5 py-2.5">
				<span className="text-xs tabular-nums text-[var(--dust)]">
					{units.length} {units.length === 1 ? "step" : "steps"} · {groups.length}{" "}
					{groups.length === 1 ? "chapter" : "chapters"}
				</span>
				<button
					type="button"
					data-testid="shaping-view-full-map"
					onClick={onOpenFullMap}
					className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-transparent px-2.5 font-ui text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--board)] hover:text-[var(--chalk)]"
				>
					<Maximize2Icon aria-hidden="true" className="size-3 text-[var(--dust)]" />
					<span>{VOICE.curricula.viewFullMap}</span>
				</button>
			</div>

			<div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-8 pt-4">
				{groups.map((group, groupIdx) => (
					<section key={group.id} aria-label={group.title} className="space-y-2">
						<div className="flex items-baseline gap-2">
							<span className="shrink-0 font-ui text-xs font-medium text-[var(--dust)]">
								{chapterRoman(groupIdx)}
							</span>
							<h3 className="font-title text-[length:var(--lh-ui-group)] font-semibold leading-snug text-[var(--chalk)]">
								<ClassroomText variant="inline">{group.title}</ClassroomText>
							</h3>
						</div>

						<ol className="relative m-0 list-none p-0">
							{group.units.length > 1 && (
								<span
									aria-hidden="true"
									className="pointer-events-none absolute bottom-3 left-[7px] top-3 border-l-[1.5px] border-dashed border-[var(--line-strong)] opacity-60"
								/>
							)}
							{group.units.map((unit) => {
								const expanded = expandedUnitId === unit.id;
								return (
									<li key={unit.id} className="relative py-[5px]">
										<button
											type="button"
											aria-expanded={expanded}
											data-testid={`shaping-outline-step-${unit.slug}`}
											onClick={() => setExpandedUnitId(expanded ? null : unit.id)}
											className="group flex w-full cursor-pointer items-start gap-3 rounded-md py-0.5 text-left transition-colors"
										>
											<span
												aria-hidden="true"
												className="relative z-[1] mt-[5px] flex size-[15px] shrink-0 items-center justify-center bg-[var(--board-raised)]"
											>
												<span
													className={cn(
														"size-[7px] rounded-full border transition-colors",
														expanded
															? "border-[var(--ink)] bg-[var(--ink)]"
															: "border-[var(--line-strong)] bg-[var(--board-raised)] group-hover:border-[var(--chalk)]",
													)}
												/>
											</span>
											<span
												className={cn(
													"min-w-0 flex-1 font-ui text-sm leading-[1.4] transition-colors",
													expanded
														? "font-medium text-[var(--chalk)]"
														: "text-[var(--chalk-soft)] group-hover:text-[var(--chalk)]",
												)}
											>
												<ClassroomText variant="inline">{unit.title}</ClassroomText>
											</span>
											<ChevronRightIcon
												aria-hidden="true"
												className={cn(
													"mt-1 size-3.5 shrink-0 text-[var(--dust-faint)] opacity-0 transition-[transform,opacity,color] group-hover:opacity-100 group-hover:text-[var(--chalk)]",
													DISCLOSURE_CHEVRON_CLASS,
													expanded && "rotate-90 opacity-100 text-[var(--ink)]",
												)}
											/>
										</button>

										<DisclosureMotion open={expanded} unmountWhenClosed>
											<div className="ml-[27px] mt-1.5 space-y-2.5 border-l border-[var(--line)]/70 pb-1.5 pl-3">
												{unit.summary && (
													<p className="lh-prose lh-drawer-prose text-[var(--chalk-soft)]">
														<ClassroomText variant="inline">{unit.summary}</ClassroomText>
													</p>
												)}
												{unit.objectives.length > 0 && (
													<ul className="space-y-1">
														{unit.objectives.map((o) => (
															<li
																key={o.id}
																className="lh-prose lh-drawer-prose flex items-baseline gap-2 text-[var(--dust)]"
															>
																<span aria-hidden="true" className="shrink-0 select-none text-[var(--dust-faint)]">
																	—
																</span>
																<span>
																	<ClassroomText variant="inline">{o.text}</ClassroomText>
																</span>
															</li>
														))}
													</ul>
												)}
												<button
													type="button"
													data-testid={`shaping-ask-tweak-${unit.slug}`}
													onClick={() => onAskToTweak(unit)}
													className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 font-ui text-xs font-medium text-[var(--chalk-soft)] transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--ink)]"
												>
													<MessageSquareIcon aria-hidden="true" className="size-3 text-[var(--ink)]" />
													<span>{VOICE.curricula.askToTweak}</span>
												</button>
											</div>
										</DisclosureMotion>
									</li>
								);
							})}
						</ol>
					</section>
				))}
			</div>
		</div>
	);
}
