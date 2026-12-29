import type { CurriculumSourceContextMode } from "@/src/core";
import {
	attachLocalPathCurriculumSource,
	attachUploadedCurriculumSource,
	attachUrlCurriculumSource,
	CurriculumSourceError,
	getCurriculumSnapshot,
} from "@/src/server";

export async function GET(
	_req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	const snapshot = getCurriculumSnapshot(id);
	if (!snapshot) return Response.json({ error: "Curriculum not found." }, { status: 404 });
	return Response.json({ sources: snapshot.sources });
}

export async function POST(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	const contentType = req.headers.get("content-type") ?? "";
	try {
		if (contentType.toLowerCase().includes("multipart/form-data")) {
			const attachment = await attachUploadedCurriculumSource(id, req, req.signal);
			return Response.json({ attachment }, { status: 201 });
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
		const contextMode: CurriculumSourceContextMode =
			rec.contextMode === "off" || rec.contextMode === "full" ? rec.contextMode : "summary";

		if (typeof rec.localPath === "string" && rec.localPath.trim()) {
			const attachment = await attachLocalPathCurriculumSource(id, rec.localPath.trim(), contextMode, req.signal);
			return Response.json({ attachment }, { status: 201 });
		}
		if (typeof rec.url === "string" && rec.url.trim()) {
			const attachment = await attachUrlCurriculumSource(id, rec.url.trim(), contextMode, req.signal);
			return Response.json({ attachment }, { status: 201 });
		}
		return Response.json(
			{ error: "Provide a multipart file upload, { url }, or desktop { localPath }." },
			{ status: 400 },
		);
	} catch (err) {
		if (err instanceof CurriculumSourceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
