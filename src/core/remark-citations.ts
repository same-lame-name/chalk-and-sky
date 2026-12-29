/**
 * Zero-dependency mdast remark plugin & pure reference helpers for Chalk & Sky's
 * typed inline references:
 *
 *   [sky:<nodeId>]                 -> #ref-sky/<nodeId>
 *   [chat:<chatId>]                -> #ref-chat/<chatId>
 *   [chat:<chatId>#<messageId>]    -> #ref-chat/<chatId>/<messageId>
 *   [source:<sourceId>]            -> #ref-source/<sourceId>
 *   [source:<sourceId>#p<page>]    -> #ref-source/<sourceId>/p/<page>
 *   [source:<sourceId>#p<A>-<B>]   -> #ref-source/<sourceId>/p/<A>-<B>
 *   [source:<sourceId>#c<idx>]     -> #ref-source/<sourceId>/c/<idx>
 *   [note:<noteId>]                -> #ref-note/<noteId>
 *
 * Design invariants (WS-5 + WS-1):
 * - Bracketed-only grammar: bare unbracketed tokens (`sky:blue`, `note: foo`)
 *   are NEVER rewritten so ordinary prose and code identifiers stay clean.
 * - Slash fragment hrefs (`#ref-<kind>/...`) survive streamdown@2.5.0's
 *   `rehype-sanitize` (which strips `data-*`) and `rehype-harden` untouched.
 * - Walks mdast `text` nodes only; skips `code`, `inlineCode`, `html`, `link`,
 *   `linkReference`, `definition`, `math`, and `inlineMath`.
 * - Streamdown plugin-order guard: `streamdown` runs `remark-math` AFTER
 *   `streamdownPlugins.cjk.remarkPluginsAfter` (and `remark-breaks` runs before
 *   this plugin), so this plugin ALSO tracks inline `$...$` and single/multi-line
 *   `$$...$$` spans across sibling text/break nodes and never rewrites math.
 */

export type ReferenceKind = "sky" | "chat" | "source" | "note";

export type ParsedReference =
	| { readonly kind: "sky"; readonly id: string; readonly raw: string }
	| { readonly kind: "chat"; readonly chatId: string; readonly messageId?: string; readonly raw: string }
	| {
			readonly kind: "source";
			readonly id: string;
			readonly page?: number;
			readonly pageEnd?: number;
			readonly chunkIndex?: number;
			readonly raw: string;
	  }
	| { readonly kind: "note"; readonly id: string; readonly raw: string };

/** Minimal mdast node shape read/written by `remarkCitations`. */
export interface CitationMdastNode {
	type: string;
	value?: string;
	url?: string;
	title?: string | null;
	children?: CitationMdastNode[];
}

export const MAX_REFERENCE_ID_LENGTH = 100;

const SAFE_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const PAGE_NUM_RE = /^[1-9]\d{0,5}$/;
const PAGE_RANGE_RE = /^([1-9]\d{0,5})-([1-9]\d{0,5})$/;
const CHUNK_INDEX_RE = /^(?:0|[1-9]\d{0,6})$/;
const REF_KIND_PREFIX_RE = /^(sky|chat|source|note):/i;
const BRACKET_GROUP_AT = /\[([^[\]\n]+)\]/y;
const SEPARATORS_ONLY = /[\s,;]+/y;
const TOKEN_RE = /[^\s,;]+/y;
/**
 * Strictly matches single-token backticked minted opaque citations (`CS-WS4` `D11`):
 * unwraps only genuine minted prefixes (`csrc_`, `chat_`, `n_`, `nt_`) while leaving
 * doc examples (`[source:s_1#p4]`), multi-token code, math, and fenced code blocks untouched.
 */
const OPAQUE_INLINE_CODE_CITATION_RE =
	/^\[(source:csrc_[a-z0-9]{6,}_[0-9a-f]{6,}(?:#(?:p[1-9]\d{0,5}(?:-[1-9]\d{0,5})?|c(?:0|[1-9]\d{0,6})))?|chat:chat_[a-z0-9]{6,}_[0-9a-f]{6,}(?:#[A-Za-z0-9_.-]+)?|sky:n_[0-9a-f]{8,16}|note:nt_(?:[0-9a-f]{8,16}|[a-z0-9]{6,}_[0-9a-f]{6,}))\]$/;
const SKIP_PARENTS = new Set([
	"code",
	"inlineCode",
	"html",
	"link",
	"linkReference",
	"definition",
	"math",
	"inlineMath",
]);

/** Format a parsed reference into a sanitizer-safe `#ref-<kind>/...` fragment href. */
export function formatReferenceHref(ref: ParsedReference): string {
	switch (ref.kind) {
		case "sky":
			return `#ref-sky/${encodeURIComponent(ref.id)}`;
		case "chat":
			return ref.messageId
				? `#ref-chat/${encodeURIComponent(ref.chatId)}/${encodeURIComponent(ref.messageId)}`
				: `#ref-chat/${encodeURIComponent(ref.chatId)}`;
		case "source":
			if (ref.chunkIndex !== undefined) {
				return `#ref-source/${encodeURIComponent(ref.id)}/c/${ref.chunkIndex}`;
			}
			if (ref.page !== undefined && ref.pageEnd !== undefined && ref.pageEnd > ref.page) {
				return `#ref-source/${encodeURIComponent(ref.id)}/p/${ref.page}-${ref.pageEnd}`;
			}
			if (ref.page !== undefined) {
				return `#ref-source/${encodeURIComponent(ref.id)}/p/${ref.page}`;
			}
			return `#ref-source/${encodeURIComponent(ref.id)}`;
		case "note":
			return `#ref-note/${encodeURIComponent(ref.id)}`;
	}
}

/** Human-readable short badge label for a parsed reference. */
export function referenceDisplayLabel(ref: ParsedReference): string {
	switch (ref.kind) {
		case "sky":
			return "Sky";
		case "chat":
			return "Lesson";
		case "source":
			if (ref.page !== undefined && ref.pageEnd !== undefined && ref.pageEnd > ref.page) {
				return `Source pp. ${ref.page}–${ref.pageEnd}`;
			}
			if (ref.page !== undefined) return `Source p.${ref.page}`;
			if (ref.chunkIndex !== undefined) return `Source §${ref.chunkIndex + 1}`;
			return "Source";
		case "note":
			return "Note";
	}
}

/** Format a hydrated `[source:...]` pill label combining the resolved title and optional locator. */
export function formatSourcePillLabel(
	title: string,
	ref: Extract<ParsedReference, { kind: "source" }>,
): string {
	const clean = title.trim();
	if (!clean) return referenceDisplayLabel(ref);
	if (ref.page !== undefined && ref.pageEnd !== undefined && ref.pageEnd > ref.page) {
		return `${clean} · pp. ${ref.page}–${ref.pageEnd}`;
	}
	if (ref.page !== undefined) return `${clean} · p. ${ref.page}`;
	if (ref.chunkIndex !== undefined) return `${clean} · §${ref.chunkIndex + 1}`;
	return clean;
}

/** Lightweight chat metadata hydrated for `[chat:...]` inline reference pills. */
export interface ChatPillMeta {
	readonly title?: string;
	readonly kind?: string;
}

/** Human-readable display noun for a chat session kind (`Practice`, `Discuss`, or `Lesson`). */
export function chatKindDisplayNoun(kind?: string): string {
	const normalized = typeof kind === "string" ? kind.trim().toLowerCase() : "";
	if (normalized === "practice") return "Practice";
	if (normalized === "curriculum-architect") return "Discuss";
	return "Lesson";
}

/**
 * Format a hydrated `[chat:...]` pill label from lightweight `?view=meta` metadata.
 * Uses the trimmed chat title when present, falling back to the kind-aware display noun.
 */
export function formatChatPillLabel(meta: { title?: string; kind?: string } | undefined): string {
	const clean = typeof meta?.title === "string" ? meta.title.trim() : "";
	return clean || chatKindDisplayNoun(meta?.kind);
}

/** Resolve the app route for references that map directly to a URL, or null for sheet/modal targets. */
export function referenceRouteHref(ref: ParsedReference): string | null {
	switch (ref.kind) {
		case "sky":
			return `/knowledge?focus=${encodeURIComponent(ref.id)}`;
		case "chat":
			return ref.messageId
				? `/chat/${encodeURIComponent(ref.chatId)}#message-${encodeURIComponent(ref.messageId)}`
				: `/chat/${encodeURIComponent(ref.chatId)}`;
		case "source":
		case "note":
			return null;
	}
}

/** Parse a `#ref-<kind>/...` href produced by `remarkCitations`, or return null. */
export function parseReferenceHref(href: string): ParsedReference | null {
	if (!href || !href.startsWith("#ref-")) return null;
	const body = href.slice("#ref-".length);
	const parts = body.split("/");
	const kind = parts[0];
	if (kind !== "sky" && kind !== "chat" && kind !== "source" && kind !== "note") {
		return null;
	}

	const decodeSafe = (segment: string | undefined): string | null => {
		if (!segment) return null;
		try {
			const decoded = decodeURIComponent(segment);
			if (!SAFE_ID_RE.test(decoded) || decoded.length > MAX_REFERENCE_ID_LENGTH) return null;
			return decoded;
		} catch {
			return null;
		}
	};

	if (kind === "sky") {
		if (parts.length !== 2) return null;
		const id = decodeSafe(parts[1]);
		if (!id) return null;
		return { kind: "sky", id, raw: `sky:${id}` };
	}

	if (kind === "note") {
		if (parts.length !== 2) return null;
		const id = decodeSafe(parts[1]);
		if (!id) return null;
		return { kind: "note", id, raw: `note:${id}` };
	}

	if (kind === "chat") {
		if (parts.length === 2) {
			const chatId = decodeSafe(parts[1]);
			if (!chatId) return null;
			return { kind: "chat", chatId, raw: `chat:${chatId}` };
		}
		if (parts.length === 3) {
			const chatId = decodeSafe(parts[1]);
			const messageId = decodeSafe(parts[2]);
			if (!chatId || !messageId) return null;
			return { kind: "chat", chatId, messageId, raw: `chat:${chatId}#${messageId}` };
		}
		return null;
	}

	// kind === "source"
	if (parts.length === 2) {
		const id = decodeSafe(parts[1]);
		if (!id) return null;
		return { kind: "source", id, raw: `source:${id}` };
	}
	// Legacy `#ref-source/<id>/<page>` form (kept for backwards compatibility with saved HTML/links).
	if (parts.length === 3) {
		const id = decodeSafe(parts[1]);
		const pageRaw = parts[2];
		if (!id || !pageRaw || !PAGE_NUM_RE.test(pageRaw)) return null;
		const page = Number(pageRaw);
		return { kind: "source", id, page, raw: `source:${id}#p${page}` };
	}
	if (parts.length === 4) {
		const id = decodeSafe(parts[1]);
		const locatorKind = parts[2];
		const locatorVal = parts[3];
		if (!id || !locatorKind || !locatorVal) return null;
		if (locatorKind === "p") {
			if (PAGE_NUM_RE.test(locatorVal)) {
				const page = Number(locatorVal);
				return { kind: "source", id, page, raw: `source:${id}#p${page}` };
			}
			const rangeMatch = PAGE_RANGE_RE.exec(locatorVal);
			if (rangeMatch) {
				const page = Number(rangeMatch[1]);
				const pageEnd = Number(rangeMatch[2]);
				if (page < 1 || pageEnd < page) return null;
				if (pageEnd === page) {
					return { kind: "source", id, page, raw: `source:${id}#p${page}` };
				}
				return { kind: "source", id, page, pageEnd, raw: `source:${id}#p${page}-${pageEnd}` };
			}
			return null;
		}
		if (locatorKind === "c") {
			if (!CHUNK_INDEX_RE.test(locatorVal)) return null;
			const chunkIndex = Number(locatorVal);
			return { kind: "source", id, chunkIndex, raw: `source:${id}#c${chunkIndex}` };
		}
	}
	return null;
}

/**
 * Parse a single token inside brackets (e.g. `sky:n_1`, `sky:sky:n_1`,
 * `chat:c_1`, `chat:c_1#m_2`, `source:s_1#p42`, `source:s_1#p49-51`,
 * `source:s_1#c12`, `note:nt_1`).
 */
export function parseSingleReferenceToken(token: string): ParsedReference | null {
	const trimmed = token.trim();
	const prefixMatch = REF_KIND_PREFIX_RE.exec(trimmed);
	if (!prefixMatch) return null;
	const kind = prefixMatch[1]!.toLowerCase() as ReferenceKind;

	// Normalize repeated identical prefixes: `sky:sky:n_abc` -> `n_abc`.
	let rest = trimmed.slice(prefixMatch[0].length);
	const repeatedPrefix = `${kind}:`;
	while (rest.toLowerCase().startsWith(repeatedPrefix)) {
		rest = rest.slice(repeatedPrefix.length);
	}
	if (!rest) return null;

	if (kind === "sky") {
		if (!SAFE_ID_RE.test(rest) || rest.length > MAX_REFERENCE_ID_LENGTH) return null;
		return { kind: "sky", id: rest, raw: `sky:${rest}` };
	}

	if (kind === "note") {
		if (!SAFE_ID_RE.test(rest) || rest.length > MAX_REFERENCE_ID_LENGTH) return null;
		return { kind: "note", id: rest, raw: `note:${rest}` };
	}

	if (kind === "chat") {
		const hashIdx = rest.indexOf("#");
		if (hashIdx === -1) {
			if (!SAFE_ID_RE.test(rest) || rest.length > MAX_REFERENCE_ID_LENGTH) return null;
			return { kind: "chat", chatId: rest, raw: `chat:${rest}` };
		}
		if (hashIdx <= 0 || hashIdx === rest.length - 1 || rest.indexOf("#", hashIdx + 1) !== -1) {
			return null;
		}
		const chatId = rest.slice(0, hashIdx);
		const messageId = rest.slice(hashIdx + 1);
		if (
			!SAFE_ID_RE.test(chatId) ||
			!SAFE_ID_RE.test(messageId) ||
			chatId.length > MAX_REFERENCE_ID_LENGTH ||
			messageId.length > MAX_REFERENCE_ID_LENGTH
		) {
			return null;
		}
		return { kind: "chat", chatId, messageId, raw: `chat:${chatId}#${messageId}` };
	}

	// kind === "source"
	const hashIdx = rest.indexOf("#");
	if (hashIdx === -1) {
		if (!SAFE_ID_RE.test(rest) || rest.length > MAX_REFERENCE_ID_LENGTH) return null;
		return { kind: "source", id: rest, raw: `source:${rest}` };
	}
	if (hashIdx === 0 || rest.indexOf("#", hashIdx + 1) !== -1) return null;
	const id = rest.slice(0, hashIdx);
	const anchor = rest.slice(hashIdx + 1);
	if (!SAFE_ID_RE.test(id) || id.length > MAX_REFERENCE_ID_LENGTH) return null;
	if (anchor.startsWith("p") || anchor.startsWith("P")) {
		const pageSpec = anchor.slice(1);
		if (PAGE_NUM_RE.test(pageSpec)) {
			const page = Number(pageSpec);
			return { kind: "source", id, page, raw: `source:${id}#p${page}` };
		}
		const rangeMatch = PAGE_RANGE_RE.exec(pageSpec);
		if (rangeMatch) {
			const page = Number(rangeMatch[1]);
			const pageEnd = Number(rangeMatch[2]);
			if (page < 1 || pageEnd < page) return null;
			if (pageEnd === page) {
				return { kind: "source", id, page, raw: `source:${id}#p${page}` };
			}
			return { kind: "source", id, page, pageEnd, raw: `source:${id}#p${page}-${pageEnd}` };
		}
		return null;
	}
	if (anchor.startsWith("c") || anchor.startsWith("C")) {
		const chunkStr = anchor.slice(1);
		if (!CHUNK_INDEX_RE.test(chunkStr)) return null;
		const chunkIndex = Number(chunkStr);
		return { kind: "source", id, chunkIndex, raw: `source:${id}#c${chunkIndex}` };
	}
	return null;
}

/**
 * Parse the inside of a bracket group as one or more typed references
 * (`sky:n_a`, `sky:n_a, chat:c_1#m_2`, `source:s_1#p4; note:nt_1`).
 * Returns `null` if ANY token in the group is ordinary prose so brackets like
 * `[see sky:n_1]` or `[n, \infty)` remain untouched literal text.
 */
export function parseReferencesInBracketGroup(content: string): ParsedReference[] | null {
	const refs: ParsedReference[] = [];
	let index = 0;

	while (index < content.length) {
		SEPARATORS_ONLY.lastIndex = index;
		const sep = SEPARATORS_ONLY.exec(content);
		if (sep) {
			index = SEPARATORS_ONLY.lastIndex;
			continue;
		}
		TOKEN_RE.lastIndex = index;
		const tok = TOKEN_RE.exec(content);
		if (!tok) return null;
		const parsed = parseSingleReferenceToken(tok[0]);
		if (!parsed) return null;
		refs.push(parsed);
		index = TOKEN_RE.lastIndex;
	}

	return refs.length > 0 ? refs : null;
}

function linkNodeForReference(ref: ParsedReference): CitationMdastNode {
	return {
		type: "link",
		url: formatReferenceHref(ref),
		children: [{ type: "text", value: `[${referenceDisplayLabel(ref)}]` }],
	};
}

/**
 * Find the closing index of an inline `$...$` math span starting at `openIdx`
 * (where `value[openIdx] === "$"` and `value[openIdx + 1] !== "$"`), or `-1`
 * if it looks like currency / an unmatched dollar sign.
 */
function findInlineMathClose(value: string, openIdx: number): number {
	const nextChar = value[openIdx + 1];
	// Standard Pandoc/KaTeX rule: opening `$` cannot be followed by whitespace or newline.
	if (!nextChar || /\s/.test(nextChar)) return -1;

	let i = openIdx + 1;
	while (i < value.length) {
		const ch = value[i]!;
		if (ch === "\\" && i + 1 < value.length) {
			i += 2;
			continue;
		}
		if (ch === "\n") return -1;
		if (ch === "$") {
			// Double `$$` is not a single-dollar close.
			if (value[i + 1] === "$") return -1;
			const prev = value[i - 1];
			const after = value[i + 1];
			// Closing `$` cannot be preceded by whitespace or followed by a digit (currency).
			if (prev && !/\s/.test(prev) && (!after || !/\d/.test(after))) {
				return i;
			}
			// Keep scanning in case a valid closing `$` appears later.
		}
		i++;
	}
	return -1;
}

/** Count unescaped `$$` delimiters in a string. */
function countDoubleDollars(value: string): number {
	let count = 0;
	for (let i = 0; i < value.length; i++) {
		if (value[i] === "\\" && i + 1 < value.length) {
			i++;
			continue;
		}
		if (value[i] === "$" && value[i + 1] === "$") {
			count++;
			i++;
		}
	}
	return count;
}

interface MathScanState {
	inDisplayMath: boolean;
	/** Remaining balanced `$$` delimiters in the current parent block (so an unmatched trailing `$$` never swallows prose). */
	remainingDoubleDollars: number;
}

/**
 * Split one mdast text value into text and `#ref-*` link nodes, skipping
 * `$...$` and `$$...$$` math spans. Returns `null` when no references were found.
 */
export function splitReferencesInText(
	value: string,
	mathState?: MathScanState,
): CitationMdastNode[] | null {
	const state: MathScanState = mathState ?? {
		inDisplayMath: false,
		remainingDoubleDollars: countDoubleDollars(value),
	};

	const hasBracket = value.includes("[");
	const hasDollar = value.includes("$");
	if (!hasBracket && !hasDollar) return null;

	const nodes: CitationMdastNode[] = [];
	let pending = "";
	let index = 0;
	let found = false;

	const flushPending = () => {
		if (pending) {
			nodes.push({ type: "text", value: pending });
			pending = "";
		}
	};

	while (index < value.length) {
		const ch = value[index]!;

		// Escaped dollar (`\$`) stays literal.
		if (ch === "\\" && value[index + 1] === "$") {
			pending += "\\$";
			index += 2;
			continue;
		}

		// Display math toggle `$$` (spans across single/multi-line and `remark-breaks` nodes).
		if (ch === "$" && value[index + 1] === "$") {
			if (state.inDisplayMath) {
				state.inDisplayMath = false;
				state.remainingDoubleDollars = Math.max(0, state.remainingDoubleDollars - 1);
			} else if (state.remainingDoubleDollars >= 2) {
				state.inDisplayMath = true;
				state.remainingDoubleDollars = Math.max(0, state.remainingDoubleDollars - 1);
			} else {
				state.remainingDoubleDollars = Math.max(0, state.remainingDoubleDollars - 1);
			}
			pending += "$$";
			index += 2;
			continue;
		}

		if (state.inDisplayMath) {
			pending += ch;
			index++;
			continue;
		}

		// Inline `$...$` math span guard (because streamdown runs remark-math AFTER this plugin).
		if (ch === "$") {
			const closeIdx = findInlineMathClose(value, index);
			if (closeIdx > index) {
				pending += value.slice(index, closeIdx + 1);
				index = closeIdx + 1;
				continue;
			}
			pending += ch;
			index++;
			continue;
		}

		// Bracketed-only reference group `[sky:n_1]` / `[sky:n_1, chat:c_1#m_2]`.
		if (ch === "[") {
			BRACKET_GROUP_AT.lastIndex = index;
			const group = BRACKET_GROUP_AT.exec(value);
			const end = BRACKET_GROUP_AT.lastIndex;
			// Do not rewrite Markdown links `[sky:n_1](url)` if one ever reaches text unscanned.
			const followedByParen = group !== null && value[end] === "(";
			const refs = group && !followedByParen ? parseReferencesInBracketGroup(group[1]!) : null;
			if (group && refs) {
				flushPending();
				for (let r = 0; r < refs.length; r++) {
					if (r > 0) nodes.push({ type: "text", value: " " });
					nodes.push(linkNodeForReference(refs[r]!));
				}
				found = true;
				index = end;
				continue;
			}
			pending += ch;
			index++;
			continue;
		}

		pending += ch;
		index++;
	}

	flushPending();
	return found ? nodes : null;
}

function rewriteChildren(node: CitationMdastNode): void {
	const children = node.children;
	if (!children || children.length === 0) return;

	// Count paired `$$` across direct text children of this container so
	// multi-line display math split by `remark-breaks` stays protected.
	let totalDoubleDollars = 0;
	for (const child of children) {
		if (child.type === "text" && typeof child.value === "string") {
			totalDoubleDollars += countDoubleDollars(child.value);
		}
	}
	const mathState: MathScanState = {
		inDisplayMath: false,
		remainingDoubleDollars: totalDoubleDollars,
	};

	for (let index = 0; index < children.length; index++) {
		const child = children[index]!;
		if (child.type === "text" && typeof child.value === "string") {
			const replacement = splitReferencesInText(child.value, mathState);
			if (replacement) {
				children.splice(index, 1, ...replacement);
				index += replacement.length - 1;
			}
			continue;
		}
		if (!mathState.inDisplayMath && child.type === "inlineCode" && typeof child.value === "string") {
			const match = OPAQUE_INLINE_CODE_CITATION_RE.exec(child.value);
			if (match) {
				const parsed = parseSingleReferenceToken(match[1]!);
				if (parsed) {
					children.splice(index, 1, linkNodeForReference(parsed));
					continue;
				}
			}
		}
		if (!SKIP_PARENTS.has(child.type)) {
			rewriteChildren(child);
		}
	}
}

/**
 * Remark plugin transforming bracketed `[sky:]`, `[chat:#]`, `[source:]`,
 * `[source:#pN]`, and `[note:]` references into `#ref-<kind>/...` mdast links.
 * Register inside `streamdownPlugins.cjk.remarkPluginsAfter` (after `remarkBreaks`).
 */
export function remarkCitations() {
	return (tree: CitationMdastNode): void => {
		rewriteChildren(tree);
	};
}

function countDoubleDollarsOutsideFences(lines: readonly string[]): number {
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	let count = 0;
	for (const line of lines) {
		const fenceMatch = /^[ \t]*(`{3,}|~{3,})/.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			const ch = marker[0] as "`" | "~";
			if (fenceChar === null) {
				fenceChar = ch;
				fenceLen = marker.length;
				continue;
			}
			if (fenceChar === ch && marker.length >= fenceLen && line.trim() === marker) {
				fenceChar = null;
				fenceLen = 0;
				continue;
			}
		}
		if (fenceChar === null) {
			count += countDoubleDollars(line);
		}
	}
	return count;
}

/**
 * Strip/compact typed bracketed references (`[sky:n_1]`, `[chat:c_1#m_2]`,
 * `[source:s_1#p4]`, `[note:nt_1]`, and multi-ref groups) from plain-text
 * snippets and inline previews while skipping fenced code blocks, inline code
 * spans, URLs, and `$...$`/`$$...$$` math spans.
 */
export function compactReferenceMarkers(text: string): string {
	if (!text || !text.includes("[")) return text;

	const lines = text.split("\n");
	const outLines: string[] = [];
	let fenceChar: "`" | "~" | null = null;
	let fenceLen = 0;
	const mathState: MathScanState = {
		inDisplayMath: false,
		remainingDoubleDollars: countDoubleDollarsOutsideFences(lines),
	};

	for (const line of lines) {
		const fenceMatch = /^[ \t]*(`{3,}|~{3,})/.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			const ch = marker[0] as "`" | "~";
			if (fenceChar === null) {
				fenceChar = ch;
				fenceLen = marker.length;
				outLines.push(line);
				continue;
			}
			if (fenceChar === ch && marker.length >= fenceLen && line.trim() === marker) {
				fenceChar = null;
				fenceLen = 0;
				outLines.push(line);
				continue;
			}
		}
		if (fenceChar !== null) {
			outLines.push(line);
			continue;
		}
		outLines.push(compactInlineLine(line, mathState));
	}

	return outLines.join("\n");
}

function compactInlineLine(line: string, mathState: MathScanState): string {
	let result = "";
	let i = 0;

	while (i < line.length) {
		// Escaped dollar stays literal.
		if (line[i] === "\\" && line[i + 1] === "$") {
			result += "\\$";
			i += 2;
			continue;
		}

		// Display math toggle `$$` (require a matching closing `$$` so truncated snippets never leak raw markers).
		if (line[i] === "$" && line[i + 1] === "$") {
			if (mathState.inDisplayMath) {
				mathState.inDisplayMath = false;
				mathState.remainingDoubleDollars = Math.max(0, mathState.remainingDoubleDollars - 1);
			} else if (mathState.remainingDoubleDollars >= 2) {
				mathState.inDisplayMath = true;
				mathState.remainingDoubleDollars = Math.max(0, mathState.remainingDoubleDollars - 1);
			} else {
				mathState.remainingDoubleDollars = Math.max(0, mathState.remainingDoubleDollars - 1);
			}
			result += "$$";
			i += 2;
			continue;
		}

		if (mathState.inDisplayMath) {
			result += line[i]!;
			i++;
			continue;
		}

		// Skip inline `$...$` math spans.
		if (line[i] === "$") {
			const closeIdx = findInlineMathClose(line, i);
			if (closeIdx > i) {
				result += line.slice(i, closeIdx + 1);
				i = closeIdx + 1;
				continue;
			}
		}

		// Skip inline code spans (`...`)
		if (line[i] === "`") {
			let ticks = 1;
			while (i + ticks < line.length && line[i + ticks] === "`") ticks++;
			const delim = "`".repeat(ticks);
			const closeIdx = line.indexOf(delim, i + ticks);
			if (closeIdx >= 0) {
				result += line.slice(i, closeIdx + ticks);
				i = closeIdx + ticks;
				continue;
			}
		}

		// Skip raw URLs
		if (
			(line.startsWith("http://", i) || line.startsWith("https://", i)) &&
			(i === 0 || /[\s(<]/.test(line[i - 1]!))
		) {
			let end = i;
			while (end < line.length && !/[\s)>]/.test(line[end]!)) end++;
			result += line.slice(i, end);
			i = end;
			continue;
		}

		// Check bracketed reference `[sky:...]`, skipping markdown link `[...](...)`
		if (line[i] === "[") {
			BRACKET_GROUP_AT.lastIndex = i;
			const group = BRACKET_GROUP_AT.exec(line);
			const end = BRACKET_GROUP_AT.lastIndex;
			if (group && line[end] !== "(" && parseReferencesInBracketGroup(group[1]!) !== null) {
				if (result.endsWith(" ") && line[end] === " ") {
					i = end + 1;
				} else {
					i = end;
				}
				continue;
			}
		}

		result += line[i]!;
		i++;
	}

	return result.replace(/[ \t]{2,}/g, " ").trim();
}

const LH_CITATION_MD_LINK_RE = /\[([^\]]*)\]\(lh-citation:\/\/[^)\s]+\)/gi;
const LH_CITATION_BARE_URI_RE = /\blh-citation:\/\/[^\s)>]+/gi;
const TOOL_CALL_HEADER_RE = /\[tool call [^\]]+\]/gi;
const GENERIC_CITATION_LABEL_RE = /^(?:tutor quote|passage|quote|excerpt|source)$/i;

/**
 * Canonical scrubber for FTS5 indexing (`chat_messages.plain_text`,
 * `chat_messages_fts`, `side_chat_messages_fts`) and search snippets:
 * strips internal `lh-citation://...` links/URIs and `[tool call ...]` headers,
 * and compacts typed bracketed reference markers (`[sky:...]`, `[chat:#]`, etc.).
 */
export function scrubIndexableText(text: string): string {
	if (!text) return "";
	const stripped = text
		.replace(LH_CITATION_MD_LINK_RE, (_m, label: string) => {
			const trimmed = label.trim();
			return !trimmed || GENERIC_CITATION_LABEL_RE.test(trimmed) ? "" : trimmed;
		})
		.replace(LH_CITATION_BARE_URI_RE, "")
		.replace(TOOL_CALL_HEADER_RE, "");
	return compactReferenceMarkers(stripped);
}

/**
 * Turn raw Markdown / FTS5 snippet text into clean, readable single-line prose
 * for Global Search & Sky previews: scrubs internal citation links/tool headers,
 * compacts bracketed reference markers, drops Markdown table alignment dividers
 * (`| :--- |`), heading `#` prefixes, bold/italic markers, inline code backticks,
 * and extra whitespace.
 */
export function formatSearchSnippet(raw: string): string {
	if (!raw) return "";
	let text = scrubIndexableText(raw);
	// Convert markdown link `[label](url)` -> `label`
	text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
	// Remove markdown table divider runs like `| :--- | :---: |`
	text = text.replace(/\|\s*:?-{2,}:?\s*(?=\||$)/g, " ");
	// Replace remaining pipe separators with quiet middots
	text = text.replace(/\s*\|\s*/g, " · ");
	// Strip heading prefixes, blockquote prefixes, emphasis markers, and backticks
	text = text
		.replace(/(^|\n)\s{0,3}#{1,6}\s+/g, "$1")
		.replace(/(^|\n)\s*>\s?/g, "$1")
		.replace(/[`*_~]+/g, "")
		.replace(/(?:\s*·\s*){2,}/g, " · ")
		.replace(/^\s*·\s*|\s*·\s*$/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return text;
}
