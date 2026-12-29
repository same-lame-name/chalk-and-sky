"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useServerEvent } from "@/components/server-events";
import type { InteractionLayersController } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import type { PluginSnapshot } from "@/components/plugin-manager";
import type { PluginQuestionDraft } from "@/components/session-core";
import { currentUserThinkingOpen, setAllUserThinkingOpen } from "@/components/thinking-block";
import {
	activeProblemOccurrenceOf,
	activeProblemOf,
	computePastExchangeKeys,
	findPendingToolCall,
	kbdEventForAction as kbdEventForChat,
	malformedQuestionsOf,
	pendingPluginQuestionOf,
	pendingQuestionOf,
	phaseAt3,
	pluginQuestionCallsOf,
	pluginQuestionOccurrenceKey,
	questionNeedsReveal,
	resolvePluginWorkspacePosture,
	settledPartKey,
	type LhMessage,
	type LhViewMessage,
	type PluginClassroomActivity,
	type PluginQuestionSnapshot,
	type QuestionAnswerData,
	type QuestionDraft,
	type TurnActivityEvent,
} from "@/src/core";

/**
 * Owns active dock state: pending native/plugin question & practice problem
 * ownership, post-stream 220ms release beat, `preferTuckedOnArrival`, live
 * TeacherPresence activity feed, reading-thinking draft channel, and
 * event-driven settled disclosure tracking ("One Sheet, One Place").
 */
export function useChatDockState({
	chatId,
	messages,
	nativeMessages,
	canonicalMessages,
	status,
	turnInFlight,
	reconciliation,
	reconcile,
	pluginSnapshot,
	questionDraft,
	pluginQuestionDraft,
	sessionFindScopeRef,
	controller,
}: {
	chatId: string;
	messages: LhViewMessage[];
	nativeMessages: readonly LhMessage[];
	canonicalMessages: readonly LhMessage[];
	status: string;
	turnInFlight: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	reconcile: () => Promise<unknown>;
	pluginSnapshot: PluginSnapshot;
	questionDraft: (key: string) => QuestionDraft | undefined;
	pluginQuestionDraft: (snapshot: PluginQuestionSnapshot) => PluginQuestionDraft;
	sessionFindScopeRef: RefObject<HTMLDivElement | null>;
	controller: InteractionLayersController | null;
}) {
	const pendingPlugin = pendingPluginQuestionOf(canonicalMessages);
	const unreadablePlugin = pluginQuestionCallsOf(canonicalMessages).find((call) => call.status === "unreadable");
	const pluginOwnsDock = !!pendingPlugin || !!unreadablePlugin;
	const [pluginMicAvailable, setPluginMicAvailable] = useState(false);
	const pluginProblemIdentity = activeProblemOf(canonicalMessages)?.pluginProblem?.problemId;
	const pluginCanonicalIdentity =
		pendingPlugin?.questionId ??
		(unreadablePlugin ? pluginQuestionOccurrenceKey(unreadablePlugin.occurrence) : pluginProblemIdentity ?? null);

	// Skip redundant cold-load GET /api/chats/:id when SSR already seeded canonical availability.
	const seededReadyIdentityRef = useRef<string | null>(
		reconciliation === "ready" ? pluginCanonicalIdentity : null,
	);
	useEffect(() => {
		if (!pluginCanonicalIdentity) {
			seededReadyIdentityRef.current = null;
			return;
		}
		if (seededReadyIdentityRef.current === pluginCanonicalIdentity) {
			seededReadyIdentityRef.current = null;
			return;
		}
		void reconcile();
	}, [pluginCanonicalIdentity, reconcile]);

	useServerEvent("plugins-changed", () => {
		if ((pluginOwnsDock || pluginProblemIdentity) && status !== "submitted" && status !== "streaming") {
			void reconcile();
		}
	});

	const pending = findPendingToolCall(messages, pendingQuestionOf(nativeMessages));
	const malformedQuestions = useMemo(() => malformedQuestionsOf(nativeMessages), [nativeMessages]);
	const pendingRef = useRef(pending);
	pendingRef.current = pending;
	const pendingToolCallIdRef = useRef<string | undefined>(undefined);
	pendingToolCallIdRef.current = pending?.toolCallId;

	const activeProblem = activeProblemOf(nativeMessages);
	const activeProblemOccurrence = activeProblemOccurrenceOf(nativeMessages);
	const activeProblemRef = useRef(activeProblem);
	activeProblemRef.current = activeProblem;

	const localStream = status === "submitted" || status === "streaming";
	const localStreamRef = useRef(localStream);
	localStreamRef.current = localStream;
	const liveActive = localStream || turnInFlight;
	const busy = liveActive || reconciliation !== "ready";
	const busyRef = useRef(busy);
	busyRef.current = busy;

	// Calm post-stream release beat (220ms) before newly posed dock appears
	const [dockHoldingRelease, setDockHoldingRelease] = useState(false);
	const hadLiveStreamRef = useRef(false);
	useEffect(() => {
		if (liveActive) {
			hadLiveStreamRef.current = true;
			setDockHoldingRelease(true);
			return;
		}
		if (!hadLiveStreamRef.current) return;
		const timer = setTimeout(() => setDockHoldingRelease(false), 220);
		return () => clearTimeout(timer);
	}, [liveActive]);

	const preferTuckedOnArrival = useMemo(() => {
		const targetMsgId = pending?.messageId ?? pendingPlugin?.occurrence.messageId;
		const targetToolCallId = pending?.toolCallId ?? pendingPlugin?.occurrence.toolCallId;
		if (targetToolCallId) {
			const msg = messages.find((m) => m.id === targetMsgId) ?? messages.at(-1);
			if (!msg || msg.role !== "assistant") return false;
			let proseChars = 0;
			for (const part of msg.parts) {
				if (part.toolCallId === targetToolCallId) break;
				if (part.type === "text" && typeof part.text === "string") proseChars += part.text.trim().length;
			}
			return proseChars >= 180;
		}
		// Practice plugin problem (multi-turn coaching loop):
		// - Any `"workbench"`-posture problem (e.g. Split Workbench coding problems) always
		//   lands calmly tucked (`Open workspace ↵`) so it never ambushes the transcript
		//   220 ms after streaming ends ("One Sheet, One Place").
		// - Compact-posture problems land tucked once the learner has already submitted an
		//   attempt/note or when the teacher wrote substantial setup prose.
		if (activeProblem?.pluginProblem) {
			const snapshot = activeProblem.pluginProblem;
			const registration = pluginSnapshot.problemRenderers?.find(
				(entry) =>
					entry.pluginId === snapshot.pluginId &&
					entry.renderer.id === snapshot.typeId &&
					entry.renderer.supportedContractVersions.includes(snapshot.contractVersion),
			);
			const declaredPosture = resolvePluginWorkspacePosture(registration?.renderer.workspacePosture, "compact");
			if (declaredPosture === "workbench") return true;

			const probId = snapshot.problemId;
			const callId = activeProblem.toolCallId;
			for (let mi = messages.length - 1; mi >= 0; mi--) {
				const msg = messages[mi]!;
				for (const part of msg.parts) {
					if (part.type === "data-plugin-problem-submission") {
						const d = part.data as { problemId?: string } | undefined;
						if (d?.problemId === probId) return true;
					}
					if (part.type === "data-practice-thinking") {
						const d = part.data as { problemCallId?: string } | undefined;
						if (d?.problemCallId === callId) return true;
					}
				}
			}
			const lastMsg = messages.at(-1);
			if (lastMsg && lastMsg.role === "assistant") {
				let proseChars = 0;
				for (const part of lastMsg.parts) {
					if (part.type === "text" && typeof part.text === "string") proseChars += part.text.trim().length;
				}
				if (proseChars >= 180) return true;
			}
		}
		return false;
	}, [messages, pending, pendingPlugin, activeProblem, pluginSnapshot.problemRenderers]);

	// Ephemeral live TeacherPresence activity events
	const [nativeActivities, setNativeActivities] = useState<TurnActivityEvent[]>([]);
	const [waitingPermission, setWaitingPermission] = useState(false);
	const [turnStartedAt, setTurnStartedAt] = useState<number>(() => Date.now());
	const lastFrameAtRef = useRef<number>(Date.now());
	const prevLiveActiveRef = useRef(liveActive);
	if (liveActive) lastFrameAtRef.current = Date.now();
	useEffect(() => {
		if (liveActive && !prevLiveActiveRef.current) {
			const t = Date.now();
			setTurnStartedAt(t);
			lastFrameAtRef.current = t;
			setNativeActivities([]);
		} else if (!liveActive && prevLiveActiveRef.current) {
			setNativeActivities([]);
		}
		prevLiveActiveRef.current = liveActive;
	}, [liveActive]);

	useServerEvent("turn-activity", (p) => {
		if (p.chatId !== chatId) return;
		lastFrameAtRef.current = Date.now();
		setNativeActivities((prev) => {
			const next = prev.filter((item) => item.id !== p.id);
			next.push(p);
			return next.slice(-24);
		});
	});

	const pluginActivities = useMemo(() => {
		const map = new Map<string, PluginClassroomActivity>();
		for (const entry of pluginSnapshot.toolRenderers) {
			if (entry.renderer.classroomActivity) map.set(entry.renderer.toolName, entry.renderer.classroomActivity);
		}
		return map;
	}, [pluginSnapshot.toolRenderers]);

	// Teach-phase reveal & reading-thinking channel
	const requiresReveal = pendingPlugin
		? pendingPlugin.variant === "teach" && pendingPlugin.input.type === "check"
		: pending !== null && questionNeedsReveal(pending.tool, pending.input, phaseAt3(messages));
	const [readingThinkingSeed, setReadingThinkingSeed] = useState({
		questionId: null as string | null,
		value: "",
		revision: 0,
	});
	const readingThinkingRef = useRef("");

	useEffect(() => {
		const onToggle = () => {
			if (isInteractionScopeEligible(sessionFindScopeRef.current, controller)) {
				setAllUserThinkingOpen(!currentUserThinkingOpen());
			}
		};
		window.addEventListener(kbdEventForChat("toggle-user-thinking"), onToggle);
		return () => window.removeEventListener(kbdEventForChat("toggle-user-thinking"), onToggle);
	}, [controller, sessionFindScopeRef]);

	const applyReadingThinking = useCallback((v: string) => {
		readingThinkingRef.current = v;
	}, []);
	const clearReadingThinking = useCallback(() => {
		readingThinkingRef.current = "";
		setReadingThinkingSeed((previous) => ({ ...previous, value: "", revision: previous.revision + 1 }));
	}, []);

	const pendingQuestionId = pendingPlugin ? pluginQuestionOccurrenceKey(pendingPlugin.occurrence) : pending?.key ?? null;
	useLayoutEffect(() => {
		const value = pendingPlugin
			? pluginQuestionDraft(pendingPlugin).readingThinking
			: pendingQuestionId
				? questionDraft(pendingQuestionId)?.readingThinking ?? ""
				: "";
		readingThinkingRef.current = value;
		setReadingThinkingSeed((previous) =>
			previous.questionId === pendingQuestionId && previous.value === value
				? previous
				: { questionId: pendingQuestionId, value, revision: previous.revision + 1 },
		);
	}, [pendingQuestionId, questionDraft, pluginQuestionDraft, pendingPlugin]);

	// Event-driven settled disclosure tracking & "One Sheet, One Place" arrival law
	const initialSettledKeysRef = useRef<Set<string> | null>(null);
	if (initialSettledKeysRef.current === null) {
		const keys = new Set<string>();
		for (let mi = 0; mi < messages.length; mi++) {
			const msg = messages[mi]!;
			for (let pi = 0; pi < msg.parts.length; pi++) {
				const part = msg.parts[pi]!;
				if (
					(part.state === "output-available" && part.type.startsWith("tool-")) ||
					part.type === "data-plugin-problem-submission"
				) {
					keys.add(settledPartKey(part, mi, pi));
				}
			}
		}
		initialSettledKeysRef.current = keys;
	}
	const initialSettledKeys = initialSettledKeysRef.current;
	const pastExchangeKeys = useMemo(() => computePastExchangeKeys(messages), [messages]);
	const hasOpenSettledAnswer = useMemo(() => {
		const activePendingId = pending?.toolCallId ?? pendingPlugin?.occurrence.toolCallId ?? null;
		if (!activePendingId) return false;
		for (let mi = messages.length - 1; mi >= 0; mi--) {
			const msg = messages[mi]!;
			if (msg.role === "user") {
				const isSpeech = msg.parts.some((p) => p.type === "text" || p.type === "image");
				const isSubagent = (msg.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null;
				if (isSpeech && !isSubagent) return false;
				continue;
			}
			for (let pi = msg.parts.length - 1; pi >= 0; pi--) {
				const part = msg.parts[pi]!;
				if (part.toolCallId === activePendingId) continue;
				if (part.state !== "output-available") continue;
				const isQuestionPart =
					part.type === "tool-probe" ||
					part.type === "tool-quiz" ||
					part.type === "tool-explain" ||
					part.type === "tool-recall" ||
					Boolean(part.pluginQuestion);
				if (!isQuestionPart) continue;
				const settledKey = settledPartKey(part, mi, pi);
				if (initialSettledKeysRef.current?.has(settledKey)) return false;
				if (part.pluginQuestion) return true;
				const answer = part.output as QuestionAnswerData | undefined;
				if (!answer || answer.dismissed || answer.kind === "ask") return false;
				return true;
			}
		}
		return false;
	}, [messages, pending, pendingPlugin]);

	return {
		pendingPlugin,
		unreadablePlugin,
		pluginOwnsDock,
		pluginMicAvailable,
		setPluginMicAvailable,
		pending,
		malformedQuestions,
		pendingRef,
		pendingToolCallIdRef,
		activeProblem,
		activeProblemOccurrence,
		activeProblemRef,
		localStream,
		localStreamRef,
		liveActive,
		busy,
		busyRef,
		dockHoldingRelease,
		preferTuckedOnArrival,
		nativeActivities,
		waitingPermission,
		setWaitingPermission,
		turnStartedAt,
		lastFrameAtRef,
		pluginActivities,
		requiresReveal,
		readingThinkingSeed,
		readingThinkingRef,
		applyReadingThinking,
		clearReadingThinking,
		initialSettledKeys,
		pastExchangeKeys,
		hasOpenSettledAnswer,
	};
}
