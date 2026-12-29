import { deleteGraphNode, findSimilarGraphNodes, getGraphNodeById, updateGraphNode } from "@/src/server";

export const runtime = "nodejs";

/**
 * GET /api/graph/nodes/[id] — resolve a single Sky proposition node (following
 * `graph_node_aliases` redirects). Returns 404 strictly when absent; storage/IO
 * failures propagate as 500 (ADR-013).
 *
 * Optional `?similar=1` attaches local vector-nearest Sky stars (zero network
 * calls) so `SkyIdeaPanel` and `SkyMergeDialog` can surface semantic duplicates.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const sp = new URL(req.url).searchParams;
	const includeSimilar = sp.get("similar") === "1";
	const includeNeighbors = sp.get("neighbors") === "1";
	const includeEvidence = sp.get("evidence") === "1" || includeNeighbors;
	const found = getGraphNodeById(id, { includeNeighbors, includeEvidence });
	if (!found) {
		return Response.json({ error: "No such idea", code: "not_found" }, { status: 404 });
	}
	const payload: Record<string, unknown> = {
		node: found.node,
		canonicalId: found.canonicalId,
	};
	if (includeNeighbors) {
		payload.buildsOn = found.buildsOn ?? [];
		payload.leadsTo = found.leadsTo ?? [];
		payload.provenance = found.provenance ?? [];
	}
	if (includeEvidence) {
		payload.evidence = found.evidence ?? null;
	}
	if (includeSimilar) {
		payload.similar = findSimilarGraphNodes(found.canonicalId);
	}
	return Response.json(payload);
}

/**
 * DELETE /api/graph/nodes/[id] — single-node deletion, FULL DEATH (owner
 * ruling 2026-09-23: the user pointing at the node is intent — references
 * from other sessions do not preserve it). The node's every line, every
 * edge touching it, every quiz/observation event naming it, its mapping
 * lines, and its position die in one atomic ledger rewrite
 * (core/graph-deletion.ts deleteNodeTraces); derived data (birth
 * partition, clusters) self-heals on read.
 *
 * Guards (server/graph.ts deleteGraphNode): 409 while ANY extraction run
 * is registered — a mid-flight run holds pre-deletion findings and could
 * re-reference the dying node; the run is never aborted (its spend belongs
 * to another session), the UI retries once the dock drains. No turn/jobs
 * gates: they never write the graph ledgers, and this orchestration is
 * synchronous end to end — nothing interleaves. The response carries what
 * was removed plus the new graphRevision (the refetch signal).
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const outcome = deleteGraphNode(id);
	if (!outcome.ok) {
		return Response.json({ error: outcome.error, code: outcome.code }, { status: outcome.status });
	}
	return Response.json({ stats: outcome.stats, graphRevision: outcome.graphRevision });
}

/**
 * PATCH /api/graph/nodes/[id] — inline edit of an idea's name and explanation.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as { name?: unknown; statement?: unknown } | null;
	if (typeof body?.name !== "string" || typeof body?.statement !== "string") {
		return Response.json({ error: "Name and statement are required", code: "invalid_input" }, { status: 400 });
	}
	const outcome = updateGraphNode(id, { name: body.name, statement: body.statement });
	if (!outcome.ok) {
		return Response.json({ error: outcome.error, code: outcome.code }, { status: outcome.status });
	}
	return Response.json({ node: outcome.node, graphRevision: outcome.graphRevision });
}