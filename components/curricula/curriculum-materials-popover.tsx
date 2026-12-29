"use client";

import { MaterialsPopover } from "@/components/platform/materials-popover";
import type { CurriculumSourceAttachment } from "@/src/core";

export interface CurriculumMaterialsPopoverProps {
	curriculumId: string;
	sources: readonly CurriculumSourceAttachment[];
	/** Hide the trigger button completely when shaping has 0 files attached yet. */
	hideWhenEmpty?: boolean;
	/** Collapse text label below `lg` for `200%` zoom clearance. */
	compactBelowLg?: boolean;
	onChanged: () => void;
}

/**
 * Thin Curricula-scoped wrapper delegating directly to the shared platform
 * `<MaterialsPopover />` so Curricula and standalone Lessons/Practice share one authority.
 */
export function CurriculumMaterialsPopover({
	curriculumId,
	sources,
	hideWhenEmpty = false,
	compactBelowLg = false,
	onChanged,
}: CurriculumMaterialsPopoverProps) {
	return (
		<MaterialsPopover
			scope={{ kind: "curriculum", curriculumId }}
			sources={sources}
			hideWhenEmpty={hideWhenEmpty}
			compactBelowLg={compactBelowLg}
			onChanged={onChanged}
		/>
	);
}
