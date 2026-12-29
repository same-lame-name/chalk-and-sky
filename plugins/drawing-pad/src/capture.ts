import { toSvg } from "html-to-image";
import { abortable, frame } from "./abort.ts";
import { paintInk } from "./strokes.ts";
import { referenceFontCSS } from "./fonts.ts";
import { cloneStyleProperties } from "./clone-styles.ts";
import { exportBounds, exportRaster, referenceBounds } from "./geometry.ts";
import { fitReferenceOverflow } from "./reference.ts";
import type { Capture, Draft } from "./state.ts";

const thumbnailCache = new WeakMap<Draft, string>();

export function hasVisibleInk(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Could not read the drawing canvas.");
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  return pixels.some((value, index) => index % 4 === 3 && value > 0);
}

/** Observe only the plugin-owned reference and generic browser/ARIA readiness. */
async function waitForReference(root: HTMLElement, slots: readonly HTMLElement[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    let running = false, revision = 0, settled = false;
    const cleanup = () => {
      settled = true;
      observer.disconnect();
      signal.removeEventListener("abort", abort);
      root.removeEventListener("load", schedule, true);
      root.removeEventListener("error", schedule, true);
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(signal.reason);
    const check = async () => {
      if (running || settled) return;
      running = true;
      try {
        const before = revision;
        await frame(signal);
        if (slots.some(slot => !slot.hasChildNodes()) || root.querySelector('[aria-busy="true"]')) {
          running = false;
          return;
        }
        await abortable(document.fonts.ready, signal);
        await abortable(Promise.all([...root.querySelectorAll("img")].map(image => image.decode())), signal);
        await frame(signal);
        await frame(signal);
        running = false;
        if (revision !== before) { schedule(); return; }
        cleanup();
        resolve();
      } catch (error) { fail(error); }
    };
    const schedule = () => { if (!settled) void check(); };
    const observer = new MutationObserver(() => { revision++; schedule(); });
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    root.addEventListener("load", schedule, true);
    root.addEventListener("error", schedule, true);
    signal.addEventListener("abort", abort, { once: true });
    schedule();
  });
}

/** An SVG image fetches a unicode-range font subset only when its first layout
 * meets one of that subset's characters, so that layout falls back to another
 * font. Fonts this page already loaded from the same URLs are ready for it. */
function loadEmbeddedFonts(css: string): Promise<unknown> {
  if (typeof CSSStyleSheet === "undefined" || typeof FontFace === "undefined") return Promise.resolve();
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return Promise.allSettled([...sheet.cssRules].flatMap(rule =>
      rule instanceof CSSFontFaceRule ? [new FontFace("drawing-pad-reference-font", rule.style.getPropertyValue("src")).load()] : []));
  } catch {
    return Promise.resolve();
  }
}

export async function captureBackground(
  root: HTMLElement | undefined,
  slots: readonly HTMLElement[],
  width: number,
  height: number,
  background: string,
  signal: AbortSignal,
  frozenSize?: { width: number; height: number; pixelRatio: number },
): Promise<Omit<Draft, "id" | "revision" | "strokes" | "hasInk" | "color">> {
  signal.throwIfAborted();
  if (width <= 0 || height <= 0) throw new Error("The drawing sheet is not visible.");
  const pixelRatio = frozenSize?.pixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
  if (!root) return { background: "", backgroundColor: background, width: 0, height: 0, pixelRatio };
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Drawing is unavailable in this browser.");
  await waitForReference(root, slots, signal);
  const questionWidth = frozenSize?.width ?? root.clientWidth;
  const questionHeight = frozenSize?.height ?? root.scrollHeight;
  if (!questionWidth || !questionHeight) throw new Error("The question reference is not visible.");
  let changed = false;
  const observer = new MutationObserver(() => { changed = true; });
  observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  let svg: string, fontEmbedCSS = "", svgWidth = 0, svgHeight = 0;
  try {
    do {
      changed = false;
      await waitForReference(root, slots, signal);
      fitReferenceOverflow(root);
      fontEmbedCSS = await referenceFontCSS(root, signal);
      svgWidth = frozenSize?.width ?? root.clientWidth;
      svgHeight = frozenSize?.height ?? root.scrollHeight;
      svg = await abortable(toSvg(root, {
        fontEmbedCSS,
        width: svgWidth,
        height: svgHeight,
        includeStyleProperties: cloneStyleProperties(window.getComputedStyle(document.documentElement)),
        style: { position: "static", left: "0", top: "0", width: `${svgWidth}px`, height: `${svgHeight}px`, maxHeight: "none", overflow: "hidden" },
      }), signal);
    } while (changed);
  } finally { observer.disconnect(); }

  await abortable(loadEmbeddedFonts(fontEmbedCSS), signal);
  const image = new Image();
  image.src = svg!;
  await abortable(image.decode(), signal);
  const finalWidth = svgWidth;
  const finalHeight = svgHeight;
  canvas.width = Math.max(1, Math.round(finalWidth * pixelRatio));
  canvas.height = Math.max(1, Math.round(finalHeight * pixelRatio));
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  signal.throwIfAborted();
  const raster = canvas.toDataURL("image/png");
  if (!raster.startsWith("data:image/png;base64,")) throw new Error("Could not capture the complete question reference.");
  return { background: raster, backgroundColor: background, width: finalWidth, height: finalHeight, pixelRatio };
}

/** Fast synchronous miniature preview for the composer/dock attachment chip. */
export function renderThumbnailDataUrl(draft: Draft): string | undefined {
  if (typeof document === "undefined" || !draft.hasInk) return undefined;
  const cached = thumbnailCache.get(draft);
  if (cached !== undefined) return cached;
  try {
    const thumbW = 96, thumbH = 64;
    const canvas = document.createElement("canvas");
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.fillStyle = draft.backgroundColor || "#f8f6f1";
    ctx.fillRect(0, 0, thumbW, thumbH);

    const bounds = exportBounds(0, 0, draft.strokes, 16, draft.pastedImage);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return undefined;
    const scale = Math.min((thumbW - 8) / bounds.width, (thumbH - 8) / bounds.height);
    const offsetX = (thumbW - bounds.width * scale) / 2 - bounds.x * scale;
    const offsetY = (thumbH - bounds.height * scale) / 2 - bounds.y * scale;

    if (draft.pastedImage) {
      const p = draft.pastedImage;
      ctx.save();
      ctx.fillStyle = "rgba(128,128,128,0.18)";
      ctx.strokeStyle = "rgba(128,128,128,0.45)";
      ctx.lineWidth = 1;
      const rx = p.x * scale + offsetX, ry = p.y * scale + offsetY;
      ctx.fillRect(rx, ry, p.width * scale, p.height * scale);
      ctx.strokeRect(rx, ry, p.width * scale, p.height * scale);
      ctx.restore();
    }

    const inkCanvas = document.createElement("canvas");
    inkCanvas.width = thumbW;
    inkCanvas.height = thumbH;
    paintInk(
      inkCanvas,
      thumbW,
      thumbH,
      draft.strokes,
      draft.colors ?? draft.color,
      { x: offsetX, y: offsetY },
      scale,
    );
    ctx.drawImage(inkCanvas, 0, 0);
    const url = canvas.toDataURL("image/png");
    if (!url.startsWith("data:image/png;base64,")) return undefined;
    thumbnailCache.set(draft, url);
    return url;
  } catch {
    return undefined;
  }
}

export type EnsureReferenceRaster = (draft: Draft, signal: AbortSignal) => Promise<Pick<Draft, "background" | "backgroundColor">>;

/** Freeze both layers from one immutable attempt snapshot. No toolbar/chrome. */
export async function exportSheet(
  captured: Capture,
  signal: AbortSignal,
  ensureReference?: EnsureReferenceRaster,
): Promise<{ type: "image"; mimeType: "image/png"; data: string }> {
  signal.throwIfAborted();
  const draft = captured.draft;
  let background = draft.background;
  let backgroundColor = draft.backgroundColor;
  if (draft.reference && (!background || (draft.backgroundPalette && draft.backgroundPalette !== draft.palette)) && ensureReference) {
    const rendered = await ensureReference(draft, signal);
    background = rendered.background;
    backgroundColor = rendered.backgroundColor;
  }
  const refW = draft.reference ? draft.width : 0;
  const refH = draft.reference ? draft.height : 0;
  const bounds = exportBounds(refW, refH, draft.strokes, 24, draft.pastedImage);
  if (!bounds) throw new Error("No visible ink could be captured. Your drawing has been kept.");
  const raster = exportRaster(bounds, draft.pixelRatio, captured.imageScale);
  const ink = document.createElement("canvas");
  ink.width = raster.width;
  ink.height = raster.height;
  paintInk(ink, bounds.width, bounds.height, draft.strokes, captured.colors ?? captured.color, { x: -bounds.x, y: -bounds.y }, 1, { willReadFrequently: true });
  if (!draft.pastedImage && !hasVisibleInk(ink)) {
    throw new Error("No visible ink could be captured at the export resolution. Your drawing has been kept.");
  }
  const combined = document.createElement("canvas");
  combined.width = raster.width;
  combined.height = raster.height;
  const context = combined.getContext("2d");
  if (!context) throw new Error("Could not export your drawing. Your drawing has been kept.");
  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, combined.width, combined.height);

  const sx = raster.width / bounds.width, sy = raster.height / bounds.height;
  if (background && refW > 0 && refH > 0) {
    const image = new Image();
    image.src = background;
    await abortable(image.decode(), signal);
    const reference = referenceBounds(refW, refH);
    context.setTransform(sx, 0, 0, sy, -bounds.x * sx, -bounds.y * sy);
    context.drawImage(image, reference.x, reference.y, reference.width, reference.height);
    context.resetTransform();
  }
  if (draft.pastedImage) {
    const p = draft.pastedImage;
    const img = new Image();
    img.src = p.dataUrl;
    await abortable(img.decode(), signal);
    context.setTransform(sx, 0, 0, sy, -bounds.x * sx, -bounds.y * sy);
    context.drawImage(img, p.x, p.y, p.width, p.height);
    context.resetTransform();
  }
  context.drawImage(ink, 0, 0);
  signal.throwIfAborted();
  const data = combined.toDataURL("image/png").split(",")[1];
  if (!data) throw new Error("Could not encode your drawing. Your drawing has been kept.");
  return { type: "image", mimeType: "image/png", data };
}
