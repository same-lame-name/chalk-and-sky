import type { GraphNode } from "./contracts/graph.ts";
import { reciprocalRankFusion } from "./embeddings.ts";

/** Retrieval only: scores rank lexical/semantic candidates, never decide identity. */
export interface CandidateProposition {
	id: string;
	name: string;
	statement: string;
	aliases: readonly string[];
}

export interface CandidateRequest {
	id: string;
	hints?: readonly string[];
	offset?: number;
	/** Optional pre-fetched semantic hits for this request (including hint-enriched lookups). */
	semanticHits?: ReadonlyArray<{ nodeId: string; score: number }>;
}

export interface CandidateBatch {
	matches: Array<{
		propositionId: string;
		candidateIds: string[];
		offset: number;
		totalCandidates: number;
		hasMore: boolean;
		nextOffset: number | null;
	}>;
	candidates: Array<{
		id: string;
		name: string;
		statement: string;
		matchedAliases: string[];
		sessions: string[];
		relatedTo?: string[];
	}>;
}

export interface PropositionCandidateSearchOptions {
	/** Optional SQLite weighted `graph_nodes_fts` BM25 searcher (always-on when backed by SQLite). */
	ftsSearch?: (query: string, limit?: number) => Array<{ nodeId: string; rank?: number }>;
	/** Optional opt-in batch semantic hits keyed by proposition ID (fused via RRF k = 60). */
	semanticHitsByPropId?: ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>>;
	/** Optional 1-hop neighbor labels keyed by node ID (`premises` + `conclusions`). */
	relatedByNodeId?: ReadonlyMap<string, readonly string[]>;
}

function normalizeExactPhrase(text: string): string {
	return text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

export const CANDIDATE_PAGE_SIZE = 5;

/** Cosine similarity threshold above which a semantic hit receives a Page-1 priority boost over weak lexical/hybrid distractors. */
export const HIGH_SEMANTIC_SIMILARITY_THRESHOLD = 0.80;

// Keep negation and domain vocabulary. These are only common English function
// words; Unicode words (including mathematical symbols expressed as letters)
// remain searchable, with no English-only stemming or substring/glob syntax.
const STOP_WORDS = new Set((
	"a an the and or of to in on at by for from with as is are was were be been being " +
	"it its this that these those which who whose their them they we our you your " +
	"can could may might must will would should has have had does do did " +
	"such than then when where each every any all also into through"
).split(" "));

function words(text: string): string[] {
	return (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
		.filter((word) => !STOP_WORDS.has(word));
}

interface TextIndex {
	terms: Map<string, number>;
	length: number;
	alias?: string;
}

function indexText(text: string, alias?: string): TextIndex {
	const tokens = words(text);
	const terms = new Map<string, number>();
	for (const token of tokens) terms.set(token, (terms.get(token) ?? 0) + 1);
	return { terms, length: tokens.length, alias };
}

/** One immutable, in-memory index per audit. Each canonical/alias phrasing is
 * scored separately so a node is not penalized for accumulating many aliases.
 * Document frequency counts NODES, not aliases; repeated phrasings cannot
 * inflate a term's frequency or produce duplicate candidates.
 *
 * BM25 uses the standard k1=1.2, b=0.75. Query words are a union (not an exact
 * phrase or an AND condition). Hints add vocabulary to the actual proposition;
 * they never replace it. There is no network, embedding model, persistent cache,
 * equivalence threshold, or cross-call "already seen" filtering.
 */
export function createPropositionCandidateSearch(
	nodes: readonly GraphNode[],
	options: PropositionCandidateSearchOptions = {},
) {
	const nodeById = new Map<string, GraphNode>();
	const indexed = nodes.map((node) => {
		nodeById.set(node.id, node);
		const exactPhrases = new Set<string>();
		const normName = normalizeExactPhrase(node.name);
		if (normName) exactPhrases.add(normName);
		const normStmt = normalizeExactPhrase(node.statement);
		if (normStmt) exactPhrases.add(normStmt);
		for (const alias of node.aliases) {
			const normAlias = normalizeExactPhrase(alias);
			if (normAlias) exactPhrases.add(normAlias);
		}
		return {
			node,
			exactPhrases,
			texts: [
				indexText(`${node.name} ${node.statement}`),
				...[...new Set(node.aliases)].filter((alias) => alias !== node.statement)
					.map((alias) => indexText(`${node.name} ${alias}`, alias)),
			],
		};
	});
	const frequency = new Map<string, number>();
	let totalLength = 0;
	let textCount = 0;
	for (const entry of indexed) {
		const nodeTerms = new Set<string>();
		for (const text of entry.texts) {
			totalLength += text.length;
			textCount++;
			for (const term of text.terms.keys()) nodeTerms.add(term);
		}
		for (const term of nodeTerms) frequency.set(term, (frequency.get(term) ?? 0) + 1);
	}
	const averageLength = totalLength / textCount || 1;

	return (
		proposition: CandidateProposition,
		hints: readonly string[] = [],
		semanticHitsOverride?: ReadonlyArray<{ nodeId: string; score: number }>,
	) => {
		const combinedQuery = [proposition.name, proposition.statement, ...proposition.aliases, ...hints].join(" ");
		const query = new Set(words(combinedQuery));
		const propExactPhrases = new Set<string>(
			[proposition.name, proposition.statement, ...proposition.aliases, ...hints]
				.map(normalizeExactPhrase)
				.filter(Boolean),
		);

		const lexicalHits: Array<{ node: GraphNode; score: number; matchedAlias?: string; exactMatch: boolean }> = [];
		const matchedAliasByNodeId = new Map<string, string>();
		const exactMatchedIds = new Set<string>();

		for (const { node, texts, exactPhrases } of indexed) {
			let bestScore = 0;
			let matchedAlias: string | undefined;
			let exactMatch = false;
			for (const p of propExactPhrases) {
				if (exactPhrases.has(p)) {
					exactMatch = true;
					break;
				}
			}
			for (const text of texts) {
				let score = 0;
				for (const term of query) {
					const tf = text.terms.get(term) ?? 0;
					if (tf === 0) continue;
					const df = frequency.get(term)!;
					const idf = Math.log(1 + (indexed.length - df + 0.5) / (df + 0.5));
					score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * text.length / averageLength));
				}
				if (score > bestScore) {
					bestScore = score;
					// An alias is useful evidence only when its own wording
					// matched, rather than just the repeated canonical name.
					matchedAlias = text.alias && words(text.alias).some((term) => query.has(term)) ? text.alias : undefined;
				}
			}
			if (exactMatch) {
				exactMatchedIds.add(node.id);
				bestScore += 25;
			}
			if (matchedAlias) matchedAliasByNodeId.set(node.id, matchedAlias);
			if (bestScore > 0) lexicalHits.push({ node, score: bestScore, matchedAlias, exactMatch });
		}
		lexicalHits.sort((a, b) => b.score - a.score || (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0));

		const ftsRaw = options.ftsSearch ? options.ftsSearch(combinedQuery, 20) : [];
		const ftsList: Array<{ id: string }> = [];
		const seenFts = new Set<string>();
		for (const h of ftsRaw) {
			if (!nodeById.has(h.nodeId) || seenFts.has(h.nodeId)) continue;
			seenFts.add(h.nodeId);
			ftsList.push({ id: h.nodeId });
		}
		const semanticRaw =
			semanticHitsOverride !== undefined
				? semanticHitsOverride
				: hints.length === 0
					? options.semanticHitsByPropId?.get(proposition.id) ?? []
					: [];
		const semanticScoreById = new Map<string, number>();
		const semanticList: Array<{ id: string }> = [];
		for (const h of semanticRaw) {
			if (!nodeById.has(h.nodeId) || !Number.isFinite(h.score)) continue;
			const prev = semanticScoreById.get(h.nodeId);
			if (prev === undefined) {
				semanticScoreById.set(h.nodeId, h.score);
				semanticList.push({ id: h.nodeId });
			} else if (h.score > prev) {
				semanticScoreById.set(h.nodeId, h.score);
			}
		}

		// Fast path: no external FTS5 or semantic signals -> preserve pure Unicode BM25 ordering directly.
		if (ftsList.length === 0 && semanticList.length === 0) {
			return lexicalHits.map(({ node, score, matchedAlias }) => ({
				node,
				score,
				matchedAlias,
				relatedTo: options.relatedByNodeId?.get(node.id),
			}));
		}

		// Stage A: Build ONE unified lexical ranking (avoiding 2-to-1 lexical double-counting against semantic).
		let unifiedLexicalList: Array<{ id: string }>;
		if (lexicalHits.length > 0 && ftsList.length > 0) {
			const lexScores = reciprocalRankFusion([lexicalHits.map((h) => ({ id: h.node.id })), ftsList], 60);
			unifiedLexicalList = [...lexScores.entries()]
				.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
				.map(([id]) => ({ id }));
		} else if (lexicalHits.length > 0) {
			unifiedLexicalList = lexicalHits.map((h) => ({ id: h.node.id }));
		} else {
			unifiedLexicalList = ftsList;
		}

		// Stage B: Fair 1-to-1 Hybrid RRF between the unified lexical list and the semantic list (k = 60).
		const lists: Array<ReadonlyArray<{ id: string }>> = [];
		if (unifiedLexicalList.length > 0) lists.push(unifiedLexicalList);
		if (semanticList.length > 0) lists.push(semanticList);

		const rrfScores = reciprocalRankFusion(lists, 60);

		// Stage C: Deterministic score tiers.
		// Tier 2 — High-confidence semantic duplicates (>= 0.80) always beat low-cosine hybrid distractors.
		for (const [id, semScore] of semanticScoreById) {
			if (semScore >= HIGH_SEMANTIC_SIMILARITY_THRESHOLD) {
				const clamped = Math.min(1, semScore);
				const bonus = 0.02 + (clamped - HIGH_SEMANTIC_SIMILARITY_THRESHOLD) * 0.25;
				rrfScores.set(id, (rrfScores.get(id) ?? 0) + bonus);
			}
		}
		// Tier 1 — Exact normalized alias/name/statement match always receives a decisive boost.
		for (const id of exactMatchedIds) {
			rrfScores.set(id, (rrfScores.get(id) ?? 0) + 1.0);
		}

		const fused: Array<{ node: GraphNode; score: number; matchedAlias?: string; relatedTo?: readonly string[] }> = [];
		for (const [id, score] of rrfScores) {
			const node = nodeById.get(id);
			if (!node) continue;
			fused.push({
				node,
				score,
				matchedAlias: matchedAliasByNodeId.get(id),
				relatedTo: options.relatedByNodeId?.get(id),
			});
		}
		return fused.sort((a, b) => b.score - a.score || (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0));
	};
}

/** Reject bad ids/offsets before returning any part of a batch. Every call is
 * stateless: repeating a request returns the same page, never a hidden miss. */
export function propositionCandidateBatch(
	search: ReturnType<typeof createPropositionCandidateSearch>,
	propositions: readonly CandidateProposition[],
	requests: readonly CandidateRequest[],
): CandidateBatch {
	// Match mergeFindings: accepted repeated ids refer to their FIRST finding.
	// Searching the last occurrence could return a verdict for another claim.
	const byId = new Map<string, CandidateProposition>();
	for (const proposition of propositions) {
		if (!byId.has(proposition.id)) byId.set(proposition.id, proposition);
	}
	const seen = new Set<string>();
	for (const request of requests) {
		if (!byId.has(request.id)) throw new Error(`Unknown proposition id "${request.id}". Use an id from the proposed findings.`);
		if (seen.has(request.id)) throw new Error(`Repeated proposition id "${request.id}". Combine its hints in one request.`);
		if (!Number.isSafeInteger(request.offset ?? 0) || (request.offset ?? 0) < 0) throw new Error("offset must be a nonnegative safe integer.");
		seen.add(request.id);
	}
	const candidates = new Map<string, CandidateBatch["candidates"][number]>();
	const matches = requests.map((request) => {
		const hits = search(byId.get(request.id)!, request.hints, request.semanticHits);
		const offset = request.offset ?? 0;
		const page = hits.slice(offset, offset + CANDIDATE_PAGE_SIZE);
		for (const { node, matchedAlias, relatedTo } of page) {
			let candidate = candidates.get(node.id);
			if (!candidate) {
				candidate = {
					id: node.id, name: node.name, statement: node.statement, matchedAliases: [],
					sessions: [...new Set(node.provenance.map((point) => point.chatId))],
					...(relatedTo && relatedTo.length > 0 ? { relatedTo: [...relatedTo] } : {}),
				};
				candidates.set(node.id, candidate);
			}
			if (matchedAlias && !candidate.matchedAliases.includes(matchedAlias)) candidate.matchedAliases.push(matchedAlias);
		}
		const hasMore = offset + page.length < hits.length;
		return {
			propositionId: request.id, candidateIds: page.map((hit) => hit.node.id), offset,
			totalCandidates: hits.length, hasMore, nextOffset: hasMore ? offset + page.length : null,
		};
	});
	return { matches, candidates: [...candidates.values()] };
}
