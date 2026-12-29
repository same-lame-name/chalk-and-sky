import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { ClassroomText } from "../components/classroom-text.tsx";
import { PathText } from "../components/file-path-chip.tsx";
import { hasBlockMarkdown, hasInlineFormatting } from "../components/inline-math-text.tsx";
import { PluginUiHost, createPluginUiStore } from "../components/plugin-ui-host.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ModelMenuList } from "../components/settings/model-menu.tsx";
import { isVisionSelectable, type ModelCatalogEntry } from "../src/core/contracts/models.ts";
import { getLiveDiscoveredModel, hasUnknownLiveModality, invalidateLiveModelsCache, refreshLiveProviderModels } from "../src/server/live-models.ts";

function docFor(node: React.ReactNode) {
	return parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;
}

describe("ClassroomText canonical rendering contract", () => {
	it("renders inline math, bold, italic, and code through the shared Settings-controlled pipeline", () => {
		const doc = docFor(
			<ClassroomText variant="inline">
				{"Energy **conserves**: $E = \\frac{1}{2}mv^2$ with *units* `J`"}
			</ClassroomText>,
		);
		assert.ok(doc.querySelector(".katex"), "inline variant must render KaTeX");
		assert.equal(doc.querySelector("strong")?.textContent, "conserves");
		assert.equal(doc.querySelector("em")?.textContent, "units");
		assert.equal(doc.querySelector("code")?.textContent, "J");
		assert.doesNotMatch(doc.body.textContent!, /\\frac/);
	});

	it("truncates preview variant math-safely without ever slicing inside LaTeX commands", () => {
		const longEq = "Check whether $v_B > v_A \\iff \\frac{dG}{dt} > 0$ holds throughout the entire interval when acceleration is larger than velocity.";
		const doc = docFor(<ClassroomText variant="preview" maxChars={60}>{longEq}</ClassroomText>);
		assert.ok(doc.querySelector(".katex"), "preview variant must render complete KaTeX");
		assert.doesNotMatch(doc.body.textContent!, /\\frac|\\iff/);
	});

	it("renders static-block variant through HostMarkdown with zero auxiliary controls", () => {
		const doc = docFor(<ClassroomText variant="static-block">{"## Idea\n\n$a^2 + b^2 = c^2$"}</ClassroomText>);
		assert.ok(doc.querySelector(".katex"));
		assert.equal(doc.querySelector("button"), null);
	});

	it("renders _italic_, ~~strike~~, and safe https links while protecting snake_case, javascript: URLs, and math subscripts (UI-WS1)", () => {
		assert.equal(hasInlineFormatting("_italic_"), true);
		assert.equal(hasInlineFormatting("~~strike~~"), true);
		assert.equal(hasInlineFormatting("[docs](https://example.com)"), true);
		const doc = docFor(
			<ClassroomText variant="inline">
				{"Use _emphasis_, ~~removed~~, [guide](https://example.com), snake_case_var, [bad](javascript:alert(1)), and $a_i + b_j$"}
			</ClassroomText>,
		);
		assert.equal(doc.querySelector("em")?.textContent, "emphasis");
		assert.equal(doc.querySelector("del")?.textContent, "removed");
		const links = [...doc.querySelectorAll("a")];
		assert.equal(links.length, 1, "only https?:// links should render as anchors");
		assert.equal(links[0]?.getAttribute("href"), "https://example.com");
		assert.equal(links[0]?.textContent, "guide");
		assert.ok(doc.body.textContent?.includes("snake_case_var"));
		assert.ok(doc.body.textContent?.includes("[bad](javascript:alert(1))"));
		assert.ok(doc.querySelector(".katex"), "inline math subscripts stay KaTeX");
	});

	it("PathText renders learner $$ display math and fenced code blocks cleanly (UI-WS1)", () => {
		assert.equal(hasBlockMarkdown("plain sentence"), false);
		assert.equal(hasBlockMarkdown("Proof:\n\n$$\nx^2 + y^2 = r^2\n$$"), true);
		assert.equal(hasBlockMarkdown("```py\nprint(1)\n```"), true);
		const doc = docFor(<PathText text={"Proof:\n\n$$\nx^2 + y^2 = r^2\n$$\n\n```py\nprint(1)\n```"} />);
		assert.ok(doc.querySelector(".katex"), "learner display math renders via KaTeX");
		assert.ok(doc.querySelector("pre") || doc.querySelector('[data-testid="md-code"]'), "learner code fence renders as code block");
	});
});

describe("Plugin SDK ui.mountRichText and PluginTree rich-text contract", () => {
	it("mounts inline, preview, and tree math through ClassroomText and supports live updates + disposal", async () => {
		const dom = parseHTML("<!doctype html><html><body><div id='host'></div><div id='inline'></div><div id='tree'></div></body></html>");
		const globals = {
			window: dom.window,
			self: dom.window,
			document: dom.document,
			HTMLElement: dom.window.HTMLElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			IS_REACT_ACT_ENVIRONMENT: true,
		};
		const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
		Object.assign(globalThis, globals);

		const store = createPluginUiStore();
		const root = createRoot(document.querySelector("#host")!);
		const lifetime = new AbortController();
		const scope = new AbortController();
		const ui = store.createUi({ signal: lifetime.signal, pluginId: "contract-proof" });

		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<PluginUiHost store={store} />
					</InteractionLayersProvider>,
				);
			});

			const inlineTarget = document.querySelector<HTMLElement>("#inline")!;
			let handle!: ReturnType<typeof ui.mountRichText>;
			await act(async () => {
				handle = ui.mountRichText(
					inlineTarget,
					{ text: "Slope **is** $\\frac{dy}{dx}$", variant: "inline" },
					{ signal: scope.signal },
				);
			});
			assert.ok(inlineTarget.querySelector(".katex"), "ui.mountRichText(inline) must render KaTeX");
			assert.equal(inlineTarget.querySelector("strong")?.textContent, "is");

			await act(async () => {
				handle.update({ text: "Preview $v_B > v_A \\iff \\frac{dG}{dt} > 0$", variant: "preview", maxChars: 60 });
			});
			assert.ok(inlineTarget.querySelector(".katex"));
			assert.doesNotMatch(inlineTarget.textContent!, /\\frac/);

			const treeTarget = document.querySelector<HTMLElement>("#tree")!;
			await act(async () => {
				ui.mountTree(
					treeTarget,
					{
						label: "Equations",
						rows: [{ key: "r1", content: "Einstein $E = mc^2$", cells: { formula: "$p = mv$" } }],
						columns: [{ key: "formula", header: "Momentum", width: "1fr" }],
					},
					{ signal: scope.signal },
				);
			});
			assert.ok(treeTarget.querySelector(".katex"), "PluginTree string cells must render math automatically");

			await act(async () => {
				handle.dispose();
			});
			assert.equal(inlineTarget.textContent, "");
		} finally {
			scope.abort();
			lifetime.abort();
			await act(async () => root.unmount());
			for (const [k, d] of saved) {
				if (d) Object.defineProperty(globalThis, k, d);
				else Reflect.deleteProperty(globalThis, k);
			}
		}
	});
});

describe("Static guardrail: core content surfaces never regress to raw unrendered interpolations", () => {
	it("enforces centralized rich-text rendering across audited content components", () => {
		const root = path.resolve(import.meta.dirname, "../components");
		const guarded: Array<{ file: string; forbidden: RegExp; mustUse: RegExp }> = [
			{ file: "citation-chip.tsx", forbidden: /<(?:span|div|p|button)[^>]*>\{label\}<\/(?:span|div|p|button)>/, mustUse: /ClassroomText/ },
			{ file: "plugin-tree.tsx", forbidden: /typeof value === "string" \? value/, mustUse: /ClassroomText/ },
			{ file: "composer-actions.tsx", forbidden: /<(?:span|div|p|button)[^>]*>\{pick\.name\}<\/(?:span|div|p|button)>/, mustUse: /ClassroomText/ },
			{ file: "graph-context-card.tsx", forbidden: /<(?:span|div|p)[^>]*>\{p\.statement\}<\/(?:span|div|p)>/, mustUse: /ClassroomText/ },
			{ file: "side-thread.tsx", forbidden: /<blockquote[^>]*>\{text\}<\/blockquote>/, mustUse: /ClassroomText/ },
		];
		for (const check of guarded) {
			const src = fs.readFileSync(path.join(root, check.file), "utf8");
			assert.doesNotMatch(src, check.forbidden, `${check.file} regressed to raw string interpolation`);
			assert.match(src, check.mustUse, `${check.file} must route content through centralized rich-text renderer`);
		}
	});
});

describe("Model catalog: Vision prioritization and zero price display", () => {
	const base = (over: Partial<ModelCatalogEntry>): ModelCatalogEntry => ({
		id: "m",
		name: "Model",
		provider: "openai",
		reasoning: true,
		input: ["text"],
		supportedLevels: ["low", "high"],
		cost: { input: 2.5, output: 10, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 16_384,
		...over,
	});

	it("never displays USD token prices in ModelMenuList while keeping quiet CLI/subscription tags", () => {
		const html = renderToStaticMarkup(
			<ModelMenuList
				models={[
					base({ id: "gpt-5.2", name: "GPT-5.2", provider: "openai", cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 } }),
					base({ id: "claude-sonnet", name: "Claude Sonnet", provider: "claude-code", cost: null }),
				]}
				effectiveId="gpt-5.2"
				effectiveProvider="openai"
				onPick={() => {}}
			/>,
		);
		assert.doesNotMatch(html, /\$\d/);
		assert.doesNotMatch(html, /USD per 1M|Price unavailable/);
		assert.match(html, />CLI billing</);
		assert.match(html, /128k/);
	});

	it("keeps unknown-modality live models selectable in Vision while prioritizing known image-capable models first", () => {
		const textOnlyExplicit = base({ id: "openrouter-text-only", name: "Text Only", provider: "openrouter", input: ["text"] });
		const unknownLive = base({ id: "codex-new-gen", name: "Codex New", provider: "openai", input: ["text"], modalityKnown: false });
		const knownVision = base({ id: "z-vision-pro", name: "Z Vision Pro", provider: "google", input: ["text", "image"] });

		assert.equal(isVisionSelectable(textOnlyExplicit), false);
		assert.equal(isVisionSelectable(unknownLive), true);
		assert.equal(isVisionSelectable(knownVision), true);

		const doc = docFor(
			<ModelMenuList
				vision
				models={[textOnlyExplicit, unknownLive, knownVision]}
				effectiveId={undefined}
				onPick={() => {}}
			/>,
		);
		const options = [...doc.querySelectorAll('[data-testid^="model-option-"]')].map((el) => el.getAttribute("data-testid"));
		assert.deepEqual(options, ["model-option-z-vision-pro", "model-option-codex-new-gen"]);
	});

	it("marks newly discovered OpenAI models without API modality metadata as unknown-modality", async () => {
		invalidateLiveModelsCache();
		process.env.OPENAI_API_KEY = "sk-test-modality-check-9999";
		try {
			await refreshLiveProviderModels({
				force: true,
				readKey: (envVar) => (envVar === "OPENAI_API_KEY" ? "sk-test-modality-check-9999" : undefined),
				fetchFn: async () => Response.json({ data: [{ id: "o5-future-codename" }] }),
			});
			const m = getLiveDiscoveredModel("openai", "o5-future-codename");
			assert.ok(m, "new OpenAI model should be discovered");
			assert.equal(hasUnknownLiveModality(m), true, "OpenAI /v1/models omits modality metadata so model must stay Vision-selectable");
		} finally {
			invalidateLiveModelsCache();
			delete process.env.OPENAI_API_KEY;
		}
	});
});
