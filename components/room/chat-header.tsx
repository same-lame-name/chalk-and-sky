"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import { FlagIcon, MapIcon, MoreHorizontalIcon, PanelRightOpenIcon, PencilIcon, TargetIcon, Trash2Icon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { BOARD_TITLE, BoardTitleBlock } from "@/components/board/board-header";
import { ClassroomText } from "@/components/classroom-text";
import { MenuShell } from "@/components/menu-shell";
import { PhaseChip } from "@/components/phase-divider";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import { Hint } from "@/components/ui/hint";
import { TeacherMark } from "@/components/teacher-mark";
import { SessionControlsPopover, SideWorkPill } from "@/components/session-controls-popover";
import { SkySyncPill } from "@/components/sky-sync-pill";
import { PluginSessionTopBarActions } from "@/components/plugin-chrome";
import { SafeSvgIcon } from "@/components/platform/safe-svg-icon";
import { VOICE } from "@/components/teacher-voice";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import type { RegisteredPluginSidePanel } from "@/components/sidebar-registry";
import { cn } from "@/lib/utils";
import {
	isUnitCompletedStatus,
	type ChatSettings,
	type LhViewMessage,
	type ModelsSettings,
	type Phase3,
	type PluginActionContext,
	type SessionPricing,
	type TurnUsage,
	type UnitRoomSnapshot,
} from "@/src/core";
import { useChatRoom } from "@/components/room/chat-room-context";
import type { planCornerModel } from "@/components/board/plan-slot";

export interface ChatHeaderProps {
	messages: readonly LhViewMessage[];
	startedAt?: number;
	phases: readonly Phase3[];
	controller: InteractionLayersController | null;
	breadcrumb?: ReactNode;
	headerPhaseOverride?: ReactNode;
	headerSubtitleExtra?: ReactNode;
	headerRightExtra?: ReactNode;
	extraCompanionLabel?: string;
	/** Optional live `UnitRoomSnapshot` powering the compact Practice/Skip agenda pill (`A-8`). */
	unitRoom?: UnitRoomSnapshot | null;
	// Title & rename
	titleText: string;
	titleSettleSeq: number;
	titleBlooming: boolean;
	isNamingRoom: boolean;
	renaming: boolean;
	titleDraft: string;
	lockedTitleWidthPx?: number | null;
	titleButtonRef?: RefObject<HTMLButtonElement | null>;
	titleInputRef: RefObject<HTMLInputElement | null>;
	onTitleDraftChange: (value: string) => void;
	onStartRenaming: () => void;
	onCancelRenaming: () => void;
	onCommitRename: (next: string) => void | Promise<void>;
	// Companion + Map split pill
	hasAnyCompanion: boolean;
	hasSidePanelDocked: boolean;
	rightPluginPanels: readonly RegisteredPluginSidePanel[];
	planModel: ReturnType<typeof planCornerModel>;
	planOpen: boolean;
	companionOpen: boolean;
	onToggleCompanion: () => void;
	onTogglePlan: () => void;
	onPreloadPlan: () => void;
	// Plugin actions + SessionControlsPopover
	actionContext: () => Extract<PluginActionContext, { placement: "top-bar"; surface: "session" }> | undefined;
	captureActionContext: () => PluginActionContext | undefined;
	refreshPluginActions: RefObject<(() => void) | null>;
	turns: TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: { model: string; tokens: number } | null;
	pricing?: SessionPricing;
	coverageTick: number;
	initialModels?: ModelsSettings;
	initialChatSettings?: ChatSettings;
	initialChatSettingsSeeded: boolean;
	onModelChange: (model: string | undefined) => void;
	onRequestDelete?: () => void;
}

/**
 * Room Board Header (`TopBar`): room title + inline F2 rename, phase/mode chip,
 * background SideWorkPill, unified Companion + Map split pill / compact Practice
 * agenda pill (`A-8`), plugin actions, SkySyncPill, and SessionControlsPopover.
 */
export function ChatHeader({
	messages,
	startedAt,
	phases,
	controller,
	breadcrumb,
	headerPhaseOverride,
	headerSubtitleExtra,
	headerRightExtra,
	extraCompanionLabel,
	unitRoom = null,
	titleText,
	titleSettleSeq,
	titleBlooming,
	isNamingRoom,
	renaming,
	titleDraft,
	lockedTitleWidthPx = null,
	titleButtonRef,
	titleInputRef,
	onTitleDraftChange,
	onStartRenaming,
	onCancelRenaming,
	onCommitRename,
	hasAnyCompanion,
	hasSidePanelDocked,
	rightPluginPanels,
	planModel,
	planOpen,
	companionOpen,
	onToggleCompanion,
	onTogglePlan,
	onPreloadPlan,
	actionContext,
	captureActionContext,
	refreshPluginActions,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	coverageTick,
	initialModels,
	initialChatSettings,
	initialChatSettingsSeeded,
	onModelChange,
	onRequestDelete,
}: ChatHeaderProps) {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
	const {
		state: { chatId, kind, sessionModeSpec, practiceEnded },
	} = useChatRoom();
	const practiceProblemCount =
		kind === "practice"
			? messages.reduce(
					(n, m) => n + m.parts.filter((p) => p.type === "tool-problem" || Boolean(p.pluginProblem)).length,
					0,
				)
			: 0;

	const showPracticeAgendaPill = Boolean(
		!planModel &&
			unitRoom &&
			(unitRoom.role === "practice" || unitRoom.role === "skip_challenge"),
	);

	const practicePillMeta = (() => {
		if (!showPracticeAgendaPill || !unitRoom) return null;
		const k = unitRoom.demonstratedCount;
		const n = unitRoom.totalObjectives;
		const isSkip = unitRoom.role === "skip_challenge";
		const isRevisit = Boolean(unitRoom.revisitFlaggedReason) || unitRoom.revisitDueNow;
		const isSolid = isUnitCompletedStatus(unitRoom.unitStatus);
		const wideLabel = isSkip
			? n > 0
				? `${k}/${n} verified`
				: VOICE.practice.testedOut
			: isRevisit
				? "Revisit"
				: isSolid
					? n > 0
						? `${k}/${n} solid`
						: "Step solid"
					: unitRoom.unitStatus === "bypassed"
						? "Skipped"
						: n > 0
							? `${k}/${n} solid`
							: VOICE.curricula.agendaTitle;
		const compactLabel = n > 0 ? `${k}/${n}` : isRevisit ? "Revisit" : VOICE.curricula.agendaTitle;
		return { wideLabel, compactLabel, isSolid: isSolid && !isRevisit };
	})();

	const headerPhase =
		headerPhaseOverride !== undefined ? (
			headerPhaseOverride
		) : kind === "practice" ? (
			<span
				data-testid="phase-chip"
				data-phase="practice"
				aria-hidden="true"
				className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-xs font-medium text-[var(--dust)]"
			>
				<TargetIcon className="size-3" />
				<span>
					{practiceEnded
						? "Practice · Sitting complete"
						: practiceProblemCount > 0
							? `Practice · Problem ${practiceProblemCount}`
							: "Practice"}
				</span>
			</span>
		) : !sessionModeSpec.builtin ? (
			<span
				data-testid="phase-chip"
				data-phase={kind}
				aria-hidden="true"
				className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-xs font-medium text-[var(--dust)]"
			>
				{sessionModeSpec.icon ? (
					<SafeSvgIcon svg={sessionModeSpec.icon} className="size-3 [&>svg]:size-3" />
				) : (
					<FlagIcon className="size-3" />
				)}
				<span>{sessionModeSpec.label}</span>
			</span>
		) : (
			<span className="pointer-events-none inline-flex shrink-0 select-none items-center gap-1.5 text-xs font-medium text-[var(--dust)]">
				<span>Lesson</span>
				<span aria-hidden="true">·</span>
				<PhaseChip phase={phases.at(-1) ?? "probe"} />
			</span>
		);

	return (
		<TopBar
			board
			drag={!renaming}
			onMouseDown={(e) => {
				if (renaming && e.target !== titleInputRef.current) titleInputRef.current?.blur();
			}}
		>
			{renaming ? (
				<>
					<BoardTitleBlock
						startedAt={startedAt}
						phase={headerPhase}
						breadcrumb={breadcrumb}
						subtitleExtra={headerSubtitleExtra}
						title={
							<input
								ref={titleInputRef}
								value={titleDraft}
								onChange={(e) => onTitleDraftChange(e.target.value)}
								onKeyDown={(e) => {
									if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
									if (e.key === "Enter") void onCommitRename(titleDraft);
									else if (e.key === "Escape") {
										controller?.claimEscape(e);
										e.stopPropagation();
										onCancelRenaming();
									}
								}}
								onBlur={() => void onCommitRename(titleDraft)}
								spellCheck={false}
								data-plugin-chrome-title
								aria-label="Lesson title"
								title="Rename this lesson"
								style={
									lockedTitleWidthPx
										? { minWidth: `min(${lockedTitleWidthPx}px, calc(100% + 0.75rem))` }
										: undefined
								}
								className={`lh-no-drag -mx-1.5 block min-w-[8ch] max-w-[calc(100%+0.75rem)] shrink-0 rounded-md bg-transparent px-1.5 pb-1 ${BOARD_TITLE} caret-current outline-none [field-sizing:content]`}
							/>
						}
					/>
					<div className="hidden w-2 shrink-0 sm:block sm:w-4" aria-hidden="true" />
				</>
			) : (
				<>
					<BoardTitleBlock
						startedAt={startedAt}
						phase={headerPhase}
						breadcrumb={breadcrumb}
						subtitleExtra={headerSubtitleExtra}
						title={
							<Hint label="Rename lesson" action="rename-session" side="bottom">
								<button
									ref={titleButtonRef}
									type="button"
									onClick={onStartRenaming}
									data-plugin-chrome-title
									aria-busy={isNamingRoom || undefined}
									data-naming={isNamingRoom ? "true" : undefined}
									className={cn(
										`lh-no-drag block min-w-0 max-w-full shrink cursor-text rounded-md px-0 pb-1 text-left truncate ${BOARD_TITLE} transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_6%,transparent)]`,
										titleBlooming && "lh-title-bloom",
									)}
								>
									<span
										key={titleSettleSeq}
										className={cn(
											"block truncate",
											isNamingRoom && "lh-title-naming",
											titleSettleSeq > 0 && "lh-title-settle",
										)}
									>
										<ClassroomText variant="inline">{titleText}</ClassroomText>
									</span>
								</button>
							</Hint>
						}
					/>
					<div className="hidden w-2 shrink-0 sm:block sm:w-4" aria-hidden="true" />
				</>
			)}

			<div className="lh-no-drag flex shrink-0 items-center gap-2 pt-0.5">
				<SideWorkPill excludeProcesses={kind === "teach" || kind === "practice" ? ["extraction"] : undefined} />
				{hasAnyCompanion && (
					planModel ? (
						<div className="lh-no-drag flex min-h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 items-center overflow-hidden rounded-md border border-[var(--line)]">
							<Hint
								label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
								action="toggle-companion"
								side="bottom"
							>
								<button
									type="button"
									data-testid="companion-toggle"
									aria-expanded={companionOpen}
									aria-label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
									onClick={(e) => {
										blurAfterPointerClick(e);
										onToggleCompanion();
									}}
									className={cn(
										"flex h-full min-h-8 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-2 px-2.5 font-ui text-xs transition-colors max-sm:px-2 sm:max-w-[14rem]",
										companionOpen
											? "bg-[var(--ink-wash)] text-[var(--ink)]"
											: "text-[var(--dust)] hover:text-[var(--chalk)]",
									)}
								>
									<TeacherMark kind={planModel.complete ? "plan-visited" : "plan-current"} size="sm" />
									{planModel.complete ? (
										<span
											data-testid="header-plan-compact-count"
											className={cn("shrink-0 tabular-nums", companionOpen ? "xl:hidden" : "lg:hidden")}
										>
											{planModel.total}/{planModel.total}
										</span>
									) : planModel.current && planModel.currentIndex !== null ? (
										<span
											data-testid="header-plan-compact-count"
											className={cn("shrink-0 tabular-nums", companionOpen ? "xl:hidden" : "lg:hidden")}
										>
											{planModel.currentIndex}/{planModel.total}
										</span>
									) : null}
									<span className={cn("hidden min-w-0 items-center gap-1", companionOpen ? "xl:inline-flex" : "lg:inline-flex")}>
										{planModel.complete ? (
											<span className="truncate font-medium text-[var(--chalk)]">
												{VOICE.plan.completeTitle}
											</span>
										) : planModel.current && planModel.currentIndex !== null ? (
											<>
												<span className="shrink-0">{VOICE.plan.stepOf(planModel.currentIndex, planModel.total)} ·</span>
												<b className={cn("min-w-0 truncate font-semibold", companionOpen ? "text-[var(--ink)]" : "text-[var(--chalk)]")}>
													<ClassroomText variant="inline">{planModel.current.title}</ClassroomText>
												</b>
											</>
										) : (
											<span className="truncate">{VOICE.plan.title}</span>
										)}
									</span>
								</button>
							</Hint>
							<span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--line)]" />
							<Hint label={planOpen ? VOICE.plan.closeMapAria : VOICE.plan.openMapAria} side="bottom">
								<button
									type="button"
									data-testid="header-map-toggle"
									aria-pressed={planOpen}
									aria-label={planOpen ? VOICE.plan.closeMapAria : VOICE.plan.openMapAria}
									onPointerEnter={onPreloadPlan}
									onFocus={onPreloadPlan}
									onClick={(e) => {
										blurAfterPointerClick(e);
										onTogglePlan();
									}}
									className={cn(
										"flex h-full min-h-8 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 px-2.5 font-ui text-xs font-medium transition-colors",
										planOpen
											? "bg-[var(--ink-wash)] text-[var(--ink)]"
											: "text-[var(--chalk-soft)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)]",
									)}
								>
									<MapIcon aria-hidden="true" className="size-3.5 shrink-0" />
									<span className={cn("hidden", companionOpen ? "xl:inline" : "md:inline")}>{VOICE.plan.viewMap}</span>
								</button>
							</Hint>
						</div>
					) : practicePillMeta ? (
						<Hint
							label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
							action="toggle-companion"
							side="bottom"
						>
							<button
								type="button"
								data-testid="companion-toggle"
								aria-expanded={companionOpen}
								aria-label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
								onClick={(e) => {
									blurAfterPointerClick(e);
									onToggleCompanion();
								}}
								className={cn(
									"lh-no-drag flex min-h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 max-sm:px-2 font-ui text-xs transition-colors sm:max-w-[14rem]",
									companionOpen
										? "border-[color-mix(in_oklab,var(--ink)_40%,var(--line))] bg-[var(--ink-wash)] text-[var(--ink)]"
										: "border-[var(--line)] text-[var(--dust)] hover:border-[var(--line-strong)] hover:text-[var(--chalk)]",
								)}
							>
								{practicePillMeta.isSolid ? (
									<TeacherMark kind="tick" size="sm" />
								) : (
									<TargetIcon aria-hidden="true" className="size-3.5 shrink-0" />
								)}
								<span
									data-testid="header-practice-compact-count"
									className={cn("shrink-0 tabular-nums", companionOpen ? "xl:hidden" : "lg:hidden")}
								>
									{practicePillMeta.compactLabel}
								</span>
								<span
									className={cn(
										"hidden truncate tabular-nums",
										companionOpen ? "xl:inline" : "lg:inline",
										practicePillMeta.isSolid && !companionOpen && "font-medium text-[var(--chalk)]",
									)}
								>
									{practicePillMeta.wideLabel}
								</span>
							</button>
						</Hint>
					) : (
						<Hint
							label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
							action="toggle-companion"
							side="bottom"
						>
							<button
								type="button"
								data-testid="companion-toggle"
								aria-expanded={companionOpen}
								aria-label={companionOpen ? VOICE.sidebar.collapseRight : VOICE.sidebar.openCompanion}
								onClick={(e) => {
									blurAfterPointerClick(e);
									onToggleCompanion();
								}}
								className={cn(
									"lh-no-drag flex h-8 [@media(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 font-ui text-xs transition-colors max-sm:size-8 max-sm:justify-center max-sm:px-0 sm:max-w-[14rem]",
									companionOpen
										? "border-[color-mix(in_oklab,var(--ink)_40%,var(--line))] bg-[var(--ink-wash)] text-[var(--ink)]"
										: "border-[var(--line)] text-[var(--dust)] hover:border-[var(--line-strong)] hover:text-[var(--chalk)]",
								)}
							>
								<PanelRightOpenIcon aria-hidden="true" className="size-3.5 shrink-0" />
								<span className={cn("hidden truncate", companionOpen ? "xl:inline" : "lg:inline")}>
									{hasSidePanelDocked
										? "Side question"
										: extraCompanionLabel ?? rightPluginPanels[0]?.title ?? VOICE.sidebar.openCompanion}
								</span>
							</button>
						</Hint>
					)
				)}
				<PluginSessionTopBarActions readContext={actionContext} captureContext={captureActionContext} refreshRef={refreshPluginActions} />
				{headerRightExtra}
				<SkySyncPill chatId={chatId} kind={kind} refreshKey={coverageTick} hasMessages={turns.length > 0} />
				<SessionControlsPopover
					chatId={chatId}
					kind={kind}
					turns={turns}
					contextTokens={contextTokens}
					cliContextWindow={cliContextWindow}
					pricing={pricing}
					coverageTick={coverageTick}
					initialModels={initialModels}
					initialChatSettings={
						initialChatSettingsSeeded || initialChatSettings !== undefined
							? { settings: initialChatSettings }
							: undefined
					}
					onModelChange={onModelChange}
				/>
				{onRequestDelete && (
					<>
						<Hint label="Room actions" side="bottom">
							<button
								ref={menuAnchorRef}
								type="button"
								aria-label="Room actions"
								aria-expanded={menuOpen}
								data-testid="room-more-menu"
								onClick={(e) => {
									blurAfterPointerClick(e);
									setMenuOpen((v) => !v);
								}}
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
								testid="room-overflow-menu"
								onClose={() => {
									setMenuOpen(false);
									return "closed";
								}}
								role="menu"
								menuClass="w-52 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 font-ui text-xs text-[var(--chalk)] shadow-xl"
							>
								<ContextMenuItem
									icon={<PencilIcon className="size-3.5" />}
									label={kind === "practice" ? "Rename sitting" : "Rename lesson"}
									testId="room-menu-rename"
									onClick={() => {
										setMenuOpen(false);
										onStartRenaming();
									}}
								/>
								<ContextMenuSeparator />
								<ContextMenuItem
									icon={<Trash2Icon className="size-3.5" />}
									label={kind === "practice" ? "Delete sitting…" : "Delete lesson…"}
									tone="destructive"
									testId="room-menu-delete"
									onClick={() => {
										setMenuOpen(false);
										onRequestDelete();
									}}
								/>
							</MenuShell>
						)}
					</>
				)}
			</div>
		</TopBar>
	);
}
