/**
 * Process-global post-turn / durable-chat-state hook registry (`B-0C` Seam 2).
 *
 * Lives in its own zero-cycle module (re-exported by `turn-stream.ts` and
 * `src/server/index.ts`) so `turn-stream.ts`, `chat-handler.ts`,
 * `dismissal-park.ts`, and `app/api/chats/[id]/dismiss/route.ts` can all
 * dispatch hooks cleanly after durable `saveMessages` / `persistTurn` writes
 * without introducing circular module dependencies.
 */
import type { ChatRecord } from "../core/contracts.ts";
import type { LhMessage } from "../core/native-messages.ts";

export interface PostTurnEvent {
	readonly chatId: string;
	readonly kind: ChatRecord["kind"];
	readonly record: ChatRecord | null;
	readonly stamped: readonly LhMessage[];
	readonly isAborted: boolean;
}

export type PostTurnHook = (event: PostTurnEvent) => void | Promise<void>;

interface PostTurnHookGlobal {
	__lhPostTurnHooks?: Set<PostTurnHook>;
}

function postTurnHooks(): Set<PostTurnHook> {
	const g = globalThis as typeof globalThis & PostTurnHookGlobal;
	return (g.__lhPostTurnHooks ??= new Set());
}

/**
 * Register a lifecycle hook invoked strictly AFTER a turn or dismissal
 * settles durably on disk. Hook errors are isolated in `try/catch` (and
 * rejected promises are caught and logged) so a hook failure never fails a
 * settled turn. Returns an unsubscribe function.
 */
export function registerPostTurnHook(fn: PostTurnHook): () => void {
	const hooks = postTurnHooks();
	hooks.add(fn);
	return () => {
		hooks.delete(fn);
	};
}

/** Dispatch all registered post-turn hooks with error isolation. Exported for hermetic tests. */
export function dispatchPostTurnHooks(event: PostTurnEvent): void {
	for (const hook of [...postTurnHooks()]) {
		try {
			const res = hook(event);
			if (res && typeof (res as Promise<void>).then === "function") {
				void (res as Promise<void>).catch((err) => {
					console.error(`[turn ${event.chatId}] async post-turn hook failed:`, err);
				});
			}
		} catch (err) {
			console.error(`[turn ${event.chatId}] post-turn hook failed:`, err);
		}
	}
}
