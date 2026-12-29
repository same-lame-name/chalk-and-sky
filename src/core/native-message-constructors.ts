/**
 * Native message types, marker constructors, and learner-facing text extractors.
 */
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ImageContent, TextContent, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import type { PluginSubmissionImages } from "./plugin-submissions.ts";
import { CLAUDE_CODE_PROVIDER } from "./contracts/claude-code.ts";
import {
	CONCLUDE_ACK_TEXT,
	HANDOFF_TEXT,
	NEXT_PROBLEM_TEXT,
	THINKING_LABEL,
} from "./contracts/chat.ts";
import { compactAnswerForModel, type QuestionAnswerData } from "./question-core.ts";
import type { PluginQuestionOccurrence, PluginQuestionOccurrenceMap } from "./plugin-questions.ts";
import { randomId } from "./random-id.ts";

export const INTERRUPTED_TEXT =
	"The question was interrupted — the learner never answered; continue without holding a result for it.";

export const DISMISSED_ANSWER_JIT_NOTE =
	"Learner skipped via Esc — treat as untested/unverified, never scold; respond calmly.";

export const SEND_TO_USER_TOOL = "send_to_user";
export const PRACTICE_PROBLEM_TOOL = "problem";
export const PRACTICE_CONCLUDE_TOOL = "conclude";

export interface CurriculumSyncWatermark {
	readonly curriculumRevision: number;
	readonly unitFingerprint?: string;
	readonly problemBankFingerprint?: string;
	readonly sourcesFingerprint: string;
	readonly siblingProgressFingerprint?: string;
	/** Compact baseline snapshot kept inside watermark details (agent-invisible) so future diffs name EXACT changes. */
	readonly baseline?: {
		readonly unitStatus?: import("./contracts/curriculum.ts").UnitStatus;
		readonly objectiveIds?: readonly string[];
		readonly objectiveTextsById?: Readonly<Record<string, string>>;
		readonly problemIds?: readonly string[];
		readonly problemLabelsById?: Readonly<Record<string, string>>;
		readonly workedProblemIds?: readonly string[];
		readonly solvedProblemIds?: readonly string[];
		readonly attemptedProblemIds?: readonly string[];
		readonly sourceIds?: readonly string[];
		readonly compiledSourceIds?: readonly string[];
		readonly learnerNotesSha?: string;
		readonly skyNodeIds?: readonly string[];
		readonly unitStatusBySlug?: Readonly<Record<string, import("./contracts/curriculum.ts").UnitStatus>>;
		readonly unitNotesShaBySlug?: Readonly<Record<string, string>>;
	};
}

export type CurriculumDeltaArea =
	| "patch"
	| "objectives"
	| "problems"
	| "spine"
	| "sources"
	| "notes"
	| "sky"
	| "progress";

export interface CurriculumContextMarkerDetails {
	readonly curriculumId: string;
	readonly unitId?: string;
	readonly role: "architect" | "lesson" | "practice" | "skip_challenge";
	readonly revision: number;
	readonly watermark?: CurriculumSyncWatermark;
}

export interface CurriculumDeltaMarkerDetails {
	readonly curriculumId: string;
	readonly unitId?: string;
	readonly role: "architect" | "lesson" | "practice" | "skip_challenge";
	readonly fromRevision: number;
	readonly toRevision: number;
	readonly changedAreas: readonly CurriculumDeltaArea[];
	readonly watermark: CurriculumSyncWatermark;
}

export interface LhMarkerMessage {
	id: string;
	role: "custom";
	customType:
		| "graph-context"
		| "curriculum-context"
		| "curriculum-delta"
		| "probe-handoff"
		| "subagent-steer"
		| "subagent-abort"
		| "plan-block"
		| "practice-thinking"
		| "plugin-problem-submission"
		| "practice-next"
		| "problem-dismissed"
		| "compaction"
		| "side-question"
		| "side-question-told";
	content: string;
	display: boolean;
	details: unknown;
	timestamp: number;
}

declare module "@earendil-works/pi-agent-core" {
	interface CustomAgentMessages {
		lhMarker: LhMarkerMessage;
	}
}

export type LhMessage = (UserMessage | AssistantMessage | ToolResultMessage | LhMarkerMessage) & {
	id: string;
	cliContextWindow?: number;
	/** Single-request context occupancy reported/normalized by Antigravity ACP (app-only, stripped on wire). */
	acpContextTokens?: number;
	/** Number of internal LLM steps spanned by a single Antigravity ACP `session/prompt` RPC (app-only, stripped on wire). */
	acpUsageStepSpan?: number;
	lhQuestions?: PluginQuestionOccurrenceMap;
	lhQuestionOccurrence?: PluginQuestionOccurrence;
};

export interface GraphContextPick {
	id: string;
	name: string;
	statement: string;
}

export function cliContextWindowOf(messages: readonly LhMessage[]): { model: string; tokens: number } | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (message.role === "custom" && message.customType === "compaction") return null;
		if (message.role !== "assistant") continue;
		const tokens = message.cliContextWindow;
		return message.provider === CLAUDE_CODE_PROVIDER && typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens > 0
			? { model: `${message.provider}:${message.model}`, tokens } : null;
	}
	return null;
}

export function asAgentMessages(messages: readonly LhMessage[]): AgentMessage[] {
	return messages as unknown as AgentMessage[];
}

export function isSideQuestionMarker(m: LhMessage | AgentMessage | undefined): boolean {
	if ((m as { role?: string } | undefined)?.role !== "custom") return false;
	const type = (m as LhMarkerMessage).customType;
	return type === "side-question" || type === "side-question-told";
}

/** Neutral record markers that never terminate or break a trailing tool-result
 *  batch: closed side threads, compaction dividers (which land between a posed
 *  question and its answer, or after a turn settles — #518), and UI-only plan
 *  blocks (which land after plan_init in a mixed plan_init + quiz batch). */
export function isNeutralTailMarker(m: LhMessage | AgentMessage | undefined): boolean {
	if ((m as { role?: string } | undefined)?.role !== "custom") return false;
	const type = (m as LhMarkerMessage).customType;
	return (
		type === "side-question" ||
		type === "side-question-told" ||
		type === "compaction" ||
		type === "plan-block" ||
		type === "curriculum-context" ||
		type === "curriculum-delta"
	);
}

export function tailIgnoringNeutralMarkers<T>(messages: readonly T[]): readonly T[] {
	let end = messages.length;
	while (end > 0 && isNeutralTailMarker(messages[end - 1] as never)) end--;
	return end === messages.length ? messages : messages.slice(0, end);
}

/** Backwards-compatible alias kept for callers/tests referencing the narrower name. */
export const tailIgnoringSideQuestions = tailIgnoringNeutralMarkers;

export function sendToUserText(block: unknown): string | undefined {
	if (!block || typeof block !== "object") return undefined;
	const call = block as { type?: unknown; name?: unknown; arguments?: unknown };
	if (call.type !== "toolCall" || call.name !== SEND_TO_USER_TOOL) return undefined;
	if (!call.arguments || typeof call.arguments !== "object") return undefined;
	const message = (call.arguments as { message?: unknown }).message;
	return typeof message === "string" && message.trim() ? message : undefined;
}

export function userFacingTextOf(content: unknown, failedOutputCalls?: ReadonlySet<string>): string[] {
	if (typeof content === "string") return content.trim() ? [content] : [];
	if (!Array.isArray(content)) return [];
	const out: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		if (block.type === "toolCall" && failedOutputCalls?.has(block.id)) continue;
		const text = block.type === "text" ? block.text : sendToUserText(block);
		if (typeof text === "string" && text.trim()) out.push(text);
	}
	return out;
}

export function failedOutputCallIds(messages: readonly LhMessage[]): ReadonlySet<string> {
	const failed = new Set<string>();
	for (const message of messages) {
		if (message.role === "toolResult" && message.toolName === SEND_TO_USER_TOOL && message.isError) {
			failed.add(message.toolCallId);
		} else if (message.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted")) {
			for (const block of message.content) {
				if (block.type === "toolCall" && block.name === SEND_TO_USER_TOOL) failed.add(block.id);
			}
		}
	}
	return failed;
}

export function newMessageId(): string {
	return `msg_${Date.now().toString(36)}_${randomId().slice(0, 8)}`;
}

export function nativeInlineImageContent(text: string, images?: readonly ImageContent[]): string | (TextContent | ImageContent)[] {
	return images?.length ? [...(text ? [{ type: "text" as const, text }] : []), ...images.map(image => ({ ...image }))] : text;
}

export function nativeAnswerContent(answerText: string, images?: PluginSubmissionImages): ToolResultMessage["content"] {
	const content: ToolResultMessage["content"] = [{ type: "text", text: answerText }];
	for (const [channel, label] of [["answer", "Answer images"], ["thinking", "Question thinking images"], ["readingThinking", "Reading thinking images"]] as const) {
		if (!images?.[channel]?.length) continue;
		content.push({ type: "text", text: `${label}:` }, ...images[channel]!.map(image => ({ ...image })));
	}
	return content;
}

export function newUserMessage(text: string, images?: readonly ImageContent[]): LhMessage & UserMessage {
	return {
		id: newMessageId(),
		role: "user",
		content: nativeInlineImageContent(text, images),
		timestamp: Date.now(),
	};
}

export function newUserSteer(text: string, id: string, images?: readonly ImageContent[]): LhMessage & UserMessage {
	return { id, role: "user", content: nativeInlineImageContent(text, images), timestamp: Date.now() };
}

export function newAnswerResult(
	toolCallId: string,
	toolName: string,
	answer: unknown,
	extraModelText?: string,
): LhMessage & ToolResultMessage {
	const compact = compactAnswerForModel(answer as QuestionAnswerData);
	const payload = compact.dismissed === true ? { ...compact, note: DISMISSED_ANSWER_JIT_NOTE } : compact;
	const baseText = JSON.stringify(payload);
	const modelText = extraModelText ? `${baseText}\n${extraModelText}` : baseText;
	return {
		id: newMessageId(),
		role: "toolResult",
		toolCallId,
		toolName,
		content: nativeAnswerContent(modelText, (answer as QuestionAnswerData).images),
		details: answer as ToolResultMessage["details"],
		isError: false,
		timestamp: Date.now(),
	};
}

export function newHandoffMessage(chatId: string): LhMarkerMessage {
	return {
		id: `steer_probe_${chatId}`,
		role: "custom",
		customType: "probe-handoff",
		content: HANDOFF_TEXT,
		display: true,
		details: { chatId },
		timestamp: Date.now(),
	};
}

export function newPlanBlockMessage(
	planCallId: string,
	block: unknown,
): LhMarkerMessage {
	return {
		id: `pb_${Date.now().toString(36)}_${randomId().slice(0, 8)}`,
		role: "custom",
		customType: "plan-block",
		content: "",
		display: true,
		details: { planCallId, block },
		timestamp: Date.now(),
	};
}

export function newGraphContextMessage(picks: readonly GraphContextPick[], chains: readonly string[]): LhMarkerMessage {
	const lines = [
		"[Session context] — ideas the learner picked from their Sky when starting this session:",
		"",
		"Sky ideas (id — name: statement; use these ids for tool target fields when applicable):",
		...picks.map((p) => `- [${p.id}] ${p.name}: ${p.statement}`),
	];
	if (chains.length > 0) {
		lines.push("", "Connections among these ideas (premises → conclusion):", ...chains.map((c) => `- ${c}`));
	}
	return {
		id: newMessageId(),
		role: "custom",
		customType: "graph-context",
		content: lines.join("\n"),
		display: true,
		details: { propositions: picks, chains },
		timestamp: Date.now(),
	};
}

export function newCurriculumContextMessage(
	content: string,
	details: CurriculumContextMarkerDetails,
): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "curriculum-context",
		content,
		display: false,
		details,
		timestamp: Date.now(),
	};
}

export function newCurriculumDeltaMessage(
	content: string,
	details: CurriculumDeltaMarkerDetails,
): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "curriculum-delta",
		content,
		display: false,
		details,
		timestamp: Date.now(),
	};
}

export function newThinkingMessage(problemCallId: string, text: string, images?: readonly ImageContent[]): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "practice-thinking",
		content: `${THINKING_LABEL}:\n${text}`,
		display: true,
		details: { problemCallId, text, ...(images?.length ? { images: images.map(image => ({ ...image })) } : {}) },
		timestamp: Date.now(),
	};
}

export function newNextMessage(): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "practice-next",
		content: NEXT_PROBLEM_TEXT,
		display: true,
		details: {},
		timestamp: Date.now(),
	};
}

export function newProblemDismissedMarker(problemCallId: string): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "problem-dismissed",
		content: "",
		display: true,
		details: { problemCallId },
		timestamp: Date.now(),
	};
}

const DISMISSAL_CONCLUDE_SOURCE = { api: "faux", provider: "synthetic", model: "synthetic-conclude" } as const;
const dismissalConcludeCallId = (problemCallId: string): string => `call_conc_${problemCallId}`;

export function isDismissalConcludeSource(message: AssistantMessage): boolean {
	return (
		message.api === DISMISSAL_CONCLUDE_SOURCE.api &&
		message.provider === DISMISSAL_CONCLUDE_SOURCE.provider &&
		message.model === DISMISSAL_CONCLUDE_SOURCE.model
	);
}

export function concludedByDismissalPair(
	problemCallId: string,
): [LhMessage & AssistantMessage, LhMessage & ToolResultMessage] {
	const callId = dismissalConcludeCallId(problemCallId);
	const now = Date.now();
	const syntheticStamps = {
		...DISMISSAL_CONCLUDE_SOURCE,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
	} as const;
	return [
		{
			id: newMessageId(),
			role: "assistant",
			content: [{ type: "toolCall", id: callId, name: PRACTICE_CONCLUDE_TOOL, arguments: { outcome: "dismissed" } }],
			timestamp: now,
			...syntheticStamps,
		},
		{
			id: newMessageId(),
			role: "toolResult",
			toolCallId: callId,
			toolName: PRACTICE_CONCLUDE_TOOL,
			content: [
				{
					type: "text",
					text: `${CONCLUDE_ACK_TEXT}\nLearner skipped this problem — treat as untested/unverified, never scold; respond calmly and honor the pause until they move on.`,
				},
			],
			details: { outcome: "dismissed", problemCallId },
			isError: false,
			timestamp: now,
		},
	];
}
