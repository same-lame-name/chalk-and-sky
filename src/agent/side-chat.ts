/**
 * The SIDE-QUESTION model call: #487's tool-less streamed generation,
 * using the session's conversation model. No agent loop, no tools, no
 * session identity — a Claude Code call without a session id never retains
 * or reuses the lesson's live CLI process.
 *
 * Instructions (`P-WS1`): delegates directly to `resolveLayeredPromptTexts("side-chat", ...)`
 * so Side-Chat shares one canonical 4-layer composition, override, persona, and
 * conditional gating engine (`sideParentKind`, `richCodeBlocksEnabled`) with
 * every other foreground room.
 */

import { randomUUID } from "node:crypto";
import { normalizeContext, type AssistantMessage, type Message, type Usage } from "@earendil-works/pi-ai";
import { backgroundCaptureStream, createBackgroundCapture } from "./background-capture.ts";
import { providerEventObserver } from "./provider-events.ts";
import type { SideModelTurn } from "../core/side-chat.ts";
import { nativeInlineImageContent } from "../core/native-messages.ts";
import { CLAUDE_CODE_PROVIDER } from "./claude-code/constants.ts";
import type { PersonaDefinition } from "../core/personas.ts";
import type { PromptCompositionContext } from "../core/prompt-segments.ts";
import type { PiEngine } from "./models.ts";
import { resolveLayeredPromptTexts } from "./prompt-segments.ts";

/** The side model's system prompt, composed fresh per call through the
 *  canonical 4-layer prompt engine (honoring prompt overrides, Layer 3
 *  Persona voice overlays, `sideParentKind`, and `richCodeBlocksEnabled`). */
export function composeSideChatInstructions(
	switches: Record<string, boolean> = {},
	persona?: PersonaDefinition,
	promptContext?: PromptCompositionContext,
): string {
	return resolveLayeredPromptTexts("side-chat", switches, persona, { promptContext }).join("\n\n---\n\n");
}

export interface SideAnswerResult {
	/** The answer text (partial when stopped or failed). */
	text: string;
	/** Present when the provider reported usage (also on failures). */
	usage?: Usage;
	/** How the call ended. */
	outcome: "done" | "aborted" | "error";
	/** The provider's failure text (outcome "error"). */
	errorMessage?: string;
}

function textOf(message: AssistantMessage): string {
	return message.content
		.filter((c): c is { type: "text"; text: string } => c.type === "text")
		.map((c) => c.text)
		.join("");
}

/**
 * Stream one side answer. `onText` receives the FULL text so far on every
 * text delta (replace, never append — the same slot discipline as the
 * turn stream). Never throws for provider failures or aborts: the outcome
 * says how it ended and `text` keeps whatever arrived.
 */
export async function streamSideAnswer(opts: {
	engine: PiEngine;
	instructions: string;
	turns: readonly SideModelTurn[];
	signal?: AbortSignal;
	onText?: (text: string) => void;
	/** Owning chat ID used to derive isolated per-thread `sessionId` (`side:${chatId}:${threadId}`). */
	chatId?: string;
	/** Side-chat thread ID isolating prompt caches and warm ACP sessions per thread (WS-6 P-28). */
	threadId?: string;
	runId?: string;
}): Promise<SideAnswerResult> {
	const now = Date.now();
	const messages: Message[] = opts.turns.map((turn) =>
		turn.role === "user"
			? { role: "user", content: nativeInlineImageContent(turn.text, turn.images), timestamp: now }
			: ({
					role: "assistant",
					content: [{ type: "text", text: turn.text }],
					api: opts.engine.model.api,
					provider: opts.engine.model.provider,
					model: opts.engine.model.id,
					usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					stopReason: "stop",
					timestamp: now,
				} as AssistantMessage),
	);
	let text = "";
	let failure: unknown;
	const capture = createBackgroundCapture({ role: "sideQuestion", runId: opts.runId ?? randomUUID(), sourceId: opts.chatId });
	const providerEvents = opts.chatId ? providerEventObserver(opts.chatId, "sideQuestion") : undefined;
	// Isolate per (chatId, threadId) so parallel side threads never thrash each other's
	// prompt_cache_key, AND enable warm ACP continuation on Antigravity (still keeping
	// Claude Code CLI undefined so it never spawns/holds an extra CLI child process).
	const sessionId =
		opts.chatId && opts.engine.model.provider !== CLAUDE_CODE_PROVIDER
			? opts.threadId
				? `side:${opts.chatId}:${opts.threadId}`
				: `side:${opts.chatId}`
			: undefined;
	try {
		const stream = backgroundCaptureStream(opts.engine.streamFn, capture)(opts.engine.model, normalizeContext({ systemPrompt: opts.instructions, messages, tools: [] }), {
			signal: opts.signal,
			reasoning: opts.engine.level === "off" ? undefined : opts.engine.level,
			...(sessionId ? { sessionId } : {}),
			...(providerEvents ? { onProviderStreamEvent: providerEvents } : {}),
		});
		for await (const event of stream) {
			if (event.type === "text_delta" || event.type === "text_end") {
				const next = textOf(event.partial);
				if (next !== text) {
					text = next;
					opts.onText?.(text);
				}
			} else if (event.type === "done") {
				capture?.reply(event.message);
				return { text: textOf(event.message) || text, usage: event.message.usage, outcome: "done" };
			} else if (event.type === "error") {
				capture?.reply(event.error);
				failure = new Error(event.error.errorMessage ?? event.reason);
				const partial = textOf(event.error) || text;
				if (event.reason === "aborted") return { text: partial, usage: event.error.usage, outcome: "aborted" };
				return { text: partial, usage: event.error.usage, outcome: "error", errorMessage: event.error.errorMessage ?? "The model call failed." };
			}
		}
		failure = new Error("The model stream ended without a result.");
		return { text, outcome: "error", errorMessage: (failure as Error).message };
	} catch (err) {
		failure = err;
		if (opts.signal?.aborted) return { text, outcome: "aborted" };
		return { text, outcome: "error", errorMessage: err instanceof Error ? err.message : String(err) };
	} finally {
		capture?.finish(failure);
	}
}
