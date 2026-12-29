/**
 * Offline, special-token-safe token estimator and UTF-16 surrogate-safe
 * binary-search context budget allocator.
 *
 * Pure, browser-safe module shared by document attachment truncation,
 * two-stage chunking, Sky enquiry formatting, and future Curriculum corpus/notes.
 */

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const SYMBOL_DENSE_RE = /[\\{}$^_[\]()<>|=+\-*\/:;]/g;
const CODE_FENCE_LINE_RE = /^[ \t]*(`{3,}|~{3,})/;

/**
 * Fast, deterministic, offline token estimator that never throws on literal
 * special tokens (e.g. `<|endoftext|>`). Weights CJK (~1.4 chars/tok),
 * LaTeX/code punctuation, and Latin prose (~3.8 chars/tok).
 */
export function estimateTextTokens(text: string): number {
	if (!text) return 0;
	const cjkCount = (text.match(CJK_CHAR_RE) ?? []).length;
	const symbolCount = (text.match(SYMBOL_DENSE_RE) ?? []).length;
	const nonCjk = Math.max(0, text.length - cjkCount - symbolCount);
	const raw = cjkCount * 0.75 + symbolCount * 0.45 + nonCjk / 3.8;
	return Math.max(1, Math.ceil(raw));
}

/** Alias for callers importing directly from `context-budget.ts`. */
export const estimateTokens = estimateTextTokens;

/** Step back 1 UTF-16 code unit if `index` splits a surrogate pair (e.g. `ℝ`, `ℕ`, `𝒜`, emoji). */
function snapOutOfSurrogatePair(text: string, index: number): number {
	if (index <= 0 || index >= text.length) return index;
	const prev = text.charCodeAt(index - 1);
	if (prev >= 0xd800 && prev <= 0xdbff) {
		return index - 1;
	}
	return index;
}

/**
 * If slicing `text` at `end` leaves an unclosed fenced code block or unclosed
 * display math `$$` block, backtrack to right before the unclosed opener.
 */
function retreatBeforeUnclosedBlocks(text: string, end: number): number {
	const prefix = text.slice(0, end);
	const lines = prefix.split("\n");
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	let fenceStartOffset = -1;
	let inDisplayMath = false;
	let mathStartOffset = -1;
	let offset = 0;

	for (const line of lines) {
		if (!inDisplayMath) {
			const m = CODE_FENCE_LINE_RE.exec(line);
			if (m) {
				const marker = m[1]!;
				const ch = marker[0] as "`" | "~";
				if (fenceChar === null) {
					fenceChar = ch;
					fenceLen = marker.length;
					fenceStartOffset = offset;
				} else if (fenceChar === ch && marker.length >= fenceLen && line.trim() === marker) {
					fenceChar = null;
					fenceLen = 0;
					fenceStartOffset = -1;
				}
			}
		}
		if (fenceChar === null) {
			let idx = 0;
			while (idx < line.length) {
				const found = line.indexOf("$$", idx);
				if (found < 0) break;
				if (found > 0 && line[found - 1] === "\\") {
					idx = found + 2;
					continue;
				}
				if (!inDisplayMath) {
					inDisplayMath = true;
					mathStartOffset = offset + found;
				} else {
					inDisplayMath = false;
					mathStartOffset = -1;
				}
				idx = found + 2;
			}
		}
		offset += line.length + 1;
	}

	let safeEnd = end;
	if (fenceChar !== null && fenceStartOffset >= 0) {
		safeEnd = Math.min(safeEnd, fenceStartOffset);
	}
	if (inDisplayMath && mathStartOffset >= 0) {
		safeEnd = Math.min(safeEnd, mathStartOffset);
	}
	return snapOutOfSurrogatePair(text, safeEnd);
}

/** Snap an upper bound backward to a clean paragraph/line/sentence/word boundary. */
function snapToCleanBoundary(text: string, maxIdx: number): number {
	const blockSafe = retreatBeforeUnclosedBlocks(text, snapOutOfSurrogatePair(text, maxIdx));
	if (blockSafe <= 0) return 0;
	const minAcceptable = Math.floor(blockSafe * 0.6);
	const slice = text.slice(0, blockSafe);

	for (const sep of ["\n\n", "\n", ". ", "! ", "? ", "; ", ", ", " "]) {
		const idx = slice.lastIndexOf(sep);
		if (idx >= minAcceptable) {
			const cut = sep.startsWith("\n") ? idx : idx + sep.length;
			return snapOutOfSurrogatePair(text, cut);
		}
	}
	return blockSafe;
}

export interface TruncationResult {
	readonly status: "full" | "truncated" | "omitted_budget";
	readonly text: string;
	readonly truncated: boolean;
	readonly originalTokens: number;
	readonly keptTokens: number;
}

/**
 * Binary-search clean boundary truncation counting full rendered Markdown
 * (`header + body + notice`) inside `maxTokens`.
 *
 * Guarantees:
 *   - Never splits UTF-16 surrogate pairs (`ℝ`, `ℕ`, emoji).
 *   - Never leaves unclosed fenced code blocks or `$$...$$` display math.
 *   - Returns `status: "omitted_budget"` (empty text) if even `header + notice`
 *     leaves zero room for body content.
 */
export function truncateToTokenBudget(
	body: string,
	maxTokens: number,
	options?: { header?: string; notice?: string },
): TruncationResult {
	const header = options?.header ?? "";
	const notice = options?.notice ?? "[Truncated to fit context budget]";
	const fullRendered = header ? `${header}${body}` : body;
	const originalTokens = estimateTokens(fullRendered);
	const budget = Math.max(0, Math.floor(maxTokens));

	if (originalTokens <= budget) {
		return {
			status: "full",
			text: fullRendered,
			truncated: false,
			originalTokens,
			keptTokens: originalTokens,
		};
	}

	const suffix = notice ? `\n\n${notice}` : "";
	const overheadTokens = estimateTokens(`${header}${suffix}`);
	if (budget === 0 || overheadTokens >= budget) {
		return {
			status: "omitted_budget",
			text: "",
			truncated: true,
			originalTokens,
			keptTokens: 0,
		};
	}

	// Binary search largest raw prefix length whose rendered string fits `budget`.
	let lo = 0;
	let hi = body.length;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		const safeMid = snapOutOfSurrogatePair(body, mid);
		const candidate = `${header}${body.slice(0, safeMid)}${suffix}`;
		if (estimateTokens(candidate) <= budget) {
			lo = safeMid;
			if (safeMid === mid - 1 && lo === hi - 1) break;
		} else {
			hi = Math.max(0, mid - 1);
		}
	}

	let cut = snapToCleanBoundary(body, lo);
	let prefixBody = body.slice(0, cut).trimEnd();
	// If backtracking before a giant leading fence/equation yielded empty body, omit cleanly.
	if (!prefixBody) {
		// Try raw surrogate-safe cut only if there is no open fence/math block.
		const fallbackCut = retreatBeforeUnclosedBlocks(body, lo);
		prefixBody = body.slice(0, fallbackCut).trimEnd();
		if (!prefixBody) {
			return {
				status: "omitted_budget",
				text: "",
				truncated: true,
				originalTokens,
				keptTokens: 0,
			};
		}
		cut = fallbackCut;
	}

	let rendered = `${header}${prefixBody}${suffix}`;
	while (cut > 0 && estimateTokens(rendered) > budget) {
		cut = snapOutOfSurrogatePair(body, Math.floor(cut * 0.9));
		prefixBody = body.slice(0, cut).trimEnd();
		if (!prefixBody) {
			return {
				status: "omitted_budget",
				text: "",
				truncated: true,
				originalTokens,
				keptTokens: 0,
			};
		}
		rendered = `${header}${prefixBody}${suffix}`;
	}

	const keptTokens = estimateTokens(rendered);
	if (keptTokens > budget || !prefixBody) {
		return {
			status: "omitted_budget",
			text: "",
			truncated: true,
			originalTokens,
			keptTokens: 0,
		};
	}
	return {
		status: "truncated",
		text: rendered,
		truncated: true,
		originalTokens,
		keptTokens,
	};
}

export interface ContextBudgetAllocation {
	readonly primary: TruncationResult;
	readonly secondary: readonly string[];
	readonly secondaryTokens: number;
	readonly totalTokens: number;
}

/**
 * Reserve up to `secondaryRatio` (default 20%) of `totalTokens` for secondary
 * items (insights, notes, related context), then return ALL unused reservation
 * tokens back to the primary passage so context budget is never wasted.
 */
export function allocateContextBudget(
	primaryBody: string,
	secondaryItems: readonly string[],
	totalTokens: number,
	options?: { secondaryRatio?: number; primaryHeader?: string; primaryNotice?: string },
): ContextBudgetAllocation {
	const budget = Math.max(0, Math.floor(totalTokens));
	const ratio = Math.min(0.5, Math.max(0, options?.secondaryRatio ?? 0.2));
	const secondaryCap = Math.floor(budget * ratio);

	const keptSecondary: string[] = [];
	let secondaryTokens = 0;
	for (const item of secondaryItems) {
		const trimmed = item.trim();
		if (!trimmed) continue;
		const cost = estimateTokens(trimmed);
		if (secondaryTokens + cost <= secondaryCap) {
			keptSecondary.push(trimmed);
			secondaryTokens += cost;
		}
	}

	const primaryBudget = Math.max(0, budget - secondaryTokens);
	const primary = truncateToTokenBudget(primaryBody, primaryBudget, {
		header: options?.primaryHeader,
		notice: options?.primaryNotice,
	});

	return {
		primary,
		secondary: keptSecondary,
		secondaryTokens,
		totalTokens: primary.keptTokens + secondaryTokens,
	};
}
