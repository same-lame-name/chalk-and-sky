"use client";
/**
 * The model menu (extracted 2026-09-20 from model-picker.tsx, owner ask:
 * the agent settings' role selects use the EXACT same dropdown as the
 * chat model selector — same look, same machine). The fuzzy search +
 * arrow-walk + Enter pick machine lives here once; each mount owns only
 * the popover shell (positioning, outside-click, Esc — the chat control
 * opens UP from the bottom bar, the settings rows open DOWN inside the
 * dialog).
 *
 * The appearance wave (2026-09-26) added the reading-font picker over the
 * same machine: FontMenuList (families instead of models, plus the
 * always-offerable DEFAULT row and a custom-family escape input).
 *
 * Keyboard machine (owner polish, 2026-09-17): focus STAYS in the search
 * field — ↑/↓ walk the filtered results (clamped, no wrap), Enter picks
 * the walked row (or the first result when nothing is walked).
 * stopPropagation keeps these keys out of every other listener while the
 * menu is open.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckIcon } from "lucide-react";
import type { ModelCatalogEntry } from "@/src/core";
import { ANTIGRAVITY_PROVIDER, CLAUDE_CODE_PROVIDER, CUSTOM_PROVIDER, fuzzyScore, isVisionSelectable, subscriptionLabel } from "@/src/core";
import { formatTokens } from "@/components/usage-format";
import { useDeveloperMode } from "@/components/settings/general-preferences";
import { SearchMenuList } from "./search-menu-list";

/** The model dropdown body — fuzzy search + ranked list. `models ===
 *  undefined` is the catalog-loading state; an empty result list gets
 *  its own quiet line. */
export function ModelMenuList({
	models,
	effectiveId,
	effectiveProvider,
	onPick,
	footer,
	vision,
}: {
	/** The full catalog — undefined while it loads. */
	models: ModelCatalogEntry[] | undefined;
	/** Currently effective id (the row gets the quiet highlight). */
	effectiveId: string | undefined;
	/** The effective id's provider (model-slots wave: the catalog
	 *  federates multiple providers and ids can collide across them —
	 *  the highlight must match BOTH coordinates or it lands on the
	 *  wrong row). */
	effectiveProvider?: string;
	/** Receives the chosen entry. */
	onPick: (entry: ModelCatalogEntry) => void;
	/** Quiet footer note under the list (context-specific). */
	footer?: string;
	/** Vision slot: only image-capable models are selectable — plus every
	 *  custom-endpoint model, whose capability the endpoint may not report.
	 *  Image-capable ones float to the top. */
	vision?: boolean;
}) {
	// Vision slot: keep known image-capable models, custom-endpoint models, and
	// live-discovered models from providers whose `/models` API does not report
	// modality metadata (floating known image-capable models to the top).
	const visionItems = vision
		? models?.filter((m) => isVisionSelectable(m, CUSTOM_PROVIDER.id))
		: models;
	return (
		<>
			<SearchMenuList
				items={visionItems}
				itemKey={(m) => `${m.provider}/${m.id}`}
				searchTerms={(m) => [m.provider, m.id, m.name]}
				compare={(a, b) => a.id.localeCompare(b.id)}
				prioritize={vision ? (m) => m.input.includes("image") : undefined}
				isSelected={(m) => m.id === effectiveId && m.provider === (effectiveProvider ?? m.provider)}
				onPick={onPick}
				searchTestid="model-search"
				listTestid="model-list"
				optionTestid={(m) => `model-option-${m.id.replace(/[^a-z0-9-]/gi, "_")}`}
				placeholder="Search models…"
				loading="Loading models…"
				empty="No models match."
				renderItem={(m) => {
					const billingTag =
						m.provider === CLAUDE_CODE_PROVIDER
							? "CLI billing"
							: m.provider === ANTIGRAVITY_PROVIDER
								? "ACP billing"
								: subscriptionLabel(`${m.provider}:${m.id}`) ?? null;
					const billingTitle =
						m.provider === CLAUDE_CODE_PROVIDER
							? "Billing is determined by your Claude Code configuration; Chalk & Sky does not estimate it."
							: m.provider === ANTIGRAVITY_PROVIDER
								? "Billing is determined by your Antigravity ACP account; Chalk & Sky does not estimate it."
								: billingTag
									? "Subscription connection"
									: undefined;
					return <>
						<span className="flex items-center justify-between gap-2">
							<span className="truncate text-card-foreground">{m.name}</span>
							{billingTag && (
								<span className="shrink-0 tabular-nums text-muted-foreground" title={billingTitle}>
									{billingTag}
								</span>
							)}
						</span>
						<span className="flex items-center justify-between gap-2 text-muted-foreground">
							<span className="flex min-w-0 items-center gap-2">
								<span className="shrink-0">
									{subscriptionLabel(`${m.provider}:${m.id}`) ? `${subscriptionLabel(`${m.provider}:${m.id}`)} (subscription)` : m.provider}
								</span>
								<span className="truncate font-mono text-[length:var(--lh-ui-micro)] opacity-80">{m.id}</span>
							</span>
							<span className="shrink-0 tabular-nums">{m.contextWindow === null ? "—" : formatTokens(m.contextWindow)}</span>
						</span>
					</>;
				}}
			/>
			{footer && (
				<div className="mt-1 border-t px-2 pt-1.5 text-xs text-muted-foreground">{footer}</div>
			)}
		</>
	);
}

/** The thinking-level dropdown body — the levels this model actually
 *  supports, ✓ on the effective one. Same shape as the chat selector's. */
export function ThinkingMenuList({
	levels,
	effectiveLevel,
	onPick,
	empty,
	footer,
}: {
	levels: string[];
	effectiveLevel: string | undefined;
	onPick: (level: string) => void;
	/** Shown instead of the list when there are no levels. */
	empty?: ReactNode;
	footer?: string;
}) {
	return (
		<>
			{levels.length === 0 ? (
				<div className="px-2 py-3 text-center text-muted-foreground">{empty ?? "No thinking levels."}</div>
			) : (
				levels.map((level) => (
					<button
						key={level}
						type="button"
						data-testid={`thinking-option-${level}`}
						onClick={() => onPick(level)}
						className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted ${
							level === effectiveLevel ? "bg-muted/60 text-card-foreground" : "text-card-foreground"
						}`}
					>
						<span>{level}</span>
						{level === effectiveLevel && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ink)]" />}
					</button>
				))
			)}
			{footer && (
				<div className="mt-1 border-t px-2 pt-1.5 text-xs text-muted-foreground">{footer}</div>
			)}
		</>
	);
}

/** The provider-picker dropdown body (keys wave-5 polish, 2026-09-21:
 *  the owner wanted the Add-provider control to match the app's dropdown
 *  language) — the same fuzzy-search + arrow-walk + Enter machine over
 *  the pi-ai provider table. Rows read: provider label, its env var in
 *  quiet mono on the right. */
export function ProviderMenuList({
	providers,
	onPick,
	showEnvVars,
}: {
	providers: { id: string; envVar: string; label: string }[];
	onPick: (provider: { id: string; envVar: string; label: string }) => void;
	showEnvVars?: boolean;
}) {
	const devMode = useDeveloperMode();
	const displayEnvVars = showEnvVars ?? devMode;
	const [query, setQuery] = useState("");
	const [menuIdx, setMenuIdx] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLUListElement>(null);

	useEffect(() => {
		searchRef.current?.focus();
	}, []);

	useEffect(() => {
		if (menuIdx === null) return;
		listRef.current?.querySelector(`[data-idx="${menuIdx}"]`)?.scrollIntoView({ block: "nearest" });
	}, [menuIdx]);

	const results = providers
		.map((p) => ({ p, s: fuzzyScore(query, p.id, p.envVar, p.label) }))
		.filter((r) => r.s !== null)
		.sort((a, b) => b.s! - a.s! || a.p.id.localeCompare(b.p.id))
		.map((r) => r.p);

	return (
		<>
			<input
				ref={searchRef}
				data-testid="provider-search"
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					setMenuIdx(null);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						e.stopPropagation();
						if (results.length === 0) return;
						setMenuIdx((i) =>
							e.key === "ArrowDown"
								? Math.min((i ?? -1) + 1, results.length - 1)
								: Math.max((i ?? results.length) - 1, 0),
						);
					} else if (e.key === "Enter") {
						const chosen = results[menuIdx ?? 0];
						if (chosen) {
							e.preventDefault();
							e.stopPropagation();
							onPick(chosen);
						}
					}
				}}
				placeholder="Search providers…"
				className="lh-input mb-1.5 w-full rounded-lg border bg-background px-2 py-1.5 text-foreground outline-none focus:ring-1 focus:ring-ring"
			/>
			{results.length === 0 && (
				<div className="px-2 py-3 text-center text-muted-foreground">No providers match.</div>
			)}
			<ul ref={listRef} data-testid="provider-list" className="flex max-h-72 flex-col overflow-y-auto px-1">
				{results.map((p, i) => (
					<li key={p.id}>
						<button
							type="button"
							data-testid={`provider-option-${p.id.replace(/[^a-z0-9-]/gi, "_")}`}
							data-idx={i}
							onClick={() => onPick(p)}
							className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted ${
								i === menuIdx ? "bg-accent/40 ring-1 ring-inset ring-border" : ""
							}`}
						>
							<span className="truncate text-card-foreground">{p.label}</span>
							{displayEnvVars && <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.envVar}</span>}
						</button>
					</li>
				))}
			</ul>
		</>
	);
}

export interface FontSpecialOption {
	value: string;
	label: string;
	hint?: string;
	searchTerms?: string[];
}

/** The reading-font dropdown's row set — the SAME fuzzy + arrow-walk +
 *  Enter machine over font families. The DEFAULT row (null) is a candidate
 *  like any family: it matches empty and default-label queries, so an
 *  unfiltered list opens with the default first and a searched list drops it
 *  honestly — Enter can never pick a row that isn't on screen. */
export function fontMenuResults(
	query: string,
	families: string[],
	defaultSearchTerms: readonly string[] = ["Literata", "default"],
): Array<string | null> {
	const scored = families
		.map((f) => ({ f, s: fuzzyScore(query, f) }))
		.filter((r) => r.s !== null)
		.sort((a, b) => b.s! - a.s! || a.f.localeCompare(b.f))
		.map((r) => r.f);
	const defaultScore = fuzzyScore(query, ...defaultSearchTerms);
	if (query.trim() === "" || defaultScore !== null) return [null, ...scored];
	return scored;
}

/** The custom-family action row's decision (pure): a typed query that matches
 *  NO family or special preset becomes the "Use '<query>'" custom pick. */
export function customFamilyFor(
	query: string,
	families: string[],
	defaultSearchTerms: readonly string[] = ["Literata", "default"],
	extraPresets: readonly FontSpecialOption[] = [],
): string | null {
	const trimmed = query.trim();
	if (trimmed === "") return null;
	const hasPresetMatch = extraPresets.some(
		(p) => fuzzyScore(query, p.label, p.value, ...(p.searchTerms ?? [])) !== null,
	);
	return fontMenuResults(query, families, defaultSearchTerms).length === 0 && !hasPresetMatch ? trimmed : null;
}

/** The font dropdown body — ONE search field: the fuzzy machine filters the
 *  families and optional special presets, and when nothing matches, a
 *  "Use '<query>'" action row commits the typed text as a custom family. */
export function FontMenuList({
	families,
	effectiveFamily,
	onPick,
	footer,
	defaultLabel = "Literata",
	defaultSearchTerms,
	extraPresets = [],
}: {
	/** Enumerated font families (already deduped/sorted by the caller);
	 *  undefined while the enumeration runs. */
	families: string[] | undefined;
	/** The stored override (null = the voice's factory default). */
	effectiveFamily: string | null;
	/** Receives the pick: a family/preset string, or null for the default. */
	onPick: (family: string | null) => void;
	/** Quiet footer note under the list. */
	footer?: string;
	/** Label shown for the `null` default row (default: "Source Serif 4"). */
	defaultLabel?: string;
	/** Search terms matching the `null` default row. */
	defaultSearchTerms?: readonly string[];
	/** Optional voice-specific presets (e.g. "Match Teacher", "CMU Serif"). */
	extraPresets?: readonly FontSpecialOption[];
}) {
	const [query, setQuery] = useState("");
	const [menuIdx, setMenuIdx] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLUListElement>(null);

	useEffect(() => {
		searchRef.current?.focus();
	}, []);

	useEffect(() => {
		if (menuIdx === null) return;
		listRef.current?.querySelector(`[data-idx="${menuIdx}"]`)?.scrollIntoView({ block: "nearest" });
	}, [menuIdx]);

	const resolvedDefaultTerms = defaultSearchTerms ?? [defaultLabel, "default"];
	const matchedPresets = extraPresets.filter(
		(p) => query.trim() === "" || fuzzyScore(query, p.label, p.value, ...(p.searchTerms ?? [])) !== null,
	);
	const results = fontMenuResults(query, families ?? [], resolvedDefaultTerms);
	const customFamily = customFamilyFor(query, families ?? [], resolvedDefaultTerms, extraPresets);

	type WalkEntry = { kind: "default" } | { kind: "preset"; preset: FontSpecialOption } | { kind: "family"; family: string } | { kind: "custom"; family: string };
	const walkable: WalkEntry[] = customFamily !== null
		? [{ kind: "custom", family: customFamily }]
		: [
			...(results[0] === null ? [{ kind: "default" as const }] : []),
			...matchedPresets.map((preset) => ({ kind: "preset" as const, preset })),
			...results.filter((f): f is string => f !== null).map((family) => ({ kind: "family" as const, family })),
		];

	return (
		<>
			<input
				ref={searchRef}
				data-testid="font-search"
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					setMenuIdx(null);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						e.stopPropagation();
						if (walkable.length === 0) return;
						setMenuIdx((i) =>
							e.key === "ArrowDown"
								? Math.min((i ?? -1) + 1, walkable.length - 1)
								: Math.max((i ?? walkable.length) - 1, 0),
						);
					} else if (e.key === "Enter") {
						const chosen = walkable[menuIdx ?? 0];
						if (chosen !== undefined) {
							e.preventDefault();
							e.stopPropagation();
							if (chosen.kind === "default") onPick(null);
							else if (chosen.kind === "preset") onPick(chosen.preset.value);
							else onPick(chosen.family);
						}
					}
				}}
				placeholder="Search fonts…"
				className="lh-input mb-1.5 w-full rounded-lg border bg-background px-2 py-1.5 text-foreground outline-none focus:ring-1 focus:ring-ring"
			/>
			{!families && <div className="px-2 py-3 text-center text-muted-foreground">Loading fonts…</div>}
			<ul ref={listRef} data-testid="font-list" className="flex max-h-72 flex-col overflow-y-auto px-1">
				{families &&
					walkable.map((entry, i) => {
						if (entry.kind === "default") {
							const effective = effectiveFamily === null;
							return (
								<li key="__default">
									<button
										type="button"
										data-testid="font-option-default"
										data-idx={i}
										onClick={() => onPick(null)}
										className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted ${
											i === menuIdx ? "bg-accent/40 ring-1 ring-inset ring-border" : ""
										}${effective && i !== menuIdx ? " bg-muted/60" : ""}`}
									>
										<span className="truncate text-card-foreground">{defaultLabel}</span>
										<span className="shrink-0 text-muted-foreground">default</span>
									</button>
								</li>
							);
						}
						if (entry.kind === "preset") {
							const effective = effectiveFamily === entry.preset.value;
							return (
								<li key={`preset-${entry.preset.value}`}>
									<button
										type="button"
										data-testid={`font-option-${entry.preset.value.replace(/[^a-z0-9-]/gi, "_")}`}
										data-idx={i}
										onClick={() => onPick(entry.preset.value)}
										className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted ${
											i === menuIdx ? "bg-accent/40 ring-1 ring-inset ring-border" : ""
										}${effective && i !== menuIdx ? " bg-muted/60" : ""}`}
									>
										<span className="truncate text-card-foreground">{entry.preset.label}</span>
										<span className="shrink-0 text-muted-foreground">
											{entry.preset.hint ?? (effective && <CheckIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />)}
										</span>
									</button>
								</li>
							);
						}
						if (entry.kind === "custom") {
							return (
								<li key="__custom">
									<button
										type="button"
										data-testid="font-option-custom"
										data-idx={i}
										onClick={() => onPick(entry.family)}
										className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted ${
											i === menuIdx ? "bg-accent/40 ring-1 ring-inset ring-border" : ""
										}`}
									>
										<span className="truncate text-card-foreground">Use “{entry.family}”</span>
										<span className="shrink-0 text-muted-foreground">custom</span>
									</button>
								</li>
							);
						}
						const family = entry.family;
						const effective = family === effectiveFamily;
						return (
							<li key={family}>
								<button
									type="button"
									data-testid={`font-option-${family.replace(/[^a-z0-9-]/gi, "_")}`}
									data-idx={i}
									onClick={() => onPick(family)}
									className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted ${
										i === menuIdx ? "bg-accent/40 ring-1 ring-inset ring-border" : ""
									}${effective && i !== menuIdx ? " bg-muted/60" : ""}`}
								>
									<span
										className="truncate text-card-foreground"
										style={{ fontFamily: family === "CMU Serif" ? '"lh-cmu", serif' : `"${family}", sans-serif` }}
									>
										{family}
									</span>
									<span className="shrink-0 text-muted-foreground">{effective && <CheckIcon aria-hidden="true" className="size-3.5 text-[var(--ink)]" />}</span>
								</button>
							</li>
						);
					})}
			</ul>
			{footer && <div className="px-2 pt-1.5 text-xs text-muted-foreground">{footer}</div>}
		</>
	);
}
