/**
 * Keyboard shortcuts (shortcut wave, 2026-09-17) — the single source of truth
 * for every app action that has a binding. This module is PURE (no React, no
 * window access at module scope beyond the guarded helpers) so it can render
 * a cheat sheet, match events, and — at the settings milestone — drive a
 * user-editable key map without touching any component.
 *
 * Design:
 * - Minimal high-impact defaults: only universal, zero-conflict chords stay
 *   active out of the box (`Mod+F`, `Mod+B`, `Mod+,`, `?`). Everything else
 *   defaults to unbound (`""`) and is opt-in via Settings → Keyboard.
 * - Native Tab / Shift+Tab focus traversal works across the entire app.
 * - Esc is a layered dismiss: topmost popover (each popover stopPropagation's
 *   its own Esc) → dictation stop → quiet abort prompt if needed.
 * - The key map persists overrides in localStorage (`lh:keymap`, overrides
 *   only) merged over DEFAULT_BINDINGS.
 *
 * Binding strings are normalized, cross-platform:
 *   "mod+d"    — mod = ⌘ on macOS, Ctrl elsewhere (both are accepted live)
 *   "shift+tab", "alt+arrowdown", "mod+shift+f", "?", "f2", "escape"
 * Order is fixed: mod, alt, shift, then the key.
 */

export type KeyAction =
	| "toggle-dictation"
	| "open-model-picker"
	| "cycle-thinking"
	| "toggle-sidebar"
	| "toggle-companion"
	| "sessions-search"
	| "global-search"
	| "jump-graph"
	| "new-session"
	| "rename-session"
	| "cheat-sheet"
	| "find"
	| "question-focus"
	| "question-next-row"
	| "question-prev-row"
	| "question-pick-row"
	| "question-submit"
	| "open-settings"
	| "toggle-user-thinking"
	| "toggle-question-thread"
	| "navigate-back"
	| "navigate-forward";

/** Where the cheat sheet groups an action (display only — dispatch is
 *  global; a seam that isn't mounted simply no-ops). */
export type KeyScope = "global" | "chat" | "graph";

export interface KeyActionDef {
	id: KeyAction;
	/** Cheat-sheet label. */
	label: string;
	scope: KeyScope;
	binding: string;
	/** Display-only (cheat sheet) — contextual keys a SURFACE owns (the
	 *  question dock's row machine); never dispatched from the registry,
	 *  so they can't leak to pages where the surface isn't mounted. */
	displayOnly?: boolean;
}

export const KEYBOARD_ACTIONS: readonly KeyActionDef[] = [
	// Minimal high-impact defaults (zero browser / vim conflict):
	{ id: "open-settings", label: "Open settings", scope: "global", binding: "mod+," },
	{ id: "toggle-sidebar", label: "Toggle sessions sidebar", scope: "global", binding: "mod+b" },
	{ id: "global-search", label: "Global search", scope: "global", binding: "mod+k" },
	// Mod+F is surface-scoped: graph node search and session text Find share
	// one action/binding. Only the currently mounted surface listens.
	{ id: "find", label: "Find", scope: "global", binding: "mod+f" },
	{ id: "navigate-back", label: "Go back", scope: "global", binding: "alt+arrowleft" },
	{ id: "navigate-forward", label: "Go forward", scope: "global", binding: "alt+arrowright" },
	{ id: "cheat-sheet", label: "Shortcut cheat sheet", scope: "global", binding: "?" },
	// Opt-in actions (unbound by default; rebindable in Settings → Keyboard → Customize):
	{ id: "toggle-dictation", label: "Toggle dictation", scope: "global", binding: "" },
	{ id: "open-model-picker", label: "Model selector", scope: "global", binding: "" },
	{ id: "cycle-thinking", label: "Cycle thinking level", scope: "global", binding: "" },
	{ id: "toggle-companion", label: "Toggle side panel", scope: "chat", binding: "" },
	{ id: "sessions-search", label: "Search sessions", scope: "global", binding: "" },
	{ id: "jump-graph", label: "Graph view", scope: "global", binding: "" },
	{ id: "new-session", label: "New session", scope: "global", binding: "" },
	{ id: "rename-session", label: "Rename session", scope: "chat", binding: "" },
	{ id: "toggle-user-thinking", label: "Toggle all your thinking", scope: "chat", binding: "" },
	{ id: "toggle-question-thread", label: "Question · ask for a nudge (side thread)", scope: "chat", binding: "" },
	// Contextual keys owned locally by the QuestionDock while open (displayOnly):
	{ id: "question-focus", label: "Question · focus thinking ↔ rows", scope: "chat", binding: "tab", displayOnly: true },
	{ id: "question-next-row", label: "Question · next row", scope: "chat", binding: "arrowdown", displayOnly: true },
	{ id: "question-prev-row", label: "Question · previous row", scope: "chat", binding: "arrowup", displayOnly: true },
	{ id: "question-pick-row", label: "Question · pick row", scope: "chat", binding: "space", displayOnly: true },
	{ id: "question-submit", label: "Question · submit", scope: "chat", binding: "enter", displayOnly: true },
];

export type KeymapAction = KeyAction | `plugin:${string}:${string}`;
export type KeymapOverrides = Partial<Record<KeymapAction, string>>;
export const KEYMAP_CHANGED_EVENT = "lh:keymap-changed";
const STORAGE_KEY = "lh:keymap";

let cachedOverridesRaw: string | null | undefined;
let cachedOverridesParsed: KeymapOverrides = {};

/** localStorage overrides ({actionId: binding}) — memoized by raw storage string
 *  so repeated keypress/render reads avoid redundant JSON.parse while staying
 *  immediately coherent with external storage updates and tests. */
export function loadOverrides(): KeymapOverrides {
	if (typeof window === "undefined") return {};
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (raw === cachedOverridesRaw) return cachedOverridesParsed;
		cachedOverridesRaw = raw;
		if (!raw) {
			cachedOverridesParsed = {};
			return cachedOverridesParsed;
		}
		const parsed = JSON.parse(raw) as KeymapOverrides;
		cachedOverridesParsed = parsed && typeof parsed === "object" ? parsed : {};
		return cachedOverridesParsed;
	} catch {
		/* corrupt store = defaults */
	}
	return {};
}

/** Write the full overrides map ({actionId: binding}) — the settings
 *  editor's rebind/reset persistence. Guarded: SSR no-ops. An empty
 *  map clears the store entirely (all-defaults). */
export function saveOverrides(overrides: KeymapOverrides): void {
	if (typeof window === "undefined") return;
	try {
		if (Object.keys(overrides).length) {
			const raw = JSON.stringify(overrides);
			window.localStorage.setItem(STORAGE_KEY, raw);
			cachedOverridesRaw = raw;
			cachedOverridesParsed = overrides;
		} else {
			window.localStorage.removeItem(STORAGE_KEY);
			cachedOverridesRaw = null;
			cachedOverridesParsed = {};
		}
	} catch {
		/* storage unavailable = overrides don't persist, defaults keep working */
	}
	window.dispatchEvent?.(new window.Event(KEYMAP_CHANGED_EVENT));
}

const RESERVED_CORE_BINDINGS = new Set([
	"tab",
	"shift+tab",
	"enter",
	"shift+enter",
	"escape",
	"space",
	" ",
]);

/** Core keyboard navigation & activation keys that may never be hijacked by a custom shortcut. */
export function isReservedCoreShortcutBinding(binding: string): boolean {
	if (binding === " ") return true;
	return RESERVED_CORE_BINDINGS.has(binding.trim().toLowerCase());
}

/** The live key map: defaults with user overrides applied. */
export function effectiveKeymap(): Map<string, KeyAction> {
	const overrides = loadOverrides();
	const map = new Map<string, KeyAction>();
	for (const def of KEYBOARD_ACTIONS) {
		if (def.displayOnly) continue; // surface-owned, never dispatched
		const rawOverride = overrides[def.id];
		const binding =
			typeof rawOverride === "string" && !isReservedCoreShortcutBinding(rawOverride)
				? rawOverride
				: def.binding;
		if (typeof binding === "string" && binding && !isReservedCoreShortcutBinding(binding)) {
			map.set(binding, def.id);
		}
	}
	return map;
}

/** Which action a normalized binding fires, if any (override-aware). */
export function actionForBinding(binding: string): KeyAction | undefined {
	return effectiveKeymap().get(binding);
}

/** The effective (override-aware) binding for one action — display use. */
export function bindingForAction(id: KeyAction): string {
	const overrides = loadOverrides();
	const def = KEYBOARD_ACTIONS.find((a) => a.id === id);
	if (!def) return "";
	return overrides[id] ?? def.binding;
}

/**
 * Normalize a KeyboardEvent to a canonical binding string. Rules:
 * - mod matches BOTH meta (⌘) and ctrl — Ctrl+K works on a Mac keyboard too.
 * - a printable key ("?") bakes its shift in: "shift+/?" collapses to "?".
 * - with mod or alt held, a single non-ASCII character falls back to its
 *   physical A–Z/comma position (Russian Ctrl+"л" → mod+k). ASCII characters
 *   keep following `key`, including AZERTY/Dvorak mappings.
 */
export function eventBinding(e: KeyboardEvent): string {
	const mod = e.metaKey || e.ctrlKey;
	// A bare printable key bakes its shift into the character ("?" not
	// "shift+/"), so it returns alone. With a real modifier riding along,
	// shift is explicit (⌘⇧F = "mod+shift+f"); non-printable keys (Tab,
	// arrows) always keep their shift (Shift+Tab = "shift+tab").
	if (e.key.length === 1 && !mod && !e.altKey) return e.key.toLowerCase();
	const mods: string[] = [];
	if (mod) mods.push("mod");
	if (e.altKey) mods.push("alt");
	if (e.shiftKey) mods.push("shift");
	return [...mods, modifiedKey(e)].join("+");
}

/** The key part of a modified binding. A non-ASCII `key` (the layout's own
 *  letter) falls back to `code` — KeyK → "k", Comma → "," — the only keys the
 *  registry binds by character. */
function modifiedKey(e: KeyboardEvent): string {
	const key = e.key.toLowerCase();
	// Inspect the reported character: lowercasing can expand it (İ → i̇).
	if (e.key.length !== 1 || e.key <= "\x7f" || !(e.metaKey || e.ctrlKey || e.altKey)) return key;
	if (e.code === "Comma") return ",";
	if (e.code === "BracketLeft") return "[";
	if (e.code === "BracketRight") return "]";
	const letter = /^Key([A-Z])$/.exec(e.code);
	return letter?.[1] ? letter[1].toLowerCase() : key;
}

/** The window event name a registry action dispatches/answers on —
 *  the ONE spelling shared by the dispatcher (keyboard-shortcuts) and
 *  every surface listener. Born from the ⌘B bug (owner interlude
 *  2026-09-25): the sidebar listened on the pre-convention name
 *  "lh:toggle-sidebar" while the dispatcher sent "lh:kbd-toggle-sidebar",
 *  so ⌘B silently did nothing. With both sides composing through this
 *  helper the mismatch is structurally impossible.
 */
export function kbdEventForAction(action: KeyAction): string {
	return `lh:kbd-${action}`;
}

/** True when the event lands in a typing surface (input, textarea, or a
 *  contentEditable). In one, only mod/alt combos (and Tab, which types
 *  nothing) may fire — bare keys belong to the field (typing, caret). */
export function isTypingSurface(e: KeyboardEvent): boolean {
	const target = e.target as HTMLElement | null;
	if (!target) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	return target.isContentEditable;
}

/** macOS styling for binding display ("⌘D", "⇧⇥", "⌥↑"). */
export const IS_MAC =
	typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

const MOD_GLYPH = IS_MAC ? "⌘" : "Ctrl+";
const ALT_GLYPH = IS_MAC ? "⌥" : "Alt+";
const SHIFT_GLYPH = IS_MAC ? "⇧" : "Shift+";

const KEY_GLYPH: Record<string, string> = {
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
	enter: "↵",
	tab: "⇥",
	escape: "Esc",
	space: "Space",
	" ": "Space",
};

/** Format a binding for display: "mod+shift+f" → "⌘⇧F", "mod++" → "⌘+". Empty string returns "". */
export function formatBinding(binding: string): string {
	if (!binding || !binding.trim()) return "";
	let rest = binding;
	const glyphs: string[] = [];
	for (;;) {
		if (rest.startsWith("mod+")) {
			glyphs.push(MOD_GLYPH);
			rest = rest.slice(4);
		} else if (rest.startsWith("alt+")) {
			glyphs.push(ALT_GLYPH);
			rest = rest.slice(4);
		} else if (rest.startsWith("shift+")) {
			glyphs.push(SHIFT_GLYPH);
			rest = rest.slice(6);
		} else {
			break;
		}
	}
	if (!rest) return glyphs.join("");
	const keyGlyph = KEY_GLYPH[rest] ?? rest.toUpperCase();
	return glyphs.join("") + keyGlyph;
}
