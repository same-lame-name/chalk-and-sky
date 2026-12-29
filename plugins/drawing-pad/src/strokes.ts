/** Coordinates and pressure remain in unrestricted world space. */
import type { PastedImage } from "./draft-storage.ts";
import type { InkPaletteMap, InkTone } from "./theme.ts";

export interface Point { x: number; y: number; pressure: number }
export type PenSize = "fine" | "medium" | "highlighter";
export interface Stroke {
  tool: "pen" | "eraser" | "clear";
  points: Point[];
  tone?: InkTone;
  size?: PenSize;
}
export type Tool = "pen" | "eraser" | "hand";
/** True when the history's newest entry is a Clear marker. */
export function endsInClear(history: readonly Stroke[]): boolean {
  return history.at(-1)?.tool === "clear";
}

interface AABB { minX: number; minY: number; maxX: number; maxY: number }

const strokeBoxCache = new WeakMap<Stroke, { count: number; box: AABB }>();
const visibleCache = new WeakMap<readonly Stroke[], Stroke[]>();
let lastResolved: { history: readonly Stroke[]; visible: Stroke[] } | undefined;
const strokeIds = new WeakMap<Stroke, number>();
let nextStrokeId = 1;

function strokeId(stroke: Stroke): number {
  let id = strokeIds.get(stroke);
  if (id === undefined) {
    id = nextStrokeId++;
    strokeIds.set(stroke, id);
  }
  return id;
}

function extendsLast(history: readonly Stroke[]): boolean {
  if (!lastResolved || history.length !== lastResolved.history.length + 1) return false;
  for (let i = 0; i < lastResolved.history.length; i++) {
    if (history[i] !== lastResolved.history[i]) return false;
  }
  return true;
}

export const HIGHLIGHTER_WIDTH = 14;
export const HIGHLIGHTER_ALPHA = 0.24;

export function strokeWidth(a: Point, b: Point, size: PenSize = "medium"): number {
  const avg = (a.pressure + b.pressure) / 2;
  if (size === "fine") return 1 + 1.8 * avg;
  if (size === "highlighter") return HIGHLIGHTER_WIDTH;
  return 1.5 + 3 * avg;
}

function maxStrokeRadius(stroke: Stroke): number {
  if (stroke.size === "highlighter") return HIGHLIGHTER_WIDTH / 2;
  if (stroke.size === "fine") return 2.8 / 2;
  if (stroke.tool === "eraser") return 0;
  return 4.5 / 2;
}

export function strokeBounds(stroke: Stroke): AABB {
  const count = stroke.points.length;
  const cached = strokeBoxCache.get(stroke);
  if (cached && cached.count === count) return cached.box;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const r = maxStrokeRadius(stroke);
  const box = minX === Infinity
    ? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    : { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
  strokeBoxCache.set(stroke, { count, box });
  return box;
}

export function shouldAppendPoint(prev: Point, next: Point, zoom = 1): boolean {
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const minDist = 1.2 / Math.max(zoom, 0.5);
  return dx * dx + dy * dy >= minDist * minDist || Math.abs(next.pressure - prev.pressure) >= 0.08;
}

function pointSegmentDistanceSquared(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return (point.x - a.x - t * dx) ** 2 + (point.y - a.y - t * dy) ** 2;
}

function segmentDistanceSquared(a: Point, b: Point, c: Point, d: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, ex = d.x - c.x, ey = d.y - c.y;
  const determinant = dx * ey - dy * ex;
  if (determinant !== 0) {
    const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / determinant;
    const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / determinant;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(
    pointSegmentDistanceSquared(a, c, d),
    pointSegmentDistanceSquared(b, c, d),
    pointSegmentDistanceSquared(c, a, b),
    pointSegmentDistanceSquared(d, a, b),
  );
}

export function segmentTouchesStroke(stroke: Stroke, c: Point, d: Point, eraserRadius = 12): boolean {
  if (!stroke.points.length) return false;
  const sb = strokeBounds(stroke);
  const minX = Math.min(c.x, d.x) - eraserRadius;
  const maxX = Math.max(c.x, d.x) + eraserRadius;
  const minY = Math.min(c.y, d.y) - eraserRadius;
  const maxY = Math.max(c.y, d.y) + eraserRadius;
  if (sb.maxX < minX || sb.minX > maxX || sb.maxY < minY || sb.minY > maxY) {
    return false;
  }
  const size = stroke.size ?? "medium";
  for (let i = 0; i < stroke.points.length; i++) {
    const a = stroke.points[Math.max(0, i - 1)]!, b = stroke.points[i]!;
    const radius = eraserRadius + strokeWidth(a, b, size) / 2;
    if (segmentDistanceSquared(a, b, c, d) <= radius * radius) return true;
  }
  return false;
}

function touchesStroke(stroke: Stroke, eraser: Stroke, eraserRadius = 12): boolean {
  if (!stroke.points.length || !eraser.points.length) return false;
  const sb = strokeBounds(stroke), eb = strokeBounds(eraser);
  if (sb.maxX + eraserRadius < eb.minX || sb.minX - eraserRadius > eb.maxX || sb.maxY + eraserRadius < eb.minY || sb.minY - eraserRadius > eb.maxY) {
    return false;
  }
  for (let j = 0; j < eraser.points.length; j++) {
    const c = eraser.points[Math.max(0, j - 1)]!, d = eraser.points[j]!;
    if (segmentTouchesStroke(stroke, c, d, eraserRadius)) return true;
  }
  return false;
}

/** Keep eraser & clear gestures in history so Undo/Redo restores complete strokes. */
export function visibleStrokes(history: readonly Stroke[]): Stroke[] {
  let visible = visibleCache.get(history);
  if (!visible) {
    if (extendsLast(history)) {
      const stroke = history.at(-1)!;
      if (stroke.tool === "clear") {
        visible = [];
      } else if (stroke.tool === "pen") {
        visible = stroke.points.length ? [...lastResolved!.visible, stroke] : lastResolved!.visible;
      } else {
        const filtered = lastResolved!.visible.filter(pen => !touchesStroke(pen, stroke));
        visible = filtered.length === lastResolved!.visible.length ? lastResolved!.visible : filtered;
      }
    } else {
      let replay: Stroke[] = [];
      for (const stroke of history) {
        if (stroke.tool === "clear") replay = [];
        else if (stroke.tool === "pen" && stroke.points.length) replay.push(stroke);
        else if (stroke.tool === "eraser") replay = replay.filter(pen => !touchesStroke(pen, stroke));
      }
      visible = replay;
    }
    visibleCache.set(history, visible);
  }
  lastResolved = { history, visible };
  return visible;
}

export function resolvePalette(paletteOrColor: string | InkPaletteMap): InkPaletteMap {
  return typeof paletteOrColor === "string"
    ? {
        ink: paletteOrColor,
        cobalt: paletteOrColor,
        plum: paletteOrColor,
        ochre: paletteOrColor,
        teal: paletteOrColor,
        chalk: paletteOrColor,
      }
    : paletteOrColor;
}

/** History-only edits (or Undo back to the sent drawing) are not new image content.
 *  Uses O(1) per-stroke monotonic IDs instead of serializing every point. */
export function inkSignature(history: readonly Stroke[], paletteOrColor: string | InkPaletteMap, pastedImage?: PastedImage): string {
  const visible = visibleStrokes(history);
  if (!visible.length && !pastedImage) return "";
  const palette = resolvePalette(paletteOrColor);
  const imageTag = pastedImage
    ? [pastedImage.x, pastedImage.y, pastedImage.width, pastedImage.height, pastedImage.dataUrl.length, pastedImage.dataUrl.slice(0, 48), pastedImage.dataUrl.slice(-48)]
    : null;
  return JSON.stringify([
    imageTag,
    visible.map(stroke => [
      strokeId(stroke),
      palette[stroke.tone ?? "ink"],
      stroke.size ?? "medium",
    ]),
  ]);
}

export function paintSegment(
  context: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  color: string,
  size: PenSize = "medium",
): void {
  context.save();
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = size === "highlighter" ? HIGHLIGHTER_ALPHA : 1;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = strokeWidth(a, b, size);
  context.beginPath();
  if (a.x === b.x && a.y === b.y) {
    context.arc(a.x, a.y, context.lineWidth / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
  }
  context.restore();
}

/** Smoothly paints a full stroke with quadratic midpoint smoothing and width batching. */
export function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke, color: string): void {
  const pts = stroke.points;
  if (!pts.length) return;
  const size = stroke.size ?? "medium";
  context.save();
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = size === "highlighter" ? HIGHLIGHTER_ALPHA : 1;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (pts.length === 1) {
    const p = pts[0]!;
    const r = strokeWidth(p, p, size) / 2;
    context.beginPath();
    context.arc(p.x, p.y, r, 0, Math.PI * 2);
    context.fill();
    context.restore();
    return;
  }

  const firstW = strokeWidth(pts[0]!, pts[1]!, size);
  const constant = size === "highlighter" || pts.every((p, idx) => idx === 0 || Math.abs(strokeWidth(pts[idx - 1]!, p, size) - firstW) <= 0.12);
  if (constant) {
    context.lineWidth = firstW;
    context.beginPath();
    context.moveTo(pts[0]!.x, pts[0]!.y);
    if (pts.length === 2) {
      context.lineTo(pts[1]!.x, pts[1]!.y);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const curr = pts[i]!, next = pts[i + 1]!;
        const midX = (curr.x + next.x) / 2;
        const midY = (curr.y + next.y) / 2;
        context.quadraticCurveTo(curr.x, curr.y, midX, midY);
      }
      const last = pts[pts.length - 1]!;
      context.lineTo(last.x, last.y);
    }
    context.stroke();
    context.restore();
    return;
  }

  let runWidth = firstW;
  let prevMidX = pts[0]!.x;
  let prevMidY = pts[0]!.y;
  context.lineWidth = runWidth;
  context.beginPath();
  context.moveTo(prevMidX, prevMidY);
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!, curr = pts[i]!;
    const w = strokeWidth(prev, curr, size);
    const next = pts[i + 1];
    const targetX = next ? (curr.x + next.x) / 2 : curr.x;
    const targetY = next ? (curr.y + next.y) / 2 : curr.y;
    if (Math.abs(w - runWidth) > 0.25) {
      context.stroke();
      runWidth = w;
      context.lineWidth = runWidth;
      context.beginPath();
      context.moveTo(prevMidX, prevMidY);
    }
    if (next) context.quadraticCurveTo(curr.x, curr.y, targetX, targetY);
    else context.lineTo(targetX, targetY);
    prevMidX = targetX;
    prevMidY = targetY;
  }
  context.stroke();
  context.restore();
}

export function paintVisibleStrokes(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  visible: readonly Stroke[],
  paletteOrColor: string | InkPaletteMap,
  origin: { x: number; y: number } = { x: 0, y: 0 },
  zoom = 1,
  options?: { willReadFrequently?: boolean },
): void {
  const context = canvas.getContext("2d", options?.willReadFrequently ? { willReadFrequently: true } : undefined);
  if (!context) throw new Error("Could not create the drawing canvas.");
  const palette = resolvePalette(paletteOrColor);
  const scaleX = canvas.width / width;
  const scaleY = canvas.height / height;
  context.resetTransform();
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scaleX * zoom, 0, 0, scaleY * zoom, origin.x * scaleX, origin.y * scaleY);
  for (const stroke of visible) {
    if (stroke.size === "highlighter") paintStroke(context, stroke, palette[stroke.tone ?? "ink"] ?? palette.ink);
  }
  for (const stroke of visible) {
    if (stroke.size !== "highlighter") paintStroke(context, stroke, palette[stroke.tone ?? "ink"] ?? palette.ink);
  }
}

export function paintInk(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  strokes: readonly Stroke[],
  paletteOrColor: string | InkPaletteMap,
  origin: { x: number; y: number } = { x: 0, y: 0 },
  zoom = 1,
  options?: { willReadFrequently?: boolean },
): void {
  paintVisibleStrokes(canvas, width, height, visibleStrokes(strokes), paletteOrColor, origin, zoom, options);
}
