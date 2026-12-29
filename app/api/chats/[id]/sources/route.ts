import {
	attachLocalPathChatSource,
	buildIndexedAttachmentStub,
	convertUploadedDocument,
	CurriculumSourceError,
	getChatMeta,
	listChatSourceAttachments,
} from "@/src/server";

/**
 * GET /api/chats/[id]/sources — list study materials attached to a standalone chat,
 * including compiled dossier telemetry & desktop path-availability status.
 */
export async function GET(
	_req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id: chatId } = await ctx.params;
	const meta = getChatMeta(chatId);
	if (!meta) {
		return Response.json({ error: "Chat not found." }, { status: 404 });
	}
	return Response.json({ sources: listChatSourceAttachments(chatId) });
}

/**
 * POST /api/chats/[id]/sources — unified study material attachment for standalone
 * Chats (Lessons, Practice, Plugin Modes). Accepts either:
 *  - Desktop JSON `{ localPath }` (file OR folder), or
 *  - Browser `multipart/form-data` with `file`
 * and persists into `corpus_sources` + `corpus_chunks` + `chat_sources`.
 */
export async function POST(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id: chatId } = await ctx.params;
	const contentType = req.headers.get("content-type") ?? "";
	try {
		if (contentType.toLowerCase().includes("multipart/form-data")) {
			const url = new URL(req.url);
			url.searchParams.set("chatId", chatId);
			const forwarded = new Request(url.toString(), {
				method: "POST",
				headers: req.headers,
				body: req.body,
				// @ts-expect-error duplex required by Node/undici for streamed request bodies
				duplex: "half",
			});
			const result = await convertUploadedDocument(forwarded, req.signal);
			if (!result.ok) {
				return Response.json({ error: result.error }, { status: result.status });
			}
			return Response.json(result.data, { status: 201 });
		}

		let body: unknown;
		try {
			body = await req.json();
		} catch {
			return Response.json({ error: "Malformed JSON body." }, { status: 400 });
		}
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
		}
		const rec = body as Record<string, unknown>;
		if (typeof rec.localPath !== "string" || !rec.localPath.trim()) {
			return Response.json({ error: "Provide a multipart file upload or desktop { localPath }." }, { status: 400 });
		}
		const { source, chunkCount } = await attachLocalPathChatSource(chatId, rec.localPath.trim(), req.signal);
		const visualOnly = Boolean(source.sourceMeta?.visualOnly);
		const skipped = source.sourceMeta?.skippedFileCount ?? 0;
		const stub = buildIndexedAttachmentStub({
			sourceId: source.id,
			title: source.title,
			format: source.format,
			pageCount: source.pageCount ?? null,
			chunkCount,
			visualOnly,
			fileCount: source.sourceMeta?.fileCount,
			outline: source.outline,
		});
		const notices: string[] = [];
		if (visualOnly) {
			notices.push("Image-only PDF attached — pages will be inspected visually by your teacher.");
		}
		if (skipped > 0) {
			notices.push(`Skipped ${skipped} file${skipped === 1 ? "" : "s"} in folder (cap or unreadable).`);
		}
		return Response.json(
			{
				sourceId: source.id,
				title: source.title,
				format: source.format,
				chunkCount,
				visualOnly,
				skippedFileCount: skipped,
				text: stub,
				notices,
			},
			{ status: 201 },
		);
	} catch (err) {
		if (err instanceof CurriculumSourceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
