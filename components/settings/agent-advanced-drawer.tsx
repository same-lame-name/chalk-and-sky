"use client";

import { useEffect, useRef, useState } from "react";
import {
	COMPACTION_THRESHOLD_FLOOR,
	EXTRACTION_CHUNK_TOKENS_FLOOR,
	FACTORY_SETTINGS,
	MATERIALS_MAX_FOLDER_FILES_MAX,
	MATERIALS_MAX_FOLDER_FILES_MIN,
	MATERIALS_MAX_FOLDER_TEXT_MB_MAX,
	MATERIALS_MAX_FOLDER_TEXT_MB_MIN,
	MODEL_SLOTS,
	MOTION_CONTRACT,
	type AgentSettings,
	type CompactionSettings,
	type GraphSettings,
	type MaterialsSettings,
	type ModelSlotName,
	type ModelsSettings,
} from "@/src/core";
import { useInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { prefersReducedMotion } from "@/components/motion";
import { highlightArrivalElement } from "@/components/platform/arrival-spotlight";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CacheRetentionMenu, cacheRetentionLabel } from "./cache-retention-menu.tsx";
import { CommitInput, SettingsDisclosure, SettingsGroup, SettingsMenuTrigger, SettingsRow, Toggle } from "./controls.tsx";
import { PromptSegmentDialog, type PromptDeleteOutcome, type PromptSaveOutcome } from "./prompt-segment-dialog";
import { PromptSegmentRow, promptSegmentName } from "./prompt-segment-row";
import type { SettingsNavigationIntent } from "./settings-dialog-host.tsx";
import {
	composeSlotCacheRetention,
	composeWorkerRequestConcurrency,
	sectionedSegments,
	SLOT_META,
	type PromptRow,
	type PromptView,
} from "./agent-settings-helpers.ts";

export function AgentAdvancedDrawer({
	agent,
	models,
	graph,
	resolvedExtractionChunkTokens,
	resolvedWorkerConcurrency,
	resolvedMaterials,
	compaction,
	resolvedCompaction,
	prompts,
	promptsFailed,
	developerMode = false,
	switchPending,
	switchError,
	navigationIntent,
	navigationTick = 0,
	onModelsChange,
	onGraphChange,
	onSectionChange,
	onCompactionChange,
	onReadPrompts,
	onSwitchSegment,
	onSaveSegment,
	onDeleteSegment,
}: {
	agent: AgentSettings | undefined;
	models: ModelsSettings | undefined;
	graph: GraphSettings | undefined;
	resolvedExtractionChunkTokens: number;
	resolvedWorkerConcurrency: number;
	resolvedMaterials: Required<MaterialsSettings>;
	compaction: CompactionSettings | undefined;
	resolvedCompaction: Required<CompactionSettings>;
	prompts: PromptView | null;
	promptsFailed: boolean;
	developerMode?: boolean;
	switchPending: boolean;
	switchError: string | null;
	navigationIntent?: SettingsNavigationIntent;
	navigationTick?: number;
	onModelsChange: (next: ModelsSettings) => void;
	onGraphChange?: (next: GraphSettings) => boolean | Promise<boolean>;
	onSectionChange: (next: AgentSettings) => boolean | Promise<boolean>;
	onCompactionChange: (next: CompactionSettings) => boolean | Promise<boolean>;
	onReadPrompts: () => void;
	onSwitchSegment: (path: string, on: boolean) => void | Promise<void>;
	onSaveSegment: (path: string, text: string, writeText: boolean) => Promise<PromptSaveOutcome>;
	onDeleteSegment: (path: string) => Promise<PromptDeleteOutcome>;
}) {
	const [workerConcurrencyError, setWorkerConcurrencyError] = useState<string | null>(null);
	const [openSegment, setOpenSegment] = useState<{ info: PromptRow; mode: "view" | "edit"; anchor: HTMLElement | null } | null>(null);
	const [openCacheSlot, setOpenCacheSlot] = useState<ModelSlotName | null>(null);
	const [highlightedAgent, setHighlightedAgent] = useState<string | null>(null);
	const cacheAnchorRef = useRef<HTMLSpanElement>(null);
	const interactions = useInteractionLayers();

	const engineForceOpenTick =
		navigationIntent?.openDrawer === "engine" ? Math.max(1, navigationTick) : 0;
	const promptsForceOpenTick =
		navigationIntent?.openDrawer === "prompts" ? Math.max(1, navigationTick) : 0;

	useEffect(() => {
		if (openCacheSlot === null) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>(`[data-testid="slot-cache-menu-${openCacheSlot}"]`))) {
				return;
			}
			const target = e.target as Node;
			if (cacheAnchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) setOpenCacheSlot(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [openCacheSlot, interactions]);

	// Deep-open scroll & quiet arrival spotlight when jumping from Curricula → System prompts.
	// Waits for async prompts data to mount and for the disclosure expansion to settle.
	// Latch `lastScrolledNavKeyRef` only once the scroll actually executes so React StrictMode's
	// dev-mode mount->cleanup->remount cycle never cancels the pending scroll permanently.
	const lastScrolledNavKeyRef = useRef<string | null>(null);
	useEffect(() => {
		if (navigationIntent?.openDrawer !== "prompts" || !navigationIntent.focusAgent || prompts === null) return;
		const focusId = navigationIntent.focusAgent;
		const navKey = `${navigationTick}:${focusId}`;
		if (lastScrolledNavKeyRef.current === navKey) return;
		setHighlightedAgent(focusId);

		const scrollAndSpotlight = () => {
			const el = document.querySelector<HTMLElement>(`[data-testid="prompt-section-${focusId}"]`);
			if (!el) return;
			lastScrolledNavKeyRef.current = navKey;
			el.scrollIntoView?.({
				block: "start",
				behavior: prefersReducedMotion() ? "auto" : "smooth",
			});
			highlightArrivalElement(el, { kind: "source", durationMs: 2400 });
		};

		const initialDelay = prefersReducedMotion() ? 20 : Math.min(260, MOTION_CONTRACT.durationMs.open);
		const timer = window.setTimeout(() => {
			scrollAndSpotlight();
		}, initialDelay);
		const settleTimer = window.setTimeout(() => {
			const el = document.querySelector<HTMLElement>(`[data-testid="prompt-section-${focusId}"]`);
			el?.scrollIntoView?.({
				block: "nearest",
				behavior: "auto",
			});
		}, initialDelay + 140);
		const clearTimer = window.setTimeout(() => {
			setHighlightedAgent((cur) => (cur === focusId ? null : cur));
		}, 2600);
		return () => {
			window.clearTimeout(timer);
			window.clearTimeout(settleTimer);
			window.clearTimeout(clearTimer);
		};
	}, [navigationIntent, navigationTick, prompts]);

	return (
		<div className="mt-6 flex flex-col gap-3">
			<SettingsDisclosure
				testid="agent-engine-drawer"
				forceOpenTick={engineForceOpenTick}
				onOpenChange={(isOpen) => {
					if (!isOpen) setOpenCacheSlot(null);
				}}
				summary={<span>Advanced engine</span>}
				bodyClassName="mt-3 flex flex-col gap-5 border-t border-[var(--line)] pt-4"
			>
				<SettingsGroup label="Prompt cache retention" testid="group-cache-retention">
					{MODEL_SLOTS.map((slot) => {
						const override = models?.[slot];
						const isOpen = openCacheSlot === slot;
						return (
							<SettingsRow
								key={slot}
								label={SLOT_META[slot].label}
								hint="Controls how long provider prompt caches stay warm for this slot."
								testid={`slot-cache-row-${slot}`}
							>
								<span ref={isOpen ? cacheAnchorRef : undefined} className="relative flex items-center">
									<SettingsMenuTrigger
										value={cacheRetentionLabel(override?.cacheRetention)}
										aria-label={`${SLOT_META[slot].label} cache retention`}
										aria-expanded={isOpen}
										data-testid={`slot-cache-${slot}`}
										unavailable={!override?.model}
										onClick={() => {
											if (!override?.model) return;
											setOpenCacheSlot(isOpen ? null : slot);
										}}
										className="w-40"
									/>
									{isOpen && (
										<MenuShell
											preferredSide="down"
											anchorTestid={`slot-cache-${slot}`}
											testid={`slot-cache-menu-${slot}`}
											onClose={() => {
												setOpenCacheSlot(null);
												return "closed";
											}}
											menuClass="flex w-80 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
										>
											<CacheRetentionMenu
												value={override?.cacheRetention}
												onPick={(value) => {
													onModelsChange(composeSlotCacheRetention(models, slot, value));
													setOpenCacheSlot(null);
												}}
											/>
										</MenuShell>
									)}
								</span>
							</SettingsRow>
						);
					})}
				</SettingsGroup>

				<SettingsGroup label="Background workers" testid="group-workers">
					<SettingsRow
						label="Concurrent worker requests"
						hint="Maximum simultaneous background-worker model requests. Direct conversations are not limited."
						testid="worker-request-concurrency-row"
					>
						<div
							className="flex flex-col items-end gap-1"
							onChangeCapture={() => setWorkerConcurrencyError(null)}
							onBlurCapture={(event) => {
								if (event.target instanceof HTMLInputElement && event.target.validity.badInput) {
									event.stopPropagation();
									setWorkerConcurrencyError("Enter a positive, safely representable whole number.");
								}
							}}
						>
							<CommitInput
								type="number"
								min={1}
								step={1}
								value={String(agent?.workerRequestConcurrency ?? "")}
								placeholder={String(resolvedWorkerConcurrency)}
								ariaLabel="Concurrent worker requests"
								testid="input-worker-request-concurrency"
								onCommit={(value) => {
									const next = composeWorkerRequestConcurrency(agent, value);
									setWorkerConcurrencyError(next.ok ? null : next.error);
									return next.ok ? onSectionChange(next.settings) : false;
								}}
							/>
							{workerConcurrencyError && <p role="alert" className="text-xs text-[var(--miss)]">{workerConcurrencyError}</p>}
						</div>
					</SettingsRow>
				</SettingsGroup>

				<SettingsGroup label="Context compaction" testid="group-context">
					<SettingsRow
						label="Compaction threshold"
						hint={`Token count that triggers automatic conversation summary (min ${COMPACTION_THRESHOLD_FLOOR.toLocaleString()}, default ${FACTORY_SETTINGS.compaction.thresholdTokens.toLocaleString()}; auto-clamps to fit smaller model windows).`}
						testid="compaction-row-threshold"
					>
						<CommitInput
							type="number"
							value={String(compaction?.thresholdTokens ?? "")}
							placeholder={String(resolvedCompaction.thresholdTokens)}
							ariaLabel="compaction threshold"
							testid="input-compaction-threshold"
							onCommit={(v) => {
								if (v === "") {
									return onCompactionChange({ ...compaction, thresholdTokens: undefined });
								}
								const n = Number(v);
								if (!Number.isFinite(n) || n <= 0) return false;
								return onCompactionChange({
									...compaction,
									thresholdTokens: Math.max(COMPACTION_THRESHOLD_FLOOR, Math.round(n)),
								});
							}}
						/>
					</SettingsRow>
					<SettingsRow
						label="Include reasoning in token estimates (OpenAI Responses only)"
						hint="Use saved output-token usage to account for replayed reasoning on matching OpenAI Responses models. Off uses the original text-based estimate."
						testid="compaction-row-reasoning"
					>
						<Toggle
							label="Include reasoning in token estimates (OpenAI Responses only)"
							checked={resolvedCompaction.includeReasoning}
							onChange={(includeReasoning) => onCompactionChange({ ...compaction, includeReasoning })}
						/>
					</SettingsRow>
				</SettingsGroup>

				<SettingsGroup label="Study materials" testid="group-materials">
					<SettingsRow
						label="Max files per folder"
						hint={`Supported files indexed per attached folder (${MATERIALS_MAX_FOLDER_FILES_MIN}–${MATERIALS_MAX_FOLDER_FILES_MAX}, default ${resolvedMaterials.maxFolderFiles}).`}
						testid="materials-row-max-files"
					>
						<CommitInput
							type="number"
							min={MATERIALS_MAX_FOLDER_FILES_MIN}
							max={MATERIALS_MAX_FOLDER_FILES_MAX}
							step={1}
							value={String(agent?.materials?.maxFolderFiles ?? "")}
							placeholder={String(resolvedMaterials.maxFolderFiles)}
							ariaLabel="Max files per attached folder"
							testid="input-materials-max-folder-files"
							onCommit={(v) => {
								const trimmed = v.trim();
								const prev = agent?.materials ?? {};
								if (trimmed === "") {
									const nextMat = { ...prev };
									delete nextMat.maxFolderFiles;
									return onSectionChange({
										...agent,
										materials: Object.keys(nextMat).length > 0 ? nextMat : undefined,
									});
								}
								const n = Number(trimmed);
								if (!Number.isFinite(n)) return false;
								const clamped = Math.max(
									MATERIALS_MAX_FOLDER_FILES_MIN,
									Math.min(MATERIALS_MAX_FOLDER_FILES_MAX, Math.round(n)),
								);
								return onSectionChange({
									...agent,
									materials: { ...prev, maxFolderFiles: clamped },
								});
							}}
						/>
					</SettingsRow>
					<SettingsRow
						label="Max text per folder (MiB)"
						hint={`Extracted text ceiling per attached folder (${MATERIALS_MAX_FOLDER_TEXT_MB_MIN}–${MATERIALS_MAX_FOLDER_TEXT_MB_MAX} MiB, default ${resolvedMaterials.maxFolderTextMb}).`}
						testid="materials-row-max-text-mb"
					>
						<CommitInput
							type="number"
							min={MATERIALS_MAX_FOLDER_TEXT_MB_MIN}
							max={MATERIALS_MAX_FOLDER_TEXT_MB_MAX}
							step={1}
							value={String(agent?.materials?.maxFolderTextMb ?? "")}
							placeholder={String(resolvedMaterials.maxFolderTextMb)}
							ariaLabel="Max extracted text per attached folder in MiB"
							testid="input-materials-max-folder-text-mb"
							onCommit={(v) => {
								const trimmed = v.trim();
								const prev = agent?.materials ?? {};
								if (trimmed === "") {
									const nextMat = { ...prev };
									delete nextMat.maxFolderTextMb;
									return onSectionChange({
										...agent,
										materials: Object.keys(nextMat).length > 0 ? nextMat : undefined,
									});
								}
								const n = Number(trimmed);
								if (!Number.isFinite(n)) return false;
								const clamped = Math.max(
									MATERIALS_MAX_FOLDER_TEXT_MB_MIN,
									Math.min(MATERIALS_MAX_FOLDER_TEXT_MB_MAX, Math.round(n)),
								);
								return onSectionChange({
									...agent,
									materials: { ...prev, maxFolderTextMb: clamped },
								});
							}}
						/>
					</SettingsRow>
				</SettingsGroup>

				{onGraphChange && (
					<SettingsGroup label="Your Sky extraction" testid="group-sky-extraction">
						<SettingsRow
							label="Extraction chunk budget"
							hint={`Tokens of new conversation batched per Your Sky extraction pass (min ${EXTRACTION_CHUNK_TOKENS_FLOOR.toLocaleString()}, default ${FACTORY_SETTINGS.graph.extractionChunkTokens.toLocaleString()}).`}
							testid="graph-row-chunk-tokens"
						>
							<CommitInput
								type="number"
								value={String(graph?.extractionChunkTokens ?? "")}
								placeholder={String(resolvedExtractionChunkTokens)}
								ariaLabel="extraction chunk budget"
								testid="input-chunk-tokens"
								onCommit={(v) => {
									if (v === "") {
										return onGraphChange({ ...graph, extractionChunkTokens: undefined });
									}
									const n = Number(v);
									if (!Number.isFinite(n) || n <= 0) return false;
									return onGraphChange({
										...graph,
										extractionChunkTokens: Math.max(EXTRACTION_CHUNK_TOKENS_FLOOR, Math.round(n)),
									});
								}}
							/>
						</SettingsRow>
					</SettingsGroup>
				)}
			</SettingsDisclosure>

			<SettingsDisclosure
				testid="agent-prompts-drawer"
				forceOpenTick={promptsForceOpenTick}
				summary={<span>System prompts</span>}
				bodyClassName="mt-3 flex flex-col gap-4 border-t border-[var(--line)] pt-4"
			>
				<div data-testid="group-prompts" className="flex flex-col gap-3">
					<p className="font-ui text-[length:var(--lh-ui-meta)] text-[var(--dust)]">
						View the built-in instructions or add an override for any segment.
					</p>
					{promptsFailed && (
						<div className="flex items-center gap-2">
							<p role="alert" className="text-xs text-[var(--miss)]">Couldn&apos;t load prompt segments.</p>
							<Button type="button" size="xs" variant="outline" onClick={onReadPrompts}>Retry</Button>
						</div>
					)}
					{prompts === null ? (
						!promptsFailed && <p className="text-xs text-[var(--dust)]">Prompt segments will appear once loaded.</p>
					) : (
						<div className="flex flex-col gap-3">
							{sectionedSegments(prompts).map((section) => (
								<div
									key={section.id}
									data-testid={`prompt-section-${section.id}`}
									className={cn(
										"overflow-hidden rounded-xl border border-[var(--line)]/85 bg-[var(--board-raised)]/35 transition-colors duration-[var(--lh-dur-open)] motion-reduce:transition-none",
										highlightedAgent === section.id &&
											"border-[var(--ink)]/50 bg-[var(--ink-wash)]/45 ring-1 ring-inset ring-[var(--ink)]/35",
									)}
								>
									<div
										data-testid={`prompt-section-header-${section.id}`}
										className="flex items-center justify-between gap-2 border-b border-[var(--line)]/70 bg-[var(--board)]/85 px-3.5 py-2"
									>
										<h4 className="font-title text-[length:var(--lh-ui-body)] font-semibold tracking-tight text-[var(--chalk)]">
											{section.label}
										</h4>
										<span className="font-ui text-[length:var(--lh-ui-micro)] tabular-nums text-[var(--dust)]">
											{section.segments.length} {section.segments.length === 1 ? "segment" : "segments"}
										</span>
									</div>
									<div className="flex flex-col">
										{section.segments.map((info) => (
											<PromptSegmentRow
												key={info.path}
												path={info.path}
												description={info.description}
												usageHint={info.usageHint}
												layer={info.layer}
												conditionHint={info.conditionHint}
												developerMode={developerMode}
												hasOverride={info.overrideText !== null}
												enabled={info.enabled}
												busy={promptsFailed}
												switching={switchPending}
												error={switchError === info.path ? "Couldn't switch prompt versions." : undefined}
												onView={(anchor) => setOpenSegment({ info, mode: "view", anchor })}
												onEdit={(anchor) => setOpenSegment({ info, mode: "edit", anchor })}
												onToggle={(on) => void onSwitchSegment(info.path, on)}
											/>
										))}
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			</SettingsDisclosure>

			{openSegment && (
				<PromptSegmentDialog
					name={promptSegmentName(openSegment.info.path)}
					source={openSegment.info.sourceText}
					override={openSegment.info.overrideText}
					mode={openSegment.mode}
					returnFocusFallback={openSegment.anchor}
					onSave={(text, writeText) => onSaveSegment(openSegment.info.path, text, writeText)}
					onDelete={() => onDeleteSegment(openSegment.info.path)}
					onClose={() => setOpenSegment(null)}
				/>
			)}
		</div>
	);
}
