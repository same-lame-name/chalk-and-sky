import { PEN, HIGHLIGHTER, ERASER, HAND, UNDO, REDO, TRASH, GRID, EYE, EYE_OFF, ZOOM_IN, ZOOM_OUT, IMAGE_PLUS } from "./icons.ts";
import { MAX_ZOOM, MIN_ZOOM } from "./geometry.ts";
import type { PenSize } from "./strokes.ts";
import type { SessionSheet, Sheets } from "./state.ts";
import { orderedSwatchTones, resolvePaletteSwatches, SWATCH_LABELS, type InkTone } from "./theme.ts";

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const platform = uaData?.platform ?? navigator.platform ?? navigator.userAgent ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function formatDrawingPadShortcut(action: "undo" | "redo"): string {
  const mac = isMacPlatform();
  if (action === "undo") return mac ? "Undo (⌘Z)" : "Undo (Ctrl+Z)";
  return mac ? "Redo (⌘⇧Z)" : "Redo (Ctrl+Shift+Z)";
}

const SIZE_META: readonly { size: PenSize; label: string }[] = [
  { size: "fine", label: "Fine pen" },
  { size: "medium", label: "Medium pen" },
  { size: "highlighter", label: "Highlighter" },
];

export const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_WORLD_IMAGE_W = 520;
export const MAX_WORLD_IMAGE_H = 480;

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read image."));
    reader.readAsDataURL(file);
  });
}

export interface SheetDom {
  root: HTMLDivElement;
  viewport: HTMLDivElement;
  gridEl: HTMLDivElement;
  referenceLayer: HTMLDivElement;
  pastedImgEl: HTMLImageElement;
  settledCanvas: HTMLCanvasElement;
  activeCanvas: HTMLCanvasElement;
  dropOverlay: HTMLDivElement;
  topLeft: HTMLDivElement;
  promptToggleBtn: HTMLButtonElement;
  removeImgBtn: HTMLButtonElement;
  statusPill: HTMLDivElement;
  statusLabel: HTMLSpanElement;
  doneBtn: HTMLButtonElement;
  toolbar: HTMLDivElement;
  penBtn: HTMLButtonElement;
  eraserBtn: HTMLButtonElement;
  handBtn: HTMLButtonElement;
  swatchBtns: Map<InkTone, HTMLButtonElement>;
  weightBtns: Map<PenSize, HTMLButtonElement>;
  undoBtn: HTMLButtonElement;
  redoBtn: HTMLButtonElement;
  gridBtn: HTMLButtonElement;
  attachInput: HTMLInputElement;
  clearBtn: HTMLButtonElement;
  zoomOutBtn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  zoomInBtn: HTMLButtonElement;
  resetTextEl: HTMLSpanElement;
  syncSwatches(primaryInk: string): void;
  syncChrome(opts: {
    state: SessionSheet;
    tool: SessionSheet["tool"];
    panDragging: boolean;
    pointerActive: boolean;
    sheets: Sheets;
  }): void;
}

export function buildSheetDom(
  sheets: Sheets,
  state: SessionSheet,
  actions: {
    onUndo(): void;
    onRedo(): void;
    onClear(): void;
    onZoomOut(): void;
    onZoomIn(): void;
  },
): SheetDom {
  const root = document.createElement("div");
  root.className = "drawing-pad-root";
  root.dataset.fileDropOwner = "drawing-pad";

  const viewport = document.createElement("div");
  viewport.className = "drawing-pad-viewport";
  viewport.tabIndex = -1;
  viewport.dataset.pluginInitialFocus = "";
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-label", "Drawing sheet");

  const gridEl = document.createElement("div");
  gridEl.className = "drawing-pad-grid";
  gridEl.setAttribute("aria-hidden", "true");

  const referenceLayer = document.createElement("div");
  referenceLayer.className = "drawing-pad-reference drawing-pad-reference-layer";
  referenceLayer.setAttribute("aria-hidden", "true");

  const pastedImgEl = document.createElement("img");
  pastedImgEl.className = "drawing-pad-pasted-image";
  pastedImgEl.alt = "Attached reference image";
  pastedImgEl.draggable = false;
  pastedImgEl.hidden = true;

  const settledCanvas = document.createElement("canvas");
  settledCanvas.className = "drawing-pad-ink drawing-pad-settled";
  settledCanvas.setAttribute("aria-hidden", "true");

  const activeCanvas = document.createElement("canvas");
  activeCanvas.className = "drawing-pad-ink drawing-pad-active";
  activeCanvas.setAttribute("aria-label", "Draw with mouse or stylus; hold Space or right-drag to pan, Ctrl+scroll to zoom, paste or drop an image to sketch on top");

  viewport.append(gridEl, referenceLayer, pastedImgEl, settledCanvas, activeCanvas);

  const dropOverlay = document.createElement("div");
  dropOverlay.className = "drawing-pad-drop-overlay";
  dropOverlay.hidden = true;
  const dropPill = document.createElement("div");
  dropPill.className = "drawing-pad-drop-pill";
  dropPill.textContent = "Drop image to sketch over it";
  dropOverlay.append(dropPill);

  const topLeft = document.createElement("div");
  topLeft.className = "drawing-pad-top-left";
  const statusPill = document.createElement("div");
  statusPill.className = "drawing-pad-closure-status";
  statusPill.setAttribute("role", "status");
  const statusDot = document.createElement("span");
  statusDot.className = "drawing-pad-status-dot";
  const statusLabel = document.createElement("span");
  statusPill.append(statusDot, statusLabel);

  const promptToggleBtn = document.createElement("button");
  promptToggleBtn.type = "button";
  promptToggleBtn.className = "drawing-pad-chip";
  promptToggleBtn.setAttribute("data-testid", "drawing-pad-toggle-prompt");

  const removeImgBtn = document.createElement("button");
  removeImgBtn.type = "button";
  removeImgBtn.className = "drawing-pad-chip";
  removeImgBtn.setAttribute("data-testid", "drawing-pad-remove-image");
  removeImgBtn.innerHTML = `<span class="drawing-pad-chip-icon">${TRASH}</span><span>Remove image</span>`;
  removeImgBtn.title = "Remove pasted image";
  topLeft.append(statusPill, promptToggleBtn, removeImgBtn);

  const closure = document.createElement("div");
  closure.className = "drawing-pad-closure";
  const doneBtn = document.createElement("button");
  doneBtn.type = "button";
  doneBtn.className = "drawing-pad-done";
  doneBtn.setAttribute("data-testid", "drawing-pad-done");
  doneBtn.textContent = "Done";
  doneBtn.title = "Keep sketch and return";
  closure.append(doneBtn);

  const toolbar = document.createElement("div");
  toolbar.className = "drawing-pad-tools";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("data-testid", "drawing-pad-toolbar");

  const makeIconBtn = (label: string, svg: string, onClick: () => void, testId?: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "drawing-pad-btn";
    btn.setAttribute("aria-label", label);
    btn.title = label;
    if (testId) btn.setAttribute("data-testid", testId);
    btn.innerHTML = svg;
    btn.addEventListener("click", onClick);
    toolbar.append(btn);
    return btn;
  };
  const makeDivider = () => {
    const sep = document.createElement("span");
    sep.className = "drawing-pad-divider";
    sep.setAttribute("aria-hidden", "true");
    toolbar.append(sep);
  };

  const penBtn = makeIconBtn("Pen (P)", PEN, () => sheets.setTool(state, "pen"), "drawing-pad-tool-pen");
  const eraserBtn = makeIconBtn("Eraser (E)", ERASER, () => sheets.setTool(state, "eraser"), "drawing-pad-tool-eraser");
  const handBtn = makeIconBtn("Hand (H)", HAND, () => sheets.setTool(state, "hand"), "drawing-pad-tool-hand");
  makeDivider();

  const swatchGroup = document.createElement("div");
  swatchGroup.className = "drawing-pad-group";
  swatchGroup.setAttribute("role", "group");
  swatchGroup.setAttribute("aria-label", "Student ink colors");
  let swatchTones: readonly InkTone[] = [];
  const swatchBtns = new Map<InkTone, HTMLButtonElement>();
  toolbar.append(swatchGroup);
  makeDivider();

  const syncSwatches = (primaryInk: string) => {
    const nextTones = orderedSwatchTones(primaryInk);
    if (nextTones.length === swatchTones.length && nextTones.every((t, i) => swatchTones[i] === t)) return;
    swatchTones = nextTones;
    swatchGroup.replaceChildren();
    swatchBtns.clear();
    for (const tone of nextTones) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "drawing-pad-swatch";
      btn.setAttribute("aria-label", SWATCH_LABELS[tone]);
      btn.title = SWATCH_LABELS[tone];
      btn.dataset.tone = tone;
      btn.setAttribute("data-testid", `drawing-pad-swatch-${tone}`);
      const dot = document.createElement("span");
      dot.className = "drawing-pad-swatch-dot";
      btn.append(dot);
      btn.addEventListener("click", () => sheets.setTone(state, tone));
      swatchGroup.append(btn);
      swatchBtns.set(tone, btn);
    }
  };

  const weightGroup = document.createElement("div");
  weightGroup.className = "drawing-pad-group";
  weightGroup.setAttribute("role", "group");
  weightGroup.setAttribute("aria-label", "Stroke weight");
  const weightBtns = new Map<PenSize, HTMLButtonElement>();
  for (const { size, label } of SIZE_META) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "drawing-pad-btn drawing-pad-weight";
    btn.setAttribute("aria-label", label);
    btn.title = label;
    btn.dataset.size = size;
    btn.setAttribute("data-testid", `drawing-pad-size-${size}`);
    if (size === "highlighter") {
      btn.innerHTML = HIGHLIGHTER;
    } else {
      const dot = document.createElement("span");
      dot.className = `drawing-pad-weight-dot drawing-pad-weight-${size}`;
      btn.append(dot);
    }
    btn.addEventListener("click", () => sheets.setSize(state, size));
    weightGroup.append(btn);
    weightBtns.set(size, btn);
  }
  toolbar.append(weightGroup);
  makeDivider();

  const undoBtn = makeIconBtn(formatDrawingPadShortcut("undo"), UNDO, actions.onUndo, "drawing-pad-undo");
  const redoBtn = makeIconBtn(formatDrawingPadShortcut("redo"), REDO, actions.onRedo, "drawing-pad-redo");
  const gridBtn = makeIconBtn("Dot grid (G)", GRID, () => sheets.toggleGrid(state), "drawing-pad-grid-toggle");
  const attachInput = document.createElement("input");
  attachInput.type = "file";
  attachInput.accept = "image/png,image/jpeg,image/webp,image/gif";
  attachInput.hidden = true;
  attachInput.setAttribute("data-testid", "drawing-pad-attach-input");
  makeIconBtn("Attach image", IMAGE_PLUS, () => attachInput.click(), "drawing-pad-attach-image");
  toolbar.append(attachInput);
  const clearBtn = makeIconBtn("Clear ink (undoable)", TRASH, actions.onClear, "drawing-pad-clear");

  // Isolate viewport camera controls in a unified bottom-right [ - | 100% | + ]
  // capsule matching Your Sky and AssetFocusStage, keeping the centered Desk Pill bolted.
  const cameraPill = document.createElement("div");
  cameraPill.className = "drawing-pad-camera";
  cameraPill.setAttribute("role", "group");
  cameraPill.setAttribute("aria-label", "Canvas zoom");
  cameraPill.setAttribute("data-testid", "drawing-pad-camera");
  cameraPill.dataset.visible = "true";

  const zoomOutBtn = document.createElement("button");
  zoomOutBtn.type = "button";
  zoomOutBtn.className = "drawing-pad-cam-btn";
  zoomOutBtn.setAttribute("data-testid", "drawing-pad-zoom-out");
  zoomOutBtn.setAttribute("aria-label", "Zoom out (-)");
  zoomOutBtn.title = "Zoom out (-)";
  zoomOutBtn.innerHTML = ZOOM_OUT;
  zoomOutBtn.addEventListener("click", actions.onZoomOut);

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "drawing-pad-reset";
  resetBtn.setAttribute("data-testid", "drawing-pad-reset-view");
  resetBtn.setAttribute("aria-label", "Reset camera view (0)");
  resetBtn.title = "Reset camera view (0)";
  const resetTextEl = document.createElement("span");
  resetTextEl.className = "drawing-pad-reset-text";
  resetTextEl.textContent = "100%";
  resetBtn.append(resetTextEl);
  resetBtn.addEventListener("click", () => sheets.resetView(state));

  const zoomInBtn = document.createElement("button");
  zoomInBtn.type = "button";
  zoomInBtn.className = "drawing-pad-cam-btn";
  zoomInBtn.setAttribute("data-testid", "drawing-pad-zoom-in");
  zoomInBtn.setAttribute("aria-label", "Zoom in (+)");
  zoomInBtn.title = "Zoom in (+)";
  zoomInBtn.innerHTML = ZOOM_IN;
  zoomInBtn.addEventListener("click", actions.onZoomIn);

  cameraPill.append(zoomOutBtn, resetBtn, zoomInBtn);

  root.append(viewport, topLeft, closure, toolbar, cameraPill, dropOverlay);

  let lastPromptHidden: boolean | undefined;

  const syncChrome: SheetDom["syncChrome"] = ({ state: current, tool, panDragging, pointerActive, sheets: sheetStore }) => {
    const draft = current.draft;
    if (draft) syncSwatches(draft.color);
    toolbar.setAttribute("aria-label", `Drawing tools. ${tool === "pen" ? "Pen" : tool === "eraser" ? "Eraser" : "Hand"} selected.`);
    penBtn.setAttribute("data-active", String(tool === "pen"));
    eraserBtn.setAttribute("data-active", String(tool === "eraser"));
    handBtn.setAttribute("data-active", String(tool === "hand"));

    for (const [tone, btn] of swatchBtns) {
      btn.setAttribute("data-active", String(current.tone === tone));
      const dot = btn.firstElementChild as HTMLElement | null;
      if (dot && draft) {
        const swatchMap = draft.colors ?? resolvePaletteSwatches(draft.color);
        dot.style.backgroundColor = swatchMap[tone];
      }
    }
    for (const [size, btn] of weightBtns) {
      btn.setAttribute("data-active", String(current.size === size));
    }

    const setDisabledSteady = (btn: HTMLButtonElement, disabled: boolean) => {
      if (disabled && document.activeElement === btn) viewport.focus({ preventScroll: true });
      btn.disabled = disabled;
    };
    setDisabledSteady(undoBtn, pointerActive || !sheetStore.canUndo(current));
    setDisabledSteady(redoBtn, pointerActive || !sheetStore.canRedo(current));
    setDisabledSteady(clearBtn, pointerActive || !sheetStore.canClear(current));
    gridBtn.setAttribute("data-active", String(current.grid));

    const moved = current.pan.x !== 0 || current.pan.y !== 0 || Math.abs(current.zoom - 1) > 0.01;
    cameraPill.dataset.visible = "true";
    cameraPill.dataset.moved = String(moved);
    setDisabledSteady(zoomOutBtn, current.zoom <= MIN_ZOOM + 0.001);
    setDisabledSteady(zoomInBtn, current.zoom >= MAX_ZOOM - 0.001);
    setDisabledSteady(resetBtn, !moved);
    resetTextEl.textContent = `${Math.round(current.zoom * 100)}%`;

    const hasRef = Boolean(draft?.reference);
    const hasImg = Boolean(draft?.pastedImage);
    topLeft.hidden = false;
    promptToggleBtn.hidden = !hasRef;
    removeImgBtn.hidden = !hasImg;
    if (lastPromptHidden !== current.promptHidden) {
      lastPromptHidden = current.promptHidden;
      promptToggleBtn.innerHTML = `<span class="drawing-pad-chip-icon">${current.promptHidden ? EYE : EYE_OFF}</span><span>${current.promptHidden ? "Show prompt" : "Hide prompt"}</span>`;
      promptToggleBtn.title = current.promptHidden ? "Show question reference (R)" : "Hide question reference (R)";
    }

    const hasInk = Boolean(draft?.hasInk);
    statusPill.dataset.hasInk = String(hasInk);
    statusLabel.textContent = hasInk ? "Click Done to attach" : "Sketch pad";
    activeCanvas.style.cursor = panDragging ? "grabbing" : tool === "hand" ? "grab" : tool === "eraser" ? "none" : "crosshair";
  };

  return {
    root,
    viewport,
    gridEl,
    referenceLayer,
    pastedImgEl,
    settledCanvas,
    activeCanvas,
    dropOverlay,
    topLeft,
    promptToggleBtn,
    removeImgBtn,
    statusPill,
    statusLabel,
    doneBtn,
    toolbar,
    penBtn,
    eraserBtn,
    handBtn,
    swatchBtns,
    weightBtns,
    undoBtn,
    redoBtn,
    gridBtn,
    attachInput,
    clearBtn,
    zoomOutBtn,
    resetBtn,
    zoomInBtn,
    resetTextEl,
    syncSwatches,
    syncChrome,
  };
}
