"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightIcon, BookOpenIcon, MessageSquareTextIcon, TargetIcon, XIcon } from "lucide-react";
import type { ParsedReference } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ClassroomText } from "@/components/classroom-text";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { useInteractionLayer } from "@/components/interaction-layers";
import { computeMenuPlacement } from "@/components/menu-shell";
import type { SkyPeekAnchorRect } from "./sky-reference-peek";

export type ChatReferenceTarget = Extract<ParsedReference, { kind: "chat" }>;

export interface ChatPeekData {
	readonly id: string;
	readonly title: string;
	readonly kind: string;
	readonly curriculumId: string | null;
	readonly curriculumTitle: string | null;
	readonly curriculumUnitId: string | null;
	readonly updatedAt: string | null;
	readonly messageCount: number;
	readonly excerpt: string | null;
	readonly excerptRole: "user" | "assistant" | null;
	readonly matchedMessage: boolean;
}

export interface ChatReferencePeekProps {
	chatRef: ChatReferenceTarget | null;
	anchorRect?: SkyPeekAnchorRect | null;
	onClose: () => void;
	onOpenSession: (href: string, title?: string) => void;
}

const PEEK_WIDTH = 392;
const VIEWPORT_EDGE = 12;

function formatRelativeUpdated(iso: string | null): string | null {
	if (!iso) return null;
	const ms = Date.now() - Date.parse(iso);
	if (!Number.isFinite(ms) || ms < 60_000) return "Updated just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `Updated ${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `Updated ${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 14) return `Updated ${d}d ago`;
	return `Updated ${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export function resolveChatPeekTarget(
	data: Pick<ChatPeekData, "id" | "kind" | "curriculumId">,
	messageId?: string,
): { href: string; actionLabel: string } {
	const hash = messageId ? `#message-${encodeURIComponent(messageId)}` : "";
	if (data.kind === "curriculum-architect" && data.curriculumId) {
		return {
			href: `/curricula/${encodeURIComponent(data.curriculumId)}?tab=discuss${hash}`,
			actionLabel: "Open Discuss",
		};
	}
	if (data.kind === "practice") {
		return {
			href: `/chat/${encodeURIComponent(data.id)}${hash}`,
			actionLabel: "Open Practice",
		};
	}
	return {
		href: `/chat/${encodeURIComponent(data.id)}${hash}`,
		actionLabel: "Open Lesson",
	};
}

/**
 * Calm in-place citation lens for `[chat:<id>]` & `[chat:<id>#<msg>]` pills (`C6`).
 * Powered by `GET /api/chats/[id]?view=meta&peek=1&messageId=...` with deterministic
 * `InteractionLayers` z-index ordering and honest Lesson / Practice / Discuss jumps.
 */
export function ChatReferencePeek({
	chatRef,
	anchorRect = null,
	onClose,
	onOpenSession,
}: ChatReferencePeekProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const [data, setData] = useState<ChatPeekData | null>(null);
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

	const requestKey = chatRef ? `${chatRef.chatId}|${chatRef.messageId ?? ""}` : null;

	const layer = useInteractionLayer({
		kind: "popup",
		enabled: Boolean(chatRef),
		rootRef: panelRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		if (!chatRef) {
			setData(null);
			setError(null);
			setLoading(false);
			return;
		}
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		const qs = new URLSearchParams({ view: "meta", peek: "1" });
		if (chatRef.messageId) qs.set("messageId", chatRef.messageId);
		fetch(`/api/chats/${encodeURIComponent(chatRef.chatId)}?${qs.toString()}`, {
			method: "GET",
			cache: "no-store",
			signal: controller.signal,
		})
			.then(async (res) => {
				if (res.status === 404) {
					throw new Error("This session is no longer available.");
				}
				if (!res.ok) {
					throw new Error("Couldn't load this session right now.");
				}
				const body = (await res.json()) as Partial<ChatPeekData>;
				if (!body?.id || typeof body.title !== "string") {
					throw new Error("This session is no longer available.");
				}
				if (controller.signal.aborted) return;
				setData({
					id: body.id,
					title: body.title,
					kind: typeof body.kind === "string" ? body.kind : "teach",
					curriculumId: typeof body.curriculumId === "string" ? body.curriculumId : null,
					curriculumTitle: typeof body.curriculumTitle === "string" ? body.curriculumTitle : null,
					curriculumUnitId: typeof body.curriculumUnitId === "string" ? body.curriculumUnitId : null,
					updatedAt: typeof body.updatedAt === "string" ? body.updatedAt : null,
					messageCount: typeof body.messageCount === "number" ? body.messageCount : 0,
					excerpt: typeof body.excerpt === "string" ? body.excerpt : null,
					excerptRole: body.excerptRole === "user" || body.excerptRole === "assistant" ? body.excerptRole : null,
					matchedMessage: Boolean(body.matchedMessage),
				});
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setError(err instanceof Error ? err.message : "Couldn't load this session right now.");
				setData(null);
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [requestKey]);

	useLayoutEffect(() => {
		if (!chatRef || typeof window === "undefined") {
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
			const measuredH = panelRef.current?.getBoundingClientRect().height || 240;
			const placed = computeMenuPlacement(anchorRect, { width: vw, height: vh }, measuredH, "down", "left");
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
		if (!chatRef) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && panelRef.current?.contains(target)) return;
			onClose();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [chatRef, onClose]);

	if (!chatRef || typeof document === "undefined") return null;

	const target = data ? resolveChatPeekTarget(data, chatRef.messageId) : null;
	const KindIcon =
		data?.kind === "practice"
			? TargetIcon
			: data?.kind === "curriculum-architect"
				? MessageSquareTextIcon
				: BookOpenIcon;
	const kindLabel =
		data?.kind === "practice"
			? "Practice"
			: data?.kind === "curriculum-architect"
				? "Discuss"
				: "Lesson";
	const subline = data
		? data.curriculumTitle
			? `${kindLabel} · ${data.curriculumTitle}`
			: data.messageCount > 0
				? `${kindLabel} · ${data.messageCount} ${data.messageCount === 1 ? "message" : "messages"}`
				: kindLabel
		: null;
	const footerMeta = data
		? data.matchedMessage
			? "Matched passage"
			: formatRelativeUpdated(data.updatedAt) ?? kindLabel
		: null;

	const card = (
		<div
			ref={panelRef}
			role="dialog"
			aria-label={data?.title ?? "Session preview"}
			data-testid="chat-reference-peek"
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
					<KindIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--ink)]" />
					<div className="min-w-0">
						<h2 className="truncate font-title text-[length:var(--lh-ui-group)] font-semibold leading-snug text-[var(--chalk)]">
							{data ? <ClassroomText variant="inline">{data.title}</ClassroomText> : "Session"}
						</h2>
						{subline ? (
							<div className="truncate font-ui text-xs text-[var(--dust)]">
								<ClassroomText variant="inline">{subline}</ClassroomText>
							</div>
						) : null}
					</div>
				</div>
				<button
					type="button"
					aria-label="Close session preview"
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
						<span>Loading session…</span>
					</div>
				) : error ? (
					<p role="alert" className="font-ui text-xs text-[var(--miss)]">
						{error}
					</p>
				) : data ? (
					data.excerpt ? (
						<div className="lh-drawer-prose break-words font-prose text-[length:var(--lh-ui-body)] leading-[1.6] text-[var(--chalk-soft)]">
							<ClassroomText variant="inline">{data.excerpt}</ClassroomText>
						</div>
					) : (
						<p className="font-ui text-xs text-[var(--dust)]">
							No messages recorded in this session yet.
						</p>
					)
				) : null}
			</div>

			{data && target && (
				<div className="flex items-center justify-between gap-3 border-t border-[var(--line)]/80 bg-[var(--board)]/45 px-3.5 py-2">
					<span className="min-w-0 truncate font-ui text-xs text-[var(--dust)]">{footerMeta}</span>
					<button
						type="button"
						data-testid="chat-peek-open-session"
						onClick={() => {
							const href = target.href;
							const title = data.title;
							onClose();
							onOpenSession(href, title);
						}}
						className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-ui text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--ink-wash)]"
					>
						<span>{target.actionLabel}</span>
						<ArrowRightIcon aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			)}
		</div>
	);

	return createPortal(card, document.body);
}
