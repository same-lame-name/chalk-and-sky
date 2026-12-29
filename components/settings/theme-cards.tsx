"use client";
/**
 * THE THEME PICKER (theme wave, 2026-11-04): a grid of theme cards — the
 * presets, then the imported customs, then the dashed "Import JSON" card —
 * under a header that names the active theme and offers "Export JSON".
 *
 * Each card previews its theme with literal colors (never the page's live
 * tokens): an "Aa ai" sample on the theme background (text + accent ink)
 * and four dots — surface, accent, error, success. Picking a card only
 * changes `appearance.theme`; overrides ride along untouched. Imports POST
 * the file's JSON to /api/themes (the server validates; its error shows in
 * the import card). Export downloads the ACTIVE theme with every override
 * applied — re-importing it reproduces what is on screen.
 */

import { useRef, useState } from "react";
import { CheckIcon, DownloadIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { exportThemeFile, themeVars, type AppearanceSettings, type Theme } from "@/src/core";

/** The selected card's frame: a 2px gap in the dialog surface, then a 1px
 *  ring in Student ink (the check by the name does the rest). */
const SELECTED_FRAME = "border-[var(--ink)] ring-1 ring-[var(--ink)]";

function Dot({ color, edge }: { color: string; edge?: string }) {
	return (
		<span
			aria-hidden
			className="size-3 rounded-full"
			style={{ background: color, ...(edge ? { border: `1px solid ${edge}` } : {}) }}
		/>
	);
}

/** The literal-color miniature: never reads the page tokens. */
function Preview({ theme }: { theme: Theme }) {
	const c = theme.colors;
	const ink = themeVars(c, theme.mode)["--ink"] ?? c.accent;
	return (
		<span
			aria-hidden
			className="flex h-11 items-center justify-between rounded-md border px-3"
			style={{ background: c.background, borderColor: c.border }}
		>
			<span className="font-prose text-xl font-semibold" style={{ color: c.text }}>
				Aa <i className="font-normal" style={{ color: ink }}>ai</i>
			</span>
			<span className="flex gap-1.5">
				<Dot color={c.surface} edge={c.border} />
				<Dot color={ink} />
				<Dot color={c.error} />
				<Dot color={c.success} />
			</span>
		</span>
	);
}

/** Save a JSON file through a transient object URL (browser + Electron). */
function downloadJson(filename: string, data: unknown) {
	const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, "\t")}\n`], { type: "application/json" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.click();
	URL.revokeObjectURL(url);
}

/** The Theme row of Settings → Appearance (see the file header). */
export function ThemeCards({
	themes,
	active,
	appearance,
	onSelect,
	onRemoved,
	onImported,
}: {
	/** Presets, then customs (the provider's catalog). */
	themes: readonly Theme[];
	/** The active theme — its card is pressed. */
	active: Theme;
	/** The record delta — the export applies its overrides. */
	appearance: AppearanceSettings | undefined;
	onSelect: (id: string) => void;
	/** After a successful DELETE (the catalog must be re-read). */
	onRemoved: (theme: Theme) => void;
	/** After a successful import (the catalog must be re-read). */
	onImported: (theme: Theme) => void;
}) {
	const fileRef = useRef<HTMLInputElement>(null);
	const [importError, setImportError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const importFile = async (file: File) => {
		setImportError(null);
		let body: unknown;
		try {
			body = JSON.parse(await file.text());
		} catch {
			setImportError(`${file.name} is not valid JSON`);
			return;
		}
		setBusy(true);
		try {
			const res = await fetch("/api/themes", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			const out = (await res.json().catch(() => ({}))) as { theme?: Theme; error?: string };
			if (!res.ok || !out.theme) {
				setImportError(out.error ?? `import failed (${res.status})`);
				return;
			}
			onImported(out.theme);
		} catch {
			setImportError("import failed (network)");
		} finally {
			setBusy(false);
		}
	};

	const remove = async (theme: Theme) => {
		const res = await fetch(`/api/themes/${encodeURIComponent(theme.id)}`, { method: "DELETE" }).catch(() => null);
		if (res?.ok) onRemoved(theme);
	};

	return (
		<div data-testid="row-theme" className="flex flex-col gap-3 py-1">
			<div className="flex items-end justify-between gap-4">
				<span className="min-w-0">
					<span className="block font-ui text-sm font-medium text-[var(--chalk)]">Theme</span>
					<span data-testid="theme-hint" className="block font-ui text-xs text-[var(--dust)]">
						{active.name} ({active.mode} theme) — sets every color below.
					</span>
				</span>
				<button
					type="button"
					data-testid="theme-export"
					onClick={() => downloadJson(`${active.id}.json`, exportThemeFile(active, appearance))}
					className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--board-raised)] px-2.5 font-ui text-xs text-[var(--chalk)] transition-colors hover:border-[var(--line-strong)]"
				>
					<DownloadIcon className="size-3.5" />
					Export JSON
				</button>
			</div>
			<div className="grid grid-cols-3 gap-3">
				{themes.map((theme) => {
					const selected = theme.id === active.id;
					return (
						<div key={theme.id} className="relative min-w-0">
							<button
								type="button"
								data-testid={`theme-card-${theme.id}`}
								aria-pressed={selected}
								onClick={() => onSelect(theme.id)}
								className={cn(
									"flex w-full cursor-pointer flex-col gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--board)] p-3 text-left transition-colors",
									selected ? SELECTED_FRAME : "hover:border-[var(--line-strong)]",
								)}
							>
								<Preview theme={theme} />
								<span className={cn("flex items-center justify-between gap-2", !theme.builtin && "pr-6")}>
									<span className="flex min-w-0 items-center gap-1.5 font-ui text-sm font-medium text-[var(--chalk)]">
										{selected && <CheckIcon className="size-3.5 shrink-0 text-[var(--ink)]" />}
										<span className="truncate">{theme.name}</span>
									</span>
									<span className="shrink-0 rounded-md border border-[var(--line)] px-1.5 font-ui text-xs text-[var(--dust)]">
										{theme.builtin ? theme.mode : "custom"}
									</span>
								</span>
							</button>
							{!theme.builtin && (
								<button
									type="button"
									aria-label={`Remove ${theme.name}`}
									data-testid={`theme-remove-${theme.id}`}
									onClick={() => void remove(theme)}
									className="absolute right-2.5 bottom-2.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-[var(--dust)] transition-colors hover:text-[var(--miss)]"
								>
									<Trash2Icon className="size-3.5" />
								</button>
							)}
						</div>
					);
				})}
				<button
					type="button"
					data-testid="theme-import"
					disabled={busy}
					onClick={() => fileRef.current?.click()}
					className="flex min-h-27 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--line-strong)] p-3 text-center font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--ink)]/60 hover:text-[var(--chalk)] disabled:cursor-default disabled:opacity-50"
				>
					<UploadIcon className="size-4" />
					<span>Import JSON</span>
					{importError ? (
						<span data-testid="theme-import-error" className="text-[var(--miss)]">{importError}</span>
					) : (
						<span className="text-[var(--dust)]">JSON with name, mode, and colors</span>
					)}
				</button>
				<input
					ref={fileRef}
					type="file"
					accept=".json,application/json"
					hidden
					data-testid="theme-import-file"
					onChange={(e) => {
						const file = e.target.files?.[0];
						e.target.value = ""; // the same file can be picked again
						if (file) void importFile(file);
					}}
				/>
			</div>
		</div>
	);
}
