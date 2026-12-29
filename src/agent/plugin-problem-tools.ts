import type { AgentTool } from "@earendil-works/pi-agent-core";
import { randomUUID } from "node:crypto";
import { createPluginProblemParameters, validatePluginProblemInput, readPluginProblemSnapshot,
  type NativePluginProblemDefinition, type PluginProblemSnapshot } from "../core/plugin-problems.ts";
import { freezePluginQuestionValue } from "../core/plugin-questions.ts";
import { resolveTargetId, stripSkyCitationWrapper } from "../core/chains.ts";
import { admitPracticeProblem, type PracticeGate, type PracticeToolContext } from "./tools/practice.ts";
import { healEncodedArguments } from "./tools/heal.ts";
import { invalidInputResult, problemResult } from "./tool-execute.ts";

export interface NativePluginProblemContribution {
  pluginId: string;
  definition: NativePluginProblemDefinition;
  signal: AbortSignal;
  requireActive(): void;
}
export function pluginProblemTools(contributions: readonly NativePluginProblemContribution[], chatId: string,
  gate: PracticeGate, graphNodes?: PracticeToolContext["graphNodes"], unitObjectives?: PracticeToolContext["unitObjectives"],
  resolveBankedProblem?: PracticeToolContext["resolveBankedProblem"]): AgentTool<any>[] {
  return contributions.map(contribution => {
    const { definition, pluginId } = contribution;
    const parameters = createPluginProblemParameters(definition);
    return {
      name: definition.tool.toolName, label: definition.label, description: definition.tool.description,
      parameters, executionMode: "sequential" as const,
      prepareArguments(args: unknown) {
        contribution.requireActive();
        const healed = healEncodedArguments(args, parameters);
        if (!healed || typeof healed !== "object" || Array.isArray(healed)) return healed;
        let rec = healed as Record<string, unknown>;
        if (
          resolveBankedProblem &&
          typeof rec.curriculumProblemId === "string" &&
          rec.curriculumProblemId.trim().length > 0 &&
          (!Array.isArray(rec.objectiveIds) || rec.objectiveIds.length === 0)
        ) {
          const banked = resolveBankedProblem(rec.curriculumProblemId.trim());
          if (banked && !banked.otherUnit && banked.objectiveIds.length > 0) {
            rec = { ...rec, objectiveIds: [...banked.objectiveIds] };
          }
        }
        if (!Array.isArray(rec.target)) return rec;
        if (rec.target.length === 0) return { ...rec, target: undefined };
        const nodes = graphNodes?.();
        return {
          ...rec,
          target: rec.target.map((target) => {
            if (typeof target !== "string") return target;
            if (nodes) return resolveTargetId(target, nodes) ?? (stripSkyCitationWrapper(target) || target);
            return stripSkyCitationWrapper(target) || target;
          }),
        };
      },
      async execute(_toolCallId: string, input: unknown, signal?: AbortSignal) {
        contribution.requireActive();
        if (signal?.aborted || contribution.signal.aborted) throw new Error("Operation aborted");
        const accepted = validatePluginProblemInput(definition, { chatId, input });
        if (!accepted.ok) return invalidInputResult(definition.tool.toolName, accepted.problems);
        let effectiveInput = accepted.value;
        if (
          resolveBankedProblem &&
          effectiveInput.curriculumProblemId &&
          (!effectiveInput.objectiveIds || effectiveInput.objectiveIds.length === 0)
        ) {
          const banked = resolveBankedProblem(effectiveInput.curriculumProblemId.trim());
          if (banked && !banked.otherUnit && banked.objectiveIds.length > 0) {
            effectiveInput = { ...effectiveInput, objectiveIds: [...banked.objectiveIds] };
          }
        }
        const pluginProblem: PluginProblemSnapshot = freezePluginQuestionValue({
          protocolVersion: 1, problemId: randomUUID(), pluginId, typeId: definition.id, label: definition.label,
          contractVersion: definition.contractVersion, input: effectiveInput,
          problemSchema: definition.problemSchema, submissionSchema: definition.submissionSchema,
          requiresSubmissionRefinement: !!definition.validateSubmission, requiresProcessing: !!definition.processSubmission,
        });
        contribution.requireActive();
        const refused = admitPracticeProblem(
          gate,
          effectiveInput,
          graphNodes,
          definition.tool.toolName,
          unitObjectives,
          resolveBankedProblem,
        );
        return refused ?? { ...problemResult(), details: { pluginProblem } };
      },
    };
  });
}
/** Practice ACKs persist; a successful host snapshot also stops mixed tool batches. */
export function isPluginProblemPoseAcknowledgment(value: unknown): boolean {
  const result = value as { isError?: boolean; details?: { pluginProblem?: unknown } } | undefined;
  return !!result && !result.isError && !!readPluginProblemSnapshot(result.details?.pluginProblem);
}
