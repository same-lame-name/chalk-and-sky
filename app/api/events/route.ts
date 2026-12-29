/**
 * THE NOTIFICATION CHANNEL ROUTE (push-architecture slice 1, 2026-10-02):
 * one SSE connection per open window over the core event bus.
 */
import { eventsResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(req: Request): Response {
	return eventsResponse(req);
}
