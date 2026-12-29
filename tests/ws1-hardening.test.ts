import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import {
	createAssistantMessageEventStream,
	type Api,
	type AssistantMessage,
	type Message,
	type Model,
	type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { KeyedAsyncLock } from "../src/core/async-lock.ts";
import { buildCompactionPrompt, serializeForSummary } from "../src/core/compaction.ts";
import {
	classifyProviderError,
	classifyProviderFailure,
	IncompleteGenerationError,
	isRetryableProviderError,
	sanitizeClassifiedProviderError,
	truncateErrorMessage,
} from "../src/core/provider-errors.ts";
import {
	splitThinkingTaggedText,
	StreamingThinkingTagSplitter,
	withInlineProviderErrorGuard,
	withThinkingTagNormalizer,
} from "../src/agent/models.ts";
import { toAntigravityInput } from "../src/agent/antigravity/transcript.ts";
import { toCallToolResult as toAcpToolResult } from "../src/agent/antigravity/mcp-bridge.ts";
import { toClaudeInput } from "../src/agent/claude-code/transcript.ts";
import { toCallToolResult as toClaudeToolResult } from "../src/agent/claude-code/tool-bridge.ts";
import { addLiveProcess, retireLiveProcessesForSession } from "../src/agent/claude-code/live-processes.ts";
import { IMAGE_BUDGET_OMITTED_NOTE, TEXT_ONLY_IMAGE_OMITTED_NOTE } from "../src/agent/image-budget.ts";
import { formatExtractionError } from "../src/agent/subagents/extraction-registry.ts";
import { extractPdfOutline } from "../src/agent/subagents/pdf-ops.ts";
import { documentToMarkdown } from "../src/agent/subagents/pdf-markdown.ts";
import { runSubmitAgent } from "../src/agent/subagents/submit-agent.ts";
import { isPublicAddress, readBoundedText, ResponseBodyTooLargeError } from "../src/agent/tools/safe-fetch.ts";
import {
	BlockedSelfHostedUrlError,
	isAllowedSelfHostedAddress,
	validateSelfHostedEndpointUrl,
} from "../src/server/self-hosted-url.ts";
import { probeAppCapabilities } from "../src/server/capabilities.ts";
import { runPiTurn } from "../src/server/pi/ui-stream.ts";

const dummyModel: Model<Api> = {
	id: "custom-r1",
	name: "Custom R1",
	api: "openai-completions",
	provider: "custom",
	baseUrl: "http://127.0.0.1:11434/v1",
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	reasoning: true,
	contextWindow: 128_000,
	maxTokens: 8_192,
};

function makeAssistantMessage(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		api: dummyModel.api,
		provider: dummyModel.provider,
		model: dummyModel.id,
		content,
		stopReason,
		timestamp: Date.now(),
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	};
}

describe("WS-1.1 PDF cleanup & extractPdfOutline", () => {
	it("extractPdfOutline resolves nested bookmarks to 1-based page numbers and always destroys loadingTask", async () => {
		let destroyed = 0;
		const ref1 = { num: 1, gen: 0 };
		const ref2 = { num: 2, gen: 0 };
		const fakeDoc = {
			numPages: 120,
			async getOutline() {
				return [
					{
						title: "Chapter 1: Parity",
						dest: "ch1",
						items: [{ title: "1.1 Problems", dest: [ref2, { name: "XYZ" }] }],
					},
				];
			},
			async getDestination(name: string) {
				return name === "ch1" ? [ref1] : null;
			},
			async getPageIndex(ref: unknown) {
				if (ref === ref1) return 4;
				if (ref === ref2) return 11;
				throw new Error("unknown ref");
			},
		};

		const result = await extractPdfOutline(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
			loadTask: () => ({
				promise: Promise.resolve(fakeDoc as never),
				destroy: async () => {
					destroyed++;
				},
			}),
		});

		assert.equal(destroyed, 1);
		assert.equal(result.pageCount, 120);
		assert.equal(result.hasOutline, true);
		assert.deepEqual(result.outline, [
			{
				title: "Chapter 1: Parity",
				pageNumber: 5,
				children: [{ title: "1.1 Problems", pageNumber: 12, children: [] }],
			},
		]);
	});

	it("documentToMarkdown cleans up each page even when aborted mid-document", async () => {
		const cleaned: number[] = [];
		const controller = new AbortController();
		const fakeDoc = {
			numPages: 3,
			async getPage(n: number) {
				return {
					pageNumber: n,
					async getTextContent() {
						if (n === 2) controller.abort();
						return {
							items: [{ str: `Page ${n} text`, transform: [12, 0, 0, 12, 10, 700], width: 50, dir: "ltr", hasEOL: true }],
						};
					},
					async getOperatorList() {
						return { fnArray: [] };
					},
					cleanup() {
						cleaned.push(n);
					},
				};
			},
		};

		await assert.rejects(
			() => documentToMarkdown(fakeDoc as never, undefined, controller.signal),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.deepEqual(cleaned, [1, 2]);
	});
});

describe("WS-1.2 Error classification, truncation & submit-agent stopReason length guard", () => {
	it("preserves Gemini RPM 429 as retryable rate_limit and separates billing/quota/incomplete_generation", () => {
		const gemini429 = classifyProviderError(
			"429 RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan. Please retry in 41.6s.",
		);
		assert.equal(gemini429.kind, "rate_limit");
		assert.equal(isRetryableProviderError(gemini429.kind), true);

		const billingOutage = classifyProviderError("503 Service Unavailable: billing service temporarily down");
		assert.equal(billingOutage.kind, "network");
		assert.equal(isRetryableProviderError(billingOutage.kind), true);

		const permQuota = classifyProviderError("insufficient_quota: organization_spend_limit_exceeded");
		assert.equal(permQuota.kind, "quota_exhausted");
		assert.equal(isRetryableProviderError(permQuota.kind), false);

		assert.equal(classifyProviderFailure(new IncompleteGenerationError()).kind, "incomplete_generation");
		assert.equal(sanitizeClassifiedProviderError(new Error("ECONNRESET")), null);
		assert.equal(truncateErrorMessage("bad key AIzaSyAbCdEfGhIjKlMnOpQrStUvWx\n    at x.ts:1", 60), "bad key [redacted]");

		assert.match(formatExtractionError(new Error("HTTP 402 Payment Required")), /credits are exhausted/i);
		assert.match(formatExtractionError(new Error("insufficient_quota")), /usage limit/i);
		assert.match(formatExtractionError(new IncompleteGenerationError()), /output limit/i);
	});

	it("runSubmitAgent throws IncompleteGenerationError when final assistant turn ends with stopReason length", async () => {
		const schema = Type.Object({ items: Type.Array(Type.String()) });
		const engine = {
			model: dummyModel,
			streamFn: () => {
				const stream = createAssistantMessageEventStream();
				const msg = makeAssistantMessage([{ type: "text", text: "partial truncated output..." }], "length");
				stream.push({ type: "done", reason: "length", message: msg });
				stream.end();
				return stream;
			},
		};

		await assert.rejects(
			() =>
				runSubmitAgent({
					role: "extractor",
					toolName: "submit_test",
					toolDescription: "Submit test",
					parameters: schema,
					fill: (x) => x,
					systemPrompt: "test",
					prompt: "go",
					engine,
					signal: undefined,
					onStep: () => {},
					neverSubmitted: "never submitted",
					maxTurns: 1,
				}),
			(err: unknown) => err instanceof IncompleteGenerationError,
		);
	});
});

describe("WS-1.3 Compaction, ACP/Claude image guards, session retirement & SSRF", () => {
	it("compaction strips base64 tool-result images and interpolates session kind", () => {
		const hugeBase64 = "A".repeat(2048);
		const toolResult: ToolResultMessage = {
			role: "toolResult",
			toolCallId: "tc1",
			toolName: "pdf_render",
			content: [
				{ type: "text", text: "Rendered page 1" },
				{ type: "image", data: hugeBase64, mimeType: "image/png" },
			],
			isError: false,
			timestamp: Date.now(),
		};
		const serialized = serializeForSummary([toolResult as never]);
		assert.ok(serialized.includes("[Image attachment: image/png]"));
		assert.ok(!serialized.includes(hugeBase64));

		const practicePrompt = buildCompactionPrompt({ spanText: serialized, planTreeText: null, kind: "practice" });
		assert.match(practicePrompt, /practice sitting/);
		assert.match(practicePrompt, /practice coach/);
	});

	it("antigravity & claude-code mappers omit images on text-only models and enforce byte budgets synchronously", () => {
		const bigImg = Buffer.alloc(1024).toString("base64");
		const messages: Message[] = [
			{
				role: "user",
				content: [
					{ type: "text", text: "Check this diagram" },
					{ type: "image", data: bigImg, mimeType: "image/png" },
				],
				timestamp: Date.now(),
			},
		];

		const acpTextOnly = toAntigravityInput(messages, { allowImages: false });
		assert.ok(!acpTextOnly.promptBlocks.some((b) => b.type === "image"));
		assert.ok(acpTextOnly.promptBlocks.some((b) => b.type === "text" && b.text.includes(TEXT_ONLY_IMAGE_OMITTED_NOTE)));

		const claudeTextOnly = toClaudeInput(messages, { allowImages: false });
		assert.ok(!claudeTextOnly.userContent.some((b) => b.type === "image"));
		assert.ok(claudeTextOnly.userContent.some((b) => b.type === "text" && b.text.includes(TEXT_ONLY_IMAGE_OMITTED_NOTE)));

		const acpBudgeted = toAntigravityInput(messages, { allowImages: true, maxImageBytes: 512 });
		assert.ok(!acpBudgeted.promptBlocks.some((b) => b.type === "image"));
		assert.ok(acpBudgeted.promptBlocks.some((b) => b.type === "text" && b.text.includes(IMAGE_BUDGET_OMITTED_NOTE)));

		const toolRes: ToolResultMessage = {
			role: "toolResult",
			toolCallId: "t1",
			toolName: "render",
			content: [{ type: "image", data: bigImg, mimeType: "image/png" }],
			isError: false,
			timestamp: Date.now(),
		};
		const acpTool = toAcpToolResult(toolRes, { allowImages: false });
		assert.deepEqual(acpTool.content, [{ type: "text", text: TEXT_ONLY_IMAGE_OMITTED_NOTE }]);
		const claudeTool = toClaudeToolResult(toolRes, { allowImages: true, maxImageBytes: 256 });
		assert.deepEqual(claudeTool.content, [{ type: "text", text: IMAGE_BUDGET_OMITTED_NOTE }]);
	});

	it("retireLiveProcessesForSession kills only matching subagent session", () => {
		const owner = Symbol("test");
		let killedA = 0;
		let killedB = 0;
		const procA = { owner, sessionId: "sub-a", toolCallIds: ["c1"], kill: () => { killedA++; } };
		const procB = { owner, sessionId: "chat-b", toolCallIds: ["c2"], kill: () => { killedB++; } };
		addLiveProcess(procA);
		addLiveProcess(procB);

		retireLiveProcessesForSession("sub-a");
		assert.equal(killedA, 1);
		assert.equal(killedB, 0);

		retireLiveProcessesForSession("chat-b");
		assert.equal(killedB, 1);
	});

	it("SSRF guards block IPv4-translated, IPv4-compatible, zone-ID, and IMDSv6; self-hosted allows loopback/LAN only", async () => {
		assert.equal(isPublicAddress("::ffff:0:a9fe:a9fe"), false);
		assert.equal(isPublicAddress("::127.0.0.1"), false);
		assert.equal(isPublicAddress("::ffff:a9fe:a9fe"), false);
		assert.equal(isPublicAddress("fd00:ec2::254"), false);
		assert.equal(isPublicAddress("fe80::1%eth0"), false);
		assert.equal(isPublicAddress("2001::1"), false);
		assert.equal(isPublicAddress("fec0::1"), false);
		assert.equal(isPublicAddress("93.184.216.34"), true);

		assert.equal(isAllowedSelfHostedAddress("127.0.0.1"), true);
		assert.equal(isAllowedSelfHostedAddress("192.168.1.50"), true);
		assert.equal(isAllowedSelfHostedAddress("100.64.0.10"), true);
		assert.equal(isAllowedSelfHostedAddress("169.254.169.254"), false);
		assert.equal(isAllowedSelfHostedAddress("::ffff:169.254.169.254"), false);
		assert.equal(isAllowedSelfHostedAddress("::ffff:a9fe:a9fe"), false);
		assert.equal(isAllowedSelfHostedAddress("fd00:ec2::254"), false);
		assert.equal(isAllowedSelfHostedAddress("fe80::1%eth0"), false);

		assert.equal(validateSelfHostedEndpointUrl("http://127.0.0.1:11434/v1").hostname, "127.0.0.1");
		assert.throws(() => validateSelfHostedEndpointUrl("http://169.254.169.254/latest"), BlockedSelfHostedUrlError);
		assert.throws(() => validateSelfHostedEndpointUrl("http://[fd00:ec2::254]/latest"), BlockedSelfHostedUrlError);

		// Chunked response without Content-Length exceeding maxBytes must throw ResponseBodyTooLargeError
		const encoder = new TextEncoder();
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("a".repeat(600)));
				controller.enqueue(encoder.encode("b".repeat(600)));
				controller.close();
			},
		});
		const chunkedResp = new Response(stream);
		await assert.rejects(() => readBoundedText(chunkedResp, 1000), ResponseBodyTooLargeError);
	});
});

describe("WS-1.4 SSE keepalive, turn deadline & XML <think> normalizer", () => {
	it("withThinkingTagNormalizer splits chunk-boundary <think> into structured thinking blocks and leaves normal prose untouched", async () => {
		// 1. Normal prose starting with "Thinking..." flushes with 0-char holdback!
		const splitter = new StreamingThinkingTagSplitter();
		const r = splitter.push("Thinking about your lemma...");
		assert.equal(r.textDelta, "Thinking about your lemma...");
		assert.equal(r.thinkingDelta, "");
		assert.equal(splitter.hadThinkingTags, false);

		// 2. Split XML tags across deltas normalize into thinking + text
		const raw = createAssistantMessageEventStream();
		const fullRawText = "<think>step 1\nstep 2</think>\nFinal proof.";
		const partial1 = makeAssistantMessage([{ type: "text", text: "<thi" }]);
		const partial2 = makeAssistantMessage([{ type: "text", text: "<think>step 1" }]);
		const partial3 = makeAssistantMessage([{ type: "text", text: fullRawText }]);
		raw.push({ type: "text_delta", contentIndex: 0, delta: "<thi", partial: partial1 });
		raw.push({ type: "text_delta", contentIndex: 0, delta: "nk>step 1", partial: partial2 });
		raw.push({ type: "text_delta", contentIndex: 0, delta: "\nstep 2</th", partial: partial3 });
		raw.push({ type: "text_delta", contentIndex: 0, delta: "ink>\nFinal proof.", partial: partial3 });
		raw.push({ type: "done", reason: "stop", message: partial3 });
		raw.end();

		const normalized = await withInlineProviderErrorGuard(withThinkingTagNormalizer(raw, dummyModel), dummyModel).result();
		assert.deepEqual(normalized.content, [
			{ type: "thinking", thinking: "step 1\nstep 2" },
			{ type: "text", text: "Final proof." },
		]);

		// 3. Unterminated <think> never leaks raw tags into visible text
		const unterminated = splitThinkingTaggedText("<think>never closed reasoning");
		assert.equal(unterminated.hadThinkingTags, true);
		assert.equal(unterminated.thinking, "never closed reasoning");
		assert.equal(unterminated.text, "");
	});

	it("runPiTurn emits SSE keepalives and enforces turn-level maxStreamMs deadline", async () => {
		let releaseStream!: () => void;
		const neverEnding = new Promise<void>((resolve) => {
			releaseStream = resolve;
		});
		const agent = new Agent({
			initialState: {
				systemPrompt: "test",
				model: dummyModel,
				tools: [],
				messages: [{ role: "user", content: "hi", timestamp: Date.now() }],
			},
			streamFn: (_model, _context, options) => {
				const stream = createAssistantMessageEventStream();
				options?.signal?.addEventListener(
					"abort",
					() => {
						stream.push({ type: "error", reason: "aborted", error: makeAssistantMessage([], "aborted") });
						stream.end();
						releaseStream();
					},
					{ once: true },
				);
				void neverEnding;
				return stream;
			},
		});

		let settledAborted = false;
		const handle = runPiTurn({
			agent,
			keepaliveMs: 15,
			maxStreamMs: 65,
			onFinish: (_msgs, aborted) => {
				settledAborted = aborted;
			},
		});

		const reader = handle.subscribe().getReader();
		const decoder = new TextDecoder();
		let wire = "";
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			wire += decoder.decode(value, { stream: true });
		}
		assert.ok(wire.includes(": ping\n\n"), "expected at least one SSE keepalive comment");
		assert.ok(wire.includes("Turn exceeded maximum stream duration."), "expected turn deadline error");
		assert.ok(wire.includes("data: [DONE]\n\n"));
		assert.equal(settledAborted, true);
	});
});

describe("WS-1.5 KeyedAsyncLock & probeAppCapabilities", () => {
	it("KeyedAsyncLock serializes per key, parallelizes distinct keys, and evicts entries when idle", async () => {
		const lock = new KeyedAsyncLock();
		const order: string[] = [];

		const p1 = lock.run("k1", async () => {
			order.push("k1-start-1");
			await new Promise((r) => setTimeout(r, 20));
			order.push("k1-end-1");
		});
		const p2 = lock.run("k1", async () => {
			order.push("k1-start-2");
			order.push("k1-end-2");
		});
		const p3 = lock.run("k2", async () => {
			order.push("k2-run");
		});

		await Promise.all([p1, p2, p3]);
		assert.equal(lock.activeKeyCount, 0);
		assert.ok(order.indexOf("k1-end-1") < order.indexOf("k1-start-2"));
		assert.ok(order.includes("k2-run"));
	});

	it("probeAppCapabilities returns honest structured capability probes", async () => {
		const caps = await probeAppCapabilities();
		assert.equal(typeof caps.vision.available, "boolean");
		assert.equal(typeof caps.search.available, "boolean");
		assert.equal(caps.embeddings.enabled, false);
		assert.equal(typeof caps.plugins, "object");
	});
});
