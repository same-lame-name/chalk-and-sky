import type { ChatKind } from "./contracts.ts";
import type { Phase3 } from "./phases.ts";
import {
	CORE_BACKSTAGE_WORKER_TOOL_NAMES,
	CORE_EXHIBIT_SLOT_TOOL_NAMES,
	CORE_REGISTRY_LOOKUP_TOOL_NAMES,
	CORE_SILENT_TOOL_NAMES,
	getCoreToolDescriptor,
} from "./tool-registry.ts";
import {
	ACP_KIND_PHRASES,
	asToolInputRecord,
	CORE_PLUGIN_TOOL_PHRASES,
	CORE_TOOL_PHRASES,
	FALLBACK_ACTIVITY_PHRASES,
	readInputBasename,
	resolveThinkingPhrase,
	safeBasename,
	safeQuerySnippet,
	safeTitleSnippet,
	SUBAGENT_INTERNAL_TOOL_PHRASES,
	type ClassroomActivityCategory,
	type ClassroomToolPhrase,
} from "./classroom-phrases.ts";

export { safeBasename, safeQuerySnippet, safeTitleSnippet };

/**
 * THE TEACHER AT WORK — 4-Tier Deterministic Activity Translator
 * (teacher-at-work-and-on-board.md §2, centralized in `src/core/classroom-phrases.ts`).
 *
 * Pure, zero-latency, browser-safe module translating real runtime signals into
 * warm, spoiler-free classroom lines (present tense while running, past tense
 * when settled):
 *   Tier 1: Built-in core tools & subagent internal tools (`CORE_TOOL_PHRASES`, `SUBAGENT_INTERNAL_TOOL_PHRASES`)
 *   Tier 2: Plugin tools & workers (explicit `classroomActivity` declaration, then `CORE_PLUGIN_TOOL_PHRASES`)
 *   Tier 3: Native Antigravity ACP execution (`ACP_KIND_PHRASES` + safe basename)
 *   Tier 4: Unknown / future MCP tools (verb-stem classifier + leak-proof `FALLBACK_ACTIVITY_PHRASES.generic`)
 *
 * Raw tool names, OS paths, and sealed spoiler fields NEVER reach the board.
 */

export type TeacherActivityCategory = ClassroomActivityCategory;

/** Strict surface ownership for every tool part rendered in a transcript turn.
 *  - `"silent"`: never mounts inline (e.g., `send_to_user`, `plan_init`).
 *  - `"activity-rail"`: owned by chronological `ActivityRunBlock` / inline frontier
 *    (never pushes a placeholder or null-rendering stub into `renderedParts[]`).
 *  - `"inline-card"`: renders a real visible artifact/card in the transcript flow. */
export type ToolPartSurface = "silent" | "activity-rail" | "inline-card";

/** Core silent tools that never mount inline or in `ActivityRunBlock` (`send_to_user`, `plan_init`, `record_explanation_grade`). */
export { CORE_SILENT_TOOL_NAMES };

/** Core read-only lookup tools (plus legacy/ACP aliases) collapsed into the turn's chronological `ActivityRunBlock`. */
export const CORE_LOOKUP_TOOL_NAMES: ReadonlySet<string> = CORE_REGISTRY_LOOKUP_TOOL_NAMES;

/** Exhibits dispatched asynchronously that reserve a `<ChalkWaveSlot />` in place at `output-available`. */
export const IN_PLACE_EXHIBIT_DISPATCH_TOOLS: ReadonlySet<string> = CORE_EXHIBIT_SLOT_TOOL_NAMES;

/** Backstage reading workers whose dispatch folds into the step's `ActivityRunBlock`
 *  (zero duplicate dispatch row) and whose single canonical brief lands chronologically
 *  at arrival via `SubagentSteerCard` (Initiative 19 — Law 4). */
export const BACKSTAGE_WORKER_DISPATCH_TOOLS: ReadonlySet<string> = CORE_BACKSTAGE_WORKER_TOOL_NAMES;

/** All built-in async background dispatch tools (union of exhibits and backstage workers). */
export const ASYNC_DISPATCH_TOOLS: ReadonlySet<string> = new Set([
	...IN_PLACE_EXHIBIT_DISPATCH_TOOLS,
	...BACKSTAGE_WORKER_DISPATCH_TOOLS,
]);

/**
 * Exhaustively classify where a tool part renders so `ChatTranscript` never pushes
 * null-rendering or streaming-only stubs into `renderedParts[]` (preventing phantom
 * empty `<Message>` flex children from stacking vertical gaps on the canvas).
 */
export function classifyToolPart(
	rawToolName: string,
	state: string | undefined,
	opts?: {
		hasPluginQuestion?: boolean;
		hasPluginProblem?: boolean;
		isStreamingMessage?: boolean;
		isMalformedQuestion?: boolean;
		/** True when a backstage worker dispatch was refused synchronously for missing BYOK model/key. */
		isRefusedDispatch?: boolean;
	},
): ToolPartSurface {
	const stem = normalizeToolStem(rawToolName);
	if (opts?.hasPluginProblem) return "inline-card";
	if (opts?.hasPluginQuestion) {
		if (state === "output-available" || state === "output-error") return "inline-card";
		return "activity-rail";
	}

	const descriptor = getCoreToolDescriptor(stem);
	if (descriptor) {
		switch (descriptor.surface) {
			case "silent":
				return "silent";
			case "question-dock":
				return opts?.isMalformedQuestion || state === "output-available" ? "inline-card" : "activity-rail";
			case "problem-dock":
				return state === "input-streaming" ? "activity-rail" : "inline-card";
			case "exhibit-slot":
				return state === "output-available" ? "inline-card" : "activity-rail";
			case "activity-rail":
				if (descriptor.promotesOnRefusedDispatch && state === "output-available" && opts?.isRefusedDispatch) {
					return "inline-card";
				}
				return "activity-rail";
			case "inline-card":
				if (stem === "conclude") {
					return state === "output-available" || state === "input-available" ? "inline-card" : "activity-rail";
				}
				return state === "output-available" || state === "output-error" ? "inline-card" : "activity-rail";
		}
	}

	if (CORE_LOOKUP_TOOL_NAMES.has(stem)) {
		return "activity-rail";
	}
	if (state === "input-streaming") {
		return "activity-rail";
	}
	return "inline-card";
}

export interface PluginClassroomActivity {
	running: string;
	done?: string;
}

export type TranslatedToolActivity = ClassroomToolPhrase;

export interface TranslateToolActivityOptions {
	pluginActivity?: PluginClassroomActivity;
	acpKind?: string;
	acpPath?: string;
}

const MCP_PREFIX_RE = /^mcp__?[^_]+(?:_[0-9a-f]{6,16})?__?(.+)$/i;

/** Strip `tool-` and MCP server prefixes while preserving camelCase boundaries. */
function stripToolPrefixes(rawName: string): string {
	const trimmed = rawName.trim().replace(/^tool-/, "");
	const mcp = MCP_PREFIX_RE.exec(trimmed);
	return mcp?.[1] ?? trimmed;
}

/** Strip `tool-` and MCP server prefixes, returning a lowercase stem. */
export function normalizeToolStem(rawName: string): string {
	return stripToolPrefixes(rawName).toLowerCase();
}

/** Tier 3: translate native ACP `toolCall.kind` + safe basename via `ACP_KIND_PHRASES`. */
function translateAcpKind(kind: string, basename: string | null): TranslatedToolActivity | null {
	const key = kind.toLowerCase();
	const resolver = Object.hasOwn(ACP_KIND_PHRASES, key) ? ACP_KIND_PHRASES[key] : undefined;
	return resolver ? resolver(basename) : null;
}

/** Tier 4: deterministic, 100% leak-proof verb-stem classifier for unknown / future MCP tools.
 *  Never interpolates raw unknown tool names onto the classroom board. */
function translateByVerbStem(stem: string): TranslatedToolActivity {
	const tokens = stem
		.replace(/([a-z])([A-Z])/g, "$1_$2")
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
	const has = (words: readonly string[]) => tokens.some((t) => words.includes(t));

	if (has(["search", "find", "grep", "query", "list", "lookup", "glob", "ls"])) {
		return FALLBACK_ACTIVITY_PHRASES.search;
	}
	if (has(["read", "view", "get", "inspect", "load", "open", "fetch", "browse", "cat", "show"])) {
		return FALLBACK_ACTIVITY_PHRASES.lookup;
	}
	if (has(["run", "exec", "execute", "test", "eval", "compile", "check", "verify", "grade", "shell", "bash", "cmd"])) {
		return FALLBACK_ACTIVITY_PHRASES.exec;
	}
	if (has(["write", "edit", "create", "save", "update", "patch", "build", "generate", "make", "draft"])) {
		return FALLBACK_ACTIVITY_PHRASES.write;
	}
	return FALLBACK_ACTIVITY_PHRASES.generic;
}

/**
 * Translate any tool call (core, subagent, plugin, native ACP, or ad-hoc MCP) into
 * calm, spoiler-free classroom activity copy using `src/core/classroom-phrases.ts`.
 */
export function translateToolActivity(
	toolName: string,
	input?: unknown,
	opts?: TranslateToolActivityOptions,
): TranslatedToolActivity {
	const stem = normalizeToolStem(toolName);
	const inp = asToolInputRecord(input);
	const basename = readInputBasename(inp, opts?.acpPath);
	const ctx = { input: inp, basename };

	// Tier 1: Exhaustive built-in core tools
	if (Object.hasOwn(CORE_TOOL_PHRASES, stem)) {
		return CORE_TOOL_PHRASES[stem as keyof typeof CORE_TOOL_PHRASES](ctx);
	}
	if (stem.startsWith("graph_")) {
		return CORE_TOOL_PHRASES.list_propositions(ctx);
	}
	if (stem.startsWith("plan_")) {
		return CORE_TOOL_PHRASES.plan_init(ctx);
	}

	// Tier 2a: Explicit plugin-declared classroomActivity override (Plugin API v1)
	if (opts?.pluginActivity?.running?.trim()) {
		const running = opts.pluginActivity.running.trim();
		const done = opts.pluginActivity.done?.trim() || null;
		return {
			live: running,
			settled: done,
			category: "other",
			groupKey: done ? `plugin:${stem}:${done}` : null,
		};
	}

	// Tier 2b: Built-in core plugin tool phrase defaults (Arena, etc.)
	if (Object.hasOwn(CORE_PLUGIN_TOOL_PHRASES, stem)) {
		return CORE_PLUGIN_TOOL_PHRASES[stem]!(ctx);
	}

	// Tier 1b: Built-in subagent internal tools (web_search, pdf_extract, write_svg, etc.)
	if (Object.hasOwn(SUBAGENT_INTERNAL_TOOL_PHRASES, stem)) {
		return SUBAGENT_INTERNAL_TOOL_PHRASES[stem]!(ctx);
	}

	// Tier 3: Native Antigravity ACP tool kind
	if (opts?.acpKind) {
		const acp = translateAcpKind(opts.acpKind, basename);
		if (acp) return acp;
	}

	// Tier 4: Leak-proof verb-stem + generic fallback
	return translateByVerbStem(stripToolPrefixes(toolName));
}

/** Convenience translator for ephemeral native ACP `turn-activity` events. */
export function translateAcpActivity(activity: { kind: string; name?: string; path?: string }): TranslatedToolActivity {
	return translateToolActivity(activity.name ?? "", undefined, {
		acpKind: activity.kind,
		acpPath: activity.path,
	});
}

/** Thresholds for honest liveness copy during continuous reasoning presence. */
export const PRESENCE_ELAPSED_SHOW_MS = 8_000;
export const PRESENCE_DEEPEN_MS = 14_000;
export const PRESENCE_STALE_MS = 30_000;

/**
 * Phase-aware, spoiler-free thinking phrase for `TeacherPresence` while the
 * model is connecting, streaming reasoning tokens, or pausing between steps.
 */
export function phaseThinkingLabel(opts: {
	kind?: ChatKind;
	phase?: Phase3;
	evaluating?: boolean;
	isFirstTurn?: boolean;
	waitingPermission?: boolean;
	elapsedMs?: number;
	staleMs?: number;
}): string {
	return resolveThinkingPhrase({
		...opts,
		deepenThresholdMs: PRESENCE_DEEPEN_MS,
		staleThresholdMs: PRESENCE_STALE_MS,
	});
}

/**
 * Collapse completed tool steps into one deduplicated, chronological settled trail.
 * Example: `["Checked your Sky constellations", "Read notes.md"]` -> `"Checked your Sky constellations · Read notes.md"`.
 */
export function collapseSettledSteps(
	steps: ReadonlyArray<{ settled: string | null; groupKey: string | null }>,
): { summary: string | null; items: string[] } {
	const items: string[] = [];
	const seen = new Set<string>();
	for (const step of steps) {
		const text = step.settled?.trim();
		if (!text) continue;
		const key = step.groupKey ?? `text:${text}`;
		if (seen.has(key)) continue;
		seen.add(key);
		items.push(text);
	}
	return {
		summary: items.length > 0 ? items.join(" · ") : null,
		items,
	};
}
