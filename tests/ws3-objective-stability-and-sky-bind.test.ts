/**
 * Workstream 3 Gates 3 & 4 — ID-Stable Objective Editing, Honest `solid` Demotion
 * (`P-08`), Architect `skyNodeIds` Pre-Binding + Alias Canonicalization + Union-Merge
 * (`P-11`), and Prerequisite `[sky:<id>]` + `learnerNotes` Context Emission.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { graphStore } from "../src/store/graph.ts";
import {
	activateDraftCurriculum,
	buildUnitContextText,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("WS-3 Gate 3 — ID-Stable Objective Editing, Diagnostic Pruning & Honest `solid` Demotion", () => {
	it("preserves id, demonstrated status, evidence, and evidenceRefs on both objectiveEdits reword and legacy minor text edits, and honestly demotes solid units & completed curricula on new objectives", () => {
		useIsolatedDataDir("lh-ws3-obj-stability-");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian dynamics" });
		const currId = created.curriculum.id;
		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master Newtonian dynamics",
			units: [
				{
					slug: "dynamics",
					title: "Newton's Second Law",
					objectives: [
						"Derive F = ma from momentum change for constant mass",
						"Isolate coupled-block tension forces on inclined planes",
					],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const [obj1, obj2] = unit.objectives;

		// Mark both objectives demonstrated and unit solid -> curriculum auto-completes!
		updateUnitManualProgress(currId, unit.id, {
			status: "solid",
			objectives: [
				{
					...obj1!,
					status: "demonstrated",
					evidence: "Derived cleanly from dp/dt",
					evidenceRefs: ["tc_c1"],
				},
				{
					...obj2!,
					status: "demonstrated",
					evidence: "Solved Atwood incline cleanly",
					evidenceRefs: ["tc_c2"],
				},
			],
		});
		// Also seed a weakObjectiveIds diagnostic entry on obj2 to verify pruning when removed later.
		curriculumStore.updateUnitProgress(currId, unit.id, {
			diagnosticState: { weakObjectiveIds: [obj2!.id], misconceptions: ["Sign error on friction"] },
		});
		assert.equal(curriculumStore.getCurriculum(currId)?.status, "completed");

		// 1. Reject combining `objectives` and `objectiveEdits` in the same update_unit op.
		const conflictStage = stageCurriculumPatch(currId, {
			expectedRevision: 1,
			summary: "Conflicting objective edits",
			operations: [
				{
					op: "update_unit",
					slug: "dynamics",
					objectives: ["A"],
					objectiveEdits: [{ action: "add", text: "B" }],
				},
			],
		});
		assert.equal(conflictStage.ok, false);
		assert.ok(conflictStage.errors.some((e) => e.includes("both objectives and objectiveEdits")));

		// 2. Reword obj1 via explicit `objectiveEdits` -> preserves ID, status, evidence, evidenceRefs, AND keeps unit solid!
		const rewordStage = stageCurriculumPatch(currId, {
			expectedRevision: 1,
			summary: "Clarify wording of momentum objective",
			operations: [
				{
					op: "update_unit",
					slug: "dynamics",
					objectiveEdits: [
						{
							action: "reword",
							objectiveId: obj1!.id,
							text: "Derive F = ma from rate of change of momentum for constant-mass systems",
						},
					],
				},
			],
		});
		assert.equal(rewordStage.ok, true, rewordStage.ok ? "" : rewordStage.errors.join("; "));
		const afterReword = resolvePendingCurriculumPatch(currId, "apply");
		const u1 = afterReword.units[0]!;
		assert.equal(u1.status, "solid");
		assert.equal(afterReword.curriculum.status, "completed");
		assert.equal(u1.objectives[0]!.id, obj1!.id);
		assert.equal(u1.objectives[0]!.status, "demonstrated");
		assert.equal(u1.objectives[0]!.evidence, "Derived cleanly from dp/dt");
		assert.deepEqual(u1.objectives[0]!.evidenceRefs, ["tc_c1"]);

		// 3. Legacy `objectives: string[]` with minor typo/wording change -> conservative Jaccard >= 0.65 preserves ID & demonstrated mastery!
		const legacyStage = stageCurriculumPatch(currId, {
			expectedRevision: 2,
			summary: "Minor polish via legacy objectives array",
			operations: [
				{
					op: "update_unit",
					slug: "dynamics",
					objectives: [
						"Derive F = ma from rate of change of momentum for constant mass systems",
						"Isolate coupled-block tension forces on inclined planes accurately",
					],
				},
			],
		});
		assert.equal(legacyStage.ok, true, legacyStage.ok ? "" : legacyStage.errors.join("; "));
		const afterLegacy = resolvePendingCurriculumPatch(currId, "apply");
		const u2 = afterLegacy.units[0]!;
		assert.equal(u2.objectives[0]!.id, obj1!.id);
		assert.equal(u2.objectives[0]!.status, "demonstrated");
		assert.equal(u2.objectives[1]!.id, obj2!.id);
		assert.equal(u2.objectives[1]!.status, "demonstrated");
		assert.equal(u2.status, "solid");

		// 4. Add a brand-new objective + remove obj2 via `objectiveEdits`:
		//    - Prunes obj2 from `diagnosticState.weakObjectiveIds`
		//    - Honestly demotes unit from `solid` -> `partial` (persisted in SQLite by commitAppliedPatch!)
		//    - Transitions curriculum from `completed` -> `active`!
		const demoteStage = stageCurriculumPatch(currId, {
			expectedRevision: 3,
			summary: "Replace incline objective with non-inertial fictitious force analysis",
			operations: [
				{
					op: "update_unit",
					slug: "dynamics",
					objectiveEdits: [
						{ action: "remove", objectiveId: obj2!.id },
						{ action: "add", text: "Analyze accelerating frames with fictitious forces" },
					],
				},
			],
		});
		assert.equal(demoteStage.ok, true, demoteStage.ok ? "" : demoteStage.errors.join("; "));
		if (demoteStage.ok && !demoteStage.appliedInDraft) {
			assert.deepEqual(demoteStage.pendingPatch.diffPreview.demotedUnitSlugs, ["dynamics"]);
		}
		const afterDemote = resolvePendingCurriculumPatch(currId, "apply");
		const u3 = curriculumStore.getUnit(currId, unit.id)!;
		assert.equal(u3.status, "partial", "commitAppliedPatch must persist honest solid -> partial demotion");
		assert.equal(
			afterDemote.curriculum.status,
			"active",
			"completed curriculum must reopen to active when a unit demotes out of solid",
		);
		assert.equal(
			u3.diagnosticState?.weakObjectiveIds?.includes(obj2!.id) ?? false,
			false,
			"deleted objective ID must be pruned from diagnosticState.weakObjectiveIds",
		);
		assert.equal(u3.objectives.length, 2);
		assert.equal(u3.objectives[0]!.status, "demonstrated");
		assert.equal(u3.objectives[1]!.status, "unassessed");
	});
});

describe("WS-3 Gate 4 — Architect `skyNodeIds` Pre-Binding, Alias Canonicalization, Union-Merge & `[sky:<id>]` Context", () => {
	it("canonicalizes aliases, rejects unknown Sky IDs, persists draft & patch skyNodeIds with union-merge, and formats prereq [sky:<id>] + learnerNotes", () => {
		useIsolatedDataDir("lh-ws3-sky-bind-");

		const nowIso = new Date().toISOString();
		graphStore.appendNode({
			id: "n_galilean",
			name: "Galilean Velocity Addition",
			statement: "Velocities add linearly across inertial frames.",
			aliases: [],
			createdAt: nowIso,
			provenance: [],
		});
		graphStore.appendNode({
			id: "n_inertia",
			name: "Inertial Reference Frames",
			statement: "Free particles move at constant velocity in inertial frames.",
			aliases: [],
			createdAt: nowIso,
			provenance: [],
		});
		graphStore.appendNode({
			id: "n_lesson_extracted",
			name: "Normal Force Constraint",
			statement: "Normal force enforces non-penetration perpendicular to a surface.",
			aliases: [],
			createdAt: nowIso,
			provenance: [],
		});
		graphStore.recordNodeAlias?.("n_galilean_old", "n_galilean");

		const created = createDraftCurriculum({ title: "Mechanics", goal: "Understand frames and forces" });
		const currId = created.curriculum.id;

		// 1. Reject unknown Sky node ID on draft
		const badDraft = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Understand frames and forces",
			units: [
				{
					slug: "relative-motion",
					title: "Relative Motion",
					objectives: ["Transform velocities between frames"],
					skyNodeIds: ["n_does_not_exist"],
				},
			],
		});
		assert.equal(badDraft.ok, false);
		assert.ok(badDraft.errors.some((e) => e.includes("n_does_not_exist")));

		// 2. Accept valid + aliased Sky IDs on draft (canonicalized on write!)
		const okDraft = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Understand frames and forces",
			milestones: [{ id: "m1", title: "Kinematics" }],
			units: [
				{
					slug: "relative-motion",
					title: "Relative Motion",
					milestoneId: "m1",
					objectives: ["Transform velocities between frames"],
					skyNodeIds: ["n_galilean_old"],
				},
				{
					slug: "forces",
					title: "Forces & Constraints",
					milestoneId: "m1",
					prereqSlugs: ["relative-motion"],
					objectives: ["Draw honest FBDs"],
					skyNodeIds: ["n_lesson_extracted"],
				},
			],
		});
		assert.equal(okDraft.ok, true, okDraft.ok ? "" : okDraft.errors.join("; "));
		const activated = activateDraftCurriculum(currId);
		const relUnit = activated.units.find((u) => u.slug === "relative-motion")!;
		const forceUnit = activated.units.find((u) => u.slug === "forces")!;
		assert.deepEqual(relUnit.skyNodeIds, ["n_galilean"], "aliased skyNodeId must canonicalize on draft save");

		// 3. Reject unknown Sky ID on patch
		const badPatch = stageCurriculumPatch(currId, {
			expectedRevision: 1,
			summary: "Try binding bogus star",
			operations: [{ op: "update_unit", slug: "forces", skyNodeIds: ["n_fake"] }],
		});
		assert.equal(badPatch.ok, false);

		// 4. Union-merge on update_unit preserves existing Lesson-extracted star while adding Architect star!
		const okPatch = stageCurriculumPatch(currId, {
			expectedRevision: 1,
			summary: "Link inertial frames star to forces unit",
			operations: [{ op: "update_unit", slug: "forces", skyNodeIds: ["n_inertia"] }],
		});
		assert.equal(okPatch.ok, true, okPatch.ok ? "" : okPatch.errors.join("; "));
		const applied = resolvePendingCurriculumPatch(currId, "apply");
		const updatedForceUnit = curriculumStore.getUnit(currId, forceUnit.id)!;
		assert.deepEqual(
			new Set(updatedForceUnit.skyNodeIds),
			new Set(["n_lesson_extracted", "n_inertia"]),
			"update_unit skyNodeIds must union-merge without erasing existing stars",
		);

		// 5. buildUnitContextText emits bare ID + `[sky:<id>]` cite on prerequisite Sky stars AND surfaces learnerNotes
		updateUnitManualProgress(currId, forceUnit.id, {
			learnerNotes: "Focus on non-penetration constraints first.",
		});
		const freshSnap = curriculumStore.getCurriculumSnapshot(currId)!;
		const freshForceUnit = freshSnap.units.find((u) => u.id === forceUnit.id)!;
		const ctxText = buildUnitContextText(freshSnap, freshForceUnit, "lesson");
		assert.match(ctxText, /Galilean Velocity Addition \(id: n_galilean; cite: \[sky:n_galilean\]\)/);
		assert.match(ctxText, /Learner's own notes for this step:\nFocus on non-penetration constraints first\./);
		assert.match(ctxText, /\[1\.1\] Relative Motion/);
	});
});
