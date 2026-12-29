/**
 * Pure Curriculum Watermarks, Smart Session Resume, Progress Formatting &
 * Author Label Extraction (`CS-WS1`).
 *
 * Browser-safe Layer 1 helpers shared across `src/core/`, `src/store/`,
 * `src/server/`, `src/agent/`, and `components/`.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { END_SITTING_REQUEST_TEXT } from "./contracts/chat.ts";
import type {
	CurriculumSessionRole,
	CurriculumUnit,
	CurriculumUnitSessionLink,
} from "./contracts/curriculum.ts";
import { isUnitCompletedStatus } from "./curriculum-dag.ts";
import { isUnitRevisitDue } from "./curriculum-layout.ts";
import { collectCleanConcludeCalls, isCleanPracticeSolve } from "./curriculum-mastery.ts";
import {
	activeProblemOf,
	PRACTICE_PROBLEM_TOOL,
	type LhMessage,
} from "./native-messages.ts";

// ─── 1. Strict Chat-Level Reset Cutoff (`A-2`, `INV-04`) ─────────────────────

/**
 * True when a linked session was created at or before the unit's `resetAtMs`
 * watermark and must be excluded whole from current mastery, lesson-worked
 * detection, and smart session resume.
 */
export function isSessionBeforeReset(
	sessionCreatedAt: string | number | null | undefined,
	resetAtMs: number | null | undefined,
): boolean {
	if (typeof resetAtMs !== "number" || !Number.isFinite(resetAtMs) || resetAtMs <= 0) {
		return false;
	}
	const createdMs =
		typeof sessionCreatedAt === "number"
			? sessionCreatedAt
			: typeof sessionCreatedAt === "string"
				? Date.parse(sessionCreatedAt)
				: NaN;
	if (!Number.isFinite(createdMs)) return false;
	return createdMs <= resetAtMs;
}

// ─── 2. Session Role & Practice/Skip End Detection (`A-5`) ───────────────────

function isValidRole(value: unknown): value is CurriculumSessionRole {
	return value === "lesson" || value === "practice" || value === "skip_challenge";
}

/** Resolve session role from explicit caller option OR persisted `curriculum-context` marker. */
export function resolveSessionRoleFromMessages(
	messages: readonly LhMessage[],
	explicitRole?: CurriculumSessionRole | null,
): CurriculumSessionRole | null {
	if (isValidRole(explicitRole)) return explicitRole;
	for (const m of messages) {
		if (m.role !== "custom") continue;
		const marker = m as { customType?: unknown; details?: { role?: unknown } };
		if (marker.customType === "curriculum-context" && isValidRole(marker.details?.role)) {
			return marker.details.role;
		}
	}
	return null;
}

export interface SkipChallengePassEvidence {
	readonly objectiveId: string;
	readonly concludeToolCallId: string;
	readonly note: string;
	readonly atMs: number;
}

export interface SkipChallengeTranscriptAudit {
	/** True when a non-error `skip_challenge_passed` tool result exists with `atMs > (skipValidAfterMs ?? 0)`. */
	readonly hasValidUnitPass: boolean;
	/** True when any non-error `skip_challenge_passed` tool result exists in this transcript. */
	readonly hasAnyUnitPass: boolean;
	/** True when any non-dismissed `conclude` in this transcript was non-clean (missed, hinted, or retest). */
	readonly hasNonCleanConclude: boolean;
	/** Timestamp of the latest valid `skip_challenge_passed` result, if any. */
	readonly latestValidPassAtMs: number | null;
	/** Per-objective verified evidence from all non-error `skip_challenge_passed` calls (preserved across `skipValidAfterMs`). */
	readonly objectiveEvidence: readonly SkipChallengePassEvidence[];
}

/**
 * Inspect a Skip Challenge transcript for `skip_challenge_passed` results and
 * non-clean concludes, respecting `skipValidAfterMs` (`N3`, `A-5`).
 */
export function auditSkipChallengeTranscript(
	messages: readonly LhMessage[],
	options?: { readonly skipValidAfterMs?: number | null; readonly fallbackTimestampMs?: number },
): SkipChallengeTranscriptAudit {
	const skipValidAfterMs =
		typeof options?.skipValidAfterMs === "number" && Number.isFinite(options.skipValidAfterMs)
			? options.skipValidAfterMs
			: 0;
	const fallbackMs = options?.fallbackTimestampMs ?? Date.now();

	const passedResultTs = new Map<string, number>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "skip_challenge_passed" && !m.isError) {
			const ts =
				typeof m.timestamp === "number" && Number.isFinite(m.timestamp) && m.timestamp > 0 ? m.timestamp : 0;
			passedResultTs.set(m.toolCallId, ts);
		}
	}

	const objectiveEvidence: SkipChallengePassEvidence[] = [];
	let hasAnyUnitPass = false;
	let hasValidUnitPass = false;
	let latestValidPassAtMs: number | null = null;

	for (const m of messages) {
		if (m.role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		const assistantTs =
			typeof assistant.timestamp === "number" && Number.isFinite(assistant.timestamp) && assistant.timestamp > 0
				? assistant.timestamp
				: 0;
		for (const block of assistant.content) {
			if (block.type !== "toolCall" || block.name !== "skip_challenge_passed") continue;
			if (!passedResultTs.has(block.id)) continue;
			const resultTs = passedResultTs.get(block.id) ?? 0;
			const atMs = resultTs || assistantTs || fallbackMs;
			hasAnyUnitPass = true;
			if (skipValidAfterMs <= 0 || atMs > skipValidAfterMs) {
				hasValidUnitPass = true;
				if (latestValidPassAtMs === null || atMs > latestValidPassAtMs) {
					latestValidPassAtMs = atMs;
				}
			}
			const args = (block.arguments ?? {}) as {
				evidence?: ReadonlyArray<{ objectiveId?: unknown; concludeToolCallId?: unknown; note?: unknown }>;
			};
			if (Array.isArray(args.evidence)) {
				for (const item of args.evidence) {
					if (
						typeof item?.objectiveId === "string" &&
						item.objectiveId.trim() &&
						typeof item.concludeToolCallId === "string" &&
						item.concludeToolCallId.trim()
					) {
						objectiveEvidence.push({
							objectiveId: item.objectiveId.trim(),
							concludeToolCallId: item.concludeToolCallId.trim(),
							note: typeof item.note === "string" ? item.note.trim() : "",
							atMs,
						});
					}
				}
			}
		}
	}

	// Fallback for synthetic test transcripts that only carry the `toolResult` without a paired assistant `toolCall`.
	if (!hasAnyUnitPass && passedResultTs.size > 0) {
		for (const ts of passedResultTs.values()) {
			const atMs = ts || fallbackMs;
			hasAnyUnitPass = true;
			if (skipValidAfterMs <= 0 || atMs > skipValidAfterMs) {
				hasValidUnitPass = true;
				if (latestValidPassAtMs === null || atMs > latestValidPassAtMs) {
					latestValidPassAtMs = atMs;
				}
			}
		}
	}

	const concludes = collectCleanConcludeCalls(messages, fallbackMs).filter((c) => !c.isSyntheticDismissal);
	const hasNonCleanConclude = concludes.some((c) => !isCleanPracticeSolve(c));

	return {
		hasValidUnitPass,
		hasAnyUnitPass,
		hasNonCleanConclude,
		latestValidPassAtMs,
		objectiveEvidence,
	};
}

function userMessageHasEndSittingRequest(message: LhMessage): boolean {
	if (message.role !== "user") return false;
	const content = message.content;
	if (typeof content === "string") {
		return content.trim() === END_SITTING_REQUEST_TEXT;
	}
	if (Array.isArray(content)) {
		for (const block of content) {
			if (block && typeof block === "object" && (block as { type?: unknown }).type === "text") {
				const text = (block as { text?: unknown }).text;
				if (typeof text === "string" && text.trim() === END_SITTING_REQUEST_TEXT) return true;
			}
		}
	}
	return false;
}

function assistantMessagePosesProblem(message: LhMessage, pluginProblemCallIds: ReadonlySet<string>): boolean {
	if (message.role !== "assistant" || !Array.isArray(message.content)) return false;
	const assistant = message as AssistantMessage;
	if (assistant.stopReason === "error" || assistant.stopReason === "aborted") return false;
	return assistant.content.some(
		(b) => b.type === "toolCall" && (b.name === PRACTICE_PROBLEM_TOOL || pluginProblemCallIds.has(b.id)),
	);
}

/**
 * Pure detector for whether a Practice or Skip Challenge native transcript is ended:
 *  - True if `END_SITTING_REQUEST_TEXT` appears after the last posed problem, OR
 *  - For `skip_challenge`, true if `skip_challenge_passed` succeeded OR any
 *    non-clean, non-dismissed `conclude` occurred (`A-5`).
 */
export function isPracticeTranscriptEnded(
	messages: readonly LhMessage[],
	explicitRole?: CurriculumSessionRole | null,
): boolean {
	const role = resolveSessionRoleFromMessages(messages, explicitRole);
	const pluginProblemCallIds = new Set<string>();
	for (const m of messages) {
		if (
			m.role === "toolResult" &&
			!m.isError &&
			m.details &&
			typeof m.details === "object" &&
			"pluginProblem" in (m.details as Record<string, unknown>)
		) {
			pluginProblemCallIds.add(m.toolCallId);
		}
	}

	let lastEndIdx = -1;
	let lastProblemIdx = -1;
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (userMessageHasEndSittingRequest(m)) lastEndIdx = i;
		if (assistantMessagePosesProblem(m, pluginProblemCallIds)) lastProblemIdx = i;
	}
	if (lastEndIdx >= 0 && lastEndIdx > lastProblemIdx) return true;

	if (role === "skip_challenge") {
		const audit = auditSkipChallengeTranscript(messages);
		if (audit.hasAnyUnitPass || audit.hasNonCleanConclude) return true;
	}

	return false;
}

// ─── 3. Smart Session Resume Predicate (`INV-05`, `D7`, `N8`) ────────────────

export interface ResumableSessionCandidate {
	readonly link: CurriculumUnitSessionLink;
	readonly messages: readonly LhMessage[];
	readonly practiceEnded?: boolean;
}

export interface FindResumableUnitSessionParams {
	readonly unit: Pick<
		CurriculumUnit,
		"id" | "status" | "resetAtMs" | "revisitDueAt" | "revisitFlaggedReason"
	>;
	readonly role: CurriculumSessionRole;
	readonly candidates: readonly ResumableSessionCandidate[];
	readonly resumeExisting?: boolean;
	readonly problemId?: string | null;
	readonly spacedRevisitsEnabled?: boolean;
	readonly nowMs?: number;
}

/**
 * Pure, deterministic Smart Session Resume selector across `lesson`, `practice`,
 * and `skip_challenge` (`INV-05`, §4.4):
 *  1. Never resumes any sitting with `createdAtMs <= (unit.resetAtMs ?? 0)` or `practiceEnded === true`.
 *  2. `lesson`: resumes latest post-reset Lesson when `resumeExisting !== false`.
 *  3. `practice`:
 *     - With `problemId`: resumes latest post-reset non-ended Practice matching `problemId`
 *       that has not yet concluded `problemId`; else `null`.
 *     - Without `problemId`: rejects if a revisit is currently due and candidate already has
 *       `>= 1` non-dismissed conclude from before the revisit became due; otherwise resumes
 *       iff `hasActiveProblem || settledConcludes === 0 || !isUnitCompletedStatus(unit.status)`.
 *  4. `skip_challenge`: resumes latest post-reset Skip Challenge iff
 *     `!isEnded && !hasSkipPassed && !hasAnyNonCleanConclude`.
 */
export function findResumableUnitSession(
	params: FindResumableUnitSessionParams,
): ResumableSessionCandidate | null {
	const {
		unit,
		role,
		candidates,
		resumeExisting = true,
		problemId = null,
		spacedRevisitsEnabled = false,
		nowMs = Date.now(),
	} = params;

	if (resumeExisting === false) return null;

	const eligible = candidates
		.filter((c) => c.link.unitId === unit.id && c.link.role === role)
		.sort((a, b) => b.link.createdAt.localeCompare(a.link.createdAt));

	if (eligible.length === 0) return null;

	if (role === "lesson") {
		for (const cand of eligible) {
			if (isSessionBeforeReset(cand.link.createdAt, unit.resetAtMs)) continue;
			return cand;
		}
		return null;
	}

	if (role === "skip_challenge") {
		for (const cand of eligible) {
			if (isSessionBeforeReset(cand.link.createdAt, unit.resetAtMs)) continue;
			const ended = cand.practiceEnded ?? cand.link.practiceSummary?.ended ?? isPracticeTranscriptEnded(cand.messages, "skip_challenge");
			if (ended) continue;
			const audit = auditSkipChallengeTranscript(cand.messages);
			if (audit.hasAnyUnitPass || audit.hasNonCleanConclude) continue;
			return cand;
		}
		return null;
	}

	// `role === "practice"`
	const cleanProblemId = typeof problemId === "string" && problemId.trim() ? problemId.trim() : null;
	const revisitDue = isUnitRevisitDue(unit, spacedRevisitsEnabled, nowMs);
	const revisitDueMs = unit.revisitDueAt ? Date.parse(unit.revisitDueAt) : NaN;

	for (const cand of eligible) {
		if (isSessionBeforeReset(cand.link.createdAt, unit.resetAtMs)) continue;
		const ended = cand.practiceEnded ?? cand.link.practiceSummary?.ended ?? isPracticeTranscriptEnded(cand.messages, "practice");
		if (ended) continue;

		const settledConcludes = collectCleanConcludeCalls(cand.messages).filter(
			(c) => !c.isSyntheticDismissal,
		);

		if (cleanProblemId) {
			if (cand.link.problemId !== cleanProblemId) continue;
			const alreadyConcludedProblem = settledConcludes.some(
				(c) => c.curriculumProblemId === cleanProblemId,
			);
			if (alreadyConcludedProblem) continue;
			return cand;
		}

		// General Practice without explicit `problemId`:
		if (revisitDue && settledConcludes.length > 0) {
			const hasPreRevisitConclude =
				!Number.isFinite(revisitDueMs) || settledConcludes.some((c) => c.atMs < revisitDueMs);
			if (hasPreRevisitConclude) continue;
		}

		const hasActiveProblem = activeProblemOf(cand.messages as LhMessage[]) !== null;
		if (hasActiveProblem || settledConcludes.length === 0 || !isUnitCompletedStatus(unit.status)) {
			return cand;
		}
	}

	return null;
}

// ─── 4. Shared Progress Formatting & Author Label Extraction (`S-01`, `D3`) ─

/** Format curriculum progress headline honestly (`"0 of 6 solid"` or `"0 of 6 solid · 1 explored"`). */
export function formatCurriculumProgressCount(
	completedUnits: number,
	totalUnits: number,
	exploredOnlyUnits = 0,
): string {
	const base = `${completedUnits} of ${totalUnits} solid`;
	return exploredOnlyUnits > 0 ? `${base} · ${exploredOnlyUnits} explored` : base;
}

const AUTHOR_PREFIX_PATTERNS: readonly RegExp[] = [
	/^([A-Z][a-z]{2,20}\s+(?:Problem|Exercise|MCQ|Multiple[- ]Choice|Example|Puzzle|Question|Walkthrough)\s+(?:[A-Z]?\d+(?:\.\d+)*|[A-Z](?:\.\d+)?))(?:\b|$)/,
	/^((?:Problem|Exercise|MCQ|Multiple[- ]Choice|Example|Puzzle|Question|Walkthrough)\s+(?:[A-Z]?\d+(?:\.\d+)*|[A-Z](?:\.\d+)?))(?:\b|$)/i,
	/^([A-Z][a-z]{2,20}\s+\d+(?:\.\d+)+)(?:\b|$)/,
	/^([A-Z][a-z]{2,20}:\s*[^—–\n(]{2,48}?)(?=\s+[—–-]\s+|\s*\(|$)/,
	/^((?:DP|CSES|CF|ABC|ARC|USACO)[-\s]?[A-Z0-9]{1,8})(?:\b|$)/,
];

/**
 * Deterministic author-label extraction shared by `corpus-compiler.ts` and
 * `curricula-context.ts:hydrateUnitProblemInputs()` (`D3`).
 */
export function extractAuthorLabelFromTitle(title: string): string | null {
	const trimmed = title.trim();
	if (!trimmed) return null;
	for (const re of AUTHOR_PREFIX_PATTERNS) {
		const match = re.exec(trimmed);
		if (match?.[1]) {
			return match[1].trim().slice(0, 120);
		}
	}
	return null;
}
