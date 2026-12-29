"use client";

/**
 * Compatibility barrel for Chalk & Sky voice dictation.
 * Implementation modules live under `components/platform/`.
 */

export { isDictationActive } from "@/components/dictation-state";

export {
	DEEPGRAM_KEY_ID,
	DICTATION_ACTIVE_ELSEWHERE,
	DICTATION_KEYLESS,
	HEARD_AUDIO_RMS_THRESHOLD,
	METER_CELLS,
	METER_TICK_MS,
	OUTCOME_DISMISS_MS,
	SILENT_MIC_OUTCOME_MIN_MS,
	SILENT_MIC_WARNING_MS,
	WARM_TOKEN_TTL_MS,
	createWarmMinter,
	dictationFieldState,
	dictationSurfaceClass,
	formatDictationElapsed,
	humanizeDictationError,
	isMainDictationDestination,
	joinDictation,
	rmsToMeter,
	scopeDictation,
	type Dictation,
	type DictationDestination,
	type DictationFieldState,
	type DictationOutcome,
	type DictationOutcomeKind,
	type DictationPhase,
	type VoiceMicDictation,
	type WarmMinter,
} from "@/components/platform/dictation-helpers";

export {
	appendToPrimaryInput,
	finishDictation,
	useDictation,
	useDictationTarget,
	usePluginQuestionDictationTarget,
} from "@/components/platform/dictation-transport";

export {
	DictationBar,
	DictationElapsed,
	DictationMicButton,
	DictationStatusPill,
	VoiceMeter,
	VoiceMicControl,
} from "@/components/platform/voice-mic-control";
