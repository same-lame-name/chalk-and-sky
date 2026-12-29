import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { TeacherMark, CautionUnderline, InkRing, TitleUnderline } from "../components/teacher-mark.tsx";
import { MARK_PATHS } from "../components/teacher-mark-paths.ts";
import { Fold } from "../components/fold.tsx";
import { Button } from "../components/ui/button.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { Patch } from "../components/board/patch.tsx";
import { Prompt } from "../components/board/prompt.tsx";
import { OptionList, OptionRow, optionLetter } from "../components/board/option-list.tsx";
import { VOICE } from "../components/teacher-voice.ts";

// The shared kit (REVAMP-SPEC §6.1 F2). Items build only from these, so
// their contracts are pinned here.

describe("TeacherMark", () => {
	it("is a drawn stroke with a spoken word, never a glyph", () => {
		for (const kind of ["tick", "not-yet", "look-here", "set-aside"] as const) {
			const html = renderToStaticMarkup(<TeacherMark kind={kind} />);
			assert.match(html, new RegExp(`data-teacher-mark="${kind}"`));
			assert.match(html, /<path[^>]+stroke-linecap="round"/);
			assert.match(html, /class="sr-only"/);
			assert.ok(!/[✓✔✗✘×]/.test(html), "no unicode marks");
		}
		assert.match(renderToStaticMarkup(<TeacherMark kind="tick" />), /Right/);
		assert.match(renderToStaticMarkup(<TeacherMark kind="not-yet" />), /Not yet/);
		assert.match(renderToStaticMarkup(<TeacherMark kind="look-here" />), /Look here/);
	});
	it("uses role colours only", () => {
		assert.match(renderToStaticMarkup(<TeacherMark kind="tick" />), /color:var\(--tick\)/);
		assert.match(renderToStaticMarkup(<TeacherMark kind="look-here" />), /color:var\(--tick\)/);
		assert.match(renderToStaticMarkup(<TeacherMark kind="not-yet" />), /color:var\(--miss\)/);
		assert.match(renderToStaticMarkup(<TeacherMark kind="plan-current" />), /color:var\(--ink\)/);
	});
	it("shows the word when asked, and speaks srText when given", () => {
		const html = renderToStaticMarkup(<TeacherMark kind="not-yet" word="Not yet" srText="Marked not yet. The answer was b." />);
		assert.match(html, /font-semibold">Not yet</);
		assert.match(html, /Marked not yet\. The answer was b\./);
	});
	it("plan marks: visited is a dot, never a tick", () => {
		const html = renderToStaticMarkup(<TeacherMark kind="plan-visited" />);
		assert.ok(!html.includes(MARK_PATHS.tick.paths[0]), "visited is not a tick");
	});
	it("caution underline, ink ring and title underline draw their strokes", () => {
		assert.match(renderToStaticMarkup(<CautionUnderline>Careful</CautionUnderline>), /data-teacher-mark="caution"/);
		assert.match(renderToStaticMarkup(<InkRing on>x</InkRing>), /data-ink-ring/);
		assert.ok(!renderToStaticMarkup(<InkRing on={false}>x</InkRing>).includes("data-ink-ring"));
		assert.match(renderToStaticMarkup(<TitleUnderline />), /preserveAspectRatio="none"/);
	});
	it("path data is plain and copyable (no React import in the paths module)", () => {
		const src = readFileSync(new URL("../components/teacher-mark-paths.ts", import.meta.url), "utf8");
		assert.ok(!/from "react"/.test(src));
	});
});

describe("Fold", () => {
	it("folded: one summary button, body kept in the DOM collapsed via CSS Grid + inert", () => {
		const html = renderToStaticMarkup(<Fold summary="You circled b. Right.">BODY</Fold>);
		assert.match(html, /aria-expanded="false"/);
		assert.match(html, /data-fold="folded"/);
		assert.match(html, /\[overflow-anchor:none\]/);
		assert.match(html, /data-fold-body=""[^>]*grid-rows-\[0fr\]/);
		assert.match(html, /inert=""/);
		assert.match(html, /BODY/);
	});
	it("open: the body expands smoothly via CSS Grid without inert", () => {
		const html = renderToStaticMarkup(<Fold summary="s" defaultOpen>BODY</Fold>);
		assert.match(html, /aria-expanded="true"/);
		assert.match(html, /data-fold="open"/);
		assert.match(html, /data-fold-body=""[^>]*grid-rows-\[1fr\]/);
		assert.doesNotMatch(html, /inert=""/);
	});
});

describe("OptionList / OptionRow", () => {
	it("lettered lines, ink ring on the chosen one, radio semantics", () => {
		const html = renderToStaticMarkup(
			<OptionList>
				<OptionRow letter={optionLetter(0)} selected={false}>One</OptionRow>
				<OptionRow letter={optionLetter(1)} selected kbdRow={1}>Two</OptionRow>
			</OptionList>,
		);
		assert.match(html, /role="radiogroup"/);
		assert.match(html, /role="radio" aria-checked="false"/);
		assert.match(html, /role="radio" aria-checked="true" data-kbdrow="1"/);
		assert.equal((html.match(/data-ink-ring/g) ?? []).length, 1, "one ring");
		assert.match(html, />a</);
		assert.match(html, />b</);
		assert.ok(!/border-primary|bg-accent|rounded-full border/.test(html), "no radio dots or boxed rows");
	});
	it("multi uses checkbox semantics", () => {
		const html = renderToStaticMarkup(
			<OptionList multi>
				<OptionRow role="checkbox" selected>One</OptionRow>
			</OptionList>,
		);
		assert.match(html, /role="group"/);
		assert.match(html, /role="checkbox" aria-checked="true"/);
	});
});

describe("buttons, kbd, patch, prompt", () => {
	it("ink and quiet variants at the board size", () => {
		const ink = renderToStaticMarkup(<Button variant="ink" size="board">Go <Kbd>Enter</Kbd></Button>);
		assert.match(ink, /data-variant="ink"/);
		assert.match(ink, /bg-\[var\(--ink\)\]/);
		assert.match(ink, /h-\[46px\]/);
		assert.match(ink, /<kbd/);
		assert.match(renderToStaticMarkup(<Button variant="quiet">No</Button>), /border-\[var\(--line\)\]/);
	});
	it("patch is board-raised with the column bleed; prompt carries its framing line", () => {
		assert.match(renderToStaticMarkup(<Patch>x</Patch>), /bg-\[var\(--board-raised\)\].*sm:-mx-7/);
		assert.ok(!renderToStaticMarkup(<Patch bleed={false}>x</Patch>).includes("-mx-7"));
		const p = renderToStaticMarkup(<Prompt framing="A bet, not a test.">Q?</Prompt>);
		assert.match(p, /data-prompt/);
		assert.match(p, /data-framing[^>]*>A bet, not a test\./);
	});
});

describe("teacher voice", () => {
	it("never names the machinery", () => {
		const flat = JSON.stringify(VOICE, (_k, v) => (typeof v === "function" ? v(1, 2, "x") : v));
		for (const word of [/\btool\b/i, /\bagent\b/i, /dispatch/i, /\bJSON\b/, /\bmodel\b/i, /mastered/i]) {
			assert.ok(!word.test(flat), `no ${word}`);
		}
	});
	it("templated lines only state what they're given", () => {
		assert.equal(VOICE.question.foldRight(), "Right.");
		assert.equal(VOICE.question.foldRight(60), "Right, and you were 60% sure.");
		assert.equal(VOICE.practice.finished(2), "Finished sitting · 2 problems");
		assert.equal(VOICE.practice.finished(1, 24), "Finished sitting · 1 problem · 24 minutes");
	});
});
