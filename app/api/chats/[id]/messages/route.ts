import { getChatTail, getChatWindowAround } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * Paginated message-window endpoint for tail-first chat loading, scroll-up
 * history fetching (`?beforeSeq=<n>&limit=<m>`), and `#message-<id>` / FTS5
 * deep-link jumps (`?aroundMessageId=<id>&radius=<r>`).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const url = new URL(req.url);
	const aroundMessageId = url.searchParams.get("aroundMessageId")?.trim();
	if (aroundMessageId) {
		const radiusRaw = Number(url.searchParams.get("radius") ?? 20);
		const radius = Number.isFinite(radiusRaw) ? Math.max(5, Math.min(Math.trunc(radiusRaw), 100)) : 20;
		const win = getChatWindowAround(id, aroundMessageId, { radius });
		if (!win) return Response.json({ error: "Not found" }, { status: 404 });
		return Response.json(
			{
				messages: win.record.messages,
				hasMoreBefore: win.hasMoreBefore,
				hasMoreAfter: win.hasMoreAfter,
				oldestSeq: win.oldestSeq,
				newestSeq: win.newestSeq,
				totalMessages: win.totalMessages,
			},
			{ headers: { "Cache-Control": "no-store" } },
		);
	}

	const limitRaw = Number(url.searchParams.get("limit") ?? 30);
	const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(Math.trunc(limitRaw), 500)) : 30;
	const beforeRaw = url.searchParams.get("beforeSeq");
	const beforeSeq = beforeRaw !== null && /^\d+$/.test(beforeRaw) ? Number(beforeRaw) : undefined;
	const tail = getChatTail(id, { limit, beforeSeq, rehydrateBlobs: false, rehydrateHeavyDetails: false });
	if (!tail) return Response.json({ error: "Not found" }, { status: 404 });
	return Response.json(
		{
			messages: tail.record.messages,
			hasMore: tail.hasMore,
			oldestSeq: tail.oldestSeq,
			totalMessages: tail.totalMessages,
		},
		{ headers: { "Cache-Control": "no-store" } },
	);
}
