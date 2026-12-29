import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
const memStorage = new Map<string, string>();
const mockLocalStorage = {
	getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
	setItem: (k: string, v: string) => { memStorage.set(k, String(v)); },
	removeItem: (k: string) => { memStorage.delete(k); },
	clear: () => { memStorage.clear(); },
	key: (i: number) => [...memStorage.keys()][i] ?? null,
	get length() { return memStorage.size; },
};
class MockEventSource {
	addEventListener() {}
	removeEventListener() {}
	close() {}
}
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	localStorage: mockLocalStorage,
	EventSource: MockEventSource,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(dom.window, "localStorage", { configurable: true, value: mockLocalStorage });
Object.defineProperty(dom.window, "innerWidth", { configurable: true, writable: true, value: 1440 });
const restoreModalDom = installModalDom(dom);
if (typeof dom.window.HTMLElement.prototype.scrollIntoView !== "function") {
	dom.window.HTMLElement.prototype.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { TooltipProvider } = await import("../components/ui/tooltip.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { SettingsDialogProvider } = await import("../components/settings/settings-dialog-host.tsx");
const { SidebarProvider, useSidebar } = await import("../components/sidebar/sidebar-context.tsx");
const { SessionsSidebar } = await import("../components/sidebar/sessions-sidebar.tsx");
const { LessonsList, collectCollapsibleGroupKeys } = await import("../components/sidebar/sidebar-notebook-tree.tsx");
const { NOTEBOOK_COLLAPSED_KEY, useCollapsedNotebooks } = await import("../components/sidebar/use-sidebar-dnd.ts");
const { timeAgo, sessionMeta } = await import("../components/sidebar/sidebar-session-row.tsx");
const { buildNotebookTree, curriculumSectionKey, looseSectionKey } = await import("../src/core/index.ts");
import type { ChatListItem, SourceOrganization } from "../src/core/index.ts";

const mockRouter = {
	bfcacheId: "ui-ws2-sidebar-test",
	back() {},
	forward() {},
	refresh() {},
	hmrRefresh() {},
	push() {},
	replace() {},
	async prefetch() {},
};

after(async () => {
	await new Promise((r) => setTimeout(r, 15));
	restoreModalDom();
});

const SAMPLE_CHATS: ChatListItem[] = [
	{
		id: "c_nb",
		title: "Calc 101",
		kind: "teach",
		updatedAt: "2026-10-01T10:00:00.000Z",
		createdAt: "2026-10-01T09:00:00.000Z",
		messageCount: 2,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
	{
		id: "c_curr",
		title: "Limits Step",
		kind: "teach",
		curriculumId: "curr_1",
		curriculumTitle: "Calculus Path",
		updatedAt: "2026-10-01T10:01:00.000Z",
		createdAt: "2026-10-01T09:01:00.000Z",
		messageCount: 3,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
	{
		id: "c_loose",
		title: "Loose Question",
		kind: "teach",
		updatedAt: "2026-10-01T10:02:00.000Z",
		createdAt: "2026-10-01T09:02:00.000Z",
		messageCount: 1,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
];

const SAMPLE_ORG: SourceOrganization = {
	version: 1,
	folders: [
		{ id: "f_math", name: "Math", parentId: null, createdAt: "2026-10-01T09:00:00.000Z" },
		{ id: "f_sub", name: "Derivatives", parentId: "f_math", createdAt: "2026-10-01T09:00:00.000Z" },
	],
	placements: {
		c_nb: { folderId: "f_math" },
	},
};

describe("UI-WS2 Pillar 2 — Left Sidebar alignment, Collapse/Expand All & Count Rail", () => {
	it("SB3: useCollapsedNotebooks hydrates synchronously via layout effect, supports bulk setAllCollapsed, and prunes stale IDs without wiping sibling room", async () => {
		memStorage.clear();
		memStorage.set(
			NOTEBOOK_COLLAPSED_KEY,
			JSON.stringify(["f_math", "stale_deleted", looseSectionKey("sittings")]),
		);

		let latest!: ReturnType<typeof useCollapsedNotebooks>;
		function Probe() {
			latest = useCollapsedNotebooks();
			return null;
		}

		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(<Probe />);
			});
			assert.equal(latest.hydrated, true);
			assert.equal(latest.collapsedNotebooks.has("f_math"), true);
			assert.equal(latest.collapsedNotebooks.has("stale_deleted"), true);

			// Prune with union of both rooms' valid keys -> drops stale_deleted, keeps sibling looseSectionKey("sittings")
			await act(async () => {
				latest.pruneCollapsed(new Set(["f_math", looseSectionKey("lessons"), looseSectionKey("sittings")]));
			});
			assert.equal(latest.collapsedNotebooks.has("stale_deleted"), false);
			assert.equal(latest.collapsedNotebooks.has("f_math"), true);
			assert.equal(latest.collapsedNotebooks.has(looseSectionKey("sittings")), true);

			// Bulk collapse all visible keys
			const keys = ["f_math", "f_sub", curriculumSectionKey("curr_1"), looseSectionKey("lessons")];
			await act(async () => {
				latest.setAllCollapsed(keys, true);
			});
			for (const k of keys) assert.equal(latest.collapsedNotebooks.has(k), true);
			const persistedCollapsed = JSON.parse(memStorage.get(NOTEBOOK_COLLAPSED_KEY) ?? "[]") as string[];
			for (const k of keys) assert.ok(persistedCollapsed.includes(k));

			// Bulk expand all visible keys
			await act(async () => {
				latest.setAllCollapsed(keys, false);
			});
			for (const k of keys) assert.equal(latest.collapsedNotebooks.has(k), false);
			assert.equal(latest.collapsedNotebooks.has(looseSectionKey("sittings")), true, "sibling room key remains untouched");
		} finally {
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("SB4: LessonsList aligns Notebook/Curriculum/Loose count rail with uniform size-6 trailing slots, uses CurriculaPathIcon, and hardens invalid timeAgo", async () => {
		const model = buildNotebookTree(SAMPLE_CHATS, SAMPLE_ORG, "");
		const keys = collectCollapsibleGroupKeys(model, looseSectionKey("lessons"));
		assert.deepEqual(keys, ["f_math", "f_sub", curriculumSectionKey("curr_1"), looseSectionKey("lessons")]);

		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={mockRouter}>
						<InteractionLayersProvider>
							<LessonsList
								shown={SAMPLE_CHATS}
								organization={SAMPLE_ORG}
								kindLabel="lessons"
								onOpen={() => {}}
								onOpenNotebookMenu={() => {}}
							/>
						</InteractionLayersProvider>
					</AppRouterContext.Provider>,
				);
			});

			const countBadges = Array.from(host.querySelectorAll('[data-testid="sidebar-group-count"]'));
			assert.equal(countBadges.length, 4, "all 4 collapsible groups (Math, Derivatives, Calculus Path, Loose) expose sidebar-group-count");

			for (const badge of countBadges) {
				const headerRow = badge.closest("div.group")!;
				assert.ok(headerRow, "each group header uses the shared outer flex row");
				const lastChild = headerRow.lastElementChild!;
				assert.match(lastChild.className, /\bsize-6\b/, "every group header reserves a uniform size-6 trailing slot");
			}

			// Curriculum group must use CurriculaPathIcon (no lucide-compass)
			const currGroup = host.querySelector('[data-testid="curriculum-group-curr_1"]')!;
			assert.equal(currGroup.querySelector(".lucide-compass"), null, "CompassIcon must be replaced by CurriculaPathIcon");
			const currToggle = currGroup.querySelector('[data-testid="curriculum-group-toggle-curr_1"]')!;
			const currSvgs = Array.from(currToggle.querySelectorAll("svg"));
			assert.equal(currSvgs.length, 2, "curriculum group header renders chevron + CurriculaPathIcon");
			assert.equal(currSvgs[1]!.querySelectorAll("circle").length, 2, "CurriculaPathIcon renders its 2 path endpoint nodes");

			// Hardened timeAgo & sessionMeta
			assert.equal(timeAgo("not-a-date"), "");
			assert.equal(timeAgo(""), "");
			assert.equal(
				sessionMeta({ ...SAMPLE_CHATS[0]!, updatedAt: "invalid", pendingQuestion: true }),
				"Your turn",
				"sessionMeta omits dangling separator when timestamp is invalid",
			);
		} finally {
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("SB2 & SB3: SessionsSidebar uses justify-start CTA, steps down to hairline secondary on Home when Pick it back up is mounted, and wires Collapse/Expand All", async () => {
		memStorage.clear();
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/chats")) return Response.json({ chats: SAMPLE_CHATS });
			if (url.includes("/api/graph/sources")) {
				return Response.json({ organization: SAMPLE_ORG, sources: [] });
			}
			return Response.json({});
		}) as typeof fetch;

		function OpenLessonsOnMount() {
			const { mounted, open, sheet, toggleSheet } = useSidebar();
			React.useEffect(() => {
				if (mounted && (!open || sheet !== "lessons")) toggleSheet("lessons");
			}, [mounted, open, sheet, toggleSheet]);
			return null;
		}

		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={mockRouter}>
						<PathnameContext.Provider value="/">
							<InteractionLayersProvider>
								<TooltipProvider>
									<ServerEventsProvider>
										<SettingsDialogProvider>
											<SidebarProvider>
												<button type="button" data-pick-back-up="">Pick it back up</button>
												<OpenLessonsOnMount />
												<SessionsSidebar />
											</SidebarProvider>
										</SettingsDialogProvider>
									</ServerEventsProvider>
								</TooltipProvider>
							</InteractionLayersProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 80));
			});

			const cta = host.querySelector<HTMLButtonElement>('[data-testid="new-session"]')!;
			assert.ok(cta, "sidebar primary CTA renders");
			assert.match(cta.className, /\bjustify-start\b/, "sidebar CTA must align left with search icon");
			assert.doesNotMatch(cta.className, /\bjustify-center\b/);
			assert.equal(cta.getAttribute("data-cta-tone"), "secondary", "sidebar CTA steps down to secondary on Home when Pick it back up is visible");
			assert.doesNotMatch(cta.className, /\bbg-\[var\(--ink\)\]\b/);

			// Collapse all button renders in header and collapses all groups cleanly
			const collapseAllBtn = host.querySelector<HTMLButtonElement>('[data-testid="sidebar-collapse-all"]')!;
			assert.ok(collapseAllBtn, "Collapse all button renders when >= 2 groups exist");
			assert.equal(collapseAllBtn.getAttribute("aria-label"), "Collapse all groups");

			await act(async () => {
				collapseAllBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
			});
			assert.equal(collapseAllBtn.getAttribute("aria-label"), "Expand all groups");
			assert.equal(
				host.querySelector('[data-testid="notebook-toggle-f_math"]')?.getAttribute("aria-expanded"),
				"false",
			);
			assert.equal(
				host.querySelector('[data-testid="loose-sessions-toggle"]')?.getAttribute("aria-expanded"),
				"false",
			);
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
