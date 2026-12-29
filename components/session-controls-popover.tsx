"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, ChevronRightIcon, SquareIcon } from "lucide-react";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
	useActivity,
	toBlobs,
	formatElapsed,
	type ActivityBlob,
	type ActivityFeed,
} from "@/components/activity-dock";
import { BrailleSpinner } from "@/components/braille-spinner";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { DISCLOSURE_CHEVRON_CLASS, DisclosureMotion } from "@/components/disclosure-motion";
import { fetchGraphRead, type GraphRead, type SessionCoverage } from "@/components/extraction-coverage";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { InteractionLayerOwner, useInteractionLayers } from "@/components/interaction-layers";
import {
	ModelControl,
	catalogLimits,
	useActiveModelSelection,
	type ModelPickerSlot,
} from "@/components/model-picker";
import { isInputShortcutScopeEligible } from "@/components/plugin-input-focus";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { useVisibleTick } from "@/components/teacher-presence";
import { VOICE } from "@/components/teacher-voice";
import { THINKING_LABEL } from "@/components/thinking-default";
import { Hint } from "@/components/ui/hint";
import { StableLabel } from "@/components/ui/stable-label";
import { contextLimitForModel, formatContextMeasurement, formatTokens, humanModelLabel, prettyModel } from "@/components/usage-format";
import { cn } from "@/lib/utils";
import {
	FACTORY_SETTINGS,
	formatBinding,
	type ChatKind,
	type ChatSettings,
	type CurriculaSettings,
	type ModelsSettings,
	type SessionPricing,
	type TurnUsage,
	type cliContextWindowOf,
} from "@/src/core";

/**
 * BOARD HEADER HUMAN CONTROLS (teacher-at-work-and-on-board.md §4):
 *
 * Replaces the retired full-screen `#0b0e0d` Backstage console with two calm,
 * Chalk/Paper-native controls sitting top-right in the Board Header:
 *   1. `SideWorkPill` — visible ONLY while background jobs, plugin workers, or
 *      Sky extractions are actively running, with 1-click Stop per item.
 *   2. `SessionControlsPopover` — quiet `Model · effort` pill (raw lowercase
 *      `THINKING_LABEL` matching Settings → Agent verbatim) opening Model &
 *      Thinking, plain-language Your Sky sync (`Add to Sky`), and Room memory
 *      + collapsible More details.
 *
 * The bottom Composer ledge stays 100% serene.
 */

function sanitizeSideActivity(raw: string | undefined): string | null {
	if (!raw) return null;
	const clean = raw.replace(/\s+/g, " ").trim();
	if (!clean) return null;
	if (/^\{|^\[|mcp__|[A-Za-z]:\\/.test(clean)) return null;
	return clean.length > 64 ? `${clean.slice(0, 63)}…` : clean;
}

/** Human-language short pill label + detail line for a running background item. */
export function humanSideWorkCopy(blob: ActivityBlob): { pill: string; title: string; detail: string } {
	if (blob.process === "auto-title") {
		return {
			pill: "Naming this room",
			title: "Naming this room",
			detail: "Choosing a short title for this session",
		};
	}
	if (blob.process === "extraction") {
		return {
			pill: "Updating your Sky",
			title: blob.title ? `Adding “${blob.title}” to your Sky` : "Adding this lesson to your Sky",
			detail: "Updating your Sky",
		};
	}
	if (blob.process === "corpus-compilation") {
		const shortTitle = blob.title ? `Indexing “${blob.title}”` : "Indexing study material";
		return {
			pill: blob.phase === "transcribing" ? "Reading pages" : "Indexing material",
			title: shortTitle,
			detail: blob.activity || "Building study guide",
		};
	}
	const cleanAct = sanitizeSideActivity(blob.activity);
	if (blob.process === "plugin-worker" || blob.jobKind === "plugin") {
		const label = blob.title || "Working on the side";
		return {
			pill: label,
			title: label,
			detail: cleanAct ?? "Working on the side",
		};
	}
	switch (blob.jobKind) {
		case "demo":
			return {
				pill: "Building demo",
				title: blob.title ? `Building demo · ${blob.title}` : "Building a demo",
				detail: cleanAct ?? "Building a small demo for us",
			};
		case "visual":
			return {
				pill: "Sketching figure",
				title: blob.title ? `Sketching figure · ${blob.title}` : "Sketching a figure",
				detail: cleanAct ?? "Sketching a figure",
			};
		case "pdf":
			return {
				pill: "Reading PDF",
				title: blob.title ? `Reading PDF · ${blob.title}` : "Reading a PDF",
				detail: cleanAct ?? "Reading the PDF",
			};
		case "research":
			return {
				pill: "Looking something up",
				title: blob.title ? `Looking something up · ${blob.title}` : "Looking something up on the side",
				detail: cleanAct ?? "Checking references on the side",
			};
		default:
			return {
				pill: "Working on the side",
				title: blob.title || "Working on the side",
				detail: cleanAct ?? "Working on the side",
			};
	}
}

/** Delay before surfacing `auto-title` in SideWorkPill so fast (<1.2s) API
 *  naming runs never flash-bang the Board Header, while slower CLI/ACP runs
 *  still surface "Naming this room" with 1-click Stop. */
export const AUTO_TITLE_PILL_DELAY_MS = 1200;

/**
 * Live Side-Work Pill — visible ONLY while background helpers or Sky updates
 * are running. Clicking opens a calm Chalk/Paper popover listing each active
 * run in plain human language with a direct Stop button.
 */
export function SideWorkPill({
	feed: feedProp,
	defaultOpen = false,
	align = "right",
	excludeProcesses,
	className,
}: {
	feed?: ActivityFeed;
	defaultOpen?: boolean;
	align?: "left" | "right";
	excludeProcesses?: ReadonlyArray<ActivityBlob["process"]>;
	className?: string;
}) {
	const activity = useActivity();
	const feed = feedProp ?? activity.feed;
	const refresh = activity.refresh;
	const rawBlobs = useMemo(() => {
		const all = toBlobs(feed);
		return excludeProcesses?.length ? all.filter((b) => !excludeProcesses.includes(b.process)) : all;
	}, [feed, excludeProcesses]);
	const [delayTick, setDelayTick] = useState(0);
	const hasRaw = rawBlobs.length > 0;
	const now = useVisibleTick(hasRaw, 1000);

	// Schedule one exact wakeup if an auto-title blob is still inside its 1.2s grace window.
	useEffect(() => {
		let soonestRemaining = Infinity;
		const currentNow = Date.now();
		for (const blob of rawBlobs) {
			if (blob.process !== "auto-title" || blob.startedAt <= 0) continue;
			const remaining = AUTO_TITLE_PILL_DELAY_MS - Math.max(0, currentNow - blob.startedAt);
			if (remaining > 0 && remaining < soonestRemaining) soonestRemaining = remaining;
		}
		if (!Number.isFinite(soonestRemaining)) return;
		const timer = setTimeout(() => setDelayTick((n) => n + 1), soonestRemaining + 20);
		return () => clearTimeout(timer);
	}, [rawBlobs, delayTick]);

	const blobs = useMemo(() => {
		const currentNow = Math.max(now, Date.now());
		return rawBlobs.filter((b) => {
			if (b.process !== "auto-title" || b.startedAt <= 0) return true;
			return currentNow - b.startedAt >= AUTO_TITLE_PILL_DELAY_MS;
		});
	}, [rawBlobs, now, delayTick]);
	const active = blobs.length > 0;
	const [open, setOpen] = useState(defaultOpen);
	const [abortStates, setAbortStates] = useState<Record<string, "stopping" | "failed">>({});
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const popupLayer = usePopoverDismiss(rootRef, open && active, () => setOpen(false), {
		layerRootRef: panelRef,
	});

	useEffect(() => {
		if (!active && open) setOpen(false);
	}, [active, open]);

	const stopBlob = useCallback(
		async (blob: ActivityBlob) => {
			setAbortStates((prev) => ({ ...prev, [blob.id]: "stopping" }));
			try {
				const res = await fetch("/api/activity/abort", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						kind: blob.process,
						id: blob.process === "extraction" || blob.process === "auto-title" ? (blob.chatId ?? blob.id) : blob.id,
					}),
				});
				if (!res.ok && res.status !== 404 && res.status !== 409) {
					setAbortStates((prev) => ({ ...prev, [blob.id]: "failed" }));
					return;
				}
				refresh();
				setAbortStates((prev) => {
					const next = { ...prev };
					delete next[blob.id];
					return next;
				});
			} catch {
				setAbortStates((prev) => ({ ...prev, [blob.id]: "failed" }));
			}
		},
		[refresh],
	);

	if (!active) return null;

	const lead = blobs[0]!;
	const leadCopy = humanSideWorkCopy(lead);
	const summaryLabel =
		blobs.length === 1 ? leadCopy.pill : VOICE.sessionControls.sideWorkMany(blobs.length);
	const leadElapsed = lead.startedAt > 0 ? formatElapsed(Math.max(0, now - lead.startedAt)) : null;

	return (
		<div ref={rootRef} className={cn("lh-no-drag relative shrink-0", className)}>
			<button
				type="button"
				data-testid="side-work-pill"
				aria-expanded={open}
				aria-label={
					blobs.length === 1
						? `${leadCopy.pill} — show active side work`
						: `${summaryLabel} — show active side work`
				}
				title={leadCopy.title}
				onClick={(e) => {
					blurAfterPointerClick(e);
					setOpen((v) => !v);
				}}
				className="lh-card-enter inline-flex h-8 max-w-[220px] cursor-pointer items-center gap-2 rounded-md border border-[color-mix(in_oklab,var(--ink)_35%,var(--line))] bg-[color-mix(in_oklab,var(--ink)_14%,var(--board-raised))] px-3 font-ui text-xs text-[var(--ink)] shadow-xs backdrop-blur-md transition-colors hover:border-[var(--ink)]"
			>
				<BrailleSpinner decorative className="text-[var(--ink)]" />
				<span className="hidden truncate sm:inline">{summaryLabel}</span>
				{leadElapsed && blobs.length === 1 && (
					<span aria-hidden="true" className="lh-data shrink-0 text-[var(--ink)]/85">
						{leadElapsed}
					</span>
				)}
			</button>

			{open && (
				<InteractionLayerOwner value={popupLayer.id}>
					<div
						ref={panelRef}
						role="dialog"
						aria-label="Working on the side"
						data-testid="side-work-popover"
						style={{ zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
						className={cn(
							"absolute top-full mt-2 max-h-[calc(100dvh-5rem)] w-[320px] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-3 text-[var(--chalk)] shadow-xl",
							align === "left" ? "left-0" : "right-0",
						)}
					>
						<div className="mb-2 flex items-center justify-between gap-2 font-ui text-xs font-medium text-[var(--dust)]">
							<span>Working on the side</span>
							<span className="lh-data text-[var(--dust-faint)]">{blobs.length}</span>
						</div>
						<ul className="divide-y divide-[var(--line)]">
							{blobs.map((blob) => {
								const copy = humanSideWorkCopy(blob);
								const state = abortStates[blob.id];
								const elapsed = blob.startedAt > 0 ? formatElapsed(Math.max(0, now - blob.startedAt)) : null;
								return (
									<li
										key={blob.id}
										data-testid="side-work-item"
										className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
									>
										<div className="min-w-0 flex-1">
											<div className="truncate font-ui text-xs font-medium text-[var(--chalk)]">
												{copy.title}
											</div>
											<div className="mt-0.5 flex items-center gap-1.5 font-ui text-xs text-[var(--dust)]">
												<span className="truncate">{copy.detail}</span>
												{elapsed && (
													<span aria-hidden="true" className="lh-data shrink-0 text-[var(--dust-faint)]">
														· {elapsed}
													</span>
												)}
											</div>
										</div>
										<button
											type="button"
											data-testid="side-work-stop"
											disabled={state === "stopping"}
											onClick={() => void stopBlob(blob)}
											aria-label={`Stop: ${copy.title}`}
											className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[color-mix(in_oklab,var(--miss)_45%,transparent)] hover:bg-[color-mix(in_oklab,var(--miss)_12%,transparent)] hover:text-[var(--miss)] disabled:opacity-50"
										>
											<SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
											<StableLabel
												active={state ?? "idle"}
												labels={{ idle: "Stop", stopping: "Stopping…", failed: "Retry stop" }}
											/>
										</button>
									</li>
								);
							})}
						</ul>
					</div>
				</InteractionLayerOwner>
			)}
		</div>
	);
}

/** Format the Board Header pill label (Locked Decision Q2):
 *  - Classroom mode (default): calm human model name ("Claude Sonnet 4", "DeepSeek Flash").
 *  - Developer mode (`developerMode: true`): raw `prettyModel · effort` inline. */
export function formatSessionPillLabel(
	modelId: string | undefined,
	level: string | undefined,
	opts?: { readonly developerMode?: boolean },
): string {
	if (!modelId) return VOICE.sessionControls.chooseTeacher;
	if (opts?.developerMode) {
		const name = prettyModel(modelId);
		return level ? `${name} · ${THINKING_LABEL[level] ?? level}` : name;
	}
	return humanModelLabel(modelId);
}

export interface SessionControlsPopoverProps {
	chatId?: string;
	/** Global default model slot bound when `chatId` is absent (`"strong"` for lessons/practice, `"curricula"` for curriculum drafting). */
	slot?: ModelPickerSlot;
	kind?: ChatKind;
	turns?: readonly TurnUsage[];
	contextTokens?: number | null;
	cliContextWindow?: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	coverageTick?: number;
	onModelChange?: (model: string | undefined) => void;
	/** Horizontal popover alignment relative to trigger. */
	align?: "left" | "right";
	/** Optional initial seeds for deterministic SSR/unit tests. */
	defaultOpen?: boolean;
	initialModelSummary?: { modelId?: string; level?: string };
	initialModels?: ModelsSettings;
	initialCurricula?: CurriculaSettings;
	initialChatSettings?: { settings?: ChatSettings };
	initialCoverage?: SessionCoverage | null;
	initialGraphRead?: GraphRead | null;
	className?: string;
}

/**
 * Quiet Board Header pill (`Sonnet · high`) opening Chalk/Paper Session Controls:
 *   1. Teacher & thinking (`ModelControl` with downward menus + `Mod+K` / `Shift+Tab`)
 *   2. Your Sky (Teaching sessions only: plain human status + `Add to Sky`)
 *   3. Room memory (3px `--ink` bar when limit known + collapsible `More details`)
 */
export function SessionControlsPopover({
	chatId,
	slot = "strong",
	kind,
	turns = [],
	contextTokens = null,
	cliContextWindow = null,
	coverageTick = 0,
	onModelChange,
	align = "right",
	defaultOpen = false,
	initialModelSummary,
	initialModels,
	initialCurricula,
	initialChatSettings,
	initialCoverage,
	initialGraphRead,
	className,
}: SessionControlsPopoverProps) {
	const interactions = useInteractionLayers();
	const devMode = useDeveloperMode();
	const selection = useActiveModelSelection({
		chatId,
		slot,
		initialModels,
		initialCurricula,
		initialChatSettings,
		initialModelSummary,
		onModelChange,
	});
	const {
		catalog,
		effectiveId,
		effectiveLevel,
		selectedModelKey,
		cycleThinking,
	} = selection;

	const [open, setOpen] = useState(defaultOpen);
	const [detailsOpen, setDetailsOpen] = useState(devMode);
	const prevDevModeRef = useRef(devMode);
	useEffect(() => {
		if (devMode && !prevDevModeRef.current) {
			setDetailsOpen(true);
		}
		prevDevModeRef.current = devMode;
	}, [devMode]);
	const [openMenuReq, setOpenMenuReq] = useState<{ menu: "model" | "thinking"; seq: number } | null>(null);
	const [shortcutHint, setShortcutHint] = useState("Mod+K model · Shift+Tab thinking");

	useEffect(() => {
		const modK = formatBinding("mod+k") || "Mod+K";
		setShortcutHint(`${modK} model · Shift+Tab thinking`);
	}, []);

	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null);
	const popupLayer = usePopoverDismiss(rootRef, open, () => setOpen(false), {
		layerRootRef: panelRef,
		containLayerRoot: true,
	});

	useLayoutEffect(() => {
		if (!open) {
			setPanelStyle(null);
			return;
		}
		const place = () => {
			const rect = triggerRef.current?.getBoundingClientRect();
			if (!rect) return;
			const vw = window.innerWidth;
			const width = Math.min(340, Math.max(240, vw - 16));
			const top = Math.min(rect.bottom + 8, window.innerHeight - 120);
			if (align === "left") {
				const left = Math.max(8, Math.min(rect.left, vw - width - 8));
				setPanelStyle({ position: "fixed", top, left, width });
			} else {
				const right = Math.max(8, Math.min(vw - rect.right, vw - width - 8));
				setPanelStyle({ position: "fixed", top, right, width });
			}
		};
		const onScroll = (event: Event) => {
			const target = event.target;
			if (
				target instanceof Node &&
				(panelRef.current?.contains(target) ||
					(target instanceof Element && Boolean(target.closest("[data-lh-menu]"))))
			) {
				return;
			}
			place();
		};
		place();
		window.addEventListener("resize", place);
		window.addEventListener("scroll", onScroll, { capture: true, passive: true });
		return () => {
			window.removeEventListener("resize", place);
			window.removeEventListener("scroll", onScroll, true);
		};
	}, [open, align]);

	// Preserve Mod+K (open model picker directly) and Shift+Tab (cycle effort while closed).
	useEffect(() => {
		const onOpenModelPicker = () => {
			if (!isInputShortcutScopeEligible(rootRef.current, interactions)) return;
			setOpen(true);
			setOpenMenuReq((prev) => ({ menu: "model", seq: (prev?.seq ?? 0) + 1 }));
		};
		window.addEventListener("lh:kbd-open-model-picker", onOpenModelPicker);
		return () => window.removeEventListener("lh:kbd-open-model-picker", onOpenModelPicker);
	}, [interactions]);

	useEffect(() => {
		if (open) return; // Embedded ModelControl owns Shift+Tab while open.
		const onCycleThinking = () => {
			if (!isInputShortcutScopeEligible(rootRef.current, interactions)) return;
			cycleThinking();
		};
		window.addEventListener("lh:kbd-cycle-thinking", onCycleThinking);
		return () => window.removeEventListener("lh:kbd-cycle-thinking", onCycleThinking);
	}, [open, interactions, cycleThinking]);

	// Room memory & details calculations (real data only — no invented numbers).
	// Sky charting now lives in its dedicated first-class Board Header pill (`SkySyncPill`).
	const limits = useMemo(() => (catalog ? catalogLimits(catalog) : undefined), [catalog]);
	const contextLimit = contextLimitForModel(selectedModelKey, limits, cliContextWindow);
	const contextLabel = formatContextMeasurement(contextTokens, contextLimit);
	const roomMemoryPct =
		contextTokens !== null && contextLimit !== null && contextLimit > 0
			? Math.min(100, Math.max(0, Math.round((contextTokens / contextLimit) * 100)))
			: null;

	const triggerLabel = formatSessionPillLabel(effectiveId, effectiveLevel, { developerMode: devMode });
	const rawModelDisplayName = effectiveId ? prettyModel(effectiveId) : VOICE.sessionControls.chooseTeacher;
	const effortDisplayLabel = effectiveId && effectiveLevel ? (THINKING_LABEL[effectiveLevel] ?? effectiveLevel) : null;
	const fullTooltipSummary = effectiveId
		? `${humanModelLabel(effectiveId)}${effortDisplayLabel ? ` (${effortDisplayLabel} thinking)` : ""}`
		: VOICE.sessionControls.chooseTeacher;
	const hasMeasuredContext = Boolean(chatId) && contextTokens !== null;
	const hasTurns = Boolean(chatId) && turns.length > 0;
	const hasDetailsContent = hasMeasuredContext || hasTurns;
	const hasSessionMetrics = Boolean(chatId) && (roomMemoryPct !== null || hasDetailsContent);
	const showDetails = detailsOpen;
	const slotBadgeLabel = chatId
		? "This room"
		: slot === "curricula"
			? selection.isUsingMainTeacherDefault
				? "Matching Main teacher"
				: "New curricula"
			: "New rooms";

	const popoverNode = open ? (
		<InteractionLayerOwner value={popupLayer.id}>
			<div
				ref={panelRef}
				role="dialog"
				aria-label="Lesson controls"
				data-testid="session-controls-popover"
				style={{
					...(panelStyle ?? {}),
					zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order,
				}}
				className={cn(
					"lh-no-drag max-h-[calc(100dvh-5rem)] w-[340px] max-w-[calc(100vw-1rem)] space-y-3.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 text-[var(--chalk)] shadow-xl",
					!panelStyle && "absolute top-full mt-2",
					!panelStyle && (align === "left" ? "left-0" : "right-0"),
				)}
			>
				{/* Section 1: Model & Thinking */}
				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<span className="font-ui text-xs font-medium text-[var(--dust)]">
							{VOICE.sessionControls.teacherHeading}
						</span>
						<span className="font-ui text-xs text-[var(--dust-faint)]">
							{slotBadgeLabel}
						</span>
					</div>
					<div className="flex w-full items-center gap-2">
						<ModelControl
							chatId={chatId}
							slot={slot}
							selection={selection}
							preferredSide="down"
							variant="popover"
							menuAnchorRef={panelRef}
							openMenuRequest={openMenuReq}
						/>
					</div>
					{!chatId && slot === "curricula" && !selection.isUsingMainTeacherDefault && selection.resetCurriculaToMain && (
						<button
							type="button"
							data-testid="curricula-slot-reset"
							onClick={(e) => {
								blurAfterPointerClick(e);
								void selection.resetCurriculaToMain?.();
							}}
							className="inline-flex cursor-pointer items-center font-ui text-xs text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)]"
						>
							Reset to Main teacher
						</button>
					)}
				</div>

				{/* Section 2: Room Memory & Collapsible Details */}
				{hasSessionMetrics && (
					<div
						data-testid="session-memory-section"
						className="space-y-2 border-t border-[var(--line)] pt-3"
					>
						{roomMemoryPct !== null && (
							<div className="space-y-1.5">
								<div className="flex items-center justify-between font-ui text-xs text-[var(--dust)]">
									<span data-testid="session-room-memory">
										{VOICE.sessionControls.roomMemory(roomMemoryPct)}
									</span>
								</div>
								<div
									aria-hidden="true"
									className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--line)]"
								>
									<div
										className="h-full rounded-full bg-[var(--ink)] transition-[width] duration-200 ease-out motion-reduce:transition-none"
										style={{ width: `${roomMemoryPct}%` }}
									/>
								</div>
							</div>
						)}

						{hasDetailsContent && (
							<>
								<button
									type="button"
									data-testid="session-more-details-toggle"
									aria-expanded={showDetails}
									onClick={(e) => {
										blurAfterPointerClick(e);
										setDetailsOpen((v) => !v);
									}}
									className="inline-flex min-h-7 cursor-pointer items-center gap-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
								>
									<ChevronRightIcon
										aria-hidden="true"
										className={cn(
											"size-3.5 shrink-0",
											DISCLOSURE_CHEVRON_CLASS,
											showDetails && "rotate-90",
										)}
									/>
									<StableLabel
										active={showDetails ? "open" : "closed"}
										align="start"
										labels={{
											closed: VOICE.sessionControls.moreDetails,
											open: VOICE.sessionControls.hideDetails,
										}}
									/>
								</button>

								<DisclosureMotion open={showDetails} unmountWhenClosed>
									<div
										data-testid="session-more-details"
										className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--board-deep)] p-2.5 text-xs"
									>
										{hasMeasuredContext && (
											<div className="flex items-center justify-between gap-2 text-[var(--dust)]">
												<span>Room memory</span>
												<span className="lh-data text-[var(--chalk)]">{contextLabel}</span>
											</div>
										)}
										{hasTurns && (
											<div className={cn(hasMeasuredContext && "border-t border-[var(--line)] pt-2")}>
												<div className="mb-1 font-ui text-xs text-[var(--dust-faint)]">
													Turns ({turns.length})
												</div>
												<ul className="max-h-36 space-y-1 overflow-y-auto">
													{[...turns].reverse().map((turn, revIdx) => {
														const num = turns.length - revIdx;
														return (
															<li
																key={`${turn.id ?? turn.messageId ?? num}-${revIdx}`}
																className="flex items-center justify-between gap-2 text-[var(--dust)]"
															>
																<span className="truncate">
																	#{num} · {prettyModel(turn.model)}
																</span>
																<span className="lh-data shrink-0 text-[var(--chalk-soft)]">
																	{turn.steps.length} {turn.steps.length === 1 ? "step" : "steps"}
																</span>
															</li>
														);
													})}
												</ul>
											</div>
										)}
									</div>
								</DisclosureMotion>
							</>
						)}
					</div>
				)}
			</div>
		</InteractionLayerOwner>
	) : null;

	return (
		<div ref={rootRef} className={cn("lh-no-drag relative shrink-0", className)}>
			<Hint label={`${fullTooltipSummary} · ${shortcutHint}`} side="bottom" disabled={open}>
				<button
					ref={triggerRef}
					type="button"
					data-testid="session-controls-trigger"
					aria-expanded={open}
					aria-label={`Teacher & lesson controls: ${triggerLabel}`}
					onClick={(e) => {
						blurAfterPointerClick(e);
						setOpen((v) => !v);
					}}
					className={cn(
						"inline-flex h-8 w-[124px] md:w-[152px] lg:w-[164px] shrink-0 cursor-pointer items-center justify-between gap-1.5 rounded-md border px-2.5 font-ui text-xs transition-colors",
						open
							? "border-[var(--line-strong)] bg-[var(--board-raised)] text-[var(--chalk)]"
							: "border-[var(--line)] bg-transparent text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
					)}
				>
					<span className="flex min-w-0 flex-1 items-center overflow-hidden">
						{devMode ? (
							<>
								<span className="min-w-0 truncate">{rawModelDisplayName}</span>
								{effortDisplayLabel && (
									<span className="shrink-0 whitespace-pre text-[var(--dust-faint)]"> · {effortDisplayLabel}</span>
								)}
							</>
						) : (
							<span className="min-w-0 truncate">{triggerLabel}</span>
						)}
					</span>
					<ChevronDownIcon
						aria-hidden="true"
						className={cn(
							"size-3.5 shrink-0 text-[var(--dust-faint)]",
							DISCLOSURE_CHEVRON_CLASS,
							open && "rotate-180",
						)}
					/>
				</button>
			</Hint>

			{popoverNode && (typeof document !== "undefined" ? createPortal(popoverNode, document.body) : popoverNode)}
		</div>
	);
}
