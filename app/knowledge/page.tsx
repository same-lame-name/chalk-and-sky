import { GraphView } from "@/components/graph-view";
import { MinimalHome } from "@/components/home/minimal-home";
import { RoomArrivalCurtain } from "@/components/room-loading-shell";
import { SidebarToggle } from "@/components/sidebar";
import { resolveSettings } from "@/src/core";
import { graphView, readSettingsRecordCached, resolveCanonicalNodeId } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * What you know (/knowledge) — dedicated full interactive constellation view
 * (MVP1 Iteration 1). Separates interactive sky exploration & editing from the
 * calm sidereal-drifting Home threshold at `/`.
 */
export default async function KnowledgePage({
	searchParams,
}: {
	searchParams?: Promise<{ highlightChat?: string; since?: string; focus?: string }>;
}) {
	const params = searchParams ? await searchParams : undefined;
	const highlightChat = typeof params?.highlightChat === "string" && params.highlightChat.trim() ? params.highlightChat.trim() : undefined;
	const highlightSince = typeof params?.since === "string" && params.since.trim() ? params.since.trim() : undefined;
	const rawFocus = typeof params?.focus === "string" && params.focus.trim() ? params.focus.trim() : undefined;
	const initialFocusNodeId = rawFocus ? resolveCanonicalNodeId(rawFocus) : undefined;
	const record = readSettingsRecordCached();
	const rendering = resolveSettings(record ?? null).graph.rendering;
	const initialSnapshot = rendering ? graphView() : undefined;
	return (
		<div className="relative h-dvh">
			<RoomArrivalCurtain label="Opening your Sky…" />
			<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />
			<div className="absolute inset-0">
				{rendering ? (
					<GraphView
						initialSnapshot={initialSnapshot}
						initialHighlightChat={highlightChat}
						initialHighlightSince={highlightSince}
						initialFocusNodeId={initialFocusNodeId}
					/>
				) : (
					<MinimalHome />
				)}
			</div>
			<header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-2 px-3 py-2">
				<div className="pointer-events-auto flex items-center gap-1.5">
					<SidebarToggle />
				</div>
			</header>
		</div>
	);
}
