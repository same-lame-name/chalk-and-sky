/**
 * Turn-1 parallel session auto-titler (first-class `titler` background role).
 *
 * Keeps verbatim prompt titles as an instant t=0 placeholder, then runs one
 * abortable background completion in parallel with Turn 1 through the `titler`
 * role (Cheap slot by default, falling back to the session's conversation model,
 * overridable via `agent.models.titler`, deterministically off-able via
 * `general.autoTitle: false`). Announces live state on the shared `ActivityFeed`
 * (`SideWorkPill`: "Naming this room") with 1-click Stop, never poisons the
 * persisted `"auto-title"` marker on failed/unusable outputs, and never
 * overwrites a title if the learner manually renamed the session.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../../config.ts";
import type { CallUsage } from "../core/contracts.ts";
import { emit } from "../core/events.ts";
import { isInternalSessionMode } from "../core/session-modes.ts";
import type { ChatStore } from "../core/ports.ts";
import { failedOutputCallIds, userFacingTextOf, type LhMessage } from "../core/native-messages.ts";
import type { PiEngine } from "../agent/models.ts";
import { runSubagent } from "../agent/subagents/pi-run.ts";

const FALLBACK_TITLER_PROMPT =
	'You name learning sessions for a student\'s notebook. Return ONLY a crisp, concrete 2 to 6 word title naming the core subject or problem. Avoid vague filler ("Introduction to", "Understanding", "Help with", "Question about") and never invent topics not in the prompt. No quotes, no trailing period, no prefixes like "Lesson:", "Practice:", or "Curriculum:", and no markdown.';

const TITLER_PROMPT_FILE = path.join(ROOT, "src", "agent", "prompts", "titler", "00-base.md");

let cachedPrompt: string | undefined;
export function loadTitlerSystemPrompt(): string {
	if (cachedPrompt !== undefined) return cachedPrompt;
	try {
		const text = fs.readFileSync(TITLER_PROMPT_FILE, "utf8").trim();
		if (text) {
			cachedPrompt = text;
			return cachedPrompt;
		}
	} catch {
		// Fallback keeps bundled/test environments resilient.
	}
	cachedPrompt = FALLBACK_TITLER_PROMPT;
	return cachedPrompt;
}

export interface RunningAutoTitle {
	chatId: string;
	title: string;
	startedAt: number;
	model: string;
}

interface InternalRunningAutoTitle extends RunningAutoTitle {
	controller: AbortController;
}

const gTitle = globalThis as typeof globalThis & {
	__lhAutoTitledChats?: Set<string>;
	__lhRunningAutoTitles?: Map<string, InternalRunningAutoTitle>;
};

function titledSet(): Set<string> {
	return (gTitle.__lhAutoTitledChats ??= new Set());
}

function runningTitles(): Map<string, InternalRunningAutoTitle> {
	return (gTitle.__lhRunningAutoTitles ??= new Map());
}

/** Snapshot of currently in-flight session-naming runs (oldest first) for ActivityFeed. */
export function autoTitleStatuses(): RunningAutoTitle[] {
	return [...runningTitles().values()]
		.map(({ chatId, title, startedAt, model }) => ({ chatId, title, startedAt, model }))
		.sort((a, b) => a.startedAt - b.startedAt);
}

/** True cancellation for an in-flight auto-title run; idempotent (matches abortExtraction). */
export function abortAutoTitle(chatId: string): boolean {
	const active = runningTitles().get(chatId);
	if (!active) return false;
	runningTitles().delete(chatId);
	active.controller.abort();
	emit("activity-changed", {});
	return true;
}

/** Test-only reset for in-memory auto-title guards. */
export function resetAutoTitleState(): void {
	for (const active of runningTitles().values()) active.controller.abort();
	runningTitles().clear();
	titledSet().clear();
}

/** Pure sanitizer for model-returned titles (exported for unit tests). */
export function cleanGeneratedTitle(raw: string): string | null {
	const firstLine = raw
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((l) => l.trim())
		.find(Boolean);
	if (!firstLine) return null;
	const stripped = firstLine
		.replace(/^[-*•#>\s]+/, "")
		.replace(/[*_`]+$/g, "")
		.replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
		.replace(/^(?:title|lesson|practice|session|curriculum|topic)\s*:\s*/i, "")
		.replace(/^["'`“”‘’*_]+|["'`“”‘’*_]+$/g, "")
		.replace(/[.!?]+$/, "")
		.replace(/\s+/g, " ")
		.trim();
	if (stripped.length < 3 || stripped.length > 72) return null;
	return stripped;
}

function extractText(msg: LhMessage, failedOutputCalls?: ReadonlySet<string>): string {
	if (msg.role === "user") {
		if (typeof msg.content === "string") return msg.content;
		return msg.content
			.filter((b): b is { type: "text"; text: string } => b.type === "text")
			.map((b) => b.text)
			.join(" ");
	}
	if (msg.role === "assistant") {
		return userFacingTextOf(msg.content, failedOutputCalls).join(" ");
	}
	return "";
}

const QUESTION_TOOL_NAMES = new Set(["probe", "quiz", "ask_user_question", "explain", "recall", "probe_done"]);

function hasFollowUpTurn(messages: readonly LhMessage[]): boolean {
	for (const m of messages) {
		if (m.role === "toolResult" && QUESTION_TOOL_NAMES.has(m.toolName)) return true;
	}
	return false;
}

export interface AutoTitleDeps {
	chatStore: ChatStore;
	engine: PiEngine;
	fallbackEngine?: PiEngine;
	/** Optional check: true when a linked curriculum has a user-locked manual title. */
	isTitleLocked?: (chatId: string) => boolean;
	/** Optional post-rename hook (syncs curriculum title + emits `curriculum-changed`). */
	onRenamed?: (chatId: string, title: string) => void;
}

export function kickAutoTitle(
	chatId: string,
	initialTitle: string,
	depsFactory: () => AutoTitleDeps | null,
): void {
	const done = titledSet();
	if (done.has(chatId) || runningTitles().has(chatId)) return;
	const deps = depsFactory();
	if (!deps) return;
	const record = deps.chatStore.getChat(chatId);
	if (!record) return;
	// Skip curriculum unit sittings: unit Lessons, Practice, and Skip Challenges already carry authoritative step titles (W-06).
	if (record.curriculumUnitId != null) {
		done.add(chatId);
		return;
	}
	if (isInternalSessionMode(record.kind) && record.kind !== "curriculum-architect") {
		done.add(chatId);
		return;
	}
	if (deps.isTitleLocked?.(chatId)) {
		done.add(chatId);
		return;
	}
	// Persisted idempotency across server restarts/HMR: once auto-title succeeded
	// for this session, never run again or risk clobbering a later manual rename.
	if ((record.turns ?? []).some((u) => u.messageId === "auto-title")) {
		done.add(chatId);
		return;
	}
	// Run strictly on the opening turn before any follow-up user turn or
	// answered probe/quiz toolResult, and only if the learner hasn't manually renamed it.
	const userMsgs = record.messages.filter((m) => m.role === "user");
	const assistantMsgs = record.messages.filter((m) => m.role === "assistant");
	if (userMsgs.length !== 1 || hasFollowUpTurn(record.messages)) return;
	if (record.title !== initialTitle) return;

	const failedCalls = failedOutputCallIds(record.messages);
	const firstUser = extractText(userMsgs[0]!).trim().slice(0, 800);
	const firstReply = assistantMsgs.length > 0
		? extractText(assistantMsgs[assistantMsgs.length - 1]!, failedCalls).trim().slice(0, 600)
		: "";
	if (!firstUser && !firstReply) return;

	const kindLabel =
		record.kind === "curriculum-architect"
			? "curriculum"
			: record.kind === "practice"
				? "practice session"
				: "lesson";
	const prompt = [
		`Session kind: ${kindLabel}`,
		firstUser ? `Learner's opening prompt:\n${firstUser}` : "",
		firstReply ? `Teacher's opening response:\n${firstReply}` : "",
	]
		.filter(Boolean)
		.join("\n\n");

	const controller = new AbortController();
	const engines: PiEngine[] = deps.fallbackEngine ? [deps.engine, deps.fallbackEngine] : [deps.engine];
	const primaryModelKey = `${deps.engine.model.provider}:${deps.engine.model.id}`;
	runningTitles().set(chatId, {
		chatId,
		title: initialTitle,
		startedAt: Date.now(),
		model: primaryModelKey,
		controller,
	});
	emit("activity-changed", {});

	const recordUsage = (messageId: "auto-title" | "auto-title-attempt", modelKey: string, steps: CallUsage[]) => {
		try {
			deps.chatStore.appendTurnUsage?.(chatId, {
				id: crypto.randomUUID(),
				messageId,
				at: new Date().toISOString(),
				model: modelKey,
				steps,
			});
		} catch {
			// Chat may have been deleted while titler was running.
		}
	};

	void (async () => {
		try {
			for (let idx = 0; idx < engines.length; idx++) {
				if (controller.signal.aborted) return;
				const engine = engines[idx]!;
				const modelKey = `${engine.model.provider}:${engine.model.id}`;
				const activeEntry = runningTitles().get(chatId);
				if (activeEntry?.controller === controller && activeEntry.model !== modelKey) {
					activeEntry.model = modelKey;
					emit("activity-changed", {});
				}
				const usageSteps: CallUsage[] = [];
				let text = "";
				try {
					const res = await runSubagent([], {
						role: "titler",
						chatId,
						prompt,
						engine,
						systemPrompt: loadTitlerSystemPrompt(),
						maxTurns: 1,
						abortSignal: controller.signal,
						onUsage: (usage) => {
							usageSteps.push({
								inputTokens: usage.input,
								outputTokens: usage.output,
								cacheReadTokens: usage.cacheRead,
								cacheWriteTokens: usage.cacheWrite,
								cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
								reasoningTokens: usage.reasoning ?? 0,
							});
						},
					});
					text = res.text;
				} catch (err) {
					if (usageSteps.length > 0) recordUsage("auto-title-attempt", modelKey, usageSteps);
					if (controller.signal.aborted) return;
					console.warn(`[chat ${chatId}] auto-title attempt ${idx + 1} (${modelKey}) failed:`, err);
					continue;
				}

				if (controller.signal.aborted) return;
				const clean = cleanGeneratedTitle(text);
				if (!clean) {
					if (usageSteps.length > 0) recordUsage("auto-title-attempt", modelKey, usageSteps);
					console.warn(`[chat ${chatId}] auto-title (${modelKey}) returned unusable text:`, JSON.stringify(text.slice(0, 120)));
					continue;
				}

				// Re-verify the user didn't rename the session while the title call was in flight.
				const currentTitle = deps.chatStore.getChatMeta?.(chatId)?.title ?? deps.chatStore.getChat(chatId)?.title;
				if (!currentTitle || currentTitle !== initialTitle || deps.isTitleLocked?.(chatId)) {
					if (usageSteps.length > 0) recordUsage("auto-title-attempt", modelKey, usageSteps);
					return;
				}
				deps.chatStore.renameChat(chatId, clean);
				deps.onRenamed?.(chatId, clean);
				recordUsage("auto-title", modelKey, usageSteps);
				done.add(chatId);
				return;
			}
		} finally {
			if (runningTitles().get(chatId)?.controller === controller) {
				runningTitles().delete(chatId);
				emit("activity-changed", {});
			}
		}
	})();
}
