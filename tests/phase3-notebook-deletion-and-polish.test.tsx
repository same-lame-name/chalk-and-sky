import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GraphNode, SourceDirectory } from "../src/core/index.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase3-notebook-del-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");

const { DELETE: deleteFolderRoute } = await import("../app/api/graph/sources/folders/[id]/route.ts");
const { stores } = await import("../src/server/stores.ts");
const { sourceDirectory } = await import("../src/server/source-organization.ts");
const { beginTurn, endTurn } = await import("../src/server/turn-liveness.ts");
const { folderDeletionScope } = await import("../src/core/index.ts");
const {
	buildNotebookDeletionTarget,
	DeleteNotebookBody,
	describeNotebookDeletion,
} = await import("../components/delete-session-dialog.tsx");
const { PluginGraphActions } = await import("../components/plugin-chrome.tsx");
const { mountPluginChrome } = await import("./helpers/plugin-chrome.tsx");

beforeEach(() => {
	try {
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	} catch {
		// Windows SQLite WAL handle guard
	}
	fs.mkdirSync(root, { recursive: true });
	fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}\n");
});

after(() => {
	try {
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	} catch {
		// ignore transient Windows handle
	}
});

function node(id: string, sources: string[]): GraphNode {
	return {
		id,
		name: id,
		statement: `${id} statement`,
		aliases: [],
		createdAt: "2026-12-01",
		provenance: sources.map((chatId) => ({ chatId, messageId: "m1" })),
	};
}

function callDeleteFolder(id: string, mode: string, body: unknown) {
	return deleteFolderRoute(
		new Request(`http://localhost/api/graph/sources/folders/${encodeURIComponent(id)}?mode=${encodeURIComponent(mode)}`, {
			method: "DELETE",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
		{ params: Promise.resolve({ id }) },
	);
}

describe("Phase 3A — DELETE /api/graph/sources/folders/[id] (Notebook deletion with sessions)", () => {
	it("preserve-graph deletes notebook, sub-notebooks, and sessions while preserving Sky ideas and reparenting notes", async () => {
		const lesson = stores.chatStore.createChat("Linear algebra");
		const practice = stores.chatStore.createChat("Eigenvalue drill", "practice");
		stores.graphStore.upsertSource({ id: "note_1", filePath: "notes/linalg.md", importedAt: "2026-12-01" });
		stores.graphStore.appendNode(node("n_lesson", [lesson.id]));
		stores.graphStore.appendNode(node("n_note", ["note_1"]));
		stores.sourceOrganizationStore.write({
			version: 1,
			folders: [
				{ id: "parent_nb", name: "Math", parentId: null, createdAt: "2026-12-01" },
				{ id: "target_nb", name: "Linear Algebra", parentId: "parent_nb", createdAt: "2026-12-01" },
				{ id: "child_nb", name: "Drills", parentId: "target_nb", createdAt: "2026-12-01" },
			],
			placements: {
				[lesson.id]: { folderId: "target_nb" },
				[practice.id]: { folderId: "child_nb" },
				note_1: { folderId: "child_nb" },
			},
		});

		const dir = sourceDirectory.read();
		const scope = folderDeletionScope(dir, "target_nb")!;
		assert.deepEqual(scope.folderIds, ["child_nb", "target_nb"]);
		assert.deepEqual(scope.chatIds, [lesson.id, practice.id].sort());
		assert.deepEqual(scope.noteIds, ["note_1"]);

		const res = await callDeleteFolder("target_nb", "preserve-graph", scope);
		assert.equal(res.status, 200);
		const body = (await res.json()) as SourceDirectory & { ok: boolean; deletedChatIds: string[]; graphRevision: number };
		assert.equal(body.ok, true);
		assert.deepEqual(body.deletedChatIds.sort(), [lesson.id, practice.id].sort());
		assert.equal(stores.chatStore.getChat(lesson.id), null);
		assert.equal(stores.chatStore.getChat(practice.id), null);
		assert.deepEqual(body.organization.folders.map((f) => f.id), ["parent_nb"]);
		assert.equal(body.organization.placements.note_1?.folderId, "parent_nb", "imported note moves safely to parent notebook");
		assert.equal(body.organization.placements[lesson.id], undefined);
		assert.deepEqual(stores.graphStore.readNodes().map((n) => n.id).sort(), ["n_lesson", "n_note"]);
	});

	it("delete-nodes purges Sky ideas from lessons inside the notebook while preserving imported notes and their Sky ideas", async () => {
		const lesson = stores.chatStore.createChat("Topology");
		stores.graphStore.upsertSource({ id: "note_top", filePath: "notes/top.md", importedAt: "2026-12-01" });
		stores.graphStore.appendNode(node("n_only_lesson", [lesson.id]));
		stores.graphStore.appendNode(node("n_shared", [lesson.id, "note_top"]));
		stores.sourceOrganizationStore.write({
			version: 1,
			folders: [{ id: "nb_top", name: "Topology", parentId: null, createdAt: "2026-12-01" }],
			placements: {
				[lesson.id]: { folderId: "nb_top" },
				note_top: { folderId: "nb_top" },
			},
		});

		const scope = folderDeletionScope(sourceDirectory.read(), "nb_top")!;
		const res = await callDeleteFolder("nb_top", "delete-nodes", scope);
		assert.equal(res.status, 200);
		assert.equal(stores.chatStore.getChat(lesson.id), null);
		assert.deepEqual(stores.graphStore.readNodes().map((n) => n.id), ["n_shared"]);
		assert.deepEqual(stores.graphStore.readNodes()[0]?.provenance.map((p) => p.chatId), ["note_top"]);
		assert.equal(sourceDirectory.read().organization.placements.note_top?.folderId, null, "top-level notebook reparents note to root");
	});

	it("returns 409 folder_scope_changed and deletes nothing when a session joins after scope capture", async () => {
		const first = stores.chatStore.createChat("First lesson");
		stores.sourceOrganizationStore.write({
			version: 1,
			folders: [{ id: "nb1", name: "Physics", parentId: null, createdAt: "2026-12-01" }],
			placements: { [first.id]: { folderId: "nb1" } },
		});
		const staleScope = folderDeletionScope(sourceDirectory.read(), "nb1")!;

		// Mutate notebook contents after scope was reviewed
		const second = stores.chatStore.createChat("Late arrival");
		stores.sourceOrganizationStore.write({
			version: 1,
			folders: [{ id: "nb1", name: "Physics", parentId: null, createdAt: "2026-12-01" }],
			placements: {
				[first.id]: { folderId: "nb1" },
				[second.id]: { folderId: "nb1" },
			},
		});

		const res = await callDeleteFolder("nb1", "preserve-graph", staleScope);
		assert.equal(res.status, 409);
		const body = (await res.json()) as { code?: string };
		assert.equal(body.code, "folder_scope_changed");
		assert.ok(stores.chatStore.getChat(first.id), "first session untouched on stale scope");
		assert.ok(stores.chatStore.getChat(second.id), "second session untouched on stale scope");
		assert.equal(sourceDirectory.read().organization.folders.length, 1);
	});

	it("refuses 409 turn_in_flight when any session in the notebook is live, leaving everything intact", async () => {
		const active = stores.chatStore.createChat("Live lesson");
		stores.sourceOrganizationStore.write({
			version: 1,
			folders: [{ id: "nb_live", name: "Live", parentId: null, createdAt: "2026-12-01" }],
			placements: { [active.id]: { folderId: "nb_live" } },
		});
		const scope = folderDeletionScope(sourceDirectory.read(), "nb_live")!;
		beginTurn(active.id);
		try {
			const res = await callDeleteFolder("nb_live", "preserve-graph", scope);
			assert.equal(res.status, 409);
			const body = (await res.json()) as { code?: string; error?: string };
			assert.equal(body.code, "turn_in_flight");
			assert.match(body.error ?? "", /Live lesson/);
			assert.ok(stores.chatStore.getChat(active.id));
		} finally {
			endTurn(active.id);
		}
	});

	it("rejects invalid mode (400), malformed scope (400), and missing notebook (404)", async () => {
		const emptyScope = { parentId: null, folderIds: ["missing"], chatIds: [], noteIds: [] };
		assert.equal((await callDeleteFolder("missing", "bogus", emptyScope)).status, 400);
		assert.equal((await callDeleteFolder("missing", "preserve-graph", { bad: true })).status, 400);
		const notFound = await callDeleteFolder("missing", "preserve-graph", emptyScope);
		assert.equal(notFound.status, 404);
		assert.equal(((await notFound.json()) as { code?: string }).code, "not_found");
	});
});

describe("Phase 3A — DeleteNotebookBody classroom voice & Practice-only Sky checkbox omission", () => {
	it("shows the Sky checkbox when lessons exist and omits it when only Practice sittings exist", () => {
		const dir: SourceDirectory = {
			organization: {
				version: 1,
				folders: [
					{ id: "nb_teach", name: "Algebra", parentId: null, createdAt: "2026-12-01" },
					{ id: "nb_practice", name: "Daily drills", parentId: null, createdAt: "2026-12-01" },
				],
				placements: {
					c_teach: { folderId: "nb_teach" },
					note_alg: { folderId: "nb_teach" },
					c_prac: { folderId: "nb_practice" },
				},
			},
			sources: [
				{ id: "c_teach", kind: "chat", chatKind: "teach", label: "Groups", createdAt: "2026-12-01" },
				{ id: "note_alg", kind: "notes", label: "Algebra notes", createdAt: "2026-12-01" },
				{ id: "c_prac", kind: "chat", chatKind: "practice", label: "Drill 1", createdAt: "2026-12-01" },
			],
		};

		const teachTarget = buildNotebookDeletionTarget(dir, "nb_teach", folderDeletionScope(dir, "nb_teach")!)!;
		assert.equal(teachTarget.hasSkyWritingSessions, true);
		assert.match(describeNotebookDeletion(teachTarget), /1 lesson/);
		assert.match(describeNotebookDeletion(teachTarget), /1 imported note/);
		const teachHtml = renderToStaticMarkup(
			<DeleteNotebookBody
				notebook={teachTarget}
				traces={false}
				busy={false}
				failure={null}
				onTraces={() => {}}
				onClose={() => {}}
				onRun={() => {}}
			/>,
		);
		assert.ok(teachHtml.includes("Delete this notebook?"));
		assert.ok(teachHtml.includes("Also remove what these lessons added to your Sky"));
		assert.ok(teachHtml.includes('data-testid="delete-traces-checkbox"'));

		const practiceTarget = buildNotebookDeletionTarget(dir, "nb_practice", folderDeletionScope(dir, "nb_practice")!)!;
		assert.equal(practiceTarget.hasSkyWritingSessions, false);
		assert.match(describeNotebookDeletion(practiceTarget), /1 practice sitting/);
		assert.match(describeNotebookDeletion(practiceTarget), /Your Sky isn't affected/);
		const practiceHtml = renderToStaticMarkup(
			<DeleteNotebookBody
				notebook={practiceTarget}
				traces={false}
				busy={false}
				failure={null}
				onTraces={() => {}}
				onClose={() => {}}
				onRun={() => {}}
			/>,
		);
		assert.ok(practiceHtml.includes("Delete this notebook?"));
		assert.ok(!practiceHtml.includes('data-testid="delete-traces-checkbox"'), "Practice-only notebook must omit Sky traces checkbox");
	});
});

describe("Phase 3B — PluginGraphActions folderFilterVisible stacking", () => {
	it("stacks cleanly below GraphFolderFilterControl when folderFilterVisible is true", async () => {
		const f = await mountPluginChrome(
			{
				activate(ctx) {
					ctx.registerAction({ id: "sky-tool", name: "Sky Tool", run() {} });
					ctx.placeAction({ id: "graph-sky-tool", actionId: "sky-tool", location: "graph" });
				},
			},
			<PluginGraphActions folderFilterVisible />,
		);
		try {
			const rail = f.document.querySelector('[data-testid="plugin-graph-actions"]')!;
			assert.ok(rail, "plugin graph actions rail renders");
			assert.ok(rail.className.includes("top-11"), "reserves vertical clearance below folder filter");
		} finally {
			await f.close();
		}
	});
});
