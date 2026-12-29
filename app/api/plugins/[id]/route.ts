import { pluginTransport, unblockDeliveries } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
	const res = await pluginTransport.setEnabled((await context.params).id, request);
	if (res.ok) unblockDeliveries({ reason: "plugin_disabled" });
	return res;
}
