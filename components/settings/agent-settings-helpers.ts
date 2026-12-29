import type { CacheRetention } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
	isFileAccessFolder,
	type AgentSettings,
	type ModelSlotName,
	type ModelsSettings,
	type PromptLayer,
	type SearchEngineId,
} from "@/src/core";

export const SLOT_META: Record<ModelSlotName, { label: string; roster: string }> = {
	strong: { label: "Main teacher", roster: "The main model for your lessons" },
	cheap: { label: "Fast helpers", roster: "Assistants that research, name new rooms, build demos, and check your work" },
	vision: { label: "Diagrams & PDFs", roster: "Assistants that sketch figures and read PDFs" },
};

export const TOGGLE_TOOLS = ["research", "demo", "visual"] as const;

export const TOOL_LABELS: Record<(typeof TOGGLE_TOOLS)[number], { label: string; hint: string }> = {
	research: { label: "Web research", hint: "Look up references and verify details on the side" },
	demo: { label: "Interactive demos", hint: "Build small interactive demonstrations on the board" },
	visual: { label: "Visual figures", hint: "Sketch diagrams and figures to illustrate an idea" },
};

export interface SegmentInfo {
	path: string;
	sourceText: string;
	overrideText: string | null;
	enabled: boolean;
	shared: boolean;
	layer?: PromptLayer;
	description?: string;
	conditionHint?: string;
}

export type PromptView = Record<string, SegmentInfo[] | undefined>;
export type PromptRow = SegmentInfo & { usageHint?: string };

export const PROMPT_IN_USE_HINT = "Your version is in use";

export interface PromptSection {
	id: string;
	label: string;
	segments: PromptRow[];
}

export function composeTool(agent: AgentSettings | undefined, id: string, on: boolean): AgentSettings {
	return { ...agent, tools: { ...agent?.tools, [id]: on } };
}

export function isFolderEntry(folder: string): boolean {
	return isFileAccessFolder(folder);
}

export function composeFileRestriction(agent: AgentSettings | undefined, restricted: boolean): AgentSettings {
	return { ...agent, fileAccess: { restricted, folders: agent?.fileAccess?.folders ?? [] } };
}

export function composeAddFolder(agent: AgentSettings | undefined, folder: string): AgentSettings {
	const next = folder.trim();
	const folders = agent?.fileAccess?.folders ?? [];
	const restricted = agent?.fileAccess?.restricted ?? false;
	if (!isFolderEntry(next) || folders.includes(next)) return { ...agent, fileAccess: { restricted, folders } };
	return { ...agent, fileAccess: { restricted, folders: [...folders, next] } };
}

export function composeRemoveFolder(agent: AgentSettings | undefined, folder: string): AgentSettings {
	return {
		...agent,
		fileAccess: {
			restricted: agent?.fileAccess?.restricted ?? false,
			folders: (agent?.fileAccess?.folders ?? []).filter((f) => f !== folder),
		},
	};
}

export function composeWorkerRequestConcurrency(
	agent: AgentSettings | undefined,
	value: string,
): { ok: true; settings: AgentSettings } | { ok: false; error: string } {
	const next = { ...agent };
	const draft = value.trim();
	if (draft === "") {
		delete next.workerRequestConcurrency;
		return { ok: true, settings: next };
	}
	const invalid = { ok: false as const, error: "Enter a positive, safely representable whole number." };
	const concurrency = Number(draft);
	if (!Number.isSafeInteger(concurrency) || concurrency <= 0) return invalid;
	const decimal = draft.match(/^\+?(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i);
	if (!decimal) return invalid;
	const mantissa = decimal[1]!;
	const fractionalPlaces = mantissa.split(".")[1]?.length ?? 0;
	const coefficient = mantissa.replace(".", "");
	const trailingZeroes = coefficient.length - coefficient.replace(/0+$/, "").length;
	if (Number(decimal[2] ?? 0) - fractionalPlaces + trailingZeroes < 0) return invalid;
	next.workerRequestConcurrency = concurrency;
	return { ok: true, settings: next };
}

export function composeQuizMechanics(agent: AgentSettings | undefined, mechanics: "choice" | "free"): AgentSettings {
	return { ...agent, tools: { ...agent?.tools, explain: mechanics === "free" } };
}

export function composeGraphTools(agent: AgentSettings | undefined, on: boolean): AgentSettings {
	return { ...agent, graphTools: { enabled: on } };
}

export function composeSlotModel(
	models: ModelsSettings | undefined,
	slot: ModelSlotName,
	provider: string,
	id: string,
	thinking: string,
): ModelsSettings {
	const prev = models?.[slot];
	const next = { ...models };
	if (!provider && !id && !thinking) {
		delete next[slot];
		return next;
	}
	next[slot] = {
		...(prev?.cacheRetention !== undefined ? { cacheRetention: prev.cacheRetention } : {}),
		...(provider && id ? { model: { provider, id } } : prev?.model ? { model: prev.model } : {}),
		...(thinking ? { thinkingLevel: thinking as ThinkingLevel } : {}),
	};
	return next;
}

export function composeSlotCacheRetention(
	models: ModelsSettings | undefined,
	slot: ModelSlotName,
	value: CacheRetention | undefined,
): ModelsSettings {
	const next = { ...models?.[slot] };
	if (value === undefined) delete next.cacheRetention;
	else next.cacheRetention = value;
	return { ...models, [slot]: next };
}

export function composeSearchEngine(
	agent: AgentSettings | undefined,
	engine: SearchEngineId | null,
): AgentSettings {
	if (engine === null) {
		if (!agent?.search) return { ...agent };
		const { search: _drop, ...rest } = agent;
		return { ...rest } as AgentSettings;
	}
	return { ...agent, search: { engine } };
}

const CANONICAL_PROMPT_ROOMS: ReadonlyArray<{ id: string; label: string }> = [
	{ id: "lesson", label: "Lesson" },
	{ id: "practice", label: "Practice" },
	{ id: "skip-challenge", label: "Skip Challenge" },
	{ id: "curriculum-architect", label: "Curriculum" },
	{ id: "side-chat", label: "Side Notes" },
];

const LEGACY_PROMPT_ROOMS: ReadonlyArray<{ id: string; label: string }> = [
	{ id: "teacher", label: "Teacher" },
	{ id: "prober", label: "Prober" },
	{ id: "practice", label: "Practice" },
];

function formatPromptAgentLabel(id: string): string {
	if (id === "lesson") return "Lesson";
	if (id === "practice") return "Practice";
	if (id === "skip-challenge") return "Skip Challenge";
	if (id === "curriculum-architect") return "Curriculum";
	if (id === "side-chat") return "Side Notes";
	return id
		.split("-")
		.filter(Boolean)
		.map((part) => part[0]!.toUpperCase() + part.slice(1))
		.join(" ");
}

export function sectionedSegments(view: PromptView): PromptSection[] {
	const hasLegacySplit =
		view.lesson === undefined && (view.teacher !== undefined || view.prober !== undefined);
	const primaryOrder = hasLegacySplit ? LEGACY_PROMPT_ROOMS : CANONICAL_PROMPT_ROOMS;
	const primaryIds = new Set(primaryOrder.map((entry) => entry.id));
	const primaryAgents = primaryOrder.filter(({ id }) => view[id] !== undefined);
	const extraAgents = Object.keys(view)
		.filter((id) => !primaryIds.has(id) && view[id] !== undefined)
		.sort()
		.map((id) => ({ id, label: formatPromptAgentLabel(id) }));
	const agents: Array<{ id: string; label: string }> = [...primaryAgents, ...extraAgents];
	const shared = new Map<string, SegmentInfo>();
	for (const { id } of agents) {
		for (const segment of view[id] ?? []) {
			if (segment.shared && !shared.has(segment.path)) shared.set(segment.path, segment);
		}
	}
	return [
		...agents.map(({ id, label }) => ({ id, label, segments: (view[id] ?? []).filter((s) => !s.shared) })),
		{
			id: "shared",
			label: "Shared",
			segments: [...shared.values()].map((segment) => {
				const users = agents.filter(({ id }) => (view[id] ?? []).some((s) => s.path === segment.path)).map(({ label }) => label);
				const usage = users.length > 1 ? `${users.slice(0, -1).join(", ")} and ${users.at(-1)}` : users[0];
				return { ...segment, usageHint: `Used by ${usage}` };
			}),
		},
	];
}

export function composePromptSwitch(agent: AgentSettings | undefined, path: string, on: boolean): AgentSettings {
	const prompts = { ...agent?.prompts };
	if (on) prompts[path] = true;
	else delete prompts[path];
	return { ...agent, prompts };
}
