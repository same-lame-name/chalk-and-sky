/**
 * WS-5 Gate 6 regression & integration pins:
 * - Pure `src/core/remark-citations.ts` AST plugin, href round-trips, math-span
 *   guard (including `remark-breaks`-split multi-line `$$...$$`), repeated-prefix
 *   normalization, bracketed-only grammar, and `compactReferenceMarkers()`.
 * - End-to-end Streamdown `<MessageResponse>` rendering through real
 *   `streamdownPlugins` + `streamdownRehypePlugins` (`rehype-sanitize` +
 *   `rehype-harden`), proving `#ref-*` survives sanitization while GFM/math/code
 *   stay intact and `mdComponents` keeps module identity (`StableStreamdownBlock`).
 * - `MarkdownReferenceContext` interactive vs. `disabled: true` / display-only
 *   inert rendering, `ClassroomText` inline/preview compaction, `SkyIdeaPanel`
 *   edit-mode safety, ADR-013 `404` vs `500` resolution, and `GET /api/graph/nodes/[id]`.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";

import {
	compactReferenceMarkers,
	formatReferenceHref,
	MAX_REFERENCE_ID_LENGTH,
	parseReferenceHref,
	parseSingleReferenceToken,
	remarkCitations,
	splitReferencesInText,
	type CitationMdastNode,
	type ParsedReference,
} from "../src/core/remark-citations.ts";
import { MessageResponse } from "../components/ai-elements/message.tsx";
import { ClassroomText } from "../components/classroom-text.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { MarkdownDisplayOnlyContext, mdComponents } from "../components/md-blocks.tsx";
import {
	DISABLED_MARKDOWN_REFERENCE_CONTEXT,
	MarkdownReferenceContext,
	resolveMarkdownReferenceOutcome,
} from "../components/platform/markdown-reference-context.tsx";
import { SkyIdeaPanel } from "../components/sky/sky-idea-panel.tsx";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { PATHS } from "../config.ts";
import { graphStore } from "../src/store/graph.ts";
import { mergeGraphNodes } from "../src/server/graph.ts";
import { GET as getGraphNodeRoute } from "../app/api/graph/nodes/[id]/route.ts";

describe("WS-5 — pure remark-citations parser & mdast plugin", () => {
	it("parses and round-trips sky, chat, source, source#pN, and note references", () => {
		const cases: Array<{ token: string; expectedHref: string; expected: ParsedReference }> = [
			{
				token: "sky:n_abc123",
				expectedHref: "#ref-sky/n_abc123",
				expected: { kind: "sky", id: "n_abc123", raw: "sky:n_abc123" },
			},
			{
				token: "chat:chat_1#msg_2",
				expectedHref: "#ref-chat/chat_1/msg_2",
				expected: { kind: "chat", chatId: "chat_1", messageId: "msg_2", raw: "chat:chat_1#msg_2" },
			},
			{
				token: "source:src-1.v2",
				expectedHref: "#ref-source/src-1.v2",
				expected: { kind: "source", id: "src-1.v2", raw: "source:src-1.v2" },
			},
			{
				token: "source:src_1#p42",
				expectedHref: "#ref-source/src_1/p/42",
				expected: { kind: "source", id: "src_1", page: 42, raw: "source:src_1#p42" },
			},
			{
				token: "note:nt_99",
				expectedHref: "#ref-note/nt_99",
				expected: { kind: "note", id: "nt_99", raw: "note:nt_99" },
			},
		];

		for (const c of cases) {
			const parsed = parseSingleReferenceToken(c.token);
			assert.deepEqual(parsed, c.expected);
			const href = formatReferenceHref(parsed!);
			assert.equal(href, c.expectedHref);
			assert.deepEqual(parseReferenceHref(href), c.expected);
		}
	});

	it("normalizes repeated identical prefixes and enforces MAX_REFERENCE_ID_LENGTH", () => {
		assert.deepEqual(parseSingleReferenceToken("sky:sky:n_dup"), {
			kind: "sky",
			id: "n_dup",
			raw: "sky:n_dup",
		});
		assert.deepEqual(parseSingleReferenceToken("note:note:note:nt_1"), {
			kind: "note",
			id: "nt_1",
			raw: "note:nt_1",
		});

		const atLimit = "a".repeat(MAX_REFERENCE_ID_LENGTH);
		const overLimit = "a".repeat(MAX_REFERENCE_ID_LENGTH + 1);
		assert.ok(parseSingleReferenceToken(`sky:${atLimit}`) !== null);
		assert.equal(parseSingleReferenceToken(`sky:${overLimit}`), null);
		assert.equal(parseReferenceHref(`#ref-sky/${overLimit}`), null);
		assert.equal(parseReferenceHref("#ref-source/s_1/0"), null);
		assert.deepEqual(parseReferenceHref("#ref-source/s_1/42"), {
			kind: "source",
			id: "s_1",
			page: 42,
			raw: "source:s_1#p42",
		});
		assert.deepEqual(parseReferenceHref("#ref-chat/only_one"), {
			kind: "chat",
			chatId: "only_one",
			raw: "chat:only_one",
		});
		assert.equal(parseReferenceHref("#ref-chat/a/b/c"), null);
		assert.equal(parseReferenceHref("https://example.invalid/#ref-sky/n_1"), null);
	});

	it("supports multi-reference bracket groups while rejecting bare unbracketed markers and prose brackets", () => {
		const multi = splitReferencesInText("See [sky:n_a, chat:c_1#m_2; source:s_1#p4] for details.");
		assert.ok(multi);
		const links = multi.filter((n) => n.type === "link");
		assert.deepEqual(
			links.map((n) => n.url),
			["#ref-sky/n_a", "#ref-chat/c_1/m_2", "#ref-source/s_1/p/4"],
		);

		// Bare unbracketed markers MUST NEVER rewrite (avoid prose/code false positives).
		assert.equal(splitReferencesInText("The sky:blue color and note: see below, source:42."), null);
		// Ordinary prose or math-like brackets MUST stay literal.
		assert.equal(splitReferencesInText("Interval [n, infinity) and [see sky:n_1] stay literal."), null);
	});

	it("skips code, inlineCode, html, link, math, and inlineMath mdast parents", () => {
		const tree: CitationMdastNode = {
			type: "root",
			children: [
				{ type: "code", value: "[sky:n_code]" },
				{ type: "paragraph", children: [{ type: "inlineCode", value: "[sky:n_inline]" }] },
				{ type: "html", value: "<span>[sky:n_html]</span>" },
				{ type: "paragraph", children: [{ type: "link", url: "https://example.invalid", children: [{ type: "text", value: "[sky:n_link]" }] }] },
				{ type: "math", value: "[sky:n_math]" },
				{ type: "paragraph", children: [{ type: "inlineMath", value: "[sky:n_imath]" }] },
				{ type: "paragraph", children: [{ type: "text", value: "Keep [sky:n_real] active." }] },
			],
		};
		remarkCitations()(tree);

		assert.equal(tree.children![0]!.value, "[sky:n_code]");
		assert.equal(tree.children![1]!.children![0]!.value, "[sky:n_inline]");
		assert.equal(tree.children![2]!.value, "<span>[sky:n_html]</span>");
		assert.equal(tree.children![3]!.children![0]!.children![0]!.value, "[sky:n_link]");
		assert.equal(tree.children![4]!.value, "[sky:n_math]");
		assert.equal(tree.children![5]!.children![0]!.value, "[sky:n_imath]");
		const realLinks = tree.children![6]!.children!.filter((c) => c.type === "link");
		assert.deepEqual(realLinks.map((l) => l.url), ["#ref-sky/n_real"]);
	});

	it("protects inline $...$ and remark-breaks-split multi-line $$...$$ math spans while allowing currency", () => {
		// Inline math ignored, trailing prose reference rewritten.
		const inline = splitReferencesInText("In $f([sky:n_math]) = 0$, see [sky:n_prose].");
		assert.ok(inline);
		assert.deepEqual(
			inline.filter((n) => n.type === "link").map((n) => n.url),
			["#ref-sky/n_prose"],
		);
		assert.ok(inline.some((n) => n.type === "text" && n.value?.includes("$f([sky:n_math]) = 0$")));

		// Currency like `$5 ... $10` does NOT swallow `[sky:n_cost]`.
		const currency = splitReferencesInText("Costs $5 [sky:n_cost] and $10.");
		assert.ok(currency);
		assert.deepEqual(
			currency.filter((n) => n.type === "link").map((n) => n.url),
			["#ref-sky/n_cost"],
		);

		// Multi-line `$$...$$` split across `break` nodes (after remark-breaks runs before remarkCitations).
		const multiLineMathTree: CitationMdastNode = {
			type: "root",
			children: [
				{
					type: "paragraph",
					children: [
						{ type: "text", value: "$$" },
						{ type: "break" },
						{ type: "text", value: "x = [sky:n_inside_display_math]" },
						{ type: "break" },
						{ type: "text", value: "$$" },
						{ type: "break" },
						{ type: "text", value: "Outside [sky:n_outside]" },
					],
				},
			],
		};
		remarkCitations()(multiLineMathTree);
		const children = multiLineMathTree.children![0]!.children!;
		assert.equal(children[2]!.type, "text");
		assert.equal(children[2]!.value, "x = [sky:n_inside_display_math]");
		const links = children.filter((c) => c.type === "link");
		assert.deepEqual(links.map((l) => l.url), ["#ref-sky/n_outside"]);
	});

	it("compactReferenceMarkers strips bracketed refs while preserving code, URLs, markdown links, and math", () => {
		const raw = [
			"See [sky:n_1] and [chat:c_1#m_2, source:s_1#p4] and [sky:sky:n_dup].",
			"Math $g([sky:n_m])$ stays, `code [sky:n_c]` stays, link [sky:n_l](https://example.invalid) stays.",
			"URL https://example.invalid/[sky:n_u] stays, bare sky:blue stays.",
			"```ts",
			"const x = '[sky:n_fenced]';",
			"```",
		].join("\n");
		const compacted = compactReferenceMarkers(raw);
		assert.ok(!compacted.includes("[sky:n_1]"));
		assert.ok(!compacted.includes("[chat:c_1#m_2"));
		assert.ok(!compacted.includes("[sky:sky:n_dup]"));
		assert.ok(compacted.includes("$g([sky:n_m])$"));
		assert.ok(compacted.includes("`code [sky:n_c]`"));
		assert.ok(compacted.includes("[sky:n_l](https://example.invalid)"));
		assert.ok(compacted.includes("https://example.invalid/[sky:n_u]"));
		assert.ok(compacted.includes("sky:blue"));
		assert.ok(compacted.includes("const x = '[sky:n_fenced]';"));

		// Truncated snippet with an unmatched `$$` must still strip trailing refs while balanced `$$...$$` preserves math.
		const truncatedSnippet = compactReferenceMarkers("…x^2$$ and later see [sky:n_after_truncated_math].");
		assert.ok(!truncatedSnippet.includes("[sky:n_after_truncated_math]"));
		const balancedDisplay = compactReferenceMarkers("$$a + [sky:n_in_block]$$ outside [sky:n_out].");
		assert.ok(balancedDisplay.includes("[sky:n_in_block]"));
		assert.ok(!balancedDisplay.includes("[sky:n_out]"));
	});
});

describe("WS-5 — Streamdown, MarkdownLink, ClassroomText & SkyIdeaPanel integration", () => {
	it("renders bracketed references through full Streamdown sanitize+harden pipeline without busting GFM, math, or mdComponents identity", () => {
		const componentsBefore = mdComponents;
		const md = [
			"Recap [sky:n_1], [chat:c_1#m_2], [source:s_1#p4], and [note:nt_1].",
			"",
			"Bare sky:blue and note: foo stay plain.",
			"",
			"Inline $a + [sky:n_math] = b$ and `inline [sky:n_code]` stay untouched.",
			"",
			"| Col | Ref |",
			"| --- | --- |",
			"| Ok | [sky:n_table] |",
		].join("\n");

		const opened: ParsedReference[] = [];
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<MarkdownReferenceContext value={{ onOpen: (ref) => void opened.push(ref) }}>
					<MessageResponse mode="static">{md}</MessageResponse>
				</MarkdownReferenceContext>
			</InteractionLayersProvider>,
		);

		assert.equal(mdComponents, componentsBefore, "mdComponents module reference stays identical for StableStreamdownBlock memo");

		const { document } = parseHTML(html);
		const pills = [...document.querySelectorAll('[data-testid="md-ref-pill"]')];
		assert.equal(pills.length, 5, "all 4 prose refs + 1 table ref survive rehype-sanitize and rehype-harden");
		assert.deepEqual(
			pills.map((el) => el.getAttribute("data-ref-kind")),
			["sky", "chat", "source", "note", "sky"],
		);
		assert.ok(pills.every((el) => el.tagName === "BUTTON"), "interactive context renders clickable buttons");
		assert.ok(pills.every((el) => el.getAttribute("data-ref-disabled") === null));
		assert.ok(html.includes("Source p.4"), "page number renders on source pill");
		assert.ok(html.includes("Bare sky:blue and note: foo stay plain."), "bare unbracketed markers untouched");
		assert.ok(html.includes("inline [sky:n_code]"), "inline code untouched");
		assert.ok(document.querySelector('table[data-streamdown="table"]'), "GFM table plugin preserved via remarkPluginsAfter");
		assert.ok(document.querySelector(".katex"), "KaTeX math rendering preserved");
	});

	it("renders inert spans when MarkdownReferenceContext is disabled or display-only", () => {
		const disabledHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<MarkdownReferenceContext value={DISABLED_MARKDOWN_REFERENCE_CONTEXT}>
					<MessageResponse mode="static">{"Check [sky:n_edit]."}</MessageResponse>
				</MarkdownReferenceContext>
			</InteractionLayersProvider>,
		);
		const disabledDoc = parseHTML(disabledHtml).document;
		const disabledPill = disabledDoc.querySelector('[data-testid="md-ref-pill"]');
		assert.ok(disabledPill);
		assert.equal(disabledPill.tagName, "SPAN");
		assert.equal(disabledPill.getAttribute("data-ref-disabled"), "true");

		const displayOnlyHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<MarkdownDisplayOnlyContext value={true}>
					<MarkdownReferenceContext value={{ onOpen: () => {} }}>
						<MessageResponse mode="static">{"Check [sky:n_static]."}</MessageResponse>
					</MarkdownReferenceContext>
				</MarkdownDisplayOnlyContext>
			</InteractionLayersProvider>,
		);
		const displayOnlyPill = parseHTML(displayOnlyHtml).document.querySelector('[data-testid="md-ref-pill"]');
		assert.ok(displayOnlyPill);
		assert.equal(displayOnlyPill.tagName, "SPAN");
		assert.equal(displayOnlyPill.getAttribute("data-ref-disabled"), "true");
	});

	it("ClassroomText strips raw markers in inline and preview variants", () => {
		const inlineHtml = renderToStaticMarkup(
			<ClassroomText variant="inline">{"Euler's identity [sky:n_euler] holds."}</ClassroomText>,
		);
		assert.equal(inlineHtml, "Euler&#x27;s identity holds.");

		const previewHtml = renderToStaticMarkup(
			<ClassroomText variant="preview" maxChars={80}>{"Recall [chat:c_1#m_2] $e^{i\\pi}+1=0$."}</ClassroomText>,
		);
		assert.ok(!previewHtml.includes("[chat:c_1#m_2]"));
		assert.ok(previewHtml.includes("Recall"));
		assert.ok(previewHtml.includes("katex"));
	});

	it("SkyIdeaPanel disables clickable references inside edit mode so unsaved edits are never discarded", () => {
		const node = {
			id: "n_panel",
			name: "Spectral theorem [sky:n_other]",
			statement: "See [sky:n_other] for proof.",
			aliases: [],
			createdAt: "2026-12-01T00:00:00.000Z",
			provenance: [],
		};
		const renderPanel = (defaultEditing: boolean) =>
			renderToStaticMarkup(
				<InteractionLayersProvider>
					<MarkdownReferenceContext value={{ onOpen: () => {} }}>
						<SkyIdeaPanel
							selected={{ node, sourceIds: [] }}
							connections={{ buildsOn: [], leadsTo: [], chainIds: [] }}
							sessions={{}}
							fileSources={{}}
							mode="inline"
							mounted
							defaultEditing={defaultEditing}
							onClose={() => {}}
							onFocusIdea={() => {}}
							onRequestDelete={() => {}}
							onUpdated={() => {}}
						/>
					</MarkdownReferenceContext>
				</InteractionLayersProvider>,
			);

		const viewDoc = parseHTML(renderPanel(false)).document;
		const viewPills = [...viewDoc.querySelectorAll('[data-testid="md-ref-pill"]')];
		assert.ok(viewPills.length >= 1);
		assert.ok(viewPills.every((el) => el.tagName === "BUTTON"), "view mode keeps reference pills clickable");

		const editDoc = parseHTML(renderPanel(true)).document;
		const editPills = [...editDoc.querySelectorAll('[data-testid="md-ref-pill"]')];
		assert.ok(editPills.length >= 1);
		assert.ok(editPills.every((el) => el.tagName === "SPAN" && el.getAttribute("data-ref-disabled") === "true"), "edit mode forces inert spans");
	});
});

describe("WS-5 — ADR-013 reference resolution & GET /api/graph/nodes/[id]", () => {
	const tempDirs: string[] = [];
	const origDataDir = PATHS.data;

	afterEach(() => {
		(PATHS as { data: string }).data = origDataDir;
		for (const dir of tempDirs.splice(0)) {
			closeWorkbenchDbsUnder(dir);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("resolveMarkdownReferenceOutcome distinguishes 200 canonical redirect, 404 missing, and 500 storage errors", async () => {
		const skyRef: ParsedReference = { kind: "sky", id: "n_old", raw: "sky:n_old" };

		const okOutcome = await resolveMarkdownReferenceOutcome(
			skyRef,
			(async () => Response.json({ canonicalId: "n_merged" }, { status: 200 })) as unknown as typeof fetch,
		);
		assert.deepEqual(okOutcome, { ok: true, href: "/knowledge?focus=n_merged" });

		const missingOutcome = await resolveMarkdownReferenceOutcome(
			skyRef,
			(async () => Response.json({ error: "No such idea" }, { status: 404 })) as unknown as typeof fetch,
		);
		assert.equal(missingOutcome.ok, false);
		assert.equal(missingOutcome.kind, "missing");

		const errorOutcome = await resolveMarkdownReferenceOutcome(
			skyRef,
			(async () => Response.json({ error: "SQLITE_BUSY" }, { status: 500 })) as unknown as typeof fetch,
		);
		assert.equal(errorOutcome.ok, false);
		assert.equal(errorOutcome.kind, "error");

		const chatRef: ParsedReference = { kind: "chat", chatId: "c_1", messageId: "m_9", raw: "chat:c_1#m_9" };
		const chatOk = await resolveMarkdownReferenceOutcome(
			chatRef,
			(async () => Response.json({ turns: [] }, { status: 200 })) as unknown as typeof fetch,
		);
		assert.deepEqual(chatOk, { ok: true, href: "/chat/c_1#message-m_9" });

		const chatMissing = await resolveMarkdownReferenceOutcome(
			chatRef,
			(async () => Response.json({ error: "Not found" }, { status: 404 })) as unknown as typeof fetch,
		);
		assert.equal(chatMissing.ok, false);
		assert.equal(chatMissing.kind, "missing");
	});

	it("GET /api/graph/nodes/[id] resolves canonical merged aliases and returns 404 for unknown nodes", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ws5-node-get-"));
		tempDirs.push(dir);
		(PATHS as { data: string }).data = dir;

		const now = new Date().toISOString();
		graphStore.appendNode({
			id: "n_src",
			name: "Source Idea",
			statement: "Old statement",
			aliases: [],
			createdAt: now,
			provenance: [{ chatId: "c_1", messageId: "m_1" }],
		});
		graphStore.appendNode({
			id: "n_dst",
			name: "Target Idea",
			statement: "Canonical statement",
			aliases: [],
			createdAt: now,
			provenance: [{ chatId: "c_2", messageId: "m_2" }],
		});

		const merged = mergeGraphNodes("n_src", "n_dst");
		assert.equal(merged.ok, true);

		const resMerged = await getGraphNodeRoute(new Request("http://localhost/api/graph/nodes/n_src"), {
			params: Promise.resolve({ id: "n_src" }),
		});
		assert.equal(resMerged.status, 200);
		const body = (await resMerged.json()) as { canonicalId: string; node: { id: string; name: string } };
		assert.equal(body.canonicalId, "n_dst");
		assert.equal(body.node.id, "n_dst");

		const resMissing = await getGraphNodeRoute(new Request("http://localhost/api/graph/nodes/n_nope"), {
			params: Promise.resolve({ id: "n_nope" }),
		});
		assert.equal(resMissing.status, 404);
	});
});
