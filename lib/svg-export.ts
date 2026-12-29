/**
 * STANDALONE SVG EXPORT SERIALIZER (Initiative 20).
 *
 * Used by Download SVG on theme-bound DOM SVGs (`mermaid` / Pele, `smiles`,
 * `abc`, `tikz`) — never on generated `visual` figures (which download
 * untouched original bytes).
 *
 * Guarantees exported `.svg` files remain 100% legible in external white
 * viewers (macOS Preview, Windows Edge, Notion, Google Docs) even when
 * exported from Chalk dark mode:
 *   1. Ensures `xmlns="http://www.w3.org/2000/svg"`.
 *   2. Resolves CSS `var(--...)` custom properties in presentation attributes
 *      and inline `style` declarations against live `getComputedStyle`.
 *   3. Normalizes relative root `width` units (`em`, `rem`, `%`) and missing
 *      `height` onto explicit numeric `viewBox` dimensions.
 *   4. Prepends a `viewBox`-anchored solid background `<rect>` filled with the
 *      viewport's computed `rgb(...)` surface (correctly covering negative or
 *      offset `viewBox` origins in TikZ and Pele).
 *
 * Honest boundary: downloaded TikZ SVGs using custom TeX `@font-face` faces
 * fall back to system serif outside the browser unless glyphs are converted
 * to paths.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const COLOR_PRESENTATION_ATTRS = [
	"fill",
	"stroke",
	"color",
	"stop-color",
	"flood-color",
	"lighting-color",
] as const;

export interface SvgViewBox {
	readonly minX: number;
	readonly minY: number;
	readonly width: number;
	readonly height: number;
}

export interface StandaloneSvgExportOptions {
	/** Explicit concrete CSS color (e.g. `rgb(34, 39, 36)` or `#faf7f0`) for the
	 *  prepended solid backdrop `<rect>`. */
	backgroundColor?: string;
	/** Optional live ancestor (e.g. `[data-exhibit-viewport]`) whose computed
	 *  `backgroundColor` is sampled when `backgroundColor` is omitted. */
	backdropElement?: Element | null;
}

export function parseSvgViewBox(raw: string | null | undefined): SvgViewBox | null {
	if (!raw) return null;
	const parts = raw.trim().split(/[\s,]+/).map(Number);
	if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2]! <= 0 || parts[3]! <= 0) {
		return null;
	}
	return { minX: parts[0]!, minY: parts[1]!, width: parts[2]!, height: parts[3]! };
}

/**
 * Pure recursive resolver for CSS `var(--token, fallback)` expressions.
 * Handles nested fallbacks like `var(--pele-fg, var(--chalk, #ece8df))`.
 */
export function resolveCssVarsInValue(
	value: string,
	lookupVar: (name: string) => string,
	depth = 0,
): string {
	if (depth > 8 || !value.includes("var(")) return value;
	let out = "";
	let i = 0;
	while (i < value.length) {
		const start = value.indexOf("var(", i);
		if (start < 0) {
			out += value.slice(i);
			break;
		}
		out += value.slice(i, start);
		// Find matching closing paren accounting for nested parens.
		let parenDepth = 1;
		let j = start + 4;
		let commaAt = -1;
		while (j < value.length && parenDepth > 0) {
			const ch = value[j]!;
			if (ch === "(") parenDepth++;
			else if (ch === ")") parenDepth--;
			else if (ch === "," && parenDepth === 1 && commaAt < 0) commaAt = j;
			if (parenDepth > 0) j++;
		}
		if (parenDepth !== 0) {
			out += value.slice(start);
			break;
		}
		const nameRaw = commaAt >= 0 ? value.slice(start + 4, commaAt) : value.slice(start + 4, j);
		const fallbackRaw = commaAt >= 0 ? value.slice(commaAt + 1, j).trim() : "";
		const varName = nameRaw.trim();
		const lookedUp = varName.startsWith("--") ? lookupVar(varName).trim() : "";
		const chosen = lookedUp || fallbackRaw;
		out += chosen ? resolveCssVarsInValue(chosen, lookupVar, depth + 1) : value.slice(start, j + 1);
		i = j + 1;
	}
	return out;
}

function isConcreteOpaqueColor(raw: string | null | undefined): raw is string {
	if (!raw) return false;
	const clean = raw.trim().toLowerCase();
	if (!clean || clean === "transparent" || clean === "none" || clean === "initial" || clean === "inherit") {
		return false;
	}
	// External SVG viewers (macOS Preview, Word/Docs) do not evaluate color-mix() or var().
	if (clean.includes("color-mix(") || clean.includes("var(")) return false;
	if (/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/.test(clean)) return false;
	if (/^rgba?\([^)]*\/\s*0(?:\.0+)?%?\s*\)$/.test(clean)) return false;
	return true;
}

/** Normalize non-universal computed colors (such as Chromium's `oklab(...)` or `color-mix(...)`)
 *  to concrete `rgb(...)` via a 1×1 canvas pixel read so external SVG viewers
 *  (macOS Preview, Windows Edge, Illustrator, Word, Google Docs) render them reliably. */
export function normalizeExportColor(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return trimmed;
	const lower = trimmed.toLowerCase();
	if (
		lower.startsWith("rgb(") ||
		lower.startsWith("rgba(") ||
		/^#[0-9a-f]{3,8}$/i.test(trimmed)
	) {
		return trimmed;
	}
	if (typeof document !== "undefined" && typeof document.createElement === "function") {
		try {
			const canvas = document.createElement("canvas");
			canvas.width = 1;
			canvas.height = 1;
			const ctx = canvas.getContext?.("2d", { willReadFrequently: true }) ?? canvas.getContext?.("2d");
			if (ctx) {
				ctx.clearRect(0, 0, 1, 1);
				ctx.fillStyle = trimmed;
				// Note: Modern Chromium returns CSS Color 4 strings (like `oklab(...)`)
				// directly from `ctx.fillStyle`, so we must rasterize 1×1 and read RGBA pixels.
				ctx.fillRect(0, 0, 1, 1);
				const data = ctx.getImageData?.(0, 0, 1, 1)?.data;
				if (data && data.length >= 4 && data[3]! > 0) {
					const [r, g, b, a] = [data[0]!, data[1]!, data[2]!, data[3]!];
					if (a === 255) return `rgb(${r}, ${g}, ${b})`;
					return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
				}
				const parsed = ctx.fillStyle;
				if (
					typeof parsed === "string" &&
					parsed &&
					!parsed.toLowerCase().includes("oklab(") &&
					!parsed.toLowerCase().includes("oklch(") &&
					!parsed.toLowerCase().includes("color-mix(")
				) {
					return parsed;
				}
			}
		} catch {
			/* fall back to raw string */
		}
	}
	return trimmed;
}

/** Resolve the export backdrop color from explicit option or live computed element style. */
export function resolveExportBackgroundColor(
	options?: StandaloneSvgExportOptions,
	svgEl?: Element | null,
): string | null {
	if (isConcreteOpaqueColor(options?.backgroundColor)) {
		return normalizeExportColor(options.backgroundColor.trim());
	}
	if (typeof getComputedStyle !== "function") return null;
	const candidates: (Element | null | undefined)[] = [
		options?.backdropElement,
		svgEl?.closest?.("[data-exhibit-viewport]"),
		svgEl?.parentElement,
		typeof document !== "undefined" ? document.documentElement : null,
	];
	for (const el of candidates) {
		if (!el) continue;
		try {
			const bg = getComputedStyle(el).backgroundColor;
			if (isConcreteOpaqueColor(bg)) return normalizeExportColor(bg.trim());
		} catch {
			/* try next candidate */
		}
	}
	return null;
}

function formatNum(n: number): string {
	return String(Math.round(n * 100) / 100);
}

function parsePlainPx(raw: string | null): number | null {
	if (!raw) return null;
	const m = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(raw.trim());
	if (!m) return null;
	const n = Number.parseFloat(m[1]!);
	return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Serialize a live rendered DOM `<svg>` (Mermaid/Pele, SMILES, ABC, TikZ) into a
 * self-contained standalone `.svg` string with resolved theme tokens, normalized
 * dimensions, and a `viewBox`-anchored solid background `<rect>`.
 */
export function serializeStandaloneSvg(
	svgEl: Element,
	options?: StandaloneSvgExportOptions,
): string {
	const clone = svgEl.cloneNode(true) as Element;
	if (!clone.getAttribute("xmlns")) {
		clone.setAttribute("xmlns", SVG_NS);
	}

	const canCompute = typeof getComputedStyle === "function";
	const rootComputed =
		canCompute && typeof document !== "undefined" && document.documentElement
			? getComputedStyle(document.documentElement)
			: null;

	const liveNodes: Element[] = [svgEl, ...Array.from(svgEl.querySelectorAll("*"))];
	const cloneNodes: Element[] = [clone, ...Array.from(clone.querySelectorAll("*"))];

	const makeLookup = (liveNode: Element) => {
		let computed: CSSStyleDeclaration | null | undefined;
		const read = (style: CSSStyleDeclaration | null | undefined, name: string): string => {
			if (!style) return "";
			try {
				return style.getPropertyValue(name).trim();
			} catch {
				return "";
			}
		};
		return (varName: string): string => {
			if (computed === undefined) {
				try {
					computed = canCompute ? getComputedStyle(liveNode) : null;
				} catch {
					computed = null;
				}
			}
			const local = read(computed, varName);
			if (local) return local;
			return read(rootComputed, varName);
		};
	};

	const pairCount = Math.min(liveNodes.length, cloneNodes.length);
	for (let i = 0; i < pairCount; i++) {
		const liveNode = liveNodes[i]!;
		const cloneNode = cloneNodes[i]!;
		const lookup = makeLookup(liveNode);

		for (const attr of COLOR_PRESENTATION_ATTRS) {
			const val = cloneNode.getAttribute(attr);
			if (!val) continue;
			let resolved = val.includes("var(") ? resolveCssVarsInValue(val, lookup) : val;
			if (/(?:light-dark|color-mix|oklab|oklch)\(/i.test(resolved) && canCompute) {
				try {
					const computedAttr = getComputedStyle(liveNode).getPropertyValue(attr).trim();
					if (isConcreteOpaqueColor(computedAttr)) {
						resolved = normalizeExportColor(computedAttr);
					}
				} catch {
					/* fall back to resolved */
				}
			}
			if (resolved && resolved !== val) cloneNode.setAttribute(attr, resolved);
		}

		const styleAttr = cloneNode.getAttribute("style");
		if (styleAttr && styleAttr.includes("var(")) {
			cloneNode.setAttribute("style", resolveCssVarsInValue(styleAttr, lookup));
		}

		if (cloneNode.localName === "style" && cloneNode.textContent && cloneNode.textContent.includes("var(")) {
			cloneNode.textContent = resolveCssVarsInValue(cloneNode.textContent, lookup);
		}
	}

	// Preserve inherited text color on root <svg> so `currentColor` strokes/labels
	// inside Pele/ABC don't snap to black when opened outside the Chalk host.
	if (canCompute) {
		try {
			const liveRootColor = getComputedStyle(svgEl).color;
			if (isConcreteOpaqueColor(liveRootColor) && !clone.getAttribute("color")) {
				clone.setAttribute("color", normalizeExportColor(liveRootColor));
			}
		} catch {
			/* ignore */
		}
	}

	// Normalize relative widths (e.g. TikZ's `em` width) and omitted height onto
	// explicit numeric dimensions derived from `viewBox`.
	const vb = parseSvgViewBox(clone.getAttribute("viewBox"));
	if (vb) {
		const rawW = clone.getAttribute("width");
		const rawH = clone.getAttribute("height");
		const numW = parsePlainPx(rawW);
		const numH = parsePlainPx(rawH);
		if (numW === null) {
			clone.setAttribute("width", formatNum(vb.width));
			if (numH === null) clone.setAttribute("height", formatNum(vb.height));
		} else if (numH === null) {
			clone.setAttribute("height", formatNum((numW * vb.height) / vb.width));
		}
	}

	// Prepend a viewBox-anchored solid backdrop <rect> so Chalk-mode light ink
	// remains 100% legible on white external viewers (Preview, Edge, Notion, Docs).
	const bg = resolveExportBackgroundColor(options, svgEl);
	if (bg && clone.ownerDocument) {
		const rect = clone.ownerDocument.createElementNS
			? clone.ownerDocument.createElementNS(SVG_NS, "rect")
			: clone.ownerDocument.createElement("rect");
		if (vb) {
			rect.setAttribute("x", formatNum(vb.minX));
			rect.setAttribute("y", formatNum(vb.minY));
			rect.setAttribute("width", formatNum(vb.width));
			rect.setAttribute("height", formatNum(vb.height));
		} else {
			rect.setAttribute("x", "0");
			rect.setAttribute("y", "0");
			rect.setAttribute("width", "100%");
			rect.setAttribute("height", "100%");
		}
		rect.setAttribute("fill", bg);
		rect.setAttribute("data-exhibit-export-backdrop", "true");
		clone.insertBefore(rect, clone.firstChild);
	}

	if (typeof XMLSerializer !== "undefined") {
		try {
			return new XMLSerializer().serializeToString(clone);
		} catch {
			/* fall back to outerHTML in non-XML DOM shims */
		}
	}
	return clone.outerHTML;
}
