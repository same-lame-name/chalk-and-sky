"use client";

import { useCallback, useRef, useState } from "react";
import {
	LayoutGridIcon,
	ListIcon,
	MessageSquareIcon,
	MoreHorizontalIcon,
	PencilIcon,
	Trash2Icon,
} from "lucide-react";
import { BOARD_TITLE, BoardTitleBlock } from "@/components/board/board-header";
import { ClassroomText } from "@/components/classroom-text";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import { CurriculaPathIcon } from "@/components/room-rail";
import { SessionControlsPopover, SideWorkPill } from "@/components/session-controls-popover";
import { VOICE } from "@/components/teacher-voice";
import { TopBar } from "@/components/top-bar";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	formatCurriculumProgressCount,
	type ChatSettings,
	type CurriculaViewMode,
	type CurriculumRecord,
	type CurriculumSourceAttachment,
	type ModelsSettings,
	type SessionPricing,
	type TurnUsage,
	type cliContextWindowOf,
} from "@/src/core";
import { CurriculumMaterialsPopover } from "./curriculum-materials-popover";

export type ActiveStudioView = "path" | "discuss";

export interface CurriculumTopBarProps {
	curriculum: CurriculumRecord;
	completedCount: number;
	totalUnits: number;
	exploredOnlyCount?: number;
	nextUpcomingRevisitLabel: string | null;
	activeView: ActiveStudioView;
	pathView: CurriculaViewMode;
	isNarrow: boolean;
	sources: readonly CurriculumSourceAttachment[];
	turns: readonly TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	initialModels?: ModelsSettings;
	initialChatSettings?: ChatSettings;
	onSelectView: (view: ActiveStudioView) => void;
	onChangePathView: (next: CurriculaViewMode) => void;
	onCommitRename: (nextTitle: string) => void;
	onRequestDelete: () => void;
	onRefreshSnapshot: () => void;
}

/**
 * Shared `[Folio | Syllabus]` segmented toggle used in both Active Curriculum TopBar
 * and Draft `View full map` TopBar (Locked Decision `Q3 -> Option A`).
 */
export function CurriculumLayoutSwitch({
	pathView,
	onChangePathView,
	compactBelowXl = true,
}: {
	pathView: CurriculaViewMode;
	onChangePathView: (next: CurriculaViewMode) => void;
	compactBelowXl?: boolean;
}) {
	return (
		<div
			role="radiogroup"
			aria-label="Path layout"
			data-testid="curriculum-layout-switch"
			className="lh-no-drag hidden h-8 items-center rounded-md border border-[var(--line)] bg-[var(--board-deep)]/65 p-0.5 font-ui text-xs md:inline-flex"
		>
			<Hint label="Folio map" side="bottom">
				<button
					type="button"
					role="radio"
					aria-checked={pathView === "atlas"}
					aria-label="Folio"
					data-testid="curriculum-layout-folio"
					onClick={() => onChangePathView("atlas")}
					className={cn(
						"inline-flex h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors",
						pathView === "atlas"
							? "bg-[var(--board-raised)] text-[var(--chalk)] shadow-2xs"
							: "text-[var(--dust)] hover:text-[var(--chalk)]",
					)}
				>
					<LayoutGridIcon aria-hidden="true" className="size-3.5 shrink-0" />
					<span className={cn(compactBelowXl && "hidden xl:inline")}>Folio</span>
				</button>
			</Hint>
			<Hint label="Syllabus list" side="bottom">
				<button
					type="button"
					role="radio"
					aria-checked={pathView === "list"}
					aria-label="Syllabus"
					data-testid="curriculum-layout-syllabus"
					onClick={() => onChangePathView("list")}
					className={cn(
						"inline-flex h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors",
						pathView === "list"
							? "bg-[var(--board-raised)] text-[var(--chalk)] shadow-2xs"
							: "text-[var(--dust)] hover:text-[var(--chalk)]",
					)}
				>
					<ListIcon aria-hidden="true" className="size-3.5 shrink-0" />
					<span className={cn(compactBelowXl && "hidden xl:inline")}>Syllabus</span>
				</button>
			</Hint>
		</div>
	);
}

/**
 * Active / Completed Curriculum `<TopBar board>`:
 * - Drops redundant `"Curriculum · "` prefix at all desktop widths (`R5`).
 * - Flex-collapsible controls guarantee `0.00px` right-edge clipping at `200%` zoom (`720x450`).
 * - Hosts `[Path | Discuss]`, in-room `[Folio | Syllabus]`, `Materials · N`, `⋯` Rename/Delete,
 *   and live-telemetry `<SessionControlsPopover slot="curricula" />`.
 */
export function CurriculumTopBar({
	curriculum,
	completedCount,
	totalUnits,
	exploredOnlyCount = 0,
	nextUpcomingRevisitLabel,
	activeView,
	pathView,
	isNarrow,
	sources,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	initialModels,
	initialChatSettings,
	onSelectView,
	onChangePathView,
	onCommitRename,
	onRequestDelete,
	onRefreshSnapshot,
}: CurriculumTopBarProps) {
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState(curriculum.title);
	const [lockedTitleWidthPx, setLockedTitleWidthPx] = useState<number | null>(null);
	const titleButtonRef = useRef<HTMLButtonElement | null>(null);
	const titleInputRef = useRef<HTMLInputElement | null>(null);

	const [menuOpen, setMenuOpen] = useState(false);
	const menuAnchorRef = useRef<HTMLButtonElement | null>(null);

	const startInlineRename = useCallback(() => {
		const w = titleButtonRef.current?.getBoundingClientRect().width;
		setLockedTitleWidthPx(w ? Math.max(140, Math.round(w)) : null);
		setTitleDraft(curriculum.title);
		setRenaming(true);
		requestAnimationFrame(() => {
			titleInputRef.current?.focus();
			titleInputRef.current?.select();
		});
	}, [curriculum.title]);

	const finishInlineRename = useCallback(
		(save: boolean) => {
			setRenaming(false);
			setLockedTitleWidthPx(null);
			if (save) onCommitRename(titleDraft);
		},
		[onCommitRename, titleDraft],
	);

	// R5: drop redundant "Curriculum · " prefix at ALL desktop widths (`Obs. #3`).
	const basePhaseText =
		curriculum.status === "completed"
			? VOICE.curricula.completeSubtitle
			: formatCurriculumProgressCount(completedCount, totalUnits, exploredOnlyCount);
	const phaseText = nextUpcomingRevisitLabel
		? `${basePhaseText} · ${nextUpcomingRevisitLabel}`
		: basePhaseText;

	return (
		<div className="shrink-0 border-b border-[var(--line)]/60">
			<TopBar board drag={!renaming}>
				<BoardTitleBlock
					title={
						renaming ? (
							<input
								ref={titleInputRef}
								value={titleDraft}
								spellCheck={false}
								aria-label="Rename curriculum"
								data-testid="curriculum-title-input"
								style={lockedTitleWidthPx ? { width: `${lockedTitleWidthPx}px` } : undefined}
								onChange={(e) => setTitleDraft(e.target.value)}
								onBlur={() => finishInlineRename(true)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										finishInlineRename(true);
									} else if (e.key === "Escape") {
										e.preventDefault();
										e.stopPropagation();
										finishInlineRename(false);
									}
								}}
								className={cn(
									BOARD_TITLE,
									"lh-no-drag max-w-full border-0 border-b border-[var(--line-strong)] bg-transparent px-0 outline-none",
								)}
							/>
						) : (
							<Hint label="Rename curriculum" action="rename-session" side="bottom">
								<button
									ref={titleButtonRef}
									type="button"
									data-testid="curriculum-title-button"
									onClick={startInlineRename}
									onKeyDown={(e) => {
										if (e.key === "F2") {
											e.preventDefault();
											startInlineRename();
										}
									}}
									className={cn(
										BOARD_TITLE,
										"lh-no-drag max-w-full cursor-text truncate text-left transition-opacity hover:opacity-85",
									)}
								>
									<ClassroomText variant="inline">{curriculum.title}</ClassroomText>
								</button>
							</Hint>
						)
					}
					phase={phaseText}
				/>

				<div className="lh-no-drag ml-auto flex shrink-0 items-center gap-1.5 pt-0.5 lg:gap-2">
					<SideWorkPill />

					{/* In-room [Folio | Syllabus] segmented toggle placed to the left of the permanent
					    [Path | Discuss] control so switching to Discuss never shifts [Path | Discuss]. */}
					{activeView === "path" && !isNarrow && (
						<CurriculumLayoutSwitch pathView={pathView} onChangePathView={onChangePathView} />
					)}

					{/* Quiet hairline [Path | Discuss] segmented toggle (bolted right beside Materials) */}
					<div
						role="tablist"
						aria-label="Curriculum view"
						data-testid="curriculum-view-switch"
						className="lh-no-drag inline-flex h-8 items-center rounded-md border border-[var(--line)] bg-[var(--board-deep)]/65 p-0.5 font-ui text-xs"
					>
						<Hint label={VOICE.curricula.pathTab} side="bottom">
							<button
								type="button"
								role="tab"
								aria-selected={activeView === "path"}
								aria-label={VOICE.curricula.pathTab}
								data-testid="curriculum-tab-path"
								onClick={() => onSelectView("path")}
								className={cn(
									"inline-flex h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors lg:px-3",
									activeView === "path"
										? "bg-[var(--ink-wash)] text-[var(--ink)]"
										: "text-[var(--dust)] hover:text-[var(--chalk)]",
								)}
							>
								<CurriculaPathIcon className="size-3.5 shrink-0" />
								<span className="hidden lg:inline">{VOICE.curricula.pathTab}</span>
							</button>
						</Hint>
						<Hint label={VOICE.curricula.discussTab} side="bottom">
							<button
								type="button"
								role="tab"
								aria-selected={activeView === "discuss"}
								aria-label={VOICE.curricula.discussTab}
								data-testid="curriculum-tab-discuss"
								onClick={() => onSelectView("discuss")}
								className={cn(
									"inline-flex h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors lg:px-3",
									activeView === "discuss"
										? "bg-[var(--ink-wash)] text-[var(--ink)]"
										: "text-[var(--dust)] hover:text-[var(--chalk)]",
								)}
							>
								<MessageSquareIcon aria-hidden="true" className="size-3.5 shrink-0" />
								<span className="hidden lg:inline">{VOICE.curricula.discussTab}</span>
							</button>
						</Hint>
					</div>

					<CurriculumMaterialsPopover
						curriculumId={curriculum.id}
						sources={sources}
						compactBelowLg
						onChanged={onRefreshSnapshot}
					/>

					<SessionControlsPopover
						chatId={curriculum.architectChatId}
						slot="curricula"
						kind="curriculum-architect"
						turns={turns}
						contextTokens={contextTokens}
						cliContextWindow={cliContextWindow}
						pricing={pricing}
						initialModels={initialModels}
						initialChatSettings={initialChatSettings ? { settings: initialChatSettings } : undefined}
					/>

					<Hint label="Curriculum actions" side="bottom">
						<button
							ref={menuAnchorRef}
							type="button"
							aria-label="Curriculum actions"
							aria-expanded={menuOpen}
							data-testid="curriculum-more-menu"
							onClick={() => setMenuOpen((v) => !v)}
							className="lh-no-drag inline-flex size-8 [@media(pointer:coarse)]:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
						>
							<MoreHorizontalIcon aria-hidden="true" className="size-4" />
						</button>
					</Hint>

					{menuOpen && (
						<MenuShell
							anchorRef={menuAnchorRef}
							align="right"
							preferredSide="down"
							testid="curriculum-overflow-menu"
							onClose={() => {
								setMenuOpen(false);
								return "closed";
							}}
							role="menu"
							menuClass="w-52 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
						>
							{activeView === "path" && (
								<>
									<ContextMenuItem
										icon={pathView === "atlas" ? <ListIcon className="size-3.5" /> : <LayoutGridIcon className="size-3.5" />}
										label={pathView === "atlas" ? "View as Syllabus" : "View as Folio"}
										testId="curriculum-menu-toggle-layout"
										onClick={() => {
											setMenuOpen(false);
											onChangePathView(pathView === "atlas" ? "list" : "atlas");
										}}
									/>
									<ContextMenuSeparator />
								</>
							)}
							<ContextMenuItem
								icon={<PencilIcon className="size-3.5" />}
								label="Rename curriculum"
								testId="curriculum-menu-rename"
								onClick={() => {
									setMenuOpen(false);
									startInlineRename();
								}}
							/>
							<ContextMenuSeparator />
							<ContextMenuItem
								icon={<Trash2Icon className="size-3.5" />}
								label="Delete curriculum…"
								tone="destructive"
								testId="curriculum-menu-delete"
								onClick={() => {
									setMenuOpen(false);
									onRequestDelete();
								}}
							/>
						</MenuShell>
					)}
				</div>
			</TopBar>
		</div>
	);
}
