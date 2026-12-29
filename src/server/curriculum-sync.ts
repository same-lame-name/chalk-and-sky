/**
 * Idempotent post-turn Curriculum progress synchronization (`Stage B-1` + `Workstream 5`).
 *
 * Subscribes once (anchored on `globalThis`) to `registerPostTurnHook`:
 *  - Reconciles `sky_node_evidence` deterministically for EVERY Lesson & Practice
 *    sitting (both standalone and curriculum-linked) via `reconcileSkyEvidenceForChat()`.
 *  - Routes live Lesson sync, live Practice sync, and `reconcileUnitAfterSessionDeleted()`
 *    through ONE pure commutative reducer (`foldUnitMasteryState()` in
 *    `src/core/curriculum-mastery.ts`) + atomic `curriculum_problems` stats write-through
 *    so Lesson diagnostics and Practice mastery never clobber each other (`P-17`, `P-18`).
 *  - Skip Challenge (`role === "skip_challenge"`): mastery remains strictly gated by
 *    the `skip_challenge_passed` tool itself (never auto-promoted here).
 */
import { emit } from "../core/events.ts";
import { evaluatePlanCompletion } from "../core/contracts/plan.ts";
import {
	findStructuralRemediationPrereqs,
	structuralRemediationReason,
} from "../core/curriculum-revisit.ts";
import { isUnitCompletedStatus } from "../core/curriculum-dag.ts";
import { isUnitRevisitDue } from "../core/curriculum-layout.ts";
import { formatConcludeProgressEcho } from "../core/unit-room-projection.ts";
import type { PracticeGate, PracticeGateConclusion } from "../agent/tools/practice.ts";
import {
	detectLessonWorkedProblemIds,
	type LessonHandoverChatInput,
} from "../core/curriculum-handover.ts";
import {
	collectCleanConcludeCalls,
	collectLessonCheckOutcomes,
	collectProbeObjectiveReads,
	foldUnitMasteryState,
	isCleanPracticeSolve,
	type ConcludeCallRecord,
	type SkipPassedObjectiveCredit,
	type UnitLessonEvidenceSnapshot,
	type UnitPracticeConcludeItem,
} from "../core/curriculum-mastery.ts";
import {
	auditSkipChallengeTranscript,
	isSessionBeforeReset,
} from "../core/curriculum-watermarks.ts";
import type { ChatRecord } from "../core/contracts/chat.ts";
import type { CurriculumSessionRole } from "../core/contracts/curriculum.ts";
import { syncUnitProblemPracticeStats } from "../store/curriculum-problems.ts";
import { registerPostTurnHook, type PostTurnEvent } from "./post-turn-hooks.ts";
import { reconcileSkyEvidenceForChat } from "./sky-evidence-sync.ts";
import { stores } from "./stores.ts";

export { collectCleanConcludeCalls, type ConcludeCallRecord };

/**
 * Auto-transition `curricula.status` between `"active"` and `"completed"`:
 *  - Every non-bypassed step (`>= 1`) is `solid | skipped_verified` → `"completed"`.
 *  - Any non-bypassed step is incomplete while `"completed"` (reset or new step patched) → `"active"`.
 */
export function reconcileCurriculumCompletion(curriculumId: string): boolean {
	const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snap) return false;
	const { curriculum, units } = snap;
	if (curriculum.status !== "active" && curriculum.status !== "completed") return false;
	const trackable = units.filter((u) => u.status !== "bypassed");
	const allComplete = trackable.length > 0 && trackable.every((u) => isUnitCompletedStatus(u.status));
	if (curriculum.status === "active" && allComplete) {
		stores.curriculumStore.updateCurriculumMeta(curriculumId, { status: "completed" });
		return true;
	}
	if (curriculum.status === "completed" && !allComplete) {
		stores.curriculumStore.updateCurriculumMeta(curriculumId, { status: "active" });
		return true;
	}
	return false;
}

function syncUnitMasteryFromSurvivingSessions(
	curriculumId: string,
	unitId: string,
	options: {
		triggerRole?: CurriculumSessionRole;
		currentRecord?: ChatRecord;
		latestPracticeConclude?: ConcludeCallRecord;
		preserveSnooze: boolean;
		clearRevisitWhenEmpty?: boolean;
	},
): void {
	const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snap) return;
	const unit = snap.units.find((u) => u.id === unitId);
	if (!unit) return;

	if (unit.status === "bypassed") {
		if (options.clearRevisitWhenEmpty) {
			emit("curriculum-changed", { curriculumId });
		}
		return;
	}

	const survivingLinks = snap.sessions.filter((s) => s.unitId === unitId);
	const resetAtMs = unit.resetAtMs ?? null;
	const lessonSessions: UnitLessonEvidenceSnapshot[] = [];
	const lessonChats: LessonHandoverChatInput[] = [];
	const practiceConcludes: UnitPracticeConcludeItem[] = [];
	const skipPassedObjectiveEvidence: SkipPassedObjectiveCredit[] = [];
	let hasSurvivingSkipVerified = false;
	let skipVerifiedAtMs: number | null = null;
	let hasAnyAssistantReply = false;
	const seenChatIds = new Set<string>();

	const ingestChat = (chatRec: ChatRecord, role: CurriculumSessionRole, linkCreatedAt: string): void => {
		// Strict chat-level reset cutoff (`A-2`): exclude pre-reset sessions whole
		// BEFORE pushing into lessonChats, hasAnyAssistantReply, or practiceConcludes.
		if (isSessionBeforeReset(linkCreatedAt || chatRec.createdAt, resetAtMs)) {
			seenChatIds.add(chatRec.id);
			return;
		}
		seenChatIds.add(chatRec.id);
		const hasAssistant = chatRec.messages.some((m) => m.role === "assistant" && m.stopReason !== "error");
		if (hasAssistant) hasAnyAssistantReply = true;
		const fallbackMs = Date.parse(chatRec.updatedAt) || Date.parse(linkCreatedAt) || Date.now();

		if (role === "lesson") {
			lessonChats.push({
				chatId: chatRec.id,
				tree: chatRec.tree,
				messages: chatRec.messages,
				updatedAt: chatRec.updatedAt,
			});
			lessonSessions.push({
				chatId: chatRec.id,
				createdAt: linkCreatedAt || chatRec.createdAt,
				planComplete: evaluatePlanCompletion(chatRec.tree, chatRec.messages).complete,
				hasAssistantReply: hasAssistant,
				probeReads: collectProbeObjectiveReads(chatRec.messages),
				checks: collectLessonCheckOutcomes(chatRec.tree, chatRec.messages, fallbackMs),
			});
		} else if (role === "skip_challenge") {
			const audit = auditSkipChallengeTranscript(chatRec.messages, {
				skipValidAfterMs: unit.skipValidAfterMs,
				fallbackTimestampMs: fallbackMs,
			});
			if (audit.hasValidUnitPass) {
				hasSurvivingSkipVerified = true;
				if (
					audit.latestValidPassAtMs !== null &&
					(skipVerifiedAtMs === null || audit.latestValidPassAtMs > skipVerifiedAtMs)
				) {
					skipVerifiedAtMs = audit.latestValidPassAtMs;
				}
			}
			for (const ev of audit.objectiveEvidence) {
				skipPassedObjectiveEvidence.push(ev);
			}
			for (const c of collectCleanConcludeCalls(chatRec.messages, fallbackMs)) {
				if (!c.isSyntheticDismissal) {
					practiceConcludes.push({
						toolCallId: c.toolCallId,
						chatId: chatRec.id,
						chatCreatedAt: linkCreatedAt || chatRec.createdAt,
						msgIndex: c.msgIndex,
						sourceRole: "skip_challenge",
						outcome: c.outcome,
						rung: c.rung,
						missClass: c.missClass,
						retest: c.retest,
						atMs: c.atMs,
						objectiveIds: c.objectiveIds,
						targetNodeIds: c.targetNodeIds,
						curriculumProblemId: c.curriculumProblemId,
						misconception: c.misconception,
						verdict: c.verdict,
					});
				}
			}
		} else if (role === "practice") {
			for (const c of collectCleanConcludeCalls(chatRec.messages, fallbackMs)) {
				if (!c.isSyntheticDismissal) {
					practiceConcludes.push({
						toolCallId: c.toolCallId,
						chatId: chatRec.id,
						chatCreatedAt: linkCreatedAt || chatRec.createdAt,
						msgIndex: c.msgIndex,
						sourceRole: "practice",
						outcome: c.outcome,
						rung: c.rung,
						missClass: c.missClass,
						retest: c.retest,
						atMs: c.atMs,
						objectiveIds: c.objectiveIds,
						targetNodeIds: c.targetNodeIds,
						curriculumProblemId: c.curriculumProblemId,
						misconception: c.misconception,
						verdict: c.verdict,
					});
				}
			}
		}
	};

	for (const link of survivingLinks) {
		if (isSessionBeforeReset(link.createdAt, resetAtMs)) {
			seenChatIds.add(link.chatId);
			continue;
		}
		const chatRec =
			options.currentRecord && link.chatId === options.currentRecord.id
				? options.currentRecord
				: stores.chatStore.getChat(link.chatId);
		if (!chatRec) continue;
		ingestChat(chatRec, link.role, link.createdAt);
	}
	if (
		options.currentRecord &&
		options.triggerRole &&
		!seenChatIds.has(options.currentRecord.id) &&
		!isSessionBeforeReset(options.currentRecord.createdAt, resetAtMs)
	) {
		ingestChat(options.currentRecord, options.triggerRole, options.currentRecord.createdAt);
	}

	const folded = foldUnitMasteryState({
		baseObjectives: unit.objectives,
		currentStatus: unit.status,
		currentDiagnosticState: unit.diagnosticState,
		lessonSessions,
		practiceConcludes,
		hasSurvivingSkipVerified,
		skipVerifiedAtMs,
		skipPassedObjectiveEvidence,
		resetAtMs,
		skipValidAfterMs: unit.skipValidAfterMs ?? null,
		manualStatusFloor: unit.manualStatusFloor ?? null,
		hasAnyAssistantReply,
		preserveManualWhenNoEvidence: false,
	});

	// Write-through WS-2 `curriculum_problems` attempt, clean-solve, and `used_in_lesson`
	// telemetry symmetrically across live Lesson sync, live Practice/Skip sync, and deletion recovery.
	const unitProblems = snap.problemsByUnit?.[unitId] ?? [];
	const lessonWorkedIds = detectLessonWorkedProblemIds(lessonChats, unitProblems);
	const problemStatsChanged =
		syncUnitProblemPracticeStats(curriculumId, unitId, folded.problemStatsById, lessonWorkedIds) > 0;

	// Resolve Cepeda revisit fields while preserving manual snoozes on live syncs.
	let nextRevisitDueAt: string | null | undefined = undefined;
	let nextRevisitStage: number | undefined = undefined;
	let nextRevisitFlaggedReason: string | null | undefined = undefined;

	if (folded.revisit) {
		nextRevisitStage = folded.revisit.stage;
		const currentDueMs = unit.revisitDueAt ? Date.parse(unit.revisitDueAt) : NaN;
		const foldedDueMs = Date.parse(folded.revisit.dueAtIso);
		const preservedSnooze =
			options.preserveSnooze &&
			Number.isFinite(currentDueMs) &&
			currentDueMs > foldedDueMs &&
			folded.revisit.stage === unit.revisitStage;
		nextRevisitDueAt = preservedSnooze ? unit.revisitDueAt : folded.revisit.dueAtIso;
	} else if (
		options.clearRevisitWhenEmpty ||
		(!unit.revisitFlaggedReason && (unit.revisitDueAt !== null || unit.revisitStage > 0))
	) {
		// Clear stale Cepeda revisit fields on live sync whenever unit is no longer completed (`A-7`).
		nextRevisitDueAt = null;
		nextRevisitStage = 0;
		if (options.clearRevisitWhenEmpty && survivingLinks.length === 0) {
			nextRevisitFlaggedReason = null;
		}
	}

	if (
		(options.triggerRole === "practice" || options.triggerRole === "skip_challenge") &&
		options.latestPracticeConclude &&
		isCleanPracticeSolve(options.latestPracticeConclude) &&
		folded.objectives.every((o) => o.status !== "gap") &&
		isUnitCompletedStatus(folded.status)
	) {
		nextRevisitFlaggedReason = null;
	}

	// Avoid noisy DB writes when a Lesson turn produced zero state change.
	const revisitChanged =
		(nextRevisitDueAt !== undefined && nextRevisitDueAt !== unit.revisitDueAt) ||
		(nextRevisitStage !== undefined && nextRevisitStage !== unit.revisitStage) ||
		(nextRevisitFlaggedReason !== undefined && nextRevisitFlaggedReason !== unit.revisitFlaggedReason);

	const unitChanged =
		options.clearRevisitWhenEmpty === true ||
		options.triggerRole === "practice" ||
		options.triggerRole === "skip_challenge" ||
		revisitChanged ||
		folded.status !== unit.status ||
		JSON.stringify(folded.objectives) !== JSON.stringify(unit.objectives) ||
		JSON.stringify(folded.diagnosticState) !== JSON.stringify(unit.diagnosticState ?? {});

	if (unitChanged) {
		stores.curriculumStore.updateUnitProgress(curriculumId, unitId, {
			status: folded.status,
			objectives: folded.objectives,
			diagnosticState: folded.diagnosticState,
			...(nextRevisitDueAt !== undefined ? { revisitDueAt: nextRevisitDueAt } : {}),
			...(nextRevisitStage !== undefined ? { revisitStage: nextRevisitStage } : {}),
			...(nextRevisitFlaggedReason !== undefined
				? { revisitFlaggedReason: nextRevisitFlaggedReason }
				: {}),
		});
	}

	// Backward structural remediation: quietly flag direct solid/verified prereqs on structural miss.
	if (
		(options.triggerRole === "practice" || options.triggerRole === "skip_challenge") &&
		options.latestPracticeConclude?.missClass === "structural"
	) {
		const flaggedPrereqs = findStructuralRemediationPrereqs(unit, snap.units);
		const nowIso = new Date(options.latestPracticeConclude.atMs || Date.now()).toISOString();
		const reason = structuralRemediationReason(unit.title);
		for (const prereq of flaggedPrereqs) {
			stores.curriculumStore.updateUnitProgress(curriculumId, prereq.id, {
				revisitDueAt: nowIso,
				revisitFlaggedReason: reason,
			});
		}
	}

	const completionChanged = reconcileCurriculumCompletion(curriculumId);
	if (unitChanged || problemStatsChanged || completionChanged || options.clearRevisitWhenEmpty) {
		emit("curriculum-changed", { curriculumId });
	}
}

export function syncCurriculumFromTurnEvent(event: PostTurnEvent): void {
	const record = event.record ?? stores.chatStore.getChat(event.chatId);
	if (!record) return;

	// Deterministic $0-LLM Sky evidence sync for EVERY Lesson & Practice sitting
	// (BOTH standalone and curriculum-linked) — zero race with async extraction (`P-22`).
	reconcileSkyEvidenceForChat(event.chatId);

	const link = stores.curriculumStore.getUnitSessionByChatId(event.chatId);
	if (!link) return;
	const unit = stores.curriculumStore.getUnit(link.curriculumId, link.unitId);
	if (!unit) return;

	// Strict chat-level reset cutoff (`A-2`): posting inside an archived pre-reset chat
	// never mutates current unit mastery or problem stats.
	if (isSessionBeforeReset(link.createdAt || record.createdAt, unit.resetAtMs)) {
		return;
	}

	if (link.role === "lesson") {
		syncUnitMasteryFromSurvivingSessions(link.curriculumId, link.unitId, {
			triggerRole: "lesson",
			currentRecord: record,
			preserveSnooze: true,
		});
		return;
	}

	if (link.role === "practice" || link.role === "skip_challenge") {
		const recordFallbackMs = Date.parse(record.updatedAt) || Date.now();
		const concludes = collectCleanConcludeCalls(record.messages, recordFallbackMs).filter(
			(c) => !c.isSyntheticDismissal,
		);
		const hasSkipPassed =
			link.role === "skip_challenge" &&
			record.messages.some(
				(m) => m.role === "toolResult" && m.toolName === "skip_challenge_passed" && !m.isError,
			);
		if (concludes.length === 0 && !hasSkipPassed) return;

		syncUnitMasteryFromSurvivingSessions(link.curriculumId, link.unitId, {
			triggerRole: link.role,
			currentRecord: record,
			latestPracticeConclude: concludes.at(-1),
			preserveSnooze: true,
		});
	}
}

/**
 * Reconcile a curriculum unit's progress honestly after one of its linked
 * Lesson / Practice / Skip Challenge chats is deleted ("mastery follows real evidence").
 * Invokes the exact same `foldUnitMasteryState()` reducer as live Lesson & Practice sync.
 */
export function reconcileUnitAfterSessionDeleted(curriculumId: string, unitId: string): void {
	syncUnitMasteryFromSurvivingSessions(curriculumId, unitId, {
		preserveSnooze: false,
		clearRevisitWhenEmpty: true,
	});
}

/**
 * Deterministic model-facing live progress echo (`CS-WS5` `D12`, `0` static prompt tokens):
 * folds post-reset persisted sibling sittings + live intra-turn `gate.conclusions` through
 * `foldUnitMasteryState()` so Practice & Skip Challenge LLMs see exact server truth inside
 * `concludeResult()` before `persistTurn` lands.
 */
export function buildLiveStepProgressEcho(params: {
	curriculumId: string;
	unitId: string;
	role: "practice" | "skip_challenge";
	chatId: string;
	gate: PracticeGate;
	conclusion: PracticeGateConclusion;
	spacedRevisitsEnabled: boolean;
}): string | null {
	const { curriculumId, unitId, role, chatId, gate, conclusion, spacedRevisitsEnabled } = params;
	if (conclusion.isSyntheticDismissal) return null;
	const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	const unit = snap?.units.find((u) => u.id === unitId);
	if (!snap || !unit) return null;

	const resetAtMs = unit.resetAtMs ?? null;
	const nowMs = Date.now();
	const concludes: UnitPracticeConcludeItem[] = [];
	const skipPassedObjectiveEvidence: SkipPassedObjectiveCredit[] = [];
	const seenCallIds = new Set<string>();
	const currentSittingCleanIds: string[] = [];
	let currentSittingHasFail = false;

	const links = snap.sessions.filter(
		(s) =>
			s.unitId === unitId &&
			(s.role === "practice" || s.role === "skip_challenge") &&
			!isSessionBeforeReset(s.createdAt, resetAtMs),
	);
	for (const link of links) {
		const chat = stores.chatStore.getChat(link.chatId);
		if (!chat) continue;
		const fallbackMs = Date.parse(chat.updatedAt) || Date.parse(link.createdAt) || nowMs;
		if (link.role === "skip_challenge") {
			const audit = auditSkipChallengeTranscript(chat.messages, {
				skipValidAfterMs: unit.skipValidAfterMs,
				fallbackTimestampMs: fallbackMs,
			});
			for (const credit of audit.objectiveEvidence) {
				skipPassedObjectiveEvidence.push(credit);
			}
		}
		for (const c of collectCleanConcludeCalls(chat.messages, fallbackMs)) {
			if (c.isSyntheticDismissal) continue;
			seenCallIds.add(c.toolCallId);
			concludes.push({
				toolCallId: c.toolCallId,
				chatId: chat.id,
				chatCreatedAt: link.createdAt || chat.createdAt,
				msgIndex: c.msgIndex,
				sourceRole: link.role === "skip_challenge" ? "skip_challenge" : "practice",
				outcome: c.outcome,
				rung: c.rung,
				missClass: c.missClass,
				retest: c.retest,
				atMs: c.atMs,
				objectiveIds: c.objectiveIds,
				targetNodeIds: c.targetNodeIds,
				curriculumProblemId: c.curriculumProblemId,
				misconception: c.misconception,
				verdict: c.verdict,
			});
			if (link.chatId === chatId) {
				if (isCleanPracticeSolve(c)) currentSittingCleanIds.push(c.toolCallId);
				else currentSittingHasFail = true;
			}
		}
	}

	// Merge live intra-turn conclusions (closing the pre-persistTurn stale-record window).
	for (const live of gate.conclusions?.values() ?? []) {
		if (live.isSyntheticDismissal || seenCallIds.has(live.toolCallId)) continue;
		seenCallIds.add(live.toolCallId);
		concludes.push({
			toolCallId: live.toolCallId,
			chatId,
			chatCreatedAt: new Date(nowMs).toISOString(),
			msgIndex: 1_000_000,
			sourceRole: role,
			outcome: live.outcome,
			rung: live.rung,
			missClass: live.missClass ?? null,
			retest: live.retest,
			atMs: nowMs,
			objectiveIds: live.objectiveIds ?? [],
			targetNodeIds: [],
			curriculumProblemId: null,
			misconception: live.misconception ?? null,
			verdict: live.verdict ?? "",
		});
		if (isCleanPracticeSolve(live)) currentSittingCleanIds.push(live.toolCallId);
		else currentSittingHasFail = true;
	}

	const folded = foldUnitMasteryState({
		baseObjectives: unit.objectives,
		currentStatus: unit.status,
		currentDiagnosticState: unit.diagnosticState,
		lessonSessions: [],
		practiceConcludes: concludes,
		skipPassedObjectiveEvidence,
		resetAtMs,
		skipValidAfterMs: unit.skipValidAfterMs ?? null,
		manualStatusFloor: unit.manualStatusFloor ?? null,
		hasAnyAssistantReply: true,
		preserveManualWhenNoEvidence: true,
	});
	const demonstratedCount = folded.objectives.filter((o) => o.status === "demonstrated").length;
	const remainingObjectiveIds = folded.objectives.filter((o) => o.status !== "demonstrated").map((o) => o.id);
	const gapObjectiveIds = folded.objectives.filter((o) => o.status === "gap").map((o) => o.id);
	const revisitActive =
		Boolean(unit.revisitFlaggedReason) ||
		(spacedRevisitsEnabled && isUnitCompletedStatus(unit.status) && isUnitRevisitDue(unit, true, nowMs));

	return formatConcludeProgressEcho({
		role,
		demonstratedCount,
		totalObjectives: folded.objectives.length,
		remainingObjectiveIds,
		gapObjectiveIds,
		skipFailed: role === "skip_challenge" && currentSittingHasFail,
		revisitActive,
		revisitStage: unit.revisitStage,
		concludeToolCallId: conclusion.toolCallId,
		concludeToolCallIds: currentSittingCleanIds,
	});
}

interface CurriculumSyncGlobal {
	__lhCurriculumSyncRegistered?: boolean;
}

export function ensureCurriculumSyncRegistered(): void {
	const g = globalThis as typeof globalThis & CurriculumSyncGlobal;
	if (g.__lhCurriculumSyncRegistered) return;
	g.__lhCurriculumSyncRegistered = true;
	registerPostTurnHook(syncCurriculumFromTurnEvent);
}

// Auto-register on module import (server composition root).
ensureCurriculumSyncRegistered();
