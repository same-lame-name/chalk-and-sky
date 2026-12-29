import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { compile } from "tailwindcss";

const require = createRequire(import.meta.url);
const stylesheet = fileURLToPath(new URL("../app/globals.css", import.meta.url));
let css: string;

before(async () => {
	// Compile the real stylesheet, including Tailwind's defaults/preflight.
	// JSX/SSR class assertions alone missed the @theme inline font bypass.
	const compiler = await compile(await fs.readFile(stylesheet, "utf8"), {
		base: path.dirname(stylesheet),
		loadStylesheet: async (id, base) => {
			const resolved = require.resolve(id === "tailwindcss" ? "tailwindcss/index.css" : id, { paths: [base] });
			return { path: resolved, base: path.dirname(resolved), content: await fs.readFile(resolved, "utf8") };
		},
	});
	css = compiler.build([
		"font-prose",
		"font-sans",
		"font-title",
		"font-ui",
		"font-mono",
		"font-teacher",
		"font-student",
		"font-aside",
		"font-code",
	]);
});

function rules(selector: string): string[] {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]+)\\}`, "g"))].map(match => match[1]!);
}

// Centralized 6-voice classroom type contracts (text-behaviour.md):
// every voice utility reads its live runtime CSS variable so Appearance
// overrides apply cleanly without baking in defaults.
it("all 6 runtime voice utilities consume live CSS variables with bundled defaults", () => {
	const expected: Record<string, string> = {
		".font-prose": "--font-prose",
		".font-teacher": "--font-teacher",
		".font-title": "--font-title",
		".font-aside": "--font-aside",
		".font-student": "--font-student",
		".font-ui": "--font-ui",
		".font-sans": "--font-sans",
		".font-code": "--font-code",
		".font-mono": "--font-mono",
	};
	for (const [selector, token] of Object.entries(expected)) {
		assert.match(rules(selector).join("\n"), new RegExp(`font-family:\\s*var\\(${token}\\);`), selector);
	}
	assert.match(css, /--font-prose:\s*var\(--font-literata\), Georgia, Cambria, serif;/);
	assert.match(css, /--font-title:\s*var\(--font-literata\), Georgia, Cambria, serif;/);
	assert.match(css, /--font-ui:\s*var\(--font-google-sans\), ui-sans-serif, system-ui, sans-serif;/);
	assert.match(css, /--font-code:\s*var\(--font-jetbrains\), ui-monospace, SFMono-Regular, Menlo, monospace;/);
	assert.match(rules("body")[0]!, /font-family:\s*var\(--font-ui\);/);
});

it("semantic classroom classes bind to their canonical voice, scale, ink, and shaping tokens", () => {
	assert.match(rules(".lh-prose")[0]!, /font-family:\s*var\(--font-prose\);/);
	assert.match(rules(".lh-prose")[0]!, /font-size:\s*var\(--lh-prose-size\);/);
	assert.match(rules(".lh-prose")[0]!, /line-height:\s*var\(--lh-prose-leading\);/);
	assert.match(rules(".lh-prose")[0]!, /font-variant-ligatures:\s*var\(--lh-prose-ligatures, normal\);/);

	assert.match(rules(".lh-title")[0]!, /font-family:\s*var\(--font-title\);/);
	assert.match(rules(".lh-title")[0]!, /font-size:\s*var\(--lh-size-title\);/);
	assert.match(rules(".lh-hero")[0]!, /font-size:\s*var\(--lh-size-hero\);/);

	assert.match(rules(".lh-prompt")[0]!, /font-family:\s*var\(--font-teacher\);/);
	assert.match(rules(".lh-prompt")[0]!, /font-size:\s*var\(--lh-size-prompt\);/);
	assert.match(rules(".lh-option")[0]!, /font-family:\s*var\(--font-teacher\);/);
	assert.match(rules(".lh-option")[0]!, /font-size:\s*var\(--lh-size-option\);/);

	assert.match(rules(".lh-student")[0]!, /font-family:\s*var\(--font-student\);/);
	assert.match(rules(".lh-student")[0]!, /font-size:\s*var\(--lh-size-student\);/);
	assert.match(rules(".lh-student")[0]!, /color:\s*var\(--ink\);/);

	assert.match(rules(".lh-student-ruled")[0]!, /line-height:\s*var\(--lh-ruled-step, 33px\);/);
	assert.match(rules(".lh-thinking")[0]!, /font-family:\s*var\(--font-google-sans\), var\(--font-student\);/);
	assert.match(rules(".lh-thinking")[0]!, /font-style:\s*italic;/);
	assert.match(rules(".lh-aside")[0]!, /font-family:\s*var\(--font-aside\);/);
	assert.match(rules(".lh-aside")[0]!, /font-style:\s*italic;/);

	assert.match(rules(".font-title").join("\n"), /font-weight:\s*var\(--lh-heading-weight, 600\);/);
	for (const selector of [".font-prose", ".font-sans", ".font-ui"]) {
		assert.doesNotMatch(rules(selector).join("\n"), /font-size:|line-height:/);
	}
});
