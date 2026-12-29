"use client";

import { useMemo, useState } from "react";
import { CheckIcon, ChevronDownIcon, EyeIcon, XIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { CurriculaPathIcon } from "@/components/room-rail";
import { VOICE } from "@/components/teacher-voice";
import { Button } from "@/components/ui/button";
import { StableLabel } from "@/components/ui/stable-label";
import { cn } from "@/lib/utils";
import {
	describePatchChanges,
	type CurriculumMilestone,
	type CurriculumPendingPatch,
	type CurriculumUnit,
} from "@/src/core";

export interface CurriculumPatchBannerProps {
	curriculumId: string;
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	patch: CurriculumPendingPatch;
	busy: boolean;
	error?: string | null;
	/** Show `Preview on path` when currently reading in `Discuss` view. */
	showPreviewOnPath?: boolean;
	onPreviewOnPath?: () => void;
	onApply: () => void;
	onDiscard: () => void;
}

/**
 * Staged human-approved path update banner:
 *  - Studio Compass icon (replacing `GitBranchIcon`).
 *  - Expandable `See changes` exact title diff via `DisclosureMotion` (`0.000 CLS`).
 *  - `Preview on path` jump into live Atlas Ghost Preview when viewing `Discuss`.
 *  - Tab order: `See changes` → (`Preview on path`) → `Not now` → `Update path`.
 */
export function CurriculumPatchBanner({
	curriculumId,
	milestones,
	units,
	patch,
	busy,
	error,
	showPreviewOnPath = false,
	onPreviewOnPath,
	onApply,
	onDiscard,
}: CurriculumPatchBannerProps) {
	const [detailsOpen, setDetailsOpen] = useState(false);

	const humanDiff = useMemo(
		() => describePatchChanges(curriculumId, milestones, units, patch),
		[curriculumId, milestones, units, patch],
	);

	const { addedUnitSlugs, updatedUnitSlugs, removedUnitSlugs, edgesChanged } = patch.diffPreview;
	const chips: Array<{ key: string; label: string; tone: "tick" | "ink" | "miss" | "dust" }> = [];
	if (addedUnitSlugs.length > 0) {
		chips.push({
			key: "added",
			label: `+${addedUnitSlugs.length} ${addedUnitSlugs.length === 1 ? "step" : "steps"}`,
			tone: "tick",
		});
	}
	if (updatedUnitSlugs.length > 0) {
		chips.push({
			key: "updated",
			label: `${updatedUnitSlugs.length} updated`,
			tone: "ink",
		});
	}
	if (removedUnitSlugs.length > 0) {
		chips.push({
			key: "removed",
			label: `−${removedUnitSlugs.length} removed`,
			tone: "miss",
		});
	}
	if (edgesChanged) {
		chips.push({ key: "edges", label: "Order updated", tone: "dust" });
	}

	return (
		<div
			role="region"
			aria-label="Suggested path update"
			data-testid="curriculum-patch-banner"
			className="lh-no-drag border-b border-[var(--line)] bg-[var(--board-raised)] px-4 py-3 font-ui sm:px-6"
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5">
					<CurriculaPathIcon className="size-4 shrink-0 text-[var(--ink)]" />
					<p className="min-w-0 text-sm font-medium text-[var(--chalk)]">
						<ClassroomText variant="inline">{patch.summary}</ClassroomText>
					</p>
					{chips.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5">
							{chips.map((c) => (
								<span
									key={c.key}
									className={
										c.tone === "tick"
											? "rounded-full border border-[var(--tick)]/30 bg-[var(--tick)]/10 px-2 py-0.5 text-xs font-medium text-[var(--tick)]"
											: c.tone === "miss"
												? "rounded-full border border-[var(--miss)]/30 bg-[var(--miss)]/10 px-2 py-0.5 text-xs font-medium text-[var(--miss)]"
												: c.tone === "ink"
													? "rounded-full border border-[var(--ink)]/30 bg-[var(--ink-wash)] px-2 py-0.5 text-xs font-medium text-[var(--ink)]"
													: "rounded-full border border-[var(--line)] bg-[var(--board)] px-2 py-0.5 text-xs text-[var(--dust)]"
									}
								>
									{c.label}
								</span>
							))}
						</div>
					)}
					{error && (
						<p role="alert" className="w-full text-xs text-[var(--miss)]">
							{error}
						</p>
					)}
				</div>

				<div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-expanded={detailsOpen}
						data-testid="curriculum-patch-see-changes"
						onClick={() => setDetailsOpen((v) => !v)}
						className="[@media(pointer:coarse)]:min-h-11"
					>
						<ChevronDownIcon
							aria-hidden="true"
							className={cn(
								"size-3.5 transition-transform duration-150 motion-reduce:transition-none",
								detailsOpen && "rotate-180",
							)}
						/>
						<StableLabel
							active={detailsOpen ? "open" : "closed"}
							labels={{
								closed: VOICE.curricula.seeChanges,
								open: VOICE.curricula.hideChanges,
							}}
						/>
					</Button>

					{showPreviewOnPath && onPreviewOnPath && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-testid="curriculum-patch-preview"
							onClick={onPreviewOnPath}
							className="[@media(pointer:coarse)]:min-h-11"
						>
							<EyeIcon aria-hidden="true" className="size-3.5" />
							<span>{VOICE.curricula.previewOnPath}</span>
						</Button>
					)}

					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={busy}
						onClick={onDiscard}
						data-testid="curriculum-patch-discard"
						className="[@media(pointer:coarse)]:min-h-11"
					>
						<XIcon aria-hidden="true" className="size-3.5" />
						{VOICE.curricula.discardRevision}
					</Button>

					<Button
						type="button"
						variant="ink"
						size="sm"
						disabled={busy}
						onClick={onApply}
						data-testid="curriculum-patch-apply"
						className="[@media(pointer:coarse)]:min-h-11"
					>
						<CheckIcon aria-hidden="true" className="size-3.5" />
						<StableLabel
							active={busy ? "busy" : "idle"}
							labels={{
								idle: VOICE.curricula.applyRevision,
								busy: VOICE.curricula.applyingRevision,
							}}
						/>
					</Button>
				</div>
			</div>

			<DisclosureMotion open={detailsOpen}>
				{detailsOpen ? (
					<div
						data-testid="curriculum-patch-details"
						className="mt-3 space-y-1.5 border-t border-[var(--line)]/65 pt-2.5 text-xs text-[var(--chalk-soft)]"
					>
						{humanDiff.added.length > 0 && (
							<p>
								<span className="font-medium text-[var(--tick)]">Adding: </span>
								{humanDiff.added.map((t, i) => (
									<span key={`${t}-${i}`}>
										{i > 0 ? ", " : ""}
										<ClassroomText variant="inline">{t}</ClassroomText>
									</span>
								))}
							</p>
						)}
						{humanDiff.updated.length > 0 && (
							<p>
								<span className="font-medium text-[var(--ink)]">Updating: </span>
								{humanDiff.updated.map((t, i) => (
									<span key={`${t}-${i}`}>
										{i > 0 ? ", " : ""}
										<ClassroomText variant="inline">{t}</ClassroomText>
									</span>
								))}
							</p>
						)}
						{humanDiff.removed.length > 0 && (
							<p>
								<span className="font-medium text-[var(--miss)]">Removing: </span>
								{humanDiff.removed.map((t, i) => (
									<span key={`${t}-${i}`}>
										{i > 0 ? ", " : ""}
										<ClassroomText variant="inline">{t}</ClassroomText>
									</span>
								))}
							</p>
						)}
						{humanDiff.edgesChanged && (
							<p className="text-[var(--dust)]">Step prerequisites or order updated.</p>
						)}
					</div>
				) : null}
			</DisclosureMotion>
		</div>
	);
}
