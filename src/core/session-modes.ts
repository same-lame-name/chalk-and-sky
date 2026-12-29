/**
 * Declarative Session Mode Registry (SDK v1 — Phase 1C).
 *
 * Built-in rooms ("teach", "practice") and plugin-declared session modes
 * share one uniform capability contract so Home, New Session, Room Rail,
 * Sidebar, Chat, DockOverlay, DeleteSessionDialog, PluginView, and Server
 * Routes stay domain-agnostic without hardcoding specific plugin IDs.
 */
import type { ChatKind } from "./contracts/chat.ts";
import type { PluginInfo, PluginManifestSessionMode, PluginSessionKind } from "./plugins.ts";

export const BUILTIN_SESSION_MODE_IDS = ["teach", "practice"] as const;
export type BuiltinSessionModeId = (typeof BUILTIN_SESSION_MODE_IDS)[number];

/**
 * Internal built-in system session modes (e.g. future `"curriculum-architect"`)
 * that bypass plugin session-mode gating and are excluded from default user
 * `listChats()` listings unless explicitly requested (`includeInternal: true`
 * or an explicit `kind` filter).
 */
export const INTERNAL_SESSION_MODE_IDS = new Set<string>(["curriculum-architect"]);

/** True when `kind` is registered as an internal built-in session mode. */
export function isInternalSessionMode(kind: string | undefined | null): boolean {
	return typeof kind === "string" && INTERNAL_SESSION_MODE_IDS.has(kind);
}

/** Map any persisted `ChatKind` to the plugin action/view `PluginSessionKind` (`"teach"` → `"teaching"`). */
export function pluginSessionKindFor(kind: ChatKind | undefined | null): PluginSessionKind {
	if (!kind || kind === "teach") return "teaching";
	return kind;
}

export interface SessionModeSpec {
	readonly id: string;
	readonly builtin: boolean;
	readonly pluginId?: string;
	readonly pluginName?: string;
	readonly label: string;
	readonly sessionNoun: string;
	readonly dashboardViewId?: string;
	readonly icon?: string;
	readonly writesToSky: boolean;
	readonly supportsAttachments: boolean;
	readonly attachmentDisabledReason?: string;
	readonly supportsSkyPicks: boolean;
	readonly placeholder?: string;
	readonly starterTitle?: string;
	readonly starterDescription?: string;
	readonly hostBoardChrome: boolean;
	readonly urlLaunchPrompt?: string;
	readonly urlLaunchTitle?: string;
	readonly textLaunchTitle?: string;
}

export const BUILTIN_SESSION_MODES: Readonly<Record<BuiltinSessionModeId, SessionModeSpec>> = Object.freeze({
	teach: Object.freeze({
		id: "teach",
		builtin: true,
		label: "Lesson",
		sessionNoun: "lesson",
		writesToSky: true,
		supportsAttachments: true,
		supportsSkyPicks: true,
		starterTitle: "What would you like to explore?",
		starterDescription: "Name an idea, paste an excerpt, or bring your notes — we'll start by seeing how you already think about it.",
		hostBoardChrome: false,
	}),
	practice: Object.freeze({
		id: "practice",
		builtin: true,
		label: "Practice",
		sessionNoun: "sitting",
		writesToSky: false,
		supportsAttachments: true,
		supportsSkyPicks: true,
		starterTitle: "What should we sharpen?",
		starterDescription: "Pick ideas from your sky, describe what you want to practice, or bring your own problem.",
		hostBoardChrome: false,
	}),
});

export function isBuiltinSessionMode(kind: string | undefined | null): kind is BuiltinSessionModeId {
	return kind === undefined || kind === null || kind === "teach" || kind === "practice";
}

export function normalizeSessionModeSpec(
	pluginId: string,
	pluginName: string,
	decl: PluginManifestSessionMode,
): SessionModeSpec {
	const label = decl.label;
	const supportsAttachments = decl.supportsAttachments ?? true;
	return Object.freeze({
		id: decl.id,
		builtin: false,
		pluginId,
		pluginName,
		label,
		sessionNoun: decl.sessionNoun ?? "session",
		...(decl.dashboardViewId ? { dashboardViewId: decl.dashboardViewId } : {}),
		...(decl.icon ? { icon: decl.icon } : {}),
		writesToSky: decl.writesToSky ?? false,
		supportsAttachments,
		...(!supportsAttachments
			? { attachmentDisabledReason: decl.attachmentDisabledReason ?? `${label} sessions don't accept file attachments.` }
			: {}),
		supportsSkyPicks: decl.supportsSkyPicks ?? false,
		...(decl.placeholder ? { placeholder: decl.placeholder } : {}),
		...(decl.starterTitle ? { starterTitle: decl.starterTitle } : {}),
		...(decl.starterDescription ? { starterDescription: decl.starterDescription } : {}),
		hostBoardChrome: decl.hostBoardChrome ?? false,
		...(decl.urlLaunchPrompt ? { urlLaunchPrompt: decl.urlLaunchPrompt } : {}),
		...(decl.urlLaunchTitle ? { urlLaunchTitle: decl.urlLaunchTitle } : {}),
		...(decl.textLaunchTitle ? { textLaunchTitle: decl.textLaunchTitle } : {}),
	});
}

export interface PluginLike {
	readonly info: Pick<PluginInfo, "id" | "enabled" | "status" | "manifest">;
	readonly phase?: "disabled" | "loading" | "active" | "error";
}

function isPluginEntryActive(entry: PluginLike): boolean {
	if (!entry.info.enabled) return false;
	if (entry.phase !== undefined) return entry.phase === "active";
	return entry.info.status === "active";
}

/** Return every currently active plugin-declared session mode in deterministic plugin order. */
export function collectActivePluginSessionModes(plugins: readonly PluginLike[]): SessionModeSpec[] {
	const seen = new Set<string>(BUILTIN_SESSION_MODE_IDS);
	const out: SessionModeSpec[] = [];
	for (const entry of plugins) {
		if (!isPluginEntryActive(entry)) continue;
		const decl = entry.info.manifest?.sessionMode;
		if (!decl || seen.has(decl.id)) continue;
		seen.add(decl.id);
		out.push(normalizeSessionModeSpec(entry.info.id, entry.info.manifest?.name ?? entry.info.id, decl));
	}
	return out;
}

/** Find the plugin (enabled or disabled) declaring a session mode, if installed. */
export function findSessionModeOwner(
	modeId: string,
	plugins: readonly PluginLike[],
): { readonly spec: SessionModeSpec; readonly active: boolean } | undefined {
	for (const entry of plugins) {
		const decl = entry.info.manifest?.sessionMode;
		if (!decl || decl.id !== modeId) continue;
		return {
			spec: normalizeSessionModeSpec(entry.info.id, entry.info.manifest?.name ?? entry.info.id, decl),
			active: isPluginEntryActive(entry),
		};
	}
	return undefined;
}

/** True when a session mode is built-in, internal built-in, or backed by an enabled, active plugin. */
export function isSessionModeActive(modeId: string, plugins: readonly PluginLike[]): boolean {
	if (isBuiltinSessionMode(modeId) || isInternalSessionMode(modeId)) return true;
	return findSessionModeOwner(modeId, plugins)?.active ?? false;
}

function fallbackSessionModeLabel(modeId: string): string {
	return modeId
		.split("-")
		.filter(Boolean)
		.map((part) => part[0]!.toUpperCase() + part.slice(1))
		.join(" ") || "Session";
}

const INTERNAL_SESSION_MODE_SPECS: Readonly<Record<string, SessionModeSpec>> = Object.freeze({
	"curriculum-architect": Object.freeze({
		id: "curriculum-architect",
		builtin: false,
		label: "Curriculum",
		sessionNoun: "curriculum",
		writesToSky: false,
		supportsAttachments: true,
		supportsSkyPicks: true,
		placeholder: "Bring a topic, a goal, or a book — we’ll shape a path together…",
		starterTitle: "What would you like to learn?",
		starterDescription:
			"Bring a topic, a goal, or a book — we’ll shape a path together.",
		hostBoardChrome: false,
	}),
});

/** Resolve full capability metadata for any session kind (built-in, internal, plugin-declared, or uninstalled fallback). */
export function resolveSessionMode(
	kind: ChatKind | string | undefined | null,
	plugins: readonly PluginLike[] = [],
): SessionModeSpec {
	const normalized = kind ?? "teach";
	if (normalized === "teach") return BUILTIN_SESSION_MODES.teach;
	if (normalized === "practice") return BUILTIN_SESSION_MODES.practice;
	const internal = INTERNAL_SESSION_MODE_SPECS[normalized];
	if (internal) return internal;
	const owner = findSessionModeOwner(normalized, plugins);
	if (owner) return owner.spec;
	const label = fallbackSessionModeLabel(normalized);
	return Object.freeze({
		id: normalized,
		builtin: false,
		label,
		sessionNoun: "session",
		writesToSky: false,
		supportsAttachments: false,
		attachmentDisabledReason: `${label} sessions don't accept file attachments.`,
		supportsSkyPicks: false,
		hostBoardChrome: false,
	});
}

/** Whether a session kind auto-extracts propositions to Your Sky and can touch Sky nodes on deletion. */
export function sessionModeWritesToSky(
	kind: ChatKind | string | undefined | null,
	plugins: readonly PluginLike[] = [],
): boolean {
	return resolveSessionMode(kind, plugins).writesToSky;
}

/** Whether a session kind accepts file/image attachments on creation. */
export function sessionModeSupportsAttachments(
	kind: ChatKind | string | undefined | null,
	plugins: readonly PluginLike[] = [],
): boolean {
	return resolveSessionMode(kind, plugins).supportsAttachments;
}

/** Whether a session kind accepts Your Sky proposition picks on creation. */
export function sessionModeSupportsSkyPicks(
	kind: ChatKind | string | undefined | null,
	plugins: readonly PluginLike[] = [],
): boolean {
	return resolveSessionMode(kind, plugins).supportsSkyPicks;
}
