/**
 * Normalizes LLM-authored TikZ/TeX source so common authoring quirks compile
 * reliably in the bundled isomorphic-tikzjax engine (standalone class + PGFPlots 1.16).
 */

const BUNDLED_PACKAGES = new Set([
  "tikz", "pgf", "xcolor", "amsbsy", "amscd", "amsfonts", "amsgen",
  "amsmath", "amsopn", "amssymb", "amstex", "amstext", "amsxtra",
  "array", "chemfig", "circuitikz", "cmmib57", "eucal", "eufrak",
  "euscript", "ifthen", "pgfcalendar", "pgfplots", "simplekv",
  "tikz-3dplot", "tikz-cd", "tikz-feynhand", "tikzfeynhand",
]);

const CIRCUITIKZ_UNSUPPORTED_OPTIONS = new Set(["siunitx", "nooldvoltagedirection"]);

const PREAMBLE_COMMAND_RE = /^\\(?:usepackage|usetikzlibrary|usepgfplotslibrary|pgfplotsset|tikzset|ctikzset|definecolor|colorlet|newcommand|renewcommand|providecommand|DeclareMathOperator|tikzfeynhandset)\b/;

const UNICODE_TEXT_REPLACEMENTS: [RegExp, string][] = [
  [/[\u201C\u201D]/g, '"'],
  [/[\u2018\u2019]/g, "'"],
  [/\u2014/g, "---"],
  [/\u2013/g, "--"],
  [/\u2212/g, "-"],
];

const UNICODE_MATH_MAP: Record<string, string> = {
  "°": "^{\\circ}",
  "×": "\\times ",
  "·": "\\cdot ",
  "±": "\\pm ",
  "≤": "\\le ",
  "≥": "\\ge ",
  "≠": "\\ne ",
  "≈": "\\approx ",
  "→": "\\to ",
  "←": "\\leftarrow ",
  "∞": "\\infty ",
  "π": "\\pi ",
  "θ": "\\theta ",
  "α": "\\alpha ",
  "β": "\\beta ",
  "γ": "\\gamma ",
  "δ": "\\delta ",
  "Δ": "\\Delta ",
  "λ": "\\lambda ",
  "μ": "\\mu ",
  "ω": "\\omega ",
  "Ω": "\\Omega ",
  "σ": "\\sigma ",
  "τ": "\\tau ",
  "φ": "\\phi ",
  "ϕ": "\\varphi ",
};

const UNICODE_MATH_RE = new RegExp(`[${Object.keys(UNICODE_MATH_MAP).join("")}]`, "g");

function replaceUnicodeSafe(source: string): string {
  let out = source;
  for (const [pattern, replacement] of UNICODE_TEXT_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  // Walk lines so % comments are left untouched and $...$ math mode is tracked.
  return out.split("\n").map((line) => {
    let result = "";
    let inMath = false;
    let escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (escaped) {
        result += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        result += ch;
        escaped = true;
        continue;
      }
      if (ch === "%") {
        result += line.slice(i);
        break;
      }
      if (ch === "$") {
        inMath = !inMath;
        result += ch;
        continue;
      }
      const mapped = UNICODE_MATH_MAP[ch];
      if (mapped) {
        result += inMath ? mapped : `$${mapped.trimEnd()}$`;
      } else {
        result += ch;
      }
    }
    return result;
  }).join("\n");
}

function normalizeUsePackage(line: string): string {
  return line.replace(
    /\\usepackage(?:\s*\[([^\]]*)\])?\s*\{([^}]*)\}/g,
    (_full, rawOpts: string | undefined, rawPkgs: string) => {
      const kept = rawPkgs
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p && BUNDLED_PACKAGES.has(p));
      if (kept.length === 0) return "";
      let opts = rawOpts?.trim();
      if (opts && kept.includes("circuitikz")) {
        const filteredOpts = opts
          .split(",")
          .map((o) => o.trim())
          .filter((o) => o && !CIRCUITIKZ_UNSUPPORTED_OPTIONS.has(o));
        opts = filteredOpts.join(", ");
      }
      const optPart = opts ? `[${opts}]` : "";
      return `\\usepackage${optPart}{${kept.join(",")}}`;
    },
  );
}

function clampPgfplotsCompat(source: string): string {
  return source.replace(/compat\s*=\s*(newest|1\.(\d+))/g, (match, value: string, minor?: string) => {
    if (value === "newest") return "compat=1.16";
    if (minor && Number(minor) > 16) return "compat=1.16";
    return match;
  });
}

function fallbackSiunitxMacros(source: string): string {
  // Replace common \SI{10}{\ohm} or \qty{10}{m/s} and \si{m/s} with plain TeX if siunitx was stripped.
  return source
    .replace(/\\(?:SI|qty)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, (_m, val: string, unit: string) => `${val}\\,\\text{${unit.replace(/\\/g, "")}}`)
    .replace(/\\(?:si|unit)\s*\{([^{}]+)\}/g, (_m, unit: string) => `\\text{${unit.replace(/\\/g, "")}}`);
}

function splitPreambleAndBody(source: string): { preamble: string[]; body: string[] } {
  const lines = source.split("\n");
  const preamble: string[] = [];
  const body: string[] = [];
  let inBody = false;
  let braceDepth = 0;
  let collectingPreamble = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inBody && collectingPreamble) {
      preamble.push(line);
      for (const ch of line) {
        if (ch === "{") braceDepth++;
        else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
      }
      if (braceDepth === 0) collectingPreamble = false;
      continue;
    }
    if (!inBody && PREAMBLE_COMMAND_RE.test(trimmed)) {
      preamble.push(line);
      braceDepth = 0;
      for (const ch of line) {
        if (ch === "{") braceDepth++;
        else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
      }
      if (braceDepth > 0) collectingPreamble = true;
      continue;
    }
    if (!inBody && (trimmed === "" || trimmed.startsWith("%"))) {
      if (preamble.length > 0) preamble.push(line);
      else body.push(line);
      continue;
    }
    inBody = true;
    body.push(line);
  }
  return { preamble, body };
}

function inferMissingPackages(preamble: string, body: string): string[] {
  const combined = `${preamble}\n${body}`;
  const declared = new Set<string>();
  for (const match of preamble.matchAll(/\\usepackage(?:\s*\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    for (const pkg of match[1]!.split(",")) declared.add(pkg.trim());
  }
  const missing: string[] = [];
  const need = (pkg: string, cond: boolean) => {
    if (cond && !declared.has(pkg) && !missing.includes(pkg)) missing.push(pkg);
  };
  const usesPgfplots = /\\begin\{axis\}|\\begin\{semilogxaxis\}|\\begin\{semilogyaxis\}|\\begin\{loglogaxis\}|\\addplot\b|\\pgfplotsset\b/.test(combined);
  const usesCircuitikz = /\\begin\{circuitikz\}|\\ctikzset\b/.test(combined);
  const usesTikzcd = /\\begin\{tikzcd\}/.test(combined);
  const usesChemfig = /\\chemfig\b/.test(combined);
  const usesTikz = /\\begin\{tikzpicture\}|\\usetikzlibrary\b|\\tikzset\b/.test(combined);
  const usesAmsmath = /\\text\{|\\dfrac\{|\\tfrac\{|\\begin\{aligned\}|\\begin\{pmatrix\}|\\begin\{bmatrix\}|\\operatorname\{/.test(body);

  need("tikz", usesTikz && !usesPgfplots && !usesCircuitikz && !usesTikzcd);
  need("pgfplots", usesPgfplots);
  need("circuitikz", usesCircuitikz);
  need("tikz-cd", usesTikzcd);
  need("chemfig", usesChemfig);
  need("amsmath", usesAmsmath);
  return missing;
}

function inferMissingTikzLibraries(preamble: string, body: string): string[] {
  const combined = `${preamble}\n${body}`;
  if (!/\\begin\{(?:tikzpicture|circuitikz)\}/.test(combined)) return [];
  const declared = new Set<string>();
  for (const match of preamble.matchAll(/\\usetikzlibrary\s*\{([^}]*)\}/g)) {
    for (const lib of match[1]!.split(",")) declared.add(lib.trim());
  }
  const missing: string[] = [];
  const need = (lib: string, cond: boolean) => {
    if (cond && !declared.has(lib) && !missing.includes(lib)) missing.push(lib);
  };
  need("calc", /\(\s*\$[^$]+\$\s*\)/.test(body));
  need("arrows.meta", /\b(?:Stealth|Latex|Triangle|Straight Barb)\b/.test(combined));
  need("angles", /\bpic\b[\s\S]{0,120}\bangle\s*=/.test(body));
  need("quotes", /\bpic\b[\s\S]{0,120}"[^"]*"/.test(body));
  need("positioning", /\b(?:above|below|left|right)(?:\s+(?:left|right))?\s*=\s*(?:[^,\]]*\s+)?of\b/.test(body));
  need("decorations.pathreplacing", /\bdecoration\s*=\s*\{[^}]*\bbrace\b/.test(combined));
  need("decorations.pathmorphing", /\b(?:coil|zigzag|snake|bumps|waves|random steps|bent|curveto)\b/.test(combined));
  need("decorations.markings", /\bdecoration\s*=\s*\{[^}]*\bmarkings\b/.test(combined));
  need("intersections", /\bname\s+(?:path|intersections)\b/.test(body));
  need("patterns", /\bpattern\s*=/.test(combined));
  need("shapes.geometric", /\b(?:trapezium|diamond|regular polygon|cylinder|isosceles triangle)\b/.test(combined));
  need("fit", /\bfit\s*=\s*\(/.test(body));
  need("backgrounds", /\b(?:on background layer|pgfonlayer)\b/.test(combined));
  need("matrix", /\bmatrix\s+of\s+(?:math\s+)?nodes\b/.test(body));
  return missing;
}

export function normalizeTikzSource(rawSource: string): string {
  let source = rawSource.replace(/\r\n?/g, "\n").trim();
  if (!source) return source;

  // Strip accidental outer markdown fence wrappers if a model double-fenced.
  const outerFence = /^```[a-z0-9_-]*(?:[ \t]+[^\n]*)?\n([\s\S]*?)\n```$/i.exec(source);
  if (outerFence) {
    source = outerFence[1]!.trim();
    if (!source) return source;
  }

  // Strip documentclass / documentstyle declarations (standalone is supplied by tikzjax).
  source = source.replace(/\\document(?:class|style)(?:\s*\[[^\]]*\])?\s*\{[^}]*\}\s*/g, "");

  // Normalize \usepackage lines to bundled allowlist.
  source = source.split("\n").map(normalizeUsePackage).join("\n");

  // Clamp PGFPlots compat to bundled 1.16.
  source = clampPgfplotsCompat(source);

  // Rewrite leftover siunitx commands if the author used them.
  if (/\\(?:SI|qty|si|unit)\s*\{/.test(source)) {
    source = fallbackSiunitxMacros(source);
  }

  // Replace common Unicode symbols that fail TeX font encoding (tcrm1000).
  if (UNICODE_MATH_RE.test(source) || /[\u201C\u201D\u2018\u2019\u2014\u2013\u2212]/.test(source)) {
    source = replaceUnicodeSafe(source);
  }

  // Unwrap accidental \[ ... \] or $$ ... $$ directly around a diagram environment.
  source = source
    .replace(/\\\[\s*(\\begin\{(?:tikzpicture|circuitikz|tikzcd|axis|semilogxaxis|semilogyaxis|loglogaxis)\}[\s\S]*?\\end\{(?:tikzpicture|circuitikz|tikzcd|axis|semilogxaxis|semilogyaxis|loglogaxis)\})\s*\\\]/g, "$1")
    .replace(/\$\$\s*(\\begin\{(?:tikzpicture|circuitikz|tikzcd|axis|semilogxaxis|semilogyaxis|loglogaxis)\}[\s\S]*?\\end\{(?:tikzpicture|circuitikz|tikzcd|axis|semilogxaxis|semilogyaxis|loglogaxis)\})\s*\$\$/g, "$1");

  const hasBeginDoc = /\\begin\{document\}/.test(source);
  const hasEndDoc = /\\end\{document\}/.test(source);

  let preambleText = "";
  let bodyText = "";

  if (hasBeginDoc) {
    const startIdx = source.search(/\\begin\{document\}/);
    preambleText = source.slice(0, startIdx).trim();
    let afterBegin = source.slice(startIdx).replace(/^\\begin\{document\}/, "");
    if (hasEndDoc) {
      const endIdx = afterBegin.lastIndexOf("\\end{document}");
      bodyText = afterBegin.slice(0, endIdx).trim();
    } else {
      bodyText = afterBegin.trim();
    }
  } else {
    const { preamble, body } = splitPreambleAndBody(source);
    preambleText = preamble.join("\n").trim();
    bodyText = body.join("\n").trim();
  }

  // Auto-wrap stray bare PGFPlots axis or bare TikZ primitives so legacy/compact habits compile on first try.
  if (bodyText && !/\\begin\{(?:tikzpicture|circuitikz|tikzcd)\}|\\chemfig\b/.test(bodyText)) {
    const hasBareAxis = /\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis)\}/.test(bodyText);
    const hasBareTikzCmd = /\\(?:draw|fill|filldraw|shade|shadedraw|path|node|coordinate|clip|foreach|scope)\b/.test(bodyText);
    if (hasBareAxis || hasBareTikzCmd) {
      bodyText = `\\begin{tikzpicture}\n${bodyText}\n\\end{tikzpicture}`;
    }
  }

  const missingPkgs = inferMissingPackages(preambleText, bodyText).filter((pkg) => pkg !== "amsmath");
  const injectedLines = missingPkgs.map((pkg) => `\\usepackage{${pkg}}`);
  const needsPgfplotsCompat =
    (missingPkgs.includes("pgfplots") || /\\usepackage(?:\[[^\]]*\])?\{[^}]*\bpgfplots\b/.test(preambleText)) &&
    !/\\pgfplotsset\s*\{[^}]*compat\s*=/.test(preambleText);
  if (needsPgfplotsCompat) {
    injectedLines.push("\\pgfplotsset{compat=1.16}");
  }
  const missingLibs = inferMissingTikzLibraries(preambleText, bodyText);
  // Load amsmath AFTER authored package declarations so e.g. amsmath[fleqn] or
  // mathtools keeps its options; requiring an already loaded package with no
  // options is a harmless no-op in LaTeX.
  const postPreambleLines = [
    ...(missingLibs.length > 0 ? [`\\usetikzlibrary{${missingLibs.join(",")}}`] : []),
    "\\usepackage{amsmath}",
  ];

  const finalPreamble = [...injectedLines, preambleText, ...postPreambleLines].filter(Boolean).join("\n");
  return `${finalPreamble ? `${finalPreamble}\n` : ""}\\begin{document}\n${bodyText}\n\\end{document}`;
}
