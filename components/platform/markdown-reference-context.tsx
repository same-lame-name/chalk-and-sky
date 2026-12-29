"use client";

import {
	createContext,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { AlertCircleIcon, FileQuestionIcon, XIcon } from "lucide-react";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { referenceRouteHref, type ChatPillMeta, type ParsedReference } from "@/src/core";
import { useOptionalNavigationHistory } from "./navigation-history";
import { ChatReferencePeek, type ChatReferenceTarget } from "./chat-reference-peek";
import { SkyReferencePeek, type SkyPeekAnchorRect } from "./sky-reference-peek";
import { SourceReferencePeek, type SourceReferenceTarget } from "./source-reference-peek";

/**
 * Context governing clickable typed inline references (`[sky:]`, `[chat:#]`,
 * `[source:]`, `[note:]`) rendered inside Markdown prose via module-scoped
 * `MarkdownLink` (`components/md-blocks.tsx`).
 *
 * Distinct from `CitationActionsContext` (`components/citation-chip.tsx`),
 * which owns learner-quoted transcript passages. Routing inline references
 * through context keeps `mdComponents` reference-stable so
 * `StableStreamdownBlock` memoization is never invalidated on streaming tokens.
 */
export interface MarkdownReferenceContextValue {
	/** Open/navigate to a clicked inline reference. */
	readonly onOpen?: (ref: ParsedReference, anchorRect?: SkyPeekAnchorRect | null) => void | Promise<void>;
	/** Pure synchronous lookup of a cached Sky node name for `[sky:<id>]` pills. */
	readonly getSkyLabel?: (nodeId: string) => string | undefined;
	/** Request background resolution of a Sky node name (deduplicated, safe from effects). */
	readonly requestSkyLabel?: (nodeId: string) => void;
	/** Subscribe to Sky node label resolutions (`useSyncExternalStore`). */
	readonly subscribeSkyLabels?: (listener: () => void) => () => void;
	/** Pure synchronous lookup of a cached corpus source title for `[source:<id>...]` pills. */
	readonly getSourceLabel?: (sourceId: string) => string | undefined;
	/** Request background resolution of a corpus source title via `?meta=1` (deduplicated). */
	readonly requestSourceLabel?: (sourceId: string) => void;
	/** Subscribe to corpus source title resolutions (`useSyncExternalStore`). */
	readonly subscribeSourceLabels?: (listener: () => void) => () => void;
	/** Pure synchronous lookup of cached chat metadata (`title`, `kind`) for `[chat:<id>...]` pills. */
	readonly getChatMeta?: (chatId: string) => ChatPillMeta | undefined;
	/** Request background resolution of chat metadata via `?view=meta` (deduplicated). */
	readonly requestChatLabel?: (chatId: string) => void;
	/** Subscribe to chat metadata resolutions (`useSyncExternalStore`). */
	readonly subscribeChatLabels?: (listener: () => void) => () => void;
	/** When true (e.g., active edit modes), render inert badges so clicks never discard unsaved edits. */
	readonly disabled?: boolean;
}

export const MarkdownReferenceContext = createContext<MarkdownReferenceContextValue | null>(null);

/** Frozen sentinel for edit surfaces so wrapping with `disabled: true` never churns context identity. */
export const DISABLED_MARKDOWN_REFERENCE_CONTEXT: MarkdownReferenceContextValue = Object.freeze({
	disabled: true,
});

export type ReferenceUnavailableKind = "missing" | "error";

export type ReferenceResolutionOutcome =
	| { readonly ok: true; readonly href: string }
	| { readonly ok: false; readonly kind: ReferenceUnavailableKind; readonly message: string };

/**
 * Verify that a referenced entity exists before navigating, distinguishing
 * HTTP `404` (`missing`) from `5xx` / network failures (`error`) per ADR-013.
 */
export async function resolveMarkdownReferenceOutcome(
	ref: ParsedReference,
	fetchFn: typeof fetch = fetch,
	signal?: AbortSignal,
): Promise<ReferenceResolutionOutcome> {
	if (ref.kind === "sky") {
		try {
			const res = await fetchFn(`/api/graph/nodes/${encodeURIComponent(ref.id)}`, {
				method: "GET",
				cache: "no-store",
				signal,
			});
			if (res.status === 404) {
				return {
					ok: false,
					kind: "missing",
					message: "This idea is no longer in Your Sky.",
				};
			}
			if (!res.ok) {
				return {
					ok: false,
					kind: "error",
					message: "Couldn't load that idea right now (storage or server error).",
				};
			}
			const body = (await res.json().catch(() => null)) as { canonicalId?: unknown } | null;
			const targetId =
				typeof body?.canonicalId === "string" && body.canonicalId.trim()
					? body.canonicalId.trim()
					: ref.id;
			return { ok: true, href: `/knowledge?focus=${encodeURIComponent(targetId)}` };
		} catch (err) {
			if (signal?.aborted) {
				return { ok: false, kind: "error", message: "Navigation cancelled." };
			}
			void err;
			return {
				ok: false,
				kind: "error",
				message: "Couldn't reach the server to open that idea.",
			};
		}
	}

	if (ref.kind === "chat") {
		try {
			const res = await fetchFn(`/api/chats/${encodeURIComponent(ref.chatId)}?view=meta`, {
				method: "GET",
				cache: "no-store",
				signal,
			});
			if (res.status === 404) {
				return {
					ok: false,
					kind: "missing",
					message: "This session is no longer available.",
				};
			}
			if (!res.ok) {
				return {
					ok: false,
					kind: "error",
					message: "Couldn't load that session right now (storage or server error).",
				};
			}
			const body = (await res.json().catch(() => null)) as {
				kind?: string | null;
				curriculumId?: string | null;
			} | null;
			if (
				body?.kind === "curriculum-architect" &&
				typeof body.curriculumId === "string" &&
				body.curriculumId.trim()
			) {
				const base = `/curricula/${encodeURIComponent(body.curriculumId.trim())}?tab=discuss`;
				const discussHref = ref.messageId
					? `${base}#message-${encodeURIComponent(ref.messageId)}`
					: base;
				return { ok: true, href: discussHref };
			}
			const href = referenceRouteHref(ref);
			const fallbackHref = ref.messageId
				? `/chat/${encodeURIComponent(ref.chatId)}#message-${encodeURIComponent(ref.messageId)}`
				: `/chat/${encodeURIComponent(ref.chatId)}`;
			return {
				ok: true,
				href: href ?? fallbackHref,
			};
		} catch (err) {
			if (signal?.aborted) {
				return { ok: false, kind: "error", message: "Navigation cancelled." };
			}
			void err;
			return {
				ok: false,
				kind: "error",
				message: "Couldn't reach the server to open that session.",
			};
		}
	}

	if (ref.kind === "source") {
		return {
			ok: false,
			kind: "missing",
			message: "This source passage isn't available in this view.",
		};
	}

	return {
		ok: false,
		kind: "missing",
		message: "This study note isn't available in this view.",
	};
}

interface UnavailableNotice {
	readonly kind: ReferenceUnavailableKind;
	readonly message: string;
}

const NOTICE_DISMISS_MS = 6_000;

/**
 * App-wide default provider for clickable inline references inside Markdown.
 * Resolves `[sky:]` and `[chat:#]` targets via API existence probes and surfaces
 * a calm `ContentUnavailable` notice on 404 missing vs. 5xx storage errors.
 */
export function MarkdownReferenceProvider({ children }: { children: ReactNode }) {
	const router = useRouter();
	const nav = useOptionalNavigationHistory();
	const [notice, setNotice] = useState<UnavailableNotice | null>(null);
	const [peekSky, setPeekSky] = useState<{
		nodeId: string;
		anchorRect: SkyPeekAnchorRect | null;
		trail: string[];
	} | null>(null);
	const [peekSource, setPeekSource] = useState<{
		ref: SourceReferenceTarget;
		anchorRect: SkyPeekAnchorRect | null;
	} | null>(null);
	const [peekChat, setPeekChat] = useState<{
		ref: ChatReferenceTarget;
		anchorRect: SkyPeekAnchorRect | null;
	} | null>(null);
	const abortRef = useRef<AbortController | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const skyLabelsRef = useRef<Map<string, string | null>>(new Map());
	const skyInFlightRef = useRef<Set<string>>(new Set());
	const skyListenersRef = useRef<Set<() => void>>(new Set());
	const sourceLabelsRef = useRef<Map<string, string | null>>(new Map());
	const sourceInFlightRef = useRef<Set<string>>(new Set());
	const sourceListenersRef = useRef<Set<() => void>>(new Set());
	const chatLabelsRef = useRef<Map<string, ChatPillMeta | null>>(new Map());
	const chatInFlightRef = useRef<Set<string>>(new Set());
	const chatListenersRef = useRef<Set<() => void>>(new Set());
	const mountedRef = useRef(true);

	const notifySkyListeners = useCallback(() => {
		for (const listener of skyListenersRef.current) {
			listener();
		}
	}, []);

	const recordSkyLabel = useCallback(
		(requestedId: string, name: string | null, canonicalId?: string) => {
			const prev = skyLabelsRef.current.get(requestedId);
			let changed = !skyLabelsRef.current.has(requestedId) || prev !== name;
			skyLabelsRef.current.set(requestedId, name);
			if (canonicalId && canonicalId !== requestedId) {
				if (!skyLabelsRef.current.has(canonicalId) || skyLabelsRef.current.get(canonicalId) !== name) {
					changed = true;
				}
				skyLabelsRef.current.set(canonicalId, name);
			}
			if (changed && mountedRef.current) notifySkyListeners();
		},
		[notifySkyListeners],
	);

	const getSkyLabel = useCallback((nodeId: string): string | undefined => {
		return skyLabelsRef.current.get(nodeId) ?? undefined;
	}, []);

	const subscribeSkyLabels = useCallback((listener: () => void): (() => void) => {
		skyListenersRef.current.add(listener);
		return () => {
			skyListenersRef.current.delete(listener);
		};
	}, []);

	const requestSkyLabel = useCallback(
		(nodeId: string) => {
			if (!nodeId || skyLabelsRef.current.has(nodeId) || skyInFlightRef.current.has(nodeId)) return;
			skyInFlightRef.current.add(nodeId);
			void fetch(`/api/graph/nodes/${encodeURIComponent(nodeId)}`, {
				method: "GET",
				cache: "no-store",
			})
				.then(async (res) => {
					if (!mountedRef.current) return;
					if (!res.ok) {
						recordSkyLabel(nodeId, null);
						return;
					}
					const body = (await res.json().catch(() => null)) as {
						node?: { name?: unknown };
						canonicalId?: unknown;
					} | null;
					const rawName = typeof body?.node?.name === "string" ? body.node.name.trim() : "";
					const canonicalId = typeof body?.canonicalId === "string" && body.canonicalId.trim() ? body.canonicalId.trim() : undefined;
					recordSkyLabel(nodeId, rawName || null, canonicalId);
				})
				.catch(() => {
					// Transient network failure: do not poison cache so future mounts can retry.
				})
				.finally(() => {
					skyInFlightRef.current.delete(nodeId);
				});
		},
		[recordSkyLabel],
	);

	const notifySourceListeners = useCallback(() => {
		for (const listener of sourceListenersRef.current) {
			listener();
		}
	}, []);

	const recordSourceLabel = useCallback(
		(sourceId: string, title: string | null) => {
			const prev = sourceLabelsRef.current.get(sourceId);
			const changed = !sourceLabelsRef.current.has(sourceId) || prev !== title;
			sourceLabelsRef.current.set(sourceId, title);
			if (changed && mountedRef.current) notifySourceListeners();
		},
		[notifySourceListeners],
	);

	const getSourceLabel = useCallback((sourceId: string): string | undefined => {
		return sourceLabelsRef.current.get(sourceId) ?? undefined;
	}, []);

	const subscribeSourceLabels = useCallback((listener: () => void): (() => void) => {
		sourceListenersRef.current.add(listener);
		return () => {
			sourceListenersRef.current.delete(listener);
		};
	}, []);

	const requestSourceLabel = useCallback(
		(sourceId: string) => {
			if (!sourceId || sourceLabelsRef.current.has(sourceId) || sourceInFlightRef.current.has(sourceId)) return;
			sourceInFlightRef.current.add(sourceId);
			void fetch(`/api/corpus/sources/${encodeURIComponent(sourceId)}/excerpt?meta=1`, {
				method: "GET",
				cache: "no-store",
			})
				.then(async (res) => {
					if (!mountedRef.current) return;
					if (!res.ok) {
						recordSourceLabel(sourceId, null);
						return;
					}
					const body = (await res.json().catch(() => null)) as { title?: unknown } | null;
					const rawTitle = typeof body?.title === "string" ? body.title.trim() : "";
					recordSourceLabel(sourceId, rawTitle || null);
				})
				.catch(() => {
					// Transient network failure: do not poison cache so future mounts can retry.
				})
				.finally(() => {
					sourceInFlightRef.current.delete(sourceId);
				});
		},
		[recordSourceLabel],
	);

	const notifyChatListeners = useCallback(() => {
		for (const listener of chatListenersRef.current) {
			listener();
		}
	}, []);

	const recordChatMeta = useCallback(
		(chatId: string, meta: ChatPillMeta | null) => {
			const prev = chatLabelsRef.current.get(chatId);
			const same =
				chatLabelsRef.current.has(chatId) &&
				((prev === null && meta === null) ||
					(prev !== null &&
						prev !== undefined &&
						meta !== null &&
						prev.title === meta.title &&
						prev.kind === meta.kind));
			if (same) return;
			chatLabelsRef.current.set(chatId, meta);
			if (mountedRef.current) notifyChatListeners();
		},
		[notifyChatListeners],
	);

	const getChatMeta = useCallback((chatId: string): ChatPillMeta | undefined => {
		return chatLabelsRef.current.get(chatId) ?? undefined;
	}, []);

	const subscribeChatLabels = useCallback((listener: () => void): (() => void) => {
		chatListenersRef.current.add(listener);
		return () => {
			chatListenersRef.current.delete(listener);
		};
	}, []);

	const requestChatLabel = useCallback(
		(chatId: string) => {
			if (!chatId || chatLabelsRef.current.has(chatId) || chatInFlightRef.current.has(chatId)) return;
			chatInFlightRef.current.add(chatId);
			void fetch(`/api/chats/${encodeURIComponent(chatId)}?view=meta`, {
				method: "GET",
				cache: "no-store",
			})
				.then(async (res) => {
					if (!mountedRef.current) return;
					if (!res.ok) {
						recordChatMeta(chatId, null);
						return;
					}
					const body = (await res.json().catch(() => null)) as { title?: unknown; kind?: unknown } | null;
					const rawTitle = typeof body?.title === "string" ? body.title.trim() : "";
					const rawKind = typeof body?.kind === "string" ? body.kind.trim() : "";
					if (!rawTitle && !rawKind) {
						recordChatMeta(chatId, null);
						return;
					}
					recordChatMeta(chatId, {
						...(rawTitle ? { title: rawTitle } : {}),
						...(rawKind ? { kind: rawKind } : {}),
					});
				})
				.catch(() => {
					// Transient network failure: do not poison cache so future mounts can retry.
				})
				.finally(() => {
					chatInFlightRef.current.delete(chatId);
				});
		},
		[recordChatMeta],
	);

	const clearNoticeTimer = useCallback(() => {
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	const showNotice = useCallback(
		(next: UnavailableNotice) => {
			clearNoticeTimer();
			setNotice(next);
			timerRef.current = setTimeout(() => {
				timerRef.current = null;
				setNotice(null);
			}, NOTICE_DISMISS_MS);
		},
		[clearNoticeTimer],
	);

	const dismissNotice = useCallback(() => {
		clearNoticeTimer();
		setNotice(null);
	}, [clearNoticeTimer]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			abortRef.current?.abort();
			clearNoticeTimer();
		};
	}, [clearNoticeTimer]);

	const onOpen = useCallback(
		async (ref: ParsedReference, anchorRect?: SkyPeekAnchorRect | null) => {
			if (ref.kind === "sky") {
				dismissNotice();
				setPeekSource(null);
				setPeekChat(null);
				setPeekSky({
					nodeId: ref.id,
					anchorRect: anchorRect ?? null,
					trail: [],
				});
				return;
			}
			if (ref.kind === "source") {
				dismissNotice();
				setPeekSky(null);
				setPeekChat(null);
				setPeekSource({
					ref,
					anchorRect: anchorRect ?? null,
				});
				return;
			}
			if (ref.kind === "chat") {
				dismissNotice();
				setPeekSky(null);
				setPeekSource(null);
				setPeekChat({
					ref,
					anchorRect: anchorRect ?? null,
				});
				return;
			}
			abortRef.current?.abort();
			const controller = new AbortController();
			abortRef.current = controller;
			const outcome = await resolveMarkdownReferenceOutcome(ref, fetch, controller.signal);
			if (controller.signal.aborted) return;
			if (outcome.ok) {
				dismissNotice();
				if (nav) {
					nav.navigate(outcome.href, { intent: "teleport" });
					return;
				}
				try {
					const dest = new URL(outcome.href, window.location.origin);
					if (dest.pathname === window.location.pathname && dest.search === window.location.search && dest.hash) {
						window.history.pushState(null, "", `${dest.pathname}${dest.search}${dest.hash}`);
						window.dispatchEvent(new CustomEvent("lh:message-hash-jump"));
						return;
					}
				} catch {
					// Fall through to Next.js router navigation.
				}
				notifyNavigationPending(outcome.href);
				router.push(outcome.href);
			} else {
				showNotice({ kind: outcome.kind, message: outcome.message });
			}
		},
		[dismissNotice, nav, router, showNotice],
	);

	const value = useMemo<MarkdownReferenceContextValue>(
		() => ({
			onOpen,
			getSkyLabel,
			requestSkyLabel,
			subscribeSkyLabels,
			getSourceLabel,
			requestSourceLabel,
			subscribeSourceLabels,
			getChatMeta,
			requestChatLabel,
			subscribeChatLabels,
		}),
		[
			onOpen,
			getSkyLabel,
			requestSkyLabel,
			subscribeSkyLabels,
			getSourceLabel,
			requestSourceLabel,
			subscribeSourceLabels,
			getChatMeta,
			requestChatLabel,
			subscribeChatLabels,
		],
	);

	return (
		<MarkdownReferenceContext value={value}>
			{children}
			<SkyReferencePeek
				nodeId={peekSky?.nodeId ?? null}
				anchorRect={peekSky?.anchorRect ?? null}
				canGoBack={Boolean(peekSky && peekSky.trail.length > 0)}
				onBack={() =>
					setPeekSky((prev) => {
						if (!prev || prev.trail.length === 0) return prev;
						const nextTrail = prev.trail.slice(0, -1);
						const prevNodeId = prev.trail[prev.trail.length - 1]!;
						return { ...prev, nodeId: prevNodeId, trail: nextTrail };
					})
				}
				onClose={() => setPeekSky(null)}
				onSelectNode={(nextId) =>
					setPeekSky((prev) =>
						prev
							? { ...prev, nodeId: nextId, trail: [...prev.trail, prev.nodeId] }
							: { nodeId: nextId, anchorRect: null, trail: [] },
					)
				}
				onOpenInSky={(canonicalId, title) => {
					const href = `/knowledge?focus=${encodeURIComponent(canonicalId)}`;
					if (nav) nav.navigate(href, { intent: "teleport", title });
					else {
						notifyNavigationPending(href);
						router.push(href);
					}
				}}
			/>
			<SourceReferencePeek
				sourceRef={peekSource?.ref ?? null}
				anchorRect={peekSource?.anchorRect ?? null}
				onClose={() => setPeekSource(null)}
				onOpenContainer={(href, title) => {
					if (nav) nav.navigate(href, { intent: "teleport", title });
					else {
						notifyNavigationPending(href);
						router.push(href);
					}
				}}
			/>
			<ChatReferencePeek
				chatRef={peekChat?.ref ?? null}
				anchorRect={peekChat?.anchorRect ?? null}
				onClose={() => setPeekChat(null)}
				onOpenSession={(href, title) => {
					if (nav) nav.navigate(href, { intent: "teleport", title });
					else {
						notifyNavigationPending(href);
						router.push(href);
					}
				}}
			/>
			{notice ? (
				<div
					role={notice.kind === "error" ? "alert" : "status"}
					aria-live="polite"
					data-testid="reference-unavailable-notice"
					data-unavailable-kind={notice.kind}
					className="fixed right-4 bottom-4 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--board-raised)] px-3.5 py-2.5 font-ui text-xs text-[var(--chalk)] shadow-lg"
				>
					{notice.kind === "error" ? (
						<AlertCircleIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--miss)]" />
					) : (
						<FileQuestionIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--dust)]" />
					)}
					<span className="min-w-0 flex-1 leading-snug">{notice.message}</span>
					<button
						type="button"
						aria-label="Dismiss notice"
						onClick={dismissNotice}
						className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
					>
						<XIcon aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			) : null}
		</MarkdownReferenceContext>
	);
}
