/**
 * ChatStore — SQLite WAL + Content-Addressed Blob adapter (`workbench.db` + `blobs/`).
 *
 * Implements core/ports.ts ChatStore with O(1) indexed summary reads (`listChats`),
 * normalized usage/side-chat/snapshot tables, FTS5 full-text search, and automatic
 * lossless migration from legacy `data/chats/*.json` files on first open.
 *
 * Read semantics:
 *  - `getChat(id)` returns the canonical full `ChatRecord` with base64 images and
 *    heavy tool details rehydrated (transparent for LLM turns, extraction, tests).
 *  - `getChatForView(id)` and `getChatTail(id, opts)` keep lightweight `{ blobId }`
 *    references (served via immutable `/api/blobs/<sha256>`) and optionally omit
 *    >16 KB tool details (fetched lazily via `getToolDetail`).
 */

import { createHash, randomUUID } from "node:crypto";
import { emit } from "../core/events.ts";
import type { ChatStore, ListChatsOptions } from "../core/ports.ts";
import type {
	ChatKind,
	ChatRecord,
	ChatSettings,
	ChatSummary,
	CurriculumMilestone,
	CurriculumUnit,
	ExtractionRunUsage,
	ImageSnapshot,
	PlanTree,
	SideChatThread,
	TurnUsage,
	UnitStatus,
} from "../core/contracts.ts";
import { CURRENT_CHAT_VERSION, isValidChatKind, normalizeChatKind } from "../core/contracts.ts";
import { computeUnitDisplayCoords } from "../core/curriculum-layout.ts";
import { INTERNAL_SESSION_MODE_IDS } from "../core/session-modes.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";
import { hasUnresolvedQuestion } from "../core/native-message-scans.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { searchAllMessages, searchMessages, searchSideMessages } from "./chat-search.ts";
import { isInsideTransaction, withDb, withTransaction } from "./sqlite/db.ts";
import { pruneUnreferencedCorpusSourcesTx } from "./curriculum-sources-helpers.ts";
import { readBlobBase64, sweepOrphanBlobs } from "./sqlite/blobs.ts";
import { deleteVectorsByScopeTx, invalidateVectorScanCache } from "./vectors.ts";
import {
	computeChatMeta,
	decodeMessageRows,
	insertImageSnapshotTx,
	readExtractionUsage,
	readImageSnapshots,
	readSideChats,
	readTurnUsage,
	rowToChatSummary,
	writeChatMessagesTx,
	writeSideChatsTx,
	type ChatRow,
} from "./sqlite/chat-codec.ts";

function assertValidChatId(id: string): void {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
}

function hydrateChatRecord(
	db: import("node:sqlite").DatabaseSync,
	dataDir: string,
	row: ChatRow,
	msgRows: Array<{ body_json: string; has_heavy_details: number }>,
	options: { rehydrateBlobs: boolean; rehydrateHeavyDetails: boolean; includeSnapshots: boolean },
): ChatRecord {
	const messages = decodeMessageRows(db, dataDir, row.id, msgRows, {
		rehydrateBlobs: options.rehydrateBlobs,
		rehydrateHeavyDetails: options.rehydrateHeavyDetails,
	});
	const tree = row.tree_json ? (JSON.parse(row.tree_json) as PlanTree) : undefined;
	const settings = row.settings_json ? (JSON.parse(row.settings_json) as ChatSettings) : undefined;
	const turns = readTurnUsage(db, row.id);
	const extractions = readExtractionUsage(db, row.id);
	const sideChats = readSideChats(db, dataDir, row.id, options.rehydrateBlobs);
	const imageSnapshots = options.includeSnapshots ? readImageSnapshots(db, dataDir, row.id) : undefined;

	const normalizedRowKind = normalizeChatKind(row.kind);

	return {
		id: row.id,
		title: row.title,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		messages,
		...(imageSnapshots ? { imageSnapshots } : {}),
		...(normalizedRowKind !== "teach" ? { kind: normalizedRowKind } : {}),
		...(tree ? { tree } : {}),
		...(turns ? { turns } : {}),
		...(extractions ? { extractions } : {}),
		...(settings ? { settings } : {}),
		...(sideChats.length > 0 ? { sideChats } : {}),
		...(row.curriculum_id ? { curriculumId: row.curriculum_id } : {}),
		...(row.curriculum_unit_id ? { curriculumUnitId: row.curriculum_unit_id } : {}),
		version: row.version,
	};
}

function createChat(
	title: string,
	kind?: ChatKind,
	options?: { curriculumId?: string; curriculumUnitId?: string },
): ChatRecord {
	const now = new Date().toISOString();
	const id = `chat_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
	const cleanTitle = title.trim() || "Untitled session";
	const normalizedKind = normalizeChatKind(kind);
	const curriculumId = options?.curriculumId ?? null;
	const curriculumUnitId = options?.curriculumUnitId ?? null;
	withDb((db) => {
		db.prepare(
			`INSERT INTO chats (
				id, title, kind, created_at, updated_at, message_count, phase,
				pending_question, pending_problem, curriculum_id, curriculum_unit_id, version
			) VALUES (?, ?, ?, ?, ?, 0, 'probe', 0, 0, ?, ?, ?)`,
		).run(id, cleanTitle, normalizedKind, now, now, curriculumId, curriculumUnitId, CURRENT_CHAT_VERSION);
	});
	emit("chats-changed", { chatId: id, title: cleanTitle });
	return {
		id,
		title: cleanTitle,
		createdAt: now,
		updatedAt: now,
		messages: [],
		...(normalizedKind !== "teach" ? { kind: normalizedKind } : {}),
		...(curriculumId ? { curriculumId } : {}),
		...(curriculumUnitId ? { curriculumUnitId } : {}),
		version: CURRENT_CHAT_VERSION,
	};
}

function loadChatRow(db: import("node:sqlite").DatabaseSync, id: string): ChatRow | null {
	const row = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(id) as ChatRow | undefined;
	if (!row) return null;
	if (typeof row.version === "number" && row.version > CURRENT_CHAT_VERSION) {
		console.error(
			`[chat ${id}] record stamped with schema version ${row.version} > ${CURRENT_CHAT_VERSION} — this app build is older; refusing to read it`,
		);
		return null;
	}
	return row;
}

function getChat(id: string): ChatRecord | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db, dataDir) => {
		const row = loadChatRow(db, id);
		if (!row) return null;
		const msgRows = db
			.prepare(`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
			.all(id) as Array<{ body_json: string; has_heavy_details: number }>;
		return hydrateChatRecord(db, dataDir, row, msgRows, {
			rehydrateBlobs: true,
			rehydrateHeavyDetails: true,
			includeSnapshots: true,
		});
	});
}

function getChatForView(id: string): ChatRecord | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db, dataDir) => {
		const row = loadChatRow(db, id);
		if (!row) return null;
		const msgRows = db
			.prepare(`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
			.all(id) as Array<{ body_json: string; has_heavy_details: number }>;
		return hydrateChatRecord(db, dataDir, row, msgRows, {
			rehydrateBlobs: false,
			rehydrateHeavyDetails: true,
			includeSnapshots: false,
		});
	});
}

function getChatTail(
	id: string,
	options?: { limit?: number; beforeSeq?: number; rehydrateBlobs?: boolean; rehydrateHeavyDetails?: boolean },
): { record: ChatRecord; hasMore: boolean; oldestSeq: number | null; totalMessages: number } | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	const limit = Math.max(1, Math.min(options?.limit ?? 30, 500));
	const beforeSeq = options?.beforeSeq;
	const rehydrateBlobs = options?.rehydrateBlobs ?? false;
	const rehydrateHeavyDetails = options?.rehydrateHeavyDetails ?? false;

	return withDb((db, dataDir) => {
		const row = loadChatRow(db, id);
		if (!row) return null;
		const totalRow = db
			.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ?`)
			.get(id) as { n: number };
		const totalMessages = Number(totalRow.n);

		const descRows = (beforeSeq !== undefined
			? db
				.prepare(
					`SELECT seq, body_json, has_heavy_details FROM chat_messages
					 WHERE chat_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
				)
				.all(id, beforeSeq, limit)
			: db
				.prepare(
					`SELECT seq, body_json, has_heavy_details FROM chat_messages
					 WHERE chat_id = ? ORDER BY seq DESC LIMIT ?`,
				)
				.all(id, limit)) as Array<{ seq: number; body_json: string; has_heavy_details: number }>;

		const ascRows = descRows.reverse();
		const oldestSeq = ascRows.length > 0 ? ascRows[0]!.seq : null;
		const hasMore = oldestSeq !== null && oldestSeq > 0;
		const record = hydrateChatRecord(db, dataDir, row, ascRows, {
			rehydrateBlobs,
			rehydrateHeavyDetails,
			includeSnapshots: false,
		});
		return { record, hasMore, oldestSeq, totalMessages };
	});
}

function getChatWindowAround(
	id: string,
	messageId: string,
	options?: { radius?: number },
): {
	record: ChatRecord;
	hasMoreBefore: boolean;
	hasMoreAfter: boolean;
	oldestSeq: number | null;
	newestSeq: number | null;
	totalMessages: number;
} | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	const radius = Math.max(5, Math.min(options?.radius ?? 15, 100));
	return withDb((db, dataDir) => {
		const row = loadChatRow(db, id);
		if (!row) return null;
		const target = db
			.prepare(`SELECT seq FROM chat_messages WHERE chat_id = ? AND id = ? LIMIT 1`)
			.get(id, messageId) as { seq: number } | undefined;
		if (!target) return null;

		const totalRow = db
			.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ?`)
			.get(id) as { n: number };
		const totalMessages = Number(totalRow.n);

		const minSeq = Math.max(0, target.seq - radius);
		const maxSeq = target.seq + radius;
		const rows = db
			.prepare(
				`SELECT seq, body_json, has_heavy_details FROM chat_messages
				 WHERE chat_id = ? AND seq BETWEEN ? AND ? ORDER BY seq ASC`,
			)
			.all(id, minSeq, maxSeq) as Array<{ seq: number; body_json: string; has_heavy_details: number }>;

		const oldestSeq = rows.length > 0 ? rows[0]!.seq : null;
		const newestSeq = rows.length > 0 ? rows[rows.length - 1]!.seq : null;
		const record = hydrateChatRecord(db, dataDir, row, rows, {
			rehydrateBlobs: false,
			rehydrateHeavyDetails: false,
			includeSnapshots: false,
		});
		return {
			record,
			hasMoreBefore: oldestSeq !== null && oldestSeq > 0,
			hasMoreAfter: newestSeq !== null && newestSeq < totalMessages - 1,
			oldestSeq,
			newestSeq,
			totalMessages,
		};
	});
}

function existingChatIds(ids: readonly string[]): Set<string> {
	const clean = ids.filter((id) => /^[A-Za-z0-9_-]+$/.test(id));
	if (clean.length === 0) return new Set();
	return withDb((db) => {
		const placeholders = clean.map(() => "?").join(", ");
		const rows = db
			.prepare(`SELECT id FROM chats WHERE id IN (${placeholders})`)
			.all(...clean) as Array<{ id: string }>;
		return new Set(rows.map((r) => r.id));
	});
}

function getMessageTextsByIds(pairs: ReadonlyArray<{ chatId: string; messageId: string }>): Map<string, string> {
	const out = new Map<string, string>();
	if (pairs.length === 0) return out;
	const grouped = new Map<string, Set<string>>();
	for (const p of pairs) {
		if (!/^[A-Za-z0-9_-]+$/.test(p.chatId) || !p.messageId) continue;
		let set = grouped.get(p.chatId);
		if (!set) {
			set = new Set();
			grouped.set(p.chatId, set);
		}
		set.add(p.messageId);
	}
	if (grouped.size === 0) return out;
	return withDb((db) => {
		for (const [chatId, msgIdSet] of grouped) {
			const msgIds = [...msgIdSet];
			const placeholders = msgIds.map(() => "?").join(", ");
			const rows = db
				.prepare(
					`SELECT id, substr(plain_text, 1, 240) AS plain_text
					 FROM chat_messages
					 WHERE chat_id = ? AND id IN (${placeholders})`,
				)
				.all(chatId, ...msgIds) as Array<{ id: string; plain_text: string }>;
			for (const r of rows) {
				if (r.plain_text) out.set(`${chatId}#${r.id}`, r.plain_text);
			}
		}
		return out;
	});
}

function getToolDetail(id: string, toolCallId: string): unknown | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db) => {
		const row = db
			.prepare(`SELECT details_json FROM chat_tool_details WHERE chat_id = ? AND tool_call_id = ?`)
			.get(id, toolCallId) as { details_json: string } | undefined;
		if (!row) return null;
		try {
			return JSON.parse(row.details_json);
		} catch {
			return null;
		}
	});
}

export interface ChatMessagePeekResult {
	readonly messageCount: number;
	readonly excerpt: string | null;
	readonly excerptRole: "user" | "assistant" | null;
	readonly matchedMessage: boolean;
}

export function getChatMessagePeek(chatId: string, messageId?: string | null): ChatMessagePeekResult {
	if (!/^[A-Za-z0-9_-]+$/.test(chatId)) {
		return { messageCount: 0, excerpt: null, excerptRole: null, matchedMessage: false };
	}
	return withDb((db) => {
		const countRow = db
			.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ? AND role IN ('user', 'assistant')`)
			.get(chatId) as { n?: number } | undefined;
		const messageCount = Number(countRow?.n ?? 0);

		const cleanMsgId = typeof messageId === "string" ? messageId.trim() : "";
		if (cleanMsgId) {
			const matched = db
				.prepare(
					`SELECT role, substr(plain_text, 1, 320) AS plain_text
					 FROM chat_messages
					 WHERE chat_id = ? AND id = ?
					 LIMIT 1`,
				)
				.get(chatId, cleanMsgId) as { role?: string; plain_text?: string } | undefined;
			if (matched?.plain_text && matched.plain_text.trim().length > 0) {
				const role = matched.role === "user" ? "user" : "assistant";
				return {
					messageCount,
					excerpt: matched.plain_text.trim(),
					excerptRole: role,
					matchedMessage: true,
				};
			}
		}

		const latest = db
			.prepare(
				`SELECT role, substr(plain_text, 1, 320) AS plain_text
				 FROM chat_messages
				 WHERE chat_id = ? AND role IN ('assistant', 'user') AND length(trim(plain_text)) > 0
				 ORDER BY seq DESC
				 LIMIT 1`,
			)
			.get(chatId) as { role?: string; plain_text?: string } | undefined;
		if (latest?.plain_text && latest.plain_text.trim().length > 0) {
			const role = latest.role === "user" ? "user" : "assistant";
			return {
				messageCount,
				excerpt: latest.plain_text.trim(),
				excerptRole: role,
				matchedMessage: false,
			};
		}

		return { messageCount, excerpt: null, excerptRole: null, matchedMessage: false };
	});
}

function getChatMeta(id: string): ChatSummary | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db) => {
		const row = loadChatRow(db, id);
		return row ? rowToChatSummary(row) : null;
	});
}

function listChats(options?: ListChatsOptions): ChatSummary[] {
	return withDb((db) => {
		const clauses = [`c.version <= ?`];
		const params: Array<string | number> = [CURRENT_CHAT_VERSION];
		if (isValidChatKind(options?.kind)) {
			clauses.push(`c.kind = ?`);
			params.push(options.kind);
		} else {
			const excluded = new Set<string>();
			if (!options?.includeInternal) {
				for (const internalId of INTERNAL_SESSION_MODE_IDS) {
					if (isValidChatKind(internalId)) excluded.add(internalId);
				}
			}
			if (options?.excludeKinds) {
				for (const kind of options.excludeKinds) {
					if (isValidChatKind(kind)) excluded.add(kind);
				}
			}
			if (excluded.size > 0) {
				const excludedList = [...excluded];
				clauses.push(`c.kind NOT IN (${excludedList.map(() => "?").join(", ")})`);
				params.push(...excludedList);
			}
		}
		let limitSql = "";
		if (typeof options?.limit === "number" && Number.isFinite(options.limit) && options.limit > 0) {
			const limit = Math.max(1, Math.floor(options.limit));
			const offset =
				typeof options.offset === "number" && Number.isFinite(options.offset) && options.offset > 0
					? Math.floor(options.offset)
					: 0;
			limitSql = offset > 0 ? ` LIMIT ? OFFSET ?` : ` LIMIT ?`;
			params.push(limit);
			if (offset > 0) params.push(offset);
		}
		const rows = db
			.prepare(
				`SELECT c.*, cur.title AS curriculum_title,
				        s.role AS curriculum_role,
				        COALESCE(s.unit_id, c.curriculum_unit_id) AS resolved_unit_id,
				        u.status AS curriculum_unit_status
				 FROM chats c
				 LEFT JOIN curricula cur ON cur.id = c.curriculum_id
				 LEFT JOIN curriculum_unit_sessions s ON s.chat_id = c.id
				 LEFT JOIN curriculum_units u ON u.id = COALESCE(s.unit_id, c.curriculum_unit_id)
				 WHERE ${clauses.join(" AND ")}
				 ORDER BY c.updated_at DESC${limitSql}`,
			)
			.all(...params) as unknown as Array<ChatRow & { resolved_unit_id?: string | null }>;

		// Batch-resolve canonical Study Folio step codes (`"1.1"`) across linked curricula in O(1) queries.
		const linkedCurrIds = [
			...new Set(
				rows
					.filter((r) => Boolean(r.curriculum_id && (r.resolved_unit_id || r.curriculum_unit_id)))
					.map((r) => r.curriculum_id!),
			),
		];
		const stepCodeByUnitId = new Map<string, string>();
		if (linkedCurrIds.length > 0) {
			const placeholders = linkedCurrIds.map(() => "?").join(", ");
			const currRows = db
				.prepare(`SELECT id, milestones_json FROM curricula WHERE id IN (${placeholders})`)
				.all(...linkedCurrIds) as Array<{ id: string; milestones_json: string }>;
			const unitRows = db
				.prepare(
					`SELECT id, curriculum_id, slug, title, milestone_id, order_index, prereq_ids_json, status
					 FROM curriculum_units
					 WHERE curriculum_id IN (${placeholders})
					 ORDER BY order_index ASC, slug ASC`,
				)
				.all(...linkedCurrIds) as Array<{
				id: string;
				curriculum_id: string;
				slug: string;
				title: string;
				milestone_id: string | null;
				order_index: number;
				prereq_ids_json: string;
				status: UnitStatus;
			}>;
			const unitsByCurr = new Map<string, CurriculumUnit[]>();
			for (const u of unitRows) {
				let prereqIds: string[] = [];
				try {
					prereqIds = JSON.parse(u.prereq_ids_json) as string[];
				} catch {
					prereqIds = [];
				}
				const stub: CurriculumUnit = {
					id: u.id,
					curriculumId: u.curriculum_id,
					slug: u.slug,
					title: u.title,
					summary: "",
					milestoneId: u.milestone_id,
					orderIndex: u.order_index,
					prereqIds,
					objectives: [],
					status: u.status,
					skyNodeIds: [],
					revisitDueAt: null,
					revisitStage: 0,
					revisitFlaggedReason: null,
					learnerNotes: "",
					createdAt: "",
					updatedAt: "",
				};
				const list = unitsByCurr.get(u.curriculum_id);
				if (list) list.push(stub);
				else unitsByCurr.set(u.curriculum_id, [stub]);
			}
			for (const cr of currRows) {
				let milestones: CurriculumMilestone[] = [];
				try {
					milestones = JSON.parse(cr.milestones_json) as CurriculumMilestone[];
				} catch {
					milestones = [];
				}
				const coords = computeUnitDisplayCoords(milestones, unitsByCurr.get(cr.id) ?? []);
				for (const [unitId, coord] of coords) {
					stepCodeByUnitId.set(unitId, coord.stepCode);
				}
			}
		}

		return rows.map((row) => {
			const unitId = row.resolved_unit_id ?? row.curriculum_unit_id ?? null;
			const stepCode = unitId ? stepCodeByUnitId.get(unitId) ?? null : null;
			return rowToChatSummary({
				...row,
				curriculum_unit_id: unitId,
				curriculum_step_code: stepCode,
			});
		});
	});
}

type ChatQuestionClearedListener = (chatId: string) => void;
const QUESTION_CLEARED_KEY = Symbol.for("lh.chats.question-cleared-listeners");
function questionClearedListeners(): Set<ChatQuestionClearedListener> {
	const g = globalThis as typeof globalThis & { [QUESTION_CLEARED_KEY]?: Set<ChatQuestionClearedListener> };
	return (g[QUESTION_CLEARED_KEY] ??= new Set());
}

/** Internal event-driven hook fired synchronously after `saveMessages` clears a pending question (`1 -> 0`). */
export function onChatQuestionCleared(listener: ChatQuestionClearedListener): () => void {
	const set = questionClearedListeners();
	set.add(listener);
	return () => set.delete(listener);
}

function lookupSessionRoleTx(
	db: import("node:sqlite").DatabaseSync,
	chatId: string,
): import("../core/contracts/curriculum.ts").CurriculumSessionRole | null {
	try {
		const row = db
			.prepare(`SELECT role FROM curriculum_unit_sessions WHERE chat_id = ? LIMIT 1`)
			.get(chatId) as { role?: unknown } | undefined;
		if (row?.role === "lesson" || row?.role === "practice" || row?.role === "skip_challenge") {
			return row.role;
		}
	} catch {
		// Table may not exist on legacy synthetic fixtures.
	}
	return null;
}

function saveMessages(id: string, messages: LhMessage[]): void {
	assertValidChatId(id);
	let questionCleared = false;
	withDb((db, dataDir) => {
		withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) throw new Error(`Chat not found: ${id}`);
			const tree = row.tree_json ? (JSON.parse(row.tree_json) as PlanTree) : undefined;
			const sessionRole = lookupSessionRoleTx(db, id);
			const meta = computeChatMeta(messages, tree, { sessionRole });
			const nowHasUnresolved = hasUnresolvedQuestion(messages);
			const newlyAppended = messages.length > row.message_count ? messages.slice(row.message_count) : [];
			const appendedQuestionResolution = newlyAppended.some(
				(m) =>
					m.role === "toolResult" &&
					((QUESTION_TOOLS as readonly string[]).includes(m.toolName) || Boolean(m.lhQuestionOccurrence)),
			);
			questionCleared =
				!nowHasUnresolved &&
				((row.pending_question === 1 && !meta.pendingQuestion) || appendedQuestionResolution);
			const now = new Date().toISOString();
			db.prepare(
				`UPDATE chats SET
					updated_at = ?,
					message_count = ?,
					phase = ?,
					pending_question = ?,
					pending_problem = ?,
					plan_step_index = ?,
					plan_step_total = ?,
					plan_current_title = ?,
					plan_complete = ?,
					practice_concluded_count = ?,
					practice_clean_count = ?,
					practice_ended = ?,
					version = ?
				 WHERE id = ?`,
			).run(
				now,
				meta.messageCount,
				meta.phase,
				meta.pendingQuestion ? 1 : 0,
				meta.pendingProblem ? 1 : 0,
				meta.planStepIndex,
				meta.planStepTotal,
				meta.planCurrentTitle,
				meta.planComplete ? 1 : 0,
				meta.practiceConcludedCount,
				meta.practiceCleanCount,
				meta.practiceEnded ? 1 : 0,
				CURRENT_CHAT_VERSION,
				id,
			);
			writeChatMessagesTx(db, dataDir, id, messages);
		});
	});
	if (questionCleared) {
		for (const listener of [...questionClearedListeners()]) {
			try {
				listener(id);
			} catch {
				// Best-effort wake hook must never break message persistence.
			}
		}
	}
}

function saveImageSnapshot(id: string, snapshotId: string, image: ImageSnapshot): void {
	assertValidChatId(id);
	if (
		!/^[a-f0-9]{64}$/.test(snapshotId) ||
		createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex") !== snapshotId
	) {
		throw new Error("Invalid image snapshot identity");
	}
	withDb((db, dataDir) => {
		withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) throw new Error(`Chat not found: ${id}`);
			insertImageSnapshotTx(db, dataDir, id, snapshotId, {
				mimeType: image.mimeType,
				data: image.data,
				width: image.width,
				height: image.height,
			});
		});
	});
}

function getImageSnapshot(id: string, snapshotId: string): ImageSnapshot | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id) || !/^[a-f0-9]{64}$/.test(snapshotId)) return null;
	return withDb((db, dataDir) => {
		const row = db
			.prepare(
				`SELECT sha256, mime_type, width, height FROM chat_image_snapshots
				 WHERE chat_id = ? AND snapshot_id = ?`,
			)
			.get(id, snapshotId) as
			| { sha256: string; mime_type: "image/png" | "image/jpeg"; width: number; height: number }
			| undefined;
		if (!row) return null;
		const data = readBlobBase64(db, dataDir, row.sha256);
		if (data === null) return null;
		return { mimeType: row.mime_type, data, width: row.width, height: row.height };
	});
}

function appendTurnUsage(id: string, entry: TurnUsage): void {
	assertValidChatId(id);
	withDb((db) => {
		withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) throw new Error(`Chat not found: ${id}`);
			const seqRow = db
				.prepare(`SELECT COALESCE(MAX(seq), -1) + 1 AS next_seq FROM chat_turns_usage WHERE chat_id = ?`)
				.get(id) as { next_seq: number };
			db.prepare(
				`INSERT OR IGNORE INTO chat_turns_usage (chat_id, turn_id, seq, message_id, at, model, steps_json)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			).run(id, entry.id, Number(seqRow.next_seq), entry.messageId ?? "", entry.at, entry.model, JSON.stringify(entry.steps));
		});
	});
}

function appendExtractionUsage(id: string, entry: ExtractionRunUsage): void {
	assertValidChatId(id);
	withDb((db) => {
		withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) throw new Error(`Chat not found: ${id}`);
			const seqRow = db
				.prepare(`SELECT COALESCE(MAX(seq), -1) + 1 AS next_seq FROM chat_extraction_usage WHERE chat_id = ?`)
				.get(id) as { next_seq: number };
			db.prepare(
				`INSERT OR IGNORE INTO chat_extraction_usage (chat_id, started_at, seq, at, duration_ms, outcome, error, stats_json, stages_json)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				id,
				entry.startedAt,
				Number(seqRow.next_seq),
				entry.at,
				entry.durationMs,
				entry.outcome ?? null,
				entry.error ?? null,
				entry.stats ? JSON.stringify(entry.stats) : null,
				JSON.stringify(entry.stages),
			);
		});
	});
}

function listExtractionUsage(): Array<{ chatId: string; title: string; extractions: ExtractionRunUsage[] }> {
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT e.chat_id, c.title, e.started_at, e.at, e.duration_ms, e.outcome, e.error, e.stats_json, e.stages_json
				 FROM chat_extraction_usage e
				 JOIN chats c ON c.id = e.chat_id
				 WHERE c.version <= ?
				 ORDER BY c.updated_at DESC, e.seq ASC`,
			)
			.all(CURRENT_CHAT_VERSION) as Array<{
			chat_id: string;
			title: string;
			started_at: number;
			at: string;
			duration_ms: number;
			outcome: string | null;
			error: string | null;
			stats_json: string | null;
			stages_json: string;
		}>;
		const byChat = new Map<string, { chatId: string; title: string; extractions: ExtractionRunUsage[] }>();
		for (const r of rows) {
			let bucket = byChat.get(r.chat_id);
			if (!bucket) {
				bucket = { chatId: r.chat_id, title: r.title, extractions: [] };
				byChat.set(r.chat_id, bucket);
			}
			bucket.extractions.push({
				startedAt: r.started_at,
				at: r.at,
				durationMs: r.duration_ms,
				...(r.outcome === "ok" || r.outcome === "failed" || r.outcome === "aborted" ? { outcome: r.outcome } : {}),
				...(typeof r.error === "string" && r.error.length > 0 ? { error: r.error } : {}),
				...(r.stats_json ? { stats: JSON.parse(r.stats_json) } : {}),
				stages: JSON.parse(r.stages_json),
			});
		}
		return [...byChat.values()];
	});
}

function saveSettings(id: string, settings: ChatSettings): void {
	assertValidChatId(id);
	withDb((db) => {
		const row = loadChatRow(db, id);
		if (!row) throw new Error(`Chat not found: ${id}`);
		db.prepare(`UPDATE chats SET settings_json = ?, version = ? WHERE id = ?`).run(
			JSON.stringify(settings),
			CURRENT_CHAT_VERSION,
			id,
		);
	});
}

function renameChat(id: string, title: string): ChatRecord {
	assertValidChatId(id);
	const cleanTitle = title.trim() || "Untitled session";
	const record = withDb((db, dataDir) => {
		const row = loadChatRow(db, id);
		if (!row) throw new Error(`Chat not found: ${id}`);
		db.prepare(`UPDATE chats SET title = ?, version = ? WHERE id = ?`).run(cleanTitle, CURRENT_CHAT_VERSION, id);
		const updatedRow = { ...row, title: cleanTitle, version: CURRENT_CHAT_VERSION };
		const msgRows = db
			.prepare(`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
			.all(id) as Array<{ body_json: string; has_heavy_details: number }>;
		return hydrateChatRecord(db, dataDir, updatedRow, msgRows, {
			rehydrateBlobs: true,
			rehydrateHeavyDetails: true,
			includeSnapshots: true,
		});
	});
	emit("chats-changed", { chatId: id, title: cleanTitle });
	return record;
}

/**
 * Single authoritative transactional chat-purge primitive (WS-1 Pillar 3).
 *
 * Removes FTS5 shadow rows (`chat_messages_fts`, `side_chat_messages_fts`),
 * notebook `source_placements`, scoped vectors, the `chats` row (cascading
 * `chat_messages`, `chat_tool_details`, `chat_image_snapshots`, usage tables,
 * `side_chat_*`, `jobs`, `chat_sources`, `sky_node_evidence`), and any newly
 * unreferenced `corpus_sources` inside the caller's transaction.
 */
export function purgeChatRecordTx(
	db: import("node:sqlite").DatabaseSync,
	chatId: string,
): { removed: boolean; deletedVectors: number; prunedSources: number } {
	db.prepare(`DELETE FROM chat_messages_fts WHERE chat_id = ?`).run(chatId);
	db.prepare(`DELETE FROM side_chat_messages_fts WHERE chat_id = ?`).run(chatId);
	db.prepare(`DELETE FROM source_placements WHERE source_id = ?`).run(chatId);
	const deletedVectors = deleteVectorsByScopeTx(db, chatId, ["chat_message", "side_note"]);
	const res = db.prepare(`DELETE FROM chats WHERE id = ?`).run(chatId);
	const removed = Number(res.changes) > 0;
	const prunedSources = removed ? pruneUnreferencedCorpusSourcesTx(db) : 0;
	return { removed, deletedVectors, prunedSources };
}

function deleteChat(id: string): boolean {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return false;
	const removed = withDb((db, dataDir) => {
		const outcome = withTransaction(db, () => purgeChatRecordTx(db, id));
		if (outcome.removed || outcome.deletedVectors > 0 || outcome.prunedSources > 0) {
			invalidateVectorScanCache(dataDir);
		}
		if (outcome.removed && !isInsideTransaction(db)) {
			try {
				sweepOrphanBlobs(db, dataDir);
			} catch {
				/* Best-effort orphan blob sweep must never fail session deletion. */
			}
		}
		return outcome.removed;
	});
	if (removed) emit("chats-changed", {});
	return removed;
}

function saveTree(id: string, tree: PlanTree): void {
	assertValidChatId(id);
	withDb((db, dataDir) => {
		withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) throw new Error(`Chat not found: ${id}`);
			const msgRows = db
				.prepare(`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
				.all(id) as Array<{ body_json: string; has_heavy_details: number }>;
			const messages = decodeMessageRows(db, dataDir, id, msgRows, {
				rehydrateBlobs: false,
				rehydrateHeavyDetails: true,
			});
			const sessionRole = lookupSessionRoleTx(db, id);
			const meta = computeChatMeta(messages, tree, { sessionRole });
			db.prepare(
				`UPDATE chats SET
					tree_json = ?,
					plan_step_index = ?,
					plan_step_total = ?,
					plan_current_title = ?,
					plan_complete = ?,
					version = ?
				 WHERE id = ?`,
			).run(
				JSON.stringify(tree),
				meta.planStepIndex,
				meta.planStepTotal,
				meta.planCurrentTitle,
				meta.planComplete ? 1 : 0,
				CURRENT_CHAT_VERSION,
				id,
			);
		});
	});
}

function updateSideChats(id: string, update: (threads: SideChatThread[]) => SideChatThread[]): SideChatThread[] | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db, dataDir) => {
		return withTransaction(db, () => {
			const row = loadChatRow(db, id);
			if (!row) return null;
			const current = readSideChats(db, dataDir, id, true);
			const next = update(current);
			writeSideChatsTx(db, dataDir, id, next);
			return next;
		});
	});
}

export const chatStore: ChatStore = {
	createChat,
	getChat,
	getChatMeta,
	getChatForView,
	getChatTail,
	getChatWindowAround,
	searchMessages,
	searchAllMessages,
	searchSideMessages,
	existingChatIds,
	getMessageTextsByIds,
	getToolDetail,
	listExtractionUsage,
	getImageSnapshot,
	listChats,
	saveMessages,
	saveImageSnapshot,
	saveTree,
	saveSettings,
	renameChat,
	deleteChat,
	appendTurnUsage,
	appendExtractionUsage,
	updateSideChats,
};
