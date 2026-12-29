import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { resolveMarkdownReferenceOutcome } from "../components/platform/markdown-reference-context.tsx";
import { computeIntraChapterEdges } from "../components/curricula/folio-connectors.tsx";
import { CurriculumAtlas } from "../components/curricula/curriculum-atlas.tsx";
import { CurriculumMobileAccordion } from "../components/curricula/curriculum-mobile-accordion.tsx";
import { CurriculumTopBar } from "../components/curricula/curriculum-top-bar.tsx";
import { CurriculumStepSheetBody } from "../components/curricula/curriculum-step-sheet.tsx";
import type { CurriculumMilestone, CurriculumProblem, CurriculumRecord, CurriculumUnit } from "../src/core/contracts/curriculum.ts";

const NOW = "2026-04-01T12:00:00.000Z";

const MILESTONE: CurriculumMilestone = {
	id: "ms_1",
	title: "Foundations",
	summary: "Core concepts",
	orderIndex: 0,
};

function makeUnit(overrides: Partial<CurriculumUnit> & Pick<CurriculumUnit, "id" | "slug" | "title">): CurriculumUnit {
	return {
		curriculumId: "curr_1",
		summary: "Summary text",
		milestoneId: "ms_1",
		orderIndex: 0,
		prereqIds: [],
		objectives: [{ id: `obj_${overrides.id}`, text: "Understand core idea", status: "unassessed" }],
		status: "not_started",
		skyNodeIds: [],
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		learnerNotes: "",
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

const CURRICULUM: CurriculumRecord = {
	id: "curr_1",
	title: "Mechanics",
	goal: "Master Newtonian mechanics",
	status: "active",
	architectChatId: "chat_arch_1",
	milestones: [MILESTONE],
	currentRevision: 1,
	pendingPatch: null,
	createdAt: NOW,
	updatedAt: NOW,
};

describe("UI-WS4 Pillars 1–2 & 3 — Curricula Anti-Goal, Discuss Routing, Folio/Syllabus & Step Sheet", () => {
	it("enforces zero Dagre, zero d3-zoom, and zero pan/zoom camera across all components/curricula/**", () => {
		const dir = path.resolve("components/curricula");
		const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
		assert.ok(files.includes("folio-connectors.tsx"), "folio-connectors.tsx must exist");
		assert.ok(files.includes("curriculum-top-bar.tsx"), "curriculum-top-bar.tsx must exist");
		assert.ok(files.includes("curriculum-step-sidebar.tsx"), "curriculum-step-sidebar.tsx must exist");

		for (const file of files) {
			const src = fs.readFileSync(path.join(dir, file), "utf8");
			assert.equal(/dagre|d3-zoom|SessionPanZoomOverlay/i.test(src), false, `${file} violates hard Curricula anti-goal`);
		}
		const connectorsSrc = fs.readFileSync(path.join(dir, "folio-connectors.tsx"), "utf8");
		assert.ok(connectorsSrc.includes("computeTransitiveReduction"), "folio-connectors must use computeTransitiveReduction");
	});

	it("computes transitive-reduced intra-chapter Bezier edges (skipping redundant A -> C when A -> B -> C exists)", () => {
		const uA = makeUnit({ id: "u_a", slug: "a", title: "Step A", orderIndex: 0, status: "solid" });
		const uB = makeUnit({ id: "u_b", slug: "b", title: "Step B", orderIndex: 1, prereqIds: ["u_a"], status: "solid" });
		const uC = makeUnit({ id: "u_c", slug: "c", title: "Step C", orderIndex: 2, prereqIds: ["u_a", "u_b"] });

		const edges = computeIntraChapterEdges(["u_a", "u_b", "u_c"], [uA, uB, uC]);
		const ids = edges.map((e) => e.id).sort();
		assert.deepEqual(ids, ["u_a->u_b", "u_b->u_c"], "redundant shortcut u_a->u_c must be transitively reduced");
		assert.equal(edges.find((e) => e.id === "u_a->u_b")?.bothCompleted, true);
		assert.equal(edges.find((e) => e.id === "u_b->u_c")?.bothCompleted, false);
	});

	it("resolves architect chat citations directly to /curricula/:id?tab=discuss#message-...", async () => {
		const fakeFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					id: "chat_arch_1",
					title: "Mechanics",
					kind: "curriculum-architect",
					curriculumId: "curr_1",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);

		const outcome = await resolveMarkdownReferenceOutcome(
			{ kind: "chat", chatId: "chat_arch_1", messageId: "m_42", raw: "[chat:chat_arch_1#m_42]" },
			fakeFetch,
		);
		assert.equal(outcome.ok, true);
		if (outcome.ok) {
			assert.equal(outcome.href, "/curricula/curr_1?tab=discuss#message-m_42");
		}
	});

	it("renders CurriculumTopBar without 'Curriculum · ' prefix (R5) and exposes Folio | Syllabus toggle", () => {
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumTopBar
					curriculum={CURRICULUM}
					completedCount={3}
					totalUnits={6}
					nextUpcomingRevisitLabel={null}
					activeView="path"
					pathView="atlas"
					isNarrow={false}
					sources={[]}
					turns={[]}
					contextTokens={null}
					cliContextWindow={null}
					onSelectView={() => {}}
					onChangePathView={() => {}}
					onCommitRename={() => {}}
					onRequestDelete={() => {}}
					onRefreshSnapshot={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;
		assert.ok(html.includes("3 of 6 solid"), "TopBar must show progress count");
		assert.equal(html.includes("Curriculum · "), false, "R5: must drop redundant 'Curriculum · ' prefix");
		assert.ok(doc.querySelector('[data-testid="curriculum-layout-switch"]'), "Must render Folio | Syllabus switch");
		assert.ok(doc.querySelector('[data-testid="curriculum-more-menu"]'), "Must expose in-room overflow menu for Delete");
	});

	it("renders 1.1 step coordinates & hairline card framing in Folio, and readOnly parity in Syllabus", () => {
		const u1 = makeUnit({ id: "u1", slug: "kinematics", title: "Kinematics", orderIndex: 0, status: "solid" });
		const u2 = makeUnit({ id: "u2", slug: "forces", title: "Forces", orderIndex: 1, prereqIds: ["u1"] });

		const folioHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumAtlas
					curriculumId="curr_1"
					milestones={[MILESTONE]}
					units={[u1, u2]}
					upNextUnitIds={["u2"]}
					selectedUnitId={null}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const folioDoc = parseHTML(folioHtml).document;
		assert.equal(folioDoc.querySelector('[data-testid="folio-step-coord-kinematics"]')?.textContent, "1.1");
		assert.equal(folioDoc.querySelector('[data-testid="folio-step-coord-forces"]')?.textContent, "1.2");
		assert.ok(folioHtml.includes("border-[var(--line)]/65"), "Resting Folio cards must have calm hairline framing");

		const syllabusReadOnlyHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumMobileAccordion
					curriculumId="curr_1"
					milestones={[MILESTONE]}
					units={[u1, u2]}
					upNextUnitIds={["u2"]}
					selectedUnitId={null}
					dueRevisitCount={1}
					onJumpToRevisit={() => {}}
					onLaunchUnit={() => {}}
					readOnly
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const sylDoc = parseHTML(syllabusReadOnlyHtml).document;
		assert.equal(sylDoc.querySelector('[data-testid="syllabus-desk-launch"]'), null, "readOnly Syllabus hides launch CTA");
		assert.equal(sylDoc.querySelector('[data-testid="accordion-revisit-jump"]'), null, "readOnly Syllabus hides revisit chip");
	});

	it("surfaces visible Discuss this step, diagnostic misconceptions, and banked problems in Step Sheet", () => {
		const unit = makeUnit({
			id: "u2",
			slug: "forces",
			title: "Forces",
			diagnosticState: { misconceptions: ["Confuses mass with weight"] },
		});
		const problem: CurriculumProblem = {
			id: "prob_1",
			curriculumId: "curr_1",
			unitId: "u2",
			origin: "banked",
			kind: "problem",
			label: "Problem 2.1",
			title: "Inclined plane tension",
			statement: "Find the tension.",
			mode: "composition",
			difficulty: "core",
			usageHint: "practice",
			modelSolution: "T = mg sin(theta)",
			sourceId: null,
			corpusProblemId: null,
			objectiveIds: [],
			orderIndex: 0,
			usedInLesson: false,
			attemptsCount: 1,
			solvedCleanCount: 1,
			lastOutcome: "solved",
			lastRung: "R0",
			lastMissClass: null,
			lastAttemptedAt: NOW,
			createdAt: NOW,
			updatedAt: NOW,
		};

		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={1}
					unit={unit}
					allUnits={[unit]}
					upNextUnitIds={[unit.id]}
					sessions={[]}
					unitProblems={[problem]}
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
		assert.ok(doc.querySelector('[data-testid="step-discuss-action"]'), "Visible Discuss this step button must render");
		assert.ok(doc.querySelector('[data-testid="step-diagnostic-notes"]'), "Diagnostic misconceptions block must render");
		assert.ok(html.includes("Confuses mass with weight"));
		const probToggle = doc.querySelector('[data-testid="step-problems-toggle"]');
		assert.ok(probToggle, "Banked problems disclosure must render");
		assert.ok(probToggle.textContent?.includes("1 of 1 solved"));

		const sidebarSrc = fs.readFileSync(path.resolve("components/curricula/curriculum-step-sidebar.tsx"), "utf8");
		assert.ok(sidebarSrc.includes('wcoTopClearance={sidebarMode === "overlay"}'), "Inline Step Sheet must omit WCO top void");
		assert.ok(sidebarSrc.includes("retainedUnit"), "Step Sheet must retain previous unit during close glide");
		assert.ok(sidebarSrc.includes("initialWidthPx={initialWidthPx}"), "Step Sheet must forward SSR initialWidthPx");
	});
});
