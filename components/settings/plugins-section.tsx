"use client";

import { useState } from "react";
import { FlaskConical, FolderOpenIcon, Settings } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { usePlugins } from "@/components/plugins";
import type { FrontendPlugin } from "@/components/plugin-manager";
import { Hint } from "@/components/ui/hint";
import { useDeveloperMode } from "./general-preferences.tsx";
import { RefreshActionButton } from "./refresh-models-button";
import { SettingsDisclosure, SettingsGroup, SettingsSection, Toggle } from "./controls";

export const PLUGIN_TRUST_WARNING = "Only enable plugins you trust. Plugins run local code with broad file and network access; they are not sandboxed. A broken plugin may require restarting the app.";

export function PluginsSection({
	onOpenSettings,
	origin = "community",
	hideTitle = false,
	developerMode,
}: {
	onOpenSettings?: (pluginId: string) => void;
	origin?: "core" | "community";
	hideTitle?: boolean;
	/** Explicit override for Developer mode; defaults to live GeneralPreferences context. */
	developerMode?: boolean;
}) {
	const { manager, snapshot } = usePlugins();
	const contextDevMode = useDeveloperMode();
	const devMode = developerMode ?? contextDevMode;
	const [openFolderError, setOpenFolderError] = useState<string | null>(null);
	const core = origin === "core";
	const plugins = snapshot.plugins.filter((plugin) => plugin.info.origin === origin);
	const instruments = core ? plugins.filter((plugin) => plugin.info.manifest?.category === "instrument") : [];
	const capabilities = core ? plugins.filter((plugin) => plugin.info.manifest?.category === "capability") : [];
	const labs = core
		? plugins.filter(
				(plugin) =>
					plugin.info.manifest?.category !== "instrument" &&
					plugin.info.manifest?.category !== "capability",
			)
		: [];
	const enabledLabs = labs.filter((plugin) => plugin.info.enabled);
	const activeCommunity = !core ? plugins.filter((plugin) => plugin.info.enabled) : [];
	const canOpenFolder = typeof window !== "undefined" && typeof window.lh?.openPluginsFolder === "function";

	// ST9: Gate Community plugins behind Developer mode unless an already-enabled plugin needs management.
	if (!core && !devMode) {
		if (activeCommunity.length === 0) return null;
		return (
			<SettingsSection title="Active community plugins" hideTitle={hideTitle} testid="section-plugins-active">
				<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
					These community plugins are currently enabled and remain manageable while Developer mode is off.
				</p>
				{activeCommunity.map((plugin) => (
					<PluginRow
						key={plugin.info.id}
						plugin={plugin}
						onSettings={() => onOpenSettings?.(plugin.info.id)}
					/>
				))}
			</SettingsSection>
		);
	}

	return (
		<SettingsSection
			title={core ? "Classroom instruments" : "Community plugins"}
			hideTitle={hideTitle}
			testid={core ? "section-core-plugins" : "section-plugins"}
		>
			{!core && (
				<>
					<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
						{PLUGIN_TRUST_WARNING}
					</p>
					<details data-testid="plugin-install-help" className="text-xs text-[var(--dust)]">
						<summary className="w-fit cursor-pointer list-none text-[var(--dust)] underline underline-offset-2 hover:text-[var(--chalk)] [&::-webkit-details-marker]:hidden">
							How to install a plugin
						</summary>
						<ol className="mt-2 list-decimal space-y-2 pl-5">
							<li>Clone or copy the plugin into the directory below, using its plugin ID as the folder name.</li>
							<li>For source projects, follow the repository’s dependency setup and run <code>npm run build</code>. Prebuilt packages already contain <code>dist/manifest.json</code> and need no build.</li>
							<li>Refresh the list, then enable the plugin. New plugins are disabled by default.</li>
							<li>Restart the app after changing loaded code. Preserve <code>data/</code> beside <code>dist/</code> when updating.</li>
						</ol>
					</details>
					<SettingsDisclosure
						testid="plugin-directory"
						summary={<span>Plugin folder &amp; reload</span>}
						trailing={
							<RefreshActionButton
								testId="refresh-plugins-button"
								onRefresh={() => {
									void manager?.refresh();
								}}
								refreshing={snapshot.refreshing}
								disabled={!manager || snapshot.plugins.some((plugin) => plugin.busy)}
								failed={Boolean(snapshot.error)}
								idleLabel="Refresh"
								busyLabel="Refreshing…"
								doneLabel="Refreshed"
							/>
						}
						bodyClassName="mt-2.5 border-t border-[var(--line)] pt-2.5"
					>
						<div className="flex items-center justify-between gap-2">
							<p className="font-ui text-xs text-[var(--dust)]">Plugins directory</p>
							{canOpenFolder && (
								<button
									type="button"
									data-testid="open-plugins-folder"
									onClick={() => {
										setOpenFolderError(null);
										void window.lh?.openPluginsFolder?.().catch((err: unknown) => {
											setOpenFolderError(err instanceof Error ? err.message : "Could not open the plugins folder.");
										});
									}}
									className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--line)] px-2 py-1 font-ui text-xs text-[var(--chalk-soft)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
								>
									<FolderOpenIcon aria-hidden="true" className="size-3.5" />
									<span>Open folder</span>
								</button>
							)}
						</div>
						<code className="mt-1 block break-all font-mono text-xs text-[var(--chalk)] select-text">
							{snapshot.directory}
						</code>
						{openFolderError && <p role="alert" className="mt-1.5 text-xs text-[var(--miss)]">{openFolderError}</p>}
					</SettingsDisclosure>
					{snapshot.conflicts.map((conflict) => (
						<p role="alert" key={conflict.id} className="break-words text-xs text-[var(--miss)]">
							{conflict.error}
						</p>
					))}
				</>
			)}
			{snapshot.error && <p role="alert" className="text-xs text-[var(--miss)]">{snapshot.error}</p>}
			{snapshot.loading ? (
				<p role="status" className="inline-flex items-center gap-1.5 text-xs text-[var(--dust)]">
					<BrailleSpinner decorative className="text-[var(--ink)]" />
					<span>Loading plugins…</span>
				</p>
			) : plugins.length === 0 ? (
				<p className="text-xs text-[var(--dust)]">
					{core ? "No built-in instruments available." : "No community plugins installed."}
				</p>
			) : core ? (
				<>
					{instruments.length > 0 && (
						<SettingsGroup label="Classroom instruments" testid="core-classroom-instruments">
							<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
								Built-in classroom instruments enabled by default so you and your teacher can sketch, plot, and render technical notation together.
							</p>
							{instruments.map((plugin) => (
								<PluginRow
									key={plugin.info.id}
									plugin={plugin}
									onSettings={() => onOpenSettings?.(plugin.info.id)}
								/>
							))}
						</SettingsGroup>
					)}
					{capabilities.length > 0 && (
						<SettingsGroup label="Lesson tools" testid="core-optional-capabilities">
							<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
								Tools that extend Lessons and Practice when enabled.
							</p>
							{capabilities.map((plugin) => (
								<PluginRow
									key={plugin.info.id}
									plugin={plugin}
									onSettings={() => onOpenSettings?.(plugin.info.id)}
								/>
							))}
						</SettingsGroup>
					)}
					{devMode && labs.length > 0 && (
						<SettingsDisclosure
							testid="core-plugins-labs"
							className="mt-2 bg-[var(--board)]/55"
							summary={
								<>
									<FlaskConical aria-hidden="true" className="size-3.5 text-[var(--ink)]" />
									<span>Labs</span>
									<span className="font-normal text-[var(--dust)]">Experimental rooms</span>
								</>
							}
							trailing={
								<span className="font-ui text-xs font-normal tabular-nums text-[var(--dust)]">
									{labs.length} {labs.length === 1 ? "room" : "rooms"}
								</span>
							}
							bodyClassName="pt-2"
						>
							<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
								Separate room modes outside Lessons and Practice.
							</p>
							<div className="mt-3 flex flex-col gap-2">
								{labs.map((plugin) => (
									<PluginRow
										key={plugin.info.id}
										plugin={plugin}
										onSettings={() => onOpenSettings?.(plugin.info.id)}
									/>
								))}
							</div>
						</SettingsDisclosure>
					)}
					{!devMode && enabledLabs.length > 0 && (
						<SettingsGroup label="Active experimental rooms" testid="core-plugins-labs-active">
							<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
								Enabled experimental rooms remain manageable while Developer mode is off.
							</p>
							{enabledLabs.map((plugin) => (
								<PluginRow
									key={plugin.info.id}
									plugin={plugin}
									onSettings={() => onOpenSettings?.(plugin.info.id)}
								/>
							))}
						</SettingsGroup>
					)}
				</>
			) : (
				plugins.map((plugin) => (
					<PluginRow
						key={plugin.info.id}
						plugin={plugin}
						onSettings={() => onOpenSettings?.(plugin.info.id)}
					/>
				))
			)}
		</SettingsSection>
	);
}

function PluginRow({ plugin, onSettings }: { plugin: FrontendPlugin; onSettings: () => void }) {
	const { manager, snapshot } = usePlugins();
	const { info } = plugin;
	const name = info.manifest?.name ?? info.id;
	const statusText = plugin.busy
		? "Saving…"
		: plugin.error
			? "Error"
			: plugin.phase === "loading"
				? "Loading…"
				: info.enabled
					? "Enabled"
					: "Disabled";
	const version = info.origin === "community" ? info.manifest?.version : undefined;

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--board)] px-4 py-3" data-testid={`plugin-${info.id}`}>
			<div className="flex items-center justify-between gap-4">
				<span className="min-w-0">
					<span className="block font-ui text-sm font-medium text-[var(--chalk)]">{name}</span>
					<span
						role={plugin.phase === "loading" ? "status" : undefined}
						className="mt-0.5 inline-flex flex-wrap items-center gap-2 font-ui text-xs text-[var(--dust)]"
					>
						{version && <span className="font-code text-xs text-[var(--dust)]">v{version}</span>}
						<span className="inline-flex items-center gap-1.5">
							{plugin.phase === "loading" && <BrailleSpinner decorative className="size-2.5 text-[var(--ink)]" />}
							<span>{statusText}</span>
						</span>
					</span>
				</span>
				<div className="flex shrink-0 items-center gap-2">
					{info.enabled && (
						<Hint label={`Settings for ${name}`} side="top">
							<button
								type="button"
								aria-label={`Settings for ${name}`}
								data-testid={`plugin-open-settings-${info.id}`}
								className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
								onClick={onSettings}
							>
								<Settings className="size-3.5" aria-hidden="true" />
							</button>
						</Hint>
					)}
					<Toggle
						label={`Enable ${name}`}
						checked={info.enabled}
						disabled={!manager || plugin.busy || snapshot.refreshing || (!info.manifest && !info.enabled)}
						onChange={(enabled) => void manager?.setEnabled(info.id, enabled)}
					/>
				</div>
			</div>
			{info.manifest?.description && (
				<p className="mt-1.5 font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
					{info.manifest.description}
				</p>
			)}
			{plugin.error && <p role="alert" className="mt-2 break-words text-xs text-[var(--miss)]">{plugin.error}</p>}
		</div>
	);
}
