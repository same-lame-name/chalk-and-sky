import React, { act, useState } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { bindingForAction, eventBinding, actionForBinding } from "../src/core/keyboard.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });

const storageMap = new Map<string, string>();
const mockStorage: Storage = {
	get length() {
		return storageMap.size;
	},
	clear() {
		storageMap.clear();
	},
	getItem(k: string) {
		return storageMap.has(k) ? storageMap.get(k)! : null;
	},
	key(i: number) {
		return [...storageMap.keys()][i] ?? null;
	},
	removeItem(k: string) {
		storageMap.delete(k);
	},
	setItem(k: string, v: string) {
		storageMap.set(k, String(v));
	},
};

let currentHistoryState: Record<string, unknown> | null = { __NA: true, _N: 1 };
let currentUrl = "http://localhost/";
const replaceStateCalls: Array<{ state: unknown; url: string }> = [];
const mockHistory = {
	get state() {
		return currentHistoryState;
	},
	replaceState(state: unknown, _title: string, url?: string | URL | null) {
		currentHistoryState = (state as Record<string, unknown> | null) ?? null;
		const resolved = url ? String(url) : currentUrl;
		replaceStateCalls.push({ state, url: resolved });
		if (url) {
			const u = new URL(String(url), "http://localhost");
			currentUrl = u.toString();
			Object.assign(window.location, {
				href: u.toString(),
				pathname: u.pathname,
				search: u.search,
				hash: u.hash,
			});
		}
	},
	pushState(state: unknown, _title: string, url?: string | URL | null) {
		this.replaceState(state, _title, url);
	},
	back() {},
	forward() {},
};

Object.defineProperty(window, "sessionStorage", { configurable: true, value: mockStorage });
Object.defineProperty(window, "localStorage", { configurable: true, value: mockStorage });
Object.defineProperty(window, "history", { configurable: true, value: mockHistory });
Object.defineProperty(window, "location", {
	configurable: true,
	value: {
		origin: "http://localhost",
		href: "http://localhost/",
		pathname: "/",
		search: "",
		hash: "",
	},
});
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

Object.defineProperty(globalThis, "history", { configurable: true, value: mockHistory });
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
	HTMLTextAreaElement: window.HTMLTextAreaElement,
	SVGElement: window.SVGElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	PopStateEvent: class extends window.Event {
		state: unknown;
		constructor(type: string, init?: { state?: unknown }) {
			super(type);
			this.state = init?.state ?? null;
		}
	},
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
const {
	NavigationHistoryProvider,
	useNavigationHistory,
	useNavigationDirtyGuard,
	useNavigationTitle,
} = await import("../components/platform/navigation-history.tsx");
const { AppNavigationBar, NavigationArrows, TeleportReturnChip } = await import("../components/platform/navigation-arrows.tsx");
const { GlobalSearchDialog } = await import("../components/platform/global-search-dialog.tsx");
const { KeyboardShortcuts } = await import("../components/keyboard-shortcuts.tsx");
const { AppearanceProvider } = await import("../components/settings/appearance.tsx");
const { BUILTIN_THEMES } = await import("../src/core/themes.ts");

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
		replaceStateCalls.length = 0;
		currentHistoryState = { __NA: true, _N: 1 };
		Object.assign(window.location, {
			href: "http://localhost/",
			pathname: "/",
			search: "",
			hash: "",
		});
		globalThis.fetch = originalFetch;
	}
});

interface NavHarnessHandle {
	nav: ReturnType<typeof useNavigationHistory>;
	setRoute: (href: string) => void;
	setDirty: (dirty: boolean) => void;
	setTitle: (title: string | null) => void;
	pushed: string[];
	replaced: string[];
}

function createNavHarness(initialHref = "/") {
	const handle: NavHarnessHandle = {
		nav: null as unknown as ReturnType<typeof useNavigationHistory>,
		setRoute: () => {},
		setDirty: () => {},
		setTitle: () => {},
		pushed: [],
		replaced: [],
	};

	function Inner({
		dirty,
		title,
		showArrows,
		searchOpen,
		onCloseSearch,
	}: {
		dirty: boolean;
		title: string | null;
		showArrows?: boolean;
		searchOpen?: boolean;
		onCloseSearch?: () => void;
	}) {
		const nav = useNavigationHistory();
		handle.nav = nav;
		useNavigationDirtyGuard(dirty ? { dirty: true, label: "Unsaved lesson edit" } : null);
		useNavigationTitle(title);
		return (
			<div>
				{showArrows && (
					<>
						<NavigationArrows />
						<TeleportReturnChip />
					</>
				)}
				{searchOpen && (
					<GlobalSearchDialog
						open
						onClose={onCloseSearch ?? (() => {})}
					/>
				)}
			</div>
		);
	}

	function Shell({ showArrows = true, searchOpen = false, onCloseSearch }: { showArrows?: boolean; searchOpen?: boolean; onCloseSearch?: () => void }) {
		const [href, setHref] = useState(initialHref);
		const [dirty, setDirty] = useState(false);
		const [title, setTitle] = useState<string | null>(null);
		handle.setRoute = (next: string) => {
			const u = new URL(next, "http://localhost");
			Object.assign(window.location, {
				href: u.toString(),
				pathname: u.pathname,
				search: u.search,
				hash: u.hash,
			});
			setHref(`${u.pathname}${u.search}${u.hash}`);
		};
		handle.setDirty = setDirty;
		handle.setTitle = setTitle;

		const u = new URL(href, "http://localhost");
		const router = {
			bfcacheId: "b0b-nav",
			back() {},
			forward() {},
			refresh() {},
			hmrRefresh() {},
			push(target: string) {
				handle.pushed.push(target);
				handle.setRoute(target);
			},
			replace(target: string) {
				handle.replaced.push(target);
				handle.setRoute(target);
			},
			async prefetch() {},
		};
		return (
			<AppearanceProvider initialAppearance={{}} initialTheme={BUILTIN_THEMES[0]!}>
				<InteractionLayersProvider>
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value={u.pathname}>
							<SearchParamsContext.Provider value={u.searchParams}>
								<NavigationHistoryProvider>
									<Inner
										dirty={dirty}
										title={title}
										showArrows={showArrows}
										searchOpen={searchOpen}
										onCloseSearch={onCloseSearch}
									/>
								</NavigationHistoryProvider>
							</SearchParamsContext.Provider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>
				</InteractionLayersProvider>
			</AppearanceProvider>
		);
	}

	return { handle, Shell };
}

describe("B-0B universal global navigation", () => {
	it("records passive routes, stamps __lhNavKey preserving Next.js state, and reconciles popstate", async () => {
		const { handle, Shell } = createNavHarness("/");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell />);
		});
		assert.equal(handle.nav.entries.length, 1);
		assert.equal(handle.nav.entries[0]?.pathname, "/");
		assert.equal(currentHistoryState?.__NA, true, "preserves Next.js __NA history state");
		assert.equal(currentHistoryState?._N, 1, "preserves Next.js _N history state");
		const firstKey = currentHistoryState?.__lhNavKey;
		assert.equal(typeof firstKey, "string");

		await act(async () => {
			handle.setRoute("/chat/lesson-1");
		});
		await act(async () => {
			handle.setTitle("Linear Algebra");
		});
		assert.equal(handle.nav.entries.length, 2);
		assert.equal(handle.nav.cursor, 1);
		assert.equal(handle.nav.currentEntry?.title, "Linear Algebra");
		assert.equal(handle.nav.canGoBack, true);
		assert.equal(handle.nav.canGoForward, false);

		// Native popstate back to first entry reconciles cursor cleanly.
		await act(async () => {
			const evt = new (globalThis as unknown as { PopStateEvent: new (t: string, i?: { state?: unknown }) => Event }).PopStateEvent("popstate", {
				state: { __NA: true, _N: 1, __lhNavKey: firstKey },
			});
			window.dispatchEvent(evt);
		});
		assert.equal(handle.nav.cursor, 0);
		assert.equal(handle.nav.canGoForward, true);
	});

	it("renders contextual TeleportReturnChip on cross-route teleport, supports return and dismiss", async () => {
		const { handle, Shell } = createNavHarness("/chat/lesson-1");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell />);
		});
		await act(async () => {
			handle.setTitle("Eigenvalues");
		});

		await act(async () => {
			handle.nav.navigate("/knowledge?focus=n_eigen", { intent: "teleport" });
		});

		const chip = document.querySelector<HTMLElement>('[data-testid="teleport-return-chip"]');
		assert.ok(chip, "TeleportReturnChip mounts after cross-route teleport");
		assert.ok(chip.textContent?.includes("Eigenvalues"), "shows origin lesson title");

		// Dismiss button clears the chip cleanly.
		const dismissBtn = chip.querySelector<HTMLButtonElement>('button[aria-label="Dismiss return chip"]');
		assert.ok(dismissBtn);
		await act(async () => {
			dismissBtn.click();
		});
		assert.equal(document.querySelector('[data-testid="teleport-return-chip"]'), null);

		// Teleport again and click the return button to jump back to origin.
		await act(async () => {
			handle.nav.navigate("/settings", { intent: "teleport" });
		});
		const secondChip = document.querySelector<HTMLElement>('[data-testid="teleport-return-chip"]');
		assert.ok(secondChip, "TeleportReturnChip mounts for second teleport");
		const returnBtn = secondChip.querySelector<HTMLButtonElement>("button");
		assert.ok(returnBtn);
		await act(async () => {
			returnBtn.click();
		});
		assert.equal(handle.nav.currentEntry?.pathname, "/knowledge");
	});

	it("AppNavigationBar exposes context-aware Back/Forward titles without rendering a redundant floating TeleportReturnChip", async () => {
		const { handle, Shell } = createNavHarness("/chat/lesson-1");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell showArrows={false} />);
		});
		await act(async () => {
			handle.setTitle("Eigenvalues");
		});
		await act(async () => {
			handle.nav.navigate("/knowledge?focus=n_eigen", { intent: "teleport" });
		});

		assert.equal(handle.nav.previousEntryTitle, "Eigenvalues");
		assert.equal(handle.nav.nextEntryTitle, null);

		await act(async () => {
			root!.render(
				<AppearanceProvider initialAppearance={{}} initialTheme={BUILTIN_THEMES[0]!}>
					<InteractionLayersProvider>
						<AppRouterContext.Provider
							value={{
								bfcacheId: "b0b-bar",
								back() {},
								forward() {},
								refresh() {},
								push() {},
								replace() {},
								prefetch() {},
							}}
						>
							<PathnameContext.Provider value="/knowledge">
								<SearchParamsContext.Provider value={new URLSearchParams("focus=n_eigen")}>
									<NavigationHistoryProvider>
										<AppNavigationBar />
									</NavigationHistoryProvider>
								</SearchParamsContext.Provider>
							</PathnameContext.Provider>
						</AppRouterContext.Provider>
					</InteractionLayersProvider>
				</AppearanceProvider>,
			);
		});

		assert.equal(document.querySelector('[data-testid="teleport-return-chip"]'), null, "AppNavigationBar never mounts a floating TeleportReturnChip");
		const backBtn = document.querySelector<HTMLButtonElement>('[data-testid="nav-back"]');
		assert.ok(backBtn);
		assert.equal(backBtn.getAttribute("aria-label"), "Back to Eigenvalues");
	});

	it("tombstones deleted chat paths so Back skips them", async () => {
		const { handle, Shell } = createNavHarness("/");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell />);
		});
		await act(async () => {
			handle.nav.navigate("/chat/deleted-1");
		});
		await act(async () => {
			handle.nav.navigate("/knowledge");
		});
		assert.equal(handle.nav.entries.length, 3);

		await act(async () => {
			handle.nav.tombstone("/chat/deleted-1");
		});
		await act(async () => {
			handle.nav.goBack();
		});
		assert.equal(handle.nav.currentEntry?.pathname, "/", "Back skips tombstoned chat and lands on Home");
	});

	it("blocks navigation with HostDialog when dirty guard is active and honors Cancel", async () => {
		const { handle, Shell } = createNavHarness("/");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell />);
		});
		await act(async () => {
			handle.nav.navigate("/chat/lesson-dirty");
		});
		await act(async () => {
			handle.setDirty(true);
		});

		await act(async () => {
			handle.nav.goBack();
		});
		assert.equal(handle.nav.currentEntry?.pathname, "/chat/lesson-dirty", "remains on dirty page while dialog is open");
		const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
		assert.ok(dialog, "HostDialog confirmation mounts");

		const stayBtn = [...dialog.querySelectorAll("button")].find((b) => /stay/i.test(b.textContent ?? ""));
		assert.ok(stayBtn, "Stay button present");
		await act(async () => {
			stayBtn.click();
		});
		assert.equal(document.querySelector('[role="dialog"]'), null, "dialog closes on Stay");
		assert.equal(handle.nav.currentEntry?.pathname, "/chat/lesson-dirty");
	});

	it("registers navigate-back/forward bindings, supports BracketLeft/Right, and blocks typing surfaces", async () => {
		assert.equal(bindingForAction("navigate-back"), "alt+arrowleft");
		assert.equal(bindingForAction("navigate-forward"), "alt+arrowright");
		assert.equal(
			eventBinding({ key: "[", code: "BracketLeft", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false } as KeyboardEvent),
			"mod+[",
		);
		assert.equal(
			eventBinding({ key: "]", code: "BracketRight", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false } as KeyboardEvent),
			"mod+]",
		);
		assert.equal(
			actionForBinding(eventBinding({ key: "ArrowLeft", code: "ArrowLeft", altKey: true, ctrlKey: false, metaKey: false, shiftKey: false } as KeyboardEvent)),
			"navigate-back",
		);

		let backFired = 0;
		const onBack = () => {
			backFired++;
		};
		window.addEventListener("lh:kbd-navigate-back", onBack);

		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		const kbdRouter = {
			bfcacheId: "b0b-kbd",
			back() {},
			forward() {},
			refresh() {},
			hmrRefresh() {},
			push() {},
			replace() {},
			async prefetch() {},
		};
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<AppRouterContext.Provider value={kbdRouter}>
						<KeyboardShortcuts />
						<input data-testid="typing-box" type="text" />
					</AppRouterContext.Provider>
				</InteractionLayersProvider>,
			);
		});

		const makeKeyEvent = (init: Record<string, unknown>) =>
			Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), init);

		// Create a plain DOM input outside React's root so linkedom preserves `e.target === rawInput`.
		const rawInput = document.createElement("input");
		document.body.append(rawInput);
		await act(async () => {
			rawInput.dispatchEvent(makeKeyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }));
		});
		assert.equal(backFired, 0, "alt+arrowleft is blocked when focus is inside an <input>");

		await act(async () => {
			document.body.dispatchEvent(makeKeyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }));
		});
		assert.equal(backFired, 1, "alt+arrowleft fires lh:kbd-navigate-back outside typing surfaces");
		rawInput.remove();
		window.removeEventListener("lh:kbd-navigate-back", onBack);
	});

	it("shows zero-query Recently visited entries in GlobalSearchDialog and pins replace hygiene in new-session & sidebar", async () => {
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ chats: [] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;

		const { handle, Shell } = createNavHarness("/");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<Shell searchOpen={false} />);
		});
		await act(async () => {
			handle.nav.navigate("/chat/visited-1");
		});
		await act(async () => {
			handle.setTitle("Fourier Series");
		});
		await act(async () => {
			handle.nav.navigate("/knowledge");
		});

		await act(async () => {
			root!.render(<Shell searchOpen />);
		});

		const visitedList = document.querySelector('[aria-label="Recently visited"]');
		assert.ok(visitedList, "zero-query GlobalSearchDialog renders Recently visited section");
		assert.ok(visitedList.textContent?.includes("Fourier Series"), "lists recently visited lesson title");

		// Static hygiene pins for /chat/new and deleted chat redirect.
		const newSessionSrc = fs.readFileSync(path.join(process.cwd(), "components", "new-session.tsx"), "utf8");
		assert.ok(newSessionSrc.includes("router.replace("), "new-session.tsx replaces /chat/new history entry");
		const sessionsSidebarSrc = fs.readFileSync(
			path.join(process.cwd(), "components", "sidebar", "sessions-sidebar.tsx"),
			"utf8",
		);
		assert.ok(sessionsSidebarSrc.includes('router.replace("/")'), "sessions-sidebar uses router.replace('/') on deletion");
		assert.ok(sessionsSidebarSrc.includes("tombstone("), "sessions-sidebar tombstones deleted chat path");
	});
});
