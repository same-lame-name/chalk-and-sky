import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";

// Isolate SQLite stores in an ephemeral temp directory before importing server modules.
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ui-ws3-sky-"));
process.env.LH_DATA_DIR = tmpDataDir;

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
class MockEventSource {
	addEventListener() {}
	removeEventListener() {}
	close() {}
}
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	EventSource: MockEventSource,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(dom.window, "innerWidth", { configurable: true, writable: true, value: 1440 });
const restoreModalDom = installModalDom(dom);

const originalFetch = globalThis.fetch;
const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { TooltipProvider } = await import("../components/ui/tooltip.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { SidebarProvider } = await import("../components/sidebar/sidebar-context.tsx");
const { ActivityProvider } = await import("../components/activity-dock.tsx");
const { PlanSlot } = await import("../components/board/plan-slot.tsx");
const { TopBar } = await import("../components/top-bar.tsx");
const { ChatHeader } = await import("../components/room/chat-header.tsx");
const { ChatRoomProvider } = await import("../components/room/chat-room-context.tsx");
const { formatSessionPillLabel } = await import("../components/session-controls-popover.tsx");
const { SkySyncPill } = await import("../components/sky-sync-pill.tsx");
const {
	derivedNodeStatus,
	derivePlanStatuses,
	derivePlanStatusesLh,
	resolveSessionMode,
} = await import("../src/core/index.ts");
import type { PlanTree } from "../src/core/index.ts";
const { stores } = await import("../src/server/stores.ts");
const { sessionCoverage } = await import("../src/server/chats.ts");
const { recordSkyEvidenceBatch } = await import("../src/store/sky-evidence.ts");

after(() => {
	globalThis.fetch = originalFetch;
	restoreModalDom();
	try {
		fs.rmSync(tmpDataDir, { recursive: true, force: true });
	} catch { /* best-effort cleanup */ }
});

const routerStub = {
	back: () => {},
	forward: () => {},
	refresh: () => {},
	push: () => {},
	replace: () => {},
	prefetch: () => {},
} as unknown as React.ComponentProps<typeof AppRouterContext.Provider>["value"];

function mount(node: React.ReactNode) {
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(
			<AppRouterContext.Provider value={routerStub}>
				<PathnameContext.Provider value="/chat/c_test">
					<TooltipProvider>
						<ServerEventsProvider>
							<SidebarProvider>
								<ActivityProvider>
									<InteractionLayersProvider>{node}</InteractionLayersProvider>
								</ActivityProvider>
							</SidebarProvider>
						</ServerEventsProvider>
					</TooltipProvider>
				</PathnameContext.Provider>
			</AppRouterContext.Provider>,
		);
	});
	return {
		host,
		unmount: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

describe("UI-WS3 Pillars 3 & 6 — Established Plan Roots (LP4), Calm Pill (Q2) & Contributed Sky Stars (LP5)", () => {
	it("derivePlanStatuses & derivePlanStatusesLh return 'established' for non-sink roots, enforce sink guard, and let current/visited win", () => {
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "root_a", title: "Vectors", established: true },
				{ id: "mid_b", title: "Dot Product" },
				// Hand-crafted malicious/buggy established flag on a sink node must NEVER become established
				{ id: "sink_c", title: "Projection", established: true },
			],
			edges: [
				{ from: "root_a", to: "mid_b" },
				{ from: "mid_b", to: "sink_c" },
			],
		};

		const uiInit = derivePlanStatuses(tree, []);
		const lhInit = derivePlanStatusesLh(tree, []);
		assert.equal(derivedNodeStatus(uiInit, "root_a"), "established");
		assert.equal(derivedNodeStatus(lhInit, "root_a"), "established");
		assert.equal(derivedNodeStatus(uiInit, "sink_c"), "upcoming", "sink node must NEVER receive established status");
		assert.equal(derivedNodeStatus(lhInit, "sink_c"), "upcoming", "sink node must NEVER receive established status");

		// Explicitly tagging root_a then mid_b promotes root_a to visited and mid_b to current.
		const progressed = derivePlanStatuses(tree, [
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "root_a" } }] },
			{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "mid_b" } }] },
		]);
		assert.equal(derivedNodeStatus(progressed, "root_a"), "visited");
		assert.equal(derivedNodeStatus(progressed, "mid_b"), "current");
	});

	it("PlanSlot renders 1-2 visited steps inline (0 toggles), collapses at >=3 visited steps, and omits dead 'Jump to this part' on established roots", () => {
		const treeTwoVisited: PlanTree = {
			version: 1,
			nodes: [
				{ id: "est_1", title: "Basic Algebra", established: true },
				{ id: "v_1", title: "Step One" },
				{ id: "v_2", title: "Step Two" },
				{ id: "cur_1", title: "Step Three" },
			],
			edges: [
				{ from: "est_1", to: "v_1" },
				{ from: "v_1", to: "v_2" },
				{ from: "v_2", to: "cur_1" },
			],
		};
		const msgsTwoVisited = [
			{ parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree: treeTwoVisited } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "v_1" } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "v_2" } }] },
			{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "cur_1" } }] },
		];

		const m1 = mount(
			<PlanSlot
				messages={msgsTwoVisited}
				alwaysVisible
				onJumpToStep={() => {}}
				onSteerStep={() => {}}
			/>,
		);
		try {
			assert.equal(
				m1.host.querySelectorAll('[data-testid="plan-visited-toggle"]').length,
				0,
				"1-2 visited steps must render inline without a collapse toggle",
			);
			assert.equal(m1.host.querySelectorAll('[data-plan-visited-item]').length, 2);

			// Click established root -> must show 'Pre-known' and 'Ask teacher to review', NEVER 'Jump to this part'
			const estRow = m1.host.querySelector<HTMLElement>('[data-plan-established-item="est_1"]');
			assert.ok(estRow);
			assert.match(estRow.textContent ?? "", /Pre-known/);
			const estBtn = estRow.querySelector<HTMLButtonElement>("button");
			assert.ok(estBtn);
			act(() => estBtn.click());
			assert.match(estRow.textContent ?? "", /Ask teacher to review/);
			assert.doesNotMatch(estRow.textContent ?? "", /Jump to this part/);
		} finally {
			m1.unmount();
		}

		// With 3 visited steps, PlanSlot collapses into plan-visited-toggle.
		const treeThreeVisited: PlanTree = {
			version: 1,
			nodes: [
				{ id: "v_1", title: "One" },
				{ id: "v_2", title: "Two" },
				{ id: "v_3", title: "Three" },
				{ id: "cur_1", title: "Four" },
			],
			edges: [
				{ from: "v_1", to: "v_2" },
				{ from: "v_2", to: "v_3" },
				{ from: "v_3", to: "cur_1" },
			],
		};
		const msgsThreeVisited = [
			{ parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree: treeThreeVisited } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "v_1" } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "v_2" } }] },
			{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "v_3" } }] },
			{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "cur_1" } }] },
		];
		const m2 = mount(<PlanSlot messages={msgsThreeVisited} alwaysVisible />);
		try {
			assert.equal(m2.host.querySelectorAll('[data-testid="plan-visited-toggle"]').length, 1);
		} finally {
			m2.unmount();
		}
	});

	it("ChatHeader renders compact 6/11 count beside plan-current mark, TopBar board renders bottom fade, and Q2 pill formats calm human labels", () => {
		assert.equal(formatSessionPillLabel("deepseek/deepseek-flash", "max"), "DeepSeek Flash");
		assert.equal(
			formatSessionPillLabel("anthropic/claude-sonnet-4", "high", { developerMode: true }),
			"claude-sonnet-4 · high",
		);

		const titleInputRef = React.createRef<HTMLInputElement>();
		const titleButtonRef = React.createRef<HTMLButtonElement>();
		const emptyRef = React.createRef<HTMLDivElement>();
		const { host, unmount } = mount(
			<ChatRoomProvider
				state={{
					chatId: "c_hdr",
					kind: "teach",
					sessionModeSpec: resolveSessionMode("teach", []),
					sessionPhase: "teach",
					modeReadOnly: false,
					busy: false,
					compacting: false,
					hasPlan: true,
					planTree: null,
					hasActiveCheck: false,
					practiceEnded: false,
					globalStrongModel: undefined,
				}}
				actions={{
					openPlan: () => {},
					openSetup: () => {},
					openSettingsRooms: () => {},
					openSettingsProviders: () => {},
					openRoomModelPicker: () => {},
					useGlobalModel: async () => true,
					syncFromServer: async () => {},
					sendText: () => {},
				}}
				meta={{
					scrollContextRef: { current: null },
					sessionFindScopeRef: emptyRef,
					composerInputRef: emptyRef,
					transcriptColumnRef: emptyRef,
				}}
			>
				<ChatHeader
					messages={[]}
					phases={["teach"]}
					controller={null}
					titleText="Gauss's Law & Flux"
					renaming={false}
					titleDraft=""
					onTitleDraftChange={() => {}}
					onStartRenaming={() => {}}
					onCommitRename={() => {}}
					onCancelRenaming={() => {}}
					titleInputRef={titleInputRef}
					titleButtonRef={titleButtonRef}
					isNamingRoom={false}
					titleBlooming={false}
					titleSettleSeq={0}
					hasAnyCompanion
					planModel={{
						established: [],
						visited: [],
						current: { id: "n6", title: "Spherical Symmetry" },
						currentIndex: 6,
						upcoming: [],
						total: 11,
						complete: false,
						nodeStates: {},
						hasPendingQuestion: false,
					}}
					companionOpen={false}
					planOpen={false}
					onToggleCompanion={() => {}}
					onTogglePlan={() => {}}
					onPreloadPlan={() => {}}
					rightPluginPanels={[]}
					hasSidePanelDocked={false}
					actionContext={() =>
						({ placement: "top-bar", surface: "session", sessionId: "c_hdr", kind: "teach" }) as unknown as ReturnType<
							React.ComponentProps<typeof ChatHeader>["actionContext"]
						>
					}
					captureActionContext={() => undefined}
					refreshPluginActions={{ current: () => {} }}
					turns={[]}
					contextTokens={null}
					cliContextWindow={null}
					coverageTick={0}
					initialChatSettingsSeeded={false}
					onModelChange={() => {}}
				/>
			</ChatRoomProvider>,
		);
		try {
			const compact = host.querySelector<HTMLElement>('[data-testid="header-plan-compact-count"]');
			assert.ok(compact);
			assert.equal(compact.textContent?.trim(), "6/11");
			assert.ok(host.querySelector('[data-testid="topbar-bottom-fade"]'), "TopBar board must render 16px bottom fade");
		} finally {
			unmount();
		}

		// Also check TopBar non-board omits bottomFade by default.
		const mPlain = mount(<TopBar><span>Plain</span></TopBar>);
		try {
			assert.equal(mPlain.host.querySelector('[data-testid="topbar-bottom-fade"]'), null);
		} finally {
			mPlain.unmount();
		}
	});

	it("sessionCoverage returns contributedStars (isNew + evidenceSummary) and SkySyncPill fixes 0-star false positive & opens SkyReferencePeek (LP5)", async () => {
		const birthChat = stores.chatStore.createChat("Physics 1", "teach");
		const revisitChat = stores.chatStore.createChat("Physics 2", "teach");
		const now = new Date().toISOString();

		stores.graphStore.appendNode({
			id: "n_newton2",
			name: "Newton's Second Law",
			statement: "$F = ma$ connects net force to acceleration.",
			aliases: [],
			createdAt: now,
			provenance: [
				{ chatId: birthChat.id, messageId: "m1" },
				{ chatId: revisitChat.id, messageId: "m2" },
			],
		});
		recordSkyEvidenceBatch([
			{
				nodeId: "n_newton2",
				chatId: birthChat.id,
				sourceKind: "practice_conclude",
				outcome: "solved",
				createdAt: now,
			},
		]);

		const birthCov = sessionCoverage(birthChat.id);
		assert.ok(birthCov);
		assert.equal(birthCov.totalContributedStars, 1);
		assert.deepEqual(birthCov.contributedStars, [
			{
				id: "n_newton2",
				name: "Newton's Second Law",
				isNew: true,
				evidenceSummary: "Solved cleanly",
			},
		]);

		const revisitCov = sessionCoverage(revisitChat.id);
		assert.ok(revisitCov);
		assert.equal(revisitCov.totalContributedStars, 1);
		assert.equal(revisitCov.contributedStars[0]!.isNew, false, "linked re-encounter has isNew: false");

		const emptyCoverage = {
			totalMessages: 4,
			coveredCount: 4,
			uncoveredCount: 0,
			coveredTokens: 1200,
			uncoveredTokens: 0,
			running: false,
			lastFoldedAt: now,
			contributedStars: [],
			totalContributedStars: 0,
		};
		const starsCoverage = {
			totalMessages: 6,
			coveredCount: 6,
			uncoveredCount: 0,
			coveredTokens: 2400,
			uncoveredTokens: 0,
			running: false,
			lastFoldedAt: now,
			contributedStars: [
				{ id: "n_1", name: "Newton's Second Law", isNew: true, evidenceSummary: "Solved cleanly" },
			],
			totalContributedStars: 1,
		};

		// Mock fetch for SkySyncPill + SkyReferencePeek
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/chats/c_empty_sky/coverage")) {
				return new Response(JSON.stringify({ coverage: emptyCoverage }), { status: 200, headers: { "content-type": "application/json" } });
			}
			if (url.includes("/api/chats/c_with_stars/coverage")) {
				return new Response(JSON.stringify({ coverage: starsCoverage }), { status: 200, headers: { "content-type": "application/json" } });
			}
			if (url.includes("/api/settings")) {
				return new Response(JSON.stringify({ settings: { graph: { enabled: true, extractionChunkTokens: 8192 } } }), { status: 200, headers: { "content-type": "application/json" } });
			}
			if (url.includes("/api/knowledge/n_1")) {
				return new Response(
					JSON.stringify({
						canonicalId: "n_1",
						node: { id: "n_1", name: "Newton's Second Law", statement: "$F = ma$" },
						buildsOn: [],
						leadsTo: [],
						provenance: [],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
		}) as typeof fetch;

		// 0-star checked room: must render "Sky checked", NEVER "In your Sky" or "Highlight this room's stars"
		const mEmpty = mount(
			<SkySyncPill
				chatId="c_empty_sky"
				kind="teach"
				defaultOpen
				initialGraphRead={{ enabled: true, chunkTokens: 8192 }}
				initialCoverage={emptyCoverage}
			/>,
		);
		try {
			const pillText = mEmpty.host.querySelector('[data-testid="sky-sync-pill"]')?.textContent ?? "";
			assert.match(pillText, /Sky checked/);
			assert.doesNotMatch(pillText, /In your Sky/);
			assert.equal(mEmpty.host.querySelector('[data-testid="sky-sync-see-stars"]'), null);
			assert.equal(mEmpty.host.querySelector('[data-testid="sky-sync-contributed-stars"]'), null);
		} finally {
			mEmpty.unmount();
		}

		// Contributed stars list inside popover + click opens SkyReferencePeek
		const mStars = mount(
			<SkySyncPill
				chatId="c_with_stars"
				kind="teach"
				defaultOpen
				initialGraphRead={{ enabled: true, chunkTokens: 8192 }}
				initialCoverage={starsCoverage}
			/>,
		);
		try {
			const pillText = mStars.host.querySelector('[data-testid="sky-sync-pill"]')?.textContent ?? "";
			assert.match(pillText, /In your Sky/);
			const starsBox = mStars.host.querySelector('[data-testid="sky-sync-contributed-stars"]');
			assert.ok(starsBox, "popover must list contributed stars");
			assert.match(starsBox.textContent ?? "", /Newton's Second Law/);
			assert.match(starsBox.textContent ?? "", /Solved cleanly/);

			const starBtn = starsBox.querySelector<HTMLButtonElement>('[data-testid="sky-sync-star-n_1"]');
			assert.ok(starBtn);
			await act(async () => {
				starBtn.click();
				await Promise.resolve();
			});
			const peek = dom.document.querySelector('[data-testid="sky-reference-peek"]');
			assert.ok(peek, "clicking a contributed star must open SkyReferencePeek");
		} finally {
			mStars.unmount();
		}
	});
});
