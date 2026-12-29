/**
 * THE FIRST-PAINT THEME & TYPOGRAPHY (theme wave, 2026-11-04; text
 * architecture wave): what app/layout.tsx puts on <html> before any client
 * code runs — the record's appearance, the active theme (a preset or an
 * imported file; Default when the id is gone), its color variables with
 * every override applied, AND the full 6-voice typography CSS variables so
 * custom fonts, reading sizes, and ligatures paint on frame 0 with zero FOUT.
 */

import {
	effectiveColors,
	isBuiltinThemeId,
	resolveSettings,
	resolveTheme,
	themeVars,
	typographyVars,
	type AppearanceSettings,
	type Theme,
} from "../core";
import { themeStore } from "../store/themes.ts";
import { readSettingsRecordCached } from "./request-cache.ts";

/** Everything the layout needs for a flash-free first paint. */
export interface ThemeBoot {
	appearance: AppearanceSettings | undefined;
	theme: Theme;
	/** The CSS variables for <html style> (colors + centralized typography). */
	vars: Record<string, string>;
	reducedMotion: boolean;
}

/** Read the record and selected custom file; resolve the active theme and all CSS vars. */
export function readThemeBoot(): ThemeBoot {
	const appearance = readSettingsRecordCached()?.appearance;
	const resolved = resolveSettings(appearance ? { version: 1, appearance } : null).appearance;
	const id = resolved.theme;
	const custom = id && !isBuiltinThemeId(id) ? themeStore.readTheme(id) : null;
	const theme = resolveTheme(id, custom ? [custom] : []);
	const vars = {
		...themeVars(effectiveColors(theme, appearance), theme.mode),
		...typographyVars(
			{
				fontFamily: resolved.fontFamily,
				studentFont: resolved.studentFont,
				codeFont: resolved.codeFont,
				titleFont: resolved.titleFont,
				asideFont: resolved.asideFont,
				uiFont: resolved.uiFont,
				sketchFont: resolved.sketchFont,
				proseFontSize: resolved.proseFontSize,
				readingWidth: resolved.readingWidth,
				lineRhythm: resolved.lineRhythm,
				codeLigatures: resolved.codeLigatures,
				proseLigatures: resolved.proseLigatures,
				headingWeight: resolved.mdRendering.headingWeight,
				boldWeight: resolved.mdRendering.boldWeight,
			},
			theme.mode,
		),
	};
	return { appearance, theme, vars, reducedMotion: resolved.reducedMotion };
}
