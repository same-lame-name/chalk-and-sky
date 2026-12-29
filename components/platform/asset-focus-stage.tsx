"use client";

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { FocusScope } from "@radix-ui/react-focus-scope";
import { hideOthers } from "aria-hidden";
import { CheckIcon, CopyIcon, DownloadIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { RemoveScroll } from "react-remove-scroll";
import { InvertDiscIcon } from "@/components/artifacts/invert-disc";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { ClassroomText } from "@/components/classroom-text";
import { useCopyFeedback } from "@/components/clipboard";
import { useFileDropTarget } from "@/components/file-drop-context";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import {
	InteractionLayerOwner,
	useInteractionLayer,
	useInteractionLayers,
	type CloseOutcome,
	type CloseReason,
} from "@/components/interaction-layers";
import { usePrefersReducedMotion } from "@/components/motion";
import {
	fitGraphView,
	fitZoomFor,
	formatZoomPercent,
	zoomedGraphView,
	type Viewport,
} from "@/components/pan-zoom";
import { Toggle } from "@/components/settings/controls";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

export type AssetFocusPlateTone = "canvas" | "paper" | "chalk";

export interface AssetFocusPlateToggle {
	readonly checked: boolean;
	readonly onChange: (next: boolean) => void;
	readonly label: string;
	readonly hint: string;
	readonly testId?: string;
}

export interface AssetFocusCopySource {
	readonly getText: () => string;
	readonly label?: string;
	readonly hint?: string;
	readonly testId?: string;
}

export interface AssetFocusDownload {
	readonly onClick: () => void;
	readonly label: string;
	readonly hint?: string;
	readonly testId?: string;
}

export interface AssetFocusBaseProps {
	open?: boolean;
	title: string;
	caption?: string;
	/** Optional custom content beside the title (e.g., Plan legend chips). */
	headerMeta?: ReactNode;
	ariaLabel?: string;
	testId?: string;
	closeTestId?: string;
	/** Canonical capability header actions: [Plate Toggle? · Copy Source? · Download? · Close ×]. */
	plateToggle?: AssetFocusPlateToggle;
	copySource?: AssetFocusCopySource;
	download?: AssetFocusDownload;
	/** Optional footer bar below the viewport (e.g., Plan step action bar or Demo error chip). */
	footer?: ReactNode;
	onClose: (reason?: CloseReason) => CloseOutcome | void;
}

export interface AssetFocusPanZoomProps extends AssetFocusBaseProps {
	mode: "pan-zoom";
	box: { readonly w: number; readonly h: number };
	hasContent: boolean;
	plateTone?: AssetFocusPlateTone;
	lockPanAtFloor?: boolean;
	contentWidthPx?: number;
	fitLabel?: string;
	fitTestId?: string;
	hintText?: string;
	dragIgnoreSelector?: string;
	viewportClassName?: string;
	viewportStyle?: CSSProperties;
	onViewportClick?: () => void;
	fallback?: ReactNode;
	/** Caller passes `<SvgImage>` (strict `<img>` isolation for untrusted visual SVGs) OR inline sanitized SVG DOM (Pele/TikZ/SMILES/ABC). */
	children: ReactNode;
}

export interface AssetFocusIframeProps extends AssetFocusBaseProps {
	mode: "iframe";
	srcDoc: string;
	iframeTitle?: string;
	/** Calibrated `.lh-svg-dark-adapt` filter when learner manually inverted a light-hardcoded demo. */
	darkAdapted?: boolean;
	iframeTestId?: string;
}

export type AssetFocusStageProps = AssetFocusPanZoomProps | AssetFocusIframeProps;

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		target.isContentEditable
	);
}

function plateToneClass(tone: AssetFocusPlateTone = "canvas"): string {
	switch (tone) {
		case "paper":
			return "bg-[var(--exhibit-paper-plate)]";
		case "chalk":
			return "bg-[var(--exhibit-chalk-plate)]";
		default:
			return "bg-[var(--exhibit-canvas)]";
	}
}

/**
 * Canonical centered, Electron-WCO-safe asset focus stage (`#24`, `UI-WS1`).
 *
 * Replaces divergent exhibit/demo overlays with ONE portaled, centered focus
 * frame guaranteed below Electron's Windows/Linux `titleBarOverlay` (`─ □ ×`)
 * via `--lh-focus-stage-top`, supporting both `pan-zoom` (with unified
 * `[ − | % | + ]` zoom capsule + `0/+/-` shortcuts + reduced-motion snapping)
 * and isolated `iframe` (`sandbox="allow-scripts"`) body modes.
 */
export function AssetFocusStage(props: AssetFocusStageProps): ReactNode {
	if (props.open === false) return null;
	return <OpenAssetFocusStage {...props} />;
}

function OpenAssetFocusStage(props: AssetFocusStageProps) {
	const {
		title,
		caption,
		headerMeta,
		ariaLabel,
		testId,
		closeTestId,
		plateToggle,
		copySource,
		download,
		footer,
		onClose,
	} = props;

	const controller = useInteractionLayers();
	const boundaryRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const popupHostRef = useRef<HTMLDivElement>(null);
	const openerRef = useRef<HTMLElement | null>(null);
	const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
	const [closing, setClosing] = useState(false);
	const closingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const focusAuthorityRef = useRef({ active: false, order: 0 });
	const reducedMotion = usePrefersReducedMotion();
	const { copied, copy } = useCopyFeedback(1500);

	const requestExitClose = useCallback(
		(reason?: CloseReason): CloseOutcome | void => {
			if (closing) return;
			// Non-browser / linkedom test environments without Web Animations API close synchronously.
			if (typeof document === "undefined" || typeof document.getAnimations !== "function") {
				return onClose(reason);
			}
			setClosing(true);
			const duration = reducedMotion ? 120 : 180;
			closingTimerRef.current = setTimeout(() => {
				closingTimerRef.current = null;
				onClose(reason);
			}, duration);
		},
		[closing, onClose, reducedMotion],
	);

	useEffect(
		() => () => {
			if (closingTimerRef.current !== null) clearTimeout(closingTimerRef.current);
		},
		[],
	);

	const layer = useInteractionLayer({
		kind: "view",
		enabled: Boolean(portalTarget) && !closing,
		freezeTranscript: true,
		rootRef: frameRef,
		portalRef: popupHostRef,
		onClose: requestExitClose,
	});

	useFileDropTarget({
		active: Boolean(portalTarget) && layer.active,
		priority: 460 + layer.order,
		policy: "none",
		label: "Close preview to attach files",
		rejectReason: "Close the expanded preview to attach files.",
	});

	const backdropGesture = useBackdropDismiss(() => {
		if (controller.isLayerEligible(layer.id)) {
			controller.requestClose(layer.id, "backdrop");
		}
	});

	useLayoutEffect(() => {
		const active = document.activeElement;
		openerRef.current = active instanceof HTMLElement ? active : null;
		setPortalTarget(document.body);
	}, []);

	useLayoutEffect(() => {
		if (!layer.active || !boundaryRef.current) return;
		return hideOthers(boundaryRef.current);
	}, [layer.active]);

	useLayoutEffect(() => {
		focusAuthorityRef.current = { active: layer.active, order: layer.order };
	});

	useLayoutEffect(
		() => () => {
			const authority = focusAuthorityRef.current;
			if (!authority.active) return;
			const generation = controller.getGeneration();
			const focusRevision = controller.getFocusRevision();
			const opener = openerRef.current;
			setTimeout(() => {
				controller.restoreFocus(opener, generation, focusRevision);
			}, 0);
		},
		[controller],
	);

	// ── Pan-zoom viewport state (only active when mode === "pan-zoom") ──
	const isPanZoom = props.mode === "pan-zoom";
	const box = isPanZoom ? props.box : { w: 0, h: 0 };
	const hasContent = isPanZoom ? props.hasContent : false;
	const lockPanAtFloor = isPanZoom ? (props.lockPanAtFloor ?? true) : true;
	const dragIgnoreSelector = isPanZoom ? (props.dragIgnoreSelector ?? "button") : "button";

	const viewportRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ w: 0, h: 0 });
	useEffect(() => {
		if (!isPanZoom || !portalTarget) return;
		const el = viewportRef.current;
		if (!el) return;
		let rafId: number | null = null;
		const readSize = () => {
			rafId = null;
			const w = el.clientWidth;
			const h = el.clientHeight;
			setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
		};
		const measure = () => {
			if (typeof requestAnimationFrame !== "function") {
				readSize();
				return;
			}
			if (rafId !== null) return;
			rafId = requestAnimationFrame(readSize);
		};
		readSize();
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
		ro?.observe(el);
		return () => {
			if (rafId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
			ro?.disconnect();
		};
	}, [isPanZoom, portalTarget]);

	const fitZoom = useMemo(() => fitZoomFor(box, size), [box.w, box.h, size.w, size.h]);
	const fittedView = useMemo(
		() => (size.w > 0 && size.h > 0 && hasContent ? fitGraphView(box, size, fitZoom) : null),
		[box.w, box.h, size.w, size.h, fitZoom, hasContent],
	);
	const [view, setView] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
	const [userAdjusted, setUserAdjusted] = useState(false);
	const userAdjustedRef = useRef(false);
	const activeView = userAdjusted || !fittedView ? view : fittedView;
	const atFloor = activeView.zoom <= fitZoom + 1e-9;
	const settled = Boolean(fittedView);
	const [panning, setPanning] = useState(false);

	useEffect(() => {
		if (lockPanAtFloor && atFloor && userAdjustedRef.current) {
			userAdjustedRef.current = false;
			setUserAdjusted(false);
		}
	}, [lockPanAtFloor, atFloor]);

	useEffect(() => {
		if (!isPanZoom || !portalTarget) return;
		const el = viewportRef.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
			const factor = Math.exp(-dy * 0.0015);
			const rect = el.getBoundingClientRect();
			const base = userAdjustedRef.current ? undefined : fittedView;
			setView((v) =>
				zoomedGraphView(base ?? v, factor, fitZoom, { x: e.clientX - rect.left, y: e.clientY - rect.top }, box, size),
			);
			userAdjustedRef.current = true;
			setUserAdjusted(true);
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [isPanZoom, portalTarget, fitZoom, fittedView, box.w, box.h, size.w, size.h]);

	const stepZoom = useCallback(
		(factor: number) => {
			const base = userAdjustedRef.current ? undefined : fittedView;
			userAdjustedRef.current = true;
			setUserAdjusted(true);
			setView((v) =>
				zoomedGraphView(base ?? v, factor, fitZoom, { x: size.w / 2, y: size.h / 2 }, box, size),
			);
		},
		[fittedView, fitZoom, box.w, box.h, size.w, size.h],
	);

	const fitView = useCallback(() => {
		userAdjustedRef.current = false;
		setUserAdjusted(false);
		if (!fittedView) return;
		setView(fittedView);
	}, [fittedView]);

	// Keyboard zoom shortcuts (`0` = fit, `+`/`=` = zoom in, `-`/`_` = zoom out)
	useEffect(() => {
		if (!isPanZoom || !layer.isTop) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (isEditableTarget(e.target)) return;
			if (e.key === "0") {
				e.preventDefault();
				fitView();
			} else if (e.key === "+" || e.key === "=") {
				e.preventDefault();
				stepZoom(1.25);
			} else if (e.key === "-" || e.key === "_") {
				e.preventDefault();
				stepZoom(1 / 1.25);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isPanZoom, layer.isTop, fitView, stepZoom]);

	const dragRef = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
	const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		if ((e.target as HTMLElement | null)?.closest?.(dragIgnoreSelector)) return;
		if (lockPanAtFloor && atFloor) return;
		dragRef.current = { px: e.clientX, py: e.clientY, x: activeView.x, y: activeView.y, moved: false };
		setPanning(true);
		e.currentTarget.classList.add("cursor-grabbing");
		e.currentTarget.setPointerCapture?.(e.pointerId);
	};
	const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = dragRef.current;
		if (!d) return;
		if (!lockPanAtFloor ? Math.hypot(e.clientX - d.px, e.clientY - d.py) > 4 : true) {
			d.moved = true;
		}
		const base = userAdjustedRef.current ? undefined : fittedView;
		setView((v) => {
			const cur = base ?? v;
			if (lockPanAtFloor && cur.zoom <= fitZoom + 1e-9) return cur;
			return { ...cur, x: d.x + (e.clientX - d.px), y: d.y + (e.clientY - d.py) };
		});
		if (!userAdjustedRef.current) {
			userAdjustedRef.current = true;
			setUserAdjusted(true);
		}
	};
	const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = dragRef.current;
		if (d) {
			dragRef.current = null;
			if (d.moved) {
				userAdjustedRef.current = true;
				setUserAdjusted(true);
			}
		}
		setPanning(false);
		e.currentTarget.classList.remove("cursor-grabbing");
	};

	const iconBtnClass =
		"inline-flex size-8 [@media(pointer:coarse)]:size-11 shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]";

	const stageTree = (
		<InteractionLayerOwner.Provider value={layer.id}>
			<RemoveScroll
				enabled={
					layer.active &&
					typeof window !== "undefined" &&
					typeof window.getComputedStyle === "function"
				}
				forwardProps
			>
				<FocusScope
					asChild
					loop={false}
					trapped={layer.active && typeof MutationObserver !== "undefined"}
					onMountAutoFocus={(e) => {
						e.preventDefault();
						frameRef.current?.focus({ preventScroll: true });
					}}
					onUnmountAutoFocus={(e) => {
						e.preventDefault();
					}}
				>
					<div
						ref={boundaryRef}
						data-interaction-layer={layer.id}
						data-testid="asset-focus-backdrop"
						data-closing={closing ? "true" : undefined}
						className={cn(
							"lh-no-drag fixed inset-0 flex items-center justify-center bg-black/32 backdrop-blur-[2px]",
							closing ? "lh-focus-backdrop-out pointer-events-none" : "lh-focus-backdrop-in",
						)}
						style={{
							zIndex: INTERACTION_LAYER_Z_BASE + layer.order,
							paddingTop: "var(--lh-focus-stage-top)",
							paddingBottom: "1.5rem",
							paddingLeft: "1.5rem",
							paddingRight: "1.5rem",
						}}
						{...backdropGesture}
					>
						<div
							ref={frameRef}
							role="dialog"
							aria-modal={layer.active || undefined}
							aria-label={ariaLabel ?? title}
							tabIndex={-1}
							data-asset-focus-stage=""
							data-asset-focus-mode={props.mode}
							data-testid={testId ?? "asset-focus-stage"}
							className={cn(
								"lh-no-drag flex h-full w-full max-w-[min(1280px,calc(100vw-3rem))] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] text-[var(--chalk)] shadow-2xl outline-none",
								closing ? "lh-focus-stage-out" : "lh-focus-stage-in",
							)}
						>
							{/* Canonical Capability Header: [Title · Caption · Meta] ... [Plate? · Copy? · Download? · Close ×] */}
							<div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2.5">
								<div className="flex min-w-0 flex-1 items-baseline gap-2.5">
									<h2 className="truncate font-ui text-sm font-semibold text-[var(--chalk)]">
										<ClassroomText variant="inline">{title}</ClassroomText>
									</h2>
									{caption && (
										<span
											data-testid="asset-focus-caption"
											className="min-w-0 truncate font-ui text-xs text-[var(--dust)]"
										>
											<ClassroomText variant="inline">{caption}</ClassroomText>
										</span>
									)}
									{headerMeta}
								</div>
								<div
									data-testid="asset-focus-actions"
									className="flex shrink-0 items-center gap-1.5"
								>
									{plateToggle && (
										<Hint label={plateToggle.hint} side="bottom">
											<span className="inline-flex">
												<Toggle
													touchTarget="rail"
													checked={plateToggle.checked}
													onChange={plateToggle.onChange}
													label={plateToggle.label}
													testId={plateToggle.testId}
													discIcon={<InvertDiscIcon className="size-3" />}
												/>
											</span>
										</Hint>
									)}
									{copySource && (
										<Hint
											label={copied ? "Copied" : (copySource.hint ?? "Copy source")}
											side="bottom"
										>
											<button
												type="button"
												aria-label={copySource.label ?? "Copy source"}
												data-testid={copySource.testId ?? "asset-focus-copy"}
												onClick={() => void copy(copySource.getText())}
												className={iconBtnClass}
											>
												{copied ? (
													<CheckIcon
														aria-hidden="true"
														className="size-4 text-[var(--tick)]"
													/>
												) : (
													<CopyIcon aria-hidden="true" className="size-4" />
												)}
											</button>
										</Hint>
									)}
									{download && (
										<Hint label={download.hint ?? download.label} side="bottom">
											<button
												type="button"
												aria-label={download.label}
												data-testid={download.testId ?? "asset-focus-download"}
												onClick={download.onClick}
												className={iconBtnClass}
											>
												<DownloadIcon aria-hidden="true" className="size-4" />
											</button>
										</Hint>
									)}
									<Hint label="Close" binding="escape" side="bottom">
										<button
											type="button"
											aria-label="Close"
											data-testid={closeTestId ?? "asset-focus-close"}
											onClick={() => requestExitClose("dismiss")}
											className={iconBtnClass}
										>
											<XIcon aria-hidden="true" className="size-4" />
										</button>
									</Hint>
								</div>
							</div>

							{/* Dual Body Mode */}
							{props.mode === "pan-zoom" ? (
								<div
									ref={viewportRef}
									data-testid="asset-focus-viewport"
									data-plate-tone={props.plateTone ?? "canvas"}
									className={cn(
										"relative min-h-0 flex-1 touch-none overflow-hidden select-none",
										plateToneClass(props.plateTone),
										lockPanAtFloor && atFloor ? "cursor-default" : "cursor-grab",
										props.viewportClassName,
									)}
									style={props.viewportStyle}
									onClick={
										props.onViewportClick
											? () => {
													if (!dragRef.current?.moved) props.onViewportClick?.();
												}
											: undefined
									}
									onPointerDown={startDrag}
									onPointerMove={moveDrag}
									onPointerUp={endDrag}
									onPointerCancel={endDrag}
									onLostPointerCapture={endDrag}
								>
									{props.hasContent ? (
										<>
											<div
												data-testid="asset-focus-canvas"
												className="absolute left-0 top-0 origin-top-left"
												style={{
													...(props.contentWidthPx !== undefined
														? { width: `${props.contentWidthPx}px` }
														: {}),
													transform: `translate(${activeView.x}px, ${activeView.y}px) scale(${activeView.zoom})`,
													opacity: settled ? 1 : 0,
													transition:
														panning || !settled || reducedMotion
															? "none"
															: userAdjusted
																? "transform 180ms ease-out, opacity 160ms ease-out"
																: "opacity 160ms ease-out",
												}}
											>
												{props.children}
											</div>
											<div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-2 p-3">
												<span className="rounded-md bg-[var(--board)]/82 px-2 py-0.5 font-ui text-xs text-[var(--dust)] backdrop-blur-xs">
													{props.hintText ?? "Drag to pan · scroll to zoom"}
												</span>
												<div
													role="group"
													aria-label="Zoom controls"
													data-testid="asset-focus-zoom-capsule"
													className="pointer-events-auto inline-flex items-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--board-raised)]/92 shadow-sm backdrop-blur-sm"
												>
													<Hint label="Zoom out" binding="-" side="top">
														<button
															type="button"
															aria-label="Zoom out"
															data-testid="asset-focus-zoom-out"
															onClick={(e) => {
																e.stopPropagation();
																stepZoom(1 / 1.25);
															}}
															className="flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
														>
															<MinusIcon aria-hidden="true" className="size-3.5" />
														</button>
													</Hint>
													<Hint label={props.fitLabel ?? "Fit to view"} binding="0" side="top">
														<button
															type="button"
															aria-label={props.fitLabel ?? "Fit to view"}
															data-testid={props.fitTestId ?? "asset-focus-fit"}
															onClick={(e) => {
																e.stopPropagation();
																fitView();
															}}
															className="flex h-7 [@media(pointer:coarse)]:h-11 min-w-[3.5rem] cursor-pointer items-center justify-center border-x border-[var(--line)]/70 px-2 font-ui text-xs font-medium tabular-nums text-[var(--chalk)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)]"
														>
															{formatZoomPercent(activeView.zoom)}
														</button>
													</Hint>
													<Hint label="Zoom in" binding="+" side="top">
														<button
															type="button"
															aria-label="Zoom in"
															data-testid="asset-focus-zoom-in"
															onClick={(e) => {
																e.stopPropagation();
																stepZoom(1.25);
															}}
															className="flex size-7 [@media(pointer:coarse)]:size-11 cursor-pointer items-center justify-center text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_7%,transparent)] hover:text-[var(--chalk)]"
														>
															<PlusIcon aria-hidden="true" className="size-3.5" />
														</button>
													</Hint>
												</div>
											</div>
										</>
									) : (
										<div className="flex h-full w-full items-center justify-center p-6">
											{props.fallback ?? null}
										</div>
									)}
								</div>
							) : (
								<iframe
									title={props.iframeTitle ?? title}
									sandbox="allow-scripts"
									srcDoc={props.srcDoc}
									data-testid={props.iframeTestId ?? "asset-focus-iframe"}
									className={cn(
										"min-h-0 w-full flex-1 border-0 bg-[var(--board)]",
										props.darkAdapted && "lh-svg-dark-adapt",
									)}
								/>
							)}

							{footer && (
								<div className="shrink-0 border-t border-[var(--line)] bg-[var(--board-raised)] px-4 py-2.5">
									{footer}
								</div>
							)}
						</div>
						<div
							ref={popupHostRef}
							data-interaction-popup-host={layer.id}
							style={{ isolation: "isolate" }}
						/>
					</div>
				</FocusScope>
			</RemoveScroll>
		</InteractionLayerOwner.Provider>
	);

	return portalTarget ? createPortal(stageTree, portalTarget) : stageTree;
}
