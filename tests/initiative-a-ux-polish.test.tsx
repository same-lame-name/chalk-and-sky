/**
 * Initiative A UX Polish regression pins:
 * 1. `EmbeddingsSection` uses shared Settings primitives (`SettingsGroup`,
 *    `SettingsMenuTrigger`, `RefreshActionButton`) and hides custom model override
 *    behind `Show advanced settings`.
 * 2. `RoomRail` and `NarrowRoomNav` surface discoverable `Search` controls (`Ctrl+K`).
 * 3. `starSimilarityOverlap` / `findLikelyDuplicateStar` flag near-duplicates for
 *    `SkyIdeaPanel` and distinct-concept warnings (`sky-merge-unrelated-warning`)
 *    for `SkyMergeDialog`.
 * 4. `sky_search` emits `[sky:<id>]` citation tokens so tutor replies render clickable pills.
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";

import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { RoomRail } from "../components/room-rail.tsx";
import { NarrowRoomNav } from "../components/sidebar/room-rail-connected.tsx";
import { EmbeddingsSection } from "../components/settings/embeddings-section.tsx";
import { SkyMergeDialog } from "../components/sky/sky-merge-dialog.tsx";
import { findLikelyDuplicateStar, starSimilarityOverlap } from "../components/sky/sky-helpers.ts";
import { SessionModel } from "../components/room/session-model.ts";
import { EMBEDDING_MODEL_CATALOG, findEmbeddingCatalogEntry, formatSearchSnippet, type GraphNode, type LhMessage } from "../src/core/index.ts";

function makeNode(id: string, name: string, statement: string, aliases: string[] = []): GraphNode {
	return {
		id,
		name,
		statement,
		aliases,
		createdAt: "2026-12-14T00:00:00.000Z",
		provenance: [],
	};
}

describe("Initiative A UX Polish — EmbeddingsSection shared primitives", () => {
	it("renders SettingsGroup, searchable Embedding model trigger, and shared RefreshActionButton with advanced inputs collapsed by default", () => {
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<EmbeddingsSection
					embeddings={{ enabled: true, provider: "google", model: "gemini-embedding-001" }}
					onSectionChange={() => true}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;

		assert.ok(doc.querySelector('[data-testid="embeddings-section"]'));
		assert.ok(doc.querySelector('[data-testid="embeddings-model-trigger"]'), "uses SettingsMenuTrigger for model picker");
		assert.ok(doc.querySelector('[data-testid="embeddings-rebuild-button"]'), "uses shared RefreshActionButton");
		assert.ok(doc.querySelector('[data-testid="embeddings-advanced-toggle"]'), "includes Show advanced settings toggle");
		assert.equal(doc.querySelector('[data-testid="embeddings-model-input"]'), null, "custom model ID stays tucked under advanced");
		assert.ok(!html.includes("HYBRID SEMANTIC SEARCH"), "no mismatched uppercase kicker");
		assert.ok(html.includes("gemini-embedding-001"), "shows selected embedding model label");

		const match = findEmbeddingCatalogEntry("google", "gemini-embedding-001");
		assert.equal(match?.providerLabel, "Google");
		assert.ok(EMBEDDING_MODEL_CATALOG.length >= 10);
	});
});

describe("Initiative A UX Polish — Discoverable Search in RoomRail & NarrowRoomNav", () => {
	it("renders visible Search button in desktop RoomRail and narrow mobile nav", () => {
		const railHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<RoomRail
					pathname="/"
					activeSheet={null}
					mode="dark"
					onToggleLessons={() => {}}
					onTogglePractice={() => {}}
					onSearch={() => {}}
					onSettings={() => {}}
					onSwitchLights={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const railDoc = parseHTML(railHtml).document;
		const searchBtn = railDoc.querySelector('[data-testid="rail-search"]');
		assert.ok(searchBtn, "desktop RoomRail surfaces visible Search button");
		assert.ok((searchBtn.textContent ?? "").includes("Search"));

		const narrowHtml = renderToStaticMarkup(
			<NarrowRoomNav
				pathname="/"
				sheet={null}
				activeThemeMode="dark"
				onClose={() => {}}
				onNavigate={() => {}}
				onToggleSheet={() => {}}
				onSwitchLights={() => {}}
				onOpenSettings={() => {}}
				onSearch={() => {}}
			/>,
		);
		const narrowDoc = parseHTML(narrowHtml).document;
		const narrowSearch = narrowDoc.querySelector('[data-testid="narrow-rail-search"]');
		assert.ok(narrowSearch, "narrow mobile nav surfaces visible Search button");
		assert.ok((narrowSearch.getAttribute("class") ?? "").includes("h-11"));
	});
});

describe("Initiative A UX Polish — Sky duplicate detection & distinct-concept safeguard", () => {
	const gandiva = makeNode(
		"n_gandiva",
		"Savyasachi and the Gandiva",
		"Agni equips Arjuna with the Gandiva bow and two inexhaustible quivers at Khandava.",
	);
	const gandivaDup = makeNode(
		"n_gandiva_2",
		"Gandiva and Savyasachi",
		"Arjuna receives the celestial Gandiva bow at the burning of Khandava forest.",
	);
	const linearAlg = makeNode(
		"n_eigen",
		"Eigenvalue Decomposition",
		"A diagonalizable matrix factors into eigenvectors and eigenvalues.",
	);

	it("flags high-confidence near-duplicates and detects completely unrelated stars", () => {
		const dupOverlap = starSimilarityOverlap(gandiva, gandivaDup);
		assert.equal(dupOverlap.looksLikeDuplicate, true);
		assert.equal(dupOverlap.looksUnrelated, false);

		const unrelatedOverlap = starSimilarityOverlap(gandiva, linearAlg);
		assert.equal(unrelatedOverlap.looksLikeDuplicate, false);
		assert.equal(unrelatedOverlap.looksUnrelated, true);

		assert.deepEqual(findLikelyDuplicateStar(gandiva, [gandiva, linearAlg, gandivaDup]), {
			id: "n_gandiva_2",
			name: "Gandiva and Savyasachi",
		});
		assert.equal(findLikelyDuplicateStar(linearAlg, [gandiva, linearAlg, gandivaDup]), null);
	});

	it("shows a distinct-concept caution in SkyMergeDialog when an unrelated target star is pre-selected", async () => {
		const dom = parseHTML("<!doctype html><html><body></body></html>");
		Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
		const g = globalThis as Record<string, unknown>;
		const saved = {
			window: g.window,
			self: g.self,
			document: g.document,
			Element: g.Element,
			HTMLElement: g.HTMLElement,
			Node: g.Node,
			Event: g.Event,
			CustomEvent: g.CustomEvent,
			getComputedStyle: g.getComputedStyle,
			MutationObserver: g.MutationObserver,
			IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
		};
		const stubStyle = (() => ({
			getPropertyValue: () => "",
			marginLeft: "0px",
			marginRight: "0px",
			marginTop: "0px",
			paddingLeft: "0px",
			paddingRight: "0px",
			paddingTop: "0px",
			overflowY: "auto",
			overflowX: "auto",
		})) as unknown as typeof dom.window.getComputedStyle;
		dom.window.getComputedStyle = stubStyle;
		Object.assign(globalThis, {
			window: dom.window,
			self: dom.window,
			document: dom.document,
			Element: dom.window.Element,
			HTMLElement: dom.window.HTMLElement,
			Node: dom.window.Node,
			Event: dom.window.Event,
			CustomEvent: dom.window.CustomEvent,
			getComputedStyle: stubStyle,
			MutationObserver: class {
				observe() {}
				disconnect() {}
				takeRecords() {
					return [];
				}
			},
			IS_REACT_ACT_ENVIRONMENT: true,
		});
		const host = dom.document.createElement("div");
		dom.document.body.appendChild(host);
		const root = createRoot(host);
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			Response.json({ preview: { provenanceLinesMerged: 1, chainsRewritten: 0, chainsDropped: 0 } })) as typeof fetch;
		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<SkyMergeDialog
							open
							sourceNode={gandiva}
							candidates={[gandiva, gandivaDup, linearAlg]}
							initialTargetId={linearAlg.id}
							onClose={() => {}}
							onMerged={() => {}}
						/>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.ok(
				dom.document.body.innerHTML.includes("lh-no-drag"),
				"SkyMergeDialog carries lh-no-drag so Electron drag bands cannot swallow clicks",
			);
			assert.ok(
				dom.document.body.querySelector('[data-testid="sky-merge-unrelated-warning"]'),
				"unrelated target triggers distinct-idea caution",
			);

			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<SkyMergeDialog
							open
							sourceNode={gandiva}
							candidates={[gandiva, gandivaDup, linearAlg]}
							initialTargetId={gandivaDup.id}
							onClose={() => {}}
							onMerged={() => {}}
						/>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.equal(
				dom.document.body.querySelector('[data-testid="sky-merge-unrelated-warning"]'),
				null,
				"related duplicate target does not show false alarm",
			);
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => {
				root.unmount();
				await new Promise((r) => setTimeout(r, 15));
			});
			host.remove();
			for (const [k, v] of Object.entries(saved)) {
				if (v === undefined) delete g[k];
				else g[k] = v;
			}
		}
	});

	it("formatSearchSnippet strips markdown tables, headings, emphasis, citation URIs, and reference tokens into readable prose", () => {
		const raw =
			"### Gandiva [sky:n_1]\n[Tutor quote](lh-citation://v1/c/m?text=%7B%22value%22%3A%22gangaobjection%22%7D)\n| Idea | What it holds |\n| :--- | :--- |\n| **Savyasachi** | `n_1` bow |";
		const cleaned = formatSearchSnippet(raw);
		assert.ok(!cleaned.includes("###"));
		assert.ok(!cleaned.includes(":---"));
		assert.ok(!cleaned.includes("**"));
		assert.ok(!cleaned.includes("`"));
		assert.ok(!cleaned.includes("[sky:n_1]"));
		assert.ok(!cleaned.includes("lh-citation://"));
		assert.ok(!cleaned.includes("gangaobjection"));
		assert.ok(cleaned.includes("Savyasachi"));
	});
});

describe("Transcript stability — SessionModel tail-window preservation on long chats", () => {
	const makeMessages = (count: number): LhMessage[] =>
		Array.from({ length: count }, (_, i) => ({
			id: `msg_${i}`,
			role: i % 2 === 0 ? "user" : "assistant",
			timestamp: 1000 + i,
			content: [{ type: "text", text: `Message ${i}` }],
		})) as unknown as LhMessage[];

	it("never prepends hidden earlier messages during append-only adoption or windowed sync, and expands only on fullHistory", async () => {
		const full100 = makeMessages(100);
		const full101 = [
			...full100,
			{ id: "msg_100", role: "user", timestamp: 2000, content: [{ type: "text", text: "Hello" }] },
		] as unknown as LhMessage[];
		const full102 = [
			...full101,
			{ id: "msg_101", role: "assistant", timestamp: 2001, content: [{ type: "text", text: "Hi there" }] },
		] as unknown as LhMessage[];

		let serverRecord = full101;
		const model = new SessionModel({
			chatId: "chat_long",
			initialMessages: full100.slice(80),
			initialHasMore: true,
			fetch: async () => new Response(JSON.stringify({ messages: serverRecord }), { status: 200 }),
		});

		assert.equal(model.getState().canonicalMessages.length, 20);
		assert.equal(model.getState().canonicalMessages[0]!.id, "msg_80");

		// Turn-start append adoption must keep the tail window starting at msg_80 (0 prepended!)
		await model.readRecord({ adoption: "append" });
		assert.equal(model.getState().canonicalMessages.length, 21);
		assert.equal(model.getState().canonicalMessages[0]!.id, "msg_80");
		assert.equal(model.getState().canonicalMessages.at(-1)!.id, "msg_100");

		// Post-turn sync with preserveWindowStart keeps the tail window intact
		serverRecord = full102;
		await model.readRecord({ preserveWindowStart: true });
		assert.equal(model.getState().canonicalMessages.length, 22);
		assert.equal(model.getState().canonicalMessages[0]!.id, "msg_80");
		assert.equal(model.getState().canonicalMessages.at(-1)!.id, "msg_101");

		// Explicit fullHistory read (e.g., "Jump to latest" from earlier passage) expands all 102
		await model.readRecord({ fullHistory: true });
		assert.equal(model.getState().canonicalMessages.length, 102);
		assert.equal(model.getState().canonicalMessages[0]!.id, "msg_0");
	});
});
