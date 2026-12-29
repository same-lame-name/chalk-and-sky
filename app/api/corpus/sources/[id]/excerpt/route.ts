import { getCorpusSourceExcerpt, getCorpusSourceMeta } from "@/src/server";

export const runtime = "nodejs";

function parseOptionalInt(raw: string | null, min: number): { ok: true; value?: number } | { ok: false } {
	if (raw === null || raw === "") return { ok: true, value: undefined };
	if (!/^\d+$/.test(raw)) return { ok: false };
	const n = Number(raw);
	if (!Number.isSafeInteger(n) || n < min) return { ok: false };
	return { ok: true, value: n };
}

/**
 * GET /api/corpus/sources/[id]/excerpt
 * Read-pure passage/page/chunk excerpt or lightweight `?meta=1` title lookup
 * backing clickable `[source:...]` pills and `<SourceReferencePeek />`.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const sp = new URL(req.url).searchParams;

	if (sp.get("meta") === "1") {
		const meta = getCorpusSourceMeta(id);
		if (!meta) {
			return Response.json({ error: "Source no longer exists", code: "not_found" }, { status: 404 });
		}
		return Response.json(meta);
	}

	const page = parseOptionalInt(sp.get("page"), 1);
	const pageEnd = parseOptionalInt(sp.get("pageEnd"), 1);
	const chunk = parseOptionalInt(sp.get("chunk"), 0);
	const span = parseOptionalInt(sp.get("span"), 1);

	if (!page.ok || !pageEnd.ok || !chunk.ok || !span.ok) {
		return Response.json({ error: "Invalid excerpt locator parameters", code: "invalid_input" }, { status: 400 });
	}
	if (page.value !== undefined && pageEnd.value !== undefined && pageEnd.value < page.value) {
		return Response.json({ error: "pageEnd must be >= page", code: "invalid_input" }, { status: 400 });
	}

	const excerpt = getCorpusSourceExcerpt(id, {
		page: page.value,
		pageEnd: pageEnd.value,
		chunk: chunk.value,
		span: span.value,
	});
	if (!excerpt) {
		return Response.json({ error: "Source no longer exists", code: "not_found" }, { status: 404 });
	}
	return Response.json(excerpt);
}
