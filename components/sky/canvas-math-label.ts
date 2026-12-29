/**
 * Pure Canvas 2D inline-math run parser, word-wrapper, and renderer for Sky
 * node labels.
 *
 * Keeps Canvas 2D rendering synchronous, font-safe (no SVG foreignObject CORS
 * or timing glitches), and zero-cost per frame (runs are parsed and wrapped
 * once per geometry build in `GraphCanvasRenderer.buildGeometry`).
 */

export interface MathTextRun {
	text: string;
	italic?: boolean;
	script?: "sub" | "sup";
}

export interface MathLabelLine {
	runs: MathTextRun[];
	width: number;
}

const OPERATOR_NAMES = new Set([
	"sin",
	"cos",
	"tan",
	"cot",
	"sec",
	"csc",
	"arcsin",
	"arccos",
	"arctan",
	"sinh",
	"cosh",
	"tanh",
	"ln",
	"log",
	"exp",
	"lim",
	"max",
	"min",
	"sup",
	"inf",
	"det",
	"gcd",
	"mod",
	"deg",
	"arg",
	"dim",
	"ker",
	"Pr",
]);

const SYMBOL_MACROS: Record<string, { text: string; italic?: boolean }> = {
	// Lowercase Greek
	alpha: { text: "α", italic: true },
	beta: { text: "β", italic: true },
	gamma: { text: "γ", italic: true },
	delta: { text: "δ", italic: true },
	epsilon: { text: "ε", italic: true },
	varepsilon: { text: "ε", italic: true },
	zeta: { text: "ζ", italic: true },
	eta: { text: "η", italic: true },
	theta: { text: "θ", italic: true },
	vartheta: { text: "θ", italic: true },
	iota: { text: "ι", italic: true },
	kappa: { text: "κ", italic: true },
	lambda: { text: "λ", italic: true },
	mu: { text: "μ", italic: true },
	nu: { text: "ν", italic: true },
	xi: { text: "ξ", italic: true },
	pi: { text: "π", italic: true },
	varpi: { text: "π", italic: true },
	rho: { text: "ρ", italic: true },
	varrho: { text: "ρ", italic: true },
	sigma: { text: "σ", italic: true },
	varsigma: { text: "ς", italic: true },
	tau: { text: "τ", italic: true },
	upsilon: { text: "υ", italic: true },
	phi: { text: "φ", italic: true },
	varphi: { text: "φ", italic: true },
	chi: { text: "χ", italic: true },
	psi: { text: "ψ", italic: true },
	omega: { text: "ω", italic: true },
	// Uppercase Greek
	Gamma: { text: "Γ" },
	Delta: { text: "Δ" },
	Theta: { text: "Θ" },
	Lambda: { text: "Λ" },
	Xi: { text: "Ξ" },
	Pi: { text: "Π" },
	Sigma: { text: "Σ" },
	Phi: { text: "Φ" },
	Psi: { text: "Ψ" },
	Omega: { text: "Ω" },
	// Operators & relations
	circ: { text: "°" },
	degree: { text: "°" },
	times: { text: "×" },
	cdot: { text: "·" },
	div: { text: "÷" },
	pm: { text: "±" },
	mp: { text: "∓" },
	le: { text: "≤" },
	leq: { text: "≤" },
	ge: { text: "≥" },
	geq: { text: "≥" },
	ne: { text: "≠" },
	neq: { text: "≠" },
	approx: { text: "≈" },
	equiv: { text: "≡" },
	sim: { text: "∼" },
	propto: { text: "∝" },
	infty: { text: "∞" },
	partial: { text: "∂" },
	nabla: { text: "∇" },
	sum: { text: "∑" },
	prod: { text: "∏" },
	int: { text: "∫" },
	to: { text: "→" },
	rightarrow: { text: "→" },
	leftarrow: { text: "←" },
	leftrightarrow: { text: "↔" },
	Rightarrow: { text: "⇒" },
	implies: { text: "⇒" },
	Leftarrow: { text: "⇐" },
	Leftrightarrow: { text: "⇔" },
	iff: { text: "⇔" },
	in: { text: "∈" },
	notin: { text: "∉" },
	subset: { text: "⊂" },
	subseteq: { text: "⊆" },
	cup: { text: "∪" },
	cap: { text: "∩" },
	forall: { text: "∀" },
	exists: { text: "∃" },
	land: { text: "∧" },
	wedge: { text: "∧" },
	lor: { text: "∨" },
	vee: { text: "∨" },
	neg: { text: "¬" },
	lnot: { text: "¬" },
	angle: { text: "∠" },
	perp: { text: "⊥" },
	parallel: { text: "∥" },
	dots: { text: "…" },
	ldots: { text: "…" },
	cdots: { text: "…" },
	hbar: { text: "ℏ" },
	ell: { text: "ℓ", italic: true },
};

const TEXT_GROUP_MACROS = new Set(["text", "mathrm", "operatorname", "mathbf", "mathsf", "mathtt", "textrm"]);
const WRAP_GROUP_MACROS = new Set(["mathit", "boldsymbol", "vec", "hat", "bar", "overline", "tilde", "dot", "ddot"]);

const BLACKBOARD_BOLD: Readonly<Record<string, string>> = {
	R: "ℝ",
	N: "ℕ",
	Z: "ℤ",
	Q: "ℚ",
	C: "ℂ",
	P: "ℙ",
	E: "𝔼",
	F: "𝔽",
	H: "ℍ",
};

const CALLIGRAPHIC: Readonly<Record<string, string>> = {
	A: "𝒜",
	B: "ℬ",
	C: "𝒞",
	D: "𝒟",
	E: "ℰ",
	F: "ℱ",
	G: "𝒢",
	H: "ℋ",
	I: "ℐ",
	J: "𝒥",
	K: "𝒦",
	L: "ℒ",
	M: "ℳ",
	N: "𝒩",
	O: "𝒪",
	P: "𝒫",
	Q: "𝒬",
	R: "ℛ",
	S: "𝒮",
	T: "𝒯",
	U: "𝒰",
	V: "𝒱",
	W: "𝒲",
	X: "𝒳",
	Y: "𝒴",
	Z: "𝒵",
};

function readBracedGroup(src: string, start: number): { content: string; next: number } | null {
	let i = start;
	while (i < src.length && src[i] === " ") i++;
	if (src[i] !== "{") return null;
	let depth = 0;
	const innerStart = i + 1;
	for (let j = i; j < src.length; j++) {
		if (src[j] === "\\" && j + 1 < src.length) {
			j++;
			continue;
		}
		if (src[j] === "{") depth++;
		else if (src[j] === "}") {
			depth--;
			if (depth === 0) {
				return { content: src.slice(innerStart, j), next: j + 1 };
			}
		}
	}
	return null;
}

function readSingleTokenOrGroup(src: string, start: number): { content: string; next: number } {
	let i = start;
	while (i < src.length && src[i] === " ") i++;
	if (i >= src.length) return { content: "", next: i };
	if (src[i] === "{") {
		const g = readBracedGroup(src, i);
		if (g) return g;
	}
	if (src[i] === "\\") {
		let j = i + 1;
		while (j < src.length && /[A-Za-z]/.test(src[j]!)) j++;
		if (j === i + 1 && j < src.length) j++;
		return { content: src.slice(i, j), next: j };
	}
	return { content: src[i]!, next: i + 1 };
}

function parseMathExpression(
	expr: string,
	out: MathTextRun[],
	ctx: { script?: "sub" | "sup"; forceUpright?: boolean },
): void {
	let i = 0;
	while (i < expr.length) {
		const ch = expr[i]!;

		// Collapse whitespace inside math cleanly
		if (/\s/.test(ch)) {
			// Preserve explicit spaces around operators, skip redundant leading/trailing spaces
			const prev = out[out.length - 1]?.text ?? "";
			if (prev && !prev.endsWith(" ")) {
				out.push({ text: " ", script: ctx.script });
			}
			while (i < expr.length && /\s/.test(expr[i]!)) i++;
			continue;
		}

		// Grouping braces `{...}`
		if (ch === "{") {
			const g = readBracedGroup(expr, i);
			if (g) {
				parseMathExpression(g.content, out, ctx);
				i = g.next;
				continue;
			}
		}

		// Subscript / superscript
		if (ch === "_" || ch === "^") {
			const scriptKind = ch === "_" ? "sub" : "sup";
			const arg = readSingleTokenOrGroup(expr, i + 1);
			// Special-case `^\circ` / `^{\circ}` -> upright `°` at baseline
			if (scriptKind === "sup" && (arg.content.trim() === "\\circ" || arg.content.trim() === "\\degree")) {
				out.push({ text: "°", script: ctx.script });
				i = arg.next;
				continue;
			}
			parseMathExpression(arg.content, out, {
				script: ctx.script ?? scriptKind,
				forceUpright: ctx.forceUpright,
			});
			i = arg.next;
			continue;
		}

		// LaTeX macros
		if (ch === "\\") {
			const nextCh = expr[i + 1];
			if (nextCh === undefined) break;
			if (!/[A-Za-z]/.test(nextCh)) {
				// Escaped punctuation or spacing command
				if (nextCh === "," || nextCh === ";" || nextCh === ":" || nextCh === " ") {
					out.push({ text: " ", script: ctx.script });
				} else if (nextCh !== "!") {
					out.push({ text: nextCh, script: ctx.script });
				}
				i += 2;
				continue;
			}
			let j = i + 1;
			while (j < expr.length && /[A-Za-z]/.test(expr[j]!)) j++;
			const name = expr.slice(i + 1, j);

			// Sizing wrappers `\left`, `\right`, `\big`, etc. — elide the macro name
			if (name === "left" || name === "right" || name === "big" || name === "Big" || name === "bigl" || name === "bigr") {
				i = j;
				continue;
			}
			if (name === "quad" || name === "qquad") {
				out.push({ text: " ", script: ctx.script });
				i = j;
				continue;
			}
			if (name === "sqrt") {
				// Optional root index `[n]`
				let after = j;
				if (expr[after] === "[") {
					const closeIdx = expr.indexOf("]", after + 1);
					if (closeIdx !== -1) {
						parseMathExpression(expr.slice(after + 1, closeIdx), out, { script: "sup", forceUpright: true });
						after = closeIdx + 1;
					}
				}
				const arg = readSingleTokenOrGroup(expr, after);
				out.push({ text: "√", script: ctx.script });
				const innerRuns: MathTextRun[] = [];
				parseMathExpression(arg.content, innerRuns, ctx);
				const plainInner = innerRuns.map((r) => r.text).join("").trim();
				const needsParens = plainInner.length > 1 && !/^[A-Za-z0-9]$/.test(plainInner);
				if (needsParens) out.push({ text: "(", script: ctx.script });
				out.push(...innerRuns);
				if (needsParens) out.push({ text: ")", script: ctx.script });
				i = arg.next;
				continue;
			}
			if (name === "frac" || name === "dfrac" || name === "tfrac") {
				const num = readSingleTokenOrGroup(expr, j);
				const den = readSingleTokenOrGroup(expr, num.next);
				const numRuns: MathTextRun[] = [];
				const denRuns: MathTextRun[] = [];
				parseMathExpression(num.content, numRuns, ctx);
				parseMathExpression(den.content, denRuns, ctx);
				const numText = numRuns.map((r) => r.text).join("").trim();
				const denText = denRuns.map((r) => r.text).join("").trim();
				const wrapNum = /[+\-\s]/.test(numText);
				const wrapDen = /[+\-\s]/.test(denText);
				if (wrapNum) out.push({ text: "(", script: ctx.script });
				out.push(...numRuns);
				if (wrapNum) out.push({ text: ")", script: ctx.script });
				out.push({ text: "/", script: ctx.script });
				if (wrapDen) out.push({ text: "(", script: ctx.script });
				out.push(...denRuns);
				if (wrapDen) out.push({ text: ")", script: ctx.script });
				i = den.next;
				continue;
			}
			if (name === "mathbb") {
				const arg = readSingleTokenOrGroup(expr, j);
				const mapped = [...arg.content].map((c) => BLACKBOARD_BOLD[c] ?? c).join("");
				out.push({ text: mapped, italic: false, script: ctx.script });
				i = arg.next;
				continue;
			}
			if (name === "mathcal") {
				const arg = readSingleTokenOrGroup(expr, j);
				const mapped = [...arg.content].map((c) => CALLIGRAPHIC[c] ?? c).join("");
				out.push({ text: mapped, italic: false, script: ctx.script });
				i = arg.next;
				continue;
			}
			if (TEXT_GROUP_MACROS.has(name)) {
				const arg = readSingleTokenOrGroup(expr, j);
				out.push({ text: arg.content, italic: false, script: ctx.script });
				i = arg.next;
				continue;
			}
			if (WRAP_GROUP_MACROS.has(name)) {
				const arg = readSingleTokenOrGroup(expr, j);
				parseMathExpression(arg.content, out, ctx);
				i = arg.next;
				continue;
			}
			if (OPERATOR_NAMES.has(name)) {
				out.push({ text: name, italic: false, script: ctx.script });
				i = j;
				continue;
			}
			const sym = SYMBOL_MACROS[name];
			if (sym) {
				out.push({
					text: sym.text,
					italic: ctx.forceUpright ? false : sym.italic,
					script: ctx.script,
				});
				i = j;
				continue;
			}
			// Unknown macro: render its name cleanly rather than leaking a raw backslash
			out.push({ text: name, italic: false, script: ctx.script });
			i = j;
			continue;
		}

		// ASCII letters in math mode are italic (unless forced upright, e.g. `\text{...}`)
		if (/[A-Za-z]/.test(ch)) {
			out.push({
				text: ch,
				italic: !ctx.forceUpright,
				script: ctx.script,
			});
			i++;
			continue;
		}

		// Digits, operators, punctuation stay upright
		out.push({ text: ch, italic: false, script: ctx.script });
		i++;
	}
}

function mergeAdjacentRuns(runs: MathTextRun[]): MathTextRun[] {
	const merged: MathTextRun[] = [];
	for (const run of runs) {
		if (!run.text) continue;
		const prev = merged[merged.length - 1];
		if (prev && Boolean(prev.italic) === Boolean(run.italic) && prev.script === run.script) {
			prev.text += run.text;
		} else {
			merged.push({
				text: run.text,
				...(run.italic ? { italic: true } : {}),
				...(run.script ? { script: run.script } : {}),
			});
		}
	}
	return merged;
}

/** Parse a Sky node label containing optional `$...$` / `\(...\)` math into styled Canvas runs. */
export function parseMathLabelRuns(label: string): MathTextRun[] {
	if (!label.includes("$") && !label.includes("\\(")) {
		return label ? [{ text: label }] : [];
	}
	const raw: MathTextRun[] = [];
	let buf = "";
	let i = 0;

	const flushPlain = () => {
		if (buf) {
			raw.push({ text: buf });
			buf = "";
		}
	};

	while (i < label.length) {
		if (label[i] === "\\" && label[i + 1] === "$") {
			buf += "$";
			i += 2;
			continue;
		}
		if (label[i] === "\\" && label[i + 1] === "(") {
			const end = label.indexOf("\\)", i + 2);
			if (end > i + 2) {
				flushPlain();
				parseMathExpression(label.slice(i + 2, end).trim(), raw, {});
				i = end + 2;
				continue;
			}
		}
		if (label[i] === "$") {
			const isDouble = label[i + 1] === "$";
			const delim = isDouble ? "$$" : "$";
			const start = i + delim.length;
			let end = -1;
			let j = start;
			while (j < label.length) {
				if (label[j] === "\\" && j + 1 < label.length) {
					j += 2;
					continue;
				}
				if (isDouble ? label[j] === "$" && label[j + 1] === "$" : label[j] === "$") {
					end = j;
					break;
				}
				j++;
			}
			if (end > start) {
				const slice = label.slice(start, end);
				const looksLikeCurrency = !isDouble && (/^\s/.test(slice) || /\s$/.test(slice));
				if (slice.trim() && !looksLikeCurrency) {
					flushPlain();
					parseMathExpression(slice.trim(), raw, {});
					i = end + delim.length;
					continue;
				}
			}
		}
		buf += label[i];
		i++;
	}
	flushPlain();
	return mergeAdjacentRuns(raw);
}

/** Split runs into whitespace-delimited words, keeping inline math runs attached
 *  when no spaces occur between them (e.g. `v` + `sub(max)` stays one word). */
function splitRunsIntoWords(runs: MathTextRun[]): MathTextRun[][] {
	const words: MathTextRun[][] = [];
	let current: MathTextRun[] = [];

	const pushWord = () => {
		if (current.length > 0) {
			words.push(mergeAdjacentRuns(current));
			current = [];
		}
	};

	for (const run of runs) {
		// Split on ASCII spaces while preserving run styles
		const parts = run.text.split(/(\s+)/);
		for (const part of parts) {
			if (!part) continue;
			if (/^\s+$/.test(part)) {
				pushWord();
			} else {
				current.push({ ...run, text: part });
			}
		}
	}
	pushWord();
	return words;
}

function measureRunsWidth(runs: MathTextRun[], measure: (run: MathTextRun) => number): number {
	let w = 0;
	for (const r of runs) w += measure(r);
	return w;
}

/** Word-wrap parsed math runs into lines that fit `maxWidth`. Never truncates:
 *  overlong single words are hard-broken by character across runs. */
export function wrapMathLabelRuns(
	runs: MathTextRun[],
	maxWidth: number,
	measure: (run: MathTextRun) => number,
): MathLabelLine[] {
	const words = splitRunsIntoWords(runs);
	if (words.length === 0) return [];
	const spaceRun: MathTextRun = { text: " " };
	const spaceW = measure(spaceRun);
	const lines: MathLabelLine[] = [];

	for (const word of words) {
		const wordW = measureRunsWidth(word, measure);
		const last = lines.length > 0 ? lines[lines.length - 1]! : null;
		if (last && last.width + spaceW + wordW <= maxWidth) {
			last.runs = mergeAdjacentRuns([...last.runs, spaceRun, ...word]);
			last.width += spaceW + wordW;
			continue;
		}
		if (wordW <= maxWidth) {
			lines.push({ runs: word, width: wordW });
			continue;
		}
		// Overlong word: character-break across its runs
		let chunk: MathTextRun[] = [];
		let chunkW = 0;
		for (const run of word) {
			for (const ch of run.text) {
				const charRun: MathTextRun = { ...run, text: ch };
				const cw = measure(charRun);
				if (chunk.length > 0 && chunkW + cw > maxWidth) {
					lines.push({ runs: mergeAdjacentRuns(chunk), width: chunkW });
					chunk = [charRun];
					chunkW = cw;
				} else {
					chunk.push(charRun);
					chunkW += cw;
				}
			}
		}
		if (chunk.length > 0) {
			lines.push({ runs: mergeAdjacentRuns(chunk), width: chunkW });
		}
	}
	return lines;
}

/** Word-wrap parsed cluster math runs into at most `maxLines` lines with ellipsis on overflow. */
export function wrapMathClusterLines(
	label: string,
	maxWidth: number,
	maxLines: number,
	measure: (run: MathTextRun) => number,
): MathLabelLine[] {
	const runs = parseMathLabelRuns(label);
	if (runs.length === 0) return [];
	const wrapped = wrapMathLabelRuns(runs, maxWidth, measure);
	if (maxLines < 1 || wrapped.length <= maxLines) return wrapped;
	const kept = wrapped.slice(0, maxLines);
	const last = kept[kept.length - 1]!;
	const ellipsisRun: MathTextRun = { text: "…" };
	const ellipsisW = measure(ellipsisRun);
	const trimmedRuns = last.runs.map((r) => ({ ...r }));
	let width = last.width;
	while (trimmedRuns.length > 0 && width + ellipsisW > maxWidth) {
		const tail = trimmedRuns[trimmedRuns.length - 1]!;
		const chars = [...tail.text];
		if (chars.length <= 1) {
			width -= measure(tail);
			trimmedRuns.pop();
		} else {
			const popped = chars.pop()!;
			tail.text = chars.join("");
			width -= measure({ ...tail, text: popped });
		}
	}
	trimmedRuns.push(ellipsisRun);
	kept[kept.length - 1] = {
		runs: mergeAdjacentRuns(trimmedRuns),
		width: Math.max(0, width) + ellipsisW,
	};
	return kept;
}

/** Build the Canvas font string for one math run. */
export function canvasFontForRun(
	run: MathTextRun,
	fontWeight: string | number,
	baseSize: number,
	fontFamily: string,
): string {
	const size = run.script ? baseSize * 0.72 : baseSize;
	const style = run.italic ? "italic " : "";
	return `${style}${fontWeight} ${size}px ${fontFamily}`;
}

/** Render pre-wrapped math label lines centered below `(x, y)` in world units,
 *  with an optional subtle board-color halo stroke so edges never slice glyphs. */
export function drawMathLabelLines(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	lines: MathLabelLine[],
	opts: {
		fontWeight: string | number;
		fontFamily: string;
		labelSize: number;
		lineHeight: number;
		nodeR: number;
		labelGap: number;
		color: string;
		haloColor?: string;
		haloWidth?: number;
	},
): void {
	if (lines.length === 0) return;
	const firstTop = y + opts.nodeR + opts.labelGap;
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	ctx.fillStyle = opts.color;
	const drawHalo = Boolean(opts.haloColor && opts.haloWidth && opts.haloWidth > 0);
	if (drawHalo) {
		ctx.strokeStyle = opts.haloColor!;
		ctx.lineWidth = opts.haloWidth!;
		ctx.lineJoin = "round";
		ctx.miterLimit = 2;
	}

	let activeFont = "";
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const lineTop = firstTop + i * opts.labelSize * opts.lineHeight;
		let cursorX = x - line.width / 2;
		for (const run of line.runs) {
			const nextFont = canvasFontForRun(run, opts.fontWeight, opts.labelSize, opts.fontFamily);
			if (nextFont !== activeFont) {
				ctx.font = nextFont;
				activeFont = nextFont;
			}
			const yOffset =
				run.script === "sub"
					? opts.labelSize * 0.34
					: run.script === "sup"
						? -opts.labelSize * 0.16
						: 0;
			if (drawHalo) ctx.strokeText(run.text, cursorX, lineTop + yOffset);
			ctx.fillText(run.text, cursorX, lineTop + yOffset);
			cursorX += ctx.measureText(run.text).width;
		}
	}
}
