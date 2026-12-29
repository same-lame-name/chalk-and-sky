import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { singleLineStem } from "../components/answered-card.tsx";
import { SkySyncPill } from "../components/sky-sync-pill.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { RefreshActionButton, RefreshModelsButton } from "../components/settings/refresh-models-button.tsx";
import { validateWritableKeyShape } from "../src/server/keys.ts";
import { MOTION_CONTRACT } from "../src/core/motion-contract.ts";
import { BrandMark } from "../components/lh-mark.tsx";
import { Hint } from "../components/ui/hint.tsx";
import { TooltipProvider } from "../components/ui/tooltip.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { ActivityProvider } from "../components/activity-dock.tsx";
import { CURATED_CODE_FONTS, CURATED_READING_FONTS, typographyVars, type TypographyInput } from "../src/core/index.ts";
import { repairMathForDisplay } from "../src/core/math-delims.ts";
import { selectedModelUnavailable } from "../components/setup-cta.tsx";
import { ensureGeminiFunctionCallSignatures } from "../src/agent/models.ts";

const BASE_TYPO: TypographyInput = {
	fontFamily: null,
	studentFont: null,
	codeFont: null,
	titleFont: "match-teacher",
	asideFont: "match-teacher",
	uiFont: null,
	sketchFont: null,
	proseFontSize: 20,
	lineRhythm: "balanced",
	readingWidth: "comfortable",
	headingWeight: 600,
	boldWeight: 650,
	codeLigatures: true,
	proseLigatures: true,
	sessionNameSerif: true,
};

function withDom<T>(fn: (dom: ReturnType<typeof parseHTML>) => Promise<T>): Promise<T> {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	Object.assign(dom.window, {
		getComputedStyle: () => ({
			marginLeft: "0px",
			marginRight: "0px",
			paddingLeft: "0px",
			paddingRight: "0px",
			getPropertyValue: () => "",
		}),
	});
	const globals: Record<string, unknown> = {
		window: dom.window,
		document: dom.document,
		HTMLElement: dom.window.HTMLElement,
		Element: dom.window.Element,
		Node: dom.window.Node,
		SVGElement: dom.window.SVGElement,
		Event: dom.window.Event,
		CustomEvent: dom.window.CustomEvent,
		getComputedStyle: dom.window.getComputedStyle,
		MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
		IS_REACT_ACT_ENVIRONMENT: true,
		requestAnimationFrame: (cb: FrameRequestCallback) => { cb(0); return 1; },
		cancelAnimationFrame: () => {},
		fetch: async (input: unknown) => {
			const url = String(input);
			if (url.includes("/coverage")) {
				return Response.json({
					coverage: {
						chatId: "chat_1",
						coveredCount: 4,
						uncoveredCount: 6,
						totalMessages: 10,
						uncoveredTokens: 1800,
						running: false,
					},
				});
			}
			if (url.includes("/api/settings")) {
				return Response.json({ settings: { graph: { enabled: true, extractionChunkTokens: 4000 } } });
			}
			return Response.json({ active: [] });
		},
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	for (const [k, v] of Object.entries(globals)) {
		Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
	}
	return fn(dom).finally(() => {
		for (const [k, desc] of saved) {
			if (desc) Object.defineProperty(globalThis, k, desc);
			else Reflect.deleteProperty(globalThis, k);
		}
	});
}

describe("Ease-of-reading & Chalk & Sky polish", () => {
	it("singleLineStem flattens multi-line bulleted stems into one clean summary line", () => {
		const raw = "Consider the following weighted graph:\n- Edge $A \\to B$ has weight 4\n- Edge $B \\to C$ has weight 2\nWhat is the shortest path?";
		const flat = singleLineStem(raw);
		assert.ok(!flat.includes("\n"), "no newlines remain");
		assert.ok(!flat.includes("- Edge"), "bullet markers stripped");
		assert.ok(flat.startsWith("Consider the following weighted graph:"));
	});

	it("SkySyncPill mounts cleanly for both Teaching and Practice rooms with coverage", async () => {
		await withDom(async (dom) => {
			const { createRoot } = await import("react-dom/client");
			const root = createRoot(dom.document.getElementById("root")!);
			try {
				await act(async () => {
					root.render(
						<ServerEventsProvider connect={() => ({ close() {}, onOpen() {}, onEvent() {} })}>
							<InteractionLayersProvider>
								<ActivityProvider>
									<div>
										<SkySyncPill chatId="chat_teach" kind="teach" />
										<SkySyncPill chatId="chat_practice" kind="practice" />
									</div>
								</ActivityProvider>
							</InteractionLayersProvider>
						</ServerEventsProvider>,
					);
				});
				await act(async () => {
					await new Promise((r) => setTimeout(r, 20));
				});
				const pills = dom.document.querySelectorAll('[data-testid="sky-sync-pill"]');
				assert.equal(pills.length, 2, "renders for both Teaching and Practice");
				assert.ok(pills[0]!.textContent?.includes("Add to Sky"));
				assert.ok(pills[1]!.textContent?.includes("Add to Sky"));
			} finally {
				await act(async () => root.unmount());
				await new Promise((r) => setTimeout(r, 15));
			}
		});
	});

	it("HomeGreeting fresh onboarding is calm, concise, omits provider names, and offers real starter topics", () => {
		const html = renderToStaticMarkup(
			<HomeGreeting
				initialRows={[]}
				needsSetup
				onOpenSetup={() => {}}
				onPickStarter={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="home-setup-cta"'));
		assert.ok(html.includes("Set up your teacher"));
		assert.ok(html.includes("Why Bayes"));
		assert.ok(!html.includes("Anthropic"), "provider names stay inside Setup, not on fresh Home");
		assert.ok(!html.includes("OpenRouter"), "provider names stay inside Setup, not on fresh Home");
		assert.ok(!html.includes("sample-lesson"), "disconnected fake sample modal is retired");
	});

	it("curated font roster stays compact and includes Literata, Google Sans, Google Sans Flex, Iosevka, and Fira Code", () => {
		assert.ok(CURATED_READING_FONTS.length <= 10, "compact curated roster avoids selection fatigue");
		for (const fam of ["Literata", "IBM Plex Sans", "Google Sans", "Google Sans Flex", "Iosevka", "JetBrains Mono", "Fira Code"]) {
			assert.ok(CURATED_READING_FONTS.includes(fam), `reading roster includes ${fam}`);
		}
		assert.ok(CURATED_CODE_FONTS.includes("Iosevka"));
		assert.ok(CURATED_CODE_FONTS.includes("Fira Code"));
	});

	it("selectedModelUnavailable never fires a false positive while a catalog refresh is in flight", () => {
		const stubCatalog = {
			models: [],
			defaults: null,
			rolePins: {} as never,
			slots: { strong: null, cheap: null, vision: null },
			providers: [],
		};
		assert.equal(selectedModelUnavailable(stubCatalog, "antigravity:gemini-4-neon", true), false);
		assert.equal(selectedModelUnavailable(stubCatalog, "antigravity:gemini-4-neon", false), true);
	});

	it("RefreshModelsButton & RefreshActionButton reserve stable width via stacked grid cells and MOTION_CONTRACT minBusyDwellMs", () => {
		const idle = renderToStaticMarkup(<RefreshModelsButton refreshing={false} onRefresh={() => {}} testId="refresh-btn" />);
		const busy = renderToStaticMarkup(<RefreshModelsButton refreshing onRefresh={() => {}} testId="refresh-btn" />);
		const cliCheck = renderToStaticMarkup(
			<RefreshActionButton refreshing={false} failed idleLabel="Check again" busyLabel="Checking…" doneLabel="Verified" onRefresh={() => {}} testId="cli-btn" />,
		);
		assert.ok(idle.includes("col-start-1 row-start-1"));
		assert.ok(idle.includes("Refresh models"));
		assert.ok(busy.includes("Refreshing…"));
		assert.ok(busy.includes("disabled"));
		assert.ok(cliCheck.includes("Check again"));
		assert.ok(cliCheck.includes("Checking…"));
		assert.equal(MOTION_CONTRACT.durationMs.minBusyDwellMs, 380);
	});

	it("validateWritableKeyShape accepts valid provider and tool keys and returns string errors on bad shapes", () => {
		assert.deepEqual(validateWritableKeyShape("GEMINI_API_KEY", "AIzaSyValidShapeKey1234567890"), { ok: true });
		assert.deepEqual(validateWritableKeyShape("DEEPSEEK_API_KEY", "sk-deepseek-valid-shape-12345"), { ok: true });
		const empty = validateWritableKeyShape("GEMINI_API_KEY", "   ");
		assert.equal(empty.ok, false);
		if (!empty.ok) assert.equal(typeof empty.error, "string");
	});

	it("typographyVars defaults to Literata for Teacher/Titles, Google Sans for UI, and Google Sans Flex for Student", () => {
		const vars = typographyVars(BASE_TYPO, "dark");
		assert.equal(vars["--font-prose"], "var(--font-literata), Georgia, Cambria, serif");
		assert.equal(vars["--font-title"], "var(--font-literata), Georgia, Cambria, serif");
		assert.equal(vars["--font-student"], "var(--font-google-sans-flex), var(--font-google-sans), ui-sans-serif, system-ui, sans-serif");
		assert.equal(vars["--font-ui"], "var(--font-google-sans), ui-sans-serif, system-ui, sans-serif");
	});

	it("repairMathForDisplay unwraps backticked inline math like `$?$` without touching `$HOME` or `$5`", () => {
		assert.equal(repairMathForDisplay("That vertical gap marked `$?$` is the drop."), "That vertical gap marked $?$ is the drop.");
		assert.equal(repairMathForDisplay("Run `$HOME/bin` or pay `$5`."), "Run `$HOME/bin` or pay `$5`.");
	});

	it("Hint strips native title attributes on wrapped children so Chromium never shows double tooltips", () => {
		const html = renderToStaticMarkup(
			<TooltipProvider>
				<Hint label="Draw a sketch">
					<button type="button" title="Draw">Draw</button>
				</Hint>
			</TooltipProvider>,
		);
		assert.doesNotMatch(html, /\btitle="/);
	});

	it("BrandMark renders the Chalk & Sky constellation-above-horizon mark", () => {
		const html = renderToStaticMarkup(<BrandMark className="size-5" />);
		assert.ok(html.includes('cx="12" cy="5.8"'));
		assert.ok(html.includes("M4 18.8Q12 16.4 20 18.8"));
	});

	it("typographyVars derives a pure monotonic golden-ratio scale from Reading size", () => {
		const vars = typographyVars(BASE_TYPO, "dark");
		const px = (k: string) => Number.parseFloat(vars[k]!);
		assert.ok(px("--lh-size-h1") > px("--lh-size-h2"));
		assert.ok(px("--lh-size-h2") > px("--lh-size-h3"));
		assert.ok(px("--lh-size-h3") > px("--lh-prose-size"));
		assert.equal(vars["--lh-col-w"], "min(92%, calc(var(--lh-prose-size, 18px) * 39))");
		assert.equal(vars["--lh-math-inline-scale"], "1.04em");
		assert.equal(vars["--lh-math-display-scale"], "1.12em");
	});

	it("ensureGeminiFunctionCallSignatures injects skip_thought_signature_validator on unsigned first model functionCall", () => {
		const payload = {
			contents: [
				{ role: "user", parts: [{ text: "hello" }] },
				{
					role: "model",
					parts: [
						{ functionCall: { name: "list_sessions", args: {} } },
						{ functionCall: { name: "read_graph", args: {} }, thoughtSignature: "REAL_SIG==" },
					],
				},
			],
		};
		const patched = ensureGeminiFunctionCallSignatures(payload) as typeof payload;
		assert.equal(
			(patched.contents[1]!.parts[0] as { thoughtSignature?: string }).thoughtSignature,
			"skip_thought_signature_validator",
		);
		assert.equal(
			(patched.contents[1]!.parts[1] as { thoughtSignature?: string }).thoughtSignature,
			"REAL_SIG==",
		);
	});
});
