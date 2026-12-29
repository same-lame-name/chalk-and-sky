"use client";

import type { CSSProperties, MouseEvent, ReactNode, RefObject } from "react";
import { CheckIcon, CopyIcon, DownloadIcon, Maximize2Icon } from "lucide-react";
import { ChalkWaveVeil } from "@/components/chalk-wave-slot";
import { useCopyFeedback } from "@/components/clipboard";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { InvertDiscIcon } from "@/components/artifacts/invert-disc";
import { Toggle } from "@/components/settings/controls";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
	EXHIBIT_STAGE_BAND_TOKENS,
	pxToRem,
	resolveExhibitStageBand,
	type ArtifactSlotPreset,
	type DemoSize,
	type ExhibitSizingMode,
	type ExhibitStageBand,
	type VisualAspect,
} from "@/src/core";

export type ExhibitKind = "figure" | "image" | "diagram" | "demo" | "plugin";
export type ExhibitPlateTone = "canvas" | "paper" | "chalk";

export interface ExhibitPlateToggleCapability {
	/** Switch checked state (true = dark-adapted / inverted). */
	checked: boolean;
	onChange: (next: boolean) => void;
	/** Accessible switch name (screen readers). */
	label: string;
	/** Tooltip copy shown in `<Hint>` (e.g. `"View on light paper"` / `"Adapt to dark board"`). */
	hint: string;
	testId?: string;
}

export interface ExhibitCopySourceCapability {
	getText: () => string;
	/** Accessible button name (defaults to `"Copy source"`). */
	label?: string;
	/** Tooltip copy shown in `<Hint>` (defaults to `"Copy source"`). */
	hint?: string;
	testId?: string;
}

export interface ExhibitDownloadCapability {
	onClick: () => void;
	/** Accessible button name (e.g. `"Download figure as SVG"`). */
	label: string;
	/** Tooltip copy shown in `<Hint>` (defaults to `label`). */
	hint?: string;
	testId?: string;
}

export interface ExhibitExpandCapability {
	onClick: () => void;
	/** Accessible button name (e.g. `"Open fullscreen"` / `"Look closer"`). */
	label: string;
	/** Tooltip copy shown in `<Hint>` (defaults to `label`). */
	hint?: string;
	/** Optional visible button text beside the icon (e.g. `"Look closer"` on interactive demos). */
	text?: string;
	testId?: string;
}

export interface ExhibitStageProps {
	kind: ExhibitKind;
	/** Coarse fluid height band (`compact | standard | tall`). When omitted, derived via `resolveExhibitStageBand()`. */
	band?: ExhibitStageBand;
	/** Stage sizing law: `fixed-band` locks exact height (0.00px CLS); `min-band` sets min-height and allows vertical expansion. */
	sizing: ExhibitSizingMode;
	/** Optional hints used to resolve `band` when `band` is omitted. */
	preset?: ArtifactSlotPreset;
	aspect?: VisualAspect;
	size?: DemoSize;
	naturalWidth?: number;
	naturalHeight?: number;
	aspectRatio?: number;
	/** Optional explicit CSS height (e.g. LRU rem or persisted demo `measuredHeight` in px/rem). */
	explicitHeight?: number | string;
	/** Optional explicit CSS min-height override for `min-band` stages. */
	explicitMinHeight?: number | string;
	/** When true (e.g. plugin-caught syntax error with no `<svg>`), drops band height so compact error cards never sit in empty voids. */
	collapseHeight?: boolean;
	loaded: boolean;
	paused?: boolean;
	/** Quiet whisper label rendered inside `<ChalkWaveVeil>` when `pendingOverlay` is omitted. */
	pendingLabel?: string;
	/** Custom interactive status pill inside `<ChalkWaveVeil>` (e.g. spinner + phrase + elapsed + Stop). */
	pendingOverlay?: ReactNode;
	/** Surface tone behind artwork (`canvas` = theme matte, `paper` = warm `#faf8f2` archival paper override). */
	plateTone?: ExhibitPlateTone;
	/** Plain kind label rendered on the left of the utility rail (`Figure`, `Diagram`, `Molecule`, `Score`, `Image`). */
	label?: string;
	/** Authored exhibit title rendered on the left in Teacher prose voice (e.g. Demo title). */
	title?: string;
	/** Optional truncated caption rendered beside `label` (e.g. `Image · caption`). */
	caption?: string;
	captionTestId?: string;
	/** Custom left-zone content overriding `label`/`title`/`caption`. */
	titleSlot?: ReactNode;
	/** Actions shown on the right of the utility rail while `!loaded`. */
	pendingActions?: ReactNode;
	/** Capability-driven settled controls rendered in canonical order: [Plate? · Copy? · Download? · Expand?]. */
	plateToggle?: ExhibitPlateToggleCapability;
	copySource?: ExhibitCopySourceCapability;
	download?: ExhibitDownloadCapability;
	expand?: ExhibitExpandCapability;
	/** Hide interactive rail actions in display-only snapshots. */
	displayOnly?: boolean;
	/** Pointer-only click-to-expand handler on settled static exhibit canvases (`cursor-zoom-in`). */
	onCanvasExpand?: () => void;
	/** Ref attached to `[data-exhibit-viewport]` (used by `lib/svg-export.ts` to sample computed viewport background). */
	viewportRef?: RefObject<HTMLDivElement | null>;
	/** Optional alert/error banner rendered between viewport and rail (e.g. `DemoErrorChip`). */
	noticeSlot?: ReactNode;
	className?: string;
	viewportClassName?: string;
	contentClassName?: string;
	testId?: string;
	children?: ReactNode;
}

const RAIL_BUTTON_BASE =
	"inline-flex shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-md text-[var(--dust)] outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--ink)]";

/** Standardized icon-or-pill control inside `[data-exhibit-rail]`. */
export function ExhibitRailButton({
	hint,
	ariaLabel,
	onClick,
	testId,
	text,
	children,
}: {
	hint: string;
	ariaLabel: string;
	onClick: (e: MouseEvent<HTMLButtonElement>) => void;
	testId?: string;
	text?: string;
	children: ReactNode;
}) {
	return (
		<Hint label={hint} side="top">
			<button
				type="button"
				aria-label={ariaLabel}
				data-testid={testId}
				onClick={(e) => {
					blurAfterPointerClick(e);
					onClick(e);
				}}
				className={cn(
					RAIL_BUTTON_BASE,
					text
						? "min-h-7 gap-1.5 px-2 py-1 font-ui text-xs font-medium text-[var(--chalk-soft)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
						: "size-7 [@media(pointer:coarse)]:size-11",
				)}
			>
				{children}
				{text && <span>{text}</span>}
			</button>
		</Hint>
	);
}

function ExhibitCopyButton({ capability }: { capability: ExhibitCopySourceCapability }) {
	const { copied, copy } = useCopyFeedback(1500);
	const label = capability.label ?? "Copy source";
	const hint = copied ? "Copied" : (capability.hint ?? label);
	return (
		<ExhibitRailButton
			hint={hint}
			ariaLabel={label}
			testId={capability.testId ?? "exhibit-copy"}
			onClick={() => {
				void copy(capability.getText());
			}}
		>
			{copied ? (
				<CheckIcon aria-hidden="true" className="size-3.5 text-[var(--tick)]" />
			) : (
				<CopyIcon aria-hidden="true" className="size-3.5" />
			)}
		</ExhibitRailButton>
	);
}

function toCssLength(value: number | string | undefined): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "number") return Number.isFinite(value) && value > 0 ? pxToRem(value) : undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

const INTERACTIVE_DESCENDANT_SELECTOR = "a, button, details, summary, input, select, textarea, [role='button']";

/**
 * THE UNIFIED EXHIBIT STAGE (Initiative 20 — Zero-CLS Media Contract).
 *
 * Single persistent full-reading-width (`w-full`) museum-plate shell mounted on
 * frame 0 across `pending → paused → delivered` for every Teacher exhibit and
 * opted-in plugin visual (`visual`, `show_image`, `mermaid`, `demo`,
 * `rich-code-blocks`, and `in-place` plugin tools).
 */
export function ExhibitStage({
	kind,
	band,
	sizing,
	preset,
	aspect,
	size,
	naturalWidth,
	naturalHeight,
	aspectRatio,
	explicitHeight,
	explicitMinHeight,
	collapseHeight = false,
	loaded,
	paused = false,
	pendingLabel,
	pendingOverlay,
	plateTone = "canvas",
	label,
	title,
	caption,
	captionTestId,
	titleSlot,
	pendingActions,
	plateToggle,
	copySource,
	download,
	expand,
	displayOnly = false,
	onCanvasExpand,
	viewportRef,
	noticeSlot,
	className,
	viewportClassName,
	contentClassName,
	testId,
	children,
}: ExhibitStageProps) {
	const resolvedBand = resolveExhibitStageBand({
		band,
		preset,
		aspect,
		size,
		naturalWidth,
		naturalHeight,
		aspectRatio,
	});
	const bandToken = EXHIBIT_STAGE_BAND_TOKENS[resolvedBand];
	const resolvedHeight = toCssLength(explicitHeight);
	const resolvedMinHeight = toCssLength(explicitMinHeight);

	const viewportStyle: CSSProperties = collapseHeight
		? { height: "auto", minHeight: 0 }
		: sizing === "fixed-band"
			? { height: resolvedHeight ?? bandToken }
			: {
					minHeight: resolvedMinHeight ?? resolvedHeight ?? bandToken,
					...(resolvedHeight && !loaded ? { height: resolvedHeight } : {}),
				};

	const canCanvasExpand = loaded && !displayOnly && !collapseHeight && Boolean(onCanvasExpand);

	const handleViewportClick = (e: MouseEvent<HTMLDivElement>) => {
		if (!canCanvasExpand || !onCanvasExpand) return;
		const target = e.target as Element | null;
		if (target?.closest?.(INTERACTIVE_DESCENDANT_SELECTOR)) return;
		onCanvasExpand();
	};

	const resolvedTitleSlot = titleSlot ?? (
		title ? (
			<span className="min-w-0 truncate font-prose text-sm font-medium leading-snug text-[var(--chalk-soft)]">
				{title}
			</span>
		) : (
			<div className="flex min-w-0 items-baseline gap-2">
				{label && (
					<span className="shrink-0 font-ui text-xs font-medium text-[var(--dust)]">
						{label}
					</span>
				)}
				{caption && (
					<>
						{label && (
							<span aria-hidden="true" className="shrink-0 font-ui text-xs text-[var(--dust-faint)]">
								·
							</span>
						)}
						<span
							data-testid={captionTestId}
							className="min-w-0 truncate font-ui text-xs text-[var(--chalk-soft)]"
						>
							{caption}
						</span>
					</>
				)}
			</div>
		)
	);

	const settledActions = !displayOnly ? (
		<>
			{plateToggle && (
				<Hint label={plateToggle.hint} side="top">
					<Toggle
						touchTarget="rail"
						checked={plateToggle.checked}
						onChange={plateToggle.onChange}
						label={plateToggle.label}
						testId={plateToggle.testId}
						discIcon={<InvertDiscIcon className="size-3" />}
					/>
				</Hint>
			)}
			{copySource && <ExhibitCopyButton capability={copySource} />}
			{download && (
				<ExhibitRailButton
					hint={download.hint ?? download.label}
					ariaLabel={download.label}
					testId={download.testId ?? "exhibit-download"}
					onClick={() => download.onClick()}
				>
					<DownloadIcon aria-hidden="true" className="size-3.5" />
				</ExhibitRailButton>
			)}
			{expand && (
				<ExhibitRailButton
					hint={expand.hint ?? expand.label}
					ariaLabel={expand.label}
					testId={expand.testId ?? "exhibit-expand"}
					text={expand.text}
					onClick={() => expand.onClick()}
				>
					<Maximize2Icon aria-hidden="true" className="size-3.5" />
				</ExhibitRailButton>
			)}
		</>
	) : null;

	return (
		<figure
			data-testid={testId}
			data-exhibit-stage=""
			data-exhibit-kind={kind}
			data-stage-band={resolvedBand}
			data-stage-sizing={sizing}
			data-plate-tone={plateTone}
			data-loaded={loaded ? "true" : "false"}
			data-paused={paused && !loaded ? "true" : undefined}
			data-transcript-anchor=""
			className={cn(
				"my-4 w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--board-raised)] [overflow-anchor:none] [[data-patch]_&]:rounded-[10px] [[data-patch]_&]:bg-[var(--board)]",
				className,
			)}
		>
			{/* 1. Stage Viewport — exact locked height on fixed-band (0.00px CLS),
			       fluid min-height on min-band. Isolated via contain: layout paint|style. */}
			<div
				ref={viewportRef}
				data-exhibit-viewport=""
				className={cn(
					"lh-exhibit-viewport relative w-full overflow-hidden",
					sizing === "fixed-band" && !collapseHeight
						? "lh-exhibit-viewport--fixed"
						: "lh-exhibit-viewport--min",
					plateTone === "paper"
						? "bg-[var(--exhibit-paper-plate)]"
						: plateTone === "chalk"
							? "bg-[var(--exhibit-chalk-plate)]"
							: "bg-[var(--exhibit-canvas)]",
					loaded && "is-loaded",
					paused && !loaded && "is-paused",
					canCanvasExpand && "cursor-zoom-in",
					viewportClassName,
				)}
				style={viewportStyle}
				onClick={canCanvasExpand ? handleViewportClick : undefined}
			>
				<ChalkWaveVeil
					loaded={loaded}
					paused={paused}
					label={pendingLabel}
					statusSlot={pendingOverlay}
				/>

				{children !== undefined && (
					<div
						data-exhibit-content=""
						className={cn(
							"lh-wave-content relative z-0 flex w-full items-center justify-center",
							sizing === "fixed-band" && !collapseHeight
								? "h-full p-3 sm:p-4"
								: "min-h-full",
							contentClassName,
						)}
					>
						{children}
					</div>
				)}
			</div>

			{noticeSlot}

			{/* 2. Unified Footer Utility Rail — mounted on frame 0 outside viewport contain:paint.
			       min-h-10 (40px) fine / min-h-12 (48px) coarse prevents 44×44px target clipping. */}
			<figcaption
				data-exhibit-rail=""
				className="flex min-h-10 w-full items-center justify-between gap-3 border-t border-[var(--line)]/60 bg-[var(--board-raised)] px-3.5 py-1.5 [@media(pointer:coarse)]:min-h-12 [@media(pointer:coarse)]:py-0"
			>
				<div className="flex min-w-0 flex-1 items-baseline gap-2">
					{resolvedTitleSlot}
				</div>
				<div className="flex shrink-0 items-center gap-1 [@media(pointer:coarse)]:gap-2">
					{!loaded ? pendingActions : settledActions}
				</div>
			</figcaption>
		</figure>
	);
}
