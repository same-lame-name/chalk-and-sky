"use client";

import type { RefObject } from "react";
import { RotateCwIcon, Settings2Icon, WifiOffIcon } from "lucide-react";
import { BOARD_DOCK, BOARD_DOCK_FLOOR } from "@/components/board/layout";
import { BrailleSpinner } from "@/components/braille-spinner";
import { COMPOSER_SHELL, SkyComposer } from "@/components/composer";
import {
	DictationMicButton,
	DictationStatusPill,
	dictationFieldState,
	dictationSurfaceClass,
	type useDictation,
} from "@/components/dictation";
import { ClassroomText } from "@/components/classroom-text";
import { KnowledgeConstellationIcon } from "@/components/room-rail";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host";
import { SkyImportPanel } from "./sky-import-panel";
import type { useSkyNotesImport } from "./use-sky-notes-import";
import { VOICE } from "@/components/teacher-voice";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import type { SkyNodeOrigin } from "@/src/core";

export interface SkySearchMatch {
	id: string;
	name: string;
	statement: string;
	origin: SkyNodeOrigin;
	sourceLabel: string | null;
	matchKind?: "lexical" | "semantic" | "hybrid";
}

export interface SkyCommandBarProps {
	isEmpty: boolean;
	isTrulyEmpty: boolean;
	hasSnapshot: boolean;
	query: string;
	onQueryChange: (next: string) => void;
	sourceFilter: "all" | "lesson" | "notes";
	onSourceFilterChange: (next: "all" | "lesson" | "notes") => void;
	hasFolderFilter: boolean;
	visibleCount: number;
	searchMenuOpen: boolean;
	onSearchMenuOpenChange: (open: boolean) => void;
	searchMatches: readonly SkySearchMatch[];
	searchLoading?: boolean;
	searchSemanticUsed?: boolean;
	searchDegraded?: boolean;
	onRetrySemanticSearch?: () => void;
	onPickSearchMatch: (id: string) => void;
	searchInputRef: RefObject<HTMLDivElement | null>;
	dictation: ReturnType<typeof useDictation>;
	lessonCount: number;
	notesOnlyCount: number;
	arrivalBanner: { count: number; isRecent: boolean } | null;
	onReframeArrivalBanner?: () => void;
	onDismissArrivalBanner: () => void;
	skyImport: ReturnType<typeof useSkyNotesImport>;
	onShowAddedInSky: (ids: readonly string[]) => void;
}

/** Bottom floating Sky search, dictation, provenance-filter, and notes-import bar. */
export function SkyCommandBar({
	isEmpty,
	isTrulyEmpty,
	hasSnapshot,
	query,
	onQueryChange,
	sourceFilter,
	onSourceFilterChange,
	hasFolderFilter,
	visibleCount,
	searchMenuOpen,
	onSearchMenuOpenChange,
	searchMatches,
	searchLoading = false,
	searchSemanticUsed = false,
	searchDegraded = false,
	onRetrySemanticSearch,
	onPickSearchMatch,
	searchInputRef,
	dictation,
	lessonCount,
	notesOnlyCount,
	arrivalBanner,
	onReframeArrivalBanner,
	onDismissArrivalBanner,
	skyImport,
	onShowAddedInSky,
}: SkyCommandBarProps) {
	const settingsDialog = useSettingsDialog();
	const trimmedQuery = query.trim();
	const hasQuery = trimmedQuery !== "";
	const hasSemanticQuery = trimmedQuery.length >= 2;
	const showSearching = !isEmpty && hasSnapshot && hasQuery && searchLoading && searchMatches.length === 0;
	const noMatch =
		!isEmpty &&
		hasSnapshot &&
		!searchLoading &&
		visibleCount === 0 &&
		(hasQuery || sourceFilter !== "all" || hasFolderFilter);
	const showMatches = !isEmpty && searchMenuOpen && hasQuery && searchMatches.length > 0;
	const showResultsCard = showSearching || noMatch || showMatches;

	return (
		<div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-20 pt-4", BOARD_DOCK_FLOOR)}>
			<div className={cn("pointer-events-auto", BOARD_DOCK)} data-testid="sky-command-bar">
				<div className="mb-2 flex flex-col gap-2 empty:hidden">
					{arrivalBanner && (
						<div
							data-testid="sky-arrival-banner"
							className="flex items-center justify-between gap-3 rounded-full border border-[var(--ink)]/40 bg-[color-mix(in_oklab,var(--board-raised)_96%,transparent)] px-4 py-1.5 font-ui text-xs text-[var(--chalk)] shadow-md backdrop-blur-md"
						>
							<span className="inline-flex min-w-0 items-center gap-2">
								<span className="size-2 shrink-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />
								<span className="truncate tabular-nums">
									{arrivalBanner.isRecent
										? `Showing ${arrivalBanner.count} newly charted ${arrivalBanner.count === 1 ? "star" : "stars"} from your conversation`
										: `Showing ${arrivalBanner.count} ${arrivalBanner.count === 1 ? "star" : "stars"} from this conversation`}
								</span>
							</span>
							<span className="flex shrink-0 items-center gap-3">
								{onReframeArrivalBanner && (
									<button
										type="button"
										data-testid="sky-arrival-reframe"
										onClick={onReframeArrivalBanner}
										className="inline-flex min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center font-medium text-[var(--chalk-soft)] transition-colors hover:text-[var(--chalk)] hover:underline underline-offset-4"
									>
										Reframe
									</button>
								)}
								<button
									type="button"
									data-testid="sky-arrival-dismiss"
									onClick={onDismissArrivalBanner}
									className="inline-flex min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center font-medium text-[var(--ink)] hover:underline underline-offset-4"
								>
									Dismiss
								</button>
							</span>
						</div>
					)}
					{showResultsCard && (
						<div className="w-full rounded-2xl border border-[var(--line)] bg-[color-mix(in_oklab,var(--board-raised)_96%,transparent)] p-1.5 shadow-xl backdrop-blur-md">
							{showSearching ? (
								<div
									role="status"
									data-testid="sky-search-loading"
									className="flex items-center gap-2 px-2.5 py-1.5 font-ui text-xs text-[var(--dust)]"
								>
									<BrailleSpinner decorative className="size-3 text-[var(--ink)]" />
									<span>Searching ideas…</span>
								</div>
							) : noMatch ? (
								<p data-testid="sky-search-no-match" className="px-2.5 py-1.5 font-ui text-xs text-[var(--dust)]">
									{VOICE.knowledge.indexNoMatch}
								</p>
							) : (
								<div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
									{searchMatches.slice(0, 8).map((m) => (
										<button
											key={m.id}
											type="button"
											onClick={() => onPickSearchMatch(m.id)}
											className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-left font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
										>
											<span
												aria-hidden="true"
												className={`size-2 shrink-0 rounded-full ${
													m.origin === "notes"
														? "border-[1.5px] border-[var(--dust)]"
														: "bg-[var(--ink)]"
												}`}
											/>
											<span className="min-w-0 flex-1 truncate text-[var(--chalk)]">
												<ClassroomText variant="inline">{m.name}</ClassroomText>
											</span>
											{m.matchKind === "semantic" && (
												<span
													data-testid="sky-match-semantic-badge"
													className="shrink-0 rounded-md bg-[color-mix(in_oklab,var(--ink)_12%,transparent)] px-1.5 py-0.5 font-ui text-[length:var(--lh-ui-micro)] font-medium text-[var(--ink)]"
												>
													by meaning
												</span>
											)}
											{m.sourceLabel && (
												<span className="max-w-36 shrink-0 truncate text-xs text-[var(--dust)]">
													<ClassroomText variant="inline">{m.sourceLabel}</ClassroomText>
												</span>
											)}
										</button>
									))}
								</div>
							)}
							{hasQuery && searchLoading && searchMatches.length > 0 ? (
								<div
									role="status"
									data-testid="sky-search-refining"
									className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--line)]/70 px-2.5 pt-1.5 pb-0.5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]"
								>
									<span className="inline-flex items-center gap-1.5">
										<BrailleSpinner decorative className="size-3 text-[var(--ink)]" />
										<span>Searching by meaning…</span>
									</span>
								</div>
							) : hasSemanticQuery && !searchLoading ? (
								searchDegraded ? (
									<div
										role="status"
										data-testid="sky-search-degraded-note"
										className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--line)]/70 px-2.5 pt-1.5 pb-0.5 font-ui text-xs text-[var(--dust)]"
									>
										<span className="inline-flex min-w-0 items-center gap-1.5">
											<WifiOffIcon aria-hidden="true" className="size-3 shrink-0" />
											<span className="truncate">Keyword only — meaning search didn&apos;t respond</span>
										</span>
										{onRetrySemanticSearch && (
											<button
												type="button"
												onClick={onRetrySemanticSearch}
												data-testid="sky-search-retry-semantic"
												className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--ink)] hover:underline"
											>
												<RotateCwIcon aria-hidden="true" className="size-2.5" />
												<span>Retry</span>
											</button>
										)}
									</div>
								) : searchSemanticUsed ? (
									<div
										role="status"
										data-testid="sky-search-mode-semantic"
										className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--line)]/70 px-2.5 pt-1.5 pb-0.5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]"
									>
										<span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
											<KnowledgeConstellationIcon className="size-3" />
											<span>Meaning + keyword search</span>
										</span>
									</div>
								) : (
									<div
										role="status"
										data-testid="sky-search-mode-keyword"
										className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--line)]/70 px-2.5 pt-1.5 pb-0.5 font-ui text-[length:var(--lh-ui-micro)] text-[var(--dust)]"
									>
										<span>Keyword search</span>
										<button
											type="button"
											data-testid="sky-search-enable-semantic"
											onClick={() => settingsDialog.open("embeddings")}
											className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--ink)] hover:underline"
										>
											<Settings2Icon aria-hidden="true" className="size-3" />
											<span>Search by meaning…</span>
										</button>
									</div>
								)
							) : null}
						</div>
					)}
					<div className="flex justify-end empty:hidden">
						<DictationStatusPill dictation={dictation} />
					</div>
				</div>
				<div
					data-attachment-composer=""
					data-dictation-state={dictationFieldState(dictation)}
					className={cn(COMPOSER_SHELL, dictationSurfaceClass(dictation))}
				>
					<SkyComposer
						value={query}
						onChange={(next) => {
							dictation.clearOutcome?.();
							onQueryChange(next);
						}}
						onJumpToTopMatch={() => {
							const top = searchMatches[0];
							if (top) onPickSearchMatch(top.id);
						}}
						canJump={!isEmpty && hasQuery && searchMatches.length > 0}
						inputRef={searchInputRef}
						onFocus={() => {
							if (hasQuery) onSearchMenuOpenChange(true);
						}}
						onEscape={
							dictation.active
								? dictation.cancel
								: searchMenuOpen
									? () => onSearchMenuOpenChange(false)
									: hasQuery
										? () => {
												onQueryChange("");
												searchInputRef.current?.blur();
											}
										: undefined
						}
						placeholder={isTrulyEmpty ? VOICE.placeholders.skyEmpty : VOICE.placeholders.skySearch}
						inputAriaLabel={VOICE.placeholders.skySearch}
						onStageFiles={(files) => skyImport.stageFiles(files)}
						dictationSlot={<DictationMicButton dictation={dictation} />}
						importTraySlot={
							<SkyImportPanel
								variant="tray"
								stagingOpen={skyImport.stagingOpen}
								stagedFiles={skyImport.stagedFiles}
								stagingNotices={skyImport.stagingNotices}
								selectedFolderId={skyImport.selectedFolderId}
								onSelectFolderId={skyImport.setSelectedFolderId}
								availableFolders={skyImport.availableFolders}
								queuedFiles={skyImport.queuedFiles}
								pendingDuplicates={skyImport.pendingDuplicates}
								groupedRuns={skyImport.groupedRuns}
								stoppingChatIds={skyImport.stoppingChatIds}
								delta={skyImport.delta}
								onStageFiles={skyImport.stageFiles}
								onRemoveStagedFile={skyImport.removeStagedFile}
								onConfirmImport={skyImport.confirmImport}
								onCloseStaging={skyImport.closeStaging}
								onCancelQueuedFile={skyImport.cancelQueuedFile}
								onReextractDuplicate={skyImport.reextractDuplicate}
								onSkipDuplicate={skyImport.skipDuplicate}
								onStopRun={(chatId) => {
									void skyImport.stopRun(chatId);
								}}
								onCreateNotebook={skyImport.createNotebook}
								onDismissDelta={skyImport.dismissDelta}
								onShowAddedInSky={onShowAddedInSky}
							/>
						}
						leadingSlot={
							!isEmpty ? (
								<Hint label={VOICE.knowledge.provenanceLegendHint} side="top">
									<div
										className="inline-flex max-w-full flex-nowrap items-center gap-0.5 rounded-full bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)] p-[3px]"
										role="group"
										aria-label="Filter sky ideas"
										data-testid="sky-provenance-legend"
									>
										{([
											{ id: "all", label: VOICE.knowledge.filterAll, count: lessonCount + notesOnlyCount, marker: null },
											{ id: "lesson", label: VOICE.knowledge.filterLessons, count: lessonCount, marker: "solid" },
											{ id: "notes", label: VOICE.knowledge.filterNotes, count: notesOnlyCount, marker: "ring" },
										] as const).map((item) => {
											const active = sourceFilter === item.id;
											return (
												<button
													key={item.id}
													type="button"
													aria-pressed={active}
													onClick={() => onSourceFilterChange(item.id)}
													className={
														"inline-flex h-[32px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 lg:px-3 font-ui text-sm font-medium transition-colors " +
														(active
															? "bg-[var(--board)] text-[var(--ink)] ring-1 ring-[var(--line-strong)] shadow-xs"
															: "text-[var(--dust)] hover:text-[var(--chalk)]")
													}
												>
													{item.marker === "solid" && <span aria-hidden="true" className="size-2 rounded-full bg-[var(--ink)]" />}
													{item.marker === "ring" && <span aria-hidden="true" className="size-2 rounded-full border-[1.5px]" style={{ borderColor: "var(--chalk-soft)" }} />}
													<span>{item.label}</span>
													<span className="font-ui text-xs tabular-nums">{item.count}</span>
												</button>
											);
										})}
									</div>
								</Hint>
							) : undefined
						}
					/>
				</div>
			</div>
		</div>
	);
}
