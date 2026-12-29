import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import JSZip from "jszip";
import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

// Isolate data/auth BEFORE dynamically importing config.ts or stores so tests never touch brainworkbench/data/.
const suiteTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-h1-sec-rt-"));
process.env.LH_DATA_DIR = path.join(suiteTempRoot, "data");
process.env.LH_AUTH_FILE = path.join(suiteTempRoot, "auth.json");
fs.mkdirSync(process.env.LH_DATA_DIR, { recursive: true });
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { PATHS } = await import("../config.ts");
const { closeWorkbenchDb, withDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { dehydrateImages, storeBlobBytes } = await import("../src/store/sqlite/blobs.ts");
const { GET: getBlobGET } = await import("../app/api/blobs/[hash]/route.ts");
const { POST: createChatPOST } = await import("../app/api/chats/route.ts");
const { POST: steerChatPOST } = await import("../app/api/chats/[id]/steer/route.ts");
const { evaluateAcpPermission } = await import("../src/agent/antigravity/permissions.ts");
const { AntigravityTurn, LiveAcpSession, MAX_WARM_ACP_SESSIONS } = await import("../src/agent/antigravity/acp-session.ts");
const { isSensitivePath } = await import("../src/agent/tools/fs-shared.ts");
const { withInlineProviderErrorGuard, withThinkingTagNormalizer } = await import("../src/agent/models.ts");
const { classifyProviderError, detectInlineProviderErrorNotice } = await import("../src/core/provider-errors.ts");
const { activeCompactionOf } = await import("../src/core/compaction.ts");
const { deleteSourcesTraces } = await import("../src/core/graph-deletion.ts");
const { titleFromPrompt } = await import("../src/core/contracts/graph.ts");
const { formatBinding } = await import("../src/core/keyboard.ts");
const { randomId } = await import("../src/core/random-id.ts");
const { subscribe } = await import("../src/core/events.ts");
const { createDocumentIngestionService } = await import("../src/server/document-ingestion.ts");
const { createEmbeddingService } = await import("../src/server/embeddings.ts");
const { createEnquiryService } = await import("../src/server/enquiry.ts");
const { customProviderGet, customProviderMutation } = await import("../src/server/custom-provider-http.ts");
const { handleChatRequest } = await import("../src/server/chat-handler.ts");
const { runPiTurn } = await import("../src/server/pi/ui-stream.ts");
const { listJobs, setTurnRunner, discardChatDeliveries } = await import("../src/server/jobs.ts");
const { effectivePromptSegments } = await import("../src/agent/prompt-segments.ts");
const { deleteSources } = await import("../src/server/source-deletion.ts");
const { PluginHostError } = await import("../src/server/plugin-host.ts");

after(() => {
	closeWorkbenchDb(process.env.LH_DATA_DIR);
	fs.rmSync(suiteTempRoot, { recursive: true, force: true });
});

const dummyModel: Model<Api> = {
	id: "mock-model",
	name: "Mock Model",
	api: "openai-completions",
	provider: "custom-proxy",
	baseUrl: ["http:", "", "localhost", "v1"].join("/"),
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 128000,
	maxTokens: 4096,
};

function makeAssistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		api: dummyModel.api,
		provider: dummyModel.provider,
		model: dummyModel.id,
		content: [{ type: "text", text }],
		stopReason: "stop",
		timestamp: Date.now(),
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	};
}

describe("Stage H-1 — P0 Security, Runtime, Core Reliability & Epistemic Prompts", () => {
	it("S1: Antigravity Tier 1 denies bare native 'read' and allows only mcp__learnharness__read", () => {
		const bridged = new Set(["read", "mcp__learnharness__read"]);
		const bare = evaluateAcpPermission({ toolCall: { name: "read" } }, bridged, { mode: "safe_prompt" });
		assert.equal(bare.action, "prompt");
		assert.equal(bare.allowed, false);

		const mcp = evaluateAcpPermission({ toolCall: { name: "mcp__learnharness__read" } }, bridged, { mode: "safe_prompt" });
		assert.equal(mcp.action, "allow");
		assert.equal(mcp.allowed, true);
	});

	it("S2: isSensitivePath blocks plugin credentials.json and atomic temp files while allowing normal plugin data", () => {
		const fakeHome = path.join(suiteTempRoot, "home");
		const fakeAuth = path.join(suiteTempRoot, "auth.json");
		const fakeData = path.join(suiteTempRoot, "data");
		assert.equal(
			isSensitivePath(path.join(fakeData, "core-plugin-data", "arena", "credentials.json"), fakeHome, fakeAuth, fakeData),
			true,
		);
		assert.equal(
			isSensitivePath(path.join(fakeData, "plugins", "custom-p", "data", "credentials.json"), fakeHome, fakeAuth, fakeData),
			true,
		);
		assert.equal(
			isSensitivePath(
				path.join(fakeData, "core-plugin-data", "arena", ".credentials.json-12345678-1234-4123-8123-123456789abc.tmp"),
				fakeHome,
				fakeAuth,
				fakeData,
			),
			true,
		);
		assert.equal(
			isSensitivePath(path.join(fakeData, "core-plugin-data", "arena", "notes.json"), fakeHome, fakeAuth, fakeData),
			false,
		);
	});

	it("S3: /api/blobs/[hash] enforces raster-only inline allowlist + sandbox CSP and dehydrateImages rejects non-raster", async () => {
		const pngBytes = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
			"base64",
		);
		const htmlBytes = Buffer.from("<html><script>alert(1)</script></html>", "utf8");
		const svgBytes = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "utf8");

		const { pngHash, htmlHash, svgHash, svgDehydrated } = withDb((db, dataDir) => {
			const pngHash = storeBlobBytes(db, dataDir, pngBytes, "image/png");
			const htmlHash = storeBlobBytes(db, dataDir, htmlBytes, "text/html");
			const svgHash = storeBlobBytes(db, dataDir, svgBytes, "image/svg+xml");
			const svgDehydrated = dehydrateImages(db, dataDir, {
				type: "image",
				mimeType: "image/svg+xml",
				data: svgBytes.toString("base64"),
			}) as { blobId?: string; data: string };
			return { pngHash, htmlHash, svgHash, svgDehydrated };
		});

		assert.equal(svgDehydrated.blobId, undefined, "non-raster SVG must not be dehydrated to blob store");

		const pngRes = await getBlobGET(new Request(`http://localhost/api/blobs/${pngHash}`), {
			params: Promise.resolve({ hash: pngHash }),
		});
		assert.equal(pngRes.status, 200);
		assert.equal(pngRes.headers.get("content-type"), "image/png");
		assert.equal(pngRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
		assert.equal(pngRes.headers.get("content-disposition"), null);

		for (const badHash of [htmlHash, svgHash]) {
			const res = await getBlobGET(new Request(`http://localhost/api/blobs/${badHash}`), {
				params: Promise.resolve({ hash: badHash }),
			});
			assert.equal(res.status, 200);
			assert.equal(res.headers.get("content-type"), "application/octet-stream");
			assert.equal(res.headers.get("content-disposition"), "attachment");
			assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; sandbox");
		}
	});

	it("S4: document-ingestion enforces streaming ZIP cap, safe EPUB decode/dedupe, maxFileBytes override & dynamic MiB errors", async () => {
		const svc = createDocumentIngestionService();

		// 1) Streaming ZIP ratio bomb rejected cleanly
		const bombZip = new JSZip();
		bombZip.file("word/document.xml", "A".repeat(2 * 1024 * 1024));
		const bombBytes = await bombZip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
		await assert.rejects(
			() => svc.ingestBytes({ name: "bomb.docx", bytes: bombBytes }),
			(err: unknown) => err instanceof PluginHostError && (err.status === 400 || err.status === 413),
		);

		// 2) Malformed EPUB percent-encoding (%ZZ) returns 400
		const badEpub = new JSZip();
		badEpub.file(
			"META-INF/container.xml",
			`<?xml version="1.0"?><container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
		);
		badEpub.file(
			"content.opf",
			`<package><manifest><item id="c1" href="%ZZbad.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`,
		);
		const badEpubBytes = await badEpub.generateAsync({ type: "uint8array" });
		await assert.rejects(
			() => svc.ingestBytes({ name: "bad.epub", bytes: badEpubBytes }),
			(err: unknown) => err instanceof PluginHostError && err.status === 400 && /Malformed path inside EPUB/.test(err.message),
		);

		// 3) Duplicate <itemref> in EPUB spine is deduplicated to 1 chapter
		const dupEpub = new JSZip();
		dupEpub.file(
			"META-INF/container.xml",
			`<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
		);
		dupEpub.file(
			"OEBPS/content.opf",
			`<package><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c1"/><itemref idref="c1"/></spine></package>`,
		);
		dupEpub.file("OEBPS/ch1.xhtml", `<html><body><p>Only once.</p></body></html>`);
		const dupEpubBytes = await dupEpub.generateAsync({ type: "uint8array" });
		const parsedEpub = await svc.ingestBytes({ name: "dup.epub", bytes: dupEpubBytes });
		assert.equal(parsedEpub.markdown.match(/Only once\./g)?.length, 1);

		// 4) maxFileBytes override + dynamic MiB error formatting
		const sampleText = new TextEncoder().encode("Hello world");
		await assert.rejects(
			() => svc.ingestBytes({ name: "tiny.txt", bytes: sampleText, maxFileBytes: 4 }),
			(err: unknown) => err instanceof PluginHostError && err.status === 413,
		);
		await assert.rejects(
			() => svc.ingestBytes({ name: "md-cap.txt", bytes: sampleText, maxMarkdownBytes: 4 }),
			(err: unknown) => err instanceof PluginHostError && err.status === 413 && !err.message.includes("Max 2 MiB"),
		);

		// 5) Embedded base64 data: images are stripped from converted Markdown
		const htmlWithBase64Img = new TextEncoder().encode(
			`<!doctype html><html><body><p>Before image</p><img src="data:image/png;base64,${"A".repeat(4096)}" alt="big" /><p>After image</p></body></html>`,
		);
		const stripped = await svc.ingestBytes({ name: "slide.html", bytes: htmlWithBase64Img });
		assert.equal(stripped.markdown.includes("data:image/"), false, "embedded base64 images must be stripped");
		assert.ok(stripped.markdown.includes("Before image") && stripped.markdown.includes("After image"));

		// 6) ingestUrl rejects application/pdf with 415 guidance
		const pdfUrlSvc = createDocumentIngestionService({
			fetchUrl: async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
				status: 200,
				headers: { "content-type": "application/pdf" },
			}),
		});
		await assert.rejects(
			() => pdfUrlSvc.ingestUrl("https://example.org/paper.pdf"),
			(err: unknown) => err instanceof PluginHostError && err.status === 415 && /Download the PDF/i.test(err.message),
		);
	});

	it("S5: custom embedding provider blocks IMDS 169.254.169.254, rebuild coordinates with indexSkyNodes, upsertEntityVectorsBatch commits atomically & hasVectorsForEntityType works", async () => {
		const imdsUrl = ["http:", "", "169.254.169.254", "latest"].join("/");
		const imdsSvc = createEmbeddingService({
			readSettings: () => ({
				version: 1,
				embeddings: { enabled: true, provider: "custom" },
				customProvider: {
					baseUrl: imdsUrl,
					authMode: "keyless",
					credentialBindingId: "bind-1",
					models: [{ id: "embed-1" }],
				},
			}),
			readCustomAuth: () => ({
				readable: true,
				source: "none",
				key: undefined,
				fileKey: undefined,
				binding: { version: 1, id: "bind-1", baseUrl: imdsUrl, authMode: "keyless" },
			}),
		});
		assert.equal(imdsSvc.resolveEndpoint().endpoint, null, "IMDS custom embedding URL must fail closed");

		assert.equal(vectorStore.hasVectorsForEntityType("sky_node"), false);
		vectorStore.upsertEntityVectorsBatch("sky_node", "mock:m1", [
			{ entityId: "n_b1", scopeId: "c1", chunks: [{ chunkIndex: 0, contentSha256: "s1", vector: [1, 0, 0, 0] }] },
			{ entityId: "n_b2", scopeId: "c1", chunks: [{ chunkIndex: 0, contentSha256: "s2", vector: [0, 1, 0, 0] }] },
		]);
		assert.equal(vectorStore.hasVectorsForEntityType("sky_node"), true);
		assert.equal(vectorStore.hasVectorsForEntityType("side_note"), false);
		vectorStore.clearAll();

		// Rebuild lock coordination: concurrent indexSkyNodes waits for active rebuildAllEmbeddings and skips duplicate work
		graphStore.appendNode({
			id: "n_rebuild_coord",
			name: "Coord Node",
			statement: "Rebuild coordinates cleanly with background indexing.",
			aliases: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			provenance: [{ chatId: "c_coord", messageId: "m_coord" }],
		});
		let embedRequests = 0;
		let releaseFirstEmbed!: () => void;
		const firstEmbedGate = new Promise<void>((res) => { releaseFirstEmbed = res; });
		const coordSvc = createEmbeddingService({
			readSettings: () => ({
				version: 1,
				embeddings: { enabled: true, provider: "openai", model: "text-embedding-3-small" },
			}),
			getKey: (id) => (id === "OPENAI_API_KEY" ? "sk-coord" : undefined),
			fetch: async (_url, init) => {
				embedRequests++;
				if (embedRequests === 1) await firstEmbedGate;
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { input?: string[] };
				const count = parsed.input?.length ?? 1;
				return Response.json({
					data: Array.from({ length: count }, (_, idx) => ({ index: idx, embedding: [1, 0, 0, 0] })),
				});
			},
		});
		const rebuildPromise = coordSvc.rebuildAllEmbeddings();
		await new Promise((r) => setTimeout(r, 15));
		const concurrentIndexPromise = coordSvc.indexSkyNodes(["n_rebuild_coord"]);
		assert.equal(embedRequests, 1, "indexSkyNodes must wait while rebuildAllEmbeddings is active");
		releaseFirstEmbed();
		const [rebuildRes, indexRes] = await Promise.all([rebuildPromise, concurrentIndexPromise]);
		assert.equal(rebuildRes.processed >= 1, true);
		assert.equal(indexRes.indexed, 0, "after rebuild finishes, concurrent indexSkyNodes sees already-matching vectors and does not double-bill");
		assert.equal(embedRequests, 1);
		vectorStore.clearAll();
	});

	it("S6: electron/main.cjs static contract pins downloaded update gate, feed scheme guard, try/catch URLs, openExternalLink & menu null guards", () => {
		const mainSrc = fs.readFileSync(path.join(PATHS.root, "electron", "main.cjs"), "utf8");
		const menuSrc = fs.readFileSync(path.join(PATHS.root, "electron", "menu.cjs"), "utf8");
		assert.match(mainSrc, /if\s*\(updateState\.status !== "downloaded" \|\| installingUpdate\)\s*return;/);
		assert.match(mainSrc, /function validateUpdateFeedUrl/);
		assert.match(mainSrc, /openExternal:\s*openExternalLink/);
		assert.doesNotMatch(mainSrc, /openExternal:\s*\(target\)\s*=>\s*shell\.openExternal/);
		assert.match(`${mainSrc}\n${menuSrc}`, /BrowserWindow\.getFocusedWindow\(\)\s*\?\?\s*BrowserWindow\.getAllWindows\(\)\[0\]/);
		assert.match(mainSrc, /setPermissionRequestHandler\([\s\S]{0,220}try\s*\{/);
		assert.match(mainSrc, /will-navigate[\s\S]{0,200}try\s*\{/);
	});

	it("R1 & R4: provider-errors & models preserve tutoring prose about HTTP 429, reject standalone notices, split orphan </think>, and honor abort", async () => {
		assert.equal(classifyProviderError("Output exceeded 500 chars").kind, "generic");
		assert.equal(classifyProviderError("HTTP 500 Internal Server Error").kind, "network");

		const tutoringText = "Yes — HTTP 429 means rate limit exceeded. Which header tells the client when to retry?";
		assert.equal(detectInlineProviderErrorNotice(tutoringText), null);
		assert.equal(
			detectInlineProviderErrorNotice("### ⚠ Individual quota reached. Resets in 23h49m27s."),
			"Individual quota reached. Resets in 23h49m27s.",
		);

		// R1 stream test: tutoring prose passes through withInlineProviderErrorGuard untouched
		const okStream = new AssistantMessageEventStream();
		const guardedOk = withInlineProviderErrorGuard(okStream, dummyModel);
		okStream.push({ type: "done", reason: "stop", message: makeAssistant(tutoringText) });
		okStream.end();
		const okResult = await guardedOk.result();
		assert.equal(okResult.stopReason, "stop");

		// R4 orphan </think> split across chunk boundary right before `<`
		const orphanStream = new AssistantMessageEventStream();
		const normalizedOrphan = withThinkingTagNormalizer(orphanStream, dummyModel);
		const events: Array<{ type: string; delta?: string }> = [];
		const drain = (async () => {
			for await (const ev of normalizedOrphan) events.push({ type: ev.type, delta: "delta" in ev ? ev.delta : undefined });
		})();
		const partial1 = makeAssistant("Let me check<");
		orphanStream.push({ type: "text_delta", contentIndex: 0, delta: "Let me check<", partial: partial1 });
		const partial2 = makeAssistant("Let me check</think>Final answer.");
		orphanStream.push({ type: "text_delta", contentIndex: 0, delta: "/think>Final answer.", partial: partial2 });
		orphanStream.push({ type: "text_end", contentIndex: 0, content: "Let me check</think>Final answer.", partial: partial2 });
		orphanStream.push({ type: "done", reason: "stop", message: partial2 });
		orphanStream.end();
		await drain;
		const finalOrphan = await normalizedOrphan.result();
		const thinkingBlock = finalOrphan.content.find((b) => b.type === "thinking");
		const textBlock = finalOrphan.content.find((b) => b.type === "text");
		assert.equal(thinkingBlock?.type === "thinking" ? thinkingBlock.thinking : "", "Let me check");
		assert.equal(textBlock?.type === "text" ? textBlock.text : "", "Final answer.");
		assert.ok(events.some((e) => e.type === "thinking_start"), "emits thinking_start");
		assert.ok(events.some((e) => e.type === "thinking_end"), "emits thinking_end");
		assert.equal(
			events.filter((e) => e.type === "thinking_delta").map((e) => e.delta).join(""),
			"Let me check",
			"preserves pre-tag text across chunk boundary before `<`",
		);

		// R4 abort stopReason
		const ac = new AbortController();
		ac.abort(new Error("user cancelled"));
		const failingSource = Promise.reject(new Error("aborted")) as unknown as Parameters<typeof withThinkingTagNormalizer>[0];
		const abortedOut = withThinkingTagNormalizer(failingSource, dummyModel, ac.signal);
		const abortedRes = await abortedOut.result();
		assert.equal(abortedRes.stopReason, "aborted");
	});

	it("R2: runPiTurn invokes onFinish strictly once even if expireTurn races synchronous agent_end", async () => {
		let finishCalls = 0;
		const listeners: Array<(e: AgentEvent) => void> = [];
		const fakeAgent = {
			state: { messages: [] },
			subscribe: (fn: (e: AgentEvent) => void) => {
				listeners.push(fn);
				return () => {};
			},
			continue: () =>
				new Promise<void>((resolve) => {
					setTimeout(resolve, 60);
				}),
			abort: () => {
				for (const fn of listeners) fn({ type: "agent_end", messages: [] });
			},
		} as unknown as Agent;

		runPiTurn({
			agent: fakeAgent,
			maxStreamMs: 15,
			keepaliveMs: 0,
			onFinish: () => {
				finishCalls++;
			},
		});
		await new Promise((r) => setTimeout(r, 90));
		assert.equal(finishCalls, 1, "onFinish must fire strictly once");
	});

	it("R3: Antigravity parkInRegistry never evicts an active unfinished streaming turn", () => {
		const registry = new Set<InstanceType<typeof LiveAcpSession>>();
		const makeStubClient = () => ({
			newSession: async () => ({ sessionId: "s" }),
			updateListener: () => {},
			setConfig: async () => {},
			prompt: async () => ({ stopReason: "stop" }),
			cancel: () => {},
			closeSession: async () => {},
		});
		const makeStubBridge = () => ({
			toolNames: new Set<string>(),
			getPendingToolCalls: () => [],
			hasPendingToolCall: () => false,
			resolveToolCall: () => true,
			close: async () => {},
		});
		const makeSession = (chatId: string, streaming: boolean) => {
			const stream = new AssistantMessageEventStream();
			const turn = new AntigravityTurn(stream, dummyModel);
			if (!streaming) turn.finish("stop");
			const s = new LiveAcpSession(
				makeStubClient(),
				false,
				makeStubBridge() as never,
				turn,
				Symbol(chatId),
				chatId,
				{},
				[],
				registry,
				60_000,
				() => "safe_prompt",
			);
			s.promptInFlight = streaming;
			return s;
		};

		const activeStreaming = makeSession("chat_active_stream", true);
		registry.add(activeStreaming);
		for (let i = 0; i < MAX_WARM_ACP_SESSIONS; i++) {
			const parked = makeSession(`chat_parked_${i}`, false);
			parked.promptInFlight = true;
			registry.add(parked);
		}
		const incoming = makeSession("chat_new", false);
		(incoming as unknown as { parkInRegistry(): void }).parkInRegistry();
		assert.equal(activeStreaming.closed, false, "active streaming turn must never be evicted");
		assert.ok(registry.has(activeStreaming));
	});

	it("Core fixes: compaction null details, #1155 chain positions, #1150 null JSON 400, #1203 failedHandoffs, #1152 emoji title, #1156 formatBinding, #1140 randomId, enquiry skip, source-deletion graph-changed & prompts", async () => {
		assert.equal(
			activeCompactionOf([
				{ id: "m_c", role: "custom", customType: "compaction", content: "sum", display: true, details: null, timestamp: 1 },
			]),
			null,
		);

		graphStore.appendNode({
			id: "n_keep_1",
			name: "Keep 1",
			statement: "S1",
			aliases: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			provenance: [{ chatId: "c_del", messageId: "m1" }, { chatId: "c_keep", messageId: "m2" }],
		});
		graphStore.appendNode({
			id: "n_keep_2",
			name: "Keep 2",
			statement: "S2",
			aliases: [],
			createdAt: "2026-01-01T00:00:01.000Z",
			provenance: [{ chatId: "c_del", messageId: "m3" }, { chatId: "c_keep", messageId: "m4" }],
		});
		graphStore.appendChain({
			id: "arg_survive",
			premises: ["n_keep_1"],
			conclusion: "n_keep_2",
			createdAt: "2026-01-01T00:00:02.000Z",
			provenance: [{ chatId: "c_del", messageId: "" }, { chatId: "c_keep", messageId: "" }],
		});
		graphStore.writePositions({ n_keep_1: { x: 1, y: 2 }, n_keep_2: { x: 3, y: 4 }, arg_survive: { x: 5, y: 6 } });
		deleteSourcesTraces(graphStore, new Set(["c_del"]), "delete-nodes");
		assert.deepEqual(graphStore.readPositions().arg_survive, { x: 5, y: 6 }, "surviving chain position must not be pruned");

		const chat = chatStore.createChat("Steer Target", "teach");
		for (const raw of ["null", "[]", "{bad"]) {
			const r1 = await createChatPOST(new Request("http://localhost/api/chats", { method: "POST", body: raw }));
			assert.equal(r1.status, 400, `POST /api/chats (${raw})`);
			const r2 = await steerChatPOST(new Request(`http://localhost/api/chats/${chat.id}/steer`, { method: "POST", body: raw }), {
				params: Promise.resolve({ id: chat.id }),
			});
			assert.equal(r2.status, 400, `POST /api/chats/[id]/steer (${raw})`);
			const r3 = await handleChatRequest(new Request("http://localhost/api/chat", { method: "POST", body: raw }));
			assert.equal(r3.status, 400, `handleChatRequest (${raw})`);
		}

		const handoffChat = chatStore.createChat("Handoff Test", "teach");
		chatStore.saveMessages(handoffChat.id, [
			{
				id: "m_asst_pd",
				role: "assistant",
				api: dummyModel.api,
				provider: dummyModel.provider,
				model: dummyModel.id,
				content: [{ type: "toolCall", id: "tc_pd", name: "probe_done", arguments: { summary: "ok" } }],
				stopReason: "toolUse",
				timestamp: Date.now(),
				usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			},
			{
				id: "m_tr_pd",
				role: "toolResult",
				toolCallId: "tc_pd",
				toolName: "probe_done",
				content: [{ type: "text", text: "ok" }],
				details: { ok: true },
				isError: false,
				timestamp: Date.now(),
			},
		]);
		let wakeCount = 0;
		setTurnRunner(async () => {
			wakeCount++;
			return { status: 500 };
		});
		listJobs(handoffChat.id);
		await new Promise((r) => setTimeout(r, 900));
		assert.equal(wakeCount, 1, "first poll attempts probe-handoff wake once");
		listJobs(handoffChat.id);
		await new Promise((r) => setTimeout(r, 150));
		assert.equal(wakeCount, 1, "failedHandoffs suppresses repeated poll retries");
		discardChatDeliveries(handoffChat.id);

		const emojiPrompt = "👨‍👩‍👧‍👦".repeat(80);
		const title = titleFromPrompt(emojiPrompt);
		assert.ok(title.endsWith("…"));
		assert.equal(title.includes("\uFFFD"), false);
		assert.equal(Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(title)).length, 73);

		// #1153 0-model custom endpoint returns HTTP 502 instead of silently saving an empty model list
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () => Response.json({ data: [] })) as typeof fetch;
		try {
			const etag = customProviderGet(new Request("http://localhost:3000/api/settings/custom-provider")).headers.get("etag")!;
			const emptyModelsRes = await customProviderMutation(
				new Request("http://localhost:3000/api/settings/custom-provider", {
					method: "POST",
					headers: {
						"content-type": "application/json",
						origin: "http://localhost:3000",
						host: "localhost:3000",
						"sec-fetch-site": "same-origin",
						"if-match": etag,
					},
					body: JSON.stringify({ baseUrl: "http://127.0.0.1:11434/v1", authMode: "keyless", manualModels: "" }),
				}),
			);
			assert.equal(emptyModelsRes.status, 502, "0-model custom endpoint must return HTTP 502");
		} finally {
			globalThis.fetch = origFetch;
		}

		assert.ok(formatBinding("mod++").endsWith("+"));
		assert.equal(formatBinding("+"), "+");

		const origRandomUUID = globalThis.crypto.randomUUID;
		Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
		try {
			const id = randomId();
			assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		} finally {
			Object.defineProperty(globalThis.crypto, "randomUUID", { value: origRandomUUID, configurable: true });
		}

		let embedCalls = 0;
		const enquiry = createEnquiryService({
			embedQuery: async () => {
				embedCalls++;
				return { modelId: "mock:m", dims: 4, vector: new Float32Array([1, 0, 0, 0]) };
			},
		});
		const sideRes = await enquiry.enquire({ query: "hello", targets: ["side_note"] });
		assert.equal(embedCalls, 0);
		assert.equal(sideRes.semanticUsed, false);

		graphStore.upsertSource({ id: "src_del_evt", filePath: "notes/x.md", importedAt: "2026-01-01T00:00:00.000Z" });
		const eventsSeen: string[] = [];
		const unsub = subscribe((ev) => eventsSeen.push(ev.type));
		try {
			deleteSources({ sourceIds: ["src_del_evt"], folderIds: [], deleteSessions: false });
		} finally {
			unsub();
		}
		assert.ok(eventsSeen.includes("graph-changed"), "deleteSources must emit graph-changed");

		for (const agent of ["prober", "teacher", "practice"] as const) {
			const segs = effectivePromptSegments(agent, {});
			assert.ok(
				segs.some((s) => s.path === "shared/17-learning-evidence.md"),
				`${agent} must load shared/17-learning-evidence.md`,
			);
		}
		const proberDoctrine = effectivePromptSegments("prober", {}).find((s) => s.path === "prober/10-probe-doctrine.md")?.sourceText ?? "";
		assert.equal(proberDoctrine.includes("already known to be solid needs no re-probing"), false);
		assert.ok(proberDoctrine.includes("A distinction that would change none of those is not a reason to probe further."));
		const practiceDoctrine = effectivePromptSegments("practice", {}).find((s) => s.path === "practice/10-doctrine.md")?.sourceText ?? "";
		assert.ok(practiceDoctrine.includes("A capability without evidence is untested, not absent."));
	});
});
