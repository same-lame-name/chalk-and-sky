/**
 * Shared SQLite chat persistence codec (used by both live `chatStore` and
 * one-time legacy JSON migration).
 *
 * Responsibilities:
 *  - Dehydrate inline base64 images across `content[]`, `details.images[]`,
 *    `sideChats[].messages[].images[]`, and `imageSnapshots` into `data/blobs/`.
 *  - Offload non-image `details` > 16 KB into `chat_tool_details`.
 *  - Precompute summary metadata (`message_count`, `phase`, `pending_question`,
 *    `pending_problem`, `plan_step_*`) so `listChats()` never touches messages.
 *  - Maintain `chat_messages_fts` (FTS5) in sync with every message write.
 */

import type { DatabaseSync } from "node:sqlite";
import {
	CURRENT_CHAT_VERSION,
	normalizeChatKind,
	type ChatRecord,
	type ChatSettings,
	type ChatSummary,
	type CurriculumSessionRole,
	type ExtractionRunUsage,
	type ImageSnapshot,
	type PlanTree,
	type SideChatThread,
	type TurnUsage,
} from "../../core/contracts.ts";
import { collectCleanConcludeCalls, isCleanPracticeSolve } from "../../core/curriculum-mastery.ts";
import { isPracticeTranscriptEnded, resolveSessionRoleFromMessages } from "../../core/curriculum-watermarks.ts";
import { activeProblemOf, danglingQuestionOf, pendingPluginQuestionOf, type LhMessage } from "../../core/native-messages.ts";
import { phaseAt3Lh, type Phase3 } from "../../core/phases.ts";
import { computePlanPosition } from "../../core/plan-position.ts";
import { scrubIndexableText } from "../../core/remark-citations.ts";
import { dehydrateImages, enrichBlobDimensions, readBlobBase64, rehydrateImages, storeBlobBytes } from "./blobs.ts";

export { scrubIndexableText };

export const HEAVY_DETAIL_THRESHOLD_BYTES = 16 * 1024;

interface HeavyDetailStub {
	__lhHeavyDetail: true;
	detailKey: string;
	byteSize: number;
}

function isHeavyDetailStub(v: unknown): v is HeavyDetailStub {
	return typeof v === "object" && v !== null && (v as Record<string, unknown>).__lhHeavyDetail === true && typeof (v as Record<string, unknown>).detailKey === "string";
}

export function extractPlainText(message: LhMessage): string {
	const rec = message as unknown as Record<string, unknown>;
	const role = typeof rec.role === "string" ? rec.role : "";
	if (role === "custom") {
		const customType = typeof rec.customType === "string" ? rec.customType : "";
		if (
			customType === "curriculum-context" ||
			customType === "curriculum-delta" ||
			customType === "graph-context" ||
			customType === "compaction"
		) {
			return "";
		}
		if (customType === "plugin-problem-submission" && rec.details && typeof rec.details === "object") {
			const det = rec.details as Record<string, unknown>;
			const parts: string[] = [];
			if (typeof det.thinking === "string" && det.thinking.trim()) {
				parts.push(scrubIndexableText(det.thinking));
			}
			const proc = det.processing as { result?: Record<string, unknown>; error?: string } | undefined;
			if (proc?.result && typeof proc.result === "object") {
				const status = typeof proc.result.status === "string" ? proc.result.status : "";
				const summary = typeof proc.result.summary === "string" ? proc.result.summary : "";
				if (status || summary) parts.push(`Submission result: ${[status, summary].filter(Boolean).join(" — ")}`);
			} else if (typeof proc?.error === "string" && proc.error.trim()) {
				parts.push(`Submission error: ${proc.error.trim()}`);
			}
			return parts.join("\n").trim();
		}
	}
	const chunks: string[] = [];
	if (role === "toolResult") {
		// Never index raw JSON `content` blobs from toolResult messages (quiz/problem payloads);
		// keep only human-readable explanation/question/thinking/grading status fields from `details`.
		if (rec.details && typeof rec.details === "object") {
			const det = rec.details as Record<string, unknown>;
			if (typeof det.questionText === "string") chunks.push(scrubIndexableText(det.questionText));
			if (typeof det.explanation === "string") chunks.push(scrubIndexableText(det.explanation));
			if (typeof det.thinking === "string") chunks.push(scrubIndexableText(det.thinking));
			const grading = det.grading as { result?: Record<string, unknown> } | undefined;
			if (grading?.result && typeof grading.result === "object") {
				const status = typeof grading.result.status === "string" ? grading.result.status : "";
				const summary = typeof grading.result.summary === "string" ? grading.result.summary : "";
				if (status || summary) chunks.push(`Grading: ${[status, summary].filter(Boolean).join(" — ")}`);
			}
		}
		return chunks.map((c) => c.trim()).filter(Boolean).join("\n").trim();
	}
	const content = rec.content;
	if (typeof content === "string") {
		chunks.push(scrubIndexableText(content));
	} else if (Array.isArray(content)) {
		for (const block of content) {
			if (typeof block !== "object" || block === null) continue;
			const b = block as Record<string, unknown>;
			if (b.type === "text" && typeof b.text === "string") {
				chunks.push(scrubIndexableText(b.text));
			} else if (role === "assistant" && b.type === "toolCall" && b.name === "conclude") {
				// Index settled Practice conclude outcomes/verdicts/misconceptions (never active open modelSolutions).
				const args = (b.arguments ?? {}) as Record<string, unknown>;
				const outcome = typeof args.outcome === "string" ? args.outcome : "";
				if (outcome && outcome !== "dismissed") {
					const parts = [
						`Practice conclude (${outcome}${typeof args.missClass === "string" ? `, ${args.missClass}` : ""})`,
						typeof args.verdict === "string" ? scrubIndexableText(args.verdict) : "",
						typeof args.misconception === "string" ? `Misconception: ${scrubIndexableText(args.misconception)}` : "",
					].filter(Boolean);
					if (parts.length > 0) chunks.push(parts.join(" — "));
				}
			} else if (
				role === "assistant" &&
				b.type === "toolCall" &&
				(b.name === "problem" || b.name === "coding_problem")
			) {
				// Index learner-visible posed problem title & statement ONLY (NEVER modelSolution, starterCode solutions, or hidden tests).
				const args = (b.arguments ?? {}) as Record<string, unknown>;
				const title = typeof args.title === "string" ? scrubIndexableText(args.title).trim() : "";
				const statement = typeof args.statement === "string" ? scrubIndexableText(args.statement).trim() : "";
				const parts = [title, statement].filter(Boolean);
				if (parts.length > 0) chunks.push(parts.join("\n"));
			} else if (
				role === "assistant" &&
				b.type === "toolCall" &&
				(b.name === "quiz" || b.name === "explain" || b.name === "probe" || b.name === "recall")
			) {
				// Index learner-visible posed question ONLY (NEVER correctAnswer or explanation).
				const args = (b.arguments ?? {}) as Record<string, unknown>;
				const question = typeof args.question === "string" ? scrubIndexableText(args.question).trim() : "";
				if (question) chunks.push(question);
			}
		}
	}
	return chunks.map((c) => c.trim()).filter(Boolean).join("\n").trim();
}

export interface ComputedChatMeta {
	messageCount: number;
	phase: Phase3;
	pendingQuestion: boolean;
	pendingProblem: boolean;
	planStepIndex: number | null;
	planStepTotal: number | null;
	planCurrentTitle: string | null;
	planComplete: boolean;
	practiceConcludedCount: number;
	practiceCleanCount: number;
	practiceEnded: boolean;
}

export function computeChatMeta(
	messages: readonly LhMessage[],
	tree?: PlanTree,
	options?: { readonly sessionRole?: CurriculumSessionRole | null },
): ComputedChatMeta {
	let phase: Phase3 = "probe";
	let pendingQuestion = false;
	let pendingProblem = false;
	try {
		phase = phaseAt3Lh(messages as LhMessage[]);
		pendingQuestion =
			danglingQuestionOf(messages as LhMessage[]) !== null ||
			pendingPluginQuestionOf(messages as LhMessage[]) !== undefined;
		pendingProblem = activeProblemOf(messages as LhMessage[]) !== null;
	} catch {
		// Isolate malformed legacy message lists so sidebar listing stays resilient.
	}

	let planStepIndex: number | null = null;
	let planStepTotal: number | null = null;
	let planCurrentTitle: string | null = null;
	let planComplete = false;
	if (tree && Array.isArray(tree.nodes) && tree.nodes.length > 0) {
		planStepTotal = tree.nodes.length;
		try {
			const pos = computePlanPosition(tree, messages);
			planStepIndex = pos.displayIndex;
			planStepTotal = pos.total > 0 ? pos.total : planStepTotal;
			planCurrentTitle = pos.currentTitle;
			planComplete = pos.complete;
		} catch {
			// Leave plan step fields null if tree/messages don't derive cleanly.
		}
	}

	let practiceConcludedCount = 0;
	let practiceCleanCount = 0;
	let practiceEnded = false;
	try {
		const resolvedRole = resolveSessionRoleFromMessages(messages, options?.sessionRole);
		const settledConcludes = collectCleanConcludeCalls(messages).filter((c) => !c.isSyntheticDismissal);
		practiceConcludedCount = settledConcludes.length;
		practiceCleanCount = settledConcludes.filter(isCleanPracticeSolve).length;
		practiceEnded = isPracticeTranscriptEnded(messages, resolvedRole);
	} catch {
		// Keep practice summary defaults on malformed legacy transcripts.
	}

	return {
		messageCount: messages.length,
		phase,
		pendingQuestion,
		pendingProblem,
		planStepIndex,
		planStepTotal,
		planCurrentTitle,
		planComplete,
		practiceConcludedCount,
		practiceCleanCount,
		practiceEnded,
	};
}

/** Persist messages, heavy tool details, and FTS5 entries for `chatId` inside an
 *  active transaction using common-prefix delta detection: unchanged leading rows
 *  are untouched (making normal turn appends O(delta) with zero DELETEs or FTS5 rebuilds). */
export function writeChatMessagesTx(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	messages: readonly LhMessage[],
): void {
	const existingRows = db
		.prepare(
			`SELECT seq, id, role, custom_type, created_ms, has_heavy_details, body_json
			 FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`,
		)
		.all(chatId) as Array<{
		seq: number;
		id: string;
		role: string;
		custom_type: string | null;
		created_ms: number;
		has_heavy_details: number;
		body_json: string;
	}>;

	const existingDetails = new Map<string, { messageId: string; byteSize: number; detailsJson: string }>();
	if (existingRows.some((r) => r.has_heavy_details === 1)) {
		for (const row of db
			.prepare(`SELECT tool_call_id, message_id, byte_size, details_json FROM chat_tool_details WHERE chat_id = ?`)
			.all(chatId) as Array<{ tool_call_id: string; message_id: string; byte_size: number; details_json: string }>) {
			existingDetails.set(row.tool_call_id, {
				messageId: row.message_id,
				byteSize: row.byte_size,
				detailsJson: row.details_json,
			});
		}
	}

	// Prepare normalized rows lazily; stop prefix match at the first differing seq.
	// Plain text extraction for FTS5 is deferred strictly to inserted tail rows.
	interface PreparedRow {
		seq: number;
		msgId: string;
		role: string;
		customType: string | null;
		createdMs: number;
		hasHeavy: number;
		bodyJson: string;
		heavyDetail?: { key: string; byteSize: number; detailsJson: string };
	}

	const prepareRow = (seq: number): PreparedRow => {
		const rawMsg = messages[seq]!;
		const dehydrated = dehydrateImages(db, dataDir, rawMsg) as unknown as Record<string, unknown>;
		const msgId = typeof dehydrated.id === "string" && dehydrated.id.length > 0 ? dehydrated.id : `__seq_${seq}`;
		const role = typeof dehydrated.role === "string" ? dehydrated.role : "custom";
		const customType = typeof dehydrated.customType === "string" ? dehydrated.customType : null;
		const createdMs = typeof dehydrated.timestamp === "number" && Number.isFinite(dehydrated.timestamp) ? Math.trunc(dehydrated.timestamp) : 0;

		let hasHeavy = 0;
		let toStore: Record<string, unknown> = dehydrated;
		let heavyDetail: PreparedRow["heavyDetail"];

		if (dehydrated.details !== undefined) {
			const detailKey =
				typeof dehydrated.toolCallId === "string" && dehydrated.toolCallId.length > 0
					? dehydrated.toolCallId
					: msgId;
			if (isHeavyDetailStub(dehydrated.details)) {
				const prev = existingDetails.get(dehydrated.details.detailKey);
				if (prev) {
					hasHeavy = 1;
					heavyDetail = { key: dehydrated.details.detailKey, byteSize: prev.byteSize, detailsJson: prev.detailsJson };
				}
			} else {
				const detJson = JSON.stringify(dehydrated.details);
				const detBytes = Buffer.byteLength(detJson);
				if (detBytes > HEAVY_DETAIL_THRESHOLD_BYTES) {
					hasHeavy = 1;
					heavyDetail = { key: detailKey, byteSize: detBytes, detailsJson: detJson };
					const stub: HeavyDetailStub = { __lhHeavyDetail: true, detailKey, byteSize: detBytes };
					toStore = { ...dehydrated, details: stub };
				}
			}
		}

		const bodyJson = JSON.stringify(toStore);
		return { seq, msgId, role, customType, createdMs, hasHeavy, bodyJson, heavyDetail };
	};

	let prefixLen = 0;
	let firstChanged: PreparedRow | undefined;
	const maxPrefix = Math.min(existingRows.length, messages.length);
	while (prefixLen < maxPrefix) {
		const prev = existingRows[prefixLen]!;
		const raw = messages[prefixLen]! as unknown as Record<string, unknown>;
		const rawId = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : `__seq_${prefixLen}`;
		if (prev.seq !== prefixLen || prev.id !== rawId) break;
		const next = prepareRow(prefixLen);
		if (
			prev.role !== next.role ||
			prev.custom_type !== next.customType ||
			prev.created_ms !== next.createdMs ||
			prev.has_heavy_details !== next.hasHeavy ||
			prev.body_json !== next.bodyJson ||
			(next.heavyDetail && existingDetails.get(next.heavyDetail.key)?.detailsJson !== next.heavyDetail.detailsJson)
		) {
			firstChanged = next;
			break;
		}
		prefixLen++;
	}

	// Exact no-op write: nothing changed at all.
	if (prefixLen === existingRows.length && prefixLen === messages.length) {
		return;
	}

	// Delete only the replaced tail (zero DELETEs on the common append-only fast path!).
	if (prefixLen < existingRows.length) {
		db.prepare(`DELETE FROM chat_messages WHERE chat_id = ? AND seq >= ?`).run(chatId, prefixLen);
		const deleteFts = db.prepare(`DELETE FROM chat_messages_fts WHERE chat_id = ? AND message_id = ?`);
		const deleteDetailByMsg = db.prepare(`DELETE FROM chat_tool_details WHERE chat_id = ? AND message_id = ?`);
		for (let i = prefixLen; i < existingRows.length; i++) {
			const old = existingRows[i]!;
			deleteFts.run(chatId, old.id);
			if (old.has_heavy_details) {
				deleteDetailByMsg.run(chatId, old.id);
			}
		}
	}

	const insertMsg = db.prepare(
		`INSERT INTO chat_messages (chat_id, seq, id, role, custom_type, created_ms, has_heavy_details, body_json, plain_text)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	const insertDetail = db.prepare(
		`INSERT OR REPLACE INTO chat_tool_details (chat_id, tool_call_id, message_id, byte_size, details_json)
		 VALUES (?, ?, ?, ?, ?)`,
	);
	const insertFts = db.prepare(
		`INSERT INTO chat_messages_fts (chat_id, message_id, plain_text) VALUES (?, ?, ?)`,
	);

	for (let seq = prefixLen; seq < messages.length; seq++) {
		const row = seq === prefixLen && firstChanged ? firstChanged : prepareRow(seq);
		const plainText = extractPlainText(messages[seq]!);
		if (row.heavyDetail) {
			insertDetail.run(chatId, row.heavyDetail.key, row.msgId, row.heavyDetail.byteSize, row.heavyDetail.detailsJson);
		}
		insertMsg.run(chatId, row.seq, row.msgId, row.role, row.customType, row.createdMs, row.hasHeavy, row.bodyJson, plainText);
		if ((row.role === "user" || row.role === "assistant") && plainText.length > 0) {
			insertFts.run(chatId, row.msgId, plainText);
		}
	}
}

/**
 * Recompute `chat_messages.plain_text` from `body_json` via `extractPlainText`
 * and repopulate `chat_messages_fts` strictly from learner/tutor prose (`user` / `assistant`),
 * purging legacy `lh-citation://` query payloads and raw `toolResult` JSON.
 */
export function rebuildChatMessagesFtsTx(db: DatabaseSync): void {
	db.prepare(`DELETE FROM chat_messages_fts`).run();
	const rows = db
		.prepare(`SELECT chat_id, seq, id, role, body_json FROM chat_messages ORDER BY chat_id, seq ASC`)
		.all() as Array<{ chat_id: string; seq: number; id: string; role: string; body_json: string }>;
	const updPlain = db.prepare(`UPDATE chat_messages SET plain_text = ? WHERE chat_id = ? AND seq = ?`);
	const insFts = db.prepare(
		`INSERT INTO chat_messages_fts (chat_id, message_id, plain_text) VALUES (?, ?, ?)`,
	);
	for (const r of rows) {
		try {
			const parsed = JSON.parse(r.body_json) as LhMessage;
			const plain = extractPlainText(parsed);
			updPlain.run(plain, r.chat_id, r.seq);
			if ((r.role === "user" || r.role === "assistant") && plain.length > 0) {
				insFts.run(r.chat_id, r.id, plain);
			}
		} catch {
			// Skip malformed legacy rows rather than aborting migration.
		}
	}
}

export function extractSideMessagePlainText(msg: { text?: unknown; quotes?: unknown }): string {
	const parts: string[] = [];
	if (typeof msg.text === "string" && msg.text.trim()) {
		const scrubbed = scrubIndexableText(msg.text).trim();
		if (scrubbed) parts.push(scrubbed);
	}
	if (Array.isArray(msg.quotes)) {
		for (const q of msg.quotes) {
			if (typeof q === "string" && q.trim()) {
				const scrubbed = scrubIndexableText(q).trim();
				if (scrubbed) parts.push(scrubbed);
			}
		}
	}
	return parts.join("\n").trim();
}

export function rebuildSideChatMessagesFtsTx(db: DatabaseSync): void {
	db.prepare(`DELETE FROM side_chat_messages_fts`).run();
	const rows = db
		.prepare(`SELECT chat_id, thread_id, id, body_json FROM side_chat_messages ORDER BY chat_id, thread_id, seq ASC`)
		.all() as Array<{ chat_id: string; thread_id: string; id: string; body_json: string }>;
	const ins = db.prepare(
		`INSERT INTO side_chat_messages_fts (chat_id, thread_id, message_id, plain_text) VALUES (?, ?, ?, ?)`,
	);
	for (const r of rows) {
		try {
			const parsed = JSON.parse(r.body_json) as { text?: unknown; quotes?: unknown };
			const plain = extractSideMessagePlainText(parsed);
			if (plain) ins.run(r.chat_id, r.thread_id, r.id, plain);
		} catch {
			// Skip malformed legacy side-message rows rather than aborting migration.
		}
	}
}

export function writeSideChatsTx(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	threads: readonly SideChatThread[],
): void {
	const existingThreads = db
		.prepare(`SELECT id FROM side_chat_threads WHERE chat_id = ?`)
		.all(chatId) as Array<{ id: string }>;
	const incomingIds = new Set(threads.map((t) => t.id));

	const deleteThread = db.prepare(`DELETE FROM side_chat_threads WHERE chat_id = ? AND id = ?`);
	const deleteThreadFts = db.prepare(`DELETE FROM side_chat_messages_fts WHERE chat_id = ? AND thread_id = ?`);
	for (const row of existingThreads) {
		if (!incomingIds.has(row.id)) {
			deleteThreadFts.run(chatId, row.id);
			deleteThread.run(chatId, row.id);
		}
	}
	if (threads.length === 0) return;

	const upsertThread = db.prepare(
		`INSERT INTO side_chat_threads (chat_id, id, seq, open, created_at, anchor_json, context_snapshot_json, lesson_context_json)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(chat_id, id) DO UPDATE SET
			seq = excluded.seq,
			open = excluded.open,
			anchor_json = excluded.anchor_json,
			context_snapshot_json = excluded.context_snapshot_json,
			lesson_context_json = excluded.lesson_context_json`,
	);
	const selectExistingMsgs = db.prepare(
		`SELECT seq, id, body_json FROM side_chat_messages WHERE chat_id = ? AND thread_id = ? ORDER BY seq ASC`,
	);
	const deleteMsgsFrom = db.prepare(
		`DELETE FROM side_chat_messages WHERE chat_id = ? AND thread_id = ? AND seq >= ?`,
	);
	const deleteMsgFts = db.prepare(
		`DELETE FROM side_chat_messages_fts WHERE chat_id = ? AND thread_id = ? AND message_id = ?`,
	);
	const insertMsg = db.prepare(
		`INSERT INTO side_chat_messages (chat_id, thread_id, seq, id, role, at, body_json)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
	);
	const insertFts = db.prepare(
		`INSERT INTO side_chat_messages_fts (chat_id, thread_id, message_id, plain_text)
		 VALUES (?, ?, ?, ?)`,
	);

	for (let ti = 0; ti < threads.length; ti++) {
		const thread = threads[ti]!;
		const ctxSnap = thread.contextSnapshot ? dehydrateImages(db, dataDir, thread.contextSnapshot) : null;
		upsertThread.run(
			chatId,
			thread.id,
			ti,
			thread.open ? 1 : 0,
			thread.createdAt,
			JSON.stringify(thread.anchor),
			ctxSnap ? JSON.stringify(ctxSnap) : null,
			thread.lessonContext ? JSON.stringify(thread.lessonContext) : null,
		);

		const existingMsgs = selectExistingMsgs.all(chatId, thread.id) as Array<{
			seq: number;
			id: string;
			body_json: string;
		}>;
		const prepared = thread.messages.map((rawMsg) => {
			const m = dehydrateImages(db, dataDir, rawMsg);
			return { m, bodyJson: JSON.stringify(m) };
		});

		let prefixLen = 0;
		const minLen = Math.min(existingMsgs.length, prepared.length);
		while (
			prefixLen < minLen &&
			existingMsgs[prefixLen]!.seq === prefixLen &&
			existingMsgs[prefixLen]!.id === prepared[prefixLen]!.m.id &&
			existingMsgs[prefixLen]!.body_json === prepared[prefixLen]!.bodyJson
		) {
			prefixLen++;
		}

		if (prefixLen === existingMsgs.length && prefixLen === prepared.length) {
			continue;
		}

		if (prefixLen < existingMsgs.length) {
			for (let i = prefixLen; i < existingMsgs.length; i++) {
				deleteMsgFts.run(chatId, thread.id, existingMsgs[i]!.id);
			}
			deleteMsgsFrom.run(chatId, thread.id, prefixLen);
		}

		for (let mi = prefixLen; mi < prepared.length; mi++) {
			const { m, bodyJson } = prepared[mi]!;
			insertMsg.run(chatId, thread.id, mi, m.id, m.role, m.at, bodyJson);
			const plain = extractSideMessagePlainText(m);
			if (plain) insertFts.run(chatId, thread.id, m.id, plain);
		}
	}
}

export function insertImageSnapshotTx(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	snapshotId: string,
	image: ImageSnapshot,
): void {
	const bytes = Buffer.from(image.data, "base64");
	const sha256 = storeBlobBytes(db, dataDir, bytes, image.mimeType, {
		width: image.width,
		height: image.height,
	});
	db.prepare(
		`INSERT OR IGNORE INTO chat_image_snapshots (chat_id, snapshot_id, sha256, mime_type, width, height)
		 VALUES (?, ?, ?, ?, ?, ?)`,
	).run(chatId, snapshotId, sha256, image.mimeType, image.width, image.height);
}

/** Insert a complete `ChatRecord` (used during migration and tests). Must run inside an active transaction. */
export function insertFullChatRecordTx(db: DatabaseSync, dataDir: string, record: ChatRecord): void {
	const messages = Array.isArray(record.messages) ? record.messages : [];
	const meta = computeChatMeta(messages, record.tree);
	const version = typeof record.version === "number" ? record.version : CURRENT_CHAT_VERSION;
	db.prepare(
		`INSERT OR REPLACE INTO chats (
			id, title, kind, created_at, updated_at, message_count, phase,
			pending_question, pending_problem, plan_step_index, plan_step_total,
			plan_current_title, plan_complete, practice_concluded_count,
			practice_clean_count, practice_ended, settings_json, tree_json, version
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		record.id,
		record.title || "Untitled session",
		record.kind ?? "teach",
		record.createdAt,
		record.updatedAt,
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
		record.settings ? JSON.stringify(record.settings) : null,
		record.tree ? JSON.stringify(record.tree) : null,
		version,
	);

	writeChatMessagesTx(db, dataDir, record.id, messages);

	if (record.imageSnapshots) {
		for (const [snapshotId, image] of Object.entries(record.imageSnapshots)) {
			if (image && typeof image.data === "string") {
				insertImageSnapshotTx(db, dataDir, record.id, snapshotId, image);
			}
		}
	}

	if (record.turns?.length) {
		const insTurn = db.prepare(
			`INSERT OR IGNORE INTO chat_turns_usage (chat_id, turn_id, seq, message_id, at, model, steps_json)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		);
		for (let i = 0; i < record.turns.length; i++) {
			const t = record.turns[i]!;
			insTurn.run(record.id, t.id, i, t.messageId ?? "", t.at, t.model, JSON.stringify(t.steps));
		}
	}

	if (record.extractions?.length) {
		const insExt = db.prepare(
			`INSERT OR IGNORE INTO chat_extraction_usage (chat_id, started_at, seq, at, duration_ms, outcome, error, stats_json, stages_json)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		);
		for (let i = 0; i < record.extractions.length; i++) {
			const e = record.extractions[i]!;
			insExt.run(
				record.id,
				e.startedAt,
				i,
				e.at,
				e.durationMs,
				e.outcome ?? null,
				e.error ?? null,
				e.stats ? JSON.stringify(e.stats) : null,
				JSON.stringify(e.stages),
			);
		}
	}

	if (record.sideChats?.length) {
		writeSideChatsTx(db, dataDir, record.id, record.sideChats);
	}
}

export interface ChatRow {
	id: string;
	title: string;
	kind: string;
	created_at: string;
	updated_at: string;
	message_count: number;
	phase: string;
	pending_question: number;
	pending_problem: number;
	plan_step_index: number | null;
	plan_step_total: number | null;
	plan_current_title: string | null;
	plan_complete?: number;
	practice_concluded_count?: number;
	practice_clean_count?: number;
	practice_ended?: number;
	settings_json: string | null;
	tree_json: string | null;
	curriculum_id?: string | null;
	curriculum_title?: string | null;
	curriculum_unit_id?: string | null;
	curriculum_step_code?: string | null;
	curriculum_unit_status?: string | null;
	curriculum_role?: string | null;
	version: number;
}

const warnedCorruptChatFields = new Set<string>();
function safeParseChatJson<T>(raw: string | null | undefined, chatId: string, field: string): T | undefined {
	if (!raw) return undefined;
	try {
		return JSON.parse(raw) as T;
	} catch {
		const key = `${chatId}:${field}`;
		if (!warnedCorruptChatFields.has(key)) {
			warnedCorruptChatFields.add(key);
			console.warn(`[chat-codec] ignoring corrupt ${field} JSON for chat ${chatId}`);
		}
		return undefined;
	}
}

export function rowToChatSummary(row: ChatRow): ChatSummary {
	const settings = safeParseChatJson<ChatSettings>(row.settings_json, row.id, "settings_json");
	const planPosition =
		row.plan_step_index !== null &&
		row.plan_step_total !== null &&
		row.plan_step_index > 0 &&
		row.plan_step_total > 0 &&
		typeof row.plan_current_title === "string" &&
		row.plan_current_title.trim().length > 0
			? {
					title: row.plan_current_title,
					index: row.plan_step_index,
					total: row.plan_step_total,
				}
			: undefined;
	const normalizedKind = normalizeChatKind(row.kind);
	const planComplete = row.plan_complete === 1;
	const hasPracticeStats =
		normalizedKind === "practice" ||
		(row.practice_concluded_count ?? 0) > 0 ||
		row.practice_ended === 1;
	return {
		id: row.id,
		title: row.title,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		kind: normalizedKind,
		messageCount: row.message_count,
		phase: (row.phase === "plan" || row.phase === "teach" ? row.phase : "probe"),
		pendingQuestion: row.pending_question === 1,
		pendingProblem: row.pending_problem === 1,
		...(planPosition ? { planPosition } : {}),
		...(planComplete ? { planComplete: true } : {}),
		...(hasPracticeStats
			? {
					practiceConcludedCount: Number(row.practice_concluded_count ?? 0),
					practiceCleanCount: Number(row.practice_clean_count ?? 0),
					practiceEnded: row.practice_ended === 1,
				}
			: {}),
		...(settings ? { settings } : {}),
		...(row.curriculum_id ? { curriculumId: row.curriculum_id } : {}),
		...(row.curriculum_title ? { curriculumTitle: row.curriculum_title } : {}),
		...(row.curriculum_unit_id ? { curriculumUnitId: row.curriculum_unit_id } : {}),
		...(row.curriculum_step_code ? { curriculumStepCode: row.curriculum_step_code } : {}),
		...(row.curriculum_unit_status
			? { curriculumUnitStatus: row.curriculum_unit_status as ChatSummary["curriculumUnitStatus"] }
			: {}),
		...(row.curriculum_role === "lesson" || row.curriculum_role === "practice" || row.curriculum_role === "skip_challenge"
			? { curriculumRole: row.curriculum_role }
			: {}),
	};
}

/** Single-handle transactional message hydration helper (zero `withDb()` re-entrancy). */
export function readChatMessagesTx(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	options: { rehydrateBlobs?: boolean; rehydrateHeavyDetails?: boolean } = {},
): LhMessage[] {
	const msgRows = db
		.prepare(`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`)
		.all(chatId) as Array<{ body_json: string; has_heavy_details: number }>;
	return decodeMessageRows(db, dataDir, chatId, msgRows, {
		rehydrateBlobs: options.rehydrateBlobs ?? false,
		rehydrateHeavyDetails: options.rehydrateHeavyDetails ?? true,
	});
}

/**
 * Idempotent schema v2 backfill: recompute `plan_step_index`, `plan_step_total`,
 * and `plan_current_title` for any persisted session that has a `tree_json`
 * snapshot without populated plan summary columns.
 */
export function backfillChatPlanPositionsTx(db: DatabaseSync, dataDir: string): number {
	const rows = db
		.prepare(
			`SELECT id, tree_json FROM chats
			 WHERE tree_json IS NOT NULL AND plan_step_total IS NULL`,
		)
		.all() as Array<{ id: string; tree_json: string }>;
	if (rows.length === 0) return 0;

	const selectMsgs = db.prepare(
		`SELECT body_json, has_heavy_details FROM chat_messages WHERE chat_id = ? ORDER BY seq ASC`,
	);
	const updateChat = db.prepare(
		`UPDATE chats
		 SET plan_step_index = ?, plan_step_total = ?, plan_current_title = ?
		 WHERE id = ?`,
	);

	let updated = 0;
	for (const row of rows) {
		try {
			const tree = JSON.parse(row.tree_json) as PlanTree;
			const msgRows = selectMsgs.all(row.id) as Array<{ body_json: string; has_heavy_details: number }>;
			const messages = decodeMessageRows(db, dataDir, row.id, msgRows, {
				rehydrateBlobs: false,
				rehydrateHeavyDetails: false,
			});
			const meta = computeChatMeta(messages, tree);
			updateChat.run(meta.planStepIndex, meta.planStepTotal, meta.planCurrentTitle, row.id);
			updated++;
		} catch {
			// Isolate malformed legacy trees so database open never fails.
		}
	}
	return updated;
}

export function decodeMessageRows(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	rows: Array<{ body_json: string; has_heavy_details: number }>,
	options: { rehydrateBlobs: boolean; rehydrateHeavyDetails: boolean },
): LhMessage[] {
	let detailsMap: Map<string, unknown> | null = null;
	if (options.rehydrateHeavyDetails && rows.some((r) => r.has_heavy_details === 1)) {
		detailsMap = new Map();
		const detailRows = db
			.prepare(`SELECT tool_call_id, details_json FROM chat_tool_details WHERE chat_id = ?`)
			.all(chatId) as Array<{ tool_call_id: string; details_json: string }>;
		for (const d of detailRows) {
			try {
				detailsMap.set(d.tool_call_id, JSON.parse(d.details_json));
			} catch {
				// ignore corrupt detail json
			}
		}
	}

	const dimsCache = new Map<string, { width: number; height: number } | null>();
	const out: LhMessage[] = [];
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i]!;
		let parsed = safeParseChatJson<Record<string, unknown>>(row.body_json, chatId, `chat_messages[${i}]`);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
		if (options.rehydrateHeavyDetails && detailsMap && isHeavyDetailStub(parsed.details)) {
			const restored = detailsMap.get(parsed.details.detailKey);
			if (restored !== undefined) {
				parsed = { ...parsed, details: restored };
			}
		}
		if (options.rehydrateBlobs) {
			parsed = rehydrateImages(db, dataDir, parsed, true);
		} else {
			parsed = enrichBlobDimensions(db, dataDir, parsed, dimsCache);
		}
		out.push(parsed as unknown as LhMessage);
	}
	return out;
}

export function readSideChats(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
	rehydrateBlobs: boolean,
): SideChatThread[] {
	const threadRows = db
		.prepare(
			`SELECT id, open, created_at, anchor_json, context_snapshot_json, lesson_context_json
			 FROM side_chat_threads WHERE chat_id = ? ORDER BY seq ASC`,
		)
		.all(chatId) as Array<{
		id: string;
		open: number;
		created_at: string;
		anchor_json: string;
		context_snapshot_json: string | null;
		lesson_context_json: string | null;
	}>;
	if (threadRows.length === 0) return [];

	const msgRows = db
		.prepare(
			`SELECT thread_id, body_json FROM side_chat_messages
			 WHERE chat_id = ? ORDER BY thread_id ASC, seq ASC`,
		)
		.all(chatId) as Array<{ thread_id: string; body_json: string }>;
	const byThread = new Map<string, SideChatThread["messages"]>();
	const dimsCache = new Map<string, { width: number; height: number } | null>();
	for (let i = 0; i < msgRows.length; i++) {
		const r = msgRows[i]!;
		const raw = safeParseChatJson<SideChatThread["messages"][number]>(r.body_json, chatId, `side_chat_messages[${r.thread_id}:${i}]`);
		if (!raw) continue;
		const msg = rehydrateBlobs
			? rehydrateImages(db, dataDir, raw, true)
			: enrichBlobDimensions(db, dataDir, raw, dimsCache);
		const list = byThread.get(r.thread_id);
		if (list) list.push(msg);
		else byThread.set(r.thread_id, [msg]);
	}

	const threads: SideChatThread[] = [];
	for (const t of threadRows) {
		const anchor = safeParseChatJson<SideChatThread["anchor"]>(t.anchor_json, chatId, `side_chat_threads[${t.id}].anchor_json`);
		if (!anchor) continue;
		const ctxRaw = safeParseChatJson<SideChatThread["contextSnapshot"]>(
			t.context_snapshot_json,
			chatId,
			`side_chat_threads[${t.id}].context_snapshot_json`,
		);
		const contextSnapshot = ctxRaw && rehydrateBlobs ? rehydrateImages(db, dataDir, ctxRaw, true) : ctxRaw;
		const lessonContext = safeParseChatJson<SideChatThread["lessonContext"]>(
			t.lesson_context_json,
			chatId,
			`side_chat_threads[${t.id}].lesson_context_json`,
		);
		threads.push({
			id: t.id,
			anchor,
			open: t.open === 1,
			createdAt: t.created_at,
			messages: byThread.get(t.id) ?? [],
			...(lessonContext ? { lessonContext } : {}),
			...(contextSnapshot ? { contextSnapshot } : {}),
		});
	}
	return threads;
}

export function readImageSnapshots(
	db: DatabaseSync,
	dataDir: string,
	chatId: string,
): Record<string, ImageSnapshot> | undefined {
	const rows = db
		.prepare(`SELECT snapshot_id, sha256, mime_type, width, height FROM chat_image_snapshots WHERE chat_id = ?`)
		.all(chatId) as Array<{
		snapshot_id: string;
		sha256: string;
		mime_type: "image/png" | "image/jpeg";
		width: number;
		height: number;
	}>;
	if (rows.length === 0) return undefined;
	const out: Record<string, ImageSnapshot> = {};
	for (const r of rows) {
		const data = readBlobBase64(db, dataDir, r.sha256);
		if (data !== null) {
			out[r.snapshot_id] = { mimeType: r.mime_type, data, width: r.width, height: r.height };
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

export function readTurnUsage(db: DatabaseSync, chatId: string): TurnUsage[] | undefined {
	const rows = db
		.prepare(`SELECT turn_id, message_id, at, model, steps_json FROM chat_turns_usage WHERE chat_id = ? ORDER BY seq ASC`)
		.all(chatId) as Array<{
		turn_id: string;
		message_id: string;
		at: string;
		model: string;
		steps_json: string;
	}>;
	if (rows.length === 0) return undefined;
	return rows.map((r) => ({
		id: r.turn_id,
		messageId: r.message_id,
		at: r.at,
		model: r.model,
		steps: JSON.parse(r.steps_json),
	}));
}

export function readExtractionUsage(db: DatabaseSync, chatId: string): ExtractionRunUsage[] | undefined {
	const rows = db
		.prepare(
			`SELECT started_at, at, duration_ms, outcome, error, stats_json, stages_json
			 FROM chat_extraction_usage WHERE chat_id = ? ORDER BY seq ASC`,
		)
		.all(chatId) as Array<{
		started_at: number;
		at: string;
		duration_ms: number;
		outcome: string | null;
		error: string | null;
		stats_json: string | null;
		stages_json: string;
	}>;
	if (rows.length === 0) return undefined;
	return rows.map((r) => ({
		startedAt: r.started_at,
		at: r.at,
		durationMs: r.duration_ms,
		...(r.outcome === "ok" || r.outcome === "failed" || r.outcome === "aborted" ? { outcome: r.outcome } : {}),
		...(typeof r.error === "string" && r.error.length > 0 ? { error: r.error } : {}),
		...(r.stats_json ? { stats: JSON.parse(r.stats_json) } : {}),
		stages: JSON.parse(r.stages_json),
	}));
}
