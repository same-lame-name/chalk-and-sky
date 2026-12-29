import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { InteractionLayersProvider } from "@/components/interaction-layers";
import { AppearanceProvider } from "@/components/settings/appearance";
import { ExhibitStage } from "@/components/exhibit-stage";
import { ChalkWaveSlot, ChalkWaveVeil } from "@/components/chalk-wave-slot";
import { SvgImage } from "@/components/artifacts/svg-image";
import { VisualCard, VisualOutputCard } from "@/components/artifacts/visual-card";
import { DemoCard, DemoOutputCard } from "@/components/artifacts/demo-card";
import { ImagePresentation } from "@/components/artifacts/image-card";
import {
	DeliveredArtifactsContext,
	collectDeliveredVisualArtifacts,
} from "@/components/artifacts/delivered-artifacts-context";
import { JobsContext } from "@/components/jobs-context";
import { MermaidOverlay } from "@/components/session-overlay";
import { ServerEventsProvider, type NotifySource } from "@/components/server-events";
import { PluginCodeBlock } from "@/components/plugin-code-block";
import { reservedToolRendererNames } from "@/components/plugin-renderer-meta";
import {
	PluginsProvider,
	collectInPlaceSlotToolNames,
	createPluginWindowOwner,
	findSeededCodeBlockSlot,
	findSeededToolSlot,
} from "@/components/plugins";
import type { PluginSnapshot } from "@/components/plugin-manager";
import {
	BUILTIN_THEMES,
	buildSubagentSteer,
	projectView,
	resolveExhibitStageBand,
	type JobRecord,
	type LhViewMessage,
	type PluginInfo,
	type PluginSlotManifestSeed,
} from "@/src/core";
import { ChatTranscript } from "@/components/chat-transcript";
import { mapSmilesColorForDark, mapTikzColorForDark } from "@/plugins/rich-code-blocks/src/appearance";

const renderHtml = (node: React.ReactNode) =>
	renderMarkup(<InteractionLayersProvider>{node}</InteractionLayersProvider>);

describe("Initiative 20 Phase 2 — Unified <ExhibitStage /> & Shared <ChalkWaveVeil />", () => {
	it("locks identical outer shell, fixed-band height token, and frame-0 rail across pending -> paused -> loaded (0.00px CLS contract)", () => {
		const pendingHtml = renderHtml(
			<ExhibitStage
				kind="figure"
				sizing="fixed-band"
				aspect="square"
				loaded={false}
				label="Figure"
				pendingLabel="Sketching a figure…"
				testId="stage-figure"
			/>,
		);
		const pausedHtml = renderHtml(
			<ExhibitStage
				kind="figure"
				sizing="fixed-band"
				aspect="square"
				loaded={false}
				paused
				label="Figure"
				pendingLabel="Figure ready — we'll look at it right after this check."
				testId="stage-figure"
			/>,
		);
		const loadedHtml = renderHtml(
			<ExhibitStage
				kind="figure"
				sizing="fixed-band"
				aspect="square"
				loaded
				label="Figure"
				download={{ onClick: () => {}, label: "Download figure as SVG" }}
				expand={{ onClick: () => {}, label: "Open fullscreen" }}
				testId="stage-figure"
			>
				<div data-testid="artwork">SVG</div>
			</ExhibitStage>,
		);

		for (const [phase, html] of [
			["pending", pendingHtml],
			["paused", pausedHtml],
			["loaded", loadedHtml],
		] as const) {
			const { document } = parseHTML(html);
			const figure = document.querySelector('[data-testid="stage-figure"]');
			assert.ok(figure, `${phase}: figure mounts`);
			assert.equal(figure.tagName.toLowerCase(), "figure");
			assert.equal(figure.getAttribute("data-exhibit-stage"), "");
			assert.equal(figure.getAttribute("data-exhibit-kind"), "figure");
			assert.equal(figure.getAttribute("data-stage-band"), "standard");
			assert.equal(figure.getAttribute("data-stage-sizing"), "fixed-band");
			assert.equal(figure.getAttribute("data-transcript-anchor"), "", `${phase}: anchors for Initiative 18`);
			assert.match(figure.className, /\bw-full\b/, `${phase}: full reading width`);
			assert.match(figure.className, /\bmy-4\b/, `${phase}: uniform vertical rhythm`);

			const viewport = figure.querySelector("[data-exhibit-viewport]");
			assert.ok(viewport, `${phase}: viewport present`);
			assert.match(viewport.className, /lh-exhibit-viewport--fixed/);
			assert.match(
				viewport.getAttribute("style") ?? "",
				/height:var\(--lh-stage-standard-h/,
				`${phase}: exact same fluid height token across all states`,
			);

			const rail = figure.querySelector("figcaption[data-exhibit-rail]");
			assert.ok(rail, `${phase}: frame-0 footer rail mounted`);
			assert.match(rail.className, /\bmin-h-10\b/);
			assert.match(rail.className, /\[@media\(pointer:coarse\)\]:min-h-12/);
			assert.match(rail.textContent ?? "", /Figure/);
		}

		// Pending has busy veil + spinner; paused drops busy & spinner; loaded marks is-loaded
		const pendingDoc = parseHTML(pendingHtml).document;
		assert.equal(pendingDoc.querySelector(".lh-wave-veil")?.getAttribute("aria-busy"), "true");
		assert.ok(pendingDoc.querySelector(".braille-frame"), "pending shows BrailleSpinner");

		const pausedDoc = parseHTML(pausedHtml).document;
		assert.equal(pausedDoc.querySelector('[data-testid="stage-figure"]')?.getAttribute("data-paused"), "true");
		assert.match(pausedDoc.querySelector("[data-exhibit-viewport]")?.className ?? "", /\bis-paused\b/);
		assert.equal(pausedDoc.querySelector(".lh-wave-veil")?.getAttribute("aria-busy"), null);
		assert.equal(pausedDoc.querySelector(".braille-frame"), null);

		const loadedDoc = parseHTML(loadedHtml).document;
		assert.equal(loadedDoc.querySelector('[data-testid="stage-figure"]')?.getAttribute("data-loaded"), "true");
		assert.match(loadedDoc.querySelector("[data-exhibit-viewport]")?.className ?? "", /\bis-loaded\b/);
		assert.equal(loadedDoc.querySelector(".lh-wave-veil"), null, "cold loaded stage mounts 0 blur veil nodes (UI-WS1 #3)");
		assert.ok(loadedDoc.querySelector('[data-testid="artwork"]'));
	});

	it("renders canonical left-to-right rail control order [Plate · Copy · Download · Expand] with 44px coarse targets and zero raw title attributes", () => {
		const html = renderHtml(
			<ExhibitStage
				kind="diagram"
				sizing="min-band"
				band="compact"
				loaded
				label="Diagram"
				plateTone="paper"
				plateToggle={{
					checked: false,
					onChange: () => {},
					label: "Switch exhibit light/dark plate",
					hint: "Adapt to dark board",
					testId: "rail-plate",
				}}
				copySource={{
					getText: () => "graph TD\nA-->B",
					label: "Copy diagram source",
					testId: "rail-copy",
				}}
				download={{
					onClick: () => {},
					label: "Download SVG",
					testId: "rail-download",
				}}
				expand={{
					onClick: () => {},
					label: "Open fullscreen",
					testId: "rail-expand",
				}}
				onCanvasExpand={() => {}}
			>
				<div>content</div>
			</ExhibitStage>,
		);

		const { document } = parseHTML(html);
		const viewport = document.querySelector("[data-exhibit-viewport]")!;
		assert.match(viewport.className, /lh-exhibit-viewport--min/);
		assert.match(viewport.className, /bg-\[var\(--exhibit-paper-plate\)\]/);
		assert.match(viewport.className, /cursor-zoom-in/);
		assert.match(viewport.getAttribute("style") ?? "", /min-height:var\(--lh-stage-compact-h/);

		const rail = document.querySelector("[data-exhibit-rail]")!;
		const buttons = Array.from(rail.querySelectorAll("button"));
		assert.deepEqual(
			buttons.map((b) => b.getAttribute("data-testid")),
			["rail-plate", "rail-copy", "rail-download", "rail-expand"],
			"canonical capability order enforced",
		);

		for (const btn of buttons) {
			assert.equal(btn.getAttribute("title"), null, "Hint strips native title (zero Chromium double tooltips)");
			assert.match(btn.className, /touch-manipulation/);
			assert.match(btn.className, /focus-visible:ring-inset/);
			assert.match(
				btn.className,
				/\[@media\(pointer:coarse\)\]:(?:size-11|min-h-11)/,
				`${btn.getAttribute("data-testid")} hits 44px coarse target floor`,
			);
		}

		// Plate toggle uses real switch role + centered 44×44px coarse hit area
		const plateBtn = buttons[0]!;
		assert.equal(plateBtn.getAttribute("role"), "switch");
		assert.equal(plateBtn.getAttribute("aria-checked"), "false");
		assert.match(plateBtn.className, /\[@media\(pointer:coarse\)\]:min-w-11/);
	});

	it("supports collapseHeight for plugin error states, displayOnly hiding, and shared ChalkWaveVeil inside compact ChalkWaveSlot", () => {
		const collapsedHtml = renderHtml(
			<ExhibitStage
				kind="plugin"
				sizing="fixed-band"
				band="standard"
				collapseHeight
				loaded
				label="Diagram"
				copySource={{ getText: () => "\\bad" }}
			>
				<div role="alert">Syntax error</div>
			</ExhibitStage>,
		);
		const collapsedDoc = parseHTML(collapsedHtml).document;
		const viewport = collapsedDoc.querySelector("[data-exhibit-viewport]")!;
		assert.doesNotMatch(viewport.getAttribute("style") ?? "", /--lh-stage-/, "collapseHeight clears fixed band height");
		assert.match(viewport.getAttribute("style") ?? "", /height:\s*auto/);
		assert.match(viewport.className, /lh-exhibit-viewport--min/);
		assert.ok(collapsedDoc.querySelector('[data-testid="exhibit-copy"]'));
		assert.equal(collapsedDoc.querySelector('[data-testid="exhibit-download"]'), null);
		assert.equal(collapsedDoc.querySelector('[data-testid="exhibit-expand"]'), null);

		const displayOnlyHtml = renderHtml(
			<ExhibitStage
				kind="figure"
				sizing="fixed-band"
				loaded
				displayOnly
				label="Figure"
				download={{ onClick: () => {}, label: "Download" }}
				expand={{ onClick: () => {}, label: "Expand" }}
			>
				<div />
			</ExhibitStage>,
		);
		const displayDoc = parseHTML(displayOnlyHtml).document;
		assert.equal(displayDoc.querySelectorAll("[data-exhibit-rail] button").length, 0);

		const inlineHtml = renderHtml(<ChalkWaveSlot preset="image" loaded={false} />);
		assert.match(inlineHtml, /lh-wave-veil/);
		const standaloneVeil = renderHtml(<ChalkWaveVeil loaded={false} label="Preparing…" />);
		assert.match(standaloneVeil, /Preparing…/);
	});
});

describe("Initiative 20 Phase 2 — SSR initialSlotManifests Seeding Helpers", () => {
	const loadingSnapshot: PluginSnapshot = {
		plugins: [],
		codeBlocks: [],
		toolRenderers: [],
		directory: "",
		conflicts: [],
		loading: true,
		refreshing: false,
	};
	const loadedSnapshot: PluginSnapshot = {
		...loadingSnapshot,
		loading: false,
	};
	const seeds: readonly PluginSlotManifestSeed[] = [
		{
			pluginId: "rich-code-blocks",
			codeBlocks: [
				{ language: "tikz", slot: "diagram", band: "compact", sizing: "min-band", label: "Diagram", pendingLabel: "Sketching diagram…" },
			],
			toolSlots: [
				{ toolName: "custom_plot", placement: "in-place", slot: "visual", band: "standard", sizing: "fixed-band" },
			],
		},
	];

	it("resolves seeded codeBlocks & toolSlots while snapshot.loading is true, and yields cleanly once live plugins load", () => {
		const seededCode = findSeededCodeBlockSlot(loadingSnapshot, seeds, "tikz");
		assert.ok(seededCode);
		assert.equal(seededCode.pluginId, "rich-code-blocks");
		assert.equal(seededCode.activating, true);
		assert.equal(seededCode.decl.sizing, "min-band");

		const seededTool = findSeededToolSlot(loadingSnapshot, seeds, "custom_plot");
		assert.ok(seededTool);
		assert.equal(seededTool.decl.placement, "in-place");

		const ssrInPlace = collectInPlaceSlotToolNames(loadingSnapshot, seeds);
		assert.equal(ssrInPlace.has("custom_plot"), true, "SSR suppresses duplicate steer on frame 0");

		// Once snapshot finishes loading without that plugin enabled, SSR seed no longer forces activation
		assert.equal(findSeededCodeBlockSlot(loadedSnapshot, seeds, "tikz"), undefined);
		assert.equal(collectInPlaceSlotToolNames(loadedSnapshot, seeds).has("custom_plot"), false);
	});
});

describe("Initiative 20 Phase 2 — Calibrated <SvgImage /> & Dual-Path <MermaidOverlay /> Parity", () => {
	const LEGACY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="100%" height="100%" fill="#ffffff"/><circle cx="320" cy="240" r="80" stroke="#26231e" fill="none"/></svg>`;

	it("SvgImage supports stripRootWhiteBackdrop and .lh-svg-dark-adapt while keeping strict <img> isolation", () => {
		const html = renderHtml(
			<SvgImage svg={LEGACY_SVG} stripRootWhiteBackdrop darkAdapted alt="Circle figure" />,
		);
		const { document } = parseHTML(html);
		const img = document.querySelector("img")!;
		assert.ok(img);
		assert.equal(img.getAttribute("alt"), "Circle figure");
		assert.match(img.className, /\blh-svg-dark-adapt\b/);
		const decoded = decodeURIComponent(img.getAttribute("src")!.replace("data:image/svg+xml;charset=utf-8,", ""));
		assert.doesNotMatch(decoded, /<rect\b/, "display source strips legacy white backdrop");
		assert.match(decoded, /<circle\b/);
	});

	it("MermaidOverlay retires bg-white, supports darkAdapted + warm paper plate on isolated SVGs, and renders inline sanitized plugin SVGs with live CSS vars", () => {
		// 1. Isolated Figure in Chalk dark-adapted mode
		const chalkFigure = renderHtml(
			<MermaidOverlay
				svg={LEGACY_SVG}
				darkAdapted
				plateTone="canvas"
				stripRootWhiteBackdrop
				title="Figure"
				caption="Area decomposition"
				onClose={() => {}}
			/>,
		);
		const chalkDoc = parseHTML(chalkFigure).document;
		const chalkOverlay = chalkDoc.querySelector('[data-testid="mermaid-overlay"]')!;
		const chalkHolder = chalkDoc.querySelector("[data-lh-overlay-chart]")!;
		assert.doesNotMatch(chalkHolder.className, /\bbg-white\b/, "bg-white retired");
		assert.equal(chalkHolder.getAttribute("data-plate-tone"), "canvas");
		assert.ok(chalkHolder.querySelector("img.lh-svg-dark-adapt"), "calibrated dark tone-map applied on <img>");
		assert.match(chalkOverlay.textContent ?? "", /Figure/);
		assert.match(chalkDoc.querySelector('[data-testid="mermaid-overlay-caption"]')?.textContent ?? "", /Area decomposition/);

		// 2. Isolated Figure toggled to warm paper plate
		const paperFigure = renderHtml(
			<MermaidOverlay
				svg={LEGACY_SVG}
				darkAdapted={false}
				plateTone="paper"
				title="Figure"
				onClose={() => {}}
			/>,
		);
		const paperDoc = parseHTML(paperFigure).document;
		const paperHolder = paperDoc.querySelector("[data-lh-overlay-chart]")!;
		assert.match(paperHolder.className, /bg-\[var\(--exhibit-paper-plate\)\]/);
		assert.equal(paperHolder.querySelector("img.lh-svg-dark-adapt"), null);

		// 3. Inline sanitized plugin SVG (TikZ / SMILES / ABC) preserves live CSS custom properties & @font-face
		const pluginSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" fill="var(--rich-code-blocks-black)"><text font-family="rich-code-blocks-font-cmr10">x+y</text></svg>`;
		const pluginOverlay = renderHtml(
			<MermaidOverlay
				inlineSvg={pluginSvg}
				inlineWrapperClassName="rich-code-blocks rich-code-blocks--rendered"
				inlineLanguage="tikz"
				title="Diagram"
				onClose={() => {}}
			/>,
		);
		const pluginDoc = parseHTML(pluginOverlay).document;
		const inlineHolder = pluginDoc.querySelector('[data-inline-plugin-svg="true"]')!;
		assert.ok(inlineHolder, "inline plugin SVG mounts inside host CSS scope");
		assert.equal(inlineHolder.getAttribute("data-language"), "tikz");
		assert.match(inlineHolder.className, /\brich-code-blocks\b/);
		assert.ok(inlineHolder.querySelector("svg"), "SVG stays inline for live theme vars & TeX fonts");
		assert.equal(inlineHolder.querySelector("img"), null);

		// 4. Overlay buttons carry 44×44px coarse pointer targets
		const overlayButtons = Array.from(pluginDoc.querySelectorAll("button"));
		assert.ok(overlayButtons.length >= 4);
		for (const btn of overlayButtons) {
			assert.match(btn.className, /\[@media\(pointer:coarse\)\]:(size|h)-11/);
		}
	});
});

describe("Initiative 20 Phase 3 — Cold SSR PluginCodeBlock Seeding, Error Collapse & Chalk Auto-Adapt", () => {
	const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, async prefetch() {} };
	const connect = (): NotifySource => ({ close() {}, onOpen() {}, onEvent() {} });

	it("cold SSR PluginCodeBlock renders <ExhibitStage loaded={false}/> on frame 0 via initialSlotManifests (zero CodeBlock flash)", () => {
		const seeds: readonly PluginSlotManifestSeed[] = [
			{
				pluginId: "rich-code-blocks",
				codeBlocks: [
					{ language: "tikz", slot: "diagram", band: "compact", sizing: "min-band", label: "Diagram", pendingLabel: "Sketching diagram…" },
					{ language: "smiles", slot: "diagram", band: "compact", sizing: "fixed-band", label: "Molecule", pendingLabel: "Drawing molecule…" },
				],
			},
		];

		const ssrHtml = renderMarkup(
			<AppRouterContext.Provider value={router}>
				<PathnameContext.Provider value="/chat/c1">
					<ServerEventsProvider connect={connect}>
						<PluginsProvider initialSlotManifests={seeds}>
							<PluginCodeBlock
								language="tikz"
								source="\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}"
								meta=""
								incomplete={false}
								fallback={<pre data-testid="raw-code-fallback">raw tikz</pre>}
							/>
						</PluginsProvider>
					</ServerEventsProvider>
				</PathnameContext.Provider>
			</AppRouterContext.Provider>,
		);

		assert.match(ssrHtml, /data-testid="plugin-code-block-loading"/);
		assert.match(ssrHtml, /data-exhibit-stage=""/);
		assert.match(ssrHtml, /data-loaded="false"/);
		assert.match(ssrHtml, /data-stage-band="compact"/);
		assert.match(ssrHtml, /data-stage-sizing="min-band"/);
		assert.match(ssrHtml, /Sketching diagram…/);
		assert.doesNotMatch(ssrHtml, /raw-code-fallback/, "SSR frame 0 never flashes raw CodeBlock");
	});

	it("PluginCodeBlock detects plugin-caught syntax error (no <svg>), collapses fixed-band height, and hides Download & Expand while keeping Copy", async () => {
		const dom = parseHTML("<html><head></head><body><div id='err-root'></div></body></html>");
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

		const pluginInfo: PluginInfo = {
			id: "err-plugin",
			origin: "community",
			enabled: true,
			status: "active",
			revision: "rev-1",
			manifest: {
				apiVersion: 1,
				id: "err-plugin",
				name: "Err plugin",
				version: "1.0.0",
				minAppVersion: "0.4.1",
				main: "main.js",
				codeBlocks: [{ language: "smiles", slot: "diagram", band: "compact", sizing: "fixed-band", label: "Molecule" }],
			},
		};
		win.__lhPluginWindow = createPluginWindowOwner({
			reservedCodeBlockLanguages: ["mermaid"],
			reservedToolNames: reservedToolRendererNames(),
			fetch: async () => Response.json({ plugins: [pluginInfo], directory: "/fixture/plugins" }),
			importModule: async () => ({
				activate(ctx) {
					ctx.registerCodeBlock({
						language: "smiles",
						slot: { preset: "diagram", band: "compact", sizing: "fixed-band", label: "Drawing molecule…" },
						async mount(container) {
							// Mirrors RenderService catching a syntax error internally without throwing
							const err = container.ownerDocument.createElement("div");
							err.className = "rich-code-blocks--error";
							err.textContent = "Invalid SMILES syntax";
							container.appendChild(err);
						},
					});
				},
			}),
			pathname: () => "/",
			navigate() {},
		});
		const owner = win.__lhPluginWindow;
		const root = createRoot(dom.document.querySelector("#err-root")!);
		try {
			await act(async () => {
				root.render(
					<AppRouterContext.Provider value={router}>
						<PathnameContext.Provider value="/">
							<ServerEventsProvider connect={connect}>
								<PluginsProvider>
									<PluginCodeBlock
										language="smiles"
										source="INVALID SMILES"
										meta=""
										incomplete={false}
										fallback={<pre>raw</pre>}
									/>
								</PluginsProvider>
							</ServerEventsProvider>
						</PathnameContext.Provider>
					</AppRouterContext.Provider>,
				);
				await new Promise((r) => setTimeout(r, 25));
			});
			const stage = dom.document.querySelector('[data-testid="plugin-code-block-slot"]')!;
			assert.ok(stage);
			assert.equal(stage.getAttribute("data-loaded"), "true");
			const viewport = stage.querySelector("[data-exhibit-viewport]")!;
			assert.doesNotMatch(viewport.getAttribute("style") ?? "", /--lh-stage-/, "fixed-band height collapsed on syntax error");
			assert.match(viewport.getAttribute("style") ?? "", /height:\s*auto/);
			assert.ok(stage.querySelector('[data-testid="plugin-code-block-copy"]'), "Copy source stays available");
			assert.equal(stage.querySelector('[data-testid="plugin-code-block-download"]'), null, "Download SVG hidden on error");
			assert.equal(stage.querySelector('[data-testid="plugin-code-block-expand"]'), null, "Expand hidden on error");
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

	it("VisualOutputCard auto-adapts untouched figures in Chalk dark mode and switches to warm Paper plate when initialInverted === false", () => {
		const chalkTheme = BUILTIN_THEMES.find((t) => t.id === "default")!;
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="100%" height="100%" fill="#ffffff"/><circle cx="320" cy="240" r="90" stroke="#26231e" fill="none"/></svg>`;

		// 1. Untouched figure (initialInverted === undefined) in Chalk -> auto-dark-adapted on canvas matte
		const autoChalkHtml = renderMarkup(
			<AppearanceProvider initialAppearance={{ theme: "default" }} initialTheme={chalkTheme}>
				<VisualOutputCard output={{ svg }} />
			</AppearanceProvider>,
		);
		const autoDoc = parseHTML(autoChalkHtml).document;
		const autoFigure = autoDoc.querySelector('[data-testid="visual-card"]')!;
		assert.equal(autoFigure.getAttribute("data-plate-tone"), "canvas");
		assert.equal(autoDoc.querySelector('[data-testid="visual-svg"]')?.getAttribute("data-dark-adapted"), "true");
		assert.ok(autoDoc.querySelector("img.lh-svg-dark-adapt"), "calibrated dark tone-map applied automatically in Chalk");
		assert.equal(autoDoc.querySelector('[data-testid="toggle-invert-figure-brightness"]')?.getAttribute("aria-checked"), "true");

		// 2. Explicitly toggled to light paper plate (initialInverted === false) in Chalk -> warm paper plate, un-inverted
		const paperPlateHtml = renderMarkup(
			<AppearanceProvider initialAppearance={{ theme: "default" }} initialTheme={chalkTheme}>
				<VisualOutputCard output={{ svg }} initialInverted={false} />
			</AppearanceProvider>,
		);
		const paperDoc = parseHTML(paperPlateHtml).document;
		const paperFigure = paperDoc.querySelector('[data-testid="visual-card"]')!;
		assert.equal(paperFigure.getAttribute("data-plate-tone"), "paper");
		assert.equal(paperDoc.querySelector('[data-testid="visual-svg"]')?.getAttribute("data-dark-adapted"), "false");
		assert.equal(paperDoc.querySelector("img.lh-svg-dark-adapt"), null);
		assert.equal(paperDoc.querySelector('[data-testid="toggle-invert-figure-brightness"]')?.getAttribute("aria-checked"), "false");

		// 3. In light mode (Paper), default stays un-inverted on canvas, and toggling ON applies dark chalk plate (#222724) + dark-adapt
		const paperTheme = BUILTIN_THEMES.find((t) => t.id === "paper") ?? BUILTIN_THEMES[0]!;
		const lightDefaultHtml = renderMarkup(
			<AppearanceProvider initialAppearance={{ theme: "paper" }} initialTheme={paperTheme}>
				<VisualOutputCard output={{ svg }} />
			</AppearanceProvider>,
		);
		const lightDefaultDoc = parseHTML(lightDefaultHtml).document;
		assert.equal(lightDefaultDoc.querySelector('[data-testid="visual-card"]')?.getAttribute("data-plate-tone"), "canvas");
		assert.equal(lightDefaultDoc.querySelector('[data-testid="visual-svg"]')?.getAttribute("data-dark-adapted"), "false");

		const lightChalkPlateHtml = renderMarkup(
			<AppearanceProvider initialAppearance={{ theme: "paper" }} initialTheme={paperTheme}>
				<VisualOutputCard output={{ svg }} initialInverted />
			</AppearanceProvider>,
		);
		const lightChalkDoc = parseHTML(lightChalkPlateHtml).document;
		assert.equal(lightChalkDoc.querySelector('[data-testid="visual-card"]')?.getAttribute("data-plate-tone"), "chalk");
		assert.equal(lightChalkDoc.querySelector('[data-testid="visual-svg"]')?.getAttribute("data-dark-adapted"), "true");
		assert.ok(lightChalkDoc.querySelector("img.lh-svg-dark-adapt"));
	});

	it("preserves exact <figure> DOM identity (zero remount) across pending -> delivered for VisualCard and DemoCard", async () => {
		const dom = parseHTML("<html><head></head><body><div id='persist-root'></div></body></html>");
		const keys = ["window", "self", "document", "HTMLElement", "Element", "Node", "IS_REACT_ACT_ENVIRONMENT"] as const;
		const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		Object.assign(globalThis, {
			window: dom.window,
			self: dom.window,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			IS_REACT_ACT_ENVIRONMENT: true,
		});

		const visualPart = {
			type: "tool-visual",
			toolCallId: "tc_persist_vis",
			state: "output-available",
			input: { brief: "triangle", aspect: "square" },
			output: {},
		} as never;
		const demoPart = {
			type: "tool-demo",
			toolCallId: "tc_persist_demo",
			state: "output-available",
			input: { title: "Pendulum", size: "compact" },
			output: {},
		} as never;

		const runningJobs: JobRecord[] = [
			{
				id: "j_pv",
				chatId: "c1",
				toolCallId: "tc_persist_vis",
				kind: "visual",
				status: "running",
				activity: "",
				input: { brief: "triangle", aspect: "square" },
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
			},
			{
				id: "j_pd",
				chatId: "c1",
				toolCallId: "tc_persist_demo",
				kind: "demo",
				status: "running",
				activity: "",
				input: { title: "Pendulum", size: "compact" },
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
			},
		];

		const assistantMsg: LhViewMessage = {
			id: "m_a",
			role: "assistant",
			parts: [visualPart, demoPart],
		};
		const visSteer = projectView([
			buildSubagentSteer(
				{ id: "j_pv", kind: "visual", toolCallId: "tc_persist_vis" },
				{ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><circle cx="200" cy="150" r="80"/></svg>` },
			),
		])[0]!;
		const demoSteer = projectView([
			buildSubagentSteer(
				{ id: "j_pd", kind: "demo", toolCallId: "tc_persist_demo" },
				{ title: "Pendulum", html: "<!doctype html><body><canvas></canvas></body>", tested: true },
			),
		])[0]!;
		const delivered = collectDeliveredVisualArtifacts([assistantMsg, visSteer, demoSteer]);

		const root = createRoot(dom.document.querySelector("#persist-root")!);
		try {
			await act(async () => {
				root.render(
					<JobsContext.Provider value={runningJobs}>
						<DeliveredArtifactsContext.Provider value={new Map()}>
							<VisualCard part={visualPart} />
							<DemoCard part={demoPart} />
						</DeliveredArtifactsContext.Provider>
					</JobsContext.Provider>,
				);
			});

			const pendingFigures = Array.from(dom.document.querySelectorAll("figure[data-exhibit-stage]"));
			assert.equal(pendingFigures.length, 2);
			const [visualFigBefore, demoFigBefore] = pendingFigures as [Element, Element];
			assert.equal(visualFigBefore.getAttribute("data-loaded"), "false");
			assert.equal(demoFigBefore.getAttribute("data-loaded"), "false");
			// Unloaded stages never leak settled rail actions
			assert.equal(visualFigBefore.querySelectorAll("[data-exhibit-rail] button").length, 0);
			assert.equal(demoFigBefore.querySelectorAll("[data-exhibit-rail] button").length, 0);

			await act(async () => {
				root.render(
					<JobsContext.Provider
						value={runningJobs.map((j) => ({ ...j, status: "done", delivery: { kind: "result", status: "delivered" } }))}
					>
						<DeliveredArtifactsContext.Provider value={delivered}>
							<VisualCard part={visualPart} />
							<DemoCard part={demoPart} />
						</DeliveredArtifactsContext.Provider>
					</JobsContext.Provider>,
				);
			});

			const settledFigures = Array.from(dom.document.querySelectorAll("figure[data-exhibit-stage]"));
			assert.equal(settledFigures.length, 2);
			const [visualFigAfter, demoFigAfter] = settledFigures as [Element, Element];
			assert.strictEqual(visualFigAfter, visualFigBefore, "VisualCard keeps the exact same <figure> DOM node (zero remount)");
			assert.strictEqual(demoFigAfter, demoFigBefore, "DemoCard keeps the exact same <figure> DOM node (zero remount)");
			assert.equal(visualFigAfter.getAttribute("data-loaded"), "true");
			assert.equal(demoFigAfter.getAttribute("data-loaded"), "true");
			assert.ok(visualFigAfter.querySelector('[data-testid="visual-download"]'));
			assert.ok(demoFigAfter.querySelector('[data-testid="demo-look-closer"]'));
		} finally {
			await act(async () => root.unmount());
			for (const key of keys) {
				const d = saved.get(key);
				if (d) Object.defineProperty(globalThis, key, d);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("keeps unloaded ExhibitStage rail free of settled actions, honors MermaidOverlay inlineBox, and keeps h-auto w-auto on photos/figures", () => {
		const unloadedHtml = renderHtml(
			<ExhibitStage
				kind="figure"
				sizing="fixed-band"
				loaded={false}
				label="Figure"
				download={{ onClick: () => {}, label: "Download" }}
				expand={{ onClick: () => {}, label: "Expand" }}
			/>,
		);
		const unloadedDoc = parseHTML(unloadedHtml).document;
		assert.equal(unloadedDoc.querySelectorAll("[data-exhibit-rail] button").length, 0, "never leak settled actions while unloaded");

		// Legacy demo without measuredHeight renders loaded immediately once DemoResult arrives
		const legacyDemoHtml = renderHtml(
			<DemoOutputCard output={{ title: "Legacy Demo", html: "<!doctype html><body>Hi</body>", tested: true }} />,
		);
		const legacyDemoDoc = parseHTML(legacyDemoHtml).document;
		assert.equal(legacyDemoDoc.querySelector("figure[data-exhibit-stage]")?.getAttribute("data-loaded"), "true");
		assert.ok(legacyDemoDoc.querySelector('[data-testid="demo-look-closer"]'));

		// MermaidOverlay prefers live rendered inlineBox over TeX-point viewBox so TikZ never opens smaller than inline
		const tikzOverlayHtml = renderHtml(
			<MermaidOverlay
				inlineSvg={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 90"><path d="M0 0L180 90"/></svg>`}
				inlineBox={{ w: 420, h: 210 }}
				inlineLanguage="tikz"
				title="Diagram"
				onClose={() => {}}
			/>,
		);
		assert.match(tikzOverlayHtml, /width:420px/, "overlay sizes to live rendered pixel box instead of shrunk TeX-point viewBox");

		// Portrait ImagePresentation uses h-auto w-auto so rounded-md hugs photo corners
		const imgHtml = renderHtml(
			<ImagePresentation
				image={{
					path: "portrait.png",
					mimeType: "image/png",
					data: "AAAA",
					width: 600,
					height: 1600,
				}}
			/>,
		);
		assert.match(imgHtml, /class="block h-auto w-auto max-h-full max-w-full rounded-md object-contain"/);
	});

	it("gives per-instance fence aspect precedence over manifest defaultBand, maps TikZ/SMILES dark colors perceptually, and enforces the frontier-event divider contract", () => {
		// 1. resolveExhibitStageBand precedence: per-instance hints beat manifest defaultBand
		assert.equal(resolveExhibitStageBand({ defaultBand: "standard", aspect: "wide" }), "compact");
		assert.equal(resolveExhibitStageBand({ defaultBand: "compact", aspect: "portrait" }), "tall");
		assert.equal(resolveExhibitStageBand({ defaultBand: "standard", preset: "diagram" }), "standard");
		assert.equal(resolveExhibitStageBand({ band: "tall", defaultBand: "compact", aspect: "wide" }), "tall");

		// 2. Perceptual OKLab dark mapping for TikZ fills/strokes & SMILES heteroatoms
		const darkGearFill = mapTikzColorForDark({ r: 230, g: 230, b: 230, a: 1 }); // gray!15
		const fillMatch = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(darkGearFill);
		assert.ok(fillMatch, "maps light-gray TikZ fill to concrete dark rgb(...)");
		assert.ok(Number(fillMatch[1]) < 80 && Number(fillMatch[2]) < 80 && Number(fillMatch[3]) < 80, "light-gray fill becomes dark slate for >9:1 contrast behind chalk numerals");

		const darkTeethStroke = mapTikzColorForDark({ r: 51, g: 51, b: 51, a: 1 }); // darkgray / black!80
		const strokeMatch = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(darkTeethStroke);
		assert.ok(strokeMatch);
		assert.ok(Number(strokeMatch[1]) > 140 && Number(strokeMatch[2]) > 140, "dark-gray teeth stroke flips to readable light chalk");

		const liftedBlueN = mapSmilesColorForDark({ r: 0, g: 0, b: 180, a: 1 });
		assert.ok(liftedBlueN && liftedBlueN.startsWith("rgb("), "dark blue SMILES heteroatom is lifted for dark chalk legibility");

		// 3. Frontier-Event Divider Law in ChatTranscript:
		//    - Never retroactively splices "The teaching begins" above painted prose on trailing tagged quiz
		//    - Renders CompactionMomentDivider immediately at the tail frontier (no delayed pop-in)
		//    - Suppresses retroactive mid-history CompactionCutDivider in classroom mode
		const messages: LhViewMessage[] = [
			{ id: "m0", role: "user", parts: [{ type: "data-probe-handoff", id: "ph_1", data: {} }] },
			{
				id: "m1",
				role: "user",
				parts: [{
					type: "data-compaction-cut",
					id: "cc_1",
					data: { content: "summary", details: { firstKeptMessageId: "m2", tokensBefore: 50000, at: "2026-12-09T00:00:00Z" } },
				}],
			},
			{
				id: "m2",
				role: "assistant",
				parts: [
					{ type: "step-start" },
					{ type: "text", id: "t_1", text: "Eleven gears are placed in a ring." },
					{ type: "tool-quiz", toolCallId: "q_1", state: "input-available", input: { nodeId: "n1", question: "Can they turn?" } },
				],
			},
			{
				id: "m3",
				role: "user",
				parts: [{
					type: "data-compaction",
					id: "cm_1",
					data: { content: "summary", details: { firstKeptMessageId: "m2", tokensBefore: 50000, at: "2026-12-09T00:00:00Z" } },
				}],
			},
		];
		const transcriptHtml = renderMarkup(
			<AppRouterContext.Provider value={router}>
				<PathnameContext.Provider value="/chat/c1">
					<ServerEventsProvider connect={connect}>
						<PluginsProvider>
							<ChatTranscript
								messages={messages}
								nativeMessages={[]}
								chatId="c1"
								kind="teach"
								phases={["plan", "plan", "teach", "teach"]}
								liveActive={false}
								busy={false}
								compacting={false}
								hasPending
								activeProblemToolCallId={null}
								sourceTextParts={new Map()}
								sideEntries={new Map()}
								sideThreads={[]}
								pastExchangeKeys={new Set()}
								initialSettledKeys={new Set()}
								pluginActivities={new Map()}
								malformedQuestions={[]}
								assistantIndexByMsgIdx={new Map([[2, 1]])}
								turns={[]}
								pricing={undefined}
								sealedToolCallIds={new Set(["q_1"])}
								onOpenPlan={() => {}}
								onRetryMalformed={() => {}}
								onOpenSideEntry={() => {}}
							/>
						</PluginsProvider>
					</ServerEventsProvider>
				</PathnameContext.Provider>
			</AppRouterContext.Provider>,
		);
		assert.match(transcriptHtml, /data-testid="phase-divider-plan"/, "chronological Mapping our path divider preserved");
		assert.doesNotMatch(transcriptHtml, /data-testid="phase-divider-teach"/, "retroactive The teaching begins splice retired");
		assert.match(transcriptHtml, /data-testid="compaction-divider"/, "CompactionMomentDivider lands immediately at the frontier");
		assert.doesNotMatch(transcriptHtml, /data-testid="compaction-cut-divider"/, "retroactive CompactionCutDivider stays out of classroom view");
	});
});
