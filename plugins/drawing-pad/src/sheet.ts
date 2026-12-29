import type { PluginFrontendContext, PluginSessionViewInput } from "learnharness-plugin-api";
import type { PastedImage } from "./draft-storage.ts";
import { referenceFor, mountReference, fitReferenceOverflow } from "./reference.ts";
import { clampZoom, viewOrigin, worldToScreen, zoomCameraAround } from "./geometry.ts";
import {
  paintInk,
  paintStroke,
  paintVisibleStrokes,
  segmentTouchesStroke,
  shouldAppendPoint,
  visibleStrokes,
  type Point,
  type Stroke,
} from "./strokes.ts";
import type { Draft, SessionSheet, Sheets } from "./state.ts";
import {
  appPalette,
  boardBackgroundColor,
  resolveConfiguredInk,
  resolvePaletteSwatches,
} from "./theme.ts";
import {
  ACCEPTED_IMAGE_TYPES,
  buildSheetDom,
  MAX_IMAGE_BYTES,
  MAX_WORLD_IMAGE_H,
  MAX_WORLD_IMAGE_W,
  readFileAsDataUrl,
} from "./sheet-toolbar.ts";

export interface MountedSheet {
  flush(): void;
  dispose(): void;
  canUseEditingShortcuts(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  togglePenEraser(): void;
  selectHand(): void;
}

export interface MountSheetOptions {
  onClose?: () => void;
  configuredInk?: () => string;
}

export function mountSheet(
  container: HTMLElement,
  ctx: PluginFrontendContext,
  sheets: Sheets,
  state: SessionSheet,
  input: PluginSessionViewInput,
  signal: AbortSignal,
  options: MountSheetOptions = {},
): MountedSheet {
  let disposed = false;
  let active: Stroke | undefined;
  let activeDraftId: number | undefined;
  let pointerId: number | undefined;
  let panDrag: { x: number; y: number; pan: SessionSheet["pan"]; rightButton: boolean } | undefined;
  let spacePanning = false;
  let dragDepth = 0;
  let cursorPoint: { x: number; y: number } | undefined;
  let wheelSettleTimer: ReturnType<typeof setTimeout> | undefined;
  let activeRaf: number | undefined;
  let eraserRaf: number | undefined;
  let renderRaf: number | undefined;
  let referenceMount: ReturnType<typeof mountReference> | undefined;
  let refFitRaf: number | undefined;
  let mountedDraftId: number | undefined;
  let cachedCanvasRect: DOMRect | undefined;
  let activeCanvasDirty = false;
  let eraseCandidates: Stroke[] | undefined;
  let erasedDuringGesture: Set<Stroke> | undefined;
  let eraseDirty = false;
  let settledState:
    | { revision: number; width: number; height: number; pixelRatio: number; palette: string; originX: number; originY: number; zoom: number }
    | undefined;

  const editable = () => !disposed && !signal.aborted && !!state.draft && pointerId === undefined;
  const canUndo = () => editable() && sheets.canUndo(state);
  const canRedo = () => editable() && sheets.canRedo(state);
  const undoHistory = () => { if (canUndo()) sheets.undo(state); };
  const redoHistory = () => { if (canRedo()) sheets.redo(state); };
  const togglePenEraser = () => { if (editable()) sheets.setTool(state, state.tool === "pen" ? "eraser" : "pen"); };
  const selectHand = () => { if (editable()) sheets.setTool(state, "hand"); };
  const effectiveTool = (): SessionSheet["tool"] => (spacePanning ? "hand" : state.tool);

  let zoomBy: (factor: number) => void = () => {};

  const dom = buildSheetDom(sheets, state, {
    onUndo: undoHistory,
    onRedo: redoHistory,
    onClear: () => { if (pointerId === undefined && sheets.canClear(state)) sheets.clear(state); },
    onZoomOut: () => zoomBy(1 / 1.25),
    onZoomIn: () => zoomBy(1.25),
  });
  const { root, viewport, gridEl, referenceLayer, pastedImgEl, settledCanvas, activeCanvas, dropOverlay, promptToggleBtn, removeImgBtn, doneBtn, toolbar, attachInput } = dom;
  const activeCanvasCtx = activeCanvas.getContext("2d");
  container.append(root);

  const canUseEditingShortcuts = () => {
    if (!editable()) return false;
    const focused = document.activeElement;
    return focused instanceof HTMLElement && root.contains(focused) && !focused.isContentEditable &&
      !focused.closest('input,textarea,select,[role="textbox"],[role="combobox"]');
  };

  if (!state.draft) {
    const palette = appPalette();
    const primaryInk = options.configuredInk
      ? resolveConfiguredInk(options.configuredInk(), palette.mode)
      : sheets.color;
    const swatches = resolvePaletteSwatches(primaryInk, palette.mode);
    const content = referenceFor(input);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    sheets.create(state, {
      background: "",
      backgroundColor: boardBackgroundColor(palette.mode),
      width: 0,
      height: 0,
      pixelRatio,
      palette: palette.key,
      colors: swatches,
      ...(content ? { reference: content } : {}),
    });
  }

  const showNotice = (msg: string) => {
    window.dispatchEvent(new CustomEvent("lh:file-action-notice", { detail: { message: msg } }));
  };

  const scheduleRefFit = () => {
    if (refFitRaf !== undefined || disposed) return;
    refFitRaf = requestAnimationFrame(() => {
      refFitRaf = undefined;
      if (disposed || !state.draft?.reference) return;
      fitReferenceOverflow(referenceLayer);
      const w = referenceLayer.offsetWidth, h = referenceLayer.offsetHeight;
      if (w > 0 && h > 0) {
        const prevW = state.draft.width, prevH = state.draft.height;
        sheets.setDimensions(state, w, h, Math.min(window.devicePixelRatio || 1, 2));
        if (Math.abs(prevW - w) >= 0.5 || Math.abs(prevH - h) >= 0.5) scheduleRender();
      }
    });
  };

  const syncReferenceMount = () => {
    const draft = state.draft;
    const nextId = draft?.reference ? draft.id : undefined;
    if (mountedDraftId === nextId) return;
    referenceMount?.dispose();
    referenceMount = undefined;
    mountedDraftId = nextId;
    if (draft?.reference) {
      referenceMount = mountReference(referenceLayer, ctx, draft.reference, signal);
      fitReferenceOverflow(referenceLayer);
      scheduleRefFit();
      const w = referenceLayer.offsetWidth, h = referenceLayer.offsetHeight;
      if (w > 0 && h > 0) sheets.setDimensions(state, w, h, Math.min(window.devicePixelRatio || 1, 2));
    }
  };

  const refMutationObserver = new MutationObserver(() => {
    if (!disposed && state.draft?.reference) scheduleRefFit();
  });
  refMutationObserver.observe(referenceLayer, { subtree: true, childList: true });

  const refObserver = new ResizeObserver(() => {
    cachedCanvasRect = undefined;
    if (disposed || !state.draft?.reference) return;
    fitReferenceOverflow(referenceLayer);
    const w = referenceLayer.offsetWidth, h = referenceLayer.offsetHeight;
    if (w > 0 && h > 0) {
      const prevW = state.draft.width, prevH = state.draft.height;
      sheets.setDimensions(state, w, h, Math.min(window.devicePixelRatio || 1, 2));
      if (Math.abs(prevW - w) >= 0.5 || Math.abs(prevH - h) >= 0.5) scheduleRender();
    }
  });
  refObserver.observe(referenceLayer);

  const loadImageFile = async (file: Blob) => {
    if (disposed || !state.draft) return;
    if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
      showNotice("Only PNG, JPEG, WebP, or GIF images can be placed here.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      showNotice("Image is larger than 5 MB.");
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (disposed || !state.draft) return;
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      if (disposed || !state.draft) return;
      const natW = img.naturalWidth || 320, natH = img.naturalHeight || 240;
      const scale = Math.min(1, MAX_WORLD_IMAGE_W / natW, MAX_WORLD_IMAGE_H / natH);
      const width = Math.max(24, Math.round(natW * scale));
      const height = Math.max(24, Math.round(natH * scale));
      const refW = state.draft.reference ? state.draft.width || referenceLayer.offsetWidth || 420 : 0;
      const placed: PastedImage = {
        dataUrl,
        width,
        height,
        x: refW > 0 ? Math.round(refW / 2 + 40) : Math.round(-width / 2),
        y: Math.round(-height / 2),
      };
      sheets.setPastedImage(state, placed);
    } catch {
      showNotice("Could not load that image.");
    }
  };

  const paintActiveLayer = () => {
    activeRaf = undefined;
    if (disposed || !state.draft) return;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.max(1, Math.round(width * pixelRatio));
    const pixelsHigh = Math.max(1, Math.round(height * pixelRatio));
    const resized = activeCanvas.width !== pixelsWide || activeCanvas.height !== pixelsHigh;
    if (activeCanvas.width !== pixelsWide) activeCanvas.width = pixelsWide;
    if (activeCanvas.height !== pixelsHigh) activeCanvas.height = pixelsHigh;
    if (resized) activeCanvasDirty = false;

    const draft = state.draft;
    const hasPen = Boolean(active && activeDraftId === draft.id && active.tool === "pen");
    const hasCursor = Boolean((effectiveTool() === "eraser" || active?.tool === "eraser") && cursorPoint);
    if (!hasPen && !hasCursor && !activeCanvasDirty) return;

    const ctx2d = activeCanvasCtx ?? activeCanvas.getContext("2d");
    if (!ctx2d) return;
    if (activeCanvasDirty) {
      ctx2d.resetTransform();
      ctx2d.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    }
    if (!hasPen && !hasCursor) {
      activeCanvasDirty = false;
      return;
    }

    const refW = draft.reference ? draft.width : 0;
    const refH = draft.reference ? draft.height : 0;
    const origin = viewOrigin(width, height, state.pan, refH, refW, state.zoom);

    if (hasPen && active) {
      const palette = draft.colors ?? resolvePaletteSwatches(draft.color);
      ctx2d.setTransform(
        (pixelsWide / width) * state.zoom,
        0,
        0,
        (pixelsHigh / height) * state.zoom,
        origin.x * (pixelsWide / width),
        origin.y * (pixelsHigh / height),
      );
      paintStroke(ctx2d, active, palette[active.tone ?? "ink"] ?? palette.ink);
      ctx2d.resetTransform();
    }

    if (hasCursor && cursorPoint) {
      ctx2d.save();
      ctx2d.scale(pixelsWide / width, pixelsHigh / height);
      ctx2d.beginPath();
      ctx2d.arc(cursorPoint.x, cursorPoint.y, 12 * state.zoom, 0, Math.PI * 2);
      ctx2d.lineWidth = 1.25;
      ctx2d.globalAlpha = 0.45;
      ctx2d.strokeStyle = state.draft.colors?.chalk ?? state.draft.color;
      ctx2d.stroke();
      ctx2d.restore();
    }
    activeCanvasDirty = true;
  };

  const scheduleActivePaint = () => {
    if (activeRaf === undefined) activeRaf = requestAnimationFrame(paintActiveLayer);
  };

  const render = () => {
    if (disposed) return;
    syncReferenceMount();
    dom.syncChrome({ state, tool: effectiveTool(), panDragging: Boolean(panDrag), pointerActive: pointerId !== undefined, sheets });

    const draft = state.draft;
    if (!draft) return;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;

    const refW = draft.reference ? draft.width || referenceLayer.offsetWidth : 0;
    const refH = draft.reference ? draft.height || referenceLayer.offsetHeight : 0;
    const origin = viewOrigin(width, height, state.pan, refH, refW, state.zoom);

    gridEl.hidden = !state.grid;
    if (state.grid) {
      const step = 24 * state.zoom;
      gridEl.style.backgroundSize = `${step}px ${step}px`;
      gridEl.style.backgroundPosition = `${origin.x}px ${origin.y}px`;
    }

    referenceLayer.hidden = !draft.reference;
    referenceLayer.dataset.dimmed = String(state.promptHidden);
    if (draft.reference) {
      const left = (-refW / 2) * state.zoom + origin.x;
      const top = (-refH / 2) * state.zoom + origin.y;
      referenceLayer.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${state.zoom})`;
    }

    if (draft.pastedImage) {
      const p = draft.pastedImage;
      pastedImgEl.hidden = false;
      if (pastedImgEl.getAttribute("src") !== p.dataUrl) pastedImgEl.src = p.dataUrl;
      pastedImgEl.style.width = `${p.width}px`;
      pastedImgEl.style.height = `${p.height}px`;
      const pos = worldToScreen(p.x, p.y, origin, state.zoom);
      pastedImgEl.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${state.zoom})`;
    } else {
      pastedImgEl.hidden = true;
      pastedImgEl.removeAttribute("src");
    }

    const paletteKey = draft.palette ?? "";
    const currentPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const cameraGesture = Boolean(panDrag || wheelSettleTimer !== undefined);
    const sameContent = Boolean(
      settledState &&
      settledState.revision === draft.revision &&
      settledState.width === width &&
      settledState.height === height &&
      settledState.pixelRatio === currentPixelRatio &&
      settledState.palette === paletteKey,
    );
    const sameCamera = Boolean(
      settledState &&
      Math.abs(settledState.originX - origin.x) < 0.25 &&
      Math.abs(settledState.originY - origin.y) < 0.25 &&
      Math.abs(settledState.zoom - state.zoom) < 0.001,
    );

    if (sameContent && cameraGesture && settledState) {
      const k = state.zoom / settledState.zoom;
      const tx = origin.x - k * settledState.originX;
      const ty = origin.y - k * settledState.originY;
      settledCanvas.style.transformOrigin = "0 0";
      settledCanvas.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${k})`;
    } else if (!sameContent || !sameCamera) {
      settledCanvas.style.transform = "";
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const pixelsWide = Math.max(1, Math.round(width * pixelRatio));
      const pixelsHigh = Math.max(1, Math.round(height * pixelRatio));
      if (settledCanvas.width !== pixelsWide) settledCanvas.width = pixelsWide;
      if (settledCanvas.height !== pixelsHigh) settledCanvas.height = pixelsHigh;
      if (active?.tool === "eraser" && activeDraftId === draft.id && eraseCandidates && erasedDuringGesture) {
        eraseDirty = false;
        paintVisibleStrokes(
          settledCanvas,
          width,
          height,
          eraseCandidates.filter(s => !erasedDuringGesture!.has(s)),
          draft.colors ?? draft.color,
          origin,
          state.zoom,
        );
        settledState = undefined;
      } else {
        paintInk(settledCanvas, width, height, draft.strokes, draft.colors ?? draft.color, origin, state.zoom);
        settledState = {
          revision: draft.revision,
          width,
          height,
          pixelRatio: currentPixelRatio,
          palette: paletteKey,
          originX: origin.x,
          originY: origin.y,
          zoom: state.zoom,
        };
      }
    }

    scheduleActivePaint();
  };

  const scheduleRender = () => {
    if (renderRaf === undefined) {
      renderRaf = requestAnimationFrame(() => {
        renderRaf = undefined;
        render();
      });
    }
  };

  const canvasRect = (): DOMRect => cachedCanvasRect ?? (cachedCanvasRect = activeCanvas.getBoundingClientRect());
  const computeOrigin = (draft: Draft, width: number, height: number) => {
    const refW = draft.reference ? draft.width || referenceLayer.offsetWidth : 0;
    const refH = draft.reference ? draft.height || referenceLayer.offsetHeight : 0;
    return viewOrigin(width, height, state.pan, refH, refW, state.zoom);
  };
  const screenPoint = (event: PointerEvent | WheelEvent): { x: number; y: number } => {
    const rect = canvasRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const pointWithGeometry = (event: PointerEvent, rect: DOMRect, origin: { x: number; y: number }): Point => ({
    x: (event.clientX - rect.left - origin.x) / state.zoom,
    y: (event.clientY - rect.top - origin.y) / state.zoom,
    pressure: event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5,
  });
  const point = (event: PointerEvent): Point => {
    const rect = canvasRect();
    return pointWithGeometry(event, rect, computeOrigin(state.draft!, rect.width, rect.height));
  };

  const testEraserSegment = (prev: Point, next: Point): void => {
    if (!eraseCandidates || !erasedDuringGesture) return;
    for (const candidate of eraseCandidates) {
      if (!erasedDuringGesture.has(candidate) && segmentTouchesStroke(candidate, prev, next)) {
        erasedDuringGesture.add(candidate);
        eraseDirty = true;
      }
    }
  };

  const paintSettledForEraser = (): void => {
    eraserRaf = undefined;
    if (disposed || !state.draft || !eraseCandidates || !erasedDuringGesture || !eraseDirty) return;
    eraseDirty = false;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const draft = state.draft;
    const origin = computeOrigin(draft, width, height);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.max(1, Math.round(width * pixelRatio));
    const pixelsHigh = Math.max(1, Math.round(height * pixelRatio));
    if (settledCanvas.width !== pixelsWide) settledCanvas.width = pixelsWide;
    if (settledCanvas.height !== pixelsHigh) settledCanvas.height = pixelsHigh;
    settledCanvas.style.transform = "";
    paintVisibleStrokes(
      settledCanvas,
      width,
      height,
      eraseCandidates.filter(s => !erasedDuringGesture!.has(s)),
      draft.colors ?? draft.color,
      origin,
      state.zoom,
    );
    settledState = undefined;
  };

  const scheduleEraserPaint = (): void => {
    if (eraseDirty && eraserRaf === undefined) eraserRaf = requestAnimationFrame(paintSettledForEraser);
  };

  const flush = () => {
    const stroke = active, id = activeDraftId;
    const hadEraseHit = (erasedDuringGesture?.size ?? 0) > 0;
    active = undefined;
    activeDraftId = undefined;
    panDrag = undefined;
    eraseCandidates = undefined;
    erasedDuringGesture = undefined;
    eraseDirty = false;
    if (eraserRaf !== undefined) {
      cancelAnimationFrame(eraserRaf);
      eraserRaf = undefined;
    }
    const draft = state.draft;
    if (stroke && draft && draft.id === id && (stroke.tool !== "eraser" || hadEraseHit)) {
      sheets.update(state, [...draft.strokes, stroke]);
    }
  };

  const startStroke = (event: PointerEvent, precomputedPoint?: Point) => {
    if (!state.draft || effectiveTool() === "hand") return;
    activeDraftId = state.draft.id;
    const tool = (event.buttons & 32) !== 0 ? "eraser" : effectiveTool();
    const firstPt = precomputedPoint ?? point(event);
    active = {
      tool: tool === "eraser" ? "eraser" : "pen",
      points: [firstPt],
      ...(tool === "pen" ? { tone: state.tone, size: state.size } : {}),
    };
    if (active.tool === "eraser") {
      eraseCandidates = visibleStrokes(state.draft.strokes);
      erasedDuringGesture = new Set();
      eraseDirty = false;
      testEraserSegment(firstPt, firstPt);
      scheduleEraserPaint();
    } else {
      eraseCandidates = undefined;
      erasedDuringGesture = undefined;
      eraseDirty = false;
    }
    scheduleActivePaint();
  };

  const down = (event: PointerEvent) => {
    const rightButton = event.pointerType === "mouse" && event.button === 2;
    const middleButton = event.pointerType === "mouse" && event.button === 1;
    if (!state.draft || pointerId !== undefined ||
      (event.pointerType !== "pen" && event.button !== 0 && !rightButton && !middleButton)) {
      return;
    }
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    if (sheets.canUndo(state)) toolbar.dataset.undoGestureLock = "";
    if (sheets.canRedo(state)) toolbar.dataset.redoGestureLock = "";
    if (sheets.canClear(state)) toolbar.dataset.clearGestureLock = "";
    pointerId = event.pointerId;
    activeCanvas.setPointerCapture(event.pointerId);
    cachedCanvasRect = activeCanvas.getBoundingClientRect();
    cursorPoint = { x: event.clientX - cachedCanvasRect.left, y: event.clientY - cachedCanvasRect.top };
    if (rightButton || middleButton || effectiveTool() === "hand") {
      panDrag = { x: event.clientX, y: event.clientY, pan: state.pan, rightButton };
      render();
    } else if (event.pointerType !== "pen" || event.pressure > 0) {
      startStroke(event);
    }
  };

  const move = (event: PointerEvent) => {
    if (!state.draft) return;
    const rect = canvasRect();
    cursorPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (pointerId !== event.pointerId) {
      if (effectiveTool() === "eraser") scheduleActivePaint();
      return;
    }
    if (panDrag) {
      if (panDrag.rightButton && (event.buttons & 2) === 0) { finish(event); return; }
      if (event.pointerType !== "pen" || event.pressure > 0) {
        sheets.setPan(state, { x: panDrag.pan.x + event.clientX - panDrag.x, y: panDrag.pan.y + event.clientY - panDrag.y });
      }
      return;
    }
    if (effectiveTool() === "hand") return;

    const origin = computeOrigin(state.draft, rect.width, rect.height);
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const sample of coalesced.length ? coalesced : [event]) {
      if (sample.pointerType === "pen" && sample.pressure <= 0) { flush(); continue; }
      const nextTool = (sample.buttons & 32) !== 0 ? "eraser" : (effectiveTool() === "eraser" ? "eraser" : "pen");
      if (active && active.tool !== nextTool) flush();
      const next = pointWithGeometry(sample, rect, origin);
      if (!active) { startStroke(sample, next); continue; }
      const prev = active.points.at(-1);
      if (!prev || shouldAppendPoint(prev, next, state.zoom)) {
        active.points.push(next);
        if (active.tool === "eraser") testEraserSegment(prev ?? next, next);
      }
    }
    scheduleActivePaint();
    if (active?.tool === "eraser" && eraseDirty) scheduleEraserPaint();
  };

  const finish = (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return;
    if (panDrag && event.type === "pointerup" && event.pointerType !== "pen") {
      const nextPan = { x: panDrag.pan.x + event.clientX - panDrag.x, y: panDrag.pan.y + event.clientY - panDrag.y };
      panDrag = undefined;
      sheets.setPan(state, nextPan);
    }
    if (active && event.type === "pointerup" && event.pointerType !== "pen") {
      const next = point(event);
      const prev = active.points.at(-1);
      if (!prev || shouldAppendPoint(prev, next, state.zoom)) {
        active.points.push(next);
        if (active.tool === "eraser") testEraserSegment(prev ?? next, next);
      }
    }
    flush();
    pointerId = undefined;
    delete toolbar.dataset.undoGestureLock;
    delete toolbar.dataset.redoGestureLock;
    delete toolbar.dataset.clearGestureLock;
    if (activeCanvas.hasPointerCapture(event.pointerId)) activeCanvas.releasePointerCapture(event.pointerId);
    render();
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    if (!state.draft) return;
    cachedCanvasRect = activeCanvas.getBoundingClientRect();
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;

    if (wheelSettleTimer !== undefined) clearTimeout(wheelSettleTimer);
    wheelSettleTimer = setTimeout(() => {
      wheelSettleTimer = undefined;
      settledState = undefined;
      scheduleRender();
    }, 95);

    if (event.ctrlKey || event.metaKey) {
      const nextZoom = clampZoom(state.zoom * Math.exp(-event.deltaY * 0.0025));
      const draft = state.draft;
      const refW = draft.reference ? draft.width || referenceLayer.offsetWidth : 0;
      const refH = draft.reference ? draft.height || referenceLayer.offsetHeight : 0;
      const cam = zoomCameraAround(state.pan, state.zoom, nextZoom, screenPoint(event), width, height, refH, refW);
      sheets.setCamera(state, cam.pan, cam.zoom);
    } else {
      sheets.setPan(state, { x: state.pan.x - event.deltaX, y: state.pan.y - event.deltaY });
    }
  };

  zoomBy = (factor: number) => {
    if (disposed || !state.draft) return;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const nextZoom = clampZoom(Math.round(state.zoom * factor * 100) / 100);
    if (Math.abs(nextZoom - state.zoom) < 0.001) return;
    const draft = state.draft;
    const refW = draft.reference ? draft.width || referenceLayer.offsetWidth : 0;
    const refH = draft.reference ? draft.height || referenceLayer.offsetHeight : 0;
    const cam = zoomCameraAround(
      state.pan,
      state.zoom,
      nextZoom,
      { x: width / 2, y: height / 2 },
      width,
      height,
      refH,
      refW,
    );
    settledState = undefined;
    sheets.setCamera(state, cam.pan, cam.zoom);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!root.contains(document.activeElement)) return;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && (focused.isContentEditable || focused.closest('input,textarea,select,[role="textbox"],[role="combobox"]'))) return;
    if (event.code === "Space" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (!spacePanning) { spacePanning = true; render(); }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const k = event.key.toLowerCase();
    if (k === "p") { event.preventDefault(); sheets.setTool(state, "pen"); }
    else if (k === "e") { event.preventDefault(); sheets.setTool(state, "eraser"); }
    else if (k === "h") { event.preventDefault(); sheets.setTool(state, "hand"); }
    else if (k === "g") { event.preventDefault(); sheets.toggleGrid(state); }
    else if (k === "r" && state.draft?.reference) { event.preventDefault(); sheets.togglePromptHidden(state); }
    else if (k === "0") { event.preventDefault(); sheets.resetView(state); }
    else if (k === "-" || k === "_") { event.preventDefault(); zoomBy(1 / 1.25); }
    else if (k === "=" || k === "+") { event.preventDefault(); zoomBy(1.25); }
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code === "Space" && spacePanning) { spacePanning = false; render(); }
  };

  const onPaste = (event: ClipboardEvent) => {
    if (disposed || !state.draft) return;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && (focused.isContentEditable || focused.closest('input,textarea,select,[role="textbox"],[role="combobox"]'))) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    const imageFile = files.find((f) => ACCEPTED_IMAGE_TYPES.has(f.type));
    if (files.length === 0 || (text !== "" && !imageFile)) return;
    event.preventDefault();
    void loadImageFile(imageFile ?? files[0]!);
  };

  const hasFileDrag = (event: DragEvent) =>
    (event.dataTransfer?.files?.length ?? 0) > 0 || Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const clearDropOverlay = () => { dragDepth = 0; dropOverlay.hidden = true; };
  const onDragEnter = (event: DragEvent) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault(); event.stopPropagation(); dragDepth++; dropOverlay.hidden = false;
  };
  const onDragOver = (event: DragEvent) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (event: DragEvent) => {
    if (!hasFileDrag(event)) return;
    event.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.hidden = true;
  };
  const onDrop = (event: DragEvent) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault(); event.stopPropagation(); clearDropOverlay();
    const file = Array.from(event.dataTransfer?.files ?? []).find(f => ACCEPTED_IMAGE_TYPES.has(f.type)) ?? event.dataTransfer?.files?.[0];
    if (file) void loadImageFile(file);
  };

  attachInput.addEventListener("change", () => {
    const file = attachInput.files?.[0];
    if (file) void loadImageFile(file);
    attachInput.value = "";
  }, { signal });
  promptToggleBtn.addEventListener("click", () => sheets.togglePromptHidden(state), { signal });
  removeImgBtn.addEventListener("click", () => sheets.setPastedImage(state, undefined), { signal });
  doneBtn.addEventListener("click", () => options.onClose?.(), { signal });
  activeCanvas.addEventListener("pointerdown", down, { signal });
  activeCanvas.addEventListener("pointermove", move, { signal });
  activeCanvas.addEventListener("pointerleave", () => { cursorPoint = undefined; scheduleActivePaint(); }, { signal });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    activeCanvas.addEventListener(name, finish, { signal });
  }
  const onContextRestored = () => { settledState = undefined; scheduleRender(); scheduleActivePaint(); };
  settledCanvas.addEventListener("contextrestored", onContextRestored, { signal });
  activeCanvas.addEventListener("contextrestored", onContextRestored, { signal });
  activeCanvas.addEventListener("contextmenu", event => event.preventDefault(), { signal });
  viewport.addEventListener("wheel", onWheel, { signal, passive: false });
  root.addEventListener("keydown", onKeyDown, { signal });
  root.addEventListener("dragenter", onDragEnter, { signal });
  root.addEventListener("dragover", onDragOver, { signal });
  root.addEventListener("dragleave", onDragLeave, { signal });
  root.addEventListener("drop", onDrop, { signal });
  window.addEventListener("dragend", clearDropOverlay, { signal });
  window.addEventListener("blur", clearDropOverlay, { signal });
  window.addEventListener("keyup", onKeyUp, { signal });
  window.addEventListener("paste", onPaste, { signal });

  const unsubscribe = sheets.onChange(render);
  const resize = new ResizeObserver(() => { cachedCanvasRect = undefined; render(); });
  resize.observe(viewport);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    flush();
    pointerId = undefined;
    if (activeRaf !== undefined) cancelAnimationFrame(activeRaf);
    if (eraserRaf !== undefined) cancelAnimationFrame(eraserRaf);
    if (renderRaf !== undefined) cancelAnimationFrame(renderRaf);
    if (refFitRaf !== undefined) cancelAnimationFrame(refFitRaf);
    if (wheelSettleTimer !== undefined) clearTimeout(wheelSettleTimer);
    unsubscribe();
    resize.disconnect();
    refObserver.disconnect();
    refMutationObserver.disconnect();
    referenceMount?.dispose();
    signal.removeEventListener("abort", dispose);
    root.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  render();

  return {
    flush,
    dispose,
    canUseEditingShortcuts,
    canUndo,
    canRedo,
    undo: undoHistory,
    redo: redoHistory,
    togglePenEraser,
    selectHand,
  };
}
