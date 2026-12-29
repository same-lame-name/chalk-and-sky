"use client";

import type { CSSProperties } from "react";
import { InkLabel } from "@/components/board/prompt";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import { CONFIDENCE_STOPS } from "@/src/core";

/**
 * The confidence RAIL — the slider's paint, shared by two surfaces so they
 * can never drift apart (owner, 2026-10-01):
 *
 *   - the dock's live slider (question-dock) — a transparent range input
 *     rides on top of this paint, disc and all;
 *   - the ANSWERED card (owner round 6) — the same rail with NO disc,
 *     which itself communicates "this is a record, not a control".
 *
 * Geometry law: the rail spans the thumb-CENTER range (inset half a 16px
 * disc per side) so the dock's 0/100 stops sit flush at the very ends.
 * The static card has no thumb, but keeps the identical shape.
 *
 * Stack law: the page background as the base, SOLID stop ticks
 * as background layers UNDER the fill, and the fill itself TRANSPARENT
 * past the value — so ticks show only on the empty side, never over the
 * color. Ticks skip 0 and 100 (the rail's ends already say those).
 */

/** The six-step ramp: learner ink across all confidence stops (REVAMP-SPEC §3.1, Item 1). */
export const CONFIDENCE_COLORS: readonly string[] = CONFIDENCE_STOPS.map(() => "var(--ink)");

/** The stop ticks: chalk ink at 35% on the board track. */
const RAIL_TICK = "color-mix(in oklab, var(--chalk) 35%, transparent)";

/** The rail's paint for a stop value (0–100). */
export function confidenceRailStyle(value: number): CSSProperties {
	return {
		backgroundColor: "var(--board)",
		backgroundImage: [
			`linear-gradient(90deg, var(--ink) 0%, var(--ink) ${value}%, transparent ${value}%, transparent 100%)`,
			...[30, 50, 70, 90].map(() => `linear-gradient(90deg, ${RAIL_TICK}, ${RAIL_TICK})`),
		].join(", "),
		backgroundSize: ["100% 100%", "1px 100%", "1px 100%", "1px 100%", "1px 100%"].join(", "),
		backgroundPosition: ["0 0", ...[30, 50, 70, 90].map((p) => `${p}% 0`)].join(", "),
		backgroundRepeat: "no-repeat",
	};
}

/** The static rail — the slider's look, disc removed. */
export function ConfidenceRail({ value, className }: { value: number; className?: string }) {
	return (
		<div
			aria-hidden
			data-testid="confidence-rail"
			className={cn("h-1.5 w-full rounded-full border border-[var(--line)]", className)}
			style={confidenceRailStyle(value)}
		/>
	);
}

/**
 * Hand-drawn chalk rule + ink sweep + stop notches shared across:
 * - interactive confidence prompt (`interactive`: includes `how sure?`, chalky ink ring mark, range input & arrow stepping)
 * - static answered record (`interactive = false`: same scale without the movable ink mark)
 *
 * Uses compositor-only `translate3d` + synchronized `clip-path` (zero layout `left`
 * animation and zero per-frame `feTurbulence` rasterization).
 */
export function ChalkConfidenceScale({
	value,
	interactive = false,
	disabled = false,
	onChange,
	sliderTestId,
	valueTestId,
	className,
}: {
	value: number;
	interactive?: boolean;
	disabled?: boolean;
	onChange?: (pct: number) => void;
	sliderTestId?: string;
	valueTestId?: string;
	className?: string;
}) {
	const clamped = Math.max(0, Math.min(100, value));

	return (
		<div className={cn("flex items-start gap-3 py-1", className)}>
			{interactive && (
				<InkLabel className={cn("shrink-0 pt-0.5", disabled && "text-[var(--dust)]")}>
					{VOICE.question.howSure}
				</InkLabel>
			)}
			<div className="min-w-0 flex-1">
				<div
					data-testid={interactive ? "chalk-confidence-slider" : "chalk-confidence-record"}
					className={cn("relative h-6 min-w-0", disabled && "opacity-65")}
				>
					<div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2 right-2">
						<svg viewBox="0 0 360 16" preserveAspectRatio="none" className="h-full w-full overflow-visible">
							<path
								d="M 1 8.4 Q 90 7.2, 180 8.3 T 359 7.8"
								fill="none"
								stroke="var(--line-strong)"
								strokeWidth={1.7}
								strokeLinecap="round"
								vectorEffect="non-scaling-stroke"
							/>
						</svg>

						<div
							aria-hidden="true"
							className={cn(
								"pointer-events-none absolute inset-0 transition-[clip-path] duration-[var(--lh-dur-micro)] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none",
								(disabled || clamped === 0) && "opacity-0",
							)}
							style={{ clipPath: `inset(-4px ${100 - clamped}% -4px -4px)` }}
						>
							<svg viewBox="0 0 360 16" preserveAspectRatio="none" className="h-full w-full overflow-visible">
								<path
									d="M 1 8.4 Q 90 7.2, 180 8.3 T 359 7.8"
									fill="none"
									stroke="var(--ink)"
									strokeWidth={2.5}
									strokeLinecap="round"
									vectorEffect="non-scaling-stroke"
								/>
							</svg>
						</div>

						{CONFIDENCE_STOPS.map((pct) => (
							<svg
								key={pct}
								viewBox="0 0 8 16"
								className={cn(
									"pointer-events-none absolute top-1/2 h-4 w-2 -translate-x-1/2 -translate-y-1/2 overflow-visible transition-colors",
									!disabled && pct <= clamped ? "text-[var(--ink)]/75" : "text-[var(--line-strong)]",
								)}
								style={{ left: `${pct}%` }}
							>
								<path
									d="M 4.2 3 C 3.8 6.4, 4.4 9.6, 3.9 13"
									fill="none"
									stroke="currentColor"
									strokeWidth={1.5}
									strokeLinecap="round"
									vectorEffect="non-scaling-stroke"
								/>
							</svg>
						))}

						{interactive && (
							<div
								aria-hidden="true"
								className="pointer-events-none absolute inset-0 transition-transform duration-[var(--lh-dur-micro)] ease-[var(--lh-ease-arrive)] motion-reduce:transition-none"
								style={{ transform: `translate3d(${clamped}%, 0, 0)` }}
							>
								<svg
									viewBox="0 0 18 18"
									className="absolute left-0 top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 overflow-visible text-[var(--ink)]"
								>
									<path
										d="M9 2.6 C 13.8 2.3, 15.6 5.6, 15.2 9.2 C 14.8 13.3, 11.4 15.5, 8.2 15.1 C 4.2 14.6, 2.5 11.4, 2.9 7.8 C 3.3 4.4, 6.1 2.9, 10.6 3.3"
										fill="var(--board-raised)"
										fillOpacity={0.94}
										stroke="currentColor"
										strokeWidth={2.2}
										strokeLinecap="round"
										strokeLinejoin="round"
										vectorEffect="non-scaling-stroke"
									/>
									<circle cx="9.1" cy="9" r="2.1" fill="currentColor" />
								</svg>
							</div>
						)}
					</div>

					{interactive && (
						<>
							<input
								type="range"
								min={0}
								max={100}
								step={1}
								value={clamped}
								disabled={disabled}
								data-testid={sliderTestId}
								aria-label="How sure are you?"
								aria-valuetext={`${clamped} percent`}
								onChange={(e) => {
									const raw = Number(e.target.value);
									let best = CONFIDENCE_STOPS[0]!;
									for (const s of CONFIDENCE_STOPS) {
										if (Math.abs(s - raw) < Math.abs(best - raw)) best = s;
									}
									onChange?.(best);
								}}
								onKeyDown={(e) => {
									if (!onChange) return;
									const idx = CONFIDENCE_STOPS.indexOf(clamped);
									const cur = idx >= 0 ? idx : 0;
									if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
										e.preventDefault();
										onChange(CONFIDENCE_STOPS[Math.max(0, cur - 1)]!);
									} else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
										e.preventDefault();
										onChange(CONFIDENCE_STOPS[Math.min(CONFIDENCE_STOPS.length - 1, cur + 1)]!);
									} else if (e.key === "Home") {
										e.preventDefault();
										onChange(CONFIDENCE_STOPS[0]!);
									} else if (e.key === "End") {
										e.preventDefault();
										onChange(CONFIDENCE_STOPS[CONFIDENCE_STOPS.length - 1]!);
									}
								}}
								className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
							/>
							<span
								aria-hidden="true"
								className="pointer-events-none absolute -inset-x-0.5 -inset-y-0.5 hidden rounded-full ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--board-raised)] peer-focus-visible:block"
							/>
						</>
					)}
				</div>
				{interactive && (
					<div
						aria-hidden="true"
						className={cn(
							"mt-0.5 flex justify-between px-2 font-prose text-xs italic",
							disabled ? "text-[var(--dust)]" : "text-[var(--chalk-soft)]",
						)}
					>
						<span>{VOICE.question.hunch}</span>
						<span>{VOICE.question.certain}</span>
					</div>
				)}
			</div>
			<span
				data-testid={valueTestId}
				className={cn(
					"w-10 shrink-0 pt-0.5 text-right font-mono text-sm tabular-nums",
					interactive ? "text-[var(--ink)]" : "text-[var(--dust)]",
					disabled && "text-[var(--dust-faint)]",
				)}
			>
				{disabled ? "—" : `${clamped}%`}
			</span>
		</div>
	);
}
