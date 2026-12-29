"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSettingsSaved } from "@/components/settings-signal";
import { deepgramListenUrl, type DictationLanguage } from "@/src/core";
import { useDictationLanguage } from "@/components/dictation-preference";
import { setDictationActive } from "@/components/dictation-state";
import { dispatchFocusedPluginShortcut } from "@/components/plugin-input-focus";
import { VOICE } from "@/components/teacher-voice";
import {
	DICTATION_ACTIVE_ELSEWHERE,
	DICTATION_KEYLESS,
	HEARD_AUDIO_RMS_THRESHOLD,
	OUTCOME_DISMISS_MS,
	SILENT_MIC_OUTCOME_MIN_MS,
	ensureAudioGraph,
	humanizeDictationError,
	isMainDictationDestination,
	mintFreshToken,
	readKeylessSuppressed,
	warmTokens,
	writeKeylessSuppressed,
	type Dictation,
	type DictationDestination,
	type DictationOutcome,
	type DictationOutcomeKind,
	type DictationPhase,
} from "./dictation-helpers";

// Mounted controllers do not claim capture. Only start() acquires the single
// window-wide owner, synchronously, before settings/mic/token awaits.
let recordingOwner: symbol | null = null;
let recordingTarget: ((text: string) => unknown) | null = null;
const controllers = new Map<symbol, { primary: boolean; toggle: () => void; cancel: () => void }>();

function toggleGlobalDictation() {
	if (dispatchFocusedPluginShortcut("toggle-dictation")) return;
	for (const controller of controllers.values()) {
		if (controller.primary) {
			controller.toggle();
			return;
		}
	}
}

function cancelGlobalDictation() {
	if (recordingOwner) controllers.get(recordingOwner)?.cancel();
}

function registerController(id: symbol, controller: { primary: boolean; toggle: () => void; cancel: () => void }) {
	if (controllers.size === 0) {
		window.addEventListener("lh:kbd-toggle-dictation", toggleGlobalDictation);
		window.addEventListener("lh:kbd-cancel-dictation", cancelGlobalDictation);
	}
	controllers.set(id, controller);
	return () => {
		controllers.delete(id);
		if (controllers.size === 0) {
			window.removeEventListener("lh:kbd-toggle-dictation", toggleGlobalDictation);
			window.removeEventListener("lh:kbd-cancel-dictation", cancelGlobalDictation);
		}
	};
}

/**
 * Primary-input registry: at most ONE non-composer input can claim the
 * dictation target while mounted (the pending question's answer/thinking field).
 */
let questionTarget: ((text: string) => void | Promise<void>) | null = null;
let composerTarget: ((text: string) => void) | null = null;

/** File references use the same default destination as dictation. */
export function appendToPrimaryInput(text: string): boolean {
	const target = questionTarget ?? composerTarget;
	if (!target) return false;
	target(text);
	return true;
}

let dictationFinisher: (() => Promise<void>) | null = null;

/** Finish the core page's dictation before continuing (see Dictation.finish). */
export function finishDictation(): Promise<void> {
	return dictationFinisher ? dictationFinisher() : Promise.resolve();
}

/** Claim the dictation target for a plugin question while mounted and `claimed` is true. */
export function usePluginQuestionDictationTarget(append: (text: string) => void | Promise<void>, claimed: boolean) {
	useEffect(() => {
		if (!claimed) return;
		questionTarget = append;
		return () => {
			if (questionTarget === append) {
				if (recordingTarget === append) cancelGlobalDictation();
				questionTarget = null;
			}
		};
	}, [append, claimed]);
}

/** Claim the primary dictation target while mounted and `claimed` is true. */
export function useDictationTarget(append: (text: string) => void, claimed: boolean) {
	useEffect(() => {
		if (!claimed) return;
		questionTarget = append;
		return () => {
			if (questionTarget === append) questionTarget = null;
		};
	}, [append, claimed]);
}

/**
 * Shared capture engine with one synchronous window-wide recording owner:
 * AudioWorklet capture + direct Deepgram streaming WebSocket + deferred flush.
 */
export function useDictation({ append, destination = "primary", disabled = false }: {
	append: (text: string) => void;
	/** Explicit destinations never register or consult the core primary target. */
	destination?: "primary" | "explicit";
	disabled?: boolean;
}): Dictation {
	const primary = destination === "primary";
	const owner = useRef(Symbol("dictation")).current;
	const { getLanguage } = useDictationLanguage();
	const [phase, setPhaseState] = useState<DictationPhase>("idle");
	const phaseRef = useRef<DictationPhase>("idle");
	const setPhase = useCallback((next: DictationPhase) => {
		phaseRef.current = next;
		setPhaseState(next);
	}, []);
	const [destinationId, setDestinationId] = useState("main");
	const destinationRef = useRef<DictationDestination | null>(null);
	const disabledRef = useRef(disabled);
	disabledRef.current = disabled;
	const [error, setError] = useState<string | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const startedAtRef = useRef<number | null>(null);
	const [heardAudio, setHeardAudio] = useState(false);
	const heardAudioRef = useRef(false);
	const [reconnecting, setReconnecting] = useState(false);
	const [outcome, setOutcomeState] = useState<DictationOutcome | null>(null);
	const outcomeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const levelRef = useRef(0);
	const peakLevelRef = useRef(0);

	const clearOutcome = useCallback(() => {
		if (outcomeTimerRef.current) {
			clearTimeout(outcomeTimerRef.current);
			outcomeTimerRef.current = null;
		}
		setOutcomeState(null);
	}, []);

	const publishOutcome = useCallback((kind: DictationOutcomeKind, destId: string) => {
		if (outcomeTimerRef.current) {
			clearTimeout(outcomeTimerRef.current);
			outcomeTimerRef.current = null;
		}
		setOutcomeState({ kind, destinationId: destId, at: Date.now() });
		outcomeTimerRef.current = setTimeout(() => {
			outcomeTimerRef.current = null;
			setOutcomeState(null);
		}, OUTCOME_DISMISS_MS[kind]);
	}, []);

	const appendRef = useRef(append);
	appendRef.current = append;
	useEffect(() => {
		if (!primary) return;
		const target = (text: string) => appendRef.current(text);
		composerTarget = target;
		return () => {
			if (composerTarget === target) composerTarget = null;
		};
	}, [primary]);

	const wsRef = useRef<WebSocket | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
	const workletRef = useRef<AudioWorkletNode | null>(null);
	const pendingRef = useRef<ArrayBuffer[]>([]);
	const genRef = useRef(0);
	const safetyRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const reconnectsRef = useRef(0);
	const bufferRef = useRef<string[]>([]);
	const waitersRef = useRef<Array<{ resolve: () => void; reject: (error: unknown) => void }>>([]);
	const appendFailureRef = useRef<{ error: unknown } | null>(null);
	const appendPendingRef = useRef(false);

	const flush = useCallback((): unknown => {
		if (bufferRef.current.length === 0) return;
		const text = bufferRef.current.join(" ");
		bufferRef.current = [];
		return (destinationRef.current?.append ?? appendRef.current)(text);
	}, []);

	const cleanup = useCallback((reason: "normal" | "cancel" | "error" | "dispose" | "flush-timeout" = "normal") => {
		const warmNext = reason !== "dispose";
		const endGen = ++genRef.current;
		const prevPhase = phaseRef.current;
		const runStartedAt = startedAtRef.current;
		const runHeardAudio = heardAudioRef.current;
		const runDestId = destinationRef.current?.id ?? "main";
		const hadBufferedText = bufferRef.current.length > 0;
		let appended: unknown;
		let failure: { error: unknown } | null = appendPendingRef.current
			? { error: new DOMException("Dictation transcript delivery canceled", "AbortError") }
			: null;
		appendPendingRef.current = false;
		try {
			appended = flush();
		} catch (err) {
			failure = { error: err };
		}
		if (!failure && reason === "flush-timeout" && hadBufferedText) {
			// Keep all transcribed text in the input, surface a calm check-it notice,
			// and halt auto-send waiters until the learner reviews (#1497).
			failure = { error: new Error(VOICE.mic.flushTimeoutKeep) };
		}
		if (safetyRef.current) {
			clearTimeout(safetyRef.current);
			safetyRef.current = null;
		}
		pendingRef.current = [];
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
		sourceRef.current?.disconnect();
		sourceRef.current = null;
		workletRef.current?.disconnect();
		workletRef.current = null;
		levelRef.current = 0;
		startedAtRef.current = null;
		setStartedAt(null);
		setReconnecting(false);
		const ws = wsRef.current;
		wsRef.current = null;
		if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
			try {
				ws.close();
			} catch {}
		}
		const complete = (failed: { error: unknown } | null) => {
			if (endGen !== genRef.current) return;
			appendPendingRef.current = false;
			appendFailureRef.current = failed;
			if (failed) setError(failed.error instanceof Error ? failed.error.message : VOICE.mic.transcriptFailed);
			if (recordingOwner === owner) {
				recordingOwner = null;
				recordingTarget = null;
				setDictationActive(false);
			}
			setPhase("idle");
			if (reason !== "dispose") {
				if (failed || reason === "error") {
					clearOutcome();
				} else if (reason === "cancel") {
					if (prevPhase === "recording" || prevPhase === "stopping") {
						publishOutcome("discarded", runDestId);
					} else {
						clearOutcome();
					}
				} else if (hadBufferedText) {
					publishOutcome("inserted", runDestId);
				} else if (runStartedAt !== null) {
					const elapsed = Date.now() - runStartedAt;
					publishOutcome(
						elapsed >= SILENT_MIC_OUTCOME_MIN_MS && !runHeardAudio ? "silent-mic" : "empty",
						runDestId,
					);
				} else {
					clearOutcome();
				}
			}
			for (const waiter of waitersRef.current.splice(0)) {
				if (failed) waiter.reject(failed.error);
				else waiter.resolve();
			}
			if (warmNext && !readKeylessSuppressed()) warmTokens.refresh();
		};
		if (appended && typeof (appended as PromiseLike<unknown>).then === "function") {
			appendPendingRef.current = true;
			setPhase("stopping");
			void Promise.resolve(appended).then(
				() => complete(failure),
				(err: unknown) => complete({ error: err }),
			);
		} else complete(failure);
	}, [clearOutcome, flush, owner, publishOutcome, setPhase]);

	const openSocket = useCallback(
		(gen: number, token: string, language: DictationLanguage) => {
			const ws = new WebSocket(deepgramListenUrl(language), ["bearer", token]);
			wsRef.current = ws;

			ws.addEventListener("open", () => {
				if (gen !== genRef.current) return;
				for (const frame of pendingRef.current) ws.send(frame);
				pendingRef.current = [];
				setReconnecting(false);
				if (startedAtRef.current === null) {
					const now = Date.now();
					startedAtRef.current = now;
					setStartedAt(now);
				}
				setPhase("recording");
			});
			ws.addEventListener("message", (ev) => {
				if (gen !== genRef.current) return;
				let msg: { type?: string; is_final?: boolean; channel?: { alternatives?: Array<{ transcript?: string }> } };
				try {
					msg = JSON.parse(ev.data as string);
				} catch {
					return;
				}
				if (msg.type === "Results") {
					const text = msg.channel?.alternatives?.[0]?.transcript;
					if (msg.is_final && text) {
						bufferRef.current.push(text);
						if (!heardAudioRef.current) {
							heardAudioRef.current = true;
							setHeardAudio(true);
						}
					}
				}
			});
			ws.addEventListener("close", (ev) => {
				if (gen !== genRef.current) return;
				if (ev.code === 1000) {
					cleanup("normal");
					return;
				}
				if (reconnectsRef.current < 1) {
					reconnectsRef.current++;
					setReconnecting(true);
					mintFreshToken()
						.then((t) => {
							if (gen === genRef.current) openSocket(gen, t, language);
						})
						.catch((err: unknown) => {
							if (gen === genRef.current) {
								setError(humanizeDictationError(err, { stage: "socket", hadPartial: bufferRef.current.length > 0 }));
								cleanup("error");
							}
						});
				} else {
					setError(humanizeDictationError(`Deepgram connection lost (${ev.code})`, {
						stage: "socket",
						hadPartial: bufferRef.current.length > 0,
					}));
					cleanup("error");
				}
			});
		},
		[cleanup, setPhase],
	);

	const start = useCallback(async (dest?: DictationDestination) => {
		if (disabledRef.current || phaseRef.current !== "idle") return;
		if (recordingOwner !== null && recordingOwner !== owner) {
			setError(DICTATION_ACTIVE_ELSEWHERE);
			return;
		}
		const target = dest ?? { id: "main", append: primary ? questionTarget ?? appendRef.current : (text: string) => appendRef.current(text) };
		destinationRef.current = target;
		setDestinationId(target.id);
		recordingOwner = owner;
		recordingTarget = target.append;
		setDictationActive(true);
		setError(null);
		clearOutcome();
		levelRef.current = 0;
		peakLevelRef.current = 0;
		startedAtRef.current = null;
		setStartedAt(null);
		heardAudioRef.current = false;
		setHeardAudio(false);
		setReconnecting(false);
		appendFailureRef.current = null;
		setPhase("connecting");
		reconnectsRef.current = 0;
		bufferRef.current = [];
		pendingRef.current = [];
		const gen = ++genRef.current;
		let language: DictationLanguage;
		try {
			language = await getLanguage();
		} catch (e) {
			if (gen !== genRef.current) return;
			setError(e instanceof Error ? e.message : "Dictation language unavailable");
			cleanup("error");
			return;
		}
		if (gen !== genRef.current) return;

		if (readKeylessSuppressed()) {
			try {
				await warmTokens.mint();
			} catch (e) {
				if (gen !== genRef.current) return;
				setError(humanizeDictationError(e, { stage: "token" }));
				cleanup("error");
				return;
			}
		}

		const tokenPromise = warmTokens.mint();
		tokenPromise.catch(() => {});
		const micPromise = navigator.mediaDevices.getUserMedia({
			audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		});
		let stream: MediaStream;
		try {
			stream = await micPromise;
			if (gen !== genRef.current) {
				for (const track of stream.getTracks()) track.stop();
				return;
			}
			streamRef.current = stream;

			const { ctx, module } = ensureAudioGraph();
			await module;
			if (ctx.state === "suspended") await ctx.resume();
			if (gen !== genRef.current) return;

			const worklet = new AudioWorkletNode(ctx, "pcm-capture");
			workletRef.current = worklet;
			worklet.port.onmessage = (e) => {
				if (gen !== genRef.current) return;
				const msg = e.data as { type: string; rms?: number; buffer?: ArrayBuffer };
				if (msg.type === "level") {
					const rms = msg.rms ?? 0;
					levelRef.current = rms;
					if (rms > peakLevelRef.current) peakLevelRef.current = rms;
					if (!heardAudioRef.current && rms >= HEARD_AUDIO_RMS_THRESHOLD) {
						heardAudioRef.current = true;
						setHeardAudio(true);
					}
				} else if (msg.type === "audio") {
					const ws = wsRef.current;
					if (ws && ws.readyState === WebSocket.OPEN) ws.send(msg.buffer!);
					else {
						pendingRef.current.push(msg.buffer!);
						if (pendingRef.current.length > 256) pendingRef.current.shift();
					}
				}
			};
			const source = ctx.createMediaStreamSource(stream);
			sourceRef.current = source;
			source.connect(worklet);
			worklet.connect(ctx.destination);
		} catch (e) {
			if (gen !== genRef.current) return;
			let tokenKeyless = false;
			try {
				await tokenPromise;
			} catch (tokenErr) {
				if (humanizeDictationError(tokenErr, { stage: "token" }) === DICTATION_KEYLESS) {
					tokenKeyless = true;
				}
			}
			if (gen !== genRef.current) return;
			setError(tokenKeyless ? DICTATION_KEYLESS : humanizeDictationError(e, { stage: "mic" }));
			cleanup("error");
			return;
		}
		if (gen !== genRef.current) return;
		let token: string;
		try {
			token = await tokenPromise;
		} catch (e) {
			if (gen !== genRef.current) return;
			setError(humanizeDictationError(e, { stage: "token" }));
			cleanup("error");
			return;
		}
		if (gen !== genRef.current) return;
		openSocket(gen, token, language);
	}, [openSocket, cleanup, clearOutcome, getLanguage, owner, primary, setPhase]);

	const stop = useCallback(() => {
		const gen = genRef.current;
		if (phaseRef.current !== "recording" && phaseRef.current !== "connecting") return;
		setPhase("stopping");

		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
		sourceRef.current?.disconnect();
		sourceRef.current = null;
		workletRef.current?.disconnect();
		workletRef.current = null;

		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) {
			try {
				ws.send(JSON.stringify({ type: "CloseStream" }));
			} catch {
				cleanup("normal");
				return;
			}
			safetyRef.current = setTimeout(() => {
				if (gen === genRef.current) cleanup("flush-timeout");
			}, 3000);
		} else {
			cleanup("normal");
		}
	}, [cleanup, setPhase]);

	const cancel = useCallback(() => {
		if (phaseRef.current === "idle") return;
		bufferRef.current = [];
		cleanup("cancel");
	}, [cleanup]);

	const finishCurrent = useCallback((): Promise<void> => {
		return new Promise((resolve, reject) => {
			if (phaseRef.current === "idle") {
				if (appendFailureRef.current) reject(appendFailureRef.current.error);
				else resolve();
				return;
			}
			waitersRef.current.push({ resolve, reject });
			if (phaseRef.current === "recording" || phaseRef.current === "connecting") stop();
		});
	}, [stop]);

	const finishFor = useCallback((id: string) => destinationRef.current?.id === id ? finishCurrent() : Promise.resolve(), [finishCurrent]);
	const finish = useCallback(() => isMainDictationDestination(destinationRef.current?.id ?? "") ? finishCurrent() : Promise.resolve(), [finishCurrent]);

	useEffect(() => {
		if (!primary) return;
		dictationFinisher = finish;
		return () => {
			if (dictationFinisher === finish) dictationFinisher = null;
		};
	}, [finish, primary]);

	const toggleFor = useCallback((dest?: DictationDestination) => {
		if (phaseRef.current === "idle") void start(dest);
		else if (phaseRef.current === "recording" || phaseRef.current === "connecting") stop();
	}, [start, stop]);
	const toggle = useCallback(() => toggleFor(), [toggleFor]);

	useSettingsSaved((section) => {
		if (section === "keys") {
			writeKeylessSuppressed(false);
			warmTokens.refresh();
		}
	});

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let idleId: number | undefined;
		const runWarm = () => {
			if (!readKeylessSuppressed()) void warmTokens.mint().catch(() => {});
		};
		if (!readKeylessSuppressed()) {
			if (typeof window !== "undefined" && "requestIdleCallback" in window) {
				idleId = (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
					.requestIdleCallback(runWarm, { timeout: 1800 });
			} else {
				timer = setTimeout(runWarm, 1200);
			}
		}
		return () => {
			if (timer) clearTimeout(timer);
			if (idleId !== undefined && typeof window !== "undefined" && "cancelIdleCallback" in window) {
				(window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
			}
			if (outcomeTimerRef.current) {
				clearTimeout(outcomeTimerRef.current);
				outcomeTimerRef.current = null;
			}
			bufferRef.current = [];
			cleanup("dispose");
		};
	}, [cleanup]);

	useEffect(() => registerController(owner, { primary, toggle, cancel }), [owner, primary, toggle, cancel]);

	return {
		phase,
		destinationId,
		toggleFor,
		finishFor,
		error,
		levelRef,
		peakLevelRef,
		startedAt,
		heardAudio,
		reconnecting,
		outcome,
		active: phase !== "idle",
		toggle,
		stop,
		finish,
		cancel,
		clearError: () => setError(null),
		clearOutcome,
	};
}
