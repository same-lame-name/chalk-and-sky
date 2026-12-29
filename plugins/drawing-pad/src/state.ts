import { DEFAULT_DARK_INK_COLOR, DEFAULT_IMAGE_SCALE } from "./settings.ts";
import { clampZoom } from "./geometry.ts";
import type { PastedImage, PersistedDraft } from "./draft-storage.ts";
import type { Reference } from "./reference.ts";
import { endsInClear, inkSignature, visibleStrokes, type PenSize, type Stroke, type Tool } from "./strokes.ts";
import type { InkPaletteMap, InkTone } from "./theme.ts";

export interface Draft {
  id: number;
  revision: number;
  /** Export raster of the reference alone (lazily captured on submit); empty during live DOM rendering or on blank sheets. */
  background: string;
  backgroundPalette?: string;
  backgroundColor: string;
  /** Primary Student Ink paired with this draft. */
  color: string;
  /** Full classroom swatch map paired with `palette`. */
  colors?: InkPaletteMap;
  /** Original learner-visible content and the active palette key. */
  reference?: Reference;
  /** Optional learner-dropped or pasted image pinned in world coordinates beneath ink. */
  pastedImage?: PastedImage;
  palette?: string;
  width: number;
  height: number;
  pixelRatio: number;
  strokes: Stroke[];
  hasInk: boolean;
}

export interface SessionSheet {
  readonly id: string;
  readonly kind: "teaching" | "practice" | "arena";
  draft?: Draft;
  tool: Tool;
  tone: InkTone;
  size: PenSize;
  grid: boolean;
  promptHidden: boolean;
  pan: { x: number; y: number };
  zoom: number;
  redoStack: Stroke[];
  readonly seenPoses: Set<string>;
  sentSignature: string;
  readTicket: number;
}

export interface Capture {
  session: SessionSheet;
  draft: Draft;
  signature: string;
  color: string;
  colors?: InkPaletteMap;
  imageScale: number;
  sendImage: boolean;
}

function hasContent(strokes: readonly Stroke[], pastedImage?: PastedImage): boolean {
  return visibleStrokes(strokes).length > 0 || Boolean(pastedImage);
}

/** Window-owned in-memory sheet state synced cleanly with optional durable draft storage. */
export class Sheets {
  readonly sessions = new Map<string, SessionSheet>();
  color = DEFAULT_DARK_INK_COLOR;
  imageScale = DEFAULT_IMAGE_SCALE;
  private nextId = 0;
  private readonly listeners = new Set<() => void>();
  private readonly signatures = new WeakMap<Draft, string>();

  constructor(
    private readonly changed: () => void,
    private readonly newProblem: (session: SessionSheet) => void,
    private readonly currentColor: () => string = () => this.color,
    private readonly currentColors: () => InkPaletteMap | undefined = () => undefined,
  ) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private publish(contentChanged = true): void {
    if (contentChanged) this.changed();
    for (const listener of this.listeners) listener();
  }

  session(id: string, kind: SessionSheet["kind"]): SessionSheet {
    let state = this.sessions.get(id);
    if (!state) {
      state = {
        id, kind,
        tool: "pen", tone: "ink", size: "medium", grid: false, promptHidden: false,
        pan: { x: 0, y: 0 }, zoom: 1, redoStack: [],
        seenPoses: new Set(), sentSignature: "", readTicket: 0,
      };
      this.sessions.set(id, state);
    }
    if (state.kind !== kind) throw new Error("Drawing session kind changed.");
    return state;
  }

  setColor(color: string, colors?: InkPaletteMap): void {
    const colorsSame = !colors && [...this.sessions.values()].every(state => !state.draft || state.draft.color === color);
    if (this.color === color && colorsSame) return;
    this.color = color;
    for (const state of this.sessions.values()) {
      if (!state.draft) continue;
      if (state.draft.color !== color || colors) {
        state.draft = {
          ...state.draft,
          color,
          ...(colors ? { colors } : {}),
          revision: state.draft.revision + 1,
        };
      }
    }
    this.publish();
  }

  setInkForPalette(color: string, palette: string, colors?: InkPaletteMap): void {
    let changed = false;
    for (const state of this.sessions.values()) {
      if (state.draft?.palette === palette && state.draft.color !== color) {
        state.draft = {
          ...state.draft,
          color,
          ...(colors ? { colors } : {}),
          revision: state.draft.revision + 1,
        };
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  syncPalette(color: string, colors: InkPaletteMap, palette: string, backgroundColor: string): void {
    this.color = color;
    let changed = false;
    for (const state of this.sessions.values()) {
      const draft = state.draft;
      if (!draft) continue;
      const samePalette = draft.palette === palette;
      const sameColors = draft.color === color && draft.backgroundColor === backgroundColor &&
        draft.colors?.cobalt === colors.cobalt && draft.colors?.plum === colors.plum &&
        draft.colors?.ochre === colors.ochre && draft.colors?.teal === colors.teal &&
        draft.colors?.chalk === colors.chalk;
      if (samePalette && sameColors) continue;
      state.draft = {
        ...draft,
        color,
        colors,
        palette,
        backgroundColor,
        revision: draft.revision + 1,
      };
      changed = true;
    }
    if (changed) this.publish();
  }

  setPalette(
    color: string,
    palette: string,
    backgrounds: ReadonlyMap<SessionSheet, { id: number; background: string; backgroundColor: string }>,
    colors?: InkPaletteMap,
  ): void {
    const recolor = this.color !== color;
    let changed = recolor;
    this.color = color;
    for (const state of this.sessions.values()) {
      const draft = state.draft, background = backgrounds.get(state);
      if (!draft) continue;
      const repaint = background?.id === draft.id && draft.palette !== palette;
      if (repaint || (draft.palette === palette && draft.color !== color)) {
        state.draft = {
          ...draft,
          color,
          ...(colors ? { colors } : {}),
          ...(repaint ? {
            background: background.background,
            backgroundPalette: palette,
            backgroundColor: background.backgroundColor,
            palette,
          } : {}),
          revision: draft.revision + 1,
        };
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  cacheBackground(state: SessionSheet, draftId: number, palette: string, background: string, backgroundColor: string): void {
    const draft = state.draft;
    if (!draft || draft.id !== draftId || (draft.palette && draft.palette !== palette)) return;
    state.draft = { ...draft, background, backgroundPalette: palette, backgroundColor };
  }

  setImageScale(imageScale: number): void { this.imageScale = imageScale; }

  create(state: SessionSheet, sheet: Omit<Draft, "id" | "revision" | "strokes" | "hasInk" | "color">): Draft {
    const draft: Draft = {
      ...sheet,
      color: this.currentColor(),
      ...(sheet.colors ?? this.currentColors() ? { colors: sheet.colors ?? this.currentColors() } : {}),
      ...(sheet.background ? { backgroundPalette: sheet.palette } : {}),
      id: ++this.nextId,
      revision: 0,
      strokes: [],
      hasInk: Boolean(sheet.pastedImage),
    };
    state.draft = draft;
    state.pan = { x: 0, y: 0 };
    state.zoom = 1;
    state.redoStack = [];
    this.publish();
    return draft;
  }

  hydrate(
    state: SessionSheet,
    saved: PersistedDraft,
    meta: { backgroundColor: string; palette: string; pixelRatio: number },
  ): void {
    // Never overwrite ink drawn while load-draft was in flight
    if (state.draft?.hasInk) return;
    const reference = state.draft?.reference ?? saved.reference;
    const width = state.draft?.width ?? (reference ? 420 : 0);
    const height = state.draft?.height ?? (reference ? 240 : 0);
    const draft: Draft = {
      id: state.draft?.id ?? ++this.nextId,
      revision: (state.draft?.revision ?? 0) + 1,
      background: "",
      backgroundColor: meta.backgroundColor,
      color: this.currentColor(),
      ...(this.currentColors() ? { colors: this.currentColors() } : {}),
      ...(reference ? { reference } : {}),
      ...(saved.pastedImage ? { pastedImage: saved.pastedImage } : {}),
      palette: meta.palette,
      width,
      height,
      pixelRatio: meta.pixelRatio,
      strokes: saved.strokes,
      hasInk: hasContent(saved.strokes, saved.pastedImage),
    };
    state.draft = draft;
    state.pan = saved.pan;
    state.zoom = clampZoom(saved.zoom);
    state.tone = saved.tone;
    state.size = saved.size;
    state.grid = saved.grid;
    state.redoStack = [];
    this.publish();
  }

  setDimensions(state: SessionSheet, width: number, height: number, pixelRatio: number): void {
    const draft = state.draft;
    if (!draft) return;
    if (Math.abs(draft.width - width) < 0.5 && Math.abs(draft.height - height) < 0.5 && draft.pixelRatio === pixelRatio) return;
    state.draft = { ...draft, width, height, pixelRatio };
  }

  setPastedImage(state: SessionSheet, pastedImage: PastedImage | undefined): void {
    if (!state.draft) return;
    state.draft = {
      ...state.draft,
      revision: state.draft.revision + 1,
      ...(pastedImage ? { pastedImage } : { pastedImage: undefined }),
      hasInk: hasContent(state.draft.strokes, pastedImage),
    };
    this.publish();
  }

  update(state: SessionSheet, strokes: Stroke[], clearRedo = true): void {
    if (!state.draft) return;
    if (clearRedo) state.redoStack = [];
    state.draft = {
      ...state.draft,
      revision: state.draft.revision + 1,
      strokes,
      hasInk: hasContent(strokes, state.draft.pastedImage),
    };
    this.publish();
  }

  setTool(state: SessionSheet, tool: Tool): void { state.tool = tool; this.publish(false); }
  setTone(state: SessionSheet, tone: InkTone): void { state.tone = tone; if (state.tool === "hand") state.tool = "pen"; this.publish(false); }
  setSize(state: SessionSheet, size: PenSize): void { state.size = size; if (state.tool !== "pen") state.tool = "pen"; this.publish(false); }
  toggleGrid(state: SessionSheet): void { state.grid = !state.grid; this.publish(false); }
  togglePromptHidden(state: SessionSheet): void { state.promptHidden = !state.promptHidden; this.publish(false); }

  setPan(state: SessionSheet, pan: SessionSheet["pan"]): void { state.pan = pan; this.publish(false); }
  setCamera(state: SessionSheet, pan: SessionSheet["pan"], zoom: number): void {
    state.pan = pan;
    state.zoom = clampZoom(zoom);
    this.publish(false);
  }
  resetView(state: SessionSheet): void {
    state.pan = { x: 0, y: 0 };
    state.zoom = 1;
    this.publish(false);
  }

  canUndo(state: SessionSheet): boolean { return !!state.draft?.strokes.length; }
  canRedo(state: SessionSheet): boolean { return state.redoStack.length > 0; }
  canClear(state: SessionSheet): boolean {
    return !!state.draft && !endsInClear(state.draft.strokes) && visibleStrokes(state.draft.strokes).length > 0;
  }

  undo(state: SessionSheet): void {
    if (!state.draft?.strokes.length) return;
    const popped = state.draft.strokes[state.draft.strokes.length - 1]!;
    state.redoStack = [...state.redoStack, popped];
    this.update(state, state.draft.strokes.slice(0, -1), false);
  }

  redo(state: SessionSheet): void {
    if (!state.draft || !state.redoStack.length) return;
    const next = state.redoStack[state.redoStack.length - 1]!;
    state.redoStack = state.redoStack.slice(0, -1);
    this.update(state, [...state.draft.strokes, next], false);
  }

  /** Undoable clear on canvas: appends a `"clear"` marker so Mod+Z restores accidental wipes. */
  clear(state: SessionSheet): void {
    if (!this.canClear(state)) return;
    this.update(state, [...state.draft!.strokes, { tool: "clear", points: [] }], true);
  }

  /** Removes both strokes and any pasted image immediately (e.g. clicking Remove on attachment chip). */
  clearAll(state: SessionSheet): void {
    if (!state.draft || !state.draft.hasInk) return;
    state.redoStack = [];
    state.draft = {
      ...state.draft,
      revision: state.draft.revision + 1,
      strokes: [],
      pastedImage: undefined,
      hasInk: false,
    };
    this.publish();
  }

  /** A sheet left empty or explicitly cleared (with no pasted image) is dropped, so reopening captures a fresh reference. */
  dropUntouched(state: SessionSheet): void {
    if (state.draft && (!state.draft.strokes.length || endsInClear(state.draft.strokes)) && !state.draft.pastedImage) {
      state.draft = undefined;
      state.redoStack = [];
      this.publish();
    }
  }

  signature(state: SessionSheet): string {
    const draft = state.draft;
    if (!draft?.hasInk) return "";
    const cached = this.signatures.get(draft);
    if (cached !== undefined) return cached;
    const ink = inkSignature(draft.strokes, draft.colors ?? draft.color, draft.pastedImage);
    const signature = ink ? `${draft.id}:${draft.palette ?? ""}:${ink}` : "";
    this.signatures.set(draft, signature);
    return signature;
  }

  pending(state: SessionSheet): boolean {
    const signature = this.signature(state);
    return !!signature && (state.kind !== "practice" || signature !== state.sentSignature);
  }

  capture(state: SessionSheet): Capture | undefined {
    const draft = state.draft;
    if (!draft) return undefined;
    const signature = this.signature(state);
    return {
      session: state,
      draft,
      color: draft.color,
      ...(draft.colors ? { colors: draft.colors } : {}),
      imageScale: this.imageScale,
      signature,
      sendImage: !!signature && (state.kind !== "practice" || signature !== state.sentSignature),
    };
  }

  accepted(captured: Capture): void {
    const state = captured.session;
    if (state.draft?.id !== captured.draft.id) return;
    if (state.kind === "practice") {
      if (captured.sendImage) { state.sentSignature = captured.signature; this.publish(); }
      return;
    }
    if (state.draft.revision === captured.draft.revision) {
      this.clearAll(state);
    }
  }

  observePoses(state: SessionSheet, poses: readonly string[], baseline = false): boolean {
    if (state.kind !== "practice") return false;
    const latest = poses.at(-1);
    const newLatest = latest !== undefined && !state.seenPoses.has(latest);
    for (const pose of poses) state.seenPoses.add(pose);
    if (!newLatest || baseline) return false;
    state.draft = undefined;
    state.sentSignature = "";
    state.tool = "pen";
    state.pan = { x: 0, y: 0 };
    state.zoom = 1;
    state.promptHidden = false;
    state.redoStack = [];
    this.newProblem(state);
    this.publish();
    return true;
  }

  dispose(): void {
    this.sessions.clear();
    this.listeners.clear();
  }
}
