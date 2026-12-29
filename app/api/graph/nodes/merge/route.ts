import { mergeGraphNodes, previewGraphNodeMerge } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/graph/nodes/merge — deterministic Sky star consolidation.
 *
 * Accepts `{ sourceId, targetId, preview?: boolean }`.
 *  - When `preview: true`, returns non-mutating merge counts for confirmation UI.
 *  - Otherwise merges `sourceId` into `targetId` under the 409 extraction lock,
 *    records durable transitive alias redirects, prunes stale positions, and
 *    emits `"graph-changed"`.
 */
export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as {
		sourceId?: unknown;
		targetId?: unknown;
		preview?: unknown;
	} | null;

	const sourceId = typeof body?.sourceId === "string" ? body.sourceId.trim() : "";
	const targetId = typeof body?.targetId === "string" ? body.targetId.trim() : "";
	if (!sourceId || !targetId) {
		return Response.json(
			{ error: "Both sourceId and targetId are required.", code: "invalid_input" },
			{ status: 400 },
		);
	}

	if (body?.preview === true) {
		const previewOutcome = previewGraphNodeMerge(sourceId, targetId);
		if (!previewOutcome.ok) {
			return Response.json({ error: previewOutcome.error, code: previewOutcome.code }, { status: previewOutcome.status });
		}
		return Response.json({ preview: previewOutcome.preview });
	}

	const outcome = mergeGraphNodes(sourceId, targetId);
	if (!outcome.ok) {
		return Response.json({ error: outcome.error, code: outcome.code }, { status: outcome.status });
	}
	return Response.json({ stats: outcome.stats, graphRevision: outcome.graphRevision });
}
