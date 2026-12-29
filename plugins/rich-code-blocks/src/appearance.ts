import type { Language } from "./contract.ts";

// Distinct variables retain the original paint when a definition is used by a
// mask, while ordinary visible ink inherits the host's theme Text color.
const NEUTRALS = [
  { color: "rgb(0, 0, 0)", original: "#000000", variable: "--rich-code-blocks-black" },
  { color: "rgb(34, 34, 34)", original: "#222222", variable: "--rich-code-blocks-carbon" },
  { color: "rgb(102, 102, 102)", original: "#666666", variable: "--rich-code-blocks-hydrogen" },
] as const;

interface ParsedRgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseRgbColor(raw: string): ParsedRgba | null {
  const s = raw.trim().toLowerCase();
  if (s === "black") return { r: 0, g: 0, b: 0, a: 1 };
  if (s === "white") return { r: 255, g: 255, b: 255, a: 1 };
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    const h = hex[1]!;
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0]! + h[0]!, 16);
      const g = parseInt(h[1]! + h[1]!, 16);
      const b = parseInt(h[2]! + h[2]!, 16);
      const a = h.length === 4 ? parseInt(h[3]! + h[3]!, 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (fn) {
    const r = Math.min(255, Math.max(0, Math.round(Number(fn[1]))));
    const g = Math.min(255, Math.max(0, Math.round(Number(fn[2]))));
    const b = Math.min(255, Math.max(0, Math.round(Number(fn[3]))));
    let a = 1;
    if (fn[4] !== undefined) {
      a = fn[4].endsWith("%") ? parseFloat(fn[4]) / 100 : parseFloat(fn[4]);
      if (!Number.isFinite(a)) a = 1;
    }
    return { r, g, b, a: Math.min(1, Math.max(0, a)) };
  }
  return null;
}

function srgbToLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function linearToSrgb(x: number): number {
  const clamped = Math.min(1, Math.max(0, x));
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(v * 255)));
}

function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    linearToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

function formatRgb(r: number, g: number, b: number, a: number): string {
  if (a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/**
 * Perceptually remap a light-mode TikZ color into Chalk's warm dark slate range
 * (`#222724` L≈0.267 .. `#ece8df` L≈0.93) via OKLab lightness inversion while
 * preserving hue and restoring mid-tone chroma. Keeps light-gray fills like
 * `gray!15` at warm raised slate (~#333734, >9.5:1 behind chalk text) and dark
 * strokes like `darkgray`/`black!80` as crisp soft chalk.
 */
export function mapTikzColorForDark(rgb: ParsedRgba): string {
  const [L, a, b] = rgbToOklab(rgb.r, rgb.g, rgb.b);
  const darkL = 0.267 + (1 - L) * 0.663;
  const chroma = Math.hypot(a, b);
  let darkA: number;
  let darkB: number;
  if (chroma < 0.015) {
    // Harmonize neutral grays with Chalk's warm slate-olive -> warm parchment axis.
    const t = Math.min(1, Math.max(0, (darkL - 0.267) / 0.663));
    darkA = -0.006 * (1 - t) + 0.001 * t;
    darkB = 0.004 * (1 - t) + 0.011 * t;
  } else {
    // Preserve hue and gently boost mid-tone chroma for dark-canvas clarity.
    const scale = 1.12;
    darkA = a * scale;
    darkB = b * scale;
  }
  const [dr, dg, db] = oklabToRgb(darkL, darkA, darkB);
  return formatRgb(dr, dg, db, rgb.a);
}

/** Lift dark colored SMILES heteroatom labels (e.g. deep blue N, dark green Cl)
 *  so they maintain comfortable WCAG AA contrast on `#222724` Chalk matte. */
export function mapSmilesColorForDark(rgb: ParsedRgba): string | null {
  const [L, a, b] = rgbToOklab(rgb.r, rgb.g, rgb.b);
  if (L >= 0.66) return null;
  const liftedL = 0.66 + L * 0.22;
  const [dr, dg, db] = oklabToRgb(liftedL, a * 1.05, b * 1.05);
  return formatRgb(dr, dg, db, rgb.a);
}

/** Theme only a freshly sanitized tree. No model-authored CSS is admitted.
 * Mask luminance and authored TikZ gradients/patterns stay frozen.
 * TikZ fills/strokes use CSS `light-dark(<orig>, <darkMapped>)` so filled
 * diagrams (e.g. `fill=gray!15`, `draw=darkgray`) remain legible in both
 * Paper and Chalk and respond instantaneously to the Theme Plate Toggle.
 */
export function prepareInk(svg: SVGSVGElement, language: Language): void {
  const elements = [svg, ...svg.querySelectorAll<SVGElement>("*")];
  const protectedElements = new Set<Element>();
  function inherited(element: Element, name: string, fallback: string): string {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const value = node.getAttribute(name);
      if (!value || ["inherit", "unset"].includes(value.toLowerCase())) continue;
      if (value.toLowerCase() === "currentcolor") {
        if (name === "color") continue;
        return inherited(element, "color", "#000000");
      }
      return value.toLowerCase() === "initial" ? fallback : value;
    }
    return fallback;
  }
  // Capture all original inherited paints BEFORE modifying any ancestor. Mask
  // luminance must not change when visible ink follows theme Text. Freezing
  // paint-server inheritance also preserves authored gradients and patterns.
  const protectedRoots = elements.filter(element => element.localName === "mask" ||
    (language !== "smiles" && ["linearGradient", "radialGradient", "pattern"].includes(element.localName)))
    .map(element => ({ element, color: inherited(element, "color", "#000000"), fill: inherited(element, "fill", "#000000"), stroke: inherited(element, "stroke", "none") }));
  for (const { element, color, fill, stroke } of protectedRoots) {
    protectedElements.add(element);
    for (const child of element.querySelectorAll("*")) protectedElements.add(child);
    element.setAttribute("color", color);
    // currentColor needs the frozen original color, not the transcript ink.
    if (!element.hasAttribute("fill")) element.setAttribute("fill", fill);
    if (!element.hasAttribute("stroke")) element.setAttribute("stroke", stroke);
    for (const neutral of NEUTRALS) element.style.setProperty(neutral.variable, neutral.original);
  }
  const parser = document.createElement("span").style;
  const palette = language === "smiles" ? NEUTRALS : NEUTRALS.slice(0, 1);
  for (const element of elements) {
    if (protectedElements.has(element)) continue;
    for (const attribute of ["fill", "stroke", "color", "stop-color"]) {
      const paint = element.getAttribute(attribute);
      if (!paint) continue;
      const lower = paint.trim().toLowerCase();
      if (lower === "none" || lower === "transparent" || lower === "currentcolor" || lower.startsWith("url(") || lower.startsWith("var(") || lower.startsWith("light-dark(")) {
        continue;
      }
      parser.color = ""; parser.color = paint;
      const normalized = parser.color || paint;
      const canonical = normalized === "black" ? "rgb(0, 0, 0)" : normalized;
      const neutral = palette.find(entry => entry.color === canonical);
      if (neutral) {
        element.setAttribute(attribute, `var(${neutral.variable})`);
        continue;
      }
      const parsed = parseRgbColor(canonical) ?? parseRgbColor(paint);
      if (!parsed || parsed.a <= 0) continue;
      if (language === "tikz") {
        const dark = mapTikzColorForDark(parsed);
        const light = formatRgb(parsed.r, parsed.g, parsed.b, parsed.a);
        element.setAttribute(attribute, `light-dark(${light}, ${dark})`);
      } else if (language === "smiles") {
        const dark = mapSmilesColorForDark(parsed);
        if (dark) {
          const light = formatRgb(parsed.r, parsed.g, parsed.b, parsed.a);
          element.setAttribute(attribute, `light-dark(${light}, ${dark})`);
        }
      }
    }
  }
  // SVG's implicit fill is black, regardless of inherited CSS color.
  if (!svg.hasAttribute("fill")) svg.setAttribute("fill", "var(--rich-code-blocks-black)");
}
