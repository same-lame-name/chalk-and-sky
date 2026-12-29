/**
 * Native SQLite read-only `session_evidence` agent tool (`Core Curriculum Engine`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 * Concrete FTS5 search and bounded transcript reading are injected via
 * `SessionEvidenceContext` by `src/server/turn-dispatch.ts`.
 */
import { Type, type Static } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { stripChatCitationWrapper } from "../../core/chains.ts";
import { invalidInputResult, toToolResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";

export const SESSION_EVIDENCE_MAX_HITS = 8;
export const SESSION_EVIDENCE_MAX_SNIPPET_CHARS = 240;
export const SESSION_EVIDENCE_MAX_WINDOW = 6;
export const SESSION_EVIDENCE_MAX_EXCERPT_CHARS = 3_000;

export interface SessionEvidenceHit {
	readonly chatId: string;
	readonly chatTitle: string;
	readonly messageId: string;
	readonly role: string;
	readonly snippet: string;
	readonly threadId?: string;
}

export interface SessionEvidenceExcerpt {
	readonly chatId: string;
	readonly chatTitle: string;
	readonly messages: ReadonlyArray<{
		readonly messageId: string;
		readonly role: string;
		readonly text: string;
	}>;
}

export interface SessionEvidenceContext {
	readonly defaultCurriculumId?: string;
	readonly search: (params: {
		query: string;
		curriculumId?: string;
		scope?: "curriculum" | "all";
		limit: number;
		signal?: AbortSignal;
	}) => readonly SessionEvidenceHit[] | Promise<readonly SessionEvidenceHit[]>;
	readonly readExcerpt: (params: {
		chatId: string;
		aroundMessageId?: string;
		threadId?: string;
		window: number;
	}) => SessionEvidenceExcerpt | null;
}

const sessionEvidenceBaseProps = {
	action: Type.Union([Type.Literal("search"), Type.Literal("read")], {
		description: "'search' (req: query) or 'read' (req: chatId).",
	}),
	query: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "2-5 keywords (action='search')." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_EVIDENCE_MAX_HITS, description: "Max hits (1-8, default 5)." })),
	chatId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "Target chatId (action='read')." })),
	aroundMessageId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "Center message id." })),
	threadId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "Side-note threadId (action='read')." })),
	window: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_EVIDENCE_MAX_WINDOW, description: "Messages to read (1-6, default 4)." })),
};

export const sessionEvidenceInputSchema = Type.Object({
	...sessionEvidenceBaseProps,
	curriculumId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "Curriculum id filter." })),
	scope: Type.Optional(
		Type.Union([Type.Literal("curriculum"), Type.Literal("all")], {
			description: "'curriculum' (active path, default) or 'all' saved sessions.",
		}),
	),
});

export const sessionEvidenceStandaloneInputSchema = Type.Object(sessionEvidenceBaseProps);

export type SessionEvidenceInput = Static<typeof sessionEvidenceInputSchema>;

function clampText(text: string, maxChars: number): string {
	const cleaned = text.replace(/\s+/g, " ").trim();
	if (cleaned.length <= maxChars) return cleaned;
	return `${cleaned.slice(0, maxChars - 1)}…`;
}

function prepareSessionEvidenceArgs(args: unknown, schema: typeof sessionEvidenceInputSchema | typeof sessionEvidenceStandaloneInputSchema): unknown {
	const healed = healEncodedArguments(args, schema);
	if (!healed || typeof healed !== "object" || Array.isArray(healed)) return healed;
	const rec = healed as Record<string, unknown>;
	if (typeof rec.chatId === "string") {
		const parsed = stripChatCitationWrapper(rec.chatId);
		if (parsed.chatId && (parsed.chatId !== rec.chatId || (parsed.messageId && !rec.aroundMessageId))) {
			return {
				...rec,
				chatId: parsed.chatId,
				...(!rec.aroundMessageId && parsed.messageId ? { aroundMessageId: parsed.messageId } : {}),
			};
		}
	}
	return healed;
}

export function createSessionEvidenceTool(
	ctx: SessionEvidenceContext,
): AgentTool<any> {
	const schema = ctx.defaultCurriculumId ? sessionEvidenceInputSchema : sessionEvidenceStandaloneInputSchema;
	return {
		name: "session_evidence",
		label: "Check earlier sessions",
		description:
			"Search or read bounded excerpts from saved lessons, practice sittings, and side notes (search keywords first, then read only if needed).",
		parameters: schema,
		prepareArguments: (args: unknown) => prepareSessionEvidenceArgs(args, schema) as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input: SessionEvidenceInput, signal) => {
			if (input.action === "search") {
				const query = input.query?.trim();
				if (!query) {
					return invalidInputResult("session_evidence", ["action 'search' requires a non-empty query."]);
				}
				const limit = Math.max(1, Math.min(input.limit ?? 5, SESSION_EVIDENCE_MAX_HITS));
				const rawHits = await ctx.search({
					query,
					curriculumId: input.scope === "all" ? undefined : (input.curriculumId ?? ctx.defaultCurriculumId),
					scope: input.scope,
					limit,
					signal,
				});
				const hits = rawHits
					.slice(0, limit)
					.map((hit) => ({
						ref: `[chat:${hit.chatId}#${hit.messageId}]`,
						chatId: hit.chatId,
						chatTitle: hit.chatTitle,
						messageId: hit.messageId,
						...(hit.threadId ? { threadId: hit.threadId } : {}),
						role: hit.role,
						snippet: clampText(hit.snippet, SESSION_EVIDENCE_MAX_SNIPPET_CHARS),
					}));

				if (hits.length === 0) {
					return toToolResult({
						hits: [],
						summary: `No saved session excerpts matched "${query}".`,
					});
				}
				return toToolResult({
					hits,
					summary: hits
						.map(
							(h) =>
								`${h.ref} (${h.chatTitle}, ${h.role}${h.threadId ? `, threadId: ${h.threadId}` : ""}): ${h.snippet}`,
						)
						.join("\n"),
				});
			}

			const parsedChat = input.chatId ? stripChatCitationWrapper(input.chatId) : { chatId: "" };
			const chatId = parsedChat.chatId;
			if (!chatId) {
				return invalidInputResult("session_evidence", ["action 'read' requires chatId."]);
			}
			const threadId = input.threadId?.trim() || undefined;
			const window = Math.max(1, Math.min(input.window ?? 4, SESSION_EVIDENCE_MAX_WINDOW));
			const excerpt = ctx.readExcerpt({
				chatId,
				aroundMessageId: input.aroundMessageId?.trim() || parsedChat.messageId || undefined,
				...(threadId ? { threadId } : {}),
				window,
			});
			if (!excerpt) {
				return invalidInputResult("session_evidence", [
					threadId
						? `No readable side-note thread "${threadId}" found in chatId "${chatId}".`
						: `No readable session found for chatId "${chatId}".`,
				]);
			}

			let remaining = SESSION_EVIDENCE_MAX_EXCERPT_CHARS;
			const lines: string[] = [
				threadId
					? `Session: ${excerpt.chatTitle} (${excerpt.chatId}, side-note thread: ${threadId})`
					: `Session: ${excerpt.chatTitle} (${excerpt.chatId})`,
			];
			const maxMessages = threadId ? window + 1 : window;
			const boundedMessages: Array<{ messageId: string; role: string; text: string }> = [];
			for (const msg of excerpt.messages.slice(0, maxMessages)) {
				if (remaining <= 0) break;
				const text = clampText(msg.text, remaining);
				if (!text) continue;
				remaining -= text.length;
				boundedMessages.push({ messageId: msg.messageId, role: msg.role, text });
				lines.push(`[chat:${excerpt.chatId}#${msg.messageId}] ${msg.role}: ${text}`);
			}

			return toToolResult({
				chatId: excerpt.chatId,
				chatTitle: excerpt.chatTitle,
				...(threadId ? { threadId } : {}),
				messages: boundedMessages,
				excerpt: lines.join("\n"),
			});
		},
	};
}
