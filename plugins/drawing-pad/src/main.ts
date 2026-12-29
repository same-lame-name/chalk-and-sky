import type {
  PluginAction,
  PluginActionContext,
  PluginFrontendContext,
  PluginPendingAttachment,
  PluginSessionKind,
  PluginSessionViewInput,
  PluginSettingsSchema,
  PluginSubmissionTarget,
  PluginSurfaceProps,
  PluginWidgetHandle,
} from "learnharness-plugin-api";
import { abortable } from "./abort.ts";
import { exportSheet, renderThumbnailDataUrl } from "./capture.ts";
import { parsePersistedDraft, type PersistedDraft } from "./draft-storage.ts";
import { acceptedPoseKeys, occurrenceKey, parsePoseResponse } from "./poses.ts";
import { referenceFor } from "./reference.ts";
import { colorError, imageScaleError, parseSettings, type Settings } from "./settings.ts";
import { mountSheet, type MountedSheet } from "./sheet.ts";
import { Sheets, type Draft, type SessionSheet } from "./state.ts";
import { visibleStrokes } from "./strokes.ts";
import { appendDrawing } from "./submission.ts";
import { PEN } from "./icons.ts";
import {
  appPalette,
  boardBackgroundColor,
  recolorReference,
  resolveConfiguredInk,
  resolvePaletteSwatches,
  STUDENT_INK_PRESETS,
} from "./theme.ts";

type SessionAction = Extract<PluginActionContext, { surface: "session" }>;
type DraftAction = Extract<PluginActionContext, { placement: "input-bar"; surface: "draft" }>;

interface OpenPad {
  session: SessionSheet;
  controller: AbortController;
  handle?: PluginWidgetHandle<PluginSurfaceProps>;
  mounted?: MountedSheet;
  closed: boolean;
  /** When set, committing via Done exports a PNG File into the host draft attachment controller with zero DB writes. */
  onCommitDraft?: (file: File) => void;
  /** Snapshot of the session's drawing state when the pad was opened, so closing via X/Esc
   *  discards unsaved changes (fresh sketch -> removed; editing existing -> reverted) while
   *  clicking Done commits them cleanly. */
  initialDraftSnapshot: {
    hadInk: boolean;
    strokes: import("./strokes.ts").Stroke[];
    pastedImage?: import("./draft-storage.ts").PastedImage;
    pan: SessionSheet["pan"];
    zoom: number;
    tone: SessionSheet["tone"];
    size: SessionSheet["size"];
    grid: boolean;
  };
}

function drawingSessionKind(kind: PluginSessionKind): "teaching" | "practice" | null {
  if (kind === "teaching" || kind === "curriculum-architect") return "teaching";
  if (kind === "practice") return "practice";
  return null;
}

function occurrenceKeyForInput(input: PluginSessionViewInput): string {
  if (input.type === "answer" && input.revealed && input.available) return occurrenceKey(input.question.occurrence);
  if (input.type === "plugin-question-answer" && input.revealed && input.available) return occurrenceKey(input.question.occurrence);
  if (input.type === "thinking") return occurrenceKey(input.problem.occurrence);
  if (input.type === "plugin-problem-submission" && input.available) return occurrenceKey(input.problem.occurrence);
  return "";
}

function occurrenceKeyForTarget(target: PluginSubmissionTarget): string {
  if (target.type === "answer") return occurrenceKey(target.question.occurrence);
  if (target.type === "thinking" || target.type === "plugin-problem-submission") return occurrenceKey(target.problem.occurrence);
  if (target.type === "plugin-question-answer") return occurrenceKey(target.question.occurrence);
  return "";
}

export async function activate(ctx: PluginFrontendContext): Promise<() => void> {
  let disposed = false;
  let open: OpenPad | undefined;
  let current: Settings | undefined;
  let settings: PluginWidgetHandle<PluginSettingsSchema> | undefined;
  const cleanups: (() => void)[] = [];
  const paletteController = new AbortController();
  let appliedPalette = appPalette().key;
  const pageSessions = new Map<string, string>();
  const knownTargets = new Map<string, SessionAction["surfaceTarget"]>();
  const lastViewInputs = new Map<string, PluginSessionViewInput>();
  const draftOrigins = new Map<string, string>();
  const hydratedSessions = new Set<string>();
  const hydratingSessions = new Set<string>();
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function activeInk(): string {
    const mode = appPalette().mode;
    const configured = current ? (mode === "light" ? current.lightInkColor : current.darkInkColor) : "auto";
    return resolveConfiguredInk(configured, mode);
  }

  function activeSwatches() {
    return resolvePaletteSwatches(activeInk(), appPalette().mode);
  }

  function currentOccurrence(state: SessionSheet): string {
    const knownInput = lastViewInputs.get(state.id);
    if (knownInput) return occurrenceKeyForInput(knownInput);
    return [...state.seenPoses].at(-1) ?? "";
  }

  function toPersistedDraft(state: SessionSheet): PersistedDraft | undefined {
    const draft = state.draft;
    if (!draft || !draft.hasInk) return undefined;
    return {
      version: 1,
      occurrenceKey: currentOccurrence(state),
      strokes: draft.strokes,
      pan: state.pan,
      zoom: state.zoom,
      tone: state.tone,
      size: state.size,
      grid: state.grid,
      ...(draft.pastedImage ? { pastedImage: draft.pastedImage } : {}),
      ...(draft.reference ? { reference: draft.reference } : {}),
      updatedAt: Date.now(),
    };
  }

  function flushDraftSave(state: SessionSheet): void {
    const pendingTimer = saveTimers.get(state.id);
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer);
      saveTimers.delete(state.id);
    }
    if (disposed || ctx.signal.aborted || state.id.startsWith("draft:")) return;
    const payload = toPersistedDraft(state);
    if (payload) {
      void ctx.call("save-draft", { sessionId: state.id, draft: payload }).catch(() => {});
    } else if (hydratedSessions.has(state.id)) {
      void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
    }
  }

  function scheduleDraftSave(state: SessionSheet): void {
    if (disposed || ctx.signal.aborted || state.id.startsWith("draft:")) return;
    const existing = saveTimers.get(state.id);
    if (existing !== undefined) clearTimeout(existing);
    saveTimers.set(state.id, setTimeout(() => {
      saveTimers.delete(state.id);
      flushDraftSave(state);
    }, 350));
  }

  let lastHostSummary = "";
  function hostSummary(): string {
    let out = "";
    for (const s of sheets.sessions.values()) {
      const openSession = open?.session === s;
      out += `${s.id}:${s.draft ? 1 : 0}:${s.draft?.hasInk ? 1 : 0}:${sheets.pending(s) ? 1 : 0}:${s.seenPoses.size}:${openSession ? "o" : (s.draft?.revision ?? 0)}|`;
    }
    return out;
  }
  function refreshHostIfChanged(): void {
    const next = hostSummary();
    if (next === lastHostSummary) return;
    lastHostSummary = next;
    ctx.refreshActions();
    ctx.refreshSubmissions();
  }

  const sheets = new Sheets(
    () => {
      if (!disposed && !ctx.signal.aborted) {
        refreshHostIfChanged();
        if (current && !open && appPalette().key !== appliedPalette) {
          refreshPalette();
        }
        for (const state of sheets.sessions.values()) {
          if (!state.id.startsWith("draft:") && (state.draft?.hasInk || hydratedSessions.has(state.id))) {
            scheduleDraftSave(state);
          }
        }
      }
    },
    state => {
      if (open?.session === state) close(open);
      if (!state.id.startsWith("draft:")) {
        void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
      }
    },
    activeInk,
    activeSwatches,
  );

  function hydrateSession(sessionId: string, kind: SessionSheet["kind"], expectedOccurrence: string): void {
    if (disposed || ctx.signal.aborted || kind === "arena") return;
    if (hydratedSessions.has(sessionId) || hydratingSessions.has(sessionId)) return;
    hydratingSessions.add(sessionId);
    void (async () => {
      try {
        const raw = await ctx.call("load-draft", { sessionId });
        if (disposed || ctx.signal.aborted) return;
        hydratedSessions.add(sessionId);
        if (!raw) return;
        const saved = parsePersistedDraft(raw);
        if (saved.occurrenceKey && saved.occurrenceKey !== expectedOccurrence) {
          void ctx.call("delete-draft", { sessionId }).catch(() => {});
          return;
        }
        const state = sheets.session(sessionId, kind);
        if (!state.draft?.hasInk) {
          const palette = appPalette();
          draftOrigins.set(sessionId, saved.occurrenceKey ?? "");
          sheets.hydrate(state, saved, {
            backgroundColor: boardBackgroundColor(palette.mode),
            palette: palette.key,
            pixelRatio: typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 2,
          });
          if (open && open.session === state && !open.initialDraftSnapshot.hadInk) {
            open.initialDraftSnapshot = captureDraftSnapshot(state);
          }
        }
      } catch {
        hydratedSessions.add(sessionId);
      } finally {
        hydratingSessions.delete(sessionId);
      }
    })();
  }

  function captureDraftSnapshot(state: SessionSheet): OpenPad["initialDraftSnapshot"] {
    const draft = state.draft;
    const hadInk = Boolean(draft?.hasInk);
    return {
      hadInk,
      strokes: hadInk && draft ? draft.strokes.map(s => ({ ...s, points: s.points.map(p => ({ ...p })) })) : [],
      ...(hadInk && draft?.pastedImage ? { pastedImage: { ...draft.pastedImage } } : {}),
      pan: { ...state.pan },
      zoom: state.zoom,
      tone: state.tone,
      size: state.size,
      grid: state.grid,
    };
  }

  function restoreDraftSnapshot(state: SessionSheet, snap: OpenPad["initialDraftSnapshot"]): void {
    if (!snap.hadInk) {
      sheets.clearAll(state);
      return;
    }
    state.pan = { ...snap.pan };
    state.zoom = snap.zoom;
    state.tone = snap.tone;
    state.size = snap.size;
    state.grid = snap.grid;
    if (state.draft) {
      sheets.setPastedImage(state, snap.pastedImage ? { ...snap.pastedImage } : undefined);
      sheets.update(state, snap.strokes.map(s => ({ ...s, points: s.points.map(p => ({ ...p })) })), true);
    }
  }

  function close(pad: OpenPad, opts: { discard?: boolean } = {}): void {
    if (pad.closed) return;
    pad.closed = true;
    if (open === pad) open = undefined;
    if (pad.onCommitDraft) {
      if (opts.discard) {
        pad.mounted?.dispose();
        sheets.clearAll(pad.session);
        sheets.sessions.delete(pad.session.id);
      } else {
        pad.mounted?.flush();
        pad.mounted?.dispose();
        const captured = sheets.capture(pad.session);
        const onCommitDraft = pad.onCommitDraft;
        if (captured?.sendImage) {
          void exportSheet(captured, ctx.signal)
            .then(({ data }) => {
              const bin = atob(data);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const file = new File([bytes], `sketch-${Date.now().toString(36)}.png`, { type: "image/png" });
              onCommitDraft(file);
              sheets.clearAll(pad.session);
              sheets.sessions.delete(pad.session.id);
            })
            .catch((err) => {
              console.error("Drawing Pad draft export failed:", err);
              sheets.sessions.delete(pad.session.id);
            });
        } else {
          sheets.sessions.delete(pad.session.id);
        }
      }
      pad.controller.abort();
      pad.handle?.dispose();
      return;
    }
    if (opts.discard) {
      pad.mounted?.dispose();
      restoreDraftSnapshot(pad.session, pad.initialDraftSnapshot);
    } else {
      pad.mounted?.flush();
      pad.mounted?.dispose();
    }
    flushDraftSave(pad.session);
    pad.controller.abort();
    pad.handle?.dispose();
    sheets.dropUntouched(pad.session);
    if (!disposed && !ctx.signal.aborted) {
      refreshHostIfChanged();
    }
  }

  function mountSurface(
    surfaceTarget: SessionAction["surfaceTarget"],
    state: SessionSheet,
    viewInput: PluginSessionViewInput,
    onCommitDraft?: (file: File) => void,
  ): void {
    lastViewInputs.set(state.id, viewInput);
    const pad: OpenPad = {
      session: state,
      controller: new AbortController(),
      closed: false,
      ...(onCommitDraft ? { onCommitDraft } : {}),
      initialDraftSnapshot: captureDraftSnapshot(state),
    };
    open = pad;
    try {
      pad.handle = ctx.ui.openSurface(surfaceTarget, {
        title: "Drawing pad",
        background: "opaque",
        content(container, signal) {
          if (pad.closed || signal.aborted) return;
          const mounted = mountSheet(container, ctx, sheets, state, viewInput, signal, {
            onClose: () => close(pad, { discard: false }),
            configuredInk: () => (appPalette().mode === "light" ? current!.lightInkColor : current!.darkInkColor),
          });
          pad.mounted = mounted;
          return () => {
            mounted.dispose();
            queueMicrotask(() => {
              if (pad.mounted !== mounted) return;
              pad.mounted = undefined;
              close(pad, { discard: false });
            });
          };
        },
        onClose: () => close(pad, { discard: true }),
      }, { signal: pad.controller.signal });
      if (pad.closed) pad.handle.dispose();
    } catch (error) { close(pad, { discard: false }); throw error; }
  }

  function toggle(context: SessionAction): void {
    if (!context.view) throw new Error("This Chalk & Sky build does not expose the session view context required by Drawing Pad.");
    const kind = drawingSessionKind(context.kind);
    if (!kind) return;
    knownTargets.set(context.sessionId, context.surfaceTarget);
    const hadState = sheets.sessions.has(context.sessionId);
    const state = sheets.session(context.sessionId, kind);
    const wasOpen = open?.session === state;
    pageSessions.set(ctx.app.pathname(), state.id);
    lastViewInputs.set(state.id, context.view.input);
    sheets.observePoses(state, acceptedPoseKeys(context.view.messages), !hadState);
    if (wasOpen) { if (open?.session === state) close(open); return; }
    if (open) close(open);
    sheets.dropUntouched(state);
    draftOrigins.set(state.id, occurrenceKeyForInput(context.view.input));
    mountSurface(context.surfaceTarget, state, context.view.input);
    hydrateSession(state.id, state.kind, occurrenceKeyForInput(context.view.input));
  }

  function annotateFromImage(
    sessionId: string,
    kind: SessionSheet["kind"],
    dataUrl: string,
    onAdopted?: () => void,
    surfaceTarget?: SessionAction["surfaceTarget"],
  ): void {
    if (disposed || ctx.signal.aborted || kind === "arena") return;
    if (surfaceTarget) knownTargets.set(sessionId, surfaceTarget);
    const state = sheets.session(sessionId, kind);
    const knownInput = lastViewInputs.get(sessionId);
    if (!open || open.session !== state) {
      if (open) close(open);
      const syntheticInput: PluginSessionViewInput = knownInput ?? ({ type: "text", expanded: false, draft: { text: "" } } as unknown as PluginSessionViewInput);
      const targetRef = surfaceTarget ?? knownTargets.get(sessionId);
      if (targetRef) {
        mountSurface(targetRef, state, syntheticInput);
      } else {
        return;
      }
    }
    const img = new Image();
    img.src = dataUrl;
    void img.decode().then(() => {
      if (disposed || ctx.signal.aborted || !state.draft) return;
      const natW = img.naturalWidth || 320;
      const natH = img.naturalHeight || 240;
      const scale = Math.min(1, 520 / natW, 480 / natH);
      const width = Math.max(24, Math.round(natW * scale));
      const height = Math.max(24, Math.round(natH * scale));
      const refW = state.draft.reference ? state.draft.width || 420 : 0;
      sheets.setPastedImage(state, {
        dataUrl,
        width,
        height,
        x: refW > 0 ? Math.round(refW / 2 + 40) : Math.round(-width / 2),
        y: Math.round(-height / 2),
      });
      onAdopted?.();
    }).catch(() => {});
  }

  function openFromTarget(target: PluginSubmissionTarget): void {
    const kind = drawingSessionKind(target.sessionKind);
    if (disposed || ctx.signal.aborted || !kind) return;
    const state = sheets.session(target.sessionId, kind);
    if (open?.session === state) return;
    if (open) close(open);
    const knownInput = lastViewInputs.get(target.sessionId);
    const syntheticInput: PluginSessionViewInput = knownInput ?? (
      target.type === "thinking"
        ? { type: "thinking", problem: { statement: target.problem.statement }, draft: { thinking: "" }, expanded: true } as unknown as PluginSessionViewInput
        : target.type === "plugin-problem-submission"
          ? {
              type: "plugin-problem-submission",
              available: true,
              problem: target.problem,
              input: { statement: target.problem.statement },
              expanded: true,
              draft: { submission: { status: "empty" }, thinking: "" },
            } as unknown as PluginSessionViewInput
          : target.type === "answer"
            ? {
                type: "answer",
                revealed: true,
                available: true,
                question: target.question,
                expanded: true,
                draft: {},
              } as unknown as PluginSessionViewInput
            : { type: "text", expanded: false, draft: { text: "" } } as unknown as PluginSessionViewInput
    );
    // Preserve saved reference if present on hydrated draft
    if (!state.draft?.reference && knownInput) {
      const ref = referenceFor(knownInput);
      if (ref && state.draft) state.draft = { ...state.draft, reference: ref };
    }
    mountSurface(target.surfaceTarget, state, syntheticInput);
  }

  function openDraftSketch(context: DraftAction): void {
    const kind = drawingSessionKind(context.kind);
    if (!kind) return;
    const draftId = `draft:${context.draftKey}`;
    if (open?.session.id === draftId) {
      close(open, { discard: false });
      return;
    }
    if (open) close(open);
    const state = sheets.session(draftId, kind);
    const syntheticInput = { type: "text", expanded: false, draft: { text: "" } } as unknown as PluginSessionViewInput;
    mountSurface(context.surfaceTarget, state, syntheticInput, context.onAttachImage);
  }

  const DRAWING_SESSIONS: PluginSessionKind[] = ["teaching", "practice", "curriculum-architect"];

  const action: PluginAction = {
    id: "draw",
    icon: PEN,
    shortcut: { scope: { sessions: DRAWING_SESSIONS }, defaultBinding: "mod+shift+d" },
    get name() {
      const id = pageSessions.get(ctx.app.pathname());
      const state = id ? sheets.sessions.get(id) : undefined;
      return state && sheets.pending(state) ? "Draw (sketch ready)" : "Draw";
    },
    run(context) {
      if (context.surface === "session") toggle(context);
      else if (context.placement === "input-bar" && context.surface === "draft") openDraftSketch(context);
    },
  };

  function editingPad(context: PluginActionContext): MountedSheet | undefined {
    if (disposed || ctx.signal.aborted || !open || open.closed) return;
    if (context.surface === "session") {
      if (open.session.id !== context.sessionId || open.session.kind !== drawingSessionKind(context.kind)) return;
    } else if (context.surface === "app") {
      if (!open.session.id.startsWith("draft:")) return;
    } else {
      return;
    }
    const mounted = open.mounted;
    return mounted?.canUseEditingShortcuts() ? mounted : undefined;
  }

  const undoAction: PluginAction = {
    id: "undo",
    name: "Undo drawing",
    shortcut: { scope: { sessions: DRAWING_SESSIONS }, defaultBinding: "mod+z" },
    disabled: context => !editingPad(context)?.canUndo(),
    run(context) { editingPad(context)?.undo(); },
  };

  const redoAction: PluginAction = {
    id: "redo",
    name: "Redo drawing",
    shortcut: { scope: { sessions: DRAWING_SESSIONS }, defaultBinding: "mod+shift+z" },
    disabled: context => !editingPad(context)?.canRedo(),
    run(context) { editingPad(context)?.redo(); },
  };

  const toggleToolsAction: PluginAction = {
    id: "toggle-pen-eraser",
    name: "Toggle pen/eraser",
    shortcut: { scope: { sessions: DRAWING_SESSIONS }, defaultBinding: "mod+shift+e" },
    disabled: context => !editingPad(context),
    run(context) { editingPad(context)?.togglePenEraser(); },
  };

  const handAction: PluginAction = {
    id: "hand",
    name: "Hand",
    shortcut: { scope: { sessions: DRAWING_SESSIONS }, defaultBinding: "mod+shift+h" },
    disabled: context => !editingPad(context),
    run(context) { editingPad(context)?.selectHand(); },
  };

  const colorPresetsForMode = (mode: "dark" | "light") => [
    { value: "auto", label: "Auto (Student ink)", color: "var(--ink)" },
    { value: STUDENT_INK_PRESETS.cobalt[mode], label: STUDENT_INK_PRESETS.cobalt.name },
    { value: STUDENT_INK_PRESETS.plum[mode], label: STUDENT_INK_PRESETS.plum.name },
    { value: STUDENT_INK_PRESETS.ochre[mode], label: STUDENT_INK_PRESETS.ochre.name },
    { value: STUDENT_INK_PRESETS.teal[mode], label: STUDENT_INK_PRESETS.teal.name },
    { value: mode === "dark" ? "#ece8df" : "#26231e", label: mode === "dark" ? "Chalk white" : "Warm graphite" },
  ];

  const rows = (value: Settings): PluginSettingsSchema["rows"] => [
    ...([
      { key: "darkInkColor", label: "Dark mode ink color", mode: "dark" },
      { key: "lightInkColor", label: "Light mode ink color", mode: "light" },
    ] as const).map(({ key, label, mode }) => ({
      key,
      type: "color" as const,
      label,
      value: value[key],
      presets: colorPresetsForMode(mode),
      description: 'Follows your classroom Student ink by default, or pick a custom ink color.',
      validate: colorError,
      async onChange(color: string) { applySettings(await ctx.call("set-ink-color", { [key]: color })); },
    })),
    {
      key: "imageScale",
      type: "number",
      label: "Image scale",
      value: value.imageScale,
      min: 0,
      max: 100,
      unit: "%",
      description: "Export percentage (default 50%). Applied before the fixed 2000 × 2000 pixel cap.",
      validate: imageScaleError,
      async onChange(imageScale) { applySettings(await ctx.call("set-image-scale", { imageScale })); },
    },
  ];

  function refreshPalette(): void {
    if (disposed || ctx.signal.aborted || !current) return;
    const palette = appPalette();
    appliedPalette = palette.key;
    sheets.syncPalette(activeInk(), activeSwatches(), palette.key, boardBackgroundColor(palette.mode));
  }

  function applySettings(value: unknown): void {
    if (disposed || ctx.signal.aborted) return;
    const next = parseSettings(value);
    if (current && next.revision <= current.revision) return;
    current = next;
    sheets.setImageScale(next.imageScale);
    const palette = appPalette();
    appliedPalette = palette.key;
    sheets.setInkForPalette(activeInk(), palette.key, activeSwatches());
    if ([...sheets.sessions.values()].some(state => state.draft && state.draft.palette !== palette.key)) {
      refreshPalette();
    }
    if (settings) settings.update({ rows: rows(next) });
    else settings = ctx.registerSettings({ rows: rows(next) });
  }

  let settingsRead: Promise<void> = Promise.resolve();
  function refreshSettings(): Promise<void> {
    settingsRead = settingsRead.catch(() => {}).then(async () => {
      if (!disposed && !ctx.signal.aborted) applySettings(await ctx.call("get-settings"));
    });
    return settingsRead;
  }

  async function refreshPoses(state: SessionSheet, signal: AbortSignal): Promise<void> {
    const ticket = ++state.readTicket;
    const value = await abortable(ctx.call("get-session-poses", { sessionId: state.id }), signal);
    signal.throwIfAborted();
    if (disposed || sheets.sessions.get(state.id) !== state || ticket !== state.readTicket) return;
    sheets.observePoses(state, parsePoseResponse(value, state.id));
  }

  const report = (error: unknown) => {
    if (!disposed && !ctx.signal.aborted) console.error("Drawing Pad resync failed; retaining existing work.", error);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    paletteController.abort();
    for (const timer of saveTimers.values()) clearTimeout(timer);
    saveTimers.clear();
    if (open) close(open);
    for (const cleanup of cleanups.splice(0)) cleanup();
    settings?.dispose();
    sheets.dispose();
    pageSessions.clear();
    knownTargets.clear();
    lastViewInputs.clear();
    draftOrigins.clear();
    hydratedSessions.clear();
    hydratingSessions.clear();
  };

  ctx.cleanup(dispose);
  cleanups.push(ctx.onNotification(event => {
    if (event.pluginId === ctx.manifest.id && event.topic === "settings-changed") applySettings(event.data);
  }));
  cleanups.push(ctx.onAppEvent(event => {
    if (event.type !== "turn-settled" && event.type !== "record-changed") return;
    const state = sheets.sessions.get(event.chatId);
    if (state?.kind === "practice") void refreshPoses(state, ctx.signal).catch(report);
  }));
  cleanups.push(ctx.onResync(() => {
    void refreshSettings().catch(report);
    for (const state of sheets.sessions.values()) if (state.kind === "practice") void refreshPoses(state, ctx.signal).catch(report);
  }));
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(() => { refreshPalette(); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    cleanups.push(() => observer.disconnect());
  }

  try {
    await refreshSettings();
    if (disposed || ctx.signal.aborted) return dispose;
    cleanups.push(ctx.registerAction(action));
    cleanups.push(ctx.placeAction({
      id: "input-bar-draw",
      actionId: "draw",
      location: "input-bar",
      sessions: ["teaching", "practice", "curriculum-architect"],
      allowDraft: true,
    }));
    cleanups.push(ctx.registerImageAnnotator({
      id: "annotate-sketch",
      label: "Annotate on Drawing Pad",
      sessions: ["teaching", "practice", "curriculum-architect"],
      annotate: (request) => {
        const kind = drawingSessionKind(request.sessionKind);
        if (!kind) return;
        annotateFromImage(request.sessionId, kind, request.dataUrl, request.onAdopted, request.surfaceTarget);
      },
    }));
    cleanups.push(ctx.registerAction(undoAction));
    cleanups.push(ctx.registerAction(redoAction));
    cleanups.push(ctx.registerAction(toggleToolsAction));
    cleanups.push(ctx.registerAction(handAction));
    // Drawing Pad is surfaced inside the host input instrument trio (Attach · Draw · Mic)
    // across Composer, Question Dock, and Practice Dock — no longer stranded in the top bar.
    cleanups.push(ctx.registerSubmissionInterceptor({
      id: "drawing",
      priority: 0,
      hasPendingInput(target) {
        const kind = drawingSessionKind(target.sessionKind);
        if (!kind) return false;
        knownTargets.set(target.sessionId, target.surfaceTarget);
        if (!hydratedSessions.has(target.sessionId) && !hydratingSessions.has(target.sessionId)) {
          hydrateSession(target.sessionId, kind, occurrenceKeyForTarget(target));
        }
        const state = sheets.sessions.get(target.sessionId);
        if (!state || !sheets.pending(state)) return false;
        if (state.kind === "practice") {
          const origin = draftOrigins.get(state.id) ?? "";
          if (target.type === "text" && origin !== "") {
            // Never leak an unsubmitted sketch authored for a concluded/dismissed problem onto the text composer.
            sheets.clearAll(state);
            draftOrigins.delete(state.id);
            void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
            return false;
          }
          if (
            (target.type === "thinking" || target.type === "plugin-problem-submission") &&
            !state.seenPoses.has(occurrenceKey(target.problem.occurrence))
          ) {
            return false;
          }
        }
        return target.type === "text" || target.type === "thinking" || (target.type === "answer" && target.question.mode === "text");
      },
      pendingAttachment(target): PluginPendingAttachment | null {
        const kind = drawingSessionKind(target.sessionKind);
        if (!kind) return null;
        knownTargets.set(target.sessionId, target.surfaceTarget);
        if (!hydratedSessions.has(target.sessionId) && !hydratingSessions.has(target.sessionId)) {
          hydrateSession(target.sessionId, kind, occurrenceKeyForTarget(target));
        }
        if (
          target.type !== "text" &&
          target.type !== "thinking" &&
          target.type !== "answer" &&
          target.type !== "plugin-question-answer" &&
          target.type !== "plugin-problem-submission"
        ) return null;
        const state = sheets.sessions.get(target.sessionId);
        if (!state || !state.draft || !sheets.pending(state)) return null;
        if (state.kind === "practice") {
          const origin = draftOrigins.get(state.id) ?? "";
          if (target.type === "text" && origin !== "") {
            sheets.clearAll(state);
            draftOrigins.delete(state.id);
            void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
            return null;
          }
          if (
            (target.type === "thinking" || target.type === "plugin-problem-submission") &&
            !state.seenPoses.has(occurrenceKey(target.problem.occurrence))
          ) {
            return null;
          }
        }
        const hasStrokes = visibleStrokes(state.draft.strokes).length > 0;
        const label = state.draft.pastedImage && !hasStrokes ? "Image attached" : "Sketch attached";
        return {
          id: "sketch",
          label,
          thumbnailDataUrl: renderThumbnailDataUrl(state.draft),
          onOpen: () => openFromTarget(target),
          onRemove: () => {
            sheets.clearAll(state);
            draftOrigins.delete(state.id);
            void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
          },
        };
      },
      async intercept(input, context) {
        const state = sheets.sessions.get(context.sessionId);
        if (!state) return;
        context.signal.throwIfAborted();
        if (state.kind === "practice" && input.type === "text" && (draftOrigins.get(state.id) ?? "") !== "") {
          sheets.clearAll(state);
          draftOrigins.delete(state.id);
          void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
          return input;
        }
        if (open?.session === state) open.mounted?.flush();
        if (state.kind === "practice") {
          sheets.observePoses(state, acceptedPoseKeys(context.messages));
          await refreshPoses(state, context.signal);
        }
        refreshPalette();
        context.signal.throwIfAborted();
        const captured = sheets.capture(state);
        if (!captured) return;
        const ensureReference = async (draft: Draft, signal: AbortSignal) => {
          const rendered = await recolorReference(draft, ctx, signal);
          sheets.cacheBackground(state, draft.id, draft.palette ?? appliedPalette, rendered.background, rendered.backgroundColor);
          return rendered;
        };
        const result = captured.sendImage ? appendDrawing(input, await exportSheet(captured, context.signal, ensureReference)) : input;
        context.signal.throwIfAborted();
        if (state.draft?.id !== captured.draft.id) {
          throw new Error("The captured drawing sheet was reset. Review the current input and submit again.");
        }
        context.onAccepted(() => {
          if (!disposed && !ctx.signal.aborted) {
            sheets.accepted(captured);
            if (state.kind === "teaching") {
              void ctx.call("delete-draft", { sessionId: state.id }).catch(() => {});
            } else {
              scheduleDraftSave(state);
            }
          }
        });
        return result;
      },
    }));
  } catch (error) { dispose(); throw error; }
  return dispose;
}
