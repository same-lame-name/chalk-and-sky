import {
	chainsForSelection,
	formatChainLine,
	newGraphContextMessage,
	resolveSettings,
	type GraphContextPick,
} from "@/src/core";
import { createDraftCurriculum, isTurnRunning, listCurricula, readSettingsRecordCached, stores } from "@/src/server";

export async function GET(): Promise<Response> {
	const curricula = listCurricula().map((c) => ({
		...c,
		busy: isTurnRunning(c.architectChatId),
	}));
	const spacedRevisits = resolveSettings(readSettingsRecordCached() ?? null).curricula.spacedRevisits;
	return Response.json({ curricula, spacedRevisits });
}

export async function POST(req: Request): Promise<Response> {
	let body: Record<string, unknown> = {};
	const text = await req.text().catch(() => "");
	if (text.trim()) {
		try {
			const parsed: unknown = JSON.parse(text);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
			}
			body = parsed as Record<string, unknown>;
		} catch {
			return Response.json({ error: "Malformed JSON body." }, { status: 400 });
		}
	}
	const title = typeof body.title === "string" ? body.title : undefined;
	const goal = typeof body.goal === "string" ? body.goal : undefined;
	// Birth settings stamp automatically from `effectiveSettings().curricula.model` (which falls back to `models.strong`).
	const snapshot = createDraftCurriculum({ title, goal });

	// Preserve picked Your Sky ideas as message[0] graph-context marker (identical to POST /api/chats).
	const rawPicks = (body.graphContext as { propositions?: unknown } | undefined)?.propositions;
	const picks: GraphContextPick[] = Array.isArray(rawPicks)
		? rawPicks
				.filter(
					(p): p is GraphContextPick =>
						typeof p === "object" &&
						p !== null &&
						typeof (p as GraphContextPick).id === "string" &&
						typeof (p as GraphContextPick).name === "string" &&
						typeof (p as GraphContextPick).statement === "string",
				)
				.slice(0, 64)
		: [];
	if (picks.length > 0) {
		const byId = new Map(stores.graphStore.readNodes().map((n) => [n.id, n]));
		const pickedNodes = picks.map((p) => byId.get(p.id)).filter((n) => n !== undefined);
		const chainLines = chainsForSelection(pickedNodes, stores.graphStore.readChains()).map((c) =>
			formatChainLine(c, Object.fromEntries(byId)),
		);
		stores.chatStore.saveMessages(snapshot.curriculum.architectChatId, [
			newGraphContextMessage(picks, chainLines),
		]);
	}

	return Response.json(snapshot, { status: 201 });
}
