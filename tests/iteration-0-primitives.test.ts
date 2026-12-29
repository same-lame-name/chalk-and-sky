import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { firstSentence, safeFirstSentence } from "../components/practice-cards.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import { actionForBinding, KEYBOARD_ACTIONS } from "../src/core/keyboard.ts";
import {
	PLUGIN_PLATE_TONES,
	PLUGIN_THEME_ROLE_TOKENS,
	PLUGIN_TYPOGRAPHY_TOKENS,
} from "../src/core/plugin-ui.ts";

describe("Phase 1A · Plugin SDK role-token contract (E10 closed) & retired CONSTRUCTION registry", () => {
	it("exports formalized theme, typography, and plate-tone tokens and retires components/construction.ts", () => {
		assert.ok(PLUGIN_THEME_ROLE_TOKENS.includes("--board"));
		assert.ok(PLUGIN_THEME_ROLE_TOKENS.includes("--chalk"));
		assert.ok(PLUGIN_THEME_ROLE_TOKENS.includes("--ink"));
		assert.ok(PLUGIN_THEME_ROLE_TOKENS.includes("--exhibit-paper-plate"));
		assert.ok(PLUGIN_TYPOGRAPHY_TOKENS.includes("--font-teacher"));
		assert.ok(PLUGIN_TYPOGRAPHY_TOKENS.includes("--font-student"));
		assert.ok(PLUGIN_TYPOGRAPHY_TOKENS.includes("--font-code"));
		assert.deepEqual([...PLUGIN_PLATE_TONES], ["canvas", "paper", "chalk"]);
		const root = path.resolve(import.meta.dirname, "..");
		assert.equal(fs.existsSync(path.join(root, "components/construction.ts")), false);
		assert.equal(fs.existsSync(path.join(root, "components/construction-stand.tsx")), false);
	});
});

describe("Iteration 0 · math-safe safeFirstSentence / firstSentence", () => {
	it("aliases firstSentence to safeFirstSentence", () => {
		assert.equal(firstSentence, safeFirstSentence);
	});

	it("extracts a plain first sentence cleanly", () => {
		assert.equal(
			safeFirstSentence("First sentence here. Second sentence follows."),
			"First sentence here.",
		);
	});

	it("preserves complete inline $...$ LaTeX spans without splitting on decimals or punctuation inside math", () => {
		const input =
			"The minus sign converts subtraction into adding the opposite: $a - b = a + (-b)$. That is why $4 - (-6) = 4 + 6 = 10$.";
		assert.equal(
			safeFirstSentence(input),
			"The minus sign converts subtraction into adding the opposite: $a - b = a + (-b)$.",
		);
		assert.equal(
			safeFirstSentence("Update belief $P(L_t) = 0.70$ before item 2. Next step follows."),
			"Update belief $P(L_t) = 0.70$ before item 2.",
		);
	});

	it("never slices inside display $$...$$ spans or leaves unbalanced $ on long (>220 char) single sentences", () => {
		const longPrefix = "a ".repeat(96); // 192 chars; equation opens around char 207 and crosses the 220 soft cap
		const input = `${longPrefix}so the rule is $P(L_t \\mid L_{t-1}) = L_{t-1} + (1 - L_{t-1}) \\cdot P(T)$ without ending early`;
		const out = safeFirstSentence(input);
		const dollarCount = (out.match(/(?<!\\)\$/g) ?? []).length;
		assert.equal(dollarCount % 2, 0, "dollar delimiters must remain balanced");
		assert.ok(out.includes("$P(L_t \\mid L_{t-1}) = L_{t-1} + (1 - L_{t-1}) \\cdot P(T)$"));
		assert.ok(out.endsWith("…"));

		const displayInput = "Consider $$x = 1. 2 + 3.$$ Then conclude.";
		assert.equal(safeFirstSentence(displayInput), "Consider $$x = 1. 2 + 3.$$ Then conclude.");
	});

	it("never slices inside LaTeX \\[...\\] or \\(...\\) spans on long single sentences", () => {
		const input = String.raw`The excess risk decomposes into two non-negative terms for every hypothesis class and sample size: \[ R(\hat h) = \underbrace{R(h^\star_{\text{Bayes}})}_{\text{Bayes risk}} + \underbrace{\big(R(h^\star_{\mathcal{H}}) - R(h^\star_{\text{Bayes}})\big)}_{\text{approximation error}} \] with \(p^- = 0.44\) intact.`;
		const out = safeFirstSentence(input);
		assert.ok(out.includes(String.raw`\[`), "opening \\[ preserved");
		assert.ok(out.includes(String.raw`\]`), "closing \\] preserved without mid-equation truncation");
	});
});

describe("Iteration 4 · Backstage shortcut retired cleanly", () => {
	it("no longer registers toggle-backstage on mod+i", () => {
		assert.equal(actionForBinding("mod+i"), undefined);
		assert.equal(KEYBOARD_ACTIONS.some((a) => (a.id as string) === "toggle-backstage"), false);
	});
});

describe("Iteration 0 · VOICE human copy keys", () => {
	it("exposes human status, knowledge, and session control copy without Backstage", () => {
		assert.equal(VOICE.lessons.yourTurn, "Your turn");
		assert.equal(VOICE.lessons.problemOpen, "Problem open");
		assert.equal(VOICE.knowledge.title, "Your Sky");
		assert.equal(VOICE.knowledge.index, "All ideas");
		assert.equal(VOICE.sessionControls.skyAddAction, "Add to Sky");
		assert.equal(VOICE.sessionControls.skyUpToDate, "Your Sky is up to date.");
		assert.equal(Object.hasOwn(VOICE, "backstage"), false);
	});
});
