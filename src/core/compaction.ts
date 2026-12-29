/**
 * COMPACTION (owner round 14, 2026-10-05): the context-fitting mechanic,
 * with a bounded local port of Pi coding-agent 1.4.0 cutoff selection.
 * No coding-agent dependency. See docs/compaction-accounting.md for the
 * behavior boundary, native golden fixtures, and upstream MIT notice.
 *
 * THE CONTRACT: full history stays persisted in the record — extraction
 * and the user's transcript keep reading everything. A compaction marker
 * (LhMarkerMessage, customType "compaction") carries a summary plus the
 * cut (firstKeptMessageId); toLlmMessages — the ONE model-facing seam —
 * projects [summary] + [messages from the cut onward] on every request.
 * The live agent never holds dropped messages because every run is built
 * fresh from the record: question/problem poses terminate their runs, so
 * the "user is thinking" pause is always a BETWEEN-RUNS window —
 * compaction kicks at turn settle (running during the pause) and every
 * turn start awaits the gate. No mid-run surgery exists.
 *
 * Trigger threshold (owner ruling): effective = min(settings threshold,
 * model contextWindow − 16k reserve). Defaults: threshold 150k, kept
 * tail ~20k recent tokens (pi's defaults, owner-approved). Token
 * estimation follows pi's law (2026-10-05 incident fix): anchor on the
 * provider-reported usage of the last assistant message, chars/4 only
 * for messages appended after that anchor; the heuristic alone runs
 * only when no usage exists yet.
 *
 * Summary content (owner's three requirements + continuity): the
 * learner's understanding and its EVOLUTION (quiz outcomes, confidence,
 * misconceptions — a detailed picture of what the user knows), the
 * teaching arc / session progression, and the plan dependency tree
 * VERBATIM (from record.tree — the plan_init tool result may fall before
 * the cut, so the marker re-injects it). Plus the current moment (any
 * pending question/problem and the immediate next step) so the post-cut
 * model can continue mid-thought.
 */

import { citationsToReadableText } from "./citations.ts";
import type { PlanTree } from "./contracts/plan.ts";
import {
	derivePlanStatusesLh,
	derivedNodeStatus,
	evaluatePlanCompletion,
	formatPlanMapStatusLine,
} from "./contracts/plan.ts";
import { COMPACTED_HISTORY_HEADER } from "./contracts/chat.ts";
import type { LhMessage, LhMarkerMessage, CurriculumContextMarkerDetails } from "./native-messages.ts";
import { newMessageId } from "./native-messages.ts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Model, ToolResultMessage, SystemMessage } from "@earendil-works/pi-ai";

// ─── constants (the tunables, owner-approved) ────────────────────────────────

/** Kept-recent tail budget (pi's default, owner-approved 2026-10-05):
 * ~20k tokens of verbatim recent transcript always ride after the
 * summary — recency is cheap insurance against summary loss. */
export const KEEP_RECENT_TOKENS = 20_000;

/** The reserve subtracted from the model's contextWindow when the window
 * (not the user's threshold) is the binding constraint (pi's default). */
export const COMPACTION_RESERVE_TOKENS = 16_384;

/** Factory default for the settings threshold (owner ruling: 150k). */
export const DEFAULT_COMPACTION_THRESHOLD_TOKENS = 150_000;

/** Tool-result truncation when serializing the span for the summarizer
 * (pi's mirror: long job/research results don't need verbatim inclusion
 * in the SUMMARY INPUT — the kept tail carries them whole). */
const SUMMARY_TOOL_RESULT_TRUNCATE = 2_000;

// ─── token estimation (pi's law: usage-anchored, chars/4 only for the tail) ─

/** Context tokens from a provider-reported usage block — the most honest
 * measure of "what the last request actually carried." Mirrors pi's
 * calculateContextTokens. */
export function calculateContextTokens(usage: {
	totalTokens?: number;
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}): number {
	return (
		usage.totalTokens ||
		(usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0)
	);
}

/** Pi 1.4.0's heuristic: text + thinking + toolCall name/args for
 * assistants, content text plus a fixed image allowance for other roles. NEVER JSON.stringify of the
 * whole message — record scaffolding (ids, usage, responseId, app-side
 * details, escaped quotes/backslashes) inflates ~3x (measured on the
 * 2026-10-05 relational-databases incident: 84k estimated vs ~30k real).
 * Supplying a model opts into the same-model Responses output-usage floor;
 * omitting it preserves the original heuristic. */
export function estimateMessageTokens(message: LhMessage | AgentMessage, model?: Model<Api>): number {
	const content: unknown = (message as { content?: unknown }).content;
	let chars = 0;
	if ((message as { role?: string }).role === "assistant") {
		let hasSignedThinking = false;
		for (const block of (Array.isArray(content) ? content : []) as Array<{
			type: string;
			text?: string;
			thinking?: string;
			thinkingSignature?: string;
			name?: string;
			arguments?: unknown;
		}>) {
			if (block.type === "text") chars += block.text?.length ?? 0;
			else if (block.type === "thinking") {
				chars += block.thinking?.length ?? 0;
				hasSignedThinking ||= typeof block.thinkingSignature === "string" && block.thinkingSignature.length > 0;
			} else if (block.type === "toolCall") chars += (block.name?.length ?? 0) + JSON.stringify(block.arguments ?? {}).length;
		}
		const assistant = message as AssistantMessage;
		const output = assistant.usage?.output;
		// Same-model Responses replay includes opaque reasoning. Charge the response's
		// output once, not its ciphertext length or its context-wide input/total usage.
		// ponytail: output usage is a replay-size proxy; exact sizing needs provider counts.
		if (model?.api === "openai-responses" && assistant.api === model.api &&
			assistant.provider === model.provider && assistant.model === model.id && hasSignedThinking &&
			assistant.stopReason !== "error" && assistant.stopReason !== "aborted" &&
			typeof output === "number" && Number.isSafeInteger(output) && output > 0) {
			return Math.max(Math.ceil(chars / 4), output);
		}
	} else {
		chars += textCharsOfContent(content);
		if (message.role === "custom") {
			chars += detailImageCharsOf(message as LhMarkerMessage);
		}
		if (message.role === "system") {
			const system = message as SystemMessage;
			for (const section of Object.values(system.sections ?? {})) chars += section?.length ?? 0;
			if (system.toolsAdded) chars += JSON.stringify(system.toolsAdded).length;
		}
	}
	return Math.ceil(chars / 4);
}

// Pi coding-agent 1.4.0 estimateTokens: fixed image allowance, NOT a
// measurement of encrypted reasoning or actual provider vision tokens.
const ESTIMATED_IMAGE_CHARS = 4_800;

function countDetailImages(details: unknown): number {
	if (!details || typeof details !== "object" || Array.isArray(details)) return 0;
	const images = (details as { images?: unknown }).images;
	if (!images) return 0;
	if (Array.isArray(images)) return images.length;
	if (typeof images === "object") {
		let total = 0;
		for (const val of Object.values(images as Record<string, unknown>)) {
			if (Array.isArray(val)) total += val.length;
		}
		return total;
	}
	return 0;
}

function detailImageCharsOf(marker: LhMarkerMessage): number {
	if (marker.customType !== "practice-thinking" && marker.customType !== "plugin-problem-submission") {
		return 0;
	}
	return countDetailImages(marker.details) * ESTIMATED_IMAGE_CHARS;
}
function textCharsOfContent(content: unknown): number {
	if (typeof content === "string") return content.length;
	if (!Array.isArray(content)) return 0;
	let chars = 0;
	for (const block of content as Array<string | { type?: string; text?: string }>) {
		if (typeof block === "string") chars += block.length;
		else if (block?.type === "image") chars += ESTIMATED_IMAGE_CHARS;
		else if (block?.type === "text") chars += block.text?.length ?? 0;
	}
	return chars;
}

/** Historical & transport defense-in-depth for pre-WS-6 Antigravity multi-step
 *  RPC sums: count the anchor plus immediately-preceding zero-usage Antigravity
 *  assistant tool-call steps inside the same open `session/prompt` RPC. */
function inferPrecedingZeroUsageAcpSpan(
	messages: readonly (LhMessage | AgentMessage)[],
	anchorIndex: number,
): number {
	const anchored = messages[anchorIndex] as AssistantMessage | undefined;
	if (!anchored || anchored.role !== "assistant" || anchored.provider !== "antigravity") return 1;
	let span = 1;
	for (let i = anchorIndex - 1; i >= 0; i--) {
		const m = messages[i]!;
		const role = (m as { role?: string }).role;
		if (role === "toolResult") continue;
		if (role === "custom") {
			const ct = (m as LhMarkerMessage).customType;
			if (ct === "compaction") break;
			if (ct === "plan-block" || ct === "side-question" || ct === "side-question-told" || ct === "curriculum-delta") {
				continue;
			}
			break;
		}
		if (role === "assistant") {
			const a = m as AssistantMessage & Pick<LhMessage, "acpContextTokens">;
			if (a.stopReason === "aborted" || a.stopReason === "error") continue;
			if (a.provider !== "antigravity") break;
			const hasUsage = calculateContextTokens((a.usage ?? {}) as Parameters<typeof calculateContextTokens>[0]) > 0;
			const hasToolCall = Array.isArray(a.content) && a.content.some((b) => b.type === "toolCall");
			if (!hasUsage && hasToolCall) {
				span++;
				continue;
			}
			break;
		}
		break;
	}
	return span;
}

/** The newest assistant message carrying VALID provider-reported usage
 * (pi's rule: skip aborted/error messages and all-zero usage — they carry no
 * truth about the wire, UNLESS an admitted ACP step carries `acpContextTokens > 0`).
 * The scan STOPS at the newest compaction marker: usage captured before a
 * compaction described the pre-cut context — the next request carries the
 * summary + kept tail instead, so pre-marker usage is not a valid anchor. */
export function lastAssistantUsageIndex(
	messages: readonly (LhMessage | AgentMessage)[],
): number | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role === "custom" && (m as LhMarkerMessage).customType === "compaction") return null;
		if ((m as { role?: string }).role !== "assistant") continue;
		const a = m as AssistantMessage & Pick<LhMessage, "acpContextTokens"> & { stopReason?: string };
		if (a.stopReason === "aborted" || a.stopReason === "error") continue;
		if (typeof a.acpContextTokens === "number" && Number.isFinite(a.acpContextTokens) && a.acpContextTokens > 0) {
			return i;
		}
		if (calculateContextTokens((a.usage ?? {}) as Parameters<typeof calculateContextTokens>[0]) === 0) continue;
		return i;
	}
	return null;
}

export interface ContextTokenEstimate {
	/** The estimate the trigger should compare against the threshold. */
	tokens: number;
	/** Provider-reported tokens from the usage anchor (0 when unanchored). */
	usageTokens: number;
	/** chars/4-estimated tokens after the anchor (or everything, unanchored),
	 *  with an optional reasoning floor when a model is supplied. */
	trailingTokens: number;
	/** Index of the usage anchor, or null (diagnostics). */
	lastUsageIndex: number | null;
}

/** THE trigger estimator (pi's estimateContextTokens): anchor on the last
 * assistant usage the provider reported — prompt, tools, tokenizer
 * density and all — and chars/4-estimate ONLY what was appended after
 * it (with an optional reasoning floor). Never re-estimate history the provider already
 * counted (the relational-databases bug: full-record JSON.stringify/4
 * tripled the true context and fired a 30k session at an 80k threshold). */
export function estimateContextTokens(
	messages: readonly (LhMessage | AgentMessage)[],
	model?: Model<Api>,
): ContextTokenEstimate {
	const anchor = lastAssistantUsageIndex(messages);
	if (anchor === null) {
		let trailing = 0;
		for (const m of messages) trailing += estimateMessageTokens(m, model);
		return { tokens: trailing, usageTokens: 0, trailingTokens: trailing, lastUsageIndex: null };
	}
	const anchored = messages[anchor]! as AssistantMessage & Pick<LhMessage, "acpContextTokens" | "acpUsageStepSpan">;
	let usageTokens: number;
	if (
		typeof anchored.acpContextTokens === "number" &&
		Number.isFinite(anchored.acpContextTokens) &&
		anchored.acpContextTokens > 0
	) {
		usageTokens = anchored.acpContextTokens;
	} else {
		const rawTokens = calculateContextTokens(anchored.usage as Parameters<typeof calculateContextTokens>[0]);
		const inferredSpan = anchored.acpUsageStepSpan ?? inferPrecedingZeroUsageAcpSpan(messages, anchor);
		if (inferredSpan > 1 && anchored.provider === "antigravity") {
			const promptSum = (anchored.usage.input ?? 0) + (anchored.usage.cacheRead ?? 0) + (anchored.usage.cacheWrite ?? 0);
			usageTokens = promptSum > 0 ? Math.round(promptSum / inferredSpan) + (anchored.usage.output ?? 0) : rawTokens;
		} else {
			usageTokens = rawTokens;
		}
	}
	let trailing = 0;
	for (let i = anchor + 1; i < messages.length; i++) trailing += estimateMessageTokens(messages[i]!, model);
	return { tokens: usageTokens + trailing, usageTokens, trailingTokens: trailing, lastUsageIndex: anchor };
}

/** Estimate a whole message list, including replayable reasoning when a model is supplied. */
export function estimateTokens(messages: readonly (LhMessage | AgentMessage)[], model?: Model<Api>): number {
	let total = 0;
	for (const m of messages) total += estimateMessageTokens(m, model);
	return total;
}

// ─── the cut walk ────────────────────────────────────────────────────────────

/** Ignore incomplete generations when choosing and sizing a new cut.
 * Pi's provider conversion skips them, and Retry can omit eligible errors
 * from its temporary prefix. This does not change any provider's replay. */
function isFailedAssistant(message: LhMessage): boolean {
	return message.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted");
}

/** Model-visible entry adapter for the local Pi 1.4.0 cutoff port.
 * Compaction entries are boundaries, not ordinary cut candidates; UI-only
 * markers have no context, just like native metadata entries.
 * Failed/aborted assistants remain non-null here so the backward metadata
 * sweep stops before walking onto them. */
function cutMessage(message: LhMessage): LhMessage | null {
	if (message.role !== "custom") return message;
	if (["compaction", "plan-block", "problem-dismissed", "curriculum-context", "graph-context", "curriculum-delta"].includes(message.customType)) return null;
	if (message.customType === "side-question" && !message.content) return null; // an empty marker has no model-visible text
	return message;
}

/** Local port of pi-coding-agent 1.4.0 findCutPoint (MIT).
 * Walk backwards to >= budget, then choose the nearest valid cut AT OR
 * AFTER that entry. If oversized trailing results exhaust the budget,
 * retain their preceding assistant call, not the entire session.
 * No encrypted-signature sizing and no exact retained-token guarantee.
 * Returns the first kept record index; a zero/no-progress cut drops nothing.
 * Keep this and estimateMessageTokens aligned deliberately when upgrading Pi.
 */
export function compactionCutIndex(messages: readonly LhMessage[], keepRecentTokens = KEEP_RECENT_TOKENS, model?: Model<Api>): number {
	const previous = activeCompactionOf(messages);
	const previousKept = previous ? keptIndexFor(messages, previous) : -1;
	const start = Math.max(0, previousKept);
	const points: number[] = [];
	for (let i = start; i < messages.length; i++) {
		const message = cutMessage(messages[i]!);
		if (message && !isFailedAssistant(message) && (message.role === "user" || message.role === "assistant" || message.role === "custom")) points.push(i);
	}
	if (!points.length) return start;
	let cut = points[0]!;
	let accumulated = 0;
	for (let i = messages.length - 1; i >= start; i--) {
		const message = cutMessage(messages[i]!);
		if (!message || isFailedAssistant(message)) continue;
		const tokens = estimateMessageTokens(message, model);
		if (tokens === 0) continue;
		accumulated += tokens;
		if (accumulated >= keepRecentTokens) {
			cut = points.find((candidate) => candidate >= i) ?? points.at(-1)!;
			break;
		}
	}
	// Native entries preserve adjacent non-context metadata, but never walk
	// backwards across a previous compaction entry.
	while (cut > start) {
		const before = messages[cut - 1]!;
		if ((before.role === "custom" && before.customType === "compaction") || cutMessage(before)) break;
		cut--;
	}
	return cut;
}

// ─── the marker ──────────────────────────────────────────────────────────────

/** The compaction marker's details (UI payload — never model-visible;
 * the model sees content, the header + summary). */
export interface CompactionDetails {
	/** Record id of the first KEPT message: the projection renders the
	 * summary, then everything from this message onward. */
	firstKeptMessageId: string;
	/** The estimated context tokens that triggered this compaction
	 * (provenance for the divider's tooltip/dialog). */
	tokensBefore: number;
	/** provider:id of the model that wrote the summary (the session's
	 * own model — owner ruling; provenance, never a routing input). */
	model?: string;
	/** ISO timestamp of the compaction moment. */
	at: string;
	/** Refreshed live curriculum context computed at compaction time (WS-3),
	 * replacing stale Turn-0 `curriculum-context` snapshots and superseding
	 * earlier `curriculum-delta` markers. */
	refreshedCurriculumContext?: {
		readonly content: string;
		readonly details: CurriculumContextMarkerDetails;
	};
	/** Refreshed live Sky picks context computed at compaction time (WS-5 P-20),
	 * canonicalizing merged aliases and dropping deleted stars while keeping
	 * standalone Practice target `[sky:<id>]` propositions pinned across cuts. */
	refreshedGraphContext?: string;
}

/** Build the compaction marker. Content is the FULL model-facing text
 * (header + summary — single-sourced header); the marker rides the
 * record at the compaction MOMENT (near the transcript end), while the
 * cut it names sits deep in history: the UI renders both places. */
export function newCompactionMarker(summary: string, details: CompactionDetails): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "compaction",
		content: `${COMPACTED_HISTORY_HEADER}\n\n${summary.trim()}`,
		display: true,
		details,
		timestamp: Date.now(),
	};
}

/** The ACTIVE compaction marker: the newest one with a retained-message
 * id. Its summary supersedes older markers even when their stored
 * positions remain inside its retained tail. */
export function activeCompactionOf(messages: readonly LhMessage[]): (LhMarkerMessage & { details: CompactionDetails }) | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role !== "custom") continue;
		const marker = m as LhMarkerMessage;
		if (marker.customType === "compaction") {
			const details = marker.details as Partial<CompactionDetails> | null | undefined;
			if (typeof details?.firstKeptMessageId === "string") {
				return marker as LhMarkerMessage & { details: CompactionDetails };
			}
		}
	}
	return null;
}

/** The index of the first KEPT message, or -1 when the record's active
 * marker names an id that no longer exists (corrupt/foreign) — callers
 * fall back to rendering everything (honest degradation, never throw). */
export function keptIndexFor(messages: readonly LhMessage[], marker: LhMarkerMessage & { details: CompactionDetails }): number {
	const id = marker.details.firstKeptMessageId;
	for (let i = 0; i < messages.length; i++) {
		if (messages[i]!.id === id) return i;
	}
	return -1;
}

// ─── the summarizer input (pi's mirror: labeled text, truncated results) ─────

function userContentToSummaryText(content: unknown): string {
	if (typeof content === "string") return citationsToReadableText(content);
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	let imageCount = 0;
	for (const block of content as Array<string | { type?: string; text?: string; mimeType?: string }>) {
		if (typeof block === "string") {
			if (block) parts.push(citationsToReadableText(block));
		} else if (block?.type === "text" && typeof block.text === "string" && block.text) {
			parts.push(citationsToReadableText(block.text));
		} else if (block?.type === "image") {
			imageCount++;
			const mime = typeof block.mimeType === "string" && block.mimeType ? ` (${block.mimeType})` : "";
			parts.push(`[Learner sketch/image #${imageCount}${mime}]`);
		}
	}
	return parts.join("\n");
}

function truncateSummaryText(text: string, limit = SUMMARY_TOOL_RESULT_TRUNCATE): string {
	return text.length > limit ? `${text.slice(0, limit)}…[truncated]` : text;
}

/**
 * Bound large JSON values inside `plugin-problem-submission` markers for the
 * compaction summarizer without dropping structured verdict/status fields.
 */
function truncateSummaryJson(value: unknown, depth = 0): unknown {
	if (typeof value === "string") {
		return truncateSummaryText(value, depth === 0 ? SUMMARY_TOOL_RESULT_TRUNCATE : 600);
	}
	if (value === null || typeof value !== "object") return value;
	if (depth >= 4) return "[nested]";
	if (Array.isArray(value)) {
		const slice = value.slice(0, 12).map((item) => truncateSummaryJson(item, depth + 1));
		if (value.length > 12) slice.push(`…[${value.length - 12} more]`);
		return slice;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		if (k === "images") continue;
		out[k] = truncateSummaryJson(v, depth + 1);
	}
	return out;
}

const DIAGRAM_FENCE_RE = /```(?:tikz|abc|smiles|mermaid)\b[\s\S]*?```/gi;

function compactAssistantProseForSummary(text: string): string {
	return text.replace(DIAGRAM_FENCE_RE, (block) => {
		if (block.length <= 400) return block;
		const lang = /^```(\w+)/i.exec(block)?.[1] ?? "diagram";
		return `[${lang} diagram omitted (${block.length} chars)]`;
	});
}

function serializePluginProblemSubmissionForSummary(marker: LhMarkerMessage): string {
	const details = marker.details as Record<string, unknown> | null | undefined;
	if (details && typeof details === "object" && !Array.isArray(details) && details.kind === "plugin-problem-submission") {
		const summary: Record<string, unknown> = {};
		if ("submission" in details) summary.submission = truncateSummaryJson(details.submission, 1);
		if (typeof details.thinking === "string" && details.thinking.trim()) {
			summary.thinking = truncateSummaryText(citationsToReadableText(details.thinking), 800);
		}
		const imgCount = countDetailImages(details);
		if (imgCount > 0) summary.images = `[${imgCount} attached image(s)]`;
		if ("processing" in details && details.processing !== undefined) {
			summary.processing = truncateSummaryJson(details.processing, 1);
		}
		return truncateSummaryText(JSON.stringify(summary), SUMMARY_TOOL_RESULT_TRUNCATE);
	}
	return truncateSummaryText(marker.content, SUMMARY_TOOL_RESULT_TRUNCATE);
}

function serializeToolResultForSummary(result: ToolResultMessage): string {
	// Preserve structured grading/verdict fields (e.g. coding_question) before truncating learner code!
	const details = (result as { details?: unknown }).details;
	if (details && typeof details === "object" && !Array.isArray(details)) {
		const rec = details as Record<string, unknown>;
		if ("grading" in rec && rec.grading !== undefined) {
			const structured: Record<string, unknown> = {};
			if ("answer" in rec) structured.answer = truncateSummaryJson(rec.answer, 1);
			if (typeof rec.thinking === "string" && rec.thinking.trim()) {
				structured.thinking = truncateSummaryText(citationsToReadableText(rec.thinking), 500);
			}
			structured.grading = truncateSummaryJson(rec.grading, 1);
			return truncateSummaryText(JSON.stringify(structured), SUMMARY_TOOL_RESULT_TRUNCATE);
		}
	}
	const text = result.content
		.map((c) => {
			if (c.type === "text") return c.text;
			if (c.type === "image") return `[Image attachment: ${c.mimeType}]`;
			return JSON.stringify(c);
		})
		.join("\n");
	const detailImgCount = countDetailImages(details);
	const suffix = detailImgCount > 0 && !/image|sketch/i.test(text) ? `\n[${detailImgCount} learner sketch/image(s) submitted]` : "";
	return truncateSummaryText(text + suffix);
}

/** Serialize a message span as labeled text for the summarizer. Tool
 * results truncate at ~2k chars (preserving structured grading payloads),
 * and oversized toolCall arguments / subagent steers / tikz blocks are bounded. */
export function serializeForSummary(messages: readonly LhMessage[]): string {
	const lines: string[] = [];
	for (const m of messages) {
		const role = (m as { role?: string }).role;
		if (role === "user") {
			lines.push(`[LEARNER] ${userContentToSummaryText((m as { content?: unknown }).content)}`);
		} else if (role === "assistant") {
			const assistant = m as AssistantMessage;
			const blocks: string[] = [];
			for (const b of assistant.content) {
				if (b.type === "text") blocks.push(compactAssistantProseForSummary(b.text));
				else if (b.type === "toolCall") {
					const boundedArgs = truncateSummaryJson(b.arguments ?? {}, 0);
					blocks.push(`(tool call ${b.name}: ${truncateSummaryText(JSON.stringify(boundedArgs), 1_600)})`);
				}
			}
			if (blocks.length > 0) lines.push(`[TUTOR] ${blocks.join("\n")}`);
		} else if (role === "toolResult") {
			const result = m as ToolResultMessage;
			lines.push(
				`[RESULT for ${result.toolName}${result.isError ? " (error)" : ""}] ${serializeToolResultForSummary(result)}`,
			);
		} else if (role === "custom") {
			const marker = m as LhMarkerMessage;
			if (marker.customType === "plan-block") continue; // UI-only
			if (marker.customType === "side-question" && !marker.content) continue;
			if (marker.customType === "curriculum-context") {
				lines.push(`[SYSTEM NOTE] [Curriculum context pinned automatically]`);
			} else if (marker.customType === "graph-context") {
				lines.push(`[SYSTEM NOTE] [Selected Sky context pinned automatically]`);
			} else if (marker.customType === "curriculum-delta") {
				lines.push(`[SYSTEM NOTE — Curriculum update applied] ${truncateSummaryText(marker.content, 1_200)}`);
			} else if (marker.customType === "side-question") {
				lines.push(`[LEARNER–HELPER CONVERSATION] ${truncateSummaryText(citationsToReadableText(marker.content), 3_000)}`);
			} else if (marker.customType === "plugin-problem-submission") {
				lines.push(`[LEARNER SUBMISSION] ${serializePluginProblemSubmissionForSummary(marker)}`);
			} else if (marker.customType === "practice-thinking") {
				const imgCount = countDetailImages(marker.details);
				const imgSuffix = imgCount > 0 ? ` [${imgCount} attached image(s)]` : "";
				lines.push(`[SYSTEM NOTE] ${truncateSummaryText(citationsToReadableText(marker.content), 2_400)}${imgSuffix}`);
			} else {
				lines.push(`[SYSTEM NOTE] ${truncateSummaryText(marker.content, 3_000)}`);
			}
		}
	}
	return lines.join("\n\n");
}

const SKY_REF_RE = /\[sky:([A-Za-z0-9_-]{3,80})\]/g;
const SOURCE_REF_RE = /\[source:([A-Za-z0-9_-]{3,120}(?:#[A-Za-z0-9_-]+)?)\]/g;

/**
 * Deterministically extract lossless structured invariants from a session's
 * full history so compaction NEVER loses Sky IDs, material citations,
 * practice problem/conclude verdicts, or active misconceptions.
 */
export function extractSessionInvariants(messages: readonly LhMessage[], tree?: PlanTree): string | null {
	const skyIds = new Set<string>();
	const sourceRefs = new Set<string>();
	const practiceEntries: string[] = [];
	const workedBankedProblemIds = new Set<string>();
	const evidenceEntries: string[] = [];
	const sketchEntries: string[] = [];
	let lastProblemTitle = "";
	let lastProblemObjectives: string[] = [];
	let lastProblemBankId = "";

	const scanTextForRefs = (text: string) => {
		if (!text) return;
		for (const m of text.matchAll(SKY_REF_RE)) {
			if (m[1]) skyIds.add(m[1]);
		}
		for (const m of text.matchAll(SOURCE_REF_RE)) {
			if (m[1]) sourceRefs.add(m[1]);
		}
	};

	const errorConcludeIds = new Set<string>();
	const errorEvidenceIds = new Set<string>();
	const errorQuestionIds = new Set<string>();
	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		if (m.toolName === "conclude" && m.isError) {
			errorConcludeIds.add(m.toolCallId);
		} else if (
			m.toolName === "record_lesson_evidence" &&
			(m.isError || (typeof m.details === "object" && m.details !== null && (m.details as { ok?: unknown }).ok === false))
		) {
			errorEvidenceIds.add(m.toolCallId);
		} else if (
			(m.toolName === "quiz" || m.toolName === "explain" || m.toolName === "coding_question") &&
			m.isError
		) {
			errorQuestionIds.add(m.toolCallId);
		}
	}

	for (const m of messages) {
		if (m.role === "user") {
			const content = (m as { content?: unknown }).content;
			const summaryText = userContentToSummaryText(content);
			scanTextForRefs(summaryText);
			if (Array.isArray(content)) {
				const imgCount = content.filter((b) => b && typeof b === "object" && (b as { type?: string }).type === "image").length;
				if (imgCount > 0) {
					const caption = summaryText.replace(/\[Learner sketch\/image #\d+(?: \([^)]+\))?\]/g, "").trim().slice(0, 100);
					sketchEntries.push(`- Learner message (${imgCount} sketch/image${imgCount > 1 ? "s" : ""})${caption ? `: "${caption}"` : ""}`);
				}
			}
		} else if (m.role === "toolResult") {
			const tr = m as ToolResultMessage;
			const imgCount = countDetailImages((tr as { details?: unknown }).details);
			if (imgCount > 0) {
				sketchEntries.push(`- ${tr.toolName} response included ${imgCount} learner sketch/image${imgCount > 1 ? "s" : ""}`);
			}
		} else if (m.role === "custom") {
			const marker = m as LhMarkerMessage;
			if (typeof marker.content === "string") scanTextForRefs(marker.content);
			const imgCount = countDetailImages(marker.details);
			if (imgCount > 0 && (marker.customType === "practice-thinking" || marker.customType === "plugin-problem-submission")) {
				const ctxLabel = lastProblemTitle ? ` on "${lastProblemTitle}"` : "";
				sketchEntries.push(`- Learner ${marker.customType === "practice-thinking" ? "work/sketch" : "submission"}${ctxLabel} (${imgCount} sketch/image${imgCount > 1 ? "s" : ""})`);
			}
		} else if (m.role === "assistant") {
			const assistant = m as AssistantMessage;
			if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
			for (const b of assistant.content) {
				if (b.type === "text") {
					scanTextForRefs(b.text);
				} else if (b.type === "toolCall") {
					const args = (b.arguments ?? {}) as Record<string, unknown>;
					if (b.name === "problem" || b.name === "coding_problem") {
						lastProblemTitle =
							typeof args.title === "string" && args.title.trim()
								? args.title.trim()
								: typeof args.statement === "string"
									? args.statement.trim().slice(0, 60)
									: "Problem";
						lastProblemObjectives = Array.isArray(args.objectiveIds)
							? args.objectiveIds.filter((v): v is string => typeof v === "string")
							: [];
						lastProblemBankId =
							typeof args.curriculumProblemId === "string" && args.curriculumProblemId.trim()
								? args.curriculumProblemId.trim()
								: "";
						if (Array.isArray(args.target)) {
							for (const t of args.target) {
								if (typeof t === "string" && t.trim()) skyIds.add(t.trim());
							}
						}
					} else if (b.name === "conclude" && !errorConcludeIds.has(b.id)) {
						const outcome = typeof args.outcome === "string" ? args.outcome : "";
						if (outcome && outcome !== "dismissed") {
							const rung = typeof args.rung === "string" ? args.rung : "none";
							const miss = typeof args.missClass === "string" ? `, miss=${args.missClass}` : "";
							const objs = Array.isArray(args.objectiveIds) && args.objectiveIds.length > 0
								? args.objectiveIds.filter((v): v is string => typeof v === "string")
								: lastProblemObjectives;
							const objPart = objs.length > 0 ? `, objectives=[${objs.join(",")}]` : "";
							const probPart = lastProblemBankId ? ` [prob=${lastProblemBankId}]` : "";
							const miscPart =
								typeof args.misconception === "string" && args.misconception.trim()
									? ` — misconception: ${args.misconception.trim()}`
									: "";
							practiceEntries.push(
								`- ${lastProblemTitle || "Problem"} [callId=${b.id}]${probPart}: outcome=${outcome}, rung=${rung}${miss}${objPart}${miscPart}`,
							);
						}
						lastProblemTitle = "";
						lastProblemObjectives = [];
						lastProblemBankId = "";
					} else if (b.name === "record_lesson_evidence" && !errorEvidenceIds.has(b.id)) {
						const nodeId = typeof args.nodeId === "string" ? args.nodeId.trim() : "";
						const modality = typeof args.modality === "string" ? args.modality.trim() : "";
						const status = typeof args.status === "string" ? args.status.trim() : "";
						if (typeof args.curriculumProblemId === "string" && args.curriculumProblemId.trim()) {
							workedBankedProblemIds.add(args.curriculumProblemId.trim());
						}
						if (nodeId && modality && status) {
							const summary =
								typeof args.evidenceSummary === "string" && args.evidenceSummary.trim()
									? `: ${args.evidenceSummary.trim().slice(0, 200)}`
									: "";
							const misc =
								typeof args.misconception === "string" && args.misconception.trim()
									? ` — misconception: ${args.misconception.trim().slice(0, 180)}`
									: "";
							evidenceEntries.push(`- ${nodeId} (${modality}, ${status})${summary}${misc}`);
						}
					} else if (
						(b.name === "quiz" || b.name === "explain" || b.name === "coding_question") &&
						!errorQuestionIds.has(b.id)
					) {
						if (typeof args.curriculumProblemId === "string" && args.curriculumProblemId.trim()) {
							workedBankedProblemIds.add(args.curriculumProblemId.trim());
						}
					} else if (b.name === "read_material" && typeof args.sourceId === "string" && args.sourceId.trim()) {
						const p =
							typeof args.page === "number"
								? `#p${args.page}`
								: typeof args.pageStart === "number"
									? `#p${args.pageStart}`
									: "";
						sourceRefs.add(`${args.sourceId.trim()}${p}`);
					}
				}
			}
		}
	}

	const sections: string[] = [];
	if (practiceEntries.length > 0) {
		sections.push(`Practice ledger:\n${practiceEntries.slice(-16).join("\n")}`);
	}
	if (workedBankedProblemIds.size > 0) {
		sections.push(
			`Worked banked problems: ${[...workedBankedProblemIds].slice(0, 24).map((id) => `[${id}]`).join(", ")}`,
		);
	}
	if (evidenceEntries.length > 0) {
		sections.push(`Lesson evidence ledger:\n${evidenceEntries.slice(-16).join("\n")}`);
	}
	if (sketchEntries.length > 0) {
		sections.push(`Submitted visual sketches:\n${sketchEntries.slice(-8).join("\n")}`);
	}
	const establishedNodes = (tree?.nodes ?? []).filter((n) => n.established === true).map((n) => n.id);
	if (establishedNodes.length > 0) {
		sections.push(`Pre-known foundation nodes: ${establishedNodes.join(", ")}`);
	}
	if (skyIds.size > 0) {
		sections.push(`Referenced Sky IDs: ${[...skyIds].slice(0, 24).map((id) => `[sky:${id}]`).join(", ")}`);
	}
	if (sourceRefs.size > 0) {
		sections.push(`Referenced material anchors: ${[...sourceRefs].slice(0, 24).map((ref) => `[source:${ref}]`).join(", ")}`);
	}
	const planNodesWithObjectives = (tree?.nodes ?? []).filter((n) => n.objectiveIds && n.objectiveIds.length > 0);
	if (planNodesWithObjectives.length > 0) {
		sections.push(
			`Plan-to-objective bindings: ${planNodesWithObjectives.map((n) => `${n.id}→[${n.objectiveIds!.join(",")}]`).join("; ")}`,
		);
	}
	if (sections.length === 0) return null;
	return `## Preserved Structured Ledger (exact identifiers)\n${sections.join("\n")}`;
}

/** Render the plan dependency tree verbatim (owner requirement: the tree
 * persists through compaction). Structure from record.tree, statuses
 * derived from the transcript (the record's own law: the tree carries
 * structure only). Empty tree → absent section (nothing persisted). */
export function planTreeToText(tree: PlanTree | undefined, messages: readonly LhMessage[]): string | null {
	if (!tree || tree.nodes.length === 0) return null;
	const statuses = derivePlanStatusesLh(tree, messages);
	const completion = evaluatePlanCompletion(tree, messages);
	const verifiedSet = new Set(completion.verifiedNodeIds);
	const gappedSet = new Set(completion.gappedNodeIds);
	const establishedSet = new Set(completion.establishedNodeIds);
	const byId = new Map(tree.nodes.map((n) => [n.id, n]));
	const lines: string[] = [];
	for (const node of tree.nodes) {
		const status = derivedNodeStatus(statuses, node.id);
		const verifyTag = verifiedSet.has(node.id)
			? "verified"
			: gappedSet.has(node.id)
				? "gap"
				: establishedSet.has(node.id)
					? "pre-known"
					: "unverified";
		const objPart = node.objectiveIds?.length ? ` {objectives: ${node.objectiveIds.join(", ")}}` : "";
		const summary = node.summary ? ` — ${node.summary}` : "";
		const tag = status === "established" ? "pre-known" : `${status}, ${verifyTag}`;
		lines.push(`- [${tag}] ${node.title} (${node.id})${objPart}${summary}`);
	}
	for (const edge of tree.edges) {
		const from = byId.get(edge.from);
		const to = byId.get(edge.to);
		if (from && to) lines.push(`- ${from.title} → ${to.title} (${from.id} → ${to.id})`);
	}
	const statusLine = formatPlanMapStatusLine(tree, messages);
	if (statusLine) lines.push(statusLine);
	return lines.join("\n");
}

/**
 * The summarizer prompt. The summary's REQUIRED SHAPE (owner rulings):
 * the learner's understanding AND its evolution, the teaching arc, the
 * plan tree verbatim, and the current moment — in that order of stress.
 * The summarizer is the session's own model (owner ruling), writing for
 * its own future self: the summary replaces everything before the cut.
 */
export function buildCompactionPrompt(input: {
	/** The span to summarize, pre-serialized (serializeForSummary). */
	spanText: string;
	/** The plan tree rendered (planTreeToText) or null. */
	planTreeText: string | null;
	/** The session kind (wording: tutor vs practice/skip-challenge/architect/plugin-mode agent). */
	kind: "teach" | "practice" | "skip-challenge" | "probe" | "curriculum-architect" | (string & {});
}): string {
	if (input.kind === "curriculum-architect") {
		return `You are compacting the earlier part of a curriculum design session — writing the summary your future self will read INSTEAD of that transcript. Everything before the cut is replaced by what you write; everything after stays verbatim. The transcript below labels the learner as [LEARNER], the curriculum architect as [TUTOR], and tool traffic as [RESULT …]/[SYSTEM NOTE].

Write the summary with EXACTLY these sections, in this order:

## The learner's goal & profile
The learner's stated learning goal, constraints, time horizon, prior knowledge claims and verified background, and any explicit scope preferences or boundaries they stated.

## Attached sources & Sky context
Exact source IDs, titles, file paths, or Sky proposition IDs consulted so far, along with structural takeaways (chapters, topics, coverage gaps) and any structural-gap / revisitFlaggedReason diagnoses from session_evidence that shaped syllabus decisions.

## Curriculum design & decisions
Current posture (Draft vs. Active Discuss), latest committed currentRevision, drafted or committed milestones, unit slugs, dependency choices, unit objectives, lesson/practice problem-bank pairing decisions, and any structural alternatives explicitly rejected or deferred by the learner.

## The current moment
What is happening RIGHT NOW at the cut: any open clarification question awaiting the learner's answer, any pending draft or staged revision commitment, and the immediate next step.

Rules: no praise, no filler, no speculation beyond the transcript. Every claim about the learner must be traceable to what they actually said or answered. Keep every identifier (curriculum IDs, unit slugs, milestone IDs, source IDs, proposition IDs, file paths) exact.

TRANSCRIPT TO SUMMARIZE:

${input.spanText}`;
	}
	const planSection =
		input.planTreeText ?? "No plan tree exists in this session (nothing was persisted).";
	const sessionFraming =
		input.kind === "skip-challenge"
			? { noun: "skip challenge verification sitting", agent: "verification coach" }
			: input.kind === "practice"
				? { noun: "practice sitting", agent: "practice coach" }
				: input.kind === "probe"
					? { noun: "diagnostic probe", agent: "probing tutor" }
					: input.kind === "teach"
						? { noun: "tutoring session", agent: "tutoring agent" }
						: { noun: `${input.kind} session`, agent: `${input.kind} agent` };
	const skipDirective =
		input.kind === "skip-challenge"
			? "\nSkip Challenge critical requirements: preserve EVERY unverified objective ID, EVERY clean solve's exact concludeToolCallId (required for skip_challenge_passed), zero-hint compliance status, and any failed or bluffed objective gaps."
			: "";
	return `You are compacting the earlier part of a ${sessionFraming.noun} — writing the summary your future self will read INSTEAD of that transcript. Everything before the cut is replaced by what you write; everything after stays verbatim. The learner's transcript below labels the learner as [LEARNER], the ${sessionFraming.agent} as [TUTOR], tool traffic as [RESULT …]/[SYSTEM NOTE].${skipDirective}

Write the summary with EXACTLY these sections, in this order:

## The learner's understanding
The most detailed picture you can give of what this learner knows and how that EVOLVED across the session: objective-level demonstrated vs. active-misconception state (objectiveIds), quiz/problem outcomes and confidence, concrete visual details from any graded hand-drawn sketch, drawing, or uploaded photo (what was drawn, missing, or misdirected), and coding_question/coding_problem conceptual review findings beyond unit test results. This section carries the most weight — future decisions hang on it.

## The teaching arc
How the session progressed: what was covered and in what order, banked problems worked in Lesson or cleanly solved in Practice ([uprob_...]), authorial lens and notation conventions from pedagogicalSpine, any mid-lesson plan_init detour rewrites and preserved detour slugs, any bypassed prerequisite dependencies encountered, and probe-phase findings if present.

## The plan dependency tree
Reproduce the session's current plan tree verbatim from the structure below — preserve pre-known (established), verified, gap, unverified statuses, edges, and {objectives: ...} mappings without dropping anything.

${planSection}

## The current moment
What is happening RIGHT NOW at the cut: any question or problem awaiting the learner's answer, any commitment the agent has made that a later turn must honor, and the immediate next step.

Rules: no praise, no filler, no speculation beyond the transcript. Every claim about the learner must be traceable to what they actually said or answered. Keep every identifier (proposition ids, node ids, objective ids, concludeToolCallIds, banked problem ids, file paths) exact.

TRANSCRIPT TO SUMMARIZE:

${input.spanText}`;
}
