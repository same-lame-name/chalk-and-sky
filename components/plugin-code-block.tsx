"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
	parseFenceSlotMeta,
	resolveExhibitStageBand,
	type ExhibitSizingMode,
	type PluginCodeBlockProps,
} from "@/src/core";
import { ChalkWaveSlot } from "@/components/chalk-wave-slot";
import { ExhibitStage, type ExhibitPlateTone } from "@/components/exhibit-stage";
import { findSeededCodeBlockSlot, usePlugins } from "@/components/plugins";
import { useAppearance } from "@/components/settings/appearance";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { useSessionMermaid } from "@/components/session-mermaid-context";
import { serializeStandaloneSvg } from "@/lib/svg-export";
import { cn } from "@/lib/utils";
import {
	type CodeBlockRegistration,
	type PluginMount,
	type ToolRendererRegistration,
} from "@/components/plugin-manager";
import {
	getCachedCodeBlockHeightRem,
	rememberCodeBlockHeightPx,
} from "@/components/plugin-code-block-cache";

export function RendererMount({
	registration,
	mount,
	label,
	fallback,
	collapseFallback = false,
	displayOnly = false,
	fillHeight = false,
	onSettled,
	onFailed,
	containerRef,
}: {
	registration: CodeBlockRegistration | ToolRendererRegistration;
	mount: PluginMount;
	label: string;
	fallback: ReactNode;
	collapseFallback?: boolean;
	displayOnly?: boolean;
	/** Preserve 100% height chain inside `fixed-band` stages so tall SVGs scale via `max-height: 100%`. */
	fillHeight?: boolean;
	onSettled?: () => void;
	onFailed?: () => void;
	containerRef?: React.RefObject<HTMLDivElement | null>;
}) {
	const { manager } = usePlugins();
	const internalRef = useRef<HTMLDivElement>(null);
	const container = containerRef ?? internalRef;
	const [failure, setFailure] = useState<{ mount: PluginMount; error: string }>();
	const failed = failure?.mount === mount;
	const callbacksRef = useRef({ onSettled, onFailed });
	callbacksRef.current = { onSettled, onFailed };
	useEffect(() => {
		if (!manager || !container.current) return;
		return manager.mountRenderer(
			registration,
			mount,
			container.current,
			(error) => {
				setFailure({ mount, error });
				callbacksRef.current.onFailed?.();
			},
			() => {
				callbacksRef.current.onSettled?.();
			},
		);
	}, [manager, registration, mount, container]);
	if (!manager) return <>{fallback}</>;
	if (failed) {
		if (collapseFallback) {
			return (
				<div className="my-2 w-full rounded-xl border border-[var(--line)] bg-[var(--board-raised)] px-3.5 py-2.5 text-sm">
					<p role="alert" className="text-xs font-medium text-[var(--dust)]">
						<span className="text-[var(--miss)]">Unable to render {label.toLowerCase()}</span>
						{failure.error ? ` — ${failure.error}` : ""}
					</p>
					{displayOnly ? (
						<div className="mt-2">{fallback}</div>
					) : (
						<details className="mt-2">
							<summary className="cursor-pointer select-none text-xs text-[var(--dust)] hover:text-[var(--chalk)]">
								View source
							</summary>
							<div className="mt-2">{fallback}</div>
						</details>
					)}
				</div>
			);
		}
		return (
			<>
				<p role="alert" className="text-xs text-[var(--miss)]">
					{label}: {failure.error}
				</p>
				{fallback}
			</>
		);
	}
	return <div ref={container} data-plugin-renderer={label} className={cn("min-w-0 w-full", fillHeight && "h-full")} />;
}

function defaultSizingForCodeBlock(): ExhibitSizingMode {
	return "min-band";
}

export function PluginCodeBlock({
	language,
	source,
	meta,
	incomplete,
	fallback,
	displayOnly = false,
}: Omit<PluginCodeBlockProps, "signal"> & { fallback: ReactNode; displayOnly?: boolean }) {
	const { snapshot, slotManifests } = usePlugins();
	const { resolvedMode } = useAppearance();
	const overlay = useSessionMermaid();
	const registration = snapshot.codeBlocks.find((entry) => entry.renderer.language === language);
	const seeded = findSeededCodeBlockSlot(snapshot, slotManifests, language);
	const supportsPlateToggle = Boolean(registration?.renderer.slot?.plateToggle ?? seeded?.decl.plateToggle);
	const [plateOverride, setPlateOverride] = useState<boolean | undefined>(undefined);
	const effectiveDark = supportsPlateToggle ? (plateOverride ?? (resolvedMode === "dark")) : resolvedMode === "dark";
	const plateTone: ExhibitPlateTone = !supportsPlateToggle
		? "canvas"
		: effectiveDark && resolvedMode !== "dark"
			? "chalk"
			: !effectiveDark && resolvedMode === "dark"
				? "paper"
				: "canvas";

	// Client-side height memory LRU (rem-based, zero hardcoded px) so revisiting
	// chats with client-compiled `min-band` blocks (e.g. TikZ/ABC) reserves exact viewport height.
	// Deferred until after hydration so SSR and initial client render match byte-for-byte.
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => {
		setHydrated(true);
	}, []);
	const cachedHeightRem = useMemo(
		() => (hydrated && !incomplete ? getCachedCodeBlockHeightRem(language, source) : undefined),
		[hydrated, language, source, incomplete],
	);
	// Optional coarse fence aspect hint (e.g., ```tikz square / wide / portrait)
	// used on cold first render before the exact LRU height is cached.
	const fenceHints = useMemo(() => parseFenceSlotMeta(meta), [meta]);

	// While a diagram/notation fence is still streaming (`incomplete === true`),
	// avoid tearing down and remounting on every streamed token so the calm
	// loading placeholder stays steady until the fence closes.
	const stableSource = incomplete ? "__streaming__" : source;
	const stableMeta = incomplete ? "__streaming__" : meta;
	const latestRef = useRef({ source, meta });
	latestRef.current = { source, meta };
	const mount = useMemo<PluginMount>(
		() => (container, signal) =>
			registration?.renderer.mount(container, {
				language,
				source: incomplete ? latestRef.current.source : source,
				meta: incomplete ? latestRef.current.meta : meta,
				incomplete,
				signal,
			}),
		// Intentionally keyed on `stableSource`/`stableMeta` rather than raw
		// `source`/`meta` so incomplete streamed blocks stay mounted without flicker.
		[registration, language, stableSource, stableMeta, incomplete],
	);

	const resolvedSizing: ExhibitSizingMode =
		registration?.renderer.slot?.sizing ?? seeded?.decl.sizing ?? defaultSizingForCodeBlock();

	const containerRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const [settledState, setSettledState] = useState<{ mount: PluginMount; hasSvg: boolean } | null>(null);
	const [failedState, setFailedState] = useState<{ mount: PluginMount } | null>(null);

	const handleSettled = useCallback(() => {
		const hasSvg = Boolean(containerRef.current?.querySelector("svg"));
		setSettledState({ mount, hasSvg });
		// Only record LRU height for `min-band` stages (e.g. TikZ, ABC). Fixed-band stages
		// (`smiles`) already lock deterministic height (`0.00px` CLS without LRU). Measure
		// `viewportRef` (not padded `containerRef`) so cached height matches `explicitHeight` 1:1.
		if (incomplete || !hasSvg || resolvedSizing !== "min-band") return;
		const measure = () => {
			const h = (viewportRef.current ?? containerRef.current)?.getBoundingClientRect?.().height;
			if (typeof h === "number" && h > 0) {
				rememberCodeBlockHeightPx(language, source, h);
			}
		};
		if (typeof requestAnimationFrame === "function") requestAnimationFrame(measure);
		else measure();
	}, [mount, incomplete, resolvedSizing, language, source]);

	const handleFailed = useCallback(() => {
		setFailedState({ mount });
	}, [mount]);

	const friendlyLabel = seeded?.decl.label ?? `Plugin code block (${language})`;
	const railLabel = seeded?.decl.label ?? language.toUpperCase();

	if (!registration) {
		const pluginActivating = Boolean(seeded?.activating);
		// Before /api/plugins resolves (`snapshot.loading`), SSR `initialSlotManifests`
		// or a previously cached height still reserves the exact `<ExhibitStage>` on
		// SSR Frame 0 (eliminating the `CodeBlock → Mist → SVG` 3-state flash).
		const cachedColdLoad = snapshot.loading && cachedHeightRem !== undefined;
		if (pluginActivating || cachedColdLoad) {
			const presentation = seeded?.decl.presentation ?? "stage";
			if (presentation === "inline") {
				return (
					<ChalkWaveSlot
						loaded={false}
						preset={seeded?.decl.slot ?? "diagram"}
						aspect={cachedHeightRem === undefined ? fenceHints.aspect : undefined}
						label={seeded?.decl.pendingLabel}
						minHeight={cachedHeightRem !== undefined ? `${cachedHeightRem}rem` : undefined}
						captionReserve={false}
						testId="plugin-code-block-loading"
						className="my-3"
					/>
				);
			}
			const sizing = seeded?.decl.sizing ?? defaultSizingForCodeBlock();
			const band = resolveExhibitStageBand({
				defaultBand: seeded?.decl.band,
				preset: seeded?.decl.slot ?? "diagram",
				aspect: fenceHints.aspect,
			});
			const stageCachedHeight = sizing === "min-band" && cachedHeightRem !== undefined ? `${cachedHeightRem}rem` : undefined;
			return (
				<ExhibitStage
					kind="plugin"
					sizing={sizing}
					band={band}
					loaded={false}
					label={railLabel}
					pendingLabel={seeded?.decl.pendingLabel}
					explicitHeight={stageCachedHeight}
					displayOnly={displayOnly}
					testId="plugin-code-block-loading"
				/>
			);
		}
		return <>{fallback}</>;
	}

	const slot = registration.renderer.slot;
	if (!slot) {
		return (
			<RendererMount
				registration={registration}
				mount={mount}
				label={friendlyLabel}
				fallback={fallback}
				collapseFallback
				displayOnly={displayOnly}
			/>
		);
	}

	const isSettled = !incomplete && settledState?.mount === mount;
	const isFailed = failedState?.mount === mount;
	const loaded = isSettled || isFailed;
	const hasSvg = isSettled && settledState.hasSvg;
	const isErrorFallback = isFailed || (isSettled && !hasSvg);

	const presentation = slot.presentation ?? seeded?.decl.presentation ?? "stage";
	if (presentation === "inline") {
		return (
			<ChalkWaveSlot
				loaded={loaded}
				preset={slot.preset ?? "diagram"}
				aspect={cachedHeightRem === undefined ? fenceHints.aspect : undefined}
				label={slot.label ?? seeded?.decl.pendingLabel}
				aspectRatio={cachedHeightRem === undefined ? slot.aspectRatio : undefined}
				minHeight={cachedHeightRem !== undefined ? `${cachedHeightRem}rem` : slot.minHeight}
				captionReserve={false}
				testId="plugin-code-block-slot"
				className="my-3"
			>
				<RendererMount
					registration={registration}
					mount={mount}
					label={friendlyLabel}
					fallback={fallback}
					collapseFallback
					displayOnly={displayOnly}
					containerRef={containerRef}
					onSettled={handleSettled}
					onFailed={handleFailed}
				/>
			</ChalkWaveSlot>
		);
	}

	const sizing = resolvedSizing;
	const band = resolveExhibitStageBand({
		defaultBand: slot.band ?? seeded?.decl.band,
		preset: slot.preset ?? seeded?.decl.slot ?? "diagram",
		aspect: fenceHints.aspect,
		aspectRatio: slot.aspectRatio,
	});
	const stageCachedHeight = sizing === "min-band" && cachedHeightRem !== undefined ? `${cachedHeightRem}rem` : undefined;

	const handleDownloadSvg = () => {
		const liveSvg = containerRef.current?.querySelector("svg");
		if (!liveSvg) return;
		const serialized = serializeStandaloneSvg(liveSvg, { backdropElement: viewportRef.current });
		downloadFile(`${slugFilename(railLabel)}.svg`, serialized, "image/svg+xml");
	};

	const overlayWrapperClass = slot.wrapperClassName ?? seeded?.decl.wrapperClassName;
	const openOverlay =
		hasSvg && overlay?.openPluginSvg
			? () => {
					const liveSvg = containerRef.current?.querySelector("svg");
					if (!liveSvg) return;
					const rect = liveSvg.getBoundingClientRect?.();
					const box =
						rect && Number.isFinite(rect.width) && Number.isFinite(rect.height) && rect.width > 0 && rect.height > 0
							? { w: Math.ceil(rect.width), h: Math.ceil(rect.height) }
							: undefined;
					overlay.openPluginSvg!({
						svg: liveSvg.outerHTML,
						title: railLabel,
						language,
						plateTone,
						copySourceText: source,
						canTogglePlate: supportsPlateToggle,
						darkAdapted: effectiveDark,
						onTogglePlate: setPlateOverride,
						onDownload: handleDownloadSvg,
						...(overlayWrapperClass ? { wrapperClassName: overlayWrapperClass } : {}),
						...(box ? { box } : {}),
					});
				}
			: undefined;

	return (
		<ExhibitStage
			kind="plugin"
			sizing={sizing}
			band={band}
			loaded={loaded}
			collapseHeight={isErrorFallback}
			plateTone={plateTone}
			label={railLabel}
			pendingLabel={slot.label ?? seeded?.decl.pendingLabel}
			explicitHeight={stageCachedHeight}
			explicitMinHeight={stageCachedHeight === undefined ? slot.minHeight : undefined}
			displayOnly={displayOnly}
			viewportRef={viewportRef}
			contentClassName="p-3 sm:p-4"
			testId="plugin-code-block-slot"
			plateToggle={
				supportsPlateToggle && hasSvg
					? {
							checked: effectiveDark,
							onChange: setPlateOverride,
							label: "Switch diagram light/dark plate",
							hint: effectiveDark ? "View on light paper" : "Adapt to dark board",
							testId: "plugin-code-block-plate-toggle",
						}
					: undefined
			}
			copySource={
				loaded
					? {
							getText: () => source,
							label: `Copy ${railLabel.toLowerCase()} source`,
							hint: "Copy source",
							testId: "plugin-code-block-copy",
						}
					: undefined
			}
			download={
				hasSvg
					? {
							onClick: handleDownloadSvg,
							label: `Download ${railLabel.toLowerCase()} as SVG`,
							hint: "Download SVG",
							testId: "plugin-code-block-download",
						}
					: undefined
			}
			expand={
				openOverlay
					? {
							onClick: openOverlay,
							label: `Expand ${railLabel.toLowerCase()}`,
							hint: "Expand",
							testId: "plugin-code-block-expand",
						}
					: undefined
			}
			onCanvasExpand={openOverlay}
		>
			<RendererMount
				registration={registration}
				mount={mount}
				label={friendlyLabel}
				fallback={fallback}
				collapseFallback
				displayOnly={displayOnly}
				fillHeight={sizing === "fixed-band" && !isErrorFallback}
				containerRef={containerRef}
				onSettled={handleSettled}
				onFailed={handleFailed}
			/>
		</ExhibitStage>
	);
}
