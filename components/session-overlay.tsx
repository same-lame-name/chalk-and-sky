"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { renderMermaid } from "@/components/mermaid-render";
import { MermaidError } from "@/components/mermaid-error";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { serializeStandaloneSvg } from "@/lib/svg-export";
import { SvgImage } from "@/components/artifacts/svg-image";
import { AssetFocusStage, type AssetFocusPlateTone } from "@/components/platform/asset-focus-stage";
import { useAppearance } from "@/components/settings/appearance";
import { cn } from "@/lib/utils";
import {
	chartSize,
	SessionMermaidContext,
	useChartFont,
	useSessionMermaid,
	type FigureFocusOptions,
	type InlineSvgFocus,
	type SessionImage,
} from "@/components/session-mermaid-context";

export {
	chartSize,
	SessionMermaidContext,
	useChartFont,
	useSessionMermaid,
	type FigureFocusOptions,
	type InlineSvgFocus,
	type SessionImage,
};

/**
 * Dual-path session-scoped pan/zoom focus overlay migrated onto `<AssetFocusStage />` (`#24`):
 *   1. Isolated SVG (`svg` — untrusted `visual` figures & `show_image`): renders
 *      inside `<SvgImage>` (`data:image/svg+xml,...`) with live plate toggle & download.
 *   2. Inline sanitized SVG (`chart` via Pele or `inlineSvg` from code-block plugins):
 *      renders inline inside the plugin's declared CSS-variable scope with Copy Source,
 *      live plate toggle, and standalone SVG Download.
 *   3. Raster image (`image` — learner `SubmittedImages`): renders native `<img>` with Download.
 */
export function MermaidOverlay({
	chart,
	svg: rawSvg,
	inlineSvg,
	inlineWrapperClassName,
	inlineLanguage,
	inlineBox,
	image,
	inverted = false,
	darkAdapted,
	plateTone = "canvas",
	stripRootWhiteBackdrop = false,
	title,
	caption,
	copySourceText,
	canTogglePlate = false,
	onTogglePlate,
	onDownload,
	onClose,
}: {
	chart?: string;
	svg?: string;
	inlineSvg?: string;
	inlineWrapperClassName?: string;
	inlineLanguage?: string;
	inlineBox?: { w: number; h: number };
	image?: SessionImage;
	/** Legacy alias for `darkAdapted`. */
	inverted?: boolean;
	darkAdapted?: boolean;
	plateTone?: AssetFocusPlateTone;
	stripRootWhiteBackdrop?: boolean;
	title?: string;
	caption?: string;
	copySourceText?: string;
	canTogglePlate?: boolean;
	onTogglePlate?: (nextDarkAdapted: boolean) => void;
	onDownload?: () => void;
	onClose: () => void;
}) {
	const chartId = useId();
	const { resolvedMode } = useAppearance();
	const [attempt, setAttempt] = useState(0);
	const chartHostRef = useRef<HTMLDivElement | null>(null);
	const { fontFamily: chartFont, fontEpoch } = useChartFont();
	const diagram = useMemo(() => {
		if (image || rawSvg !== undefined || inlineSvg !== undefined || chart === undefined) return null;
		void attempt;
		void fontEpoch;
		return renderMermaid(chart, chartFont, `ov-${chartId}`);
	}, [image, rawSvg, inlineSvg, chart, chartFont, fontEpoch, chartId, attempt]);

	const activeSvg =
		image
			? null
			: rawSvg !== undefined
				? rawSvg
				: inlineSvg !== undefined
					? inlineSvg
					: (diagram?.svg ?? null);
	const error = image || rawSvg !== undefined || inlineSvg !== undefined ? null : (diagram?.error ?? null);

	const initialDark = darkAdapted ?? inverted;
	const [liveDark, setLiveDark] = useState(initialDark);
	const [plateTouched, setPlateTouched] = useState(false);

	useEffect(() => {
		setLiveDark(initialDark);
		setPlateTouched(false);
	}, [initialDark, rawSvg, inlineSvg, chart]);

	const handleTogglePlate = (nextDark: boolean) => {
		setLiveDark(nextDark);
		setPlateTouched(true);
		onTogglePlate?.(nextDark);
	};

	const livePlateTone: AssetFocusPlateTone = plateTouched
		? liveDark && resolvedMode !== "dark"
			? "chalk"
			: !liveDark && resolvedMode === "dark"
				? "paper"
				: "canvas"
		: plateTone;

	const box = useMemo(() => {
		if (image) return { w: image.width, h: image.height };
		if (
			inlineSvg !== undefined &&
			inlineBox &&
			Number.isFinite(inlineBox.w) &&
			Number.isFinite(inlineBox.h) &&
			inlineBox.w > 0 &&
			inlineBox.h > 0
		) {
			return inlineBox;
		}
		return activeSvg ? chartSize(activeSvg) : { w: 0, h: 0 };
	}, [activeSvg, image, inlineSvg, inlineBox]);

	const mediaName = title ?? (image ? "Image" : rawSvg !== undefined ? "Figure" : "Diagram");
	const resolvedCaption = caption ?? image?.caption;
	const fitLabel = `Fit ${mediaName.toLowerCase()} to view`;
	const hasContent = !error && Boolean(activeSvg || image);

	const resolvedCopyText = copySourceText ?? (chart !== undefined ? chart : undefined);

	const resolvedDownload = useMemo(() => {
		if (onDownload) {
			return {
				onClick: onDownload,
				label: `Download ${mediaName.toLowerCase()}`,
				hint: "Download",
				testId: "mermaid-overlay-download",
			};
		}
		if (image?.onDownload) {
			return {
				onClick: image.onDownload,
				label: "Download image",
				hint: "Download image",
				testId: "mermaid-overlay-download",
			};
		}
		if (chart !== undefined && activeSvg) {
			return {
				onClick: () => {
					const liveSvg = chartHostRef.current?.querySelector("svg");
					const payload = liveSvg ? serializeStandaloneSvg(liveSvg) : activeSvg;
					if (!payload) return;
					downloadFile(`${slugFilename(mediaName)}.svg`, payload, "image/svg+xml");
				},
				label: "Download diagram as SVG",
				hint: "Download SVG",
				testId: "mermaid-overlay-download",
			};
		}
		if (rawSvg !== undefined) {
			return {
				onClick: () => downloadFile(`${slugFilename(mediaName)}.svg`, rawSvg, "image/svg+xml"),
				label: "Download figure as SVG",
				hint: "Download SVG",
				testId: "mermaid-overlay-download",
			};
		}
		return undefined;
	}, [onDownload, image, chart, activeSvg, rawSvg, mediaName]);

	return (
		<AssetFocusStage
			mode="pan-zoom"
			testId="mermaid-overlay"
			ariaLabel={`${mediaName} focus`}
			closeTestId="mermaid-overlay-close"
			title={mediaName}
			headerMeta={
				resolvedCaption ? (
					<span
						data-testid="mermaid-overlay-caption"
						className="min-w-0 truncate font-ui text-xs text-[var(--dust)]"
					>
						{resolvedCaption}
					</span>
				) : (
					<span className="font-ui text-xs text-[var(--dust)]">from this lesson</span>
				)
			}
			plateTone={livePlateTone}
			fitLabel={fitLabel}
			hintText="Drag to pan · scroll to zoom"
			box={box}
			hasContent={hasContent}
			lockPanAtFloor
			contentWidthPx={box.w}
			plateToggle={
				canTogglePlate && hasContent
					? {
							checked: liveDark,
							onChange: handleTogglePlate,
							label: "Switch exhibit light/dark plate",
							hint: liveDark ? "View on light paper" : "Adapt to dark board",
							testId: "mermaid-overlay-plate-toggle",
						}
					: undefined
			}
			copySource={
				resolvedCopyText !== undefined && hasContent
					? {
							getText: () => resolvedCopyText,
							label: `Copy ${mediaName.toLowerCase()} source`,
							hint: "Copy source",
							testId: "mermaid-overlay-copy",
						}
					: undefined
			}
			download={resolvedDownload}
			onClose={onClose}
			fallback={
				error ? (
					<div className="flex h-full items-center justify-center p-4">
						<MermaidError chart={chart ?? ""} error={error} retry={() => setAttempt((a) => a + 1)} />
					</div>
				) : (
					<div className="flex h-full items-center justify-center gap-2 font-ui text-sm text-[var(--dust)]">
						<BrailleSpinner decorative />
						<span>Rendering diagram…</span>
					</div>
				)
			}
		>
			{image ? (
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={image.src}
					alt={resolvedCaption ?? "Submitted image"}
					draggable={false}
					className="block h-auto w-full"
				/>
			) : rawSvg !== undefined ? (
				<div
					data-lh-overlay-chart=""
					data-plate-tone={livePlateTone}
					className={cn(
						livePlateTone === "paper"
							? "bg-[var(--exhibit-paper-plate)]"
							: livePlateTone === "chalk"
								? "bg-[var(--exhibit-chalk-plate)]"
								: "bg-transparent",
					)}
				>
					<SvgImage
						svg={activeSvg ?? ""}
						alt={resolvedCaption ?? mediaName}
						stripRootWhiteBackdrop={stripRootWhiteBackdrop}
						darkAdapted={liveDark}
						className="block h-auto w-full"
					/>
				</div>
			) : inlineSvg !== undefined ? (
				<div
					ref={chartHostRef}
					data-lh-overlay-chart=""
					data-inline-plugin-svg="true"
					data-language={inlineLanguage}
					data-plate-tone={livePlateTone}
					className={cn("[&_svg]:h-auto [&_svg]:w-full", inlineWrapperClassName)}
					dangerouslySetInnerHTML={{ __html: inlineSvg }}
				/>
			) : (
				<div
					ref={chartHostRef}
					data-lh-overlay-chart=""
					className="[&_svg]:h-auto [&_svg]:w-full"
					dangerouslySetInnerHTML={{ __html: activeSvg ?? "" }}
				/>
			)}
		</AssetFocusStage>
	);
}
