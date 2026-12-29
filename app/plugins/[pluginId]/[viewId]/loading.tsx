import { RoomLoadingShell } from "@/components/room-loading-shell";

export default function PluginLoading() {
	return <RoomLoadingShell label="Opening the room…" testId="plugin-loading-shell" />;
}
