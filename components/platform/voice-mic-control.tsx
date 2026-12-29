"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRightIcon, MicIcon, SquareIcon, XIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { VOICE } from "@/components/teacher-voice";
import {
	DEEPGRAM_KEY_ID,
	DICTATION_KEYLESS,
	METER_CELLS,
	METER_TICK_MS,
	SILENT_MIC_WARNING_MS,
	formatDictationElapsed,
	readKeylessSuppressed,
	rmsToMeter,
	scopeDictation,
	type Dictation,
	type DictationDestination,
	type DictationOutcome,
	type VoiceMicDictation,
} from "./dictation-helpers";

/** Fires once when live recording stays silent past SILENT_MIC_WARNING_MS; resets on audio or stop. */
function useSilentMicWarning(
	activeRecording: boolean,
	startedAt: number | null | undefined,
	heardAudio: boolean | undefined,
): boolean {
	const [warn, setWarn] = useState(() =>
		Boolean(activeRecording && !heardAudio && startedAt != null && Date.now() - startedAt >= SILENT_MIC_WARNING_MS),
	);
	useEffect(() => {
		if (!activeRecording || heardAudio || startedAt == null) {
			setWarn(false);
			return;
		}
		const remaining = SILENT_MIC_WARNING_MS - (Date.now() - startedAt);
		if (remaining <= 0) {
			setWarn(true);
			return;
		}
		setWarn(false);
		const timer = setTimeout(() => setWarn(true), remaining);
		return () => clearTimeout(timer);
	}, [activeRecording, startedAt, heardAudio]);
	return Boolean(activeRecording && !heardAudio && warn);
}

/** Local 250ms elapsed clock (M:SS, tabular-nums) — never re-renders parent pages. */
export function DictationElapsed({
	startedAt,
	className,
}: {
	startedAt: number | null | undefined;
	className?: string;
}) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (startedAt == null) return;
		setNow(Date.now());
		const id = setInterval(() => setNow(Date.now()), 250);
		return () => clearInterval(id);
	}, [startedAt]);
	const elapsed = startedAt != null ? Math.max(0, now - startedAt) : 0;
	return (
		<span data-testid="dictation-elapsed" className={cn("lh-data text-xs leading-none", className)}>
			{formatDictationElapsed(elapsed)}
		</span>
	);
}

/** Real-physics 3-bar microphone level meter driven by AudioWorklet RMS frames sampled every 60ms. */
export function VoiceMeter({
	levelRef,
	active,
	caution = false,
	size = "default",
	testId = "voice-meter",
}: {
	levelRef?: { current: number };
	active: boolean;
	caution?: boolean;
	size?: "default" | "sm" | "compact";
	testId?: string;
}) {
	const [level, setLevel] = useState(0);
	useEffect(() => {
		if (!active) {
			setLevel(0);
			return;
		}
		const id = setInterval(() => setLevel(rmsToMeter(levelRef?.current ?? 0)), METER_TICK_MS);
		return () => clearInterval(id);
	}, [active, levelRef]);
	const maxLift = size === "default" ? 12 : 10;
	return (
		<span
			data-testid={testId}
			role="meter"
			aria-label="Microphone input level"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(level * 100)}
			className={cn(
				"inline-flex shrink-0 items-center gap-[2px]",
				size === "default" ? "h-4" : "h-3.5",
				caution ? "text-[var(--caution)]" : "text-[var(--ink)]",
			)}
		>
			{[0.6, 1, 0.6].map((scale, index) => (
				<span
					key={index}
					aria-hidden="true"
					className="lh-voice-bar w-[2px] rounded-full bg-current"
					style={{
						"--lh-bar-scale": String(Math.max(0.15, Math.min(1, (2 + maxLift * scale * level) / 14))),
						opacity: 0.45 + 0.55 * level,
					} as CSSProperties}
				/>
			))}
		</span>
	);
}

function outcomeWhisper(outcome: DictationOutcome | null | undefined): { label: string; tone: "neutral" | "caution" } | null {
	if (!outcome) return null;
	if (outcome.kind === "empty") return { label: VOICE.mic.nothingHeard, tone: "neutral" };
	if (outcome.kind === "silent-mic") return { label: VOICE.mic.micSilent, tone: "caution" };
	if (outcome.kind === "discarded") return { label: VOICE.mic.discarded, tone: "neutral" };
	return null;
}

/** Full-width dictation strip used by plugin controls (`PluginDictationControl`). */
export function DictationBar({ dictation, disabled = false }: { dictation: Dictation; disabled?: boolean }) {
	const { phase, error, levelRef, toggle, cancel, active, clearError, blocked, startedAt, heardAudio, reconnecting, outcome } = dictation;
	const { open: openSettings } = useSettingsDialog();
	const keyless = error === DICTATION_KEYLESS;
	const silentWarning = useSilentMicWarning(active && phase === "recording", startedAt, heardAudio);
	const cautionTone = Boolean(reconnecting || silentWarning);
	const whisper = !active && !error ? outcomeWhisper(outcome) : null;
	const [levels, setLevels] = useState<number[]>(() => new Array(METER_CELLS).fill(0));
	const [cellCount, setCellCount] = useState(METER_CELLS);
	const meterRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!active) return;
		setLevels(new Array(METER_CELLS).fill(0));
		const id = setInterval(() => {
			setLevels((ring) => {
				const next = ring.slice(1);
				next.push(rmsToMeter(levelRef.current));
				return next;
			});
		}, METER_TICK_MS);
		return () => clearInterval(id);
	}, [active, levelRef]);

	useEffect(() => {
		if (!active) return;
		const el = meterRef.current;
		if (!el) return;
		const fit = () => {
			const w = el.clientWidth;
			setCellCount(Math.max(8, Math.min(METER_CELLS, Math.floor(w / 4))));
		};
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(el);
		return () => ro.disconnect();
	}, [active]);

	if (!active) {
		const idleLabel = error ? (keyless ? VOICE.mic.keylessAction : error) : whisper ? whisper.label : VOICE.mic.idleTooltip;
		return (
			<Hint
				label={error ? (keyless ? VOICE.mic.keylessAction : error) : VOICE.mic.idleTooltip}
				action={error ? undefined : "toggle-dictation"}
				side="top"
			>
				<button
					type="button"
					onClick={() => {
						if (keyless) {
							clearError();
							openSettings("keys", DEEPGRAM_KEY_ID);
						} else {
							toggle();
						}
					}}
					disabled={disabled || blocked}
					aria-label={error ? `Dictation failed: ${error}` : "Start dictation"}
					data-testid="dictation-toggle"
					className={cn(
						"flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 font-ui text-xs transition-colors disabled:cursor-default disabled:opacity-40",
						error
							? "border-[var(--line)] bg-[var(--board-raised)] text-[var(--miss)] hover:border-[var(--line-strong)]"
							: whisper?.tone === "caution"
								? "border-[var(--caution)]/45 bg-[var(--board-raised)] text-[var(--caution)]"
								: "border-[var(--line)] bg-[var(--board-raised)] text-[var(--dust)] hover:border-[var(--line-strong)] hover:text-[var(--chalk)]",
					)}
				>
					<MicIcon aria-hidden="true" className="size-3.5 shrink-0" />
					<span className="max-w-full truncate">{idleLabel}</span>
				</button>
			</Hint>
		);
	}

	const isStopping = phase === "stopping";
	const isConnecting = phase === "connecting";

	return (
		<div
			className={cn(
				"flex h-7 w-full min-w-0 items-center gap-2 rounded-md border px-1.5 transition-colors",
				cautionTone
					? "border-[var(--caution)]/50 bg-[color-mix(in_oklab,var(--caution)_12%,var(--board-raised))] text-[var(--caution)]"
					: "border-[var(--ink)]/45 bg-[var(--ink-wash)] text-[var(--ink)]",
			)}
			data-testid="dictation-bar"
			data-mic-phase={phase}
		>
			<Hint label={isStopping ? VOICE.mic.transcribing : isConnecting ? VOICE.mic.opening : VOICE.mic.finishTooltip} side="top">
				<button
					type="button"
					onClick={toggle}
					disabled={isStopping}
					aria-label={isStopping ? VOICE.mic.transcribing : isConnecting ? VOICE.mic.openingAria : VOICE.mic.finishAria}
					aria-busy={isConnecting || isStopping ? true : undefined}
					data-testid="dictation-toggle"
					className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded px-1.5 font-ui text-xs font-medium text-current transition-colors hover:bg-[var(--ink)]/10 disabled:cursor-default"
				>
					{isConnecting || isStopping ? (
						<BrailleSpinner decorative className="h-3 text-current" />
					) : (
						<SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
					)}
					<span>{isStopping ? VOICE.mic.transcribing : isConnecting ? VOICE.mic.opening : reconnecting ? VOICE.mic.reconnecting : "Finish"}</span>
				</button>
			</Hint>
			{phase === "recording" && <DictationElapsed startedAt={startedAt} className="shrink-0 text-current" />}
			<div ref={meterRef} className="flex h-4 min-w-0 flex-1 items-center gap-[2px]" data-testid="dictation-meter">
				{levels.slice(-cellCount).map((v, i) => (
					<span
						key={i}
						className="min-w-0 flex-1 rounded-full bg-current/70"
						style={{ height: `${2 + Math.round(v * 12)}px` }}
					/>
				))}
			</div>
			<span aria-hidden="true" className={cn("h-3.5 w-px shrink-0", cautionTone ? "bg-[var(--caution)]/30" : "bg-[var(--ink)]/20")} />
			<Hint label={VOICE.mic.discardTooltip} side="top">
				<button
					type="button"
					onClick={cancel}
					aria-label={VOICE.mic.discardAria}
					data-testid="dictation-discard"
					className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-current/75 transition-colors hover:bg-[var(--miss)]/15 hover:text-[var(--miss)]"
				>
					<XIcon aria-hidden="true" className="size-3" />
				</button>
			</Hint>
		</div>
	);
}

/**
 * Canonical centralized voice instrument rendered inside every classroom input:
 * idle -> MicIcon button; connecting -> Opening… capsule + Abort;
 * recording -> Split --ink capsule with VoiceMeter, clock, Finish & Discard;
 * stopping -> Transcribing… capsule + Cancel.
 */
export function VoiceMicControl({
	dictation,
	disabled = false,
	destination,
	fallbackClaimed = false,
	size = "default",
	testId = "dictation-toggle",
	meterTestId = "voice-meter",
	showInlineFeedback = true,
	idleAriaLabel,
	activeAriaLabel,
}: {
	dictation: VoiceMicDictation;
	disabled?: boolean;
	destination?: DictationDestination;
	fallbackClaimed?: boolean;
	size?: "default" | "sm" | "compact";
	testId?: string;
	meterTestId?: string;
	showInlineFeedback?: boolean;
	idleAriaLabel?: string;
	activeAriaLabel?: string;
}) {
	const scoped: VoiceMicDictation =
		destination && dictation.toggleFor
			? scopeDictation(dictation as Dictation, destination, { fallbackClaimed })
			: dictation;
	const { phase, error, toggle, active, clearError, blocked, levelRef, startedAt, heardAudio, reconnecting, outcome, cancel } = scoped;
	const { open: openSettings } = useSettingsDialog();
	const keyless = error === DICTATION_KEYLESS || (!active && !error && readKeylessSuppressed());
	const isDefault = size === "default";
	const isCompact = size === "compact";
	const isConnecting = active && phase === "connecting";
	const isRecording = active && phase === "recording";
	const isStopping = active && phase === "stopping";
	const silentWarning = useSilentMicWarning(isRecording, startedAt, heardAudio);
	const cautionTone = Boolean(active && (reconnecting || silentWarning));
	const whisper = !active && showInlineFeedback ? outcomeWhisper(outcome) : null;

	const primaryHint = isStopping
		? VOICE.mic.transcribing
		: isConnecting
			? VOICE.mic.opening
			: isRecording
				? reconnecting
					? VOICE.mic.reconnecting
					: silentWarning
						? VOICE.mic.listeningNoAudioTooltip
						: VOICE.mic.finishTooltip
				: blocked
					? VOICE.mic.activeElsewhere
					: keyless
						? "Set up voice dictation (Deepgram)"
						: error ?? VOICE.mic.idleTooltip;

	const primaryAriaLabel = isStopping
		? VOICE.mic.transcribing
		: isConnecting
			? VOICE.mic.openingAria
			: isRecording
				? activeAriaLabel ?? VOICE.mic.finishAria
				: blocked
					? VOICE.mic.activeElsewhere
					: keyless
						? "Set up voice dictation"
						: error
							? `Dictation failed: ${error}`
							: idleAriaLabel ?? VOICE.mic.idleTooltip;

	const srAnnouncement = isConnecting
		? VOICE.mic.openingAria
		: isRecording && reconnecting
			? VOICE.mic.reconnecting
			: isRecording && silentWarning
				? VOICE.mic.listeningNoAudio
				: isStopping
					? VOICE.mic.transcribing
					: !active && outcome?.kind === "inserted"
						? VOICE.mic.insertedSr
						: !active && whisper
							? whisper.label
							: "";

	return (
		<span className="inline-flex shrink-0 items-center gap-1.5">
			{whisper && (
				<span
					data-testid={`${testId}-whisper`}
					className={cn(
						"inline-flex items-center rounded-full border px-2 py-0.5 font-ui text-xs font-medium whitespace-nowrap",
						whisper.tone === "caution"
							? "border-[var(--caution)]/45 bg-[var(--board-raised)] text-[var(--caution)]"
							: "border-[var(--line)] bg-[var(--board-raised)] text-[var(--dust)]",
					)}
				>
					{whisper.label}
				</span>
			)}
			<span
				role={active ? "group" : undefined}
				aria-label={active ? "Voice dictation active" : undefined}
				data-mic-phase={active ? phase : "idle"}
				className={cn(
					"inline-flex shrink-0 items-center transition-colors duration-[var(--lh-dur-micro)]",
					active &&
						cn(
							isDefault ? "h-9 rounded-[10px]" : "h-7 rounded-lg",
							"border",
							cautionTone
								? "border-[var(--caution)]/55 bg-[color-mix(in_oklab,var(--caution)_14%,var(--board-raised))] text-[var(--caution)]"
								: "border-[var(--ink)]/45 bg-[var(--ink-wash)] text-[var(--ink)]",
						),
				)}
			>
				<Hint
					label={primaryHint}
					action={!destination && !error && !blocked && (phase === "idle" || isRecording) ? "toggle-dictation" : undefined}
					side="top"
				>
					<button
						type="button"
						data-testid={testId}
						aria-label={primaryAriaLabel}
						aria-pressed={active}
						aria-busy={isConnecting || isStopping ? true : undefined}
						disabled={disabled || blocked || isStopping}
						onClick={(e) => {
							e.stopPropagation();
							if (keyless) {
								clearError?.();
								openSettings("keys", DEEPGRAM_KEY_ID);
							} else {
								toggle();
							}
						}}
						className={cn(
							"inline-flex shrink-0 items-center justify-center transition-colors",
							active
								? cn(
										isDefault ? "h-9 gap-2 px-2.5" : isCompact ? "h-7 gap-1 px-1.5" : "h-7 gap-1.5 px-2",
										cancel ? (isDefault ? "rounded-l-[9px]" : "rounded-l-[7px]") : (isDefault ? "rounded-[9px]" : "rounded-[7px]"),
										"text-current",
										isStopping ? "cursor-default" : "cursor-pointer hover:bg-[var(--ink)]/10",
									)
								: cn(
										isDefault ? "size-9 rounded-[10px]" : "size-7 rounded-lg",
										"cursor-pointer disabled:cursor-default disabled:opacity-40",
										error && !keyless
											? "text-[var(--miss)] hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]"
											: keyless && error
												? "text-[var(--ink)] hover:bg-[var(--ink-wash)]"
												: "text-[var(--dust)] hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]",
									),
						)}
					>
						{!active ? (
							<MicIcon aria-hidden="true" className={isDefault ? "size-[18px]" : "size-3.5"} />
						) : isConnecting ? (
							<>
								<BrailleSpinner decorative className={cn(isDefault ? "h-3.5" : "h-3", "text-current")} />
								{isDefault && <span className="font-ui text-xs font-medium whitespace-nowrap">{VOICE.mic.opening}</span>}
							</>
						) : isStopping ? (
							<>
								<BrailleSpinner decorative className={cn(isDefault ? "h-3.5" : "h-3", "text-current")} />
								{!isCompact && <span className="font-ui text-xs font-medium whitespace-nowrap">{VOICE.mic.transcribing}</span>}
							</>
						) : (
							<>
								{reconnecting && (
									<BrailleSpinner decorative className={cn(isDefault ? "h-3.5" : "h-3", "text-current")} />
								)}
								<VoiceMeter levelRef={levelRef} active={isRecording} caution={cautionTone} size={size} testId={meterTestId} />
								{!isCompact && (
									reconnecting && isDefault ? (
										<span className="font-ui text-xs font-medium whitespace-nowrap">{VOICE.mic.reconnecting}</span>
									) : (
										<DictationElapsed startedAt={startedAt} className="text-current" />
									)
								)}
								<SquareIcon aria-hidden="true" className={cn(isDefault ? "size-2.5" : "size-2", "shrink-0 fill-current")} />
							</>
						)}
					</button>
				</Hint>
				{active && cancel && (
					<>
						<span
							aria-hidden="true"
							className={cn(
								"w-px shrink-0",
								isDefault ? "h-4" : "h-3.5",
								cautionTone ? "bg-[var(--caution)]/30" : "bg-[var(--ink)]/20",
							)}
						/>
						<Hint label={VOICE.mic.discardTooltip} side="top">
							<button
								type="button"
								data-testid={`${testId}-discard`}
								aria-label={VOICE.mic.discardAria}
								onClick={(e) => {
									e.stopPropagation();
									cancel();
								}}
								className={cn(
									"inline-flex shrink-0 cursor-pointer items-center justify-center transition-colors",
									isDefault ? "h-9 w-7 rounded-r-[9px]" : "h-7 w-6 rounded-r-[7px]",
									cautionTone
										? "text-[var(--caution)]/80 hover:bg-[var(--miss)]/15 hover:text-[var(--miss)]"
										: "text-[var(--ink)]/75 hover:bg-[var(--miss)]/15 hover:text-[var(--miss)]",
								)}
							>
								<XIcon aria-hidden="true" className={isDefault ? "size-3.5" : "size-3"} />
							</button>
						</Hint>
					</>
				)}
			</span>
			<span className="sr-only" aria-live="polite" aria-atomic="true">
				{srAnnouncement}
			</span>
		</span>
	);
}

/** Canonical alias preserving all existing classroom imports. */
export const DictationMicButton = VoiceMicControl;

/**
 * Escalation-only status pill rendered above the composer bar.
 * Surfaces only actionable escalations: missing Deepgram key, blocked mic/errors,
 * active reconnects, or persistent silent-mic advisories.
 */
export function DictationStatusPill({ dictation }: { dictation: Dictation }) {
	const { phase, error, active, clearError, startedAt, heardAudio, reconnecting } = dictation;
	const { open: openSettings } = useSettingsDialog();
	const keyless = error === DICTATION_KEYLESS;
	const silentWarning = useSilentMicWarning(active && phase === "recording", startedAt, heardAudio);

	if (active && reconnecting) {
		return (
			<span
				data-testid="dictation-escalation"
				className="inline-flex items-center gap-1.5 rounded-full border border-[var(--caution)]/45 bg-[var(--board-raised)] px-3 py-1 font-ui text-xs font-medium text-[var(--caution)]"
			>
				<BrailleSpinner decorative className="h-3 text-current" />
				<span>{VOICE.mic.reconnecting}</span>
			</span>
		);
	}

	if (active && silentWarning) {
		return (
			<span
				data-testid="dictation-escalation"
				className="inline-flex items-center gap-1.5 rounded-full border border-[var(--caution)]/45 bg-[var(--board-raised)] px-3 py-1 font-ui text-xs font-medium text-[var(--caution)]"
			>
				<MicIcon aria-hidden="true" className="size-3" />
				<span>{VOICE.mic.listeningNoAudioTooltip}</span>
			</span>
		);
	}

	if (active || !error) return null;

	return (
		<button
			type="button"
			data-testid="dictation-escalation"
			onClick={() => {
				clearError();
				if (keyless) openSettings("keys", DEEPGRAM_KEY_ID);
			}}
			className={cn(
				"inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 font-ui text-xs transition-colors",
				keyless
					? "border-[var(--ink)]/35 bg-[var(--ink-wash)] font-medium text-[var(--ink)] hover:border-[var(--ink)]"
					: "border-[var(--line)] bg-[var(--board-raised)] text-[var(--miss)] hover:border-[var(--line-strong)]",
			)}
		>
			<MicIcon className="size-3" aria-hidden="true" />
			{keyless ? (
				<span className="inline-flex items-center gap-1">
					<span>Voice dictation uses Deepgram — Set up</span>
					<ArrowRightIcon aria-hidden="true" className="size-3" />
				</span>
			) : (
				<span>{error}</span>
			)}
		</button>
	);
}
