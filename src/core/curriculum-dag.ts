/**
 * Pure Curriculum DAG validation, topological ordering, up-next frontier,
 * objective-driven partial status derivation, staged patch simulation, and
 * milestone grouping (`Stage B-1`). Zero Node/IO imports.
 */
import type {
	CurriculumMilestone,
	CurriculumObjective,
	CurriculumObjectiveEditOp,
	CurriculumPatchDiffPreview,
	CurriculumPatchOp,
	CurriculumUnit,
	CurriculumUnitDiagnosticState,
	UnitStatus,
} from "./contracts/curriculum.ts";

export interface DagUnitInput {
	readonly id: string;
	readonly slug: string;
	readonly prereqIds: readonly string[];
}

export interface DagValidationResult {
	readonly ok: boolean;
	readonly errors: readonly string[];
	/** Topologically sorted unit IDs (prerequisites before dependents) when `ok === true`. */
	readonly topoOrder: readonly string[];
	/** Slugs participating in a dependency cycle when a cycle is detected. */
	readonly cycleSlugs: readonly string[];
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function normalizeUnitSlug(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
}

export function isValidUnitSlug(slug: string): boolean {
	return slug.length > 0 && slug.length <= 64 && SLUG_RE.test(slug);
}

/**
 * Validate a curriculum's unit dependency graph using Kahn's algorithm:
 *  - Rejects empty/invalid slugs and duplicate slugs.
 *  - Rejects self-loops (`u.id === prereqId`).
 *  - Rejects dangling prerequisite references.
 *  - Detects cycles via Kahn's topological sort and names exact cycle slugs.
 */
export function validateCurriculumDag(units: readonly DagUnitInput[]): DagValidationResult {
	const errors: string[] = [];
	const byId = new Map<string, DagUnitInput>();
	const seenSlugs = new Set<string>();

	for (const unit of units) {
		const slug = unit.slug.trim();
		if (!slug) {
			errors.push(`Unit "${unit.id}" has an empty slug.`);
		} else if (!isValidUnitSlug(slug)) {
			errors.push(`Unit slug "${slug}" must be lowercase kebab-case (a-z, 0-9, hyphens).`);
		} else if (seenSlugs.has(slug)) {
			errors.push(`Duplicate unit slug "${slug}".`);
		} else {
			seenSlugs.add(slug);
		}
		if (byId.has(unit.id)) {
			errors.push(`Duplicate unit id "${unit.id}".`);
		} else {
			byId.set(unit.id, unit);
		}
	}

	const inDegree = new Map<string, number>();
	const dependents = new Map<string, string[]>();
	for (const unit of units) {
		inDegree.set(unit.id, 0);
		dependents.set(unit.id, []);
	}

	for (const unit of units) {
		const seenPrereqs = new Set<string>();
		for (const prereqId of unit.prereqIds) {
			if (prereqId === unit.id) {
				errors.push(`Unit "${unit.slug || unit.id}" cannot depend on itself.`);
				continue;
			}
			if (!byId.has(prereqId)) {
				errors.push(`Unit "${unit.slug || unit.id}" references unknown prerequisite "${prereqId}".`);
				continue;
			}
			if (seenPrereqs.has(prereqId)) continue;
			seenPrereqs.add(prereqId);
			dependents.get(prereqId)!.push(unit.id);
			inDegree.set(unit.id, (inDegree.get(unit.id) ?? 0) + 1);
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors, topoOrder: [], cycleSlugs: [] };
	}

	const queue: string[] = [];
	for (const unit of units) {
		if ((inDegree.get(unit.id) ?? 0) === 0) queue.push(unit.id);
	}

	const topoOrder: string[] = [];
	let head = 0;
	while (head < queue.length) {
		const id = queue[head++]!;
		topoOrder.push(id);
		for (const nextId of dependents.get(id) ?? []) {
			const remaining = (inDegree.get(nextId) ?? 1) - 1;
			inDegree.set(nextId, remaining);
			if (remaining === 0) queue.push(nextId);
		}
	}

	if (topoOrder.length !== units.length) {
		const visited = new Set(topoOrder);
		const cycleSlugs = units
			.filter((u) => !visited.has(u.id))
			.map((u) => u.slug || u.id);
		errors.push(`Prerequisite cycle detected involving: ${cycleSlugs.join(", ")}.`);
		return { ok: false, errors, topoOrder: [], cycleSlugs };
	}

	return { ok: true, errors: [], topoOrder, cycleSlugs: [] };
}

const PREREQ_SATISFYING_STATUSES: ReadonlySet<UnitStatus> = new Set([
	"explored",
	"solid",
	"skipped_verified",
	"bypassed",
]);

const UP_NEXT_CANDIDATE_STATUSES: ReadonlySet<UnitStatus> = new Set([
	"not_started",
	"partial",
	"in_progress",
]);

export function isUnitCompletedStatus(status: UnitStatus): boolean {
	return status === "solid" || status === "skipped_verified";
}

export function isPrereqSatisfiedStatus(status: UnitStatus): boolean {
	return PREREQ_SATISFYING_STATUSES.has(status);
}

/**
 * Compute the "Up Next" frontier: units in `not_started | partial | in_progress`
 * whose every direct prerequisite has reached `explored | solid | skipped_verified | bypassed`.
 * Ordered by `orderIndex ASC` (stable tie-break by slug).
 */
export function computeUpNextUnitIds(units: readonly CurriculumUnit[]): string[] {
	const statusById = new Map<string, UnitStatus>(units.map((u) => [u.id, u.status]));
	return [...units]
		.sort((a, b) => a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug))
		.filter((u) => {
			if (!UP_NEXT_CANDIDATE_STATUSES.has(u.status)) return false;
			return u.prereqIds.every((pid) => {
				const st = statusById.get(pid);
				return st !== undefined && PREREQ_SATISFYING_STATUSES.has(st);
			});
		})
		.map((u) => u.id);
}

/**
 * Derive partial mastery truthfully from objective statuses without silently
 * downgrading verified `solid`, `skipped_verified`, or explicit `bypassed` units.
 */
export function derivePartialStatus(
	currentStatus: UnitStatus,
	objectives: readonly CurriculumObjective[],
): UnitStatus {
	if (objectives.length === 0) return currentStatus;
	let demonstrated = 0;
	for (const obj of objectives) {
		if (obj.status === "demonstrated") demonstrated++;
	}
	if (
		demonstrated > 0 &&
		demonstrated < objectives.length &&
		(currentStatus === "not_started" || currentStatus === "in_progress")
	) {
		return "partial";
	}
	return currentStatus;
}

const OBJECTIVE_STOP_WORDS = new Set([
	"a", "an", "the", "of", "to", "in", "on", "for", "from", "with", "and", "or", "by", "at", "is", "are", "be",
]);
const OBJECTIVE_JACCARD_RESCUE_THRESHOLD = 0.65;
const EXPLICIT_OBJ_TAG_RE = /^\[([A-Za-z0-9_-]{2,120})\]\s*(.+)$/;

function normalizeObjectiveKey(text: string): string {
	return text.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.,;:!?]+$/, "");
}

function objectiveContentTokens(text: string): Set<string> {
	const raw = text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
	const content = raw.filter((t) => !OBJECTIVE_STOP_WORDS.has(t));
	return new Set(content.length > 0 ? content : raw);
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	let intersection = 0;
	for (const tok of a) {
		if (b.has(tok)) intersection++;
	}
	const union = a.size + b.size - intersection;
	return union > 0 ? intersection / union : 0;
}

function mintUniqueObjectiveId(
	slug: string,
	seedIdx: number,
	usedIds: Set<string>,
	createObjectiveId: (slug: string, index: number) => string,
): string {
	let idx = seedIdx;
	while (true) {
		const candidate = createObjectiveId(slug, idx);
		if (!usedIds.has(candidate)) {
			usedIds.add(candidate);
			return candidate;
		}
		idx++;
	}
}

function reconcileLegacyObjectivesList(params: {
	slug: string;
	existing: readonly CurriculumObjective[];
	incomingTexts: readonly string[];
	createObjectiveId: (slug: string, index: number) => string;
}): CurriculumObjective[] {
	const { slug, existing, incomingTexts, createObjectiveId } = params;
	const existingById = new Map(existing.map((o, idx) => [o.id, idx]));
	const matchedOldForNew = new Map<number, number>(); // newIdx -> oldIdx
	const usedOld = new Set<number>();

	// Strip optional leading `[obj_...]` tag when explicitly provided, and run Pass 1 exact/normalized matches.
	const cleanedTexts = incomingTexts.map((raw) => raw.trim());
	const parsedIncoming = cleanedTexts.map((raw) => {
		const m = EXPLICIT_OBJ_TAG_RE.exec(raw);
		if (m && existingById.has(m[1]!)) {
			return { explicitId: m[1]!, text: m[2]!.trim() };
		}
		return { explicitId: null as string | null, text: raw };
	});

	// Pass 1a: explicit `[obj_id]` prefix match
	parsedIncoming.forEach((item, newIdx) => {
		if (!item.explicitId) return;
		const oldIdx = existingById.get(item.explicitId);
		if (oldIdx !== undefined && !usedOld.has(oldIdx)) {
			matchedOldForNew.set(newIdx, oldIdx);
			usedOld.add(oldIdx);
		}
	});

	// Pass 1b: normalized text match (case-insensitive, collapsed whitespace, stripped trailing punctuation)
	const oldByNorm = new Map<string, number[]>();
	existing.forEach((o, oldIdx) => {
		if (usedOld.has(oldIdx)) return;
		const key = normalizeObjectiveKey(o.text);
		const bucket = oldByNorm.get(key) ?? [];
		bucket.push(oldIdx);
		oldByNorm.set(key, bucket);
	});
	parsedIncoming.forEach((item, newIdx) => {
		if (matchedOldForNew.has(newIdx)) return;
		const key = normalizeObjectiveKey(item.text);
		const bucket = oldByNorm.get(key);
		if (!bucket) return;
		const nextOld = bucket.find((idx) => !usedOld.has(idx));
		if (nextOld !== undefined) {
			matchedOldForNew.set(newIdx, nextOld);
			usedOld.add(nextOld);
		}
	});

	// Pass 2: conservative 1-to-1 mutual-best token Jaccard rescue (>= 0.65)
	const unmatchedNew = parsedIncoming
		.map((item, idx) => ({ idx, tokens: objectiveContentTokens(item.text) }))
		.filter((entry) => !matchedOldForNew.has(entry.idx));
	const unmatchedOld = existing
		.map((obj, idx) => ({ idx, tokens: objectiveContentTokens(obj.text) }))
		.filter((entry) => !usedOld.has(entry.idx));

	if (unmatchedNew.length > 0 && unmatchedOld.length > 0) {
		const scores: Array<{ newIdx: number; oldIdx: number; score: number }> = [];
		const bestForNew = new Map<number, { score: number; count: number }>();
		const bestForOld = new Map<number, { score: number; count: number }>();

		for (const nEntry of unmatchedNew) {
			for (const oEntry of unmatchedOld) {
				const score = jaccardSimilarity(nEntry.tokens, oEntry.tokens);
				if (score < OBJECTIVE_JACCARD_RESCUE_THRESHOLD) continue;
				scores.push({ newIdx: nEntry.idx, oldIdx: oEntry.idx, score });

				const curN = bestForNew.get(nEntry.idx);
				if (!curN || score > curN.score + 1e-9) bestForNew.set(nEntry.idx, { score, count: 1 });
				else if (Math.abs(score - curN.score) <= 1e-9) curN.count++;

				const curO = bestForOld.get(oEntry.idx);
				if (!curO || score > curO.score + 1e-9) bestForOld.set(oEntry.idx, { score, count: 1 });
				else if (Math.abs(score - curO.score) <= 1e-9) curO.count++;
			}
		}

		scores.sort((a, b) => b.score - a.score || a.newIdx - b.newIdx || a.oldIdx - b.oldIdx);
		for (const pair of scores) {
			if (matchedOldForNew.has(pair.newIdx) || usedOld.has(pair.oldIdx)) continue;
			const bn = bestForNew.get(pair.newIdx);
			const bo = bestForOld.get(pair.oldIdx);
			if (!bn || !bo || bn.count > 1 || bo.count > 1) continue;
			if (Math.abs(pair.score - bn.score) > 1e-9 || Math.abs(pair.score - bo.score) > 1e-9) continue;
			matchedOldForNew.set(pair.newIdx, pair.oldIdx);
			usedOld.add(pair.oldIdx);
		}
	}

	const usedIds = new Set<string>();
	for (const oldIdx of matchedOldForNew.values()) {
		usedIds.add(existing[oldIdx]!.id);
	}

	return parsedIncoming.map((item, newIdx) => {
		const matchedOld = matchedOldForNew.get(newIdx);
		if (matchedOld !== undefined) {
			const prev = existing[matchedOld]!;
			return { ...prev, text: item.text };
		}
		return {
			id: mintUniqueObjectiveId(slug, newIdx, usedIds, createObjectiveId),
			text: item.text,
			status: "unassessed" as const,
		};
	});
}

function applyObjectiveEdits(params: {
	slug: string;
	existing: readonly CurriculumObjective[];
	edits: readonly CurriculumObjectiveEditOp[];
	createObjectiveId: (slug: string, index: number) => string;
}): { objectives: CurriculumObjective[]; errors: string[] } {
	const { slug, existing, edits, createObjectiveId } = params;
	const list: CurriculumObjective[] = existing.map((o) => ({
		...o,
		...(o.evidenceRefs ? { evidenceRefs: [...o.evidenceRefs] } : {}),
	}));
	const usedIds = new Set(list.map((o) => o.id));
	const errors: string[] = [];

	for (const edit of edits) {
		if (edit.action === "reword") {
			const oid = edit.objectiveId?.trim();
			const text = edit.text?.trim();
			if (!oid) {
				errors.push(`Unit "${slug}" objectiveEdits 'reword' requires objectiveId.`);
				continue;
			}
			if (!text) {
				errors.push(`Unit "${slug}" objectiveEdits 'reword' for "${oid}" requires non-empty text.`);
				continue;
			}
			const idx = list.findIndex((o) => o.id === oid);
			if (idx === -1) {
				errors.push(`Unit "${slug}" objectiveEdits 'reword' references unknown objectiveId "${oid}".`);
				continue;
			}
			list[idx] = { ...list[idx]!, text };
		} else if (edit.action === "add") {
			const text = edit.text?.trim();
			if (!text) {
				errors.push(`Unit "${slug}" objectiveEdits 'add' requires non-empty text.`);
				continue;
			}
			const id = mintUniqueObjectiveId(slug, list.length, usedIds, createObjectiveId);
			list.push({ id, text, status: "unassessed" });
		} else if (edit.action === "remove") {
			const oid = edit.objectiveId?.trim();
			if (!oid) {
				errors.push(`Unit "${slug}" objectiveEdits 'remove' requires objectiveId.`);
				continue;
			}
			const idx = list.findIndex((o) => o.id === oid);
			if (idx === -1) {
				errors.push(`Unit "${slug}" objectiveEdits 'remove' references unknown objectiveId "${oid}".`);
				continue;
			}
			list.splice(idx, 1);
		}
	}

	if (list.length === 0) {
		errors.push(`Unit "${slug}" must retain at least one objective.`);
	}
	return { objectives: list, errors };
}

function pruneDiagnosticWeakObjectiveIds(
	state: CurriculumUnitDiagnosticState | undefined,
	survivingObjectiveIds: ReadonlySet<string>,
): CurriculumUnitDiagnosticState | undefined {
	if (!state) return undefined;
	if (!state.weakObjectiveIds || state.weakObjectiveIds.length === 0) return state;
	const filtered = state.weakObjectiveIds.filter((id) => survivingObjectiveIds.has(id));
	if (filtered.length === state.weakObjectiveIds.length) return state;
	const { weakObjectiveIds: _dropped, ...rest } = state;
	return filtered.length > 0 ? { ...rest, weakObjectiveIds: filtered } : Object.keys(rest).length > 0 ? rest : undefined;
}

export interface SimulatedPatchResult {
	readonly ok: boolean;
	readonly errors: readonly string[];
	readonly milestones: readonly CurriculumMilestone[];
	readonly units: readonly CurriculumUnit[];
	readonly diffPreview: CurriculumPatchDiffPreview;
}

/**
 * Simulate applying a list of `CurriculumPatchOp`s onto an immutable snapshot
 * of milestones + units, enforcing Kahn's acyclicity, preventing orphaned
 * downstream dependents on `remove_unit`, preserving learner mastery on
 * untouched units (and reworded objectives), honestly demoting `solid` units
 * when new unassessed objectives are added, union-merging `skyNodeIds`, and
 * computing a deterministic `diffPreview`.
 */
export function simulateCurriculumPatch(params: {
	curriculumId: string;
	milestones: readonly CurriculumMilestone[];
	units: readonly CurriculumUnit[];
	operations: readonly CurriculumPatchOp[];
	nowIso: string;
	createUnitId: (slug: string) => string;
	createObjectiveId: (slug: string, index: number) => string;
}): SimulatedPatchResult {
	const { curriculumId, operations, nowIso, createUnitId, createObjectiveId } = params;
	if (operations.length === 0) {
		return {
			ok: false,
			errors: ["Patch must include at least one operation."],
			milestones: params.milestones,
			units: params.units,
			diffPreview: { addedUnitSlugs: [], updatedUnitSlugs: [], removedUnitSlugs: [], edgesChanged: false },
		};
	}

	const milestones = new Map<string, CurriculumMilestone>(
		params.milestones.map((m) => [m.id, { ...m }]),
	);
	const unitsBySlug = new Map<string, CurriculumUnit>(
		params.units.map((u) => [
			u.slug,
			{
				...u,
				prereqIds: [...u.prereqIds],
				objectives: u.objectives.map((o) => ({ ...o, ...(o.evidenceRefs ? { evidenceRefs: [...o.evidenceRefs] } : {}) })),
				skyNodeIds: [...u.skyNodeIds],
				...(u.diagnosticState
					? {
							diagnosticState: {
								...u.diagnosticState,
								...(u.diagnosticState.misconceptions ? { misconceptions: [...u.diagnosticState.misconceptions] } : {}),
								...(u.diagnosticState.weakObjectiveIds ? { weakObjectiveIds: [...u.diagnosticState.weakObjectiveIds] } : {}),
							},
						}
					: {}),
			},
		]),
	);

	const errors: string[] = [];
	const addedUnitSlugs = new Set<string>();
	const updatedUnitSlugs = new Set<string>();
	const removedUnitSlugs = new Set<string>();
	const demotedUnitSlugs = new Set<string>();
	let edgesChanged = false;

	const initialSlugs = new Set(params.units.map((u) => u.slug));
	const deferredPrereqs: Array<{ slug: string; prereqSlugs: readonly string[] }> = [];

	for (const op of operations) {
		switch (op.op) {
			case "upsert_milestone": {
				const id = op.id.trim();
				const title = op.title.trim();
				if (!id || !title) {
					errors.push("upsert_milestone requires non-empty id and title.");
					break;
				}
				const existing = milestones.get(id);
				milestones.set(id, {
					id,
					title,
					...(op.summary !== undefined ? { summary: op.summary.trim() } : existing?.summary ? { summary: existing.summary } : {}),
					orderIndex: op.orderIndex ?? existing?.orderIndex ?? milestones.size,
				});
				break;
			}
			case "remove_milestone": {
				const id = op.id.trim();
				if (!milestones.has(id)) {
					errors.push(`Unknown milestone "${id}" in remove_milestone.`);
					break;
				}
				milestones.delete(id);
				for (const [slug, unit] of unitsBySlug) {
					if (unit.milestoneId === id) {
						unitsBySlug.set(slug, { ...unit, milestoneId: null, updatedAt: nowIso });
						updatedUnitSlugs.add(slug);
					}
				}
				break;
			}
			case "add_unit": {
				const slug = normalizeUnitSlug(op.slug);
				const title = op.title.trim();
				if (!isValidUnitSlug(slug)) {
					errors.push(`Invalid unit slug "${op.slug}" in add_unit.`);
					break;
				}
				if (!title) {
					errors.push(`Unit "${slug}" requires a non-empty title.`);
					break;
				}
				if (unitsBySlug.has(slug)) {
					errors.push(`Unit "${slug}" already exists; use update_unit instead of add_unit.`);
					break;
				}
				const rawObjectives = op.objectives.map((t) => t.trim()).filter(Boolean);
				if (rawObjectives.length === 0) {
					errors.push(`Unit "${slug}" must declare at least one verifiable objective.`);
					break;
				}
				const unitId = createUnitId(slug);
				const objectives: CurriculumObjective[] = rawObjectives.map((text, idx) => ({
					id: `obj_${slug}_${idx + 1}`,
					text,
					status: "unassessed",
				}));
				const skyNodeIds = op.skyNodeIds
					? [...new Set(op.skyNodeIds.map((s) => s.trim()).filter(Boolean))]
					: [];
				unitsBySlug.set(slug, {
					id: unitId,
					curriculumId,
					slug,
					title,
					summary: (op.summary ?? "").trim(),
					milestoneId: op.milestoneId ?? null,
					orderIndex: op.orderIndex ?? unitsBySlug.size,
					prereqIds: [],
					objectives,
					status: "not_started",
					skyNodeIds,
					revisitDueAt: null,
					revisitStage: 0,
					revisitFlaggedReason: null,
					learnerNotes: "",
					...(op.sourceAnchors ? { sourceAnchors: op.sourceAnchors } : {}),
					...(op.pedagogicalSpine ? { pedagogicalSpine: op.pedagogicalSpine } : {}),
					createdAt: nowIso,
					updatedAt: nowIso,
				});
				addedUnitSlugs.add(slug);
				removedUnitSlugs.delete(slug);
				if (op.prereqSlugs && op.prereqSlugs.length > 0) {
					deferredPrereqs.push({ slug, prereqSlugs: op.prereqSlugs });
					edgesChanged = true;
				}
				break;
			}
			case "update_unit": {
				const slug = normalizeUnitSlug(op.slug);
				const existing = unitsBySlug.get(slug);
				if (!existing) {
					errors.push(`Unknown unit slug "${op.slug}" in update_unit.`);
					break;
				}
				if (op.objectives !== undefined && op.objectiveEdits !== undefined) {
					errors.push(
						`Unit "${slug}" cannot supply both objectives and objectiveEdits in the same update_unit operation.`,
					);
					break;
				}
				let nextObjectives = existing.objectives;
				if (op.objectiveEdits !== undefined) {
					const edited = applyObjectiveEdits({
						slug,
						existing: existing.objectives,
						edits: op.objectiveEdits,
						createObjectiveId,
					});
					if (edited.errors.length > 0) {
						errors.push(...edited.errors);
						break;
					}
					nextObjectives = edited.objectives;
				} else if (op.objectives !== undefined) {
					const cleaned = op.objectives.map((t) => t.trim()).filter(Boolean);
					if (cleaned.length === 0) {
						errors.push(`Unit "${slug}" objectives cannot be empty.`);
						break;
					}
					nextObjectives = reconcileLegacyObjectivesList({
						slug,
						existing: existing.objectives,
						incomingTexts: cleaned,
						createObjectiveId,
					});
				}

				const survivingObjectiveIds = new Set(nextObjectives.map((o) => o.id));
				const nextDiagnosticState = pruneDiagnosticWeakObjectiveIds(
					existing.diagnosticState,
					survivingObjectiveIds,
				);

				let nextStatus: UnitStatus = existing.status;
				let nextRevisitDueAt = existing.revisitDueAt;
				let nextRevisitStage = existing.revisitStage;
				let nextSkipValidAfterMs = existing.skipValidAfterMs;
				if (
					(existing.status === "solid" || existing.status === "skipped_verified") &&
					nextObjectives.some((o) => o.status !== "demonstrated")
				) {
					nextStatus = nextObjectives.some((o) => o.status === "demonstrated") ? "partial" : "in_progress";
					nextRevisitDueAt = null;
					nextRevisitStage = 0;
					if (existing.status === "skipped_verified") {
						const parsedNow = Date.parse(nowIso);
						nextSkipValidAfterMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
					}
					demotedUnitSlugs.add(slug);
				}

				const nextSkyNodeIds =
					op.skyNodeIds !== undefined
						? [...new Set([...existing.skyNodeIds, ...op.skyNodeIds.map((s) => s.trim()).filter(Boolean)])]
						: existing.skyNodeIds;

				const { diagnosticState: _oldDiag, ...existingWithoutDiag } = existing;
				unitsBySlug.set(slug, {
					...existingWithoutDiag,
					...(op.title !== undefined && op.title.trim() ? { title: op.title.trim() } : {}),
					...(op.summary !== undefined ? { summary: op.summary.trim() } : {}),
					...(op.milestoneId !== undefined ? { milestoneId: op.milestoneId } : {}),
					...(op.sourceAnchors !== undefined ? { sourceAnchors: op.sourceAnchors } : {}),
					...(op.pedagogicalSpine !== undefined ? { pedagogicalSpine: op.pedagogicalSpine } : {}),
					...(nextDiagnosticState ? { diagnosticState: nextDiagnosticState } : {}),
					status: nextStatus,
					revisitDueAt: nextRevisitDueAt,
					revisitStage: nextRevisitStage,
					...(nextSkipValidAfterMs !== undefined ? { skipValidAfterMs: nextSkipValidAfterMs } : {}),
					skyNodeIds: nextSkyNodeIds,
					objectives: nextObjectives,
					updatedAt: nowIso,
				});
				if (!addedUnitSlugs.has(slug)) updatedUnitSlugs.add(slug);
				break;
			}
			case "upsert_unit_problems": {
				const slug = normalizeUnitSlug(op.slug);
				const existing = unitsBySlug.get(slug);
				if (!existing) {
					errors.push(`Unknown unit slug "${op.slug}" in upsert_unit_problems.`);
					break;
				}
				if (!Array.isArray(op.problems) || op.problems.length === 0) {
					errors.push(`upsert_unit_problems for "${slug}" requires at least one problem entry.`);
					break;
				}
				if (op.problems.length > 25) {
					errors.push(`upsert_unit_problems for "${slug}" supports at most 25 problems per unit.`);
					break;
				}
				unitsBySlug.set(slug, { ...existing, updatedAt: nowIso });
				if (!addedUnitSlugs.has(slug)) updatedUnitSlugs.add(slug);
				break;
			}
			case "remove_unit_problems": {
				const slug = normalizeUnitSlug(op.slug);
				const existing = unitsBySlug.get(slug);
				if (!existing) {
					errors.push(`Unknown unit slug "${op.slug}" in remove_unit_problems.`);
					break;
				}
				if (!Array.isArray(op.problemIds) || op.problemIds.length === 0) {
					errors.push(`remove_unit_problems for "${slug}" requires at least one problemId.`);
					break;
				}
				unitsBySlug.set(slug, { ...existing, updatedAt: nowIso });
				if (!addedUnitSlugs.has(slug)) updatedUnitSlugs.add(slug);
				break;
			}
			case "remove_unit": {
				const slug = normalizeUnitSlug(op.slug);
				if (!unitsBySlug.has(slug)) {
					errors.push(`Unknown unit slug "${op.slug}" in remove_unit.`);
					break;
				}
				unitsBySlug.delete(slug);
				addedUnitSlugs.delete(slug);
				updatedUnitSlugs.delete(slug);
				if (initialSlugs.has(slug)) removedUnitSlugs.add(slug);
				edgesChanged = true;
				break;
			}
			case "set_prereqs": {
				const slug = normalizeUnitSlug(op.slug);
				if (!unitsBySlug.has(slug)) {
					errors.push(`Unknown unit slug "${op.slug}" in set_prereqs.`);
					break;
				}
				deferredPrereqs.push({ slug, prereqSlugs: op.prereqSlugs });
				edgesChanged = true;
				if (!addedUnitSlugs.has(slug)) updatedUnitSlugs.add(slug);
				break;
			}
			case "reorder_units": {
				const seen = new Set<string>();
				op.orderedSlugs.forEach((rawSlug, idx) => {
					const slug = normalizeUnitSlug(rawSlug);
					const unit = unitsBySlug.get(slug);
					if (!unit) {
						errors.push(`Unknown unit slug "${rawSlug}" in reorder_units.`);
						return;
					}
					seen.add(slug);
					unitsBySlug.set(slug, { ...unit, orderIndex: idx, updatedAt: nowIso });
				});
				let tail = seen.size;
				for (const [slug, unit] of unitsBySlug) {
					if (!seen.has(slug)) {
						unitsBySlug.set(slug, { ...unit, orderIndex: tail++ });
					}
				}
				break;
			}
		}
	}

	// Resolve deferred prereqSlugs after all adds/removes have run.
	for (const { slug, prereqSlugs } of deferredPrereqs) {
		const unit = unitsBySlug.get(slug);
		if (!unit) continue;
		const resolvedIds: string[] = [];
		for (const rawP of prereqSlugs) {
			const pSlug = normalizeUnitSlug(rawP);
			const target = unitsBySlug.get(pSlug);
			if (!target) {
				errors.push(`Unit "${slug}" lists unknown prerequisite slug "${rawP}".`);
				continue;
			}
			if (!resolvedIds.includes(target.id)) resolvedIds.push(target.id);
		}
		unitsBySlug.set(slug, { ...unit, prereqIds: resolvedIds, updatedAt: nowIso });
	}

	// Validate milestone references.
	for (const unit of unitsBySlug.values()) {
		if (unit.milestoneId !== null && !milestones.has(unit.milestoneId)) {
			errors.push(`Unit "${unit.slug}" references unknown milestone "${unit.milestoneId}".`);
		}
	}

	const nextUnits = [...unitsBySlug.values()].sort(
		(a, b) => a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug),
	);
	if (nextUnits.length === 0) {
		errors.push("A curriculum must retain at least one unit.");
	}

	// Run full Kahn DAG validation (also catches removed units still referenced by downstream units!).
	const dag = validateCurriculumDag(nextUnits);
	if (!dag.ok) errors.push(...dag.errors);

	const nextMilestones = [...milestones.values()].sort((a, b) => a.orderIndex - b.orderIndex);

	return {
		ok: errors.length === 0,
		errors,
		milestones: nextMilestones,
		units: nextUnits,
		diffPreview: {
			addedUnitSlugs: [...addedUnitSlugs],
			updatedUnitSlugs: [...updatedUnitSlugs],
			removedUnitSlugs: [...removedUnitSlugs],
			edgesChanged,
			...(demotedUnitSlugs.size > 0 ? { demotedUnitSlugs: [...demotedUnitSlugs] } : {}),
		},
	};
}

export interface MilestoneUnitGroup {
	readonly id: string;
	readonly title: string;
	readonly summary?: string;
	readonly units: readonly CurriculumUnit[];
}

/** Group units by milestone in order, collecting unassigned units into a trailing group if any. */
export function groupUnitsByMilestone(
	milestones: readonly CurriculumMilestone[],
	units: readonly CurriculumUnit[],
): MilestoneUnitGroup[] {
	const sortedUnits = [...units].sort((a, b) => a.orderIndex - b.orderIndex || a.slug.localeCompare(b.slug));
	const sortedMilestones = [...milestones].sort((a, b) => a.orderIndex - b.orderIndex);
	const byMilestone = new Map<string, CurriculumUnit[]>();
	const ungrouped: CurriculumUnit[] = [];
	const milestoneIds = new Set(sortedMilestones.map((m) => m.id));

	for (const unit of sortedUnits) {
		if (unit.milestoneId && milestoneIds.has(unit.milestoneId)) {
			const list = byMilestone.get(unit.milestoneId) ?? [];
			list.push(unit);
			byMilestone.set(unit.milestoneId, list);
		} else {
			ungrouped.push(unit);
		}
	}

	const groups: MilestoneUnitGroup[] = [];
	for (const m of sortedMilestones) {
		const mUnits = byMilestone.get(m.id) ?? [];
		if (mUnits.length === 0) continue;
		groups.push({
			id: m.id,
			title: m.title,
			...(m.summary ? { summary: m.summary } : {}),
			units: mUnits,
		});
	}
	if (ungrouped.length > 0) {
		groups.push({
			id: "__ungrouped__",
			title: groups.length === 0 ? "Steps" : "Additional steps",
			units: ungrouped,
		});
	}
	return groups;
}
