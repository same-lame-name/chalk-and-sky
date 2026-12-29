/**
 * Chat & Side-Chat FTS5 + zero-migration `chats.title` search helpers.
 * Extracted from `src/store/chats.ts` to keep every store module cleanly under 1,000 LOC.
 */

import { isValidChatKind } from "../core/contracts.ts";
import { buildSafeFtsQuery, tokenizeForFts } from "../core/fts-query.ts";
import { INTERNAL_SESSION_MODE_IDS } from "../core/session-modes.ts";
import { withDb } from "./sqlite/db.ts";

interface MessageHitRow {
	chat_id: string;
	chat_title: string;
	message_id: string;
	seq: number;
	role: string;
	snippet: string;
	rank: number;
}

interface SideHitRow {
	chat_id: string;
	chat_title: string;
	thread_id: string;
	anchor_json: string;
	message_id: string;
	snippet: string;
	rank: number;
}

export function internalExcludedKinds(): string[] {
	return [...INTERNAL_SESSION_MODE_IDS].filter((id) => isValidChatKind(id));
}

function escapeLikeToken(token: string): string {
	return `%${token.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
}

export function searchMessages(
	id: string,
	query: string,
	limit = 50,
): Array<{ messageId: string; seq: number; snippet: string }> {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return [];
	const trimmed = query.trim();
	if (!trimmed) return [];
	const ftsQuery = trimmed
		.split(/\s+/)
		.filter(Boolean)
		.map((term) => `"${term.replace(/"/g, '""')}"*`)
		.join(" ");
	if (!ftsQuery) return [];
	const capped = Math.max(1, Math.min(limit, 200));
	return withDb((db) => {
		try {
			const rows = db
				.prepare(
					`SELECT f.message_id, m.seq, snippet(chat_messages_fts, 2, '', '', '…', 18) AS snippet
					 FROM chat_messages_fts f
					 JOIN chat_messages m ON m.chat_id = f.chat_id AND m.id = f.message_id
					 WHERE f.chat_id = ? AND chat_messages_fts MATCH ?
					 ORDER BY m.seq ASC LIMIT ?`,
				)
				.all(id, ftsQuery, capped) as Array<{ message_id: string; seq: number; snippet: string }>;
			return rows.map((r) => ({ messageId: r.message_id, seq: r.seq, snippet: r.snippet }));
		} catch {
			const like = `%${trimmed.replace(/[\\%_]/g, "\\$&")}%`;
			const rows = db
				.prepare(
					`SELECT id AS message_id, seq, substr(plain_text, 1, 160) AS snippet
					 FROM chat_messages
					 WHERE chat_id = ? AND role IN ('user', 'assistant') AND plain_text LIKE ? ESCAPE '\\'
					 ORDER BY seq ASC LIMIT ?`,
				)
				.all(id, like, capped) as Array<{ message_id: string; seq: number; snippet: string }>;
			return rows.map((r) => ({ messageId: r.message_id, seq: r.seq, snippet: r.snippet }));
		}
	});
}

export function searchAllMessages(
	query: string,
	options: { chatIds?: readonly string[]; limit?: number } = {},
): Array<{
	chatId: string;
	chatTitle: string;
	messageId: string;
	seq: number;
	role: string;
	snippet: string;
	rank: number;
}> {
	const andQuery = buildSafeFtsQuery(query, "and");
	const titleTokens = tokenizeForFts(query).slice(0, 8);
	if (!andQuery && titleTokens.length === 0) return [];
	if (options.chatIds && options.chatIds.length === 0) return [];
	const limit = Math.max(1, Math.min(options.limit ?? 30, 200));
	const scoped = options.chatIds?.filter((id) => /^[A-Za-z0-9_-]+$/.test(id)) ?? [];
	if (options.chatIds && scoped.length === 0) return [];

	return withDb((db) => {
		const internalExcluded = internalExcludedKinds();
		const scopeClause =
			scoped.length > 0
				? `c.id IN (${scoped.map(() => "?").join(", ")}) AND `
				: internalExcluded.length > 0
					? `c.kind NOT IN (${internalExcluded.map(() => "?").join(", ")}) AND `
					: "";
		const scopeParams = scoped.length > 0 ? scoped : internalExcluded;

		const runMessageSql = (ftsQuery: string) =>
			db
				.prepare(
					`SELECT f.chat_id, c.title AS chat_title, f.message_id, m.seq, m.role,
					        snippet(chat_messages_fts, 2, '', '', '…', 20) AS snippet,
					        bm25(chat_messages_fts) AS rank
					 FROM chat_messages_fts f
					 JOIN chat_messages m ON m.chat_id = f.chat_id AND m.id = f.message_id
					 JOIN chats c ON c.id = f.chat_id
					 WHERE m.role IN ('user', 'assistant') AND ${scopeClause}chat_messages_fts MATCH ?
					 ORDER BY rank ASC
					 LIMIT ?`,
				)
				.all(...scopeParams, ftsQuery, limit) as unknown as MessageHitRow[];

		const runTitleSql = (joiner: "AND" | "OR") => {
			if (titleTokens.length === 0) return [] as Array<{ id: string; title: string }>;
			const likeClauses = titleTokens.map(() => `LOWER(c.title) LIKE ? ESCAPE '\\'`).join(` ${joiner} `);
			return db
				.prepare(
					`SELECT c.id, c.title
					 FROM chats c
					 WHERE ${scopeClause}(${likeClauses})
					 ORDER BY c.updated_at DESC
					 LIMIT ?`,
				)
				.all(...scopeParams, ...titleTokens.map(escapeLikeToken), limit) as Array<{ id: string; title: string }>;
		};

		let messageHits: ReturnType<typeof searchAllMessages> = [];
		if (andQuery) {
			try {
				let rows = runMessageSql(andQuery);
				if (rows.length === 0) {
					const orQuery = buildSafeFtsQuery(query, "or");
					if (orQuery && orQuery !== andQuery) rows = runMessageSql(orQuery);
				}
				messageHits = rows.map((r) => ({
					chatId: r.chat_id,
					chatTitle: r.chat_title,
					messageId: r.message_id,
					seq: r.seq,
					role: r.role,
					snippet: r.snippet,
					rank: r.rank,
				}));
			} catch {
				messageHits = [];
			}
		}

		// Zero-migration `chats.title` match on existing SQLite v12 `chats` table.
		let titleRows: Array<{ id: string; title: string }> = [];
		try {
			titleRows = runTitleSql("AND");
			if (titleRows.length === 0 && messageHits.length === 0 && titleTokens.length > 1) {
				titleRows = runTitleSql("OR");
			}
		} catch {
			titleRows = [];
		}
		if (titleRows.length === 0) return messageHits;

		const seenChatIds = new Set(messageHits.map((h) => h.chatId));
		const firstMsgStmt = db.prepare(
			`SELECT id, seq, role, substr(plain_text, 1, 180) AS plain_text
			 FROM chat_messages
			 WHERE chat_id = ? AND role IN ('user', 'assistant') AND plain_text != ''
			 ORDER BY seq ASC LIMIT 1`,
		);
		const titleHits: typeof messageHits = [];
		for (const row of titleRows) {
			if (seenChatIds.has(row.id)) continue;
			seenChatIds.add(row.id);
			const firstMsg = firstMsgStmt.get(row.id) as
				| { id: string; seq: number; role: string; plain_text: string }
				| undefined;
			titleHits.push({
				chatId: row.id,
				chatTitle: row.title,
				messageId: firstMsg?.id ?? "",
				seq: firstMsg?.seq ?? 0,
				role: firstMsg?.role ?? "assistant",
				snippet: firstMsg?.plain_text || "Matched session title",
				rank: -100,
			});
			if (titleHits.length >= limit) break;
		}
		return [...titleHits, ...messageHits].slice(0, limit);
	});
}

export function searchSideMessages(
	query: string,
	options: { chatIds?: readonly string[]; limit?: number } = {},
): Array<{
	chatId: string;
	chatTitle: string;
	threadId: string;
	anchorMessageId: string;
	messageId: string;
	snippet: string;
	rank: number;
}> {
	const andQuery = buildSafeFtsQuery(query, "and");
	if (!andQuery) return [];
	if (options.chatIds && options.chatIds.length === 0) return [];
	const limit = Math.max(1, Math.min(options.limit ?? 30, 200));
	const scoped = options.chatIds?.filter((id) => /^[A-Za-z0-9_-]+$/.test(id)) ?? [];
	if (options.chatIds && scoped.length === 0) return [];

	return withDb((db) => {
		const internalExcluded = internalExcludedKinds();
		const scopeClause =
			scoped.length > 0
				? `f.chat_id IN (${scoped.map(() => "?").join(", ")}) AND `
				: internalExcluded.length > 0
					? `c.kind NOT IN (${internalExcluded.map(() => "?").join(", ")}) AND `
					: "";
		const scopeParams = scoped.length > 0 ? scoped : internalExcluded;

		const runSql = (ftsQuery: string) =>
			db
				.prepare(
					`SELECT f.chat_id, c.title AS chat_title, f.thread_id, t.anchor_json, f.message_id,
					        snippet(side_chat_messages_fts, 3, '', '', '…', 20) AS snippet,
					        bm25(side_chat_messages_fts) AS rank
					 FROM side_chat_messages_fts f
					 JOIN side_chat_threads t ON t.chat_id = f.chat_id AND t.id = f.thread_id
					 JOIN chats c ON c.id = f.chat_id
					 WHERE ${scopeClause}side_chat_messages_fts MATCH ?
					 ORDER BY rank ASC LIMIT ?`,
				)
				.all(...scopeParams, ftsQuery, limit) as unknown as SideHitRow[];

		try {
			let rows = runSql(andQuery);
			if (rows.length === 0) {
				const orQuery = buildSafeFtsQuery(query, "or");
				if (orQuery && orQuery !== andQuery) rows = runSql(orQuery);
			}
			return rows.map((r) => {
				let anchorMessageId = "";
				try {
					const parsed = JSON.parse(r.anchor_json) as { messageId?: unknown };
					if (typeof parsed.messageId === "string") anchorMessageId = parsed.messageId;
				} catch {
					/* ignore */
				}
				return {
					chatId: r.chat_id,
					chatTitle: r.chat_title,
					threadId: r.thread_id,
					anchorMessageId,
					messageId: r.message_id,
					snippet: r.snippet,
					rank: r.rank,
				};
			});
		} catch {
			return [];
		}
	});
}
