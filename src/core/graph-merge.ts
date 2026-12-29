/**
 * Deterministic Sky Node Consolidation (`sourceId` merged into `targetId`).
 *
 * Pure ledger transformation following the exact line-granular provenance
 * discipline of `core/graph-deletion.ts`:
 *  1. Preserves `targetId`'s birth identity (`name`, `statement`, `createdAt`,
 *     and `birthSessionOf(targetId)`) by keeping all `targetId` lines first.
 *  2. Rewrites each `sourceId` line into a link-style line under `targetId`,
 *     folding `sourceId`'s defining `name` into aliases on its first line while
 *     keeping each line's individual `provenance` intact (so deleting a single
 *     chat later still strips only that chat's contribution).
 *  3. Rewrites `sourceId -> targetId` across `graph_chain_lines`, dedupes
 *     repeated premises, drops self-loops (`premises.includes(conclusion)`),
 *     unifies colliding `arg_*` IDs sharing the same normalized
 *     `(sorted premises, conclusion)` key, and runs `simplifyChains()`.
 *  4. Prunes `sourceId`, dropped/collided `arg_*` IDs, AND any multi-premise
 *     `arg_*` that shrank to 1 premise from `graph_positions`.
 *  5. Records the durable alias redirect (`sourceId -> targetId`) when the
 *     store supports `recordNodeAlias()`.
 */

import type { GraphChain, GraphNode } from "./contracts.ts";
import type { GraphStore } from "./ports.ts";
import { chainKey, simplifyChains } from "./graph.ts";

export interface NodeMergePreview {
	readonly sourceId: string;
	readonly targetId: string;
	readonly sourceName: string;
	readonly targetName: string;
	readonly provenanceLinesMerged: number;
	readonly chainsRewritten: number;
	readonly chainsDropped: number;
	readonly positionsPruned: number;
}

export interface NodeMergeStats extends NodeMergePreview {
	readonly mergedAt: string;
}

function isPropositionNodeId(id: string): boolean {
	return typeof id === "string" && id.trim().length > 0 && !id.startsWith("arg_");
}

interface ComputedMerge {
	readonly sourceName: string;
	readonly targetName: string;
	readonly outNodes: GraphNode[];
	readonly outChains: GraphChain[];
	readonly prunedPositions: Record<string, { x: number; y: number }>;
	readonly positionsPruned: number;
	readonly provenanceLinesMerged: number;
	readonly chainsRewritten: number;
	readonly chainsDropped: number;
}

function computeMerge(
	graphStore: Pick<GraphStore, "readNodes" | "readChains" | "readPositions">,
	sourceId: string,
	targetId: string,
): ComputedMerge | null {
	if (!isPropositionNodeId(sourceId) || !isPropositionNodeId(targetId) || sourceId === targetId) {
		return null;
	}
	const nodeLines = graphStore.readNodes();
	const sourceLines = nodeLines.filter((line) => line.id === sourceId);
	const targetLines = nodeLines.filter((line) => line.id === targetId);
	if (sourceLines.length === 0 || targetLines.length === 0) return null;

	const sourceHead = sourceLines[0]!;
	const targetHead = targetLines[0]!;

	// 1. Keep all non-source lines in original order so target's defining line stays first.
	const outNodes: GraphNode[] = nodeLines.filter((line) => line.id !== sourceId);
	for (let i = 0; i < sourceLines.length; i++) {
		const line = sourceLines[i]!;
		const aliases = [...line.aliases];
		if (i === 0 && line.name.trim() && line.name.trim() !== targetHead.name.trim() && !aliases.includes(line.name)) {
			aliases.unshift(line.name);
		}
		outNodes.push({
			id: targetId,
			name: targetHead.name,
			statement: line.statement,
			aliases,
			createdAt: line.createdAt,
			provenance: [...line.provenance],
		});
	}

	// 2. Rewrite chains: replace sourceId -> targetId, dedupe premises, drop self-loops,
	//    unify colliding arg_* IDs by normalized chainKey, then simplifyChains().
	const chainLines = graphStore.readChains();
	let chainsRewritten = 0;
	const rewritten: GraphChain[] = [];
	const canonicalIdByKey = new Map<string, string>();

	for (const line of chainLines) {
		const touchesSource = line.conclusion === sourceId || line.premises.includes(sourceId);
		const nextConclusion = line.conclusion === sourceId ? targetId : line.conclusion;
		const seenPremise = new Set<string>();
		const nextPremises: string[] = [];
		for (const p of line.premises) {
			const mapped = p === sourceId ? targetId : p;
			if (!seenPremise.has(mapped)) {
				seenPremise.add(mapped);
				nextPremises.push(mapped);
			}
		}
		if (touchesSource) chainsRewritten++;
		// Drop self-loops or degenerate empty-premise chains.
		if (nextPremises.length === 0 || nextPremises.includes(nextConclusion)) {
			continue;
		}
		const key = chainKey(nextPremises, nextConclusion);
		let canonicalId = canonicalIdByKey.get(key);
		if (!canonicalId) {
			canonicalId = line.id;
			canonicalIdByKey.set(key, canonicalId);
		}
		rewritten.push({
			...line,
			id: canonicalId,
			premises: nextPremises,
			conclusion: nextConclusion,
			provenance: [...line.provenance],
		});
	}

	const outChains = simplifyChains(rewritten);
	const chainsDropped = Math.max(0, chainLines.length - outChains.length);

	// 3. Determine surviving multi-premise arg_* IDs (single-premise chains collapse to direct arrows).
	const survivingMultiPremiseArgIds = new Set<string>();
	const seenChainKeys = new Set<string>();
	for (const line of outChains) {
		const key = chainKey(line.premises, line.conclusion);
		if (seenChainKeys.has(key)) continue;
		seenChainKeys.add(key);
		if (line.premises.length >= 2) {
			survivingMultiPremiseArgIds.add(line.id);
		}
	}

	const positions = graphStore.readPositions();
	const prunedPositions: Record<string, { x: number; y: number }> = {};
	let positionsPruned = 0;
	for (const [id, pos] of Object.entries(positions)) {
		if (id === sourceId) {
			positionsPruned++;
			continue;
		}
		if (id.startsWith("arg_") && !survivingMultiPremiseArgIds.has(id)) {
			positionsPruned++;
			continue;
		}
		prunedPositions[id] = pos;
	}

	return {
		sourceName: sourceHead.name,
		targetName: targetHead.name,
		outNodes,
		outChains,
		prunedPositions,
		positionsPruned,
		provenanceLinesMerged: sourceLines.length,
		chainsRewritten,
		chainsDropped,
	};
}

/** Pure non-mutating merge preview for the Sky Merge dialog. */
export function previewNodeMerge(
	graphStore: Pick<GraphStore, "readNodes" | "readChains" | "readPositions">,
	sourceId: string,
	targetId: string,
): NodeMergePreview | null {
	const plan = computeMerge(graphStore, sourceId, targetId);
	if (!plan) return null;
	return {
		sourceId,
		targetId,
		sourceName: plan.sourceName,
		targetName: plan.targetName,
		provenanceLinesMerged: plan.provenanceLinesMerged,
		chainsRewritten: plan.chainsRewritten,
		chainsDropped: plan.chainsDropped,
		positionsPruned: plan.positionsPruned,
	};
}

/**
 * Execute deterministic merge of `sourceId` into `targetId`.
 * Returns `null` if either ID is invalid, missing, identical, or an `arg_*` node.
 */
export function mergeNodeTraces(
	graphStore: Pick<
		GraphStore,
		"readNodes" | "readChains" | "readPositions" | "writePositions" | "rewriteLedgers" | "recordNodeAlias"
	>,
	sourceId: string,
	targetId: string,
	mergedAt = new Date().toISOString(),
): NodeMergeStats | null {
	const plan = computeMerge(graphStore, sourceId, targetId);
	if (!plan) return null;

	graphStore.rewriteLedgers({
		nodes: plan.outNodes,
		chains: plan.outChains,
	});
	if (plan.positionsPruned > 0) {
		graphStore.writePositions(plan.prunedPositions);
	}
	graphStore.recordNodeAlias?.(sourceId, targetId, mergedAt);

	return {
		sourceId,
		targetId,
		sourceName: plan.sourceName,
		targetName: plan.targetName,
		provenanceLinesMerged: plan.provenanceLinesMerged,
		chainsRewritten: plan.chainsRewritten,
		chainsDropped: plan.chainsDropped,
		positionsPruned: plan.positionsPruned,
		mergedAt,
	};
}
