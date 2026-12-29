/**
 * Streamdown remend handler preserving literal underscore fill-in-the-blank
 * gaps (`___`, `____`, etc.) during streaming (#1193) so teachers' cloze blanks
 * are never mis-repaired into italic/bold emphasis markers.
 */

const GAP_BLANK_RE = /(^|[^\w\\`])(_{3,})(?=$|[^\w`])/g;
const PROTECTED_SPAN_RE = /```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;

/** Escape literal 3+ underscore fill-in-the-blank runs outside code/math spans. */
export function escapeGapBlanks(markdown: string): string {
	if (!markdown.includes("___")) return markdown;
	let out = "";
	let lastIndex = 0;
	for (const match of markdown.matchAll(PROTECTED_SPAN_RE)) {
		const idx = match.index ?? 0;
		if (idx > lastIndex) {
			out += markdown
				.slice(lastIndex, idx)
				.replace(GAP_BLANK_RE, (_full, pre: string, underscores: string) => `${pre}${underscores.replace(/_/g, "\\_")}`);
		}
		out += match[0];
		lastIndex = idx + match[0].length;
	}
	if (lastIndex < markdown.length) {
		out += markdown
			.slice(lastIndex)
			.replace(GAP_BLANK_RE, (_full, pre: string, underscores: string) => `${pre}${underscores.replace(/_/g, "\\_")}`);
	}
	return out;
}

export function gapBlanksHandlers() {
	return [
		{
			name: "lh-gap-blanks",
			priority: 10,
			handle: escapeGapBlanks,
		},
	];
}
