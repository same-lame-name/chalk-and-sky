"use client";

import {
	Suspense,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { kbdEventForAction, randomId } from "@/src/core";
import { HostDialog } from "@/components/host-dialog";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { Button } from "@/components/ui/button";
import { readSessionPrefRaw, SESSION_PREF_KEYS, writeSessionPrefRaw } from "./client-prefs";

export interface NavHistoryEntry {
	readonly key: string;
	readonly href: string;
	readonly pathname: string;
	readonly title: string;
	readonly scrollTop: number;
	readonly visitedAt: number;
	readonly tombstoned?: boolean;
	readonly teleportedFrom?: { readonly href: string; readonly title: string } | null;
}

export interface NavigateOptions {
	replace?: boolean;
	intent?: "step" | "teleport";
	title?: string;
}

export interface NavigationDirtyGuard {
	readonly dirty: boolean;
	readonly label?: string;
}

export interface NavigationHistoryContextValue {
	readonly entries: readonly NavHistoryEntry[];
	readonly cursor: number;
	readonly currentEntry: NavHistoryEntry | null;
	readonly recentEntries: readonly NavHistoryEntry[];
	readonly canGoBack: boolean;
	readonly canGoForward: boolean;
	readonly previousEntryTitle: string | null;
	readonly nextEntryTitle: string | null;
	readonly teleportedFrom: { readonly href: string; readonly title: string } | null;
	navigate: (href: string, opts?: NavigateOptions) => void;
	goBack: () => void;
	goForward: () => void;
	returnToTeleportOrigin: () => void;
	dismissTeleportOrigin: () => void;
	setCurrentTitle: (title: string, expectedPathname?: string) => void;
	syncCurrentHref: (href: string, expectedPathname?: string) => void;
	tombstone: (pathPrefix: string) => void;
	registerDirtyGuard: (id: string, guard: NavigationDirtyGuard) => void;
	unregisterDirtyGuard: (id: string) => void;
}

const MAX_ENTRIES = 50;

interface PersistedNavState {
	entries: NavHistoryEntry[];
	cursor: number;
}

function defaultTitleForPath(pathname: string): string {
	if (pathname === "/") return "Home";
	if (pathname === "/knowledge") return "Your Sky";
	if (pathname === "/chat/new") return "New session";
	if (pathname === "/settings") return "Settings";
	if (pathname.startsWith("/curricula")) return "Curricula";
	if (pathname.startsWith("/plugins/")) return "Plugin";
	if (pathname.startsWith("/chat/")) return "Lesson";
	return "Chalk & Sky";
}

function normalizeHref(rawHref: string): { href: string; pathname: string; search: string; hash: string } {
	try {
		const base = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1";
		const url = new URL(rawHref, base);
		const href = `${url.pathname}${url.search}${url.hash}`;
		return { href, pathname: url.pathname, search: url.search, hash: url.hash };
	} catch {
		const [pathAndSearch, hashPart] = rawHref.split("#");
		const [pathname, searchPart] = (pathAndSearch ?? "/").split("?");
		const cleanPath = pathname || "/";
		const search = searchPart ? `?${searchPart}` : "";
		const hash = hashPart ? `#${hashPart}` : "";
		return { href: `${cleanPath}${search}${hash}`, pathname: cleanPath, search, hash };
	}
}

function loadPersistedState(): PersistedNavState {
	const raw = readSessionPrefRaw(SESSION_PREF_KEYS.navHistory);
	if (!raw) return { entries: [], cursor: -1 };
	try {
		const parsed = JSON.parse(raw) as Partial<PersistedNavState>;
		if (!Array.isArray(parsed.entries)) return { entries: [], cursor: -1 };
		const entries: NavHistoryEntry[] = [];
		for (const item of parsed.entries) {
			if (!item || typeof item !== "object") continue;
			if (typeof item.key !== "string" || typeof item.href !== "string" || typeof item.pathname !== "string") continue;
			entries.push({
				key: item.key,
				href: item.href,
				pathname: item.pathname,
				title: typeof item.title === "string" && item.title.trim() ? item.title : defaultTitleForPath(item.pathname),
				scrollTop: typeof item.scrollTop === "number" && Number.isFinite(item.scrollTop) ? item.scrollTop : 0,
				visitedAt: typeof item.visitedAt === "number" && Number.isFinite(item.visitedAt) ? item.visitedAt : Date.now(),
				...(item.tombstoned ? { tombstoned: true } : {}),
				...(item.teleportedFrom && typeof item.teleportedFrom.href === "string" && typeof item.teleportedFrom.title === "string"
					? { teleportedFrom: { href: item.teleportedFrom.href, title: item.teleportedFrom.title } }
					: {}),
			});
		}
		const bounded = entries.slice(-MAX_ENTRIES);
		const rawCursor = typeof parsed.cursor === "number" ? parsed.cursor : bounded.length - 1;
		const cursor = bounded.length === 0 ? -1 : Math.min(Math.max(0, rawCursor), bounded.length - 1);
		return { entries: bounded, cursor };
	} catch {
		return { entries: [], cursor: -1 };
	}
}

function persistState(state: PersistedNavState): void {
	writeSessionPrefRaw(SESSION_PREF_KEYS.navHistory, JSON.stringify(state));
}

function findNextLiveIndex(entries: readonly NavHistoryEntry[], from: number, delta: -1 | 1): number {
	for (let i = from + delta; i >= 0 && i < entries.length; i += delta) {
		if (!entries[i]?.tombstoned) return i;
	}
	return -1;
}

function readCurrentScrollTop(): number {
	if (typeof document === "undefined") return 0;
	const scrollContainer = document.querySelector<HTMLElement>("[data-transcript-scroll], [data-plugin-view-scroll]");
	if (scrollContainer) return scrollContainer.scrollTop;
	return typeof window !== "undefined" ? window.scrollY : 0;
}

function stampHistoryKey(key: string): void {
	if (typeof window === "undefined") return;
	try {
		const prev = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
		if ((prev as { __lhNavKey?: unknown }).__lhNavKey === key) return;
		window.history.replaceState({ ...prev, __lhNavKey: key }, "");
	} catch {
		/* history.replaceState may be restricted in test harnesses */
	}
}

function dispatchSamePageAnchor(parsed: { pathname: string; search: string; hash: string }): boolean {
	if (typeof window === "undefined") return false;
	const sp = parsed.search ? new URLSearchParams(parsed.search) : null;
	if (parsed.pathname.startsWith("/curricula/") && sp?.get("tab") === "discuss") {
		const messageId = parsed.hash.startsWith("#message-")
			? decodeURIComponent(parsed.hash.slice("#message-".length))
			: undefined;
		const sideThreadId = sp.get("sideThread") || undefined;
		window.dispatchEvent(
			new CustomEvent("lh:curriculum-open-discuss", { detail: { messageId, sideThreadId } }),
		);
		return true;
	}
	if (parsed.hash.startsWith("#message-")) {
		const messageId = decodeURIComponent(parsed.hash.slice("#message-".length));
		if (messageId) {
			window.dispatchEvent(new CustomEvent("lh:message-hash-jump", { detail: { messageId } }));
			return true;
		}
	}
	if (sp) {
		const focus = sp.get("focus");
		if (focus && parsed.pathname === "/knowledge") {
			window.dispatchEvent(new CustomEvent("lh:sky-focus-node", { detail: { nodeId: focus } }));
			return true;
		}
		const sideThread = sp.get("sideThread");
		if (sideThread) {
			window.dispatchEvent(new CustomEvent("lh:open-side-thread", { detail: { threadId: sideThread } }));
			return true;
		}
	}
	return false;
}

const NavigationHistoryContext = createContext<NavigationHistoryContextValue | null>(null);

function SearchParamsObserver({ onChange }: { onChange: (search: string) => void }) {
	const searchParams = useSearchParams();
	const serialized = searchParams ? searchParams.toString() : "";
	useEffect(() => {
		onChange(serialized ? `?${serialized}` : "");
	}, [serialized, onChange]);
	return null;
}

export function NavigationHistoryProvider({ children }: { children: ReactNode }) {
	const pathname = usePathname() || "/";
	const router = useRouter();
	const [search, setSearch] = useState("");
	const [state, setState] = useState<PersistedNavState>({ entries: [], cursor: -1 });
	const stateRef = useRef(state);
	stateRef.current = state;
	const hydratedPersistedRef = useRef(false);

	const pendingIntentRef = useRef<{
		replace?: boolean;
		teleportedFrom?: { readonly href: string; readonly title: string } | null;
		title?: string;
		skipRecordKey?: string;
	} | null>(null);

	const dirtyGuardsRef = useRef<Map<string, NavigationDirtyGuard>>(new Map());
	const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => void } | null>(null);
	const confirmHeadingId = useId();

	const commitState = useCallback((updater: (prev: PersistedNavState) => PersistedNavState) => {
		setState((prev) => {
			const next = updater(prev);
			stateRef.current = next;
			persistState(next);
			return next;
		});
	}, []);

	const runWithDirtyCheck = useCallback((run: () => void) => {
		for (const guard of dirtyGuardsRef.current.values()) {
			if (guard.dirty) {
				setConfirmAction({
					label: guard.label || "You have unsaved changes on this page. Leave without saving?",
					run,
				});
				return;
			}
		}
		run();
	}, []);

	// Passively observe every committed pathname + search + hash route.
	// Read `window.location.search` synchronously when available so cross-route
	// transitions with query params (e.g. `/knowledge?focus=n_1`) commit once in
	// a single atomic entry instead of recording `/knowledge` then `/knowledge?focus=n_1`
	// when `SearchParamsObserver` flushes one render later.
	useEffect(() => {
		const liveSearch = typeof window !== "undefined" ? window.location.search || "" : search;
		const hash = typeof window !== "undefined" ? window.location.hash || "" : "";
		const href = `${pathname}${liveSearch}${hash}`;
		const intent = pendingIntentRef.current;
		pendingIntentRef.current = null;

		commitState((rawPrev) => {
			const prev = !hydratedPersistedRef.current ? loadPersistedState() : rawPrev;
			hydratedPersistedRef.current = true;
			// If triggered by our own goBack / goForward / popstate cursor move, just stamp key & restore scroll.
			if (intent?.skipRecordKey) {
				const idx = prev.entries.findIndex((e) => e.key === intent.skipRecordKey);
				if (idx >= 0) {
					stampHistoryKey(intent.skipRecordKey);
					return { entries: prev.entries, cursor: idx };
				}
			}

			const current = prev.cursor >= 0 ? prev.entries[prev.cursor] : null;
			if (current && current.href === href && !current.tombstoned) {
				stampHistoryKey(current.key);
				if (intent?.teleportedFrom) {
					const updated = [...prev.entries];
					updated[prev.cursor] = { ...current, teleportedFrom: intent.teleportedFrom };
					return { entries: updated, cursor: prev.cursor };
				}
				return prev;
			}

			// Save scrollTop of departing entry.
			const entries = prev.entries.map((entry, idx) =>
				idx === prev.cursor ? { ...entry, scrollTop: readCurrentScrollTop() } : entry,
			);
			const key = randomId();
			const nextEntry: NavHistoryEntry = {
				key,
				href,
				pathname,
				title: intent?.title || defaultTitleForPath(pathname),
				scrollTop: 0,
				visitedAt: Date.now(),
				teleportedFrom: intent?.teleportedFrom ?? null,
			};

			let nextEntries: NavHistoryEntry[];
			if (intent?.replace && prev.cursor >= 0 && prev.cursor < entries.length) {
				nextEntries = [...entries.slice(0, prev.cursor), nextEntry];
			} else {
				const base = prev.cursor >= 0 ? entries.slice(0, prev.cursor + 1) : entries;
				nextEntries = [...base, nextEntry];
			}
			if (nextEntries.length > MAX_ENTRIES) {
				nextEntries = nextEntries.slice(nextEntries.length - MAX_ENTRIES);
			}
			stampHistoryKey(key);
			return { entries: nextEntries, cursor: nextEntries.length - 1 };
		});
	}, [pathname, search, commitState]);

	// Native browser Back/Forward popstate synchronization preserving Next.js state.
	useEffect(() => {
		const onPopState = (event: PopStateEvent) => {
			const navKey = (event.state as { __lhNavKey?: unknown } | null)?.__lhNavKey;
			const curState = stateRef.current;
			if (typeof navKey === "string") {
				const idx = curState.entries.findIndex((e) => e.key === navKey);
				if (idx >= 0) {
					const entry = curState.entries[idx]!;
					if (entry.tombstoned) {
						const fallbackIdx = findNextLiveIndex(curState.entries, idx, idx < curState.cursor ? -1 : 1);
						if (fallbackIdx >= 0) {
							const target = curState.entries[fallbackIdx]!;
							pendingIntentRef.current = { skipRecordKey: target.key };
							notifyNavigationPending(target.href);
							router.replace(target.href);
							return;
						}
					}
					pendingIntentRef.current = { skipRecordKey: entry.key };
					commitState((prev) => ({ entries: prev.entries, cursor: idx }));
					if (entry.scrollTop > 0) {
						requestAnimationFrame(() => {
							const sc = document.querySelector<HTMLElement>("[data-transcript-scroll], [data-plugin-view-scroll]");
							if (sc) sc.scrollTop = entry.scrollTop;
						});
					}
					return;
				}
			}
		};
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, [commitState, router]);

	const navigate = useCallback(
		(rawHref: string, opts?: NavigateOptions) => {
			const parsed = normalizeHref(rawHref);
			const cur = stateRef.current.entries[stateRef.current.cursor] ?? null;
			const samePathname = cur?.pathname === parsed.pathname;

			if (samePathname && (parsed.hash || parsed.search)) {
				const handled = dispatchSamePageAnchor(parsed);
				if (handled) {
					// Record anchor hop in history without forcing full route reload.
					const key = randomId();
					commitState((prev) => {
						const base = prev.cursor >= 0 ? prev.entries.slice(0, prev.cursor + 1) : prev.entries;
						const nextEntry: NavHistoryEntry = {
							key,
							href: parsed.href,
							pathname: parsed.pathname,
							title: opts?.title || cur?.title || defaultTitleForPath(parsed.pathname),
							scrollTop: readCurrentScrollTop(),
							visitedAt: Date.now(),
							teleportedFrom: null,
						};
						const nextEntries = [...base, nextEntry].slice(-MAX_ENTRIES);
						return { entries: nextEntries, cursor: nextEntries.length - 1 };
					});
					try {
						const prevHistoryState = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
						window.history.pushState({ ...prevHistoryState, __lhNavKey: key }, "", parsed.href);
					} catch {
						/* ignore */
					}
					return;
				}
			}

			const teleportedFrom =
				opts?.intent === "teleport" && cur && cur.pathname !== parsed.pathname
					? { href: cur.href, title: cur.title }
					: null;

			pendingIntentRef.current = {
				replace: opts?.replace,
				teleportedFrom,
				title: opts?.title,
			};
			if (!samePathname) {
				notifyNavigationPending(parsed.href);
			}
			if (opts?.replace) router.replace(parsed.href);
			else router.push(parsed.href);
		},
		[commitState, router],
	);

	const stepHistory = useCallback(
		(delta: -1 | 1) => {
			const curState = stateRef.current;
			const targetIdx = findNextLiveIndex(curState.entries, curState.cursor, delta);
			if (targetIdx < 0) return;
			const target = curState.entries[targetIdx]!;
			runWithDirtyCheck(() => {
				pendingIntentRef.current = { skipRecordKey: target.key };
				commitState((prev) => ({
					entries: prev.entries.map((e, idx) =>
						idx === prev.cursor ? { ...e, scrollTop: readCurrentScrollTop() } : e,
					),
					cursor: targetIdx,
				}));
				const curEntry = stateRef.current.entries[curState.cursor];
				if (curEntry && curEntry.pathname === target.pathname) {
					const parsed = normalizeHref(target.href);
					if (dispatchSamePageAnchor(parsed)) {
						try {
							const prevHistoryState = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
							window.history.replaceState({ ...prevHistoryState, __lhNavKey: target.key }, "", target.href);
						} catch {
							/* ignore */
						}
						return;
					}
				}
				notifyNavigationPending(target.href);
				router.push(target.href);
			});
		},
		[commitState, router, runWithDirtyCheck],
	);

	const goBack = useCallback(() => stepHistory(-1), [stepHistory]);
	const goForward = useCallback(() => stepHistory(1), [stepHistory]);

	// Listen for Electron native Back/Forward IPC + global keyboard shortcuts.
	useEffect(() => {
		const offElectron = window.lh?.onNavigate?.((dir) => {
			if (dir === "back") goBack();
			else if (dir === "forward") goForward();
		});
		const backEvent = kbdEventForAction("navigate-back");
		const fwdEvent = kbdEventForAction("navigate-forward");
		const onBack = () => goBack();
		const onForward = () => goForward();
		window.addEventListener(backEvent, onBack);
		window.addEventListener(fwdEvent, onForward);
		return () => {
			offElectron?.();
			window.removeEventListener(backEvent, onBack);
			window.removeEventListener(fwdEvent, onForward);
		};
	}, [goBack, goForward]);

	const dismissTeleportOrigin = useCallback(() => {
		commitState((prev) => {
			if (prev.cursor < 0 || !prev.entries[prev.cursor]?.teleportedFrom) return prev;
			const next = [...prev.entries];
			next[prev.cursor] = { ...next[prev.cursor]!, teleportedFrom: null };
			return { entries: next, cursor: prev.cursor };
		});
	}, [commitState]);

	const returnToTeleportOrigin = useCallback(() => {
		const origin = stateRef.current.entries[stateRef.current.cursor]?.teleportedFrom;
		if (!origin) return;
		dismissTeleportOrigin();
		navigate(origin.href, { intent: "step" });
	}, [dismissTeleportOrigin, navigate]);

	const setCurrentTitle = useCallback(
		(title: string, expectedPathname?: string) => {
			const clean = title.trim();
			if (!clean) return;
			commitState((prev) => {
				if (prev.cursor < 0) return prev;
				const current = prev.entries[prev.cursor];
				if (!current || current.title === clean) return prev;
				if (expectedPathname && current.pathname !== expectedPathname) return prev;
				const next = [...prev.entries];
				next[prev.cursor] = { ...current, title: clean };
				return { entries: next, cursor: prev.cursor };
			});
		},
		[commitState],
	);

	const syncCurrentHref = useCallback(
		(rawHref: string, expectedPathname?: string) => {
			const parsed = normalizeHref(rawHref);
			if (expectedPathname && parsed.pathname !== expectedPathname) return;
			if (typeof window !== "undefined") {
				const liveHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
				if (liveHref !== parsed.href) {
					try {
						window.history.replaceState(window.history.state, "", parsed.href);
					} catch {
						/* ignore */
					}
				}
			}
			commitState((prev) => {
				if (prev.cursor < 0) return prev;
				const current = prev.entries[prev.cursor];
				if (!current || current.href === parsed.href) return prev;
				if (expectedPathname && current.pathname !== expectedPathname) return prev;
				const next = [...prev.entries];
				next[prev.cursor] = { ...current, href: parsed.href };
				return { entries: next, cursor: prev.cursor };
			});
		},
		[commitState],
	);

	const tombstone = useCallback(
		(pathPrefix: string) => {
			if (!pathPrefix) return;
			commitState((prev) => {
				let changed = false;
				const next = prev.entries.map((entry) => {
					if (!entry.tombstoned && (entry.pathname === pathPrefix || entry.pathname.startsWith(`${pathPrefix}/`))) {
						changed = true;
						return { ...entry, tombstoned: true };
					}
					return entry;
				});
				return changed ? { entries: next, cursor: prev.cursor } : prev;
			});
		},
		[commitState],
	);

	const registerDirtyGuard = useCallback((id: string, guard: NavigationDirtyGuard) => {
		dirtyGuardsRef.current.set(id, guard);
	}, []);

	const unregisterDirtyGuard = useCallback((id: string) => {
		dirtyGuardsRef.current.delete(id);
	}, []);

	const currentEntry = state.cursor >= 0 ? state.entries[state.cursor] ?? null : null;
	const prevLiveIdx = findNextLiveIndex(state.entries, state.cursor, -1);
	const nextLiveIdx = findNextLiveIndex(state.entries, state.cursor, 1);
	const canGoBack = prevLiveIdx >= 0;
	const canGoForward = nextLiveIdx >= 0;
	const previousEntryTitle = prevLiveIdx >= 0 ? state.entries[prevLiveIdx]?.title ?? null : null;
	const nextEntryTitle = nextLiveIdx >= 0 ? state.entries[nextLiveIdx]?.title ?? null : null;
	const teleportedFrom = currentEntry?.teleportedFrom ?? null;

	const recentEntries = useMemo(() => {
		const seen = new Set<string>();
		const out: NavHistoryEntry[] = [];
		for (let i = state.entries.length - 1; i >= 0 && out.length < 5; i--) {
			const entry = state.entries[i]!;
			if (entry.tombstoned || seen.has(entry.href)) continue;
			seen.add(entry.href);
			out.push(entry);
		}
		return out;
	}, [state.entries]);

	const value = useMemo<NavigationHistoryContextValue>(
		() => ({
			entries: state.entries,
			cursor: state.cursor,
			currentEntry,
			recentEntries,
			canGoBack,
			canGoForward,
			previousEntryTitle,
			nextEntryTitle,
			teleportedFrom,
			navigate,
			goBack,
			goForward,
			returnToTeleportOrigin,
			dismissTeleportOrigin,
			setCurrentTitle,
			syncCurrentHref,
			tombstone,
			registerDirtyGuard,
			unregisterDirtyGuard,
		}),
		[
			state.entries,
			state.cursor,
			currentEntry,
			recentEntries,
			canGoBack,
			canGoForward,
			previousEntryTitle,
			nextEntryTitle,
			teleportedFrom,
			navigate,
			goBack,
			goForward,
			returnToTeleportOrigin,
			dismissTeleportOrigin,
			setCurrentTitle,
			syncCurrentHref,
			tombstone,
			registerDirtyGuard,
			unregisterDirtyGuard,
		],
	);

	return (
		<NavigationHistoryContext value={value}>
			<Suspense fallback={null}>
				<SearchParamsObserver onChange={setSearch} />
			</Suspense>
			{children}
			<HostDialog
				open={confirmAction !== null}
				onClose={() => setConfirmAction(null)}
				aria-labelledby={confirmHeadingId}
				frame={<div className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-5 shadow-xl" />}
			>
				<h2 id={confirmHeadingId} className="font-title text-lg text-[var(--chalk)]">
					Leave this page?
				</h2>
				<p className="mt-2 text-sm text-[var(--dust)]">
					{confirmAction?.label}
				</p>
				<div className="mt-4 flex justify-end gap-2">
					<Button variant="ghost" size="sm" onClick={() => setConfirmAction(null)}>
						Stay here
					</Button>
					<Button
						size="sm"
						onClick={() => {
							const run = confirmAction?.run;
							setConfirmAction(null);
							run?.();
						}}
					>
						Leave page
					</Button>
				</div>
			</HostDialog>
		</NavigationHistoryContext>
	);
}

export function useOptionalNavigationHistory(): NavigationHistoryContextValue | null {
	return useContext(NavigationHistoryContext);
}

export function useNavigationHistory(): NavigationHistoryContextValue {
	const ctx = useContext(NavigationHistoryContext);
	if (!ctx) throw new Error("useNavigationHistory must be used inside NavigationHistoryProvider");
	return ctx;
}

export function useNavigationTitle(title: string | null | undefined): void {
	const nav = useOptionalNavigationHistory();
	const pathname = usePathname() || "/";
	useEffect(() => {
		if (nav && title && title.trim()) nav.setCurrentTitle(title.trim(), pathname);
	}, [nav, title, pathname]);
}

export function useNavigationDirtyGuard(guard: NavigationDirtyGuard | null | undefined): void {
	const nav = useOptionalNavigationHistory();
	const id = useId();
	const dirty = Boolean(guard?.dirty);
	const label = guard?.label;
	useEffect(() => {
		if (!nav || !dirty) return;
		nav.registerDirtyGuard(id, { dirty: true, label });
		return () => nav.unregisterDirtyGuard(id);
	}, [nav, id, dirty, label]);
}
