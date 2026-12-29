import {
	CurriculumSourceError,
	getChatMeta,
	listChatSourceAttachments,
	refreshLocalCorpusSource,
} from "@/src/server";

export async function POST(
	req: Request,
	ctx: { params: Promise<{ id: string; sourceId: string }> },
): Promise<Response> {
	const { id: chatId, sourceId } = await ctx.params;
	const meta = getChatMeta(chatId);
	if (!meta) {
		return Response.json({ error: "Chat not found." }, { status: 404 });
	}
	const attachments = listChatSourceAttachments(chatId);
	const link = attachments.find((s) => s.corpusSourceId === sourceId);
	if (!link) {
		return Response.json({ error: "Attached source not found." }, { status: 404 });
	}
	try {
		const result = await refreshLocalCorpusSource(sourceId, {
			force: true,
			signal: req.signal,
		});
		if (!result.ok) {
			const status =
				result.skipped === "browser_only"
					? 403
					: result.skipped === "not_found" || result.skipped === "path_missing"
						? 404
						: 400;
			return Response.json(
				{ error: result.error ?? `Cannot refresh source (${result.skipped ?? "error"}).`, result },
				{ status },
			);
		}
		const refreshed = listChatSourceAttachments(chatId).find((s) => s.corpusSourceId === sourceId);
		return Response.json({
			ok: true,
			changed: result.changed,
			recompiling: Boolean(result.recompiling),
			added: result.added,
			modified: result.modified,
			removed: result.removed,
			totalChunks: result.totalChunks,
			attachment: refreshed ?? link,
		});
	} catch (err) {
		if (err instanceof CurriculumSourceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
