import { getUnitRoomSnapshot } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(
	req: Request,
	ctx: { params: Promise<{ id: string; unitId: string }> },
): Promise<Response> {
	const { id, unitId } = await ctx.params;
	const url = new URL(req.url);
	const rawChatId = url.searchParams.get("chatId");
	const chatId = rawChatId && rawChatId.trim() ? rawChatId.trim() : null;

	const room = getUnitRoomSnapshot(id, unitId, chatId);
	if (!room) {
		return Response.json({ error: "Curriculum unit not found." }, { status: 404 });
	}
	return Response.json(room, {
		headers: { "cache-control": "no-store" },
	});
}
