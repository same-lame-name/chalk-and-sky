/**
 * Pure session-model types, wire SSE parser, and optimistic-message matching helpers.
 */
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type {
	LhMarkerMessage,
	LhMessage,
	LhViewMessage,
	PluginProblemSubmissionState,
	PluginQuestionAnswerState,
	SessionPricing,
	TurnUsage,
} from "../../src/core/index.ts";

export interface PluginProblemAvailability { problemId: string; status: "available" | "unavailable" }
export interface PluginProblemDraft { submission: PluginProblemSubmissionState; thinking: string }
export interface PluginQuestionAvailability { questionId: string; status: "available" | "unavailable" }
/** Transient UI-only preview anchored on the Board from evaluation start until canonical
 *  adoption (or error/abort) so the submitted card never collapses to 0 px across POST -> readRecord(). */
export interface PendingSubmissionPreview {
	readonly kind: "question" | "problem";
	readonly label: string;
	readonly language?: string;
	readonly code?: string;
	readonly thinking?: string;
	readonly problemId?: string;
	readonly attemptNumber?: number;
	/** Deterministic DOM anchor (`<problemId>:<attemptNumber>`) shared by pending preview and settled card. */
	readonly anchorKey?: string;
}
export interface SessionRecordSnapshot {
	pluginProblemAvailability?: PluginProblemAvailability;
	messages: LhMessage[];
	oldestSeq?: number | null;
	hasMore?: boolean;
	totalMessages?: number;
	turnError?: string;
	pluginQuestionAvailability?: PluginQuestionAvailability;
	turnInFlight?: boolean;
	turns?: TurnUsage[];
	pricing?: SessionPricing;
}
export interface SessionRecordReadOptions {
	adoption?: "replace" | "append" | "none";
	signal?: AbortSignal;
	/** Local React cancellation must be checked after the complete body read. */
	isCurrent?: () => boolean;
	/** Internal pre-replay/terminal reads may replace while status is busy. */
	allowInFlight?: boolean;
	recoveringDrop?: boolean;
	/** Preserve reattach's existing non-OK-record replay fallback. */
	tolerateHttpFailure?: boolean;
	/** Synchronous hook invoked immediately before canonical adoption commits into
	 *  local state so TranscriptViewportController can lock the live Reading Anchor
	 *  on the exact render tick that replaces optimistic IDs. */
	onBeforeAdopt?: () => void;
	/** Preserve the current tail-sliced window start (`this.base[0]`) instead of
	 *  silently prepending unloaded earlier history above the reader's viewport. */
	preserveWindowStart?: boolean;
	/** Explicitly expand to the full server record (e.g. "Jump to latest" from an
	 *  earlier passage), clearing any active tail-window slice. */
	fullHistory?: boolean;
	/** Optional bounded tail limit sent as `?tailLimit=<n>` on `/api/chats/[id]`. */
	tailLimit?: number;
}
export interface PluginQuestionDraft { answer: PluginQuestionAnswerState; thinking: string; readingThinking: string }
export type SessionStatus = "ready" | "submitted" | "streaming" | "error";

/** How often to poll turnInFlight while a racing turn runs (409 retry). */
export const TURN_POLL_MS = 500;
/** Give up waiting (a wake turn can run long) and surface the 409. */
export const TURN_WAIT_MAX_MS = 30_000;
export const STREAM_DROPPED = "The connection dropped before the turn completed.";

export interface SessionModelDeps {
	/** Injectable fetch (tests); defaults to the global. */
	fetch?: typeof globalThis.fetch;
	/** Injectable retry timing (tests). */
	pollMs?: number;
	waitMaxMs?: number;
}

export interface SessionState {
	pluginProblemAvailability?: PluginProblemAvailability;
	messages: LhViewMessage[];
	nativeMessages: LhMessage[];
	canonicalMessages: LhMessage[];
	/** Server-read history only; optimistic bubbles are not delivery proof. */
	hasConfirmedConversation: boolean;
	/** Completed conversation usage; null after compaction or before first usage. */
	contextTokens: number | null;
	status: SessionStatus;
	/** Local submission with optional grading/processing, awaiting its POST response. */
	evaluating: boolean;
	/** Transient UI-only preview of the evaluating submission (persists through POST -> canonical adoption). */
	pendingSubmissionPreview: PendingSubmissionPreview | null;
	reconciliation: "ready" | "syncing" | "failed";
	pluginQuestionAvailability?: PluginQuestionAvailability;
	error: { message: string } | null;
	/** Steers sent but not yet drained (composer steering, 2026-10-03). */
	steerQueue: SteerQueueItem[];
}

/** One queued composer steer: the client-minted id (the upsert key) + text. */
export interface SteerQueueItem {
	id: string;
	text: string;
}

export interface SessionWindowMetadata {
	oldestSeq: number;
	hasMore: boolean;
	totalMessages?: number;
}

export interface SessionModelOptions extends SessionModelDeps {
	chatId: string;
	initialMessages: LhMessage[];
	/** True when `initialMessages` is an SSR tail slice with older unloaded messages. */
	initialHasMore?: boolean;
	/** Absolute sequence index of `initialMessages[0]` when tail-sliced. */
	initialOldestSeq?: number;
	/** Retained, memory-only server failure when reopening a session. */
	initialError?: string;
	/** SSR-seeded availability for an active plugin question (eliminates cold-load waterfall & CLS). */
	initialPluginQuestionAvailability?: PluginQuestionAvailability;
	/** SSR-seeded availability for an active plugin practice problem (eliminates cold-load waterfall & CLS). */
	initialPluginProblemAvailability?: PluginProblemAvailability;
	/** Fires on every state change (the hook re-renders). */
	onChange?: () => void;
	/** Fires when windowed adoption updates `oldestSeq` / `hasMore` metadata. */
	onWindowMetadata?: (meta: SessionWindowMetadata) => void;
	/** The reattach settled terminal (turn-settled): no turn running, the
	 *  record is current — the caller refetches it. */
	onReattachSettled?: () => void;
}

/** Mark transport failures without confusing JSON/application bugs with drops. */
export class StreamReadError extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
	}
}

let localSeq = 0;
export function localId(): string {
	return `c_${Date.now().toString(36)}_${(localSeq++).toString(36)}`;
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(t);
				reject(new DOMException("Aborted", "AbortError"));
			},
			{ once: true },
		);
	});
}

/** Wire events; return true ONLY for the explicit completion marker. */
export async function* sseEvents(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<Record<string, unknown>, boolean> {
	const decoder = new TextDecoder();
	let buf = "";
	for (;;) {
		let chunk: ReadableStreamReadResult<Uint8Array>;
		try { chunk = await reader.read(); }
		catch (err) { throw new StreamReadError(err); }
		const { done, value } = chunk;
		if (done) return false;
		buf += decoder.decode(value, { stream: true });
		for (;;) {
			const end = buf.indexOf("\n\n");
			if (end === -1) break;
			const event = buf.slice(0, end);
			buf = buf.slice(end + 2);
			const dataLine = event.split("\n").find((l) => l.startsWith("data: "));
			if (!dataLine) continue;
			const data = dataLine.slice("data: ".length);
			if (data === "[DONE]") return true;
			yield JSON.parse(data) as Record<string, unknown>;
		}
	}
}

/** The dangling question call's tool name (the optimistic answer result's toolName). */
export function pendingCallTool(messages: readonly LhMessage[], toolCallId: string): string | null {
	for (let mi = messages.length - 1; mi >= 0; mi--) {
		const m = messages[mi]!;
		if (m.role !== "assistant") continue;
		for (let bi = m.content.length - 1; bi >= 0; bi--) {
			const block = m.content[bi]!;
			if (block.type === "toolCall" && block.id === toolCallId) return block.name;
		}
	}
	return null;
}

function sameDetails(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Has the record ABSORBED this optimistic tail entry? Only `c_` entries are ever
 * absorbed (live turn content is never dropped).
 */
export function absorbed(m: LhMessage, record: readonly LhMessage[]): boolean {
	if (typeof m.id !== "string" || !m.id.startsWith("c_")) return false;
	const role = (m as { role?: string }).role;
	if (role === "user") {
		const content = (m as { content?: unknown }).content;
		return record.some(
			(r) =>
				(r as { role?: string }).role === "user" &&
				(Array.isArray(content)
					? sameDetails((r as { content?: unknown }).content, content)
					: (r as { content?: unknown }).content === content),
		);
	}
	if (role === "toolResult") {
		const toolCallId = (m as ToolResultMessage).toolCallId;
		return record.some(
			(r) =>
				(r as { role?: string }).role === "toolResult" &&
				(r as ToolResultMessage).toolCallId === toolCallId,
		);
	}
	if (role === "custom") {
		const marker = m as LhMarkerMessage;
		return record.some(
			(r) =>
				(r as { role?: string }).role === "custom" &&
				(r as LhMarkerMessage).customType === marker.customType &&
				sameDetails((r as LhMarkerMessage).details, marker.details),
		);
	}
	return false;
}

/** The indicator's fold (pure): a queued steer stays visible until its id lands in messages. */
export function visibleQueuedSteers(
	queue: readonly SteerQueueItem[],
	messages: readonly LhMessage[],
): SteerQueueItem[] {
	const ids = new Set(messages.map((m) => (m as { id?: string }).id));
	return queue.filter((s) => !ids.has(s.id));
}
