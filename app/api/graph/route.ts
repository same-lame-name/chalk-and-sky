import { graphRevision, graphView } from "@/src/server";

/**
 * The knowledge graph view's data endpoint — supports revision-keyed ETag / 304
 * revalidation backed by SQLite's monotonic `graph_meta.revision`.
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const etag = `W/"graph-${graphRevision()}"`;
	if (req.headers.get("if-none-match") === etag) {
		return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-cache" } });
	}
	return Response.json(graphView(), {
		headers: { ETag: etag, "Cache-Control": "no-cache" },
	});
}
