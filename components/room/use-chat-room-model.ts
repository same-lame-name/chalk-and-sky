"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useChatSession } from "@/components/session";
import { usePlugins } from "@/components/plugins";
import { usePageSurfaceBoundary } from "@/components/plugin-surfaces";
import { openModelPicker, useModelSetup } from "@/components/setup-cta";
import { CHAT_SETTINGS_CHANGED_EVENT } from "@/components/model-picker";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import { useEnterSubmits } from "@/components/enter-submits";
import type { MalformedQuestionCall } from "@/components/chat-transcript";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import type { PlanFallbackSeed } from "@/components/plan-block";
import type { SittingSummaryRow } from "@/components/session-seed";
import { END_SITTING_REQUEST } from "@/components/practice-cards";
import { isSessionModeActive } from "@/components/plugin-chrome";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host.tsx";
import { useReportFileActionNotice } from "@/components/file-drop-context";
import { formatAttachmentPersistError, persistChatDocuments } from "@/components/platform/start-curriculum";
import type { SessionInputViewReader } from "@/components/session-view-readers";
import {
	classifyProviderError,
	endsInFailedTurn,
	firstSourceTextParts,
	isBuiltinSessionMode,
	isInternalSessionMode,
	pluginSessionKindFor,
	resolveSessionMode,
	type AntigravityPermissionPrompt,
	type StagedAttachment,
	type ChatKind,
	type ChatSettings,
	type JobRecord,
	type LhMessage,
	type ModelsSettings,
	type Phase3,
	type SessionPricing,
	type SideChatThread,
	type TurnUsage,
	type UnitRoomSnapshot,
	type cliContextWindowOf,
} from "@/src/core";

import type {
	PluginProblemAvailability,
	PluginQuestionAvailability,
} from "@/components/session-core";
import { retryFailedResponse } from "@/components/room/chat-helpers";
import type { ChatFigureFocus } from "@/components/room/chat-overlays";
import { useChatDockState } from "@/components/room/use-chat-dock-state";
import { useChatDictation } from "@/components/room/use-chat-dictation";
import type { CompanionPanelItem } from "@/components/companion-sidebar";
import { useChatTitle } from "@/components/room/use-chat-title";
import { useChatCompanion } from "@/components/room/use-chat-companion";
import { useChatJobsAndUsage } from "@/components/room/use-chat-jobs-and-usage";
import { useChatPlanNavigation } from "@/components/room/use-chat-plan-navigation";
import { useChatCitationsAndSideThread } from "@/components/room/use-chat-citations-and-side-thread";
import { useChatSubmissions } from "@/components/room/use-chat-submissions";
import { useChatRuntime } from "@/components/room/use-chat-runtime";
import { useChatPluginSurface } from "@/components/room/use-chat-plugin-surface";
import { useChatDerived } from "@/components/room/use-chat-derived";

/** Live room usage & memory telemetry exported to outer hosts (e.g. Curricula Active `Discuss` TopBar). */
export interface ChatLiveTelemetry {
	readonly turns: readonly TurnUsage[];
	readonly contextTokens: number | null;
	readonly cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	readonly pricing?: SessionPricing;
}

export interface ChatProps {
	chatId: string;
	title: string;
	initialMessages: LhMessage[];
	initialHasMore?: boolean;
	initialOldestSeq?: number;
	initialTotalMessages?: number;
	initialPrefixPhase?: Phase3;
	initialPlanFallback?: PlanFallbackSeed | null;
	initialTurns?: TurnUsage[];
	initialPricing?: SessionPricing;
	initialSideChats?: SideChatThread[];
	initialJobs?: JobRecord[];
	initialPendingPermissions?: AntigravityPermissionPrompt[];
	initialError?: string;
	kind?: ChatKind;
	initialPluginDisabled?: boolean;
	initialPluginQuestionAvailability?: PluginQuestionAvailability;
	initialPluginProblemAvailability?: PluginProblemAvailability;
	initialPrompt?: string;
	initialSideThreadId?: string;
	initiallyInFlight?: boolean;
	initiallyCompacting?: boolean;
	initialConfigured?: boolean;
	initialModels?: ModelsSettings;
	initialChatSettings?: ChatSettings;
	initialChatSettingsSeeded?: boolean;
	initialCompanionOpen?: boolean | null;
	initialCompanionWidthPx?: number | null;
	/** Optional composable breadcrumb slot rendered above the board title. */
	breadcrumb?: ReactNode;
	/** Optional extra right-companion panels mounted alongside Plan & Side note inside `<CompanionSidebar>`. */
	extraCompanionPanels?: readonly CompanionPanelItem[];
	/** Optional quiet subtitle override under the title underline. */
	headerPhaseOverride?: ReactNode;
	/** Optional inline link/cue appended to the subtitle spine below `<TitleUnderline />`. */
	headerSubtitleExtra?: ReactNode;
	/** Optional action placed in the Board Header right cluster before `<SessionControlsPopover />`. */
	headerRightExtra?: ReactNode;
	/** Optional custom title rename handler (e.g. curriculum inline rename). */
	onRenameTitle?: (nextTitle: string) => Promise<void> | void;
	/** Optional custom header replacement (`null` omits `<ChatHeader />`, e.g. Active Curriculum `Discuss`). */
	headerSlot?: ReactNode | null;
	/** Optional root container className override (defaults to `"flex h-dvh"`). */
	containerClassName?: string;
	/** Optional composer text seed applied whenever `nonce` changes (never auto-submits). */
	composerSeed?: { readonly text: string; readonly nonce: number } | null;
	/** Optional custom composer placeholder. */
	composerPlaceholder?: string;
	/** Optional custom empty-state heading & description (e.g. fresh Unit sitting orientation). */
	emptyStateOverride?: { readonly title: string; readonly description: string };
	/** Optional Tier 3 context card rendered at the top of the transcript column (e.g. `From your path`). */
	transcriptTopSlot?: ReactNode;
	/** Optional quiet strip rendered above the composer dock (e.g. Unit completion return cue). */
	aboveComposerExtra?: ReactNode;
	/** Optional explicit page-surface activation override when hosted outside `/chat/[id]`. */
	surfaceActive?: boolean;
	/** Optional explicit plugin shortcut route path when hosted outside `/chat/[id]`. */
	shortcutPath?: string;
	/** Optional streaming/busy state observer (e.g. gating `Begin this path` while streaming). */
	onBusyChange?: (busy: boolean) => void;
	/** Optional pre-send hook to persist document attachments into curriculum Materials. */
	onBeforeSendAttachments?: (items: readonly StagedAttachment[]) => Promise<readonly StagedAttachment[] | void> | readonly StagedAttachment[] | void;
	/** Incremented when an outer view switch reveals this room and wants composer focus. */
	autoFocusToken?: number;
	/** Optional live telemetry observer keeping outer TopBar `<SessionControlsPopover>` in sync without polling. */
	onTelemetryChange?: (telemetry: ChatLiveTelemetry) => void;
	/** Optional room-readiness curtain label matching the host route's `loading.tsx` copy. */
	curtainLabel?: string;
	/** Suppress the internal readiness curtain when an enclosing room already mounts `<RoomArrivalCurtain>`. */
	disableCurtain?: boolean;
	initialSittingSummary?: readonly SittingSummaryRow[];
	unitRoom?: UnitRoomSnapshot | null;
	nextActionMode?: "armed" | "click-only" | "disabled";
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
}

/**
 * Coordinates the classroom room's hooks, plugin surface bindings, and shared
 * context values (`ChatRoomProvider`) so `components/chat.tsx` stays a lean shell.
 */
export function useChatRoomModel(
	{
		chatId,
		title,
		initialMessages,
		initialHasMore = false,
		initialOldestSeq = 0,
		initialTotalMessages,
		initialPrefixPhase = "probe",
		initialPlanFallback = null,
		initialTurns,
		initialPricing,
		initialSideChats,
		initialJobs,
		initialError,
		initialPrompt,
		initialSideThreadId,
		initiallyInFlight,
		initiallyCompacting = false,
		initialConfigured = false,
		kind = "teach",
		initialPluginDisabled = false,
		initialPluginQuestionAvailability,
		initialPluginProblemAvailability,
		initialCompanionOpen = null,
		extraCompanionPanels,
		onRenameTitle,
		composerSeed = null,
		surfaceActive,
		shortcutPath,
		onBusyChange,
		onBeforeSendAttachments,
		autoFocusToken = 0,
		onTelemetryChange,
		disableCurtain = false,
		nextActionMode = "armed",
	}: ChatProps,
	internalOptions?: { mode?: "standalone" | "embedded" },
) {
	const mode = internalOptions?.mode ?? "standalone";
	const isEmbedded = mode === "embedded";
	const reattachSettledRef = useRef<() => void>(() => {});
	const scrollContextRef = useRef<ConversationScrollContextValue | null>(null);
	const sessionFindScopeRef = useRef<HTMLDivElement | null>(null);
	const composerInputRef = useRef<HTMLDivElement>(null);
	const transcriptColumnRef = useRef<HTMLDivElement>(null);
	const dockControlRef = useRef<{ expanded: boolean; tuck: () => void }>({ expanded: false, tuck: () => {} });

	const session = useChatSession({
		chatId,
		initialMessages,
		initialHasMore,
		initialOldestSeq,
		initialError,
		initialPluginQuestionAvailability,
		initialPluginProblemAvailability,
		initiallyInFlight,
	});
	session.setReattachSettled(() => reattachSettledRef.current());

	const controller = useOptionalInteractionLayers();
	const pathname = usePathname();
	const resolvedSurfaceActive =
		surfaceActive !== undefined
			? surfaceActive
			: isEmbedded
				? true
				: pathname === `/chat/${encodeURIComponent(chatId)}`;
	const surfaceTarget = usePageSurfaceBoundary({
		active: resolvedSurfaceActive,
		viewKey: chatId,
		bodyRef: sessionFindScopeRef,
	});
	const { manager: pluginManager, snapshot: pluginSnapshot } = usePlugins();
	const { open: openSettings } = useSettingsDialog();
	const reportFileNotice = useReportFileActionNotice();
	const pluginSessionKind = pluginSessionKindFor(kind);
	const sessionModeSpec = useMemo(
		() => resolveSessionMode(kind, pluginSnapshot.plugins),
		[kind, pluginSnapshot.plugins],
	);
	const modeReadOnly =
		!isBuiltinSessionMode(kind) &&
		!isInternalSessionMode(kind) &&
		(pluginSnapshot.loading ? Boolean(initialPluginDisabled) : !isSessionModeActive(kind, pluginSnapshot.plugins));

	const [inputViewReader] = useState<SessionInputViewReader>(() => ({ current: null }));
	const refreshPluginActions = useRef<(() => void) | null>(null);
	const sourceTextParts = useMemo(() => firstSourceTextParts(session.messages), [session.messages]);
	const [turnInFlight, setTurnInFlight] = useState(initiallyInFlight ?? false);
	const turnInFlightRef = useRef(turnInFlight);
	turnInFlightRef.current = turnInFlight;
	const [compacting, setCompacting] = useState(initiallyCompacting);

	const roomTitle = useChatTitle({
		chatId,
		initialTitle: title,
		scopeRef: sessionFindScopeRef,
		controller,
		onRenameCommit: onRenameTitle,
	});

	const mountContinuation = useRef(false);
	useEffect(() => {
		if (mountContinuation.current) return;
		mountContinuation.current = true;
		if (!turnInFlight) session.continueIfOwed(initialMessages);
	}, []);

	const dock = useChatDockState({
		chatId,
		messages: session.messages,
		nativeMessages: session.nativeMessages,
		canonicalMessages: session.canonicalMessages,
		status: session.status,
		turnInFlight,
		reconciliation: session.reconciliation,
		reconcile: session.reconcile,
		pluginSnapshot,
		questionDraft: session.questionDraft,
		pluginQuestionDraft: session.pluginQuestionDraft,
		sessionFindScopeRef,
		controller,
	});

	useEffect(() => {
		if (turnInFlight && (session.status === "submitted" || session.status === "streaming")) setTurnInFlight(false);
	}, [session.status, turnInFlight]);

	const attachToRunningTurn = useCallback(() => {
		setTurnInFlight(true);
		void session.resumeStream();
	}, [session.resumeStream]);

	const submitThinking = useCallback(
		(text: string) => {
			const problem = dock.activeProblemRef.current;
			if (!problem) return;
			void session.send({ type: "thinking", problemCallId: problem.toolCallId, text });
			scrollContextRef.current?.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
		},
		[session.send, dock.activeProblemRef],
	);

	const [composerDraftRevision, setComposerDraftRevision] = useState(0);
	const textRef = useRef("");
	const composerEditRevision = useRef(0);
	const applyText = useCallback((v: string) => {
		textRef.current = v;
		composerEditRevision.current++;
		setComposerDraftRevision((revision) => revision + 1);
	}, []);
	const clearComposerOutcomeRef = useRef<(() => void) | undefined>(undefined);
	const recordComposerText = useCallback((v: string) => {
		clearComposerOutcomeRef.current?.();
		textRef.current = v;
		composerEditRevision.current++;
	}, []);

	const { catalog, configured, zeroKeys, refreshing: catalogRefreshing } = useModelSetup(initialConfigured);
	const catalogRef = useRef(catalog);
	catalogRef.current = catalog;
	const [selectedModel, setSelectedModel] = useState<string | undefined>();
	const [setupOpen, setSetupOpen] = useState(false);
	const [planOpen, setPlanOpen] = useState(false);
	const [mermaidFocus, setMermaidFocus] = useState<string | null>(null);
	const [figureFocus, setFigureFocus] = useState<ChatFigureFocus | null>(null);

	const mermaidFocusRef = useRef(mermaidFocus);
	mermaidFocusRef.current = mermaidFocus;
	const figureFocusRef = useRef(figureFocus);
	figureFocusRef.current = figureFocus;
	const planOpenRef = useRef(planOpen);
	planOpenRef.current = planOpen;
	const setupOpenRef = useRef(setupOpen);
	setupOpenRef.current = setupOpen;

	const submissions = useChatSubmissions({
		chatId,
		pluginSessionKind,
		surfaceTarget,
		pluginManager,
		pluginSnapshot,
		nativeMessages: session.nativeMessages,
		initialMessages,
		initialPrompt,
		initiallyInFlight,
		hasConfirmedConversation: session.hasConfirmedConversation,
		pending: dock.pending,
		pendingPlugin: dock.pendingPlugin,
		activeProblem: dock.activeProblem,
		activeProblemOccurrence: dock.activeProblemOccurrence,
		pluginOwnsDock: dock.pluginOwnsDock,
		requiresReveal: dock.requiresReveal,
		compacting,
		modeReadOnly,
		reconciliation: session.reconciliation,
		error: session.error,
		readRecord: session.readRecord,
		busyRef: dock.busyRef,
		pendingRef: dock.pendingRef,
		activeProblemRef: dock.activeProblemRef,
		readingThinkingRef: dock.readingThinkingRef,
		textRef,
		composerEditRevision,
		applyText,
		saveQuestionDraft: session.saveQuestionDraft,
		send: session.send,
		steer: session.steer,
		clearError: session.clearError,
		zeroKeys,
		catalog,
		catalogRef,
		catalogRefreshing,
		selectedModel,
		setSetupOpen,
		setFigureFocus,
		scrollContextRef,
	});

	const notifyViewChanged = useCallback(() => {
		if (submissions.submissionMounted.current) refreshPluginActions.current?.();
	}, [submissions.submissionMounted]);
	inputViewReader.changed = notifyViewChanged;

	const recordSelectedModel = useCallback(
		(model: string | undefined) => {
			submissions.submissionModel.observe(model);
			setSelectedModel(model);
		},
		[submissions.submissionModel],
	);

	const { cycleChatFields, recording, dictation } = useChatDictation({
		pluginOwnsDock: dock.pluginOwnsDock,
		pluginMicAvailable: dock.pluginMicAvailable,
		textRef,
		applyText,
		clearComposerOutcomeRef,
		composerInputRef,
		controller,
	});

	const setTurnsRef = useRef<(turns: TurnUsage[]) => void>(() => {});
	const setPricingRef = useRef<(pricing: SessionPricing | undefined) => void>(() => {});
	const sideThreadOpenMirrorRef = useRef(false);
	const closeSideThreadMirrorRef = useRef<() => void>(() => {});

	const runtime = useChatRuntime({
		chatId,
		initialHasMore,
		initialOldestSeq,
		initialPrefixPhase,
		initialPlanFallback,
		nativeMessages: session.nativeMessages,
		canonicalMessages: session.canonicalMessages,
		reconciliation: session.reconciliation,
		status: session.status,
		evaluating: session.evaluating,
		readRecord: session.readRecord,
		prependMessages: session.prependMessages,
		setMessages: session.setMessages,
		setWindowMetadataHandler: session.setWindowMetadataHandler,
		setWindowOldestSeq: session.setWindowOldestSeq,
		continueIfOwed: session.continueIfOwed,
		stop: session.stop,
		clearError: session.clearError,
		dismissQuestion: session.dismissQuestion,
		dismissPluginQuestion: session.dismissPluginQuestion,
		dismissProblem: session.dismissProblem,
		setTurnInFlight,
		turnInFlightRef,
		attachToRunningTurn,
		setCompacting,
		localStreamRef: dock.localStreamRef,
		reattachSettledRef,
		setTurnsRef,
		setPricingRef,
		scrollContextRef,
		sessionFindScopeRef,
		controller,
		busyRef: dock.busyRef,
		pendingRef: dock.pendingRef,
		activeProblemRef: dock.activeProblemRef,
		readingThinkingRef: dock.readingThinkingRef,
		clearReadingThinking: dock.clearReadingThinking,
		composerInputRef,
		sideThreadOpenRef: sideThreadOpenMirrorRef,
		closeSideThreadRef: closeSideThreadMirrorRef,
		mermaidFocusRef,
		figureFocusRef,
		planOpenRef,
		setupOpenRef,
		dockControlRef,
		setMermaidFocus,
		setPlanOpen,
	});

	const ensureEarlierHistoryLoadedRef = useRef(runtime.ensureEarlierHistoryLoaded);
	ensureEarlierHistoryLoadedRef.current = runtime.ensureEarlierHistoryLoaded;

	const jobsAndUsage = useChatJobsAndUsage({
		chatId,
		initialMessagesCount: initialMessages.length,
		disableCurtain,
		initialTurns,
		initialPricing,
		initialJobs,
		status: session.status,
		localStream: dock.localStream,
		setTurnInFlight,
		readRecord: session.readRecord,
		syncFromServer: runtime.syncFromServer,
		adoptAppendOnly: runtime.adoptAppendOnly,
		settleAnnouncedRef: runtime.settleAnnouncedRef,
	});
	setTurnsRef.current = jobsAndUsage.setTurns;
	setPricingRef.current = jobsAndUsage.setPricing;

	const citations = useChatCitationsAndSideThread({
		chatId,
		nativeMessages: session.nativeMessages,
		messages: session.messages,
		initialSideChats,
		busy: dock.busy,
		hasMoreHistory: runtime.hasMoreHistory,
		recording,
		pendingPlugin: dock.pendingPlugin,
		pluginQuestionDraft: session.pluginQuestionDraft,
		activePluginProblem: dock.activeProblem?.pluginProblem,
		pluginProblemDraft: session.pluginProblemDraft,
		pendingToolCallIdRef: dock.pendingToolCallIdRef,
		dockControlRef,
		cycleChatFields,
		composerInputRef,
		sessionFindScopeRef,
		scrollContextRef,
		ensureEarlierHistoryLoadedRef,
		controller,
		forcedSideThreadMode: isEmbedded ? "popover" : undefined,
	});
	sideThreadOpenMirrorRef.current = citations.sideThreadOpenRef.current;
	closeSideThreadMirrorRef.current = citations.closeSideThreadRef.current;

	const openPlanOverlay = useCallback(() => setPlanOpen(true), []);
	const openSetupModal = useCallback(() => setSetupOpen(true), []);
	const openSettingsRooms = useCallback(() => openSettings("rooms"), [openSettings]);
	const openSettingsProviders = useCallback(() => openSettings("keys"), [openSettings]);
	const openRoomModelPicker = useCallback(() => openModelPicker(), []);

	// Expose a 1-click room recovery path when the global strong slot is healthy
	// and differs from this room's pinned model (e.g., Room-A stuck on exhausted Gemini
	// while global settings were already switched to DeepSeek).
	const globalStrongModel = useMemo(() => {
		const strong = catalog?.slots.strong;
		if (!strong?.model) return null;
		const key = `${strong.model.provider}:${strong.model.id}`;
		if (selectedModel && key === selectedModel) return null;
		if (!catalog?.models.some((m) => m.provider === strong.model.provider && m.id === strong.model.id)) return null;
		return {
			provider: strong.model.provider,
			id: strong.model.id,
			...(strong.thinkingLevel ? { thinkingLevel: strong.thinkingLevel } : {}),
		};
	}, [catalog, selectedModel]);

	const retryable =
		!modeReadOnly &&
		!dock.pluginOwnsDock &&
		(session.status === "ready" || session.status === "error") &&
		!dock.busy &&
		!compacting &&
		endsInFailedTurn(session.nativeMessages);
	const retryableRef = useRef(retryable);
	retryableRef.current = retryable;

	const [switchedErrorModelId, setSwitchedErrorModelId] = useState<string | null>(null);
	useEffect(() => {
		if (!session.error) setSwitchedErrorModelId(null);
	}, [session.error]);

	const useGlobalModel = useCallback(async (): Promise<boolean> => {
		if (!globalStrongModel) return false;
		try {
			const payload: ChatSettings = {
				model: { provider: globalStrongModel.provider, id: globalStrongModel.id },
				...(globalStrongModel.thinkingLevel
					? { thinkingLevel: globalStrongModel.thinkingLevel as ChatSettings["thinkingLevel"] }
					: {}),
			};
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/settings`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			if (!res.ok) return false;
			const stored = (await res.json().catch(() => null)) as { settings?: ChatSettings } | null;
			const nextSettings = stored?.settings ?? payload;
			window.dispatchEvent(
				new CustomEvent(CHAT_SETTINGS_CHANGED_EVENT, { detail: { chatId, settings: nextSettings } }),
			);
			if (retryableRef.current) setSwitchedErrorModelId(globalStrongModel.id);
			else session.clearError();
			return true;
		} catch {
			return false;
		}
	}, [chatId, globalStrongModel, session.clearError]);

	// When the learner switches this room to a different model while a quota/billing/auth
	// banner is up, preserve 1-click "Try again" if the last turn is retryable, or clear
	// the banner outright when nothing is left to retry.
	const prevSelectedModelRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		const prev = prevSelectedModelRef.current;
		prevSelectedModelRef.current = selectedModel;
		if (!prev || !selectedModel || prev === selectedModel || !session.error) return;
		const errKind = classifyProviderError(session.error.message).kind;
		if (errKind === "quota_exhausted" || errKind === "rate_limit" || errKind === "billing" || errKind === "auth") {
			if (retryableRef.current) {
				const sep = selectedModel.indexOf(":");
				setSwitchedErrorModelId(sep >= 0 ? selectedModel.slice(sep + 1) : selectedModel);
			} else {
				session.clearError();
			}
		}
	}, [selectedModel, session.error, session.clearError]);

	const derived = useChatDerived({
		chatId,
		kind,
		sessionModeSpec,
		modeReadOnly,
		messages: session.messages,
		nativeMessages: session.nativeMessages,
		hasMoreHistory: runtime.hasMoreHistory,
		prefixPhase: runtime.prefixPhase,
		effectivePlanFallback: runtime.effectivePlanFallback,
		titleText: roomTitle.titleText,
		busy: dock.busy,
		compacting,
		pending: dock.pending,
		pendingPlugin: dock.pendingPlugin,
		pluginOwnsDock: dock.pluginOwnsDock,
		activeProblem: dock.activeProblem,
		activeProblemOccurrence: dock.activeProblemOccurrence,
		syncFromServer: runtime.syncFromServer,
		openPlanOverlay,
		openSetupModal,
		openSettingsRooms,
		openSettingsProviders,
		openRoomModelPicker,
		useGlobalModel,
		globalStrongModel,
		prepareText: submissions.prepareText,
		setMermaidFocus,
		setFigureFocus,
		scrollContextRef,
		sessionFindScopeRef,
		composerInputRef,
		transcriptColumnRef,
	});

	const totalMessageEstimate = Math.max(initialTotalMessages ?? session.nativeMessages.length, session.nativeMessages.length);
	const retryFailedTurn = () => {
		setSwitchedErrorModelId(null);
		const res = retryFailedResponse(session.send, submissions.draftRef);
		scrollContextRef.current?.stageUserTurn({ expectingStream: true, reuseExistingAnchor: true });
		return res;
	};
	const sendAllowed =
		!modeReadOnly &&
		!dock.pluginOwnsDock &&
		session.reconciliation === "ready" &&
		!dock.pending &&
		!dock.activeProblem &&
		!compacting &&
		!submissions.submissionRunner.occupied;

	const pendingTextTarget = submissions.textTarget();
	const pendingTextInput = !!pendingTextTarget && !!pluginManager?.hasPendingSubmissionInput(pendingTextTarget);
	const pendingTextAttachments =
		pendingTextTarget && pluginManager ? pluginManager.getPendingSubmissionAttachments(pendingTextTarget) : [];
	const pendingThinkingTarget = submissions.thinkingTarget();
	const pendingThinkingInput =
		!!pendingThinkingTarget && !!pluginManager?.hasPendingSubmissionInput(pendingThinkingTarget);
	const pendingThinkingAttachments =
		pendingThinkingTarget && pluginManager ? pluginManager.getPendingSubmissionAttachments(pendingThinkingTarget) : [];

	const sendNext = useCallback(() => {
		if (nextActionMode === "disabled" || !derived.nextReady || submissions.submissionRunner.occupied) return;
		if (pendingTextInput || submissions.attachments.hasReadyItems) {
			void submissions.prepareText();
			return;
		}
		void session.send({ type: "next" });
		scrollContextRef.current?.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
	}, [nextActionMode, derived.nextReady, session.send, submissions, pendingTextInput]);

	const sendEndSitting = useCallback(() => {
		if (nextActionMode === "disabled" || !derived.nextReady || submissions.submissionRunner.occupied) return;
		void session.send({ type: "text", text: END_SITTING_REQUEST });
		scrollContextRef.current?.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
	}, [nextActionMode, derived.nextReady, session.send, submissions.submissionRunner]);
	useEnterSubmits(sendNext, sessionFindScopeRef, nextActionMode === "armed");

	const deferredPlanJumpAfterCloseRef = useRef<string | null>(null);
	const companionOverlayOpenRef = useRef(false);
	const setCompanionOpenRef = useRef<(open: boolean) => void>(() => {});
	const setCompanionOpenProxy = useCallback((open: boolean) => setCompanionOpenRef.current(open), []);

	const planNav = useChatPlanNavigation({
		messages: session.messages,
		hasMoreHistory: runtime.hasMoreHistory,
		transcriptElementRef: citations.transcriptElementRef,
		scrollContextRef,
		ensureEarlierHistoryLoadedRef,
		planOpenRef,
		setPlanOpen,
		companionOverlayOpenRef,
		setCompanionOpen: setCompanionOpenProxy,
		deferredPlanJumpAfterCloseRef,
		modeReadOnly,
		hasPendingQuestion: Boolean(dock.pending),
		hasActiveProblem: Boolean(dock.activeProblem),
		busy: dock.busy,
		compacting,
		sendAllowed,
		applyText,
		composerInputRef,
	});

	const companion = useChatCompanion({
		enabled: !isEmbedded,
		initialCompanionOpen,
		hasPlanTree: Boolean(derived.planTree),
		hasExtraCompanion: Boolean(extraCompanionPanels && extraCompanionPanels.length > 0),
		defaultTabId: extraCompanionPanels?.[0]?.id,
		sideThreadMode: citations.sideThread.state?.mode,
		sideThreadId: citations.sideThread.state?.threadId,
		planOpen,
		deferredPlanJumpAfterCloseRef,
		companionOverlayOpenRef,
		sideCompanionRef: citations.sideCompanionRef,
		executePlanStepJump: planNav.executePlanStepJump,
		scopeRef: sessionFindScopeRef,
		controller,
	});
	setCompanionOpenRef.current = companion.setCompanionOpen;

	const retryMalformedQuestion = useCallback(
		(malformed: MalformedQuestionCall) => {
			submissions.draftRef.current = null;
			void session.send({
				type: "retry-question",
				messageId: malformed.messageId,
				contentIndex: malformed.contentIndex,
				toolCallId: malformed.toolCallId,
			});
		},
		[session.send, submissions.draftRef],
	);

	const lastAppliedSeedNonceRef = useRef<number>(0);
	useEffect(() => {
		if (!composerSeed || composerSeed.nonce === lastAppliedSeedNonceRef.current) return;
		lastAppliedSeedNonceRef.current = composerSeed.nonce;
		applyText(composerSeed.text);
		requestAnimationFrame(() => {
			if (isInteractionScopeEligible(composerInputRef.current, controller)) {
				composerInputRef.current?.focus();
			}
		});
	}, [composerSeed, applyText, controller]);

	const lastFocusTokenRef = useRef<number>(autoFocusToken);
	useEffect(() => {
		if (!autoFocusToken || autoFocusToken === lastFocusTokenRef.current) return;
		lastFocusTokenRef.current = autoFocusToken;
		requestAnimationFrame(() => {
			if (isInteractionScopeEligible(composerInputRef.current, controller)) {
				composerInputRef.current?.focus();
			}
		});
	}, [autoFocusToken, controller]);

	useEffect(() => {
		onBusyChange?.(dock.busy);
	}, [dock.busy, onBusyChange]);

	const onSend = () => {
		if (modeReadOnly || !isInteractionScopeEligible(sessionFindScopeRef.current, controller) || submissions.submissionRunner.occupied) return;
		const readyItems = submissions.attachments.readyItems;
		const persistDocsFirst = async (): Promise<{ ok: true; items?: readonly StagedAttachment[] } | { ok: false }> => {
			if (readyItems.length === 0) return { ok: true };
			if (onBeforeSendAttachments) {
				try {
					const updated = await onBeforeSendAttachments(readyItems);
					return { ok: true, items: Array.isArray(updated) ? updated : undefined };
				} catch (err) {
					reportFileNotice(err instanceof Error ? err.message : "Could not attach study material.");
					return { ok: false };
				}
			}
			const hasPendingDocs = readyItems.some((item) => item.kind !== "image" && !item.sourceId);
			if (!hasPendingDocs) return { ok: true };
			const persisted = await persistChatDocuments(chatId, readyItems);
			if (persisted.failed.length > 0) {
				reportFileNotice(formatAttachmentPersistError(persisted.failed));
				return { ok: false };
			}
			if (persisted.notices.length > 0) {
				reportFileNotice(persisted.notices[0]!);
			}
			return { ok: true, items: persisted.indexedItems };
		};
		if (submissions.openingDraftRef.current !== null) {
			void persistDocsFirst().then((res) => {
				if (res.ok) void submissions.deliverOpeningPrompt(textRef.current.trim(), true);
			});
			return;
		}
		if (runtime.viewingEarlierPassage) {
			void persistDocsFirst()
				.then(async (res) => {
					if (!res.ok) return;
					await runtime.jumpToLatest();
					void submissions.prepareText(undefined, undefined, undefined, undefined, res.items);
				});
			return;
		}
		void persistDocsFirst().then((res) => {
			if (res.ok) void submissions.prepareText(undefined, undefined, undefined, undefined, res.items);
		});
	};

	const pluginSurface = useChatPluginSurface({
		chatId,
		kind,
		pluginSessionKind,
		shortcutPathOverride: shortcutPath,
		sessionPhase: derived.sessionPhase,
		titleText: roomTitle.titleText,
		surfaceTarget,
		messages: session.messages,
		nativeMessages: session.nativeMessages,
		status: session.status,
		reconciliation: session.reconciliation,
		busy: dock.busy,
		compacting,
		contextTokens: session.contextTokens,
		steerQueue: session.steerQueue,
		textRef,
		pending: dock.pending,
		pendingPlugin: dock.pendingPlugin,
		unreadablePlugin: dock.unreadablePlugin,
		activeProblemOccurrence: dock.activeProblemOccurrence,
		inputViewReader,
		textTarget: submissions.textTarget,
		submissionMounted: submissions.submissionMounted,
		submissionSurfaceTargetRef: submissions.submissionLive,
	});

	const [errorDetailsOpen, setErrorDetailsOpen] = useState(false);
	useEffect(() => {
		if (!session.error) setErrorDetailsOpen(false);
	}, [session.error]);

	// Deep-link side-thread opener (`/chat/<id>?sideThread=<threadId>#message-<anchor>`).
	// Waits until the anchor message is loaded into `nativeMessages` before latching
	// (calling `runtime.ensureMessageLoaded` when outside the initial tail window),
	// and also listens for `lh:open-side-thread` for repeat clicks on the same thread.
	const openedInitialSideThreadRef = useRef<string | null>(null);
	const sideThreadAnchorProbeRef = useRef<Map<string, "loading" | "missing">>(new Map());
	const [sideThreadRetryTick, setSideThreadRetryTick] = useState(0);

	const openSideThreadById = useCallback(
		(threadId: string, markInitialLatch: boolean) => {
			const thread = citations.sideThread.threads.find((t) => t.id === threadId);
			if (!thread) return false;
			const anchorMsgId = thread.anchor.messageId;
			const anchorLoaded = session.nativeMessages.some((m) => m.id === anchorMsgId);
			const probeState = sideThreadAnchorProbeRef.current.get(anchorMsgId);
			if (!anchorLoaded && probeState !== "missing") {
				if (probeState !== "loading") {
					sideThreadAnchorProbeRef.current.set(anchorMsgId, "loading");
					void runtime.ensureMessageLoaded(anchorMsgId).then((loaded) => {
						if (!loaded) {
							sideThreadAnchorProbeRef.current.set(anchorMsgId, "missing");
						} else {
							sideThreadAnchorProbeRef.current.delete(anchorMsgId);
						}
						setSideThreadRetryTick((n) => n + 1);
					});
				}
				return false;
			}
			if (markInitialLatch) openedInitialSideThreadRef.current = threadId;
			const anchorEl =
				typeof document !== "undefined"
					? document.getElementById(`message-${anchorMsgId}`)
					: null;
			citations.openSideThread({
				sourceMessageId: anchorMsgId,
				anchor: anchorEl ? { kind: "element", element: anchorEl } : { kind: "composer" },
			});
			return true;
		},
		[citations.sideThread.threads, citations.openSideThread, session.nativeMessages, runtime.ensureMessageLoaded],
	);

	useEffect(() => {
		if (!initialSideThreadId) {
			openedInitialSideThreadRef.current = null;
			return;
		}
		if (openedInitialSideThreadRef.current === initialSideThreadId) return;
		openSideThreadById(initialSideThreadId, true);
	}, [initialSideThreadId, sideThreadRetryTick, openSideThreadById]);

	useEffect(() => {
		const onOpenSideThreadEvent = (event: Event) => {
			const threadId = (event as CustomEvent<{ threadId?: unknown }>).detail?.threadId;
			if (typeof threadId === "string" && threadId.trim()) {
				openedInitialSideThreadRef.current = null;
				openSideThreadById(threadId.trim(), false);
			}
		};
		window.addEventListener("lh:open-side-thread", onOpenSideThreadEvent);
		return () => window.removeEventListener("lh:open-side-thread", onOpenSideThreadEvent);
	}, [openSideThreadById]);

	const onTelemetryChangeRef = useRef(onTelemetryChange);
	onTelemetryChangeRef.current = onTelemetryChange;
	useEffect(() => {
		onTelemetryChangeRef.current?.({
			turns: jobsAndUsage.turns,
			contextTokens: session.contextTokens,
			cliContextWindow: derived.cliContextWindow,
			pricing: jobsAndUsage.pricing,
		});
	}, [jobsAndUsage.turns, session.contextTokens, derived.cliContextWindow, jobsAndUsage.pricing]);

	return {
		session,
		controller,
		surfaceTarget,
		pluginManager,
		inputViewReader,
		refreshPluginActions,
		sourceTextParts,
		turnInFlight,
		roomTitle,
		dock,
		submitThinking,
		composerDraftRevision,
		textRef,
		recordComposerText,
		configured,
		zeroKeys,
		selectedModel,
		recordSelectedModel,
		setupOpen,
		setSetupOpen,
		planOpen,
		setPlanOpen,
		mermaidFocus,
		setMermaidFocus,
		figureFocus,
		setFigureFocus,
		submissions,
		dictation,
		runtime,
		jobsAndUsage,
		citations,
		totalMessageEstimate,
		retryable,
		retryFailedTurn,
		sendAllowed,
		pendingTextInput,
		pendingTextAttachments,
		pendingThinkingInput,
		pendingThinkingAttachments,
		sendNext,
		sendEndSitting,
		planNav,
		companion,
		retryMalformedQuestion,
		onSend,
		pluginSurface,
		errorDetailsOpen,
		setErrorDetailsOpen,
		switchedErrorModelId,
		...derived,
		scrollContextRef,
		sessionFindScopeRef,
		composerInputRef,
		transcriptColumnRef,
		dockControlRef,
	};
}
