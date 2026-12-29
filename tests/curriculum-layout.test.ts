import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	computeCurriculumFolioLayout,
	computeCurriculumFolioWithPatch,
	computeStepLineage,
	computeTransitiveReduction,
	describePatchChanges,
	pickPrimaryFocusUnitId,
	type CurriculumMilestone,
	type CurriculumPendingPatch,
	type CurriculumUnit,
} from "../src/core/index.ts";

function makeUnit(
	id: string,
	slug: string,
	title: string,
	milestoneId: string | null,
	orderIndex: number,
	prereqIds: string[] = [],
	status: CurriculumUnit["status"] = "not_started",
	overrides: Partial<CurriculumUnit> = {},
): CurriculumUnit {
	return {
		id,
		curriculumId: "c_test",
		slug,
		title,
		summary: `Summary for ${title}`,
		milestoneId,
		orderIndex,
		prereqIds,
		objectives: [{ id: `o_${id}`, text: `Master ${title}`, status: "unassessed" }],
		status,
		skyNodeIds: [],
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		learnerNotes: "",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

const MILESTONES: CurriculumMilestone[] = [
	{ id: "m1", title: "Foundations", orderIndex: 0 },
	{ id: "m2", title: "Linear Maps", orderIndex: 1 },
	{ id: "m3", title: "Spectral Theory", orderIndex: 2 },
];

const BRANCHING_UNITS: CurriculumUnit[] = [
	makeUnit("u1", "vectors", "Vectors & Span", "m1", 0, [], "solid"),
	makeUnit("u2", "basis", "Basis & Dimension", "m1", 1, ["u1"], "solid"),
	makeUnit("u3", "matrices", "Matrices as Maps", "m2", 2, ["u2"], "explored"),
	makeUnit("u4", "det", "Determinants", "m2", 3, ["u2"], "in_progress"),
	makeUnit("u5", "nullspace", "Rank & Nullity", "m2", 4, ["u3", "u4"], "not_started"),
	makeUnit("u6", "eigen", "Eigenvalues", "m3", 5, ["u4", "u5"], "not_started"),
	makeUnit("u7", "svd", "Singular Value Decomposition", "m3", 6, ["u6"], "not_started"),
];

describe("Curriculum Study Folio pure deterministic layout & lineage engine", () => {
	it("partitions chapters into deterministic topological tiers supporting 1-to-many parallel fan-out and convergence", () => {
		const a = computeCurriculumFolioLayout({
			milestones: MILESTONES,
			units: BRANCHING_UNITS,
			upNextUnitIds: ["u4"],
		});
		const b = computeCurriculumFolioLayout({
			milestones: MILESTONES,
			units: BRANCHING_UNITS,
			upNextUnitIds: ["u4"],
		});
		assert.deepEqual(a, b, "Folio layout must be 100% deterministic");

		assert.equal(a.chapters.length, 3);
		assert.equal(a.steps.length, BRANCHING_UNITS.length);
		assert.deepEqual(
			a.chapters.map((c) => c.roman),
			["I", "II", "III"],
		);

		// Chapter I: sequential tiers u1 -> u2, both solid
		const ch1 = a.chapters[0]!;
		assert.equal(ch1.allCompleted, true);
		assert.equal(ch1.tiers.length, 2);
		assert.equal(ch1.tiers[0]!.isParallel, false);
		assert.equal(ch1.tiers[1]!.isParallel, false);

		// Chapter II: u3 and u4 are parallel roots (tier 0), converging into u5 (tier 1)
		const ch2 = a.chapters[1]!;
		assert.equal(ch2.tiers.length, 2);
		assert.equal(ch2.tiers[0]!.isParallel, true);
		assert.deepEqual(
			ch2.tiers[0]!.steps.map((s) => s.unit.slug),
			["matrices", "det"],
		);
		assert.equal(ch2.tiers[1]!.isParallel, false);
		assert.deepEqual(
			ch2.tiers[1]!.steps.map((s) => s.unit.slug),
			["nullspace"],
		);

		// One Desk Slip law: u4 is in_progress so it is the single primary focus
		assert.equal(a.primaryFocusUnitId, "u4");
	});

	it("handles 1-to-5 parallel fan-out and enforces a single Primary Desk Slip", () => {
		const fanoutUnits: CurriculumUnit[] = [
			makeUnit("r", "root", "Foundational Idea", "m1", 0, [], "solid"),
			makeUnit("b1", "branch-1", "Branch 1", "m2", 1, ["r"], "not_started"),
			makeUnit("b2", "branch-2", "Branch 2", "m2", 2, ["r"], "not_started"),
			makeUnit("b3", "branch-3", "Branch 3", "m2", 3, ["r"], "not_started"),
			makeUnit("b4", "branch-4", "Branch 4", "m2", 4, ["r"], "not_started"),
			makeUnit("b5", "branch-5", "Branch 5", "m2", 5, ["r"], "not_started"),
		];
		const upNext = ["b1", "b2", "b3", "b4", "b5"];
		const layout = computeCurriculumFolioLayout({
			milestones: MILESTONES,
			units: fanoutUnits,
			upNextUnitIds: upNext,
		});
		const ch2 = layout.chapters[1]!;
		assert.equal(ch2.tiers.length, 1);
		assert.equal(ch2.tiers[0]!.isParallel, true);
		assert.equal(ch2.tiers[0]!.steps.length, 5);
		assert.equal(layout.primaryFocusUnitId, "b1", "Exactly one lead up-next step becomes Primary Desk Slip");

		// Structural gap beats unstarted up-next, while in-order in_progress beats structural gap
		const withGap = fanoutUnits.map((u) =>
			u.id === "r" ? { ...u, revisitFlaggedReason: "Structural gap noted" } : u,
		);
		assert.equal(
			pickPrimaryFocusUnitId({ units: withGap, upNextUnitIds: upNext }),
			"r",
		);

		// Out-of-order in_progress step (NOT in topological upNextUnitIds) must NOT hijack the Desk Slip
		const outOfOrderUnits: CurriculumUnit[] = [
			makeUnit("a", "first", "First Foundation", "m1", 0, [], "not_started"),
			makeUnit("b", "later", "Later Step", "m2", 1, ["a"], "in_progress"),
		];
		assert.equal(
			pickPrimaryFocusUnitId({ units: outOfOrderUnits, upNextUnitIds: ["a"] }),
			"a",
			"Primary Desk Slip stays on the topological frontier even when a later step is started out of order",
		);
	});

	it("computes accurate cross-chapter ego-graph lineage and transitive reduction", () => {
		const lineage = computeStepLineage("u5", BRANCHING_UNITS)!;
		assert.equal(lineage.focusedId, "u5");
		assert.deepEqual([...lineage.directPrereqIds].sort(), ["u3", "u4"]);
		assert.deepEqual([...lineage.directUnlockIds], ["u6"]);
		assert.deepEqual([...lineage.ancestorIds].sort(), ["u1", "u2"]);

		// u6 lists both u4 and u5, while u5 already depends on u4 -> transitive reduction drops u4->u6
		const reduced = computeTransitiveReduction(BRANCHING_UNITS);
		assert.deepEqual(reduced.get("u6"), ["u5"]);
	});

	it("builds a Ghost Patch overlay tagging added, updated, and removed steps in place and produces human diffs", () => {
		const patch: CurriculumPendingPatch = {
			baseRevision: 1,
			summary: "Add orthogonality, clarify determinants, drop redundant nullspace",
			proposedAt: "2026-06-01T00:00:00.000Z",
			operations: [
				{
					op: "add_unit",
					slug: "orthogonality",
					title: "Orthogonality & Projections",
					milestoneId: "m3",
					prereqSlugs: ["eigen"],
					objectives: ["Compute orthogonal projections"],
				},
				{
					op: "update_unit",
					slug: "det",
					title: "Determinants as Signed Volume",
				},
				{
					op: "set_prereqs",
					slug: "eigen",
					prereqSlugs: ["det"],
				},
				{
					op: "remove_unit",
					slug: "nullspace",
				},
			],
			diffPreview: {
				addedUnitSlugs: ["orthogonality"],
				updatedUnitSlugs: ["det"],
				removedUnitSlugs: ["nullspace"],
				edgesChanged: true,
			},
		};

		const ghost = computeCurriculumFolioWithPatch({
			curriculumId: "c_test",
			milestones: MILESTONES,
			units: BRANCHING_UNITS,
			pendingPatch: patch,
		});
		const bySlug = new Map(ghost.steps.map((s) => [s.unit.slug, s]));
		assert.equal(bySlug.get("orthogonality")?.patchTag, "added");
		assert.equal(bySlug.get("det")?.patchTag, "updated");
		assert.equal(bySlug.get("nullspace")?.patchTag, "removed");
		assert.equal(bySlug.get("vectors")?.patchTag, "unchanged");

		// Affected chapters flag patchHasChanges so folded chapters auto-expand cleanly
		assert.equal(ghost.chapters.find((c) => c.id === "m1")?.patchHasChanges, false);
		assert.equal(ghost.chapters.find((c) => c.id === "m2")?.patchHasChanges, true);
		assert.equal(ghost.chapters.find((c) => c.id === "m3")?.patchHasChanges, true);

		const human = describePatchChanges("c_test", MILESTONES, BRANCHING_UNITS, patch);
		assert.deepEqual(human.added, ["Orthogonality & Projections"]);
		assert.deepEqual(human.updated, ["Determinants as Signed Volume"]);
		assert.deepEqual(human.removed, ["Rank & Nullity"]);
		assert.equal(human.edgesChanged, true);
	});
});
