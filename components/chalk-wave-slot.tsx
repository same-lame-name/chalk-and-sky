"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import {
	ARTIFACT_SLOT_PRESET_SPECS,
	MOTION_CONTRACT,
	pxToRem,
	resolveArtifactSlotGeometry,
	type ArtifactSlotPreset,
	type DemoSize,
	type VisualAspect,
} from "@/src/core";

export type { ArtifactSlotPreset, DemoSize, VisualAspect };

/**
 * Shared GPU-composited ambient chalk-mist veil powering BOTH:
 *   - `<ExhibitStage />` (`presentation: "stage"`, full-reading-width Teacher exhibits)
 *   - `<ChalkWaveSlot />` (`presentation: "inline"`, compact thumbnails & inline slots)
 *
 * Dissolves strictly on GPU opacity over `MOTION_CONTRACT.durationMs.artifactReveal`
 * (`240ms`, `--lh-ease-arrive`; `120ms` linear fade under reduced motion) while
 * `paused` freezes mist drift calmly during Socratic holds.
 */
export function ChalkWaveVeil({
	loaded = false,
	paused = false,
	label,
	statusSlot,
	className,
}: {
	loaded?: boolean;
	/** Calmly pause mist drift (e.g. finished artifact waiting behind an open check). */
	paused?: boolean;
	/** Optional quiet whisper label rendered when no custom `statusSlot` is supplied. */
	label?: string;
	/** Optional interactive status pill (e.g. live spinner + elapsed + Stop). */
	statusSlot?: ReactNode;
	className?: string;
}) {
	const [settled, setSettled] = useState(loaded);

	useEffect(() => {
		if (!loaded) {
			setSettled(false);
			return;
		}
		if (settled) return;
		const timer = setTimeout(() => {
			setSettled(true);
		}, MOTION_CONTRACT.durationMs.artifactReveal + 20);
		return () => clearTimeout(timer);
	}, [loaded, settled]);

	if (loaded && settled) return null;

	return (
		<div
			aria-hidden={loaded || undefined}
			aria-busy={!loaded && !paused ? true : undefined}
			role={!loaded && !statusSlot ? "status" : undefined}
			className={cn(
				"lh-wave-veil pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]",
				className,
			)}
		>
			<div className="lh-wave-field pointer-events-none" aria-hidden="true">
				<span className="lh-wave-cloud lh-wave-cloud-1" />
				<span className="lh-wave-cloud lh-wave-cloud-2" />
				<span className="lh-wave-cloud lh-wave-cloud-3" />
			</div>
			{statusSlot ? (
				<div
					className={cn(
						"relative z-10 flex h-full w-full items-center justify-center px-4",
						!loaded && "pointer-events-auto",
					)}
				>
					{statusSlot}
				</div>
			) : (
				label && (
					<div className="relative z-10 flex h-full w-full items-center justify-center px-4">
						<span className="inline-flex items-center gap-2 rounded-full border border-[var(--line)]/70 bg-[color-mix(in_oklab,var(--board)_78%,transparent)] px-3 py-1.5 font-ui text-xs text-[var(--dust)] backdrop-blur-sm">
							{!paused && <BrailleSpinner decorative className="text-[var(--ink)]" />}
							<span>{label}</span>
						</span>
					</div>
				)
			)}
		</div>
	);
}

/**
 * ZERO-CLS AMBIENT DIFFUSE WAVE SLOT (Inline presentation — Chalk & Sky material).
 *
 * Shares `<ChalkWaveVeil />` and `src/core/artifact-slots.ts` with `<ExhibitStage />`.
 * Used strictly for compact inline attachments (`SubmittedImages` 5× line-height
 * learner thumbnails) and plugins explicitly declaring `presentation: "inline"`.
 */
export function ChalkWaveSlot({
	loaded = false,
	paused = false,
	preset,
	aspect,
	size,
	naturalWidth,
	naturalHeight,
	measuredHeightPx,
	label,
	statusSlot,
	minHeight,
	aspectRatio,
	maxWidth,
	maxHeight,
	captionReserve,
	className,
	contentClassName,
	testId = "chalk-wave-slot",
	children,
}: {
	loaded?: boolean;
	/** Calmly pause mist drift (e.g. finished artifact waiting behind an open check). */
	paused?: boolean;
	/** Centralized slot geometry + default voice preset (src/core/artifact-slots.ts). */
	preset?: ArtifactSlotPreset;
	/** Coarse semantic aspect ratio for figures (`landscape | square | wide | portrait`). */
	aspect?: VisualAspect;
	/** Coarse semantic vertical band for interactive demos (`compact | standard | tall`). */
	size?: DemoSize;
	/** Known natural media dimensions (exact fluid aspect ratio + rem/dvh max-width bound). */
	naturalWidth?: number;
	naturalHeight?: number;
	/** Persisted/cached rendered height in CSS px (converted to relative `rem`). */
	measuredHeightPx?: number;
	/** Optional quiet whisper label (overrides `preset.defaultLabel`). */
	label?: string;
	/** Optional interactive status pill (e.g. live spinner + elapsed + Stop) rendered inside the pending veil. */
	statusSlot?: ReactNode;
	/** Fallback minimum height when no explicit aspect ratio is known (numeric px converts to rem). */
	minHeight?: number | string;
	/** Known aspect ratio (width / height) to lock exact image/figure geometry. */
	aspectRatio?: number | string;
	/** Optional fluid max-width override. */
	maxWidth?: number | string;
	/** Optional fluid max-height cap (defaults to preset's `var(--lh-slot-max-h, 60dvh)` when applicable). */
	maxHeight?: number | string;
	/** Reserve caption row space (`--lh-slot-caption-h`) below the frame while pending. */
	captionReserve?: boolean;
	className?: string;
	contentClassName?: string;
	testId?: string;
	children?: ReactNode;
}) {
	const presetSpec = preset ? ARTIFACT_SLOT_PRESET_SPECS[preset] : undefined;
	const resolvedLabel = label ?? presetSpec?.defaultLabel;

	const numericRatio =
		typeof aspectRatio === "number"
			? aspectRatio
			: typeof aspectRatio === "string" && /^\d+(?:\.\d+)?$/.test(aspectRatio.trim())
				? Number.parseFloat(aspectRatio.trim())
				: undefined;
	const explicitMinHeight =
		typeof minHeight === "number"
			? pxToRem(minHeight)
			: minHeight;
	const explicitMaxHeight =
		typeof maxHeight === "number"
			? pxToRem(maxHeight)
			: maxHeight;
	const explicitMaxWidth =
		typeof maxWidth === "number"
			? pxToRem(maxWidth)
			: maxWidth;

	const geometry = resolveArtifactSlotGeometry({
		preset,
		aspect,
		size,
		naturalWidth,
		naturalHeight,
		aspectRatio: numericRatio,
		measuredHeightPx,
		minHeight: explicitMinHeight,
		maxHeight: explicitMaxHeight,
		captionReserve,
	});

	const resolvedAspectRatio =
		typeof aspectRatio === "string" && numericRatio === undefined
			? aspectRatio
			: geometry.aspectRatio;
	const resolvedMaxWidth = explicitMaxWidth ?? geometry.maxWidth;
	const shouldReserveCaption = !loaded && geometry.captionReserve && children === undefined;

	const frameStyle: CSSProperties = loaded
		? {}
		: {
				minHeight: geometry.minHeight,
				aspectRatio: resolvedAspectRatio,
				maxHeight: geometry.maxHeight,
			};

	const outerStyle: CSSProperties =
		!loaded && resolvedMaxWidth
			? { maxWidth: resolvedMaxWidth }
			: {};

	return (
		<div
			data-testid={testId}
			data-slot-preset={preset}
			data-slot-aspect={aspect}
			data-slot-size={size}
			data-loaded={loaded ? "true" : "false"}
			data-paused={paused && !loaded ? "true" : undefined}
			className={cn(
				"relative w-full",
				!loaded && resolvedMaxWidth && "mx-auto",
				className,
			)}
			style={outerStyle}
		>
			<div
				className={cn(
					"lh-wave-slot relative w-full rounded-xl border border-[var(--line)]/65 bg-[var(--board-raised)]",
					loaded
						? "is-loaded overflow-visible border-transparent bg-transparent"
						: "overflow-hidden",
					paused && !loaded && "is-paused",
				)}
				style={frameStyle}
			>
				<ChalkWaveVeil
					loaded={loaded}
					paused={paused}
					label={resolvedLabel}
					statusSlot={statusSlot}
				/>

				{/* Real content layer in the same slot bounds */}
				{children !== undefined && (
					<div className={cn("lh-wave-content relative z-0", contentClassName)}>
						{children}
					</div>
				)}
			</div>

			{/* Reserve caption/controls row height while pending so settled figures never bump prose below */}
			{shouldReserveCaption && (
				<div
					aria-hidden="true"
					data-slot-caption-reserve="true"
					className="h-[var(--lh-slot-caption-h,2.125rem)]"
				/>
			)}
		</div>
	);
}
