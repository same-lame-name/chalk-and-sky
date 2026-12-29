import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { serializeCitation, type SideChatThread } from "../src/core/index.ts";
import {
	collectSideThreadCitations,
	hitTestSideNoteRanges,
	syncSideNoteHighlights,
	type ResolvedSideNoteRange,
} from "../components/citation-source.ts";
import { SideEntryPill } from "../components/side-thread.tsx";

(globalThis as Record<string, unknown>).React = React;

function makeThread(overrides: Partial<SideChatThread> & { id: string; messageId: string }): SideChatThread {
	return {
		id: overrides.id,
		anchor: {
			messageId: overrides.messageId,
			partId: `${overrides.messageId}-t0`,
			blockIndex: 0,
			blockText: "This teaching segment.",
		},
		open: false,
		createdAt: "2026-11-23T00:00:00Z",
		messages: overrides.messages ?? [],
	};
}

describe("collectSideThreadCitations", () => {
	it("extracts canonical quoteCitations, falls back to legacy quotes, and deduplicates", () => {
		const link = serializeCitation({
			version: 1,
			chatId: "chat_1",
			messageId: "msg_a",
			text: "Think of mastery as a light switch that only flips one way: on.",
			start: 27,
			end: 90,
			prefix: "That's exactly the right itch. ",
			suffix: " Between two questions",
		});
		const otherChatLink = serializeCitation({
			version: 1,
			chatId: "chat_other",
			messageId: "msg_z",
			text: "Foreign chat passage",
			start: 0,
			end: 20,
			prefix: "",
			suffix: "",
		});
		const threads: SideChatThread[] = [
			makeThread({
				id: "side_msg_a",
				messageId: "msg_a",
				messages: [
					{
						id: "u1",
						role: "user",
						text: "Can it flip back?",
						quotes: ["Think of mastery as a light switch that only flips one way: on."],
						quoteCitations: [link, link, otherChatLink],
						at: "2026-11-23T00:00:01Z",
					},
					{
						id: "a1",
						role: "assistant",
						text: "In standard BKT, forgetting is zero.",
						at: "2026-11-23T00:00:02Z",
					},
				],
			}),
			makeThread({
				id: "side_msg_b",
				messageId: "msg_b",
				messages: [
					{
						id: "u2",
						role: "user",
						text: "Legacy quote?",
						quotes: ["Legacy quoted sentence"],
						at: "2026-11-23T00:00:03Z",
					},
				],
			}),
		];

		const items = collectSideThreadCitations(threads, "chat_1");
		assert.equal(items.length, 2);
		assert.equal(items[0]!.threadId, "side_msg_a");
		assert.equal(items[0]!.segmentId, "msg_a");
		assert.equal(items[0]!.citation.messageId, "msg_a");
		assert.equal(items[0]!.citation.start, 27);
		assert.equal(items[1]!.threadId, "side_msg_b");
		assert.equal(items[1]!.citation.text, "Legacy quoted sentence");
		assert.equal(items[1]!.citation.messageId, "msg_b");
	});
});

describe("syncSideNoteHighlights & hitTestSideNoteRanges", () => {
	it("registers resolved ranges into CSS.highlights without mutating DOM and cleans up cleanly", () => {
		const dom = parseHTML(
			'<html><head></head><body><div id="transcript"><div data-source-message-id="msg_a"><p>That\'s exactly the right itch. Think of mastery as a light switch that only flips one way: on. Between two questions.</p></div></div></body></html>',
		);
		// linkedom's createRange omits setStart/setEnd; supply a minimal Range shim.
		(dom.document as unknown as { createRange: () => unknown }).createRange = () => {
			const r = {
				startContainer: null as Node | null,
				startOffset: 0,
				endContainer: null as Node | null,
				endOffset: 0,
				setStart(node: Node, offset: number) { r.startContainer = node; r.startOffset = offset; },
				setEnd(node: Node, offset: number) { r.endContainer = node; r.endOffset = offset; },
				setStartBefore(node: Node) { r.startContainer = node; r.startOffset = 0; },
				setEndAfter(node: Node) { r.endContainer = node; r.endOffset = 0; },
			};
			return r;
		};
		const globals = globalThis as Record<string, unknown>;
		const prev = new Map<string, PropertyDescriptor | undefined>();
		const store = new Map<string, unknown>();
		class FakeHighlight {
			ranges: Range[];
			constructor(...ranges: Range[]) {
				this.ranges = ranges;
			}
		}
		for (const [key, value] of Object.entries({
			document: dom.document,
			CSS: { highlights: store },
			Highlight: FakeHighlight,
		})) {
			prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
			Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
		}
		try {
			const transcript = dom.document.getElementById("transcript")! as unknown as HTMLElement;
			const beforeHtml = transcript.innerHTML;
			const items = collectSideThreadCitations(
				[
					makeThread({
						id: "side_msg_a",
						messageId: "msg_a",
						messages: [
							{
								id: "u1",
								role: "user",
								text: "Wait, why one way?",
								quotes: ["Think of mastery as a light switch that only flips one way: on."],
								at: "2026-11-23T00:00:01Z",
							},
						],
					}),
				],
				"chat_1",
			);
			const { ranges, cleanup } = syncSideNoteHighlights(transcript, items);
			assert.equal(ranges.length, 1);
			assert.equal(ranges[0]!.segmentId, "msg_a");
			assert.equal(transcript.innerHTML, beforeHtml, "React-owned transcript DOM is never mutated");
			const registered = store.get("lh-side-note") as FakeHighlight | undefined;
			assert.ok(registered instanceof FakeHighlight);
			assert.equal(registered.ranges.length, 1);
			assert.match(dom.document.getElementById("lh-citation-style")?.textContent ?? "", /::highlight\(lh-side-note\)/);
			cleanup();
			assert.equal(store.has("lh-side-note"), false);
		} finally {
			for (const [key, descriptor] of prev) {
				if (descriptor) Object.defineProperty(globalThis, key, descriptor);
				else delete globals[key];
			}
		}
	});

	it("hitTestSideNoteRanges matches pointer coordinates inside highlighted rects and ignores misses", () => {
		const fakeRange = {
			getClientRects: () => [
				{ left: 100, right: 320, top: 40, bottom: 64, width: 220, height: 24 },
			],
		} as unknown as Range;
		const entries: ResolvedSideNoteRange[] = [{ threadId: "side_msg_a", segmentId: "msg_a", range: fakeRange }];
		assert.equal(hitTestSideNoteRanges(entries, 150, 50)?.segmentId, "msg_a");
		assert.equal(hitTestSideNoteRanges(entries, 99, 50)?.segmentId, "msg_a", "2px hit tolerance");
		assert.equal(hitTestSideNoteRanges(entries, 20, 20), null);
	});
});

describe("SideEntryPill", () => {
	it("renders the clickable N side note pill when notes exist and the quiet ghost trigger when empty", () => {
		const empty = parseHTML(
			`<html><body>${renderToStaticMarkup(<SideEntryPill segmentId="msg_1" noteCount={0} onOpen={() => {}} />)}</body></html>`,
		).document;
		const emptyBtn = empty.querySelector('[data-testid="side-conversation-button"]')!;
		assert.equal(emptyBtn.getAttribute("data-has-history"), "false");
		assert.equal(emptyBtn.getAttribute("aria-label"), "Side notes");
		assert.equal(emptyBtn.textContent?.trim(), "Side notes");

		const one = parseHTML(
			`<html><body>${renderToStaticMarkup(<SideEntryPill segmentId="msg_1" noteCount={1} onOpen={() => {}} />)}</body></html>`,
		).document;
		const oneBtn = one.querySelector('[data-testid="side-conversation-button"]')!;
		assert.equal(oneBtn.getAttribute("data-has-history"), "true");
		assert.equal(oneBtn.getAttribute("data-side-segment-id"), "msg_1");
		assert.equal(oneBtn.getAttribute("aria-label"), "Open side conversation (1)");
		assert.equal(oneBtn.textContent?.trim(), "1 side note");
		assert.ok(oneBtn.className.includes("bg-[var(--ink-wash)]"));
		assert.ok(oneBtn.className.includes("text-[var(--ink)]"));

		const many = parseHTML(
			`<html><body>${renderToStaticMarkup(<SideEntryPill segmentId="msg_1" noteCount={3} onOpen={() => {}} />)}</body></html>`,
		).document;
		assert.equal(many.querySelector('[data-testid="side-conversation-button"]')!.textContent?.trim(), "3 side notes");
	});
});
