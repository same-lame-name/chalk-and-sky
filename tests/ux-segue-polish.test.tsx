import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });

const storageMap = new Map<string, string>();
const mockStorage: Storage = {
	get length() { return storageMap.size; },
	clear() { storageMap.clear(); },
	getItem(k: string) { return storageMap.has(k) ? storageMap.get(k)! : null; },
	key(i: number) { return [...storageMap.keys()][i] ?? null; },
	removeItem(k: string) { storageMap.delete(k); },
	setItem(k: string, v: string) { storageMap.set(k, String(v)); },
};
Object.defineProperty(window, "sessionStorage", { configurable: true, value: mockStorage });
Object.defineProperty(window, "localStorage", { configurable: true, value: mockStorage });
Object.defineProperty(window, "location", {
	configurable: true,
	value: { origin: "http://localhost", href: "http://localhost/", pathname: "/", search: "", hash: "" },
});
Object.defineProperty(window, "history", {
	configurable: true,
	value: { state: {}, replaceState() {}, pushState() {} },
});
Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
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
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: mockStorage });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: mockStorage });
Object.assign(globalThis, {
	window,
	self: window,
	document,
	getComputedStyle: window.getComputedStyle,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLDivElement: window.HTMLDivElement,
	HTMLButtonElement: window.HTMLButtonElement,
	HTMLInputElement: window.HTMLInputElement,
	SVGElement: window.SVGElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { SkyReferencePeek } = await import("../components/platform/sky-reference-peek.tsx");
const { GlobalSearchDialog } = await import("../components/platform/global-search-dialog.tsx");
const { NavigationHistoryProvider, useNavigationHistory } = await import("../components/platform/navigation-history.tsx");
const { SettingsGroup } = await import("../components/settings/controls.tsx");
const { SidebarPanel } = await import("../components/sidebar-panel.tsx");
const { activate: activateCodingQuestions } = await import("../plugins/coding-questions/src/main.ts");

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
		storageMap.clear();
		globalThis.fetch = originalFetch;
	}
});

describe("UX & Craft Segue Polish (Items 1-8 + App-Wide Icon/Glyph Audit)", () => {
	it("Item 1: keeps Home AmbientSkyCanvas interactive (touch-none, no pointer-events-none)", () => {
		const src = fs.readFileSync(path.join(process.cwd(), "components", "sky", "ambient-sky-canvas.tsx"), "utf8");
		assert.equal(src.includes("pointer-events-none"), false, "Home sky canvas must accept drag/zoom events");
		assert.ok(src.includes("touch-none"), "Home sky canvas preserves touch-none for pan/zoom");
		assert.ok(src.includes("setRegionTuning"), "Home sky canvas forwards region tuning");
		assert.ok(src.includes("setPhysicsTuning"), "Home sky canvas forwards physics tuning");
	});

	it("Item 2: mounts NavigationArrows strictly once in AppShell, never inside individual rooms", () => {
		const sidebarSrc = fs.readFileSync(path.join(process.cwd(), "components", "sidebar.tsx"), "utf8");
		assert.ok(sidebarSrc.includes("<AppNavigationBar />"), "AppShell mounts single AppNavigationBar");

		const roomFiles = [
			"components/top-bar.tsx",
			"components/home/home.tsx",
			"app/knowledge/page.tsx",
			"components/new-session.tsx",
			"components/plugin-view.tsx",
		];
		for (const rel of roomFiles) {
			const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
			assert.equal(src.includes("<NavigationArrows"), false, `${rel} must not mount per-room NavigationArrows`);
		}
	});

	it("Item 3: renders SkyReferencePeek with wrapping prose, anchor positioning, back button, and quiet Open link", async () => {
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					canonicalId: "n_savyasachi",
					node: {
						id: "n_savyasachi",
						name: "Savyasachi and the Gandiva",
						statement: "Arjuna is Savyasachi, ambidextrous and able to shoot at full speed with either hand while drawing the Gandiva bow.",
					},
					buildsOn: [],
					leadsTo: [{ id: "n_layers", name: "Arjuna's three layers", statement: "Three layers of mastery" }],
					provenance: ["Comparing Arjuna and Meghanada"],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) as typeof fetch;

		let backClicks = 0;
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<SkyReferencePeek
						nodeId="n_savyasachi"
						anchorRect={{ left: 320, right: 440, top: 240, bottom: 264, width: 120, height: 24 }}
						canGoBack
						onBack={() => { backClicks++; }}
						onClose={() => {}}
						onSelectNode={() => {}}
						onOpenInSky={() => {}}
					/>
				</InteractionLayersProvider>,
			);
		});

		const peek = document.body.querySelector<HTMLElement>('[data-testid="sky-reference-peek"]');
		assert.ok(peek, "SkyReferencePeek mounts in document.body");
		assert.equal(peek.innerHTML.includes("whitespace-nowrap"), false, "statement must wrap without whitespace-nowrap horizontal scroll");
		assert.ok(peek.style.left, "anchored peek sets explicit left coordinate");

		const backBtn = peek.querySelector<HTMLButtonElement>('[data-testid="sky-peek-back"]');
		assert.ok(backBtn, "renders back button when stepping through neighbors");
		await act(async () => { backBtn.click(); });
		assert.equal(backClicks, 1);

		const openBtn = peek.querySelector<HTMLButtonElement>('[data-testid="sky-peek-open-in-sky"]');
		assert.ok(openBtn);
		assert.equal(openBtn.className.includes("bg-[var(--ink)]"), false, "Open in Your Sky is a quiet secondary action, not a primary ink pill");
	});

	it("Item 4: keeps GlobalSearchDialog free of raw path leaks, deduplicates recent rooms, and guards cross-route title updates", async () => {
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					chats: [
						{ id: "chat_1", title: "Comparing Arjuna and Meghanada", kind: "teach", messageCount: 4 },
						{ id: "chat_2", title: "Laws of Motion Intuition", kind: "teach", messageCount: 6 },
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) as typeof fetch;

		let navApi!: ReturnType<typeof useNavigationHistory>;
		function Probe({ searchOpen }: { searchOpen: boolean }) {
			navApi = useNavigationHistory();
			return searchOpen ? <GlobalSearchDialog open onClose={() => {}} /> : null;
		}

		let currentPath = "/chat/chat_1";
		const router = {
			bfcacheId: "segue-search",
			back() {},
			forward() {},
			refresh() {},
			hmrRefresh() {},
			push(target: string) { currentPath = new URL(target, "http://localhost").pathname; },
			replace(target: string) { currentPath = new URL(target, "http://localhost").pathname; },
			async prefetch() {},
		};
		const renderAt = (pathname: string, searchOpen: boolean) => (
			<InteractionLayersProvider>
				<AppRouterContext.Provider value={router}>
					<PathnameContext.Provider value={pathname}>
						<SearchParamsContext.Provider value={new URLSearchParams()}>
							<NavigationHistoryProvider>
								<Probe searchOpen={searchOpen} />
							</NavigationHistoryProvider>
						</SearchParamsContext.Provider>
					</PathnameContext.Provider>
				</AppRouterContext.Provider>
			</InteractionLayersProvider>
		);

		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => { root!.render(renderAt("/chat/chat_1", false)); });
		await act(async () => { navApi.setCurrentTitle("Comparing Arjuna and Meghanada", "/chat/chat_1"); });
		await act(async () => { root!.render(renderAt("/", false)); });
		// Stale route title update from departing chat must NOT overwrite Home ("/").
		await act(async () => { navApi.setCurrentTitle("Comparing Arjuna and Meghanada", "/chat/chat_1"); });
		assert.equal(navApi.currentEntry?.title, "Home", "stale chat title never overwrites Home");

		await act(async () => { root!.render(renderAt("/", true)); });
		const dialog = document.body.querySelector<HTMLElement>('[data-testid="global-search-dialog"]');
		assert.ok(dialog);
		const text = dialog.textContent ?? "";
		assert.equal(text.includes("/chat/chat_1"), false, "never leaks raw /chat/<id> path in search rows");
		assert.equal(dialog.querySelector('[data-testid="global-search-recent-chat_1"]'), null, "deduplicates already-visited chat from Recent lessons");
		assert.ok(dialog.querySelector('[data-testid="global-search-recent-chat_2"]'), "keeps non-visited recent lesson");
		assert.equal(dialog.querySelector('[role="tablist"]'), null, "hides scope filter tabs while query is empty");
		assert.equal(/[↑↓↵→↗]/.test(text), false, "zero Unicode arrow/return glyphs in GlobalSearchDialog");
		void currentPath;
	});

	it("Item 5: mounts Coding Questions settings rows strictly once even with a warm cached runtime report", async () => {
		let registeredMount: ((container: HTMLElement, signal: AbortSignal) => () => void) | null = null;
		const captureMount = (mount: (container: HTMLElement, signal: AbortSignal) => () => void) => {
			registeredMount = mount;
		};
		let mountRowsCalls = 0;
		let updateRowsCalls = 0;
		const cachedReport = {
			platform: "win32",
			probedAt: new Date().toISOString(),
			runtimes: [{ id: "python", name: "Python", version: "3.12.0", available: true }],
		};
		const fakeCtx = {
			manifest: { id: "coding-questions", name: "Coding questions" },
			signal: new AbortController().signal,
			call: async (method: string) => {
				if (method === "get-settings") return { preferredLanguage: "ask", defaultWorkspace: "workbench", extraPath: "", revision: 1 };
				if (method === "probe-runtimes") return cachedReport;
				return {};
			},
			onNotification: () => () => {},
			registerQuestionRenderer: () => () => {},
			registerProblemRenderer: () => () => {},
			registerSettings: (mount: (container: HTMLElement, signal: AbortSignal) => () => void) => {
				captureMount(mount);
				return () => {};
			},
			ui: {
				mountRefreshButton: () => ({ update() {}, dispose() {} }),
				mountBadge: () => ({ update() {}, dispose() {} }),
				mountSettingsRows: (container: HTMLElement) => {
					mountRowsCalls++;
					const marker = container.ownerDocument.createElement("div");
					marker.dataset.rowsInstance = String(mountRowsCalls);
					container.append(marker);
					return {
						update() { updateRowsCalls++; },
						dispose() { marker.remove(); },
					};
				},
			},
		};

		const cleanupPlugin = activateCodingQuestions(fakeCtx as never);
		const mountFn = registeredMount as ((container: HTMLElement, signal: AbortSignal) => () => void) | null;
		assert.ok(mountFn, "plugin registered settings mount");

		// First open warms cachedRuntimeReport.
		const container1 = document.createElement("div");
		const ac1 = new AbortController();
		const unmount1 = mountFn(container1, ac1.signal);
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(mountRowsCalls, 1, "first open mounts settings rows once");
		unmount1();

		// Second open starts with warm lastReport already cached — must STILL mount strictly once!
		mountRowsCalls = 0;
		updateRowsCalls = 0;
		const container2 = document.createElement("div");
		const ac2 = new AbortController();
		const unmount2 = mountFn(container2, ac2.signal);
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(mountRowsCalls, 1, "warm reopen mounts settings rows strictly once (never duplicated)");
		assert.equal(container2.querySelectorAll("[data-rows-instance]").length, 1);
		assert.ok(updateRowsCalls >= 1, "subsequent sync updates existing widget handle cleanly");
		unmount2();
		cleanupPlugin();
	});

	it("Item 6 & Item 7 & Item 8: pins SettingsGroup h3 hierarchy, GPU-slide SidebarPanel, and flash-free DockOverlay", () => {
		const groupHtml = renderToStaticMarkup(
			<SettingsGroup label="Models" testid="group-models">
				<div>Row</div>
			</SettingsGroup>,
		);
		assert.ok(groupHtml.includes("<h3"), "SettingsGroup renders structural h3 heading");
		assert.ok(groupHtml.includes("font-title") && groupHtml.includes("text-[var(--chalk)]"), "SettingsGroup heading outranks row labels");

		const sidebarLeftHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SidebarPanel open mounted side="left" mode="inline" widthPx={288} ariaLabel="Lessons" onClose={() => {}}>
					<div>Items</div>
				</SidebarPanel>
			</InteractionLayersProvider>,
		);
		assert.ok(sidebarLeftHtml.includes("items-end"), "left SidebarPanel pins inner drawer to touching right edge so it slides cleanly from behind RoomRail");
		assert.ok(sidebarLeftHtml.includes("transition-[width]"), "inline SidebarPanel transitions width in 1:1 lockstep with adjacent stage");
		assert.ok(sidebarLeftHtml.includes("contain:layout style paint"), "SidebarPanel isolates inner paint/layout containment");
		assert.equal(sidebarLeftHtml.includes("-translate-x-3"), false, "no competing inner translateX fighting outer width");

		const sidebarRightHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SidebarPanel open mounted side="right" mode="inline" widthPx={384} ariaLabel="Plan" onClose={() => {}}>
					<div>Plan</div>
				</SidebarPanel>
			</InteractionLayersProvider>,
		);
		assert.ok(sidebarRightHtml.includes("items-start"), "right SidebarPanel pins inner drawer to touching left edge");

		const motionCss = fs.readFileSync(path.join(process.cwd(), "app", "styles", "motion.css"), "utf8");
		const dockOverlaySrc = fs.readFileSync(path.join(process.cwd(), "components", "dock-overlay.tsx"), "utf8");
		assert.equal(motionCss.includes("lh-dock-invite"), false, "retired glowing zero-offset lh-dock-invite halo");
		assert.equal(dockOverlaySrc.includes("lh-dock-invite"), false, "DockOverlay no longer flashes inked halo on tucked arrival");
		assert.ok(dockOverlaySrc.includes("lh-dock-tuck-in"), "DockOverlay uses calm opacity-only settle on tucked arrival");
		assert.ok(dockOverlaySrc.includes("prev.ownerId !== dockOwnerId"), "DockOverlay skips directional bar-form fade on composer-to-tucked arrival");
	});

	it("Global icon & glyph sweep: eliminates ArrowUpRight and raw Unicode UI glyphs across components/", () => {
		const componentsDir = path.join(process.cwd(), "components");
		const arrowUpRightHits: string[] = [];
		const rawGlyphHits: string[] = [];
		const glyphRe = /[↗↘↖↙↑↓↵✓✔✕✖]/;
		const walk = (dir: string) => {
			for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, ent.name);
				if (ent.isDirectory()) walk(full);
				else if (/\.(tsx|ts)$/.test(ent.name) && ent.name !== "canvas-math-label.ts") {
					const rel = path.relative(process.cwd(), full).replace(/\\/g, "/");
					const content = fs.readFileSync(full, "utf8");
					if (/\bArrowUpRight(?:Icon)?\b/.test(content)) arrowUpRightHits.push(rel);
					content.split(/\r?\n/).forEach((line, idx) => {
						const t = line.trim();
						if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return;
						if (glyphRe.test(line)) rawGlyphHits.push(`${rel}:${idx + 1}`);
					});
				}
			}
		};
		walk(componentsDir);
		assert.deepEqual(arrowUpRightHits, [], `Found remaining ArrowUpRight usage: ${arrowUpRightHits.join(", ")}`);
		assert.deepEqual(rawGlyphHits, [], `Found remaining raw Unicode UI glyphs: ${rawGlyphHits.join(", ")}`);
	});
});
