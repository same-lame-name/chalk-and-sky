/**
 * Pure chat session state machine (`SessionModel`), decoupled from React.
 * Consumed by `components/session.ts` and direct `node:test` suites.
 */
import {
	activeProblemOf,
	copyImmutableData,
	failedResponseAtEnd,
	measuredContextTokens,
	needsContinuation,
	newAnswerResult,
	newProblemDismissedMarker,
	pendingPluginQuestionOf,
	pendingQuestionOf,
	pluginQuestionCallsOf,
	pluginQuestionOccurrenceKey,
	projectView,
	samePluginQuestionOccurrence,
	type ChatInput,
	type LhMessage,
	type LiveExecution,
	type PluginProblemSnapshot,
	type PluginQuestionOccurrence,
	type PluginQuestionSnapshot,
	type PluginSubmissionContent,
	type QuestionAnswerData,
	type QuestionDraft,
} from "../../src/core/index.ts";
import {
	localId,
	pendingCallTool,
	sseEvents,
	STREAM_DROPPED,
	StreamReadError,
	TURN_POLL_MS,
	TURN_WAIT_MAX_MS,
	type PendingSubmissionPreview,
	type PluginProblemAvailability,
	type PluginProblemDraft,
	type PluginQuestionAvailability,
	type PluginQuestionDraft,
	type SessionModelOptions,
	type SessionRecordReadOptions,
	type SessionRecordSnapshot,
	type SessionState,
	type SessionStatus,
	type SteerQueueItem,
} from "./session-types.ts";
import {
	applyWireEventToSink,
	buildOptimisticMessages,
	evaluateSendAdmission,
	postInputEventWithRetry,
} from "./session-wire.ts";
import {
	buildPendingSubmissionPreview,
	computeAppendPlan,
	hasUnchangedTranscriptPrefix,
	sliceMessagesToCurrentWindow,
} from "./session-reconcile.ts";

export { hasUnchangedTranscriptPrefix };

export class SessionModel {
	readonly chatId: string;
	fetch: typeof globalThis.fetch;
	private steerQueueValue: SteerQueueItem[] = [];
	private readonly pollMs: number;
	private readonly waitMaxMs: number;
	private onReattachSettled?: () => void;
	onChange?: () => void;

	private base: LhMessage[];
	private tail: LhMessage[] = [];
	private preserveWindowStart: boolean;
	private windowOldestSeq: number;
	private onWindowMetadata?: (meta: { oldestSeq: number; hasMore: boolean; totalMessages?: number }) => void;
	private questionDrafts = new Map<string, QuestionDraft>();
	private pluginQuestionDrafts = new Map<string, PluginQuestionDraft>();
	private pluginProblemDrafts = new Map<string, PluginProblemDraft>();
	private pluginProblemAvailability?: PluginProblemAvailability;
	private reconciliationValue: SessionState["reconciliation"] = "ready";
	private pluginQuestionAvailability?: PluginQuestionAvailability;
	private reconciliationTask: Promise<boolean> | null = null;
	private reconciliationOwner: AbortController | null = null;
	private connectionGeneration = 0;
	private reconciliationConnectionGeneration = 0;
	private canonicalIssued = 0;
	private canonicalAcknowledged = 0;
	private canonicalEpoch = 0;
	private imagePostOwner: AbortController | null = null;
	private imagePreview: { owner: AbortController; ids: ReadonlySet<string> } | null = null;
	private unconfirmedAnswers = new Map<string, string>();
	private executions = new Map<string, LiveExecution>();
	private streamingIds = new Set<string>();
	private incompleteUsageIds = new Set<string>();
	private streamingMessageId: string | null = null;
	private statusValue: SessionStatus = "ready";
	private evaluationOwner: AbortController | null = null;
	private pendingPreviewValue: PendingSubmissionPreview | null = null;
	private errorValue: { message: string } | null = null;
	private automaticContinuationBlocked = false;
	private liveFailureId: string | null = null;
	private consumeAbort: AbortController | null = null;
	private latestRequest: AbortController | null = null;
	readyRef = true;

	private history?: { base: LhMessage[]; tail: LhMessage[]; messages: LhMessage[] };

	constructor(opts: SessionModelOptions) {
		this.chatId = opts.chatId;
		this.base = copyImmutableData(opts.initialMessages);
		this.preserveWindowStart = Boolean(opts.initialHasMore);
		this.windowOldestSeq = Math.max(0, opts.initialOldestSeq ?? (opts.initialHasMore ? 1 : 0));
		this.onWindowMetadata = opts.onWindowMetadata;
		this.tail = copyImmutableData(this.tail);
		this.pluginQuestionAvailability = opts.initialPluginQuestionAvailability;
		this.pluginProblemAvailability = opts.initialPluginProblemAvailability;
		const pendingQuestion = pendingPluginQuestionOf(this.base);
		const hasUnreadableQuestion = pluginQuestionCallsOf(this.base).some((call) => call.status === "unreadable");
		const activeProblemId = activeProblemOf(this.base)?.pluginProblem?.problemId;
		const needsQuestionSync =
			hasUnreadableQuestion ||
			(pendingQuestion !== undefined &&
				this.pluginQuestionAvailability?.questionId !== pendingQuestion.questionId);
		const needsProblemSync =
			activeProblemId !== undefined &&
			this.pluginProblemAvailability?.problemId !== activeProblemId;
		if (needsQuestionSync || needsProblemSync) {
			this.reconciliationValue = "syncing";
			this.readyRef = false;
		}
		this.errorValue = opts.initialError === undefined ? null : { message: opts.initialError };
		this.automaticContinuationBlocked = opts.initialError !== undefined;
		this.fetch = opts.fetch ?? ((...args) => globalThis.fetch(...args));
		this.pollMs = opts.pollMs ?? TURN_POLL_MS;
		this.waitMaxMs = opts.waitMaxMs ?? TURN_WAIT_MAX_MS;
		this.onChange = opts.onChange;
		this.onReattachSettled = opts.onReattachSettled;
	}

	setReattachSettled(fn: () => void): void {
		this.onReattachSettled = fn;
	}

	setWindowMetadataHandler(fn: ((meta: { oldestSeq: number; hasMore: boolean; totalMessages?: number }) => void) | undefined): void {
		this.onWindowMetadata = fn;
	}

	setWindowOldestSeq(oldestSeq: number, hasMore: boolean): void {
		this.windowOldestSeq = Math.max(0, oldestSeq);
		this.preserveWindowStart = hasMore && this.windowOldestSeq > 0;
	}

	private nativeHistory(): LhMessage[] {
		if (this.history?.base === this.base && this.history.tail === this.tail) return this.history.messages;
		const messages = copyImmutableData([...this.base, ...this.tail]);
		this.history = { base: this.base, tail: this.tail, messages };
		return messages;
	}

	getState(): SessionState {
		const live =
			this.statusValue === "submitted" || this.statusValue === "streaming"
				? { executions: this.executions, inFlight: true, streamingIds: this.streamingIds }
				: undefined;
		const messages = this.nativeHistory();
		const latest = failedResponseAtEnd(messages);
		const providerError =
			latest !== undefined &&
			!this.incompleteUsageIds.has(latest.id) &&
			(!live || latest.id === this.liveFailureId)
				? { message: latest.errorMessage ?? "An error occurred." }
				: null;
		const evaluating =
			this.statusValue === "submitted" && this.evaluationOwner !== null && this.evaluationOwner === this.consumeAbort;
		return {
			messages: projectView(messages, live),
			nativeMessages: messages,
			canonicalMessages: this.base,
			hasConfirmedConversation: this.base.some((m) => m.role === "user" || m.role === "assistant"),
			contextTokens: measuredContextTokens(messages, this.incompleteUsageIds),
			status: this.statusValue,
			evaluating,
			pendingSubmissionPreview: this.pendingPreviewValue,
			reconciliation: this.reconciliationValue,
			pluginQuestionAvailability: this.pluginQuestionAvailability,
			pluginProblemAvailability: this.pluginProblemAvailability,
			error: this.errorValue ?? providerError,
			steerQueue: this.steerQueueValue,
		};
	}

	get status(): SessionStatus {
		return this.statusValue;
	}

	private mutate(fn: () => void): void {
		fn();
		this.base = copyImmutableData(this.base);
		this.tail = copyImmutableData(this.tail);
		this.onChange?.();
	}

	private setStatus(status: SessionStatus): void {
		if (status === "submitted") {
			this.liveFailureId = null;
			this.invalidateCanonicalReads();
		} else if (status === "ready" || status === "error") {
			this.pendingPreviewValue = null;
		}
		this.statusValue = status;
		this.readyRef = status === "ready" && this.reconciliationValue === "ready";
		this.onChange?.();
	}

	private setError(message: string | null): void {
		this.errorValue = message === null ? null : { message };
		if (message !== null) this.automaticContinuationBlocked = true;
		this.onChange?.();
	}

	private invalidateCanonicalReads(): void {
		this.canonicalEpoch++;
	}

	private releaseImagePost(owner: AbortController | null): void {
		if (owner && this.imagePostOwner === owner) {
			this.imagePostOwner = null;
			this.invalidateCanonicalReads();
		}
	}

	private retireImagePreview(owner: AbortController | null): void {
		if (!owner || this.imagePreview?.owner !== owner) return;
		const ids = this.imagePreview.ids;
		this.imagePreview = null;
		this.mutate(() => {
			this.tail = this.tail.filter((message) => !ids.has(message.id));
			for (const id of ids) this.unconfirmedAnswers.delete(id);
		});
	}

	private imagePostPending(owner: AbortController, pending: boolean): void {
		if (!pending) {
			this.releaseImagePost(owner);
			return;
		}
		if (this.consumeAbort !== owner || this.latestRequest !== owner) return;
		this.imagePostOwner = owner;
		this.invalidateCanonicalReads();
	}

	async readRecord(options: SessionRecordReadOptions = {}): Promise<SessionRecordSnapshot | undefined> {
		const ticket = ++this.canonicalIssued;
		const epoch = this.canonicalEpoch;
		const wantFull = options.fullHistory === true;
		const useTailLimit =
			!wantFull &&
			(typeof options.tailLimit === "number" ||
				(this.windowOldestSeq > 0 && (options.preserveWindowStart ?? this.preserveWindowStart)));
		const requestedTailLimit =
			typeof options.tailLimit === "number"
				? Math.max(1, Math.min(Math.trunc(options.tailLimit), 500))
				: Math.min(Math.max(this.base.length + 12, 40), 500);
		const url = useTailLimit
			? `/api/chats/${encodeURIComponent(this.chatId)}?tailLimit=${requestedTailLimit}`
			: `/api/chats/${encodeURIComponent(this.chatId)}`;
		const response = await this.fetchView(url, options.signal, options.recoveringDrop === true);
		if (!response.ok) {
			const detail = await response.text();
			if (options.tolerateHttpFailure) return undefined;
			throw new Error(detail || "Could not sync the saved session.");
		}
		let text: string;
		try { text = await response.text(); }
		catch (error) {
			if (options.recoveringDrop && !options.signal?.aborted) throw new StreamReadError(error);
			throw error;
		}
		const record = JSON.parse(text) as SessionRecordSnapshot;
		if (!Array.isArray(record.messages)) throw new Error("Could not sync the saved session.");
		if (epoch !== this.canonicalEpoch || ticket < this.canonicalAcknowledged || options.signal?.aborted || options.isCurrent?.() === false) return undefined;
		const mode = options.adoption ?? "replace";
		if (mode !== "none" && this.imagePostOwner) return undefined;
		if (mode === "replace" && !options.allowInFlight && (this.statusValue === "submitted" || this.statusValue === "streaming")) return undefined;
		const serverOldestSeq = typeof record.oldestSeq === "number" ? Math.max(0, record.oldestSeq) : 0;
		const serverHasMore = typeof record.hasMore === "boolean" ? record.hasMore : serverOldestSeq > 0;
		if (mode === "append") {
			options.onBeforeAdopt?.();
			if (this.appendMessages(record.messages, record.pluginQuestionAvailability, true, record.pluginProblemAvailability, serverOldestSeq, serverHasMore, record.totalMessages) !== "full") return undefined;
			this.canonicalAcknowledged = Math.max(this.canonicalAcknowledged, ticket);
		} else if (mode === "replace") {
			const keepWindow = wantFull ? false : (options.preserveWindowStart ?? this.preserveWindowStart);
			if (wantFull) {
				this.preserveWindowStart = false;
				this.windowOldestSeq = 0;
			}
			options.onBeforeAdopt?.();
			this.canonicalAcknowledged = Math.max(this.canonicalAcknowledged, ticket);
			this.replaceMessages(
				record.messages,
				record.turnError,
				record.pluginQuestionAvailability,
				record.pluginProblemAvailability,
				keepWindow,
				serverOldestSeq,
				serverHasMore,
				record.totalMessages,
			);
		}
		return record;
	}

	async reconcile(): Promise<boolean> {
		if (this.reconciliationTask && this.reconciliationOwner === this.consumeAbort && this.reconciliationConnectionGeneration === this.connectionGeneration) {
			return this.reconciliationTask;
		}
		this.reconciliationValue = "syncing";
		this.readyRef = false;
		this.onChange?.();
		const owner = this.consumeAbort;
		const connection = this.connectionGeneration;
		const isCurrent = () => this.consumeAbort === owner && this.connectionGeneration === connection;
		const epoch = this.canonicalEpoch;
		const requiredTicket = this.canonicalIssued + 1;
		this.reconciliationOwner = owner;
		this.reconciliationConnectionGeneration = connection;
		let task!: Promise<boolean>;
		task = (async () => {
			try {
				const record = await this.readRecord({ allowInFlight: true, isCurrent });
				if (!isCurrent()) return false;
				if (this.canonicalEpoch !== epoch) throw new Error("Canonical read was invalidated.");
				if (!record && this.canonicalAcknowledged < requiredTicket) return false;
				this.reconciliationValue = "ready";
				this.readyRef = this.statusValue === "ready";
				return true;
			} catch {
				if (!isCurrent()) return false;
				if (this.canonicalEpoch === epoch && this.canonicalAcknowledged >= requiredTicket) {
					this.reconciliationValue = "ready";
					this.readyRef = this.statusValue === "ready";
					return true;
				}
				this.reconciliationValue = "failed";
				this.readyRef = false;
				return false;
			} finally {
				if (this.reconciliationTask === task) this.reconciliationTask = null;
				if (isCurrent()) this.onChange?.();
			}
		})();
		this.reconciliationTask = task;
		return task;
	}

	pluginProblemDraft(snapshot: PluginProblemSnapshot): PluginProblemDraft {
		let draft = this.pluginProblemDrafts.get(snapshot.problemId);
		if (!draft) {
			draft = { submission: { status: "empty" }, thinking: "" };
			this.pluginProblemDrafts.set(snapshot.problemId, draft);
		}
		return draft;
	}

	pluginQuestionDraft(snapshot: PluginQuestionSnapshot): PluginQuestionDraft {
		const key = pluginQuestionOccurrenceKey(snapshot.occurrence);
		let draft = this.pluginQuestionDrafts.get(key);
		if (!draft) {
			draft = { answer: { status: "empty" }, thinking: "", readingThinking: "" };
			this.pluginQuestionDrafts.set(key, draft);
		}
		return draft;
	}

	async dismissPluginQuestion(occurrence: PluginQuestionOccurrence, questionId?: string): Promise<void> {
		if (!this.readyRef) return;
		const current = pluginQuestionCallsOf(this.base).find(
			(call) => (call.status === "answerable" || call.status === "unreadable") && samePluginQuestionOccurrence(call.occurrence, occurrence),
		);
		if (
			!current ||
			(current.snapshot
				? current.snapshot.questionId !== questionId
				: current.annotation.status !== "unreadable" ||
					(questionId !== undefined && (current.annotation.binding?.questionId ?? current.annotation.identity?.questionId) !== questionId))
		) return;
		this.setStatus("submitted");
		try {
			const response = await this.fetch(`/api/chats/${encodeURIComponent(this.chatId)}/dismiss`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ input: { type: "dismiss-plugin-question", occurrence, ...(questionId ? { questionId } : {}) } }),
			});
			if (!response.ok) throw new Error("The dismissal failed.");
			await response.text();
			this.invalidateCanonicalReads();
			await this.reconcile();
		} catch (error) {
			this.setError((error as Error).message);
		} finally {
			this.setStatus("ready");
		}
	}

	postInputEvent(input: ChatInput, signal?: AbortSignal, onPostPending?: (pending: boolean) => void): Promise<Response> {
		return postInputEventWithRetry({
			fetchFn: this.fetch,
			chatId: this.chatId,
			pollMs: this.pollMs,
			waitMaxMs: this.waitMaxMs,
			input,
			signal,
			onPostPending,
		});
	}

	applyWireEvent(event: Record<string, unknown>): boolean {
		const self = this;
		return applyWireEventToSink(
			{
				get base() { return self.base; },
				get tail() { return self.tail; },
				set tail(v) { self.tail = v; },
				get executions() { return self.executions; },
				set executions(v) { self.executions = v; },
				get streamingIds() { return self.streamingIds; },
				get incompleteUsageIds() { return self.incompleteUsageIds; },
				get streamingMessageId() { return self.streamingMessageId; },
				set streamingMessageId(v) { self.streamingMessageId = v; },
				get liveFailureId() { return self.liveFailureId; },
				set liveFailureId(v) { self.liveFailureId = v; },
				get errorValue() { return self.errorValue; },
				set errorValue(v) { self.errorValue = v; },
				get automaticContinuationBlocked() { return self.automaticContinuationBlocked; },
				set automaticContinuationBlocked(v) { self.automaticContinuationBlocked = v; },
				setError: (msg) => self.setError(msg),
				mutate: (fn) => self.mutate(fn),
			},
			event,
		);
	}

	async consumeStream(res: Response, controller = this.consumeAbort, allowRecovery = true): Promise<void> {
		if (!res.body) throw new Error("The turn stream body is empty.");
		const reader = res.body.getReader();
		let sawEvent = false;
		let sawDone = false;
		try {
			const events = sseEvents(reader);
			for (;;) {
				let next: IteratorResult<Record<string, unknown>, boolean>;
				try { next = await events.next(); }
				catch (err) {
					if (err instanceof StreamReadError) break;
					throw err;
				}
				if (this.consumeAbort !== controller) return;
				if (next.done) { sawDone = next.value; break; }
				const event = next.value;
				if (event.type === "turn-settled") {
					sawDone = true;
					return;
				}
				const acted = this.applyWireEvent(event);
				if (!sawEvent && acted) {
					sawEvent = true;
					if (this.statusValue !== "error") this.setStatus("streaming");
				}
			}
		} finally {
			await reader.cancel().catch(() => {});
			reader.releaseLock();
			if (this.consumeAbort === controller) {
				this.streamingIds = new Set();
				this.executions = new Map();
				if (sawDone) {
					await this.reconcile();
					if (this.consumeAbort === controller && this.statusValue !== "error") this.setStatus("ready");
					if (this.consumeAbort === controller && this.reconciliationValue === "ready") this.onReattachSettled?.();
				}
			}
		}
		if (this.consumeAbort !== controller || sawDone) return;
		if (!allowRecovery) throw new StreamReadError(new Error(STREAM_DROPPED));
		await this.resumeStream(true, false);
	}

	private async fetchView(url: string, signal: AbortSignal | undefined, recoveringDrop: boolean): Promise<Response> {
		try {
			const res = await this.fetch(url, { signal });
			if (recoveringDrop && !res.ok) throw new Error((await res.text()) || STREAM_DROPPED);
			return res;
		} catch (err) {
			if (recoveringDrop && !signal?.aborted) throw new StreamReadError(err);
			throw err;
		}
	}

	async resumeStream(refetchRecordFirst = true, allowRecovery = true): Promise<void> {
		this.retireImagePreview(this.imagePostOwner);
		this.releaseImagePost(this.imagePostOwner);
		this.consumeAbort?.abort();
		const controller = new AbortController();
		this.consumeAbort = controller;
		this.latestRequest = controller;
		if (!refetchRecordFirst) {
			this.mutate(() => {
				this.incompleteUsageIds.clear();
				this.tail = [];
				this.streamingMessageId = null;
			});
		}
		this.setStatus("submitted");
		try {
			if (refetchRecordFirst) {
				const record = await this.readRecord({
					signal: controller.signal,
					allowInFlight: true,
					recoveringDrop: !allowRecovery,
					tolerateHttpFailure: true,
					isCurrent: () => this.consumeAbort === controller,
				});
				if (this.consumeAbort !== controller) return;
				if (!record) {
					this.mutate(() => {
						this.incompleteUsageIds.clear();
						this.tail = [];
						this.streamingMessageId = null;
					});
				}
			}
			const res = await this.fetchView(`/api/chats/${encodeURIComponent(this.chatId)}/stream`, controller.signal, !allowRecovery);
			if (this.consumeAbort !== controller) return;
			if (!res.ok) throw new Error((await res.text()) || "Failed to attach to the running turn.");
			await this.consumeStream(res, controller, allowRecovery);
		} catch (err) {
			if (this.consumeAbort !== controller || controller.signal.aborted) return;
			this.retireImagePreview(this.imagePreview?.owner ?? null);
			this.mutate(() => {
				this.tail = this.tail.filter((m) => !this.unconfirmedAnswers.has(m.id));
				this.unconfirmedAnswers.clear();
			});
			this.setError(!allowRecovery && err instanceof StreamReadError ? STREAM_DROPPED : (err as Error).message);
			this.setStatus("error");
		}
	}

	async send(
		input: ChatInput,
		onAccepted?: () => void,
		questionKey?: string,
		onDeliverySettled?: () => void,
		onPreview?: () => void,
	): Promise<boolean> {
		let deliverySettled = false;
		const settleDelivery = () => {
			if (!deliverySettled) {
				deliverySettled = true;
				onDeliverySettled?.();
			}
		};
		const refused = () => {
			settleDelivery();
			return false;
		};
		const admission = evaluateSendAdmission({
			input,
			questionKey,
			statusValue: this.statusValue,
			reconciliationValue: this.reconciliationValue,
			readyRef: this.readyRef,
			base: this.base,
			nativeHistory: this.nativeHistory(),
			pluginQuestionAvailability: this.pluginQuestionAvailability,
			pluginProblemAvailability: this.pluginProblemAvailability,
		});
		if (!admission) return refused();

		const { recovering, pluginPending, pluginProblem, expectedKey, imageBearing, needsEvaluation } = admission;
		this.retireImagePreview(this.imagePreview?.owner ?? null);
		this.releaseImagePost(this.imagePostOwner);
		this.consumeAbort?.abort();
		const controller = new AbortController();
		this.consumeAbort = controller;
		this.latestRequest = controller;
		this.evaluationOwner = needsEvaluation ? controller : null;
		this.pendingPreviewValue = needsEvaluation
			? buildPendingSubmissionPreview(input, pluginPending, pluginProblem, this.nativeHistory())
			: null;
		this.setError(null);
		this.setStatus("submitted");
		if (recovering && input.type === "answer") {
			try {
				const record = await this.readRecord({
					signal: controller.signal,
					allowInFlight: true,
					isCurrent: () => this.consumeAbort === controller,
				});
				if (this.consumeAbort !== controller || !record) return refused();
				if (!Array.isArray(record.messages) || typeof record.turnInFlight !== "boolean") throw new Error("An error occurred.");
				if (record.turnInFlight) {
					settleDelivery();
					await this.resumeStream(false);
					return false;
				}
				const current = pendingQuestionOf(record.messages);
				if (current?.toolCallId !== input.toolCallId || (expectedKey !== undefined && current.key !== expectedKey)) {
					this.setStatus("ready");
					return refused();
				}
			} catch (err) {
				if (this.consumeAbort !== controller || controller.signal.aborted) return refused();
				this.setError((err as Error).message);
				this.setStatus("error");
				return refused();
			}
		}
		if (input.type !== "continue") this.automaticContinuationBlocked = false;

		const { messages: optimistic, unconfirmedAnswer } = buildOptimisticMessages(input, this.nativeHistory(), expectedKey);
		if (unconfirmedAnswer) this.unconfirmedAnswers.set(unconfirmedAnswer.id, unconfirmedAnswer.key);
		if (optimistic.length > 0) {
			this.mutate(() => {
				this.tail = [...this.tail, ...optimistic];
			});
		}
		onPreview?.();
		if (imageBearing) this.imagePreview = { owner: controller, ids: new Set(optimistic.map((message) => message.id)) };
		let accepted = false;
		try {
			let res: Response;
			try {
				res = await this.postInputEvent(input, undefined, imageBearing ? (pending) => this.imagePostPending(controller, pending) : undefined);
			} finally {
				// Release `evaluationOwner` once POST settles while keeping `pendingPreviewValue`
				// alive until canonical adoption (`replaceMessages`/`appendMessages`) or failure,
				// preventing a 0-px preview collapse gap before `readRecord()` adopts the verdict.
				if (this.evaluationOwner === controller) {
					this.mutate(() => {
						this.evaluationOwner = null;
					});
				}
			}
			if (res.status === 409) {
				this.pendingPreviewValue = null;
				settleDelivery();
				throw new Error("A turn is already running — try again in a moment.");
			}
			if (!res.ok) {
				this.pendingPreviewValue = null;
				settleDelivery();
				let message = (await res.text()) || `The send failed (${res.status}).`;
				if ((input.type === "retry" || input.type === "retry-question") && res.status === 400) {
					try {
						const refusal = JSON.parse(message) as { error?: unknown } | null;
						if (typeof refusal?.error === "string" && refusal.error.length > 0) message = refusal.error;
					} catch { /* Non-envelope failures keep their original text. */ }
				}
				throw new Error(message);
			}
			accepted = true;
			if (this.latestRequest === controller) this.invalidateCanonicalReads();
			onAccepted?.();
			settleDelivery();
			await res.text().catch(() => {});
			if (this.consumeAbort !== controller) return true;
			await this.resumeStream(true);
			return true;
		} catch (err) {
			this.pendingPreviewValue = null;
			settleDelivery();
			if (imageBearing && !accepted) this.retireImagePreview(controller);
			const failedOpening = input.type === "text" && onAccepted !== undefined && !accepted;
			if (failedOpening) {
				const ids = new Set(optimistic.map((m) => m.id));
				this.mutate(() => { this.tail = this.tail.filter((m) => !ids.has(m.id)); });
			}
			const detachedOpening = failedOpening && this.consumeAbort === null && this.latestRequest === controller;
			if ((this.consumeAbort !== controller || controller.signal.aborted) && !detachedOpening) return accepted;
			if (input.type === "answer") {
				const ids = new Set(optimistic.map((m) => m.id));
				this.mutate(() => {
					this.tail = this.tail.filter((m) => !ids.has(m.id));
					for (const id of ids) this.unconfirmedAnswers.delete(id);
				});
			}
			this.setError((err as Error).message);
			this.setStatus("error");
			if (imageBearing && !accepted && this.latestRequest === controller) {
				await this.readRecord({
					allowInFlight: true,
					isCurrent: () => this.latestRequest === controller && (this.consumeAbort === controller || detachedOpening),
				}).catch(() => {});
			}
			return accepted;
		}
	}

	async steer(
		text: string,
		images?: PluginSubmissionContent["images"],
		onAccepted?: () => void,
		onDeliverySettled?: () => void,
		onPreview?: () => void,
	): Promise<boolean> {
		let deliverySettled = false;
		const settleDelivery = () => {
			if (!deliverySettled) {
				deliverySettled = true;
				onDeliverySettled?.();
			}
		};
		const t = text.trim();
		if (!t && !images?.length) {
			settleDelivery();
			return false;
		}
		this.invalidateCanonicalReads();
		const id = `steer_${localId()}`;
		this.steerQueueValue = [...this.steerQueueValue, { id, text: t }];
		this.onChange?.();
		onPreview?.();
		const dropSteer = () => {
			this.steerQueueValue = this.steerQueueValue.filter((s) => s.id !== id);
			this.onChange?.();
		};
		try {
			const res = await this.fetch(`/api/chats/${this.chatId}/steer`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ input: { type: "steer", id, text: t, ...(images?.length ? { images } : {}) } }),
			});
			if (res.ok) {
				this.invalidateCanonicalReads();
				onAccepted?.();
				settleDelivery();
				await res.text().catch(() => {});
				return true;
			}
			if (res.status === 409) {
				dropSteer();
				return await this.send(
					{ type: "text", text: t, ...(images?.length ? { images: images.map((image) => ({ ...image })) } : {}) },
					onAccepted,
					undefined,
					settleDelivery,
				);
			}
			dropSteer();
			settleDelivery();
			this.setError((await res.text()) || `The steer failed (${res.status}).`);
		} catch (err) {
			dropSteer();
			settleDelivery();
			this.setError((err as Error).message);
		}
		return false;
	}

	submitAnswer(tool: string, toolCallId: string, output: QuestionAnswerData, questionKey?: string): Promise<void> {
		void tool;
		return this.send({ type: "answer", toolCallId, answer: output }, undefined, questionKey).then(() => undefined);
	}

	async dismissQuestion(toolCallId: string, answer: QuestionAnswerData, questionKey?: string): Promise<void> {
		if (!this.readyRef || pluginQuestionCallsOf(this.base).some((call) => call.status === "answerable" || call.status === "unreadable")) return;
		const subject = pendingQuestionOf(this.nativeHistory());
		if (questionKey !== undefined && (subject?.key !== questionKey || subject.toolCallId !== toolCallId)) return;
		const tool = pendingCallTool(this.nativeHistory(), toolCallId) ?? "quiz";
		this.invalidateCanonicalReads();
		this.mutate(() => {
			this.tail = [...this.tail, { ...newAnswerResult(toolCallId, tool, answer), id: localId() }];
		});
		try {
			const res = await this.fetch(`/api/chats/${this.chatId}/dismiss`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ input: { type: "dismiss", toolCallId, answer } }),
			});
			if (!res.ok) throw new Error(`The dismissal failed (${res.status}).`);
			this.invalidateCanonicalReads();
		} catch (err) {
			this.setError((err as Error).message);
		}
	}

	async dismissProblem(problemCallId: string): Promise<void> {
		if (!this.readyRef) return;
		this.invalidateCanonicalReads();
		this.mutate(() => {
			this.tail = [...this.tail, { ...newProblemDismissedMarker(problemCallId), id: localId() }];
		});
		try {
			const res = await this.fetch(`/api/chats/${this.chatId}/dismiss`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ input: { type: "dismiss-problem", problemCallId } }),
			});
			if (!res.ok) throw new Error(`The dismissal failed (${res.status}).`);
			this.invalidateCanonicalReads();
		} catch (err) {
			this.setError((err as Error).message);
		}
	}

	stop(): void {
		this.connectionGeneration++;
		this.retireImagePreview(this.imagePreview?.owner ?? null);
		this.releaseImagePost(this.imagePostOwner);
		this.invalidateCanonicalReads();
		this.consumeAbort?.abort();
		this.consumeAbort = null;
		this.evaluationOwner = null;
		this.pendingPreviewValue = null;
		this.streamingIds = new Set();
		this.streamingMessageId = null;
		this.executions = new Map();
		this.setStatus("ready");
	}

	questionDraft(questionKey: string): QuestionDraft | undefined {
		return this.questionDrafts.get(questionKey);
	}

	saveQuestionDraft(questionKey: string, draft: Partial<QuestionDraft>): void {
		this.questionDrafts.set(questionKey, { ...this.questionDrafts.get(questionKey), ...draft });
	}

	private forgetResolvedDrafts(record: readonly LhMessage[]): void {
		const pendingKey = pendingQuestionOf(record)?.key;
		for (const key of this.questionDrafts.keys()) {
			if (key !== pendingKey) this.questionDrafts.delete(key);
		}
		for (const [id, key] of this.unconfirmedAnswers) {
			if (key !== pendingKey) this.unconfirmedAnswers.delete(id);
		}
	}

	setMessages(
		record: LhMessage[],
		turnError?: string,
		availability?: PluginQuestionAvailability,
		problemAvailability?: PluginProblemAvailability,
		options?: { preserveWindowStart?: boolean; oldestSeq?: number },
	): void {
		this.invalidateCanonicalReads();
		const serverOldestSeq = Math.max(0, options?.oldestSeq ?? 0);
		const serverHasMore = Boolean(options?.preserveWindowStart) || serverOldestSeq > 0;
		this.replaceMessages(
			record,
			turnError,
			availability,
			problemAvailability,
			false,
			serverOldestSeq,
			serverHasMore,
		);
	}

	prependBaseMessages(older: LhMessage[]): void {
		if (older.length === 0) return;
		const existingIds = new Set(
			this.base.map((m) => (m as { id?: string }).id).filter((id): id is string => typeof id === "string"),
		);
		const fresh = copyImmutableData(
			older.filter((m) => {
				const id = (m as { id?: string }).id;
				return typeof id !== "string" || !existingIds.has(id);
			}),
		);
		if (fresh.length === 0) return;
		this.mutate(() => {
			this.base = [...fresh, ...this.base];
		});
	}

	private replaceMessages(
		record: LhMessage[],
		turnError?: string,
		availability?: PluginQuestionAvailability,
		problemAvailability?: PluginProblemAvailability,
		preserveWindowStart = false,
		serverOldestSeq = 0,
		serverHasMore = false,
		serverTotalMessages?: number,
	): void {
		if (this.imagePostOwner) return;
		let sliceOffset = 0;
		if (preserveWindowStart) {
			const sliced = sliceMessagesToCurrentWindow(this.base, record, true);
			record = copyImmutableData(sliced.messages);
			sliceOffset = sliced.sliceOffset;
		} else {
			record = copyImmutableData(record);
		}
		const effectiveOldestSeq = serverOldestSeq + sliceOffset;
		const effectiveHasMore = effectiveOldestSeq > 0 || serverHasMore;
		this.windowOldestSeq = effectiveOldestSeq;
		this.preserveWindowStart = effectiveHasMore;
		this.mutate(() => {
			this.base = record;
			this.pluginQuestionAvailability = availability;
			this.pluginProblemAvailability = problemAvailability;
			const problemId = activeProblemOf(record)?.pluginProblem?.problemId;
			for (const key of this.pluginProblemDrafts.keys()) if (key !== problemId) this.pluginProblemDrafts.delete(key);
			if (turnError !== undefined) {
				this.errorValue = { message: turnError };
				this.automaticContinuationBlocked = true;
			}
			this.forgetResolvedDrafts(record);
			const pluginKeys = new Set(pluginQuestionCallsOf(record).map((call) => pluginQuestionOccurrenceKey(call.occurrence)));
			for (const key of this.pluginQuestionDrafts.keys()) if (!pluginKeys.has(key)) this.pluginQuestionDrafts.delete(key);
			this.incompleteUsageIds.clear();
			this.tail = [];
			this.imagePreview = null;
			this.pendingPreviewValue = null;
			this.streamingMessageId = null;
		});
		this.onWindowMetadata?.({
			oldestSeq: effectiveOldestSeq,
			hasMore: effectiveHasMore,
			...(serverTotalMessages !== undefined ? { totalMessages: serverTotalMessages } : {}),
		});
	}

	adoptRecord(record: LhMessage[]): void {
		this.invalidateCanonicalReads();
		this.appendMessages(record);
	}

	private appendMessages(
		record: LhMessage[],
		availability?: PluginQuestionAvailability,
		updateAvailability = false,
		problemAvailability?: PluginProblemAvailability,
		serverOldestSeq = 0,
		serverHasMore = false,
		serverTotalMessages?: number,
	): "full" | "prefix" | undefined {
		if (this.imagePostOwner) return undefined;
		const plan = computeAppendPlan({
			base: this.base,
			tail: this.tail,
			statusValue: this.statusValue,
			record,
			updateAvailability,
			pendingPreviewValue: this.pendingPreviewValue,
		});
		if (!plan) return undefined;
		const effectiveOldestSeq = serverOldestSeq + plan.sliceOffset;
		const effectiveHasMore = effectiveOldestSeq > 0 || serverHasMore;
		this.windowOldestSeq = effectiveOldestSeq;
		this.mutate(() => {
			this.base = plan.nextBase;
			if (plan.shouldUpdateAvailability) {
				this.pluginQuestionAvailability = availability;
				this.pluginProblemAvailability = problemAvailability;
			}
			this.forgetResolvedDrafts(plan.nextBase);
			if (plan.clearPendingPreview) this.pendingPreviewValue = null;
			this.tail = plan.nextTail;
		});
		if (effectiveOldestSeq > 0 || serverTotalMessages !== undefined) {
			this.onWindowMetadata?.({
				oldestSeq: effectiveOldestSeq,
				hasMore: effectiveHasMore,
				...(serverTotalMessages !== undefined ? { totalMessages: serverTotalMessages } : {}),
			});
		}
		return plan.kind;
	}

	async continueIfOwed(record: readonly LhMessage[]): Promise<void> {
		if (this.readyRef && !this.automaticContinuationBlocked && this.getState().error === null && needsContinuation(record)) {
			await this.send({ type: "continue" });
		}
	}

	static needsContinuation = needsContinuation;

	clearError(): void {
		this.setError(null);
	}
}
