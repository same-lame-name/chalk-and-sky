import React, { act } from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { FilePathDropZone } from "../components/file-path-drop-zone.tsx";
import { FileDropRegistryProvider, useFileDropTarget } from "../components/file-drop-context.tsx";
import { useDictationTarget } from "../components/dictation.tsx";
import { PathInput } from "../components/path-input.tsx";
import { readPathInput, restorePathSelection } from "../components/path-input-dom.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

/** No native DataTransfer/Selection in linkedom. These shims exercise React's
 * real bubbling handlers and the editor's logical caret contract, not OS drag. */
async function fixture({ desktop = true, claimed = true, onContentRoot }: {
	desktop?: boolean;
	claimed?: boolean;
	onContentRoot?: (element: HTMLElement | null) => void;
} = {}) {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	let active: Element = doc.body;
	Object.defineProperty(doc, "activeElement", { get: () => active });
	const selection = {
		anchorNode: null as Node | null, anchorOffset: 0, focusNode: null as Node | null, focusOffset: 0,
		setBaseAndExtent(anchorNode: Node, anchorOffset: number, focusNode: Node, focusOffset: number) {
			Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset });
		},
	};
	Object.assign(doc, { getSelection: () => selection, oninput: null });
	win.HTMLElement.prototype.focus = function () { active = this; };
	const resolved: File[] = [];
	const backingPaths = new Map<File, string | Error>();
	const appends: string[] = [];
	let byteReads = 0;
	let uploads = 0;
	let submits = 0;
	let keys = 0;
	let value = "readthis";
	const bridge = desktop ? { getPathForFile(file: File) {
		resolved.push(file);
		const result = backingPaths.get(file);
		if (result instanceof Error) throw result;
		return result ?? "";
	} } : undefined;
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
		fetch: () => { uploads++; throw new Error("No network expected for file drops"); },
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const oldBridge = Object.getOwnPropertyDescriptor(win, "lh");
	Object.defineProperty(win, "lh", { configurable: true, value: bridge });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	function Harness() {
		useDictationTarget((text) => appends.push(text), claimed);
		return <>
			<aside data-testid="sidebar">Sidebar</aside>
			<FilePathDropZone onContentRoot={onContentRoot}>
				<form onSubmit={(event) => { event.preventDefault(); submits++; }}>
					<PathInput data-testid="editor" value={value} onValueChange={(next) => { value = next; draw(); }} onKeyDown={() => { keys++; }} />
					<button type="button" data-testid="elsewhere">Elsewhere</button>
					<div data-testid="content">Content away from the input</div>
				</form>
			</FilePathDropZone>
		</>;
	}
	function draw() { root.render(<Harness />); }
	await act(async () => { draw(); });
	cleanup = async () => {
		await act(async () => { root.unmount(); });
		if (oldBridge) Object.defineProperty(win, "lh", oldBridge);
		else delete (win as unknown as Record<string, unknown>).lh;
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};
	const editor = doc.querySelector<HTMLElement>('[data-testid="editor"]')!;
	function file(name: string, path?: string | Error) {
		const result = new File(["synthetic bytes must never be read"], name, { type: "application/pdf" });
		for (const method of ["text", "arrayBuffer", "stream"] as const) {
			Object.defineProperty(result, method, { value: () => { byteReads++; throw new Error("No file content reads"); } });
		}
		if (path !== undefined) backingPaths.set(result, path);
		return result;
	}
	function transfer(files: File[], directories: number[] = [], types = ["Files"]) {
		return {
			types,
			files: Object.assign([...files], { item: (index: number) => files[index] ?? null }),
			items: files.map((file, index) => ({ kind: "file", type: file.type, getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: directories.includes(index), isFile: !directories.includes(index) }) })),
			dropEffect: "none",
		};
	}
	async function event(type: string, dataTransfer = transfer([]), target: Element = doc.querySelector('[data-testid="content"]')!) {
		const event = Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
		await act(async () => { target.dispatchEvent(event); });
		return event;
	}
	return {
		doc, editor, appends, resolved, file, transfer, event,
		get value() { return value; },
		get status() { return doc.querySelector('[role="status"]')?.textContent ?? ""; },
		focusEditor(offset: number) {
			editor.focus();
			restorePathSelection(editor, { anchor: offset, focus: offset });
			doc.dispatchEvent(new win.Event("selectionchange"));
		},
		assertPathOnly() { assert.equal(byteReads, 0); assert.equal(uploads, 0); assert.equal(submits, 0); assert.equal(keys, 0); },
	};
}

test("desktop drop inserts quoted paths at the focused editor caret instead of the dictation claimant", async () => {
	const f = await fixture();
	f.focusEditor(4);
	const paths = ["/actual/course notes.pdf", "C:\\course\\chapter`one.pdf", "\\\\host\\share\\図.png"];
	const files = paths.map((path, index) => f.file(`display-name-${index}.pdf`, path));
	const dropped = await f.event("drop", f.transfer(files));
	assert.equal(dropped.defaultPrevented, true);
	assert.equal(f.value, `read ${paths.map(quoteFilePath).join(" ")} this`);
	assert.equal(readPathInput(f.editor), f.value);
	assert.equal(f.doc.activeElement, f.editor);
	assert.deepEqual(f.appends, [], "focused editor wins over the registered question field");
	assert.deepEqual(f.resolved, files, "only Electron's full path, never File.name, enters the draft");
	assert.equal(f.status, "", "successful file attachment is silent");
	f.assertPathOnly();
});

test("a successful drop clears an earlier failure without replacing it with a confirmation bubble", async () => {
	const f = await fixture();
	await f.event("drop", f.transfer([f.file("virtual.pdf")]));
	assert.match(f.status, /No local file paths were available/);
	await f.event("drop", f.transfer([f.file("valid.pdf", "/existing/valid.pdf")]));
	assert.deepEqual(f.appends, ["`/existing/valid.pdf`"]);
	assert.equal(f.doc.querySelector('[role="status"]'), null);
	f.assertPathOnly();
});

test("unfocused drop uses the dictation target registry, not the last focused editor", async () => {
	const f = await fixture();
	f.focusEditor(4);
	f.doc.querySelector<HTMLElement>('[data-testid="elsewhere"]')!.focus();
	const paths = ["~/notes one.pdf", "/tmp/notes`final`"];
	await f.event("drop", f.transfer(paths.map((path) => f.file("not-a-physical-path.pdf", path))));
	assert.deepEqual(f.appends, [paths.map(quoteFilePath).join(" ")]);
	assert.equal(f.value, "readthis", "saved editor caret must not override current default target");
	f.assertPathOnly();
});

test("browser drop prevents navigation, explains desktop-only local paths and never infers File.name", async () => {
	const f = await fixture({ desktop: false });
	const transfer = f.transfer([f.file("/not/a/backing/path.pdf")]);
	const enter = await f.event("dragenter", transfer);
	assert.equal(enter.defaultPrevented, true);
	assert.match(f.doc.querySelector('[data-testid="file-path-drop-indicator"]')!.textContent!, /desktop app/);
	const over = await f.event("dragover", transfer);
	assert.equal(over.defaultPrevented, true);
	assert.equal(transfer.dropEffect, "copy");
	const drop = await f.event("drop", transfer);
	assert.equal(drop.defaultPrevented, true);
	assert.match(f.status, /Local file paths can only be attached in the desktop app/);
	assert.match(f.status, /paste a full path instead/);
	assert.equal(f.doc.querySelector('[data-testid="file-path-drop-indicator"]'), null);
	assert.equal(f.value, "readthis");
	assert.deepEqual(f.appends, []);
	assert.deepEqual(f.resolved, []);
	f.assertPathOnly();
});

test("mixed files and directories retain one original path each in drop order; invalid paths are skipped", async () => {
	const f = await fixture();
	const files = [
		f.file("virtual.pdf"), f.file("bad.pdf", "relative.pdf"), f.file("broken.pdf", new Error("not backed")),
		f.file("folder", "/directory"), f.file("valid.pdf", "/existing/valid.pdf"),
		f.file("multiline.pdf", "/a\nb.pdf"), f.file("NUL.pdf", "/a\0b.pdf"), f.file("url.pdf", "file:///a.pdf"),
	];
	await f.event("drop", f.transfer(files, [3]));
	assert.deepEqual(f.appends, ["`/directory/` `/existing/valid.pdf`"]);
	assert.equal(f.resolved.includes(files[3]!), true, "a directory resolves through the same OS backing-path bridge");
	assert.match(f.status, /Some dropped items had no available file path/);
	f.assertPathOnly();
});

test("an empty folder attaches once with durable directory syntax, without enumerating descendants", async () => {
	const f = await fixture();
	f.focusEditor(4);
	const folder = f.file("empty folder", "/course/empty folder");
	const transfer = f.transfer([folder], [0]);
	transfer.items[0]!.webkitGetAsEntry = () => ({ isDirectory: true, isFile: false, createReader() { throw new Error("Must not traverse entries"); } });
	await f.event("drop", transfer);
	assert.equal(f.value, "read `/course/empty folder/` this");
	assert.deepEqual(f.resolved, [folder]);
	assert.equal(f.editor.querySelectorAll("[data-file-path-source]").length, 1);
	f.assertPathOnly();
});

test("only known directories gain markers: extensionless files and unavailable metadata are never guessed", async () => {
	const f = await fixture();
	const files = [f.file("README", "/course/README"), f.file("folder.pdf", "/course/folder.pdf"), f.file("unknown", "/course/unknown")];
	const transfer = f.transfer(files, [1]);
	transfer.items[2]!.webkitGetAsEntry = () => { throw new Error("No metadata"); };
	await f.event("drop", transfer);
	assert.deepEqual(f.appends, ["`/course/README` `/course/folder.pdf/` `/course/unknown`"]);
	f.assertPathOnly();
});

test("a drop with no backing paths or no destination has a truthful notice and stages nothing", async () => {
	const f = await fixture({ claimed: false });
	const missing = await f.event("drop", f.transfer([f.file("virtual.pdf")]));
	assert.equal(missing.defaultPrevented, true);
	assert.match(f.status, /No local file paths were available/);
	await f.event("drop", f.transfer([f.file("valid.pdf", "/existing/valid.pdf")]));
	assert.match(f.status, /Open a chat to attach file paths/);
	assert.deepEqual(f.appends, []);
	assert.equal(f.value, "readthis");
	f.assertPathOnly();
});

test("non-file drags stay native; sidebar file drops prevent navigation without attaching", async () => {
	const f = await fixture();
	const plain = f.transfer([], [], ["text/plain"]);
	for (const type of ["dragenter", "dragover", "drop"]) {
		assert.equal((await f.event(type, plain)).defaultPrevented, false);
	}
	const sidebar = f.doc.querySelector('[data-testid="sidebar"]')!;
	assert.equal((await f.event("drop", f.transfer([f.file("notes.pdf", "/existing/notes.pdf")]), sidebar)).defaultPrevented, true);
	assert.deepEqual(f.resolved, []);
	assert.deepEqual(f.appends, []);
	assert.equal(f.status, "");
	f.assertPathOnly();
});

test("nested enter/leave depth keeps the drop overlay until the zone is left; notice is dismissible", async () => {
	const f = await fixture({ desktop: false });
	const transfer = f.transfer([f.file("notes.pdf")]);
	await f.event("dragenter", transfer);
	await f.event("dragenter", transfer);
	await f.event("dragleave", transfer);
	assert.ok(f.doc.querySelector('[data-testid="file-path-drop-indicator"]'));
	await f.event("dragleave", transfer);
	assert.equal(f.doc.querySelector('[data-testid="file-path-drop-indicator"]'), null);
	await f.event("drop", transfer);
	assert.notEqual(f.status, "");
	await act(async () => { f.doc.querySelector<HTMLElement>('[aria-label="Dismiss attachment notice"]')!.click(); });
	assert.equal(f.status, "");
	f.assertPathOnly();
});

test("the host content root reports the real main column and clears on unmount", async () => {
	const seen: (HTMLElement | null)[] = [];
	const f = await fixture({ onContentRoot: (element) => { seen.push(element); } });
	const main = f.doc.querySelector<HTMLElement>("main")!;
	assert.equal(seen.length, 1);
	assert.equal(seen[0], main);
	assert.equal(main.contains(f.doc.querySelector('[data-testid="sidebar"]')), false);
	await cleanup!();
	cleanup = undefined;
	assert.deepEqual(seen, [main, null]);
});

test("production AppShell places the sidebar outside its content-only drop zone", () => {
	const source = readFileSync(new URL("../components/sidebar.tsx", import.meta.url), "utf8");
	const shell = source.slice(source.indexOf("export function AppShell("));
	assert.match(shell, /<SessionsSidebar\s*\/>\s*<FilePathDropZone\b[^>]*>[\s\S]*\{children\}[\s\S]*<\/FilePathDropZone>/);
	assert.doesNotMatch(shell, /<FilePathDropZone\b[^>]*>[\s\S]*<SessionsSidebar/);
});

test("FilePathDropZone renders safely during SSR when window is undefined", () => {
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: undefined });
	try {
		const html = renderToStaticMarkup(
			<FilePathDropZone>
				<div>Classroom surface</div>
			</FilePathDropZone>,
		);
		assert.match(html, /data-testid="file-path-drop-zone"/);
		assert.match(html, /Classroom surface/);
	} finally {
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else delete (globalThis as Record<string, unknown>).window;
	}
});

test("concurrent useFileDropTarget registrations settle without an infinite update loop and honor highest priority", async () => {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	const dropped: string[] = [];

	function Target({ active, priority, label, name }: { active: boolean; priority: number; label: string; name: string }) {
		useFileDropTarget({
			active,
			priority,
			label,
			onDropFiles: () => dropped.push(name),
		});
		return <div data-testid={`target-${name}`}>{name}</div>;
	}

	function Harness({ sideOpen }: { sideOpen: boolean }) {
		return (
			<FilePathDropZone>
				<Target active={true} priority={100} label="Drop onto your reply" name="composer" />
				{sideOpen && <Target active={true} priority={300} label="Drop onto your side question" name="side-chat" />}
				<div data-testid="stage">Stage</div>
			</FilePathDropZone>
		);
	}

	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};

	await act(async () => { root.render(<Harness sideOpen={true} />); });
	const stage = doc.querySelector('[data-testid="stage"]')!;
	const makeDropEvent = (type: string) => {
		const f = new File(["x"], "diagram.png", { type: "image/png" });
		const dt = { types: ["Files"], files: [f], items: [{ kind: "file", type: "image/png", getAsFile: () => f }], dropEffect: "none" };
		return Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), { dataTransfer: dt });
	};

	await act(async () => { stage.dispatchEvent(makeDropEvent("dragenter")); });
	assert.equal(doc.querySelector('[data-testid="file-path-drop-indicator"]')?.textContent, "Drop onto your side question");
	await act(async () => { stage.dispatchEvent(makeDropEvent("drop")); });
	assert.deepEqual(dropped, ["side-chat"]);

	await act(async () => { root.render(<Harness sideOpen={false} />); });
	await act(async () => { stage.dispatchEvent(makeDropEvent("dragenter")); });
	assert.equal(doc.querySelector('[data-testid="file-path-drop-indicator"]')?.textContent, "Drop onto your reply");
	await act(async () => { stage.dispatchEvent(makeDropEvent("drop")); });
	assert.deepEqual(dropped, ["side-chat", "composer"]);
});

test("reject-mode targets show clear drop/paste feedback instead of silent ignore or desktop-path errors", async () => {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	const pastedToActive: File[] = [];

	function Target({ rejectMode }: { rejectMode: boolean }) {
		useFileDropTarget(
			rejectMode
				? {
						active: true,
						priority: 200,
						mode: "reject",
						label: "Attachments aren't supported on this question",
						rejectReason: "Attachments aren't supported on this interactive question.",
					}
				: {
						active: true,
						priority: 100,
						mode: "accept",
						label: "Drop onto your reply",
						onDropFiles: () => {},
						onPasteFiles: (files) => pastedToActive.push(...files),
					},
		);
		return null;
	}

	function Harness({ rejectMode }: { rejectMode: boolean }) {
		const [contentRoot, setContentRoot] = React.useState<HTMLElement | null>(null);
		return (
			<FileDropRegistryProvider globalGuard contentRoot={contentRoot}>
				<aside data-testid="sidebar">
					Sidebar
					<input data-testid="plain-input" />
				</aside>
				<FilePathDropZone onContentRoot={setContentRoot}>
					<Target rejectMode={rejectMode} />
					<div data-testid="stage">Stage</div>
				</FilePathDropZone>
			</FileDropRegistryProvider>
		);
	}

	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};

	const makeDropEvent = (type: string) => {
		const f = new File(["x"], "diagram.png", { type: "image/png" });
		const dt = { types: ["Files"], files: [f], items: [{ kind: "file", type: "image/png", getAsFile: () => f }], dropEffect: "copy" };
		return Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), { dataTransfer: dt });
	};
	const makePasteEvent = () => {
		const f = new File(["x"], "clipboard.png", { type: "image/png" });
		const dt = { types: ["Files"], files: [f], items: [{ kind: "file", type: "image/png", getAsFile: () => f }], getData: () => "" };
		return Object.assign(new win.Event("paste", { bubbles: true, cancelable: true }), { clipboardData: dt });
	};

	await act(async () => { root.render(<Harness rejectMode={true} />); });
	const stage = doc.querySelector('[data-testid="stage"]')!;
	await act(async () => { stage.dispatchEvent(makeDropEvent("dragenter")); });
	const indicator = doc.querySelector('[data-testid="file-path-drop-indicator"]')!;
	assert.equal(indicator.getAttribute("data-drop-mode"), "reject");
	assert.equal(indicator.textContent, "Attachments aren't supported on this question");
	const overEvent = makeDropEvent("dragover");
	await act(async () => { stage.dispatchEvent(overEvent); });
	assert.equal(overEvent.dataTransfer.dropEffect, "none");
	const dropEvent = makeDropEvent("drop");
	await act(async () => { stage.dispatchEvent(dropEvent); });
	assert.equal(dropEvent.defaultPrevented, true);
	const firstNotice = doc.querySelector('[data-testid="global-file-action-notice"]')!;
	assert.equal(firstNotice.textContent, "Attachments aren't supported on this interactive question.");
	assert.equal(firstNotice.getAttribute("aria-live"), "assertive");
	assert.ok(firstNotice.className.includes("lh-notice-arrive"));
	assert.equal(firstNotice.getAttribute("data-notice-seq"), "1");

	// Unfocused file paste when activeTarget is in reject mode re-triggers the attention sequence and shows honest reason.
	const rejectPaste = makePasteEvent();
	await act(async () => { doc.body.dispatchEvent(rejectPaste); });
	assert.equal(rejectPaste.defaultPrevented, true);
	const secondNotice = doc.querySelector('[data-testid="global-file-action-notice"]')!;
	assert.equal(secondNotice.textContent, "Attachments aren't supported on this interactive question.");
	assert.equal(secondNotice.getAttribute("data-notice-seq"), "2");

	// Switch to accept mode: plain <input> still rejects honestly, unfocused paste routes to activeTarget, outside drop explains workspace drop.
	await act(async () => { root.render(<Harness rejectMode={false} />); });
	const plainInput = doc.querySelector<HTMLElement>('[data-testid="plain-input"]')!;
	const plainPaste = makePasteEvent();
	await act(async () => { plainInput.dispatchEvent(plainPaste); });
	assert.equal(plainPaste.defaultPrevented, true);
	assert.equal(doc.querySelector('[data-testid="global-file-action-notice"]')?.textContent, "Files can't be attached to this field.");

	const bodyPaste = makePasteEvent();
	await act(async () => { doc.body.dispatchEvent(bodyPaste); });
	assert.equal(bodyPaste.defaultPrevented, true);
	assert.equal(pastedToActive.length, 1);

	const sidebar = doc.querySelector('[data-testid="sidebar"]')!;
	await act(async () => { sidebar.dispatchEvent(makeDropEvent("dragenter")); });
	assert.ok(doc.querySelector('[data-testid="global-file-drop-indicator"]'));
	const outsideDrop = makeDropEvent("drop");
	await act(async () => { sidebar.dispatchEvent(outsideDrop); });
	assert.equal(outsideDrop.defaultPrevented, true);
	assert.equal(doc.querySelector('[data-testid="global-file-action-notice"]')?.textContent, "Drop files onto the workspace to attach them.");
});

test("Sky policy and Drawing Pad plugin bridge both route rejections through the single centralized host notice stage", async () => {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	const accepted: File[] = [];

	function SkyTarget() {
		useFileDropTarget({
			active: true,
			priority: 100,
			policy: "sky",
			label: "Drop notes or folders into your Sky",
			onAcceptFiles: (files) => accepted.push(...files),
		});
		return <div data-testid="sky-stage">Sky</div>;
	}

	function Harness() {
		const [contentRoot, setContentRoot] = React.useState<HTMLElement | null>(null);
		return (
			<FileDropRegistryProvider globalGuard contentRoot={contentRoot}>
				<FilePathDropZone onContentRoot={setContentRoot}>
					<SkyTarget />
				</FilePathDropZone>
			</FileDropRegistryProvider>
		);
	}

	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};

	await act(async () => { root.render(<Harness />); });
	const skyStage = doc.querySelector('[data-testid="sky-stage"]')!;

	const jpeg = new File(["jpgbytes"], "photo.jpeg", { type: "image/jpeg" });
	const dropJpeg = Object.assign(new win.Event("drop", { bubbles: true, cancelable: true }), {
		dataTransfer: { types: ["Files"], files: [jpeg], items: [{ kind: "file", type: "image/jpeg", getAsFile: () => jpeg }] },
	});
	await act(async () => { skyStage.dispatchEvent(dropJpeg); });
	await act(async () => { await Promise.resolve(); });

	assert.equal(accepted.length, 0, "Sky rejects standalone JPEG drops cleanly");
	const skyNotice = doc.body.querySelector('[data-testid="global-file-action-notice"]')!;
	assert.ok(skyNotice);
	assert.equal(skyNotice.parentElement, doc.body, "global notice portals to document.body above dialogs");
	assert.ok(skyNotice.className.includes("lh-notice-arrive"));
	assert.equal(skyNotice.getAttribute("aria-live"), "assertive");
	assert.match(skyNotice.textContent ?? "", /photo\.jpeg/i);
	assert.equal(skyNotice.getAttribute("data-notice-seq"), "1");

	// Second rejection (via Drawing Pad custom event bridge) re-triggers and increments sequence on the same notice stage.
	await act(async () => {
		win.dispatchEvent(
			new win.CustomEvent("lh:file-action-notice", {
				detail: { message: "Only PNG, JPEG, WebP, or GIF images can be placed here." },
			}),
		);
	});
	const pluginNotice = doc.body.querySelector('[data-testid="global-file-action-notice"]')!;
	assert.equal(pluginNotice.textContent, "Only PNG, JPEG, WebP, or GIF images can be placed here.");
	assert.equal(pluginNotice.getAttribute("data-notice-seq"), "2");
	assert.ok(pluginNotice.className.includes("lh-notice-arrive"));
});
