import type { PluginFrontendContext } from "learnharness-plugin-api";
import { captureBackground } from "./capture.ts";
import { mountReference } from "./reference.ts";
import type { Draft } from "./state.ts";

export type StudentPresetTone = "cobalt" | "plum" | "ochre" | "teal";
export type InkTone = "ink" | StudentPresetTone | "chalk";
export type InkPaletteMap = Record<InkTone, string>;

export const STUDENT_INK_PRESETS: Record<StudentPresetTone, { name: string; light: string; dark: string }> = {
  cobalt: { name: "Cobalt ink", light: "#5b6cf0", dark: "#8fa4ff" },
  plum: { name: "Deep plum", light: "#7c5ce6", dark: "#b39dff" },
  ochre: { name: "Warm ochre", light: "#c27d2e", dark: "#e3a857" },
  teal: { name: "Slate teal", light: "#2d8a8a", dark: "#56b8b8" },
};

export const SWATCH_LABELS: Record<InkTone, string> = {
  ink: "Student ink",
  cobalt: "Cobalt ink",
  plum: "Deep plum",
  ochre: "Warm ochre",
  teal: "Slate teal",
  chalk: "Chalk ink",
};

const PRESET_ORDER: readonly StudentPresetTone[] = ["cobalt", "plum", "ochre", "teal"];

// Read the selected app palette, not the operating system's color preference.
const colors = [
  "--background", "--foreground", "--board", "--board-raised", "--chalk", "--dust",
  "--line", "--ink", "--ink-wash", "--caution", "--miss", "--tick",
  "--muted-foreground", "--border", "--lh-ink-strong", "--lh-ink-italic",
  "--lh-ink-code", "--lh-accent", "--card", "--lh-error", "--lh-success", "--lh-warning",
];

function cssVar(name: string): string {
  const root = typeof document === "undefined" ? undefined : document.documentElement;
  if (!root || typeof getComputedStyle !== "function") return "";
  return getComputedStyle(root).getPropertyValue(name).trim();
}

export function appPalette(): { key: string; mode: "dark" | "light" } {
  const root = typeof document === "undefined" ? undefined : document.documentElement;
  const mode = root?.classList?.contains("light") ? "light" : "dark";
  const style = root && typeof getComputedStyle === "function" ? getComputedStyle(root) : undefined;
  return { mode, key: JSON.stringify([mode, ...colors.map(name => style?.getPropertyValue(name).trim() ?? "")]) };
}

export function resolveConfiguredInk(configured: string, mode: "dark" | "light"): string {
  if (configured !== "auto") return configured;
  return cssVar("--ink") || cssVar("--lh-accent") || (mode === "light" ? STUDENT_INK_PRESETS.cobalt.light : STUDENT_INK_PRESETS.cobalt.dark);
}

export function resolveToneColor(tone: InkTone, primaryInk: string, mode: "dark" | "light" = appPalette().mode): string {
  if (tone === "ink") return primaryInk;
  if (tone === "chalk") return cssVar("--chalk") || cssVar("--foreground") || (mode === "light" ? "#1c1917" : "#f5f2eb");
  return STUDENT_INK_PRESETS[tone][mode];
}

export function resolvePaletteSwatches(primaryInk: string, mode: "dark" | "light" = appPalette().mode): InkPaletteMap {
  return {
    ink: primaryInk,
    cobalt: STUDENT_INK_PRESETS.cobalt[mode],
    plum: STUDENT_INK_PRESETS.plum[mode],
    ochre: STUDENT_INK_PRESETS.ochre[mode],
    teal: STUDENT_INK_PRESETS.teal[mode],
    chalk: resolveToneColor("chalk", primaryInk, mode),
  };
}

/** Always returns 5 distinct swatches: active `--ink` first, the 3 other Student Ink presets, then neutral `--chalk`. */
export function orderedSwatchTones(primaryInk: string): readonly InkTone[] {
  const normalized = primaryInk.trim().toLowerCase();
  const others = PRESET_ORDER.filter((preset) => {
    const p = STUDENT_INK_PRESETS[preset];
    return p.light !== normalized && p.dark !== normalized;
  }).slice(0, 3);
  return ["ink", ...others, "chalk"];
}

export function boardBackgroundColor(mode: "dark" | "light" = appPalette().mode): string {
  return cssVar("--board") || cssVar("--background") || (mode === "light" ? "#f8f6f1" : "#141414");
}

export function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement?.getAttribute("data-lh-reduced-motion") === "true") {
    return true;
  }
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Export-time fallback capture for the question reference in the current palette. */
export async function recolorReference(draft: Draft, ctx: PluginFrontendContext, signal: AbortSignal): Promise<Pick<Draft, "background" | "backgroundColor">> {
  const root = document.createElement("div");
  root.className = "drawing-pad-root";
  root.style.cssText = "position:fixed;inset:auto;left:-100000px;top:0;pointer-events:none";
  root.setAttribute("aria-hidden", "true");
  root.setAttribute("data-session-surface", "");
  document.body.append(root);
  let mounted: ReturnType<typeof mountReference> | undefined;
  try {
    const backgroundColor = getComputedStyle(root).backgroundColor || boardBackgroundColor();
    if (!draft.reference) return { background: "", backgroundColor };
    const reference = document.createElement("div");
    reference.className = "drawing-pad-reference drawing-pad-reference-export";
    reference.style.width = `${Math.max(1, Math.round(draft.width))}px`;
    root.append(reference);
    mounted = mountReference(reference, ctx, draft.reference, signal);
    const width = Math.max(1, Math.round(draft.width));
    const height = Math.max(1, Math.round(draft.height));
    const captured = await captureBackground(reference, mounted.slots, width, height, backgroundColor, signal,
      { width, height, pixelRatio: draft.pixelRatio });
    return { background: captured.background, backgroundColor: captured.backgroundColor };
  } finally {
    mounted?.dispose();
    root.remove();
  }
}
