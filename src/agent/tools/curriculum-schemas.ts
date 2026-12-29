/**
 * Curriculum tool TypeBox schemas, Poka-Yoke `curriculum_patch` boundary validator,
 * citation-wrapper normalization, and `$0` Draft Quality Telemetry (`E-03`, `W-04`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 */
import { Type, type Static } from "typebox";
import { stripSkyCitationWrapper, stripSourceCitationWrapper } from "../../core/chains.ts";
import type { CurriculumPatchOp, CurriculumSnapshot } from "../../core/contracts/curriculum.ts";
import { computeCurriculumFolioLayout } from "../../core/curriculum-layout.ts";

// ─── 0. curriculum_inspect ───────────────────────────────────────────────────

export const curriculumInspectInputSchema = Type.Object({
	scope: Type.Optional(
		Type.Enum(["overview", "unit", "progress", "sources"], {
			description:
				"'overview' (default): metadata, currentRevision, chapters & steps; 'unit': 1-hop step dossier (req: unitRef); 'progress': mastery, gaps & revisits; 'sources': attached materials & index status.",
		}),
	),
	unitRef: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: 120,
			description: "Step number ('3.1', 'III.1'), unit slug, id, or title fragment (req: scope='unit').",
		}),
	),
});

export type CurriculumInspectInput = Static<typeof curriculumInspectInputSchema>;

// ─── 1. Shared compact sub-schemas ───────────────────────────────────────────

const milestoneInputSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 64, description: "Kebab-case chapter/milestone id." }),
	title: Type.String({ minLength: 1, maxLength: 120 }),
	summary: Type.Optional(Type.String({ maxLength: 300 })),
});

const sourceAnchorInputSchema = Type.Object({
	sourceId: Type.String({ minLength: 1 }),
	filePath: Type.Optional(Type.String()),
	sectionId: Type.Optional(Type.String()),
	pageStart: Type.Optional(Type.Integer()),
	pageEnd: Type.Optional(Type.Integer()),
	chunkStart: Type.Optional(Type.Integer()),
	chunkEnd: Type.Optional(Type.Integer()),
	lineStart: Type.Optional(Type.Integer()),
	lineEnd: Type.Optional(Type.Integer()),
	section: Type.Optional(Type.String()),
	kind: Type.Optional(Type.Enum(["exposition", "worked-example", "problem-set", "reference"])),
	note: Type.Optional(Type.String()),
});

const pedagogicalSpineInputSchema = Type.Object({
	authorLens: Type.Optional(Type.String()),
	keyDerivations: Type.Optional(Type.Array(Type.String())),
	commonPitfalls: Type.Optional(Type.Array(Type.String())),
	notationConventions: Type.Optional(Type.String()),
	teachingNotes: Type.Optional(Type.String()),
});

const problemInputSchema = Type.Object({
	id: Type.Optional(Type.String()),
	corpusProblemId: Type.Optional(
		Type.String({ description: "Compiled problem id from read_material(action='problems')." }),
	),
	label: Type.Optional(Type.String()),
	title: Type.Optional(Type.String()),
	statement: Type.Optional(Type.String()),
	kind: Type.Optional(Type.Enum(["problem", "worked-example", "mcq", "exercise", "puzzle"])),
	mode: Type.Optional(Type.Enum(["recall", "discrimination", "composition"])),
	difficulty: Type.Optional(Type.Enum(["warm", "core", "stretch"])),
	usageHint: Type.Optional(Type.Enum(["lesson", "practice", "either"])),
	modelSolution: Type.Optional(Type.String()),
	objectiveIds: Type.Optional(Type.Array(Type.String())),
	objectiveIndices: Type.Optional(
		Type.Array(Type.Integer(), { description: "1-based indices into objectives[]." }),
	),
	sourceAnchor: Type.Optional(sourceAnchorInputSchema),
});

const skyNodeIdsInputSchema = Type.Optional(Type.Array(Type.String()));

const objectiveEditOpSchema = Type.Object({
	action: Type.Enum(["reword", "add", "remove"]),
	objectiveId: Type.Optional(Type.String()),
	text: Type.Optional(Type.String()),
});

// ─── 2. curriculum_propose_draft ─────────────────────────────────────────────

const draftUnitInputSchema = Type.Object({
	slug: Type.String({ minLength: 1 }),
	title: Type.String({ minLength: 1 }),
	summary: Type.Optional(Type.String()),
	milestoneId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	prereqSlugs: Type.Optional(Type.Array(Type.String())),
	objectives: Type.Array(Type.String({ minLength: 3 }), {
		minItems: 1,
		maxItems: 8,
		description: "2-5 verifiable objectives.",
	}),
	skyNodeIds: skyNodeIdsInputSchema,
	sourceAnchors: Type.Optional(Type.Array(sourceAnchorInputSchema)),
	pedagogicalSpine: Type.Optional(pedagogicalSpineInputSchema),
	problems: Type.Optional(Type.Array(problemInputSchema)),
});

export const proposeDraftInputSchema = Type.Object({
	title: Type.String({ minLength: 1 }),
	goal: Type.String({ minLength: 1 }),
	milestones: Type.Optional(Type.Array(milestoneInputSchema)),
	units: Type.Array(draftUnitInputSchema, { minItems: 1, maxItems: 40 }),
	confirmFullReplace: Type.Optional(
		Type.Boolean({
			description: "Required true only when intentionally replacing a 3+ step draft with fewer than half as many steps.",
		}),
	),
});

export type ProposeDraftInput = Static<typeof proposeDraftInputSchema>;

// ─── 3. Flattened curriculum_patch (0 nested anyOf branches; identical wire JSON) ─

export const patchOpSchema = Type.Object({
	op: Type.Enum(
		[
			"add_unit",
			"update_unit",
			"upsert_unit_problems",
			"remove_unit_problems",
			"remove_unit",
			"set_prereqs",
			"reorder_units",
			"upsert_milestone",
			"remove_milestone",
		],
		{
			description:
				"add_unit (slug,title,objectives), update_unit (slug; objectiveEdits OR objectives), upsert_unit_problems (slug,problems), remove_unit_problems (slug,problemIds), remove_unit (slug), set_prereqs (slug,prereqSlugs), reorder_units (orderedSlugs), upsert_milestone (id,title), remove_milestone (id).",
		},
	),
	slug: Type.Optional(Type.String()),
	id: Type.Optional(Type.String()),
	title: Type.Optional(Type.String()),
	summary: Type.Optional(Type.String()),
	milestoneId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
	orderIndex: Type.Optional(Type.Number()),
	prereqSlugs: Type.Optional(Type.Array(Type.String())),
	objectives: Type.Optional(Type.Array(Type.String({ minLength: 3 }), { minItems: 1, maxItems: 8 })),
	objectiveEdits: Type.Optional(Type.Array(objectiveEditOpSchema, { minItems: 1 })),
	skyNodeIds: skyNodeIdsInputSchema,
	sourceAnchors: Type.Optional(Type.Array(sourceAnchorInputSchema)),
	pedagogicalSpine: Type.Optional(pedagogicalSpineInputSchema),
	problems: Type.Optional(Type.Array(problemInputSchema, { minItems: 1 })),
	replaceAll: Type.Optional(Type.Boolean()),
	problemIds: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
	orderedSlugs: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
});

export type PatchOpInput = Static<typeof patchOpSchema>;

export const curriculumPatchInputSchema = Type.Object({
	expectedRevision: Type.Number({ description: "Current structural revision integer." }),
	summary: Type.String({ minLength: 1, maxLength: 300, description: "1-sentence summary for the learner." }),
	operations: Type.Array(patchOpSchema, { minItems: 1, maxItems: 40 }),
});

export type CurriculumPatchInput = Static<typeof curriculumPatchInputSchema>;

// ─── 4. skip_challenge_passed ────────────────────────────────────────────────

export const skipChallengePassedInputSchema = Type.Object({
	unitId: Type.String({ minLength: 1, maxLength: 120, description: "Exact unitId of this sitting." }),
	evidence: Type.Array(
		Type.Object({
			objectiveId: Type.String({ minLength: 1, maxLength: 120 }),
			concludeToolCallId: Type.String({ minLength: 1, maxLength: 120 }),
			note: Type.String({ minLength: 3, maxLength: 400 }),
		}),
		{ minItems: 1, description: "One entry per unverified unit objective." },
	),
});

export type SkipChallengePassedInput = Static<typeof skipChallengePassedInputSchema>;

// ─── 5. Poka-Yoke Per-Op Validator for Flattened curriculum_patch ────────────

const ALLOWED_FIELDS_BY_OP: Readonly<Record<PatchOpInput["op"], ReadonlySet<string>>> = {
	add_unit: new Set([
		"op", "slug", "title", "summary", "milestoneId", "orderIndex", "prereqSlugs",
		"objectives", "skyNodeIds", "sourceAnchors", "pedagogicalSpine", "problems",
	]),
	update_unit: new Set([
		"op", "slug", "title", "summary", "milestoneId", "objectives",
		"objectiveEdits", "skyNodeIds", "sourceAnchors", "pedagogicalSpine",
	]),
	upsert_unit_problems: new Set(["op", "slug", "problems", "replaceAll"]),
	remove_unit_problems: new Set(["op", "slug", "problemIds"]),
	remove_unit: new Set(["op", "slug"]),
	set_prereqs: new Set(["op", "slug", "prereqSlugs"]),
	reorder_units: new Set(["op", "orderedSlugs"]),
	upsert_milestone: new Set(["op", "id", "title", "summary", "orderIndex"]),
	remove_milestone: new Set(["op", "id"]),
};

/**
 * Validate per-op required fields, mutual exclusions, and disallowed extraneous
 * fields on flattened `curriculum_patch` operations with actionable guidance.
 */
export function validatePatchOpInputs(operations: readonly PatchOpInput[]): string[] {
	const errors: string[] = [];
	operations.forEach((raw, idx) => {
		const prefix = `operations[${idx}] (${raw.op})`;
		const allowed = ALLOWED_FIELDS_BY_OP[raw.op];
		const slugHint = raw.slug ? ` for unit '${raw.slug}'` : "";

		for (const [key, value] of Object.entries(raw)) {
			if (value === undefined) continue;
			if (!allowed.has(key)) {
				if (raw.op === "update_unit" && key === "problems") {
					errors.push(
						`${prefix}: update_unit does not edit banked problems — use op='upsert_unit_problems'${slugHint} instead.`,
					);
				} else if (raw.op === "update_unit" && key === "prereqSlugs") {
					errors.push(
						`${prefix}: update_unit does not edit prerequisites — use op='set_prereqs'${slugHint} instead.`,
					);
				} else {
					errors.push(`${prefix}: field '${key}' is not allowed on op='${raw.op}'.`);
				}
			}
		}

		switch (raw.op) {
			case "add_unit":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				if (!raw.title?.trim()) errors.push(`${prefix}: requires non-empty 'title'.`);
				if (!raw.objectives?.length) errors.push(`${prefix}: requires non-empty 'objectives' array.`);
				break;
			case "update_unit":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				if (raw.objectives?.length && raw.objectiveEdits?.length) {
					errors.push(
						`${prefix}: supply either 'objectiveEdits' (preferred, ID-stable) OR 'objectives', never both in the same update_unit.`,
					);
				}
				break;
			case "upsert_unit_problems":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				if (!raw.problems?.length) errors.push(`${prefix}: requires non-empty 'problems' array.`);
				break;
			case "remove_unit_problems":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				if (!raw.problemIds?.length) errors.push(`${prefix}: requires non-empty 'problemIds' array.`);
				break;
			case "remove_unit":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				break;
			case "set_prereqs":
				if (!raw.slug?.trim()) errors.push(`${prefix}: requires non-empty 'slug'.`);
				if (!Array.isArray(raw.prereqSlugs)) errors.push(`${prefix}: requires 'prereqSlugs' array (pass [] to clear).`);
				break;
			case "reorder_units":
				if (!raw.orderedSlugs?.length) errors.push(`${prefix}: requires non-empty 'orderedSlugs' array.`);
				break;
			case "upsert_milestone":
				if (!raw.id?.trim()) errors.push(`${prefix}: requires non-empty 'id'.`);
				if (!raw.title?.trim()) errors.push(`${prefix}: requires non-empty 'title'.`);
				break;
			case "remove_milestone":
				if (!raw.id?.trim()) errors.push(`${prefix}: requires non-empty 'id'.`);
				break;
		}
	});
	return errors;
}

// ─── 6. Citation-Wrapper & Optional Anchor-Kind Normalization Helpers (W-03) ─

const SOURCE_ANCHOR_KIND_CANONICAL = new Set(["exposition", "worked-example", "problem-set", "reference"]);
const SOURCE_ANCHOR_KIND_SYNONYMS: Readonly<Record<string, "exposition" | "worked-example" | "problem-set" | "reference">> = {
	example: "worked-example",
	examples: "worked-example",
	worked_example: "worked-example",
	workedexample: "worked-example",
	walkthrough: "worked-example",
	walkthroughs: "worked-example",
	demo: "worked-example",
	problem: "problem-set",
	problems: "problem-set",
	problem_set: "problem-set",
	problemset: "problem-set",
	exercise: "problem-set",
	exercises: "problem-set",
	puzzle: "problem-set",
	puzzles: "problem-set",
	mcq: "problem-set",
	mcqs: "problem-set",
	drill: "problem-set",
	drills: "problem-set",
	practice: "problem-set",
	reading: "exposition",
	theory: "exposition",
	concept: "exposition",
	concepts: "exposition",
	lecture: "exposition",
	notes: "exposition",
	chapter: "exposition",
	section: "exposition",
	ref: "reference",
	refs: "reference",
	appendix: "reference",
	glossary: "reference",
	summary: "reference",
};

function healRawSourceAnchorKind(anchor: unknown): unknown {
	if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return anchor;
	const rec = anchor as Record<string, unknown>;
	if (typeof rec.kind !== "string") return anchor;
	const key = rec.kind.trim().toLowerCase();
	if (SOURCE_ANCHOR_KIND_CANONICAL.has(key)) {
		return key === rec.kind ? anchor : { ...rec, kind: key };
	}
	const mapped = SOURCE_ANCHOR_KIND_SYNONYMS[key];
	if (mapped) return { ...rec, kind: mapped };
	// Optional cosmetic badge: drop unrecognized kind values rather than rejecting an entire draft/patch.
	const { kind: _drop, ...rest } = rec;
	return rest;
}

function healRawUnitOrOpAnchors(entry: unknown): unknown {
	if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
	const rec = entry as Record<string, unknown>;
	let next: Record<string, unknown> | null = null;
	if (Array.isArray(rec.sourceAnchors)) {
		const rawAnchors = rec.sourceAnchors;
		const healedAnchors = rawAnchors.map(healRawSourceAnchorKind);
		if (healedAnchors.some((a, i) => a !== rawAnchors[i])) {
			next = { ...rec, sourceAnchors: healedAnchors };
		}
	}
	if (Array.isArray(rec.problems)) {
		let probsChanged = false;
		const healedProblems = rec.problems.map((p) => {
			if (!p || typeof p !== "object" || Array.isArray(p)) return p;
			const pRec = p as Record<string, unknown>;
			if (!pRec.sourceAnchor) return p;
			const healedAnchor = healRawSourceAnchorKind(pRec.sourceAnchor);
			if (healedAnchor === pRec.sourceAnchor) return p;
			probsChanged = true;
			return { ...pRec, sourceAnchor: healedAnchor };
		});
		if (probsChanged) {
			next = { ...(next ?? rec), problems: healedProblems };
		}
	}
	return next ?? entry;
}

/**
 * Normalize optional `sourceAnchor.kind` synonyms (and drop unknown optional badge labels)
 * before TypeBox validation so a cosmetic badge typo never rejects a large draft or patch.
 */
export function healCurriculumSourceAnchorKinds(args: unknown, arrayKey: "units" | "operations"): unknown {
	if (!args || typeof args !== "object" || Array.isArray(args)) return args;
	const rec = args as Record<string, unknown>;
	const list = rec[arrayKey];
	if (!Array.isArray(list)) return args;
	let changed = false;
	const healedList = list.map((item) => {
		const next = healRawUnitOrOpAnchors(item);
		if (next !== item) changed = true;
		return next;
	});
	return changed ? { ...rec, [arrayKey]: healedList } : args;
}

function normalizeAnchorList<T extends { sourceId: string }>(anchors: T[] | undefined): T[] | undefined {
	if (!anchors?.length) return anchors;
	return anchors.map((a) => ({ ...a, sourceId: stripSourceCitationWrapper(a.sourceId) }));
}

function normalizeSkyList(ids: string[] | undefined): string[] | undefined {
	if (!ids?.length) return ids;
	return ids.map((id) => stripSkyCitationWrapper(id));
}

function normalizeProblemList<T extends { sourceAnchor?: { sourceId: string } }>(
	problems: T[] | undefined,
): T[] | undefined {
	if (!problems?.length) return problems;
	return problems.map((p) =>
		p.sourceAnchor
			? { ...p, sourceAnchor: { ...p.sourceAnchor, sourceId: stripSourceCitationWrapper(p.sourceAnchor.sourceId) } }
			: p,
	);
}

export function normalizeProposeDraftWrappers(input: ProposeDraftInput): ProposeDraftInput {
	return {
		...input,
		units: input.units.map((u) => ({
			...u,
			...(u.skyNodeIds ? { skyNodeIds: normalizeSkyList(u.skyNodeIds) } : {}),
			...(u.sourceAnchors ? { sourceAnchors: normalizeAnchorList(u.sourceAnchors) } : {}),
			...(u.problems ? { problems: normalizeProblemList(u.problems) } : {}),
		})),
	};
}

export function normalizePatchOperationsWrappers(ops: readonly PatchOpInput[]): CurriculumPatchOp[] {
	return ops.map((op) => ({
		...op,
		...(op.skyNodeIds ? { skyNodeIds: normalizeSkyList(op.skyNodeIds) } : {}),
		...(op.sourceAnchors ? { sourceAnchors: normalizeAnchorList(op.sourceAnchors) } : {}),
		...(op.problems ? { problems: normalizeProblemList(op.problems) } : {}),
	})) as unknown as CurriculumPatchOp[];
}

// ─── 7. $0 Non-Blocking Draft Quality Telemetry (E-03) ───────────────────────

const FILLER_VERB_OBJECTIVE_RE =
	/^\s*(?:understand|learn|know|explore|appreciate|grasp|be\s+familiar\s+with|become\s+familiar\s+with|gain\s+an?\s+understanding)\b/i;

export interface DraftQualityDiagnostics {
	readonly steps: number;
	readonly parallelBranches: number;
	readonly convergences: number;
	readonly boundCorpusProblems: number;
	readonly starvedSteps: readonly string[];
	readonly fillerVerbObjectives: number;
}

export function computeDraftQualityDiagnostics(snapshot: CurriculumSnapshot): DraftQualityDiagnostics {
	const { curriculum, units, sources, problemsByUnit } = snapshot;
	const layout = computeCurriculumFolioLayout({ milestones: curriculum.milestones, units });
	let intraChapterParallelTiers = 0;
	for (const chapter of layout.chapters) {
		for (const tier of chapter.tiers) {
			if (tier.steps.length > 1) intraChapterParallelTiers++;
		}
	}
	const validUnitIds = new Set(units.map((u) => u.id));
	const outDegree = new Map<string, number>();
	let rootCount = 0;
	for (const u of units) {
		const validPrereqs = [...new Set(u.prereqIds.filter((pid) => validUnitIds.has(pid)))];
		if (validPrereqs.length === 0) rootCount++;
		for (const pid of validPrereqs) {
			outDegree.set(pid, (outDegree.get(pid) ?? 0) + 1);
		}
	}
	let dagForkCount = rootCount >= 2 ? 1 : 0;
	for (const deg of outDegree.values()) {
		if (deg >= 2) dagForkCount++;
	}
	const parallelBranches = Math.max(intraChapterParallelTiers, dagForkCount);
	const convergences = units.filter((u) => u.prereqIds.length >= 2).length;
	let boundCorpusProblems = 0;
	let totalBankedProblems = 0;
	const starvedSteps: string[] = [];
	let fillerVerbObjectives = 0;

	for (const u of units) {
		const probs = problemsByUnit?.[u.id] ?? [];
		totalBankedProblems += probs.length;
		for (const p of probs) {
			if (p.corpusProblemId) boundCorpusProblems++;
		}
		for (const obj of u.objectives) {
			if (FILLER_VERB_OBJECTIVE_RE.test(obj.text)) fillerVerbObjectives++;
		}
	}

	const checkStarvation = sources.length > 0 || totalBankedProblems > 0;
	if (checkStarvation) {
		for (const u of units) {
			const probs = problemsByUnit?.[u.id] ?? [];
			const coldCapable = probs.filter((p) => p.usageHint === "practice" || p.usageHint === "either").length;
			if (coldCapable === 0) starvedSteps.push(u.slug);
		}
	}

	return {
		steps: units.length,
		parallelBranches,
		convergences,
		boundCorpusProblems,
		starvedSteps,
		fillerVerbObjectives,
	};
}

export function formatDraftQualityTelemetryLine(diag: DraftQualityDiagnostics): string {
	const parallelPart =
		diag.steps >= 4 && diag.parallelBranches === 0
			? "0 parallel tiers (if any steps are derivationally independent, consider parallelizing via curriculum_patch before beginning)"
			: `${diag.parallelBranches} parallel tier${diag.parallelBranches === 1 ? "" : "s"}`;
	const parts: string[] = [
		`${diag.steps} step${diag.steps === 1 ? "" : "s"}`,
		parallelPart,
		`${diag.convergences} convergence${diag.convergences === 1 ? "" : "s"}`,
		`${diag.boundCorpusProblems} corpus problem${diag.boundCorpusProblems === 1 ? "" : "s"} bound`,
	];
	if (diag.starvedSteps.length > 0) {
		parts.push(`0-practice-problem steps: ${diag.starvedSteps.slice(0, 6).join(", ")}${diag.starvedSteps.length > 6 ? ", …" : ""}`);
	} else {
		parts.push("0 practice-starved steps");
	}
	if (diag.fillerVerbObjectives > 0) {
		parts.push(`${diag.fillerVerbObjectives} vague-verb objective${diag.fillerVerbObjectives === 1 ? "" : "s"}`);
	}
	return `Draft quality check: ${parts.join("; ")}.`;
}
