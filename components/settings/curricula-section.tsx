"use client";

import { useState } from "react";
import { RotateCcwIcon } from "lucide-react";
import { useModelCatalog } from "@/components/model-catalog";
import {
	CURRICULA_COLOR_ROLES,
	isHexColor,
	resolveSettings,
	type CurriculaColorOverrides,
	type CurriculaColorRole,
	type CurriculaSettings,
	type CurriculaViewMode,
	type ModelsSettings,
	type PluginSettingsColorPreset,
} from "@/src/core";
import { SettingsColorControl } from "./color-control.tsx";
import {
	SettingsCrossLink,
	SettingsCrossLinks,
	SettingsDisclosure,
	SettingsGroup,
	SettingsRow,
	Toggle,
} from "./controls.tsx";
import { ModelSlotColumnHeaders, ModelSlotPicker } from "./model-slot-picker.tsx";
import { useSettingsDialog } from "./settings-dialog-host.tsx";

const CURRICULA_COLOR_META: Readonly<
	Record<
		CurriculaColorRole,
		{
			readonly label: string;
			readonly hint: string;
			readonly autoLabel: string;
			readonly autoColor: string;
		}
	>
> = {
	active: {
		label: "Active & hovered step",
		hint: "Current desk slip, active focus ring, and hovered step highlight.",
		autoLabel: "Auto (Student ink)",
		autoColor: "var(--ink)",
	},
	solid: {
		label: "Solid & tested out",
		hint: "Mastered checkmarks and chapter completion rules.",
		autoLabel: "Auto (Tick green)",
		autoColor: "var(--tick)",
	},
	revisit: {
		label: "Revisit & gap cue",
		hint: "Structural prerequisite flags and due spaced revisits.",
		autoLabel: "Auto (Caution ochre)",
		autoColor: "var(--caution)",
	},
	prerequisite: {
		label: "Builds on (prerequisite)",
		hint: "Upstream prerequisite highlights when inspecting a step.",
		autoLabel: "Auto (Chalk ink)",
		autoColor: "var(--chalk-soft)",
	},
	unlocks: {
		label: "Unlocks (next steps)",
		hint: "Downstream unlocked steps when inspecting a step.",
		autoLabel: "Auto (Student ink)",
		autoColor: "var(--ink)",
	},
};

function presetsForRole(role: CurriculaColorRole): readonly PluginSettingsColorPreset[] {
	const meta = CURRICULA_COLOR_META[role];
	return [
		{ value: "auto", label: meta.autoLabel, color: meta.autoColor },
		{ value: "#5b6cf0", label: "Scholar Indigo", color: "#5b6cf0" },
		{ value: "#2a6f45", label: "Botanical Sage", color: "#2a6f45" },
		{ value: "#8f5d0f", label: "Warm Ochre", color: "#8f5d0f" },
		{ value: "#7c5ce6", label: "Deep Plum", color: "#7c5ce6" },
		{ value: "#2a7d96", label: "Slate Teal", color: "#2a7d96" },
	];
}

export function CurriculaSection({
	curricula,
	models,
	onSectionChange,
	onOpenTeacherPrompts,
	onOpenSemanticSearch,
}: {
	curricula: CurriculaSettings | undefined;
	models: ModelsSettings | undefined;
	onSectionChange: (next: CurriculaSettings) => boolean | Promise<boolean>;
	onOpenTeacherPrompts?: () => void;
	onOpenSemanticSearch?: () => void;
}) {
	const settingsDialog = useSettingsDialog();
	const resolved = resolveSettings({
		version: 1,
		...(models ? { models } : {}),
		...(curricula ? { curricula } : {}),
	});
	const { catalog } = useModelCatalog();
	const [colorErrors, setColorErrors] = useState<Partial<Record<CurriculaColorRole, string>>>({});

	const explicitModel = curricula?.model?.model;
	const strongModel = models?.strong?.model;
	const effectiveThinking = curricula?.model?.thinkingLevel ?? models?.strong?.thinkingLevel;
	const hasModelOverride = Boolean(explicitModel || curricula?.model?.thinkingLevel);

	const setDefaultView = (defaultView: CurriculaViewMode) => {
		void onSectionChange({ ...curricula, defaultView });
	};

	const hasAnyColorOverride = CURRICULA_COLOR_ROLES.some((role) => Boolean(curricula?.colors?.[role]));

	const commitRoleColor = async (role: CurriculaColorRole, raw: string): Promise<boolean> => {
		const trimmed = raw.trim().toLowerCase();
		if (trimmed === "" || trimmed === "auto") {
			setColorErrors((prev) => ({ ...prev, [role]: undefined }));
			const nextColors: CurriculaColorOverrides = { ...curricula?.colors };
			delete nextColors[role];
			return onSectionChange({
				...curricula,
				...(Object.keys(nextColors).length > 0 ? { colors: nextColors } : { colors: {} }),
			});
		}
		if (!isHexColor(trimmed)) {
			setColorErrors((prev) => ({ ...prev, [role]: "Enter a valid #hex color (e.g. #5b6cf0) or pick Auto." }));
			return false;
		}
		setColorErrors((prev) => ({ ...prev, [role]: undefined }));
		return onSectionChange({
			...curricula,
			colors: { ...curricula?.colors, [role]: trimmed },
		});
	};

	return (
		<div className="space-y-6" data-testid="curricula-section">
			<SettingsGroup
				label="Path shaping & pacing"
				trailing={
					hasModelOverride ? (
						<button
							type="button"
							data-testid="curricula-model-reset"
							onClick={() => {
								const { model: _drop, ...rest } = curricula ?? {};
								void onSectionChange(rest);
							}}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
						>
							<RotateCcwIcon aria-hidden="true" className="size-3" />
							<span>Match Main teacher</span>
						</button>
					) : undefined
				}
			>
				<ModelSlotColumnHeaders />
				<SettingsRow
					label="Path model"
					hint="Model and thinking depth used when shaping or revising a curriculum. Individual Lessons and Practice always use your Main teacher."
					testid="curricula-row-model"
				>
					<ModelSlotPicker
						ariaPrefix="Curriculum path"
						testidPrefix="curricula"
						modelTriggerTestid="curricula-model-trigger"
						modelMenuTestid="curricula-model-menu"
						thinkingTriggerTestid="curricula-thinking-trigger"
						thinkingMenuTestid="curricula-thinking-menu"
						models={catalog?.models}
						selectedModel={explicitModel}
						fallbackModel={strongModel}
						fallbackLabel="Match Main teacher"
						thinkingLevel={effectiveThinking}
						menuFooter="Only applies to new curricula; existing paths keep their chosen teacher."
						onPickModel={(entry, nextThinking) => {
							void onSectionChange({
								...curricula,
								model: {
									model: { provider: entry.provider, id: entry.id },
									thinkingLevel: nextThinking,
								},
							});
						}}
						onPickThinking={(level) => {
							const targetModel = explicitModel ?? strongModel;
							void onSectionChange({
								...curricula,
								model: {
									...(targetModel ? { model: targetModel } : {}),
									thinkingLevel: level,
								},
							});
						}}
					/>
				</SettingsRow>

				<SettingsRow
					label="Spaced revisits"
					hint="Quietly suggest timed revisits days after practice. Off keeps the room timeless while still noting prerequisite gaps."
					testid="curricula-row-spaced-revisits"
				>
					<Toggle
						checked={resolved.curricula.spacedRevisits}
						label="Spaced revisits"
						onChange={(on) => void onSectionChange({ ...curricula, spacedRevisits: on })}
					/>
				</SettingsRow>

				<SettingsRow
					label="Path view"
					hint="Choose whether curricula display as the branching Folio or the single-column Syllabus."
					testid="curricula-row-default-view"
				>
					<div
						role="group"
						aria-label="Default path view"
						className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--board)] p-0.5 font-ui text-xs"
					>
						{(
							[
								{ id: "atlas", label: "Folio" },
								{ id: "list", label: "Syllabus" },
							] as const
						).map((opt) => {
							const active = resolved.curricula.defaultView === opt.id;
							return (
								<button
									key={opt.id}
									type="button"
									data-testid={`curricula-view-${opt.id}`}
									aria-pressed={active}
									onClick={() => setDefaultView(opt.id)}
									className={`cursor-pointer rounded-md px-3 py-1 transition-colors ${
										active
											? "bg-[color-mix(in_oklab,var(--chalk)_10%,transparent)] font-medium text-[var(--chalk)]"
											: "text-[var(--dust)] hover:text-[var(--chalk)]"
									}`}
								>
									{opt.label}
								</button>
							);
						})}
					</div>
				</SettingsRow>
			</SettingsGroup>

			<SettingsDisclosure
				testid="curricula-colors-disclosure"
				summary={<span>Step &amp; lineage inks</span>}
				trailing={
					hasAnyColorOverride ? (
						<button
							type="button"
							data-testid="curricula-colors-reset"
							onClick={() => {
								setColorErrors({});
								void onSectionChange({ ...curricula, colors: {} });
							}}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-ui text-xs text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
						>
							<RotateCcwIcon aria-hidden="true" className="size-3" />
							<span>Reset all</span>
						</button>
					) : undefined
				}
				bodyClassName="flex flex-col gap-2.5 pt-3"
			>
				<p className="font-ui text-[length:var(--lh-ui-meta)] text-[var(--dust)]">
					By default every step state and lineage highlight inherits your room’s semantic inks. Override any role below to tune contrast for your eyes.
				</p>
				{CURRICULA_COLOR_ROLES.map((role) => {
					const meta = CURRICULA_COLOR_META[role];
					const val = curricula?.colors?.[role] ?? "auto";
					return (
						<SettingsRow
							key={role}
							label={meta.label}
							hint={meta.hint}
							testid={`curricula-color-row-${role}`}
						>
							<SettingsColorControl
								value={val}
								presets={presetsForRole(role)}
								ariaLabel={meta.label}
								error={colorErrors[role]}
								testid={`curricula-color-${role}`}
								onCommit={(next) => commitRoleColor(role, next)}
							/>
						</SettingsRow>
					);
				})}
			</SettingsDisclosure>

			<SettingsCrossLinks>
				{onOpenTeacherPrompts && (
					<SettingsCrossLink testid="curricula-open-prompts" onClick={onOpenTeacherPrompts}>
						Customize Curriculum prompts under Teacher → System prompts
					</SettingsCrossLink>
				)}
				<SettingsCrossLink
					testid="curricula-open-semantic-search"
					onClick={() => {
						if (onOpenSemanticSearch) onOpenSemanticSearch();
						else settingsDialog.open("embeddings");
					}}
				>
					Manage search indexing in Your Sky
				</SettingsCrossLink>
			</SettingsCrossLinks>
		</div>
	);
}
