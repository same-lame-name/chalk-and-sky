"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { PluginSubmissionRunner, SubmissionModelEpoch, type SubmissionAttempt } from "@/components/plugin-submission-runner";
import { findSurfaceBoundary } from "@/components/plugin-surface-targets";
import type { PluginFrontendManager, PluginSnapshot } from "@/components/plugin-manager";
import type { useModelCatalog } from "@/components/model-catalog";
import { finishDictation } from "@/components/dictation";
import { useAttachmentDraft } from "@/components/use-attachment-draft";
import type { ChatFigureFocus } from "@/components/room/chat-overlays";
import {
	CUSTOM_PROVIDER,
	activeProblemOccurrenceOf,
	isVisionSelectable,
	toClientQuestion,
	type LhMessage,
	type ModelCatalogEntry,
	type PluginQuestionSnapshot,
	type PluginSessionKind,
	type PluginSubmission,
	type PluginSubmissionOccurrence,
	type PluginSubmissionTarget,
	type PluginSurfaceTarget,
	type QuestionData,
	type StagedAttachment,
	type activeProblemOf,
} from "@/src/core";

export const TEXT_ONLY_IMAGE_SUBMISSION_NOTICE =
	"The current model doesn't accept images or sketches — switch to a vision-capable model to send your drawing.";

/** True when a prepared submission carries any image block across any channel (incl. Drawing Pad sketches). */
export function submissionHasImages(prepared: PluginSubmission): boolean {
	switch (prepared.type) {
		case "text":
		case "thinking":
			return prepared.content.images.length > 0;
		case "answer":
			return (
				prepared.answer.images.length > 0 ||
				prepared.thinking.images.length > 0 ||
				prepared.readingThinking.images.length > 0
			);
		case "plugin-problem-submission":
			return prepared.submissionImages.length > 0 || prepared.thinking.images.length > 0;
		case "plugin-question-answer":
			return (
				prepared.answerImages.length > 0 ||
				prepared.thinking.images.length > 0 ||
				prepared.readingThinking.images.length > 0
			);
	}
}

function resolveActiveCatalogModel(
	catalog: ReturnType<typeof useModelCatalog>["catalog"] | null,
	selectedModel: string | undefined,
): ModelCatalogEntry | null {
	if (!catalog?.models?.length) return null;
	if (selectedModel) {
		const sep = selectedModel.indexOf(":");
		if (sep > 0) {
			const provider = selectedModel.slice(0, sep);
			const id = selectedModel.slice(sep + 1);
			const exact = catalog.models.find((m) => m.provider === provider && m.id === id);
			if (exact) return exact;
		}
	}
	const def = catalog.defaults?.model;
	if (def) {
		return catalog.models.find((m) => m.provider === def.provider && m.id === def.id) ?? null;
	}
	return null;
}

export interface SubmissionLiveSnapshot {
	nativeMessages: readonly LhMessage[];
	surfaceTarget?: PluginSurfaceTarget;
	ready: boolean;
}

export type RunSubmissionFn = (
	target: PluginSubmissionTarget,
	capture: () => PluginSubmission | Promise<PluginSubmission>,
	current: () => boolean,
	deliver: (prepared: PluginSubmission, attempt: SubmissionAttempt) => Promise<boolean>,
) => Promise<boolean>;

/**
 * Owns `PluginSubmissionRunner`, `SubmissionModelEpoch`, staged attachments,
 * image preview/annotation bridges, and submission target builders.
 */
export function useChatSubmissionPrep({
	chatId,
	pluginSessionKind,
	surfaceTarget,
	pluginManager,
	pluginSnapshot,
	nativeMessages,
	pending,
	pendingPlugin,
	activeProblem,
	activeProblemOccurrence,
	requiresReveal,
	compacting,
	reconciliation,
	catalogRef,
	selectedModel,
	setFigureFocus,
}: {
	chatId: string;
	pluginSessionKind: PluginSessionKind;
	surfaceTarget?: PluginSurfaceTarget;
	pluginManager: PluginFrontendManager | null;
	pluginSnapshot: PluginSnapshot;
	nativeMessages: readonly LhMessage[];
	pending: { messageId: string; contentIndex: number; toolCallId: string; tool: string; key: string } | null;
	pendingPlugin?: PluginQuestionSnapshot;
	activeProblem: ReturnType<typeof activeProblemOf>;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	requiresReveal: boolean;
	compacting: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	catalogRef?: RefObject<ReturnType<typeof useModelCatalog>["catalog"]>;
	selectedModel?: string;
	setFigureFocus: (focus: ChatFigureFocus | null) => void;
}) {
	const [, submissionChanged] = useState(0);
	const [preparationError, setPreparationError] = useState<string>();
	const [submissionRunner] = useState(() => new PluginSubmissionRunner(() => submissionChanged((n) => n + 1)));
	const [submissionModel] = useState(() => new SubmissionModelEpoch());
	const selectedModelRef = useRef(selectedModel);
	selectedModelRef.current = selectedModel;
	const submissionMounted = useRef(true);
	useEffect(() => {
		submissionMounted.current = true;
		return () => {
			submissionMounted.current = false;
			submissionRunner.dispose();
		};
	}, [submissionRunner]);
	useEffect(() => () => submissionRunner.dispose(), [surfaceTarget, submissionRunner]);

	const submissionLive = useRef<SubmissionLiveSnapshot>({ nativeMessages, surfaceTarget, ready: true });
	submissionLive.current = {
		nativeMessages,
		surfaceTarget,
		ready: !compacting && reconciliation === "ready",
	};

	const runSubmission: RunSubmissionFn = async (target, capture, current, deliver) => {
		const modelRevision = submissionModel.capture();
		const attempt = submissionRunner.begin(
			target,
			pluginManager?.captureSubmissionInterceptors() ?? [],
			() =>
				submissionMounted.current &&
				submissionModel.isCurrent(modelRevision) &&
				submissionLive.current.surfaceTarget === target.surfaceTarget &&
				!!findSurfaceBoundary(target.surfaceTarget) &&
				current(),
		);
		if (!attempt) return false;
		setPreparationError(undefined);
		try {
			const input = await attempt.finalize(async () => {
				await finishDictation();
				return capture();
			});
			const prepared = await attempt.prepare(input, submissionLive.current.nativeMessages);
			if (!prepared) return false;
			attempt.check();
			if (submissionHasImages(prepared)) {
				const activeModel = resolveActiveCatalogModel(catalogRef?.current ?? null, selectedModelRef.current);
				if (activeModel && !isVisionSelectable(activeModel, CUSTOM_PROVIDER.id)) {
					attempt.cancel();
					attempt.refused();
					setPreparationError(TEXT_ONLY_IMAGE_SUBMISSION_NOTICE);
					return false;
				}
			}
			return await deliver(prepared, attempt);
		} catch (err) {
			attempt.cancel();
			attempt.refused();
			if (!(err instanceof DOMException && err.name === "AbortError")) {
				setPreparationError(attempt.preparationFailure(err).message);
			}
			return false;
		}
	};

	const attachments = useAttachmentDraft({ mode: "chat", chatId });
	const removeStagedAttachment = attachments.remove;

	const previewStagedAttachment = useCallback(
		(item: StagedAttachment) => {
			if (!item.thumbnailUrl) return;
			const src = item.thumbnailUrl;
			const img = new Image();
			img.src = src;
			void img
				.decode()
				.then(() => {
					setFigureFocus({ image: { src, width: img.naturalWidth || 800, height: img.naturalHeight || 600 } });
				})
				.catch(() => {
					setFigureFocus({ image: { src, width: 800, height: 600 } });
				});
		},
		[setFigureFocus],
	);

	const hasImageAnnotator = useMemo(
		() => pluginSnapshot.imageAnnotators?.some((entry) => entry.annotator.sessions.includes(pluginSessionKind)) ?? false,
		[pluginSnapshot.imageAnnotators, pluginSessionKind],
	);

	const annotateStagedAttachment = useCallback(
		(item: StagedAttachment) => {
			if (!item.image || !pluginManager) return;
			const dataUrl = `data:${item.image.mimeType};base64,${item.image.data}`;
			pluginManager.annotateImage({
				sessionId: chatId,
				sessionKind: pluginSessionKind,
				surfaceTarget: surfaceTarget ?? undefined,
				dataUrl,
				onAdopted: () => removeStagedAttachment(item.id),
			});
		},
		[chatId, pluginManager, pluginSessionKind, removeStagedAttachment, surfaceTarget],
	);

	const textTarget = (): Extract<PluginSubmissionTarget, { type: "text" }> | undefined =>
		surfaceTarget ? { type: "text", sessionId: chatId, sessionKind: pluginSessionKind, surfaceTarget, channels: ["content"] } : undefined;

	const builtinTarget = (question: QuestionData): Extract<PluginSubmissionTarget, { type: "answer" }> | undefined => {
		if (!surfaceTarget || !pending) return;
		return {
			type: "answer",
			sessionId: chatId,
			sessionKind: pluginSessionKind,
			surfaceTarget,
			channels: ["answer", "thinking", ...(requiresReveal ? ["readingThinking" as const] : [])],
			question: {
				...toClientQuestion(question),
				occurrence: {
					messageId: pending.messageId,
					contentIndex: pending.contentIndex,
					toolCallId: pending.toolCallId,
					toolName: pending.tool,
				},
				...(question.questionType ? { questionType: question.questionType } : {}),
			},
		};
	};

	const thinkingTarget = (): Extract<PluginSubmissionTarget, { type: "thinking" }> | undefined => {
		const occurrence = activeProblemOccurrenceOf(nativeMessages);
		if (!surfaceTarget || !activeProblem || !occurrence) return;
		const statement = activeProblem.pluginProblem
			? activeProblem.pluginProblem.input.statement
			: (activeProblem.input as { statement: string }).statement;
		return {
			type: "thinking",
			sessionId: chatId,
			sessionKind: pluginSessionKind,
			surfaceTarget,
			channels: ["content"],
			problem: { occurrence, statement },
		};
	};

	const pluginProblemTarget = (): Extract<PluginSubmissionTarget, { type: "plugin-problem-submission" }> | undefined => {
		const original = activeProblem?.pluginProblem;
		const occurrence = activeProblemOccurrence;
		if (!surfaceTarget || !original || !occurrence) return;
		return {
			type: "plugin-problem-submission",
			sessionId: chatId,
			sessionKind: pluginSessionKind,
			surfaceTarget,
			channels: ["submission", "thinking"],
			problem: {
				problemId: original.problemId,
				occurrence,
				pluginId: original.pluginId,
				typeId: original.typeId,
				contractVersion: original.contractVersion,
				label: original.label,
				statement: original.input.statement,
			},
		};
	};

	const pluginQuestionTarget = (): Extract<PluginSubmissionTarget, { type: "plugin-question-answer" }> | undefined => {
		if (!surfaceTarget || !pendingPlugin) return;
		const original = pendingPlugin;
		return {
			type: "plugin-question-answer",
			sessionId: chatId,
			sessionKind: pluginSessionKind,
			surfaceTarget,
			channels: [
				"answer",
				...(original.showThinking ? ["thinking" as const] : []),
				...(requiresReveal ? ["readingThinking" as const] : []),
			],
			question: {
				questionId: original.questionId,
				occurrence: original.occurrence,
				pluginId: original.pluginId,
				typeId: original.typeId,
				contractVersion: original.contractVersion,
				label: original.label,
				variant: original.variant,
				showThinking: original.showThinking,
			},
		};
	};

	return {
		submissionRunner,
		submissionModel,
		submissionMounted,
		submissionLive,
		preparationError,
		runSubmission,
		attachments,
		previewStagedAttachment,
		hasImageAnnotator,
		annotateStagedAttachment,
		textTarget,
		builtinTarget,
		thinkingTarget,
		pluginProblemTarget,
		pluginQuestionTarget,
	};
}
