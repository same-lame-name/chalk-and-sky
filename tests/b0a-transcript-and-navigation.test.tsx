import React, { act, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { GET as chatGET } from "../app/api/chats/[id]/route.ts";
import { SessionModel } from "../components/room/session-model.ts";
import type { LhMessage, LhViewMessage } from "../src/core/index.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	CustomEvent: dom.window.CustomEvent,
	Event: dom.window.Event,
	MutationObserver: dom.window.MutationObserver,
	ResizeObserver: class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
	IS_REACT_ACT_ENVIRONMENT: true,
});
if (typeof dom.window.HTMLElement.prototype.getAnimations !== "function") {
	dom.window.HTMLElement.prototype.getAnimations = () => [];
}
if (!dom.window.location) {
	Object.defineProperty(dom.window, "location", {
		configurable: true,
		value: { hash: "", pathname: "/", search: "", origin: "http://localhost" },
	});
}

const { useTranscriptStageAndDock } = await import("../components/platform/use-transcript-stage.ts");
const { SessionMessageNavigation } = await import("../components/session-navigation.tsx");
const { TranscriptViewportProvider } = await import("../components/transcript-viewport-controller.tsx");
const { ChatTranscript } = await import("../components/chat-transcript.tsx");
const { PluginsProvider } = await import("../components/plugins.tsx");
const { JobsContext } = await import("../components/jobs-context.ts");
const { GraphView } = await import("../components/graph-view.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { EmbeddedChat } = await import("../components/chat.tsx");
const { useChatRoomModel } = await import("../components/room/use-chat-room-model.ts");
const { SidebarRegistryProvider, createSidebarRegistryStore } = await import("../components/sidebar-registry.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

const mockRouter = {
	bfcacheId: "b0a-test",
	back() {},
	forward() {},
	refresh() {},
	hmrRefresh() {},
	push() {},
	replace() {},
	async prefetch() {},
};
const noopConnect = () => ({ close() {}, onOpen() {}, onEvent() {} });

const mockFetchPayload = (url: string): unknown => {
	if (url.includes("/side-chats")) {
		return { threads: [], answering: {} };
	}
	if (url.includes("/api/models")) {
		return { models: [], slots: { strong: null, cheap: null, vision: null }, rolePins: {}, defaults: null, providers: [] };
	}
	if (url.includes("/api/graph/sources")) {
		return { organization: { version: 1, folders: [], placements: {} }, sources: [] };
	}
	if (url.includes("/api/graph/status")) {
		return { runs: [] };
	}
	if (url.includes("/api/plugins")) {
		return { plugins: [], directory: "/test-plugins" };
	}
	return {};
};

function TestShell({ pathname = "/", children }: { pathname?: string; children: React.ReactNode }) {
	return (
		<InteractionLayersProvider>
			<AppRouterContext.Provider value={mockRouter}>
				<PathnameContext.Provider value={pathname}>
					<ServerEventsProvider connect={noopConnect}>
						<PluginsProvider initialSlotManifests={[]}>{children}</PluginsProvider>
					</ServerEventsProvider>
				</PathnameContext.Provider>
			</AppRouterContext.Provider>
		</InteractionLayersProvider>
	);
}

function makeTempDir(prefix: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withDataDirAsync<T>(dir: string, fn: () => Promise<T>): Promise<T> {
	const prev = PATHS.data;
	(PATHS as { data: string }).data = dir;
	try {
		return await fn();
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prev;
	}
}

describe("B-0A: Transcript staging, deep-link hash watch, turnOrdinalBase & ?tailLimit coverage", () => {
	it("expectNewAnchor: true NEVER snaps backward to previousAnchorEl on frame 7 and stages cleanly when new anchor mounts on frame 9", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const rafQueue: Array<FrameRequestCallback> = [];
		const origRaf = globalThis.requestAnimationFrame;
		const origCaf = globalThis.cancelAnimationFrame;
		let nextId = 1;
		const activeIds = new Map<number, FrameRequestCallback>();
		globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
			const id = nextId++;
			activeIds.set(id, cb);
			rafQueue.push(cb);
			return id;
		}) as typeof requestAnimationFrame;
		globalThis.cancelAnimationFrame = ((id: number) => {
			activeIds.delete(id);
		}) as typeof cancelAnimationFrame;

		const glides: Array<{ kind: string; targetScrollTop: number }> = [];
		const harnessRef: {
			api: ReturnType<typeof useTranscriptStageAndDock> | null;
			scrollerEl: HTMLDivElement | null;
			contentEl: HTMLDivElement | null;
		} = { api: null, scrollerEl: null, contentEl: null };

		function Harness() {
			const scrollRef = useRef<HTMLDivElement | null>(null);
			const contentRef = useRef<HTMLDivElement | null>(null);
			const stateRef = useRef({
				phase: "settled-reading" as const,
				frozenReturnPhase: null,
				frozenScrollTop: null,
				isStreaming: false,
				hasMoreBelow: false,
				tailOccludedByNewContentOrGrowth: false,
				wasAtTail: true,
				occludedPx: 0,
				userHasScrolled: false,
				stageRunwayPx: 0,
				pillVariant: "hidden" as const,
			});
			const activeStageRef = useRef(null);
			const liveAnchorRef = useRef(null);
			const overlayGeometryRef = useRef(null);
			const baselineOverlayBandRef = useRef<number | null>(100);
			const dockCollisionRef = useRef({ active: false, moved: false, resolvers: [] });

			harnessRef.api = useTranscriptStageAndDock({
				scrollRef,
				contentRef,
				stateRef,
				activeStageRef,
				liveAnchorRef,
				overlayGeometryRef,
				baselineOverlayBandRef,
				dockCollisionRef,
				stageTopPaddingPx: 24,
				defaultFadeClearancePx: 12,
				dispatch: () => stateRef.current,
				writeScrollTop: () => {},
				applyRunwayFillerHeight: () => {},
				finishDockCollision: () => {},
				cancelGlide: () => {},
				startGlide: async (opts) => {
					glides.push({ kind: opts.kind, targetScrollTop: opts.targetScrollTop });
					return true;
				},
				getVisibleGeometry: () => ({
					scrollerRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 } as DOMRect,
					overlayTop: 500,
					visibleHeight: 500,
					fadeClearancePx: 12,
					overlayBandHeight: 112,
				}),
				measureOcclusion: () => ({ occludedPx: 0, hasMoreBelow: false }),
				refreshLiveAnchor: () => {},
			});

			return (
				<div
					ref={(el) => {
						scrollRef.current = el;
						harnessRef.scrollerEl = el;
					}}
				>
					<div
						ref={(el) => {
							contentRef.current = el;
							harnessRef.contentEl = el;
						}}
					>
						<div data-turn-stage-anchor="true" data-turn-ordinal="1" id="old-anchor">
							Old turn
						</div>
						<div data-transcript-tail="" />
						<div data-turn-stage-runway="" />
					</div>
				</div>
			);
		}

		try {
			await act(async () => {
				root.render(<Harness />);
			});
			assert.ok(harnessRef.api && harnessRef.scrollerEl && harnessRef.contentEl);
			const { api, scrollerEl, contentEl } = harnessRef;
			Object.defineProperty(scrollerEl, "clientHeight", { value: 600, configurable: true });
			Object.defineProperty(scrollerEl, "scrollHeight", { value: 1200, configurable: true });
			scrollerEl.getBoundingClientRect = () =>
				({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 }) as DOMRect;
			const oldAnchor = document.getElementById("old-anchor")!;
			oldAnchor.getBoundingClientRect = () =>
				({ top: 100, bottom: 140, left: 0, right: 800, width: 800, height: 40 }) as DOMRect;

			// Case 1: expectNewAnchor: true and NO new anchor mounts for 14 frames -> 0 backward snaps
			await act(async () => {
				api.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
			});
			for (let f = 0; f < 14; f++) {
				const cb = rafQueue.shift();
				if (cb) {
					await act(async () => cb(performance.now()));
				}
			}
			assert.equal(glides.length, 0, "must never snap backward to old anchor even after frame 7");

			// Case 2: expectNewAnchor: true and a NEW anchor mounts on frame 9 -> stages cleanly!
			await act(async () => {
				api.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
			});
			for (let f = 0; f < 8; f++) {
				const cb = rafQueue.shift();
				if (cb) await act(async () => cb(performance.now()));
			}
			assert.equal(glides.length, 0, "still waiting on frame 8 before new anchor mounts");

			const newAnchor = document.createElement("div");
			newAnchor.setAttribute("data-turn-stage-anchor", "true");
			newAnchor.setAttribute("data-turn-ordinal", "2");
			newAnchor.getBoundingClientRect = () =>
				({ top: 450, bottom: 490, left: 0, right: 800, width: 800, height: 40 }) as DOMRect;
			contentEl.insertBefore(newAnchor, contentEl.querySelector("[data-transcript-tail]")!);

			const cb9 = rafQueue.shift();
			assert.ok(cb9, "frame 9 retry callback still scheduled for expectNewAnchor");
			await act(async () => cb9(performance.now()));
			assert.equal(glides.length, 1, "staged once new anchor mounted on frame 9");
		} finally {
			globalThis.requestAnimationFrame = origRaf;
			globalThis.cancelAnimationFrame = origCaf;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("SessionMessageNavigation retries asynchronously via MutationObserver on dynamic hashchange", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const jumped: string[] = [];
		const scrollContainer = document.createElement("div");
		document.body.appendChild(scrollContainer);

		const ctxValue = {
			scrollRef: { current: scrollContainer },
			contentRef: { current: scrollContainer },
			isAtBottom: true,
			stopScroll: () => {},
			jumpToTarget: async (target: HTMLElement | Range) => {
				if (target instanceof HTMLElement) jumped.push(target.id);
				return true;
			},
			subscribeUserScroll: () => () => {},
		};

		try {
			window.location.hash = "";
			await act(async () => {
				root.render(
					<TranscriptViewportProvider value={ctxValue as never}>
						<SessionMessageNavigation />
					</TranscriptViewportProvider>,
				);
			});

			// Trigger dynamic hashchange BEFORE target message element is in DOM
			window.location.hash = "#message-m_async_42";
			await act(async () => {
				window.dispatchEvent(new Event("hashchange"));
			});
			assert.deepEqual(jumped, [], "not yet in DOM");

			// Now asynchronously mount the anchor element -> MutationObserver triggers jump!
			await act(async () => {
				const msgEl = document.createElement("div");
				msgEl.id = "message-m_async_42";
				scrollContainer.appendChild(msgEl);
				await new Promise((r) => setTimeout(r, 25));
			});
			assert.deepEqual(jumped, ["message-m_async_42"]);
		} finally {
			window.location.hash = "";
			await act(async () => root.unmount());
			scrollContainer.remove();
			host.remove();
		}
	});

	it("ChatTranscript computes monotonic native turnOrdinalBase across synthetic cut_ dividers", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const nativeMessages = [
			{ id: "m_0", role: "user", content: [{ type: "text", text: "First" }], timestamp: 1 },
			{ id: "m_1", role: "assistant", content: [{ type: "text", text: "Reply 1" }], timestamp: 2 },
			{ id: "m_2", role: "user", content: [{ type: "text", text: "Second" }], timestamp: 3 },
			{ id: "m_3", role: "assistant", content: [{ type: "text", text: "Reply 2" }], timestamp: 4 },
		] as unknown as LhMessage[];

		// Simulate view messages with a synthetic `cut_m_2` divider spliced before `m_2`
		const viewMessages: LhViewMessage[] = [
			{ id: "m_0", role: "user", parts: [{ type: "text", text: "First" }] },
			{ id: "cut_m_2", role: "user", parts: [{ type: "data-compaction-cut", data: { tokensBefore: 50000, at: "2026-01-01" } }] },
			{ id: "m_2", role: "user", parts: [{ type: "text", text: "Second" }] },
		];

		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () => Response.json({ plugins: [], models: [], slots: {}, providers: [] })) as typeof fetch;
		try {
			await act(async () => {
				root.render(
					<TestShell pathname="/chat/c_ord">
						<JobsContext value={[]}>
							<ChatTranscript
								messages={viewMessages}
								nativeMessages={nativeMessages}
								oldestSeq={10}
								chatId="c_ord"
								kind="teach"
								phases={["teach", "teach", "teach"]}
								liveActive={false}
								busy={false}
								compacting={false}
								hasPending={false}
								activeProblemToolCallId={null}
								sourceTextParts={new Map()}
								sideEntries={new Map()}
								sideThreads={[]}
								pastExchangeKeys={new Set()}
								initialSettledKeys={new Set()}
								pluginActivities={new Map()}
								malformedQuestions={[]}
								assistantIndexByMsgIdx={new Map()}
								turns={[]}
								pricing={undefined}
								sealedToolCallIds={new Set()}
								onOpenPlan={() => {}}
								onRetryMalformed={() => {}}
								onOpenSideEntry={() => {}}
							/>
						</JobsContext>
					</TestShell>,
				);
			});

			const userEls = [...host.querySelectorAll<HTMLElement>('[data-testid="user-message"]')];
			assert.equal(userEls.length, 2);
			assert.equal(userEls[0]!.dataset.turnOrdinal, "10", "m_0 -> oldestSeq(10) + nativeIdx(0)");
			assert.equal(userEls[1]!.dataset.turnOrdinal, "12", "m_2 -> oldestSeq(10) + nativeIdx(2), unaffected by cut_ divider");
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("GET /api/chats/[id]?tailLimit=40 on a 100-message chat returns <=40 messages while preserving full-transcript SkySyncPill coverage", async () => {
		const dir = makeTempDir("lh-b0a-tail-");
		try {
			await withDataDirAsync(dir, async () => {
				const chat = chatStore.createChat("Long Lesson");
				const msgs: LhMessage[] = Array.from({ length: 100 }, (_, i) => ({
					id: `msg_${i}`,
					role: i % 2 === 0 ? "user" : "assistant",
					content: [{ type: "text", text: `Substantive classroom turn number ${i} discussing linear algebra.` }],
					timestamp: 1000 + i,
				})) as unknown as LhMessage[];
				chatStore.saveMessages(chat.id, msgs);

				const fullRes = await chatGET(new Request(`http://localhost/api/chats/${chat.id}`), {
					params: Promise.resolve({ id: chat.id }),
				});
				assert.equal(fullRes.status, 200);
				const fullBody = (await fullRes.json()) as {
					messages: LhMessage[];
					coverage: { totalMessages: number; uncoveredCount: number };
				};
				assert.equal(fullBody.messages.length, 100);

				const tailRes = await chatGET(new Request(`http://localhost/api/chats/${chat.id}?tailLimit=40`), {
					params: Promise.resolve({ id: chat.id }),
				});
				assert.equal(tailRes.status, 200);
				const tailBody = (await tailRes.json()) as {
					messages: LhMessage[];
					oldestSeq: number;
					hasMore: boolean;
					totalMessages: number;
					coverage: { totalMessages: number; uncoveredCount: number };
				};
				assert.equal(tailBody.messages.length, 40, "HTTP JSON transmits only the 40-message tail slice");
				assert.equal(tailBody.oldestSeq, 60);
				assert.equal(tailBody.hasMore, true);
				assert.equal(tailBody.totalMessages, 100);
				assert.equal(
					tailBody.coverage.totalMessages,
					fullBody.coverage.totalMessages,
					"SkySyncPill coverage.totalMessages reflects full 100-message transcript, not 40-message tail slice",
				);
				assert.equal(
					tailBody.coverage.uncoveredCount,
					fullBody.coverage.uncoveredCount,
					"SkySyncPill coverage.uncoveredCount matches full transcript",
				);

				// SessionModel compaction fallback: if firstBaseId disappears from server record, keep bounded tail window
				const requestedUrls: string[] = [];
				const metaUpdates: Array<{ oldestSeq: number; hasMore: boolean }> = [];
				const model = new SessionModel({
					chatId: chat.id,
					initialMessages: msgs.slice(80),
					initialHasMore: true,
					initialOldestSeq: 80,
					onWindowMetadata: (m) => metaUpdates.push({ oldestSeq: m.oldestSeq, hasMore: m.hasMore }),
					fetch: async (input) => {
						const url = String(input);
						requestedUrls.push(url);
						// Simulate a compaction that replaced `msg_80` with new IDs while returning 120 messages
						const replaced = Array.from({ length: 120 }, (_, i) => ({
							id: `post_compact_${i}`,
							role: i % 2 === 0 ? "user" : "assistant",
							content: [{ type: "text", text: `Post ${i}` }],
							timestamp: 5000 + i,
						}));
						return new Response(JSON.stringify({ messages: replaced, oldestSeq: 0, hasMore: false, totalMessages: 120 }), {
							status: 200,
						});
					},
				});

				await model.readRecord({ preserveWindowStart: true });
				assert.match(requestedUrls[0]!, /\?tailLimit=/, "tail-sliced SessionModel uses ?tailLimit= on sync");
				assert.equal(
					model.getState().canonicalMessages.length,
					40,
					"missing boundary falls back to bounded tail window instead of dumping all 120 messages",
				);
				assert.equal(metaUpdates.at(-1)?.oldestSeq, 80);
				assert.equal(metaUpdates.at(-1)?.hasMore, true);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("GraphView re-focuses the same node ID on lh:sky-focus-node after selection is dismissed", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const snap = {
			revision: 1,
			nodes: [
				{
					id: "n_eigen",
					name: "Eigenvalues",
					statement: "Scalars lambda with Av = lambda v.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [],
				},
			],
			propositions: [
				{
					id: "n_eigen",
					name: "Eigenvalues",
					statement: "Scalars lambda with Av = lambda v.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [],
				},
			],
			edges: [],
			logicalEdges: [],
			clusters: [],
			chains: [],
			impLinks: [],
			sessions: {},
			fileSources: {},
			nodeSessions: { n_eigen: [] },
			positions: { n_eigen: { x: 100, y: 100 } },
		};

		const origFetch = globalThis.fetch;
		const origRO = globalThis.ResizeObserver;
		const origPath2D = (globalThis as Record<string, unknown>).Path2D;
		const origGcs = globalThis.getComputedStyle;
		const origRaf = globalThis.requestAnimationFrame;
		const origCaf = globalThis.cancelAnimationFrame;
		const canvasProto = Object.getPrototypeOf(dom.document.createElement("canvas"));
		const prevCtx = Object.getOwnPropertyDescriptor(canvasProto, "getContext");
		globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
		globalThis.requestAnimationFrame = (() => 1) as unknown as typeof requestAnimationFrame;
		globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
		(globalThis as Record<string, unknown>).Path2D = class {
			moveTo() {}
			lineTo() {}
			arc() {}
			closePath() {}
			rect() {}
			bezierCurveTo() {}
			quadraticCurveTo() {}
			ellipse() {}
			addPath() {}
		};
		globalThis.getComputedStyle = (() => ({
			fontFamily: "sans-serif",
			getPropertyValue: () => "",
		})) as unknown as typeof getComputedStyle;
		Object.defineProperty(canvasProto, "getContext", {
			configurable: true,
			value() {
				return {
					fillStyle: "#000000",
					strokeStyle: "#000000",
					font: "12px sans-serif",
					setTransform() {},
					clearRect() {},
					fillRect() {},
					beginPath() {},
					arc() {},
					fill() {},
					stroke() {},
					save() {},
					restore() {},
					translate() {},
					scale() {},
					moveTo() {},
					lineTo() {},
					fillText() {},
					measureText: () => ({ width: 40 }),
					getImageData() {
						return { data: [128, 128, 128, 255] };
					},
				};
			},
		});
		globalThis.fetch = (async (input: RequestInfo | URL) => Response.json(mockFetchPayload(String(input)))) as typeof fetch;

		try {
			await act(async () => {
				root.render(
					<TestShell pathname="/knowledge">
						<GraphView initialSnapshot={snap as never} initialFocusNodeId="n_eigen" />
					</TestShell>,
				);
				await new Promise((r) => setTimeout(r, 50));
			});
			assert.ok(host.textContent?.includes("Eigenvalues"), "initial focus selects Eigenvalues");

			// Close the idea panel (e.g., user clicked close button)
			const closeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Close idea panel"], button[aria-label="Close"]');
			if (closeBtn) {
				await act(async () => closeBtn.click());
			}

			// Dispatch lh:sky-focus-node again for the SAME ID -> must re-open cleanly!
			await act(async () => {
				window.dispatchEvent(new CustomEvent("lh:sky-focus-node", { detail: { nodeId: "n_eigen" } }));
				await new Promise((r) => setTimeout(r, 50));
			});
			assert.ok(host.textContent?.includes("Scalars lambda with Av = lambda v."), "lh:sky-focus-node re-opens Eigenvalues");
		} finally {
			globalThis.fetch = origFetch;
			globalThis.ResizeObserver = origRO;
			globalThis.requestAnimationFrame = origRaf;
			globalThis.cancelAnimationFrame = origCaf;
			(globalThis as Record<string, unknown>).Path2D = origPath2D;
			globalThis.getComputedStyle = origGcs;
			if (prevCtx) Object.defineProperty(canvasProto, "getContext", prevCtx);
			else Reflect.deleteProperty(canvasProto, "getContext");
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("useChatRoomModel waits for unloaded anchor message before latching openedInitialSideThreadRef", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const origFetch = globalThis.fetch;
		const aroundCalls: string[] = [];
		const anchorMsg = {
			id: "m_early_anchor",
			role: "assistant",
			content: [{ type: "text", text: "Early theorem statement." }],
			timestamp: 100,
		} as unknown as LhMessage;
		const recentMsg = {
			id: "m_recent_tail",
			role: "user",
			content: [{ type: "text", text: "Recent question." }],
			timestamp: 900,
		} as unknown as LhMessage;

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("aroundMessageId=m_early_anchor")) {
				aroundCalls.push(url);
				return Response.json({
					messages: [anchorMsg],
					hasMoreBefore: true,
					hasMoreAfter: true,
					oldestSeq: 10,
					newestSeq: 10,
					totalMessages: 250,
				});
			}
			return Response.json(mockFetchPayload(url));
		}) as typeof fetch;

		const latestModelRef: { current: ReturnType<typeof useChatRoomModel> | null } = { current: null };
		function Probe() {
			latestModelRef.current = useChatRoomModel({
				chatId: "chat_deep_side",
				title: "Deep Side Thread Test",
				initialMessages: [recentMsg],
				initialHasMore: true,
				initialOldestSeq: 220,
				initialTotalMessages: 250,
				initialSideThreadId: "st_early",
				initialSideChats: [
					{
						id: "st_early",
						open: false,
						createdAt: "2026-01-01T00:00:00.000Z",
						anchor: {
							messageId: "m_early_anchor",
							partId: "m_early_anchor-t0",
							blockIndex: 0,
							blockText: "Early theorem statement.",
						},
						messages: [
							{ id: "sm_1", role: "user", text: "Clarify this", at: "2026-01-01T00:00:01.000Z" },
						],
					},
				],
			});
			return null;
		}

		try {
			await act(async () => {
				root.render(
					<TestShell pathname="/chat/chat_deep_side">
						<Probe />
					</TestShell>,
				);
				await new Promise((r) => setTimeout(r, 60));
			});
			assert.equal(aroundCalls.length, 1, "fetched window around unloaded side-thread anchor");
			assert.ok(latestModelRef.current);
			assert.equal(latestModelRef.current.citations.sideThread.state?.threadId, "st_early", "opened side thread once anchor loaded");
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("EmbeddedChat activates surfaceTarget off /chat/<id> without binding SessionFind or companion cookies", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const sidebarStore = createSidebarRegistryStore();
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => Response.json(mockFetchPayload(String(input)))) as typeof fetch;
		const docProto = Object.getPrototypeOf(dom.document) as object;
		const origCookieDesc = Object.getOwnPropertyDescriptor(docProto, "cookie");
		const writtenCookies: string[] = [];
		Object.defineProperty(dom.document, "cookie", {
			configurable: true,
			get: () => "",
			set: (v: string) => {
				writtenCookies.push(v);
			},
		});

		try {
			await act(async () => {
				root.render(
					<TestShell pathname="/curricula/test">
						<SidebarRegistryProvider store={sidebarStore}>
							<EmbeddedChat
								chatId="chat_arch_embed"
								title="Architect"
								kind="curriculum-architect"
								initialMessages={[]}
							/>
						</SidebarRegistryProvider>
					</TestShell>,
				);
				await new Promise((r) => setTimeout(r, 30));
			});

			// 1. SessionFind is NOT mounted inside EmbeddedChat -> lh:kbd-find does not open find bar
			await act(async () => {
				window.dispatchEvent(new Event("lh:kbd-find"));
			});
			assert.equal(host.querySelector('[data-testid="session-find"]'), null, "SessionFind omitted in EmbeddedChat");

			// 2. Companion is disabled -> no companion cookies written and sidebarRegistry right commands ignored
			assert.equal(writtenCookies.length, 0, "EmbeddedChat never writes companion cookies");
			await act(async () => {
				sidebarStore.dispatchCommand({ type: "open", side: "right", id: "plan" });
			});
			assert.equal(writtenCookies.length, 0);
		} finally {
			globalThis.fetch = origFetch;
			if (origCookieDesc) Object.defineProperty(dom.document, "cookie", origCookieDesc);
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
