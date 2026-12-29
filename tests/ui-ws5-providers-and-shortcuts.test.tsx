import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot, type Root } from "react-dom/client";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ChatGPTUIProvider } from "../components/settings/chatgpt-connection.tsx";
import { CustomEndpointEditor } from "../components/settings/custom-endpoint-editor.tsx";
import { KeyTableRow } from "../components/settings/key-table-rows.tsx";
import { KeysSection } from "../components/settings/keys-section.tsx";
import { KeyboardSection } from "../components/settings/keyboard-section.tsx";
import { NativeSubscriptionUIProvider } from "../components/settings/subscription-connections.tsx";
import { effectiveKeymap, isReservedCoreShortcutBinding, loadOverrides } from "../src/core/keyboard.ts";
import { installModalDom } from "./modal-dom.ts";

const originalFetch = globalThis.fetch;
let root: Root | undefined;
let cleanup: (() => void) | undefined;

function setupDom() {
	const dom = parseHTML("<html><head></head><body><div id='root'></div></body></html>");
	const storage = new Map<string, string>();
	const globals = {
		React,
		window: dom.window,
		document: dom.document,
		Element: dom.window.Element,
		HTMLElement: dom.window.HTMLElement,
		Node: dom.window.Node,
		CustomEvent: dom.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	Object.assign(dom.window, {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => { storage.set(k, v); },
			removeItem: (k: string) => { storage.delete(k); },
		},
	});
	const restoreModal = installModalDom(dom);
	root = createRoot(dom.document.querySelector("#root")!);
	cleanup = () => {
		restoreModal();
		for (const [k, desc] of saved) {
			if (desc) Object.defineProperty(globalThis, k, desc);
			else Reflect.deleteProperty(globalThis, k);
		}
		delete (dom.window as unknown as { lh?: unknown }).lh;
		globalThis.fetch = originalFetch;
	};
	return { dom, storage };
}

afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	await new Promise((r) => setTimeout(r, 5));
	cleanup?.();
	cleanup = undefined;
});

describe("UI-WS5 Gate 1: Providers active-first UX, disconnect confirm, middle-dot purge & WCAG shortcuts", () => {
	it("orders active/configured provider keys first, masks inputs with show/hide toggle, and renders verification badges", async () => {
		setupDom();
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url === "/api/claude-code") return Response.json({ state: "not-found", version: null, minimumVersion: "2.1.259" });
			if (url === "/api/models") return Response.json({ models: [], slots: {}, providers: [] });
			if (url === "/api/custom-provider") {
				return Response.json({ baseUrl: "", authMode: "keyless", keySource: "none", keyPresent: false, keyReuseRequired: false, models: [], overrides: {}, manualModels: [] });
			}
			if (url === "/api/settings") return Response.json({ settings: { version: 1 } });
			return Response.json({
				providers: [
					{ id: "anthropic", envVar: "ANTHROPIC_API_KEY", label: "Anthropic" },
					{ id: "openai", envVar: "OPENAI_API_KEY", label: "OpenAI" },
					{ id: "google", envVar: "GEMINI_API_KEY", label: "Google Gemini" },
				],
				keys: [
					{ id: "ANTHROPIC_API_KEY", info: null, present: false, masked: null, source: "none", shadowedByEnv: false },
					{ id: "GEMINI_API_KEY", info: null, present: true, masked: "…9999 (39 chars)", source: "file", shadowedByEnv: false },
					{ id: "OPENAI_API_KEY", info: null, present: false, masked: null, source: "none", shadowedByEnv: false },
				],
			});
		};

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<ChatGPTUIProvider>
						<NativeSubscriptionUIProvider>
							<KeysSection />
						</NativeSubscriptionUIProvider>
					</ChatGPTUIProvider>
				</InteractionLayersProvider>,
			);
		});

		const connectedGroup = document.querySelector('[data-testid="group-connected-providers"]')!;
		const addGroup = document.querySelector('[data-testid="group-provider-keys"]')!;
		assert.ok(connectedGroup, "active-first Connected providers group renders at top");
		assert.ok(
			Boolean(connectedGroup.compareDocumentPosition(addGroup) & 4),
			"Connected providers appears before Add a provider",
		);
		assert.ok(connectedGroup.querySelector('[data-testid="key-gemini_api_key-row"]'), "configured key lives in Connected providers");
		// Verify zero middle-dots in rendered Providers status rows.
		assert.equal(connectedGroup.textContent?.includes("·"), false, "no middle-dot separators in Connected providers");
		assert.equal(addGroup.textContent?.includes("·"), false, "no middle-dot separators in Add a provider");

		// Masked input with explicit reveal toggle and verification feedback.
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<KeyTableRow
						label="OpenAI"
						status={{ id: "OPENAI_API_KEY", info: null, present: true, masked: "…1234 (48 chars)", source: "file", shadowedByEnv: false }}
						verificationNote="verified"
						expanded={false}
						onToggle={() => {}}
						onSave={async () => null}
						onCancel={() => {}}
						testid="key-openai"
					/>
				</InteractionLayersProvider>,
			);
		});
		assert.equal(document.querySelector('[data-testid="key-verification-note"]')?.textContent, "Key verified and saved");

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<KeyTableRow
						label="OpenAI"
						status={{ id: "OPENAI_API_KEY", info: null, present: false, masked: null, source: "none", shadowedByEnv: false }}
						expanded={true}
						onToggle={() => {}}
						onSave={async () => null}
						onCancel={() => {}}
						testid="key-openai"
					/>
				</InteractionLayersProvider>,
			);
		});
		const input = document.querySelector<HTMLInputElement>('[data-testid="key-openai-input"]')!;
		const reveal = document.querySelector<HTMLButtonElement>('[data-testid="key-openai-reveal"]')!;
		assert.equal(input.type, "password", "API key input starts masked");
		await act(async () => reveal.click());
		assert.equal(input.type, "text", "Reveal toggle exposes key on demand");
		await act(async () => reveal.click());
		assert.equal(input.type, "password", "Second click re-masks API key");
	});

	it("requires two-step inline confirmation before disconnecting a configured Custom endpoint", async () => {
		setupDom();
		let deleteCalls = 0;
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<CustomEndpointEditor
						revision0="rev-1"
						authMode0="keyless"
						keySource0="none"
						keyReuseRequired0={false}
						baseUrl0="http://localhost:11434/v1"
						keyPresent={false}
						models={[{ id: "llama3.2", context: 8192, maxTokens: 4096, reasoning: false }]}
						overrides={{}}
						manualModels0={[]}
						onReload={() => {}}
						onSaved={() => {}}
						onPinsSaved={() => {}}
						onCancel={() => {}}
						onDelete={async () => {
							deleteCalls++;
							return null;
						}}
					/>
				</InteractionLayersProvider>,
			);
		});
		const disconnectBtn = document.querySelector<HTMLButtonElement>('[data-testid="custom-delete"]')!;
		await act(async () => disconnectBtn.click());
		assert.equal(deleteCalls, 0, "first click never deletes immediately");
		assert.ok(document.querySelector('[data-testid="custom-disconnect-confirm"]'), "inline confirm bar appears");
		await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="custom-delete-cancel"]')!.click());
		assert.equal(document.querySelector('[data-testid="custom-disconnect-confirm"]'), null);
		assert.equal(deleteCalls, 0);
		await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="custom-delete"]')!.click());
		await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="custom-delete-confirm"]')!.click());
		assert.equal(deleteCalls, 1, "confirming deletes once");
	});

	it("enforces WCAG 2.1.2 shortcut freedom: reserved core keys cannot bind or hijack focus traversal", async () => {
		for (const reserved of ["tab", "shift+tab", "enter", "shift+enter", "escape", "space", " "]) {
			assert.equal(isReservedCoreShortcutBinding(reserved), true, `${reserved} must be reserved`);
		}
		assert.equal(isReservedCoreShortcutBinding("mod+k"), false);
		assert.equal(isReservedCoreShortcutBinding("alt+t"), false);

		const { storage } = setupDom();
		// Even if legacy localStorage tries to hijack Tab / Shift+Tab, effectiveKeymap ignores it.
		storage.set("lh:keymap", JSON.stringify({ find: "tab", "cycle-thinking": "shift+tab" }));
		const map = effectiveKeymap();
		assert.equal(map.has("tab"), false, "Tab is never in effectiveKeymap");
		assert.equal(map.has("shift+tab"), false, "Shift+Tab is never in effectiveKeymap");

		// KeyboardSection rejects binding Space/Enter/Tab with an inline alert.
		storage.clear();
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<KeyboardSection />
				</InteractionLayersProvider>,
			);
		});
		const rebindFind = document.querySelector<HTMLButtonElement>('[data-testid="kbd-rebind-find"]')!;
		await act(async () => rebindFind.click());
		for (const key of ["Tab", "Enter", " "]) {
			const ev = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key, code: key === " " ? "Space" : key });
			await act(async () => { window.dispatchEvent(ev); });
			assert.deepEqual(loadOverrides(), {}, `${key} must not persist as a shortcut override`);
			assert.ok(document.querySelector('[data-testid="kbd-rebind-error"]')?.textContent?.includes("reserved"));
		}
	});

	it("audits UI-WS5 copy hygiene: zero legacy brand or 'Settings → Agent' in user-facing settings & plugins", () => {
		const files = [
			"../components/settings/settings-dialog.tsx",
			"../components/settings/agent-section.tsx",
			"../components/settings/keys-section.tsx",
			"../components/settings/key-table-rows.tsx",
			"../components/settings/curricula-section.tsx",
			"../components/settings/graph-section.tsx",
			"../components/settings/keyboard-section.tsx",
			"../plugins/flashcards/src/main.js",
			"../plugins/drawing-pad/src/main.ts",
		];
		for (const rel of files) {
			const text = readFileSync(new URL(rel, import.meta.url), "utf8");
			const legacyBrand = ["Brain", "Workbench"].join(" "); assert.equal(text.includes(legacyBrand), false, `${rel} must not contain legacy brand copy`);
			assert.equal(text.includes("Settings → Agent"), false, `${rel} must not contain legacy 'Settings → Agent' copy`);
		}
	});
});
