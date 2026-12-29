import React, { act, useState } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { SideThreadBody } from "../components/side-thread.tsx";
import { useEnterSubmits } from "../components/enter-submits.ts";
import type { SideThreadState } from "../components/use-side-thread.ts";

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => { await dispose?.(); dispose = undefined; });

async function fixture(recording: boolean, mode: "popover" | "panel" = "popover") {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	// Linkedom has no native oninput property; advertise modern input
	// support so React does not select its legacy IE value-change polyfill.
	Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({ React, window: dom.window, document: dom.document,
		navigator: { userAgent: "", platform: "" }, IS_REACT_ACT_ENVIRONMENT: true })) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	const sent: string[] = [];
	let saved = ""; let toggles = 0; let finishes = 0; let cancels = 0; let closes = 0; let clearedOutcomes = 0; let mainSubmits = 0;
	const levelRef = { current: 0 };
	const state: SideThreadState = { threadId: "side_lesson", segmentId: "lesson", messages: [], answering: false,
		streamText: "", mode, anchor: { kind: "composer" } };
	function Harness() {
		useEnterSubmits(() => { mainSubmits++; });
		const [draft, setDraft] = useState(saved);
		const [active, setActive] = useState(recording);
		return <SideThreadBody state={state} draft={draft} readDraft={() => saved}
			onDraftChange={(text) => { saved = text; }}
			dictation={{ active, phase: active ? "recording" : "idle", blocked: false, error: null, levelRef,
				toggle: () => { toggles++; },
				cancel: () => { cancels++; setActive(false); },
				clearOutcome: () => { clearedOutcomes++; },
				finish: async () => {
					finishes++; saved = "Dictated clarification"; setDraft(saved); setActive(false);
				} }}
			onAsk={async (text) => { sent.push(text); return true; }} onStop={() => {}} onExpand={() => {}} onFloat={() => {}} onClose={() => { closes++; }} />;
	}
	dispose = async () => {
		await act(async () => root.unmount());
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	await act(async () => root.render(<Harness />));
	return {
		dom, sent,
		saved: () => saved,
		finishes: () => finishes,
		toggles: () => toggles,
		cancels: () => cancels,
		closes: () => closes,
		clearedOutcomes: () => clearedOutcomes,
		levelRef,
		mainSubmits: () => mainSubmits,
	};
}

test("side Send finishes speech before reading the authoritative draft, even before React commits", async () => {
	const f = await fixture(true);
	const send = document.querySelector<HTMLButtonElement>('[aria-label="Send side question"]')!;
	assert.equal(send.disabled, false, "a speech-only draft can be submitted");
	await act(async () => { send.click(); });
	assert.equal(f.finishes(), 1);
	assert.deepEqual(f.sent, ["Dictated clarification"]);
	assert.equal(f.saved(), "");
});

test("the dictate chord in the side composer is consumed locally, not also sent to the main recorder", async () => {
	const f = await fixture(false);
	const storage = new Map<string, string>();
	Object.defineProperty(f.dom.window, "localStorage", {
		configurable: true,
		value: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => { storage.set(k, v); },
			removeItem: (k: string) => { storage.delete(k); },
		},
	});
	const { saveOverrides } = await import("../src/core/keyboard.ts");
	saveOverrides({ "toggle-dictation": "mod+d" });
	let reachedWindow = 0;
	window.addEventListener("keydown", () => { reachedWindow++; });
	const chord = Object.assign(new f.dom.window.Event("keydown", { bubbles: true, cancelable: true }), {
		key: "d", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
	});
	await act(async () => { document.querySelector("textarea")!.dispatchEvent(chord); });
	assert.equal(f.toggles(), 1);
	assert.equal(chord.defaultPrevented, true);
	assert.equal(reachedWindow, 0);
});

test("docked side-control Enter stays native and cannot submit the main question", async () => {
	const f = await fixture(false, "panel");
	const button = document.querySelector<HTMLButtonElement>('[data-testid="side-dictation-toggle"]')!;
	const enter = Object.assign(new f.dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" });
	await act(async () => { button.dispatchEvent(enter); });
	assert.equal(f.mainSubmits(), 0);
	assert.equal(enter.defaultPrevented, false, "the browser still owns native button activation");
	await act(async () => button.click());
	assert.equal(f.toggles(), 1);
});

test("side input bars follow actual microphone level, not a decorative animation", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const f = await fixture(true);
	const meter = () => document.querySelector('[data-testid="side-input-meter"]')!;
	assert.equal(meter().getAttribute("aria-valuenow"), "0");
	f.levelRef.current = 0.5;
	await act(async () => t.mock.timers.tick(60));
	assert.equal(meter().getAttribute("aria-valuenow"), "100");
	const loud = meter().children[1]!.getAttribute("style");
	f.levelRef.current = 0;
	await act(async () => t.mock.timers.tick(60));
	assert.equal(meter().getAttribute("aria-valuenow"), "0");
	assert.notEqual(meter().children[1]!.getAttribute("style"), loud);
	assert.equal(f.mainSubmits(), 0); assert.deepEqual(f.sent, []);
});

test("Escape inside side composer cancels active dictation without closing, and closes once idle", async () => {
	const f = await fixture(true);
	const textarea = document.querySelector("textarea")!;
	const esc1 = Object.assign(new f.dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
	await act(async () => { textarea.dispatchEvent(esc1); });
	assert.equal(f.cancels(), 1);
	assert.equal(f.closes(), 0, "Esc while dictating discards speech and keeps the side thread open");
	assert.equal(esc1.defaultPrevented, true);

	const esc2 = Object.assign(new f.dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
	await act(async () => { textarea.dispatchEvent(esc2); });
	assert.equal(f.closes(), 1, "Esc while idle closes the side thread");
});
