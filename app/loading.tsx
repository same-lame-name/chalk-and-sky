import { RoomLoadingShell } from "@/components/room-loading-shell";

export default function RootLoading() {
	return <RoomLoadingShell label="Opening the room…" testId="route-loading-shell" />;
}
