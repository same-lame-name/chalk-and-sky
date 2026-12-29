"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import type { ConversationScrollContextValue } from "@/components/ai-elements/conversation";
import type { AbortMode } from "@/components/abort-turn-dialog";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import {
	capturePluginQuestionDismissal,
	confirmPluginQuestionDismissal,
	type PluginQuestionDismissalTarget,
} from "@/components/plugin-question-dismissal";
import { useServerEvent } from "@/components/server-events";
import type { PlanFallbackSeed } from "@/components/plan-block";
import { escAbortTarget } from "@/components/room/chat-helpers";
import type {
	PluginProblemAvailability,
	PluginQuestionAvailability,
	SessionRecordReadOptions,
	SessionRecordSnapshot,
} from "@/components/session-core";
import {
	dismissedAnswer,
	messageIdFromHash,
	toolQuestionKind,
	type LhMessage,
	type Phase3,
	type QuestionAnswerData,
	type SessionPricing,
	type TurnUsage,
} from "@/src/core";

/**
 * Server synchronization, earlier-history tail pagination, append-only record
 * adoption, push SSE turn/compaction/record discovery, and layered-Esc abort /
 * question / problem dismissal choreography.
 */
export function useChatRuntime({
	chatId,
	initialHasMore,
	initialOldestSeq,
	initialPrefixPhase,
	initialPlanFallback,
	nativeMessages,
	canonicalMessages,
	reconciliation,
	status,
	evaluating = false,
	readRecord,
	prependMessages,
	setMessages,
	setWindowMetadataHandler,
	setWindowOldestSeq,
	continueIfOwed,
	stop,
	clearError,
	dismissQuestion,
	dismissPluginQuestion,
	dismissProblem,
	setTurnInFlight,
	turnInFlightRef,
	attachToRunningTurn,
	setCompacting,
	localStreamRef,
	reattachSettledRef,
	setTurnsRef,
	setPricingRef,
	scrollContextRef,
	sessionFindScopeRef,
	controller,
	busyRef,
	pendingRef,
	activeProblemRef,
	readingThinkingRef,
	clearReadingThinking,
	composerInputRef,
	sideThreadOpenRef,
	closeSideThreadRef,
	mermaidFocusRef,
	figureFocusRef,
	planOpenRef,
	setupOpenRef,
	dockControlRef,
	setMermaidFocus,
	setPlanOpen,
}: {
	chatId: string;
	initialHasMore: boolean;
	initialOldestSeq: number;
	initialPrefixPhase: Phase3;
	initialPlanFallback: PlanFallbackSeed | null;
	nativeMessages: readonly LhMessage[];
	canonicalMessages: readonly LhMessage[];
	reconciliation: "ready" | "syncing" | "failed";
	status: string;
	evaluating?: boolean;
	readRecord: (opts?: SessionRecordReadOptions) => Promise<SessionRecordSnapshot | undefined>;
	prependMessages: (older: LhMessage[]) => void;
	setMessages?: (
		messages: LhMessage[],
		turnError?: string,
		availability?: PluginQuestionAvailability,
		problemAvailability?: PluginProblemAvailability,
		options?: { preserveWindowStart?: boolean; oldestSeq?: number },
	) => void;
	setWindowMetadataHandler?: (
		fn: ((meta: { oldestSeq: number; hasMore: boolean; totalMessages?: number }) => void) | undefined,
	) => void;
	setWindowOldestSeq?: (oldestSeq: number, hasMore: boolean) => void;
	continueIfOwed: (messages: readonly LhMessage[]) => void;
	stop: () => void;
	clearError: () => void;
	dismissQuestion: (toolCallId: string, answer: QuestionAnswerData, pendingKey?: string) => void | Promise<void>;
	dismissPluginQuestion: (
		occurrence: import("@/src/core").PluginSubmissionOccurrence,
		questionId?: string,
	) => Promise<void>;
	dismissProblem: (toolCallId: string) => void | Promise<void>;
	setTurnInFlight: (next: boolean) => void;
	turnInFlightRef: RefObject<boolean>;
	attachToRunningTurn: () => void;
	setCompacting: (next: boolean) => void;
	localStreamRef: RefObject<boolean>;
	reattachSettledRef: MutableRefObject<() => void>;
	setTurnsRef: RefObject<(turns: TurnUsage[]) => void>;
	setPricingRef: RefObject<(pricing: SessionPricing | undefined) => void>;
	scrollContextRef: RefObject<ConversationScrollContextValue | null>;
	sessionFindScopeRef: RefObject<HTMLDivElement | null>;
	controller: InteractionLayersController | null;
	busyRef: RefObject<boolean>;
	pendingRef: RefObject<{ tool: string; toolCallId: string; input: unknown; key: string } | null>;
	activeProblemRef: RefObject<{ toolCallId: string } | null>;
	readingThinkingRef: RefObject<string>;
	clearReadingThinking: () => void;
	composerInputRef: RefObject<HTMLDivElement | null>;
	sideThreadOpenRef: RefObject<boolean>;
	closeSideThreadRef: RefObject<() => void>;
	mermaidFocusRef: RefObject<string | null>;
	figureFocusRef: RefObject<unknown>;
	planOpenRef: RefObject<boolean>;
	setupOpenRef: RefObject<boolean>;
	dockControlRef: RefObject<{ expanded: boolean; tuck: () => void }>;
	setMermaidFocus: (v: string | null) => void;
	setPlanOpen: (open: boolean) => void;
}) {
	const [hasMoreHistory, setHasMoreHistory] = useState(initialHasMore);
	const [oldestSeq, setOldestSeq] = useState(initialOldestSeq);
	const [prefixPhase, setPrefixPhase] = useState<Phase3>(initialPrefixPhase);
	const [planFallback, setPlanFallback] = useState<PlanFallbackSeed | null>(initialPlanFallback);
	const [loadingEarlier, setLoadingEarlier] = useState(false);
	const [viewingEarlierPassage, setViewingEarlierPassage] = useState(false);
	const loadingEarlierRef = useRef(false);
	const hasMoreHistoryRef = useRef(hasMoreHistory);
	hasMoreHistoryRef.current = hasMoreHistory;
	const oldestSeqRef = useRef(oldestSeq);
	oldestSeqRef.current = oldestSeq;
	const viewingEarlierPassageRef = useRef(viewingEarlierPassage);
	viewingEarlierPassageRef.current = viewingEarlierPassage;
	const canonicalMessagesRef = useRef(canonicalMessages);
	canonicalMessagesRef.current = canonicalMessages;
	const effectivePlanFallback = hasMoreHistory ? planFallback : null;

	useEffect(() => {
		if (!setWindowMetadataHandler) return;
		setWindowMetadataHandler((meta) => {
			setOldestSeq(meta.oldestSeq);
			setHasMoreHistory(meta.hasMore);
			if (!meta.hasMore) {
				setPrefixPhase("probe");
				setPlanFallback(null);
			}
		});
		return () => setWindowMetadataHandler(undefined);
	}, [setWindowMetadataHandler]);

	const syncFromServer = useCallback(async (opts?: { fullHistory?: boolean }) => {
		const keepWindow =
			!opts?.fullHistory &&
			hasMoreHistoryRef.current &&
			oldestSeqRef.current > 0 &&
			!viewingEarlierPassageRef.current;
		const windowStartId = keepWindow ? canonicalMessagesRef.current[0]?.id : undefined;
		const record = await readRecord({
			preserveWindowStart: keepWindow,
			fullHistory: opts?.fullHistory,
			onBeforeAdopt: () => scrollContextRef.current?.preserveAnchor(),
		}).catch(() => undefined);
		if (!record) return;
		if (Array.isArray(record.turns)) setTurnsRef.current(record.turns);
		setPricingRef.current(record.pricing);
		const serverOldest = typeof record.oldestSeq === "number" ? Math.max(0, record.oldestSeq) : 0;
		const serverHasMore = typeof record.hasMore === "boolean" ? record.hasMore : serverOldest > 0;
		if (keepWindow && windowStartId) {
			const startIdx = record.messages.findIndex((m) => m.id === windowStartId);
			if (startIdx >= 0) {
				const nextOldest = serverOldest + startIdx;
				const nextHasMore = nextOldest > 0 || serverHasMore;
				setOldestSeq(nextOldest);
				setHasMoreHistory(nextHasMore);
				if (!nextHasMore) {
					setPrefixPhase("probe");
					setPlanFallback(null);
				}
				continueIfOwed(record.messages);
				return;
			}
			// Boundary replaced (e.g., compaction): SessionModel kept a bounded tail window
			// and notified `onWindowMetadata`; preserve that window state instead of resetting to 0.
			if (serverHasMore || record.messages.length > Math.max(canonicalMessagesRef.current.length, 40)) {
				continueIfOwed(record.messages);
				return;
			}
		}
		setHasMoreHistory(serverHasMore);
		setOldestSeq(serverOldest);
		if (!serverHasMore) {
			setPrefixPhase("probe");
			setPlanFallback(null);
		}
		setViewingEarlierPassage(false);
		continueIfOwed(record.messages);
	}, [readRecord, continueIfOwed, scrollContextRef, setTurnsRef, setPricingRef]);

	const jumpToLatest = useCallback(async () => {
		setViewingEarlierPassage(false);
		await syncFromServer({ fullHistory: true });
		requestAnimationFrame(() => {
			scrollContextRef.current?.scrollToBottom?.();
		});
	}, [syncFromServer, scrollContextRef]);

	const loadEarlierMessages = useCallback(
		async (limit = 24) => {
			if (!hasMoreHistory || loadingEarlierRef.current || oldestSeq <= 0) return;
			loadingEarlierRef.current = true;
			setLoadingEarlier(true);
			try {
				const res = await fetch(
					`/api/chats/${encodeURIComponent(chatId)}/messages?beforeSeq=${oldestSeq}&limit=${limit}`,
					{ cache: "no-store" },
				);
				if (!res.ok) return;
				const data = (await res.json()) as {
					messages?: LhMessage[];
					hasMore?: boolean;
					oldestSeq?: number | null;
				};
				if (Array.isArray(data.messages) && data.messages.length > 0) {
					scrollContextRef.current?.stopScroll?.();
					scrollContextRef.current?.preserveAnchor(() => {
						prependMessages(data.messages!);
					});
				}
				const nextOldest = data.oldestSeq ?? 0;
				const more = Boolean(data.hasMore) && nextOldest > 0;
				setOldestSeq(nextOldest);
				setHasMoreHistory(more);
				setWindowOldestSeq?.(nextOldest, more);
				if (!more) {
					setPrefixPhase("probe");
					setPlanFallback(null);
				}
			} catch {
				// Leave button available for retry on transient network error.
			} finally {
				loadingEarlierRef.current = false;
				setLoadingEarlier(false);
			}
		},
		[chatId, hasMoreHistory, oldestSeq, prependMessages, scrollContextRef, setWindowOldestSeq],
	);

	const ensureEarlierHistoryLoaded = useCallback(async () => {
		if (!hasMoreHistory || oldestSeq <= 0) return;
		await loadEarlierMessages(Math.max(oldestSeq, 200));
	}, [hasMoreHistory, oldestSeq, loadEarlierMessages]);

	const DEEP_LINK_TAIL_THRESHOLD = 150;
	const nativeMessagesRef = useRef(nativeMessages);
	nativeMessagesRef.current = nativeMessages;

	/** Ensure a target message id is loaded into `nativeMessages` (for `#message-`
	 *  hash jumps and `?sideThread=` deep-links). Returns true if loaded or already present. */
	const ensureMessageLoaded = useCallback(
		async (targetId: string): Promise<boolean> => {
			if (!targetId) return false;
			if (nativeMessagesRef.current.some((m) => m.id === targetId)) return true;
			if (!hasMoreHistoryRef.current && !viewingEarlierPassageRef.current) return false;
			if (oldestSeqRef.current <= DEEP_LINK_TAIL_THRESHOLD || !setMessages) {
				await ensureEarlierHistoryLoaded();
				return true;
			}
			try {
				const res = await fetch(
					`/api/chats/${encodeURIComponent(chatId)}/messages?aroundMessageId=${encodeURIComponent(targetId)}&radius=25`,
					{ cache: "no-store" },
				);
				if (!res.ok) {
					if (res.status === 404) return false;
					await ensureEarlierHistoryLoaded();
					return true;
				}
				const data = (await res.json()) as {
					messages?: LhMessage[];
					hasMoreBefore?: boolean;
					hasMoreAfter?: boolean;
					oldestSeq?: number | null;
					newestSeq?: number | null;
					totalMessages?: number;
				};
				if (!Array.isArray(data.messages) || data.messages.length === 0) return false;
				const distanceToTail =
					typeof data.totalMessages === "number" && typeof data.newestSeq === "number"
						? Math.max(0, data.totalMessages - 1 - data.newestSeq)
						: 0;
				if (!data.hasMoreAfter || distanceToTail <= DEEP_LINK_TAIL_THRESHOLD) {
					await ensureEarlierHistoryLoaded();
					return true;
				}
				const nextOldest = data.oldestSeq ?? 0;
				const nextHasMore = Boolean(data.hasMoreBefore) && nextOldest > 0;
				setMessages(data.messages, undefined, undefined, undefined, {
					preserveWindowStart: nextHasMore,
					oldestSeq: nextOldest,
				});
				setOldestSeq(nextOldest);
				setHasMoreHistory(nextHasMore);
				setViewingEarlierPassage(true);
				return true;
			} catch {
				await ensureEarlierHistoryLoaded();
				return true;
			}
		},
		[chatId, ensureEarlierHistoryLoaded, setMessages],
	);

	// Deep-link auto-load for `#message-<id>` outside initial tail window.
	// Data loading ONLY — `SessionMessageNavigation` owns the actual scroll jump
	// through `TranscriptViewportController` (`transcript-contract.md` §2.1).
	useEffect(() => {
		const checkHash = async () => {
			const targetId = messageIdFromHash(typeof window !== "undefined" ? (window.location?.hash ?? "") : "");
			if (!targetId) return;
			await ensureMessageLoaded(targetId);
		};
		void checkHash();
		const onHashChange = () => void checkHash();
		window.addEventListener("hashchange", onHashChange);
		window.addEventListener("lh:message-hash-jump", onHashChange);
		return () => {
			window.removeEventListener("hashchange", onHashChange);
			window.removeEventListener("lh:message-hash-jump", onHashChange);
		};
	}, [ensureMessageLoaded]);

	reattachSettledRef.current = () => {
		setTurnInFlight(false);
		void syncFromServer();
	};

	const adoptAppendOnly = useCallback(async () => {
		try {
			await readRecord({
				adoption: "append",
				onBeforeAdopt: () => scrollContextRef.current?.preserveAnchor(),
			});
		} catch {
			/* transient — idle full sync is the net */
		}
	}, [readRecord, scrollContextRef]);

	// Bounded turn-start adoption window (400ms / 1s / 2s).
	const turnStartStatusRef = useRef(status);
	const adoptionWindowOpenRef = useRef(false);
	const turnStartTimerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const was = turnStartStatusRef.current;
		turnStartStatusRef.current = status;
		if (was === "submitted" || status !== "submitted") return;
		adoptionWindowOpenRef.current = true;
		const timers = [400, 1000, 2000].map((ms) =>
			setTimeout(() => {
				if (adoptionWindowOpenRef.current) {
					void adoptAppendOnly();
				}
			}, ms),
		);
		timers.forEach((t) => {
			turnStartTimerRefs.current.push(t);
		});
	}, [status, adoptAppendOnly]);

	useEffect(() => {
		const timers = turnStartTimerRefs;
		return () => {
			adoptionWindowOpenRef.current = false;
			timers.current.forEach(clearTimeout);
			timers.current = [];
		};
	}, []);

	// Push-architecture S3 server-initiated turn discovery.
	const statusRef = useRef(status);
	statusRef.current = status;
	const settleAnnouncedRef = useRef(false);

	useServerEvent("turn-started", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) return;
		if (turnInFlightRef.current) return;
		attachToRunningTurn();
	});
	useServerEvent("turn-settled", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) {
			settleAnnouncedRef.current = true;
			return;
		}
		if (turnInFlightRef.current) {
			if (statusRef.current === "error") {
				setTurnInFlight(false);
				clearError();
				void syncFromServer();
			}
			return;
		}
		void syncFromServer();
	});
	useServerEvent("compaction-changed", (p) => {
		if (p.chatId !== chatId) return;
		setCompacting(p.running);
	});
	useServerEvent("record-changed", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current || turnInFlightRef.current) return;
		void syncFromServer();
	});

	// Remote turn abort + Stop-boundary teardown latch (prevents immediate
	// resubmit 409 while taskkill/workspace cleanup finishes server-side)
	// + layered-Esc dismissal choreography.
	const evaluatingRef = useRef(evaluating);
	evaluatingRef.current = evaluating;
	const [stoppingEvaluation, setStoppingEvaluation] = useState(false);
	const stopPollAbortRef = useRef<AbortController | null>(null);
	useEffect(() => () => { stopPollAbortRef.current?.abort(); }, []);

	const abortInFlightTurn = useCallback(() => {
		const wasEvaluating = evaluatingRef.current;
		if (localStreamRef.current) stop();
		const abortReq = fetch("/api/activity/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "turn", id: chatId }),
		}).catch(() => undefined);

		if (!wasEvaluating) return;
		stopPollAbortRef.current?.abort();
		const pollAbort = new AbortController();
		stopPollAbortRef.current = pollAbort;
		setStoppingEvaluation(true);
		void (async () => {
			try {
				await abortReq;
				const deadline = Date.now() + 2_000;
				while (!pollAbort.signal.aborted && Date.now() < deadline) {
					try {
						const res = await fetch(`/api/jobs?chatId=${encodeURIComponent(chatId)}`, {
							cache: "no-store",
							signal: pollAbort.signal,
						});
						if (res.ok) {
							const data = (await res.json()) as { turnInFlight?: boolean };
							if (data.turnInFlight === false) break;
						}
					} catch {
						if (pollAbort.signal.aborted) break;
					}
					await new Promise<void>((resolve) => {
						const t = setTimeout(resolve, 120);
						pollAbort.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
					});
				}
			} finally {
				if (stopPollAbortRef.current === pollAbort) {
					stopPollAbortRef.current = null;
					setStoppingEvaluation(false);
				}
			}
		})();
	}, [chatId, stop, localStreamRef]);

	const [abortAsk, setAbortAsk] = useState<AbortMode | null>(null);
	const abortAskRef = useRef<AbortMode | null>(null);
	abortAskRef.current = abortAsk;
	const pluginAbortTarget = useRef<PluginQuestionDismissalTarget | null>(null);
	const pluginDismissal = useRef({ canonicalMessages, reconciliation, stop, dismissPluginQuestion });
	pluginDismissal.current = { canonicalMessages, reconciliation, stop, dismissPluginQuestion };
	const closeAbortAsk = useCallback(() => {
		pluginAbortTarget.current = null;
		setAbortAsk(null);
	}, []);

	useEffect(() => {
		const onAbort = () => {
			if (!isInteractionScopeEligible(sessionFindScopeRef.current, controller)) return;
			const pluginQuestion = capturePluginQuestionDismissal(pluginDismissal.current.canonicalMessages);
			const target = escAbortTarget({
				abortAsk: abortAskRef.current !== null,
				sideThread: sideThreadOpenRef.current,
				mermaidFocus: mermaidFocusRef.current !== null || figureFocusRef.current !== null,
				planOpen: planOpenRef.current,
				setupOpen: setupOpenRef.current,
				dockExpanded: dockControlRef.current.expanded,
				pending: pendingRef.current !== null || pluginQuestion !== null,
				problem: activeProblemRef.current !== null,
				busy: busyRef.current,
			});
			if (target === "side-thread") closeSideThreadRef.current();
			else if (target === "tuck-dock") dockControlRef.current.tuck();
			else if (target === "question") {
				pluginAbortTarget.current = pluginQuestion;
				setAbortAsk("question");
			} else if (target === "problem") setAbortAsk("problem");
			else if (target === "turn") setAbortAsk("turn");
			else if (target === "mermaid") setMermaidFocus(null);
			else if (target === "plan") setPlanOpen(false);
		};
		window.addEventListener("lh:kbd-abort-turn", onAbort);
		return () => window.removeEventListener("lh:kbd-abort-turn", onAbort);
	}, [
		controller,
		sessionFindScopeRef,
		sideThreadOpenRef,
		mermaidFocusRef,
		figureFocusRef,
		planOpenRef,
		setupOpenRef,
		dockControlRef,
		pendingRef,
		activeProblemRef,
		busyRef,
		closeSideThreadRef,
		setMermaidFocus,
		setPlanOpen,
	]);

	const confirmAbort = useCallback(
		(mode: AbortMode) => {
			const pluginQuestion =
				abortAskRef.current !== null
					? pluginAbortTarget.current
					: mode === "question"
						? capturePluginQuestionDismissal(pluginDismissal.current.canonicalMessages)
						: null;
			closeAbortAsk();
			if (mode === "question" && pluginQuestion) {
				confirmPluginQuestionDismissal(pluginQuestion, pluginDismissal.current);
				return;
			}
			if (mode === "turn") {
				abortInFlightTurn();
				return;
			}
			const p = pendingRef.current;
			if (p) {
				const question = (p.input as { question?: string } | null)?.question ?? "";
				const reading = readingThinkingRef.current.trim() || undefined;
				clearReadingThinking();
				void closeSideThreadRef.current();
				const answer = dismissedAnswer(toolQuestionKind(p.tool), question);
				void dismissQuestion(
					p.toolCallId,
					reading ? { ...answer, readingThinking: reading } : answer,
					p.key,
				);
				if (busyRef.current) abortInFlightTurn();
				requestAnimationFrame(() => composerInputRef.current?.focus());
				return;
			}
			const problem = activeProblemRef.current;
			if (problem) {
				void dismissProblem(problem.toolCallId);
				if (busyRef.current) abortInFlightTurn();
				requestAnimationFrame(() => composerInputRef.current?.focus());
			}
		},
		[
			abortInFlightTurn,
			dismissQuestion,
			dismissProblem,
			closeAbortAsk,
			pendingRef,
			readingThinkingRef,
			clearReadingThinking,
			closeSideThreadRef,
			busyRef,
			composerInputRef,
			activeProblemRef,
		],
	);

	return {
		hasMoreHistory,
		oldestSeq,
		prefixPhase,
		effectivePlanFallback,
		loadingEarlier,
		viewingEarlierPassage,
		jumpToLatest,
		syncFromServer,
		loadEarlierMessages,
		ensureEarlierHistoryLoaded,
		ensureMessageLoaded,
		loadAnchorMessage: ensureMessageLoaded,
		adoptAppendOnly,
		settleAnnouncedRef,
		abortInFlightTurn,
		stoppingEvaluation,
		abortAsk,
		closeAbortAsk,
		confirmAbort,
	};
}
