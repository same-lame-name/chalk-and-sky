import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PluginBackendContext, PluginInstructions } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";

test("backend exposes settings/probe RPCs, persists extraPath atomically, and updates instructions cleanly", async (t) => {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "coding-backend-settings-"));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));

  const handlers = new Map<string, (input: unknown) => unknown | Promise<unknown>>();
  const activeInstructions = new Set<PluginInstructions>();
  const emitted: Array<{ topic: string; data: unknown }> = [];
  const controller = new AbortController();

  const cleanup = activate({
    dataDirectory,
    signal: controller.signal,
    registerQuestionType() { return () => {}; },
    registerProblemType() { return () => {}; },
    registerInstructions(item: PluginInstructions) {
      activeInstructions.add(item);
      return () => { activeInstructions.delete(item); };
    },
    handle(name: string, fn: (input: unknown) => unknown | Promise<unknown>) {
      handlers.set(name, fn);
      return () => { handlers.delete(name); };
    },
    events: {
      on() { return () => {}; },
      emit(topic: string, data?: unknown) { emitted.push({ topic, data }); },
    },
  } as unknown as PluginBackendContext);
  t.after(() => { cleanup(); });

  assert.equal(activeInstructions.size, 2, "frame-0 base instructions register synchronously");
  assert.deepEqual(await handlers.get("get-settings")!(undefined), {
    revision: 0,
    extraPath: "",
    defaultWorkspace: "workbench",
    preferredLanguage: "ask",
  });

  // Frame-0 instructions already project preferredLanguage before any probe resolves.
  for (const item of activeInstructions) {
    assert.match(item.text, /Preferred language: Ask/);
  }

  const updated = await handlers.get("set-extra-path")!({ extraPath: "/opt/custom/bin" });
  assert.deepEqual(updated, {
    revision: 1,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "workbench",
    preferredLanguage: "ask",
  });
  const persisted = JSON.parse(await readFile(path.join(dataDirectory, "settings.json"), "utf8"));
  assert.deepEqual(persisted, {
    revision: 1,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "workbench",
    preferredLanguage: "ask",
  });
  assert.equal(emitted.some(event => event.topic === "settings-changed"), true);

  // Switching defaultWorkspace persists atomically and emits settings-changed without invalid values.
  emitted.length = 0;
  const switched = await handlers.get("set-default-workspace")!({ defaultWorkspace: "compact" });
  assert.deepEqual(switched, {
    revision: 2,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "compact",
    preferredLanguage: "ask",
  });
  const persistedSwitched = JSON.parse(await readFile(path.join(dataDirectory, "settings.json"), "utf8"));
  assert.deepEqual(persistedSwitched, {
    revision: 2,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "compact",
    preferredLanguage: "ask",
  });
  assert.equal(emitted.some(event => event.topic === "settings-changed"), true);
  assert.throws(() => handlers.get("set-default-workspace")!({ defaultWorkspace: "fullscreen" }), /Default workspace/);

  // Probing runtimes resolves a valid report and injects a runtime + preferredLanguage header into both agents.
  const report = await handlers.get("probe-runtimes")!({ refresh: true }) as { platform: string; runtimes: unknown[] };
  assert.equal(report.platform, process.platform);
  assert.equal(Array.isArray(report.runtimes), true);
  assert.equal(activeInstructions.size, 2, "dynamic re-registration replaces previous instructions without leaking duplicates");
  for (const item of activeInstructions) {
    assert.match(item.text, /Host:/);
    assert.match(item.text, /Preferred language: Ask/);
  }

  // Switching preferredLanguage persists atomically, emits settings-changed, and updates instructions from cachedReport without re-probing.
  emitted.length = 0;
  const pinned = await handlers.get("set-preferred-language")!({ preferredLanguage: "auto" });
  assert.deepEqual(pinned, {
    revision: 3,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "compact",
    preferredLanguage: "auto",
  });
  const persistedPinned = JSON.parse(await readFile(path.join(dataDirectory, "settings.json"), "utf8"));
  assert.deepEqual(persistedPinned, {
    revision: 3,
    extraPath: "/opt/custom/bin",
    defaultWorkspace: "compact",
    preferredLanguage: "auto",
  });
  assert.equal(emitted.some(event => event.topic === "settings-changed"), true);
  assert.equal(emitted.some(event => event.topic === "runtimes-changed"), false, "set-preferred-language reuses cachedReport with zero redundant probe");
  assert.equal(activeInstructions.size, 2);
  for (const item of activeInstructions) {
    assert.match(item.text, /Host:/);
    assert.match(item.text, /Preferred language: Auto/);
  }
  assert.throws(() => handlers.get("set-preferred-language")!({ preferredLanguage: "brainfuck" }), /Preferred language/);

  // Deactivation clears all handlers and instructions cleanly.
  cleanup();
  assert.equal(handlers.size, 0);
  assert.equal(activeInstructions.size, 0);
});

test("legacy settings.json without defaultWorkspace or preferredLanguage loads cleanly with defaults", async (t) => {
  const { writeFile } = await import("node:fs/promises");
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "coding-legacy-settings-"));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  await writeFile(path.join(dataDirectory, "settings.json"), JSON.stringify({ revision: 3, extraPath: "/usr/local/bin" }));

  const handlers = new Map<string, (input: unknown) => unknown | Promise<unknown>>();
  const cleanup = activate({
    dataDirectory,
    signal: new AbortController().signal,
    registerQuestionType() { return () => {}; },
    registerProblemType() { return () => {}; },
    registerInstructions() { return () => {}; },
    handle(name: string, fn: (input: unknown) => unknown | Promise<unknown>) {
      handlers.set(name, fn);
      return () => { handlers.delete(name); };
    },
    events: { on() { return () => {}; }, emit() {} },
  } as unknown as PluginBackendContext);
  t.after(() => { cleanup(); });

  assert.deepEqual(await handlers.get("get-settings")!(undefined), {
    revision: 3,
    extraPath: "/usr/local/bin",
    defaultWorkspace: "workbench",
    preferredLanguage: "ask",
  });
});
