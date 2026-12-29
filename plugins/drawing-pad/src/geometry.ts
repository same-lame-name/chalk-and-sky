import type { PastedImage } from "./draft-storage.ts";
import { strokeWidth, visibleStrokes, type Stroke } from "./strokes.ts";

export interface Offset { x: number; y: number }
export interface Bounds extends Offset { width: number; height: number }

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;
export const DESKTOP_SPLIT_MIN_WIDTH = 760;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/** Bound only the export raster, never world geometry or the display camera. */
export function exportRaster(bounds: Bounds, pixelRatio: number, imageScale: number): { width: number; height: number } {
  if (![bounds.x, bounds.y, bounds.width, bounds.height, pixelRatio, imageScale].every(Number.isFinite) ||
    bounds.width <= 0 || bounds.height <= 0 || pixelRatio <= 0 || imageScale <= 0 || imageScale > 100) {
    throw new Error("The drawing bounds cannot be exported. Your drawing has been kept.");
  }
  const scale = Math.min(pixelRatio * imageScale / 100, 2000 / bounds.width, 2000 / bounds.height);
  return {
    width: Math.max(1, Math.min(2000, Math.round(bounds.width * scale))),
    height: Math.max(1, Math.min(2000, Math.round(bounds.height * scale))),
  };
}

/** Camera origin in screen pixels (world (0,0) -> screen origin). */
export function viewOrigin(
  width: number,
  height: number,
  pan: Offset,
  referenceHeight = 0,
  referenceWidth = 0,
  zoom = 1,
): Offset {
  if (referenceHeight <= 0) {
    return { x: width / 2 + pan.x, y: height / 2 + pan.y };
  }
  if (referenceWidth > 0 && width >= DESKTOP_SPLIT_MIN_WIDTH) {
    const scaledW = referenceWidth * zoom;
    const scaledH = referenceHeight * zoom;
    const topMargin = Math.max(48, Math.min(68, (height - 84 - scaledH) / 2));
    return {
      x: 24 + scaledW / 2 + pan.x,
      y: topMargin + scaledH / 2 + pan.y,
    };
  }
  const scaledH = referenceHeight * zoom;
  return {
    x: width / 2 + pan.x,
    y: 24 + scaledH / 2 + pan.y,
  };
}

export function screenToWorld(sx: number, sy: number, origin: Offset, zoom = 1): Offset {
  return { x: (sx - origin.x) / zoom, y: (sy - origin.y) / zoom };
}

export function worldToScreen(wx: number, wy: number, origin: Offset, zoom = 1): Offset {
  return { x: wx * zoom + origin.x, y: wy * zoom + origin.y };
}

export function zoomCameraAround(
  pan: Offset,
  currentZoom: number,
  nextZoom: number,
  focusScreen: Offset,
  viewportWidth: number,
  viewportHeight: number,
  referenceHeight = 0,
  referenceWidth = 0,
): { pan: Offset; zoom: number } {
  const clamped = clampZoom(nextZoom);
  const oldOrigin = viewOrigin(viewportWidth, viewportHeight, pan, referenceHeight, referenceWidth, currentZoom);
  const worldFocus = screenToWorld(focusScreen.x, focusScreen.y, oldOrigin, currentZoom);
  const zeroPanOrigin = viewOrigin(viewportWidth, viewportHeight, { x: 0, y: 0 }, referenceHeight, referenceWidth, clamped);
  return {
    zoom: clamped,
    pan: {
      x: focusScreen.x - worldFocus.x * clamped - zeroPanOrigin.x,
      y: focusScreen.y - worldFocus.y * clamped - zeroPanOrigin.y,
    },
  };
}

export function referenceBounds(width: number, height: number): Bounds {
  return { x: -width / 2, y: -height / 2, width, height };
}

/** Includes round caps and each pressure-dependent segment's full painted extent. */
export function inkBounds(history: readonly Stroke[]): Bounds | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const stroke of visibleStrokes(history)) {
    const size = stroke.size ?? "medium";
    for (let i = 0; i < stroke.points.length; i++) {
      const a = stroke.points[Math.max(0, i - 1)]!, b = stroke.points[i]!;
      const radius = strokeWidth(a, b, size) / 2;
      left = Math.min(left, a.x - radius, b.x - radius);
      top = Math.min(top, a.y - radius, b.y - radius);
      right = Math.max(right, a.x + radius, b.x + radius);
      bottom = Math.max(bottom, a.y + radius, b.y + radius);
    }
  }
  return left === Infinity ? undefined : { x: left, y: top, width: right - left, height: bottom - top };
}

/** Independent of camera, viewport, and erased history. Unions ink, pasted image, and optional question reference. */
export function exportBounds(
  width: number,
  height: number,
  history: readonly Stroke[],
  padding = 24,
  pastedImage?: Pick<PastedImage, "x" | "y" | "width" | "height">,
): Bounds | undefined {
  const ink = inkBounds(history);
  if (!ink && !pastedImage) return undefined;
  const reference = referenceBounds(width, height);
  const hasReference = width > 0 && height > 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (b: Bounds) => {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  };
  if (ink) include(ink);
  if (pastedImage) include(pastedImage);
  if (hasReference) include(reference);
  const x = Math.floor(left - padding);
  const y = Math.floor(top - padding);
  return { x, y, width: Math.ceil(right + padding) - x, height: Math.ceil(bottom + padding) - y };
}
