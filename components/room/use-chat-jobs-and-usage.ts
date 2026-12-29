"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { useServerEvent, useServerResync } from "@/components/server-events";
import {
	ensureRoomTransitionClock,
	markRoomLoaderVisible,
	peekRoomTransitionClock,
	resetRoomTransitionClock,
	ROOM_CURTAIN_FADE_MS,
	ROOM_LOADER_MIN_VISIBLE_MS,
	ROOM_LOADER_SHOW_DELAY_MS,
} from "@/components/room-loading-shell";
import type { SessionRecordReadOptions, SessionRecordSnapshot } from "@/components/session-core";
import type { JobRecord, SessionPricing, TurnUsage } from "@/src/core";

/**
 * Room readiness curtain, dock reserve height, session turn-usage / pricing
 * ledger, post-turn settle / error recovery, and central `/api/jobs` push
 * observability (S4 push architecture).
 */
export function useChatJobsAndUsage({
	chatId,
	initialMessagesCount,
	disableCurtain = false,
	initialTurns,
	initialPricing,
	initialJobs,
	status,
	localStream,
	setTurnInFlight,
	readRecord,
	syncFromServer,
	adoptAppendOnly,
	settleAnnouncedRef,
}: {
	chatId: string;
	initialMessagesCount: number;
	disableCurtain?: boolean;
	initialTurns?: TurnUsage[];
	initialPricing?: SessionPricing;
	initialJobs?: JobRecord[];
	status: string;
	localStream: boolean;
	setTurnInFlight: (next: boolean) => void;
	readRecord: (opts?: SessionRecordReadOptions) => Promise<SessionRecordSnapshot | undefined>;
	syncFromServer: () => Promise<void>;
	adoptAppendOnly: () => Promise<void>;
	settleAnnouncedRef: MutableRefObject<boolean>;
}) {
	const [turns, setTurns] = useState<TurnUsage[]>(() => initialTurns ?? []);
	const [pricing, setPricing] = useState<SessionPricing | undefined>(() => initialPricing);
	const seededTurnsRef = useRef(initialTurns !== undefined && initialPricing !== undefined);
	const [coverageTick, setCoverageTick] = useState(0);

	// 208 ≈ gradient(96) + composer block(~112): SSR/pre-hydration guess replaced on first layout.
	const [dockReserve, setDockReserve] = useState(208);
	const [dockMeasured, setDockMeasured] = useState(false);
	const [roomCurtain, setRoomCurtain] = useState<"holding" | "unfurling" | "gone">(() =>
		disableCurtain
			? "gone"
			: initialMessagesCount > 0 || (typeof window !== "undefined" && peekRoomTransitionClock().active)
				? "holding"
				: "gone",
	);
	const [curtainBadgeVisible, setCurtainBadgeVisible] = useState<boolean>(() =>
		typeof window !== "undefined" && peekRoomTransitionClock().shownAtMs !== null,
	);
	const curtainBadgeVisibleRef = useRef(curtainBadgeVisible);
	const curtainBadgeShownAtRef = useRef<number | null>(
		typeof window !== "undefined" ? peekRoomTransitionClock().shownAtMs : null,
	);

	const handleDockReserve = useCallback((next: number) => {
		setDockReserve(next);
		setDockMeasured(true);
	}, []);

	// Delay-show (150ms) + min-dwell-if-shown (240ms) room curtain.
	useEffect(() => {
		if (roomCurtain !== "holding") return;
		const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
		const { startMs, shownAtMs } = ensureRoomTransitionClock();
		let showTimer: ReturnType<typeof setTimeout> | undefined;
		if (shownAtMs !== null) {
			curtainBadgeVisibleRef.current = true;
			curtainBadgeShownAtRef.current = shownAtMs;
			setCurtainBadgeVisible(true);
		} else {
			const remainingToShow = Math.max(0, ROOM_LOADER_SHOW_DELAY_MS - (now() - startMs));
			showTimer = setTimeout(() => {
				const at = markRoomLoaderVisible();
				curtainBadgeVisibleRef.current = true;
				curtainBadgeShownAtRef.current = at;
				setCurtainBadgeVisible(true);
			}, remainingToShow);
		}
		return () => {
			if (showTimer) clearTimeout(showTimer);
		};
	}, [roomCurtain]);

	useEffect(() => {
		if (roomCurtain !== "holding") return;
		const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
		let cancelled = false;
		let raf = 0;
		let dwellTimer: ReturnType<typeof setTimeout> | undefined;
		const unfurl = () => {
			if (cancelled) return;
			cancelled = true;
			if (curtainBadgeVisibleRef.current && curtainBadgeShownAtRef.current !== null) {
				const dwellRemaining = Math.max(0, ROOM_LOADER_MIN_VISIBLE_MS - (now() - curtainBadgeShownAtRef.current));
				if (dwellRemaining > 0) {
					dwellTimer = setTimeout(() => setRoomCurtain("unfurling"), dwellRemaining);
					return;
				}
			}
			setRoomCurtain("unfurling");
		};
		const ceiling = setTimeout(unfurl, 250);
		if (dockMeasured) {
			raf = requestAnimationFrame(() => {
				clearTimeout(ceiling);
				unfurl();
			});
		}
		return () => {
			cancelled = true;
			clearTimeout(ceiling);
			if (dwellTimer) clearTimeout(dwellTimer);
			if (raf) cancelAnimationFrame(raf);
		};
	}, [roomCurtain, dockMeasured]);

	useEffect(() => {
		if (roomCurtain !== "unfurling") return;
		resetRoomTransitionClock();
		const doneTimer = setTimeout(() => setRoomCurtain("gone"), ROOM_CURTAIN_FADE_MS + 20);
		return () => clearTimeout(doneTimer);
	}, [roomCurtain]);

	const syncTurns = useCallback(async () => {
		try {
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}?view=stats`);
			if (!res.ok) return;
			const record = (await res.json()) as { turns?: TurnUsage[]; pricing?: SessionPricing };
			if (Array.isArray(record.turns)) setTurns(record.turns);
			setPricing(record.pricing);
		} catch {
			// transient blip: stats stay on the last known figures
		}
	}, [chatId]);

	useEffect(() => {
		if (seededTurnsRef.current) {
			seededTurnsRef.current = false;
			return;
		}
		void syncTurns();
	}, [syncTurns]);

	const prevStatusRef = useRef(status);
	useEffect(() => {
		const transitioned = prevStatusRef.current !== "ready" && status === "ready";
		prevStatusRef.current = status;
		if (!transitioned) return;
		void syncTurns();
		setCoverageTick((t) => t + 1);
		if (settleAnnouncedRef.current) {
			settleAnnouncedRef.current = false;
			void syncFromServer();
		}
	}, [status, syncTurns, syncFromServer, settleAnnouncedRef]);

	// Stream died mid-flight: re-enter in-flight watch if server turn continues.
	const prevErrorStatusRef = useRef(status);
	useEffect(() => {
		const was = prevErrorStatusRef.current;
		prevErrorStatusRef.current = status;
		if (was === "error" || status !== "error") return;
		let cancelled = false;
		void (async () => {
			try {
				const record = await readRecord({ adoption: "none", isCurrent: () => !cancelled });
				if (!record) return;
				if (record.turnInFlight === true) setTurnInFlight(true);
				else void syncFromServer();
			} catch {
				/* transient — banner stands; next send's merge-retry heals */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [status, readRecord, syncFromServer, setTurnInFlight]);

	// Central job observability (S4 push architecture).
	const [jobs, setJobs] = useState<JobRecord[]>(() => initialJobs ?? []);
	const seededJobsRef = useRef(initialJobs !== undefined);
	const localStreamRef = useRef(false);
	localStreamRef.current = localStream;
	const jobStatusRef = useRef<Map<string, string>>(
		new Map((initialJobs ?? []).map((j) => [j.id, j.status])),
	);
	const jobDeliveryRef = useRef<Map<string, string | undefined>>(
		new Map((initialJobs ?? []).map((j) => [j.id, j.delivery?.status])),
	);
	const pendingSyncRef = useRef(false);
	const firstFetchRef = useRef(true);
	const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const fetchJobsRef = useRef<() => void>(() => {});

	const fetchJobs = useCallback(async () => {
		try {
			const res = await fetch(`/api/jobs?chatId=${encodeURIComponent(chatId)}`);
			if (!res.ok) return;
			const data = (await res.json()) as { jobs?: JobRecord[]; turnInFlight?: boolean };
			const list = data.jobs ?? [];
			for (const j of list) {
				const prev = jobStatusRef.current.get(j.id);
				const prevDelivery = jobDeliveryRef.current.get(j.id);
				const settledNow = prev === "running" && j.status !== "running";
				const deliveredNow =
					(prevDelivery === "pending" || prevDelivery === "blocked") && j.delivery?.status === "delivered";
				if (settledNow || deliveredNow) {
					if (localStreamRef.current || data.turnInFlight === true) {
						pendingSyncRef.current = true;
						void adoptAppendOnly();
					} else {
						void syncFromServer();
					}
				}
				jobStatusRef.current.set(j.id, j.status);
				jobDeliveryRef.current.set(j.id, j.delivery?.status);
			}
			firstFetchRef.current = false;
			if (pendingSyncRef.current && !localStreamRef.current && data.turnInFlight !== true) {
				pendingSyncRef.current = false;
				void syncFromServer();
			}
			setJobs(list);
		} catch {
			/* transient fetch failure — next jobs-changed announcement re-fetches */
		}
	}, [chatId, syncFromServer, adoptAppendOnly]);

	fetchJobsRef.current = () => void fetchJobs();

	useEffect(() => {
		if (seededJobsRef.current) {
			seededJobsRef.current = false;
			firstFetchRef.current = false;
			return;
		}
		firstFetchRef.current = jobStatusRef.current.size === 0;
		void fetchJobs();
	}, [fetchJobs]);

	useServerEvent("jobs-changed", (p) => {
		if (p.chatId != null && p.chatId !== chatId) return;
		if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		fetchDebounceRef.current = setTimeout(() => {
			fetchDebounceRef.current = undefined;
			fetchJobsRef.current();
		}, 250);
	});
	useServerResync(() => fetchJobsRef.current());
	useEffect(
		() => () => {
			if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		},
		[],
	);

	return {
		turns,
		setTurns,
		pricing,
		setPricing,
		coverageTick,
		dockReserve,
		dockMeasured,
		roomCurtain,
		curtainBadgeVisible,
		handleDockReserve,
		jobs,
		localStreamRef,
	};
}
