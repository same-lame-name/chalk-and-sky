"use client";
/**
 * Keyboard shortcuts (`ST3`) — minimal WCAG-safe Essentials reference with
 * Dev-Mode-gated power-user rebinds and hard-blocked core accessibility keys.
 */

import { useEffect, useRef, useState } from "react";
import { SettingsCrossLink, SettingsCrossLinks, SettingsDisclosure } from "./controls.tsx";
import { useDeveloperMode } from "./general-preferences.tsx";
import { useSettingsDialog } from "./settings-dialog-host.tsx";
import { useOptionalInteractionLayers } from "../interaction-layers";
import { isInteractionScopeEligible } from "../plugin-input-focus";
import {
	KEYBOARD_ACTIONS,
	eventBinding,
	formatBinding,
	isPluginShortcutBinding,
	isReservedCoreShortcutBinding,
	loadOverrides,
	resolvePluginShortcuts,
	saveOverrides,
	type KeyAction,
	type KeymapAction,
	type KeymapOverrides,
	type KeyScope,
} from "@/src/core";
import { coreShortcutBindings, pluginShortcutScopeLabel, useKeymapRevision, usePluginShortcutRows } from "../plugin-shortcuts";

const SCOPES: { scope: KeyScope; label: string }[] = [
	{ scope: "global", label: "Everywhere" },
	{ scope: "chat", label: "In a lesson" },
	{ scope: "graph", label: "Your Sky" },
];

const ESSENTIAL_SHORTCUTS: ReadonlyArray<{ id: KeyAction; label: string }> = [
	{ id: "global-search", label: "Search curricula, materials, Your Sky, lessons, and notes" },
	{ id: "find", label: "Find on this page" },
	{ id: "toggle-sidebar", label: "Curricula, Lessons, and Practice sidebar" },
	{ id: "navigate-back", label: "Go back" },
	{ id: "navigate-forward", label: "Go forward" },
	{ id: "open-settings", label: "Open Settings" },
	{ id: "cheat-sheet", label: "Shortcut reference" },
];

const FRIENDLY_ACTION_LABELS: Partial<Record<KeyAction, string>> = {
	"toggle-dictation": "Dictate",
	"open-settings": "Open Settings",
	"open-model-picker": "Choose teacher model",
	"cycle-thinking": "Cycle thinking depth",
	"toggle-sidebar": "Curricula, Lessons, and Practice sidebar",
	"global-search": "Search curricula, materials, Your Sky, lessons, and notes",
	"sessions-search": "Search lessons",
	"jump-graph": "Open Your Sky",
	"new-session": "Start a new lesson",
	find: "Find on this page",
	"cheat-sheet": "Shortcut reference",
	"toggle-companion": "Toggle side panel",
	"rename-session": "Rename lesson",
	"toggle-user-thinking": "Expand or fold your notes",
	"toggle-question-thread": "Ask a side question on an open prompt",
	"navigate-back": "Go back",
	"navigate-forward": "Go forward",
};

const KBD_CLASS =
	"inline-flex min-w-7 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-code text-xs tabular-nums text-[var(--chalk)]";

/** The overrides map after ONE change (pure — exported for tests):
 *  binding null = reset the action to its default (key removed). */
export function nextOverrides(
	current: KeymapOverrides,
	id: KeymapAction,
	binding: string | null,
): KeymapOverrides {
	const next = { ...current };
	if (binding === null) delete next[id];
	else next[id] = binding;
	return next;
}

export function KeyboardSection({
	developerMode,
	onOpenGeneral,
}: {
	developerMode?: boolean;
	onOpenGeneral?: () => void;
} = {}) {
	const contextDevMode = useDeveloperMode();
	const settingsDialog = useSettingsDialog();
	const devMode = developerMode ?? contextDevMode;
	const controller = useOptionalInteractionLayers();
	const rootRef = useRef<HTMLDivElement>(null);
	const [overrides, setOverrides] = useState<KeymapOverrides>({});
	const [rebinding, setRebinding] = useState<KeymapAction | null>(null);
	const [rebindError, setRebindError] = useState<string | null>(null);
	const [nonce, setNonce] = useState(0);
	const revision = useKeymapRevision();
	const { candidates, rows: pluginRows } = usePluginShortcutRows();
	const beginRebind = (id: KeymapAction) => {
		setRebindError(null);
		setRebinding(id);
	};

	useEffect(() => {
		setOverrides(loadOverrides());
	}, [nonce, revision]);

	useEffect(() => {
		if (!rebinding) return;
		const onKey = (e: KeyboardEvent) => {
			if (!isInteractionScopeEligible(rootRef.current, controller)) return;
			if (rebinding.startsWith("plugin:") && (e.repeat || e.isComposing || e.keyCode === 229)) return;
			if (e.key === "Escape") controller?.claimEscape(e);
			e.preventDefault();
			e.stopPropagation();
			if (e.key === "Escape") {
				setRebinding(null);
				setRebindError(null);
				return;
			}
			if (e.key === "Control" || e.key === "Meta" || e.key === "Alt" || e.key === "Shift") return;
			const binding = eventBinding(e);
			if (!binding) return;
			if (!rebinding.startsWith("plugin:") && isReservedCoreShortcutBinding(binding)) {
				setRebindError("Tab, Enter, Space, and Escape are reserved for keyboard navigation.");
				return;
			}
			const next = nextOverrides(loadOverrides(), rebinding, binding);
			if (rebinding.startsWith("plugin:")) {
				if (!isPluginShortcutBinding(binding)) {
					setRebindError("Use a Mod/Alt chord or function key. Escape, Tab, and Enter are reserved.");
					return;
				}
				const row = resolvePluginShortcuts(candidates, next, coreShortcutBindings(next)).find(
					(r) => r.id === rebinding,
				);
				if (!row || row.status !== "active") {
					setRebindError(row?.reason ?? "This plugin action is no longer available.");
					return;
				}
			}
			setRebindError(null);
			saveOverrides(next);
			setRebinding(null);
			setNonce((n) => n + 1);
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [rebinding, controller, candidates]);

	function resetOne(id: KeyAction) {
		saveOverrides(nextOverrides(loadOverrides(), id, null));
		setNonce((n) => n + 1);
	}

	function resetAll() {
		saveOverrides({});
		setNonce((n) => n + 1);
	}

	const overridden = (id: KeyAction) => overrides[id] !== undefined;
	const hasOverrides = Object.keys(overrides).length > 0;
	const actionById = new Map(KEYBOARD_ACTIONS.map((a) => [a.id, a]));
	const pluginIds = [...new Set(pluginRows.map((row) => row.pluginId))];

	return (
		<div ref={rootRef} className="flex flex-col gap-4">
			<p className="font-ui text-[length:var(--lh-ui-meta)] leading-relaxed text-[var(--dust)]">
				Everything works with a pointer, and only a handful of universal keys are active by default so browser and editor shortcuts stay untouched.{" "}
				<span className="text-[var(--chalk-soft)]">Enter</span> sends,{" "}
				<span className="text-[var(--chalk-soft)]">Shift+Enter</span> adds a new line,{" "}
				<span className="text-[var(--chalk-soft)]">Esc</span> closes overlays, and{" "}
				<span className="text-[var(--chalk-soft)]">Tab</span> moves focus naturally.
			</p>

			<div
				data-testid="kbd-essentials"
				className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--board)]"
			>
				{ESSENTIAL_SHORTCUTS.map(({ id, label }) => {
					const def = actionById.get(id);
					if (!def) return null;
					const effective = overrides[def.id] ?? def.binding;
					return (
						<div key={id} className="flex items-center justify-between gap-4 px-4 py-2.5">
							<span className="font-ui text-sm text-[var(--chalk)]">{label}</span>
							<kbd className={effective ? KBD_CLASS : `${KBD_CLASS} text-[var(--dust-faint)]`}>
								{effective ? formatBinding(effective) : "Off"}
							</kbd>
						</div>
					);
				})}
			</div>

			{pluginIds.length > 0 && (
				<div className="space-y-2">
					{pluginIds.map((pluginId) => {
						const rows = pluginRows.filter((row) => row.pluginId === pluginId && row.binding);
						if (rows.length === 0) return null;
						return (
							<div key={pluginId} className="space-y-1.5">
								<p className="font-ui text-sm font-semibold text-[var(--chalk)]">{rows[0]!.pluginName}</p>
								<div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--board)]">
									{rows.map((row) => (
										<div key={row.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
											<span className="font-ui text-sm text-[var(--chalk)]">{row.name}</span>
											<kbd className={KBD_CLASS}>{formatBinding(row.binding!)}</kbd>
										</div>
									))}
								</div>
							</div>
						);
					})}
				</div>
			)}

			<SettingsDisclosure
				testid="kbd-customize-drawer"
				summary={<span>Customize shortcuts</span>}
				trailing={hasOverrides ? <span className="font-ui text-xs text-[var(--ink)]">Customized</span> : undefined}
				bodyClassName="mt-3 flex flex-col gap-4 border-t border-[var(--line)] pt-3.5"
			>
				{rebindError && rebinding && (
					<p role="alert" data-testid="kbd-rebind-error" className="text-xs text-[var(--miss)]">
						{rebindError}
					</p>
				)}
				{SCOPES.map(({ scope, label }) => {
					const actions = KEYBOARD_ACTIONS.filter(
						(a) =>
							a.scope === scope &&
							!a.displayOnly &&
							(devMode || a.binding !== "" || Boolean(overrides[a.id])),
					);
					if (!actions.length) return null;
					return (
						<div key={scope} data-testid={`kbd-scope-${scope}`} className="space-y-1.5">
							<p className="font-ui text-sm font-semibold text-[var(--chalk)]">{label}</p>
							<div className="divide-y divide-[var(--line)]/60">
								{actions.map((def) => {
									const effective = overrides[def.id] ?? def.binding;
									const isArmed = rebinding === def.id;
									return (
										<div
											key={def.id}
											data-testid={`kbd-row-${def.id}`}
											className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
										>
											<span className="min-w-0 font-ui text-sm text-[var(--chalk-soft)]">
												{FRIENDLY_ACTION_LABELS[def.id] ?? def.label}
											</span>
											<span className="flex shrink-0 items-center gap-2">
												<kbd
													className={
														isArmed
															? `${KBD_CLASS} border-[var(--ink)] text-[var(--ink)]`
															: effective
																? KBD_CLASS
																: `${KBD_CLASS} text-[var(--dust-faint)]`
													}
												>
													{isArmed ? "Press keys…" : effective ? formatBinding(effective) : "Off"}
												</kbd>
												{isArmed ? (
													<button
														type="button"
														onClick={() => { setRebinding(null); setRebindError(null); }}
														className="cursor-pointer font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)]"
													>
														Cancel
													</button>
												) : (
													<>
														<button
															type="button"
															onClick={() => beginRebind(def.id)}
															data-testid={`kbd-rebind-${def.id}`}
															className="cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 hover:text-[var(--chalk)] hover:underline"
														>
															{effective ? "Rebind" : "Bind"}
														</button>
														{effective && (
															<button
																type="button"
																onClick={() => {
																	saveOverrides(nextOverrides(loadOverrides(), def.id, ""));
																	setNonce((n) => n + 1);
																}}
																data-testid={`kbd-clear-${def.id}`}
																className="cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 hover:text-[var(--chalk)] hover:underline"
															>
																Clear
															</button>
														)}
														{overridden(def.id) && (
															<button
																type="button"
																onClick={() => resetOne(def.id)}
																data-testid={`kbd-reset-${def.id}`}
																className="cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 hover:text-[var(--chalk)] hover:underline"
															>
																Reset
															</button>
														)}
													</>
												)}
											</span>
										</div>
									);
								})}
							</div>
						</div>
					);
				})}

				{pluginIds.map((pluginId) => (
					<div key={pluginId} data-testid={`kbd-plugin-${pluginId}`} className="space-y-1.5">
						<p className="font-ui text-sm font-semibold text-[var(--chalk)]">
							{pluginRows.find((row) => row.pluginId === pluginId)!.pluginName}
						</p>
						<div className="divide-y divide-[var(--line)]/60">
							{pluginRows
								.filter((row) => row.pluginId === pluginId)
								.map((row) => {
									const isArmed = rebinding === row.id;
									return (
										<div key={row.id} data-testid={`kbd-row-${row.id}`} className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
											<span className="min-w-0">
												<span className="block font-ui text-sm text-[var(--chalk-soft)]">{row.name}</span>
												<span className="block font-ui text-xs text-[var(--dust)]">
													{pluginShortcutScopeLabel(row)}{row.reason ? ` — Inactive: ${row.reason}` : ""}
												</span>
											</span>
											<span className="flex shrink-0 items-center gap-2">
												<kbd className={isArmed ? `${KBD_CLASS} border-[var(--ink)] text-[var(--ink)]` : KBD_CLASS}>
													{isArmed ? "Press keys…" : row.binding ? formatBinding(row.binding) : "Unbound"}
												</kbd>
												{isArmed ? (
													<button type="button" onClick={() => { setRebinding(null); setRebindError(null); }} className="cursor-pointer font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)]">Cancel</button>
												) : (
													<>
														<button type="button" data-testid={`kbd-rebind-${row.id}`} onClick={() => beginRebind(row.id)} className="cursor-pointer font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)] hover:underline">Rebind</button>
														{row.binding && <button type="button" data-testid={`kbd-clear-${row.id}`} onClick={() => { saveOverrides(nextOverrides(loadOverrides(), row.id, "")); setNonce((n) => n + 1); }} className="cursor-pointer font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)] hover:underline">Clear</button>}
														{overrides[row.id] !== undefined && <button type="button" data-testid={`kbd-reset-${row.id}`} onClick={() => { saveOverrides(nextOverrides(loadOverrides(), row.id, null)); setNonce((n) => n + 1); }} className="cursor-pointer font-ui text-xs text-[var(--dust)] hover:text-[var(--chalk)] hover:underline">Reset</button>}
													</>
												)}
											</span>
										</div>
									);
								})}
						</div>
					</div>
				))}

				{!devMode && (
					<SettingsCrossLinks testid="kbd-dev-mode-note" className="pt-3">
						<SettingsCrossLink
							onClick={() => {
								if (onOpenGeneral) onOpenGeneral();
								else settingsDialog.open("general");
							}}
						>
							Turn on Developer mode in General to rebind additional optional shortcuts
						</SettingsCrossLink>
					</SettingsCrossLinks>
				)}

				<div className="flex items-center justify-between border-t border-[var(--line)]/60 pt-2.5">
					<span className="font-ui text-xs text-[var(--dust)]">Saved on this device.</span>
					<button
						type="button"
						onClick={resetAll}
						data-testid="kbd-reset-all"
						className="cursor-pointer font-ui text-xs text-[var(--dust)] underline-offset-2 hover:text-[var(--chalk)] hover:underline"
					>
						Reset all to defaults
					</button>
				</div>
			</SettingsDisclosure>
		</div>
	);
}
