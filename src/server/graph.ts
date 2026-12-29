import * as fs from "node:fs";
import { LEDGER_FILES, POSITIONS_FILE } from "../../config.ts";
import type { GraphNode, GraphSnapshot, SkyNodeEvidenceSummary } from "../core/contracts.ts";
import type { GraphCostSummary } from "../core/cost-summary.ts";
import { graphCostSummary } from "../core/cost-summary.ts";
import { getCachedDerivedGraph, graphSnapshot } from "../core/graph.ts";
import { chainsForSelection, formatChainLine } from "../core/chains.ts";
import {
	newGraphContextMessage,
	type GraphContextPick,
	type LhMarkerMessage,
	type LhMessage,
} from "../core/native-messages.ts";
import { skyNodeConnections } from "../core/sidebar-physics.ts";
import { birthSessionPartition } from "../core/session-clusters.ts";
import {
	deleteNodeTraces,
	updateNodeContent,
	type NodeDeletionStats,
} from "../core/graph-deletion.ts";
import {
	mergeNodeTraces,
	previewNodeMerge,
	type NodeMergePreview,
	type NodeMergeStats,
} from "../core/graph-merge.ts";
import { emit } from "../core/events.ts";
import { extractionStatuses } from "../agent/subagents/extraction.ts";
import { deleteSkyEvidenceForNodes, getSkyEvidenceSummaries, remapSkyEvidenceNode } from "../store/sky-evidence.ts";
import { vectorStore } from "../store/vectors.ts";
import { embeddingService } from "./embeddings.ts";
import { stores } from "./stores.ts";
import { callCost } from "./pricing.ts";

interface GraphViewCache {
	revisionKey: string;
	snapshot: GraphSnapshot;
	ambient?: GraphSnapshot;
}

const gGraph = globalThis as typeof globalThis & { __lhGraphViewCache?: GraphViewCache };

function currentGraphCacheKey(): string {
	return stores.graphStore.getRevisionKey?.() ?? String(graphRevision());
}

/**
 * Server-side graph entry for the home view (GET /api/graph). Memoized in
 * process against SQLite's composite `resolvedDir:revision` key so warm reads
 * return in `< 1 ms` with zero staleness or cross-dir test collision.
 */
export function graphView(): GraphSnapshot {
	const revisionKey = currentGraphCacheKey();
	if (process.env.NODE_ENV !== "test" && gGraph.__lhGraphViewCache?.revisionKey === revisionKey) {
		return gGraph.__lhGraphViewCache.snapshot;
	}
	const organization = stores.sourceOrganizationStore.read();
	const names = Object.fromEntries(Object.entries(organization.placements).flatMap(([id, p]) => p.name === undefined ? [] : [[id, p.name]]));
	const snapshot = graphSnapshot(stores, names);
	if (process.env.NODE_ENV !== "test") {
		gGraph.__lhGraphViewCache = { revisionKey, snapshot };
	}
	return snapshot;
}

/** Slim geometry-only snapshot for Home's ambient starfield (`GET /api/graph/ambient`):
 *  strips proposition prose, aliases, chains, and provenance tables (~10× smaller). */
export function graphAmbientView(): GraphSnapshot {
	const revisionKey = currentGraphCacheKey();
	if (process.env.NODE_ENV !== "test" && gGraph.__lhGraphViewCache?.revisionKey === revisionKey && gGraph.__lhGraphViewCache.ambient) {
		return gGraph.__lhGraphViewCache.ambient;
	}
	const full = graphView();
	const ambient: GraphSnapshot = {
		nodes: full.nodes.map((n) => ({
			id: n.id,
			name: n.name,
			statement: "",
			aliases: [],
			createdAt: "",
			provenance: [],
		})),
		propositions: [],
		edges: full.edges,
		logicalEdges: full.logicalEdges,
		impLinks: full.impLinks,
		chains: [],
		sessions: {},
		fileSources: {},
		nodeSessions: {},
		clusters: full.clusters.map((c) => ({ id: c.id, label: c.label, members: c.members })),
		...(full.positions ? { positions: full.positions } : {}),
	};
	if (process.env.NODE_ENV !== "test" && gGraph.__lhGraphViewCache?.revisionKey === revisionKey) {
		gGraph.__lhGraphViewCache.ambient = ambient;
	}
	return ambient;
}

/** The graph view's cost surface (GET /api/graph/costs — the 2026-09 cost
 *  pill): reads directly from SQLite's indexed `chat_extraction_usage` table
 *  instead of scanning every chat JSON twice (fixes B2). */
export function graphCosts(): GraphCostSummary {
	const chats = stores.chatStore.listExtractionUsage
		? stores.chatStore.listExtractionUsage().map((c) => ({ title: c.title || c.chatId, extractions: c.extractions }))
		: stores.chatStore
			.listChats()
			.flatMap((summary) => {
				const record = stores.chatStore.getChat(summary.id);
				return record?.extractions?.length
					? [{ title: record.title ?? summary.id, extractions: record.extractions }]
					: [];
			});
	const sources = stores.graphStore
		.readSources()
		.filter((s) => s.extractions?.length)
		.map((s) => ({ filePath: s.filePath, extractions: s.extractions! }));
	return graphCostSummary({ chats, sources }, callCost);
}

/** Monotonic graph version stamp backed by SQLite `graph_meta.revision`. */
export function graphRevision(): number {
	if (stores.graphStore.getRevision) {
		return stores.graphStore.getRevision();
	}
	let revision = 0;
	for (const file of [
		LEDGER_FILES.nodes,
		LEDGER_FILES.chains,
		LEDGER_FILES.sessions,
		LEDGER_FILES.coverage,
		POSITIONS_FILE,
	]) {
		try {
			revision = Math.max(revision, fs.statSync(file).mtimeMs);
		} catch {
			/* absent — nothing has ever written it */
		}
	}
	return revision;
}

// ─── single-node deletion (node interlude, owner-locked full-death) ──────────

/** What deleteGraphNode did — the route maps it straight to HTTP. */
export type NodeDeleteOutcome =
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "extraction_running"; error: string }
	| { ok: true; stats: NodeDeletionStats; graphRevision: number };

/**
 * Delete one node by id — FULL DEATH (core/graph-deletion.ts for the
 * ledger semantics). The guard family is deliberately NOT the chat
 * one, and the reasoning is worth writing down:
 *
 *   - No turn/jobs gates. Turns and background jobs never write the
 *     graph ledgers; a turn's follow-up extraction registers as a run,
 *     and every code path here is synchronous — nothing can register
 *     or merge between the gate and the ledger rewrite (the event loop
 *     never yields inside this function).
 *   - THE EXTRACTION GATE — 409 while ANY pipeline run is registered,
 *     anywhere. A mid-flight run holds findings extracted from
 *     transcripts that predate the deletion; its merges could re-add
 *     aliases, provenance, or events to the dying node (the
 *     re-reference risk the dispatch flags). Unlike chat deletion we
 *     do NOT abort the run: it belongs to some session, and killing
 *     that session's spend is outside this deletion's blast radius —
 *     the UI retries once the dock drains. A run that starts AFTER
 *     the deletion is legitimate re-learning: it reads post-deletion
 *     ledgers, mints a fresh node for a re-taught topic, and
 *     mergeFindings ignores linkTo ids that no longer exist (the
 *     existingIds guard) — no dangling edges, no resurrection.
 */
/** Sync cleanup of vector rows & async re-embed of modified surviving stars after a ledger purge. */
export function syncSkyVectorsAfterDeletion(collector: {
	deadNodeIds: ReadonlySet<string>;
	modifiedNodeIds: ReadonlySet<string>;
}): void {
	if (collector.deadNodeIds.size > 0) {
		vectorStore.deleteEntities("sky_node", [...collector.deadNodeIds]);
	}
	const survivors = [...collector.modifiedNodeIds].filter((id) => !collector.deadNodeIds.has(id));
	if (survivors.length > 0) {
		embeddingService.enqueueSkyNodeEmbeddings(survivors);
	}
}

export function deleteGraphNode(nodeId: string): NodeDeleteOutcome {
	if (extractionStatuses().length > 0) {
		return {
			ok: false,
			status: 409,
			code: "extraction_running",
			error: "An extraction is running — try again when it finishes",
		};
	}
	// THE SYNC BLOCK — no awaits below (the doc above): the gate and the
	// rewrite are one atomic stretch of the event loop.
	const stats = deleteNodeTraces(stores.graphStore, nodeId);
	if (stats === null) {
		return { ok: false, status: 404, code: "not_found", error: "No such node" };
	}
	vectorStore.deleteEntity("sky_node", nodeId);
	deleteSkyEvidenceForNodes([nodeId]);
	const touchedCurricula = stores.curriculumStore.removeSkyNodesFromAllUnits?.(new Set([nodeId])) ?? [];
	for (const curriculumId of touchedCurricula) {
		emit("curriculum-changed", { curriculumId });
	}
	emit("graph-changed", { reason: "delete", sourceId: nodeId });
	return { ok: true, stats, graphRevision: graphRevision() };
}

export type NodeUpdateOutcome =
	| { ok: false; status: 400; code: "invalid_input"; error: string }
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "extraction_running"; error: string }
	| { ok: true; node: GraphNode; graphRevision: number };

/**
 * Edit an idea's name and explanation in place. Shares the synchronous
 * extraction gate with `deleteGraphNode` so ledgers are never rewritten while a
 * background pipeline run is merging.
 */
export function updateGraphNode(
	nodeId: string,
	patch: { name: string; statement: string },
): NodeUpdateOutcome {
	const name = patch.name.trim();
	const statement = patch.statement.trim();
	if (!name || !statement) {
		return {
			ok: false,
			status: 400,
			code: "invalid_input",
			error: "Both a name and an explanation are required.",
		};
	}
	if (extractionStatuses().length > 0) {
		return {
			ok: false,
			status: 409,
			code: "extraction_running",
			error: "Your Sky is updating right now — try again in a moment.",
		};
	}
	const node = updateNodeContent(stores.graphStore, nodeId, { name, statement });
	if (node === null) {
		return { ok: false, status: 404, code: "not_found", error: "No such idea" };
	}
	embeddingService.enqueueSkyNodeEmbeddings([nodeId]);
	emit("graph-changed", { reason: "update", targetId: nodeId });
	return { ok: true, node, graphRevision: graphRevision() };
}

/** Cheap O(1) check whether Your Sky has at least one charted idea. */
export function hasAnyGraphNodes(): boolean {
	if (stores.graphStore.hasAnyNodes) {
		return stores.graphStore.hasAnyNodes();
	}
	return stores.graphStore.readNodes().length > 0;
}

/** Resolve any merged Sky node ID to its canonical surviving node ID (1-hop via `graph_node_aliases`). */
export function resolveCanonicalNodeId(nodeId: string): string {
	return stores.graphStore.resolveCanonicalNodeId?.(nodeId) ?? nodeId;
}

export interface GraphNodePeekSummary {
	readonly id: string;
	readonly name: string;
	readonly statement: string;
}

export interface GraphNodeLookupResult {
	readonly node: GraphNode;
	readonly canonicalId: string;
	readonly buildsOn?: readonly GraphNodePeekSummary[];
	readonly leadsTo?: readonly GraphNodePeekSummary[];
	readonly provenance?: readonly string[];
	readonly evidence?: SkyNodeEvidenceSummary | null;
}

/** Look up a single Sky proposition node by ID (following `graph_node_aliases`), or null if absent. */
export function getGraphNodeById(
	nodeId: string,
	options?: { includeNeighbors?: boolean; includeEvidence?: boolean },
): GraphNodeLookupResult | null {
	const trimmed = nodeId.trim();
	if (!trimmed) return null;
	const canonicalId = resolveCanonicalNodeId(trimmed);
	const derived = getCachedDerivedGraph(stores.graphStore);
	const node = derived.byId.get(canonicalId);
	if (!node) return null;
	const evidence = options?.includeEvidence
		? (getSkyEvidenceSummaries([canonicalId], resolveCanonicalNodeId).get(canonicalId) ?? null)
		: undefined;
	if (!options?.includeNeighbors) {
		return {
			node,
			canonicalId,
			...(options?.includeEvidence ? { evidence } : {}),
		};
	}
	const { buildsOn, leadsTo } = skyNodeConnections(canonicalId, derived.graph.nodes, derived.graph.chains);
	const summarize = (n: GraphNode): GraphNodePeekSummary => ({
		id: n.id,
		name: n.name,
		statement: n.statement,
	});
	const seenProvenanceIds = new Set<string>();
	const provenance: string[] = [];
	const notesById = new Map(stores.graphStore.readSources().map((s) => [s.id, s]));
	const placements = stores.sourceOrganizationStore.read().placements;
	for (const pt of node.provenance) {
		if (!pt.chatId || seenProvenanceIds.has(pt.chatId)) continue;
		seenProvenanceIds.add(pt.chatId);
		const customName = placements[pt.chatId]?.name;
		if (customName) {
			provenance.push(customName);
		} else {
			const note = notesById.get(pt.chatId);
			if (note) {
				const base = note.filePath.split(/[\\/]/).pop() || note.filePath;
				provenance.push(base);
			} else {
				const chat = stores.chatStore.getChat(pt.chatId);
				provenance.push(chat?.title?.trim() || "Untitled lesson");
			}
		}
		if (provenance.length >= 3) break;
	}
	return {
		node,
		canonicalId,
		buildsOn: buildsOn.slice(0, 6).map(summarize),
		leadsTo: leadsTo.slice(0, 6).map(summarize),
		provenance,
		...(options?.includeEvidence ? { evidence } : {}),
	};
}

export interface SimilarGraphNode {
	readonly id: string;
	readonly name: string;
	readonly score: number;
}

/**
 * Shared local SQLite Sky vector search with over-fetch, 1-hop alias resolution,
 * live `derived.byId` filtering, and canonical max-score deduplication.
 * Used by `semanticCandidateSearch`, `enquiryService`, and `findSimilarGraphNodes`.
 */
export function searchLiveCanonicalSkyVectors(
	modelId: string,
	dims: number,
	queryVector: ArrayLike<number>,
	options: {
		minScore?: number;
		limit: number;
		overFetchLimit?: number;
		filter?: (canonicalId: string, node: GraphNode) => boolean;
	},
): Array<{ nodeId: string; score: number }> {
	const limit = Math.max(1, options.limit);
	const overFetchLimit = Math.max(limit, options.overFetchLimit ?? limit * 2);
	const rawHits = vectorStore.searchVectors("sky_node", modelId, dims, queryVector, {
		minScore: options.minScore ?? 0.35,
		limit: overFetchLimit,
	});
	if (rawHits.length === 0) return [];
	const derived = getCachedDerivedGraph(stores.graphStore);
	const bestByCanonical = new Map<string, number>();
	for (const h of rawHits) {
		const canonicalId = resolveCanonicalNodeId(h.entityId);
		if (canonicalId.startsWith("arg_")) continue;
		const node = derived.byId.get(canonicalId);
		if (!node) continue;
		if (options.filter && !options.filter(canonicalId, node)) continue;
		const prev = bestByCanonical.get(canonicalId);
		if (prev === undefined || h.score > prev) bestByCanonical.set(canonicalId, h.score);
	}
	return [...bestByCanonical.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, limit)
		.map(([nodeId, score]) => ({ nodeId, score }));
}

/**
 * Pure local SQLite vector lookup for conceptually near-duplicate Sky stars
 * (zero network calls). Uses the node's already-embedded vector in `vectorStore`
 * and returns top live proposition neighbors with cosine similarity >= `minScore`.
 */
export function findSimilarGraphNodes(
	nodeId: string,
	options: { limit?: number; minScore?: number } = {},
): SimilarGraphNode[] {
	const found = getGraphNodeById(nodeId);
	if (!found) return [];
	const limit = Math.max(1, Math.min(options.limit ?? 5, 20));
	const minScore = options.minScore ?? 0.80;

	const stats = vectorStore.getStats();
	if (!stats.activeModelId || !stats.activeDims) return [];
	const stored = vectorStore.getEntityVector("sky_node", found.canonicalId, stats.activeModelId, stats.activeDims);
	if (!stored) return [];

	const derived = getCachedDerivedGraph(stores.graphStore);
	const hits = searchLiveCanonicalSkyVectors(stored.modelId, stored.dims, stored.vector, {
		minScore,
		limit,
		overFetchLimit: limit + 4,
		filter: (canonicalId) => canonicalId !== found.canonicalId,
	});
	return hits.map((hit) => ({
		id: hit.nodeId,
		name: derived.byId.get(hit.nodeId)!.name,
		score: Math.round(hit.score * 1000) / 1000,
	}));
}

export type NodeMergePreviewOutcome =
	| { ok: false; status: 400; code: "invalid_input"; error: string }
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: true; preview: NodeMergePreview };

export function previewGraphNodeMerge(sourceId: string, targetId: string): NodeMergePreviewOutcome {
	if (!sourceId || !targetId || sourceId === targetId || sourceId.startsWith("arg_") || targetId.startsWith("arg_")) {
		return {
			ok: false,
			status: 400,
			code: "invalid_input",
			error: "Choose two distinct stars to merge.",
		};
	}
	const preview = previewNodeMerge(stores.graphStore, sourceId, targetId);
	if (!preview) {
		return { ok: false, status: 404, code: "not_found", error: "One or both stars no longer exist." };
	}
	return { ok: true, preview };
}

export type NodeMergeOutcome =
	| { ok: false; status: 400; code: "invalid_input"; error: string }
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "extraction_running"; error: string }
	| { ok: true; stats: NodeMergeStats; graphRevision: number };

/**
 * Deterministically merge `sourceId` into `targetId` under the synchronous
 * extraction lock (409 while any extraction run is in flight).
 */
export function mergeGraphNodes(sourceId: string, targetId: string): NodeMergeOutcome {
	if (!sourceId || !targetId || sourceId === targetId || sourceId.startsWith("arg_") || targetId.startsWith("arg_")) {
		return {
			ok: false,
			status: 400,
			code: "invalid_input",
			error: "Choose two distinct stars to merge.",
		};
	}
	if (extractionStatuses().length > 0) {
		return {
			ok: false,
			status: 409,
			code: "extraction_running",
			error: "An extraction is running — try again when it finishes",
		};
	}
	const stats = mergeNodeTraces(stores.graphStore, sourceId, targetId);
	if (!stats) {
		return { ok: false, status: 404, code: "not_found", error: "One or both stars no longer exist." };
	}
	vectorStore.deleteEntity("sky_node", sourceId);
	remapSkyEvidenceNode(sourceId, targetId);
	const touchedCurricula = stores.curriculumStore.remapSkyNodeAcrossAllUnits?.(sourceId, targetId) ?? [];
	for (const curriculumId of touchedCurricula) {
		emit("curriculum-changed", { curriculumId });
	}
	embeddingService.enqueueSkyNodeEmbeddings([targetId]);
	emit("graph-changed", { reason: "merge", sourceId, targetId });
	return { ok: true, stats, graphRevision: graphRevision() };
}

/**
 * Refresh a session's Turn-0 `graph-context` marker at compaction time (WS-5 P-20):
 * canonicalizes every picked Sky node ID through `graph_node_aliases`, loads live
 * node names/statements & chains, drops deleted stars, and returns the updated
 * model-facing `graph-context` content string (or `null` when none exists).
 */
export function buildFreshGraphContext(messages: readonly LhMessage[]): string | null {
	let latestMarker: LhMarkerMessage | null = null;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m && m.role === "custom" && m.customType === "graph-context") {
			latestMarker = m;
			break;
		}
	}
	if (!latestMarker) return null;

	const details = latestMarker.details as { propositions?: unknown; picks?: unknown } | null | undefined;
	const rawList = Array.isArray(details?.propositions)
		? details!.propositions
		: Array.isArray(details?.picks)
			? details!.picks
			: [];
	if (rawList.length === 0) {
		return latestMarker.content.trim() || null;
	}

	const derived = getCachedDerivedGraph(stores.graphStore);
	const canonicalPicks: GraphContextPick[] = [];
	const pickedNodes: GraphNode[] = [];
	const seen = new Set<string>();

	for (const item of rawList) {
		if (!item || typeof item !== "object") continue;
		const rawId = typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id.trim() : "";
		if (!rawId) continue;
		const canonicalId = resolveCanonicalNodeId(rawId);
		if (!canonicalId || seen.has(canonicalId)) continue;
		const liveNode = derived.byId.get(canonicalId);
		if (!liveNode) continue; // drop deleted stars cleanly
		seen.add(canonicalId);
		pickedNodes.push(liveNode);
		canonicalPicks.push({
			id: liveNode.id,
			name: liveNode.name,
			statement: liveNode.statement,
		});
	}

	if (canonicalPicks.length === 0) return null;

	const byIdObj = Object.fromEntries(derived.byId);
	const chainLines = chainsForSelection(pickedNodes, derived.graph.chains).map((c) =>
		formatChainLine(c, byIdObj),
	);
	return newGraphContextMessage(canonicalPicks, chainLines).content;
}

