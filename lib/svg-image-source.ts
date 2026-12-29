/**
 * Display-only repairs for isolated `<img src="data:image/svg+xml,...">` figures.
 * Never mutates stored SQLite records or exported `figure.svg` downloads.
 * Comments, CDATA and processing instructions are copied verbatim.
 */

export interface SvgImageSourceOptions {
	/** Display-only: omit a root-level full-bleed opaque white backdrop
	 *  (`<rect>` or root `<svg style="background: ...">`) so legacy white-backed
	 *  SVGs float seamlessly on Chalk `--exhibit-canvas` without inverting into
	 *  a dark slab. Never mutates stored/downloaded SVG bytes. */
	stripRootWhiteBackdrop?: boolean;
}

const PURE_OR_NEAR_WHITE_NAMED = new Set([
	"white",
	"#fff",
	"#ffff",
	"#ffffff",
	"#ffffffff",
	"#fafafa",
	"#fbfbfb",
	"#fcfcfc",
	"#fdfdfd",
	"#fefefe",
	"#f9f9f9",
	"#f8f9fa",
]);

function isWhiteLikeColor(raw: string | undefined): boolean {
	if (!raw) return false;
	const clean = raw.replace(/!important\s*$/i, "").trim().toLowerCase();
	if (!clean) return false;
	if (PURE_OR_NEAR_WHITE_NAMED.has(clean)) return true;
	const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(ff)?$/.exec(clean);
	if (hex6) {
		const r = Number.parseInt(hex6[1]!, 16);
		const g = Number.parseInt(hex6[2]!, 16);
		const b = Number.parseInt(hex6[3]!, 16);
		return r >= 248 && g >= 248 && b >= 248;
	}
	const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,|\s)\s*(\d+(?:\.\d+)?)\s*(?:,|\s)\s*(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*(\d*(?:\.\d+)?%?))?\s*\)$/.exec(clean);
	if (rgb) {
		const r = Number.parseFloat(rgb[1]!);
		const g = Number.parseFloat(rgb[2]!);
		const b = Number.parseFloat(rgb[3]!);
		const aRaw = rgb[4];
		const a =
			aRaw === undefined
				? 1
				: aRaw.endsWith("%")
					? Number.parseFloat(aRaw) / 100
					: Number.parseFloat(aRaw);
		return r >= 248 && g >= 248 && b >= 248 && Number.isFinite(a) && a >= 0.99;
	}
	return false;
}

function parseAttributes(tag: string): Map<string, string> {
	const out = new Map<string, string>();
	const openStripped = tag.replace(/^<[a-zA-Z][^\s/>]*/, "").replace(/\/?>$/, "");
	const attrRe = /\s([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
	for (const m of openStripped.matchAll(attrRe)) {
		const name = m[1]!.toLowerCase();
		const value = m[2] ?? m[3] ?? m[4] ?? "";
		out.set(name, value);
	}
	return out;
}

function parseInlineStyle(style: string | undefined): Map<string, string> {
	const out = new Map<string, string>();
	if (!style) return out;
	for (const decl of style.split(";")) {
		const colon = decl.indexOf(":");
		if (colon < 0) continue;
		const prop = decl.slice(0, colon).trim().toLowerCase();
		const val = decl.slice(colon + 1).trim();
		if (prop && val) out.set(prop, val);
	}
	return out;
}

function parseNumericLength(raw: string | undefined): number | null {
	if (!raw) return null;
	const m = /^([-+]?(?:\d+(?:\.\d+)?|\.\d+))(?:px)?$/i.exec(raw.trim());
	if (!m) return null;
	const n = Number.parseFloat(m[1]!);
	return Number.isFinite(n) ? n : null;
}

interface SvgBounds {
	minX: number;
	minY: number;
	width: number;
	height: number;
}

function extractRootBounds(rootAttrs: Map<string, string>): SvgBounds | null {
	const vb = rootAttrs.get("viewbox");
	if (vb) {
		const parts = vb.trim().split(/[\s,]+/).map(Number);
		if (
			parts.length === 4 &&
			parts.every(Number.isFinite) &&
			parts[2]! > 0 &&
			parts[3]! > 0
		) {
			return { minX: parts[0]!, minY: parts[1]!, width: parts[2]!, height: parts[3]! };
		}
	}
	const w = parseNumericLength(rootAttrs.get("width"));
	const h = parseNumericLength(rootAttrs.get("height"));
	if (w !== null && h !== null && w > 0 && h > 0) {
		return { minX: 0, minY: 0, width: w, height: h };
	}
	return null;
}

function stripWhiteBackgroundFromRootTag(svgOpenTag: string): string {
	return svgOpenTag.replace(
		/(\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
		(full, leadingSpace: string, dbl: string | undefined, sgl: string | undefined) => {
			const quote = dbl !== undefined ? '"' : "'";
			const rawStyle = dbl ?? sgl ?? "";
			const decls = rawStyle.split(";");
			let changed = false;
			const kept: string[] = [];
			for (const decl of decls) {
				const trimmed = decl.trim();
				if (!trimmed) continue;
				const colon = trimmed.indexOf(":");
				if (colon < 0) {
					kept.push(trimmed);
					continue;
				}
				const prop = trimmed.slice(0, colon).trim().toLowerCase();
				const val = trimmed.slice(colon + 1).trim();
				if ((prop === "background" || prop === "background-color") && isWhiteLikeColor(val)) {
					changed = true;
					continue;
				}
				kept.push(trimmed);
			}
			if (!changed) return full;
			if (kept.length === 0) return "";
			return `${leadingSpace}style=${quote}${kept.join("; ")}${quote}`;
		},
	);
}

function hasVisibleStroke(attrs: Map<string, string>, style: Map<string, string>): boolean {
	const stroke = (style.get("stroke") ?? attrs.get("stroke"))?.trim().toLowerCase();
	if (!stroke || stroke === "none" || stroke === "transparent") return false;
	const strokeOpacity = parseNumericLength(style.get("stroke-opacity") ?? attrs.get("stroke-opacity"));
	if (strokeOpacity !== null && strokeOpacity <= 0) return false;
	const strokeWidth = parseNumericLength(style.get("stroke-width") ?? attrs.get("stroke-width"));
	if (strokeWidth !== null && strokeWidth <= 0) return false;
	return true;
}

function isFullBleedWhiteBackdropRect(rectOpenTag: string, rootBounds: SvgBounds | null): boolean {
	const attrs = parseAttributes(rectOpenTag);
	const style = parseInlineStyle(attrs.get("style"));

	// Never strip a bordered geometric shape (e.g. a white square diagram box with a stroke).
	if (hasVisibleStroke(attrs, style)) return false;

	const fill = style.get("fill") ?? attrs.get("fill");
	if (!isWhiteLikeColor(fill)) return false;

	const fillOpacity = parseNumericLength(style.get("fill-opacity") ?? attrs.get("fill-opacity"));
	if (fillOpacity !== null && fillOpacity < 0.98) return false;

	const rawW = (style.get("width") ?? attrs.get("width"))?.trim().toLowerCase();
	const rawH = (style.get("height") ?? attrs.get("height"))?.trim().toLowerCase();
	const rawX = (style.get("x") ?? attrs.get("x"))?.trim().toLowerCase();
	const rawY = (style.get("y") ?? attrs.get("y"))?.trim().toLowerCase();

	// Case 1: explicit percentage full-bleed (width="100%" height="100%")
	if (rawW === "100%" && rawH === "100%") {
		const xZero = !rawX || rawX === "0" || rawX === "0px" || rawX === "0%";
		const yZero = !rawY || rawY === "0" || rawY === "0px" || rawY === "0%";
		if (xZero && yZero) return true;
		if (rootBounds) {
			const xNum = parseNumericLength(rawX);
			const yNum = parseNumericLength(rawY);
			if (
				(xZero || (xNum !== null && xNum <= rootBounds.minX + rootBounds.width * 0.01)) &&
				(yZero || (yNum !== null && yNum <= rootBounds.minY + rootBounds.height * 0.01))
			) {
				return true;
			}
		}
		return false;
	}

	// Case 2: numeric coverage >= 98% of root viewBox / width×height
	if (!rootBounds) return false;
	const rectW = parseNumericLength(rawW);
	const rectH = parseNumericLength(rawH);
	if (rectW === null || rectH === null) return false;

	const rectX = rawX ? parseNumericLength(rawX) : 0;
	const rectY = rawY ? parseNumericLength(rawY) : 0;
	if (rectX === null || rectY === null) return false;

	const xTol = rootBounds.width * 0.01;
	const yTol = rootBounds.height * 0.01;
	return (
		rectX <= rootBounds.minX + xTol &&
		rectY <= rootBounds.minY + yTol &&
		rectW >= rootBounds.width * 0.98 &&
		rectH >= rootBounds.height * 0.98 &&
		rectX + rectW >= rootBounds.minX + rootBounds.width * 0.98 &&
		rectY + rectH >= rootBounds.minY + rootBounds.height * 0.98
	);
}

const NON_DRAWABLE_HEAD_TAGS = new Set(["defs", "title", "desc", "metadata", "style"]);

const SVG_TOKEN_RE =
	/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<\/?[a-zA-Z](?:[^<>"']|"[^"]*"|'[^']*')*>|&nbsp;/g;

function stripBackdropTokens(svg: string): string {
	// Tokenize preserving exact non-tag text gaps so untouched bytes stay verbatim.
	const chunks: string[] = [];
	let lastIndex = 0;
	let rootBounds: SvgBounds | null = null;
	let insideRoot = false;
	let depth = 0;
	let inspectedFirstDrawable = false;
	let pendingCloseRect: { openIndex: number; gapAfterOpen: string } | null = null;

	for (const match of svg.matchAll(SVG_TOKEN_RE)) {
		const idx = match.index!;
		const token = match[0];
		const gap = svg.slice(lastIndex, idx);
		lastIndex = idx + token.length;

		if (pendingCloseRect) {
			// Matched `<rect ...>` without self-closing slash: only strip if body is empty/whitespace
			// and immediately followed by `</rect>`.
			if (/^\s*$/.test(gap) && /^<\/rect\s*>$/i.test(token)) {
				pendingCloseRect = null;
				continue;
			}
			// Non-empty rect body (e.g. contains <title> or children) — restore the open tag safely.
			chunks.push(svg.slice(pendingCloseRect.openIndex, idx - gap.length), gap, token);
			pendingCloseRect = null;
			continue;
		}

		chunks.push(gap);

		if (token.startsWith("<!--") || token.startsWith("<![CDATA[") || token.startsWith("<?") || token === "&nbsp;") {
			chunks.push(token);
			continue;
		}

		const isClosing = token.startsWith("</");
		const isSelfClosing = !isClosing && token.endsWith("/>");
		const nameMatch = /^<\/?([a-zA-Z][^\s/>]*)/.exec(token);
		const tagName = nameMatch?.[1]?.toLowerCase() ?? "";

		if (!insideRoot) {
			if (!isClosing && tagName === "svg") {
				insideRoot = true;
				depth = isSelfClosing ? 0 : 1;
				rootBounds = extractRootBounds(parseAttributes(token));
				chunks.push(stripWhiteBackgroundFromRootTag(token));
				continue;
			}
			chunks.push(token);
			continue;
		}

		if (isClosing) {
			depth = Math.max(0, depth - 1);
			chunks.push(token);
			continue;
		}

		// Inspect ONLY the very first drawable direct child element inside <svg> (depth === 1).
		if (depth === 1 && !inspectedFirstDrawable && !NON_DRAWABLE_HEAD_TAGS.has(tagName)) {
			inspectedFirstDrawable = true;
			if (tagName === "rect" && isFullBleedWhiteBackdropRect(token, rootBounds)) {
				if (isSelfClosing) {
					continue;
				}
				pendingCloseRect = { openIndex: idx, gapAfterOpen: "" };
				continue;
			}
		}

		if (!isSelfClosing) depth++;
		chunks.push(token);
	}

	if (pendingCloseRect) {
		chunks.push(svg.slice(pendingCloseRect.openIndex));
	} else {
		chunks.push(svg.slice(lastIndex));
	}
	return chunks.join("");
}

export function svgImageSource(svg: string, options?: SvgImageSourceOptions): string {
	let foundRoot = false;
	const repaired = svg.replace(SVG_TOKEN_RE, (token) => {
		if (token.startsWith("<!--") || token.startsWith("<![CDATA[") || token.startsWith("<?")) return token;
		if (!foundRoot && /^<svg(?=[\s/>])/i.test(token)) {
			foundRoot = true;
			// Consume complete attribute values, so text mentioning xmlns
			// inside a different attribute cannot masquerade as a declaration.
			const attrs = token.matchAll(/\s([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g);
			const hasNamespace = Array.from(attrs).some((attr) => attr[1] === "xmlns");
			if (!hasNamespace) token = token.replace(/^<svg/i, '$& xmlns="http://www.w3.org/2000/svg"');
		}
		return token.replace(/&nbsp;/g, "&#160;");
	});
	return options?.stripRootWhiteBackdrop ? stripBackdropTokens(repaired) : repaired;
}
