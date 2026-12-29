"use client";

import type { MutableRefObject, RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import type { PluginFrontendManager, PluginSnapshot } from "@/components/plugin-manager";
import type { ChatFigureFocus } from "@/components/room/chat-overlays";
import type { useModelCatalog } from "@/components/model-catalog";
import { useChatSubmissionPrep } from "@/components/room/use-chat-submission-prep";
import { useChatDockSubmissions } from "@/components/room/use-chat-dock-submissions";
import { useChatTextSubmission } from "@/components/room/use-chat-text-submission";
import type {
	activeProblemOf,
	ChatInput,
	LhMessage,
	PluginQuestionSnapshot,
	PluginSessionKind,
	PluginSubmissionOccurrence,
	PluginSurfaceTarget,
	QuestionFormDraft,
	StagedImageData,
} from "@/src/core";

/**
 * Composes room submission preparation (`useChatSubmissionPrep`), structured
 * dock handlers (`useChatDockSubmissions`), and free-form text/opening handlers
 * (`useChatTextSubmission`) into one stable room hook API.
 */
export function useChatSubmissions(params: {
	chatId: string;
	pluginSessionKind: PluginSessionKind;
	surfaceTarget?: PluginSurfaceTarget;
	pluginManager: PluginFrontendManager | null;
	pluginSnapshot: PluginSnapshot;
	nativeMessages: readonly LhMessage[];
	initialMessages: readonly LhMessage[];
	initialPrompt?: string;
	initiallyInFlight?: boolean;
	hasConfirmedConversation: boolean;
	pending: { messageId: string; contentIndex: number; toolCallId: string; tool: string; key: string } | null;
	pendingPlugin?: PluginQuestionSnapshot;
	activeProblem: ReturnType<typeof activeProblemOf>;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	pluginOwnsDock: boolean;
	requiresReveal: boolean;
	compacting: boolean;
	modeReadOnly: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	error: { message: string } | null | undefined;
	readRecord: (opts?: { isCurrent?: () => boolean }) => Promise<unknown>;
	busyRef: RefObject<boolean>;
	pendingRef: RefObject<unknown>;
	activeProblemRef: RefObject<unknown>;
	readingThinkingRef: RefObject<string>;
	textRef: MutableRefObject<string>;
	composerEditRevision: RefObject<number>;
	applyText: (v: string) => void;
	saveQuestionDraft: (key: string, patch: { form?: QuestionFormDraft; readingThinking?: string }) => void;
	send: (
		input: ChatInput,
		onAccepted?: () => void,
		pendingKey?: string,
		onRefused?: () => void,
	) => Promise<boolean>;
	steer: (
		text: string,
		images?: readonly StagedImageData[],
		onAccepted?: () => void,
		onRefused?: () => void,
	) => Promise<boolean>;
	clearError: () => void;
	zeroKeys: boolean;
	catalog: ReturnType<typeof useModelCatalog>["catalog"];
	catalogRef: RefObject<ReturnType<typeof useModelCatalog>["catalog"]>;
	catalogRefreshing: boolean;
	selectedModel: string | undefined;
	setSetupOpen: (open: boolean) => void;
	setFigureFocus: (focus: ChatFigureFocus | null) => void;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
}) {
	const prep = useChatSubmissionPrep({
		chatId: params.chatId,
		pluginSessionKind: params.pluginSessionKind,
		surfaceTarget: params.surfaceTarget,
		pluginManager: params.pluginManager,
		pluginSnapshot: params.pluginSnapshot,
		nativeMessages: params.nativeMessages,
		pending: params.pending,
		pendingPlugin: params.pendingPlugin,
		activeProblem: params.activeProblem,
		activeProblemOccurrence: params.activeProblemOccurrence,
		requiresReveal: params.requiresReveal,
		compacting: params.compacting,
		reconciliation: params.reconciliation,
		catalogRef: params.catalogRef,
		selectedModel: params.selectedModel,
		setFigureFocus: params.setFigureFocus,
	});

	const dockSubmissions = useChatDockSubmissions({
		pending: params.pending,
		pendingPlugin: params.pendingPlugin,
		activeProblem: params.activeProblem,
		activeProblemOccurrence: params.activeProblemOccurrence,
		requiresReveal: params.requiresReveal,
		compacting: params.compacting,
		busyRef: params.busyRef,
		readingThinkingRef: params.readingThinkingRef,
		submissionLive: prep.submissionLive,
		runSubmission: prep.runSubmission,
		readyAttachments: prep.attachments.readyItems,
		clearStagedAttachments: prep.attachments.clear,
		saveQuestionDraft: params.saveQuestionDraft,
		send: params.send,
		scrollContextRef: params.scrollContextRef,
		builtinTarget: prep.builtinTarget,
		thinkingTarget: prep.thinkingTarget,
		pluginProblemTarget: prep.pluginProblemTarget,
		pluginQuestionTarget: prep.pluginQuestionTarget,
	});

	const textSubmissions = useChatTextSubmission({
		chatId: params.chatId,
		surfaceTarget: params.surfaceTarget,
		initialMessages: params.initialMessages,
		initialPrompt: params.initialPrompt,
		initiallyInFlight: params.initiallyInFlight,
		hasConfirmedConversation: params.hasConfirmedConversation,
		pluginOwnsDock: params.pluginOwnsDock,
		compacting: params.compacting,
		modeReadOnly: params.modeReadOnly,
		error: params.error,
		readRecord: params.readRecord,
		busyRef: params.busyRef,
		pendingRef: params.pendingRef,
		activeProblemRef: params.activeProblemRef,
		textRef: params.textRef,
		composerEditRevision: params.composerEditRevision,
		applyText: params.applyText,
		send: params.send,
		steer: params.steer,
		clearError: params.clearError,
		zeroKeys: params.zeroKeys,
		catalog: params.catalog,
		catalogRef: params.catalogRef,
		catalogRefreshing: params.catalogRefreshing,
		selectedModel: params.selectedModel,
		setSetupOpen: params.setSetupOpen,
		scrollContextRef: params.scrollContextRef,
		submissionMounted: prep.submissionMounted,
		submissionLive: prep.submissionLive,
		runSubmission: prep.runSubmission,
		textTarget: prep.textTarget,
		readyAttachments: prep.attachments.readyItems,
		clearStagedAttachments: prep.attachments.clear,
	});

	return {
		...prep,
		...dockSubmissions,
		...textSubmissions,
	};
}
