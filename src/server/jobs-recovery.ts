/**
 * Cold-boot stale-job recovery, delivery-blocker persistence/unblocking,
 * and shared global wake-pipeline state (`W-04` split from `src/server/jobs.ts`).
 *
 * Strictly 1-way dependency: `jobs.ts` imports this module and registers its
 * live `pumpChat` / `deliverSteer` hooks onto `wakeState()`, keeping zero
 * circular imports and zero broken public exports.
 */
import type { Agent } from "@earendil-works/pi-agent-core";
import {
	buildAbortSteer,
	buildJobFailureSteer,
	buildProbeHandoffSteer,
	buildSubagentSteer,
	DEFAULT_JOB_BUDGETS,
	isBuiltinJobKind,
	isSubagentFailure,
	steerDelivered,
	totalJobTokens,
	type DeliveryBlockedReason,
	type JobRecord,
	type SteerMessage,
} from "../core/contracts.ts";
import type { TurnInput } from "../core/input-events.ts";
import { hasProbeDone, probeHandoffOwed, type LhMessage } from "../core/native-messages.ts";
import { isJobLive } from "../agent/subagents/aborts.ts";
import { stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";

export interface TurnRunnerOutcome {
	status: number;
	code?: string;
	provider?: string;
}

/** Fires one server-side teacher turn: (chatId, input) → HTTP-ish status (or
 *  structured outcome with error `code`/`provider` for durable block detection). */
export type TurnRunner = (chatId: string, input: TurnInput) => Promise<number | TurnRunnerOutcome>;

/** Re-runs a job's sub-agent loop (crash recovery for orphaned jobs). */
export type JobRespawn = (jobId: string) => void;
export type PluginJobRecovery = (job: JobRecord) => Promise<void>;

/** A parked user steer: the message plus the agent it was last handed to. */
export interface UserSteerEntry {
	message: LhMessage;
	handedTo?: Agent;
}

export interface QueuedSteer {
	steer: SteerMessage;
	promise: Promise<void>;
	/** Wake cargo remains owned here, but must not steer into its own run. */
	waking?: boolean;
	/** The constructed vehicle, once startup claims a turn. */
	wakeAgent?: Agent;
	/** A failed start waits for a learner run or process restart, not a timer. */
	deferred?: boolean;
	resolve: () => void;
	reject: (reason: Error) => void;
	/** The live agent this marker was steered into (agent.steer). */
	handedTo?: Agent;
}

export interface WakeState {
	turnRunner?: TurnRunner;
	respawn?: JobRespawn;
	recoverPlugin?: PluginJobRecovery;
	/** Registered by `src/server/jobs.ts` so recovery wakes chats without circular imports. */
	pumpChat?: (chatId: string) => Promise<void>;
	deliverSteer?: (steer: SteerMessage) => Promise<void>;
	queues: Map<string, QueuedSteer[]>;
	userSteers: Map<string, UserSteerEntry[]>;
	liveAgents: Map<string, Agent>;
	pumping: Set<string>;
	failedHandoffs: Set<string>;
	lastSweepAt: number;
	stopConnectionWatch?: () => void;
	stopQuestionWatch?: () => void;
	automaticDeferred: WeakSet<Agent>;
}

interface LhWakeGlobal {
	__lhWakePipeline?: WakeState;
}

export function wakeState(): WakeState {
	const g = globalThis as typeof globalThis & LhWakeGlobal;
	return (g.__lhWakePipeline ??= {
		queues: new Map(),
		liveAgents: new Map(),
		userSteers: new Map(),
		pumping: new Set(),
		failedHandoffs: new Set(),
		lastSweepAt: 0,
		automaticDeferred: new WeakSet(),
	});
}

export function isDeliveryBlockedCode(code: unknown): code is DeliveryBlockedReason {
	return code === "provider_key_missing" || code === "models_not_configured" || code === "plugin_disabled";
}

/** The job a steer belongs to, if it is a job steer (result/abort); probe-handoff steers return null. */
export function jobIdOf(steer: SteerMessage): string | null {
	const details = steer.details as { jobId?: string } | undefined;
	return typeof details?.jobId === "string" ? details.jobId : null;
}

export function removeEntry(chatId: string, entry: QueuedSteer): void {
	const remaining = (wakeState().queues.get(chatId) ?? []).filter((candidate) => candidate !== entry);
	if (remaining.length > 0) wakeState().queues.set(chatId, remaining);
	else wakeState().queues.delete(chatId);
}

/** Acknowledge session delivery without changing the worker outcome. */
export function finalizeJob(jobId: string): void {
	try {
		let job = stores.jobStore.getJob(jobId);
		if (!job) return;
		if (!job.delivery) job = normalizeLegacyResult(job);
		if (job.delivery?.status !== "pending" && job.delivery?.status !== "blocked") return;
		stores.jobStore.updateJob(jobId, { delivery: { kind: job.delivery.kind, status: "delivered" } });
	} catch (error) {
		console.error(`[job ${jobId}] delivery acknowledgement failed:`, error);
	}
}

/** Finalize a delivered steer's job bookkeeping — job steers only. */
export function finalizeSteer(steer: SteerMessage): void {
	const jobId = jobIdOf(steer);
	if (jobId) finalizeJob(jobId);
}

export function completeEntry(chatId: string, entry: QueuedSteer): void {
	if (entry.steer.customType === "probe-handoff") wakeState().failedHandoffs.delete(chatId);
	finalizeSteer(entry.steer);
	removeEntry(chatId, entry);
	entry.resolve();
}

export function queueSteer(chatId: string, steer: SteerMessage, first = false): QueuedSteer {
	const queue = wakeState().queues.get(chatId) ?? [];
	const existing = queue.find((entry) => entry.steer.id === steer.id);
	if (existing) return existing;
	let resolve!: () => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	// Recovery/registration may own an entry with no waiting caller.
	void promise.catch(() => undefined);
	const entry: QueuedSteer = { steer, promise, resolve, reject };
	if (first) queue.unshift(entry);
	else queue.push(entry);
	wakeState().queues.set(chatId, queue);
	return entry;
}

/** Call only after canonical conversation persistence. Streaming visibility
 * is not durable acceptance. */
export function noteSteersDurable(chatId: string, persisted: readonly LhMessage[]): void {
	for (const message of persisted) {
		if (message.role === "custom") finalizeSteer(message);
	}
	const probeSuperseded = hasProbeDone(persisted) && !probeHandoffOwed(persisted);
	for (const entry of [...(wakeState().queues.get(chatId) ?? [])]) {
		if (
			persisted.some((message) => message.id === entry.steer.id) ||
			(!entry.waking && entry.steer.customType === "probe-handoff" && probeSuperseded)
		) {
			completeEntry(chatId, entry);
		}
	}
}

export function normalizeLegacyResult(job: JobRecord): JobRecord {
	if (job.delivery || job.status !== "running" || !job.result) return job;
	const failed = isSubagentFailure(job.kind, job.result as never);
	return (
		stores.jobStore.updateJob(job.id, {
			status: failed ? "error" : "done",
			activity: failed ? "failed" : "finished",
			delivery: { kind: "result", status: "pending" },
		}) ?? job
	);
}

/** Durably mark a job's delivery as blocked on a missing provider key, unset
 *  model slot, or disabled plugin so server restarts and periodic sweeps never
 *  spin in 503/403 retry loops. Wakes automatically via `unblockDeliveries()`. */
export function blockJobDelivery(jobId: string, reason: DeliveryBlockedReason, provider?: string): void {
	try {
		const job = stores.jobStore.getJob(jobId);
		if (!job) return;
		const kind = job.delivery?.kind ?? "result";
		if (job.delivery?.status === "delivered") return;
		stores.jobStore.updateJob(jobId, {
			delivery: {
				kind,
				status: "blocked",
				blockedReason: reason,
				...(provider ? { blockedProvider: provider } : {}),
			},
		});
	} catch (error) {
		console.error(`[job ${jobId}] failed to persist blocked delivery state:`, error);
	}
}

/** Restore known obligations only; old terminal records are never replayed. */
export function restorePendingDeliveries(chatId: string, opts?: { includeBlocked?: boolean }): void {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return;
	noteSteersDurable(chatId, record.messages);
	for (const stored of stores.jobStore.listJobs(chatId)) {
		const live = isJobLive(stored.id);
		if (
			stored.kind === "plugin" &&
			live &&
			!(wakeState().queues.get(chatId) ?? []).some((entry) => jobIdOf(entry.steer) === stored.id)
		) {
			continue;
		}
		const job = live ? stored : normalizeLegacyResult(stored);
		const delivery = job.delivery;
		if (!delivery) continue;
		const isBlocked = delivery.status === "blocked";
		if (delivery.status !== "pending" && !(opts?.includeBlocked && isBlocked)) continue;
		if (isBlocked) {
			stores.jobStore.updateJob(job.id, { delivery: { kind: delivery.kind, status: "pending" } });
		}
		const steer =
			delivery.kind === "abort"
				? buildAbortSteer(job)
				: delivery.kind === "failure"
					? buildJobFailureSteer(job, job.error ?? "Background job recovery or delivery failed")
					: job.result
						? buildSubagentSteer(job, job.result as never)
						: undefined;
		if (!steer) continue;
		if (steerDelivered(record.messages, steer.id)) finalizeSteer(steer);
		else queueSteer(chatId, steer);
	}
}

/**
 * Event-driven unblock seam: called when a provider key is saved, model slots
 * or per-chat settings change, or a plugin is re-enabled. Promotes matching
 * durably-blocked deliveries back to `"pending"` and wakes their chats.
 */
export function unblockDeliveries(filter?: {
	provider?: string;
	chatId?: string;
	reason?: DeliveryBlockedReason;
}): number {
	const blocked = stores.jobStore.listBlockedJobs?.(filter) ?? [];
	if (blocked.length === 0) return 0;
	const s = wakeState();
	const touchedChats = new Set<string>();
	let unblocked = 0;
	for (const job of blocked) {
		if (!job.delivery || job.delivery.status !== "blocked") continue;
		const exists = stores.chatStore.getChatMeta?.(job.chatId) ?? stores.chatStore.getChat(job.chatId);
		if (!exists) continue;
		stores.jobStore.updateJob(job.id, {
			delivery: { kind: job.delivery.kind, status: "pending" },
		});
		for (const entry of s.queues.get(job.chatId) ?? []) {
			if (jobIdOf(entry.steer) === job.id) entry.deferred = false;
		}
		touchedChats.add(job.chatId);
		unblocked++;
	}
	for (const chatId of touchedChats) {
		restorePendingDeliveries(chatId);
		void s.pumpChat?.(chatId);
	}
	return unblocked;
}

const SWEEP_THROTTLE_MS = 30_000;

export function recoverStaleJobs(): void {
	const s = wakeState();
	const now = Date.now();
	if (now - s.lastSweepAt < SWEEP_THROTTLE_MS) return;
	s.lastSweepAt = now;
	try {
		const candidates = stores.jobStore.listRecoverableJobs
			? stores.jobStore.listRecoverableJobs()
			: stores.chatStore.listChats().flatMap((chat) => stores.jobStore.listJobs(chat.id));
		for (const job of candidates) {
			if (isJobLive(job.id)) continue;
			const chatMeta = stores.chatStore.getChatMeta?.(job.chatId);
			if (!chatMeta && !stores.chatStore.getChat(job.chatId)) continue;
			if (isTurnRunning(job.chatId)) continue;
			const recovered = normalizeLegacyResult(job);
			if (recovered.delivery?.status === "pending") {
				if (chatMeta?.pendingQuestion) continue;
				restorePendingDeliveries(job.chatId);
				void s.pumpChat?.(job.chatId);
			} else if (job.status === "running" && !job.result) {
				if (job.kind === "plugin") {
					if (s.recoverPlugin) {
						void s.recoverPlugin(job).catch((error: unknown) => {
							if (stores.jobStore.getJob(job.id)?.status !== "running") return;
							const failure = `Plugin job recovery failed: ${String(error)}`;
							stores.jobStore.updateJob(job.id, {
								status: "error",
								error: failure,
								activity: "recovery failed",
								delivery: { kind: "failure", status: "pending" },
							});
							void s.deliverSteer?.(buildJobFailureSteer(job, failure));
						});
					}
					continue;
				}
				if (isBuiltinJobKind(job.kind)) {
					const defaults = DEFAULT_JOB_BUDGETS[job.kind];
					const maxAttempts = job.maxAttempts ?? defaults.maxAttempts;
					const stepBudget = job.stepBudget ?? defaults.stepBudget;
					const tokenBudget = job.tokenBudget ?? defaults.tokenBudget;
					const attemptCount = job.attemptCount ?? 1;
					const usedSteps = job.usage?.steps ?? 0;
					const usedTokens = totalJobTokens(job.usage);
					if (attemptCount >= maxAttempts || usedSteps >= stepBudget || usedTokens >= tokenBudget) {
						const reason = "Background job exceeded its retry or token budget after restart.";
						stores.jobStore.updateJob(job.id, {
							status: "error",
							error: reason,
							activity: "budget exhausted",
							delivery: { kind: "failure", status: "pending" },
						});
						void s.deliverSteer?.(buildJobFailureSteer(job, reason));
						continue;
					}
					if (!s.respawn) continue;
					stores.jobStore.updateJob(job.id, {
						attemptCount: attemptCount + 1,
						activity: "recovering: re-running",
					});
					s.respawn(job.id);
				}
			}
		}
	} catch (err) {
		console.error("[jobs] stale-job recovery sweep failed:", err);
	}
}

/** Recover a lost probe-handoff obligation after restart. */
export function restoreProbeHandoff(chatId: string, messages: LhMessage[]): QueuedSteer | undefined {
	if (isTurnRunning(chatId) || wakeState().failedHandoffs.has(chatId) || !probeHandoffOwed(messages)) return;
	const steer = buildProbeHandoffSteer(chatId);
	if (steerDelivered(messages, steer.id)) return;
	if ((wakeState().queues.get(chatId) ?? []).some((entry) => entry.steer.id === steer.id)) return;
	const entry = queueSteer(chatId, steer, true);
	void entry.promise.catch((error) => console.error(`[chat ${chatId}] probe handoff recovery failed:`, error));
	return entry;
}

/** The /api/jobs entry: job list for the client poll (+ lazy recovery). */
export function listJobs(chatId: string): JobRecord[] {
	const s = wakeState();
	const record = stores.chatStore.getChat(chatId);
	if (record && !s.failedHandoffs.has(chatId) && restoreProbeHandoff(chatId, record.messages)) {
		restorePendingDeliveries(chatId);
		void s.pumpChat?.(chatId);
	}
	if (process.env.NODE_ENV !== "test") recoverStaleJobs();
	return stores.jobStore.listJobs(chatId);
}
