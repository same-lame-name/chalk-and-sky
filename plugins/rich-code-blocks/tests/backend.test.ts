import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";
import { DEFAULT_SETTINGS, FAMILIES, INSTRUCTIONS, parseSettings } from "../src/contract.ts";

function fixture(directory: string) {
  const controller = new AbortController();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const instructions = new Set<{ agents: string[]; text: string }>();
  const events: { topic: string; data: unknown }[] = [];
  const ctx = {
    dataDirectory: directory, signal: controller.signal,
    handle(name: string, handler: (input: unknown) => unknown) { handlers.set(name, handler); return () => { handlers.delete(name); }; },
    registerInstructions(value: { agents: string[]; text: string }) { instructions.add(value); return () => { instructions.delete(value); }; },
    events: { emit(topic: string, data: unknown) { events.push({ topic, data }); } },
  } as unknown as PluginBackendContext;
  return { controller, handlers, instructions, events, activate: () => activate(ctx), call: (name: string, input?: unknown) => handlers.get(name)!(input) };
}

test("Ruling O-1: default-on startup is nonwriting, registers all 3 families across 4 rooms, and keeps legacy RPCs safe", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rich-backend-"));
  const directory = path.join(temporary, "data");
  try {
    const host = fixture(directory);
    const dispose = host.activate();
    assert.deepEqual(host.call("get-settings"), DEFAULT_SETTINGS);
    assert.equal(host.instructions.size, 3);
    assert.equal(fs.existsSync(directory), false);
    for (const family of FAMILIES) {
      assert.ok([...host.instructions].some(value => value.text === INSTRUCTIONS[family]));
      assert.ok([...host.instructions].every(value => JSON.stringify(value.agents) === '["prober","teacher","practice","curriculum-architect"]'));
    }
    // Legacy set-family RPC validates input shape, never crashes, and keeps all 3 families active uniformly.
    const accepted = parseSettings(host.call("set-family", { family: "chemicalStructures", enabled: false }));
    assert.deepEqual(accepted, DEFAULT_SETTINGS);
    assert.equal(host.instructions.size, 3);
    assert.equal(fs.existsSync(directory), false);
    assert.throws(() => host.call("set-family", { family: "chemicalStructures", enabled: "yes" }));
    host.controller.abort();
    assert.throws(() => host.call("set-family", { family: "technicalDiagrams", enabled: false }));
    assert.throws(() => host.call("get-settings"));
    dispose();
    dispose();
    assert.equal(host.instructions.size, 0);
    assert.equal(host.handlers.size, 0);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});

for (const inkColor of [undefined, "white", "black"]) test(`legacy ${inkColor ?? "absent"} settings.json is tolerated without startup writes and activates all 3 families`, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rich-theme-"));
  try {
    const file = path.join(directory, "settings.json");
    const legacy = { version: 1 as const, revision: 4, chemicalStructures: false, musicalNotation: false, technicalDiagrams: true };
    const original = JSON.stringify({ ...legacy, inkColor }) + "\n";
    fs.writeFileSync(file, original);
    const host = fixture(directory);
    const dispose = host.activate();
    assert.deepEqual(host.call("get-settings"), { ...DEFAULT_SETTINGS, revision: 4 });
    assert.equal(fs.readFileSync(file, "utf8"), original, "Reading legacy settings must not rewrite them.");
    assert.equal(host.handlers.has("set-ink-color"), false);
    assert.equal(host.instructions.size, 3, "All 3 families are active uniformly when plugin is enabled.");
    dispose();
    assert.equal(host.handlers.size, 0);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("malformed/newer settings.json files are still rejected without overwriting", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rich-invalid-"));
  try {
    const file = path.join(directory, "settings.json");
    for (const original of ['{"version":2}', '{broken', JSON.stringify({ ...DEFAULT_SETTINGS, chemicalStructures: 1 })]) {
      fs.writeFileSync(file, original);
      assert.throws(() => fixture(directory).activate());
      assert.equal(fs.readFileSync(file, "utf8"), original);
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
