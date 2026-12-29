/**
 * The shared settings-PUT body parsers — one seam per settings surface.
 * Extracted verbatim from the per-chat route (default-settings wave,
 * 2026-09-18): identical parse, identical errors. The section parsers
 * (settings-storage wave, 2026-09-19) follow the same house rules.
 *
 * Replace-whole semantics: the client sends the complete desired SECTION;
 * absent fields are absent overrides ({} clears everything). No merges, so
 * a stale client can never resurrect a cleared override. Unknown body keys
 * are dropped (same tolerance as parseSettingsBody) — unknown DISK keys are
 * a different concern and are preserved by the sanitizer (core/settings.ts).
 */

import path from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { isHexColor, type ChatSettings } from "../core";
import { ANTIGRAVITY_PERMISSION_MODES, type AntigravityPermissionMode } from "../core/contracts/antigravity.ts";
import { COLOR_OVERRIDE_KEYS, isThemeId, type AppearanceColorOverrides, type ColorOverrideKey } from "../core/themes.ts";
import type {
	AgentSettings,
	AppearanceSettings,
	BackgroundModelRole,
	CompactionSettings,
	CurriculaColorOverrides,
	CurriculaColorRole,
	CurriculaSettings,
	CurriculaViewMode,
	CustomModelOverride,
	EmbeddingProviderId,
	EmbeddingScopeSettings,
	EmbeddingSettings,
	GeneralSettings,
	DictationSettings,
	GraphSettings,
	MaterialsSettings,
	ModelsSettings,
	ModelSlot,
	RoleModelOverride,
} from "../core/settings.ts";
import {
	BACKGROUND_MODEL_ROLES,
	CACHE_RETENTIONS,
	COMPACTION_THRESHOLD_FLOOR,
	CURRICULA_COLOR_ROLES,
	CURRICULA_VIEW_MODES,
	CUSTOM_MODEL_PIN_FLOOR,
	EMBEDDING_PROVIDER_IDS,
	EXTRACTION_CHUNK_TOKENS_FLOOR,
	MATERIALS_AUTO_VISION_MAX_PAGES_MAX,
	MATERIALS_AUTO_VISION_MAX_PAGES_MIN,
	MATERIALS_MAX_FOLDER_FILES_MAX,
	MATERIALS_MAX_FOLDER_FILES_MIN,
	MATERIALS_MAX_FOLDER_TEXT_MB_MAX,
	MATERIALS_MAX_FOLDER_TEXT_MB_MIN,
	MODEL_SLOTS,
	READING_WIDTHS,
	type ReadingWidth,
} from "../core/settings.ts";
import {
	ASIDE_FONT_CHOICES,
	LINE_RHYTHMS,
	sanitizeFontName,
	type AsideFontChoice,
	type LineRhythm,
	type SketchFontChoice,
	type StudentFontChoice,
	type TitleFontChoice,
} from "../core/typography.ts";
import { WRITABLE_TOOL_KEYS } from "../core/pending.ts";
import { isSearchEngineId, SEARCH_ENGINES } from "../core/search.ts";
import { isDictationLanguage } from "../core/dictation.ts";
import { parseFileAccessSettings } from "../core/file-access.ts";

/** Parsed-or-rejected — `ok: false` carries the 400's error message. */
export type SettingsBodyResult<T> =
	| { ok: true; settings: T }
	| { ok: false; error: string };

export function parseSettingsBody(body: unknown): SettingsBodyResult<ChatSettings> {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "Invalid JSON body" };
	}
	const raw = body as {
		model?: { provider?: unknown; id?: unknown };
		thinkingLevel?: unknown;
	};
	const settings: ChatSettings = {};
	if (raw.model !== undefined) {
		if (
			typeof raw.model !== "object" ||
			raw.model === null ||
			typeof raw.model.provider !== "string" ||
			typeof raw.model.id !== "string"
		) {
			return { ok: false, error: "model must be {provider, id}" };
		}
		settings.model = { provider: raw.model.provider, id: raw.model.id };
	}
	if (raw.thinkingLevel !== undefined) {
		if (typeof raw.thinkingLevel !== "string") {
			return { ok: false, error: "thinkingLevel must be a string" };
		}
		settings.thinkingLevel = raw.thinkingLevel as ThinkingLevel;
	}
	return { ok: true, settings };
}

function asRecord(body: unknown): Record<string, unknown> | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	return body as Record<string, unknown>;
}

/** general: { autoUpdate?: boolean; autoTitle?: boolean; developerMode?: boolean; showTeacherThinking?: boolean } */
export function parseGeneralSettingsBody(body: unknown): SettingsBodyResult<GeneralSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: GeneralSettings = {};
	if (raw.autoUpdate !== undefined) {
		if (typeof raw.autoUpdate !== "boolean") {
			return { ok: false, error: "autoUpdate must be a boolean" };
		}
		settings.autoUpdate = raw.autoUpdate;
	}
	if (raw.autoTitle !== undefined) {
		if (typeof raw.autoTitle !== "boolean") {
			return { ok: false, error: "autoTitle must be a boolean" };
		}
		settings.autoTitle = raw.autoTitle;
	}
	if (raw.developerMode !== undefined) {
		if (typeof raw.developerMode !== "boolean") {
			return { ok: false, error: "developerMode must be a boolean" };
		}
		settings.developerMode = raw.developerMode;
	}
	if (raw.showTeacherThinking !== undefined) {
		if (typeof raw.showTeacherThinking !== "boolean") {
			return { ok: false, error: "showTeacherThinking must be a boolean" };
		}
		settings.showTeacherThinking = raw.showTeacherThinking;
	}
	return { ok: true, settings };
}

/** claudeCode / antigravity: explicit app-wide opt-in. Empty section resets to off. */
export function parseClaudeCodeSettingsBody(body: unknown): SettingsBodyResult<{ enabled?: boolean }> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	if (raw.enabled === undefined) return { ok: true, settings: {} };
	if (typeof raw.enabled !== "boolean") return { ok: false, error: "enabled must be a boolean" };
	return { ok: true, settings: { enabled: raw.enabled } };
}

/** antigravity: explicit opt-in + native tool permission mode. Empty section resets. */
export function parseAntigravitySettingsBody(
	body: unknown,
): SettingsBodyResult<{ enabled?: boolean; permissionMode?: AntigravityPermissionMode }> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const out: { enabled?: boolean; permissionMode?: AntigravityPermissionMode } = {};
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") return { ok: false, error: "enabled must be a boolean" };
		out.enabled = raw.enabled;
	}
	if (raw.permissionMode !== undefined) {
		if (
			typeof raw.permissionMode !== "string"
			|| !(ANTIGRAVITY_PERMISSION_MODES as readonly string[]).includes(raw.permissionMode)
		) {
			return {
				ok: false,
				error: `permissionMode must be one of ${ANTIGRAVITY_PERMISSION_MODES.join(", ")}`,
			};
		}
		out.permissionMode = raw.permissionMode as AntigravityPermissionMode;
	}
	return { ok: true, settings: out };
}

function parseRoleOverride(value: unknown, role: string): { ok: true; override: RoleModelOverride } | { ok: false; error: string } {
	const raw = asRecord(value);
	if (!raw) return { ok: false, error: `${role} must be an object` };
	const override: RoleModelOverride = {};
	if (raw.model !== undefined) {
		if (
			typeof raw.model !== "object" ||
			raw.model === null ||
			typeof (raw.model as Record<string, unknown>).provider !== "string" ||
			typeof (raw.model as Record<string, unknown>).id !== "string"
		) {
			return { ok: false, error: `${role}.model must be {provider, id}` };
		}
		override.model = {
			provider: (raw.model as { provider: string }).provider,
			id: (raw.model as { id: string }).id,
		};
	}
	if (raw.thinkingLevel !== undefined) {
		if (typeof raw.thinkingLevel !== "string") {
			return { ok: false, error: `${role}.thinkingLevel must be a string` };
		}
		override.thinkingLevel = raw.thinkingLevel as ThinkingLevel;
	}
	return { ok: true, override };
}

function parseBooleanMap(value: unknown, field: string): { map?: Record<string, boolean>; error?: string } {
	if (value === undefined) return {};
	const raw = asRecord(value);
	if (!raw) return { error: `${field} must be an object` };
	const out: Record<string, boolean> = {};
	for (const [key, entry] of Object.entries(raw)) {
		if (typeof entry !== "boolean") return { error: `${field}.${key} must be a boolean` };
		out[key] = entry;
	}
	return { map: out };
}

export function parseAgentSettingsBody(body: unknown): SettingsBodyResult<AgentSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: AgentSettings = {};
	if (raw.workerRequestConcurrency !== undefined) {
		if (typeof raw.workerRequestConcurrency !== "number" || !Number.isSafeInteger(raw.workerRequestConcurrency) || raw.workerRequestConcurrency <= 0) {
			return { ok: false, error: "workerRequestConcurrency must be a positive, safely representable whole number" };
		}
		settings.workerRequestConcurrency = raw.workerRequestConcurrency;
	}
	if (raw.models !== undefined) {
		const models = asRecord(raw.models);
		if (!models) return { ok: false, error: "models must be an object" };
		const known = BACKGROUND_MODEL_ROLES as readonly string[];
		const parsed: NonNullable<AgentSettings["models"]> = {};
		for (const [role, value] of Object.entries(models)) {
			if (!known.includes(role)) {
				return { ok: false, error: `unknown role "${role}" (supported: ${known.join(", ")})` };
			}
			const override = parseRoleOverride(value, role);
			if (!override.ok) return { ok: false, error: override.error };
			if (Object.keys(override.override).length) parsed[role as BackgroundModelRole] = override.override;
		}
		if (Object.keys(parsed).length) settings.models = parsed;
	}
	const tools = parseBooleanMap(raw.tools, "tools");
	if (tools.error) return { ok: false, error: tools.error };
	if (tools.map) {
		const supported = WRITABLE_TOOL_KEYS as readonly string[];
		const cleanedTools: Record<string, boolean> = {};
		for (const [key, value] of Object.entries(tools.map)) {
			// Retired `tools.pdf` (Ruling O-1): silently heal away legacy keys so
			// older settings.json files never 400 on unrelated agent writes.
			if (key === "pdf") continue;
			if (!supported.includes(key)) {
				return { ok: false, error: `unknown tool "${key}" (supported: ${supported.join(", ")})` };
			}
			cleanedTools[key] = value;
		}
		if (Object.keys(cleanedTools).length > 0) settings.tools = cleanedTools;
	}
	const prompts = parseBooleanMap(raw.prompts, "prompts");
	if (prompts.error) return { ok: false, error: prompts.error };
	if (prompts.map) settings.prompts = prompts.map;
	if (raw.personaId !== undefined) {
		if (typeof raw.personaId !== "string" || !raw.personaId.trim() || raw.personaId.trim().length > 64) {
			return { ok: false, error: "personaId must be a non-empty string (≤64 chars)" };
		}
		settings.personaId = raw.personaId.trim();
	}
	if (raw.search !== undefined) {
		const search = asRecord(raw.search);
		if (!search) return { ok: false, error: "search must be an object" };
		if (search.engine !== undefined) {
			if (!isSearchEngineId(search.engine)) {
				return { ok: false, error: `search.engine must be ${SEARCH_ENGINES.map((engine) => `"${engine.id}"`).join(", ")}` };
			}
			settings.search = { engine: search.engine };
		}
	}
	if (raw.graphTools !== undefined) {
		const graphTools = asRecord(raw.graphTools);
		if (!graphTools) return { ok: false, error: "graphTools must be an object" };
		if (graphTools.enabled !== undefined && typeof graphTools.enabled !== "boolean") {
			return { ok: false, error: "graphTools.enabled must be a boolean" };
		}
		settings.graphTools = graphTools.enabled === undefined ? {} : { enabled: graphTools.enabled };
	}
	if (raw.fileAccess !== undefined) {
		const parsed = parseFileAccessSettings(raw.fileAccess);
		if (!parsed.ok) return parsed;
		if (parsed.settings.folders.some((folder) => folder !== "~" && !folder.startsWith("~/") && !path.isAbsolute(folder))) {
			return { ok: false, error: "fileAccess.folders must be absolute on the server filesystem (or start with ~/)" };
		}
		settings.fileAccess = parsed.settings;
	}
	if (raw.materials !== undefined) {
		const rawMaterials = asRecord(raw.materials);
		if (!rawMaterials) return { ok: false, error: "materials must be an object" };
		const materials: MaterialsSettings = {};
		if (rawMaterials.maxFolderFiles !== undefined) {
			if (typeof rawMaterials.maxFolderFiles !== "number" || !Number.isFinite(rawMaterials.maxFolderFiles)) {
				return { ok: false, error: "materials.maxFolderFiles must be a number" };
			}
			const floored = Math.floor(rawMaterials.maxFolderFiles);
			if (floored < MATERIALS_MAX_FOLDER_FILES_MIN || floored > MATERIALS_MAX_FOLDER_FILES_MAX) {
				return {
					ok: false,
					error: `materials.maxFolderFiles must be between ${MATERIALS_MAX_FOLDER_FILES_MIN} and ${MATERIALS_MAX_FOLDER_FILES_MAX}`,
				};
			}
			materials.maxFolderFiles = floored;
		}
		if (rawMaterials.maxFolderTextMb !== undefined) {
			if (typeof rawMaterials.maxFolderTextMb !== "number" || !Number.isFinite(rawMaterials.maxFolderTextMb)) {
				return { ok: false, error: "materials.maxFolderTextMb must be a number" };
			}
			const floored = Math.floor(rawMaterials.maxFolderTextMb);
			if (floored < MATERIALS_MAX_FOLDER_TEXT_MB_MIN || floored > MATERIALS_MAX_FOLDER_TEXT_MB_MAX) {
				return {
					ok: false,
					error: `materials.maxFolderTextMb must be between ${MATERIALS_MAX_FOLDER_TEXT_MB_MIN} and ${MATERIALS_MAX_FOLDER_TEXT_MB_MAX}`,
				};
			}
			materials.maxFolderTextMb = floored;
		}
		if (rawMaterials.autoVisionMaxPages !== undefined) {
			if (typeof rawMaterials.autoVisionMaxPages !== "number" || !Number.isFinite(rawMaterials.autoVisionMaxPages)) {
				return { ok: false, error: "materials.autoVisionMaxPages must be a number" };
			}
			const floored = Math.floor(rawMaterials.autoVisionMaxPages);
			if (floored < MATERIALS_AUTO_VISION_MAX_PAGES_MIN || floored > MATERIALS_AUTO_VISION_MAX_PAGES_MAX) {
				return {
					ok: false,
					error: `materials.autoVisionMaxPages must be between ${MATERIALS_AUTO_VISION_MAX_PAGES_MIN} and ${MATERIALS_AUTO_VISION_MAX_PAGES_MAX}`,
				};
			}
			materials.autoVisionMaxPages = floored;
		}
		if (Object.keys(materials).length) settings.materials = materials;
	}
	return { ok: true, settings };
}

function parseHexOrNull(value: unknown, field: string): { color?: string | null; error?: string } {
	if (value === null) return { color: null };
	if (typeof value !== "string" || !isHexColor(value)) {
		return { error: `${field} must be a #hex color or null` };
	}
	return { color: value };
}

function parseFontFamilyOrNull(value: unknown, field: string): { family?: string | null; error?: string } {
	if (value === null) return { family: null };
	if (typeof value !== "string") return { error: `${field} must be a non-empty string or null` };
	const clean = sanitizeFontName(value);
	if (!clean) return { error: `${field} must be a non-empty string or null` };
	return { family: clean };
}

/** appearance: theme, colors, and centralized 6-voice typography fields. */
export function parseAppearanceSettingsBody(body: unknown): SettingsBodyResult<AppearanceSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: AppearanceSettings = {};
	if (raw.theme !== undefined) {
		if (!isThemeId(raw.theme)) return { ok: false, error: "theme must be a theme id (lowercase slug)" };
		settings.theme = raw.theme;
	}
	if (raw.background !== undefined) {
		const parsed = parseHexOrNull(raw.background, "background");
		if (parsed.error) return { ok: false, error: parsed.error };
		settings.background = parsed.color ?? null;
	}
	if (raw.colors !== undefined) {
		const colors = asRecord(raw.colors);
		if (!colors) return { ok: false, error: "colors must be an object" };
		const out: AppearanceColorOverrides = {};
		for (const [key, value] of Object.entries(colors)) {
			if (!(COLOR_OVERRIDE_KEYS as readonly string[]).includes(key)) {
				return { ok: false, error: `unknown color "${key}" (supported: ${COLOR_OVERRIDE_KEYS.join(", ")})` };
			}
			const parsed = parseHexOrNull(value, `colors.${key}`);
			if (parsed.error) return { ok: false, error: parsed.error };
			out[key as ColorOverrideKey] = parsed.color ?? null;
		}
		settings.colors = out;
	}
	if (raw.fontFamily !== undefined) {
		const parsed = parseFontFamilyOrNull(raw.fontFamily, "fontFamily");
		if (parsed.error) return { ok: false, error: parsed.error };
		settings.fontFamily = parsed.family ?? null;
	}
	if (raw.studentFont !== undefined) {
		if (raw.studentFont === null || raw.studentFont === "match-teacher") {
			settings.studentFont = raw.studentFont;
		} else {
			if (typeof raw.studentFont !== "string") {
				return { ok: false, error: 'studentFont must be a non-empty string, "match-teacher", or null' };
			}
			const clean = sanitizeFontName(raw.studentFont);
			if (!clean) return { ok: false, error: 'studentFont must be a non-empty string, "match-teacher", or null' };
			settings.studentFont = clean as StudentFontChoice;
		}
	}
	if (raw.codeFont !== undefined) {
		const parsed = parseFontFamilyOrNull(raw.codeFont, "codeFont");
		if (parsed.error) return { ok: false, error: parsed.error };
		settings.codeFont = parsed.family ?? null;
	}
	if (raw.titleFont !== undefined) {
		if (raw.titleFont === "match-teacher" || raw.titleFont === "cmu-serif" || raw.titleFont === "match-ui") {
			settings.titleFont = raw.titleFont;
		} else {
			if (typeof raw.titleFont !== "string") {
				return { ok: false, error: "titleFont must be a non-empty string or preset" };
			}
			const clean = sanitizeFontName(raw.titleFont);
			if (!clean) return { ok: false, error: "titleFont must be a non-empty string or preset" };
			settings.titleFont = clean as TitleFontChoice;
		}
	}
	if (raw.asideFont !== undefined) {
		if (typeof raw.asideFont !== "string" || !(ASIDE_FONT_CHOICES as readonly string[]).includes(raw.asideFont)) {
			return { ok: false, error: "asideFont must be match-teacher or match-ui" };
		}
		settings.asideFont = raw.asideFont as AsideFontChoice;
	}
	if (raw.uiFont !== undefined) {
		const parsed = parseFontFamilyOrNull(raw.uiFont, "uiFont");
		if (parsed.error) return { ok: false, error: parsed.error };
		settings.uiFont = parsed.family ?? null;
	}
	if (raw.sketchFont !== undefined) {
		if (raw.sketchFont === null || raw.sketchFont === "match-teacher" || raw.sketchFont === "match-ui") {
			settings.sketchFont = raw.sketchFont;
		} else {
			if (typeof raw.sketchFont !== "string") {
				return { ok: false, error: 'sketchFont must be a non-empty string, "match-teacher", "match-ui", or null' };
			}
			const clean = sanitizeFontName(raw.sketchFont);
			if (!clean) return { ok: false, error: 'sketchFont must be a non-empty string, "match-teacher", "match-ui", or null' };
			settings.sketchFont = clean as SketchFontChoice;
		}
	}
	if (raw.proseFontSize !== undefined) {
		if (
			typeof raw.proseFontSize !== "number" ||
			!Number.isInteger(raw.proseFontSize) ||
			raw.proseFontSize < 12 ||
			raw.proseFontSize > 24
		) {
			return { ok: false, error: "proseFontSize must be an integer between 12 and 24" };
		}
		settings.proseFontSize = raw.proseFontSize;
	}
	if (raw.readingWidth !== undefined) {
		if (typeof raw.readingWidth !== "string" || !READING_WIDTHS.includes(raw.readingWidth as ReadingWidth)) {
			return { ok: false, error: "readingWidth must be focused, comfortable, or wide" };
		}
		settings.readingWidth = raw.readingWidth as ReadingWidth;
	}
	if (raw.lineRhythm !== undefined) {
		if (typeof raw.lineRhythm !== "string" || !(LINE_RHYTHMS as readonly string[]).includes(raw.lineRhythm)) {
			return { ok: false, error: "lineRhythm must be compact, balanced, or airy" };
		}
		settings.lineRhythm = raw.lineRhythm as LineRhythm;
	}
	if (raw.codeLigatures !== undefined) {
		if (typeof raw.codeLigatures !== "boolean") {
			return { ok: false, error: "codeLigatures must be a boolean" };
		}
		settings.codeLigatures = raw.codeLigatures;
	}
	if (raw.proseLigatures !== undefined) {
		if (typeof raw.proseLigatures !== "boolean") {
			return { ok: false, error: "proseLigatures must be a boolean" };
		}
		settings.proseLigatures = raw.proseLigatures;
	}
	if (raw.sessionNameSerif !== undefined) {
		if (typeof raw.sessionNameSerif !== "boolean") {
			return { ok: false, error: "sessionNameSerif must be a boolean" };
		}
		settings.sessionNameSerif = raw.sessionNameSerif;
	}
	if (raw.reducedMotion !== undefined) {
		if (typeof raw.reducedMotion !== "boolean") {
			return { ok: false, error: "reducedMotion must be a boolean" };
		}
		settings.reducedMotion = raw.reducedMotion;
	}
	if (raw.mdRendering !== undefined) {
		const md = asRecord(raw.mdRendering);
		if (!md) return { ok: false, error: "mdRendering must be an object" };
		const rendering: NonNullable<AppearanceSettings["mdRendering"]> = {};
		if (md.headingWeight !== undefined) {
			if (
				typeof md.headingWeight !== "number" ||
				!Number.isInteger(md.headingWeight) ||
				md.headingWeight < 100 ||
				md.headingWeight > 900
			) {
				return { ok: false, error: "mdRendering.headingWeight must be an integer between 100 and 900" };
			}
			rendering.headingWeight = md.headingWeight;
		}
		if (md.boldWeight !== undefined) {
			if (
				typeof md.boldWeight !== "number" ||
				!Number.isInteger(md.boldWeight) ||
				md.boldWeight < 400 ||
				md.boldWeight > 900
			) {
				return { ok: false, error: "mdRendering.boldWeight must be an integer between 400 and 900" };
			}
			rendering.boldWeight = md.boldWeight;
		}
		if (md.boldColor !== undefined) {
			const parsed = parseHexOrNull(md.boldColor, "mdRendering.boldColor");
			if (parsed.error) return { ok: false, error: parsed.error };
			rendering.boldColor = parsed.color ?? null;
		}
		if (md.italicColor !== undefined) {
			const parsed = parseHexOrNull(md.italicColor, "mdRendering.italicColor");
			if (parsed.error) return { ok: false, error: parsed.error };
			rendering.italicColor = parsed.color ?? null;
		}
		if (Object.keys(rendering).length) settings.mdRendering = rendering;
	}
	return { ok: true, settings };
}

export function parseGraphSettingsBody(body: unknown): SettingsBodyResult<GraphSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: GraphSettings = {};
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") return { ok: false, error: "enabled must be a boolean" };
		settings.enabled = raw.enabled;
	}
	if (raw.rendering !== undefined) {
		if (typeof raw.rendering !== "boolean") return { ok: false, error: "rendering must be a boolean" };
		settings.rendering = raw.rendering;
	}
	if (raw.extractionChunkTokens !== undefined) {
		if (typeof raw.extractionChunkTokens !== "number" || !Number.isFinite(raw.extractionChunkTokens)) {
			return { ok: false, error: "extractionChunkTokens must be a number" };
		}
		const floored = Math.floor(raw.extractionChunkTokens);
		if (floored < EXTRACTION_CHUNK_TOKENS_FLOOR) {
			return {
				ok: false,
				error: `extractionChunkTokens must be at least ${EXTRACTION_CHUNK_TOKENS_FLOOR} (smaller batches waste the per-run graph overhead)`,
			};
		}
		settings.extractionChunkTokens = floored;
	}
	return { ok: true, settings };
}

export function parseModelsSettingsBody(body: unknown): SettingsBodyResult<ModelsSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: ModelsSettings = {};
	for (const key of Object.keys(raw)) {
		const known = MODEL_SLOTS as readonly string[];
		if (!known.includes(key)) {
			return { ok: false, error: `unknown slot "${key}" (supported: ${known.join(", ")})` };
		}
		const parsed = parseRoleOverride(raw[key], key);
		if (!parsed.ok) return { ok: false, error: parsed.error };
		if (!parsed.override.model) {
			return { ok: false, error: `slot "${key}" must set a model (thinkingLevel alone cannot run — absent slot = unset)` };
		}
		const slot: ModelSlot = parsed.override;
		const retention = (raw[key] as Record<string, unknown>).cacheRetention;
		if (retention !== undefined) {
			if (!CACHE_RETENTIONS.some((value) => value === retention)) {
				return { ok: false, error: `${key}.cacheRetention must be none, short, or long` };
			}
			slot.cacheRetention = retention as ModelSlot["cacheRetention"];
		}
		settings[key as (typeof MODEL_SLOTS)[number]] = slot;
	}
	return { ok: true, settings };
}

export function parseCompactionSettingsBody(body: unknown): SettingsBodyResult<CompactionSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: CompactionSettings = {};
	if (raw.includeReasoning !== undefined) {
		if (typeof raw.includeReasoning !== "boolean") {
			return { ok: false, error: "includeReasoning must be true or false" };
		}
		settings.includeReasoning = raw.includeReasoning;
	}
	if (raw.thresholdTokens !== undefined) {
		if (typeof raw.thresholdTokens !== "number" || !Number.isFinite(raw.thresholdTokens)) {
			return { ok: false, error: "thresholdTokens must be a number" };
		}
		const floored = Math.floor(raw.thresholdTokens);
		if (floored < COMPACTION_THRESHOLD_FLOOR) {
			return {
				ok: false,
				error: `thresholdTokens must be at least ${COMPACTION_THRESHOLD_FLOOR} (compaction keeps a ~20k-token recent tail — smaller budgets would churn it)`,
			};
		}
		settings.thresholdTokens = floored;
	}
	return { ok: true, settings };
}

export function parseDictationSettingsBody(body: unknown): SettingsBodyResult<DictationSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	if (raw.language === undefined) return { ok: true, settings: {} };
	if (!isDictationLanguage(raw.language)) return { ok: false, error: "Unsupported dictation language" };
	return { ok: true, settings: { language: raw.language } };
}

export function parseCustomModelOverridesBody(
	body: unknown,
): SettingsBodyResult<Record<string, CustomModelOverride>> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const map = asRecord(raw.overrides);
	if (!map) return { ok: false, error: "overrides must be a { modelId: { context?, maxTokens?, reasoning? } } map" };
	const out: Record<string, CustomModelOverride> = {};
	for (const [key, value] of Object.entries(map)) {
		const id = key.trim();
		if (!id) return { ok: false, error: "override keys must be non-empty model ids" };
		const entry = asRecord(value);
		if (!entry) return { ok: false, error: `override for ${id} must be an object` };
		const pin: CustomModelOverride = {};
		for (const field of ["context", "maxTokens"] as const) {
			const v = entry[field];
			if (v === undefined) continue;
			if (typeof v !== "number" || !Number.isInteger(v) || v < CUSTOM_MODEL_PIN_FLOOR) {
				return {
					ok: false,
					error: `${field} for ${id} must be a whole number of tokens at least ${CUSTOM_MODEL_PIN_FLOOR}`,
				};
			}
			pin[field] = v;
		}
		if (entry.reasoning !== undefined) {
			if (typeof entry.reasoning !== "boolean") return { ok: false, error: `reasoning for ${id} must be true or false` };
			pin.reasoning = entry.reasoning;
		}
		Object.defineProperty(out, id, { value: pin, enumerable: true, configurable: true, writable: true });
	}
	return { ok: true, settings: out };
}

export function parseEmbeddingsSettingsBody(body: unknown): SettingsBodyResult<EmbeddingSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const out: EmbeddingSettings = {};
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") return { ok: false, error: "enabled must be true or false" };
		out.enabled = raw.enabled;
	}
	if (raw.provider !== undefined) {
		if (typeof raw.provider !== "string" || !(EMBEDDING_PROVIDER_IDS as readonly string[]).includes(raw.provider)) {
			return { ok: false, error: `provider must be one of ${EMBEDDING_PROVIDER_IDS.join(", ")}` };
		}
		out.provider = raw.provider as EmbeddingProviderId;
	}
	if (raw.model !== undefined && raw.model !== null) {
		if (typeof raw.model !== "string") return { ok: false, error: "model must be a string" };
		const trimmed = raw.model.trim();
		if (trimmed.length > 200) return { ok: false, error: "model must be 200 characters or fewer" };
		if (trimmed.length > 0) out.model = trimmed;
	}
	if (raw.baseUrl !== undefined && raw.baseUrl !== null) {
		if (typeof raw.baseUrl !== "string") return { ok: false, error: "baseUrl must be a string" };
		const trimmed = raw.baseUrl.trim();
		if (trimmed.length > 0) {
			let parsed: URL;
			try {
				parsed = new URL(trimmed);
			} catch {
				return { ok: false, error: "baseUrl must be a valid http:// or https:// URL" };
			}
			if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
				return { ok: false, error: "baseUrl must use http:// or https://" };
			}
			out.baseUrl = trimmed.replace(/\/+$/, "");
		}
	}
	if (raw.scopes !== undefined) {
		const rawScopes = asRecord(raw.scopes);
		if (!rawScopes) return { ok: false, error: "scopes must be an object" };
		const scopes: EmbeddingScopeSettings = {};
		if (rawScopes.sky !== undefined) {
			if (typeof rawScopes.sky !== "boolean") return { ok: false, error: "scopes.sky must be true or false" };
			scopes.sky = rawScopes.sky;
		}
		if (rawScopes.curricula !== undefined) {
			if (typeof rawScopes.curricula !== "boolean") return { ok: false, error: "scopes.curricula must be true or false" };
			scopes.curricula = rawScopes.curricula;
		}
		if (rawScopes.materials !== undefined) {
			if (typeof rawScopes.materials !== "boolean") return { ok: false, error: "scopes.materials must be true or false" };
			scopes.materials = rawScopes.materials;
		}
		if (Object.keys(scopes).length) out.scopes = scopes;
	}
	return { ok: true, settings: out };
}

export function parseCurriculaSettingsBody(body: unknown): SettingsBodyResult<CurriculaSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const out: CurriculaSettings = {};
	if (raw.model !== undefined && raw.model !== null) {
		const parsed = parseRoleOverride(raw.model, "model");
		if (!parsed.ok) return { ok: false, error: parsed.error };
		if (Object.keys(parsed.override).length) out.model = parsed.override;
	}
	if (raw.spacedRevisits !== undefined) {
		if (typeof raw.spacedRevisits !== "boolean") {
			return { ok: false, error: "spacedRevisits must be true or false" };
		}
		out.spacedRevisits = raw.spacedRevisits;
	}
	if (raw.defaultView !== undefined) {
		if (typeof raw.defaultView !== "string" || !(CURRICULA_VIEW_MODES as readonly string[]).includes(raw.defaultView)) {
			return { ok: false, error: `defaultView must be one of ${CURRICULA_VIEW_MODES.join(", ")}` };
		}
		out.defaultView = raw.defaultView as CurriculaViewMode;
	}
	if (raw.colors !== undefined && raw.colors !== null) {
		const colors = asRecord(raw.colors);
		if (!colors) return { ok: false, error: "colors must be an object" };
		const parsedColors: CurriculaColorOverrides = {};
		for (const [key, value] of Object.entries(colors)) {
			if (!(CURRICULA_COLOR_ROLES as readonly string[]).includes(key)) {
				return { ok: false, error: `unknown curricula color "${key}" (supported: ${CURRICULA_COLOR_ROLES.join(", ")})` };
			}
			const parsed = parseHexOrNull(value, `colors.${key}`);
			if (parsed.error) return { ok: false, error: parsed.error };
			parsedColors[key as CurriculaColorRole] = parsed.color ?? null;
		}
		out.colors = parsedColors;
	}
	return { ok: true, settings: out };
}

export const SETTINGS_SECTIONS = {
	general: parseGeneralSettingsBody,
	agent: parseAgentSettingsBody,
	appearance: parseAppearanceSettingsBody,
	graph: parseGraphSettingsBody,
	curricula: parseCurriculaSettingsBody,
	compaction: parseCompactionSettingsBody,
	models: parseModelsSettingsBody,
	dictation: parseDictationSettingsBody,
	claudeCode: parseClaudeCodeSettingsBody,
	antigravity: parseAntigravitySettingsBody,
	embeddings: parseEmbeddingsSettingsBody,
} as const;

export type SettingsSectionName = keyof typeof SETTINGS_SECTIONS;
