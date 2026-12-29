import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

/**
 * The node-deletion confirm dialog (node interlude, Platform's 50bfcba
 * engine; multi-node extension + MINIMAL REWRITE, owner 2026-09-30):
 * render pins for the copy — the copy is design, not implementation.
 * The delete path itself is live-verified against the real API
 * (dev-verification notes); SSR here pins what static rendering CAN
 * pin.
 *
 * The minimal contract (owner ruling, 2026-09-30): NO pre-flight
 * impact read — what full death takes is obvious, the fetch
 * flickered, and richer facts would only confuse as deletion
 * semantics evolve (rewiring talk is on the table). Title + names +
 * one permanence line + Cancel/Delete. And "node"/"nodes" is THE UI
 * word for graph objects (standardized everywhere, same ruling).
 */

import { DeleteNodeBody, DeleteNodeDialog, EXTRACTION_RETRY_LINE } from "../components/delete-node-dialog.tsx";

/** The body — pure, so SSR pins everything the live dialog shows. */
function bodyAt(nodes: { id: string; name: string }[], extra?: { failure?: { code: string; error: string } | null; busy?: boolean }) {
	return renderToStaticMarkup(
		createElement(DeleteNodeBody, {
			nodes,
			busy: extra?.busy ?? false,
			failure: extra?.failure ?? null,
			onClose: () => {},
			onRun: () => {},
		}),
	);
}

describe("EXTRACTION_RETRY_LINE (classroom voice)", () => {
	it("speaks plainly when Sky is updating", () => {
		assert.equal(EXTRACTION_RETRY_LINE, "Your Sky is updating right now — try again in a moment.");
	});
});

describe("DeleteNodeDialog (thin SSR)", () => {
	it("null and empty nodes both render nothing — closed either way", () => {
		for (const nodes of [null, []] as ({ id: string; name: string }[] | null)[]) {
			const html = renderToStaticMarkup(
				createElement(DeleteNodeDialog, { nodes, onClose: () => {}, onDeleted: () => {} }),
			);
			assert.equal(html, "");
		}
	});
});

describe("DeleteNodeBody — classroom language", () => {
	it("single: 'Remove this idea from your Sky?' title, calm name, and permanence line", () => {
		const html = bodyAt([{ id: "kepler", name: "Kepler's three laws" }]);
		assert.match(html, /data-testid="delete-node-dialog"/);
		assert.match(html, /Remove this idea from your Sky\?/);
		const title = html.match(/<h2[^>]*>/)?.[0] ?? "";
		assert.match(title, /lh-chrome-title/);
		assert.ok(!title.includes("font-title"), "no serif display title");
		const name = html.match(/data-testid="node-name-code"[^>]*>/)?.[0] ?? "";
		assert.match(name, /font-medium/);
		assert.ok(!name.includes("bg-muted"), "no code-block chrome");
		assert.match(html, /data-testid="node-name-code"[^>]*>Kepler&#x27;s three laws</);
		assert.match(
			html,
			/data-testid="node-permanence-line"[^>]*>This permanently removes this idea and its connections from your Sky\./,
		);
		assert.match(html, /data-testid="node-delete-cancel"/);
		assert.match(html, /data-testid="node-delete-confirm"[^>]*>Remove idea</);
		assert.match(html, /text-\[var\(--miss\)\]/);
	});

	it("NO impact facts, NO loading line, NO sessions join", () => {
		const html = bodyAt([{ id: "kepler", name: "Kepler's three laws" }]);
		assert.ok(!html.includes("node-impact-facts"), "no facts list");
		assert.ok(!html.includes("node-impact-loading"), "no loading line");
		assert.ok(!html.includes("Reading what this would remove"), "no fetch copy");
		assert.ok(!html.includes("Referenced by"), "no sessions join");
		assert.ok(!html.includes("links to other topics"), "no edge count");
	});

	it("multi: 'Remove N ideas from your Sky?', names capped at 8 + and-K-more", () => {
		const three = bodyAt([
			{ id: "kepler", name: "Kepler's three laws" },
			{ id: "newton", name: "Newton's second law" },
			{ id: "hook", name: "Hooke's law" },
		]);
		assert.match(three, /Remove 3 ideas from your Sky\?/);
		assert.match(three, /data-testid="node-names-code"/);
		assert.match(three.replace(/<[^>]+>/g, ""), /Kepler&#x27;s three laws, Newton&#x27;s second law, Hooke&#x27;s law/);
		assert.ok(!three.includes('data-testid="node-name-code"'), "the single-name testid is gone in multi");
		assert.match(three, /This permanently removes all 3 ideas and their connections from your Sky\./);
		assert.match(three, /data-testid="node-delete-confirm"[^>]*>Remove ideas</);
		assert.ok(!three.includes("proposition"), "retired technical wording");

		const ten = bodyAt(Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, name: `Idea ${i}` })));
		assert.match(ten, /Remove 10 ideas from your Sky\?/);
		assert.match(ten, /Idea 7/);
		assert.doesNotMatch(ten, /Idea 8</);
		assert.match(ten, /, and 2 more/);
	});

	it("failure: 409 renders classroom retry line; other codes state themselves", () => {
		const conflict = bodyAt([{ id: "kepler", name: "Kepler's three laws" }], {
			failure: { code: "extraction_running", error: "server line" },
		});
		assert.match(conflict, /data-testid="node-delete-failure"/);
		assert.match(conflict, new RegExp(EXTRACTION_RETRY_LINE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
		assert.doesNotMatch(conflict, /server line/);
		assert.match(conflict, /data-testid="node-delete-retry"/);

		const plain = bodyAt([{ id: "kepler", name: "Kepler's three laws" }], {
			failure: { code: "not_found", error: "No such idea" },
		});
		assert.match(plain, /No such idea/);
	});

	it("busy: the confirm reads 'Removing…' and both buttons disable", () => {
		const html = bodyAt([{ id: "kepler", name: "Kepler's three laws" }], { busy: true });
		assert.match(html, /Removing…/);
		assert.match(html, /data-testid="node-delete-cancel"[^>]*disabled/);
		assert.match(html, /data-testid="node-delete-confirm"[^>]*disabled/);
	});
});
