/**
 * Airtight server-verified `skip_challenge_passed` tool (`Stage B-1`, split `W-04`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { CurriculumObjective, CurriculumUnit } from "../../core/contracts/curriculum.ts";
import { PRACTICE_CONCLUDE_TOOL, type LhMessage } from "../../core/native-messages.ts";
import { invalidInputResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";
import type { PracticeGate, PracticeGateConclusion } from "./practice.ts";
import { skipChallengePassedInputSchema } from "./curriculum-schemas.ts";

function textToolResult<T>(text: string, details: T) {
	return {
		content: [{ type: "text" as const, text }],
		details,
	};
}

export interface SkipChallengeToolContext {
	readonly chatId: string;
	readonly curriculumId: string;
	readonly unitId: string;
	readonly getMessages: () => readonly LhMessage[];
	readonly getUnit: () => CurriculumUnit | null;
	readonly markSkippedVerified: (objectives: readonly CurriculumObjective[]) => void;
}

export function findPersistedConclude(
	messages: readonly LhMessage[],
	concludeToolCallId: string,
): PracticeGateConclusion | null {
	let settledOk = false;
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === PRACTICE_CONCLUDE_TOOL && m.toolCallId === concludeToolCallId) {
			if (m.isError) return null;
			settledOk = true;
		}
	}
	if (!settledOk) return null;
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		for (const block of assistant.content) {
			if (block.type === "toolCall" && block.name === PRACTICE_CONCLUDE_TOOL && block.id === concludeToolCallId) {
				const args = (block.arguments ?? {}) as Record<string, unknown>;
				const outcome = typeof args.outcome === "string" ? args.outcome : "";
				const rung = typeof args.rung === "string" ? args.rung : null;
				const retest = args.retest === true;
				const isSyntheticDismissal =
					outcome === "dismissed" || block.id.startsWith("dismiss_conclude_");
				return { toolCallId: block.id, outcome, rung, retest, isSyntheticDismissal };
			}
		}
	}
	return null;
}

function listValidCleanConcludeIds(
	gate: PracticeGate,
	messages: readonly LhMessage[],
): string[] {
	const ids = new Set<string>();
	const isClean = (c: PracticeGateConclusion): boolean =>
		!c.isSyntheticDismissal &&
		c.outcome === "solved" &&
		(c.rung === null || c.rung === "R0") &&
		!c.retest;
	for (const c of gate.conclusions?.values() ?? []) {
		if (isClean(c)) ids.add(c.toolCallId);
	}
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		for (const block of assistant.content) {
			if (block.type === "toolCall" && block.name === PRACTICE_CONCLUDE_TOOL) {
				const found = findPersistedConclude(messages, block.id);
				if (found && isClean(found)) ids.add(found.toolCallId);
			}
		}
	}
	return [...ids];
}

function hasAnyNonCleanConcludeInSitting(
	gate: PracticeGate,
	messages: readonly LhMessage[],
): boolean {
	const isNonClean = (c: PracticeGateConclusion): boolean =>
		!c.isSyntheticDismissal &&
		(c.outcome !== "solved" || (c.rung !== null && c.rung !== "R0") || c.retest === true);
	for (const c of gate.conclusions?.values() ?? []) {
		if (isNonClean(c)) return true;
	}
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		for (const block of assistant.content) {
			if (block.type === "toolCall" && block.name === PRACTICE_CONCLUDE_TOOL) {
				const found = findPersistedConclude(messages, block.id);
				if (found && isNonClean(found)) return true;
			}
		}
	}
	return false;
}

/**
 * Airtight server-verified `skip_challenge_passed` tool (`Stage B-1`):
 *  - Rejects if the sitting already recorded any non-clean, non-dismissed `conclude` (`A-5`).
 *  - Checks live intra-turn `gate.conclusions` FIRST (closing the BKT stale-record window),
 *    then falls back to prior persisted `messages`.
 *  - Requires `unitId` match, `evidence.length >= 1`, EVERY currently unverified objective
 *    of the unit covered, and EVERY `concludeToolCallId` resolved to a real clean solve
 *    (`outcome === "solved"`, `rung ∈ {null, "R0"}`, `!retest`, `!isSyntheticDismissal`).
 *  - Never terminates the turn so the tutor can deliver a calm closing confirmation.
 */
export function createSkipChallengePassedTool(
	ctx: SkipChallengeToolContext,
	gate: PracticeGate,
): AgentTool<typeof skipChallengePassedInputSchema> {
	return {
		name: "skip_challenge_passed",
		label: "Verify unit mastery",
		description:
			"Mark this unit verified-skipped ONLY after clean independent concludes (outcome='solved', rung null|'R0', retest=false) cover every unverified objective.",
		parameters: skipChallengePassedInputSchema,
		prepareArguments: (args: unknown) => healEncodedArguments(args, skipChallengePassedInputSchema) as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const errors: string[] = [];
			if (input.unitId !== ctx.unitId) {
				errors.push(`unitId "${input.unitId}" does not match this sitting's unit "${ctx.unitId}".`);
			}
			const unit = ctx.getUnit();
			if (!unit) {
				return invalidInputResult("skip_challenge_passed", ["Curriculum unit no longer exists."]);
			}
			const persisted = ctx.getMessages();
			if (hasAnyNonCleanConcludeInSitting(gate, persisted)) {
				return invalidInputResult("skip_challenge_passed", [
					"This test-out sitting already recorded a missed or hinted problem and cannot pass zero-hint verification.",
				]);
			}
			if (input.evidence.length === 0) {
				errors.push("evidence must contain at least one verified objective entry.");
			}

			const objById = new Map(unit.objectives.map((o) => [o.id, o]));
			const coveredObjIds = new Set<string>();
			const noteByObjId = new Map<string, string>();
			const callIdsByObjId = new Map<string, string[]>();

			for (const row of input.evidence) {
				if (!objById.has(row.objectiveId)) {
					errors.push(`Unknown objectiveId "${row.objectiveId}" for unit "${unit.slug}".`);
					continue;
				}
				const conclude =
					gate.conclusions?.get(row.concludeToolCallId) ??
					findPersistedConclude(persisted, row.concludeToolCallId);
				if (!conclude) {
					const validCleanIds = listValidCleanConcludeIds(gate, persisted);
					const hint =
						validCleanIds.length > 0
							? ` Valid clean concludeToolCallId(s) in this sitting: ${validCleanIds.join(", ")}.`
							: "";
					errors.push(
						`concludeToolCallId "${row.concludeToolCallId}" does not match any clean concluded problem in this sitting.${hint}`,
					);
					continue;
				}
				if (conclude.isSyntheticDismissal) {
					errors.push(`concludeToolCallId "${row.concludeToolCallId}" was a dismissed problem and cannot verify mastery.`);
					continue;
				}
				if (conclude.outcome !== "solved") {
					errors.push(
						`concludeToolCallId "${row.concludeToolCallId}" had outcome "${conclude.outcome}"; skip verification requires independent outcome "solved".`,
					);
					continue;
				}
				if (conclude.rung !== null && conclude.rung !== "R0") {
					errors.push(
						`concludeToolCallId "${row.concludeToolCallId}" required hint rung "${conclude.rung}"; skip verification requires zero hints (null or R0).`,
					);
					continue;
				}
				if (conclude.retest) {
					errors.push(`concludeToolCallId "${row.concludeToolCallId}" was marked for retest and cannot verify mastery.`);
					continue;
				}
				coveredObjIds.add(row.objectiveId);
				noteByObjId.set(row.objectiveId, row.note.trim());
				const refs = callIdsByObjId.get(row.objectiveId) ?? [];
				if (!refs.includes(row.concludeToolCallId)) refs.push(row.concludeToolCallId);
				callIdsByObjId.set(row.objectiveId, refs);
			}

			const unverifiedMissing = unit.objectives
				.filter((o) => o.status !== "demonstrated" && !coveredObjIds.has(o.id))
				.map((o) => o.id);
			if (unverifiedMissing.length > 0) {
				errors.push(
					`Every unverified objective must be covered before verifying skip. Still uncovered: ${unverifiedMissing.join(", ")}.`,
				);
			}

			if (errors.length > 0) {
				return invalidInputResult("skip_challenge_passed", errors);
			}

			const nowIso = new Date().toISOString();
			const updatedObjectives: CurriculumObjective[] = unit.objectives.map((o) => {
				const evidence = noteByObjId.get(o.id);
				if (evidence === undefined) return o;
				const mergedRefs = new Set(o.evidenceRefs ?? []);
				for (const cid of callIdsByObjId.get(o.id) ?? []) mergedRefs.add(cid);
				const { misconception: _cleared, ...rest } = o;
				return {
					...rest,
					status: "demonstrated",
					evidence,
					evidenceRefs: [...mergedRefs],
					lastAssessedAt: nowIso,
				};
			});
			ctx.markSkippedVerified(updatedObjectives);

			return textToolResult(
				`Verified mastery recorded for "${unit.title}" (${coveredObjIds.size} objective(s) verified). Deliver a brief, calm closing confirmation to the learner.`,
				{ unitId: unit.id, verifiedObjectives: [...coveredObjIds] },
			);
		},
	};
}
