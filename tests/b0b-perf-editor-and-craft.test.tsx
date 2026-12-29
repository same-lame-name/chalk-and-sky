import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { escapeGapBlanks } from "../components/md-gap-blanks.ts";
import { SessionModel } from "../components/room/session-model.ts";
import { BUILTIN_THEMES, MOTION_CONTRACT, type LhViewMessage } from "../src/core/index.ts";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const { window, document } = dom;
Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });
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
		overflowY: "auto",
		overflowX: "auto",
		display: "block",
		visibility: "visible",
		marginLeft: "0px",
		marginRight: "0px",
		marginTop: "0px",
		paddingLeft: "0px",
		paddingRight: "0px",
		paddingTop: "0px",
	})) as unknown as typeof window.getComputedStyle;
}
Object.assign(globalThis, {
	window,
	self: window,
	document,
	getComputedStyle: window.getComputedStyle,
	Element: window.Element,
	HTMLElement: window.HTMLElement,
	HTMLDivElement: window.HTMLDivElement,
	HTMLButtonElement: window.HTMLButtonElement,
	SVGElement: window.SVGElement,
	Node: window.Node,
	Event: window.Event,
	CustomEvent: window.CustomEvent,
	MouseEvent: window.MouseEvent,
	KeyboardEvent: window.KeyboardEvent,
	MutationObserver: class {
		observe() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	},
	ResizeObserver: class {
		observe() {}
		unobserve() {}
		disconnect() {}
	},
	requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { AppearanceProvider } = await import("../components/settings/appearance.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
const { ChalkWaveVeil } = await import("../components/chalk-wave-slot.tsx");
const { SidebarPanel } = await import("../components/sidebar-panel.tsx");
const { AnsweredCard } = await import("../components/answered-card.tsx");
const { SubagentSteerCard } = await import("../components/artifacts/steer-card.tsx");
const { ActivityDisclosureProvider } = await import("../components/board-activity-row.tsx");
const { SketchMap, computeSketchLayout } = await import("../components/platform/sketch-map.tsx");

let host: HTMLDivElement | null = null;
let root: Root | null = null;
const originalFetch = globalThis.fetch;

afterEach(async () => {
	try {
		if (root) await act(async () => root!.unmount());
	} finally {
		host?.remove();
		document.body.innerHTML = "";
		root = null;
		host = null;
		globalThis.fetch = originalFetch;
	}
});

describe("B-0B frontend performance, editor craft, and shared SketchMap", () => {
	it("stamps data-session-surface on Chat, pins #909 wrap CSS, and eliminates Dagre imports from plan triggers", () => {
		const chatSrc = fs.readFileSync(path.join(process.cwd(), "components", "chat.tsx"), "utf8");
		assert.ok(chatSrc.includes('data-session-surface=""'), "ChatRoomBody stamps data-session-surface");
		assert.ok(chatSrc.includes("const getComposer = useCallback"), "ChatRoomBody passes stable getComposer callback");

		const typoCss = fs.readFileSync(path.join(process.cwd(), "app", "styles", "typography.css"), "utf8");
		assert.ok(typoCss.includes("[data-session-surface]"), "typography.css targets [data-session-surface]");
		assert.ok(typoCss.includes("overflow-wrap: anywhere"), "typography.css applies #909 inline code wrapping");

		const planModelSrc = fs.readFileSync(path.join(process.cwd(), "components", "plan-model.ts"), "utf8");
		const planTriggerSrc = fs.readFileSync(path.join(process.cwd(), "components", "plan-block-trigger.tsx"), "utf8");
		const dagreImportRe = /^\s*import\b.*(?:dagre-d3-es|d3-shape|sketch-map)/m;
		assert.equal(dagreImportRe.test(planModelSrc), false, "plan-model.ts has 0 Dagre imports");
		assert.equal(dagreImportRe.test(planTriggerSrc), false, "plan-block-trigger.tsx has 0 Dagre imports");
	});

	it("renders closed SidebarPanel with border-0 so there is 0px border overhang at fractional zoom (#1619)", async () => {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(
				<InteractionLayersProvider>
					<SidebarPanel
						open={false}
						mounted
						onClose={() => {}}
						side="right"
						mode="inline"
						widthPx={320}
						ariaLabel="Test sidebar"
						testId="b0b-closed-sidebar"
					>
						<p>Body</p>
					</SidebarPanel>
				</InteractionLayersProvider>,
			);
		});

		const panel = host.querySelector<HTMLElement>('[data-testid="b0b-closed-sidebar"]');
		assert.ok(panel);
		assert.ok(panel.className.includes("border-0"), "closed sidebar drops border to avoid 1px overhang");
		assert.ok(!panel.className.includes("border-l "), "closed right sidebar removes border-l");
	});

	it("unmounts ChalkWaveVeil blur clouds once loaded settles", async () => {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(<ChalkWaveVeil loaded={false} label="Preparing…" />);
		});
		assert.ok(host.querySelector(".lh-wave-field"), "blur cloud field renders while loading");

		await act(async () => {
			root!.render(<ChalkWaveVeil loaded={true} label="Preparing…" />);
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, MOTION_CONTRACT.durationMs.artifactReveal + 60));
		});
		assert.equal(host.querySelector(".lh-wave-field"), null, "blur clouds unmount after settle transition");
	});

	it("escapes literal ___ fill-in-the-blank runs without touching inline code or math (#1193)", () => {
		assert.equal(escapeGapBlanks("The integral of cos(x) is ___."), "The integral of cos(x) is \\_\\_\\_.");
		assert.equal(escapeGapBlanks("Keep `a___b` and $x_{___}$ intact, escape ____."), "Keep `a___b` and $x_{___}$ intact, escape \\_\\_\\_\\_.");
		assert.equal(escapeGapBlanks("Keep _italics_ and __bold__ untouched."), "Keep _italics_ and __bold__ untouched.");
	});

	it("invokes onPreview synchronously before POST resolves and calls onRefused on POST failure (#1510)", async () => {
		let resolveFetch!: (res: Response) => void;
		globalThis.fetch = (() =>
			new Promise<Response>((resolve) => {
				resolveFetch = resolve;
			})) as typeof fetch;

		const events: string[] = [];
		const model = new SessionModel({ chatId: "c-preview", initialMessages: [] });
		const pendingPromise = model.send(
			{ type: "text", text: "Hello teacher" },
			() => events.push("accepted"),
			undefined,
			() => events.push("refused"),
			() => events.push("preview"),
		);

		assert.deepEqual(events, ["preview"], "onPreview fires synchronously before network POST resolves");
		resolveFetch(new Response(JSON.stringify({ error: "Network failed" }), { status: 500 }));
		const ok = await pendingPromise;
		assert.equal(ok, false);
		assert.deepEqual(events, ["preview", "refused"], "onRefused fires on failure so caller can roll back draft");
	});

	it("renders dismissed AnsweredCard as an expandable fold retaining prompt, options, and explanation (#1537)", async () => {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		await act(async () => {
			root!.render(
				<AnsweredCard
					answer={{
						kind: "quiz",
						dismissed: true,
						dontKnow: false,
						answeredAt: "2026-12-22T00:00:00.000Z",
						questionText: "Which eigenvalue dominates power iteration?",
						answers: [],
						options: [
							{ index: 1, label: "Largest magnitude" },
							{ index: 2, label: "Smallest magnitude" },
						],
						explanation: "Repeated multiplication amplifies the largest |lambda|.",
					}}
				/>,
			);
		});

		const foldEl = host.querySelector<HTMLElement>('[data-testid="answered-skipped-fold"]');
		assert.ok(foldEl, "dismissed card renders a Fold");
		assert.equal(foldEl.getAttribute("data-fold"), "folded", "dismissed card starts folded");
		const trigger = foldEl.querySelector<HTMLButtonElement>("button");
		assert.ok(trigger, "dismissed card renders an interactive fold button");
		assert.ok((host.textContent ?? "").toLowerCase().includes("skipped"));
		assert.equal(Boolean(host.querySelector('[data-testid="answered-skipped-body"]')), false, "options start collapsed");

		await act(async () => {
			trigger.click();
		});
		assert.equal(foldEl.getAttribute("data-fold"), "open", "clicking expands the fold");
		assert.ok((host.textContent ?? "").includes("Largest magnitude"), "expanding reveals options");
		assert.ok((host.textContent ?? "").includes("Repeated multiplication"), "expanding reveals explanation");
	});

	it("makes failed research/PDF SubagentSteerCard rows expandable to reveal failure detail (#1616)", async () => {
		const message: LhViewMessage = {
			id: "m-fail-research",
			role: "assistant",
			metadata: { subagentResult: { kind: "research", toolCallId: "tc-1" } },
			parts: [
				{
					type: "data-subagent-artifact",
					data: {
						kind: "research",
						result: {
							brief: "Research failed: upstream timeout after 30s",
							sources: [],
						},
					},
				},
			],
		};

		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		await act(async () => {
			root!.render(
				<ActivityDisclosureProvider>
					<SubagentSteerCard message={message} />
				</ActivityDisclosureProvider>,
			);
		});

		const row = host.querySelector<HTMLElement>('[data-testid="research-brief-card"]');
		assert.ok(row, "failed research card renders");
		const toggle = row.querySelector<HTMLButtonElement>("button");
		assert.ok(toggle, "failed research row is expandable when failure detail exists");
		await act(async () => {
			toggle.click();
		});
		assert.ok(row.textContent?.includes("upstream timeout after 30s"), "expanding reveals exact failure detail");
	});

	it("renders promoted SketchMap with rankdir='LR', compound milestone groups, semantic statuses, and inline math", () => {
		const nodes = [
			{ id: "u1", label: "Vectors & $\\mathbb{R}^n$", emphasis: "solid" as const, badge: "3/3", parentId: "m1" },
			{ id: "u2", label: "Linear Maps", emphasis: "up_next" as const, parentId: "m1" },
			{ id: "u3", label: "Eigenvalues", emphasis: "revisit" as const, parentId: "m2" },
			{ id: "u4", label: "Spectral Theorem", emphasis: "bypassed" as const, parentId: "m2" },
		];
		const edges = [
			{ from: "u1", to: "u2", dim: false },
			{ from: "u2", to: "u3", dim: true },
			{ from: "u3", to: "u4", dim: true },
		];
		const groups = [
			{ id: "m1", title: "Foundations", subtitle: "2 units", nodeIds: ["u1", "u2"] },
			{ id: "m2", title: "Diagonalization", nodeIds: ["u3", "u4"] },
		];

		const lr = computeSketchLayout(nodes, edges, undefined, false, "LR", groups);
		const tb = computeSketchLayout(nodes, edges, undefined, false, "TB", groups);
		assert.ok(lr.width > tb.width, "rankdir='LR' expands horizontally relative to TB");
		assert.equal(lr.groupRects.length, 2, "computes bounding frames for both milestone groups");

		const html = renderToStaticMarkup(
			<AppearanceProvider initialAppearance={{}} initialTheme={BUILTIN_THEMES[0]!}>
				<SketchMap
					nodes={nodes}
					edges={edges}
					rankdir="LR"
					groups={groups}
					onNodeSelect={() => {}}
				/>
			</AppearanceProvider>,
		);

		assert.ok(html.includes('data-rankdir="LR"'));
		assert.ok(html.includes('data-sketch-group="m1"'));
		assert.ok(html.includes('data-sketch-group="m2"'));
		assert.ok(html.includes('data-sketch-frame="solid"'));
		assert.ok(html.includes('data-sketch-frame="up_next"'));
		assert.ok(html.includes('data-sketch-frame="revisit"'));
		assert.ok(html.includes('data-sketch-frame="bypassed"'));
		assert.ok(html.includes("lh-no-drag"), "interactive nodes carry lh-no-drag");
		assert.ok(html.includes("<foreignObject"), "math label renders inside foreignObject");
		assert.ok(html.includes("3/3"), "badge renders cleanly");
	});
});
