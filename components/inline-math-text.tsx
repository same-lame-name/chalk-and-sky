import katex from "katex";
import { Fragment, type ReactNode } from "react";
import { repairMathForDisplay } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * Centralized inline rich-text & LaTeX renderer for every inline surface across
 * Brain Workbench (Sky node names, relation chips, search results, practice
 * summaries, learner messages, thinking notes, quoted passages, plan titles).
 *
 * Follows the centralized classroom typography contract controlled by Settings
 * (`--lh-bold-weight`, `--lh-ink-strong`, `--lh-ink-italic`, `--lh-ink-code`,
 * `--font-code`, `--lh-code-ligatures`) while inheriting the caller's voice
 * class (`.lh-prose`, `.lh-student`, `.lh-thinking`, `.lh-aside`, `.lh-title`).
 *
 * Plain strings without math or inline formatting markers return raw text with
 * zero wrapper overhead.
 */

type Segment = { type: "text"; value: string } | { type: "math"; value: string };

const MAX_CACHE = 500;
const mathHtmlCache = new Map<string, string>();

function renderInlineMathHtml(expr: string): string {
	const cached = mathHtmlCache.get(expr);
	if (cached !== undefined) return cached;
	const html = katex.renderToString(expr, {
		throwOnError: false,
		strict: "ignore",
		output: "html",
		displayMode: false,
	});
	if (mathHtmlCache.size >= MAX_CACHE) {
		const oldest = mathHtmlCache.keys().next().value;
		if (oldest !== undefined) mathHtmlCache.delete(oldest);
	}
	mathHtmlCache.set(expr, html);
	return html;
}

/** Fast check before scanning so plain labels pay almost zero work. */
export function hasInlineMath(text: string): boolean {
	return text.includes("$") || text.includes("\\(") || text.includes("\\[");
}

export function hasInlineFormatting(text: string): boolean {
	return (
		text.includes("`") ||
		text.includes("*") ||
		text.includes("_") ||
		text.includes("~~") ||
		text.includes("](")
	);
}

const BLOCK_FENCE_RE = /(?:^|\n)[ \t]*```/;
const BLOCK_MATH_RE = /(?:^|\n)[ \t]*\$\$(?:\s|$)/;
const BLOCK_BRACKET_MATH_RE = /(?:^|\n)[ \t]*\\\[/;

/** True when learner/short text contains block-level code fences or display math. */
export function hasBlockMarkdown(text: string): boolean {
	return BLOCK_FENCE_RE.test(text) || BLOCK_MATH_RE.test(text) || BLOCK_BRACKET_MATH_RE.test(text);
}

/** Split a short string into alternating plain-text and inline-math segments. */
export function splitInlineMath(text: string): Segment[] {
	const repaired = hasInlineMath(text) ? repairMathForDisplay(text) : text;
	if (!hasInlineMath(repaired)) return [{ type: "text", value: repaired }];
	const out: Segment[] = [];
	let buf = "";
	let i = 0;

	const flushBuf = () => {
		if (buf) {
			out.push({ type: "text", value: buf });
			buf = "";
		}
	};

	while (i < repaired.length) {
		// Escaped dollar: `\$` -> literal `$`
		if (repaired[i] === "\\" && repaired[i + 1] === "$") {
			buf += "$";
			i += 2;
			continue;
		}
		// `\(...\)` or `\[...\]` inline/display math
		if (repaired[i] === "\\" && (repaired[i + 1] === "(" || repaired[i + 1] === "[")) {
			const closer = repaired[i + 1] === "(" ? "\\)" : "\\]";
			const end = repaired.indexOf(closer, i + 2);
			if (end !== -1 && end > i + 2) {
				const expr = repaired.slice(i + 2, end).trim();
				if (expr) {
					flushBuf();
					out.push({ type: "math", value: expr });
					i = end + 2;
					continue;
				}
			}
		}
		// `$$...$$` or `$...$`
		if (repaired[i] === "$") {
			const isDouble = repaired[i + 1] === "$";
			const delim = isDouble ? "$$" : "$";
			const start = i + delim.length;
			let end = -1;
			let j = start;
			while (j < repaired.length) {
				if (repaired[j] === "\\" && j + 1 < repaired.length) {
					j += 2;
					continue;
				}
				if (isDouble ? repaired[j] === "$" && repaired[j + 1] === "$" : repaired[j] === "$") {
					end = j;
					break;
				}
				j++;
			}
			if (end > start) {
				const expr = repaired.slice(start, end).trim();
				const raw = repaired.slice(start, end);
				const looksLikeCurrency = !isDouble && (/^\s/.test(raw) || /\s$/.test(raw));
				if (expr && !looksLikeCurrency) {
					flushBuf();
					out.push({ type: "math", value: expr });
					i = end + delim.length;
					continue;
				}
			}
		}
		buf += repaired[i];
		i++;
	}
	flushBuf();
	return out;
}

const INLINE_MD_RE =
	/(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|(?<!\*)\*[^*\s][^*\n]*?(?<!\s)\*(?!\*)|(?<![\w\\])_[^_\s][^_\n]*?(?<!\s)_(?![\w]))/g;

function renderFormattedText(text: string, keyPrefix: string): ReactNode {
	if (!hasInlineFormatting(text)) return text;
	const parts: ReactNode[] = [];
	let lastIndex = 0;
	let idx = 0;
	for (const match of text.matchAll(INLINE_MD_RE)) {
		const m = match[0]!;
		const start = match.index ?? 0;
		if (start > lastIndex) parts.push(text.slice(lastIndex, start));
		if (m.startsWith("`") && m.endsWith("`")) {
			parts.push(
				<code
					key={`${keyPrefix}-c-${idx++}`}
					className="rounded px-1 py-0.5 text-[0.88em]"
					style={{
						fontFamily: "var(--font-code)",
						color: "var(--lh-ink-code)",
						fontVariantLigatures: "var(--lh-code-ligatures, normal)",
						fontFeatureSettings: 'var(--lh-code-features, "calt" 1, "liga" 1)',
					}}
				>
					{m.slice(1, -1)}
				</code>,
			);
		} else if (m.startsWith("[") && m.endsWith(")")) {
			const splitAt = m.indexOf("](");
			if (splitAt > 1) {
				const label = m.slice(1, splitAt);
				const url = m.slice(splitAt + 2, -1);
				const linkIdx = idx++;
				parts.push(
					<a
						key={`${keyPrefix}-a-${linkIdx}`}
						href={url}
						target="_blank"
						rel="noopener noreferrer"
						className="cursor-pointer rounded-[2px] text-[var(--ink)] underline decoration-[color-mix(in_oklab,var(--ink)_48%,transparent)] underline-offset-[2px] hover:decoration-[var(--ink)]"
					>
						{renderFormattedText(label, `${keyPrefix}-l-${linkIdx}`)}
					</a>,
				);
			} else {
				parts.push(m);
			}
		} else if ((m.startsWith("**") && m.endsWith("**")) || (m.startsWith("__") && m.endsWith("__"))) {
			parts.push(
				<strong
					key={`${keyPrefix}-b-${idx++}`}
					style={{
						fontWeight: "var(--lh-bold-weight, 650)" as unknown as number,
						color: "var(--lh-ink-strong, inherit)",
					}}
				>
					{m.slice(2, -2)}
				</strong>,
			);
		} else if (m.startsWith("~~") && m.endsWith("~~")) {
			parts.push(
				<del key={`${keyPrefix}-s-${idx++}`} className="opacity-75">
					{m.slice(2, -2)}
				</del>,
			);
		} else if ((m.startsWith("*") && m.endsWith("*")) || (m.startsWith("_") && m.endsWith("_"))) {
			parts.push(
				<em
					key={`${keyPrefix}-i-${idx++}`}
					style={{ color: "var(--lh-ink-italic, inherit)" }}
				>
					{m.slice(1, -1)}
				</em>,
			);
		} else {
			parts.push(m);
		}
		lastIndex = start + m.length;
	}
	if (parts.length === 0) return text;
	if (lastIndex < text.length) parts.push(text.slice(lastIndex));
	return parts;
}

/**
 * Truncate a single-line preview string without ever slicing inside a math
 * span (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`). Complete math expressions
 * stay intact so KaTeX always renders them cleanly instead of leaking `\frac...`.
 */
export function truncateRichPreview(text: string, maxChars = 160): string {
	const clean = text.replace(/\s+/g, " ").trim();
	if (clean.length <= maxChars) return clean;
	const segments = splitInlineMath(clean);
	let out = "";
	let budget = maxChars;
	for (const seg of segments) {
		if (seg.type === "math") {
			const token = `$${seg.value}$`;
			// Always allow at least the first math expression if nothing was emitted yet.
			if (out.length === 0 || token.length <= budget) {
				out += token;
				budget -= token.length;
			} else {
				return `${out.trimEnd()}…`;
			}
		} else {
			if (seg.value.length <= budget) {
				out += seg.value;
				budget -= seg.value.length;
			} else {
				const slice = seg.value.slice(0, Math.max(0, budget)).trimEnd();
				return `${(out + slice).trimEnd()}…`;
			}
		}
	}
	return out;
}

export function InlineRichText({
	text,
	className,
}: {
	text: string;
	className?: string;
}) {
	if (!hasInlineMath(text) && !hasInlineFormatting(text)) {
		return className ? <span className={className}>{text}</span> : <>{text}</>;
	}
	const segments = splitInlineMath(text);
	const rendered = segments.map((seg, idx) =>
		seg.type === "math" ? (
			<span
				key={idx}
				className="inline-block align-baseline"
				// katex.renderToString is KaTeX's own trusted HTML output.
				dangerouslySetInnerHTML={{ __html: renderInlineMathHtml(seg.value) }}
			/>
		) : (
			<Fragment key={idx}>{renderFormattedText(seg.value, String(idx))}</Fragment>
		),
	);
	return (
		<span className={cn("[&_.katex]:text-[0.95em] [&_.katex]:leading-none", className)}>
			{rendered}
		</span>
	);
}

/** Backwards-compatible alias: every inline math surface now shares the unified
 *  settings-controlled inline rich-text renderer. */
export const InlineMathText = InlineRichText;
