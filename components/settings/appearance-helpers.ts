import {
	DEFAULT_TEACHER_FONT_LABEL,
	type AppearanceSettings,
	type ThemeColorKey,
} from "@/src/core";

/** The factory reading family — the DEFAULT row's identity (unset = this). */
export const DEFAULT_READING_FONT = DEFAULT_TEACHER_FONT_LABEL;

/** Curated reading roster (factory Teacher family omitted because DEFAULT represents it). */
export const CURATED_FALLBACK_FONTS: readonly string[] = [
	"CMU Serif",
	"Fira Code",
	"Georgia",
	"Google Sans",
	"Google Sans Flex",
	"IBM Plex Sans",
	"Iosevka",
	"JetBrains Mono",
];

/** Compose the Teacher reading-font pick: null (or blank) = factory default; else trimmed family. */
export function composeFontFamily(
	appearance: AppearanceSettings | undefined,
	family: string | null,
): AppearanceSettings {
	const value = family?.trim() ?? "";
	return { ...appearance, fontFamily: value === "" ? null : value };
}

/** Reset all typography overrides back to factory defaults while keeping theme/color overrides untouched. */
export function resetTypographySettings(
	appearance: AppearanceSettings | undefined,
): AppearanceSettings {
	if (!appearance) return {};
	const {
		fontFamily: _fontFamily,
		studentFont: _studentFont,
		codeFont: _codeFont,
		titleFont: _titleFont,
		asideFont: _asideFont,
		uiFont: _uiFont,
		sketchFont: _sketchFont,
		proseFontSize: _proseFontSize,
		readingWidth: _readingWidth,
		lineRhythm: _lineRhythm,
		codeLigatures: _codeLigatures,
		proseLigatures: _proseLigatures,
		mdRendering,
		...rest
	} = appearance;
	if (!mdRendering) return rest;
	const { headingWeight: _hw, boldWeight: _bw, ...colorMd } = mdRendering;
	return Object.keys(colorMd).length > 0 ? { ...rest, mdRendering: colorMd } : rest;
}

export const COLOR_LABELS: Record<ThemeColorKey, { label: string; note?: string }> = {
	background: { label: "Background" },
	accent: { label: "Accent", note: "Focus rings, toggles, selection" },
	surface: { label: "Surface", note: "Cards, inputs, sidebar" },
	bold: { label: "Bold" },
	border: { label: "Border" },
	italic: { label: "Italic" },
	text: { label: "Text" },
	code: { label: "Inline code" },
	textMuted: { label: "Muted text" },
	error: { label: "Error" },
	success: { label: "Success" },
	warning: { label: "Warning" },
};

export const LEGACY_TESTIDS: Partial<Record<ThemeColorKey, string>> = {
	background: "input-background",
	bold: "input-bold-color",
	italic: "input-italic-color",
};

export function colorOverride(appearance: AppearanceSettings | undefined, key: ThemeColorKey): string {
	if (key === "background") return appearance?.background ?? "";
	if (key === "bold") return appearance?.mdRendering?.boldColor ?? "";
	if (key === "italic") return appearance?.mdRendering?.italicColor ?? "";
	return appearance?.colors?.[key] ?? "";
}

export function composeColorOverride(
	appearance: AppearanceSettings | undefined,
	key: ThemeColorKey,
	value: string,
): AppearanceSettings {
	const v = value === "" ? null : value;
	if (key === "background") return { ...appearance, background: v };
	if (key === "bold") return { ...appearance, mdRendering: { ...appearance?.mdRendering, boldColor: v } };
	if (key === "italic") return { ...appearance, mdRendering: { ...appearance?.mdRendering, italicColor: v } };
	const colors = { ...appearance?.colors };
	if (v === null) delete colors[key];
	else colors[key] = v;
	return { ...appearance, colors };
}

export function clearColorOverrides(appearance: AppearanceSettings | undefined): AppearanceSettings {
	const { background: _bg, colors: _colors, ...rest } = appearance ?? {};
	const md = appearance?.mdRendering;
	if (!md) return rest;
	const { boldColor: _b, italicColor: _i, ...mdRest } = md;
	return { ...rest, mdRendering: mdRest };
}

export const STUDENT_INK_SWATCHES = [
	{ name: "Cobalt Ink", hex: "#5b6cf0" },
	{ name: "Deep Plum", hex: "#7c5ce6" },
	{ name: "Warm Berry", hex: "#a8467a" },
	{ name: "Slate Teal", hex: "#2a7d96" },
] as const;

export type FontMenuId = "teacher" | "student" | "code" | "title" | "ui" | "sketch";
