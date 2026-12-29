"use client";

import { BrailleSpinner } from "@/components/braille-spinner";
import type { FrontendPlugin } from "@/components/plugin-manager";
import { PluginMountPoint } from "@/components/plugins";
import { PluginSettingsRows } from "@/components/plugin-ui-host";
import { SettingsSection } from "./controls";

/** Plugin persistence belongs to the registration; the host only presents it. */
export function PluginSettingsPage({ plugin, hideTitle = false }: { plugin: FrontendPlugin; hideTitle?: boolean }) {
	const { info, settings } = plugin;
	const name = info.manifest?.name ?? info.id;
	return (
		<SettingsSection title={name} hideTitle={hideTitle} testid={`section-plugin-${info.id}`}>
			{plugin.error && <p role="alert" className="break-words text-xs text-[var(--miss)]">{plugin.error}</p>}
			{plugin.phase === "loading" ? (
				<p role="status" className="inline-flex items-center gap-1.5 text-xs text-[var(--dust)]">
					<BrailleSpinner decorative className="text-[var(--ink)]" />
					<span>Loading plugin settings…</span>
				</p>
			) : plugin.phase === "error" ? (
				!plugin.error && <p role="alert" className="text-xs text-[var(--miss)]">Plugin settings could not be loaded.</p>
			) : !settings ? (
				<p className="text-xs text-[var(--dust)]">No settings available.</p>
			) : typeof settings === "function" ? (
				<PluginMountPoint pluginId={info.id} mount={settings} label={`${name} settings`} />
			) : (
				<PluginSettingsRows schema={settings} />
			)}
		</SettingsSection>
	);
}
