"use client";

import { useCallback, useState } from "react";
import { LockIcon } from "lucide-react";
import {
	BoardActivityDrawer,
	BoardActivityRow,
	BoardActivitySealedDrawer,
	BoardActivityStepList,
} from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { formatElapsed } from "@/components/activity-dock";
import {
	LiveTeacherPresence,
	useVisibleTick,
	type LiveTeacherPresenceProps,
} from "@/components/teacher-presence";
import {
	formatActivityRunHeader,
	safeBasename,
	safeQuerySnippet,
	SEALED_ACTIVITY_COPY,
	type ActivityRunBlock,
	type JobRecord,
	type LhViewMessage,
} from "@/src/core";

export interface MalformedQuestionCall {
	messageId: string;
	contentIndex: number;
	toolCallId: string;
}

export const EMPTY_MALFORMED: readonly MalformedQuestionCall[] = [];

export function isSubagentSteer(m: LhViewMessage): boolean {
	return (m.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null;
}

function runningBackstageLabel(job: JobRecord): string {
	const inp =
		job.input && typeof job.input === "object" && !Array.isArray(job.input)
			? (job.input as Record<string, unknown>)
			: {};
	if (job.kind === "pdf") {
		const name = safeBasename(inp.path);
		return name ? `Reading ${name}…` : "Reading the PDF…";
	}
	if (job.kind === "research") {
		const q = safeQuerySnippet(inp.question ?? inp.query ?? inp.topic);
		return q ? `Researching “${q}”…` : "Researching a reference…";
	}
	return "Working on something on the side…";
}

/** Live tail frontier row for an idle session waiting on an async `pdf`/`research` worker. */
export function RunningBackstageWorkerRow({ job }: { job: JobRecord }) {
	const now = useVisibleTick(Boolean(job.createdAt), 1000);
	const [abortState, setAbortState] = useState<"idle" | "stopping" | "failed">("idle");
	const startedAt = job.createdAt ? Date.parse(job.createdAt) : Number.NaN;
	const elapsedMs = Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : null;
	const label = runningBackstageLabel(job);

	const stopJob = useCallback(async () => {
		if (abortState === "stopping") return;
		setAbortState("stopping");
		try {
			const res = await fetch("/api/activity/abort", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ kind: "job", id: job.id }),
			});
			if (!res.ok && res.status !== 404 && res.status !== 409) {
				setAbortState("failed");
			}
		} catch {
			setAbortState("failed");
		}
	}, [job.id, abortState]);

	return (
		<BoardActivityRow
			state="active"
			testId="running-backstage-worker"
			label={label}
			meta={
				elapsedMs !== null ? (
					<span data-testid="backstage-worker-elapsed" aria-hidden="true">
						{formatElapsed(elapsedMs)}
					</span>
				) : undefined
			}
			onStop={() => void stopJob()}
			stopBusy={abortState === "stopping"}
			stopFailed={abortState === "failed"}
			stopAriaLabel={`Stop: ${label}`}
		/>
	);
}

export function ActivityRunRow({
	run,
	livePresenceProps,
	className,
}: {
	run: ActivityRunBlock;
	livePresenceProps?: LiveTeacherPresenceProps;
	className?: string;
}) {
	if (run.active && livePresenceProps) {
		return (
			<LiveTeacherPresence
				{...livePresenceProps}
				labelOverride={run.activeLabel}
				stepCount={run.settledItems.length}
				className={className}
			/>
		);
	}

	const header = formatActivityRunHeader(run);
	if (!header) return null;

	const sealCopy = run.sealReason ? SEALED_ACTIVITY_COPY[run.sealReason] : null;

	// Sealed reasoning with zero non-spoiler lookups: hold constant-geometry row
	// with reserved 1rem LockIcon glyph slot and unlock chevron in-place on settle (0.00px shift).
	if (run.sealed && run.hasThinking && run.settledItems.length === 0) {
		const copy = sealCopy ?? SEALED_ACTIVITY_COPY.question;
		return (
			<BoardActivityRow
				state="sealed"
				testId="turn-activity-rail"
				label={header.label}
				meta={header.meta}
				statusNote={header.meta ? undefined : copy.inlineNote}
				hint={copy.tooltip}
				className={className}
			/>
		);
	}

	const expandable = run.hasThinking || run.settledItems.length > 1;
	if (!expandable) {
		return (
			<BoardActivityRow
				state="note"
				testId="turn-activity-rail"
				label={header.label}
				meta={header.meta}
				className={className}
			/>
		);
	}

	const sealedNotesInside = run.sealed && run.hasThinking;
	const mixedSealCopy = sealedNotesInside ? (sealCopy ?? SEALED_ACTIVITY_COPY.question) : null;
	const rowMeta = mixedSealCopy ? (
		<span className="inline-flex items-center gap-1.5">
			{header.meta ? <span>{header.meta}</span> : null}
			<LockIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--dust-faint)]" />
			<span className="sr-only">{mixedSealCopy.srNote}</span>
		</span>
	) : (
		header.meta
	);

	return (
		<BoardActivityRow
			state="expandable"
			testId="turn-activity-rail"
			buttonTestId={run.hasThinking ? "teacher-thinking-fold" : "settled-work-trail"}
			disclosureKey={run.key}
			label={header.label}
			meta={rowMeta}
			hint={mixedSealCopy?.mixedTooltip}
			className={className}
		>
			<BoardActivityDrawer variant="editorial" className="space-y-2.5">
				{run.settledItems.length > 0 && (
					<BoardActivityStepList
						items={run.settledItems}
						className={run.hasThinking ? "border-b border-[var(--line)]/50 pb-2.5" : undefined}
					/>
				)}
				{run.hasThinking ? (
					mixedSealCopy ? (
						<BoardActivitySealedDrawer
							label={mixedSealCopy.drawerNote}
							className="border-0 bg-transparent px-0 py-0"
						/>
					) : (
						<ClassroomText mode="static" className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
							{run.thinkingText}
						</ClassroomText>
					)
				) : null}
			</BoardActivityDrawer>
		</BoardActivityRow>
	);
}

export interface StableMessageKeyState {
	chatId: string;
	/** Message ID (ephemeral `c_...` or canonical server ID) -> stable React key. */
	idToKey: Map<string, string>;
	/** Active ephemeral slot (`${role}:${slotToken}`) -> { ephemeralId, reactKey }. */
	ephemeralBySlot: Map<string, { ephemeralId: string; reactKey: string }>;
}

export function createStableMessageKeyState(chatId: string): StableMessageKeyState {
	return { chatId, idToKey: new Map(), ephemeralBySlot: new Map() };
}

/**
 * Reconcile stable React keys across `c_...` -> canonical server ID handoffs so
 * optimistic user prompts, ThinkingCards, and fallback streamed messages never
 * unmount/remount (or replay `lh-card-enter`) when canonical settlement lands.
 * StrictMode-idempotent and guaranteed to yield unique keys within every render.
 */
export function reconcileStableMessageKeys(
	state: StableMessageKeyState,
	chatId: string,
	messages: readonly LhViewMessage[],
	slotTokens: readonly string[],
): string[] {
	if (state.chatId !== chatId) {
		state.chatId = chatId;
		state.idToKey.clear();
		state.ephemeralBySlot.clear();
	}

	const currentIds = new Set<string>();
	for (const m of messages) {
		if (m.id) currentIds.add(m.id);
	}

	const usedKeys = new Set<string>();
	const keys: string[] = new Array(messages.length);

	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		const id = m.id;
		const slot = `${m.role}:${slotTokens[i] ?? `view-${i}`}`;

		if (!id) {
			let fallback = `m-${i}`;
			while (usedKeys.has(fallback)) fallback += "_";
			usedKeys.add(fallback);
			keys[i] = fallback;
			continue;
		}

		const isEphemeral = id.startsWith("c_");
		let key = state.idToKey.get(id);

		if (key === undefined) {
			if (!isEphemeral) {
				const candidate = state.ephemeralBySlot.get(slot);
				if (candidate && !currentIds.has(candidate.ephemeralId) && !usedKeys.has(candidate.reactKey)) {
					key = candidate.reactKey;
					state.ephemeralBySlot.delete(slot);
				}
			}
			if (key === undefined) {
				key = id;
			}
			state.idToKey.set(id, key);
		}

		if (isEphemeral) {
			state.ephemeralBySlot.set(slot, { ephemeralId: id, reactKey: key });
		}

		if (usedKeys.has(key)) {
			let unique = `${key}__${i}`;
			while (usedKeys.has(unique)) unique += "_";
			key = unique;
		}
		usedKeys.add(key);
		keys[i] = key;
	}

	// Prune any un-adopted ephemeral slots whose `c_...` message was rolled back
	// so a later unrelated message at the same slot cannot inherit a stale key.
	for (const [slot, entry] of state.ephemeralBySlot) {
		if (!currentIds.has(entry.ephemeralId)) {
			state.ephemeralBySlot.delete(slot);
		}
	}

	return keys;
}
