"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CacheRetention } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { CUSTOM_PROVIDER, isVisionSelectable, type ModelCatalogEntry } from "@/src/core";
import { useInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { clampThinkingLevelClient, THINKING_LABEL, THINKING_LEVELS } from "@/components/thinking-default";
import { Hint } from "@/components/ui/hint";
import { humanModelLabel, prettyModel } from "@/components/usage-format";
import { cn } from "@/lib/utils";
import { CacheRetentionMenu, cacheRetentionLabel } from "./cache-retention-menu.tsx";
import {
	MODEL_SLOT_TRIGGER_WIDTH,
	SettingsMenuTrigger,
	THINKING_SLOT_TRIGGER_WIDTH,
} from "./controls.tsx";
import { useDeveloperMode } from "./general-preferences.tsx";
import { ModelMenuList, ThinkingMenuList } from "./model-menu.tsx";

/** Shared `Model` / `Thinking` column headers aligned directly over `<ModelSlotPicker />` triggers. */
export function ModelSlotColumnHeaders({
	modelWidthClass = MODEL_SLOT_TRIGGER_WIDTH,
	thinkingWidthClass = THINKING_SLOT_TRIGGER_WIDTH,
}: {
	modelWidthClass?: string;
	thinkingWidthClass?: string;
} = {}) {
	return (
		<div
			data-testid="model-slot-column-headers"
			className="mb-0.5 hidden items-center justify-end gap-2 pr-[17px] font-ui text-[length:var(--lh-ui-meta)] font-medium text-[var(--dust)] sm:flex"
		>
			<span className={cn(modelWidthClass, "pl-1 text-left")}>Model</span>
			<span className={cn(thinkingWidthClass, "pl-1 text-left")}>Thinking</span>
		</div>
	);
}

export interface ModelSlotPickerProps {
	ariaPrefix: string;
	testidPrefix: string;
	models: ModelCatalogEntry[] | undefined;
	/** Currently selected provider/id (undefined = unset or inheriting fallback). */
	selectedModel: { readonly provider: string; readonly id: string } | undefined;
	/** Optional inherited fallback model shown calmly when `selectedModel` is unset (e.g. Curricula matching Main teacher). */
	fallbackModel?: { readonly provider: string; readonly id: string } | undefined;
	fallbackLabel?: string;
	thinkingLevel: string | undefined;
	/** Optional cache retention picker (omitted on primary rows, used in Advanced engine). */
	cacheRetention?: CacheRetention;
	onCacheRetentionChange?: (next: CacheRetention | undefined) => void;
	visionOnly?: boolean;
	emptyFooter?: string;
	menuFooter?: string;
	/** Show explicit "Reset" action when an override is set (e.g. Curricula -> Match Main teacher). */
	onReset?: () => void;
	onPickModel: (entry: ModelCatalogEntry, clampedThinking: ThinkingLevel) => void;
	onPickThinking: (level: ThinkingLevel) => void;
	/** Optional leading slot (e.g., ChatGPT / Native Subscription background access consent). */
	leading?: ReactNode;
	/** Optional layout/testid overrides so legacy test pins stay green. */
	modelTriggerTestid?: string;
	modelMenuTestid?: string;
	thinkingTriggerTestid?: string;
	thinkingMenuTestid?: string;
	cacheTriggerTestid?: string;
	cacheMenuTestid?: string;
	resetTestid?: string;
	modelWidthClass?: string;
	thinkingWidthClass?: string;
	align?: "left" | "right";
	/** When true, always render raw `prettyModel` regardless of Developer mode (optional override). */
	preferRawLabel?: boolean;
	className?: string;
}

/**
 * Canonical shared `<ModelSlotPicker />` (`#16`, `ST7`): unifies Model + Thinking
 * (+ optional Cache + optional Reset) across Settings → Teacher, Settings → Curricula,
 * and Setup Step 2 with identical trigger geometry and downward `MenuShell` direction.
 */
export function ModelSlotPicker({
	ariaPrefix,
	testidPrefix,
	models,
	selectedModel,
	fallbackModel,
	fallbackLabel,
	thinkingLevel,
	cacheRetention,
	onCacheRetentionChange,
	visionOnly = false,
	emptyFooter,
	menuFooter,
	onReset,
	onPickModel,
	onPickThinking,
	leading,
	modelTriggerTestid,
	modelMenuTestid,
	thinkingTriggerTestid,
	thinkingMenuTestid,
	cacheTriggerTestid,
	cacheMenuTestid,
	resetTestid,
	modelWidthClass,
	thinkingWidthClass,
	align = "right",
	preferRawLabel = false,
	className,
}: ModelSlotPickerProps) {
	const developerMode = useDeveloperMode();
	const interactions = useInteractionLayers();
	const [openKind, setOpenKind] = useState<"model" | "thinking" | "cache" | null>(null);
	const anchorRef = useRef<HTMLSpanElement>(null);

	const mTriggerId = modelTriggerTestid ?? `${testidPrefix}-model`;
	const mMenuId = modelMenuTestid ?? `${testidPrefix}-model-menu`;
	const tTriggerId = thinkingTriggerTestid ?? `${testidPrefix}-thinking`;
	const tMenuId = thinkingMenuTestid ?? `${testidPrefix}-thinking-menu`;
	const cTriggerId = cacheTriggerTestid ?? `${testidPrefix}-cache`;
	const cMenuId = cacheMenuTestid ?? `${testidPrefix}-cache-menu`;
	const rButtonId = resetTestid ?? `${testidPrefix}-reset`;

	useEffect(() => {
		if (openKind === null) return;
		const activeMenuId =
			openKind === "model" ? mMenuId : openKind === "thinking" ? tMenuId : cMenuId;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>(`[data-testid="${activeMenuId}"]`))) {
				return;
			}
			const target = e.target as Node;
			if (anchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) setOpenKind(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [openKind, interactions, mMenuId, tMenuId, cMenuId]);

	const formatModelName = (id: string) =>
		developerMode || preferRawLabel ? prettyModel(id) : humanModelLabel(id);

	const effectiveCoord = selectedModel ?? fallbackModel;
	const catalogEntry = effectiveCoord
		? models?.find((m) => m.id === effectiveCoord.id && m.provider === effectiveCoord.provider)
		: undefined;

	const slotModels = visionOnly
		? models?.filter((m) => isVisionSelectable(m, CUSTOM_PROVIDER.id))
		: models;

	const supportedLevels: readonly ThinkingLevel[] = catalogEntry
		? catalogEntry.supportedLevels
		: effectiveCoord
			? THINKING_LEVELS
			: [];

	const effectiveThinking = catalogEntry
		? clampThinkingLevelClient((thinkingLevel || undefined) as ThinkingLevel | undefined, catalogEntry.supportedLevels)
		: thinkingLevel || undefined;

	const modelDisplayValue = selectedModel
		? formatModelName(selectedModel.id)
		: fallbackModel
			? `${fallbackLabel ?? "Match Main teacher"} (${formatModelName(fallbackModel.id)})`
			: fallbackLabel ?? "—";

	const thinkingDisplayValue = effectiveCoord
		? effectiveThinking
			? THINKING_LABEL[effectiveThinking as ThinkingLevel] ?? effectiveThinking
			: "—"
		: "—";

	const modelHint = selectedModel
		? `${selectedModel.provider}:${selectedModel.id}`
		: fallbackModel
			? `${fallbackModel.provider}:${fallbackModel.id}`
			: undefined;

	const resolvedFooter =
		slotModels && slotModels.length === 0
			? emptyFooter ?? "No models yet — connect a provider in Providers"
			: menuFooter;

	const modelTrigger = (
		<SettingsMenuTrigger
			value={modelDisplayValue}
			aria-label={`${ariaPrefix} model`}
			aria-expanded={openKind === "model"}
			data-testid={mTriggerId}
			onClick={() => setOpenKind(openKind === "model" ? null : "model")}
			className={modelWidthClass ?? MODEL_SLOT_TRIGGER_WIDTH}
		/>
	);

	return (
		<span
			ref={anchorRef}
			className={cn(
				"relative flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-start gap-2 sm:flex-nowrap sm:justify-end",
				className,
			)}
		>
			{leading}
			{modelHint ? <Hint label={modelHint}>{modelTrigger}</Hint> : modelTrigger}
			<SettingsMenuTrigger
				value={thinkingDisplayValue}
				aria-label={`${ariaPrefix} thinking`}
				aria-expanded={openKind === "thinking"}
				data-testid={tTriggerId}
				disabled={!effectiveCoord}
				onClick={() => {
					if (effectiveCoord) setOpenKind(openKind === "thinking" ? null : "thinking");
				}}
				className={thinkingWidthClass ?? THINKING_SLOT_TRIGGER_WIDTH}
			/>
			{onCacheRetentionChange && (
				<SettingsMenuTrigger
					value={cacheRetentionLabel(cacheRetention)}
					aria-label={`${ariaPrefix} cache retention`}
					aria-expanded={openKind === "cache"}
					data-testid={cTriggerId}
					unavailable={!selectedModel}
					onClick={() => {
						if (selectedModel) setOpenKind(openKind === "cache" ? null : "cache");
					}}
					className="w-40 shrink-0"
				/>
			)}
			{onReset && (
				<button
					type="button"
					data-testid={rButtonId}
					onClick={() => {
						setOpenKind(null);
						onReset();
					}}
					className="shrink-0 cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 transition-colors hover:text-[var(--chalk)] hover:underline"
				>
					Reset
				</button>
			)}

			{openKind === "model" && (
				<MenuShell
					preferredSide="down"
					align={align}
					anchorTestid={mTriggerId}
					testid={mMenuId}
					onClose={() => {
						setOpenKind(null);
						return "closed";
					}}
					menuClass="flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
				>
					<ModelMenuList
						models={models}
						effectiveId={selectedModel?.id ?? fallbackModel?.id}
						effectiveProvider={selectedModel?.provider ?? fallbackModel?.provider}
						vision={visionOnly}
						onPick={(entry) => {
							const nextLevel = clampThinkingLevelClient(
								(thinkingLevel || undefined) as ThinkingLevel | undefined,
								entry.supportedLevels,
							);
							onPickModel(entry, nextLevel);
							setOpenKind(null);
						}}
						footer={resolvedFooter}
					/>
				</MenuShell>
			)}

			{openKind === "thinking" && effectiveCoord && (
				<MenuShell
					preferredSide="down"
					align={align}
					anchorTestid={tTriggerId}
					testid={tMenuId}
					onClose={() => {
						setOpenKind(null);
						return "closed";
					}}
					menuClass="flex w-44 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
				>
					<ThinkingMenuList
						levels={supportedLevels.map(String)}
						effectiveLevel={effectiveThinking}
						onPick={(level) => {
							onPickThinking(level as ThinkingLevel);
							setOpenKind(null);
						}}
					/>
				</MenuShell>
			)}

			{openKind === "cache" && onCacheRetentionChange && (
				<MenuShell
					preferredSide="down"
					align={align}
					anchorTestid={cTriggerId}
					testid={cMenuId}
					onClose={() => {
						setOpenKind(null);
						return "closed";
					}}
					menuClass="flex w-80 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
				>
					<CacheRetentionMenu
						value={cacheRetention}
						onPick={(next) => {
							onCacheRetentionChange(next);
							setOpenKind(null);
						}}
					/>
				</MenuShell>
			)}
		</span>
	);
}
