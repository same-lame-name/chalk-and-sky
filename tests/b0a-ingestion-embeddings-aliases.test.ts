import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { vectorStore } from "../src/store/vectors.ts";
import { extractSideMessagePlainText } from "../src/store/sqlite/chat-codec.ts";
import { chunkDocument } from "../src/core/chunker.ts";
import { EMBEDDING_MODEL_CATALOG, supportsCustomEmbeddingDims } from "../src/core/embeddings.ts";
import { scrubIndexableText } from "../src/core/remark-citations.ts";
import { documentIngestion } from "../src/server/document-ingestion.ts";
import { createEmbeddingService, normalizeOllamaLocalBaseUrl } from "../src/server/embeddings.ts";
import { skyTools } from "../src/agent/tools/graph.ts";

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

async function makeMinimalDocxBytes(paragraphText: string): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file(
		"[Content_Types].xml",
		`<?xml version="1.0" encoding="UTF-8"?>
		<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
			<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
			<Default Extension="xml" ContentType="application/xml"/>
			<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
		</Types>`,
	);
	zip.file(
		"_rels/.rels",
		`<?xml version="1.0" encoding="UTF-8"?>
		<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
			<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
		</Relationships>`,
	);
	zip.file(
		"word/document.xml",
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
		<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
			<w:body><w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p></w:body>
		</w:document>`,
	);
	return zip.generateAsync({ type: "uint8array" });
}

describe("B-0A: DOCX single-ZIP pass, Chunker punctuation, Embeddings catalog/dims/Ollama, Vector cache, LIKE & sky_inspect", () => {
	it("parses DOCX ZIP archive strictly once inside documentIngestion", async () => {
		const docxBytes = await makeMinimalDocxBytes("Cauchy-Schwarz inequality proof outline.");
		let loadCalls = 0;
		const origLoadAsync = JSZip.loadAsync.bind(JSZip);
		(JSZip as unknown as { loadAsync: typeof JSZip.loadAsync }).loadAsync = ((...args: Parameters<typeof JSZip.loadAsync>) => {
			loadCalls++;
			return origLoadAsync(...args);
		}) as typeof JSZip.loadAsync;
		try {
			const res = await documentIngestion.ingestBytes({ name: "notes.docx", bytes: docxBytes });
			assert.equal(res.format, "docx");
			assert.match(res.markdown, /Cauchy-Schwarz/);
			// 1 call in document-ingestion.ts validation + 1 call inside mammoth.convertToHtml = 2 total (never 3!)
			assert.equal(loadCalls, 2, "DOCX validation must NOT parse the ZIP archive twice before mammoth");
		} finally {
			(JSZip as unknown as { loadAsync: typeof JSZip.loadAsync }).loadAsync = origLoadAsync;
		}
	});

	it("chunkDocument preserves trailing '.' and ',' punctuation when splitting long prose", () => {
		const sentences = Array.from(
			{ length: 12 },
			(_, i) => `Sentence number ${i + 1} states an important invariant about finite-dimensional vector spaces.`,
		).join(" ");
		const chunks = chunkDocument(sentences, { maxTokens: 45, overlapRatio: 0, contentType: "plain" });
		assert.ok(chunks.length >= 2, "must split into multiple chunks");
		for (const chunk of chunks) {
			assert.ok(
				chunk.text.endsWith("."),
				`expected chunk to preserve trailing period, got: ${JSON.stringify(chunk.text)}`,
			);
		}

		const clauses = Array.from({ length: 14 }, (_, i) => `clause item ${i + 1} with extra detail`).join(", ");
		const clauseChunks = chunkDocument(clauses, { maxTokens: 36, overlapRatio: 0, contentType: "plain" });
		assert.ok(clauseChunks.length >= 2);
		assert.ok(
			clauseChunks[0]!.text.endsWith(","),
			`expected first clause chunk to preserve trailing comma, got: ${JSON.stringify(clauseChunks[0]!.text)}`,
		);
	});

	it("removes deprecated google:text-embedding-004, gates dimensions on supportsCustomDims, normalizes Ollama /v1, and skips 768d on 0-node rebuild", async () => {
		assert.equal(
			EMBEDDING_MODEL_CATALOG.some((e) => e.id === "google:text-embedding-004"),
			false,
			"deprecated google:text-embedding-004 removed",
		);
		assert.equal(supportsCustomEmbeddingDims("openai", "text-embedding-3-small"), true);
		assert.equal(supportsCustomEmbeddingDims("google", "gemini-embedding-001"), true);
		assert.equal(supportsCustomEmbeddingDims("openai", "text-embedding-ada-002"), false);
		assert.equal(supportsCustomEmbeddingDims("openrouter", "openai/text-embedding-3-small"), false);
		assert.equal(normalizeOllamaLocalBaseUrl("http://127.0.0.1:11434"), "http://127.0.0.1:11434/v1");
		assert.equal(normalizeOllamaLocalBaseUrl("http://127.0.0.1:11434/v1/"), "http://127.0.0.1:11434/v1");

		const sentPayloads: Array<Record<string, unknown>> = [];
		const nonMatryoshkaSvc = createEmbeddingService({
			readSettings: () => ({
				version: 1,
				embeddings: { enabled: true, provider: "openai", model: "text-embedding-ada-002" },
			}),
			getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-test" : undefined),
			fetch: async (_url, init) => {
				sentPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
				return Response.json({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] });
			},
		});
		await nonMatryoshkaSvc.embedQuery("hello");
		assert.equal("dimensions" in sentPayloads[0]!, false, "non-Matryoshka OpenAI model must NOT send dimensions");

		const dir = makeTempDir("lh-b0a-ollama-");
		try {
			await withDataDirAsync(dir, async () => {
				const unreachableOllama = createEmbeddingService({
					readSettings: () => ({
						version: 1,
						embeddings: { enabled: true, provider: "ollama_local", baseUrl: "http://127.0.0.1:11434" },
					}),
					localFetch: async () => {
						throw new Error("ECONNREFUSED");
					},
				});
				const st = await unreachableOllama.getEmbeddingStatusAsync();
				assert.equal(st.available, false);
				assert.match(st.reason ?? "", /Ollama server unreachable/);

				// 0-node rebuild on ollama_local must NOT stamp active_dims = 768
				const rebuilt = await unreachableOllama.rebuildAllEmbeddings();
				assert.equal(rebuilt.dims, null);
				assert.equal(vectorStore.getStats().activeDims, null);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("deleteChat clears __lhVectorScanCache, LIKE fallback filters role & escapes wildcards, side-note scrubbing reuses scrubIndexableText, and sky_inspect emits bare tokens", async () => {
		const dir = makeTempDir("lh-b0a-store-");
		try {
			await withDataDirAsync(dir, async () => {
				const chat = chatStore.createChat("Algebra");
				chatStore.saveMessages(chat.id, [
					{
						id: "m_u1",
						role: "user",
						content: [{ type: "text", text: "What is 100% accuracy_score in practice?" }],
						timestamp: 1000,
					} as never,
					{
						id: "m_u2",
						role: "assistant",
						content: [{ type: "text", text: "Plain text without wildcards." }],
						timestamp: 1001,
					} as never,
					{
						id: "m_tr",
						role: "toolResult",
						toolCallId: "tc1",
						toolName: "quiz",
						isError: false,
						content: [{ type: "text", text: "100% accuracy_score secret tool json" }],
						details: { questionText: "100% accuracy_score hidden in toolResult" },
						timestamp: 1002,
					} as never,
				]);

				// Edge punctuation query containing `%` and `_` triggers FTS fallback or safe LIKE:
				// force LIKE path via unmatched quote + `%` wildcard
				const likeHits = chatStore.searchMessages!(chat.id, '100% "unclosed');
				assert.equal(likeHits.some((h) => h.messageId === "m_tr"), false, "LIKE fallback excludes toolResult rows");

				const purePercent = chatStore.searchMessages!(chat.id, "%");
				assert.equal(
					purePercent.some((h) => h.messageId === "m_u2"),
					false,
					"escaped `%` wildcard must NOT match unrelated message m_u2",
				);

				// Side-message plain-text extraction uses canonical scrubIndexableText
				const sideScrubbed = extractSideMessagePlainText({
					text: "See [sky:n_1] and [Tutor quote](lh-citation://v1/c/m?text=secret) plus [tool call foo]",
				});
				assert.equal(sideScrubbed, scrubIndexableText("See [sky:n_1] and [Tutor quote](lh-citation://v1/c/m?text=secret) plus [tool call foo]").trim());
				assert.doesNotMatch(sideScrubbed, /lh-citation:\/\/|\[sky:n_1\]|\[tool call/);

				// Vector scan cache invalidation on deleteChat
				vectorStore.upsertEntityVectors("chat_message", "m_u1", chat.id, "mock:embed", [
					{ chunkIndex: 0, contentSha256: "v1", vector: [1, 0, 0, 0] },
				]);
				const beforeDelete = vectorStore.searchVectors("chat_message", "mock:embed", 4, [1, 0, 0, 0]);
				assert.equal(beforeDelete.length, 1, "populates __lhVectorScanCache");
				assert.equal(chatStore.deleteChat(chat.id), true);
				const afterDelete = vectorStore.searchVectors("chat_message", "mock:embed", 4, [1, 0, 0, 0]);
				assert.equal(afterDelete.length, 0, "deleteChat must invalidate __lhVectorScanCache immediately");

				// sky_inspect emits bare [sky:<id>] and [chat:<id>#<msgId>] outside backticks
				const c2 = chatStore.createChat("Linear Spaces");
				graphStore.appendNode({
					id: "n_p1",
					name: "Basis",
					statement: "A linearly independent spanning set.",
					aliases: [],
					createdAt: "2026-01-01T00:00:00.000Z",
					provenance: [{ chatId: c2.id, messageId: "m_basis" }],
				});
				graphStore.appendNode({
					id: "n_c1",
					name: "Dimension",
					statement: "Cardinality of any basis.",
					aliases: [],
					createdAt: "2026-01-01T00:00:01.000Z",
					provenance: [{ chatId: c2.id, messageId: "m_dim" }],
				});
				graphStore.appendChain({
					id: "arg_bd",
					premises: ["n_p1"],
					conclusion: "n_c1",
					createdAt: "2026-01-01T00:00:02.000Z",
					provenance: [{ chatId: c2.id, messageId: "" }],
				});

				const tools = skyTools({ chatStore, graphStore }, { includeStatements: true });
				const inspected = await tools.sky_inspect!.execute("tc_ins", { nodeIds: ["n_c1"] }, undefined);
				const text = inspected.content.map((c) => (c.type === "text" ? c.text : "")).join("");
				assert.match(text, /### Dimension \(\[sky:n_c1\]\)/);
				assert.match(text, /Basis \(\[sky:n_p1\]\)/);
				assert.match(text, new RegExp(`\\[chat:${c2.id}#m_dim\\]`));
				assert.doesNotMatch(text, /`\[sky:/);
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
