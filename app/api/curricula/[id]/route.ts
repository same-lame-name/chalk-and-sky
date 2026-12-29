import type { CurriculumStatus } from "@/src/core";
import {
	CurriculumError,
	deleteCurriculumById,
	getCurriculumDeletionImpact,
	getCurriculumSnapshot,
	updateCurriculumMetadata,
} from "@/src/server";

const VALID_STATUSES = new Set<CurriculumStatus>(["draft", "active", "completed", "archived"]);

export async function GET(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	const url = new URL(req.url);
	if (url.searchParams.get("deletionImpact") === "1") {
		const impact = getCurriculumDeletionImpact(id);
		if (!impact) return Response.json({ error: "Curriculum not found." }, { status: 404 });
		return Response.json(impact);
	}
	const snapshot = getCurriculumSnapshot(id);
	if (!snapshot) return Response.json({ error: "Curriculum not found." }, { status: 404 });
	return Response.json(snapshot);
}

export async function PATCH(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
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
	const patch: { title?: string; goal?: string; status?: CurriculumStatus } = {};
	if (typeof rec.title === "string") {
		if (!rec.title.trim()) return Response.json({ error: "title cannot be empty." }, { status: 400 });
		patch.title = rec.title;
	}
	if (typeof rec.goal === "string") patch.goal = rec.goal;
	if (rec.status !== undefined) {
		if (typeof rec.status !== "string" || !VALID_STATUSES.has(rec.status as CurriculumStatus)) {
			return Response.json({ error: "Invalid curriculum status." }, { status: 400 });
		}
		patch.status = rec.status as CurriculumStatus;
	}
	try {
		const curriculum = updateCurriculumMetadata(id, patch);
		return Response.json({ curriculum });
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}

export async function DELETE(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	let deleteSessions = false;
	let deleteSkyNodes = false;
	try {
		const text = await req.text();
		if (text.trim()) {
			const parsed = JSON.parse(text) as Record<string, unknown>;
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				deleteSessions = parsed.deleteSessions === true;
				deleteSkyNodes = parsed.deleteSkyNodes === true;
			}
		}
	} catch {
		return Response.json({ error: "Malformed JSON body." }, { status: 400 });
	}
	try {
		const deleted = await deleteCurriculumById(id, { deleteSessions, deleteSkyNodes });
		if (!deleted) return Response.json({ error: "Curriculum not found." }, { status: 404 });
		return Response.json({ ok: true });
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
