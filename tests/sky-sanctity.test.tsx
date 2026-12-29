import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

// Isolate data/auth BEFORE importing config.ts or stores so tests never touch brainworkbench/data/.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sky-sanctity-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { PATHS } = await import("../config.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { createEmbeddingService } = await import("../src/server/embeddings.ts");
const { findSimilarGraphNodes } = await import("../src/server/graph.ts");
const { GET: graphNodeGET } = await import("../app/api/graph/nodes/[id]/route.ts");
const { prepareAuditorReview } = await import("../src/agent/tools/graph.ts");

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
if (!dom.window.getComputedStyle) {
	dom.window.getComputedStyle = (() => ({
		getPropertyValue: () => "",
		marginLeft: "0px",
		marginRight: "0px",
		marginTop: "0px",
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
		overflowY: "auto",
		overflowX: "auto",
	})) as unknown as typeof dom.window.getComputedStyle;
}
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	getComputedStyle: dom.window.getComputedStyle,
	MutationObserver: class {
		observe() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	},
	HTMLElement: dom.window.HTMLElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { SkyMergeDialog } = await import("../components/sky/sky-merge-dialog.tsx");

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

describe("Sky Sanctity: Auditor hint semantics, bounded post-merge flush & UI semantic duplicates", () => {
	it("Auditor find_candidates invokes semanticHintSearch for hinted queries, preserves pagination without re-embedding, and degrades gracefully on failure", async () => {
		const dir = makeTempDir("lh-sanctity-auditor-");
		try {
			await withDataDirAsync(dir, async () => {
				// Seed 6 existing Sky stars with zero lexical overlap with the proposed finding
				for (let i = 1; i <= 6; i++) {
					graphStore.appendNode({
						id: `n_exist_${i}`,
						name: `Canonical Idea ${i}`,
						statement: `Established mathematical principle number ${i}.`,
						aliases: [],
						createdAt: `2026-01-01T00:00:0${i}.000Z`,
						provenance: [{ chatId: "c_seed", messageId: `m_${i}` }],
					});
				}

				const hintCalls: Array<ReadonlyArray<{ id: string; aliases: readonly string[] }>> = [];
				let shouldThrow = false;
				const review = prepareAuditorReview(
					{ chatStore, graphStore },
					[
						{
							id: "p_new",
							name: "Order-dependent matrix product",
							statement: "Swapping factors alters the composite transformation.",
							aliases: [],
						},
					],
					{
						semanticHintSearch: async (queries) => {
							hintCalls.push(queries.map((q) => ({ id: q.id, aliases: q.aliases })));
							if (shouldThrow) throw new Error("transient embedding 503");
							return new Map([
								[
									"p_new",
									[
										{ nodeId: "n_exist_6", score: 0.94 },
										{ nodeId: "n_exist_5", score: 0.91 },
										{ nodeId: "n_exist_4", score: 0.88 },
										{ nodeId: "n_exist_3", score: 0.85 },
										{ nodeId: "n_exist_2", score: 0.82 },
										{ nodeId: "n_exist_1", score: 0.79 },
									],
								],
							]);
						},
					},
				);

				// Initial page has 0 lexical hits and no initial semanticHitsByPropId
				assert.deepEqual(review.initialCandidates.matches[0]!.candidateIds, []);

				// Follow-up find_candidates WITH hints runs semanticHintSearch and surfaces all 6 semantic matches across 2 pages!
				const page1Res = await review.tools.find_candidates!.execute(
					"tc_hint_1",
					{ propositions: [{ id: "p_new", hints: ["non-commutative composition"] }] },
					undefined,
				);
				const page1 = JSON.parse(page1Res.content.map((c) => (c.type === "text" ? c.text : "")).join("")) as {
					matches: Array<{ propositionId: string; candidateIds: string[]; nextCursor: string | null }>;
				};
				assert.equal(hintCalls.length, 1);
				assert.ok(hintCalls[0]![0]!.aliases.includes("non-commutative composition"));
				assert.deepEqual(page1.matches[0]!.candidateIds, [
					"n_exist_6",
					"n_exist_5",
					"n_exist_4",
					"n_exist_3",
					"n_exist_2",
				]);
				assert.ok(page1.matches[0]!.nextCursor, "6 semantic hits paginate cleanly");

				// Cursor continuation returns page 2 (n_exist_1) WITHOUT re-calling semanticHintSearch
				const page2Res = await review.tools.find_candidates!.execute(
					"tc_hint_2",
					{ propositions: [{ id: "p_new", cursor: page1.matches[0]!.nextCursor! }] },
					undefined,
				);
				const page2 = JSON.parse(page2Res.content.map((c) => (c.type === "text" ? c.text : "")).join("")) as {
					matches: Array<{ candidateIds: string[]; nextCursor: string | null }>;
				};
				assert.equal(hintCalls.length, 1, "cursor continuation must not re-embed");
				assert.deepEqual(page2.matches[0]!.candidateIds, ["n_exist_1"]);
				assert.equal(page2.matches[0]!.nextCursor, null);

				// Transient semantic error degrades cleanly to lexical search instead of failing the Auditor tool
				shouldThrow = true;
				const fallbackRes = await review.tools.find_candidates!.execute(
					"tc_hint_3",
					{ propositions: [{ id: "p_new", hints: ["Canonical Idea 3"] }] },
					undefined,
				);
				const fallback = JSON.parse(fallbackRes.content.map((c) => (c.type === "text" ? c.text : "")).join("")) as {
					matches: Array<{ candidateIds: string[] }>;
				};
				assert.ok(fallback.matches[0]!.candidateIds.includes("n_exist_3"), "lexical fallback still finds match");
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("flushSkyNodeEmbeddings indexes newly merged stars before resolving and honors bounded timeoutMs", async () => {
		const dir = makeTempDir("lh-sanctity-flush-");
		try {
			await withDataDirAsync(dir, async () => {
				graphStore.appendNode({
					id: "n_fresh_1",
					name: "Cauchy Sequence",
					statement: "Terms get arbitrarily close to each other eventually.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: "c_1", messageId: "m_1" }],
				});

				// 1. Fast flush completes and makes vector immediately searchable
				const fastSvc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					fetch: async () => Response.json({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] }),
				});
				const flushed = await fastSvc.flushSkyNodeEmbeddings(undefined, { timeoutMs: 2_000 });
				assert.equal(flushed, true);
				const stored = vectorStore.getEntityVector("sky_node", "n_fresh_1");
				assert.ok(stored, "newly merged star vector is immediately readable after flush");
				assert.equal(stored.dims, 4);

				// 2. Stalled provider resolves false promptly at timeoutMs instead of hanging the audit lock
				graphStore.appendNode({
					id: "n_fresh_2",
					name: "Complete Metric Space",
					statement: "Every Cauchy sequence converges within the space.",
					aliases: [],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: "c_1", messageId: "m_2" }],
				});
				let rejectStall!: (err: Error) => void;
				const stalledPromise = new Promise<never>((_resolve, reject) => {
					rejectStall = reject;
				});
				const slowSvc = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
					}),
					getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
					fetch: async () => {
						await stalledPromise;
						return Response.json({ data: [{ index: 0, embedding: [0, 1, 0, 0] }] });
					},
				});
				const t0 = performance.now();
				const timedOut = await slowSvc.flushSkyNodeEmbeddings(undefined, { timeoutMs: 80 });
				const elapsed = performance.now() - t0;
				// Reject and drain the background mock fetch before leaving this temp dir so it never writes to a later test's DB.
				rejectStall(new Error("test cleanup abort"));
				await new Promise((r) => setTimeout(r, 20));
				assert.equal(timedOut, false, "bounded timeout returns false instead of stalling");
				assert.ok(elapsed < 1000, `flush timeout should return promptly, took ${Math.round(elapsed)}ms`);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("GET /api/graph/nodes/[id]?similar=1 returns vector-nearest Sky stars locally, and SkyMergeDialog ranks semantic duplicates first without false unrelated warning", async () => {
		const dir = makeTempDir("lh-sanctity-similar-");
		try {
			await withDataDirAsync(dir, async () => {
				const nodeA = {
					id: "n_eig_a",
					name: "Eigenvalue Scaling",
					statement: "Special vectors keep their direction under a linear map.",
					aliases: [] as string[],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: "c_1", messageId: "m_1" }],
				};
				const nodeB = {
					id: "n_eig_b",
					name: "Characteristic Root Stretch",
					statement: "Invariant axes simply dilate by a fixed scalar factor.",
					aliases: [] as string[],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: "c_2", messageId: "m_2" }],
				};
				const nodeC = {
					id: "n_unrel_c",
					name: "TCP Congestion Window",
					statement: "Network senders throttle packet rates upon loss.",
					aliases: [] as string[],
					createdAt: "2026-01-01T00:00:02.000Z",
					provenance: [{ chatId: "c_3", messageId: "m_3" }],
				};
				graphStore.appendNode(nodeA);
				graphStore.appendNode(nodeB);
				graphStore.appendNode(nodeC);

				vectorStore.upsertEntityVectors("sky_node", "n_eig_a", "c_1", "mock:embed", [
					{ chunkIndex: 0, contentSha256: "a", vector: [1, 0, 0, 0] },
				]);
				vectorStore.upsertEntityVectors("sky_node", "n_eig_b", "c_2", "mock:embed", [
					{ chunkIndex: 0, contentSha256: "b", vector: [0.96, 0.28, 0, 0] },
				]);
				vectorStore.upsertEntityVectors("sky_node", "n_unrel_c", "c_3", "mock:embed", [
					{ chunkIndex: 0, contentSha256: "c", vector: [0, 0, 1, 0] },
				]);
				vectorStore.setActiveModelMeta("mock:embed", 4);

				// Direct server helper
				const sim = findSimilarGraphNodes("n_eig_a");
				assert.equal(sim.length, 1);
				assert.equal(sim[0]!.id, "n_eig_b");
				assert.ok(sim[0]!.score >= 0.95);

				// Route without ?similar=1 preserves legacy shape
				const plainRes = await graphNodeGET(new Request("http://localhost/api/graph/nodes/n_eig_a"), {
					params: Promise.resolve({ id: "n_eig_a" }),
				});
				assert.equal(plainRes.status, 200);
				const plainBody = (await plainRes.json()) as { similar?: unknown };
				assert.equal(plainBody.similar, undefined);

				// Route with ?similar=1 returns semantic near-duplicate
				const simRes = await graphNodeGET(new Request("http://localhost/api/graph/nodes/n_eig_a?similar=1"), {
					params: Promise.resolve({ id: "n_eig_a" }),
				});
				assert.equal(simRes.status, 200);
				const simBody = (await simRes.json()) as { similar: Array<{ id: string; name: string; score: number }> };
				assert.equal(simBody.similar.length, 1);
				assert.equal(simBody.similar[0]!.id, "n_eig_b");

				// SkyMergeDialog ranks semantic similar star first AND suppresses false "Different ideas?" warning for it
				const host = document.createElement("div");
				document.body.appendChild(host);
				const root = createRoot(host);
				const origFetch = globalThis.fetch;
				globalThis.fetch = (async () =>
					Response.json({
						preview: { provenanceLinesMerged: 1, chainsRewritten: 0, chainsDropped: 0 },
					})) as typeof fetch;

				try {
					await act(async () => {
						root.render(
							<InteractionLayersProvider>
								<SkyMergeDialog
									open
									sourceNode={nodeA}
									candidates={[nodeA, nodeC, nodeB]}
									initialTargetId="n_eig_b"
									semanticSimilar={simBody.similar}
									onClose={() => {}}
									onMerged={() => {}}
								/>
							</InteractionLayersProvider>,
						);
						await new Promise((r) => setTimeout(r, 20));
					});
					const options = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')];
					assert.equal(
						options[0]!.dataset.testid,
						"sky-merge-candidate-n_eig_b",
						"semantic similar star ranks first even with zero lexical overlap",
					);
					assert.equal(
						document.body.querySelector('[data-testid="sky-merge-unrelated-warning"]'),
						null,
						"semantic near-duplicate suppresses false Different ideas? warning",
					);

					// Selecting truly unrelated nodeC still shows the Different ideas? warning
					const unrelatedBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="sky-merge-candidate-n_unrel_c"]')!;
					await act(async () => {
						unrelatedBtn.click();
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.ok(
						document.body.querySelector('[data-testid="sky-merge-unrelated-warning"]'),
						"truly unrelated star keeps the safety warning",
					);
				} finally {
					globalThis.fetch = origFetch;
					await act(async () => root.unmount());
					host.remove();
				}
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
