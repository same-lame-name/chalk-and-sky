"use client";

import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { scheduleOpeningSubmission } from "@/components/plugin-submission-opening";
import { findSurfaceBoundary } from "@/components/plugin-surface-targets";
import { openModelPicker } from "@/components/setup-cta";
import { clearOpeningPrompt, readOpeningPromptEntry, stashOpeningPrompt } from "@/components/opening-prompt";
import {
	initialPromptOwed,
	parseModelsRefusal,
	parseProviderKeyRefusal,
} from "@/components/room/chat-helpers";
import type { useModelCatalog } from "@/components/model-catalog";
import type { LhMessage, PluginSurfaceTarget, StagedImageData } from "@/src/core";

/**
 * Owns frame-0 opening prompt stash/delivery and BYOK/provider-key refusal
 * recovery (restoring the draft and opening setup or the model picker).
 */
export function useChatOpeningAndRefusal({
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
	submissionSurfaceTargetRef,
	catalogRef,
	setSetupOpen,
}: {
	chatId: string;
	surfaceTarget?: PluginSurfaceTarget;
	modeReadOnly: boolean;
	initialMessages: readonly LhMessage[];
	initialPrompt?: string;
	initiallyInFlight?: boolean;
	hasConfirmedConversation: boolean;
	error: { message: string } | null | undefined;
	readRecord: (opts?: { isCurrent?: () => boolean }) => Promise<unknown>;
	clearError: () => void;
	textRef: MutableRefObject<string>;
	draftRef: MutableRefObject<string | null>;
	applyText: (v: string) => void;
	prepareText: (
		supplied?: string,
		openingAccepted?: () => void,
		beforePost?: (captured: string) => boolean,
		openingImages?: readonly StagedImageData[],
	) => Promise<boolean>;
	submissionMounted: RefObject<boolean>;
	submissionSurfaceTargetRef: RefObject<{ surfaceTarget?: PluginSurfaceTarget }>;
	catalogRef: RefObject<ReturnType<typeof useModelCatalog>["catalog"]>;
	setSetupOpen: (open: boolean) => void;
}) {
	const openingDraftRef = useRef<string | null>(null);
	const [openingError, setOpeningError] = useState(false);
	const openingMountedRef = useRef(false);
	useEffect(() => {
		openingMountedRef.current = true;
		return () => {
			openingMountedRef.current = false;
		};
	}, []);

	const deliverOpeningPrompt = (prompt: string, captureNative = false, openingImages?: readonly StagedImageData[]) => {
		let submitted = prompt;
		openingDraftRef.current = prompt;
		if (!stashOpeningPrompt(chatId, prompt, true, openingImages)) {
			applyText(prompt);
			setOpeningError(true);
			return;
		}
		setOpeningError(false);
		draftRef.current = prompt;
		void prepareText(
			captureNative ? undefined : prompt,
			() => {
				clearOpeningPrompt(chatId);
				openingDraftRef.current = null;
				if (draftRef.current === submitted) draftRef.current = null;
			},
			(captured) => {
				submitted = captured;
				openingDraftRef.current = captured;
				const saved = stashOpeningPrompt(chatId, captured, true, openingImages);
				if (!saved) setOpeningError(true);
				return saved;
			},
			openingImages,
		).then((accepted) => {
			if (!accepted && openingMountedRef.current && openingDraftRef.current === prompt && !textRef.current) {
				applyText(prompt);
			}
		});
	};

	const sentInitial = useRef(false);
	useEffect(() => {
		if (sentInitial.current || !surfaceTarget || modeReadOnly) return;
		return scheduleOpeningSubmission(
			() =>
				!sentInitial.current &&
				submissionMounted.current &&
				submissionSurfaceTargetRef.current.surfaceTarget === surfaceTarget &&
				!!findSurfaceBoundary(surfaceTarget),
			() => {
				sentInitial.current = true;
				const entry = readOpeningPromptEntry(chatId);
				const prompt = initialPrompt || entry?.text; // Legacy links still work.
				if (!initialPromptOwed(initialMessages, prompt)) {
					if (initialMessages.some((m) => m.role === "user" || m.role === "assistant")) clearOpeningPrompt(chatId);
					return;
				}
				openingDraftRef.current = prompt!;
				if (entry?.attempted || initiallyInFlight) {
					applyText(prompt!); // Interrupted start: the learner explicitly resends.
					return;
				}
				deliverOpeningPrompt(prompt!, false, entry?.images);
			},
		);
	}, [chatId, initialPrompt, initialMessages, initiallyInFlight, surfaceTarget, modeReadOnly, applyText]);

	useEffect(() => {
		if (!hasConfirmedConversation) return;
		clearOpeningPrompt(chatId);
		const opening = openingDraftRef.current;
		if (opening !== null && textRef.current === opening) applyText("");
		if (draftRef.current === opening) draftRef.current = null;
		openingDraftRef.current = null;
		setOpeningError(false);
	}, [chatId, hasConfirmedConversation, applyText, textRef, draftRef]);

	// BYOK & provider-key refusal recovery: refetch canonical record, restore draft, clear error, open setup/model picker.
	useEffect(() => {
		if (!error) return;
		const missing = parseModelsRefusal(error.message);
		const keyRefused = parseProviderKeyRefusal(error.message);
		if (!missing && !keyRefused) return;
		let cancelled = false;
		void (async () => {
			try {
				await readRecord({ isCurrent: () => !cancelled });
			} catch {
				/* refusal handling still restores the draft on a failed read */
			}
			if (cancelled) return;
			if (draftRef.current !== null) {
				if (!textRef.current) applyText(draftRef.current);
				draftRef.current = null;
			}
			clearError();
			if (keyRefused && catalogRef.current?.providers.some((p) => p.keyPresent)) openModelPicker();
			else setSetupOpen(true);
		})();
		return () => {
			cancelled = true;
		};
	}, [error, chatId, readRecord]);

	return {
		openingDraftRef,
		openingError,
		deliverOpeningPrompt,
	};
}
