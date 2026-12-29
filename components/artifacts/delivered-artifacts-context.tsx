"use client";

import { createContext, useContext } from "react";
import {
	isCoreInPlaceSlotTool,
	type LhViewMessage,
	type SubagentArtifactData,
	type SubagentResultMeta,
} from "@/src/core";

export interface DeliveredVisualArtifact {
	messageId: string;
	/** Present when a real worker artifact (or worker failure payload) landed. */
	data?: SubagentArtifactData;
	/** True when the learner aborted this in-place job and the abort steer landed. */
	aborted?: true;
	/** Present when delivery/recovery failed without a worker payload. */
	failure?: string;
}

export interface DeliveredVisualArtifactReady {
	messageId: string;
	data: SubagentArtifactData;
}

/**
 * Maps a dispatched in-place slot tool (`visual`, `demo`, or any plugin tool
 * opted into `slot.placement === "in-place"`) `toolCallId` to its delivered
 * steer outcome when BOTH the dispatch part and the steer message exist in
 * the active transcript slice.
 *
 * That single map powers Chalk & Sky's Streaming Artifact Placeholder pattern:
 *   1. While the background worker runs, `DispatchCard` holds an active
 *      `<ChalkWaveSlot loaded={false} />`.
 *   2. If computation finishes while an open question/check holds steer
 *      delivery (`job.delivery.status === "pending"`), `DispatchCard` holds
 *      that exact slot calmly paused (`paused={true}`) — never collapsing.
 *   3. The instant the steer message lands, `DispatchCard` crossfades the real
 *      artifact IN PLACE inside that exact slot (`loaded={true}`), or settles
 *      an abort/delivery failure cleanly in place.
 *   4. `ChatTranscript` suppresses the duplicate standalone steer row for any
 *      outcome already rendered in place (while paginated/historical steers
 *      whose dispatch fell off the tail still render via `SubagentSteerCard`).
 */
export const DeliveredArtifactsContext = createContext<ReadonlyMap<string, DeliveredVisualArtifact> | null>(null);

export function useDeliveredVisualArtifact(toolCallId: string): DeliveredVisualArtifact | undefined {
	const map = useContext(DeliveredArtifactsContext);
	return map?.get(toolCallId);
}

/** Pure helper: pair visible in-place slot dispatch calls with their delivered steer outcomes. */
export function collectDeliveredVisualArtifacts(
	messages: readonly LhViewMessage[],
	extraInPlaceTools?: ReadonlySet<string>,
): ReadonlyMap<string, DeliveredVisualArtifact> {
	const dispatchedIds = new Set<string>();
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		for (const part of m.parts) {
			if (!part.type.startsWith("tool-") || typeof part.toolCallId !== "string" || !part.toolCallId) continue;
			const toolName = part.type.slice("tool-".length);
			if (isCoreInPlaceSlotTool(toolName) || extraInPlaceTools?.has(toolName)) {
				dispatchedIds.add(part.toolCallId);
			}
		}
	}
	const delivered = new Map<string, DeliveredVisualArtifact>();
	if (dispatchedIds.size === 0) return delivered;

	for (const m of messages) {
		if (m.role !== "user") continue;
		const meta = (m.metadata as { subagentResult?: SubagentResultMeta } | undefined)?.subagentResult;
		const toolCallId = meta?.toolCallId;
		if (!toolCallId || !dispatchedIds.has(toolCallId)) continue;

		const artifactPart = m.parts.find((p) => p.type === "data-subagent-artifact");
		const data = artifactPart?.data as SubagentArtifactData | undefined;
		if (data) {
			delivered.set(toolCallId, { messageId: m.id, data });
			continue;
		}

		const abortedPart = m.parts.find((p) => p.type === "data-subagent-aborted") as
			| { data?: { failure?: string; aborted?: boolean } }
			| undefined;
		if (abortedPart?.data) {
			if (typeof abortedPart.data.failure === "string") {
				delivered.set(toolCallId, { messageId: m.id, failure: abortedPart.data.failure });
			} else {
				delivered.set(toolCallId, { messageId: m.id, aborted: true });
			}
		}
	}
	return delivered;
}

/** Pure predicate: is this steer message already settled in-place inside its owning DispatchCard? */
export function isDeliveredInPlaceSteer(
	message: LhViewMessage,
	delivered: ReadonlyMap<string, DeliveredVisualArtifact>,
): boolean {
	if (message.role !== "user" || delivered.size === 0) return false;
	const meta = (message.metadata as { subagentResult?: SubagentResultMeta } | undefined)?.subagentResult;
	const toolCallId = meta?.toolCallId;
	if (!toolCallId) return false;
	const entry = delivered.get(toolCallId);
	return entry !== undefined && entry.messageId === message.id;
}
