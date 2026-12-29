"use client";

/**
 * Keyboard shortcuts — window-bubble fallback and registry dispatch.
 * Shared interaction layers own early event snapshots and dismissal:
 *
 * - Tab is DEAD: browser tab-focus navigation is abandoned by owner decision
 *   (2026-09-17). Provider capture prevents native defaults without stopping
 *   leaf handlers. Explicit field/row and thinking cycles remain scoped.
 * - Escape reaches dictation cancellation / turn abort only if no original
 *   layer or leaf editor owned it. Closing a layer never exposes this
 *   fallback to the same physical key.
 * - Global actions dispatch lh:kbd-<action> window events; surfaces that are
 *   mounted listen (the lh:chat-renamed pattern). A surface that isn't
 *   mounted simply doesn't listen — an F2 on the graph view is a no-op, not
 *   an error. Actions live in src/core/keyboard.ts (registry + persisted
 *   overrides), the ONE table the settings milestone will render as its
 *   editor.
 *
 * Listeners attach at the WINDOW level (bubble's last stop) so every
 * component-level handler — popovers' own Esc, the composer's Esc — gets the
 * event first and can claim it with stopPropagation.
 */

import { useEffect, useId, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { usePathname, useRouter } from "next/navigation";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { useOptionalNavigationHistory } from "@/components/platform/navigation-history";
import {
	actionForBinding,
	bindingForAction,
	eventBinding,
	formatBinding,
	isTypingSurface,
	kbdEventForAction,
	KEYBOARD_ACTIONS,
} from "@/src/core";
import { pluginQuestionKeySuppressed, composingQuestionKey } from "./plugin-question-keys";
import { isDictationActive } from "@/components/dictation";
import { dispatchFocusedPluginShortcut, hasLegacyInteractionForeground, isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useSettingsDialog } from "@/components/settings/settings-dialog-host.tsx";
import { usePlugins } from "./plugins";
import { dispatchPluginActionShortcut, pluginShortcutScopeLabel, usePluginShortcutRows } from "./plugin-shortcuts";

// Re-exported for the contract pin (tests/keyboard-toggle-sidebar.test.ts):
// the dispatcher composes event names through the ONE helper — a second
// spelling here is how the ⌘B bug happened.
export { kbdEventForAction };

export function KeyboardShortcuts() {
	const router = useRouter();
	const pathname = usePathname();
	const nav = useOptionalNavigationHistory();
	const [cheatOpen, setCheatOpen] = useState(false);
	const { open: openSettings } = useSettingsDialog();
	const controller = useOptionalInteractionLayers();
	const { manager } = usePlugins();

	// Router + cheat + settings state inside a ref so the keydown listener
	// (attached once) never goes stale.
	const handlersRef = useRef<{
		router: ReturnType<typeof useRouter>;
		pathname: string | null;
		nav: ReturnType<typeof useOptionalNavigationHistory>;
		setCheatOpen: (v: boolean) => void;
		openSettings: () => void;
	}>({ router, pathname, nav, setCheatOpen, openSettings });
	handlersRef.current = { router, pathname, nav, setCheatOpen, openSettings };

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (pluginQuestionKeySuppressed(e) || composingQuestionKey(e)) return;

			if (e.key === "Escape") {
				// The provider snapshots before leaf handlers. A closed/blocked
				// original owner never exposes this fallback to the same event.
				if (e.defaultPrevented || (controller ? controller.isEscapeOwned(e) : hasLegacyInteractionForeground(document))) return;
				// THE ONE-ESC LAW (owner, keyboard round 2026-10-06): one
				// Esc, one action, on the topmost active layer. Field-level
				// handlers claim at their element (focus in a field: the
				// field's action); every SURFACED layer (popovers, plan,
				// overlays, dialogs) claims at the DOCUMENT level, which
				// fires before this window listener — so reaching here means
				// NOTHING is surfaced and no field is focused. This chain is
				// the fallback, bottom-up: dictation (a live capture, not a
				// surface — it survives Esc that closes a plan or overlay),
				// then abort the turn (a server-side turn has no client
				// request to abort — the abort seam in Chat decides what's
				// honestly stoppable, layered by escAbortTarget).
				if (isDictationActive()) {
					e.preventDefault();
					window.dispatchEvent(new CustomEvent("lh:kbd-cancel-dictation"));
					return;
				}
				window.dispatchEvent(new CustomEvent("lh:kbd-abort-turn"));
				return;
			}

			// ── Registry dispatch. Leaf editors/rebinding keep their claims.
			if (e.defaultPrevented) return;
			const binding = eventBinding(e);
			let action = actionForBinding(binding);
			// Cross-platform Cmd+[ / Cmd+] Back/Forward ergonomics outside typing surfaces.
			if (!action && (binding === "mod+[" || binding === "mod+]")) {
				action = binding === "mod+[" ? "navigate-back" : "navigate-forward";
			}
			if (!action) { dispatchPluginActionShortcut(e, manager, controller); return; }

			// Navigation history chords NEVER hijack Alt+Arrow word-jumping or Cmd+[/] indent inside inputs.
			if ((action === "navigate-back" || action === "navigate-forward") && isTypingSurface(e)) return;

			// The input guard: inside a typing surface only mod/alt combos (or an
			// explicitly user-bound Shift+Tab) fire — bare keys belong to the field.
			if (isTypingSurface(e) && !(e.metaKey || e.ctrlKey || e.altKey || (e.key === "Tab" && e.shiftKey))) return;

			// Dispatch: global commands we own run here; surface commands
			// ride the window event for the mounted surface to catch.
			switch (action) {
				case "new-session": {
					e.preventDefault();
					const currentPath =
						handlersRef.current.pathname ?? (typeof window !== "undefined" ? window.location.pathname : null);
					if (currentPath === "/chat/new") break;
					if (handlersRef.current.nav) {
						handlersRef.current.nav.navigate("/chat/new");
					} else {
						notifyNavigationPending("/chat/new");
						handlersRef.current.router.push("/chat/new");
					}
					break;
				}
				case "open-settings":
					e.preventDefault();
					handlersRef.current.openSettings();
					break;
				case "toggle-sidebar":
					e.preventDefault();
					window.dispatchEvent(new CustomEvent(kbdEventForAction(action)));
					break;
				case "jump-graph": {
					e.preventDefault();
					const currentPath =
						handlersRef.current.pathname ?? (typeof window !== "undefined" ? window.location.pathname : null);
					if (currentPath === "/knowledge") break;
					if (handlersRef.current.nav) {
						handlersRef.current.nav.navigate("/knowledge");
					} else {
						notifyNavigationPending("/knowledge");
						handlersRef.current.router.push("/knowledge");
					}
					break;
				}
				case "cheat-sheet":
					handlersRef.current.setCheatOpen(true);
					break;
				case "toggle-question-thread":
					e.preventDefault();
					window.dispatchEvent(new CustomEvent(kbdEventForAction(action)));
					break;
				case "find":
				case "global-search":
				case "navigate-back":
				case "navigate-forward":
					e.preventDefault();
					window.dispatchEvent(new CustomEvent(kbdEventForAction(action)));
					break;
				default:
					if (e.key === "Tab") e.preventDefault();
					if (dispatchFocusedPluginShortcut(action, controller)) break;
					if (action === "toggle-dictation" && !isInteractionScopeEligible(document.body, controller)) break;
					window.dispatchEvent(new CustomEvent(kbdEventForAction(action)));
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [controller, manager]);

	return <CheatSheet open={cheatOpen} onClose={() => setCheatOpen(false)} />;
}

/** The ? overlay — a calm, scannable reference of classroom shortcuts grouped by context. */
function CheatSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
	const headingId = useId();
	const { snapshot } = usePlugins();
	const { rows: pluginRows } = usePluginShortcutRows();
	const drawingPadEnabled = snapshot.plugins.some(
		(p) => p.info.id === "drawing-pad" && p.info.enabled,
	);
	const navRows = [
		{ key: "global-search", label: "Search curricula, materials, Your Sky, lessons, and notes", binding: formatBinding(bindingForAction("global-search")) },
		{ key: "find", label: "Find on this page", binding: formatBinding(bindingForAction("find")) },
		{ key: "toggle-sidebar", label: "Curricula, Lessons, and Practice sidebar", binding: formatBinding(bindingForAction("toggle-sidebar")) },
		{ key: "open-settings", label: "Open Settings", binding: formatBinding(bindingForAction("open-settings")) },
		{ key: "jump-graph", label: "Open Your Sky", binding: formatBinding(bindingForAction("jump-graph")) },
		{ key: "navigate-back", label: "Go back", binding: formatBinding(bindingForAction("navigate-back")) },
		{ key: "navigate-forward", label: "Go forward", binding: formatBinding(bindingForAction("navigate-forward")) },
		{ key: "new-session", label: "Start a new lesson", binding: formatBinding(bindingForAction("new-session")) },
	].filter((r) => Boolean(r.binding));
	const lessonRows = [
		{ key: "send", label: "Send message", binding: "Enter" },
		{ key: "newline", label: "New line", binding: "Shift+Enter" },
		{ key: "choices", label: "Pick answer choice", binding: "1 – 4" },
		{ key: "arrows", label: "Move between choices", binding: "Up / Down" },
		{ key: "esc", label: "Close overlay or step back", binding: "Esc" },
		{ key: "toggle-dictation", label: "Dictate", binding: formatBinding(bindingForAction("toggle-dictation")) },
		{ key: "toggle-question-thread", label: "Ask a side question", binding: formatBinding(bindingForAction("toggle-question-thread")) },
		{ key: "open-model-picker", label: "Choose teacher model", binding: formatBinding(bindingForAction("open-model-picker")) },
		{ key: "cycle-thinking", label: "Cycle thinking depth", binding: formatBinding(bindingForAction("cycle-thinking")) },
	].filter((r) => Boolean(r.binding));
	const groups: ReadonlyArray<{
		title: string;
		rows: ReadonlyArray<{ key: string; label: string; binding: string }>;
	}> = [
		{ title: "Everywhere", rows: navRows },
		{ title: "In a lesson", rows: lessonRows },
		...(drawingPadEnabled
			? [
					{
						title: "Drawing pad",
						rows: [
							{ key: "dp-prompt", label: "Hide or show prompt", binding: "R" },
							{ key: "dp-grid", label: "Toggle dot grid", binding: "G" },
							{ key: "dp-reset", label: "Reset canvas view", binding: "0" },
						],
					},
				]
			: []),
	].filter((g) => g.rows.length > 0);
	const pluginIds = [...new Set(pluginRows.filter((r) => r.binding).map((r) => r.pluginId))];
	return (
		<HostDialog open={open} onClose={() => { onClose(); return "closed"; }} aria-labelledby={headingId}
			backdropProps={{ "data-testid": "cheat-sheet" }}
			frame={<div
				className="settings-dialog-pop max-h-[80vh] w-full max-w-[30rem] overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] p-5 text-[var(--chalk)] shadow-2xl"
				onClick={(e) => e.stopPropagation()}
			/>}
		>
			<div className="mb-4 flex items-center justify-between gap-3">
				<span id={headingId} role="heading" aria-level={2} className="lh-chrome-title text-lg text-[var(--chalk)]">Keyboard shortcuts</span>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close keyboard shortcuts"
					className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[color-mix(in_oklab,var(--chalk)_8%,transparent)] hover:text-[var(--chalk)]"
				>
					<XIcon className="size-4" aria-hidden="true" />
				</button>
			</div>
			<div className="space-y-4">
				{groups.map((group) => (
					<div key={group.title}>
						<div className="mb-1.5 font-ui text-xs font-medium text-[var(--dust)]">{group.title}</div>
						<div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--board)]">
							{group.rows.map((row) => (
								<div key={row.key} className="flex items-center justify-between gap-4 px-3.5 py-2 text-sm">
									<span className="font-ui text-[var(--chalk-soft)]">{row.label}</span>
									<kbd className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-code text-xs tabular-nums text-[var(--chalk)]">
										{row.binding}
									</kbd>
								</div>
							))}
						</div>
					</div>
				))}
			</div>
			{pluginIds.map((pluginId) => {
				const rows = pluginRows.filter((row) => row.pluginId === pluginId && row.binding);
				return (
					<div key={pluginId} className="mt-4" data-testid={`kbd-cheat-plugin-${pluginId}`}>
						<div className="mb-1.5 font-ui text-xs font-medium text-[var(--dust)]">{rows[0]!.pluginName}</div>
						<div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--board)]">
							{rows.map((row) => (
								<div key={row.id} className="flex items-center justify-between gap-4 px-3.5 py-2 text-sm">
									<span className="font-ui text-[var(--chalk-soft)]">{row.name}</span>
									<kbd className="rounded-md border border-[var(--line)] bg-[var(--board-raised)] px-2 py-0.5 font-code text-xs tabular-nums text-[var(--chalk)]">
										{formatBinding(row.binding!)}
									</kbd>
								</div>
							))}
						</div>
					</div>
				);
			})}
			<p className="mt-4 font-ui text-xs text-[var(--dust)]">
				Enter sends, Shift+Enter adds a new line, and Esc tucks questions or closes overlays.
			</p>
		</HostDialog>
	);
}
