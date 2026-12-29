"use client";

import { BoardActivityDrawer } from "@/components/board-activity-row";
import { Fold } from "@/components/fold";
import { ClassroomText } from "@/components/classroom-text";
import { parseProbeDoneInput, resolveSettledDisclosure, type ProbeDoneResult } from "@/src/core";

/**
 * The probe conclusion milestone (teacher-at-work-and-on-board.md §3.3 row 7,
 * unified onto `.lh-drawer-prose` `<BoardActivityDrawer />` in Initiative 19):
 * Calm classroom `<Fold>` right above `PhaseDivider` — shut by default
 * (*Where you stand · N strands mapped*), expanding into the shared subordinate
 * drawer scale so diagnostic notes stay calm beneath active Teacher prose.
 */
export function ProbeDoneCard({ part }: { part: { input?: unknown; output?: unknown; state?: unknown } }) {
	const output = part.output as ProbeDoneResult | undefined;
	const state = typeof part.state === "string" ? part.state : "";

	const input = parseProbeDoneInput(part.input);
	const assessment = input?.assessment;
	const strands = assessment && Array.isArray(assessment.strands) ? assessment.strands : null;

	const note =
		output && !output.ok
			? `The prober retried: ${output.error}`
			: state === "output-error"
				? "The assessment was malformed — the prober retried with a corrected one."
				: !strands
					? "Writing the assessment…"
					: null;

	if (note || !strands) {
		return (
			<div data-testid="probe-done-card" className="my-2 px-1">
				<p className="lh-aside">{note}</p>
			</div>
		);
	}

	const policy = resolveSettledDisclosure({ kind: "probe-done" });
	const countLabel = `${strands.length} strand${strands.length === 1 ? "" : "s"} mapped`;

	return (
		<Fold
			testId="probe-done-card"
			defaultOpen={policy.defaultOpen}
			className="my-1"
			summary={
				<>
					Where you stand
					<span aria-hidden="true" className="mx-1.5 text-[var(--dust-faint)]">·</span>
					{countLabel}
				</>
			}
		>
			<BoardActivityDrawer className="mt-1.5 divide-y divide-[var(--line)] py-1.5">
				{strands.map((s, i) => (
					<div key={i} className="py-2.5 first:pt-1 last:pb-1">
						<div className="lh-prose font-medium text-[var(--chalk)]">
							<ClassroomText className="text-[length:inherit]! font-[inherit]! leading-[inherit]! [&>*]:m-0">
								{s.strand}
							</ClassroomText>
						</div>
						<div className="mt-1 lh-prose text-[var(--chalk-soft)]">
							<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*]:m-0">
								{s.assessment}
							</ClassroomText>
						</div>
					</div>
				))}
				{assessment?.summary && (
					<div className="py-2.5 last:pb-1">
						<div className="lh-prose text-[var(--dust)]">
							<ClassroomText className="text-[length:inherit]! leading-[inherit]! [&>*]:m-0">
								{assessment.summary}
							</ClassroomText>
						</div>
					</div>
				)}
			</BoardActivityDrawer>
		</Fold>
	);
}
