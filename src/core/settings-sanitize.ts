/**
 * Strict, non-throwing user-settings sanitizer preserving unknown forward-compat keys.
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { CacheRetention } from "@earendil-works/pi-ai";
import { ANTIGRAVITY_PERMISSION_MODES, type AntigravityPermissionMode } from "./contracts/antigravity.ts";
import { isSearchEngineId } from "./search.ts";
import { isDictationLanguage } from "./dictation.ts";
import { parseFileAccessSettings } from "./file-access.ts";
import { COLOR_OVERRIDE_KEYS, isThemeId, type AppearanceColorOverrides } from "./themes.ts";
import {
	ASIDE_FONT_CHOICES,
	LINE_RHYTHMS,
	PROSE_FONT_MAX,
	PROSE_FONT_MIN,
	READING_WIDTHS,
	sanitizeFontName,
	type AsideFontChoice,
	type LineRhythm,
	type ReadingWidth,
} from "./typography.ts";
import {
	CACHE_RETENTIONS,
	CUSTOM_MODEL_PIN_FLOOR,
	MODEL_SLOTS,
	normalizeBaseUrl,
	parseModelIds,
	type CustomModel,
	type CustomModelOverride,
	type CustomProviderSettings,
	type ModelSlot,
	type ModelsSettings,
} from "./settings-envelopes.ts";
import {
	BACKGROUND_MODEL_ROLES,
	COMPACTION_THRESHOLD_FLOOR,
	CURRENT_SETTINGS_VERSION,
	CURRICULA_COLOR_ROLES,
	CURRICULA_VIEW_MODES,
	EMBEDDING_PROVIDER_IDS,
	EXTRACTION_CHUNK_TOKENS_FLOOR,
	MATERIALS_AUTO_VISION_MAX_PAGES_MAX,
	MATERIALS_AUTO_VISION_MAX_PAGES_MIN,
	MATERIALS_MAX_FOLDER_FILES_MAX,
	MATERIALS_MAX_FOLDER_FILES_MIN,
	MATERIALS_MAX_FOLDER_TEXT_MB_MAX,
	MATERIALS_MAX_FOLDER_TEXT_MB_MIN,
	type AgentSettings,
	type AppearanceSettings,
	type BackgroundModelRole,
	type CompactionSettings,
	type CurriculaColorOverrides,
	type CurriculaColorRole,
	type CurriculaSettings,
	type CurriculaViewMode,
	type DictationSettings,
	type EmbeddingProviderId,
	type EmbeddingScopeSettings,
	type EmbeddingSettings,
	type GeneralSettings,
	type GraphSettings,
	type MaterialsSettings,
	type MdRenderingSettings,
	type RoleModelOverride,
	type UserSettings,
} from "./settings-types.ts";

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

export function isHexColor(value: string): boolean {
	return /^#[0-9a-fA-F]{3}$/.test(value) || /^#[0-9a-fA-F]{6}$/.test(value);
}

function sanitizeHexOrNull(value: unknown): string | null {
	if (value === null) return null;
	if (typeof value === "string" && isHexColor(value)) return value;
	return null;
}

const boolOrDrop = (value: unknown): boolean | undefined =>
	typeof value === "boolean" ? value : undefined;

function sanitizeGeneral(raw: Record<string, unknown>): GeneralSettings {
	const out: GeneralSettings = {};
	const autoUpdate = boolOrDrop(raw.autoUpdate);
	if (autoUpdate !== undefined) out.autoUpdate = autoUpdate;
	const autoTitle = boolOrDrop(raw.autoTitle);
	if (autoTitle !== undefined) out.autoTitle = autoTitle;
	const developerMode = boolOrDrop(raw.developerMode);
	if (developerMode !== undefined) out.developerMode = developerMode;
	const showTeacherThinking = boolOrDrop(raw.showTeacherThinking);
	if (showTeacherThinking !== undefined) out.showTeacherThinking = showTeacherThinking;
	return out;
}

const THINKING_LEVELS: readonly ThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

function sanitizeRoleOverride(raw: unknown): RoleModelOverride | undefined {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const r = raw as Record<string, unknown>;
	const out: RoleModelOverride = {};
	if (
		typeof r.model === "object" &&
		r.model !== null &&
		!Array.isArray(r.model) &&
		typeof (r.model as Record<string, unknown>).provider === "string" &&
		typeof (r.model as Record<string, unknown>).id === "string"
	) {
		out.model = {
			provider: (r.model as { provider: string }).provider,
			id: (r.model as { id: string }).id,
		};
	}
	if (typeof r.thinkingLevel === "string" && THINKING_LEVELS.includes(r.thinkingLevel as ThinkingLevel)) {
		out.thinkingLevel = r.thinkingLevel as ThinkingLevel;
	}
	return Object.keys(out).length ? out : undefined;
}

function sanitizeModels(raw: Record<string, unknown>): ModelsSettings {
	const out: ModelsSettings = {};
	for (const slot of MODEL_SLOTS) {
		const cleaned: ModelSlot = sanitizeRoleOverride(raw[slot]) ?? {};
		const value = raw[slot];
		if (value && typeof value === "object" && !Array.isArray(value)) {
			const retention = (value as Record<string, unknown>).cacheRetention;
			if (CACHE_RETENTIONS.includes(retention as CacheRetention)) cleaned.cacheRetention = retention as CacheRetention;
		}
		if (Object.keys(cleaned).length) out[slot] = cleaned;
	}
	return out;
}

function positiveInt(value: unknown): number | undefined {
	return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function sanitizeCustomModelOverride(raw: unknown): CustomModelOverride | undefined {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const rec = raw as Record<string, unknown>;
	const out: CustomModelOverride = {};
	const context = positiveInt(rec.context);
	if (context) out.context = Math.max(CUSTOM_MODEL_PIN_FLOOR, context);
	const maxTokens = positiveInt(rec.maxTokens);
	if (maxTokens) out.maxTokens = Math.max(CUSTOM_MODEL_PIN_FLOOR, maxTokens);
	if (typeof rec.reasoning === "boolean") out.reasoning = rec.reasoning;
	return Object.keys(out).length ? out : undefined;
}

export function sanitizeCustomModelOverrides(
	raw: unknown,
	liveIds?: Iterable<string>,
): Record<string, CustomModelOverride> {
	const out: Record<string, CustomModelOverride> = {};
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
	const live = liveIds ? new Set(liveIds) : undefined;
	for (const [key, value] of Object.entries(raw)) {
		const id = key.trim();
		if (!id || (live && !live.has(id))) continue;
		const pin = sanitizeCustomModelOverride(value);
		if (pin) Object.defineProperty(out, id, { value: pin, enumerable: true, configurable: true, writable: true });
	}
	return out;
}

function sanitizeCustomProvider(raw: Record<string, unknown>): CustomProviderSettings {
	const out: CustomProviderSettings = {};
	if (typeof raw.credentialBindingId === "string" && /^[a-f0-9]{32}$/.test(raw.credentialBindingId)) {
		out.credentialBindingId = raw.credentialBindingId;
	}
	if (raw.authMode === "keyless" || raw.authMode === "apiKey") out.authMode = raw.authMode;
	if (typeof raw.baseUrl === "string") {
		const base = normalizeBaseUrl(raw.baseUrl);
		if (base) out.baseUrl = base;
	}
	if (Array.isArray(raw.models)) {
		const byId = new Map<string, CustomModel>();
		for (const m of raw.models) {
			if (typeof m !== "object" || m === null) continue;
			const rec = m as Record<string, unknown>;
			if (typeof rec.id !== "string") continue;
			const id = rec.id.trim();
			if (!id) continue;
			const model: CustomModel = { id };
			if (rec.image === true) model.image = true;
			if (rec.reasoning === true) model.reasoning = true;
			const context = positiveInt(rec.context);
			if (context) model.context = context;
			const maxTokens = positiveInt(rec.maxTokens);
			if (maxTokens) model.maxTokens = maxTokens;
			byId.set(id, model);
		}
		out.models = [...byId.values()];
	}
	const overrides = sanitizeCustomModelOverrides(raw.overrides);
	if (Object.keys(overrides).length) out.overrides = overrides;
	const manualModels = parseModelIds(raw.manualModels);
	if (manualModels.length) out.manualModels = manualModels;
	return out;
}

function sanitizeBooleanMap(raw: unknown): Record<string, boolean> | undefined {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const out: Record<string, boolean> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === "boolean") out[key] = value;
	}
	return Object.keys(out).length ? out : undefined;
}

function sanitizeAgent(raw: Record<string, unknown>): AgentSettings {
	const out: AgentSettings = {};
	if (typeof raw.workerRequestConcurrency === "number" && Number.isSafeInteger(raw.workerRequestConcurrency) && raw.workerRequestConcurrency > 0) {
		out.workerRequestConcurrency = raw.workerRequestConcurrency;
	}
	if (raw.models !== null && typeof raw.models === "object" && !Array.isArray(raw.models)) {
		const models: Partial<Record<BackgroundModelRole, RoleModelOverride>> = {};
		for (const [role, override] of Object.entries(raw.models as Record<string, unknown>)) {
			if ((BACKGROUND_MODEL_ROLES as readonly string[]).includes(role)) {
				const cleaned = sanitizeRoleOverride(override);
				if (cleaned) models[role as BackgroundModelRole] = cleaned;
			}
		}
		if (Object.keys(models).length) out.models = models;
	}
	const tools = sanitizeBooleanMap(raw.tools);
	if (tools) out.tools = tools;
	const prompts = sanitizeBooleanMap(raw.prompts);
	if (prompts) out.prompts = prompts;
	if (typeof raw.personaId === "string" && raw.personaId.trim() && raw.personaId.trim().length <= 64) {
		out.personaId = raw.personaId.trim();
	}
	if (raw.search !== null && typeof raw.search === "object" && !Array.isArray(raw.search)) {
		const engine = (raw.search as Record<string, unknown>).engine;
		if (isSearchEngineId(engine)) out.search = { engine };
	}
	if (raw.graphTools !== null && typeof raw.graphTools === "object" && !Array.isArray(raw.graphTools)) {
		const enabled = (raw.graphTools as Record<string, unknown>).enabled;
		if (enabled === undefined) out.graphTools = {};
		else if (typeof enabled === "boolean") out.graphTools = { enabled };
	}
	if (raw.fileAccess !== undefined) {
		const parsed = parseFileAccessSettings(raw.fileAccess);
		out.fileAccess = parsed.ok ? parsed.settings : { restricted: true, folders: [] };
	}
	if (raw.materials !== null && typeof raw.materials === "object" && !Array.isArray(raw.materials)) {
		const m = raw.materials as Record<string, unknown>;
		const materials: MaterialsSettings = {};
		if (typeof m.maxFolderFiles === "number" && Number.isFinite(m.maxFolderFiles) && m.maxFolderFiles > 0) {
			materials.maxFolderFiles = clamp(Math.floor(m.maxFolderFiles), MATERIALS_MAX_FOLDER_FILES_MIN, MATERIALS_MAX_FOLDER_FILES_MAX);
		}
		if (typeof m.maxFolderTextMb === "number" && Number.isFinite(m.maxFolderTextMb) && m.maxFolderTextMb > 0) {
			materials.maxFolderTextMb = clamp(Math.floor(m.maxFolderTextMb), MATERIALS_MAX_FOLDER_TEXT_MB_MIN, MATERIALS_MAX_FOLDER_TEXT_MB_MAX);
		}
		if (typeof m.autoVisionMaxPages === "number" && Number.isFinite(m.autoVisionMaxPages) && m.autoVisionMaxPages >= 0) {
			materials.autoVisionMaxPages = clamp(
				Math.floor(m.autoVisionMaxPages),
				MATERIALS_AUTO_VISION_MAX_PAGES_MIN,
				MATERIALS_AUTO_VISION_MAX_PAGES_MAX,
			);
		}
		if (Object.keys(materials).length) out.materials = materials;
	}
	return out;
}

function sanitizeMdRendering(raw: unknown): MdRenderingSettings {
	const out: MdRenderingSettings = {};
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
	const r = raw as Record<string, unknown>;
	if (typeof r.headingWeight === "number" && Number.isFinite(r.headingWeight)) {
		out.headingWeight = clamp(Math.round(r.headingWeight), 100, 900);
	}
	if (typeof r.boldWeight === "number" && Number.isFinite(r.boldWeight)) {
		out.boldWeight = clamp(Math.round(r.boldWeight), 400, 900);
	}
	if (r.boldColor !== undefined) out.boldColor = sanitizeHexOrNull(r.boldColor);
	if (r.italicColor !== undefined) out.italicColor = sanitizeHexOrNull(r.italicColor);
	return out;
}

function sanitizeAppearance(raw: Record<string, unknown>): AppearanceSettings {
	const out: AppearanceSettings = {};
	if (isThemeId(raw.theme)) out.theme = raw.theme;
	if (raw.background !== undefined) out.background = sanitizeHexOrNull(raw.background);
	if (raw.colors !== null && typeof raw.colors === "object" && !Array.isArray(raw.colors)) {
		const colors: AppearanceColorOverrides = {};
		const c = raw.colors as Record<string, unknown>;
		for (const key of COLOR_OVERRIDE_KEYS) {
			if (c[key] !== undefined) colors[key] = sanitizeHexOrNull(c[key]);
		}
		out.colors = colors;
	}
	if (raw.fontFamily !== undefined) {
		if (raw.fontFamily === null) out.fontFamily = null;
		else {
			const clean = sanitizeFontName(raw.fontFamily);
			if (clean) out.fontFamily = clean;
		}
	}
	if (raw.studentFont !== undefined) {
		if (raw.studentFont === null || raw.studentFont === "match-teacher") out.studentFont = raw.studentFont;
		else {
			const clean = sanitizeFontName(raw.studentFont);
			if (clean) out.studentFont = clean;
		}
	}
	if (raw.codeFont !== undefined) {
		if (raw.codeFont === null) out.codeFont = null;
		else {
			const clean = sanitizeFontName(raw.codeFont);
			if (clean) out.codeFont = clean;
		}
	}
	if (raw.titleFont !== undefined) {
		if (raw.titleFont === "match-teacher" || raw.titleFont === "cmu-serif" || raw.titleFont === "match-ui") {
			out.titleFont = raw.titleFont;
		} else {
			const clean = sanitizeFontName(raw.titleFont);
			if (clean) out.titleFont = clean;
		}
	}
	if (typeof raw.asideFont === "string" && (ASIDE_FONT_CHOICES as readonly string[]).includes(raw.asideFont)) {
		out.asideFont = raw.asideFont as AsideFontChoice;
	}
	if (raw.uiFont !== undefined) {
		if (raw.uiFont === null) out.uiFont = null;
		else {
			const clean = sanitizeFontName(raw.uiFont);
			if (clean) out.uiFont = clean;
		}
	}
	if (raw.sketchFont !== undefined) {
		if (raw.sketchFont === null || raw.sketchFont === "match-teacher" || raw.sketchFont === "match-ui") {
			out.sketchFont = raw.sketchFont;
		} else {
			const clean = sanitizeFontName(raw.sketchFont);
			if (clean) out.sketchFont = clean;
		}
	}
	if (typeof raw.proseFontSize === "number" && Number.isFinite(raw.proseFontSize)) {
		out.proseFontSize = clamp(Math.round(raw.proseFontSize), PROSE_FONT_MIN, PROSE_FONT_MAX);
	}
	if (typeof raw.readingWidth === "string" && (READING_WIDTHS as readonly string[]).includes(raw.readingWidth)) {
		out.readingWidth = raw.readingWidth as ReadingWidth;
	}
	if (typeof raw.lineRhythm === "string" && (LINE_RHYTHMS as readonly string[]).includes(raw.lineRhythm)) {
		out.lineRhythm = raw.lineRhythm as LineRhythm;
	}
	const codeLigatures = boolOrDrop(raw.codeLigatures);
	if (codeLigatures !== undefined) out.codeLigatures = codeLigatures;
	const proseLigatures = boolOrDrop(raw.proseLigatures);
	if (proseLigatures !== undefined) out.proseLigatures = proseLigatures;
	const sessionNameSerif = boolOrDrop(raw.sessionNameSerif);
	if (sessionNameSerif !== undefined) out.sessionNameSerif = sessionNameSerif;
	const reducedMotion = boolOrDrop(raw.reducedMotion);
	if (reducedMotion !== undefined) out.reducedMotion = reducedMotion;
	if (raw.mdRendering !== undefined) out.mdRendering = sanitizeMdRendering(raw.mdRendering);
	return out;
}

function sanitizeGraph(raw: Record<string, unknown>): GraphSettings {
	const out: GraphSettings = {};
	const enabled = boolOrDrop(raw.enabled);
	if (enabled !== undefined) out.enabled = enabled;
	const rendering = boolOrDrop(raw.rendering);
	if (rendering !== undefined) out.rendering = rendering;
	const rawTokens = raw.extractionChunkTokens;
	if (typeof rawTokens === "number" && Number.isFinite(rawTokens) && rawTokens > 0) {
		out.extractionChunkTokens = Math.max(EXTRACTION_CHUNK_TOKENS_FLOOR, Math.floor(rawTokens));
	}
	return out;
}

function sanitizeCompaction(raw: Record<string, unknown>): CompactionSettings {
	const out: CompactionSettings = {};
	const includeReasoning = boolOrDrop(raw.includeReasoning);
	if (includeReasoning !== undefined) out.includeReasoning = includeReasoning;
	const rawTokens = raw.thresholdTokens;
	if (typeof rawTokens === "number" && Number.isFinite(rawTokens) && rawTokens > 0) {
		out.thresholdTokens = Math.max(COMPACTION_THRESHOLD_FLOOR, Math.floor(rawTokens));
	}
	return out;
}

function sanitizeEmbeddings(raw: Record<string, unknown>): EmbeddingSettings {
	const out: EmbeddingSettings = {};
	const enabled = boolOrDrop(raw.enabled);
	if (enabled !== undefined) out.enabled = enabled;
	if (typeof raw.provider === "string" && (EMBEDDING_PROVIDER_IDS as readonly string[]).includes(raw.provider)) {
		out.provider = raw.provider as EmbeddingProviderId;
	}
	if (typeof raw.model === "string") {
		const trimmed = raw.model.trim();
		if (trimmed.length > 0 && trimmed.length <= 200) out.model = trimmed;
	}
	if (typeof raw.baseUrl === "string") {
		const normalized = normalizeBaseUrl(raw.baseUrl);
		if (normalized) out.baseUrl = normalized;
	}
	if (raw.scopes !== null && typeof raw.scopes === "object" && !Array.isArray(raw.scopes)) {
		const s = raw.scopes as Record<string, unknown>;
		const scopes: EmbeddingScopeSettings = {};
		const sky = boolOrDrop(s.sky);
		if (sky !== undefined) scopes.sky = sky;
		const curricula = boolOrDrop(s.curricula);
		if (curricula !== undefined) scopes.curricula = curricula;
		const materials = boolOrDrop(s.materials);
		if (materials !== undefined) scopes.materials = materials;
		if (Object.keys(scopes).length) out.scopes = scopes;
	}
	return out;
}

function sanitizeCurricula(raw: Record<string, unknown>): CurriculaSettings {
	const out: CurriculaSettings = {};
	if (raw.model !== undefined) {
		const cleaned = sanitizeRoleOverride(raw.model);
		if (cleaned) out.model = cleaned;
	}
	const spacedRevisits = boolOrDrop(raw.spacedRevisits);
	if (spacedRevisits !== undefined) out.spacedRevisits = spacedRevisits;
	if (typeof raw.defaultView === "string" && (CURRICULA_VIEW_MODES as readonly string[]).includes(raw.defaultView)) {
		out.defaultView = raw.defaultView as CurriculaViewMode;
	}
	if (raw.colors !== null && typeof raw.colors === "object" && !Array.isArray(raw.colors)) {
		const colors: CurriculaColorOverrides = {};
		const c = raw.colors as Record<string, unknown>;
		for (const role of CURRICULA_COLOR_ROLES) {
			if (c[role] !== undefined) {
				colors[role as CurriculaColorRole] = sanitizeHexOrNull(c[role]);
			}
		}
		if (Object.keys(colors).length > 0) out.colors = colors;
	}
	return out;
}

export function sanitizeUserSettings(raw: unknown): UserSettings | null {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	const out: UserSettings = {
		version: typeof r.version === "number" && Number.isInteger(r.version) && r.version >= 1 ? r.version : CURRENT_SETTINGS_VERSION,
	};
	if (r.general !== null && typeof r.general === "object" && !Array.isArray(r.general)) {
		out.general = sanitizeGeneral(r.general as Record<string, unknown>);
	}
	if (r.dictation !== undefined) {
		const rawDict = r.dictation;
		out.dictation = rawDict !== null && typeof rawDict === "object" && !Array.isArray(rawDict) &&
			isDictationLanguage((rawDict as Record<string, unknown>).language)
			? { language: (rawDict as DictationSettings).language }
			: {};
	}
	if (r.claudeCode !== undefined) {
		const rawCc = r.claudeCode;
		out.claudeCode = rawCc !== null && typeof rawCc === "object" && !Array.isArray(rawCc) &&
			typeof (rawCc as Record<string, unknown>).enabled === "boolean"
			? { enabled: (rawCc as { enabled: boolean }).enabled } : {};
	}
	if (r.antigravity !== undefined) {
		const rawAgy = r.antigravity;
		if (rawAgy !== null && typeof rawAgy === "object" && !Array.isArray(rawAgy)) {
			const agyRaw = rawAgy as Record<string, unknown>;
			const next: { enabled?: boolean; permissionMode?: AntigravityPermissionMode } = {};
			if (typeof agyRaw.enabled === "boolean") next.enabled = agyRaw.enabled;
			if (typeof agyRaw.permissionMode === "string" && (ANTIGRAVITY_PERMISSION_MODES as readonly string[]).includes(agyRaw.permissionMode)) {
				next.permissionMode = agyRaw.permissionMode as AntigravityPermissionMode;
			}
			out.antigravity = next;
		} else {
			out.antigravity = {};
		}
	}
	if (r.agent !== null && typeof r.agent === "object" && !Array.isArray(r.agent)) {
		out.agent = sanitizeAgent(r.agent as Record<string, unknown>);
	}
	if (r.appearance !== null && typeof r.appearance === "object" && !Array.isArray(r.appearance)) {
		out.appearance = sanitizeAppearance(r.appearance as Record<string, unknown>);
	}
	if (r.models !== null && typeof r.models === "object" && !Array.isArray(r.models)) {
		const models = sanitizeModels(r.models as Record<string, unknown>);
		if (Object.keys(models).length) out.models = models;
	}
	if (r.customProvider !== null && typeof r.customProvider === "object" && !Array.isArray(r.customProvider)) {
		out.customProvider = sanitizeCustomProvider(r.customProvider as Record<string, unknown>);
	}
	if (r.graph !== null && typeof r.graph === "object" && !Array.isArray(r.graph)) {
		out.graph = sanitizeGraph(r.graph as Record<string, unknown>);
	}
	if (r.curricula !== undefined && r.curricula !== null && typeof r.curricula === "object" && !Array.isArray(r.curricula)) {
		out.curricula = sanitizeCurricula(r.curricula as Record<string, unknown>);
	}
	if (r.compaction !== undefined && r.compaction !== null && typeof r.compaction === "object") {
		out.compaction = sanitizeCompaction(r.compaction as Record<string, unknown>);
	}
	if (r.embeddings !== undefined && r.embeddings !== null && typeof r.embeddings === "object" && !Array.isArray(r.embeddings)) {
		out.embeddings = sanitizeEmbeddings(r.embeddings as Record<string, unknown>);
	}
	for (const [key, value] of Object.entries(r)) {
		if (key === "chat") continue;
		if (!(key in out)) out[key] = value;
	}
	return out;
}
