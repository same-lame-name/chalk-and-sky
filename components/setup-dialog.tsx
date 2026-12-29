"use client";
/**
 * The first-run setup flow (model-slots wave, 2026-09-20):
 * - Stage 1 (`SetupKeysBody` in `components/settings/setup-keys-body.tsx`): connect a provider key or subscription.
 * - Stage 2: configure Strong / Cheap / Vision model slots using the shared `<ModelSlotPicker />`.
 */

import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { CatalogNoticeStrip, RefreshModelsButton } from "@/components/settings/refresh-models-button";
import { BrailleSpinner } from "@/components/braille-spinner";
import { Button } from "@/components/ui/button";
import { HostDialog } from "@/components/host-dialog";
import { useInteractionLayers } from "@/components/interaction-layers";
import { type ModelCatalogEntry, type ModelSlotName, type ModelsSettings, CUSTOM_PROVIDER, isVisionSelectable } from "@/src/core";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { useModelCatalog } from "@/components/model-catalog";
import { savedSlotsConfigured } from "@/components/setup-cta";
import { Hint } from "@/components/ui/hint";
import { type ProviderKeyInfo, CUSTOM_PROVIDER_INFO } from "@/components/settings/keys-section";
import { ChatGPTBackgroundAccess } from "@/components/settings/chatgpt-connection";
import { NativeSubscriptionBackgroundAccess } from "@/components/settings/subscription-connections";
import { clampThinkingLevelClient, defaultOrderLevel } from "@/components/thinking-default";
import { ModelSlotPicker } from "@/components/settings/model-slot-picker";
import { PROVIDER_KEY_URLS, SetupKeysBody } from "@/components/settings/setup-keys-body";

export { PROVIDER_KEY_URLS, SetupKeysBody };

/** The pickers' slot identity — warm classroom language matching Settings → Teacher. */
const SLOT_META: Record<ModelSlotName, { label: string; roster: string }> = {
	strong: { label: "Main teacher", roster: "Your teacher for lessons and practice" },
	cheap: { label: "Fast helpers", roster: "Quiet helpers for research, naming rooms, demos, and your Sky" },
	vision: { label: "Diagrams & PDFs", roster: "Reading images, sketches, and PDFs" },
};
const SLOT_ORDER: readonly ModelSlotName[] = ["strong", "cheap", "vision"];

/** Pick sensible flagship/fast/vision default models from the live catalog
 *  using explicit tier ranking (never picking mini/lite/nano/haiku for Strong
 *  due to alphabetical ordering). */
export function pickSmartDefaultModels(
	models: ModelCatalogEntry[],
): Partial<Record<ModelSlotName, ModelSelection>> {
	if (!models.length) return {};
	const isBudget = (id: string) => /(?:mini|lite|nano|haiku|small|8b|7b)/i.test(id);
	const strongTiers: RegExp[] = [
		/claude-(?:opus-4|sonnet-4|opus-5|sonnet-5)/i,
		/gemini-(?:4|3\.[1-9]-pro|3-pro|pro-latest|2\.5-pro)/i,
		/gpt-5(?!-mini|-nano)|o3(?!-mini)|o4(?!-mini)|gpt-4\.1(?!-mini|-nano)/i,
		/claude-(?:sonnet|opus)|gemini-3|gemini-2\.5|deepseek-reasoner|grok-4/i,
	];
	let strong: ModelCatalogEntry | undefined;
	for (const re of strongTiers) {
		strong = models.find((m) => re.test(m.id) && !isBudget(m.id));
		if (strong) break;
	}
	strong ??= models.find((m) => m.reasoning && !isBudget(m.id)) ?? models.find((m) => m.reasoning) ?? models[0];
	const cheap =
		models.find((m) => /(?:flash-lite|flash|haiku|mini|nano|deepseek-chat)/i.test(m.id) && m.id !== strong?.id)
		?? models.find((m) => /(?:flash|haiku|mini|nano|deepseek-chat)/i.test(m.id))
		?? strong;
	const visionPool = models.filter((m) => isVisionSelectable(m, CUSTOM_PROVIDER.id));
	const knownVisionPool = visionPool.filter((m) => m.input.includes("image"));
	const vision =
		(strong && knownVisionPool.some((m) => m.id === strong.id && m.provider === strong.provider) ? strong : undefined)
		?? knownVisionPool[0]
		?? (strong && visionPool.some((m) => m.id === strong.id && m.provider === strong.provider) ? strong : undefined)
		?? visionPool[0];
	return {
		...(strong ? { strong } : {}),
		...(cheap ? { cheap } : {}),
		...(vision ? { vision } : {}),
	};
}

interface ModelsBody {
	models: ModelCatalogEntry[];
	providers: { id: string; keyPresent: boolean }[];
	slots?: Record<ModelSlotName, { model: { provider: string; id: string }; thinkingLevel?: ThinkingLevel } | null>;
}

/** Pure: which stage the flow opens at — no keyed provider = keys first. */
export function setupStage(
	providers: { id: string; keyPresent: boolean }[] | null,
): "loading" | "keys" | "pickers" {
	if (providers === null) return "loading";
	return providers.some((p) => p.keyPresent) ? "pickers" : "keys";
}

type ModelSelection = Pick<ModelCatalogEntry, "provider" | "id">;

/** Saved identity is independent of selectable metadata. */
export function prefillFromSlots(
	models: ModelCatalogEntry[],
	slots: Record<ModelSlotName, { model: { provider: string; id: string } } | null> | undefined,
): Partial<Record<ModelSlotName, ModelSelection>> {
	const pre: Partial<Record<ModelSlotName, ModelSelection>> = {};
	for (const slot of SLOT_ORDER) {
		const pin = slots?.[slot];
		const entry = pin?.model
			? models.find((m) => m.provider === pin.model!.provider && m.id === pin.model!.id)
			: undefined;
		if (pin?.model) pre[slot] = entry ?? pin.model;
	}
	return pre;
}

/** Level prefill: a pinned tier opens with its stored level clamped to supported levels. */
export function prefillLevelFromPin(
	entry: ModelCatalogEntry,
	pin: { thinkingLevel?: ThinkingLevel } | null | undefined,
): ThinkingLevel {
	return clampThinkingLevelClient(pin?.thinkingLevel, entry.supportedLevels);
}

function prefillLevels(body: ModelsBody | undefined): Partial<Record<ModelSlotName, ThinkingLevel>> {
	const levels: Partial<Record<ModelSlotName, ThinkingLevel>> = {};
	for (const slot of SLOT_ORDER) {
		const pin = body?.slots?.[slot];
		const entry = body?.models.find((m) => m.provider === pin?.model.provider && m.id === pin.model.id);
		if (pin?.thinkingLevel !== undefined) levels[slot] = pin.thinkingLevel;
		else if (entry) levels[slot] = prefillLevelFromPin(entry, pin);
	}
	return levels;
}

interface SetupDialogProps {
	open: boolean;
	onClose: () => void;
	/** Saving never sends the caller's draft. */
	onDone: (models: ModelsSettings) => void;
	/** True when opened by send-interception so we reassure the learner their question is preserved. */
	interceptedDraft?: boolean;
}

export function SetupDialog(props: SetupDialogProps) {
	return props.open ? <OpenSetupDialog {...props} /> : null;
}

function OpenSetupDialog({ onClose, onDone, interceptedDraft = false }: SetupDialogProps) {
	const controller = useInteractionLayers();
	const {
		catalog,
		failed,
		manualRefreshing: catalogManualRefreshing,
		lastOutcome,
		remoteWarning,
		refresh,
	} = useModelCatalog();
	const providerStageSeen = useRef(false);
	const connectionCloseRequested = useRef(false);
	const [picked, setPicked] = useState(() => prefillFromSlots(catalog?.models ?? [], catalog?.slots));
	const [levels, setLevels] = useState(() => prefillLevels(catalog));
	const editedSlots = useRef(new Set<ModelSlotName>());
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [keyProviders, setKeyProviders] = useState<ProviderKeyInfo[] | undefined>(undefined);
	const [keyProvider, setKeyProvider] = useState<ProviderKeyInfo | null>(null);
	const [keyValue, setKeyValue] = useState("");
	const [keySaving, setKeySaving] = useState(false);
	const [keyError, setKeyError] = useState<string | null>(null);
	const [keyMenuOpen, setKeyMenuOpen] = useState(false);
	const [manualStep, setManualStep] = useState<"keys" | "pickers" | null>(null);
	const [optimisticProviders, setOptimisticProviders] = useState<Array<{ id: string; label: string }>>([]);
	const keyTriggerRef = useRef<HTMLDivElement>(null);

	const [keysTick, setKeysTick] = useState(0);
	useSettingsSaved((section) => {
		if (section === "keys") setKeysTick((t) => t + 1);
	});

	useEffect(() => {
		let cancelled = false;
		fetch("/api/keys")
			.then((r) => r.json())
			.then((b: { providers?: ProviderKeyInfo[] }) => { if (!cancelled) setKeyProviders(b.providers ?? []); })
			.catch(() => { if (!cancelled) setKeyProviders([]); });
		return () => { cancelled = true; };
	}, [keysTick]);

	useEffect(() => {
		if (!catalog) return;
		const pre = prefillFromSlots(catalog.models, catalog.slots);
		const preLevels = prefillLevels(catalog);
		const recommended = catalog.models.length > 0 ? pickSmartDefaultModels(catalog.models) : {};
		setPicked((prev) => {
			const next = { ...prev };
			for (const slot of SLOT_ORDER) if (!editedSlots.current.has(slot)) {
				const chosen = pre[slot] ?? recommended[slot];
				if (chosen) next[slot] = chosen; else delete next[slot];
			}
			return next;
		});
		setLevels((prev) => {
			const next = { ...prev };
			for (const slot of SLOT_ORDER) if (!editedSlots.current.has(slot)) {
				const chosen = pre[slot] ?? recommended[slot];
				const meta = chosen
					? catalog.models.find((m) => m.provider === chosen.provider && m.id === chosen.id)
					: undefined;
				if (preLevels[slot] !== undefined) {
					next[slot] = meta ? clampThinkingLevelClient(preLevels[slot], meta.supportedLevels) : preLevels[slot];
				} else if (meta) {
					next[slot] = defaultOrderLevel(meta.supportedLevels);
				} else delete next[slot];
			}
			return next;
		});
	}, [catalog]);

	const autoStage = setupStage(catalog?.providers ?? null);
	const stage: "loading" | "keys" | "pickers" =
		manualStep === "keys"
			? "keys"
			: autoStage === "loading"
				? "loading"
				: autoStage === "keys"
					? "keys"
					: manualStep ?? "pickers";
	const closeAfterConnection = autoStage === "pickers" && manualStep !== "keys" && providerStageSeen.current && savedSlotsConfigured(catalog?.slots);
	useEffect(() => {
		if (autoStage === "keys") providerStageSeen.current = true;
		if (closeAfterConnection && !connectionCloseRequested.current) {
			connectionCloseRequested.current = true;
			onClose();
		}
	}, [autoStage, closeAfterConnection, onClose]);

	useEffect(() => {
		if (!keyMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!(e.target instanceof Element)) return;
			if (!controller.isElementEligible(document.querySelector('[data-testid="setup-key-provider-menu"]'))) return;
			if (e.target.closest("[data-lh-menu]") || e.target.closest('[data-testid="setup-key-provider"]')) return;
			setKeyMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [controller, keyMenuOpen]);

	if (closeAfterConnection) return null;

	const visionModelsAvailable = (catalog?.models ?? []).some((m) => isVisionSelectable(m, CUSTOM_PROVIDER.id));
	const allPicked = Boolean(picked.strong && picked.cheap && (picked.vision || !visionModelsAvailable));

	async function saveKey() {
		if (!keyProvider || keySaving || !keyValue.trim()) return;
		setKeySaving(true);
		setKeyError(null);
		const res = await fetch(`/api/keys/${encodeURIComponent(keyProvider.envVar)}?validate=1`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ value: keyValue }),
		}).catch(() => null);
		setKeySaving(false);
		if (!res || !res.ok) {
			const body = (await res?.json().catch(() => ({}))) as { error?: unknown } | undefined;
			const msg = typeof body?.error === "string" ? body.error : undefined;
			setKeyError(res ? (msg ?? `Save failed (${res.status})`) : "Save failed. Check your connection and try again.");
			return;
		}
		const savedProvider = { id: keyProvider.id, label: keyProvider.label };
		setOptimisticProviders((prev) => (prev.some((p) => p.id === savedProvider.id) ? prev : [...prev, savedProvider]));
		setKeyProvider(null);
		setKeyValue("");
		if (!savedSlotsConfigured(catalog?.slots)) setManualStep("keys");
		notifySettingsSaved("keys");
	}

	async function save() {
		if (!allPicked || saving) return;
		setSaving(true);
		setError(null);
		const models: ModelsSettings = {};
		for (const slot of SLOT_ORDER) {
			const selected = picked[slot] ?? (slot === "vision" && !visionModelsAvailable ? picked.strong : undefined);
			if (!selected) continue;
			const level = levels[slot] ?? (slot === "vision" && !picked[slot] ? levels.strong : undefined);
			models[slot] = {
				...(catalog?.slots[slot]?.cacheRetention !== undefined ? { cacheRetention: catalog.slots[slot]!.cacheRetention } : {}),
				model: { provider: selected.provider, id: selected.id },
				...(level ? { thinkingLevel: level } : {}),
			};
		}
		const res = await fetch("/api/settings/models", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(models),
		}).catch(() => null);
		if (!res || !res.ok) {
			setSaving(false);
			const body = (await res?.json().catch(() => ({}))) as { error?: unknown } | undefined;
			const msg = typeof body?.error === "string" ? body.error : undefined;
			setError(res ? `Save failed: ${msg ?? res.status}` : "Save failed. Check your connection and try again.");
			return;
		}
		notifySettingsSaved("models");
		onDone(models);
	}

	const catalogConnected = (catalog?.providers ?? [])
		.filter((p) => p.keyPresent)
		.map((p) => ({
			id: p.id,
			label: keyProviders?.find((k) => k.id === p.id)?.label ?? p.id,
		}));
	const connectedProviders = catalog ? catalogConnected : optimisticProviders;

	const keysBody = (
		<SetupKeysBody
			providers={keyProviders ? [...keyProviders, CUSTOM_PROVIDER_INFO] : undefined}
			connectedProviders={connectedProviders}
			provider={keyProvider}
			value={keyValue}
			saving={keySaving}
			error={keyError}
			menuOpen={keyMenuOpen}
			menuAnchor={keyTriggerRef}
			isCustom={keyProvider?.id === CUSTOM_PROVIDER.id}
			onCustomSaved={() => {
				setKeyProvider(null);
				if (!savedSlotsConfigured(catalog?.slots)) setManualStep("keys");
				notifySettingsSaved("keys");
			}}
			onContinue={() => {
				setManualStep("pickers");
				refresh({ force: true });
			}}
			onToggleMenu={() => setKeyMenuOpen((v) => !v)}
			onCloseMenu={() => setKeyMenuOpen(false)}
			onPick={(p) => { setKeyProvider(p); setKeyMenuOpen(false); setKeyError(null); }}
			onValue={setKeyValue}
			onSave={() => void saveKey()}
		/>
	);

	const dialogTitle =
		stage === "keys" || (stage === "loading" && manualStep === "keys")
			? "Give your teacher a voice"
			: "Choose your models";
	const liveErrorEntries = Object.entries(catalog?.liveErrors ?? {});
	const availableModels = catalog?.models ?? (failed ? [] : undefined);

	return (
		<HostDialog
			open
			onClose={() => { onClose(); return "closed"; }}
			aria-label={dialogTitle}
			backdropProps={{ "data-testid": "setup-backdrop" }}
			frame={
				<div
					data-testid="setup-dialog"
					className="settings-dialog-pop flex max-h-[85vh] w-[600px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] text-[var(--chalk)] shadow-2xl"
					onClick={(e) => e.stopPropagation()}
				/>
			}
		>
			<header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-6 py-2.5">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<h2 className="lh-chrome-title text-[20px] leading-tight text-[var(--chalk)]">{dialogTitle}</h2>
					{stage !== "loading" && (
						<span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--line)] bg-[var(--board)] px-2 py-0.5 font-ui text-xs font-medium text-[var(--dust)]">
							{stage === "keys" ? "Step 1 of 2" : "Step 2 of 2"}
						</span>
					)}
				</div>
				<Hint label="Close" binding="escape" side="left">
					<button
						type="button"
						aria-label="Close setup"
						data-testid="setup-close"
						onClick={onClose}
						className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
					>
						<XIcon className="size-4" aria-hidden="true" />
					</button>
				</Hint>
			</header>

			{interceptedDraft && (
				<div
					role="status"
					data-testid="setup-draft-reassurance"
					className="mx-6 mt-3.5 rounded-lg border border-[var(--ink)]/30 bg-[var(--ink-wash)] px-3.5 py-2 font-ui text-xs text-[var(--chalk)]"
				>
					Your question is safely waiting below — connect a provider and you&apos;re ready to send it.
				</div>
			)}

			{failed && (
				<CatalogNoticeStrip
					tone="error"
					testId="setup-catalog-error"
					className="mx-6 mt-3"
					action={
						stage !== "pickers" ? (
							<Button type="button" variant="quiet" size="xs" data-testid="setup-retry" onClick={() => refresh()}>
								Try again
							</Button>
						) : undefined
					}
				>
					<span>Could not load available models. Check your connection and retry.</span>
				</CatalogNoticeStrip>
			)}
			{!failed && remoteWarning && stage !== "loading" && (
				<CatalogNoticeStrip tone="caution" role="status" testId="setup-catalog-warning" className="mx-6 mt-3">
					<span>{remoteWarning}</span>
				</CatalogNoticeStrip>
			)}
			{!failed && liveErrorEntries.length > 0 && stage !== "loading" && (
				<CatalogNoticeStrip tone="caution" role="alert" testId="setup-live-errors" className="mx-6 mt-3">
					{liveErrorEntries.map(([providerId, msg]) => (
						<p key={providerId}>{msg}</p>
					))}
				</CatalogNoticeStrip>
			)}

			{stage === "loading" ? (
				!failed && (
					<p data-testid="setup-stage-loading" role="status" className="flex items-center gap-2 px-6 py-5 font-ui text-xs text-[var(--dust)]">
						<BrailleSpinner decorative />
						<span>Loading available models…</span>
					</p>
				)
			) : stage === "keys" ? (
				<div className="flex flex-col overflow-y-auto px-6 py-5">{keysBody}</div>
			) : (
				<div className="flex flex-col gap-4 overflow-y-auto px-6 py-5" data-testid="setup-stage-pickers">
					<div className="flex items-center justify-between gap-3">
						<p className="font-ui text-xs leading-relaxed text-[var(--dust)]">
							Pick a model for each role below. You can change them anytime in Settings.
						</p>
						<RefreshModelsButton
							refreshing={catalogManualRefreshing}
							failed={failed || Boolean(remoteWarning) || liveErrorEntries.length > 0}
							outcome={lastOutcome}
							onRefresh={() => refresh({ force: true })}
							testId="setup-refresh-models"
						/>
					</div>
					{SLOT_ORDER.map((slot) => {
						const entry = picked[slot];
						const level = levels[slot];
						return (
							<div key={slot} data-testid={`setup-slot-${slot}`} className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3.5">
								<div className="flex items-center gap-2">
									<span className="font-ui text-sm font-medium text-[var(--chalk)]">{SLOT_META[slot].label}</span>
									{slot === "vision" && !visionModelsAvailable && !picked[slot] ? (
										<span className="rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-ui text-xs text-[var(--dust)]">
											optional
										</span>
									) : !catalog?.slots?.[slot]?.model && !picked[slot] && (
										<span
											data-testid={`setup-needed-${slot}`}
											className="rounded-full border border-[var(--ink)]/35 bg-[var(--ink-wash)] px-2 py-0.5 font-ui text-xs font-medium text-[var(--ink)]"
										>
											needed
										</span>
									)}
								</div>
								<span className="font-ui text-xs text-[var(--dust)]">{SLOT_META[slot].roster}</span>
								{slot !== "strong" && (
									<>
										<ChatGPTBackgroundAccess provider={entry?.provider} />
										<NativeSubscriptionBackgroundAccess provider={entry?.provider} />
									</>
								)}
								<ModelSlotPicker
									ariaPrefix={SLOT_META[slot].label}
									testidPrefix={`setup-${slot}`}
									modelTriggerTestid={`setup-trigger-${slot}`}
									modelMenuTestid={`setup-menu-${slot}`}
									thinkingTriggerTestid={`setup-thinking-${slot}`}
									thinkingMenuTestid={`setup-thinking-menu-${slot}`}
									models={availableModels}
									selectedModel={entry}
									fallbackLabel="Pick a model…"
									thinkingLevel={level}
									visionOnly={slot === "vision"}
									align="left"
									preferRawLabel
									modelWidthClass="h-9 w-auto min-w-40 flex-1 shrink"
									thinkingWidthClass="h-9 w-28 shrink-0"
									className="mt-0.5 w-full flex-nowrap justify-between"
									emptyFooter={
										slot === "vision"
											? "No image-capable models. Add a provider with access to a vision model."
											: undefined
									}
									onPickModel={(m, nextLevel) => {
										editedSlots.current.add(slot);
										setPicked((prev) => ({ ...prev, [slot]: m }));
										setLevels((prev) => ({ ...prev, [slot]: nextLevel }));
									}}
									onPickThinking={(lv) => {
										editedSlots.current.add(slot);
										setLevels((prev) => ({ ...prev, [slot]: lv }));
									}}
								/>
							</div>
						);
					})}
					<div className="flex items-center justify-end gap-2.5 pt-1">
						<button
							type="button"
							data-testid="setup-back-to-providers"
							onClick={() => setManualStep("keys")}
							className="mr-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
						>
							<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
							<span>Add provider</span>
						</button>
						{error && <p role="alert" className="text-xs text-[var(--miss)]">{error}</p>}
						{!allPicked && (catalog?.models?.length ?? 0) > 0 && (
							<button
								type="button"
								data-testid="setup-use-recommended"
								onClick={() => {
									const rec = pickSmartDefaultModels(catalog!.models);
									setPicked((prev) => {
										const next = { ...prev };
										for (const slot of SLOT_ORDER) {
											if (!next[slot] && rec[slot]) {
												editedSlots.current.add(slot);
												next[slot] = rec[slot];
											}
										}
										return next;
									});
									setLevels((prev) => {
										const next = { ...prev };
										for (const slot of SLOT_ORDER) {
											if (!picked[slot] && rec[slot]) {
												const meta = catalog!.models.find((m) => m.provider === rec[slot]!.provider && m.id === rec[slot]!.id);
												if (meta) next[slot] = defaultOrderLevel(meta.supportedLevels);
											}
										}
										return next;
									});
								}}
								className="cursor-pointer rounded-lg px-2.5 py-1.5 font-ui text-xs text-[var(--ink)] transition-colors hover:bg-[var(--ink-wash)]"
							>
								Use recommended models
							</button>
						)}
						<button
							type="button"
							data-testid="setup-save"
							disabled={!allPicked || saving}
							onClick={() => void save()}
							className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-[var(--ink)] px-4 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
						>
							{saving ? "Saving…" : interceptedDraft ? "Start learning" : "Save & start"}
						</button>
					</div>
				</div>
			)}
		</HostDialog>
	);
}
