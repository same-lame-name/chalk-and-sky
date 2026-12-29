"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, CheckIcon, SparklesIcon, SquareIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { ringFill, type GraphRead, type SessionCoverage } from "@/components/extraction-coverage";
import { useSessionCoverage } from "@/components/use-session-coverage";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { InteractionLayerOwner } from "@/components/interaction-layers";
import { useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import { SkyReferencePeek, type SkyPeekAnchorRect } from "@/components/platform/sky-reference-peek";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { KnowledgeConstellationIcon } from "@/components/room-rail";
import { StableLabel } from "@/components/ui/stable-label";
import { formatTokens } from "@/components/usage-format";
import { cn } from "@/lib/utils";
import { FACTORY_SETTINGS, type ChatKind } from "@/src/core";

/**
 * First-class Board Header Sky control for both Teaching lessons and Practice
 * sittings. Gives "Adding stars to Your Sky" clear visibility and predictability
 * outside the technical Model popover:
 * - Teaching: traces a crisp inked perimeter enclosure around the button edge
 *   (0% -> 100%) toward automatic star-charting + 1-click "Chart stars now"
 * - Practice: lets learners chart insights into Your Sky on demand
 * - Running: live "Charting stars…" state with 1-click Stop
 * - Settled: calm "Added to Sky" arrival cue + direct link to spotlight newly
 *   added stars in /knowledge
 */
export function SkySyncPill({
	chatId,
	kind,
	refreshKey = 0,
	defaultOpen = false,
	initialCoverage,
	initialGraphRead,
	hasMessages,
	className,
}: {
	chatId: string;
	kind: ChatKind;
	refreshKey?: number;
	defaultOpen?: boolean;
	initialCoverage?: SessionCoverage | null;
	initialGraphRead?: GraphRead | null;
	/** Hints SSR/frame-0 that the room already has turns so the pill reserves its TopBar slot cleanly (0.000 CLS). */
	hasMessages?: boolean;
	className?: string;
}) {
	const nav = useOptionalNavigationHistory();
	const devMode = useDeveloperMode();
	const [open, setOpen] = useState(defaultOpen);
	const [extracting, setExtracting] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [justLanded, setJustLanded] = useState(false);
	const [landedSince, setLandedSince] = useState<string | null>(null);
	const [peekState, setPeekState] = useState<{
		history: string[];
		anchorRect: SkyPeekAnchorRect | null;
	} | null>(null);

	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const wasRunningRef = useRef(false);
	const runStartedAtRef = useRef<string | null>(null);
	const landedTimerRef = useRef<number | undefined>(undefined);

	const eligible = kind === "teach" || kind === "practice";
	const popupLayer = usePopoverDismiss(rootRef, open, () => setOpen(false), { layerRootRef: panelRef });

	const {
		coverage,
		graphRead,
		isRunning: busy,
		reload: loadCoverage,
		refreshActivity,
	} = useSessionCoverage({
		chatId,
		enabled: eligible,
		refreshKey,
		optimisticRunning: extracting,
		initialCoverage,
		initialGraphRead,
		onCoverage: (next) => {
			if (!next.running) setExtracting(false);
		},
	});

	// Detect running -> settled transition to show a calm "Added to Sky" arrival cue
	// and retain the timestamp so "See new stars in Sky" spotlights what just landed.
	useEffect(() => {
		if (busy) {
			if (!wasRunningRef.current) {
				runStartedAtRef.current = new Date(Date.now() - 5000).toISOString();
			}
			wasRunningRef.current = true;
			setJustLanded(false);
			return;
		}
		if (wasRunningRef.current) {
			wasRunningRef.current = false;
			setStopping(false);
			const nextStarsCount = coverage?.totalContributedStars ?? coverage?.contributedStars?.length ?? 0;
			if (coverage && nextStarsCount > 0) {
				setLandedSince(runStartedAtRef.current);
				setJustLanded(true);
				window.clearTimeout(landedTimerRef.current);
				landedTimerRef.current = window.setTimeout(() => setJustLanded(false), 12000);
			}
		}
	}, [busy, coverage]);

	useEffect(() => () => window.clearTimeout(landedTimerRef.current), []);

	if (!eligible || graphRead?.enabled === false) return null;

	const chunkTokens = graphRead?.chunkTokens ?? FACTORY_SETTINGS.graph.extractionChunkTokens;
	const fill = coverage ? ringFill(coverage.uncoveredTokens, chunkTokens) : 0;
	const pct = Math.min(100, Math.max(0, Math.round(fill * 100)));
	const hasUncovered = Boolean(coverage && (coverage.uncoveredTokens > 0 || coverage.uncoveredCount > 0));
	const hasAnyContent = Boolean((coverage && coverage.totalMessages > 0) || (!coverage && hasMessages));
	const contributedStars = coverage?.contributedStars ?? [];
	const totalContributedStars = coverage?.totalContributedStars ?? contributedStars.length;
	const hasChartedStars = totalContributedStars > 0;
	const caughtUpWithStars = Boolean(coverage && !hasUncovered && hasChartedStars);
	const checkedEmpty = Boolean(coverage && !hasUncovered && coverage.coveredCount > 0 && !hasChartedStars);

	// Keep a brand-new 0-message room serene until the first exchange exists.
	if (!busy && !hasAnyContent && !open) return null;

	const skyHref = hasChartedStars
		? landedSince
			? `/knowledge?highlightChat=${encodeURIComponent(chatId)}&since=${encodeURIComponent(landedSince)}`
			: `/knowledge?highlightChat=${encodeURIComponent(chatId)}`
		: "/knowledge";

	const startCharting = async () => {
		if (busy) return;
		setError(null);
		runStartedAtRef.current = new Date(Date.now() - 2000).toISOString();
		setExtracting(true);
		refreshActivity();
		try {
			const res = await fetch("/api/graph/coverage/extract", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ chatId }),
			});
			if (!res.ok && res.status !== 409) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				setExtracting(false);
				setError(body.error ?? "Couldn't chart stars right now.");
				return;
			}
			if (res.status === 200) {
				const body = (await res.json().catch(() => ({}))) as { started?: boolean };
				if (body.started === false) setExtracting(false);
			}
			void loadCoverage();
		} catch {
			setExtracting(false);
			setError("Couldn't reach the server. Try again.");
		}
	};

	const stopCharting = async () => {
		if (stopping) return;
		setStopping(true);
		setError(null);
		try {
			const res = await fetch("/api/activity/abort", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ kind: "extraction", id: chatId }),
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			refreshActivity();
			void loadCoverage();
		} catch {
			setStopping(false);
			setError("Couldn't stop charting right now. Try again.");
		}
	};

	const pillLabel = busy
		? "Charting stars…"
		: justLanded && hasChartedStars
			? "Added to Sky"
			: caughtUpWithStars
				? "In your Sky"
				: checkedEmpty
					? "Sky checked"
					: kind === "teach" && pct >= 70
						? `Sky · ${pct}%`
						: "Add to Sky";

	// Soft interior ink-wash level: rises calmly left-to-right inside the clipped pill
	// (zero stray corner dashes, zero ResizeObserver churn, immediately legible at any %).
	const showFillProgress = kind === "teach" && !busy && !justLanded && hasUncovered && pct > 0;
	const activePeekNodeId = peekState?.history.at(-1) ?? null;

	return (
		<div ref={rootRef} className={cn("lh-no-drag relative shrink-0", className)}>
			<button
				type="button"
				data-testid="sky-sync-pill"
				aria-expanded={open}
				aria-label={
					busy
						? "Charting stars into Your Sky"
						: hasUncovered
							? `${pillLabel} (${pct}% toward automatic charting) — manage Your Sky charting`
							: caughtUpWithStars
								? "In your Sky — view charted stars"
								: "Sky checked — view charting status"
				}
				onClick={(e) => {
					blurAfterPointerClick(e);
					setOpen((v) => !v);
				}}
				className={cn(
					"relative inline-flex h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md border px-2.5 font-ui text-xs transition-colors",
					busy || (justLanded && hasChartedStars)
						? "border-[var(--ink)]/70 bg-[var(--ink-wash)] font-medium text-[var(--ink)]"
						: open
							? "border-[var(--line-strong)] bg-[var(--board-raised)] text-[var(--chalk)]"
							: hasUncovered
								? "border-[var(--line)] bg-transparent text-[var(--chalk-soft)] hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]"
								: "border-[var(--line)] bg-transparent text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[var(--board-raised)] hover:text-[var(--chalk)]",
				)}
			>
				{showFillProgress && (
					<span
						aria-hidden="true"
						className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--ink-wash)] transition-[width] duration-300 ease-out motion-reduce:transition-none"
						style={{ width: `${Math.min(100, Math.max(8, pct))}%` }}
					/>
				)}
				<span className="relative z-10 inline-flex items-center gap-1.5">
					{busy ? (
						<BrailleSpinner decorative className="text-[var(--ink)]" />
					) : justLanded && hasChartedStars ? (
						<CheckIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
					) : (
						<KnowledgeConstellationIcon className={cn("size-3.5 shrink-0", hasUncovered ? "text-[var(--ink)]" : "text-[var(--dust)]")} />
					)}
					<span className="hidden whitespace-nowrap sm:inline">{pillLabel}</span>
				</span>
			</button>

			{open && (
				<InteractionLayerOwner value={popupLayer.id}>
					<div
						ref={panelRef}
						role="dialog"
						aria-label="Your Sky charting"
						data-testid="sky-sync-popover"
						style={{ zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
						className="absolute top-full right-0 mt-2 max-h-[calc(100dvh-5rem)] w-[316px] max-w-[calc(100vw-1rem)] space-y-3 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 text-[var(--chalk)] shadow-xl"
					>
						<div className="flex items-center justify-between gap-2">
							<span className="inline-flex items-center gap-1.5 font-ui text-sm font-medium text-[var(--chalk)]">
								<KnowledgeConstellationIcon className="size-4 text-[var(--ink)]" />
								<span>Your Sky</span>
							</span>
							<Link
								href={skyHref}
								onClick={() => setOpen(false)}
								className="inline-flex items-center gap-1 font-ui text-xs text-[var(--ink)] underline-offset-2 hover:underline"
							>
								<span>{hasChartedStars && (justLanded || landedSince) ? "See new stars" : "Open Sky"}</span>
								<ArrowRightIcon aria-hidden="true" className="size-3" />
							</Link>
						</div>

						{busy ? (
							<div className="space-y-2.5" data-testid="sky-sync-running">
								<div className="flex items-center gap-2 font-ui text-xs text-[var(--chalk-soft)]">
									<BrailleSpinner decorative className="text-[var(--ink)]" />
									<span>Charting new ideas from this {kind === "practice" ? "sitting" : "lesson"}…</span>
								</div>
								<button
									type="button"
									data-testid="sky-sync-stop"
									disabled={stopping}
									onClick={() => void stopCharting()}
									className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--board)] px-3 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:border-[var(--miss)]/60 hover:text-[var(--miss)] disabled:opacity-50"
								>
									<SquareIcon aria-hidden="true" className="size-3 fill-current" />
									<StableLabel
										active={stopping ? "stopping" : "idle"}
										labels={{ idle: "Stop charting", stopping: "Stopping…" }}
									/>
								</button>
							</div>
						) : caughtUpWithStars ? (
							<div className="space-y-2.5">
								<p data-testid="sky-sync-status" className="font-ui text-xs leading-relaxed text-[var(--chalk-soft)]">
									{justLanded
										? "New stars from this conversation have landed in your Sky."
										: "Everything we've explored so far is already charted in your Sky."}
								</p>
								<Link
									href={skyHref}
									onClick={() => setOpen(false)}
									data-testid="sky-sync-see-stars"
									className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--ink)]/45 bg-[var(--ink-wash)] px-3 font-ui text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--ink)]"
								>
									<KnowledgeConstellationIcon className="size-3.5" />
									<span>{justLanded || landedSince ? "See newly added stars in Sky" : "Highlight this room's stars in Sky"}</span>
									<ArrowRightIcon aria-hidden="true" className="size-3" />
								</Link>
							</div>
						) : checkedEmpty ? (
							<p data-testid="sky-sync-status" className="font-ui text-xs leading-relaxed text-[var(--dust)]">
								Checked this conversation — no standalone ideas to chart yet.
							</p>
						) : (
							<div className="space-y-3">
								{kind === "teach" ? (
									<div className="space-y-1.5">
										<div className="flex items-center justify-between font-ui text-xs text-[var(--dust)]">
											<span>Next automatic star-charting</span>
											<span className="lh-data text-[var(--chalk)]">{pct}%</span>
										</div>
										<div
											aria-hidden="true"
											className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--line)]"
										>
											<div
												className="h-full rounded-full bg-[var(--ink)] transition-[width] duration-300 ease-out motion-reduce:transition-none"
												style={{ width: `${Math.max(hasUncovered ? 4 : 0, pct)}%` }}
											/>
										</div>
										<p className="font-ui text-xs leading-relaxed text-[var(--dust)]">
											Ideas chart automatically at 100%, or you can add what you&apos;ve learned so far right now.
										</p>
									</div>
								) : (
									<p className="font-ui text-xs leading-relaxed text-[var(--dust)]">
										Practice sittings add stars only when you ask. Chart breakthroughs from this sitting into your Sky anytime.
									</p>
								)}
								<button
									type="button"
									data-testid="sky-sync-extract"
									disabled={!hasUncovered}
									onClick={() => void startCharting()}
									className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--ink)] px-3 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
								>
									<KnowledgeConstellationIcon className="size-3.5" />
									<span>Chart stars now</span>
								</button>
							</div>
						)}

						{contributedStars.length > 0 && (
							<div data-testid="sky-sync-contributed-stars" className="space-y-2 border-t border-[var(--line)] pt-2.5">
								<div className="flex items-center justify-between font-ui text-xs text-[var(--dust)]">
									<span>Charted from this {kind === "practice" ? "sitting" : "lesson"}</span>
									<span className="lh-data tabular-nums text-[var(--dust-faint)]">{totalContributedStars}</span>
								</div>
								<ul className="m-0 max-h-44 list-none space-y-1 overflow-y-auto p-0">
									{contributedStars.map((star) => (
										<li key={star.id}>
											<button
												type="button"
												data-testid={`sky-sync-star-${star.id}`}
												onClick={(e) => {
													const rect = e.currentTarget.getBoundingClientRect();
													setOpen(false);
													setPeekState({
														history: [star.id],
														anchorRect: {
															left: rect.left,
															right: rect.right,
															top: rect.top,
															bottom: rect.bottom,
															width: rect.width,
															height: rect.height,
														},
													});
												}}
												className="group flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]"
											>
												<span className="min-w-0 flex-1">
													<span className="flex items-center gap-1.5 font-ui text-xs font-medium text-[var(--chalk)] group-hover:text-[var(--ink)]">
														<SparklesIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--ink)]/80" />
														<span className="truncate">
															<ClassroomText variant="inline">{star.name}</ClassroomText>
														</span>
													</span>
													{star.evidenceSummary && (
														<span className="mt-0.5 block pl-4.5 font-ui text-xs text-[var(--dust)]">
															{star.evidenceSummary}
														</span>
													)}
												</span>
												{star.isNew && (
													<span className="mt-0.5 shrink-0 rounded-full border border-[var(--ink)]/35 bg-[var(--ink-wash)] px-1.5 py-0.25 font-ui text-xs font-medium text-[var(--ink)]">
														New
													</span>
												)}
											</button>
										</li>
									))}
								</ul>
							</div>
						)}

						{(error ?? coverage?.lastError) && (
							<p role="alert" className="font-ui text-xs text-[var(--miss)]">
								{error ?? coverage?.lastError}
							</p>
						)}

						{devMode && coverage && (
							<div className="lh-data flex flex-wrap gap-x-3 gap-y-0.5 border-t border-[var(--line)] pt-2 text-xs text-[var(--dust-faint)]">
								<span>{coverage.coveredCount}/{coverage.totalMessages} msgs</span>
								<span>{formatTokens(coverage.uncoveredTokens)} / {formatTokens(chunkTokens)} tok</span>
							</div>
						)}
					</div>
				</InteractionLayerOwner>
			)}

			<SkyReferencePeek
				nodeId={activePeekNodeId}
				anchorRect={peekState?.anchorRect ?? null}
				canGoBack={(peekState?.history.length ?? 0) > 1}
				onBack={() =>
					setPeekState((prev) =>
						prev && prev.history.length > 1
							? { ...prev, history: prev.history.slice(0, -1) }
							: prev,
					)
				}
				onClose={() => setPeekState(null)}
				onSelectNode={(nextId) =>
					setPeekState((prev) =>
						prev ? { ...prev, history: [...prev.history, nextId] } : { history: [nextId], anchorRect: null },
					)
				}
				onOpenInSky={(canonicalId) => {
					setPeekState(null);
					const href = `/knowledge?focus=${encodeURIComponent(canonicalId)}`;
					if (nav) nav.navigate(href, { intent: "teleport", title: "Your Sky" });
					else if (typeof window !== "undefined") window.location.assign(href);
				}}
			/>
		</div>
	);
}
