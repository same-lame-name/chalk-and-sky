/**
 * Pure transcript reconciliation, window slicing, prefix verification (`#1652`),
 * and optimistic pending-submission preview builders extracted from `session-model.ts`.
 */
import {
	copyImmutableData,
	countPluginProblemSubmissions,
	pendingPluginQuestionOf,
	writeAheadDismissalConcludeIndex,
	type ChatInput,
	type LhMessage,
	type PluginProblemSnapshot,
	type PluginQuestionSnapshot,
} from "../../src/core/index.ts";
import { absorbed, type PendingSubmissionPreview, type SessionStatus } from "./session-types.ts";

function sameJson(left: unknown, right: unknown): boolean {
	try {
		return JSON.stringify(left) === JSON.stringify(right);
	} catch {
		return false;
	}
}

/** A mid-turn refresh cannot rewrite the prefix used as settlement evidence (`#1652`). */
export function hasUnchangedTranscriptPrefix(previous: readonly LhMessage[], record: readonly LhMessage[]): boolean {
	return previous.length <= record.length && previous.every((message, index) => sameJson(message, record[index]));
}

function payloadLanguageOf(payload: unknown): string | undefined {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
	const lang = (payload as Record<string, unknown>).language;
	return typeof lang === "string" && lang.trim() ? lang.trim() : undefined;
}

export function buildPendingSubmissionPreview(
	input: ChatInput,
	pluginPending: PluginQuestionSnapshot | undefined,
	pluginProblem: PluginProblemSnapshot | undefined,
	history: readonly LhMessage[],
): PendingSubmissionPreview | null {
	if (input.type === "plugin-question-answer" && pluginPending) {
		const language = payloadLanguageOf(pluginPending.input.payload);
		const code = typeof input.answer === "string" ? input.answer : undefined;
		const thinking = typeof input.thinking === "string" && input.thinking.trim() ? input.thinking : undefined;
		return Object.freeze({
			kind: "question",
			label: pluginPending.label,
			...(language ? { language } : {}),
			...(code !== undefined ? { code } : {}),
			...(thinking ? { thinking } : {}),
		});
	}
	if (input.type === "plugin-problem-submission" && pluginProblem) {
		const language = payloadLanguageOf(pluginProblem.input.payload);
		const code = typeof input.submission === "string" ? input.submission : undefined;
		const thinking = typeof input.thinking === "string" && input.thinking.trim() ? input.thinking : undefined;
		const attemptNumber = countPluginProblemSubmissions(history, pluginProblem.problemId) + 1;
		return Object.freeze({
			kind: "problem",
			label: pluginProblem.label,
			problemId: pluginProblem.problemId,
			attemptNumber,
			anchorKey: `${pluginProblem.problemId}:${attemptNumber}`,
			...(language ? { language } : {}),
			...(code !== undefined ? { code } : {}),
			...(thinking ? { thinking } : {}),
		});
	}
	return null;
}

export function sliceMessagesToCurrentWindow(
	base: readonly LhMessage[],
	record: LhMessage[],
	fallbackTailWindow = false,
): { messages: LhMessage[]; sliceOffset: number; matchedBoundary: boolean } {
	if (base.length === 0) return { messages: record, sliceOffset: 0, matchedBoundary: true };
	const firstBaseId = (base[0] as { id?: string }).id;
	if (!firstBaseId) return { messages: record, sliceOffset: 0, matchedBoundary: true };
	const startIdx = record.findIndex((m) => (m as { id?: string }).id === firstBaseId);
	if (startIdx >= 0) {
		return {
			messages: startIdx > 0 ? record.slice(startIdx) : record,
			sliceOffset: startIdx,
			matchedBoundary: true,
		};
	}
	// Boundary ID was replaced (e.g., compaction) — keep a bounded tail window
	// instead of silently dumping hundreds of earlier messages into the DOM.
	if (fallbackTailWindow) {
		const keepCount = Math.max(base.length, 40);
		if (record.length > keepCount) {
			const sliceOffset = record.length - keepCount;
			return { messages: record.slice(sliceOffset), sliceOffset, matchedBoundary: false };
		}
	}
	return { messages: record, sliceOffset: 0, matchedBoundary: false };
}

export function isPendingPreviewAdopted(
	preview: PendingSubmissionPreview,
	record: readonly LhMessage[],
): boolean {
	if (preview.kind === "problem" && preview.problemId && preview.attemptNumber !== undefined) {
		return countPluginProblemSubmissions(record, preview.problemId) >= preview.attemptNumber;
	}
	if (preview.kind === "question") {
		return pendingPluginQuestionOf(record) === undefined;
	}
	return true;
}

export interface AppendPlan {
	readonly kind: "full" | "prefix";
	readonly nextBase: LhMessage[];
	readonly nextTail: LhMessage[];
	readonly sliceOffset: number;
	readonly shouldUpdateAvailability: boolean;
	readonly clearPendingPreview: boolean;
}

export function computeAppendPlan(opts: {
	base: readonly LhMessage[];
	tail: readonly LhMessage[];
	statusValue: SessionStatus;
	record: LhMessage[];
	updateAvailability: boolean;
	pendingPreviewValue: PendingSubmissionPreview | null;
}): AppendPlan | null {
	const sliced = sliceMessagesToCurrentWindow(opts.base, opts.record, false);
	let record = sliced.messages;
	let shouldUpdateAvailability = opts.updateAvailability;
	const unsettled =
		opts.statusValue === "submitted" ||
		opts.statusValue === "streaming" ||
		opts.tail.some((m) => m.role === "assistant");
	if (unsettled) {
		if (!hasUnchangedTranscriptPrefix(opts.base, record)) return null;
		const writeAheadConclude = writeAheadDismissalConcludeIndex(record, opts.base.length);
		const firstSavedStep = record.findIndex(
			(message, index) => index >= opts.base.length && index !== writeAheadConclude && message.role === "assistant",
		);
		if (firstSavedStep >= 0) {
			record = record.slice(0, firstSavedStep);
			shouldUpdateAvailability = false;
		}
	}
	const copied = copyImmutableData(record);
	const recordIds = new Set(copied.map((m) => (m as { id?: string }).id));
	const baseAbsorbed = opts.base.some((m) => !recordIds.has((m as { id?: string }).id));
	if (baseAbsorbed) return null;
	const nextTail = opts.tail.filter((m) => !(typeof m.id === "string" && recordIds.has(m.id)) && !absorbed(m, copied));
	const clearPendingPreview = Boolean(
		opts.pendingPreviewValue && isPendingPreviewAdopted(opts.pendingPreviewValue, copied),
	);
	return {
		kind: unsettled ? "prefix" : "full",
		nextBase: copied,
		nextTail,
		sliceOffset: sliced.sliceOffset,
		shouldUpdateAvailability,
		clearPendingPreview,
	};
}
