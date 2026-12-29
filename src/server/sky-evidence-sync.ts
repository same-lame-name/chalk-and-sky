/**
 * Commutative, Idempotent Sky Evidence Reconciler (`Workstream 5 — Pillar 2`, `P-22`).
 *
 * Guarantees mathematically zero race between turn settlement and async Sky
 * extraction / Architect `skyNodeIds` binding / snapshot read-backfill:
 *  - `Check -> Extract` and `Extract -> Check` produce bit-identical rows.
 *  - Works identically for BOTH Standalone Lessons and Curriculum Unit Lessons
 *    via 3-tier provenance attribution (`direct` -> `segment` -> bounded `unit_fallback`).
 *  - Backed by SQLite's `idx_sky_evidence_dedupe` (`INSERT OR IGNORE`), so
 *    repeated calls never duplicate rows.
 */
import { normalizeChatKind } from "../core/contracts/chat.ts";
import {
	collectCleanConcludeCalls,
	collectLessonCheckOutcomes,
} from "../core/curriculum-mastery.ts";
import { getCachedDerivedGraph } from "../core/graph.ts";
import { attributeLessonChecksToSkyNodes } from "../core/sky-evidence-attribution.ts";
import {
	listUnitSkyNodesForObjectives,
	recordSkyEvidenceBatch,
	type SkyEvidenceAttributionKind,
	type SkyEvidenceInsert,
} from "../store/sky-evidence.ts";
import { stores } from "./stores.ts";

/**
 * Deterministically reconcile `sky_node_evidence` for a single chat session
 * (`teach` or `practice`, standalone or curriculum-linked). Returns the count
 * of newly inserted rows (`0` on repeat calls).
 */
export function reconcileSkyEvidenceForChat(chatId: string): number {
	const chat = stores.chatStore.getChat(chatId);
	if (!chat) return 0;

	const kind = normalizeChatKind(chat.kind);
	if (kind !== "teach" && kind !== "practice") return 0;

	const unitLink = stores.curriculumStore.getUnitSessionByChatId(chatId);
	const unit = unitLink ? stores.curriculumStore.getUnit(unitLink.curriculumId, unitLink.unitId) : null;
	const fallbackMs = Date.parse(chat.updatedAt) || Date.now();
	const resolveCanonical = (rawId: string): string =>
		stores.graphStore.resolveCanonicalNodeId?.(rawId) ?? rawId;

	if (kind === "practice") {
		const concludes = collectCleanConcludeCalls(chat.messages, fallbackMs).filter(
			(c) => !c.isSyntheticDismissal,
		);
		if (concludes.length === 0) return 0;

		const sourceKind = unitLink?.role === "skip_challenge" ? "skip_challenge" : "practice_conclude";
		const fallbackUnitSkyIds = unit?.skyNodeIds ?? [];
		const liveGraphNodeIds = new Set<string>(getCachedDerivedGraph(stores.graphStore).byId.keys());
		const rows: SkyEvidenceInsert[] = [];

		for (const c of concludes) {
			let nodeTargets: readonly string[] = [];
			let attributionKind: SkyEvidenceAttributionKind = "unit_fallback";

			if (c.targetNodeIds.length > 0) {
				nodeTargets = c.targetNodeIds;
				attributionKind = "direct";
			} else if (unitLink?.unitId && c.objectiveIds.length > 0) {
				const matchedRaw = listUnitSkyNodesForObjectives(unitLink.unitId, c.objectiveIds);
				const narrowed: string[] = [];
				const seenNarrow = new Set<string>();
				for (const rawId of matchedRaw) {
					const canonical = resolveCanonical(rawId);
					if (!canonical || seenNarrow.has(canonical) || !liveGraphNodeIds.has(canonical)) continue;
					seenNarrow.add(canonical);
					narrowed.push(canonical);
				}
				if (narrowed.length > 0) {
					nodeTargets = narrowed;
					attributionKind = "segment";
				} else {
					nodeTargets = fallbackUnitSkyIds;
					attributionKind = "unit_fallback";
				}
			} else {
				nodeTargets = fallbackUnitSkyIds;
				attributionKind = "unit_fallback";
			}

			if (nodeTargets.length === 0) continue;
			const createdAt = new Date(c.atMs || fallbackMs).toISOString();
			const primaryObj = c.objectiveIds[0] ?? null;
			const seenNodes = new Set<string>();

			for (const rawNodeId of nodeTargets) {
				const canonicalId = resolveCanonical(rawNodeId);
				if (!canonicalId || seenNodes.has(canonicalId)) continue;
				seenNodes.add(canonicalId);
				rows.push({
					nodeId: canonicalId,
					chatId: chat.id,
					toolCallId: c.toolCallId,
					sourceKind,
					attributionKind,
					outcome: c.outcome,
					rung: c.rung,
					missClass: c.missClass,
					misconception: c.misconception,
					objectiveId: primaryObj,
					objectiveIds: c.objectiveIds,
					curriculumId: unitLink?.curriculumId ?? null,
					unitId: unitLink?.unitId ?? null,
					createdAt,
				});
			}
		}

		return rows.length > 0 ? recordSkyEvidenceBatch(rows) : 0;
	}

	// Lesson (`kind === "teach"` — BOTH standalone AND curriculum-linked!)
	const checks = collectLessonCheckOutcomes(chat.tree, chat.messages, fallbackMs);
	if (checks.length === 0) return 0;

	const derived = getCachedDerivedGraph(stores.graphStore);
	const chatGraphNodes = derived.graph.nodes.filter((n) =>
		n.provenance.some((pt) => pt.chatId === chatId),
	);
	const liveGraphNodeIds = new Set<string>(derived.byId.keys());

	const attributed = attributeLessonChecksToSkyNodes({
		chatId: chat.id,
		messages: chat.messages,
		checks,
		chatGraphNodes,
		unitSkyNodeIds: unit?.skyNodeIds ?? [],
		resolveCanonicalId: resolveCanonical,
		liveGraphNodeIds,
	});
	if (attributed.length === 0) return 0;

	const rows: SkyEvidenceInsert[] = attributed.map((a) => ({
		nodeId: a.nodeId,
		chatId: chat.id,
		toolCallId: a.toolCallId,
		sourceKind: a.sourceKind,
		attributionKind: a.attributionKind,
		outcome: a.outcome,
		rung: a.rung,
		missClass: a.missClass,
		misconception: a.misconception,
		objectiveId: a.objectiveId,
		objectiveIds: a.objectiveIds,
		curriculumId: unitLink?.curriculumId ?? null,
		unitId: unitLink?.unitId ?? null,
		createdAt: new Date(a.atMs || fallbackMs).toISOString(),
	}));

	return recordSkyEvidenceBatch(rows);
}

/**
 * Deterministically reconcile `sky_node_evidence` across all linked Lesson,
 * Practice, and Skip Challenge sessions for a curriculum unit.
 */
export function reconcileSkyEvidenceForUnit(curriculumId: string, unitId: string): number {
	const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snap) return 0;
	let inserted = 0;
	for (const link of snap.sessions) {
		if (link.unitId !== unitId) continue;
		if (link.role !== "lesson" && link.role !== "practice" && link.role !== "skip_challenge") continue;
		inserted += reconcileSkyEvidenceForChat(link.chatId);
	}
	return inserted;
}
