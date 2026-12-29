import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import {
	classifySkyNodeOrigin,
	groupPipelineRuns,
	partitionSkyOrigins,
	pickRecentLessonNodeIds,
	type GraphNode,
} from "../src/core/index.ts";
import { SkyImportPanel } from "../components/sky/sky-import-panel.tsx";

function node(id: string, chatIds: string[], createdAt = "2026-11-28T10:00:00.000Z"): GraphNode {
	return {
		id,
		name: id,
		statement: `Statement for ${id}`,
		aliases: [],
		createdAt,
		provenance: chatIds.map((chatId, i) => ({ chatId, messageId: `m_${i}` })),
	};
}

describe("Sky provenance classification & recency", () => {
	const sessions = { chat_a: "Graph Theory", chat_b: "Dynamic Programming" };
	const fileSources = { src_1: "notes/dijkstra.md", src_2: "notes/bellman.pdf" };

	it("classifies lesson-only, notes-only, bridged, and legacy nodes honestly", () => {
		const nLesson = node("n1", ["chat_a"]);
		const nNotes = node("n2", ["src_1"]);
		const nBridged = node("n3", ["src_1", "chat_b"]);
		const nLegacy = node("n4", []);
		const nUnindexedNotesPrefix = node("n5", ["src_new_hash"]);

		assert.equal(classifySkyNodeOrigin(nLesson, sessions, fileSources), "lesson");
		assert.equal(classifySkyNodeOrigin(nNotes, sessions, fileSources), "notes");
		assert.equal(classifySkyNodeOrigin(nBridged, sessions, fileSources), "lesson");
		assert.equal(classifySkyNodeOrigin(nLegacy, sessions, fileSources), "lesson");
		assert.equal(classifySkyNodeOrigin(nUnindexedNotesPrefix, sessions, fileSources), "notes");
	});

	it("excludes notes-only imports from recent lesson stars even when newer than lessons", () => {
		const nodes: GraphNode[] = [
			node("n_lesson_old", ["chat_a"], "2026-11-01T10:00:00.000Z"),
			node("n_notes_new_1", ["src_1"], "2026-11-28T12:00:00.000Z"),
			node("n_notes_new_2", ["src_2"], "2026-11-28T12:01:00.000Z"),
			node("n_bridged_new", ["src_1", "chat_b"], "2026-11-28T12:02:00.000Z"),
			node("arg_internal", ["chat_a"], "2026-11-28T12:03:00.000Z"),
		];
		const nodeSessions = {
			n_lesson_old: ["chat_a"],
			n_notes_new_1: ["src_1"],
			n_notes_new_2: ["src_2"],
			n_bridged_new: ["src_1", "chat_b"],
		};

		const { lessonIds, notesOnlyIds } = partitionSkyOrigins(nodes, sessions, fileSources, nodeSessions);
		assert.deepEqual([...lessonIds].sort(), ["n_bridged_new", "n_lesson_old"]);
		assert.deepEqual([...notesOnlyIds].sort(), ["n_notes_new_1", "n_notes_new_2"]);

		const recent = pickRecentLessonNodeIds(nodes, sessions, fileSources, nodeSessions, 2);
		assert.equal(recent.has("n_bridged_new"), true);
		assert.equal(recent.has("n_lesson_old"), true);
		assert.equal(recent.has("n_notes_new_1"), false);
		assert.equal(recent.has("n_notes_new_2"), false);
		assert.equal(recent.has("arg_internal"), false);
	});
});

describe("groupPipelineRuns", () => {
	it("groups multi-part chunk jobs by source chatId into one calm row", () => {
		const grouped = groupPipelineRuns([
			{ id: "src_1#1", chatId: "src_1", title: "dijkstra.pdf · 1/3", phase: "waiting", startedAt: 100 },
			{ id: "src_1#2", chatId: "src_1", title: "dijkstra.pdf · 2/3", phase: "auditing", startedAt: 120 },
			{ id: "src_1#3", chatId: "src_1", title: "dijkstra.pdf · 3/3", phase: "extracting", startedAt: 130 },
			{ id: "chat_a", chatId: "chat_a", title: "Shortest paths lesson", phase: "merging", startedAt: 90 },
		]);

		assert.equal(grouped.length, 2);
		assert.equal(grouped[0]!.chatId, "chat_a");
		assert.equal(grouped[0]!.isNotes, false);
		assert.equal(grouped[0]!.totalParts, 1);

		const pdf = grouped[1]!;
		assert.equal(pdf.chatId, "src_1");
		assert.equal(pdf.title, "dijkstra.pdf");
		assert.equal(pdf.isNotes, true);
		assert.equal(pdf.totalParts, 3);
		assert.equal(pdf.activeParts, 3);
		assert.equal(pdf.phase, "auditing");
		assert.equal(pdf.currentPart, 2);
	});
});

describe("SkyImportPanel (3-act transparent import)", () => {
	const baseProps: Parameters<typeof SkyImportPanel>[0] = {
		stagingOpen: false,
		stagedFiles: [],
		stagingNotices: [],
		selectedFolderId: null,
		onSelectFolderId: () => {},
		availableFolders: [],
		queuedFiles: [],
		groupedRuns: [],
		stoppingChatIds: new Set(),
		delta: null,
		onStageFiles: () => {},
		onRemoveStagedFile: () => {},
		onConfirmImport: () => {},
		onCloseStaging: () => {},
		onCancelQueuedFile: () => {},
		onStopRun: () => {},
		onDismissDelta: () => {},
		onShowAddedInSky: () => {},
	};

	it("renders Act 1 staging card with plain description, staged file list, shared NotebookPicker, and Add to Sky confirmation", () => {
		const html = renderToStaticMarkup(
			createElement(SkyImportPanel, {
				...baseProps,
				stagingOpen: true,
				selectedFolderId: "f1",
				stagedFiles: [{ key: "k1", file: new File(["notes"], "dijkstra.md"), path: "dijkstra.md", size: 2048 }],
				availableFolders: [{ id: "f1", name: "Algorithms", parentId: null, createdAt: "2026-11-28" }],
			}),
		);
		assert.ok(html.includes('data-testid="sky-import-staging"'));
		assert.ok(html.includes('data-variant="tray"'));
		assert.ok(html.includes("Add notes to your Sky"));
		assert.ok(html.includes("dijkstra.md"));
		assert.ok(html.includes("Algorithms"));
		assert.ok(html.includes('data-testid="sky-stage-notebook-toggle"'));
		assert.ok(!html.includes("<select"), "uses shared classroom NotebookPicker, never native select");
		assert.ok(html.includes("Add 1 file to Sky"));
	});

	it("renders Act 2 live card with humanized phases and Stop affordance", () => {
		const html = renderToStaticMarkup(
			createElement(SkyImportPanel, {
				...baseProps,
				groupedRuns: [
					{
						chatId: "src_1",
						title: "dijkstra.pdf",
						phase: "auditing",
						startedAt: 100,
						totalParts: 3,
						activeParts: 2,
						currentPart: 2,
						parts: [
							{ id: "src_1#1", partLabel: "1/3", phase: "waiting" },
							{ id: "src_1#2", partLabel: "2/3", phase: "auditing" },
						],
						isNotes: true,
					},
				],
			}),
		);
		assert.ok(html.includes('data-testid="sky-import-live"'));
		assert.ok(html.includes("Building your Sky"));
		assert.ok(html.includes("Connecting ideas to your Sky…"));
		assert.ok(html.includes('data-testid="sky-stop-run-src_1"'));
	});

	it("renders Act 3 delta arrival card with Show in Sky, Teach me these, and Practice these", () => {
		const html = renderToStaticMarkup(
			createElement(SkyImportPanel, {
				...baseProps,
				delta: {
					id: 1,
					totalFiles: 1,
					completedFiles: 1,
					stoppedFiles: 0,
					failedFiles: 0,
					reportedNodes: 4,
					reportedChains: 2,
					addedNodeIds: ["n1", "n2"],
					fileNames: ["dijkstra.md"],
					notices: [],
					errors: [],
				},
			}),
		);
		assert.ok(html.includes('data-testid="sky-import-delta"'));
		assert.ok(html.includes("Added 2 ideas and 2 connections"));
		assert.ok(html.includes('data-testid="sky-delta-show"'));
		assert.ok(html.includes("Teach me these"));
		assert.ok(html.includes("Practice these"));
	});
});

