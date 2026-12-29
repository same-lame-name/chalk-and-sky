import { probeAppCapabilities } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
	const capabilities = await probeAppCapabilities();
	return Response.json(capabilities, {
		headers: {
			"Cache-Control": "no-store",
		},
	});
}
