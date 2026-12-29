import { isDeepStrictEqual } from "node:util";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	ImageContent,
	Message,
	Model,
	StopReason,
	TextContent,
	ToolCall,
	ToolResultMessage,
} from "@earendil-works/pi-ai";
import type { AntigravityPermissionMode } from "../../core/contracts/antigravity.ts";
import { emit } from "../../core/events.ts";
import { SEND_TO_USER_TOOL, type LhMessage } from "../../core/native-messages.ts";
import { detectInlineProviderErrorNotice } from "../../core/provider-errors.ts";
import { offerWorkerContinuation } from "../worker-request-admission.ts";
import type { AcpSessionListener, AcpUsageUpdate, AgyUsage } from "./acp-connection.ts";
import { createAcpToolActivityTracker, extractAcpToolActivity } from "./acp-tool-activity.ts";
import { AntigravityError } from "./constants.ts";
import type { AcpMcpServerDescriptor, AcpToolBridge, PendingAcpToolCall } from "./mcp-bridge.ts";
import {
	cancelPendingAcpPermissionsForChat,
	isAcpToolAllowedForChat,
	requestAcpPermissionApproval,
} from "./permission-broker.ts";
import {
	evaluateAcpPermission,
	formatAcpPermissionPreview,
	SAFE_READ_NATIVE_TOOLS,
	type AcpPermissionRequest,
	type AcpPermissionResponse,
} from "./permissions.ts";
import { conversationForReuse, toPromptBlocks, type AcpPromptBlock } from "./transcript.ts";

export const ANTIGRAVITY_IDLE_TIMEOUT_MS = 20 * 60_000;
export const ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS = 5 * 60_000;
export const MAX_WARM_ACP_MAIN_SESSIONS = 4;
export const MAX_WARM_ACP_SIDE_SESSIONS = 2;
export const MAX_WARM_ACP_SUBAGENT_SESSIONS = 4;
export const MAX_WARM_ACP_SESSIONS = MAX_WARM_ACP_MAIN_SESSIONS + MAX_WARM_ACP_SIDE_SESSIONS;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH_FLUSH_DELAY_MS = 20;
const PATH_1B_NEXT_TURN_SEPARATOR = "\n\n---\n[Next turn — incoming session updates & learner input]\n";

export interface AcpClient {
	newSession(opts: {
		cwd?: string;
		systemPrompt?: string;
		mcpServers?: AcpMcpServerDescriptor[];
		listener: AcpSessionListener;
	}): Promise<{ sessionId: string }>;
	updateListener(sessionId: string, patch: Partial<AcpSessionListener>): void;
	setConfig(sessionId: string, modelId?: string, thoughtLevel?: string): Promise<void>;
	prompt(sessionId: string, blocks: AcpPromptBlock[]): Promise<{ stopReason: string; usage?: AgyUsage }>;
	cancel(sessionId: string): void;
	closeSession(sessionId: string): Promise<void>;
	getRecentStderr?(): string;
	stop?(): Promise<void>;
}

type AcpAssistantOutput = AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan" | "cliContextWindow">;

function createOutput(model: Model<Api>): AcpAssistantOutput {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

export class AntigravityTurn {
	readonly #output: AcpAssistantOutput;
	#textIdx: number | null = null;
	#thinkingIdx: number | null = null;
	#started = false;
	finished = false;

	constructor(
		private readonly stream: AssistantMessageEventStream,
		model: Model<Api>,
	) {
		this.#output = createOutput(model);
	}

	private ensureStarted(): void {
		if (this.#started) return;
		this.#started = true;
		this.stream.push({ type: "start", partial: this.#output });
	}

	private closeText(): void {
		if (this.#textIdx === null) return;
		const contentIndex = this.#textIdx;
		this.#textIdx = null;
		const block = this.#output.content[contentIndex] as { type: "text"; text: string };
		this.stream.push({ type: "text_end", contentIndex, content: block.text, partial: this.#output });
	}

	private closeThinking(): void {
		if (this.#thinkingIdx === null) return;
		const contentIndex = this.#thinkingIdx;
		this.#thinkingIdx = null;
		const block = this.#output.content[contentIndex] as { type: "thinking"; thinking: string };
		this.stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: this.#output });
	}

	pushDelta(delta: string, isThought: boolean): void {
		if (this.finished || !delta) return;
		this.ensureStarted();
		if (isThought) {
			this.closeText();
			if (this.#thinkingIdx === null) {
				this.#output.content.push({ type: "thinking", thinking: "" });
				this.#thinkingIdx = this.#output.content.length - 1;
				this.stream.push({ type: "thinking_start", contentIndex: this.#thinkingIdx, partial: this.#output });
			}
			const block = this.#output.content[this.#thinkingIdx] as { type: "thinking"; thinking: string };
			block.thinking += delta;
			this.stream.push({ type: "thinking_delta", contentIndex: this.#thinkingIdx, delta, partial: this.#output });
		} else {
			this.closeThinking();
			if (this.#textIdx === null) {
				this.#output.content.push({ type: "text", text: "" });
				this.#textIdx = this.#output.content.length - 1;
				this.stream.push({ type: "text_start", contentIndex: this.#textIdx, partial: this.#output });
			}
			const block = this.#output.content[this.#textIdx] as { type: "text"; text: string };
			block.text += delta;
			this.stream.push({ type: "text_delta", contentIndex: this.#textIdx, delta, partial: this.#output });
		}
	}

	admit(calls: PendingAcpToolCall[]): void {
		if (this.finished || calls.length === 0) return;
		this.ensureStarted();
		this.closeText();
		this.closeThinking();
		for (const call of calls) {
			const toolCall: ToolCall = {
				type: "toolCall",
				id: call.id,
				name: call.name,
				arguments: call.arguments,
			};
			const contentIndex = this.#output.content.length;
			this.#output.content.push(toolCall);
			this.stream.push({ type: "toolcall_start", contentIndex, partial: this.#output });
			this.stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: this.#output });
		}
		this.#output.stopReason = "toolUse";
		this.finished = true;
		this.stream.push({ type: "done", reason: "toolUse", message: this.#output });
		this.stream.end();
	}

	applyUsage(usage?: AgyUsage): void {
		if (!usage) return;
		this.#output.usage.input = usage.inputTokens;
		this.#output.usage.output = usage.outputTokens + usage.thoughtTokens;
		this.#output.usage.cacheRead = usage.cachedReadTokens;
		this.#output.usage.cacheWrite = usage.cachedWriteTokens;
		if (usage.thoughtTokens > 0) {
			this.#output.usage.reasoning = usage.thoughtTokens;
		}
		this.#output.usage.totalTokens = usage.totalTokens || (
			this.#output.usage.input +
			this.#output.usage.output +
			this.#output.usage.cacheRead +
			this.#output.usage.cacheWrite
		);
	}

	setAcpContextMeta(meta: { contextTokens?: number; stepSpan?: number; contextWindow?: number }): void {
		if (typeof meta.contextTokens === "number" && Number.isFinite(meta.contextTokens) && meta.contextTokens > 0) {
			this.#output.acpContextTokens = Math.round(meta.contextTokens);
		}
		if (typeof meta.stepSpan === "number" && Number.isFinite(meta.stepSpan) && meta.stepSpan >= 0) {
			this.#output.acpUsageStepSpan = Math.trunc(meta.stepSpan);
		}
		if (typeof meta.contextWindow === "number" && Number.isFinite(meta.contextWindow) && meta.contextWindow > 0) {
			this.#output.cliContextWindow = Math.round(meta.contextWindow);
		}
	}

	hasVisibleContent(): boolean {
		return this.#output.content.some(
			(block) => (block.type === "text" && block.text.trim().length > 0) || block.type === "toolCall",
		);
	}

	hasToolCalls(): boolean {
		return this.#output.content.some((block) => block.type === "toolCall");
	}

	visibleText(): string {
		let out = "";
		for (const block of this.#output.content) {
			if (block.type === "text") out += block.text;
		}
		return out;
	}

	clearContent(): void {
		this.closeText();
		this.closeThinking();
		this.#output.content = [];
	}

	finish(stopReason: string): void {
		if (this.finished) return;
		this.ensureStarted();
		this.closeText();
		this.closeThinking();
		const mapped: Extract<StopReason, "stop" | "length"> = stopReason === "max_tokens" ? "length" : "stop";
		this.#output.stopReason = mapped;
		this.finished = true;
		this.stream.push({ type: "done", reason: mapped, message: this.#output });
		this.stream.end();
	}

	fail(message: string, reason: "aborted" | "error"): void {
		if (this.finished) return;
		this.ensureStarted();
		this.closeText();
		this.closeThinking();
		this.#output.stopReason = reason;
		this.#output.errorMessage = message;
		this.finished = true;
		this.stream.push({ type: "error", reason, error: this.#output });
		this.stream.end();
	}

	getMessage(): AssistantMessage {
		return this.#output;
	}
}

export class LiveAcpSession {
	acpSessionId: string | undefined;
	promptInFlight = false;
	toolCallIds: string[] = [];
	readonly allowedNativeTools = new Set<string>();
	#admitted: PendingAcpToolCall[] = [];
	#admittedIds = new Set<string>();
	#activityTracker = createAcpToolActivityTracker();
	#flushTimer: NodeJS.Timeout | undefined;
	#idleTimer: NodeJS.Timeout | undefined;
	#signal: AbortSignal | undefined;
	#workerOwner: AbortSignal | undefined;
	#pendingError: string | undefined;
	#lastDeniedTool: string | undefined;
	#deliveredSendToUser = false;
	#transportClosed = false;
	#promptRpcSteps = 0;
	#latestAcpContextUsed: number | undefined;
	#latestAcpContextSize: number | undefined;
	closed = false;

	constructor(
		private readonly client: AcpClient,
		private readonly ownsClient: boolean,
		private readonly bridge: AcpToolBridge,
		public turn: AntigravityTurn,
		public readonly owner: symbol,
		public readonly chatSessionId: string | undefined,
		public readonly configuration: unknown,
		public conversation: unknown[],
		private readonly registry: Set<LiveAcpSession>,
		private readonly idleTimeoutMs: number,
		private readonly getPermissionMode: () => AntigravityPermissionMode,
	) {}

	private clearIdleTimer(): void {
		clearTimeout(this.#idleTimer);
		this.#idleTimer = undefined;
	}

	private armIdleTimer(): void {
		this.clearIdleTimer();
		const timer = setTimeout(() => {
			this.cancelAndKill();
		}, this.idleTimeoutMs);
		timer.unref?.();
		this.#idleTimer = timer;
	}

	private sessionBucket(): "main" | "side" | "subagent" {
		const id = this.chatSessionId;
		if (!id) return "main";
		if (id.startsWith("side:")) return "side";
		if (id.startsWith("subagent:") || UUID_RE.test(id)) return "subagent";
		return "main";
	}

	private isSideSession(): boolean {
		return this.sessionBucket() === "side";
	}

	private parkInRegistry(): void {
		this.registry.delete(this);
		const bucket = this.sessionBucket();
		const bucketCap =
			bucket === "side"
				? MAX_WARM_ACP_SIDE_SESSIONS
				: bucket === "subagent"
					? MAX_WARM_ACP_SUBAGENT_SESSIONS
					: MAX_WARM_ACP_MAIN_SESSIONS;
		const bucketCount = () => {
			let n = 0;
			for (const entry of this.registry) {
				if (entry.sessionBucket() === bucket) n++;
			}
			return n;
		};
		for (const existing of [...this.registry]) {
			if (bucketCount() < bucketCap) break;
			if (existing.sessionBucket() !== bucket) continue;
			if (!existing.promptInFlight && existing !== this) {
				existing.cancelAndKill();
			}
		}
		// Hard cap per bucket: even if every parked slot is waiting on a learner question,
		// evict the oldest parked session in the SAME bucket (side:* and ephemeral subagents
		// never evict main Lesson/Architect/Practice sessions).
		// Never evict a session with an active unfinished streaming turn.
		for (const existing of [...this.registry]) {
			if (bucketCount() < bucketCap) break;
			if (existing.sessionBucket() !== bucket) continue;
			if (existing === this || (existing.promptInFlight && !existing.turn.finished)) continue;
			existing.cancelAndKill();
		}
		this.registry.add(this);
	}

	private formatStderrNote(context: string): string {
		const stderrTail = this.client.getRecentStderr?.();
		if (!stderrTail) return "";
		console.error(`[antigravity] ${context}:`, stderrTail);
		// Only surface raw stderr to the caller when this session owns an isolated
		// AcpConnection; never leak a shared singleton process's stderr across chats.
		return this.ownsClient ? stderrTail : "";
	}

	async handlePermissionRequest(req: AcpPermissionRequest): Promise<AcpPermissionResponse> {
		const mode = this.getPermissionMode();
		const decision = evaluateAcpPermission(req, this.bridge.toolNames, {
			mode,
			sessionAllowed: this.allowedNativeTools,
		});
		if (decision.action === "allow") {
			return decision.response;
		}
		if (
			this.chatSessionId
			&& isAcpToolAllowedForChat(this.chatSessionId, decision.rawToolName, decision.toolName)
		) {
			return { outcome: { outcome: "selected", optionId: decision.allowOptionId } };
		}
		if (!this.chatSessionId || this.isSideSession()) {
			if (this.promptInFlight) this.#lastDeniedTool = decision.toolName;
			return { outcome: { outcome: "selected", optionId: decision.denyOptionId } };
		}
		const rawArgs = req.toolCall?.rawInput ?? req.toolCall?.args;
		const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : undefined;
		const kind = typeof req.toolCall?.kind === "string" && req.toolCall.kind.trim()
			? req.toolCall.kind.trim()
			: undefined;
		const choice = await requestAcpPermissionApproval({
			chatId: this.chatSessionId,
			toolName: decision.toolName,
			rawToolName: decision.rawToolName,
			title: typeof req.toolCall?.title === "string" ? req.toolCall.title : undefined,
			argsPreview: formatAcpPermissionPreview(req),
			kind,
			args,
			safeRead: SAFE_READ_NATIVE_TOOLS.has(decision.toolName),
			signal: this.#signal,
		});
		if (choice === "allow_session") {
			if (decision.toolName) this.allowedNativeTools.add(decision.toolName);
			if (decision.rawToolName) this.allowedNativeTools.add(decision.rawToolName);
			return { outcome: { outcome: "selected", optionId: decision.allowOptionId } };
		}
		if (choice === "allow_once") {
			return { outcome: { outcome: "selected", optionId: decision.allowOptionId } };
		}
		if (this.promptInFlight) this.#lastDeniedTool = decision.toolName;
		return { outcome: { outcome: "selected", optionId: decision.denyOptionId } };
	}

	handleDelta(delta: string, isThought: boolean): void {
		if (this.closed) return;
		// If upstream agy acp moves on and emits new reasoning/prose while we are
		// parked waiting for a learner's answer, its held MCP call already timed out
		// or failed. Cancel and retire immediately so the learner's submission replays
		// cleanly instead of flushing a stale follow-up call (like probe_done).
		if (this.turn.finished && this.#admitted.length > 0) {
			this.cancelAndKill();
			return;
		}
		this.turn.pushDelta(delta, isThought);
	}

	handleToolCallCancel(call: PendingAcpToolCall): void {
		if (this.closed) return;
		if (this.#admitted.includes(call)) {
			this.cancelAndKill();
		}
	}

	handleBridgeError(err: Error): void {
		if (this.closed || this.#transportClosed) return;
		if (!this.turn.finished) {
			this.turn.fail(err.message, "error");
			this.cancelAndKill();
			return;
		}
		// A protocol/security violation (such as an undeclared tool call) that arrives
		// while parked is preserved for continuation instead of silently hidden by replay.
		if (this.chatSessionId && this.toolCallIds.length > 0) {
			this.#pendingError = err.message;
			if (this.acpSessionId && this.promptInFlight) {
				this.client.cancel(this.acpSessionId);
			}
			void this.retireTransport();
			this.parkInRegistry();
			this.armIdleTimer();
			return;
		}
		this.cancelAndKill();
	}

	handleToolCallUpdate(update: unknown): void {
		if (!this.chatSessionId || this.closed) return;
		const event = extractAcpToolActivity(this.chatSessionId, update, this.bridge.toolNames, this.#activityTracker);
		if (event) emit("turn-activity", event);
	}

	handleUsageUpdate(update: AcpUsageUpdate): void {
		if (this.closed) return;
		if (typeof update.usedTokens === "number" && Number.isFinite(update.usedTokens) && update.usedTokens > 0) {
			this.#latestAcpContextUsed = Math.round(update.usedTokens);
		}
		if (typeof update.contextSizeTokens === "number" && Number.isFinite(update.contextSizeTokens) && update.contextSizeTokens > 0) {
			this.#latestAcpContextSize = Math.round(update.contextSizeTokens);
		}
	}

	buildListener(): AcpSessionListener {
		return {
			bridgedToolNames: this.bridge.toolNames,
			onDelta: (delta, isThought) => this.handleDelta(delta, isThought),
			onToolCall: (update) => this.handleToolCallUpdate(update),
			onUsageUpdate: (update) => this.handleUsageUpdate(update),
			onPermissionRequest: (req) => this.handlePermissionRequest(req),
			onPermissionDeny: (toolName) => {
				if (this.promptInFlight && toolName) this.#lastDeniedTool = toolName;
			},
			onExit: (reason) => {
				if (!this.closed) {
					this.turn.fail(reason, "error");
					void this.kill();
				}
			},
		};
	}

	readonly onAbort = (): void => {
		cancelPendingAcpPermissionsForChat(this.chatSessionId);
		this.turn.fail(AntigravityError.Aborted, "aborted");
		this.cancelAndKill();
	};

	setSignal(signal: AbortSignal | undefined): void {
		this.#signal?.removeEventListener("abort", this.onAbort);
		this.#signal = signal;
		signal?.addEventListener("abort", this.onAbort, { once: true });
		if (signal?.aborted) this.onAbort();
	}

	scheduleFlush(): void {
		if (this.closed || this.turn.finished) return;
		clearTimeout(this.#flushTimer);
		this.#flushTimer = setTimeout(() => {
			this.#flushTimer = undefined;
			this.flushAdmissions();
		}, BATCH_FLUSH_DELAY_MS);
		this.#flushTimer.unref?.();
	}

	flushAdmissions(): void {
		if (this.closed || this.turn.finished) return;
		const nextCalls = this.bridge.getPendingToolCalls().filter((call) => !this.#admittedIds.has(call.id));
		if (nextCalls.length === 0) return;

		for (const call of nextCalls) this.#admittedIds.add(call.id);
		this.#admitted = nextCalls;
		this.toolCallIds = nextCalls.map((call) => call.id);
		if (this.#latestAcpContextUsed !== undefined && this.#latestAcpContextUsed > 0) {
			this.turn.setAcpContextMeta({
				contextTokens: this.#latestAcpContextUsed,
				stepSpan: 0,
				...(this.#latestAcpContextSize !== undefined ? { contextWindow: this.#latestAcpContextSize } : {}),
			});
		}
		this.turn.admit(nextCalls);
		this.conversation.push(...structuredClone(conversationForReuse([this.turn.getMessage()])));
		if (this.chatSessionId) {
			this.parkInRegistry();
			this.armIdleTimer();
			const parkedTurn = this.turn;
			const request = this.#signal;
			offerWorkerContinuation(request, {
				message: parkedTurn.getMessage(),
				handoff: (owner) => {
					if (this.turn !== parkedTurn || this.#signal !== request || (!this.#pendingError && this.closed)) return;
					this.#workerOwner = owner;
					this.setSignal(owner);
					return () => {
						if (this.turn === parkedTurn && this.#workerOwner === owner) {
							this.cancelAndKill();
						}
					};
				},
			});
		} else {
			this.cancelAndKill();
		}
	}

	runPrompt(blocks: AcpPromptBlock[]): void {
		const sessionId = this.acpSessionId;
		if (!sessionId || this.closed) return;
		this.clearIdleTimer();
		this.#lastDeniedTool = undefined;
		this.#deliveredSendToUser = false;
		this.#activityTracker = createAcpToolActivityTracker();
		this.#promptRpcSteps = 1;
		this.#latestAcpContextUsed = undefined;
		this.promptInFlight = true;

		this.client.prompt(sessionId, blocks).then(
			(res) => {
				this.promptInFlight = false;
				const stepsInRpc = Math.max(1, this.#promptRpcSteps);
				this.#promptRpcSteps = 0;
				if (this.closed) {
					if (res.usage && process.env.NODE_ENV !== "test") {
						console.debug?.(
							`[antigravity] late usage on cancelled session (${this.chatSessionId ?? "ephemeral"}): in=${res.usage.inputTokens} cr=${res.usage.cachedReadTokens} out=${res.usage.outputTokens} steps=${stepsInRpc}`,
						);
					}
					return;
				}
				clearTimeout(this.#flushTimer);
				this.#flushTimer = undefined;
				this.flushAdmissions();
				if (!this.turn.finished) {
					this.turn.applyUsage(res.usage);
					const promptSum =
						(res.usage?.inputTokens ?? 0) +
						(res.usage?.cachedReadTokens ?? 0) +
						(res.usage?.cachedWriteTokens ?? 0);
					const outTokens = (res.usage?.outputTokens ?? 0) + (res.usage?.thoughtTokens ?? 0);
					const normalizedContextTokens =
						this.#latestAcpContextUsed !== undefined && this.#latestAcpContextUsed > 0
							? this.#latestAcpContextUsed
							: stepsInRpc > 1 && promptSum > 0
								? Math.round(promptSum / stepsInRpc) + outTokens
								: undefined;
					this.turn.setAcpContextMeta({
						...(normalizedContextTokens !== undefined ? { contextTokens: normalizedContextTokens } : {}),
						stepSpan: stepsInRpc,
						...(this.#latestAcpContextSize !== undefined ? { contextWindow: this.#latestAcpContextSize } : {}),
					});
					if (!this.turn.hasVisibleContent() && !this.#deliveredSendToUser) {
						const stderrTail = this.formatStderrNote(`turn ended without output (${res.stopReason})`);
						const denied = this.#lastDeniedTool;
						const reason = denied
							? `Antigravity stopped without replying after requesting "${denied}", which was denied. Ask it to use Chalk & Sky's built-in file tools, paste the text directly, or allow the tool when prompted.`
							: `Antigravity ACP ended the turn without output (${res.stopReason})${stderrTail ? `: ${stderrTail}` : ""}.`;
						this.turn.fail(reason, "error");
						void this.kill();
						return;
					}
					if (!this.turn.hasToolCalls()) {
						const quotaNotice = detectInlineProviderErrorNotice(this.turn.visibleText());
						if (quotaNotice) {
							this.turn.clearContent();
							this.turn.fail(quotaNotice, "error");
							void this.kill();
							return;
						}
					}
					this.turn.finish(res.stopReason);
					this.conversation.push(...structuredClone(conversationForReuse([this.turn.getMessage()])));
					if (this.chatSessionId) {
						this.#workerOwner = undefined;
						this.setSignal(undefined);
						this.parkInRegistry();
						this.armIdleTimer();
					} else {
						void this.kill();
					}
				} else if (!this.#pendingError) {
					// Prompt finished without using unresolved parked tool calls; retire cleanly.
					void this.kill();
				}
			},
			(err: unknown) => {
				this.promptInFlight = false;
				if (this.closed) return;
				clearTimeout(this.#flushTimer);
				this.#flushTimer = undefined;
				if (this.turn.finished && this.chatSessionId && this.toolCallIds.length > 0) {
					// Transient background prompt timeout/disconnect while parked waiting on
					// the learner: retire silently so the next submission replays cleanly.
					if (!this.#pendingError) void this.kill();
					return;
				}
				const msg = err instanceof Error ? err.message : String(err);
				const stderrTail = this.formatStderrNote(`prompt failed: ${msg}`);
				const fullMsg = stderrTail && !msg.includes(stderrTail) ? `${msg} (${stderrTail})` : msg;
				this.turn.fail(this.#signal?.aborted ? AntigravityError.Aborted : fullMsg, this.#signal?.aborted ? "aborted" : "error");
				void this.kill();
			},
		);
	}

	consumeFailure(owner: symbol, turn: AntigravityTurn): boolean {
		if (owner !== this.owner || !this.#pendingError) return false;
		const message = this.#pendingError;
		this.#pendingError = undefined;
		turn.fail(message, "error");
		void this.kill();
		return true;
	}

	canContinueToolResults(
		owner: symbol,
		sessionId: string | undefined,
		configuration: unknown,
		conversation: unknown[],
		results: ToolResultMessage[],
	): boolean {
		return !this.closed
			&& !this.#transportClosed
			&& this.promptInFlight
			&& owner === this.owner
			&& !!sessionId
			&& sessionId === this.chatSessionId
			&& this.#admitted.length > 0
			&& this.#admitted.every((call) => this.bridge.hasPendingToolCall(call))
			&& isDeepStrictEqual(configuration, this.configuration)
			&& isDeepStrictEqual(conversation.slice(0, this.conversation.length), this.conversation)
			&& conversation.length === this.conversation.length + this.#admitted.length
			&& results.length === this.#admitted.length
			&& new Set(results.map((r) => r.toolCallId)).size === results.length
			&& this.#admitted.every((call) => results.some((r) => r.toolCallId === call.id && r.toolName === call.name));
	}

	continueToolResults(turn: AntigravityTurn, messages: Message[], results: ToolResultMessage[], signal: AbortSignal | undefined): void {
		this.clearIdleTimer();
		if (this.promptInFlight) {
			this.#promptRpcSteps += 1;
		}
		const admitted = this.#admitted;
		this.#admitted = [];
		this.toolCallIds = [];
		if (results.some((r) => r.toolName === SEND_TO_USER_TOOL && !r.isError)) {
			this.#deliveredSendToUser = true;
		}
		this.conversation = structuredClone(conversationForReuse(messages));
		this.turn = turn;
		this.#workerOwner = undefined;
		if (this.acpSessionId) {
			this.client.updateListener(this.acpSessionId, this.buildListener());
		}
		this.setSignal(signal);
		if (this.closed) return;
		for (const call of admitted) {
			const result = results.find((r) => r.toolCallId === call.id)!;
			if (!this.bridge.resolveToolCall(call, result)) {
				this.turn.fail("Antigravity MCP tool call expired before the result could be delivered.", "error");
				this.cancelAndKill();
				return;
			}
		}
		this.scheduleFlush();
	}

	canContinueToolResultsWithTrailingUsers(
		owner: symbol,
		sessionId: string | undefined,
		configuration: unknown,
		conversation: unknown[],
		results: ToolResultMessage[],
		deltaUsers: Message[],
	): boolean {
		return !this.closed
			&& !this.#transportClosed
			&& this.promptInFlight
			&& owner === this.owner
			&& !!sessionId
			&& sessionId === this.chatSessionId
			&& this.#admitted.length > 0
			&& this.#admitted.every((call) => this.bridge.hasPendingToolCall(call))
			&& isDeepStrictEqual(configuration, this.configuration)
			&& isDeepStrictEqual(conversation.slice(0, this.conversation.length), this.conversation)
			&& conversation.length === this.conversation.length + results.length + deltaUsers.length
			&& results.length === this.#admitted.length
			&& new Set(results.map((r) => r.toolCallId)).size === results.length
			&& this.#admitted.every((call) => results.some((r) => r.toolCallId === call.id && r.toolName === call.name))
			&& deltaUsers.length > 0
			&& deltaUsers.every((m) => m.role === "user");
	}

	continueToolResultsWithTrailingUsers(
		turn: AntigravityTurn,
		messages: Message[],
		results: ToolResultMessage[],
		deltaUsers: Message[],
		signal: AbortSignal | undefined,
		allowImages = true,
	): void {
		this.clearIdleTimer();
		if (this.promptInFlight) {
			this.#promptRpcSteps += 1;
		}
		this.#lastDeniedTool = undefined;
		this.#deliveredSendToUser = false;
		const admitted = this.#admitted;
		this.#admitted = [];
		this.toolCallIds = [];
		this.conversation = structuredClone(conversationForReuse(messages));
		this.turn = turn;
		this.#workerOwner = undefined;
		if (this.acpSessionId) {
			this.client.updateListener(this.acpSessionId, this.buildListener());
		}
		this.setSignal(signal);
		if (this.closed) return;

		const userBlocks: Array<TextContent | ImageContent> = toPromptBlocks(deltaUsers, { allowImages }).map((block) =>
			block.type === "text"
				? { type: "text", text: block.text }
				: { type: "image", data: block.data, mimeType: block.mimeType },
		);

		for (let i = 0; i < admitted.length; i += 1) {
			const call = admitted[i]!;
			const result = results.find((r) => r.toolCallId === call.id)!;
			const resolvedResult: ToolResultMessage =
				i === admitted.length - 1
					? {
						...result,
						content: [
							...result.content,
							{ type: "text", text: PATH_1B_NEXT_TURN_SEPARATOR },
							...userBlocks,
						],
					}
					: result;
			if (!this.bridge.resolveToolCall(call, resolvedResult)) {
				this.turn.fail("Antigravity MCP tool call expired before the result could be delivered.", "error");
				this.cancelAndKill();
				return;
			}
		}
		this.scheduleFlush();
	}

	canContinueUserTurn(
		owner: symbol,
		sessionId: string | undefined,
		configuration: unknown,
		conversation: unknown[],
		messages: Message[],
	): Message[] | null {
		if (
			this.closed
			|| this.#transportClosed
			|| this.promptInFlight
			|| !this.turn.finished
			|| !this.acpSessionId
			|| owner !== this.owner
			|| !sessionId
			|| sessionId !== this.chatSessionId
			|| this.#admitted.length > 0
		) {
			return null;
		}
		if (!isDeepStrictEqual(configuration, this.configuration)) return null;
		if (conversation.length <= this.conversation.length) return null;
		if (!isDeepStrictEqual(conversation.slice(0, this.conversation.length), this.conversation)) return null;

		const nonSystem = messages.filter((m) => m.role !== "system");
		const delta = nonSystem.slice(this.conversation.length);
		if (delta.length === 0 || !delta.every((m) => m.role === "user")) return null;
		return delta;
	}

	continueUserTurn(
		turn: AntigravityTurn,
		messages: Message[],
		deltaUsers: Message[],
		signal: AbortSignal | undefined,
		allowImages = true,
	): void {
		this.clearIdleTimer();
		this.turn = turn;
		this.#workerOwner = undefined;
		this.conversation = structuredClone(conversationForReuse(messages));
		if (this.acpSessionId) {
			this.client.updateListener(this.acpSessionId, this.buildListener());
		}
		this.setSignal(signal);
		if (this.closed) return;
		this.runPrompt(toPromptBlocks(deltaUsers, { allowImages }));
	}

	private async retireTransport(): Promise<void> {
		if (this.#transportClosed) return;
		this.#transportClosed = true;
		this.clearIdleTimer();
		clearTimeout(this.#flushTimer);
		this.#flushTimer = undefined;
		cancelPendingAcpPermissionsForChat(this.chatSessionId);
		const sid = this.acpSessionId;
		this.acpSessionId = undefined;
		await Promise.allSettled([
			this.bridge.close(),
			...(sid ? [this.client.closeSession(sid)] : []),
			...(this.ownsClient && this.client.stop ? [this.client.stop()] : []),
		]);
	}

	cancelAndKill(): void {
		if (this.acpSessionId && this.promptInFlight) {
			this.client.cancel(this.acpSessionId);
		}
		void this.kill();
	}

	async kill(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		this.#pendingError = undefined;
		this.#workerOwner = undefined;
		this.registry.delete(this);
		this.setSignal(undefined);
		await this.retireTransport();
	}
}
