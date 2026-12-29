/**
 * Workstream 2 Gates 1 & 3 — Synthetic `v8 -> v12` Migration,
 * Tier-1 `< 100 ms` Real-Book & 118-File Folder Structure Build, Strict Anchor Validation,
 * Zero-Retype `corpusProblemId` Hydration, Mastery-Preserving `upsert_unit_problems` / `remove_unit_problems`,
 * Zero-Dilution Context Handoff, and `curricula_fts` Banked Problem Search.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";

import { PATHS } from "../config.ts";
import { buildCorpusSections } from "../src/core/index.ts";
import {
	CURRENT_DB_SCHEMA_VERSION,
	closeWorkbenchDbsUnder,
	withDb,
	withTransaction,
} from "../src/store/sqlite/db.ts";
import { indexCorpusSourceChunks } from "../src/store/corpus-chunks.ts";
import {
	commitCompiledWindowTx,
	ensureCorpusStructureBuilt,
	listExtractedProblems,
	upsertCorpusSourceDossier,
} from "../src/store/corpus-compilation.ts";
import { recordCurriculumProblemAttempt } from "../src/store/curriculum-problems.ts";
import { searchCurriculaFts } from "../src/store/curricula-fts.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	buildArchitectContextText,
	buildUnitContextText,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
} from "../src/server/curricula.ts";
import { seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function useIsolatedDataDir(prefix: string): string {
	const dir = makeTempDir(prefix);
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

describe("WS-2 Gate 1 — Synthetic v8 -> v9 -> v10 Migration & Tier-1 Structure (< 100 ms)", () => {
	it("migrates synthetic v8 fixture to v13 with 0 FK errors and builds Tier-1 trees for Mechanics & DP sources/ in <100 ms", () => {
		const isoDir = makeTempDir("lh-ws2-synth-v10-");
		seedSyntheticV8Fixture(isoDir);

		withDb((db) => {
			const ver = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
			assert.equal(ver, 13);

			const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
			assert.equal(fkIssues.length, 0, `Unexpected FK issues: ${JSON.stringify(fkIssues)}`);

			const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string };
			assert.equal(integrity.integrity_check, "ok");

			// Empirical counts preserved 100% intact
			const curriculaCount = Number((db.prepare("SELECT COUNT(*) AS n FROM curricula").get() as { n: number }).n);
			const unitsCount = Number((db.prepare("SELECT COUNT(*) AS n FROM curriculum_units").get() as { n: number }).n);
			const sourcesCount = Number((db.prepare("SELECT COUNT(*) AS n FROM corpus_sources").get() as { n: number }).n);
			const chunksCount = Number((db.prepare("SELECT COUNT(*) AS n FROM corpus_chunks").get() as { n: number }).n);
			assert.equal(curriculaCount, 4);
			assert.equal(unitsCount, 68);
			assert.equal(sourcesCount, 4);
			assert.equal(chunksCount, 1321);

			// Verify all 5 new v10 tables + pedagogical_spine_json column exist
			const tables = new Set(
				(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>).map(
					(r) => r.name,
				),
			);
			for (const tbl of [
				"corpus_sections",
				"corpus_source_dossiers",
				"corpus_extracted_problems",
				"corpus_vision_pages",
				"curriculum_problems",
			]) {
				assert.ok(tables.has(tbl), `Missing v10 table: ${tbl}`);
			}
			const unitCols = new Set(
				(db.prepare(`PRAGMA table_info(curriculum_units)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			assert.ok(unitCols.has("pedagogical_spine_json"));

			// Benchmark Tier-1 buildCorpusSections() directly over the real Mechanics (154 chunks) & DP sources/ (118 files, 1,158 chunks)
			const allSources = db
				.prepare(`SELECT id, title, format, storage_kind, outline_json, source_meta_json FROM corpus_sources`)
				.all() as Array<{
				id: string;
				title: string;
				format: "pdf" | "folder" | "markdown" | "text" | "docx" | "epub" | "html" | "url";
				storage_kind: "blob" | "local_path" | "local_folder" | "url";
				outline_json: string;
				source_meta_json: string;
			}>;

			let testedMechanics = false;
			let testedDpFolder = false;
			for (const src of allSources) {
				const chunkRows = db
					.prepare(
						`SELECT chunk_index, section_path_json, page_start, page_end, text, token_estimate
						 FROM corpus_chunks WHERE corpus_source_id = ? ORDER BY chunk_index ASC`,
					)
					.all(src.id) as Array<{
					chunk_index: number;
					section_path_json: string;
					page_start: number | null;
					page_end: number | null;
					text: string;
					token_estimate: number;
				}>;

				const t0 = performance.now();
				const sections = buildCorpusSections({
					corpusSourceId: src.id,
					title: src.title,
					format: src.format,
					storageKind: src.storage_kind,
					outline: JSON.parse(src.outline_json || "[]"),
					sourceMeta: JSON.parse(src.source_meta_json || "{}"),
					chunks: chunkRows.map((c) => ({
						chunkIndex: c.chunk_index,
						sectionPath: JSON.parse(c.section_path_json || "[]"),
						pageStart: c.page_start,
						pageEnd: c.page_end,
						text: c.text,
						tokenEstimate: c.token_estimate,
					})),
				});
				const elapsedMs = performance.now() - t0;
				assert.ok(elapsedMs < 100, `Tier-1 build for ${src.title} took ${elapsedMs.toFixed(1)}ms (must be <100ms)`);

				if (chunkRows.length === 154) {
					testedMechanics = true;
					assert.ok(sections.length >= 3, "Mechanics PDF must produce navigable chapters/sections");
					const totalDetected = sections
						.filter((s) => s.depth === 1)
						.reduce((sum, s) => sum + s.detectedProblemCount, 0);
					assert.ok(totalDetected > 0, "Mechanics PDF must detect problem markers at $0");
				}
				if (src.format === "folder" && chunkRows.length === 1158) {
					testedDpFolder = true;
					const problemFiles = sections.filter((s) => s.sectionKind === "problem-file");
					const childSections = sections.filter((s) => s.depth === 2);
					assert.ok(problemFiles.length >= 66, `DP folder expected >=66 problem-file nodes, got ${problemFiles.length}`);
					assert.ok(childSections.length >= 115, `DP folder expected >=115 child sections across problems/ & solutions/, got ${childSections.length}`);
				}
			}
			assert.equal(testedMechanics, true, "expected to find 154-chunk Mechanics PDF in real DB");
			assert.equal(testedDpFolder, true, "expected to find 1,158-chunk DP folder in real DB");
		}, isoDir);
	});
});

describe("WS-2 Gate 3 — Unit Blueprint, Strict Anchor Validation, Problem Bank & Zero-Dilution Handover", () => {
	it("validates anchors strictly, hydrates corpusProblemId verbatim, preserves mastery on upsert_unit_problems, keeps update_unit non-destructive, and indexes into curricula_fts", () => {
		useIsolatedDataDir("lh-ws2-blueprint-");

		const created = createDraftCurriculum({ title: "Classical Mechanics", goal: "Master Newtonian reasoning" });
		const currId = created.curriculum.id;

		// Attach a PDF source and a folder source
		const pdfSrc = curriculumStore.createCorpusSource({
			title: "Morin & Epstein Mechanics",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 20_000,
			pageCount: 89,
			contentFp: "fp_morin_epstein",
			extractedMarkdown: "# Chapter 3: Newton's Laws\n--- Page 45 ---\nFree-body diagrams.\n--- Page 50 ---\nMorin MCQ 1.1: Spring release.",
		});
		indexCorpusSourceChunks(pdfSrc.id, pdfSrc.title, pdfSrc.extractedMarkdown);
		const pdfSections = ensureCorpusStructureBuilt(pdfSrc.id);
		assert.ok(pdfSections.length >= 1);

		const folderSrc = curriculumStore.createCorpusSource({
			title: "DP Notes Folder",
			format: "folder",
			storageKind: "local_folder",
			fileSizeBytes: 5_000,
			contentFp: "fp_folder_dp",
			sourceMeta: {
				fileCount: 1,
				fileManifest: [{ relPath: "problems/frog1.md", format: "markdown", sizeBytes: 500 }],
			},
		});
		curriculumStore.attachSource(currId, pdfSrc.id, "summary");
		curriculumStore.attachSource(currId, folderSrc.id, "summary");

		// Seed compiled dossier + extracted problem in corpus_extracted_problems
		upsertCorpusSourceDossier({
			corpusSourceId: pdfSrc.id,
			contentFp: "fp_morin_epstein",
			compileStatus: "ready",
			pedagogicalVoice: "Intuition first via Epstein puzzles, rigor via Morin limiting cases.",
			overallArc: "Kinematics -> Forces -> Energy",
			notationConventions: "g = 9.8 m/s^2 downward",
			windowsTotal: 1,
			windowsDone: 0,
		});
		withDb((db) => {
			withTransaction(db, () => {
				commitCompiledWindowTx(db, {
					corpusSourceId: pdfSrc.id,
					windowSectionIds: [pdfSections[0]!.sectionId],
					sectionUpdates: [
						{
							sectionId: pdfSections[0]!.sectionId,
							summary: "Newton's laws with careful isolation of forces.",
							notes: { keyConcepts: ["Free-body diagrams", "Normal force"] },
						},
					],
					problems: [
						{
							sectionId: pdfSections[0]!.sectionId,
							orderIndex: 0,
							kind: "mcq",
							label: "Morin MCQ 1.1",
							title: "Spring Release Instantaneous Acceleration",
							gist: "Two blocks connected by a spring hang from a string; the top string is cut.",
							fullStatement: "Two identical masses m hang via a string and massless spring. Immediately after the top string is cut, find the acceleration of each mass.",
							hasWorkedSolution: true,
							difficultyHint: "core",
							pageStart: 50,
							pageEnd: 51,
							chunkStart: 0,
							chunkEnd: 0,
						},
						{
							sectionId: pdfSections[0]!.sectionId,
							orderIndex: 1,
							kind: "puzzle",
							label: "Epstein",
							title: "Falling Rocks",
							gist: "Compare separation distance between two stones dropped sequentially.",
							fullStatement: "Stone A is dropped from a cliff; 1 second later stone B is dropped. Does the distance between them grow, stay constant, or shrink?",
							hasWorkedSolution: true,
							difficultyHint: "warm",
							pageStart: 46,
							pageEnd: 46,
							chunkStart: 0,
							chunkEnd: 0,
						},
					],
				});
			});
		});

		const extracted = listExtractedProblems(pdfSrc.id).problems;
		assert.equal(extracted.length, 2);
		const morinProb = extracted.find((p) => p.label === "Morin MCQ 1.1")!;
		const epsteinProb = extracted.find((p) => p.title === "Falling Rocks")!;

		// 1. Reject invalid sourceId, nonexistent folder filePath, and out-of-range pageStart
		const badSource = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Draw honest FBDs"],
					sourceAnchors: [{ sourceId: "csrc_nonexistent" }],
				},
			],
		});
		assert.equal(badSource.ok, false);
		assert.ok(badSource.errors.some((e) => e.includes("csrc_nonexistent")));

		const badFilePath = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Draw honest FBDs"],
					sourceAnchors: [{ sourceId: folderSrc.id, filePath: "problems/does_not_exist.md" }],
				},
			],
		});
		assert.equal(badFilePath.ok, false);
		assert.ok(badFilePath.errors.some((e) => e.includes("does_not_exist.md")));

		const badPage = proposeDraftStructure(currId, {
			title: "Mechanics",
			goal: "Master forces",
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws",
					objectives: ["Draw honest FBDs"],
					sourceAnchors: [{ sourceId: pdfSrc.id, pageStart: 120 }],
				},
			],
		});
		assert.equal(badPage.ok, false);
		assert.ok(badPage.errors.some((e) => /1-89/.test(e)));

		// 2. Valid draft with pedagogicalSpine, format-agnostic anchors, and zero-retype corpusProblemId binding!
		const drafted = proposeDraftStructure(currId, {
			title: "Classical Mechanics",
			goal: "Master Newtonian reasoning",
			milestones: [{ id: "forces", title: "Forces & Motion" }],
			units: [
				{
					slug: "newtons-laws",
					title: "Newton's Laws & Honest FBDs",
					summary: "Build free-body diagrams and isolate net forces.",
					milestoneId: "forces",
					objectives: ["Draw honest free-body diagrams", "Check limiting cases on coupled blocks"],
					sourceAnchors: [
						{ sourceId: pdfSrc.id, pageStart: 45, pageEnd: 51, kind: "exposition", section: "Ch. 3" },
						{ sourceId: folderSrc.id, filePath: "problems/frog1.md", kind: "problem-set" },
					],
					pedagogicalSpine: {
						authorLens: "Check limiting cases m1 -> 0 and m1 = m2 before trusting algebra.",
						keyDerivations: ["Tension jump vs continuous spring force on instant string cut"],
						commonPitfalls: ["Drawing acceleration ma as a force on the FBD"],
						notationConventions: "T for tension, N for normal force, +y upward",
						teachingNotes: "Lead with Epstein's Falling Rocks before Morin's spring release MCQ.",
					},
					problems: [{ corpusProblemId: morinProb.id, usageHint: "lesson" }],
				},
			],
		});
		assert.equal(drafted.ok, true, drafted.ok ? "" : drafted.errors.join("; "));
		const unit = drafted.snapshot.units[0]!;
		const banked = drafted.snapshot.problemsByUnit?.[unit.id] ?? [];
		assert.equal(banked.length, 1);
		assert.equal(banked[0]!.label, "Morin MCQ 1.1");
		assert.equal(banked[0]!.title, "Spring Release Instantaneous Acceleration");
		assert.match(banked[0]!.statement, /Immediately after the top string is cut/);
		assert.equal(banked[0]!.sourceId, pdfSrc.id);
		assert.equal(banked[0]!.sourceAnchor?.pageStart, 50);
		assert.equal(unit.pedagogicalSpine?.authorLens, "Check limiting cases m1 -> 0 and m1 = m2 before trusting algebra.");

		// 3. Activate curriculum and record learner telemetry on Morin MCQ 1.1
		const activated = activateDraftCurriculum(currId);
		const probId = activated.problemsByUnit![unit.id]![0]!.id;
		const updatedTelemetry = recordCurriculumProblemAttempt(probId, {
			usedInLesson: true,
			outcome: "solved",
			rung: "R0",
			solvedClean: true,
		});
		assert.equal(updatedTelemetry?.attemptsCount, 1);
		assert.equal(updatedTelemetry?.solvedCleanCount, 1);
		assert.equal(updatedTelemetry?.usedInLesson, true);

		// 4. Patch: update_unit rewords title WITHOUT wiping banked problems, while upsert_unit_problems adds Epstein AND preserves Morin telemetry!
		const staged = stageCurriculumPatch(currId, {
			expectedRevision: 1,
			summary: "Refine title and add Epstein Falling Rocks",
			operations: [
				{
					op: "update_unit",
					slug: "newtons-laws",
					title: "Newton's Laws & Force Isolation",
				},
				{
					op: "upsert_unit_problems",
					slug: "newtons-laws",
					problems: [
						{ corpusProblemId: morinProb.id, usageHint: "either" },
						{ corpusProblemId: epsteinProb.id, usageHint: "practice" },
					],
				},
			],
		});
		assert.equal(staged.ok, true, staged.ok ? "" : staged.errors.join("; "));
		const applied = resolvePendingCurriculumPatch(currId, "apply");
		const afterProbs = applied.problemsByUnit?.[unit.id] ?? [];
		assert.equal(afterProbs.length, 2);
		const survivingMorin = afterProbs.find((p) => p.corpusProblemId === morinProb.id)!;
		assert.equal(survivingMorin.id, probId, "surviving banked problem must keep its canonical id");
		assert.equal(survivingMorin.attemptsCount, 1, "attemptsCount must survive upsert_unit_problems");
		assert.equal(survivingMorin.solvedCleanCount, 1, "solvedCleanCount must survive upsert_unit_problems");
		assert.equal(survivingMorin.usedInLesson, true, "usedInLesson must survive upsert_unit_problems");
		assert.ok(afterProbs.some((p) => p.title === "Falling Rocks"));

		// Verify revision snapshot preserves pedagogicalSpine, sourceAnchors, and banked problem refs
		const revs = curriculumStore.listRevisions(currId);
		assert.equal(revs.length, 2);
		assert.equal(revs[0]!.snapshot.units[0]!.problems?.length, 2);
		assert.ok(revs[0]!.snapshot.units[0]!.pedagogicalSpine?.authorLens);

		// 5. curricula_fts finds banked problem labels/titles ("Falling Rocks" & "Morin MCQ")!
		const ftsEpstein = searchCurriculaFts("Falling Rocks");
		assert.ok(ftsEpstein.some((h) => h.id === `unit:${unit.id}`), "curricula_fts must find banked problem title");
		const ftsMorin = searchCurriculaFts("Spring Release");
		assert.ok(ftsMorin.some((h) => h.id === `unit:${unit.id}`), "curricula_fts must find Morin problem title");

		// 6. buildUnitContextText & buildArchitectContextText emit full zero-dilution data-only handoff
		const unitCtx = buildUnitContextText(applied, applied.units[0]!, "lesson");
		assert.match(unitCtx, /Pedagogical spine for this step/);
		assert.match(unitCtx, /Check limiting cases m1 -> 0/);
		assert.match(unitCtx, /problems\/frog1\.md/);
		assert.match(unitCtx, /Banked problem inventory for this step \(2\)/);
		assert.match(unitCtx, /Falling Rocks/);
		assert.doesNotMatch(unitCtx, /Board Self-Containment Rule/, "behavioral essays belong in shared/29-study-materials.md, not Turn-0 context");

		const archCtx = buildArchitectContextText(applied);
		assert.match(archCtx, /Author voice: Intuition first via Epstein puzzles/);
		assert.match(archCtx, /Top-level structure/);
		assert.match(archCtx, /2 probs: 0L\/2P/);

		// 7. remove_unit_problems removes cleanly without affecting surviving problems
		const remStage = stageCurriculumPatch(currId, {
			expectedRevision: 2,
			summary: "Remove Falling Rocks",
			operations: [
				{
					op: "remove_unit_problems",
					slug: "newtons-laws",
					problemIds: [epsteinProb.id],
				},
			],
		});
		assert.equal(remStage.ok, true);
		const afterRem = resolvePendingCurriculumPatch(currId, "apply");
		assert.equal(afterRem.problemsByUnit?.[unit.id]?.length, 1);
		assert.equal(afterRem.problemsByUnit?.[unit.id]?.[0]?.corpusProblemId, morinProb.id);
	});
});
