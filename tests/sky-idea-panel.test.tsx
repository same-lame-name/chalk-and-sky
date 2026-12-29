import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { SkyIdeaPanel } from "../components/sky/sky-idea-panel.tsx";
import { updateNodeContent } from "../src/core/graph-deletion.ts";
import type { GraphNode, GraphStore } from "../src/core/index.ts";

function makeNode(id: string, name: string, statement: string, extra?: Partial<GraphNode>): GraphNode {
	return {
		id,
		name,
		statement,
		aliases: [],
		createdAt: "2026-11-27T00:00:00Z",
		provenance: [{ chatId: "chat1", messageId: "m1" }],
		...extra,
	};
}

describe("updateNodeContent (inline idea edit core)", () => {
	it("updates the defining first line and preserves later link-append aliases and provenance", () => {
		let ledgerNodes: GraphNode[] = [
			makeNode("n1", "Old name", "Old statement.", {
				aliases: ["First phrasing"],
				provenance: [{ chatId: "chat1", messageId: "m1" }],
			}),
			makeNode("n1", "Old name", "Second encounter phrasing", {
				aliases: ["Another alias"],
				provenance: [{ chatId: "chat2", messageId: "m2" }],
			}),
			makeNode("n2", "Other idea", "Unchanged."),
		];
		const stubStore = {
			readNodes: () => ledgerNodes,
			rewriteLedgers: (next: { nodes?: GraphNode[] }) => {
				if (next.nodes) ledgerNodes = next.nodes;
			},
		} as unknown as GraphStore;

		const updated = updateNodeContent(stubStore, "n1", {
			name: "Refined name",
			statement: "Refined explanation.",
		});

		assert.ok(updated);
		assert.equal(updated.name, "Refined name");
		assert.equal(updated.statement, "Refined explanation.");
		assert.deepEqual(updated.aliases, ["First phrasing", "Second encounter phrasing", "Another alias"]);
		assert.deepEqual(updated.provenance, [
			{ chatId: "chat1", messageId: "m1" },
			{ chatId: "chat2", messageId: "m2" },
		]);
		assert.equal(ledgerNodes[0]!.name, "Refined name");
		assert.equal(ledgerNodes[0]!.statement, "Refined explanation.");
		assert.equal(ledgerNodes[1]!.statement, "Second encounter phrasing", "link-append line preserved");
		assert.equal(ledgerNodes[2]!.name, "Other idea", "unrelated idea untouched");
		assert.equal(updateNodeContent(stubStore, "missing", { name: "X", statement: "Y" }), null);
	});
});

describe("SkyIdeaPanel (unified right SidebarPanel companion)", () => {
	const premise = makeNode("n_prev", "Wavefront relaxation", "Edges relax in order of distance.");
	const target = makeNode("n_target", "Dijkstra intuition", "Always settle the nearest unsettled vertex.");
	const conclusion = makeNode("n_next", "BFS equivalence", "Unit weights reduce priority queue to FIFO.");

	it("renders inside SidebarPanel, fixes size-full prose void, and consolidates practice scope cleanly", () => {
		const html = renderToStaticMarkup(
			<SkyIdeaPanel
				selected={{ node: target, sourceIds: ["chat1", "src_notes"] }}
				connections={{
					buildsOn: [premise],
					leadsTo: [conclusion],
					chainIds: ["n_prev", "n_target", "n_next"],
				}}
				sessions={{ chat1: "Dijkstra algorithm, intuition" }}
				fileSources={{ src_notes: "notes/graphs.md" }}
				mode="inline"
				mounted
				onClose={() => {}}
				onFocusIdea={() => {}}
				onRequestDelete={() => {}}
				onUpdated={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="node-detail-sheet"'));
		assert.ok(html.includes('data-sidebar-side="right"'));
		assert.ok(html.includes('data-sidebar-open="true"'));
		assert.ok(html.includes('data-testid="sidebar-collapse-right"'));
		assert.ok(!html.includes("Idea in your sky"), "no eyebrow kicker above heading per craft-floor");
		assert.ok(html.includes("!h-auto"), "overrides ToolContentResponse size-full void");
		assert.ok(html.includes("Builds on"));
		assert.ok(html.includes('data-testid="sky-link-n_prev"'));
		assert.ok(html.includes("Leads to"));
		assert.ok(html.includes('data-testid="sky-link-n_next"'));
		assert.ok(html.includes("Where you learned this"));
		assert.ok(html.includes("Dijkstra algorithm, intuition"));
		assert.ok(html.includes("notes/graphs.md"));
		assert.ok(html.includes("Practice this"));
		assert.ok(html.includes("Teach me more"));
		assert.ok(!html.includes('data-testid="sky-practice-chain"'));
		assert.ok(!html.includes("connected chain"));
		assert.ok(html.includes('data-testid="sky-practice-menu-trigger"'));
		assert.ok(html.includes('data-testid="sky-idea-edit"'));
		assert.ok(html.includes('data-testid="sky-idea-menu-button"'));
	});

	it("opens upward practice scope menu on client trigger click with plain-English options", async () => {
		const { window, document } = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
		const globals = {
			window,
			self: window,
			document,
			HTMLElement: window.HTMLElement,
			Element: window.Element,
			Node: window.Node,
			CustomEvent: window.CustomEvent,
			PointerEvent: window.Event,
			requestAnimationFrame: (cb: FrameRequestCallback) => {
				cb(0);
				return 1;
			},
			cancelAnimationFrame: () => {},
			IS_REACT_ACT_ENVIRONMENT: true,
		};
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		Object.assign(globalThis, globals);
		const root = createRoot(document.querySelector("#root")!);
		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<SkyIdeaPanel
							selected={{ node: target, sourceIds: ["chat1"] }}
							connections={{
								buildsOn: [premise],
								leadsTo: [conclusion],
								chainIds: ["n_prev", "n_target", "n_next"],
							}}
							sessions={{ chat1: "Dijkstra algorithm, intuition" }}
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
			});

			const trigger = document.querySelector<HTMLButtonElement>('[data-testid="sky-practice-menu-trigger"]');
			assert.ok(trigger);
			await act(async () => {
				trigger.click();
			});

			const menu = document.querySelector('[data-testid="sky-practice-menu"]');
			assert.ok(menu, "renders upward MenuShell on trigger click");
			const single = menu.querySelector<HTMLAnchorElement>('[data-testid="sky-practice-single"]');
			const related = menu.querySelector<HTMLAnchorElement>('[data-testid="sky-practice-related"]');
			assert.equal(single?.textContent?.trim(), "Just this idea");
			assert.equal(related?.textContent?.trim(), "All 3 related ideas");
			assert.ok(related?.getAttribute("href")?.includes("seed=n_prev%2Cn_target%2Cn_next"));
			assert.ok(!menu.textContent?.includes("connected chain"));
		} finally {
			await act(async () => root.unmount());
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("omits practice scope split trigger and connections section on standalone ideas", () => {
		const html = renderToStaticMarkup(
			<SkyIdeaPanel
				selected={{ node: target, sourceIds: [] }}
				connections={{ buildsOn: [], leadsTo: [], chainIds: ["n_target"] }}
				sessions={{}}
				fileSources={{}}
				mode="inline"
				mounted
				onClose={() => {}}
				onFocusIdea={() => {}}
				onRequestDelete={() => {}}
				onUpdated={() => {}}
			/>,
		);

		assert.ok(!html.includes('data-testid="sky-idea-connections"'));
		assert.ok(!html.includes('data-testid="sky-practice-menu-trigger"'));
		assert.ok(!html.includes('data-testid="sky-practice-menu"'));
		assert.ok(html.includes("No lessons recorded yet."));
	});

	it("renders inline edit inputs cleanly when editing", () => {
		const html = renderToStaticMarkup(
			<SkyIdeaPanel
				selected={{ node: target, sourceIds: [] }}
				connections={{ buildsOn: [], leadsTo: [], chainIds: ["n_target"] }}
				sessions={{}}
				fileSources={{}}
				mode="inline"
				mounted
				defaultEditing
				onClose={() => {}}
				onFocusIdea={() => {}}
				onRequestDelete={() => {}}
				onUpdated={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="sky-idea-name-input"'));
		assert.ok(html.includes('data-testid="sky-idea-statement-input"'));
		assert.ok(html.includes('data-testid="sky-idea-save"'));
		assert.ok(html.includes('data-testid="sky-idea-cancel"'));
	});
});
