import { CurriculumError, startUnitSession } from "@/src/server";

export async function POST(
	req: Request,
	ctx: { params: Promise<{ id: string; unitId: string }> },
): Promise<Response> {
	const { id, unitId } = await ctx.params;
	let problemId: string | null = null;
	let fresh = false;
	const text = await req.text().catch(() => "");
	if (text.trim()) {
		try {
			const parsed: unknown = JSON.parse(text);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
			}
			const raw = (parsed as { problemId?: unknown; fresh?: unknown }).problemId;
			if (typeof raw === "string" && raw.trim()) problemId = raw.trim();
			fresh = (parsed as { fresh?: unknown }).fresh === true;
		} catch {
			return Response.json({ error: "Malformed JSON body." }, { status: 400 });
		}
	}
	try {
		const result = startUnitSession({
			curriculumId: id,
			unitId,
			role: "practice",
			resumeExisting: !fresh,
			problemId,
		});
		return Response.json(
			{
				chatId: result.chat.id,
				resumed: result.resumed,
				suggestedOpeningPrompt: result.suggestedOpeningPrompt,
			},
			{ status: result.resumed ? 200 : 201 },
		);
	} catch (err) {
		if (err instanceof CurriculumError) {
			return Response.json({ error: err.message }, { status: err.status });
		}
		throw err;
	}
}
