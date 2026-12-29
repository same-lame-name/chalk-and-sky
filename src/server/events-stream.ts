/**
 * THE NOTIFICATION CHANNEL (push-architecture slice 1 + Phase 2 replay):
 * GET /api/events is an SSE response over the core event bus — one connection
 * per open window, held open until the view goes away.
 *
 * Phase 2 fixes:
 *  - Flushes an immediate `: connected` + `retry: 3000` + `event: ready` frame
 *    in `start()` so `EventSource` enters `OPEN` in `< 5 ms` instead of sitting
 *    in `CONNECTING` for `25,000 ms` until the first `: ping` timer fires.
 *  - Stamps every event frame with monotonic `id: <seq>`.
 *  - On reconnect with `Last-Event-ID`, replays missed frames from the 256-item
 *    ring buffer; emits `event: resync-required` only when the client fell
 *    behind the buffer or reconnected across a server restart (`epoch` mismatch).
 */
import { eventBusState, replayEventsSince, subscribe, type ServerEvent } from "../core/events.ts";

function formatEventFrame(event: ServerEvent, id?: number): string {
	const { type, ...payload } = event;
	const idLine = id !== undefined ? `id: ${id}\n` : "";
	return `${idLine}event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/** One window's subscription as an SSE Response. */
export function eventsResponse(req?: Request): Response {
	const encoder = new TextEncoder();
	const rawLastId = req?.headers.get("last-event-id")?.trim();
	const parsedLastId = rawLastId && /^\d+$/.test(rawLastId) ? Number(rawLastId) : null;
	let teardown: (() => void) | undefined;

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			let closed = false;
			let heartbeat: ReturnType<typeof setInterval> | undefined;
			let unsubscribe: (() => void) | undefined;

			const stop = () => {
				if (closed) return;
				closed = true;
				unsubscribe?.();
				if (heartbeat) clearInterval(heartbeat);
			};

			const frame = (chunk: string) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					stop();
				}
			};

			// Attach FIRST, synchronously, so no live event falls between replay
			// and live subscription. Track the highest replayed id to avoid dupes.
			let lastSentId = 0;
			const bus = eventBusState();

			// Flush immediately so EventSource transitions to OPEN right away.
			frame(`retry: 3000\n: connected\nevent: ready\ndata: ${JSON.stringify(bus)}\n\n`);

			if (parsedLastId !== null) {
				const replay = replayEventsSince(parsedLastId);
				if (replay.ok) {
					for (const entry of replay.events) {
						lastSentId = entry.id;
						frame(formatEventFrame(entry.event, entry.id));
					}
				} else {
					frame(`event: resync-required\ndata: ${JSON.stringify({ reason: "gap", epoch: bus.epoch })}\n\n`);
				}
			}

			unsubscribe = subscribe((event: ServerEvent, id?: number) => {
				if (id !== undefined && id <= lastSentId) return;
				if (id !== undefined) lastSentId = id;
				frame(formatEventFrame(event, id));
			});
			heartbeat = setInterval(() => frame(": ping\n\n"), 25_000);
			heartbeat.unref?.();

			teardown = stop;
		},
		cancel() {
			teardown?.();
		},
	});
	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache, no-transform",
			"X-Accel-Buffering": "no",
		},
	});
}
