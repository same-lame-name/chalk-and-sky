import React, { act, useRef, useState } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import type { ConversationScrollContextValue } from "../components/ai-elements/conversation.tsx";

const dom = parseHTML("<!doctype html><html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	HTMLElement: dom.window.HTMLElement,
	Element: dom.window.Element,
	Node: dom.window.Node,
	Event: dom.window.Event,
	CSS: { escape: (s: string) => s },
	requestAnimationFrame: (cb: FrameRequestCallback) => {
		const id = setTimeout(() => cb(performance.now()), 0) as unknown as number;
		return id;
	},
	cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
	IS_REACT_ACT_ENVIRONMENT: true,
});

// Enable reduced motion in test harness so glides land deterministically in 0ms
// unless explicitly testing in-flight behavior.
dom.document.documentElement.dataset.lhReducedMotion = "true";

interface MockLayoutState {
	clientHeight: number;
	scrollHeight: number;
	rects: Map<string, { top: number; height: number }>;
}

const layout: MockLayoutState = {
	clientHeight: 800,
	scrollHeight: 2000,
	rects: new Map(),
};

const observers: MockResizeObserver[] = [];
class MockResizeObserver {
	constructor(readonly cb: () => void) {
		observers.push(this);
	}
	observe() {}
	disconnect() {}
}
Object.assign(globalThis, {
	ResizeObserver: MockResizeObserver,
	getComputedStyle: (el: HTMLElement) => ({
		overflowY: el.style?.overflowY || "visible",
	}),
});

let currentScroller: HTMLElement | null = null;
const origRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
	const scrollerScrollTop = currentScroller?.scrollTop ?? 0;
	if (this === currentScroller) {
		return {
			top: 0,
			bottom: layout.clientHeight,
			left: 0,
			right: 800,
			width: 800,
			height: layout.clientHeight,
			x: 0,
			y: 0,
			toJSON() {},
		};
	}
	const key =
		this.getAttribute("data-mock-id") ??
		(this.hasAttribute("data-transcript-tail")
			? "tail"
			: this.hasAttribute("data-turn-stage-runway")
				? "runway"
				: null);
	if (key && layout.rects.has(key)) {
		const { top, height } = layout.rects.get(key)!;
		const relTop = top - scrollerScrollTop;
		return {
			top: relTop,
			bottom: relTop + height,
			left: 0,
			right: 800,
			width: 800,
			height,
			x: 0,
			y: relTop,
			toJSON() {},
		};
	}
	return origRect.call(this);
};

Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
	configurable: true,
	get() {
		if (this === currentScroller) return layout.clientHeight;
		return Number(this.dataset?.clientHeight ?? 0);
	},
});
Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", {
	configurable: true,
	get() {
		if (this === currentScroller) {
			const runway = this.querySelector?.("[data-turn-stage-runway]") as HTMLElement | null;
			const runwayH = runway ? (Number.parseFloat(runway.style?.height || "0") || 0) : 0;
			return layout.scrollHeight + runwayH;
		}
		return Number(this.dataset?.scrollHeight ?? 0);
	},
});

const {
	Conversation,
	ConversationContent,
	ConversationScrollButton,
} = await import("../components/ai-elements/conversation.tsx");
const {
	InteractionLayersProvider,
	useInteractionLayer,
} = await import("../components/interaction-layers.tsx");

function BlockingOverlay({ kind, freezeTranscript }: { kind: "modal" | "view" | "popup"; freezeTranscript?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useInteractionLayer({ kind, freezeTranscript, enabled: true, rootRef: ref });
	return <div ref={ref} data-testid={`layer-${kind}`} />;
}

async function mountHarness(
	run: (api: {
		getCtx: () => ConversationScrollContextValue;
		getScroller: () => HTMLElement;
		host: HTMLElement;
		setOverlay: (layer: { kind: "modal" | "view" | "popup"; freezeTranscript?: boolean } | null) => Promise<void>;
		setItems: (items: Array<{ id: string; text: string; isAnchor?: boolean; isStage?: boolean; disclosure?: boolean }>) => Promise<void>;
	}) => Promise<void>,
) {
	layout.clientHeight = 800;
	layout.scrollHeight = 2000;
	layout.rects.clear();
	layout.rects.set("msg-1", { top: 20, height: 100 });
	layout.rects.set("msg-2", { top: 1400, height: 80 });
	layout.rects.set("tail", { top: 1800, height: 0 });
	layout.rects.set("runway", { top: 1800, height: 0 });

	const ctxRef: { current: ConversationScrollContextValue | null } = { current: null };
	let overlaySetter: (v: { kind: "modal" | "view" | "popup"; freezeTranscript?: boolean } | null) => void = () => {};
	let itemsSetter: (v: Array<{ id: string; text: string; isAnchor?: boolean; isStage?: boolean; disclosure?: boolean }>) => void = () => {};

	function Harness() {
		const [overlay, setOverlay] = useState<{ kind: "modal" | "view" | "popup"; freezeTranscript?: boolean } | null>(null);
		const [items, setItems] = useState<Array<{ id: string; text: string; isAnchor?: boolean; isStage?: boolean; disclosure?: boolean }>>([
			{ id: "msg-1", text: "First message", isAnchor: true },
			{ id: "msg-2", text: "Latest prompt", isAnchor: true, isStage: true },
		]);
		overlaySetter = setOverlay;
		itemsSetter = setItems;
		return (
			<InteractionLayersProvider>
				<Conversation initial="instant" contextRef={ctxRef}>
					<ConversationContent>
						{items.map((item, idx) => (
							<div
								key={item.id}
								data-mock-id={item.id}
								data-source-message-id={item.id}
								data-transcript-anchor={item.isAnchor ? "" : undefined}
								data-turn-stage-anchor={item.isStage ? "true" : undefined}
								data-turn-ordinal={String(idx)}
							>
								{item.disclosure ? (
									<button type="button" aria-expanded="false" data-testid={`disclosure-${item.id}`}>
										{item.text}
									</button>
								) : (
									item.text
								)}
							</div>
						))}
						<div data-transcript-tail="" />
						<div data-turn-stage-runway="" style={{ height: 0 }} />
						<div data-testid="dock-spacer" style={{ height: 180 }} />
					</ConversationContent>
					<ConversationScrollButton />
				</Conversation>
				{overlay && <BlockingOverlay kind={overlay.kind} freezeTranscript={overlay.freezeTranscript} />}
			</InteractionLayersProvider>
		);
	}

	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	try {
		await act(async () => {
			root.render(<Harness />);
		});
		currentScroller = ctxRef.current!.scrollRef.current;
		await run({
			getCtx: () => ctxRef.current!,
			getScroller: () => ctxRef.current!.scrollRef.current!,
			host,
			setOverlay: async (v) => {
				await act(async () => overlaySetter(v));
			},
			setItems: async (v) => {
				await act(async () => itemsSetter(v));
			},
		});
	} finally {
		currentScroller = null;
		await act(async () => root.unmount());
		host.remove();
	}
}

describe("TranscriptViewportController DOM integration (Phase 2)", () => {
	it("truthfully surfaces 'More below ↓' on overlay growth vs compact '↓' on settled scroll-up", async () => {
		await mountHarness(async ({ getCtx, getScroller, host }) => {
			const scroller = getScroller();
			// Report resting dock at y=680 (visibleBottom = 656) while tail is at 1800 and scrollTop=1160 -> tail rel bottom = 640 (clear)
			scroller.scrollTop = 1160;
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 680, solidBlockHeight: 120 });
			});
			assert.equal(getCtx().pillVariant, "hidden");
			assert.equal(host.querySelector('[data-testid="more-below-pill"]'), null);
			assert.equal(host.querySelector('[data-testid="scroll-to-latest-pill"]'), null);

			// Composer grows / dictation pill expands overlayTop upward to 600 (visibleBottom = 576, tail=640 -> occluded +64px)
			// Real DockOverlay grows dock-spacer accordingly (solidBlockHeight 200 + 56 + 16 = 272 -> scrollHeight = 1800 + 272 = 2072).
			layout.scrollHeight = 2072;
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 600, solidBlockHeight: 200 });
			});
			assert.equal(getCtx().pillVariant, "more-below");
			assert.ok(host.querySelector('[data-testid="more-below-pill"]'));

			// Clicking "More below ↓" glides to clear tail (-12px) and hides pill
			await act(async () => {
				await getCtx().jumpToBottom("smooth");
			});
			assert.equal(getCtx().pillVariant, "hidden");

			// Manual wheel upward in settled history -> compact "↓" pill
			await act(async () => {
				scroller.dispatchEvent(new dom.window.Event("wheel", { bubbles: true }));
				scroller.scrollTop = 200;
				scroller.dispatchEvent(new dom.window.Event("scroll", { bubbles: true }));
			});
			assert.equal(getCtx().pillVariant, "jump-latest");
			assert.ok(host.querySelector('[data-testid="scroll-to-latest-pill"]'));
		});
	});

	it("stages learner commits via stageUserTurn and keeps empty runway un-occluded", async () => {
		await mountHarness(async ({ getCtx, getScroller }) => {
			const scroller = getScroller();
			scroller.scrollTop = 100;
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 640, solidBlockHeight: 160 });
			});
			// Tail sits right below msg-2 (top=1400, height=80 -> tail=1480)
			layout.rects.set("tail", { top: 1480, height: 0 });
			await act(async () => {
				getCtx().stageUserTurn({ expectingStream: true });
			});
			// msg-2 (80px <= 38% of 616px) stages to 1400 - 24 = 1376
			assert.equal(scroller.scrollTop, 1376);
			assert.equal(getCtx().state.phase, "reading-turn");
			// Tail sits at relTop = 1480 - 1376 = 104 << visibleBottom (616) -> pill MUST stay hidden!
			assert.equal(getCtx().pillVariant, "hidden");
			// Dynamic runway filler was set below [data-transcript-tail]
			const runway = scroller.querySelector<HTMLElement>("[data-turn-stage-runway]");
			assert.ok(Number.parseInt(runway?.style.height || "0", 10) > 400);
		});
	});

	it("waits for a newly mounted user turn when expectNewAnchor is true instead of staging previousAnchorEl on frame 0", async () => {
		await mountHarness(async ({ getCtx, getScroller }) => {
			const scroller = getScroller();
			scroller.scrollTop = 100;
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 640, solidBlockHeight: 160 });
			});
			// Call stageUserTurn({ expectingStream: true, expectNewAnchor: true }) BEFORE the new user message mounts.
			// On frame 0, only msg-2 (previousAnchorEl) exists, so scrollTop MUST NOT jump to msg-2!
			await act(async () => {
				getCtx().stageUserTurn({ expectingStream: true, expectNewAnchor: true });
			});
			assert.equal(scroller.scrollTop, 100, "must not prematurely stage previousAnchorEl on frame 0");
		});
	});

	it("locks background scrollTop on modal & freezeTranscript views, ignores popups, and restores on close", async () => {
		await mountHarness(async ({ getCtx, getScroller, setOverlay }) => {
			const scroller = getScroller();
			await act(async () => {
				await getCtx().jumpToTarget(scroller.querySelector<HTMLElement>('[data-mock-id="msg-2"]')!, { align: "top", instant: true });
			});
			const savedTop = scroller.scrollTop;

			// Non-blocking popup menu must NOT freeze transcript
			await setOverlay({ kind: "popup" });
			assert.notEqual(getCtx().state.phase, "modal-frozen");

			// Full-canvas view with freezeTranscript: true (PlanPopup / MermaidOverlay / DemoSheet / PluginSurface) -> freezes!
			await setOverlay({ kind: "view", freezeTranscript: true });
			assert.equal(getCtx().state.phase, "modal-frozen");
			assert.equal(getCtx().state.frozenScrollTop, savedTop);

			// Stray background scroll is immediately pinned back to frozenScrollTop
			await act(async () => {
				scroller.scrollTop = 0;
				scroller.dispatchEvent(new dom.window.Event("scroll", { bubbles: true }));
			});
			assert.equal(scroller.scrollTop, savedTop);

			// Closing overlay unlocks and restores exact scrollTop
			await setOverlay(null);
			assert.equal(getCtx().state.phase, "settled-reading");
			assert.equal(scroller.scrollTop, savedTop);
		});
	});

	it("treats collapsing a fold near bottom as a container-clamp, never manual upward user-scroll", async () => {
		await mountHarness(async ({ getCtx, getScroller }) => {
			const scroller = getScroller();
			const events: unknown[] = [];
			const off = getCtx().subscribeUserScroll((e) => events.push(e));
			try {
				await act(async () => {
					await getCtx().jumpToBottom("instant");
				});
				const prevTop = scroller.scrollTop;
				// Simulate tall <Fold> collapsing by 300px near bottom: scrollHeight shrinks and browser clamps scrollTop
				layout.scrollHeight -= 300;
				const newMax = layout.scrollHeight - layout.clientHeight;
				assert.ok(newMax < prevTop);
				await act(async () => {
					scroller.scrollTop = newMax;
					scroller.dispatchEvent(new dom.window.Event("scroll", { bubbles: true }));
				});
				assert.equal(events.length, 0, "container-shrink clamp must not fire manual user-scroll");
			} finally {
				off();
			}
		});
	});

	it("compensates scrollTop synchronously in useLayoutEffect via preserveAnchor on history prepend", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			await act(async () => {
				await getCtx().jumpToTarget(scroller.querySelector<HTMLElement>('[data-mock-id="msg-1"]')!, { align: "top", instant: true });
			});
			// Start with msg-1 visible at relTop = 16 (top=20, scrollTop=4)
			await act(async () => {
				scroller.scrollTop = 4;
				// Prepend shifts msg-1 down by +500px in document coordinates
				getCtx().preserveAnchor(() => {
					layout.scrollHeight += 500;
					layout.rects.set("msg-0", { top: 20, height: 480 });
					layout.rects.set("msg-1", { top: 520, height: 100 });
					layout.rects.set("msg-2", { top: 1900, height: 80 });
					layout.rects.set("tail", { top: 2300, height: 0 });
				});
				await setItems([
					{ id: "msg-0", text: "Earlier prepended message", isAnchor: true },
					{ id: "msg-1", text: "First message", isAnchor: true },
					{ id: "msg-2", text: "Latest prompt", isAnchor: true, isStage: true },
				]);
			});
			assert.equal(scroller.scrollTop, 504, "scrollTop compensated by +500px synchronously before paint");
		});
	});

	it("applies [overflow-anchor:none] on ConversationContent and hands keyboard focus to scroller when scroll pill dismisses", async () => {
		await mountHarness(async ({ getCtx, getScroller, host }) => {
			const scroller = getScroller();
			assert.ok(scroller.className.includes("[overflow-anchor:none]"));

			let scrollerFocused = false;
			const origFocus = scroller.focus?.bind(scroller);
			scroller.focus = () => {
				scrollerFocused = true;
				origFocus?.();
			};

			// Trigger "More below ↓" via overlay growth
			scroller.scrollTop = 1160;
			layout.scrollHeight = 2072;
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 600, solidBlockHeight: 200 });
			});
			const pill = host.querySelector<HTMLButtonElement>('[data-testid="more-below-pill"]');
			assert.ok(pill);
			assert.ok(pill.className.includes("[@media(pointer:coarse)]:min-h-11"));

			// Simulate keyboard activation (detail === 0)
			await act(async () => {
				pill.dispatchEvent(new dom.window.Event("focus", { bubbles: true }));
				const clickEvt = new dom.window.Event("click", { bubbles: true });
				Object.defineProperty(clickEvt, "detail", { value: 0 });
				pill.dispatchEvent(clickEvt);
			});

			assert.equal(getCtx().pillVariant, "hidden");
			assert.equal(scrollerFocused, true, "keyboard dismissal hands focus cleanly back to scroller");
		});
	});

	it("locks visible pixels via pre-paint ResizeObserver when content above anchor grows, and leaves scrollTop untouched when content below grows", async () => {
		await mountHarness(async ({ getCtx, getScroller }) => {
			const scroller = getScroller();
			// Give enough document height below msg-2 (top=1400) so scrollTop=1384 is reachable (maxScroll=1800)
			layout.scrollHeight = 2600;
			layout.rects.set("tail", { top: 2400, height: 0 });
			// Position reader viewing msg-2 near top of viewport (top=1400, scrollTop=1384 -> relTop=16)
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 680, solidBlockHeight: 120 });
				await getCtx().jumpToTarget(scroller.querySelector<HTMLElement>('[data-mock-id="msg-2"]')!, {
					align: "top",
					instant: true,
				});
			});
			const beforeScrollTop = scroller.scrollTop; // 1384 (1400 - 16)
			assert.equal(beforeScrollTop, 1384);

			// 1) Async artifact (e.g. ChalkWaveSlot / TikZ) ABOVE msg-2 expands by +180px:
			//    msg-2 shifts from 1400 -> 1580; ResizeObserver compensates scrollTop by +180px before paint!
			layout.scrollHeight += 180;
			layout.rects.set("msg-2", { top: 1580, height: 80 });
			layout.rects.set("tail", { top: 2580, height: 0 });
			await act(async () => {
				observers.at(-1)?.cb();
			});
			assert.equal(scroller.scrollTop, beforeScrollTop + 180, "above-fold expansion compensated by +180px");
			// Visual position of msg-2 in viewport is unchanged: 1580 - (1384 + 180) = 16px
			assert.equal(1580 - scroller.scrollTop, 16);

			// 2) Content BELOW msg-2 expands (tail moves from 2580 -> 2950, msg-2 stays at 1580):
			//    scrollTop MUST stay 0px motionless, and occlusion updates truthfully!
			const lockedTop = scroller.scrollTop;
			layout.scrollHeight += 370;
			layout.rects.set("tail", { top: 2950, height: 0 });
			await act(async () => {
				observers.at(-1)?.cb();
			});
			assert.equal(scroller.scrollTop, lockedTop, "below-fold growth must never move scrollTop");
			assert.equal(getCtx().pillVariant, "more-below");
		});
	});

	it("survives optimistic c_... -> server ID remounts via turnOrdinal fallback in preserveAnchor", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			// Mount optimistic client-id message at ordinal 1
			layout.rects.set("c_temp_1", { top: 1400, height: 80 });
			await setItems([
				{ id: "msg-1", text: "First message", isAnchor: true },
				{ id: "c_temp_1", text: "Just-streamed reply", isAnchor: true },
			]);
			await act(async () => {
				await getCtx().jumpToTarget(scroller.querySelector<HTMLElement>('[data-mock-id="c_temp_1"]')!, {
					align: "top",
					instant: true,
				});
			});
			const beforeTop = scroller.scrollTop; // 1384

			// syncFromServer replaces c_temp_1 with durable msg_server_99 AND prepends a 120px block above it
			await act(async () => {
				getCtx().preserveAnchor(() => {
					layout.scrollHeight += 120;
					layout.rects.set("msg_server_99", { top: 1520, height: 80 });
					layout.rects.set("tail", { top: 1920, height: 0 });
				});
				await setItems([
					{ id: "msg-1", text: "First message", isAnchor: true },
					{ id: "msg_server_99", text: "Just-streamed reply", isAnchor: true },
				]);
			});
			assert.equal(scroller.scrollTop, beforeTop + 120, "turnOrdinal fallback preserved exact visual line across ID remount");
		});
	});

	it("enforces occlusion hysteresis deadband (+8px hidden, +15px shown, +8px stays shown, +3px hidden)", async () => {
		await mountHarness(async ({ getCtx, getScroller }) => {
			const scroller = getScroller();
			// Tail sits at 1800, scrollTop=1160 -> tail relBottom = 640.
			// visibleBottom = overlayTop - 24 -> occludedPx = 640 - (overlayTop - 24) = 664 - overlayTop.
			scroller.scrollTop = 1160;

			// +0px (overlayTop = 664) -> hidden
			await act(async () => getCtx().reportOverlayGeometry({ overlayTop: 664, solidBlockHeight: 136 }));
			assert.equal(getCtx().pillVariant, "hidden");

			// +8px (overlayTop = 656) -> still hidden (below 12px show threshold)
			await act(async () => getCtx().reportOverlayGeometry({ overlayTop: 656, solidBlockHeight: 144 }));
			assert.equal(getCtx().pillVariant, "hidden");

			// +15px (overlayTop = 649) -> shown ("more-below")
			await act(async () => getCtx().reportOverlayGeometry({ overlayTop: 649, solidBlockHeight: 151 }));
			assert.equal(getCtx().pillVariant, "more-below");

			// +8px (overlayTop = 656) -> stays shown (above 4px hide threshold, zero flicker)
			await act(async () => getCtx().reportOverlayGeometry({ overlayTop: 656, solidBlockHeight: 144 }));
			assert.equal(getCtx().pillVariant, "more-below");

			// +3px (overlayTop = 661) -> hides cleanly (<= 4px)
			await act(async () => getCtx().reportOverlayGeometry({ overlayTop: 661, solidBlockHeight: 139 }));
			assert.equal(getCtx().pillVariant, "hidden");
		});
	});

	it("reconcileDockOpening enforces Physical Collision Law (0px dip when clear; lockstep monotonic upward push only on contact)", async () => {
		const prevReduced = dom.document.documentElement.dataset.lhReducedMotion;
		delete dom.document.documentElement.dataset.lhReducedMotion;
		try {
			await mountHarness(async ({ getCtx, getScroller }) => {
				const scroller = getScroller();
				// Case 1: Half-full / staged viewport — tail sits at relBottom = 320px,
				// well above a 360px rising dock (settledOverlayTop = 440, fade = 24 -> visibleBottom = 416).
				// Reconciling MUST move scrollTop by 0px (never dipping downward!).
				layout.rects.set("tail", { top: 1520, height: 0 });
				layout.scrollHeight = 2600;
				scroller.scrollTop = 1200; // tail relBottom = 320
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 720,
						solidBlockHeight: 80,
						morphing: true,
						settledOverlayTop: 440,
					});
				});
				let movedClear = true;
				await act(async () => {
					movedClear = await getCtx().reconcileDockOpening();
				});
				assert.equal(movedClear, false, "no collision when tail clears settled dock");
				assert.equal(scroller.scrollTop, 1200, "0px scrollTop drift — zero downward anticipation dip");

				// Case 2: Rising dock WILL collide with tail (tail relBottom = 640px,
				// morph starts at overlayTop = 720 -> settledOverlayTop = 440).
				layout.rects.set("tail", { top: 1840, height: 0 });
				scroller.scrollTop = 1200; // tail relBottom = 640
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 720,
						solidBlockHeight: 80,
						morphing: true,
						settledOverlayTop: 440,
					});
				});
				let openingPromise!: Promise<boolean>;
				await act(async () => {
					openingPromise = getCtx().reconcileDockOpening();
				});
				// Frame 1 (overlayTop = 720, visibleBottom = 696 > 640 + 12 = 652): NO contact yet -> 0px move!
				assert.equal(scroller.scrollTop, 1200, "zero anticipation before rising dock edge touches tail");

				// Frame 2 (overlayTop = 670, visibleBottom = 646; occludedPx = -6 -> +6px into 12px breathing zone): pushes +6px upward
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 670,
						solidBlockHeight: 130,
						morphing: true,
						settledOverlayTop: 440,
					});
				});
				assert.equal(scroller.scrollTop, 1206, "begins pushing 1:1 upward upon entering 12px breathing band");

				// Frame 3 (settled at overlayTop = 440, visibleBottom = 416): tail pushed cleanly to 404 (occludedPx = -12)
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 440,
						solidBlockHeight: 360,
						morphing: false,
						settledOverlayTop: 440,
					});
				});
				const didMove = await openingPromise;
				assert.equal(didMove, true);
				assert.equal(scroller.scrollTop, 1436, "tail lands cleanly at -12px clearance with strictly monotonic upward motion");

				// Case 3: Learner scrolled up into history (tail already hidden far below pre-open bar).
				// Reopening the dock must leave their background reading position 0px untouched.
				layout.rects.set("tail", { top: 2100, height: 0 });
				scroller.scrollTop = 400; // tail relBottom = 1700 >> pre-open visibleBottom = 696
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 720,
						solidBlockHeight: 80,
						morphing: true,
						settledOverlayTop: 440,
					});
				});
				let movedScrolledUp = true;
				await act(async () => {
					movedScrolledUp = await getCtx().reconcileDockOpening();
				});
				assert.equal(movedScrolledUp, false, "scrolled-up reader is never yanked away from history on dock open");
				assert.equal(scroller.scrollTop, 400);

				// Case 4: Reduce Motion at-bottom open when parent dock-spacer has not
				// yet committed its expanded maxScroll — arm collision and snap in 0ms
				// on the exact ResizeObserver tick when dock-spacer grows.
				dom.document.documentElement.dataset.lhReducedMotion = "true";
				layout.rects.set("tail", { top: 1840, height: 0 });
				layout.scrollHeight = 2000; // maxScroll = 1200 (still tucked headroom!)
				scroller.scrollTop = 1200; // tail relBottom = 640
				await act(async () => {
					getCtx().reportOverlayGeometry({
						overlayTop: 440,
						solidBlockHeight: 360,
						morphing: false,
						settledOverlayTop: 440,
					});
				});
				let rmPromise!: Promise<boolean>;
				await act(async () => {
					rmPromise = getCtx().reconcileDockOpening({ wasAtBottom: true });
				});
				// Parent <Chat> now commits larger dock-spacer (+400px) -> ResizeObserver fires
				layout.scrollHeight = 2400; // maxScroll = 1600
				await act(async () => {
					observers.at(-1)?.cb();
				});
				const rmMoved = await rmPromise;
				assert.equal(rmMoved, true);
				assert.equal(scroller.scrollTop, 1436, "Reduce Motion snaps cleanly once dock-spacer commits");
			});
		} finally {
			if (prevReduced !== undefined) dom.document.documentElement.dataset.lhReducedMotion = prevReduced;
		}
	});

	it("stageUserTurn({ revealInPlace: true, targetToolCallId }) keeps 0px scroll when AnsweredCard fits in place and locks against above-fold Q1 collapse", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			// Simulate resting composer band (140px) -> visibleBottom = 800 - 140 - 16 = 644
			await act(async () => {
				getCtx().reportOverlayGeometry({ overlayTop: 684, solidBlockHeight: 116 });
			});
			// Mount a new AnsweredCard at top=1500, height=280 while learner sits at scrollTop=1200
			// (relTop = 300, relBottom = 580 <= 644 -> fits cleanly in place!)
			layout.scrollHeight = 2400;
			layout.rects.set("ans-q2", { top: 1500, height: 280 });
			layout.rects.set("tail", { top: 1780, height: 0 });
			scroller.scrollTop = 1200;

			await setItems([
				{ id: "msg-1", text: "Earlier teacher prose", isAnchor: true },
				{ id: "ans-q2", text: "Answered Q2", isAnchor: true, isStage: true },
			]);
			const ansEl = scroller.querySelector<HTMLElement>('[data-mock-id="ans-q2"]')!;
			ansEl.dataset.toolCallId = "tc_q2";
			ansEl.dataset.stageAnchorKind = "answered-card";

			await act(async () => {
				getCtx().stageUserTurn({
					expectingStream: true,
					revealInPlace: true,
					targetToolCallId: "tc_q2",
				});
			});
			// 0.00px background scroll!
			assert.equal(scroller.scrollTop, 1200, "zero background scroll when AnsweredCard already fits in view");

			// Now simulate Q1 above collapsing by -250px -> ans-q2 shifts from top=1500 to 1250!
			// Pre-paint ResizeObserver must compensate scrollTop by -250 so ans-q2 stays at relTop = 300px (0px visual drift).
			layout.rects.set("ans-q2", { top: 1250, height: 280 });
			layout.rects.set("tail", { top: 1530, height: 0 });
			layout.scrollHeight = 2150;
			await act(async () => {
				observers.at(-1)?.cb();
			});
			assert.equal(scroller.scrollTop, 950, "pre-paint anchor lock compensates Q1 collapse above ans-q2");
			assert.equal(ansEl.getBoundingClientRect().top, 300, "ans-q2 visible pixels stay 0.00px motionless");
		});
	});

	it("Click-Anchored Downward Disclosure Law: clicking a disclosure pins it so expansion pushes strictly downward (0px upward pull)", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			layout.scrollHeight = 2600;
			// Tall card sits partially above viewport, disclosure sits at relTop=380, prose below sits at relTop=430.
			layout.rects.set("tall-card", { top: 400, height: 760 });
			layout.rects.set("thought-row", { top: 1180, height: 32 });
			layout.rects.set("prose-below", { top: 1230, height: 220 });
			layout.rects.set("tail", { top: 1900, height: 0 });
			await setItems([
				{ id: "tall-card", text: "Tall ProblemCard", isAnchor: true },
				{ id: "thought-row", text: "Thought it through", isAnchor: true, disclosure: true },
				{ id: "prose-below", text: "Teacher prose below", isAnchor: true },
			]);

			// Explicitly lock reading anchor onto prose-below first (simulating the case where
			// reading anchor happened to fall below the disclosure).
			await act(async () => {
				await getCtx().jumpToTarget(scroller.querySelector<HTMLElement>('[data-mock-id="prose-below"]')!, {
					align: "top",
					instant: true,
				});
				scroller.scrollTop = 800;
				getCtx().pinAnchorElement(scroller.querySelector<HTMLElement>('[data-mock-id="prose-below"]')!);
			});
			const beforeScrollTop = scroller.scrollTop; // 800 (thought-row relTop=380, prose-below relTop=430)

			// User clicks `> Thought it through` -> capture listener pins liveAnchor to thought-row BEFORE layout mutates!
			const toggleBtn = scroller.querySelector<HTMLButtonElement>('[data-testid="disclosure-thought-row"]')!;
			await act(async () => {
				toggleBtn.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
				toggleBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				// Disclosure body opens downward by +180px: thought-row top stays 1180, prose-below moves 1230 -> 1410.
				layout.rects.set("thought-row", { top: 1180, height: 212 });
				layout.rects.set("prose-below", { top: 1410, height: 220 });
				layout.rects.set("tail", { top: 2080, height: 0 });
				layout.scrollHeight = 2780;
				observers.at(-1)?.cb();
			});

			assert.equal(scroller.scrollTop, beforeScrollTop, "clicked disclosure expands strictly downward with 0px scrollTop pull");
			assert.equal(
				scroller.querySelector<HTMLElement>('[data-mock-id="thought-row"]')!.getBoundingClientRect().top,
				380,
				"clicked disclosure header stays bolted at 0.00px drift",
			);
			assert.equal(
				scroller.querySelector<HTMLElement>('[data-mock-id="prose-below"]')!.getBoundingClientRect().top,
				610,
				"content below disclosure is displaced smoothly downward by +180px",
			);
		});
	});

	it("Click-Anchored Downward Disclosure Law: click #1 is immune to stale liveAnchorRef drift (See details zero-jump)", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			layout.scrollHeight = 2400;
			layout.rects.set("msg-1", { top: 900, height: 260 });
			layout.rects.set("err-banner", { top: 1200, height: 56 });
			layout.rects.set("tail", { top: 1300, height: 0 });
			await setItems([
				{ id: "msg-1", text: "Teacher reply", isAnchor: true },
				{ id: "err-banner", text: "See details", isAnchor: true, disclosure: true },
			]);

			// Pin anchor when msg-1 is at top=900 (relTop=100 at scrollTop=800)
			scroller.scrollTop = 800;
			await act(async () => {
				getCtx().pinAnchorElement(scroller.querySelector<HTMLElement>('[data-mock-id="msg-1"]')!);
			});

			// Simulate a silent +14px layout shift above msg-1 (without scroll) leaving liveAnchorRef stale!
			layout.rects.set("msg-1", { top: 914, height: 260 });
			layout.rects.set("err-banner", { top: 1214, height: 56 });

			// Click #1 on "See details" must overwrite the stale anchor synchronously in capture phase
			// so opening the details drawer produces 0px jump instead of firing the stale +14px spring!
			const detailsBtn = scroller.querySelector<HTMLButtonElement>('[data-testid="disclosure-err-banner"]')!;
			await act(async () => {
				detailsBtn.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
				detailsBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				layout.rects.set("err-banner", { top: 1214, height: 216 });
				layout.rects.set("tail", { top: 1460, height: 0 });
				layout.scrollHeight = 2560;
				observers.at(-1)?.cb();
			});

			assert.equal(scroller.scrollTop, 800, "click #1 produces 0px jump even after prior stale anchor drift");
		});
	});

	it("Click-Anchored Downward Disclosure Law: keyboard Space activation pins disclosure without triggering scroll gesture suppression", async () => {
		await mountHarness(async ({ getCtx, getScroller, setItems }) => {
			const scroller = getScroller();
			layout.scrollHeight = 2600;
			layout.rects.set("thought-row", { top: 1100, height: 32 });
			layout.rects.set("prose-below", { top: 1150, height: 200 });
			layout.rects.set("tail", { top: 1800, height: 0 });
			await setItems([
				{ id: "thought-row", text: "Thought it through", isAnchor: true, disclosure: true },
				{ id: "prose-below", text: "Teacher prose below", isAnchor: true },
			]);

			scroller.scrollTop = 800;
			await act(async () => {
				getCtx().pinAnchorElement(scroller.querySelector<HTMLElement>('[data-mock-id="prose-below"]')!);
			});

			const toggleBtn = scroller.querySelector<HTMLButtonElement>('[data-testid="disclosure-thought-row"]')!;
			await act(async () => {
				const keyEvt = new dom.window.Event("keydown", { bubbles: true });
				Object.defineProperty(keyEvt, "key", { value: " " });
				toggleBtn.dispatchEvent(keyEvt);
				toggleBtn.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
				layout.rects.set("thought-row", { top: 1100, height: 172 });
				layout.rects.set("prose-below", { top: 1290, height: 200 });
				layout.rects.set("tail", { top: 1940, height: 0 });
				layout.scrollHeight = 2740;
				observers.at(-1)?.cb();
			});

			assert.equal(scroller.scrollTop, 800, "Space activation keeps clicked disclosure bolted at 0px drift");
		});
	});
});
