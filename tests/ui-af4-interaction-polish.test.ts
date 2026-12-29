import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sanitizeUnmatchedMathDelimiters } from "../components/platform/global-search-types.ts";
import { sideThreadReducer } from "../components/use-side-thread.ts";
import { SIDE_ANCHOR_FALLBACK_TEXT, type SideChatThread } from "../src/core/index.ts";

describe("AF-4 Cross-App Interaction Polish regressions", () => {
	it("sanitizeUnmatchedMathDelimiters strips lone leading/trailing $ when FTS cuts mid-equation", () => {
		assert.equal(
			sanitizeUnmatchedMathDelimiters("...3{:}1$, since $v_{\\text{term}} \\propto \\sqrt{m}$."),
			"...3{:}1, since $v_{\\text{term}} \\propto \\sqrt{m}$.",
		);
		assert.equal(
			sanitizeUnmatchedMathDelimiters("Force arrows on $F = ma$ and $v ="),
			"Force arrows on $F = ma$ and v =",
		);
		// Balanced equations stay completely untouched
		assert.equal(
			sanitizeUnmatchedMathDelimiters("Here $a = g - D/m$ holds for $m > 0$."),
			"Here $a = g - D/m$ holds for $m > 0$.",
		);
	});

	it("sideThreadReducer re-derives anchorBlockText when persisted thread carries SIDE_ANCHOR_FALLBACK_TEXT", () => {
		const legacyThread: SideChatThread = {
			id: "side_m1",
			createdAt: "2026-12-26T00:00:00.000Z",
			open: true,
			anchor: { messageId: "m1", partId: "p1", blockIndex: 0, blockText: SIDE_ANCHOR_FALLBACK_TEXT },
			messages: [],
		};
		const opened = sideThreadReducer(null, {
			type: "open",
			segmentId: "m1",
			anchor: { kind: "composer" },
			anchorBlockText: "Real anchored teaching passage about inertia.",
			thread: legacyThread,
		});
		assert.equal(opened?.anchorBlockText, "Real anchored teaching passage about inertia.");

		// Snapshot updates carrying legacy fallback text must NOT overwrite derived real anchor text
		const afterSnap = sideThreadReducer(opened, {
			type: "snapshot",
			thread: legacyThread,
		});
		assert.equal(afterSnap?.anchorBlockText, "Real anchored teaching passage about inertia.");
	});
});
