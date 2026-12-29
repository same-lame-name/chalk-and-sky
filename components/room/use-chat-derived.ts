"use client";

import { useCallback, useMemo, useRef, type RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import { latestTree, planExists, type PlanFallbackSeed } from "@/components/plan-model";
import { planCornerModel } from "@/components/board/plan-slot";
import type { FigureFocusOptions, InlineSvgFocus, SessionImage } from "@/components/session-mermaid-context";
import { buildPracticeAgainHref, isPracticeSittingEnded } from "@/components/practice-cards";
import type { ChatFigureFocus } from "@/components/room/chat-overlays";
import type { ChatRoomActions, ChatRoomMeta, ChatRoomState } from "@/components/room/chat-room-context";
import {
	cliContextWindowOf,
	phaseTimeline,
	practiceProblemForCall,
	type ChatKind,
	type LhMessage,
	type LhViewMessage,
	type Phase3,
	type PluginQuestionSnapshot,
	type PluginSubmissionOccurrence,
	type SessionModeSpec,
	type activeProblemOf,
} from "@/src/core";

/**
 * Pure derived classroom memos and stable provider values (`ChatRoomProvider`,
 * `ChatActionsContext`, `SessionMermaidContext`) extracted from `useChatRoomModel`.
 */
export function useChatDerived({
	chatId,
	kind,
	sessionModeSpec,
	modeReadOnly,
	messages,
	nativeMessages,
	hasMoreHistory,
	prefixPhase,
	effectivePlanFallback,
	titleText,
	busy,
	compacting,
	pending,
	pendingPlugin,
	pluginOwnsDock,
	activeProblem,
	activeProblemOccurrence,
	syncFromServer,
	openPlanOverlay,
	openSetupModal,
	openSettingsRooms,
	openSettingsProviders,
	openRoomModelPicker,
	useGlobalModel,
	globalStrongModel,
	prepareText,
	setMermaidFocus,
	setFigureFocus,
	scrollContextRef,
	sessionFindScopeRef,
	composerInputRef,
	transcriptColumnRef,
}: {
	chatId: string;
	kind: ChatKind;
	sessionModeSpec: SessionModeSpec;
	modeReadOnly: boolean;
	messages: readonly LhViewMessage[];
	nativeMessages: readonly LhMessage[];
	hasMoreHistory: boolean;
	prefixPhase: Phase3;
	effectivePlanFallback: PlanFallbackSeed | null;
	titleText: string;
	busy: boolean;
	compacting: boolean;
	pending: { toolCallId: string } | null;
	pendingPlugin?: PluginQuestionSnapshot;
	pluginOwnsDock: boolean;
	activeProblem: ReturnType<typeof activeProblemOf>;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	syncFromServer: () => Promise<void>;
	openPlanOverlay: () => void;
	openSetupModal: () => void;
	openSettingsRooms: () => void;
	openSettingsProviders?: () => void;
	openRoomModelPicker?: () => void;
	useGlobalModel?: () => Promise<boolean>;
	globalStrongModel?: { readonly provider: string; readonly id: string; readonly thinkingLevel?: string } | null;
	prepareText: (supplied?: string) => Promise<boolean>;
	setMermaidFocus: (chart: string | null) => void;
	setFigureFocus: (focus: ChatFigureFocus | null) => void;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	sessionFindScopeRef: RefObject<HTMLDivElement | null>;
	composerInputRef: RefObject<HTMLDivElement | null>;
	transcriptColumnRef: RefObject<HTMLDivElement | null>;
}) {
	const phases = useMemo(
		() => phaseTimeline(messages, hasMoreHistory ? prefixPhase : "probe"),
		[messages, hasMoreHistory, prefixPhase],
	);
	const hasPlan = useMemo(
		() => planExists(messages, effectivePlanFallback),
		[messages, effectivePlanFallback],
	);
	const planTree = useMemo(
		() => latestTree(messages, effectivePlanFallback?.tree),
		[messages, effectivePlanFallback?.tree],
	);
	const planModel = useMemo(
		() => planCornerModel(messages, effectivePlanFallback, nativeMessages),
		[messages, effectivePlanFallback, nativeMessages],
	);
	const planComplete = Boolean(planModel?.complete);

	const practiceEnded = useMemo(() => isPracticeSittingEnded(kind, messages), [kind, messages]);
	const practiceAgainHref = useMemo(
		() =>
			kind === "practice" || kind === "teach"
				? buildPracticeAgainHref(messages, titleText)
				: "/chat/new?mode=practice",
		[kind, messages, titleText],
	);
	const nextReady =
		kind === "practice" &&
		!practiceEnded &&
		!pending &&
		!pluginOwnsDock &&
		!activeProblem &&
		!compacting &&
		!busy &&
		nativeMessages.some(
			(m) =>
				m.role === "assistant" &&
				m.content.some(
					(b, contentIndex) =>
						b.type === "toolCall" &&
						!!practiceProblemForCall(nativeMessages, {
							messageId: m.id,
							contentIndex,
							toolCallId: b.id,
							toolName: b.name,
						}),
				),
		);

	const sessionPhase: Phase3 | (string & {}) =
		kind === "teach" ? (phases.at(-1) ?? "probe") : kind;

	const sealedToolCallIds = useMemo(() => {
		const ids = new Set<string>();
		if (pending?.toolCallId) ids.add(pending.toolCallId);
		if (pendingPlugin?.occurrence.toolCallId) ids.add(pendingPlugin.occurrence.toolCallId);
		if (activeProblem?.toolCallId) ids.add(activeProblem.toolCallId);
		if (activeProblemOccurrence?.toolCallId) ids.add(activeProblemOccurrence.toolCallId);
		return ids;
	}, [
		pending?.toolCallId,
		pendingPlugin?.occurrence.toolCallId,
		activeProblem?.toolCallId,
		activeProblemOccurrence?.toolCallId,
	]);

	const cliContextWindow = useMemo(() => cliContextWindowOf(nativeMessages), [nativeMessages]);
	const assistantIndexByMsgIdx = useMemo(() => {
		const map = new Map<number, number>();
		let count = 0;
		for (let i = 0; i < messages.length; i++) {
			if (messages[i]!.role === "assistant") {
				count++;
				map.set(i, count);
			}
		}
		return map;
	}, [messages]);

	const prepareTextRef = useRef(prepareText);
	prepareTextRef.current = prepareText;
	const hasActiveCheck = Boolean(pending || pendingPlugin || activeProblem);
	const sendTextAction = useCallback((t: string) => {
		void prepareTextRef.current(t);
	}, []);

	const chatActionsValue = useMemo(
		() => ({
			chatId,
			syncFromServer,
			sendText: sendTextAction,
			openSetup: openSetupModal,
			hasPlan,
			hasActiveCheck,
		}),
		[chatId, syncFromServer, sendTextAction, openSetupModal, hasPlan, hasActiveCheck],
	);

	const sessionMermaidValue = useMemo(
		() => ({
			openMermaid: setMermaidFocus,
			openFigure: (svg: string, invertedOrOptions?: boolean | FigureFocusOptions) => {
				if (typeof invertedOrOptions === "boolean") setFigureFocus({ svg, darkAdapted: invertedOrOptions });
				else setFigureFocus({ svg, ...(invertedOrOptions ?? {}) });
			},
			openPluginSvg: (focus: InlineSvgFocus) =>
				setFigureFocus({
					inlineSvg: focus.svg,
					inlineWrapperClassName: focus.wrapperClassName,
					inlineLanguage: focus.language,
					inlineBox: focus.box,
					plateTone: focus.plateTone,
					title: focus.title,
					caption: focus.caption,
					copySourceText: focus.copySourceText,
					canTogglePlate: focus.canTogglePlate,
					darkAdapted: focus.darkAdapted,
					onTogglePlate: focus.onTogglePlate,
					onDownload: focus.onDownload,
				}),
			openImage: (image: SessionImage) => setFigureFocus({ image }),
		}),
		[setMermaidFocus, setFigureFocus],
	);

	const roomProviderState = useMemo<ChatRoomState>(
		() => ({
			chatId,
			kind,
			sessionModeSpec,
			sessionPhase,
			modeReadOnly,
			busy,
			compacting,
			hasPlan,
			planTree,
			hasActiveCheck,
			practiceEnded,
			globalStrongModel,
		}),
		[chatId, kind, sessionModeSpec, sessionPhase, modeReadOnly, busy, compacting, hasPlan, planTree, hasActiveCheck, practiceEnded, globalStrongModel],
	);
	const roomProviderActions = useMemo<ChatRoomActions>(
		() => ({
			openPlan: openPlanOverlay,
			openSetup: openSetupModal,
			openSettingsRooms,
			openSettingsProviders,
			openRoomModelPicker,
			useGlobalModel,
			syncFromServer,
			sendText: sendTextAction,
		}),
		[openPlanOverlay, openSetupModal, openSettingsRooms, openSettingsProviders, openRoomModelPicker, useGlobalModel, syncFromServer, sendTextAction],
	);
	const roomProviderMeta = useMemo<ChatRoomMeta>(
		() => ({
			scrollContextRef,
			sessionFindScopeRef,
			composerInputRef,
			transcriptColumnRef,
		}),
		[scrollContextRef, sessionFindScopeRef, composerInputRef, transcriptColumnRef],
	);

	return {
		phases,
		hasPlan,
		planTree,
		planModel,
		planComplete,
		practiceEnded,
		practiceAgainHref,
		nextReady,
		sessionPhase,
		sealedToolCallIds,
		cliContextWindow,
		assistantIndexByMsgIdx,
		chatActionsValue,
		sessionMermaidValue,
		roomProviderState,
		roomProviderActions,
		roomProviderMeta,
	};
}
