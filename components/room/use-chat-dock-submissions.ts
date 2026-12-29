"use client";

import type { RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import {
	submissionImages,
	type BuiltinSubmissionCapture,
	type PrepareBuiltinSubmission,
	type PreparePluginProblemSubmission,
	type PreparePluginQuestionSubmission,
	type PrepareThinkingSubmission,
} from "@/components/plugin-submission-adapters";
import type { RunSubmissionFn, SubmissionLiveSnapshot } from "@/components/room/use-chat-submission-prep";
import {
	activeProblemOccurrenceOf,
	activeProblemOf,
	buildAnswer,
	composeTurnWithAttachments,
	countPluginProblemSubmissions,
	pendingPluginQuestionOf,
	pendingQuestionOf,
	validatePluginBuiltinSubmissionAnswer,
	type ChatInput,
	type PluginQuestionSnapshot,
	type PluginSubmissionOccurrence,
	type PluginSubmissionTarget,
	type QuestionData,
	type QuestionFormDraft,
	type StagedAttachment,
} from "@/src/core";

/**
 * Builds the four structured-dock submission handlers: native quiz/probe/recall
 * answers, Practice thinking submissions, plugin problem submissions, and plugin
 * question answers.
 */
export function useChatDockSubmissions({
	pending,
	pendingPlugin,
	activeProblem,
	activeProblemOccurrence,
	requiresReveal,
	compacting,
	busyRef,
	readingThinkingRef,
	submissionLive,
	runSubmission,
	readyAttachments,
	clearStagedAttachments,
	saveQuestionDraft,
	send,
	scrollContextRef,
	builtinTarget,
	thinkingTarget,
	pluginProblemTarget,
	pluginQuestionTarget,
}: {
	pending: { messageId: string; contentIndex: number; toolCallId: string; tool: string; key: string } | null;
	pendingPlugin?: PluginQuestionSnapshot;
	activeProblem: ReturnType<typeof activeProblemOf>;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	requiresReveal: boolean;
	compacting: boolean;
	busyRef: RefObject<boolean>;
	readingThinkingRef: RefObject<string>;
	submissionLive: RefObject<SubmissionLiveSnapshot>;
	runSubmission: RunSubmissionFn;
	readyAttachments: readonly StagedAttachment[];
	clearStagedAttachments: () => void;
	saveQuestionDraft: (key: string, patch: { form?: QuestionFormDraft; readingThinking?: string }) => void;
	send: (
		input: ChatInput,
		onAccepted?: () => void,
		pendingKey?: string,
		onRefused?: () => void,
	) => Promise<boolean>;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	builtinTarget: (question: QuestionData) => Extract<PluginSubmissionTarget, { type: "answer" }> | undefined;
	thinkingTarget: () => Extract<PluginSubmissionTarget, { type: "thinking" }> | undefined;
	pluginProblemTarget: () => Extract<PluginSubmissionTarget, { type: "plugin-problem-submission" }> | undefined;
	pluginQuestionTarget: () => Extract<PluginSubmissionTarget, { type: "plugin-question-answer" }> | undefined;
}) {
	const prepareBuiltin: PrepareBuiltinSubmission = ({ question, capture, isCurrent }: BuiltinSubmissionCapture) => {
		const target = builtinTarget(question);
		const original = pending;
		if (!target || !original || busyRef.current || compacting) return;
		void runSubmission(
			target,
			() => {
				const raw = capture();
				saveQuestionDraft(original.key, { readingThinking: readingThinkingRef.current });
				const composed = composeTurnWithAttachments(
					question.mode === "text" ? (raw.text ?? "") : (raw.thinking ?? ""),
					readyAttachments,
				);
				return {
					type: "answer",
					answer: {
						...(raw.dontKnow !== undefined ? { dontKnow: raw.dontKnow } : {}),
						...(raw.values !== undefined ? { values: raw.values } : {}),
						...(raw.other !== undefined ? { other: raw.other } : {}),
						...(question.mode === "text" ? { text: composed.text } : raw.text !== undefined ? { text: raw.text } : {}),
						...(raw.confidence !== undefined ? { confidence: raw.confidence } : {}),
						images: composed.images,
					},
					thinking: { text: question.mode === "text" ? (raw.thinking ?? "") : composed.text, images: [] },
					readingThinking: { text: requiresReveal ? readingThinkingRef.current : "", images: [] },
				};
			},
			() => {
				const now = pendingQuestionOf(submissionLive.current.nativeMessages);
				return (
					isCurrent() &&
					!busyRef.current &&
					now?.messageId === original.messageId &&
					now.contentIndex === original.contentIndex &&
					now.toolCallId === original.toolCallId &&
					now.tool === original.tool
				);
			},
			async (prepared, attempt) => {
				if (prepared.type !== "answer") return false;
				const raw = validatePluginBuiltinSubmissionAnswer(question, prepared.answer);
				const answer = buildAnswer(
					question,
					{
						...raw,
						...(prepared.thinking.text ? { thinking: prepared.thinking.text } : {}),
						...(requiresReveal && prepared.readingThinking.text ? { readingThinking: prepared.readingThinking.text } : {}),
					},
					original.tool,
				);
				const images = submissionImages(prepared, target.channels);
				capture();
				saveQuestionDraft(original.key, { readingThinking: readingThinkingRef.current });
				attempt.deliver();
				const ok = send(
					{
						type: "answer",
						toolCallId: original.toolCallId,
						occurrence: target.question.occurrence,
						answer: { ...answer, ...(images ? { images } : {}) },
					},
					() => {
						clearStagedAttachments();
						attempt.accepted();
					},
					original.key,
					attempt.refused,
				);
				scrollContextRef.current?.stageUserTurn({
					expectingStream: true,
					revealInPlace: true,
					targetToolCallId: original.toolCallId,
				});
				return ok;
			},
		);
	};

	const prepareThinking: PrepareThinkingSubmission = (capture, clear) => {
		const target = thinkingTarget();
		if (!target || busyRef.current || compacting) return;
		let captured = "";
		void runSubmission(
			target,
			() => {
				captured = capture();
				const composed = composeTurnWithAttachments(captured, readyAttachments);
				return { type: "thinking", content: { text: composed.text, images: composed.images } };
			},
			() =>
				!busyRef.current &&
				JSON.stringify(activeProblemOccurrenceOf(submissionLive.current.nativeMessages)) ===
					JSON.stringify(target.problem.occurrence),
			async (prepared, attempt) => {
				if (prepared.type !== "thinking") return false;
				if (!prepared.content.text.trim() && !prepared.content.images.length) {
					throw new Error("Thinking text or images are required. Your input has been kept.");
				}
				attempt.deliver();
				const ok = send(
					{
						type: "thinking",
						problemCallId: target.problem.occurrence.toolCallId,
						occurrence: target.problem.occurrence,
						text: prepared.content.text,
						...(prepared.content.images.length ? { images: prepared.content.images.map((image) => ({ ...image })) } : {}),
					},
					() => {
						clear(captured);
						clearStagedAttachments();
						attempt.accepted();
					},
					undefined,
					attempt.refused,
				);
				scrollContextRef.current?.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
				return ok;
			},
		);
	};

	const preparePluginProblem: PreparePluginProblemSubmission = (capture, isCurrent, onAccepted) => {
		const original = activeProblem?.pluginProblem;
		const occurrence = activeProblemOccurrence;
		const target = pluginProblemTarget();
		if (!target || !original || !occurrence || busyRef.current || compacting) return Promise.resolve(false);
		return runSubmission(
			target,
			() => {
				const raw = capture();
				const composed = composeTurnWithAttachments(raw.thinking ?? "", readyAttachments);
				return {
					type: "plugin-problem-submission",
					submission: raw.submission,
					submissionImages: [],
					thinking: { text: composed.text, images: composed.images },
				};
			},
			() =>
				isCurrent() &&
				!busyRef.current &&
				activeProblemOf(submissionLive.current.nativeMessages)?.pluginProblem?.problemId === original.problemId,
			async (prepared, attempt) => {
				if (prepared.type !== "plugin-problem-submission") return false;
				const images = {
					...(prepared.submissionImages.length ? { submission: prepared.submissionImages } : {}),
					...(prepared.thinking.images.length ? { thinking: prepared.thinking.images } : {}),
				};
				attempt.deliver();
				const ok = send(
					{
						type: "plugin-problem-submission",
						problemId: original.problemId,
						occurrence,
						submission: prepared.submission as Extract<ChatInput, { type: "plugin-problem-submission" }>["submission"],
						thinking: prepared.thinking.text,
						...(Object.keys(images).length ? { images } : {}),
					},
					() => {
						onAccepted();
						clearStagedAttachments();
						attempt.accepted();
					},
					undefined,
					attempt.refused,
				);
				const nextAttemptNumber =
					countPluginProblemSubmissions(submissionLive.current.nativeMessages, original.problemId) + 1;
				scrollContextRef.current?.stageUserTurn({
					expectingStream: true,
					revealInPlace: true,
					targetSubmissionAnchor: `${original.problemId}:${nextAttemptNumber}`,
				});
				return ok;
			},
		);
	};

	const preparePluginQuestion: PreparePluginQuestionSubmission = (capture, isCurrent) => {
		const target = pluginQuestionTarget();
		if (!target || !pendingPlugin || busyRef.current || compacting) return Promise.resolve(false);
		const original = pendingPlugin;
		return runSubmission(
			target,
			() => {
				const raw = capture();
				const composed = original.showThinking
					? composeTurnWithAttachments(raw.thinking ?? "", readyAttachments)
					: { text: "", images: [] };
				return {
					type: "plugin-question-answer",
					answer: raw.answer,
					answerImages: [],
					thinking: { text: composed.text, images: composed.images },
					readingThinking: { text: raw.readingThinking ?? "", images: [] },
				};
			},
			() =>
				isCurrent() &&
				!busyRef.current &&
				pendingPluginQuestionOf(submissionLive.current.nativeMessages)?.questionId === original.questionId,
			async (prepared, attempt) => {
				if (prepared.type !== "plugin-question-answer") return false;
				const images = submissionImages(prepared, target.channels);
				attempt.deliver();
				const ok = send(
					{
						type: "plugin-question-answer",
						questionId: original.questionId,
						occurrence: original.occurrence,
						answer: prepared.answer as Extract<ChatInput, { type: "plugin-question-answer" }>["answer"],
						...(original.showThinking ? { thinking: prepared.thinking.text } : {}),
						...(requiresReveal ? { readingThinking: prepared.readingThinking.text } : {}),
						...(images ? { images } : {}),
					},
					() => {
						if (original.showThinking) clearStagedAttachments();
						attempt.accepted();
					},
					undefined,
					attempt.refused,
				);
				scrollContextRef.current?.stageUserTurn({
					expectingStream: true,
					revealInPlace: true,
					targetToolCallId: original.occurrence.toolCallId,
				});
				return ok;
			},
		);
	};

	return {
		prepareBuiltin,
		prepareThinking,
		preparePluginProblem,
		preparePluginQuestion,
	};
}
