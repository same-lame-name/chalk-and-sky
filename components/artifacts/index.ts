import type { ComponentType } from "react";
import type { ArtifactPartProps } from "@/src/core";
import { DemoCard } from "@/components/artifacts/demo-card";
import { JobCard, PdfJobCard } from "@/components/artifacts/job-card";
import { VisualCard } from "@/components/artifacts/visual-card";
import { ImageCard } from "@/components/artifacts/image-card";
import { ProbeDoneCard } from "@/components/artifacts/probe-done-card";
import {
	CurriculumDraftCard,
	CurriculumPatchCard,
	SkipChallengePassedCard,
} from "@/components/artifacts/curriculum-tool-card";
import { ProblemCard, ConcludeCard } from "@/components/practice-cards";

/**
 * Artifact renderer registry — inline cards for built-in tools.
 *
 * Core read-only lookups (`read`, `ls`, `find`, `grep`, `list_sessions`,
 * `list_propositions`, etc.) fold directly into chronological `ActivityRunBlock`s
 * via `src/core/turn-timeline.ts` and never mount standalone artifact cards
 * (Initiative 19 — retiring `LookupAside`).
 *
 * `research` and `pdf` remain registered solely for synchronous BYOK model/key
 * refusals (`isRefusedDispatch: true`); normal dispatches fold into `ActivityRunBlock`
 * and deliver one canonical brief chronologically via `SubagentSteerCard`.
 */
export const artifactRenderers: Record<string, ComponentType<ArtifactPartProps>> = {
	research: JobCard,
	pdf: PdfJobCard,
	demo: DemoCard,
	visual: VisualCard,
	show_image: ImageCard,
	probe_done: ProbeDoneCard,
	problem: ProblemCard,
	conclude: ConcludeCard,
	curriculum_propose_draft: CurriculumDraftCard,
	curriculum_patch: CurriculumPatchCard,
	skip_challenge_passed: SkipChallengePassedCard,
};
