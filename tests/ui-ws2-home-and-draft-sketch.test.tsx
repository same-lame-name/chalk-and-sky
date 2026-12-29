import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
class MockEventSource {
	addEventListener() {}
	removeEventListener() {}
	close() {}
}
const mockComputedStyle = () => ({ getPropertyValue: () => "" });
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	EventSource: MockEventSource,
	getComputedStyle: mockComputedStyle,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	KeyboardEvent: dom.window.KeyboardEvent,
	MouseEvent: dom.window.MouseEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(dom.window, "getComputedStyle", { configurable: true, value: mockComputedStyle });
const restoreModalDom = installModalDom(dom);
globalThis.getComputedStyle = mockComputedStyle as unknown as typeof getComputedStyle;
Object.defineProperty(dom.window, "getComputedStyle", { configurable: true, value: mockComputedStyle });
if (typeof dom.window.HTMLElement.prototype.scrollIntoView !== "function") {
	dom.window.HTMLElement.prototype.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { TooltipProvider } = await import("../components/ui/tooltip.tsx");
const { SessionControlsPopover } = await import("../components/session-controls-popover.tsx");
const { Home } = await import("../components/home/home.tsx");
const { MinimalHome } = await import("../components/home/minimal-home.tsx");
const { RoomRail } = await import("../components/room-rail.tsx");
const { SidebarPanel } = await import("../components/sidebar-panel.tsx");
const { Composer } = await import("../components/platform/composer.tsx");
const { placedPluginActions } = await import("../components/plugin-chrome.tsx");
const { PluginsProvider } = await import("../components/plugins.tsx");
const { SidebarProvider } = await import("../components/sidebar/sidebar-context.tsx");
const { FileDropRegistryProvider } = await import("../components/file-drop-context.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { SettingsDialogProvider } = await import("../components/settings/settings-dialog-host.tsx");
const { activate: drawingPadActivate } = await import("../plugins/drawing-pad/src/main.ts");
import type { FrontendPlugin } from "../components/plugin-manager.ts";
import type { PluginAction, PluginActionContext, PluginActionPlacement, PluginSurfaceTarget } from "../src/core/index.ts";

const mockRouter = {
	bfcacheId: "ui-ws2-home-test",
	back() {},
	forward() {},
	refresh() {},
	hmrRefresh() {},
	push() {},
	replace() {},
	async prefetch() {},
};

function makeKeyEvent(key: string) {
	return Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key });
}

function makeClickEvent(detail = 1) {
	return Object.assign(new dom.window.Event("click", { bubbles: true, cancelable: true }), { detail });
}

after(async () => {
	await new Promise((r) => setTimeout(r, 15));
	restoreModalDom();
});

describe("UI-WS2 Pillar 1 — Home, curricula slot, Room memory & Draft-Sketch", () => {
	it("H3: Home mode switcher is a WAI-ARIA radiogroup ordered [Curriculum, Lesson, Practice] with Lesson pre-selected and keyboard navigation", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/plugins")) return Response.json({ plugins: [] });
			if (url.includes("/api/chats")) return Response.json({ chats: [] });
			if (url.includes("/api/curricula")) return Response.json({ curricula: [] });
			if (url.includes("/api/graph")) return Response.json({ propositions: [], chains: [], sessions: {}, fileSources: {} });
			if (url.includes("/api/models")) return Response.json({ models: [], slots: {}, providers: [] });
			return Response.json({ settings: {} });
		}) as typeof fetch;

		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={mockRouter}>
						<PathnameContext.Provider value="/">
							<InteractionLayersProvider>
								<TooltipProvider>
									<ServerEventsProvider>
										<FileDropRegistryProvider>
											<PluginsProvider>
												<SettingsDialogProvider>
													<SidebarProvider>
														<Home
															initialConfigured
															rendering={false}
															hasRecent
															initialChats={[
																{
																	id: "c_1",
																	title: "Linear Algebra",
																	kind: "teach",
																	updatedAt: "2026-10-01T10:00:00.000Z",
																	createdAt: "2026-10-01T09:00:00.000Z",
																	messageCount: 4,
																	phase: "teach",
																	pendingQuestion: false,
																	pendingProblem: false,
																	busy: false,
																	compacting: false,
																},
															]}
															initialCurricula={[]}
															initialNowMs={Date.parse("2026-10-01T10:05:00.000Z")}
															initialModels={{
																strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" },
															}}
														/>
													</SidebarProvider>
												</SettingsDialogProvider>
											</PluginsProvider>
										</FileDropRegistryProvider>
									</ServerEventsProvider>
								</TooltipProvider>
							</InteractionLayersProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});

			const group = host.querySelector('[data-testid="home-mode-switch"]')!;
			assert.ok(group, "home-mode-switch renders");
			assert.equal(group.getAttribute("role"), "radiogroup");
			const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
			assert.deepEqual(
				radios.map((el) => el.getAttribute("data-testid")),
				["home-mode-curriculum-architect", "home-mode-teach", "home-mode-practice"],
				"mode pills must be ordered [Curriculum, Lesson, Practice]",
			);
			assert.equal(radios[1]!.getAttribute("aria-checked"), "true");
			assert.equal(radios[1]!.getAttribute("tabindex"), "0");
			assert.equal(radios[0]!.getAttribute("tabindex"), "-1");
			assert.equal(radios[2]!.getAttribute("tabindex"), "-1");

			// ArrowRight moves from Lesson (index 1) -> Practice (index 2)
			await act(async () => {
				radios[1]!.focus();
				group.dispatchEvent(makeKeyEvent("ArrowRight"));
			});
			assert.equal(radios[2]!.getAttribute("aria-checked"), "true");
			assert.equal(radios[2]!.getAttribute("tabindex"), "0");

			// Home moves to Curriculum (index 0); End moves to Practice (index 2)
			await act(async () => {
				group.dispatchEvent(makeKeyEvent("Home"));
			});
			assert.equal(radios[0]!.getAttribute("aria-checked"), "true");

			await act(async () => {
				group.dispatchEvent(makeKeyEvent("End"));
			});
			assert.equal(radios[2]!.getAttribute("aria-checked"), "true");

			// H4: MinimalHome (rendering=false) still renders SessionControlsPopover AND offsets top-right controls to top-14
			assert.ok(
				host.querySelector('[data-testid="session-controls-trigger"]'),
				"SessionControlsPopover must render on MinimalHome (rendering=false)",
			);
			const allIdeasBtn = host.querySelector('[data-testid="open-chain-table"]')!;
			const floatingBar = allIdeasBtn.closest(".lh-wco-floating")!;
			assert.match(floatingBar.className, /\btop-14\b/, "MinimalHome top-right strip must sit at top-14 below header");
			assert.doesNotMatch(floatingBar.className, /\btop-2\b/, "MinimalHome top-right strip must not collide at top-2");
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("H3 & H4: SessionControlsPopover binds curricula.model without mutating strong, supports Reset, and hides Room memory without chatId", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const origFetch = globalThis.fetch;
		const putCalls: Array<{ url: string; body: unknown }> = [];
		let storedCurricula: Record<string, unknown> = {
			model: { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "medium" },
			spacedRevisits: true,
		};

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (init?.method === "PUT") {
				const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
				putCalls.push({ url, body });
				if (url === "/api/settings/curricula") storedCurricula = body;
				return Response.json({ settings: { curricula: storedCurricula } });
			}
			if (url.includes("/api/models")) {
				return Response.json({
					models: [
						{ provider: "anthropic", id: "claude-sonnet-4", name: "Claude Sonnet 4", supportedLevels: ["medium", "high"], contextWindow: 1_000_000 },
						{ provider: "openai", id: "gpt-5", name: "GPT-5", supportedLevels: ["medium", "high"], contextWindow: 400_000 },
					],
					slots: { strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" } },
				});
			}
			return Response.json({
				settings: {
					models: { strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" } },
					curricula: storedCurricula,
				},
			});
		}) as typeof fetch;

		try {
			// 1. Default strong slot with no chatId: NO phantom Room memory / ? / 1M
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<TooltipProvider>
							<SessionControlsPopover
								defaultOpen
								initialModels={{ strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" } }}
							/>
						</TooltipProvider>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.equal(dom.window.document.body.querySelector('[data-testid="session-memory-section"]'), null, "must not render Room memory without chatId");
			assert.doesNotMatch(dom.window.document.body.textContent ?? "", /\?\s*\/\s*1M|Room memory/, "must never leak '? / 1M'");

			// 2. Curricula slot with override -> portaled to document.body (outside lh-drag), shows "New curricula" + Reset button; clicking Reset writes PUT /api/settings/curricula without model
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<TooltipProvider>
							<SessionControlsPopover
								defaultOpen
								slot="curricula"
								initialModels={{ strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" } }}
								initialCurricula={{ model: { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "medium" }, spacedRevisits: true }}
							/>
						</TooltipProvider>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});
			const popover = dom.window.document.body.querySelector<HTMLElement>('[data-testid="session-controls-popover"]')!;
			assert.ok(popover, "SessionControlsPopover portals into document.body");
			assert.equal(host.contains(popover), false, "popover must live outside host lh-drag subtree");
			assert.match(popover.textContent ?? "", /New curricula/);
			assert.match(popover.textContent ?? "", /GPT-5/);
			const resetBtn = popover.querySelector<HTMLButtonElement>('[data-testid="curricula-slot-reset"]')!;
			assert.ok(resetBtn, "Reset to Main teacher action renders when curricula override is set");

			await act(async () => {
				resetBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.equal(putCalls.length, 1);
			assert.equal(putCalls[0]!.url, "/api/settings/curricula");
			assert.deepEqual(putCalls[0]!.body, { spacedRevisits: true }, "Reset clears curricula.model while preserving other curricula settings");
			assert.match(popover.textContent ?? "", /Matching Main teacher/);
			assert.equal(popover.querySelector('[data-testid="curricula-slot-reset"]'), null);
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("H1 & R3: placedPluginActions gates allowDraft, Composer orders [Mic] [Attach] [Draw] [Send], and scratch Drawing Pad exports PNG with zero draft RPCs", async () => {
		const drawAction: PluginAction = { id: "draw", name: "Draw", run: () => {} };
		const draftPlacement: PluginActionPlacement = {
			id: "input-bar-draw",
			actionId: "draw",
			location: "input-bar",
			sessions: ["teaching", "practice", "curriculum-architect"],
			allowDraft: true,
		};
		const sessionOnlyPlacement: PluginActionPlacement = {
			id: "input-bar-session-only",
			actionId: "draw",
			location: "input-bar",
			sessions: ["teaching"],
		};
		const fakePlugin = {
			info: { id: "drawing-pad", enabled: true },
			phase: "active",
			actions: [drawAction],
			placements: [draftPlacement, sessionOnlyPlacement],
			actionBusy: [],
		} as unknown as FrontendPlugin;

		const surfaceTarget = {} as unknown as PluginSurfaceTarget;

		const teachMatches = placedPluginActions([fakePlugin], {
			placement: "input-bar",
			surface: "draft",
			draftKey: "home",
			kind: "teaching",
			surfaceTarget,
			onAttachImage: () => {},
		});
		assert.deepEqual(teachMatches.map((m) => m.key), ["drawing-pad/input-bar-draw"]);

		const currMatches = placedPluginActions([fakePlugin], {
			placement: "input-bar",
			surface: "draft",
			draftKey: "curricula-new",
			kind: "curriculum-architect",
			surfaceTarget,
			onAttachImage: () => {},
		});
		assert.deepEqual(currMatches.map((m) => m.key), ["drawing-pad/input-bar-draw"]);

		const arenaMatches = placedPluginActions([fakePlugin], {
			placement: "input-bar",
			surface: "draft",
			draftKey: "chat-new",
			kind: "arena",
			surfaceTarget,
			onAttachImage: () => {},
		});
		assert.deepEqual(arenaMatches, [], "Arena must not receive draft Drawing Pad");

		// R3 canonical Row 2 instrument order: [Mic] [Attach] [Draw] [Send]
		const composerHtml = renderWithInteractionLayers(
			<Composer
				busy={false}
				value="hello"
				onChange={() => {}}
				onSend={() => {}}
				onStop={() => {}}
				canSend
				onAttachFiles={() => {}}
				attachButtonTestId="test-attach"
				submitAriaLabel="Send test"
				dictationSlot={<button type="button" data-testid="test-mic">Mic</button>}
				drawSlot={<button type="button" data-testid="test-draw">Draw</button>}
			/>,
		);
		const micIdx = composerHtml.indexOf('data-testid="test-mic"');
		const attachIdx = composerHtml.indexOf('data-testid="test-attach"');
		const drawIdx = composerHtml.indexOf('data-testid="test-draw"');
		const sendIdx = composerHtml.indexOf('aria-label="Send test"');
		assert.ok(micIdx > -1 && attachIdx > -1 && drawIdx > -1 && sendIdx > -1);
		assert.ok(micIdx < attachIdx && attachIdx < drawIdx && drawIdx < sendIdx, "R3 instrument order must be [Mic] [Attach] [Draw] [Send]");

		// Scratch Drawing Pad activation: verify allowDraft placement + zero save-draft/load-draft/delete-draft RPCs
		const rpcCalls: string[] = [];
		const registeredActions: PluginAction[] = [];
		const registeredPlacements: PluginActionPlacement[] = [];
		let mountedClose: ((opts?: { discard?: boolean }) => void) | undefined;
		const controller = new AbortController();

		const dispose = await drawingPadActivate({
			manifest: { id: "drawing-pad", name: "Drawing Pad", version: "1.0.0", apiVersion: 1 },
			signal: controller.signal,
			cleanup: () => {},
			call: async (method: string) => {
				rpcCalls.push(method);
				if (method === "get-settings") {
					return { revision: 1, darkInkColor: "auto", lightInkColor: "auto", imageScale: 50 };
				}
				return {};
			},
			onNotification: () => () => {},
			onAppEvent: () => () => {},
			onResync: () => () => {},
			registerSettings: () => ({ update() {}, dispose() {} }),
			registerAction: (a: PluginAction) => {
				registeredActions.push(a);
				return () => {};
			},
			placeAction: (p: PluginActionPlacement) => {
				registeredPlacements.push(p);
				return () => {};
			},
			registerImageAnnotator: () => () => {},
			registerSubmissionInterceptor: () => () => {},
			registerShortcut: () => () => {},
			ui: {
				openSurface: () => {
					mountedClose = () => {};
					return { dispose: () => { mountedClose?.(); } };
				},
			},
		} as unknown as Parameters<typeof drawingPadActivate>[0]);

		try {
			assert.ok(
				registeredPlacements.some((p) => p.location === "input-bar" && p.id === "input-bar-draw" && p.allowDraft === true),
				"Drawing Pad must register input-bar-draw with allowDraft: true",
			);
			const draw = registeredActions.find((a) => a.id === "draw")!;
			assert.ok(draw);
			const draftCtx: PluginActionContext = {
				placement: "input-bar",
				surface: "draft",
				draftKey: "home",
				kind: "teaching",
				surfaceTarget,
				onAttachImage: () => {},
			};
			await draw.run(draftCtx);
			assert.equal(
				rpcCalls.filter((m) => m === "save-draft" || m === "load-draft" || m === "delete-draft").length,
				0,
				"draft:* Drawing Pad must make 0 draft persistence RPCs",
			);
		} finally {
			if (typeof dispose === "function") dispose();
		}
	});

	it("H5: RoomRail puts lh-drag strictly on the empty flex-1 spacer, blurs rail-home on pointer click, and closed SidebarPanel has zero lh-drag", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={mockRouter}>
						<InteractionLayersProvider>
							<TooltipProvider>
								<RoomRail
									pathname="/"
									activeSheet={null}
									mode="light"
									onToggleLessons={() => {}}
									onTogglePractice={() => {}}
									onToggleCurricula={() => {}}
									onSwitchLights={() => {}}
									onSettings={() => {}}
								/>
								<SidebarPanel
									side="left"
									open={false}
									mode="inline"
									mounted
									widthPx={280}
									ariaLabel="Lessons"
									testId="lessons-drawer"
									scrimTestId="lessons-scrim"
									onClose={() => {}}
									title="Lessons"
								>
									<div>body</div>
								</SidebarPanel>
							</TooltipProvider>
						</InteractionLayersProvider>
					</AppRouterContext.Provider>,
				);
			});

			const nav = host.querySelector('[data-testid="room-rail"]')!;
			assert.doesNotMatch(nav.className, /\blh-drag\b/, "RoomRail <nav> must NOT carry lh-drag");
			const railDrags = Array.from(nav.querySelectorAll(".lh-drag"));
			assert.equal(railDrags.length, 1, "only the single empty middle spacer inside RoomRail may carry lh-drag");
			assert.match(railDrags[0]!.className, /\bflex-1\b/);
			assert.equal(railDrags[0]!.getAttribute("aria-hidden"), "true");

			const homeLink = host.querySelector<HTMLAnchorElement>('[data-testid="rail-home"]')!;
			assert.ok(homeLink);
			assert.match(homeLink.className, /\bcursor-pointer\b/);
			assert.equal(homeLink.closest(".lh-drag"), null, "rail-home must have zero lh-drag ancestors");

			// Pointer click (detail=1) blurs rail-home so Enter on Home resumes immediately; keyboard click (detail=0) keeps focus
			let blurCalls = 0;
			homeLink.blur = () => {
				blurCalls++;
			};
			await act(async () => {
				homeLink.focus();
				homeLink.dispatchEvent(makeClickEvent(0));
			});
			assert.equal(blurCalls, 0, "keyboard click (detail=0) preserves focus on rail-home");
			await act(async () => {
				homeLink.dispatchEvent(makeClickEvent(1));
			});
			assert.equal(blurCalls, 1, "pointer click (detail=1) on rail-home must blur focus");

			// Closed SidebarPanel has ZERO .lh-drag elements
			const closedDrawer = host.querySelector('[data-testid="lessons-drawer"]')!;
			assert.equal(closedDrawer.querySelectorAll(".lh-drag").length, 0, "closed left SidebarPanel must have 0 .lh-drag elements");

			// Open SidebarPanel restores .lh-drag on its header
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<TooltipProvider>
							<SidebarPanel
								side="left"
								open
								mode="inline"
								mounted
								widthPx={280}
								ariaLabel="Lessons"
								testId="lessons-drawer"
								scrimTestId="lessons-scrim"
								onClose={() => {}}
								title="Lessons"
							>
								<div>body</div>
							</SidebarPanel>
						</TooltipProvider>
					</InteractionLayersProvider>,
				);
			});
			const openDrawer = host.querySelector('[data-testid="lessons-drawer"]')!;
			assert.equal(openDrawer.querySelectorAll(".lh-drag").length, 1, "open left SidebarPanel header restores lh-drag");

			// MinimalHome standalone render check
			const minimalHtml = renderWithInteractionLayers(<MinimalHome enableFileDrop={false} />);
			assert.match(minimalHtml, /top-14/);
		} finally {
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
