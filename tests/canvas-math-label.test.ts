import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMathLabelRuns, wrapMathClusterLines, wrapMathLabelRuns } from "../components/sky/canvas-math-label.ts";
import { splitInlineMath } from "../components/inline-math-text.tsx";

describe("parseMathLabelRuns (Canvas 2D Sky node math labels)", () => {
	it("passes plain labels through unchanged with no styling", () => {
		assert.deepEqual(parseMathLabelRuns("Projectile superposition"), [{ text: "Projectile superposition" }]);
	});

	it("renders $v_{\\max} = p/\\sqrt{q}$ with italic variables, upright subscript, and radical", () => {
		const runs = parseMathLabelRuns("$v_{\\max} = p/\\sqrt{q}$");
		assert.equal(runs.map((r) => r.text).join(""), "vmax = p/√q");
		assert.deepEqual(runs[0], { text: "v", italic: true });
		assert.deepEqual(runs[1], { text: "max", script: "sub" });
		assert.ok(runs.some((r) => r.text === "q" && r.italic));
		assert.ok(!runs.map((r) => r.text).join("").includes("$"));
		assert.ok(!runs.map((r) => r.text).join("").includes("\\"));
	});

	it("renders mixed prose and math: Fastest where $a = 0$", () => {
		const runs = parseMathLabelRuns("Fastest where $a = 0$");
		assert.equal(runs.map((r) => r.text).join(""), "Fastest where a = 0");
		assert.deepEqual(runs[0], { text: "Fastest where " });
		assert.deepEqual(runs[1], { text: "a", italic: true });
		assert.deepEqual(runs[2], { text: " = 0" });
	});

	it("renders trig & Greek macros: $\\tan\\theta = 4H/R$", () => {
		const runs = parseMathLabelRuns("$\\tan\\theta = 4H/R$");
		assert.equal(runs.map((r) => r.text).join(""), "tanθ = 4H/R");
		assert.deepEqual(runs[0], { text: "tan" });
		assert.deepEqual(runs[1], { text: "θ", italic: true });
	});

	it("renders degree superscripts cleanly: Range along a $30^\\circ$ incline in time $t$", () => {
		const runs = parseMathLabelRuns("Range along a $30^\\circ$ incline in time $t$");
		assert.equal(runs.map((r) => r.text).join(""), "Range along a 30° incline in time t");
		assert.ok(runs.some((r) => r.text === "t" && r.italic));
	});

	it("wraps compound sqrt and fraction expressions cleanly", () => {
		const runs = parseMathLabelRuns("$\\frac{a+b}{2} + \\sqrt{2gh}$");
		assert.equal(runs.map((r) => r.text).join(""), "(a+b)/2 + √(2gh)");
	});

	it("renders \\mathbb and \\mathcal macros and pre-wraps Sky cluster math lines with ellipsis cap (UI-WS1, R6)", () => {
		const runs = parseMathLabelRuns("Operators on $\\mathbb{R}^n$, $\\mathbb{Z}$, and $\\mathcal{L}$");
		assert.equal(runs.map((r) => r.text).join(""), "Operators on ℝn, ℤ, and ℒ");
		assert.ok(runs.some((r) => r.text.includes("ℝ") && !r.italic));
		assert.ok(runs.some((r) => r.text === "n" && r.script === "sup"));
		assert.ok(runs.some((r) => r.text.includes("ℤ") && !r.italic));
		assert.ok(runs.some((r) => r.text.includes("ℒ") && !r.italic));

		const wrapped = wrapMathClusterLines(
			"Vector spaces over $\\mathbb{R}^n$ and $\\mathcal{L}(V, W)$ transformations",
			90,
			2,
			(r) => r.text.length * 6,
		);
		assert.equal(wrapped.length, 2);
		assert.ok(wrapped[1]!.runs.at(-1)?.text.endsWith("…"));
	});

	it("word-wraps math runs without splitting inline subscript tokens across lines", () => {
		const runs = parseMathLabelRuns("Unit sieve on $v_{\\max} = p/\\sqrt{q}$");
		const lines = wrapMathLabelRuns(runs, 80, (r) => r.text.length * (r.script ? 4 : 6));
		assert.ok(lines.length >= 2);
		for (const line of lines) {
			assert.ok(line.width <= 80, `line exceeded maxWidth: ${line.width}`);
		}
		assert.equal(
			lines.map((l) => l.runs.map((r) => r.text).join("")).join(" "),
			"Unit sieve on vmax = p/√q",
		);
	});
});

describe("splitInlineMath (DOM InlineMathText)", () => {
	it("splits prose and $...$ math cleanly while respecting escaped dollars", () => {
		assert.deepEqual(splitInlineMath("Fastest where $a = 0$"), [
			{ type: "text", value: "Fastest where " },
			{ type: "math", value: "a = 0" },
		]);
		assert.deepEqual(splitInlineMath("Costs \\$5 and $x^2$"), [
			{ type: "text", value: "Costs $5 and " },
			{ type: "math", value: "x^2" },
		]);
	});
});
