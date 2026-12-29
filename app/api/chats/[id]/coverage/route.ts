import { sessionCoverage } from "@/src/server";

export const dynamic = "force-dynamic";

/** Lightweight per-session extraction coverage endpoint (<0.3 KB).
 *  Replaces polling the entire GET /api/chats/[id] transcript every 2s. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const coverage = sessionCoverage(id);
	if (!coverage) return Response.json({ error: "Not found" }, { status: 404 });
	return Response.json({ coverage }, { headers: { "Cache-Control": "no-store" } });
}
