/**
 * Pure Deterministic Curriculum Study Folio Layout & Lineage Engine (`workbench.db v5`).
 *
 * Zero DOM, Node, Dagre, or d3-zoom dependencies:
 *  - Partitions steps into ordered Chapters (`milestones`) and intra-chapter
 *    topological tiers (`tier 0` = intra-chapter roots, `tier k = 1 + max(prereq tier)`),
 *    ordered within each tier by barycenter of prerequisites for natural reading flow.
 *  - Handles arbitrary non-linear DAGs cleanly: 1-to-1 sequential stems, 1-to-many
 *    parallel fan-out tiers, many-to-1 convergence, and cross-chapter skip edges.
 *  - Enforces the "One Desk Slip" primary frontier law (`pickPrimaryFocusUnitId`) so
 *    even when one step unlocks 5 parallel branches, only ONE primary step elevates
 *    as a bordered Desk Slip while secondary unlocked steps remain calm and unboxed.
 *  - Computes pure O(V+E) ego-graph lineage (`computeStepLineage`) for zero-reflow
 *    hover/focus/select highlighting across chapters.
 *  - Supports in-memory Ghost Patch overlays (`computeCurriculumFolioWithPatch`)
 *    tagging steps `"added" | "updated" | "removed" | "unchanged"` in place.
 */
import type {
	CurriculumMilestone,
	CurriculumPendingPatch,
	CurriculumUnit,
	UnitStatus,
} from "./contracts/curriculum.ts";
import {
	groupUnitsByMilestone,
	isPrereqSatisfiedStatus,
	isUnitCompletedStatus,
	normalizeUnitSlug,
	simulateCurriculumPatch,
} from "./curriculum-dag.ts";

export type AtlasPatchTag = "unchanged" | "added" | "updated" | "removed";

export interface FolioStepItem {
	readonly unit: CurriculumUnit;
	readonly chapterId: string;
	readonly chapterIndex: number;
	readonly tierIndex: number;
	readonly patchTag: AtlasPatchTag;
	readonly directPrereqIds: readonly string[];
	readonly directUnlockIds: readonly string[];
}

export interface FolioTier {
	readonly tierIndex: number;
	readonly steps: readonly FolioStepItem[];
	readonly isParallel: boolean;
}

export interface FolioChapter {
	readonly id: string;
	readonly title: string;
	readonly summary?: string;
	readonly index: number;
	readonly roman: string;
	readonly tiers: readonly FolioTier[];
	readonly unitIds: readonly string[];
	readonly completedCount: number;
	readonly exploredCount: number;
	readonly totalCount: number;
	readonly allCompleted: boolean;
	readonly hasActiveFrontier: boolean;
	readonly hasDueRevisit: boolean;
	readonly patchHasChanges: boolean;
}

export interface CurriculumFolioLayout {
	readonly chapters: readonly FolioChapter[];
	readonly steps: readonly FolioStepItem[];
	readonly primaryFocusUnitId: string | null;
}

export interface StepLineage {
	readonly focusedId: string;
	readonly directPrereqIds: ReadonlySet<string>;
	readonly directUnlockIds: ReadonlySet<string>;
	readonly ancestorIds: ReadonlySet<string>;
}

export interface PatchHumanSummary {
	readonly added: readonly string[];
	readonly updated: readonly string[];
	readonly removed: readonly string[];
	readonly edgesChanged: boolean;
}

const ROMAN_NUMERALS = [
	"I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
	"XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX",
] as const;

export function chapterRoman(index: number): string {
	return ROMAN_NUMERALS[index] ?? String(index + 1);
}

/**
 * Pure helper: true when a unit currently warrants a revisit cue (either an
 * always-on structural prerequisite gap flag, or a timed Cepeda revisit when enabled
 * on a completed `solid | skipped_verified` unit).
 */
export function isUnitRevisitDue(
	unit: Pick<CurriculumUnit, "revisitFlaggedReason" | "revisitDueAt"> & { readonly status?: UnitStatus },
	spacedRevisitsEnabled: boolean,
	nowMs: number,
): boolean {
	if (unit.revisitFlaggedReason) return true;
	if (!spacedRevisitsEnabled || !unit.revisitDueAt) return false;
	if (unit.status !== undefined && !isUnitCompletedStatus(unit.status)) return false;
	const due = Date.parse(unit.revisitDueAt);
	return Number.isFinite(due) && due <= nowMs;
}

/**
 * Enforce the "One Desk Slip" hierarchy while strictly honoring topological order
 * (`OD-2` + `A-1`):
 *  1. In-order active work: `upNextUnitIds` with `in_progress | partial` OR
 *     prereq-satisfied `explored` with `demonstratedCount > 0`.
 *  2. Structural prerequisite gap (`revisitFlaggedReason`).
 *  3. Prereq-satisfied `explored` (`0/N` cold).
 *  4. Timed Cepeda revisit (`spacedRevisitsEnabled && isUnitCompletedStatus && isUnitRevisitDue`).
 *  5. Lead `not_started` (or ready) step in `upNextUnitIds`.
 *  6. Out-of-order fallback (`in_progress`, then `partial`, then `explored`).
 */
export function pickPrimaryFocusUnitId(params: {
	units: readonly CurriculumUnit[];
	upNextUnitIds: readonly string[];
	spacedRevisitsEnabled?: boolean;
	nowMs?: number;
}): string | null {
	const { units, upNextUnitIds, spacedRevisitsEnabled = false, nowMs = Date.now() } = params;
	if (units.length === 0) return null;

	const sorted = [...units].sort((a, b) => a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug));
	const upNextSet = new Set(upNextUnitIds);
	const statusById = new Map<string, UnitStatus>(units.map((u) => [u.id, u.status]));
	const prereqsSatisfied = (u: CurriculumUnit): boolean =>
		u.prereqIds.every((pid) => {
			const st = statusById.get(pid);
			return st !== undefined && isPrereqSatisfiedStatus(st);
		});
	const demonstratedCount = (u: CurriculumUnit): number =>
		u.objectives.filter((o) => o.status === "demonstrated").length;

	// 1. In-order active work (`in_progress | partial` in frontier OR `explored` with >= 1 cold solve).
	const activeInOrder = sorted.find(
		(u) =>
			(upNextSet.has(u.id) && (u.status === "in_progress" || u.status === "partial")) ||
			(u.status === "explored" && prereqsSatisfied(u) && demonstratedCount(u) > 0),
	);
	if (activeInOrder) return activeInOrder.id;

	// 2. Structural prerequisite gap (always surfaced regardless of Spaced revisits toggle).
	const structuralGap = sorted.find((u) => Boolean(u.revisitFlaggedReason));
	if (structuralGap) return structuralGap.id;

	// 3. Prereq-satisfied `explored` (`0/N` cold) — stays Desk Slip until solid or learner starts next step.
	const exploredCold = sorted.find((u) => u.status === "explored" && prereqsSatisfied(u));
	if (exploredCold) return exploredCold.id;

	// 4. Timed Cepeda revisit (strictly on completed units when enabled).
	if (spacedRevisitsEnabled) {
		const timedDue = sorted.find((u) => isUnitCompletedStatus(u.status) && isUnitRevisitDue(u, true, nowMs));
		if (timedDue) return timedDue.id;
	}

	// 5. Lead topological Up Next step.
	const unitIds = new Set(units.map((u) => u.id));
	for (const id of upNextUnitIds) {
		if (unitIds.has(id)) return id;
	}

	// 6. Out-of-order fallback (`in_progress`, then `partial`, then `explored`).
	const fallbackInProgress = sorted.find((u) => u.status === "in_progress");
	if (fallbackInProgress) return fallbackInProgress.id;
	const fallbackPartial = sorted.find((u) => u.status === "partial");
	if (fallbackPartial) return fallbackPartial.id;
	const fallbackExplored = sorted.find((u) => u.status === "explored");
	if (fallbackExplored) return fallbackExplored.id;
	return null;
}

/**
 * Compute pure O(V+E) ego-graph lineage for a hovered, focused, or selected step:
 *  - `directPrereqIds`: immediate prerequisites (`Builds on`)
 *  - `directUnlockIds`: immediate dependents (`Unlocks`)
 *  - `ancestorIds`: transitive upstream prerequisites beyond 1 hop
 */
export function computeStepLineage(
	focusedUnitId: string | null,
	units: readonly CurriculumUnit[],
): StepLineage | null {
	if (!focusedUnitId) return null;
	const byId = new Map(units.map((u) => [u.id, u]));
	const focused = byId.get(focusedUnitId);
	if (!focused) return null;

	const directPrereqIds = new Set<string>();
	for (const pid of focused.prereqIds) {
		if (byId.has(pid)) directPrereqIds.add(pid);
	}

	const directUnlockIds = new Set<string>();
	for (const u of units) {
		if (u.id !== focusedUnitId && u.prereqIds.includes(focusedUnitId)) {
			directUnlockIds.add(u.id);
		}
	}

	const ancestorIds = new Set<string>();
	const stack = [...directPrereqIds];
	while (stack.length > 0) {
		const id = stack.pop()!;
		const node = byId.get(id);
		if (!node) continue;
		for (const pid of node.prereqIds) {
			if (pid !== focusedUnitId && !directPrereqIds.has(pid) && !ancestorIds.has(pid) && byId.has(pid)) {
				ancestorIds.add(pid);
				stack.push(pid);
			}
		}
	}

	return { focusedId: focusedUnitId, directPrereqIds, directUnlockIds, ancestorIds };
}

/**
 * Pure topological transitive reduction of prerequisite edges: removes visually
 * redundant shortcut edges (`A -> C` when a directed path `A -> ... -> C` of length >= 2
 * already exists) while leaving persisted `prereqIds` completely untouched.
 */
export function computeTransitiveReduction(
	units: readonly Pick<CurriculumUnit, "id" | "prereqIds">[],
): Map<string, readonly string[]> {
	const byId = new Map(units.map((u) => [u.id, u]));
	const reachCache = new Map<string, Set<string>>();

	const ancestorsOf = (id: string, visiting = new Set<string>()): Set<string> => {
		const cached = reachCache.get(id);
		if (cached) return cached;
		const out = new Set<string>();
		if (visiting.has(id)) return out;
		visiting.add(id);
		const u = byId.get(id);
		if (u) {
			for (const pid of u.prereqIds) {
				if (!byId.has(pid)) continue;
				out.add(pid);
				for (const anc of ancestorsOf(pid, visiting)) out.add(anc);
			}
		}
		visiting.delete(id);
		reachCache.set(id, out);
		return out;
	};

	const reduced = new Map<string, readonly string[]>();
	for (const u of units) {
		const validPrereqs = u.prereqIds.filter((pid) => byId.has(pid));
		const kept = validPrereqs.filter((pid) =>
			!validPrereqs.some((other) => other !== pid && ancestorsOf(other).has(pid)),
		);
		reduced.set(u.id, kept);
	}
	return reduced;
}

/**
 * Partition one chapter's units into intra-chapter topological tiers (`tier 0` =
 * intra-chapter roots, `tier k = 1 + max(intra-chapter prereq tier)`), sorting
 * each tier by prerequisite barycenter (tie-breaking by `orderIndex`, `slug`).
 */
function planChapterTiers(units: readonly CurriculumUnit[]): CurriculumUnit[][] {
	const localIds = new Set(units.map((u) => u.id));
	const byId = new Map(units.map((u) => [u.id, u]));
	const memo = new Map<string, number>();
	const visiting = new Set<string>();

	const depthOf = (id: string): number => {
		const cached = memo.get(id);
		if (cached !== undefined) return cached;
		if (visiting.has(id)) return 0; // cycle guard
		visiting.add(id);
		const unit = byId.get(id);
		let maxPrereqTier = -1;
		if (unit) {
			for (const pid of unit.prereqIds) {
				if (!localIds.has(pid)) continue;
				const t = depthOf(pid);
				if (t > maxPrereqTier) maxPrereqTier = t;
			}
		}
		visiting.delete(id);
		const tier = maxPrereqTier + 1;
		memo.set(id, tier);
		return tier;
	};

	const rawTiers = new Map<number, CurriculumUnit[]>();
	let maxTier = 0;
	for (const u of units) {
		const t = depthOf(u.id);
		if (t > maxTier) maxTier = t;
		const bucket = rawTiers.get(t) ?? [];
		bucket.push(u);
		rawTiers.set(t, bucket);
	}

	const slotById = new Map<string, number>();
	const tiers: CurriculumUnit[][] = [];
	for (let t = 0; t <= maxTier; t++) {
		const bucket = rawTiers.get(t) ?? [];
		if (bucket.length === 0) continue;
		bucket.sort((a, b) => {
			if (t > 0) {
				const aSlots = a.prereqIds
					.map((pid) => slotById.get(pid))
					.filter((v): v is number => v !== undefined);
				const bSlots = b.prereqIds
					.map((pid) => slotById.get(pid))
					.filter((v): v is number => v !== undefined);
				const aAvg = aSlots.length > 0 ? aSlots.reduce((s, v) => s + v, 0) / aSlots.length : Number.POSITIVE_INFINITY;
				const bAvg = bSlots.length > 0 ? bSlots.reduce((s, v) => s + v, 0) / bSlots.length : Number.POSITIVE_INFINITY;
				if (Math.abs(aAvg - bAvg) > 0.001) return aAvg - bAvg;
			}
			return a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug);
		});
		bucket.forEach((u, idx) => slotById.set(u.id, idx));
		tiers.push(bucket);
	}
	return tiers;
}

export function computeCurriculumFolioLayout(input: {
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	upNextUnitIds?: readonly string[];
	spacedRevisitsEnabled?: boolean;
	nowMs?: number;
	patchTags?: ReadonlyMap<string, AtlasPatchTag>;
}): CurriculumFolioLayout {
	const {
		milestones,
		units,
		upNextUnitIds = [],
		spacedRevisitsEnabled = false,
		nowMs = Date.now(),
		patchTags,
	} = input;

	if (units.length === 0) {
		return { chapters: [], steps: [], primaryFocusUnitId: null };
	}

	const validIds = new Set(units.map((u) => u.id));
	const unlocksById = new Map<string, string[]>();
	for (const u of units) unlocksById.set(u.id, []);
	for (const u of units) {
		for (const pid of u.prereqIds) {
			if (validIds.has(pid)) unlocksById.get(pid)!.push(u.id);
		}
	}

	const upNextSet = new Set(upNextUnitIds);
	const primaryFocusUnitId = pickPrimaryFocusUnitId({
		units,
		upNextUnitIds,
		spacedRevisitsEnabled,
		nowMs,
	});

	const groups = groupUnitsByMilestone(milestones, units);
	const chapters: FolioChapter[] = [];
	const allSteps: FolioStepItem[] = [];

	groups.forEach((group, chapterIdx) => {
		const rawTiers = planChapterTiers(group.units);
		let completedCount = 0;
		let exploredCount = 0;
		let trackableCount = 0;
		let hasActiveFrontier = false;
		let hasDueRevisit = false;
		let patchHasChanges = false;

		const tiers: FolioTier[] = rawTiers.map((tierUnits, tierIdx) => {
			const tierSteps: FolioStepItem[] = tierUnits.map((unit) => {
				if (unit.status !== "bypassed") {
					trackableCount++;
					if (isUnitCompletedStatus(unit.status)) completedCount++;
					else if (unit.status === "explored") exploredCount++;
				}
				if (
					unit.id === primaryFocusUnitId ||
					upNextSet.has(unit.id) ||
					unit.status === "in_progress" ||
					unit.status === "partial"
				) {
					hasActiveFrontier = true;
				}
				if (isUnitRevisitDue(unit, spacedRevisitsEnabled, nowMs)) {
					hasDueRevisit = true;
				}
				const patchTag = patchTags?.get(unit.slug) ?? "unchanged";
				if (patchTag !== "unchanged") patchHasChanges = true;

				const item: FolioStepItem = {
					unit,
					chapterId: group.id,
					chapterIndex: chapterIdx,
					tierIndex: tierIdx,
					patchTag,
					directPrereqIds: unit.prereqIds.filter((pid) => validIds.has(pid)),
					directUnlockIds: unlocksById.get(unit.id) ?? [],
				};
				allSteps.push(item);
				return item;
			});

			return {
				tierIndex: tierIdx,
				steps: tierSteps,
				isParallel: tierSteps.length >= 2,
			};
		});

		chapters.push({
			id: group.id,
			title: group.title,
			...(group.summary ? { summary: group.summary } : {}),
			index: chapterIdx,
			roman: chapterRoman(chapterIdx),
			tiers,
			unitIds: group.units.map((u) => u.id),
			completedCount,
			exploredCount,
			totalCount: trackableCount || group.units.length,
			allCompleted: trackableCount > 0 && completedCount === trackableCount,
			hasActiveFrontier,
			hasDueRevisit,
			patchHasChanges,
		});
	});

	return {
		chapters,
		steps: allSteps,
		primaryFocusUnitId,
	};
}

export interface UnitDisplayCoord {
	readonly unitId: string;
	readonly slug: string;
	readonly chapterIndex: number;
	readonly chapterNumber: number;
	readonly chapterRoman: string;
	readonly chapterId: string;
	readonly chapterTitle: string;
	readonly stepInChapter: number;
	readonly stepCode: string;
	readonly romanCode: string;
	readonly globalIndex: number;
}

export type UnitRefResolution =
	| { readonly ok: true; readonly unit: CurriculumUnit; readonly coord: UnitDisplayCoord }
	| {
			readonly ok: false;
			readonly reason: "not_found" | "ambiguous";
			readonly candidates: readonly { readonly unit: CurriculumUnit; readonly coord: UnitDisplayCoord }[];
	  };

/**
 * Single source of truth for UI chapter.step coordinates (`"3.1"` / `"III.1"`):
 * traverses `computeCurriculumFolioLayout({ milestones, units }).chapters` and
 * flattens each chapter's `tiers[].steps` in display order so Study Folio, List,
 * context builders, `curriculum-delta`, and `curriculum_inspect` always agree.
 */
export function computeUnitDisplayCoords(
	milestones: readonly CurriculumMilestone[],
	units: readonly CurriculumUnit[],
): ReadonlyMap<string, UnitDisplayCoord> {
	const layout = computeCurriculumFolioLayout({ milestones, units });
	const out = new Map<string, UnitDisplayCoord>();
	let globalIndex = 0;

	for (const chapter of layout.chapters) {
		let stepInChapter = 0;
		const chapterNumber = chapter.index + 1;
		for (const tier of chapter.tiers) {
			for (const step of tier.steps) {
				stepInChapter++;
				globalIndex++;
				out.set(step.unit.id, {
					unitId: step.unit.id,
					slug: step.unit.slug,
					chapterIndex: chapter.index,
					chapterNumber,
					chapterRoman: chapter.roman,
					chapterId: chapter.id,
					chapterTitle: chapter.title,
					stepInChapter,
					stepCode: `${chapterNumber}.${stepInChapter}`,
					romanCode: `${chapter.roman}.${stepInChapter}`,
					globalIndex,
				});
			}
		}
	}
	return out;
}

function normalizeNumericStepCode(raw: string): string | null {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/^(?:chapter|ch\.?)\s*(\d+)\s*(?:[.,:\-/]|\s+step|\s+unit|\s+)\s*(\d+)$/i, "$1.$2")
		.replace(/^(?:step|unit|#)\s*/i, "")
		.replace(/[-:]/g, ".")
		.replace(/\s+/g, "");
	const match = /^0*(\d+)\.0*(\d+)$/.exec(cleaned);
	if (!match) return null;
	return `${Number(match[1])}.${Number(match[2])}`;
}

function normalizeRomanStepCode(raw: string): string | null {
	const cleaned = raw
		.trim()
		.replace(/^(?:chapter|ch\.?)\s*([ivxlcdm]+)\s*(?:[.,:\-/]|\s+step|\s+unit|\s+)\s*(\d+)$/i, "$1.$2")
		.replace(/^(?:step|unit|#)\s*/i, "")
		.replace(/[-:]/g, ".")
		.replace(/\s+/g, "");
	const match = /^([ivxlcdm]+)\.0*(\d+)$/i.exec(cleaned);
	if (!match) return null;
	return `${match[1]!.toUpperCase()}.${Number(match[2])}`;
}

/**
 * Resolve any human or machine unit reference (`"3.1"`, `"III.1"`, `"newtons-laws"`,
 * `unitId`, exact title, or unique title substring) deterministically against the
 * Study Folio's canonical coordinate map.
 */
export function resolveUnitReference(
	ref: string,
	milestones: readonly CurriculumMilestone[],
	units: readonly CurriculumUnit[],
): UnitRefResolution {
	const trimmed = ref.trim();
	if (!trimmed || units.length === 0) {
		return { ok: false, reason: "not_found", candidates: [] };
	}

	const coords = computeUnitDisplayCoords(milestones, units);
	const pairs = units
		.map((unit) => {
			const coord = coords.get(unit.id);
			return coord ? { unit, coord } : null;
		})
		.filter((entry): entry is { unit: CurriculumUnit; coord: UnitDisplayCoord } => entry !== null);

	// 1. Exact unit ID or normalized slug
	const normSlug = normalizeUnitSlug(trimmed);
	const lower = trimmed.toLowerCase();
	const exactIdOrSlug = pairs.find(
		(p) => p.unit.id === trimmed || p.unit.slug.toLowerCase() === lower || (normSlug && p.unit.slug === normSlug),
	);
	if (exactIdOrSlug) return { ok: true, ...exactIdOrSlug };

	// 2. Numeric UI step code ("3.1", "step 3.1", "unit 3.1", "#3.1", "chapter 3 step 1")
	const numCode = normalizeNumericStepCode(trimmed);
	if (numCode) {
		const byNum = pairs.find((p) => p.coord.stepCode === numCode);
		if (byNum) return { ok: true, ...byNum };
	}

	// 3. Roman UI step code ("III.1", "III-1", "chapter III step 1")
	const romanCode = normalizeRomanStepCode(trimmed);
	if (romanCode) {
		const byRoman = pairs.find((p) => p.coord.romanCode.toUpperCase() === romanCode);
		if (byRoman) return { ok: true, ...byRoman };
	}

	// 4. Case-insensitive exact title match
	const exactTitle = pairs.find((p) => p.unit.title.trim().toLowerCase() === lower);
	if (exactTitle) return { ok: true, ...exactTitle };

	// 5. Case-insensitive substring match on title or slug
	const substringMatches = pairs.filter(
		(p) => p.unit.title.toLowerCase().includes(lower) || p.unit.slug.toLowerCase().includes(lower),
	);
	if (substringMatches.length === 1) {
		return { ok: true, ...substringMatches[0]! };
	}
	if (substringMatches.length > 1) {
		return { ok: false, reason: "ambiguous", candidates: substringMatches };
	}

	return { ok: false, reason: "not_found", candidates: [] };
}

/**
 * Compute human-readable step title diffs for the staged patch banner's
 * expandable `See changes` disclosure.
 */
export function describePatchChanges(
	curriculumId: string,
	milestones: readonly CurriculumMilestone[],
	units: readonly CurriculumUnit[],
	pendingPatch: CurriculumPendingPatch,
): PatchHumanSummary {
	const sim = simulateCurriculumPatch({
		curriculumId,
		milestones,
		units,
		operations: pendingPatch.operations,
		nowIso: pendingPatch.proposedAt,
		createUnitId: (slug) => `ghost_${slug}`,
		createObjectiveId: (slug, idx) => `ghost_obj_${slug}_${idx}`,
	});
	const beforeBySlug = new Map(units.map((u) => [u.slug, u]));
	const afterBySlug = new Map(sim.units.map((u) => [u.slug, u]));

	const added = pendingPatch.diffPreview.addedUnitSlugs.map(
		(slug) => afterBySlug.get(slug)?.title ?? slug,
	);
	const updated = pendingPatch.diffPreview.updatedUnitSlugs.map(
		(slug) => afterBySlug.get(slug)?.title ?? beforeBySlug.get(slug)?.title ?? slug,
	);
	const removed = pendingPatch.diffPreview.removedUnitSlugs.map(
		(slug) => beforeBySlug.get(slug)?.title ?? slug,
	);
	return {
		added,
		updated,
		removed,
		edgesChanged: pendingPatch.diffPreview.edgesChanged,
	};
}

/**
 * Compute the live Study Folio Ghost Patch layout for a pending patch:
 *  - Added steps appear in their destination Chapter & Tier tagged `"added"`.
 *  - Updated steps show their post-patch titles/goals tagged `"updated"`.
 *  - Removed steps stay visible in their original Chapter tagged `"removed"`.
 */
export function computeCurriculumFolioWithPatch(input: {
	curriculumId: string;
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	pendingPatch: CurriculumPendingPatch;
	upNextUnitIds?: readonly string[];
	spacedRevisitsEnabled?: boolean;
	nowMs?: number;
}): CurriculumFolioLayout {
	const {
		curriculumId,
		milestones,
		units,
		pendingPatch,
		upNextUnitIds = [],
		spacedRevisitsEnabled = false,
		nowMs = Date.now(),
	} = input;

	const sim = simulateCurriculumPatch({
		curriculumId,
		milestones,
		units,
		operations: pendingPatch.operations,
		nowIso: pendingPatch.proposedAt,
		createUnitId: (slug) => `ghost_${slug}`,
		createObjectiveId: (slug, idx) => `ghost_obj_${slug}_${idx}`,
	});
	if (!sim.ok) {
		return computeCurriculumFolioLayout({
			milestones,
			units,
			upNextUnitIds,
			spacedRevisitsEnabled,
			nowMs,
		});
	}

	const patchTags = new Map<string, AtlasPatchTag>();
	for (const slug of sim.diffPreview.addedUnitSlugs) patchTags.set(slug, "added");
	for (const slug of sim.diffPreview.updatedUnitSlugs) patchTags.set(slug, "updated");
	for (const slug of sim.diffPreview.removedUnitSlugs) patchTags.set(slug, "removed");

	const mergedMilestones = new Map<string, CurriculumMilestone>(sim.milestones.map((m) => [m.id, m]));
	for (const m of milestones) {
		if (!mergedMilestones.has(m.id)) mergedMilestones.set(m.id, m);
	}

	const removedSet = new Set(sim.diffPreview.removedUnitSlugs);
	const removedUnits = units.filter((u) => removedSet.has(u.slug));
	const combinedUnits: CurriculumUnit[] = [...sim.units, ...removedUnits];

	return computeCurriculumFolioLayout({
		milestones: [...mergedMilestones.values()].sort((a, b) => a.orderIndex - b.orderIndex),
		units: combinedUnits,
		upNextUnitIds,
		spacedRevisitsEnabled,
		nowMs,
		patchTags,
	});
}
