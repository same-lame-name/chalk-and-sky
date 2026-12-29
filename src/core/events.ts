/**
 * Live app notifications for turn, job, record and availability changes.
 * Consumers fetch authoritative state after a notification and refetch on
 * reconnect when a gap exceeds the in-memory ring buffer or the server
 * restarts (epoch change). The plugin-message channel additionally carries
 * plugin-scoped JSON data with the same bounded live-replay semantics.
 */
import { randomBytes } from "node:crypto";

/** Ephemeral native tool execution activity emitted during an in-flight turn
 *  (e.g. Antigravity ACP `tool_call` / `tool_call_update` for non-bridged tools).
 *  Carries only safe metadata (never full OS paths or raw command strings). */
export interface TurnActivityEvent {
	chatId: string;
	id: string;
	kind: string;
	name?: string;
	path?: string;
	status: "running" | "done" | "error";
}

/** The core event vocabulary plus the namespaced plugin extension channel. */
export interface ServerEvents {
	/** A native conversation turn began server-side, including sends, wake
	 * turns and turns initiated from another window. */
	"turn-started": { chatId: string };
	/** Ephemeral live tool activity for an in-flight turn (e.g., native ACP calls). */
	"turn-activity": TurnActivityEvent;
	/** A turn settled after turn persistence. Refetch the saved record; this
	 * does not mean asynchronous extraction or background work has completed. */
	"turn-settled": { chatId: string };
	/** A job record changed (dispatch, progress, settle, abort, recovery).
	 *  chatId when known — consumers that own one chat filter on it. */
	"jobs-changed": { chatId?: string };
	/** An extraction run changed phase (activity dock). */
	"activity-changed": Record<string, never>;
	/** The session list changed (create, delete, title). */
	"chats-changed": { chatId?: string; title?: string };
	/** Source inventory, display names, or organizational folders changed. */
	"sources-changed": Record<string, never>;
	/** Web subscription state changed. No account or credential data on the bus. */
	"subscriptions-changed": Record<string, never>;
	/** A chat's record changed WITHOUT a turn (the silent dismissal write).
	 *  Same notify-then-fetch contract as the turn events: open views of
	 *  the chat refetch and adopt the durable record. */
	"record-changed": { chatId: string };
	/** Context compaction started or finished for this chat. While running is
	 * true, the server gates model interaction and the client disables related
	 * composer/dock submission. This is live state, not a persisted marker. */
	"compaction-changed": { chatId: string; running: boolean };
	/** A side conversation changed. Notify-then-fetch: open views refetch
	 *  GET /api/chats/:id/side-chats. Closing never deletes it. */
	"side-chats-changed": { chatId: string };
	/** Plugin availability/lifecycle changed; refetch installed packages. */
	"plugins-changed": Record<string, never>;
	/** Live-only, plugin-scoped notifications. Reconnect requires snapshot resync. */
	"plugin-message": { pluginId: string; topic: string; data?: unknown };
	/** Pending interactive Antigravity ACP permission prompt queue changed for a chat. */
	"acp-permission-changed": { chatId: string };
	/** Sky knowledge graph mutated (e.g., node merge, deletion, manual edit). */
	"graph-changed": { reason?: string; sourceId?: string; targetId?: string };
	/** A curriculum, its units, sources, or staged patch changed. */
	"curriculum-changed": { curriculumId?: string };
	/** Hybrid vector embeddings rebuild/indexing progress or status changed. */
	"embeddings-changed": {
		status: "idle" | "running" | "done" | "error";
		processed?: number;
		total?: number;
		modelId?: string;
		error?: string;
	};
}

export type ServerEventType = keyof ServerEvents;

/** The vocabulary's runtime names — the client wires one listener per
 *  name (types are erased; this list is the single source of truth for
 *  what the SSE channel can carry). */
export const SERVER_EVENT_TYPES = [
	"turn-started",
	"turn-activity",
	"turn-settled",
	"jobs-changed",
	"activity-changed",
	"chats-changed",
	"sources-changed",
	"subscriptions-changed",
	"record-changed",
	"compaction-changed",
	"side-chats-changed",
	"plugins-changed",
	"plugin-message",
	"acp-permission-changed",
	"graph-changed",
	"curriculum-changed",
	"embeddings-changed",
] as const satisfies readonly ServerEventType[];

/** One notification: distribute over the vocabulary so narrowing `type`
 * actually narrows its payload (including plugin-scoped messages). */
export type ServerEvent<K extends ServerEventType = ServerEventType> = {
	[T in K]: { type: T } & ServerEvents[T];
}[K];

export type ServerEventListener = (event: ServerEvent, id?: number) => void;

export interface EventLogEntry {
	id: number;
	event: ServerEvent;
}

interface EventLogState {
	epoch: string;
	seq: number;
	ring: EventLogEntry[];
}

const EVENT_RING_CAPACITY = 256;

interface LhEventsGlobal {
	__lhEventBus?: Set<ServerEventListener>;
	__lhEventLog?: EventLogState;
}

/** The shared listener set — globalThis-backed so every Next module entry
 *  (and every layer) sees ONE bus. */
function listeners(): Set<ServerEventListener> {
	const g = globalThis as typeof globalThis & LhEventsGlobal;
	return (g.__lhEventBus ??= new Set());
}

function eventLog(): EventLogState {
	const g = globalThis as typeof globalThis & LhEventsGlobal;
	return (g.__lhEventLog ??= {
		epoch: randomBytes(6).toString("hex"),
		seq: 0,
		ring: [],
	});
}

export function eventBusState(): { epoch: string; seq: number } {
	const log = eventLog();
	return { epoch: log.epoch, seq: log.seq };
}

/** Replay events strictly after `lastSeq` from the bounded ring buffer.
 *  Returns `{ ok: false }` if the client fell behind the ring or comes from
 *  a future/stale sequence (e.g. after server restart). */
export function replayEventsSince(lastSeq: number): { ok: true; events: EventLogEntry[] } | { ok: false } {
	const log = eventLog();
	if (!Number.isInteger(lastSeq) || lastSeq < 0 || lastSeq > log.seq) return { ok: false };
	if (lastSeq === log.seq) return { ok: true, events: [] };
	const oldest = log.ring[0];
	if (!oldest || lastSeq < oldest.id - 1) return { ok: false };
	return { ok: true, events: log.ring.filter((entry) => entry.id > lastSeq) };
}

/** Listen. Returns the unsubscribe function — the SSE route's cancel and
 *  any test cleanup call it; a dropped listener leaks nothing. */
export function subscribe(listener: ServerEventListener): () => void {
	const set = listeners();
	set.add(listener);
	return () => set.delete(listener);
}

/** Notify every listener and append to the bounded replay ring buffer. */
export function emit<K extends ServerEventType>(type: K, payload: ServerEvents[K]): void {
	const log = eventLog();
	const id = ++log.seq;
	const event = { type, ...payload } as ServerEvent;
	log.ring.push({ id, event });
	if (log.ring.length > EVENT_RING_CAPACITY) {
		log.ring.splice(0, log.ring.length - EVENT_RING_CAPACITY);
	}
	// Snapshot: a listener that unsubscribes (or subscribes) mid-emit must
	// not mutate the set under iteration.
	for (const listener of [...listeners()]) {
		try {
			listener(event, id);
		} catch (err) {
			console.error(`[events] listener failed on ${type}:`, err);
		}
	}
}
