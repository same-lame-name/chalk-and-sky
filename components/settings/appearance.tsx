"use client";
/**
 * THE APPEARANCE APPLICATION (thin settings wave, 2026-09-19; theme wave,
 * 2026-11-04; centralized text architecture): the settings record's
 * appearance section — the active theme, the color overrides, and all 6
 * typography voices — applied as RUNTIME CSS variables on <html>, plus the
 * `dark`/`light` class the theme declares.
 */

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	BUNDLED_FONT_VARS,
	BUILTIN_THEMES,
	effectiveColors,
	FACTORY_SETTINGS,
	resolveTheme,
	themeVars,
	typographyVars,
	type AppearanceSettings,
	type RenderedMode,
	type Theme,
	type ThemeColors,
} from "@/src/core";

/** The resolved, fully-concrete appearance view (delta + factory merged). */
export function resolveAppearance(delta: AppearanceSettings | undefined) {
	const f = FACTORY_SETTINGS.appearance;
	return {
		theme: delta?.theme ?? f.theme,
		background: delta?.background ?? f.background,
		colors: delta?.colors ?? f.colors,
		fontFamily: delta?.fontFamily ?? f.fontFamily,
		studentFont: delta?.studentFont ?? f.studentFont,
		codeFont: delta?.codeFont ?? f.codeFont,
		titleFont: delta?.titleFont ?? f.titleFont,
		asideFont: delta?.asideFont ?? f.asideFont,
		uiFont: delta?.uiFont ?? f.uiFont,
		sketchFont: delta?.sketchFont ?? f.sketchFont,
		proseFontSize: delta?.proseFontSize ?? f.proseFontSize,
		readingWidth: delta?.readingWidth ?? f.readingWidth,
		lineRhythm: delta?.lineRhythm ?? f.lineRhythm,
		codeLigatures: delta?.codeLigatures ?? f.codeLigatures,
		proseLigatures: delta?.proseLigatures ?? f.proseLigatures,
		reducedMotion: delta?.reducedMotion ?? f.reducedMotion,
		mdRendering: {
			headingWeight: delta?.mdRendering?.headingWeight ?? f.mdRendering.headingWeight,
			boldWeight: delta?.mdRendering?.boldWeight ?? f.mdRendering.boldWeight,
			boldColor: delta?.mdRendering?.boldColor ?? f.mdRendering.boldColor,
			italicColor: delta?.mdRendering?.italicColor ?? f.mdRendering.italicColor,
		},
	};
}

/** Bundled faces shipped by the app (`next/font` + `@font-face`). */
export const BUNDLED_READING_FONTS: Readonly<Record<string, string>> = BUNDLED_FONT_VARS;

/** THE mapping: resolved appearance + active theme → all CSS variables on <html>. */
export function appearanceVars(
	a: ReturnType<typeof resolveAppearance>,
	theme: Theme,
): Record<string, string> {
	return {
		...themeVars(effectiveColors(theme, a), theme.mode),
		...typographyVars(
			{
				fontFamily: a.fontFamily,
				studentFont: a.studentFont,
				codeFont: a.codeFont,
				titleFont: a.titleFont,
				asideFont: a.asideFont,
				uiFont: a.uiFont,
				sketchFont: a.sketchFont,
				proseFontSize: a.proseFontSize,
				readingWidth: a.readingWidth,
				lineRhythm: a.lineRhythm,
				codeLigatures: a.codeLigatures,
				proseLigatures: a.proseLigatures,
				headingWeight: a.mdRendering.headingWeight,
				boldWeight: a.mdRendering.boldWeight,
			},
			theme.mode,
		),
	};
}

/** Pure: previously-applied names ABSENT from the next var set get removeProperty. */
export function staleVarNames(
	prevNames: readonly string[],
	nextVars: Record<string, string>,
): string[] {
	return prevNames.filter((n) => !(n in nextVars));
}

interface AppearanceContextValue {
	/** Resolved appearance (the record's delta over the factory). */
	appearance: ReturnType<typeof resolveAppearance>;
	/** The raw record delta — what a section write composes onto. */
	delta: AppearanceSettings | undefined;
	/** The active theme's variant (the class on <html>). */
	resolvedMode: RenderedMode;
	/** The active theme (Default when the record's id is gone). */
	activeTheme: Theme;
	/** The active theme with every override applied — what is on screen. */
	colors: ThemeColors;
	/** Presets, then imported customs. */
	themes: Theme[];
	/** Re-read the catalog after an import or a removal. */
	refreshThemes: () => Promise<void>;
	/** Called by the settings page after a successful section PUT. */
	onAppearanceChange: (delta: AppearanceSettings | undefined) => void;
}

const DEFAULT_CONTEXT_THEME = resolveTheme(FACTORY_SETTINGS.appearance.theme);

const AppearanceContext = createContext<AppearanceContextValue>({
	appearance: resolveAppearance(undefined),
	delta: undefined,
	resolvedMode: DEFAULT_CONTEXT_THEME.mode,
	activeTheme: DEFAULT_CONTEXT_THEME,
	colors: DEFAULT_CONTEXT_THEME.colors,
	themes: [...BUILTIN_THEMES],
	refreshThemes: async () => {},
	onAppearanceChange: () => {},
});

export function useAppearance() {
	return useContext(AppearanceContext);
}

export function AppearanceProvider({
	children,
	initialAppearance,
	initialTheme,
}: {
	children: React.ReactNode;
	initialAppearance: AppearanceSettings | undefined;
	initialTheme: Theme;
}) {
	const [delta, setDelta] = useState<AppearanceSettings | undefined>(initialAppearance);
	const [themes, setThemes] = useState<Theme[]>(() =>
		initialTheme.builtin ? [...BUILTIN_THEMES] : [...BUILTIN_THEMES, initialTheme],
	);
	const appliedRef = useRef<string>("");
	const appearance = useMemo(() => resolveAppearance(delta), [delta]);
	const activeTheme = useMemo(
		() => resolveTheme(appearance.theme, themes.filter((t) => !t.builtin)),
		[appearance.theme, themes],
	);
	const mode = activeTheme.mode;
	const colors = useMemo(() => effectiveColors(activeTheme, appearance), [activeTheme, appearance]);

	useLayoutEffect(() => {
		const root = document.documentElement;
		root.classList.toggle("dark", mode === "dark");
		root.classList.toggle("light", mode === "light");
	}, [mode, initialTheme.mode]);

	useLayoutEffect(() => {
		const root = document.documentElement;
		if (appearance.reducedMotion) root.dataset.lhReducedMotion = "true";
		else delete root.dataset.lhReducedMotion;
	}, [appearance.reducedMotion]);

	const vars = useMemo(() => appearanceVars(appearance, activeTheme), [appearance, activeTheme]);
	const serverKey = JSON.stringify(themeVars(effectiveColors(initialTheme, initialAppearance), initialTheme.mode));
	const key = JSON.stringify([vars, serverKey]);

	const appliedNamesRef = useRef<Set<string>>(new Set());
	useLayoutEffect(() => {
		if (appliedRef.current === key) return;
		appliedRef.current = key;
		const root = document.documentElement;
		for (const name of staleVarNames([...appliedNamesRef.current], vars)) {
			root.style.removeProperty(name);
			appliedNamesRef.current.delete(name);
		}
		for (const [name, value] of Object.entries(vars)) {
			root.style.setProperty(name, value);
			appliedNamesRef.current.add(name);
		}
	}, [key, vars]);

	const background = colors.background;
	useEffect(() => {
		window.lh?.setAppearance?.({ mode, background });
	}, [mode, background]);

	const refreshThemes = useCallback(async () => {
		try {
			const res = await fetch("/api/themes");
			if (!res.ok) return;
			const body = (await res.json()) as { themes?: Theme[] };
			if (Array.isArray(body.themes)) setThemes(body.themes);
		} catch {
			/* the presets stay — not worth a crash */
		}
	}, []);

	const onAppearanceChange = useCallback((next: AppearanceSettings | undefined) => {
		setDelta(next);
	}, []);

	const value = useMemo(
		() => ({ appearance, delta, resolvedMode: mode, activeTheme, colors, themes, refreshThemes, onAppearanceChange }),
		[appearance, delta, mode, activeTheme, colors, themes, refreshThemes, onAppearanceChange],
	);
	return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}
