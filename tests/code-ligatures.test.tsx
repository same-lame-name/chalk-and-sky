import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import React, { act } from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { parseHTML } from "linkedom";
import { DEFAULT_THEME, FACTORY_SETTINGS, resolveSettings, sanitizeUserSettings, type AppearanceSettings } from "../src/core/index.ts";
import { parseAppearanceSettingsBody } from "../src/server/settings-body.ts";
import { AppearanceProvider, appearanceVars, resolveAppearance, useAppearance } from "../components/settings/appearance.tsx";
import { AppearanceSection } from "../components/settings/appearance-section.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";

(globalThis as Record<string, unknown>).React = React;

it("code ligatures default ON in factory, existing records, and both resolution paths", () => {
  assert.equal(FACTORY_SETTINGS.appearance.codeLigatures, true);
  assert.equal(FACTORY_SETTINGS.appearance.proseLigatures, true);
  for (const appearance of [undefined, {}, { proseFontSize: 20 }]) {
    assert.equal(resolveSettings({ version: 1, appearance }).appearance.codeLigatures, true);
    assert.equal(resolveAppearance(appearance).codeLigatures, true);
  }
  for (const codeLigatures of [true, false]) {
    const appearance = { codeLigatures, fontFamily: "Georgia", proseFontSize: 20 };
    const parsed = parseAppearanceSettingsBody(appearance);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.settings, appearance);
    const record = sanitizeUserSettings({ version: 1, appearance });
    assert.deepEqual(record?.appearance, appearance);
    assert.equal(resolveSettings(record).appearance.codeLigatures, codeLigatures);
    assert.equal(resolveAppearance(record?.appearance).codeLigatures, codeLigatures);
  }
});

it("invalid writes are rejected; invalid historical disk values are dropped cleanly to factory default", () => {
  for (const value of [null, "true", "false", 0, 1, [], {}]) {
    const parsed = parseAppearanceSettingsBody({ codeLigatures: value });
    assert.equal(parsed.ok, false, JSON.stringify(value));
    if (!parsed.ok) assert.equal(parsed.error, "codeLigatures must be a boolean");
    const record = sanitizeUserSettings({ version: 1, appearance: { codeLigatures: value, proseFontSize: 20 } });
    assert.deepEqual(record?.appearance, { proseFontSize: 20 });
    assert.equal(resolveSettings(record).appearance.codeLigatures, true);
  }
});

it("the appearance mapping toggles ONLY the shared code ligature tokens without mutating prose ligatures", () => {
  const on = appearanceVars(resolveAppearance(undefined), DEFAULT_THEME);
  const off = appearanceVars(resolveAppearance({ codeLigatures: false }), DEFAULT_THEME);
  assert.equal(on["--lh-code-ligatures"], "normal");
  assert.equal(on["--lh-code-features"], '"calt" 1, "liga" 1');
  assert.equal(off["--lh-code-ligatures"], "none");
  assert.equal(off["--lh-code-features"], '"calt" 0, "liga" 0');
  assert.deepEqual(off, { ...on, "--lh-code-ligatures": "none", "--lh-code-features": '"calt" 0, "liga" 0' });
  assert.deepEqual(appearanceVars(resolveAppearance({ codeLigatures: true }), DEFAULT_THEME), on);
});

it("native inline/fenced code and both CodeMirror modes opt in to code ligatures (default ON)", () => {
  const native = readGlobalsCss();
  const plugin = readFileSync(new URL("../plugins/coding-questions/src/styles.css", import.meta.url), "utf8");
  const rule = /([^{}]+)\{[^{}]*font-variant-ligatures:\s*var\(--lh-code-ligatures,\s*normal\);[^{}]*\}/g;
  const selectors = [...native.matchAll(rule)].map(match => match[1]!.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n[ \t]+/g, "\n").trim());
  assert.deepEqual(selectors, [
    ".lh-code,\n.lh-data",
    '[data-streamdown="inline-code"],\n[data-streamdown="code-block"] :is(pre, code)',
  ]);
  const pluginSelectors = [...plugin.matchAll(rule)].map(match => match[1]!.trim());
  assert.deepEqual(pluginSelectors, [".lh-coding-question .cm-scroller", ".lh-coding-viewer__pre"]);
  assert.equal((plugin.match(/font-variant-ligatures:/g) ?? []).length, 2);
  assert.ok(!pluginSelectors[0]!.includes("contenteditable"), "the same rule covers editable and settled code views");
});

it("the Appearance switch preserves siblings, applies immediately through the provider, and toggles back OFF", async () => {
  const dom = parseHTML("<html><body><div id='root'></div></body></html>");
  const globals = globalThis as Record<string, unknown>;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string) => {
      assert.equal(url, "/api/themes");
      return Response.json({ themes: [DEFAULT_THEME] });
    },
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root")!);
  const writes: AppearanceSettings[] = [];
  function Panel() {
    const { appearance, onAppearanceChange } = useAppearance();
    return <AppearanceSection appearance={appearance} onSectionChange={next => { writes.push(next); onAppearanceChange(next); return true; }} />;
  }
  const toggle = () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Code ligatures"]')!;
  const token = () => document.documentElement.style.getPropertyValue("--lh-code-ligatures");
  try {
    await act(async () => root.render(<InteractionLayersProvider><AppearanceProvider initialAppearance={{ proseFontSize: 20, fontFamily: "Georgia" }} initialTheme={DEFAULT_THEME}><Panel /></AppearanceProvider></InteractionLayersProvider>));
    assert.equal(toggle().getAttribute("aria-checked"), "true");
    assert.equal(token(), "normal");
    assert.equal(document.querySelectorAll('[data-testid="row-code-ligatures"]').length, 1);
    const proseFont = document.documentElement.style.getPropertyValue("--font-prose");
    for (const value of [false, true, false]) {
      await act(async () => toggle().click());
      assert.equal(toggle().getAttribute("aria-checked"), String(value));
      assert.equal(token(), value ? "normal" : "none");
      assert.equal(writes.at(-1)?.codeLigatures, value);
      assert.equal(writes.at(-1)?.proseFontSize, 20);
      assert.equal(writes.at(-1)?.fontFamily, "Georgia");
      assert.equal(document.documentElement.style.getPropertyValue("--font-prose"), proseFont);
      assert.equal(document.documentElement.style.getPropertyValue("font-variant-ligatures"), "", "no global inline shaping override");
    }
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globals[key];
    }
  }
});
