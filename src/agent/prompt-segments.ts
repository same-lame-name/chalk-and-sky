/**
 * THE canonical 4-layer prompt-segment discovery, conditional composition &
 * override resolution (`P-WS1`).
 *
 * Every foreground room composes declaratively from `ROOM_MANIFESTS` in strict
 * attention-geometry order:
 *   Layer 0 (`posture`)   — room posture / phase exclusivity gates (primacy anchor)
 *   Layer 1 (`doctrine`)  — immutable pedagogical & epistemic doctrine
 *   Layer 2 (`mechanics`) — session-invariant & tool-aligned operational mechanics
 *   Layer 3 (`voice`)     — orthogonal swappable voice (`shared/10-voice.md`, recency anchor)
 *     (+ `side-chat/90-style.md` pinned at final tail as `"mechanics"` for Side-Chat)
 *
 * Catalog vs. Runtime Split (`C-2`):
 *   - `listCatalogSegments(agent)` / `effectiveCatalogPromptSegments(agent, switches)`:
 *     returns ALL overridable segments + `conditionHint` for Settings UI & `allSegmentPaths()`.
 *   - `listActiveSegments(agent, ctx?)` / `effectivePromptSegments(agent, switches, ctx?)`:
 *     evaluates session-invariant / tool-aligned predicates; omitted `ctx` defaults to
 *     standard desktop `choice` standalone runtime so mutually exclusive fragments
 *     (`shared/21-choice-craft.md` vs. `shared/21-free-recall.md`) NEVER co-compose.
 */

import fs from "node:fs";
import path from "node:path";
import { PATHS, PROMPTS_OVERRIDE_DIR } from "../../config.ts";
import {
	FRAGMENT_RE,
	isValidSegmentPath,
	type PromptAgent,
	type PromptCompositionContext,
	type PromptSegmentInfo,
} from "../core/prompt-segments.ts";
import {
	classifyPromptSegmentLayer,
	DEFAULT_PERSONA_ID,
	formatPersonaVoiceOverlay,
	VOICE_SEGMENT_PATH,
	type PersonaDefinition,
	type PromptLayer,
} from "../core/personas.ts";

const PROMPTS_DIR = path.join(PATHS.root, "src", "agent", "prompts");

export interface SourceSegment {
	readonly path: string;
	readonly shared: boolean;
	readonly file: string;
	readonly layer: PromptLayer;
	readonly description?: string;
	readonly conditionHint?: string;
}

/** Single-source human-readable descriptions for every built-in and shared prompt segment. */
export const PROMPT_SEGMENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
	"system-prompt.md": "Core classroom identity and foundational instructions for lessons.",
	"lesson/00-phase-gate.md": "Separates the opening diagnostic probe from the active teaching phase.",
	"lesson/19-curriculum-lesson.md": "Lesson-only curriculum wiring for probe reads, plan objectives, banked problems, and local detours.",
	"prober/10-probe-doctrine.md": "How the opening probe maps what you already know before teaching begins.",
	"teacher/05-method.md": "Core pedagogical principles guiding how concepts are derived and taught.",
	"teacher/10-planning.md": "How the lesson plan tree is structured, sequenced, and adapted.",
	"teacher/20-teaching.md": "Step-by-step teaching cadence, explanation craft, and pacing.",
	"teacher/28-predictions.md": "How prediction questions set up intuition before explaining a concept.",
	"teacher/30-question-principles.md": "Standards for teach-phase understanding checks and explanations.",
	"teacher/40-jobs.md": "When and how to dispatch background web research to verify details.",
	"teacher/50-demos.md": "When and how to build interactive demonstrations.",
	"teacher/55-images.md": "Precision static SVG figures, learner image annotation, and PDF figure cropping.",
	"practice/00-base.md": "Practice room identity and session loop mechanics.",
	"practice/10-doctrine.md": "How practice problems are selected, calibrated, and coached.",
	"skip-challenge/00-base.md": "Skip Challenge role and test-out assessment tool mechanics.",
	"skip-challenge/10-verification-doctrine.md": "Zero-hint mastery verification rules for testing out of a curriculum step.",
	"curriculum-architect/00-posture-gate.md": "Separates drafting a new curriculum path from discussing an active one.",
	"curriculum-architect/00-base.md": "Curriculum Architect role and ground-truth rules for multi-week paths.",
	"curriculum-architect/10-design-doctrine.md": "How new curricula are grounded in materials, structured into prerequisites, and sized.",
	"curriculum-architect/20-revision-doctrine.md": "How active curricula are reviewed, diagnosed, and revised in Discuss.",
	"side-chat/00-base.md": "Side Notes clarification helper role inside lessons, practice, and curricula.",
	"side-chat/10-discuss-context.md": "Context rules for side notes opened inside a Curriculum Discuss thread.",
	"side-chat/20-compact-formatting.md": "Math, citation, and concise layout rules for margin replies.",
	"side-chat/25-inline-tikz.md": "When to draw compact inline diagrams or plots inside side notes.",
	"side-chat/90-style.md": "Tail-pinned brevity rules keeping side replies short and focused.",
	"arena/00-base.md": "Arena proctor identity and timed competitive problem mechanics.",
	"arena/10-themecp-doctrine.md": "ThemeCP contest loop, scoring, and surgical upsolve coaching rules.",
	"shared/10-voice.md": "Tone, directness, and prose voice across rooms.",
	"shared/15-accuracy.md": "Epistemic honesty and verification rules to prevent hallucinated claims.",
	"shared/16-mental-model.md": "How to read your thinking traces to diagnose reasoning, not just answers.",
	"shared/17-learning-evidence.md": "How to consult Your Sky for prior ideas and cold-retrieval mastery evidence.",
	"shared/18-saved-session-evidence.md": "How to search earlier sessions selectively for past steps and agreements.",
	"shared/19-curriculum-room.md": "How a lesson or practice sitting coordinates with its parent curriculum step.",
	"shared/20-question-tools.md": "Mechanics for graded questions and open-ended check tools.",
	"shared/21-choice-craft.md": "Option design and explanation rules for multiple-choice questions.",
	"shared/21-free-recall.md": "Grading and answer-commitment rules for free-recall questions.",
	"shared/22-tool-prerequisites.md": "Rules for calling tools directly when required inputs are already known.",
	"shared/25-confidence.md": "How to interpret your confidence self-assessment alongside answers.",
	"shared/29-study-materials.md": "How to read attached books, PDFs, folders, and notes via study materials.",
	"shared/30-learner-files.md": "How to locate and read unattached local files you reference on desktop.",
	"shared/35-side-conversations.md": "How recorded side-note exchanges inform the main conversation.",
	"shared/40-formatting.md": "Markdown, math notation, and document-style formatting standards.",
};

interface ResolvedPromptContext {
	readonly curriculumLinked: boolean;
	readonly browserOnly: boolean;
	readonly skyEnabled: boolean;
	readonly quizzingMechanic: "choice" | "free";
	readonly enabledJobTools: {
		readonly research: boolean;
		readonly demo: boolean;
		readonly visual: boolean;
	};
	readonly sideParentKind?: string;
	readonly richCodeBlocksEnabled: boolean;
}

interface SegmentSpec {
	readonly path: string;
	readonly shared: boolean;
	readonly file: string;
	readonly layer: PromptLayer;
	readonly when?: (ctx: ResolvedPromptContext) => boolean;
	readonly conditionHint?: string;
}

function resolvePromptContext(ctx?: PromptCompositionContext): ResolvedPromptContext {
	return {
		curriculumLinked: ctx?.curriculumLinked ?? false,
		browserOnly: ctx?.browserOnly ?? false,
		skyEnabled: ctx?.skyEnabled ?? true,
		quizzingMechanic: ctx?.quizzingMechanic ?? "choice",
		enabledJobTools: {
			research: ctx?.enabledJobTools?.research ?? true,
			demo: ctx?.enabledJobTools?.demo ?? true,
			visual: ctx?.enabledJobTools?.visual ?? true,
		},
		sideParentKind: ctx?.sideParentKind,
		richCodeBlocksEnabled: ctx?.richCodeBlocksEnabled ?? true,
	};
}

function seg(
	segmentPath: string,
	opts?: {
		shared?: boolean;
		when?: (ctx: ResolvedPromptContext) => boolean;
		conditionHint?: string;
	},
): SegmentSpec {
	const file =
		segmentPath === "system-prompt.md"
			? PATHS.teacherPrompt
			: path.join(PROMPTS_DIR, ...segmentPath.split("/"));
	return {
		path: segmentPath,
		shared: opts?.shared ?? (segmentPath === "system-prompt.md" || segmentPath.startsWith("shared/")),
		file,
		layer: classifyPromptSegmentLayer(segmentPath),
		...(opts?.when ? { when: opts.when } : {}),
		...(opts?.conditionHint ? { conditionHint: opts.conditionHint } : {}),
	};
}

const whenSky = { when: (ctx: ResolvedPromptContext) => ctx.skyEnabled, conditionHint: "When Your Sky is enabled" };
const whenCurriculum = { when: (ctx: ResolvedPromptContext) => ctx.curriculumLinked, conditionHint: "Inside curriculum steps" };
const whenDesktop = { when: (ctx: ResolvedPromptContext) => !ctx.browserOnly, conditionHint: "Desktop mode" };
const whenChoice = { when: (ctx: ResolvedPromptContext) => ctx.quizzingMechanic === "choice", conditionHint: "Multiple choice quizzing" };
const whenFree = { when: (ctx: ResolvedPromptContext) => ctx.quizzingMechanic === "free", conditionHint: "Free recall quizzing" };
const whenResearch = { when: (ctx: ResolvedPromptContext) => ctx.enabledJobTools.research, conditionHint: "When Web research is enabled" };
const whenDemo = {
	when: (ctx: ResolvedPromptContext) => ctx.enabledJobTools.demo,
	conditionHint: "When interactive demos are enabled",
};
const whenVisual = {
	when: (ctx: ResolvedPromptContext) => ctx.enabledJobTools.visual,
	conditionHint: "When visual figures are enabled",
};
const whenDiscussSide = {
	when: (ctx: ResolvedPromptContext) => ctx.sideParentKind === "curriculum-architect",
	conditionHint: "Curriculum Discuss threads",
};
const whenRichCodeBlocks = {
	when: (ctx: ResolvedPromptContext) => ctx.richCodeBlocksEnabled,
	conditionHint: "When Rich Code Blocks is enabled",
};

/** Curated shared fragments composed by Curriculum Architect (L1 accuracy + L2 mechanics + L3 voice).
 *  Intentionally omits `16-mental-model.md`, `20-question-tools.md`, `22-tool-prerequisites.md`, and `25-confidence.md`. */
export const ARCHITECT_SHARED_FRAGMENTS = [
	"15-accuracy.md",
	"17-learning-evidence.md",
	"18-saved-session-evidence.md",
	"29-study-materials.md",
	"30-learner-files.md",
	"35-side-conversations.md",
	"40-formatting.md",
	"10-voice.md",
] as const;

const LESSON_SHARED_L2: readonly SegmentSpec[] = [
	seg("shared/17-learning-evidence.md", whenSky),
	seg("shared/18-saved-session-evidence.md"),
	seg("shared/19-curriculum-room.md", whenCurriculum),
	seg("shared/20-question-tools.md"),
	seg("shared/21-choice-craft.md", whenChoice),
	seg("shared/21-free-recall.md", whenFree),
	seg("shared/22-tool-prerequisites.md"),
	seg("shared/25-confidence.md", whenChoice),
	seg("shared/29-study-materials.md"),
	seg("shared/30-learner-files.md", whenDesktop),
	seg("shared/35-side-conversations.md"),
	seg("shared/40-formatting.md"),
];

const PRACTICE_SHARED_L2: readonly SegmentSpec[] = [
	seg("shared/17-learning-evidence.md", whenSky),
	seg("shared/18-saved-session-evidence.md"),
	seg("shared/19-curriculum-room.md", whenCurriculum),
	seg("shared/22-tool-prerequisites.md"),
	seg("shared/29-study-materials.md"),
	seg("shared/30-learner-files.md", whenDesktop),
	seg("shared/35-side-conversations.md"),
	seg("shared/40-formatting.md"),
];

const SKIP_CHALLENGE_SHARED_L2: readonly SegmentSpec[] = [
	seg("shared/17-learning-evidence.md", whenSky),
	seg("shared/18-saved-session-evidence.md"),
	seg("shared/19-curriculum-room.md"),
	seg("shared/22-tool-prerequisites.md"),
	seg("shared/29-study-materials.md"),
	seg("shared/30-learner-files.md", whenDesktop),
	seg("shared/35-side-conversations.md"),
	seg("shared/40-formatting.md"),
];

const ARCHITECT_SHARED_L2: readonly SegmentSpec[] = [
	seg("shared/17-learning-evidence.md", whenSky),
	seg("shared/18-saved-session-evidence.md"),
	seg("shared/29-study-materials.md"),
	seg("shared/30-learner-files.md", whenDesktop),
	seg("shared/35-side-conversations.md"),
	seg("shared/40-formatting.md"),
];

const PLUGIN_MODE_SHARED_L2: readonly SegmentSpec[] = [
	seg("shared/17-learning-evidence.md", whenSky),
	seg("shared/18-saved-session-evidence.md"),
	seg("shared/22-tool-prerequisites.md"),
	seg("shared/29-study-materials.md"),
	seg("shared/30-learner-files.md", whenDesktop),
	seg("shared/35-side-conversations.md"),
	seg("shared/40-formatting.md"),
];

/**
 * Declarative 4-layer composition manifests (`L0 → L1 → L2 → L3`) for every built-in room
 * plus legacy split aliases (`prober`, `teacher`) retained for test compatibility.
 */
export const ROOM_MANIFESTS: Readonly<Record<string, readonly SegmentSpec[]>> = {
	lesson: [
		// L0: Posture / Phase Gate
		seg("lesson/00-phase-gate.md"),
		// L1: Immutable Pedagogical & Epistemic Doctrine
		seg("system-prompt.md", { shared: true }),
		seg("prober/10-probe-doctrine.md"),
		seg("teacher/05-method.md"),
		seg("teacher/10-planning.md"),
		seg("teacher/20-teaching.md"),
		seg("teacher/28-predictions.md"),
		seg("teacher/30-question-principles.md"),
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		// L2: Operational Mechanics (Tool-Aligned & Session-Invariant)
		seg("teacher/40-jobs.md", whenResearch),
		seg("teacher/50-demos.md", whenDemo),
		seg("teacher/55-images.md", whenVisual),
		seg("shared/17-learning-evidence.md", whenSky),
		seg("shared/18-saved-session-evidence.md"),
		seg("shared/19-curriculum-room.md", whenCurriculum),
		seg("lesson/19-curriculum-lesson.md", { shared: false, ...whenCurriculum }),
		seg("shared/20-question-tools.md"),
		seg("shared/21-choice-craft.md", whenChoice),
		seg("shared/21-free-recall.md", whenFree),
		seg("shared/22-tool-prerequisites.md"),
		seg("shared/25-confidence.md", whenChoice),
		seg("shared/29-study-materials.md"),
		seg("shared/30-learner-files.md", whenDesktop),
		seg("shared/35-side-conversations.md"),
		seg("shared/40-formatting.md"),
		// L3: Orthogonal Swappable Voice (Recency Anchor)
		seg(VOICE_SEGMENT_PATH),
	],
	practice: [
		// L1: Immutable Doctrine
		seg("practice/00-base.md"),
		seg("practice/10-doctrine.md"),
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		// L2: Operational Mechanics
		...PRACTICE_SHARED_L2,
		// L3: Orthogonal Swappable Voice
		seg(VOICE_SEGMENT_PATH),
	],
	"skip-challenge": [
		// L1: Immutable Verification Doctrine (ZERO practice/10-doctrine.md!)
		seg("skip-challenge/00-base.md"),
		seg("skip-challenge/10-verification-doctrine.md"),
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		// L2: Operational Mechanics (always curriculum-linked)
		...SKIP_CHALLENGE_SHARED_L2,
		// L3: Orthogonal Swappable Voice
		seg(VOICE_SEGMENT_PATH),
	],
	"curriculum-architect": [
		// L0: Posture Gate (Draft vs. Discuss)
		seg("curriculum-architect/00-posture-gate.md"),
		// L1: Immutable Doctrine (omits shared/16-mental-model.md)
		seg("curriculum-architect/00-base.md"),
		seg("curriculum-architect/10-design-doctrine.md"),
		seg("curriculum-architect/20-revision-doctrine.md"),
		seg("shared/15-accuracy.md"),
		// L2: Operational Mechanics (omits 20-question-tools, 22-tool-prerequisites, 25-confidence)
		...ARCHITECT_SHARED_L2,
		// L3: Orthogonal Swappable Voice
		seg(VOICE_SEGMENT_PATH),
	],
	"side-chat": [
		// L1: Immutable Doctrine
		seg("side-chat/00-base.md"),
		seg("shared/15-accuracy.md"),
		// L2: Operational Mechanics
		seg("side-chat/10-discuss-context.md", whenDiscussSide),
		seg("side-chat/20-compact-formatting.md"),
		seg("side-chat/25-inline-tikz.md", whenRichCodeBlocks),
		// L3: Orthogonal Swappable Voice
		seg(VOICE_SEGMENT_PATH),
		// Tail-pinned brevity rule classified strictly as "mechanics" (C-3: never overwritten by Persona swap)
		seg("side-chat/90-style.md"),
	],
	// Legacy split aliases retained for unit tests & backward compatibility
	prober: [
		seg("system-prompt.md", { shared: true }),
		seg("prober/10-probe-doctrine.md"),
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		...LESSON_SHARED_L2,
		seg(VOICE_SEGMENT_PATH),
	],
	teacher: [
		seg("system-prompt.md", { shared: true }),
		seg("teacher/05-method.md"),
		seg("teacher/10-planning.md"),
		seg("teacher/20-teaching.md"),
		seg("teacher/28-predictions.md"),
		seg("teacher/30-question-principles.md"),
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		seg("teacher/40-jobs.md", whenResearch),
		seg("teacher/50-demos.md", whenDemo),
		seg("teacher/55-images.md", whenVisual),
		...LESSON_SHARED_L2,
		seg(VOICE_SEGMENT_PATH),
	],
};

const INTERNAL_PROMPT_DIRS = new Set([
	"lesson",
	"prober",
	"teacher",
	"practice",
	"skip-challenge",
	"curriculum-architect",
	"side-chat",
	"shared",
	"titler",
]);

/** Discover every canonical room prompt agent shipped under `src/agent/prompts/`:
 *  `["lesson", "practice", "skip-challenge", "curriculum-architect", "side-chat", ...extraPluginModes]`. */
export function discoverPromptAgents(): PromptAgent[] {
	const builtin: PromptAgent[] = [
		"lesson",
		"practice",
		"skip-challenge",
		"curriculum-architect",
		"side-chat",
	];
	const extra: string[] = [];
	if (fs.existsSync(PROMPTS_DIR)) {
		for (const ent of fs.readdirSync(PROMPTS_DIR, { withFileTypes: true })) {
			if (!ent.isDirectory()) continue;
			const name = ent.name;
			if (INTERNAL_PROMPT_DIRS.has(name)) continue;
			const dir = path.join(PROMPTS_DIR, name);
			if (fs.readdirSync(dir).some((f) => FRAGMENT_RE.test(f))) extra.push(name);
		}
	}
	return [...builtin, ...extra.sort()];
}

/** Absolute path for an override file (unchecked — validate first). */
function overrideFileFor(segmentPath: string): string {
	return path.join(PROMPTS_OVERRIDE_DIR, ...segmentPath.split("/"));
}

/** Read one override file, or null when absent/invalid — the composition
 *  side's reader (the store's readOverride is the same mirror layout,
 *  kept separate because the layers may not import each other). */
export function readPromptOverride(segmentPath: string): string | null {
	if (!isValidSegmentPath(segmentPath)) return null;
	try {
		return fs.readFileSync(overrideFileFor(segmentPath), "utf-8");
	} catch {
		return null;
	}
}

function manifestForAgent(agent: PromptAgent): readonly SegmentSpec[] {
	const builtin = ROOM_MANIFESTS[agent];
	if (builtin) return builtin;
	// Dynamic discovery for plugin-declared session modes (e.g. arena).
	const dir = path.join(PROMPTS_DIR, agent);
	const ownSpecs: SegmentSpec[] = [];
	if (fs.existsSync(dir)) {
		const fragments = fs.readdirSync(dir).filter((f) => FRAGMENT_RE.test(f)).sort();
		for (const f of fragments) {
			ownSpecs.push(seg(`${agent}/${f}`, { shared: false }));
		}
	}
	return [
		...ownSpecs,
		seg("shared/15-accuracy.md"),
		seg("shared/16-mental-model.md"),
		...PLUGIN_MODE_SHARED_L2,
		seg(VOICE_SEGMENT_PATH),
	];
}

function toSourceSegment(spec: SegmentSpec): SourceSegment {
	const description = PROMPT_SEGMENT_DESCRIPTIONS[spec.path];
	return {
		path: spec.path,
		shared: spec.shared,
		file: spec.file,
		layer: spec.layer,
		...(description ? { description } : {}),
		...(spec.conditionHint ? { conditionHint: spec.conditionHint } : {}),
	};
}

/**
 * List ALL overridable catalog segments for a room (ignoring conditional `when`
 * predicates), carrying `layer` and `conditionHint` for Settings UI and
 * `allSegmentPaths()` route validation (`C-2`).
 */
export function listCatalogSegments(agent: PromptAgent): SourceSegment[] {
	return manifestForAgent(agent).map(toSourceSegment);
}

/**
 * List the ACTIVE runtime segments for a room given `ctx` in strict
 * `L0 → L1 → L2 → L3` composition order (`C-2`).
 * Omitted `ctx` defaults to standard desktop `choice` standalone runtime so
 * mutually exclusive fragments (`21-choice-craft.md` vs. `21-free-recall.md`)
 * NEVER co-compose.
 */
export function listActiveSegments(
	agent: PromptAgent,
	ctx?: PromptCompositionContext,
): SourceSegment[] {
	const resolved = resolvePromptContext(ctx);
	return manifestForAgent(agent)
		.filter((spec) => !spec.when || spec.when(resolved))
		.map(toSourceSegment);
}

/** Compatibility alias for `listActiveSegments(agent, ctx?)`. */
export function listSourceSegments(
	agent: PromptAgent,
	ctx?: PromptCompositionContext,
): SourceSegment[] {
	return listActiveSegments(agent, ctx);
}

function hydrateSegments(
	segments: readonly SourceSegment[],
	switches: Record<string, boolean>,
): PromptSegmentInfo[] {
	return segments.map((segment) => {
		let sourceText: string;
		try {
			sourceText = fs.readFileSync(segment.file, "utf-8");
		} catch {
			sourceText = "";
		}
		const overrideText = readPromptOverride(segment.path);
		return {
			path: segment.path,
			sourceText,
			overrideText,
			enabled: switches[segment.path] === true && overrideText !== null,
			shared: segment.shared,
			layer: segment.layer,
			...(segment.description ? { description: segment.description } : {}),
			...(segment.conditionHint ? { conditionHint: segment.conditionHint } : {}),
		};
	});
}

/** Effective catalog view (ALL overridable segments + `conditionHint`) for Settings UI. */
export function effectiveCatalogPromptSegments(
	agent: PromptAgent,
	switches: Record<string, boolean>,
): PromptSegmentInfo[] {
	return hydrateSegments(listCatalogSegments(agent), switches);
}

/** Effective runtime segment view (active segments for `ctx`) with source, override & switch state. */
export function effectivePromptSegments(
	agent: PromptAgent,
	switches: Record<string, boolean>,
	ctx?: PromptCompositionContext,
): PromptSegmentInfo[] {
	return hydrateSegments(listActiveSegments(agent, ctx), switches);
}

/**
 * Resolve effective prompt texts in strict `L0 → L1 → L2 → L3` order with
 * optional Layer 3 Persona overlay.
 * - Default persona (absent, `"default"`, or no `voicePrompt`) preserves
 *   exact source/override text.
 * - Non-default personas replace STRICTLY `s.path === VOICE_SEGMENT_PATH`
 *   (`shared/10-voice.md`) (`C-3`) so tail-pinned mechanics (`side-chat/90-style.md`)
 *   and L0/L1/L2 segments are never overwritten.
 */
export function resolveLayeredPromptTexts(
	agent: PromptAgent,
	switches: Record<string, boolean> = {},
	persona?: PersonaDefinition,
	options?: {
		readonly promptContext?: PromptCompositionContext;
		readonly excludeSegments?: readonly string[];
	},
): string[] {
	const excluded = options?.excludeSegments?.length ? new Set(options.excludeSegments) : null;
	const segments = effectivePromptSegments(agent, switches, options?.promptContext).filter(
		(s) => !excluded || !excluded.has(s.path),
	);
	const customVoice =
		persona && persona.id !== DEFAULT_PERSONA_ID && persona.voicePrompt?.trim()
			? formatPersonaVoiceOverlay(persona.voicePrompt)
			: null;
	return segments
		.map((s) => {
			if (s.enabled) return s.overrideText!;
			if (customVoice && s.path === VOICE_SEGMENT_PATH) {
				return customVoice;
			}
			return s.sourceText;
		})
		.map((t) => t.trim())
		.filter(Boolean);
}

/** Every known overridable segment path across all canonical rooms (route validation). */
export function allSegmentPaths(): string[] {
	const paths = new Set<string>();
	for (const agent of discoverPromptAgents()) {
		for (const segment of listCatalogSegments(agent)) paths.add(segment.path);
	}
	return [...paths].sort();
}
