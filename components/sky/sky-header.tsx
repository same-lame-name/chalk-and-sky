"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { FileUpIcon, MinusIcon, PlusIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { NotesImportControl } from "@/components/notes-import.tsx";
import { Toggle } from "@/components/settings/controls";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host";
import { SkyIdeasIcon } from "@/components/room-rail";
import { ClassroomText } from "@/components/classroom-text";
import { StableLabel } from "@/components/ui/stable-label";
import { VOICE } from "@/components/teacher-voice";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import type { GraphRenderSettings, SkyNodeOrigin } from "@/src/core";

export const loadChainTableOverlay = () => import("@/components/chain-table.tsx");

/**
 * Simplified Sky display popover: Cluster labels, Show links, Reset view,
 * plus a link into Settings -> Machinery -> Graph for deep physics/region sliders.
 */
function GraphSettingsControl({
	settings,
	changeSettings,
	showLinks = true,
	onToggleLinks,
	onResetView,
}: {
	settings: GraphRenderSettings;
	changeSettings: (update: (cur: GraphRenderSettings) => GraphRenderSettings) => void;
	showLinks?: boolean;
	onToggleLinks?: (next: boolean) => void;
	onResetView?: () => void;
}) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const popupLayer = usePopoverDismiss(rootRef, open, () => setOpen(false), { layerRootRef: panelRef });
	const { open: openSettings } = useSettingsDialog();
	return (
		<div ref={rootRef} className="relative">
			<Hint label={VOICE.knowledge.skyDisplay} side="bottom">
				<button
					type="button"
					aria-label={VOICE.knowledge.skyDisplay}
					aria-expanded={open}
					onClick={() => setOpen((o) => !o)}
					className={`flex size-7 cursor-pointer items-center justify-center rounded-lg font-ui transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)] ${
						open ? "bg-[var(--ink-wash)] text-[var(--chalk)]" : "text-[var(--dust)]"
					}`}
				>
					<SlidersHorizontalIcon className="size-3.5" />
				</button>
			</Hint>
			{open && (
				<div
					ref={panelRef}
					style={{ zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
					className="absolute right-0 top-full mt-2 flex w-64 flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-3.5 font-ui text-xs text-[var(--chalk)] shadow-xl backdrop-blur"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--chalk-soft)]">Cluster labels</span>
						<Toggle
							checked={settings.clusterLabels}
							label="Cluster labels"
							onChange={(next) => changeSettings((cur) => ({ ...cur, clusterLabels: next }))}
						/>
					</div>
					{onToggleLinks && (
						<div className="flex items-center justify-between gap-2">
							<span className="text-[var(--chalk-soft)]">Show links</span>
							<Toggle checked={showLinks} label="Show links" onChange={onToggleLinks} />
						</div>
					)}
					{onResetView && (
						<button
							type="button"
							onClick={() => {
								onResetView();
								setOpen(false);
							}}
							className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 py-1.5 text-left text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
						>
							<span>Reset view</span>
							<span className="text-[var(--dust)]">Double-click sky</span>
						</button>
					)}
					<div className="border-t border-[var(--line)] pt-2">
						<button
							type="button"
							onClick={() => {
								setOpen(false);
								openSettings("graph");
							}}
							className="w-full cursor-pointer rounded-md px-1 py-1 text-left text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
						>
							More sky settings…
						</button>
					</div>
				</div>
			)}
		</div>
	);
}

/** Top-right Sky utility bar (`All ideas` + Sky display settings), hidden when empty. */
export function SkyUtilityChrome({
	isEmpty,
	settings,
	changeSettings,
	showLinks,
	onToggleLinks,
	onResetView,
	onOpenChains,
}: {
	isEmpty: boolean;
	settings: GraphRenderSettings;
	changeSettings: (update: (cur: GraphRenderSettings) => GraphRenderSettings) => void;
	showLinks?: boolean;
	onToggleLinks?: (next: boolean) => void;
	onResetView?: () => void;
	onOpenChains: () => void;
}) {
	if (isEmpty) return null;
	return (
		<div className="relative flex max-w-full items-center gap-0.5 rounded-xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_90%,transparent)] p-1 font-ui shadow-sm backdrop-blur-md">
			<div className="graph-chrome-fade-in shrink-0">
				<Hint label={VOICE.knowledge.indexTooltip} side="bottom">
					<button
						type="button"
						onPointerEnter={() => { void loadChainTableOverlay(); }}
						onFocus={() => { void loadChainTableOverlay(); }}
						onClick={onOpenChains}
						data-testid="open-chain-table"
						className="flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					>
						<SkyIdeasIcon className="size-4 text-[var(--ink)]" />
						{VOICE.knowledge.index}
					</button>
				</Hint>
			</div>
			{!isEmpty && (
				<>
					<span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--line)]" />
					<div className="graph-chrome-fade-in shrink-0">
						<GraphSettingsControl
							settings={settings}
							changeSettings={changeSettings}
							showLinks={showLinks}
							onToggleLinks={onToggleLinks}
							onResetView={onResetView}
						/>
					</div>
				</>
			)}
		</div>
	);
}

/** Combined top-chrome action bar (exported for SSR tests & alternate layouts). */
export function GraphChromeRow({
	isEmpty,
	query,
	onQuery,
	noMatch,
	matches,
	onPickMatch,
	onSearchFocus,
	importing,
	searchInputRef,
	onImportFiles,
	onOpenImport,
	settings,
	changeSettings,
	showLinks,
	onToggleLinks,
	onResetView,
	onOpenChains,
}: {
	isEmpty: boolean;
	query: string;
	onQuery: (v: string) => void;
	noMatch: boolean;
	matches?: { id: string; name: string; statement: string; origin?: SkyNodeOrigin; sourceLabel?: string | null }[];
	onPickMatch?: (id: string) => void;
	onSearchFocus?: () => void;
	importing: boolean;
	searchInputRef: React.RefObject<HTMLInputElement | null>;
	onImportFiles: (files: FileList | null) => void;
	onOpenImport?: () => void;
	settings: GraphRenderSettings;
	changeSettings: (update: (cur: GraphRenderSettings) => GraphRenderSettings) => void;
	showLinks?: boolean;
	onToggleLinks?: (next: boolean) => void;
	onResetView?: () => void;
	onOpenChains: () => void;
}) {
	const hasQuery = query.trim() !== "";
	return (
		<div className="relative flex max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_92%,transparent)] p-1 font-ui shadow-sm backdrop-blur-md">
			{!isEmpty && (
				<div className="graph-chrome-fade-in relative min-w-0 w-44 sm:w-56">
					<Hint label={VOICE.knowledge.searchPlaceholder} action="find" side="bottom">
						<div className="relative flex items-center">
							<SearchIcon className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-[var(--dust)]" />
							<input
								ref={searchInputRef}
								value={query}
								onFocus={() => onSearchFocus?.()}
								onChange={(e) => onQuery(e.target.value)}
								placeholder={VOICE.knowledge.searchPlaceholder}
								aria-label={VOICE.knowledge.searchPlaceholder}
								spellCheck={false}
								className={`h-7 w-full rounded-lg bg-transparent pl-7 ${hasQuery ? "pr-7" : "pr-2"} text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:bg-[color-mix(in_oklab,var(--chalk)_4%,transparent)]`}
							/>
							{hasQuery && (
								<button
									type="button"
									aria-label="Clear search"
									onClick={() => onQuery("")}
									className="absolute right-1 flex size-6 cursor-pointer items-center justify-center rounded text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
								>
									<XIcon className="size-3" />
								</button>
							)}
						</div>
					</Hint>
					{(noMatch || (hasQuery && matches && matches.length > 0)) && (
						<div className="absolute left-0 top-full z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 shadow-xl backdrop-blur-md">
							{noMatch ? (
								<p className="px-2 py-1.5 text-xs text-[var(--dust)]">{VOICE.knowledge.indexNoMatch}</p>
							) : (
								<div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
									{matches!.slice(0, 8).map((m) => (
										<button
											key={m.id}
											type="button"
											onClick={() => onPickMatch?.(m.id)}
											className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
										>
											<span
												aria-hidden="true"
												className={`size-2 shrink-0 rounded-full ${
													m.origin === "notes"
														? "border-[1.5px] border-[var(--dust)]"
														: "bg-[var(--ink)]"
												}`}
											/>
											<span className="min-w-0 flex-1 truncate"><ClassroomText variant="inline">{m.name}</ClassroomText></span>
											{m.sourceLabel && (
												<span className="max-w-28 shrink-0 truncate text-xs text-[var(--dust)]">
													{m.sourceLabel}
												</span>
											)}
										</button>
									))}
								</div>
							)}
						</div>
					)}
				</div>
			)}

			{!isEmpty && <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--line)]" />}

			<div className="graph-chrome-fade-in shrink-0">
				<Hint label={VOICE.knowledge.indexTooltip} side="bottom">
					<button
						type="button"
						onPointerEnter={() => { void loadChainTableOverlay(); }}
						onFocus={() => { void loadChainTableOverlay(); }}
						onClick={onOpenChains}
						data-testid="open-chain-table"
						className="flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					>
						<SkyIdeasIcon className="size-4 text-[var(--ink)]" />
						{VOICE.knowledge.index}
					</button>
				</Hint>
			</div>

			<span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--line)]" />

			{onOpenImport ? (
				<div className="shrink-0">
					<Hint label="Add notes into your Sky" side="bottom">
						<button
							type="button"
							onClick={onOpenImport}
							data-testid="import-notes"
							className={`flex h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)] ${
								importing ? "bg-[var(--ink-wash)] text-[var(--ink)]" : "text-[var(--chalk-soft)]"
							}`}
						>
							<FileUpIcon className="size-3.5 text-[var(--dust)]" />
							<StableLabel active={importing ? "importing" : "idle"} labels={{ idle: VOICE.knowledge.importNotes, importing: "Importing…" }} />
						</button>
					</Hint>
				</div>
			) : (
				<NotesImportControl importing={importing} onImportFiles={onImportFiles} />
			)}

			{!isEmpty && (
				<>
					<span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--line)]" />
					<div className="graph-chrome-fade-in shrink-0">
						<GraphSettingsControl
							settings={settings}
							changeSettings={changeSettings}
							showLinks={showLinks}
							onToggleLinks={onToggleLinks}
							onResetView={onResetView}
						/>
					</div>
				</>
			)}
		</div>
	);
}

/** Empty Sky placeholder shown once `/api/graph` confirms zero ideas exist. */
export function SkyEmptyState({ onOpenImport }: { onOpenImport?: () => void }) {
	return (
		<div className="relative flex h-full w-full items-center justify-center overflow-hidden px-4 pb-24">
			<svg
				aria-hidden="true"
				viewBox="0 0 640 360"
				className="pointer-events-none absolute max-w-[680px] w-full opacity-55"
				fill="none"
			>
				<g stroke="var(--line-strong)" strokeWidth="1" strokeDasharray="3 5" opacity="0.5">
					<path d="M124 128 L224 96 L312 146 L422 104 L518 158" />
					<path d="M224 96 L278 214 L388 232 L422 104" />
					<path d="M124 128 L178 228 L278 214" />
				</g>
				{[
					[124, 128, 3.5, false],
					[224, 96, 4.5, true],
					[312, 146, 3.5, false],
					[422, 104, 5, true],
					[518, 158, 3.5, false],
					[178, 228, 3, false],
					[278, 214, 4, true],
					[388, 232, 3.5, false],
				].map(([cx, cy, r, accent], i) => (
					<g key={i}>
						{accent && <circle cx={cx as number} cy={cy as number} r={(r as number) * 2.8} fill="var(--ink)" opacity="0.1" />}
						<circle
							cx={cx as number}
							cy={cy as number}
							r={r as number}
							fill={accent ? "var(--ink)" : "var(--board)"}
							stroke={accent ? "var(--ink)" : "var(--dust)"}
							strokeWidth="1.4"
							opacity={accent ? "0.75" : "0.55"}
						/>
					</g>
				))}
			</svg>
			<div className="relative z-10 flex max-w-md flex-col items-center gap-3.5 rounded-2xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_92%,transparent)] px-7 py-6 text-center shadow-sm backdrop-blur-sm">
				<span className="flex size-10 items-center justify-center rounded-full bg-[var(--ink-wash)] text-[var(--ink)]">
					<svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
						<circle cx="6" cy="17" r="2" />
						<circle cx="12" cy="7" r="2.2" fill="currentColor" fillOpacity="0.22" />
						<circle cx="18.5" cy="14" r="1.8" />
						<path d="M7.5 15.5 L10.7 9" />
						<path d="M13.6 8.6 L17.1 12.6" />
					</svg>
				</span>
				<div className="lh-chrome-title text-xl font-medium text-[var(--chalk)]">{VOICE.knowledge.emptyTitle}</div>
				<p className="max-w-sm font-ui text-sm leading-relaxed text-[var(--chalk-soft)]">
					{VOICE.knowledge.emptyBody}
				</p>
				<p className="max-w-xs font-ui text-xs leading-relaxed text-[var(--dust)]">
					Every lesson charts new stars automatically, or bring your own Markdown and PDF notes right now.
				</p>
				<div className="mt-1.5 flex flex-wrap items-center justify-center gap-2.5">
					<Link
						href="/"
						data-testid="sky-empty-start-lesson"
						className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--ink)] px-5 py-2.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
					>
						Start a lesson
					</Link>
					{onOpenImport && (
						<button
							type="button"
							data-testid="sky-empty-import"
							onClick={onOpenImport}
							className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--board)] px-4 py-2.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--ink)]"
						>
							<FileUpIcon className="size-3.5" />
							{VOICE.knowledge.importNotes}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

/**
 * Quiet spatial HUD for Your Sky (`#14`, `SK2`):
 * - Bottom-right: unified `[ − | % | + ]` zoom capsule positioned above the right shoulder
 *   of `SkyCommandBar` below `2xl` and beside it on `2xl+`, guaranteeing 0px overlap.
 */
export function SkySpatialControls({
	zoomPercent,
	lifted = false,
	onZoomOut,
	onZoomFit,
	onZoomIn,
}: {
	zoomPercent: number;
	/** Lifts the zoom capsule above the bottom-dock arrival/spotlight banner below `2xl` so they never overlap. */
	lifted?: boolean;
	onZoomOut: () => void;
	onZoomFit: () => void;
	onZoomIn: () => void;
}) {
	return (
		<div
			role="group"
			aria-label="Zoom controls"
			data-testid="sky-zoom-controls"
			className={cn(
				"lh-no-drag pointer-events-auto absolute right-4 z-10 inline-flex items-center overflow-hidden rounded-md border border-[var(--line)] bg-[var(--board-raised)]/92 shadow-sm backdrop-blur-sm transition-[bottom] duration-150 2xl:right-5 2xl:bottom-5",
				lifted ? "bottom-[12rem]" : "bottom-[8.5rem]",
			)}
		>
				<Hint label="Zoom out" binding="-" side="top">
					<button
						type="button"
						aria-label="Zoom out"
						data-testid="sky-zoom-out"
						onClick={onZoomOut}
						className="flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
					>
						<MinusIcon aria-hidden="true" className="size-3.5" />
					</button>
				</Hint>
				<Hint label="Fit sky to view (drag to pan, scroll to zoom)" binding="0" side="top">
					<button
						type="button"
						aria-label="Fit sky to view"
						data-testid="sky-zoom-fit"
						onClick={onZoomFit}
						className="flex h-7 [@media(pointer:coarse)]:h-11 min-w-[3.5rem] cursor-pointer items-center justify-center border-x border-[var(--line)]/70 px-2 font-ui text-xs font-medium tabular-nums text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]"
					>
						{zoomPercent}%
					</button>
				</Hint>
				<Hint label="Zoom in" binding="+" side="top">
					<button
						type="button"
						aria-label="Zoom in"
						data-testid="sky-zoom-in"
						onClick={onZoomIn}
						className="flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
					>
						<PlusIcon aria-hidden="true" className="size-3.5" />
					</button>
			</Hint>
		</div>
	);
}
