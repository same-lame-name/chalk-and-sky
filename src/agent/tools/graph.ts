import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";
import { getCachedDerivedGraph, graphSessionIndex, graphSessionPropositions } from "../../core/graph.ts";
import { stripSkyCitationWrapper } from "../../core/chains.ts";
import type { ChatStore, GraphStore } from "../../core/ports.ts";
import type { EnquiryPort } from "../../core/sky-enquiry.ts";
import { sourceFileLabel } from "../../core/source-label.ts";
import { createPropositionCandidateSearch, propositionCandidateBatch, type CandidateBatch, type CandidateProposition, type CandidateRequest } from "../../core/proposition-candidates.ts";

/**
 * THE PROBER'S GRAPH TOOLS (wave 7, owner-locked 2026-09-23): context
 * injection is dead — zero configuration beyond chat models. The prober
 * reads the learner's persistent knowledge map through two tools instead,
 * replacing the old injected block with on-demand eyes.
 *
 * Names + levels + dating ONLY — no statement text, no session contents
 * (owner ruling: the map's ORGANIZATION is the prober's business, its
 * prose is not). The data comes from Platform's pure core seams
 * (graphSessionIndex / graphSessionPropositions) over the same ports the
 * snapshot reads, so the prober and the learner's graph view can never
 * disagree.
 *
 * Registered on the prober ONLY when the settings gate opens
 * (graphToolsEnabled — the graph master switch AND the agent.graphTools
 * toggle); the composition root decides, the factory just receives the
 * store (absent = the gate is closed, no map tools — tests drive this).
 */

export interface SkyNodeEvidenceSummaryView {
	readonly nodeId: string;
	readonly practiceCount: number;
	readonly cleanSolves: number;
	readonly hintedSolves: number;
	readonly misses: number;
	readonly structuralMisses: number;
	readonly lastPracticedAt: string | null;
	readonly recentMisconception: string | null;
	readonly lessonCheckCount: number;
	readonly lessonChecksPassed: number;
	readonly lessonChecksMissed: number;
	readonly lastCheckedAt: string | null;
	readonly recentLessonGap: string | null;
	readonly curriculumUnits: readonly string[];
}

/** What the Sky tools close over: the stores, optional EnquiryPort, and optional mastery evidence reader. */
export interface GraphToolContext {
	chatStore: ChatStore;
	graphStore: GraphStore;
	enquiry?: EnquiryPort;
	getEvidenceSummaries?: (nodeIds: readonly string[]) => ReadonlyMap<string, SkyNodeEvidenceSummaryView>;
}

function formatEvidenceLine(
	ev: SkyNodeEvidenceSummaryView | undefined,
	evidenceEnabled = false,
): string | null {
	if (!ev) return evidenceEnabled ? "exposure only (not yet practiced cold or checked in a lesson)" : null;
	const parts: string[] = [];
	if (ev.practiceCount > 0) {
		const counts = [
			`${ev.cleanSolves} clean`,
			...(ev.hintedSolves > 0 ? [`${ev.hintedSolves} hinted`] : []),
			...(ev.misses > 0 ? [`${ev.misses} miss${ev.misses === 1 ? "" : "es"}`] : []),
		].join(", ");
		const last = ev.lastPracticedAt ? `, last ${ev.lastPracticedAt.slice(0, 10)}` : "";
		parts.push(`practiced ${ev.practiceCount}× (${counts}${last})`);
		if (ev.lessonCheckCount > 0) {
			parts.push(`lesson checks ${ev.lessonChecksPassed}/${ev.lessonCheckCount} passed`);
		}
	} else if (ev.lessonCheckCount > 0) {
		const last = ev.lastCheckedAt ? ` (last ${ev.lastCheckedAt.slice(0, 10)})` : "";
		parts.push(`not yet practiced cold · lesson checks ${ev.lessonChecksPassed}/${ev.lessonCheckCount} passed${last}`);
	} else if (evidenceEnabled) {
		parts.push("exposure only (not yet practiced cold or checked in a lesson)");
	}
	if (ev.recentMisconception) {
		parts.push(`active practice gap: "${ev.recentMisconception}"`);
	} else if (ev.recentLessonGap) {
		parts.push(`lesson gap: "${ev.recentLessonGap}"`);
	}
	if (ev.curriculumUnits.length > 0 && parts.length > 0) {
		parts.push(`steps: ${ev.curriculumUnits.join(", ")}`);
	} else if (ev.curriculumUnits.length > 0 && ev.practiceCount === 0 && ev.lessonCheckCount === 0) {
		parts.push(`steps: ${ev.curriculumUnits.join(", ")}`);
	}
	return parts.length > 0 ? parts.join(" · ") : null;
}

export interface SkyToolsOptions {
	/** Whether `sky_search` and `sky_inspect` include full proposition statements (false for Prober, true for Teacher/Practice/PluginMode). */
	includeStatements?: boolean;
}

const listPropositionsInput = Type.Object({
	session: Type.String({
		minLength: 1,
		description: "The session's id exactly as list_sessions reported it (a chat id or a notes source id)",
	}),
});

const skySearchInput = Type.Object({
	action: Type.Optional(
		Type.Enum(["search", "sessions", "session_ideas"], {
			description: "'search' (default, req: query), 'sessions' (birth-session list), or 'session_ideas' (req: sessionId).",
		}),
	),
	query: Type.Optional(
		Type.String({
			minLength: 1,
			description: "Concept, formula, or phrasing (action='search').",
		}),
	),
	sessionId: Type.Optional(
		Type.String({
			minLength: 1,
			description: "Session id from action='sessions' (action='session_ideas').",
		}),
	),
	scope: Type.Optional(
		Type.Enum(["all", "lessons", "notes"], {
			description: "Filter search (default: all).",
		}),
	),
	limit: Type.Optional(
		Type.Integer({
			minimum: 1,
			maximum: 10,
			description: "Max matches (1..10, default 6).",
		}),
	),
});

const skyInspectInput = Type.Object({
	nodeIds: Type.Array(Type.String({ minLength: 1 }), {
		minItems: 1,
		maxItems: 8,
		description: "1 to 8 Sky idea ids.",
	}),
});

/**
 * Standardized 2-tool foreground Sky surface shared by Lesson, Practice, Skip Challenge, Architect, and PluginMode.
 * Backed by revision-cached `getCachedDerivedGraph()` and the unified `EnquiryPort`.
 */
export function skyTools(
	ctx: GraphToolContext,
	options: SkyToolsOptions = {},
): Record<string, AgentTool<any>> {
	const includeStatements = options.includeStatements ?? true;
	const deps = { chatStore: ctx.chatStore, graphStore: ctx.graphStore };
	return {
		sky_search: {
			name: "sky_search",
			label: "sky_search",
			description:
				"Search or browse the learner's Sky: ranked search (default, pass query), list birth sessions (action='sessions'), or list ideas born in one session (action='session_ideas', pass sessionId)." +
				(includeStatements ? " Returns ids, sources, mastery, and statements." : " Returns ids, names, and metadata only."),
			parameters: skySearchInput,
			execute: serverExecute("sky_search", skySearchInput, async ({ action, query, sessionId, scope, limit }): Promise<string> => {
				const trimmedQuery = query?.trim() ?? "";
				const trimmedSession = sessionId?.trim() ?? "";
				const effectiveAction =
					action ?? (trimmedSession && !trimmedQuery ? "session_ideas" : "search");

				if (effectiveAction === "sessions") {
					const sessions = graphSessionIndex(deps);
					if (sessions.length === 0) return "The learner's Sky is empty — no session has contributed ideas yet.";
					const lines = sessions.map((s, i) =>
						`${i + 1}. ${s.name} (${s.kind}, ${s.propositions} idea${s.propositions === 1 ? "" : "s"}, ` +
						`born ${s.createdAt ?? "unknown date"}${s.updatedAt ? `, last active ${s.updatedAt}` : ""}) — id: ${s.id}`,
					);
					return `${sessions.length} session(s) in the learner's Sky, most recent first:\n${lines.join("\n")}`;
				}

				if (effectiveAction === "session_ideas") {
					if (!trimmedSession) {
						throw new Error("action='session_ideas' requires sessionId. Call sky_search(action='sessions') for current ids.");
					}
					const propositions = graphSessionPropositions(deps, trimmedSession);
					if (propositions.length === 0) {
						return `No ideas born in session "${trimmedSession}". Call sky_search(action='sessions') for the current ids.`;
					}
					const lines = propositions.map((p) => `- ${p.name} ([sky:${p.nodeId}])`);
					return `${propositions.length} idea(s) covered in this session:\n${lines.join("\n")}`;
				}

				if (!trimmedQuery) {
					throw new Error("action='search' requires a non-empty query (or pass action='sessions' to list Sky sessions).");
				}
				const derived = getCachedDerivedGraph(ctx.graphStore);
				const totalSkyIdeas = derived.graph.nodes.length;
				if (totalSkyIdeas === 0) {
					return "The learner's Sky is empty (0 ideas charted yet).";
				}
				const totalTag = `${totalSkyIdeas} total idea${totalSkyIdeas === 1 ? "" : "s"} in Sky`;
				const evidenceEnabled = Boolean(ctx.getEvidenceSummaries);
				const max = Math.max(1, Math.min(limit ?? 6, 10));
				const origin = scope === "lessons" ? "lesson" : scope === "notes" ? "notes" : "all";
				if (ctx.enquiry) {
					const res = await ctx.enquiry.enquire({
						query: trimmedQuery,
						targets: ["sky"],
						scope: { origin },
						limit: max,
					});
					if (res.hits.length === 0) {
						return `No matching ideas found in the learner's Sky for "${trimmedQuery}" (${totalTag}).`;
					}
					const evidenceMap = ctx.getEvidenceSummaries?.(res.hits.map((h) => h.entityId));
					const lines = res.hits.map((h, idx) => {
						const conn = typeof h.connectionCount === "number" ? `, ${h.connectionCount} connection${h.connectionCount === 1 ? "" : "s"}` : "";
						const src = h.sourceLabel ? ` · ${h.sourceLabel}` : "";
						const evLine = formatEvidenceLine(evidenceMap?.get(h.entityId), evidenceEnabled);
						const evSuffix = evLine ? `\n  mastery: ${evLine}` : "";
						const body = includeStatements && h.snippet ? `\n  ${h.snippet}` : "";
						return `${idx + 1}. ${h.title} ([sky:${h.entityId}]${src}${conn})${body}${evSuffix}`;
					});
					return `${res.hits.length} Sky match(es) (of ${totalTag}) for "${trimmedQuery}":\n${lines.join("\n")}`;
				}

				// Fallback for unit tests or contexts without EnquiryPort: local cached graph + lexical search.
				const search = createPropositionCandidateSearch(derived.graph.nodes, {
					ftsSearch: ctx.graphStore.searchNodes
						? (q, lim) => ctx.graphStore.searchNodes!(q, lim)
						: undefined,
				});
				const hits = search({ id: "_q", name: trimmedQuery, statement: trimmedQuery, aliases: [] }).slice(0, max);
				if (hits.length === 0) {
					return `No matching ideas found in the learner's Sky for "${trimmedQuery}" (${totalTag}).`;
				}
				const sourcesById = new Map(ctx.graphStore.readSources().map((s) => [s.id, sourceFileLabel(s.filePath)]));
				const evidenceMap = ctx.getEvidenceSummaries?.(hits.map(({ node }) => node.id));
				const lines = hits.map(({ node }, idx) => {
					const connCount = (derived.incoming.get(node.id)?.length ?? 0) + (derived.outgoing.get(node.id)?.length ?? 0);
					const firstChat = node.provenance[0]?.chatId;
					const srcLabel = firstChat
						? sourcesById.get(firstChat) ?? ctx.chatStore.getChatMeta?.(firstChat)?.title ?? ctx.chatStore.getChat(firstChat)?.title
						: undefined;
					const src = srcLabel ? ` · ${srcLabel}` : "";
					const evLine = formatEvidenceLine(evidenceMap?.get(node.id), evidenceEnabled);
					const evSuffix = evLine ? `\n  mastery: ${evLine}` : "";
					const body = includeStatements ? `\n  ${node.statement}` : "";
					return `${idx + 1}. ${node.name} ([sky:${node.id}]${src}, ${connCount} connection${connCount === 1 ? "" : "s"})${body}${evSuffix}`;
				});
				return `${hits.length} Sky match(es) (of ${totalTag}) for "${trimmedQuery}":\n${lines.join("\n")}`;
			}),
		},
		sky_inspect: {
			name: "sky_inspect",
			label: "sky_inspect",
			description:
				"Inspect 1-8 Sky ideas by id: aliases, premises, conclusions, provenance, mastery" +
				(includeStatements ? ", and full statements" : "") +
				". Resolves merged ids.",
			parameters: skyInspectInput,
			execute: serverExecute("sky_inspect", skyInspectInput, async ({ nodeIds }): Promise<string> => {
				const derived = getCachedDerivedGraph(ctx.graphStore);
				const sourcesById = new Map(ctx.graphStore.readSources().map((s) => [s.id, s]));
				const unwrappedIds = nodeIds.map((rawId) => stripSkyCitationWrapper(rawId) || rawId.trim());
				const canonicalList = [...new Set(unwrappedIds.map((id) => ctx.graphStore.resolveCanonicalNodeId?.(id) ?? id))];
				const evidenceMap = ctx.getEvidenceSummaries?.(canonicalList);
				const blocks: string[] = [];
				const seen = new Set<string>();
				for (const unwrappedId of unwrappedIds) {
					const canonicalId = ctx.graphStore.resolveCanonicalNodeId?.(unwrappedId) ?? unwrappedId;
					if (seen.has(canonicalId)) continue;
					seen.add(canonicalId);
					const node = derived.byId.get(canonicalId);
					if (!node) {
						blocks.push(`- ${unwrappedId}: not found in the learner's Sky.`);
						continue;
					}
					const aliasNote = canonicalId !== unwrappedId ? `, resolved from ${unwrappedId}` : "";
					const lines: string[] = [`### ${node.name} ([sky:${node.id}]${aliasNote})`];
					if (includeStatements) {
						lines.push(`statement: ${node.statement}`);
					}
					const evLine = formatEvidenceLine(evidenceMap?.get(node.id), Boolean(ctx.getEvidenceSummaries));
					if (evLine) {
						lines.push(`mastery: ${evLine}`);
					}
					if (node.aliases.length > 0) {
						lines.push(`aliases: ${node.aliases.slice(0, 6).join("; ")}`);
					}
					const incoming = derived.incoming.get(node.id) ?? [];
					if (incoming.length > 0) {
						const fmt = incoming.slice(0, 6).map((c) => {
							const pNames = c.premises.map((pid) => {
								const pName = derived.byId.get(pid)?.name;
								return pName ? `${pName} ([sky:${pid}])` : `[sky:${pid}]`;
							});
							return `[${pNames.join(", ")}] ⟹ ${node.name} ([sky:${node.id}])`;
						});
						lines.push(`builds on: ${fmt.join(" | ")}`);
					}
					const outgoing = derived.outgoing.get(node.id) ?? [];
					if (outgoing.length > 0) {
						const fmt = outgoing.slice(0, 6).map((c) => {
							const cName = derived.byId.get(c.conclusion)?.name;
							const cRef = cName ? `${cName} ([sky:${c.conclusion}])` : `[sky:${c.conclusion}]`;
							return `${node.name} ([sky:${node.id}]) ⟹ ${cRef}`;
						});
						lines.push(`leads to: ${fmt.join(" | ")}`);
					}
					const provLabels: string[] = [];
					const seenChats = new Set<string>();
					for (const pt of node.provenance) {
						if (seenChats.has(pt.chatId)) continue;
						seenChats.add(pt.chatId);
						const src = sourcesById.get(pt.chatId);
						if (src) {
							provLabels.push(`${sourceFileLabel(src.filePath)} (notes, ${src.importedAt.slice(0, 10)})`);
						} else {
							const meta = ctx.chatStore.getChatMeta?.(pt.chatId) ?? ctx.chatStore.getChat(pt.chatId);
							const chatRef = `[chat:${pt.chatId}${pt.messageId ? `#${pt.messageId}` : ""}]`;
							if (meta) provLabels.push(`${meta.title} (${meta.createdAt.slice(0, 10)}) ${chatRef}`);
							else provLabels.push(chatRef);
						}
					}
					if (provLabels.length > 0) {
						lines.push(`sources: ${provLabels.join("; ")}`);
					}
					blocks.push(lines.join("\n"));
				}
				return blocks.join("\n\n");
			}),
		},
	};
}

/** Backwards-compatible alias kept for existing callers/tests. */
export function proberGraphTools(ctx: GraphToolContext): Record<string, AgentTool<any>> {
	return skyTools(ctx, { includeStatements: false });
}

// ─── the auditor's graph tools (2026-09-27 relink) ───────────────────────────

/**
 * THE AUDITOR'S TOOLSET — the extraction auditor explores the graph to
 * place new propositions instead of receiving it injected (owner ruling
 * 2026-09-27: a full-graph dump bloats context as the graph grows; the
 * auditor looks up identity candidates itself). Auditor-specific
 * versions, deliberately different from the prober's:
 *
 *   find_candidates   batched, ranked lexical lookup using the proposed
 *                     findings themselves; five candidates per finding,
 *                     explicit pagination, full statements and matched
 *                     aliases, deduplicated within the returned batch.
 *   list_sessions     the birth-session index, no timestamps.
 *   list_propositions full proposition text (optional exploration fallback).
 *
 * No timestamps anywhere: identity work needs content, not chronology.
 * Read-only, pure core seams, same ports the snapshot reads.
 */

export interface AuditorCandidateBatch {
	matches: Array<{ propositionId: string; candidateIds: string[]; nextCursor: string | null }>;
	candidates: CandidateBatch["candidates"];
}

interface CandidateLookup {
	id: string;
	hints?: readonly string[];
	cursor?: string;
}

/** Prepare the first page in code, and keep all continuations bound to this
 * audit's immutable queries. A new search cannot accidentally inherit an old
 * offset. Tokens are opaque, per-audit and stable when a request is repeated;
 * none of this suppresses previously returned records. */
export function prepareAuditorReview(
	ctx: GraphToolContext,
	propositions: readonly CandidateProposition[] = [],
	options: {
		semanticHitsByPropId?: ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>>;
		/** Optional live semantic lookup used when the Auditor calls `find_candidates` with `hints`. */
		semanticHintSearch?: (
			queries: ReadonlyArray<CandidateProposition>,
			signal?: AbortSignal,
		) => Promise<ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>> | null>;
	} = {},
): {
	initialCandidates: AuditorCandidateBatch;
	tools: Record<string, AgentTool<any>>;
} {
	const deps = { chatStore: ctx.chatStore, graphStore: ctx.graphStore };
	const propById = new Map<string, CandidateProposition>();
	for (const p of propositions) {
		if (!propById.has(p.id)) propById.set(p.id, p);
	}
	const findInput = Type.Object({
		propositions: Type.Array(Type.Object({
			id: Type.String({ minLength: 1, description: "An id from the proposed findings. Its name, statement and aliases are searched automatically." }),
			hints: Type.Optional(Type.Array(Type.String({ minLength: 1 }), {
				description: "Optional alternative words or phrases to add to the search. Plain text, not glob patterns.",
			})),
			cursor: Type.Optional(Type.String({ minLength: 1, description: "Continue a previous query with its nextCursor. Do not supply hints with a cursor; its query is already fixed. Omit cursor to start a new search at its first page." })),
		}, { additionalProperties: false }), { minItems: 1, description: "Look up only findings needing a specific additional search. Include each id once." }),
	}, { additionalProperties: false });
	const auditorSkySearchInput = Type.Object(
		{
			query: Type.String({
				minLength: 1,
				description: "Clean conceptual phrasing, textbook term, or formula to search.",
			}),
			limit: Type.Optional(
				Type.Integer({
					minimum: 1,
					maximum: 8,
					description: "Max matches (1..8, default 5).",
				}),
			),
		},
		{ additionalProperties: false },
	);
	let search: ReturnType<typeof createPropositionCandidateSearch> | undefined;
	const continuations = new Map<string, CandidateRequest>();
	const tokens = new Map<string, string>();
	function relatedLabelsForNode(
		derived: ReturnType<typeof getCachedDerivedGraph>,
		nodeId: string,
	): string[] {
		const labels = new Set<string>();
		for (const c of derived.incoming.get(nodeId) ?? []) {
			for (const p of c.premises) {
				const nb = derived.byId.get(p);
				if (nb && nb.id !== nodeId) labels.add(nb.name);
			}
		}
		for (const c of derived.outgoing.get(nodeId) ?? []) {
			const nb = derived.byId.get(c.conclusion);
			if (nb && nb.id !== nodeId) labels.add(nb.name);
		}
		return [...labels];
	}
	function getSearch(): ReturnType<typeof createPropositionCandidateSearch> {
		if (!search) {
			const derived = getCachedDerivedGraph(deps.graphStore);
			const relatedByNodeId = new Map<string, string[]>();
			for (const node of derived.graph.nodes) {
				const labels = relatedLabelsForNode(derived, node.id);
				if (labels.length > 0) relatedByNodeId.set(node.id, labels);
			}
			search = createPropositionCandidateSearch(derived.graph.nodes, {
				ftsSearch: deps.graphStore.searchNodes
					? (q, limit) => deps.graphStore.searchNodes!(q, limit)
					: undefined,
				semanticHitsByPropId: options.semanticHitsByPropId,
				relatedByNodeId,
			});
		}
		return search;
	}
	function lookup(
		requests: readonly CandidateLookup[],
		hintSemanticHits?: ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>>,
	): AuditorCandidateBatch {
		const queries = requests.map((request): CandidateRequest => {
			if (request.cursor === undefined) {
				const sem = hintSemanticHits?.get(request.id);
				return {
					id: request.id,
					hints: request.hints ? [...request.hints] : undefined,
					...(sem ? { semanticHits: sem } : {}),
				};
			}
			if (request.hints !== undefined) throw new Error("A continuation already fixes its query. Omit hints, or omit cursor to start a fresh lookup.");
			const query = continuations.get(request.cursor);
			if (!query || query.id !== request.id) throw new Error("Unknown cursor for this finding and audit. Start a fresh lookup without cursor.");
			return query;
		});
		const batch = propositionCandidateBatch(getSearch(), propositions, queries);
		return {
			matches: batch.matches.map((match, index) => {
				let nextCursor: string | null = null;
				if (match.nextOffset !== null) {
					const query = { ...queries[index]!, offset: match.nextOffset };
					const hasSem = Boolean(query.semanticHits && query.semanticHits.length > 0);
					const key = JSON.stringify([query.id, query.hints ?? [], query.offset, hasSem]);
					nextCursor = tokens.get(key) ?? randomUUID();
					tokens.set(key, nextCursor);
					continuations.set(nextCursor, query);
				}
				return { propositionId: match.propositionId, candidateIds: match.candidateIds, nextCursor };
			}),
			candidates: batch.candidates,
		};
	}
	const initialCandidates = lookup([...new Set(propositions.map((proposition) => proposition.id))].map((id) => ({ id })));
	const tools: Record<string, AgentTool<any>> = {
		find_candidates: {
			name: "find_candidates",
			label: "find_candidates",
			description:
				"Find existing proposition candidates for a batch of proposed ids, using their full text and optional hints. " +
				"Ranks lexical and semantic similarity across names, statements, aliases, and hints — not exact phrases or glob patterns. " +
				"The first page is already in your input. A new search returns five ranked candidates; nextCursor continues that exact query. " +
				"Each candidate's full statement and relevant matched aliases appear once in candidates; matches lists its ids per finding. " +
				"An unmatched finding can remain new; a continuation is an option, not a requirement to keep searching. " +
				"There is no cross-call suppression: repeating a request returns its full page again.",
			parameters: findInput,
			execute: serverExecute("find_candidates", findInput, async (input, execCtx) => {
				const signal = execCtx.signal;
				let hintSemanticHits: ReadonlyMap<string, ReadonlyArray<{ nodeId: string; score: number }>> | undefined;
				if (options.semanticHintSearch) {
					const hintedProps: CandidateProposition[] = [];
					const seenHintIds = new Set<string>();
					for (const req of input.propositions) {
						if (req.cursor !== undefined || !req.hints || req.hints.length === 0 || seenHintIds.has(req.id)) continue;
						const base = propById.get(req.id);
						if (!base) continue;
						seenHintIds.add(req.id);
						hintedProps.push({
							id: base.id,
							name: base.name,
							statement: base.statement,
							aliases: [...base.aliases, ...req.hints],
						});
					}
					if (hintedProps.length > 0) {
						try {
							const res = await options.semanticHintSearch(hintedProps, signal);
							if (res && res.size > 0) hintSemanticHits = res;
						} catch (err) {
							if (signal?.aborted) throw err;
							console.warn(
								"[auditor] semantic hint lookup degraded to lexical FTS5:",
								err instanceof Error ? err.message : String(err),
							);
						}
					}
				}
				return lookup(input.propositions, hintSemanticHits);
			}),
		},
		sky_search: {
			name: "sky_search",
			label: "sky_search",
			description:
				"Run a free-form hybrid (lexical + semantic) search across the learner's Sky using a clean conceptual query " +
				"independent of a finding's original wording. Use sparingly when find_candidates returned nothing promising " +
				"for an idea you suspect may exist under different terminology. Returns up to 8 existing node IDs with full statements.",
			parameters: auditorSkySearchInput,
			execute: serverExecute("sky_search", auditorSkySearchInput, async ({ query, limit }, execCtx): Promise<string> => {
				const max = Math.max(1, Math.min(limit ?? 5, 8));
				const derived = getCachedDerivedGraph(deps.graphStore);
				if (derived.graph.nodes.length === 0) {
					return "The learner's Sky is empty — no existing records to match.";
				}
				const formatNode = (node: NonNullable<ReturnType<typeof derived.byId.get>>): string => {
					const lines = [`- ${node.id} :: ${node.name}`, `  statement: ${node.statement}`];
					if (node.aliases.length > 0) {
						lines.push(`  aliases: ${node.aliases.slice(0, 6).join("; ")}`);
					}
					const related = relatedLabelsForNode(derived, node.id);
					if (related.length > 0) {
						lines.push(`  relatedTo: ${related.slice(0, 8).join("; ")}`);
					}
					return lines.join("\n");
				};

				const matched: Array<NonNullable<ReturnType<typeof derived.byId.get>>> = [];
				const seen = new Set<string>();
				let usedEnquiry = false;

				if (ctx.enquiry) {
					try {
						const res = await ctx.enquiry.enquire(
							{ query, targets: ["sky"], limit: max },
							{ signal: execCtx.signal },
						);
						usedEnquiry = true;
						for (const hit of res.hits) {
							const canonicalId = deps.graphStore.resolveCanonicalNodeId?.(hit.entityId) ?? hit.entityId;
							if (seen.has(canonicalId)) continue;
							const node = derived.byId.get(canonicalId);
							if (!node) continue;
							seen.add(canonicalId);
							matched.push(node);
							if (matched.length >= max) break;
						}
					} catch (err) {
						if (execCtx.signal?.aborted) throw err;
						console.warn(
							"[auditor] sky_search degraded to local lexical lookup:",
							err instanceof Error ? err.message : String(err),
						);
					}
				}

				if (!usedEnquiry) {
					const localHits = getSearch()({ id: "_q", name: query, statement: query, aliases: [] }).slice(0, max);
					for (const hit of localHits) {
						if (seen.has(hit.node.id)) continue;
						seen.add(hit.node.id);
						matched.push(hit.node);
					}
				}

				if (matched.length === 0) {
					return `No matching existing records found for "${query}".`;
				}
				return `${matched.length} existing record(s) for "${query}":\n${matched.map(formatNode).join("\n")}`;
			}),
		},
		list_sessions: {
			name: "list_sessions",
			label: "list_sessions",
			description:
				"List the Sky's birth sessions — every chat or imported-notes file that ever contributed an idea. " +
				"Each line: name, kind, idea count, id. Use the id with list_propositions to see what a session covered.",
			parameters: Type.Object({}),
			execute: serverExecute("list_sessions", Type.Object({}), async (): Promise<string> => {
				const sessions = graphSessionIndex(deps);
				if (sessions.length === 0) return "The learner's Sky is empty — no session has contributed ideas yet.";
				const lines = sessions.map((s, i) => `${i + 1}. ${s.name} (${s.kind}, ${s.propositions} proposition${s.propositions === 1 ? "" : "s"}) — id: ${s.id}`);
				return `${sessions.length} session(s):\n${lines.join("\n")}`;
			}),
		},
		list_propositions: {
			name: "list_propositions",
			label: "list_propositions",
			description:
				"List the propositions BORN in one session, with FULL statement text — the content-level view for identity work " +
				"(deciding whether a new proposition is really one of these).",
			parameters: listPropositionsInput,
			execute: serverExecute("list_propositions", listPropositionsInput, async ({ session }): Promise<string> => {
				const propositions = graphSessionPropositions(deps, session);
				if (propositions.length === 0) return `No propositions born in session "${session}". Call list_sessions for the current ids.`;
				const nodes = getCachedDerivedGraph(deps.graphStore).byId;
				const lines = propositions.map((p) => {
					const node = nodes.get(p.nodeId);
					return `- ${p.nodeId} :: ${p.name}\n  statement: ${node?.statement ?? "(unknown)"}`;
				});
				return `${propositions.length} proposition(s) born in this session:\n${lines.join("\n")}`;
			}),
		},
	};
	return { initialCandidates, tools };
}
