import { emit } from "@/src/core";
import { detachChatSource, getChatMeta } from "@/src/server";

export async function DELETE(
	_req: Request,
	ctx: { params: Promise<{ id: string; sourceId: string }> },
): Promise<Response> {
	const { id: chatId, sourceId } = await ctx.params;
	const meta = getChatMeta(chatId);
	if (!meta) {
		return Response.json({ error: "Chat not found." }, { status: 404 });
	}
	const result = detachChatSource(chatId, sourceId);
	if (!result.detached) {
		return Response.json({ error: "Attached source not found." }, { status: 404 });
	}
	emit("chats-changed", { chatId });
	return Response.json({
		detached: true,
		deletedCorpusSource: result.deletedCorpusSource,
	});
}
