import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { installModalDom } from "./modal-dom.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { DeleteSourceBody } from "../components/delete-source-dialog.tsx";
import { computeMenuPlacement } from "../components/menu-shell.tsx";
import { InlineRenameInput } from "../components/platform/inline-rename-input.tsx";
import { ContextMenuItem, ContextMenuSeparator } from "../components/platform/context-menu-item.tsx";

const bootstrap = parseHTML("<html><body></body></html>");
const savedBoot = new Map(["window", "document"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
Object.assign(globalThis, { window: bootstrap.window, document: bootstrap.document });
const { DeleteCurriculumDialog } = await import("../components/delete-curriculum-dialog.tsx");
const { MenuShell } = await import("../components/menu-shell.tsx");
const { ThinSelect } = await import("../components/settings/controls.tsx");
for (const [k, d] of savedBoot) {
	if (d) Object.defineProperty(globalThis, k, d);
	else Reflect.deleteProperty(globalThis, k);
}

let root: Root | null = null;
let cleanupDom: (() => void) | null = null;

function setupDom() {
	const dom = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
	const globals = {
		window: dom.window,
		self: dom.window,
		document: dom.document,
		HTMLElement: dom.window.HTMLElement,
		HTMLInputElement: dom.window.HTMLInputElement,
		HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
		Element: dom.window.Element,
		Node: dom.window.Node,
		requestAnimationFrame: (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		},
		cancelAnimationFrame: () => {},
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
	Object.assign(globalThis, globals);
	const restoreModal = installModalDom(dom);
	const proto = dom.window.HTMLElement.prototype;
	const origRect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
	Object.defineProperty(proto, "getBoundingClientRect", {
		configurable: true,
		value() {
			return { top: 100, bottom: 132, left: 100, right: 320, width: 220, height: 32, x: 100, y: 100, toJSON() {} };
		},
	});
	root = createRoot(dom.document.querySelector("#root")!);
	cleanupDom = () => {
		if (origRect) Object.defineProperty(proto, "getBoundingClientRect", origRect);
		else Reflect.deleteProperty(proto, "getBoundingClientRect");
		restoreModal();
		for (const [k, d] of saved) {
			if (d) Object.defineProperty(globalThis, k, d);
			else Reflect.deleteProperty(globalThis, k);
		}
	};
	return dom;
}

afterEach(async () => {
	await act(async () => {
		root?.unmount();
	});
	// FocusScope's delayed unmount event still needs the fixture DOM.
	await new Promise((resolve) => setTimeout(resolve, 10));
	root = null;
	cleanupDom?.();
	cleanupDom = null;
});

describe("UI-WS1 Pillar 6 — Unified CRUD Dialogs, Context Menus, Inline Rename & ThinSelect", () => {
	it("DeleteCurriculumDialog mounts a single role=dialog (no nested alertdialog), reserves impact slot while loading, and uses size-4 checkboxes + DialogInlineError", async () => {
		const dom = setupDom();
		let resolveImpact!: (res: Response) => void;
		const origFetch = globalThis.fetch;
		globalThis.fetch = ((url: string, init?: RequestInit) => {
			if (String(url).includes("deletionImpact=1")) {
				return new Promise<Response>((r) => {
					resolveImpact = r;
				});
			}
			if (init?.method === "DELETE") {
				return Promise.resolve(
					new Response(JSON.stringify({ error: "Server busy" }), {
						status: 500,
						headers: { "content-type": "application/json" },
					}),
				);
			}
			return Promise.resolve(new Response("{}", { status: 200 }));
		}) as typeof fetch;

		try {
			await act(async () => {
				root!.render(
					<InteractionLayersProvider>
						<DeleteCurriculumDialog
							curriculum={{ id: "c1", title: "Linear Algebra $\\mathbb{R}^n$" }}
							onClose={() => {}}
							onDeleted={() => {}}
						/>
					</InteractionLayersProvider>,
				);
			});

			// Strictly one dialog landmark and zero nested alertdialog
			assert.equal(dom.document.querySelectorAll('[role="dialog"]').length, 1);
			assert.equal(dom.document.querySelectorAll('[role="alertdialog"]').length, 0);

			// Reserved impact loading slot & disabled confirm button during impact fetch
			const loadingSlot = dom.document.querySelector('[data-testid="delete-curriculum-impact-loading"]');
			assert.ok(loadingSlot, "must reserve impact loading container");
			const confirmBtn = dom.document.querySelector<HTMLButtonElement>('[data-testid="confirm-delete-curriculum"]')!;
			assert.equal(confirmBtn.disabled, true, "confirm disabled while impact is loading");

			// Resolve impact with linked lessons + exclusive Sky nodes
			await act(async () => {
				resolveImpact(
					new Response(
						JSON.stringify({ linkedLessonCount: 2, linkedPracticeCount: 1, exclusiveSkyNodeCount: 3 }),
						{ status: 200, headers: { "content-type": "application/json" } },
					),
				);
				await Promise.resolve();
			});

			assert.equal(dom.document.querySelector('[data-testid="delete-curriculum-impact-loading"]'), null);
			assert.equal(confirmBtn.disabled, false);
			const cb = dom.document.querySelector<HTMLInputElement>('[data-testid="delete-curriculum-sessions-checkbox"]')!;
			assert.ok(cb.className.includes("size-4"), "unified size-4 checkbox");

			// Trigger DELETE error and verify inline retry button appears
			await act(async () => {
				confirmBtn.click();
				await Promise.resolve();
			});
			const errBox = dom.document.querySelector('[data-testid="delete-curriculum-error"]');
			assert.ok(errBox?.textContent?.includes("Server busy"));
			assert.ok(dom.document.querySelector('[data-testid="delete-curriculum-retry"]'), "inline Try again button present");
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("DeleteSourceBody keeps honest 'Remove' confirm label on error, renders names with ClassroomText, and provides inline Try again", () => {
		const html = renderToStaticMarkup(
			<DeleteSourceBody
				sources={[{ id: "s1", kind: "chat", label: "Proof of $a^2 + b^2$", createdAt: "2026-01-01" } as never]}
				folders={[]}
				deleteSessions={false}
				onDeleteSessions={() => {}}
				busy={false}
				failure="Disk locked"
				onClose={() => {}}
				onRun={() => {}}
			/>,
		);
		assert.match(html, /data-testid="source-delete-confirm"[^>]*>Remove</);
		assert.match(html, /data-testid="source-delete-retry"[^>]*>Try again</);
		assert.match(html, /katex/, "source name math must render via ClassroomText");
		assert.doesNotMatch(html, /text-destructive/, "DialogConfirmButton uses --miss instead of legacy text-destructive");
	});

	it("MenuShell keyboard traversal walks <Link> (a[href]) and [role='menuitem'] items alongside buttons", async () => {
		const dom = setupDom();
		function Harness() {
			const anchorRef = React.useRef<HTMLButtonElement>(null);
			return (
				<InteractionLayersProvider>
					<button ref={anchorRef} type="button">
						Open
					</button>
					<MenuShell
						anchorRef={anchorRef}
						testid="link-menu"
						role="menu"
						preferredSide="down"
						menuClass="w-48"
						onClose={() => "closed"}
					>
						<ContextMenuItem testId="mi-btn" label="Copy" onClick={() => {}} />
						<ContextMenuItem testId="mi-link" label="Practice this" href="/chat/new" />
						<ContextMenuSeparator />
						<ContextMenuItem testId="mi-del" label="Delete…" tone="destructive" onClick={() => {}} />
					</MenuShell>
				</InteractionLayersProvider>
			);
		}
		await act(async () => {
			root!.render(<Harness />);
		});

		const menu = dom.document.querySelector<HTMLElement>('[data-testid="link-menu"]')!;
		const btn = dom.document.querySelector<HTMLElement>('[data-testid="mi-btn"]')!;
		const link = dom.document.querySelector<HTMLElement>('[data-testid="mi-link"]')!;
		const del = dom.document.querySelector<HTMLElement>('[data-testid="mi-del"]')!;
		assert.equal(menu.getAttribute("role"), "menu");
		assert.equal(link.tagName, "A");
		assert.equal(link.getAttribute("role"), "menuitem");

		const press = async (key: string) => {
			await act(async () => {
				const ev = new dom.window.Event("keydown", { bubbles: true, cancelable: true });
				Object.assign(ev, { key });
				menu.dispatchEvent(ev);
			});
		};

		await press("ArrowDown");
		assert.equal(dom.document.activeElement, btn);
		await press("ArrowDown");
		assert.equal(dom.document.activeElement, link, "ArrowDown must traverse <Link> menuitem");
		await press("ArrowDown");
		assert.equal(dom.document.activeElement, del);
		await press("Home");
		assert.equal(dom.document.activeElement, btn);
		await press("End");
		assert.equal(dom.document.activeElement, del);
	});

	it("ThinSelect forwards w-full & min-w-0 onto outer wrapper and defaults matchAnchorWidth with 144px floor", () => {
		const html = renderToStaticMarkup(
			<ThinSelect
				value="a"
				onChange={() => {}}
				ariaLabel="Choose"
				testid="ts-full"
				className="w-full min-w-0 text-left"
			>
				<option value="a">Alpha</option>
				<option value="b">Beta</option>
			</ThinSelect>,
		);
		// Outer wrapper receives w-full min-w-0
		assert.match(html, /^<div class="[^"]*w-full[^"]*min-w-0[^"]*">/);
		// Inner button also carries w-full min-w-0 and text-left
		assert.match(html, /<button[^>]*class="[^"]*w-full[^"]*min-w-0[^"]*text-left[^"]*"/);

		// computeMenuPlacement enforces 144px minimum floor when matchAnchorWidth is true
		const small = computeMenuPlacement(
			{ top: 100, bottom: 132, left: 100, right: 180, width: 80 },
			{ width: 1280, height: 800 },
			200,
			"down",
			"right",
			true,
		);
		assert.equal(small.style.width, 144);
	});

	it("InlineRenameInput keeps 15px parity, prevents Enter+blur double-commit, and cancels on Escape", async () => {
		const dom = setupDom();
		const commits: string[] = [];
		let cancels = 0;

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<InlineRenameInput
						initialValue="Original title"
						ariaLabel="Rename item"
						testId="rename-input"
						onCommit={(v) => {
							commits.push(v);
						}}
						onCancel={() => {
							cancels++;
						}}
					/>
				</InteractionLayersProvider>,
			);
		});

		const input = dom.document.querySelector<HTMLInputElement>('[data-testid="rename-input"]')!;
		assert.ok(input.className.includes("text-[length:var(--lh-ui-group)]"), "must preserve --lh-ui-group height parity with SessionRow");

		// Enter followed by blur commits strictly once
		await act(async () => {
			const enter = new dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(enter, { key: "Enter" });
			input.dispatchEvent(enter);
			input.dispatchEvent(new dom.window.Event("focusout", { bubbles: true }));
		});
		assert.deepEqual(commits, ["Original title"]);
		assert.equal(cancels, 0);

		// Fresh instance: Escape cancels cleanly without committing
		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<InlineRenameInput
						key="second"
						initialValue="Another title"
						ariaLabel="Rename item"
						testId="rename-input-2"
						onCommit={(v) => {
							commits.push(v);
						}}
						onCancel={() => {
							cancels++;
						}}
					/>
				</InteractionLayersProvider>,
			);
		});
		const input2 = dom.document.querySelector<HTMLInputElement>('[data-testid="rename-input-2"]')!;
		await act(async () => {
			const esc = new dom.window.Event("keydown", { bubbles: true, cancelable: true });
			Object.assign(esc, { key: "Escape" });
			input2.dispatchEvent(esc);
		});
		assert.equal(cancels, 1);
		assert.deepEqual(commits, ["Original title"]);
	});
});
