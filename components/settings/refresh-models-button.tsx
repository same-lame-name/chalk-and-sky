"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircleIcon, CheckIcon, RefreshCwIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { StableLabel } from "@/components/ui/stable-label";
import { MOTION_CONTRACT, type ModelCatalogRefreshOutcome } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * Centralized anti-strobe busy dwell hook (MOTION_CONTRACT.durationMs.minBusyDwellMs).
 *
 * When a learner explicitly triggers an async check/refresh, a 3ms local response
 * flashing `idle -> busy -> done` in a single frame looks like a visual glitch.
 * Holding the calm busy state for at least `minMs` (default 380ms) ensures every
 * response feels deliberate without adding a single millisecond to requests that
 * naturally take longer than `minMs`.
 */
export function useMinBusyDwell(
	busy: boolean,
	minMs: number = MOTION_CONTRACT.durationMs.minBusyDwellMs,
): { visualBusy: boolean; markTriggered: () => void } {
	const [visualBusy, setVisualBusy] = useState(busy);
	const startedAtRef = useRef<number | null>(busy ? Date.now() : null);
	const dwellTimerRef = useRef<number | undefined>(undefined);

	const markTriggered = () => {
		window.clearTimeout(dwellTimerRef.current);
		startedAtRef.current = Date.now();
		setVisualBusy(true);
	};

	useEffect(() => {
		if (busy) {
			window.clearTimeout(dwellTimerRef.current);
			if (startedAtRef.current === null) startedAtRef.current = Date.now();
			setVisualBusy(true);
			return;
		}
		if (startedAtRef.current === null) {
			setVisualBusy(false);
			return;
		}
		const elapsed = Date.now() - startedAtRef.current;
		const remaining = Math.max(0, minMs - elapsed);
		if (remaining === 0) {
			startedAtRef.current = null;
			setVisualBusy(false);
			return;
		}
		window.clearTimeout(dwellTimerRef.current);
		dwellTimerRef.current = window.setTimeout(() => {
			startedAtRef.current = null;
			setVisualBusy(false);
		}, remaining);
	}, [busy, minMs]);

	useEffect(() => () => window.clearTimeout(dwellTimerRef.current), []);

	return { visualBusy, markTriggered };
}

export interface RefreshActionButtonProps {
	refreshing: boolean;
	/** Set true whenever the last check/refresh failed or target is unavailable —
	 *  prevents claiming success ("Models updated" / "Verified") beside an error. */
	failed?: boolean;
	/** Optional refresh outcome so unchanged refreshes confirm honestly ("Up to date")
	 *  and "no-providers" settles quietly back to idle. */
	outcome?: ModelCatalogRefreshOutcome | null;
	onRefresh: () => void;
	idleLabel?: string;
	busyLabel?: string;
	doneLabel?: string;
	unchangedLabel?: string;
	/** Show the calm confirmation pill on completion when `!failed`. Default true. */
	showDoneOnSuccess?: boolean;
	disabled?: boolean;
	testId?: string;
	className?: string;
}

/**
 * Serene, zero-layout-shift async refresh / recheck control shared across
 * Settings → Teacher, External CLIs (Antigravity ACP, Claude Code), Updates,
 * and Setup Step 2.
 *
 * Uses stacked CSS grid cells (`col-start-1 row-start-1`) so width never shifts
 * by a single pixel, enforces `MOTION_CONTRACT.durationMs.minBusyDwellMs` so
 * 3ms responses never 1-frame strobe, and only shows the confirmation state when
 * the user-triggered check genuinely succeeded.
 */
export function RefreshActionButton({
	refreshing,
	failed = false,
	outcome = null,
	onRefresh,
	idleLabel = "Refresh models",
	busyLabel = "Refreshing…",
	doneLabel = "Models updated",
	unchangedLabel,
	showDoneOnSuccess = true,
	disabled = false,
	testId = "refresh-models-button",
	className,
}: RefreshActionButtonProps) {
	const { visualBusy, markTriggered } = useMinBusyDwell(refreshing);
	const [confirmedState, setConfirmedState] = useState<"updated" | "unchanged" | null>(null);
	const userRequestedRef = useRef(false);
	const failedRef = useRef(failed);
	const outcomeRef = useRef(outcome);
	const unchangedLabelRef = useRef(unchangedLabel);
	const showDoneRef = useRef(showDoneOnSuccess);
	failedRef.current = failed;
	outcomeRef.current = outcome;
	unchangedLabelRef.current = unchangedLabel;
	showDoneRef.current = showDoneOnSuccess;
	const confirmTimerRef = useRef<number | undefined>(undefined);

	useEffect(() => {
		if (!visualBusy && !refreshing && userRequestedRef.current) {
			userRequestedRef.current = false;
			if (!failedRef.current && showDoneRef.current && outcomeRef.current !== "no-providers") {
				setConfirmedState(outcomeRef.current === "unchanged" && unchangedLabelRef.current ? "unchanged" : "updated");
				window.clearTimeout(confirmTimerRef.current);
				confirmTimerRef.current = window.setTimeout(
					() => setConfirmedState(null),
					MOTION_CONTRACT.durationMs.confirmHoldMs,
				);
			}
		}
	}, [visualBusy, refreshing]);

	useEffect(() => () => window.clearTimeout(confirmTimerRef.current), []);

	const isBusy = refreshing || visualBusy;
	const state: "refreshing" | "updated" | "unchanged" | "idle" = isBusy
		? "refreshing"
		: confirmedState ?? "idle";
	const isConfirmed = state === "updated" || state === "unchanged";

	return (
		<button
			type="button"
			data-testid={testId}
			disabled={disabled || isBusy}
			aria-busy={isBusy || undefined}
			onClick={() => {
				userRequestedRef.current = true;
				setConfirmedState(null);
				window.clearTimeout(confirmTimerRef.current);
				markTriggered();
				onRefresh();
			}}
			className={cn(
				"inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-ui text-xs transition-colors duration-150 motion-reduce:transition-none disabled:cursor-default",
				isConfirmed
					? "border-[var(--ink)]/35 bg-[var(--ink-wash)] text-[var(--ink)]"
					: state === "refreshing"
						? "border-[var(--line)] bg-[var(--board)] text-[var(--dust)] opacity-85"
						: "border-[var(--line)] bg-transparent text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[var(--board)] hover:text-[var(--chalk)]",
				className,
			)}
		>
			<span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
				{state === "refreshing" ? (
					<BrailleSpinner decorative className="text-[var(--ink)]" />
				) : isConfirmed ? (
					<CheckIcon className="size-3.5 text-[var(--ink)]" />
				) : (
					<RefreshCwIcon className="size-3" />
				)}
			</span>
			<StableLabel
				active={state}
				transition="fade"
				labels={
					showDoneOnSuccess
						? unchangedLabel
							? { idle: idleLabel, refreshing: busyLabel, updated: doneLabel, unchanged: unchangedLabel }
							: { idle: idleLabel, refreshing: busyLabel, updated: doneLabel, unchanged: doneLabel }
						: { idle: idleLabel, refreshing: busyLabel, updated: idleLabel, unchanged: idleLabel }
				}
			/>
		</button>
	);
}

/** Convenience preset for catalog model-refresh controls. */
export function RefreshModelsButton(
	props: Omit<RefreshActionButtonProps, "idleLabel" | "busyLabel" | "doneLabel" | "unchangedLabel">,
) {
	return (
		<RefreshActionButton
			{...props}
			idleLabel="Refresh models"
			busyLabel="Refreshing…"
			doneLabel="Models updated"
			unchangedLabel="Up to date"
		/>
	);
}

/**
 * Calm raised catalog status strip shared by Settings → Models and Setup.
 * Mirrors `TurnErrorBanner` (full border, semantic icon, no side-stripe or
 * raw underlined inline retry links).
 */
export function CatalogNoticeStrip({
	tone,
	role = tone === "error" ? "alert" : "status",
	testId,
	action,
	className,
	children,
}: {
	tone: "error" | "caution";
	role?: "alert" | "status";
	testId?: string;
	action?: ReactNode;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div
			role={role}
			data-testid={testId}
			className={cn(
				"flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] px-3.5 py-2.5 font-ui text-xs text-[var(--chalk)]",
				className,
			)}
		>
			<div className="flex min-w-0 flex-1 items-start gap-2 leading-relaxed">
				<AlertCircleIcon
					aria-hidden="true"
					className={cn(
						"mt-0.5 size-3.5 shrink-0",
						tone === "error" ? "text-[var(--miss)]" : "text-[var(--caution)]",
					)}
				/>
				<div className="min-w-0 flex-1 space-y-1">{children}</div>
			</div>
			{action ? <div className="shrink-0">{action}</div> : null}
		</div>
	);
}
