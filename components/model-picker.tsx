"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDownIcon } from "lucide-react";
import type { ChatSettings, CurriculaSettings, ModelCatalogEntry, ModelCatalogResponse, ModelsSettings, UserSettings } from "@/src/core";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { humanModelLabel, prettyModel } from "@/components/usage-format";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { BrailleSpinner } from "@/components/braille-spinner";
import { ModelMenuList, ThinkingMenuList } from "@/components/settings/model-menu";
import { composeSlotModel } from "@/components/settings/agent-section";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { isInputShortcutScopeEligible } from "@/components/plugin-input-focus";
import { ModelPickerPill } from "@/components/model-picker-pill";
import { Hint } from "@/components/ui/hint";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { useModelCatalog } from "@/components/model-catalog";
export { useModelCatalog } from "@/components/model-catalog";
import { clampThinkingLevelClient, defaultOrderLevel, THINKING_LABEL } from "@/components/thinking-default";

/** provider:id → known contextWindow over the cached catalog, mirroring
 * the server's catalogContextLimits join. CLI aliases have no global
 * denominator: the stats bar uses that session's actual CLI report instead.
 * Missing limits always render usage-only, without a hardcoded fallback. */
export function catalogLimits(catalog: Pick<ModelCatalogResponse, "models">): Map<string, number> {
	return new Map(catalog.models.flatMap((m) => m.contextWindow === null ? [] : [[`${m.provider}:${m.id}`, m.contextWindow] as const]));
}

/**
 * THE CONVERSATION MODEL CONTROL — dual-bound (owner, per-session models,
 * 2026-09-28). WITH a chatId (the in-session stats bar): the pills bind
 * THE SESSION'S OWN record — reads GET /api/chats/:id (its settings field;
 * a legacy unstamped record falls back to the strong slot's display,
 * exactly what the engine resolves), writes PUT /api/chats/:id/settings
 * (validated + level-clamped server-side). The session owns its model +
 * thinking level from birth; the strong slot never reaches it again.
 *
 * WITHOUT a chatId (the draft surfaces — home + /chat/new): the pills
 * bind the STRONG SLOT (reads the raw models section, GET /api/settings;
 * writes PUT /api/settings/models via composeSlotModel — the same seam
 * the settings Agent section and the SetupDialog write): picking there IS
 * changing the new-session default. Unpicked reads "—" (the
 * no-factory-fallback language: the UI never presents a default model).
 */
export const CHAT_SETTINGS_CHANGED_EVENT = "lh:chat-settings-changed";

export type ModelPickerSlot = "strong" | "curricula";

export interface ActiveModelSelection {
	slot: ModelPickerSlot;
	catalog: ModelCatalogResponse | undefined;
	refresh: (opts?: { force?: boolean }) => void;
	refreshing: boolean;
	models: ModelsSettings | undefined;
	curricula: CurriculaSettings | undefined;
	session: { settings?: ChatSettings } | undefined;
	effectiveProvider: string | undefined;
	effectiveId: string | undefined;
	entry: ModelCatalogEntry | undefined;
	levels: ThinkingLevel[];
	storedLevel: ThinkingLevel | undefined;
	effectiveLevel: ThinkingLevel | undefined;
	selectedModelKey: string | undefined;
	isUsingMainTeacherDefault: boolean;
	resetCurriculaToMain?: () => Promise<boolean>;
	error: string | null;
	clearError: () => void;
	apply: (provider: string, id: string, level: ThinkingLevel | undefined) => Promise<boolean>;
	cycleThinking: () => void;
}

/** Single shared model/thinking state & persistence hook used by both
 *  SessionControlsPopover and ModelControl so there is one source of truth,
 *  one set of fetches, and identical level clamping everywhere. */
export function useActiveModelSelection({
	chatId,
	slot = "strong",
	initialModels,
	initialCurricula,
	initialChatSettings,
	initialModelSummary,
	onModelChange,
}: {
	chatId?: string;
	slot?: ModelPickerSlot;
	initialModels?: ModelsSettings;
	initialCurricula?: CurriculaSettings;
	initialChatSettings?: { settings?: ChatSettings };
	initialModelSummary?: { modelId?: string; level?: string };
	onModelChange?: (model: string | undefined) => void;
}): ActiveModelSelection {
	const { catalog, refresh, refreshing } = useModelCatalog();
	const [models, setModels] = useState<ModelsSettings | undefined>(initialModels);
	const [curricula, setCurricula] = useState<CurriculaSettings | undefined>(initialCurricula);
	const [session, setSession] = useState<{ settings?: ChatSettings } | undefined>(
		chatId ? initialChatSettings : undefined,
	);
	const [error, setError] = useState<string | null>(null);
	const seededChatRef = useRef(initialChatSettings !== undefined);
	const seededSettingsRef = useRef(
		initialModels !== undefined && (slot !== "curricula" || initialCurricula !== undefined),
	);

	const readRecord = useCallback((options?: { skipChat?: boolean; skipSettings?: boolean }) => {
		if (chatId && !options?.skipChat) {
			fetch(`/api/chats/${encodeURIComponent(chatId)}`)
				.then((r) => { if (!r.ok) throw new Error(`session read failed: ${r.status}`); return r.json() as Promise<{ settings?: ChatSettings }>; })
				.then((body) => { setSession({ settings: body.settings }); })
				.catch(() => {});
		}
		if (!options?.skipSettings) {
			fetch("/api/settings")
				.then((r) => r.json() as Promise<{ settings: { models?: ModelsSettings; curricula?: CurriculaSettings } | null }>)
				.then((body) => {
					setModels(body.settings?.models ?? undefined);
					setCurricula(body.settings?.curricula ?? undefined);
				})
				.catch(() => {});
		}
	}, [chatId]);

	useEffect(() => {
		const skipChat = seededChatRef.current;
		const skipSettings = seededSettingsRef.current;
		seededChatRef.current = false;
		seededSettingsRef.current = false;
		if (skipChat && skipSettings) return;
		readRecord({ skipChat, skipSettings });
	}, [readRecord]);

	useEffect(() => {
		if (chatId || slot !== "curricula" || curricula !== undefined) return;
		if (initialCurricula !== undefined) {
			setCurricula(initialCurricula);
		} else {
			readRecord({ skipChat: true });
		}
	}, [chatId, slot, curricula, initialCurricula, readRecord]);

	useSettingsSaved((section) => {
		if (section === "models" || section === "curricula") readRecord();
	});

	useEffect(() => {
		if (!chatId) return;
		const onChatSettings = (event: Event) => {
			const detail = (event as CustomEvent<{ chatId?: string; settings?: ChatSettings }>).detail;
			if (detail?.chatId === chatId) setSession({ settings: detail.settings });
		};
		window.addEventListener(CHAT_SETTINGS_CHANGED_EVENT, onChatSettings);
		return () => window.removeEventListener(CHAT_SETTINGS_CHANGED_EVENT, onChatSettings);
	}, [chatId]);

	const strong = models?.strong;
	const curriculaOverride = curricula?.model?.model ? curricula.model : undefined;
	const isUsingMainTeacherDefault = !chatId && slot === "curricula" && !curriculaOverride;
	const override: ChatSettings | undefined = chatId
		? session ? {
				model: session.settings?.model ?? strong?.model,
				thinkingLevel: session.settings?.thinkingLevel ?? strong?.thinkingLevel,
			} : undefined
		: slot === "curricula"
			? (curriculaOverride ?? strong)
			: strong;
	const effectiveProvider = override?.model?.provider;
	const effectiveId = override?.model?.id ?? initialModelSummary?.modelId;
	const selectedModelKey = effectiveProvider && effectiveId ? `${effectiveProvider}:${effectiveId}` : undefined;

	useEffect(() => {
		onModelChange?.(selectedModelKey);
	}, [selectedModelKey, onModelChange]);

	const storedLevel = override?.thinkingLevel;
	const entry = catalog?.models.find((m) => m.id === effectiveId && m.provider === effectiveProvider);
	const levels = entry?.supportedLevels ?? [];
	const effectiveLevel = entry
		? clampThinkingLevelClient(storedLevel, levels)
		: (storedLevel ?? (initialModelSummary?.level as ThinkingLevel | undefined));

	const save = useCallback(async (next: ModelsSettings): Promise<boolean> => {
		setError(null);
		try {
			const res = await fetch("/api/settings/models", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(next),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				setError(body.error ?? `settings rejected (${res.status})`);
				return false;
			}
			const stored = ((await res.json().catch(() => null)) as { settings?: UserSettings } | null)?.settings?.models;
			setModels(stored ?? next);
			notifySettingsSaved("models");
			return true;
		} catch {
			setError("Could not reach the server — try again.");
			return false;
		}
	}, []);

	const saveChat = useCallback(async (next: ChatSettings): Promise<boolean> => {
		if (!chatId) return false;
		setError(null);
		try {
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/settings`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(next),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				setError(body.error ?? `settings rejected (${res.status})`);
				return false;
			}
			const stored = (await res.json().catch(() => null)) as { settings?: ChatSettings } | null;
			const nextStored = stored?.settings ?? next;
			setSession({ settings: nextStored });
			if (typeof window !== "undefined") {
				window.dispatchEvent(new CustomEvent(CHAT_SETTINGS_CHANGED_EVENT, { detail: { chatId, settings: nextStored } }));
			}
			return true;
		} catch {
			setError("Could not reach the server — try again.");
			return false;
		}
	}, [chatId]);

	const saveCurricula = useCallback(async (next: CurriculaSettings): Promise<boolean> => {
		setError(null);
		try {
			const res = await fetch("/api/settings/curricula", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(next),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				setError(body.error ?? `settings rejected (${res.status})`);
				return false;
			}
			const stored = ((await res.json().catch(() => null)) as { settings?: UserSettings } | null)?.settings?.curricula;
			setCurricula(stored ?? next);
			notifySettingsSaved("curricula");
			return true;
		} catch {
			setError("Could not reach the server — try again.");
			return false;
		}
	}, []);

	const resetCurriculaToMain = useCallback(async (): Promise<boolean> => {
		const next: CurriculaSettings = { ...(curricula ?? {}) };
		delete next.model;
		return saveCurricula(next);
	}, [curricula, saveCurricula]);

	const apply = useCallback(async (provider: string, id: string, level: ThinkingLevel | undefined): Promise<boolean> => {
		if (chatId) return saveChat({ model: { provider, id }, thinkingLevel: level });
		if (slot === "curricula") {
			return saveCurricula({
				...(curricula ?? {}),
				model: {
					model: { provider, id },
					...(level ? { thinkingLevel: level } : {}),
				},
			});
		}
		return save(composeSlotModel(models, "strong", provider, id, level ?? ""));
	}, [chatId, slot, curricula, models, save, saveCurricula, saveChat]);

	const cycleThinking = useCallback(() => {
		if (!effectiveProvider || !effectiveId || levels.length === 0) return;
		const idx = effectiveLevel === undefined ? -1 : levels.indexOf(effectiveLevel);
		const next = levels[(idx + 1) % levels.length];
		if (next !== undefined) void apply(effectiveProvider, effectiveId, next);
	}, [effectiveProvider, effectiveId, levels, effectiveLevel, apply]);

	const clearError = useCallback(() => setError(null), []);

	return {
		slot,
		catalog,
		refresh,
		refreshing,
		models,
		curricula,
		session,
		effectiveProvider,
		effectiveId,
		entry,
		levels,
		storedLevel,
		effectiveLevel,
		selectedModelKey,
		isUsingMainTeacherDefault,
		resetCurriculaToMain: !chatId && slot === "curricula" ? resetCurriculaToMain : undefined,
		error,
		clearError,
		apply,
		cycleThinking,
	};
}

export function ModelControl({
	chatId,
	slot = "strong",
	onModelChange,
	preferredSide = "up",
	openMenuRequest,
	initialModels,
	initialCurricula,
	initialChatSettings,
	selection: externalSelection,
	variant = "compact",
	menuAnchorRef,
}: {
	chatId?: string;
	slot?: ModelPickerSlot;
	onModelChange?: (model: string | undefined) => void;
	preferredSide?: "up" | "down";
	/** Optional programmatic open signal (used when SessionControlsPopover opens via Mod+K). */
	openMenuRequest?: { menu: "model" | "thinking"; seq: number } | null;
	initialModels?: ModelsSettings;
	initialCurricula?: CurriculaSettings;
	initialChatSettings?: { settings?: ChatSettings };
	/** Shared selection owned by SessionControlsPopover (avoids duplicate fetches & state). */
	selection?: ActiveModelSelection;
	/** `"popover"` renders full-width h-9 triggers flush inside SessionControlsPopover. */
	variant?: "compact" | "popover";
	/** Optional outer popover container ref so ModelMenuList aligns flush to the popover edges. */
	menuAnchorRef?: RefObject<HTMLElement | null>;
}) {
	const devMode = useDeveloperMode();
	const internalSelection = useActiveModelSelection({
		chatId: externalSelection ? undefined : chatId,
		slot: externalSelection ? undefined : slot,
		initialModels: externalSelection ? undefined : initialModels,
		initialCurricula: externalSelection ? undefined : initialCurricula,
		initialChatSettings: externalSelection ? undefined : initialChatSettings,
		onModelChange: externalSelection ? undefined : onModelChange,
	});
	const sel = externalSelection ?? internalSelection;
	const activeSlot = sel.slot;
	const {
		catalog,
		refresh,
		effectiveProvider,
		effectiveId,
		entry,
		levels,
		storedLevel,
		effectiveLevel,
		error,
		clearError,
		apply,
		cycleThinking,
	} = sel;
	const [open, setOpen] = useState<"model" | "thinking" | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const interactions = useInteractionLayers();

	const applyAndClose = useCallback(
		(provider: string, id: string, level: ThinkingLevel | undefined) => {
			void apply(provider, id, level).then((ok) => {
				if (ok) setOpen(null);
			});
		},
		[apply],
	);

	// The intuitive dropdown contract (owner, stats-control round 1): any
	// click outside the open menu — or an Esc keypress — closes it. The
	// menu's own surface keeps it open: the toggle buttons live inside the
	// container, and the menu BODY lives in a portal on document.body
	// (MenuShell) — never a container descendant, so its rows are carved
	// out via [data-lh-menu] (the settings sections' discipline; without
	// it a row's pointerdown counts as outside and eats the pick —
	// live-caught in the fix wave, broken since the MenuShell migration).
	useEffect(() => {
		if (open === null) return;
		const onPointerDown = (e: PointerEvent) => {
			const popup = interactions.getTopLayer();
			if (popup?.kind !== "popup" || !containerRef.current?.contains(popup.anchorRef?.current ?? null) || !interactions.isElementEligible(popup.rootRef.current)) return;
			const t = e.target as Element;
			if (t instanceof Element && t.closest("[data-lh-menu]")) return;
			if (containerRef.current && !containerRef.current.contains(t)) {
				setOpen(null);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [open, interactions]);

	const lastOpenReqSeq = useRef(0);
	useEffect(() => {
		if (!openMenuRequest || openMenuRequest.seq === lastOpenReqSeq.current) return;
		lastOpenReqSeq.current = openMenuRequest.seq;
		setOpen(openMenuRequest.menu);
		clearError();
		if (openMenuRequest.menu === "model") refresh();
	}, [openMenuRequest, refresh, clearError]);

	// Shortcut seams (keyboard wave A): ⌘K opens the model menu; Shift+Tab cycles thinking.
	useEffect(() => {
		const onOpenPicker = () => {
			if (!isInputShortcutScopeEligible(containerRef.current, interactions)) return;
			setOpen("model");
			clearError();
			refresh();
		};
		window.addEventListener("lh:kbd-open-model-picker", onOpenPicker);
		return () => window.removeEventListener("lh:kbd-open-model-picker", onOpenPicker);
	}, [refresh, interactions, clearError]);

	useEffect(() => {
		const onCycleThinking = () => {
			if (!isInputShortcutScopeEligible(containerRef.current, interactions)) return;
			cycleThinking();
		};
		window.addEventListener("lh:kbd-cycle-thinking", onCycleThinking);
		return () => window.removeEventListener("lh:kbd-cycle-thinking", onCycleThinking);
	}, [cycleThinking, interactions]);

	const pickModel = (m: ModelCatalogEntry) => {
		const nextLevel = clampThinkingLevelClient(storedLevel, m.supportedLevels);
		applyAndClose(m.provider, m.id, nextLevel);
	};

	const openMenu = (kind: "model" | "thinking") => {
		setOpen((o) => (o === kind ? null : kind));
		clearError();
		if (kind === "model") refresh();
	};

	const modelTriggerText = effectiveId
		? variant === "popover" && !devMode
			? humanModelLabel(effectiveId)
			: prettyModel(effectiveId)
		: "—";
	const thinkingTriggerText =
		effectiveLevel === undefined ? "—" : (THINKING_LABEL[effectiveLevel] ?? effectiveLevel);
	const isPopoverVariant = variant === "popover";
	const thinkingBtnRef = useRef<HTMLButtonElement>(null);

	return (
		<div
			ref={containerRef}
			className={
				isPopoverVariant
					? "relative grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
					: "relative flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
			}
			data-testid="model-control"
		>
			<Hint
				label={effectiveId ? `${effectiveProvider ? `${effectiveProvider}:` : ""}${effectiveId}` : "Model selector"}
				action="open-model-picker"
				side="bottom"
			>
				{isPopoverVariant ? (
					<button
						type="button"
						data-testid="stats-model"
						onClick={() => openMenu("model")}
						aria-expanded={open === "model"}
						className="inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--line)] bg-[var(--board)] px-3 font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
					>
						<span className="min-w-0 truncate">{modelTriggerText}</span>
						<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
					</button>
				) : (
					<ModelPickerPill
						data-testid="stats-model"
						onClick={() => openMenu("model")}
						aria-expanded={open === "model"}
					>{modelTriggerText}</ModelPickerPill>
				)}
			</Hint>
			<Hint
				// "Thinking" + its real shortcut via the registry (owner interlude
				// 2026-09-25): ⇧⇥ cycles the level, so "Thinking (⇧⇥)" —
				// rebind-live like every Hint suffix.
				label="Thinking"
				action="cycle-thinking"
				side="bottom"
			>
				{isPopoverVariant ? (
					<button
						ref={thinkingBtnRef}
						type="button"
						data-testid="stats-thinking"
						onClick={() => {
							if (entry === undefined) return;
							openMenu("thinking");
						}}
						aria-expanded={open === "thinking"}
						className="inline-flex h-9 min-w-[5.25rem] shrink-0 cursor-pointer items-center justify-between gap-1.5 rounded-md border border-[var(--line)] bg-[var(--board)] px-3 font-ui text-[length:var(--lh-ui-body)] font-medium text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
					>
						<span className="truncate">{thinkingTriggerText}</span>
						<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
					</button>
				) : (
					<ModelPickerPill
						data-testid="stats-thinking"
						onClick={() => {
							if (entry === undefined) return;
							openMenu("thinking");
						}}
						aria-expanded={open === "thinking"}
					>{thinkingTriggerText}</ModelPickerPill>
				)}
			</Hint>

			{/* The shared dropdown body (extracted 2026-09-20): the agent
			    settings' slot selects and the setup dialog use the exact same
			    one. */}
			{open === "model" && (
				<MenuShell
					anchorRef={containerRef}
					getAnchorRect={
						isPopoverVariant && menuAnchorRef
							? () => {
									const row = containerRef.current?.getBoundingClientRect();
									if (!row) return null;
									const panel = menuAnchorRef.current?.getBoundingClientRect();
									if (!panel) return row;
									return {
										top: row.top,
										bottom: row.bottom,
										left: panel.left,
										right: panel.right,
										width: panel.width,
									};
								}
							: undefined
					}
					align="right"
					matchAnchorWidth={isPopoverVariant}
					testid="model-menu" onClose={() => { setOpen(null); return "closed"; }}
					preferredSide={preferredSide}
					menuClass={
						isPopoverVariant
							? "flex w-[340px] max-w-[calc(100vw-1rem)] flex-col rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
							: "flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
					}
				>
					{error && <div className="mb-1.5 text-[var(--miss)]">{error}</div>}
					<ModelMenuList
						models={catalog?.models}
						effectiveId={effectiveId}
						effectiveProvider={effectiveProvider}
						onPick={pickModel}
						footer={
							catalog && catalog.models.length === 0
								? "No models yet — add a provider in Providers"
								: chatId
									? "This room's teacher model"
									: activeSlot === "curricula"
										? "Default teacher model for new curricula"
										: "Default teacher model for new rooms"
						}
					/>
				</MenuShell>
			)}

			{open === "thinking" && (
				<MenuShell
					anchorRef={isPopoverVariant ? thinkingBtnRef : containerRef}
					align="right"
					testid="thinking-menu" onClose={() => { setOpen(null); return "closed"; }}
					preferredSide={preferredSide}
					menuClass="flex w-44 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
				>
					<ThinkingMenuList
						levels={catalog ? levels : []}
						effectiveLevel={effectiveLevel}
						onPick={(level) => applyAndClose(effectiveProvider ?? "", effectiveId ?? "", level as ThinkingLevel)}
						empty={
							catalog ? (
								effectiveId ? `${prettyModel(effectiveId)} has no thinking levels.` : "Pick a model first."
							) : (
								<span role="status" className="inline-flex items-center gap-1.5">
									<BrailleSpinner decorative className="text-[var(--ink)]" />
									<span>Loading…</span>
								</span>
							)
						}
						footer="Levels this model actually supports"
					/>
					{error && <div className="mt-1 text-destructive">{error}</div>}
				</MenuShell>
			)}
		</div>
	);
}