"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useOptionalNavigationHistory } from "./navigation-history";
import {
	ALL_GROUP_PREVIEW_LIMIT,
	TARGET_ORDER,
	buildSnapshotFromResponse,
	emptyTargetCounts,
	type GlobalSearchContextValue,
	type RecentRoomItem,
	type SearchScopeFilter,
} from "./global-search-types";
import type { ChatListItem, CurriculumSummary, EnquiryHit, EnquiryResponse, EnquiryTarget } from "@/src/core";

export * from "./global-search-types";

export function useGlobalSearchController({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}): GlobalSearchContextValue {
	const router = useRouter();
	const nav = useOptionalNavigationHistory();
	const inputRef = useRef<HTMLInputElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);
	const requestSeqRef = useRef(0);

	const [query, setQuery] = useState("");
	const deferredQuery = useDeferredValue(query);
	const [scope, setScope] = useState<SearchScopeFilter>("all");
	const [limit, setLimit] = useState(24);
	const [loading, setLoading] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [settledKey, setSettledKey] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [hits, setHits] = useState<readonly EnquiryHit[]>([]);
	const [failedTargets, setFailedTargets] = useState<readonly EnquiryTarget[]>([]);
	const [allCountsSnapshot, setAllCountsSnapshot] = useState<{
		query: string;
		counts: Record<EnquiryTarget, number>;
		total: number;
	} | null>(null);
	const allCountsSnapshotRef = useRef(allCountsSnapshot);
	allCountsSnapshotRef.current = allCountsSnapshot;

	const [scopedCountOverride, setScopedCountOverride] = useState<{
		query: string;
		target: EnquiryTarget;
		total: number;
	} | null>(null);

	const [recentRooms, setRecentRooms] = useState<readonly RecentRoomItem[]>([]);
	const [semanticUsed, setSemanticUsed] = useState(false);
	const [degraded, setDegraded] = useState(false);
	const [retryNonce, setRetryNonce] = useState(0);
	const pendingRetryRef = useRef(false);
	const [activeIndex, setActiveIndex] = useState(0);

	const retrySemantic = useCallback(() => {
		pendingRetryRef.current = true;
		setRetryNonce((n) => n + 1);
	}, []);

	const loadMore = useCallback(() => {
		setLoadingMore(true);
		setLimit((prev) => (prev < 60 ? 60 : Math.min(200, prev + 60)));
	}, []);

	const openHref = useCallback(
		(href: string) => {
			onClose();
			if (nav) {
				nav.navigate(href, { intent: "teleport" });
				return;
			}
			try {
				const dest = new URL(href, window.location.origin);
				if (dest.pathname === window.location.pathname && dest.search === window.location.search && dest.hash) {
					window.history.pushState(null, "", `${dest.pathname}${dest.search}${dest.hash}`);
					window.dispatchEvent(new CustomEvent("lh:message-hash-jump"));
					return;
				}
			} catch {
				// Fall through to Next.js router navigation.
			}
			notifyNavigationPending(href);
			router.push(href);
		},
		[nav, onClose, router],
	);

	const selectHit = useCallback((hit: EnquiryHit) => openHref(hit.href), [openHref]);

	const trimmedDeferred = deferredQuery.trim();
	const countsByTarget = useMemo<Record<EnquiryTarget, number>>(() => {
		const counts =
			allCountsSnapshot && allCountsSnapshot.query === trimmedDeferred
				? { ...allCountsSnapshot.counts }
				: emptyTargetCounts();
		if (scope === "all") {
			if (!allCountsSnapshot || allCountsSnapshot.query !== trimmedDeferred) {
				for (const hit of hits) counts[hit.target] = (counts[hit.target] ?? 0) + 1;
			}
		} else {
			const liveScoped =
				scopedCountOverride && scopedCountOverride.query === trimmedDeferred && scopedCountOverride.target === scope
					? scopedCountOverride.total
					: hits.filter((h) => h.target === scope).length;
			counts[scope] = Math.max(counts[scope] ?? 0, liveScoped);
		}
		return counts;
	}, [hits, scope, allCountsSnapshot, scopedCountOverride, trimmedDeferred]);

	const allTotalCount = useMemo(() => {
		if (allCountsSnapshot && allCountsSnapshot.query === trimmedDeferred) return allCountsSnapshot.total;
		return TARGET_ORDER.reduce((sum, t) => sum + countsByTarget[t], 0);
	}, [allCountsSnapshot, trimmedDeferred, countsByTarget]);

	const visibleHits = useMemo(() => {
		if (scope !== "all") return hits.filter((h) => h.target === scope);
		return TARGET_ORDER.flatMap((t) => hits.filter((h) => h.target === t).slice(0, ALL_GROUP_PREVIEW_LIMIT));
	}, [hits, scope]);

	useEffect(() => {
		if (!open) {
			setQuery("");
			setScope("all");
			setLimit(24);
			setHits([]);
			setAllCountsSnapshot(null);
			setScopedCountOverride(null);
			setFailedTargets([]);
			setSettledKey("");
			setError(null);
			setLoading(false);
			setLoadingMore(false);
			setSemanticUsed(false);
			setDegraded(false);
			pendingRetryRef.current = false;
			setActiveIndex(0);
			return;
		}
		requestAnimationFrame(() => inputRef.current?.focus());
		const controller = new AbortController();
		Promise.all([
			fetch("/api/chats?limit=8", { signal: controller.signal })
				.then((r) => (r.ok ? (r.json() as Promise<{ chats?: ChatListItem[] }>) : null))
				.catch(() => null),
			fetch("/api/curricula", { signal: controller.signal })
				.then((r) => (r.ok ? (r.json() as Promise<{ curricula?: CurriculumSummary[] }>) : null))
				.catch(() => null),
		])
			.then(([chatData, currData]) => {
				if (controller.signal.aborted) return;
				const merged: RecentRoomItem[] = [
					...(chatData?.chats ?? []).map((c) => ({
						id: c.id,
						title: c.title || "Untitled session",
						kind: c.kind ?? "teach",
						href: `/chat/${encodeURIComponent(c.id)}`,
						updatedAt: c.updatedAt ?? "",
						messageCount: c.messageCount,
					})),
					...(currData?.curricula ?? []).map((c) => ({
						id: c.id,
						title: c.title || "Untitled curriculum",
						kind: "curriculum",
						href: `/curricula/${encodeURIComponent(c.id)}`,
						updatedAt: c.updatedAt ?? "",
					})),
				].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
				setRecentRooms(merged);
			})
			.catch(() => {});
		return () => controller.abort();
	}, [open]);

	useEffect(() => {
		setActiveIndex(0);
		setLimit(24);
	}, [scope, trimmedDeferred]);

	useEffect(() => {
		if (!open) return;
		listRef.current
			?.querySelector<HTMLElement>(`[data-search-idx="${activeIndex}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [open, activeIndex]);

	useEffect(() => {
		if (!open || !degraded || !trimmedDeferred) return;
		const onOnline = () => retrySemantic();
		window.addEventListener("online", onOnline);
		return () => window.removeEventListener("online", onOnline);
	}, [open, degraded, trimmedDeferred, retrySemantic]);

	// Debounced GET /api/enquiry with 250ms fast-lexical fallback + R14-guarded cross-tab count probe.
	useEffect(() => {
		if (!open) return;
		const trimmed = trimmedDeferred;
		if (!trimmed) {
			requestSeqRef.current++;
			setHits([]);
			setAllCountsSnapshot(null);
			setScopedCountOverride(null);
			setFailedTargets([]);
			setSettledKey("");
			setError(null);
			setLoading(false);
			setSemanticUsed(false);
			setDegraded(false);
			pendingRetryRef.current = false;
			setActiveIndex(0);
			return;
		}
		const seq = ++requestSeqRef.current;
		const controller = new AbortController();
		const isExplicitRetry = pendingRetryRef.current;
		pendingRetryRef.current = false;
		const requestKey = `${trimmed}\0${scope}\0${limit}`;
		const isPaginationExpand = limit > 24;
		setLoading(true);
		if (!isPaginationExpand) setLoadingMore(false);
		setError(null);

		let primarySettled = false;
		let fastLexTimer: ReturnType<typeof setTimeout> | undefined;

		const timer = setTimeout(() => {
			const targetsParam = scope === "all" ? TARGET_ORDER.join(",") : scope;
			const limitStr = String(limit);
			const params = new URLSearchParams({ q: trimmed, targets: targetsParam, limit: limitStr });
			if (isExplicitRetry) params.set("retrySemantic", "1");

			if (!isExplicitRetry && !isPaginationExpand) {
				fastLexTimer = setTimeout(() => {
					if (primarySettled || controller.signal.aborted || seq !== requestSeqRef.current) return;
					const fastParams = new URLSearchParams({ q: trimmed, targets: targetsParam, limit: limitStr, semantic: "0" });
					fetch(`/api/enquiry?${fastParams.toString()}`, { signal: controller.signal })
						.then(async (res) => {
							if (!res.ok) return;
							const data = (await res.json().catch(() => null)) as EnquiryResponse | null;
							if (!data || primarySettled || controller.signal.aborted || seq !== requestSeqRef.current) return;
							const ordered = TARGET_ORDER.flatMap((t) => data.hits.filter((h) => h.target === t));
							setHits(ordered);
							if (scope === "all") setAllCountsSnapshot(buildSnapshotFromResponse(trimmed, data, ordered));
							else if (typeof data.totalCountsByTarget?.[scope] === "number") {
								setScopedCountOverride({ query: trimmed, target: scope, total: data.totalCountsByTarget[scope]! });
							}
							setFailedTargets(data.failedTargets ?? []);
							setSettledKey(requestKey);
							setLoading(false);
							setLoadingMore(false);
						})
						.catch(() => {});
				}, 250);
			}

			// R14: count-only probe ONLY when searching a brand-new query while already on a scoped tab.
			if (scope !== "all" && allCountsSnapshotRef.current?.query !== trimmed && !isExplicitRetry) {
				const probeParams = new URLSearchParams({
					q: trimmed,
					targets: TARGET_ORDER.join(","),
					limit: "1",
					semantic: "0",
				});
				fetch(`/api/enquiry?${probeParams.toString()}`, { signal: controller.signal })
					.then(async (res) => {
						if (!res.ok) return;
						const probeData = (await res.json().catch(() => null)) as EnquiryResponse | null;
						if (!probeData || controller.signal.aborted || seq !== requestSeqRef.current) return;
						setAllCountsSnapshot(buildSnapshotFromResponse(trimmed, probeData, probeData.hits));
					})
					.catch(() => {});
			}

			fetch(`/api/enquiry?${params.toString()}`, { signal: controller.signal })
				.then(async (res) => {
					const data = (await res.json().catch(() => null)) as (EnquiryResponse & { error?: string }) | null;
					if (!res.ok || !data) throw new Error(data?.error ?? `Search failed (${res.status})`);
					primarySettled = true;
					if (fastLexTimer !== undefined) clearTimeout(fastLexTimer);
					if (seq !== requestSeqRef.current) return;
					const ordered = TARGET_ORDER.flatMap((t) => data.hits.filter((h) => h.target === t));
					setHits(ordered);
					if (scope === "all") {
						setAllCountsSnapshot(buildSnapshotFromResponse(trimmed, data, ordered));
						setScopedCountOverride(null);
					} else {
						const rawTotal = data.totalCountsByTarget?.[scope];
						setScopedCountOverride({
							query: trimmed,
							target: scope,
							total: typeof rawTotal === "number" ? rawTotal : ordered.length,
						});
					}
					setFailedTargets(data.failedTargets ?? []);
					setSemanticUsed(Boolean(data.semanticUsed));
					setDegraded(Boolean(data.degraded));
					setError(null);
					if (!isPaginationExpand) setActiveIndex(0);
					setSettledKey(requestKey);
				})
				.catch((err) => {
					primarySettled = true;
					if (fastLexTimer !== undefined) clearTimeout(fastLexTimer);
					if (controller.signal.aborted || seq !== requestSeqRef.current) return;
					setError(err instanceof Error ? err.message : "Search failed.");
					setHits([]);
					setFailedTargets([]);
					setDegraded(false);
					setSettledKey(requestKey);
				})
				.finally(() => {
					if (!controller.signal.aborted && seq === requestSeqRef.current) {
						setLoading(false);
						setLoadingMore(false);
					}
				});
		}, isExplicitRetry || isPaginationExpand ? 0 : 150);

		return () => {
			clearTimeout(timer);
			if (fastLexTimer !== undefined) clearTimeout(fastLexTimer);
			controller.abort();
		};
	}, [open, trimmedDeferred, scope, limit, retryNonce]);

	const recentVisited = useMemo(() => (nav?.recentEntries ?? []).slice(0, 5), [nav?.recentEntries]);
	const dedupedRecentRooms = useMemo(() => {
		const visitedPaths = new Set(recentVisited.map((entry) => entry.pathname));
		return recentRooms.filter((room) => !visitedPaths.has(room.href)).slice(0, 6);
	}, [recentVisited, recentRooms]);

	const trimmedQuery = query.trim();
	const isZeroQuery = !trimmedQuery;
	const currentKey = trimmedQuery ? `${trimmedQuery}\0${scope}\0${limit}` : "";
	const isSearching = Boolean(trimmedQuery) && !error && (loading || settledKey !== currentKey);
	const scopeTotal = scope === "all" ? allTotalCount : countsByTarget[scope];
	const remainingCount = scope === "all" ? 0 : Math.max(0, scopeTotal - visibleHits.length);
	const hasMore = scope !== "all" && !error && remainingCount > 0 && visibleHits.length > 0 && limit < 200;

	const zeroQueryItems = useMemo(
		() => [...recentVisited.map((e) => ({ href: e.href })), ...dedupedRecentRooms.map((r) => ({ href: r.href }))],
		[recentVisited, dedupedRecentRooms],
	);
	const navigableCount = isZeroQuery ? zeroQueryItems.length : visibleHits.length;

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "ArrowDown") {
				e.preventDefault();
				setActiveIndex((prev) => (navigableCount === 0 ? 0 : (prev + 1) % navigableCount));
				return;
			}
			if (e.key === "ArrowUp") {
				e.preventDefault();
				setActiveIndex((prev) => (navigableCount === 0 ? 0 : (prev - 1 + navigableCount) % navigableCount));
				return;
			}
			if (e.key === "Enter" && navigableCount > 0) {
				const activeEl = document.activeElement as HTMLElement | null;
				const onNonOptionControl =
					activeEl !== null &&
					activeEl !== inputRef.current &&
					(activeEl.tagName === "BUTTON" || activeEl.tagName === "A") &&
					!activeEl.hasAttribute("data-search-idx");
				if (onNonOptionControl) return;
				e.preventDefault();
				if (isZeroQuery) {
					const target = zeroQueryItems[activeIndex];
					if (target) openHref(target.href);
				} else {
					const chosen = visibleHits[activeIndex];
					if (chosen) selectHit(chosen);
				}
			}
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [open, navigableCount, isZeroQuery, zeroQueryItems, visibleHits, activeIndex, openHref, selectHit]);

	return useMemo<GlobalSearchContextValue>(
		() => ({
			state: {
				open, query, scope, loading, isSearching, error, hits, visibleHits, countsByTarget,
				allTotalCount, failedTargets, recentRooms, dedupedRecentRooms, recentVisited,
				semanticUsed, degraded, activeIndex, navigableCount, isZeroQuery,
				hasMore, loadingMore, remainingCount,
			},
			actions: { setQuery, setScope, setActiveIndex, selectHit, openHref, retrySemantic, loadMore, close: onClose },
			meta: { inputRef, listRef },
		}),
		[
			open, query, scope, loading, isSearching, error, hits, visibleHits, countsByTarget,
			allTotalCount, failedTargets, recentRooms, dedupedRecentRooms, recentVisited,
			semanticUsed, degraded, activeIndex, navigableCount, isZeroQuery,
			hasMore, loadingMore, remainingCount,
			selectHit, openHref, retrySemantic, loadMore, onClose,
		],
	);
}
