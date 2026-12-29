import test from "node:test";
import assert from "node:assert/strict";
import type { PluginCodeBlockRenderer, PluginFrontendContext, PluginSettingsSchema } from "learnharness-plugin-api";
import { activate } from "../src/main.ts";

function fixture() {
  const controller = new AbortController();
  const renderers = new Map<string, PluginCodeBlockRenderer>();
  let settingsRegistered = false;
  let cleanup!: () => void;
  const ctx = {
    signal: controller.signal,
    cleanup(fn: () => void) { cleanup = fn; },
    registerCodeBlock(value: PluginCodeBlockRenderer) {
      assert.ok(!renderers.has(value.language));
      renderers.set(value.language, value);
      return () => { renderers.delete(value.language); };
    },
    registerSettings(_value: PluginSettingsSchema) {
      settingsRegistered = true;
      return { update() {}, dispose() {} };
    },
  } as unknown as PluginFrontendContext;
  return {
    controller,
    renderers,
    get settingsRegistered() { return settingsRegistered; },
    activate: () => activate(ctx),
    cleanup: () => cleanup(),
  };
}

test("Ruling O-1: registers all 3 code-block families with zero redundant Settings sub-toggle rows", async () => {
  const host = fixture();
  const dispose = await host.activate();
  assert.deepEqual([...host.renderers.keys()], ["smiles", "abc", "tikz"]);
  assert.equal(host.settingsRegistered, false, "Redundant per-family Settings rows are retired.");
  dispose();
  dispose();
  assert.equal(host.renderers.size, 0);
});

test("aborted signal skips registration cleanly", async () => {
  const host = fixture();
  host.controller.abort();
  const dispose = await host.activate();
  assert.equal(host.renderers.size, 0);
  assert.equal(host.settingsRegistered, false);
  dispose();
});
