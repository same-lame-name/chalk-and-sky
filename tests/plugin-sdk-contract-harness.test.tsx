/**
 * Automated Plugin Contract Harness (Phase 5 — "Ride by Default, Override by Choice").
 *
 * Exercises every Chalk & Sky `apiVersion: 1` unified-experience extension seam
 * end-to-end so future features and plugins can inherit host defaults or override
 * declared seams without breaking host contracts:
 *   1. `PluginSessionMode` declarative room capabilities & graceful fallback
 *   2. `<ExhibitStage />` manifest slot signup (`codeBlocks` + `toolSlots`) & SSR disk seeding
 *   3. `PluginUi.registerSidePanel` (left Room Rail & right Companion lifecycle + abort cleanup)
 *   4. `PluginUi.mountRichText` (`block`, `inline`, math-safe `preview`)
 *   5. `PluginFrontendContext.registerImageAnnotator` & session-scoped deactivation cleanup
 *   6. `E10` SDK CSS role & typography token parity against real `app/styles/*.css`
 *   7. `PluginHost` async activation/retirement concurrency safety
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	PLUGIN_PLATE_TONES,
	PLUGIN_THEME_ROLE_TOKENS,
	PLUGIN_TYPOGRAPHY_TOKENS,
	collectActivePluginSessionModes,
	parsePluginManifest,
	resolveExhibitStageBand,
	resolveSessionMode,
	sessionModeSupportsAttachments,
	sessionModeSupportsSkyPicks,
	sessionModeWritesToSky,
	type PluginFrontendContext,
	type PluginInfo,
	type PluginLike,
} from "../src/core/index.ts";
import { readPluginSlotManifestsFromDisk } from "../src/server/plugin-slots.ts";
import { createPluginHost, type PluginHostDependencies } from "../src/server/plugin-host.ts";
import { ExhibitStage } from "../components/exhibit-stage.tsx";
import { createPluginUiStore, PluginUiHost } from "../components/plugin-ui-host.tsx";
import { PluginFrontendManager } from "../components/plugin-manager.ts";
import type { SidebarRegistryCommand } from "../components/sidebar-registry.tsx";
import { readGlobalsCss } from "./helpers/read-globals-css.ts";

function stubHostServices(): ReturnType<PluginHostDependencies["createServices"]> {
	return {
		learning: {} as ReturnType<PluginHostDependencies["createServices"]>["learning"],
		inference: {} as ReturnType<PluginHostDependencies["createServices"]>["inference"],
		agents: { dispose: async () => {} } as unknown as ReturnType<PluginHostDependencies["createServices"]>["agents"],
		workers: { dispose: async () => {} } as unknown as ReturnType<PluginHostDependencies["createServices"]>["workers"],
		createBackgroundTool: () => {
			throw new Error("unused in contract test");
		},
	};
}

describe("Plugin SDK v1 Contract Harness", () => {
	it("1. PluginSessionMode: declarative room capabilities inherit defaults and degrade safely when disabled", () => {
		const rawManifest = {
			apiVersion: 1,
			id: "proof-studio",
			name: "Proof Studio",
			version: "1.0.0",
			minAppVersion: "1.0.0",
			category: "room",
			main: "main.js",
			sessionMode: {
				id: "proof-studio",
				label: "Proof Studio",
				sessionNoun: "proof",
				writesToSky: true,
				supportsAttachments: false,
				attachmentDisabledReason: "Proof Studio uses formal Lean files only.",
				supportsSkyPicks: true,
				hostBoardChrome: true,
			},
		};
		const manifest = parsePluginManifest(rawManifest, "proof-studio", "1.0.0-beta");
		assert.equal(manifest.sessionMode?.id, "proof-studio");

		const activePlugin: PluginLike = {
			info: { id: "proof-studio", enabled: true, status: "active", manifest },
			phase: "active",
		};
		const modes = collectActivePluginSessionModes([activePlugin]);
		assert.equal(modes.length, 1);
		assert.equal(modes[0]!.id, "proof-studio");
		assert.equal(sessionModeWritesToSky("proof-studio", [activePlugin]), true);
		assert.equal(sessionModeSupportsAttachments("proof-studio", [activePlugin]), false);
		assert.equal(sessionModeSupportsSkyPicks("proof-studio", [activePlugin]), true);
		assert.equal(
			resolveSessionMode("proof-studio", [activePlugin]).attachmentDisabledReason,
			"Proof Studio uses formal Lean files only.",
		);

		// When the plugin is disabled or absent, host falls back cleanly without crashing
		const disabledPlugin: PluginLike = {
			info: { id: "proof-studio", enabled: false, status: "disabled", manifest },
			phase: "disabled",
		};
		assert.deepEqual(collectActivePluginSessionModes([disabledPlugin]), []);
		const fallback = resolveSessionMode("proof-studio", []);
		assert.equal(fallback.label, "Proof Studio");
		assert.equal(fallback.writesToSky, false);
		assert.equal(fallback.supportsAttachments, false);
	});

	it("2. ExhibitStage slot signup: manifest codeBlocks + toolSlots seed synchronously on SSR with zero-CLS stage bands", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-contract-slots-"));
		try {
			const pluginsDir = path.join(tmpRoot, "plugins");
			const pkgDist = path.join(pluginsDir, "circuit-lab", "dist");
			fs.mkdirSync(pkgDist, { recursive: true });
			fs.writeFileSync(
				path.join(tmpRoot, "plugins-state.json"),
				JSON.stringify({ version: 1, enabled: { "circuit-lab": true } }),
			);
			fs.writeFileSync(
				path.join(pkgDist, "manifest.json"),
				JSON.stringify({
					apiVersion: 1,
					id: "circuit-lab",
					name: "Circuit Lab",
					version: "1.0.0",
					minAppVersion: "1.0.0",
					category: "instrument",
					main: "main.js",
					codeBlocks: [
						{ language: "spice", band: "compact", sizing: "min-band", label: "Drawing circuit…" },
					],
					toolSlots: [
						{ toolName: "render_circuit", preset: "visual", band: "standard", sizing: "fixed-band", placement: "in-place", label: "Rendering circuit…" },
					],
				}),
			);
			fs.writeFileSync(path.join(pkgDist, "main.js"), "export function activate() {}");

			const seeds = readPluginSlotManifestsFromDisk({
				directory: pluginsDir,
				appVersion: "1.0.0-beta",
			});
			assert.equal(seeds.length, 1);
			assert.equal(seeds[0]!.pluginId, "circuit-lab");
			assert.equal(seeds[0]!.codeBlocks?.[0]?.language, "spice");
			assert.equal(seeds[0]!.toolSlots?.[0]?.toolName, "render_circuit");
			assert.equal(seeds[0]!.toolSlots?.[0]?.placement, "in-place");

			const band = resolveExhibitStageBand({
				defaultBand: seeds[0]!.codeBlocks?.[0]?.band,
				preset: "diagram",
			});
			assert.equal(band, "compact");

			const html = renderToStaticMarkup(
				<ExhibitStage
					kind="diagram"
					band={band}
					sizing="min-band"
					loaded={false}
					label="Circuit"
					pendingLabel="Drawing circuit…"
					copySource={{ getText: () => "R1 1 0 1k" }}
				>
					<div />
				</ExhibitStage>,
			);
			assert.match(html, /data-exhibit-stage/);
			assert.match(html, /data-exhibit-rail/);
			assert.match(html, /Drawing circuit…/);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("3 & 4. PluginUi.registerSidePanel & mountRichText: controlled lifecycle, open/close/toggle, math-safe preview, abort cleanup", async () => {
		const dom = parseHTML("<!doctype html><html><body><div id='root'></div><div id='rich-block'></div><div id='rich-preview'></div></body></html>");
		const saved = new Map<string, PropertyDescriptor | undefined>();
		for (const [k, v] of Object.entries({
			React,
			window: dom.window,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			IS_REACT_ACT_ENVIRONMENT: true,
		})) {
			saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
			Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
		}
		const store = createPluginUiStore();
		const pluginAbort = new AbortController();
		const panelAbort = new AbortController();
		const ui = store.createUi({ signal: pluginAbort.signal, onError: (e) => { throw e; } });
		const root = createRoot(document.getElementById("root")!);
		try {
			await act(async () => { root.render(<PluginUiHost store={store} />); });

			const commands: SidebarRegistryCommand[] = [];
			const transitions: boolean[] = [];
			const unsubCmd = store.sidePanels.subscribeCommands((cmd) => commands.push(cmd));
			const panelEl = document.createElement("div");
			panelEl.textContent = "Contract Panel Body";
			let panelHandle!: ReturnType<typeof ui.registerSidePanel>;
			await act(async () => {
				panelHandle = ui.registerSidePanel(
					{
						id: "contract-companion",
						side: "right",
						title: "Contract Companion",
						defaultOpen: false,
						content: panelEl,
						onOpenChange: (next) => { transitions.push(next); },
					},
					{ signal: panelAbort.signal },
				);
			});
			const registered = store.sidePanels.getSnapshot();
			assert.equal(registered.length, 1);
			assert.equal(registered[0]!.side, "right");
			assert.equal(registered[0]!.title, "Contract Companion");
			const panelId = registered[0]!.id;

			panelHandle.open();
			panelHandle.toggle();
			panelHandle.close();
			assert.deepEqual(
				commands.map((c) => c.type),
				["open", "toggle", "close"],
				"handle methods dispatch canonical sidebar registry commands",
			);
			store.sidePanels.notifyOpenChange("right", panelId);
			store.sidePanels.notifyOpenChange("right", null);
			assert.deepEqual(transitions, [true, false]);
			unsubCmd();

			// Abort removes the registered side panel cleanly
			await act(async () => { panelAbort.abort(); });
			assert.equal(store.sidePanels.getSnapshot().length, 0);

			// mountRichText: block + math-safe truncated preview
			const blockTarget = document.getElementById("rich-block")!;
			const previewTarget = document.getElementById("rich-preview")!;
			const richAbort = new AbortController();
			let blockHandle!: ReturnType<typeof ui.mountRichText>;
			let previewHandle!: ReturnType<typeof ui.mountRichText>;
			await act(async () => {
				blockHandle = ui.mountRichText(
					blockTarget,
					{ text: "Consider **Euler's identity** $e^{i\\pi} + 1 = 0$.", variant: "block" },
					{ signal: richAbort.signal },
				);
				previewHandle = ui.mountRichText(
					previewTarget,
					{ text: "Long proof about $x^2 + y^2 = z^2$ " + "details ".repeat(30), variant: "preview", maxChars: 48 },
					{ signal: richAbort.signal },
				);
			});
			assert.ok(blockTarget.querySelector("strong")?.textContent?.includes("Euler's identity"));
			assert.ok(blockTarget.querySelector(".katex"), "block variant renders KaTeX math");
			assert.ok(previewTarget.textContent?.endsWith("…"), "preview variant truncates cleanly");
			assert.ok(previewTarget.querySelector(".katex"), "preview variant keeps inline math intact");

			await act(async () => {
				blockHandle.dispose();
				previewHandle.dispose();
			});
			assert.equal(blockTarget.textContent, "");
		} finally {
			await act(async () => { pluginAbort.abort(); root.unmount(); });
			for (const [k, d] of saved) {
				if (d) Object.defineProperty(globalThis, k, d);
				else Reflect.deleteProperty(globalThis, k);
			}
		}
	});

	it("5. PluginFrontendManager: generic imageAnnotator registration, session scoping, and deactivation cleanup", async () => {
		const annotated: Array<{ sessionId: string; dataUrl: string }> = [];
		let catalog: PluginInfo[] = [
			{
				id: "annotator-plugin",
				origin: "community",
				enabled: true,
				status: "active",
				revision: "rev-1",
				manifest: parsePluginManifest(
					{
						apiVersion: 1,
						id: "annotator-plugin",
						name: "Annotator",
						version: "1.0.0",
						minAppVersion: "1.0.0",
						main: "main.js",
					},
					"annotator-plugin",
					"1.0.0-beta",
				),
			},
		];
		const manager = new PluginFrontendManager({
			fetch: async () => Response.json({ plugins: catalog }),
			importModule: async () => ({
				activate(ctx: PluginFrontendContext) {
					ctx.registerImageAnnotator({
						id: "markup",
						label: "Annotate image",
						sessions: ["teaching", "practice"],
						annotate(req) {
							annotated.push({ sessionId: req.sessionId, dataUrl: req.dataUrl });
						},
					});
				},
			}),
			pathname: () => "/chat/chat_1",
			navigate: () => {},
		});

		await manager.refresh();
		await new Promise<void>((resolve, reject) => {
			const check = () => {
				const entry = manager.getSnapshot().plugins.find((p) => p.info.id === "annotator-plugin");
				if (entry?.phase === "active") { unsub(); resolve(); }
				else if (entry?.phase === "error") { unsub(); reject(new Error(entry.error ?? "plugin activation failed")); }
			};
			const unsub = manager.subscribe(check);
			check();
		});
		assert.equal(manager.hasImageAnnotator("teaching"), true);
		assert.equal(manager.hasImageAnnotator("practice"), true);
		assert.equal(manager.hasImageAnnotator("arena"), false, "session scoping excludes undeclared modes");

		const invoked = manager.annotateImage({
			sessionId: "chat_1",
			sessionKind: "teaching",
			dataUrl: "data:image/png;base64,AA==",
		});
		assert.equal(invoked, true);
		assert.deepEqual(annotated, [{ sessionId: "chat_1", dataUrl: "data:image/png;base64,AA==" }]);

		// Disabling the plugin cleans up registered annotators automatically
		catalog = [{ ...catalog[0]!, enabled: false, status: "disabled" }];
		await manager.refresh();
		assert.equal(manager.hasImageAnnotator("teaching"), false);
		await manager.dispose();
	});

	it("6. E10 Role Token Contract: every documented SDK CSS token is defined in host stylesheets", () => {
		const css = readGlobalsCss();
		for (const token of PLUGIN_THEME_ROLE_TOKENS) {
			assert.ok(css.includes(`${token}:`), `host CSS must define SDK role token ${token}`);
		}
		for (const token of PLUGIN_TYPOGRAPHY_TOKENS) {
			assert.ok(css.includes(`${token}`), `host CSS must define or reference SDK typography token ${token}`);
		}
		assert.deepEqual([...PLUGIN_PLATE_TONES], ["canvas", "paper", "chalk"]);
		for (const tone of ["paper", "chalk"]) {
			assert.ok(css.includes(`data-plate-tone="${tone}"`), `host CSS must style [data-plate-tone="${tone}"]`);
		}
	});

	it("7. PluginHost async retirement gate: disabling mid-async-activation runs late cleanup and prevents resurrection", async () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lh-contract-retire-"));
		const pluginsDir = path.join(tmpRoot, "plugins");
		const pkgDist = path.join(pluginsDir, "slow-plugin", "dist");
		fs.mkdirSync(pkgDist, { recursive: true });
		fs.writeFileSync(
			path.join(pkgDist, "manifest.json"),
			JSON.stringify({
				apiVersion: 1,
				id: "slow-plugin",
				name: "Slow Plugin",
				version: "1.0.0",
				minAppVersion: "1.0.0",
				backend: "backend.cjs",
			}),
		);
		const traceFile = path.join(tmpRoot, "trace.log");
		fs.writeFileSync(
			path.join(pkgDist, "backend.cjs"),
			`
			const fs = require("node:fs");
			exports.activate = async (ctx) => {
				fs.appendFileSync(${JSON.stringify(traceFile)}, "start\\n");
				await new Promise((resolve) => setTimeout(resolve, 60));
				fs.appendFileSync(${JSON.stringify(traceFile)}, "resolved:" + ctx.signal.aborted + "\\n");
				return () => {
					fs.appendFileSync(${JSON.stringify(traceFile)}, "cleanup\\n");
				};
			};
			`,
		);
		const host = createPluginHost({
			directory: pluginsDir,
			appVersion: "1.0.0-beta",
			createServices: stubHostServices,
		});
		try {
			await host.refresh();
			const enablePromise = host.setEnabled("slow-plugin", true);
			await new Promise((r) => setTimeout(r, 15));
			await host.setEnabled("slow-plugin", false);
			await enablePromise.catch(() => {});
			const info = host.list().find((p) => p.id === "slow-plugin");
			assert.equal(info?.status, "disabled");
			const trace = fs.readFileSync(traceFile, "utf8");
			assert.match(trace, /start/);
			assert.match(trace, /cleanup/, "late async cleanup must still execute after retirement");
		} finally {
			await host.dispose();
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});
