/**
 * CENTRALIZED STREAMING ARTIFACT SLOT CONTRACT (Zero-CLS Layout Reservation).
 *
 * Single pure source of truth (browser-safe, zero Node/DOM deps) governing:
 *   1. Which core tools and built-in Markdown fences reserve a `<ChalkWaveSlot>`
 *      in the transcript (and which explicitly do NOT).
 *   2. Fluid, viewport- and font-relative sizing tokens (`clamp(rem, dvh, rem)`
 *      and unitless `aspect-ratio` — zero brittle desktop-only pixel locks).
 *   3. Coarse semantic dimension negotiation (`VisualAspect` for figures,
 *      `DemoSize` for interactive demos) plus pure geometry resolution from
 *      tool inputs, stored image dimensions, or persisted measured heights.
 *
 * Plugins opt into this exact contract via declarative `slot` metadata in
 * `src/core/plugins.ts` rather than inventing bespoke placeholder chrome.
 */

export const ARTIFACT_SLOT_PRESETS = ["visual", "demo", "image", "diagram", "score"] as const;
export type ArtifactSlotPreset = (typeof ARTIFACT_SLOT_PRESETS)[number];

export function isArtifactSlotPreset(value: unknown): value is ArtifactSlotPreset {
	return typeof value === "string" && (ARTIFACT_SLOT_PRESETS as readonly string[]).includes(value);
}

// ─── Unified Exhibit Stage Height Bands & Sizing Modes (Initiative 20) ──────

export const EXHIBIT_STAGE_BANDS = ["compact", "standard", "tall"] as const;
export type ExhibitStageBand = (typeof EXHIBIT_STAGE_BANDS)[number];

export function isExhibitStageBand(value: unknown): value is ExhibitStageBand {
	return typeof value === "string" && (EXHIBIT_STAGE_BANDS as readonly string[]).includes(value);
}

export const EXHIBIT_SIZING_MODES = ["fixed-band", "min-band"] as const;
export type ExhibitSizingMode = (typeof EXHIBIT_SIZING_MODES)[number];

export function isExhibitSizingMode(value: unknown): value is ExhibitSizingMode {
	return typeof value === "string" && (EXHIBIT_SIZING_MODES as readonly string[]).includes(value);
}

export const EXHIBIT_PRESENTATIONS = ["stage", "inline"] as const;
export type ExhibitPresentation = (typeof EXHIBIT_PRESENTATIONS)[number];

export function isExhibitPresentation(value: unknown): value is ExhibitPresentation {
	return typeof value === "string" && (EXHIBIT_PRESENTATIONS as readonly string[]).includes(value);
}

/**
 * Viewport- and column-bounded fluid height bands for `<ExhibitStage />`.
 * - `compact`: wide panoramas, compact demos, scores, default streaming diagrams.
 * - `standard`: default figures (`landscape`/`square`), standard photos, unknown PDF crops, default demos.
 *   `82vw` caps mobile portrait letterboxing (`320px` on `390px` phones) while staying inactive on desktop.
 * - `tall`: portrait figures, vertical photos, multi-panel demos.
 */
export const EXHIBIT_STAGE_BAND_TOKENS: Readonly<Record<ExhibitStageBand, string>> = {
	compact: "var(--lh-stage-compact-h, min(50dvh, clamp(10.5rem, 28dvh, 17rem)))",
	standard: "var(--lh-stage-standard-h, min(58dvh, 82vw, clamp(14rem, 43dvh, 28.5rem)))",
	tall: "var(--lh-stage-tall-h, min(64dvh, clamp(18rem, 54dvh, 35rem)))",
};

export interface ArtifactSlotPresetSpec {
	/** Fluid CSS min-height token (`clamp(rem, dvh, rem)`) used when no explicit aspect ratio drives height. */
	readonly minHeight: string;
	/** Default unitless width / height ratio when the artifact has a natural frame shape. */
	readonly defaultAspectRatio?: number;
	/** Viewport-relative max-height cap (`var(--lh-slot-max-h, 60dvh)`). */
	readonly maxHeight?: string;
	/** Default calm classroom-voice whisper label while pending. */
	readonly defaultLabel: string;
	/** Whether the settled presentation renders a caption/controls row below the visual frame. */
	readonly reservesCaption?: boolean;
}

export const ARTIFACT_SLOT_PRESET_SPECS: Readonly<Record<ArtifactSlotPreset, ArtifactSlotPresetSpec>> = {
	visual: {
		minHeight: "var(--lh-slot-visual-h, clamp(12rem, 34dvh, 22rem))",
		defaultAspectRatio: 16 / 10,
		maxHeight: "var(--lh-slot-max-h, 60dvh)",
		defaultLabel: "Sketching a figure…",
		reservesCaption: true,
	},
	demo: {
		minHeight: "var(--lh-slot-demo-h, clamp(16rem, 46dvh, 27.5rem))",
		defaultLabel: "Preparing demo…",
		reservesCaption: false,
	},
	image: {
		minHeight: "var(--lh-slot-image-h, clamp(10rem, 28dvh, 16rem))",
		defaultAspectRatio: 16 / 10,
		maxHeight: "var(--lh-slot-max-h, 60dvh)",
		defaultLabel: "Loading image…",
		reservesCaption: true,
	},
	diagram: {
		minHeight: "var(--lh-slot-diagram-h, clamp(10rem, 26dvh, 15rem))",
		defaultLabel: "Drawing diagram…",
		reservesCaption: false,
	},
	score: {
		minHeight: "var(--lh-slot-score-h, clamp(7.5rem, 18dvh, 11rem))",
		defaultLabel: "Notating score…",
		reservesCaption: false,
	},
};

// ─── Coarse Semantic Dimension Declarations ─────────────────────────────────

export const VISUAL_ASPECTS = ["landscape", "square", "wide", "portrait"] as const;
export type VisualAspect = (typeof VISUAL_ASPECTS)[number];

export function isVisualAspect(value: unknown): value is VisualAspect {
	return typeof value === "string" && (VISUAL_ASPECTS as readonly string[]).includes(value);
}

export interface VisualAspectSpec {
	/** Unitless width / height ratio (fluid across desktop and mobile). */
	readonly ratio: number;
	/** CSS `aspect-ratio` expression. */
	readonly cssRatio: string;
	/** Unitless SVG `viewBox` coordinate proportion guidance for visualMaker. */
	readonly viewBox: { readonly width: number; readonly height: number };
	/** Concise pedagogical description for tool schemas and prompts. */
	readonly guidance: string;
}

export const VISUAL_ASPECT_SPECS: Readonly<Record<VisualAspect, VisualAspectSpec>> = {
	landscape: {
		ratio: 16 / 10,
		cssRatio: "16 / 10",
		viewBox: { width: 800, height: 500 },
		guidance: "Default 16:10 frame for function plots, coordinate planes, circuits, and general spatial diagrams.",
	},
	square: {
		ratio: 1,
		cssRatio: "1 / 1",
		viewBox: { width: 640, height: 640 },
		guidance: "1:1 frame for chessboards, unit circles, matrices, and symmetric grids.",
	},
	wide: {
		ratio: 5 / 2,
		cssRatio: "5 / 2",
		viewBox: { width: 850, height: 340 },
		guidance: "5:2 panoramic frame for number lines, timelines, waves, and horizontal flows.",
	},
	portrait: {
		ratio: 4 / 5,
		cssRatio: "4 / 5",
		viewBox: { width: 560, height: 700 },
		guidance: "4:5 vertical frame for tall trees, stacks, or vertical physical apparatus.",
	},
};

export const DEMO_SIZES = ["compact", "standard", "tall"] as const;
export type DemoSize = (typeof DEMO_SIZES)[number];

export function isDemoSize(value: unknown): value is DemoSize {
	return typeof value === "string" && (DEMO_SIZES as readonly string[]).includes(value);
}

export interface DemoSizeSpec {
	/** Fluid CSS min-height token (`clamp(rem, dvh, rem)`). */
	readonly minHeight: string;
	/** Approximate vertical height target in `rem` for demoBuilder layout guidance. */
	readonly targetRem: number;
	/** Concise description for tool schemas and prompts. */
	readonly guidance: string;
}

export const DEMO_SIZE_SPECS: Readonly<Record<DemoSize, DemoSizeSpec>> = {
	compact: {
		minHeight: "var(--lh-slot-demo-compact-h, clamp(12rem, 32dvh, 18.75rem))",
		targetRem: 19,
		guidance: "Compact single-track slider or compact interactive control strip (~18–20rem tall).",
	},
	standard: {
		minHeight: "var(--lh-slot-demo-standard-h, clamp(16rem, 46dvh, 27.5rem))",
		targetRem: 27,
		guidance: "Default interactive canvas or plot with controls (~26–28rem tall).",
	},
	tall: {
		minHeight: "var(--lh-slot-demo-tall-h, clamp(20rem, 60dvh, 36.25rem))",
		targetRem: 36,
		guidance: "Multi-panel simulation or side-by-side interactive instruments (~34–38rem tall).",
	},
};

// ─── Explicit Central Core Slot Opt-In Registry ─────────────────────────────

export type ArtifactSlotMode =
	/** Async dispatch reserves a live slot at the tool call and crossfades the delivered result in place. */
	| "in-place-slot"
	/** Synchronous tool result hydrates async media (blob/snapshot) inside a reserved slot. */
	| "hydrate-slot"
	/** Inline Markdown fence reserves a slot while streaming or compiling. */
	| "stream-slot"
	/** Explicitly non-visual — never reserves a ChalkWaveSlot. */
	| "none";

export interface CoreSlotPolicy {
	readonly mode: ArtifactSlotMode;
	readonly preset?: ArtifactSlotPreset;
	/** Coarse fluid height band override for `<ExhibitStage />`. */
	readonly band?: ExhibitStageBand;
	/** Stage sizing mode: `fixed-band` locks exact height; `min-band` allows vertical expansion. */
	readonly sizing?: ExhibitSizingMode;
	/** Host shell presentation: full-reading-width `stage` (default) or compact `inline`. */
	readonly presentation?: ExhibitPresentation;
	/** Optional pending label override. */
	readonly label?: string;
	/** Honest calm copy when computation finished but delivery waits behind an unanswered check (Socratic safety). */
	readonly heldLabel?: string;
}

/**
 * Exhaustive opt-in table for all built-in core tools.
 * Every visual/artifact tool opts in explicitly; non-visual tools are explicitly
 * marked `"none"` so slot ownership is never guessed by scattered conditionals.
 */
export const CORE_TOOL_SLOTS: Readonly<Record<string, CoreSlotPolicy>> = {
	// Visual & interactive artifacts (opt-in)
	visual: {
		mode: "in-place-slot",
		preset: "visual",
		sizing: "fixed-band",
		presentation: "stage",
		label: "Sketching a figure…",
		heldLabel: "Figure ready — we'll look at it right after this check.",
	},
	demo: {
		mode: "in-place-slot",
		preset: "demo",
		sizing: "min-band",
		presentation: "stage",
		label: "Preparing demo…",
		heldLabel: "Demo ready — we'll open it right after this check.",
	},
	show_image: {
		mode: "hydrate-slot",
		preset: "image",
		sizing: "fixed-band",
		presentation: "stage",
		label: "Loading image…",
	},
	// Non-visual background jobs (explicitly excluded)
	research: { mode: "none" },
	pdf: { mode: "none" },
	// Pedagogical questions, phase markers, and lookups (explicitly excluded)
	quiz: { mode: "none" },
	probe: { mode: "none" },
	ask_user_question: { mode: "none" },
	explain: { mode: "none" },
	recall: { mode: "none" },
	problem: { mode: "none" },
	conclude: { mode: "none" },
	probe_done: { mode: "none" },
	plan_init: { mode: "none" },
	send_to_user: { mode: "none" },
	read: { mode: "none" },
	ls: { mode: "none" },
	find: { mode: "none" },
	grep: { mode: "none" },
	list_sessions: { mode: "none" },
	list_propositions: { mode: "none" },
	find_propositions: { mode: "none" },
	find_candidates: { mode: "none" },
	list_chains: { mode: "none" },
};

/** Built-in Markdown fence languages that opt into streaming slot reservation. */
export const CORE_FENCE_SLOTS: Readonly<Record<string, CoreSlotPolicy>> = {
	mermaid: {
		mode: "stream-slot",
		preset: "diagram",
		band: "compact",
		sizing: "min-band",
		presentation: "stage",
		label: "Drawing diagram…",
	},
};

const NONE_POLICY: CoreSlotPolicy = { mode: "none" };

function stripToolPrefix(rawToolName: string): string {
	return rawToolName.trim().replace(/^tool-/, "").toLowerCase();
}

export function getCoreToolSlotPolicy(rawToolName: string): CoreSlotPolicy {
	const name = stripToolPrefix(rawToolName);
	return Object.hasOwn(CORE_TOOL_SLOTS, name) ? CORE_TOOL_SLOTS[name]! : NONE_POLICY;
}

export function isCoreInPlaceSlotTool(rawToolName: string): boolean {
	return getCoreToolSlotPolicy(rawToolName).mode === "in-place-slot";
}

export function getCoreFenceSlotPolicy(language: string): CoreSlotPolicy {
	const key = language.trim().toLowerCase();
	return Object.hasOwn(CORE_FENCE_SLOTS, key) ? CORE_FENCE_SLOTS[key]! : NONE_POLICY;
}

// ─── Pure Fluid Geometry Resolver ───────────────────────────────────────────

const ROOT_PX_PER_REM = 16;
const MIN_MEASURED_HEIGHT_PX = 80;
const MAX_MEASURED_HEIGHT_PX = 2400;

export function pxToRem(px: number): string {
	const rounded = Math.round((px / ROOT_PX_PER_REM) * 1000) / 1000;
	return `${rounded}rem`;
}

export interface ArtifactSlotGeometryInput {
	preset?: ArtifactSlotPreset;
	/** Coarse semantic aspect ratio (for `visual`). */
	aspect?: VisualAspect;
	/** Coarse semantic vertical band (for `demo`). */
	size?: DemoSize;
	/** Known natural dimensions (e.g. learner upload, annotated image, SVG viewBox). */
	naturalWidth?: number;
	naturalHeight?: number;
	/** Explicit unitless aspect ratio override (`width / height`). */
	aspectRatio?: number;
	/** Persisted/cached rendered height in CSS px (converted to relative `rem`). */
	measuredHeightPx?: number;
	/** Explicit CSS min-height override (fluid token or `rem`/`dvh` string). */
	minHeight?: string;
	/** Explicit CSS max-height override (fluid token or `dvh` string). */
	maxHeight?: string;
	/** Explicit caption reservation override. */
	captionReserve?: boolean;
}

export interface ResolvedArtifactSlotGeometry {
	/** CSS `aspect-ratio` string when aspect-driven sizing applies (fluid across desktop & mobile). */
	readonly aspectRatio?: string;
	/** Fluid CSS `min-height` used when height-driven sizing applies (omitted when aspect-driven so narrow screens never over-inflate). */
	readonly minHeight?: string;
	/** Fluid CSS `max-width` bounding square/portrait/small frames inside viewport height without overflow on mobile. */
	readonly maxWidth?: string;
	/** Fluid CSS `max-height` cap. */
	readonly maxHeight?: string;
	/** Whether to reserve `--lh-slot-caption-h` below the visual frame while unloaded. */
	readonly captionReserve: boolean;
}

function formatRatio(ratio: number): string {
	return String(Math.round(ratio * 10000) / 10000);
}

function positiveFinite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export interface ExhibitStageBandInput {
	/** Explicit caller band override (wins over all hints). */
	band?: ExhibitStageBand;
	/** Default fallback band (e.g. plugin manifest default) — yields to per-instance `size`, `aspect`, and natural dimensions. */
	defaultBand?: ExhibitStageBand;
	preset?: ArtifactSlotPreset;
	aspect?: VisualAspect;
	size?: DemoSize;
	naturalWidth?: number;
	naturalHeight?: number;
	aspectRatio?: number;
}

/**
 * Pure coarse stage-band resolver for `<ExhibitStage />` (Initiative 20).
 *
 * Precedence:
 *   0. Explicit `band` (`compact | standard | tall`).
 *   1. Explicit `DemoSize` (`compact | standard | tall`).
 *   2. Explicit `VisualAspect` (`wide → compact`, `portrait → tall`, `landscape | square → standard`).
 *   3. Exact `aspectRatio` or `naturalWidth / naturalHeight` (`>= 2.1 → compact`, `<= 0.85 → tall`, else `standard`).
 *   4. Manifest/caller `defaultBand` (`compact | standard | tall`).
 *   5. Preset default (`score | diagram → compact`, else `standard`).
 */
export function resolveExhibitStageBand(input: ExhibitStageBandInput): ExhibitStageBand {
	if (input.band && isExhibitStageBand(input.band)) return input.band;
	if (input.size && isDemoSize(input.size)) return input.size;
	if (input.aspect && isVisualAspect(input.aspect)) {
		if (input.aspect === "wide") return "compact";
		if (input.aspect === "portrait") return "tall";
		return "standard";
	}
	const ratio =
		positiveFinite(input.aspectRatio)
			? input.aspectRatio
			: positiveFinite(input.naturalWidth) && positiveFinite(input.naturalHeight)
				? input.naturalWidth / input.naturalHeight
				: undefined;
	if (ratio !== undefined) {
		if (ratio >= 2.1) return "compact";
		if (ratio <= 0.85) return "tall";
		return "standard";
	}
	if (input.defaultBand && isExhibitStageBand(input.defaultBand)) return input.defaultBand;
	if (input.preset === "score" || input.preset === "diagram") return "compact";
	return "standard";
}

/**
 * Resolve fluid, mobile-safe CSS geometry for a pending `<ChalkWaveSlot>`.
 *
 * Precedence:
 *   1. Exact natural `width × height` (stored images, annotated photos, SVG viewBox)
 *      → fluid `aspect-ratio` + `max-width: min(100%, <rem>, calc(<maxH> * <ratio>))`.
 *   2. Explicit `aspectRatio` or semantic `aspect` (`landscape | square | wide | portrait`)
 *      → fluid `aspect-ratio` + `max-width: min(100%, calc(<maxH> * <ratio>))`.
 *   3. Persisted/cached `measuredHeightPx` (headless-verified demos, LRU-cached diagrams)
 *      → relative `rem` `min-height`.
 *   4. Semantic `size` (`compact | standard | tall` for demos) → fluid `clamp(rem, dvh, rem)`.
 *   5. Preset default (`ARTIFACT_SLOT_PRESET_SPECS[preset]`).
 */
export function resolveArtifactSlotGeometry(input: ArtifactSlotGeometryInput): ResolvedArtifactSlotGeometry {
	const spec = input.preset ? ARTIFACT_SLOT_PRESET_SPECS[input.preset] : undefined;
	const maxHeight = input.maxHeight ?? spec?.maxHeight;
	const captionReserve = input.captionReserve ?? spec?.reservesCaption ?? false;

	// 1. Exact natural dimensions (dimensionless aspect ratio + responsive max-width cap in rem & dvh)
	if (positiveFinite(input.naturalWidth) && positiveFinite(input.naturalHeight)) {
		const ratio = input.naturalWidth / input.naturalHeight;
		const ratioStr = formatRatio(ratio);
		const widthRem = pxToRem(input.naturalWidth);
		const maxWidth = maxHeight
			? `min(100%, ${widthRem}, calc(${maxHeight} * ${ratioStr}))`
			: `min(100%, ${widthRem})`;
		return {
			aspectRatio: ratioStr,
			maxWidth,
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	// 2. Explicit aspectRatio or semantic VisualAspect
	const semanticSpec =
		!positiveFinite(input.aspectRatio) && input.aspect && isVisualAspect(input.aspect)
			? VISUAL_ASPECT_SPECS[input.aspect]
			: undefined;
	const explicitRatio = positiveFinite(input.aspectRatio)
		? input.aspectRatio
		: semanticSpec?.ratio;

	if (explicitRatio !== undefined) {
		const ratioStr = semanticSpec ? semanticSpec.cssRatio : formatRatio(explicitRatio);
		const widthRem = semanticSpec ? pxToRem(semanticSpec.viewBox.width) : undefined;
		const maxWidth = maxHeight
			? widthRem
				? `min(100%, ${widthRem}, calc(${maxHeight} * ${formatRatio(explicitRatio)}))`
				: `min(100%, calc(${maxHeight} * ${formatRatio(explicitRatio)}))`
			: widthRem
				? `min(100%, ${widthRem})`
				: undefined;
		return {
			aspectRatio: ratioStr,
			...(maxWidth ? { maxWidth } : {}),
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	// 3. Measured/cached height (converted to relative rem)
	if (positiveFinite(input.measuredHeightPx)) {
		const clamped = Math.min(Math.max(Math.round(input.measuredHeightPx), MIN_MEASURED_HEIGHT_PX), MAX_MEASURED_HEIGHT_PX);
		return {
			minHeight: pxToRem(clamped),
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	// 4. Semantic demo size band (fluid clamp token)
	if (input.size && isDemoSize(input.size)) {
		return {
			minHeight: DEMO_SIZE_SPECS[input.size].minHeight,
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	// 5. Explicit minHeight override
	if (input.minHeight) {
		return {
			minHeight: input.minHeight,
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	// 6. Preset default: visual defaults to landscape viewBox width + 16:10 ratio so
	// omitted-aspect calls still match visualMaker's 800x500 target 1:1.
	if (input.preset === "visual") {
		const def = VISUAL_ASPECT_SPECS.landscape;
		const widthRem = pxToRem(def.viewBox.width);
		const maxWidth = maxHeight
			? `min(100%, ${widthRem}, calc(${maxHeight} * ${formatRatio(def.ratio)}))`
			: `min(100%, ${widthRem})`;
		return {
			aspectRatio: def.cssRatio,
			maxWidth,
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	if (spec?.defaultAspectRatio !== undefined) {
		const ratioStr = formatRatio(spec.defaultAspectRatio);
		const maxWidth = maxHeight ? `min(100%, calc(${maxHeight} * ${ratioStr}))` : undefined;
		return {
			aspectRatio: ratioStr,
			...(maxWidth ? { maxWidth } : {}),
			...(maxHeight ? { maxHeight } : {}),
			captionReserve,
		};
	}

	return {
		minHeight: spec?.minHeight ?? "var(--lh-slot-diagram-h, clamp(10rem, 26dvh, 15rem))",
		...(maxHeight ? { maxHeight } : {}),
		captionReserve,
	};
}

/**
 * Parse optional coarse shape hints from a Markdown code-fence metastring
 * (e.g., ```tikz square, ```tikz aspect=wide, ```mermaid portrait). Pure.
 */
export function parseFenceSlotMeta(meta: string | undefined): { aspect?: VisualAspect } {
	if (typeof meta !== "string" || !meta.trim()) return {};
	const explicit = /\baspect\s*=\s*["']?([a-z]+)["']?/i.exec(meta);
	if (explicit) {
		const candidate = explicit[1]!.toLowerCase();
		if (isVisualAspect(candidate)) return { aspect: candidate };
	}
	for (const token of meta.trim().split(/\s+/)) {
		const clean = token.toLowerCase();
		if (isVisualAspect(clean)) return { aspect: clean };
	}
	return {};
}

/**
 * Pure helper to extract `aspect`, `size`, and optional natural source dimensions
 * from a tool call's persisted/live input object.
 */
export function readToolSlotHints(input: unknown): {
	aspect?: VisualAspect;
	size?: DemoSize;
	naturalWidth?: number;
	naturalHeight?: number;
} {
	if (!input || typeof input !== "object" || Array.isArray(input)) return {};
	const rec = input as Record<string, unknown>;
	return {
		...(isVisualAspect(rec.aspect) ? { aspect: rec.aspect } : {}),
		...(isDemoSize(rec.size) ? { size: rec.size } : {}),
		...(positiveFinite(rec.sourceWidth) ? { naturalWidth: rec.sourceWidth } : {}),
		...(positiveFinite(rec.sourceHeight) ? { naturalHeight: rec.sourceHeight } : {}),
	};
}
