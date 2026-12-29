import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";
import {
	COMPANION_OPEN_COOKIE,
	parseCompanionOpenCookie,
	parseSidebarWidthCookie,
	serializeUiCookie,
	sidebarWidthCookieName,
} from "../src/core/index.ts";
import {
	armRoomTransitionClock,
	peekRoomTransitionClock,
	resetRoomTransitionClock,
	ROOM_CURTAIN_FADE_MS,
	ROOM_LOADER_CENTER_CLASS,
	ROOM_LOADER_FRAME_CLASS,
	ROOM_LOADER_MIN_VISIBLE_MS,
	ROOM_LOADER_SHOW_DELAY_MS,
	RoomArrivalCurtain,
	RoomLoaderBadge,
	RoomLoadingShell,
	RoomPendingOverlay,
	roomLoaderLabelForPath,
} from "../components/room-loading-shell.tsx";
import { NavigationPendingProvider, notifyNavigationPending } from "../components/navigation-pending.tsx";
import { CompanionSidebar } from "../components/companion-sidebar.tsx";

const globalsCss = readGlobalsCss();
const chatSrc = readFileSync(new URL("../components/chat.tsx", import.meta.url), "utf8");
const chatHeaderSrc = readFileSync(new URL("../components/room/chat-header.tsx", import.meta.url), "utf8");
const chatOverlaysSrc = readFileSync(new URL("../components/room/chat-overlays.tsx", import.meta.url), "utf8");
const sidebarSrc = readFileSync(new URL("../components/sidebar.tsx", import.meta.url), "utf8");

const readSource = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chatLoadingSrc = readSource("../app/chat/[id]/loading.tsx");
const pluginLoadingSrc = readSource("../app/plugins/[pluginId]/[viewId]/loading.tsx");

let root: Root | undefined;
let cleanupDom: (() => void) | undefined;

function setupDom() {
	const dom = parseHTML("<html><head></head><body><div id='root'></div></body></html>");
	const globals = {
		React,
		window: dom.window,
		self: dom.window,
		document: dom.document,
		Element: dom.window.Element,
		HTMLElement: dom.window.HTMLElement,
		Node: dom.window.Node,
		CustomEvent: dom.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	root = createRoot(dom.document.querySelector("#root")!);
	cleanupDom = () => {
		for (const [k, desc] of saved) {
			if (desc) Object.defineProperty(globalThis, k, desc);
			else Reflect.deleteProperty(globalThis, k);
		}
	};
	return dom;
}

afterEach(async () => {
	if (root) {
		await act(async () => root?.unmount());
		root = undefined;
	}
	cleanupDom?.();
	cleanupDom = undefined;
	resetRoomTransitionClock();
});

describe("Phase 5 — Opacity-only route transitions (zero transform containing-block trap)", () => {
	it("defines lh-board-wipe and lh-route-enter as pure opacity fades without translateY", () => {
		const boardWipeMatch = /@keyframes\s+lh-board-wipe\s*\{[\s\S]*?\n\}/.exec(globalsCss);
		const routeEnterMatch = /@keyframes\s+lh-route-enter\s*\{[\s\S]*?\n\}/.exec(globalsCss);
		assert.ok(boardWipeMatch, "lh-board-wipe keyframe exists");
		assert.ok(routeEnterMatch, "lh-route-enter keyframe exists");
		assert.doesNotMatch(boardWipeMatch[0], /translateY|transform/, "lh-board-wipe must be opacity-only");
		assert.doesNotMatch(routeEnterMatch[0], /translateY|transform/, "lh-route-enter must be opacity-only so position:fixed loaders never trap");
	});
});

describe("Phase 5 — Bolted zero-wobble RoomLoadingShell & readiness veil parity", () => {
	it("anchors RoomLoadingShell and RoomLoaderBadge to the single room-stage optical center with delay-show", () => {
		assert.match(ROOM_LOADER_FRAME_CLASS, /\bflex\b/);
		assert.match(ROOM_LOADER_FRAME_CLASS, /\bitems-center\b/);
		assert.match(ROOM_LOADER_FRAME_CLASS, /\bjustify-center\b/);
		assert.match(ROOM_LOADER_CENTER_CLASS, /\bpointer-events-none\b/);

		const shellHtml = renderToStaticMarkup(<RoomLoadingShell label="Opening the room…" testId="chat-loading-shell" />);
		const hiddenBadgeHtml = renderToStaticMarkup(<RoomLoaderBadge label="Opening the room…" visible={false} />);
		assert.ok(shellHtml.includes('data-testid="chat-loading-shell"'));
		assert.ok(shellHtml.includes("h-dvh w-full"), "RoomLoadingShell spans the full room stage");
		assert.ok(shellHtml.includes(hiddenBadgeHtml), "RoomLoadingShell starts with badge hidden until delay-show threshold (150ms)");
	});

	it("keeps route loading.tsx, plugin loading.tsx, and Chat room-wide readiness veil on one consistent label & bolted badge", () => {
		assert.match(chatLoadingSrc, /Opening the room…/);
		assert.match(pluginLoadingSrc, /Opening the room…/);
		assert.match(chatSrc, /curtainLabel = "Opening the room…"/);
		assert.match(chatSrc, /<RoomLoaderBadge label=\{curtainLabel\} visible=\{[\w.]*curtainBadgeVisible\} \/>/);
		assert.doesNotMatch(chatSrc, /Opening practice…/, "never swap loader copy mid-handoff");
		// Curtain must wrap both Transcript AND CompanionSidebar (the Map is part of the room)
		const curtainIdx = chatSrc.indexOf('data-testid="room-readiness-curtain"');
		const headerIdx = chatSrc.indexOf("<ChatHeader");
		const companionIdx = chatSrc.indexOf("<ChatCompanionPane");
		assert.ok(curtainIdx > 0 && headerIdx > curtainIdx && companionIdx > curtainIdx, "room-readiness-curtain covers the full room including CompanionSidebar");
		assert.match(chatHeaderSrc, /<TopBar/, "ChatHeader renders the TopBar above the curtain");
		assert.match(chatOverlaysSrc, /<CompanionSidebar/, "ChatCompanionPane renders CompanionSidebar");
	});
});

describe("Unified Room Loader & Navigation Continuity Contract", () => {
	it("maps every route pathname 1-to-1 with its app/**/loading.tsx label", () => {
		const routeExpectations: ReadonlyArray<{ path: string; loadingFile: string; expected: string }> = [
			{ path: "/knowledge", loadingFile: "../app/knowledge/loading.tsx", expected: "Opening your Sky…" },
			{ path: "/knowledge?focus=n_1", loadingFile: "../app/knowledge/loading.tsx", expected: "Opening your Sky…" },
			{ path: "/curricula", loadingFile: "../app/curricula/loading.tsx", expected: "Opening your curricula…" },
			{ path: "/curricula/new", loadingFile: "../app/curricula/new/loading.tsx", expected: "Opening the board…" },
			{ path: "/curricula/c_1", loadingFile: "../app/curricula/[id]/loading.tsx", expected: "Opening the curriculum…" },
			{ path: "/chat/new", loadingFile: "../app/chat/new/loading.tsx", expected: "Setting up the desk…" },
			{ path: "/chat/new?mode=practice", loadingFile: "../app/chat/new/loading.tsx", expected: "Setting up the desk…" },
			{ path: "/chat/ch_1", loadingFile: "../app/chat/[id]/loading.tsx", expected: "Opening the room…" },
			{ path: "/settings", loadingFile: "../app/settings/loading.tsx", expected: "Opening Settings…" },
			{ path: "/plugins/a/b", loadingFile: "../app/plugins/[pluginId]/[viewId]/loading.tsx", expected: "Opening the room…" },
			{ path: "/", loadingFile: "../app/loading.tsx", expected: "Opening the room…" },
		];

		for (const { path, loadingFile, expected } of routeExpectations) {
			assert.equal(roomLoaderLabelForPath(path), expected, `roomLoaderLabelForPath("${path}") matches`);
			const loadingSrc = readSource(loadingFile);
			assert.ok(
				loadingSrc.includes(`label="${expected}"`),
				`${loadingFile} uses exact label "${expected}"`,
			);
		}
		assert.equal(roomLoaderLabelForPath(undefined), "Opening the room…");
		assert.equal(roomLoaderLabelForPath(null), "Opening the room…");
	});

	it("mounts RoomPendingOverlay inside AppShell room stage and RoomArrivalCurtain across every non-Chat route with exact label parity", () => {
		assert.match(sidebarSrc, /<RoomPendingOverlay\s*\/>/, "AppShell mounts RoomPendingOverlay inside room stage");
		const dropZoneIdx = sidebarSrc.indexOf("<FilePathDropZone");
		const overlayIdx = sidebarSrc.indexOf("<RoomPendingOverlay");
		assert.ok(dropZoneIdx > 0 && overlayIdx > dropZoneIdx, "RoomPendingOverlay mounts inside FilePathDropZone room stage");

		const routeCurtainChecks: ReadonlyArray<{ file: string; label: string }> = [
			{ file: "../app/knowledge/page.tsx", label: "Opening your Sky…" },
			{ file: "../components/home/home.tsx", label: "Opening the room…" },
			{ file: "../components/new-session.tsx", label: "Setting up the desk…" },
			{ file: "../components/curricula/new-curriculum-room.tsx", label: "Opening the board…" },
			{ file: "../components/plugin-view.tsx", label: "Opening the room…" },
			{ file: "../components/settings/settings-route-view.tsx", label: "Opening Settings…" },
			{ file: "../components/curricula/curriculum-studio.tsx", label: "Opening the curriculum…" },
		];
		for (const { file, label } of routeCurtainChecks) {
			const src = readSource(file);
			assert.ok(
				src.includes(`<RoomArrivalCurtain label="${label}"`),
				`${file} mounts RoomArrivalCurtain with exact label "${label}"`,
			);
		}
		const pluginPageSrc = readSource("../app/plugins/[pluginId]/[viewId]/page.tsx");
		assert.match(pluginPageSrc, /key=\{`\$\{pluginId\}:\$\{viewId\}`\}/, "PluginPage keys PluginViewScreen by pluginId:viewId");
		const draftStudioSrc = readSource("../components/curricula/curriculum-draft-studio.tsx");
		assert.ok(
			draftStudioSrc.includes('curtainLabel="Opening the curriculum…"'),
			"CurriculumDraftStudio passes exact curriculum curtain label to its Chat room",
		);
		const activeStudioSrc = readSource("../components/curricula/curriculum-studio.tsx");
		assert.ok(
			activeStudioSrc.includes("disableCurtain"),
			"Active CurriculumStudio suppresses duplicate inner Chat curtain in Discuss tab",
		);
		const settingsViewSrc = readSource("../components/settings/settings-route-view.tsx");
		assert.ok(
			settingsViewSrc.includes("arrivalCurtain={false}"),
			"SettingsRouteView disables inner Home curtain so only Opening Settings… renders",
		);
	});

	it("RoomPendingOverlay stays hidden before 150ms, ignores same-pathname hops, and clears cleanly on fast arrival", async () => {
		setupDom();
		const renderStage = (pathname: string) =>
			root!.render(
				<PathnameContext.Provider value={pathname}>
					<NavigationPendingProvider />
					<RoomPendingOverlay />
				</PathnameContext.Provider>,
			);

		await act(async () => renderStage("/knowledge"));
		assert.equal(document.querySelector('[data-testid="room-pending-overlay"]'), null);

		// Same-pathname query/hash hop must never arm or show the overlay
		await act(async () => {
			notifyNavigationPending("/knowledge?focus=n_1");
			await new Promise((r) => setTimeout(r, ROOM_LOADER_SHOW_DELAY_MS + 40));
		});
		assert.equal(document.querySelector('[data-testid="room-pending-overlay"]'), null, "same-pathname query hop stays silent");
		assert.equal(peekRoomTransitionClock().active, false, "same-pathname hop never arms transition clock");

		// Fast cross-route arrival (<150ms): never flashes overlay
		await act(async () => {
			notifyNavigationPending("/chat/ch_2");
			await new Promise((r) => setTimeout(r, 40));
		});
		assert.equal(document.querySelector('[data-testid="room-pending-overlay"]'), null, "overlay stays hidden before 150ms");
		assert.equal(peekRoomTransitionClock().shownAtMs, null, "badge not marked visible before 150ms");

		// Pathname commits before 150ms
		await act(async () => renderStage("/chat/ch_2"));
		await act(async () => {
			await new Promise((r) => setTimeout(r, ROOM_LOADER_SHOW_DELAY_MS + 40));
		});
		assert.equal(document.querySelector('[data-testid="room-pending-overlay"]'), null, "fast arrival never flashes pending overlay");
	});

	it("RoomPendingOverlay shows destination-matched label after 150ms and hands off seamlessly to RoomArrivalCurtain", async () => {
		setupDom();
		const renderStage = (pathname: string, showCurtain = false) =>
			root!.render(
				<PathnameContext.Provider value={pathname}>
					<NavigationPendingProvider />
					<RoomPendingOverlay />
					{showCurtain ? <RoomArrivalCurtain /> : null}
				</PathnameContext.Provider>,
			);

		await act(async () => renderStage("/chat/ch_1"));

		// Slow cross-route navigation to Sky (>150ms)
		await act(async () => {
			notifyNavigationPending("/knowledge");
			await new Promise((r) => setTimeout(r, ROOM_LOADER_SHOW_DELAY_MS + 40));
		});
		const skyOverlay = document.querySelector('[data-testid="room-pending-overlay"]');
		assert.ok(skyOverlay, "RoomPendingOverlay appears after 150ms");
		assert.ok(skyOverlay.textContent?.includes("Opening your Sky…"), "overlay shows destination-matched Sky label");
		const clockBeforeCommit = peekRoomTransitionClock();
		assert.equal(clockBeforeCommit.active, true);
		assert.ok(clockBeforeCommit.shownAtMs !== null, "markRoomLoaderVisible() recorded shownAtMs");
		assert.equal(clockBeforeCommit.label, "Opening your Sky…");

		// Incoming route commits -> pending overlay clears immediately without wiping shownAtMs;
		// RoomArrivalCurtain inherits shownAtMs + label, completes min-dwell + dissolve, and resets clock.
		await act(async () => renderStage("/knowledge", true));
		assert.equal(Boolean(document.querySelector('[data-testid="room-pending-overlay"]')), false, "pending overlay hides immediately on commit");
		const curtain = document.querySelector('[data-testid="room-readiness-curtain"]');
		assert.ok(curtain, "RoomArrivalCurtain takes over on arrival");
		assert.ok(curtain.textContent?.includes("Opening your Sky…"), "RoomArrivalCurtain inherits exact label when omitted");
		assert.equal(
			curtain.querySelector('[data-testid="room-loader-badge"]')?.getAttribute("data-loader-visible"),
			"true",
			"RoomArrivalCurtain inherits visible badge with zero blink",
		);

		// Step 1: Wait through min-dwell so phase transitions holding -> unfurling and resets the transition clock.
		await act(async () => {
			await new Promise((r) => setTimeout(r, ROOM_LOADER_MIN_VISIBLE_MS + 40));
		});
		assert.equal(
			document.querySelector('[data-testid="room-readiness-curtain"]')?.getAttribute("aria-hidden"),
			"true",
			"curtain enters unfurling dissolve phase after min-dwell",
		);
		assert.equal(peekRoomTransitionClock().active, false, "RoomArrivalCurtain resets transition clock cleanly");

		// Step 2: Wait through the 180ms opacity fade so phase transitions unfurling -> gone.
		await act(async () => {
			await new Promise((r) => setTimeout(r, ROOM_CURTAIN_FADE_MS + 60));
		});
		assert.equal(Boolean(document.querySelector('[data-testid="room-readiness-curtain"]')), false, "curtain unmounts after dissolve");

		// Verify curriculum & default room labels as well
		await act(async () => {
			notifyNavigationPending("/curricula/curr_9");
			await new Promise((r) => setTimeout(r, ROOM_LOADER_SHOW_DELAY_MS + 40));
		});
		assert.ok(
			document.querySelector('[data-testid="room-pending-overlay"]')?.textContent?.includes("Opening the curriculum…"),
			"overlay shows curriculum destination label",
		);

		await act(async () => {
			renderStage("/curricula/curr_9");
		});
		resetRoomTransitionClock();
		await act(async () => {
			notifyNavigationPending("/chat/ch_9");
			await new Promise((r) => setTimeout(r, ROOM_LOADER_SHOW_DELAY_MS + 40));
		});
		assert.ok(
			document.querySelector('[data-testid="room-pending-overlay"]')?.textContent?.includes("Opening the room…"),
			"overlay shows room destination label",
		);
	});

	it("safely ignores non-string MouseEvent args on notifyNavigationPending and still arms default label", async () => {
		setupDom();
		await act(async () => {
			root!.render(
				<PathnameContext.Provider value="/">
					<NavigationPendingProvider />
				</PathnameContext.Provider>,
			);
		});
		const fakeMouseEvent = { type: "click", button: 0, preventDefault() {} };
		await act(async () => {
			notifyNavigationPending(fakeMouseEvent as never);
		});
		const clock = peekRoomTransitionClock();
		assert.equal(clock.active, true, "non-string arg still arms transition clock");
		assert.equal(clock.label, "Opening the room…", "non-string arg falls back to default label");

		// Explicit arm preserves destination label even if a zero-arg bubble call arrives synchronously after
		resetRoomTransitionClock();
		armRoomTransitionClock("/knowledge");
		armRoomTransitionClock(undefined);
		assert.equal(peekRoomTransitionClock().label, "Opening your Sky…");
	});
});

describe("Phase 5 — Zero-CLS SSR CompanionSidebar cookie hydration & mobile <960px protection", () => {
	it("parses and serializes companion-open and sidebar-width cookies safely", () => {
		assert.equal(COMPANION_OPEN_COOKIE, "lh_companion_open");
		assert.equal(sidebarWidthCookieName("right"), "lh_sidebar_w_right");
		assert.equal(sidebarWidthCookieName("left"), "lh_sidebar_w_left");

		assert.equal(parseCompanionOpenCookie("1"), true);
		assert.equal(parseCompanionOpenCookie("0"), false);
		assert.equal(parseCompanionOpenCookie(undefined), null);
		assert.equal(parseCompanionOpenCookie("yes"), null);

		// Right sidebar bounds: [320, 560]
		assert.equal(parseSidebarWidthCookie("right", "420"), 420);
		assert.equal(parseSidebarWidthCookie("right", "120"), 320);
		assert.equal(parseSidebarWidthCookie("right", "9999"), 560);
		assert.equal(parseSidebarWidthCookie("right", "abc"), null);
		assert.equal(parseSidebarWidthCookie("right", undefined), null);

		assert.equal(
			serializeUiCookie(COMPANION_OPEN_COOKIE, "1"),
			"lh_companion_open=1; Path=/; Max-Age=31536000; SameSite=Lax",
		);
		assert.equal(
			serializeUiCookie("lh_sidebar_w_right", null),
			"lh_sidebar_w_right=; Path=/; Max-Age=0; SameSite=Lax",
		);
	});

	it("hydrates exact initialWidthPx on SSR frame 0 and gates inline display to desktop widths so mobile <960px never squeezes", () => {
		const panels = [
			{ id: "plan", label: "Plan", title: "Today's plan", content: <div>Plan steps</div> },
		];

		// Explicit desktop open preference (cookie "1" + custom width 420px) on SSR (mounted=false):
		const ssrExplicitHtml = renderWithInteractionLayers(
			<CompanionSidebar
				panels={panels}
				open={true}
				activeId="plan"
				onSelect={() => {}}
				onClose={() => {}}
				mode="inline"
				mounted={false}
				initialWidthPx={420}
				ssrInlineMinWidth={960}
			/>,
		);
		assert.ok(ssrExplicitHtml.includes("width:420px"), "frame 0 paints exact persisted custom width");
		assert.ok(ssrExplicitHtml.includes("hidden min-[960px]:flex"), "mobile <960px hides inline sidebar on SSR frame 0");
		assert.ok(ssrExplicitHtml.includes('data-sidebar-open="true"'));

		// Unset default preference (no cookie yet) on SSR (mounted=false):
		const ssrDefaultHtml = renderWithInteractionLayers(
			<CompanionSidebar
				panels={panels}
				open={true}
				activeId="plan"
				onSelect={() => {}}
				onClose={() => {}}
				mode="inline"
				mounted={false}
				initialWidthPx={null}
				ssrInlineMinWidth={1180}
			/>,
		);
		assert.ok(ssrDefaultHtml.includes("width:clamp(344px, 28vw, 432px)"));
		assert.ok(ssrDefaultHtml.includes("hidden min-[1180px]:flex"), "default auto-open only paints inline >=1180px on SSR frame 0");
	});
});
