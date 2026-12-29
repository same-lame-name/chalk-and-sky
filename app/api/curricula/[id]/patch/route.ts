import { CurriculumError, resolvePendingCurriculumPatch } from "@/src/server";

export async function POST(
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
	const action = (body as { action?: unknown }).action;
	if (action !== "apply" && action !== "discard") {
		return Response.json({ error: 'action must be "apply" or "discard".' }, { status: 400 });
	}
	try {
		const snapshot = resolvePendingCurriculumPatch(id, action);
		return Response.json(snapshot);
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
