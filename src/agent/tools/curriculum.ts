/**
 * Curriculum Architect native agent tools & barrel re-exports (`Stage B-1`, split `W-04`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store` —
 * all persistence and domain actions are injected through port callbacks).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type {
	CurriculumPatchDiffPreview,
	CurriculumPatchOp,
	CurriculumPendingPatch,
	CurriculumSnapshot,
} from "../../core/contracts/curriculum.ts";
import { filterEnabledTools, type EnabledTools } from "../../core/pending.ts";
import { invalidInputResult } from "../tool-execute.ts";
import { askUserQuestionTool } from "../tools.ts";
import { createReadMaterialTool, type CurriculumMaterialContext } from "./curriculum-material.ts";
import { findTool } from "./find.ts";
import { skyTools, type GraphToolContext } from "./graph.ts";
import { grepTool } from "./grep.ts";
import { healEncodedArguments, healToolRecord } from "./heal.ts";
import { jobTools, type JobToolContext } from "./jobs.ts";
import { lsTool } from "./ls.ts";
import { readTool } from "./read.ts";
import { createSessionEvidenceTool, type SessionEvidenceContext } from "./session-evidence.ts";
import {
	createCurriculumInspectTool,
	type CurriculumInspectContext,
	type CurriculumSourceMetaInspectSummary,
	type SkyNodeEvidenceSummaryView,
	type UnitSessionInspectSummary,
} from "./curriculum-inspect.ts";
import {
	computeDraftQualityDiagnostics,
	curriculumInspectInputSchema,
	curriculumPatchInputSchema,
	formatDraftQualityTelemetryLine,
	healCurriculumSourceAnchorKinds,
	normalizePatchOperationsWrappers,
	normalizeProposeDraftWrappers,
	patchOpSchema,
	proposeDraftInputSchema,
	skipChallengePassedInputSchema,
	validatePatchOpInputs,
	type CurriculumInspectInput,
	type CurriculumPatchInput,
	type DraftQualityDiagnostics,
	type PatchOpInput,
	type ProposeDraftInput,
	type SkipChallengePassedInput,
} from "./curriculum-schemas.ts";
import {
	createSkipChallengePassedTool,
	findPersistedConclude,
	type SkipChallengeToolContext,
} from "./curriculum-skip.ts";

export {
	computeDraftQualityDiagnostics,
	createCurriculumInspectTool,
	createSkipChallengePassedTool,
	curriculumInspectInputSchema,
	curriculumPatchInputSchema,
	findPersistedConclude,
	formatDraftQualityTelemetryLine,
	healCurriculumSourceAnchorKinds,
	patchOpSchema,
	proposeDraftInputSchema,
	skipChallengePassedInputSchema,
	validatePatchOpInputs,
	type CurriculumInspectContext,
	type CurriculumInspectInput,
	type CurriculumPatchInput,
	type CurriculumSourceMetaInspectSummary,
	type DraftQualityDiagnostics,
	type PatchOpInput,
	type ProposeDraftInput,
	type SkipChallengePassedInput,
	type SkipChallengeToolContext,
	type SkyNodeEvidenceSummaryView,
	type UnitSessionInspectSummary,
};

function textToolResult<T>(text: string, details: T) {
	return {
		content: [{ type: "text" as const, text }],
		details,
	};
}

export type StageCurriculumPatchOutcome =
	| {
			readonly ok: true;
			readonly appliedInDraft: true;
			readonly snapshot: CurriculumSnapshot;
			readonly diffPreview: CurriculumPatchDiffPreview;
	  }
	| {
			readonly ok: true;
			readonly appliedInDraft?: false;
			readonly pendingPatch: CurriculumPendingPatch;
	  }
	| { readonly ok: false; readonly errors: string[] };

export interface CurriculumArchitectToolContext extends CurriculumInspectContext {
	readonly curriculumId: string;
	readonly posture?: "draft" | "active";
	readonly proposeDraft: (
		input: ProposeDraftInput,
	) => { ok: true; snapshot: CurriculumSnapshot } | { ok: false; errors: string[] };
	readonly stagePatch: (
		input: { expectedRevision: number; summary: string; operations: readonly CurriculumPatchOp[] },
	) => StageCurriculumPatchOutcome;
	readonly graph?: GraphToolContext;
	readonly curriculumMaterials?: CurriculumMaterialContext;
	readonly sessionEvidence?: SessionEvidenceContext;
	readonly jobs?: JobToolContext;
	/** True in browser-only deployment: omit raw local filesystem tools (`read`/`ls`/`find`/`grep`). */
	readonly disableLocalFs?: boolean;
}

export function createCurriculumProposeDraftTool(
	ctx: CurriculumArchitectToolContext,
): AgentTool<typeof proposeDraftInputSchema> {
	return {
		name: "curriculum_propose_draft",
		label: "Sketch path draft",
		description:
			"Create the initial draft curriculum DAG (or full reset — replaces ALL chapters and units). For incremental edits to an existing draft or active path, use curriculum_patch.",
		parameters: proposeDraftInputSchema,
		prepareArguments: (args: unknown) =>
			healCurriculumSourceAnchorKinds(healEncodedArguments(args, proposeDraftInputSchema), "units") as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const normalized = normalizeProposeDraftWrappers(input);
			const res = ctx.proposeDraft(normalized);
			if (!res.ok) return invalidInputResult("curriculum_propose_draft", res.errors);
			const s = res.snapshot;
			const diagnostics = computeDraftQualityDiagnostics(s);
			const qualityEcho = formatDraftQualityTelemetryLine(diagnostics);
			return textToolResult(
				`Draft path "${s.curriculum.title}" saved (revision ${s.curriculum.currentRevision}; ${s.units.length} step(s) across ${s.curriculum.milestones.length} chapter(s)). ${qualityEcho} Present a crisp overview and ask whether the learner wants adjustments or is ready to click Begin this path.`,
				{
					curriculumId: s.curriculum.id,
					title: s.curriculum.title,
					currentRevision: s.curriculum.currentRevision,
					unitCount: s.units.length,
					milestoneCount: s.curriculum.milestones.length,
					diagnostics,
				},
			);
		},
	};
}

function summarizePatchDiffPreview(diffPreview: CurriculumPatchDiffPreview): string {
	const parts = [
		diffPreview.addedUnitSlugs.length ? `+${diffPreview.addedUnitSlugs.length} added` : "",
		diffPreview.updatedUnitSlugs.length ? `~${diffPreview.updatedUnitSlugs.length} updated` : "",
		diffPreview.removedUnitSlugs.length ? `-${diffPreview.removedUnitSlugs.length} removed` : "",
		diffPreview.demotedUnitSlugs?.length
			? `reopened for new objectives: ${diffPreview.demotedUnitSlugs.join(", ")}`
			: "",
		diffPreview.edgesChanged ? "dependencies updated" : "",
	].filter(Boolean);
	return parts.join(", ") || "details updated";
}

export function createCurriculumPatchTool(
	ctx: CurriculumArchitectToolContext,
): AgentTool<typeof curriculumPatchInputSchema> {
	return {
		name: "curriculum_patch",
		label: "Suggest path update",
		description:
			"Apply a surgical structural update to a draft path (in place) or stage one for an active/completed path (reviewed via See changes / Preview on path). Supply expectedRevision, summary, and typed operations.",
		parameters: curriculumPatchInputSchema,
		prepareArguments: (args: unknown) =>
			healCurriculumSourceAnchorKinds(healEncodedArguments(args, curriculumPatchInputSchema), "operations") as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const opErrors = validatePatchOpInputs(input.operations);
			if (opErrors.length > 0) return invalidInputResult("curriculum_patch", opErrors);
			const operations = normalizePatchOperationsWrappers(input.operations);
			const res = ctx.stagePatch({
				expectedRevision: input.expectedRevision,
				summary: input.summary,
				operations,
			});
			if (!res.ok) return invalidInputResult("curriculum_patch", res.errors);
			if (res.appliedInDraft) {
				const s = res.snapshot;
				const diagnostics = computeDraftQualityDiagnostics(s);
				const qualityEcho = formatDraftQualityTelemetryLine(diagnostics);
				const diffSummary = summarizePatchDiffPreview(res.diffPreview);
				return textToolResult(
					`Updated draft path "${s.curriculum.title}" in place to revision ${s.curriculum.currentRevision} (${diffSummary}). ${qualityEcho} Summarize the adjustment concisely and ask whether the learner wants more changes or is ready to click Begin this path.`,
					{
						appliedInDraft: true,
						curriculumId: s.curriculum.id,
						currentRevision: s.curriculum.currentRevision,
						diffPreview: res.diffPreview,
						diagnostics,
					},
				);
			}
			const p = res.pendingPatch;
			const diffSummary = summarizePatchDiffPreview(p.diffPreview);
			return textToolResult(
				`Staged path update on base revision ${p.baseRevision} (${diffSummary}). Summarize the changes concisely and tell the learner they can inspect See changes or Preview on path and click Update path or Not now.`,
				{ pendingPatch: p },
			);
		},
	};
}

export function createCurriculumArchitectTools(
	ctx: CurriculumArchitectToolContext,
	enabled?: EnabledTools,
): Record<string, AgentTool<any>> {
	const jobs = ctx.jobs ? jobTools(ctx.jobs) : {};
	return healToolRecord(
		filterEnabledTools(
			{
				ask_user_question: askUserQuestionTool,
				curriculum_inspect: createCurriculumInspectTool(ctx),
				curriculum_propose_draft: createCurriculumProposeDraftTool(ctx),
				curriculum_patch: createCurriculumPatchTool(ctx),
				...(ctx.disableLocalFs ? {} : { read: readTool, ls: lsTool, find: findTool, grep: grepTool }),
				...(jobs.pdf && (!ctx.disableLocalFs || ctx.jobs?.resolvePdfSource) ? { pdf: jobs.pdf } : {}),
				...(jobs.research ? { research: jobs.research } : {}),
				...(ctx.graph ? skyTools(ctx.graph, { includeStatements: true }) : {}),
				...(ctx.curriculumMaterials ? { read_material: createReadMaterialTool(ctx.curriculumMaterials) } : {}),
				...(ctx.sessionEvidence ? { session_evidence: createSessionEvidenceTool(ctx.sessionEvidence) } : {}),
			},
			enabled,
		),
	);
}
