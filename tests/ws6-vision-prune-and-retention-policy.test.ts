/**
 * Workstream 6 Gates 4 & 5 — Cache-Aware Vision Loop Pruning, Fail-Fast Vision Guard,
 * `crop_page`/`pdf_render` Argument Healing (`P-30`), Exact `measureAgentPrefixTokens()`,
 * and Provider-Aware Adaptive Cache Retention Policy (`P-31`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import {
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	normalizeContext,
	type AssistantMessage,
	type Message,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { PATHS, SETTINGS_FILE, type ModelRole } from "../config.ts";
import {
	hasElevatedLongCacheWriteSurcharge,
	resolveBackgroundRoleCacheRetention,
	resolveForegroundCacheRetention,
	resolveSideChatCacheRetention,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { settingsStore } from "../src/store/settings.ts";
import { chatStore } from "../src/store/chats.ts";
import { createLessonAgent } from "../src/agent/teacher-agent.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { LEARNER_IMAGE_HREF, runVisualMaker } from "../src/agent/subagents/visual-maker.ts";
import { runPdfReaderAgent } from "../src/agent/subagents/pdf-reader.ts";
import { pruneSupersededVisionImages } from "../src/agent/subagents/vision-prune.ts";
import type { HeadlessApi } from "../src/agent/subagents/headless.ts";
import {
	estimatePreConstructPrefixTokens,
	measureAgentPrefixTokens,
	resolveEngine,
} from "../src/server/turn-dispatch.ts";
import { effectiveSettings } from "../src/server/stores.ts";

// Valid RGBA PNG buffer generated locally via @napi-rs/canvas for processImage()
const ONE_PX_PNG = (() => {
	const canvas = createCanvas(16, 16);
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#336699";
	ctx.fillRect(0, 0, 16, 16);
	return canvas.toBuffer("image/png");
})();

const ORIGINAL_DATA_DIR = PATHS.data;
const ORIGINAL_ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	fs.rmSync(SETTINGS_FILE, { force: true });
	if (ORIGINAL_ANTHROPIC_KEY === undefined) delete process.env.ANTHROPIC_API_KEY;
	else process.env.ANTHROPIC_API_KEY = ORIGINAL_ANTHROPIC_KEY;
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function countImagesInMessages(messages: readonly Message[]): number {
	let n = 0;
	for (const m of messages) {
		if (m.role !== "user" || !Array.isArray(m.content)) continue;
		for (const b of m.content) {
			if (b.type === "image") n++;
		}
	}
	return n;
}

describe("WS-6 Gate 4 — Vision Pruning, Fail-Fast Text-Only Guard & Argument Healing (P-30)", () => {
	it("visual-maker fails fast with 0 API calls when Vision model is text-only", async () => {
		let apiCalls = 0;
		const faux = createFauxCore({});
		const textOnlyModel = { ...faux.getModel(), input: ["text"] as ("text" | "image")[] };
		const engine: PiEngine = {
			model: textOnlyModel,
			streamFn: (m, c, o) => {
				apiCalls++;
				return faux.streamSimple(m, c, o);
			},
		};
		const res = await runVisualMaker(
			{ brief: "Plot y = x^2" },
			{
				engine,
				headless: {
					available: () => true,
					unavailableReason: () => null,
					runDemo: async () => ({ ok: true, consoleErrors: [], pageErrors: [], failedRequests: [] }),
					renderSvg: async () => ONE_PX_PNG,
					renderPdfPages: async () => [],
				},
			},
		);
		assert.equal(apiCalls, 0, "Text-only Vision slot must fail fast with 0 API calls");
		assert.equal(res.svg, "");
		assert.match(res.notes ?? "", /does not accept image inputs/i);
	});

	it("heals stringified numeric crop_page arguments, leaves 1–2 render loops unpruned, and caps 6-iteration visual loops to <= 2 live renders + pinned source", async () => {
		// 1. Pure pruner: <= 2 prunable images returns exact same reference (0 mutations = 100% cache hit)
		const twoRenders: Message[] = [
			{ role: "user", content: [{ type: "text", text: "brief" }, { type: "image", data: "SRC", mimeType: "image/png" }], timestamp: 1 },
			{ role: "user", content: [{ type: "text", text: "r1" }, { type: "image", data: "R1", mimeType: "image/png" }], timestamp: 2 },
			{ role: "user", content: [{ type: "text", text: "r2" }, { type: "image", data: "R2", mimeType: "image/png" }], timestamp: 3 },
		];
		const noOp = pruneSupersededVisionImages(twoRenders, {
			protectFirstMessage: true,
			keepLatestImages: 2,
			triggerAbove: 2,
			replacementNote: () => "[pruned]",
		});
		assert.equal(noOp.prunedCount, 0);
		assert.equal(noOp.messages, twoRenders, "Must not clone/mutate when <= triggerAbove");

		// 2. End-to-end visual-maker: stringified crop_page args + 6 render iterations -> live images capped at <= 4 (src + active crop + 2 latest renders)!
		const observedImageCounts: number[] = [];
		const cropBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];
		const faux = createFauxCore({});
		const steps: AssistantMessage[] = [
			// Step 0: crop_page with STRINGIFIED numeric args!
			fauxAssistantMessage(
				[fauxToolCall("crop_page", { x: "10" as unknown as number, y: "20" as unknown as number, width: "120" as unknown as number, height: "80" as unknown as number }, { id: "c_crop" })],
				{ stopReason: "toolUse" },
			),
		];
		for (let i = 1; i <= 6; i++) {
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><image href="${LEARNER_IMAGE_HREF}" x="0" y="0" width="120" height="80"/><circle cx="${10 * i}" cy="40" r="4"/></svg>`;
			steps.push(
				fauxAssistantMessage(
					[
						fauxToolCall("write_svg", { svg }, { id: `w_${i}` }),
						fauxToolCall("render_svg", {}, { id: `r_${i}` }),
					],
					{ stopReason: "toolUse" },
				),
			);
		}
		steps.push(fauxAssistantMessage([fauxText("Annotated diagram verified.")]));
		faux.setResponses(steps);

		const engine: PiEngine = {
			model: { ...faux.getModel(), input: ["text", "image"] },
			streamFn: (m, ctx: TranscriptContext, opts) => {
				observedImageCounts.push(countImagesInMessages(ctx.messages));
				return faux.streamSimple(m, ctx, opts);
			},
		};
		const fakePdf = {
			path: "/fake.pdf",
			page: 1,
			pageImage: {
				path: "/fake.pdf",
				page: 1,
				snapshotId: "snap_page",
				mimeType: "image/png" as const,
				data: ONE_PX_PNG.toString("base64"),
				width: 400,
				height: 300,
			},
			crop: async (box: { x: number; y: number; width: number; height: number }) => {
				cropBoxes.push(box);
				return {
					path: "/fake.pdf",
					page: 1,
					crop: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
					snapshotId: "snap_crop",
					mimeType: "image/png" as const,
					data: ONE_PX_PNG.toString("base64"),
					width: 120,
					height: 80,
				};
			},
			imageFor: () => undefined,
			close: async () => {},
		};
		const headless: HeadlessApi = {
			available: () => true,
			unavailableReason: () => null,
			runDemo: async () => ({ ok: true, consoleErrors: [], pageErrors: [], failedRequests: [] }),
			renderSvg: async () => ONE_PX_PNG,
			renderPdfPages: async () => [],
		};

		const result = await runVisualMaker({ brief: "Annotate crop", pdf: fakePdf }, { engine, headless, maxIterations: 12 });
		assert.ok(result.svg.includes("<svg"), `Expected valid SVG, got notes: ${result.notes}`);
		assert.deepEqual(cropBoxes, [{ x: 10, y: 20, width: 120, height: 80 }], "Stringified crop_page coordinates healed to numbers");
		// On step 7 (after 6 renders + Turn-0 page + active crop = 8 total images without pruning),
		// live images MUST be capped to 4 (Turn-0 page + active crop + 2 newest renders)!
		const maxLiveImages = Math.max(...observedImageCounts);
		assert.equal(maxLiveImages, 4, `Expected max 4 live images (page + crop + 2 renders), got ${observedImageCounts.join(",")}`);
	});

	it("pdf-reader caps live rendered page PNGs to <= 6 across multi-batch pdf_render calls and heals stringified dpi", async () => {
		const pdfFixture = path.join(import.meta.dirname, "fixtures", "sample-3page.pdf");
		const observedImages: number[] = [];
		const observedDpis: number[] = [];
		const faux = createFauxCore({});
		faux.setResponses([
			// Batch 1: 3 pages (stringified dpi "150")
			fauxAssistantMessage(
				[fauxToolCall("pdf_render", { pages: "1-3", dpi: "150" as unknown as number }, { id: "pr_1" })],
				{ stopReason: "toolUse" },
			),
			// Batch 2: 3 more pages (total = 6 -> still unpruned!)
			fauxAssistantMessage([fauxToolCall("pdf_render", { pages: "1-3", dpi: 150 }, { id: "pr_2" })], { stopReason: "toolUse" }),
			// Batch 3: 3 more pages (total = 9 -> prunes oldest 3 down to 6!)
			fauxAssistantMessage([fauxToolCall("pdf_render", { pages: "1-3", dpi: 150 }, { id: "pr_3" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Brief citing (p. 1) and (p. 2).\n\nPages consulted: 1, 2, 3")]),
		]);

		const engine: PiEngine = {
			model: { ...faux.getModel(), input: ["text", "image"] },
			streamFn: (m, ctx: TranscriptContext, opts) => {
				observedImages.push(countImagesInMessages(ctx.messages));
				return faux.streamSimple(m, ctx, opts);
			},
		};
		const headless: HeadlessApi = {
			available: () => true,
			unavailableReason: () => null,
			runDemo: async () => ({ ok: true, consoleErrors: [], pageErrors: [], failedRequests: [] }),
			renderSvg: async () => ONE_PX_PNG,
			renderPdfPages: async (_src, pages, opts) => {
				observedDpis.push(opts?.dpi ?? 0);
				return pages.map((page) => ({ page, png: ONE_PX_PNG }));
			},
		};

		const res = await runPdfReaderAgent({ path: pdfFixture, question: "Read diagrams" }, { engine, headless, maxIterations: 8 });
		assert.match(res.brief, /Brief citing \(p\. 1\)/);
		assert.deepEqual(observedDpis, [150, 150, 150], "Stringified dpi healed cleanly");
		assert.deepEqual(observedImages, [0, 3, 6, 6], "Live rendered PDF pages stay strictly capped at <= 6");
	});
});

describe("WS-6 Gate 5 — Exact Prefix Sizing (measureAgentPrefixTokens) & Adaptive Cache Retention Policy (P-31)", () => {
	it("measures real Unified Lesson prefix tokens accurately (replacing hardcoded +1,800 guess)", () => {
		useIsolatedDataDir("lh-ws6-prefix-size-");
		const chat = chatStore.createChat("Prefix Sizing");
		const faux = createFauxCore({});
		const agent = createLessonAgent(
			{
				chatId: chat.id,
				chatStore,
				deliver: () => {},
				jobStore: {} as never,
				spawn: () => {},
			},
			{ engine: { model: faux.getModel(), streamFn: faux.streamSimple }, chatId: chat.id },
		);

		const exact = measureAgentPrefixTokens(agent);
		const preEst = estimatePreConstructPrefixTokens({ kind: "teach", effective: effectiveSettings() });
		const naivePromptOnly = Math.ceil(agent.state.systemPrompt.length / 4);
		assert.ok(exact > naivePromptOnly + 2_000, `Expected real serialized tool schemas to exceed +2,000 tokens (got delta ${exact - naivePromptOnly})`);
		assert.ok(preEst > naivePromptOnly + 1_800, "Pre-construct estimate accurately accounts for full Unified Lesson toolset");
	});

	it("enforces provider-aware, study-cadence adaptive retention across foreground, side-chat, and background roles", () => {
		// 1. Surcharge classifier (including Vertex Claude & OpenRouter Claude precedence)
		assert.equal(hasElevatedLongCacheWriteSurcharge("anthropic", "anthropic-messages", "claude-sonnet-4-6"), true);
		assert.equal(hasElevatedLongCacheWriteSurcharge("amazon-bedrock", "bedrock-converse-stream", "anthropic.claude"), true);
		assert.equal(hasElevatedLongCacheWriteSurcharge("openrouter", "openai-completions", "anthropic/claude-sonnet-4.6"), true);
		assert.equal(hasElevatedLongCacheWriteSurcharge("google-vertex", "google-vertex", "claude-sonnet-4-6"), true);
		assert.equal(hasElevatedLongCacheWriteSurcharge("google-vertex", "google-vertex", "gemini-2.5-pro"), false);
		assert.equal(hasElevatedLongCacheWriteSurcharge("openai", "openai-responses", "gpt-5"), false);
		assert.equal(hasElevatedLongCacheWriteSurcharge("openrouter", "openai-completions", "deepseek/deepseek-chat"), false);

		// 2. Foreground retention
		// Explicit slot override always wins
		assert.equal(
			resolveForegroundCacheRetention({
				explicitSlotRetention: "none",
				provider: "openai",
				api: "openai-responses",
				modelId: "gpt-5",
				completedAssistantTurns: 5,
			}),
			"none",
		);
		// PI_CACHE_RETENTION env override returns undefined (delegates to Pi native env)
		assert.equal(
			resolveForegroundCacheRetention({
				envRetention: "short",
				provider: "openai",
				api: "openai-responses",
				modelId: "gpt-5",
				completedAssistantTurns: 0,
			}),
			undefined,
		);
		// OpenAI (zero surcharge): "long" from Turn 1
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "openai",
				api: "openai-responses",
				modelId: "gpt-5",
				chatKind: "teach",
				completedAssistantTurns: 0,
			}),
			"long",
		);
		// Anthropic teach/practice: Turn 1 -> "short", Turn 2+ -> "long"
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
				chatKind: "teach",
				completedAssistantTurns: 0,
			}),
			"short",
		);
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
				chatKind: "practice",
				completedAssistantTurns: 1,
			}),
			"long",
		);
		// Anthropic curriculum-architect: Turn 1 & fast Turn 2 -> "short"; Turn 3 or >=4 min gap -> "long"
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
				chatKind: "curriculum-architect",
				completedAssistantTurns: 1,
				lastTurnGapMs: 60_000,
			}),
			"short",
		);
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
				chatKind: "curriculum-architect",
				completedAssistantTurns: 1,
				lastTurnGapMs: 5 * 60_000,
			}),
			"long",
		);
		assert.equal(
			resolveForegroundCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
				chatKind: "curriculum-architect",
				completedAssistantTurns: 2,
				lastTurnGapMs: 30_000,
			}),
			"long",
		);

		// 3. Side-Chat retention: "short" on Anthropic, "long" on OpenAI
		assert.equal(
			resolveSideChatCacheRetention({
				provider: "anthropic",
				api: "anthropic-messages",
				modelId: "claude-sonnet-4-6",
			}),
			"short",
		);
		assert.equal(
			resolveSideChatCacheRetention({
				provider: "openai",
				api: "openai-responses",
				modelId: "gpt-5",
			}),
			"long",
		);

		// 4. Background role retention: 1-shot -> "none"; multi-step capped at "short" even if slot is "long"
		for (const oneShot of ["titler", "extractor", "corpusCompiler"] as const) {
			assert.equal(resolveBackgroundRoleCacheRetention(oneShot, "long"), "none");
		}
		for (const multiStep of ["researcher", "demoBuilder", "visualMaker", "pdfReader", "auditor"] as const) {
			assert.equal(resolveBackgroundRoleCacheRetention(multiStep, "long"), "short");
			assert.equal(resolveBackgroundRoleCacheRetention(multiStep, "none"), "none");
		}
	});

	it("resolveEngine wires background role retention caps live (never sending 1h TTL for researcher/demoBuilder/visualMaker/pdfReader/auditor)", async () => {
		useIsolatedDataDir("lh-ws6-resolve-engine-");
		process.env.ANTHROPIC_API_KEY = "fixture-key";
		settingsStore.writeSettings({
			version: 1,
			models: {
				strong: { model: { provider: "anthropic", id: "claude-sonnet-4-6" }, cacheRetention: "long" },
				cheap: { model: { provider: "anthropic", id: "claude-sonnet-4-6" }, cacheRetention: "long" },
				vision: { model: { provider: "anthropic", id: "claude-sonnet-4-6" }, cacheRetention: "long" },
			},
		});

		const checkRole = async (role: ModelRole, expectCacheControl: boolean, expect1h: boolean) => {
			const eng = resolveEngine(role)!;
			assert.ok(eng, `Expected engine for ${role}`);
			let captured: unknown;
			await eng
				.streamFn(
					eng.model,
					normalizeContext({
						systemPrompt: "Stable instructions",
						messages: [{ role: "user", content: "hi", timestamp: 2 }],
					}),
					{
						onPayload: (p) => {
							captured = p;
							throw new Error("STOP_CAPTURE");
						},
					},
				)
				.result();
			const serialized = JSON.stringify(captured);
			assert.equal(serialized.includes('"cache_control"'), expectCacheControl, `${role}: cache_control mismatch`);
			assert.equal(serialized.includes('"ttl":"1h"'), expect1h, `${role}: 1h ttl mismatch`);
		};

		await checkRole("extractor", false, false);
		await checkRole("titler", false, false);
		await checkRole("corpusCompiler", false, false);
		await checkRole("auditor", true, false);
		await checkRole("researcher", true, false);
		await checkRole("demoBuilder", true, false);
		await checkRole("visualMaker", true, false);
		await checkRole("pdfReader", true, false);
	});
});
