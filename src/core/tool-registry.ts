/**
 * SINGLE DECLARATIVE CORE TOOL CONTRACT (`Workstream 1 — Pillar 1`).
 *
 * Pure, browser-safe registry declaring every built-in core tool ONCE:
 * its surface tier, read-only status, toggleability, local-FS requirement,
 * artifact-renderer expectation, room availability, and Unified Lesson phase gate.
 *
 * Downstream modules derive from this registry instead of hand-maintaining
 * parallel lists:
 *  - `src/core/pending.ts` (`QUESTION_TOOLS`, `TOGGLEABLE_TOOLS`)
 *  - `src/core/teacher-activity.ts` (`CORE_LOOKUP_TOOL_NAMES`, `CORE_SILENT_TOOL_NAMES`,
 *    `IN_PLACE_EXHIBIT_DISPATCH_TOOLS`, `BACKSTAGE_WORKER_DISPATCH_TOOLS`, `classifyToolPart`)
 *  - `src/core/classroom-phrases.ts` (compile-time exhaustiveness check over `CoreToolName`)
 *  - `src/agent/teacher-agent.ts` (`CONVERSATION_TOOL_NAMES`)
 *  - `components/plugin-renderer-meta.ts` (`BUILTIN_ARTIFACT_TOOL_NAMES`, `reservedToolRendererNames`)
 *  - `components/plugin-renderers.tsx` (`isReservedCoreTool`)
 */

export type CoreToolSurface =
	| "silent"        // Never mounts inline or in ActivityRunBlock (`send_to_user`, `plan_init`, `record_explanation_grade`, `record_lesson_evidence`)
	| "activity-rail" // Folds into chronological `ActivityRunBlock` (read-only lookups + backstage workers `pdf`/`research`)
	| "exhibit-slot"  // Reserves `<ChalkWaveSlot />` in place on `output-available` (`demo`, `visual`)
	| "inline-card"   // Dedicated built-in card in `artifactRenderers`
	| "question-dock" // Client-answered dock question (`quiz`, `probe`, `ask_user_question`, `explain`, `recall`)
	| "problem-dock"; // Practice pose (`problem`)

export type CoreToolRoom = "lesson" | "practice" | "skip-challenge" | "curriculum-architect" | "plugin-mode";
export type CoreToolPhaseGate = "any" | "probe-only" | "teach-only";

export interface CoreToolDescriptor {
	readonly name: string;
	readonly surface: CoreToolSurface;
	readonly readOnly: boolean;
	readonly toggleable: boolean;
	readonly requiresLocalFs?: boolean;
	readonly hasArtifactRenderer: boolean;
	readonly promotesOnRefusedDispatch?: boolean;
	readonly legacyReplayOnly?: boolean;
	readonly rooms: readonly CoreToolRoom[];
	readonly lessonPhaseGate?: CoreToolPhaseGate;
}

const ALL_ROOMS: readonly CoreToolRoom[] = ["lesson", "practice", "skip-challenge", "curriculum-architect", "plugin-mode"];

export const CORE_TOOL_REGISTRY = {
	// ── Silent plumbing / state-only tools ───────────────────────────────────
	send_to_user: {
		name: "send_to_user",
		surface: "silent",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "any",
	},
	plan_init: {
		name: "plan_init",
		surface: "silent",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	record_explanation_grade: {
		name: "record_explanation_grade",
		surface: "silent",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	record_lesson_evidence: {
		name: "record_lesson_evidence",
		surface: "silent",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},

	// ── Activity-rail lookups (workspace, Sky, corpus, curriculum, evidence) ─
	read: {
		name: "read",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		requiresLocalFs: true,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	ls: {
		name: "ls",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		requiresLocalFs: true,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	find: {
		name: "find",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		requiresLocalFs: true,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	grep: {
		name: "grep",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		requiresLocalFs: true,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	list_sessions: {
		name: "list_sessions",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		legacyReplayOnly: true,
		rooms: [],
		lessonPhaseGate: "any",
	},
	list_propositions: {
		name: "list_propositions",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		legacyReplayOnly: true,
		rooms: [],
		lessonPhaseGate: "any",
	},
	sky_search: {
		name: "sky_search",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	sky_inspect: {
		name: "sky_inspect",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	read_material: {
		name: "read_material",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	session_evidence: {
		name: "session_evidence",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	curriculum_inspect: {
		name: "curriculum_inspect",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["curriculum-architect", "lesson", "practice", "skip-challenge"],
		lessonPhaseGate: "any",
	},

	// ── Backstage async workers (activity-rail normally; refusal card if refused) ─
	research: {
		name: "research",
		surface: "activity-rail",
		readOnly: true,
		toggleable: true,
		hasArtifactRenderer: true,
		promotesOnRefusedDispatch: true,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	demo: {
		name: "demo",
		surface: "exhibit-slot",
		readOnly: false,
		toggleable: true,
		hasArtifactRenderer: true,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	visual: {
		name: "visual",
		surface: "exhibit-slot",
		readOnly: false,
		toggleable: true,
		hasArtifactRenderer: true,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	pdf: {
		name: "pdf",
		surface: "activity-rail",
		readOnly: true,
		toggleable: false,
		hasArtifactRenderer: true,
		promotesOnRefusedDispatch: true,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},

	// ── Dedicated inline artifact cards ──────────────────────────────────────
	show_image: {
		name: "show_image",
		surface: "inline-card",
		readOnly: true,
		toggleable: false,
		requiresLocalFs: true,
		hasArtifactRenderer: true,
		rooms: ["lesson", "practice", "skip-challenge"],
		lessonPhaseGate: "teach-only",
	},
	probe_done: {
		name: "probe_done",
		surface: "inline-card",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["lesson"],
		lessonPhaseGate: "probe-only",
	},
	conclude: {
		name: "conclude",
		surface: "inline-card",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["practice", "skip-challenge"],
	},
	curriculum_propose_draft: {
		name: "curriculum_propose_draft",
		surface: "inline-card",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["curriculum-architect"],
	},
	curriculum_patch: {
		name: "curriculum_patch",
		surface: "inline-card",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["curriculum-architect"],
	},
	skip_challenge_passed: {
		name: "skip_challenge_passed",
		surface: "inline-card",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["skip-challenge"],
	},

	// ── Client-answered question dock tools ──────────────────────────────────
	quiz: {
		name: "quiz",
		surface: "question-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	probe: {
		name: "probe",
		surface: "question-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "probe-only",
	},
	ask_user_question: {
		name: "ask_user_question",
		surface: "question-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ALL_ROOMS,
		lessonPhaseGate: "any",
	},
	explain: {
		name: "explain",
		surface: "question-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "teach-only",
	},
	recall: {
		name: "recall",
		surface: "question-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: false,
		rooms: ["lesson"],
		lessonPhaseGate: "probe-only",
	},

	// ── Practice problem dock tool ───────────────────────────────────────────
	problem: {
		name: "problem",
		surface: "problem-dock",
		readOnly: false,
		toggleable: false,
		hasArtifactRenderer: true,
		rooms: ["practice", "skip-challenge"],
	},
} as const satisfies Record<string, CoreToolDescriptor>;

export type CoreToolName = keyof typeof CORE_TOOL_REGISTRY;

/** Legacy / subagent / ACP lookup aliases folded into lookup classification & reservation. */
export const CORE_LOOKUP_ALIAS_NAMES: ReadonlySet<string> = new Set([
	"read_file",
	"list_files",
	"glob",
	"find_propositions",
	"find_candidates",
	"list_chains",
]);

const REGISTRY_ENTRIES: readonly CoreToolDescriptor[] = Object.values(CORE_TOOL_REGISTRY);

/** Every canonical built-in core tool name. */
export const CORE_TOOL_NAMES: readonly CoreToolName[] = Object.freeze(
	Object.keys(CORE_TOOL_REGISTRY) as CoreToolName[],
);

/** Built-in silent tools (never mount inline or in ActivityRunBlock). */
export const CORE_SILENT_TOOL_NAMES: ReadonlySet<string> = new Set(
	REGISTRY_ENTRIES.filter((d) => d.surface === "silent").map((d) => d.name),
);

/** Built-in question-dock tools derived from `CORE_TOOL_REGISTRY`. */
export const CORE_QUESTION_TOOL_NAMES = Object.freeze(
	REGISTRY_ENTRIES.filter((d) => d.surface === "question-dock").map((d) => d.name),
) as readonly ("quiz" | "probe" | "ask_user_question" | "explain" | "recall")[];

/** Built-in user-toggleable tools derived from `CORE_TOOL_REGISTRY`. */
export const CORE_TOGGLEABLE_TOOL_NAMES = Object.freeze(
	REGISTRY_ENTRIES.filter((d) => d.toggleable).map((d) => d.name),
) as readonly ("research" | "demo" | "visual")[];

/** Built-in artifact card tool names (`hasArtifactRenderer === true`). */
export const CORE_BUILTIN_ARTIFACT_TOOL_NAMES: readonly CoreToolName[] = Object.freeze(
	REGISTRY_ENTRIES.filter((d) => d.hasArtifactRenderer).map((d) => d.name as CoreToolName),
);

/** Built-in read-only lookup tools + legacy/ACP aliases that collapse into `ActivityRunBlock`. */
export const CORE_REGISTRY_LOOKUP_TOOL_NAMES: ReadonlySet<string> = new Set([
	...REGISTRY_ENTRIES.filter((d) => d.surface === "activity-rail" && !d.promotesOnRefusedDispatch).map((d) => d.name),
	...CORE_LOOKUP_ALIAS_NAMES,
]);

/** Async exhibit dispatch tools (`surface === "exhibit-slot"`). */
export const CORE_EXHIBIT_SLOT_TOOL_NAMES: ReadonlySet<string> = new Set(
	REGISTRY_ENTRIES.filter((d) => d.surface === "exhibit-slot").map((d) => d.name),
);

/** Async backstage reading workers (`surface === "activity-rail" && promotesOnRefusedDispatch`). */
export const CORE_BACKSTAGE_WORKER_TOOL_NAMES: ReadonlySet<string> = new Set(
	REGISTRY_ENTRIES.filter((d) => d.surface === "activity-rail" && d.promotesOnRefusedDispatch).map((d) => d.name),
);

/** Every exclusive built-in core tool name (plus lookup aliases) that plugins may never override or leak to generic cards. */
export const CORE_RESERVED_TOOL_NAMES: ReadonlySet<string> = new Set([
	...CORE_TOOL_NAMES,
	...CORE_LOOKUP_ALIAS_NAMES,
]);

export function getCoreToolDescriptor(toolName: string): CoreToolDescriptor | undefined {
	return Object.hasOwn(CORE_TOOL_REGISTRY, toolName)
		? CORE_TOOL_REGISTRY[toolName as CoreToolName]
		: undefined;
}

export function isReservedCoreTool(toolName: string): boolean {
	return CORE_RESERVED_TOOL_NAMES.has(toolName);
}
