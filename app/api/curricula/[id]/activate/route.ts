import { activateDraftCurriculum, CurriculumError } from "@/src/server";

export async function POST(
	_req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	try {
		const snapshot = activateDraftCurriculum(id);
		return Response.json(snapshot);
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
