import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import { AppearanceSection } from "../components/settings/appearance-section.tsx";
import { AgentSection } from "../components/settings/agent-section.tsx";
import { CurriculaSection } from "../components/settings/curricula-section.tsx";
import { GeneralPreferencesProvider } from "../components/settings/general-preferences.tsx";
import { PathPickerControl, mergePickedPath } from "../components/settings/path-picker-control.tsx";
import { PluginsSection } from "../components/settings/plugins-section.tsx";
import { SettingsDialogBody, SettingsDialogProvider, useSettingsDialog } from "../components/settings/settings-dialog.tsx";
import { DEFAULT_THEME, type PluginInfo } from "../src/core/index.ts";
import { createPluginWindowOwner, PluginsProvider } from "../components/plugins.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { installModalDom } from "./modal-dom.ts";

const originalFetch = globalThis.fetch;
let root: Root | undefined;
let cleanup: (() => void) | undefined;

function setupDom(fetchImpl?: typeof globalThis.fetch) {
	const dom = parseHTML("<html><head></head><body><div id='root'></div></body></html>");
	const globals = {
		React,
		window: dom.window,
		self: dom.window,
		document: dom.document,
		Element: dom.window.Element,
		HTMLElement: dom.window.HTMLElement,
		Node: dom.window.Node,
		CustomEvent: dom.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	const restoreModal = installModalDom(dom);
	globalThis.fetch =
		fetchImpl ??
		(async (input) => {
			const url = String(input);
			if (url === "/api/settings") return Response.json({ settings: { version: 1 } });
			if (url === "/api/settings/prompts") {
				return Response.json({
					teacher: [],
					prober: [],
					practice: [],
					"curriculum-architect": [
						{ path: "curriculum-architect/system.md", sourceText: "Architect prompt", overrideText: null, enabled: false },
					],
				});
			}
			if (url === "/api/models") return Response.json({ models: [], slots: {}, providers: [] });
			if (url === "/api/keys") return Response.json({ keys: [], providers: [] });
			if (url === "/api/search") return Response.json({ available: false, engine: null, reason: "No search key" });
			if (url === "/api/embeddings/status") return Response.json({ ready: false, indexed: 0, total: 0 });
			return Response.json({});
		});
	root = createRoot(dom.document.querySelector("#root")!);
	cleanup = () => {
		restoreModal();
		for (const [k, desc] of saved) {
			if (desc) Object.defineProperty(globalThis, k, desc);
			else Reflect.deleteProperty(globalThis, k);
		}
		globalThis.fetch = originalFetch;
	};
	return dom;
}

afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	await new Promise((r) => setTimeout(r, 5));
	cleanup?.();
	cleanup = undefined;
});

function makePlugin(id: string, opts: { origin?: "core" | "community"; category?: "instrument" | "capability" | "room"; enabled?: boolean } = {}): PluginInfo {
	const enabled = opts.enabled ?? false;
	return {
		id,
		origin: opts.origin ?? "core",
		enabled,
		status: enabled ? "active" : "disabled",
		revision: "r1",
		manifest: {
			apiVersion: 1,
			id,
			name: `Plugin ${id}`,
			version: "1.0.0",
			minAppVersion: "1.0.0",
			main: "main.js",
			...(opts.category ? { category: opts.category } : {}),
		},
	};
}

describe("UI-WS5 Gate 1: Settings 8-tab IA, deep-linking, hierarchy, and shared controls", () => {
	it("enforces two balanced 4-tab groups (Classroom + System), zero-shift Saved badge, and inline plugin drill-in", () => {
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<SettingsDialogBody onClose={() => {}} />
			</InteractionLayersProvider>,
		);
		const { document } = parseHTML(html);
		const navButtons = [...document.querySelectorAll('[data-testid="settings-nav"] button')];
		assert.deepEqual(
			navButtons.map((b) => b.getAttribute("data-testid")),
			[
				"settings-nav-appearance",
				"settings-nav-agent",
				"settings-nav-curricula",
				"settings-nav-graph",
				"settings-nav-rooms",
				"settings-nav-keys",
				"settings-nav-keyboard",
				"settings-nav-general",
			],
		);
		assert.equal(document.querySelector('[data-testid="settings-nav-embeddings"]'), null, "Embeddings merged into Your Sky");
		const saved = document.querySelector('[data-testid="settings-saved-indicator"]')!;
		assert.ok(saved, "bolted Saved indicator exists in header");
		assert.equal(saved.getAttribute("data-visible"), "false");
		assert.ok(saved.className.includes("opacity-0"), "uses opacity-only toggle for 0.00px CLS");
	});

	it("deep-links open('embeddings') into Your Sky and Curricula shortcuts into Teacher prompts & Your Sky", async () => {
		setupDom();
		let dialogApi!: ReturnType<typeof useSettingsDialog>;
		function Probe() {
			dialogApi = useSettingsDialog();
			return null;
		}
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<SettingsDialogProvider>
						<Probe />
					</SettingsDialogProvider>
				</InteractionLayersProvider>,
			);
		});

		await act(async () => dialogApi.open("embeddings"));
		assert.equal(document.querySelector('[data-testid="settings-nav-graph"]')?.getAttribute("aria-current"), "true");
		assert.ok(document.querySelector('[data-testid="section-graph"]'), "Semantic Search opens inside Your Sky");

		await act(async () => dialogApi.open("curricula"));
		const openPromptsBtn = document.querySelector<HTMLButtonElement>('[data-testid="curricula-open-prompts"]');
		assert.ok(openPromptsBtn, "Curricula links directly to Teacher System prompts");
		await act(async () => openPromptsBtn!.click());
		assert.equal(document.querySelector('[data-testid="settings-nav-agent"]')?.getAttribute("aria-current"), "true");
		const promptsDrawer = document.querySelector<HTMLElement>('[data-testid="agent-prompts-drawer"]');
		assert.equal(promptsDrawer?.getAttribute("data-open"), "true", "jumping from Curricula force-opens System prompts disclosure");
	});

	it("gates Labs and unenabled Community plugins behind Developer mode while keeping active plugins manageable", async () => {
		setupDom();
		const plugins = [
			makePlugin("drawing-pad", { origin: "core", category: "instrument", enabled: true }),
			makePlugin("competitive-arena", { origin: "core", category: "room", enabled: false }),
			makePlugin("flashcards", { origin: "core", category: "room", enabled: true }),
			makePlugin("community-off", { origin: "community", enabled: false }),
			makePlugin("community-on", { origin: "community", enabled: true }),
		];
		const owner = createPluginWindowOwner({
			fetch: async () => Response.json({ plugins, directory: "/tmp/plugins", conflicts: [] }),
			importModule: async () => ({ activate() {} }),
			pathname: () => "/",
			navigate() {},
		});
		window.__lhPluginWindow = owner;
		const router = { bfcacheId: "ws5", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, async prefetch() {} };
		const connect = () => ({ close() {}, onOpen() {}, onEvent() {} });

		// Developer mode OFF: hides disabled Labs & disabled Community, preserves enabled ones.
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<AppRouterContext.Provider value={router}>
						<ServerEventsProvider connect={connect}>
							<PluginsProvider>
								<PluginsSection origin="core" developerMode={false} />
								<PluginsSection origin="community" developerMode={false} />
							</PluginsProvider>
						</ServerEventsProvider>
					</AppRouterContext.Provider>
				</InteractionLayersProvider>,
			);
		});
		assert.ok(document.querySelector('[data-testid="plugin-drawing-pad"]'), "core instrument visible");
		assert.equal(document.querySelector('[data-testid="plugin-competitive-arena"]'), null, "disabled lab gated off");
		assert.ok(document.querySelector('[data-testid="plugin-flashcards"]'), "enabled lab stays manageable");
		assert.equal(document.querySelector('[data-testid="plugin-community-off"]'), null, "disabled community gated off");
		assert.ok(document.querySelector('[data-testid="plugin-community-on"]'), "enabled community stays manageable");

		// Developer mode ON: reveals Labs disclosure and full Community catalog.
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<AppRouterContext.Provider value={router}>
						<ServerEventsProvider connect={connect}>
							<PluginsProvider>
								<PluginsSection origin="core" developerMode={true} />
								<PluginsSection origin="community" developerMode={true} />
							</PluginsProvider>
						</ServerEventsProvider>
					</AppRouterContext.Provider>
				</InteractionLayersProvider>,
			);
		});
		assert.ok(document.querySelector('[data-testid="core-plugins-labs"]'), "Labs disclosure revealed in Dev mode");
		assert.ok(document.querySelector('[data-testid="plugin-competitive-arena"]'), "disabled lab visible in Dev mode");
		assert.ok(document.querySelector('[data-testid="plugin-community-off"]'), "community plugins visible in Dev mode");
	});

	it("renders zero-shift Classroom Specimen and consistent ModelSlotPicker across Teacher & Curricula (Student vs Dev naming)", () => {
		const appearanceHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<AppearanceProvider initialAppearance={undefined} initialTheme={DEFAULT_THEME}>
					<AppearanceSection appearance={undefined} onSectionChange={() => true} />
				</AppearanceProvider>
			</InteractionLayersProvider>,
		);
		const specimenMatch = appearanceHtml.match(/<div[^>]*data-testid="appearance-preview"[^>]*>/);
		assert.ok(specimenMatch?.[0]?.includes("min-h-[16rem]"), "Specimen reserves stable min-height to avoid vertical jump");
		assert.ok(
			appearanceHtml.indexOf('data-testid="appearance-preview"') < appearanceHtml.indexOf('data-testid="group-motion"'),
			"Specimen sits inside Typography above Motion",
		);

		const models = { strong: { model: { provider: "anthropic", id: "claude-sonnet-4-20250514" } } };
		const studentTeacher = renderToStaticMarkup(
			<InteractionLayersProvider>
				<GeneralPreferencesProvider initialGeneral={{ developerMode: false }}>
					<AgentSection agent={undefined} models={models} graph={undefined} compaction={undefined} onSectionChange={() => true} onModelsChange={() => {}} onCompactionChange={() => true} />
				</GeneralPreferencesProvider>
			</InteractionLayersProvider>,
		);
		const devTeacher = renderToStaticMarkup(
			<InteractionLayersProvider>
				<GeneralPreferencesProvider initialGeneral={{ developerMode: true }}>
					<AgentSection agent={undefined} models={models} graph={undefined} compaction={undefined} onSectionChange={() => true} onModelsChange={() => {}} onCompactionChange={() => true} />
				</GeneralPreferencesProvider>
			</InteractionLayersProvider>,
		);
		const curriculaHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<GeneralPreferencesProvider initialGeneral={{ developerMode: false }}>
					<CurriculaSection curricula={undefined} models={models} onSectionChange={() => true} />
				</GeneralPreferencesProvider>
			</InteractionLayersProvider>,
		);
		assert.ok(studentTeacher.includes("Claude Sonnet 4"), "Student mode uses friendly model label");
		assert.ok(devTeacher.includes("claude-sonnet-4-20250514"), "Developer mode exposes raw model ID");
		assert.ok(curriculaHtml.includes('data-testid="curricula-model-trigger"'), "Curricula uses shared ModelSlotPicker");
		assert.ok(curriculaHtml.includes("Match Main teacher (Claude Sonnet 4)"), "Curricula calmly reflects inherited Main teacher");
	});

	it("PathPickerControl appends native OS-picked folders without duplicates and falls back cleanly without desktop bridge", async () => {
		assert.equal(mergePickedPath("/usr/bin", "/opt/bin", ":"), "/usr/bin:/opt/bin");
		assert.equal(mergePickedPath("/usr/bin:/opt/bin", "/opt/bin", ":"), "/usr/bin:/opt/bin");
		assert.equal(mergePickedPath("C:\\old", "C:\\new"), "C:\\new");

		setupDom();
		const commits: string[] = [];
		window.lh = {
			expandWindow() {},
			chooseAttachmentFolder: async () => "C:\\Tools\\MinGW\\bin",
		};
		await act(async () => {
			root!.render(
				<PathPickerControl
					kind="folder"
					value={"C:\\Python312"}
					multiSeparator=";"
					ariaLabel="Extra PATH"
					testid="path-picker-test"
					onCommit={(next) => {
						commits.push(next);
						return true;
					}}
				/>,
			);
		});
		const browse = document.querySelector<HTMLButtonElement>('[data-testid="path-picker-test-browse"]');
		assert.ok(browse, "desktop bridge reveals Browse… button");
		await act(async () => browse!.click());
		assert.deepEqual(commits, ["C:\\Python312;C:\\Tools\\MinGW\\bin"]);
	});
});
