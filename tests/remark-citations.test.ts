/**
 * Workstream 1 Gate 2 — Extended Typed Reference Grammar & `session_evidence`
 * Anchor Parity (`P-33`).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	compactReferenceMarkers,
	formatReferenceHref,
	formatSourcePillLabel,
	messageAnchorId,
	parseReferenceHref,
	parseSingleReferenceToken,
	referenceDisplayLabel,
	referenceRouteHref,
	scrubIndexableText,
	splitReferencesInText,
	type ParsedReference,
} from "../src/core/index.ts";
import { createSessionEvidenceTool } from "../src/agent/tools/session-evidence.ts";

describe("WS-1 Gate 2 — Extended [source:...] & [chat:...] citation grammar", () => {
	it("parses, formats, and round-trips bare source, #pN, #pA-B, #cK, bare chat, and chat#messageId", () => {
		const cases: Array<{
			token: string;
			expectedHref: string;
			expected: ParsedReference;
			expectedLabel: string;
			expectedRoute: string | null;
		}> = [
			{
				token: "source:s1",
				expectedHref: "#ref-source/s1",
				expected: { kind: "source", id: "s1", raw: "source:s1" },
				expectedLabel: "Source",
				expectedRoute: null,
			},
			{
				token: "source:s1#p49",
				expectedHref: "#ref-source/s1/p/49",
				expected: { kind: "source", id: "s1", page: 49, raw: "source:s1#p49" },
				expectedLabel: "Source p.49",
				expectedRoute: null,
			},
			{
				token: "source:s1#p49-51",
				expectedHref: "#ref-source/s1/p/49-51",
				expected: { kind: "source", id: "s1", page: 49, pageEnd: 51, raw: "source:s1#p49-51" },
				expectedLabel: "Source pp. 49–51",
				expectedRoute: null,
			},
			{
				token: "source:s1#p49-49",
				expectedHref: "#ref-source/s1/p/49",
				expected: { kind: "source", id: "s1", page: 49, raw: "source:s1#p49" },
				expectedLabel: "Source p.49",
				expectedRoute: null,
			},
			{
				token: "source:s1#c0",
				expectedHref: "#ref-source/s1/c/0",
				expected: { kind: "source", id: "s1", chunkIndex: 0, raw: "source:s1#c0" },
				expectedLabel: "Source §1",
				expectedRoute: null,
			},
			{
				token: "source:s1#c12",
				expectedHref: "#ref-source/s1/c/12",
				expected: { kind: "source", id: "s1", chunkIndex: 12, raw: "source:s1#c12" },
				expectedLabel: "Source §13",
				expectedRoute: null,
			},
			{
				token: "chat:c1",
				expectedHref: "#ref-chat/c1",
				expected: { kind: "chat", chatId: "c1", raw: "chat:c1" },
				expectedLabel: "Lesson",
				expectedRoute: "/chat/c1",
			},
			{
				token: "chat:c1#m1",
				expectedHref: "#ref-chat/c1/m1",
				expected: { kind: "chat", chatId: "c1", messageId: "m1", raw: "chat:c1#m1" },
				expectedLabel: "Lesson",
				expectedRoute: `/chat/c1#${messageAnchorId("m1")}`,
			},
		];

		for (const c of cases) {
			const parsed = parseSingleReferenceToken(c.token);
			assert.deepEqual(parsed, c.expected, `parseSingleReferenceToken(${c.token})`);
			const href = formatReferenceHref(parsed!);
			assert.equal(href, c.expectedHref, `formatReferenceHref(${c.token})`);
			assert.deepEqual(parseReferenceHref(href), c.expected, `parseReferenceHref(${href})`);
			assert.equal(referenceDisplayLabel(parsed!), c.expectedLabel);
			assert.equal(referenceRouteHref(parsed!), c.expectedRoute);
		}

		// Legacy `#ref-source/<id>/<N>` stays readable for historical links
		assert.deepEqual(parseReferenceHref("#ref-source/s1/49"), {
			kind: "source",
			id: "s1",
			page: 49,
			raw: "source:s1#p49",
		});

		// Reject inverted page ranges, page 0, negative chunks, and malformed locators
		assert.equal(parseSingleReferenceToken("source:s1#p51-49"), null);
		assert.equal(parseSingleReferenceToken("source:s1#p0"), null);
		assert.equal(parseSingleReferenceToken("source:s1#c-1"), null);
		assert.equal(parseSingleReferenceToken("source:s1#x5"), null);
		assert.equal(parseReferenceHref("#ref-source/s1/p/51-49"), null);
		assert.equal(parseReferenceHref("#ref-source/s1/c/-1"), null);
	});

	it("formats hydrated source pill titles cleanly with page, page range, or section locator", () => {
		assert.equal(
			formatSourcePillLabel("Mechanics", { kind: "source", id: "s1", page: 49, raw: "source:s1#p49" }),
			"Mechanics · p. 49",
		);
		assert.equal(
			formatSourcePillLabel("Mechanics", { kind: "source", id: "s1", page: 49, pageEnd: 51, raw: "source:s1#p49-51" }),
			"Mechanics · pp. 49–51",
		);
		assert.equal(
			formatSourcePillLabel("DP Notes", { kind: "source", id: "s1", chunkIndex: 12, raw: "source:s1#c12" }),
			"DP Notes · §13",
		);
		assert.equal(
			formatSourcePillLabel("Mechanics", { kind: "source", id: "s1", raw: "source:s1" }),
			"Mechanics",
		);
	});

	it("splits and compacts all extended reference forms cleanly without touching math or code", () => {
		const text =
			"Compare [source:s1], [source:s1#p49], [source:s1#p49-51], [source:s1#c12], [chat:c1], and [chat:c1#m1].";
		const nodes = splitReferencesInText(text);
		assert.ok(nodes);
		const urls = nodes.filter((n) => n.type === "link").map((n) => n.url);
		assert.deepEqual(urls, [
			"#ref-source/s1",
			"#ref-source/s1/p/49",
			"#ref-source/s1/p/49-51",
			"#ref-source/s1/c/12",
			"#ref-chat/c1",
			"#ref-chat/c1/m1",
		]);

		const compacted = compactReferenceMarkers(text);
		assert.ok(!compacted.includes("source:s1"));
		assert.ok(!compacted.includes("chat:c1"));
		assert.equal(scrubIndexableText("See [source:s1#p49-51] and [chat:c1#m1] here."), "See and here.");
	});

	it("session_evidence emits [chat:<chatId>#<messageId>] matching messageAnchorId() with zero double #m prefix", async () => {
		const tool = createSessionEvidenceTool({
			search: () => [
				{
					chatId: "chat_abc",
					chatTitle: "Newton's Laws",
					messageId: "msg_42",
					role: "assistant",
					snippet: "Free-body diagram decomposition",
				},
			],
			readExcerpt: () => ({
				chatId: "chat_abc",
				chatTitle: "Newton's Laws",
				messages: [{ messageId: "msg_42", role: "assistant", text: "Free-body diagram decomposition" }],
			}),
		});

		const searchRes = await tool.execute("tc_s", { action: "search", query: "fbd" });
		const searchBody = JSON.parse((searchRes.content[0] as { type: "text"; text: string }).text) as {
			hits: Array<{ ref: string }>;
		};
		assert.equal(searchBody.hits[0]!.ref, "[chat:chat_abc#msg_42]");

		const parsedSearchRef = parseSingleReferenceToken(searchBody.hits[0]!.ref.slice(1, -1));
		assert.ok(parsedSearchRef && parsedSearchRef.kind === "chat");
		assert.equal(referenceRouteHref(parsedSearchRef), `/chat/chat_abc#${messageAnchorId("msg_42")}`);

		const readRes = await tool.execute("tc_r", { action: "read", chatId: "chat_abc", window: 2 });
		const readBody = JSON.parse((readRes.content[0] as { type: "text"; text: string }).text) as {
			excerpt: string;
		};
		assert.ok(readBody.excerpt.includes("[chat:chat_abc#msg_42]"));
		assert.ok(!readBody.excerpt.includes("#mmsg_42"));
	});
});
