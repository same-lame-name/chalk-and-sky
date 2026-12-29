import type { CurriculumSourceContextMode } from "@/src/core";
import {
	CurriculumSourceError,
	detachCurriculumSource,
	relinkLocalPathCurriculumSource,
	updateCurriculumSourceContextMode,
} from "@/src/server";

export async function PATCH(
	req: Request,
	ctx: { params: Promise<{ id: string; sourceId: string }> },
): Promise<Response> {
	const { id, sourceId } = await ctx.params;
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
	try {
		if (typeof rec.relinkLocalPath === "string" && rec.relinkLocalPath.trim()) {
			const result = await relinkLocalPathCurriculumSource(id, sourceId, rec.relinkLocalPath.trim(), {
				confirmReplace: rec.confirmReplace === true,
				signal: req.signal,
			});
			if (result.status === "mismatch") {
				return Response.json({
					mismatch: true,
					existingTitle: result.existingTitle,
					pickedTitle: result.pickedTitle,
					sharedCurriculumCount: result.sharedCurriculumCount,
				});
			}
			return Response.json({
				attachment: result.attachment,
				healedCurriculumCount: result.healedCurriculumCount,
				forked: result.forked,
			});
		}
		if (rec.contextMode === "off" || rec.contextMode === "summary" || rec.contextMode === "full") {
			const attachment = updateCurriculumSourceContextMode(
				id,
				sourceId,
				rec.contextMode as CurriculumSourceContextMode,
			);
			return Response.json({ attachment });
		}
		return Response.json(
			{ error: 'Provide { contextMode: "off" | "summary" | "full" } or { relinkLocalPath }.' },
			{ status: 400 },
		);
	} catch (err) {
		if (err instanceof CurriculumSourceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}

export async function DELETE(
	_req: Request,
	ctx: { params: Promise<{ id: string; sourceId: string }> },
): Promise<Response> {
	const { id, sourceId } = await ctx.params;
	try {
		const res = detachCurriculumSource(id, sourceId);
		return Response.json(res);
	} catch (err) {
		if (err instanceof CurriculumSourceError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
