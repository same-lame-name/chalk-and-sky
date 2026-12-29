/**
 * Chalk & Sky — `CS-WS3` SOTA Verification Suite (`$0` Offline CI)
 *
 * Covers all 4 test groups from `curricula-state-machine-SOTA-plan-CS-WS3.md` §3:
 *  1. `PracticeAgendaPanel` & `ChatHeader` Compact Pill (`A-8`):
 *     4-state non-color-only marks + `sr-only`, `0`-problem omission, collapsed
 *     default when `> 3` problems, `{ problemId, fresh: true }` wire contract,
 *     `0` `--ink` buttons, standalone exclusion, and compact `k/N` header pill.
 *  2. `nextActionMode` & Global `Enter` Matrix + Unified Between-Problems Row (`D13`, `A-5`, `OD-4`):
 *     unmet Practice (`"armed"`), `solid` Practice (`"click-only"` — `Enter` NO-OP,
 *     click `One more problem` works, unified row `<= 3` actions & `1` `--ink`),
 *     passed & failed Skip (`"disabled"`), and dismissed Skip (`"armed"`).
 *  3. `EndOfSittingCard` Placement, Stream-Settle Guard & SSR Tail Parity (`D13`, `A-6`):
 *     hidden while `busy === true`, strictly AFTER closing assistant message in DOM order
 *     (never inside `user-message`), aborted/errored `0`-prose fallback, `> 20`-msg SSR
 *     `initialSittingSummary` merge, curriculum vs. standalone CTAs (`{ fresh: true }`),
 *     and zero duplicate `unit-completion-return-strip`.
 *  4. `LessonClosureCard` & Unified `PlanSlot` / `PlanPopup` (`Obs. #9`, `D9`, `A-1`, `INV-06`):
 *     all 4 closure variants, duplicate strip suppression (`OD-4`), 20-msg SSR tail
 *     5-state `PlanFallbackSeed` rendering `Plan complete · 4/4` (never regressing!),
 *     monotonic cursor on retroactive `record_lesson_evidence`, and `pending`/`gap` marks.
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";

import {
	computePlanPrefixSeed,
	projectView,
	type LhMessage,
	type LhViewMessage,
	type PlanTree,
	type UnitRoomProblemItem,
	type UnitRoomSnapshot,
} from "../src/core/index.ts";
import { ChatFromSeed } from "../components/chat.tsx";
import { PracticeAgendaPanel } from "../components/curricula/practice-agenda-panel.tsx";
import { LessonClosureCard } from "../components/room/lesson-closure-card.tsx";
import {
	EndOfSittingCard,
	END_SITTING_REQUEST,
	resolveEndOfSittingAnchorIndex,
} from "../components/practice-cards.tsx";
import { planCornerModel, PlanOneLine, PlanSlot } from "../components/board/plan-slot.tsx";
import { PlanPopup, type PlanFallbackSeed } from "../components/plan-block.tsx";
import {
	extractPrefixSittingSummary,
	serializeSessionSeed,
	type SessionSeed,
} from "../components/session-seed.ts";
import { VOICE } from "../components/teacher-voice.ts";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

const NOW_MS = Date.parse("2026-06-15T12:00:00.000Z");

const ROUTER_STUB = {
	back: () => {},
	forward: () => {},
	refresh: () => {},
	push: () => {},
	replace: () => {},
	prefetch: () => {},
} as unknown as React.ComponentProps<typeof AppRouterContext.Provider>["value"];

function dispatchGlobalEnter(doc: Document) {
	const win = doc.defaultView ?? globalThis.window;
	const ev = Object.assign(new win.Event("keydown", { bubbles: true, cancelable: true }), {
		key: "Enter",
		code: "Enter",
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		isComposing: false,
		repeat: false,
	});
	win.dispatchEvent(ev);
}

function makeProblemItem(idx: number, over?: Partial<UnitRoomProblemItem>): UnitRoomProblemItem {
	return {
		id: `prob_${idx}`,
		label: `Ex. ${idx}`,
		title: `Weighing problem ${idx}`,
		usageHint: "practice",
		usedInLesson: false,
		attemptsCount: 0,
		solvedCleanCount: 0,
		...over,
	};
}

function makeUnitRoom(over?: Partial<UnitRoomSnapshot>): UnitRoomSnapshot {
	return {
		curriculumId: "c_ws3",
		curriculumTitle: "Weighing Puzzles",
		unitId: "u_1",
		stepCode: "1.1",
		unitTitle: "Twelve Coins",
		unitSummary: "Find the counterfeit coin in three weighings.",
		role: "practice",
		unitStatus: "partial",
		isPreResetChat: false,
		objectives: [
			{ id: "o1", text: "Partition into equal thirds", status: "demonstrated", visualState: "solid" },
			{
				id: "o2",
				text: "Track heavy vs. light branch",
				status: "gap",
				visualState: "gap",
				misconception: "Assumed coin is always heavier.",
			},
			{ id: "o3", text: "Count 3^k outcomes", status: "unassessed", visualState: "lesson_covered" },
			{ id: "o4", text: "Handle 13-coin boundary", status: "unassessed", visualState: "unseen" },
		],
		demonstratedCount: 1,
		totalObjectives: 4,
		prereqTitles: [],
		materialCount: 1,
		revisitFlaggedReason: null,
		revisitDueNow: false,
		revisitStage: 0,
		bankedProblems: [],
		activePracticeChat: null,
		latestLessonChatId: "chat_lesson_1",
		skipOutcome: null,
		nextStep: null,
		curriculumHref: "/curricula/c_ws3?unit=u_1",
		...over,
	};
}

function makeConcludedPracticeMessages(count: number, opts?: { includeEnd?: boolean; includeClosingProse?: boolean }): LhMessage[] {
	const msgs: LhMessage[] = [];
	let ts = NOW_MS;
	for (let i = 1; i <= count; i++) {
		const pId = `tc_prob_${i}`;
		const cId = `tc_conc_${i}`;
		msgs.push({
			id: `a_p_${i}`,
			role: "assistant",
			content: [
				{
					type: "toolCall",
					id: pId,
					name: "problem",
					arguments: { title: `Problem #${i}`, statement: `Solve puzzle ${i}.`, modelSolution: `Solution ${i}.` },
				},
			],
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 30_000;
		msgs.push({
			id: `tr_p_${i}`,
			role: "toolResult",
			toolCallId: pId,
			toolName: "problem",
			content: [{ type: "text", text: "Problem posed" }],
			details: null,
			isError: false,
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 30_000;
		msgs.push({
			id: `a_c_${i}`,
			role: "assistant",
			content: [
				{
					type: "toolCall",
					id: cId,
					name: "conclude",
					arguments: { outcome: "solved", verdict: `Clean solve on #${i}.` },
				},
			],
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 30_000;
		msgs.push({
			id: `tr_c_${i}`,
			role: "toolResult",
			toolCallId: cId,
			toolName: "conclude",
			content: [{ type: "text", text: "Concluded" }],
			details: { ok: true },
			isError: false,
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 30_000;
		msgs.push({
			id: `a_after_${i}`,
			role: "assistant",
			content: [{ type: "text", text: `Good work on #${i}.` }],
			stopReason: "stop",
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 30_000;
	}
	if (opts?.includeEnd) {
		msgs.push({
			id: "u_end",
			role: "user",
			content: END_SITTING_REQUEST,
			timestamp: ts,
		} as unknown as LhMessage);
		ts += 10_000;
		if (opts.includeClosingProse !== false) {
			msgs.push({
				id: "a_closing",
				role: "assistant",
				content: [{ type: "text", text: "Strong session — your ternary split intuition is sharp." }],
				timestamp: ts,
			} as unknown as LhMessage);
		}
	}
	return msgs;
}

function makeSeed(over: Partial<SessionSeed> & Pick<SessionSeed, "chatId" | "kind">): string {
	return serializeSessionSeed({
		title: "Twelve Coins",
		initialPluginDisabled: false,
		initialMessages: [],
		initialHasMore: false,
		initialOldestSeq: 0,
		initialTotalMessages: 0,
		initialPrefixPhase: "teach",
		initialPlanFallback: null,
		initialTurns: [],
		initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
		initialSideChats: [],
		initialJobs: [],
		initialPendingPermissions: [],
		initialConfigured: true,
		initialChatSettingsSeeded: true,
		initiallyInFlight: false,
		initiallyCompacting: false,
		initialCompanionOpen: true,
		initialCompanionWidthPx: 320,
		curriculumBreadcrumb: null,
		initialUnitRoomSnapshot: null,
		...over,
	});
}

function prepareChatDom(dom: ReturnType<typeof parseHTML>, url: string) {
	const prototype = dom.window.HTMLElement.prototype;
	const saved = [
		[dom.window, "location"],
		[dom.window, "localStorage"],
		[dom.window, "scrollTo"],
		[dom.window, "innerWidth"],
		[prototype, "scrollTo"],
		[prototype, "getAnimations"],
		[prototype, "offsetWidth"],
	].map(([object, key]) => ({
		object: object as object,
		key: key as string,
		descriptor: Object.getOwnPropertyDescriptor(object, key as string),
	}));
	const values = new Map<string, string>();
	Object.defineProperty(dom.window, "location", { configurable: true, value: new URL(url) });
	Object.defineProperty(dom.window, "innerWidth", { configurable: true, value: 1440 });
	Object.defineProperty(dom.window, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
			removeItem: (key: string) => values.delete(key),
		},
	});
	Object.defineProperty(dom.window, "scrollTo", { configurable: true, value: () => {} });
	Object.defineProperty(prototype, "scrollTo", { configurable: true, value: () => {} });
	Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
	Object.defineProperty(prototype, "offsetWidth", {
		configurable: true,
		get() {
			return this.clientWidth;
		},
	});
	return () => {
		for (const { object, key, descriptor } of saved) {
			if (descriptor) Object.defineProperty(object, key, descriptor);
			else Reflect.deleteProperty(object, key);
		}
	};
}

// ─── Group 1: PracticeAgendaPanel & TopBar Compact Pill (A-8) ────────────────

describe("CS-WS3 Group 1 — PracticeAgendaPanel & ChatHeader Compact Pill (A-8)", () => {
	it("renders 4-state non-color-only marks + sr-only, omits 0 banked problems, collapses >3 banked problems, has 0 --ink buttons, and POSTs { problemId, fresh: true }", async () => {
		// 1. 0 banked problems (Parity/DP/Fermi): Banked Problems section strictly omitted
		const zeroProblemRoom = makeUnitRoom({ bankedProblems: [] });
		const zeroHtml = renderWithInteractionLayers(
			<AppRouterContext.Provider value={ROUTER_STUB}>
				<PracticeAgendaPanel unitRoom={zeroProblemRoom} />
			</AppRouterContext.Provider>,
		);
		const zeroDoc = parseHTML(zeroHtml).document;

		assert.ok(zeroDoc.querySelector('[data-testid="practice-agenda-panel"]'));
		assert.ok(zeroHtml.includes("overflow-y-scroll"), "0.00px CLS scrollbar stability");
		assert.ok(zeroHtml.includes("[scrollbar-gutter:stable]"), "0.00px CLS scrollbar-gutter");
		assert.equal(zeroDoc.querySelector('[data-testid="practice-agenda-counter"]')?.getAttribute("aria-live"), "polite");
		assert.equal(zeroDoc.querySelector('[data-testid="practice-agenda-counter"]')?.textContent, "1 of 4 solid");
		assert.equal(zeroDoc.querySelector('[data-testid="practice-agenda-banked-section"]'), null, "0 banked problems must omit section cleanly");

		// All 4 visualStates + sr-only labels + gap misconception whisper
		assert.equal(zeroDoc.querySelector('[data-objective-id="o1"]')?.getAttribute("data-objective-visual-state"), "solid");
		assert.equal(zeroDoc.querySelector('[data-objective-id="o2"]')?.getAttribute("data-objective-visual-state"), "gap");
		assert.equal(zeroDoc.querySelector('[data-objective-id="o3"]')?.getAttribute("data-objective-visual-state"), "lesson_covered");
		assert.equal(zeroDoc.querySelector('[data-objective-id="o4"]')?.getAttribute("data-objective-visual-state"), "unseen");
		assert.ok(zeroHtml.includes(VOICE.curricula.objectiveStates.solid));
		assert.ok(zeroHtml.includes(VOICE.curricula.objectiveStates.gap));
		assert.ok(zeroHtml.includes(VOICE.curricula.objectiveStates.lesson_covered));
		assert.ok(zeroHtml.includes(VOICE.curricula.objectiveStates.unseen));
		assert.ok(zeroDoc.querySelector('[data-testid="agenda-goal-misconception-o2"]')?.textContent?.includes("always heavier"));

		// Sibling links + ZERO --ink buttons
		assert.ok(zeroDoc.querySelector('[data-testid="practice-agenda-open-lesson"]')?.getAttribute("href") === "/chat/chat_lesson_1");
		assert.ok(zeroDoc.querySelector('[data-testid="practice-agenda-back-curriculum"]')?.getAttribute("href") === "/curricula/c_ws3?unit=u_1");
		assert.equal(zeroDoc.querySelectorAll('[data-variant="ink"]').length, 0, "Zero --ink buttons inside PracticeAgendaPanel");
		assert.ok(!zeroHtml.includes("bg-[var(--ink)]"), "Zero --ink fill classes inside PracticeAgendaPanel");

		// 2. >3 banked problems (`A-8`): collapsed by default; clicking expands & POSTs { problemId, fresh: true }
		const manyProblemsRoom = makeUnitRoom({
			bankedProblems: [makeProblemItem(1), makeProblemItem(2), makeProblemItem(3), makeProblemItem(4)],
		});
		const posted: Array<{ url: string; body: unknown }> = [];
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<PracticeAgendaPanel unitRoom={manyProblemsRoom} />,
				{
					pathname: "/chat/chat_p1",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_p1"),
					fetch: async (input, init) => {
						const url = String(input);
						if (url.endsWith("/start-practice") && init?.method === "POST") {
							posted.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
							return Response.json({ chatId: "chat_p_focused", resumed: false });
						}
						return Response.json({});
					},
				},
			);

			const toggle = fixture.document.querySelector<HTMLButtonElement>('[data-testid="practice-agenda-banked-toggle"]');
			assert.ok(toggle, "Banked problems disclosure toggle must exist");
			assert.equal(toggle.getAttribute("aria-expanded"), "false", "A-8: >3 banked problems must default collapsed");
			assert.equal(fixture.document.querySelector('[data-testid="practice-agenda-banked-list"]'), null);

			await fixture.click(toggle);
			assert.equal(toggle.getAttribute("aria-expanded"), "true");
			const rowBtn = fixture.document.querySelector<HTMLButtonElement>('[data-testid="agenda-problem-launch-prob_3"]');
			assert.ok(rowBtn, "Banked problem row must render as clickable button");
			assert.ok(rowBtn.className.includes("[@media(pointer:coarse)]:min-h-11"), "44x44px coarse target");
			await fixture.click(rowBtn);
			await act(async () => {
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.equal(posted.length, 1);
			assert.equal(posted[0]!.url, "/api/curricula/c_ws3/units/u_1/start-practice");
			assert.deepEqual(
				posted[0]!.body,
				{ problemId: "prob_3", fresh: true },
				"CRITICAL WIRE CONTRACT: banked problem click MUST POST { problemId, fresh: true }",
			);
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});

	it("mounts PracticeAgendaPanel + compact k/N TopBar pill on Curriculum Practice, and NEVER mounts on Standalone Practice", async () => {
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		// 1. Curriculum Practice mounts PracticeAgendaPanel + compact header pill
		const currSeed = makeSeed({
			chatId: "chat_curr_prac",
			kind: "practice",
			initialUnitRoomSnapshot: makeUnitRoom({ demonstratedCount: 1, totalObjectives: 3 }),
		});
		let currFixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			currFixture = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={currSeed} />,
				{
					pathname: "/chat/chat_curr_prac",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_curr_prac"),
					fetch: async () => Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] }),
				},
			);
			assert.ok(currFixture.document.querySelector('[data-testid="practice-agenda-panel"]'), "Must mount PracticeAgendaPanel on Curriculum Practice");
			const compactCount = currFixture.document.querySelector('[data-testid="header-practice-compact-count"]');
			assert.ok(compactCount, "A-8: compact TopBar count must render");
			assert.equal(compactCount.textContent, "1/3");
			const toggleBtn = currFixture.document.querySelector('[data-testid="companion-toggle"]');
			assert.ok(toggleBtn?.textContent?.includes("1/3 solid"), "Wide label shows 1/3 solid");
		} finally {
			await currFixture?.close();
		}

		// 2. Standalone Practice NEVER mounts PracticeAgendaPanel or header-practice-compact-count
		const soloSeed = makeSeed({
			chatId: "chat_solo_prac",
			kind: "practice",
			initialUnitRoomSnapshot: null,
		});
		let soloFixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			soloFixture = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={soloSeed} />,
				{
					pathname: "/chat/chat_solo_prac",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_solo_prac"),
					fetch: async () => Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] }),
				},
			);
			assert.equal(soloFixture.document.querySelector('[data-testid="practice-agenda-panel"]'), null, "Standalone Practice must NEVER mount PracticeAgendaPanel");
			assert.equal(soloFixture.document.querySelector('[data-testid="header-practice-compact-count"]'), null);
		} finally {
			await soloFixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});

// ─── Group 2: nextActionMode & Global Enter Matrix (D13, A-5, OD-4) ──────────

describe("CS-WS3 Group 2 — nextActionMode & Global Enter Matrix + Unified Between-Problems Row", () => {
	async function mountPracticeRoom(opts: {
		chatId: string;
		unitRoom: UnitRoomSnapshot;
		messages: LhMessage[];
	}) {
		const sentPayloads: unknown[] = [];
		const seedJson = makeSeed({
			chatId: opts.chatId,
			kind: "practice",
			initialMessages: opts.messages,
			initialTotalMessages: opts.messages.length,
			initialUnitRoomSnapshot: opts.unitRoom,
			initialCompanionOpen: false,
		});
		const fixture = await mountPluginChrome(
			{ activate() {} },
			<ChatFromSeed seedJson={seedJson} />,
			{
				pathname: `/chat/${opts.chatId}`,
				prepareDom: (dom) => prepareChatDom(dom, `http://fixture/chat/${opts.chatId}`),
				fetch: async (input, init) => {
					const url = String(input);
					if (url === "/api/chat" && init?.method === "POST") {
						sentPayloads.push(init?.body ? JSON.parse(String(init.body)) : null);
						return new Response("", { status: 200, headers: { "content-type": "text/event-stream" } });
					}
					if (url.includes("/stream")) {
						return new Promise<Response>((_, reject) => {
							const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
							if (init?.signal?.aborted) onAbort();
							else init?.signal?.addEventListener("abort", onAbort, { once: true });
						});
					}
					if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
					return Response.json({ threads: [], jobs: [] });
				},
			},
		);
		return { fixture, sentPayloads };
	}

	it("enforces armed / click-only / disabled across unmet, solid, passed Skip, failed Skip & dismissed Skip", async () => {
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
		const concluded1 = makeConcludedPracticeMessages(1);

		try {
			// Case 1: Unmet Curriculum Practice -> "armed" (Enter triggers sendNext)
			{
				const room = makeUnitRoom({
					role: "practice",
					unitStatus: "partial",
					demonstratedCount: 1,
					totalObjectives: 3,
				});
				const { fixture, sentPayloads } = await mountPracticeRoom({
					chatId: "chat_arm",
					unitRoom: room,
					messages: concluded1,
				});
				try {
					const row = fixture.document.querySelector('[data-testid="practice-between-row"]');
					assert.equal(row?.getAttribute("data-next-action-mode"), "armed");
					assert.ok(row?.textContent?.includes("2 left for solid"));
					assert.ok(fixture.document.querySelector('[data-testid="next-problem-button"]'));

					await act(async () => {
						dispatchGlobalEnter(fixture.document);
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.equal(
						sentPayloads.length,
						1,
						`Global Enter must fire sendNext when armed, got: ${JSON.stringify(sentPayloads)}`,
					);
				} finally {
					await fixture.close();
				}
			}

			// Case 2: Solid Curriculum Practice -> "click-only" (Enter NO-OP; click One more problem fires sendNext; unified row <=3 actions, 1 --ink)
			{
				const room = makeUnitRoom({
					role: "practice",
					unitStatus: "solid",
					demonstratedCount: 3,
					totalObjectives: 3,
					nextStep: { unitId: "u_2", stepCode: "1.2", title: "Ternary Coding", href: "/curricula/c_ws3?unit=u_2" },
				});
				const { fixture, sentPayloads } = await mountPracticeRoom({
					chatId: "chat_solid",
					unitRoom: room,
					messages: concluded1,
				});
				try {
					const row = fixture.document.querySelector('[data-testid="practice-between-row"]');
					assert.ok(row, "Unified solid row must render");
					assert.equal(row.getAttribute("data-next-action-mode"), "click-only");
					assert.ok(row.className.includes("flex-wrap"), "Unified row wraps cleanly at 200% zoom");
					assert.ok(row.textContent?.includes("Step solid · 3 of 3 verified"));
					assert.equal(fixture.document.querySelector('[data-testid="unit-completion-return-strip"]'), null, "Zero stacked return strips");
					assert.equal(row.querySelectorAll('[data-variant="ink"]').length, 1, "Exactly 1 --ink primary button");
					const actionCount = row.querySelectorAll("a, button").length;
					assert.ok(actionCount <= 3, `Expected <= 3 actions in unified solid row, got ${actionCount}`);

					// Global Enter MUST be a NO-OP
					await act(async () => {
						dispatchGlobalEnter(fixture.document);
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.equal(sentPayloads.length, 0, "Global Enter MUST be disarmed at solid (click-only)");

					// Clicking "One more problem" STILL fires sendNext
					const oneMoreBtn = row.querySelector<HTMLButtonElement>('[data-testid="next-problem-button"]');
					assert.ok(oneMoreBtn?.textContent?.includes(VOICE.practice.oneMoreProblem));
					await fixture.click(oneMoreBtn!);
					await act(async () => {
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.equal(sentPayloads.length, 1, "Clicking One more problem must trigger sendNext");
				} finally {
					await fixture.close();
				}
			}

			// Case 3: Passed Skip Challenge -> "disabled" (Next problem absent, Enter NO-OP)
			{
				const room = makeUnitRoom({
					role: "skip_challenge",
					unitStatus: "skipped_verified",
					skipOutcome: "passed",
					demonstratedCount: 3,
					totalObjectives: 3,
					nextStep: { unitId: "u_2", stepCode: "1.2", title: "Ternary Coding", href: "/curricula/c_ws3?unit=u_2" },
				});
				const { fixture, sentPayloads } = await mountPracticeRoom({
					chatId: "chat_skip_pass",
					unitRoom: room,
					messages: concluded1,
				});
				try {
					const row = fixture.document.querySelector('[data-testid="practice-between-row"]');
					assert.equal(row?.getAttribute("data-next-action-mode"), "disabled");
					assert.equal(fixture.document.querySelector('[data-testid="next-problem-button"]'), null, "Next problem hidden on passed Skip");
					assert.ok(fixture.document.querySelector('[data-testid="skip-passed-next-step"]'));

					await act(async () => {
						dispatchGlobalEnter(fixture.document);
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.equal(sentPayloads.length, 0, "Global Enter NO-OP on passed Skip");
				} finally {
					await fixture.close();
				}
			}

			// Case 4: Failed Skip Challenge -> "disabled" (Next problem absent, Enter NO-OP, recovery CTAs rendered)
			{
				const room = makeUnitRoom({
					role: "skip_challenge",
					unitStatus: "partial",
					skipOutcome: "failed",
					demonstratedCount: 1,
					totalObjectives: 3,
				});
				const { fixture, sentPayloads } = await mountPracticeRoom({
					chatId: "chat_skip_fail",
					unitRoom: room,
					messages: concluded1,
				});
				try {
					const row = fixture.document.querySelector('[data-testid="practice-between-row"]');
					assert.equal(row?.getAttribute("data-next-action-mode"), "disabled");
					assert.equal(fixture.document.querySelector('[data-testid="next-problem-button"]'), null, "Next problem hidden on failed Skip");
					assert.ok(fixture.document.querySelector('[data-testid="skip-recovery-start-lesson"]'));
					assert.ok(fixture.document.querySelector('[data-testid="skip-recovery-practice-step"]'));
					assert.ok(fixture.document.querySelector('[data-testid="skip-recovery-back-curriculum"]'));

					await act(async () => {
						dispatchGlobalEnter(fixture.document);
						await new Promise((r) => setTimeout(r, 20));
					});
					assert.equal(sentPayloads.length, 0, "Global Enter NO-OP on failed Skip");
				} finally {
					await fixture.close();
				}
			}

			// Case 5: Dismissed Skip Challenge -> stays "armed"
			{
				const dismissedMsgs: LhMessage[] = [
					{
						id: "a_p_d",
						role: "assistant",
						content: [{ type: "toolCall", id: "tc_pd", name: "problem", arguments: { statement: "S" } }],
						timestamp: NOW_MS,
					} as unknown as LhMessage,
					{
						id: "tr_p_d",
						role: "toolResult",
						toolCallId: "tc_pd",
						toolName: "problem",
						content: [{ type: "text", text: "ok" }],
						details: null,
						isError: false,
						timestamp: NOW_MS + 1000,
					} as unknown as LhMessage,
					{
						id: "a_c_d",
						role: "assistant",
						content: [{ type: "toolCall", id: "dismiss_conclude_1", name: "conclude", arguments: { outcome: "dismissed" } }],
						timestamp: NOW_MS + 2000,
					} as unknown as LhMessage,
					{
						id: "tr_c_d",
						role: "toolResult",
						toolCallId: "dismiss_conclude_1",
						toolName: "conclude",
						content: [{ type: "text", text: "dismissed" }],
						details: { ok: true },
						isError: false,
						timestamp: NOW_MS + 3000,
					} as unknown as LhMessage,
				];
				const room = makeUnitRoom({
					role: "skip_challenge",
					unitStatus: "in_progress",
					skipOutcome: "in_flight",
					demonstratedCount: 0,
					totalObjectives: 2,
				});
				const { fixture } = await mountPracticeRoom({
					chatId: "chat_skip_dismiss",
					unitRoom: room,
					messages: dismissedMsgs,
				});
				try {
					const row = fixture.document.querySelector('[data-testid="practice-between-row"]');
					assert.equal(row?.getAttribute("data-next-action-mode"), "armed", "Dismissed Skip Challenge must stay armed");
					assert.ok(fixture.document.querySelector('[data-testid="next-problem-button"]'));
				} finally {
					await fixture.close();
				}
			}
		} finally {
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});

// ─── Group 3: EndOfSittingCard Placement, Stream-Settle & SSR Parity (D13, A-6)

describe("CS-WS3 Group 3 — EndOfSittingCard Placement, Stream-Settle Guard & SSR Parity (D13, A-6)", () => {
	it("resolveEndOfSittingAnchorIndex enforces stream-settle guard, post-prose placement, and 0-prose abort fallback", () => {
		const settledMsgs: LhViewMessage[] = [
			{ id: "a1", role: "assistant", parts: [{ type: "tool-problem", input: { statement: "P1" } }] },
			{ id: "u_end", role: "user", parts: [{ type: "text", text: END_SITTING_REQUEST }] },
			{ id: "a_close", role: "assistant", parts: [{ type: "text", text: "Great work tonight." }] },
		];
		assert.equal(resolveEndOfSittingAnchorIndex(settledMsgs, true), null, "Hidden while closing prose is streaming (busy=true)");
		assert.equal(resolveEndOfSittingAnchorIndex(settledMsgs, false), 2, "Anchors strictly AFTER closing assistant message once settled");

		const abortedMsgs: LhViewMessage[] = [
			{ id: "a1", role: "assistant", parts: [{ type: "tool-problem", input: { statement: "P1" } }] },
			{ id: "u_end", role: "user", parts: [{ type: "text", text: END_SITTING_REQUEST }] },
		];
		assert.equal(resolveEndOfSittingAnchorIndex(abortedMsgs, false), 1, "Fallback directly after endUserIdx when closing turn errored/aborted with 0 prose");

		const reopenedMsgs: LhViewMessage[] = [
			...settledMsgs,
			{ id: "a_new", role: "assistant", parts: [{ type: "tool-problem", input: { statement: "P2" } }] },
		];
		assert.equal(resolveEndOfSittingAnchorIndex(reopenedMsgs, false), null, "Hidden once a later problem reopens the sitting");
	});

	it("renders EndOfSittingCard strictly AFTER closing assistant prose (outside user-message), merges >20-msg SSR initialSittingSummary, and routes curriculum CTAs cleanly", async () => {
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		// Build 7 problems (28+ native messages), slice like SSR_TAIL_LIMIT = 20
		const fullMsgs = makeConcludedPracticeMessages(7, { includeEnd: true, includeClosingProse: true });
		assert.ok(fullMsgs.length > 20, "Must exceed SSR_TAIL_LIMIT = 20");
		const cutIdx = fullMsgs.length - 10;
		const prefixSummary = extractPrefixSittingSummary(fullMsgs, cutIdx);
		const tailMsgs = fullMsgs.slice(cutIdx);
		assert.ok(prefixSummary.length >= 4, "Prefix summary captures early concluded problems");

		const solidRoom = makeUnitRoom({
			role: "practice",
			unitStatus: "solid",
			demonstratedCount: 3,
			totalObjectives: 3,
			nextStep: { unitId: "u_2", stepCode: "1.2", title: "Ternary Coding", href: "/curricula/c_ws3?unit=u_2" },
		});

		// 1. Streaming (`initiallyInFlight: true`): EndOfSittingCard MUST stay hidden
		const streamingSeed = makeSeed({
			chatId: "chat_end_stream",
			kind: "practice",
			initialMessages: tailMsgs,
			initialHasMore: true,
			initialOldestSeq: cutIdx,
			initialTotalMessages: fullMsgs.length,
			initialSittingSummary: prefixSummary,
			initiallyInFlight: true,
			initialUnitRoomSnapshot: solidRoom,
		});
		let streamFix: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			streamFix = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={streamingSeed} />,
				{
					pathname: "/chat/chat_end_stream",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_end_stream"),
					fetch: async (input, init) => {
						if (String(input).includes("/stream")) {
							return new Promise<Response>((_, reject) => {
								const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
								if (init?.signal?.aborted) onAbort();
								else init?.signal?.addEventListener("abort", onAbort, { once: true });
							});
						}
						return Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] });
					},
				},
			);
			assert.equal(streamFix.document.querySelector('[data-testid="end-of-sitting"]'), null, "A-6: EndOfSittingCard hidden while busy=true");
		} finally {
			await streamFix?.close();
		}

		// 2. Settled Curriculum Practice: EndOfSittingCard sits strictly AFTER closing prose, outside user-message,
		//    merges all 7 problems across SSR tail cut, suppresses duplicate dock strips, and Practice again POSTs { fresh: true }
		const postedBodies: unknown[] = [];
		const settledSeed = makeSeed({
			chatId: "chat_end_settled",
			kind: "practice",
			initialMessages: tailMsgs,
			initialHasMore: true,
			initialOldestSeq: cutIdx,
			initialTotalMessages: fullMsgs.length,
			initialSittingSummary: prefixSummary,
			initiallyInFlight: false,
			initialUnitRoomSnapshot: solidRoom,
		});
		let settledFix: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			settledFix = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={settledSeed} />,
				{
					pathname: "/chat/chat_end_settled",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_end_settled"),
					fetch: async (input, init) => {
						if (String(input).endsWith("/start-practice") && init?.method === "POST") {
							postedBodies.push(init.body ? JSON.parse(String(init.body)) : null);
							return Response.json({ chatId: "chat_fresh_prac", resumed: false });
						}
						return Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] });
					},
				},
			);

			const card = settledFix.document.querySelector('[data-testid="end-of-sitting"]');
			assert.ok(card, "EndOfSittingCard must render once settled");
			assert.equal(card.closest('[data-testid="user-message"]'), null, "D13: EndOfSittingCard MUST NOT render inside user-message");

			// DOM order check: closing assistant prose precedes EndOfSittingCard
			const html = settledFix.document.body.innerHTML;
			const prosePos = html.indexOf("ternary split intuition is sharp");
			const cardPos = html.indexOf('data-testid="end-of-sitting"');
			assert.ok(prosePos > 0 && cardPos > prosePos, "D13: EndOfSittingCard MUST appear strictly after closing assistant prose in DOM order");

			// SSR tail merge check: all 7 problems preserved
			assert.ok(
				card.querySelector('[data-testid="end-sitting-header"]')?.textContent?.includes("7 problems"),
				"A-6: SSR prefix + tail merge must preserve all 7 problems across SSR_TAIL_LIMIT",
			);

			// Single-Authority Closure Law: zero stacked return strips or between-rows
			assert.equal(settledFix.document.querySelector('[data-testid="unit-completion-return-strip"]'), null, "OD-4: zero duplicate return strip");
			assert.equal(settledFix.document.querySelector('[data-testid="practice-between-row"]'), null, "OD-4: zero between-problems row after end");

			// Curriculum-aware CTAs (NEVER orphaned /chat/new?mode=practice or /)
			assert.ok(card.querySelector('[data-testid="end-sitting-next-step"]')?.getAttribute("href") === "/curricula/c_ws3?unit=u_2");
			assert.ok(card.querySelector('[data-testid="end-sitting-back-curriculum"]')?.getAttribute("href") === "/curricula/c_ws3?unit=u_1");
			assert.ok(!card.innerHTML.includes("/chat/new?mode=practice"), "Curriculum EndOfSittingCard never links to standalone /chat/new?mode=practice");

			const againBtn = card.querySelector<HTMLButtonElement>('[data-testid="end-sitting-practice-again"]');
			assert.ok(againBtn, "Practice again button must render");
			await settledFix.click(againBtn);
			await act(async () => {
				await new Promise((r) => setTimeout(r, 20));
			});
			assert.deepEqual(postedBodies, [{ fresh: true }], "Practice again MUST POST { fresh: true }");
		} finally {
			await settledFix?.close();
		}

		// 3. Aborted/errored closing turn (0 assistant prose): still renders EndOfSittingCard outside user-message
		const abortedMsgs = makeConcludedPracticeMessages(1, { includeEnd: true, includeClosingProse: false });
		const abortedSeed = makeSeed({
			chatId: "chat_end_abort",
			kind: "practice",
			initialMessages: abortedMsgs,
			initialTotalMessages: abortedMsgs.length,
			initialUnitRoomSnapshot: null,
		});
		let abortFix: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			abortFix = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={abortedSeed} />,
				{
					pathname: "/chat/chat_end_abort",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_end_abort"),
					fetch: async () => Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] }),
				},
			);
			const card = abortFix.document.querySelector('[data-testid="end-of-sitting"]');
			assert.ok(card, "A-6: EndOfSittingCard renders cleanly even when closing turn aborted with 0 prose");
			assert.equal(card.closest('[data-testid="user-message"]'), null, "Still outside user-message");
			assert.ok(card.innerHTML.includes("/chat/new?mode=practice"), "Standalone Practice keeps /chat/new?mode=practice intact");
			assert.ok(card.innerHTML.includes('href="/"'), "Standalone Practice keeps Back home link intact");
		} finally {
			await abortFix?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}

		// 4. Failed-Skip EndOfSittingCard renders Start lesson + Practice this step + Back to curriculum
		const failedSkipHtml = renderToStaticMarkup(
			<EndOfSittingCard
				parts={[]}
				unitRoom={makeUnitRoom({ role: "skip_challenge", skipOutcome: "failed", unitStatus: "partial" })}
				onLaunchUnitRole={() => {}}
			/>,
		);
		assert.ok(failedSkipHtml.includes('data-testid="end-sitting-start-lesson"'));
		assert.ok(failedSkipHtml.includes('data-testid="end-sitting-practice-step"'));
		assert.ok(failedSkipHtml.includes('data-testid="end-sitting-back-curriculum"'));
		assert.ok(!failedSkipHtml.includes("/chat/new?mode=practice"));
	});
});

// ─── Group 4: LessonClosureCard & Unified PlanSlot / PlanPopup (Obs. #9, D9, A-1, INV-06)

describe("CS-WS3 Group 4 — LessonClosureCard & Unified PlanSlot / PlanPopup (Obs. #9, D9, A-1, INV-06)", () => {
	const TREE_4: PlanTree = {
		nodes: [
			{ id: "n1", title: "Split into three groups" },
			{ id: "n2", title: "Balance outcome tree" },
			{ id: "n3", title: "Unknown heavy or light" },
			{ id: "n4", title: "Full 12-coin protocol" },
		],
		edges: [
			{ from: "n1", to: "n2" },
			{ from: "n2", to: "n3" },
			{ from: "n3", to: "n4" },
		],
		version: 1,
	};

	function buildLongCompletedLessonMessages(): LhMessage[] {
		const msgs: LhMessage[] = [];
		let ts = NOW_MS;
		// plan_init at message 0
		msgs.push({
			id: "m_plan",
			role: "assistant",
			content: [{ type: "toolCall", id: "tc_plan", name: "plan_init", arguments: {} }],
			timestamp: ts++,
		} as unknown as LhMessage);
		msgs.push({
			id: "m_plan_res",
			role: "toolResult",
			toolCallId: "tc_plan",
			toolName: "plan_init",
			content: [{ type: "text", text: "Plan ready" }],
			details: { ok: true, tree: TREE_4 },
			isError: false,
			timestamp: ts++,
		} as unknown as LhMessage);

		// Verify all 4 nodes cleanly in the prefix
		for (const node of TREE_4.nodes) {
			const callId = `tc_q_${node.id}`;
			msgs.push({
				id: `a_${node.id}`,
				role: "assistant",
				content: [{ type: "toolCall", id: callId, name: "quiz", arguments: { nodeId: node.id, type: "check" } }],
				timestamp: ts++,
			} as unknown as LhMessage);
			msgs.push({
				id: `tr_${node.id}`,
				role: "toolResult",
				toolCallId: callId,
				toolName: "quiz",
				content: [{ type: "text", text: "Correct" }],
				details: { correct: true },
				isError: false,
				timestamp: ts++,
			} as unknown as LhMessage);
		}
		// Add 22 follow-up discussion turns so SSR_TAIL_LIMIT=20 cuts all checks into prefix
		for (let i = 0; i < 12; i++) {
			msgs.push({ id: `u_pad_${i}`, role: "user", content: `Follow-up ${i}`, timestamp: ts++ } as unknown as LhMessage);
			msgs.push({
				id: `a_pad_${i}`,
				role: "assistant",
				content: [{ type: "text", text: `Explanation ${i}.` }],
				timestamp: ts++,
			} as unknown as LhMessage);
		}
		return msgs;
	}

	it("renders all 4 LessonClosureCard variants with <= 3 actions and strictly 1 --ink button", () => {
		// 1. Curriculum explored 0/N cold
		const v1Html = renderToStaticMarkup(
			<LessonClosureCard
				unitRoom={makeUnitRoom({ role: "lesson", unitStatus: "explored", demonstratedCount: 0, totalObjectives: 3 })}
				totalParts={4}
				practiceAgainHref="/chat/new?mode=practice"
				onLaunchPractice={() => {}}
			/>,
		);
		const v1Doc = parseHTML(v1Html).document;
		assert.equal(v1Doc.querySelector('[data-testid="lesson-closure-card"]')?.getAttribute("data-closure-variant"), "curriculum-cold");
		assert.ok(v1Html.includes("All 4 parts covered. Ready to try these 3 goals cold in practice?"));
		assert.ok(v1Html.includes(VOICE.curricula.startPractice));
		assert.equal(v1Doc.querySelectorAll('[data-variant="ink"]').length, 1);

		// 2. Curriculum explored | partial k/N (`A-1`)
		const v2Html = renderToStaticMarkup(
			<LessonClosureCard
				unitRoom={makeUnitRoom({
					role: "lesson",
					unitStatus: "explored",
					demonstratedCount: 1,
					totalObjectives: 3,
					activePracticeChat: { chatId: "chat_p_open", concludedCount: 1, cleanCount: 1 },
				})}
				totalParts={4}
				practiceAgainHref="/chat/new?mode=practice"
				onLaunchPractice={() => {}}
			/>,
		);
		const v2Doc = parseHTML(v2Html).document;
		assert.equal(v2Doc.querySelector('[data-testid="lesson-closure-card"]')?.getAttribute("data-closure-variant"), "curriculum-partial");
		assert.ok(v2Html.includes("All 4 parts covered · 1 of 3 goals already solid in practice."));
		assert.ok(v2Html.includes("Resume practice (1/3)"));
		assert.equal(v2Doc.querySelectorAll('[data-variant="ink"]').length, 1);

		// 3. Curriculum solid (`Obs. #8`)
		const v3Html = renderToStaticMarkup(
			<LessonClosureCard
				unitRoom={makeUnitRoom({
					role: "lesson",
					unitStatus: "solid",
					demonstratedCount: 3,
					totalObjectives: 3,
					nextStep: { unitId: "u_2", stepCode: "1.2", title: "Ternary Coding", href: "/curricula/c_ws3?unit=u_2" },
				})}
				totalParts={4}
				practiceAgainHref="/chat/new?mode=practice"
				onLaunchPractice={() => {}}
			/>,
		);
		const v3Doc = parseHTML(v3Html).document;
		assert.equal(v3Doc.querySelector('[data-testid="lesson-closure-card"]')?.getAttribute("data-closure-variant"), "curriculum-solid");
		assert.ok(v3Html.includes("Step solid."));
		assert.ok(v3Html.includes("1.2 Ternary Coding"));
		assert.ok(v3Html.includes(VOICE.curricula.practiceAgain));
		assert.equal(v3Doc.querySelectorAll('[data-variant="ink"]').length, 1);
		assert.ok(v3Doc.querySelectorAll("a, button").length <= 3);

		// 4. Standalone Lesson (Bhishma 8/8, `D9`)
		const v4Html = renderToStaticMarkup(
			<LessonClosureCard
				unitRoom={null}
				totalParts={8}
				practiceAgainHref="/chat/new?mode=practice&topic=Bhishma"
				onKeepExploring={() => {}}
			/>,
		);
		const v4Doc = parseHTML(v4Html).document;
		assert.equal(v4Doc.querySelector('[data-testid="lesson-closure-card"]')?.getAttribute("data-closure-variant"), "standalone");
		assert.ok(v4Html.includes("We walked through all 8 parts of today&#x27;s plan.") || v4Html.includes("We walked through all 8 parts of today's plan."));
		assert.ok(v4Html.includes('href="/chat/new?mode=practice&amp;topic=Bhishma"'));
		assert.ok(v4Html.includes(VOICE.lessonClosure.keepExploring));
		assert.equal(v4Doc.querySelectorAll('[data-variant="ink"]').length, 1);
	});

	it("preserves 20-msg SSR tail Plan complete · 4/4 parity (INV-06), prevents retroactive cursor jump (Obs. #9), renders gap/pending marks, and suppresses duplicate dock strips (OD-4)", async () => {
		const fullMsgs = buildLongCompletedLessonMessages();
		const cutIdx = fullMsgs.length - 20;
		const tailNative = fullMsgs.slice(cutIdx);
		const tailView = projectView(tailNative);
		const prefixSeed = computePlanPrefixSeed(TREE_4, fullMsgs, cutIdx);
		const planFallback: PlanFallbackSeed = {
			tree: TREE_4,
			visited: [...prefixSeed.visited],
			established: [...prefixSeed.established],
			current: prefixSeed.current,
			prefixNodeStates: prefixSeed.prefixNodeStates,
			prefixOpenChecksByCallId: prefixSeed.prefixOpenChecksByCallId,
			prefixMaxTopoIndex: prefixSeed.prefixMaxTopoIndex,
			initialComplete: prefixSeed.initialComplete,
		};

		// 1. SSR tail parity (`INV-06`): PlanSlot, PlanOneLine & PlanPopup all report Plan complete · 4/4 (never Step 2 of 4!)
		const model = planCornerModel(tailView, planFallback, tailNative);
		assert.ok(model);
		assert.equal(model.complete, true, "INV-06: 20-msg SSR tail must preserve complete=true");
		assert.equal(model.current, null);
		assert.equal(model.total, 4);

		const slotHtml = renderWithInteractionLayers(
			<PlanSlot messages={tailView} nativeMessages={tailNative} planFallback={planFallback} alwaysVisible />,
		);
		assert.ok(slotHtml.includes("Plan complete · 4/4"), "PlanSlot renders Plan complete · 4/4");
		assert.ok(!slotHtml.includes("Step 2 of 4"), "Never regresses to Step 2 of 4");

		const oneLineHtml = renderWithInteractionLayers(
			<PlanOneLine messages={tailView} nativeMessages={tailNative} planFallback={planFallback} />,
		);
		assert.ok(oneLineHtml.includes("Plan complete · 4/4"));

		const popupHtml = renderWithInteractionLayers(
			<PlanPopup messages={tailView} nativeMessages={tailNative} planFallback={planFallback} onClose={() => {}} />,
		);
		assert.ok(popupHtml.includes("Plan complete · 4/4"), "PlanPopup shows Plan complete · 4/4");

		// 2. Retroactive `record_lesson_evidence` on n1 after reaching n3 never pulls cursor backwards (`Obs. #9`),
		//    and gap / pending node indicators render cleanly in PlanSlot
		const backfillMsgs: LhMessage[] = [
			{
				id: "a_p",
				role: "assistant",
				content: [{ type: "toolCall", id: "tc_p", name: "plan_init", arguments: {} }],
				timestamp: 1,
			} as unknown as LhMessage,
			{
				id: "tr_p",
				role: "toolResult",
				toolCallId: "tc_p",
				toolName: "plan_init",
				content: [{ type: "text", text: "ok" }],
				details: { ok: true, tree: TREE_4 },
				isError: false,
				timestamp: 2,
			} as unknown as LhMessage,
			{
				id: "a_q3",
				role: "assistant",
				content: [{ type: "toolCall", id: "tc_q3", name: "quiz", arguments: { nodeId: "n3", type: "check" } }],
				timestamp: 3,
			} as unknown as LhMessage,
			{
				id: "tr_q3",
				role: "toolResult",
				toolCallId: "tc_q3",
				toolName: "quiz",
				content: [{ type: "text", text: "ok" }],
				details: { correct: true },
				isError: false,
				timestamp: 4,
			} as unknown as LhMessage,
			{
				id: "a_ev1",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "tc_ev1",
						name: "record_lesson_evidence",
						arguments: { nodeId: "n1", status: "gap" },
					},
					{
						type: "toolCall",
						id: "tc_ev2",
						name: "record_lesson_evidence",
						arguments: { nodeId: "n2", status: "in_progress" },
					},
				],
				timestamp: 5,
			} as unknown as LhMessage,
			{
				id: "tr_ev1",
				role: "toolResult",
				toolCallId: "tc_ev1",
				toolName: "record_lesson_evidence",
				content: [{ type: "text", text: "ok" }],
				details: { ok: true },
				isError: false,
				timestamp: 6,
			} as unknown as LhMessage,
			{
				id: "tr_ev2",
				role: "toolResult",
				toolCallId: "tc_ev2",
				toolName: "record_lesson_evidence",
				content: [{ type: "text", text: "ok" }],
				details: { ok: true },
				isError: false,
				timestamp: 7,
			} as unknown as LhMessage,
		];
		const backfillView = projectView(backfillMsgs);
		const backfillModel = planCornerModel(backfillView, null, backfillMsgs);
		assert.ok(backfillModel);
		assert.equal(backfillModel.current?.id, "n3", "Obs. #9: retroactive evidence on n1/n2 must NOT jump cursor backwards from n3");
		assert.equal(backfillModel.nodeStates.n1, "gap");
		assert.equal(backfillModel.nodeStates.n2, "pending");

		const backfillSlotHtml = renderWithInteractionLayers(
			<PlanSlot messages={backfillView} nativeMessages={backfillMsgs} alwaysVisible />,
		);
		assert.ok(backfillSlotHtml.includes('data-plan-node-check="gap"'), "PlanSlot renders gap node indicator");
		assert.ok(backfillSlotHtml.includes('data-plan-node-check="pending"'), "PlanSlot renders pending node indicator");

		// 3. Full ChatFromSeed completed Curriculum Lesson: mounts LessonClosureCard + suppresses duplicate return strip (`OD-4`)
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
		const completedLessonSeed = makeSeed({
			chatId: "chat_lesson_complete",
			kind: "teach",
			initialMessages: tailNative,
			initialHasMore: true,
			initialOldestSeq: cutIdx,
			initialTotalMessages: fullMsgs.length,
			initialPlanFallback: planFallback,
			initialUnitRoomSnapshot: makeUnitRoom({
				role: "lesson",
				unitStatus: "explored",
				demonstratedCount: 0,
				totalObjectives: 3,
			}),
		});
		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={completedLessonSeed} />,
				{
					pathname: "/chat/chat_lesson_complete",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_lesson_complete"),
					fetch: async () => Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] }),
				},
			);
			assert.ok(fixture.document.querySelector('[data-testid="lesson-closure-card"]'), "LessonClosureCard mounts at completed Lesson tail");
			assert.equal(
				fixture.document.querySelector('[data-testid="unit-completion-return-strip"]'),
				null,
				"OD-4: Single-Authority Closure Law suppresses duplicate unit-completion-return-strip when LessonClosureCard is mounted",
			);
			const headerToggle = fixture.document.querySelector('[data-testid="companion-toggle"]');
			assert.ok(headerToggle?.textContent?.includes("Plan complete"), "ChatHeader shows Plan complete on completed Lesson");
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});
