import { getChatToolDetail } from "@/src/server";

export const dynamic = "force-dynamic";

/** On-demand lookup for out-of-band heavy toolResult details (>16 KB). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; toolCallId: string }> }) {
	const { id, toolCallId } = await params;
	const details = getChatToolDetail(id, toolCallId);
	if (details === null) return Response.json({ error: "Not found" }, { status: 404 });
	return Response.json({ details }, { headers: { "Cache-Control": "private, max-age=3600" } });
}
