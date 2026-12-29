"use client";

import { useEffect, useRef, useState } from "react";
import { SETTINGS_CONTROL_WIDTH_LG, SETTINGS_CONTROL_WIDTH_SM, ThinSelect } from "./controls";
import {
	CUSTOM_MODEL_DEFAULT_CONTEXT_WINDOW,
	CUSTOM_MODEL_DEFAULT_MAX_TOKENS,
	normalizeBaseUrl,
	type CustomModel,
	type CustomModelOverride,
} from "@/src/core";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";

/** The custom endpoint's non-secret status (GET /api/custom-provider). */
export interface CustomStatus {
	keyReuseRequired: boolean;
	revision: string;
	authMode: "keyless" | "apiKey";
	keySource: "env" | "file" | "none";
	baseUrl: string;
	models: CustomModel[];
	/** User pins by model id (context / max output / thinking). */
	overrides: Record<string, CustomModelOverride>;
	manualModels: string[];
	keyPresent: boolean;
}

export async function readCustomStatus(inspectKey = false): Promise<CustomStatus> {
	const response = await fetch(`/api/custom-provider${inspectKey ? "?authMode=apiKey" : ""}`);
	if (!response.ok) throw new Error("Unable to load custom configuration.");
	const cp = (await response.json()) as Partial<CustomStatus>;
	return {
		keyReuseRequired: Boolean(cp.keyReuseRequired),
		revision: response.headers.get("etag") ?? "",
		authMode: cp.authMode ?? "keyless",
		keySource: cp.keySource ?? "none",
		baseUrl: cp.baseUrl ?? "",
		models: cp.models ?? [],
		overrides: cp.overrides ?? {},
		manualModels: cp.manualModels ?? [],
		keyPresent: Boolean(cp.keyPresent),
	};
}

/** One donor editor for first setup and Settings; setup omits offline pin and
 * disconnect controls, while authentication/revisions/manual IDs stay identical. */
export function CustomEndpointSetup({ onSaved }: { onSaved: () => void | Promise<void> }) {
	const [status, setStatus] = useState<CustomStatus | null>(null);
	const [error, setError] = useState(false);
	async function reload() {
		try {
			setStatus(await readCustomStatus());
			setError(false);
		} catch {
			setError(true);
		}
	}
	useEffect(() => {
		void reload();
	}, []);
	if (!status || error) {
		return (
			<div className="text-xs">
				{error ? "Unable to load custom configuration." : "Loading custom configuration…"}
				{error && <button onClick={() => void reload()}>Retry</button>}
			</div>
		);
	}
	return (
		<CustomEndpointEditor
			key={status.revision}
			setup
			revision0={status.revision}
			authMode0={status.authMode}
			keySource0={status.keySource}
			keyReuseRequired0={status.keyReuseRequired}
			baseUrl0={status.baseUrl}
			keyPresent={status.keyPresent}
			models={status.models}
			overrides={status.overrides}
			manualModels0={status.manualModels}
			onSaved={onSaved}
			onPinsSaved={reload}
			onReload={reload}
			onCancel={reload}
		/>
	);
}

/** The custom endpoint's status row (shown once configured); clicking re-opens the editor. */
export function CustomEndpointRow({
	status,
	expanded,
	onToggle,
}: {
	status: CustomStatus;
	expanded: boolean;
	onToggle: () => void;
}) {
	const count = status.models.length;
	const authLabel =
		status.authMode === "keyless"
			? "Keyless"
			: status.keyPresent
				? "API key"
				: "API key missing";
	return (
		<div data-testid="custom-endpoint-row">
			<button
				type="button"
				data-testid="custom-endpoint-row-btn"
				aria-expanded={expanded}
				onClick={onToggle}
				className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3 text-left transition-colors hover:border-[var(--line-strong)]"
			>
				<span className="flex min-w-0 items-center gap-2.5">
					<span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--tick)]" />
					<span className="truncate font-ui text-sm font-medium text-[var(--chalk)]">Custom endpoint</span>
				</span>
				<span
					data-testid="custom-endpoint-status"
					className="flex max-w-[65%] flex-wrap items-center justify-end gap-1.5 font-mono text-xs text-[var(--dust)]"
				>
					<span className="truncate">{status.baseUrl}</span>
					<span className="rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-ui text-xs tabular-nums text-[var(--chalk-soft)]">
						{count} model{count === 1 ? "" : "s"}
					</span>
					<span className="rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-ui text-xs text-[var(--dust)]">
						{authLabel}
					</span>
				</span>
			</button>
		</div>
	);
}

interface PinDraft {
	context: string;
	maxTokens: string;
	reasoning: "" | "on" | "off";
}

const pinDraft = (pin: CustomModelOverride | undefined): PinDraft => ({
	context: pin?.context === undefined ? "" : String(pin.context),
	maxTokens: pin?.maxTokens === undefined ? "" : String(pin.maxTokens),
	reasoning: pin?.reasoning === undefined ? "" : pin.reasoning ? "on" : "off",
});

function draftsFor(
	models: readonly CustomModel[],
	overrides: Record<string, CustomModelOverride>,
): Record<string, PinDraft> {
	return Object.fromEntries(models.map((m) => [m.id, pinDraft(overrides[m.id])]));
}

function pinsPayload(drafts: Record<string, PinDraft>): Record<string, CustomModelOverride> {
	const out: Record<string, CustomModelOverride> = {};
	for (const [id, d] of Object.entries(drafts)) {
		const pin: CustomModelOverride = {};
		if (d.context.trim()) pin.context = Number(d.context);
		if (d.maxTokens.trim()) pin.maxTokens = Number(d.maxTokens);
		if (d.reasoning !== "") pin.reasoning = d.reasoning === "on";
		if (Object.keys(pin).length) Object.defineProperty(out, id, { value: pin, enumerable: true });
	}
	return out;
}

const pinTestid = (prefix: string, id: string) => `${prefix}-${id.replace(/[^a-z0-9-]/gi, "_")}`;

/** The custom endpoint's connect editor: base URL + key → POST /api/custom-provider,
 *  and the per-model limits form → PATCH (pins, no probe). */
export function CustomEndpointEditor({
	setup = false,
	active = true,
	revision0,
	authMode0,
	keySource0,
	keyReuseRequired0,
	onReload,
	baseUrl0,
	keyPresent: initialKeyPresent,
	models,
	overrides,
	manualModels0,
	onSaved,
	onPinsSaved,
	onCancel,
	onDelete,
}: {
	setup?: boolean;
	active?: boolean;
	revision0: string;
	authMode0: "keyless" | "apiKey";
	keySource0: "env" | "file" | "none";
	keyReuseRequired0: boolean;
	onReload: () => void | Promise<void>;
	baseUrl0: string;
	keyPresent: boolean;
	models: readonly CustomModel[];
	overrides: Record<string, CustomModelOverride>;
	manualModels0: readonly string[];
	onSaved: () => void | Promise<void>;
	onPinsSaved: () => void | Promise<void>;
	onCancel: () => void;
	onDelete?: (revision: string) => Promise<string | null>;
}) {
	const baseUrlRef = useRef<HTMLInputElement>(null);
	const interactions = useOptionalInteractionLayers();
	useEffect(() => {
		if (active && isInteractionScopeEligible(baseUrlRef.current, interactions)) baseUrlRef.current?.focus();
	}, [active, interactions]);
	const [revision, setRevision] = useState(revision0);
	const [authMode, setAuthMode] = useState(authMode0);
	const [keySource, setKeySource] = useState(keySource0);
	const [keyPresent, setKeyPresent] = useState(initialKeyPresent);
	const [keyReuseRequired, setKeyReuseRequired] = useState(keyReuseRequired0);
	const [authLoading, setAuthLoading] = useState(false);
	const [reuseKey, setReuseKey] = useState(false);
	useEffect(() => {
		if (authMode !== "apiKey") return;
		let cancelled = false;
		setAuthLoading(true);
		readCustomStatus(true)
			.then((status) => {
				if (cancelled) return;
				setKeySource(status.keySource);
				setKeyPresent(status.keyPresent);
				setKeyReuseRequired(status.keyReuseRequired);
				if (status.keySource === "env") setKey("");
			})
			.catch(() => {
				if (!cancelled) setError("Unable to inspect effective key. Reload configuration and retry.");
			})
			.finally(() => {
				if (!cancelled) setAuthLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [authMode]);
	const [baseUrl, setBaseUrl] = useState(baseUrl0);
	const [key, setKey] = useState("");
	const [keyTouched, setKeyTouched] = useState(false);
	const [manualModels, setManualModels] = useState(manualModels0.join(", "));
	const [busy, setBusy] = useState(false);
	const [confirmDisconnect, setConfirmDisconnect] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [drafts, setDrafts] = useState<Record<string, PinDraft>>(() => draftsFor(models, overrides));
	const [baseline, setBaseline] = useState(() => JSON.stringify(pinsPayload(draftsFor(models, overrides))));
	const [pinsBusy, setPinsBusy] = useState(false);
	const [pinsError, setPinsError] = useState<string | null>(null);
	const changedTarget = normalizeBaseUrl(baseUrl) !== normalizeBaseUrl(baseUrl0);
	const canConnect =
		Boolean(baseUrl.trim()) &&
		(authMode === "keyless" ||
			(!authLoading &&
				((Boolean(key.trim()) && keySource !== "env") ||
					(keyPresent && (!(changedTarget || keyReuseRequired) || reuseKey)))));

	const draftOf = (m: CustomModel): PinDraft => drafts[m.id] ?? pinDraft(overrides[m.id]);
	const setDraft = (m: CustomModel, patch: Partial<PinDraft>) =>
		setDrafts((prev) => ({ ...prev, [m.id]: { ...draftOf(m), ...patch } }));
	const current = Object.fromEntries(models.map((m) => [m.id, draftOf(m)])) as Record<string, PinDraft>;
	const dirty = JSON.stringify(pinsPayload(current)) !== baseline;

	async function savePins() {
		if (pinsBusy || busy || !dirty) return;
		setPinsBusy(true);
		setPinsError(null);
		const res = await fetch("/api/custom-provider", {
			method: "PATCH",
			headers: { "content-type": "application/json", "if-match": revision },
			body: JSON.stringify({ overrides: pinsPayload(current) }),
		}).catch(() => null);
		if (!res || !res.ok) {
			const b = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
			setPinsError(res ? (b?.error ?? `Save failed (${res.status})`) : "Save failed. Check your connection.");
			setPinsBusy(false);
			return;
		}
		setRevision(res.headers.get("etag") ?? revision);
		const body = (await res.json().catch(() => null)) as { overrides?: Record<string, CustomModelOverride> } | null;
		const next = draftsFor(models, body?.overrides ?? pinsPayload(current));
		setDrafts(next);
		setBaseline(JSON.stringify(pinsPayload(next)));
		await onPinsSaved();
		setPinsBusy(false);
	}

	async function save() {
		if (busy || pinsBusy || !canConnect) return;
		setBusy(true);
		setError(null);
		const res = await fetch("/api/custom-provider", {
			method: "POST",
			headers: { "content-type": "application/json", "if-match": revision },
			body: JSON.stringify({
				baseUrl,
				authMode,
				reuseKey,
				manualModels,
				...(authMode === "apiKey" && keyTouched && key.trim() && keySource !== "env" ? { key } : {}),
			}),
		}).catch(() => null);
		if (!res || !res.ok) {
			const b = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
			setError(res ? (b?.error ?? `Connect failed (${res.status})`) : "Connect failed. Check your connection.");
			setBusy(false);
			return;
		}
		await onSaved();
		setBusy(false);
	}

	return (
		<div
			data-testid="custom-endpoint-editor"
			onKeyDown={(e) => {
				if (e.key === "Escape" && confirmDisconnect) {
					e.preventDefault();
					e.stopPropagation();
					setConfirmDisconnect(false);
				}
			}}
			className="flex flex-col gap-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--board)] p-4"
		>
			<div className="flex items-center gap-2.5">
				<span className="shrink-0 font-ui text-sm font-medium text-[var(--chalk)]">Custom endpoint</span>
				<input
					ref={baseUrlRef}
					type="text"
					value={baseUrl}
					onChange={(e) => setBaseUrl(e.target.value)}
					placeholder="Base URL, e.g. http://localhost:11434/v1"
					aria-label="Custom endpoint base URL"
					data-testid="custom-baseurl-input"
					disabled={busy}
					autoFocus={active}
					className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
				/>
			</div>
			<input
				type="text"
				value={manualModels}
				onChange={(e) => setManualModels(e.target.value)}
				placeholder="Model IDs, comma-separated — optional, needed when the endpoint has no /models list"
				aria-label="Custom endpoint model IDs"
				data-testid="custom-models-input"
				disabled={busy}
				className="h-8 min-w-0 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
			/>
			<div className="flex items-center gap-2 font-ui text-xs text-[var(--dust)]">
				<span>Authentication</span>
				<ThinSelect
					className={`h-7 ${SETTINGS_CONTROL_WIDTH_SM}`}
					ariaLabel="Custom endpoint authentication"
					testid="custom-auth-mode"
					value={authMode}
					disabled={busy || pinsBusy}
					onChange={(val) => {
						setAuthMode(val as "keyless" | "apiKey");
						setReuseKey(false);
					}}
				>
					<option value="keyless">Keyless</option>
					<option value="apiKey">API key</option>
				</ThinSelect>
			</div>
			{authMode === "apiKey" && keySource === "env" && (
				<p className="text-xs text-muted-foreground" data-testid="custom-env-owned">
					Environment supplies the effective key. Change the environment to replace it.
				</p>
			)}
			{authMode === "apiKey" && keyPresent && (changedTarget || keyReuseRequired) && (
				<label className="flex items-center gap-1.5 text-xs">
					<input
						type="checkbox"
						className="accent-[var(--ink)]"
						data-testid="custom-reuse-key"
						checked={reuseKey}
						onChange={(e) => setReuseKey(e.target.checked)}
					/>{" "}
					Allow reuse of the effective existing key for this URL
				</label>
			)}
			<div className="flex items-center gap-2.5">
				{authMode === "apiKey" && (
					<input
						type="password"
						value={key}
						onChange={(e) => {
							setKey(e.target.value);
							setKeyTouched(true);
						}}
						placeholder={keyPresent ? "Leave blank to keep effective key" : "API key"}
						aria-label="Custom endpoint API key"
						data-testid="custom-key-input"
						disabled={busy || pinsBusy || keySource === "env"}
						className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
					/>
				)}
				<button
					type="button"
					onClick={() => void save()}
					disabled={busy || pinsBusy || !canConnect}
					data-testid="custom-save"
					className="shrink-0 cursor-pointer rounded-lg bg-[var(--ink)] px-3 py-1 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
				>
					{busy ? "Connecting…" : "Connect"}
				</button>
				<button
					type="button"
					onClick={onCancel}
					disabled={busy}
					data-testid="custom-cancel"
					className="shrink-0 cursor-pointer px-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
				>
					Cancel
				</button>
				{onDelete && baseUrl0.trim() && !confirmDisconnect && (
					<button
						type="button"
						onClick={() => setConfirmDisconnect(true)}
						disabled={busy || pinsBusy}
						data-testid="custom-delete"
						className="shrink-0 cursor-pointer px-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--miss)]"
					>
						Disconnect
					</button>
				)}
			</div>
			{onDelete && confirmDisconnect && (
				<div
					role="alert"
					data-testid="custom-disconnect-confirm"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--miss)]/35 bg-[color-mix(in_oklab,var(--miss)_8%,var(--board-raised))] px-3 py-2 font-ui text-xs text-[var(--chalk)]"
				>
					<span>Disconnect this custom endpoint? Saved model limits will be cleared.</span>
					<div className="flex shrink-0 items-center gap-2">
						<button
							type="button"
							disabled={busy}
							data-testid="custom-delete-cancel"
							onClick={() => setConfirmDisconnect(false)}
							className="cursor-pointer rounded-md px-2 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
						>
							Cancel
						</button>
						<button
							type="button"
							disabled={busy || pinsBusy}
							data-testid="custom-delete-confirm"
							onClick={async () => {
								setBusy(true);
								const err = await onDelete(revision);
								if (err) {
									setError(err);
									setConfirmDisconnect(false);
								}
								setBusy(false);
							}}
							className="cursor-pointer rounded-md bg-[var(--miss)] px-2.5 py-1 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
						>
							Disconnect
						</button>
					</div>
				</div>
			)}
			{!setup && models.length > 0 && (
				<div className="flex flex-col gap-1" data-testid="custom-pins">
					<div className="flex max-h-56 flex-col gap-1 overflow-y-auto pr-1">
						{models.map((m) => {
							const d = draftOf(m);
							return (
								<div key={m.id} className="flex items-center gap-2" data-testid={pinTestid("custom-pin-row", m.id)}>
									<span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={m.id}>
										{m.id}
										<span className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
											<span>Context: {d.context.trim() ? "user pin" : m.context ? `reported ${m.context}` : `fallback ${CUSTOM_MODEL_DEFAULT_CONTEXT_WINDOW}`}</span>
											<span>Output: {d.maxTokens.trim() ? "user pin" : m.maxTokens ? `reported ${m.maxTokens}` : `fallback ${CUSTOM_MODEL_DEFAULT_MAX_TOKENS}`}</span>
										</span>
									</span>
									<input
										type="text"
										inputMode="numeric"
										value={d.context}
										onChange={(e) => setDraft(m, { context: e.target.value })}
										placeholder={String(m.context ?? CUSTOM_MODEL_DEFAULT_CONTEXT_WINDOW)}
										aria-label={`${m.id} context window in tokens`}
										data-testid={pinTestid("custom-pin-context", m.id)}
										disabled={pinsBusy}
										className="h-8 w-20 shrink-0 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2 text-right font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
									/>
									<input
										type="text"
										inputMode="numeric"
										value={d.maxTokens}
										onChange={(e) => setDraft(m, { maxTokens: e.target.value })}
										placeholder={String(m.maxTokens ?? CUSTOM_MODEL_DEFAULT_MAX_TOKENS)}
										aria-label={`${m.id} max output tokens`}
										data-testid={pinTestid("custom-pin-maxtokens", m.id)}
										disabled={pinsBusy}
										className="h-8 w-20 shrink-0 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2 text-right font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
									/>
									<ThinSelect
										value={d.reasoning}
										onChange={(val) => setDraft(m, { reasoning: val as PinDraft["reasoning"] })}
										ariaLabel={`${m.id} reasoning effort support`}
										testid={pinTestid("custom-pin-reasoning", m.id)}
										disabled={pinsBusy}
										className={SETTINGS_CONTROL_WIDTH_LG}
									>
										<option value="">Reasoning effort: Use reported</option>
										<option value="on">Reasoning effort: Supported</option>
										<option value="off">Reasoning effort: Not supported</option>
									</ThinSelect>
								</div>
							);
						})}
					</div>
					<div className="flex items-center gap-2">
						{pinsError && (
							<p role="alert" data-testid="custom-pins-error" className="text-xs text-error">
								{pinsError}
							</p>
						)}
						<button
							type="button"
							onClick={() => void savePins()}
							disabled={pinsBusy || !dirty}
							data-testid="custom-pins-save"
							className="ml-auto shrink-0 text-xs text-foreground underline-offset-2 hover:underline disabled:text-muted-foreground/40 disabled:no-underline"
						>
							{pinsBusy ? "Saving…" : "Save limits"}
						</button>
					</div>
				</div>
			)}
			<div className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="custom-help">
				{!setup && models.length > 0 && (
					<p data-testid="custom-budget-help">
						Budget pins do not resize backend context. Blank uses reported limits, then fallback (8192 context / 4096 output). Custom pricing is unknown.
					</p>
				)}
				<p data-testid="custom-reasoning-help">
					Reasoning support is a capability declaration. The effort picker’s Off may not disable a custom backend’s default thinking.
				</p>
			</div>
			{(error || pinsError) && (
				<button type="button" data-testid="custom-reload" onClick={() => void onReload()} className="text-left text-xs underline">
					Reload configuration
				</button>
			)}
			{error && (
				<p role="alert" data-testid="custom-error" className="text-xs text-error">
					{error}
				</p>
			)}
		</div>
	);
}
