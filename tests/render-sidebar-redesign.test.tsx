import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { SidebarPanel } from "../components/sidebar-panel.tsx";
import { CompanionSidebar } from "../components/companion-sidebar.tsx";
import { PlanSlot } from "../components/board/plan-slot.tsx";
import { RoomRail } from "../components/room-rail.tsx";
import { LessonsList, collectVisibleNotebookChats } from "../components/sidebar.tsx";
import { buildNotebookTree, looseSectionKey, type ChatListItem, type PlanTree, type SourceEntry, type SourceOrganization } from "../src/core/index.ts";
import type { PopupMessage } from "../components/plan-block.tsx";

const TREE: PlanTree = {
	nodes: [
		{ id: "s1", title: "Foundations" },
		{ id: "s2", title: "Parity" },
	],
	edges: [{ from: "s1", to: "s2" }],
	version: 1,
};

const PLAN_MESSAGES: PopupMessage[] = [
	{ parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree: TREE } }] },
	{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "s1" } }] },
];

const CHATS: ChatListItem[] = [
	{
		id: "c1",
		title: "Odd numbers",
		kind: "teach",
		createdAt: "2026-11-27T08:00:00Z",
		updatedAt: "2026-11-27T09:00:00Z",
		messageCount: 4,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
	{
		id: "c2",
		title: "Loose curiosity",
		kind: "teach",
		createdAt: "2026-11-27T07:00:00Z",
		updatedAt: "2026-11-27T07:00:00Z",
		messageCount: 2,
		phase: "probe",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
];

describe("SidebarPanel unified contract", () => {
	it("animates inline width cleanly without applying Tailwind invisible on close", () => {
		const closed = renderToStaticMarkup(
			<SidebarPanel
				side="left"
				open={false}
				mode="inline"
				mounted
				widthPx={312}
				ariaLabel="Lessons"
				testId="lessons-drawer"
				onClose={() => {}}
				title="Lessons"
			>
				<div>Body</div>
			</SidebarPanel>,
		);
		assert.ok(closed.includes('data-sidebar-mode="inline"'));
		assert.ok(closed.includes('data-sidebar-open="false"'));
		assert.ok(closed.includes("width:0px"));
		assert.ok(!closed.includes("invisible"), "never use invisible during sidebar close");

		const opened = renderToStaticMarkup(
			<SidebarPanel
				side="left"
				open
				mode="inline"
				mounted
				widthPx={312}
				ariaLabel="Lessons"
				testId="lessons-drawer"
				onClose={() => {}}
				title="Lessons"
			>
				<div>Body</div>
			</SidebarPanel>,
		);
		assert.ok(opened.includes('data-sidebar-open="true"'));
		assert.ok(opened.includes("width:clamp(248px, 20vw, 312px)"), "uses proportional CSS clamp width");
		assert.ok(opened.includes('data-testid="sidebar-resize-left"'), "exposes unified drag-resize handle");
		assert.ok(opened.includes('data-testid="sidebar-collapse-left"'));
	});

	it("renders overlay mode with scrim and slide transform without invisible", () => {
		const closed = renderToStaticMarkup(
			<SidebarPanel
				side="left"
				open={false}
				mode="overlay"
				mounted
				widthPx={312}
				ariaLabel="Lessons"
				testId="lessons-drawer"
				scrimTestId="lessons-scrim"
				onClose={() => {}}
				title="Lessons"
			>
				<div>Body</div>
			</SidebarPanel>,
		);
		assert.ok(closed.includes('data-sidebar-mode="overlay"'));
		assert.ok(closed.includes("-translate-x-full"));
		assert.ok(!closed.includes("invisible"));
		assert.ok(closed.includes('data-testid="lessons-scrim"'));
	});

	it("renders pill tabs when 2+ panels share a slot", () => {
		const html = renderToStaticMarkup(
			<CompanionSidebar
				panels={[
					{
						id: "plan",
						label: "Plan",
						title: "Today's plan",
						content: <PlanSlot embedded messages={PLAN_MESSAGES} />,
					},
					{
						id: "side-thread",
						label: "Side note",
						title: "Side question",
						width: "wide",
						content: <div>Side thread</div>,
					},
				]}
				open
				activeId="side-thread"
				onSelect={() => {}}
				onClose={() => {}}
				mode="inline"
				mounted
			/>,
		);
		assert.ok(html.includes('role="tablist"'));
		assert.ok(html.includes('data-testid="sidebar-tab-plan"'));
		assert.ok(html.includes('data-testid="sidebar-tab-side-thread"'));
		assert.ok(html.includes("width:clamp(344px, 28vw, 432px)"), "uses unified proportional width across Plan and Side note");
		assert.ok(html.includes('data-testid="sidebar-resize-right"'), "exposes unified drag-resize handle on companion panel");
		assert.ok(html.includes('data-testid="sidebar-collapse-right"'));
	});
});

describe("RoomRail plugin doors & Home handler", () => {
	it("renders registered left plugin doors cleanly", () => {
		const noop = () => {};
		const html = renderToStaticMarkup(
			<RoomRail
				pathname="/"
				activeSheet="plugin:flashcards:deck"
				mode="light"
				pluginDoors={[
					{
						id: "plugin:flashcards:deck",
						label: "Cards",
						title: "Flashcards",
						active: true,
						onClick: noop,
					},
				]}
				onHome={noop}
				onToggleLessons={noop}
				onTogglePractice={noop}
				onKnowledge={noop}
				onSettings={noop}
				onSwitchLights={noop}
			/>,
		);
		assert.ok(html.includes('data-testid="rail-plugin-plugin:flashcards:deck"'));
		assert.ok(html.includes("Cards"));
	});
});

describe("LessonsList unified Notebooks", () => {
	it("renders notebook groups and collapsible loose lessons (open by default) when notebooks are visible", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [{ id: "f1", name: "Math", parentId: null, createdAt: "2026-11-27T00:00:00Z" }],
			placements: { c1: { folderId: "f1" } },
		};
		const html = renderToStaticMarkup(
			<LessonsList
				shown={CHATS}
				organization={org}
				activeId="c1"
				now={new Date("2026-11-27T12:00:00Z")}
				onOpen={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="notebook-group-f1"'));
		assert.ok(html.includes("Math"));
		assert.ok(html.includes('data-testid="loose-sessions-section"'));
		assert.ok(html.includes('data-testid="loose-sessions-toggle"'));
		assert.ok(html.includes('aria-expanded="true"'));
		assert.ok(html.includes("Loose lessons"));
		assert.ok(html.includes("Loose curiosity"));
	});

	it("collapses loose rows when collapsed, reveals them on search, and skips them in keyboard navigation", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [{ id: "f1", name: "Math", parentId: null, createdAt: "2026-11-27T00:00:00Z" }],
			placements: { c1: { folderId: "f1" } },
		};
		const looseKey = looseSectionKey("lessons");
		const collapsed = new Set([looseKey]);

		const collapsedHtml = renderToStaticMarkup(
			<LessonsList
				shown={CHATS}
				organization={org}
				collapsedNotebooks={collapsed}
				now={new Date("2026-11-27T12:00:00Z")}
				onOpen={() => {}}
			/>,
		);
		assert.ok(collapsedHtml.includes('data-testid="loose-sessions-toggle"'));
		assert.ok(collapsedHtml.includes('aria-expanded="false"'));
		assert.ok(!collapsedHtml.includes("Loose curiosity"));

		const searchHtml = renderToStaticMarkup(
			<LessonsList
				shown={CHATS}
				query="Loose"
				organization={org}
				collapsedNotebooks={collapsed}
				now={new Date("2026-11-27T12:00:00Z")}
				onOpen={() => {}}
			/>,
		);
		assert.ok(searchHtml.includes("Loose curiosity"), "search reveals collapsed loose rows");

		const tree = buildNotebookTree(CHATS, org, "");
		assert.deepEqual(
			collectVisibleNotebookChats(tree, collapsed, false, looseKey).map((c) => c.id),
			["c1"],
		);
		assert.deepEqual(
			collectVisibleNotebookChats(tree, collapsed, false).map((c) => c.id),
			["c1", "c2"],
		);
	});

	it("hides cross-room-only notebooks and falls back to flat recency rows in Practice", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [{ id: "f1", name: "Math", parentId: null, createdAt: "2026-11-27T00:00:00Z" }],
			placements: { c1: { folderId: "f1" } },
		};
		const allSources: SourceEntry[] = [
			{ id: "c1", kind: "chat", chatKind: "teach", label: "Odd numbers", createdAt: null },
			{ id: "p1", kind: "chat", chatKind: "practice", label: "Practice drill", createdAt: null },
		];
		const practiceChats: ChatListItem[] = [
			{
				...CHATS[1]!,
				id: "p1",
				title: "Practice drill",
				kind: "practice",
			},
		];
		const html = renderToStaticMarkup(
			<LessonsList
				shown={practiceChats}
				organization={org}
				allSources={allSources}
				kindLabel="sittings"
				now={new Date("2026-11-27T12:00:00Z")}
				onOpen={() => {}}
			/>,
		);
		assert.ok(!html.includes('data-testid="notebook-group-f1"'));
		assert.ok(!html.includes("Loose sittings"), "flat recency list without loose divider when no notebooks apply");
		assert.ok(html.includes("Practice drill"));
	});
});
