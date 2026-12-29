import assert from "node:assert/strict";
import { it } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { PluginAction, PluginFrontendContext, PluginNotification, PluginSettingsSchema } from "learnharness-plugin-api";
import type { Capture, Draft, SessionSheet, Sheets } from "../src/state.ts";

const project = fileURLToPath(new URL("../", import.meta.url));

const bundle = await build({
  stdin: { contents: `export {activate} from ${JSON.stringify(path.join(project, "src/main.ts"))};`, resolveDir: project, loader: "ts" },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [{
    name: "controlled-theme-io",
    setup(builder) {
      builder.onLoad({ filter: /[\\/]src[\\/]theme\.ts$/ }, () => ({
        loader: "js",
        contents: `
          export const STUDENT_INK_PRESETS = {
            cobalt: { name: "Cobalt ink", light: "#5b6cf0", dark: "#8fa4ff" },
            plum: { name: "Deep plum", light: "#7c5ce6", dark: "#b39dff" },
            ochre: { name: "Warm ochre", light: "#c27d2e", dark: "#e3a857" },
            teal: { name: "Slate teal", light: "#2d8a8a", dark: "#56b8b8" },
          };
          export const appPalette = () => globalThis.__drawingThemeRace.palette;
          export const boardBackgroundColor = () => globalThis.__drawingThemeRace.palette.mode === "light" ? "#ffffff" : "#141414";
          export const resolveConfiguredInk = (cfg, mode) => cfg === "auto" ? (mode === "light" ? "#2d8a8a" : "#8fa8ff") : cfg;
          export const resolvePaletteSwatches = (primary, mode) => ({
            ink: primary,
            cobalt: "#5b6cf0",
            plum: "#7c5ce6",
            ochre: "#c27d2e",
            teal: "#2d8a8a",
            chalk: mode === "light" ? "#111111" : "#eeeeee",
          });
          export const recolorReference = (draft, ctx, signal) => globalThis.__drawingThemeRace.render(draft, signal);
        `,
      }));
      builder.onLoad({ filter: /[\\/]src[\\/]capture\.ts$/ }, () => ({
        loader: "js",
        contents: `
          export const renderThumbnailDataUrl = () => "data:image/png;base64,AA==";
          export const exportSheet = async (captured, signal, ensureRef) => {
            signal.throwIfAborted();
            const probe = globalThis.__drawingThemeRace;
            if (captured.draft.reference && ensureRef && !captured.draft.background) {
              const res = await ensureRef(captured.draft, signal);
              captured = { ...captured, draft: { ...captured.draft, ...res } };
            }
            probe.exports.push(captured);
            if (probe.exportWait) await probe.exportWait;
            return { type: 'image', mimeType: 'image/png', data: 'controlled-png' };
          };
        `,
      }));
      builder.onLoad({ filter: /[\\/]src[\\/]sheet\.ts$/ }, () => ({
        loader: "js",
        contents: `
          export const mountSheet = (_container, _ctx, sheets, state, input) => {
            const probe = globalThis.__drawingThemeRace;
            Object.assign(probe, { sheets, state });
            probe.mounts.push({ input, draft: state.draft });
            return { flush() {}, dispose() {}, canUseEditingShortcuts() { return false; }, canUndo() { return false; }, canRedo() { return false; }, undo() {}, redo() {}, togglePenEraser() {}, selectHand() {} };
          };
        `,
      }));
    },
  }],
});

const { activate } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0]!.text).toString("base64")}`) as {
  activate: typeof import("../src/main.ts").activate;
};

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
type Raster = Pick<Draft, "background" | "backgroundColor">;
type Render = ReturnType<typeof deferred<Raster>> & { draft: Draft; signal: AbortSignal };

async function fixture(kind: "teaching" | "practice" = "practice") {
  const observers = new Set<() => void>(), actions = new Map<string, PluginAction>();
  const notifications = new Set<(event: PluginNotification) => void>();
  let schema!: PluginSettingsSchema;
  const owner = new AbortController(), errors: unknown[][] = [];
  const probe = {
    palette: { key: "dark", mode: "dark" },
    renders: [] as Render[],
    exports: [] as Capture[],
    mounts: [] as { input: unknown; draft: Draft | undefined }[],
    sheets: undefined as Sheets | undefined,
    state: undefined as SessionSheet | undefined,
    exportWait: undefined as Promise<void> | undefined,
    render(draft: Draft, signal: AbortSignal) {
      const pending = { ...deferred<Raster>(), draft, signal };
      this.renders.push(pending);
      const abort = () => pending.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      return pending.promise.finally(() => signal.removeEventListener("abort", abort));
    },
  };
  const originals = ["document", "MutationObserver", "__drawingThemeRace"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: { documentElement: {} } },
    MutationObserver: {
      configurable: true,
      value: class {
        constructor(private callback: () => void) {}
        observe() { observers.add(this.callback); }
        disconnect() { observers.delete(this.callback); }
      },
    },
    __drawingThemeRace: { configurable: true, value: probe },
  });
  const previousError = console.error;
  console.error = (...values: unknown[]) => { errors.push(values); };
  let interceptor!: Parameters<PluginFrontendContext["registerSubmissionInterceptor"]>[0];
  let poseRead = () => Promise.resolve({ sessionId: "s", poses: [] as string[] });
  const ctx = {
    manifest: { id: "drawing-pad" },
    signal: owner.signal,
    cleanup() {},
    refreshActions() {},
    refreshSubmissions() {},
    app: { pathname: () => "/controlled-session" },
    onNotification(fn: (event: PluginNotification) => void) { notifications.add(fn); return () => notifications.delete(fn); },
    onAppEvent() { return () => {}; },
    onResync() { return () => {}; },
    registerSettings(value: PluginSettingsSchema) {
      schema = value;
      return { update(next: PluginSettingsSchema) { schema = next; }, dispose() {} };
    },
    registerAction(value: PluginAction) { actions.set(value.id, value); return () => actions.delete(value.id); },
    placeAction() { return () => {}; },
    registerImageAnnotator() { return () => {}; },
    registerSubmissionInterceptor(value: typeof interceptor) { interceptor = value; return () => {}; },
    ui: {
      openSurface(_target: unknown, props: { content: (container: HTMLElement, signal: AbortSignal) => unknown }) {
        props.content({} as HTMLElement, owner.signal);
        return { update() {}, dispose() {} };
      },
    },
    async call(name: string) {
      if (name === "get-settings") return { revision: 0, darkInkColor: "#ffffff", lightInkColor: "#000000", imageScale: 50 };
      if (name === "get-session-poses") return poseRead();
      if (name === "load-draft") return null;
      if (name === "save-draft" || name === "delete-draft") return { ok: true };
      throw new Error(name);
    },
  } as unknown as PluginFrontendContext;

  const off = await activate(ctx);
  await actions.get("draw")!.run({
    surface: "session",
    surfaceTarget: {} as never,
    sessionId: "s",
    kind,
    view: { messages: [], input: { type: "text" } },
  } as never);
  const sheets = probe.sheets!, state = probe.state!;
  const create = (palette = "dark", backgroundColor = "#141414", question = "ORIGINAL") => {
    sheets.create(state, {
      background: "",
      backgroundColor,
      width: 420,
      height: 100,
      pixelRatio: 1,
      palette,
      reference: { label: "Question", question, options: [], multiple: false },
    });
    sheets.update(state, [{ tool: "pen", points: [{ x: 20, y: 20, pressure: .5 }, { x: 100, y: 100, pressure: .5 }] }]);
  };
  create();
  return {
    probe,
    sheets,
    state,
    create,
    errors,
    schema: () => schema,
    notify(value: unknown) { for (const fn of notifications) fn({ pluginId: "drawing-pad", topic: "settings-changed", data: value }); },
    setPoseRead(read: typeof poseRead) { poseRead = read; },
    async theme(key: string, mode: string) { probe.palette = { key, mode }; for (const fn of observers) fn(); await settle(); },
    async toggle(input: unknown = { type: "text" }) {
      await actions.get("draw")!.run({ surface: "session", surfaceTarget: {} as never, sessionId: "s", kind, view: { messages: [], input } } as never);
    },
    async submit(accept = false) {
      const accepted: (() => void)[] = [];
      const result = await interceptor.intercept({ type: "text", content: { text: "controlled", images: [] } }, {
        sessionId: "s",
        signal: owner.signal,
        messages: [],
        onAccepted(fn: () => void) { accepted.push(fn); },
      } as never);
      if (accept) for (const fn of accepted) fn();
      return result;
    },
    async dispose() {
      off();
      await settle();
      assert.equal(observers.size, 0);
      console.error = previousError;
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

it("the first open after a closed teaching drawing is accepted discards its empty raster before mounting the new input", async () => {
  const f = await fixture("teaching");
  try {
    const original = f.state.draft!;
    await f.toggle();
    assert.equal(f.state.draft, original);
    const pendingSubmit = f.submit(true);
    await settle();
    f.probe.renders[0]!.resolve({ background: "rendered-dark", backgroundColor: "#141414" });
    await pendingSubmit;
    assert.equal(f.state.draft!.id, original.id);
    assert.equal(f.state.draft!.strokes.length, 0);
    const next = { type: "answer", question: { id: "Q2", question: "NEXT QUESTION", occurrence: { messageId: "m-Q2", contentIndex: 0, toolCallId: "Q2", toolName: "quiz" } } };
    await f.toggle(next);
    assert.equal(f.probe.mounts.at(-1)!.draft, undefined);
    assert.equal(f.probe.mounts.at(-1)!.input, next);
    assert.equal(original.strokes.length, 1);
  } finally { await f.dispose(); }
});

it("palette changes update ink and sheet colors immediately with zero background rasterization until export", async () => {
  const f = await fixture();
  const pose = deferred<{ sessionId: string; poses: string[] }>();
  const exporting = deferred<void>();
  try {
    await f.theme("light", "light");
    assert.equal(f.probe.renders.length, 0, "theme toggles update live DOM instantly without rasterizing");
    assert.equal(f.state.draft!.palette, "light");
    assert.equal(f.state.draft!.color, "#000000");

    f.setPoseRead(() => pose.promise);
    f.probe.exportWait = exporting.promise;
    const sending = f.submit();
    await settle();
    pose.resolve({ sessionId: "s", poses: [] });
    await settle();
    assert.equal(f.probe.renders.length, 1, "rasterizes once lazily during export");
    f.probe.renders[0]!.resolve({ background: "light-original", backgroundColor: "#ffffff" });
    await settle();
    const captured = f.probe.exports[0]!;
    assert.ok(captured);
    assert.equal(captured.draft.palette, "light");
    assert.equal(captured.draft.background, "light-original");
    assert.equal(captured.color, "#000000");
    await f.theme("new-dark", "dark");
    assert.equal(captured.draft.background, "light-original");
    assert.equal(captured.color, "#000000", "later palette edits cannot mutate an in-flight export snapshot");
    exporting.resolve();
    await sending;
  } finally {
    pose.resolve({ sessionId: "s", poses: [] });
    exporting.resolve();
    await f.dispose();
  }
});

it("accepted active-mode ink immediately recolors a current draft while preserving immutable attempts", async () => {
  const f = await fixture();
  try {
    await f.theme("light", "light");
    f.sheets.observePoses(f.state, ["new-problem"]);
    f.create("light", "#ffffff", "NEW PROBLEM");
    const before = f.sheets.capture(f.state)!;
    assert.equal(before.color, "#000000");
    f.notify({ revision: 1, darkInkColor: "#ffffff", lightInkColor: "#7654ab", imageScale: 50 });
    assert.equal(f.schema().rows[1]!.value, "#7654ab");
    const accepted = f.sheets.capture(f.state)!;
    assert.equal(accepted.color, "#7654ab");
    assert.equal(accepted.draft.color, "#7654ab");
    assert.equal(before.color, "#000000");
    f.sheets.accepted(before);
    assert.equal(f.sheets.pending(f.state), true);
  } finally { await f.dispose(); }
});
