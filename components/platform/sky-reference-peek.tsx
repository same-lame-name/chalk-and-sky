"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftIcon, ArrowRightIcon, XIcon } from "lucide-react";
import { ClassroomText } from "@/components/classroom-text";
import { BrailleSpinner } from "@/components/braille-spinner";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { useInteractionLayer } from "@/components/interaction-layers";
import { computeMenuPlacement } from "@/components/menu-shell";
import { KnowledgeConstellationIcon } from "@/components/room-rail";
import { Hint } from "@/components/ui/hint";
import type { SkyNodeEvidenceSummary } from "@/src/core";

export interface SkyPeekNeighbor {
	readonly id: string;
	readonly name: string;
	readonly statement: string;
}

export interface SkyPeekData {
	readonly canonicalId: string;
	readonly node: { readonly id: string; readonly name: string; readonly statement: string };
	readonly buildsOn: readonly SkyPeekNeighbor[];
	readonly leadsTo: readonly SkyPeekNeighbor[];
	readonly provenance: readonly string[];
	readonly evidence?: SkyNodeEvidenceSummary | null;
}

export interface SkyPeekAnchorRect {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
	readonly width: number;
	readonly height: number;
}

export interface SkyReferencePeekProps {
	nodeId: string | null;
	anchorRect?: SkyPeekAnchorRect | null;
	canGoBack?: boolean;
	onBack?: () => void;
	onClose: () => void;
	onSelectNode: (nodeId: string) => void;
	onOpenInSky: (canonicalId: string, title?: string) => void;
}

const PEEK_WIDTH = 392;
const VIEWPORT_EDGE = 12;

/**
 * Calm in-place citation lens for `[sky:<id>]` pins.
 * Anchors beside the clicked pin (like SideThreadPopover), wraps prose cleanly
 * at comfortable reading measure (zero horizontal scroll), supports stepping
 * back through visited neighbors, and keeps "Open in Your Sky" as a quiet
 * secondary link rather than a competing primary CTA.
 */
export function SkyReferencePeek({
	nodeId,
	anchorRect = null,
	canGoBack = false,
	onBack,
	onClose,
	onSelectNode,
	onOpenInSky,
}: SkyReferencePeekProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const [data, setData] = useState<SkyPeekData | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [placement, setPlacement] = useState<{
		left?: number;
		right?: number;
		top?: number;
		bottom?: number;
		width?: number;
		maxHeight?: number;
	} | null>(null);

	const layer = useInteractionLayer({
		kind: "popup",
		enabled: Boolean(nodeId),
		rootRef: panelRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		if (!nodeId) {
			setData(null);
			setError(null);
			setLoading(false);
			return;
		}
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		fetch(`/api/graph/nodes/${encodeURIComponent(nodeId)}?neighbors=1`, {
			method: "GET",
			cache: "no-store",
			signal: controller.signal,
		})
			.then(async (res) => {
				if (res.status === 404) {
					throw new Error("This idea is no longer in Your Sky.");
				}
				if (!res.ok) {
					throw new Error("Couldn't load this idea right now.");
				}
				const body = (await res.json()) as Partial<SkyPeekData>;
				if (!body?.node) throw new Error("This idea is no longer in Your Sky.");
				if (controller.signal.aborted) return;
				setData({
					canonicalId: body.canonicalId || body.node.id,
					node: body.node,
					buildsOn: Array.isArray(body.buildsOn) ? body.buildsOn : [],
					leadsTo: Array.isArray(body.leadsTo) ? body.leadsTo : [],
					provenance: Array.isArray(body.provenance) ? body.provenance : [],
					evidence: body.evidence ?? null,
				});
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setError(err instanceof Error ? err.message : "Couldn't load this idea right now.");
				setData(null);
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [nodeId]);

	// Place anchored cleanly beside the clicked `[sky:]` chip when available on desktop,
	// falling back to a calm docked card on narrow screens or unanchored invokes.
	useLayoutEffect(() => {
		if (!nodeId || typeof window === "undefined") {
			setPlacement(null);
			return;
		}
		const compute = () => {
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const isNarrow = vw < 760;
			if (!anchorRect || isNarrow || (anchorRect.width === 0 && anchorRect.height === 0)) {
				setPlacement(null);
				return;
			}
			const width = Math.min(PEEK_WIDTH, vw - VIEWPORT_EDGE * 2);
			const measuredH = panelRef.current?.getBoundingClientRect().height || 260;
			const placed = computeMenuPlacement(
				anchorRect,
				{ width: vw, height: vh },
				measuredH,
				"down",
				"left",
			);
			const rawLeft = typeof placed.style.left === "number" ? placed.style.left : anchorRect.left;
			const clampedLeft = Math.max(VIEWPORT_EDGE, Math.min(rawLeft, vw - width - VIEWPORT_EDGE));
			const headerFloor = 64;
			if (placed.side === "down" && typeof placed.style.top === "number") {
				const top = Math.max(headerFloor, placed.style.top);
				setPlacement({
					left: clampedLeft,
					top,
					width,
					maxHeight: Math.max(180, Math.min(440, vh - top - VIEWPORT_EDGE)),
				});
			} else {
				const bottom = typeof placed.style.bottom === "number" ? placed.style.bottom : VIEWPORT_EDGE;
				setPlacement({
					left: clampedLeft,
					bottom,
					width,
					maxHeight: Math.max(180, Math.min(440, vh - bottom - headerFloor)),
				});
			}
		};
		compute();
		window.addEventListener("resize", compute);
		return () => window.removeEventListener("resize", compute);
	}, [nodeId, anchorRect, data, loading, error]);

	useEffect(() => {
		if (!nodeId) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && panelRef.current?.contains(target)) return;
			onClose();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [nodeId, onClose]);

	if (!nodeId || typeof document === "undefined") return null;

	const card = (
		<div
			ref={panelRef}
			role="dialog"
			aria-label={data?.node.name ?? "Sky idea preview"}
			data-testid="sky-reference-peek"
			style={{
				zIndex: INTERACTION_LAYER_Z_BASE + layer.order,
				...(placement
					? {
							left: placement.left,
							top: placement.top,
							bottom: placement.bottom,
							width: placement.width,
							maxHeight: placement.maxHeight,
						}
					: {}),
			}}
			className={
				placement
					? "lh-no-drag lh-card-lift fixed flex flex-col overflow-hidden rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] text-[var(--chalk)] shadow-xl"
					: "lh-no-drag lh-card-lift fixed inset-x-3 bottom-3 mx-auto flex max-h-[min(440px,calc(100dvh-5rem))] w-auto max-w-[400px] flex-col overflow-hidden rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] text-[var(--chalk)] shadow-xl md:inset-x-auto md:right-6 md:bottom-6 md:w-[392px]"
			}
		>
			<div className="flex items-center justify-between gap-2 border-b border-[var(--line)]/80 px-3.5 py-2.5">
				<div className="flex min-w-0 items-center gap-2">
					{canGoBack && onBack ? (
						<Hint label="Previous idea" side="bottom">
							<button
								type="button"
								aria-label="Previous idea"
								data-testid="sky-peek-back"
								onClick={onBack}
								className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[var(--board)] hover:text-[var(--chalk)]"
							>
								<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
							</button>
						</Hint>
					) : (
						<KnowledgeConstellationIcon className="size-4 shrink-0 text-[var(--ink)]" />
					)}
					<h2 className="min-w-0 truncate font-title text-[length:var(--lh-ui-group)] font-semibold leading-snug text-[var(--chalk)]">
						{data ? <ClassroomText variant="inline">{data.node.name}</ClassroomText> : "From Your Sky"}
					</h2>
				</div>
				<button
					type="button"
					aria-label="Close idea preview"
					onClick={onClose}
					className="inline-flex h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[var(--board)] hover:text-[var(--chalk)]"
				>
					<XIcon aria-hidden="true" className="size-3.5" />
				</button>
			</div>

			<div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-3.5 py-3">
				{loading ? (
					<div className="flex items-center gap-2 py-3 font-ui text-xs text-[var(--dust)]">
						<BrailleSpinner decorative className="text-[var(--ink)]" />
						<span>Loading idea…</span>
					</div>
				) : error ? (
					<p role="alert" className="font-ui text-xs text-[var(--miss)]">
						{error}
					</p>
				) : data ? (
					<>
						<div className="break-words font-prose text-[14.5px] leading-[1.6] text-[var(--chalk-soft)]">
							<ClassroomText variant="inline">{data.node.statement}</ClassroomText>
						</div>

						{data.evidence && (data.evidence.practiceCount > 0 || data.evidence.lessonCheckCount > 0) && (
							<div
								data-testid="sky-peek-evidence"
								className="flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-xs"
							>
								{data.evidence.practiceCount > 0 && (
									<span className="font-medium tabular-nums text-[var(--tick)]">
										Practice:{" "}
										{data.evidence.cleanSolves > 0
											? `${data.evidence.cleanSolves} clean ${data.evidence.cleanSolves === 1 ? "solve" : "solves"}`
											: data.evidence.hintedSolves > 0
												? `${data.evidence.hintedSolves} with hints`
												: `${data.evidence.misses} to revisit`}
									</span>
								)}
								{data.evidence.lessonCheckCount > 0 && (
									<span className="tabular-nums text-[var(--dust)]">
										Lesson checks: {data.evidence.lessonChecksPassed}/{data.evidence.lessonCheckCount} passed
									</span>
								)}
							</div>
						)}

						{data.buildsOn.length > 0 && (
							<div className="space-y-1.5 border-t border-[var(--line)]/70 pt-2.5">
								<div className="font-ui text-xs font-medium text-[var(--dust)]">Builds on</div>
								<div className="flex flex-wrap gap-1.5">
									{data.buildsOn.map((neighbor) => (
										<button
											key={neighbor.id}
											type="button"
											data-testid={`sky-peek-neighbor-${neighbor.id}`}
											onClick={() => onSelectNode(neighbor.id)}
											className="max-w-full cursor-pointer rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-left font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
										>
											<span className="block truncate">
												<ClassroomText variant="inline">{neighbor.name}</ClassroomText>
											</span>
										</button>
									))}
								</div>
							</div>
						)}

						{data.leadsTo.length > 0 && (
							<div className="space-y-1.5 border-t border-[var(--line)]/70 pt-2.5">
								<div className="font-ui text-xs font-medium text-[var(--dust)]">Leads to</div>
								<div className="flex flex-wrap gap-1.5">
									{data.leadsTo.map((neighbor) => (
										<button
											key={neighbor.id}
											type="button"
											data-testid={`sky-peek-neighbor-${neighbor.id}`}
											onClick={() => onSelectNode(neighbor.id)}
											className="max-w-full cursor-pointer rounded-lg border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 text-left font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
										>
											<span className="block truncate">
												<ClassroomText variant="inline">{neighbor.name}</ClassroomText>
											</span>
										</button>
									))}
								</div>
							</div>
						)}
					</>
				) : null}
			</div>

			{data && (
				<div className="flex items-center justify-between gap-3 border-t border-[var(--line)]/80 bg-[var(--board)]/45 px-3.5 py-2">
					<span className="min-w-0 truncate font-ui text-xs text-[var(--dust)]">
						{data.provenance.length > 0 ? (
							<>
								From <ClassroomText variant="inline">{data.provenance.join(" · ")}</ClassroomText>
							</>
						) : (
							"In Your Sky"
						)}
					</span>
					<button
						type="button"
						data-testid="sky-peek-open-in-sky"
						onClick={() => {
							const targetId = data.canonicalId;
							const title = data.node.name;
							onClose();
							onOpenInSky(targetId, title);
						}}
						className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-ui text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--ink-wash)]"
					>
						<span>Open in Your Sky</span>
						<ArrowRightIcon aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			)}
		</div>
	);

	return createPortal(card, document.body);
}
