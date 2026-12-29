"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, PlusIcon } from "lucide-react";
import { AUTH_KEYS, CUSTOM_PROVIDER, type AuthKeyStatus } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { useInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { MenuShell } from "@/components/menu-shell";
import { cn } from "@/lib/utils";
import { ProviderMenuList } from "./model-menu.tsx";
import { useMinBusyDwell } from "./refresh-models-button.tsx";

/** One pi-ai provider with plain API-key auth (derived from pi-ai's env-key table). */
export interface ProviderKeyInfo {
	id: string;
	envVar: string;
	label: string;
}

export type KeyVerificationBadge = "verified" | "format-only" | "offline-saved";

const VERIFICATION_COPY: Record<KeyVerificationBadge, { text: string; toneClass: string }> = {
	verified: {
		text: "Key verified and saved",
		toneClass: "text-[var(--tick)]",
	},
	"format-only": {
		text: "Format saved (live check unsupported)",
		toneClass: "text-[var(--dust)]",
	},
	"offline-saved": {
		text: "Saved (could not reach provider to verify)",
		toneClass: "text-[var(--caution)]",
	},
};

const TOOL_IDS = AUTH_KEYS.map((k) => k.id) as readonly string[];

/** The custom endpoint's synthetic Add-provider entry (offered only while unconfigured). */
export const CUSTOM_PROVIDER_INFO: ProviderKeyInfo = {
	id: CUSTOM_PROVIDER.id,
	envVar: CUSTOM_PROVIDER.envVar,
	label: CUSTOM_PROVIDER.label,
};

/** The classification driving the table groups. Pure — exported for tests. */
export function classifyKeys(
	statuses: readonly AuthKeyStatus[],
	providers: readonly ProviderKeyInfo[] | undefined,
): {
	providerRows: AuthKeyStatus[];
	toolRows: AuthKeyStatus[];
	unknownRows: AuthKeyStatus[];
	addable: ProviderKeyInfo[];
} {
	const byId = new Map(statuses.map((s) => [s.id, s]));
	const isTool = (id: string) => (TOOL_IDS as readonly string[]).includes(id);
	const providerEnv = new Set((providers ?? []).map((p) => p.envVar));
	const synth = (id: string): AuthKeyStatus => ({
		id,
		info: null,
		present: false,
		masked: null,
		source: "none",
		shadowedByEnv: false,
	});
	const providerRows: AuthKeyStatus[] = [];
	const unknownRows: AuthKeyStatus[] = [];
	for (const s of statuses) {
		if (isTool(s.id)) continue;
		if (s.id === CUSTOM_PROVIDER.envVar) continue;
		if (providerEnv.has(s.id) || (!s.info && providers === undefined)) providerRows.push(s);
		else if (!s.info) unknownRows.push(s);
		else providerRows.push(s);
	}
	return {
		providerRows,
		toolRows: TOOL_IDS.map((id) => byId.get(id) ?? synth(id)),
		unknownRows,
		addable: (providers ?? []).filter((p) => !byId.has(p.envVar)),
	};
}

/** A key row names its credential, not whichever provider sorts first. */
export function providerKeyLabel(id: string, providers: readonly ProviderKeyInfo[] | undefined): string | undefined {
	const matches = providers?.filter((p) => p.envVar === id);
	if (matches?.some((p) => p.id === "opencode") && matches.some((p) => p.id === "opencode-go")) return "OpenCode (Zen / Go)";
	return matches?.[0]?.label;
}

/** Pure status formatter retained for unit tests (`settings-pure.test.ts`). */
export function keyStatusLine(status: AuthKeyStatus): string {
	if (!status.present || !status.masked) return "not set";
	const tail = status.masked.replace(/ \((\d+) chars\)$/, "");
	const chars = status.masked.match(/\((\d+) chars\)$/)?.[1] ?? "?";
	return `${tail} · ${chars}${status.source === "env" ? " · env" : ""}`;
}

function keyStatusFacets(status: AuthKeyStatus): { tail: string; chars: string; fromEnv: boolean } | null {
	if (!status.present || !status.masked) return null;
	const tail = status.masked.replace(/ \((\d+) chars\)$/, "");
	const chars = status.masked.match(/\((\d+) chars\)$/)?.[1] ?? "?";
	return { tail, chars, fromEnv: status.source === "env" };
}

/** One table row: label left, tiny docs link + status right; inline editor when expanded. */
export function KeyTableRow({
	label,
	docsUrl,
	status,
	verificationNote,
	expanded,
	onToggle,
	onSave,
	onDelete,
	onCancel,
	testid,
}: {
	label: string;
	docsUrl?: string;
	status: AuthKeyStatus;
	verificationNote?: KeyVerificationBadge;
	expanded: boolean;
	onToggle: () => void;
	onSave: (value: string) => Promise<string | null>;
	onDelete?: () => Promise<void>;
	onCancel: () => void;
	testid: string;
}) {
	const envOwned = status.source === "env";
	const [value, setValue] = useState("");
	const [showKey, setShowKey] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const { visualBusy, markTriggered } = useMinBusyDwell(busy);
	const isBusy = busy || visualBusy;

	async function save() {
		if (!value.trim() || busy) return;
		setBusy(true);
		markTriggered();
		setError(null);
		const err = await onSave(value);
		if (err) setError(err);
		else {
			setValue("");
			setShowKey(false);
		}
		setBusy(false);
	}

	if (expanded && !envOwned) {
		return (
			<div data-testid={testid}>
				<div
					className="flex items-center gap-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--board)] px-4 py-3"
					data-testid={`${testid}-editor`}
				>
					<span className="shrink-0 font-ui text-sm font-medium text-[var(--chalk)]">{label}</span>
					<div className="relative flex min-w-0 flex-1 items-center">
						<input
							type={showKey ? "text" : "password"}
							autoComplete="off"
							spellCheck={false}
							value={value}
							onChange={(e) => setValue(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") void save();
							}}
							placeholder="Paste key…"
							aria-label={`${label} key`}
							data-testid={`${testid}-input`}
							disabled={isBusy}
							autoFocus
							className="h-8 min-w-0 w-full rounded-lg border border-[var(--line)] bg-[var(--board-raised)] pl-2.5 pr-8 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
						/>
						<button
							type="button"
							aria-label={showKey ? "Hide API key" : "Show API key"}
							data-testid={`${testid}-reveal`}
							onClick={() => setShowKey((v) => !v)}
							className="absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
						>
							{showKey ? (
								<EyeOffIcon aria-hidden="true" className="size-3.5" />
							) : (
								<EyeIcon aria-hidden="true" className="size-3.5" />
							)}
						</button>
					</div>
					<button
						type="button"
						onClick={() => void save()}
						disabled={isBusy || !value.trim()}
						data-testid={`${testid}-save`}
						className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
					>
						{isBusy ? (
							<>
								<BrailleSpinner decorative className="text-[var(--on-ink)]" />
								<span>Verifying…</span>
							</>
						) : (
							<span>Save</span>
						)}
					</button>
					<button
						type="button"
						onClick={onCancel}
						disabled={isBusy}
						data-testid={`${testid}-cancel`}
						className="shrink-0 cursor-pointer px-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
					>
						Cancel
					</button>
					{status.present && status.source === "file" && onDelete && (
						<button
							type="button"
							onClick={() => void onDelete()}
							disabled={isBusy}
							data-testid={`${testid}-delete`}
							className="shrink-0 cursor-pointer px-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--miss)]"
						>
							Delete
						</button>
					)}
				</div>
				{error && (
					<p role="alert" data-testid={`${testid}-error`} className="mt-1 px-1 text-xs text-[var(--miss)]">
						{error}
					</p>
				)}
			</div>
		);
	}

	const facets = keyStatusFacets(status);
	const verificationMeta = status.present && verificationNote ? VERIFICATION_COPY[verificationNote] : null;

	return (
		<div data-testid={testid} className={envOwned ? "opacity-55" : undefined}>
			<div
				className={`flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board)] pr-4 transition-[border-color,background-color] ${
					envOwned ? "" : "hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_3%,var(--board))]"
				}`}
			>
				<button
					type="button"
					aria-expanded={expanded}
					data-testid={`${testid}-row`}
					onClick={() => !envOwned && onToggle()}
					className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-l-xl px-4 py-3 text-left ${
						envOwned ? "cursor-default" : "cursor-pointer"
					}`}
				>
					<span
						aria-hidden="true"
						className={`size-2 shrink-0 rounded-full ${
							status.present ? "bg-[var(--tick)]" : "border border-[var(--line-strong)] bg-transparent"
						}`}
					/>
					<span className="truncate font-ui text-sm font-medium text-[var(--chalk)]">{label}</span>
				</button>
				<span className="flex shrink-0 items-center gap-2">
					{docsUrl && !status.present && (
						<a
							href={docsUrl}
							target="_blank"
							rel="noreferrer"
							className="inline-flex min-h-6 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-2.5 py-1 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--ink)]/50 hover:text-[var(--ink)]"
						>
							<span>Get key</span>
							<ExternalLinkIcon aria-hidden="true" className="size-3" />
						</a>
					)}
					<button
						type="button"
						tabIndex={-1}
						aria-hidden="true"
						onClick={() => !envOwned && onToggle()}
						data-testid={`${testid}-status`}
						className={
							facets
								? `inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--tick)_12%,transparent)] px-2.5 py-0.5 font-mono text-xs text-[var(--tick)] ${envOwned ? "cursor-default" : "cursor-pointer"}`
								: `rounded-full bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] px-2.5 py-0.5 font-ui text-xs text-[var(--dust)] ${envOwned ? "cursor-default" : "cursor-pointer"}`
						}
					>
						{facets ? (
							<>
								<span>{facets.tail}</span>
								<span className="font-ui text-[length:var(--lh-ui-micro)] opacity-80 tabular-nums">{facets.chars} chars</span>
								{facets.fromEnv && <span className="font-ui text-[length:var(--lh-ui-micro)] font-medium">env</span>}
							</>
						) : (
							"Not set"
						)}
					</button>
				</span>
			</div>
			{verificationMeta && (
				<p
					role="status"
					data-testid="key-verification-note"
					className={cn("mt-1 inline-flex items-center gap-1 pl-2 font-ui text-xs", verificationMeta.toneClass)}
				>
					{verificationNote === "verified" && <CheckIcon aria-hidden="true" className="size-3 shrink-0" />}
					<span>{verificationMeta.text}</span>
				</p>
			)}
			{status.shadowedByEnv && (
				<p
					role="status"
					data-testid={`${testid}-shadowed`}
					className="mt-1 pl-2 font-ui text-xs leading-relaxed text-[var(--caution)]"
				>
					An environment variable is overriding your saved key. Unset{" "}
					<code className="font-mono">{status.id}</code> in your environment to use the key saved here.
				</p>
			)}
			{error && (
				<p role="alert" data-testid={`${testid}-error`} className="mt-1 pl-2 text-xs text-[var(--miss)]">
					{error}
				</p>
			)}
		</div>
	);
}

/** The Add-provider control — the table's last row with portaled dropdown. */
export function AddProviderRow({
	addable,
	onPick,
}: {
	addable: ProviderKeyInfo[];
	onPick: (p: ProviderKeyInfo) => void;
}) {
	const [open, setOpen] = useState(false);
	const anchorRef = useRef<HTMLDivElement>(null);
	const interactions = useInteractionLayers();

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="add-provider-menu"]'))) return;
			const target = e.target as Node;
			if (anchorRef.current?.contains(target)) return;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (target instanceof Element && target.closest('[role="dialog"]')) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open, interactions]);

	return (
		<div ref={anchorRef} className="relative">
			<button
				type="button"
				aria-expanded={open}
				data-testid="add-provider"
				onClick={() => setOpen((v) => !v)}
				className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--line-strong)] bg-transparent px-4 py-2.5 text-left font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--ink)] hover:text-[var(--chalk)]"
			>
				<span className="inline-flex items-center gap-1.5">
					<PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
					<span>Add a provider</span>
				</span>
				{addable.length > 0 && <span className="font-mono text-xs text-[var(--dust)]">{addable.length} available</span>}
			</button>
			{open && (
				<MenuShell
					anchorRef={anchorRef}
					testid="add-provider-menu"
					onClose={() => { setOpen(false); return "closed"; }}
					preferredSide="down"
					align="left"
					matchAnchorWidth
					menuClass="flex flex-col rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
				>
					<ProviderMenuList
						providers={addable}
						onPick={(p) => {
							setOpen(false);
							onPick(p);
						}}
					/>
				</MenuShell>
			)}
		</div>
	);
}

/** The paste field for a provider chosen in the Add dropdown (`ST10`). */
export function AddProviderEditor({
	provider,
	active,
	onSave,
	onCancel,
	error,
}: {
	provider: ProviderKeyInfo;
	active: boolean;
	onSave: (value: string) => Promise<void> | void;
	onCancel: () => void;
	error: string | null;
}) {
	const [value, setValue] = useState("");
	const [showKey, setShowKey] = useState(false);
	const [busy, setBusy] = useState(false);
	const { visualBusy, markTriggered } = useMinBusyDwell(busy);
	const isBusy = busy || visualBusy;
	const inputRef = useRef<HTMLInputElement>(null);
	const interactions = useInteractionLayers();
	useEffect(() => {
		if (active && isInteractionScopeEligible(inputRef.current, interactions)) inputRef.current?.focus();
	}, [active, interactions]);

	async function submit() {
		if (!value.trim() || busy) return;
		setBusy(true);
		markTriggered();
		try {
			await onSave(value);
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="flex min-w-0 flex-1 flex-col gap-1.5">
			<div className="flex items-center gap-2">
				<div className="relative flex min-w-0 flex-1 items-center">
					<input
						ref={inputRef}
						type={showKey ? "text" : "password"}
						autoComplete="off"
						spellCheck={false}
						value={value}
						onChange={(e) => setValue(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && value.trim()) void submit();
						}}
						placeholder="Paste key…"
						aria-label={`${provider.label} key`}
						data-testid={`key-${provider.id}-input`}
						disabled={isBusy}
						autoFocus={active}
						className="h-8 min-w-0 w-full rounded-lg border border-[var(--line)] bg-[var(--board-raised)] pl-2.5 pr-8 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
					/>
					<button
						type="button"
						aria-label={showKey ? "Hide API key" : "Show API key"}
						data-testid={`key-${provider.id}-reveal`}
						onClick={() => setShowKey((v) => !v)}
						className="absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
					>
						{showKey ? (
							<EyeOffIcon aria-hidden="true" className="size-3.5" />
						) : (
							<EyeIcon aria-hidden="true" className="size-3.5" />
						)}
					</button>
				</div>
				<button
					type="button"
					onClick={() => void submit()}
					disabled={isBusy || !value.trim()}
					data-testid={`key-${provider.id}-save`}
					className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
				>
					{isBusy ? (
						<>
							<BrailleSpinner decorative className="text-[var(--on-ink)]" />
							<span>Verifying…</span>
						</>
					) : (
						<span>Save</span>
					)}
				</button>
				<button
					type="button"
					onClick={onCancel}
					disabled={isBusy}
					data-testid={`key-${provider.id}-cancel`}
					className="shrink-0 cursor-pointer px-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
				>
					Cancel
				</button>
			</div>
			{error && (
				<p role="alert" className="w-full text-xs text-[var(--miss)]" data-testid={`key-${provider.id}-error`}>
					{error}
				</p>
			)}
		</div>
	);
}
