"use client";

import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import {
	isMainDictationDestination,
	joinDictation,
	useDictation,
	type Dictation,
} from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";

/**
 * Classroom field cycling (`useFieldCycle`) and scoped main-session dictation
 * (`useDictation`), including post-dictation focus return to the bare composer.
 */
export function useChatDictation({
	pluginOwnsDock,
	pluginMicAvailable,
	textRef,
	applyText,
	clearComposerOutcomeRef,
	composerInputRef,
	controller,
}: {
	pluginOwnsDock: boolean;
	pluginMicAvailable: boolean;
	textRef: RefObject<string>;
	applyText: (v: string) => void;
	clearComposerOutcomeRef: MutableRefObject<(() => void) | undefined>;
	composerInputRef: RefObject<HTMLDivElement | null>;
	controller: InteractionLayersController | null;
}) {
	const cycleChatFields = useCallback((): readonly HTMLElement[] => {
		const pick = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
		return [
			...pick('[data-testid="reading-thinking-field"] [data-file-path-input]'),
			...pick('[data-testid="question-dock"] [data-file-path-input]'),
			...pick('[data-testid="plugin-question-dock"] [data-file-path-input]'),
			...pick('[data-testid="practice-dock"] [data-file-path-input]'),
			...pick('[data-testid="composer"] [data-file-path-input]'),
		];
	}, []);
	useFieldCycle(cycleChatFields);

	const recording = useDictation({
		append: (t) => {
			if (!pluginOwnsDock) applyText(joinDictation(textRef.current, t));
		},
		disabled: pluginOwnsDock && !pluginMicAvailable,
	});
	const mainDictationActive = isMainDictationDestination(recording.destinationId);
	const mainDictationOutcome =
		recording.outcome && isMainDictationDestination(recording.outcome.destinationId) ? recording.outcome : null;

	const dictation: Dictation = {
		...recording,
		phase: mainDictationActive ? recording.phase : "idle",
		active: mainDictationActive && recording.active,
		error: mainDictationActive ? recording.error : null,
		blocked: !mainDictationActive && recording.active,
		startedAt: mainDictationActive ? recording.startedAt : null,
		heardAudio: mainDictationActive ? recording.heardAudio : false,
		reconnecting: mainDictationActive ? recording.reconnecting : false,
		outcome: mainDictationOutcome,
		clearOutcome: () => {
			if (mainDictationOutcome) recording.clearOutcome?.();
		},
	};
	clearComposerOutcomeRef.current = dictation.clearOutcome;

	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (
				!document.activeElement?.closest('[data-testid="side-thread"]') &&
				isInteractionScopeEligible(composerInputRef.current, controller)
			) {
				composerInputRef.current!.focus();
			}
		}
	}, [dictation.active, composerInputRef, controller]);

	return {
		cycleChatFields,
		recording,
		dictation,
	};
}
