"use client";

/**
 * THE NOTIFICATION CHANNEL'S CLIENT HALF (push-architecture slice 3 + Phase 2):
 * ONE EventSource("/api/events") per open window, held for the window's lifetime.
 *
 * Phase 2 resync discipline:
 *  - The initial `onopen` does NOT fire `useServerResync()` — every mounted
 *    consumer already fetched or SSR-hydrated its initial truth. (Previously,
 *    the initial `onopen` fired 25–30s after page load and launched a 12-request
 *    resync storm.)
 *  - Reconnects replay missed frames cleanly via `Last-Event-ID`; `useServerResync()`
 *    fires ONLY on genuine reconnect gaps (`event: resync-required`), server
 *    restarts (`ready.epoch` changed), or legacy sources without `ready` frames.
 */
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { SERVER_EVENT_TYPES, type ServerEventType, type ServerEvents } from "@/src/core";

/** The minimal source surface the provider consumes — EventSource behind
 *  this in production, fakes in tests. */
export interface NotifySource {
	close(): void;
	onOpen(cb: () => void): void;
	onEvent(name: string, cb: (data: string) => void): void;
}

export function openEventsChannel(): NotifySource {
	const es = new EventSource("/api/events");
	return {
		close: () => es.close(),
		onOpen: (cb) => {
			es.onopen = () => cb();
		},
		onEvent: (name, cb) => {
			es.addEventListener(name, (ev) => cb((ev as MessageEvent).data));
		},
	};
}

/** The per-window fan-out: typed subscriptions over one source. */
export function createNotifyHub() {
	const byType = new Map<string, Set<(data: never) => void>>();
	const resyncs = new Set<() => void>();
	return {
		subscribe<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void) {
			const set = byType.get(type) ?? new Set<(data: never) => void>();
			byType.set(type, set);
			const slot = cb as unknown as (data: never) => void;
			set.add(slot);
			return () => set.delete(slot);
		},
		/** Resync callbacks: fired on reconnect gaps or server restarts — never
		 *  on the initial boot connection (consumers already loaded initial state). */
		onResync(cb: () => void) {
			resyncs.add(cb);
			return () => resyncs.delete(cb);
		},
		/** One named frame arrived: parse, fan out. */
		dispatch(name: string, raw: string) {
			const set = byType.get(name);
			if (!set) return;
			let payload: unknown;
			try {
				payload = JSON.parse(raw);
			} catch (err) {
				console.error(`[events] unparseable frame for ${name}:`, err);
				return;
			}
			for (const cb of [...set]) {
				try {
					(cb as unknown as (data: unknown) => void)(payload);
				} catch (err) {
					console.error(`[events] ${name} handler failed:`, err);
				}
			}
		},
		fireOpen() {
			for (const cb of [...resyncs]) {
				try {
					cb();
				} catch (err) {
					console.error("[events] resync handler failed:", err);
				}
			}
		},
	};
}

/** Wire one source into a hub — testable without React. Returns the disconnect. */
export function wireSource(source: NotifySource, hub: ReturnType<typeof createNotifyHub>): () => void {
	let openedOnce = false;
	let sawReadyProtocol = false;
	let lastEpoch: string | null = null;

	for (const name of SERVER_EVENT_TYPES) source.onEvent(name, (raw) => hub.dispatch(name, raw));

	source.onEvent("ready", (raw) => {
		sawReadyProtocol = true;
		try {
			const parsed = JSON.parse(raw) as { epoch?: unknown };
			if (typeof parsed.epoch === "string" && parsed.epoch.length > 0) {
				const prev = lastEpoch;
				lastEpoch = parsed.epoch;
				if (prev !== null && prev !== parsed.epoch) {
					hub.fireOpen();
				}
			}
		} catch {
			// Ignore malformed ready frame.
		}
	});

	source.onEvent("resync-required", () => {
		sawReadyProtocol = true;
		hub.fireOpen();
	});

	source.onOpen(() => {
		if (!openedOnce) {
			openedOnce = true;
			return;
		}
		// Sources supporting the `ready` + `Last-Event-ID` protocol resync via
		// `resync-required` or `ready.epoch` mismatch; legacy sources without
		// `ready` fall back to firing resync on every reconnect open.
		if (!sawReadyProtocol) {
			hub.fireOpen();
		}
	});

	return () => source.close();
}

// ── the React glue ──────────────────────────────────────────────────────────

const EventsContext = createContext<ReturnType<typeof createNotifyHub> | null>(null);

/** Transport adapters may also be mounted in isolation with an injected bridge. */
export function useNotifyHub() { return useContext(EventsContext); }

export function ServerEventsProvider({ children, connect }: { children: ReactNode; connect?: () => NotifySource }) {
	const hub = useMemo(() => createNotifyHub(), []);
	useEffect(() => wireSource((connect ?? openEventsChannel)(), hub), [hub, connect]);
	return <EventsContext.Provider value={hub}>{children}</EventsContext.Provider>;
}

/** Subscribe to one event type for this component's lifetime. */
export function useServerEvent<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerEvent requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.subscribe(type, (payload) => cbRef.current(payload));
		return () => {
			off();
		};
	}, [hub, type]);
}

/** Refetch truth on reconnect gaps or server restarts. */
export function useServerResync(cb: () => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerResync requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.onResync(() => cbRef.current());
		return () => {
			off();
		};
	}, [hub]);
}
