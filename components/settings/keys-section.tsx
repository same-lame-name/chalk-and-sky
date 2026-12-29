"use client";
/**
 * The Providers / Keys section (`ST10`):
 * - Global `<RefreshModelsButton />` + `<CatalogNoticeStrip />` at top
 * - Connected providers pinned first with live green status dots
 * - Masked API key inputs with reveal toggle, per-row verifying dwell, isolated errors & verification status
 * - Subscriptions with live status pills, External CLIs, Dictation, and collapsible unset Search keys
 */

import { useEffect, useRef, useState } from "react";
import { CheckCircle2Icon, KeyRoundIcon, MicIcon, SearchIcon, SparklesIcon, TerminalIcon } from "lucide-react";
import { CUSTOM_PROVIDER, type AuthKeyStatus } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { DictationLanguageSetting } from "@/components/dictation-language";
import { useInteractionLayer } from "@/components/interaction-layers";
import { useModelCatalog } from "@/components/model-catalog";
import { notifySettingsSaved } from "@/components/settings-signal";
import { SettingsDisclosure, SettingsGroup } from "./controls.tsx";
import { SubscriptionConnections } from "./subscription-connections.tsx";
import { ClaudeCodeInstallationStatus } from "./claude-code-status.tsx";
import { AntigravityInstallationStatus } from "./antigravity-status.tsx";
import { CatalogNoticeStrip, RefreshModelsButton } from "./refresh-models-button.tsx";
import {
	AddProviderEditor,
	AddProviderRow,
	classifyKeys,
	CUSTOM_PROVIDER_INFO,
	keyStatusLine,
	KeyTableRow,
	providerKeyLabel,
	type KeyVerificationBadge,
	type ProviderKeyInfo,
} from "./key-table-rows.tsx";
import {
	CustomEndpointEditor,
	CustomEndpointRow,
	CustomEndpointSetup,
	readCustomStatus,
	type CustomStatus,
} from "./custom-endpoint-editor.tsx";

export {
	classifyKeys,
	CUSTOM_PROVIDER_INFO,
	CustomEndpointSetup,
	keyStatusLine,
	providerKeyLabel,
	type ProviderKeyInfo,
};

interface KeysResponse {
	keys: AuthKeyStatus[];
	providers?: ProviderKeyInfo[];
}

export function KeysSection({ initialRow }: { initialRow?: string }) {
	const {
		catalog: modelCatalog,
		failed: catalogFailed,
		manualRefreshing: catalogManualRefreshing,
		lastOutcome: catalogLastOutcome,
		remoteWarning: catalogRemoteWarning,
		refresh: refreshCatalog,
	} = useModelCatalog();
	const liveErrorEntries = Object.entries(modelCatalog?.liveErrors ?? {});

	const [statuses, setStatuses] = useState<AuthKeyStatus[] | null>(null);
	const [providers, setProviders] = useState<ProviderKeyInfo[] | undefined>(undefined);
	const [loading, setLoading] = useState(true);
	const [openRow, setOpenRow] = useState<string | null>(initialRow ?? null);
	const [adding, setAdding] = useState<ProviderKeyInfo | null>(null);
	const [addingEditors, setAddingEditors] = useState<ProviderKeyInfo[]>([]);
	const [addErrors, setAddErrors] = useState<Record<string, string>>({});
	const [verificationNotes, setVerificationNotes] = useState<Record<string, KeyVerificationBadge>>({});
	const [custom, setCustom] = useState<CustomStatus | null>(null);
	const [addingCustom, setAddingCustom] = useState(false);
	const [customEditorMounted, setCustomEditorMounted] = useState(false);
	const editorScopeRef = useRef<HTMLDivElement>(null);

	useInteractionLayer({
		kind: "view",
		rootRef: editorScopeRef,
		enabled: openRow !== null || adding !== null || addingCustom,
		onClose: () => {
			setOpenRow(null);
			setAdding(null);
			setAddingCustom(false);
			return "closed";
		},
	});
	const discardCustomEditor = () => {
		setAddingCustom(false);
		setCustomEditorMounted(false);
	};
	const discardProviderEditor = (id: string) => {
		setAdding(null);
		setAddingEditors((editors) => editors.filter((provider) => provider.id !== id));
		setAddErrors((prev) => {
			if (!(id in prev)) return prev;
			const next = { ...prev };
			delete next[id];
			return next;
		});
	};

	const reload = async () => {
		try {
			const body = (await fetch("/api/keys").then((r) => r.json())) as KeysResponse;
			setStatuses(body.keys ?? []);
			if (body.providers) setProviders(body.providers);
		} catch {
			setStatuses([]);
		} finally {
			setLoading(false);
		}
		try {
			setCustom(await readCustomStatus());
		} catch {
			/* custom status unavailable — leave it unset */
		}
	};

	useEffect(() => {
		void reload();
	}, []);

	useEffect(() => {
		if (initialRow !== undefined) setOpenRow(initialRow);
	}, [initialRow]);

	async function saveKey(id: string, value: string): Promise<string | null> {
		const res = await fetch(`/api/keys/${encodeURIComponent(id)}?validate=1`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ value }),
		}).catch(() => null);
		if (!res || !res.ok) {
			const body = (await res?.json().catch(() => ({}))) as { error?: unknown } | undefined;
			const msg = typeof body?.error === "string" ? body.error : undefined;
			return res ? (msg ?? `Save failed (${res.status})`) : "Save failed. Check your connection.";
		}
		const body = (await res.json().catch(() => ({}))) as { verification?: KeyVerificationBadge };
		if (body.verification) {
			setVerificationNotes((prev) => ({ ...prev, [id]: body.verification! }));
		}
		await reload();
		notifySettingsSaved("keys");
		return null;
	}

	async function deleteKey(id: string): Promise<void> {
		await fetch(`/api/keys/${id}`, { method: "DELETE" }).catch(() => undefined);
		setVerificationNotes((prev) => {
			if (!(id in prev)) return prev;
			const next = { ...prev };
			delete next[id];
			return next;
		});
		await reload();
		notifySettingsSaved("keys");
	}

	async function disconnectCustom(revision: string): Promise<string | null> {
		const res = await fetch("/api/custom-provider", {
			method: "DELETE",
			headers: { "content-type": "application/json", "if-match": revision },
			body: JSON.stringify({}),
		}).catch(() => null);
		if (!res?.ok) {
			return res ? ((await res.json().catch(() => ({}))).error ?? "Disconnect failed.") : "Disconnect failed. Check your connection.";
		}
		discardCustomEditor();
		await reload();
		notifySettingsSaved("keys");
		return null;
	}

	if (loading || statuses === null) {
		return (
			<p role="status" className="flex items-center gap-2 px-6 py-5 font-ui text-xs text-[var(--dust)]">
				<BrailleSpinner decorative />
				<span>Loading providers…</span>
			</p>
		);
	}

	const { providerRows, toolRows, unknownRows, addable } = classifyKeys(statuses, providers);
	const hasConnectedProviders = providerRows.length > 0 || Boolean(custom?.baseUrl);
	const popularProviderIds = ["anthropic", "openai", "google", "openrouter"];
	const quickAddProviders = popularProviderIds
		.map((id) => addable.find((p) => p.id === id))
		.filter((p): p is ProviderKeyInfo => Boolean(p));

	const dictationRows = toolRows.filter((status) => status.id === "DEEPGRAM_API_KEY");
	const searchRows = toolRows.filter((status) => status.id !== "DEEPGRAM_API_KEY");
	const visibleSearchRows = searchRows.filter(
		(status) => status.present || openRow === status.id || initialRow === status.id,
	);
	const unsetSearchRows = searchRows.filter(
		(status) => !status.present && openRow !== status.id && initialRow !== status.id,
	);

	async function saveNewProvider(p: ProviderKeyInfo, value: string) {
		const err = await saveKey(p.envVar, value);
		if (err) {
			setAddErrors((prev) => ({ ...prev, [p.id]: err }));
		} else {
			discardProviderEditor(p.id);
		}
	}

	const customEditorNode = customEditorMounted ? (
		<div hidden={!addingCustom} inert={!addingCustom} style={{ display: addingCustom ? undefined : "none" }}>
			<CustomEndpointEditor
				active={addingCustom}
				revision0={custom?.revision ?? ""}
				authMode0={custom?.authMode ?? "keyless"}
				keySource0={custom?.keySource ?? "none"}
				keyReuseRequired0={custom?.keyReuseRequired ?? false}
				onReload={async () => {
					await reload();
					discardCustomEditor();
				}}
				baseUrl0={custom?.baseUrl ?? ""}
				keyPresent={custom?.keyPresent ?? false}
				models={custom?.models ?? []}
				overrides={custom?.overrides ?? {}}
				manualModels0={custom?.manualModels ?? []}
				onSaved={async () => {
					discardCustomEditor();
					await reload();
					notifySettingsSaved("keys");
				}}
				onPinsSaved={async () => {
					await reload();
					notifySettingsSaved("keys");
				}}
				onDelete={disconnectCustom}
				onCancel={discardCustomEditor}
			/>
		</div>
	) : null;

	return (
		<div ref={editorScopeRef} className="contents">
			<div className="mb-3 flex flex-col gap-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<p className="font-ui text-[length:var(--lh-ui-meta)] text-[var(--dust)]">
						API keys stay strictly on this device.
					</p>
					<RefreshModelsButton
						refreshing={catalogManualRefreshing}
						failed={catalogFailed || Boolean(catalogRemoteWarning) || liveErrorEntries.length > 0}
						outcome={catalogLastOutcome}
						onRefresh={() => refreshCatalog({ force: true })}
						testId="providers-refresh-models"
					/>
				</div>
				{catalogFailed && (
					<CatalogNoticeStrip tone="error" testId="providers-catalog-error">
						<span>
							Model catalog could not be loaded. Check your connection and refresh models above.
						</span>
					</CatalogNoticeStrip>
				)}
				{!catalogFailed && catalogRemoteWarning && (
					<CatalogNoticeStrip tone="caution" role="status" testId="providers-catalog-warning">
						<span>{catalogRemoteWarning}</span>
					</CatalogNoticeStrip>
				)}
				{!catalogFailed && liveErrorEntries.length > 0 && (
					<CatalogNoticeStrip tone="caution" role="alert" testId="providers-live-errors">
						{liveErrorEntries.map(([providerId, msg]) => (
							<p key={providerId}>{msg}</p>
						))}
					</CatalogNoticeStrip>
				)}
			</div>

			{hasConnectedProviders && (
				<SettingsGroup
					label={
						<span className="inline-flex items-center gap-1.5">
							<CheckCircle2Icon aria-hidden="true" className="size-4 text-[var(--tick)]" />
							<span>Connected providers</span>
						</span>
					}
					testid="group-connected-providers"
				>
					{providerRows.map((status) => (
						<KeyTableRow
							key={status.id}
							label={providerKeyLabel(status.id, providers) ?? status.info?.label ?? status.id}
							docsUrl={status.info?.docsUrl}
							status={status}
							verificationNote={verificationNotes[status.id]}
							expanded={openRow === status.id}
							onToggle={() => setOpenRow(openRow === status.id ? null : status.id)}
							onSave={async (v) => {
								const err = await saveKey(status.id, v);
								if (!err) setOpenRow(null);
								return err;
							}}
							onCancel={() => setOpenRow(null)}
							onDelete={() => deleteKey(status.id)}
							testid={`key-${status.id.toLowerCase()}`}
						/>
					))}
					{custom?.baseUrl && (
						<CustomEndpointRow
							status={custom}
							expanded={addingCustom}
							onToggle={() => {
								setCustomEditorMounted(true);
								setAddingCustom((v) => !v);
							}}
						/>
					)}
					{custom?.baseUrl ? customEditorNode : null}
				</SettingsGroup>
			)}

			<SettingsGroup
				label={
					<span className="inline-flex items-center gap-1.5">
						<KeyRoundIcon aria-hidden="true" className="size-4 text-[var(--ink)]" />
						<span>{hasConnectedProviders ? "Add a provider" : "Model API keys"}</span>
					</span>
				}
				testid="group-provider-keys"
			>
				{!custom?.baseUrl ? customEditorNode : null}
				{quickAddProviders.length > 0 && (
					<div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-testid="keys-quick-providers">
						<span className="mr-1 font-ui text-xs text-[var(--dust)]">Popular:</span>
						{quickAddProviders.map((p) => (
							<button
								key={p.id}
								type="button"
								onClick={() => {
									setAddingCustom(false);
									setAddingEditors((editors) => (editors.some((x) => x.id === p.id) ? editors : [...editors, p]));
									setAdding(p);
								}}
								className="cursor-pointer rounded-full border border-[var(--line)] bg-[var(--board)] px-2.5 py-1 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--ink)] hover:bg-[var(--ink-wash)] hover:text-[var(--ink)]"
							>
								+ {p.label}
							</button>
						))}
					</div>
				)}
				{providers !== undefined && (
					<AddProviderRow
						addable={custom?.baseUrl ? addable : [...addable, CUSTOM_PROVIDER_INFO]}
						onPick={(p) => {
							if (p.id === CUSTOM_PROVIDER.id) {
								setAdding(null);
								setCustomEditorMounted(true);
								setAddingCustom(true);
							} else {
								setAddingCustom(false);
								setAddingEditors((editors) => (editors.some((provider) => provider.id === p.id) ? editors : [...editors, p]));
								setAdding(p);
							}
						}}
					/>
				)}
				{addingEditors.map((provider) => (
					<div
						key={provider.id}
						hidden={adding?.id !== provider.id}
						inert={adding?.id !== provider.id}
						style={{ display: adding?.id === provider.id ? undefined : "none" }}
						className="flex items-start gap-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--board)] px-4 py-3"
						data-testid={`key-${provider.id}-editor`}
					>
						<span className="mt-1.5 shrink-0 font-ui text-sm font-medium text-[var(--chalk)]">{provider.label}</span>
						<AddProviderEditor
							provider={provider}
							active={adding?.id === provider.id}
							onSave={(v) => saveNewProvider(provider, v)}
							onCancel={() => discardProviderEditor(provider.id)}
							error={addErrors[provider.id] ?? null}
						/>
					</div>
				))}
				{unknownRows.length > 0 && (
					<div className="flex flex-col gap-2" data-testid="group-unknown-keys">
						{unknownRows.map((status) => (
							<div key={status.id} data-testid={`unknown-${status.id}`} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-2.5 opacity-55">
								<span className="font-mono text-xs text-[var(--chalk)]">{status.id}</span>
								<span className="font-mono text-xs text-[var(--dust)]">{status.masked}</span>
							</div>
						))}
					</div>
				)}
			</SettingsGroup>

			<SettingsGroup
				label={
					<span className="inline-flex items-center gap-1.5">
						<SparklesIcon aria-hidden="true" className="size-4 text-[var(--ink)]" />
						<span>Subscriptions</span>
					</span>
				}
				testid="group-subscriptions"
			>
				<SubscriptionConnections />
			</SettingsGroup>

			<SettingsGroup
				label={
					<span className="inline-flex items-center gap-1.5">
						<TerminalIcon aria-hidden="true" className="size-4 text-[var(--ink)]" />
						<span>External CLI</span>
					</span>
				}
				testid="group-external-cli"
			>
				<ClaudeCodeInstallationStatus />
				<AntigravityInstallationStatus />
			</SettingsGroup>

			<SettingsGroup
				label={
					<span className="inline-flex items-center gap-1.5">
						<MicIcon aria-hidden="true" className="size-4 text-[var(--ink)]" />
						<span>Dictation</span>
					</span>
				}
				testid="group-dictation"
			>
				{dictationRows.map((status) => (
					<KeyTableRow
						key={status.id}
						label={status.info?.label ?? status.id}
						docsUrl={status.info?.docsUrl}
						status={status}
						verificationNote={verificationNotes[status.id]}
						expanded={openRow === status.id}
						onToggle={() => setOpenRow(openRow === status.id ? null : status.id)}
						onSave={async (v) => {
							const err = await saveKey(status.id, v);
							if (!err) setOpenRow(null);
							return err;
						}}
						onCancel={() => setOpenRow(null)}
						onDelete={() => deleteKey(status.id)}
						testid={`key-${status.id.toLowerCase()}`}
					/>
				))}
				<DictationLanguageSetting />
				{!dictationRows.some((r) => r.present) && (
					<p data-testid="dictation-setup-hint" className="px-1 font-ui text-xs leading-relaxed text-[var(--dust)]">
						Requires a Deepgram API key with the Member role or higher.
					</p>
				)}
			</SettingsGroup>

			<SettingsGroup
				label={
					<span className="inline-flex items-center gap-1.5">
						<SearchIcon aria-hidden="true" className="size-4 text-[var(--ink)]" />
						<span>Search</span>
					</span>
				}
				testid="group-search"
			>
				{visibleSearchRows.map((status) => (
					<KeyTableRow
						key={status.id}
						label={status.info?.label ?? status.id}
						docsUrl={status.info?.docsUrl}
						status={status}
						verificationNote={verificationNotes[status.id]}
						expanded={openRow === status.id}
						onToggle={() => setOpenRow(openRow === status.id ? null : status.id)}
						onSave={async (v) => {
							const err = await saveKey(status.id, v);
							if (!err) setOpenRow(null);
							return err;
						}}
						onCancel={() => setOpenRow(null)}
						onDelete={() => deleteKey(status.id)}
						testid={`key-${status.id.toLowerCase()}`}
					/>
				))}
				{unsetSearchRows.length > 0 && (
					<SettingsDisclosure
						testid="search-keys-add"
						summary={<span>Add search key</span>}
						trailing={
							<span className="font-ui text-xs tabular-nums text-[var(--dust)]">
								{unsetSearchRows.length} available
							</span>
						}
						bodyClassName="flex flex-col gap-2 pt-3"
					>
						{unsetSearchRows.map((status) => (
							<KeyTableRow
								key={status.id}
								label={status.info?.label ?? status.id}
								docsUrl={status.info?.docsUrl}
								status={status}
								verificationNote={verificationNotes[status.id]}
								expanded={openRow === status.id}
								onToggle={() => setOpenRow(openRow === status.id ? null : status.id)}
								onSave={async (v) => {
									const err = await saveKey(status.id, v);
									if (!err) setOpenRow(null);
									return err;
								}}
								onCancel={() => setOpenRow(null)}
								onDelete={() => deleteKey(status.id)}
								testid={`key-${status.id.toLowerCase()}`}
							/>
						))}
					</SettingsDisclosure>
				)}
			</SettingsGroup>
		</div>
	);
}
