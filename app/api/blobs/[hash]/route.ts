import { readStoredBlob } from "@/src/server";

export const runtime = "nodejs";

/** Strict allowlist of passive raster image types safe to serve inline under a sandbox CSP. */
const INLINE_RASTER_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/**
 * Immutable content-addressed binary blob endpoint (`data/blobs/<aa>/<sha256>`).
 * Blobs are keyed strictly by their SHA-256 content digest, so 1-year immutable
 * browser caching is 100% consistent across windows and sessions.
 * Non-raster payloads (e.g. HTML, SVG, PDFs) are forced to `application/octet-stream`
 * + `Content-Disposition: attachment` alongside a `default-src 'none'; sandbox` CSP.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ hash: string }> }) {
	const { hash } = await params;
	if (!/^[a-f0-9]{64}$/.test(hash)) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}
	const blob = readStoredBlob(hash);
	if (!blob) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}
	const normalizedMime = blob.mimeType.trim().toLowerCase();
	const isInlineRaster = INLINE_RASTER_MIMES.has(normalizedMime);
	const headers: Record<string, string> = {
		"Content-Type": isInlineRaster ? normalizedMime : "application/octet-stream",
		"Content-Length": String(blob.byteSize),
		"Cache-Control": "public, max-age=31536000, immutable",
		"Content-Security-Policy": "default-src 'none'; sandbox",
		"X-Content-Type-Options": "nosniff",
	};
	if (!isInlineRaster) {
		headers["Content-Disposition"] = "attachment";
	}
	return new Response(new Uint8Array(blob.bytes), {
		status: 200,
		headers,
	});
}
