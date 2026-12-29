import { embeddingService } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/embeddings/rebuild — current embedding provider health, indexed counts, and live rebuild progress. */
export async function GET(req: Request) {
	return Response.json(await embeddingService.getEmbeddingStatusAsync({ signal: req.signal }));
}

/**
 * POST /api/embeddings/rebuild — start or run a full hybrid-embedding index rebuild.
 *
 * Emits `"embeddings-changed"` SSE events across batches so the Settings UI
 * tracks live progress without polling.
 */
export async function POST(req: Request) {
	const status = await embeddingService.getEmbeddingStatusAsync({ signal: req.signal });
	if (!status.enabled || !status.available) {
		return Response.json(
			{
				error: status.reason ?? "Hybrid semantic embeddings are not enabled or configured.",
				status,
			},
			{ status: 400 },
		);
	}
	if (status.rebuilding) {
		return Response.json({ error: "An embedding rebuild is already running.", status }, { status: 409 });
	}

	const body = (await req.json().catch(() => ({}))) as { background?: unknown } | null;
	if (body?.background === true) {
		void embeddingService.rebuildAllEmbeddings().catch(() => {
			// Errors are broadcast over `"embeddings-changed"` SSE events.
		});
		return Response.json({ started: true, status: embeddingService.getEmbeddingStatus() }, { status: 202 });
	}

	try {
		const result = await embeddingService.rebuildAllEmbeddings({ signal: req.signal });
		return Response.json({ ok: true, result, status: embeddingService.getEmbeddingStatus() });
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return Response.json({ error: message, status: embeddingService.getEmbeddingStatus() }, { status: 500 });
	}
}
