import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { assertValidSessionId, parsePersistedDraft } from "./draft-storage.ts";
import { DEFAULT_SETTINGS, parseColorChange, parseImageScaleChange, parseSettings, type Settings } from "./settings.ts";
import { acceptedPoseKeys } from "./poses.ts";

/** Backend persists plugin settings and lightweight unsent vector drafts per session. */
export function activate(ctx: PluginBackendContext): () => void {
  const file = path.join(ctx.dataDirectory, "settings.json");
  const draftsDir = path.join(ctx.dataDirectory, "drafts");
  let settings: Settings;
  try { settings = parseSettings(JSON.parse(fs.readFileSync(file, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    settings = { ...DEFAULT_SETTINGS };
  }
  let disposed = false;
  const assertActive = () => {
    if (disposed || ctx.signal.aborted) throw new Error("Drawing Pad is disabled.");
  };
  const draftPath = (sessionId: string) => path.join(draftsDir, `${sessionId}.json`);

  const get = ctx.handle("get-settings", () => { assertActive(); return { ...settings }; });
  const poses = ctx.handle("get-session-poses", input => {
    assertActive();
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
      !("sessionId" in input)) {
      throw new Error("Expected a valid sessionId.");
    }
    const sessionId = assertValidSessionId((input as { sessionId: unknown }).sessionId);
    const record = ctx.learning.getSession(sessionId);
    return { sessionId, poses: record?.kind === "practice" ? acceptedPoseKeys(record.messages) : [] };
  });

  const loadDraft = ctx.handle("load-draft", input => {
    assertActive();
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
      !("sessionId" in input)) {
      throw new Error("Expected a valid sessionId.");
    }
    const sessionId = assertValidSessionId((input as { sessionId: unknown }).sessionId);
    try {
      const raw = JSON.parse(fs.readFileSync(draftPath(sessionId), "utf8"));
      return parsePersistedDraft(raw);
    } catch {
      return null;
    }
  });

  const saveDraft = ctx.handle("save-draft", input => {
    assertActive();
    if (!input || typeof input !== "object" || Array.isArray(input) ||
      !("sessionId" in input) || !("draft" in input)) {
      throw new Error("Expected sessionId and draft.");
    }
    const sessionId = assertValidSessionId((input as { sessionId: unknown }).sessionId);
    const draft = parsePersistedDraft((input as { draft: unknown }).draft);
    fs.mkdirSync(draftsDir, { recursive: true });
    const target = draftPath(sessionId);
    const temporary = path.join(draftsDir, `.draft-${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(draft) + "\n", { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
    return { ok: true };
  });

  const deleteDraft = ctx.handle("delete-draft", input => {
    assertActive();
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 ||
      !("sessionId" in input)) {
      throw new Error("Expected a valid sessionId.");
    }
    const sessionId = assertValidSessionId((input as { sessionId: unknown }).sessionId);
    fs.rmSync(draftPath(sessionId), { force: true });
    return { ok: true };
  });

  const persist = (change: Partial<Pick<Settings, "darkInkColor" | "lightInkColor" | "imageScale">>) => {
    assertActive();
    const next = { ...settings, ...change, revision: settings.revision + 1 };
    if (next.darkInkColor === settings.darkInkColor && next.lightInkColor === settings.lightInkColor &&
      next.imageScale === settings.imageScale) return { ...settings };
    if (settings.revision === Number.MAX_SAFE_INTEGER) throw new Error("Settings revision limit reached.");
    fs.mkdirSync(ctx.dataDirectory, { recursive: true });
    const temporary = path.join(ctx.dataDirectory, `.settings-${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(next) + "\n", { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); }
    settings = next;
    ctx.events.emit("settings-changed", { ...settings });
    return { ...settings };
  };
  const set = ctx.handle("set-ink-color", input => { assertActive(); return persist(parseColorChange(input)); });
  const scale = ctx.handle("set-image-scale", input => { assertActive(); return persist({ imageScale: parseImageScaleChange(input) }); });
  return () => {
    if (disposed) return;
    disposed = true;
    get(); set(); scale(); poses(); loadDraft(); saveDraft(); deleteDraft();
  };
}
