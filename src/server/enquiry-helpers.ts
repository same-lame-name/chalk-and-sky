/**
 * Extracted scope validation & fair multi-target hit selection helpers for
 * `src/server/enquiry.ts` (keeps `enquiry.ts` cleanly under 700 LOC per R4).
 */

import { deriveView, getCachedDerivedGraph } from "../core/graph.ts";
import { folderAndDescendants, graphFolderIds, graphFolderVisibleIds } from "../core/session-folders.ts";
import type { EnquiryHit, EnquiryScope, EnquiryTarget } from "../core/sky-enquiry.ts";
import { stores } from "./stores.ts";

export const MAX_SCOPE_IDS = 50;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

export class EnquiryValidationError extends Error {
	readonly status: 400 | 404;
	readonly code: string;

	constructor(status: 400 | 404, code: string, message: string) {
		super(message);
		this.name = "EnquiryValidationError";
		this.status = status;
		this.code = code;
	}
}

function dedupeStrings(values: readonly string[] | undefined): string[] {
	if (!values || values.length === 0) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of values) {
		const trimmed = raw.trim();
		if (trimmed && !seen.has(trimmed)) {
			seen.add(trimmed);
			out.push(trimmed);
		}
	}
	return out;
}

export function validateScopeSync(scope: EnquiryScope | undefined): {
	chatIds: string[];
	folderIds: string[];
	curriculumId: string | null;
	curriculumChatIds: Set<string> | null;
	curriculumSkyNodeIds: Set<string> | null;
	origin: "all" | "lesson" | "notes";
	folderVisibleNodeIds: Set<string> | null;
	folderChatIds: Set<string> | null;
} {
	const chatIds = dedupeStrings(scope?.chatIds);
	const folderIds = dedupeStrings(scope?.folderIds);
	const curriculumId = scope?.curriculumId?.trim() || null;
	const origin = scope?.origin ?? "all";

	if (origin !== "all" && origin !== "lesson" && origin !== "notes") {
		throw new EnquiryValidationError(400, "invalid_origin", `Invalid origin "${String(origin)}".`);
	}
	if (chatIds.length > MAX_SCOPE_IDS) {
		throw new EnquiryValidationError(400, "scope_limit_exceeded", `At most ${MAX_SCOPE_IDS} chatIds are allowed.`);
	}
	if (folderIds.length > MAX_SCOPE_IDS) {
		throw new EnquiryValidationError(400, "scope_limit_exceeded", `At most ${MAX_SCOPE_IDS} folderIds are allowed.`);
	}
	for (const id of chatIds) {
		if (!SAFE_ID_RE.test(id)) {
			throw new EnquiryValidationError(400, "invalid_scope_id", `Invalid chatId "${id}".`);
		}
	}
	for (const id of folderIds) {
		if (!SAFE_ID_RE.test(id)) {
			throw new EnquiryValidationError(400, "invalid_scope_id", `Invalid folderId "${id}".`);
		}
	}
	if (curriculumId !== null && !SAFE_ID_RE.test(curriculumId)) {
		throw new EnquiryValidationError(400, "invalid_scope_id", `Invalid curriculumId "${curriculumId}".`);
	}

	let curriculumChatIds: Set<string> | null = null;
	let curriculumSkyNodeIds: Set<string> | null = null;
	if (curriculumId !== null) {
		const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
		if (!snap) {
			throw new EnquiryValidationError(404, "unknown_curriculum_id", `Unknown curriculumId: ${curriculumId}`);
		}
		curriculumChatIds = new Set(snap.sessions.map((s) => s.chatId));
		if (scope?.includeArchitect === true && snap.curriculum.architectChatId) {
			curriculumChatIds.add(snap.curriculum.architectChatId);
		}
		curriculumSkyNodeIds = new Set<string>();
		for (const u of snap.units) {
			for (const nid of u.skyNodeIds) curriculumSkyNodeIds.add(nid);
		}
		if (curriculumChatIds.size > 0) {
			const derived = getCachedDerivedGraph(stores.graphStore);
			for (const node of derived.graph.nodes) {
				if (node.provenance.some((p) => curriculumChatIds!.has(p.chatId))) {
					curriculumSkyNodeIds.add(node.id);
				}
			}
		}
	}

	// Batched existence validation BEFORE any embedding/network work!
	if (chatIds.length > 0) {
		const existing = stores.chatStore.existingChatIds
			? stores.chatStore.existingChatIds(chatIds)
			: new Set(chatIds.filter((id) => Boolean(stores.chatStore.getChatMeta?.(id) ?? stores.chatStore.getChat(id))));
		const missing = chatIds.filter((id) => !existing.has(id));
		if (missing.length > 0) {
			throw new EnquiryValidationError(404, "unknown_chat_id", `Unknown chatId(s): ${missing.slice(0, 5).join(", ")}`);
		}
	}

	let folderVisibleNodeIds: Set<string> | null = null;
	let folderChatIds: Set<string> | null = null;
	if (folderIds.length > 0) {
		const org = stores.sourceOrganizationStore.read();
		const validFolders = new Set(org.folders.map((f) => f.id));
		const missing = folderIds.filter((id) => !validFolders.has(id));
		if (missing.length > 0) {
			throw new EnquiryValidationError(
				404,
				"unknown_folder_id",
				`Unknown folderId(s): ${missing.slice(0, 5).join(", ")}`,
			);
		}
		const expandedFolders = new Set<string>();
		for (const fid of folderIds) {
			for (const descendant of folderAndDescendants(org, fid)) {
				expandedFolders.add(descendant);
			}
		}
		const placedSourceIds: string[] = [];
		for (const [sourceId, placement] of Object.entries(org.placements)) {
			if (placement.folderId && expandedFolders.has(placement.folderId)) {
				placedSourceIds.push(sourceId);
			}
		}
		folderChatIds =
			placedSourceIds.length > 0
				? stores.chatStore.existingChatIds
					? stores.chatStore.existingChatIds(placedSourceIds)
					: new Set(
							placedSourceIds.filter((id) => Boolean(stores.chatStore.getChatMeta?.(id) ?? stores.chatStore.getChat(id))),
						)
				: new Set<string>();

		const derived = getCachedDerivedGraph(stores.graphStore);
		const view = deriveView(derived.graph);
		const nodeSources: Record<string, string[]> = {};
		const allSources = new Set<string>();
		for (const node of derived.graph.nodes) {
			const ids = [...new Set(node.provenance.map((p) => p.chatId))];
			nodeSources[node.id] = ids;
			for (const cid of ids) allSources.add(cid);
		}
		const listed = graphFolderIds(org, allSources);
		const propIds = derived.graph.nodes.map((n) => n.id);
		folderVisibleNodeIds = graphFolderVisibleIds({
			organization: org,
			selected: expandedFolders,
			listed,
			propositionIds: propIds,
			nodeSources,
			impLinks: view.impLinks,
		});
		// If the folder exists but contains no Sky nodes at all, keep an empty Set rather than null (unscoped).
		if (folderVisibleNodeIds === null) {
			folderVisibleNodeIds = new Set<string>();
		}
	}

	return {
		chatIds,
		folderIds,
		curriculumId,
		curriculumChatIds,
		curriculumSkyNodeIds,
		origin,
		folderVisibleNodeIds,
		folderChatIds,
	};
}

/**
 * Fair multi-target selection & normalized ranking:
 *  - Within a single target, returns top `limit` hits sorted by `(score DESC, entityId ASC)`.
 *  - Across multiple targets (e.g. Ctrl+K "All"), guarantees each active target a fair
 *    baseline quota (`floor(limit / activeTargets.length)`, min 1) so dual-list hybrid
 *    targets (Sky) or alphabetical ID tie-breakers can NEVER starve Curricula, Materials,
 *    Lessons, or Side Notes; then fills any remaining slots by per-target normalized score.
 */
export function selectBalancedMultiTargetHits(
	allHits: readonly EnquiryHit[],
	requestedTargets: readonly EnquiryTarget[],
	limit: number,
): { hits: EnquiryHit[]; totalCountsByTarget: Partial<Record<EnquiryTarget, number>> } {
	const byTarget = new Map<EnquiryTarget, EnquiryHit[]>();
	for (const t of requestedTargets) byTarget.set(t, []);
	for (const hit of allHits) {
		const bucket = byTarget.get(hit.target);
		if (bucket) bucket.push(hit);
	}

	const totalCountsByTarget: Partial<Record<EnquiryTarget, number>> = {};
	const targetMaxScore = new Map<EnquiryTarget, number>();
	for (const t of requestedTargets) {
		const list = byTarget.get(t)!;
		list.sort((a, b) => b.score - a.score || a.entityId.localeCompare(b.entityId));
		totalCountsByTarget[t] = list.length;
		if (list.length > 0) {
			targetMaxScore.set(t, Math.max(list[0]!.score, 1e-9));
		}
	}

	if (requestedTargets.length <= 1) {
		const single = byTarget.get(requestedTargets[0]!) ?? [];
		return { hits: single.slice(0, limit), totalCountsByTarget };
	}

	const activeTargets = requestedTargets.filter((t) => (byTarget.get(t)?.length ?? 0) > 0);
	if (activeTargets.length === 0) {
		return { hits: [], totalCountsByTarget };
	}

	const selected: EnquiryHit[] = [];
	const selectedKeys = new Set<string>();
	const baseQuota = Math.max(1, Math.floor(limit / activeTargets.length));
	const consumed = new Map<EnquiryTarget, number>();

	// Pass 1: reserve fair top-N quota per active target (round-robin by rank).
	for (let rank = 0; rank < baseQuota && selected.length < limit; rank++) {
		for (const t of activeTargets) {
			if (selected.length >= limit) break;
			const list = byTarget.get(t)!;
			const item = list[rank];
			if (!item) continue;
			const key = `${item.target}:${item.entityId}`;
			if (selectedKeys.has(key)) continue;
			selectedKeys.add(key);
			selected.push(item);
			consumed.set(t, (consumed.get(t) ?? 0) + 1);
		}
	}

	// Pass 2: fill remaining slots up to `limit` by per-target normalized score.
	if (selected.length < limit) {
		const leftovers: Array<{ hit: EnquiryHit; normScore: number; rankInTarget: number }> = [];
		for (const t of activeTargets) {
			const list = byTarget.get(t)!;
			const maxS = targetMaxScore.get(t) ?? 1;
			const startIdx = consumed.get(t) ?? 0;
			for (let idx = startIdx; idx < list.length; idx++) {
				const hit = list[idx]!;
				const key = `${hit.target}:${hit.entityId}`;
				if (selectedKeys.has(key)) continue;
				leftovers.push({ hit, normScore: hit.score / maxS, rankInTarget: idx });
			}
		}
		leftovers.sort(
			(a, b) =>
				b.normScore - a.normScore ||
				a.rankInTarget - b.rankInTarget ||
				a.hit.entityId.localeCompare(b.hit.entityId),
		);
		for (const entry of leftovers) {
			if (selected.length >= limit) break;
			selected.push(entry.hit);
		}
	}

	// Final display ordering: normalized score DESC, then deterministic target/entity tie-break.
	selected.sort((a, b) => {
		const na = a.score / (targetMaxScore.get(a.target) ?? 1);
		const nb = b.score / (targetMaxScore.get(b.target) ?? 1);
		if (Math.abs(nb - na) > 1e-9) return nb - na;
		return b.score - a.score || a.entityId.localeCompare(b.entityId);
	});

	return { hits: selected, totalCountsByTarget };
}
