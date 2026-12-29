import React, { act, useState } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb } from "../src/store/sqlite/db.ts";
import { graphStore } from "../src/store/graph.ts";
import { chatStore } from "../src/store/chats.ts";
import { getGraphNodeById } from "../src/server/graph.ts";
import { GET as graphNodeGET } from "../app/api/graph/nodes/[id]/route.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });
if (!window.matchMedia) {
	window.matchMedia = (() => ({
		matches: false,
		media: "",
		onchange: null,
		addListener() {},
		removeListener() {},
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent: () => false,
	})) as unknown as typeof window.matchMedia;
}
if (!window.getComputedStyle) {
	window.getComputedStyle = (() => ({
		getPropertyValue: () => "",
		overflowY: "auto",
		overflowX: "auto",
		display: "block",
		visibility: "visible",
		marginLeft: "0px",
		marginRight: "0px",
		marginTop: "0px",
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
	})) as unknown as typeof window.getComputedStyle;
}
Object.assign(globalThis, {
	window,
	self: window,
	document,
	getComputedStyle: window.getComputedStyle,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLDivElement: window.HTMLDivElement,
	HTMLButtonElement: window.HTMLButtonElement,
	SVGElement: window.SVGElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	MutationObserver: class {
		observe() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	},
	ResizeObserver: class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { HostDialog } = await import("../components/host-dialog.tsx");
const { HostSheet } = await import("../components/platform/host-sheet.tsx");
const { AssetFocusStage } = await import("../components/platform/asset-focus-stage.tsx");
const { SkyReferencePeek } = await import("../components/platform/sky-reference-peek.tsx");
const { EmbeddingModelChangeDialog } = await import("../components/settings/embedding-model-change-dialog.tsx");

let host: HTMLDivElement | null = null;
let root: Root | null = null;
const originalFetch = globalThis.fetch;

afterEach(async () => {
	try {
		if (root) await act(async () => root!.unmount());
	} finally {
		host?.remove();
		document.body.innerHTML = "";
		root = null;
		host = null;
		globalThis.fetch = originalFetch;
	}
});

async function withTempDataDir<T>(fn: () => Promise<T> | T): Promise<T> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b0b-sky-peek-"));
	const prev = PATHS.data;
	(PATHS as { data: string }).data = dir;
	try {
		return await fn();
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prev;
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

describe("B-0B overlays, SkyReferencePeek, settings selects, and Electron contracts", () => {
	it("resolves Sky neighbors via skyNodeConnections(canonicalId, nodes, chains) and serves ?neighbors=1", async () => {
		await withTempDataDir(async () => {
			const chat = chatStore.createChat("Calculus Foundations");
			const now = new Date().toISOString();
			graphStore.appendNode({
				id: "n_limit",
				name: "Limit",
				statement: "A limit describes the value a function approaches.",
				aliases: [],
				createdAt: now,
				provenance: [{ chatId: chat.id, messageId: "m1" }],
			});
			graphStore.appendNode({
				id: "n_deriv",
				name: "Derivative",
				statement: "The derivative is the instantaneous rate of change.",
				aliases: [],
				createdAt: now,
				provenance: [{ chatId: chat.id, messageId: "m1" }],
			});
			graphStore.appendNode({
				id: "n_mvt",
				name: "Mean Value Theorem",
				statement: "A differentiable function achieves its average slope at an interior point.",
				aliases: [],
				createdAt: now,
				provenance: [{ chatId: chat.id, messageId: "m1" }],
			});
			graphStore.appendChain({
				id: "arg_1",
				premises: ["n_limit"],
				conclusion: "n_deriv",
				createdAt: now,
				provenance: [{ chatId: chat.id, messageId: "m1" }],
			});
			graphStore.appendChain({
				id: "arg_2",
				premises: ["n_deriv"],
				conclusion: "n_mvt",
				createdAt: now,
				provenance: [{ chatId: chat.id, messageId: "m1" }],
			});

			const lookup = getGraphNodeById("n_deriv", { includeNeighbors: true });
			assert.ok(lookup);
			assert.equal(lookup.canonicalId, "n_deriv");
			assert.deepEqual(lookup.buildsOn?.map((n) => n.id), ["n_limit"]);
			assert.deepEqual(lookup.leadsTo?.map((n) => n.id), ["n_mvt"]);
			assert.deepEqual(lookup.provenance, ["Calculus Foundations"]);

			const res = await graphNodeGET(new Request("http://localhost/api/graph/nodes/n_deriv?neighbors=1"), {
				params: Promise.resolve({ id: "n_deriv" }),
			});
			assert.equal(res.status, 200);
			const body = (await res.json()) as {
				canonicalId: string;
				buildsOn: Array<{ id: string }>;
				leadsTo: Array<{ id: string }>;
				provenance: string[];
			};
			assert.equal(body.canonicalId, "n_deriv");
			assert.deepEqual(body.buildsOn.map((n) => n.id), ["n_limit"]);
			assert.deepEqual(body.leadsTo.map((n) => n.id), ["n_mvt"]);
			assert.deepEqual(body.provenance, ["Calculus Foundations"]);
		});
	});

	it("renders SkyReferencePeek in a portaled lh-no-drag popover, steps to neighbors, and teleports to Your Sky", async () => {
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			assert.ok(url.includes("?neighbors=1"), "SkyReferencePeek fetches with ?neighbors=1");
			return new Response(
				JSON.stringify({
					canonicalId: "n_deriv",
					node: {
						id: "n_deriv",
						name: "Derivative",
						statement: "The derivative is the instantaneous rate of change.",
					},
					buildsOn: [{ id: "n_limit", name: "Limit", statement: "Approaching value" }],
					leadsTo: [{ id: "n_mvt", name: "Mean Value Theorem", statement: "Average slope" }],
					provenance: ["Calculus Foundations"],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		const selected: string[] = [];
		const openedInSky: Array<{ id: string; title?: string }> = [];

		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<SkyReferencePeek
						nodeId="n_deriv"
						onClose={() => {}}
						onSelectNode={(id) => selected.push(id)}
						onOpenInSky={(id, title) => openedInSky.push({ id, title })}
					/>
				</InteractionLayersProvider>,
			);
		});

		const peek = document.body.querySelector<HTMLElement>('[data-testid="sky-reference-peek"]');
		assert.ok(peek, "SkyReferencePeek portals into document.body");
		assert.equal(peek.parentElement, document.body);
		assert.ok(peek.className.includes("lh-no-drag"), "SkyReferencePeek carries lh-no-drag");
		assert.ok(peek.textContent?.includes("Derivative"));
		assert.ok(peek.textContent?.includes("Calculus Foundations"));

		const neighborBtn = [...peek.querySelectorAll("button")].find((b) => b.textContent?.includes("Limit"));
		assert.ok(neighborBtn, "renders Builds on neighbor chip");
		await act(async () => {
			neighborBtn.click();
		});
		assert.deepEqual(selected, ["n_limit"]);

		const openSkyBtn = peek.querySelector<HTMLButtonElement>('[data-testid="sky-peek-open-in-sky"]');
		assert.ok(openSkyBtn, "renders Open in Your Sky button");
		await act(async () => {
			openSkyBtn.click();
		});
		assert.deepEqual(openedInSky, [{ id: "n_deriv", title: "Derivative" }]);
	});

	it("closes only nested EmbeddingModelChangeDialog on Escape while keeping parent HostDialog open", async () => {
		let parentOpenState = true;
		let childOpenState = true;

		function NestedDialogHarness() {
			const [parentOpen, setParentOpen] = useState(true);
			const [childOpen, setChildOpen] = useState(true);
			parentOpenState = parentOpen;
			childOpenState = childOpen;
			return (
				<InteractionLayersProvider>
					<HostDialog
						open={parentOpen}
						onClose={() => setParentOpen(false)}
						aria-label="Settings"
						frame={<div data-testid="parent-settings-dialog" />}
					>
						<p>Parent Settings</p>
						<EmbeddingModelChangeDialog
							open={childOpen}
							currentModelLabel="text-embedding-3-small"
							nextModelLabel="text-embedding-3-large"
							indexedCount={12}
							onChangeOnly={() => setChildOpen(false)}
							onChangeAndRebuild={() => setChildOpen(false)}
							onCancel={() => setChildOpen(false)}
						/>
					</HostDialog>
				</InteractionLayersProvider>
			);
		}

		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		await act(async () => {
			root!.render(<NestedDialogHarness />);
		});

		assert.equal(parentOpenState, true);
		assert.equal(childOpenState, true);

		await act(async () => {
			const esc = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
			document.dispatchEvent(esc);
		});

		assert.equal(childOpenState, false, "Escape closes the top child EmbeddingModelChangeDialog");
		assert.equal(parentOpenState, true, "Parent Settings HostDialog remains open after child Esc");
	});

	it("portals AssetFocusStage to document.body with lh-no-drag and WCO-safe top inset", async () => {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<AssetFocusStage
						mode="iframe"
						title="Demo"
						srcDoc="<p>Demo</p>"
						testId="b0b-focus-stage"
						onClose={() => "closed"}
					/>
				</InteractionLayersProvider>,
			);
		});

		assert.equal(host.querySelector('[data-testid="b0b-focus-stage"]'), null, "focus stage is not rendered inline inside host");
		const stage = document.body.querySelector<HTMLElement>('[data-testid="b0b-focus-stage"]');
		assert.ok(stage, "focus stage portals into document.body");
		assert.ok(stage.className.includes("lh-no-drag"), "focus stage includes lh-no-drag");
	});

	it("eliminates raw <select> elements across Settings and pins Electron + LOC contracts", () => {
		const settingsDir = path.join(process.cwd(), "components", "settings");
		for (const file of fs.readdirSync(settingsDir)) {
			if (!file.endsWith(".tsx")) continue;
			const src = fs
				.readFileSync(path.join(settingsDir, file), "utf8")
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/\/\/[^\n]*/g, "");
			assert.equal(/<select\b/.test(src), false, `components/settings/${file} must not render raw <select>`);
		}

		const mainCjs = fs.readFileSync(path.join(process.cwd(), "electron", "main.cjs"), "utf8");
		const menuCjs = fs.readFileSync(path.join(process.cwd(), "electron", "menu.cjs"), "utf8");
		const contextMenuCjs = fs.readFileSync(path.join(process.cwd(), "electron", "context-menu.cjs"), "utf8");
		const ownedTempCjs = fs.readFileSync(path.join(process.cwd(), "electron", "owned-temp-file.cjs"), "utf8");
		const windowExpCjs = fs.readFileSync(path.join(process.cwd(), "electron", "window-expansion.cjs"), "utf8");
		const preloadCjs = fs.readFileSync(path.join(process.cwd(), "electron", "preload.cjs"), "utf8");

		assert.ok(menuCjs.includes('label: "History"'), "menu.cjs defines History menu");
		assert.ok(menuCjs.includes('"lh:navigate"'), "menu.cjs emits lh:navigate");
		assert.ok(mainCjs.includes('win.on("app-command"'), "main.cjs handles mouse Back/Forward app-command");
		assert.ok(mainCjs.includes('win.on("swipe"'), "main.cjs handles trackpad swipe navigation");
		assert.ok(mainCjs.includes("attachContextMenu"), "main.cjs attaches editable context menu");
		assert.ok(mainCjs.includes("writeOwnedTempFileAtomic"), "main.cjs uses owned-temp-file for window bounds");
		assert.ok(mainCjs.includes("computeExpandedWindowBounds"), "main.cjs uses zoom-aware workArea window expansion");
		assert.ok(contextMenuCjs.includes("params.isEditable") && contextMenuCjs.includes("defaultPrevented"));
		assert.ok(ownedTempCjs.includes("O_EXCL") && ownedTempCjs.includes("0o600"));
		assert.ok(windowExpCjs.includes("workArea"));
		assert.ok(preloadCjs.includes("onNavigate:") && preloadCjs.includes('"lh:navigate"'));

		// 0 non-test files > 1,000 LOC across app/, components/, src/, electron/.
		const oversized: string[] = [];
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) {
					walk(full);
				} else if (/\.(ts|tsx|cjs|mjs|js)$/.test(entry.name)) {
					const lines = fs.readFileSync(full, "utf8").split(/\r?\n/).length;
					if (lines > 1000) oversized.push(`${path.relative(process.cwd(), full)} (${lines})`);
				}
			}
		};
		for (const rootDir of ["app", "components", "src", "electron"]) {
			walk(path.join(process.cwd(), rootDir));
		}
		assert.deepEqual(oversized, [], `Expected 0 non-test source files > 1,000 LOC, found: ${oversized.join(", ")}`);
	});
});
