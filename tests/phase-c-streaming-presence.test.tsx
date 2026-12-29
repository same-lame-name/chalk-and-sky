import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import {
	classifyToolPart,
	computeGlideScrollTop,
	computeTurnStageTarget,
	projectView,
	repairMathForDisplay,
	type LhMessage,
	type LhViewMessage,
} from "../src/core/index.ts";
import {
	deriveLivePresence,
} from "../components/teacher-presence.tsx";
import { BoardActivityRow } from "../components/board-activity-row.tsx";
import { BrailleSpinner } from "../components/braille-spinner.tsx";
import {
	computeSmoothRevealStep,
	snapSafeRevealIndex,
} from "../components/streaming/use-smooth-stream.ts";
import { MessageResponse } from "../components/ai-elements/message.tsx";
import { readSourceText } from "../components/selection-text.ts";
import { wrapRegionLabel } from "../components/graph-canvas.ts";

function assistantMsg(parts: LhViewMessage["parts"]): LhViewMessage {
	return { id: "a1", role: "assistant", parts };
}

describe("Phase C Redesign #1 — Bolted TurnActivityRail & Zero-Drift Presence", () => {
	it("classifyToolPart prevents null-rendering async jobs and streaming stubs from entering renderedParts", () => {
		assert.equal(classifyToolPart("send_to_user", "output-available"), "silent");
		assert.equal(classifyToolPart("plan_init", "output-available"), "silent");
		assert.equal(classifyToolPart("demo", "input-available"), "activity-rail");
		assert.equal(classifyToolPart("visual", "input-available"), "activity-rail");
		assert.equal(classifyToolPart("research", "input-available"), "activity-rail");
		assert.equal(classifyToolPart("pdf", "input-available"), "activity-rail");
		assert.equal(classifyToolPart("demo", "output-available"), "inline-card");
		assert.equal(classifyToolPart("pdf", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("research", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("probe_done", "input-streaming"), "activity-rail");
		assert.equal(classifyToolPart("probe_done", "input-available"), "activity-rail");
		assert.equal(classifyToolPart("probe_done", "output-available"), "inline-card");
		assert.equal(classifyToolPart("read", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("find_candidates", "output-available"), "activity-rail");
	});

	it("deriveLivePresence lets streaming visible prose supersede stale ACP nativeActivities", () => {
		const res = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [
				assistantMsg([
					{ type: "reasoning", text: "Planned the explanation" },
					{ type: "text", text: "Let's unpack the spectral theorem cleanly." },
				]),
			],
			nativeActivities: [
				{ chatId: "c1", id: "stale-1", kind: "read", path: "notes.md", status: "running" },
			],
		});
		assert.equal(res, null, "streaming prose must dissolve presence even if ACP activity is stale");
	});

	it("BoardActivityRow keeps identical fluid min-height token across active and settled states and BrailleSpinner centers at viewBox 0 0 4 6", () => {
		const spinnerHtml = renderToStaticMarkup(<BrailleSpinner />);
		assert.match(spinnerHtml, /viewBox="0 0 4 6"/);

		const activeHtml = renderToStaticMarkup(
			<BoardActivityRow state="active" label="Thinking it through…" />,
		);
		assert.match(activeHtml, /data-activity-state="active"/);
		assert.match(activeHtml, /min-h-\[var\(--lh-activity-row-min-h\)\]/);

		const settledHtml = renderToStaticMarkup(
			<BoardActivityRow state="expandable" label="Thought it through · Read notes.md">
				<span>Thoughts</span>
			</BoardActivityRow>,
		);
		assert.match(settledHtml, /data-activity-state="expandable"/);
		assert.match(settledHtml, /min-h-\[var\(--lh-activity-row-min-h\)\]/);
		assert.match(settledHtml, /Thought it through · Read notes\.md/);
	});

	it("#1018: projectView prunes empty settled thinking blocks", () => {
		const settledAssistant = {
			id: "m1",
			role: "assistant",
			provider: "anthropic",
			api: "anthropic-messages",
			model: "claude-sonnet-5",
			stopReason: "stop",
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			timestamp: 1,
			content: [
				{ type: "thinking", thinking: "   " },
				{ type: "text", text: "Hello!" },
			],
		} as unknown as LhMessage;
		const view = projectView([settledAssistant]);
		assert.equal(view[0]?.parts.some((p) => p.type === "reasoning"), false);
	});
});

describe("Phase C Redesign #2 — Nimble Streaming, Soft Scroll & Rendering Perf", () => {
	it("snapSafeRevealIndex preserves emoji surrogates, complete LaTeX spans, and Markdown links", () => {
		// Emoji surrogate pair (😀 is 2 UTF-16 code units at index 3..4)
		const withEmoji = "Hi 😀 there";
		const atHighSurrogate = snapSafeRevealIndex(withEmoji, 4);
		assert.ok(atHighSurrogate >= 5, "must not split UTF-16 surrogate pair");

		// Inline math span: never cut inside $x^2 + y^2$ when closer already arrived
		const withMath = "Consider $x^2 + y^2 = r^2$ carefully.";
		const midMath = snapSafeRevealIndex(withMath, 14);
		assert.ok(midMath === 9 || midMath >= 26, `expected clean boundary around math span, got ${midMath}`);

		// Markdown link: never cut mid-[docs](https://example.com)
		const withLink = "See [the guide](https://example.com/guide) now.";
		const midLink = snapSafeRevealIndex(withLink, 22);
		assert.ok(midLink === 4 || midLink >= 42, `expected clean boundary around link, got ${midLink}`);
	});

	it("computeSmoothRevealStep caps giant 2000-char dumps and drains briskly on turn end", () => {
		const giantStep = computeSmoothRevealStep(2000, 16.67, false);
		assert.ok(giantStep > 0 && giantStep <= 45, `giant dump step should be velocity-capped, got ${giantStep}`);
		const drainStep = computeSmoothRevealStep(60, 16.67, true);
		assert.ok(drainStep >= 10, `drain step should finish tail briskly, got ${drainStep}`);
	});

	it("computeGlideScrollTop eases smoothly without overshoot and computeTurnStageTarget protects line 1", () => {
		const mid = computeGlideScrollTop({
			startScrollTop: 0,
			targetScrollTop: 1200,
			elapsedMs: 120,
			durationMs: 240,
			reducedMotion: false,
		});
		assert.ok(mid.scrollTop > 0 && mid.scrollTop < 1200 && !mid.done);
		const instant = computeGlideScrollTop({
			startScrollTop: 0,
			targetScrollTop: 1200,
			elapsedMs: 0,
			durationMs: 240,
			reducedMotion: true,
		});
		assert.deepEqual(instant, { scrollTop: 1200, done: true });

		const stage = computeTurnStageTarget({
			promptTopInContent: 500,
			promptHeight: 48,
			viewportHeight: 700,
			overlayBandHeight: 200,
			naturalContentHeightWithoutRunway: 900,
			topPaddingPx: 24,
		});
		assert.equal(stage.targetScrollTop, 476);
		assert.equal(stage.usedTallCommitCap, false);
	});

	it("#1123 & #784 & md-nobreak: static math keeps intervals intact, emits HTML-only KaTeX with data-tex, and glues punctuation", () => {
		const html = renderToStaticMarkup(
			<MessageResponse mode="static">{"Interval $[n,\\infty)$, and `x`."}</MessageResponse>,
		);
		assert.doesNotMatch(html, /streamdown:incomplete-link/, "static math interval must not be treated as incomplete link");
		assert.doesNotMatch(html, /<math[\s>]/, "HTML-only KaTeX omits duplicate MathML subtree");
		assert.match(html, /data-tex="\[n,\\infty\)"/, "KaTeX span preserves TeX source in data-tex");
		assert.match(html, /class="lh-nobreak"/, "adjacent punctuation glued to inline math/code");

		// Verify selection-text.ts extracts TeX cleanly from data-tex
		const dom = parseHTML(`<div data-source-message-id="m1">${html}</div>`);
		const { text } = readSourceText([dom.document.querySelector('[data-source-message-id="m1"]')!]);
		assert.ok(text.includes("$[n,\\infty)$"), `selection-text should recover TeX from data-tex, got: ${text}`);
	});

	it("#1107 & 8ff4e990: recovers over-escaped control spaces before units and wraps emoji labels by grapheme", () => {
		assert.equal(repairMathForDisplay("$5\\\\ \\\\text{m}$"), "$5\\ \\text{m}$");
		assert.equal(repairMathForDisplay("`$x^2$`"), "$x^2$", "preserves Chalk & Sky unwrapBacktickedMath");

		// Flag emoji 🇸🇪 is 4 UTF-16 code units (2 regional indicators) = 1 grapheme
		const lines = wrapRegionLabel("🇸🇪🇸🇪🇸🇪", 2, 2, (s) => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)).length);
		assert.equal(lines[0], "🇸🇪🇸🇪");
		assert.equal(lines[1], "🇸🇪");
	});
});
