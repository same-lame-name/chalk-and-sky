"use client";

import { useMemo, useState } from "react";
import {
	CURATED_CODE_FONTS,
	CURATED_READING_FONTS,
	DEFAULT_CODE_FONT_LABEL,
	DEFAULT_HEADING_WEIGHT,
	DEFAULT_SKETCH_FONT_LABEL,
	DEFAULT_STUDENT_FONT_LABEL,
	DEFAULT_UI_FONT_LABEL,
	type AppearanceSettings,
	type AsideFontChoice,
	type FactorySettings,
	type LineRhythm,
	type SketchFontChoice,
	type StudentFontChoice,
	type TitleFontChoice,
} from "@/src/core";
import { CommitInput, SettingsDisclosure, SettingsRow, Toggle } from "./controls.tsx";
import {
	composeFontFamily,
	DEFAULT_READING_FONT,
	type FontMenuId,
} from "./appearance-helpers.ts";
import { SegmentedPill, VoiceFontPicker } from "./appearance-controls.tsx";

const MENU_FOOTER = "Curated for Chalk & Sky, or type any installed font name.";

function curatedWithout(list: readonly string[], exclude: readonly string[]) {
	const blocked = new Set(exclude.map((e) => e.toLowerCase()));
	return list.filter((fam) => !blocked.has(fam.toLowerCase()));
}

/** Collapsed Advanced typography & fonts drawer inside AppearanceSection. */
export function AppearanceAdvancedTypography({
	appearance,
	resolved,
	onSectionChange,
}: {
	appearance: AppearanceSettings | undefined;
	resolved: Omit<FactorySettings["appearance"], "sessionNameSerif">;
	onSectionChange: (next: AppearanceSettings) => boolean | Promise<boolean>;
}) {
	const md = appearance?.mdRendering;
	const [openMenu, setOpenMenu] = useState<FontMenuId | null>(null);
	const toggleFontMenu = (id: FontMenuId) => setOpenMenu((cur) => (cur === id ? null : id));

	const teacherFamilies = useMemo(() => curatedWithout(CURATED_READING_FONTS, [DEFAULT_READING_FONT]), []);
	const studentFamilies = useMemo(() => curatedWithout(CURATED_READING_FONTS, [DEFAULT_STUDENT_FONT_LABEL]), []);
	const uiFamilies = useMemo(() => curatedWithout(CURATED_READING_FONTS, [DEFAULT_UI_FONT_LABEL]), []);
	const titleFamilies = useMemo(() => curatedWithout(CURATED_READING_FONTS, ["CMU Serif"]), []);
	const sketchFamilies = useMemo(() => curatedWithout(CURATED_READING_FONTS, [DEFAULT_SKETCH_FONT_LABEL]), []);
	const codeFamilies = useMemo(() => curatedWithout(CURATED_CODE_FONTS, [DEFAULT_CODE_FONT_LABEL]), []);

	const studentDisplay =
		resolved.studentFont === "match-teacher" ? "Match Teacher" : resolved.studentFont ?? DEFAULT_STUDENT_FONT_LABEL;
	const titleDisplay =
		resolved.titleFont === "match-teacher"
			? "Match Teacher"
			: resolved.titleFont === "cmu-serif"
				? "CMU Serif"
				: resolved.titleFont === "match-ui"
					? "Match Interface"
					: resolved.titleFont;
	const sketchDisplay =
		resolved.sketchFont === "match-teacher"
			? "Match Teacher"
			: resolved.sketchFont === "match-ui"
				? "Match Interface"
				: resolved.sketchFont ?? DEFAULT_SKETCH_FONT_LABEL;

	return (
		<SettingsDisclosure
			testid="appearance-advanced-typography"
			summary={<span>Advanced typography &amp; fonts</span>}
			bodyClassName="pt-3"
		>
			<div className="flex flex-col gap-2">
				<SettingsRow
					label="Teacher font"
					hint={`Board prose, prompts, options, and explanations (default: ${DEFAULT_READING_FONT}).`}
					testid="row-font"
				>
					<VoiceFontPicker
						menuId="teacher"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="font-trigger"
						menuTestid="font-menu"
						ariaLabel="Teacher font"
						displayValue={appearance?.fontFamily || DEFAULT_READING_FONT}
						effectiveFamily={appearance?.fontFamily ?? null}
						families={teacherFamilies}
						footer={MENU_FOOTER}
						defaultLabel={DEFAULT_READING_FONT}
						defaultSearchTerms={["Literata", "serif", "default"]}
						tooltip="Pick a curated font or type any installed family"
						onPick={(family) => onSectionChange(composeFontFamily(appearance, family))}
					/>
				</SettingsRow>

				<SettingsRow label="Student font" hint="Your composer, chat turns, thinking traces, and ruled answers" testid="row-student-font">
					<VoiceFontPicker
						menuId="student"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="student-font-trigger"
						menuTestid="student-font-menu"
						ariaLabel="Student font"
						displayValue={studentDisplay}
						effectiveFamily={resolved.studentFont}
						families={studentFamilies}
						footer={MENU_FOOTER}
						defaultLabel={DEFAULT_STUDENT_FONT_LABEL}
						defaultSearchTerms={["Google Sans Flex", "Google Sans", "sans", "default"]}
						extraPresets={[{ value: "match-teacher", label: "Match Teacher", hint: "follows Teacher", searchTerms: ["match", "teacher", "same"] }]}
						onPick={(next) => onSectionChange({ ...appearance, studentFont: next as StudentFontChoice })}
					/>
				</SettingsRow>

				<SettingsRow label="Code & technical font" hint="Code blocks, inline code, timers, and ratings" testid="row-code-font">
					<VoiceFontPicker
						menuId="code"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="code-font-trigger"
						menuTestid="code-font-menu"
						ariaLabel="Code and technical font"
						displayValue={appearance?.codeFont || DEFAULT_CODE_FONT_LABEL}
						effectiveFamily={appearance?.codeFont ?? null}
						families={codeFamilies}
						footer={MENU_FOOTER}
						defaultLabel={DEFAULT_CODE_FONT_LABEL}
						defaultSearchTerms={["JetBrains Mono", "mono", "default"]}
						onPick={(codeFont) => onSectionChange({ ...appearance, codeFont })}
					/>
				</SettingsRow>

				<SettingsRow label="Title font" hint="Lesson headers, Home greeting, and markdown headings" testid="row-title-font">
					<VoiceFontPicker
						menuId="title"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="title-font-trigger"
						menuTestid="title-font-menu"
						ariaLabel="Title font"
						displayValue={titleDisplay}
						effectiveFamily={resolved.titleFont === "match-teacher" ? null : resolved.titleFont}
						families={titleFamilies}
						footer={MENU_FOOTER}
						defaultLabel="Match Teacher"
						defaultSearchTerms={["Match Teacher", "default"]}
						extraPresets={[
							{ value: "cmu-serif", label: "CMU Serif", hint: "bundled", searchTerms: ["CMU Serif", "computer modern", "latex"] },
							{ value: "match-ui", label: "Match Interface", searchTerms: ["Match Interface", "sans", "ui"] },
						]}
						onPick={(next) => onSectionChange({ ...appearance, titleFont: (next ?? "match-teacher") as TitleFontChoice })}
					/>
				</SettingsRow>

				<SettingsRow label="Asides & whispers" hint="Teacher whispers, framing lines, chapter dividers (always italic)" testid="row-aside-font">
					<SegmentedPill<AsideFontChoice>
						ariaLabel="Asides font"
						value={resolved.asideFont}
						testidPrefix="aside-font"
						options={[
							{ value: "match-teacher", label: "Match Teacher" },
							{ value: "match-ui", label: "Match Interface" },
						]}
						onChange={(asideFont) => onSectionChange({ ...appearance, asideFont })}
					/>
				</SettingsRow>

				<SettingsRow label="Interface (Chrome) font" hint="Room rail, sidebar, buttons, and Settings (fixed Operate scale)" testid="row-ui-font">
					<VoiceFontPicker
						menuId="ui"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="ui-font-trigger"
						menuTestid="ui-font-menu"
						ariaLabel="Interface font"
						displayValue={appearance?.uiFont || DEFAULT_UI_FONT_LABEL}
						effectiveFamily={appearance?.uiFont ?? null}
						families={uiFamilies}
						footer={MENU_FOOTER}
						defaultLabel={DEFAULT_UI_FONT_LABEL}
						defaultSearchTerms={["Google Sans", "sans", "default"]}
						onPick={(uiFont) => onSectionChange({ ...appearance, uiFont })}
					/>
				</SettingsRow>

				<SettingsRow label="Maps & sketches font" hint={`Lesson maps, whiteboard sketches, and diagrams (default: ${DEFAULT_SKETCH_FONT_LABEL}).`} testid="row-sketch-font">
					<VoiceFontPicker
						menuId="sketch"
						openMenu={openMenu}
						onToggleMenu={toggleFontMenu}
						onCloseMenu={() => setOpenMenu(null)}
						triggerTestid="sketch-font-trigger"
						menuTestid="sketch-font-menu"
						ariaLabel="Maps and sketches font"
						displayValue={sketchDisplay}
						effectiveFamily={resolved.sketchFont}
						families={sketchFamilies}
						footer={MENU_FOOTER}
						defaultLabel={DEFAULT_SKETCH_FONT_LABEL}
						defaultSearchTerms={["Shantell Sans", "sketch", "handwritten", "map", "default"]}
						extraPresets={[
							{ value: "match-teacher", label: "Match Teacher", hint: "follows Teacher", searchTerms: ["match", "teacher", "same"] },
							{ value: "match-ui", label: "Match Interface", hint: "follows Interface", searchTerms: ["match", "interface", "ui", "sans"] },
						]}
						onPick={(next) => onSectionChange({ ...appearance, sketchFont: next as SketchFontChoice })}
					/>
				</SettingsRow>

				<SettingsRow label="Line rhythm" hint="Dark Chalk automatically adds subtle halation relief" testid="row-line-rhythm">
					<SegmentedPill<LineRhythm>
						ariaLabel="Line rhythm"
						value={resolved.lineRhythm}
						testidPrefix="line-rhythm"
						options={[
							{ value: "compact", label: "Compact" },
							{ value: "balanced", label: "Balanced" },
							{ value: "airy", label: "Airy" },
						]}
						onChange={(lineRhythm) => onSectionChange({ ...appearance, lineRhythm })}
					/>
				</SettingsRow>

				<SettingsRow
					label="Heading weight"
					hint={`Font weight for lesson and document headings (100–900, default ${DEFAULT_HEADING_WEIGHT}).`}
					testid="row-heading-weight"
				>
					<CommitInput
						type="number"
						value={String(md?.headingWeight ?? "")}
						placeholder="600"
						ariaLabel="heading weight"
						testid="input-heading-weight"
						onCommit={(v) => {
							if (v === "") return onSectionChange({ ...appearance, mdRendering: { ...md, headingWeight: undefined } });
							const n = Number(v);
							if (!Number.isFinite(n)) return false;
							return onSectionChange({
								...appearance,
								mdRendering: { ...md, headingWeight: Math.min(900, Math.max(100, Math.round(n))) },
							});
						}}
					/>
				</SettingsRow>

				<SettingsRow
					label="Bold emphasis weight"
					hint={
						<>
							Weight for <strong className="font-semibold text-[var(--chalk)]">bold</strong> prose spans
						</>
					}
					testid="row-bold-weight"
				>
					<SegmentedPill<number>
						ariaLabel="Bold weight"
						value={resolved.mdRendering.boldWeight}
						testidPrefix="bold-weight"
						options={[
							{ value: 600, label: "600" },
							{ value: 650, label: "650" },
							{ value: 700, label: "700" },
							{ value: 800, label: "800" },
						]}
						onChange={(boldWeight) => onSectionChange({ ...appearance, mdRendering: { ...md, boldWeight } })}
					/>
				</SettingsRow>

				<SettingsRow label="Code ligatures" hint="On by default for code blocks, inline code, and editors." testid="row-code-ligatures">
					<Toggle checked={resolved.codeLigatures} label="Code ligatures" onChange={(on) => onSectionChange({ ...appearance, codeLigatures: on })} />
				</SettingsRow>

				<SettingsRow label="Reading & Student ligatures" hint="On by default to keep shaping consistent across prose and student ink." testid="row-prose-ligatures">
					<Toggle checked={resolved.proseLigatures} label="Reading and student ligatures" onChange={(on) => onSectionChange({ ...appearance, proseLigatures: on })} />
				</SettingsRow>
			</div>
		</SettingsDisclosure>
	);
}
