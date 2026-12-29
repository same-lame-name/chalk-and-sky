import assert from "node:assert/strict";
import { it } from "node:test";
import { appPalette, orderedSwatchTones, resolveConfiguredInk, resolvePaletteSwatches } from "../src/theme.ts";

it("reads app mode, classroom role tokens, and palette swatches without consulting OS preferences", () => {
  const names = ["document", "getComputedStyle", "matchMedia"] as const;
  const originals = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  let mode = "dark";
  const values = new Map<string, string>();
  try {
    Object.defineProperties(globalThis, {
      document: { configurable: true, value: { documentElement: { classList: { contains: (name: string) => name === mode } } } },
      getComputedStyle: { configurable: true, value: () => ({ getPropertyValue: (name: string) => values.get(name) ?? "" }) },
      matchMedia: { configurable: true, value: () => { throw new Error("OS preferences must not select Drawing Pad ink"); } },
    });
    assert.equal(appPalette().mode, "dark"); let before = appPalette().key;
    mode = "light"; assert.equal(appPalette().mode, "light"); assert.notEqual(appPalette().key, before);
    for (const name of ["--background", "--foreground", "--board", "--board-raised", "--chalk", "--dust", "--line", "--ink",
      "--ink-wash", "--caution", "--miss", "--tick", "--card", "--border", "--muted-foreground", "--lh-accent",
      "--lh-ink-strong", "--lh-ink-italic", "--lh-ink-code", "--lh-error", "--lh-success", "--lh-warning"]) {
      before = appPalette().key; values.set(name, "#abcdef"); assert.notEqual(appPalette().key, before, name);
    }
    values.set("--ink", "#2d8a8a");
    values.set("--chalk", "#1c1917");
    assert.equal(resolveConfiguredInk("auto", "light"), "#2d8a8a");
    assert.equal(resolveConfiguredInk("#ff00ff", "light"), "#ff00ff");
    assert.deepEqual(resolvePaletteSwatches("#2d8a8a", "light"), {
      ink: "#2d8a8a",
      cobalt: "#5b6cf0",
      plum: "#7c5ce6",
      ochre: "#c27d2e",
      teal: "#2d8a8a",
      chalk: "#1c1917",
    });
    assert.deepEqual(orderedSwatchTones("#2d8a8a"), ["ink", "cobalt", "plum", "ochre", "chalk"]);
    assert.deepEqual(orderedSwatchTones("#123456"), ["ink", "cobalt", "plum", "ochre", "chalk"]);
  } finally {
    names.forEach((name, index) => {
      const descriptor = originals[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
    });
  }
});
