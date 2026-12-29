"use client";

import { VOICE } from "@/components/teacher-voice";
import {
	readSessionPrefRaw,
	SESSION_PREF_KEYS,
	writeSessionPrefRaw,
} from "./client-prefs";

/** Meter tuning constants. */
const METER_FLOOR_DB = -50;
const METER_CEILING_DB = -10;
export const METER_TICK_MS = 60;
/** Rolling history: 48 cells × 60ms ≈ 2.9s of recent loudness. */
export const METER_CELLS = 48;
/** Minimum linear RMS (~ -48 dB) considered real microphone audio. */
export const HEARD_AUDIO_RMS_THRESHOLD = 0.004;
/** Live silence duration before surfacing a gentle muted-mic advisory. */
export const SILENT_MIC_WARNING_MS = 2500;
/** Minimum live recording duration before an unheard empty run reports silent-mic. */
export const SILENT_MIC_OUTCOME_MIN_MS = 1500;

export type DictationOutcomeKind = "inserted" | "empty" | "silent-mic" | "discarded";

export interface DictationOutcome {
	kind: DictationOutcomeKind;
	destinationId: string;
	at: number;
}

export const OUTCOME_DISMISS_MS: Record<DictationOutcomeKind, number> = {
	inserted: 700,
	discarded: 1400,
	empty: 2200,
	"silent-mic": 3500,
};

/** The Deepgram key's id in the keys store (env-var name). */
export const DEEPGRAM_KEY_ID = "DEEPGRAM_API_KEY";

/** Short client-authored keyless error recognized by Settings deep-links. */
export const DICTATION_KEYLESS = "Dictation needs a Deepgram key";
export const DICTATION_ACTIVE_ELSEWHERE = "Dictation is active elsewhere";

export type DictationPhase = "idle" | "connecting" | "recording" | "stopping";

export interface DictationDestination {
	id: string;
	append: (text: string) => void | Promise<void>;
}

/** True when a dictation destination belongs to the main board/prompt flow (not a side:* thread). */
export function isMainDictationDestination(id: string): boolean {
	return id === "main" || id.startsWith("main:");
}

export type Dictation = {
	phase: DictationPhase;
	/** One shared recorder; an explicit side destination never claims the main input. */
	destinationId: string;
	blocked?: boolean;
	toggleFor: (destination: DictationDestination) => void;
	finishFor: (destinationId: string) => Promise<void>;
	/** Terminal-state explanation (cleared on next start). */
	error: string | null;
	/** Latest observed RMS, 0..1 — sampled by the meter's own tick, never reset. */
	levelRef: { current: number };
	/** Maximum RMS observed during the current run (0..1). */
	peakLevelRef?: { current: number };
	/** Epoch ms when the current run entered live recording; null otherwise. */
	startedAt?: number | null;
	/** True once real audio (RMS >= threshold) or a transcript arrives in this run. */
	heardAudio?: boolean;
	/** True while the one-shot abnormal-close socket reconnect is in flight. */
	reconnecting?: boolean;
	/** Self-dismissing post-run outcome for closure feedback. */
	outcome?: DictationOutcome | null;
	/** Not idle — from the click until the stop completes (optimistic window). */
	active: boolean;
	toggle: () => void;
	stop: () => void;
	finish: () => Promise<void>;
	cancel: () => void;
	clearError: () => void;
	clearOutcome?: () => void;
};

/** Minimal dictation slice accepted by VoiceMicControl (full Dictation or scoped/partial). */
export type VoiceMicDictation = Pick<Dictation, "phase" | "active" | "error" | "toggle"> &
	Partial<Omit<Dictation, "phase" | "active" | "error" | "toggle">>;

export type DictationFieldState = "idle" | "listening" | "transcribing" | "arrived";

/** Derive a field container's visual dictation state from a scoped Dictation handle. */
export function dictationFieldState(dictation: VoiceMicDictation | undefined): DictationFieldState {
	if (!dictation) return "idle";
	if (dictation.active) return dictation.phase === "stopping" ? "transcribing" : "listening";
	if (dictation.outcome?.kind === "inserted") return "arrived";
	return "idle";
}

/** Shared container classes for active listening/transcribing ring and arrival settle. */
export function dictationSurfaceClass(dictation: VoiceMicDictation | undefined): string {
	const state = dictationFieldState(dictation);
	if (state === "listening" || state === "transcribing") {
		return "border-[var(--ink)]/55 focus-within:border-[var(--ink)]/55";
	}
	if (state === "arrived") return "lh-dictation-arrived";
	return "";
}

/** Format elapsed recording milliseconds as M:SS for tabular-nums display. */
export function formatDictationElapsed(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return "0:00";
	const totalSec = Math.floor(ms / 1000);
	const mins = Math.floor(totalSec / 60);
	const secs = totalSec % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Translate raw browser/WebSocket/token errors into calm classroom copy. */
export function humanizeDictationError(
	raw: unknown,
	opts?: { hadPartial?: boolean; stage?: "mic" | "token" | "socket" },
): string {
	if (raw === DICTATION_KEYLESS || (raw instanceof Error && raw.message === DICTATION_KEYLESS)) {
		return DICTATION_KEYLESS;
	}
	if (raw instanceof DOMException) {
		if (raw.name === "NotAllowedError" || raw.name === "SecurityError") return VOICE.mic.permissionDenied;
		if (raw.name === "NotFoundError" || raw.name === "NotReadableError" || raw.name === "AbortError") {
			return VOICE.mic.micUnavailable;
		}
	}
	if (opts?.stage === "socket") {
		return opts.hadPartial ? VOICE.mic.connectionDroppedKept : VOICE.mic.connectionDropped;
	}
	if (opts?.stage === "token") {
		return VOICE.mic.connectionDropped;
	}
	if (raw instanceof Error && raw.message.trim().length > 0) {
		if (/deepgram|websocket|token route/i.test(raw.message)) {
			return opts?.hadPartial ? VOICE.mic.connectionDroppedKept : VOICE.mic.connectionDropped;
		}
		return raw.message;
	}
	if (typeof raw === "string" && raw.trim().length > 0) {
		if (/deepgram|websocket|token route/i.test(raw)) {
			return opts?.hadPartial ? VOICE.mic.connectionDroppedKept : VOICE.mic.connectionDropped;
		}
		return raw;
	}
	return opts?.stage === "mic" ? VOICE.mic.micUnavailable : VOICE.mic.connectionDropped;
}

/** RMS (0..1) -> normalized 0..1 across the audible dB window. */
export function rmsToMeter(rms: number): number {
	if (rms <= 0) return 0;
	const db = 20 * Math.log10(rms);
	const t = (db - METER_FLOOR_DB) / (METER_CEILING_DB - METER_FLOOR_DB);
	return Math.max(0, Math.min(1, t));
}

/** Join a dictated final onto the current text (shared separator rule). */
export function joinDictation(current: string, final: string): string {
	return current ? current.replace(/\s+$/, "") + " " + final : final;
}

/**
 * Scope one shared `Dictation` engine to a specific input destination
 * (`side:t1`, `main:question`, `main:practice`, `main:reading-thinking`).
 */
export function scopeDictation(
	dictation: Dictation,
	destination: DictationDestination,
	options?: { fallbackClaimed?: boolean },
): Dictation {
	const fallbackClaimed = Boolean(options?.fallbackClaimed);
	const matchesId = (id: string | undefined) =>
		id === destination.id || (fallbackClaimed && id === "main");
	const owns = matchesId(dictation.destinationId);
	const ownsOutcome = dictation.outcome ? matchesId(dictation.outcome.destinationId) : false;
	return {
		...dictation,
		destinationId: destination.id,
		phase: owns ? dictation.phase : "idle",
		active: owns && dictation.active,
		blocked: Boolean(dictation.blocked || (!owns && dictation.active)),
		error: owns ? dictation.error : null,
		startedAt: owns ? (dictation.startedAt ?? null) : null,
		heardAudio: owns ? Boolean(dictation.heardAudio) : false,
		reconnecting: owns ? Boolean(dictation.reconnecting) : false,
		outcome: ownsOutcome ? (dictation.outcome ?? null) : null,
		toggle: () => dictation.toggleFor(destination),
		stop: () => {
			if (owns) dictation.stop();
		},
		cancel: () => {
			if (owns) dictation.cancel();
		},
		finish: () => (owns ? dictation.finishFor(dictation.destinationId) : Promise.resolve()),
		clearError: () => {
			if (owns) dictation.clearError();
		},
		clearOutcome: () => {
			if (ownsOutcome) dictation.clearOutcome?.();
		},
	};
}

// ─── Token warm-up & persistent AudioContext ───────────────────────────────

let keylessWarmSuppressed = false;

export function readKeylessSuppressed(): boolean {
	if (keylessWarmSuppressed) return true;
	if (readSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless) === "1") {
		keylessWarmSuppressed = true;
		return true;
	}
	return false;
}

export function writeKeylessSuppressed(suppressed: boolean): void {
	keylessWarmSuppressed = suppressed;
	writeSessionPrefRaw(SESSION_PREF_KEYS.sttKeyless, suppressed ? "1" : null);
}

export async function mintFreshToken(): Promise<string> {
	const res = await fetch("/api/stt/token?warm=1");
	const data = (await res.json()) as { token?: string; available?: boolean; message?: string };
	if (data.available === false) {
		writeKeylessSuppressed(true);
		throw new Error(DICTATION_KEYLESS);
	}
	if (!res.ok || !data.token) {
		if (res.status === 503) {
			writeKeylessSuppressed(true);
			throw new Error(DICTATION_KEYLESS);
		}
		throw new Error(data.message ?? `token route ${res.status}`);
	}
	writeKeylessSuppressed(false);
	return data.token;
}

export const WARM_TOKEN_TTL_MS = 3 * 60_000;

export type WarmMinter = { mint: () => Promise<string>; refresh: () => void };

export function createWarmMinter(
	mint: () => Promise<string>,
	now: () => number = Date.now,
	ttlMs: number = WARM_TOKEN_TTL_MS,
): WarmMinter {
	let warm: { p: Promise<string>; at: number; inFlight: boolean } | null = null;
	const m: WarmMinter = {
		mint: () => {
			if (!warm || now() - warm.at > ttlMs) {
				const entry = { p: null as unknown as Promise<string>, at: now(), inFlight: true };
				entry.p = mint()
					.then((token) => {
						entry.inFlight = false;
						return token;
					})
					.catch((e: unknown) => {
						entry.inFlight = false;
						if (warm === entry) warm = null;
						throw e;
					});
				warm = entry;
			}
			return warm.p;
		},
		refresh: () => {
			if (warm?.inFlight) return;
			warm = null;
			m.mint().catch(() => {});
		},
	};
	return m;
}

export const warmTokens = createWarmMinter(mintFreshToken);

let sharedCtx: AudioContext | null = null;
let workletModule: Promise<void> | null = null;

export function ensureAudioGraph(): { ctx: AudioContext; module: Promise<void> } {
	if (!sharedCtx) sharedCtx = new AudioContext({ sampleRate: 16000 });
	if (!workletModule) {
		workletModule = sharedCtx.audioWorklet.addModule("/worklets/pcm-capture.js").catch((e: unknown) => {
			workletModule = null;
			throw e;
		});
	}
	return { ctx: sharedCtx, module: workletModule };
}
