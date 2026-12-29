/**
 * Curriculum orchestration service (`Stage B-1`).
 *
 * Owns draft creation, DAG activation, staged patch apply/discard,
 * context-marker construction, unit sitting launch (Teach, Practice,
 * Skip Challenge), honest bypass, manual objective/status adjustments,
 * and deletion with safe learner-transcript preservation.
 */
import { randomUUID } from "node:crypto";
import { emit } from "../core/events.ts";
import { getCachedDerivedGraph, getGraph } from "../core/graph.ts";
import { deleteSourcesTraces } from "../core/graph-deletion.ts";
import {
	normalizeUnitSlug,
	simulateCurriculumPatch,
	validateCurriculumDag,
} from "../core/curriculum-dag.ts";
import {
	auditSkipChallengeTranscript,
	findResumableUnitSession,
} from "../core/curriculum-watermarks.ts";
import {
	buildUnitRoomSnapshot,
	type UnitRoomSnapshot,
} from "../core/unit-room-projection.ts";
import { newCurriculumContextMessage } from "../core/native-messages.ts";
import type {
	ChatCurriculumBreadcrumb,
	CurriculumDeletionImpact,
	CurriculumMilestone,
	CurriculumObjective,
	CurriculumPatchDiffPreview,
	CurriculumPatchOp,
	CurriculumPendingPatch,
	CurriculumRecord,
	CurriculumRevision,
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumSourceAttachment,
	CurriculumSummary,
	CurriculumUnit,
	UnitStatus,
} from "../core/contracts/curriculum.ts";
import type { ChatRecord, ChatSettings } from "../core/contracts/chat.ts";
import { extractionStatuses, isChatExtractionRunning } from "../agent/subagents/extraction.ts";
import { extractionEnabled } from "../core/settings-resolution.ts";
import { deleteSkyEvidenceForNodes } from "../store/sky-evidence.ts";
import { syncUnitProblemPracticeStats } from "../store/curriculum-problems.ts";
import { withDb, withTransaction } from "../store/sqlite/db.ts";
import { deleteIdleChatRecord, runningWorkBlocker, settleChatsForDeletion } from "./chats.ts";
import {
	buildArchitectContextText,
	buildPatchProblemMutations,
	buildUnitContextText,
	hydrateUnitProblemInputs,
	sanitizePedagogicalSpine,
	validateAndCanonicalizeSkyNodeIds,
	validateSourceAnchors,
} from "./curricula-context.ts";
import { buildLiveCurriculumContextForChat } from "./curriculum-delta.ts";
import { reconcileCurriculumCompletion } from "./curriculum-sync.ts";
import { reconcileSkyEvidenceForUnit } from "./sky-evidence-sync.ts";

export { buildArchitectContextText, buildUnitContextText };
import { embeddingService } from "./embeddings.ts";
import { syncSkyVectorsAfterDeletion } from "./graph.ts";
import { discardChatDeliveries } from "./jobs.ts";
import { sideChats } from "./side-chat.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { clearTurnFailure } from "./turn-runs.ts";
import { vectorStore } from "../store/vectors.ts";

type LessonExtractionFlusher = (chatId: string, chunkTokens: number) => void;
const gCurricula = globalThis as typeof globalThis & {
	__lhLessonExtractionFlusher?: LessonExtractionFlusher;
};

/** Register the non-blocking Lesson boundary extraction flusher (wired by `chat-handler.ts`). */
export function setLessonExtractionFlusher(flusher: LessonExtractionFlusher | undefined): void {
	gCurricula.__lhLessonExtractionFlusher = flusher;
}

function flushUnitLessonsBeforePractice(snapshot: CurriculumSnapshot, unitId: string): void {
	const flusher = gCurricula.__lhLessonExtractionFlusher;
	if (!flusher) return;
	const effective = effectiveSettings();
	if (!extractionEnabled(effective.graph)) return;
	const lessonLinks = snapshot.sessions.filter((s) => s.unitId === unitId && s.role === "lesson");
	for (const link of lessonLinks) {
		if (isChatExtractionRunning(link.chatId)) continue;
		try {
			flusher(link.chatId, effective.graph.extractionChunkTokens);
		} catch {
			// Best-effort non-blocking boundary flush must never block opening Practice.
		}
	}
}

export class CurriculumError extends Error {
	constructor(
		public readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "CurriculumError";
	}
}

export function listCurricula(): CurriculumSummary[] {
	return stores.curriculumStore.listCurricula();
}

export function getCurriculumSnapshot(id: string): CurriculumSnapshot | null {
	const snap = stores.curriculumStore.getCurriculumSnapshot(id);
	if (!snap) return null;
	// Safe read-backfill: if pre-upgrade unit lessons already merged Sky stars while
	// `sky_node_ids` was still empty, populate once from graph provenance.
	const needsBackfill = snap.units.filter(
		(u) =>
			u.skyNodeIds.length === 0 &&
			snap.sessions.some((s) => s.unitId === u.id && s.role === "lesson"),
	);
	if (needsBackfill.length > 0) {
		const derived = getCachedDerivedGraph(stores.graphStore);
		let anyBackfilled = false;
		for (const u of needsBackfill) {
			const lessonChatIds = new Set(
				snap.sessions.filter((s) => s.unitId === u.id && s.role === "lesson").map((s) => s.chatId),
			);
			const matchedIds: string[] = [];
			for (const node of derived.graph.nodes) {
				if (node.provenance.some((p) => lessonChatIds.has(p.chatId))) {
					matchedIds.push(node.id);
				}
			}
			if (matchedIds.length > 0) {
				stores.curriculumStore.updateUnitProgress(id, u.id, { skyNodeIds: matchedIds });
				reconcileSkyEvidenceForUnit(id, u.id);
				anyBackfilled = true;
			}
		}
		if (anyBackfilled) {
			return stores.curriculumStore.getCurriculumSnapshot(id);
		}
	}
	return snap;
}

export function listCurriculumRevisions(id: string): CurriculumRevision[] {
	return stores.curriculumStore.listRevisions(id);
}

export function getCurriculumByArchitectChatId(chatId: string): CurriculumRecord | null {
	return stores.curriculumStore.getCurriculumByArchitectChatId(chatId);
}

export function getChatCurriculumBreadcrumb(chatId: string): ChatCurriculumBreadcrumb | null {
	const link = stores.curriculumStore.getUnitSessionByChatId(chatId);
	if (!link) return null;
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(link.curriculumId);
	if (!snapshot) return null;
	const { curriculum, units, sources } = snapshot;
	const unit = units.find((u) => u.id === link.unitId);
	if (!unit) return null;
	const unitById = new Map(units.map((u) => [u.id, u]));
	const prereqTitles = unit.prereqIds
		.map((pid) => unitById.get(pid)?.title)
		.filter((t): t is string => Boolean(t));
	const materialCount = sources.filter((s) => s.contextMode !== "off").length;
	return {
		curriculumId: curriculum.id,
		curriculumTitle: curriculum.title,
		unitId: unit.id,
		unitTitle: unit.title,
		...(unit.summary ? { unitSummary: unit.summary } : {}),
		unitStatus: unit.status,
		role: link.role,
		...(unit.objectives.length > 0
			? {
					objectives: unit.objectives.map((o) => ({
						id: o.id,
						text: o.text,
						status: o.status,
					})),
				}
			: {}),
		...(prereqTitles.length > 0 ? { prereqTitles } : {}),
		materialCount,
	};
}

/**
 * Canonical single-source `UnitRoomSnapshot` reader reused identically by
 * SSR (`app/chat/[id]/page.tsx`) and live SSE (`GET /api/curricula/[id]/units/[unitId]/room`)
 * so SSR and live room refreshes always produce identical state.
 */
export function getUnitRoomSnapshot(
	curriculumId: string,
	unitId: string,
	chatId?: string | null,
): UnitRoomSnapshot | null {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snapshot) return null;
	const unit = snapshot.units.find((u) => u.id === unitId);
	if (!unit) return null;
	const link = chatId ? snapshot.sessions.find((s) => s.chatId === chatId) ?? null : null;
	let skipAudit: { passed: boolean; failed: boolean } | null = null;
	if (chatId && link?.role === "skip_challenge") {
		const chat = stores.chatStore.getChat(chatId);
		if (chat) {
			const audit = auditSkipChallengeTranscript(chat.messages, {
				skipValidAfterMs: unit.skipValidAfterMs,
			});
			skipAudit = { passed: audit.hasValidUnitPass, failed: audit.hasNonCleanConclude };
		}
	}
	return buildUnitRoomSnapshot({
		snapshot,
		unitId,
		chatId: chatId ?? null,
		spacedRevisitsEnabled: effectiveSettings().curricula.spacedRevisits,
		skipAudit,
	});
}

function stampStrongSlotSettings(chatId: string, explicit?: ChatSettings): void {
	if (explicit) {
		stores.chatStore.saveSettings(chatId, explicit);
		return;
	}
	const strong = stores.settingsStore.readSettings()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chatId, {
			model: { provider: strong.model.provider, id: strong.model.id },
			...(strong.thinkingLevel ? { thinkingLevel: strong.thinkingLevel } : {}),
		});
	}
}

function stampCurriculaSlotSettings(chatId: string, explicit?: ChatSettings): void {
	if (explicit) {
		stores.chatStore.saveSettings(chatId, explicit);
		return;
	}
	const curriculaModel = effectiveSettings().curricula.model;
	if (curriculaModel) {
		stores.chatStore.saveSettings(chatId, {
			model: { provider: curriculaModel.provider, id: curriculaModel.id },
			...(curriculaModel.thinkingLevel ? { thinkingLevel: curriculaModel.thinkingLevel } : {}),
		});
	}
}

export function createDraftCurriculum(input?: {
	title?: string;
	goal?: string;
	chatSettings?: ChatSettings;
}): CurriculumSnapshot {
	const title = input?.title?.trim() || "New curriculum";
	const goal = input?.goal?.trim() || "";
	const architectChat = stores.chatStore.createChat(title, "curriculum-architect");
	stampCurriculaSlotSettings(architectChat.id, input?.chatSettings);
	const record = stores.curriculumStore.createCurriculum({
		title,
		goal,
		architectChatId: architectChat.id,
	});
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(record.id)!;
	emit("curriculum-changed", { curriculumId: record.id });
	return snapshot;
}

export function updateCurriculumMetadata(
	id: string,
	patch: { title?: string; goal?: string; status?: CurriculumRecord["status"] },
	options?: { lockTitle?: boolean },
): CurriculumRecord {
	const lockTitle = options?.lockTitle ?? Boolean(patch.title && patch.title.trim());
	const updated = stores.curriculumStore.updateCurriculumMeta(id, patch, { lockTitle });
	if (!updated) throw new CurriculumError(404, "Curriculum not found.");
	if (patch.title !== undefined || patch.goal !== undefined) {
		embeddingService.enqueueCurriculumUnitEmbeddings(id);
	}
	emit("curriculum-changed", { curriculumId: id });
	return updated;
}

export function proposeDraftStructure(
	curriculumId: string,
	input: {
		title: string;
		goal: string;
		milestones?: readonly { id: string; title: string; summary?: string }[];
		units: readonly {
			slug: string;
			title: string;
			summary?: string;
			milestoneId?: string | null;
			prereqSlugs?: readonly string[];
			objectives: readonly string[];
			skyNodeIds?: readonly string[];
			sourceAnchors?: readonly import("../core/contracts/curriculum.ts").CurriculumSourceAnchor[];
			pedagogicalSpine?: import("../core/contracts/curriculum.ts").CurriculumPedagogicalSpine;
			problems?: readonly import("../core/contracts/curriculum.ts").CurriculumProblemInput[];
		}[];
		confirmFullReplace?: boolean;
	},
): { ok: true; snapshot: CurriculumSnapshot } | { ok: false; errors: string[] } {
	const current = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!current) return { ok: false, errors: ["Curriculum not found."] };
	if (current.curriculum.status !== "draft") {
		return {
			ok: false,
			errors: ["curriculum_propose_draft is only available while the curriculum is a draft; use curriculum_patch for active curricula."],
		};
	}
	if (!input.units.length) {
		return { ok: false, errors: ["A draft curriculum must include at least one unit."] };
	}
	if (input.units.length > 40) {
		return { ok: false, errors: ["Keep a curriculum within 40 units (group deeper topics into focused curricula)."] };
	}
	if (current.units.length >= 3 && input.units.length < Math.ceil(current.units.length / 2) && !input.confirmFullReplace) {
		return {
			ok: false,
			errors: [
				`Refused accidental draft shrink: the current draft has ${current.units.length} steps, while this curriculum_propose_draft call supplies only ${input.units.length}. Use curriculum_patch for incremental draft edits, or pass confirmFullReplace: true only if you intentionally want a full reset.`,
			],
		};
	}

	const milestones: CurriculumMilestone[] = (input.milestones ?? []).map((m, idx) => ({
		id: normalizeUnitSlug(m.id) || `m${idx + 1}`,
		title: m.title.trim() || `Milestone ${idx + 1}`,
		...(m.summary?.trim() ? { summary: m.summary.trim() } : {}),
		orderIndex: idx,
	}));
	const milestoneIds = new Set(milestones.map((m) => m.id));
	const existingIdBySlug = new Map(current.units.map((u) => [u.slug, u.id]));
	const nowIso = new Date().toISOString();

	const errors: string[] = [];
	const prepared = input.units.map((u, idx) => {
		const slug = normalizeUnitSlug(u.slug);
		const unitId = existingIdBySlug.get(slug) ?? `unit_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
		const milestoneId = u.milestoneId ? normalizeUnitSlug(u.milestoneId) : null;
		if (milestoneId && !milestoneIds.has(milestoneId)) {
			errors.push(`Unit "${slug || u.slug}" references unknown milestone "${u.milestoneId}".`);
		}
		const objTexts = u.objectives.map((o) => o.trim()).filter(Boolean);
		if (objTexts.length === 0) {
			errors.push(`Unit "${slug || u.slug}" must declare at least 1 verifiable objective.`);
		}
		if (u.sourceAnchors && u.sourceAnchors.length > 0) {
			errors.push(...validateSourceAnchors(slug || u.slug, u.sourceAnchors, current.sources));
		}
		const skyCheck = validateAndCanonicalizeSkyNodeIds(slug || u.slug, u.skyNodeIds);
		errors.push(...skyCheck.errors);
		const objectives: CurriculumObjective[] = objTexts.map((text, oIdx) => ({
			id: `obj_${slug || idx}_${oIdx + 1}`,
			text,
			status: "unassessed",
		}));
		const hydratedProbs = hydrateUnitProblemInputs({
			curriculumId,
			unitId,
			unitSlug: slug || u.slug,
			problems: u.problems,
			unitObjectives: objectives,
			attachedSources: current.sources,
			nowIso,
		});
		errors.push(...hydratedProbs.errors);
		const spine = sanitizePedagogicalSpine(u.pedagogicalSpine);
		return {
			id: unitId,
			slug,
			title: u.title.trim() || slug,
			summary: (u.summary ?? "").trim(),
			milestoneId,
			orderIndex: idx,
			rawPrereqSlugs: (u.prereqSlugs ?? []).map(normalizeUnitSlug).filter(Boolean),
			objectives,
			...(skyCheck.canonicalIds.length > 0 ? { skyNodeIds: skyCheck.canonicalIds } : {}),
			...(u.sourceAnchors && u.sourceAnchors.length > 0 ? { sourceAnchors: u.sourceAnchors } : {}),
			...(spine ? { pedagogicalSpine: spine } : {}),
			...(hydratedProbs.problems.length > 0 ? { problems: hydratedProbs.problems } : {}),
		};
	});

	const idBySlug = new Map(prepared.map((u) => [u.slug, u.id]));
	const resolvedUnits = prepared.map((u) => {
		const prereqIds: string[] = [];
		for (const pSlug of u.rawPrereqSlugs) {
			const pid = idBySlug.get(pSlug);
			if (!pid) {
				errors.push(`Unit "${u.slug}" references unknown prerequisite slug "${pSlug}".`);
			} else if (!prereqIds.includes(pid)) {
				prereqIds.push(pid);
			}
		}
		return {
			id: u.id,
			slug: u.slug,
			title: u.title,
			summary: u.summary,
			milestoneId: u.milestoneId,
			orderIndex: u.orderIndex,
			prereqIds,
			objectives: u.objectives,
			...(u.skyNodeIds ? { skyNodeIds: u.skyNodeIds } : {}),
			...(u.sourceAnchors ? { sourceAnchors: u.sourceAnchors } : {}),
			...(u.pedagogicalSpine ? { pedagogicalSpine: u.pedagogicalSpine } : {}),
			...(u.problems ? { problems: u.problems } : {}),
		};
	});

	const dag = validateCurriculumDag(resolvedUnits);
	if (!dag.ok) errors.push(...dag.errors);
	if (errors.length > 0) return { ok: false, errors };

	const titleLocked = stores.curriculumStore.isTitleUserLocked?.(curriculumId) ?? false;
	const saved = stores.curriculumStore.replaceDraftStructure(curriculumId, {
		title: titleLocked ? current.curriculum.title : input.title.trim() || current.curriculum.title,
		goal: input.goal.trim(),
		milestones,
		units: resolvedUnits,
	});
	if (!saved) return { ok: false, errors: ["Failed to save draft curriculum."] };
	emit("curriculum-changed", { curriculumId });
	return { ok: true, snapshot: saved };
}

export function activateDraftCurriculum(id: string): CurriculumSnapshot {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(id);
	if (!snapshot) throw new CurriculumError(404, "Curriculum not found.");
	if (snapshot.curriculum.status !== "draft") {
		throw new CurriculumError(409, "Only draft curricula can be activated.");
	}
	if (snapshot.units.length === 0) {
		throw new CurriculumError(400, "Draft at least one unit before starting this curriculum.");
	}
	const dag = validateCurriculumDag(snapshot.units);
	if (!dag.ok) {
		throw new CurriculumError(400, `Cannot activate curriculum: ${dag.errors.join(" ")}`);
	}
	const activated = stores.curriculumStore.activateCurriculum(id, "Initial curriculum activated");
	if (!activated) throw new CurriculumError(500, "Could not activate curriculum.");
	embeddingService.enqueueCurriculumUnitEmbeddings(id);
	emit("curriculum-changed", { curriculumId: id });
	return activated;
}

function canonicalizePatchSkyNodeOps(
	operations: readonly CurriculumPatchOp[],
): { operations: CurriculumPatchOp[]; errors: string[] } {
	const errors: string[] = [];
	const canonicalOps = operations.map((op): CurriculumPatchOp => {
		if ((op.op === "add_unit" || op.op === "update_unit") && op.skyNodeIds && op.skyNodeIds.length > 0) {
			const res = validateAndCanonicalizeSkyNodeIds(op.slug, op.skyNodeIds);
			errors.push(...res.errors);
			return { ...op, skyNodeIds: res.canonicalIds };
		}
		return op;
	});
	return { operations: canonicalOps, errors };
}

export function stageCurriculumPatch(
	curriculumId: string,
	input: {
		expectedRevision: number;
		summary: string;
		operations: readonly CurriculumPatchOp[];
	},
):
	| { ok: true; appliedInDraft: true; snapshot: CurriculumSnapshot; diffPreview: CurriculumPatchDiffPreview }
	| { ok: true; appliedInDraft?: false; pendingPatch: CurriculumPendingPatch }
	| { ok: false; errors: string[] } {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snapshot) return { ok: false, errors: ["Curriculum not found."] };
	const status = snapshot.curriculum.status;
	if (status !== "draft" && status !== "active" && status !== "completed") {
		return {
			ok: false,
			errors: ["curriculum_patch is only available for draft, active, or completed curricula."],
		};
	}
	if (snapshot.curriculum.currentRevision !== input.expectedRevision) {
		return {
			ok: false,
			errors: [
				`Stale expectedRevision (${input.expectedRevision}); current structural revision is ${snapshot.curriculum.currentRevision}. Re-read the curriculum structure and retry.`,
			],
		};
	}
	const skyChecked = canonicalizePatchSkyNodeOps(input.operations);
	if (skyChecked.errors.length > 0) {
		return { ok: false, errors: skyChecked.errors };
	}
	const nowIso = new Date().toISOString();
	const sim = simulateCurriculumPatch({
		curriculumId,
		milestones: snapshot.curriculum.milestones,
		units: snapshot.units,
		operations: skyChecked.operations,
		nowIso,
		createUnitId: () => `unit_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
		createObjectiveId: (slug, idx) => `obj_${slug}_${Date.now().toString(36).slice(-4)}_${idx + 1}`,
	});
	if (!sim.ok) return { ok: false, errors: [...sim.errors] };

	// Validate sourceAnchors and problem bindings strictly before applying or staging.
	const probCheck = buildPatchProblemMutations({
		curriculumId,
		operations: skyChecked.operations,
		simulatedUnits: sim.units,
		attachedSources: snapshot.sources,
		nowIso,
	});
	if (probCheck.errors.length > 0) {
		return { ok: false, errors: probCheck.errors };
	}

	if (status === "draft") {
		const committed = stores.curriculumStore.commitAppliedPatch(curriculumId, {
			expectedRevision: snapshot.curriculum.currentRevision,
			summary: input.summary.trim() || "Draft path update",
			milestones: sim.milestones,
			units: sim.units,
			...(probCheck.mutations.length > 0 ? { problemMutations: probCheck.mutations } : {}),
		});
		if (!committed) {
			return { ok: false, errors: ["Revision conflict while applying draft patch. Re-read the curriculum and retry."] };
		}
		emit("curriculum-changed", { curriculumId });
		return { ok: true, appliedInDraft: true, snapshot: committed, diffPreview: sim.diffPreview };
	}

	const pendingPatch: CurriculumPendingPatch = {
		baseRevision: snapshot.curriculum.currentRevision,
		summary: input.summary.trim() || "Proposed map revision",
		proposedAt: nowIso,
		operations: skyChecked.operations,
		diffPreview: sim.diffPreview,
	};
	// Single-active-pending-patch rule: overwrites any prior unapplied pending patch cleanly.
	stores.curriculumStore.setPendingPatch(curriculumId, pendingPatch);
	emit("curriculum-changed", { curriculumId });
	return { ok: true, pendingPatch };
}

export function resolvePendingCurriculumPatch(
	curriculumId: string,
	action: "apply" | "discard",
): CurriculumSnapshot {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snapshot) throw new CurriculumError(404, "Curriculum not found.");
	const pending = snapshot.curriculum.pendingPatch;
	if (!pending) throw new CurriculumError(404, "No pending map revision to resolve.");

	if (action === "discard") {
		stores.curriculumStore.setPendingPatch(curriculumId, null);
		emit("curriculum-changed", { curriculumId });
		return stores.curriculumStore.getCurriculumSnapshot(curriculumId)!;
	}

	if (pending.baseRevision !== snapshot.curriculum.currentRevision) {
		stores.curriculumStore.setPendingPatch(curriculumId, null);
		emit("curriculum-changed", { curriculumId });
		throw new CurriculumError(
			409,
			"This staged revision is outdated because a newer revision was already applied. Ask the architect to propose an updated revision.",
		);
	}

	const nowIso = new Date().toISOString();
	const sim = simulateCurriculumPatch({
		curriculumId,
		milestones: snapshot.curriculum.milestones,
		units: snapshot.units,
		operations: pending.operations,
		nowIso,
		createUnitId: () => `unit_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
		createObjectiveId: (slug, idx) => `obj_${slug}_${Date.now().toString(36).slice(-4)}_${idx + 1}`,
	});
	if (!sim.ok) {
		throw new CurriculumError(400, `Cannot apply revision: ${sim.errors.join(" ")}`);
	}

	const probPlan = buildPatchProblemMutations({
		curriculumId,
		operations: pending.operations,
		simulatedUnits: sim.units,
		attachedSources: snapshot.sources,
		nowIso,
	});
	if (probPlan.errors.length > 0) {
		throw new CurriculumError(400, `Cannot apply revision: ${probPlan.errors.join(" ")}`);
	}

	const prevSkyByUnitId = new Map(
		snapshot.units.map((u) => [u.id, [...u.skyNodeIds].sort().join(",")]),
	);

	const committed = stores.curriculumStore.commitAppliedPatch(curriculumId, {
		expectedRevision: pending.baseRevision,
		summary: pending.summary,
		milestones: sim.milestones,
		units: sim.units,
		...(probPlan.mutations.length > 0 ? { problemMutations: probPlan.mutations } : {}),
	});
	if (!committed) throw new CurriculumError(409, "Revision conflict while applying map update.");
	// Reconcile Sky evidence for every unit whose pre-bound `skyNodeIds` changed (WS-5 P-22).
	for (const unit of committed.units) {
		const nextSig = [...unit.skyNodeIds].sort().join(",");
		if (nextSig !== (prevSkyByUnitId.get(unit.id) ?? "")) {
			reconcileSkyEvidenceForUnit(curriculumId, unit.id);
		}
	}
	// Remove vector rows for any units deleted by the patch and re-index surviving/new steps.
	const survivingIds = new Set(committed.units.map((u) => u.id));
	const removedUnitIds = snapshot.units.filter((u) => !survivingIds.has(u.id)).map((u) => u.id);
	if (removedUnitIds.length > 0) {
		vectorStore.deleteEntities("curriculum_unit", removedUnitIds);
	}
	embeddingService.enqueueCurriculumUnitEmbeddings(curriculumId);
	reconcileCurriculumCompletion(curriculumId);
	emit("curriculum-changed", { curriculumId });
	return stores.curriculumStore.getCurriculumSnapshot(curriculumId) ?? committed;
}

function openingPromptForUnitRole(
	unitTitle: string,
	role: CurriculumSessionRole,
	requestedProblem?: { readonly label: string; readonly title: string } | null,
): string {
	if (role === "skip_challenge") return `I'd like to test out of “${unitTitle}”.`;
	if (role === "practice") {
		if (requestedProblem) {
			return `Let's practice “${requestedProblem.label || requestedProblem.title}” from “${unitTitle}”.`;
		}
		return `Let's practice “${unitTitle}”.`;
	}
	return `Let's work through “${unitTitle}”.`;
}

export function startUnitSession(params: {
	curriculumId: string;
	unitId: string;
	role: CurriculumSessionRole;
	resumeExisting?: boolean;
	problemId?: string | null;
}): { chat: ChatRecord; resumed: boolean; suggestedOpeningPrompt: string } {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(params.curriculumId);
	if (!snapshot) throw new CurriculumError(404, "Curriculum not found.");
	const unit = snapshot.units.find((u) => u.id === params.unitId);
	if (!unit) throw new CurriculumError(404, "Unit not found.");
	const requestedProblem = params.problemId
		? (snapshot.problemsByUnit?.[unit.id] ?? []).find((p) => p.id === params.problemId) ?? null
		: null;
	const suggestedOpeningPrompt = openingPromptForUnitRole(unit.title, params.role, requestedProblem);

	// Boundary-triggered non-blocking Sky extraction flush when transitioning from Lesson -> Practice / Skip Challenge (WS-5 P-25).
	if (params.role === "practice" || params.role === "skip_challenge") {
		flushUnitLessonsBeforePractice(snapshot, unit.id);
	}

	// Unified Smart Session Resume across lesson, practice, and skip_challenge (`INV-05`, `D7`, `N8`).
	const shouldResume =
		params.role === "lesson" ? params.resumeExisting === true : params.resumeExisting !== false;
	if (shouldResume) {
		const roleLinks = snapshot.sessions.filter((s) => s.unitId === unit.id && s.role === params.role);
		const candidates = roleLinks
			.map((link) => {
				const chat = stores.chatStore.getChat(link.chatId);
				return chat ? { link, chat, messages: chat.messages } : null;
			})
			.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
		const matched = findResumableUnitSession({
			unit,
			role: params.role,
			candidates,
			resumeExisting: true,
			problemId: params.problemId ?? null,
			spacedRevisitsEnabled: effectiveSettings().curricula.spacedRevisits,
		});
		if (matched) {
			const resumedChat = (matched as (typeof candidates)[number]).chat;
			return { chat: resumedChat, resumed: true, suggestedOpeningPrompt };
		}
	}

	const chatKind = params.role === "lesson" ? "teach" : "practice";
	const titlePrefix =
		params.role === "skip_challenge"
			? `Test out: ${unit.title}`
			: params.role === "practice"
				? `Practice: ${unit.title}`
				: unit.title;

	const chat = stores.chatStore.createChat(titlePrefix, chatKind, {
		curriculumId: snapshot.curriculum.id,
		curriculumUnitId: unit.id,
	});
	stampStrongSlotSettings(chat.id);

	stores.curriculumStore.linkUnitSession({
		curriculumId: snapshot.curriculum.id,
		unitId: unit.id,
		chatId: chat.id,
		role: params.role,
		problemId: params.problemId ?? null,
	});

	if (unit.status === "not_started" && params.role === "lesson") {
		stores.curriculumStore.updateUnitProgress(snapshot.curriculum.id, unit.id, { status: "in_progress" });
	}

	const liveCtx = buildLiveCurriculumContextForChat(chat.id, chat);
	const marker = liveCtx
		? newCurriculumContextMessage(liveCtx.content, liveCtx.details)
		: newCurriculumContextMessage(
				buildUnitContextText(snapshot, unit, params.role, {
					requestedProblemId: params.problemId ?? null,
					spacedRevisitsEnabled: effectiveSettings().curricula.spacedRevisits,
				}),
				{
					curriculumId: snapshot.curriculum.id,
					unitId: unit.id,
					role: params.role,
					revision: snapshot.curriculum.currentRevision,
				},
			);
	stores.chatStore.saveMessages(chat.id, [marker]);

	emit("curriculum-changed", { curriculumId: snapshot.curriculum.id });
	return { chat: stores.chatStore.getChat(chat.id) ?? chat, resumed: false, suggestedOpeningPrompt };
}

export function bypassCurriculumUnit(curriculumId: string, unitId: string): CurriculumUnit {
	const unit = stores.curriculumStore.updateUnitProgress(curriculumId, unitId, { status: "bypassed" });
	if (!unit) throw new CurriculumError(404, "Unit not found.");
	reconcileCurriculumCompletion(curriculumId);
	emit("curriculum-changed", { curriculumId });
	return unit;
}

export function resetCurriculumUnitProgress(curriculumId: string, unitId: string): CurriculumUnit {
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	const existing = snapshot?.units.find((u) => u.id === unitId) ?? stores.curriculumStore.getUnit(curriculumId, unitId);
	if (!existing) throw new CurriculumError(404, "Unit not found.");

	let maxLinkedTs = Date.now();
	const unitLinks = (snapshot?.sessions ?? []).filter((s) => s.unitId === unitId);
	for (const link of unitLinks) {
		const linkTs = Date.parse(link.createdAt);
		if (Number.isFinite(linkTs) && linkTs > maxLinkedTs) maxLinkedTs = linkTs;
		const chat = stores.chatStore.getChat(link.chatId);
		if (!chat) continue;
		const chatUpdatedTs = Date.parse(chat.updatedAt);
		if (Number.isFinite(chatUpdatedTs) && chatUpdatedTs > maxLinkedTs) maxLinkedTs = chatUpdatedTs;
		for (const msg of chat.messages) {
			const ts = (msg as { timestamp?: unknown }).timestamp;
			if (typeof ts === "number" && Number.isFinite(ts) && ts > maxLinkedTs) {
				maxLinkedTs = ts;
			}
		}
	}

	const resetObjectives: CurriculumObjective[] = existing.objectives.map((o) => ({
		id: o.id,
		text: o.text,
		status: "unassessed",
	}));
	const updated = stores.curriculumStore.updateUnitProgress(curriculumId, unitId, {
		status: "not_started",
		objectives: resetObjectives,
		diagnosticState: {},
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		resetAtMs: maxLinkedTs,
		manualStatusFloor: null,
	});
	if (!updated) throw new CurriculumError(404, "Unit not found.");
	syncUnitProblemPracticeStats(curriculumId, unitId, new Map(), new Set());
	reconcileCurriculumCompletion(curriculumId);
	emit("curriculum-changed", { curriculumId });
	return updated;
}

const SNOOZE_DAYS = 7;

export function dismissCurriculumUnitRevisit(curriculumId: string, unitId: string): CurriculumUnit {
	const existing = stores.curriculumStore.getUnit(curriculumId, unitId);
	if (!existing) throw new CurriculumError(404, "Unit not found.");
	const snoozedDueAt = existing.revisitDueAt
		? new Date(Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000).toISOString()
		: null;
	const updated = stores.curriculumStore.updateUnitProgress(curriculumId, unitId, {
		revisitDueAt: snoozedDueAt,
		revisitFlaggedReason: null,
	});
	if (!updated) throw new CurriculumError(404, "Unit not found.");
	emit("curriculum-changed", { curriculumId });
	return updated;
}

export function updateUnitManualProgress(
	curriculumId: string,
	unitId: string,
	patch: {
		status?: UnitStatus;
		objectives?: readonly CurriculumObjective[];
		learnerNotes?: string;
		revisitDueAt?: string | null;
		revisitStage?: number;
		revisitFlaggedReason?: string | null;
	},
): CurriculumUnit {
	const manualFloorPatch =
		patch.status === "explored"
			? { manualStatusFloor: "explored" as const }
			: patch.status === "not_started" || patch.status === "in_progress"
				? { manualStatusFloor: null }
				: {};
	const updated = stores.curriculumStore.updateUnitProgress(curriculumId, unitId, {
		...patch,
		...manualFloorPatch,
	});
	if (!updated) throw new CurriculumError(404, "Unit not found.");
	reconcileCurriculumCompletion(curriculumId);
	emit("curriculum-changed", { curriculumId });
	return updated;
}

export function getCurriculumDeletionImpact(id: string): CurriculumDeletionImpact | null {
	const snap = stores.curriculumStore.getCurriculumSnapshot(id);
	if (!snap) return null;
	const lessonChatIds = new Set<string>();
	const practiceChatIds = new Set<string>();
	for (const s of snap.sessions) {
		if (s.role === "lesson") lessonChatIds.add(s.chatId);
		else practiceChatIds.add(s.chatId);
	}
	const allLinkedChatIds = new Set([...lessonChatIds, ...practiceChatIds]);
	let exclusiveSkyNodeCount = 0;
	if (allLinkedChatIds.size > 0) {
		const graph = getGraph(stores.graphStore);
		for (const node of graph.nodes) {
			if (node.provenance.length === 0) continue;
			const allFromCurriculum = node.provenance.every((p) => allLinkedChatIds.has(p.chatId));
			if (allFromCurriculum) exclusiveSkyNodeCount++;
		}
	}
	return {
		linkedLessonCount: lessonChatIds.size,
		linkedPracticeCount: practiceChatIds.size,
		exclusiveSkyNodeCount,
	};
}

export async function deleteCurriculumById(
	id: string,
	options?: { deleteSessions?: boolean; deleteSkyNodes?: boolean },
): Promise<boolean> {
	const deleteSessions = options?.deleteSessions === true;
	const deleteSkyNodes = deleteSessions && options?.deleteSkyNodes === true;

	const snap = stores.curriculumStore.getCurriculumSnapshot(id);
	if (!snap) return false;

	const architectChatId = snap.curriculum.architectChatId;
	const architectBlocker = runningWorkBlocker(architectChatId);
	if (architectBlocker) {
		throw new CurriculumError(architectBlocker.status, architectBlocker.error);
	}

	const linkedChatIds = [...new Set(snap.sessions.map((s) => s.chatId))].filter((cid) =>
		Boolean(stores.chatStore.getChat(cid)),
	);

	if (deleteSessions && linkedChatIds.length > 0) {
		if (deleteSkyNodes && extractionStatuses().length > 0) {
			throw new CurriculumError(
				409,
				"Your Sky is updating right now — try again in a moment.",
			);
		}
		const settled = await settleChatsForDeletion(linkedChatIds);
		if (settled) {
			throw new CurriculumError(
				settled.failure.status,
				settled.failure.error || "A linked sitting is still running — try again when it finishes.",
			);
		}
		const lateArchBlocker = runningWorkBlocker(architectChatId);
		if (lateArchBlocker) {
			throw new CurriculumError(lateArchBlocker.status, lateArchBlocker.error);
		}
		const running = new Set(extractionStatuses().map((r) => r.chatId));
		for (const cid of linkedChatIds) {
			const blocker = runningWorkBlocker(cid);
			if (blocker) throw new CurriculumError(blocker.status, blocker.error);
			if (running.has(cid)) {
				throw new CurriculumError(503, "A Sky update is still winding down — try again in a moment.");
			}
		}

		const chatIdSet = new Set(linkedChatIds);
		const deadNodeIds = new Set<string>();
		const modifiedNodeIds = new Set<string>();
		let graphTouched = false;
		withDb((db) => {
			withTransaction(db, () => {
				const traceStats = deleteSourcesTraces(
					stores.graphStore,
					chatIdSet,
					deleteSkyNodes ? "delete-nodes" : "preserve-graph",
					{ deadNodeIds, modifiedNodeIds },
				);
				graphTouched =
					traceStats.nodesRemoved > 0 ||
					traceStats.chainsRemoved > 0 ||
					deadNodeIds.size > 0 ||
					modifiedNodeIds.size > 0;
				for (const cid of linkedChatIds) {
					const outcome = deleteIdleChatRecord(cid);
					if (!outcome.ok) throw new CurriculumError(outcome.status, outcome.error);
				}
			});
		});
		syncSkyVectorsAfterDeletion({ deadNodeIds, modifiedNodeIds });
		if (deadNodeIds.size > 0) {
			deleteSkyEvidenceForNodes(deadNodeIds);
			stores.curriculumStore.removeSkyNodesFromAllUnits?.(deadNodeIds);
		}
		if (graphTouched) {
			emit("graph-changed", { reason: "curriculum-delete" });
		}
	}

	const result = stores.curriculumStore.deleteCurriculum(id);
	if (!result.deleted) return false;
	const removedArchitectId = result.architectChatId ?? architectChatId;
	discardChatDeliveries(removedArchitectId);
	clearTurnFailure(removedArchitectId);
	sideChats.stopAll(removedArchitectId);
	vectorStore.deleteByScope("curriculum_unit", id);
	emit("curriculum-changed", { curriculumId: id });
	if (result.architectChatId || (deleteSessions && linkedChatIds.length > 0)) {
		emit("chats-changed", { chatId: result.architectChatId });
	}
	return true;
}
