/**
 * CENTRALIZED CLASSROOM ACTIVITY PHRASE CONTRACT (Single Source of Truth).
 *
 * Every tool, subagent, core plugin, native ACP event, thinking state, and
 * fallback in Chalk & Sky declares its learner-facing classroom copy HERE.
 *
 * Contributor Contract (read before adding a new tool, subagent, or plugin):
 *   1. New core tool? Add its stem to `CoreToolPhraseId` and `CORE_TOOL_PHRASES`
 *      (TypeScript enforces exhaustive coverage).
 *   2. New background `JobKind`? `SUBAGENT_PHRASES` is `Record<JobKind, ...>` —
 *      TypeScript will fail to compile until you supply running, done, arrival,
 *      failure, abort, and delivery-failure phrases.
 *   3. New core plugin tool? Add it to `CORE_PLUGIN_TOOL_PHRASES` (and/or declare
 *      `classroomActivity: { running, done }` on `PluginToolRenderer` in Plugin API v1).
 *   4. New subagent internal tool? Add it to `SUBAGENT_INTERNAL_TOOL_PHRASES`.
 *   5. Voice laws (vision.md Principle 2 & @impeccable clarify.md):
 *      - Sentence case, plain warm classroom English.
 *      - Present-tense `live` phrases end with `…`; past-tense `settled` phrases have no period.
 *      - NEVER expose raw tool names, JSON, OS directory paths, regexes, or spoiler fields.
 *      - Unknown / future MCP tools fall back to safe verb-stem buckets and a leak-proof
 *        generic phrase (never interpolating raw unknown tool names onto the board).
 */

import type { ChatKind } from "./contracts/chat.ts";
import type { JobKind, PdfResult, ResearchResult } from "./contracts/jobs.ts";
import type { Phase3 } from "./phases.ts";
import { isBuiltinSessionMode } from "./session-modes.ts";
import type { CoreToolName } from "./tool-registry.ts";

// ─── Shared Safe Argument Sanitizers ─────────────────────────────────────────

/** Extract a safe display filename (basename only — never full OS paths). */
export function safeBasename(rawPath: unknown): string | null {
	if (typeof rawPath !== "string") return null;
	const cleaned = rawPath.trim().replace(/[\\/]+$/, "");
	if (!cleaned) return null;
	const parts = cleaned.split(/[\\/]/).filter(Boolean);
	const last = parts.at(-1)?.trim();
	if (!last || last === "." || last === ".." || last === "~") return null;
	if (/[\r\n\t\0]/.test(last)) return null;
	return last.length > 42 ? `${last.slice(0, 41)}…` : last;
}

/** Extract a short, readable search snippet (never dumps giant regexes onto the board). */
export function safeQuerySnippet(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const collapsed = raw.replace(/\s+/g, " ").trim();
	if (!collapsed) return null;
	if (!/[a-zA-Z0-9]/.test(collapsed)) return null;
	if (/\\[dwsbB]|\[[^\]]{4,}\]|\(\?/.test(collapsed)) return null;
	return collapsed.length > 28 ? `${collapsed.slice(0, 27)}…` : collapsed;
}

/** Extract a short safe title snippet (e.g., demo title). */
export function safeTitleSnippet(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const collapsed = raw.replace(/\s+/g, " ").trim();
	if (!collapsed) return null;
	return collapsed.length > 48 ? `${collapsed.slice(0, 47)}…` : collapsed;
}

/** Safe record helper for tool inputs. */
export function asToolInputRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

export function readInputBasename(inp: Record<string, unknown>, acpPath?: string): string | null {
	return (
		safeBasename(inp.path) ??
		safeBasename(inp.file_path) ??
		safeBasename(inp.AbsolutePath) ??
		safeBasename(inp.TargetFile) ??
		safeBasename(acpPath)
	);
}

// ─── Contract Types ──────────────────────────────────────────────────────────

export type ClassroomActivityCategory = "lookup" | "artifact" | "question" | "phase" | "job" | "other";

export interface ClassroomToolPhrase {
	/** Present-tense live phrase shown while the tool executes. */
	live: string;
	/** Past-tense settled phrase for the step list, or null when superseded by an inline card/prompt. */
	settled: string | null;
	category: ClassroomActivityCategory;
	/** Deduplication key for merging repeated settled steps; null keeps distinct or superseded. */
	groupKey: string | null;
	/** True for invisible prose-delivery plumbing (`send_to_user`). */
	silent?: boolean;
}

export interface ToolPhraseContext {
	readonly input: Record<string, unknown>;
	readonly basename: string | null;
}

export type ToolPhraseResolver = (ctx: ToolPhraseContext) => ClassroomToolPhrase;

// ─── 1. Thinking, Activity-Run Header & Room Status Phrases ──────────────────

export type ActivitySealReason = "question" | "problem";

export interface SealedActivityCopy {
	readonly inlineNote: string;
	readonly tooltip: string;
	readonly mixedTooltip: string;
	readonly drawerNote: string;
	readonly srNote: string;
}

/** Exhaustive spoiler-sealing copy keyed by why a turn's reasoning is locked. */
export const SEALED_ACTIVITY_COPY: Readonly<Record<ActivitySealReason, SealedActivityCopy>> = {
	question: {
		inlineNote: "unlocks after you answer",
		tooltip: "Teacher's notes unlock after you answer",
		mixedTooltip: "Steps visible · teacher's notes unlock after you answer",
		drawerNote: "Teacher's notes unlock after you answer.",
		srNote: "Notes unlock after you answer",
	},
	problem: {
		inlineNote: "unlocks after this problem",
		tooltip: "Teacher's notes unlock after this problem",
		mixedTooltip: "Steps visible · teacher's notes unlock after this problem",
		drawerNote: "Teacher's notes unlock after this problem.",
		srNote: "Notes unlock after this problem",
	},
} as const;

export const THINKING_PHRASES = {
	/** Settled expandable header when a turn included visible teacher reasoning. */
	thoughtThrough: "Thought it through",
	/** Settled expandable header when a turn ran 2+ backstage steps with no visible reasoning. */
	multiStepNoThinking: "Checked a few things",
	/** Compact tabular metadata suffix for multi-step runs (`"1 step"` / `"3 steps"`). */
	stepCount: (n: number) => (n === 1 ? "1 step" : `${n} steps`),
	/** Tooltip on a sealed reasoning row before the learner answers the open check. */
	sealedTooltip: SEALED_ACTIVITY_COPY.question.tooltip,
	/** Quiet trailing cue on a direct locked reasoning row. */
	sealedMeta: SEALED_ACTIVITY_COPY.question.inlineNote,
	/** Tooltip on a multi-step expandable row whose reasoning notes are still sealed. */
	sealedMixedTooltip: SEALED_ACTIVITY_COPY.question.mixedTooltip,
	/** Quiet line inside an expanded sealed run drawer while a check is still open. */
	sealedDrawerNote: SEALED_ACTIVITY_COPY.question.drawerNote,
	/** Quiet note when a tool errored back to the agent and it retries automatically. */
	retryAside: "That didn't work the first time, so I'm trying another way.",
	/** Inline status while session context compaction runs. */
	compacting: "Gathering our notes…",
	/** Live thinking / waiting labels by session state & elapsed time. */
	live: {
		waitingPermission: "Waiting for your go-ahead…",
		evaluating: "Checking your answer…",
		stale: "Still waiting on the model…",
		deepened: "Taking a moment to work through the details…",
		practice: "Working through the problem…",
		curriculum: "Thinking through your path…",
		pluginRoom: "Working on the round…",
		arena: "Working on the round…",
		probeFirst: "Thinking about where to start…",
		probeNext: "Thinking about what to ask next…",
		plan: "Planning out our path…",
		default: "Thinking it through…",
	},
} as const;

export function resolveThinkingPhrase(opts: {
	kind?: ChatKind;
	phase?: Phase3;
	evaluating?: boolean;
	isFirstTurn?: boolean;
	waitingPermission?: boolean;
	elapsedMs?: number;
	staleMs?: number;
	deepenThresholdMs: number;
	staleThresholdMs: number;
}): string {
	if (opts.waitingPermission) return THINKING_PHRASES.live.waitingPermission;
	if (opts.evaluating) return THINKING_PHRASES.live.evaluating;
	if (typeof opts.staleMs === "number" && opts.staleMs >= opts.staleThresholdMs) {
		return THINKING_PHRASES.live.stale;
	}
	if (typeof opts.elapsedMs === "number" && opts.elapsedMs >= opts.deepenThresholdMs) {
		return THINKING_PHRASES.live.deepened;
	}
	if (opts.kind === "practice") return THINKING_PHRASES.live.practice;
	if (opts.kind === "curriculum-architect") return THINKING_PHRASES.live.curriculum;
	if (!isBuiltinSessionMode(opts.kind)) return THINKING_PHRASES.live.pluginRoom;
	if (opts.phase === "probe") {
		return opts.isFirstTurn ? THINKING_PHRASES.live.probeFirst : THINKING_PHRASES.live.probeNext;
	}
	if (opts.phase === "plan") return THINKING_PHRASES.live.plan;
	return THINKING_PHRASES.live.default;
}

// ─── 2. Exhaustive Core Tool Phrase Registry (Tier 1) ────────────────────────

export type CoreToolPhraseId =
	// Workspace & files
	| "read"
	| "read_file"
	| "ls"
	| "list_files"
	| "find"
	| "glob"
	| "grep"
	// Your Sky (Knowledge Graph)
	| "list_sessions"
	| "list_propositions"
	| "sky_search"
	| "sky_inspect"
	| "find_propositions"
	| "find_candidates"
	| "list_chains"
	// Pedagogy, prompts & session flow
	| "send_to_user"
	| "plan_init"
	| "probe_done"
	| "quiz"
	| "probe"
	| "ask_user_question"
	| "explain"
	| "recall"
	| "record_explanation_grade"
	| "record_lesson_evidence"
	| "problem"
	| "conclude"
	| "show_image"
	// Curricula (Architect, Skip Challenge, Materials & Saved Session Evidence)
	| "curriculum_inspect"
	| "curriculum_propose_draft"
	| "curriculum_patch"
	| "skip_challenge_passed"
	| "session_evidence"
	| "read_material"
	// Async subagent dispatches (Exhibits + Backstage Workers)
	| "demo"
	| "visual"
	| "pdf"
	| "research";

// Compile-time exhaustiveness lock: every tool declared in `CORE_TOOL_REGISTRY`
// MUST have a matching entry in `CoreToolPhraseId` / `CORE_TOOL_PHRASES`.
type _AssertCoreRegistryCovered = Exclude<CoreToolName, CoreToolPhraseId> extends never ? true : never;
const _assertCoreRegistryCovered: _AssertCoreRegistryCovered = true;
void _assertCoreRegistryCovered;

const readPhrase: ToolPhraseResolver = ({ basename }) => ({
	live: basename ? `Reading ${basename}…` : "Reading your file…",
	settled: basename ? `Read ${basename}` : "Read a file",
	category: "lookup",
	groupKey: basename ? `read:${basename}` : "lookup:files",
});

const listFilesPhrase: ToolPhraseResolver = ({ basename }) => ({
	live: basename ? `Listing files in ${basename}…` : "Checking your workspace files…",
	settled: basename ? `Listed files in ${basename}` : "Checked workspace files",
	category: "lookup",
	groupKey: basename ? `ls:${basename}` : "lookup:files",
});

const findFilesPhrase: ToolPhraseResolver = ({ input, basename }) => {
	const pat = safeQuerySnippet(input.pattern ?? input.query);
	if (pat) {
		return {
			live: `Looking for files matching “${pat}”…`,
			settled: `Looked for files matching “${pat}”`,
			category: "lookup",
			groupKey: `find:${pat.toLowerCase()}`,
		};
	}
	return listFilesPhrase({ input, basename });
};

const skyIdeasPhrase: ToolPhraseResolver = () => ({
	live: "Looking up ideas in your Sky…",
	settled: "Looked up ideas in your Sky",
	category: "lookup",
	groupKey: "lookup:sky-ideas",
});

export const CORE_TOOL_PHRASES: Readonly<Record<CoreToolPhraseId, ToolPhraseResolver>> = {
	// Workspace & files
	read: readPhrase,
	read_file: readPhrase,
	ls: listFilesPhrase,
	list_files: listFilesPhrase,
	find: findFilesPhrase,
	glob: findFilesPhrase,
	grep: ({ input }) => {
		const q = safeQuerySnippet(input.pattern ?? input.query);
		return {
			live: q ? `Searching files for “${q}”…` : "Searching through your files…",
			settled: q ? `Searched files for “${q}”` : "Searched through your files",
			category: "lookup",
			groupKey: q ? `grep:${q.toLowerCase()}` : "lookup:grep",
		};
	},

	// Your Sky (Knowledge Graph)
	list_sessions: () => ({
		live: "Checking your Sky constellations…",
		settled: "Checked your Sky constellations",
		category: "lookup",
		groupKey: "lookup:sky-sessions",
	}),
	list_propositions: skyIdeasPhrase,
	sky_search: ({ input }) => {
		const q = safeQuerySnippet(input.query);
		return {
			live: q ? `Searching your Sky for “${q}”…` : "Searching your Sky…",
			settled: q ? `Searched your Sky for “${q}”` : "Searched your Sky",
			category: "lookup",
			groupKey: q ? `sky_search:${q.toLowerCase()}` : "lookup:sky-ideas",
		};
	},
	sky_inspect: () => ({
		live: "Inspecting ideas in your Sky…",
		settled: "Inspected ideas in your Sky",
		category: "lookup",
		groupKey: "lookup:sky-ideas",
	}),
	find_propositions: skyIdeasPhrase,
	find_candidates: () => ({
		live: "Matching ideas in your Sky…",
		settled: "Matched ideas in your Sky",
		category: "lookup",
		groupKey: "lookup:sky-ideas",
	}),
	list_chains: () => ({
		live: "Checking idea connections in your Sky…",
		settled: "Checked idea connections in your Sky",
		category: "lookup",
		groupKey: "lookup:sky-chains",
	}),

	// Pedagogy, prompts & session flow
	send_to_user: () => ({
		live: "",
		settled: null,
		category: "other",
		groupKey: null,
		silent: true,
	}),
	plan_init: () => ({
		live: "Mapping out today's lesson…",
		settled: null,
		category: "phase",
		groupKey: null,
	}),
	probe_done: () => ({
		live: "Putting together where you stand…",
		settled: null,
		category: "phase",
		groupKey: null,
	}),
	quiz: () => ({
		live: "Putting together a check…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	probe: () => ({
		live: "Putting together a check…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	ask_user_question: () => ({
		live: "Framing a quick question…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	explain: () => ({
		live: "Putting together a recall prompt…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	recall: () => ({
		live: "Putting together a recall prompt…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	record_explanation_grade: () => ({
		live: "Noting your explanation…",
		settled: null,
		category: "phase",
		groupKey: null,
		silent: true,
	}),
	record_lesson_evidence: () => ({
		live: "Noting your progress…",
		settled: null,
		category: "phase",
		groupKey: null,
		silent: true,
	}),
	problem: () => ({
		live: "Picking a problem for us…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	conclude: () => ({
		live: "Wrapping up this problem…",
		settled: null,
		category: "artifact",
		groupKey: null,
	}),
	show_image: ({ basename }) => ({
		live: basename ? `Pulling up ${basename}…` : "Pulling up your image…",
		settled: null,
		category: "artifact",
		groupKey: null,
	}),

	// Curricula (Path shaping, updates & skip verification)
	curriculum_inspect: () => ({
		live: "Checking your study path…",
		settled: "Checked your study path",
		category: "lookup",
		groupKey: "curriculum:inspect",
	}),
	curriculum_propose_draft: () => ({
		live: "Sketching your path…",
		settled: "Sketched your path",
		category: "phase",
		groupKey: "curriculum:draft",
	}),
	curriculum_patch: () => ({
		live: "Suggesting a path update…",
		settled: "Suggested a path update",
		category: "phase",
		groupKey: "curriculum:patch",
	}),
	skip_challenge_passed: () => ({
		live: "Recording tested-out step…",
		settled: "Recorded tested-out step",
		category: "phase",
		groupKey: "curriculum:skip-verified",
	}),
	session_evidence: ({ input }) => {
		const q = safeQuerySnippet(input.query);
		return {
			live: q ? `Checking earlier sessions for “${q}”…` : "Checking earlier sessions…",
			settled: q ? `Checked earlier sessions for “${q}”` : "Checked earlier sessions",
			category: "lookup",
			groupKey: "lookup:session-evidence",
		};
	},
	read_material: ({ input }) => {
		const action = typeof input.action === "string" ? input.action : "";
		if (action === "overview") {
			return {
				live: "Reviewing the study guide…",
				settled: "Reviewed the study guide",
				category: "lookup",
				groupKey: "lookup:material:overview",
			};
		}
		if (action === "problems") {
			return {
				live: "Checking the problem set…",
				settled: "Checked the problem set",
				category: "lookup",
				groupKey: "lookup:material:problems",
			};
		}
		if (action === "inspect_page") {
			return {
				live: "Inspecting a page visually…",
				settled: "Inspected a page visually",
				category: "lookup",
				groupKey: "lookup:material:inspect-page",
			};
		}
		if (action === "list" && input.refresh === true) {
			return {
				live: "Refreshing your study materials…",
				settled: "Refreshed your study materials",
				category: "lookup",
				groupKey: "lookup:material:refresh",
			};
		}
		const q = safeQuerySnippet(input.query);
		if (q) {
			return {
				live: `Searching your attached material for “${q}”…`,
				settled: `Searched attached material for “${q}”`,
				category: "lookup",
				groupKey: `lookup:material:${q.toLowerCase()}`,
			};
		}
		return {
			live: "Reading your attached material…",
			settled: "Read your attached material",
			category: "lookup",
			groupKey: "lookup:material",
		};
	},

	// Async subagent dispatches
	demo: ({ input }) => {
		const title = safeTitleSnippet(input.title);
		return {
			live: title ? `Starting “${title}”…` : "Starting a small demo…",
			settled: null,
			category: "job",
			groupKey: null,
		};
	},
	visual: ({ input }) => {
		const imgName = safeBasename(input.image);
		if (imgName) {
			return { live: `Annotating ${imgName}…`, settled: null, category: "job", groupKey: null };
		}
		const pdfObj = asToolInputRecord(input.pdf);
		const pdfName = safeBasename(pdfObj.path);
		const page = typeof pdfObj.page === "number" && Number.isFinite(pdfObj.page) ? pdfObj.page : null;
		if (pdfName && page !== null) {
			return { live: `Sketching figure from ${pdfName} (p. ${page})…`, settled: null, category: "job", groupKey: null };
		}
		if (pdfName) {
			return { live: `Sketching figure from ${pdfName}…`, settled: null, category: "job", groupKey: null };
		}
		return { live: "Starting a figure…", settled: null, category: "job", groupKey: null };
	},
	pdf: ({ basename }) => ({
		live: basename ? `Opening ${basename}…` : "Opening the PDF…",
		settled: basename ? `Opened ${basename}` : "Opened the PDF",
		category: "job",
		groupKey: basename ? `job:pdf:${basename}` : "job:pdf",
	}),
	research: ({ input }) => {
		const q = safeQuerySnippet(input.question ?? input.query ?? input.topic);
		return {
			live: q ? `Researching “${q}”…` : "Researching a reference…",
			settled: q ? `Started research on “${q}”` : "Started a reference check",
			category: "job",
			groupKey: q ? `job:research:${q.toLowerCase()}` : "job:research",
		};
	},
};

// ─── 3. Subagent Internal Tools (Researcher / PDF / Visual / Demo) ───────────

export const SUBAGENT_INTERNAL_TOOL_PHRASES: Readonly<Record<string, ToolPhraseResolver>> = {
	web_search: ({ input }) => {
		const q = safeQuerySnippet(input.query ?? input.q);
		return {
			live: q ? `Searching the web for “${q}”…` : "Searching the web…",
			settled: q ? `Searched the web for “${q}”` : "Searched the web",
			category: "lookup",
			groupKey: q ? `web:search:${q.toLowerCase()}` : "web:search",
		};
	},
	web_fetch: () => ({
		live: "Reading a web reference…",
		settled: "Read a web reference",
		category: "lookup",
		groupKey: "web:fetch",
	}),
	web_fetch_pdf: () => ({
		live: "Downloading a reference PDF…",
		settled: "Downloaded a reference PDF",
		category: "lookup",
		groupKey: "web:fetch-pdf",
	}),
	pdf_info: ({ basename }) => ({
		live: basename ? `Scanning ${basename}…` : "Scanning PDF pages…",
		settled: basename ? `Scanned ${basename}` : "Scanned PDF pages",
		category: "lookup",
		groupKey: basename ? `pdf:info:${basename}` : "pdf:info",
	}),
	pdf_extract: ({ basename }) => ({
		live: basename ? `Extracting pages from ${basename}…` : "Extracting PDF pages…",
		settled: basename ? `Extracted pages from ${basename}` : "Extracted PDF pages",
		category: "lookup",
		groupKey: basename ? `pdf:extract:${basename}` : "pdf:extract",
	}),
	pdf_render: () => ({
		live: "Inspecting PDF pages visually…",
		settled: "Inspected PDF pages visually",
		category: "lookup",
		groupKey: "pdf:render",
	}),
	pdf_search: ({ input }) => {
		const q = safeQuerySnippet(input.query);
		return {
			live: q ? `Searching the PDF for “${q}”…` : "Searching inside the PDF…",
			settled: q ? `Searched the PDF for “${q}”` : "Searched inside the PDF",
			category: "lookup",
			groupKey: q ? `pdf:search:${q.toLowerCase()}` : "pdf:search",
		};
	},
	crop_page: () => ({
		live: "Cropping a figure from the PDF…",
		settled: "Cropped a figure from the PDF",
		category: "artifact",
		groupKey: "visual:crop",
	}),
	write_svg: () => ({
		live: "Drawing the figure…",
		settled: "Drew the figure",
		category: "artifact",
		groupKey: "visual:svg",
	}),
	edit_svg: () => ({
		live: "Refining the figure…",
		settled: "Refined the figure",
		category: "artifact",
		groupKey: "visual:svg",
	}),
	render_svg: () => ({
		live: "Checking how the figure looks…",
		settled: "Checked the figure render",
		category: "artifact",
		groupKey: "visual:render",
	}),
	write_demo: () => ({
		live: "Building the interactive demo…",
		settled: "Built the interactive demo",
		category: "artifact",
		groupKey: "demo:write",
	}),
	run_demo: () => ({
		live: "Testing the demo…",
		settled: "Tested the demo",
		category: "artifact",
		groupKey: "demo:run",
	}),
};

// ─── 4. Built-In Core Plugin Tool Defaults (Tier 2 Fallback) ─────────────────

export const CORE_PLUGIN_TOOL_PHRASES: Readonly<Record<string, ToolPhraseResolver>> = {
	// Coding questions & practice
	coding_question: () => ({
		live: "Putting together a coding check…",
		settled: null,
		category: "question",
		groupKey: null,
	}),
	coding_problem: () => ({
		live: "Picking a coding problem…",
		settled: null,
		category: "question",
		groupKey: null,
	}),

	// Competitive Arena
	arena_run: () => ({
		live: "Setting up your Arena round…",
		settled: "Updated your Arena round",
		category: "other",
		groupKey: "plugin:arena-run",
	}),
	arena_ledger: () => ({
		live: "Checking your Arena record…",
		settled: "Checked your Arena record",
		category: "lookup",
		groupKey: "plugin:arena-ledger",
	}),
	bridge_to_teaching: () => ({
		live: "Opening a Teaching lesson…",
		settled: "Opened a Teaching lesson",
		category: "other",
		groupKey: "plugin:bridge-teaching",
	}),
	ladder: () => ({
		live: "Checking your ladder…",
		settled: "Checked your ladder",
		category: "lookup",
		groupKey: "plugin:ladder",
	}),
	arena_ladder: () => ({
		live: "Checking your ladder…",
		settled: "Checked your ladder",
		category: "lookup",
		groupKey: "plugin:ladder",
	}),
	catalog: () => ({
		live: "Browsing practice problems…",
		settled: "Browsed practice problems",
		category: "lookup",
		groupKey: "plugin:catalog",
	}),
	arena_catalog: () => ({
		live: "Browsing practice problems…",
		settled: "Browsed practice problems",
		category: "lookup",
		groupKey: "plugin:catalog",
	}),
	problem_recommender: () => ({
		live: "Picking your next round…",
		settled: "Picked your next round",
		category: "other",
		groupKey: "plugin:recommender",
	}),
	recommend_problem: () => ({
		live: "Picking your next round…",
		settled: "Picked your next round",
		category: "other",
		groupKey: "plugin:recommender",
	}),
	stage_problem_set: () => ({
		live: "Staging the round problems…",
		settled: "Staged the round problems",
		category: "other",
		groupKey: "plugin:recommender",
	}),
	lab: () => ({
		live: "Preparing hidden tests…",
		settled: "Prepared hidden tests",
		category: "other",
		groupKey: "plugin:lab",
	}),
	arena_lab: () => ({
		live: "Preparing hidden tests…",
		settled: "Prepared hidden tests",
		category: "other",
		groupKey: "plugin:lab",
	}),
	publish_test_suite: () => ({
		live: "Publishing hidden tests…",
		settled: "Published hidden tests",
		category: "other",
		groupKey: "plugin:lab",
	}),
	problem_grader: () => ({
		live: "Checking your submission…",
		settled: "Checked your submission",
		category: "other",
		groupKey: "plugin:grader",
	}),
	arena_grader: () => ({
		live: "Checking your submission…",
		settled: "Checked your submission",
		category: "other",
		groupKey: "plugin:grader",
	}),
	grade_submission: () => ({
		live: "Checking your submission…",
		settled: "Checked your submission",
		category: "other",
		groupKey: "plugin:grader",
	}),
	read_practice_file: ({ basename }) => ({
		live: basename ? `Reading ${basename}…` : "Reading your solution file…",
		settled: basename ? `Read ${basename}` : "Read your solution file",
		category: "lookup",
		groupKey: basename ? `plugin:read:${basename}` : "plugin:read-practice",
	}),
	write_scratch_file: () => ({
		live: "Updating scratch workspace…",
		settled: "Updated scratch workspace",
		category: "other",
		groupKey: "plugin:scratch-write",
	}),
	read_scratch_file: () => ({
		live: "Checking scratch workspace…",
		settled: "Checked scratch workspace",
		category: "lookup",
		groupKey: "plugin:scratch-read",
	}),
	list_scratch_files: () => ({
		live: "Listing scratch files…",
		settled: "Listed scratch files",
		category: "lookup",
		groupKey: "plugin:scratch-list",
	}),
	exec_scratch: () => ({
		live: "Running a quick test…",
		settled: "Ran a quick test",
		category: "other",
		groupKey: "plugin:scratch-exec",
	}),
	submit_result: () => ({
		live: "Wrapping up the background task…",
		settled: null,
		category: "other",
		groupKey: null,
	}),
};

// ─── 5. Native Antigravity ACP Kinds (Tier 3) ────────────────────────────────

export const ACP_KIND_PHRASES: Readonly<Record<string, (basename: string | null) => ClassroomToolPhrase>> = {
	read: (basename) => ({
		live: basename ? `Reading ${basename}…` : "Reading a file…",
		settled: basename ? `Read ${basename}` : "Read a file",
		category: "lookup",
		groupKey: basename ? `read:${basename}` : "acp:read",
	}),
	search: () => ({
		live: "Searching through files…",
		settled: "Searched through files",
		category: "lookup",
		groupKey: "acp:search",
	}),
	fetch: () => ({
		live: "Looking something up online…",
		settled: "Looked something up online",
		category: "lookup",
		groupKey: "acp:fetch",
	}),
	execute: () => ({
		live: "Running a check on your machine…",
		settled: "Ran a check on your machine",
		category: "other",
		groupKey: "acp:execute",
	}),
	edit: (basename) => ({
		live: basename ? `Updating ${basename}…` : "Updating a file…",
		settled: basename ? `Updated ${basename}` : "Updated a file",
		category: "other",
		groupKey: basename ? `edit:${basename}` : "acp:edit",
	}),
	delete: (basename) => ({
		live: basename ? `Updating ${basename}…` : "Updating a file…",
		settled: basename ? `Updated ${basename}` : "Updated a file",
		category: "other",
		groupKey: basename ? `edit:${basename}` : "acp:edit",
	}),
	move: (basename) => ({
		live: basename ? `Updating ${basename}…` : "Updating a file…",
		settled: basename ? `Updated ${basename}` : "Updated a file",
		category: "other",
		groupKey: basename ? `edit:${basename}` : "acp:edit",
	}),
	think: () => ({
		live: "Thinking it through…",
		settled: null,
		category: "other",
		groupKey: null,
	}),
	startup: () => ({
		live: "Getting the room ready…",
		settled: null,
		category: "other",
		groupKey: null,
	}),
	indexing: () => ({
		live: "Reading and indexing attached materials…",
		settled: null,
		category: "lookup",
		groupKey: null,
	}),
};

// ─── 6. Leak-Proof Fallback Phrases (Tier 4 — Never Leaks Raw Tool Names) ────

export const FALLBACK_ACTIVITY_PHRASES = {
	search: {
		live: "Searching through your material…",
		settled: "Searched through your material",
		category: "lookup" as const,
		groupKey: "other:search",
	},
	lookup: {
		live: "Looking something up…",
		settled: "Looked something up",
		category: "lookup" as const,
		groupKey: "other:lookup",
	},
	exec: {
		live: "Testing something out…",
		settled: "Tested something out",
		category: "other" as const,
		groupKey: "other:exec",
	},
	write: {
		live: "Preparing some material…",
		settled: "Prepared some material",
		category: "other" as const,
		groupKey: "other:write",
	},
	generic: {
		live: "Working on a background step…",
		settled: "Completed a background step",
		category: "other" as const,
		groupKey: "other:side",
	},
} as const;

// ─── 7. Exhaustive Subagent Lifecycle & Arrival Contract (Indexed by JobKind) ─

export interface SubagentPhraseSpec {
	readonly running: string;
	readonly done: string;
	readonly failed: string;
	readonly aborted: string;
	readonly deliveryFailed: string;
	/** Short noun used in generic abort badges. */
	readonly kindLabel: string;
}

export const SUBAGENT_PHRASES: Readonly<Record<JobKind, SubagentPhraseSpec>> = {
	research: {
		running: "Looking something up on the side…",
		done: "I finished looking that up.",
		failed: "I tried to look something up but couldn't reach it, so we'll manage without it.",
		aborted: "Reference check stopped",
		deliveryFailed: "I couldn't bring back that reference check just now, so we'll continue from what we have.",
		kindLabel: "Reference check",
	},
	demo: {
		running: "Building a small demo for us…",
		done: "Demo ready.",
		failed: "I couldn't finish the demo, so let's carry on without it.",
		aborted: "Demo stopped",
		deliveryFailed: "I couldn't bring back that demo just now, so we'll carry on without it.",
		kindLabel: "Demo",
	},
	visual: {
		running: "Sketching a figure…",
		done: "Figure ready.",
		failed: "I couldn't finish the figure, so let's carry on.",
		aborted: "Figure stopped",
		deliveryFailed: "I couldn't bring back that figure just now, so we'll carry on.",
		kindLabel: "Figure",
	},
	pdf: {
		running: "Reading the PDF…",
		done: "I've read the PDF.",
		failed: "I couldn't read that PDF.",
		aborted: "PDF read stopped",
		deliveryFailed: "I couldn't bring back that PDF note just now, so we'll continue from what we have.",
		kindLabel: "PDF read",
	},
	plugin: {
		running: "Working on something on the side…",
		done: "That's done.",
		failed: "That didn't work out, so let's carry on.",
		aborted: "Side check stopped",
		deliveryFailed: "I couldn't bring back that side note just now, so we'll continue from what we have.",
		kindLabel: "Side check",
	},
};

export const SUBAGENT_SYSTEM_PHRASES = {
	deliveryFailureGeneric: "Couldn't bring back that side note — continuing with what we have",
	missingArtifactFallback: "Side note finished, though it couldn't be displayed here",
	researchArrivalFailed: "Couldn't pull up that reference — working from what we have",
	refusedModelsLine: "I can't do that until a model is set up.",
	refusedModelsButton: "Set up models",
	refusedKeyLine: "I can't do that without a provider key.",
	refusedKeyButton: "Add a key",
} as const;

export function formatPdfArrivalRow(result: PdfResult): { label: string; meta?: string } {
	const readPages = result.pagesRead ?? result.pagesConsulted;
	const name = safeBasename(result.path);
	return {
		label: name ? `Read ${name}` : "Read PDF",
		...(readPages.length > 0
			? { meta: `${readPages.length} ${readPages.length === 1 ? "page" : "pages"}` }
			: {}),
	};
}

export function formatPdfFailureLabel(result: PdfResult): string {
	const name = safeBasename(result.path);
	return name ? `Couldn't read ${name}` : "Couldn't read that PDF";
}

export function formatResearchArrivalRow(result: ResearchResult): { label: string; meta?: string } {
	return {
		label: "Finished research",
		...(result.sources.length > 0
			? { meta: `${result.sources.length} ${result.sources.length === 1 ? "source" : "sources"}` }
			: {}),
	};
}

export function formatAbortedJobLabel(kind: string): string {
	if (Object.hasOwn(SUBAGENT_PHRASES, kind)) {
		return SUBAGENT_PHRASES[kind as JobKind].aborted;
	}
	return SUBAGENT_PHRASES.plugin.aborted;
}
