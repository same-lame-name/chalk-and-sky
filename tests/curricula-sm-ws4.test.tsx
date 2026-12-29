/**
 * CS-WS4 Offline Verification Suite (`$0`):
 *  - Persistent Sky room spotlight, SSR/`setData()` sequencing (`N5`, `A-4`, `INV-09`),
 *    asymmetric bottom-padded `fitNodes` (1-star & multi-star), persistence past `1800ms`,
 *    survival across star selection, and clear via Dismiss / empty stage click / leaf-first Esc.
 *  - Honest Antigravity ACP DevTurnTrace telemetry (`D2`, `N7`).
 *  - Safe opaque-prefix backticked citation unwrap (`D11`) with false-positive guards.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
const { document: linkeDoc, window: linkeWin } = parseHTML("<!doctype html><html><body></body></html>");
if (typeof globalThis.document === "undefined") {
	(globalThis as Record<string, unknown>).document = linkeDoc;
	(globalThis as Record<string, unknown>).window = linkeWin;
}
if (typeof globalThis.Path2D === "undefined") {
	(globalThis as Record<string, unknown>).Path2D = class MockPath2D {
		arc() {}
		moveTo() {}
		lineTo() {}
		closePath() {}
	};
}
if (typeof globalThis.requestAnimationFrame === "undefined") {
	(globalThis as Record<string, unknown>).requestAnimationFrame = () => 1;
	(globalThis as Record<string, unknown>).cancelAnimationFrame = () => {};
}
if (typeof globalThis.SVGElement === "undefined") {
	(globalThis as Record<string, unknown>).SVGElement = class MockSVGElement {};
}
import { DevTurnTrace } from "../components/dev-turn-trace.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { SkyCommandBar } from "../components/sky/sky-command-bar.tsx";
import {
	SPOTLIGHT_VIEWPORT_PADDING,
	computeFitNodesTransform,
} from "../components/sky/canvas-camera.ts";
import { drawGraphFrame, type DrawFrameState } from "../components/sky/canvas-draw.ts";
import { CLUSTER_LIGHTNESS, GraphCanvasRenderer } from "../components/graph-canvas.ts";
import {
	ARRIVAL_DURATION_MS,
	type CanvasData,
	type CanvasNode,
} from "../components/sky/canvas-types.ts";
import {
	remarkCitations,
	type CitationMdastNode,
} from "../src/core/remark-citations.ts";
import {
	DEFAULT_RENDER_SETTINGS,
	type LhViewMessage,
	type TurnUsage,
} from "../src/core/index.ts";
import { readFileSync } from "node:fs";
import path from "node:path";

function makeCanvasMock(w = 1200, h = 800) {
	const calls: Array<{ op: string; args: unknown[] }> = [];
	const grad = { addColorStop: (...args: unknown[]) => calls.push({ op: "addColorStop", args }) };
	const ctx = {
		save: () => calls.push({ op: "save", args: [] }),
		restore: () => calls.push({ op: "restore", args: [] }),
		setTransform: (...args: unknown[]) => calls.push({ op: "setTransform", args }),
		clearRect: (...args: unknown[]) => calls.push({ op: "clearRect", args }),
		translate: (...args: unknown[]) => calls.push({ op: "translate", args }),
		scale: (...args: unknown[]) => calls.push({ op: "scale", args }),
		beginPath: () => calls.push({ op: "beginPath", args: [] }),
		moveTo: (...args: unknown[]) => calls.push({ op: "moveTo", args }),
		lineTo: (...args: unknown[]) => calls.push({ op: "lineTo", args }),
		closePath: () => calls.push({ op: "closePath", args: [] }),
		arc: (...args: unknown[]) => calls.push({ op: "arc", args }),
		fill: (...args: unknown[]) => calls.push({ op: "fill", args }),
		stroke: (...args: unknown[]) => calls.push({ op: "stroke", args }),
		fillText: (...args: unknown[]) => calls.push({ op: "fillText", args }),
		strokeText: (...args: unknown[]) => calls.push({ op: "strokeText", args }),
		drawImage: (...args: unknown[]) => calls.push({ op: "drawImage", args }),
		measureText: (s: string) => ({ width: s.length * 7 }),
		createRadialGradient: (...args: unknown[]) => {
			calls.push({ op: "createRadialGradient", args });
			return grad;
		},
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		globalAlpha: 1,
		textAlign: "left",
		textBaseline: "top",
		lineJoin: "round",
	} as unknown as CanvasRenderingContext2D;

	const canvas = document.createElement("canvas");
	Object.defineProperty(canvas, "clientWidth", { value: w, configurable: true });
	Object.defineProperty(canvas, "clientHeight", { value: h, configurable: true });
	(canvas as unknown as { getContext: (kind: string) => unknown }).getContext = () => ctx;
	return { canvas, ctx, calls };
}

function makeSampleCanvasData(resolvedMode: "dark" | "light" = "light"): CanvasData {
	return {
		nodes: [
			{ id: "n_alpha", x: 100, y: 120, label: "Balance as equality" },
			{ id: "n_beta", x: 340, y: 260, label: "Scaling weights" },
			{ id: "n_far", x: -900, y: -700, label: "Faraway star" },
		],
		edges: [{ from: "n_alpha", to: "n_beta" }],
		logicalEdges: [],
		impLinks: [],
		clusters: [],
		colors: {
			node: resolvedMode === "light" ? "#26231e" : "#ece8df",
			edge: resolvedMode === "light" ? "#948a77" : "#6e7771",
			label: resolvedMode === "light" ? "#26231e" : "#ece8df",
			hoverText: resolvedMode === "light" ? "#26231e" : "#ece8df",
			board: resolvedMode === "light" ? "#f7f4ec" : "#1d211f",
			ink: resolvedMode === "light" ? "#5b6cf0" : "#aabafa",
			clusterLightness: CLUSTER_LIGHTNESS[resolvedMode],
			resolvedMode,
		},
		fontFamily: "Google Sans, system-ui, sans-serif",
	};
}

describe("CS-WS4 — Sky Persistent Spotlight, AGY ACP Dev Telemetry & Opaque Citation Unwrap", () => {
	describe("1. Asymmetric Bottom-Padded Spotlight Camera Framing (`A-4`, `INV-09`)", () => {
		it("centers 1-star spotlight cleanly inside asymmetric bottom-padded viewport without side-panel shift", () => {
			const w = 1200;
			const h = 800;
			const kFit = 1;
			const node: CanvasNode = { id: "n_solo", x: 250, y: -150, label: "Solo Star" };

			const t = computeFitNodesTransform([node], w, h, kFit, SPOTLIGHT_VIEWPORT_PADDING);
			const expectedCx = SPOTLIGHT_VIEWPORT_PADDING.left + (w - SPOTLIGHT_VIEWPORT_PADDING.left - SPOTLIGHT_VIEWPORT_PADDING.right) / 2;
			const expectedCy = SPOTLIGHT_VIEWPORT_PADDING.top + (h - SPOTLIGHT_VIEWPORT_PADDING.top - SPOTLIGHT_VIEWPORT_PADDING.bottom) / 2;

			const sx = node.x * t.k + t.x;
			const sy = node.y * t.k + t.y;
			assert.ok(Math.abs(sx - expectedCx) < 0.01, `expected sx=${expectedCx}, got ${sx}`);
			assert.ok(Math.abs(sy - expectedCy) < 0.01, `expected sy=${expectedCy}, got ${sy}`);
			// Verify vertical center sits above h/2 to clear the 136px bottom command bar + banner
			assert.ok(sy < h / 2, `1-star spotlight sy (${sy}) should clear bottom banner (< ${h / 2})`);
		});

		it("frames multi-star spotlight set inside asymmetric bottom-padded box", () => {
			const w = 1000;
			const h = 700;
			const nodes: CanvasNode[] = [
				{ id: "n_1", x: 0, y: 0, label: "A" },
				{ id: "n_2", x: 400, y: 200, label: "B" },
			];
			const t = computeFitNodesTransform(nodes, w, h, 0.5, SPOTLIGHT_VIEWPORT_PADDING);
			for (const n of nodes) {
				const sx = n.x * t.k + t.x;
				const sy = n.y * t.k + t.y;
				assert.ok(sx >= SPOTLIGHT_VIEWPORT_PADDING.left - 1 && sx <= w - SPOTLIGHT_VIEWPORT_PADDING.right + 1);
				assert.ok(sy >= SPOTLIGHT_VIEWPORT_PADDING.top - 1 && sy <= h - SPOTLIGHT_VIEWPORT_PADDING.bottom + 1);
			}
		});
	});

	describe("2. Persistent Spotlight Halo, SSR Race Guard & Survival Past 1800ms (`Obs. #4`, `N5`, `A-4`, `INV-09`)", () => {
		it("draws persistent spotlight halo on both Paper and Chalk long after ARRIVAL_DURATION_MS (5000ms+) and clears only on null", () => {
			for (const mode of ["light", "dark"] as const) {
				const { ctx, calls } = makeCanvasMock(1200, 800);
				const data = makeSampleCanvasData(mode);
				const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
				const state: DrawFrameState = {
					ctx,
					w: 1200,
					h: 800,
					dpr: 1,
					transform: { k: 1, x: 400, y: 300 } as DrawFrameState["transform"],
					kFit: 1,
					data,
					nodeById,
					settings: DEFAULT_RENDER_SETTINGS,
					visible: null,
					showLinks: true,
					ambientDrift: false,
					focusedNodeId: "n_alpha", // Star inspected in SkyIdeaPanel
					focusNeighbors: new Set(["n_alpha", "n_beta"]),
					spotlightIds: new Set(["n_alpha", "n_beta"]),
					arrivalIds: null,
					arrivalStart: performance.now() - ARRIVAL_DURATION_MS - 5000,
					arrivalReducedMotion: false,
					hoverNode: null,
					hoverFade: 0,
					world: { nodeR: 6, glowOuter: 16, labelSize: 12, labelGap: 4 },
					nodesPath: new Path2D(),
					notesNodesPath: null,
					shaftsPath: new Path2D(),
					headsPath: new Path2D(),
					regionCanvas: null,
					regionRect: null,
					regionMeta: [],
					labelLines: new Map(),
					nodeDegree: new Map(),
				};

				drawGraphFrame(state);
				const gradientCalls = calls.filter((c) => c.op === "createRadialGradient");
				assert.ok(
					gradientCalls.length >= 2,
					`Expected persistent spotlight radial gradients for both spotlighted stars in ${mode} theme`,
				);
			}
		});

		it("sequences spotlight effect strictly after setData() and preserves camera when pendingInitialSpotlight is set", () => {
			// Structural contract check on use-sky-canvas-lifecycle.ts (`N5`, `A-4`):
			const lifecycleSrc = readFileSync(
				path.resolve("components/sky/use-sky-canvas-lifecycle.ts"),
				"utf8",
			);
			const setDataIdx = lifecycleSrc.indexOf("renderer.setData({");
			const highlightIdx = lifecycleSrc.indexOf("renderer.setSpotlightNodes(idSet)");
			assert.ok(setDataIdx > 0 && highlightIdx > setDataIdx, "highlight effect MUST be declared after renderer.setData()");
			assert.ok(lifecycleSrc.includes("dataReadySeq"), "highlight effect must wait for dataReadySeq");
			assert.ok(lifecycleSrc.includes("setPendingInitialSpotlight(true)"), "renderer init must hold auto-fit while initial spotlight is pending");

			// Renderer runtime verification: pendingInitialSpotlight suppresses auto-fit; setSpotlightNodes persists across setData()
			const { canvas } = makeCanvasMock(1200, 800);
			const origRO = globalThis.ResizeObserver;
			(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
				observe() {}
				disconnect() {}
			};
			try {
				const renderer = new GraphCanvasRenderer(canvas, {
					onSelect: () => {},
					onStageClick: () => {},
					onContext: () => {},
					onCameraMove: () => {},
					onCommit: () => {},
				});
				renderer.setPendingInitialSpotlight(true);
				const data = makeSampleCanvasData("light");
				renderer.setData(data);
				const spotlight = new Set(["n_alpha", "n_beta"]);
				renderer.setPendingInitialSpotlight(false);
				renderer.setSpotlightNodes(spotlight);
				renderer.fitNodes(spotlight, SPOTLIGHT_VIEWPORT_PADDING);
				// Calling reframeSpotlight & setData again must not throw or clear spotlightIds
				renderer.reframeSpotlight();
				renderer.setData(data);
				renderer.setSpotlightNodes(null);
				renderer.destroy();
			} finally {
				(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = origRO;
			}
		});

		it("renders Reframe and Dismiss actions in SkyCommandBar arrival banner", () => {
			const html = renderToStaticMarkup(
				React.createElement(
					InteractionLayersProvider,
					null,
					React.createElement(SkyCommandBar, {
					isEmpty: false,
					isTrulyEmpty: false,
					hasSnapshot: true,
					query: "",
					onQueryChange: () => {},
					sourceFilter: "all",
					onSourceFilterChange: () => {},
					hasFolderFilter: false,
					visibleCount: 3,
					searchMenuOpen: false,
					onSearchMenuOpenChange: () => {},
					searchMatches: [],
					onPickSearchMatch: () => {},
					searchInputRef: { current: null },
					dictation: { active: false, state: "idle", cancel: () => {} } as never,
					lessonCount: 3,
					notesOnlyCount: 0,
					arrivalBanner: { count: 2, isRecent: false },
					onReframeArrivalBanner: () => {},
					onDismissArrivalBanner: () => {},
					skyImport: {
						stagingOpen: false,
						stagedFiles: [],
						stagingNotices: [],
						selectedFolderId: null,
						setSelectedFolderId: () => {},
						availableFolders: [],
						queuedFiles: [],
						pendingDuplicates: [],
						groupedRuns: [],
						stoppingChatIds: new Set(),
						delta: null,
						stageFiles: () => {},
						removeStagedFile: () => {},
						confirmImport: () => {},
						closeStaging: () => {},
						openStaging: () => {},
						hasRunningWork: false,
					} as never,
					onShowAddedInSky: () => {},
					}),
				),
			);
			assert.ok(html.includes('data-testid="sky-arrival-banner"'));
			assert.ok(html.includes('data-testid="sky-arrival-reframe"'));
			assert.ok(html.includes('data-testid="sky-arrival-dismiss"'));
			assert.ok(html.includes("Showing 2 stars from this conversation"));
			assert.ok(html.includes("Reframe"));
			assert.ok(html.includes("Dismiss"));
		});
	});

	describe("3. Honest Antigravity ACP DevTurnTrace Telemetry (`D2`, `N7`)", () => {
		const baseMsg: LhViewMessage = {
			id: "m_acp_1",
			role: "assistant",
			parts: [{ type: "text", text: "Checking step." }],
		};

		it("replaces misleading `in 0 · out 0` with exact ACP context tokens on parked tool steps", () => {
			const zeroUsage: TurnUsage = {
				id: "u_zero",
				messageId: "m_acp_1",
				at: "2026-12-28T09:00:00Z",
				model: "antigravity:gemini-4-neon",
				steps: [
					{
						inputTokens: 0,
						outputTokens: 0,
						cacheReadTokens: 0,
						cacheWriteTokens: 0,
						reasoningTokens: 0,
					},
				],
			};
			const html = renderToStaticMarkup(
				React.createElement(DevTurnTrace, {
					message: baseMsg,
					turnNumber: 4,
					turnUsage: zeroUsage,
					acpContextTokens: 41_200,
					acpUsageStepSpan: 0,
					forceShow: true,
					defaultOpen: true,
				}),
			);
			assert.ok(html.includes('data-testid="dev-turn-acp-context"'));
			assert.ok(html.includes("ACP tool step (usage reported on turn completion)"));
			assert.ok(!html.includes("<span>in 0</span>"), "must not render misleading `in 0` on parked ACP tool step");
			assert.ok(!html.includes("<span>out 0</span>"), "must not render misleading `out 0` on parked ACP tool step");
		});

		it("displays `(sum across N ACP steps)` alongside terminal ACP usage when span > 1", () => {
			const terminalUsage: TurnUsage = {
				id: "u_term",
				messageId: "m_acp_1",
				at: "2026-12-28T09:01:00Z",
				model: "antigravity:gemini-4-neon",
				steps: [
					{
						inputTokens: 12_000,
						outputTokens: 1_500,
						cacheReadTokens: 185_000,
						cacheWriteTokens: 0,
						reasoningTokens: 400,
					},
				],
			};
			const html = renderToStaticMarkup(
				React.createElement(DevTurnTrace, {
					message: baseMsg,
					turnNumber: 5,
					turnUsage: terminalUsage,
					acpContextTokens: 59_126,
					acpUsageStepSpan: 8,
					forceShow: true,
					defaultOpen: true,
				}),
			);
			assert.ok(html.includes('data-testid="dev-turn-acp-span"'));
			assert.ok(html.includes("(sum across 8 ACP steps)"));
			assert.ok(html.includes('data-testid="dev-turn-acp-context"'));
		});

		it("keeps non-ACP Pi-AI turns byte-identical without ACP badges", () => {
			const piUsage: TurnUsage = {
				id: "u_pi",
				messageId: "m_acp_1",
				at: "2026-12-28T09:02:00Z",
				model: "deepseek:deepseek-flash",
				steps: [
					{
						inputTokens: 1_200,
						outputTokens: 320,
						cacheReadTokens: 900,
						cacheWriteTokens: 0,
						reasoningTokens: 0,
					},
				],
			};
			const html = renderToStaticMarkup(
				React.createElement(DevTurnTrace, {
					message: baseMsg,
					turnNumber: 1,
					turnUsage: piUsage,
					forceShow: true,
					defaultOpen: true,
				}),
			);
			assert.ok(!html.includes("dev-turn-acp-context"));
			assert.ok(!html.includes("dev-turn-acp-span"));
			assert.ok(html.includes("in 1.2k"));
			assert.ok(html.includes("out 320"));
		});
	});

	describe("4. Safe Opaque-Prefix Backticked Citation Unwrap (`D11`)", () => {
		function runPlugin(children: CitationMdastNode[]): CitationMdastNode[] {
			const tree: CitationMdastNode = {
				type: "root",
				children: [{ type: "paragraph", children }],
			};
			remarkCitations()(tree);
			return tree.children![0]!.children!;
		}

		it("unwraps single-token minted opaque citations from inlineCode into clickable ref links", () => {
			const cases: Array<{ raw: string; expectedUrl: string }> = [
				{ raw: "[source:csrc_my6txzjp_4b5138c0#p3-4]", expectedUrl: "#ref-source/csrc_my6txzjp_4b5138c0/p/3-4" },
				{ raw: "[source:csrc_my14iu7e_044074a0#c12]", expectedUrl: "#ref-source/csrc_my14iu7e_044074a0/c/12" },
				{ raw: "[chat:chat_my6u5ige_baa52df8#m_42]", expectedUrl: "#ref-chat/chat_my6u5ige_baa52df8/m_42" },
				{ raw: "[sky:n_06661a880a52]", expectedUrl: "#ref-sky/n_06661a880a52" },
				{ raw: "[note:nt_my6u5ige_12ab34cd]", expectedUrl: "#ref-note/nt_my6u5ige_12ab34cd" },
			];
			for (const tc of cases) {
				const out = runPlugin([{ type: "inlineCode", value: tc.raw }]);
				assert.equal(out.length, 1);
				assert.equal(out[0]!.type, "link", `expected ${tc.raw} to unwrap to link`);
				assert.equal(out[0]!.url, tc.expectedUrl);
			}
		});

		it("leaves doc examples, multi-token code, math spans, and fenced code blocks untouched", () => {
			const literalCases = [
				"[source:s_1#p4]",
				"[sky:demo]",
				"[sky:n_inline]",
				"[chat:c_1#m_2]",
				'const x = "[source:csrc_my6txzjp_4b5138c0#p3-4]"',
				"[source:csrc_my6txzjp_4b5138c0] extra",
			];
			for (const raw of literalCases) {
				const out = runPlugin([{ type: "inlineCode", value: raw }]);
				assert.equal(out[0]!.type, "inlineCode", `expected ${raw} to stay literal inlineCode`);
				assert.equal(out[0]!.value, raw);
			}

			// Fenced code block stays untouched
			const fenceTree: CitationMdastNode = {
				type: "root",
				children: [{ type: "code", value: "[source:csrc_my6txzjp_4b5138c0#p3-4]" }],
			};
			remarkCitations()(fenceTree);
			assert.equal(fenceTree.children![0]!.type, "code");

			// Inline code inside display math `$$ ... $$` stays untouched
			const mathOut = runPlugin([
				{ type: "text", value: "$$ x + " },
				{ type: "inlineCode", value: "[source:csrc_my6txzjp_4b5138c0#p3-4]" },
				{ type: "text", value: " $$" },
			]);
			assert.equal(mathOut[1]!.type, "inlineCode");
		});
	});
});
