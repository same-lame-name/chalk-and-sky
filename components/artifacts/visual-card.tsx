"use client";

import { useContext, useState, type ReactNode } from "react";
import { ChatActionsContext } from "@/components/chat-actions-context";
import { useAppearance } from "@/components/settings/appearance";
import { useSessionMermaid } from "@/components/session-mermaid-context";
import { downloadFile } from "@/components/artifacts/download";
import { DispatchCard } from "@/components/artifacts/dispatch-card";
import { SvgImage } from "@/components/artifacts/svg-image";
import { ExhibitStage, type ExhibitPlateTone } from "@/components/exhibit-stage";
import {
	embedLearnerImage,
	resolveExhibitStageBand,
	type ArtifactPartProps,
	type ExhibitStageBand,
	type VisualResult,
} from "@/src/core";
import { useImageSnapshot } from "./use-image-snapshot";

/**
 * Visual artifact card (Initiative 20 — Unified Exhibit Stage):
 *
 * Mounts ONE persistent full-reading-width `<ExhibitStage kind="figure" sizing="fixed-band" />`
 * on frame 0 across `pending → paused → delivered` (zero React remount, so the
 * `240ms` GPU opacity veil crossfade runs smoothly on the exact same `<figure>` DOM node),
 * guaranteeing `0.00px` horizontal and vertical CLS regardless of delivered SVG aspect
 * deviation or PDF crop ratio.
 *
 * Isolation & zero-regression dark/light adaptation:
 *   - Generated SVGs stay inside `<SvgImage>` (`data:image/svg+xml,...`) — never entering host DOM.
 *   - Untouched figures (`initialInverted === undefined`) automatically align with the active
 *     theme (`effectiveDark = overrideInverted ?? (resolvedMode === "dark")`), stripping legacy
 *     white backdrops display-only and applying calibrated `.lh-svg-dark-adapt`.
 *   - Clicking the Theme Plate Toggle in Chalk persists `ui.inverted = false` and renders the
 *     figure on a warm archival paper plate (`--exhibit-paper-plate: #faf8f2`).
 *   - Downloads (`figure.svg`) ALWAYS export untouched original SVG bytes.
 */

/** The svg root's DECLARED width in px, when there is one. Pure. */
export function svgNaturalWidth(svg: string): number | null {
	const m = /<svg\b[^>]*?\bwidth\s*=\s*["']([^"']+)["'][^>]*>/i.exec(svg);
	if (!m) return null;
	const value = m[1]!.trim();
	const px = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(value);
	if (!px) return null;
	const n = Number.parseFloat(px[1]!);
	return Number.isFinite(n) && n > 0 ? n : null;
}

/** Parse declared intrinsic dimensions (`width`/`height`, falling back to `viewBox`). Pure. */
export function svgNaturalDimensions(svg: string): { width: number; height: number } | null {
	const w = svgNaturalWidth(svg);
	const hm = /<svg\b[^>]*?\bheight\s*=\s*["']([^"']+)["'][^>]*>/i.exec(svg);
	const hPx = hm ? /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(hm[1]!.trim()) : null;
	const h = hPx ? Number.parseFloat(hPx[1]!) : Number.NaN;
	if (w !== null && Number.isFinite(h) && h > 0) {
		return { width: w, height: h };
	}
	const vb = /<svg\b[^>]*?\bviewBox\s*=\s*["']([^"']+)["'][^>]*>/i.exec(svg);
	if (vb) {
		const parts = vb[1]!.trim().split(/[\s,]+/).map(Number);
		if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3]) && parts[2]! > 0 && parts[3]! > 0) {
			return { width: parts[2]!, height: parts[3]! };
		}
	}
	return null;
}

/** Parse declared aspect ratio (width/height) from an SVG root's viewBox or width+height. Pure. */
export function svgNaturalAspectRatio(svg: string): number | null {
	const dims = svgNaturalDimensions(svg);
	return dims ? dims.width / dims.height : null;
}

export function VisualCard({ part }: ArtifactPartProps) {
	if (part.state !== "output-available") return null;
	return (
		<DispatchCard
			toolCallId={part.toolCallId}
			kind="visual"
			input={part.input}
			renderStage={({ delivered, isPaused, pendingLabel, pendingOverlay, hints }) => {
				const band = resolveExhibitStageBand({
					preset: "visual",
					aspect: hints.aspect,
					naturalWidth: hints.naturalWidth,
					naturalHeight: hints.naturalHeight,
				});
				// Render ONE persistent `<VisualOutputCard>` across pending -> paused -> delivered
				// so `<ExhibitStage>` keeps the exact same `<figure>` DOM node and crossfades smoothly.
				return (
					<VisualOutputCard
						output={delivered?.data.result}
						messageId={delivered?.messageId}
						initialInverted={delivered?.data.ui?.inverted}
						bandOverride={band}
						stageTestId={
							delivered
								? "dispatch-visual-slot"
								: isPaused
									? "dispatch-card-held"
									: "dispatch-card"
						}
						pending={
							delivered
								? undefined
								: { paused: isPaused, label: pendingLabel, overlay: pendingOverlay }
						}
					/>
				);
			}}
		/>
	);
}

/** The figure itself — exported for paginated steer fallbacks & unit tests. */
export function VisualOutputCard({
	output,
	messageId,
	initialInverted,
	bandOverride,
	stageTestId,
	pending,
	pendingOverlay,
}: {
	output: unknown;
	messageId?: string;
	/** Preserves `undefined` so untouched records auto-adapt to Chalk/Paper (`overrideInverted ?? (resolvedMode === "dark")`). */
	initialInverted?: boolean;
	/** Optional upfront stage band locked at dispatch time (guarantees 0.00px CLS across pending -> delivered). */
	bandOverride?: ExhibitStageBand;
	stageTestId?: string;
	/** Present while the background visual job is still running or paused behind an open check. */
	pending?: { paused: boolean; label?: string; overlay?: ReactNode };
	pendingOverlay?: ReactNode;
}) {
	const result = pending ? undefined : (output as VisualResult | undefined);
	const snapshot = useImageSnapshot(result?.image?.snapshotId);
	const svg = result?.image && snapshot.image ? embedLearnerImage(result.svg, snapshot.image) : result?.svg ?? "";
	const overlay = useSessionMermaid();
	const actions = useContext(ChatActionsContext);
	const { resolvedMode } = useAppearance();

	const [overrideState, setOverrideState] = useState<{ messageId: string | undefined; value: boolean } | null>(null);
	const overrideInverted =
		overrideState && overrideState.messageId === messageId ? overrideState.value : initialInverted;
	const toggleInverted = (next: boolean) => {
		setOverrideState({ messageId, value: next });
		if (!actions?.chatId || !messageId) return;
		void fetch(`/api/chats/${actions.chatId}/artifact-ui`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ input: { messageId, inverted: next } }),
		}).catch(() => {});
	};

	const naturalDims = result && typeof result.svg === "string" ? svgNaturalDimensions(result.svg) : null;

	// Delivered-only failure / error states (pending stays on the persistent ExhibitStage below)
	if (!pending) {
		if (!result || typeof result.svg !== "string") {
			return (
				<div className="my-4 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 font-ui text-sm text-[var(--dust)]">
					Figure completed, but the result could not be displayed.
				</div>
			);
		}
		if (result.svg.length === 0) {
			return (
				<div
					className="my-4 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-4 text-[var(--chalk)]"
					data-testid="visual-card-failed"
				>
					<div className="flex items-center gap-2 font-ui text-xs font-medium text-[var(--dust)]">
						Figure
						<span className="rounded bg-[color-mix(in_oklab,var(--miss)_15%,transparent)] px-1.5 py-0.5 text-[var(--miss)]">
							failed
						</span>
					</div>
					<p className="mt-2 font-ui text-sm text-[var(--dust)]">{result.notes ?? "The figure could not be drawn."}</p>
				</div>
			);
		}
		if (result.image && !snapshot.image && snapshot.failed) {
			return (
				<div className="my-4 font-ui text-sm text-[var(--dust)]" role="status">
					Image snapshot could not be loaded.
				</div>
			);
		}
	}

	// Annotated learner images & PDF crops contain raster photos: never invert or strip white pixels.
	const invertible = !pending && result?.image === undefined;
	const hydrated = !pending && (!result?.image || Boolean(snapshot.image));
	const effectiveDark = invertible && (overrideInverted ?? (resolvedMode === "dark"));
	// When effectiveDark differs from the active theme mode, pick the matching opposite
	// exhibit plate (#222724 chalk in light mode; #faf8f2 paper in dark mode); otherwise
	// use the active theme's --exhibit-canvas so custom themes stay unified.
	const plateTone: ExhibitPlateTone = !invertible
		? "canvas"
		: effectiveDark && resolvedMode !== "dark"
			? "chalk"
			: !effectiveDark && resolvedMode === "dark"
				? "paper"
				: "canvas";
	const band =
		bandOverride ??
		resolveExhibitStageBand({
			preset: "visual",
			naturalWidth: naturalDims?.width,
			naturalHeight: naturalDims?.height,
		});

	const handleDownloadSvg = () => downloadFile("figure.svg", svg, "image/svg+xml");

	const openOverlay =
		hydrated && overlay
			? () =>
					overlay.openFigure(svg, {
						darkAdapted: effectiveDark,
						plateTone,
						stripRootWhiteBackdrop: invertible,
						title: "Figure",
						canTogglePlate: invertible,
						onTogglePlate: toggleInverted,
						onDownload: handleDownloadSvg,
					})
			: undefined;

	return (
		<ExhibitStage
			kind="figure"
			sizing="fixed-band"
			band={band}
			loaded={hydrated}
			paused={pending?.paused ?? false}
			plateTone={plateTone}
			label="Figure"
			pendingLabel={pending?.label ?? "Loading figure…"}
			pendingOverlay={pending?.overlay ?? pendingOverlay}
			testId={stageTestId ?? (hydrated ? "visual-card" : "visual-card-loading")}
			plateToggle={
				hydrated && invertible
					? {
							checked: effectiveDark,
							onChange: toggleInverted,
							label: "Switch exhibit light/dark plate",
							hint: effectiveDark ? "View on light paper" : "Adapt to dark board",
							testId: "toggle-invert-figure-brightness",
						}
					: undefined
			}
			download={
				hydrated
					? {
							onClick: handleDownloadSvg,
							label: "Download figure as SVG",
							hint: "Download SVG",
							testId: "visual-download",
						}
					: undefined
			}
			expand={
				openOverlay
					? {
							onClick: openOverlay,
							label: "Open figure fullscreen",
							hint: "Expand",
							testId: "visual-open",
						}
					: undefined
			}
			onCanvasExpand={openOverlay}
		>
			{hydrated ? (
				<div
					data-testid="visual-svg"
					data-dark-adapted={effectiveDark ? "true" : "false"}
					className="flex h-full w-full items-center justify-center"
				>
					<SvgImage
						svg={svg}
						width={naturalDims?.width}
						height={naturalDims?.height}
						stripRootWhiteBackdrop={invertible}
						darkAdapted={effectiveDark}
						className="block h-auto w-auto max-h-full max-w-full object-contain"
					/>
				</div>
			) : undefined}
		</ExhibitStage>
	);
}
