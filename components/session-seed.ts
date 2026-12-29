import type { PlanFallbackSeed } from "@/components/plan-block";
import type { PluginProblemAvailability, PluginQuestionAvailability } from "@/components/room/session-types";
import {
	resolvePracticeProblemHeading,
	type AntigravityPermissionPrompt,
	type ChatCurriculumBreadcrumb,
	type ChatKind,
	type ChatSettings,
	type JobRecord,
	type LhMessage,
	type Phase3,
	type SessionPricing,
	type SideChatThread,
	type TurnUsage,
	type UnitRoomSnapshot,
	type UserSettings,
} from "@/src/core";

/** Compact server-seeded summary row for Practice problems sliced before `SSR_TAIL_LIMIT` (`A-6`). */
export interface SittingSummaryRow {
	readonly toolCallId?: string;
	readonly title: string;
	readonly hasExplicitTitle: boolean;
	readonly verdict: string;
	readonly outcome: string;
}

function firstMathSafeSentence(text: string): string {
	const clean = text
		.trim()
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+/g, " ")
		.replace(/\n{3,}/g, "\n\n");
	let inInlineMath = false;
	let inDisplayMath = false;
	let inParenMath = false;
	let inBracketMath = false;
	const maxSoft = 220;

	for (let i = 0; i < clean.length; i++) {
		const ch = clean[i];
		const escaped = i > 0 && clean[i - 1] === "\\";

		if (ch === "\\" && !escaped && !inInlineMath && !inDisplayMath) {
			const next = clean[i + 1];
			if (next === "(" && !inBracketMath) {
				inParenMath = true;
				i++;
				continue;
			}
			if (next === ")" && inParenMath) {
				inParenMath = false;
				i++;
				continue;
			}
			if (next === "[" && !inParenMath) {
				inBracketMath = true;
				i++;
				continue;
			}
			if (next === "]" && inBracketMath) {
				inBracketMath = false;
				i++;
				continue;
			}
		}

		if (ch === "$" && !escaped && !inParenMath && !inBracketMath) {
			if (clean[i + 1] === "$") {
				inDisplayMath = !inDisplayMath;
				i++;
				continue;
			}
			if (!inDisplayMath) {
				inInlineMath = !inInlineMath;
				continue;
			}
		}

		const inMath = inInlineMath || inDisplayMath || inParenMath || inBracketMath;
		if (!inMath) {
			if (ch === "." || ch === "!" || ch === "?") {
				const next = clean[i + 1];
				if (next === undefined || /\s/.test(next)) {
					return clean.slice(0, i + 1);
				}
			}
			if (i >= maxSoft) {
				return `${clean.slice(0, i).trimEnd()}…`;
			}
		}
	}
	return clean;
}

/**
 * Pure server/client helper (`A-6`): extract concluded Practice problem rows
 * from native messages `[0, endIdx)` so SSR tail-slicing (`SSR_TAIL_LIMIT = 20`)
 * never loses earlier problems from `EndOfSittingCard` on reload (`< 2 KB`).
 */
export function extractPrefixSittingSummary(
	messages: readonly LhMessage[],
	endIdx: number,
): SittingSummaryRow[] {
	const cut = Math.max(0, Math.min(endIdx, messages.length));
	const rows: SittingSummaryRow[] = [];
	let lastProblemTitle = "";
	let lastProblemStatement = "";

	for (let i = 0; i < cut; i++) {
		const msg = messages[i]!;
		if (msg.role !== "assistant" || msg.stopReason === "error" || msg.stopReason === "aborted") continue;
		if (!Array.isArray(msg.content)) continue;
		for (const block of msg.content) {
			if (block.type !== "toolCall") continue;
			if (block.name === "problem") {
				const args = (block.arguments ?? {}) as { title?: unknown; statement?: unknown };
				const resolved = resolvePracticeProblemHeading(args);
				if (resolved.title) lastProblemTitle = resolved.title;
				if (resolved.body.trim()) lastProblemStatement = resolved.body.trim();
				continue;
			}
			if (block.name !== "conclude") continue;
			const args = (block.arguments ?? {}) as { outcome?: unknown; verdict?: unknown };
			const outcome = typeof args.outcome === "string" ? args.outcome : "";
			if (!outcome || outcome === "dismissed") continue;
			const explicit = lastProblemTitle;
			const title = explicit || (lastProblemStatement ? firstMathSafeSentence(lastProblemStatement) : outcome);
			const verdict = typeof args.verdict === "string" ? firstMathSafeSentence(args.verdict) : "";
			rows.push({
				toolCallId: block.id,
				title,
				hasExplicitTitle: Boolean(explicit),
				verdict,
				outcome,
			});
			lastProblemTitle = "";
			lastProblemStatement = "";
		}
	}
	return rows;
}

export interface SessionSeed {
	chatId: string;
	title: string;
	kind: ChatKind;
	initialPluginDisabled: boolean;
	initialPluginQuestionAvailability?: PluginQuestionAvailability;
	initialPluginProblemAvailability?: PluginProblemAvailability;
	initialMessages: LhMessage[];
	initialHasMore: boolean;
	initialOldestSeq: number;
	initialTotalMessages: number;
	initialPrefixPhase: Phase3;
	initialPlanFallback: PlanFallbackSeed | null;
	initialSittingSummary?: SittingSummaryRow[];
	initialTurns: TurnUsage[];
	initialPricing: SessionPricing;
	initialSideChats: SideChatThread[];
	initialJobs: JobRecord[];
	initialPendingPermissions: AntigravityPermissionPrompt[];
	initialError?: string;
	initialConfigured: boolean;
	initialModels?: UserSettings["models"];
	initialChatSettings?: ChatSettings;
	initialChatSettingsSeeded: boolean;
	initialPrompt?: string;
	initialSideThreadId?: string;
	initiallyInFlight: boolean;
	initiallyCompacting: boolean;
	initialCompanionOpen?: boolean | null;
	initialCompanionWidthPx?: number | null;
	curriculumBreadcrumb?: ChatCurriculumBreadcrumb | null;
	initialUnitRoomSnapshot?: UnitRoomSnapshot | null;
}

/**
 * Pass chat page seed values as a single JSON string across the React Flight
 * RSC → Client boundary (upstream #1662) so the client hydrates the exact same
 * values as a GET JSON read (preserving unpaired surrogates, deeply nested
 * message arrays, and job/model object identities cleanly).
 */
export function serializeSessionSeed(seed: SessionSeed): string {
	return JSON.stringify(seed);
}

export function parseSessionSeed(json: string): SessionSeed {
	return JSON.parse(json) as SessionSeed;
}
