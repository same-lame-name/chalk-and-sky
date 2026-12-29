import React, { act, memo } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import type { BlockProps } from "streamdown";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { ClassroomText } = await import("../components/classroom-text.tsx");
const { MessageResponse, StableStreamdownBlock } = await import("../components/ai-elements/message.tsx");
const {
	SMOOTH_STREAM_CADENCE_MS,
	SMOOTH_STREAM_DRAIN_CADENCE_MS,
	SMOOTH_STREAM_HOLD_TIMEOUT_MS,
	snapSafeRevealIndex,
	useSmoothStream,
} = await import("../components/streaming/use-smooth-stream.ts");

const COMPLEX_DOC_PREFIX = [
	"First paragraph with display math:\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$",
	"| Term | Value |\n| --- | --- |\n| Alpha | $a_1$ |\n| Beta | $b_2$ |",
	"1. First list item.\n\n   Continuation paragraph inside item 1.\n\n2. Second list item.",
	"> [!IMPORTANT]\n> Load-bearing idea paragraph 1.\n>\n> Load-bearing idea paragraph 2.",
	"```ts\nconst sum = (a: number, b: number) => a + b;\n```",
].join("\n\n");

const INTERVAL_TAIL = "Finally consider the half-open interval $[n,\\infty)$, and `x`.";

describe("Phase 4 — Zero End-of-Turn Remount Cliff & $[n,\\infty)$ Interval Safety", () => {
	it("keeps settled KaTeX, GFM table, list, [!IMPORTANT] callout, and code DOM nodes mounted identically across streaming -> settled while repairing $[n,\\infty)$", async () => {
		dom.document.documentElement.dataset.lhReducedMotion = "true";
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const fullDoc = `${COMPLEX_DOC_PREFIX}\n\n${INTERVAL_TAIL}`;

		try {
			// Step 1: Mount while streaming is active (instant reveal under reduced motion)
			await act(async () => {
				root.render(<ClassroomText streaming={true}>{fullDoc}</ClassroomText>);
			});

			const mathBefore = host.querySelector('[data-testid="md-math"]');
			const tableBefore = host.querySelector('[data-testid="md-table"]');
			const calloutBefore = host.querySelector('[data-testid="md-callout"]');
			const codeBefore = host.querySelector('[data-testid="md-code"]');
			assert.ok(mathBefore, "display math rendered during streaming");
			assert.ok(tableBefore, "GFM table rendered during streaming");
			assert.ok(calloutBefore, "[!IMPORTANT] callout rendered during streaming");
			assert.ok(codeBefore, "fenced code block rendered during streaming");

			// Step 2: Turn settles (streaming: true -> false)
			await act(async () => {
				root.render(<ClassroomText streaming={false}>{fullDoc}</ClassroomText>);
			});

			// Exact same DOM element identity proves ZERO unmount/remount of settled blocks
			assert.strictEqual(host.querySelector('[data-testid="md-math"]'), mathBefore, "KaTeX display block must not remount on settle");
			assert.strictEqual(host.querySelector('[data-testid="md-table"]'), tableBefore, "GFM table must not remount on settle");
			assert.strictEqual(host.querySelector('[data-testid="md-callout"]'), calloutBefore, "[!IMPORTANT] callout must not remount on settle");
			assert.strictEqual(host.querySelector('[data-testid="md-code"]'), codeBefore, "code block must not remount on settle");

			// Settled $[n,\infty)$ interval MUST render cleanly with zero streamdown:incomplete-link artifact
			assert.doesNotMatch(host.innerHTML, /streamdown:incomplete-link/, "settled math interval must not contain incomplete-link artifact");
			assert.match(host.innerHTML, /data-tex="\[n,\\infty\)"/, "settled interval renders as clean KaTeX");
			assert.ok(host.querySelector("ol"), "multi-paragraph ordered list stays intact");
			assert.equal(host.querySelectorAll('[data-testid="md-callout"] p').length, 2, "multi-paragraph [!IMPORTANT] callout stays intact");
		} finally {
			delete dom.document.documentElement.dataset.lhReducedMotion;
			await act(async () => root.unmount());
			host.remove();
		}
	});

	it("StableStreamdownBlock performs 0 re-renders on settled blocks 0..N-2 when isAnimating flips true -> false", async () => {
		const counts = new Map<number, number>();
		const TrackedInner = memo((props: BlockProps) => {
			counts.set(props.index, (counts.get(props.index) ?? 0) + 1);
			return <StableStreamdownBlock {...props} />;
		});
		const TrackedBlock = memo(
			(props: BlockProps) => <TrackedInner {...props} />,
			(prev, next) => {
				// Mirror StableStreamdownBlock's comparator to verify Streamdown passes
				// element-identical plugin arrays across isAnimating: true -> false.
				const sameArr = (a?: readonly unknown[], b?: readonly unknown[]) =>
					a === b || (Boolean(a && b) && a!.length === b!.length && a!.every((v, i) => v === b![i]));
				return (
					prev.content === next.content &&
					prev.shouldNormalizeHtmlIndentation === next.shouldNormalizeHtmlIndentation &&
					prev.index === next.index &&
					prev.isIncomplete === next.isIncomplete &&
					prev.dir === next.dir &&
					prev.animatePlugin === next.animatePlugin &&
					sameArr(prev.rehypePlugins as readonly unknown[] | undefined, next.rehypePlugins as readonly unknown[] | undefined) &&
					sameArr(prev.remarkPlugins as readonly unknown[] | undefined, next.remarkPlugins as readonly unknown[] | undefined)
				);
			},
		);

		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const doc = `Block zero settled prose.\n\nBlock one with $E = mc^2$.\n\n${INTERVAL_TAIL}`;

		try {
			await act(async () => {
				root.render(
					<MessageResponse mode="streaming" streaming={true} isAnimating={true} BlockComponent={TrackedBlock}>
						{doc}
					</MessageResponse>,
				);
			});
			// Streamdown's parseMarkdownIntoBlocks emits "\n\n" separator blocks, so the
			// three content blocks live at indices 0, 2, and 4 (tail).
			const b0Before = counts.get(0) ?? 0;
			const b2Before = counts.get(2) ?? 0;
			const tailIndex = Math.max(...counts.keys());
			const tailBefore = counts.get(tailIndex) ?? 0;
			assert.ok(b0Before >= 1 && b2Before >= 1 && tailBefore >= 1 && tailIndex > 2);

			// Settle turn: streaming & isAnimating flip true -> false while mode stays "streaming"
			await act(async () => {
				root.render(
					<MessageResponse mode="streaming" streaming={false} isAnimating={false} BlockComponent={TrackedBlock}>
						{doc}
					</MessageResponse>,
				);
			});

			assert.equal(counts.get(0), b0Before, "settled block 0 must have 0 re-renders on settle");
			assert.equal(counts.get(2), b2Before, "settled block 2 must have 0 re-renders on settle");
			assert.ok((counts.get(tailIndex) ?? 0) > tailBefore, "tail block updates cleanly to clear remend artifact");
			assert.doesNotMatch(host.innerHTML, /streamdown:incomplete-link/);
			assert.match(host.innerHTML, /data-tex="\[n,\\infty\)"/);
		} finally {
			await act(async () => root.unmount());
			host.remove();
		}
	});
});

describe("Phase 4 — Cadenced ~38ms Phrase Pour (useSmoothStream)", () => {
	it("exports calm ~38ms active cadence and ~24ms drain cadence", () => {
		assert.equal(SMOOTH_STREAM_CADENCE_MS, 38);
		assert.equal(SMOOTH_STREAM_DRAIN_CADENCE_MS, 24);
	});

	it("cadences rapid SSE token bursts without resetting timers, drains in <= 250ms, and bypasses instantly under reduced motion", async () => {
		delete dom.document.documentElement.dataset.lhReducedMotion;
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);

		const snapshots: Array<{ text: string; isRevealing: boolean; at: number }> = [];
		function Probe({ source, active }: { source: string; active: boolean }) {
			const res = useSmoothStream(source, active);
			snapshots.push({ text: res.text, isRevealing: res.isRevealing, at: performance.now() });
			return <div data-testid="probe">{res.text}</div>;
		}

		try {
			const words = "Understanding deep structure beats memorizing loose formulas every single day in the study.".split(" ");
			let acc = "";
			// Burst 14 SSE token updates rapidly (~10ms apart = 140ms total)
			for (let i = 0; i < words.length; i++) {
				acc = i === 0 ? words[0]! : `${acc} ${words[i]!}`;
				const current = acc;
				await act(async () => {
					root.render(<Probe source={current} active={true} />);
				});
				await act(async () => {
					await new Promise((r) => setTimeout(r, 8));
				});
			}

			// Count unique text reveals while streaming: cadenced ~38ms pour must produce
			// significantly fewer visual text updates than raw 60-120fps / per-token slicing.
			const uniqueReveals = new Set(snapshots.map((s) => s.text));
			assert.ok(uniqueReveals.size >= 2, "must reveal incrementally while streaming");
			assert.ok(
				uniqueReveals.size <= 10,
				`cadenced ~38ms pour should batch rapid token bursts cleanly, got ${uniqueReveals.size} reveals`,
			);

			// End stream -> drains completely within <= 250ms and settles isRevealing=false
			const drainStart = performance.now();
			await act(async () => {
				root.render(<Probe source={acc} active={false} />);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 260));
			});
			const last = snapshots.at(-1)!;
			assert.equal(last.text, acc);
			assert.equal(last.isRevealing, false);
			assert.ok(performance.now() - drainStart < 450);

			// Reduced motion bypasses immediately in 0ms
			dom.document.documentElement.dataset.lhReducedMotion = "true";
			await act(async () => root.unmount());
			const root2 = createRoot(host);
			snapshots.length = 0;
			await act(async () => {
				root2.render(<Probe source="Instant reduced-motion arrival." active={true} />);
			});
			assert.equal(snapshots.at(-1)?.text, "Instant reduced-motion arrival.");
			assert.equal(snapshots.at(-1)?.isRevealing, false);
			await act(async () => root2.unmount());
		} finally {
			delete dom.document.documentElement.dataset.lhReducedMotion;
			host.remove();
		}
	});

	it("holds back unclosed LaTeX and Markdown links cleanly, avoids currency false holds, and releases malformed openers once after 650ms (UI-WS1, R13)", async () => {
		delete dom.document.documentElement.dataset.lhReducedMotion;
		assert.equal(SMOOTH_STREAM_HOLD_TIMEOUT_MS, 650);

		// Pure snapSafeRevealIndex checks
		assert.equal(
			snapSafeRevealIndex("$\\frac{a", 8, { allowIncompleteHoldback: true }),
			0,
			"unclosed inline math at index 0 holds at 0",
		);
		assert.equal(
			snapSafeRevealIndex("See [docs](https://ex", 21, { allowIncompleteHoldback: true }),
			4,
			"unclosed markdown link holds right before [",
		);
		assert.equal(
			snapSafeRevealIndex("It costs $ 50 today", 19, { allowIncompleteHoldback: true }),
			19,
			"literal currency `$ 50` must not falsely hold",
		);

		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		let latest = { text: "", isRevealing: false };
		function Probe({ source, active }: { source: string; active: boolean }) {
			latest = useSmoothStream(source, active);
			return <div>{latest.text}</div>;
		}

		try {
			// 1. Unclosed inline LaTeX at index 0 holds across multiple 38ms ticks without leaking raw `$`
			await act(async () => {
				root.render(<Probe source={"$\\frac{a"} active={true} />);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 140));
			});
			assert.equal(latest.text, "", "must not leak raw unclosed TeX while waiting for closer");

			// Once closing `$` arrives, the whole formula reveals cleanly
			await act(async () => {
				root.render(<Probe source={"$\\frac{a}{b}$"} active={true} />);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 90));
			});
			assert.equal(latest.text, "$\\frac{a}{b}$");

			// 2. Malformed unclosed `$` waits at most ONE 650ms window, then pours smoothly at 26Hz (R13)
			await act(async () => root.unmount());
			const root2 = createRoot(host);
			const malformed = "$oops never closes so it must pour smoothly after the single 650ms safety timeout";
			await act(async () => {
				root2.render(<Probe source={malformed} active={true} />);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 150));
			});
			assert.equal(latest.text, "", "still holding before 650ms safety timeout");

			// Wait past 650ms + ~500ms headroom under parallel CI load for smooth 26Hz pour (NOT 1 char per 650ms!)
			await act(async () => {
				await new Promise((r) => setTimeout(r, 1150));
			});
			assert.equal(latest.text, malformed, "malformed unclosed opener must release once and finish pouring smoothly");
			await act(async () => root2.unmount());
		} finally {
			delete dom.document.documentElement.dataset.lhReducedMotion;
			host.remove();
		}
	});
});
