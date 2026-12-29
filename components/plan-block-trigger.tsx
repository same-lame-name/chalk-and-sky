"use client";

import type { PlanBlockData } from "@/src/core";
import { ClassroomText } from "@/components/classroom-text";
import { Hint } from "@/components/ui/hint";
import { TeacherMark } from "@/components/teacher-mark";
import { VOICE } from "@/components/teacher-voice";

/**
 * Lightweight inline plan trigger inside the transcript (zero Dagre/SVG imports):
 * keeps `dagre-d3-es` + `d3-shape` strictly behind `next/dynamic` on PlanPopup.
 */
export function PlanBlock({ data, onOpen }: { data: PlanBlockData; onOpen: () => void }) {
	const n = data.nodes.length;
	const currentNode = data.nodes.find((node) => node.status === "current");
	return (
		<Hint label={VOICE.plan.openFull} side="bottom">
			<button
				type="button"
				data-testid="plan-block-full"
				aria-label={VOICE.plan.openFull}
				onClick={onOpen}
				className="lh-no-drag inline-flex cursor-pointer items-baseline gap-2 py-1 text-left font-prose text-base italic text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
			>
				<TeacherMark kind="plan-current" size="sm" />
				<span>
					{n > 0 ? (
						<>
							We mapped {n} {n === 1 ? "step" : "steps"}
							{currentNode ? (
								<>
									{" · "}
									<ClassroomText variant="inline">{currentNode.title}</ClassroomText>
								</>
							) : null}
							{" — open full map"}
						</>
					) : (
						"Open full map"
					)}
				</span>
			</button>
		</Hint>
	);
}
