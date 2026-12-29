import { readGlobalsCss } from "./helpers/read-globals-css.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	answeredOptionLetters,
	buildAnswer,
	compactAnswerForModel,
	displayedOptionLetter,
	optionLetterAt,
	questionDisplayOptions,
	type QuestionData,
} from "../src/core/index.ts";
import { renderMermaid } from "../components/mermaid-render.ts";
import { sketchGeometryKey } from "../components/sketch-map.tsx";
import { cloneStyleProperties } from "../plugins/drawing-pad/src/clone-styles.ts";
import { endsInClear, inkSignature, visibleStrokes, type Stroke } from "../plugins/drawing-pad/src/strokes.ts";
import { Sheets } from "../plugins/drawing-pad/src/state.ts";
import { boundTexError, texErrorMessage } from "../plugins/rich-code-blocks/src/tex-diagnostics.ts";
import { normalizeTikzSource } from "../plugins/rich-code-blocks/src/tex-normalize.ts";

describe("Phase D1: Pedagogy harmonization & optionOrder letter continuity", () => {
	it("preserves optionOrder across questionDisplayOptions, buildAnswer, compactAnswerForModel, and answeredOptionLetters", () => {
		const rawOptions = [
			{ label: "First option", value: "first" },
			{ label: "Second option", value: "second" },
			{ label: "Third option", value: "third" },
		];
		const { options, optionOrder } = questionDisplayOptions(rawOptions, "quiz", false, "tc-phase-d-1");
		assert.equal(options.length, 3);
		assert.ok(optionOrder, "Single-select quiz should emit optionOrder");
		assert.deepEqual(Object.keys(optionOrder).sort(), ["A", "B", "C"]);
		assert.equal(optionLetterAt(1), "A");
		assert.equal(optionLetterAt(3), "C");
		assert.equal(displayedOptionLetter(optionOrder, 1), "A");
		assert.equal(displayedOptionLetter(optionOrder, 2), "B");

		const qd: QuestionData = {
			id: "q-phase-d-1",
			kind: "quiz",
			question: "Which invariant holds?",
			mode: "single-select",
			options,
			optionOrder,
			correctIndices: [1],
			explanation: "Because of conservation.",
			createdAt: new Date().toISOString(),
		};

		const chosen = options[1]!;
		const answer = buildAnswer(qd, { values: [chosen.value], confidence: 80 });
		assert.deepEqual(answer.optionOrder, optionOrder);

		const compact = compactAnswerForModel(answer) as {
			optionOrder?: Record<string, number>;
			answers: Array<{ index: number; label: string; letter?: string }>;
		};
		assert.deepEqual(compact.optionOrder, optionOrder);
		assert.equal(compact.answers[0]?.index, 2);
		assert.equal(compact.answers[0]?.letter, "B");

		const letters = answeredOptionLetters(answer, { question: qd.question, options: rawOptions });
		assert.equal(letters.get(1), "A");
		assert.equal(letters.get(2), "B");
		assert.equal(letters.get(3), "C");
	});

	it("harmonizes prober and confidence prompts with reasoning-first probing and Chalk & Sky warmth", () => {
		const probe = readFileSync(new URL("../src/agent/prompts/prober/10-probe-doctrine.md", import.meta.url), "utf8");
		assert.match(probe, /reasoning|why/i);
		assert.match(probe, /probe_done/);
		const conf = readFileSync(new URL("../src/agent/prompts/shared/25-confidence.md", import.meta.url), "utf8");
		assert.match(conf, /probing|teaching/i);
		assert.match(conf, /reasoning/i);
	});
});

describe("Phase D2: Pele + Temml diagrams & SketchMap layout reuse", () => {
	it("renders Mermaid diagrams synchronously via pele with --pele-* CSS token bindings", () => {
		const ok = renderMermaid("graph TD\nA[Input] --> B[Output]", undefined, "test-1");
		assert.equal(ok.error, null);
		assert.ok(ok.svg && /class="[^"]*\bpele\b/.test(ok.svg));
		assert.ok(ok.svg.includes("var(--pele-"));
		assert.ok(ok.svg.includes("Input"));
		assert.ok(ok.svg.includes("Output"));

		const bad = renderMermaid("not-a-valid-diagram\nfoo bar");
		assert.equal(bad.svg, null);
		assert.ok(bad.error && bad.error.length > 0);
	});

	it("compiles $$...$$ TeX math in Pele labels to MathML Core via temml and rejects untrusted TeX", () => {
		const withMath = renderMermaid('graph LR\nA["$$\\frac{a}{b}$$"] --> B["$$x^2$$"]', undefined, "math-1");
		assert.equal(withMath.error, null);
		assert.ok(withMath.svg && withMath.svg.includes("<math"), "Expected MathML <math> in SVG");
		assert.ok(withMath.svg.includes("<mfrac"), "Expected <mfrac> for \\frac{a}{b}");

		const untrusted = renderMermaid('graph LR\nA["$$\\includegraphics{evil.png}$$"] --> B[Safe]');
		assert.equal(untrusted.error, null);
		assert.ok(untrusted.svg && !untrusted.svg.includes("<img"), "Untrusted TeX must not emit <img>");
	});

	it("binds --pele-* tokens to Chalk & Sky classroom palette and sketch font in app/globals.css", () => {
		const css = readGlobalsCss();
		for (const token of [
			"--pele-bg: var(--board);",
			"--pele-fg: var(--chalk);",
			"--pele-surface: var(--board-raised);",
			"--pele-accent: var(--ink);",
			"--pele-font: var(--font-sketch);",
			".pele-math math {",
		]) {
			assert.ok(css.includes(token), `Missing ${token} in app/globals.css`);
		}
	});

	it("keeps sketchGeometryKey stable across array-identity churn when content is unchanged", () => {
		const nodesA = [
			{ id: "a", label: "Limits", emphasis: "visited" as const },
			{ id: "b", label: "Derivatives", emphasis: "current" as const },
		];
		const edgesA = [{ from: "a", to: "b" }];
		const nodesB = nodesA.map((n) => ({ ...n }));
		const edgesB = edgesA.map((e) => ({ ...e }));
		assert.equal(sketchGeometryKey(nodesA, edgesA), sketchGeometryKey(nodesB, edgesB));
		const nodesC = [{ ...nodesA[0]! }, { ...nodesA[1]!, label: "Integrals" }];
		assert.notEqual(sketchGeometryKey(nodesA, edgesA), sketchGeometryKey(nodesC, edgesA));
	});
});

describe("Phase D3: Core Plugin Craft (Drawing Pad, Rich Code Blocks, Flashcards)", () => {
	it("Drawing Pad cloneStyleProperties places baseline-source last for Chromium inline math alignment", () => {
		const ordered = cloneStyleProperties(["color", "baseline-source", "vertical-align", "display"]);
		assert.equal(ordered.at(-1), "baseline-source");
		assert.deepEqual(ordered, ["color", "vertical-align", "display", "baseline-source"]);
	});

	it("Drawing Pad supports endsInClear, incremental visibleStrokes, O(1) inkSignature, and dropUntouched after clear", () => {
		const s1: Stroke = { tool: "pen", points: [{ x: 0, y: 0, pressure: 0.5 }, { x: 10, y: 10, pressure: 0.5 }] };
		const s2: Stroke = { tool: "pen", points: [{ x: 20, y: 20, pressure: 0.5 }, { x: 30, y: 30, pressure: 0.5 }] };
		const clear: Stroke = { tool: "clear", points: [] };

		const h1 = [s1];
		const h2 = [s1, s2];
		const h3 = [s1, s2, clear];
		assert.equal(visibleStrokes(h1).length, 1);
		assert.equal(visibleStrokes(h2).length, 2);
		assert.equal(endsInClear(h2), false);
		assert.equal(endsInClear(h3), true);
		assert.equal(visibleStrokes(h3).length, 0);

		const sig1 = inkSignature(h1, "#4a5be2");
		assert.ok(sig1.length > 0 && !sig1.includes("pressure"), "O(1) signature should use stroke IDs, not point dumps");
		assert.equal(inkSignature(h3, "#4a5be2"), "");

		const sheets = new Sheets(() => {}, () => {});
		const session = sheets.session("s1", "teaching");
		sheets.create(session, { background: "", backgroundColor: "#faf7f0", width: 400, height: 300, pixelRatio: 1 });
		sheets.update(session, [s1]);
		assert.equal(sheets.canClear(session), true);
		sheets.clear(session);
		assert.equal(sheets.canClear(session), false);
		assert.equal(sheets.canUndo(session), true);
		sheets.dropUntouched(session);
		assert.equal(session.draft, undefined, "Cleared sheet with no pasted image drops on close");
	});

	it("Rich Code Blocks extracts bounded TeX diagnostics and injects post-preamble amsmath", () => {
		const rawSource = "\\usepackage{pgfplots}\n\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}";
		const normalized = normalizeTikzSource(rawSource);
		assert.ok(normalized.includes("\\usepackage{amsmath}\n\\begin{document}"), "amsmath should load right before \\begin{document}");

		const err = Object.assign(new Error("TeX compilation failed."), {
			texLog: "! Undefined control sequence.\nl.3 \\badmacro\n",
		});
		const msg = texErrorMessage(err, "line1\n\\badmacro\nline3");
		assert.match(msg, /Undefined control sequence/);
		assert.match(msg, /Line 2/);
		assert.equal(boundTexError("hello\u0007world"), "helloworld");
	});

	it("Flashcards uses native Pi output limits instead of a hardcoded 8192 cap", () => {
		const backend = readFileSync(new URL("../plugins/flashcards/src/backend.cjs", import.meta.url), "utf8");
		assert.ok(!backend.includes("Math.min(8192"), "Hardcoded 8192 output cap should be removed");
		const fileGen = readFileSync(new URL("../plugins/flashcards/src/file-generation.cjs", import.meta.url), "utf8");
		assert.ok(!fileGen.includes("Math.min(8192"), "Hardcoded 8192 file-generation cap should be removed");
	});
});
