"use client";
/**
 * The Teacher / Agent section (`UI-WS5`):
 * - 3 canonical model slots using shared `<ModelSlotPicker />`
 * - Classroom tools & search preference + File access with native Electron folder picker
 * - Separated `Advanced engine` (Cache, Concurrency, Compaction, Study materials, Sky extraction)
 *   and deep-openable `System prompts` disclosures
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRightIcon, CheckIcon, FolderOpenIcon } from "lucide-react";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { useSettingsSaved } from "@/components/settings-signal";
import { useModelCatalog } from "@/components/model-catalog";
import { Hint } from "@/components/ui/hint";
import type { PromptDeleteOutcome, PromptSaveOutcome } from "./prompt-segment-dialog";
import {
	MODEL_SLOTS,
	SEARCH_ENGINES,
	resolveSettings,
	type AgentSettings,
	type CompactionSettings,
	type GraphSettings,
	type ModelSlotName,
	type ModelsSettings,
	type SearchEngineId,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { SettingsGroup, SettingsRow, SettingsMenuTrigger, Toggle } from "./controls.tsx";
import { CatalogNoticeStrip, RefreshModelsButton } from "./refresh-models-button";
import { ChatGPTBackgroundAccess } from "./chatgpt-connection";
import { NativeSubscriptionBackgroundAccess } from "./subscription-connections";
import { useSettingsDialog, type SettingsNavigationIntent } from "./settings-dialog-host.tsx";
import { AgentAdvancedDrawer } from "./agent-advanced-drawer.tsx";
import { ModelSlotColumnHeaders, ModelSlotPicker } from "./model-slot-picker.tsx";
import {
	composeAddFolder, composeFileRestriction, composePromptSwitch, composeQuizMechanics,
	composeRemoveFolder, composeSearchEngine, composeSlotModel, composeTool,
	isFolderEntry, SLOT_META, TOGGLE_TOOLS, TOOL_LABELS,
	type PromptView, type SegmentInfo,
} from "./agent-settings-helpers.ts";

export {
	composeAddFolder, composeFileRestriction, composeGraphTools, composePromptSwitch,
	composeQuizMechanics, composeRemoveFolder, composeSearchEngine, composeSlotCacheRetention,
	composeSlotModel, composeTool, composeWorkerRequestConcurrency, isFolderEntry,
	PROMPT_IN_USE_HINT, sectionedSegments, TOGGLE_TOOLS, type PromptSection,
} from "./agent-settings-helpers.ts";

export function AgentSection({
	agent,
	fileAccessError,
	models,
	graph,
	compaction,
	developerMode = false,
	navigationIntent,
	navigationTick,
	onSectionChange,
	onModelsChange,
	onGraphChange,
	onCompactionChange,
}: {
	agent: AgentSettings | undefined;
	fileAccessError?: string | null;
	models: ModelsSettings | undefined;
	graph: GraphSettings | undefined;
	compaction: CompactionSettings | undefined;
	developerMode?: boolean;
	navigationIntent?: SettingsNavigationIntent;
	navigationTick?: number;
	onSectionChange: (next: AgentSettings) => boolean | Promise<boolean>;
	onModelsChange: (next: ModelsSettings) => void;
	onGraphChange?: (next: GraphSettings) => boolean | Promise<boolean>;
	onCompactionChange: (next: CompactionSettings) => boolean | Promise<boolean>;
}) {
	const {
		catalog: body,
		failed: catalogFailed,
		manualRefreshing: catalogManualRefreshing,
		lastOutcome: catalogLastOutcome,
		remoteWarning: catalogRemoteWarning,
		refresh: refreshCatalog,
	} = useModelCatalog();
	const liveErrorEntries = Object.entries(body?.liveErrors ?? {});
	const catalog = body?.models;
	const slots = body?.slots;
	const [folderInput, setFolderInput] = useState("");
	const [folderError, setFolderError] = useState<string | null>(null);
	const [search, setSearch] = useState<{ available: boolean; engine: string | null; reason: string } | null>(null);
	const [engineKeys, setEngineKeys] = useState<Partial<Record<SearchEngineId, boolean>>>({});
	const [prompts, setPrompts] = useState<PromptView | null>(null);
	const [promptsFailed, setPromptsFailed] = useState(false);
	const latestAgent = useRef(agent);
	latestAgent.current = agent;
	const [switchPending, setSwitchPending] = useState(false);
	const [switchError, setSwitchError] = useState<string | null>(null);
	const [searchMenuOpen, setSearchMenuOpen] = useState(false);
	const searchAnchorRef = useRef<HTMLSpanElement>(null);
	const interactions = useInteractionLayers();

	const refreshSearch = () =>
		fetch("/api/search")
			.then((r) => r.json())
			.then((data: { available: boolean; engine: string | null; reason: string }) => setSearch(data))
			.catch(() => setSearch(null));

	const readPrompts = useCallback(() => {
		fetch("/api/settings/prompts")
			.then((r) => {
				if (!r.ok) throw new Error("load failed");
				return r.json() as Promise<PromptView>;
			})
			.then((data: PromptView) => {
				setPrompts(data);
				setPromptsFailed(false);
			})
			.catch(() => setPromptsFailed(true));
	}, []);

	useSettingsSaved((section) => {
		if (section === "agent") readPrompts();
	});

	useEffect(() => {
		fetch("/api/settings/prompts")
			.then((r) => r.json())
			.then((data: PromptView) => setPrompts(data))
			.catch(() => setPrompts(null));
		fetch("/api/keys")
			.then((r) => r.json())
			.then((data: { keys: { id: string; present: boolean }[] }) => {
				const present: Partial<Record<SearchEngineId, boolean>> = {};
				for (const { id, envVar } of SEARCH_ENGINES) {
					present[id] = data.keys.some((k) => k.id === envVar && k.present);
				}
				setEngineKeys(present);
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		refreshSearch();
	}, [agent?.search?.engine]);

	useEffect(() => {
		if (!searchMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="search-engine-menu"]'))) return;
			const target = e.target as Node;
			if (searchAnchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) setSearchMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [searchMenuOpen, interactions]);

	async function switchSegment(path: string, on: boolean) {
		if (switchPending) return;
		setSwitchPending(true);
		setSwitchError(null);
		try {
			const ok = await onSectionChange(composePromptSwitch(latestAgent.current, path, on));
			if (ok) {
				const update = (list: SegmentInfo[] | undefined) => list?.map((s) => (s.path === path ? { ...s, enabled: on } : s));
				setPrompts((view) => {
					if (!view) return view;
					const next: PromptView = {};
					for (const [key, list] of Object.entries(view)) {
						if (list !== undefined) next[key] = update(list);
					}
					return next;
				});
			} else {
				setSwitchError(path);
			}
		} catch {
			setSwitchError(path);
		} finally {
			readPrompts();
			setSwitchPending(false);
		}
	}

	async function saveSegment(path: string, text: string, writeText: boolean): Promise<PromptSaveOutcome> {
		try {
			if (writeText) {
				const res = await fetch(`/api/settings/prompts/${path}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ text }),
				});
				if (!res.ok) return "save-failed";
			}
		} catch {
			return "save-failed";
		}
		try {
			const ok = await onSectionChange(composePromptSwitch(latestAgent.current, path, true));
			return ok ? "saved" : "activation-failed";
		} catch {
			return "activation-failed";
		} finally {
			readPrompts();
		}
	}

	async function deleteSegment(path: string): Promise<PromptDeleteOutcome> {
		try {
			const res = await fetch(`/api/settings/prompts/${path}`, { method: "DELETE" });
			if (!res.ok) return "delete-failed";
			if (latestAgent.current?.prompts?.[path] === true) {
				await onSectionChange(composePromptSwitch(latestAgent.current, path, false));
			}
			readPrompts();
			return "deleted";
		} catch {
			return "delete-failed";
		}
	}

	const engineOption = (
		id: SearchEngineId | "auto",
		label: string,
		active: boolean,
		live: boolean | null,
		onPick: () => void,
	) => (
		<button
			key={id}
			type="button"
			data-testid={`engine-option-${id}`}
			onClick={onPick}
			className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted ${
				active ? "bg-muted/60 text-card-foreground" : "text-card-foreground"
			}`}
		>
			<span>{label}</span>
			<span className="inline-flex items-center gap-1 text-muted-foreground">
				{live === null
					? active && <CheckIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
					: live
						? (
							<>
								<CheckIcon aria-hidden="true" className="size-3 text-[var(--tick)]" />
								<span>key</span>
							</>
						)
						: <span>no key</span>}
			</span>
		</button>
	);

	const resolvedAgent = resolveSettings(agent === undefined ? null : { version: 1, agent }).agent;
	const resolvedCompaction = resolveSettings(
		compaction === undefined ? null : { version: 1, compaction },
	).compaction;
	const resolvedGraph = resolveSettings(graph === undefined ? null : { version: 1, graph }).graph;
	const settingsDialog = useSettingsDialog();
	const noModelsAvailable = Array.isArray(catalog) && catalog.length === 0;

	const freeQuiz = agent?.tools?.explain === true;
	const folders = agent?.fileAccess?.folders ?? [];
	const restricted = Boolean(fileAccessError) || agent?.fileAccess?.restricted === true;
	const effectiveAgent = fileAccessError ? { ...agent, fileAccess: { restricted: true, folders } } : agent;
	const addFolder = () => {
		const next = folderInput.trim();
		if (!isFolderEntry(next)) {
			setFolderError("Enter an absolute path or ~/folder.");
			return;
		}
		if (!folders.includes(next)) onSectionChange(composeAddFolder(effectiveAgent, next));
		setFolderInput("");
		setFolderError(null);
	};
	const desktopFolderPicker =
		typeof window !== "undefined" ? window.lh?.chooseAttachmentFolder : undefined;
	const browseAndAddFolder = async () => {
		if (!desktopFolderPicker) return;
		try {
			const picked = await desktopFolderPicker();
			if (picked && isFolderEntry(picked) && !folders.includes(picked)) {
				await onSectionChange(composeAddFolder(effectiveAgent, picked));
				setFolderError(null);
			}
		} catch {
			// User cancelled or IPC unavailable.
		}
	};

	const engine = agent?.search?.engine ?? null;
	const anySearchKey = SEARCH_ENGINES.some(({ id }) => engineKeys[id] === true);

	return (
		<>
			<SettingsGroup
				label="Models"
				testid="group-models"
				trailing={
					<RefreshModelsButton
						refreshing={catalogManualRefreshing}
						failed={catalogFailed || Boolean(catalogRemoteWarning) || liveErrorEntries.length > 0}
						outcome={catalogLastOutcome}
						onRefresh={() => refreshCatalog({ force: true })}
						testId="settings-refresh-models"
					/>
				}
			>
				{noModelsAvailable && (
					<div
						data-testid="agent-no-providers-banner"
						className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ink)]/30 bg-[var(--ink-wash)] px-3.5 py-2.5 font-ui text-xs text-[var(--chalk)]"
					>
						<span>Connect an AI provider first to choose your models.</span>
						<button
							type="button"
							onClick={() => settingsDialog.open("keys")}
							className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--ink)] underline underline-offset-2 hover:opacity-85"
						>
							<span>Open Providers</span>
							<ArrowRightIcon aria-hidden="true" className="size-3.5" />
						</button>
					</div>
				)}
				<ModelSlotColumnHeaders />
				{catalogFailed && (
					<CatalogNoticeStrip tone="error" testId="agent-catalog-error" className="mb-2">
						<span>
							Model catalog could not be loaded. Check your connection and use Refresh models above to try again.
						</span>
					</CatalogNoticeStrip>
				)}
				{!catalogFailed && catalogRemoteWarning && (
					<CatalogNoticeStrip tone="caution" role="status" testId="agent-catalog-warning" className="mb-2">
						<span>{catalogRemoteWarning}</span>
					</CatalogNoticeStrip>
				)}
				{!catalogFailed && liveErrorEntries.length > 0 && (
					<CatalogNoticeStrip tone="caution" role="alert" testId="agent-live-errors" className="mb-2">
						{liveErrorEntries.map(([providerId, msg]) => (
							<p key={providerId}>{msg}</p>
						))}
					</CatalogNoticeStrip>
				)}
				{MODEL_SLOTS.map((slot: ModelSlotName) => {
					const override = models?.[slot];
					const pin = slots?.[slot];
					const coord = override?.model ?? pin?.model;
					return (
						<SettingsRow key={slot} label={SLOT_META[slot].label} hint={SLOT_META[slot].roster} testid={`slot-row-${slot}`}>
							<ModelSlotPicker
								ariaPrefix={SLOT_META[slot].label}
								testidPrefix={`slot-${slot}`}
								modelTriggerTestid={`slot-model-${slot}`}
								modelMenuTestid={`slot-model-menu-${slot}`}
								thinkingTriggerTestid={`slot-thinking-${slot}`}
								thinkingMenuTestid={`slot-thinking-menu-${slot}`}
								models={catalog ?? undefined}
								selectedModel={override?.model}
								thinkingLevel={override?.thinkingLevel}
								visionOnly={slot === "vision"}
								emptyFooter="No models yet — add a provider in Providers"
								menuFooter="Runs every assistant of this tier"
								leading={
									slot !== "strong" ? (
										<>
											<ChatGPTBackgroundAccess provider={coord?.provider} />
											<NativeSubscriptionBackgroundAccess provider={coord?.provider} />
										</>
									) : undefined
								}
								onPickModel={(entry, nextLevel) => {
									onModelsChange(composeSlotModel(models, slot, entry.provider, entry.id, nextLevel));
								}}
								onPickThinking={(level) => {
									const modelId = override?.model?.id ?? "";
									const provider = override?.model?.provider ?? "";
									onModelsChange(composeSlotModel(models, slot, provider, modelId, level));
								}}
							/>
						</SettingsRow>
					);
				})}
			</SettingsGroup>

			<SettingsGroup label="Tools" testid="group-tools">
				<SettingsRow label="Quizzing" hint="How your teacher checks your understanding" testid="quiz-mechanics-row">
					<div role="radiogroup" aria-label="Quizzing mechanics" className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--board-raised)] p-0.5">
						{(["choice", "free"] as const).map((m) => {
							const active = m === "free" ? freeQuiz : !freeQuiz;
							return (
								<button
									key={m}
									type="button"
									role="radio"
									aria-checked={active}
									data-testid={`quiz-mechanics-${m}`}
									onClick={() => onSectionChange(composeQuizMechanics(agent, m))}
									className={cn(
										"h-7 cursor-pointer rounded-md px-2.5 font-ui text-xs font-medium transition-colors",
										active ? "bg-[var(--board)] text-[var(--ink)] ring-1 ring-[var(--line-strong)]" : "text-[var(--dust)] hover:text-[var(--chalk)]",
									)}
								>
									{m === "choice" ? "Multiple choice" : "Free recall"}
								</button>
							);
						})}
					</div>
				</SettingsRow>
				{TOGGLE_TOOLS.map((id) => (
					<SettingsRow key={id} label={TOOL_LABELS[id].label} hint={TOOL_LABELS[id].hint} testid={`tool-row-${id}`}>
						<Toggle
							checked={agent?.tools?.[id] ?? true}
							label={`tool ${id}`}
							onChange={(on) => onSectionChange(composeTool(agent, id, on))}
						/>
					</SettingsRow>
				))}
				<div data-testid="file-access-row" className="flex flex-col gap-2">
					<SettingsRow
						label="File access"
						hint={!restricted
							? "Broad local source access, except protected locations."
							: folders.length ? "Only listed folders and subfolders."
								: "Restricted: no folders allowed. Add a folder to enable access."}
					>
						<div className="flex items-center gap-2 text-xs">
							<span>Restrict to listed folders</span>
							<Toggle checked={restricted} label="Restrict to listed folders" onChange={(on) => onSectionChange(composeFileRestriction(effectiveAgent, on))} />
						</div>
					</SettingsRow>
					{fileAccessError && <p role="alert" data-testid="file-access-config-error" className="text-xs text-[var(--miss)]">{fileAccessError}</p>}
					<div className="flex flex-wrap items-center gap-2 pl-3">
						<input
							value={folderInput}
							aria-label="Allowed folder path"
							data-testid="file-access-add"
							placeholder="Absolute path or ~/folder"
							onChange={(event) => { setFolderInput(event.target.value); setFolderError(null); }}
							onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addFolder(); } }}
							className="h-8 min-w-[200px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
						/>
						<button
							type="button"
							data-testid="file-access-add-button"
							disabled={!folderInput.trim()}
							onClick={addFolder}
							className="h-8 cursor-pointer rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-3 font-ui text-xs text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] disabled:cursor-not-allowed disabled:opacity-40"
						>
							Add folder
						</button>
						{desktopFolderPicker && (
							<button
								type="button"
								data-testid="file-access-browse"
								onClick={() => void browseAndAddFolder()}
								className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs font-medium text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)]"
							>
								<FolderOpenIcon aria-hidden="true" className="size-3.5 text-[var(--dust)]" />
								<span>Choose folder…</span>
							</button>
						)}
					</div>
					{folderError && <p role="alert" data-testid="file-access-input-error" className="pl-3 text-xs text-[var(--miss)]">{folderError}</p>}
					{folders.map((folder) => (
						<div key={folder} data-testid="file-access-folder" className="flex items-center justify-between gap-4 pl-3 text-xs">
							<Hint label={folder} side="top">
								<span className="min-w-0 truncate font-ui text-[var(--dust)]">{folder}</span>
							</Hint>
							<button
								type="button"
								aria-label={`Remove ${folder}`}
								data-testid="file-access-remove"
								onClick={() => onSectionChange(composeRemoveFolder(effectiveAgent, folder))}
								className="cursor-pointer rounded-md px-2 py-0.5 text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
							>
								Remove
							</button>
						</div>
					))}
				</div>
				<SettingsRow label="Search engine" hint={search?.reason ?? undefined} testid="search-engine-row" dimmed={!anySearchKey}>
					<span ref={searchMenuOpen ? searchAnchorRef : undefined} className="relative flex items-center gap-2">
						<SettingsMenuTrigger
							value={SEARCH_ENGINES.find(({ id }) => id === engine)?.label ?? "Automatic"}
							aria-label="Search engine"
							aria-expanded={searchMenuOpen}
							data-testid="search-engine-trigger"
							unavailable={!anySearchKey}
							onClick={() => {
								if (anySearchKey) setSearchMenuOpen((v) => !v);
							}}
						/>
						{searchMenuOpen && (
							<MenuShell
								preferredSide="down"
								anchorTestid="search-engine-trigger"
								testid="search-engine-menu"
								onClose={() => { setSearchMenuOpen(false); return "closed"; }}
								menuClass="flex w-44 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
							>
								{engineOption("auto", "Automatic", engine === null, null, () => {
									onSectionChange(composeSearchEngine(agent, null));
									setSearchMenuOpen(false);
								})}
								{SEARCH_ENGINES.map(({ id, label }) =>
									engineOption(id, label, engine === id, engineKeys[id] ?? false, () => {
										onSectionChange(composeSearchEngine(agent, id));
										setSearchMenuOpen(false);
									}),
								)}
							</MenuShell>
						)}
					</span>
				</SettingsRow>
			</SettingsGroup>

			<AgentAdvancedDrawer
				agent={agent}
				models={models}
				graph={graph}
				resolvedExtractionChunkTokens={resolvedGraph.extractionChunkTokens}
				resolvedWorkerConcurrency={resolvedAgent.workerRequestConcurrency}
				resolvedMaterials={resolvedAgent.materials}
				compaction={compaction}
				resolvedCompaction={resolvedCompaction}
				prompts={prompts}
				promptsFailed={promptsFailed}
				developerMode={developerMode}
				switchPending={switchPending}
				switchError={switchError}
				navigationIntent={navigationIntent}
				navigationTick={navigationTick}
				onModelsChange={onModelsChange}
				onGraphChange={onGraphChange}
				onSectionChange={onSectionChange}
				onCompactionChange={onCompactionChange}
				onReadPrompts={readPrompts}
				onSwitchSegment={switchSegment}
				onSaveSegment={saveSegment}
				onDeleteSegment={deleteSegment}
			/>
		</>
	);
}
