/**
 * Session-invariant prompt composition context, room prompt-kind mapping,
 * compaction kind mapping, KV-cache retention cadence, and prefix token
 * measurement (`C-10`).
 *
 * Extracted from `src/server/turn-dispatch.ts` to keep `turn-dispatch.ts`
 * cleanly `<= 820 LOC` while re-exporting these helpers for existing callers.
 */
import { composeInstructions, type TeachingAgent } from "../agent/teacher-agent.ts";
import {
	measurePrefixTokens,
	resolveForegroundCacheRetention,
} from "../core/cache-metrics.ts";
import type { ChatKind, ChatRecord } from "../core/contracts/chat.ts";
import { hasProbeDone } from "../core/native-messages.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";
import { resolvePersona } from "../core/personas.ts";
import type { PromptAgent, PromptCompositionContext } from "../core/prompt-segments.ts";
import { isBuiltinSessionMode } from "../core/session-modes.ts";
import { graphToolsEnabled, type EffectiveSettings } from "../core/settings-resolution.ts";
import { browserOnlyMode } from "./desktop-access.ts";
import { readInitialPluginSlotManifests } from "./plugin-slots.ts";
import { pluginActiveOverride } from "./plugins.ts";
import { stores } from "./stores.ts";

/** Synchronous live check for whether the `rich-code-blocks` instrument plugin is enabled. */
export function isRichCodeBlocksEnabledSync(): boolean {
	if (pluginActiveOverride.current) return pluginActiveOverride.current("rich-code-blocks");
	return readInitialPluginSlotManifests().some((seed) => seed.pluginId === "rich-code-blocks");
}

/** Build the pure session-invariant & tool-aligned `PromptCompositionContext` for a foreground turn. */
export function buildPromptCompositionContext(params: {
	readonly record?: Pick<ChatRecord, "kind" | "curriculumId" | "curriculumUnitId">;
	readonly unitLink?: { readonly curriculumId: string; readonly unitId: string; readonly role: string } | null;
	readonly effective: EffectiveSettings;
	readonly disableLocalFs?: boolean;
	readonly sideParentKind?: string;
	readonly richCodeBlocksEnabled?: boolean;
}): PromptCompositionContext {
	const { record, unitLink, effective } = params;
	const tools = effective.agent.tools;
	const curriculumLinked = Boolean(unitLink || record?.curriculumUnitId);
	return {
		curriculumLinked,
		browserOnly: params.disableLocalFs ?? browserOnlyMode(),
		skyEnabled: graphToolsEnabled(effective),
		quizzingMechanic: tools.explain === true ? "free" : "choice",
		enabledJobTools: {
			research: tools.research !== false,
			demo: tools.demo !== false,
			visual: tools.visual !== false,
		},
		...(params.sideParentKind ? { sideParentKind: params.sideParentKind } : {}),
		...(params.richCodeBlocksEnabled !== undefined
			? { richCodeBlocksEnabled: params.richCodeBlocksEnabled }
			: {}),
	};
}

/** Map a persisted chat kind + optional unit link role to its canonical prompt room id. */
export function agentPromptKind(
	kind?: ChatKind,
	unitRole?: string | null,
): PromptAgent {
	if (kind === "practice") {
		return unitRole === "skip_challenge" ? "skip-challenge" : "practice";
	}
	if (kind && !isBuiltinSessionMode(kind)) return kind;
	return "lesson";
}

export function compactionKindFor(
	record: Pick<ChatRecord, "kind" | "messages">,
	unitLink?: { readonly role?: string | null } | null,
): "teach" | "practice" | "skip-challenge" | "probe" | (string & {}) {
	if (record.kind === "practice") {
		return unitLink?.role === "skip_challenge" ? "skip-challenge" : "practice";
	}
	if (record.kind && !isBuiltinSessionMode(record.kind)) return record.kind;
	return hasProbeDone(record.messages) ? "teach" : "probe";
}

/** Exact prefix token count (systemPrompt + serialized live tool schemas) of a constructed agent (WS-6 P-31). */
export function measureAgentPrefixTokens(agent: TeachingAgent): number {
	return measurePrefixTokens(agent.state.systemPrompt, agent.state.tools).totalTokens;
}

/** Accurate pre-construction prefix token estimate before `constructSessionAgent()` runs (WS-6 P-31, recalibrated P-WS5). */
export function estimatePreConstructPrefixTokens(params: {
	readonly kind?: ChatKind;
	readonly unitRole?: string | null;
	readonly effective: EffectiveSettings;
	readonly promptContext?: PromptCompositionContext;
	readonly pluginInstructions?: readonly string[];
	readonly pluginToolCount?: number;
}): number {
	const roomKind = agentPromptKind(params.kind, params.unitRole);
	const basePrompt = composeInstructions(
		roomKind,
		params.effective.agent.prompts,
		resolvePersona(params.effective.agent.personaId),
		params.promptContext ? { promptContext: params.promptContext } : undefined,
	);
	const extraPrompt = params.pluginInstructions?.length ? `\n\n${params.pluginInstructions.join("\n\n")}` : "";
	const promptTokens = measurePrefixTokens(basePrompt + extraPrompt, []).promptTokens;
	const curriculumLinked =
		params.promptContext?.curriculumLinked ?? (roomKind === "curriculum-architect" || roomKind === "skip-challenge");
	const browserOnly = params.promptContext?.browserOnly ?? false;
	const skyEnabled = params.promptContext?.skyEnabled ?? graphToolsEnabled(params.effective);
	const freeRecall = (params.promptContext?.quizzingMechanic ?? (params.effective.agent.tools.explain === true ? "free" : "choice")) === "free";

	let roomToolBaseline: number;
	if (roomKind === "practice") {
		roomToolBaseline = curriculumLinked ? 3_950 : 3_510;
	} else if (roomKind === "skip-challenge") {
		roomToolBaseline = 4_100;
	} else if (roomKind === "curriculum-architect") {
		roomToolBaseline = 4_900;
	} else if (roomKind === "lesson" || roomKind === "teacher" || roomKind === "prober") {
		roomToolBaseline = freeRecall ? (curriculumLinked ? 5_100 : 4_670) : (curriculumLinked ? 5_920 : 5_350);
	} else {
		roomToolBaseline = 3_100;
	}
	if (browserOnly) roomToolBaseline = Math.max(0, roomToolBaseline - 800);
	if (!skyEnabled) roomToolBaseline = Math.max(0, roomToolBaseline - 380);
	const pluginToolTokens = Math.max(0, params.pluginToolCount ?? 0) * 350;
	return promptTokens + roomToolBaseline + pluginToolTokens;
}

function summarizeForegroundTurnCadence(chatId: string): {
	chatKind?: ChatKind;
	completedAssistantTurns: number;
	lastTurnGapMs: number | null;
} {
	const record = stores.chatStore.getChatForView?.(chatId) ?? stores.chatStore.getChat(chatId);
	if (!record) return { completedAssistantTurns: 0, lastTurnGapMs: null };
	let completedAssistantTurns = 0;
	let lastCompletedTs: number | null = null;
	const msgs = record.messages;
	for (let i = 0; i < msgs.length; i++) {
		const m = msgs[i]!;
		if (m.role !== "assistant") continue;
		const sr = m.stopReason;
		if (sr === "error" || sr === "aborted" || sr === "pending") continue;
		if (sr === "stop") {
			completedAssistantTurns++;
			if (typeof m.timestamp === "number" && m.timestamp > 0) lastCompletedTs = m.timestamp;
			continue;
		}
		if (sr === "toolUse") {
			// A stop-on-question / stop-on-problem turn ends with toolUse and resumes on learner input.
			const next = msgs[i + 1];
			const endedLearnerTurn =
				next?.role === "user" ||
				(next?.role === "toolResult" && (QUESTION_TOOLS as readonly string[]).includes(next.toolName)) ||
				(next?.role === "custom" &&
					(next.customType === "practice-thinking" ||
						next.customType === "practice-next" ||
						next.customType === "plugin-problem-submission"));
			if (endedLearnerTurn) {
				completedAssistantTurns++;
				if (typeof m.timestamp === "number" && m.timestamp > 0) lastCompletedTs = m.timestamp;
			}
		}
	}
	const lastTurnGapMs =
		lastCompletedTs !== null && lastCompletedTs > 0 ? Math.max(0, Date.now() - lastCompletedTs) : null;
	return {
		chatKind: record.kind,
		completedAssistantTurns,
		lastTurnGapMs,
	};
}

/**
 * Provider-aware, study-cadence adaptive foreground KV-cache retention (WS-6 P-31):
 *  - Honors explicit per-slot `cacheRetention` override and `PI_CACHE_RETENTION`.
 *  - Zero-surcharge providers (OpenAI) use `"long"` from Turn 1.
 *  - Anthropic-billed providers start Turn 1 at `"short"` (1.25x, saving 37.5% on
 *    1-turn chats/drafts) and upgrade to `"long"` (1h) from Turn 2+ in Teach/Practice
 *    (and Turn 3+ or >= 4 min pause in Curriculum Architect).
 */
export function foregroundStrongRetention(
	chatId?: string,
	modelRef?: () => { provider: string; api: string; id: string } | undefined,
) {
	return () => {
		const explicitSlotRetention = stores.settingsStore.readSettings()?.models?.strong?.cacheRetention;
		const model = modelRef?.();
		const cadence = chatId ? summarizeForegroundTurnCadence(chatId) : { completedAssistantTurns: 1, lastTurnGapMs: null };
		return resolveForegroundCacheRetention({
			explicitSlotRetention,
			envRetention: process.env.PI_CACHE_RETENTION,
			provider: model?.provider ?? "",
			api: model?.api ?? "",
			modelId: model?.id ?? "",
			chatKind: cadence.chatKind,
			completedAssistantTurns: cadence.completedAssistantTurns,
			lastTurnGapMs: cadence.lastTurnGapMs,
		});
	};
}
