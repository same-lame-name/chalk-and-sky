"use client";

import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import type { LayoutNode, PlanSteerAvailability } from "@/components/plan-block";
import { VOICE } from "@/components/teacher-voice";
import { messageAnchorId, textPartMessageId, type LhViewMessage, type PlanNodeStatus } from "@/src/core";

/**
 * Lesson-plan Map/Companion step navigation (`jumpToPlanStep` with modal-close
 * deferral and unloaded-history backfill) and composer pre-fill steering
 * (`steerToPlanStep` + `planSteerAvailability`).
 */
export function useChatPlanNavigation({
	messages,
	hasMoreHistory,
	transcriptElementRef,
	scrollContextRef,
	ensureEarlierHistoryLoadedRef,
	planOpenRef,
	setPlanOpen,
	companionOverlayOpenRef,
	setCompanionOpen,
	deferredPlanJumpAfterCloseRef,
	modeReadOnly,
	hasPendingQuestion,
	hasActiveProblem,
	busy,
	compacting,
	sendAllowed,
	applyText,
	composerInputRef,
}: {
	messages: readonly LhViewMessage[];
	hasMoreHistory: boolean;
	transcriptElementRef: RefObject<HTMLElement | null>;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	ensureEarlierHistoryLoadedRef: MutableRefObject<() => Promise<void>>;
	planOpenRef: RefObject<boolean>;
	setPlanOpen: (open: boolean) => void;
	companionOverlayOpenRef: RefObject<boolean>;
	setCompanionOpen: (open: boolean) => void;
	deferredPlanJumpAfterCloseRef: MutableRefObject<string | null>;
	modeReadOnly: boolean;
	hasPendingQuestion: boolean;
	hasActiveProblem: boolean;
	busy: boolean;
	compacting: boolean;
	sendAllowed: boolean;
	applyText: (v: string) => void;
	composerInputRef: RefObject<HTMLDivElement | null>;
}) {
	const pendingPlanJumpRef = useRef<string | null>(null);

	const executePlanStepJump = useCallback(
		(nodeId: string) => {
			const container = transcriptElementRef.current;
			if (!container) return;
			// Find the EARLIEST occurrence of `nodeId` so we land where that step began.
			let found = false;
			for (let mi = 0; mi < messages.length; mi++) {
				const parts = messages[mi]?.parts;
				if (!parts) continue;
				for (let pi = 0; pi < parts.length; pi++) {
					const part = parts[pi] as { input?: { nodeId?: string }; sourceMessageId?: string };
					if (part.input?.nodeId !== nodeId) continue;
					found = true;

					let stepStart = -1;
					for (let k = pi - 1; k >= 0; k--) {
						if (parts[k]?.type === "step-start") {
							stepStart = k;
							break;
						}
					}

					const candidateIds: string[] = [];
					for (let k = stepStart + 1; k < pi; k++) {
						const p = parts[k] as { type?: string; id?: string; text?: string } | undefined;
						if (p?.type === "text" && p.id && p.text?.trim()) {
							const sid = textPartMessageId(p.id);
							if (sid) candidateIds.push(sid);
						}
					}
					if (part.sourceMessageId) candidateIds.push(part.sourceMessageId);
					for (let k = pi + 1; k < parts.length; k++) {
						if (parts[k]?.type === "step-start") break;
						const p = parts[k] as { type?: string; id?: string; text?: string } | undefined;
						if (p?.type === "text" && p.id && p.text?.trim()) {
							const sid = textPartMessageId(p.id);
							if (sid) candidateIds.push(sid);
						}
					}
					if (candidateIds.length === 0) {
						for (let k = stepStart - 1; k >= 0; k--) {
							const p = parts[k] as { type?: string; id?: string; text?: string } | undefined;
							if (p?.type === "text" && p.id && p.text?.trim()) {
								const sid = textPartMessageId(p.id);
								if (sid) {
									candidateIds.push(sid);
									break;
								}
							}
						}
					}

					for (const sid of candidateIds) {
						const matches = Array.from(container.querySelectorAll<HTMLElement>(`[data-source-message-id="${sid}"]`));
						const byAnchor = document.getElementById(messageAnchorId(sid));
						if (byAnchor && !matches.includes(byAnchor)) matches.push(byAnchor);
						const target = matches.find(
							(el) => (el.textContent?.trim().length ?? 0) > 0 && el.getBoundingClientRect().height > 4,
						);
						if (target) {
							void scrollContextRef.current?.jumpToTarget(target, {
								align: "center",
								highlight: "step-arrival",
							});
							return;
						}
					}
				}
			}
			// If the target step lives in unloaded earlier history, load it and retry jump.
			if (!found && hasMoreHistory) {
				pendingPlanJumpRef.current = nodeId;
				void ensureEarlierHistoryLoadedRef.current();
			}
		},
		[messages, hasMoreHistory, transcriptElementRef, scrollContextRef, ensureEarlierHistoryLoadedRef],
	);

	const jumpToPlanStep = useCallback(
		(nodeId: string) => {
			if (planOpenRef.current || companionOverlayOpenRef.current) {
				deferredPlanJumpAfterCloseRef.current = nodeId;
				if (planOpenRef.current) setPlanOpen(false);
				if (companionOverlayOpenRef.current) setCompanionOpen(false);
				return;
			}
			executePlanStepJump(nodeId);
		},
		[executePlanStepJump, planOpenRef, companionOverlayOpenRef, deferredPlanJumpAfterCloseRef, setPlanOpen, setCompanionOpen],
	);

	useEffect(() => {
		const target = pendingPlanJumpRef.current;
		if (!target || hasMoreHistory) return;
		pendingPlanJumpRef.current = null;
		requestAnimationFrame(() => executePlanStepJump(target));
	}, [hasMoreHistory, executePlanStepJump]);

	const planSteerAvailability: PlanSteerAvailability =
		hasPendingQuestion || hasActiveProblem
			? { allowed: false, reason: VOICE.plan.steerBlockedQuestion }
			: busy || compacting || !sendAllowed
				? { allowed: false, reason: VOICE.plan.steerBlockedBusy }
				: { allowed: true };

	const steerToPlanStep = useCallback(
		(node: LayoutNode, status: PlanNodeStatus) => {
			if (modeReadOnly || hasPendingQuestion || hasActiveProblem || busy || compacting || !sendAllowed) return;
			setPlanOpen(false);
			const text =
				status === "established"
					? VOICE.plan.reviewFoundationPrompt(node.title)
					: status === "visited"
						? VOICE.plan.revisitPrompt(node.title)
						: VOICE.plan.moveAheadPrompt(node.title);
			// Pre-fill the learner's composer rather than firing an irreversible turn on 1 click.
			applyText(text);
			requestAnimationFrame(() => composerInputRef.current?.focus());
		},
		[hasActiveProblem, applyText, modeReadOnly, busy, compacting, hasPendingQuestion, sendAllowed, setPlanOpen, composerInputRef],
	);

	return {
		executePlanStepJump,
		jumpToPlanStep,
		planSteerAvailability,
		steerToPlanStep,
	};
}
