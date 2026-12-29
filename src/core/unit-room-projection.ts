/**
 * Canonical Single Reactive `UnitRoomSnapshot` Projection & Room Lifecycle
 * Resolver (`CS-WS2`, Master Plan §5.1).
 *
 * Pure browser-safe Layer 1 module:
 *  - `deriveObjectiveVisualState()` maps persisted `ObjectiveStatus` + evidence
 *    onto the honest 4-state non-color-only visual grammar (`solid | gap | lesson_covered | unseen`).
 *  - `buildUnitRoomSnapshot()` projects one lean (< 5 KB) read model reused
 *    identically by SSR (`app/chat/[id]/page.tsx`) and live SSE (`GET .../room`).
 *  - `resolveUnitRoomLifecycle()` implements all 14 cells of Master Plan §5.1
 *    plus Audit Amendments `A-1` (`explored` + `0 < k < N`) and `A-2` (`isPreResetChat`).
 *  - Shared `formatConcludeProgressEcho()` & `formatSideUnitStatusLine()`
 *    helpers (consumed in `CS-WS5`).
 */
import type { ChatKind } from "./contracts/chat.ts";
import type {
	CurriculumObjective,
	CurriculumProblemUsageHint,
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumUnit,
	ObjectiveStatus,
	UnitStatus,
} from "./contracts/curriculum.ts";
import { isUnitCompletedStatus } from "./curriculum-dag.ts";
import { computeUnitDisplayCoords, pickPrimaryFocusUnitId } from "./curriculum-layout.ts";
import { isSessionBeforeReset } from "./curriculum-watermarks.ts";

export type ObjectiveVisualState = "solid" | "gap" | "lesson_covered" | "unseen";

export interface UnitRoomObjectiveItem {
	readonly id: string;
	readonly text: string;
	readonly status: ObjectiveStatus;
	readonly visualState: ObjectiveVisualState;
	readonly misconception?: string;
}

export interface UnitRoomProblemItem {
	readonly id: string;
	readonly label: string;
	readonly title: string;
	readonly usageHint: CurriculumProblemUsageHint;
	readonly usedInLesson: boolean;
	readonly attemptsCount: number;
	readonly solvedCleanCount: number;
}

export interface UnitRoomNextStep {
	readonly unitId: string;
	readonly stepCode: string;
	readonly title: string;
	readonly href: string;
}

export interface UnitRoomSnapshot {
	readonly curriculumId: string;
	readonly curriculumTitle: string;
	readonly unitId: string;
	readonly stepCode: string;
	readonly unitTitle: string;
	readonly unitSummary: string;
	readonly role: CurriculumSessionRole;
	readonly unitStatus: UnitStatus;
	readonly isPreResetChat: boolean;
	readonly objectives: readonly UnitRoomObjectiveItem[];
	readonly demonstratedCount: number;
	readonly totalObjectives: number;
	readonly prereqTitles: readonly string[];
	readonly materialCount: number;
	readonly revisitFlaggedReason: string | null;
	readonly revisitDueNow: boolean;
	readonly revisitStage: number;
	readonly bankedProblems: readonly UnitRoomProblemItem[];
	readonly activePracticeChat: {
		readonly chatId: string;
		readonly concludedCount: number;
		readonly cleanCount: number;
	} | null;
	readonly latestLessonChatId: string | null;
	readonly skipOutcome: "in_flight" | "passed" | "failed" | null;
	readonly nextStep: UnitRoomNextStep | null;
	readonly curriculumHref: string;
}

/**
 * Pure, honest 4-state visual derivation (never inflates `ObjectiveStatus`):
 *  1. `demonstrated` -> `"solid"`
 *  2. `gap` -> `"gap"`
 *  3. `(evidenceRefs?.length ?? 0) > 0 || unitStatus === "explored"` -> `"lesson_covered"`
 *  4. Otherwise -> `"unseen"`
 */
export function deriveObjectiveVisualState(
	obj: Pick<CurriculumObjective, "status" | "evidenceRefs">,
	unitStatus: UnitStatus,
): ObjectiveVisualState {
	if (obj.status === "demonstrated") return "solid";
	if (obj.status === "gap") return "gap";
	if ((obj.evidenceRefs?.length ?? 0) > 0 || unitStatus === "explored") {
		return "lesson_covered";
	}
	return "unseen";
}

function isTimedRevisitDueNow(
	unit: Pick<CurriculumUnit, "status" | "revisitDueAt">,
	spacedRevisitsEnabled: boolean,
	nowMs: number,
): boolean {
	if (!spacedRevisitsEnabled || !unit.revisitDueAt) return false;
	if (!isUnitCompletedStatus(unit.status)) return false;
	const dueMs = Date.parse(unit.revisitDueAt);
	return Number.isFinite(dueMs) && dueMs <= nowMs;
}

/**
 * Resolve the recommended next curriculum step after `currentUnitId` is
 * completed (`solid | skipped_verified`), preferring a direct unlocked
 * dependent in `upNextUnitIds` first, then `pickPrimaryFocusUnitId()` over
 * remaining units.
 */
export function resolveNextStepForUnit(params: {
	readonly curriculumId: string;
	readonly milestones: CurriculumSnapshot["curriculum"]["milestones"];
	readonly units: readonly CurriculumUnit[];
	readonly upNextUnitIds: readonly string[];
	readonly currentUnitId: string;
	readonly spacedRevisitsEnabled?: boolean;
	readonly nowMs?: number;
}): UnitRoomNextStep | null {
	const {
		curriculumId,
		milestones,
		units,
		upNextUnitIds,
		currentUnitId,
		spacedRevisitsEnabled = false,
		nowMs = Date.now(),
	} = params;
	const currentUnit = units.find((u) => u.id === currentUnitId);
	if (!currentUnit || !isUnitCompletedStatus(currentUnit.status)) return null;

	const otherUnits = units.filter((u) => u.id !== currentUnitId);
	if (otherUnits.length === 0) return null;

	const upNextOther = upNextUnitIds.filter((id) => id !== currentUnitId);
	const upNextSet = new Set(upNextOther);

	// 1. Prefer a direct unlocked dependent of `currentUnitId` in `upNextUnitIds`.
	const directDependents = otherUnits
		.filter((u) => u.prereqIds.includes(currentUnitId) && upNextSet.has(u.id))
		.sort((a, b) => a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug));

	let target: CurriculumUnit | undefined = directDependents[0];

	// 2. Otherwise delegate to canonical `pickPrimaryFocusUnitId()` excluding `currentUnitId`.
	if (!target) {
		const pickedId = pickPrimaryFocusUnitId({
			units: otherUnits,
			upNextUnitIds: upNextOther,
			spacedRevisitsEnabled,
			nowMs,
		});
		if (pickedId) {
			target = otherUnits.find((u) => u.id === pickedId);
		}
	}
	if (!target) return null;

	const coords = computeUnitDisplayCoords(milestones, units);
	const stepCode = coords.get(target.id)?.stepCode ?? "";
	return {
		unitId: target.id,
		stepCode,
		title: target.title,
		href: `/curricula/${encodeURIComponent(curriculumId)}?unit=${encodeURIComponent(target.id)}`,
	};
}

export interface BuildUnitRoomSnapshotParams {
	readonly snapshot: CurriculumSnapshot;
	readonly unitId: string;
	readonly chatId?: string | null;
	readonly roleOverride?: CurriculumSessionRole | null;
	readonly spacedRevisitsEnabled?: boolean;
	readonly nowMs?: number;
	readonly skipAudit?: {
		readonly passed: boolean;
		readonly failed: boolean;
	} | null;
}

/** Build the canonical `< 5 KB` `UnitRoomSnapshot` projection for a curriculum unit room. */
export function buildUnitRoomSnapshot(params: BuildUnitRoomSnapshotParams): UnitRoomSnapshot | null {
	const {
		snapshot,
		unitId,
		chatId = null,
		roleOverride = null,
		spacedRevisitsEnabled = false,
		nowMs = Date.now(),
		skipAudit = null,
	} = params;

	const { curriculum, units, sessions, sources, upNextUnitIds, problemsByUnit } = snapshot;
	const unit = units.find((u) => u.id === unitId);
	if (!unit) return null;

	const unitById = new Map(units.map((u) => [u.id, u]));
	const coords = computeUnitDisplayCoords(curriculum.milestones, units);
	const stepCode = coords.get(unit.id)?.stepCode ?? "";

	const currentLink = chatId
		? sessions.find((s) => s.chatId === chatId && s.unitId === unit.id) ??
			sessions.find((s) => s.chatId === chatId) ??
			null
		: null;
	const role: CurriculumSessionRole = roleOverride ?? currentLink?.role ?? "lesson";
	const isPreResetChat = currentLink ? isSessionBeforeReset(currentLink.createdAt, unit.resetAtMs) : false;

	const objectives: UnitRoomObjectiveItem[] = unit.objectives.map((obj) => ({
		id: obj.id,
		text: obj.text,
		status: obj.status,
		visualState: deriveObjectiveVisualState(obj, unit.status),
		...(obj.misconception ? { misconception: obj.misconception } : {}),
	}));
	const demonstratedCount = objectives.filter((o) => o.status === "demonstrated").length;
	const totalObjectives = objectives.length;

	const prereqTitles = unit.prereqIds
		.map((pid) => unitById.get(pid)?.title)
		.filter((t): t is string => Boolean(t));
	const materialCount = sources.filter((s) => s.contextMode !== "off").length;

	const revisitFlaggedReason = unit.revisitFlaggedReason ?? null;
	const revisitDueNow = isTimedRevisitDueNow(unit, spacedRevisitsEnabled, nowMs);
	const revisitActive = Boolean(revisitFlaggedReason) || revisitDueNow;

	const rawProblems = problemsByUnit?.[unit.id] ?? [];
	const bankedProblems: UnitRoomProblemItem[] = rawProblems.map((p) => ({
		id: p.id,
		label: p.label,
		title: p.title,
		usageHint: p.usageHint,
		usedInLesson: p.usedInLesson,
		attemptsCount: p.attemptsCount,
		solvedCleanCount: p.solvedCleanCount,
	}));

	const postResetUnitSessions = sessions
		.filter((s) => s.unitId === unit.id && !isSessionBeforeReset(s.createdAt, unit.resetAtMs))
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

	const latestLesson = postResetUnitSessions.find((s) => s.role === "lesson") ?? null;
	const activePractice =
		postResetUnitSessions.find((s) => {
			if (s.role !== "practice") return false;
			if (s.practiceSummary?.ended) return false;
			const concluded = s.practiceSummary?.concludedCount ?? 0;
			if ((isUnitCompletedStatus(unit.status) || revisitActive) && concluded > 0) return false;
			return true;
		}) ?? null;

	let skipOutcome: "in_flight" | "passed" | "failed" | null = null;
	if (role === "skip_challenge") {
		if (skipAudit?.passed || (!isPreResetChat && unit.status === "skipped_verified")) {
			skipOutcome = "passed";
		} else if (skipAudit?.failed) {
			skipOutcome = "failed";
		} else if (
			currentLink?.practiceSummary &&
			currentLink.practiceSummary.concludedCount > currentLink.practiceSummary.cleanCount
		) {
			skipOutcome = "failed";
		} else {
			skipOutcome = "in_flight";
		}
	}

	const nextStep = isUnitCompletedStatus(unit.status)
		? resolveNextStepForUnit({
				curriculumId: curriculum.id,
				milestones: curriculum.milestones,
				units,
				upNextUnitIds,
				currentUnitId: unit.id,
				spacedRevisitsEnabled,
				nowMs,
			})
		: null;

	return {
		curriculumId: curriculum.id,
		curriculumTitle: curriculum.title,
		unitId: unit.id,
		stepCode,
		unitTitle: unit.title,
		unitSummary: unit.summary,
		role,
		unitStatus: unit.status,
		isPreResetChat,
		objectives,
		demonstratedCount,
		totalObjectives,
		prereqTitles,
		materialCount,
		revisitFlaggedReason,
		revisitDueNow,
		revisitStage: unit.revisitStage,
		bankedProblems,
		activePracticeChat: activePractice
			? {
					chatId: activePractice.chatId,
					concludedCount: activePractice.practiceSummary?.concludedCount ?? 0,
					cleanCount: activePractice.practiceSummary?.cleanCount ?? 0,
				}
			: null,
		latestLessonChatId: latestLesson?.chatId ?? null,
		skipOutcome,
		nextStep,
		curriculumHref: `/curricula/${encodeURIComponent(curriculum.id)}?unit=${encodeURIComponent(unit.id)}`,
	};
}

// ─── 14-Cell Room Lifecycle Resolver (Master Plan §5.1 + A-1 + A-2) ──────────

export type UnitRoomNextActionMode = "armed" | "click-only" | "disabled" | "na";

export type UnitRoomStripKind =
	| "none"
	| "pre_reset"
	| "lesson_solo_complete"
	| "lesson_explored"
	| "lesson_solid"
	| "practice_solid"
	| "practice_revisit"
	| "practice_bypassed"
	| "skip_passed"
	| "skip_failed";

export type UnitRoomPrimaryCta =
	| "start_practice"
	| "resume_practice"
	| "next_step"
	| "start_lesson"
	| "practice_these_ideas"
	| "back_to_curriculum"
	| null;

export interface UnitRoomLifecycleState {
	/** Matrix cell number (1..14) from Master Plan §5.1, or 0 for pre-reset archived sitting (`A-2`). */
	readonly cell: number;
	/** Header phase subtitle override (`undefined` keeps default dynamic `<PhaseChip>` / `Practice · Problem N`). */
	readonly headerPhase: string | undefined;
	/** Compact top-bar companion toggle label (`CS-WS3`). */
	readonly companionPillLabel: string | null;
	/** Next-problem button & `Enter` key contract (`CS-WS3`). */
	readonly nextActionMode: UnitRoomNextActionMode;
	/** Structural strip / closure classification. */
	readonly stripKind: UnitRoomStripKind;
	/** Short completion/status label for the bottom return strip (`null` when no strip should render). */
	readonly stripLabel: string | null;
	/** True when this sitting predates a unit progress reset (`A-2`). */
	readonly isPreResetReadOnly: boolean;
	/** Recommended primary CTA action. */
	readonly primaryCta: UnitRoomPrimaryCta;
}

export interface ResolveUnitRoomLifecycleOptions {
	readonly chatKind?: ChatKind;
	readonly planComplete?: boolean;
	readonly practiceEnded?: boolean;
}

/**
 * Total deterministic room lifecycle resolver implementing all 14 cells of
 * Master Plan §5.1 plus `A-1` (`explored` + `0 < k < N`) and `A-2` (`isPreResetChat`).
 */
export function resolveUnitRoomLifecycle(
	unitRoom: UnitRoomSnapshot | null,
	opts: ResolveUnitRoomLifecycleOptions = {},
): UnitRoomLifecycleState {
	const chatKind = opts.chatKind ?? "teach";
	const planComplete = opts.planComplete === true;
	const practiceEnded = opts.practiceEnded === true;

	// Standalone rooms (Rows 1, 2, 7)
	if (!unitRoom) {
		if (chatKind === "practice") {
			return {
				cell: 7,
				headerPhase: undefined,
				companionPillLabel: null,
				nextActionMode: practiceEnded ? "disabled" : "armed",
				stripKind: "none",
				stripLabel: null,
				isPreResetReadOnly: false,
				primaryCta: null,
			};
		}
		if (planComplete) {
			return {
				cell: 2,
				headerPhase: "Lesson · Complete",
				companionPillLabel: null,
				nextActionMode: "na",
				stripKind: "lesson_solo_complete",
				stripLabel: null,
				isPreResetReadOnly: false,
				primaryCta: "practice_these_ideas",
			};
		}
		return {
			cell: 1,
			headerPhase: undefined,
			companionPillLabel: null,
			nextActionMode: "na",
			stripKind: "none",
			stripLabel: null,
			isPreResetReadOnly: false,
			primaryCta: null,
		};
	}

	// Pre-reset archived sitting (`A-2`)
	if (unitRoom.isPreResetChat) {
		const headerPhase =
			unitRoom.role === "lesson"
				? "Lesson · Before reset"
				: unitRoom.role === "skip_challenge"
					? "Test out · Before reset"
					: "Practice · Before reset";
		return {
			cell: 0,
			headerPhase,
			companionPillLabel: null,
			nextActionMode: "disabled",
			stripKind: "pre_reset",
			stripLabel: "Before reset",
			isPreResetReadOnly: true,
			primaryCta: "back_to_curriculum",
		};
	}

	const k = unitRoom.demonstratedCount;
	const n = unitRoom.totalObjectives;
	const hasPartialCold = n > 0 && k > 0 && k < n;

	// Curriculum Lesson (Rows 3, 4, 5, 6)
	if (unitRoom.role === "lesson") {
		if (isUnitCompletedStatus(unitRoom.unitStatus)) {
			const testedOut = unitRoom.unitStatus === "skipped_verified";
			return {
				cell: 6,
				headerPhase: testedOut ? "Lesson · Tested out" : "Lesson · Step solid",
				companionPillLabel: null,
				nextActionMode: "na",
				stripKind: "lesson_solid",
				stripLabel: testedOut ? "Tested out" : "Step solid",
				isPreResetReadOnly: false,
				primaryCta: unitRoom.nextStep ? "next_step" : "back_to_curriculum",
			};
		}
		if ((unitRoom.unitStatus === "explored" || (unitRoom.unitStatus === "partial" && planComplete)) && hasPartialCold) {
			return {
				cell: 5,
				headerPhase: `Lesson · Step explored · ${k}/${n} solid`,
				companionPillLabel: null,
				nextActionMode: "na",
				stripKind: "lesson_explored",
				stripLabel: `Step explored · ${k} of ${n} solid`,
				isPreResetReadOnly: false,
				primaryCta: unitRoom.activePracticeChat ? "resume_practice" : "start_practice",
			};
		}
		if (unitRoom.unitStatus === "explored") {
			return {
				cell: 4,
				headerPhase: "Lesson · Step explored",
				companionPillLabel: null,
				nextActionMode: "na",
				stripKind: "lesson_explored",
				stripLabel: "Step explored",
				isPreResetReadOnly: false,
				primaryCta: unitRoom.activePracticeChat ? "resume_practice" : "start_practice",
			};
		}
		return {
			cell: 3,
			headerPhase: unitRoom.unitStatus === "partial" && n > 0 ? `Lesson · ${k}/${n} solid` : undefined,
			companionPillLabel: null,
			nextActionMode: "na",
			stripKind: "none",
			stripLabel: null,
			isPreResetReadOnly: false,
			primaryCta: null,
		};
	}

	// Curriculum Skip Challenge (Rows 12, 13, 14)
	if (unitRoom.role === "skip_challenge") {
		if (unitRoom.skipOutcome === "passed" || unitRoom.unitStatus === "skipped_verified") {
			return {
				cell: 13,
				headerPhase: "Tested out",
				companionPillLabel: n > 0 ? `All ${n} verified` : "Tested out",
				nextActionMode: "disabled",
				stripKind: "skip_passed",
				stripLabel: "Tested out",
				isPreResetReadOnly: false,
				primaryCta: unitRoom.nextStep ? "next_step" : "back_to_curriculum",
			};
		}
		if (unitRoom.skipOutcome === "failed") {
			return {
				cell: 14,
				headerPhase: "Test out · Not passed yet",
				companionPillLabel: n > 0 ? `${k}/${n} verified` : "Not passed",
				nextActionMode: "disabled",
				stripKind: "skip_failed",
				stripLabel: n > 0 ? `Test-out not passed · ${k}/${n} saved` : "Test-out not passed",
				isPreResetReadOnly: false,
				primaryCta: "start_lesson",
			};
		}
		return {
			cell: 12,
			headerPhase: n > 0 ? `Test out · ${k}/${n} verified` : "Test out",
			companionPillLabel: n > 0 ? `${k}/${n} verified` : "Test out",
			nextActionMode: practiceEnded ? "disabled" : "armed",
			stripKind: "none",
			stripLabel: null,
			isPreResetReadOnly: false,
			primaryCta: null,
		};
	}

	// Curriculum Practice (Rows 8, 9, 10, 11)
	const revisitActive = Boolean(unitRoom.revisitFlaggedReason) || unitRoom.revisitDueNow;
	if (revisitActive) {
		return {
			cell: 10,
			headerPhase: "Practice · Revisit",
			companionPillLabel: "Revisit",
			nextActionMode: practiceEnded ? "disabled" : "armed",
			stripKind: "practice_revisit",
			stripLabel: null,
			isPreResetReadOnly: false,
			primaryCta: null,
		};
	}
	if (isUnitCompletedStatus(unitRoom.unitStatus)) {
		const testedOut = unitRoom.unitStatus === "skipped_verified";
		return {
			cell: 9,
			headerPhase: testedOut ? "Practice · Tested out" : "Practice · Step solid",
			companionPillLabel: n > 0 ? `✓ ${k}/${n} solid` : "✓ Solid",
			nextActionMode: practiceEnded ? "disabled" : "click-only",
			stripKind: "practice_solid",
			stripLabel: testedOut ? "Tested out" : "Step solid",
			isPreResetReadOnly: false,
			primaryCta: unitRoom.nextStep ? "next_step" : "back_to_curriculum",
		};
	}
	if (unitRoom.unitStatus === "bypassed") {
		return {
			cell: 11,
			headerPhase: "Practice · Skipped",
			companionPillLabel: "Skipped",
			nextActionMode: practiceEnded ? "disabled" : "armed",
			stripKind: "practice_bypassed",
			stripLabel: null,
			isPreResetReadOnly: false,
			primaryCta: null,
		};
	}
	return {
		cell: 8,
		headerPhase: n > 0 ? `Practice · ${k}/${n} solid` : undefined,
		companionPillLabel: n > 0 ? `${k}/${n} solid` : "Goals",
		nextActionMode: practiceEnded ? "disabled" : "armed",
		stripKind: "none",
		stripLabel: null,
		isPreResetReadOnly: false,
		primaryCta: null,
	};
}

// ─── Shared Echo & Side-Chat Status Helpers (wired in CS-WS5) ────────────────

export interface ConcludeProgressEchoInput {
	readonly role: CurriculumSessionRole;
	readonly demonstratedCount: number;
	readonly totalObjectives: number;
	readonly remainingObjectiveIds: readonly string[];
	readonly gapObjectiveIds?: readonly string[];
	readonly skipFailed?: boolean;
	readonly revisitActive?: boolean;
	readonly revisitStage?: number;
	readonly concludeToolCallId?: string;
	readonly concludeToolCallIds?: readonly string[];
}

/** Deterministic model-facing progress echo (`CS-WS5` `D12`, `0` static prompt tokens). */
export function formatConcludeProgressEcho(input: ConcludeProgressEchoInput): string {
	const {
		role,
		demonstratedCount,
		totalObjectives,
		remainingObjectiveIds,
		gapObjectiveIds = [],
		skipFailed = false,
		revisitActive = false,
		revisitStage = 0,
		concludeToolCallId,
		concludeToolCallIds,
	} = input;
	if (role === "skip_challenge") {
		if (skipFailed) {
			const gapPart = gapObjectiveIds.length > 0 ? `; gap on ${gapObjectiveIds.join(", ")}` : "";
			return `[Test-Out Progress: zero-hint test-out cannot pass on this sitting (${demonstratedCount}/${totalObjectives} demonstrated${gapPart}) — close calmly and recommend Lesson or Practice]`;
		}
		if (totalObjectives > 0 && remainingObjectiveIds.length === 0) {
			const idsList =
				concludeToolCallIds && concludeToolCallIds.length > 0
					? concludeToolCallIds.join(", ")
					: concludeToolCallId;
			const idNote = idsList ? ` (concludeToolCallIds: ${idsList})` : "";
			return `[Test-Out Progress: ${demonstratedCount}/${totalObjectives} verified clean — all remaining objectives passed; call skip_challenge_passed now${idNote}]`;
		}
		const idNote = concludeToolCallId ? ` · concludeToolCallId: ${concludeToolCallId}` : "";
		return `[Test-Out Progress: ${demonstratedCount}/${totalObjectives} verified clean · remaining: ${remainingObjectiveIds.join(", ")}${idNote}]`;
	}
	if (revisitActive && totalObjectives > 0 && remainingObjectiveIds.length === 0) {
		const stagePart = revisitStage > 0 ? ` (stage ${revisitStage})` : "";
		return `[Step Progress: ${demonstratedCount}/${totalObjectives} solid · revisit active${stagePart} — close calmly once verified]`;
	}
	if (totalObjectives > 0 && remainingObjectiveIds.length === 0) {
		return `[Step Progress: ${demonstratedCount}/${totalObjectives} solid — step goals met; extra practice is optional]`;
	}
	const remPart = remainingObjectiveIds.length > 0 ? ` · remaining: ${remainingObjectiveIds.join(", ")}` : "";
	const gapPart = gapObjectiveIds.length > 0 ? ` · gaps: ${gapObjectiveIds.join(", ")}` : "";
	return `[Step Progress: ${demonstratedCount}/${totalObjectives} solid${remPart}${gapPart}]`;
}

/** Compact spoiler-safe unit status line for Side-Chat (`CS-WS5` `D5`). */
export function formatSideUnitStatusLine(snapshot: UnitRoomSnapshot): string {
	const code = snapshot.stepCode ? `[${snapshot.stepCode}] ` : "";
	const objPart =
		snapshot.totalObjectives > 0
			? `${snapshot.demonstratedCount}/${snapshot.totalObjectives} goals solid`
			: "no goals listed";
	const parts = [`${code}${snapshot.unitTitle}`, `status=${snapshot.unitStatus}`, objPart];
	if (snapshot.activePracticeChat) {
		parts.push(
			`open practice (${snapshot.activePracticeChat.cleanCount}/${snapshot.activePracticeChat.concludedCount} clean)`,
		);
	}
	if (snapshot.latestLessonChatId) {
		parts.push(snapshot.unitStatus === "explored" ? "lesson explored" : "lesson linked");
	}
	if (snapshot.revisitFlaggedReason) parts.push("gap flagged");
	else if (snapshot.revisitDueNow) parts.push("revisit due");
	return parts.join(" · ");
}
