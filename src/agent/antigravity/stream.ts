import { isDeepStrictEqual } from "node:util";
import {
	clampThinkingLevel,
	createAssistantMessageEventStream,
	type Api,
	type Message,
	type Model,
	type SimpleStreamOptions,
	type StreamFunction,
	type ThinkingLevel,
	type Tool,
	type ToolResultMessage,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { AntigravityPermissionMode } from "../../core/contracts/antigravity.ts";
import { emit } from "../../core/events.ts";
import { downscaleMessagesToImageBudget } from "../image-budget.ts";
import { AcpConnection } from "./acp-connection.ts";
import {
	ANTIGRAVITY_IDLE_TIMEOUT_MS,
	ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS,
	AntigravityTurn,
	LiveAcpSession,
	MAX_WARM_ACP_MAIN_SESSIONS,
	MAX_WARM_ACP_SESSIONS,
	MAX_WARM_ACP_SIDE_SESSIONS,
	MAX_WARM_ACP_SUBAGENT_SESSIONS,
	type AcpClient,
} from "./acp-session.ts";
import {
	createAcpToolActivityTracker,
	extractAcpToolActivity,
	type AcpToolActivityTracker,
} from "./acp-tool-activity.ts";
import { AntigravityError } from "./constants.ts";
import { createAntigravityToolBridge } from "./mcp-bridge.ts";
import { configuredAntigravityPermissionMode } from "./permissions.ts";
import {
	configurationForReuse,
	conversationForReuse,
	toAntigravityInput,
} from "./transcript.ts";

export {
	ANTIGRAVITY_IDLE_TIMEOUT_MS,
	ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS,
	MAX_WARM_ACP_MAIN_SESSIONS,
	MAX_WARM_ACP_SESSIONS,
	MAX_WARM_ACP_SIDE_SESSIONS,
	MAX_WARM_ACP_SUBAGENT_SESSIONS,
	createAcpToolActivityTracker,
	extractAcpToolActivity,
	type AcpClient,
	type AcpToolActivityTracker,
};

export interface AntigravityStreamDeps {
	getConnection?: () => AcpClient;
	createConnection?: () => AcpClient;
	createBridge?: typeof createAntigravityToolBridge;
	getPermissionMode?: () => AntigravityPermissionMode;
	idleTimeoutMs?: number;
}

export function toAcpThoughtLevel(model: Model<Api>, reasoning: ThinkingLevel | undefined): string | undefined {
	if (!model.reasoning || !reasoning) return undefined;
	const clamped = clampThinkingLevel(model, reasoning);
	if (clamped === "off") return undefined;
	if (clamped === "minimal" || clamped === "low") return "low";
	if (clamped === "medium") return "medium";
	if (clamped === "high") return "high";
	if (clamped === "xhigh" || clamped === "max") return "xhigh";
	return undefined;
}

export function appendAcpToolOrientation(basePrompt: string, tools: Tool[]): string {
	if (tools.length === 0) return basePrompt;
	const names = tools.map((t) => t.name).join(", ");
	const fileTools = ["read", "ls", "find", "grep", "pdf"].filter((name) => tools.some((t) => t.name === name));
	const hasMaterial = tools.some((t) => t.name === "read_material");
	const fileGuidance =
		fileTools.length > 0
			? ` To inspect learner files or PDFs, always use Chalk & Sky's bridged file tools (${fileTools.join(", ")})${hasMaterial ? " or read_material for attached materials" : ""} instead of shell commands or external native file tools.`
			: hasMaterial
				? " To inspect attached study materials, always use Chalk & Sky's bridged `read_material` tool instead of shell commands or external file tools."
				: "";
	const note = `\n\n[Chalk & Sky Tools]\nChalk & Sky exposes this room's active tools via the bridged "learnharness" MCP server (${names}). Always use these bridged MCP tools for session interactions instead of host-native tools or shell commands.${fileGuidance}`;
	return basePrompt ? `${basePrompt}${note}` : note.trim();
}

function tryWarmContinuation(
	registry: Set<LiveAcpSession>,
	turn: AntigravityTurn,
	owner: symbol,
	sessionId: string | undefined,
	configuration: unknown,
	messages: Message[],
	signal: AbortSignal | undefined,
	allowImages: boolean,
): boolean {
	if (!sessionId) return false;
	const conversation = conversationForReuse(messages);

	// 1. Check warm tool-result continuation first (Path 1 & Path 1B with trailing user turns)
	const assistantIndex = messages.findLastIndex((m) => m.role === "assistant");
	const assistant = assistantIndex >= 0 ? messages[assistantIndex] : undefined;
	if (assistant?.role === "assistant") {
		const trailing = messages.slice(assistantIndex + 1);
		let splitIndex = 0;
		while (splitIndex < trailing.length && trailing[splitIndex]?.role === "toolResult") {
			splitIndex += 1;
		}
		const results = trailing.slice(0, splitIndex) as ToolResultMessage[];
		const rest = trailing.slice(splitIndex);
		const deltaUsers = rest.every((m) => m.role === "user") ? rest : [];
		if (results.length > 0 && results.length + deltaUsers.length === trailing.length) {
			const callIds = assistant.content.flatMap((b) => (b.type === "toolCall" ? [b.id] : []));
			for (const session of [...registry]) {
				if (session.owner !== owner || session.chatSessionId !== sessionId) continue;
				if (session.toolCallIds.length === callIds.length && callIds.every((id) => session.toolCallIds.includes(id))) {
					if (isDeepStrictEqual(configuration, session.configuration) && session.consumeFailure(owner, turn)) {
						return true;
					}
					if (deltaUsers.length === 0) {
						if (session.canContinueToolResults(owner, sessionId, configuration, conversation, results)) {
							session.continueToolResults(turn, messages, results, signal);
							return true;
						}
					} else if (
						session.canContinueToolResultsWithTrailingUsers(
							owner,
							sessionId,
							configuration,
							conversation,
							results,
							deltaUsers,
						)
					) {
						session.continueToolResultsWithTrailingUsers(turn, messages, results, deltaUsers, signal, allowImages);
						return true;
					}
					session.cancelAndKill();
					return false;
				}
			}
		}
	}

	// 2. Check warm user-turn continuation after end_turn
	for (const session of [...registry]) {
		if (session.owner !== owner || session.chatSessionId !== sessionId) continue;
		const deltaUsers = session.canContinueUserTurn(owner, sessionId, configuration, conversation, messages);
		if (deltaUsers) {
			session.continueUserTurn(turn, messages, deltaUsers, signal, allowImages);
			return true;
		}
	}

	return false;
}

function retireOtherSessionsForChat(registry: Set<LiveAcpSession>, owner: symbol, chatSessionId: string | undefined): void {
	if (!chatSessionId) return;
	for (const session of [...registry]) {
		if (session.owner === owner && session.chatSessionId === chatSessionId) {
			session.cancelAndKill();
		}
	}
}

async function startFreshAcpTurn(
	client: AcpClient,
	ownsClient: boolean,
	createBridge: typeof createAntigravityToolBridge,
	getPermissionMode: () => AntigravityPermissionMode,
	registry: Set<LiveAcpSession>,
	idleTimeoutMs: number,
	turn: AntigravityTurn,
	model: Model<Api>,
	context: TranscriptContext,
	options: SimpleStreamOptions | undefined,
	owner: symbol,
	configuration: unknown,
): Promise<void> {
	if (options?.signal?.aborted) {
		if (ownsClient) await client.stop?.();
		turn.fail(AntigravityError.Aborted, "aborted");
		return;
	}

	retireOtherSessionsForChat(registry, owner, options?.sessionId);

	const allowImages = model.input.includes("image");
	const preparedMessages = await downscaleMessagesToImageBudget(context.messages, { allowImages });
	const input = toAntigravityInput(preparedMessages, { allowImages });
	let session: LiveAcpSession | undefined;
	const bridge = await createBridge(input.tools, {
		onCall: () => session?.scheduleFlush(),
		onError: (err) => session?.handleBridgeError(err),
		onCancel: (call) => session?.handleToolCallCancel(call),
		allowImages,
	});

	if (options?.signal?.aborted) {
		await bridge.close();
		if (ownsClient) await client.stop?.();
		turn.fail(AntigravityError.Aborted, "aborted");
		return;
	}

	const effectiveIdleTimeoutMs = options?.sessionId?.startsWith("side:")
		? Math.min(idleTimeoutMs, ANTIGRAVITY_SIDE_IDLE_TIMEOUT_MS)
		: idleTimeoutMs;

	session = new LiveAcpSession(
		client,
		ownsClient,
		bridge,
		turn,
		owner,
		options?.sessionId,
		configuration,
		structuredClone(conversationForReuse(context.messages)),
		registry,
		effectiveIdleTimeoutMs,
		getPermissionMode,
	);
	if (session.chatSessionId) registry.add(session);
	session.setSignal(options?.signal);

	const startupChatId = options?.sessionId;
	const startupActivityId = startupChatId ? `acp-startup-${Date.now()}` : undefined;
	let startupSettled = false;
	const settleStartup = (status: "done" | "error") => {
		if (!startupChatId || !startupActivityId || startupSettled) return;
		startupSettled = true;
		emit("turn-activity", {
			chatId: startupChatId,
			id: startupActivityId,
			kind: "startup",
			name: "acp_startup",
			status,
		});
	};
	if (startupChatId && startupActivityId) {
		emit("turn-activity", {
			chatId: startupChatId,
			id: startupActivityId,
			kind: "startup",
			name: "acp_startup",
			status: "running",
		});
	}

	try {
		const { sessionId } = await client.newSession({
			systemPrompt: appendAcpToolOrientation(input.systemPrompt, input.tools),
			mcpServers: [bridge.mcpServer],
			listener: session.buildListener(),
		});

		if (options?.signal?.aborted || session.closed) {
			settleStartup("error");
			await bridge.close();
			await client.closeSession(sessionId).catch(() => {});
			if (ownsClient) await client.stop?.();
			if (!turn.finished) turn.fail(AntigravityError.Aborted, "aborted");
			return;
		}

		session.acpSessionId = sessionId;
		const thoughtLevel = toAcpThoughtLevel(model, options?.reasoning);
		await client.setConfig(sessionId, model.id, thoughtLevel);
		settleStartup("done");

		if (options?.signal?.aborted || session.closed) {
			await session.kill();
			if (!turn.finished) turn.fail(AntigravityError.Aborted, "aborted");
			return;
		}

		session.runPrompt(input.promptBlocks);
	} catch (error) {
		settleStartup("error");
		await session.kill();
		const stderrTail = client.getRecentStderr?.();
		const baseMsg = error instanceof Error ? error.message : String(error);
		if (stderrTail) {
			console.error(`[antigravity] session startup failed (${baseMsg}):`, stderrTail);
		}
		const msg = ownsClient && stderrTail && !baseMsg.includes(stderrTail) ? `${baseMsg} (${stderrTail})` : baseMsg;
		turn.fail(options?.signal?.aborted ? AntigravityError.Aborted : msg, options?.signal?.aborted ? "aborted" : "error");
	}
}

const ANTIGRAVITY_SHARED_CONN_KEY = Symbol.for("lh.antigravity.shared-connection");
const ANTIGRAVITY_REGISTRY_KEY = Symbol.for("lh.antigravity.session-registry");
const ANTIGRAVITY_OWNER_KEY = Symbol.for("lh.antigravity.stream-owner");

export function getSharedAntigravityConnection(): AcpConnection {
	const g = globalThis as typeof globalThis & { [ANTIGRAVITY_SHARED_CONN_KEY]?: AcpConnection };
	return (g[ANTIGRAVITY_SHARED_CONN_KEY] ??= new AcpConnection());
}

function getSharedAntigravityRegistry(): Set<LiveAcpSession> {
	const g = globalThis as typeof globalThis & { [ANTIGRAVITY_REGISTRY_KEY]?: Set<LiveAcpSession> };
	return (g[ANTIGRAVITY_REGISTRY_KEY] ??= new Set<LiveAcpSession>());
}

export function createAntigravityStreamFunction(
	deps: AntigravityStreamDeps & { sharedRegistry?: boolean } = {},
): StreamFunction<Api, SimpleStreamOptions> {
	const owner = deps.sharedRegistry ? ANTIGRAVITY_OWNER_KEY : Symbol("antigravity acp stream owner");
	const registry = deps.sharedRegistry ? getSharedAntigravityRegistry() : new Set<LiveAcpSession>();
	const ownsClient = !deps.getConnection;
	const createClient = deps.getConnection ?? deps.createConnection ?? (() => new AcpConnection());
	const createBridge = deps.createBridge ?? createAntigravityToolBridge;
	const getPermissionMode = deps.getPermissionMode ?? configuredAntigravityPermissionMode;
	const idleTimeoutMs = deps.idleTimeoutMs ?? ANTIGRAVITY_IDLE_TIMEOUT_MS;

	return (model, context, options) => {
		const stream = createAssistantMessageEventStream();
		const turn = new AntigravityTurn(stream, model);
		const thoughtLevel = toAcpThoughtLevel(model, options?.reasoning);
		const configuration = configurationForReuse(model, context, thoughtLevel);

		if (
			tryWarmContinuation(
				registry,
				turn,
				owner,
				options?.sessionId,
				configuration,
				context.messages,
				options?.signal,
				model.input.includes("image"),
			)
		) {
			return stream;
		}

		const client = createClient();
		void startFreshAcpTurn(
			client,
			ownsClient,
			createBridge,
			getPermissionMode,
			registry,
			idleTimeoutMs,
			turn,
			model,
			context,
			options,
			owner,
			configuration,
		).catch((error: unknown) => {
			const msg = error instanceof Error ? error.message : String(error);
			turn.fail(options?.signal?.aborted ? AntigravityError.Aborted : msg, options?.signal?.aborted ? "aborted" : "error");
		});

		return stream;
	};
}

export const streamAntigravity = createAntigravityStreamFunction({
	getConnection: getSharedAntigravityConnection,
	sharedRegistry: true,
});

/** Retire any warm Antigravity ACP sessions associated with `sessionId` (used on subagent teardown). */
export function retireAntigravitySession(sessionId: string | undefined): void {
	if (!sessionId) return;
	const registry = getSharedAntigravityRegistry();
	for (const session of [...registry]) {
		if (session.chatSessionId === sessionId) {
			session.cancelAndKill();
		}
	}
}

/** Retire every warm Antigravity ACP session whose chatSessionId starts with `prefix` (e.g. `side:${chatId}:`). */
export function retireAntigravitySessionsByPrefix(prefix: string): void {
	if (!prefix) return;
	const registry = getSharedAntigravityRegistry();
	for (const session of [...registry]) {
		if (session.chatSessionId?.startsWith(prefix)) {
			session.cancelAndKill();
		}
	}
}
