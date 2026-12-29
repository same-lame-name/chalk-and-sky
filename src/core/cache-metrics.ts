/**
 * Prompt KV-cache telemetry & prefix budget metrics (SOTA Wave 1).
 *
 * Pure, browser-safe helpers computing:
 *  - Per-turn & session-wide weighted Cache Hit Rate (`CHR`)
 *  - Seam transition reuse (`CHR_seam`) across phase/posture boundaries
 *  - Wasted 1-shot cache-write surcharge (`W_cache`: cache writes on non-reusable
 *    compaction / auto-title calls that can never receive a cache read)
 *  - Deterministic Turn-1 prefix token budgets (`P_0`: systemPrompt + tools)
 */
import type { CacheRetention } from "@earendil-works/pi-ai";
import type { ModelRole } from "../../config.ts";
import type { CallUsage, ChatKind, TurnUsage } from "./contracts/chat.ts";
import { estimateTextTokens } from "./context-budget.ts";

export interface TurnCacheMetrics {
	readonly freshInputTokens: number;
	readonly cacheReadTokens: number;
	readonly cacheWriteTokens: number;
	readonly cacheWrite1hTokens: number;
	readonly totalPromptTokens: number;
	/** Weighted cache read ratio over total prompt tokens, or null if no prompt tokens recorded. */
	readonly hitRate: number | null;
}

export interface SessionCacheBreakdown {
	readonly totalFreshInputTokens: number;
	readonly totalCacheReadTokens: number;
	readonly totalCacheWriteTokens: number;
	readonly totalCacheWrite1hTokens: number;
	readonly totalPromptTokens: number;
	/** Weighted session-wide cache hit rate (0..1), or null when no cache reads were recorded. */
	readonly hitRate: number | null;
	/** Cache write tokens spent on 1-shot non-reusable calls (`auto-title`, `compaction`). */
	readonly oneShotCacheWriteTokens: number;
	/** Fraction of all cache writes wasted on 1-shot calls (0..1, or 0 when no writes). */
	readonly oneShotWasteRatio: number;
	readonly perTurn: ReadonlyArray<{
		readonly turnId: string;
		readonly messageId: string;
		readonly model: string;
		readonly metrics: TurnCacheMetrics;
	}>;
}

export interface PrefixTokenBudget {
	readonly promptChars: number;
	readonly promptTokens: number;
	readonly toolCount: number;
	readonly toolChars: number;
	readonly toolTokens: number;
	readonly totalChars: number;
	readonly totalTokens: number;
}

const ONE_SHOT_MESSAGE_PREFIXES = ["auto-title", "compaction"] as const;

function safeNonNegative(n: number | undefined): number {
	return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

export function computeTurnCacheMetrics(steps: readonly CallUsage[]): TurnCacheMetrics {
	let freshInputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let cacheWrite1hTokens = 0;
	for (const step of steps) {
		const inTok = safeNonNegative(step.inputTokens);
		const crTok = safeNonNegative(step.cacheReadTokens);
		const cwTok = safeNonNegative(step.cacheWriteTokens);
		const outTok = safeNonNegative(step.outputTokens);
		// Skip all-zero placeholder steps (e.g. admitted ACP tool steps before RPC settlement).
		if (inTok === 0 && crTok === 0 && cwTok === 0 && outTok === 0) continue;
		freshInputTokens += inTok;
		cacheReadTokens += crTok;
		cacheWriteTokens += cwTok;
		cacheWrite1hTokens += safeNonNegative(step.cacheWrite1hTokens);
	}
	const totalPromptTokens = freshInputTokens + cacheReadTokens + cacheWriteTokens;
	return {
		freshInputTokens,
		cacheReadTokens,
		cacheWriteTokens,
		cacheWrite1hTokens,
		totalPromptTokens,
		hitRate: totalPromptTokens > 0 ? cacheReadTokens / totalPromptTokens : null,
	};
}

export function computeSessionCacheBreakdown(turns: readonly TurnUsage[]): SessionCacheBreakdown {
	let totalFreshInputTokens = 0;
	let totalCacheReadTokens = 0;
	let totalCacheWriteTokens = 0;
	let totalCacheWrite1hTokens = 0;
	let oneShotCacheWriteTokens = 0;
	const perTurn: Array<{
		readonly turnId: string;
		readonly messageId: string;
		readonly model: string;
		readonly metrics: TurnCacheMetrics;
	}> = [];

	for (const turn of turns) {
		const metrics = computeTurnCacheMetrics(turn.steps);
		totalFreshInputTokens += metrics.freshInputTokens;
		totalCacheReadTokens += metrics.cacheReadTokens;
		totalCacheWriteTokens += metrics.cacheWriteTokens;
		totalCacheWrite1hTokens += metrics.cacheWrite1hTokens;
		const isOneShot = ONE_SHOT_MESSAGE_PREFIXES.some(
			(prefix) => turn.messageId === prefix || turn.messageId.startsWith(`${prefix}-`),
		);
		if (isOneShot) {
			oneShotCacheWriteTokens += metrics.cacheWriteTokens;
		}
		perTurn.push({
			turnId: turn.id,
			messageId: turn.messageId,
			model: turn.model,
			metrics,
		});
	}

	const totalPromptTokens = totalFreshInputTokens + totalCacheReadTokens + totalCacheWriteTokens;
	return {
		totalFreshInputTokens,
		totalCacheReadTokens,
		totalCacheWriteTokens,
		totalCacheWrite1hTokens,
		totalPromptTokens,
		hitRate: totalCacheReadTokens > 0 && totalPromptTokens > 0 ? totalCacheReadTokens / totalPromptTokens : null,
		oneShotCacheWriteTokens,
		oneShotWasteRatio: totalCacheWriteTokens > 0 ? oneShotCacheWriteTokens / totalCacheWriteTokens : 0,
		perTurn,
	};
}

export function measurePrefixTokens(
	systemPrompt: string,
	tools: ReadonlyArray<{ readonly name: string; readonly description: string; readonly parameters: unknown }>,
): PrefixTokenBudget {
	const toolJson = JSON.stringify(
		tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
	);
	const promptChars = systemPrompt.length;
	const toolChars = toolJson.length;
	const promptTokens = estimateTextTokens(systemPrompt);
	const toolTokens = tools.length > 0 ? estimateTextTokens(toolJson) : 0;
	return {
		promptChars,
		promptTokens,
		toolCount: tools.length,
		toolChars,
		toolTokens,
		totalChars: promptChars + toolChars,
		totalTokens: promptTokens + toolTokens,
	};
}

/** Format a compact single-line telemetry summary for server logs when cache activity occurred. */
export function formatTurnCacheLogLine(chatId: string, model: string, metrics: TurnCacheMetrics): string | null {
	if (metrics.totalPromptTokens === 0) return null;
	if (metrics.cacheReadTokens === 0 && metrics.cacheWriteTokens === 0) return null;
	const pct = metrics.hitRate !== null ? `${(metrics.hitRate * 100).toFixed(1)}%` : "n/a";
	const w1h = metrics.cacheWrite1hTokens > 0 ? ` (1h=${metrics.cacheWrite1hTokens})` : "";
	return `[cache ${chatId}] ${model} hit=${pct} read=${metrics.cacheReadTokens} write=${metrics.cacheWriteTokens}${w1h} fresh=${metrics.freshInputTokens}`;
}

/** True when a provider/API charges Anthropic-style elevated 1-hour write surcharges (2.0x vs 1.25x for 5m). */
export function hasElevatedLongCacheWriteSurcharge(provider: string, api: string, modelId: string): boolean {
	if (api === "anthropic-messages" || api === "bedrock-converse-stream") return true;
	if (provider === "anthropic") return true;
	if ((provider === "openrouter" || api === "google-vertex") && /claude/i.test(modelId)) return true;
	return false;
}

/**
 * Provider-aware, study-cadence adaptive foreground cache retention (WS-6 P-31):
 *  1. Honors explicit slot setting or `PI_CACHE_RETENTION` env override.
 *  2. Zero-surcharge providers (OpenAI 24h, etc.) use `"long"` from Turn 1.
 *  3. Anthropic-billed providers start Turn 1 at `"short"` (1.25x, saving 37.5% on
 *     1-turn chats & drafts) and upgrade to `"long"` (1h) from Turn 2+ in Teach/Practice
 *     (and Turn 3+ or >= 4 min pause in Curriculum Architect).
 */
export function resolveForegroundCacheRetention(input: {
	readonly explicitSlotRetention?: CacheRetention;
	readonly envRetention?: string;
	readonly provider: string;
	readonly api: string;
	readonly modelId: string;
	readonly chatKind?: ChatKind;
	readonly completedAssistantTurns: number;
	readonly lastTurnGapMs?: number | null;
}): CacheRetention | undefined {
	if (input.explicitSlotRetention !== undefined) return input.explicitSlotRetention;
	if (input.envRetention) return undefined;
	if (!hasElevatedLongCacheWriteSurcharge(input.provider, input.api, input.modelId)) {
		return "long";
	}
	if (input.completedAssistantTurns === 0) return "short";
	if (input.chatKind === "curriculum-architect") {
		return input.completedAssistantTurns >= 2 || (input.lastTurnGapMs ?? 0) >= 4 * 60_000 ? "long" : "short";
	}
	return "long";
}

/**
 * Background role cache retention (WS-6 P-31 / WS-5 P-26):
 *  - 1-shot non-reusable roles (`titler`, `extractor`, `corpusCompiler`) -> `"none"`
 *  - Ephemeral multi-step subagents -> honor explicit `"none"`, else cap at `"short"`.
 */
export function resolveBackgroundRoleCacheRetention(
	role: ModelRole,
	explicitSlotRetention?: CacheRetention,
): CacheRetention | undefined {
	if (role === "titler" || role === "extractor" || role === "corpusCompiler") return "none";
	if (explicitSlotRetention === "none") return "none";
	return "short";
}

/**
 * Side-Chat cache retention (WS-6 P-28 / P-31):
 *  - Honors explicit slot setting or `PI_CACHE_RETENTION`.
 *  - `"short"` on Anthropic-surcharged providers (short margin bursts), `"long"` on zero-surcharge providers.
 */
export function resolveSideChatCacheRetention(input: {
	readonly explicitSlotRetention?: CacheRetention;
	readonly envRetention?: string;
	readonly provider: string;
	readonly api: string;
	readonly modelId: string;
}): CacheRetention | undefined {
	if (input.explicitSlotRetention !== undefined) return input.explicitSlotRetention;
	if (input.envRetention) return undefined;
	return hasElevatedLongCacheWriteSurcharge(input.provider, input.api, input.modelId) ? "short" : "long";
}
