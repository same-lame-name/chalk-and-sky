"use client";

import { createContext } from "react";
import type { JobRecord, LhViewMessage, SubagentResultMeta } from "@/src/core";

/**
 * Background-job observability channel (contracts.ts "THE ASYNC PROTOCOL" §4).
 *
 * ONE central fetch (in Chat) reads GET /api/jobs?chatId=… and publishes
 * the list here — on mount, per jobs-changed announcement (the store emits
 * post-write), and on channel resync (push-architecture S4, 2026-10-02);
 * every job surface consumes it — the transcript dispatch cards (the ack
 * box with live status) and the sub-agents sidebar panel. Cards used to
 * each run their own poller on input-available parts; under the
 * ack-protocol the tool part resolves immediately, so the fetch moved
 * to the composition root and the cards became pure renderers of this data.
 */
export const JobsContext = createContext<JobRecord[]>([]);

export type DispatchOutcome = "done" | "error" | "aborted";

/**
 * Saved steer outcomes keyed by `toolCallId`, derived from the transcript
 * record itself so reopened sessions whose historical `jobs` rows were pruned
 * or missing still show finished background agents as finished (#1511/#1514).
 */
export const SavedDispatchReturnsContext = createContext<ReadonlyMap<string, DispatchOutcome> | null>(null);

export function collectSavedDispatchOutcomes(messages: readonly LhViewMessage[]): ReadonlyMap<string, DispatchOutcome> {
	const outcomes = new Map<string, DispatchOutcome>();
	for (const m of messages) {
		if (m.role !== "user") continue;
		const meta = (m.metadata as { subagentResult?: SubagentResultMeta } | undefined)?.subagentResult;
		const toolCallId = meta?.toolCallId;
		if (!toolCallId) continue;

		const abortedPart = m.parts.find((p) => p.type === "data-subagent-aborted") as
			| { data?: { failure?: string; aborted?: boolean } }
			| undefined;
		if (abortedPart?.data) {
			outcomes.set(toolCallId, typeof abortedPart.data.failure === "string" ? "error" : "aborted");
			continue;
		}

		const artifactPart = m.parts.find((p) => p.type === "data-subagent-artifact") as
			| { data?: { result?: { ok?: unknown }; error?: unknown } }
			| undefined;
		if (artifactPart?.data) {
			const failed = Boolean(artifactPart.data.error) || artifactPart.data.result?.ok === false;
			outcomes.set(toolCallId, failed ? "error" : "done");
			continue;
		}

		outcomes.set(toolCallId, "done");
	}
	return outcomes;
}
