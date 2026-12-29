/**
 * SIDE QUESTIONS: #487's durable threads and quoted visible-lesson model
 * context, combined with #451's shared floating companion and selection.
 *
 * One explanation and its associated question share a tool-less helper
 * conversation. UI history lives in `ChatRecord.sideChats`; main requests
 * append every thread's newly observed exchanges to native history. Published
 * text never changes; later replies and continuations arrive as new entries.
 *
 * This module is the pure half: input validation, thread lookup, and the
 * side model's view of the lesson. The lesson is handed over as a QUOTED
 * DOCUMENT inside the first user turn, never as the model's own history —
 * a forked transcript reads the teacher's words as its own and gets
 * role-confused (the 2026-09-27 side-chat ideation finding).
 *
 * SPOILER RULE (owner, 2026-11-02): the open check (an answerable question
 * call with no result) and the active practice problem appear WITHOUT their
 * hidden half — no answer key, explanation, committed answer or model
 * solution. Answered checks and concluded problems appear in full.
 *
 * Browser-safe: pure logic + types, no node builtins.
 */

import type { AssistantMessage, ImageContent, ToolResultMessage } from "@earendil-works/pi-ai";
import { validatePluginSubmissionImageArray } from "./plugin-submissions.ts";
import type {
	ChatRecord,
	SideChatAnchor,
	SideChatLessonContextState,
	SideChatMessage,
	SideChatThread,
} from "./contracts/chat.ts";
import type { PlanTree } from "./contracts/plan.ts";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";
import {
	activeProblemOf,
	failedOutputCallIds,
	newMessageId,
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	questionCallsOf,
	userFacingTextOf,
} from "./native-messages.ts";
import { activeCompactionOf, keptIndexFor, planTreeToText } from "./compaction.ts";
import { sha256Short } from "./curriculum-sync-delta.ts";
import { citationsToReadableText, collectCitations } from "./citations.ts";
import { messageMarkdown } from "./session-markdown.ts";
import { answeredOptionLetters } from "./answer-presentation.ts";
import { displayedOptionLetter, questionDisplayOptions, type QuestionAnswerData } from "./question-core.ts";
import { QUESTION_TOOLS, toolQuestionKind } from "./pending.ts";
import { parseQuestionInput } from "./tool-parts.ts";
import { readPluginQuestionAnswer, readPluginQuestionCancellation } from "./plugin-questions.ts";
import { pluginProblemForCall } from "./plugin-problems.ts";
import { randomId } from "./random-id.ts";
import {
	anchorPointsAtProse,
	buildSideAnchorBlockText,
	formatSideAnchorSnippet,
	parseSideAnchor,
	scanSideSegments,
	SIDE_ANCHOR_FALLBACK_TEXT,
	SIDE_QUOTE_MAX_CHARS,
	SideChatInputError,
	sideEntryPoints,
	sidePluginQuestions,
	sidePluginSubmission,
	sideSegmentId,
	stripFutureOpenMarkers,
	textPartCount,
} from "./side-chat-anchor.ts";

export {
	anchorPointsAtProse,
	buildSideAnchorBlockText,
	formatSideAnchorSnippet,
	parseSideAnchor,
	SIDE_ANCHOR_FALLBACK_TEXT,
	SIDE_QUOTE_MAX_CHARS,
	SideChatInputError,
	sideEntryPoints,
	sideSegmentId,
	stripFutureOpenMarkers,
	textPartCount,
};

// ─── shared segment identity and main-agent history ──────────────────────────

function replyState(message: SideChatMessage): string {
	return message.pending ? "pending" : message.stopped ? "stopped" : message.error !== undefined ? "failed" : "complete";
}

/** Delivery watermarks live IN immutable native entries, not in a mutable
 * UI-thread cutoff. Recording text and its watermark is therefore one atomic
 * write. Full native history survives compaction, so these stay recoverable.
 * Legacy one-shot markers seed the same ledger without rewriting them. */
function sideDeliveryLedger(messages: readonly LhMessage[]) {
	const delivered = new Map<string, Map<string, SideChatMessage>>();
	const revisions = new Map<string, number>();
	for (const message of messages) {
		if (message.role !== "custom" || message.customType !== "side-question" || !message.details || typeof message.details !== "object") continue;
		const details = message.details as { threadId?: unknown; updates?: unknown; snapshot?: unknown };
		if (typeof details.threadId !== "string") continue;
		const updates = details.updates ?? details.snapshot;
		if (!Array.isArray(updates)) continue;
		const thread = delivered.get(details.threadId) ?? new Map<string, SideChatMessage>();
		for (const update of updates) {
			if (!update || typeof update.id !== "string" || typeof update.text !== "string" || !["user", "assistant"].includes(update.role)) continue;
			const { append, ...entry } = update as SideChatMessage & { append?: boolean };
			thread.set(entry.id, { ...entry, text: append ? (thread.get(entry.id)?.text ?? "") + entry.text : entry.text });
		}
		delivered.set(details.threadId, thread);
		revisions.set(details.threadId, (revisions.get(details.threadId) ?? 0) + 1);
	}
	return { delivered, revisions };
}

/** Capture only new raw text/status from ALL side conversations. The caller
 * supplies current helper snapshots, including in-flight text, at a main
 * model-request or dismissal boundary. No helper completion waits and no changes to prior entries.
 * `after` includes newly appended tool results, keeping their adjacency. */
export function sideConversationEntries(record: Pick<ChatRecord, "messages" | "sideChats">, after: readonly LhMessage[] = record.messages): LhMarkerMessage[] {
	const { delivered, revisions } = sideDeliveryLedger(after);
	const present = new Set(after.map((message) => message.id));
	const changes: { threadId: string; message: SideChatMessage; previous?: SideChatMessage }[] = [];
	for (const thread of record.sideChats ?? []) {
		const previous = delivered.get(thread.id);
		const current = new Set(thread.messages.map((message) => message.id));
		for (const message of thread.messages) {
			const old = previous?.get(message.id);
			if (!old || old.text !== message.text || replyState(old) !== replyState(message)) changes.push({ threadId: thread.id, message, previous: old });
		}
		// An already-published partial may outlive its ephemeral run after a
		// restart/save failure. Mark it incomplete once; never silently drop it.
		for (const old of previous?.values() ?? []) {
			if (old.pending && !current.has(old.id)) changes.push({ threadId: thread.id, previous: old,
				message: { ...old, pending: false, error: "Reply interrupted before completion", at: new Date().toISOString() } });
		}
	}
	changes.sort((a, b) => (Date.parse(a.message.at) || 0) - (Date.parse(b.message.at) || 0));
	return changes.map(({ threadId, message, previous }) => {
		let revision = (revisions.get(threadId) ?? 0) + 1;
		let id = `exchange_${threadId}_update_${revision}`;
		while (present.has(id)) id = `exchange_${threadId}_update_${++revision}`;
		present.add(id); revisions.set(threadId, revision);
		const extendsPrevious = previous && message.text.startsWith(previous.text);
		const text = !previous ? message.text : extendsPrevious ? message.text.slice(previous.text.length) : message.text;
		const label = message.role === "user" ? "Learner" : "Helper";
		const kind = !previous ? "" : previous.text === message.text ? " (reply status update)" : extendsPrevious ? " (continued reply)" : " (updated wording of the earlier reply)";
		const quoted = !previous ? (message.quotes ?? []).map((quote) => `Quoted tutor passage:\n${quote}`).join("\n\n") : "";
		const status = message.pending ? "\n[This helper reply is still generating; later text will arrive in a subsequent update.]" :
			message.stopped ? "\n[The learner stopped this helper reply; it is incomplete.]" :
			message.error !== undefined ? "\n[This helper reply failed or was interrupted; any recorded text is incomplete.]" :
			previous?.pending ? "\n[This helper reply is now complete.]" : "";
		return {
			id, role: "custom", customType: "side-question",
			content: `Recorded learner–helper conversation update\nConversation: ${threadId}\n\n${quoted ? `${quoted}\n\n` : ""}${label}${kind}:\n${text}${status}\n\nEnd of recorded learner–helper conversation update.`,
			// Store only the new suffix in the ledger too, not a growing full
			// reply copy on every request. Old snapshot entries still decode.
			details: { threadId, updates: [{ ...message, text, append: extendsPrevious === true }] }, display: false, timestamp: Date.parse(message.at) || 0,
		};
	});
}

// ─── limits ──────────────────────────────────────────────────────────────────

/** The longest question the route accepts (characters). */
export const SIDE_QUESTION_MAX_CHARS = 8_000;
/** At most this many attached quotes per question. */
export const SIDE_QUOTES_MAX = 5;

// ─── input ───────────────────────────────────────────────────────────────────

/** One ask: a follow-up in an existing thread (threadId) OR the first
 *  question of a new thread (anchor) — or a RETRY of a thread's failed
 *  last answer (threadId + retry, no text). */
export interface SideAskInput {
	threadId?: string;
	anchor?: SideChatAnchor;
	text: string;
	quotes: string[];
	quoteCitations?: string[];
	retry?: boolean;
	/** Stable across an uncertain POST retry: never generate twice for one ask. */
	requestId?: string;
	/** Current unsubmitted working; reference context, not a submitted answer. */
	working?: string;
	/** Optional native images attached to this side question. */
	images?: ImageContent[];
}

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Parse the ask route's body. Throws SideChatInputError on bad shapes. */
export function parseSideAskInput(raw: unknown): SideAskInput {
	if (!raw || typeof raw !== "object") throw new SideChatInputError("body must be an object");
	const body = raw as Record<string, unknown>;
	if (body.requestId !== undefined && (typeof body.requestId !== "string" || !ID_RE.test(body.requestId))) throw new SideChatInputError("requestId is invalid");
	if (body.working !== undefined && (typeof body.working !== "string" || body.working.length > SIDE_QUESTION_MAX_CHARS)) throw new SideChatInputError("working is invalid or too long");
	const extra = { ...(typeof body.requestId === "string" ? { requestId: body.requestId } : {}), ...(typeof body.working === "string" ? { working: body.working } : {}) };
	if (body.retry === true) {
		if (typeof body.threadId !== "string" || !ID_RE.test(body.threadId)) throw new SideChatInputError("retry needs a valid threadId");
		return { threadId: body.threadId, text: "", quotes: [], retry: true, ...extra };
	}
	const text = typeof body.text === "string" ? body.text.trim() : "";
	let images: ImageContent[] | undefined;
	if (body.images !== undefined) {
		try {
			images = validatePluginSubmissionImageArray(body.images);
		} catch (err) {
			throw new SideChatInputError(err instanceof Error ? err.message : "images must be an array of supported images");
		}
	}
	if (!text && (!images || images.length === 0)) {
		throw new SideChatInputError("text must be a non-empty string");
	}
	if (text.length > SIDE_QUESTION_MAX_CHARS) throw new SideChatInputError(`text exceeds ${SIDE_QUESTION_MAX_CHARS} characters`);
	const withImages = images && images.length > 0 ? { images } : {};
	const quotesRaw = body.quotes ?? [];
	if (!Array.isArray(quotesRaw) || quotesRaw.some((q) => typeof q !== "string")) {
		throw new SideChatInputError("quotes must be an array of strings");
	}
	const quotes = (quotesRaw as string[]).map((q) => q.trim()).filter(Boolean);
	if (quotes.length > SIDE_QUOTES_MAX) throw new SideChatInputError(`at most ${SIDE_QUOTES_MAX} quotes per question`);
	const quoteCitations = body.quoteCitations;
	if (quoteCitations !== undefined) {
		if (!Array.isArray(quoteCitations) || quoteCitations.length !== quotes.length || quotes.length !== quotesRaw.length) throw new SideChatInputError("quoteCitations must match the quotes");
		for (const [index, value] of quoteCitations.entries()) {
			const citation = typeof value === "string" && value.length <= 128_000 ? collectCitations(value) : [];
			if (citation.length !== 1 || citation[0]!.source !== value || citation[0]!.citation.text.trim() !== clip(quotes[index]!, SIDE_QUOTE_MAX_CHARS)) throw new SideChatInputError("quote citation is invalid or does not match its passage");
		}
	}
	const references = quoteCitations === undefined ? {} : { quoteCitations: quoteCitations as string[] };
	const threadId = body.threadId;
	if (threadId !== undefined) {
		if (typeof threadId !== "string" || !ID_RE.test(threadId)) throw new SideChatInputError("threadId is invalid");
		return { threadId, text, quotes: quotes.map((q) => clip(q, SIDE_QUOTE_MAX_CHARS)), ...extra, ...references, ...withImages };
	}
	if (body.anchor === undefined) throw new SideChatInputError("either threadId or anchor is required");
	return { anchor: parseSideAnchor(body.anchor), text, quotes: quotes.map((q) => clip(q, SIDE_QUOTE_MAX_CHARS)), ...extra, ...references, ...withImages };
}

/** Parse the window-state body ({open: boolean}). */
export function parseSideOpenInput(raw: unknown): boolean {
	const open = (raw as { open?: unknown } | null)?.open;
	if (typeof open !== "boolean") throw new SideChatInputError("open must be a boolean");
	return open;
}

// ─── threads ─────────────────────────────────────────────────────────────────

export function newSideThreadId(): string {
	return `side_${Date.now().toString(36)}_${randomId().slice(0, 8)}`;
}

export function newSideThread(anchor: SideChatAnchor, at = new Date().toISOString()): SideChatThread {
	return { id: `side_${anchor.messageId}`, anchor, open: true, createdAt: at, messages: [] };
}

export function newSideQuestion(
	text: string,
	quotes: readonly string[],
	at = new Date().toISOString(),
	images?: readonly ImageContent[],
): SideChatMessage {
	return {
		id: newMessageId(),
		role: "user",
		text,
		...(quotes.length > 0 ? { quotes: [...quotes] } : {}),
		...(images && images.length > 0 ? { images: images.map((image) => ({ type: "image", mimeType: image.mimeType, data: image.data })) } : {}),
		at,
	};
}

// ─── the lesson document (the side model's view of the session) ─────────────

function quizHeading(answer: QuestionAnswerData, tool: string): string {
	if (tool === "probe") return "Probe";
	if (tool === "recall") return "Recall question";
	if (tool === "explain") return "Explain question";
	if (tool === "ask_user_question") return "Question to the learner";
	return answer.questionType === "predict" ? "Prediction question" : "Check question";
}

/** An ANSWERED question in full: options with the key, the learner's
 *  answer, the verdict and the explanation/committed answer. */
function answeredQuestionMarkdown(result: ToolResultMessage, input: Record<string, unknown> | undefined): string | null {
	const answer = result.details as QuestionAnswerData | undefined;
	if (!answer || typeof answer !== "object" || typeof answer.questionText !== "string") return null;
	const lines: string[] = [`### ${quizHeading(answer, result.toolName)} (answered)`];
	if (typeof answer.readingThinking === "string" && answer.readingThinking.trim()) {
		lines.push(`*The learner's notes while reading, before this question:* ${answer.readingThinking.trim()}`);
	}
	lines.push(`**Q:** ${answer.questionText}`);
	const details = typeof input?.details === "string" ? input.details.trim() : "";
	if (details) lines.push(details);
	if (answer.dismissed) {
		lines.push("The learner skipped this question.");
		return lines.join("\n\n");
	}
	const chosen = new Set((answer.answers ?? []).map((a) => a.index));
	const correct = new Set(answer.correctIndices ?? []);
	const isQuiz = answer.kind === "quiz";
	if (answer.options && answer.options.length > 0) {
		const letters = answeredOptionLetters(answer, input);
		lines.push(
			answer.options
				.map((o) => {
					const marks = [isQuiz && correct.has(o.index) ? "correct" : "", chosen.has(o.index) ? "chosen by the learner" : ""].filter(Boolean);
					const letter = letters.get(o.index);
					return `- ${letter ? `${letter}. ` : ""}${o.label}${marks.length > 0 ? ` *(${marks.join(", ")})*` : ""}`;
				})
				.join("\n"),
		);
	}
	if (answer.other) lines.push(`The learner wrote their own option: "${answer.other}"`);
	if (answer.text) lines.push(`The learner answered: "${answer.text}"`);
	if (answer.dontKnow) lines.push("The learner answered \"I don't know\".");
	if (isQuiz && !answer.dontKnow && typeof answer.correct === "boolean") {
		lines.push(`Verdict: ${answer.correct ? "correct" : "incorrect"}.`);
	}
	if (typeof answer.confidence === "number") lines.push(`The learner's stated confidence: ${answer.confidence}%.`);
	const thinking = answer.thinking ?? answer.note;
	if (typeof thinking === "string" && thinking.trim()) lines.push(`*The learner's thinking:* ${thinking.trim()}`);
	if (answer.explanation) lines.push(`**Explanation shown to the learner:** ${answer.explanation}`);
	if (answer.committed) lines.push(`**The teacher's committed answer, shown to the learner:** ${answer.committed}`);
	return lines.join("\n\n");
}

/** An OPEN question: the learner-visible half only — never the key. */
function openQuestionMarkdown(tool: string, input: unknown, toolCallId: string): string | null {
	if (!input || typeof input !== "object") return null;
	const args = input as Record<string, unknown>;
	const question = typeof args.question === "string" ? args.question.trim() : "";
	if (!question) return null;
	const lines = ["### OPEN question — the learner has not answered it yet (its answer key is hidden from you)", `**Q:** ${question}`];
	const details = typeof args.details === "string" ? args.details.trim() : "";
	if (details) lines.push(details);
	if (tool !== "explain" && tool !== "recall") {
		const parsed = parseQuestionInput(tool, input);
		if (parsed && "options" in parsed) {
			const { options, optionOrder } = questionDisplayOptions(parsed.options, toolQuestionKind(tool), parsed.multiSelect === true, toolCallId);
			if (options.length > 0) {
				lines.push(
					options
						.map((o, index) => {
							const letter = displayedOptionLetter(optionOrder, index + 1);
							return letter ? `- ${letter}. ${o.label}` : `${index + 1}. ${o.label}`;
						})
						.join("\n"),
				);
			}
		}
	}
	return lines.join("\n\n");
}

/** The plugin renderer's answer and grading are opaque, even after submission.
 * The helper gets only the host's common prompt and plain-text Thinking. */
function sidePluginQuestionMarkdown(question: ReturnType<typeof sidePluginQuestions>[number]): string | null {
	if (question.annotation.status !== "posed") return null;
	const snapshot = question.annotation.snapshot;
	if (!question.result) {
		const open = openQuestionMarkdown("recall", { question: snapshot.input.question }, question.occurrence.toolCallId);
		return open
			? `${open}\n\n*(Opaque interactive editor — learner's code/editor buffer and test output are not visible to the helper unless pasted in the side question.)*`
			: null;
	}
	const lines = ["### Question (answered)", `**Q:** ${snapshot.input.question}`];
	if (readPluginQuestionCancellation(question.result.role === "toolResult" ? question.result.details : undefined, snapshot)) {
		lines.push("The learner skipped this question.");
	} else {
		const answer = readPluginQuestionAnswer(question.result.role === "toolResult" ? question.result.details : undefined, snapshot);
		if (answer?.readingThinking?.trim()) lines.push(`*The learner's notes while reading, before this question:* ${answer.readingThinking.trim()}`);
		if (answer?.thinking?.trim()) lines.push(`*The learner's notes:* ${answer.thinking.trim()}`);
		lines.push("*(Opaque interactive submission — learner's submitted code and test output are hidden from the helper unless pasted.)*");
	}
	return lines.join("\n\n");
}

/** The practice pose: statement only. Open ⇔ it is the active problem. */
function problemMarkdown(args: { statement?: unknown } | undefined, open: boolean, isOpaquePlugin = false): string | null {
	const statement = typeof args?.statement === "string" ? args.statement.trim() : "";
	if (!statement) return null;
	const body = open
		? `### OPEN problem — the learner is working on it now (its solution is hidden from you)\n\n${statement}`
		: `### Problem\n\n${statement}`;
	return isOpaquePlugin
		? `${body}\n\n*(Opaque coding editor — the learner's code buffer and test runs are not visible to you unless they paste them here.)*`
		: body;
}

interface SideDocIndexes {
	calls: Map<string, { name: string; args: Record<string, unknown> | undefined }>;
	answeredInputs: Map<ToolResultMessage, Record<string, unknown>>;
	pluginQuestions: ReturnType<typeof sidePluginQuestions>;
	pluginResults: Map<LhMessage, ReturnType<typeof sidePluginQuestions>[number]>;
	pluginProblems: Map<LhMessage, NonNullable<ReturnType<typeof pluginProblemForCall>>>;
	openQuestions: Set<string>;
	activeProblem: string | null;
	failedOutputs: ReadonlySet<string>;
}

function collectSideDocIndexes(messages: readonly LhMessage[]): SideDocIndexes {
	const calls = new Map<string, { name: string; args: Record<string, unknown> | undefined }>();
	const answeredInputs = new Map<ToolResultMessage, Record<string, unknown>>();
	for (const m of messages) {
		if (m.role === "assistant") {
			for (const block of (m as AssistantMessage).content) {
				if (block.type === "toolCall") calls.set(block.id, { name: block.name, args: block.arguments as Record<string, unknown> | undefined });
			}
		} else if (m.role === "toolResult" && !m.isError && (QUESTION_TOOLS as readonly string[]).includes(m.toolName)) {
			// Like the transcript, pair the answer with the preceding call,
			// not the last reuse of its ID in the whole session. The call can
			// predate the compaction cut even when the answer is retained.
			const call = calls.get(m.toolCallId);
			if (call?.name === m.toolName && call.args) answeredInputs.set(m, call.args);
		}
	}
	const pluginQuestions = sidePluginQuestions(messages);
	const pluginResults = new Map(pluginQuestions.flatMap((question) => (question.result ? [[question.result, question] as const] : [])));
	const pluginProblems = new Map(
		messages.flatMap((message, messageIndex) =>
			message.role !== "assistant"
				? []
				: message.content.flatMap((block, contentIndex) => {
						if (block.type !== "toolCall") return [];
						const snapshot = pluginProblemForCall(messages, {
							messageId: message.id,
							contentIndex,
							toolCallId: block.id,
							toolName: block.name,
						});
						if (!snapshot) return [];
						const tail = messages.slice(messageIndex + 1);
						const nextAssistant = tail.findIndex((result) => result.role === "assistant");
						const result = (nextAssistant < 0 ? tail : tail.slice(0, nextAssistant)).find(
							(result) =>
								result.role === "toolResult" &&
								!result.isError &&
								result.toolCallId === block.id &&
								result.toolName === block.name,
						);
						return result ? [[result, snapshot] as const] : [];
					}),
		),
	);
	const openQuestions = new Set(questionCallsOf(messages).filter((c) => c.status === "answerable").map((c) => c.toolCallId));
	const activeProblem = activeProblemOf(messages)?.toolCallId ?? null;
	const failedOutputs = failedOutputCallIds(messages);
	return { calls, answeredInputs, pluginQuestions, pluginResults, pluginProblems, openQuestions, activeProblem, failedOutputs };
}

function openSealedAssessmentIdsFromIndexes(indexes: SideDocIndexes): string[] {
	const ids = new Set<string>(indexes.openQuestions);
	for (const q of indexes.pluginQuestions) {
		if (q.annotation.status === "posed" && !q.result) {
			ids.add(q.occurrence.toolCallId);
		}
	}
	if (indexes.activeProblem) ids.add(indexes.activeProblem);
	return [...ids];
}

function renderSideMessageBlocks(
	messages: readonly LhMessage[],
	absoluteIndex: number,
	indexes: SideDocIndexes,
	blocks: string[],
): void {
	const m = messages[absoluteIndex]!;
	if (m.role === "user") {
		for (const text of userFacingTextOf(m.content)) blocks.push(`### Learner\n\n${text.trim()}`);
	} else if (m.role === "assistant") {
		const assistant = m as AssistantMessage;
		for (const text of userFacingTextOf(assistant.content, indexes.failedOutputs)) blocks.push(`### Teacher\n\n${text.trim()}`);
		for (const question of indexes.pluginQuestions.filter((question) => question.occurrence.messageId === m.id && !question.result)) {
			const md = sidePluginQuestionMarkdown(question);
			if (md) blocks.push(md);
		}
		for (const block of assistant.content) {
			if (block.type === "toolCall" && indexes.openQuestions.has(block.id)) {
				const open = openQuestionMarkdown(block.name, block.arguments, block.id);
				if (open) blocks.push(open);
			}
		}
	} else if (m.role === "toolResult") {
		const result = m as ToolResultMessage;
		if (result.isError) return;
		const pluginQuestion = indexes.pluginResults.get(m);
		const pluginProblem = indexes.pluginProblems.get(m);
		if (pluginQuestion) {
			const md = sidePluginQuestionMarkdown(pluginQuestion);
			if (md) blocks.push(md);
		} else if (pluginProblem) {
			const md = problemMarkdown(pluginProblem.input, result.toolCallId === indexes.activeProblem, true);
			if (md) blocks.push(md);
		} else if ((QUESTION_TOOLS as readonly string[]).includes(result.toolName)) {
			const md = answeredQuestionMarkdown(result, indexes.answeredInputs.get(result));
			if (md) blocks.push(md);
		} else if (result.toolName === PRACTICE_PROBLEM_TOOL) {
			const md = problemMarkdown(indexes.calls.get(result.toolCallId)?.args, result.toolCallId === indexes.activeProblem);
			if (md) blocks.push(md);
		} else if (result.toolName === PRACTICE_CONCLUDE_TOOL) {
			// Concluded: the shared engine reveals the committed solution.
			const md = messageMarkdown(m, m.id, false, {
				messages,
				calls: indexes.calls,
				failedOutputCalls: indexes.failedOutputs,
			});
			if (md) blocks.push(md);
		}
	} else if (m.role === "custom") {
		const marker = m as LhMarkerMessage;
		if (marker.customType === "plugin-problem-submission") {
			const submission = sidePluginSubmission(messages, absoluteIndex);
			if (submission?.thinking.trim()) blocks.push(`### Learner (notes on the problem)\n\n${submission.thinking.trim()}`);
		} else if (marker.customType === "practice-thinking") {
			const text = (marker.details as { text?: unknown } | null)?.text;
			if (typeof text === "string" && text.trim()) blocks.push(`### Learner (notes on the problem)\n\n${text.trim()}`);
		}
	}
}

/**
 * The lesson as one markdown document for the side model. Honors the
 * active compaction cut (retained tail, never its private summary).
 * An open assessment is preserved even before the cut. Teacher prose, learner text, practice
 * thinking, answered/open questions and practice problems render; other
 * tool traffic and scaffolding markers do not.
 */
export function sideChatLessonDocument(messages: readonly LhMessage[]): string {
	const blocks: string[] = [];
	let start = 0;
	const marker = activeCompactionOf(messages);
	if (marker) {
		const kept = keptIndexFor(messages, marker);
		if (kept >= 0) {
			start = kept;
			// A model-private summary may contain the open assessment's key.
			blocks.push("### Earlier session history\n\nEarlier history is omitted after compaction; its private summary is not supplied to the helper.");
		}
	}
	const indexes = collectSideDocIndexes(messages);
	// An assessment can outlive the retained tail: keep its visible question
	// or statement without recovering the private summary or answer key.
	for (const question of indexes.pluginQuestions) {
		if (!question.result && messages.slice(0, start).some((message) => message.id === question.occurrence.messageId)) {
			const md = sidePluginQuestionMarkdown(question);
			if (md) blocks.push(md);
		}
	}
	for (const m of messages.slice(0, start)) {
		if (m.role === "assistant") {
			for (const block of m.content) {
				if (block.type === "toolCall" && indexes.openQuestions.has(block.id)) {
					const open = openQuestionMarkdown(block.name, block.arguments, block.id);
					if (open) blocks.push(open);
				}
			}
		}
		if (m.role === "toolResult" && m.toolCallId === indexes.activeProblem && !m.isError) {
			const pluginProb = indexes.pluginProblems.get(m);
			const problem = problemMarkdown(pluginProb?.input ?? indexes.calls.get(m.toolCallId)?.args, true, Boolean(pluginProb));
			if (problem) blocks.push(problem);
		}
	}

	for (let idx = start; idx < messages.length; idx++) {
		renderSideMessageBlocks(messages, idx, indexes, blocks);
	}
	return citationsToReadableText(blocks.join("\n\n"));
}

/** Spoiler-free Plan Map snapshot + deterministic digest for Side-Chat Turn 0 & deltas (AH-2). */
export function formatSidePlanSnapshot(
	tree: PlanTree | undefined,
	messages: readonly LhMessage[],
): { readonly text: string; readonly sig: string } | null {
	const text = planTreeToText(tree, messages);
	if (!text) return null;
	return { text, sig: sha256Short(text) };
}

/** Spoiler-free curriculum unit status snapshot + deterministic digest for Side-Chat (`CS-WS5` `D5`). */
export function formatSideUnitStatusSnapshot(
	unitStatusText: string | null | undefined,
): { readonly text: string; readonly sig: string } | null {
	const text = unitStatusText?.trim();
	if (!text) return null;
	return { text, sig: sha256Short(text) };
}

/** Capture an immutable Turn-0 lesson context snapshot & watermark for a side thread (WS-6 P-28, AH-2, CS-WS5). */
export function buildSideChatInitialContextState(
	messages: readonly LhMessage[],
	frozenGrounding?: string,
	tree?: PlanTree,
	unitStatusText?: string | null,
): SideChatLessonContextState {
	const indexes = collectSideDocIndexes(messages);
	const sealedAssessmentIds = openSealedAssessmentIdsFromIndexes(indexes);
	const baseDoc = sideChatLessonDocument(messages);
	const planSnap = formatSidePlanSnapshot(tree, messages);
	const unitSnap = formatSideUnitStatusSnapshot(unitStatusText);
	let frozenLessonDoc = planSnap
		? `${baseDoc ? `${baseDoc}\n\n` : ""}### Current lesson plan map\n\n${planSnap.text}`
		: baseDoc;
	if (unitSnap) {
		frozenLessonDoc = `${frozenLessonDoc ? `${frozenLessonDoc}\n\n` : ""}### Unit progress\n\n${unitSnap.text}`;
	}
	return {
		frozenLessonDoc,
		...(frozenGrounding?.trim() ? { frozenGrounding: frozenGrounding.trim() } : {}),
		lastSyncedMainMessageId: messages.at(-1)?.id ?? null,
		...(sealedAssessmentIds.length > 0 ? { sealedAssessmentIds } : {}),
		...(planSnap ? { lastPlanStatusSig: planSnap.sig } : {}),
		...(unitSnap ? { lastUnitStatusSig: unitSnap.sig } : {}),
	};
}

const MAX_COMPACTED_DELTA_CHARS = 4_000;

/**
 * Pure incremental delta builder (WS-6 P-28, AH-2, CS-WS5): computes ONLY the newly settled
 * assessments, newly appended main-chat exchanges, changed plan-map snapshots, and changed
 * curriculum unit status lines since `previousState`, preserving spoiler sealing for any open
 * question/problem and returning `""` when nothing has advanced.
 */
export function sideChatLessonDelta(
	messages: readonly LhMessage[],
	previousState: SideChatLessonContextState,
	tree?: PlanTree,
	opts?: { readonly anchorSegmentId?: string; readonly unitStatusText?: string | null },
): { readonly deltaText: string; readonly nextState: SideChatLessonContextState } {
	const indexes = collectSideDocIndexes(messages);
	const currentSealedIds = openSealedAssessmentIdsFromIndexes(indexes);
	const currentSealedSet = new Set(currentSealedIds);
	const byMessage = opts?.anchorSegmentId ? scanSideSegments(messages).byMessage : null;

	const lastIdx = previousState.lastSyncedMainMessageId
		? messages.findIndex((m) => m.id === previousState.lastSyncedMainMessageId)
		: -1;
	const activeComp = activeCompactionOf(messages);
	const compKept = activeComp ? keptIndexFor(messages, activeComp) : -1;
	const compIdx = activeComp ? messages.findIndex((m) => m.id === activeComp.id) : -1;
	const compactedOrMissing =
		(previousState.lastSyncedMainMessageId !== null && lastIdx === -1) ||
		(compIdx > lastIdx && compKept > lastIdx);

	const sliceStart = compactedOrMissing
		? Math.max(0, compKept >= 0 ? compKept : 0)
		: lastIdx >= 0
			? lastIdx + 1
			: 0;

	const blocks: string[] = [];

	// If a previously sealed assessment settled BEFORE `sliceStart` (rare compaction boundary),
	// emit its newly unlocked outcome once so the helper sees the verdict without double-emitting.
	const prevSealed = previousState.sealedAssessmentIds ?? [];
	if (prevSealed.length > 0 && sliceStart > 0) {
		const settledInSlice = new Set<string>();
		for (let idx = sliceStart; idx < messages.length; idx++) {
			const m = messages[idx]!;
			if (m.role === "toolResult" && !m.isError) {
				settledInSlice.add(m.toolCallId);
				if (m.toolName === PRACTICE_CONCLUDE_TOOL) {
					const probId = (m.details as { problemCallId?: unknown } | undefined)?.problemCallId;
					if (typeof probId === "string") settledInSlice.add(probId);
				}
			}
		}
		for (const sealedId of prevSealed) {
			if (currentSealedSet.has(sealedId) || settledInSlice.has(sealedId)) continue;
			const settledIdx = messages.findIndex(
				(m, idx) =>
					idx < sliceStart &&
					m.role === "toolResult" &&
					!m.isError &&
					(m.toolCallId === sealedId ||
						(m.toolName === PRACTICE_CONCLUDE_TOOL &&
							(m.details as { problemCallId?: unknown } | undefined)?.problemCallId === sealedId)),
			);
			if (settledIdx >= 0) {
				renderSideMessageBlocks(messages, settledIdx, indexes, blocks);
			}
		}
	}

	for (let idx = sliceStart; idx < messages.length; idx++) {
		if (byMessage && byMessage.get(messages[idx]!.id) !== opts!.anchorSegmentId) {
			const msgBlocks: string[] = [];
			renderSideMessageBlocks(messages, idx, indexes, msgBlocks);
			for (const block of msgBlocks) blocks.push(stripFutureOpenMarkers(block));
		} else {
			renderSideMessageBlocks(messages, idx, indexes, blocks);
		}
	}

	const planSnap = formatSidePlanSnapshot(tree, messages);
	const planChanged = planSnap !== null && planSnap.sig !== previousState.lastPlanStatusSig;
	if (planChanged) {
		blocks.push(`### Lesson plan map updated\n\n${planSnap.text}`);
	}

	const unitSnap = formatSideUnitStatusSnapshot(opts?.unitStatusText);
	const unitChanged = unitSnap !== null && unitSnap.sig !== previousState.lastUnitStatusSig;
	if (unitChanged) {
		blocks.push(`### Unit progress update\n\n${unitSnap.text}`);
	}

	let deltaText = citationsToReadableText(blocks.join("\n\n"));
	if (compactedOrMissing && deltaText.length > MAX_COMPACTED_DELTA_CHARS) {
		deltaText = `${deltaText.slice(0, MAX_COMPACTED_DELTA_CHARS - 1)}…`;
	}

	const nextPlanStatusSig = planSnap?.sig ?? previousState.lastPlanStatusSig;
	const nextUnitStatusSig = unitSnap?.sig ?? previousState.lastUnitStatusSig;
	const nextState: SideChatLessonContextState = {
		frozenLessonDoc: previousState.frozenLessonDoc,
		...(previousState.frozenGrounding ? { frozenGrounding: previousState.frozenGrounding } : {}),
		lastSyncedMainMessageId: messages.at(-1)?.id ?? previousState.lastSyncedMainMessageId,
		...(currentSealedIds.length > 0 ? { sealedAssessmentIds: currentSealedIds } : {}),
		...(nextPlanStatusSig ? { lastPlanStatusSig: nextPlanStatusSig } : {}),
		...(nextUnitStatusSig ? { lastUnitStatusSig: nextUnitStatusSig } : {}),
	};
	return { deltaText, nextState };
}

// ─── the model turns ─────────────────────────────────────────────────────────

/** One text turn for the side model (the agent layer maps these onto
 *  native user/assistant messages). */
export interface SideModelTurn {
	role: "user" | "assistant";
	text: string;
	images?: readonly ImageContent[];
}

function quoteBlocks(quotes: readonly string[] | undefined): string {
	return (quotes ?? []).map((q) => `<quote>\n${q}\n</quote>`).join("\n\n");
}

/**
 * The full turn list for answering the thread's LAST (unanswered) user
 * message. Turn 0 uses `thread.lessonContext.frozenLessonDoc` (never mutating
 * once frozen) plus optional `<grounding>`; subsequent main-chat progress and
 * per-turn FTS5 grounding ride as append-only `<lesson_update>` / `<reference>`
 * blocks on their respective user turns so prefix replay stays 100% byte-identical.
 */
export function sideChatModelTurns(thread: SideChatThread, fallbackLessonDocument: string): SideModelTurn[] {
	const baseDoc = thread.lessonContext?.frozenLessonDoc ?? fallbackLessonDocument;
	const frozenGrounding = thread.lessonContext?.frozenGrounding?.trim();
	const turns: SideModelTurn[] = [];
	thread.messages.forEach((message, i) => {
		if (message.role === "user") {
			const parts: string[] = [];
			if (i === 0) {
				parts.push(`<lesson>\n${baseDoc || "(The session has no teaching content yet.)"}\n</lesson>`);
				if (frozenGrounding) {
					parts.push(`<grounding>\n${frozenGrounding}\n</grounding>`);
				}
				parts.push(
					`The learner opened this side question on the following passage of the lesson:\n\n<passage>\n${thread.anchor.blockText}\n</passage>`,
				);
			}
			if (message.lessonDelta?.trim()) {
				parts.push(
					`<lesson_update note="Later main-session context (background only — keep answering about the anchored passage unless the learner explicitly asks about a later turn)">\n${message.lessonDelta.trim()}\n</lesson_update>`,
				);
				const anchorCue = formatSideAnchorSnippet(thread.anchor.blockText, 220);
				if (anchorCue) {
					parts.push(
						`<anchor_reminder>\nThis side thread is pinned to the earlier passage: ${anchorCue}\n</anchor_reminder>`,
					);
				}
			}
			if (message.groundingSnippet?.trim()) {
				parts.push(`<reference>\n${message.groundingSnippet.trim()}\n</reference>`);
			}
			const quotes = quoteBlocks(message.quotes);
			if (quotes) parts.push(`The learner highlighted:\n\n${quotes}`);
			const questionBody = `Side question: ${message.text || "(See attached image.)"}`;
			parts.push(
				message.workingSnapshot?.trim()
					? `${questionBody}\n\nLearner's current working (not submitted):\n${message.workingSnapshot.trim()}`
					: questionBody,
			);
			turns.push({
				role: "user",
				text: parts.join("\n\n"),
				...(message.images?.length ? { images: message.images } : {}),
			});
		} else {
			const notes: string[] = [];
			if (message.stopped) notes.push("(The learner stopped this answer here.)");
			if (message.error) notes.push("(This answer failed before it finished.)");
			const text = [message.text.trim(), ...notes].filter(Boolean).join("\n\n");
			turns.push({ role: "assistant", text: text || "(No answer was produced.)" });
		}
	});
	return turns;
}

/** Does the thread end in a question still waiting for an answer? */
export function sideThreadAwaitsAnswer(thread: SideChatThread): boolean {
	return thread.messages.at(-1)?.role === "user";
}
