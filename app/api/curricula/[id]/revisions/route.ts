import { getCurriculumSnapshot, listCurriculumRevisions } from "@/src/server";

export async function GET(
	_req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	if (!getCurriculumSnapshot(id)) {
		return Response.json({ error: "Curriculum not found." }, { status: 404 });
	}
	return Response.json({ revisions: listCurriculumRevisions(id) });
}
