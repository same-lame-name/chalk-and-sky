import { RoomLoadingShell } from "@/components/room-loading-shell";

export default function ChatLoading() {
	return <RoomLoadingShell label="Opening the room…" testId="chat-loading-shell" />;
}
