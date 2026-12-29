import { convertUploadedDocument } from "@/src/server";

export async function POST(request: Request): Promise<Response> {
	const result = await convertUploadedDocument(request, request.signal);
	if (!result.ok) {
		return Response.json({ error: result.error }, { status: result.status });
	}
	return Response.json(result.data);
}
