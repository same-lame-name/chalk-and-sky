import { SettingsRouteView } from "@/components/settings/settings-route-view";
import { compactionInFlight, isTurnRunning, listChats, readSettingsRecordCached } from "@/src/server";
import { resolveSettings, slotsConfigured, type ChatListItem } from "@/src/core";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
	const record = readSettingsRecordCached();
	const rendering = resolveSettings(record ?? null).graph.rendering;
	const chats: ChatListItem[] = listChats({ limit: 50 }).map((c) => ({
		...c,
		busy: isTurnRunning(c.id),
		compacting: compactionInFlight(c.id),
	}));
	return (
		<SettingsRouteView
			initialConfigured={slotsConfigured(record?.models)}
			rendering={rendering}
			hasRecent={chats.length > 0}
			initialChats={chats}
			initialNowMs={Date.now()}
			initialModels={record?.models}
		/>
	);
}
