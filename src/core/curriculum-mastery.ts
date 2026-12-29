/**
 * Pure Curriculum Mastery & Transcript Evidence Scanners (`Workstream 5 — Pillars 2 & 3`).
 *
 * Browser-safe, zero Node/DB/server imports so `src/core/`, `src/store/` (including
 * `v10 -> v11` migrations running on a raw `DatabaseSync` handle), and `src/server/`
 * share ONE single source of truth with zero circular dependencies and zero drift
 * between live Lesson sync, live Practice sync, and deletion reconciliation.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
	CurriculumObjective,
	CurriculumUnitDiagnosticState,
	UnitStatus,
} from "./contracts/curriculum.ts";
import type { PlanTree } from "./contracts/plan.ts";
import { foldCepedaRevisits, type FoldedCepedaRevisit } from "./curriculum-revisit.ts";
import {
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	type LhMessage,
} from "./native-message-constructors.ts";
import { pluginQuestionResultMatches } from "./native-message-scans.ts";
import { readPluginProblemSnapshot } from "./plugin-problems.ts";
import { readPluginQuestionAnswer, readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { normalizeQuizType } from "./question-core.ts";

// ─── Pure Transcript Scanners ────────────────────────────────────────────────

export interface ConcludeCallRecord {
	readonly toolCallId: string;
	readonly outcome: string;
	readonly rung: string | null;
	readonly missClass: string | null;
	readonly retest: boolean;
	readonly isSyntheticDismissal: boolean;
	readonly atMs: number;
	readonly msgIndex: number;
	readonly objectiveIds: readonly string[];
	readonly targetNodeIds: readonly string[];
	readonly curriculumProblemId: string | null;
	readonly misconception: string | null;
	readonly verdict: string;
}

export interface ProbeObjectiveReadItem {
	readonly objectiveId: string;
	readonly status: "demonstrated" | "gap" | "unassessed";
	readonly note: string;
	readonly misconception: string | null;
}

export interface LessonCheckOutcome {
	readonly toolCallId: string;
	readonly toolName: string;
	readonly modality?: string;
	readonly nodeId: string | null;
	readonly objectiveIds: readonly string[];
	readonly passed: boolean;
	readonly misconception: string | null;
	readonly atMs: number;
	/** Message index of the assistant message posing the check or recording lesson evidence. */
	readonly msgIndex?: number;
	/** Check prompt / evidence summary text used for direct `[sky:<id>]` attribution. */
	readonly contextText?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return [
		...new Set(
			value
				.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
				.map((v) => v.trim()),
		),
	];
}

function readOptionalId(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Scan a Practice / Skip Challenge transcript for all settled `conclude` calls,
 * pairing each with its preceding posed `problem` or plugin problem (`coding_problem`)
 * to inherit `objectiveIds`, `target` Sky nodes, and `curriculumProblemId`.
 */
export function collectCleanConcludeCalls(
	messages: readonly LhMessage[],
	fallbackTimestampMs: number = Date.now(),
): ConcludeCallRecord[] {
	const errorResultIds = new Set<string>();
	const answeredTimestamps = new Map<string, number>();
	const pluginProblemByCallId = new Map<
		string,
		{ objectiveIds: string[]; target: string[]; curriculumProblemId: string | null }
	>();

	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		if (m.toolName === PRACTICE_CONCLUDE_TOOL) {
			if (m.isError) errorResultIds.add(m.toolCallId);
			else {
				const ts =
					typeof m.timestamp === "number" && Number.isFinite(m.timestamp) && m.timestamp > 0 ? m.timestamp : 0;
				answeredTimestamps.set(m.toolCallId, ts);
			}
			continue;
		}
		if (
			!m.isError &&
			m.details &&
			typeof m.details === "object" &&
			"pluginProblem" in (m.details as Record<string, unknown>)
		) {
			const snap = readPluginProblemSnapshot((m.details as Record<string, unknown>).pluginProblem);
			if (snap) {
				pluginProblemByCallId.set(m.toolCallId, {
					objectiveIds: readStringArray(snap.input.objectiveIds),
					target: readStringArray(snap.input.target),
					curriculumProblemId: readOptionalId(snap.input.curriculumProblemId),
				});
			}
		}
	}

	let activeProblemObjectives: string[] = [];
	let activeProblemTargets: string[] = [];
	let activeProblemCurriculumProblemId: string | null = null;

	const out: ConcludeCallRecord[] = [];
	messages.forEach((m, msgIndex) => {
		if (m.role !== "assistant") return;
		const assistant = m as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") return;
		const assistantTs =
			typeof assistant.timestamp === "number" && Number.isFinite(assistant.timestamp) && assistant.timestamp > 0
				? assistant.timestamp
				: 0;
		for (const block of assistant.content) {
			if (block.type !== "toolCall") continue;
			const args = (block.arguments ?? {}) as Record<string, unknown>;

			if (block.name === PRACTICE_PROBLEM_TOOL) {
				activeProblemObjectives = readStringArray(args.objectiveIds);
				activeProblemTargets = readStringArray(args.target);
				activeProblemCurriculumProblemId = readOptionalId(args.curriculumProblemId);
				continue;
			}
			if (pluginProblemByCallId.has(block.id)) {
				const snapInfo = pluginProblemByCallId.get(block.id)!;
				activeProblemObjectives = snapInfo.objectiveIds;
				activeProblemTargets = snapInfo.target;
				activeProblemCurriculumProblemId = snapInfo.curriculumProblemId;
				continue;
			}

			if (block.name !== PRACTICE_CONCLUDE_TOOL) continue;
			if (errorResultIds.has(block.id)) continue;
			if (!answeredTimestamps.has(block.id)) continue;

			const outcome = typeof args.outcome === "string" ? args.outcome : "";
			const rung = typeof args.rung === "string" ? args.rung : null;
			const missClass = typeof args.missClass === "string" ? args.missClass : null;
			const retest = args.retest === true;
			const isSyntheticDismissal = outcome === "dismissed" || block.id.startsWith("dismiss_conclude_");
			const resultTs = answeredTimestamps.get(block.id) ?? 0;
			const atMs = resultTs || assistantTs || fallbackTimestampMs;
			const concludeObjectives = readStringArray(args.objectiveIds);
			const effectiveObjectives = concludeObjectives.length > 0 ? concludeObjectives : activeProblemObjectives;
			const effectiveTargets = activeProblemTargets;
			const rawMisconception = typeof args.misconception === "string" ? args.misconception.trim() : "";
			const verdict = typeof args.verdict === "string" ? args.verdict.trim() : "";

			out.push({
				toolCallId: block.id,
				outcome,
				rung,
				missClass,
				retest,
				isSyntheticDismissal,
				atMs,
				msgIndex,
				objectiveIds: effectiveObjectives,
				targetNodeIds: effectiveTargets,
				curriculumProblemId: activeProblemCurriculumProblemId,
				misconception: rawMisconception || null,
				verdict,
			});

			activeProblemObjectives = [];
			activeProblemTargets = [];
			activeProblemCurriculumProblemId = null;
		}
	});
	return out;
}

/** Collect clean `probe_done.assessment.objectiveReads` entries from a Lesson transcript. */
export function collectProbeObjectiveReads(messages: readonly LhMessage[]): ProbeObjectiveReadItem[] {
	const errorIds = new Set<string>();
	for (const m of messages) {
		if (
			m.role === "toolResult" &&
			m.toolName === "probe_done" &&
			(m.isError ||
				(typeof m.details === "object" &&
					m.details !== null &&
					(m.details as { ok?: unknown }).ok === false))
		) {
			errorIds.add(m.toolCallId);
		}
	}
	const out: ProbeObjectiveReadItem[] = [];
	for (const m of messages) {
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		if (!Array.isArray(m.content)) continue;
		for (const block of m.content) {
			if (block.type !== "toolCall" || block.name !== "probe_done" || errorIds.has(block.id)) continue;
			const assessment = (block.arguments as { assessment?: { objectiveReads?: unknown } } | undefined)?.assessment;
			if (!Array.isArray(assessment?.objectiveReads)) continue;
			for (const entry of assessment.objectiveReads) {
				if (!entry || typeof entry !== "object") continue;
				const rec = entry as { objectiveId?: unknown; status?: unknown; note?: unknown; misconception?: unknown };
				if (
					typeof rec.objectiveId === "string" &&
					(rec.status === "demonstrated" || rec.status === "gap" || rec.status === "unassessed") &&
					typeof rec.note === "string"
				) {
					const misconception =
						typeof rec.misconception === "string" && rec.misconception.trim().length > 0
							? rec.misconception.trim()
							: null;
					out.push({
						objectiveId: rec.objectiveId.trim(),
						status: rec.status,
						note: rec.note.trim(),
						misconception,
					});
				}
			}
		}
	}
	return out;
}

/**
 * Collect all settled post-teaching checks (`type !== "predict"`) from a Lesson transcript:
 * `quiz`, `explain` + `record_explanation_grade`, plugin teach questions (`coding_question`),
 * and modality-aware `record_lesson_evidence` outcomes.
 */
export function collectLessonCheckOutcomes(
	tree: PlanTree | null | undefined,
	messages: readonly LhMessage[],
	fallbackMs: number = Date.now(),
): LessonCheckOutcome[] {
	const nodeObjectivesById = new Map<string, readonly string[]>();
	for (const node of tree?.nodes ?? []) {
		if (Array.isArray(node.objectiveIds) && node.objectiveIds.length > 0) {
			nodeObjectivesById.set(node.id, node.objectiveIds);
		}
	}

	const explanationGrades = new Map<string, { passed: boolean; misconception: string | null }>();
	const gradeErrorIds = new Set<string>();
	const evidenceResultsByCallId = new Map<string, { ok: boolean; atMs: number }>();
	for (const msg of messages) {
		if (msg.role !== "toolResult") continue;
		if (msg.toolName === "record_explanation_grade" && msg.isError) {
			gradeErrorIds.add(msg.toolCallId);
		} else if (msg.toolName === "record_lesson_evidence") {
			const ok = !msg.isError && !(isPlainRecord(msg.details) && msg.details.ok === false);
			const ts =
				typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp) && msg.timestamp > 0
					? msg.timestamp
					: 0;
			evidenceResultsByCallId.set(msg.toolCallId, { ok, atMs: ts });
		}
	}
	for (const msg of messages) {
		if (msg.role !== "assistant" || msg.stopReason === "error" || msg.stopReason === "aborted") continue;
		if (!Array.isArray(msg.content)) continue;
		for (const block of msg.content) {
			if (block.type !== "toolCall" || block.name !== "record_explanation_grade") continue;
			if (gradeErrorIds.has(block.id)) continue;
			const args = block.arguments as { toolCallId?: unknown; passed?: unknown; misconception?: unknown } | undefined;
			if (typeof args?.toolCallId === "string" && typeof args?.passed === "boolean") {
				const misc =
					typeof args.misconception === "string" && args.misconception.trim() ? args.misconception.trim() : null;
				explanationGrades.set(args.toolCallId, { passed: args.passed, misconception: misc });
			}
		}
	}

	const outcomes: LessonCheckOutcome[] = [];

	for (let mi = 0; mi < messages.length; mi++) {
		const message = messages[mi]!;
		if (message.role !== "assistant") continue;
		const assistant = message as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		if (!Array.isArray(assistant.content)) continue;
		const assistantTs =
			typeof assistant.timestamp === "number" && Number.isFinite(assistant.timestamp) && assistant.timestamp > 0
				? assistant.timestamp
				: 0;

		for (const [contentIndex, block] of assistant.content.entries()) {
			if (block.type !== "toolCall") continue;
			const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);

			if (annotation.status === "absent") {
				if (block.name === "record_lesson_evidence") {
					const evResult = evidenceResultsByCallId.get(block.id);
					if (!evResult?.ok) continue;
					const args = block.arguments as
						| {
								nodeId?: unknown;
								modality?: unknown;
								status?: unknown;
								misconception?: unknown;
								evidenceSummary?: unknown;
						  }
						| undefined;
					if (args?.status !== "demonstrated" && args?.status !== "gap") continue;
					const nodeId = typeof args.nodeId === "string" ? args.nodeId : null;
					const objectiveIds = nodeId ? (nodeObjectivesById.get(nodeId) ?? []) : [];
					const modality = typeof args.modality === "string" ? args.modality : undefined;
					const explicitMisc =
						args.status === "gap" && typeof args.misconception === "string" && args.misconception.trim()
							? args.misconception.trim()
							: null;
					const evidenceSummary =
						typeof args.evidenceSummary === "string" && args.evidenceSummary.trim()
							? args.evidenceSummary.trim()
							: undefined;
					outcomes.push({
						toolCallId: block.id,
						toolName: "record_lesson_evidence",
						...(modality ? { modality } : {}),
						nodeId,
						objectiveIds,
						passed: args.status === "demonstrated",
						misconception: explicitMisc,
						atMs: evResult.atMs || assistantTs || fallbackMs,
						msgIndex: mi,
						...(evidenceSummary ? { contextText: evidenceSummary } : {}),
					});
					continue;
				}
				if (block.name !== "quiz" && block.name !== "explain") continue;
				const args = block.arguments as { nodeId?: unknown; type?: unknown; question?: unknown } | undefined;
				if (normalizeQuizType(args?.type) === "predict") continue;
				const nodeId = typeof args?.nodeId === "string" ? args.nodeId : null;
				const objectiveIds = nodeId ? (nodeObjectivesById.get(nodeId) ?? []) : [];

				let matched: LhMessage | undefined;
				for (let ri = mi + 1; ri < messages.length; ri++) {
					const cand = messages[ri]!;
					if (
						cand.role === "toolResult" &&
						!cand.isError &&
						cand.toolCallId === block.id &&
						cand.toolName === block.name
					) {
						matched = cand;
						break;
					}
				}
				if (!matched || matched.role !== "toolResult") continue;
				const details = isPlainRecord(matched.details) ? matched.details : undefined;
				if (details?.dismissed === true) continue;
				const resultTs =
					typeof matched.timestamp === "number" && Number.isFinite(matched.timestamp) && matched.timestamp > 0
						? matched.timestamp
						: 0;
				const atMs = resultTs || assistantTs || fallbackMs;
				const rawQuestion = typeof args?.question === "string" ? args.question.trim() : "";

				if (block.name === "quiz") {
					const passed = details?.correct === true && details.dontKnow !== true;
					const failed = details?.correct === false || details?.dontKnow === true;
					if (!passed && !failed) continue;
					const qText = rawQuestion.slice(0, 140);
					outcomes.push({
						toolCallId: block.id,
						toolName: "quiz",
						nodeId,
						objectiveIds,
						passed,
						misconception: failed && qText ? `Missed lesson check: ${qText}` : null,
						atMs,
						msgIndex: mi,
						...(rawQuestion ? { contextText: rawQuestion } : {}),
					});
				} else {
					const explicitGrade = explanationGrades.get(block.id);
					if (explicitGrade) {
						outcomes.push({
							toolCallId: block.id,
							toolName: "explain",
							nodeId,
							objectiveIds,
							passed: explicitGrade.passed,
							misconception: explicitGrade.passed ? null : explicitGrade.misconception,
							atMs,
							msgIndex: mi,
							...(rawQuestion ? { contextText: rawQuestion } : {}),
						});
					} else if (details?.dontKnow === true) {
						outcomes.push({
							toolCallId: block.id,
							toolName: "explain",
							nodeId,
							objectiveIds,
							passed: false,
							misconception: "Signaled gap on free-recall check",
							atMs,
							msgIndex: mi,
							...(rawQuestion ? { contextText: rawQuestion } : {}),
						});
					}
				}
				continue;
			}

			if (annotation.status !== "posed" || annotation.snapshot.variant !== "teach") continue;
			const input = annotation.snapshot.input as { nodeId?: unknown; type?: unknown; question?: unknown } | undefined;
			if (normalizeQuizType(input?.type) === "predict") continue;
			const nodeId = typeof input?.nodeId === "string" ? input.nodeId : null;
			const objectiveIds = nodeId ? (nodeObjectivesById.get(nodeId) ?? []) : [];
			const occurrence = {
				messageId: message.id,
				contentIndex,
				toolCallId: block.id,
				toolName: block.name,
			};
			let matched: LhMessage | undefined;
			for (let ri = mi + 1; ri < messages.length; ri++) {
				if (pluginQuestionResultMatches(messages[ri]!, occurrence, annotation)) {
					matched = messages[ri]!;
					break;
				}
			}
			if (!matched || matched.role !== "toolResult") continue;
			const answer = readPluginQuestionAnswer(matched.details, annotation.snapshot);
			if (!answer?.grading || !("result" in answer.grading) || !isPlainRecord(answer.grading.result)) continue;
			const status = answer.grading.result.status;
			if (status !== "passed" && status !== "failed") continue;
			const summary =
				typeof answer.grading.result.summary === "string" && answer.grading.result.summary.trim()
					? answer.grading.result.summary.trim().slice(0, 180)
					: null;
			const resultTs =
				typeof matched.timestamp === "number" && Number.isFinite(matched.timestamp) && matched.timestamp > 0
					? matched.timestamp
					: 0;
			const rawQuestion = typeof input?.question === "string" ? input.question.trim() : "";
			outcomes.push({
				toolCallId: block.id,
				toolName: block.name,
				nodeId,
				objectiveIds,
				passed: status === "passed",
				misconception:
					status === "failed"
						? summary
							? `Failed ${block.name}: ${summary}`
							: `Failed ${block.name} check`
						: null,
				atMs: resultTs || assistantTs || fallbackMs,
				msgIndex: mi,
				...(rawQuestion ? { contextText: rawQuestion } : {}),
			});
		}
	}

	return outcomes;
}

// ─── Unified Commutative Unit Mastery & Diagnostic Reducer ───────────────────

export interface UnitLessonEvidenceSnapshot {
	readonly chatId: string;
	readonly createdAt: string;
	readonly planComplete: boolean;
	readonly hasAssistantReply: boolean;
	readonly probeReads: readonly ProbeObjectiveReadItem[];
	readonly checks: readonly LessonCheckOutcome[];
}

export interface UnitPracticeConcludeItem {
	readonly toolCallId: string;
	readonly chatId: string;
	readonly chatCreatedAt: string;
	readonly msgIndex: number;
	readonly sourceRole?: "practice" | "skip_challenge";
	readonly outcome: string;
	readonly rung: string | null;
	readonly missClass: string | null;
	readonly retest: boolean;
	readonly atMs: number;
	readonly objectiveIds: readonly string[];
	readonly targetNodeIds: readonly string[];
	readonly curriculumProblemId: string | null;
	readonly misconception: string | null;
	readonly verdict: string;
}

export interface SkipPassedObjectiveCredit {
	readonly objectiveId: string;
	readonly concludeToolCallId: string;
	readonly note: string;
	readonly atMs: number;
}

export interface FoldedProblemStats {
	readonly attemptsCount: number;
	readonly solvedCleanCount: number;
	readonly lastOutcome: string;
	readonly lastRung: string | null;
	readonly lastMissClass: string | null;
	readonly lastAttemptedAt: string;
}

export interface FoldedUnitMasteryResult {
	readonly status: UnitStatus;
	readonly objectives: CurriculumObjective[];
	readonly diagnosticState: CurriculumUnitDiagnosticState;
	readonly usedObjectiveMapping: boolean;
	readonly revisit: FoldedCepedaRevisit | null;
	readonly problemStatsById: ReadonlyMap<string, FoldedProblemStats>;
}

export function isCleanPracticeSolve(
	c: Pick<ConcludeCallRecord, "outcome" | "rung" | "retest">,
): boolean {
	return c.outcome === "solved" && (c.rung === null || c.rung === "R0") && !c.retest;
}

export function isObjectivePracticeMiss(
	c: Pick<ConcludeCallRecord, "outcome" | "missClass">,
): boolean {
	return c.outcome === "surrendered" || c.outcome === "movedOn" || c.missClass === "structural";
}

function dedupeKeepLatest(items: readonly string[], cap: number): string[] {
	const seen = new Set<string>();
	const reversed: string[] = [];
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!.trim();
		if (!item || seen.has(item)) continue;
		seen.add(item);
		reversed.push(item);
		if (reversed.length >= cap) break;
	}
	return reversed.reverse();
}

export interface FoldUnitMasteryParams {
	readonly baseObjectives: readonly CurriculumObjective[];
	readonly currentStatus: UnitStatus;
	readonly currentDiagnosticState?: CurriculumUnitDiagnosticState;
	readonly lessonSessions: readonly UnitLessonEvidenceSnapshot[];
	readonly practiceConcludes: readonly UnitPracticeConcludeItem[];
	readonly hasSurvivingSkipVerified?: boolean;
	readonly skipVerifiedAtMs?: number | null;
	readonly skipPassedObjectiveEvidence?: readonly SkipPassedObjectiveCredit[];
	readonly resetAtMs?: number | null;
	readonly skipValidAfterMs?: number | null;
	readonly manualStatusFloor?: "explored" | null;
	readonly hasAnyAssistantReply?: boolean;
	/** Preserve manual-only status/objective overrides when zero sessions exist (default false for deletion resets). */
	readonly preserveManualWhenNoEvidence?: boolean;
}

/**
 * Single pure, deterministic, commutative reducer shared across live Lesson sync,
 * live Practice/Skip sync, and `reconcileUnitAfterSessionDeleted()`.
 */
export function foldUnitMasteryState(params: FoldUnitMasteryParams): FoldedUnitMasteryResult {
	const {
		baseObjectives,
		currentStatus,
		currentDiagnosticState,
		lessonSessions,
		practiceConcludes,
		hasSurvivingSkipVerified = false,
		skipVerifiedAtMs = null,
		skipPassedObjectiveEvidence = [],
		resetAtMs = null,
		manualStatusFloor = null,
		hasAnyAssistantReply = false,
		preserveManualWhenNoEvidence = false,
	} = params;

	const resetCutoff = typeof resetAtMs === "number" && Number.isFinite(resetAtMs) && resetAtMs > 0 ? resetAtMs : 0;
	const beforeResetIso = (iso: string | undefined): boolean => {
		if (resetCutoff <= 0 || !iso) return false;
		const ms = Date.parse(iso);
		return Number.isFinite(ms) && ms <= resetCutoff;
	};

	const sortedLessons = lessonSessions
		.filter((l) => !beforeResetIso(l.createdAt))
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.chatId.localeCompare(b.chatId));

	const sortedConcludes = practiceConcludes
		.filter((c) => !beforeResetIso(c.chatCreatedAt) && !(resetCutoff > 0 && c.atMs > 0 && c.atMs <= resetCutoff))
		.sort(
			(a, b) =>
				a.atMs - b.atMs ||
				a.chatCreatedAt.localeCompare(b.chatCreatedAt) ||
				a.msgIndex - b.msgIndex ||
				a.toolCallId.localeCompare(b.toolCallId),
		);

	const survivingSkipCredits = skipPassedObjectiveEvidence.filter(
		(e) => !(resetCutoff > 0 && e.atMs > 0 && e.atMs <= resetCutoff),
	);

	// Aggregate WS-2 `curriculum_problems` stats deterministically across all surviving concludes.
	const problemStatsById = new Map<string, FoldedProblemStats>();
	for (const c of sortedConcludes) {
		if (!c.curriculumProblemId) continue;
		const prev = problemStatsById.get(c.curriculumProblemId);
		const atIso = new Date(c.atMs || Date.now()).toISOString();
		problemStatsById.set(c.curriculumProblemId, {
			attemptsCount: (prev?.attemptsCount ?? 0) + 1,
			solvedCleanCount: (prev?.solvedCleanCount ?? 0) + (isCleanPracticeSolve(c) ? 1 : 0),
			lastOutcome: c.outcome,
			lastRung: c.rung,
			lastMissClass: c.missClass,
			lastAttemptedAt: atIso,
		});
	}

	const cloneObjectives = (): CurriculumObjective[] =>
		baseObjectives.map((o) => ({ ...o, ...(o.evidenceRefs ? { evidenceRefs: [...o.evidenceRefs] } : {}) }));
	const blankObjectives = (): CurriculumObjective[] =>
		baseObjectives.map((o) => ({ id: o.id, text: o.text, status: "unassessed" as const }));

	// Respect bypassed upfront — never auto-demote or mutate a deliberately bypassed unit.
	if (currentStatus === "bypassed") {
		return {
			status: "bypassed",
			objectives: cloneObjectives(),
			diagnosticState: currentDiagnosticState ? { ...currentDiagnosticState } : {},
			usedObjectiveMapping: false,
			revisit: null,
			problemStatsById,
		};
	}

	const hasAnySessionEvidence =
		sortedLessons.length > 0 ||
		sortedConcludes.length > 0 ||
		hasSurvivingSkipVerified ||
		survivingSkipCredits.length > 0;

	if (!hasAnySessionEvidence) {
		if (manualStatusFloor === "explored") {
			return {
				status: "explored",
				objectives: blankObjectives(),
				diagnosticState: {},
				usedObjectiveMapping: false,
				revisit: null,
				problemStatsById,
			};
		}
		return {
			status: preserveManualWhenNoEvidence ? currentStatus : hasAnyAssistantReply ? "in_progress" : "not_started",
			objectives: preserveManualWhenNoEvidence ? cloneObjectives() : blankObjectives(),
			diagnosticState: preserveManualWhenNoEvidence && currentDiagnosticState ? { ...currentDiagnosticState } : {},
			usedObjectiveMapping: false,
			revisit: null,
			problemStatsById,
		};
	}

	// Start from clean baseline objectives; if `hasSurvivingSkipVerified` is true, preserve
	// the verified objective snapshot written by `skip_challenge_passed`.
	const byId = new Map<string, CurriculumObjective>(
		(hasSurvivingSkipVerified ? cloneObjectives() : blankObjectives()).map((o) => [o.id, o]),
	);

	let lastEventAtMs = 0;
	let lastEventOutcome: string | undefined;
	const unmappedLessonMisconceptions: string[] = [];

	// ── Pass 1: Chronological Fold of All Surviving Unit Lessons ──
	for (const lesson of sortedLessons) {
		for (const r of lesson.probeReads) {
			const cur = byId.get(r.objectiveId);
			if (!cur || cur.status === "demonstrated") continue;
			if (r.status === "gap") {
				const explicitMisc =
					typeof r.misconception === "string" && r.misconception.trim().length > 0
						? r.misconception.trim()
						: undefined;
				byId.set(r.objectiveId, {
					...cur,
					status: "gap",
					...(explicitMisc ? { misconception: explicitMisc } : {}),
				});
			}
		}

		for (const chk of lesson.checks) {
			const atMs = Number.isFinite(chk.atMs) && chk.atMs > 0 ? chk.atMs : Date.now();
			const atIso = new Date(atMs).toISOString();
			if (atMs >= lastEventAtMs) {
				lastEventAtMs = atMs;
				lastEventOutcome = chk.passed ? "lesson_passed" : "lesson_missed";
			}

			if (chk.objectiveIds.length === 0) {
				if (!chk.passed && chk.misconception) {
					unmappedLessonMisconceptions.push(chk.misconception);
				}
				continue;
			}

			let matchedAnyObjective = false;
			for (const oid of chk.objectiveIds) {
				const cur = byId.get(oid);
				if (!cur) continue;
				matchedAnyObjective = true;
				const refs = new Set(cur.evidenceRefs ?? []);
				refs.add(chk.toolCallId);

				if (cur.status === "demonstrated") {
					byId.set(oid, { ...cur, evidenceRefs: [...refs], lastAssessedAt: atIso });
					continue;
				}
				if (!chk.passed) {
					byId.set(oid, {
						...cur,
						status: "gap",
						evidenceRefs: [...refs],
						...(chk.misconception ? { misconception: chk.misconception } : {}),
						lastAssessedAt: atIso,
					});
				} else if (cur.status === "gap") {
					// Passing a subsequent check clears a Lesson-origin gap back to unassessed,
					// NEVER inflating status to "demonstrated" (cold retrieval practice is the gate).
					byId.set(oid, {
						...cur,
						status: "unassessed",
						misconception: undefined,
						evidenceRefs: [...refs],
						lastAssessedAt: atIso,
					});
				} else {
					byId.set(oid, {
						...cur,
						evidenceRefs: [...refs],
						lastAssessedAt: atIso,
					});
				}
			}
			if (!matchedAnyObjective && !chk.passed && chk.misconception) {
				unmappedLessonMisconceptions.push(chk.misconception);
			}
		}
	}

	// Preserve legacy per-objective `skip_challenge_passed` evidence across `skipValidAfterMs` (`A-5`).
	const practiceBackedDemonstrated = new Set<string>();
	for (const credit of survivingSkipCredits) {
		const cur = byId.get(credit.objectiveId);
		if (!cur) continue;
		const refs = new Set(cur.evidenceRefs ?? []);
		if (credit.concludeToolCallId) refs.add(credit.concludeToolCallId);
		const atIso = credit.atMs > 0 ? new Date(credit.atMs).toISOString() : cur.lastAssessedAt;
		byId.set(credit.objectiveId, {
			...cur,
			status: "demonstrated",
			evidence: credit.note || cur.evidence || "Verified in test-out",
			evidenceRefs: [...refs],
			misconception: undefined,
			...(atIso ? { lastAssessedAt: atIso } : {}),
		});
		practiceBackedDemonstrated.add(credit.objectiveId);
		if (credit.atMs >= lastEventAtMs) {
			lastEventAtMs = credit.atMs;
			lastEventOutcome = "solved";
		}
	}

	// ── Pass 2: Chronological Fold of All Surviving Unit Practice & Skip Concludes ──
	const validObjectiveIds = new Set(baseObjectives.map((o) => o.id));
	const usedObjectiveMapping =
		survivingSkipCredits.some((e) => validObjectiveIds.has(e.objectiveId)) ||
		sortedConcludes.some((c) => c.objectiveIds.some((id) => validObjectiveIds.has(id)));
	const solidThreshold = Math.max(1, baseObjectives.length || 1);
	let unmappedPracticeMisconceptions: string[] = [];
	let runningCleanCount = 0;
	let regularPracticeCleanCount = 0;
	let lastCleanSolveRole: "practice" | "skip_challenge" | null = null;
	let completionAtMs: number | null = null;
	let wasCompleteBefore = baseObjectives.length > 0 && baseObjectives.every((o) => byId.get(o.id)?.status === "demonstrated");

	for (const c of sortedConcludes) {
		const atMs = Number.isFinite(c.atMs) && c.atMs > 0 ? c.atMs : Date.now();
		const atIso = new Date(atMs).toISOString();
		const role = c.sourceRole ?? "practice";
		const isClean = isCleanPracticeSolve(c);
		if (atMs >= lastEventAtMs) {
			lastEventAtMs = atMs;
			lastEventOutcome = c.outcome;
		}
		if (isClean) {
			runningCleanCount++;
			if (role !== "skip_challenge") regularPracticeCleanCount++;
			lastCleanSolveRole = role;
		}

		const validTargets = c.objectiveIds.filter((id) => validObjectiveIds.has(id));
		if (usedObjectiveMapping && validTargets.length > 0) {
			for (const oid of validTargets) {
				const cur = byId.get(oid);
				if (!cur) continue;
				const refs = new Set(cur.evidenceRefs ?? []);
				refs.add(c.toolCallId);
				if (isClean) {
					byId.set(oid, {
						...cur,
						status: "demonstrated",
						evidence: c.verdict ? c.verdict.slice(0, 200) : (cur.evidence ?? "Demonstrated in unit practice"),
						evidenceRefs: [...refs],
						misconception: undefined,
						lastAssessedAt: atIso,
					});
					if (role !== "skip_challenge") practiceBackedDemonstrated.add(oid);
				} else if (isObjectivePracticeMiss(c)) {
					byId.set(oid, {
						...cur,
						status: "gap",
						evidenceRefs: [...refs],
						misconception: c.misconception ?? (c.verdict ? c.verdict.slice(0, 180) : cur.misconception),
						lastAssessedAt: atIso,
					});
					practiceBackedDemonstrated.delete(oid);
				} else {
					byId.set(oid, {
						...cur,
						evidenceRefs: [...refs],
						...(c.misconception ? { misconception: c.misconception } : {}),
						lastAssessedAt: atIso,
					});
				}
			}
		} else {
			if (isClean) {
				unmappedPracticeMisconceptions = [];
			} else {
				const m = c.misconception || (isObjectivePracticeMiss(c) && c.verdict ? c.verdict.slice(0, 180) : "");
				if (m) unmappedPracticeMisconceptions.push(m);
			}
		}

		const nowComplete = usedObjectiveMapping
			? baseObjectives.length > 0 && baseObjectives.every((o) => byId.get(o.id)?.status === "demonstrated")
			: runningCleanCount >= solidThreshold;
		if (nowComplete && !wasCompleteBefore) {
			completionAtMs = atMs;
		}
		wasCompleteBefore = nowComplete;
	}

	// Legacy untagged fallback: promote objectives when regular practice meets solidThreshold.
	const solidEligibleUntagged =
		!usedObjectiveMapping &&
		runningCleanCount >= solidThreshold &&
		(regularPracticeCleanCount >= solidThreshold || lastCleanSolveRole !== "skip_challenge");
	if (solidEligibleUntagged && !hasSurvivingSkipVerified) {
		for (const o of baseObjectives) {
			const cur = byId.get(o.id) ?? o;
			if (cur.status !== "demonstrated") {
				byId.set(o.id, {
					...cur,
					status: "demonstrated",
					evidence: cur.evidence ?? "Demonstrated in unit practice",
					misconception: undefined,
				});
			}
		}
	}

	const objectives = baseObjectives.map((o) => byId.get(o.id) ?? o);
	const allDemonstrated = objectives.length > 0 && objectives.every((o) => o.status === "demonstrated");
	const anyDemonstrated = objectives.some((o) => o.status === "demonstrated");
	const anyPlanComplete = sortedLessons.some((l) => l.planComplete);
	const anyLessonReply = sortedLessons.some((l) => l.hasAssistantReply);
	const solidEligibleMapped =
		usedObjectiveMapping &&
		allDemonstrated &&
		(practiceBackedDemonstrated.size === baseObjectives.length || lastCleanSolveRole !== "skip_challenge");

	// ── Pass 4: Honest Unit Status Derivation (Capped Below `solid` on Unverified Skip) ──
	let status: UnitStatus = "not_started";
	if (hasSurvivingSkipVerified) {
		status = "skipped_verified";
	} else if (usedObjectiveMapping ? solidEligibleMapped : solidEligibleUntagged) {
		status = "solid";
	} else if (anyPlanComplete || manualStatusFloor === "explored") {
		status = "explored";
	} else if (usedObjectiveMapping ? anyDemonstrated : runningCleanCount > 0) {
		status = "partial";
	} else if (
		hasAnyAssistantReply ||
		anyLessonReply ||
		sortedLessons.length > 0 ||
		sortedConcludes.length > 0
	) {
		status = "in_progress";
	}

	// ── Pass 5: Disjoint Retention Queue — Gate Cepeda Strictly on Completed Units (`N1`, `INV-01`) ──
	let revisit: FoldedCepedaRevisit | null = null;
	if (status === "solid" || status === "skipped_verified") {
		const effectiveCompletionMs =
			status === "skipped_verified"
				? typeof skipVerifiedAtMs === "number" && Number.isFinite(skipVerifiedAtMs) && skipVerifiedAtMs > 0
					? skipVerifiedAtMs
					: completionAtMs
				: completionAtMs;
		const retentionInputs =
			effectiveCompletionMs !== null
				? sortedConcludes.filter((c) => c.atMs >= effectiveCompletionMs)
				: sortedConcludes;
		if (status === "skipped_verified" && effectiveCompletionMs !== null) {
			const hasAtSkip = retentionInputs.some((c) => c.atMs === effectiveCompletionMs);
			revisit = foldCepedaRevisits(
				hasAtSkip
					? retentionInputs
					: [{ outcome: "solved", rung: "R0", retest: false, atMs: effectiveCompletionMs }, ...retentionInputs],
			);
		} else {
			revisit = foldCepedaRevisits(retentionInputs);
		}
	}

	// ── Pass 3: Commutative Diagnostic State Union ──
	const activeMisconceptionsRaw: string[] = [];
	for (const o of objectives) {
		if (o.misconception && (o.status === "gap" || o.status === "unassessed")) {
			activeMisconceptionsRaw.push(o.misconception);
		}
	}
	if (status !== "solid" && status !== "skipped_verified") {
		activeMisconceptionsRaw.push(...unmappedLessonMisconceptions);
		activeMisconceptionsRaw.push(...unmappedPracticeMisconceptions);
	}

	const misconceptions = dedupeKeepLatest(activeMisconceptionsRaw, 6);
	const weakObjectiveIds = objectives.filter((o) => o.status === "gap").map((o) => o.id);
	const lastAssessedAt = lastEventAtMs > 0 ? new Date(lastEventAtMs).toISOString() : undefined;

	const diagnosticState: CurriculumUnitDiagnosticState = {
		...(misconceptions.length > 0 ? { misconceptions } : {}),
		...(weakObjectiveIds.length > 0 ? { weakObjectiveIds } : {}),
		...(lastEventOutcome ? { lastOutcome: lastEventOutcome } : {}),
		...(lastAssessedAt ? { lastAssessedAt } : {}),
	};

	return {
		status,
		objectives,
		diagnosticState,
		usedObjectiveMapping,
		revisit,
		problemStatsById,
	};
}
