/**
 * Workstream 3 Gate 2 — Canonical Step Coordinates (`3.1` / `III.1`) & Complete
 * 1-Hop `curriculum_inspect` Verified Against Synthetic `v8` Fixture (`P-07`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	computeUnitDisplayCoords,
	newUserMessage,
	resolveUnitReference,
	type LhMessage,
	type PlanTree,
} from "../src/core/index.ts";
import { createCurriculumInspectTool } from "../src/agent/tools/curriculum.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { graphStore } from "../src/store/graph.ts";
import { recordSkyEvidenceBatch } from "../src/store/sky-evidence.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { createCurriculumInspectContext } from "../src/server/turn-dispatch.ts";
import { SYNTH_V8_IDS, seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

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

function toolText(res: { content: Array<{ type: string; text?: string }> }): string {
	return res.content
		.filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
		.map((c) => c.text)
		.join("\n");
}

describe("WS-3 Gate 2 — Canonical Step Coordinates & 1-Hop `curriculum_inspect`", () => {
	it("resolves '3.1' and 'III.1' deterministically to newtons-laws (never relative-motion) on the synthetic v8 fixture", async () => {
		const isoDir = makeTempDir("lh-ws3-synth-coords-");
		seedSyntheticV8Fixture(isoDir);
		(PATHS as { data: string }).data = isoDir;

		const mechId = SYNTH_V8_IDS.curricula.mechanics;
		const snap = curriculumStore.getCurriculumSnapshot(mechId);
		assert.ok(snap, `Expected Mechanics curriculum ${mechId} in synthetic fixture`);

		// Verify computeUnitDisplayCoords & resolveUnitReference on Mechanics DAG
		const coords = computeUnitDisplayCoords(snap.curriculum.milestones, snap.units);
		const by31 = resolveUnitReference("3.1", snap.curriculum.milestones, snap.units);
		assert.equal(by31.ok, true);
		if (!by31.ok) return;
		assert.equal(by31.unit.slug, "newtons-laws", "UI '3.1' must resolve to newtons-laws, never PDF §3.1 relative-motion");
		assert.equal(by31.unit.id, SYNTH_V8_IDS.units.newtonsLaws);
		assert.equal(by31.coord.stepCode, "3.1");
		assert.equal(by31.coord.romanCode, "III.1");

		const byRoman = resolveUnitReference("III.1", snap.curriculum.milestones, snap.units);
		assert.equal(byRoman.ok, true);
		if (byRoman.ok) {
			assert.equal(byRoman.unit.id, SYNTH_V8_IDS.units.newtonsLaws);
		}
		assert.equal(coords.get(SYNTH_V8_IDS.units.newtonsLaws)?.stepCode, "3.1");

		// 1-hop `curriculum_inspect(scope='unit', unitRef='3.1')` returns live Plan Map, anchors, diagnostics, Sky stars
		const inspectTool = createCurriculumInspectTool(createCurriculumInspectContext(mechId));
		const unitRes = await inspectTool.execute(
			"tc_insp_31",
			{ scope: "unit", unitRef: "3.1" },
			new AbortController().signal,
		);
		const text = toolText(unitRes);
		assert.match(text, /^\[3\.1\] Unit /);
		assert.match(text, /slug: newtons-laws/);
		assert.match(text, /Source anchors \(\d+\):/);
		assert.match(text, /Diagnostic state:/);
		assert.match(text, /Linked Sky stars \(\d+\):/);
		assert.match(text, /\[sky:/);
		assert.match(text, /Linked sessions & live progress/);
		assert.match(text, /Plan Map 4\/5 covered/);
		assert.match(text, /checks: 4 passed \/ 0 missed/);

		// Overview & progress also lead with [3.1]
		const overviewRes = await inspectTool.execute(
			"tc_insp_ov",
			{ scope: "overview" },
			new AbortController().signal,
		);
		assert.match(toolText(overviewRes), /\[3\.1\] newtons-laws:/);
	});

	it("returns complete 1-hop dossier with learnerNotes, pedagogicalSpine, banked problems, objective misconceptions, Sky evidence, and live Plan Map / Practice progress", async () => {
		useIsolatedDataDir("lh-ws3-inspect-full-");

		graphStore.appendNode({
			id: "n_fbd",
			name: "Free-Body Isolation",
			statement: "Isolate one body and draw only external forces acting on it.",
			aliases: [],
			createdAt: new Date().toISOString(),
			provenance: [],
		});

		const created = createDraftCurriculum({ title: "Mechanics Lab", goal: "Master forces" });
		const currId = created.curriculum.id;
		const src = curriculumStore.createCorpusSource({
			title: "Epstein Notes",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 500,
			contentFp: "fp_epstein",
			extractedMarkdown: "# Forces\nFalling rocks puzzle.",
		});
		curriculumStore.attachSource(currId, src.id, "summary");

		const drafted = proposeDraftStructure(currId, {
			title: "Mechanics Lab",
			goal: "Master forces",
			milestones: [{ id: "ch1", title: "Foundations" }],
			units: [
				{
					slug: "fbds",
					title: "Honest Free-Body Diagrams",
					milestoneId: "ch1",
					objectives: ["Isolate external forces", "Verify limiting cases"],
					skyNodeIds: ["n_fbd"],
					sourceAnchors: [{ sourceId: src.id, chunkStart: 0, kind: "exposition", note: "Core force rules" }],
					pedagogicalSpine: {
						authorLens: "Always test m -> 0 limits.",
						commonPitfalls: ["Drawing ma as a force"],
						teachingNotes: "Start with angled tension.",
					},
					problems: [
						{
							label: "Epstein 1",
							title: "Falling Rocks",
							statement: "Two stones dropped 1 second apart.",
							usageHint: "practice",
							difficulty: "warm",
						},
					],
				},
			],
		});
		assert.equal(drafted.ok, true);
		const activated = activateDraftCurriculum(currId);
		const unit = activated.units[0]!;
		const [obj1, obj2] = unit.objectives;

		updateUnitManualProgress(currId, unit.id, {
			learnerNotes: "Remember normal force is perpendicular to the contact plane.",
			objectives: [
				{ ...obj1!, status: "gap", misconception: "Included ma arrow on FBD" },
				obj2!,
			],
		});

		const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "isolate", title: "Isolate the body" },
				{ id: "limits", title: "Limiting cases" },
			],
			edges: [{ from: "isolate", to: "limits" }],
		};
		chatStore.saveTree(lesson.chat.id, tree);
		const lessonMsgs: LhMessage[] = [
			newUserMessage("Teach me FBDs"),
			{
				id: "la_1",
				role: "assistant",
				api: "anthropic-messages",
				provider: "anthropic",
				model: "test",
				content: [
					{
						type: "toolCall",
						id: "tc_q1",
						name: "quiz",
						arguments: { type: "check", nodeId: "isolate", question: "Is ma a force?" },
					},
				],
				usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as AssistantMessage & { id: string },
			{
				id: "ltr_1",
				role: "toolResult",
				toolCallId: "tc_q1",
				toolName: "quiz",
				content: [{ type: "text", text: "ok" }],
				details: { correct: true, dismissed: false, dontKnow: false },
				isError: false,
				timestamp: Date.now(),
			} as ToolResultMessage & { id: string },
		];
		chatStore.saveMessages(lesson.chat.id, lessonMsgs);

		recordSkyEvidenceBatch([
			{
				nodeId: "n_fbd",
				chatId: lesson.chat.id,
				toolCallId: "tc_ev_1",
				sourceKind: "practice_conclude",
				outcome: "solved",
				rung: "R0",
				curriculumId: currId,
				unitId: unit.id,
				createdAt: new Date().toISOString(),
			},
		]);

		const inspectTool = createCurriculumInspectTool(createCurriculumInspectContext(currId));
		const res = await inspectTool.execute(
			"tc_1",
			{ scope: "unit", unitRef: "1.1" },
			new AbortController().signal,
		);
		const out = toolText(res);
		assert.match(out, /^\[1\.1\] Unit "Honest Free-Body Diagrams"/);
		assert.match(out, /Learner notes: Remember normal force is perpendicular/);
		assert.match(out, /Author lens: Always test m -> 0 limits/);
		assert.match(out, /Source anchors \(1\):/);
		assert.match(out, /misconception: Included ma arrow on FBD/);
		assert.match(out, /Banked problems \(1\):/);
		assert.match(out, /Epstein 1 — Falling Rocks/);
		assert.match(out, /\[sky:n_fbd\] Free-Body Isolation — mastery: practiced 1x \(1 clean\)/);
		assert.match(out, /Plan Map 1\/2 covered \(current: "Isolate the body", unverified sinks: "Limiting cases"\)/);
		assert.match(out, /checks: 1 passed \/ 0 missed/);
	});
});
