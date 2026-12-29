import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";

// Isolate LH_DATA_DIR BEFORE importing config/stores.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ui-ws2-search-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	KeyboardEvent: dom.window.KeyboardEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
const restoreModalDom = installModalDom(dom);
if (typeof dom.window.HTMLElement.prototype.scrollIntoView !== "function") {
	dom.window.HTMLElement.prototype.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { PATHS } = await import("../config.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { searchCorpusChunksFts } = await import("../src/store/corpus-chunks.ts");
const { createEnquiryService } = await import("../src/server/enquiry.ts");
const { ENQUIRY_TARGETS } = await import("../src/core/index.ts");
const { GlobalSearchDialog, HighlightedSnippet, splitHighlightSegments } = await import(
	"../components/platform/global-search-dialog.tsx"
);
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { TooltipProvider } = await import("../components/ui/tooltip.tsx");

const mockRouter = {
	bfcacheId: "ui-ws2-search-test",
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
	closeWorkbenchDb(process.env.LH_DATA_DIR);
	fs.rmSync(suiteTempRoot, { recursive: true, force: true });
});

async function withTempDataDir<T>(prefix: string, fn: () => Promise<T>): Promise<T> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

describe("UI-WS2 Pillar 3 — Backend Fault Isolation, Title Search & Shared FTS", () => {
	it("GS2-1 & GS2-5: isolates per-target failures, matches chats.title with safe empty-message href, and sanitizes corpus FTS queries", async () => {
		await withTempDataDir("lh-ws2-enq-", async () => {
			// Create a lesson whose title contains "Inertia" but whose message body does NOT
			const lesson = chatStore.createChat("Newton's Laws & Inertia", "teach");
			chatStore.saveMessages(lesson.id, [
				{
					id: "m_1",
					role: "user",
					content: [{ type: "text", text: "Walk me through forces and mass." }],
					timestamp: Date.now(),
				},
			]);

			// Create a 0-message lesson matching by title (href must be /chat/<id>, NOT #message-)
			const emptyLesson = chatStore.createChat("Inertia Quick Note", "teach");

			// Create an internal curriculum-architect chat matching by title (must be excluded when unscoped)
			const internalChat = chatStore.createChat("Inertia Architect Internal", "curriculum-architect");

			const titleHits = chatStore.searchAllMessages!("Inertia");
			const hitChatIds = titleHits.map((h) => h.chatId);
			assert.ok(hitChatIds.includes(lesson.id), "title search matches lesson with non-matching body");
			assert.ok(hitChatIds.includes(emptyLesson.id), "title search matches 0-message lesson");
			assert.ok(!hitChatIds.includes(internalChat.id), "internal curriculum-architect chats excluded when unscoped");

			// Scoped search explicitly includes requested chatId
			const scopedHits = chatStore.searchAllMessages!("Inertia", { chatIds: [internalChat.id] });
			assert.deepEqual(scopedHits.map((h) => h.chatId), [internalChat.id]);

			// Shared buildSafeFtsQuery in searchCorpusChunksFts handles tricky syntax cleanly
			const corpusHits = searchCorpusChunksFts("C++ OR Area, Slope: (x)");
			assert.ok(Array.isArray(corpusHits), "complex punctuation/operator query must not throw FTS5 syntax error");

			// Fault isolation: when graphStore.searchNodes throws, enquiry still resolves HTTP-200 equivalent with surviving chat hits & failedTargets:["sky"]
			const origSearchNodes = graphStore.searchNodes;
			graphStore.searchNodes = () => {
				throw new Error("simulated sky FTS corruption");
			};
			try {
				const svc = createEnquiryService();
				const res = await svc.enquire({
					query: "Inertia",
					targets: ENQUIRY_TARGETS,
					useSemantic: false,
				});
				assert.deepEqual(res.failedTargets, ["sky"]);
				assert.ok(res.hits.some((h) => h.target === "chat" && h.chatId === lesson.id));
				const emptyHit = res.hits.find((h) => h.target === "chat" && h.chatId === emptyLesson.id);
				assert.ok(emptyHit, "0-message title hit appears in enquiry");
				assert.equal(emptyHit!.href, `/chat/${encodeURIComponent(emptyLesson.id)}`, "0-message chat href has no broken #message- suffix");
			} finally {
				graphStore.searchNodes = origSearchNodes;
			}
		});
	});
});

describe("UI-WS2 Pillar 3 — GlobalSearchDialog A11y, Counts, Anti-Flash, Highlighting & R14", () => {
	it("GS1 & GS2: combobox + single listbox, gated Enter on focused tabs, stable All total, Showing X of Y, anti-flash, math-safe <mark> & R14 probe", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const origFetch = globalThis.fetch;
		const enquiryUrls: string[] = [];
		const navigated: string[] = [];
		const routerSpy = {
			...mockRouter,
			push(href: string) {
				navigated.push(href);
			},
		};

		let deferNextEnquiry = false;
		let resolveDeferred: (() => void) | null = null;

		const makeHits = (target: "sky" | "chat" | "curriculum", count: number) =>
			Array.from({ length: count }, (_, i) => ({
				target,
				entityId: `${target}_${i}`,
				title: target === "sky" && i === 0 ? "Feasibility of $O(N)$ dynamic program" : `${target} dynamic item ${i}`,
				snippet: target === "sky" && i === 0 ? "Runs in $O(N)$ for dynamic inputs." : `Snippet mentioning dynamic ${i}`,
				href: `/${target === "sky" ? "knowledge?focus=" : "chat/"}${target}_${i}`,
				score: 1 - i * 0.05,
				matchKind: "lexical" as const,
			}));

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/chats")) {
				return Response.json({
					chats: [
						{ id: "c_recent", title: "Recent Lesson", kind: "teach", updatedAt: "2026-10-01T10:00:00.000Z" },
					],
				});
			}
			if (url.includes("/api/curricula")) return Response.json({ curricula: [] });
			if (url.includes("/api/enquiry")) {
				enquiryUrls.push(url);
				if (deferNextEnquiry) {
					await new Promise<void>((resolve) => {
						resolveDeferred = resolve;
					});
				}
				const parsed = new URL(url, "http://127.0.0.1");
				const q = parsed.searchParams.get("q") ?? "";
				const targets = (parsed.searchParams.get("targets") ?? "").split(",");
				const isAll = targets.length > 1;
				if (q === "probeonly") {
					return Response.json({
						query: q,
						hits: isAll ? makeHits("sky", 1) : [],
						semanticUsed: false,
						totalCountsByTarget: { curriculum: 0, material: 0, sky: 5, chat: 0, side_note: 0 },
					});
				}
				const hits = isAll
					? [...makeHits("curriculum", 5), ...makeHits("sky", 5), ...makeHits("chat", 5)]
					: targets[0] === "chat"
						? makeHits("chat", 2)
						: targets[0] === "material"
							? []
							: makeHits("sky", 5);
				return Response.json({
					query: q,
					hits,
					semanticUsed: false,
					failedTargets: ["side_note"],
					totalCountsByTarget: isAll
						? { curriculum: 5, material: 0, sky: 5, chat: 5, side_note: 0 }
						: { [targets[0]!]: hits.length },
				});
			}
			return Response.json({});
		}) as typeof fetch;

		const inputValueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;

		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<TooltipProvider>
							<AppRouterContext.Provider value={routerSpy}>
								<GlobalSearchDialog open onClose={() => {}} />
							</AppRouterContext.Provider>
						</TooltipProvider>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 30));
			});

			const dialog = document.body.querySelector('[data-testid="global-search-dialog"]')!;
			const input = dialog.querySelector<HTMLInputElement>('[data-testid="global-search-input"]')!;

			// Combobox ARIA contract + single zero-query listbox
			assert.equal(input.getAttribute("role"), "combobox");
			assert.equal(input.getAttribute("aria-controls"), "global-search-listbox");
			assert.equal(input.getAttribute("aria-activedescendant"), "global-search-opt-0");
			assert.equal(dialog.querySelectorAll('[role="listbox"]').length, 1, "zero-query palette must mount exactly 1 listbox");

			// Anti-flash check: typing while request is pending renders loading state, NEVER "No matches" on frame 0
			deferNextEnquiry = true;
			await act(async () => {
				input.focus();
				inputValueSetter.call(input, "dynamic");
				input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
			});
			assert.equal(dialog.querySelector('[data-testid="global-search-empty"]'), null, "must NEVER flash 'No matches' on frame 0");
			assert.ok(dialog.querySelector('[data-testid="global-search-loading"]'), "shows loading indicator while unsettled");

			// Let debounce + deferred response settle
			await act(async () => {
				await new Promise((r) => setTimeout(r, 190));
				deferNextEnquiry = false;
				resolveDeferred?.();
				await new Promise((r) => setTimeout(r, 30));
			});

			// R14 check: default "all" scope fires ONLY 1 enquiry request (zero duplicate count probe)
			assert.equal(enquiryUrls.length, 1, "default 'all' scope must not fire an extra count probe");

			// Honest All badge (15), honest footer ("Showing 12 of 15 matches" because 4 preview * 3 groups = 12)
			const allTab = dialog.querySelector<HTMLButtonElement>('[data-testid="global-search-scope-all"]')!;
			assert.match(allTab.textContent ?? "", /All\s*15/);
			const summary = dialog.querySelector('[data-testid="global-search-count-summary"]')!;
			assert.equal(summary.textContent, "Showing 12 of 15 matches");

			// Partial failure notice renders quietly
			assert.ok(dialog.querySelector('[data-testid="global-search-partial-badge"]'));

			// Math-safe <mark> highlighting: plain text wraps in <mark>, $O(N)$ renders via KaTeX without corruption
			const firstSkyHit = dialog.querySelector('[data-testid="global-search-hit-sky"]')!;
			assert.ok(firstSkyHit.querySelector("mark"), "plain matched token wraps in <mark>");
			assert.ok(firstSkyHit.querySelector(".katex"), "inline math renders via KaTeX");
			assert.doesNotMatch(firstSkyHit.textContent ?? "", /\$O\(N\)\$/);

			// Gated capture-phase Enter: pressing Enter while a filter tab is focused does NOT open the first result
			const chatTab = dialog.querySelector<HTMLButtonElement>('[data-testid="global-search-scope-chat"]')!;
			await act(async () => {
				chatTab.focus();
				chatTab.dispatchEvent(
					Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" }),
				);
			});
			assert.equal(navigated.length, 0, "Enter on focused filter tab must NOT hijack navigation to first hit");

			// Switch to Lessons tab -> "All" badge stays 15 (does NOT mutate to 2!)
			await act(async () => {
				chatTab.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				await new Promise((r) => setTimeout(r, 200));
			});
			assert.match(allTab.textContent ?? "", /All\s*15/, "All badge must stay 15 after clicking Lessons tab");

			// Switch to 0-hit Materials tab -> empty state offers "Show 15 matches across all sections"
			const matTab = dialog.querySelector<HTMLButtonElement>('[data-testid="global-search-scope-material"]')!;
			await act(async () => {
				matTab.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				await new Promise((r) => setTimeout(r, 200));
			});
			const showAllBtn = dialog.querySelector('[data-testid="global-search-show-all-sections"]')!;
			assert.ok(showAllBtn, "0-hit scoped tab offers switch back to All sections");
			assert.equal(showAllBtn.textContent, "Show 15 matches across all sections");

			// R14: typing a brand-new query while already on scoped Materials tab triggers the lightweight limit=1&semantic=0 probe
			const beforeProbe = enquiryUrls.length;
			await act(async () => {
				input.focus();
				inputValueSetter.call(input, "probeonly");
				input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 220));
			});
			const newUrls = enquiryUrls.slice(beforeProbe);
			assert.ok(
				newUrls.some((u) => u.includes("limit=1") && u.includes("semantic=0")),
				"scoped brand-new query fires lightweight count-only probe",
			);
			assert.match(allTab.textContent ?? "", /All\s*5/);

			// Pure splitHighlightSegments sanity check
			assert.deepEqual(splitHighlightSegments("Area and Slope", "slope"), [
				{ text: "Area and ", hit: false },
				{ text: "Slope", hit: true },
			]);
			assert.ok(HighlightedSnippet);
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
