/**
 * Curricula Native Primitives & Seam Verification Suite.
 *
 * Verifies:
 *  - Retired foreign SaaS, legacy Dagre, and pan/zoom camera files
 *    (`curricula-index.tsx`, `curriculum-sources-drawer.tsx`,
 *    `curriculum-map-canvas.tsx`, `curriculum-unit-inspector.tsx`,
 *    `use-atlas-camera.ts`) are deleted.
 *  - `CurriculumAtlas` (Vertical Study Folio) uses pure `computeCurriculumFolioLayout`
 *    + Chalk & Sky `<TeacherMark />` with zero Dagre / `d3-zoom` / `--pele-*` dependencies.
 *  - `CurriculumStudio` composes native Chalk & Sky chrome: full-bleed `<Chat />`
 *    + `<CompanionSidebar>` during Shaping, and `<TopBar board>` + `<BoardTitleBlock>`
 *    + `[Path | Discuss]` + `<CurriculumMaterialsPopover>` + `<SessionControlsPopover>`
 *    + canonical `<SidebarPanel side="right">` closed at rest during Active Path.
 *  - `CurriculumStepSheet` enforces SkyIdeaPanel-twin clarity + 2-button footer +
 *    `<MenuShell>` overflow trigger.
 *  - `CurriculumPatchBanner` renders Studio Compass icon, classroom-voice summary,
 *    expandable `See changes` exact title diff, and `Update path` / `Not now` actions.
 *  - `CurriculumMobileAccordion` renders Roman chapter headers & `ClassroomText` step rows.
 *  - `HomeGreeting` unifies Curricula, Lessons, and Practice under one recency hero
 *    with zero `border-t` curriculum divider strip.
 *  - `RoomRail` promotes `Curricula` right after `Home` with Studio Compass iconography.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";

import type {
	CurriculumPendingPatch,
	CurriculumSummary,
	CurriculumUnit,
} from "../src/core/index.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import {
	CurriculumStepSheetBody,
	StepSheetOverflowButton,
} from "../components/curricula/curriculum-step-sheet.tsx";
import { CurriculumPatchBanner } from "../components/curricula/curriculum-patch-banner.tsx";
import { CurriculumMobileAccordion } from "../components/curricula/curriculum-mobile-accordion.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { RoomRail } from "../components/room-rail.tsx";
import { NarrowRoomNav } from "../components/sidebar/room-rail-connected.tsx";

const SAMPLE_UNIT: CurriculumUnit = {
	id: "u_eigen",
	curriculumId: "c_la",
	slug: "eigenvalues",
	title: "Eigenvalues & Eigenvectors",
	summary: "Understand invariant directions under linear transformations.",
	milestoneId: "m1",
	orderIndex: 1,
	prereqIds: ["u_matrices"],
	objectives: [
		{ id: "o1", text: "Solve det(A - λI) = 0", status: "demonstrated", evidence: "Verified" },
		{ id: "o2", text: "Interpret eigenvectors geometrically", status: "unassessed" },
	],
	status: "not_started",
	skyNodeIds: [],
	revisitDueAt: null,
	revisitStage: 0,
	revisitFlaggedReason: null,
	learnerNotes: "",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Curricula — Native Chalk & Sky Primitives & Zero Legacy Bloat", () => {
	it("deletes retired SaaS and legacy Dagre files and composes native Chalk & Sky chrome", () => {
		for (const retired of [
			"components/curriculum/sketch-map.tsx",
			"components/curricula/sketch-map.tsx",
			"components/curricula/curricula-index.tsx",
			"components/curricula/curriculum-sources-drawer.tsx",
			"components/curricula/curriculum-map-canvas.tsx",
			"components/curricula/curriculum-unit-inspector.tsx",
			"components/curricula/use-atlas-camera.ts",
		]) {
			assert.equal(fs.existsSync(path.resolve(retired)), false, `${retired} must remain deleted`);
		}

		const atlasSrc =
			fs.readFileSync(path.resolve("components/curricula/curriculum-atlas.tsx"), "utf8") +
			"\n" +
			fs.readFileSync(path.resolve("components/curricula/curriculum-atlas-primitives.tsx"), "utf8") +
			"\n" +
			fs.readFileSync(path.resolve("components/curricula/folio-connectors.tsx"), "utf8");
		assert.ok(atlasSrc.includes("computeCurriculumFolioLayout"), "CurriculumAtlas must use pure Study Folio layout engine");
		assert.ok(atlasSrc.includes("computeTransitiveReduction"), "Folio connectors must use computeTransitiveReduction");
		assert.ok(atlasSrc.includes("<TeacherMark"), "CurriculumAtlas must use Chalk & Sky TeacherMark strokes");
		assert.ok(!/from\s+["']dagre-d3-es["']/.test(atlasSrc), "CurriculumAtlas must not import dagre-d3-es");
		assert.ok(!/from\s+["']d3-zoom["']/.test(atlasSrc), "CurriculumAtlas must not import d3-zoom");
		assert.ok(!atlasSrc.includes("--pele-"), "Must never reference legacy --pele-* tokens");

		const studioSrc =
			fs.readFileSync(path.resolve("components/curricula/curriculum-studio.tsx"), "utf8") +
			"\n" +
			fs.readFileSync(path.resolve("components/curricula/curriculum-top-bar.tsx"), "utf8") +
			"\n" +
			fs.readFileSync(path.resolve("components/curricula/curriculum-step-sidebar.tsx"), "utf8") +
			"\n" +
			fs.readFileSync(path.resolve("components/curricula/curriculum-draft-studio.tsx"), "utf8");
		assert.ok(studioSrc.includes("<Chat"), "Must reuse real full-bleed <Chat /> for Shaping and Discuss");
		assert.ok(studioSrc.includes("extraCompanionPanels"), "Shaping must mount live outline inside <CompanionSidebar>");
		assert.ok(studioSrc.includes("<TopBar"), "Active posture must reuse <TopBar board>");
		assert.ok(studioSrc.includes("<BoardTitleBlock"), "Active posture must reuse <BoardTitleBlock>");
		assert.ok(studioSrc.includes("<SessionControlsPopover"), "Active posture must reuse <SessionControlsPopover>");
		assert.ok(studioSrc.includes("<SidebarPanel"), "Active posture must reuse canonical <SidebarPanel side=\"right\">");
		assert.ok(studioSrc.includes("useFileDropTarget"), "Active studio must register unified FileIngress drop target");
		assert.ok(!studioSrc.includes("max-w-3xl"), "Must never trap chat scrollbar inside a mid-screen max-w-3xl wrapper");

		const newRoomSrc = fs.readFileSync(path.resolve("components/curricula/new-curriculum-room.tsx"), "utf8");
		assert.ok(newRoomSrc.includes("<DraftShell"), "/curricula/new must reuse canonical <DraftShell />");
		assert.ok(newRoomSrc.includes("createCurriculumFromDraft"), "/curricula/new must use shared createCurriculumFromDraft");
		assert.ok(newRoomSrc.includes("notifyNavigationPending"), "/curricula/new must signal pending navigation");

		const sheetSrc = fs.readFileSync(path.resolve("components/curricula/curriculum-step-sheet.tsx"), "utf8");
		assert.ok(sheetSrc.includes("<MenuShell"), "Step sheet overflow must reuse canonical <MenuShell>");
	});
});

describe("Curricula — Step Sheet SkyIdeaPanel-twin clarity & 2-button footer", () => {
	it("renders a strict 2-button footer and header MenuShell overflow trigger", () => {
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<StepSheetOverflowButton
					unit={SAMPLE_UNIT}
					hasPriorLesson={false}
					hasVisibleRevisit={false}
					busy={false}
					onStartFreshLesson={() => {}}
					onTestOut={() => {}}
					onMarkExplored={() => {}}
					onSkipForNow={() => {}}
					onDismissRevisit={() => {}}
					onResetProgress={() => {}}
				/>
				<CurriculumStepSheetBody
					currentRevision={1}
					unit={SAMPLE_UNIT}
					allUnits={[SAMPLE_UNIT]}
					upNextUnitIds={[SAMPLE_UNIT.id]}
					sessions={[]}
					spacedRevisitsEnabled={false}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onDiscussStep={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;
		const primary = doc.querySelector('[data-testid="step-primary-action"]');
		const secondary = doc.querySelector('[data-testid="step-secondary-action"]');
		const overflow = doc.querySelector('[data-testid="step-sheet-more"]');
		assert.ok(primary, "Primary CTA must render");
		assert.ok(secondary, "Secondary CTA must render");
		assert.ok(overflow, "Overflow trigger must render");
		assert.ok(primary.textContent?.includes("Start lesson"), "Primary CTA must say Start lesson");
		assert.ok(secondary.textContent?.includes("Practice"), "Secondary CTA must say Practice");
		assert.equal(doc.querySelector('[data-testid="step-sheet-overflow-menu"]'), null);
	});

	it("surfaces quiet structural gap notice even when spaced revisits setting is off", () => {
		const flaggedUnit: CurriculumUnit = {
			...SAMPLE_UNIT,
			status: "solid",
			revisitDueAt: "2025-01-01T00:00:00.000Z",
			revisitStage: 1,
			revisitFlaggedReason: "Worth a quick look — a foundational gap came up while practicing “SVD”.",
		};
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={1}
					unit={flaggedUnit}
					allUnits={[flaggedUnit]}
					upNextUnitIds={[]}
					sessions={[]}
					spacedRevisitsEnabled={false}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(html.includes("foundational gap came up"));
		assert.ok(html.includes("Not right now"));
	});

	it("surfaces a gentle non-blocking prerequisite nudge when opening a step out of order", () => {
		const unmetPrereq: CurriculumUnit = {
			...SAMPLE_UNIT,
			id: "u_matrices",
			slug: "matrices",
			title: "Matrices as Linear Maps",
			orderIndex: 0,
			prereqIds: [],
			status: "not_started",
		};
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={1}
					unit={SAMPLE_UNIT}
					allUnits={[unmetPrereq, SAMPLE_UNIT]}
					upNextUnitIds={[unmetPrereq.id]}
					sessions={[]}
					spacedRevisitsEnabled={false}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;
		const nudge = doc.querySelector('[data-testid="step-prereq-nudge"]');
		assert.ok(nudge, "Out-of-order step must surface quiet Earlier step first nudge");
		assert.ok(nudge.textContent?.includes("Matrices as Linear Maps"));
		const primary = doc.querySelector('[data-testid="step-primary-action"]');
		assert.ok(primary?.textContent?.includes("Start anyway"), "Primary CTA steps down to Start anyway when prerequisites are unmet");
	});
});

describe("Curricula — CurriculumPatchBanner & Mobile Accordion", () => {
	it("renders pending structural revision summary, classroom-voice actions, and See changes toggle", () => {
		const patch: CurriculumPendingPatch = {
			baseRevision: 2,
			summary: "Split Eigenvalues into intuition and computation",
			proposedAt: "2026-06-01T12:00:00.000Z",
			operations: [
				{
					op: "add_unit",
					slug: "eigen-intuition",
					title: "Geometric Intuition for Eigenvalues",
					summary: "Stretch directions.",
					objectives: ["Spot eigenvectors visually"],
				},
			],
			diffPreview: {
				addedUnitSlugs: ["eigen-intuition"],
				updatedUnitSlugs: ["eigenvalues"],
				removedUnitSlugs: [],
				edgesChanged: true,
			},
		};
		const html = renderToStaticMarkup(
			<CurriculumPatchBanner
				curriculumId="c_la"
				milestones={[{ id: "m1", title: "Core Ideas", orderIndex: 0 }]}
				units={[SAMPLE_UNIT]}
				patch={patch}
				busy={false}
				onApply={() => {}}
				onDiscard={() => {}}
			/>,
		);
		const doc = parseHTML(html).document;
		assert.ok(doc.querySelector('[data-testid="curriculum-patch-banner"]'));
		assert.ok(html.includes("Split Eigenvalues into intuition and computation"));
		assert.ok(html.includes("+1 step"));
		assert.ok(html.includes("1 updated"));
		assert.ok(html.includes("Order updated"));
		assert.ok(doc.querySelector('[data-testid="curriculum-patch-apply"]'));
		assert.ok(doc.querySelector('[data-testid="curriculum-patch-discard"]'));
		assert.ok(doc.querySelector('[data-testid="curriculum-patch-see-changes"]'));
	});

	it("renders open bookplate chapters, single desk slip, and zero Ahead noise in Compact Syllabus", () => {
		const futureUnit: CurriculumUnit = {
			...SAMPLE_UNIT,
			id: "u_svd",
			slug: "svd",
			title: "Singular Value Decomposition",
			orderIndex: 2,
			prereqIds: [SAMPLE_UNIT.id],
		};
		const html = renderToStaticMarkup(
			<CurriculumMobileAccordion
				milestones={[{ id: "m1", title: "Core Ideas", orderIndex: 0 }]}
				units={[SAMPLE_UNIT, futureUnit]}
				upNextUnitIds={[SAMPLE_UNIT.id]}
				selectedUnitId={SAMPLE_UNIT.id}
				onSelectUnit={() => {}}
			/>,
		);
		const doc = parseHTML(html).document;
		assert.ok(doc.querySelector('[data-testid="curriculum-mobile-accordion"]'));
		assert.ok(doc.querySelector('[data-testid="syllabus-desk-slip"]'), "Compact Syllabus must show one primary Desk Slip");
		assert.ok(html.includes("Core Ideas"));
		assert.ok(html.includes("Eigenvalues &amp; Eigenvectors"));
		assert.ok(!html.includes(">Ahead<"), "Untouched future steps must not repeat Ahead noise");
		assert.ok(!html.includes("After:"), "Dense After: footnotes must not clutter every row");
	});
});

describe("Curricula — Unified Home Hero & Navigation Doors", () => {
	it("surfaces the most recent curriculum inside the unified Home hero with zero divider strip", () => {
		const curricula: CurriculumSummary[] = [
			{
				id: "c_active",
				title: "Linear Algebra",
				goal: "SVD",
				status: "active",
				architectChatId: "arch_1",
				currentRevision: 1,
				totalUnits: 6,
				completedUnits: 2,
				exploredUnits: 3,
				exploredOnlyUnits: 1,
				hasPendingPatch: false,
				nextUnit: { id: "u3", slug: "eigenvalues", title: "Eigenvalues" },
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-06-02T00:00:00.000Z",
			},
		];
		const html = renderToStaticMarkup(
			<HomeGreeting initialRows={[]} initialCurricula={curricula} nowMs={Date.parse("2026-06-02T12:00:00.000Z")} />,
		);
		const doc = parseHTML(html).document;
		const heroLink = doc.querySelector("[data-pick-back-up]");
		assert.ok(heroLink, "Unified Home hero must surface the most recent curriculum");
		assert.equal(heroLink.getAttribute("href"), "/curricula/c_active");
		assert.ok(html.includes("Linear Algebra"), "Unified Home hero prose must name the curriculum");
		assert.equal(doc.querySelector('[data-testid="home-active-curriculum-link"]'), null, "Old border-t strip must be gone");
	});

	it("exposes Curricula right after Home in desktop RoomRail and 44px button in NarrowRoomNav", () => {
		const railHtml = renderToStaticMarkup(
			<RoomRail
				pathname="/curricula/c_active"
				activeSheet="curricula"
				mode="light"
				onToggleLessons={() => {}}
				onTogglePractice={() => {}}
				onToggleCurricula={() => {}}
				onSettings={() => {}}
				onSwitchLights={() => {}}
			/>,
		);
		const railDoc = parseHTML(railHtml).document;
		const railDoor = railDoc.querySelector('[data-testid="rail-curricula"]');
		assert.ok(railDoor, "RoomRail must render Curricula sheet button");
		assert.equal(railDoor.tagName, "BUTTON");
		assert.ok(railDoor.className.includes("text-[var(--ink)]"), "Active Curricula rail button uses ink wash");

		// Order check: Home → Curricula → Lessons → Practice
		const homeIdx = railHtml.indexOf('aria-label="Home"');
		const curIdx = railHtml.indexOf('data-testid="rail-curricula"');
		const lessonsIdx = railHtml.indexOf('data-testid="rail-lessons"');
		assert.ok(homeIdx >= 0 && curIdx > homeIdx && lessonsIdx > curIdx, "Curricula must sit right after Home");

		const narrowHtml = renderToStaticMarkup(
			<NarrowRoomNav
				pathname="/curricula/c_active"
				sheet={null}
				activeThemeMode="light"
				onClose={() => {}}
				onNavigate={() => {}}
				onToggleSheet={() => {}}
				onSwitchLights={() => {}}
				onOpenSettings={() => {}}
			/>,
		);
		const narrowDoc = parseHTML(narrowHtml).document;
		const narrowDoor = narrowDoc.querySelector('[data-testid="narrow-rail-curricula"]');
		assert.ok(narrowDoor, "NarrowRoomNav must render Curricula door");
		assert.ok(narrowDoor.className.includes("h-11"), "Narrow Curricula door must preserve 44px touch target");
	});
});
