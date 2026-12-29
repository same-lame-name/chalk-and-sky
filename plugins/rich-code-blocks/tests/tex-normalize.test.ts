import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTikzSource } from "../src/tex-normalize.ts";

test("strips documentclass and unbundled packages while keeping bundled packages", () => {
  const input = [
    "\\documentclass[tikz,border=4pt]{standalone}",
    "\\usepackage{tikz,siunitx}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage[siunitx,american]{circuitikz}",
    "\\usepackage{mathtools}",
    "\\begin{document}",
    "\\begin{circuitikz}\\draw (0,0) to[R=$10\\,\\Omega$] (2,0);\\end{circuitikz}",
    "\\end{document}",
  ].join("\n");
  const out = normalizeTikzSource(input);
  assert.doesNotMatch(out, /\\documentclass/);
  assert.doesNotMatch(out, /siunitx/);
  assert.doesNotMatch(out, /inputenc/);
  assert.doesNotMatch(out, /mathtools/);
  assert.match(out, /\\usepackage\{tikz\}/);
  assert.match(out, /\\usepackage\[american\]\{circuitikz\}/);
  assert.match(out, /\\begin\{document\}/);
  assert.match(out, /\\end\{document\}/);
});

test("wraps bare tikzpicture and auto-injects required packages", () => {
  const input = [
    "\\usetikzlibrary{arrows.meta}",
    "\\begin{tikzpicture}",
    "\\draw[->] (0,0) -- (2,0) node[right] {$\\text{Force}$};",
    "\\end{tikzpicture}",
  ].join("\n");
  const out = normalizeTikzSource(input);
  assert.match(out, /\\usepackage\{tikz\}/);
  assert.match(out, /\\usepackage\{amsmath\}/);
  assert.ok(out.indexOf("\\usetikzlibrary{arrows.meta}") < out.indexOf("\\begin{document}"));
  assert.ok(out.indexOf("\\begin{document}") < out.indexOf("\\begin{tikzpicture}"));
  assert.match(out, /\\end\{document\}$/);
});

test("clamps pgfplots compat > 1.16 and injects compat=1.16 when missing", () => {
  const withHighCompat = "\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\n\\begin{tikzpicture}\\begin{axis}\\addplot {x^2};\\end{axis}\\end{tikzpicture}\n\\end{document}";
  assert.match(normalizeTikzSource(withHighCompat), /compat=1\.16/);
  assert.doesNotMatch(normalizeTikzSource(withHighCompat), /compat=1\.18/);

  const withNewest = "\\usepackage{pgfplots}\n\\pgfplotsset{compat=newest}\n\\begin{tikzpicture}\\begin{axis}\\addplot {x};\\end{axis}\\end{tikzpicture}";
  assert.match(normalizeTikzSource(withNewest), /compat=1\.16/);

  const bareAxis = "\\begin{tikzpicture}\\begin{axis}\\addplot {x};\\end{axis}\\end{tikzpicture}";
  const bareOut = normalizeTikzSource(bareAxis);
  assert.match(bareOut, /\\usepackage\{pgfplots\}/);
  assert.match(bareOut, /\\pgfplotsset\{compat=1\.16\}/);
});

test("converts unicode degree/math glyphs safely without double-wrapping math mode", () => {
  const input = "\\begin{tikzpicture}\n\\node at (0,0) {Angle 30° and $45° − θ$};\n\\end{tikzpicture}";
  const out = normalizeTikzSource(input);
  assert.match(out, /Angle 30\$\^\{\\circ\}\$/);
  assert.match(out, /\$45\^\{\\circ\} - \\theta \$/);
  assert.doesNotMatch(out, /[°−θ]/);
});

test("unwraps accidental display math delimiters around diagram environments", () => {
  const input = "\\[\n\\begin{tikzcd}\nA \\arrow[r] & B\n\\end{tikzcd}\n\\]";
  const out = normalizeTikzSource(input);
  assert.doesNotMatch(out, /\\\[|\\\]/);
  assert.match(out, /\\usepackage\{tikz-cd\}/);
  assert.match(out, /\\begin\{document\}\n\\begin\{tikzcd\}/);
});

test("auto-injects missing TikZ libraries such as calc and arrows.meta", () => {
  const input = [
    "\\begin{tikzpicture}",
    "\\coordinate (A) at (0,0);",
    "\\coordinate (B) at (2,1);",
    "\\draw[-{Stealth}] (A) -- ($(A)!0.5!(B)$) node[right=2pt of B] {mid};",
    "\\end{tikzpicture}",
  ].join("\n");
  const out = normalizeTikzSource(input);
  assert.match(out, /\\usetikzlibrary\{[^}]*\bcalc\b/);
  assert.match(out, /\\usetikzlibrary\{[^}]*\barrows\.meta\b/);
  assert.match(out, /\\usetikzlibrary\{[^}]*\bpositioning\b/);
});

test("auto-wraps bare TikZ primitives and bare PGFPlots axis environments into tikzpicture", () => {
  const bareDraw = "\\draw[->, thick] (0,0) -- (2,0) node[right] {$F$};\n\\fill (0,0) circle (2pt);";
  const outDraw = normalizeTikzSource(bareDraw);
  assert.match(outDraw, /\\usepackage\{tikz\}/);
  assert.match(outDraw, /\\begin\{document\}\n\\begin\{tikzpicture\}\n\\draw/);
  assert.match(outDraw, /\\end\{tikzpicture\}\n\\end\{document\}$/);

  const bareAxis = "\\begin{axis}[xlabel=$x$, ylabel=$y$]\n\\addplot {x^2};\n\\end{axis}";
  const outAxis = normalizeTikzSource(bareAxis);
  assert.match(outAxis, /\\usepackage\{pgfplots\}/);
  assert.match(outAxis, /\\pgfplotsset\{compat=1\.16\}/);
  assert.match(outAxis, /\\begin\{document\}\n\\begin\{tikzpicture\}\n\\begin\{axis\}/);
  assert.match(outAxis, /\\end\{axis\}\n\\end\{tikzpicture\}\n\\end\{document\}$/);
});

test("strips accidental outer markdown fences and infers decorations.pathmorphing + matrix libraries", () => {
  const fencedSpring = [
    "```tikz wide",
    "\\begin{tikzpicture}",
    "\\draw[decorate, decoration={coil, amplitude=4pt, segment length=5pt}] (0,0) -- (3,0);",
    "\\matrix[matrix of math nodes] { a & b \\\\ c & d \\\\ };",
    "\\end{tikzpicture}",
    "```",
  ].join("\n");
  const out = normalizeTikzSource(fencedSpring);
  assert.doesNotMatch(out, /```/);
  assert.match(out, /\\usetikzlibrary\{[^}]*\bdecorations\.pathmorphing\b/);
  assert.match(out, /\\usetikzlibrary\{[^}]*\bmatrix\b/);
  assert.match(out, /\\begin\{document\}\n\\begin\{tikzpicture\}/);
});
