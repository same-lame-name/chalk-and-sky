/**
 * SIDE-CHAT ANCHOR INTEGRITY (UI-WS3 Pillar 1 · LP1)
 *
 * Pure helpers for segment identity, anchor validation, full spoiler-free
 * anchored-segment capture, math-safe snippet formatting, and non-anchored
 * future open-marker sanitization. Browser-safe: zero React/DOM/Node IO.
 */

import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { SideChatAnchor } from "./contracts/chat.ts";
import type { LhMessage } from "./native-messages.ts";
import type { LhViewMessage, LhViewPart } from "./view.ts";
import {
	activeProblemOf,
	failedOutputCallIds,
	PRACTICE_PROBLEM_TOOL,
	pluginQuestionResultMatches,
	SEND_TO_USER_TOOL,
	sendToUserText,
	userFacingTextOf,
} from "./native-messages.ts";
import { citationsToReadableText } from "./citations.ts";
import { displayedOptionLetter, questionDisplayOptions } from "./question-core.ts";
import { QUESTION_TOOLS, toolQuestionKind } from "./pending.ts";
import { parseQuestionInput } from "./tool-parts.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { pluginProblemForCall, readPluginProblemSubmission } from "./plugin-problems.ts";

/** Each attached quote / anchor block is clipped to this many characters. */
export const SIDE_QUOTE_MAX_CHARS = 4_000;

/** Generic fallback used strictly when an anchored segment has zero prose and zero posed prompts. */
export const SIDE_ANCHOR_FALLBACK_TEXT = "This teaching segment and its associated question.";

export class SideChatInputError extends Error {}

const ANCHOR_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function clipAnchorText(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Saved occurrence authority, never a current plugin/tool-name guess. This
 * also prevents reused native IDs and unauthenticated results from splitting
 * the helper conversation or supplying another question's Thinking. */
export function sidePluginQuestions(messages: readonly LhMessage[]) {
	return messages.flatMap((message, messageIndex) =>
		message.role !== "assistant"
			? []
			: message.content.flatMap((block, contentIndex) => {
					if (block.type !== "toolCall") return [];
					const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);
					if (annotation.status === "absent") return [];
					const occurrence = {
						messageId: message.id,
						contentIndex,
						toolCallId: block.id,
						toolName: block.name,
					};
					const result = messages
						.slice(messageIndex + 1)
						.find((candidate) => pluginQuestionResultMatches(candidate, occurrence, annotation));
					return [{ annotation, occurrence, result }];
				}),
	);
}

/** Only a submission of the then-active saved plugin problem supplies common
 * Thinking. Opaque payload/submission/processing data is never rendered. */
export function sidePluginSubmission(messages: readonly LhMessage[], index: number) {
	const message = messages[index]!;
	if (message.role !== "custom" || message.customType !== "plugin-problem-submission") return null;
	const submission = readPluginProblemSubmission(message.details);
	if (!submission) return null;
	const problem = activeProblemOf(messages.slice(0, index))?.pluginProblem;
	return problem &&
		submission.problemId === problem.problemId &&
		submission.pluginId === problem.pluginId &&
		submission.typeId === problem.typeId &&
		submission.contractVersion === problem.contractVersion
		? submission
		: null;
}

/** One explanation and its check share a thread. Native assistant steps and
 * tool traffic do not create new segments; a real learner input does. Side
 * conversation markers are neutral and never split their own source segment. */
export function scanSideSegments(messages: readonly LhMessage[]) {
	const pluginResults = new Set(
		sidePluginQuestions(messages).flatMap((question) => (question.result ? [question.result] : [])),
	);
	let segment: string | null = null;
	const byMessage = new Map<string, string | null>();
	for (const [index, message] of messages.entries()) {
		if (
			message.role === "user" ||
			pluginResults.has(message) ||
			sidePluginSubmission(messages, index) ||
			(message.role === "toolResult" &&
				(QUESTION_TOOLS as readonly string[]).includes(message.toolName) &&
				!message.isError) ||
			(message.role === "custom" && ["practice-thinking", "practice-next"].includes(message.customType))
		) {
			segment = null;
		} else if (message.role === "assistant") {
			segment ??= message.id;
		}
		byMessage.set(message.id, segment);
	}
	return { byMessage, current: segment };
}

export function sideSegmentId(messages: readonly LhMessage[], sourceMessageId?: string): string | null {
	const segments = scanSideSegments(messages);
	return sourceMessageId ? segments.byMessage.get(sourceMessageId) ?? null : segments.current;
}

/** Native answer results do not break the continuous assistant view group.
 * Put one quiet entry at each segment boundary within that group, not merely
 * one at the group's end. The final entry is keyed by parts.length.
 *
 * Initiative 19 (chronological-contract.md §2 Law 5.4): emit an entry ONLY when
 * a segment carries substantive teacher prose, a practice problem statement, a
 * non-streaming plugin question, an ANSWERED conceptual check (quiz/probe/explain/
 * recall), or already-saved side notes (`savedSegmentIds`). Never emit an orphan
 * `?` button beneath `ask_user_question` or on pending zero-prose open-dock turns. */
export function sideEntryPoints(
	messages: readonly LhMessage[],
	view: readonly LhViewMessage[],
	savedSegmentIds?: ReadonlySet<string>,
): ReadonlyMap<string, ReadonlyMap<number, string>> {
	const { byMessage } = scanSideSegments(messages);
	const isConceptualQuestion = (toolName: string) =>
		toolName !== "ask_user_question" && (QUESTION_TOOLS as readonly string[]).includes(toolName);
	const forParts = (parts: readonly LhViewPart[]) => {
		const entries = new Map<number, string>();
		let source: string | null = null;
		let visible = false;
		const emit = (atIndex: number) => {
			if (!source || source.startsWith("c_")) return;
			if (visible || savedSegmentIds?.has(source)) entries.set(atIndex, source);
		};
		for (const [index, part] of parts.entries()) {
			if (part.type === "step-start") {
				const next = byMessage.get(part.sourceMessageId ?? "") ?? null;
				if (next !== source) {
					emit(index);
					source = next;
					visible = false;
				}
			}
			visible ||=
				(part.type === "text" && !!part.text?.trim()) ||
				(!!part.pluginQuestion && part.state !== "input-streaming") ||
				!!part.pluginProblem ||
				part.type === "tool-problem" ||
				(part.type.startsWith("tool-") &&
					part.state === "output-available" &&
					isConceptualQuestion(part.type.slice(5)));
		}
		emit(parts.length);
		return entries;
	};
	const result = new Map<string, Map<number, string>>();
	const lastOwnerBySegment = new Map<string, { messageId: string; atIndex: number }>();
	for (const message of view) {
		if (message.role !== "assistant") continue;
		const entries = forParts(message.parts);
		for (const [atIndex, segmentId] of entries) {
			const prev = lastOwnerBySegment.get(segmentId);
			if (prev) {
				result.get(prev.messageId)?.delete(prev.atIndex);
			}
			lastOwnerBySegment.set(segmentId, { messageId: message.id, atIndex });
		}
		result.set(message.id, entries);
	}
	return result;
}

/** Validate the anchor shape; the server separately checks it points at
 *  real teacher prose in the record. */
export function parseSideAnchor(raw: unknown): SideChatAnchor {
	if (!raw || typeof raw !== "object") throw new SideChatInputError("anchor must be an object");
	const a = raw as Record<string, unknown>;
	if (typeof a.messageId !== "string" || !ANCHOR_ID_RE.test(a.messageId)) {
		throw new SideChatInputError("anchor.messageId is invalid");
	}
	if (typeof a.partId !== "string" || !a.partId.startsWith(`${a.messageId}-t`)) {
		throw new SideChatInputError("anchor.partId must belong to anchor.messageId");
	}
	if (typeof a.blockIndex !== "number" || !Number.isSafeInteger(a.blockIndex) || a.blockIndex < 0) {
		throw new SideChatInputError("anchor.blockIndex must be a non-negative integer");
	}
	if (typeof a.blockText !== "string" || !a.blockText.trim()) {
		throw new SideChatInputError("anchor.blockText must be non-empty");
	}
	return {
		messageId: a.messageId,
		partId: a.partId,
		blockIndex: a.blockIndex,
		blockText: clipAnchorText(a.blockText, SIDE_QUOTE_MAX_CHARS),
	};
}

/** How many `-t<n>` text parts projectView mints for this message: every
 *  text block (empty ones too), plus delivered send_to_user prose — the
 *  exact numbering rule of view.ts, so anchors agree with the rendering. */
export function textPartCount(assistant: AssistantMessage, failedOutputs: ReadonlySet<string>): number {
	const failedGeneration = assistant.stopReason === "error" || assistant.stopReason === "aborted";
	let n = 0;
	for (const block of assistant.content) {
		if (block.type === "text") n++;
		else if (block.type === "toolCall" && block.name === SEND_TO_USER_TOOL) {
			if (failedGeneration || failedOutputs.has(block.id)) continue;
			if (sendToUserText(block) !== undefined) n++;
		}
	}
	return n;
}

/** Is `partId` real, settled teacher prose in this record? The anchor's
 *  message must be a non-failed assistant message with that text part. */
export function anchorPointsAtProse(messages: readonly LhMessage[], anchor: SideChatAnchor): boolean {
	const message = messages.find((m) => m.id === anchor.messageId);
	if (!message || message.role !== "assistant") return false;
	const assistant = message as AssistantMessage;
	if (assistant.stopReason === "pending") return false;
	const suffix = anchor.partId.slice(`${anchor.messageId}-t`.length);
	if (!/^\d+$/.test(suffix)) return false;
	return Number(suffix) < textPartCount(assistant, failedOutputCallIds(messages));
}

function posedCheckBlock(tool: string, input: unknown, toolCallId: string): string | null {
	if (!input || typeof input !== "object") return null;
	const args = input as Record<string, unknown>;
	const question = typeof args.question === "string" ? args.question.trim() : "";
	if (!question) return null;
	const lines: string[] = [question];
	const details = typeof args.details === "string" ? args.details.trim() : "";
	if (details) lines.push(details);
	if (tool !== "explain" && tool !== "recall") {
		const parsed = parseQuestionInput(tool, input);
		if (parsed && "options" in parsed) {
			const { options, optionOrder } = questionDisplayOptions(
				parsed.options,
				toolQuestionKind(tool),
				parsed.multiSelect === true,
				toolCallId,
			);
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

/**
 * Capture the complete spoiler-free learner-visible material of an anchored
 * teaching segment across ALL assistant messages belonging to `segmentId`:
 * teacher prose, posed practice problem statements (built-in & plugin), and
 * posed check prompts/options — strictly omitting model solutions, rubrics,
 * decision points, answer keys, and explanations.
 */
export function buildSideAnchorBlockText(
	messages: readonly LhMessage[],
	segmentId: string,
	maxChars = SIDE_QUOTE_MAX_CHARS,
): string {
	const { byMessage } = scanSideSegments(messages);
	const failedOutputs = failedOutputCallIds(messages);
	const blocks: string[] = [];

	for (const message of messages) {
		if (byMessage.get(message.id) !== segmentId || message.role !== "assistant") continue;
		const assistant = message as AssistantMessage;

		for (const text of userFacingTextOf(assistant.content, failedOutputs)) {
			const trimmed = text.trim();
			if (trimmed) blocks.push(trimmed);
		}

		for (const [contentIndex, block] of assistant.content.entries()) {
			if (block.type !== "toolCall" || failedOutputs.has(block.id)) continue;

			if (block.name === PRACTICE_PROBLEM_TOOL) {
				const args = block.arguments as { title?: unknown; statement?: unknown } | undefined;
				const title = typeof args?.title === "string" ? args.title.trim() : "";
				const statement = typeof args?.statement === "string" ? args.statement.trim() : "";
				if (statement) {
					blocks.push(title ? `${title}\n\n${statement}` : statement);
				}
				continue;
			}

			const pluginProblem = pluginProblemForCall(messages, {
				messageId: message.id,
				contentIndex,
				toolCallId: block.id,
				toolName: block.name,
			});
			if (pluginProblem) {
				const title = typeof pluginProblem.input.title === "string" ? pluginProblem.input.title.trim() : "";
				const statement = typeof pluginProblem.input.statement === "string" ? pluginProblem.input.statement.trim() : "";
				if (statement) {
					blocks.push(title ? `${title}\n\n${statement}` : statement);
				}
				continue;
			}

			if ((QUESTION_TOOLS as readonly string[]).includes(block.name)) {
				const posed = posedCheckBlock(block.name, block.arguments, block.id);
				if (posed) blocks.push(posed);
				continue;
			}

			const pluginQuestion = readPluginQuestionMessageAnnotation(assistant, contentIndex);
			if (pluginQuestion.status === "posed") {
				const question = pluginQuestion.snapshot.input.question.trim();
				if (question) blocks.push(question);
			}
		}
	}

	const readable = citationsToReadableText(blocks.join("\n\n")).trim();
	if (!readable) return SIDE_ANCHOR_FALLBACK_TEXT;
	return clipAnchorText(readable, maxChars);
}

/**
 * Format a compact single-line snippet of an anchored passage, stripping
 * leading markdown heading markers and truncating safely outside `$...$` /
 * `$$...$$` math spans so KaTeX delimiters are never split mid-formula.
 */
export function formatSideAnchorSnippet(blockText: string, maxChars = 110): string {
	const collapsed = blockText
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!collapsed) return "";
	if (collapsed.length <= maxChars) return collapsed;

	const limit = Math.max(1, maxChars - 1);
	let cut = limit;

	// Scan math delimiters up to `limit` so we never slice inside `$...$` or `$$...$$`.
	let openStart = -1;
	let openDelimLen = 0;
	for (let i = 0; i < limit; i++) {
		const ch = collapsed[i];
		if (ch === "\\" && i + 1 < collapsed.length) {
			i++;
			continue;
		}
		if (ch !== "$") continue;
		const isDouble = collapsed[i + 1] === "$";
		const delimLen = isDouble ? 2 : 1;
		if (openStart < 0) {
			openStart = i;
			openDelimLen = delimLen;
		} else if (delimLen === openDelimLen) {
			openStart = -1;
			openDelimLen = 0;
		}
		if (isDouble) i++;
	}

	if (openStart > 0) {
		cut = openStart;
	} else if (openStart === 0) {
		// Math starts at index 0 — prefer the closing delimiter if reasonably close,
		// otherwise fall back to clean word boundary outside math.
		const closeIdx = collapsed.indexOf(openDelimLen === 2 ? "$$" : "$", openDelimLen);
		if (closeIdx > 0 && closeIdx + openDelimLen <= maxChars + 32) {
			cut = closeIdx + openDelimLen;
			if (cut >= collapsed.length) return collapsed;
		}
	}

	if (openStart < 0) {
		const lastSpace = collapsed.lastIndexOf(" ", cut);
		if (lastSpace >= Math.floor(cut * 0.5)) {
			cut = lastSpace;
		}
	}

	const trimmed = collapsed.slice(0, cut).trimEnd();
	return trimmed ? `${trimmed}…` : `${collapsed.slice(0, limit).trimEnd()}…`;
}

/**
 * Neutralize present-tense "working on it now" / "has not answered it yet"
 * headings on non-anchored future turns inside `<lesson_update>` so a later
 * open check/problem never hijacks an earlier anchored side thread while
 * keeping its answer key / solution 100% spoiler-sealed.
 */
export function stripFutureOpenMarkers(deltaText: string): string {
	return deltaText
		.replaceAll(
			"### OPEN problem — the learner is working on it now (its solution is hidden from you)",
			"### Later open problem (solution hidden — background context only)",
		)
		.replaceAll(
			"### OPEN question — the learner has not answered it yet (its answer key is hidden from you)",
			"### Later open question (answer key hidden — background context only)",
		);
}
