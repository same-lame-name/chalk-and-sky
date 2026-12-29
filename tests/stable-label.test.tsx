import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { StableLabel } = await import("../components/ui/stable-label.tsx");

async function renderIntoHost(element: React.ReactElement, run: (host: HTMLElement, rerender: (next: React.ReactElement) => Promise<void>) => Promise<void>) {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	try {
		await act(async () => {
			root.render(element);
		});
		await run(host, async (next) => {
			await act(async () => {
				root.render(next);
			});
		});
	} finally {
		await act(async () => root.unmount());
		host.remove();
	}
}

describe("StableLabel zero-CLS stateful label primitive", () => {
	it("stacks all label states onto col-start-1 row-start-1 and exposes only the active state to assistive tech", async () => {
		const labels = { closed: "See details", open: "Hide details" } as const;
		await renderIntoHost(
			<button type="button">
				<StableLabel active="closed" align="start" labels={labels} />
			</button>,
			async (host, rerender) => {
				const wrapper = host.querySelector<HTMLElement>("[data-stable-label]");
				assert.ok(wrapper, "renders stable-label wrapper");
				assert.ok(wrapper.className.includes("inline-grid"));
				assert.ok(wrapper.className.includes("justify-items-start"));

				const closedTrack = host.querySelector<HTMLElement>('[data-stable-label-state="closed"]');
				const openTrack = host.querySelector<HTMLElement>('[data-stable-label-state="open"]');
				assert.ok(closedTrack && openTrack, "mounts every state track simultaneously");
				assert.ok(closedTrack.className.includes("col-start-1 row-start-1"));
				assert.ok(openTrack.className.includes("col-start-1 row-start-1"));

				assert.equal(closedTrack.dataset.active, "true");
				assert.equal(closedTrack.getAttribute("aria-hidden"), null);
				assert.ok(!closedTrack.className.includes("invisible"));

				assert.equal(openTrack.dataset.active, "false");
				assert.equal(openTrack.getAttribute("aria-hidden"), "true");
				assert.ok(openTrack.className.includes("invisible"));
				assert.ok(openTrack.className.includes("pointer-events-none"));
				assert.ok(openTrack.className.includes("select-none"));

				await rerender(
					<button type="button">
						<StableLabel active="open" align="start" labels={labels} />
					</button>,
				);

				assert.equal(host.querySelectorAll("[data-stable-label-state]").length, 2);
				assert.equal(closedTrack.dataset.active, "false");
				assert.equal(closedTrack.getAttribute("aria-hidden"), "true");
				assert.ok(closedTrack.className.includes("invisible"));

				assert.equal(openTrack.dataset.active, "true");
				assert.equal(openTrack.getAttribute("aria-hidden"), null);
				assert.ok(!openTrack.className.includes("invisible"));
			},
		);
	});

	it("supports 3-state unions and fade crossfades with reduced-motion guard", async () => {
		const labels = { idle: "Stop", stopping: "Stopping…", failed: "Retry stop" } as const;
		await renderIntoHost(
			<StableLabel active="idle" transition="fade" labels={labels} />,
			async (host, rerender) => {
				const tracks = [...host.querySelectorAll<HTMLElement>("[data-stable-label-state]")];
				assert.equal(tracks.length, 3);
				for (const track of tracks) {
					assert.ok(track.className.includes("transition-opacity"));
					assert.ok(track.className.includes("motion-reduce:transition-none"));
				}
				assert.equal(host.querySelector<HTMLElement>('[data-stable-label-state="idle"]')?.getAttribute("aria-hidden"), null);
				assert.equal(host.querySelector<HTMLElement>('[data-stable-label-state="stopping"]')?.getAttribute("aria-hidden"), "true");
				assert.ok(host.querySelector<HTMLElement>('[data-stable-label-state="stopping"]')?.className.includes("opacity-0"));

				await rerender(<StableLabel active="failed" transition="fade" labels={labels} />);
				assert.equal(host.querySelector<HTMLElement>('[data-stable-label-state="failed"]')?.getAttribute("aria-hidden"), null);
				assert.equal(host.querySelector<HTMLElement>('[data-stable-label-state="idle"]')?.getAttribute("aria-hidden"), "true");
				assert.ok(host.querySelector<HTMLElement>('[data-stable-label-state="idle"]')?.className.includes("opacity-0"));
			},
		);
	});
});
