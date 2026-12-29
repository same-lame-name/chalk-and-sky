import type { Reference } from "./reference.ts";
import type { PenSize, Stroke } from "./strokes.ts";
import type { InkTone } from "./theme.ts";

export interface PastedImage {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly x: number;
  readonly y: number;
}

export interface PersistedDraft {
  version: 1;
  occurrenceKey: string;
  strokes: Stroke[];
  pan: { x: number; y: number };
  zoom: number;
  tone: InkTone;
  size: PenSize;
  grid: boolean;
  pastedImage?: PastedImage;
  reference?: Reference;
  updatedAt: number;
}

const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const TONES = new Set<InkTone>(["ink", "cobalt", "plum", "ochre", "teal", "chalk"]);
const SIZES = new Set<PenSize>(["fine", "medium", "highlighter"]);

export function assertValidSessionId(value: unknown): string {
  if (typeof value !== "string" || !SESSION_ID_RE.test(value)) {
    throw new Error("Expected a valid sessionId.");
  }
  return value;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseStroke(value: unknown): Stroke {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid stroke.");
  const raw = value as Record<string, unknown>;
  if (raw.tool !== "pen" && raw.tool !== "eraser" && raw.tool !== "clear") throw new Error("Invalid stroke tool.");
  if (!Array.isArray(raw.points) || raw.points.length > 50_000) throw new Error("Invalid stroke points.");
  const points = raw.points.map((p) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("Invalid stroke point.");
    const pt = p as Record<string, unknown>;
    if (!isFiniteNumber(pt.x) || !isFiniteNumber(pt.y) || !isFiniteNumber(pt.pressure)) {
      throw new Error("Invalid point coordinates.");
    }
    return { x: pt.x, y: pt.y, pressure: pt.pressure };
  });
  const tone = raw.tone !== undefined && TONES.has(raw.tone as InkTone) ? (raw.tone as InkTone) : undefined;
  const size = raw.size !== undefined && SIZES.has(raw.size as PenSize) ? (raw.size as PenSize) : undefined;
  return {
    tool: raw.tool,
    points,
    ...(tone ? { tone } : {}),
    ...(size ? { size } : {}),
  };
}

function parsePastedImage(value: unknown): PastedImage {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid pastedImage.");
  const raw = value as Record<string, unknown>;
  if (typeof raw.dataUrl !== "string" || raw.dataUrl.length > 7_000_000 || !DATA_URL_RE.test(raw.dataUrl)) {
    throw new Error("Invalid pasted image data.");
  }
  if (!isFiniteNumber(raw.width) || raw.width <= 0 || raw.width > 4096 ||
    !isFiniteNumber(raw.height) || raw.height <= 0 || raw.height > 4096 ||
    !isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) {
    throw new Error("Invalid pasted image geometry.");
  }
  return { dataUrl: raw.dataUrl, width: raw.width, height: raw.height, x: raw.x, y: raw.y };
}

function parseReference(value: unknown): Reference | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid reference.");
  const raw = value as Record<string, unknown>;
  if (typeof raw.label !== "string" || typeof raw.question !== "string" || typeof raw.multiple !== "boolean" || !Array.isArray(raw.options)) {
    throw new Error("Invalid reference fields.");
  }
  const options = raw.options.map((opt) => {
    if (!opt || typeof opt !== "object" || Array.isArray(opt)) throw new Error("Invalid reference option.");
    const o = opt as Record<string, unknown>;
    if (typeof o.label !== "string") throw new Error("Invalid option label.");
    return {
      label: o.label,
      ...(typeof o.description === "string" ? { description: o.description } : {}),
    };
  });
  return {
    label: raw.label,
    question: raw.question,
    ...(typeof raw.context === "string" ? { context: raw.context } : {}),
    options,
    multiple: raw.multiple,
    ...(typeof raw.extra === "string" ? { extra: raw.extra } : {}),
  };
}

export function parsePersistedDraft(value: unknown): PersistedDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid drawing draft.");
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.occurrenceKey !== "string" || !Array.isArray(raw.strokes) || raw.strokes.length > 10_000) {
    throw new Error("Invalid drawing draft header.");
  }
  if (!raw.pan || typeof raw.pan !== "object" || Array.isArray(raw.pan)) throw new Error("Invalid pan.");
  const pan = raw.pan as Record<string, unknown>;
  if (!isFiniteNumber(pan.x) || !isFiniteNumber(pan.y)) throw new Error("Invalid pan coordinates.");
  if (!isFiniteNumber(raw.zoom) || raw.zoom < 0.25 || raw.zoom > 4) throw new Error("Invalid zoom.");
  const tone = TONES.has(raw.tone as InkTone) ? (raw.tone as InkTone) : "ink";
  const size = SIZES.has(raw.size as PenSize) ? (raw.size as PenSize) : "medium";
  const grid = typeof raw.grid === "boolean" ? raw.grid : false;
  const updatedAt = isFiniteNumber(raw.updatedAt) ? raw.updatedAt : Date.now();
  const strokes = raw.strokes.map(parseStroke);
  const pastedImage = raw.pastedImage !== undefined ? parsePastedImage(raw.pastedImage) : undefined;
  const reference = parseReference(raw.reference);
  return {
    version: 1,
    occurrenceKey: raw.occurrenceKey,
    strokes,
    pan: { x: pan.x, y: pan.y },
    zoom: raw.zoom,
    tone,
    size,
    grid,
    ...(pastedImage ? { pastedImage } : {}),
    ...(reference ? { reference } : {}),
    updatedAt,
  };
}
