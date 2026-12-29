import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb, closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { graphStore } from "../src/store/graph.ts";
import { chatStore } from "../src/store/chats.ts";
import { recordSkyEvidenceBatch } from "../src/store/sky-evidence.ts";
import { formatClusterDisplayLabel } from "../src/core/session-clusters.ts";
import { GET as graphNodeGET } from "../app/api/graph/nodes/[id]/route.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { SkySpatialControls } from "../components/sky/sky-header.tsx";
import { SkyIdeaPanel } from "../components/sky/sky-idea-panel.tsx";
import { DemoSheet } from "../components/artifacts/demo-card.tsx";
import { MermaidOverlay } from "../components/session-overlay.tsx";
import { PlanPopup } from "../components/plan-block.tsx";
import type { GraphNode, SkyNodeEvidenceSummary } from "../src/core/contracts/graph.ts";

let tmpDir: string | null = null;
const originalDataDir = PATHS.data;

function useTempWorkbench(): string {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ws4-sky-"));
	(PATHS as { data: string }).data = tmpDir;
	closeWorkbenchDb();
	return tmpDir;
}

afterEach(() => {
	closeWorkbenchDb();
	(PATHS as { data: string }).data = originalDataDir;
	if (tmpDir) {
		closeWorkbenchDbsUnder(tmpDir);
		fs.rmSync(tmpDir, { recursive: true, force: true });
		tmpDir = null;
	}
});

describe("UI-WS4 Pillars 5–6 — Your Sky Spatial Craft, Evidence & Complete AssetFocusStage Rollout", () => {
	it("normalizes bare generic lesson cluster titles to 'Independent lessons' without touching real titles", () => {
		assert.equal(formatClusterDisplayLabel("lesson", false), "Independent lessons");
		assert.equal(formatClusterDisplayLabel("Lesson", false), "Independent lessons");
		assert.equal(formatClusterDisplayLabel("Untitled session", false), "Independent lessons");
		assert.equal(formatClusterDisplayLabel("Mechanics", false), "Mechanics");
		assert.equal(formatClusterDisplayLabel("lesson", true), "lesson");
		assert.equal(formatClusterDisplayLabel(null, false), null);
	});

	it("returns two-plane sky_node_evidence from GET /api/graph/nodes/[id]?evidence=1 and renders it in SkyIdeaPanel", async () => {
		useTempWorkbench();
		const chat = chatStore.createChat("Orbital Mechanics", "teach");
		const now = new Date().toISOString();
		const node: GraphNode = {
			id: "node_kepler",
			name: "Kepler's Second Law",
			statement: "Equal areas in equal times.",
			aliases: [],
			provenance: [{ chatId: chat.id, messageId: "m_1" }],
			createdAt: now,
		};
		graphStore.appendNode(node);
		recordSkyEvidenceBatch([
			{
				nodeId: node.id,
				chatId: chat.id,
				toolCallId: "tc_p1",
				sourceKind: "practice_conclude",
				outcome: "solved",
				rung: "R0",
				createdAt: now,
			},
			{
				nodeId: node.id,
				chatId: chat.id,
				toolCallId: "tc_l1",
				sourceKind: "lesson_check",
				outcome: "solved",
				createdAt: now,
			},
		]);

		const res = await graphNodeGET(new Request(`http://localhost/api/graph/nodes/${node.id}?evidence=1`), {
			params: Promise.resolve({ id: node.id }),
		});
		assert.equal(res.status, 200);
		const body = (await res.json()) as { evidence: SkyNodeEvidenceSummary | null };
		assert.ok(body.evidence, "evidence payload must be attached when ?evidence=1");
		assert.equal(body.evidence.practiceCount, 1);
		assert.equal(body.evidence.cleanSolves, 1);
		assert.equal(body.evidence.lessonCheckCount, 1);
		assert.equal(body.evidence.lessonChecksPassed, 1);

		const panelHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SkyIdeaPanel
					selected={{ node, sourceIds: ["chat_1"] }}
					connections={{ buildsOn: [], leadsTo: [], chainIds: [] }}
					evidence={body.evidence}
					sessions={{ chat_1: "Orbital Mechanics" }}
					fileSources={{}}
					mode="inline"
					mounted
					onClose={() => {}}
					onFocusIdea={() => {}}
					onRequestDelete={() => {}}
					onUpdated={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(panelHtml).document;
		const evEl = doc.querySelector('[data-testid="sky-idea-evidence"]');
		assert.ok(evEl, "SkyIdeaPanel must render two-plane Understanding section");
		assert.ok(evEl.textContent?.includes("1 clean solve"));
		assert.ok(evEl.textContent?.includes("1 of 1 passed"));
	});

	it("renders SkySpatialControls zoom capsule without permanent canvas legend, uses BOARD_DOCK & InteractionLayers z-index", () => {
		const html = renderToStaticMarkup(
			<SkySpatialControls zoomPercent={125} onZoomOut={() => {}} onZoomFit={() => {}} onZoomIn={() => {}} />,
		);
		const doc = parseHTML(html).document;
		assert.ok(doc.querySelector('[data-testid="sky-zoom-controls"]'));
		assert.equal(doc.querySelector('[data-testid="sky-zoom-fit"]')?.textContent, "125%");
		assert.equal(doc.querySelector('[data-testid="sky-spatial-legend"]'), null);

		const barSrc = fs.readFileSync(path.resolve("components/sky/sky-command-bar.tsx"), "utf8");
		assert.ok(barSrc.includes("BOARD_DOCK"), "SkyCommandBar must align to BOARD_DOCK");
		assert.equal(barSrc.includes("max-w-[48rem]"), false, "SkyCommandBar must drop hardcoded max-w-[48rem]");

		const filterSrc = fs.readFileSync(path.resolve("components/sky/graph-folder-filter.tsx"), "utf8");
		assert.ok(filterSrc.includes("INTERACTION_LAYER_Z_BASE + popupLayer.order"));
		assert.equal(filterSrc.includes("z-20"), false, "GraphFolderFilterControl must drop hardcoded z-20");
	});

	it("migrates DemoSheet, MermaidOverlay, and PlanPopup onto WCO-safe AssetFocusStage & retires legacy shells", () => {
		assert.equal(
			fs.existsSync(path.resolve("components/session-pan-zoom-overlay.tsx")),
			false,
			"components/session-pan-zoom-overlay.tsx must be deleted",
		);
		const hostSheetSrc = fs.readFileSync(path.resolve("components/platform/host-sheet.tsx"), "utf8");
		assert.equal(hostSheetSrc.includes("drawer-right"), false, "HostSheet must retire drawer-right");

		const demoHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<DemoSheet
					title="Pendulum"
					html="<p>hi</p>"
					srcDoc="<p>hi</p>"
					inverted={false}
					onToggleInverted={() => {}}
					onClose={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(demoHtml.includes('data-testid="demo-sheet"'));
		assert.ok(demoHtml.includes("data-asset-focus-stage"));
		assert.ok(demoHtml.includes("--lh-focus-stage-top"));

		const mermaidHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<MermaidOverlay
					svg='<svg viewBox="0 0 100 60"><rect width="100" height="60"/></svg>'
					title="Figure"
					caption="Sample"
					canTogglePlate
					onTogglePlate={() => {}}
					onDownload={() => {}}
					onClose={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(mermaidHtml.includes('data-testid="mermaid-overlay"'));
		assert.ok(mermaidHtml.includes("data-asset-focus-stage"));
		assert.ok(mermaidHtml.includes('data-testid="mermaid-overlay-caption"'));
		assert.ok(mermaidHtml.includes('data-testid="asset-focus-zoom-capsule"'));

		const planHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<PlanPopup messages={[]} onClose={() => {}} />
			</InteractionLayersProvider>,
		);
		assert.ok(planHtml.includes('data-testid="plan-popup"'));
		assert.ok(planHtml.includes("data-asset-focus-stage"));
		assert.ok(planHtml.includes('data-testid="plan-legend"'));
	});
});
