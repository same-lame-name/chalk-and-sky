/**
 * Tooltip-wave mechanism pins (owner, 2026-09-25): the composition rule —
 * icon/pill controls ride the styled Radix tooltip via Hint, the shortcut
 * appended as an em-dash suffix off the LIVE registry (a rebind changes
 * the suffix); truncation-reveals keep native title=; the copy carries no
 * internal vocabulary. Node 26 exposes the host platform through navigator,
 * so expectations cover Mac glyphs AND Ctrl+/Shift+ elsewhere. Composition
 * is the pin; running on a Mac must not be a test prerequisite.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Hint, hintText } from "../components/ui/hint.tsx";
import { TOOLTIP_DELAY_MS } from "../components/ui/tooltip.tsx";
import { AUTO_UPDATE_HINT } from "../components/settings/update-settings.tsx";
import { IS_MAC } from "../src/core/keyboard.ts";

describe("hintText — the parenthesized composition", () => {
	it("a registry action appends the LIVE binding when active and omits parens when unbound", () => {
		assert.equal(hintText("Find", "find"), IS_MAC ? "Find (⌘F)" : "Find (Ctrl+F)");
		assert.equal(hintText("Settings", "open-settings"), IS_MAC ? "Settings (⌘,)" : "Settings (Ctrl+,)");
		assert.equal(hintText("Sidebar", "toggle-sidebar"), IS_MAC ? "Sidebar (⌘B)" : "Sidebar (Ctrl+B)");
		// Opt-in actions unbound by default never render dangling empty parentheses
		assert.equal(hintText("Dictate", "toggle-dictation"), "Dictate");
		assert.equal(hintText("Search sessions", "sessions-search"), "Search sessions");
	});

	it("surface-owned keys ride the binding prop (no registry entry)", () => {
		assert.equal(hintText("Close", undefined, "escape"), "Close (Esc)");
		assert.equal(hintText("Send", undefined, "enter"), "Send (↵)");
	});

	it("no shortcut = the label alone, no dangling dash", () => {
		assert.equal(hintText("Home"), "Home");
		assert.equal(hintText("Stop dictation (Esc)"), "Stop dictation (Esc)");
	});
});

describe("subtlety round pins (owner 2026-09-25)", () => {
	it("the rest delay is 500ms — tooltips appear on pause, never in passing", () => {
		assert.equal(TOOLTIP_DELAY_MS, 500);
	});
});

describe("spot-pins: the dev-speak cull (owner copy review at merge)", () => {
	it("the auto-update hint is honest user language — no stream jargon", () => {
		assert.equal(AUTO_UPDATE_HINT, "Check at startup and every 24 hours. Turning this off does not stop updates already in progress or ready to install.");
		assert.ok(!AUTO_UPDATE_HINT.includes("wave"), "no stream vocabulary");
	});
});

describe("Hint — the mechanism (SSR: the tooltip itself stays closed)", () => {
	it("asChild: no wrapper DOM — the control keeps its own testid and classes", () => {
		const html = renderToStaticMarkup(
			createElement(Hint, {
				label: "Dictate",
				action: "toggle-dictation",
				children: createElement("button", { "data-testid": "dictation-toggle", className: "the-quiet-chrome" }, "Dictate"),
			}),
		);
		assert.match(html, /^<button/, "the trigger IS the button — nothing wraps it");
		assert.ok(html.includes('data-testid="dictation-toggle"'));
		assert.ok(html.includes("the-quiet-chrome"));
		assert.ok(!html.includes("<span"), "no portal content renders while closed");
	});

	it("eliminates double-tooltip title= collisions and ensures pointer cursors & R1 disabled arrow contrast (UI-WS1)", () => {
		const pluginView = fs.readFileSync(new URL("../components/plugin-view.tsx", import.meta.url), "utf8");
		assert.doesNotMatch(pluginView, /title="Plugin settings"/, "plugin-view.tsx must not set title= inside Hint");

		const chatHeader = fs.readFileSync(new URL("../components/room/chat-header.tsx", import.meta.url), "utf8");
		assert.doesNotMatch(chatHeader, /title=\{titleText\}/, "chat-header.tsx must not set title= inside Rename Hint");

		const button = fs.readFileSync(new URL("../components/ui/button.tsx", import.meta.url), "utf8");
		assert.match(button, /cursor-pointer disabled:cursor-default/);

		const navArrows = fs.readFileSync(new URL("../components/platform/navigation-arrows.tsx", import.meta.url), "utf8");
		assert.match(navArrows, /cursor-pointer/);
		assert.match(navArrows, /disabled:opacity-100 disabled:text-\[var\(--line-strong\)\]/);
		assert.doesNotMatch(navArrows, /disabled:opacity-30|disabled:opacity-45/);
	});
});