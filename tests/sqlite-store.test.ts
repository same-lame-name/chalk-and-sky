/**
 * SQLite WAL + Content-Addressed Blob Store verification suite (Phase 1).
 *
 * Tests:
 *  1. CRUD + atomic transaction safety across chats, jobs, graph, source org.
 *  2. Base64 image dehydration across all 4 locations (content[], details.images[],
 *     sideChats[].messages[].images[], imageSnapshots) and transparent LLM rehydration.
 *  3. Heavy tool details (>16 KB) out-of-band storage and on-demand lookup.
 *  4. Indexed B0 queries (`listRunningJobs`, `listRecoverableJobs` including terminal
 *     jobs with `delivery.status === 'pending'`).
 *  5. Tail-first pagination (`getChatTail`), centered window (`getChatWindowAround`),
 *     and FTS5 full-text search (`searchMessages`, `searchNodes`).
 *  6. Lossless one-time automatic migration from legacy JSON/JSONL + parity check.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sqlite-store-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { sourceOrganizationStore } = await import("../src/store/source-organization.ts");
const { readStoredBlob } = await import("../src/server/blobs.ts");
const { activityFeed } = await import("../src/server/observability.ts");
const { graphCosts, graphRevision } = await import("../src/server/graph.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");

after(() => {
	closeWorkbenchDb(TMP_DATA);
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

// Valid 1x1 transparent PNG
const SAMPLE_PNG_B64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const SAMPLE_PNG_SHA256 = createHash("sha256").update(Buffer.from(SAMPLE_PNG_B64, "base64")).digest("hex");

describe("SQLite WAL + Content-Addressed Blob store", () => {
	it("dehydrates duplicate base64 images across content, details.images, and sideChats while rehydrating transparently for getChat", () => {
		const chat = chatStore.createChat("Blob deduplication test");
		const messages = [
			{
				id: "m1",
				role: "user",
				timestamp: 1000,
				content: [
					{ type: "text", text: "Check my odd number proof" },
					{ type: "image", mimeType: "image/png", data: SAMPLE_PNG_B64 },
				],
			},
			{
				id: "m2",
				role: "toolResult",
				toolCallId: "tc_probe_1",
				toolName: "probe",
				isError: false,
				timestamp: 2000,
				content: [{ type: "text", text: "answered" }],
				details: {
					kind: "question",
					tool: "probe",
					questionText: "Is 2k+1 odd?",
					images: {
						answer: [{ type: "image", mimeType: "image/png", data: SAMPLE_PNG_B64 }],
					},
				},
			},
		];
		chatStore.saveMessages(chat.id, messages as never);
		chatStore.updateSideChats(chat.id, () => [
			{
				id: "st_1",
				anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "proof" },
				open: true,
				createdAt: new Date().toISOString(),
				messages: [
					{
						id: "sm_1",
						role: "user",
						text: "Why?",
						images: [{ type: "image", mimeType: "image/png", data: SAMPLE_PNG_B64 }],
						at: new Date().toISOString(),
					},
				],
			},
		]);

		// View read keeps lightweight blobId references with empty inline data
		const view = chatStore.getChatForView!(chat.id)!;
		const userImg = (view.messages[0] as unknown as { content: Array<{ blobId?: string; data?: string }> }).content[1]!;
		assert.equal(userImg.blobId, SAMPLE_PNG_SHA256);
		assert.equal(userImg.data, "");
		const detailImg = (view.messages[1] as unknown as { details: { images: { answer: Array<{ blobId?: string; data?: string }> } } }).details.images.answer[0]!;
		assert.equal(detailImg.blobId, SAMPLE_PNG_SHA256);
		assert.equal(detailImg.data, "");
		const sideImg = view.sideChats![0]!.messages[0]!.images![0] as unknown as { blobId?: string; data?: string };
		assert.equal(sideImg.blobId, SAMPLE_PNG_SHA256);
		assert.equal(sideImg.data, "");

		// Blob endpoint serves exact binary bytes
		const blob = readStoredBlob(SAMPLE_PNG_SHA256);
		assert.ok(blob);
		assert.equal(blob!.mimeType, "image/png");
		assert.equal(blob!.bytes.toString("base64"), SAMPLE_PNG_B64);

		// Canonical getChat rehydrates exact base64 data transparently (for LLM turns)
		const full = chatStore.getChat(chat.id)!;
		const fullUserImg = (full.messages[0] as unknown as { content: Array<{ blobId?: string; data?: string }> }).content[1]!;
		assert.equal(fullUserImg.data, SAMPLE_PNG_B64);
		assert.equal(fullUserImg.blobId, undefined);
	});

	it("offloads >16KB non-image toolResult details and supports tail pagination + FTS5 search", () => {
		const chat = chatStore.createChat("Pagination & FTS5");
		const bigPayload = "x".repeat(22_000);
		const messages = Array.from({ length: 40 }, (_, i) => ({
			id: `msg_${i}`,
			role: i % 2 === 0 ? "user" : "assistant",
			timestamp: 1000 + i,
			content: [
				{
					type: "text",
					text: i === 3 ? "Dijkstra priority queue relaxation invariant" : `Message number ${i}`,
				},
			],
		}));
		messages.push({
			id: "msg_heavy",
			role: "toolResult",
			toolCallId: "tc_heavy_1",
			toolName: "research",
			isError: false,
			timestamp: 9999,
			content: [{ type: "text", text: "done" }],
			details: { brief: bigPayload },
		} as never);

		chatStore.saveMessages(chat.id, messages as never);

		// Tail read returns only last 10 messages + hasMore=true
		const tail = chatStore.getChatTail!(chat.id, { limit: 10 })!;
		assert.equal(tail.totalMessages, 41);
		assert.equal(tail.record.messages.length, 10);
		assert.equal(tail.hasMore, true);
		assert.equal(tail.oldestSeq, 31);

		// Heavy detail is stubbed in slim tail read and retrievable on demand
		const heavyTailMsg = tail.record.messages.at(-1) as unknown as { details: { __lhHeavyDetail?: boolean } };
		assert.equal(heavyTailMsg.details.__lhHeavyDetail, true);
		const loadedDetail = chatStore.getToolDetail!(chat.id, "tc_heavy_1") as { brief: string };
		assert.equal(loadedDetail.brief.length, 22_000);

		// FTS5 finds early unloaded message
		const hits = chatStore.searchMessages!(chat.id, "relaxation invariant");
		assert.equal(hits.length, 1);
		assert.equal(hits[0]!.messageId, "msg_3");

		// Centered window loads around msg_3
		const win = chatStore.getChatWindowAround!(chat.id, "msg_3", { radius: 5 })!;
		assert.ok(win.record.messages.some((m) => m.id === "msg_3"));
		assert.equal(win.hasMoreAfter, true);
	});

	it("indexes both running jobs and terminal jobs with pending delivery for B0 recovery", () => {
		const chat = chatStore.createChat("Jobs B0 test");
		const running = jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "tc_run" });
		const pendingDone = jobStore.createJob({ kind: "demo", chatId: chat.id, toolCallId: "tc_pend" });
		jobStore.updateJob(pendingDone.id, {
			status: "done",
			activity: "finished",
			delivery: { kind: "result", status: "pending" },
		});
		const delivered = jobStore.createJob({ kind: "visual", chatId: chat.id, toolCallId: "tc_deliv" });
		jobStore.updateJob(delivered.id, {
			status: "done",
			activity: "finished",
			delivery: { kind: "result", status: "delivered" },
		});

		const runningIds = jobStore.listRunningJobs!().map((j) => j.id);
		assert.ok(runningIds.includes(running.id));
		assert.ok(!runningIds.includes(pendingDone.id));
		assert.ok(!runningIds.includes(delivered.id));

		const recoverableIds = jobStore.listRecoverableJobs!().map((j) => j.id);
		assert.ok(recoverableIds.includes(running.id));
		assert.ok(recoverableIds.includes(pendingDone.id), "terminal job with pending delivery must be recoverable");
		assert.ok(!recoverableIds.includes(delivered.id));

		const feed = activityFeed();
		assert.equal(feed.jobs.filter((j) => j.chatId === chat.id).length, 1);
		assert.equal(feed.jobs.find((j) => j.chatId === chat.id)!.title, "Jobs B0 test");
	});

	it("tracks monotonic graph revision, FTS5 node search, and indexed extraction usage for graphCosts", () => {
		const rev0 = graphRevision();
		graphStore.appendNode({
			id: "n_dijkstra",
			name: "Dijkstra's Algorithm",
			statement: "Greedy shortest path algorithm for non-negative edge weights.",
			aliases: ["shortest path"],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: "c1", messageId: "m1" }],
		});
		const rev1 = graphRevision();
		assert.ok(rev1 > rev0);

		const hits = graphStore.searchNodes!("non-negative");
		assert.equal(hits.length, 1);
		assert.equal(hits[0]!.nodeId, "n_dijkstra");

		sourceOrganizationStore.write({
			version: 1,
			folders: [{ id: "fld_1", name: "Algorithms", parentId: null, createdAt: new Date().toISOString() }],
			placements: { c1: { folderId: "fld_1" } },
		});
		const org = sourceOrganizationStore.read();
		assert.equal(org.folders.length, 1);
		assert.equal(org.placements.c1?.folderId, "fld_1");

		const chat = chatStore.createChat("Cost indexed chat");
		chatStore.appendExtractionUsage(chat.id, {
			startedAt: 1700000000000,
			at: new Date().toISOString(),
			durationMs: 1200,
			stages: {
				extractor: { model: "anthropic:claude-sonnet-4", steps: [{ inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
				auditor: { model: "anthropic:claude-sonnet-4", steps: [{ inputTokens: 500, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }] },
			},
		});
		const costs = graphCosts();
		assert.ok(costs.runs.some((r) => r.title === "Cost indexed chat"));
	});

	it("hydrates planPosition on listChats and getChatMeta, and updates graph_nodes_fts incrementally", () => {
		const chat = chatStore.createChat("Plan position test");
		chatStore.saveMessages(chat.id, [
			{
				id: "m_plan_1",
				role: "assistant",
				timestamp: 1000,
				content: [
					{
						type: "toolCall",
						id: "tc_q1",
						name: "quiz",
						arguments: { nodeId: "step-2", question: "Why?", options: ["A", "B"], correctAnswer: "A", explanation: "Because." },
					},
				],
			},
		] as never);
		chatStore.saveTree(chat.id, {
			version: 1,
			nodes: [
				{ id: "step-1", title: "Ground truth" },
				{ id: "step-2", title: "Motivated derivation" },
				{ id: "step-3", title: "Edge cases" },
			],
			edges: [
				{ from: "step-1", to: "step-2" },
				{ from: "step-2", to: "step-3" },
			],
		});

		const meta = chatStore.getChatMeta!(chat.id)!;
		assert.deepEqual(meta.planPosition, {
			title: "Motivated derivation",
			index: 2,
			total: 3,
		});
		const fromList = chatStore.listChats().find((c) => c.id === chat.id)!;
		assert.deepEqual(fromList.planPosition, {
			title: "Motivated derivation",
			index: 2,
			total: 3,
		});

		// Bounded listChats supports limit, offset, and kind filtering
		const practice = chatStore.createChat("Bounded practice sitting", "practice");
		const topTwo = chatStore.listChats({ limit: 2 });
		assert.equal(topTwo.length, 2);
		const pageTwo = chatStore.listChats({ limit: 2, offset: 1 });
		assert.equal(pageTwo.length, 2);
		assert.equal(pageTwo[0]?.id, topTwo[1]?.id);
		const onlyPractice = chatStore.listChats({ kind: "practice", limit: 10 });
		assert.ok(onlyPractice.some((c) => c.id === practice.id));
		assert.ok(onlyPractice.every((c) => c.kind === "practice"));

		// Incremental FTS5 upsert preserves existing nodes and merges multi-line aliases
		graphStore.appendNode({
			id: "n_dijkstra",
			name: "Dijkstra's Algorithm",
			statement: "Relaxing edges in priority order guarantees optimality.",
			aliases: ["priority queue shortest path"],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: "c2", messageId: "m2" }],
		});
		graphStore.appendNode({
			id: "n_bellman",
			name: "Bellman-Ford",
			statement: "Handles negative edge weights via repeated relaxation.",
			aliases: ["negative cycle detection"],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: "c3", messageId: "m3" }],
		});

		assert.equal(graphStore.searchNodes!("non-negative").length, 1);
		assert.equal(graphStore.searchNodes!("priority queue")[0]?.nodeId, "n_dijkstra");
		assert.equal(graphStore.searchNodes!("negative cycle")[0]?.nodeId, "n_bellman");
	});

	it("upgrades a schema v1 database to v2 with blocked-delivery columns and plan_step backfill", async () => {
		const { DatabaseSync } = await import("node:sqlite");
		const { withDb, CURRENT_DB_SCHEMA_VERSION } = await import("../src/store/sqlite/db.ts");
		const v1Dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sqlite-v1-"));
		try {
			const dbPath = path.join(v1Dir, "workbench.db");
			const legacy = new DatabaseSync(dbPath);
			legacy.exec(`
				CREATE TABLE chats (
					id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'teach',
					created_at TEXT NOT NULL, updated_at TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0,
					phase TEXT NOT NULL DEFAULT 'probe', pending_question INTEGER NOT NULL DEFAULT 0,
					pending_problem INTEGER NOT NULL DEFAULT 0, plan_step_index INTEGER, plan_step_total INTEGER,
					plan_current_title TEXT, settings_json TEXT, tree_json TEXT, version INTEGER NOT NULL DEFAULT 2
				);
				CREATE TABLE chat_messages (
					chat_id TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, role TEXT NOT NULL,
					custom_type TEXT, created_ms INTEGER NOT NULL DEFAULT 0, has_heavy_details INTEGER NOT NULL DEFAULT 0,
					body_json TEXT NOT NULL, plain_text TEXT NOT NULL DEFAULT '', PRIMARY KEY (chat_id, seq)
				);
				CREATE TABLE jobs (
					id TEXT PRIMARY KEY, kind TEXT NOT NULL, chat_id TEXT NOT NULL, tool_call_id TEXT NOT NULL,
					status TEXT NOT NULL, activity TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
					delivery_kind TEXT, delivery_status TEXT, input_json TEXT, result_json TEXT,
					error TEXT, usage_json TEXT, plugin_json TEXT
				);
				CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value_int INTEGER NOT NULL DEFAULT 0, value_text TEXT);
				INSERT INTO graph_meta (key, value_int) VALUES ('revision', 1), ('legacy_migrated', 1);
				PRAGMA user_version = 1;
			`);
			const treeJson = JSON.stringify({
				version: 1,
				nodes: [{ id: "n1", title: "Step One" }, { id: "n2", title: "Step Two" }],
				edges: [{ from: "n1", to: "n2" }],
			});
			const msgJson = JSON.stringify({
				id: "m1",
				role: "assistant",
				timestamp: 1000,
				content: [{ type: "toolCall", id: "tc1", name: "quiz", arguments: { nodeId: "n2" } }],
			});
			legacy.prepare(
				`INSERT INTO chats (id, title, kind, created_at, updated_at, message_count, phase, tree_json, version)
				 VALUES ('c_v1', 'Legacy planned', 'teach', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1, 'teach', ?, 2)`,
			).run(treeJson);
			legacy.prepare(
				`INSERT INTO chat_messages (chat_id, seq, id, role, body_json) VALUES ('c_v1', 0, 'm1', 'assistant', ?)`,
			).run(msgJson);
			legacy.close();

			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
				const cols = (db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>).map((c) => c.name);
				assert.ok(cols.includes("delivery_blocked_reason"));
				assert.ok(cols.includes("delivery_blocked_provider"));
				const chatRow = db.prepare(
					"SELECT plan_step_index, plan_step_total, plan_current_title FROM chats WHERE id = 'c_v1'",
				).get() as { plan_step_index: number; plan_step_total: number; plan_current_title: string };
				assert.equal(chatRow.plan_step_index, 2);
				assert.equal(chatRow.plan_step_total, 2);
				assert.equal(chatRow.plan_current_title, "Step Two");
			}, v1Dir);
		} finally {
			closeWorkbenchDb(v1Dir);
			fs.rmSync(v1Dir, { recursive: true, force: true });
		}
	});

	it("reuses cached per-directory handles in test mode and releases cleanly on closeWorkbenchDbsUnder", async () => {
		const { withDb, closeWorkbenchDbsUnder } = await import("../src/store/sqlite/db.ts");
		const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sqlite-cache-"));
		const nestedDir = path.join(parentDir, "nested");
		try {
			const firstHandle = withDb((db) => db, nestedDir);
			const secondHandle = withDb((db) => db, nestedDir);
			assert.strictEqual(firstHandle, secondHandle, "consecutive withDb() calls on the same dir should reuse the cached handle");
			closeWorkbenchDbsUnder(parentDir);
			const thirdHandle = withDb((db) => db, nestedDir);
			assert.notStrictEqual(thirdHandle, firstHandle, "closing handles under a parent dir should open a fresh handle on next use");
		} finally {
			fs.rmSync(parentDir, { recursive: true, force: true });
		}
	});

	it("sweeps orphan blobs once unreferenced while preserving shared blobs and honoring graceMs", async () => {
		const { withDb } = await import("../src/store/sqlite/db.ts");
		const { sweepOrphanBlobs } = await import("../src/store/sqlite/blobs.ts");

		// Distinct valid 1x1 JPEG/PNG bytes (second PNG with different color chunk)
		const ORPHAN_PNG_B64 =
			"iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
		const ORPHAN_SHA = createHash("sha256").update(Buffer.from(ORPHAN_PNG_B64, "base64")).digest("hex");

		const sharedChat = chatStore.createChat("Shared blob holder");
		chatStore.saveMessages(sharedChat.id, [
			{
				id: "m_shared",
				role: "user",
				timestamp: 1000,
				content: [{ type: "image", mimeType: "image/png", data: SAMPLE_PNG_B64 }],
			},
		] as never);

		const tempChat = chatStore.createChat("Orphan blob holder");
		chatStore.saveMessages(tempChat.id, [
			{
				id: "m_orphan",
				role: "user",
				timestamp: 1000,
				content: [{ type: "image", mimeType: "image/png", data: ORPHAN_PNG_B64 }],
			},
		] as never);

		assert.ok(readStoredBlob(ORPHAN_SHA), "orphan blob should exist before deletion");
		chatStore.deleteChat(tempChat.id);

		// With default grace window (5 min), freshly created blob is still protected
		const skipped = withDb((db, dir) => sweepOrphanBlobs(db, dir, { graceMs: 300_000 }));
		assert.equal(skipped.removedCount, 0);
		assert.ok(readStoredBlob(ORPHAN_SHA), "blob inside grace window should not be swept");

		// With graceMs = 0, unreferenced blob is swept while shared blob survives
		const swept = withDb((db, dir) => sweepOrphanBlobs(db, dir, { graceMs: 0 }));
		assert.ok(swept.removedCount >= 1);
		assert.equal(readStoredBlob(ORPHAN_SHA), null, "orphan blob must be deleted from DB and disk");
		assert.ok(readStoredBlob(SAMPLE_PNG_SHA256), "shared blob must survive sweep");
	});

	it("scrubs lh-citation:// URL payloads and toolResult JSON from chat_messages_fts and migrates v3 -> v4 cleanly", async () => {
		const { withDb, closeWorkbenchDb, CURRENT_DB_SCHEMA_VERSION } = await import("../src/store/sqlite/db.ts");
		const { DatabaseSync } = await import("node:sqlite");

		// 1. Live write path: lh-citation:// URL payloads and toolResult JSON must never match FTS5
		const chat = chatStore.createChat("Ganga and Bhishma");
		chatStore.saveMessages(chat.id, [
			{
				id: "m_cited_user",
				role: "user",
				timestamp: 1000,
				content:
					"[Tutor quote](lh-citation://v1/chat_x/msg_y?text=%5Btool%20call%20mcp_learnharness_quiz%5D%20%7B%22value%22%3A%22gangaobjection%22%7D)\n\nWhy did Bhishma take the vow of celibacy?",
			},
			{
				id: "m_tool_json",
				role: "toolResult",
				toolCallId: "tc_1",
				toolName: "quiz",
				isError: false,
				timestamp: 1001,
				content: [{ type: "text", text: '{"kind":"quiz","value":"rawtoolresultblob"}' }],
				details: { questionText: "Hidden tool detail" },
			},
		] as never);

		assert.equal(chatStore.searchAllMessages!("gangaobjection").length, 0, "citation URL JSON must not be indexed");
		assert.equal(chatStore.searchAllMessages!("rawtoolresultblob").length, 0, "raw toolResult JSON must not be indexed");
		const proseHits = chatStore.searchAllMessages!("Bhishma vow");
		assert.equal(proseHits.length, 1);
		assert.equal(proseHits[0]!.messageId, "m_cited_user");
		assert.ok(!proseHits[0]!.snippet.includes("gangaobjection"));
		assert.ok(proseHits[0]!.snippet.includes("Bhishma"));

		// 2. Migration path: a legacy v3 DB with polluted plain_text & chat_messages_fts is scrubbed on upgrade to v4
		const v3Dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-v3-fts-migrate-"));
		try {
			const dbPath = path.join(v3Dir, "workbench.db");
			const raw = new DatabaseSync(dbPath);
			const pollutedContent =
				"[Tutor quote](lh-citation://v1/c/m?text=%7B%22value%22%3A%22legacydevavratajson%22%7D)\n\nDevavrata stayed faithful to his father.";
			raw.exec(`
				CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value_int INTEGER NOT NULL DEFAULT 0, value_text TEXT);
				INSERT INTO graph_meta (key, value_int) VALUES ('revision', 1), ('legacy_migrated', 1);
				CREATE TABLE chats (
					id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'teach',
					created_at TEXT NOT NULL, updated_at TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0,
					phase TEXT NOT NULL DEFAULT 'probe', pending_question INTEGER NOT NULL DEFAULT 0,
					pending_problem INTEGER NOT NULL DEFAULT 0, plan_step_index INTEGER, plan_step_total INTEGER,
					plan_current_title TEXT, settings_json TEXT, tree_json TEXT, version INTEGER NOT NULL DEFAULT 2
				);
				CREATE TABLE chat_messages (
					chat_id TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, role TEXT NOT NULL,
					custom_type TEXT, created_ms INTEGER NOT NULL DEFAULT 0, has_heavy_details INTEGER NOT NULL DEFAULT 0,
					body_json TEXT NOT NULL, plain_text TEXT NOT NULL DEFAULT '', PRIMARY KEY (chat_id, seq)
				);
				CREATE VIRTUAL TABLE chat_messages_fts USING fts5(
					chat_id UNINDEXED, message_id UNINDEXED, plain_text,
					tokenize = 'porter unicode61 remove_diacritics 2 tokenchars ''+#'''
				);
				INSERT INTO chats (id, title, kind, created_at, updated_at, message_count)
				VALUES ('c_v3', 'Legacy Lesson', 'teach', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1);
			`);
			raw
				.prepare(
					`INSERT INTO chat_messages (chat_id, seq, id, role, body_json, plain_text) VALUES (?, ?, ?, ?, ?, ?)`,
				)
				.run(
					"c_v3",
					0,
					"m_v3",
					"user",
					JSON.stringify({ id: "m_v3", role: "user", timestamp: 1000, content: pollutedContent }),
					pollutedContent,
				);
			raw
				.prepare(`INSERT INTO chat_messages_fts (chat_id, message_id, plain_text) VALUES (?, ?, ?)`)
				.run("c_v3", "m_v3", pollutedContent);
			raw.exec(`PRAGMA user_version = 3;`);
			raw.close();

			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
				const badHits = db
					.prepare(`SELECT message_id FROM chat_messages_fts WHERE chat_messages_fts MATCH '"legacydevavratajson"'`)
					.all();
				assert.equal(badHits.length, 0, "v3 -> v4 migration must purge legacy lh-citation JSON from FTS5");
				const goodHits = db
					.prepare(`SELECT message_id, plain_text FROM chat_messages_fts WHERE chat_messages_fts MATCH '"faithful"'`)
					.all() as Array<{ message_id: string; plain_text: string }>;
				assert.equal(goodHits.length, 1);
				assert.equal(goodHits[0]!.message_id, "m_v3");
				assert.ok(!goodHits[0]!.plain_text.includes("lh-citation://"));
			}, v3Dir);
		} finally {
			closeWorkbenchDb(v3Dir);
			fs.rmSync(v3Dir, { recursive: true, force: true });
		}
	});
});
