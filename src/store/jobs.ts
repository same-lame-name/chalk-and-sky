/**
 * JobStore — SQLite WAL adapter (`workbench.db`, `jobs` table).
 *
 * Eliminates the B0 `O(chats × jobs)` synchronous filesystem scan:
 *  - `listRunningJobs()` uses partial index `idx_jobs_active` (`< 0.3 ms`).
 *  - `listRecoverableJobs()` fetches both `status = 'running'` and
 *    `delivery_status = 'pending'` in one indexed scan (`< 0.3 ms`).
 *  - `listJobs(chatId)` and `findJobByToolCallId(chatId, toolCallId)` use
 *    `idx_jobs_chat` and `idx_jobs_tool_call`.
 */

import { randomUUID } from "node:crypto";
import { emit } from "../core/events.ts";
import type { CreateJobInit, JobPatch, JobStore } from "../core/ports.ts";
import { DEFAULT_JOB_BUDGETS, isBuiltinJobKind, type DeliveryBlockedReason, type JobRecord } from "../core/contracts.ts";
import { withDb, withTransaction } from "./sqlite/db.ts";

interface JobRow {
	id: string;
	kind: JobRecord["kind"];
	chat_id: string;
	tool_call_id: string;
	status: JobRecord["status"];
	activity: string;
	created_at: string;
	updated_at: string;
	delivery_kind: "result" | "abort" | "failure" | null;
	delivery_status: "pending" | "blocked" | "delivered" | null;
	delivery_blocked_reason: DeliveryBlockedReason | null;
	delivery_blocked_provider: string | null;
	input_json: string | null;
	result_json: string | null;
	error: string | null;
	usage_json: string | null;
	plugin_json: string | null;
	attempt_count?: number | null;
	max_attempts?: number | null;
	step_budget?: number | null;
	token_budget?: number | null;
}

const warnedCorruptJobFields = new Set<string>();
function safeParseJobJson<T>(raw: string | null, jobId: string, field: string): T | undefined {
	if (raw === null) return undefined;
	try {
		return JSON.parse(raw) as T;
	} catch {
		const key = `${jobId}:${field}`;
		if (!warnedCorruptJobFields.has(key)) {
			warnedCorruptJobFields.add(key);
			console.warn(`[jobs] ignoring corrupt ${field} JSON for job ${jobId}`);
		}
		return undefined;
	}
}

function rowToJob(row: JobRow): JobRecord {
	const delivery =
		row.delivery_kind && row.delivery_status
			? {
					kind: row.delivery_kind,
					status: row.delivery_status,
					...(row.delivery_status === "blocked" && row.delivery_blocked_reason
						? { blockedReason: row.delivery_blocked_reason }
						: {}),
					...(row.delivery_status === "blocked" && row.delivery_blocked_provider
						? { blockedProvider: row.delivery_blocked_provider }
						: {}),
				}
			: undefined;
	const input = safeParseJobJson<JobRecord["input"]>(row.input_json, row.id, "input_json");
	const result = safeParseJobJson<JobRecord["result"]>(row.result_json, row.id, "result_json");
	const usage = safeParseJobJson<JobRecord["usage"]>(row.usage_json, row.id, "usage_json");
	const plugin = safeParseJobJson<JobRecord["plugin"]>(row.plugin_json, row.id, "plugin_json");
	return {
		id: row.id,
		kind: row.kind,
		chatId: row.chat_id,
		toolCallId: row.tool_call_id,
		...(input !== undefined ? { input } : {}),
		...(delivery ? { delivery } : {}),
		status: row.status,
		activity: row.activity,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		...(result !== undefined ? { result } : {}),
		...(row.error !== null ? { error: row.error } : {}),
		...(usage !== undefined ? { usage } : {}),
		...(plugin !== undefined ? { plugin } : {}),
		...(typeof row.attempt_count === "number" && Number.isFinite(row.attempt_count) ? { attemptCount: row.attempt_count } : {}),
		...(typeof row.max_attempts === "number" && Number.isFinite(row.max_attempts) ? { maxAttempts: row.max_attempts } : {}),
		...(typeof row.step_budget === "number" && Number.isFinite(row.step_budget) ? { stepBudget: row.step_budget } : {}),
		...(typeof row.token_budget === "number" && Number.isFinite(row.token_budget) ? { tokenBudget: row.token_budget } : {}),
	};
}

function createJob(init: CreateJobInit): JobRecord {
	const now = new Date().toISOString();
	const defaultBudget = isBuiltinJobKind(init.kind) ? DEFAULT_JOB_BUDGETS[init.kind] : undefined;
	const attemptCount = init.attemptCount ?? 1;
	const maxAttempts = init.maxAttempts ?? defaultBudget?.maxAttempts ?? 2;
	const stepBudget = init.stepBudget ?? defaultBudget?.stepBudget;
	const tokenBudget = init.tokenBudget ?? defaultBudget?.tokenBudget;
	const record: JobRecord = {
		id: `job_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`,
		kind: init.kind,
		chatId: init.chatId,
		toolCallId: init.toolCallId,
		...(init.input !== undefined ? { input: init.input } : {}),
		status: "running",
		activity: init.activity ?? "starting",
		createdAt: now,
		updatedAt: now,
		...(init.plugin ? { plugin: init.plugin } : {}),
		attemptCount,
		maxAttempts,
		...(stepBudget !== undefined ? { stepBudget } : {}),
		...(tokenBudget !== undefined ? { tokenBudget } : {}),
	};
	withDb((db) => {
		db.prepare(
			`INSERT INTO jobs (
				id, kind, chat_id, tool_call_id, status, activity, created_at, updated_at,
				delivery_kind, delivery_status, input_json, result_json, error, usage_json, plugin_json,
				attempt_count, max_attempts, step_budget, token_budget
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
		).run(
			record.id,
			record.kind,
			record.chatId,
			record.toolCallId,
			record.status,
			record.activity,
			record.createdAt,
			record.updatedAt,
			record.input !== undefined ? JSON.stringify(record.input) : null,
			record.plugin !== undefined ? JSON.stringify(record.plugin) : null,
			attemptCount,
			maxAttempts,
			stepBudget ?? null,
			tokenBudget ?? null,
		);
	});
	emit("jobs-changed", { chatId: init.chatId });
	return record;
}

function getJob(id: string): JobRecord | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return withDb((db) => {
		const row = db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRow | undefined;
		return row ? rowToJob(row) : null;
	});
}

function updateJob(id: string, patch: JobPatch): JobRecord | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	const updated = withDb((db) => {
		return withTransaction(db, () => {
			const row = db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRow | undefined;
			if (!row) return null;
			const current = rowToJob(row);
			const next: JobRecord = {
				...current,
				...patch,
				updatedAt: patch.updatedAt ?? new Date().toISOString(),
			};
			const isBlocked = next.delivery?.status === "blocked";
			db.prepare(
				`UPDATE jobs SET
					status = ?,
					activity = ?,
					updated_at = ?,
					delivery_kind = ?,
					delivery_status = ?,
					delivery_blocked_reason = ?,
					delivery_blocked_provider = ?,
					input_json = ?,
					result_json = ?,
					error = ?,
					usage_json = ?,
					plugin_json = ?,
					attempt_count = ?,
					max_attempts = ?,
					step_budget = ?,
					token_budget = ?
				 WHERE id = ?`,
			).run(
				next.status,
				next.activity,
				next.updatedAt,
				next.delivery?.kind ?? null,
				next.delivery?.status ?? null,
				isBlocked ? (next.delivery?.blockedReason ?? null) : null,
				isBlocked ? (next.delivery?.blockedProvider ?? null) : null,
				next.input !== undefined ? JSON.stringify(next.input) : null,
				next.result !== undefined ? JSON.stringify(next.result) : null,
				next.error ?? null,
				next.usage !== undefined ? JSON.stringify(next.usage) : null,
				next.plugin !== undefined ? JSON.stringify(next.plugin) : null,
				next.attemptCount ?? 1,
				next.maxAttempts ?? 2,
				next.stepBudget ?? null,
				next.tokenBudget ?? null,
				id,
			);
			return next;
		});
	});
	if (updated) emit("jobs-changed", { chatId: updated.chatId });
	return updated;
}

function listJobs(chatId: string): JobRecord[] {
	return withDb((db) => {
		const rows = db
			.prepare(`SELECT * FROM jobs WHERE chat_id = ? ORDER BY updated_at DESC`)
			.all(chatId) as unknown as JobRow[];
		return rows.map(rowToJob);
	});
}

function listRunningJobs(): JobRecord[] {
	return withDb((db) => {
		const rows = db
			.prepare(`SELECT * FROM jobs WHERE status = 'running' ORDER BY updated_at ASC`)
			.all() as unknown as JobRow[];
		return rows.map(rowToJob);
	});
}

function listRecoverableJobs(): JobRecord[] {
	return withDb((db) => {
		const rows = db
			.prepare(
				`SELECT * FROM jobs
				 WHERE status = 'running' OR delivery_status = 'pending'
				 ORDER BY updated_at ASC`,
			)
			.all() as unknown as JobRow[];
		return rows.map(rowToJob);
	});
}

function listBlockedJobs(filter?: {
	provider?: string;
	chatId?: string;
	reason?: DeliveryBlockedReason;
}): JobRecord[] {
	return withDb((db) => {
		const clauses = [`delivery_status = 'blocked'`];
		const params: string[] = [];
		if (filter?.provider) {
			clauses.push(`delivery_blocked_provider = ?`);
			params.push(filter.provider);
		}
		if (filter?.chatId) {
			clauses.push(`chat_id = ?`);
			params.push(filter.chatId);
		}
		if (filter?.reason) {
			clauses.push(`delivery_blocked_reason = ?`);
			params.push(filter.reason);
		}
		const rows = db
			.prepare(`SELECT * FROM jobs WHERE ${clauses.join(" AND ")} ORDER BY updated_at ASC`)
			.all(...params) as unknown as JobRow[];
		return rows.map(rowToJob);
	});
}

function findJobByToolCallId(chatId: string, toolCallId: string): JobRecord | null {
	return withDb((db) => {
		const row = db
			.prepare(
				`SELECT * FROM jobs WHERE chat_id = ? AND tool_call_id = ?
				 ORDER BY updated_at DESC LIMIT 1`,
			)
			.get(chatId, toolCallId) as JobRow | undefined;
		return row ? rowToJob(row) : null;
	});
}

function deleteJobsForChat(chatId: string): number {
	const removed = withDb((db) => {
		const res = db.prepare(`DELETE FROM jobs WHERE chat_id = ?`).run(chatId);
		return Number(res.changes);
	});
	if (removed > 0) emit("jobs-changed", { chatId });
	return removed;
}

export const jobStore: JobStore = {
	createJob,
	getJob,
	updateJob,
	listJobs,
	listRunningJobs,
	listRecoverableJobs,
	listBlockedJobs,
	findJobByToolCallId,
	deleteJobsForChat,
};
