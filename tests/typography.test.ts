import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
	CMU_SERIF_STACK,
	DEFAULT_CODE_STACK,
	DEFAULT_SKETCH_STACK,
	DEFAULT_STUDENT_STACK,
	DEFAULT_TEACHER_STACK,
	DEFAULT_UI_STACK,
	FACTORY_SETTINGS,
	clampFontWeight,
	clampProseFontSize,
	resolveSettings,
	sanitizeFontName,
	sanitizeUserSettings,
	typographyVars,
	type TypographyInput,
} from "../src/core/index.ts";

const FACTORY_TYPO: TypographyInput = {
	fontFamily: null,
	studentFont: null,
	codeFont: null,
	titleFont: "match-teacher",
	asideFont: "match-teacher",
	uiFont: null,
	sketchFont: null,
	proseFontSize: 18,
	readingWidth: "comfortable",
	lineRhythm: "balanced",
	codeLigatures: true,
	proseLigatures: true,
	headingWeight: 600,
	boldWeight: 650,
	sessionNameSerif: true,
};

describe("typographyVars — 7-voice centralized contract", () => {
	it("factory defaults emit all 7 voices, compatibility aliases, ligatures ON, and Chalk/Paper halation relief", () => {
		const chalk = typographyVars(FACTORY_TYPO, "dark");
		const paper = typographyVars(FACTORY_TYPO, "light");

		assert.equal(chalk["--font-teacher"], DEFAULT_TEACHER_STACK);
		assert.equal(chalk["--font-prose"], DEFAULT_TEACHER_STACK);
		assert.equal(chalk["--font-title"], DEFAULT_TEACHER_STACK);
		assert.equal(chalk["--font-aside"], DEFAULT_TEACHER_STACK);
		assert.equal(chalk["--font-student"], DEFAULT_STUDENT_STACK);
		assert.equal(chalk["--font-ui"], DEFAULT_UI_STACK);
		assert.equal(chalk["--font-sans"], DEFAULT_UI_STACK);
		assert.equal(chalk["--font-code"], DEFAULT_CODE_STACK);
		assert.equal(chalk["--font-mono"], DEFAULT_CODE_STACK);
		assert.equal(chalk["--font-sketch"], DEFAULT_SKETCH_STACK);

		// Theme-invariant leading and tracking guarantee 0.00px Paper <-> Chalk layout shift across all rooms
		assert.equal(chalk["--lh-prose-leading"], "1.64");
		assert.equal(chalk["--lh-prose-tracking"], "0em");
		assert.equal(paper["--lh-prose-leading"], "1.64");
		assert.equal(paper["--lh-prose-tracking"], "0em");

		// Ligatures ON by default for both Code and Reading/Student
		assert.equal(chalk["--lh-code-ligatures"], "normal");
		assert.equal(chalk["--lh-code-features"], '"calt" 1, "liga" 1');
		assert.equal(chalk["--lh-prose-ligatures"], "normal");
		assert.equal(chalk["--lh-prose-features"], '"calt" 1, "liga" 1');

		// Weights, measure, optical math, and monotonic heading ladder
		assert.equal(chalk["--lh-prose-size"], "18px");
		assert.equal(chalk["--lh-heading-weight"], "600");
		assert.equal(chalk["--lh-bold-weight"], "650");
		assert.equal(chalk["--lh-col-w"], "min(92%, calc(var(--lh-prose-size, 18px) * 39))");
		assert.equal(chalk["--lh-math-inline-scale"], "1.04em");
		assert.equal(chalk["--lh-math-display-scale"], "1.12em");
		assert.equal(chalk["--lh-gap-prose"], "15.3px");
		assert.ok(parseFloat(chalk["--lh-size-h1"]!) > parseFloat(chalk["--lh-size-h2"]!), "h1 > h2");
		assert.ok(parseFloat(chalk["--lh-size-h2"]!) > parseFloat(chalk["--lh-size-h3"]!), "h2 > h3");
		assert.ok(parseFloat(chalk["--lh-size-h3"]!) > parseFloat(chalk["--lh-prose-size"]!), "h3 > body");
	});

	it("each voice resolves independently and respects match-teacher, match-ui, cmu-serif, and bundled faces", () => {
		const custom = typographyVars(
			{
				...FACTORY_TYPO,
				fontFamily: "Iosevka Etoile",
				studentFont: "match-teacher",
				codeFont: "Iosevka Term",
				titleFont: "cmu-serif",
				asideFont: "match-ui",
				uiFont: "Inter",
			},
			"dark",
		);
		assert.equal(custom["--font-teacher"], `"Iosevka Etoile", ${DEFAULT_TEACHER_STACK}`);
		assert.equal(custom["--font-prose"], custom["--font-teacher"]);
		assert.equal(custom["--font-student"], custom["--font-teacher"], "match-teacher follows Teacher");
		assert.equal(custom["--font-code"], `"Iosevka Term", ${DEFAULT_CODE_STACK}`);
		assert.equal(custom["--font-mono"], custom["--font-code"]);
		assert.equal(custom["--font-title"], CMU_SERIF_STACK);
		assert.equal(custom["--font-ui"], `"Inter", ${DEFAULT_UI_STACK}`);
		assert.equal(custom["--font-sans"], custom["--font-ui"]);
		assert.equal(custom["--font-aside"], custom["--font-ui"], "aside match-ui follows Interface");

		// Bundled JetBrains Mono as Teacher font includes its bundled var fallback
		const jbTeacher = typographyVars({ ...FACTORY_TYPO, fontFamily: "JetBrains Mono" }, "dark");
		assert.equal(jbTeacher["--font-teacher"], `"JetBrains Mono", var(--font-jetbrains), ${DEFAULT_TEACHER_STACK}`);

		// Title match-ui follows Interface
		const uiTitle = typographyVars({ ...FACTORY_TYPO, titleFont: "match-ui", uiFont: "Inter" }, "dark");
		assert.equal(uiTitle["--font-title"], `"Inter", ${DEFAULT_UI_STACK}`);

		// Sketch font respects match-teacher, match-ui, and custom families
		const sketchTeacher = typographyVars({ ...FACTORY_TYPO, fontFamily: "Iosevka", sketchFont: "match-teacher" }, "dark");
		assert.equal(sketchTeacher["--font-sketch"], `"Iosevka", var(--font-iosevka), ${DEFAULT_TEACHER_STACK}`);
		const sketchUi = typographyVars({ ...FACTORY_TYPO, uiFont: "Inter", sketchFont: "match-ui" }, "dark");
		assert.equal(sketchUi["--font-sketch"], `"Inter", ${DEFAULT_UI_STACK}`);
		const sketchCustom = typographyVars({ ...FACTORY_TYPO, sketchFont: "Comic Neue" }, "dark");
		assert.equal(sketchCustom["--font-sketch"], `"Comic Neue", ${DEFAULT_SKETCH_STACK}`);
	});

	it("toggles codeLigatures and proseLigatures independently", () => {
		const codeOff = typographyVars({ ...FACTORY_TYPO, codeLigatures: false }, "dark");
		assert.equal(codeOff["--lh-code-ligatures"], "none");
		assert.equal(codeOff["--lh-code-features"], '"calt" 0, "liga" 0');
		assert.equal(codeOff["--lh-prose-ligatures"], "normal");
		assert.equal(codeOff["--lh-prose-features"], '"calt" 1, "liga" 1');

		const proseOff = typographyVars({ ...FACTORY_TYPO, proseLigatures: false }, "dark");
		assert.equal(proseOff["--lh-prose-ligatures"], "none");
		assert.equal(proseOff["--lh-prose-features"], '"calt" 0, "liga" 0');
		assert.equal(proseOff["--lh-code-ligatures"], "normal");
	});

	it("scales proportional classroom tokens and ruled notebook pitch across 12px, 18px, and 24px", () => {
		const small = typographyVars({ ...FACTORY_TYPO, proseFontSize: 12 }, "dark");
		const mid = typographyVars({ ...FACTORY_TYPO, proseFontSize: 18 }, "dark");
		const large = typographyVars({ ...FACTORY_TYPO, proseFontSize: 24 }, "dark");

		assert.equal(small["--lh-prose-size"], "12px");
		assert.equal(small["--lh-ruled-step"], "26px");
		assert.equal(small["--lh-ruled-line-y"], "25px");

		assert.equal(mid["--lh-prose-size"], "18px");
		assert.equal(mid["--lh-size-student"], "17.3px");
		assert.equal(mid["--lh-ruled-step"], "33px");
		assert.equal(mid["--lh-ruled-line-y"], "32px");

		assert.equal(large["--lh-prose-size"], "24px");
		assert.equal(large["--lh-size-student"], "23px");
		assert.equal(large["--lh-ruled-step"], "44px");
		assert.equal(large["--lh-ruled-line-y"], "43px");
	});

	it("honors compact, balanced, and airy line rhythms identically across light and dark modes", () => {
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "compact" }, "dark")["--lh-prose-leading"], "1.54");
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "compact" }, "light")["--lh-prose-leading"], "1.54");
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "balanced" }, "dark")["--lh-prose-leading"], "1.64");
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "balanced" }, "light")["--lh-prose-leading"], "1.64");
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "airy" }, "dark")["--lh-prose-leading"], "1.76");
		assert.equal(typographyVars({ ...FACTORY_TYPO, lineRhythm: "airy" }, "light")["--lh-prose-leading"], "1.76");
	});

	it("keeps legacy sessionNameSerif compatible without breaking explicit titleFont", () => {
		const legacyOff = typographyVars({ ...FACTORY_TYPO, fontFamily: "Georgia", sessionNameSerif: false }, "dark");
		assert.equal(legacyOff["--font-title"], legacyOff["--font-teacher"]);

		const explicitCmu = typographyVars({ ...FACTORY_TYPO, titleFont: "cmu-serif", sessionNameSerif: false }, "dark");
		assert.equal(explicitCmu["--font-title"], CMU_SERIF_STACK);
	});
});

describe("typography sanitization & clamping", () => {
	it("sanitizeFontName strips CSS-breaking characters, collapses whitespace, and caps length", () => {
		assert.equal(sanitizeFontName('  Iosevka   "Evil";{}<>\\  '), "Iosevka Evil");
		assert.equal(sanitizeFontName('"""'), null);
		assert.equal(sanitizeFontName("   "), null);
		assert.equal(sanitizeFontName(123), null);
		assert.equal(sanitizeFontName("A".repeat(120))?.length, 80);
	});

	it("clampProseFontSize and clampFontWeight guard out-of-range and non-finite values", () => {
		assert.equal(clampProseFontSize(8), 12);
		assert.equal(clampProseFontSize(40), 24);
		assert.equal(clampProseFontSize(NaN), 18);
		assert.equal(clampFontWeight(50, 100, 900, 600), 100);
		assert.equal(clampFontWeight(1200, 400, 900, 650), 900);
		assert.equal(clampFontWeight(Infinity, 400, 900, 650), 650);
	});

	it("sanitizeUserSettings + resolveSettings round-trip every new appearance typography field and drop corrupt disk values", () => {
		const good = sanitizeUserSettings({
			version: 1,
			appearance: {
				fontFamily: "Iosevka Etoile",
				studentFont: "match-teacher",
				codeFont: "Fira Code",
				titleFont: "cmu-serif",
				asideFont: "match-ui",
				uiFont: "Inter",
				sketchFont: "match-teacher",
				lineRhythm: "airy",
				codeLigatures: false,
				proseLigatures: false,
				mdRendering: { headingWeight: 700, boldWeight: 800 },
			},
		});
		const resolved = resolveSettings(good).appearance;
		assert.equal(resolved.fontFamily, "Iosevka Etoile");
		assert.equal(resolved.studentFont, "match-teacher");
		assert.equal(resolved.codeFont, "Fira Code");
		assert.equal(resolved.titleFont, "cmu-serif");
		assert.equal(resolved.asideFont, "match-ui");
		assert.equal(resolved.uiFont, "Inter");
		assert.equal(resolved.sketchFont, "match-teacher");
		assert.equal(resolved.lineRhythm, "airy");
		assert.equal(resolved.codeLigatures, false);
		assert.equal(resolved.proseLigatures, false);
		assert.equal(resolved.mdRendering.headingWeight, 700);
		assert.equal(resolved.mdRendering.boldWeight, 800);

		const corrupt = sanitizeUserSettings({
			version: 1,
			appearance: {
				fontFamily: '"""',
				studentFont: 42,
				codeFont: "",
				titleFont: 99,
				asideFont: "unknown",
				uiFont: "{}",
				sketchFont: '"""',
				lineRhythm: "huge",
				codeLigatures: "no",
				proseLigatures: 0,
				mdRendering: { boldWeight: 1200 },
			},
		});
		const fallback = resolveSettings(corrupt).appearance;
		assert.equal(fallback.fontFamily, FACTORY_SETTINGS.appearance.fontFamily);
		assert.equal(fallback.studentFont, FACTORY_SETTINGS.appearance.studentFont);
		assert.equal(fallback.codeFont, FACTORY_SETTINGS.appearance.codeFont);
		assert.equal(fallback.titleFont, FACTORY_SETTINGS.appearance.titleFont);
		assert.equal(fallback.asideFont, FACTORY_SETTINGS.appearance.asideFont);
		assert.equal(fallback.uiFont, FACTORY_SETTINGS.appearance.uiFont);
		assert.equal(fallback.sketchFont, FACTORY_SETTINGS.appearance.sketchFont);
		assert.equal(fallback.lineRhythm, FACTORY_SETTINGS.appearance.lineRhythm);
		assert.equal(fallback.codeLigatures, true);
		assert.equal(fallback.proseLigatures, true);
		assert.equal(fallback.mdRendering.boldWeight, 900);
	});
});

describe("CSS cascade layering and rem chrome scale (UI-WS1)", () => {
	it("tokens.css declares rem --text-* scale, chrome hierarchy tokens, and 1.75 icon stroke baseline", () => {
		const tokens = fs.readFileSync(new URL("../app/styles/tokens.css", import.meta.url), "utf8");
		assert.match(tokens, /--text-xs:\s*0\.75rem;/);
		assert.match(tokens, /--text-sm:\s*0\.875rem;/);
		assert.match(tokens, /--text-base:\s*1rem;/);
		assert.match(tokens, /--lh-ui-scale:\s*1;/);
		assert.match(tokens, /--lh-ui-group:\s*calc\(15\.5px\s*\*\s*var\(--lh-ui-scale,\s*1\)\);/);
		assert.match(tokens, /--lh-ui-body:\s*calc\(13\.5px\s*\*\s*var\(--lh-ui-scale,\s*1\)\);/);
		assert.match(tokens, /--lh-ui-meta:\s*calc\(12\.5px\s*\*\s*var\(--lh-ui-scale,\s*1\)\);/);
		assert.match(tokens, /--lh-ui-micro:\s*calc\(11\.5px\s*\*\s*var\(--lh-ui-scale,\s*1\)\);/);
		assert.match(tokens, /--lh-chrome-group-size:\s*var\(--lh-ui-group\);/);
		assert.match(tokens, /--lh-chrome-item-size:\s*var\(--lh-ui-body\);/);
		assert.match(tokens, /--lh-chrome-meta-size:\s*var\(--lh-ui-meta\);/);
		assert.match(tokens, /--lh-chrome-micro-size:\s*var\(--lh-ui-micro\);/);
		assert.match(tokens, /--lh-icon-stroke:\s*1\.75;/);
		assert.match(tokens, /--lh-col-w:\s*min\(92%,\s*calc\(var\(--lh-prose-size,\s*18px\)\s*\*\s*39\)\);/);
		assert.match(tokens, /@layer base\s*\{[\s\S]*?svg\.lucide\s*\{[\s\S]*?stroke-width:\s*var\(--lh-icon-stroke,\s*1\.75\);/);
	});

	it("typography.css layers standalone semantic classes in @layer components while keeping KaTeX and Streamdown unlayered", () => {
		const css = fs.readFileSync(new URL("../app/styles/typography.css", import.meta.url), "utf8");
		const layerStart = css.indexOf("@layer components {");
		assert.ok(layerStart >= 0, "expected @layer components block");
		const zoneBStart = css.indexOf("ZONE B —", layerStart);
		assert.ok(zoneBStart > layerStart, "expected unlayered ZONE B after @layer components");

		const zoneA = css.slice(layerStart, zoneBStart);
		const zoneB = css.slice(zoneBStart);

		for (const sel of [".lh-title", ".lh-prose", ".lh-aside", ".lh-student", ".lh-chrome-group", ".lh-chrome-item", ".lh-chrome-meta"]) {
			assert.ok(zoneA.includes(sel), `expected ${sel} inside @layer components`);
		}
		assert.ok(!zoneA.includes(".katex"), ".katex must stay unlayered");
		assert.ok(!zoneA.includes("[data-streamdown="), "Streamdown overrides must stay unlayered");
		assert.ok(zoneB.includes(".katex {"), "expected unlayered .katex calibration in ZONE B");
		assert.ok(zoneB.includes('[data-streamdown="table"]'), "expected unlayered Streamdown table rules in ZONE B");
	});
});
