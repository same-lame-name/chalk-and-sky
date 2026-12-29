import { getChatMeta, searchChatMessages } from "@/src/server";

export const dynamic = "force-dynamic";

/** FTS5 full-text search across every message in a session (including unloaded history). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChatMeta(id)) return Response.json({ error: "Not found" }, { status: 404 });
	const url = new URL(req.url);
	const q = url.searchParams.get("q")?.trim() ?? "";
	const limitRaw = Number(url.searchParams.get("limit") ?? 50);
	const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(Math.trunc(limitRaw), 200)) : 50;
	const hits = q ? searchChatMessages(id, q, limit) : [];
	return Response.json({ hits }, { headers: { "Cache-Control": "no-store" } });
}
