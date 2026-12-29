import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { installModalDom } from "./modal-dom.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
Object.assign(globalThis, {
	window: dom.window,
	self: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	SVGElement: dom.window.SVGElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(dom.window, "innerWidth", { configurable: true, writable: true, value: 1440 });
const restoreModalDom = installModalDom(dom);

const { createRoot } = await import("react-dom/client");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { TooltipProvider } = await import("../components/ui/tooltip.tsx");
const { BoardActivityRow } = await import("../components/board-activity-row.tsx");
const { ActivityRunRow } = await import("../components/room/chat-transcript-parts.tsx");
const { PluginWorkerResultSurface } = await import("../components/plugin-worker-result.tsx");
const { PluginWorkerCard } = await import("../components/artifacts/plugin-worker-card.tsx");
const { ThinkingBlock } = await import("../components/thinking-block.tsx");
const { QuestionDockForm } = await import("../components/room/question-dock-form.tsx");
const { QuestionNoteInput } = await import("../components/room/question-note-input.tsx");
const { OptionList, OptionRow } = await import("../components/board/option-list.tsx");
const { SideEntryPill } = await import("../components/side-thread.tsx");
const { Composer, SideChatComposer } = await import("../components/platform/composer.tsx");
const { buttonVariants } = await import("../components/ui/button.tsx");
const { BUILTIN_THEMES, roleVars } = await import("../src/core/index.ts");
import type { ActivityRunBlock, PluginBackgroundResult } from "../src/core/index.ts";

after(() => {
	restoreModalDom();
});

function mount(node: React.ReactNode) {
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(
			<TooltipProvider>
				<InteractionLayersProvider>{node}</InteractionLayersProvider>
			</TooltipProvider>,
		);
	});
	return {
		host,
		unmount: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

function relativeLuminance(hex: string): number {
	const clean = hex.replace("#", "");
	const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
	const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
	const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
	const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hex1: string, hex2: string): number {
	const l1 = relativeLuminance(hex1);
	const l2 = relativeLuminance(hex2);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("UI-WS3 Pillars 2, 4 & 5 — Activity Rows, Drawers, Zero-Jank Docks, Contrast & Bolted Mic", () => {
	it("BoardActivityRow enforces true 3-zone full-width geometry with right-pinned tabular-nums Zone 3 and zero stray leading dot (#18)", () => {
		const { host, unmount } = mount(
			<BoardActivityRow
				state="active"
				label="Searching your Sky…"
				meta="2 steps · 0:14"
				statusNote="live"
				onStop={() => {}}
			/>,
		);
		try {
			const row = host.querySelector<HTMLElement>('[data-board-activity-row]');
			assert.ok(row);
			const innerRow = row.querySelector<HTMLElement>(".flex.w-full.min-w-0.flex-1");
			assert.ok(innerRow, "ROW_BASE_CLASS must use full-width flex w-full flex-1 (never inline-flex)");
			assert.equal(innerRow.className.includes("inline-flex"), false);

			const summary = innerRow.querySelector<HTMLElement>('[role="status"]');
			assert.ok(summary);
			assert.ok(summary.className.includes("flex-1") && summary.className.includes("truncate"));

			const meta = row.querySelector<HTMLElement>('[data-testid="board-activity-meta"]');
			assert.ok(meta);
			assert.ok(meta.className.includes("tabular-nums"));
			assert.equal(meta.textContent?.startsWith("·"), false, "no stray leading dot before right-pinned meta");
			assert.ok(meta.parentElement?.className.includes("ml-auto"), "Zone 3 cluster must be right-pinned with ml-auto");
		} finally {
			unmount();
		}
	});

	it("ActivityRunRow nests BoardActivityStepList inside ONE unified BoardActivityDrawer, PluginWorker surfaces use BoardActivityDrawer with 0 <details>, and ThinkingBlock puts chevron left (#17)", () => {
		const run: ActivityRunBlock = {
			type: "activity-run",
			key: "run-0-0",
			active: false,
			hasThinking: true,
			thinkingText: "Checking prerequisite momentum steps.",
			sealed: false,
			sealReason: null,
			settledItems: ["Searched your Sky", "Read notes.md"],
			settledSummary: "Checked a few things",
			activeLabel: null,
			hasDurableWork: true,
			partIndices: [0, 1],
		};

		const m1 = mount(<ActivityRunRow run={run} />);
		try {
			const btn = m1.host.querySelector<HTMLButtonElement>('[data-testid="teacher-thinking-fold"]');
			assert.ok(btn);
			act(() => btn.click());
			const drawer = m1.host.querySelector<HTMLElement>('[data-board-activity-drawer]');
			assert.ok(drawer, "expanded ActivityRunRow must render a unified BoardActivityDrawer");
			const stepList = drawer.querySelector<HTMLElement>('[data-testid="board-activity-step-list"]');
			assert.ok(stepList, "BoardActivityStepList must live inside BoardActivityDrawer");
		} finally {
			m1.unmount();
		}

		const workerResult: PluginBackgroundResult = {
			pluginId: "demo-plugin",
			toolName: "demo_worker",
			input: { topic: "optics" },
			text: "Finished inspecting optics notes.",
			outcome: { id: "t1", status: "succeeded", result: "ok" },
		};
		const m2 = mount(
			<>
				<PluginWorkerResultSurface label="demo_worker" status="succeeded" text="Done." presentation="collapsed" />
				<PluginWorkerCard result={workerResult} toolCallId="tc_1" />
				<ThinkingBlock label="your thinking" text="I think F = ma." />
			</>,
		);
		try {
			const collapsedTrigger = m2.host.querySelector<HTMLButtonElement>('[data-testid="plugin-worker-header"]');
			assert.ok(collapsedTrigger);
			act(() => collapsedTrigger.click());
			assert.ok(
				m2.host.querySelector('[data-testid="plugin-worker-result"] [data-board-activity-drawer]'),
				"collapsed PluginWorkerResultSurface must wrap body inside BoardActivityDrawer",
			);

			assert.equal(m2.host.querySelectorAll("details").length, 0, "PluginWorkerCard must render 0 raw <details> tags");

			const thinkingBtn = m2.host.querySelector<HTMLButtonElement>("button[aria-expanded]");
			const allTriggers = Array.from(m2.host.querySelectorAll<HTMLButtonElement>("button"));
			const tbTrigger = allTriggers.find((b) => b.textContent?.includes("your thinking")) ?? thinkingBtn;
			assert.ok(tbTrigger);
			const html = tbTrigger.innerHTML;
			const svgIdx = html.indexOf("<svg");
			const textIdx = html.indexOf("your thinking");
			assert.ok(svgIdx >= 0 && textIdx > svgIdx, "ThinkingBlock must render chevron SVG BEFORE its label text");
		} finally {
			m2.unmount();
		}
	});

	it("Quiz QuestionDockForm permanently mounts ChalkConfidenceScale (0.00px jump), flips disabled->enabled on click, renders a-d keycaps, and omits [Enter] while disabled (LP2)", () => {
		const { host, unmount } = mount(
			<QuestionDockForm
				toolName="quiz"
				toolCallId="q_lp2"
				input={{
					question: "What is the SI unit of force?",
					options: [{ label: "Newton" }, { label: "Joule" }],
					correctAnswer: "Newton",
					explanation: "Force is measured in newtons.",
				}}
				onSubmit={() => {}}
			/>,
		);
		try {
			const trackBefore = host.querySelector<HTMLElement>('[data-testid="confidence-track"]');
			const sliderBefore = host.querySelector<HTMLInputElement>('[data-testid="confidence-slider"]');
			assert.ok(trackBefore, "confidence-track must be permanently mounted before option click");
			assert.ok(sliderBefore, "confidence-slider must be mounted before option click");
			assert.equal(sliderBefore.disabled, true, "confidence-slider starts calm & disabled before an option is chosen");

			const keycaps = Array.from(host.querySelectorAll<HTMLElement>("[data-option-keycap]"));
			assert.deepEqual(keycaps.map((k) => k.textContent), ["a", "b"]);
			const firstOption = host.querySelector<HTMLButtonElement>("[data-option-row]");
			assert.ok(firstOption);
			assert.ok(firstOption.className.includes("cursor-pointer"));

			const submitBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]');
			assert.ok(submitBtn);
			assert.equal(submitBtn.disabled, true);
			assert.equal(submitBtn.querySelector("kbd"), null, "disabled CTA must NOT display [Enter] badge");

			// Click Option A: same confidence-track node stays mounted & slider enables.
			act(() => firstOption.click());
			const trackAfter = host.querySelector<HTMLElement>('[data-testid="confidence-track"]');
			const sliderAfter = host.querySelector<HTMLInputElement>('[data-testid="confidence-slider"]');
			assert.equal(trackAfter, trackBefore, "confidence-track must stay mounted (0.00px jump)");
			assert.equal(sliderAfter?.disabled, false, "confidence-slider enables on option selection");
			assert.equal(submitBtn.disabled, false);
			assert.ok(submitBtn.querySelector("kbd")?.textContent?.includes("Enter"), "enabled CTA shows [Enter]");
		} finally {
			unmount();
		}
	});

	it("Disabled ink button carries accessible >= 4.5:1 WCAG AA tokens on both Paper and Chalk (LP2)", () => {
		const inkClasses = buttonVariants({ variant: "ink" });
		assert.match(inkClasses, /disabled:opacity-100/);
		assert.match(inkClasses, /disabled:bg-\[var\(--board-deep\)\]/);
		assert.match(inkClasses, /disabled:text-\[var\(--dust\)\]/);

		for (const themeName of ["Paper", "Chalk"] as const) {
			const theme = BUILTIN_THEMES.find((t) => t.name === themeName);
			assert.ok(theme, `expected built-in theme ${themeName}`);
			const vars = roleVars(theme.colors, theme.mode);
			const ratio = contrastRatio(vars["--dust"]!, vars["--board-deep"]!);
			assert.ok(
				ratio >= 4.5,
				`${themeName} disabled ink CTA contrast (--dust ${vars["--dust"]} on --board-deep ${vars["--board-deep"]}) must be >= 4.5:1, got ${ratio.toFixed(2)}:1`,
			);
		}
	});

	it("QuestionNoteInput uses top hairline with 0 pencil icons, SideEntryPill renders labeled Side notes pill, and Composers bolt Mic leftmost in right cluster (#6, LP3)", () => {
		const inputRef = React.createRef<HTMLDivElement>();
		const sideInputRef = React.createRef<HTMLTextAreaElement>();
		const { host, unmount } = mount(
			<div>
				<OptionList label="choices">
					<OptionRow letter="a" selected={false} onSelect={() => {}}>Alpha</OptionRow>
				</OptionList>
				<QuestionNoteInput
					inputRef={inputRef}
					value=""
					placeholder="Add a note on your thinking…"
					onValueChange={() => {}}
				/>
				<div data-testid="side-pill-empty">
					<SideEntryPill segmentId="seg_1" noteCount={0} onOpen={() => {}} />
				</div>
				<div data-testid="side-pill-two">
					<SideEntryPill segmentId="seg_2" noteCount={2} onOpen={() => {}} />
				</div>
				<div data-testid="main-composer-wrap">
					<Composer
						busy={false}
						value=""
						onChange={() => {}}
						onSend={() => {}}
						onStop={() => {}}
						canSend={false}
						dictationSlot={<button type="button" data-testid="bolted-mic">Mic</button>}
						drawSlot={<button type="button" data-testid="bolted-draw">Draw</button>}
						attachButtonTestId="bolted-attach"
					/>
				</div>
				<div data-testid="side-composer-wrap">
					<SideChatComposer
						value=""
						onChange={() => {}}
						onSend={() => {}}
						onStop={() => {}}
						onEscape={() => {}}
						onAttachImages={() => {}}
						busy={false}
						canSend={false}
						attachmentsBusy={false}
						inputRef={sideInputRef}
						placeholder="Ask a side question…"
						dictationSlot={<button type="button" data-testid="side-bolted-mic">Mic</button>}
					/>
				</div>
			</div>,
		);
		try {
			const noteField = host.querySelector<HTMLElement>('[data-testid="thinking-field"]');
			assert.ok(noteField);
			assert.equal(noteField.querySelectorAll("svg").length, 0, "QuestionNoteInput must render 0 PenLineIcon SVGs");
			assert.ok(noteField.className.includes("border-t"), "QuestionNoteInput uses top hairline separation");
			assert.equal(noteField.className.includes("rounded-2xl"), false, "QuestionNoteInput must not nest a sunken rounded-2xl box");

			assert.equal(
				host.querySelector('[data-testid="side-pill-empty"] [data-testid="side-conversation-button"]')?.textContent?.trim(),
				"Side notes",
			);
			assert.equal(
				host.querySelector('[data-testid="side-pill-two"] [data-testid="side-conversation-button"]')?.textContent?.trim(),
				"2 side notes",
			);

			// Verify bolted DOM order in Composer: [Mic] before [Attach] before [Draw] before [Send].
			const composerHtml = host.querySelector('[data-testid="main-composer-wrap"]')?.innerHTML ?? "";
			const micIdx = composerHtml.indexOf('data-testid="bolted-mic"');
			const attachIdx = composerHtml.indexOf('data-testid="bolted-attach"');
			const drawIdx = composerHtml.indexOf('data-testid="bolted-draw"');
			const sendIdx = composerHtml.indexOf('type="submit"');
			assert.ok(
				micIdx > 0 && attachIdx > micIdx && drawIdx > attachIdx && sendIdx > drawIdx,
				"Composer must bolt [Mic] [Attach] [Draw] [Send] left-to-right",
			);

			// Verify bolted DOM order in SideChatComposer: [Mic] before [Attach] before [Send].
			const sideHtml = host.querySelector('[data-testid="side-composer-wrap"]')?.innerHTML ?? "";
			const sideMicIdx = sideHtml.indexOf('data-testid="side-bolted-mic"');
			const sideAttachIdx = sideHtml.indexOf('aria-label="Attach');
			const sideSendIdx = sideHtml.indexOf('aria-label="Send side question"');
			assert.ok(
				sideMicIdx > 0 && sideAttachIdx > sideMicIdx && sideSendIdx > sideAttachIdx,
				"SideChatComposer must bolt [Mic] [Attach] [Send] left-to-right",
			);
		} finally {
			unmount();
		}
	});
});
