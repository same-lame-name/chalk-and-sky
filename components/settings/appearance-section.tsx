"use client";
/**
 * The Appearance section: Paper/Chalk room light, Student ink swatches,
 * Typography (Reading size & width ABOVE fixed-min-height 6-voice Classroom
 * Specimen for 0.00px cursor shift), Motion, collapsed Advanced typography,
 * Custom themes, and Fine-tune palette colors.
 */

import { useEffect } from "react";
import { MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import {
	DEFAULT_PROSE_FONT_SIZE,
	deriveInk,
	PROSE_FONT_MAX,
	PROSE_FONT_MIN,
	THEME_COLOR_KEYS,
	visibleThemes,
	type AppearanceSettings,
	type ReadingWidth,
} from "@/src/core";
import { useAppearance } from "./appearance.tsx";
import { ThemeCards } from "./theme-cards.tsx";
import { SettingsDisclosure, SettingsGroup, SettingsRow, Toggle } from "./controls.tsx";
import {
	clearColorOverrides,
	colorOverride,
	composeColorOverride,
	composeFontFamily,
	CURATED_FALLBACK_FONTS,
	DEFAULT_READING_FONT,
	resetTypographySettings,
	STUDENT_INK_SWATCHES,
} from "./appearance-helpers.ts";
import { ClassroomSpecimen, ColorOverrideRow, SegmentedPill } from "./appearance-controls.tsx";
import { AppearanceAdvancedTypography } from "./appearance-advanced-typography.tsx";

export { GraphSection } from "./graph-section.tsx";
export {
	clearColorOverrides,
	colorOverride,
	composeColorOverride,
	composeFontFamily,
	CURATED_FALLBACK_FONTS,
	DEFAULT_READING_FONT,
	resetTypographySettings,
};

export function AppearanceSection({
	appearance,
	onSectionChange,
}: {
	appearance: AppearanceSettings | undefined;
	onSectionChange: (next: AppearanceSettings) => boolean | Promise<boolean>;
}) {
	const { appearance: resolved, activeTheme, colors, themes, refreshThemes } = useAppearance();
	useEffect(() => {
		void refreshThemes();
	}, [refreshThemes]);
	const md = appearance?.mdRendering;
	const activeAccent = (colorOverride(appearance, "accent") || colors.accent).toLowerCase();

	const hasCustomTypography = Boolean(
		appearance?.fontFamily ||
			appearance?.studentFont ||
			appearance?.codeFont ||
			(appearance?.titleFont && appearance.titleFont !== "match-teacher") ||
			(appearance?.asideFont && appearance.asideFont !== "match-teacher") ||
			appearance?.uiFont ||
			appearance?.sketchFont ||
			(appearance?.proseFontSize !== undefined && appearance.proseFontSize !== DEFAULT_PROSE_FONT_SIZE) ||
			(appearance?.readingWidth && appearance.readingWidth !== "comfortable") ||
			(appearance?.lineRhythm && appearance.lineRhythm !== "balanced") ||
			appearance?.codeLigatures === false ||
			appearance?.proseLigatures === false ||
			md?.headingWeight !== undefined ||
			md?.boldWeight !== undefined,
	);

	const proseSizeHint =
		resolved.proseFontSize <= 15
			? "Compact size — scales headings, prose, math, and notes proportionally."
			: resolved.proseFontSize <= 17
				? "Slightly smaller — scales headings, prose, math, and notes proportionally."
				: resolved.proseFontSize === 18
					? "Default size — scales headings, prose, math, and notes proportionally."
					: resolved.proseFontSize <= 20
						? "Roomy size — scales headings, prose, math, and notes proportionally."
						: "Large size — scales headings, prose, math, and notes proportionally.";

	return (
		<>
			<SettingsGroup label="Room light" testid="room-light-picker">
				<div className="grid grid-cols-2 gap-3">
					{(
						[
							["paper", "light", "Paper", "Warm daylight cream and deep ink"],
							["default", "dark", "Chalk", "Warm dark slate and pale chalk"],
						] as const
					).map(([themeId, modeKey, name, desc]) => {
						const active = activeTheme.mode === modeKey;
						return (
							<button
								key={themeId}
								type="button"
								data-testid={`room-light-${themeId === "default" ? "chalk" : "paper"}`}
								aria-pressed={active}
								onClick={() => onSectionChange({ ...appearance, theme: themeId })}
								className={`cursor-pointer rounded-xl border p-3.5 text-left transition-[border-color] ${
									active
										? "border-[var(--ink)] bg-[var(--ink-wash)]/55"
										: "border-[var(--line)] bg-[var(--board)] hover:border-[var(--line-strong)]"
								}`}
							>
								<div className="font-ui text-sm font-semibold text-[var(--chalk)]">{name}</div>
								<div className="mt-0.5 font-ui text-[length:var(--lh-ui-meta)] text-[var(--dust)]">
									{desc}
								</div>
							</button>
						);
					})}
				</div>
			</SettingsGroup>

			<SettingsGroup label="Student ink" testid="student-ink-swatches">
				<div className="flex flex-wrap gap-2">
					{STUDENT_INK_SWATCHES.map((swatch) => {
						const active = activeAccent === swatch.hex;
						const previewInk = deriveInk(swatch.hex, activeTheme.mode, [colors.success, colors.error, colors.warning]);
						return (
							<button
								key={swatch.name}
								type="button"
								data-testid={`ink-swatch-${swatch.name.toLowerCase().replace(/\s+/g, "-")}`}
								aria-pressed={active}
								onClick={() =>
									onSectionChange(
										composeColorOverride(appearance, "accent", swatch.hex === "#5b6cf0" ? "" : swatch.hex),
									)
								}
								className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 font-ui text-xs transition-[border-color] ${
									active
										? "border-[var(--ink)] bg-[var(--ink-wash)] text-[var(--chalk)]"
										: "border-[var(--line)] text-[var(--dust)] hover:text-[var(--chalk)]"
								}`}
							>
								<span className="size-3 rounded-full" style={{ backgroundColor: previewInk }} />
								<span>{swatch.name}</span>
							</button>
						);
					})}
				</div>
			</SettingsGroup>

			<SettingsGroup
				label="Typography"
				testid="group-typography"
				trailing={
					hasCustomTypography ? (
						<button
							type="button"
							data-testid="typography-reset"
							onClick={() => onSectionChange(resetTypographySettings(appearance))}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
						>
							<RotateCcwIcon aria-hidden="true" className="size-3" />
							<span>Reset all typography</span>
						</button>
					) : undefined
				}
			>
				<SettingsRow label="Reading size" hint={proseSizeHint} testid="row-prose-size">
					<div className="flex shrink-0 items-center gap-1.5">
						<button
							type="button"
							data-testid="prose-size-reset"
							disabled={resolved.proseFontSize === DEFAULT_PROSE_FONT_SIZE}
							aria-hidden={resolved.proseFontSize === DEFAULT_PROSE_FONT_SIZE || undefined}
							tabIndex={resolved.proseFontSize === DEFAULT_PROSE_FONT_SIZE ? -1 : 0}
							onClick={() =>
								onSectionChange({
									...appearance,
									proseFontSize: undefined,
								})
							}
							className={`mr-1 whitespace-nowrap rounded-md px-2 py-1 font-ui text-xs text-[var(--dust)] transition-opacity hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)] ${
								resolved.proseFontSize === DEFAULT_PROSE_FONT_SIZE
									? "pointer-events-none opacity-0"
									: "cursor-pointer opacity-100"
							}`}
						>
							Reset to 100%
						</button>
						<button
							type="button"
							aria-label="Decrease reading size"
							disabled={resolved.proseFontSize <= PROSE_FONT_MIN}
							onClick={() =>
								onSectionChange({
									...appearance,
									proseFontSize: Math.max(PROSE_FONT_MIN, resolved.proseFontSize - 1),
								})
							}
							className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--board-raised)] text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] disabled:cursor-not-allowed disabled:opacity-40"
						>
							<MinusIcon aria-hidden="true" className="size-3.5" />
						</button>
						<div
							className="flex h-8 min-w-[4.5rem] items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs font-medium tabular-nums text-[var(--chalk)]"
							data-testid="input-prose-size"
						>
							{Math.round((resolved.proseFontSize / 18) * 100)}%
						</div>
						<button
							type="button"
							aria-label="Increase reading size"
							disabled={resolved.proseFontSize >= PROSE_FONT_MAX}
							onClick={() =>
								onSectionChange({
									...appearance,
									proseFontSize: Math.min(PROSE_FONT_MAX, resolved.proseFontSize + 1),
								})
							}
							className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--board-raised)] text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] disabled:cursor-not-allowed disabled:opacity-40"
						>
							<PlusIcon aria-hidden="true" className="size-3.5" />
						</button>
					</div>
				</SettingsRow>

				<SettingsRow
					label="Reading width"
					hint={
						resolved.readingWidth === "focused"
							? "Narrow, book-like column that adapts to your screen and reading size."
							: resolved.readingWidth === "wide"
								? "Spacious studio width for wide tables, code, and derivations."
								: "Balanced width for reading, math, and tables."
					}
					testid="row-reading-width"
				>
					<SegmentedPill<ReadingWidth>
						ariaLabel="Reading width"
						value={resolved.readingWidth}
						testidPrefix="reading-width"
						options={[
							{ value: "focused", label: "Focused" },
							{ value: "comfortable", label: "Comfortable" },
							{ value: "wide", label: "Wide" },
						]}
						onChange={(readingWidth) => onSectionChange({ ...appearance, readingWidth })}
					/>
				</SettingsRow>

				<ClassroomSpecimen
					proseFontSize={resolved.proseFontSize}
					readingWidth={resolved.readingWidth}
					codeLigatures={resolved.codeLigatures}
					proseLigatures={resolved.proseLigatures}
				/>
			</SettingsGroup>

			<SettingsGroup label="Motion" testid="group-motion">
				<SettingsRow
					label="Reduce motion"
					hint="Calms glides, folds, and sketch strokes. Off follows your system setting."
					testid="row-reduced-motion"
				>
					<Toggle
						checked={resolved.reducedMotion}
						label="Reduce motion"
						onChange={(reducedMotion) => onSectionChange({ ...appearance, reducedMotion })}
					/>
				</SettingsRow>
			</SettingsGroup>

			<div className="mt-6 flex flex-col gap-2.5">
				<AppearanceAdvancedTypography appearance={appearance} resolved={resolved} onSectionChange={onSectionChange} />

				<SettingsDisclosure summary={<span>Custom themes &amp; JSON</span>} bodyClassName="pt-3">
					<ThemeCards
						themes={visibleThemes(themes, activeTheme.id)}
						active={activeTheme}
						appearance={appearance}
						onSelect={(id) => onSectionChange({ ...appearance, theme: id })}
						onImported={() => void refreshThemes()}
						onRemoved={(removed) => {
							void refreshThemes();
							if (removed.id === activeTheme.id) onSectionChange({ ...appearance, theme: "default" });
						}}
					/>
				</SettingsDisclosure>

				<SettingsDisclosure summary={<span>Fine-tune palette colors</span>} bodyClassName="pt-3">
					<div data-testid="group-colors" className="flex flex-col gap-3">
						<div className="flex items-end justify-between gap-4">
							<p className="font-ui text-[length:var(--lh-ui-meta)] text-[var(--dust)]">
								Overrides apply on top of the active theme and stay when you switch.
							</p>
							<button
								type="button"
								data-testid="colors-reset"
								onClick={() => onSectionChange(clearColorOverrides(appearance))}
								className="h-6 shrink-0 cursor-pointer rounded-md px-2 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
							>
								Reset all
							</button>
						</div>
						<div className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
							{THEME_COLOR_KEYS.map((key) => {
								const defaultColor =
									key === "accent"
										? deriveInk(activeTheme.colors.accent, activeTheme.mode, [
												activeTheme.colors.success,
												activeTheme.colors.error,
												activeTheme.colors.warning,
											])
										: activeTheme.colors[key];
								return (
									<ColorOverrideRow
										key={key}
										colorKey={key}
										value={colorOverride(appearance, key)}
										themeColor={defaultColor}
										effective={colors[key]}
										onCommit={(v) => onSectionChange(composeColorOverride(appearance, key, v))}
									/>
								);
							})}
						</div>
					</div>
				</SettingsDisclosure>
			</div>
		</>
	);
}
