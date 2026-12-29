/**
 * Wire-event application, send-admission checks, and 409 identity-retry helpers
 * extracted from `SessionModel`.
 */
import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
	activeProblemOccurrenceOf,
	activeProblemOf,
	newAnswerResult,
	newNextMessage,
	newThinkingMessage,
	newUserMessage,
	pendingPluginQuestionOf,
	pendingQuestionOf,
	pluginQuestionCallsOf,
	samePluginQuestionOccurrence,
	type ChatInput,
	type LhMessage,
	type LiveExecution,
	type PluginQuestionSnapshot,
} from "../../src/core/index.ts";
import {
	delay,
	localId,
	pendingCallTool,
	type PluginProblemAvailability,
	type PluginQuestionAvailability,
	type SessionStatus,
} from "./session-types.ts";

export interface WireEventSink {
	readonly base: readonly LhMessage[];
	tail: LhMessage[];
	executions: Map<string, LiveExecution>;
	readonly streamingIds: Set<string>;
	readonly incompleteUsageIds: Set<string>;
	streamingMessageId: string | null;
	liveFailureId: string | null;
	errorValue: { message: string } | null;
	automaticContinuationBlocked: boolean;
	setError(message: string | null): void;
	mutate(fn: () => void): void;
}

/**
 * ONE event application for both the POST stream and the reattach replay.
 * Returns whether the event did VIEW WORK so the caller flips submitted→streaming
 * on the first acted event rather than the first wire byte.
 */
export function applyWireEventToSink(sink: WireEventSink, event: Record<string, unknown>): boolean {
	if (event.type === "error") {
		sink.setError(String(event.errorText ?? "An error occurred."));
		return false;
	}
	const agent = event as unknown as AgentEvent;
	switch (agent.type) {
		case "agent_start":
			sink.automaticContinuationBlocked = false;
			if (sink.errorValue !== null) sink.setError(null);
			return false;
		case "message_start":
		case "message_update":
		case "message_end": {
			const message = agent.message as LhMessage & {
				role?: string;
				id?: string;
			};
			if ((message as { role?: string }).role !== "assistant") {
				const mid = message.id;
				if (mid === undefined) return false;
				if (sink.base.some((m) => m.id === mid)) return false;
				sink.mutate(() => {
					const idx = sink.tail.findIndex((m) => m.id === mid);
					sink.tail =
						idx === -1 ? [...sink.tail, message as LhMessage] : sink.tail.with(idx, message as LhMessage);
				});
				return true;
			}
			const id = message.id ?? sink.streamingMessageId ?? localId();
			const withId = { ...message, id } as LhMessage;
			if (agent.type === "message_end") {
				sink.incompleteUsageIds.delete(id);
				if (message.role === "assistant" && message.stopReason === "error") {
					sink.liveFailureId = id;
					sink.errorValue = null;
				}
			} else sink.incompleteUsageIds.add(id);
			if (agent.type === "message_start") {
				sink.streamingMessageId = id;
				sink.streamingIds.add(id);
				sink.mutate(() => {
					sink.tail = [...sink.tail, withId];
				});
			} else {
				sink.mutate(() => {
					const idx = sink.tail.findIndex((m) => m.id === id);
					sink.tail = idx === -1 ? [...sink.tail, withId] : sink.tail.with(idx, withId);
				});
			}
			if (agent.type === "message_end") {
				sink.streamingMessageId = null;
			}
			return true;
		}
		case "tool_execution_end": {
			const result = agent.result as
				| Pick<ToolResultMessage, "content" | "details">
				| null;
			const text = result?.content?.find((c) => c.type === "text")?.text ?? "The tool call failed.";
			sink.mutate(() => {
				sink.executions = new Map(sink.executions).set(agent.toolCallId, {
					isError: agent.isError,
					output: result?.details,
					errorText: text,
					...(result ? { result: { content: result.content, details: result.details, isError: agent.isError } } : {}),
				});
			});
			return true;
		}
		case "turn_end": {
			const results = Array.isArray(agent.toolResults) ? (agent.toolResults as ToolResultMessage[]) : [];
			if (results.length === 0) return false;
			sink.mutate(() => {
				sink.tail = [
					...sink.tail,
					...results.map((r) => ({ ...r, id: localId() }) as unknown as LhMessage),
				];
			});
			return true;
		}
		default:
			return false;
	}
}

export interface SendAdmissionResult {
	allowed: true;
	recovering: boolean;
	pluginPending: PluginQuestionSnapshot | undefined;
	pluginProblem: ReturnType<typeof activeProblemOf> extends infer T ? T extends { pluginProblem?: infer P } ? P : undefined : undefined;
	expectedKey: string | undefined;
	imageBearing: boolean;
	needsEvaluation: boolean;
}

/** Validate whether a client `send()` call is admissible against canonical base + native history. */
export function evaluateSendAdmission(params: {
	input: ChatInput;
	questionKey?: string;
	statusValue: SessionStatus;
	reconciliationValue: "ready" | "syncing" | "failed";
	readyRef: boolean;
	base: readonly LhMessage[];
	nativeHistory: readonly LhMessage[];
	pluginQuestionAvailability?: PluginQuestionAvailability;
	pluginProblemAvailability?: PluginProblemAvailability;
}): SendAdmissionResult | null {
	const { input, questionKey, statusValue, reconciliationValue, readyRef, base, nativeHistory, pluginQuestionAvailability, pluginProblemAvailability } = params;
	const recovering = statusValue === "error";
	if (reconciliationValue !== "ready" || (!readyRef && !recovering)) return null;
	const pluginPending = pendingPluginQuestionOf(base);
	if (!pluginPending && pluginQuestionCallsOf(base).some((call) => call.status === "unreadable")) return null;
	if (pluginPending) {
		if (pluginQuestionAvailability?.questionId !== pluginPending.questionId || pluginQuestionAvailability.status !== "available") return null;
		if (input.type !== "plugin-question-answer" || input.questionId !== pluginPending.questionId || !samePluginQuestionOccurrence(input.occurrence, pluginPending.occurrence)) return null;
	} else if (input.type === "plugin-question-answer") return null;
	const activePluginProblem = activeProblemOf(base)?.pluginProblem;
	if (input.type === "plugin-problem-submission") {
		const active = activePluginProblem;
		const occurrence = activeProblemOccurrenceOf(base);
		if (
			!active ||
			active.problemId !== input.problemId ||
			!occurrence ||
			!samePluginQuestionOccurrence(occurrence, input.occurrence) ||
			pluginProblemAvailability?.problemId !== active.problemId ||
			pluginProblemAvailability.status !== "available"
		) return null;
	}
	const subject = input.type === "answer" ? pendingQuestionOf(nativeHistory) : null;
	if (input.type === "answer" && questionKey !== undefined && (subject?.key !== questionKey || subject.toolCallId !== input.toolCallId)) {
		return null;
	}
	const expectedKey = questionKey ?? (input.type === "answer" && subject?.toolCallId === input.toolCallId ? subject.key : undefined);
	const imageBearing =
		input.type === "text" || input.type === "thinking"
			? !!input.images?.length
			: input.type === "answer"
				? Object.values(input.answer.images ?? {}).some((images) => images?.length)
				: (input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") &&
					Object.values(input.images ?? {}).some((images) => images?.length);
	const needsEvaluation = Boolean(
		(input.type === "plugin-question-answer" && pluginPending?.requiresGrading) ||
			(input.type === "plugin-problem-submission" && activePluginProblem?.requiresProcessing),
	);
	return { allowed: true, recovering, pluginPending, pluginProblem: activePluginProblem, expectedKey, imageBearing, needsEvaluation };
}

/** Construct optimistic local messages matching the server's write-ahead `inputAppends`. */
export function buildOptimisticMessages(
	input: ChatInput,
	nativeHistory: readonly LhMessage[],
	expectedKey?: string,
): { messages: LhMessage[]; unconfirmedAnswer?: { id: string; key: string } } {
	if (input.type === "text") {
		return { messages: [{ ...newUserMessage(input.text, input.images), id: localId() }] };
	}
	if (input.type === "thinking") {
		return { messages: [{ ...newThinkingMessage(input.problemCallId, input.text, input.images), id: localId() }] };
	}
	if (input.type === "next") {
		return { messages: [{ ...newNextMessage(), id: localId() }] };
	}
	if (input.type === "answer") {
		const tool = pendingCallTool(nativeHistory, input.toolCallId) ?? "quiz";
		const result = { ...newAnswerResult(input.toolCallId, tool, input.answer), id: localId() };
		return {
			messages: [result],
			unconfirmedAnswer: { id: result.id, key: expectedKey ?? input.toolCallId },
		};
	}
	return { messages: [] };
}

async function isTurnRunningOnServer(
	fetchFn: typeof globalThis.fetch,
	chatId: string,
): Promise<boolean | null> {
	try {
		const res = await fetchFn(`/api/jobs?chatId=${encodeURIComponent(chatId)}`);
		if (!res.ok) return null;
		return ((await res.json()) as { turnInFlight?: boolean }).turnInFlight === true;
	} catch {
		return null;
	}
}

/** 409 identity-retry POST for `/api/chat`. */
export async function postInputEventWithRetry(params: {
	fetchFn: typeof globalThis.fetch;
	chatId: string;
	pollMs: number;
	waitMaxMs: number;
	input: ChatInput;
	signal?: AbortSignal;
	onPostPending?: (pending: boolean) => void;
}): Promise<Response> {
	const { fetchFn, chatId, pollMs, waitMaxMs, input, signal, onPostPending } = params;
	const init: RequestInit = {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ chatId, input }),
		signal,
	};
	const post = async () => {
		onPostPending?.(true);
		try { return await fetchFn("/api/chat", init); }
		finally { onPostPending?.(false); }
	};
	let response = await post();
	if (input.type === "plugin-question-answer" || input.type === "plugin-problem-submission") return response;
	let waited = 0;
	while (response.status === 409) {
		await response.body?.cancel().catch(() => {});
		if (signal?.aborted || waited >= waitMaxMs) return response;
		await delay(pollMs, signal);
		waited += pollMs;
		if (signal?.aborted) return response;
		if ((await isTurnRunningOnServer(fetchFn, chatId)) !== false) continue;
		response = await post();
	}
	return response;
}
