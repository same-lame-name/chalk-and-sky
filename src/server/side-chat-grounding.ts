/**
 * Zero-latency, spoiler-safe Side-Chat Grounding (WS-6 Pillar 2 — `P-28`).
 *
 * Strictly read-only, `$0` LLM cost, `< 10 ms` local SQLite FTS5 + cached Sky graph:
 *  - `buildSideTurnZeroGrounding()`: hydrates `[sky:...]` and `[source:...]` citations
 *    inside `anchorBlockText` plus attached material titles (frozen once at Turn 0).
 *  - `buildSidePerTurnReference()`: runs synchronous local SQLite FTS5 (`useSemantic: false`)
 *    over attached study materials and Your Sky for substantive follow-up questions.
 *
 * STRICT SPOILER LAW: Never reads `chat_messages` toolCall `modelSolution`,
 * `correctAnswer`, or `explanation` fields — only passive study materials and
 * already-extracted Sky stars.
 */
import type { CorpusSource, CurriculumSourceAnchor } from "../core/contracts/curriculum.ts";
import { getCachedDerivedGraph } from "../core/graph.ts";
import { parseReferencesInBracketGroup, type ParsedReference } from "../core/remark-citations.ts";
import { graphToolsEnabled } from "../core/settings-resolution.ts";
import {
	countCorpusChunks,
	listChatSources,
	searchCorpusChunksFts,
	type CorpusChunkSearchHit,
} from "../store/corpus-chunks.ts";
import { getCorpusSourceExcerpt } from "./corpus-excerpt.ts";
import { effectiveSettings, stores } from "./stores.ts";

const MAX_TURN_ZERO_GROUNDING_CHARS = 1_500;
const MAX_PER_TURN_REFERENCE_CHARS = 1_000;
const MAX_SINGLE_EXCERPT_CHARS = 500;
const MAX_PER_TURN_SNIPPET_CHARS = 450;
const MAX_PRIOR_SESSION_SNIPPET_CHARS = 300;
const UNIT_ANCHOR_BOOST = 1.5;
const MIN_NON_ANCHORED_BM25_SCORE = 1.25;

const PRIOR_SESSION_CUE_RE =
	/\b(?:earlier|last\s+time|previous(?:ly)?|before|other\s+(?:lesson|session|sitting)|already\s+(?:did|covered|solved|saw|proved))\b/i;

const ENGLISH_STOPWORDS = new Set([
	"about", "above", "after", "again", "against", "already", "also", "because", "been", "before",
	"being", "between", "both", "could", "covered", "does", "doing", "down", "during", "each",
	"earlier", "explain", "from", "further", "have", "having", "here", "into", "just", "last",
	"like", "make", "mean", "means", "more", "most", "much", "must", "only", "other", "over",
	"previous", "previously", "proved", "same", "should", "show", "solved", "some", "such",
	"than", "that", "their", "them", "then", "there", "these", "they", "this", "those", "through",
	"time", "under", "very", "want", "what", "when", "where", "which", "while", "will", "with",
	"would", "your",
]);

const META_STOPWORDS = new Set([
	// Classroom / UI meta terms (AH-2) — prevent plan/visual/diagram/spoiler-bait chatter from triggering corpus/Sky noise.
	"ahead", "answer", "attached", "better", "check", "checked", "closing", "competing",
	"concretely", "correct", "despite", "diagram", "diagrams", "done", "draw", "enough",
	"exact", "figure", "figures", "grows", "help", "image", "images", "items",
	"lesson", "lessons", "map", "never", "node", "nodes", "open", "option", "options",
	"panel", "plan", "practice", "question", "questions", "quick", "quiz", "sense",
	"session", "shown", "side", "sitting", "sketch", "sky", "star", "stars", "still",
	"tell", "today", "tool", "tools", "unit", "visual", "visuals", "wrong",
	// Curriculum Discuss meta terms (P-WS4 R-4.1) — prevent syllabus/path-editing chatter from triggering corpus/Sky noise.
	"bridge", "chapter", "chapters", "curriculum", "discuss", "draft", "folio",
	"milestone", "milestones", "objective", "objectives", "order", "patch", "path",
	"prereq", "prereqs", "prerequisite", "prerequisites", "revisit", "roadmap",
	"step", "steps", "syllabus", "track",
	// Coding meta terms (P-WS4 R-4.1) — prevent editor/compiler/test-runner chatter from triggering corpus/Sky noise.
	"buffer", "case", "cases", "code", "coding", "compile", "compiler", "debug",
	"driver", "editor", "error", "errors", "exit", "failing", "input", "output",
	"pass", "passed", "passing", "program", "runner", "runtime", "snippet",
	"stderr", "stdout", "submit", "submitted", "syntax", "test", "tests",
]);

const STOPWORDS = new Set([...ENGLISH_STOPWORDS, ...META_STOPWORDS]);

function clampChars(text: string, maxChars: number): string {
	const cleaned = text.trim();
	if (cleaned.length <= maxChars) return cleaned;
	const slice = cleaned.slice(0, Math.max(1, maxChars - 1));
	const breakAt = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
	const cut = breakAt > maxChars * 0.65 ? slice.slice(0, breakAt) : slice;
	return `${cut.trimEnd()}…`;
}

function resolveChatGroundingScope(chatId: string): {
	materials: CorpusSource[];
	unitAnchors: readonly CurriculumSourceAnchor[];
} {
	const byId = new Map<string, CorpusSource>();
	let unitAnchors: readonly CurriculumSourceAnchor[] = [];
	const link = stores.curriculumStore.getUnitSessionByChatId(chatId);
	const curriculumId = link?.curriculumId ?? stores.curriculumStore.getCurriculumByArchitectChatId(chatId)?.id ?? null;
	if (curriculumId) {
		const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
		if (snap) {
			for (const att of snap.sources) {
				if (att.contextMode === "off") continue;
				byId.set(att.source.id, att.source);
			}
			if (link?.unitId) {
				const unit = snap.units.find((u) => u.id === link.unitId);
				if (unit?.sourceAnchors?.length) {
					unitAnchors = unit.sourceAnchors;
				}
			}
		}
	}
	for (const src of listChatSources(chatId)) {
		if (!byId.has(src.id)) byId.set(src.id, src);
	}
	return { materials: [...byId.values()], unitAnchors };
}

function hitOverlapsUnitAnchor(
	hit: Pick<CorpusChunkSearchHit, "corpusSourceId" | "pageStart" | "pageEnd" | "chunkIndex" | "sectionPath">,
	anchors: readonly CurriculumSourceAnchor[],
): boolean {
	for (const a of anchors) {
		if (a.sourceId !== hit.corpusSourceId) continue;
		if (a.filePath) {
			const first = hit.sectionPath[0]?.replace(/\\/g, "/").toLowerCase();
			if (first !== a.filePath.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()) continue;
		}
		const hasPageBounds = typeof a.pageStart === "number" || typeof a.pageEnd === "number";
		const hasChunkBounds = typeof a.chunkStart === "number" || typeof a.chunkEnd === "number";
		if (hasPageBounds && hit.pageStart !== null) {
			const aStart = a.pageStart ?? a.pageEnd!;
			const aEnd = a.pageEnd ?? a.pageStart!;
			const hStart = hit.pageStart;
			const hEnd = hit.pageEnd ?? hit.pageStart;
			if (hStart <= aEnd && hEnd >= aStart) return true;
		}
		if (hasChunkBounds) {
			const cStart = a.chunkStart ?? a.chunkEnd!;
			const cEnd = a.chunkEnd ?? a.chunkStart!;
			if (hit.chunkIndex >= cStart && hit.chunkIndex <= cEnd) return true;
		}
		if (!hasPageBounds && !hasChunkBounds) return true;
	}
	return false;
}

function countMatchedDistinctTerms(haystack: string, terms: readonly string[]): number {
	const lower = haystack.toLowerCase();
	let count = 0;
	for (const term of terms) {
		const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		if (new RegExp(`(^|[^a-z0-9])${escaped}`).test(lower)) count++;
	}
	return count;
}

function searchStrictCorpusHits(
	terms: readonly string[],
	sourceIds: readonly string[],
): CorpusChunkSearchHit[] {
	const primaryQuery = terms.slice(0, 6).join(" ");
	const primary = searchCorpusChunksFts(primaryQuery, { sourceIds, limit: 6, strictAnd: true });
	if (primary.length > 0 || terms.length < 3) return primary;

	// If a multi-clause question mixes a conversational verb or second concept not in one chunk,
	// retry strictly with AND over narrower >=2-term subsets (never weakening to 1-term OR).
	const firstThree = terms.slice(0, 3).join(" ");
	if (firstThree !== primaryQuery) {
		const sub3 = searchCorpusChunksFts(firstThree, { sourceIds, limit: 6, strictAnd: true });
		if (sub3.length > 0) return sub3;
	}
	const longestTwo = [...terms]
		.sort((a, b) => b.length - a.length)
		.slice(0, 2)
		.join(" ");
	if (longestTwo && longestTwo !== primaryQuery && longestTwo !== firstThree) {
		return searchCorpusChunksFts(longestTwo, { sourceIds, limit: 6, strictAnd: true });
	}
	return [];
}

function extractBracketReferences(text: string): ParsedReference[] {
	if (!text || !text.includes("[")) return [];
	const out: ParsedReference[] = [];
	const re = /\[([^[\]\n]+)\]/g;
	let match: RegExpExecArray | null;
	while ((match = re.exec(text)) !== null) {
		const refs = parseReferencesInBracketGroup(match[1]!);
		if (refs) out.push(...refs);
	}
	return out;
}

/**
 * Freeze Turn-0 static grounding (<= 1,500 chars): hydrates up to 3 `[sky:...]`
 * and 2 `[source:...]` citations in `anchorBlockText` plus attached material titles.
 */
export function buildSideTurnZeroGrounding(params: {
	readonly chatId: string;
	readonly anchorBlockText: string;
}): string | undefined {
	const lines: string[] = [];
	const refs = extractBracketReferences(params.anchorBlockText);
	const skyIds: string[] = [];
	const sourceRefs: Array<Extract<ParsedReference, { kind: "source" }>> = [];
	const seenSky = new Set<string>();
	const seenSourceKeys = new Set<string>();

	for (const ref of refs) {
		if (ref.kind === "sky") {
			const canonical = stores.graphStore.resolveCanonicalNodeId?.(ref.id) ?? ref.id;
			if (!seenSky.has(canonical) && skyIds.length < 3) {
				seenSky.add(canonical);
				skyIds.push(canonical);
			}
		} else if (ref.kind === "source") {
			const key = ref.raw;
			if (!seenSourceKeys.has(key) && sourceRefs.length < 2) {
				seenSourceKeys.add(key);
				sourceRefs.push(ref);
			}
		}
	}

	if (skyIds.length > 0) {
		const derived = getCachedDerivedGraph(stores.graphStore);
		for (const id of skyIds) {
			const node = derived.byId.get(id);
			if (!node) continue;
			lines.push(`[sky:${node.id}] ${node.name}: ${clampChars(node.statement, 240)}`);
		}
	}

	for (const sref of sourceRefs) {
		const excerpt = getCorpusSourceExcerpt(sref.id, {
			page: sref.page,
			pageEnd: sref.pageEnd,
			chunk: sref.chunkIndex,
			span: 1,
		});
		if (!excerpt || !excerpt.excerpt.trim()) continue;
		const loc =
			sref.page !== undefined
				? sref.pageEnd && sref.pageEnd > sref.page
					? `#p${sref.page}-${sref.pageEnd}`
					: `#p${sref.page}`
				: sref.chunkIndex !== undefined
					? `#c${sref.chunkIndex}`
					: "";
		lines.push(
			`[source:${excerpt.sourceId}${loc}] ${excerpt.title} (${excerpt.locationLabel}): ${clampChars(excerpt.excerpt, MAX_SINGLE_EXCERPT_CHARS)}`,
		);
	}

	const { materials } = resolveChatGroundingScope(params.chatId);
	if (materials.length > 0) {
		const titles = materials
			.slice(0, 8)
			.map((m) => `${m.title} [source:${m.id}]`)
			.join("; ");
		lines.push(`Attached study materials: ${titles}`);
	}

	if (lines.length === 0) return undefined;
	return clampChars(lines.join("\n"), MAX_TURN_ZERO_GROUNDING_CHARS);
}

function hasMetaTerm(text: string): boolean {
	const raw = text.toLowerCase().match(/[a-z0-9_+#-]{4,}/g) ?? [];
	for (const tok of raw) {
		const clean = tok.replace(/^[-_]+|[-_]+$/g, "");
		if (META_STOPWORDS.has(clean)) return true;
	}
	return false;
}

function extractContentTerms(text: string, quotes?: readonly string[], allowQuotes = true): string[] {
	const terms: string[] = [];
	const seen = new Set<string>();
	const pushFrom = (src: string) => {
		const raw = src.toLowerCase().match(/[a-z0-9_+#-]{4,}/g) ?? [];
		for (const tok of raw) {
			const clean = tok.replace(/^[-_]+|[-_]+$/g, "");
			if (clean.length < 4 || /^\d+$/.test(clean) || STOPWORDS.has(clean) || seen.has(clean)) continue;
			seen.add(clean);
			terms.push(clean);
			if (terms.length >= 10) return;
		}
	};
	pushFrom(text);
	if (allowQuotes && terms.length < 10 && quotes?.length) {
		for (const q of quotes) {
			if (terms.length >= 10) break;
			pushFrom(q);
		}
	}
	return terms;
}

function findPriorSessionSnippet(currentChatId: string, terms: readonly string[]): string | undefined {
	if (!stores.chatStore.searchAllMessages) return undefined;
	const ftsQuery = terms.slice(0, 6).join(" ");
	const hits = stores.chatStore.searchAllMessages(ftsQuery, { limit: 8 });
	for (const hit of hits) {
		if (!hit.chatId || hit.chatId === currentChatId) continue;
		const snippet = hit.snippet.trim();
		if (!snippet) continue;
		if (countMatchedDistinctTerms(`${hit.chatTitle} ${snippet}`, terms) < 2) continue;
		const tag = hit.messageId ? `[chat:${hit.chatId}#${hit.messageId}]` : `[chat:${hit.chatId}]`;
		return clampChars(`${tag} ${hit.chatTitle}: ${snippet}`, MAX_PRIOR_SESSION_SNIPPET_CHARS);
	}
	return undefined;
}

/**
 * Zero-latency local SQLite FTS5 grounding per side-chat turn (`<= 1,000` chars).
 * Runs ONLY when the question (supplemented by highlighted `quotes` on non-meta turns)
 * has `>= 2` non-stopword content terms (`>= 4` chars) and the session has attached
 * materials, enabled Sky stars, or a cross-session recall cue. Zero network calls.
 *
 * Precision-first (AH-2): uses `strictAnd: true` (no OR prefix explosion), boosts
 * active-unit `sourceAnchors` (`1.5×`), drops weak non-anchored hits (`score < 1.25`
 * on multi-chunk corpora), and requires `>= 2` distinct content terms in Sky & prior-session hits.
 */
export function buildSidePerTurnReference(params: {
	readonly chatId: string;
	readonly questionText: string;
	readonly quotes?: readonly string[];
}): string | undefined {
	const wantsPriorSession = PRIOR_SESSION_CUE_RE.test(params.questionText);
	const questionOnlyTerms = extractContentTerms(params.questionText, undefined, false);
	// Preserve 100% meta-turn hygiene: pure classroom/UI/discuss/coding meta turns never pull noise from quotes.
	if (questionOnlyTerms.length === 0 && !wantsPriorSession && hasMetaTerm(params.questionText)) {
		return undefined;
	}
	const terms = extractContentTerms(params.questionText, params.quotes, true);
	if (terms.length < 2) return undefined;

	const { materials, unitAnchors } = resolveChatGroundingScope(params.chatId);
	const skyAllowed = graphToolsEnabled(effectiveSettings()) && (stores.graphStore.hasAnyNodes?.() ?? stores.graphStore.readNodes().length > 0);
	if (materials.length === 0 && !skyAllowed && !wantsPriorSession) return undefined;

	const ftsQuery = terms.slice(0, 6).join(" ");
	const candidates: Array<{ score: number; line: string }> = [];

	const addCorpusHits = (hits: readonly CorpusChunkSearchHit[], enforceBm25Floor: boolean) => {
		for (const hit of hits) {
			if (!hit.snippet.trim()) continue;
			const anchored = unitAnchors.length > 0 && hitOverlapsUnitAnchor(hit, unitAnchors);
			if (!anchored && enforceBm25Floor && hit.score < MIN_NON_ANCHORED_BM25_SCORE) continue;
			const adjustedScore = anchored ? hit.score * UNIT_ANCHOR_BOOST : hit.score;
			const loc = hit.pageStart !== null ? `#p${hit.pageStart}` : `#c${hit.chunkIndex}`;
			candidates.push({
				score: adjustedScore,
				line: `[source:${hit.corpusSourceId}${loc}] ${hit.sourceTitle}: ${clampChars(hit.snippet, MAX_PER_TURN_SNIPPET_CHARS)}`,
			});
		}
	};

	if (materials.length > 0) {
		const sourceIds = materials.map((m) => m.id);
		const totalChunks = sourceIds.reduce((sum, id) => sum + countCorpusChunks(id), 0);
		// SQLite FTS5 BM25 IDF collapses to 0 (score === 1.0) on tiny 1–2 chunk attachments.
		const enforceBm25Floor = totalChunks >= 3;
		const hits = searchStrictCorpusHits(terms, sourceIds);
		addCorpusHits(hits, enforceBm25Floor);
	}

	if (skyAllowed && stores.graphStore.searchNodes) {
		const skyHits = stores.graphStore.searchNodes(ftsQuery, 4);
		for (const hit of skyHits) {
			if (countMatchedDistinctTerms(`${hit.name} ${hit.statement}`, terms) < 2) continue;
			const rankScore = typeof hit.rank === "number" && Number.isFinite(hit.rank) ? Math.max(0.001, -hit.rank + 1) : 1;
			candidates.push({
				score: rankScore,
				line: `[sky:${hit.nodeId}] ${hit.name}: ${clampChars(hit.statement, MAX_PER_TURN_SNIPPET_CHARS)}`,
			});
		}
	}

	const priorSessionLine = wantsPriorSession ? findPriorSessionSnippet(params.chatId, terms) : undefined;
	if (candidates.length === 0 && !priorSessionLine) return undefined;
	candidates.sort((a, b) => b.score - a.score);
	const top = priorSessionLine
		? [priorSessionLine, ...candidates.slice(0, 1).map((c) => c.line)]
		: candidates.slice(0, 2).map((c) => c.line);
	return clampChars(top.join("\n\n"), MAX_PER_TURN_REFERENCE_CHARS);
}
