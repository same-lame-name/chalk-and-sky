import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb, withDb } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { vectorStore } from "../src/store/vectors.ts";
import { createEnquiryService, EnquiryValidationError } from "../src/server/enquiry.ts";
import { GET as enquiryGET } from "../app/api/enquiry/route.ts";
import { compactReferenceMarkers, expandEnquiryQueries } from "../src/core/sky-enquiry.ts";
import { CORE_TOOL_PHRASES } from "../src/core/classroom-phrases.ts";
import { CORE_LOOKUP_TOOL_NAMES } from "../src/core/teacher-activity.ts";
import { toolActivityLabel } from "../src/core/pending.ts";
import { KEYBOARD_ACTIONS } from "../src/core/keyboard.ts";
import { mergeNodeTraces } from "../src/core/graph-merge.ts";
import {
	createPluginModeTools,
	createProberTools,
	createTeacherTools,
} from "../src/agent/tools.ts";
import { practiceTools } from "../src/agent/tools/practice.ts";
import { CONVERSATION_TOOL_NAMES, composeInstructions } from "../src/agent/teacher-agent.ts";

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

describe("WS-4 Gate 5: Sky Tool Registration, Alias Resolution, Prompt-Cache Stability & Keyboard", () => {
	it("registers sky_search and sky_inspect across Prober, Teacher, Practice, PluginMode and all 9 wiring surfaces", () => {
		const base = {
			chatId: "c1",
			chatStore,
			jobStore: {} as never,
			spawn: () => {},
			graphStore,
		};
		const prober = createProberTools({ ...base, deliver: () => {} });
		const teacher = createTeacherTools(base);
		const pluginMode = createPluginModeTools(base);
		const practice = practiceTools({
			chatId: "c1",
			chatStore,
			graphNodes: () => [],
			graph: { chatStore, graphStore },
		});

		for (const [label, reg] of [
			["Prober", prober],
			["Teacher", teacher],
			["Practice", practice],
			["PluginMode", pluginMode],
		] as const) {
			assert.ok("sky_search" in reg, `${label} missing sky_search`);
			assert.ok("sky_inspect" in reg, `${label} missing sky_inspect`);
			assert.equal("list_sessions" in reg, false, `${label} should retire foreground list_sessions`);
			assert.equal("list_propositions" in reg, false, `${label} should retire foreground list_propositions`);
		}

		assert.ok((CONVERSATION_TOOL_NAMES as readonly string[]).includes("sky_search"));
		assert.ok((CONVERSATION_TOOL_NAMES as readonly string[]).includes("sky_inspect"));
		assert.ok("sky_search" in CORE_TOOL_PHRASES);
		assert.ok("sky_inspect" in CORE_TOOL_PHRASES);
		assert.equal(CORE_LOOKUP_TOOL_NAMES.has("sky_search"), true);
		assert.equal(CORE_LOOKUP_TOOL_NAMES.has("sky_inspect"), true);
		assert.match(toolActivityLabel("sky_search"), /Sky/);
		assert.match(toolActivityLabel("sky_inspect"), /Sky/);

		// Prompt-cache byte-identity across turns
		const t1 = composeInstructions("teacher");
		const t2 = composeInstructions("teacher");
		assert.equal(t1, t2);
		assert.match(t1, /sky_search/);

		// Distinct keyboard actions: global-search (mod+k) vs sessions-search
		const globalSearch = KEYBOARD_ACTIONS.find((a) => a.id === "global-search");
		const sessionsSearch = KEYBOARD_ACTIONS.find((a) => a.id === "sessions-search");
		assert.ok(globalSearch && globalSearch.binding === "mod+k");
		assert.ok(sessionsSearch, "sessions-search preserved as distinct action");
	});

	it("sky_inspect resolves merged graph_node_aliases and honors includeStatements (Prober vs Teacher)", async () => {
		const dir = makeTempDir("lh-ws4-tools-");
		try {
			await withDataDirAsync(dir, async () => {
				const chat = chatStore.createChat("Spectral Theory");
				graphStore.appendNode({
					id: "n_survive",
					name: "Spectral Theorem",
					statement: "Every real symmetric matrix has an orthonormal eigenbasis.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: chat.id, messageId: "m1" }],
				});
				graphStore.appendNode({
					id: "n_merged",
					name: "Symmetric Diagonalization",
					statement: "Symmetric matrices diagonalize orthogonally.",
					aliases: [],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: chat.id, messageId: "m2" }],
				});
				mergeNodeTraces(graphStore, "n_merged", "n_survive");

				const teacherTools = createTeacherTools({
					chatId: chat.id,
					chatStore,
					jobStore: {} as never,
					spawn: () => {},
					graphStore,
				});
				const proberTools = createProberTools({
					chatId: chat.id,
					chatStore,
					jobStore: {} as never,
					spawn: () => {},
					deliver: () => {},
					graphStore,
				});

				// Teacher sky_inspect resolves old merged ID -> n_survive AND includes statement
				const tRes = await teacherTools.sky_inspect!.execute("tc1", { nodeIds: ["n_merged"] }, undefined);
				const tText = tRes.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.match(tText, /Spectral Theorem/);
				assert.match(tText, /resolved from n_merged/);
				assert.match(tText, /orthonormal eigenbasis/);

				// Prober sky_search omits full statements (preserves no-prose rule)
				const pRes = await proberTools.sky_search!.execute("tc2", { query: "Spectral" }, undefined);
				const pText = pRes.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.match(pText, /Spectral Theorem/);
				assert.match(pText, /of 1 total idea in Sky/);
				assert.doesNotMatch(pText, /orthonormal eigenbasis/);

				// With getEvidenceSummaries wired, unpracticed stars explicitly report exposure-only mastery
				const teacherWithEvidence = createTeacherTools({
					chatId: chat.id,
					chatStore,
					jobStore: {} as never,
					spawn: () => {},
					graphStore,
					getEvidenceSummaries: () => new Map(),
				});
				const evRes = await teacherWithEvidence.sky_search!.execute("tc3", { query: "Spectral" }, undefined);
				const evText = evRes.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.match(evText, /mastery: exposure only \(not yet practiced cold or checked in a lesson\)/);

				// Empty Sky short-circuits BEFORE hitting enquiry.enquire()
				let enquiryCalls = 0;
				const emptyTools = createTeacherTools({
					chatId: chat.id,
					chatStore,
					jobStore: {} as never,
					spawn: () => {},
					graphStore: {
						...graphStore,
						readNodes: () => [],
						readChains: () => [],
						readSources: () => [],
					} as typeof graphStore,
					enquiry: {
						enquire: async () => {
							enquiryCalls++;
							return { hits: [], semanticUsed: false };
						},
					} as never,
				});
				const emptyRes = await emptyTools.sky_search!.execute("tc4", { query: "anything" }, undefined);
				const emptyText = emptyRes.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.equal(enquiryCalls, 0, "empty Sky must short-circuit before calling enquiry");
				assert.match(emptyText, /Sky is empty \(0 ideas charted yet\)/);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("WS-4 Gate 5: Unified Enquiry Service, Scope Guards, Parent Aggregation & Side-Note Delta FTS5", () => {
	it("enforces 400 (>50 scope IDs) and 404 (unknown IDs) BEFORE calling embeddings, never bumps updated_at, and finds Sky + Chat + Side-Note hits", async () => {
		const dir = makeTempDir("lh-ws4-enquiry-");
		try {
			await withDataDirAsync(dir, async () => {
				const chat = chatStore.createChat("Calculus Notes");
				const originalUpdatedAt = chatStore.getChatMeta!(chat.id)!.updatedAt;

				chatStore.saveMessages(chat.id, [
					{
						id: "m_user_1",
						role: "user",
						content: [{ type: "text", text: "Explain the Fundamental Theorem of Calculus [sky:n_ftc] clearly." }],
						timestamp: Date.now(),
					} as never,
				]);
				const afterSaveUpdatedAt = chatStore.getChatMeta!(chat.id)!.updatedAt;

				// Incremental side-chat persistence + FTS5 delta test
				chatStore.updateSideChats(chat.id, () => [
					{
						id: "st_calc",
						open: true,
						createdAt: "2026-01-01T00:00:00.000Z",
						anchor: { messageId: "m_user_1", partId: "m_user_1-t0", blockIndex: 0, blockText: "FTC" },
						messages: [
							{
								id: "sm_1",
								role: "user",
								text: "Does continuity guarantee a Riemann antiderivative?",
								at: "2026-01-01T00:00:01.000Z",
							},
						],
					},
				]);
				// Second incremental append to the same thread
				chatStore.updateSideChats(chat.id, (threads) =>
					threads.map((t) => ({
						...t,
						messages: [
							...t.messages,
							{
								id: "sm_2",
								role: "assistant",
								text: "Yes: continuity of f implies the Fundamental accumulation function is differentiable.",
								at: "2026-01-01T00:00:02.000Z",
							},
						],
					})),
				);

				graphStore.appendNode({
					id: "n_ftc",
					name: "Fundamental Theorem of Calculus",
					statement: "Differentiation and integration are inverse operations [chat:c_0#m_0].",
					aliases: ["FTC"],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: chat.id, messageId: "m_user_1" }],
				});

				// Seed Sky node vector to verify hybrid semantic embedding fires after 400/404 validation
				// (P-36 removed the dead chat_message vector branch; chat search uses Porter FTS5).
				vectorStore.upsertEntityVectors("sky_node", "n_ftc", null, "mock:embed", [
					{ chunkIndex: 0, contentSha256: "s0", vector: [1, 0, 0, 0] },
				]);

				let embedCalls = 0;
				const svc = createEnquiryService({
					embedQuery: async () => {
						embedCalls++;
						return { modelId: "mock:embed", dims: 4, vector: new Float32Array([1, 0, 0, 0]) };
					},
				});

				// 1. >50 chatIds -> 400 BEFORE calling embeddings!
				const tooMany = Array.from({ length: 51 }, (_, i) => `chat_${i}`);
				await assert.rejects(
					svc.enquire({ query: "Fundamental", targets: ["chat"], scope: { chatIds: tooMany } }),
					(err: unknown) => err instanceof EnquiryValidationError && err.status === 400,
				);
				assert.equal(embedCalls, 0, "400 scope check must run before embedQuery");

				// 2. Unknown chatId -> 404 BEFORE calling embeddings!
				await assert.rejects(
					svc.enquire({ query: "Fundamental", targets: ["chat"], scope: { chatIds: ["chat_nonexistent"] } }),
					(err: unknown) => err instanceof EnquiryValidationError && err.status === 404,
				);
				assert.equal(embedCalls, 0, "404 existence check must run before embedQuery");

				// 3. Cross-app query returns Sky, Chat (deduped parent across 2 chunks!), and Side Note hits
				const res = await svc.enquire({
					query: "Fundamental",
					targets: ["sky", "chat", "side_note"],
					limit: 10,
				});
				assert.equal(embedCalls, 1);
				const byTarget = new Map<string, typeof res.hits[number][]>();
				for (const h of res.hits) {
					const list = byTarget.get(h.target) ?? [];
					list.push(h);
					byTarget.set(h.target, list);
				}
				assert.equal(byTarget.get("sky")?.length, 1);
				assert.equal(byTarget.get("sky")![0]!.href, "/knowledge?focus=n_ftc");
				assert.doesNotMatch(byTarget.get("sky")![0]!.snippet, /\[chat:/, "reference markers compacted in Sky snippet");

				assert.equal(byTarget.get("chat")?.length, 1, "parent MAX(score) deduplicates multi-chunk message");
				assert.equal(byTarget.get("chat")![0]!.href, `/chat/${chat.id}#message-m_user_1`);
				assert.doesNotMatch(byTarget.get("chat")![0]!.snippet, /\[sky:/, "reference markers compacted in Chat snippet");

				assert.equal(byTarget.get("side_note")?.length, 1);
				assert.equal(
					byTarget.get("side_note")![0]!.href,
					`/chat/${chat.id}?sideThread=st_calc#message-m_user_1`,
				);

				// 4. Route GET /api/enquiry also enforces 400/404 and succeeds cleanly
				const badRes = await enquiryGET(new Request("http://localhost/api/enquiry?q=test&chatIds=missing_chat"));
				assert.equal(badRes.status, 404);
				const okRes = await enquiryGET(new Request("http://localhost/api/enquiry?q=Fundamental&targets=sky,chat,side_note&semantic=0"));
				assert.equal(okRes.status, 200);
				const okBody = (await okRes.json()) as { hits: unknown[] };
				assert.equal(okBody.hits.length, 3);

				// 5. Read purity: chats.updated_at was NEVER bumped by enquiry!
				assert.equal(chatStore.getChatMeta!(chat.id)!.updatedAt, afterSaveUpdatedAt);
				assert.ok(originalUpdatedAt.length > 0);

				// Verify incremental delete of side thread cleans up side_chat_messages_fts
				chatStore.updateSideChats(chat.id, () => []);
				withDb((db) => {
					const n = (
						db.prepare(`SELECT COUNT(*) AS n FROM side_chat_messages_fts WHERE chat_id = ?`).get(chat.id) as { n: number }
					).n;
					assert.equal(n, 0, "deleting thread removes its FTS5 rows");
				}, dir);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("compactReferenceMarkers strips bracketed markers while preserving code blocks, inline code, and URLs", () => {
		const raw = [
			"See [sky:n_1] and [sky:n_2, chat:c_1#m_3] for details.",
			"Keep inline `[sky:n_code]` and https://example.com/[sky:url] untouched.",
			"```ts",
			"const tag = '[sky:n_fenced]';",
			"```",
		].join("\n");
		const compacted = compactReferenceMarkers(raw);
		assert.doesNotMatch(compacted, /\[sky:n_1\]/);
		assert.doesNotMatch(compacted, /\[sky:n_2/);
		assert.match(compacted, /`\[sky:n_code\]`/);
		assert.match(compacted, /https:\/\/example\.com\/\[sky:url\]/);
		assert.match(compacted, /const tag = '\[sky:n_fenced\]';/);

		assert.deepEqual(expandEnquiryQueries("eigenvalues vs singular values", 3), [
			"eigenvalues vs singular values",
			"eigenvalues",
			"singular values",
		]);
	});
});
