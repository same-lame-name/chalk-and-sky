import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { installModalDom } from "./modal-dom.ts";
import { InteractionLayersProvider, useOptionalInteractionLayers, type InteractionLayersController } from "../components/interaction-layers.tsx";
import { FileDropRegistryProvider } from "../components/file-drop-context.tsx";
import { formatZoomPercent } from "../components/pan-zoom.ts";

const bootstrap = parseHTML("<html><body></body></html>");
const savedBoot = new Map(["window", "document"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
Object.assign(globalThis, { window: bootstrap.window, document: bootstrap.document });
const { AssetFocusStage } = await import("../components/platform/asset-focus-stage.tsx");
for (const [k, d] of savedBoot) {
	if (d) Object.defineProperty(globalThis, k, d);
	else Reflect.deleteProperty(globalThis, k);
}

let root: Root | null = null;
let cleanupDom: (() => void) | null = null;

function setupDom() {
	const dom = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
	const globals = {
		window: dom.window,
		self: dom.window,
		document: dom.document,
		HTMLElement: dom.window.HTMLElement,
		Element: dom.window.Element,
		SVGElement: dom.window.SVGElement,
		Node: dom.window.Node,
		ResizeObserver: class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
		requestAnimationFrame: (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		},
		cancelAnimationFrame: () => {},
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	const restoreModal = installModalDom(dom);
	const proto = dom.window.HTMLElement.prototype;
	const origW = Object.getOwnPropertyDescriptor(proto, "clientWidth");
	const origH = Object.getOwnPropertyDescriptor(proto, "clientHeight");
	const origRect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
	Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => 800 });
	Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => 600 });
	Object.defineProperty(proto, "getBoundingClientRect", {
		configurable: true,
		value: () => ({ top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON() {} }),
	});

	root = createRoot(dom.document.querySelector("#root")!);
	let controller: InteractionLayersController | null = null;
	function Probe() {
		controller = useOptionalInteractionLayers();
		return null;
	}
	const render = async (node: React.ReactNode) => {
		await act(async () => {
			root!.render(
				<FileDropRegistryProvider globalGuard contentRoot={dom.document.body}>
					<InteractionLayersProvider>
						<Probe />
						{node}
					</InteractionLayersProvider>
				</FileDropRegistryProvider>,
			);
		});
	};
	cleanupDom = () => {
		if (origW) Object.defineProperty(proto, "clientWidth", origW);
		else Reflect.deleteProperty(proto, "clientWidth");
		if (origH) Object.defineProperty(proto, "clientHeight", origH);
		else Reflect.deleteProperty(proto, "clientHeight");
		if (origRect) Object.defineProperty(proto, "getBoundingClientRect", origRect);
		else Reflect.deleteProperty(proto, "getBoundingClientRect");
		restoreModal();
		for (const [k, d] of saved) {
			if (d) Object.defineProperty(globalThis, k, d);
			else Reflect.deleteProperty(globalThis, k);
		}
	};
	return { dom, render, controller: () => controller! };
}

afterEach(async () => {
	await act(async () => {
		root?.unmount();
	});
	await new Promise((r) => setTimeout(r, 10));
	root = null;
	cleanupDom?.();
	cleanupDom = null;
});

describe("AssetFocusStage (#24, R2 — UI-WS1)", () => {
	it("formatZoomPercent formats scale ratios as rounded tabular percentages", () => {
		assert.equal(formatZoomPercent(1), "100%");
		assert.equal(formatZoomPercent(1.254), "125%");
		assert.equal(formatZoomPercent(0.5), "50%");
	});

	it("renders pan-zoom mode with WCO-safe top inset, canonical capability header order, [ - | % | + ] zoom capsule, 0/+/- keys, drag reset & R2 reduced-motion parity", async () => {
		const f = setupDom();
		let closedReason: string | undefined;
		let inverted = false;
		let downloaded = 0;

		await f.render(
			<AssetFocusStage
				mode="pan-zoom"
				title="Unit circle $\sin^2\theta + \cos^2\theta = 1$"
				caption="Figure 1"
				box={{ w: 400, h: 300 }}
				hasContent
				plateTone="paper"
				plateToggle={{
					checked: inverted,
					onChange: (n) => {
						inverted = n;
					},
					label: "Invert plate",
					hint: "Toggle light/dark plate",
					testId: "stage-plate-toggle",
				}}
				copySource={{
					getText: () => "<svg/>",
					testId: "stage-copy",
				}}
				download={{
					label: "Download SVG",
					onClick: () => {
						downloaded++;
					},
					testId: "stage-download",
				}}
				onClose={(reason) => {
					closedReason = reason ?? "unknown";
					return "closed";
				}}
			>
				{/* eslint-disable-next-line @next/next/no-img-element */}
				<img src="data:image/svg+xml,<svg/>" alt="Unit circle" data-testid="isolated-svg-img" />
			</AssetFocusStage>,
		);

		const backdrop = f.dom.document.querySelector<HTMLElement>('[data-testid="asset-focus-backdrop"]')!;
		const stage = f.dom.document.querySelector<HTMLElement>('[data-testid="asset-focus-stage"]')!;
		assert.ok(backdrop && stage);
		assert.equal(backdrop.style.paddingTop, "var(--lh-focus-stage-top)", "must clear Electron WCO via --lh-focus-stage-top");
		assert.ok(backdrop.className.includes("lh-no-drag"));
		assert.equal(stage.getAttribute("role"), "dialog");
		assert.equal(stage.getAttribute("aria-modal"), "true");
		assert.equal(stage.dataset.assetFocusMode, "pan-zoom");
		assert.ok(f.dom.document.querySelector('[data-testid="isolated-svg-img"]'), "preserves <img> SVG isolation");
		assert.equal(f.controller().getSnapshot().length, 1);
		assert.equal(f.controller().getSnapshot()[0]?.freezeTranscript, true);

		// Verify canonical action ordering: [Plate · Copy · Download · Close ×]
		const actions = f.dom.document.querySelector('[data-testid="asset-focus-actions"]')!;
		const actionOrder = [...actions.querySelectorAll("[data-testid]")].map((el) => el.getAttribute("data-testid"));
		assert.deepEqual(actionOrder, ["stage-plate-toggle", "stage-copy", "stage-download", "asset-focus-close"]);

		// Download callback fires
		await act(async () => {
			f.dom.document.querySelector<HTMLButtonElement>('[data-testid="stage-download"]')!.click();
		});
		assert.equal(downloaded, 1);

		// Unified zoom capsule & 0/+/- keyboard shortcuts
		const fitBtn = f.dom.document.querySelector<HTMLButtonElement>('[data-testid="asset-focus-fit"]')!;
		const initialPct = fitBtn.textContent;
		assert.equal(initialPct, "150%", "400x300 box in 800x600 viewport clamps fit zoom to FIT_ZOOM_MAX=1.5");

		await act(async () => {
			const ev = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(ev, { key: "+" });
			f.dom.window.dispatchEvent(ev);
		});
		assert.equal(fitBtn.textContent, "188%", "+ zooms in by 1.25x");

		await act(async () => {
			const ev = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(ev, { key: "-" });
			f.dom.window.dispatchEvent(ev);
		});
		assert.equal(fitBtn.textContent, "150%", "- zooms back out");

		await act(async () => {
			const ev = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(ev, { key: "+" });
			f.dom.window.dispatchEvent(ev);
		});
		await act(async () => {
			const ev = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(ev, { key: "0" });
			f.dom.window.dispatchEvent(ev);
		});
		assert.equal(fitBtn.textContent, "150%", "0 resets to fit view");

		// R2: reducedMotion zeroes pan-zoom transform transition directly inside AssetFocusStage
		const canvas = f.dom.document.querySelector<HTMLElement>('[data-testid="asset-focus-canvas"]')!;
		await act(async () => {
			f.dom.document.documentElement.dataset.lhReducedMotion = "true";
			// Re-trigger zoom to verify transition stays "none" under reduced motion
			const ev = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(ev, { key: "+" });
			f.dom.window.dispatchEvent(ev);
		});
		assert.equal(canvas.style.transition, "none", "R2: pan-zoom transform transition must be 'none' under reduced motion");

		// Interrupted pointer drag resets cursor-grabbing on lostpointercapture
		const viewport = f.dom.document.querySelector<HTMLElement>('[data-testid="asset-focus-viewport"]')!;
		await act(async () => {
			const down = new f.dom.window.Event("pointerdown", { bubbles: true, cancelable: true });
			Object.assign(down, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
			viewport.dispatchEvent(down);
		});
		assert.ok(viewport.classList.contains("cursor-grabbing"));
		await act(async () => {
			viewport.dispatchEvent(new f.dom.window.Event("lostpointercapture", { bubbles: true }));
		});
		assert.equal(viewport.classList.contains("cursor-grabbing"), false);

		// Escape closes the stage through InteractionLayers
		await act(async () => {
			const esc = new f.dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(esc, { key: "Escape" });
			f.controller().captureKeyDown(esc as unknown as KeyboardEvent);
			stage.dispatchEvent(esc);
		});
		assert.equal(closedReason, "escape");
	});

	it("renders iframe mode strictly with sandbox='allow-scripts' (never allow-same-origin) and optional dark-adapt class", async () => {
		const f = setupDom();
		let closeCalls = 0;

		await f.render(
			<AssetFocusStage
				mode="iframe"
				title="Fourier Epicycles"
				srcDoc="<!doctype html><body>Demo</body>"
				darkAdapted
				onClose={() => {
					closeCalls++;
					return "closed";
				}}
			/>,
		);

		const stage = f.dom.document.querySelector<HTMLElement>('[data-testid="asset-focus-stage"]')!;
		assert.equal(stage.dataset.assetFocusMode, "iframe");
		const iframe = f.dom.document.querySelector<HTMLIFrameElement>('[data-testid="asset-focus-iframe"]')!;
		assert.ok(iframe);
		assert.equal(iframe.getAttribute("sandbox"), "allow-scripts", "must NEVER include allow-same-origin");
		assert.equal(iframe.getAttribute("title"), "Fourier Epicycles");
		assert.ok(iframe.className.includes("lh-svg-dark-adapt"));

		// Close button triggers onClose
		await act(async () => {
			f.dom.document.querySelector<HTMLButtonElement>('[data-testid="asset-focus-close"]')!.click();
		});
		assert.equal(closeCalls, 1);
	});
});
