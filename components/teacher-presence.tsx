"use client";

import { useEffect, useState } from "react";
import { BoardActivityRow } from "@/components/board-activity-row";
import { formatElapsed } from "@/components/activity-dock";
import {
	phaseThinkingLabel,
	PRESENCE_ELAPSED_SHOW_MS,
	QUESTION_TOOLS,
	translateAcpActivity,
	translateToolActivity,
	type ChatKind,
	type LhViewMessage,
	type LhViewPart,
	type Phase3,
	type PluginClassroomActivity,
	type TurnActivityEvent,
} from "@/src/core";

/**
 * LIVE TEACHER PRESENCE (Initiative 19 — Chronological Utterance Contract).
 *
 * All live thinking, lookup, tool, and ACP status renders inline at the active
 * turn's chronological frontier via the single `<BoardActivityRow state="active" />`
 * atom (retiring `DockLiveStatusStrip`, `TurnActivityRail`, `SettledWorkTrail`,
 * and `TeacherThinkingFold`).
 */

export interface LivePresenceState {
	mode: "thinking" | "tool" | "permission";
	label: string;
	ariaLabel: string;
}

export interface DeriveLivePresenceInput {
	status: string;
	turnInFlight: boolean;
	evaluating: boolean;
	compacting: boolean;
	kind: ChatKind;
	phase: Phase3;
	messages: readonly LhViewMessage[];
	nativeActivities: readonly TurnActivityEvent[];
	waitingPermission?: boolean;
	pluginActivities?: ReadonlyMap<string, PluginClassroomActivity>;
	elapsedMs?: number;
	staleMs?: number;
}

function isNonEmptyText(part: LhViewPart): boolean {
	return part.type === "text" && typeof part.text === "string" && part.text.trim().length > 0;
}

function isQuestionTool(toolName: string): boolean {
	return (QUESTION_TOOLS as readonly string[]).includes(toolName);
}

/** True when an assistant message already carries visible learner-facing prose. */
export function assistantHasVisibleProse(message: LhViewMessage | undefined): boolean {
	if (!message || message.role !== "assistant") return false;
	return message.parts.some(isNonEmptyText);
}

/**
 * Pure derivation of the live presence state for an active turn.
 * Returns null when idle, compacting, waiting on a posed question dock, or when
 * visible prose is actively streaming at the tail (superseding stale ACP events).
 */
export function deriveLivePresence(input: DeriveLivePresenceInput): LivePresenceState | null {
	const {
		status,
		turnInFlight,
		evaluating,
		compacting,
		kind,
		phase,
		messages,
		nativeActivities,
		waitingPermission = false,
		pluginActivities,
		elapsedMs,
		staleMs,
	} = input;

	if (compacting) return null;
	const active = status === "submitted" || status === "streaming" || turnInFlight;
	if (!active) return null;

	const assistantCount = messages.reduce((n, m) => n + (m.role === "assistant" ? 1 : 0), 0);
	const isFirstTurn = assistantCount <= 1;

	if (waitingPermission) {
		return {
			mode: "permission",
			label: phaseThinkingLabel({ waitingPermission: true }),
			ariaLabel: "Waiting for permission",
		};
	}

	const last = messages.at(-1);
	let tailPart: LhViewPart | undefined;
	if (status === "streaming" && last && last.role === "assistant") {
		for (let i = last.parts.length - 1; i >= 0; i--) {
			const p = last.parts[i]!;
			if (p.type === "step-start") continue;
			if (p.type === "text" && !isNonEmptyText(p)) continue;
			tailPart = p;
			break;
		}
		if (tailPart && isNonEmptyText(tailPart)) {
			return null;
		}
	}

	for (let i = nativeActivities.length - 1; i >= 0; i--) {
		const act = nativeActivities[i]!;
		if (act.status === "running") {
			const translated = translateAcpActivity(act);
			if (!translated.silent && translated.live) {
				return {
					mode: "tool",
					label: translated.live,
					ariaLabel: "Working",
				};
			}
		}
	}

	if (status === "submitted" || turnInFlight) {
		return {
			mode: "thinking",
			label: phaseThinkingLabel({ kind, phase, evaluating, isFirstTurn, elapsedMs, staleMs }),
			ariaLabel: evaluating ? "Evaluating" : "Thinking",
		};
	}

	if (!last || last.role !== "assistant") {
		return {
			mode: "thinking",
			label: phaseThinkingLabel({ kind, phase, evaluating, isFirstTurn, elapsedMs, staleMs }),
			ariaLabel: evaluating ? "Evaluating" : "Thinking",
		};
	}

	if (tailPart && tailPart.type.startsWith("tool-")) {
		const toolName = tailPart.type.slice("tool-".length);
		const pluginActivity = pluginActivities?.get(toolName);
		const isStreamingArgs = tailPart.state === "input-streaming";
		const isRunningServerTool =
			tailPart.state === "input-available" && !isQuestionTool(toolName) && !tailPart.pluginQuestion;

		if (isStreamingArgs || isRunningServerTool) {
			const translated = translateToolActivity(toolName, tailPart.input, { pluginActivity });
			if (!translated.silent && translated.live) {
				return {
					mode: "tool",
					label: translated.live,
					ariaLabel: "Working",
				};
			}
		}

		if (tailPart.state === "input-available" && (isQuestionTool(toolName) || Boolean(tailPart.pluginQuestion))) {
			return null;
		}
	}

	return {
		mode: "thinking",
		label: phaseThinkingLabel({ kind, phase, evaluating, isFirstTurn, elapsedMs, staleMs }),
		ariaLabel: evaluating ? "Evaluating" : "Thinking",
	};
}

/** Ticking clock active only while mounted and tab is visible (zero background waste). */
export function useVisibleTick(active: boolean, intervalMs = 1000): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		let timer: ReturnType<typeof setInterval> | undefined;
		const start = () => {
			if (timer !== undefined) return;
			setNow(Date.now());
			timer = setInterval(() => setNow(Date.now()), intervalMs);
		};
		const stop = () => {
			if (timer === undefined) return;
			clearInterval(timer);
			timer = undefined;
		};
		const onVis = () => {
			if (typeof document !== "undefined" && document.hidden) stop();
			else start();
		};
		if (typeof document === "undefined" || !document.hidden) start();
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", onVis);
		}
		return () => {
			stop();
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onVis);
			}
		};
	}, [active, intervalMs]);
	return now;
}

/**
 * Single calm inline presence row rendered via `<BoardActivityRow state="active" />`
 * while the teacher is connecting, reasoning, looking things up, or running native ACP steps.
 */
export function TeacherPresence({
	label,
	ariaLabel = "Thinking",
	mode = "thinking",
	elapsedMs,
	elapsedThresholdMs = PRESENCE_ELAPSED_SHOW_MS,
	stepCount,
	className,
}: {
	label: string;
	ariaLabel?: string;
	mode?: "thinking" | "tool" | "permission";
	elapsedMs?: number;
	elapsedThresholdMs?: number;
	stepCount?: number;
	className?: string;
}) {
	const showElapsed = typeof elapsedMs === "number" && elapsedMs >= elapsedThresholdMs;
	const hasSteps = typeof stepCount === "number" && stepCount > 0;
	const meta =
		hasSteps || showElapsed ? (
			<span className="inline-flex items-center gap-1.5">
				{hasSteps && (
					<span aria-hidden="true">
						{stepCount} {stepCount === 1 ? "step" : "steps"}
					</span>
				)}
				{hasSteps && showElapsed && <span aria-hidden="true">·</span>}
				{showElapsed && (
					<span data-testid="teacher-presence-elapsed" aria-hidden="true">
						{formatElapsed(elapsedMs)}
					</span>
				)}
			</span>
		) : undefined;

	return (
		<div data-testid="teacher-presence" data-presence-mode={mode} className={className}>
			<BoardActivityRow
				state="active"
				testId="teacher-presence-row"
				label={label}
				ariaLabel={ariaLabel}
				meta={meta}
			/>
		</div>
	);
}

export type LiveTeacherPresenceProps = Omit<DeriveLivePresenceInput, "elapsedMs" | "staleMs"> & {
	liveActive: boolean;
	turnStartedAt: number;
	lastFrameAt?: number;
	lastFrameAtRef?: { current: number };
	/** Optional override label from a specific `ActivityRunBlock` (e.g., active tool in that run). */
	labelOverride?: string | null;
	stepCount?: number;
	className?: string;
};

/**
 * Leaf wrapper owning the 1-second elapsed tick so `Chat` and `ChatTranscript`
 * never re-render every second while a turn is running.
 */
export function LiveTeacherPresence({
	liveActive,
	turnStartedAt,
	lastFrameAt,
	lastFrameAtRef,
	labelOverride,
	status,
	turnInFlight,
	evaluating,
	compacting,
	kind,
	phase,
	messages,
	nativeActivities,
	waitingPermission,
	pluginActivities,
	stepCount,
	className,
}: LiveTeacherPresenceProps) {
	const presenceNow = useVisibleTick(liveActive && !compacting, 1000);
	const elapsedMs = liveActive ? Math.max(0, presenceNow - turnStartedAt) : undefined;
	const frameAt = lastFrameAtRef?.current ?? lastFrameAt ?? turnStartedAt;
	const staleMs = liveActive ? Math.max(0, presenceNow - frameAt) : undefined;

	const elapsedThresholdMs = evaluating ? 2_000 : PRESENCE_ELAPSED_SHOW_MS;

	if (labelOverride) {
		return (
			<TeacherPresence
				label={labelOverride}
				ariaLabel="Working"
				mode="tool"
				elapsedMs={elapsedMs}
				elapsedThresholdMs={elapsedThresholdMs}
				stepCount={stepCount}
				className={className}
			/>
		);
	}

	const livePresence = deriveLivePresence({
		status,
		turnInFlight,
		evaluating,
		compacting,
		kind,
		phase,
		messages,
		nativeActivities,
		waitingPermission,
		pluginActivities,
		elapsedMs,
		staleMs,
	});
	if (!livePresence) return null;
	return (
		<TeacherPresence
			label={livePresence.label}
			ariaLabel={livePresence.ariaLabel}
			mode={livePresence.mode}
			elapsedMs={elapsedMs}
			elapsedThresholdMs={elapsedThresholdMs}
			stepCount={stepCount}
			className={className}
		/>
	);
}
