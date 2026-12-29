/**
 * THEMES (theme wave, 2026-11-04): the color vocabulary the user picks,
 * imports and exports, and its translation into the shadcn tokens the
 * components already consume. Pure and browser-safe: the layout (first
 * paint), the provider, the Settings section and the themes API share it.
 *
 * A theme is 12 hex colors plus the variant it renders as (dark/light).
 * Built-in presets live here; custom ones are JSON files under
 * config.THEMES_DIR (the ThemeStore port). The settings record names the
 * active theme by id and carries per-color OVERRIDES that survive every
 * theme switch (owner ruling: losing user config is worse than an odd
 * combination).
 */

import type { AppearanceSettings } from "./settings.ts";

/** The variant on screen: the `dark`/`light` class on <html>. */
export type ThemeMode = "dark" | "light";
/** Kept for the mode-aware renderers (graph canvas, mermaid). */
export type RenderedMode = ThemeMode;

/** The 12 theme colors, in the order the Settings grid shows them. */
export const THEME_COLOR_KEYS = [
	"background",
	"accent",
	"surface",
	"bold",
	"border",
	"italic",
	"text",
	"code",
	"textMuted",
	"error",
	"success",
	"warning",
] as const;

/** One of the twelve theme colors. */
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];
/** A full palette: every key, each a #hex. */
export type ThemeColors = Record<ThemeColorKey, string>;

/** The keys whose override lives in `appearance.colors` — the other three
 *  keep their pre-theme homes (`background`, `mdRendering.boldColor` and
 *  `mdRendering.italicColor`). */
export const COLOR_OVERRIDE_KEYS = [
	"surface",
	"border",
	"text",
	"textMuted",
	"accent",
	"code",
	"error",
	"success",
	"warning",
] as const;

/** A key whose override lives in `appearance.colors`. */
export type ColorOverrideKey = (typeof COLOR_OVERRIDE_KEYS)[number];
/** `appearance.colors`: hex wins over the theme; null/absent = the theme's color. */
export type AppearanceColorOverrides = Partial<Record<ColorOverrideKey, string | null>>;

/** The file / JSON shape (import and export). */
export interface ThemeFile {
	name: string;
	mode: ThemeMode;
	colors: ThemeColors;
}

/** A theme in the catalog: a preset (`builtin`) or an imported file,
 *  addressed by its slug id. */
export interface Theme extends ThemeFile {
	id: string;
	builtin: boolean;
	/** Retired preset (the editor ports, revamp 2026-11-20): still resolves
	 *  so an existing selection keeps working, but the picker hides it. */
	legacy?: boolean;
}

/** The theme a record without `appearance.theme` renders. */
export const DEFAULT_THEME_ID = "default";

/** #rgb / #rrggbb (case-insensitive). Mirrors settings.isHexColor without
 *  importing it (settings.ts imports this module's types). */
function isHex(value: unknown): value is string {
	return typeof value === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}

/** Validate an imported theme: `{ ok: false, error }` names the first bad
 *  field so the import card can say what is wrong. Unknown keys drop. */
export function parseThemeFile(raw: unknown): { ok: true; theme: ThemeFile } | { ok: false, error: string } {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "theme must be a JSON object" };
	const r = raw as Record<string, unknown>;
	if (typeof r.name !== "string" || !r.name.trim()) return { ok: false, error: "name must be a non-empty string" };
	if (!themeIdFromName(r.name)) return { ok: false, error: "name must contain a letter or digit" };
	if (r.mode !== "dark" && r.mode !== "light") return { ok: false, error: 'mode must be "dark" or "light"' };
	if (!r.colors || typeof r.colors !== "object" || Array.isArray(r.colors)) {
		return { ok: false, error: "colors must be an object" };
	}
	const c = r.colors as Record<string, unknown>;
	const colors = {} as ThemeColors;
	for (const key of THEME_COLOR_KEYS) {
		if (!isHex(c[key])) return { ok: false, error: `colors.${key} must be a #hex color` };
		colors[key] = c[key];
	}
	return { ok: true, theme: { name: r.name.trim(), mode: r.mode, colors } };
}

/** The sanitizer form: the theme, or null when anything is off. */
export function sanitizeThemeFile(raw: unknown): ThemeFile | null {
	const parsed = parseThemeFile(raw);
	return parsed.ok ? parsed.theme : null;
}

/** "Rosé Pine Moon" → "rose-pine-moon". Empty when nothing survives. */
export function themeIdFromName(name: string): string {
	return name
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 64)
		.replace(/^-+|-+$/g, "");
}

/** Valid theme ids: the slug grammar themeIdFromName produces. */
export function isThemeId(value: unknown): value is string {
	return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 64;
}

function builtin(name: string, mode: ThemeMode, c: ThemeColors, legacy = false): Theme {
	return { id: themeIdFromName(name), name, mode, colors: c, builtin: true, ...(legacy ? { legacy: true } : {}) };
}

/** The two lights the picker offers. Everything else is legacy or custom. */
export function visibleThemes(all: readonly Theme[], activeId?: string | null): Theme[] {
	return all.filter((t) => !t.legacy || t.id === activeId);
}

/** The presets, in grid order. Default = the app's original dark palette
 *  (app/globals.css carries it as literals; tests pin the two equal).
 *  Catppuccin: base/surface0/surface1, mauve accent, lavender/pink/peach
 *  emphasis; Latte takes mantle/surface0 instead, because surface0 on a
 *  light page reads as a heavy gray slab, and Frappé's bold is flamingo
 *  (owner, 2026-11-04).
 *  Rosé Pine: base/surface/highlight-med, iris accent, iris/rose/gold
 *  emphasis. Gruvbox Dark: medium (bg0/bg0_s/bg2) with the bright
 *  accents; orange accent, blue/purple/aqua emphasis. Ivory: warm ivory
 *  page, terracotta accent, blue/green/clay emphasis. Pastel: a gray-cream
 *  page with soft green, purple and orange inks. NvChad Onedark: base46's
 *  onedark. */
export const BUILTIN_THEMES: readonly Theme[] = [
	// Chalk: the board at evening (revamp 2026-11-20). Keeps the "default"
	// id so every stored selection and fallback still lands here.
	// `accent` is the learner's ink SOURCE; themeVars derives --ink per light.
	{
		id: DEFAULT_THEME_ID,
		name: "Chalk",
		mode: "dark",
		builtin: true,
		colors: {
			background: "#1d211f", surface: "#242a26", border: "#6e7771", text: "#ece8df", textMuted: "#aba79e",
			accent: "#5b6cf0", bold: "#ece8df", italic: "#ece8df", code: "#e2d3a4",
			error: "#f08a7e", success: "#8fd3a4", warning: "#e7c273",
		},
	},
	builtin("Paper", "light", {
		background: "#f7f4ec", surface: "#fdfbf6", border: "#948a77", text: "#26231e", textMuted: "#5e584e",
		accent: "#5b6cf0", bold: "#26231e", italic: "#26231e", code: "#7a4e12",
		error: "#b3372b", success: "#2a6f45", warning: "#8f5d0f",
	}),
	builtin("Catppuccin Latte", "light", {
		background: "#eff1f5", surface: "#e6e9ef", border: "#ccd0da", text: "#4c4f69", textMuted: "#6c6f85",
		accent: "#8839ef", bold: "#7287fd", italic: "#ea76cb", code: "#fe640b",
		error: "#d20f39", success: "#40a02b", warning: "#df8e1d",
	}, true),
	builtin("Catppuccin Frappé", "dark", {
		background: "#303446", surface: "#414559", border: "#51576d", text: "#c6d0f5", textMuted: "#a5adce",
		accent: "#ca9ee6", bold: "#eebebe", italic: "#f4b8e4", code: "#ef9f76",
		error: "#e78284", success: "#a6d189", warning: "#e5c890",
	}, true),
	builtin("Catppuccin Macchiato", "dark", {
		background: "#24273a", surface: "#363a4f", border: "#494d64", text: "#cad3f5", textMuted: "#a5adcb",
		accent: "#c6a0f6", bold: "#b7bdf8", italic: "#f5bde6", code: "#f5a97f",
		error: "#ed8796", success: "#a6da95", warning: "#eed49f",
	}, true),
	builtin("Catppuccin Mocha", "dark", {
		background: "#1e1e2e", surface: "#313244", border: "#45475a", text: "#cdd6f4", textMuted: "#a6adc8",
		accent: "#cba6f7", bold: "#b4befe", italic: "#f5c2e7", code: "#fab387",
		error: "#f38ba8", success: "#a6e3a1", warning: "#f9e2af",
	}, true),
	builtin("Rosé Pine", "dark", {
		background: "#191724", surface: "#1f1d2e", border: "#403d52", text: "#e0def4", textMuted: "#908caa",
		accent: "#c4a7e7", bold: "#c4a7e7", italic: "#ebbcba", code: "#f6c177",
		error: "#eb6f92", success: "#9ccfd8", warning: "#f6c177",
	}, true),
	builtin("Rosé Pine Dawn", "light", {
		background: "#faf4ed", surface: "#fffaf3", border: "#dfdad9", text: "#575279", textMuted: "#797593",
		accent: "#907aa9", bold: "#907aa9", italic: "#d7827e", code: "#ea9d34",
		error: "#b4637a", success: "#56949f", warning: "#ea9d34",
	}, true),
	builtin("Gruvbox Dark", "dark", {
		background: "#282828", surface: "#32302f", border: "#504945", text: "#ebdbb2", textMuted: "#a89984",
		accent: "#fe8019", bold: "#83a598", italic: "#d3869b", code: "#8ec07c",
		error: "#fb4934", success: "#b8bb26", warning: "#fabd2f",
	}, true),
	builtin("Ivory", "light", {
		background: "#faf9f5", surface: "#f0eee6", border: "#e0ddd2", text: "#3d3d3a", textMuted: "#83827d",
		accent: "#d97757", bold: "#3266c9", italic: "#3f8f6b", code: "#c4613f",
		error: "#c43d3d", success: "#3f8f6b", warning: "#b8822a",
	}, true),
	builtin("Pastel", "light", {
		background: "#f2f0e8", surface: "#e8e6dc", border: "#d6d3c6", text: "#4a4842", textMuted: "#8f8b80",
		accent: "#4f8a46", bold: "#4f8a46", italic: "#8a5cb5", code: "#b8623b",
		error: "#c0533f", success: "#4f8a46", warning: "#b8862c",
	}, true),
	builtin("NvChad Onedark", "dark", {
		background: "#1e222a", surface: "#282c34", border: "#42464e", text: "#abb2bf", textMuted: "#565c64",
		accent: "#61afef", bold: "#c882e7", italic: "#a3b8ef", code: "#e7c787",
		error: "#e06c75", success: "#98c379", warning: "#e7c787",
	}, true),
];

/** The app's original dark palette, and the fallback for a missing id. */
export const DEFAULT_THEME: Theme = BUILTIN_THEMES[0]!;

/** Preset ids are reserved: imports never take them, DELETE refuses them. */
export function isBuiltinThemeId(id: string): boolean {
	return BUILTIN_THEMES.some((t) => t.id === id);
}

/** The active theme: the record's id among builtins and customs, or
 *  Default when the id is absent or its file is gone. */
export function resolveTheme(id: string | null | undefined, customs: readonly Theme[] = []): Theme {
	if (!id) return DEFAULT_THEME;
	return BUILTIN_THEMES.find((t) => t.id === id) ?? customs.find((t) => t.id === id) ?? DEFAULT_THEME;
}

/** The single place the two override homes merge onto the theme: the
 *  legacy keys (`background`, `mdRendering.boldColor/italicColor`) and
 *  `colors`. A null/absent override = the theme's color. */
export function effectiveColors(theme: ThemeFile, appearance: AppearanceSettings | undefined): ThemeColors {
	const out: ThemeColors = { ...theme.colors };
	if (!appearance) return out;
	if (isHex(appearance.background)) out.background = appearance.background;
	if (isHex(appearance.mdRendering?.boldColor)) out.bold = appearance.mdRendering.boldColor;
	if (isHex(appearance.mdRendering?.italicColor)) out.italic = appearance.mdRendering.italicColor;
	for (const key of COLOR_OVERRIDE_KEYS) {
		const v = appearance.colors?.[key];
		if (isHex(v)) out[key] = v;
	}
	return out;
}

/** Shift every channel by `add`, clamped to 0–255 (always #rrggbb out). */
export function shiftHex(hex: string, add: number): string {
	const n = hex.length === 4
		? hex.slice(1).split("").map((c) => parseInt(c + c, 16))
		: [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
	return `#${n.map((c) => Math.min(255, Math.max(0, c + add)).toString(16).padStart(2, "0")).join("")}`;
}

/** The hover surface sits one step off `surface`: lighter on dark,
 *  darker on light (#1c1c1c → #2a2a2a, the original hand-picked hover). */
const HOVER_STEP = 14;

// ─── Colour math for the classroom roles (revamp 2026-11-20) ───────────────
// OKLab/OKLCH conversions (Björn Ottosson), sRGB in/out as #rrggbb.

type Rgb = [number, number, number];
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function hexToRgb(hex: string): Rgb {
	const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
	return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
}

function rgbToHex([r, g, b]: Rgb): string {
	return `#${[r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** #hex → [L, C, h°]. */
export function hexToOklch(hex: string): [number, number, number] {
	const [r, g, b] = hexToRgb(hex).map(toLin) as Rgb;
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	const h = (Math.atan2(B, A) * 180) / Math.PI;
	return [L, Math.hypot(A, B), h < 0 ? h + 360 : h];
}

function oklchToHexRaw(L: number, C: number, h: number): { hex: string; inGamut: boolean } {
	const A = C * Math.cos((h * Math.PI) / 180), B = C * Math.sin((h * Math.PI) / 180);
	const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
	const lin: Rgb = [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
	const inGamut = lin.every((v) => v >= -0.0005 && v <= 1.0005);
	return { hex: rgbToHex(lin.map(toSrgb) as Rgb), inGamut };
}

/** OKLCH → #hex, reducing chroma until the colour fits sRGB. */
export function oklchToHex(L: number, C: number, h: number): string {
	let c = C;
	for (let i = 0; i < 40; i++) {
		const out = oklchToHexRaw(L, c, h);
		if (out.inGamut) return out.hex;
		c *= 0.92;
	}
	return oklchToHexRaw(L, 0, h).hex;
}

/** Mix two #hex colours in sRGB: t=0 → a, t=1 → b. */
export function mixHex(a: string, b: string, t: number): string {
	const x = hexToRgb(a), y = hexToRgb(b);
	return rgbToHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}

const hueDistance = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** The learner's ink for one light. The theme's `accent` is only its
 *  SOURCE: the lightness is set per light so ink always reads on the board
 *  (OKLCH L 0.80 on dark, 0.47 on light), chroma is kept in a calm band, and
 *  a hue within 40° of the teacher's marks (tick / miss / caution) is nudged
 *  away so the learner's own ink can never impersonate a mark. */
export function deriveInk(source: string, mode: ThemeMode, marks: readonly string[]): string {
	const [, C, h0] = hexToOklch(source);
	const markHues = marks.map((m) => hexToOklch(m)[2]);
	const safe = (x: number) => markHues.every((mh) => hueDistance(x, mh) >= 40);
	let h = h0;
	for (let offset = 0; offset <= 180; offset += 5) {
		const up = (h0 + offset) % 360, down = (h0 - offset + 360) % 360;
		if (safe(up)) { h = up; break; }
		if (safe(down)) { h = down; break; }
	}
	const chroma = Math.min(mode === "dark" ? 0.13 : 0.16, Math.max(mode === "dark" ? 0.06 : 0.09, C));
	return oklchToHex(mode === "dark" ? 0.8 : 0.47, chroma, h);
}

/** #rrggbb + alpha → rgba(). */
function withAlpha(hex: string, alpha: number): string {
	const [r, g, b] = hexToRgb(hex).map((v) => Math.round(v * 255));
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The classroom roles (EXPERIENCE-PLAN P2/P7, Roles board). Derived from
 *  the same 12 keys, so theme files and imports keep their format. */
export function roleVars(c: ThemeColors, mode: ThemeMode): Record<string, string> {
	const ink = deriveInk(c.accent, mode, [c.success, c.error, c.warning]);
	return {
		"--board": c.background,
		"--board-raised": c.surface,
		"--board-deep": shiftHex(c.background, mode === "dark" ? -8 : -9),
		"--chalk": c.text,
		"--chalk-soft": mixHex(c.text, c.background, 0.12),
		"--dust": c.textMuted,
		"--dust-faint": mixHex(c.textMuted, c.background, 0.1),
		"--line": mixHex(c.border, c.background, 0.72),
		"--line-strong": c.border,
		"--ink": ink,
		"--ink-wash": withAlpha(ink, 0.18),
		"--on-ink": c.background,
		"--tick": c.success,
		"--miss": c.error,
		"--caution": c.warning,
	};
}

/** THE adapter: 12 theme colors → the CSS variables set on <html>.
 *  `--accent` stays the shadcn HOVER surface (derived from `surface`, so
 *  hovers never turn the highlight color). Focus rings and `--lh-accent`
 *  now carry the learner's derived ink (P2); the role variables ride along. */
export function themeVars(c: ThemeColors, mode: ThemeMode): Record<string, string> {
	const roles = roleVars(c, mode);
	return {
		...roles,
		"--background": c.background,
		"--foreground": c.text,
		"--card": c.surface,
		"--card-foreground": c.text,
		"--popover": c.surface,
		"--popover-foreground": c.text,
		"--primary": c.text,
		"--primary-foreground": c.background,
		"--secondary": c.surface,
		"--secondary-foreground": c.text,
		"--muted": c.surface,
		"--muted-foreground": c.textMuted,
		"--accent": shiftHex(c.surface, mode === "dark" ? HOVER_STEP : -HOVER_STEP),
		"--accent-foreground": c.text,
		"--destructive": c.error,
		"--border": roles["--line"]!,
		"--input": c.border,
		"--ring": roles["--ink"]!,
		"--lh-accent": roles["--ink"]!,
		"--lh-line-strong": c.text,
		"--lh-ink-strong": c.bold,
		"--lh-ink-italic": c.italic,
		"--lh-ink-code": c.code,
		"--lh-error": c.error,
		"--lh-success": c.success,
		"--lh-warning": c.warning,
	};
}

/** Export: the active theme with every override applied — importing the
 *  file back reproduces exactly what is on screen. */
export function exportThemeFile(theme: ThemeFile, appearance: AppearanceSettings | undefined): ThemeFile {
	return { name: theme.name, mode: theme.mode, colors: effectiveColors(theme, appearance) };
}
