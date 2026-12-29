import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { PluginWorkerResultSurface } from "../components/plugin-worker-result.tsx";
import { WorkerResultDetails } from "../components/artifacts/worker-result-presentation.tsx";
import { SubagentSteerCard } from "../components/artifacts/steer-card.tsx";
import { buildSubagentSteer, projectView } from "../src/core/index.ts";

for (const status of ["succeeded", "failed", "cancelled", "interrupted"] as const) {
	for (const presentation of ["collapsed", "card", "plain"] as const) {
		it(`${presentation} ${status} result shows its native outcome icon and worker label, with accessible status`, () => {
			const html = renderToStaticMarkup(
				<PluginWorkerResultSurface label="Example worker" status={status} presentation={presentation} text="Readable result" />,
			);
			const { document } = parseHTML(html);
			const header = document.querySelector('[data-testid="plugin-worker-header"]')!;
			assert.ok(header);
			assert.equal(header.getAttribute("title"), null, "outcomes use the application Hint, not a browser-only tooltip");
			assert.equal(header.getAttribute("data-slot"), "tooltip-trigger");
			assert.equal(header.querySelector(".sr-only")?.textContent, ` ${status}`);
			assert.equal(header.textContent, `Example worker ${status}`);
			const visibleHeader = header.cloneNode(true) as HTMLElement;
			visibleHeader.querySelectorAll(".sr-only").forEach((node) => node.remove());
			assert.equal(visibleHeader.textContent, "Example worker", "no generic prefix or written status in the visible heading");
			assert.doesNotMatch(header.textContent!, /Background result|view result|hide result/);
			const expected = status === "succeeded" ? "lucide-check" : status === "failed" ? "lucide-x" : "lucide-circle-x";
			const statusIcon = header.querySelector(`.${expected}`)!;
			assert.ok(statusIcon, `uses existing native ${expected} glyph`);
			assert.equal(statusIcon.classList.contains("text-[var(--miss)]"), status === "failed");
			assert.equal(statusIcon.getAttribute("aria-hidden"), "true", "status is announced once through text, not the glyph");
			if (presentation === "collapsed") {
				assert.equal(header.tagName, "BUTTON", "collapsed surface renders via unified BoardActivityRow button");
				assert.equal(header.getAttribute("aria-expanded"), "false");
				assert.equal(document.querySelector("details"), null, "native <details> retired in favor of DisclosureMotion");
				const chevron = header.querySelector(".lucide-chevron-right")!;
				assert.ok(chevron);
				assert.equal(chevron.getAttribute("aria-hidden"), "true");
			} else {
				assert.equal(document.querySelector("details"), null);
				assert.equal(header.querySelector(".lucide-chevron-right"), null);
				assert.match(html, /Readable result/);
			}
		});
	}
}

it("shared WorkerResultDetails renders via unified BoardActivityRow disclosure", () => {
	const html = renderToStaticMarkup(<WorkerResultDetails heading="Native brief">Full brief</WorkerResultDetails>);
	const { document } = parseHTML(html);
	const row = document.querySelector("[data-board-activity-row]")!;
	assert.ok(row);
	assert.equal(row.getAttribute("data-activity-state"), "expandable");
	const button = row.querySelector("button")!;
	assert.equal(button.getAttribute("aria-expanded"), "false");
	assert.equal(button.textContent, "Native brief");
	assert.ok(button.querySelector(".lucide-chevron-right"));
	assert.equal(button.getAttribute("data-slot"), null, "defaults without tooltip do not opt into a Hint");
	assert.equal(document.querySelector("details"), null);
});

it("native Research and PDF completion steers render as unified BoardActivityRow rows with tabular metadata", () => {
	const cases = [
		{
			marker: buildSubagentSteer({ id: "research-fixture", kind: "research", toolCallId: "research-call" }, {
				brief: "Synthetic research brief.", sources: [{ title: "Fixture", url: "https://example.invalid/source" }],
			}),
			testId: "research-complete-badge",
			label: "Finished research",
			meta: "1 source",
		},
		{
			marker: buildSubagentSteer({ id: "pdf-fixture", kind: "pdf", toolCallId: "pdf-call" }, {
				path: "/fixture/example.pdf", question: "Fixture question", brief: "Synthetic PDF brief.", pagesRead: [1], pagesConsulted: [1],
			}),
			testId: "pdf-complete-badge",
			label: "Read example.pdf",
			meta: "1 page",
		},
	];
	for (const { marker, testId, label, meta } of cases) {
		const html = renderToStaticMarkup(<SubagentSteerCard message={projectView([marker])[0]!} />);
		const { document } = parseHTML(html);
		const row = document.querySelector(`[data-testid="${testId}"]`)!;
		assert.ok(row);
		assert.equal(row.getAttribute("data-activity-state"), "expandable");
		assert.equal(row.getAttribute("data-transcript-anchor"), "");
		const button = row.querySelector("button")!;
		assert.equal(button.getAttribute("aria-expanded"), "false");
		assert.ok(button.textContent!.includes(label));
		assert.ok(button.textContent!.includes(meta));
		assert.ok(button.querySelector(".lucide-chevron-right"));
		assert.equal(document.querySelector("details"), null);
	}
});
