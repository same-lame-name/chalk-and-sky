"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
	AlertCircleIcon,
	ArrowLeftIcon,
	ArrowRightIcon,
	BookOpenIcon,
	CheckCircle2Icon,
	TargetIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Conversation } from "@/components/ai-elements/conversation";
import { ClassroomText } from "@/components/classroom-text";
import type { CompanionPanelItem } from "@/components/companion-sidebar";
import { CurriculumContextCard } from "@/components/curricula/curriculum-context-card";
import { PracticeAgendaPanel } from "@/components/curricula/practice-agenda-panel";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { MaterialsPopover } from "@/components/platform/materials-popover";
import { useNavigationTitle } from "@/components/platform/navigation-history";
import { stashUnitDraftPrefill, takeUnitDraftPrefill } from "@/components/platform/start-curriculum";
import { resolveEndOfSittingAnchorIndex } from "@/components/practice-cards";
import { useServerEvent } from "@/components/server-events";
import { parseSessionSeed, type SittingSummaryRow } from "@/components/session-seed";
import { VOICE } from "@/components/teacher-voice";
import {
	deriveObjectiveVisualState,
	resolveUnitRoomLifecycle,
	type ChatCurriculumBreadcrumb,
	type CurriculumSourceAttachment,
	type UnitRoomSnapshot,
} from "@/src/core";
import { RoomLoaderBadge } from "@/components/room-loading-shell";
import { JobsContext } from "@/components/jobs-context";
import { SessionMermaidContext } from "@/components/session-mermaid-context";
import { DockOverlay, shouldStampGeometryMute } from "@/components/dock-overlay";
import { SessionFind } from "@/components/session-find";
import { SessionMessageNavigation } from "@/components/session-navigation";
import { CitationActionsContext } from "@/components/citation-chip";
import { SideThreadPopover } from "@/components/side-thread";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import { SetupDialog } from "@/components/setup-dialog";
import { ChatActionsContext } from "@/components/chat-actions-context";
import { cn } from "@/lib/utils";

import {
	escAbortTarget,
	initialPromptOwed,
	parseModelsRefusal,
	parseProviderKeyRefusal,
	PendingTurnIndicator,
	probeArrivalExpanded,
	retryFailedResponse,
	revealArrival,
	TranscriptElementReporter,
	TranscriptViewportBridge,
	type EscAbortTarget,
} from "@/components/room/chat-helpers";
import { ChatHeader } from "@/components/room/chat-header";
import { ChatCompanionPane, ChatSurfaceOverlays, preloadPlanPopup } from "@/components/room/chat-overlays";
import { ChatDockSection } from "@/components/room/chat-dock-section";
import { ChatTranscriptSection } from "@/components/room/chat-transcript-section";
import { ChatRoomProvider } from "@/components/room/chat-room-context";
import { useChatRoomModel, type ChatLiveTelemetry, type ChatProps } from "@/components/room/use-chat-room-model";

export {
	ChatActionsContext,
	DockOverlay,
	shouldStampGeometryMute,
	parseModelsRefusal,
	parseProviderKeyRefusal,
	retryFailedResponse,
	PendingTurnIndicator,
	initialPromptOwed,
	escAbortTarget,
	revealArrival,
	probeArrivalExpanded,
	type EscAbortTarget,
	type ChatLiveTelemetry,
	type ChatProps,
};

export interface EmbeddedChatProps extends Omit<ChatProps, "breadcrumb" | "initialCompanionOpen" | "initialCompanionWidthPx"> {
	/** Optional composable header rendered at the top of the embedded split pane. */
	header?: ReactNode;
	/** Optional extra container classes for the embedded pane wrapper. */
	className?: string;
}

/**
 * Shared internal classroom room body used by both explicit variants (`<Chat />`
 * and `<EmbeddedChat />`).
 */
function ChatRoomBody({
	chatId,
	initialPendingPermissions,
	initialSittingSummary,
	unitRoom = null,
	nextActionMode = "armed",
	launchingUnitAction = null,
	onLaunchUnitRole,
	model: m,
	containerClassName,
	header,
	companion,
	includeSessionListeners = true,
	allowSideThreadExpand = true,
	composerPlaceholder,
	emptyStateOverride,
	transcriptTopSlot,
	aboveComposerExtra,
	curtainLabel = "Opening the room…",
}: {
	chatId: string;
	initialPendingPermissions: ChatProps["initialPendingPermissions"];
	initialSittingSummary?: readonly SittingSummaryRow[];
	unitRoom?: UnitRoomSnapshot | null;
	nextActionMode?: "armed" | "click-only" | "disabled";
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
	model: ReturnType<typeof useChatRoomModel>;
	containerClassName: string;
	header?: ReactNode;
	companion?: ReactNode;
	includeSessionListeners?: boolean;
	allowSideThreadExpand?: boolean;
	composerPlaceholder?: string;
	emptyStateOverride?: { readonly title: string; readonly description: string };
	transcriptTopSlot?: ReactNode;
	aboveComposerExtra?: ReactNode;
	curtainLabel?: string;
}) {
	const getComposer = useCallback(() => m.composerInputRef.current, [m.composerInputRef]);
	const focusComposer = useCallback(() => {
		m.composerInputRef.current?.focus();
	}, [m.composerInputRef]);
	useNavigationTitle(includeSessionListeners ? m.roomTitle.titleText : null);

	const hasPendingCheck = !!m.dock.pending || !!m.dock.pendingPlugin || !!m.dock.unreadablePlugin;
	const endOfSittingActive =
		m.roomProviderState.kind === "practice" &&
		resolveEndOfSittingAnchorIndex(m.session.messages, m.dock.busy) !== null;
	const lessonClosureActive =
		m.roomProviderState.kind === "teach" &&
		!m.dock.busy &&
		!hasPendingCheck &&
		m.planComplete &&
		!unitRoom?.isPreResetChat;
	// Single-Authority Closure Law (`OD-4`): suppress dock return strips whenever
	// `EndOfSittingCard` or `LessonClosureCard` is rendered at transcript tail.
	const suppressAboveComposer = endOfSittingActive || lessonClosureActive;

	return (
		<ChatRoomProvider
			state={m.roomProviderState}
			actions={m.roomProviderActions}
			meta={m.roomProviderMeta}
		>
		<ChatActionsContext value={m.chatActionsValue}>
		<SessionMermaidContext value={m.sessionMermaidValue}>
		<JobsContext value={m.jobsAndUsage.jobs}>
		<CitationActionsContext value={m.citations.citationActions}>
		<div data-session-surface="" className={containerClassName}>
			<div className="relative flex min-w-0 flex-1 flex-col">
				{m.jobsAndUsage.roomCurtain !== "gone" && (
					<div
						data-testid="room-readiness-curtain"
						aria-hidden={m.jobsAndUsage.roomCurtain === "unfurling" || undefined}
						className={cn(
							"lh-room-curtain absolute inset-0 z-30 flex items-center justify-center bg-[var(--board)] text-[var(--dust)]",
							m.jobsAndUsage.roomCurtain === "unfurling" && "pointer-events-none opacity-0",
						)}
					>
						<RoomLoaderBadge label={curtainLabel} visible={m.jobsAndUsage.curtainBadgeVisible} />
					</div>
				)}

				{header}

				{includeSessionListeners ? (
					<SessionFind
						scopeRef={m.sessionFindScopeRef}
						scrollContextRef={m.scrollContextRef}
						chatId={chatId}
						hasMoreHistory={m.runtime.hasMoreHistory}
						onEnsureMessageLoaded={m.runtime.ensureEarlierHistoryLoaded}
					/>
				) : null}

				<div className="flex min-h-0 flex-1">
				<div ref={m.sessionFindScopeRef} className="relative flex min-h-0 min-w-0 flex-1">
				<Conversation className="h-full min-w-0 flex-1" initial="instant" contextRef={m.scrollContextRef}>
					{includeSessionListeners ? <SessionMessageNavigation /> : null}
					<TranscriptViewportBridge
						liveActive={m.dock.liveActive}
						holdingCurtain={m.jobsAndUsage.roomCurtain === "holding"}
						dockMeasured={m.jobsAndUsage.dockMeasured}
						dockReserve={m.jobsAndUsage.dockReserve}
					/>
					<TranscriptElementReporter onElement={m.citations.setTranscriptElement} />
					<ChatTranscriptSection
						phases={m.phases}
						messages={m.session.messages}
						nativeMessages={m.session.nativeMessages}
						turns={m.jobsAndUsage.turns}
						contextTokens={m.session.contextTokens}
						cliContextWindow={m.cliContextWindow}
						pricing={m.jobsAndUsage.pricing}
						selectedModel={m.selectedModel}
						jobs={m.jobsAndUsage.jobs}
						sealedToolCallIds={m.sealedToolCallIds}
						hasMoreHistory={m.runtime.hasMoreHistory}
						oldestSeq={m.runtime.oldestSeq}
						totalMessageEstimate={m.totalMessageEstimate}
						loadingEarlier={m.runtime.loadingEarlier}
						onLoadEarlier={(limit) => void m.runtime.loadEarlierMessages(limit)}
						viewingEarlierPassage={m.runtime.viewingEarlierPassage}
						onJumpToLatest={() => void m.runtime.jumpToLatest()}
						liveActive={m.dock.liveActive}
						hasPending={hasPendingCheck}
						activeProblemToolCallId={m.dock.activeProblem?.toolCallId ?? null}
						sourceTextParts={m.sourceTextParts}
						sideEntries={m.citations.sideEntries}
						sideThreads={m.citations.sideThread.threads}
						pastExchangeKeys={m.dock.pastExchangeKeys}
						initialSettledKeys={m.dock.initialSettledKeys}
						pluginActivities={m.dock.pluginActivities}
						malformedQuestions={m.dock.malformedQuestions}
						assistantIndexByMsgIdx={m.assistantIndexByMsgIdx}
						practiceAgainHref={m.practiceAgainHref}
						initialSittingSummary={initialSittingSummary}
						unitRoom={unitRoom}
						planComplete={m.planComplete}
						planTotal={m.planModel?.total ?? 0}
						launchingUnitAction={launchingUnitAction}
						onLaunchUnitRole={onLaunchUnitRole}
						onFocusComposer={focusComposer}
						turnStartedAt={m.dock.turnStartedAt}
						lastFrameAtRef={m.dock.lastFrameAtRef}
						status={m.session.status}
						turnInFlight={m.turnInFlight}
						evaluating={m.session.evaluating}
						pendingSubmissionPreview={m.session.pendingSubmissionPreview}
						nativeActivities={m.dock.nativeActivities}
						waitingPermission={m.dock.waitingPermission}
						onRetryMalformed={m.retryMalformedQuestion}
						onOpenSideEntry={m.citations.openSideEntryFromTranscript}
						openingError={m.submissions.openingError}
						error={m.session.error}
						retryable={m.retryable}
						onRetryFailedTurn={m.retryFailedTurn}
						switchedErrorModelId={m.switchedErrorModelId}
						onDismissError={m.session.clearError}
						errorDetailsOpen={m.errorDetailsOpen}
						onToggleErrorDetails={() => m.setErrorDetailsOpen((v) => !v)}
						dockReserve={m.jobsAndUsage.dockReserve}
						emptyStateOverride={emptyStateOverride}
						transcriptTopSlot={transcriptTopSlot}
					/>

					<ChatDockSection
						surfaceTarget={m.surfaceTarget}
						pluginManager={m.pluginManager}
						inputViewReader={m.inputViewReader}
						submissions={m.submissions}
						liveActive={m.dock.liveActive}
						stoppingEvaluation={m.runtime.stoppingEvaluation}
						dockHoldingRelease={m.dock.dockHoldingRelease}
						reconciliation={m.session.reconciliation}
						onReconcile={m.session.reconcile}
						pending={m.dock.pending}
						pendingPlugin={m.dock.pendingPlugin}
						unreadablePlugin={m.dock.unreadablePlugin}
						pluginOwnsDock={m.dock.pluginOwnsDock}
						pluginMicAvailable={m.dock.pluginMicAvailable}
						onPluginMicAvailable={m.dock.setPluginMicAvailable}
						pluginQuestionAvailability={m.session.pluginQuestionAvailability}
						pluginQuestionDraft={m.session.pluginQuestionDraft}
						onDismissPluginQuestion={m.session.dismissPluginQuestion}
						activeProblem={m.dock.activeProblem}
						activeProblemOccurrence={m.dock.activeProblemOccurrence}
						pluginProblemAvailability={m.session.pluginProblemAvailability}
						pluginProblemDraft={m.session.pluginProblemDraft}
						canonicalMessages={m.session.canonicalMessages}
						nativeMessages={m.session.nativeMessages}
						steerQueue={m.session.steerQueue}
						questionDraft={m.session.questionDraft}
						saveQuestionDraft={m.session.saveQuestionDraft}
						workingRef={m.citations.workingRef}
						dockCitationAdded={m.citations.dockCitationAdded}
						onSubmitThinking={m.submitThinking}
						onDismissQuestion={() => m.runtime.confirmAbort("question")}
						onDismissProblem={() => m.runtime.confirmAbort("problem")}
						initialPendingPermissions={initialPendingPermissions}
						onWaitingPermissionChange={m.dock.setWaitingPermission}
						hasOpenSettledAnswer={m.dock.hasOpenSettledAnswer}
						requiresReveal={m.dock.requiresReveal}
						preferTuckedOnArrival={m.dock.preferTuckedOnArrival}
						readingThinkingSeed={m.dock.readingThinkingSeed}
						readingThinkingRef={m.dock.readingThinkingRef}
						onApplyReadingThinking={m.dock.applyReadingThinking}
						phase={m.phases.at(-1) ?? "probe"}
						onReserve={m.jobsAndUsage.handleDockReserve}
						dictation={m.dictation}
						dockControlRef={m.dockControlRef}
						zeroKeys={m.zeroKeys}
						configured={m.configured}
						textRef={m.textRef}
						composerDraftRevision={m.composerDraftRevision}
						onRecordComposerText={m.recordComposerText}
						onSend={m.onSend}
						onStop={m.runtime.abortInFlightTurn}
						sendAllowed={m.sendAllowed}
						pendingTextInput={m.pendingTextInput}
						pendingTextAttachments={m.pendingTextAttachments}
						pendingThinkingInput={m.pendingThinkingInput}
						pendingThinkingAttachments={m.pendingThinkingAttachments}
						inputBarActionContext={m.pluginSurface.inputBarActionContext}
						captureInputBarActionContext={m.pluginSurface.captureInputBarActionContext}
						nextReady={m.nextReady}
						nextActionMode={nextActionMode}
						unitRoom={unitRoom}
						suppressAboveComposer={suppressAboveComposer}
						launchingUnitAction={launchingUnitAction}
						onLaunchUnitRole={onLaunchUnitRole}
						onSendNext={m.sendNext}
						onSendEndSitting={m.sendEndSitting}
						onSendPlugin={m.session.send}
						onSubmitAnswer={m.session.submitAnswer}
						composerPlaceholder={composerPlaceholder}
						aboveComposerExtra={aboveComposerExtra}
					/>
				</Conversation>

				{m.citations.sideThread.state?.mode === "popover" && (
					<SideThreadPopover
						state={m.citations.sideThread.state}
						chatId={chatId}
						draft={m.citations.sideThread.draftFor(m.citations.sideThread.state.threadId)}
						readDraft={m.citations.sideThread.draftFor.bind(null, m.citations.sideThread.state.threadId)}
						dictation={m.citations.sideDictationFor(m.citations.sideThread.state.threadId)}
						onDraftChange={m.citations.sideThread.saveDraft.bind(null, m.citations.sideThread.state.threadId)}
						composer={getComposer}
						onAsk={(text, retry, images) => m.citations.sideThread.ask(text, retry, m.citations.sideThread.state!.threadId, images)}
						onStop={m.citations.sideThread.stop}
						onExpand={allowSideThreadExpand ? m.citations.sideThread.expand : undefined}
						onFloat={m.citations.sideThread.float}
						onClose={m.citations.closeSideThread}
						onCurrentStep={m.citations.goToCurrentSideStep}
					/>
				)}

				<ChatSurfaceOverlays
					surfaceTarget={m.surfaceTarget}
					mermaidFocus={m.mermaidFocus}
					figureFocus={m.figureFocus}
					onCloseMermaid={() => m.setMermaidFocus(null)}
					onCloseFigure={() => m.setFigureFocus(null)}
					planOpen={m.planOpen}
					messages={m.session.messages}
					nativeMessages={m.session.nativeMessages}
					effectivePlanFallback={m.runtime.effectivePlanFallback}
					planSteerAvailability={m.planNav.planSteerAvailability}
					onClosePlan={() => m.setPlanOpen(false)}
					onJumpToStep={m.planNav.jumpToPlanStep}
					onSteerStep={m.planNav.steerToPlanStep}
					transcriptElement={m.citations.transcriptElement}
					selectionActions={m.citations.selectionActions}
					citationEdit={m.citations.citationEdit}
					citeInput={m.citations.citeInput}
					onCloseCitationEdit={() => m.citations.setCitationEdit(null)}
					onSendComposer={m.onSend}
					abortAsk={m.runtime.abortAsk}
					onCloseAbortAsk={m.runtime.closeAbortAsk}
					onConfirmAbort={m.runtime.confirmAbort}
				/>
				</div>

				{companion}
				</div>
			</div>
		</div>
		</CitationActionsContext>
		</JobsContext>
		</SessionMermaidContext>

		<SetupDialog
			open={m.setupOpen}
			onClose={() => m.setSetupOpen(false)}
			onDone={() => m.setSetupOpen(false)}
		/>
		</ChatActionsContext>
		</ChatRoomProvider>
	);
}

/**
 * Standalone full-viewport (`h-dvh`) classroom session shell with Board Header
 * (`ChatHeader`) and right Companion drawer (`ChatCompanionPane`).
 */
export function Chat(props: ChatProps) {
	const {
		chatId,
		initialPendingPermissions,
		initialSittingSummary,
		unitRoom = null,
		nextActionMode = "armed",
		launchingUnitAction = null,
		onLaunchUnitRole,
		initialModels,
		initialChatSettings,
		initialChatSettingsSeeded = false,
		initialCompanionWidthPx = null,
		breadcrumb,
		extraCompanionPanels,
		headerPhaseOverride,
		headerSubtitleExtra,
		headerRightExtra,
		headerSlot,
		containerClassName,
		composerPlaceholder,
		emptyStateOverride,
		transcriptTopSlot,
		aboveComposerExtra,
		curtainLabel,
	} = props;

	const m = useChatRoomModel(props);
	const roomRouter = useRouter();
	const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

	const effectiveHeaderPhaseOverride =
		headerPhaseOverride !== undefined
			? headerPhaseOverride
			: !unitRoom && (props.kind ?? "teach") === "teach" && m.planComplete
				? "Lesson · Complete"
				: undefined;

	const resolvedHeader =
		headerSlot !== undefined ? (
			headerSlot
		) : (
			<ChatHeader
				messages={m.session.messages}
				startedAt={m.session.nativeMessages[0]?.timestamp}
				phases={m.phases}
				controller={m.controller}
				breadcrumb={breadcrumb}
				headerPhaseOverride={effectiveHeaderPhaseOverride}
				headerSubtitleExtra={headerSubtitleExtra}
				headerRightExtra={headerRightExtra}
				extraCompanionLabel={extraCompanionPanels?.[0]?.title}
				unitRoom={unitRoom}
				titleText={m.roomTitle.titleText}
				titleSettleSeq={m.roomTitle.titleSettleSeq}
				titleBlooming={m.roomTitle.titleBlooming}
				isNamingRoom={m.roomTitle.isNamingRoom}
				renaming={m.roomTitle.renaming}
				titleDraft={m.roomTitle.titleDraft}
				lockedTitleWidthPx={m.roomTitle.lockedTitleWidthPx}
				titleButtonRef={m.roomTitle.titleButtonRef}
				titleInputRef={m.roomTitle.titleInputRef}
				onTitleDraftChange={m.roomTitle.setTitleDraft}
				onStartRenaming={m.roomTitle.startRenaming}
				onCancelRenaming={m.roomTitle.cancelRenaming}
				onCommitRename={m.roomTitle.commitRename}
				hasAnyCompanion={m.companion.hasAnyCompanion}
				hasSidePanelDocked={m.companion.hasSidePanelDocked}
				rightPluginPanels={m.companion.rightPluginPanels}
				planModel={m.planModel}
				planOpen={m.planOpen}
				companionOpen={m.companion.companionOpen}
				onToggleCompanion={() => m.companion.setCompanionOpenPersisted(!m.companion.companionOpen)}
				onTogglePlan={() => m.setPlanOpen((v) => !v)}
				onPreloadPlan={preloadPlanPopup}
				actionContext={m.pluginSurface.actionContext}
				captureActionContext={m.pluginSurface.captureActionContext}
				refreshPluginActions={m.refreshPluginActions}
				turns={m.jobsAndUsage.turns}
				contextTokens={m.session.contextTokens}
				cliContextWindow={m.cliContextWindow}
				pricing={m.jobsAndUsage.pricing}
				coverageTick={m.jobsAndUsage.coverageTick}
				initialModels={initialModels}
				initialChatSettings={initialChatSettings}
				initialChatSettingsSeeded={initialChatSettingsSeeded}
				onModelChange={m.recordSelectedModel}
				onRequestDelete={() => setDeleteDialogOpen(true)}
			/>
		);

	return (
		<>
		<ChatRoomBody
			chatId={chatId}
			initialPendingPermissions={initialPendingPermissions}
			initialSittingSummary={initialSittingSummary}
			unitRoom={unitRoom}
			nextActionMode={nextActionMode}
			launchingUnitAction={launchingUnitAction}
			onLaunchUnitRole={onLaunchUnitRole}
			model={m}
			containerClassName={containerClassName ?? "flex h-dvh"}
			header={resolvedHeader}
			composerPlaceholder={composerPlaceholder}
			emptyStateOverride={emptyStateOverride}
			transcriptTopSlot={transcriptTopSlot}
			aboveComposerExtra={aboveComposerExtra}
			curtainLabel={curtainLabel}
			companion={
				<ChatCompanionPane
					messages={m.session.messages}
					nativeMessages={m.session.nativeMessages}
					effectivePlanFallback={m.runtime.effectivePlanFallback}
					planSteerAvailability={m.planNav.planSteerAvailability}
					planOpen={m.planOpen}
					onJumpToStep={m.planNav.jumpToPlanStep}
					onSteerStep={m.planNav.steerToPlanStep}
					sideThread={m.citations.sideThread}
					sideDictationFor={m.citations.sideDictationFor}
					onCloseSideThread={m.citations.closeSideThread}
					onGoToCurrentSideStep={m.citations.goToCurrentSideStep}
					hasRightPluginPanels={m.companion.rightPluginPanels.length > 0}
					companionOpen={m.companion.companionOpen}
					companionTab={m.companion.companionTab}
					companionMode={m.companion.companionMode}
					companionMounted={m.companion.companionMounted}
					initialCompanionWidthPx={initialCompanionWidthPx}
					hasExplicitCompanionPref={m.companion.hasExplicitCompanionPref}
					onSelectTab={(id) => {
						m.companion.setCompanionTab(id);
						if (!m.companion.companionOpen) m.companion.setCompanionOpenPersisted(true);
					}}
					onCloseCompanion={() => m.companion.setCompanionOpenPersisted(false)}
					onHideCompanionLocal={() => m.companion.setCompanionOpen(false)}
					extraCompanionPanels={extraCompanionPanels}
				/>
			}
		/>
		{headerSlot === undefined && (
			<DeleteSessionDialog
				chat={
					deleteDialogOpen
						? {
								id: chatId,
								title: m.roomTitle.titleText,
								kind: props.kind ?? "teach",
							}
						: null
				}
				onClose={() => setDeleteDialogOpen(false)}
				onDeleted={() => {
					setDeleteDialogOpen(false);
					notifyNavigationPending("/");
					roomRouter.push("/");
				}}
			/>
		)}
		</>
	);
}

function fallbackUnitRoomFromBreadcrumb(b: ChatCurriculumBreadcrumb): UnitRoomSnapshot {
	const unitStatus = b.unitStatus ?? "not_started";
	const objectives = (b.objectives ?? []).map((o) => ({
		id: o.id,
		text: o.text,
		status: o.status,
		visualState: deriveObjectiveVisualState(o, unitStatus),
	}));
	return {
		curriculumId: b.curriculumId,
		curriculumTitle: b.curriculumTitle,
		unitId: b.unitId,
		stepCode: "",
		unitTitle: b.unitTitle,
		unitSummary: b.unitSummary ?? "",
		role: b.role,
		unitStatus,
		isPreResetChat: false,
		objectives,
		demonstratedCount: objectives.filter((o) => o.status === "demonstrated").length,
		totalObjectives: objectives.length,
		prereqTitles: b.prereqTitles ?? [],
		materialCount: b.materialCount ?? 0,
		revisitFlaggedReason: null,
		revisitDueNow: false,
		revisitStage: 0,
		bankedProblems: [],
		activePracticeChat: null,
		latestLessonChatId: null,
		skipOutcome: b.role === "skip_challenge" ? (unitStatus === "skipped_verified" ? "passed" : "in_flight") : null,
		nextStep: null,
		curriculumHref: `/curricula/${encodeURIComponent(b.curriculumId)}?unit=${encodeURIComponent(b.unitId)}`,
	};
}

/**
 * React Flight JSON seed wrapper for `/chat/[id]` (`#1662`): decodes the
 * server-serialized session payload once via `useMemo` and renders `<Chat />`.
 */
export function ChatFromSeed({ seedJson }: { seedJson: string }) {
	const router = useRouter();
	const seed = useMemo(() => parseSessionSeed(seedJson), [seedJson]);
	const { curriculumBreadcrumb, initialUnitRoomSnapshot, ...chatProps } = seed;
	const [unitRoom, setUnitRoom] = useState<UnitRoomSnapshot | null>(
		() => initialUnitRoomSnapshot ?? (curriculumBreadcrumb ? fallbackUnitRoomFromBreadcrumb(curriculumBreadcrumb) : null),
	);
	const [composerSeed, setComposerSeed] = useState<{ text: string; nonce: number } | null>(null);
	const [launchingUnitAction, setLaunchingUnitAction] = useState<"lesson" | "practice" | null>(null);

	const isStandaloneMaterialsRoom =
		!unitRoom && (chatProps.kind === "teach" || chatProps.kind === "practice" || !chatProps.kind);
	const [chatSources, setChatSources] = useState<readonly CurriculumSourceAttachment[]>([]);

	const refreshChatSources = useCallback(async () => {
		if (!isStandaloneMaterialsRoom) return;
		try {
			const res = await fetch(`/api/chats/${encodeURIComponent(chatProps.chatId)}/sources`, {
				cache: "no-store",
			});
			if (!res.ok) return;
			const data = (await res.json()) as { sources?: CurriculumSourceAttachment[] };
			if (Array.isArray(data.sources)) setChatSources(data.sources);
		} catch {
			// non-fatal
		}
	}, [chatProps.chatId, isStandaloneMaterialsRoom]);

	useEffect(() => {
		if (!isStandaloneMaterialsRoom) return;
		void refreshChatSources();
	}, [isStandaloneMaterialsRoom, refreshChatSources]);

	useServerEvent("chats-changed", () => {
		if (isStandaloneMaterialsRoom) void refreshChatSources();
	});
	useServerEvent("activity-changed", () => {
		if (isStandaloneMaterialsRoom && chatSources.length > 0) void refreshChatSources();
	});

	useEffect(() => {
		const hasUserTurns = chatProps.initialMessages.some((m) => m.role === "user");
		if (hasUserTurns) return;
		const stashed = takeUnitDraftPrefill(chatProps.chatId);
		if (stashed) setComposerSeed({ text: stashed, nonce: 1 });
	}, [chatProps.chatId, chatProps.initialMessages]);

	const roomCurriculumId = unitRoom?.curriculumId ?? curriculumBreadcrumb?.curriculumId ?? null;
	const roomUnitId = unitRoom?.unitId ?? curriculumBreadcrumb?.unitId ?? null;

	const refreshUnitRoom = useCallback(async () => {
		if (!roomCurriculumId || !roomUnitId) return;
		try {
			const res = await fetch(
				`/api/curricula/${encodeURIComponent(roomCurriculumId)}/units/${encodeURIComponent(roomUnitId)}/room?chatId=${encodeURIComponent(chatProps.chatId)}`,
				{ cache: "no-store" },
			);
			if (!res.ok) return;
			const next = (await res.json()) as UnitRoomSnapshot;
			if (next && next.unitId === roomUnitId) setUnitRoom(next);
		} catch {
			// non-fatal
		}
	}, [roomCurriculumId, roomUnitId, chatProps.chatId]);

	useServerEvent("curriculum-changed", (ev) => {
		if (!roomCurriculumId) return;
		if (ev.curriculumId && ev.curriculumId !== roomCurriculumId) return;
		void refreshUnitRoom();
	});
	useServerEvent("record-changed", (ev) => {
		if (!roomCurriculumId) return;
		if (ev.chatId && ev.chatId !== chatProps.chatId) return;
		void refreshUnitRoom();
	});

	const returnHref = unitRoom?.curriculumHref ?? null;

	const headerSubtitleExtra =
		unitRoom && returnHref ? (
			<Link
				href={returnHref}
				onClick={() => notifyNavigationPending(returnHref)}
				data-testid="curriculum-chat-breadcrumb"
				className="inline-flex min-h-6 min-w-0 max-w-[24rem] items-center gap-1 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)] hover:underline underline-offset-4"
			>
				<ArrowLeftIcon aria-hidden="true" className="size-3 shrink-0 text-[var(--ink)]" />
				<span className="truncate">
					<ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
				</span>
			</Link>
		) : undefined;

	const emptyStateOverride = unitRoom
		? {
				title: unitRoom.unitTitle,
				description:
					unitRoom.unitSummary ||
					"Your teacher has this step's goals, prerequisites, and curriculum materials ready.",
			}
		: undefined;

	const lifecycle = useMemo(
		() =>
			resolveUnitRoomLifecycle(unitRoom, {
				chatKind: chatProps.kind,
				planComplete: Boolean(chatProps.initialPlanFallback?.initialComplete),
			}),
		[unitRoom, chatProps.kind, chatProps.initialPlanFallback?.initialComplete],
	);
	const headerPhaseOverride = unitRoom ? lifecycle.headerPhase : undefined;
	const nextActionMode: "armed" | "click-only" | "disabled" =
		lifecycle.nextActionMode === "na" ? "armed" : lifecycle.nextActionMode;

	// Mount PracticeAgendaPanel strictly on Curriculum Practice & Skip Challenge (never Standalone Practice).
	const extraCompanionPanels = useMemo<readonly CompanionPanelItem[] | undefined>(() => {
		if (!unitRoom || (unitRoom.role !== "practice" && unitRoom.role !== "skip_challenge")) return undefined;
		return [
			{
				id: "practice-agenda",
				label: "Goals",
				title: VOICE.curricula.agendaTitle,
				icon: <TargetIcon aria-hidden="true" className="size-3.5" />,
				width: "default",
				content: <PracticeAgendaPanel unitRoom={unitRoom} />,
			},
		];
	}, [unitRoom]);

	const launchStepRole = useCallback(
		async (role: "lesson" | "practice", opts?: { fresh?: boolean }) => {
			if (!unitRoom || launchingUnitAction !== null) return;
			setLaunchingUnitAction(role);
			try {
				const endpoint = role === "lesson" ? "start-lesson" : "start-practice";
				const init: RequestInit = opts?.fresh
					? {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify({ fresh: true }),
						}
					: { method: "POST" };
				const res = await fetch(
					`/api/curricula/${encodeURIComponent(unitRoom.curriculumId)}/units/${encodeURIComponent(unitRoom.unitId)}/${endpoint}`,
					init,
				);
				if (!res.ok) return;
				const data = (await res.json()) as {
					chatId?: string;
					resumed?: boolean;
					suggestedOpeningPrompt?: string;
				};
				if (data.chatId) {
					if (!data.resumed && data.suggestedOpeningPrompt) {
						stashUnitDraftPrefill(data.chatId, data.suggestedOpeningPrompt);
					}
					const chatHref = `/chat/${encodeURIComponent(data.chatId)}`;
					notifyNavigationPending(chatHref);
					router.push(chatHref);
				}
			} finally {
				setLaunchingUnitAction(null);
			}
		},
		[unitRoom, launchingUnitAction, router],
	);

	const hasPathContextDetails = Boolean(
		unitRoom &&
			returnHref &&
			(unitRoom.unitSummary ||
				unitRoom.objectives.length > 0 ||
				unitRoom.prereqTitles.length > 0 ||
				unitRoom.materialCount > 0),
	);

	const transcriptTopSlot =
		hasPathContextDetails && unitRoom ? (
			<CurriculumContextCard unitRoom={unitRoom} />
		) : undefined;

	const practiceActionLabel = (() => {
		if (!unitRoom) return VOICE.curricula.startPractice;
		if (lifecycle.primaryCta === "resume_practice" && unitRoom.activePracticeChat) {
			const progressNum =
				unitRoom.demonstratedCount > 0 ? unitRoom.demonstratedCount : unitRoom.activePracticeChat.cleanCount;
			return progressNum > 0 && unitRoom.totalObjectives > 0
				? VOICE.curricula.resumePracticeProgress(progressNum, unitRoom.totalObjectives)
				: VOICE.curricula.resumePractice;
		}
		if (lifecycle.stripKind === "lesson_solid") return VOICE.curricula.practiceAgain;
		if (lifecycle.stripKind === "skip_failed") return VOICE.curricula.practiceThisStep;
		return VOICE.curricula.startPractice;
	})();

	const aboveComposerExtra =
		unitRoom && returnHref && lifecycle.isPreResetReadOnly ? (
			<DisclosureMotion open={true}>
				<div
					data-testid="pre-reset-chat-notice"
					className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3.5 py-2 font-ui text-xs text-[var(--chalk-soft)]"
				>
					<span className="inline-flex min-w-0 flex-1 items-start gap-2">
						<AlertCircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--dust)]" />
						<span>{VOICE.curricula.preResetChatNotice}</span>
					</span>
					<Link
						href={returnHref}
						onClick={() => notifyNavigationPending(returnHref)}
						data-testid="pre-reset-back-link"
						className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--ink)] underline-offset-4 hover:underline"
					>
						<ArrowLeftIcon aria-hidden="true" className="size-3" />
						<span>
							Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
						</span>
					</Link>
				</div>
			</DisclosureMotion>
		) : lifecycle.stripLabel && unitRoom && returnHref && unitRoom.role === "lesson" ? (
			<DisclosureMotion open={true}>
				<div
					data-testid="unit-completion-return-strip"
					className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3.5 py-2 font-ui text-xs"
				>
					<span className="inline-flex items-center gap-1.5 font-medium text-[var(--chalk)]">
						<CheckCircle2Icon aria-hidden="true" className="size-3.5 text-[var(--curr-solid,var(--tick))]" />
						<span className="tabular-nums">{lifecycle.stripLabel}</span>
					</span>
					<div className="flex flex-wrap items-center gap-3">
						{unitRoom.nextStep && lifecycle.primaryCta === "next_step" ? (
							<>
								<Link
									href={unitRoom.nextStep.href}
									onClick={() => notifyNavigationPending(unitRoom.nextStep!.href)}
									data-testid="unit-completion-next-step"
									className="inline-flex items-center gap-1 font-medium text-[var(--ink)] underline-offset-4 hover:underline"
								>
									<span>
										{VOICE.curricula.nextStepLinkPrefix}{" "}
										{unitRoom.nextStep.stepCode ? `${unitRoom.nextStep.stepCode} ` : ""}
										<ClassroomText variant="inline">{unitRoom.nextStep.title}</ClassroomText>
									</span>
									<ArrowRightIcon aria-hidden="true" className="size-3" />
								</Link>
								<button
									type="button"
									disabled={launchingUnitAction !== null}
									data-testid="unit-completion-practice-cta"
									onClick={() => void launchStepRole("practice", { fresh: lifecycle.stripKind === "lesson_solid" })}
									className="inline-flex cursor-pointer items-center gap-1 text-[var(--dust)] underline-offset-4 transition-colors hover:text-[var(--chalk)] hover:underline disabled:opacity-50"
								>
									<span>
										{launchingUnitAction === "practice" ? VOICE.curricula.creating : practiceActionLabel}
									</span>
								</button>
							</>
						) : (
							<button
								type="button"
								disabled={launchingUnitAction !== null}
								data-testid="unit-completion-practice-cta"
								onClick={() => void launchStepRole("practice")}
								className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--ink)] underline-offset-4 hover:underline disabled:opacity-50"
							>
								<TargetIcon aria-hidden="true" className="size-3.5" />
								<span>
									{launchingUnitAction === "practice" ? VOICE.curricula.creating : practiceActionLabel}
								</span>
							</button>
						)}
						<Link
							href={returnHref}
							onClick={() => notifyNavigationPending(returnHref)}
							data-testid="unit-completion-back-link"
							className="inline-flex items-center gap-1 text-[var(--dust)] underline-offset-4 transition-colors hover:text-[var(--chalk)] hover:underline"
						>
							<ArrowLeftIcon aria-hidden="true" className="size-3" />
							<span>
								Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
							</span>
						</Link>
					</div>
				</div>
			</DisclosureMotion>
		) : undefined;

	const standaloneMaterialsSlot = isStandaloneMaterialsRoom ? (
		<MaterialsPopover
			scope={{ kind: "chat", chatId: chatProps.chatId }}
			sources={chatSources}
			hideWhenEmpty={chatSources.length === 0}
			compactBelowLg
			onChanged={() => void refreshChatSources()}
		/>
	) : undefined;

	return (
		<Chat
			{...chatProps}
			unitRoom={unitRoom}
			nextActionMode={nextActionMode}
			extraCompanionPanels={extraCompanionPanels}
			launchingUnitAction={launchingUnitAction}
			onLaunchUnitRole={(role, opts) => void launchStepRole(role, opts)}
			headerPhaseOverride={headerPhaseOverride}
			headerSubtitleExtra={headerSubtitleExtra}
			headerRightExtra={standaloneMaterialsSlot}
			emptyStateOverride={emptyStateOverride}
			transcriptTopSlot={transcriptTopSlot}
			composerSeed={composerSeed}
			aboveComposerExtra={aboveComposerExtra}
		/>
	);
}

/**
 * Explicit embedded split-pane classroom variant (`h-full`, composable `header`
 * slot, no standalone companion drawer).
 */
export function EmbeddedChat({ header, className, ...chatProps }: EmbeddedChatProps) {
	const m = useChatRoomModel(chatProps, { mode: "embedded" });

	return (
		<ChatRoomBody
			chatId={chatProps.chatId}
			initialPendingPermissions={chatProps.initialPendingPermissions}
			model={m}
			containerClassName={cn("flex h-full min-h-0", className)}
			header={header}
			curtainLabel={chatProps.curtainLabel}
			includeSessionListeners={false}
			allowSideThreadExpand={false}
		/>
	);
}
