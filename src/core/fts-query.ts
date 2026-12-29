/**
 * Safe SQLite FTS5 query builder shared by Sky, Chat, and Side-Note search.
 *
 * Pure, browser-safe module:
 *  - Preserves `+` and `#` inside technical tokens (`C++`, `C#`, `F#`) to match
 *    the `porter unicode61 remove_diacritics 2 tokenchars '+#'` tokenizer.
 *  - Strips bare FTS5 boolean keywords (`AND`, `OR`, `NOT`, `NEAR`) when other
 *    terms are present, and neutralizes unbalanced quotes/operators.
 *  - Emits `"term"*` prefix matching ONLY when the cleaned token has length >= 2;
 *    1-character tokens (`x`, `ε`) use exact `"term"` matching.
 */

const FTS_KEYWORDS = new Set(["AND", "OR", "NOT", "NEAR"]);

/** Clean a raw search string into safe FTS5 tokens. */
export function tokenizeForFts(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	const rawParts = trimmed.split(/\s+/);
	const cleaned: string[] = [];
	for (const part of rawParts) {
		// Strip FTS5 syntax metacharacters while keeping Unicode letters/digits and `+#_.-`
		const token = part
			.replace(/["'()[\]{}*^:;!?,<>|\\/~=]/g, "")
			.replace(/^[._-]+|[._-]+$/g, "");
		if (token.length > 0) cleaned.push(token);
	}
	if (cleaned.length === 0) return [];
	const withoutKeywords = cleaned.filter((t) => !FTS_KEYWORDS.has(t.toUpperCase()));
	return withoutKeywords.length > 0 ? withoutKeywords : cleaned;
}

/**
 * Build a safe SQLite FTS5 `MATCH` expression.
 * Returns `""` when no searchable tokens remain.
 */
export function buildSafeFtsQuery(raw: string, mode: "and" | "or" = "and"): string {
	const tokens = tokenizeForFts(raw);
	if (tokens.length === 0) return "";
	const terms = tokens.map((token) => {
		const escaped = token.replace(/"/g, '""');
		return token.length >= 2 ? `"${escaped}"*` : `"${escaped}"`;
	});
	return mode === "or" ? terms.join(" OR ") : terms.join(" ");
}
