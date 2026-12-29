import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
if (!dom.window.getComputedStyle) {
	dom.window.getComputedStyle = (() => ({
		getPropertyValue: () => "",
		marginLeft: "0px",
		marginRight: "0px",
		marginTop: "0px",
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
		overflowY: "auto",
		overflowX: "auto",
	})) as unknown as typeof dom.window.getComputedStyle;
}
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	getComputedStyle: dom.window.getComputedStyle,
	MutationObserver: class {
		observe() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	},
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { SkyMergeDialog } = await import("../components/sky/sky-merge-dialog.tsx");
const { SkyIdeaPanel } = await import("../components/sky/sky-idea-panel.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

function walkTsx(dir: string, out: string[] = []): string[] {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walkTsx(full, out);
		else if (entry.name.endsWith(".tsx")) out.push(full);
	}
	return out;
}

/**
 * Guarded JSX text expressions that carry LLM-generated or learner-authored text
 * (Sky star names/statements, search hits/snippets, lesson titles, plan step titles).
 * Every visible render of these MUST flow through `<ClassroomText>` so LaTeX math
 * like `$O(N)$`, inline formatting, and Settings typography stay uniform everywhere.
 */
const GUARDED_CONTENT_EXPR =
	/(?<!\$)\{\s*(?:sourceNode|selectedTarget|possibleDuplicate|linked|active\.node)\.name\s*\}|(?<!\$)\{\s*(?:hit\.title|hit\.snippet|room\.title|chat\.title|model\.current\.title|current\.title)\s*\}/;

const ALLOWED_NON_VISIBLE_LINE =
	/\b(?:aria-[a-z-]+|title|label|placeholder|value|initialValue|alt|href|key|id)\s*=\s*\{|ClassroomText|console\.|throw\s+|await\s+copy\(/;

describe("ClassroomText central renderer guardrail", () => {
	it("no component under components/ renders guarded Sky, search, chat, or plan text directly outside <ClassroomText>", () => {
		const componentsDir = path.resolve(import.meta.dirname, "..", "components");
		const files = walkTsx(componentsDir);
		const violations: string[] = [];

		for (const file of files) {
			const rel = path.relative(componentsDir, file).replace(/\\/g, "/");
			// Skip classroom-text.tsx itself and dev/showcase debug traces
			if (rel === "classroom-text.tsx" || rel === "dev-turn-trace.tsx") continue;
			const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
			for (let i = 0; i < lines.length; i++) {
				const line = lines[i]!;
				const trimmed = line.trim();
				if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
				if (!GUARDED_CONTENT_EXPR.test(line)) continue;
				if (ALLOWED_NON_VISIBLE_LINE.test(line)) continue;
				// Allow multi-line `<ClassroomText ...>\n  {active.node.name}\n</ClassroomText>`
				const beforeCtx = lines.slice(Math.max(0, i - 10), i + 1).join("\n");
				const afterCtx = lines.slice(i, Math.min(lines.length, i + 4)).join("\n");
				if (beforeCtx.includes("<ClassroomText") && afterCtx.includes("</ClassroomText>")) continue;
				violations.push(`${rel}:${i + 1}: ${trimmed}`);
			}
		}

		assert.deepEqual(
			violations,
			[],
			`Found raw content text rendered outside <ClassroomText>:\n${violations.join("\n")}`,
		);
	});

	it("renders $O(N)$ cleanly via KaTeX inside SkyMergeDialog header/warning and SkyIdeaPanel duplicate nudge", async () => {
		const host = document.createElement("div");
		document.body.appendChild(host);
		const root = createRoot(host);
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			Response.json({ preview: { provenanceLinesMerged: 1, chainsRewritten: 0, chainsDropped: 0 } })) as typeof fetch;

		const sourceNode = {
			id: "n_vow",
			name: "The vow discharges the curse in $O(1)$",
			statement: "Immediate resolution.",
			aliases: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			provenance: [{ chatId: "c_1", messageId: "m_1" }],
		};
		const targetNode = {
			id: "n_dp",
			name: "Feasibility of the $O(N)$ dynamic program",
			statement: "Since $N \\le 10^5$, the $O(N)$ program is feasible.",
			aliases: [],
			createdAt: "2026-01-01T00:00:01.000Z",
			provenance: [{ chatId: "c_2", messageId: "m_2" }],
		};

		try {
			await act(async () => {
				root.render(
					<InteractionLayersProvider>
						<SkyMergeDialog
							open
							sourceNode={sourceNode}
							candidates={[sourceNode, targetNode]}
							initialTargetId={targetNode.id}
							onClose={() => {}}
							onMerged={() => {}}
						/>
						<SkyIdeaPanel
							selected={{ node: sourceNode, sourceIds: ["c_1"] }}
							connections={{ buildsOn: [], leadsTo: [], chainIds: [sourceNode.id] }}
							sessions={{ c_1: "Complexity $O(N)$ Session" }}
							fileSources={{}}
							mode="inline"
							mounted
							onClose={() => {}}
							onFocusIdea={() => {}}
							possibleDuplicate={{ id: targetNode.id, name: targetNode.name }}
							onRequestMerge={() => {}}
							onRequestDelete={() => {}}
							onUpdated={() => {}}
						/>
					</InteractionLayersProvider>,
				);
				await new Promise((r) => setTimeout(r, 30));
			});

			const warning = document.body.querySelector('[data-testid="sky-merge-unrelated-warning"]')!;
			assert.ok(warning, "unrelated warning rendered");
			assert.ok(warning.querySelectorAll(".katex").length >= 2, "both source and target math render via KaTeX in warning");
			assert.doesNotMatch(warning.textContent ?? "", /\$O\(N\)\$/, "raw $O(N)$ must not leak in merge warning");

			const nudge = host.querySelector('[data-testid="sky-idea-duplicate-nudge"]')!;
			assert.ok(nudge, "duplicate nudge rendered");
			assert.ok(nudge.querySelector(".katex"), "possibleDuplicate.name math renders via KaTeX");
			assert.doesNotMatch(nudge.textContent ?? "", /\$O\(N\)\$/, "raw $O(N)$ must not leak in duplicate nudge");
		} finally {
			globalThis.fetch = origFetch;
			await act(async () => root.unmount());
			host.remove();
		}
	});
});
