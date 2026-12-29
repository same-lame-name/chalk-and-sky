"use client";

import { use, useCallback, useState, type ReactNode } from "react";
import { SquareIcon } from "lucide-react";
import { JobsContext, SavedDispatchReturnsContext } from "@/components/jobs-context";
import { ChatActionsContext } from "@/components/chat-actions-context";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { formatElapsed } from "@/components/activity-dock";
import { useVisibleTick } from "@/components/teacher-presence";
import { ChalkWaveSlot } from "@/components/chalk-wave-slot";
import { ExhibitStage } from "@/components/exhibit-stage";
import { StableLabel } from "@/components/ui/stable-label";
import {
	useDeliveredVisualArtifact,
	type DeliveredVisualArtifactReady,
} from "@/components/artifacts/delivered-artifacts-context";
import {
	getCoreToolSlotPolicy,
	isModelsRefusal,
	isProviderKeyRefusal,
	readToolSlotHints,
	resolveExhibitStageBand,
	safeBasename,
	safeTitleSnippet,
	SUBAGENT_PHRASES,
	SUBAGENT_SYSTEM_PHRASES,
	type CoreSlotPolicy,
	type JobKind,
	type JobRecord,
	type JobResult,
} from "@/src/core";
import { BoardActivityRow } from "@/components/board-activity-row";

/**
 * The dispatch card (contracts.ts "THE ASYNC PROTOCOL" §4, Initiative 20 Unified
 * Exhibit Stage & `src/core/classroom-phrases.ts`):
 *
 *   in-place slot tools (`visual`, `demo`, or opted-in plugin tools):
 *     running             → active `<ExhibitStage>` with spinner · phrase · elapsed · Stop
 *     done + pending      → calmly paused `<ExhibitStage paused>` holding space behind open check
 *     delivered           → zero-CLS in-place crossfade inside the exact same `<ExhibitStage>`
 *     aborted / refused   → honest one-line `<BoardActivityRow>` in place (duplicate steer suppressed)
 *   non-visual jobs (`research`, `pdf`, default plugins):
 *     running / refused   → `<BoardActivityRow>` (normal `pdf`/`research` dispatches fold into `ActivityRunBlock`)
 */

export interface DispatchStageState {
	delivered: DeliveredVisualArtifactReady | null;
	isRunning: boolean;
	isPaused: boolean;
	pendingLabel: string;
	pendingOverlay: ReactNode;
	hints: ReturnType<typeof readToolSlotHints>;
	job: JobRecord | null;
	slotPolicy: CoreSlotPolicy;
}

function sanitizeLiveActivity(raw: string | undefined): string | null {
	if (!raw) return null;
	const clean = raw.replace(/\s+/g, " ").trim();
	if (!clean) return null;
	// Avoid leaking raw tool/JSON/path machinery on the board
	if (/^\{|^\[|mcp__|[A-Za-z]:\\/.test(clean)) return null;
	return clean.length > 72 ? `${clean.slice(0, 71)}…` : clean;
}

function runningVoiceFor(kind: JobKind, job: JobRecord | null, input?: unknown): string {
	if (kind === "plugin") {
		const label = job?.plugin?.label || job?.plugin?.toolName || "Plugin worker";
		const act = sanitizeLiveActivity(job?.activity);
		return act ? `${label}: ${act}` : `${label} is working on it.`;
	}
	const inp = (input && typeof input === "object" && !Array.isArray(input)
		? input
		: job?.input && typeof job.input === "object" && !Array.isArray(job.input)
			? job.input
			: {}) as Record<string, unknown>;
	if (kind === "demo") {
		const title = safeTitleSnippet(inp.title);
		if (title) return `Building “${title}”…`;
	}
	if (kind === "pdf") {
		const name = safeBasename(inp.path);
		if (name) return `Reading ${name}…`;
	}
	return SUBAGENT_PHRASES[kind].running;
}

function settledVoiceFor(kind: JobKind, job: JobRecord, input?: unknown): { done: string; failed: string } {
	if (kind === "plugin") {
		const label = job.plugin?.label || job.plugin?.toolName || "Plugin worker";
		return {
			done: `${label} is done.`,
			failed: `${label} didn't work out, so let's carry on.`,
		};
	}
	const inp = (input && typeof input === "object" && !Array.isArray(input)
		? input
		: job.input && typeof job.input === "object" && !Array.isArray(job.input)
			? job.input
			: {}) as Record<string, unknown>;
	if (kind === "demo") {
		const title = safeTitleSnippet(inp.title);
		if (title) return { done: `Built “${title}”.`, failed: SUBAGENT_PHRASES.demo.failed };
	}
	if (kind === "pdf") {
		const name = safeBasename(inp.path);
		if (name) return { done: `Finished reading ${name}.`, failed: SUBAGENT_PHRASES.pdf.failed };
	}
	return { done: SUBAGENT_PHRASES[kind].done, failed: SUBAGENT_PHRASES[kind].failed };
}

export function DispatchCard({
	toolCallId,
	kind,
	input,
	slotPolicyOverride,
	stageLabel,
	renderStage,
	renderDelivered,
}: {
	toolCallId: string;
	kind: JobKind;
	input?: unknown;
	/** Optional explicit slot policy override (used by opted-in plugin tool renderers). */
	slotPolicyOverride?: CoreSlotPolicy;
	/** Optional left-rail kind label for generic in-place stages (e.g. plugin tool label). */
	stageLabel?: string;
	/** Unified single-shell renderer owning one persistent `<ExhibitStage>` across pending -> paused -> delivered. */
	renderStage?: (state: DispatchStageState) => ReactNode;
	/** Optional in-place renderer for delivered visual/demo/plugin steer artifacts (zero-CLS crossfade). */
	renderDelivered?: (delivered: DeliveredVisualArtifactReady) => ReactNode;
}) {
	const jobs = use(JobsContext);
	const savedReturns = use(SavedDispatchReturnsContext);
	const actions = use(ChatActionsContext);
	const delivered = useDeliveredVisualArtifact(toolCallId);
	const job = jobs.find((j) => j.toolCallId === toolCallId) ?? null;
	const savedOutcome = savedReturns?.get(toolCallId) ?? null;

	const slotPolicy = slotPolicyOverride ?? getCoreToolSlotPolicy(kind);
	const isInPlaceSlot = slotPolicy.mode === "in-place-slot";
	const canRenderInPlace = isInPlaceSlot && Boolean(renderStage || renderDelivered);

	const deliveredReady: DeliveredVisualArtifactReady | null =
		delivered?.data && (renderStage || renderDelivered)
			? { messageId: delivered.messageId, data: delivered.data }
			: null;
	const isAborted = Boolean(
		delivered?.aborted ||
		savedOutcome === "aborted" ||
		job?.delivery?.kind === "abort" ||
		job?.error === "Aborted by learner",
	);
	const isDeliveryFailure = Boolean(
		delivered?.failure ||
		job?.delivery?.kind === "failure",
	);
	// Socratic safety gate: when a question/probe/problem is open on the dock,
	// finished artifacts stay calmly paused until answered or skipped. Once no
	// check is active (e.g., learner clicked Skip into the A2 dismissal pause),
	// reveal the already-finished `job.result` immediately in place without
	// prematurely waking the LLM. (Defaults to `true` outside a live Chat shell
	// so isolated Socratic-hold tests stay strictly protected.)
	const hasActiveCheck = actions?.hasActiveCheck ?? true;
	const previewFromJob: DeliveredVisualArtifactReady | null =
		!deliveredReady &&
		canRenderInPlace &&
		!hasActiveCheck &&
		!isAborted &&
		!isDeliveryFailure &&
		job?.status === "done" &&
		job.delivery?.kind === "result" &&
		job.result !== undefined
			? { messageId: "", data: { kind, result: job.result as JobResult } }
			: null;
	const effectiveDelivered = deliveredReady ?? previewFromJob;
	const hasDeliveredArtifact = effectiveDelivered !== null;
	const isRunning = !delivered && !effectiveDelivered && !savedOutcome && (!job || job.status === "running");
	// Deterministic Socratic hold (zero wall-clock collapse):
	// When computation is done (`status === "done"`) while an open check holds
	// steer delivery (`delivery.status === "pending"`), keep the exact slot
	// reserved with calm paused mist. Likewise hold smoothly across the brief
	// `/api/jobs` -> `syncFromServer()` handoff once `delivery.status` flips to
	// `"delivered"` until the steer joins `messages`.
	const isPendingDelivery =
		canRenderInPlace &&
		!hasDeliveredArtifact &&
		!isAborted &&
		!isDeliveryFailure &&
		job?.status === "done" &&
		(job.delivery?.status === "pending" || job.delivery?.status === "blocked");
	const awaitingDeliveredSync =
		canRenderInPlace &&
		!hasDeliveredArtifact &&
		!isAborted &&
		!isDeliveryFailure &&
		job?.status === "done" &&
		job.delivery?.kind === "result" &&
		job.delivery?.status === "delivered";
	const isPausedInSlot = isPendingDelivery || awaitingDeliveredSync;
	const holdSlot = isRunning || isPausedInSlot;

	const now = useVisibleTick(isRunning && Boolean(job?.createdAt), 1000);
	const [abortState, setAbortState] = useState<"idle" | "stopping" | "failed">("idle");

	const stopJob = useCallback(async () => {
		if (!job || abortState === "stopping") return;
		setAbortState("stopping");
		try {
			const res = await fetch("/api/activity/abort", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ kind: "job", id: job.id }),
			});
			if (!res.ok && res.status !== 404 && res.status !== 409) {
				setAbortState("failed");
				return;
			}
		} catch {
			setAbortState("failed");
		}
	}, [job, abortState]);

	// Unified Exhibit Stage / Reserved Slot:
	// Mounts one persistent `<ExhibitStage>` immediately when work begins,
	// pauses calmly if finished behind an open check, and crossfades the
	// delivered exhibit IN PLACE inside that exact shell with 0.00px CLS.
	if (isInPlaceSlot && (holdSlot || hasDeliveredArtifact)) {
		const jobHints = readToolSlotHints(job?.input);
		const partHints = readToolSlotHints(input);
		const hints = { ...jobHints, ...partHints };
		const phrase = runningVoiceFor(kind, job, input);
		const startedAt = job?.createdAt ? Date.parse(job.createdAt) : Number.NaN;
		const elapsedMs = Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : null;
		const pausedLabel = isPendingDelivery
			? (slotPolicy.heldLabel ?? SUBAGENT_PHRASES[kind].done)
			: SUBAGENT_PHRASES[kind].done;

		const pendingOverlay = isPausedInSlot ? undefined : (
			<div className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-[var(--line)]/75 bg-[color-mix(in_oklab,var(--board)_82%,transparent)] px-3.5 py-1.5 text-[var(--dust)] backdrop-blur-sm">
				<BrailleSpinner decorative className="text-[var(--ink)]" />
				<span role="status" aria-live="polite" aria-atomic="true" className="min-w-0 truncate">
					<Shimmer as="span" duration={1.4} className="lh-aside truncate">
						{phrase}
					</Shimmer>
				</span>
				{elapsedMs !== null && (
					<span
						data-testid="dispatch-elapsed"
						aria-hidden="true"
						className="lh-data text-xs text-[var(--dust-faint)]"
					>
						{formatElapsed(elapsedMs)}
					</span>
				)}
				{isRunning && job && (
					<button
						type="button"
						data-testid="dispatch-stop"
						disabled={abortState === "stopping"}
						onClick={() => void stopJob()}
						aria-label={`Stop: ${phrase}`}
						className="inline-flex min-h-6 touch-manipulation cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--miss)_12%,transparent)] hover:text-[var(--miss)] disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
					>
						<SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
						<StableLabel
							active={abortState}
							labels={{ idle: "Stop", stopping: "Stopping…", failed: "Retry stop" }}
						/>
					</button>
				)}
			</div>
		);

		if (renderStage) {
			return renderStage({
				delivered: effectiveDelivered,
				isRunning,
				isPaused: isPausedInSlot,
				pendingLabel: isPausedInSlot ? pausedLabel : (slotPolicy.label ?? phrase),
				pendingOverlay,
				hints,
				job,
				slotPolicy,
			});
		}

		// Explicit `presentation: "inline"` opt-out uses compact ChalkWaveSlot
		if (slotPolicy.presentation === "inline") {
			return (
				<ChalkWaveSlot
					preset={slotPolicy.preset}
					aspect={hints.aspect}
					size={hints.size}
					naturalWidth={hints.naturalWidth}
					naturalHeight={hints.naturalHeight}
					loaded={hasDeliveredArtifact}
					paused={isPausedInSlot}
					label={isPausedInSlot ? pausedLabel : undefined}
					testId={
						hasDeliveredArtifact
							? `dispatch-${kind}-slot`
							: isPausedInSlot
								? "dispatch-card-held"
								: "dispatch-card"
					}
					className={hasDeliveredArtifact ? "my-0" : "my-4"}
					statusSlot={pendingOverlay}
				>
					{hasDeliveredArtifact ? renderDelivered!(effectiveDelivered) : undefined}
				</ChalkWaveSlot>
			);
		}

		// Default `presentation: "stage"` (opted-in `in-place` plugin tools):
		// full-reading-width `<ExhibitStage>` with Socratic hold & frame-0 rail.
		const band = resolveExhibitStageBand({
			band: slotPolicy.band,
			preset: slotPolicy.preset,
			aspect: hints.aspect,
			size: hints.size,
			naturalWidth: hints.naturalWidth,
			naturalHeight: hints.naturalHeight,
		});
		const railLabel = stageLabel ?? job?.plugin?.label ?? job?.plugin?.toolName ?? "Exhibit";
		return (
			<ExhibitStage
				kind={kind === "visual" ? "figure" : kind === "demo" ? "demo" : "plugin"}
				sizing={slotPolicy.sizing ?? "min-band"}
				band={band}
				loaded={hasDeliveredArtifact}
				paused={isPausedInSlot}
				label={railLabel}
				pendingLabel={isPausedInSlot ? pausedLabel : undefined}
				pendingOverlay={pendingOverlay}
				contentClassName="w-full p-3 sm:p-4"
				testId={
					hasDeliveredArtifact
						? `dispatch-${kind}-slot`
						: isPausedInSlot
							? "dispatch-card-held"
							: "dispatch-card"
				}
			>
				{hasDeliveredArtifact ? renderDelivered!(effectiveDelivered) : undefined}
			</ExhibitStage>
		);
	}

	if (isRunning) {
		const phrase = runningVoiceFor(kind, job, input);
		const startedAt = job?.createdAt ? Date.parse(job.createdAt) : Number.NaN;
		const elapsedMs = Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : null;
		return (
			<BoardActivityRow
				state="active"
				testId="dispatch-card"
				label={phrase}
				meta={
					elapsedMs !== null ? (
						<span data-testid="dispatch-elapsed" aria-hidden="true">
							{formatElapsed(elapsedMs)}
						</span>
					) : undefined
				}
				onStop={job ? () => void stopJob() : undefined}
				stopTestId="dispatch-stop"
				stopBusy={abortState === "stopping"}
				stopFailed={abortState === "failed"}
				stopAriaLabel={`Stop: ${phrase}`}
			/>
		);
	}

	// Aborted in-place (duplicate standalone AbortedBadge steer suppressed in ChatTranscript).
	if (isAborted) {
		return <BoardActivityRow state="aborted" testId="dispatch-aborted" label={SUBAGENT_PHRASES[kind].aborted} />;
	}
	if (isDeliveryFailure) {
		return <BoardActivityRow state="error" testId="dispatch-settled" label={SUBAGENT_PHRASES[kind].deliveryFailed} />;
	}

	// BYOK: a job refused for missing models (or a gone key) is INFO, not an
	// error, and keeps its one action: the deep-link into the SetupDialog.
	if (job && isModelsRefusal(job.error)) {
		return (
			<DispatchRefusedCard
				line={SUBAGENT_SYSTEM_PHRASES.refusedModelsLine}
				button={SUBAGENT_SYSTEM_PHRASES.refusedModelsButton}
			/>
		);
	}
	if (job && isProviderKeyRefusal(job.error)) {
		return (
			<DispatchRefusedCard
				line={SUBAGENT_SYSTEM_PHRASES.refusedKeyLine}
				button={SUBAGENT_SYSTEM_PHRASES.refusedKeyButton}
			/>
		);
	}
	const settled = job
		? settledVoiceFor(kind, job, input)
		: { done: SUBAGENT_PHRASES[kind].done, failed: SUBAGENT_PHRASES[kind].failed };
	const settledFailed = job?.status === "error" || savedOutcome === "error";
	return (
		<BoardActivityRow
			state={settledFailed ? "error" : "note"}
			testId="dispatch-settled"
			label={settledFailed ? settled.failed : settled.done}
		/>
	);
}

/** The refused aside: quiet info tone, with the setup action. */
function DispatchRefusedCard({ line, button }: { line: string; button: string }) {
	const ctx = use(ChatActionsContext);
	return (
		<BoardActivityRow
			state="note"
			testId="dispatch-refused"
			label={line}
			action={
				ctx ? (
					<button
						type="button"
						data-testid="dispatch-setup-link"
						onClick={ctx.openSetup}
						className="min-h-7 shrink-0 touch-manipulation cursor-pointer rounded-md border border-[var(--line-strong)] px-2.5 py-1 font-ui text-xs text-[var(--chalk)] transition-colors hover:bg-accent [@media(pointer:coarse)]:min-h-11"
					>
						{button}
					</button>
				) : undefined
			}
		/>
	);
}
