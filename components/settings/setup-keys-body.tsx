"use client";

import { useState, type RefObject } from "react";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { MenuShell } from "@/components/menu-shell";
import { CustomEndpointSetup, type ProviderKeyInfo } from "./keys-section.tsx";
import { ProviderMenuList } from "./model-menu.tsx";
import { SubscriptionConnections } from "./subscription-connections.tsx";

/** Popular starter providers surfaced immediately on frame 0 above the full provider menu. */
const STARTER_PROVIDER_IDS = ["anthropic", "openai", "google", "openrouter"] as const;

const FALLBACK_STARTER_PROVIDERS: readonly ProviderKeyInfo[] = [
	{ id: "anthropic", label: "Anthropic", envVar: "ANTHROPIC_API_KEY" },
	{ id: "openai", label: "OpenAI", envVar: "OPENAI_API_KEY" },
	{ id: "google", label: "Google", envVar: "GEMINI_API_KEY" },
	{ id: "openrouter", label: "OpenRouter", envVar: "OPENROUTER_API_KEY" },
];

const PROVIDER_KEY_PLACEHOLDERS: Partial<Record<string, string>> = {
	anthropic: "Paste Anthropic key (sk-ant-…)",
	openai: "Paste OpenAI key (sk-…)",
	google: "Paste Google AI Studio key (AIza…)",
	openrouter: "Paste OpenRouter key (sk-or-…)",
};

function indefiniteArticle(word: string): "a" | "an" {
	return /^[aeiou]/i.test(word.trim()) ? "an" : "a";
}

export const PROVIDER_KEY_URLS: Partial<Record<string, string>> = {
	anthropic: "https://console.anthropic.com/settings/keys",
	openai: "https://platform.openai.com/api-keys",
	google: "https://aistudio.google.com/apikey",
	openrouter: "https://openrouter.ai/keys",
	groq: "https://console.groq.com/keys",
	deepseek: "https://platform.deepseek.com/api_keys",
	xai: "https://console.x.ai/",
	mistral: "https://console.mistral.ai/api-keys",
};

/**
 * Stage 1's pure body extracted from `components/setup-dialog.tsx` to keep
 * `setup-dialog.tsx` well below the 1,000 LOC ceiling (`~610 LOC`).
 */
export function SetupKeysBody({
	providers,
	connectedProviders = [],
	provider,
	value,
	saving,
	error,
	menuOpen,
	onToggleMenu,
	onCloseMenu,
	onPick,
	onValue,
	onSave,
	onContinue,
	menuAnchor,
	isCustom,
	onCustomSaved,
}: {
	providers: ProviderKeyInfo[] | undefined;
	connectedProviders?: readonly { id: string; label: string }[];
	provider: ProviderKeyInfo | null;
	value: string;
	saving: boolean;
	error: string | null;
	menuOpen: boolean;
	onToggleMenu: () => void;
	onCloseMenu?: () => void;
	onPick: (p: ProviderKeyInfo) => void;
	onValue: (v: string) => void;
	onSave: () => void;
	onContinue?: () => void;
	menuAnchor: RefObject<HTMLDivElement | null>;
	isCustom?: boolean;
	onCustomSaved?: () => void;
}) {
	const [showKey, setShowKey] = useState(false);
	const resolvedStarters = (providers ?? []).filter((p) => (STARTER_PROVIDER_IDS as readonly string[]).includes(p.id));
	const starters = resolvedStarters.length > 0 ? resolvedStarters : FALLBACK_STARTER_PROVIDERS;
	const starterIds = new Set(starters.map((p) => p.id));
	const connectedIds = new Set(connectedProviders.map((p) => p.id));
	const extraConnected = connectedProviders.filter((p) => !starterIds.has(p.id));
	const hasDesktopSubscriptions = typeof window !== "undefined" && Boolean(window.lh?.subscriptions || window.lh?.chatgpt);
	const keyHelpUrl = provider ? PROVIDER_KEY_URLS[provider.id] : undefined;
	const keyPlaceholder = (provider && PROVIDER_KEY_PLACEHOLDERS[provider.id]) || "Paste API key…";
	return (
		<div className="flex flex-col gap-4" data-testid="setup-stage-keys">
			<p className="font-ui text-xs leading-relaxed text-[var(--dust)] [text-wrap:pretty]">
				{connectedProviders.length > 0
					? "Connected! Add another provider if you’d like to mix models across roles, or continue to choose your models."
					: "Pick a provider and paste an API key to give your teacher a voice. Smart default models will be ready in one click."}
			</p>
			{extraConnected.length > 0 && (
				<div className="flex flex-wrap items-center gap-1.5" data-testid="setup-connected-providers">
					{extraConnected.map((p) => (
						<span
							key={p.id}
							className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ink)]/35 bg-[var(--ink-wash)] px-2.5 py-1 font-ui text-xs font-medium text-[var(--ink)]"
						>
							<CheckIcon aria-hidden="true" className="size-3" />
							<span>{p.label}</span>
						</span>
					))}
				</div>
			)}
			{starters.length > 0 && (
				<div className="flex flex-wrap items-center gap-2" data-testid="setup-starter-providers">
					{starters.map((p) => {
						const active = provider?.id === p.id;
						const connected = connectedIds.has(p.id);
						return (
							<button
								key={p.id}
								type="button"
								onClick={() => onPick(p)}
								className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 font-ui text-xs transition-colors ${
									active
										? "border-[var(--ink)] bg-[var(--ink-wash)] font-medium text-[var(--ink)]"
										: connected
											? "border-[var(--line-strong)] bg-[var(--board)] text-[var(--chalk)] hover:border-[var(--ink)]/50"
											: "border-[var(--line)] bg-[var(--board)] text-[var(--chalk-soft)] hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
								}`}
							>
								{connected && <CheckIcon aria-hidden="true" className="size-3 text-[var(--ink)]" />}
								<span>{p.label}</span>
							</button>
						);
					})}
				</div>
			)}
			<div className="flex flex-col gap-2.5">
				<div ref={menuAnchor} className="relative w-full">
					<button
						type="button"
						aria-label={provider ? `Provider: ${provider.label}` : "Choose an AI provider"}
						data-testid="setup-key-provider"
						aria-expanded={menuOpen}
						onClick={onToggleMenu}
						className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--board)] px-3 font-ui text-xs text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)]"
					>
						<span className="min-w-0 flex-1 truncate text-left">{provider ? provider.label : "More providers…"}</span>
						<ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--dust)]" />
					</button>
					{menuOpen && (
						<MenuShell
							anchorRef={menuAnchor}
							testid="setup-key-provider-menu"
							onClose={() => { onCloseMenu?.(); return "closed"; }}
							preferredSide="down"
							align="left"
							menuClass="flex w-[22rem] max-w-[calc(100vw-3rem)] flex-col rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-2 text-xs shadow-xl"
						>
							<ProviderMenuList providers={providers ?? []} onPick={onPick} />
						</MenuShell>
					)}
				</div>
				{provider && (isCustom ? <CustomEndpointSetup onSaved={onCustomSaved ?? onSave} /> : (
					<div className="flex w-full flex-col gap-2">
						<div className="flex items-center gap-2">
							<div className="relative flex min-w-0 flex-1 items-center">
								<input
									type={showKey ? "text" : "password"}
									autoComplete="off"
									value={value}
									onChange={(e) => onValue(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter" && value.trim()) onSave();
									}}
									placeholder={keyPlaceholder}
									aria-label={`${provider.label} key`}
									data-testid="setup-key-input"
									disabled={saving}
									autoFocus
									className="h-9 min-w-0 w-full rounded-lg border border-[var(--line)] bg-[var(--board)] pl-3 pr-8 font-mono text-xs text-[var(--chalk)] outline-none placeholder:text-[var(--dust-faint)] focus:border-[var(--ink)]"
								/>
								<button
									type="button"
									aria-label={showKey ? "Hide API key" : "Show API key"}
									onClick={() => setShowKey((v) => !v)}
									className="absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded text-[var(--dust)] hover:text-[var(--chalk)]"
								>
									{showKey ? <EyeOffIcon aria-hidden="true" className="size-3.5" /> : <EyeIcon aria-hidden="true" className="size-3.5" />}
								</button>
							</div>
							<button
								type="button"
								onClick={onSave}
								disabled={saving || !value.trim()}
								data-testid="setup-key-save"
								className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3.5 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
							>
								{saving ? "Saving…" : "Save key"}
							</button>
						</div>
						{keyHelpUrl && (
							<a
								href={keyHelpUrl}
								target="_blank"
								rel="noreferrer"
								className="inline-flex w-fit items-center gap-1 font-ui text-xs text-[var(--ink)] underline-offset-2 hover:underline"
							>
								<span>Get {indefiniteArticle(provider.label)} {provider.label} API key</span>
								<ExternalLinkIcon aria-hidden="true" className="size-3" />
							</a>
						)}
					</div>
				))}
				{error && (
					<p role="alert" data-testid="setup-key-error" className="text-xs text-[var(--miss)]">
						{error}
					</p>
				)}
				<p className="font-ui text-xs leading-relaxed text-[var(--dust-faint)] [text-wrap:pretty]">
					Keys stay only on this device. Local CLIs can be connected anytime in Settings → Providers.
				</p>
			</div>
			{hasDesktopSubscriptions ? (
				<div className="mt-1 border-t border-[var(--line)] pt-4"><h3 className="mb-3 font-ui text-xs font-medium text-[var(--dust)]">Or connect a subscription</h3><SubscriptionConnections setup /></div>
			) : (
				<details className="mt-1 border-t border-[var(--line)] pt-3">
					<summary className="cursor-pointer select-none font-ui text-xs font-medium text-[var(--dust)] hover:text-[var(--chalk)]">
						Or connect a subscription <span className="font-normal text-[var(--dust-faint)]">(desktop app)</span>
					</summary>
					<div className="mt-3"><SubscriptionConnections setup /></div>
				</details>
			)}
			{connectedProviders.length > 0 && onContinue && (
				<div className="flex items-center justify-end border-t border-[var(--line)] pt-3.5">
					<button
						type="button"
						data-testid="setup-continue-to-models"
						onClick={onContinue}
						className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ink)] px-4 font-ui text-xs font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
					>
						<span>Continue to models</span>
						<ArrowRightIcon aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			)}
		</div>
	);
}
