import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { typographyVars, type TypographyInput } from "../src/core/typography.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function walkFiles(dir: string, exts: readonly string[]): string[] {
	const out: string[] = [];
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "dist" || entry.name === "tests") {
			continue;
		}
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkFiles(full, exts));
		else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
	}
	return out;
}

const DEFAULT_TYPO: TypographyInput = {
	fontFamily: null,
	studentFont: null,
	codeFont: null,
	titleFont: "match-teacher",
	asideFont: "match-teacher",
	uiFont: null,
	sketchFont: null,
	proseFontSize: 18,
	readingWidth: "comfortable",
	lineRhythm: "balanced",
	codeLigatures: true,
	proseLigatures: true,
	headingWeight: 600,
	boldWeight: 650,
};

describe("AF-3 Chrome Typography Scale & Hardcoded-Font Guard", () => {
	it("emits monotonic 4-step --lh-ui-* chrome scale gently coupled to proseFontSize", () => {
		const base = typographyVars(DEFAULT_TYPO, "light");
		const big = typographyVars({ ...DEFAULT_TYPO, proseFontSize: 22 }, "light");
		const small = typographyVars({ ...DEFAULT_TYPO, proseFontSize: 14 }, "dark");

		assert.equal(base["--lh-ui-scale"], "1.000");
		assert.ok(parseFloat(base["--lh-ui-group"]!) > parseFloat(base["--lh-ui-body"]!), "group > body");
		assert.ok(parseFloat(base["--lh-ui-body"]!) > parseFloat(base["--lh-ui-meta"]!), "body > meta");
		assert.ok(parseFloat(base["--lh-ui-meta"]!) > parseFloat(base["--lh-ui-micro"]!), "meta > micro");

		assert.ok(parseFloat(big["--lh-ui-scale"]!) > 1 && parseFloat(big["--lh-ui-scale"]!) <= 1.12);
		assert.ok(parseFloat(small["--lh-ui-scale"]!) < 1 && parseFloat(small["--lh-ui-scale"]!) >= 0.94);
	});

	it("forbids Tailwind v4 ambiguous text-[var(--lh-...)] without explicit length: prefix", () => {
		const files = [
			...walkFiles(path.join(ROOT, "components"), [".ts", ".tsx"]),
			...walkFiles(path.join(ROOT, "app"), [".ts", ".tsx"]),
		];
		const offenders: string[] = [];
		const re = /\btext-\[var\(--lh-[a-z0-9-]+(?:,[^[\]]+)?\)\]/g;
		for (const file of files) {
			const rel = path.relative(ROOT, file).replace(/\\/g, "/");
			const text = fs.readFileSync(file, "utf8");
			const matches = text.match(re);
			if (matches) offenders.push(`${rel}: ${matches.join(", ")}`);
		}
		assert.deepEqual(offenders, [], "Use text-[length:var(--lh-...)] in Tailwind v4 so font-size is never miscompiled as color");
	});

	it("forbids off-ramp literal pixel chrome sizes text-[10px..15px] in components/", () => {
		const files = walkFiles(path.join(ROOT, "components"), [".ts", ".tsx"]);
		const offenders: string[] = [];
		const re = /\btext-\[(?:10|11|12|13|14|15)px\]/g;
		for (const file of files) {
			const rel = path.relative(ROOT, file).replace(/\\/g, "/");
			const text = fs.readFileSync(file, "utf8");
			const matches = text.match(re);
			if (matches) offenders.push(`${rel}: ${matches.join(", ")}`);
		}
		assert.deepEqual(offenders, [], "Use semantic --lh-ui-{micro,meta,body,group} tokens instead of literal text-[10..15px]");
	});

	it("forbids hardcoded font-family declarations across components/ and in-scope core plugins", () => {
		const roots = [
			path.join(ROOT, "components"),
			path.join(ROOT, "plugins", "coding-questions", "src"),
			path.join(ROOT, "plugins", "drawing-pad", "src"),
			path.join(ROOT, "plugins", "rich-code-blocks", "src"),
		];
		const offenders: string[] = [];
		const re = /font-family\s*:\s*([^;\n}]+)/gi;
		for (const root of roots) {
			for (const file of walkFiles(root, [".ts", ".tsx", ".css"])) {
				const rel = path.relative(ROOT, file).replace(/\\/g, "/");
				const text = fs.readFileSync(file, "utf8");
				for (const m of text.matchAll(re)) {
					const value = (m[1] ?? "").trim();
					if (/^(?:var\(--|inherit\b|initial\b|unset\b)/i.test(value)) continue;
					// Skip @font-face declarations
					const before = text.slice(Math.max(0, (m.index ?? 0) - 80), m.index ?? 0);
					if (/@font-face\s*\{[^}]*$/i.test(before)) continue;
					offenders.push(`${rel}: ${m[0].trim()}`);
				}
			}
		}
		assert.deepEqual(offenders, [], "All UI/prose/code/sketch font families must flow through --font-* CSS variables");
	});
});
