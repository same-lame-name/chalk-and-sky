"use client";

import { useMemo, type RefObject } from "react";
import { findSurfaceBoundary } from "@/components/plugin-surface-targets";
import { usePluginShortcutPage } from "@/components/plugin-shortcuts";
import { useRegisterActiveSessionKind } from "@/components/active-session-context";
import { visibleQueuedSteers } from "@/components/session-core";
import type { SessionInputViewReader } from "@/components/session-view-readers";
import {
	createPluginSessionActionContext,
	pluginQuestionOccurrenceKey,
	type ChatKind,
	type LhMessage,
	type LhViewMessage,
	type Phase3,
	type PluginQuestionCall,
	type PluginQuestionSnapshot,
	type PluginSessionKind,
	type PluginSessionViewInput,
	type PluginSubmissionOccurrence,
	type PluginSubmissionTarget,
	type PluginSurfaceTarget,
} from "@/src/core";

/**
 * Owns plugin session view snapshots, top-bar & input-bar action contexts,
 * page shortcut scoping, and active session kind registration.
 */
export function useChatPluginSurface({
	chatId,
	kind,
	pluginSessionKind,
	shortcutPathOverride,
	sessionPhase,
	titleText,
	surfaceTarget,
	messages,
	nativeMessages,
	status,
	reconciliation,
	busy,
	compacting,
	contextTokens,
	steerQueue,
	textRef,
	pending,
	pendingPlugin,
	unreadablePlugin,
	activeProblemOccurrence,
	inputViewReader,
	textTarget,
	submissionMounted,
	submissionSurfaceTargetRef,
}: {
	chatId: string;
	kind: ChatKind;
	pluginSessionKind: PluginSessionKind;
	shortcutPathOverride?: string;
	sessionPhase: Phase3 | (string & {});
	titleText: string;
	surfaceTarget?: PluginSurfaceTarget;
	messages: readonly LhViewMessage[];
	nativeMessages: readonly LhMessage[];
	status: "ready" | "submitted" | "streaming" | "error";
	reconciliation: "ready" | "syncing" | "failed";
	busy: boolean;
	compacting: boolean;
	contextTokens: number | null;
	steerQueue: Parameters<typeof visibleQueuedSteers>[0];
	textRef: RefObject<string>;
	pending: { messageId: string; contentIndex: number; toolCallId: string; tool: string } | null;
	pendingPlugin?: PluginQuestionSnapshot;
	unreadablePlugin?: PluginQuestionCall;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	inputViewReader: SessionInputViewReader;
	textTarget: () => Extract<PluginSubmissionTarget, { type: "text" }> | undefined;
	submissionMounted: RefObject<boolean>;
	submissionSurfaceTargetRef: RefObject<{ surfaceTarget?: PluginSurfaceTarget }>;
}) {
	const readViewInput = (): PluginSessionViewInput => {
		const expected =
			pendingPlugin?.occurrence ??
			unreadablePlugin?.occurrence ??
			(pending
				? {
						messageId: pending.messageId,
						contentIndex: pending.contentIndex,
						toolCallId: pending.toolCallId,
						toolName: pending.tool,
					}
				: undefined) ??
			activeProblemOccurrence;
		if (!expected && !unreadablePlugin) return textTarget()!;
		const current = inputViewReader.current?.();
		const occurrence =
			current?.type === "answer" || current?.type === "plugin-question-answer"
				? current.question.occurrence
				: current?.type === "thinking" || current?.type === "plugin-problem-submission"
					? current.problem.occurrence
					: current?.type === "unavailable"
						? current.occurrence
						: undefined;
		if (
			current &&
			current.type !== "text" &&
			expected &&
			occurrence &&
			pluginQuestionOccurrenceKey(expected) === pluginQuestionOccurrenceKey(occurrence)
		) {
			return current;
		}
		return { type: "unavailable", ...(expected ? { occurrence: expected } : {}), expanded: false, revealed: false };
	};

	const readSessionViewSource = () => {
		if (!submissionMounted.current || submissionSurfaceTargetRef.current.surfaceTarget !== surfaceTarget) {
			throw new Error("This session view is no longer active.");
		}
		return {
			sessionId: chatId,
			kind: pluginSessionKind,
			title: titleText,
			messages: nativeMessages,
			transcript: messages,
			status,
			reconciliation,
			busy,
			compacting,
			phase: sessionPhase,
			contextTokens,
			queuedSteers: visibleQueuedSteers(steerQueue, nativeMessages),
			composer: { text: textRef.current },
			input: readViewInput(),
		};
	};

	const actionContext = () =>
		surfaceTarget
			? createPluginSessionActionContext(
					{ placement: "top-bar", surface: "session", sessionId: chatId, kind: pluginSessionKind, surfaceTarget },
					readSessionViewSource,
				)
			: undefined;

	const captureActionContext = () => {
		if (!submissionMounted.current || !surfaceTarget || !findSurfaceBoundary(surfaceTarget)) return;
		const captured = actionContext();
		if (captured) void captured.view;
		return captured;
	};

	const inputBarActionContext = () =>
		surfaceTarget
			? createPluginSessionActionContext(
					{ placement: "input-bar", surface: "session", sessionId: chatId, kind: pluginSessionKind, surfaceTarget },
					readSessionViewSource,
				)
			: undefined;

	const captureInputBarActionContext = () => {
		if (!submissionMounted.current || !surfaceTarget || !findSurfaceBoundary(surfaceTarget)) return;
		const captured = inputBarActionContext();
		if (captured) void captured.view;
		return captured;
	};

	const shortcutPath = useMemo(
		() => shortcutPathOverride ?? `/chat/${encodeURIComponent(chatId)}`,
		[shortcutPathOverride, chatId],
	);
	usePluginShortcutPage(shortcutPath, captureActionContext);
	useRegisterActiveSessionKind(kind);

	return {
		actionContext,
		captureActionContext,
		inputBarActionContext,
		captureInputBarActionContext,
	};
}
