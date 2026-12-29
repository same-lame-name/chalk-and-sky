/**
 * THE WAKE PIPELINE (contracts.ts "THE ASYNC PROTOCOL" §4) — server-side
 * steer delivery for finished sub-agent jobs. Wave C (2026-09-26):
 * delivery rides pi's OWN steering queue when a run is live, and the
 * idle wake otherwise. One registry, two vehicles.
 *
 * Cold-boot stale-job recovery and delivery-blocker management live in
 * `src/server/jobs-recovery.ts` (re-exported below so zero callers change).
 */

import type { Agent } from "@earendil-works/pi-agent-core";
import { buildAbortSteer, type SteerMessage } from "../core/contracts.ts";
import type { UserSteerInput } from "../core/input-events.ts";
import {
	endsInDismissal,
	endsInQuestionRecovery,
	hasUnresolvedQuestion,
	newUserSteer,
	type LhMessage,
} from "../core/native-messages.ts";
import { resolveConversationSpec } from "../core/settings-resolution.ts";
import { fireJobAbort } from "../agent/subagents/aborts.ts";
import {
	connectionBackgroundAllowed,
	isSubscriptionProvider,
	onSubscriptionChange,
} from "../agent/subscription-connections.ts";
import { onChatQuestionCleared } from "../store/chats.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { prepareSubmissionImages, submissionImagePolicyKey } from "./submission-images.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import {
	blockJobDelivery,
	completeEntry,
	finalizeSteer,
	isDeliveryBlockedCode,
	jobIdOf,
	listJobs,
	normalizeLegacyResult,
	noteSteersDurable,
	queueSteer,
	recoverStaleJobs,
	removeEntry,
	restorePendingDeliveries,
	restoreProbeHandoff,
	unblockDeliveries,
	wakeState,
	type JobRespawn,
	type PluginJobRecovery,
	type QueuedSteer,
	type TurnRunner,
	type TurnRunnerOutcome,
	type UserSteerEntry,
} from "./jobs-recovery.ts";

export {
	listJobs,
	noteSteersDurable,
	recoverStaleJobs,
	unblockDeliveries,
	type JobRespawn,
	type PluginJobRecovery,
	type TurnRunner,
	type TurnRunnerOutcome,
	type UserSteerEntry,
};

export function setPluginJobRecovery(recover: PluginJobRecovery): void {
	wakeState().recoverPlugin = recover;
}

/** chat-handler wires this at module init: its adapter around handleChatRequest. */
export function setTurnRunner(run: TurnRunner): void {
	wakeState().turnRunner = run;
}

/** chat-handler wires this at module init: its job runner's runJob. */
export function setJobRespawn(respawn: JobRespawn): void {
	wakeState().respawn = respawn;
}

const POLL_MS = 400;
const GRACE_MS = 750;
const RETRY_BACKOFF_MS = [500, 1000, 2000, 5000] as const;

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Deletion discards the session's obligations, never wakes a deleted chat. */
export function discardChatDeliveries(chatId: string): void {
	const s = wakeState();
	const queue = s.queues.get(chatId) ?? [];
	s.queues.delete(chatId);
	s.userSteers.delete(chatId);
	s.failedHandoffs.delete(chatId);
	for (const entry of queue) entry.resolve();
}

/** Queue one logical delivery per ID, including in-flight wake cargo. */
export function deliverJobResult(steer: SteerMessage): Promise<void> {
	const chatId = chatIdOf(steer);
	const entry = queueSteer(chatId, steer);
	void pump(chatId);
	return entry.promise;
}

export function automaticFollowUpAllowed(chatId: string, agent?: Agent): boolean {
	if (agent && wakeState().automaticDeferred.has(agent)) return false;
	const provider =
		agent?.state?.model?.provider ??
		resolveConversationSpec(stores.chatStore.getChat(chatId)?.settings, effectiveSettings().models.strong)?.provider;
	return connectionBackgroundAllowed(provider);
}

function handOffEligible(chatId: string, agent: Agent): void {
	const queue = wakeState().queues.get(chatId);
	if (automaticFollowUpAllowed(chatId, agent) && queue && queue.length > 0) {
		for (const entry of queue) {
			if (!entry.waking && !entry.deferred && entry.handedTo !== agent && entry.steer.customType !== "probe-handoff") {
				agent.steer(entry.steer);
				entry.handedTo = agent;
			}
		}
	}
	const userQueue = wakeState().userSteers.get(chatId);
	if (userQueue && userQueue.length > 0) {
		for (const entry of userQueue) {
			if (entry.handedTo !== agent) {
				agent.steer(entry.message);
				entry.handedTo = agent;
			}
		}
	}
}

/** Register the currently streaming turn's agent BEFORE `runPiTurn`. */
export function registerLiveAgent(
	chatId: string,
	agent: Agent,
	allowDeferred = true,
	wakeSteerIds?: ReadonlySet<string>,
): void {
	wakeState().liveAgents.set(chatId, agent);
	if (allowDeferred) wakeState().failedHandoffs.delete(chatId);
	restorePendingDeliveries(chatId, { includeBlocked: allowDeferred });
	for (const entry of wakeState().queues.get(chatId) ?? []) {
		if (allowDeferred) entry.deferred = false;
		if (entry.waking && wakeSteerIds?.has(entry.steer.id)) entry.wakeAgent = agent;
	}
	handOffEligible(chatId, agent);
}

/** Async composer admission keeps the live agent private. */
export async function prepareAndSteerChat(
	chatId: string,
	input: UserSteerInput,
): Promise<"accepted" | "settled" | "stale"> {
	const agent = wakeState().liveAgents.get(chatId);
	if (!agent) return "settled";
	const model = agent.state.model;
	const session = stores.chatStore.getChat(chatId);
	if (!model || !session) return "stale";
	const policy = submissionImagePolicyKey({ model });
	const { text, id } = input;
	const images = await prepareSubmissionImages(input.images, { model });
	const currentSession = stores.chatStore.getChat(chatId);
	if (!currentSession || currentSession.createdAt !== session.createdAt || currentSession.kind !== session.kind) {
		return "stale";
	}
	const current = wakeState().liveAgents.get(chatId);
	if (!current) return "settled";
	if (current !== agent || current.state.model !== model || submissionImagePolicyKey({ model }) !== policy) {
		return "stale";
	}
	return steerLiveChat(chatId, newUserSteer(text, id, images)) ? "accepted" : "settled";
}

/** Synchronous live handoff. */
export function steerLiveChat(chatId: string, message: LhMessage): boolean {
	const agent = wakeState().liveAgents.get(chatId);
	if (!agent) return false;
	const entry: UserSteerEntry = { message };
	const q = wakeState().userSteers.get(chatId) ?? [];
	q.push(entry);
	wakeState().userSteers.set(chatId, q);
	agent.steer(message);
	entry.handedTo = agent;
	return true;
}

/** Turn settlement reconciliation for user steers. */
export function reconcileUserSteers(chatId: string, persisted: readonly LhMessage[]): void {
	const q = wakeState().userSteers.get(chatId);
	if (!q || q.length === 0) return;
	const ids = new Set(persisted.map((m) => (m as { id?: string }).id));
	const kept = q.filter((e) => !ids.has(e.message.id));
	if (kept.length === 0) wakeState().userSteers.delete(chatId);
	else wakeState().userSteers.set(chatId, kept);
}

/** Clear the live agent at settlement — MUST run before `settleSteers`. */
export function unregisterLiveAgent(chatId: string): void {
	const agent = wakeState().liveAgents.get(chatId);
	if (agent) wakeState().automaticDeferred.delete(agent);
	wakeState().liveAgents.delete(chatId);
}

/** Restore exact registry objects after native drain but before dispatch. */
export function restoreUncommittedAutomatic(
	chatId: string,
	agent: Agent,
	automaticIds: ReadonlySet<string>,
	retainedIds: ReadonlySet<string>,
): void {
	const s = wakeState();
	s.automaticDeferred.add(agent);
	for (const entry of s.queues.get(chatId) ?? []) {
		if (entry.handedTo === agent && automaticIds.has(entry.steer.id)) entry.handedTo = undefined;
	}
	agent.clearSteeringQueue();
	for (const entry of s.userSteers.get(chatId) ?? []) {
		if (!retainedIds.has(entry.message.id)) {
			agent.steer(entry.message);
			entry.handedTo = agent;
		}
	}
}

/** Turn settlement reconciliation for job & probe-handoff steers. */
export function settleSteers(chatId: string, persisted: { id?: string }[], failed = false, settledAgent?: Agent): void {
	const queue = wakeState().queues.get(chatId);
	if (!queue || queue.length === 0) return;
	const deliveredIds = new Set(persisted.map((m) => m.id).filter(Boolean));
	const remaining: QueuedSteer[] = [];
	for (const entry of queue) {
		if (deliveredIds.has(entry.steer.id)) {
			finalizeSteer(entry.steer);
			entry.resolve();
		} else {
			const handedHere = entry.handedTo !== undefined && (!settledAgent || entry.handedTo === settledAgent);
			const wakeHere = settledAgent !== undefined && entry.wakeAgent === settledAgent;
			if (handedHere) entry.handedTo = undefined;
			if (wakeHere) {
				entry.waking = false;
				entry.wakeAgent = undefined;
			}
			if (failed && (handedHere || wakeHere) && jobIdOf(entry.steer)) entry.deferred = true;
			remaining.push(entry);
		}
	}
	if (remaining.length === 0) wakeState().queues.delete(chatId);
	else {
		wakeState().queues.set(chatId, remaining);
		void pump(chatId);
	}
}

/** Result of an abort attempt — the endpoint maps these to HTTP. */
export interface AbortOutcome {
	ok: boolean;
	reason?: "not_found" | "not_running";
}

/** Kill an unfinished background job and queue its deterministic abort marker. */
export function abortJob(jobId: string): AbortOutcome {
	const job = stores.jobStore.getJob(jobId);
	if (!job) return { ok: false, reason: "not_found" };
	if (job.status !== "running") return { ok: false, reason: "not_running" };
	if (job.result) {
		normalizeLegacyResult(job);
		return { ok: false, reason: "not_running" };
	}

	stores.jobStore.updateJob(jobId, {
		status: "error",
		error: "Aborted by learner",
		activity: "aborted",
		delivery: { kind: "abort", status: "pending" },
	});
	fireJobAbort(jobId);
	void deliverJobResult(buildAbortSteer(job)).catch(() => {
		/* The saved pending abort notice remains owned by the session. */
	});
	return { ok: true };
}

function chatIdOf(steer: SteerMessage): string {
	if (steer.customType === "probe-handoff") {
		return (steer.details as { chatId: string }).chatId;
	}
	const jobId = jobIdOf(steer);
	const job = jobId ? stores.jobStore.getJob(jobId) : undefined;
	return job?.chatId ?? "";
}

function deferOrReject(chatId: string, entry: QueuedSteer, error: Error): void {
	entry.waking = false;
	entry.wakeAgent = undefined;
	if (jobIdOf(entry.steer)) {
		entry.deferred = true;
		console.error(`[steer ${entry.steer.id}] delivery remains pending:`, error.message);
	} else {
		if (entry.steer.customType === "probe-handoff") {
			wakeState().failedHandoffs.add(chatId);
		}
		removeEntry(chatId, entry);
		entry.reject(error);
	}
}

async function waitForIdle(chatId: string): Promise<void> {
	for (;;) {
		const record = stores.chatStore.getChat(chatId);
		if (!record || !(wakeState().queues.get(chatId) ?? []).some((entry) => !entry.waking && !entry.deferred && !entry.handedTo)) {
			return;
		}
		if (isTurnRunning(chatId)) {
			await delay(POLL_MS);
			continue;
		}
		if (hasUnresolvedQuestion(record.messages)) {
			return;
		}
		await delay(GRACE_MS);
		const recheck = stores.chatStore.getChat(chatId);
		if (!isTurnRunning(chatId)) {
			if (!recheck || !hasUnresolvedQuestion(recheck.messages)) return;
			return;
		}
		await delay(POLL_MS);
	}
}

/** Per-chat serialized pump driving live steering or idle wakes. */
async function pump(chatId: string): Promise<void> {
	if (!chatId) return;
	const s = wakeState();
	if (s.pumping.has(chatId)) return;
	s.pumping.add(chatId);
	let parked = false;
	try {
		for (let attempt = 0; ; ) {
			const queue = s.queues.get(chatId);
			if (!queue || queue.length === 0) {
				s.queues.delete(chatId);
				return;
			}

			const record = stores.chatStore.getChat(chatId);
			if (!record) {
				s.queues.delete(chatId);
				for (const entry of queue) {
					entry.reject(new Error(`chat ${chatId} not found — cannot deliver steer ${entry.steer.id}`));
				}
				continue;
			}

			noteSteersDurable(chatId, record.messages);
			const stillPending = (s.queues.get(chatId) ?? []).filter((entry) => !entry.waking && !entry.deferred);
			if (stillPending.length === 0) {
				parked = true;
				return;
			}
			if (!automaticFollowUpAllowed(chatId, s.liveAgents.get(chatId))) {
				parked = true;
				return;
			}

			const live = s.liveAgents.get(chatId);
			if (live && isTurnRunning(chatId)) {
				handOffEligible(chatId, live);
				const handable = stillPending.filter((e) => e.handedTo === live);
				const handoffWaits = stillPending.some((e) => e.steer.customType === "probe-handoff");
				if (handable.length > 0 && !handoffWaits) {
					return;
				}
				if (handable.length > 0) {
					await delay(POLL_MS);
					await waitForIdle(chatId);
					continue;
				}
			}

			if (!isTurnRunning(chatId) && hasUnresolvedQuestion(record.messages)) {
				parked = true;
				return;
			}
			await waitForIdle(chatId);

			const fresh = stores.chatStore.getChat(chatId);
			if (!fresh) continue;
			if (hasUnresolvedQuestion(fresh.messages)) {
				parked = true;
				return;
			}

			if (!s.turnRunner) {
				const err = new Error("wake pipeline: no turn runner wired (setTurnRunner)");
				for (const entry of stillPending) deferOrReject(chatId, entry, err);
				parked = true;
				return;
			}

			noteSteersDurable(chatId, fresh.messages);
			const fire = (s.queues.get(chatId) ?? []).filter((entry) => !entry.waking && !entry.deferred && !entry.handedTo);
			if (fire.length === 0) return;

			if (endsInDismissal(fresh.messages) || endsInQuestionRecovery(fresh.messages) || !automaticFollowUpAllowed(chatId)) {
				parked = true;
				return;
			}

			const handoff = restoreProbeHandoff(chatId, fresh.messages);
			if (handoff) fire.unshift(handoff);
			for (const entry of fire) entry.waking = true;
			const steers = fire.map((e) => e.steer);

			const rawOutcome = await s.turnRunner(chatId, { type: "steers", steers }).catch((err: unknown) => {
				console.error(`[steer ${steers.map((x) => x.id).join(",")}] wake turn crashed:`, err);
				return { status: -1 };
			});
			const outcome: TurnRunnerOutcome = typeof rawOutcome === "number" ? { status: rawOutcome } : rawOutcome;
			const status = outcome.status;
			const saved = stores.chatStore.getChat(chatId);
			if (saved) noteSteersDurable(chatId, saved.messages);
			const owned = fire.filter((entry) => s.queues.get(chatId)?.includes(entry));
			if (status === 409 || (status === 403 && !isDeliveryBlockedCode(outcome.code))) {
				for (const entry of owned) {
					entry.waking = false;
					entry.wakeAgent = undefined;
				}
				if (status === 403) {
					parked = true;
					return;
				}
				await delay(RETRY_BACKOFF_MS[Math.min(attempt++, RETRY_BACKOFF_MS.length - 1)]!);
				continue;
			}
			attempt = 0;
			if ((status === 503 || status === 403) && isDeliveryBlockedCode(outcome.code)) {
				for (const entry of owned) {
					const jobId = jobIdOf(entry.steer);
					if (jobId) {
						entry.waking = false;
						entry.wakeAgent = undefined;
						entry.deferred = true;
						blockJobDelivery(jobId, outcome.code, outcome.provider);
						console.info(
							`[steer ${entry.steer.id}] delivery paused (${outcome.code}${outcome.provider ? `: ${outcome.provider}` : ""}) — will resume once configured`,
						);
					} else {
						deferOrReject(chatId, entry, new Error(`wake turn blocked (${outcome.code})`));
					}
				}
				parked = true;
				return;
			}
			for (const entry of owned) {
				if (status === 200 && !jobIdOf(entry.steer)) {
					completeEntry(chatId, entry);
				} else if (status !== 200 || !isTurnRunning(chatId)) {
					deferOrReject(chatId, entry, new Error(`wake turn did not persist steer (status ${status})`));
				}
			}
		}
	} finally {
		s.pumping.delete(chatId);
		const q = wakeState().queues.get(chatId) ?? [];
		if (
			!parked &&
			automaticFollowUpAllowed(chatId, wakeState().liveAgents.get(chatId)) &&
			q.some((e) => e.handedTo === undefined && !e.waking && !e.deferred)
		) {
			void pump(chatId);
		}
	}
}

// Register pump & delivery hooks onto shared state for `jobs-recovery.ts`.
wakeState().pumpChat = pump;
wakeState().deliverSteer = deliverJobResult;

// Connection changes wake consent-deferred automatic work.
wakeState().stopConnectionWatch?.();
wakeState().stopConnectionWatch = onSubscriptionChange(() => {
	const s = wakeState();
	for (const [chatId, agent] of s.liveAgents) {
		if (!isSubscriptionProvider(agent.state?.model?.provider) || automaticFollowUpAllowed(chatId, agent)) continue;
		const consumed = new Set(agent.state.messages.map((m) => (m as { id?: string }).id));
		const pending = (s.queues.get(chatId) ?? []).filter((entry) => entry.handedTo === agent && !consumed.has(entry.steer.id));
		if (pending.length === 0) continue;
		agent.clearSteeringQueue();
		for (const entry of pending) entry.handedTo = undefined;
		for (const entry of s.userSteers.get(chatId) ?? []) if (!consumed.has(entry.message.id)) entry.handedTo = undefined;
		handOffEligible(chatId, agent);
	}
	for (const chatId of s.queues.keys()) {
		if (automaticFollowUpAllowed(chatId, s.liveAgents.get(chatId))) void pump(chatId);
	}
	unblockDeliveries({ reason: "provider_key_missing" });
});

// Event-driven wake when a pending question clears via `chatStore.saveMessages()` (WS-6 P-29).
wakeState().stopQuestionWatch?.();
wakeState().stopQuestionWatch = onChatQuestionCleared((chatId) => {
	const s = wakeState();
	if (isTurnRunning(chatId)) return;
	if (!s.queues.has(chatId)) {
		restorePendingDeliveries(chatId);
	}
	if (s.queues.has(chatId) && automaticFollowUpAllowed(chatId)) {
		void pump(chatId);
	}
});
