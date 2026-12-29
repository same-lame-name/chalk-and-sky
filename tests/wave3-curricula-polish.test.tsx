import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import Link from "next/link";
import { parseHTML } from "linkedom";
import { PATHS } from "../config.ts";
import {
	buildNotebookTree,
	curriculumSectionKey,
	type ChatListItem,
	type CurriculumUnit,
	type SourceOrganization,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { graphStore } from "../src/store/graph.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	getChatCurriculumBreadcrumb,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { CurriculumStepSheetBody } from "../components/curricula/curriculum-step-sheet.tsx";
import { CurriculumContextCard } from "../components/curricula/curriculum-context-card.tsx";
import { CurriculumMobileAccordion } from "../components/curricula/curriculum-mobile-accordion.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { BoardTitleBlock } from "../components/board/board-header.tsx";
import { collectVisibleNotebookChats } from "../components/sidebar/sidebar-notebook-tree.tsx";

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

describe("Wave 3 — Step Sheet Typography, Snapshot Sky Star Names & Temporal Revisit Cues", () => {
	it("resolves Sky star names directly in CurriculumSnapshot (zero N+1 fetches) and renders Teacher-serif summary + read-only syllabus marks", () => {
		useIsolatedDataDir("lh-wave3-snapshot-sky-");
		graphStore.appendNode({
			id: "node_inv_1",
			name: "Parity Invariant",
			statement: "Parity of a sum changes only when an odd quantity is added.",
			aliases: [],
			createdAt: "2026-06-01T00:00:00.000Z",
			provenance: [],
		});
		const created = createDraftCurriculum({ title: "Parity & Invariants", goal: "Master parity" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Parity & Invariants",
			goal: "Master parity",
			units: [
				{
					slug: "alternations",
					title: "Alternation around a loop",
					summary: "Why an odd cycle breaks strict alternation.",
					objectives: ["Prove eleven gears cannot turn", "Spot hidden bipartite graphs"],
				},
			],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;
		curriculumStore.updateUnitProgress(created.curriculum.id, u1.id, {
			skyNodeIds: ["node_inv_1"],
			revisitDueAt: "2026-06-01T00:00:00.000Z",
		});

		const snap = curriculumStore.getCurriculumSnapshot(created.curriculum.id)!;
		assert.equal(snap.skyNodeNames?.["node_inv_1"], "Parity Invariant", "Snapshot must batch-resolve Sky star names");

		const unitWithSky: CurriculumUnit = snap.units[0]!;
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={snap.curriculum.currentRevision}
					unit={unitWithSky}
					allUnits={snap.units}
					upNextUnitIds={snap.upNextUnitIds}
					sessions={[]}
					skyNodeNames={snap.skyNodeNames}
					spacedRevisitsEnabled={true}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(html.includes("Parity Invariant"), "Step Sheet renders pre-resolved Sky star name immediately");
		assert.ok(html.includes("lh-prose lh-drawer-prose"), "Step Sheet uses Teacher-serif drawer prose class");
		assert.ok(html.includes("Revisit ·"), "Step Sheet surfaces quiet temporal revisit cue when enabled");

		const sheetSrc = fs.readFileSync(path.resolve("components/curricula/curriculum-step-sheet.tsx"), "utf8");
		assert.equal(sheetSrc.includes("/api/graph/nodes/"), false, "Step Sheet must not perform client N+1 Sky node fetches");
		assert.equal(/\bCircleIcon\b/.test(sheetSrc), false, "Step Sheet must not use hollow checkbox-like CircleIcon for read-only syllabus goals");
	});
});

describe("Wave 3 — Curriculum -> Lesson/Practice Landing, Unified BOARD_DOCK & 2-Row Home Composer", () => {
	it("enriches ChatCurriculumBreadcrumb with objectives/prereqs/materials and supports subtitleExtra inside BoardTitleBlock", () => {
		useIsolatedDataDir("lh-wave3-breadcrumb-");
		const created = createDraftCurriculum({ title: "Number Theory", goal: "Modular arithmetic" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Number Theory",
			goal: "Modular arithmetic",
			units: [
				{ slug: "divisibility", title: "Divisibility", objectives: ["Apply division algorithm"] },
				{
					slug: "congruences",
					title: "Congruences",
					summary: "Arithmetic modulo n.",
					prereqSlugs: ["divisibility"],
					objectives: ["Prove congruence is an equivalence relation"],
				},
			],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u2 = active.units.find((u) => u.slug === "congruences")!;
		const launched = startUnitSession({ curriculumId: created.curriculum.id, unitId: u2.id, role: "lesson" });

		const crumb = getChatCurriculumBreadcrumb(launched.chat.id);
		assert.ok(crumb);
		assert.equal(crumb.curriculumTitle, "Number Theory");
		assert.deepEqual(crumb.prereqTitles, ["Divisibility"]);
		assert.equal(crumb.objectives?.length, 1);
		assert.equal(crumb.materialCount, 0);

		const html = renderToStaticMarkup(
			<BoardTitleBlock
				title={<h1>Congruences</h1>}
				phase={<span>Lesson · Assessing</span>}
				subtitleExtra={<Link data-testid="curriculum-chat-breadcrumb" href="/curricula/c1">Number Theory</Link>}
			/>,
		);
		const doc = parseHTML(html).document;
		const whenLine = doc.querySelector("[data-board-when]");
		assert.ok(whenLine?.querySelector('[data-testid="curriculum-chat-breadcrumb"]'), "Curriculum back-link lives inside subtitle spine below TitleUnderline");
		assert.equal(doc.querySelector("[data-board-breadcrumb]"), null, "No boxed pill above title when breadcrumb is omitted");
	});

	it("unifies BOARD_DOCK across Home and DraftShell, defaults Home to Lesson, and uses a unified 2-row prose composer across Home & active rooms", () => {
		const homeSrc = fs.readFileSync(path.resolve("components/home/home.tsx"), "utf8");
		const newSessionSrc = fs.readFileSync(path.resolve("components/new-session.tsx"), "utf8");
		const composerSrc = fs.readFileSync(path.resolve("components/platform/composer.tsx"), "utf8");
		const chatSrc = fs.readFileSync(path.resolve("components/chat.tsx"), "utf8");
		assert.ok(homeSrc.includes("BOARD_DOCK"), "Home must use shared BOARD_DOCK");
		assert.ok(newSessionSrc.includes("BOARD_DOCK"), "DraftShell (/chat/new & /curricula/new) must use shared BOARD_DOCK");
		assert.ok(homeSrc.includes('useState<ChatKind>("teach")'), "Home must default to Lesson (teach)");
		assert.ok(
			composerSrc.includes('<ComposerPrimitives.Frame className="flex-col items-stretch gap-1.5 p-2">'),
			"Composer must unify Home, Sky, DraftShell, and active rooms onto the 2-row full-width input layout",
		);
		assert.equal(
			composerSrc.includes("{singleLine ? ("),
			false,
			"Divergent 1-row Composer layout branch is retired so Home <-> Sky switching has 0px vertical jump",
		);
		assert.ok(
			chatSrc.includes("<CurriculumContextCard"),
			"Curriculum-linked rooms must render From your path via CurriculumContextCard in transcriptTopSlot",
		);

		const ctxHtml = renderToStaticMarkup(
			<CurriculumContextCard
				breadcrumb={{
					curriculumId: "c_nt",
					curriculumTitle: "Number Theory",
					unitId: "u_cong",
					unitTitle: "Congruences",
					unitSummary: "Arithmetic modulo n.",
					role: "lesson",
					objectives: [{ id: "o1", text: "Prove congruence is an equivalence relation", status: "unassessed" }],
					prereqTitles: ["Divisibility"],
					materialCount: 2,
				}}
			/>,
		);
		assert.ok(ctxHtml.includes("From your path"), "CurriculumContextCard must speak in classroom voice (From your path)");
		assert.ok(ctxHtml.includes("1 goal · 2 materials"), "CurriculumContextCard meta must summarize goals and materials cleanly");
		assert.equal(ctxHtml.includes("View in"), false, "CurriculumContextCard must not duplicate the header curriculum back-link");
	});

	it("surfaces spaced revisits across listCurricula, HomeGreeting, and CurriculumMobileAccordion when enabled", () => {
		useIsolatedDataDir("lh-wave3-spaced-revisits-");
		const created = createDraftCurriculum({ title: "Parity & Invariants", goal: "Master parity" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Parity & Invariants",
			goal: "Master parity",
			units: [{ slug: "mirrors", title: "Mirror Symmetry", objectives: ["Explain reflection pairing"] }],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;
		curriculumStore.updateUnitProgress(created.curriculum.id, u1.id, {
			status: "solid",
			revisitDueAt: "2026-01-01T00:00:00.000Z",
			revisitStage: 1,
		});

		const summaries = curriculumStore.listCurricula();
		assert.equal(summaries.length, 1);
		assert.equal(summaries[0]!.timedRevisitDueCount, 1);
		assert.equal(summaries[0]!.flaggedGapCount, 0);
		assert.equal(summaries[0]!.nextRevisitUnit?.id, u1.id);
		assert.equal(summaries[0]!.nextRevisitUnit?.isStructuralGap, false);

		// Timed revisit is hidden on Home when Spaced revisits is OFF, shown when ON.
		const homeOffHtml = renderToStaticMarkup(
			<HomeGreeting
				initialRows={[]}
				initialCurricula={summaries}
				initialSpacedRevisits={false}
				nowMs={Date.parse("2026-06-02T12:00:00.000Z")}
			/>,
		);
		assert.equal(homeOffHtml.includes("home-revisit-cue"), false, "Timed revisit stays hidden on Home when toggle is OFF");

		const homeOnHtml = renderToStaticMarkup(
			<HomeGreeting
				initialRows={[]}
				initialCurricula={summaries}
				initialSpacedRevisits={true}
				nowMs={Date.parse("2026-06-02T12:00:00.000Z")}
			/>,
		);
		assert.ok(homeOnHtml.includes("home-revisit-cue"), "Timed revisit surfaces quietly on Home when toggle is ON");
		assert.ok(homeOnHtml.includes("Mirror Symmetry"));

		// List view surfaces the revisit jump strip when dueRevisitCount > 0.
		const accHtml = renderToStaticMarkup(
			<CurriculumMobileAccordion
				milestones={[]}
				units={active.units}
				upNextUnitIds={[]}
				selectedUnitId={null}
				spacedRevisitsEnabled={true}
				dueRevisitCount={1}
				onJumpToRevisit={() => {}}
				onSelectUnit={() => {}}
			/>,
		);
		assert.ok(accHtml.includes("accordion-revisit-jump"), "List view shows quiet revisit jump strip when steps are due");
	});
});

describe("Wave 3 — Virtual Per-Curriculum Groups inside LessonsList", () => {
	it("joins curriculumTitle in listChats and groups unfiled curriculum sessions under virtual per-curriculum groups out of Loose lessons", () => {
		useIsolatedDataDir("lh-wave3-sidebar-groups-");
		const created = createDraftCurriculum({ title: "Parity & Invariants", goal: "Parity" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Parity & Invariants",
			goal: "Parity",
			units: [{ slug: "gears", title: "Eleven Gears", objectives: ["Solve gear loop"] }],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;
		const unitLesson = startUnitSession({ curriculumId: created.curriculum.id, unitId: u1.id, role: "lesson" });
		const looseLesson = chatStore.createChat("Standalone Geometry", "teach");

		const listed = chatStore.listChats({ kind: "teach" });
		const unitRow = listed.find((c) => c.id === unitLesson.chat.id);
		const looseRow = listed.find((c) => c.id === looseLesson.id);
		assert.equal(unitRow?.curriculumId, created.curriculum.id);
		assert.equal(unitRow?.curriculumTitle, "Parity & Invariants");
		assert.equal(looseRow?.curriculumId, undefined);

		const asItems: ChatListItem[] = listed.map((c) => ({ ...c, busy: false, compacting: false }));
		const emptyOrg: SourceOrganization = { version: 1, folders: [], placements: {} };
		const model = buildNotebookTree(asItems, emptyOrg, "");

		assert.equal(model.hasVisibleNotebooks, true, "Virtual curriculum groups engage grouped layout even with 0 user Notebooks");
		assert.equal(model.curriculumGroups.length, 1);
		assert.equal(model.curriculumGroups[0]?.curriculumId, created.curriculum.id);
		assert.equal(model.curriculumGroups[0]?.title, "Parity & Invariants");
		assert.deepEqual(model.curriculumGroups[0]?.sessions.map((s) => s.id), [unitLesson.chat.id]);
		assert.deepEqual(model.loose.map((s) => s.id), [looseLesson.id], "Curriculum lesson must NOT dump into Loose lessons");

		// Collapsing the virtual curriculum group skips its children in keyboard navigation
		const expandedVisible = collectVisibleNotebookChats(model, new Set(), false);
		assert.equal(expandedVisible.length, 2);
		const collapsedVisible = collectVisibleNotebookChats(
			model,
			new Set([curriculumSectionKey(created.curriculum.id)]),
			false,
		);
		assert.deepEqual(collapsedVisible.map((c) => c.id), [looseLesson.id]);
	});
});
