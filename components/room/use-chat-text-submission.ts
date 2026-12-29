"use client";

import { useRef, type MutableRefObject, type RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import { openModelPicker, selectedModelUnavailable } from "@/components/setup-cta";
import { useChatOpeningAndRefusal } from "@/components/room/use-chat-opening";
import type { RunSubmissionFn, SubmissionLiveSnapshot } from "@/components/room/use-chat-submission-prep";
import type { useModelCatalog } from "@/components/model-catalog";
import {
	activeProblemOf,
	composeTurnWithAttachments,
	pendingPluginQuestionOf,
	pendingQuestionOf,
	type ChatInput,
	type LhMessage,
	type PluginSubmissionTarget,
	type PluginSurfaceTarget,
	type StagedAttachment,
	type StagedImageData,
} from "@/src/core";

/**
 * Owns free-form composer text & steer submission plus Turn-1 opening-prompt
 * delivery and BYOK/provider-key refusal recovery.
 */
export function useChatTextSubmission({
	chatId,
	surfaceTarget,
	initialMessages,
	initialPrompt,
	initiallyInFlight,
	hasConfirmedConversation,
	pluginOwnsDock,
	compacting,
	modeReadOnly,
	error,
	readRecord,
	busyRef,
	pendingRef,
	activeProblemRef,
	textRef,
	composerEditRevision,
	applyText,
	send,
	steer,
	clearError,
	zeroKeys,
	catalog,
	catalogRef,
	catalogRefreshing,
	selectedModel,
	setSetupOpen,
	scrollContextRef,
	submissionMounted,
	submissionLive,
	runSubmission,
	textTarget,
	readyAttachments,
	clearStagedAttachments,
}: {
	chatId: string;
	surfaceTarget?: PluginSurfaceTarget;
	initialMessages: readonly LhMessage[];
	initialPrompt?: string;
	initiallyInFlight?: boolean;
	hasConfirmedConversation: boolean;
	pluginOwnsDock: boolean;
	compacting: boolean;
	modeReadOnly: boolean;
	error: { message: string } | null | undefined;
	readRecord: (opts?: { isCurrent?: () => boolean }) => Promise<unknown>;
	busyRef: RefObject<boolean>;
	pendingRef: RefObject<unknown>;
	activeProblemRef: RefObject<unknown>;
	textRef: MutableRefObject<string>;
	composerEditRevision: RefObject<number>;
	applyText: (v: string) => void;
	send: (
		input: ChatInput,
		onAccepted?: () => void,
		pendingKey?: string,
		onRefused?: () => void,
		onPreview?: () => void,
	) => Promise<boolean>;
	steer: (
		text: string,
		images?: readonly StagedImageData[],
		onAccepted?: () => void,
		onRefused?: () => void,
		onPreview?: () => void,
	) => Promise<boolean>;
	clearError: () => void;
	zeroKeys: boolean;
	catalog: ReturnType<typeof useModelCatalog>["catalog"];
	catalogRef: RefObject<ReturnType<typeof useModelCatalog>["catalog"]>;
	catalogRefreshing: boolean;
	selectedModel: string | undefined;
	setSetupOpen: (open: boolean) => void;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	submissionMounted: RefObject<boolean>;
	submissionLive: RefObject<SubmissionLiveSnapshot>;
	runSubmission: RunSubmissionFn;
	textTarget: () => Extract<PluginSubmissionTarget, { type: "text" }> | undefined;
	readyAttachments: readonly StagedAttachment[];
	clearStagedAttachments: () => void;
}) {
	const draftRef = useRef<string | null>(null);

	const prepareText = (
		supplied?: string,
		openingAccepted?: () => void,
		beforePost?: (captured: string) => boolean,
		openingImages?: readonly StagedImageData[],
		overrideAttachments?: readonly StagedAttachment[],
	) => {
		const target = textTarget();
		if (modeReadOnly || !target || pendingRef.current || pluginOwnsDock || activeProblemRef.current || compacting) {
			return Promise.resolve(false);
		}
		if (!busyRef.current && zeroKeys) {
			setSetupOpen(true);
			return Promise.resolve(false);
		}
		if (!busyRef.current && selectedModelUnavailable(catalog, selectedModel, catalogRefreshing)) {
			openModelPicker();
			return Promise.resolve(false);
		}
		let captured = "";
		let capturedRevision = 0;
		return runSubmission(
			target,
			() => {
				capturedRevision = composerEditRevision.current;
				captured = supplied ?? textRef.current.trim();
				const composed = openingImages?.length
					? { text: captured, images: [...openingImages] }
					: composeTurnWithAttachments(captured, overrideAttachments ?? readyAttachments);
				return { type: "text", content: { text: composed.text, images: composed.images } };
			},
			() =>
				submissionLive.current.ready &&
				!pendingQuestionOf(submissionLive.current.nativeMessages) &&
				!pendingPluginQuestionOf(submissionLive.current.nativeMessages) &&
				!activeProblemOf(submissionLive.current.nativeMessages),
			async (prepared, attempt) => {
				if (prepared.type !== "text") return false;
				if (!prepared.content.text.trim() && !prepared.content.images.length) {
					throw new Error("Message text or images are required. Your input has been kept.");
				}
				if (beforePost && !beforePost(captured)) {
					attempt.cancel();
					return false;
				}
				draftRef.current = captured;
				let clearedOptimistically = false;
				let postAccepted = false;
				const clearIfUnchanged = () => {
					if (composerEditRevision.current === capturedRevision && textRef.current.trim() === captured) {
						applyText("");
						clearedOptimistically = true;
					}
				};
				const preview = () => {
					// Upstream #1510: clear composer synchronously at optimistic preview so the
					// learner never sees stale text lingering across slow network handshakes.
					if (supplied === undefined) clearIfUnchanged();
				};
				const accepted = () => {
					postAccepted = true;
					clearIfUnchanged();
					if (!openingImages?.length) clearStagedAttachments();
					openingAccepted?.();
					attempt.accepted();
				};
				const settled = () => {
					// Roll back optimistically cleared draft if POST failed/refused and user hasn't typed new text.
					if (!postAccepted && clearedOptimistically && textRef.current.trim() === "" && captured) {
						applyText(captured);
					}
					attempt.refused();
				};
				attempt.deliver();
				if (busyRef.current) return steer(prepared.content.text, prepared.content.images, accepted, settled, preview);
				const ok = send(
					{
						type: "text",
						text: prepared.content.text,
						...(prepared.content.images.length ? { images: prepared.content.images.map((image) => ({ ...image })) } : {}),
					},
					accepted,
					undefined,
					settled,
					preview,
				);
				if (typeof window !== "undefined" && window.location.hash.startsWith("#message-")) {
					window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
				}
				scrollContextRef.current?.stageUserTurn({ expectingStream: true, expectNewAnchor: true });
				return ok;
			},
		);
	};

	const { openingDraftRef, openingError, deliverOpeningPrompt } = useChatOpeningAndRefusal({
		chatId,
		surfaceTarget,
		modeReadOnly,
		initialMessages,
		initialPrompt,
		initiallyInFlight,
		hasConfirmedConversation,
		error,
		readRecord,
		clearError,
		textRef,
		draftRef,
		applyText,
		prepareText,
		submissionMounted,
		submissionSurfaceTargetRef: submissionLive,
		catalogRef,
		setSetupOpen,
	});

	return {
		prepareText,
		deliverOpeningPrompt,
		draftRef,
		openingDraftRef,
		openingError,
	};
}
