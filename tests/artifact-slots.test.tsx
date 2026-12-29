import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Value } from "typebox/value";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import {
	ARTIFACT_SLOT_PRESET_SPECS,
	CORE_FENCE_SLOTS,
	CORE_TOOL_SLOTS,
	DEMO_SIZE_SPECS,
	EXHIBIT_STAGE_BAND_TOKENS,
	MOTION_CONTRACT,
	VISUAL_ASPECT_SPECS,
	buildSubagentSteer,
	computeAnchorCompensation,
	createTranscriptViewportState,
	getCoreFenceSlotPolicy,
	getCoreToolSlotPolicy,
	isCoreInPlaceSlotTool,
	parseFenceSlotMeta,
	parsePluginManifest,
	projectView,
	pxToRem,
	readToolSlotHints,
	reduceTranscriptViewportState,
	resolveArtifactSlotGeometry,
	resolveExhibitStageBand,
	type JobRecord,
	type LhViewMessage,
	type PluginBackgroundResult,
	type PluginInfo,
} from "@/src/core";
import { readPluginSlotManifestsFromDisk } from "../src/server/plugin-slots.ts";
import { ChalkWaveSlot } from "@/components/chalk-wave-slot";
import { DemoCard, DemoOutputCard } from "@/components/artifacts/demo-card";
import { ImageCard } from "@/components/artifacts/image-card";
import { VisualCard, VisualOutputCard } from "@/components/artifacts/visual-card";
import {
	DeliveredArtifactsContext,
	collectDeliveredVisualArtifacts,
	isDeliveredInPlaceSteer,
} from "@/components/artifacts/delivered-artifacts-context";
import { ChatActionsContext } from "@/components/chat-actions-context";
import { JobsContext } from "@/components/jobs-context";
import { SubmittedImages } from "@/components/submitted-images";
import { MessageResponse } from "@/components/ai-elements/message";
import { PluginsProvider, createPluginWindowOwner } from "@/components/plugins";
import { ServerEventsProvider, type NotifySource } from "@/components/server-events";
import { PluginCodeBlock, ToolPartRenderer, reservedToolRendererNames } from "@/components/plugin-renderers";
import {
	getCachedCodeBlockHeightRem,
	rememberCodeBlockHeightPx,
	resetCodeBlockHeightCache,
} from "@/components/plugin-code-block-cache";
import { SessionControlsPopover } from "@/components/session-controls-popover";
import { InteractionLayersProvider } from "@/components/interaction-layers";
import { GeneralPreferencesProvider } from "@/components/settings/general-preferences";
import { demoInputSchema, visualInputSchema } from "../src/agent/tools/jobs.ts";
import { runVisualMaker } from "../src/agent/subagents/visual-maker.ts";
import { runDemoBuilder } from "../src/agent/subagents/demo-builder.ts";
import { probeLearnerImageDimensions } from "../src/agent/tools/learner-image.ts";
import { closeWorkbenchDb, withDb } from "../src/store/sqlite/db.ts";
import { dehydrateImages, enrichBlobDimensions, rehydrateImages } from "../src/store/sqlite/blobs.ts";
import type { HeadlessApi } from "../src/agent/subagents/headless.ts";
import type { PiEngine } from "../src/agent/models.ts";

function messageTextOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.filter((b): b is { type: "text"; text: string } => Boolean(b && typeof b === "object" && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string"))
			.map((b) => b.text)
			.join("\n");
	}
	return "";
}

/** Minimal valid 1x1 PNG with arbitrary declared width/height in IHDR (header-only probe test). */
function syntheticPngHeader(width: number, height: number): Buffer {
	const buf = Buffer.alloc(33);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
	buf.writeUInt32BE(13, 8);
	buf.write("IHDR", 12, "ascii");
	buf.writeUInt32BE(width, 16);
	buf.writeUInt32BE(height, 20);
	buf[24] = 8; // bit depth
	buf[25] = 2; // RGB
	return buf;
}

describe("Centralized Artifact Slot Contract (src/core/artifact-slots.ts)", () => {
	it("explicitly classifies core visual tools as opted-in and non-visual tools as none", () => {
		assert.equal(getCoreToolSlotPolicy("visual").mode, "in-place-slot");
		assert.equal(getCoreToolSlotPolicy("tool-visual").mode, "in-place-slot");
		assert.equal(getCoreToolSlotPolicy("demo").mode, "in-place-slot");
		assert.equal(getCoreToolSlotPolicy("show_image").mode, "hydrate-slot");
		assert.equal(isCoreInPlaceSlotTool("visual"), true);
		assert.equal(isCoreInPlaceSlotTool("demo"), true);
		assert.equal(isCoreInPlaceSlotTool("show_image"), false);

		for (const nonVisual of ["research", "pdf", "quiz", "probe", "read", "ls", "grep", "plan_init", "send_to_user"]) {
			assert.equal(CORE_TOOL_SLOTS[nonVisual]?.mode, "none", `${nonVisual} must be explicitly excluded`);
			assert.equal(isCoreInPlaceSlotTool(nonVisual), false);
		}
		assert.equal(getCoreToolSlotPolicy("unknown_future_tool").mode, "none");
		assert.equal(CORE_FENCE_SLOTS.mermaid?.mode, "stream-slot");
		assert.equal(getCoreFenceSlotPolicy("mermaid").preset, "diagram");
		assert.equal(getCoreFenceSlotPolicy("python").mode, "none");
	});

	it("uses fluid clamp/rem/dvh tokens and aspect ratios without hardcoded pixel locks", () => {
		for (const [preset, spec] of Object.entries(ARTIFACT_SLOT_PRESET_SPECS)) {
			assert.doesNotMatch(spec.minHeight, /\dpx\b/, `${preset} minHeight should not hardcode px`);
			if (spec.maxHeight) assert.doesNotMatch(spec.maxHeight, /\dpx\b/, `${preset} maxHeight should not hardcode px`);
		}
		for (const [size, spec] of Object.entries(DEMO_SIZE_SPECS)) {
			assert.doesNotMatch(spec.minHeight, /\dpx\b/, `demo size ${size} should not hardcode px`);
		}
		assert.equal(VISUAL_ASPECT_SPECS.square.cssRatio, "1 / 1");
		assert.equal(VISUAL_ASPECT_SPECS.landscape.cssRatio, "16 / 10");
		assert.equal(VISUAL_ASPECT_SPECS.wide.cssRatio, "5 / 2");
		assert.equal(VISUAL_ASPECT_SPECS.portrait.cssRatio, "4 / 5");
		assert.equal(pxToRem(320), "20rem");
	});

	it("resolves slot geometry with deterministic precedence and mobile-safe bounds", () => {
		// 1. Exact natural image dimensions win over semantic hints
		const exact = resolveArtifactSlotGeometry({
			preset: "visual",
			aspect: "wide",
			naturalWidth: 640,
			naturalHeight: 640,
		});
		assert.equal(exact.aspectRatio, "1");
		assert.equal(exact.minHeight, undefined);
		assert.equal(exact.maxWidth, "min(100%, 40rem, calc(var(--lh-slot-max-h, 60dvh) * 1))");
		assert.equal(exact.captionReserve, true);

		// 2. Semantic aspect for visual (e.g. square chessboard) caps maxWidth to viewBox.width (40rem) & 60dvh
		const squareVisual = resolveArtifactSlotGeometry({ preset: "visual", aspect: "square" });
		assert.equal(squareVisual.aspectRatio, "1 / 1");
		assert.equal(squareVisual.minHeight, undefined);
		assert.equal(squareVisual.maxWidth, "min(100%, 40rem, calc(var(--lh-slot-max-h, 60dvh) * 1))");
		assert.equal(squareVisual.captionReserve, true);

		// 3. Measured height (e.g. persisted demo height) converts to relative rem and clamps safely
		const measuredDemo = resolveArtifactSlotGeometry({ preset: "demo", size: "compact", measuredHeightPx: 480 });
		assert.equal(measuredDemo.minHeight, "30rem");
		assert.equal(measuredDemo.aspectRatio, undefined);
		assert.equal(measuredDemo.captionReserve, false);

		// 4. Semantic demo size band
		const tallDemo = resolveArtifactSlotGeometry({ preset: "demo", size: "tall" });
		assert.equal(tallDemo.minHeight, DEMO_SIZE_SPECS.tall.minHeight);

		// 5. Preset fallback for diagram & score
		const diagram = resolveArtifactSlotGeometry({ preset: "diagram" });
		assert.equal(diagram.minHeight, ARTIFACT_SLOT_PRESET_SPECS.diagram.minHeight);
		assert.equal(diagram.captionReserve, false);
	});

	it("reads optional aspect, size, and source dimension hints cleanly from tool input", () => {
		assert.deepEqual(
			readToolSlotHints({ brief: "chessboard", aspect: "square", sourceWidth: 800, sourceHeight: 600 }),
			{ aspect: "square", naturalWidth: 800, naturalHeight: 600 },
		);
		assert.deepEqual(
			readToolSlotHints({ title: "Oscillator", size: "tall", aspect: "invalid" }),
			{ size: "tall" },
		);
		assert.deepEqual(readToolSlotHints(null), {});
	});

	it("aligns artifact reveal duration with MOTION_CONTRACT", () => {
		assert.equal(MOTION_CONTRACT.durationMs.artifactReveal, 240);
		assert.ok(MOTION_CONTRACT.durationMs.artifactReveal <= MOTION_CONTRACT.durationMs.open);
	});
});

describe("ChalkWaveSlot presentation states", () => {
	it("renders aspect-locked pending slot with caption reservation and zero px locks", () => {
		const html = renderToStaticMarkup(
			<ChalkWaveSlot preset="visual" aspect="square" loaded={false} />,
		);
		assert.match(html, /data-slot-preset="visual"/);
		assert.match(html, /data-slot-aspect="square"/);
		assert.match(html, /data-loaded="false"/);
		assert.match(html, /aspect-ratio:1 \/ 1/);
		assert.match(html, /data-slot-caption-reserve="true"/);
		assert.doesNotMatch(html, /style="[^"]*\dpx/);
	});

	it("pauses mist animation and drops spinner when held behind an open check", () => {
		const html = renderToStaticMarkup(
			<ChalkWaveSlot
				preset="visual"
				aspect="square"
				loaded={false}
				paused
				label="Figure ready — we'll look at it right after this check."
			/>,
		);
		assert.match(html, /data-paused="true"/);
		assert.match(html, /is-paused/);
		assert.match(html, /Figure ready — we&#x27;ll look at it right after this check\./);
		assert.doesNotMatch(html, /aria-busy="true"/);
		assert.doesNotMatch(html, /braille-frame/);
	});

	it("crossfades cleanly to loaded state and drops caption reserve spacer", () => {
		const html = renderToStaticMarkup(
			<ChalkWaveSlot preset="visual" aspect="square" loaded>
				<div data-testid="real-figure">Figure content</div>
			</ChalkWaveSlot>,
		);
		assert.match(html, /data-loaded="true"/);
		assert.match(html, /is-loaded/);
		assert.match(html, /data-testid="real-figure"/);
		assert.doesNotMatch(html, /data-slot-caption-reserve/);
	});
});

describe("Phase 3 — Upfront Dimension Negotiation (visual aspect, demo size + measuredHeight, annotated images)", () => {
	it("validates optional aspect on visualInputSchema and optional size on demoInputSchema", () => {
		assert.equal(Value.Check(visualInputSchema, { brief: "unit circle" }), true);
		for (const aspect of ["landscape", "square", "wide", "portrait"]) {
			assert.equal(Value.Check(visualInputSchema, { brief: "chessboard", aspect }), true);
		}
		assert.equal(Value.Check(visualInputSchema, { brief: "chessboard", aspect: "ultrawide" }), false);

		assert.equal(Value.Check(demoInputSchema, { title: "Wave", brief: "simulate" }), true);
		for (const size of ["compact", "standard", "tall"]) {
			assert.equal(Value.Check(demoInputSchema, { title: "Wave", brief: "simulate", size }), true);
		}
		assert.equal(Value.Check(demoInputSchema, { title: "Wave", brief: "simulate", size: "giant" }), false);
	});

	it("forwards requested aspect into visualMaker prompt and defaults to landscape", async () => {
		const capturedPrompts: string[] = [];
		const makeEngine = (svg: string): PiEngine => {
			const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("write_svg", { svg })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxToolCall("render_svg", {})], { stopReason: "toolUse" }),
				fauxAssistantMessage("Clean figure."),
			]);
			return {
				model: faux.getModel(),
				streamFn: (model, context, options) => {
					const firstUser = context.messages.find((m) => m.role === "user");
					if (firstUser) {
						capturedPrompts.push(messageTextOf(firstUser.content));
					}
					return faux.streamSimple(model, context, options);
				},
			};
		};
		const tinyPng = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZcAAAAASUVORK5CYII=",
			"base64",
		);
		const headless: HeadlessApi = {
			available: () => true,
			unavailableReason: () => null,
			runDemo: async () => ({ consoleErrors: [], pageErrors: [], failedRequests: [], ok: true }),
			renderSvg: async () => tinyPng,
			renderPdfPages: async () => [],
		};

		await runVisualMaker(
			{ brief: "8x8 chessboard", aspect: "square" },
			{ engine: makeEngine(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"></svg>`), headless },
		);
		assert.match(capturedPrompts[0]!, /square \(1 \/ 1, recommended viewBox 640×640\)/);

		capturedPrompts.length = 0;
		await runVisualMaker(
			{ brief: "default plot" },
			{ engine: makeEngine(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"></svg>`), headless },
		);
		assert.match(capturedPrompts[0]!, /landscape \(16 \/ 10, recommended viewBox 800×500\)/);
	});

	it("forwards requested size into demoBuilder prompt and persists measuredHeight on DemoResult", async () => {
		const capturedPrompts: string[] = [];
		const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("write_demo", { html: "<!doctype html><body><canvas></canvas></body>" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxToolCall("run_demo", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage("Ready to sweep."),
		]);
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (model, context, options) => {
				const firstUser = context.messages.find((m) => m.role === "user");
				if (firstUser) {
					capturedPrompts.push(messageTextOf(firstUser.content));
				}
				return faux.streamSimple(model, context, options);
			},
		};
		const headless: HeadlessApi = {
			available: () => true,
			unavailableReason: () => null,
			runDemo: async () => ({
				consoleErrors: [],
				pageErrors: [],
				failedRequests: [],
				measuredHeight: 512,
				ok: true,
			}),
			renderSvg: async () => Buffer.alloc(0),
			renderPdfPages: async () => [],
		};

		const result = await runDemoBuilder(
			{ title: "Double Pendulum", brief: "Simulate phase space", size: "tall" },
			{ engine, headless },
		);
		assert.match(capturedPrompts[0]!, /tall \(~36rem tall/);
		assert.equal(result.measuredHeight, 512);
		assert.equal(result.tested, true);
	});

	it("boots DemoOutputCard iframe at persisted measuredHeight in rem and falls back to fluid size token", () => {
		const withMeasured = renderToStaticMarkup(
			<DemoOutputCard
				output={{
					title: "Oscillator",
					html: "<!doctype html><body>Hi</body>",
					tested: true,
					measuredHeight: 480,
				}}
				size="compact"
				embeddedInSlot
			/>,
		);
		assert.match(withMeasured, /data-testid="demo-iframe"/);
		assert.match(withMeasured, /height:30rem/, "480px persisted height converts to 30rem");
		assert.doesNotMatch(withMeasured, /height:\d+px/);

		const withoutMeasured = renderToStaticMarkup(
			<DemoOutputCard
				output={{
					title: "Slider",
					html: "<!doctype html><body>Hi</body>",
					tested: true,
				}}
				size="compact"
				embeddedInSlot
			/>,
		);
		assert.match(withoutMeasured, /--lh-stage-compact-h/);
		assert.doesNotMatch(withoutMeasured, /height:\d+px/);
	});

	it("merges host-probed sourceWidth/sourceHeight from job.input into pending VisualCard ExhibitStage band on frame 0", () => {
		const runningAnnotatedJob: JobRecord = {
			id: "job_ann_1",
			chatId: "c1",
			toolCallId: "tc_ann_1",
			kind: "visual",
			status: "running",
			activity: "annotating image",
			input: { brief: "mark resistor R1", image: "circuit.png", sourceWidth: 1200, sourceHeight: 400 },
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const part = {
			type: "tool-visual",
			toolCallId: "tc_ann_1",
			state: "output-available",
			// Live tool call input from the model has no pixel dims — job.input carries them.
			input: { brief: "mark resistor R1", image: "circuit.png" },
			output: {},
		} as never;

		const html = renderToStaticMarkup(
			<JobsContext.Provider value={[runningAnnotatedJob]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<VisualCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(html, /data-testid="dispatch-card"/);
		assert.match(html, /data-exhibit-stage=""/);
		assert.match(html, /data-exhibit-kind="figure"/);
		assert.match(html, /data-stage-band="compact"/, "1200x400 (3:1) learner photo resolves compact stage band on frame 0");
		assert.match(html, /data-stage-sizing="fixed-band"/);
		assert.match(html, /--lh-stage-compact-h/);
	});

	it("probeLearnerImageDimensions extracts PNG header dimensions without decoding pixels and returns null safely on invalid files", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lh-probe-dims-"));
		try {
			const pngPath = path.join(dir, "board.png");
			await fs.writeFile(pngPath, syntheticPngHeader(960, 720));
			const dims = await probeLearnerImageDimensions(pngPath);
			assert.deepEqual(dims, { width: 960, height: 720 });

			const txtPath = path.join(dir, "notes.txt");
			await fs.writeFile(txtPath, "not an image");
			assert.equal(await probeLearnerImageDimensions(txtPath), null);
			assert.equal(await probeLearnerImageDimensions(path.join(dir, "missing.png")), null);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});

describe("Phase 4 — Zero-CLS Hydration across SubmittedImages, ImageCard, VisualOutputCard & MermaidInline", () => {
	it("dehydrateImages stores & emits natural width/height, rehydrateImages strips them for LLM payloads, and enrichBlobDimensions backfills legacy blobs", async () => {
		const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "lh-blob-dims-"));
		try {
			const pngBase64 = syntheticPngHeader(800, 600).toString("base64");
			withDb((db, dir) => {
				const raw = {
					id: "m1",
					role: "user",
					content: [{ type: "image", mimeType: "image/png", data: pngBase64 }],
				};
				const dehydrated = dehydrateImages(db, dir, raw) as {
					content: Array<{ type: string; data: string; blobId?: string; width?: number; height?: number }>;
				};
				const img = dehydrated.content[0]!;
				assert.equal(img.data, "");
				assert.ok(img.blobId && /^[a-f0-9]{64}$/.test(img.blobId));
				assert.equal(img.width, 800);
				assert.equal(img.height, 600);

				// LLM rehydration strips blobId, width, height to preserve strict ImageContent shape
				const rehydrated = rehydrateImages(db, dir, dehydrated, true) as {
					content: Array<{ type: string; data: string; blobId?: string; width?: number; height?: number }>;
				};
				assert.equal(rehydrated.content[0]!.data, pngBase64);
				assert.equal("blobId" in rehydrated.content[0]!, false);
				assert.equal("width" in rehydrated.content[0]!, false);
				assert.equal("height" in rehydrated.content[0]!, false);

				// Simulate a legacy pre-Phase-4 record: null dimensions in blobs table and JSON without width/height
				db.prepare(`UPDATE blobs SET width = NULL, height = NULL WHERE sha256 = ?`).run(img.blobId);
				const legacyRow = {
					id: "m_legacy",
					role: "user",
					content: [{ type: "image", mimeType: "image/png", data: "", blobId: img.blobId }],
				};
				const enriched = enrichBlobDimensions(db, dir, legacyRow) as {
					content: Array<{ width?: number; height?: number }>;
				};
				assert.equal(enriched.content[0]!.width, 800);
				assert.equal(enriched.content[0]!.height, 600);

				// Verify SQLite blobs table was backfilled so future reads skip disk IO
				const row = db.prepare(`SELECT width, height FROM blobs WHERE sha256 = ?`).get(img.blobId) as {
					width: number | null;
					height: number | null;
				};
				assert.deepEqual({ ...row }, { width: 800, height: 600 });
			}, dataDir);
		} finally {
			closeWorkbenchDb(dataDir);
			await fs.rm(dataDir, { recursive: true, force: true });
		}
	});

	it("SubmittedImages wraps async blobId uploads in an aspect-locked ChalkWaveSlot with exact fluid width and zero px locks", () => {
		const blobId = "a".repeat(64);
		const html = renderToStaticMarkup(
			<SubmittedImages
				images={[{ type: "image", mimeType: "image/png", data: "", blobId, width: 800, height: 400 }]}
			/>,
		);
		assert.match(html, /data-testid="submitted-image-slot"/);
		assert.match(html, /data-loaded="false"/);
		assert.match(html, /aspect-ratio:800 \/ 400/);
		assert.match(html, /width="800"/);
		assert.match(html, /height="400"/);
		assert.match(html, /\/api\/blobs\/a{64}/);
		assert.doesNotMatch(html, /60vh|style="[^"]*\dpx/);
	});

	it("ImageCard and annotated VisualOutputCard render a persistent ExhibitStage with fluid stage-band sizing and frame-0 rail while hydrating", () => {
		const snapshotId = "b".repeat(64);
		const chatActions = {
			chatId: "c1",
			syncFromServer: async () => {},
			sendText: () => {},
			openSetup: () => {},
		};
		const imgHtml = renderToStaticMarkup(
			<ChatActionsContext.Provider value={chatActions}>
				<ImageCard
					part={{
						type: "tool-show_image",
						toolCallId: "tc_img_1",
						state: "output-available",
						input: {},
						output: { snapshotId, mimeType: "image/png", path: "diagram.png", width: 640, height: 480 },
					} as never}
				/>
			</ChatActionsContext.Provider>,
		);
		assert.match(imgHtml, /data-testid="image-card-loading"/);
		assert.match(imgHtml, /data-exhibit-stage=""/);
		assert.match(imgHtml, /data-exhibit-kind="image"/);
		assert.match(imgHtml, /data-stage-band="standard"/);
		assert.match(imgHtml, /data-stage-sizing="fixed-band"/);
		assert.match(imgHtml, /data-loaded="false"/);
		assert.match(imgHtml, /data-exhibit-rail=""/);
		assert.doesNotMatch(imgHtml, /style="[^"]*\dpx/);

		const annHtml = renderToStaticMarkup(
			<ChatActionsContext.Provider value={chatActions}>
				<VisualOutputCard
					output={{
						svg: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"></svg>`,
						image: { path: "board.png", snapshotId },
					}}
				/>
			</ChatActionsContext.Provider>,
		);
		assert.match(annHtml, /data-testid="visual-card-loading"/);
		assert.match(annHtml, /data-exhibit-stage=""/);
		assert.match(annHtml, /data-exhibit-kind="figure"/);
		assert.match(annHtml, /data-stage-band="standard"/);
		assert.match(annHtml, /data-stage-sizing="fixed-band"/);
		assert.match(annHtml, /data-loaded="false"/);
		assert.match(annHtml, /data-exhibit-rail=""/);
		assert.doesNotMatch(annHtml, /style="[^"]*\dpx/);
	});

	it("MermaidInline renders settled diagrams inside a single persistent loaded ExhibitStage wrapper", () => {
		const html = renderToStaticMarkup(
			<MessageResponse mode="static">{"```mermaid\ngraph TD\nA --> B\n```"}</MessageResponse>,
		);
		assert.match(html, /data-testid="md-mermaid"/);
		assert.match(html, /data-exhibit-stage=""/);
		assert.match(html, /data-exhibit-kind="diagram"/);
		assert.match(html, /data-stage-band="compact"/);
		assert.match(html, /data-stage-sizing="min-band"/);
		assert.match(html, /data-loaded="true"/);
		assert.match(html, /data-streamdown="mermaid"/);
		assert.match(html, /data-exhibit-rail=""/);
		assert.match(html, /data-testid="md-copy"/);
		assert.match(html, /data-testid="md-mermaid-download"/);
	});
});

describe("Phase 5 — Centralized Plugin SDK Slot Signup, Host-Owned ChalkWaveSlot & Height-Memory LRU", () => {
	it("parsePluginManifest validates optional codeBlocks slot metadata and rejects invalid presets or duplicates", () => {
		const parsed = parsePluginManifest(
			{
				apiVersion: 1,
				id: "rich-code-blocks",
				name: "Rich code blocks",
				version: "0.1.0",
				minAppVersion: "0.4.1",
				main: "main.js",
				codeBlocks: [
					{ language: "tikz", slot: "diagram", label: "Diagram", pendingLabel: "Sketching diagram…" },
					{ language: "abc", slot: "score", label: "Score", pendingLabel: "Notating score…" },
				],
			},
			"rich-code-blocks",
			"1.0.0-beta",
		);
		assert.equal(parsed.codeBlocks?.length, 2);
		assert.equal(parsed.codeBlocks?.[0]?.language, "tikz");
		assert.equal(parsed.codeBlocks?.[0]?.slot, "diagram");
		assert.equal(parsed.codeBlocks?.[1]?.pendingLabel, "Notating score…");

		assert.throws(
			() =>
				parsePluginManifest(
					{
						apiVersion: 1,
						id: "bad-slot",
						name: "Bad",
						version: "0.1.0",
						minAppVersion: "0.4.1",
						main: "main.js",
						codeBlocks: [{ language: "tikz", slot: "invalid-preset" }],
					},
					"bad-slot",
					"1.0.0-beta",
				),
			/Invalid manifest codeBlocks slot preset/,
		);
		assert.throws(
			() =>
				parsePluginManifest(
					{
						apiVersion: 1,
						id: "dup-lang",
						name: "Dup",
						version: "0.1.0",
						minAppVersion: "0.4.1",
						main: "main.js",
						codeBlocks: [{ language: "tikz" }, { language: "tikz" }],
					},
					"dup-lang",
					"1.0.0-beta",
				),
			/Duplicate manifest codeBlocks language/,
		);
	});

	it("bounded height-memory LRU stores relative rem values, refreshes recency, and clears cleanly", () => {
		resetCodeBlockHeightCache();
		const storage = new Map<string, string>();
		const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const savedDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				localStorage: {
					getItem: (k: string) => storage.get(k) ?? null,
					setItem: (k: string, v: string) => { storage.set(k, v); },
					removeItem: (k: string) => { storage.delete(k); },
				},
			},
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: { documentElement: {} },
		});
		try {
			assert.equal(getCachedCodeBlockHeightRem("tikz", "\\draw (0,0)--(1,1);"), undefined);
			const savedRem = rememberCodeBlockHeightPx("tikz", "\\draw (0,0)--(1,1);", 320);
			assert.equal(savedRem, 20);
			assert.equal(getCachedCodeBlockHeightRem("tikz", "\\draw (0,0)--(1,1);"), 20);
			// Different source hashes independently
			assert.equal(getCachedCodeBlockHeightRem("tikz", "\\draw (0,0)--(2,2);"), undefined);
			// Out-of-bounds tiny/huge measurements are ignored
			assert.equal(rememberCodeBlockHeightPx("tikz", "tiny", 10), undefined);
		} finally {
			resetCodeBlockHeightCache();
			if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
			else Reflect.deleteProperty(globalThis, "window");
			if (savedDoc) Object.defineProperty(globalThis, "document", savedDoc);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("host-owned PluginCodeBlock holds a ChalkWaveSlot while async compilation runs and crossfades in-place once mount resolves", async () => {
		resetCodeBlockHeightCache();
		const dom = parseHTML("<html><head></head><body><div id='slot-root'></div></body></html>");
		const keys = ["window", "self", "document", "HTMLElement", "Element", "Node", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT"] as const;
		const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		const storage = new Map<string, string>();
		const win = Object.assign(dom.window, {
			localStorage: {
				getItem: (k: string) => storage.get(k) ?? null,
				setItem: (k: string, v: string) => { storage.set(k, v); },
				removeItem: (k: string) => { storage.delete(k); },
			},
		});
		Object.assign(globalThis, {
			window: win,
			self: win,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			MutationObserver: dom.window.MutationObserver,
			IS_REACT_ACT_ENVIRONMENT: true,
			requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0),
			cancelAnimationFrame: (id: number) => clearTimeout(id),
		});

		let resolveCompile!: () => void;
		const compilePromise = new Promise<void>((res) => { resolveCompile = res; });
		const pluginInfo: PluginInfo = {
			id: "slot-plugin",
			origin: "community",
			enabled: true,
			status: "active",
			revision: "rev-1",
			manifest: {
				apiVersion: 1,
				id: "slot-plugin",
				name: "Slot plugin",
				version: "1.0.0",
				minAppVersion: "0.4.1",
				main: "main.js",
				codeBlocks: [{ language: "tikz", slot: "diagram", label: "Diagram", pendingLabel: "Sketching diagram…" }],
			},
		};
		win.__lhPluginWindow = createPluginWindowOwner({
			reservedCodeBlockLanguages: ["mermaid"],
			reservedToolNames: reservedToolRendererNames(),
			fetch: async () => Response.json({ plugins: [pluginInfo], directory: "/fixture/plugins" }),
			importModule: async () => ({
				activate(ctx) {
					ctx.registerCodeBlock({
						language: "tikz",
						slot: { preset: "diagram", label: "Sketching diagram…" },
						async mount(container, block) {
							if (block.incomplete) return;
							await compilePromise;
							const svg = container.ownerDocument.createElement("svg");
							svg.setAttribute("data-testid", "compiled-tikz");
							container.appendChild(svg);
						},
					});
				},
			}),
			pathname: () => "/",
			navigate() {},
		});
		const owner = win.__lhPluginWindow;
		const root = createRoot(dom.document.querySelector("#slot-root")!);
		const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, async prefetch() {} };
		const connect = (): NotifySource => ({ close() {}, onOpen() {}, onEvent() {} });

		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value="/">
							<ServerEventsProvider connect={connect}>
								<PluginsProvider>
									<PluginCodeBlock
										language="tikz"
										source="\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}"
										meta=""
										incomplete={false}
										fallback={<pre>raw</pre>}
									/>
								</PluginsProvider>
							</ServerEventsProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
			});

			// While async compilePromise is pending, the host-owned ExhibitStage stays unloaded with label
			const slotBefore = dom.document.querySelector('[data-testid="plugin-code-block-slot"]');
			assert.ok(slotBefore, "host ExhibitStage mounts around opted-in code block");
			assert.equal(slotBefore.getAttribute("data-exhibit-stage"), "");
			assert.equal(slotBefore.getAttribute("data-exhibit-kind"), "plugin");
			assert.equal(slotBefore.getAttribute("data-loaded"), "false");
			assert.equal(slotBefore.getAttribute("data-stage-band"), "compact");
			assert.match(slotBefore.textContent ?? "", /Sketching diagram…/);

			// Once mount() resolves, the host flips the exact same stage to loaded="true" and wires Copy + Download
			await act(async () => {
				resolveCompile();
				await new Promise((r) => setTimeout(r, 20));
			});
			const slotAfter = dom.document.querySelector('[data-testid="plugin-code-block-slot"]');
			assert.equal(slotAfter?.getAttribute("data-loaded"), "true");
			assert.ok(dom.document.querySelector('[data-testid="compiled-tikz"]'));
			assert.ok(dom.document.querySelector('[data-testid="plugin-code-block-copy"]'));
			assert.ok(dom.document.querySelector('[data-testid="plugin-code-block-download"]'));
		} finally {
			resolveCompile();
			await act(async () => root.unmount());
			await owner.manager.dispose();
			resetCodeBlockHeightCache();
			for (const key of keys) {
				const d = saved.get(key);
				if (d) Object.defineProperty(globalThis, key, d);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("in-place plugin tool renderers opt into DispatchCard ChalkWaveSlot & deduplicate delivered steers", async () => {
		const dom = parseHTML("<html><head></head><body><div id='tool-root'></div></body></html>");
		const keys = ["window", "self", "document", "HTMLElement", "Element", "Node", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT"] as const;
		const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		Object.assign(globalThis, {
			window: dom.window,
			self: dom.window,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			MutationObserver: dom.window.MutationObserver,
			IS_REACT_ACT_ENVIRONMENT: true,
			requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0),
			cancelAnimationFrame: (id: number) => clearTimeout(id),
		});

		const pluginInfo: PluginInfo = {
			id: "plot-plugin",
			origin: "community",
			enabled: true,
			status: "active",
			revision: "rev-1",
			manifest: {
				apiVersion: 1,
				id: "plot-plugin",
				name: "Plot plugin",
				version: "1.0.0",
				minAppVersion: "0.4.1",
				main: "main.js",
			},
		};
		dom.window.__lhPluginWindow = createPluginWindowOwner({
			reservedCodeBlockLanguages: ["mermaid"],
			reservedToolNames: reservedToolRendererNames(),
			fetch: async () => Response.json({ plugins: [pluginInfo], directory: "/fixture/plugins" }),
			importModule: async () => ({
				activate(ctx) {
					ctx.registerToolRenderer({
						toolName: "custom_plot",
						backgroundPresentation: "plain",
						slot: {
							placement: "in-place",
							preset: "visual",
							label: "Plotting curve…",
							heldLabel: "Plot ready — we'll view it right after this check.",
						},
						mount(container) {
							container.textContent = "Rendered custom plot SVG";
						},
					});
				},
			}),
			pathname: () => "/",
			navigate() {},
		});
		const owner = dom.window.__lhPluginWindow;
		const root = createRoot(dom.document.querySelector("#tool-root")!);
		const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, async prefetch() {} };
		const connect = (): NotifySource => ({ close() {}, onOpen() {}, onEvent() {} });

		const dispatchPart = {
			type: "tool-custom_plot",
			toolCallId: "tc_plot_1",
			state: "output-available",
			input: { fn: "sin(x)" },
			result: { content: [{ type: "text" as const, text: "dispatched" }], details: { jobId: "j_plot", dispatched: true }, isError: false },
		};
		const runningJob: JobRecord = {
			id: "j_plot",
			chatId: "c1",
			toolCallId: "tc_plot_1",
			kind: "plugin",
			status: "running",
			activity: "plotting",
			plugin: { pluginId: "plot-plugin", toolName: "custom_plot", workerId: "w1", requestId: "r1", label: "Plotter" },
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};

		const assistantMsg: LhViewMessage = { id: "msg_a_plot", role: "assistant", parts: [dispatchPart as never] };
		const bgResult: PluginBackgroundResult = {
			pluginId: "plot-plugin",
			toolName: "custom_plot",
			input: { fn: "sin(x)" },
			text: "Plot complete",
			outcome: { id: "task_plot", status: "succeeded", result: { ok: true } },
		};
		const steerMsg = projectView([buildSubagentSteer({ id: "j_plot", kind: "plugin", toolCallId: "tc_plot_1" }, bgResult)])[0]!;
		const delivered = collectDeliveredVisualArtifacts([assistantMsg, steerMsg], new Set(["custom_plot"]));
		assert.equal(isDeliveredInPlaceSteer(steerMsg, delivered), true);

		try {
			// Running state -> host ChalkWaveSlot reserved in place
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value="/">
							<ServerEventsProvider connect={connect}>
								<PluginsProvider>
									<JobsContext.Provider value={[runningJob]}>
										<DeliveredArtifactsContext.Provider value={new Map()}>
											<ToolPartRenderer part={dispatchPart} />
										</DeliveredArtifactsContext.Provider>
									</JobsContext.Provider>
								</PluginsProvider>
							</ServerEventsProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
			});
			const runningSlot = dom.document.querySelector('[data-testid="dispatch-card"]');
			assert.ok(runningSlot);
			assert.equal(runningSlot.getAttribute("data-exhibit-stage"), "");
			assert.equal(runningSlot.getAttribute("data-exhibit-kind"), "plugin");
			assert.equal(runningSlot.getAttribute("data-stage-band"), "standard");
			assert.equal(runningSlot.getAttribute("data-loaded"), "false");

			// Delivered state -> crossfades custom plugin worker result in place inside the exact same slot
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value="/">
							<ServerEventsProvider connect={connect}>
								<PluginsProvider>
									<JobsContext.Provider value={[{ ...runningJob, status: "done", delivery: { kind: "result", status: "delivered" } }]}>
										<DeliveredArtifactsContext.Provider value={delivered}>
											<ToolPartRenderer part={dispatchPart} />
										</DeliveredArtifactsContext.Provider>
									</JobsContext.Provider>
								</PluginsProvider>
							</ServerEventsProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
				await new Promise((r) => setTimeout(r, 20));
			});
			const landedSlot = dom.document.querySelector('[data-testid="dispatch-plugin-slot"]');
			assert.ok(landedSlot);
			assert.equal(landedSlot.getAttribute("data-loaded"), "true");
			assert.match(dom.document.body.textContent ?? "", /Rendered custom plot SVG/);
		} finally {
			await act(async () => root.unmount());
			await owner.manager.dispose();
			for (const key of keys) {
				const d = saved.get(key);
				if (d) Object.defineProperty(globalThis, key, d);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});
});

describe("Phase 6 — Live Defect Cleanups (Visual/Demo 1:1 Parity, Fence Aspect Meta, Skip-Reveal, Idle Scroll Stillness, Dev Hide Details)", () => {
	it("1. Unifies VisualOutputCard on full-reading-width fixed-band ExhibitStage with object-contain centering and frame-0 rail", () => {
		const wideGeom = resolveArtifactSlotGeometry({ preset: "visual", aspect: "wide" });
		assert.equal(wideGeom.aspectRatio, "5 / 2");
		assert.equal(wideGeom.maxWidth, "min(100%, 53.125rem, calc(var(--lh-slot-max-h, 60dvh) * 2.5))");

		const defaultVisual = resolveArtifactSlotGeometry({ preset: "visual" });
		assert.equal(defaultVisual.aspectRatio, "16 / 10");
		assert.equal(defaultVisual.maxWidth, "min(100%, 50rem, calc(var(--lh-slot-max-h, 60dvh) * 1.6))");

		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><rect width="640" height="640"/></svg>`;
		const html = renderToStaticMarkup(<VisualOutputCard output={{ svg }} />);
		assert.match(html, /data-exhibit-stage=""/);
		assert.match(html, /data-stage-sizing="fixed-band"/);
		assert.match(html, /width="640"/);
		assert.match(html, /height="640"/);
		assert.match(html, /object-contain/);
		assert.match(html, /data-exhibit-rail=""/);
		assert.match(html, /min-h-10/);
	});

	it("2. Pre-renders full-reading-width DemoShell (ExhibitStage, zero -mx-[160px] wide-bleed) on frame 0 for pending demos", () => {
		const runningJob: JobRecord = {
			id: "job_demo_shell",
			chatId: "c1",
			toolCallId: "tc_demo_shell",
			kind: "demo",
			status: "running",
			activity: "building",
			input: { title: "4×4 Grid Parity Flipper", size: "compact" },
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const part = {
			type: "tool-demo",
			toolCallId: "tc_demo_shell",
			state: "output-available",
			input: { title: "4×4 Grid Parity Flipper", size: "compact" },
			output: {},
		} as never;

		const pendingHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[runningJob]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<DemoCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(pendingHtml, /data-testid="dispatch-card"/);
		assert.match(pendingHtml, /data-exhibit-stage=""/);
		assert.match(pendingHtml, /data-exhibit-kind="demo"/);
		assert.match(pendingHtml, /data-stage-band="compact"/);
		assert.match(pendingHtml, /\bw-full\b/);
		assert.doesNotMatch(pendingHtml, /-mx-\[160px\]/, "hardcoded -mx-[160px] wide-bleed is retired");
		assert.match(pendingHtml, /data-exhibit-rail=""/);
		assert.match(pendingHtml, /4×4 Grid Parity Flipper/);
		assert.match(pendingHtml, /--lh-stage-compact-h/);
	});

	it("3. Parses Markdown fence aspect metastring (```tikz square | wide | portrait | aspect=...) and locks cold ChalkWaveSlot aspect", () => {
		assert.deepEqual(parseFenceSlotMeta("square"), { aspect: "square" });
		assert.deepEqual(parseFenceSlotMeta("title=grid aspect=wide"), { aspect: "wide" });
		assert.deepEqual(parseFenceSlotMeta("portrait caption=tree"), { aspect: "portrait" });
		assert.deepEqual(parseFenceSlotMeta("aspect=\"landscape\""), { aspect: "landscape" });
		assert.deepEqual(parseFenceSlotMeta("title=plain"), {});
		assert.deepEqual(parseFenceSlotMeta(undefined), {});
	});

	it("4. Reveals finished job.result immediately in place when learner skips a quiz (hasActiveCheck === false) while staying Socratic when hasActiveCheck === true", () => {
		const finishedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><rect width="640" height="640"/></svg>`;
		const heldJob: JobRecord = {
			id: "job_skip_1",
			chatId: "c1",
			toolCallId: "tc_skip_1",
			kind: "visual",
			status: "done",
			delivery: { kind: "result", status: "pending" },
			activity: "finished",
			input: { brief: "knight graph", aspect: "square" },
			result: { svg: finishedSvg },
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const part = {
			type: "tool-visual",
			toolCallId: "tc_skip_1",
			state: "output-available",
			input: { brief: "knight graph", aspect: "square" },
			output: {},
		} as never;

		const baseActions = {
			chatId: "c1",
			syncFromServer: async () => {},
			sendText: () => {},
			openSetup: () => {},
		};

		// Active quiz open on dock -> stay calmly paused (Socratic safety)
		const pausedHtml = renderToStaticMarkup(
			<ChatActionsContext.Provider value={{ ...baseActions, hasActiveCheck: true }}>
				<JobsContext.Provider value={[heldJob]}>
					<DeliveredArtifactsContext.Provider value={new Map()}>
						<VisualCard part={part} />
					</DeliveredArtifactsContext.Provider>
				</JobsContext.Provider>
			</ChatActionsContext.Provider>,
		);
		assert.match(pausedHtml, /data-testid="dispatch-card-held"/);
		assert.match(pausedHtml, /data-paused="true"/);
		assert.doesNotMatch(pausedHtml, /data-testid="visual-card"/);

		// Quiz skipped (A2 dismissal pause, no active check on dock) -> reveal immediately in place
		const revealedHtml = renderToStaticMarkup(
			<ChatActionsContext.Provider value={{ ...baseActions, hasActiveCheck: false }}>
				<JobsContext.Provider value={[heldJob]}>
					<DeliveredArtifactsContext.Provider value={new Map()}>
						<VisualCard part={part} />
					</DeliveredArtifactsContext.Provider>
				</JobsContext.Provider>
			</ChatActionsContext.Provider>,
		);
		assert.match(revealedHtml, /data-testid="dispatch-visual-slot"/);
		assert.match(revealedHtml, /data-exhibit-stage=""/);
		assert.match(revealedHtml, /data-loaded="true"/);
		assert.match(revealedHtml, /data-testid="visual-svg"/);
		assert.doesNotMatch(revealedHtml, /data-testid="dispatch-card-held"/);
	});

	it("5. TranscriptViewportController Prime Reading Law freezes scrollTop on idle/settled height changes, compensates above-anchor settles, and yields on manual scroll", () => {
		// Idle settled Conversation: below-anchor late visual/demo/TikZ height change leaves scrollTop motionless
		assert.equal(
			computeAnchorCompensation({
				savedRelTop: 120,
				currentRelTop: 120,
				currentScrollTop: 840,
				maxScroll: 2400,
			}),
			840,
		);
		// Above-anchor late height growth (+180px): compensates scrollTop +180px pre-paint so visible text stays 0px motionless
		assert.equal(
			computeAnchorCompensation({
				savedRelTop: 120,
				currentRelTop: 300,
				currentScrollTop: 840,
				maxScroll: 2580,
			}),
			1020,
		);
		// Active streaming turn stays bolted in reading-turn (no auto-scroll hijack); explicit jump-bottom enters jumping; manual user scroll cancels immediately
		const staged = reduceTranscriptViewportState(createTranscriptViewportState(), {
			type: "user-send",
			hasStageTarget: true,
			expectingStream: true,
		});
		assert.equal(staged.phase, "turn-staging");
		const reading = reduceTranscriptViewportState(staged, { type: "stage-arrived", stillStreaming: true });
		assert.equal(reading.phase, "reading-turn");
		const jumping = reduceTranscriptViewportState(reading, { type: "jump-bottom" });
		assert.equal(jumping.phase, "jumping");
		const yielded = reduceTranscriptViewportState(jumping, {
			type: "user-scroll",
			direction: "up",
		});
		assert.equal(yielded.phase, "settled-reading");
	});

	it("6. SessionControlsPopover defaults details open in Developer Mode AND allows clicking 'Hide details' to close them", async () => {
		const dom = parseHTML("<html><head></head><body><div id='dev-popover-root'></div></body></html>");
		const keys = ["window", "self", "document", "HTMLElement", "Element", "Node", "CustomEvent", "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT"] as const;
		const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		const storage = new Map<string, string>();
		const win = Object.assign(dom.window, {
			localStorage: {
				getItem: (k: string) => storage.get(k) ?? null,
				setItem: (k: string, v: string) => { storage.set(k, v); },
				removeItem: (k: string) => { storage.delete(k); },
			},
			matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
		});
		Object.assign(globalThis, {
			window: win,
			self: win,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			CustomEvent: dom.window.CustomEvent,
			IS_REACT_ACT_ENVIRONMENT: true,
			requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0),
			cancelAnimationFrame: (id: number) => clearTimeout(id),
		});

		const root = createRoot(dom.document.querySelector("#dev-popover-root")!);
		try {
			await act(async () => {
				root.render(
					<GeneralPreferencesProvider initialGeneral={{ developerMode: true }}>
						<InteractionLayersProvider>
							<SessionControlsPopover
								chatId="chat_dev_toggle"
								kind="teach"
								defaultOpen
								initialModelSummary={{ modelId: "claude-sonnet-4", level: "high" }}
								contextTokens={42_000}
								cliContextWindow={{ model: "claude-code:claude-sonnet-4", tokens: 200_000 }}
								turns={[]}
							/>
						</InteractionLayersProvider>
					</GeneralPreferencesProvider>,
				);
			});

			const toggle = dom.document.querySelector<HTMLButtonElement>('[data-testid="session-more-details-toggle"]');
			assert.ok(toggle, "details toggle rendered");
			assert.equal(toggle.getAttribute("aria-expanded"), "true", "Developer Mode defaults details open");
			assert.match(toggle.textContent ?? "", /Hide details/);

			// Clicking "Hide details" MUST actually collapse details even while Developer Mode is ON
			await act(async () => {
				toggle.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
			});
			assert.equal(toggle.getAttribute("aria-expanded"), "false", "Hide details closes under Developer Mode");
			assert.match(toggle.textContent ?? "", /More details/);
		} finally {
			await act(async () => root.unmount());
			for (const key of keys) {
				const d = saved.get(key);
				if (d) Object.defineProperty(globalThis, key, d);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("7. Prober doctrine hands off immediately via probe_done when learner asks to skip probing or requests visuals/demos", async () => {
		const doctrine = await fs.readFile(
			path.resolve("src/agent/prompts/prober/10-probe-doctrine.md"),
			"utf8",
		);
		assert.match(doctrine, /skip probing/i);
		assert.match(doctrine, /hand off immediately via `probe_done`/i);
		assert.match(doctrine, /Teaching tools \(`visual`, `demo`, `plan_init`\)/);
	});
});

describe("Initiative 20 Phase 1 — Exhibit Stage Bands, Extended Plugin Manifests & Synchronous SSR Slot Reader", () => {
	it("exposes viewport- and column-bounded fluid stage band tokens without hardcoded pixel locks", async () => {
		for (const [band, token] of Object.entries(EXHIBIT_STAGE_BAND_TOKENS)) {
			assert.doesNotMatch(token, /\dpx\b/, `${band} token must not hardcode px`);
		}
		assert.match(EXHIBIT_STAGE_BAND_TOKENS.standard, /82vw/, "standard band caps mobile portrait letterboxing");
		assert.equal(CORE_TOOL_SLOTS.visual?.sizing, "fixed-band");
		assert.equal(CORE_TOOL_SLOTS.show_image?.sizing, "fixed-band");
		assert.equal(CORE_TOOL_SLOTS.demo?.sizing, "min-band");
		assert.equal(CORE_FENCE_SLOTS.mermaid?.band, "compact");
		assert.equal(CORE_FENCE_SLOTS.mermaid?.sizing, "min-band");

		const css = readGlobalsCss();
		for (const needle of [
			"--lh-stage-compact-h:",
			"--lh-stage-standard-h:",
			"--lh-stage-tall-h:",
			"--exhibit-canvas:",
			"--exhibit-paper-plate:",
			".lh-exhibit-viewport--fixed",
			".lh-exhibit-viewport--min",
			".lh-svg-dark-adapt",
			"saturate(1.18)",
		]) {
			assert.ok(css.includes(needle), `app/globals.css missing ${needle}`);
		}
	});

	it("resolveExhibitStageBand applies deterministic precedence across band, size, aspect, ratios (including 10:1 and 1:4), and presets", () => {
		assert.equal(resolveExhibitStageBand({ band: "tall", size: "compact", aspect: "wide" }), "tall");
		assert.equal(resolveExhibitStageBand({ size: "compact", aspect: "portrait" }), "compact");
		assert.equal(resolveExhibitStageBand({ aspect: "wide" }), "compact");
		assert.equal(resolveExhibitStageBand({ aspect: "landscape" }), "standard");
		assert.equal(resolveExhibitStageBand({ aspect: "square" }), "standard");
		assert.equal(resolveExhibitStageBand({ aspect: "portrait" }), "tall");

		// Extreme aspect ratios
		assert.equal(resolveExhibitStageBand({ naturalWidth: 1000, naturalHeight: 100 }), "compact");
		assert.equal(resolveExhibitStageBand({ aspectRatio: 2.1 }), "compact");
		assert.equal(resolveExhibitStageBand({ naturalWidth: 200, naturalHeight: 800 }), "tall");
		assert.equal(resolveExhibitStageBand({ aspectRatio: 0.85 }), "tall");
		assert.equal(resolveExhibitStageBand({ naturalWidth: 800, naturalHeight: 600 }), "standard");

		// Preset fallbacks
		assert.equal(resolveExhibitStageBand({ preset: "score" }), "compact");
		assert.equal(resolveExhibitStageBand({ preset: "diagram" }), "compact");
		assert.equal(resolveExhibitStageBand({ preset: "visual" }), "standard");
		assert.equal(resolveExhibitStageBand({}), "standard");
	});

	it("parsePluginManifest accepts additive band/sizing/presentation on codeBlocks and toolSlots while rejecting invalid values", () => {
		const parsed = parsePluginManifest(
			{
				apiVersion: 1,
				id: "lab-visuals",
				name: "Lab Visuals",
				version: "1.0.0",
				minAppVersion: "0.4.1",
				main: "main.js",
				codeBlocks: [
					{
						language: "circuit",
						slot: "diagram",
						band: "standard",
						sizing: "fixed-band",
						presentation: "stage",
						label: "Circuit",
						pendingLabel: "Drawing circuit…",
					},
				],
				toolSlots: [
					{
						toolName: "lab_scope",
						placement: "in-place",
						slot: "visual",
						band: "compact",
						sizing: "min-band",
						presentation: "stage",
						label: "Oscilloscope",
						pendingLabel: "Capturing trace…",
						heldLabel: "Trace ready — we'll inspect it after this check.",
					},
				],
			},
			"lab-visuals",
			"1.0.0-beta",
		);
		assert.equal(parsed.codeBlocks?.[0]?.band, "standard");
		assert.equal(parsed.codeBlocks?.[0]?.sizing, "fixed-band");
		assert.equal(parsed.codeBlocks?.[0]?.presentation, "stage");
		assert.equal(parsed.toolSlots?.length, 1);
		assert.equal(parsed.toolSlots?.[0]?.toolName, "lab_scope");
		assert.equal(parsed.toolSlots?.[0]?.placement, "in-place");
		assert.equal(parsed.toolSlots?.[0]?.band, "compact");
		assert.equal(parsed.toolSlots?.[0]?.sizing, "min-band");

		assert.throws(
			() =>
				parsePluginManifest(
					{
						apiVersion: 1,
						id: "bad-band",
						name: "Bad",
						version: "1.0.0",
						minAppVersion: "0.4.1",
						main: "main.js",
						codeBlocks: [{ language: "x", band: "huge" }],
					},
					"bad-band",
					"1.0.0-beta",
				),
			/Invalid manifest codeBlocks band/,
		);

		assert.throws(
			() =>
				parsePluginManifest(
					{
						apiVersion: 1,
						id: "dup-tool",
						name: "Dup",
						version: "1.0.0",
						minAppVersion: "0.4.1",
						main: "main.js",
						toolSlots: [{ toolName: "plot" }, { toolName: "plot" }],
					},
					"dup-tool",
					"1.0.0-beta",
				),
			/Duplicate manifest toolSlots toolName/,
		);
	});

	it("readPluginSlotManifestsFromDisk synchronously reads enabled core & community manifests without executing plugin code", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "lh-ssr-slots-"));
		try {
			const coreDir = path.join(tmp, "core-plugins");
			const dataDir = path.join(tmp, "data");
			const pluginsDir = path.join(dataDir, "plugins");
			await fs.mkdir(path.join(coreDir, "rich-code-blocks"), { recursive: true });
			await fs.mkdir(path.join(coreDir, "disabled-core"), { recursive: true });
			await fs.mkdir(path.join(pluginsDir, "community-plot", "dist"), { recursive: true });
			// Community package attempting to shadow a core ID must be ignored
			await fs.mkdir(path.join(pluginsDir, "rich-code-blocks", "dist"), { recursive: true });

			// Write intentionally broken backend.cjs to prove zero plugin JS execution happens during SSR manifest read
			await fs.writeFile(path.join(coreDir, "rich-code-blocks", "backend.cjs"), "throw new Error('MUST NEVER EXECUTE');");
			await fs.writeFile(
				path.join(coreDir, "rich-code-blocks", "manifest.json"),
				JSON.stringify({
					apiVersion: 1,
					id: "rich-code-blocks",
					name: "Rich code blocks",
					version: "0.1.0",
					minAppVersion: "0.4.1",
					main: "main.js",
					backend: "backend.cjs",
					codeBlocks: [{ language: "tikz", slot: "diagram", band: "compact", sizing: "min-band", label: "Diagram" }],
				}),
			);
			await fs.writeFile(
				path.join(coreDir, "disabled-core", "manifest.json"),
				JSON.stringify({
					apiVersion: 1,
					id: "disabled-core",
					name: "Disabled core",
					version: "0.1.0",
					minAppVersion: "0.4.1",
					main: "main.js",
					codeBlocks: [{ language: "ignored", slot: "diagram" }],
				}),
			);
			await fs.writeFile(
				path.join(pluginsDir, "community-plot", "dist", "manifest.json"),
				JSON.stringify({
					apiVersion: 1,
					id: "community-plot",
					name: "Community Plot",
					version: "1.0.0",
					minAppVersion: "0.4.1",
					main: "main.js",
					toolSlots: [{ toolName: "custom_plot", placement: "in-place", slot: "visual", band: "standard" }],
				}),
			);
			await fs.writeFile(
				path.join(pluginsDir, "rich-code-blocks", "dist", "manifest.json"),
				JSON.stringify({
					apiVersion: 1,
					id: "rich-code-blocks",
					name: "Shadow",
					version: "9.9.9",
					minAppVersion: "0.4.1",
					main: "main.js",
					codeBlocks: [{ language: "shadowed", slot: "diagram" }],
				}),
			);
			await fs.writeFile(
				path.join(dataDir, "plugins-state.json"),
				JSON.stringify({ version: 1, enabled: { "community-plot": true, "disabled-core": false } }),
			);

			const seeds = readPluginSlotManifestsFromDisk({
				directory: pluginsDir,
				core: {
					directory: coreDir,
					ids: ["rich-code-blocks", "disabled-core"],
					defaultEnabledIds: ["rich-code-blocks"],
				},
				appVersion: "1.0.0-beta",
			});

			assert.equal(seeds.length, 2);
			assert.equal(seeds[0]?.pluginId, "community-plot");
			assert.equal(seeds[0]?.toolSlots?.[0]?.toolName, "custom_plot");
			assert.equal(seeds[1]?.pluginId, "rich-code-blocks");
			assert.equal(seeds[1]?.codeBlocks?.[0]?.language, "tikz");
			assert.equal(seeds[1]?.codeBlocks?.[0]?.sizing, "min-band");
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
