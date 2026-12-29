/**
 * Contract pins for Phase 1 UI/ARIA & export fixes:
 *  1. `HostSheet` drawer-right scrim derives zIndex from `layer.order - 1` (never stuck at z-40).
 *  2. `ClassroomDialogCard` hosted inside `<HostDialog frame={...}>` strips inner `role="dialog"`
 *     and forwards React 19 `ref`, preventing nested dialog landmarks.
 *  3. `AbortTurnBody` standalone render emits strictly one `role="dialog"`.
 *  4. `sessionMarkdown` extracts `.label` from stored option objects on `ask_user_question`.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";

(globalThis as { React?: typeof React }).React = React;
const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.assign(globalThis, {
	window,
	document,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLDivElement: window.HTMLDivElement,
	HTMLButtonElement: window.HTMLButtonElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
if (!window.matchMedia) {
	window.matchMedia = (() => ({
		matches: false,
		media: "",
		onchange: null,
		addListener() {},
		removeListener() {},
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent: () => false,
	})) as unknown as typeof window.matchMedia;
}
if (!window.getComputedStyle) {
	window.getComputedStyle = (() => ({
		getPropertyValue: () => "",
		marginLeft: "0px",
		marginRight: "0px",
		marginTop: "0px",
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
		overflowY: "auto",
		overflowX: "auto",
		display: "block",
		visibility: "visible",
	})) as unknown as typeof window.getComputedStyle;
	globalThis.getComputedStyle = window.getComputedStyle;
}
if (!globalThis.requestAnimationFrame) {
	globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0)) as unknown as typeof requestAnimationFrame;
}
if (!globalThis.cancelAnimationFrame) {
	globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
}
if (!globalThis.MutationObserver) {
	globalThis.MutationObserver = class {
		observe() {}
		disconnect() {}
		takeRecords() { return []; }
	} as unknown as typeof MutationObserver;
	window.MutationObserver = globalThis.MutationObserver;
}

const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { HostSheet } = await import("../components/platform/host-sheet.tsx");
const { AbortTurnBody, AbortTurnDialog } = await import("../components/abort-turn-dialog.tsx");
const { INTERACTION_LAYER_Z_BASE } = await import("../components/host-dialog.tsx");
const { sessionMarkdown } = await import("../src/core/session-markdown.ts");

let host: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
	try {
		if (root) await act(async () => root!.unmount());
	} finally {
		host?.remove();
		document.body.innerHTML = "";
		root = null;
		host = null;
	}
});

test("HostSheet workspace zIndex tracks layer.order cleanly for stacked sheets", async () => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(
			<InteractionLayersProvider>
				<HostSheet open variant="workspace" onClose={() => "closed"} ariaLabel="Sheet One" testId="sheet-1">
					<p>First</p>
				</HostSheet>
				<HostSheet open variant="workspace" onClose={() => "closed"} ariaLabel="Sheet Two" testId="sheet-2">
					<p>Second</p>
				</HostSheet>
			</InteractionLayersProvider>,
		);
	});

	const s1 = document.body.querySelector<HTMLElement>('[data-testid="sheet-1"]');
	const s2 = document.body.querySelector<HTMLElement>('[data-testid="sheet-2"]');
	assert.ok(s1 && s2, "both sheets mounted");

	const z1 = Number(s1.style.zIndex);
	const z2 = Number(s2.style.zIndex);

	assert.ok(z1 >= INTERACTION_LAYER_Z_BASE);
	assert.ok(z2 > z1, `second sheet zIndex (${z2}) must sit above first (${z1})`);
});

test("HostDialog + ClassroomDialogCard emits strictly one role=dialog (no nested modal landmarks)", async () => {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(
			<InteractionLayersProvider>
				<AbortTurnDialog mode="turn" onClose={() => {}} onConfirm={() => {}} />
			</InteractionLayersProvider>,
		);
	});

	const dialogs = document.body.querySelectorAll('[role="dialog"]');
	assert.equal(dialogs.length, 1, "expected exactly one role=dialog in portal");
	const card = document.body.querySelector('[data-testid="abort-turn-card"]');
	assert.ok(card, "dialog card rendered");
	assert.equal(card.getAttribute("role"), null, "inner ClassroomDialogCard must not duplicate role=dialog");
	assert.equal(card.getAttribute("aria-modal"), null, "inner ClassroomDialogCard must not duplicate aria-modal");
});

test("AbortTurnBody standalone SSR render keeps a single role=dialog landmark", () => {
	const html = renderToStaticMarkup(
		<AbortTurnBody mode="question" onClose={() => {}} onConfirm={() => {}} />,
	);
	const matches = html.match(/role="dialog"/g) ?? [];
	assert.equal(matches.length, 1);
});

test("sessionMarkdown names chosen option labels from structured ask_user_question answers", () => {
	const md = sessionMarkdown([
		{
			id: "tr_1",
			role: "toolResult",
			toolCallId: "tc_1",
			toolName: "ask_user_question",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: 1,
			details: {
				questionText: "Which direction first?",
				answers: [
					{ label: "Intuition before proofs", value: "intuition", index: 0 },
					"Concrete examples",
				],
			},
		} as unknown as Parameters<typeof sessionMarkdown>[0][number],
	]);
	assert.match(md, /The learner chose: Intuition before proofs, Concrete examples/);
	assert.doesNotMatch(md, /\[object Object\]/);
});
