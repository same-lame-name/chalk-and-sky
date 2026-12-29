/**
 * The pure prompt-segment grammar (`P-WS1` 4-layer architecture):
 * segment-path validation, room agent types, session-invariant composition
 * context, and shared segment metadata — ZERO fs. Discovery (reading the
 * agent's prompt tree) lives in the agent layer (`src/agent/prompt-segments.ts`);
 * override-file CRUD lives in `src/store/prompt-overrides.ts`. Both import
 * THIS grammar so mirror-layout rules are defined exactly once.
 *
 * Path grammar: "system-prompt.md" (the shared base), "shared/<fragment>",
 * "<room>/<fragment>" — where <fragment> is numeric-prefixed + .md
 * (e.g. 20-teaching.md). POSIX-relative, no traversal, no nesting.
 */

import type { PromptLayer } from "./personas.ts";
import { CHAT_KIND_RE } from "./contracts/chat.ts";

/** A prompt fragment: numeric order key + .md (e.g. 20-teaching.md). Nothing else loads. */
export const FRAGMENT_RE = /^\d+-[\w.-]+\.md$/;

/** Built-in foreground room prompt ids (plus legacy split aliases and plugin-declared session modes). */
export type PromptAgent =
	| "lesson"
	| "skip-challenge"
	| "curriculum-architect"
	| "side-chat"
	| "prober"
	| "teacher"
	| "practice"
	| (string & {});

/** True when `agent` is a syntactically valid built-in or plugin-mode prompt agent id. */
export function isValidPromptAgent(agent: unknown): agent is PromptAgent {
	return (
		typeof agent === "string" &&
		(agent === "lesson" ||
			agent === "skip-challenge" ||
			agent === "curriculum-architect" ||
			agent === "side-chat" ||
			agent === "prober" ||
			agent === "teacher" ||
			agent === "practice" ||
			CHAT_KIND_RE.test(agent))
	);
}

/**
 * Pure, serializable session-invariant & tool-aligned prompt composition context (`P-WS1`).
 *
 * Prefix Inclusion Law: every predicate here is either strictly immutable for
 * the lifetime of a chat (`curriculumLinked`, `browserOnly`, `sideParentKind`)
 * OR already aligned with wire tool-array / plugin configuration (`skyEnabled`,
 * `quizzingMechanic`, `enabledJobTools`, `richCodeBlocksEnabled`), guaranteeing
 * zero extra mid-session KV-cache invalidations.
 */
export interface PromptCompositionContext {
	/** True when this sitting is linked to a curriculum step (mounts `shared/19-curriculum-room.md`). */
	readonly curriculumLinked?: boolean;
	/** True in browser-only deployment (omits desktop filesystem fragment `shared/30-learner-files.md`). */
	readonly browserOnly?: boolean;
	/** True when Your Sky memory/tools are enabled (`shared/17-learning-evidence.md`). */
	readonly skyEnabled?: boolean;
	/** Active quizzing mechanic (`choice` vs. `free`) gating `21-choice-craft`+`25-confidence` vs. `21-free-recall`. */
	readonly quizzingMechanic?: "choice" | "free";
	/** User-toggleable subagent tools gating `teacher/{40-jobs,50-demos,55-images}.md`. */
	readonly enabledJobTools?: {
		readonly research?: boolean;
		readonly demo?: boolean;
		readonly visual?: boolean;
	};
	/** Parent session kind for Side-Chat (`curriculum-architect` enables `side-chat/10-discuss-context.md`). */
	readonly sideParentKind?: string;
	/** True when the `rich-code-blocks` instrument plugin is active (gates `side-chat/25-inline-tikz.md`). */
	readonly richCodeBlocksEnabled?: boolean;
}

/** One segment of one room's composed prompt. */
export interface PromptSegmentInfo {
	/** The override/store key — mirrors the source layout ("system-prompt.md",
	 *  "shared/29-study-materials.md", "teacher/20-teaching.md"). Stable across
	 *  rooms: shared fragments use the SAME path everywhere. */
	path: string;
	/** The source text (what the segment runs without an override). */
	sourceText: string;
	/** The user's override text, or null when no file exists on disk. */
	overrideText: string | null;
	/** Effective state: the settings switch AND the file both present. */
	enabled: boolean;
	/** True for segments shared across multiple rooms (base + `shared/` fragments). */
	shared: boolean;
	/** Orthogonal prompt architecture layer: posture (L0), doctrine (L1), mechanics (L2), or voice (L3). */
	layer?: PromptLayer;
	/** Concise human-readable description of what this prompt segment governs. */
	description?: string;
	/** Optional human-readable condition note for conditional L2 segments (shown in Developer Mode). */
	conditionHint?: string;
}

/** Validate a segment path against the mirror-layout rules (see module
 *  doc). Exported for the routes, which also check membership in the
 *  CURRENT source segment list. */
export function isValidSegmentPath(segmentPath: string): boolean {
	if (segmentPath === "system-prompt.md") return true;
	const m = /^([a-z][a-z0-9-]*)\/([\w.-]+\.md)$/.exec(segmentPath);
	if (!m || m[1] === undefined || m[2] === undefined) return false;
	return FRAGMENT_RE.test(m[2]);
}
