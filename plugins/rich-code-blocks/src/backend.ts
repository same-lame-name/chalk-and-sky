import fs from "node:fs";
import path from "node:path";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { DEFAULT_SETTINGS, FAMILIES, INSTRUCTIONS, parseChange, parseSettings, type Settings } from "./contract.ts";

const TARGET_AGENTS = ["prober", "teacher", "practice", "curriculum-architect", "arena"];

export function activate(ctx: PluginBackendContext): () => void {
  const file = path.join(ctx.dataDirectory, "settings.json");
  let persistedRevision = DEFAULT_SETTINGS.revision;
  try {
    // Backward-compatible read of legacy v1 settings.json (including retired per-family
    // flags and inkColor); never rewrites disk on startup and validates malformed files.
    const legacy = parseSettings(JSON.parse(fs.readFileSync(file, "utf8")));
    persistedRevision = legacy.revision;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  // Ruling O-1: Rich Code Blocks is ONE clean instrument toggle (all 3 families active
  // whenever the plugin is enabled). Keep legacy RPCs safe and non-crashing.
  const unifiedSettings = (): Settings => ({
    ...DEFAULT_SETTINGS,
    revision: persistedRevision,
  });

  const instructionDisposers: (() => void)[] = [];
  for (const family of FAMILIES) {
    instructionDisposers.push(
      ctx.registerInstructions({ agents: [...TARGET_AGENTS], text: INSTRUCTIONS[family] }),
    );
  }

  const assertActive = () => {
    if (ctx.signal.aborted) throw new Error("Rich code blocks is disabled.");
  };

  const unregisterGet = ctx.handle("get-settings", () => {
    assertActive();
    return unifiedSettings();
  });
  const unregisterSave = ctx.handle("set-family", input => {
    assertActive();
    parseChange(input);
    return unifiedSettings();
  });

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    unregisterGet();
    unregisterSave();
    instructionDisposers.splice(0).forEach(dispose => dispose());
  };
}
