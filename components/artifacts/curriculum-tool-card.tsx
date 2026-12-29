"use client";

import { CheckCircle2Icon } from "lucide-react";
import { BoardActivityDrawer, BoardActivityRow } from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { Fold } from "@/components/fold";
import { chapterRoman, type ArtifactPartProps } from "@/src/core";

interface DraftMilestoneInput {
	id?: string;
	title?: string;
}

interface DraftUnitInput {
	slug?: string;
	title?: string;
	milestoneId?: string | null;
}

interface DraftToolInput {
	title?: string;
	goal?: string;
	milestones?: DraftMilestoneInput[];
	units?: DraftUnitInput[];
}

interface PatchToolInput {
	summary?: string;
	operations?: Array<{ op?: string; slug?: string; title?: string }>;
}

interface PatchToolDetails {
	pendingPatch?: {
		summary?: string;
		diffPreview?: {
			addedUnitSlugs?: string[];
			updatedUnitSlugs?: string[];
			removedUnitSlugs?: string[];
			edgesChanged?: boolean;
		};
	};
}

interface SkipVerifiedInput {
	evidence?: Array<{ objectiveId?: string; note?: string }>;
}

/**
 * Calm classroom landmark for `curriculum_propose_draft` — replaces raw JSON
 * `ToolCallCard` dumps with Chalk & Sky's native `<Fold>` + `<BoardActivityDrawer>`
 * register matching `ProbeDoneCard`.
 */
export function CurriculumDraftCard({ part }: ArtifactPartProps) {
	const state = typeof part.state === "string" ? part.state : "";
	const input = (part.input && typeof part.input === "object" ? part.input : {}) as DraftToolInput;
	const details = (part.output && typeof part.output === "object"
		? part.output
		: null) as { title?: string; unitCount?: number; milestoneCount?: number } | null;

	if (state === "output-error") {
		return (
			<BoardActivityRow
				state="note"
				testId="curriculum-draft-card"
				label="The path draft needed a small fix — trying again"
			/>
		);
	}

	const units = Array.isArray(input.units)
		? input.units.filter((u): u is DraftUnitInput => Boolean(u && typeof u === "object"))
		: [];
	const milestones = Array.isArray(input.milestones)
		? input.milestones.filter((m): m is DraftMilestoneInput => Boolean(m && typeof m === "object"))
		: [];
	const unitCount = details?.unitCount ?? units.length;
	const chapterCount = details?.milestoneCount ?? milestones.length;
	const countLabel =
		chapterCount > 0
			? `${unitCount} ${unitCount === 1 ? "step" : "steps"} across ${chapterCount} ${chapterCount === 1 ? "chapter" : "chapters"}`
			: `${unitCount} ${unitCount === 1 ? "step" : "steps"}`;

	if (units.length === 0) {
		return (
			<BoardActivityRow
				state="note"
				testId="curriculum-draft-card"
				label="Sketched your path"
				meta={unitCount > 0 ? countLabel : undefined}
			/>
		);
	}

	const grouped =
		milestones.length > 0
			? milestones.map((m, idx) => ({
					key: m.id ?? `ch-${idx}`,
					roman: chapterRoman(idx),
					title: m.title ?? `Chapter ${idx + 1}`,
					units: units.filter((u) => u.milestoneId === m.id),
				}))
			: [{ key: "all", roman: chapterRoman(0), title: input.title ?? "Path", units }];

	const unassigned =
		milestones.length > 0
			? units.filter((u) => !u.milestoneId || !milestones.some((m) => m.id === u.milestoneId))
			: [];
	if (unassigned.length > 0) {
		grouped.push({ key: "other", roman: chapterRoman(grouped.length), title: "Additional steps", units: unassigned });
	}

	return (
		<Fold
			testId="curriculum-draft-card"
			defaultOpen={false}
			className="my-1"
			summary={
				<>
					Sketched your path
					<span aria-hidden="true" className="mx-1.5 text-[var(--dust-faint)]">·</span>
					{countLabel}
				</>
			}
		>
			<BoardActivityDrawer className="mt-1.5 space-y-3 py-2">
				{grouped
					.filter((g) => g.units.length > 0)
					.map((g) => (
						<div key={g.key} className="space-y-1">
							<p className="font-title text-sm font-semibold text-[var(--chalk)]">
								<span className="mr-1.5 font-ui text-xs font-medium text-[var(--dust)]">{g.roman}</span>
								<ClassroomText variant="inline">{g.title}</ClassroomText>
							</p>
							<ul className="space-y-0.5 pl-4 text-xs text-[var(--chalk-soft)]">
								{g.units.map((u, idx) => (
									<li key={u.slug ?? idx} className="lh-prose lh-drawer-prose">
										<ClassroomText variant="inline">{u.title ?? u.slug ?? "Step"}</ClassroomText>
									</li>
								))}
							</ul>
						</div>
					))}
			</BoardActivityDrawer>
		</Fold>
	);
}

/** Calm classroom landmark for `curriculum_patch` (never exposes raw patch JSON). */
export function CurriculumPatchCard({ part }: ArtifactPartProps) {
	const state = typeof part.state === "string" ? part.state : "";
	const input = (part.input && typeof part.input === "object" ? part.input : {}) as PatchToolInput;
	const details = (part.output && typeof part.output === "object"
		? part.output
		: null) as PatchToolDetails | null;

	if (state === "output-error") {
		return (
			<BoardActivityRow
				state="note"
				testId="curriculum-patch-card"
				label="Adjusted the path suggestion before staging it"
			/>
		);
	}

	const diff = details?.pendingPatch?.diffPreview;
	const metaParts: string[] = [];
	if (diff?.addedUnitSlugs?.length) metaParts.push(`+${diff.addedUnitSlugs.length} added`);
	if (diff?.updatedUnitSlugs?.length) metaParts.push(`${diff.updatedUnitSlugs.length} updated`);
	if (diff?.removedUnitSlugs?.length) metaParts.push(`−${diff.removedUnitSlugs.length} removed`);
	if (diff?.edgesChanged) metaParts.push("order updated");
	const summary = details?.pendingPatch?.summary || input.summary || "";

	if (!summary) {
		return (
			<BoardActivityRow
				state="note"
				testId="curriculum-patch-card"
				label="Suggested a path update"
				meta={metaParts.length > 0 ? metaParts.join(" · ") : undefined}
			/>
		);
	}

	return (
		<Fold
			testId="curriculum-patch-card"
			defaultOpen={false}
			className="my-1"
			summary={
				<>
					Suggested a path update
					{metaParts.length > 0 && (
						<>
							<span aria-hidden="true" className="mx-1.5 text-[var(--dust-faint)]">·</span>
							{metaParts.join(" · ")}
						</>
					)}
				</>
			}
		>
			<BoardActivityDrawer className="mt-1.5 py-2">
				<p className="lh-prose lh-drawer-prose text-[var(--chalk-soft)]">
					<ClassroomText variant="inline">{summary}</ClassroomText>
				</p>
			</BoardActivityDrawer>
		</Fold>
	);
}

/** Calm botanical confirmation note for `skip_challenge_passed`. */
export function SkipChallengePassedCard({ part }: ArtifactPartProps) {
	const state = typeof part.state === "string" ? part.state : "";
	const input = (part.input && typeof part.input === "object" ? part.input : {}) as SkipVerifiedInput;

	if (state === "output-error") {
		return (
			<BoardActivityRow
				state="note"
				testId="skip-challenge-card"
				label="Still checking all goals before marking this tested out"
			/>
		);
	}

	const count = Array.isArray(input.evidence) ? input.evidence.length : 0;
	return (
		<div
			data-testid="skip-challenge-card"
			className="my-1 inline-flex items-center gap-2 rounded-lg border border-[var(--tick)]/35 bg-[color-mix(in_oklab,var(--tick)_8%,var(--board))] px-3 py-1.5 font-ui text-xs text-[var(--chalk)]"
		>
			<CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--tick)]" />
			<span className="font-medium">Tested out</span>
			{count > 0 && (
				<>
					<span aria-hidden="true" className="text-[var(--dust-faint)]">·</span>
					<span className="text-[var(--dust)]">
						{count} {count === 1 ? "goal" : "goals"} verified
					</span>
				</>
			)}
		</div>
	);
}
