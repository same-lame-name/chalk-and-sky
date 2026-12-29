"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckIcon } from "lucide-react";
import {
	DEFAULT_OLLAMA_LOCAL_BASE_URL,
	EMBEDDING_MODEL_CATALOG,
	findEmbeddingCatalogEntry,
	resolveSettings,
	type EmbeddingModelCatalogEntry,
	type EmbeddingProviderStatus,
	type EmbeddingSettings,
} from "@/src/core";
import { DisclosureMotion } from "@/components/disclosure-motion";
import { useInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { useNotifyHub } from "@/components/server-events";
import { Hint } from "@/components/ui/hint";
import { StableLabel } from "@/components/ui/stable-label";
import {
	CommitInput,
	SETTINGS_CONTROL_WIDTH_LG,
	SettingsGroup,
	SettingsMenuTrigger,
	SettingsRow,
	Toggle,
} from "./controls.tsx";
import { EmbeddingModelChangeDialog } from "./embedding-model-change-dialog.tsx";
import { RefreshActionButton } from "./refresh-models-button.tsx";
import { SearchMenuList } from "./search-menu-list.tsx";

interface PendingChange {
	nextSettings: EmbeddingSettings;
	nextLabel: string;
}

function displayTriggerLabel(
	resolved: ReturnType<typeof resolveSettings>["embeddings"],
	status: EmbeddingProviderStatus | null,
): string {
	if (resolved.provider === "auto") {
		if (status?.available && status.modelId) {
			const modelPart = status.modelId.includes(":") ? status.modelId.slice(status.modelId.indexOf(":") + 1) : status.modelId;
			return `Auto (${modelPart})`;
		}
		return "Automatic (best available)";
	}
	if (resolved.model) return resolved.model;
	const entry = findEmbeddingCatalogEntry(resolved.provider, resolved.model);
	return entry?.name ?? resolved.provider;
}

export function EmbeddingsSection({
	embeddings,
	onSectionChange,
}: {
	embeddings: EmbeddingSettings | undefined;
	onSectionChange: (next: EmbeddingSettings) => boolean | Promise<boolean>;
}) {
	const resolved = resolveSettings(embeddings === undefined ? null : { version: 1, embeddings }).embeddings;
	const hub = useNotifyHub();
	const interactions = useInteractionLayers();

	const [status, setStatus] = useState<EmbeddingProviderStatus | null>(null);
	const [presentKeys, setPresentKeys] = useState<Record<string, boolean>>({});
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [liveProgress, setLiveProgress] = useState<{ processed: number; total: number; status: string } | null>(null);
	const [pendingChange, setPendingChange] = useState<PendingChange | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const [advanced, setAdvanced] = useState(false);
	const menuAnchorRef = useRef<HTMLSpanElement>(null);

	const refreshStatus = useCallback(async () => {
		try {
			const res = await fetch("/api/embeddings/rebuild");
			if (!res.ok) return;
			const data = (await res.json()) as EmbeddingProviderStatus;
			setStatus(data);
			if (data.rebuilding && data.progress) {
				setLiveProgress({ processed: data.progress.processed, total: data.progress.total, status: "running" });
			}
		} catch {
			// Non-fatal: status degrades cleanly.
		}
	}, []);

	useEffect(() => {
		void refreshStatus();
	}, [refreshStatus, embeddings?.enabled, embeddings?.provider, embeddings?.model, embeddings?.baseUrl]);

	useEffect(() => {
		fetch("/api/keys")
			.then((r) => (r.ok ? r.json() : null))
			.then((data: { keys?: Array<{ id: string; present: boolean }> } | null) => {
				if (!data?.keys) return;
				const next: Record<string, boolean> = {};
				for (const k of data.keys) {
					next[k.id] = k.present;
				}
				setPresentKeys(next);
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		if (!hub) return;
		const off = hub.subscribe("embeddings-changed", (ev) => {
			if (ev.status === "running") {
				setLiveProgress({
					processed: ev.processed ?? 0,
					total: ev.total ?? 0,
					status: "running",
				});
				setActionError(null);
			} else if (ev.status === "done") {
				setLiveProgress(null);
				setActionError(null);
				void refreshStatus();
			} else if (ev.status === "error") {
				setLiveProgress(null);
				setActionError(ev.error ?? "Could not sync semantic index.");
				void refreshStatus();
			}
		});
		return () => {
			off();
		};
	}, [hub, refreshStatus]);

	useEffect(() => {
		if (!menuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="embeddings-model-menu"]'))) return;
			const target = e.target as Node;
			if (menuAnchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) setMenuOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [menuOpen, interactions]);

	const skyIndexed = status?.indexedCounts?.sky_node ?? 0;
	const curriculaIndexed = status?.indexedCounts?.curriculum_unit ?? 0;
	const materialsIndexed = status?.indexedCounts?.corpus_chunk ?? 0;
	const totalIndexed = status?.indexedCounts
		? Object.values(status.indexedCounts).reduce((sum, n) => sum + n, 0)
		: 0;
	const indexedParts: string[] = [];
	if (skyIndexed > 0) indexedParts.push(`${skyIndexed} ${skyIndexed === 1 ? "star" : "stars"}`);
	if (curriculaIndexed > 0) indexedParts.push(`${curriculaIndexed} ${curriculaIndexed === 1 ? "step" : "steps"}`);
	if (materialsIndexed > 0) {
		indexedParts.push(`${materialsIndexed} ${materialsIndexed === 1 ? "material chunk" : "material chunks"}`);
	}
	const indexedSummary =
		indexedParts.length > 0 ? `${indexedParts.join(", ")} indexed` : "0 stars indexed";

	const startRebuild = useCallback(async () => {
		setBusy(true);
		setActionError(null);
		try {
			const res = await fetch("/api/embeddings/rebuild", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ background: true }),
			});
			const body = (await res.json().catch(() => ({}))) as { error?: string; status?: EmbeddingProviderStatus };
			if (!res.ok) {
				setActionError(body.error ?? `Sync failed (HTTP ${res.status})`);
				return;
			}
			if (body.status) setStatus(body.status);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : "Could not start index sync.");
		} finally {
			setBusy(false);
		}
	}, []);

	const commitSettingsChange = useCallback(
		async (next: EmbeddingSettings, nextLabel: string) => {
			const providerOrModelChanged =
				(next.provider ?? "auto") !== resolved.provider ||
				(next.model ?? undefined) !== resolved.model;
			if (resolved.enabled && providerOrModelChanged && totalIndexed > 0) {
				setPendingChange({ nextSettings: next, nextLabel });
				return;
			}
			setActionError(null);
			await onSectionChange(next);
			await refreshStatus();
		},
		[resolved.enabled, resolved.provider, resolved.model, totalIndexed, onSectionChange, refreshStatus],
	);

	const handleChangeOnly = useCallback(async () => {
		if (!pendingChange) return;
		setBusy(true);
		try {
			await onSectionChange(pendingChange.nextSettings);
			setPendingChange(null);
			await refreshStatus();
		} finally {
			setBusy(false);
		}
	}, [pendingChange, onSectionChange, refreshStatus]);

	const handleChangeAndRebuild = useCallback(async () => {
		if (!pendingChange) return;
		setBusy(true);
		try {
			const ok = await onSectionChange(pendingChange.nextSettings);
			setPendingChange(null);
			if (ok) {
				await startRebuild();
			}
		} finally {
			setBusy(false);
		}
	}, [pendingChange, onSectionChange, startRebuild]);

	const handlePickEntry = (entry: EmbeddingModelCatalogEntry) => {
		setMenuOpen(false);
		const nextSettings: EmbeddingSettings = {
			...embeddings,
			enabled: true,
			provider: entry.provider,
			model: entry.model,
		};
		const label = entry.model ? `${entry.provider}:${entry.model}` : entry.name;
		void commitSettingsChange(nextSettings, label);
	};

	const isRebuilding = Boolean(status?.rebuilding || liveProgress?.status === "running");
	const modelMismatch = Boolean(
		status?.activeIndexedModelId &&
			status.modelId &&
			status.activeIndexedModelId !== status.modelId &&
			totalIndexed > 0,
	);
	const selectedCatalogEntry = findEmbeddingCatalogEntry(resolved.provider, resolved.model);
	const triggerLabel = displayTriggerLabel(resolved, status);
	const triggerHint = status?.modelId ?? (resolved.model ? `${resolved.provider}:${resolved.model}` : undefined);

	const isEntryReady = (entry: EmbeddingModelCatalogEntry): boolean => {
		if (entry.provider === "auto" || entry.provider === "ollama_local" || entry.provider === "custom") return true;
		return entry.envVar ? presentKeys[entry.envVar] === true : false;
	};

	return (
		<SettingsGroup label="Semantic search (Your Sky & Curricula)" id="settings-semantic-search" testid="embeddings-section">
			<SettingsRow
				label="Search by meaning"
				hint="Finds related Sky stars and curriculum steps even when wording differs. Instant keyword search always stays on; turning this off keeps your saved index."
				testid="embeddings-row-enabled"
			>
				<Toggle
					checked={resolved.enabled}
					label="semantic embeddings enabled"
					onChange={(on) => {
						if (
							on &&
							(embeddings?.scopes?.sky === false ||
								embeddings?.scopes?.curricula === false ||
								embeddings?.scopes?.materials === false)
						) {
							const { scopes: _drop, ...rest } = embeddings ?? {};
							void onSectionChange({ ...rest, enabled: true });
							return;
						}
						void onSectionChange({ ...embeddings, enabled: on });
					}}
				/>
			</SettingsRow>

			{resolved.enabled && (
				<>
					<div className="mt-1 flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-3">
							<button
								type="button"
								data-testid="embeddings-advanced-toggle"
								aria-expanded={advanced}
								onClick={() => {
									setAdvanced((v) => !v);
									setMenuOpen(false);
								}}
								className="cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 transition-colors hover:text-[var(--chalk)] hover:underline"
							>
								<StableLabel
									active={advanced ? "hide" : "show"}
									labels={{
										show: "Show advanced settings",
										hide: "Hide advanced settings",
									}}
								/>
							</button>
							<RefreshActionButton
								refreshing={busy || isRebuilding}
								failed={Boolean(actionError) || status?.available === false}
								disabled={!status?.available}
								onRefresh={() => void startRebuild()}
								idleLabel="Sync index"
								busyLabel={
									liveProgress && liveProgress.total > 0
										? `Indexing ${liveProgress.processed}/${liveProgress.total}…`
										: "Indexing…"
								}
								doneLabel="Index synced"
								testId="embeddings-rebuild-button"
							/>
						</div>
						<span
							className="font-ui text-xs tabular-nums text-[var(--dust)]"
							data-testid="embeddings-status-pill"
						>
							{isRebuilding && liveProgress && liveProgress.total > 0
								? `${liveProgress.processed}/${liveProgress.total} items`
								: modelMismatch
									? `Built with ${status?.activeIndexedModelId} — sync to update`
									: indexedSummary}
						</span>
					</div>

					<SettingsRow
						label="Embedding model"
						hint="Picks the provider and model used for meaning-based search across indexed rooms"
						testid="embeddings-row-provider"
					>
						<span ref={menuAnchorRef} className="relative flex min-w-0 max-w-full shrink-0 items-center">
							{triggerHint ? (
								<Hint label={triggerHint}>
									<SettingsMenuTrigger
										value={triggerLabel}
										aria-label="Embedding model"
										aria-expanded={menuOpen}
										data-testid="embeddings-model-trigger"
										onClick={() => setMenuOpen((v) => !v)}
										className={SETTINGS_CONTROL_WIDTH_LG}
									/>
								</Hint>
							) : (
								<SettingsMenuTrigger
									value={triggerLabel}
									aria-label="Embedding model"
									aria-expanded={menuOpen}
									data-testid="embeddings-model-trigger"
									onClick={() => setMenuOpen((v) => !v)}
									className={SETTINGS_CONTROL_WIDTH_LG}
								/>
							)}
							{menuOpen && (
								<MenuShell
									preferredSide="down"
									align="right"
									anchorTestid="embeddings-model-trigger"
									testid="embeddings-model-menu"
									onClose={() => {
										setMenuOpen(false);
										return "closed";
									}}
									menuClass="flex w-80 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
								>
									<SearchMenuList
										items={EMBEDDING_MODEL_CATALOG}
										itemKey={(e) => e.id}
										searchTerms={(e) => [e.providerLabel, e.provider, e.name, e.model ?? ""]}
										prioritize={isEntryReady}
										isSelected={(e) =>
											selectedCatalogEntry
												? e.id === selectedCatalogEntry.id && (!resolved.model || e.model === resolved.model)
												: e.provider === resolved.provider && !e.model
										}
										onPick={handlePickEntry}
										searchTestid="embeddings-model-search"
										listTestid="embeddings-model-list"
										optionTestid={(e) => `embeddings-option-${e.id.replace(/[^a-z0-9-]/gi, "_")}`}
										placeholder="Search embedding models…"
										empty="No embedding models match."
										renderItem={(e) => {
											const keyPresent = e.envVar ? presentKeys[e.envVar] === true : null;
											return (
												<>
													<span className="flex items-center justify-between gap-2">
														<span className="truncate text-card-foreground">{e.name}</span>
														<span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
															{keyPresent === null
																? e.provider === "ollama_local"
																	? "local"
																	: e.provider === "custom"
																		? "custom"
																		: "auto"
																: keyPresent
																	? (
																		<>
																			<CheckIcon aria-hidden="true" className="size-3 text-[var(--tick)]" />
																			<span>key</span>
																		</>
																	)
																	: "no key"}
														</span>
													</span>
													<span className="flex items-center justify-between gap-2 text-muted-foreground">
														<span className="truncate">{e.providerLabel}</span>
														{e.dimsHint && <span className="shrink-0 tabular-nums">{e.dimsHint}d</span>}
													</span>
												</>
											);
										}}
									/>
								</MenuShell>
							)}
						</span>
					</SettingsRow>

					{resolved.provider === "ollama_local" && (
						<SettingsRow
							label="Local server URL"
							hint={`Default ${DEFAULT_OLLAMA_LOCAL_BASE_URL}`}
							testid="embeddings-row-baseurl"
						>
							<CommitInput
								value={embeddings?.baseUrl ?? ""}
								placeholder={DEFAULT_OLLAMA_LOCAL_BASE_URL}
								ariaLabel="local embedding server url"
								testid="embeddings-baseurl-input"
								onCommit={(val) =>
									onSectionChange({
										...embeddings,
										enabled: true,
										baseUrl: val.trim() || undefined,
									})
								}
							/>
						</SettingsRow>
					)}

					<DisclosureMotion open={advanced}>
						{advanced ? (
							<SettingsRow
								label="Custom model ID"
								hint="Optional override for an unlisted model on the selected provider"
								testid="embeddings-row-model"
							>
								<CommitInput
									value={embeddings?.model ?? ""}
									placeholder={status?.modelId?.split(":")[1] ?? "provider default"}
									ariaLabel="embedding model override"
									testid="embeddings-model-input"
									onCommit={(val) => {
										const trimmed = val.trim();
										void commitSettingsChange(
											{ ...embeddings, enabled: true, model: trimmed || undefined },
											trimmed || `${resolved.provider}:default`,
										);
										return true;
									}}
								/>
							</SettingsRow>
						) : null}
					</DisclosureMotion>

					{status && !status.available && status.reason && (
						<p
							className="rounded-xl border border-[var(--line)] bg-[var(--board)] px-3.5 py-2.5 font-ui text-xs text-[var(--chalk-soft)]"
							data-testid="embeddings-unavailable-note"
						>
							{status.reason}
						</p>
					)}

					{actionError && (
						<p className="font-ui text-xs text-[var(--miss)]" role="alert">
							{actionError}
						</p>
					)}
				</>
			)}

			<EmbeddingModelChangeDialog
				open={pendingChange !== null}
				currentModelLabel={status?.activeIndexedModelId ?? status?.modelId ?? resolved.provider}
				nextModelLabel={pendingChange?.nextLabel ?? ""}
				indexedCount={totalIndexed}
				busy={busy}
				onCancel={() => setPendingChange(null)}
				onChangeOnly={() => void handleChangeOnly()}
				onChangeAndRebuild={() => void handleChangeAndRebuild()}
			/>
		</SettingsGroup>
	);
}
