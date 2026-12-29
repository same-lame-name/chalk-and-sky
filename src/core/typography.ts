/**
 * CENTRALIZED TEXT ARCHITECTURE (pure, browser-safe).
 *
 * One single source of truth maps resolved AppearanceSettings + ThemeMode
 * onto every typographic CSS custom property used by the classroom, its
 * companion rooms (Settings, Sky, Backstage), and plugins.
 *
 * Five orthogonal axes:
 *   1. Voice (font family) — Teacher, Titles, Student, Asides, Code/Data, UI Chrome
 *   2. Color               — Teacher (--chalk), Student (--ink), Asides (--dust), Code (--lh-ink-code)
 *   3. Slant               — Upright = direct/committed; Italic = interior/whispers/editorial
 *   4. Scale & Weight      — Classroom scales proportionally off proseFontSize; UI chrome stays Operate-stable
 *   5. Shaping             — Ligatures ON by default (Code + Reading/Student); tabular-nums on all data
 */

import type { ThemeMode } from "./themes.ts";

export const READING_WIDTHS = ["focused", "comfortable", "wide"] as const;
export type ReadingWidth = (typeof READING_WIDTHS)[number];
/** Font-proportional + viewport-adaptive column measures (`em` scales with
 *  Reading size so characters-per-line stays balanced across both font scales
 *  and screen widths without hardcoded pixel ceilings). */
export const READING_WIDTH_REM: Readonly<Record<ReadingWidth, string>> = {
	focused: "min(92%, calc(var(--lh-prose-size, 18px) * 36))",
	comfortable: "min(92%, calc(var(--lh-prose-size, 18px) * 39))",
	wide: "min(94%, calc(var(--lh-prose-size, 18px) * 58))",
};

export const LINE_RHYTHMS = ["compact", "balanced", "airy"] as const;
export type LineRhythm = (typeof LINE_RHYTHMS)[number];

export const ASIDE_FONT_CHOICES = ["match-teacher", "match-ui"] as const;
export type AsideFontChoice = (typeof ASIDE_FONT_CHOICES)[number];

/** Student font: null = Source Sans 3 / Interface, "match-teacher" = follow Teacher, or custom family. */
export type StudentFontChoice = null | "match-teacher" | (string & {});

/** Title font: "match-teacher" (default), "cmu-serif", "match-ui", or custom family. */
export type TitleFontChoice = "match-teacher" | "cmu-serif" | "match-ui" | (string & {});

/** Sketch / map font: null = Shantell Sans, "match-teacher", "match-ui", or custom family. */
export type SketchFontChoice = null | "match-teacher" | "match-ui" | (string & {});

export const DEFAULT_TEACHER_FONT_LABEL = "Literata";
export const DEFAULT_STUDENT_FONT_LABEL = "Google Sans Flex";
export const DEFAULT_CODE_FONT_LABEL = "JetBrains Mono";
export const DEFAULT_UI_FONT_LABEL = "Google Sans";
export const DEFAULT_SKETCH_FONT_LABEL = "Shantell Sans";

/** Fonts bundled directly by the app (app/layout.tsx + app/globals.css). */
export const BUNDLED_FONT_VARS: Readonly<Record<string, string>> = {
	"Literata": "var(--font-literata)",
	"IBM Plex Sans": "var(--font-plex-sans)",
	"Google Sans": "var(--font-google-sans)",
	"Google Sans Flex": "var(--font-google-sans-flex)",
	"Iosevka": "var(--font-iosevka)",
	"JetBrains Mono": "var(--font-jetbrains)",
	"Fira Code": "var(--font-fira-code)",
	"IBM Plex Mono": "var(--font-plex-mono)",
	"Shantell Sans": "var(--font-shantell)",
	"CMU Serif": '"lh-cmu"',
};

/** Tight curated reading & UI roster — bundled offline for zero selection fatigue;
 *  learners can still type any installed font name in the picker to use it. */
export const CURATED_READING_FONTS: readonly string[] = [
	"Literata",
	"Google Sans",
	"Google Sans Flex",
	"IBM Plex Sans",
	"Iosevka",
	"JetBrains Mono",
	"Fira Code",
	"CMU Serif",
	"Georgia",
];

/** Tight curated monospace / ligature-ready families for code blocks, inline code, and data. */
export const CURATED_CODE_FONTS: readonly string[] = [
	"JetBrains Mono",
	"Iosevka",
	"Fira Code",
	"IBM Plex Mono",
];

export const PROSE_FONT_MIN = 12;
export const PROSE_FONT_MAX = 24;
export const DEFAULT_PROSE_FONT_SIZE = 18;
export const DEFAULT_HEADING_WEIGHT = 600;
export const DEFAULT_BOLD_WEIGHT = 650;

export const DEFAULT_TEACHER_STACK = "var(--font-literata), Georgia, Cambria, serif";
export const DEFAULT_UI_STACK = "var(--font-google-sans), ui-sans-serif, system-ui, sans-serif";
export const DEFAULT_STUDENT_STACK = "var(--font-google-sans-flex), var(--font-google-sans), ui-sans-serif, system-ui, sans-serif";
export const DEFAULT_CODE_STACK = "var(--font-jetbrains), ui-monospace, SFMono-Regular, Menlo, monospace";
export const DEFAULT_SKETCH_STACK = "var(--font-shantell), var(--font-google-sans), ui-sans-serif, system-ui, sans-serif";
export const CMU_SERIF_STACK = '"lh-cmu", var(--font-literata), Georgia, serif';

/** Theme-invariant leading per rhythm so Paper <-> Chalk switching causes 0.00px layout shift across every room. */
const LINE_LEADING: Readonly<Record<LineRhythm, number>> = {
	compact: 1.54,
	balanced: 1.64,
	airy: 1.76,
};

/** Strip CSS-breaking characters and normalize whitespace on any user-supplied font family name. */
export function sanitizeFontName(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw.replace(/["'\\;{}<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
	return cleaned.length > 0 ? cleaned : null;
}

export function clampProseFontSize(n: number): number {
	if (!Number.isFinite(n)) return DEFAULT_PROSE_FONT_SIZE;
	return Math.min(PROSE_FONT_MAX, Math.max(PROSE_FONT_MIN, Math.round(n)));
}

export function clampFontWeight(n: number, min = 100, max = 900, fallback = DEFAULT_HEADING_WEIGHT): number {
	if (!Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, Math.round(n)));
}

function quoteFamily(name: string): string {
	const bundled = BUNDLED_FONT_VARS[name];
	return bundled ? `"${name}", ${bundled}` : `"${name}"`;
}

export function resolveTeacherStack(family: string | null): string {
	const clean = sanitizeFontName(family);
	if (!clean || clean === DEFAULT_TEACHER_FONT_LABEL) return DEFAULT_TEACHER_STACK;
	return `${quoteFamily(clean)}, ${DEFAULT_TEACHER_STACK}`;
}

export function resolveUiStack(family: string | null): string {
	const clean = sanitizeFontName(family);
	if (!clean || clean === DEFAULT_UI_FONT_LABEL) return DEFAULT_UI_STACK;
	return `${quoteFamily(clean)}, ${DEFAULT_UI_STACK}`;
}

export function resolveStudentStack(choice: StudentFontChoice, teacherStack: string, uiStack: string): string {
	if (choice === "match-teacher") return teacherStack;
	const clean = sanitizeFontName(choice);
	if (!clean || clean === DEFAULT_STUDENT_FONT_LABEL) return DEFAULT_STUDENT_STACK;
	return `${quoteFamily(clean)}, ${uiStack}`;
}

export function resolveCodeStack(family: string | null): string {
	const clean = sanitizeFontName(family);
	if (!clean || clean === DEFAULT_CODE_FONT_LABEL) return DEFAULT_CODE_STACK;
	return `${quoteFamily(clean)}, ${DEFAULT_CODE_STACK}`;
}

export function resolveTitleStack(choice: TitleFontChoice, teacherStack: string, uiStack: string): string {
	if (choice === "match-teacher") return teacherStack;
	if (choice === "cmu-serif") return CMU_SERIF_STACK;
	if (choice === "match-ui") return uiStack;
	const clean = sanitizeFontName(choice);
	if (!clean) return teacherStack;
	return `${quoteFamily(clean)}, ${teacherStack}`;
}

export function resolveSketchStack(choice: SketchFontChoice | undefined, teacherStack: string, uiStack: string): string {
	if (choice === "match-teacher") return teacherStack;
	if (choice === "match-ui") return uiStack;
	const clean = sanitizeFontName(choice);
	if (!clean || clean === DEFAULT_SKETCH_FONT_LABEL) return DEFAULT_SKETCH_STACK;
	return `${quoteFamily(clean)}, ${DEFAULT_SKETCH_STACK}`;
}

export interface TypographyInput {
	/** Teacher font family (legacy `appearance.fontFamily`). null = Source Serif 4. */
	fontFamily: string | null;
	studentFont: StudentFontChoice;
	codeFont: string | null;
	titleFont: TitleFontChoice;
	asideFont: AsideFontChoice;
	uiFont: string | null;
	sketchFont?: SketchFontChoice;
	proseFontSize: number;
	readingWidth: ReadingWidth;
	lineRhythm: LineRhythm;
	codeLigatures: boolean;
	proseLigatures: boolean;
	headingWeight: number;
	boldWeight: number;
	/** @deprecated Legacy boolean kept for backward compatibility with older settings.json files. */
	sessionNameSerif?: boolean;
}

/**
 * Compute all centralized typography CSS variables for <html>.
 * Emits canonical classroom tokens AND updates the live aliases (`--font-prose`,
 * `--font-title`, `--font-mono`, `--font-ui`, `--font-sans`, `--lh-prose-size`,
 * `--lh-prose-leading`, `--lh-col-w`, `--lh-heading-weight`, `--lh-code-ligatures`)
 * so both core components and plugins obey one single contract.
 */
export function typographyVars(input: TypographyInput, _mode: ThemeMode): Record<string, string> {
	const size = clampProseFontSize(input.proseFontSize);
	const teacherStack = resolveTeacherStack(input.fontFamily);
	const uiStack = resolveUiStack(input.uiFont);
	const studentStack = resolveStudentStack(input.studentFont, teacherStack, uiStack);
	const codeStack = resolveCodeStack(input.codeFont);
	const titleStack = resolveTitleStack(input.titleFont, teacherStack, uiStack);
	const asideStack = input.asideFont === "match-ui" ? uiStack : teacherStack;
	const sketchStack = resolveSketchStack(input.sketchFont, teacherStack, uiStack);

	const leading = LINE_LEADING[input.lineRhythm];
	const tracking = "0em";
	const headingWeight = clampFontWeight(input.headingWeight, 100, 900, DEFAULT_HEADING_WEIGHT);
	const boldWeight = clampFontWeight(input.boldWeight, 400, 900, DEFAULT_BOLD_WEIGHT);

	const codeLig = input.codeLigatures ? "normal" : "none";
	const codeFvs = input.codeLigatures ? '"calt" 1, "liga" 1' : '"calt" 0, "liga" 0';
	const proseLig = input.proseLigatures ? "normal" : "none";
	const proseFvs = input.proseLigatures ? '"calt" 1, "liga" 1' : '"calt" 0, "liga" 0';

	// Proportional ruled notebook line pitch synced to student size so rules never drift.
	const r1 = (n: number) => Math.round(n * 10) / 10;
	const studentPx = r1(size * 0.96);
	const ruledStepPx = Math.max(26, Math.round(studentPx * 1.9));
	// Gentle chrome scale coupled softly to Reading Size (0.94..1.12) so bumping prose
	// lifts UI chrome harmoniously without ever wrapping nav rails or crushing dialogs.
	const uiScale = Math.min(1.12, Math.max(0.94, (size / DEFAULT_PROSE_FONT_SIZE) * 0.5 + 0.5));
	const uiScaleStr = uiScale.toFixed(3);

	return {
		// 7 canonical voice tokens
		"--font-teacher": teacherStack,
		"--font-student": studentStack,
		"--font-title": titleStack,
		"--font-aside": asideStack,
		"--font-code": codeStack,
		"--font-ui": uiStack,
		"--font-sketch": sketchStack,

		// Live compatibility aliases (core + plugins)
		"--font-prose": teacherStack,
		"--font-sans": uiStack,
		"--font-mono": codeStack,

		// Unified 4-step Operate Chrome Modular Scale (Ratio ~1.125)
		"--lh-ui-scale": uiScaleStr,
		"--lh-ui-micro": `${r1(11.5 * uiScale)}px`,
		"--lh-ui-meta": `${r1(12.5 * uiScale)}px`,
		"--lh-ui-body": `${r1(13.5 * uiScale)}px`,
		"--lh-ui-group": `${r1(15.5 * uiScale)}px`,
		"--lh-chrome-micro-size": `${r1(11.5 * uiScale)}px`,
		"--lh-chrome-meta-size": `${r1(12.5 * uiScale)}px`,
		"--lh-chrome-item-size": `${r1(13.5 * uiScale)}px`,
		"--lh-chrome-group-size": `${r1(15.5 * uiScale)}px`,

		// Pure modular classroom scale derived from one master `proseFontSize` knob
		// Strictly monotonic ladder: hero > title >= h1 > h2 > h3 > prompt > body >= student > aside
		"--lh-prose-size": `${size}px`,
		"--lh-size-title": `clamp(22px, ${(size * 1.52).toFixed(1)}px, 34px)`,
		"--lh-size-hero": `clamp(32px, ${(size * 2.25).toFixed(1)}px, 46px)`,
		"--lh-size-h1": `${(size * 1.6).toFixed(1)}px`,
		"--lh-size-h2": `${(size * 1.36).toFixed(1)}px`,
		"--lh-size-h3": `${(size * 1.18).toFixed(1)}px`,
		"--lh-size-prompt": `${(size * 1.16).toFixed(1)}px`,
		"--lh-size-option": `${studentPx}px`,
		"--lh-size-student": `${studentPx}px`,
		"--lh-size-aside": `${Math.max(13.5, r1(size * 0.85))}px`,
		// Bounded fluid activity row size (~13.7px at 18px prose, rises up to 15px at 24px prose,
		// rem-bounded so 200% browser zoom and OS font scaling never trap micro-text).
		"--lh-size-activity": `clamp(0.8125rem, calc(${size}px * 0.76), 0.9375rem)`,
		"--lh-size-code-block": `${Math.max(12.5, r1(size * 0.84))}px`,
		"--lh-size-side-prose": `${Math.max(14.5, r1(size * 0.88))}px`,
		"--lh-size-side-student": `${Math.max(13.5, r1(size * 0.8))}px`,
		"--lh-size-chain-statement": `${Math.max(14, r1(size * 0.85))}px`,
		"--lh-ruled-step": `${ruledStepPx}px`,
		"--lh-ruled-line-y": `${ruledStepPx - 1}px`,

		// Optical math & inline-code calibration (tames KaTeX's default 1.21em jump)
		"--lh-math-inline-scale": "1.04em",
		"--lh-math-display-scale": "1.12em",
		"--lh-code-inline-scale": "0.86em",

		// Symmetrical vertical rhythm tokens derived off `proseFontSize`
		"--lh-gap-tight": `${r1(size * 0.5)}px`,
		"--lh-gap-activity-group": "0.25rem",
		"--lh-gap-prose": `${r1(size * 0.85)}px`,
		"--lh-gap-aside": `${r1(size * 0.75)}px`,
		"--lh-gap-turn": `${r1(size * 1.5)}px`,

		// Rhythm, weight, dark halation relief, column measure, and ligatures
		"--lh-prose-leading": String(leading),
		"--lh-prose-tracking": tracking,
		"--lh-col-w": READING_WIDTH_REM[input.readingWidth],
		"--lh-heading-weight": String(headingWeight),
		"--lh-bold-weight": String(boldWeight),
		"--lh-code-ligatures": codeLig,
		"--lh-code-features": codeFvs,
		"--lh-prose-ligatures": proseLig,
		"--lh-prose-features": proseFvs,
	};
}
