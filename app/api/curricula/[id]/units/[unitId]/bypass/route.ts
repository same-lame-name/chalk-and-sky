import { bypassCurriculumUnit, CurriculumError } from "@/src/server";

export async function POST(
	_req: Request,
	ctx: { params: Promise<{ id: string; unitId: string }> },
): Promise<Response> {
	const { id, unitId } = await ctx.params;
	try {
		const unit = bypassCurriculumUnit(id, unitId);
		return Response.json({ unit });
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
