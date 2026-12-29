import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildNotebookTree,
	clampSidebarWidthPx,
	emptySourceOrganization,
	looseSectionKey,
	resolveActivePanelId,
	resolveSidebarMode,
	resolveSidebarWidthPx,
	SIDEBAR_PHYSICS,
	sidebarDefaultCssWidth,
	skyNodeConnections,
	type ChatListItem,
	type GraphChain,
	type GraphNode,
	type SidebarPanelDescriptor,
	type SourceEntry,
	type SourceOrganization,
} from "../src/core/index.ts";

const makeChat = (id: string, title: string, kind: "teach" | "practice" = "teach", offsetHours = 0): ChatListItem => ({
	id,
	title,
	kind,
	createdAt: new Date(Date.parse("2026-11-27T10:00:00Z") - offsetHours * 3600_000).toISOString(),
	updatedAt: new Date(Date.parse("2026-11-27T10:00:00Z") - offsetHours * 3600_000).toISOString(),
	messageCount: 2,
	phase: "teach",
	pendingQuestion: false,
	pendingProblem: false,
	busy: false,
	compacting: false,
});

describe("sidebar-physics helpers", () => {
	it("resolves inline vs overlay mode at the 960px desktop threshold", () => {
		assert.equal(resolveSidebarMode(390), "overlay");
		assert.equal(resolveSidebarMode(768), "overlay");
		assert.equal(resolveSidebarMode(959), "overlay");
		assert.equal(resolveSidebarMode(960), "inline");
		assert.equal(resolveSidebarMode(1440), "inline");
	});

	it("resolves unified non-wobbling widths and proportional clamp bounds", () => {
		assert.equal(resolveSidebarWidthPx("left"), SIDEBAR_PHYSICS.leftWidthPx);
		assert.equal(resolveSidebarWidthPx("right", "default"), SIDEBAR_PHYSICS.rightWidthPx);
		assert.equal(resolveSidebarWidthPx("right", "wide"), SIDEBAR_PHYSICS.rightWidthPx, "Plan and Side note share one steady width");
		assert.equal(sidebarDefaultCssWidth("left"), "clamp(248px, 20vw, 312px)");
		assert.equal(sidebarDefaultCssWidth("right"), "clamp(344px, 28vw, 432px)");
		// Viewport-clamped resize bounds protect the reading board on smaller screens
		assert.equal(clampSidebarWidthPx("right", 800, 1000), 460);
		assert.equal(clampSidebarWidthPx("right", 200, 1440), 320);
		assert.equal(clampSidebarWidthPx("left", 500, 1000), 360);
	});

	it("resolves active panel id with safe fallback", () => {
		const panels: SidebarPanelDescriptor[] = [
			{ id: "plan", side: "right", title: "Today's plan", source: "core" },
			{ id: "side-thread", side: "right", title: "Side question", source: "core" },
		];
		assert.equal(resolveActivePanelId([], "plan"), null);
		assert.equal(resolveActivePanelId(panels, "side-thread"), "side-thread");
		assert.equal(resolveActivePanelId(panels, "missing"), "plan");
		assert.equal(resolveActivePanelId(panels, null), "plan");
	});
});

describe("buildNotebookTree", () => {
	it("falls back cleanly to loose items when no notebooks exist", () => {
		const chats = [makeChat("c1", "Parity"), makeChat("c2", "Dijkstra")];
		const tree = buildNotebookTree(chats, emptySourceOrganization(), "");
		assert.equal(tree.hasAnyNotebooks, false);
		assert.equal(tree.notebooks.length, 0);
		assert.deepEqual(tree.loose.map((c) => c.id), ["c1", "c2"]);
		assert.deepEqual(tree.flatVisible.map((c) => c.id), ["c1", "c2"]);
	});

	it("groups nested notebooks alphabetically, keeps empty notebooks visible, and handles orphan folder ids", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [
				{ id: "f_math", name: "Number Theory", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
				{ id: "f_algo", name: "Algorithms", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
				{ id: "f_graph", name: "Graph Theory", parentId: "f_algo", createdAt: "2026-11-21T00:00:00Z" },
				{ id: "f_empty", name: "Empty Notebook", parentId: null, createdAt: "2026-11-22T00:00:00Z" },
			],
			placements: {
				c1: { folderId: "f_graph" },
				c2: { folderId: "f_math" },
				c3: { folderId: "f_deleted" }, // orphan folder id -> loose
			},
		};
		const chats = [
			makeChat("c1", "Shortest paths", "teach", 1),
			makeChat("c2", "Odd and even parity", "teach", 2),
			makeChat("c3", "Unfiled exploration", "teach", 3),
			makeChat("c4", "Another loose lesson", "teach", 4),
		];
		const tree = buildNotebookTree(chats, org, "");
		assert.equal(tree.hasAnyNotebooks, true);
		assert.deepEqual(
			tree.notebooks.map((g) => g.folder.name),
			["Algorithms", "Empty Notebook", "Number Theory"],
		);
		assert.equal(tree.notebooks[0]!.totalCount, 1);
		assert.equal(tree.notebooks[0]!.children[0]!.folder.name, "Graph Theory");
		assert.deepEqual(tree.notebooks[0]!.children[0]!.sessions.map((s) => s.id), ["c1"]);
		assert.equal(tree.notebooks[1]!.totalCount, 0);
		assert.deepEqual(tree.loose.map((s) => s.id), ["c3", "c4"]);
		assert.deepEqual(tree.flatVisible.map((s) => s.id), ["c1", "c2", "c3", "c4"]);
	});

	it("matches both notebook names and session titles during fuzzy search", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [
				{ id: "f_algo", name: "Algorithms", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
				{ id: "f_bio", name: "Biology", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
			],
			placements: {
				c1: { folderId: "f_algo" },
				c2: { folderId: "f_bio" },
			},
		};
		const chats = [
			makeChat("c1", "Greedy choices"),
			makeChat("c2", "Cell division"),
			makeChat("c3", "Algorithmic complexity"),
		];
		// Querying "algo" matches the Algorithms notebook (bringing in c1) AND loose session c3.
		const byNotebook = buildNotebookTree(chats, org, "algo");
		assert.deepEqual(byNotebook.notebooks.map((g) => g.folder.name), ["Algorithms"]);
		assert.equal(byNotebook.notebooks[0]!.matchedByQuery, true);
		assert.deepEqual(byNotebook.notebooks[0]!.sessions.map((s) => s.id), ["c1"]);
		assert.deepEqual(byNotebook.loose.map((s) => s.id), ["c3"]);
		assert.deepEqual(byNotebook.flatVisible.map((s) => s.id), ["c1", "c3"]);

		// Querying "division" matches only Biology -> c2.
		const bySession = buildNotebookTree(chats, org, "division");
		assert.deepEqual(bySession.notebooks.map((g) => g.folder.name), ["Biology"]);
		assert.equal(bySession.notebooks[0]!.matchedByQuery, false);
		assert.deepEqual(bySession.flatVisible.map((s) => s.id), ["c2"]);
	});

	it("hides cross-room-only notebooks while keeping globally empty and active-room branches", () => {
		const org: SourceOrganization = {
			version: 1,
			folders: [
				{ id: "f_lessons_only", name: "Pure Theory", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
				{ id: "f_shared", name: "Algorithms", parentId: null, createdAt: "2026-11-20T00:00:00Z" },
				{ id: "f_shared_child", name: "Graphs", parentId: "f_shared", createdAt: "2026-11-21T00:00:00Z" },
				{ id: "f_empty", name: "Brand New", parentId: null, createdAt: "2026-11-22T00:00:00Z" },
			],
			placements: {
				l1: { folderId: "f_lessons_only" },
				p1: { folderId: "f_shared_child" },
			},
		};
		const allSources: SourceEntry[] = [
			{ id: "l1", kind: "chat", chatKind: "teach", label: "Lesson 1", createdAt: null },
			{ id: "p1", kind: "chat", chatKind: "practice", label: "Sitting 1", createdAt: null },
			{ id: "p2", kind: "chat", chatKind: "practice", label: "Loose sitting", createdAt: null },
		];
		const practiceChats = [
			makeChat("p1", "BFS drill", "practice"),
			makeChat("p2", "Loose drill", "practice"),
		];

		// In Practice, Lessons-only "Pure Theory" is hidden; "Algorithms" (via child "Graphs") and "Brand New" stay.
		const practiceTree = buildNotebookTree(practiceChats, org, "", allSources);
		assert.equal(practiceTree.hasAnyNotebooks, true);
		assert.equal(practiceTree.hasVisibleNotebooks, true);
		assert.deepEqual(practiceTree.notebooks.map((g) => g.folder.name), ["Algorithms", "Brand New"]);
		assert.deepEqual(practiceTree.loose.map((c) => c.id), ["p2"]);

		// Searching in Practice does not match hidden Lessons-only notebook names.
		const searchHidden = buildNotebookTree(practiceChats, org, "Pure Theory", allSources);
		assert.equal(searchHidden.hasVisibleNotebooks, true);
		assert.equal(searchHidden.notebooks.length, 0);

		// When all notebooks belong to another room, hasVisibleNotebooks is false for Practice.
		const onlyLessonsOrg: SourceOrganization = {
			version: 1,
			folders: [{ id: "f_lessons_only", name: "Pure Theory", parentId: null, createdAt: "2026-11-20T00:00:00Z" }],
			placements: { l1: { folderId: "f_lessons_only" } },
		};
		const noPracticeNotebooks = buildNotebookTree(practiceChats, onlyLessonsOrg, "", allSources);
		assert.equal(noPracticeNotebooks.hasAnyNotebooks, true);
		assert.equal(noPracticeNotebooks.hasVisibleNotebooks, false);
		assert.equal(noPracticeNotebooks.notebooks.length, 0);
		assert.deepEqual(noPracticeNotebooks.loose.map((c) => c.id), ["p1", "p2"]);
	});

	it("builds distinct persistent collapse keys for loose trays", () => {
		assert.equal(looseSectionKey("lessons"), "__loose__:lessons");
		assert.equal(looseSectionKey("sittings"), "__loose__:sittings");
	});
});

describe("skyNodeConnections", () => {
	const node = (id: string, name: string): GraphNode => ({
		id,
		name,
		statement: `${name} statement.`,
		aliases: [],
		createdAt: "2026-11-27T00:00:00Z",
		provenance: [],
	});

	it("collects deduplicated Builds on, Leads to, and connected chainIds across chains", () => {
		const props = [
			node("n1", "Base A"),
			node("n2", "Base B"),
			node("n3", "Target"),
			node("n4", "Consequence"),
			node("n5", "Standalone"),
		];
		const chains: GraphChain[] = [
			{ id: "arg1", premises: ["n1", "n2"], conclusion: "n3", provenance: [], createdAt: "2026-11-27T00:00:00Z" },
			{ id: "arg2", premises: ["n3", "n2"], conclusion: "n4", provenance: [], createdAt: "2026-11-27T00:00:00Z" },
		];

		const targetConn = skyNodeConnections("n3", props, chains);
		assert.deepEqual(targetConn.buildsOn.map((n) => n.id), ["n1", "n2"]);
		assert.deepEqual(targetConn.leadsTo.map((n) => n.id), ["n4"]);
		assert.deepEqual(targetConn.chainIds, ["n1", "n2", "n3", "n4"]);

		const soloConn = skyNodeConnections("n5", props, chains);
		assert.deepEqual(soloConn.buildsOn, []);
		assert.deepEqual(soloConn.leadsTo, []);
		assert.deepEqual(soloConn.chainIds, ["n5"]);
	});
});
