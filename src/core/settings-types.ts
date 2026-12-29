/**
 * Delta-shaped user settings schema types and compiled factory defaults.
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { AntigravityPermissionMode } from "./contracts/antigravity.ts";
import type { SearchEngineId } from "./search.ts";
import type { DictationLanguage } from "./dictation.ts";
import type { FileAccessSettings } from "./file-access.ts";
import type { AppearanceColorOverrides } from "./themes.ts";
import {
	DEFAULT_BOLD_WEIGHT,
	DEFAULT_HEADING_WEIGHT,
	DEFAULT_PROSE_FONT_SIZE,
	READING_WIDTHS,
	READING_WIDTH_REM,
	type AsideFontChoice,
	type LineRhythm,
	type ReadingWidth,
	type SketchFontChoice,
	type StudentFontChoice,
	type TitleFontChoice,
} from "./typography.ts";
import type { CustomProviderSettings, ModelsSettings } from "./settings-envelopes.ts";

export { READING_WIDTHS, READING_WIDTH_REM, type ReadingWidth };

export const CURRENT_SETTINGS_VERSION = 1;
export const EXTRACTION_CHUNK_TOKENS_FLOOR = 500;
export const COMPACTION_THRESHOLD_FLOOR = 32_000;
export const MATERIALS_MAX_FOLDER_FILES_MIN = 10;
export const MATERIALS_MAX_FOLDER_FILES_MAX = 2_000;
export const MATERIALS_MAX_FOLDER_FILES_DEFAULT = 250;
export const MATERIALS_MAX_FOLDER_TEXT_MB_MIN = 5;
export const MATERIALS_MAX_FOLDER_TEXT_MB_MAX = 500;
export const MATERIALS_MAX_FOLDER_TEXT_MB_DEFAULT = 50;
export const MATERIALS_AUTO_VISION_MAX_PAGES_MIN = 0;
export const MATERIALS_AUTO_VISION_MAX_PAGES_MAX = 200;
export const MATERIALS_AUTO_VISION_MAX_PAGES_DEFAULT = 30;

export interface MaterialsSettings {
	maxFolderFiles?: number;
	maxFolderTextMb?: number;
	autoVisionMaxPages?: number;
}

export const BACKGROUND_MODEL_ROLES = [
	"researcher",
	"demoBuilder",
	"visualMaker",
	"extractor",
	"auditor",
	"sideQuestion",
	"titler",
] as const;

export type BackgroundModelRole = (typeof BACKGROUND_MODEL_ROLES)[number];

export interface RoleModelOverride {
	model?: { provider: string; id: string };
	thinkingLevel?: ThinkingLevel;
}

export interface GeneralSettings {
	autoUpdate?: boolean;
	autoTitle?: boolean;
	developerMode?: boolean;
	showTeacherThinking?: boolean;
}

export interface DictationSettings {
	language?: DictationLanguage;
}

export interface AgentSettings {
	workerRequestConcurrency?: number;
	models?: Partial<Record<BackgroundModelRole, RoleModelOverride>>;
	tools?: Record<string, boolean>;
	search?: { engine?: SearchEngineId };
	graphTools?: { enabled?: boolean };
	prompts?: Record<string, boolean>;
	/** @deprecated Retained for backward-compatible settings.json reads; no longer exposed in UI. */
	personaId?: string;
	fileAccess?: FileAccessSettings;
	materials?: MaterialsSettings;
}

export interface MdRenderingSettings {
	headingWeight?: number;
	boldWeight?: number;
	boldColor?: string | null;
	italicColor?: string | null;
}

export interface AppearanceSettings {
	theme?: string;
	background?: string | null;
	colors?: AppearanceColorOverrides;
	fontFamily?: string | null;
	studentFont?: StudentFontChoice;
	codeFont?: string | null;
	titleFont?: TitleFontChoice;
	asideFont?: AsideFontChoice;
	uiFont?: string | null;
	sketchFont?: SketchFontChoice;
	readingWidth?: ReadingWidth;
	proseFontSize?: number;
	lineRhythm?: LineRhythm;
	codeLigatures?: boolean;
	proseLigatures?: boolean;
	/** @deprecated Retained for backward-compatible settings.json reads; superseded by `titleFont`. */
	sessionNameSerif?: boolean;
	reducedMotion?: boolean;
	mdRendering?: MdRenderingSettings;
}

export interface GraphSettings {
	enabled?: boolean;
	rendering?: boolean;
	extractionChunkTokens?: number;
}

export interface CompactionSettings {
	thresholdTokens?: number;
	includeReasoning?: boolean;
}

export const EMBEDDING_PROVIDER_IDS = [
	"auto",
	"openai",
	"google",
	"openrouter",
	"custom",
	"ollama_local",
] as const;

export type EmbeddingProviderId = (typeof EMBEDDING_PROVIDER_IDS)[number];

export const DEFAULT_OLLAMA_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

export interface EmbeddingScopeSettings {
	sky?: boolean;
	curricula?: boolean;
	materials?: boolean;
}

export interface EmbeddingSettings {
	enabled?: boolean;
	provider?: EmbeddingProviderId;
	model?: string;
	baseUrl?: string;
	scopes?: EmbeddingScopeSettings;
}

export const CURRICULA_VIEW_MODES = ["atlas", "list"] as const;
export type CurriculaViewMode = (typeof CURRICULA_VIEW_MODES)[number];

export const CURRICULA_COLOR_ROLES = [
	"active",
	"solid",
	"revisit",
	"prerequisite",
	"unlocks",
] as const;
export type CurriculaColorRole = (typeof CURRICULA_COLOR_ROLES)[number];
export type CurriculaColorOverrides = Partial<Record<CurriculaColorRole, string | null>>;

export interface CurriculaSettings {
	/** Optional planner model override; undefined matches Main teacher (`models.strong`). */
	model?: RoleModelOverride;
	/** Opt-in timed Cepeda spaced revisit day-counting (default: false — timeless classroom). */
	spacedRevisits?: boolean;
	/** Default desktop Active view: "atlas" (Study Folio) or "list" (Syllabus). Default: "atlas". */
	defaultView?: CurriculaViewMode;
	/** Optional per-role hex color overrides (absent/null inherits semantic classroom inks). */
	colors?: CurriculaColorOverrides;
}

export interface UserSettings {
	version: number;
	general?: GeneralSettings;
	dictation?: DictationSettings;
	claudeCode?: { enabled?: boolean };
	antigravity?: { enabled?: boolean; permissionMode?: AntigravityPermissionMode };
	agent?: AgentSettings;
	models?: ModelsSettings;
	customProvider?: CustomProviderSettings;
	appearance?: AppearanceSettings;
	graph?: GraphSettings;
	curricula?: CurriculaSettings;
	compaction?: CompactionSettings;
	embeddings?: EmbeddingSettings;
	[key: string]: unknown;
}

export interface FactorySettings {
	version: number;
	agent: {
		workerRequestConcurrency: number;
		materials: Required<MaterialsSettings>;
	};
	general: Required<GeneralSettings>;
	dictation: Required<DictationSettings>;
	appearance: {
		theme: string;
		background: string | null;
		colors: AppearanceColorOverrides;
		fontFamily: string | null;
		studentFont: StudentFontChoice;
		codeFont: string | null;
		titleFont: TitleFontChoice;
		asideFont: AsideFontChoice;
		uiFont: string | null;
		sketchFont: SketchFontChoice;
		proseFontSize: number;
		readingWidth: ReadingWidth;
		lineRhythm: LineRhythm;
		codeLigatures: boolean;
		proseLigatures: boolean;
		sessionNameSerif: boolean;
		reducedMotion: boolean;
		mdRendering: {
			headingWeight: number;
			boldWeight: number;
			boldColor: string | null;
			italicColor: string | null;
		};
	};
	graph: Required<GraphSettings>;
	curricula: {
		spacedRevisits: boolean;
		defaultView: CurriculaViewMode;
		colors: CurriculaColorOverrides;
	};
	compaction: Required<CompactionSettings>;
	embeddings: {
		enabled: boolean;
		provider: EmbeddingProviderId;
		model: string | undefined;
		baseUrl: string;
		scopes: {
			sky: boolean;
			curricula: boolean;
			materials: boolean;
		};
	};
}

export const FACTORY_SETTINGS: FactorySettings = {
	version: CURRENT_SETTINGS_VERSION,
	agent: {
		workerRequestConcurrency: 8,
		materials: {
			maxFolderFiles: MATERIALS_MAX_FOLDER_FILES_DEFAULT,
			maxFolderTextMb: MATERIALS_MAX_FOLDER_TEXT_MB_DEFAULT,
			autoVisionMaxPages: MATERIALS_AUTO_VISION_MAX_PAGES_DEFAULT,
		},
	},
	general: { autoUpdate: true, autoTitle: true, developerMode: false, showTeacherThinking: true },
	dictation: { language: "en" },
	appearance: {
		theme: "paper",
		background: null,
		colors: {},
		fontFamily: null,
		studentFont: null,
		codeFont: null,
		titleFont: "match-teacher",
		asideFont: "match-teacher",
		uiFont: null,
		sketchFont: null,
		proseFontSize: DEFAULT_PROSE_FONT_SIZE,
		readingWidth: "comfortable",
		lineRhythm: "balanced",
		codeLigatures: true,
		proseLigatures: true,
		sessionNameSerif: true,
		reducedMotion: false,
		mdRendering: {
			headingWeight: DEFAULT_HEADING_WEIGHT,
			boldWeight: DEFAULT_BOLD_WEIGHT,
			boldColor: null,
			italicColor: null,
		},
	},
	graph: { enabled: true, rendering: true, extractionChunkTokens: 4096 },
	curricula: { spacedRevisits: false, defaultView: "atlas", colors: {} },
	compaction: { thresholdTokens: 150_000, includeReasoning: false },
	embeddings: {
		enabled: false,
		provider: "auto",
		model: undefined,
		baseUrl: DEFAULT_OLLAMA_LOCAL_BASE_URL,
		scopes: { sky: true, curricula: true, materials: true },
	},
};
