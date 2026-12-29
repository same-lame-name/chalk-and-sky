"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightIcon, BookOpenIcon, XIcon } from "lucide-react";
import type { ParsedReference } from "@/src/core";
import { ClassroomText } from "@/components/classroom-text";
import { BrailleSpinner } from "@/components/braille-spinner";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { useInteractionLayer } from "@/components/interaction-layers";
import { computeMenuPlacement } from "@/components/menu-shell";
import type { SkyPeekAnchorRect } from "./sky-reference-peek";

export type SourceReferenceTarget = Extract<ParsedReference, { kind: "source" }>;

export interface SourcePeekData {
	readonly sourceId: string;
	readonly title: string;
	readonly format: string;
	readonly pageCount: number | null;
	readonly visualOnly: boolean;
	readonly locationLabel: string;
	readonly sectionPath: readonly string[];
	readonly excerpt: string;
	readonly totalChunks: number;
	readonly navHref: string | null;
	readonly containerTitle: string | null;
}

export interface SourceReferencePeekProps {
	sourceRef: SourceReferenceTarget | null;
	anchorRect?: SkyPeekAnchorRect | null;
	onClose: () => void;
	onOpenContainer: (href: string, title?: string) => void;
}

const PEEK_WIDTH = 392;
const VIEWPORT_EDGE = 12;

function buildExcerptUrl(ref: SourceReferenceTarget): string {
	const params = new URLSearchParams();
	if (ref.page !== undefined) params.set("page", String(ref.page));
	if (ref.pageEnd !== undefined && ref.page !== undefined && ref.pageEnd > ref.page) {
		params.set("pageEnd", String(ref.pageEnd));
	}
	if (ref.chunkIndex !== undefined) params.set("chunk", String(ref.chunkIndex));
	const qs = params.toString();
	return `/api/corpus/sources/${encodeURIComponent(ref.id)}/excerpt${qs ? `?${qs}` : ""}`;
}

/**
 * Calm in-place citation lens for `[source:...]` pills (WS-1 Pillar 2 — `P-33`).
 * Reuses `SkyReferencePeek`'s exact geometry, surface tokens, and interaction-layer
 * dismissal so inspecting a cited passage never pulls the learner out of their room.
 */
export function SourceReferencePeek({
	sourceRef,
	anchorRect = null,
	onClose,
	onOpenContainer,
}: SourceReferencePeekProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const [data, setData] = useState<SourcePeekData | null>(null);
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

	const requestKey = sourceRef
		? `${sourceRef.id}|${sourceRef.page ?? ""}|${sourceRef.pageEnd ?? ""}|${sourceRef.chunkIndex ?? ""}`
		: null;

	const layer = useInteractionLayer({
		kind: "popup",
		enabled: Boolean(sourceRef),
		rootRef: panelRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		if (!sourceRef) {
			setData(null);
			setError(null);
			setLoading(false);
			return;
		}
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		fetch(buildExcerptUrl(sourceRef), {
			method: "GET",
			cache: "no-store",
			signal: controller.signal,
		})
			.then(async (res) => {
				if (res.status === 404) {
					throw new Error("This study material is no longer attached.");
				}
				if (!res.ok) {
					throw new Error("Couldn't load this passage right now.");
				}
				const body = (await res.json()) as Partial<SourcePeekData>;
				if (!body?.sourceId || typeof body.title !== "string") {
					throw new Error("This study material is no longer attached.");
				}
				if (controller.signal.aborted) return;
				setData({
					sourceId: body.sourceId,
					title: body.title,
					format: body.format ?? "text",
					pageCount: typeof body.pageCount === "number" ? body.pageCount : null,
					visualOnly: Boolean(body.visualOnly),
					locationLabel: typeof body.locationLabel === "string" ? body.locationLabel : "Excerpt",
					sectionPath: Array.isArray(body.sectionPath) ? body.sectionPath : [],
					excerpt: typeof body.excerpt === "string" ? body.excerpt : "",
					totalChunks: typeof body.totalChunks === "number" ? body.totalChunks : 0,
					navHref: typeof body.navHref === "string" ? body.navHref : null,
					containerTitle: typeof body.containerTitle === "string" ? body.containerTitle : null,
				});
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setError(err instanceof Error ? err.message : "Couldn't load this passage right now.");
				setData(null);
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [requestKey]);

	useLayoutEffect(() => {
		if (!sourceRef || typeof window === "undefined") {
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
			const measuredH = panelRef.current?.getBoundingClientRect().height || 280;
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
	}, [requestKey, anchorRect, data, loading, error]);

	useEffect(() => {
		if (!sourceRef) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && panelRef.current?.contains(target)) return;
			onClose();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [sourceRef, onClose]);

	if (!sourceRef || typeof document === "undefined") return null;

	const openActionLabel = data?.navHref?.startsWith("/curricula/") ? "Open curriculum" : "Open session";

	const card = (
		<div
			ref={panelRef}
			role="dialog"
			aria-label={data?.title ?? "Study material excerpt"}
			data-testid="source-reference-peek"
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
					<BookOpenIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--ink)]" />
					<div className="min-w-0">
						<h2 className="truncate font-title text-[length:var(--lh-ui-group)] font-semibold leading-snug text-[var(--chalk)]">
							{data ? <ClassroomText variant="inline">{data.title}</ClassroomText> : "Study material"}
						</h2>
						{data ? (
							<div className="truncate font-ui text-xs text-[var(--dust)]">
								{data.locationLabel}
								{data.sectionPath.length > 0 ? (
									<>
										{" · "}
										<ClassroomText variant="inline">{data.sectionPath.slice(0, 2).join(" › ")}</ClassroomText>
									</>
								) : null}
							</div>
						) : null}
					</div>
				</div>
				<button
					type="button"
					aria-label="Close material excerpt"
					onClick={onClose}
					className="inline-flex h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[var(--board)] hover:text-[var(--chalk)]"
				>
					<XIcon aria-hidden="true" className="size-3.5" />
				</button>
			</div>

			<div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden px-3.5 py-3">
				{loading ? (
					<div className="flex items-center gap-2 py-3 font-ui text-xs text-[var(--dust)]">
						<BrailleSpinner decorative className="text-[var(--ink)]" />
						<span>Loading passage…</span>
					</div>
				) : error ? (
					<p role="alert" className="font-ui text-xs text-[var(--miss)]">
						{error}
					</p>
				) : data ? (
					<div className="lh-drawer-prose break-words font-prose text-[length:var(--lh-ui-body)] leading-[1.6] text-[var(--chalk-soft)]">
						<ClassroomText variant="static-block">{data.excerpt}</ClassroomText>
					</div>
				) : null}
			</div>

			{data && (
				<div className="flex items-center justify-between gap-3 border-t border-[var(--line)]/80 bg-[var(--board)]/45 px-3.5 py-2">
					<span className="min-w-0 truncate font-ui text-xs text-[var(--dust)]">
						{data.containerTitle ? (
							<>
								From <ClassroomText variant="inline">{data.containerTitle}</ClassroomText>
							</>
						) : data.visualOnly ? (
							"Visual PDF"
						) : (
							"Attached material"
						)}
					</span>
					{data.navHref ? (
						<button
							type="button"
							data-testid="source-peek-open-container"
							onClick={() => {
								const href = data.navHref!;
								const title = data.containerTitle ?? data.title;
								onClose();
								onOpenContainer(href, title);
							}}
							className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-ui text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--ink-wash)]"
						>
							<span>{openActionLabel}</span>
							<ArrowRightIcon aria-hidden="true" className="size-3.5" />
						</button>
					) : null}
				</div>
			)}
		</div>
	);

	return createPortal(card, document.body);
}
