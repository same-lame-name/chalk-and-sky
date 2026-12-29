import assert from "node:assert/strict";
import { it } from "node:test";
import type { PluginAction, PluginActionContext, PluginFrontendContext, PluginNotification, PluginSettingsSchema, PluginSurfaceProps } from "learnharness-plugin-api";
import { activate } from "../src/main.ts";

function fixture() {
  const signal = new AbortController(), notifications = new Set<(event: PluginNotification) => void>(), events = new Set<(event: unknown) => void>(), resyncs = new Set<() => void>();
  const actions = new Map<string, PluginAction>();
  const placements = new Map<string, unknown>();
  const annotators = new Map<string, unknown>();
  let interceptor: import("learnharness-plugin-api").PluginSubmissionInterceptor | undefined;
  let schema: PluginSettingsSchema | undefined, surface: PluginSurfaceProps | undefined;
  let closes = 0, disposedSettings = 0;
  let saved = { revision: 0, darkInkColor: "auto", lightInkColor: "auto", imageScale: 50 };
  const calls: { name: string; value: unknown }[] = [];
  let read: () => unknown | Promise<unknown> = () => ({ ...saved });
  const ctx = {
    manifest: { id: "drawing-pad" }, signal: signal.signal, cleanup() {},
    registerAction(action: PluginAction) { actions.set(action.id, action); return () => { actions.delete(action.id); }; },
    placeAction(placement: { id: string }) { placements.set(placement.id, placement); return () => { placements.delete(placement.id); }; },
    registerImageAnnotator(annotator: { id: string }) { annotators.set(annotator.id, annotator); return () => { annotators.delete(annotator.id); }; },
    registerSubmissionInterceptor(entry: import("learnharness-plugin-api").PluginSubmissionInterceptor) { interceptor = entry; return () => { interceptor = undefined; }; }, refreshActions() {}, refreshSubmissions() {},
    registerSettings(value: PluginSettingsSchema) { schema = value; return { update(value: PluginSettingsSchema) { schema = value; }, dispose() { disposedSettings++; schema = undefined; } }; },
    async call(name: string, value: unknown) {
      calls.push({ name, value });
      if (name === "get-settings") return await read();
      if (name === "load-draft") return null;
      if (name === "save-draft" || name === "delete-draft") return { ok: true };
      if (name === "set-ink-color" || name === "set-image-scale") {
        saved = { ...saved, ...(value as Partial<typeof saved>), revision: saved.revision + 1 };
        return { ...saved };
      }
      throw new Error(name);
    },
    onNotification(fn: (event: PluginNotification) => void) { notifications.add(fn); return () => notifications.delete(fn); },
    onAppEvent(fn: (event: unknown) => void) { events.add(fn); return () => events.delete(fn); },
    onResync(fn: () => void) { resyncs.add(fn); return () => resyncs.delete(fn); },
    app: { pathname: () => "/opaque-path" },
    ui: { openSurface(_target: unknown, props: PluginSurfaceProps) { surface = props; return { update() {}, dispose() { closes++; surface = undefined; } }; } },
  } as unknown as PluginFrontendContext;
  return { ctx, actions, placements, annotators, signal, notifications, events, resyncs, calls,
    interceptor: () => interceptor,
    schema: () => schema, surface: () => surface, closes: () => closes, disposedSettings: () => disposedSettings,
    setRead(fn: typeof read) { read = fn; },
    notify(value: unknown) { for (const fn of notifications) fn({ pluginId: "drawing-pad", topic: "settings-changed", data: value }); },
  };
}

it("frontend activates without browser globals and registers controlled color and scale settings", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    assert.equal(f.actions.get("draw")!.name, "Draw"); assert.equal(f.schema()!.rows.length, 3);
    assert.deepEqual(f.placements.get("input-bar-draw"), {
      id: "input-bar-draw",
      actionId: "draw",
      location: "input-bar",
      sessions: ["teaching", "practice", "curriculum-architect"],
      allowDraft: true,
    });
    assert.ok(f.annotators.has("annotate-sketch"), "registers image annotator");
    assert.deepEqual(f.schema()!.rows.map(row => [row.type, row.label, row.value]), [
      ["color", "Dark mode ink color", "auto"], ["color", "Light mode ink color", "auto"], ["number", "Image scale", 50],
    ]);
    const [darkRow, lightRow, scaleRow] = f.schema()!.rows;
    assert.ok(darkRow && darkRow.type === "color" && (darkRow.presets?.length ?? 0) >= 5);
    assert.ok(lightRow && lightRow.type === "color" && (lightRow.presets?.length ?? 0) >= 5);
    assert.ok(scaleRow && scaleRow.type === "number" && scaleRow.unit === "%");
    for (const [index, key, color] of [[0, "darkInkColor", "#123456"], [1, "lightInkColor", "#abcdef"]] as const) {
      const row = f.schema()!.rows[index]!;
      assert.ok(row.validate?.("invalid" as never)); assert.equal(row.validate?.("auto" as never), undefined);
      assert.equal(row.validate?.(color as never), undefined);
      await row.onChange(color as never);
      assert.deepEqual(f.calls.at(-1), { name: "set-ink-color", value: { [key]: color } });
      assert.equal(f.schema()!.rows[index]!.value, color);
    }
    const scale = f.schema()!.rows[2]!;
    assert.ok(scale.validate?.(0 as never)); assert.equal(scale.validate?.(25 as never), undefined);
    await scale.onChange(25 as never); assert.equal(f.schema()!.rows[2]!.value, 25);
    assert.deepEqual(f.schema()!.rows.slice(0, 2).map(row => row.value), ["#123456", "#abcdef"]);
  } finally { off(); }
});

it("older settings notifications/reads cannot replace a newer accepted value", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    f.notify({ revision: 2, darkInkColor: "#123456", lightInkColor: "#abcdef", imageScale: 25 });
    f.notify({ revision: 1, darkInkColor: "#000000", lightInkColor: "#ffffff", imageScale: 100 });
    assert.deepEqual(f.schema()!.rows.map(row => row.value), ["#123456", "#abcdef", 25]);
    f.setRead(() => ({ revision: 0, darkInkColor: "auto", lightInkColor: "auto", imageScale: 50 }));
    for (const fn of f.resyncs) fn(); await new Promise<void>(resolve => queueMicrotask(resolve));
    assert.deepEqual(f.schema()!.rows.map(row => row.value), ["#123456", "#abcdef", 25]);
  } finally { off(); }
});

it("Draw declares session shortcuts (including Redo) and keyboard invocation toggles the same surface", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    const draw = f.actions.get("draw")!, undo = f.actions.get("undo")!, redo = f.actions.get("redo")!, toggle = f.actions.get("toggle-pen-eraser")!;
    const sessions = ["teaching", "practice", "curriculum-architect"];
    assert.deepEqual(draw.shortcut, { scope: { sessions }, defaultBinding: "mod+shift+d" });
    assert.deepEqual(undo.shortcut, { scope: { sessions }, defaultBinding: "mod+z" });
    assert.deepEqual(redo.shortcut, { scope: { sessions }, defaultBinding: "mod+shift+z" });
    assert.deepEqual(toggle.shortcut, { scope: { sessions }, defaultBinding: "mod+shift+e" });
    const hand = f.actions.get("hand")!;
    assert.deepEqual(hand.shortcut, { scope: { sessions }, defaultBinding: "mod+shift+h" });
    const context = { placement: "keyboard", surface: "session", sessionId: "a", kind: "teaching", surfaceTarget: {},
      view: { messages: [], input: { type: "text" } } } as unknown as PluginActionContext;
    const disabled = undo.disabled as (context: PluginActionContext) => boolean;
    assert.equal((toggle.disabled as (context: PluginActionContext) => boolean)(context), true);
    await toggle.run(context);
    assert.equal((hand.disabled as (context: PluginActionContext) => boolean)(context), true); await hand.run(context);
    assert.equal(disabled(context), true); await undo.run(context); assert.equal(f.surface(), undefined);
    await draw.run(context); assert.equal(f.surface()?.title, "Drawing pad");
    assert.equal(disabled(context), true, "an unmounted/not-ready surface cannot claim drawing Undo");
    await draw.run(context); assert.equal(f.surface(), undefined); assert.equal(f.closes(), 1);
    assert.equal(disabled({ placement: "keyboard", surface: "app", pathname: "/" }), true);
    assert.equal((redo.disabled as (context: PluginActionContext) => boolean)(context), true);
    assert.equal((hand.disabled as (context: PluginActionContext) => boolean)({ placement: "keyboard", surface: "app", pathname: "/" }), true);
  } finally { off(); }
});

it("disposal removes registrations/listeners exactly once", async () => {
  const f = fixture(), off = await activate(f.ctx); off(); off();
  assert.equal(f.actions.size, 0); assert.equal(f.placements.size, 0); assert.equal(f.annotators.size, 0); assert.equal(f.notifications.size, 0); assert.equal(f.events.size, 0); assert.equal(f.resyncs.size, 0);
  assert.equal(f.disposedSettings(), 1);
});

it("late initial settings after activation cancellation cannot create UI registrations", async () => {
  const f = fixture(); let finish!: (value: unknown) => void;
  f.setRead(() => new Promise(resolve => { finish = resolve; }));
  const activating = activate(f.ctx); await new Promise<void>(resolve => queueMicrotask(resolve));
  f.signal.abort(); finish({ revision: 0, darkInkColor: "auto", lightInkColor: "auto", imageScale: 50 }); const off = await activating;
  assert.equal(f.actions.size, 0); assert.equal(f.schema(), undefined); off();
});

it("closing via surface X (onClose) discards unsaved strokes on a fresh sheet without attaching", async () => {
  const f = fixture(), off = await activate(f.ctx);
  try {
    const draw = f.actions.get("draw")!;
    const surfaceTarget = {} as never;
    const context = {
      placement: "input-bar",
      surface: "session",
      sessionId: "sess-x",
      kind: "teaching",
      surfaceTarget,
      view: { messages: [], input: { type: "text" } },
    } as unknown as PluginActionContext;
    await draw.run(context);
    assert.ok(f.surface()?.onClose, "surface exposes host X/Esc close handler");
    await f.surface()!.onClose!();
    assert.equal(f.surface(), undefined);
    const hasPending = f.interceptor()!.hasPendingInput?.({
      type: "text",
      sessionId: "sess-x",
      sessionKind: "teaching",
      surfaceTarget,
      channels: ["content"],
    });
    assert.equal(hasPending, false, "discarded pad leaves no pending sketch");
  } finally { off(); }
});
