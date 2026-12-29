import React, { act, StrictMode } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

// Isolate LH_DATA_DIR & LH_AUTH_FILE BEFORE importing config.ts / stores so
// module-level constants (SETTINGS_FILE, SOURCE_ORGANIZATION_FILE, AUTH_FILE)
// never touch the repo's data/ directory.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-b0a-sic-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { PATHS, SETTINGS_FILE } = await import("../config.ts");
const { closeWorkbenchDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { sourceOrganizationStore } = await import("../src/store/source-organization.ts");
const { settingsStore } = await import("../src/store/settings.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { createEnquiryService } = await import("../src/server/enquiry.ts");
const {
	probeAppCapabilities,
	probeVisionCapability,
	registerEmbeddingsCapabilityProbe,
} = await import("../src/server/capabilities.ts");
const { INTERNAL_SESSION_MODE_IDS } = await import("../src/core/session-modes.ts");

after(() => {
	closeWorkbenchDb(process.env.LH_DATA_DIR);
	fs.rmSync(suiteTempRoot, { recursive: true, force: true });
});

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { useSkyNotesImport } = await import("../components/sky/use-sky-notes-import.ts");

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

describe("B-0A: Enquiry N+1 / folderIds / Internal Exclusion / Semantic Snippets", () => {
	it("hoists readSources() to a single call, honors folderIds on chat & side_note, excludes internal modes on semanticChat, and populates semantic-only snippets", async () => {
		const dir = makeTempDir("lh-b0a-enq-");
		try {
			await withDataDirAsync(dir, async () => {
				const chatA = chatStore.createChat("Topology Notebook Chat");
				const chatB = chatStore.createChat("Unrelated Chat");
				INTERNAL_SESSION_MODE_IDS.add("internal-test-mode");
				const chatInternal = chatStore.createChat("Hidden Internal Chat", "internal-test-mode");

				try {
					chatStore.saveMessages(chatA.id, [
						{
							id: "m_topo_1",
							role: "user",
							content: [{ type: "text", text: "Compact Hausdorff spaces are normal." }],
							timestamp: 1000,
						} as never,
						{
							id: "m_sem_only",
							role: "assistant",
							content: [{ type: "text", text: "A closed subspace of a compact space remains compact." }],
							timestamp: 1001,
						} as never,
					]);
					chatStore.saveMessages(chatB.id, [
						{
							id: "m_other_1",
							role: "user",
							content: [{ type: "text", text: "Compact Hausdorff spaces appear here too." }],
							timestamp: 1002,
						} as never,
					]);
					chatStore.saveMessages(chatInternal.id, [
						{
							id: "m_int_1",
							role: "assistant",
							content: [{ type: "text", text: "Internal architect transcript message." }],
							timestamp: 1003,
						} as never,
					]);

					chatStore.updateSideChats(chatA.id, () => [
						{
							id: "st_a",
							open: true,
							createdAt: "2026-01-01T00:00:00.000Z",
							anchor: { messageId: "m_topo_1", partId: "m_topo_1-t0", blockIndex: 0, blockText: "Hausdorff" },
							messages: [{ id: "sm_a", role: "user", text: "Hausdorff separation side note", at: "2026-01-01T00:00:01.000Z" }],
						},
					]);
					chatStore.updateSideChats(chatB.id, () => [
						{
							id: "st_b",
							open: true,
							createdAt: "2026-01-01T00:00:00.000Z",
							anchor: { messageId: "m_other_1", partId: "m_other_1-t0", blockIndex: 0, blockText: "Hausdorff" },
							messages: [{ id: "sm_b", role: "user", text: "Hausdorff separation outside folder", at: "2026-01-01T00:00:01.000Z" }],
						},
					]);

					sourceOrganizationStore.write({
						version: 1,
						folders: [
							{ id: "fld_parent", name: "Math", parentId: null, createdAt: "2026-01-01T00:00:00.000Z" },
							{ id: "fld_child", name: "Topology", parentId: "fld_parent", createdAt: "2026-01-01T00:00:01.000Z" },
							{ id: "fld_empty", name: "Empty", parentId: null, createdAt: "2026-01-01T00:00:02.000Z" },
						],
						placements: {
							[chatA.id]: { folderId: "fld_child" },
						},
					});

					for (let i = 0; i < 4; i++) {
						graphStore.appendNode({
							id: `n_h_${i}`,
							name: `Hausdorff Property ${i}`,
							statement: `Compact Hausdorff theorem ${i}.`,
							aliases: [],
							createdAt: `2026-01-01T00:00:0${i}.000Z`,
							provenance: [{ chatId: chatA.id, messageId: "m_topo_1" }],
						});
					}

					vectorStore.upsertEntityVectors("chat_message", "m_sem_only", chatA.id, "mock:embed", [
						{ chunkIndex: 0, contentSha256: "sem1", vector: [1, 0, 0, 0] },
					]);
					vectorStore.upsertEntityVectors("chat_message", "m_int_1", chatInternal.id, "mock:embed", [
						{ chunkIndex: 0, contentSha256: "int1", vector: [1, 0, 0, 0] },
					]);

					// Spy on graphStore.readSources() to verify N+1 is eliminated (strictly 1 call per enquire!)
					let readSourcesCount = 0;
					const origReadSources = graphStore.readSources.bind(graphStore);
					graphStore.readSources = () => {
						readSourcesCount++;
						return origReadSources();
					};
					try {
						const svc = createEnquiryService({
							embedQuery: async () => ({
								modelId: "mock:embed",
								dims: 4,
								vector: new Float32Array([1, 0, 0, 0]),
							}),
						});

						// 1. Single readSources() call across 4 Sky hits + parent folderIds scopes chat & side_note via descendants!
						const scopedRes = await svc.enquire({
							query: "Hausdorff",
							targets: ["sky", "chat", "side_note"],
							scope: { folderIds: ["fld_parent"] },
							limit: 20,
							useSemantic: false,
						});
						assert.equal(readSourcesCount, 1, "readSources() must be called at most once per enquire()");
						const chatHits = scopedRes.hits.filter((h) => h.target === "chat");
						const sideHits = scopedRes.hits.filter((h) => h.target === "side_note");
						assert.equal(chatHits.length, 1);
						assert.equal(chatHits[0]!.chatId, chatA.id, "folderIds excludes chatB outside folder subtree");
						assert.equal(sideHits.length, 1);
						assert.equal(sideHits[0]!.chatId, chatA.id, "folderIds excludes side notes outside folder subtree");

						// 2. Empty folder returns 0 hits (never falls back to unscoped!)
						const emptyRes = await svc.enquire({
							query: "Hausdorff",
							targets: ["sky", "chat", "side_note"],
							scope: { folderIds: ["fld_empty"] },
							limit: 20,
							useSemantic: false,
						});
						assert.equal(emptyRes.hits.length, 0);

						// 3. Chat enquiry runs strictly on Porter FTS5 (P-36 removed the dead chat_message vector branch)
						// and still excludes INTERNAL_SESSION_MODE_IDS from unscoped chat results.
						const ftsRes = await svc.enquire({
							query: "Internal architect transcript message",
							targets: ["chat"],
							limit: 10,
							useSemantic: true,
						});
						assert.equal(ftsRes.hits.length, 0, "internal session mode excluded from unscoped chat results");
						const lexRes = await svc.enquire({
							query: "closed subspace of a compact space",
							targets: ["chat"],
							limit: 10,
							useSemantic: true,
						});
						assert.equal(lexRes.hits.length, 1);
						assert.equal(lexRes.hits[0]!.chatId, chatA.id);
						assert.equal(lexRes.hits[0]!.messageId, "m_sem_only");
						assert.match(lexRes.hits[0]!.snippet, /closed subspace of a compact space/i);
					} finally {
						graphStore.readSources = origReadSources;
					}
				} finally {
					INTERNAL_SESSION_MODE_IDS.delete("internal-test-mode");
				}
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("B-0A: useSkyNotesImport StrictMode purity, probeSeqRef & pure-duplicate delta suppression", () => {
	it("calls POST /api/graph/import strictly once under React StrictMode on reextractDuplicate and suppresses delta card on pure duplicate batch", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const origFetch = globalThis.fetch;
		const postCalls: Array<{ forceReextract: string | null }> = [];
		let returnDuplicate = true;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.includes("/api/graph/sources")) {
				return Response.json({ organization: { folders: [] } });
			}
			if (url.includes("/api/graph/import")) {
				const form = init?.body as FormData;
				const force = form.get("forceReextract");
				postCalls.push({ forceReextract: typeof force === "string" ? force : null });
				if (returnDuplicate && !force) {
					return Response.json({
						results: [
							{
								requestIndex: 0,
								filePath: "dup.md",
								ok: false,
								outcome: "duplicate",
								error: "Already imported.",
								existingSourceId: "src_1",
								existingFilePath: "dup.md",
							},
						],
					});
				}
				return Response.json({
					results: [
						{
							requestIndex: 0,
							filePath: "dup.md",
							ok: true,
							outcome: "completed",
							stats: { nodes: 2, chains: 1 },
						},
					],
				});
			}
			return Response.json({});
		}) as typeof fetch;

		const latestRef: { current: ReturnType<typeof useSkyNotesImport> | null } = { current: null };
		function Probe() {
			latestRef.current = useSkyNotesImport({ currentNodeIds: [], pipelineRuns: [] });
			return null;
		}

		try {
			await act(async () => {
				root.render(
					<StrictMode>
						<Probe />
					</StrictMode>,
				);
			});
			assert.ok(latestRef.current);
			const getLatest = () => latestRef.current!;
			const file = new File(["# Duplicate notes"], "dup.md", { type: "text/markdown" });

			await act(async () => {
				getLatest().stageFiles([file]);
			});
			await act(async () => {
				getLatest().confirmImport();
				await new Promise((r) => setTimeout(r, 30));
			});

			assert.equal(postCalls.length, 1);
			assert.equal(getLatest().pendingDuplicates.length, 1, "duplicate prompt surfaced");
			assert.equal(getLatest().delta, null, "pure-duplicate batch must NOT emit redundant SkyImportDelta card");

			// Closing staging drawer must not drop in-flight/pending duplicate state
			await act(async () => {
				getLatest().closeStaging();
			});
			assert.equal(getLatest().pendingDuplicates.length, 1);

			// Re-extract under StrictMode must fire strictly ONE POST with forceReextract=1!
			returnDuplicate = false;
			const dupKey = getLatest().pendingDuplicates[0]!.key;
			await act(async () => {
				getLatest().reextractDuplicate(dupKey);
				await new Promise((r) => setTimeout(r, 30));
			});
			assert.equal(postCalls.length, 2, "StrictMode double-invoke must NOT send duplicate POST requests");
			assert.equal(postCalls[1]!.forceReextract, "1");
			assert.equal(getLatest().pendingDuplicates.length, 0);
			const finalDelta = getLatest().delta;
			assert.ok(finalDelta && finalDelta.completedFiles === 1);
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});
});

describe("B-0A: Capabilities globalThis probe & slots.vision precedence", () => {
	it("anchors embeddingsProbe on globalThis and returns vision.available === true when ONLY slots.vision supports images", async () => {
		const dir = makeTempDir("lh-b0a-cap-");
		const prevOpenAI = process.env.OPENAI_API_KEY;
		const prevSym = (globalThis as Record<symbol, unknown>)[Symbol.for("lh.capabilities.embeddingsProbe")];
		try {
			assert.ok(SETTINGS_FILE.startsWith(suiteTempRoot), "settings store must be isolated to temp dir");
			await withDataDirAsync(dir, async () => {
				process.env.OPENAI_API_KEY = "sk-test-vision-capability";
				// Strong/cheap = text-only model, vision = image-capable gpt-4o
				settingsStore.writeSettings({
					version: 1,
					models: {
						strong: { model: { provider: "openai", id: "o3-mini" } },
						cheap: { model: { provider: "openai", id: "o3-mini" } },
						vision: { model: { provider: "openai", id: "gpt-4o" } },
					},
				});

				const vision = probeVisionCapability();
				assert.equal(vision.available, true, "slots.vision image capability makes vision available");
				assert.match(vision.reason, /openai:gpt-4o/);

				// Probe registered via globalThis symbol is picked up by probeAppCapabilities()
				registerEmbeddingsCapabilityProbe(() => ({
					enabled: true,
					available: true,
					provider: "openai",
					model: "openai:text-embedding-3-small",
					dims: 768,
					reason: "globalThis probe active",
					staleCount: 0,
					indexedCounts: { sky_node: 5 },
				}));
				assert.equal(
					typeof (globalThis as Record<symbol, unknown>)[Symbol.for("lh.capabilities.embeddingsProbe")],
					"function",
				);
				const caps = await probeAppCapabilities();
				assert.equal(caps.embeddings.reason, "globalThis probe active");
				assert.equal(caps.vision.available, true);
			});
		} finally {
			if (prevOpenAI === undefined) delete process.env.OPENAI_API_KEY;
			else process.env.OPENAI_API_KEY = prevOpenAI;
			if (prevSym !== undefined) {
				(globalThis as Record<symbol, unknown>)[Symbol.for("lh.capabilities.embeddingsProbe")] = prevSym;
			}
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
