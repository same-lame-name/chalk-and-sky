import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { renderMermaid } from "../components/mermaid-render.ts";
import { svgImageSource } from "../lib/svg-image-source.ts";
import {
	normalizeExportColor,
	parseSvgViewBox,
	resolveCssVarsInValue,
	serializeStandaloneSvg,
} from "../lib/svg-export.ts";

describe("svgImageSource display-only stripRootWhiteBackdrop (Initiative 20 Phase 1)", () => {
	it("strips full-bleed self-closing and paired white backdrop <rect> after metadata/defs", () => {
		const selfClosing =
			`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">` +
			`<defs><marker id="a"><path d="M0 0L4 4"/></marker></defs>` +
			`<title>Plot</title>` +
			`<!-- backdrop -->` +
			`<rect width="100%" height="100%" fill="#ffffff"/>` +
			`<circle cx="100" cy="100" r="40" fill="#414db3"/>` +
			`</svg>`;
		const stripped = svgImageSource(selfClosing, { stripRootWhiteBackdrop: true });
		assert.doesNotMatch(stripped, /<rect\b/);
		assert.match(stripped, /<circle cx="100"/);
		assert.match(stripped, /<defs>/);
		assert.equal(
			svgImageSource(stripped, { stripRootWhiteBackdrop: true }),
			stripped,
			"stripRootWhiteBackdrop is idempotent",
		);
		// Default mode (flag off) keeps the original bytes untouched
		assert.equal(svgImageSource(selfClosing), selfClosing);

		const paired =
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640">` +
			`<rect x="0" y="0" width="640" height="640" fill="white">   </rect>` +
			`<line x1="0" y1="0" x2="640" y2="640" stroke="#26231e"/>` +
			`</svg>`;
		const strippedPaired = svgImageSource(paired, { stripRootWhiteBackdrop: true });
		assert.doesNotMatch(strippedPaired, /<rect\b/);
		assert.match(strippedPaired, /<line x1="0"/);
	});

	it("strips near-white fills (#fafafa, rgb(255,255,255)) and root <svg style='background: white'>", () => {
		const rootStyleOnly = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" style="background: #ffffff"><path d="M0 0L10 10"/></svg>`;
		const out1 = svgImageSource(rootStyleOnly, { stripRootWhiteBackdrop: true });
		assert.doesNotMatch(out1, /style=/);
		assert.match(out1, /<path d="M0 0L10 10"\/>/);

		const rootStyleMixed = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" style="font-family: sans-serif; background-color: rgb(255, 255, 255); color: #222"><rect x="0" y="0" width="400" height="300" fill="#fafafa"/><text>Hi</text></svg>`;
		const out2 = svgImageSource(rootStyleMixed, { stripRootWhiteBackdrop: true });
		assert.match(out2, /style="font-family: sans-serif; color: #222"/);
		assert.doesNotMatch(out2, /background-color/);
		assert.doesNotMatch(out2, /<rect\b/);
		assert.match(out2, /<text>Hi<\/text>/);
	});

	it("NEVER strips bordered white geometric boxes, colored backdrops, partial rects, nested rects, or later rects", () => {
		// 1. Bordered white full-bleed geometry square (has visible stroke)
		const bordered = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640"><rect x="0" y="0" width="640" height="640" fill="#ffffff" stroke="#26231e" stroke-width="2"/><text>Box</text></svg>`;
		assert.equal(svgImageSource(bordered, { stripRootWhiteBackdrop: true }), bordered);

		// 2. Colored/cream backdrop (e.g., chessboard cream #f0d9b5)
		const cream = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640"><rect width="100%" height="100%" fill="#f0d9b5"/></svg>`;
		assert.equal(svgImageSource(cream, { stripRootWhiteBackdrop: true }), cream);

		// 3. Partial white rect (< 98% coverage)
		const partial = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><rect x="0" y="0" width="400" height="500" fill="#ffffff"/></svg>`;
		assert.equal(svgImageSource(partial, { stripRootWhiteBackdrop: true }), partial);

		// 4. White rect nested inside <g> or <clipPath>
		const nested = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><g><rect width="100%" height="100%" fill="white"/></g></svg>`;
		assert.equal(svgImageSource(nested, { stripRootWhiteBackdrop: true }), nested);

		// 5. White rect drawn AFTER another drawable element
		const afterOther = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><circle cx="50" cy="50" r="20"/><rect width="100%" height="100%" fill="white"/></svg>`;
		assert.equal(svgImageSource(afterOther, { stripRootWhiteBackdrop: true }), afterOther);
	});
});

describe("serializeStandaloneSvg theme-bound DOM SVG export (Initiative 20 Phase 1)", () => {
	it("parses standard, negative-origin, and comma-separated viewBoxes cleanly", () => {
		assert.deepEqual(parseSvgViewBox("-72 -72 240 160"), { minX: -72, minY: -72, width: 240, height: 160 });
		assert.deepEqual(parseSvgViewBox("0, 0, 800, 500"), { minX: 0, minY: 0, width: 800, height: 500 });
		assert.equal(parseSvgViewBox("0 0 0 100"), null);
		assert.equal(parseSvgViewBox("invalid"), null);
	});

	it("recursively resolves nested CSS var() expressions with fallbacks", () => {
		const vars: Record<string, string> = {
			"--pele-fg": "var(--chalk)",
			"--chalk": "#ece8df",
			"--pele-accent": "#aabafa",
		};
		const lookup = (name: string) => vars[name] ?? "";
		assert.equal(resolveCssVarsInValue("var(--pele-fg)", lookup), "#ece8df");
		assert.equal(resolveCssVarsInValue("var(--missing, var(--pele-accent, #000))", lookup), "#aabafa");
		assert.equal(
			resolveCssVarsInValue("stroke: var(--pele-fg); fill: var(--pele-accent)", lookup),
			"stroke: #ece8df; fill: #aabafa",
		);
	});

	it("resolves CSS variables, normalizes em width, and prepends a viewBox-anchored solid backdrop rect for negative-origin Chalk SVGs", () => {
		const dom = parseHTML(
			`<html><body><div data-exhibit-viewport=""><svg viewBox="-72 -72 240 160" width="29.04em" fill="var(--rich-code-blocks-black)"><path d="M-50 0L100 0" stroke="var(--pele-fg)" style="fill: var(--pele-accent)"/></svg></div></body></html>`,
		);
		const savedGetComputedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

		const viewport = dom.document.querySelector("[data-exhibit-viewport]")!;
		const svg = dom.document.querySelector("svg")!;

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: dom.document,
		});
		Object.defineProperty(globalThis, "getComputedStyle", {
			configurable: true,
			writable: true,
			value: (el: Element) => ({
				backgroundColor: el === viewport ? "rgb(34, 39, 36)" : "rgba(0, 0, 0, 0)",
				color: "rgb(236, 232, 223)",
				getPropertyValue: (prop: string) => {
					const map: Record<string, string> = {
						"--rich-code-blocks-black": "#ece8df",
						"--pele-fg": "#ece8df",
						"--pele-accent": "#aabafa",
					};
					return map[prop] ?? "";
				},
			}),
		});

		try {
			const serialized = serializeStandaloneSvg(svg, { backdropElement: viewport });
			const parsed = parseHTML(serialized);
			const outSvg = parsed.document.querySelector("svg")!;
			assert.ok(outSvg, "serialized output contains root <svg>");
			assert.equal(outSvg.getAttribute("xmlns"), "http://www.w3.org/2000/svg");
			assert.equal(outSvg.getAttribute("width"), "240");
			assert.equal(outSvg.getAttribute("height"), "160");
			assert.equal(outSvg.getAttribute("fill"), "#ece8df");
			assert.doesNotMatch(serialized, /var\(--/);

			const backdrop = outSvg.firstElementChild!;
			assert.equal(backdrop.localName, "rect", "solid backdrop rect is prepended as first child");
			assert.equal(backdrop.getAttribute("x"), "-72");
			assert.equal(backdrop.getAttribute("y"), "-72");
			assert.equal(backdrop.getAttribute("width"), "240");
			assert.equal(backdrop.getAttribute("height"), "160");
			assert.equal(backdrop.getAttribute("fill"), "rgb(34, 39, 36)");

			const pathEl = outSvg.querySelector("path")!;
			assert.equal(pathEl.getAttribute("stroke"), "#ece8df");
			assert.match(pathEl.getAttribute("style") ?? "", /fill:\s*#aabafa/);

			// Ensure live DOM was NOT mutated
			assert.equal(svg.getAttribute("width"), "29.04em");
			assert.equal(svg.getAttribute("fill"), "var(--rich-code-blocks-black)");
			assert.equal(svg.querySelector("[data-exhibit-export-backdrop]"), null);
		} finally {
			if (savedGetComputedStyle) Object.defineProperty(globalThis, "getComputedStyle", savedGetComputedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
			if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("resolves real Pele (mermaid) chained custom properties and prepends Chalk backdrop on export", () => {
		const rendered = renderMermaid("graph TD\nA --> B");
		assert.equal(rendered.error, null);
		const dom = parseHTML(`<html><body><div data-exhibit-viewport="">${rendered.svg}</div></body></html>`);
		const savedGetComputedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const viewport = dom.document.querySelector("[data-exhibit-viewport]")!;
		const svg = dom.document.querySelector("svg")!;

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: dom.document,
		});
		Object.defineProperty(globalThis, "getComputedStyle", {
			configurable: true,
			writable: true,
			value: (el: Element) => ({
				backgroundColor: el === viewport ? "rgb(34, 39, 36)" : "rgba(0, 0, 0, 0)",
				color: "rgb(236, 232, 223)",
				getPropertyValue: (prop: string) => {
					const map: Record<string, string> = {
						"--_bg": "var(--pele-bg)",
						"--_fg": "var(--pele-fg)",
						"--_l": "var(--pele-line)",
						"--_s": "var(--pele-surface)",
						"--_b": "var(--pele-border)",
						"--_r": "var(--pele-radius)",
						"--pele-bg": "#1d211f",
						"--pele-fg": "#ece8df",
						"--pele-line": "#d3d0c8",
						"--pele-surface": "#242a26",
						"--pele-border": "#6e7771",
						"--pele-radius": "8px",
						"--pele-font": "sans-serif",
						"--pele-font-mono": "monospace",
						"--pele-muted": "#aba79e",
						"--pele-surface-alt": "#323834",
						"--pele-accent": "#aabafa",
					};
					return map[prop] ?? "";
				},
			}),
		});

		try {
			const serialized = serializeStandaloneSvg(svg, { backdropElement: viewport });
			assert.doesNotMatch(serialized, /var\(--/, "zero unresolved CSS vars remain in exported Pele SVG");
			const parsed = parseHTML(serialized);
			const outSvg = parsed.document.querySelector("svg")!;
			const backdrop = outSvg.firstElementChild!;
			assert.equal(backdrop.localName, "rect");
			assert.equal(backdrop.getAttribute("fill"), "rgb(34, 39, 36)");
			assert.equal(outSvg.getAttribute("fill"), "#ece8df");
		} finally {
			if (savedGetComputedStyle) Object.defineProperty(globalThis, "getComputedStyle", savedGetComputedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
			if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("normalizes CSS Color 4 oklab(...) via 1×1 canvas getImageData to universal rgb(...) for external SVG viewers", () => {
		const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => ({
					width: 0,
					height: 0,
					getContext: () => ({
						fillStyle: "",
						clearRect() {},
						fillRect() {},
						getImageData: () => ({ data: new Uint8ClampedArray([34, 39, 36, 255]) }),
					}),
				}),
			},
		});
		try {
			assert.equal(normalizeExportColor("oklab(0.267184 -0.00918433 0.00370303)"), "rgb(34, 39, 36)");
			assert.equal(normalizeExportColor("rgb(250, 248, 242)"), "rgb(250, 248, 242)");
			assert.equal(normalizeExportColor("#faf8f2"), "#faf8f2");
		} finally {
			if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("resolves CSS light-dark(...) SVG presentation attributes to concrete rgb(...) on standalone export", () => {
		const dom = parseHTML(
			`<html><body><div data-exhibit-viewport=""><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" fill="light-dark(rgb(230, 230, 230), rgb(50, 54, 51))" stroke="light-dark(rgb(51, 51, 51), rgb(166, 164, 157))"/></svg></div></body></html>`,
		);
		const savedGetComputedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const viewport = dom.document.querySelector("[data-exhibit-viewport]")!;
		const svg = dom.document.querySelector("svg")!;
		const circle = dom.document.querySelector("circle")!;

		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.document });
		Object.defineProperty(globalThis, "getComputedStyle", {
			configurable: true,
			writable: true,
			value: (el: Element) => ({
				backgroundColor: el === viewport ? "rgb(34, 39, 36)" : "rgba(0, 0, 0, 0)",
				color: "rgb(236, 232, 223)",
				getPropertyValue: (prop: string) => {
					if (el === circle && prop === "fill") return "rgb(50, 54, 51)";
					if (el === circle && prop === "stroke") return "rgb(166, 164, 157)";
					return "";
				},
			}),
		});

		try {
			const serialized = serializeStandaloneSvg(svg, { backdropElement: viewport });
			assert.doesNotMatch(serialized, /light-dark\(/i, "zero CSS light-dark() remains in exported SVG");
			assert.match(serialized, /fill="rgb\(50, 54, 51\)"/);
			assert.match(serialized, /stroke="rgb\(166, 164, 157\)"/);
		} finally {
			if (savedGetComputedStyle) Object.defineProperty(globalThis, "getComputedStyle", savedGetComputedStyle);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
			if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
});
