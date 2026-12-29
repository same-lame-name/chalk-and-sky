import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
	decodeFloat16,
	encodeFloat16,
	meanPoolEmbeddings,
	normalizeVectorL2,
	reciprocalRankFusion,
} from "../src/core/embeddings.ts";
import { getCachedDerivedGraph } from "../src/core/graph.ts";
import { deleteChatTraces } from "../src/core/graph-deletion.ts";
import { mergeNodeTraces, previewNodeMerge } from "../src/core/graph-merge.ts";
import { subscribe } from "../src/core/events.ts";
import { createPropositionCandidateSearch } from "../src/core/proposition-candidates.ts";
import { buildSafeFtsQuery } from "../src/core/fts-query.ts";
import { parseEmbeddingsSettingsBody } from "../src/server/settings-body.ts";
import { createEmbeddingService } from "../src/server/embeddings.ts";
import { mergeGraphNodes, resolveCanonicalNodeId } from "../src/server/graph.ts";
import { extractionRunRegistry } from "../src/agent/subagents/extraction-registry.ts";
import { prepareAuditorReview } from "../src/agent/tools/graph.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { vectorStore } from "../src/store/vectors.ts";
import {
	closeWorkbenchDb,
	CURRENT_DB_SCHEMA_VERSION,
	withDb,
} from "../src/store/sqlite/db.ts";
import { PATHS } from "../config.ts";
import type { GraphChain, GraphNode } from "../src/core/contracts.ts";

function makeTempDir(prefix: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withDataDir<T>(dir: string, fn: () => T): T {
	const prev = PATHS.data;
	(PATHS as { data: string }).data = dir;
	try {
		return fn();
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prev;
	}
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

function vectorNorm(v: ArrayLike<number>): number {
	let sum = 0;
	for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
	return Math.sqrt(sum);
}

describe("WS-3 Gate 1: SQLite v2 -> v3 Migration, Porter+# FTS5, context_neighbors & Delete Cascade", () => {
	it("upgrades populated v2 DB to v3 in one boot with Porter+# FTS5, side-notes backfill, and idempotent re-open", () => {
		const dir = makeTempDir("lh-ws3-v2-");
		try {
			const dbPath = path.join(dir, "workbench.db");
			const v2 = new DatabaseSync(dbPath);
			v2.exec(`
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
				CREATE TABLE side_chat_threads (
					chat_id TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, open INTEGER NOT NULL DEFAULT 1,
					created_at TEXT NOT NULL, anchor_json TEXT NOT NULL, context_snapshot_json TEXT,
					PRIMARY KEY (chat_id, id)
				);
				CREATE TABLE side_chat_messages (
					chat_id TEXT NOT NULL, thread_id TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL,
					role TEXT NOT NULL, at TEXT NOT NULL, body_json TEXT NOT NULL,
					PRIMARY KEY (chat_id, thread_id, seq)
				);
				CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value_int INTEGER NOT NULL DEFAULT 0, value_text TEXT);
				CREATE TABLE graph_node_lines (
					seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, name TEXT NOT NULL,
					statement TEXT NOT NULL, aliases_json TEXT NOT NULL, created_at TEXT NOT NULL, provenance_json TEXT NOT NULL
				);
				CREATE TABLE graph_chain_lines (
					seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, premises_json TEXT NOT NULL,
					conclusion_id TEXT NOT NULL, created_at TEXT NOT NULL, provenance_json TEXT NOT NULL
				);
				CREATE TABLE notes_sources (
					id TEXT PRIMARY KEY, file_path TEXT NOT NULL, imported_at TEXT NOT NULL,
					content_fp TEXT, extractions_json TEXT
				);
				CREATE VIRTUAL TABLE chat_messages_fts USING fts5(chat_id UNINDEXED, message_id UNINDEXED, plain_text);
				CREATE VIRTUAL TABLE graph_nodes_fts USING fts5(node_id UNINDEXED, name, statement, aliases);
				INSERT INTO graph_meta (key, value_int) VALUES ('revision', 5), ('legacy_migrated', 1);
				INSERT INTO chats (id, title, kind, created_at, updated_at, message_count)
					VALUES ('c_1', 'Systems Programming', 'teach', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 2);
				INSERT INTO chat_messages (chat_id, seq, id, role, body_json, plain_text) VALUES
					('c_1', 0, 'm_cpp', 'user', '{}', 'We compiled a C++ template with zero-cost abstractions.'),
					('c_1', 1, 'm_cafe', 'assistant', '{}', 'Enjoy coffee at the café while running benchmarks.');
				INSERT INTO side_chat_threads (chat_id, id, seq, open, created_at, anchor_json)
					VALUES ('c_1', 't_1', 0, 1, '2026-01-01T00:00:00.000Z', '{}');
				INSERT INTO side_chat_messages (chat_id, thread_id, seq, id, role, at, body_json)
					VALUES ('c_1', 't_1', 0, 'sm_1', 'user', '2026-01-01T00:00:00.000Z',
						'{"id":"sm_1","role":"user","text":"Why does C++ RAII prevent resource leaks?","quotes":["deterministic destructor"]}');
				INSERT INTO graph_node_lines (id, name, statement, aliases_json, created_at, provenance_json) VALUES
					('n_cpp', 'C++ Move Semantics', 'Rvalue references transfer ownership without copying.', '["rvalue move"]', '2026-01-01T00:00:00.000Z', '[{"chatId":"c_1","messageId":"m_cpp"}]'),
					('n_cafe', 'Café Queuing', 'Customers arriving at a café form a Poisson queue.', '[]', '2026-01-01T00:00:00.000Z', '[{"chatId":"c_1","messageId":"m_cafe"}]'),
					('n_raii', 'RAII Ownership', 'Destructors release resources automatically when leaving scope.', '[]', '2026-01-01T00:00:00.000Z', '[{"chatId":"c_1","messageId":"m_cpp"}]');
				INSERT INTO graph_chain_lines (id, premises_json, conclusion_id, created_at, provenance_json) VALUES
					('arg_1', '["n_raii"]', 'n_cpp', '2026-01-01T00:00:00.000Z', '[{"chatId":"c_1","messageId":""}]');
				PRAGMA user_version = 2;
			`);
			v2.close();

			// First boot: upgrades v2 -> latest atomically
			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
				assert.ok(ver >= 3);

				// C++ matches n_cpp and does NOT match n_cafe (tokenchars '+#')
				const cppQuery = buildSafeFtsQuery("C++");
				const nodeHits = db
					.prepare(
						`SELECT node_id, bm25(graph_nodes_fts, 0.0, 4.0, 2.0, 1.5, 0.5) AS r
						 FROM graph_nodes_fts WHERE graph_nodes_fts MATCH ? ORDER BY r ASC`,
					)
					.all(cppQuery) as Array<{ node_id: string; r: number }>;
				assert.ok(nodeHits.length >= 1);
				assert.equal(nodeHits[0]!.node_id, "n_cpp", "C++ ranks #1 via weighted name match");
				assert.equal(
					nodeHits.some((h) => h.node_id === "n_cafe"),
					false,
					"C++ must not collapse to 'c' and match café",
				);

				// Porter stemming: "transferred" matches "transfer", "copied" matches "copying"
				const stemHits = db
					.prepare(
						`SELECT node_id FROM graph_nodes_fts WHERE graph_nodes_fts MATCH ? ORDER BY bm25(graph_nodes_fts) ASC`,
					)
					.all(buildSafeFtsQuery("transferred")) as Array<{ node_id: string }>;
				assert.equal(stemHits[0]?.node_id, "n_cpp");

				// 5th column context_neighbors populated from chain (n_cpp has neighbor "RAII Ownership")
				const neighborHits = db
					.prepare(`SELECT node_id FROM graph_nodes_fts WHERE graph_nodes_fts MATCH ?`)
					.all(buildSafeFtsQuery("RAII")) as Array<{ node_id: string }>;
				assert.ok(neighborHits.some((h) => h.node_id === "n_cpp"), "n_cpp indexed its 1-hop neighbor RAII Ownership");

				// Side-chat backfill succeeded (includes quotes)
				const sideHits = db
					.prepare(`SELECT thread_id, message_id FROM side_chat_messages_fts WHERE side_chat_messages_fts MATCH ?`)
					.all(buildSafeFtsQuery("destructor")) as Array<{ thread_id: string; message_id: string }>;
				assert.equal(sideHits.length, 1);
				assert.equal(sideHits[0]!.message_id, "sm_1");
			}, dir);

			// Idempotent re-open
			closeWorkbenchDb(dir);
			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
			}, dir);
		} finally {
			closeWorkbenchDb(dir);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("keeps context_neighbors fresh on appendChain() & rewriteLedgers() and purges FTS5 + vectors on deleteChat()", () => {
		const dir = makeTempDir("lh-ws3-maint-");
		try {
			withDataDir(dir, () => {
				const chat = chatStore.createChat("Linear Algebra");
				chatStore.updateSideChats(chat.id, () => [
					{
						id: "st_1",
						open: true,
						createdAt: new Date().toISOString(),
						anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Spectral theorem note" },
						messages: [
							{
								id: "sm_side_1",
								role: "user",
								text: "Does orthogonal diagonalization hold for symmetric matrices?",
								at: new Date().toISOString(),
							},
						],
					},
				]);
				vectorStore.upsertEntityVectors("chat_message", "m1", chat.id, "openai:text-embedding-3-small", [
					{ chunkIndex: 0, contentSha256: "abc", vector: [1, 0, 0, 0] },
				]);
				vectorStore.upsertEntityVectors("side_note", "sm_side_1", chat.id, "openai:text-embedding-3-small", [
					{ chunkIndex: 0, contentSha256: "def", vector: [0, 1, 0, 0] },
				]);

				// Append nodes first, then chain -> appendChain must refresh context_neighbors on both nodes!
				graphStore.appendNode({
					id: "n_a",
					name: "Spectral Theorem",
					statement: "Every real symmetric matrix is orthogonally diagonalizable.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: chat.id, messageId: "m1" }],
				});
				graphStore.appendNode({
					id: "n_b",
					name: "Quadratic Forms",
					statement: "Principal axes eliminate cross terms.",
					aliases: [],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: chat.id, messageId: "m1" }],
				});
				graphStore.appendChain({
					id: "arg_ab",
					premises: ["n_a"],
					conclusion: "n_b",
					createdAt: "2026-01-01T00:00:02.000Z",
					provenance: [{ chatId: chat.id, messageId: "" }],
				});

				// Searching "Quadratic" should now find n_a via context_neighbors!
				const hits = graphStore.searchNodes!("Quadratic");
				assert.ok(hits.some((h) => h.nodeId === "n_a"), "appendChain refreshed context_neighbors on premise node");

				// rewriteLedgers with updated chains also refreshes context_neighbors
				graphStore.rewriteLedgers({ chains: [] });
				const hitsAfterClear = graphStore.searchNodes!("Quadratic");
				assert.ok(
					!hitsAfterClear.some((h) => h.nodeId === "n_a"),
					"rewriteLedgers({ chains: [] }) cleared stale context_neighbors",
				);

				// deleteChat purges side_chat_messages_fts + vector_embeddings
				assert.equal(chatStore.deleteChat(chat.id), true);
				withDb((db) => {
					const sideFtsCount = (
						db.prepare(`SELECT COUNT(*) AS n FROM side_chat_messages_fts WHERE chat_id = ?`).get(chat.id) as {
							n: number;
						}
					).n;
					const vecCount = (
						db.prepare(`SELECT COUNT(*) AS n FROM vector_embeddings WHERE scope_id = ?`).get(chat.id) as {
							n: number;
						}
					).n;
					assert.equal(sideFtsCount, 0, "side_chat_messages_fts purged on deleteChat");
					assert.equal(vecCount, 0, "vector_embeddings purged on deleteChat");
				}, dir);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("WS-3 Gate 4: Revision Cache Isolation, Float16 L2 Math, Atomic Swap, Hybrid RRF & Deterministic Merge", () => {
	it("isolates getCachedDerivedGraph(graphStore) across sequential LH_DATA_DIR temp folders at revision === 1", () => {
		const dirA = makeTempDir("lh-ws3-iso-a-");
		const dirB = makeTempDir("lh-ws3-iso-b-");
		try {
			withDataDir(dirA, () => {
				graphStore.appendNode({
					id: "n_dir_a",
					name: "Dir A Star",
					statement: "Only exists in temp dir A.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [],
				});
				const derivedA = getCachedDerivedGraph(graphStore);
				assert.equal(derivedA.byId.has("n_dir_a"), true);
				assert.equal(derivedA.byId.has("n_dir_b"), false);
			});

			withDataDir(dirB, () => {
				graphStore.appendNode({
					id: "n_dir_b",
					name: "Dir B Star",
					statement: "Only exists in temp dir B.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [],
				});
				const derivedB = getCachedDerivedGraph(graphStore);
				assert.equal(derivedB.byId.has("n_dir_b"), true, "dir B must not receive dir A cached graph");
				assert.equal(derivedB.byId.has("n_dir_a"), false, "no cross-test LH_DATA_DIR cache poisoning");
			});
		} finally {
			fs.rmSync(dirA, { recursive: true, force: true });
			fs.rmSync(dirB, { recursive: true, force: true });
		}
	});

	it("L2-normalizes single-chunk, mean-pooled, and Matryoshka 768d vectors in Float64 before Float16 encoding", () => {
		// Unnormalized 768d Matryoshka vector (e.g. raw Gemini 768d output)
		const raw768 = Array.from({ length: 768 }, (_, i) => Math.sin(i + 1) * 7.5);
		const blob = encodeFloat16(raw768);
		assert.equal(blob.byteLength, 768 * 2);
		const decoded = decodeFloat16(blob);
		assert.ok(Math.abs(vectorNorm(decoded) - 1.0) < 1e-3, `expected unit norm, got ${vectorNorm(decoded)}`);

		// Single-chunk normalizeVectorL2
		const single = normalizeVectorL2([3, 4, 0]);
		assert.ok(Math.abs(vectorNorm(single) - 1.0) < 1e-5);
		assert.ok(Math.abs(single[0]! - 0.6) < 1e-5);
		assert.ok(Math.abs(single[1]! - 0.8) < 1e-5);

		// Mean-pooled embeddings are also unit norm
		const pooled = meanPoolEmbeddings([
			[10, 0, 0, 0],
			[0, 20, 0, 0],
		]);
		assert.ok(Math.abs(vectorNorm(pooled) - 1.0) < 1e-5);
		assert.ok(Math.abs(pooled[0]! - Math.SQRT1_2) < 1e-5);

		// Rejects non-finite and zero-norm vectors
		assert.throws(() => normalizeVectorL2([1, NaN, 2]), /non-finite/);
		assert.throws(() => normalizeVectorL2([0, 0, 0]), /zero L2 norm/);

		// RRF sanity check
		const rrf = reciprocalRankFusion([[{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]], 60);
		assert.ok(rrf.get("b")! > rrf.get("a")! && rrf.get("a")! > rrf.get("c")!);
	});

	it("enforces atomic swap on mid-batch embed failure and rebuilds on model_id switch even when content_sha256 matches", async () => {
		const dir = makeTempDir("lh-ws3-vec-");
		try {
			await withDataDirAsync(dir, async () => {
				graphStore.appendNode({
					id: "n_sym",
					name: "Symmetric Matrices",
					statement: "Real symmetric matrices have real eigenvalues.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [],
				});

				let activeModel = "text-embedding-3-small";
				let shouldFail = false;
				let fetchCalls = 0;

				const service = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: activeModel },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test-key" : undefined),
					retryDelayMs: () => 0,
					fetch: async (_url, init) => {
						fetchCalls++;
						if (shouldFail) {
							return new Response("invalid api key", { status: 401 });
						}
						const body = JSON.parse(String(init?.body)) as { input: string[] };
						return Response.json({
							data: body.input.map((_t, i) => ({
								index: i,
								embedding: [3, 4, 0, 0], // deliberately unnormalized -> service must L2-normalize
							})),
						});
					},
				});

				// 1. Initial index succeeds
				const first = await service.indexSkyNodes();
				assert.equal(first.indexed, 1);
				assert.equal(first.skipped, 0);
				assert.equal(fetchCalls, 1);

				// 2. Identical (content_sha256, model_id, dims) skips cleanly with 0 HTTP calls
				const second = await service.indexSkyNodes();
				assert.equal(second.indexed, 0);
				assert.equal(second.skipped, 1);
				assert.equal(fetchCalls, 1);

				// 3. Switching model_id triggers rebuild even though content_sha256 is unchanged!
				activeModel = "text-embedding-3-large";
				shouldFail = true;
				await assert.rejects(service.indexSkyNodes(), /HTTP 401/);

				// Atomic swap guarantee: failed embed left prior vectors completely untouched!
				const statsAfterFail = vectorStore.getStats();
				assert.equal(statsAfterFail.totalRows, 1);
				assert.equal(statsAfterFail.activeModelId, "openai:text-embedding-3-small");

				// Now allow the new model to succeed
				shouldFail = false;
				const rebuilt = await service.rebuildAllEmbeddings();
				assert.equal(rebuilt.modelId, "openai:text-embedding-3-large");
				assert.equal(rebuilt.processed, 1);
				assert.equal(rebuilt.skipped, 0);
				const statsAfterRebuild = vectorStore.getStats();
				assert.equal(statsAfterRebuild.activeModelId, "openai:text-embedding-3-large");
				assert.equal(statsAfterRebuild.totalRows, 1);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("ranks disjoint paraphrase pair #1 under Hybrid RRF (k=60) and attaches 1-hop relatedTo neighbor labels", () => {
		const nodes: GraphNode[] = [
			{
				id: "n_hermitian",
				name: "Hermitian Spectra",
				statement: "Hermitian operators have real spectra and orthogonal eigenbases.",
				aliases: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				provenance: [{ chatId: "c_1", messageId: "m_1" }],
			},
			{
				id: "n_distractor",
				name: "Matrix Multiplication",
				statement: "Multiplying matrices is associative but not generally commutative.",
				aliases: [],
				createdAt: "2026-01-01T00:00:01.000Z",
				provenance: [{ chatId: "c_1", messageId: "m_2" }],
			},
			{
				id: "n_inner",
				name: "Inner Product Spaces",
				statement: "A positive-definite bilinear form induces a norm.",
				aliases: [],
				createdAt: "2026-01-01T00:00:02.000Z",
				provenance: [{ chatId: "c_1", messageId: "m_3" }],
			},
		];
		const chains: GraphChain[] = [
			{
				id: "arg_1",
				premises: ["n_inner"],
				conclusion: "n_hermitian",
				createdAt: "2026-01-01T00:00:03.000Z",
				provenance: [{ chatId: "c_1", messageId: "" }],
			},
		];
		const mockGraphStore = {
			readNodes: () => nodes,
			readChains: () => chains,
			readCheckpoints: () => [],
			readCoverage: () => [],
			upsertSource: () => {},
			readSources: () => [],
			deleteSources: () => 0,
			appendSourceUsage: () => {},
			readPositions: () => ({}),
			writePositions: () => {},
			rewriteLedgers: () => {},
			appendNode: () => {},
			appendChain: () => {},
			appendCheckpoint: () => {},
			appendCoverage: () => {},
		};
		const mockChatStore = {} as never;

		// Zero lexical overlap on "symmetric" / "eigenvalues", only semantic match points to n_hermitian!
		const semanticHits = new Map<string, Array<{ nodeId: string; score: number }>>([
			["p_new", [{ nodeId: "n_hermitian", score: 0.91 }]],
		]);
		const review = prepareAuditorReview(
			{ chatStore: mockChatStore, graphStore: mockGraphStore },
			[
				{
					id: "p_new",
					name: "Symmetric Eigenvalues",
					statement: "Symmetric matrices have real eigenvalues.",
					aliases: [],
				},
			],
			{ semanticHitsByPropId: semanticHits },
		);

		assert.equal(review.initialCandidates.matches[0]?.candidateIds[0], "n_hermitian");
		const hermCandidate = review.initialCandidates.candidates.find((c) => c.id === "n_hermitian");
		assert.deepEqual(hermCandidate?.relatedTo, ["Inner Product Spaces"]);

		// Without semantic hits, exact alias/lexical search still works cleanly
		const pureSearch = createPropositionCandidateSearch(nodes);
		assert.equal(
			pureSearch({ id: "p2", name: "Hermitian Spectra", statement: "Operators with real spectra.", aliases: [] })[0]?.node.id,
			"n_hermitian",
		);
	});

	it("mergeGraphNodes enforces 409 lock, preserves line-granular provenance, prunes shrunk arg_* positions, records transitive aliases, and emits graph-changed", () => {
		const dir = makeTempDir("lh-ws3-merge-");
		try {
			withDataDir(dir, () => {
				// Seed 4 stars: n_a, n_b (to merge into n_a), n_c (later merge target), n_p (other premise), n_q (conclusion)
				graphStore.appendNode({
					id: "n_a",
					name: "Eigenvalue Equation",
					statement: "Av = lambda v for nonzero v.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: "chat_1", messageId: "m1" }],
				});
				graphStore.appendNode({
					id: "n_b",
					name: "Characteristic Vector",
					statement: "A vector scaled by a linear transformation.",
					aliases: ["eigenvector def"],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: "chat_2", messageId: "m2" }],
				});
				graphStore.appendNode({
					id: "n_c",
					name: "Spectral Decomposition",
					statement: "Diagonalizing a matrix using its eigenbasis.",
					aliases: [],
					createdAt: "2026-01-01T00:00:02.000Z",
					provenance: [{ chatId: "chat_3", messageId: "m3" }],
				});
				graphStore.appendNode({
					id: "n_q",
					name: "Matrix Powers",
					statement: "A^k v = lambda^k v.",
					aliases: [],
					createdAt: "2026-01-01T00:00:03.000Z",
					provenance: [{ chatId: "chat_1", messageId: "m4" }],
				});

				// Multi-premise chain [n_a, n_b] -> n_q (shrinks to 1 premise [n_a] -> n_q after merging n_b into n_a!)
				graphStore.appendChain({
					id: "arg_shrink",
					premises: ["n_a", "n_b"],
					conclusion: "n_q",
					createdAt: "2026-01-01T00:00:04.000Z",
					provenance: [{ chatId: "chat_1", messageId: "" }],
				});
				// Self-loop chain n_b -> n_a (drops after merging n_b into n_a!)
				graphStore.appendChain({
					id: "arg_self",
					premises: ["n_b"],
					conclusion: "n_a",
					createdAt: "2026-01-01T00:00:05.000Z",
					provenance: [{ chatId: "chat_2", messageId: "" }],
				});
				graphStore.writePositions({
					n_a: { x: 10, y: 10 },
					n_b: { x: 20, y: 20 },
					n_c: { x: 30, y: 30 },
					n_q: { x: 40, y: 40 },
					arg_shrink: { x: 15, y: 25 },
				});

				// 1. Preview without mutating
				const preview = previewNodeMerge(graphStore, "n_b", "n_a");
				assert.ok(preview);
				assert.equal(preview.provenanceLinesMerged, 1);
				assert.equal(preview.chainsRewritten, 2);
				assert.equal(preview.chainsDropped, 1);

				// 2. Extraction lock returns 409
				const reg = extractionRunRegistry();
				reg.running.set("busy_job", {
					chatId: "chat_busy",
					kind: "chat",
					phase: "auditing",
					startedAt: Date.now(),
					usage: {},
					controller: new AbortController(),
				});
				try {
					const locked = mergeGraphNodes("n_b", "n_a");
					assert.equal(locked.ok, false);
					if (!locked.ok) {
						assert.equal(locked.status, 409);
						assert.equal(locked.code, "extraction_running");
					}
				} finally {
					reg.running.delete("busy_job");
				}

				// 3. Execute real merge + assert "graph-changed" event
				const events: Array<{ reason?: string; sourceId?: string; targetId?: string }> = [];
				const off = subscribe((ev) => {
					if (ev.type === "graph-changed") {
						events.push({ reason: ev.reason, sourceId: ev.sourceId, targetId: ev.targetId });
					}
				});
				try {
					const outcome = mergeGraphNodes("n_b", "n_a");
					assert.equal(outcome.ok, true);
					assert.equal(events.length, 1);
					assert.deepEqual(events[0], { reason: "merge", sourceId: "n_b", targetId: "n_a" });
				} finally {
					off();
				}

				// Positions: n_b AND shrunk arg_shrink pruned!
				const positions = graphStore.readPositions();
				assert.equal("n_b" in positions, false, "sourceId pruned from positions");
				assert.equal("arg_shrink" in positions, false, "multi-premise arg_* that shrank to 1 premise pruned from positions");
				assert.equal("n_a" in positions, true);

				// Chains: self-loop dropped, arg_shrink simplified to 1 premise [n_a] -> n_q
				const chains = graphStore.readChains();
				assert.equal(chains.length, 1);
				assert.deepEqual(chains[0]!.premises, ["n_a"]);
				assert.equal(chains[0]!.conclusion, "n_q");

				// Transitive alias check: merge n_a -> n_c; BOTH n_b and n_a must resolve to n_c in 1 hop!
				const merge2 = mergeNodeTraces(graphStore, "n_a", "n_c");
				assert.ok(merge2);
				assert.equal(resolveCanonicalNodeId("n_a"), "n_c");
				assert.equal(resolveCanonicalNodeId("n_b"), "n_c");

				// Line-granular provenance check: deleting chat_2 removes ONLY chat_2's contribution while chat_1 & chat_3 survive!
				deleteChatTraces(graphStore, "chat_2", "delete-nodes");
				const surviving = getCachedDerivedGraph(graphStore).byId.get("n_c");
				assert.ok(surviving, "n_c survives deleting chat_2");
				const provChats = new Set(surviving.provenance.map((p) => p.chatId));
				assert.equal(provChats.has("chat_2"), false, "chat_2 provenance stripped");
				assert.equal(provChats.has("chat_1"), true, "chat_1 provenance preserved");
				assert.equal(provChats.has("chat_3"), true, "chat_3 provenance preserved");
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("validates parseEmbeddingsSettingsBody cleanly", () => {
		const ok = parseEmbeddingsSettingsBody({
			enabled: true,
			provider: "ollama_local",
			model: "nomic-embed-text",
			baseUrl: "http://127.0.0.1:11434/v1/",
		});
		assert.equal(ok.ok, true);
		if (ok.ok) {
			assert.equal(ok.settings.baseUrl, "http://127.0.0.1:11434/v1");
		}
		assert.equal(parseEmbeddingsSettingsBody({ provider: "bogus" }).ok, false);
		assert.equal(parseEmbeddingsSettingsBody({ baseUrl: "ftp://evil" }).ok, false);
	});
});
