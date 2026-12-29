import { graphAmbientView, graphRevision } from "@/src/server";

/**
 * Slim geometry-only graph endpoint for Home's ambient starfield backdrop.
 * Strips prose statements, aliases, chains, and provenance tables (~10× smaller).
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const etag = `W/"graph-ambient-${graphRevision()}"`;
	if (req.headers.get("if-none-match") === etag) {
		return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-cache" } });
	}
	return Response.json(graphAmbientView(), {
		headers: { ETag: etag, "Cache-Control": "no-cache" },
	});
}
