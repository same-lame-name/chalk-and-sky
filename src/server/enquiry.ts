/**
 * Unified Scoped Enquiry Service (`GET /api/enquiry` + agent `skyTools` port).
 *
 * Enforces every WS-4.2 invariant:
 *  1. Fail-fast batched scope validation BEFORE any embedding call (`chatIds`
 *     <= 50, `folderIds` <= 50 -> 400; unknown IDs -> 404).
 *  2. Parallel SQLite FTS5 (`bm25 ASC`, separate scoped/unscoped prepared SQL)
 *     and optional scoped cosine scan via `Promise.all()`, degrading cleanly to
 *     FTS5 BM25 on transient embedding errors.
 *  3. Parent aggregation (`MAX(score)` per `target + entityId`) + deterministic
 *     global sort `(score DESC, entityId ASC)` BEFORE slicing to `limit`.
 *  4. `compactReferenceMarkers()` on all returned snippets.
 *  5. Strict read purity (never bumps `chats.updated_at`).
 */

import type { ChatSummary, NotesSource } from "../core/contracts.ts";
import { reciprocalRankFusion } from "../core/embeddings.ts";
import { getCachedDerivedGraph } from "../core/graph.ts";
import { partitionSkyOrigins } from "../core/sky-provenance.ts";
import { formatSearchSnippet } from "../core/remark-citations.ts";
import {
	ENQUIRY_TARGETS,
	type EnquiryHit,
	type EnquiryPort,
	type EnquiryRequest,
	type EnquiryResponse,
	type EnquiryTarget,
} from "../core/sky-enquiry.ts";
import { sourceFileLabel } from "../core/source-label.ts";
import { searchCurriculaFts, type CurriculumFtsHit } from "../store/curricula-fts.ts";
import {
	getCorpusChunkBySourceAndIndex,
	getCorpusSourceNavTargets,
	listScopedCorpusSourceIds,
	searchCorpusChunksFts,
	type CorpusChunkSearchHit,
} from "../store/corpus-chunks.ts";
import { vectorStore } from "../store/vectors.ts";
import { embeddingService } from "./embeddings.ts";
import {
	EnquiryValidationError,
	MAX_SCOPE_IDS,
	selectBalancedMultiTargetHits,
	validateScopeSync,
} from "./enquiry-helpers.ts";
import { searchLiveCanonicalSkyVectors } from "./graph.ts";
import { stores } from "./stores.ts";

export { EnquiryValidationError, MAX_SCOPE_IDS };
export const DEFAULT_ENQUIRY_LIMIT = 10;
export const MAX_ENQUIRY_LIMIT = 30;
const DEFAULT_SEMANTIC_TIMEOUT_MS = 800;

function buildSkyOriginFilter(
	origin: "all" | "lesson" | "notes",
	sourcesById: ReadonlyMap<string, NotesSource>,
): Set<string> | null {
	if (origin === "all") return null;
	const derived = getCachedDerivedGraph(stores.graphStore);
	const sessions: Record<string, string> = {};
	const fileSources: Record<string, string> = {};
	const nodeSessions: Record<string, string[]> = {};
	for (const [id, src] of sourcesById) {
		fileSources[id] = src.filePath;
	}
	for (const node of derived.graph.nodes) {
		const ids = [...new Set(node.provenance.map((p) => p.chatId))];
		nodeSessions[node.id] = ids;
		for (const cid of ids) {
			if (!fileSources[cid] && !sessions[cid]) sessions[cid] = cid;
		}
	}
	const parts = partitionSkyOrigins(derived.graph.nodes, sessions, fileSources, nodeSessions);
	return origin === "lesson" ? parts.lessonIds : parts.notesOnlyIds;
}

function skySourceLabel(
	nodeId: string,
	sourcesById: ReadonlyMap<string, NotesSource>,
	getCachedChatMeta: (chatId: string) => ChatSummary | null,
): string | undefined {
	const derived = getCachedDerivedGraph(stores.graphStore);
	const node = derived.byId.get(nodeId);
	if (!node || node.provenance.length === 0) return undefined;
	const firstChatId = node.provenance[0]!.chatId;
	const src = sourcesById.get(firstChatId);
	if (src) return sourceFileLabel(src.filePath);
	const meta = getCachedChatMeta(firstChatId);
	return meta?.title ?? undefined;
}

export interface EnquiryServiceDeps {
	embedQuery?: typeof embeddingService.embedQuery;
	/** Interactive semantic budget in ms before degrading cleanly to local FTS5 (default 2,000ms). */
	semanticTimeoutMs?: number;
}

export function createEnquiryService(deps: EnquiryServiceDeps = {}): EnquiryPort {
	const embedQueryFn = deps.embedQuery ?? ((q, opts) => embeddingService.embedQuery(q, opts));
	const semanticBudgetMs = Math.max(50, deps.semanticTimeoutMs ?? DEFAULT_SEMANTIC_TIMEOUT_MS);

	return {
		async enquire(request: EnquiryRequest, options: { signal?: AbortSignal } = {}): Promise<EnquiryResponse> {
			const query = (request.query ?? "").trim();
			const targets = request.targets.filter((t): t is EnquiryTarget =>
				(ENQUIRY_TARGETS as readonly string[]).includes(t),
			);
			if (targets.length === 0) {
				throw new EnquiryValidationError(
					400,
					"invalid_targets",
					`At least one valid target (${ENQUIRY_TARGETS.join(", ")}) is required.`,
				);
			}
			const limit = Math.max(1, Math.min(Math.floor(request.limit ?? DEFAULT_ENQUIRY_LIMIT), MAX_ENQUIRY_LIMIT));

			// 1. Fail-fast batched scope validation BEFORE any embedding call!
			const validated = validateScopeSync(request.scope);
			if (!query) {
				return { query: "", hits: [], semanticUsed: false };
			}

			const wantSky = targets.includes("sky");
			const wantCurriculum = targets.includes("curriculum");
			const wantMaterial = targets.includes("material");
			const wantChat = targets.includes("chat");
			const wantSide = targets.includes("side_note");
			const perSourceLimit = Math.min(limit * 3, 60);

			// Combine chatIds, folderIds, and curriculumId (intersection when multiple supplied) for chat & side_note queries.
			const chatConstraintSets: Array<ReadonlySet<string>> = [];
			if (validated.folderChatIds !== null) chatConstraintSets.push(validated.folderChatIds);
			if (validated.curriculumChatIds !== null) chatConstraintSets.push(validated.curriculumChatIds);
			if (validated.chatIds.length > 0) chatConstraintSets.push(new Set(validated.chatIds));

			let scopedChats: string[] | undefined;
			let chatScopeEmpty = false;
			if (chatConstraintSets.length > 0) {
				let intersection = [...chatConstraintSets[0]!];
				for (let i = 1; i < chatConstraintSets.length; i++) {
					const nextSet = chatConstraintSets[i]!;
					intersection = intersection.filter((id) => nextSet.has(id));
				}
				if (intersection.length === 0) {
					chatScopeEmpty = true;
				} else {
					scopedChats = intersection;
				}
			}

			const scopedChatSet = validated.chatIds.length > 0 ? new Set(validated.chatIds) : null;
			const failedTargets = new Set<EnquiryTarget>();
			const safeTargetSync = <T>(target: EnquiryTarget, fallback: T, fn: () => T): T => {
				try {
					return fn();
				} catch (err) {
					failedTargets.add(target);
					console.warn(
						`[enquiry] target "${target}" failed; serving remaining targets:`,
						err instanceof Error ? err.message : String(err),
					);
					return fallback;
				}
			};

			// Hoist readSources() and chatMeta lookups once per enquiry call (eliminates N+1 DB reads).
			const sourcesById = new Map<string, NotesSource>();
			if (wantSky) {
				safeTargetSync("sky", undefined, () => {
					for (const src of stores.graphStore.readSources()) {
						sourcesById.set(src.id, src);
					}
				});
			}
			const chatMetaById = new Map<string, ChatSummary | null>();
			const getCachedChatMeta = (chatId: string): ChatSummary | null => {
				if (chatMetaById.has(chatId)) return chatMetaById.get(chatId)!;
				const meta = stores.chatStore.getChatMeta?.(chatId) ?? null;
				chatMetaById.set(chatId, meta);
				return meta;
			};

			const originSet = wantSky
				? safeTargetSync("sky", null, () => buildSkyOriginFilter(validated.origin, sourcesById))
				: null;
			const hasSkyScopeFilter = Boolean(
				validated.folderVisibleNodeIds || validated.curriculumSkyNodeIds || originSet || scopedChatSet,
			);
			const skyCandidateLimit = hasSkyScopeFilter ? Math.min(limit * 8, 240) : perSourceLimit;

			const scopedMaterialSourceIds =
				wantMaterial && (validated.curriculumId !== null || scopedChats !== undefined || chatScopeEmpty)
					? safeTargetSync("material", [] as string[], () =>
							listScopedCorpusSourceIds({
								curriculumId: validated.curriculumId,
								chatIds: chatScopeEmpty ? [] : scopedChats,
							}),
						)
					: undefined;
			const materialScopeEmpty = wantMaterial && scopedMaterialSourceIds !== undefined && scopedMaterialSourceIds.length === 0;

			// 2. Parallel lexical FTS5 + optional query embedding
			let semanticUsed = false;
			let degraded = false;

			const [lexicalSky, lexicalCurriculum, lexicalMaterial, lexicalChat, lexicalSide, queryEmbedding] = await Promise.all([
				Promise.resolve().then(() => {
					if (!wantSky || failedTargets.has("sky")) {
						return [] as Array<{ nodeId: string; name: string; statement: string; rank?: number }>;
					}
					return safeTargetSync("sky", [], () => {
						const raw = stores.graphStore.searchNodes?.(query, skyCandidateLimit) ?? [];
						const derived = getCachedDerivedGraph(stores.graphStore);
						return raw
							.filter((h) => {
								if (validated.folderVisibleNodeIds && !validated.folderVisibleNodeIds.has(h.nodeId)) return false;
								if (validated.curriculumSkyNodeIds && !validated.curriculumSkyNodeIds.has(h.nodeId)) return false;
								if (originSet && !originSet.has(h.nodeId)) return false;
								if (scopedChatSet) {
									const node = derived.byId.get(h.nodeId);
									if (!node || !node.provenance.some((p) => scopedChatSet.has(p.chatId))) return false;
								}
								return true;
							})
							.slice(0, perSourceLimit);
					});
				}),
				Promise.resolve().then(() => {
					if (!wantCurriculum) return [] as CurriculumFtsHit[];
					return safeTargetSync("curriculum", [] as CurriculumFtsHit[], () =>
						searchCurriculaFts(query, { curriculumId: validated.curriculumId, limit: perSourceLimit }),
					);
				}),
				Promise.resolve().then(() => {
					if (!wantMaterial || materialScopeEmpty || failedTargets.has("material")) {
						return [] as CorpusChunkSearchHit[];
					}
					return safeTargetSync("material", [] as CorpusChunkSearchHit[], () =>
						searchCorpusChunksFts(query, { sourceIds: scopedMaterialSourceIds, limit: perSourceLimit }),
					);
				}),
				Promise.resolve().then(() => {
					if (!wantChat || chatScopeEmpty) return [];
					return safeTargetSync("chat", [], () =>
						stores.chatStore.searchAllMessages?.(query, { chatIds: scopedChats, limit: perSourceLimit }) ?? [],
					);
				}),
				Promise.resolve().then(() => {
					if (!wantSide || chatScopeEmpty) return [];
					return safeTargetSync("side_note", [], () =>
						stores.chatStore.searchSideMessages?.(query, { chatIds: scopedChats, limit: perSourceLimit }) ?? [],
					);
				}),
				(async () => {
					if (request.useSemantic === false) return null;
					// Skip paid/network query embedding completely if no requested target has indexed vectors.
					// `hasVectorsForEntityType` is an O(1) indexed SQLite probe (returns false in <0.1ms when empty).
					const hasIndexedTargetVectors =
						(wantSky && vectorStore.hasVectorsForEntityType("sky_node")) ||
						(wantCurriculum && vectorStore.hasVectorsForEntityType("curriculum_unit")) ||
						(wantMaterial && !materialScopeEmpty && vectorStore.hasVectorsForEntityType("corpus_chunk"));
					if (!hasIndexedTargetVectors) return null;
					// Let embedQuery's own timeout fire first at `semanticBudgetMs` (so it can
					// trip its per-model cooldown cleanly), while keeping an outer safety guard
					// slightly beyond it in case a custom embedder ignores `timeoutMs`.
					const outerGuardMs = semanticBudgetMs + 100;
					const guardController = new AbortController();
					const onCallerAbort = () => guardController.abort(options.signal?.reason);
					options.signal?.addEventListener("abort", onCallerAbort, { once: true });
					let guardTimedOut = false;
					let guardTimer: ReturnType<typeof setTimeout> | undefined;
					const guardPromise = new Promise<null>((resolve) => {
						guardTimer = setTimeout(() => {
							guardTimedOut = true;
							guardController.abort(new Error(`Semantic query timed out after ${semanticBudgetMs}ms`));
							resolve(null);
						}, outerGuardMs);
						guardTimer.unref?.();
					});
					try {
						const embedPromise = embedQueryFn(query, {
							signal: guardController.signal,
							timeoutMs: semanticBudgetMs,
							bypassCooldown: request.bypassSemanticCooldown,
						});
						embedPromise.catch(() => {});
						const embedded = await Promise.race([embedPromise, guardPromise]);
						if (guardTimedOut) {
							degraded = true;
							console.warn(
								`[enquiry] semantic embedding timed out after ${semanticBudgetMs}ms; serving local FTS5 results.`,
							);
							return null;
						}
						if (embedded) semanticUsed = true;
						return embedded;
					} catch (err) {
						if (options.signal?.aborted) throw err;
						degraded = true;
						const code = (err as { code?: unknown } | null)?.code;
						if (code !== "embedding_cooldown") {
							console.warn(
								"[enquiry] semantic embedding degraded to FTS5 BM25:",
								err instanceof Error ? err.message : String(err),
							);
						}
						return null;
					} finally {
						if (guardTimer !== undefined) clearTimeout(guardTimer);
						options.signal?.removeEventListener("abort", onCallerAbort);
					}
				})(),
			]);

			const parentBest = new Map<string, EnquiryHit>();
			const upsertBest = (hit: EnquiryHit) => {
				const key = `${hit.target}:${hit.entityId}`;
				const existing = parentBest.get(key);
				if (!existing || hit.score > existing.score) {
					parentBest.set(key, hit);
				}
			};

			// 3. Fuse Sky hits (lexical FTS5 + optional semantic cosine via RRF k=60)
			if (wantSky && !failedTargets.has("sky")) {
				safeTargetSync("sky", undefined, () => {
					const derived = getCachedDerivedGraph(stores.graphStore);
					const semanticSky = queryEmbedding
						? searchLiveCanonicalSkyVectors(queryEmbedding.modelId, queryEmbedding.dims, queryEmbedding.vector, {
								minScore: 0.35,
								limit: perSourceLimit,
								overFetchLimit: skyCandidateLimit,
								filter: (canonicalId, node) => {
									if (validated.folderVisibleNodeIds && !validated.folderVisibleNodeIds.has(canonicalId)) return false;
									if (validated.curriculumSkyNodeIds && !validated.curriculumSkyNodeIds.has(canonicalId)) return false;
									if (originSet && !originSet.has(canonicalId)) return false;
									if (scopedChatSet && !node.provenance.some((p) => scopedChatSet.has(p.chatId))) return false;
									return true;
								},
							})
						: [];

					const lexSet = new Set(lexicalSky.map((h) => h.nodeId));
					const semSet = new Set(semanticSky.map((h) => h.nodeId));
					const lists: Array<ReadonlyArray<{ id: string }>> = [];
					if (lexicalSky.length > 0) lists.push(lexicalSky.map((h) => ({ id: h.nodeId })));
					if (semanticSky.length > 0) lists.push(semanticSky.map((h) => ({ id: h.nodeId })));
					const rrf = reciprocalRankFusion(lists, 60);

					for (const [nodeId, score] of rrf) {
						const node = derived.byId.get(nodeId);
						if (!node) continue;
						const inLex = lexSet.has(nodeId);
						const inSem = semSet.has(nodeId);
						const connectionCount =
							(derived.incoming.get(nodeId)?.length ?? 0) + (derived.outgoing.get(nodeId)?.length ?? 0);
						upsertBest({
							target: "sky",
							entityId: node.id,
							title: node.name,
							snippet: formatSearchSnippet(node.statement),
							href: `/knowledge?focus=${encodeURIComponent(node.id)}`,
							score,
							matchKind: inLex && inSem ? "hybrid" : inSem ? "semantic" : "lexical",
							sourceLabel: skySourceLabel(node.id, sourcesById, getCachedChatMeta),
							connectionCount,
						});
					}
				});
			}

			// 3b. Fuse Curriculum & Step hits (Porter FTS5 + curriculum_unit semantic RRF k=60)
			if (wantCurriculum && !failedTargets.has("curriculum")) {
				safeTargetSync("curriculum", undefined, () => {
					const lexByKey = new Map<string, CurriculumFtsHit>(
						lexicalCurriculum.map((c) => [c.id, c]),
					);
					const semanticUnits = queryEmbedding
						? vectorStore.searchVectors(
								"curriculum_unit",
								queryEmbedding.modelId,
								queryEmbedding.dims,
								queryEmbedding.vector,
								{
									...(validated.curriculumId ? { scopeIds: [validated.curriculumId] } : {}),
									minScore: 0.35,
									limit: perSourceLimit,
								},
							)
						: [];

					const semUnitKeys = new Set<string>();
					const semList: Array<{ id: string }> = [];
					const semScopeByUnitId = new Map<string, string>();
					for (const h of semanticUnits) {
						const key = `unit:${h.entityId}`;
						if (!semUnitKeys.has(key)) {
							semUnitKeys.add(key);
							semList.push({ id: key });
						}
						if (h.scopeId && !semScopeByUnitId.has(h.entityId)) {
							semScopeByUnitId.set(h.entityId, h.scopeId);
						}
					}

					const lists: Array<ReadonlyArray<{ id: string }>> = [];
					if (lexicalCurriculum.length > 0) lists.push(lexicalCurriculum.map((c) => ({ id: c.id })));
					if (semList.length > 0) lists.push(semList);
					const rrf = reciprocalRankFusion(lists, 60);

					const snapCache = new Map<string, ReturnType<typeof stores.curriculumStore.getCurriculumSnapshot>>();
					const getCachedSnap = (cid: string) => {
						if (!snapCache.has(cid)) snapCache.set(cid, stores.curriculumStore.getCurriculumSnapshot(cid));
						return snapCache.get(cid) ?? null;
					};

					for (const [key, score] of rrf) {
						const lex = lexByKey.get(key);
						const inLex = Boolean(lex);
						const inSem = semUnitKeys.has(key);
						if (lex && lex.kind === "curriculum") {
							upsertBest({
								target: "curriculum",
								entityId: lex.curriculumId,
								title: lex.title,
								snippet: formatSearchSnippet(lex.snippet),
								href: `/curricula/${encodeURIComponent(lex.curriculumId)}`,
								score,
								matchKind: "lexical",
							});
							continue;
						}
						const unitId = key.startsWith("unit:") ? key.slice(5) : key;
						const curriculumId = lex?.curriculumId ?? semScopeByUnitId.get(unitId);
						if (!curriculumId) continue;
						const snap = getCachedSnap(curriculumId);
						const unit = snap?.units.find((u) => u.id === unitId);
						if (!snap || !unit) continue;
						upsertBest({
							target: "curriculum",
							entityId: unit.id,
							title: unit.title,
							snippet: formatSearchSnippet(
								unit.summary || unit.objectives.map((o) => o.text).join("; ") || snap.curriculum.title,
							),
							href: `/curricula/${encodeURIComponent(snap.curriculum.id)}?unit=${encodeURIComponent(unit.id)}`,
							score,
							matchKind: inLex && inSem ? "hybrid" : inSem ? "semantic" : "lexical",
							sourceLabel: snap.curriculum.title,
						});
					}
				});
			}

			// 3c. Fuse Attached Material hits (corpus_chunks_fts + corpus_chunk vectors, parent = corpusSourceId)
			if (wantMaterial && !materialScopeEmpty && !failedTargets.has("material")) {
				safeTargetSync("material", undefined, () => {
					const lexByChunk = new Map<string, CorpusChunkSearchHit>(
						lexicalMaterial.map((h) => [h.chunkId, h]),
					);
					const semanticChunks =
						queryEmbedding && vectorStore.hasVectorsForEntityType("corpus_chunk")
							? vectorStore.searchVectors(
									"corpus_chunk",
									queryEmbedding.modelId,
									queryEmbedding.dims,
									queryEmbedding.vector,
									{
										...(scopedMaterialSourceIds ? { scopeIds: scopedMaterialSourceIds } : {}),
										minScore: 0.35,
										limit: perSourceLimit,
									},
								)
							: [];

					const semChunkSet = new Set<string>();
					const semList: Array<{ id: string }> = [];
					for (const h of semanticChunks) {
						const chunkId = `${h.entityId}#c${h.chunkIndex}`;
						if (!semChunkSet.has(chunkId)) {
							semChunkSet.add(chunkId);
							semList.push({ id: chunkId });
						}
					}

					const lists: Array<ReadonlyArray<{ id: string }>> = [];
					if (lexicalMaterial.length > 0) lists.push(lexicalMaterial.map((h) => ({ id: h.chunkId })));
					if (semList.length > 0) lists.push(semList);
					const rrf = reciprocalRankFusion(lists, 60);

					// Hydrate matching chunks and resolve nav targets in one batched SQL call.
					const resolvedChunks: Array<{
						corpusSourceId: string;
						sourceTitle: string;
						chunkIndex: number;
						sectionPath: readonly string[];
						pageStart: number | null;
						snippet: string;
						score: number;
						matchKind: "lexical" | "semantic" | "hybrid";
					}> = [];
					const seenSourceIds = new Set<string>();

					for (const [chunkId, score] of rrf) {
						const lex = lexByChunk.get(chunkId);
						const inLex = Boolean(lex);
						const inSem = semChunkSet.has(chunkId);
						if (lex) {
							if (seenSourceIds.has(lex.corpusSourceId)) continue;
							seenSourceIds.add(lex.corpusSourceId);
							resolvedChunks.push({
								corpusSourceId: lex.corpusSourceId,
								sourceTitle: lex.sourceTitle,
								chunkIndex: lex.chunkIndex,
								sectionPath: lex.sectionPath,
								pageStart: lex.pageStart,
								snippet: lex.snippet,
								score,
								matchKind: inLex && inSem ? "hybrid" : "lexical",
							});
						} else {
							const sep = chunkId.lastIndexOf("#c");
							if (sep <= 0) continue;
							const srcId = chunkId.slice(0, sep);
							if (seenSourceIds.has(srcId)) continue;
							const cIdx = Number(chunkId.slice(sep + 2));
							if (!Number.isInteger(cIdx)) continue;
							const rec = getCorpusChunkBySourceAndIndex(srcId, cIdx);
							if (!rec) continue;
							seenSourceIds.add(srcId);
							resolvedChunks.push({
								corpusSourceId: rec.corpusSourceId,
								sourceTitle: rec.sourceTitle,
								chunkIndex: rec.chunkIndex,
								sectionPath: rec.sectionPath,
								pageStart: rec.pageStart,
								snippet: rec.text.slice(0, 260),
								score,
								matchKind: "semantic",
							});
						}
					}

					const navTargets = getCorpusSourceNavTargets([...seenSourceIds]);
					for (const item of resolvedChunks) {
						const nav = navTargets.get(item.corpusSourceId);
						const locationBits: string[] = [];
						if (item.pageStart) locationBits.push(`p. ${item.pageStart}`);
						if (item.sectionPath.length > 0) locationBits.push(item.sectionPath.slice(0, 2).join(" › "));
						if (nav?.containerTitle) locationBits.push(nav.containerTitle);
						upsertBest({
							target: "material",
							entityId: item.corpusSourceId,
							title: item.sourceTitle,
							snippet: formatSearchSnippet(item.snippet),
							href: nav?.href ?? "/curricula",
							score: item.score,
							matchKind: item.matchKind,
							corpusSourceId: item.corpusSourceId,
							chunkIndex: item.chunkIndex,
							pageStart: item.pageStart,
							...(nav?.curriculumId ? { curriculumId: nav.curriculumId } : {}),
							...(nav?.chatId ? { chatId: nav.chatId } : {}),
							...(locationBits.length > 0 ? { sourceLabel: locationBits.join(" · ") } : {}),
						});
					}
				});
			}

			// 4. Fuse Chat message & title hits (Porter FTS5 BM25 + zero-migration chats.title match)
			if (wantChat && !chatScopeEmpty && !failedTargets.has("chat")) {
				safeTargetSync("chat", undefined, () => {
					const lexByKey = new Map<string, (typeof lexicalChat)[number]>();
					const orderedKeys: Array<{ id: string }> = [];
					for (const row of lexicalChat) {
						const key = row.messageId ? `${row.chatId}#${row.messageId}` : row.chatId;
						if (!lexByKey.has(key)) {
							lexByKey.set(key, row);
							orderedKeys.push({ id: key });
						}
					}
					const rrf = reciprocalRankFusion(orderedKeys.length > 0 ? [orderedKeys] : [], 60);
					for (const [compositeId, score] of rrf) {
						const lex = lexByKey.get(compositeId);
						if (!lex) continue;
						const hasMessage = Boolean(lex.messageId);
						const meta = getCachedChatMeta(lex.chatId);
						const architectCurriculumId =
							meta?.kind === "curriculum-architect"
								? (meta.curriculumId ?? stores.curriculumStore.getCurriculumByArchitectChatId(lex.chatId)?.id ?? null)
								: null;
						const href = architectCurriculumId
							? hasMessage
								? `/curricula/${encodeURIComponent(architectCurriculumId)}?tab=discuss#message-${encodeURIComponent(lex.messageId)}`
								: `/curricula/${encodeURIComponent(architectCurriculumId)}?tab=discuss`
							: hasMessage
								? `/chat/${encodeURIComponent(lex.chatId)}#message-${encodeURIComponent(lex.messageId)}`
								: `/chat/${encodeURIComponent(lex.chatId)}`;
						upsertBest({
							target: "chat",
							entityId: compositeId,
							title: lex.chatTitle || meta?.title || "Lesson",
							snippet: formatSearchSnippet(lex.snippet),
							href,
							score,
							matchKind: "lexical",
							chatId: lex.chatId,
							...(hasMessage ? { messageId: lex.messageId } : {}),
						});
					}
				});
			}

			// 5. Fuse Side Note hits (parent = chatId:threadId:messageId)
			if (wantSide && !chatScopeEmpty && !failedTargets.has("side_note")) {
				safeTargetSync("side_note", undefined, () => {
					const lexBySide = new Map<string, (typeof lexicalSide)[number]>();
					for (const row of lexicalSide) {
						const key = `${row.chatId}:${row.threadId}:${row.messageId}`;
						if (!lexBySide.has(key)) lexBySide.set(key, row);
					}
					const rrf = reciprocalRankFusion(
						lexicalSide.length > 0
							? [lexicalSide.map((r) => ({ id: `${r.chatId}:${r.threadId}:${r.messageId}` }))]
							: [],
						60,
					);
					for (const [compositeId, score] of rrf) {
						const row = lexBySide.get(compositeId);
						if (!row) continue;
						const anchor = row.anchorMessageId || row.messageId;
						const meta = getCachedChatMeta(row.chatId);
						const architectCurriculumId =
							meta?.kind === "curriculum-architect"
								? (meta.curriculumId ?? stores.curriculumStore.getCurriculumByArchitectChatId(row.chatId)?.id ?? null)
								: null;
						const href = architectCurriculumId
							? `/curricula/${encodeURIComponent(architectCurriculumId)}?tab=discuss&sideThread=${encodeURIComponent(row.threadId)}#message-${encodeURIComponent(anchor)}`
							: `/chat/${encodeURIComponent(row.chatId)}?sideThread=${encodeURIComponent(row.threadId)}#message-${encodeURIComponent(anchor)}`;
						upsertBest({
							target: "side_note",
							entityId: compositeId,
							title: `${row.chatTitle} · Side Note`,
							snippet: formatSearchSnippet(row.snippet),
							href,
							score,
							matchKind: "lexical",
							chatId: row.chatId,
							threadId: row.threadId,
							anchorMessageId: anchor,
							messageId: row.messageId,
						});
					}
				});
			}

			// 6. Fair multi-target quota reservation & deterministic ranking BEFORE final LIMIT!
			const { hits, totalCountsByTarget } = selectBalancedMultiTargetHits(
				[...parentBest.values()],
				targets,
				limit,
			);

			return {
				query,
				hits,
				semanticUsed,
				totalCountsByTarget,
				...(degraded ? { degraded: true } : {}),
				...(failedTargets.size > 0 ? { failedTargets: [...failedTargets] } : {}),
			};
		},
	};
}

export const enquiryService = createEnquiryService();
