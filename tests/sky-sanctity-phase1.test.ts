import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

// Isolate data/auth BEFORE dynamically importing config.ts or stores so tests never touch brainworkbench/data/.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sky-sanctity-p1-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { PATHS } = await import("../config.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { sourceOrganizationStore } = await import("../src/store/source-organization.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const {
	CANDIDATE_PAGE_SIZE,
	HIGH_SEMANTIC_SIMILARITY_THRESHOLD,
	createPropositionCandidateSearch,
	propositionCandidateBatch,
} = await import("../src/core/proposition-candidates.ts");
const { getGraph, mergeFindings } = await import("../src/core/graph.ts");
const { deleteChatTraces } = await import("../src/core/graph-deletion.ts");
const { prepareAuditorReview } = await import("../src/agent/tools/graph.ts");
const { createEmbeddingService } = await import("../src/server/embeddings.ts");
const { deleteChatSession } = await import("../src/server/chats.ts");
const { deleteFolderWithSessions, deleteSources } = await import("../src/server/source-deletion.ts");
const { deleteGraphNode, searchLiveCanonicalSkyVectors } = await import("../src/server/graph.ts");
const { folderDeletionScope } = await import("../src/core/session-folders.ts");
const { sourceDirectory } = await import("../src/server/source-organization.ts");
const { POST: importNotesPOST } = await import("../app/api/graph/import/route.ts");
const { extraction } = await import("../src/server/index.ts");

after(() => {
	closeWorkbenchDb(process.env.LH_DATA_DIR);
	fs.rmSync(suiteTempRoot, { recursive: true, force: true });
});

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

describe("Sky Sanctity Phase 1 (WS-S1 through WS-S5)", () => {
	it("WS-S1: high-confidence semantic duplicate ranks #1 over 10 lexical+weak-hybrid distractors, while exact match still dominates and low-cosine does not beat strong lexical", () => {
		assert.equal(HIGH_SEMANTIC_SIMILARITY_THRESHOLD, 0.80);

		const distractors = Array.from({ length: 10 }, (_, idx) => ({
			id: `n_dist_${idx + 1}`,
			name: `Matrix Operator Property ${idx + 1}`,
			statement: `Every linear matrix operator preserves structure variant ${idx + 1}.`,
			aliases: [`operator matrix property ${idx + 1}`],
			createdAt: `2026-01-01T00:00:${String(idx).padStart(2, "0")}.000Z`,
			provenance: [{ chatId: "c_la", messageId: `m_${idx}` }],
		}));
		const trueDup = {
			id: "n_true_dup",
			name: "Hermitian Spectral Reality",
			statement: "Self-adjoint transformations have purely real spectra.",
			aliases: [],
			createdAt: "2026-01-01T00:01:00.000Z",
			provenance: [{ chatId: "c_la", messageId: "m_dup" }],
		};
		const exactNode = {
			id: "n_exact",
			name: "Symmetric Real Spectrum",
			statement: "A symmetric real matrix has only real eigenvalues.",
			aliases: ["symmetric matrix operator eigenvalues are real"],
			createdAt: "2026-01-01T00:01:05.000Z",
			provenance: [{ chatId: "c_la", messageId: "m_exact" }],
		};

		// 1) Zero-overlap paraphrase duplicate (0.91 cosine) vs 10 distractors hitting BOTH BM25 and FTS5 + 0.40..0.50 cosine
		const nodesWithoutExact = [...distractors, trueDup];
		const prop = {
			id: "p_incoming",
			name: "Symmetric matrix operator eigenvalues",
			statement: "Any symmetric matrix operator yields purely real eigenvalues.",
			aliases: [],
		};
		const weakDistractorSem = distractors.map((d, i) => ({
			nodeId: d.id,
			score: 0.40 + i * 0.01,
		}));
		const ftsHits = distractors.map((d, i) => ({ nodeId: d.id, rank: -10 + i }));

		const search = createPropositionCandidateSearch(nodesWithoutExact, {
			ftsSearch: () => ftsHits,
			semanticHitsByPropId: new Map([
				["p_incoming", [{ nodeId: "n_true_dup", score: 0.91 }, ...weakDistractorSem]],
			]),
		});
		const batch = propositionCandidateBatch(search, [prop], [{ id: "p_incoming" }]);
		const page1Ids = batch.matches[0]!.candidateIds;
		assert.equal(page1Ids.length, CANDIDATE_PAGE_SIZE);
		assert.equal(
			page1Ids[0],
			"n_true_dup",
			`Expected n_true_dup at rank #1 on Page 1, got [${page1Ids.join(", ")}]`,
		);

		// 2) Exact normalized alias match strictly outranks high-confidence semantic duplicate
		const nodesWithExact = [...distractors, trueDup, exactNode];
		const propWithExact = {
			id: "p_exact",
			name: "Symmetric matrix operator eigenvalues are real",
			statement: "Any symmetric matrix operator yields purely real eigenvalues.",
			aliases: [],
		};
		const searchWithExact = createPropositionCandidateSearch(nodesWithExact, {
			ftsSearch: () => ftsHits,
			semanticHitsByPropId: new Map([
				["p_exact", [{ nodeId: "n_true_dup", score: 0.96 }, ...weakDistractorSem]],
			]),
		});
		const exactHits = searchWithExact(propWithExact);
		assert.equal(exactHits[0]!.node.id, "n_exact");
		assert.ok(exactHits[0]!.score > 1.0, "exact match tier score > 1.0");
		assert.equal(exactHits[1]!.node.id, "n_true_dup");

		// 3) Low-cosine (0.45) semantic-only hit does NOT artificially beat a strong lexical match
		const searchLowCosine = createPropositionCandidateSearch(nodesWithoutExact, {
			ftsSearch: () => ftsHits,
			semanticHitsByPropId: new Map([
				["p_incoming", [{ nodeId: "n_true_dup", score: 0.45 }, ...weakDistractorSem]],
			]),
		});
		const lowHits = searchLowCosine(prop);
		assert.notEqual(
			lowHits[0]!.node.id,
			"n_true_dup",
			"low-cosine semantic-only hit must not beat lexical+hybrid matches",
		);
	});

	it("WS-S2: targeted post-merge flush embeds only touchedNodeIds under 60 stale stars, partitions lock keys from full-Sky sweeps, and skips empty merges", async () => {
		const dir = makeTempDir("lh-sanctity-p1-ws2-");
		try {
			await withDataDirAsync(dir, async () => {
				// Seed 60 unembedded stale Sky stars
				for (let i = 1; i <= 60; i++) {
					graphStore.appendNode({
						id: `n_stale_${i}`,
						name: `Stale Star ${i}`,
						statement: `Pre-existing unembedded proposition ${i}.`,
						aliases: [],
						createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`,
						provenance: [{ chatId: "c_old", messageId: `m_${i}` }],
					});
				}

				// Merge 2 fresh stars and collect touchedNodeIds
				const touchedNodeIds = new Set<string>();
				mergeFindings(
					"c_fresh",
					{
						propositions: [
							{ id: "p1", name: "Fresh Star Alpha", statement: "Fresh alpha statement.", aliases: [], messageId: "m1" },
							{ id: "p2", name: "Fresh Star Beta", statement: "Fresh beta statement.", aliases: [], messageId: "m2" },
						],
						chains: [],
					},
					{ links: [] },
					{ chatStore, graphStore },
					{ foldedAt: "2026-01-02T00:00:00.000Z", touchedNodeIds },
				);
				assert.equal(touchedNodeIds.size, 2);

				// Empty merge leaves touchedNodeIds empty
				const emptyTouched = new Set<string>();
				mergeFindings(
					"c_empty",
					{ propositions: [], chains: [] },
					{ links: [] },
					{ chatStore, graphStore },
					{ foldedAt: "2026-01-02T00:01:00.000Z", touchedNodeIds: emptyTouched },
				);
				assert.equal(emptyTouched.size, 0);

				// Scoped flush embeds ONLY the 2 touched stars (1 batch of 2, NOT 62!)
				const recordedBatches: string[][] = [];
				const svc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					fetch: async (_url, init) => {
						const body = JSON.parse(String(init?.body ?? "{}")) as { input: string[] };
						recordedBatches.push(body.input);
						return Response.json({
							data: body.input.map((_, idx) => ({
								index: idx,
								embedding: idx === 0 ? [1, 0, 0, 0] : [0, 1, 0, 0],
							})),
						});
					},
				});

				const freshIds = [...touchedNodeIds];
				const flushed = await svc.flushSkyNodeEmbeddings(freshIds, { timeoutMs: 2_000 });
				assert.equal(flushed, true);
				assert.equal(recordedBatches.length, 1);
				assert.equal(recordedBatches[0]!.length, 2, "must embed only the 2 touched stars, not 62");
				for (const id of freshIds) {
					const vec = vectorStore.getEntityVector("sky_node", id);
					assert.ok(vec, `fresh node ${id} vector is immediately readable`);
				}
				assert.equal(vectorStore.getEntityVector("sky_node", "n_stale_1"), null, "stale star was not embedded");

				// Lock partitioning: a stalled full-Sky enqueueSkyNodeEmbeddings() must NOT block targeted flushSkyNodeEmbeddings([n_new_3])
				const extraTouched = new Set<string>();
				mergeFindings(
					"c_fresh_2",
					{
						propositions: [
							{ id: "p3", name: "Fresh Star Gamma", statement: "Fresh gamma statement.", aliases: [], messageId: "m3" },
						],
						chains: [],
					},
					{ links: [] },
					{ chatStore, graphStore },
					{ foldedAt: "2026-01-02T00:02:00.000Z", touchedNodeIds: extraTouched },
				);
				const gammaId = [...extraTouched][0]!;

				let releaseFullSweep!: () => void;
				const blockFull = new Promise<void>((res) => {
					releaseFullSweep = res;
				});
				let markFullSweepStarted!: () => void;
				const fullSweepStarted = new Promise<void>((res) => {
					markFullSweepStarted = res;
				});
				const partitionedSvc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					fetch: async (_url, init) => {
						const body = JSON.parse(String(init?.body ?? "{}")) as { input: string[] };
						if (body.input.length > 5) {
							// Full-Sky sweep batch — stall it intentionally!
							markFullSweepStarted();
							await blockFull;
							throw new Error("test-ended-full-sweep");
						}
						return Response.json({
							data: body.input.map((_, idx) => ({ index: idx, embedding: [0, 0, 1, 0] })),
						});
					},
				});

				// Launch background full-Sky sweep (acquires sky_nodes_full lock)
				partitionedSvc.enqueueSkyNodeEmbeddings();

				// Wait for full sweep to enter its stalled fetch, then run targeted flush
				await fullSweepStarted;
				const t0 = performance.now();
				const ok = await partitionedSvc.flushSkyNodeEmbeddings([gammaId], { timeoutMs: 1_500 });
				const elapsed = performance.now() - t0;
				assert.equal(ok, true, "targeted flush must succeed even while full-Sky sweep is stalled");
				assert.ok(elapsed < 800, `targeted flush must not wait behind full-Sky sweep (took ${Math.round(elapsed)}ms)`);
				assert.ok(vectorStore.getEntityVector("sky_node", gammaId), "gamma vector persisted despite stalled full sweep");
				releaseFullSweep();
				await new Promise((r) => setTimeout(r, 20));
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("WS-S3: ghost sky_node vectors and dead graph_node_aliases are purged across chat/source/folder/node deletions and rebuildAllEmbeddings", async () => {
		const dir = makeTempDir("lh-sanctity-p1-ws3-");
		try {
			await withDataDirAsync(dir, async () => {
				const chatA = chatStore.createChat("Linear Algebra A", "teach");
				const chatB = chatStore.createChat("Linear Algebra B", "teach");
				const chatFolder = chatStore.createChat("Folder Session", "teach");

				// n_only_a owned exclusively by chatA; n_shared shared by chatA and chatB
				graphStore.appendNode({
					id: "n_only_a",
					name: "Exclusive A",
					statement: "Only from chat A.",
					aliases: ["alias A"],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: chatA.id, messageId: "m1" }],
				});
				graphStore.appendNode({
					id: "n_shared",
					name: "Shared Concept",
					statement: "Shared across chat A and chat B.",
					aliases: ["from A"],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: chatA.id, messageId: "m2" }],
				});
				graphStore.appendNode({
					id: "n_shared",
					name: "Shared Concept",
					statement: "Second encounter in chat B.",
					aliases: ["from B"],
					createdAt: "2026-01-01T00:00:02.000Z",
					provenance: [{ chatId: chatB.id, messageId: "m3" }],
				});
				graphStore.recordNodeAlias?.("n_merged_old", "n_only_a", "2026-01-01T00:00:03.000Z");

				// Notes source exclusive node
				graphStore.upsertSource({
					id: "src_notes_1",
					filePath: "notes/topo.md",
					importedAt: "2026-01-01T00:00:04.000Z",
				});
				graphStore.appendNode({
					id: "n_note_only",
					name: "Compactness",
					statement: "Every open cover has a finite subcover.",
					aliases: [],
					createdAt: "2026-01-01T00:00:04.000Z",
					provenance: [{ chatId: "src_notes_1", messageId: "" }],
				});

				// Folder session exclusive node
				graphStore.appendNode({
					id: "n_folder_only",
					name: "Folder Star",
					statement: "Only from folder chat.",
					aliases: [],
					createdAt: "2026-01-01T00:00:05.000Z",
					provenance: [{ chatId: chatFolder.id, messageId: "mf1" }],
				});
				graphStore.recordNodeAlias?.("n_folder_alias", "n_folder_only", "2026-01-01T00:00:06.000Z");

				// Embed all 4 live nodes + 1 manual orphan ghost vector
				vectorStore.setActiveModelMeta("mock:embed", 4);
				for (const [id, vec] of [
					["n_only_a", [1, 0, 0, 0]],
					["n_shared", [0, 1, 0, 0]],
					["n_note_only", [0, 0, 1, 0]],
					["n_folder_only", [0, 0, 0, 1]],
					["n_ghost_orphan", [0.5, 0.5, 0.5, 0.5]],
				] as const) {
					vectorStore.upsertEntityVectors("sky_node", id, null, "mock:embed", [
						{ chunkIndex: 0, contentSha256: `sha_${id}`, vector: vec },
					]);
				}

				// 1) Verify collector tracks modifiedNodeIds on deleteChatTraces (dry test on separate pair)
				const chatProbe1 = chatStore.createChat("Probe 1", "teach");
				const chatProbe2 = chatStore.createChat("Probe 2", "teach");
				graphStore.appendNode({
					id: "n_probe_shared",
					name: "Probe Shared",
					statement: "S1",
					aliases: ["a1"],
					createdAt: "2026-01-01T00:00:10.000Z",
					provenance: [{ chatId: chatProbe1.id, messageId: "p1" }],
				});
				graphStore.appendNode({
					id: "n_probe_shared",
					name: "Probe Shared",
					statement: "S2",
					aliases: ["a2"],
					createdAt: "2026-01-01T00:00:11.000Z",
					provenance: [{ chatId: chatProbe2.id, messageId: "p2" }],
				});
				const probeCollector = { deadNodeIds: new Set<string>(), modifiedNodeIds: new Set<string>() };
				const probeStats = deleteChatTraces(graphStore, chatProbe1.id, "delete-nodes", probeCollector);
				assert.deepEqual(Object.keys(probeStats).sort(), [
					"chainsRemoved",
					"checkpointsRemoved",
					"coverageRemoved",
					"nodesRemoved",
				]);
				assert.equal(probeCollector.deadNodeIds.size, 0);
				assert.ok(probeCollector.modifiedNodeIds.has("n_probe_shared"), "modified survivor collected");

				// 2) Delete Chat A with mode="delete-nodes": n_only_a vector & n_merged_old alias purged; n_shared survives
				const delA = await deleteChatSession(chatA.id, "delete-nodes");
				assert.equal(delA.ok, true);
				assert.equal(vectorStore.getEntityVector("sky_node", "n_only_a"), null, "ghost vector purged on chat delete");
				assert.equal(
					graphStore.readNodeAliases?.().n_merged_old,
					undefined,
					"dead alias pointing to killed node is pruned",
				);
				assert.ok(vectorStore.getEntityVector("sky_node", "n_shared"), "shared surviving node vector stays");

				// 3) Delete Chat B with mode="preserve-graph": n_shared vector is preserved
				const delB = await deleteChatSession(chatB.id, "preserve-graph");
				assert.equal(delB.ok, true);
				assert.ok(vectorStore.getEntityVector("sky_node", "n_shared"), "preserve-graph preserves sky_node vector");

				// 4) Delete notes source via deleteSources: n_note_only vector purged
				deleteSources({ sourceIds: ["src_notes_1"], folderIds: [], deleteSessions: false });
				assert.equal(vectorStore.getEntityVector("sky_node", "n_note_only"), null, "notes source vector purged");

				// 5) Delete folder via deleteFolderWithSessions(..., "delete-nodes"): n_folder_only vector & alias purged
				sourceOrganizationStore.write({
					version: 1,
					folders: [{ id: "fld_1", name: "Math", parentId: null, createdAt: "2026-01-01T00:00:00.000Z" }],
					placements: { [chatFolder.id]: { folderId: "fld_1" } },
				});
				const scope = folderDeletionScope(sourceDirectory.read(), "fld_1");
				assert.ok(scope);
				await deleteFolderWithSessions("fld_1", "delete-nodes", scope);
				assert.equal(vectorStore.getEntityVector("sky_node", "n_folder_only"), null, "folder deletion purges vector");
				assert.equal(graphStore.readNodeAliases?.().n_folder_alias, undefined, "folder deletion prunes alias");

				// 6) Delete single node via deleteGraphNode: prunes dead alias
				graphStore.recordNodeAlias?.("n_probe_alias", "n_probe_shared", "2026-01-01T00:00:12.000Z");
				const delNode = deleteGraphNode("n_probe_shared");
				assert.equal(delNode.ok, true);
				assert.equal(graphStore.readNodeAliases?.().n_probe_alias, undefined, "deleteGraphNode prunes dead alias");

				// 7) rebuildAllEmbeddings prunes manual orphan ghost vector so counts match live Sky nodes
				assert.ok(vectorStore.getEntityVector("sky_node", "n_ghost_orphan"), "orphan vector seeded before rebuild");
				const rebuildSvc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					fetch: async (_url, init) => {
						const body = JSON.parse(String(init?.body ?? "{}")) as { input: string[] };
						return Response.json({
							data: body.input.map((_, idx) => ({ index: idx, embedding: [1, 0, 0, 0] })),
						});
					},
				});
				await rebuildSvc.rebuildAllEmbeddings();
				const liveCount = getGraph(graphStore).nodes.length;
				assert.equal(vectorStore.getEntityVector("sky_node", "n_ghost_orphan"), null, "rebuildAllEmbeddings prunes ghost vector");
				assert.equal(vectorStore.getStats().countsByType.sky_node ?? 0, liveCount);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("WS-S4: Auditor exposes timestamp-free enquiry-backed sky_search and mergeFindings canonicalizes aliased linkTo & chain endpoints", async () => {
		const dir = makeTempDir("lh-sanctity-p1-ws4-");
		try {
			await withDataDirAsync(dir, async () => {
				graphStore.appendNode({
					id: "n_canonical",
					name: "Spectral Theorem",
					statement: "Every real symmetric matrix is orthogonally diagonalizable.",
					aliases: ["orthogonal diagonalization"],
					createdAt: "2026-01-15T12:34:56.000Z",
					provenance: [{ chatId: "c_1", messageId: "m1" }],
				});
				graphStore.appendNode({
					id: "n_neighbor",
					name: "Orthonormal Eigenbasis",
					statement: "Eigenvectors from distinct eigenspaces are mutually orthogonal.",
					aliases: [],
					createdAt: "2026-01-15T12:35:00.000Z",
					provenance: [{ chatId: "c_1", messageId: "m2" }],
				});
				graphStore.appendChain({
					id: "arg_1",
					premises: ["n_neighbor"],
					conclusion: "n_canonical",
					createdAt: "2026-01-15T12:35:05.000Z",
					provenance: [{ chatId: "c_1", messageId: "" }],
				});
				graphStore.recordNodeAlias?.("n_merged_old", "n_canonical", "2026-01-16T00:00:00.000Z");

				// 1) Auditor sky_search routes through enquiry.enquire({ targets: ["sky"] }), resolves aliases, includes statement + relatedTo, zero timestamps
				const enquiryCalls: Array<{ query: string; targets: readonly string[]; limit?: number }> = [];
				const review = prepareAuditorReview(
					{
						chatStore,
						graphStore,
						enquiry: {
							enquire: async (req) => {
								enquiryCalls.push({ query: req.query, targets: req.targets, limit: req.limit });
								return {
									query: req.query,
									semanticUsed: true,
									hits: [
										{
											target: "sky",
											entityId: "n_merged_old", // alias ID should resolve to n_canonical
											title: "Old Name",
											snippet: "Old snippet",
											href: "/knowledge?focus=n_merged_old",
											score: 0.92,
											matchKind: "semantic",
										},
									],
								};
							},
						},
					},
					[],
				);

				assert.ok(review.tools.sky_search, "prepareAuditorReview exposes sky_search");
				const res = await review.tools.sky_search!.execute("tc_sky_1", { query: "real symmetric diagonalization", limit: 5 }, undefined);
				const text = res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.equal(enquiryCalls.length, 1);
				assert.deepEqual(enquiryCalls[0]!.targets, ["sky"]);
				assert.ok(text.includes("- n_canonical :: Spectral Theorem"), `expected canonical ID in: ${text}`);
				assert.ok(text.includes("statement: Every real symmetric matrix is orthogonally diagonalizable."));
				assert.ok(text.includes("relatedTo: Orthonormal Eigenbasis"));
				assert.ok(!text.includes("2026-01-15"), "Auditor sky_search must emit zero timestamps");
				assert.ok(!text.includes("2026-01-16"), "Auditor sky_search must emit zero timestamps");

				// 2) mergeFindings resolves aliased linkTo & chain endpoints onto n_canonical (0 new nodes minted for p1)
				const touchedNodeIds = new Set<string>();
				const stats = mergeFindings(
					"c_2",
					{
						propositions: [
							{
								id: "p1",
								name: "Symmetric Diagonalizability",
								statement: "Symmetric matrices diagonalize via orthogonal bases.",
								aliases: [],
								messageId: "m10",
							},
							{
								id: "p2",
								name: "Principal Axis Decomposition",
								statement: "Quadratic forms reduce to sums of squares along principal axes.",
								aliases: [],
								messageId: "m11",
							},
						],
						chains: [{ premises: ["n_merged_old"], conclusion: "p2" }],
					},
					{ links: [{ id: "p1", linkTo: "n_merged_old" }] },
					{ chatStore, graphStore },
					{ foldedAt: "2026-01-17T00:00:00.000Z", touchedNodeIds },
				);

				assert.equal(stats.nodes, 1, "p1 must link-append onto n_canonical (only p2 creates a new node)");
				assert.equal(stats.chains, 1, "chain referencing aliased n_merged_old must resolve to n_canonical");
				assert.ok(touchedNodeIds.has("n_canonical"), "touchedNodeIds records canonical link target");
				const derived = getGraph(graphStore);
				const canonical = derived.nodes.find((n) => n.id === "n_canonical");
				assert.ok(canonical);
				assert.ok(
					canonical.aliases.includes("Symmetric matrices diagonalize via orthogonal bases."),
					"incoming statement joined n_canonical aliases",
				);
				const p2Node = derived.nodes.find((n) => n.name === "Principal Axis Decomposition");
				assert.ok(p2Node);
				assert.ok(
					derived.chains.some((c) => c.premises.includes("n_canonical") && c.conclusion === p2Node.id),
					"chain premise rewritten from n_merged_old to n_canonical",
				);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("WS-S5: POST /api/graph/import guards against intra-batch identical-content duplicate race and searchLiveCanonicalSkyVectors over-fetches past ghosts & resolves aliases", async () => {
		const dir = makeTempDir("lh-sanctity-p1-ws5-");
		try {
			await withDataDirAsync(dir, async () => {
				// 1) Intra-batch duplicate import guard
				const sameContent = "# Linear Algebra Notes\n\nEvery finite-dimensional vector space has a basis.\n";
				const form = new FormData();
				form.append("files", new File([sameContent], "a.md", { type: "text/markdown" }));
				form.append("files", new File([sameContent], "b.md", { type: "text/markdown" }));
				form.append("paths", "a.md");
				form.append("paths", "b.md");

				const res = await importNotesPOST(
					new Request("http://localhost/api/graph/import", {
						method: "POST",
						body: form,
					}),
				);
				assert.equal(res.status, 200);
				const body = (await res.json()) as {
					results: Array<{ filePath: string; outcome: string; existingFilePath?: string; error?: string }>;
				};
				assert.equal(body.results.length, 2);
				const duplicates = body.results.filter((r) => r.outcome === "duplicate");
				const nonDuplicates = body.results.filter((r) => r.outcome !== "duplicate");
				assert.equal(duplicates.length, 1, `expected exactly 1 intra-batch duplicate, got ${JSON.stringify(body.results)}`);
				assert.equal(nonDuplicates.length, 1, "first file proceeds while second is marked duplicate");
				assert.equal(duplicates[0]!.existingFilePath, nonDuplicates[0]!.filePath);
				assert.match(duplicates[0]!.error ?? "", /Duplicate of ".+" in this upload\./);

				// 1b) Concurrent cross-request single-file duplicate guard (matches useSkyNotesImport 3-worker transport)
				const origImportNotes = extraction.importNotes;
				let releaseFirst!: () => void;
				const firstEntered = new Promise<void>((resolveEntered) => {
					const blockFirst = new Promise<void>((res) => {
						releaseFirst = res;
					});
					extraction.importNotes = async () => {
						resolveEntered();
						await blockFirst;
						return { nodes: 1, chains: 0 };
					};
				});
				try {
					const crossContent = "# Topology Notes\n\nA compact subset of a Hausdorff space is closed.\n";
					const f1 = new FormData();
					f1.append("files", new File([crossContent], "topo-1.md", { type: "text/markdown" }));
					f1.append("paths", "topo-1.md");
					const f2 = new FormData();
					f2.append("files", new File([crossContent], "topo-copy.md", { type: "text/markdown" }));
					f2.append("paths", "topo-copy.md");

					const p1 = importNotesPOST(new Request("http://localhost/api/graph/import", { method: "POST", body: f1 }));
					await firstEntered;
					const res2 = await importNotesPOST(new Request("http://localhost/api/graph/import", { method: "POST", body: f2 }));
					releaseFirst();
					const res1 = await p1;
					const body1 = (await res1.json()) as { results: Array<{ outcome: string; ok: boolean }> };
					const body2 = (await res2.json()) as { results: Array<{ outcome: string; existingFilePath?: string }> };
					assert.equal(body1.results[0]!.outcome, "completed");
					assert.equal(body2.results[0]!.outcome, "duplicate");
					assert.equal(body2.results[0]!.existingFilePath, "topo-1.md");
				} finally {
					extraction.importNotes = origImportNotes;
				}

				// 2) Live canonical Sky vector over-fetch past ghost vectors + alias resolution & max-score dedup
				graphStore.appendNode({
					id: "n_live_canon",
					name: "Canonical Live Star",
					statement: "Live proposition.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: "c_1", messageId: "m1" }],
				});
				graphStore.recordNodeAlias?.("n_stale_alias", "n_live_canon", "2026-01-01T00:00:01.000Z");

				// Seed 6 ghost vectors (not in graph_node_lines) + lower-scoring live vector + higher-scoring alias vector
				vectorStore.setActiveModelMeta("mock:embed", 4);
				for (let i = 1; i <= 6; i++) {
					vectorStore.upsertEntityVectors("sky_node", `n_ghost_${i}`, null, "mock:embed", [
						{ chunkIndex: 0, contentSha256: `g_${i}`, vector: [1, 0, 0, 0] },
					]);
				}
				vectorStore.upsertEntityVectors("sky_node", "n_stale_alias", null, "mock:embed", [
					{ chunkIndex: 0, contentSha256: "alias_sha", vector: [0.95, 0.31225, 0, 0] },
				]);
				vectorStore.upsertEntityVectors("sky_node", "n_live_canon", null, "mock:embed", [
					{ chunkIndex: 0, contentSha256: "live_sha", vector: [0.80, 0.60, 0, 0] },
				]);

				const liveHits = searchLiveCanonicalSkyVectors("mock:embed", 4, [1, 0, 0, 0], {
					minScore: 0.35,
					limit: 5,
					overFetchLimit: 20,
				});
				assert.equal(liveHits.length, 1, "ghost vectors filtered and alias deduplicated onto canonical star");
				assert.equal(liveHits[0]!.nodeId, "n_live_canon");
				assert.ok(liveHits[0]!.score > 0.90, `expected max score preserved from alias hit, got ${liveHits[0]!.score}`);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
