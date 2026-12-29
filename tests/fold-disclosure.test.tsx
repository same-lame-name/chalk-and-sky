import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import {
	BOARD_PHYSICS_DEFAULTS,
	buildAnswer,
	computeDockTuckFlipOffset,
	computePastExchangeKeys,
	nextActiveDockStateOnScroll,
	normalizeOptions,
	resolveActiveDockArrival,
	resolveCorrect,
	resolveSettledDisclosure,
	settledPartKey,
	shouldKeepDockReserveFloor,
	type LhViewMessage,
	type QuestionData,
} from "../src/core/index.ts";
import { Fold } from "../components/fold.tsx";
import { AnsweredCard } from "../components/answered-card.tsx";
import { ConcludeCard } from "../components/practice-cards.tsx";
import { ProbeDoneCard } from "../components/artifacts/probe-done-card.tsx";
import { QuestionDock, QuestionDockBar } from "../components/question-dock.tsx";
import { PracticeDock } from "../components/practice-dock.tsx";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";

function quizQD(overrides: Partial<QuestionData> = {}): QuestionData {
	const options = normalizeOptions([{ label: "Venus" }, { label: "Mercury" }]);
	return {
		id: "q1",
		kind: "quiz",
		question: "Which planet is closest to the sun?",
		mode: "single-select",
		options,
		correctIndices: resolveCorrect("Mercury", options).indices,
		explanation: "Mercury is the innermost planet.",
		createdAt: new Date().toISOString(),
		...overrides,
	};
}

describe("board-physics.ts — 3-state active dock fold machine", () => {
	it("resolves arrival states for teach checks, queued siblings, open settled answers, and scrolled-up prompts", () => {
		assert.equal(resolveActiveDockArrival({ requiresReveal: true, wasQuestion: false, isAtBottom: true }), "tucked-reveal");
		assert.equal(resolveActiveDockArrival({ requiresReveal: true, wasQuestion: true, isAtBottom: false }), "open");
		assert.equal(resolveActiveDockArrival({ requiresReveal: false, wasQuestion: false, isAtBottom: true }), "open");
		assert.equal(resolveActiveDockArrival({ requiresReveal: false, wasQuestion: false, isAtBottom: false }), "tucked");
		// Universal "One Sheet, One Place" arrival law: ANY incoming question following
		// a freshly settled open AnsweredCard (Right, Not yet, Unsure, or Recall/Explain)
		// arrives calmly tucked so the Board verdict stays 100% unobstructed.
		assert.equal(
			resolveActiveDockArrival({ requiresReveal: false, wasQuestion: false, isAtBottom: true, hasOpenSettledAnswer: true }),
			"tucked",
		);
		assert.equal(
			resolveActiveDockArrival({ requiresReveal: false, wasQuestion: true, isAtBottom: true, hasOpenSettledAnswer: true }),
			"tucked",
		);
		assert.equal(
			resolveActiveDockArrival({ requiresReveal: true, wasQuestion: true, isAtBottom: true, hasOpenSettledAnswer: true }),
			"tucked-reveal",
		);
		// With no open settled answer ahead (first question or after free-form chat), opens at bottom
		assert.equal(
			resolveActiveDockArrival({ requiresReveal: false, wasQuestion: false, isAtBottom: true, hasOpenSettledAnswer: false }),
			"open",
		);
	});

	it("enforces hysteresis, dictationActive safety, and tucked / tucked-reveal scroll immunity", () => {
		const base = { isAtBottom: false, muted: false, expandIntent: false, dictationActive: false };

		// Open -> tucked only past COLLAPSE_DIST (96px)
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "open", distanceFromBottom: 80 }),
			"open",
		);
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "open", distanceFromBottom: BOARD_PHYSICS_DEFAULTS.scroll.collapseDistPx + 1 }),
			"tucked",
		);

		// Dictation active protects open dock from scroll-tuck (P4)
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "open", distanceFromBottom: 300, dictationActive: true }),
			"open",
		);

		// Mute window and expandIntent protect open dock from scroll-tuck
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "open", distanceFromBottom: 300, muted: true }),
			"open",
		);
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "open", distanceFromBottom: 300, expandIntent: true }),
			"open",
		);

		// tucked and tucked-reveal NEVER auto-open on scroll (no scroll ambush)
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "tucked", distanceFromBottom: 40 }),
			"tucked",
		);
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "tucked", distanceFromBottom: 0, isAtBottom: true }),
			"tucked",
		);
		assert.equal(
			nextActiveDockStateOnScroll({ ...base, state: "tucked-reveal", distanceFromBottom: 0, isAtBottom: true }),
			"tucked-reveal",
		);
	});

	it("shouldKeepDockReserveFloor locks only while pending AND expanded", () => {
		assert.equal(shouldKeepDockReserveFloor(164, 716, true, true), true);
		assert.equal(shouldKeepDockReserveFloor(720, 716, true, true), false);
		assert.equal(shouldKeepDockReserveFloor(164, 716, true, false), false);
		assert.equal(shouldKeepDockReserveFloor(164, 716, false, true), false);
	});

	it("computeDockTuckFlipOffset ignores small/non-positive deltas and caps large prose settles", () => {
		assert.equal(computeDockTuckFlipOffset(0), 0);
		assert.equal(computeDockTuckFlipOffset(4), 0);
		assert.equal(computeDockTuckFlipOffset(-120), 0);
		assert.equal(computeDockTuckFlipOffset(Number.NaN), 0);
		assert.equal(computeDockTuckFlipOffset(120), 120);
		assert.equal(computeDockTuckFlipOffset(690), 260);
	});
});

describe("board-physics.ts — Simplified 2-Law Settled Disclosure Matrix & learner-action tracking", () => {
	it("implements the 2-law settled disclosure contract uniformly across Probing and Teaching", () => {
		// Always start shut
		for (const kind of ["ask", "probe-done", "work-trail", "worker-result"] as const) {
			assert.deepEqual(resolveSettledDisclosure({ kind }), { defaultOpen: false, autoFold: false, foldWhen: false });
		}

		// Law 2: Confirmed right answers (both probe and check) stay open until learner's next action; shut on reload
		for (const kind of ["probe", "check"] as const) {
			assert.deepEqual(resolveSettledDisclosure({ kind, correct: true }), {
				defaultOpen: true,
				autoFold: true,
				foldWhen: false,
			});
			assert.deepEqual(resolveSettledDisclosure({ kind, correct: true, isPastExchange: true }), {
				defaultOpen: false,
				autoFold: true,
				foldWhen: true,
			});
			assert.deepEqual(resolveSettledDisclosure({ kind, correct: true, isHistoricalLoad: true }), {
				defaultOpen: false,
				autoFold: true,
				foldWhen: false,
			});
		}

		// Law 1: Wrong / unsure probe & check, plus predict, explain, recall NEVER auto-fold mid-sitting; shut on reload
		for (const input of [
			{ kind: "probe" as const, correct: false },
			{ kind: "probe" as const, correct: false, dontKnow: true },
			{ kind: "check" as const, correct: false },
			{ kind: "check" as const, correct: false, dontKnow: true },
			{ kind: "predict" as const, correct: true },
			{ kind: "explain" as const },
			{ kind: "recall" as const },
		]) {
			assert.deepEqual(resolveSettledDisclosure({ ...input, isPastExchange: false }), {
				defaultOpen: true,
				autoFold: false,
				foldWhen: false,
			});
			assert.deepEqual(resolveSettledDisclosure({ ...input, isPastExchange: true }), {
				defaultOpen: true,
				autoFold: false,
				foldWhen: false,
			});
			assert.deepEqual(resolveSettledDisclosure({ ...input, isHistoricalLoad: true }), {
				defaultOpen: false,
				autoFold: false,
				foldWhen: false,
			});
		}

		// ConcludeCard: open during active pause (even on reload!), folds when Problem N+1 starts
		assert.deepEqual(resolveSettledDisclosure({ kind: "conclude", isPastExchange: false, isHistoricalLoad: true }), {
			defaultOpen: true,
			autoFold: true,
			foldWhen: false,
		});
		assert.deepEqual(resolveSettledDisclosure({ kind: "conclude", isPastExchange: true }), {
			defaultOpen: false,
			autoFold: true,
			foldWhen: true,
		});
	});

	it("computePastExchangeKeys advances ONLY on learner actions — never on background agent activity", () => {
		const checkStillCurrent: LhViewMessage[] = [
			{
				id: "a1",
				role: "assistant",
				parts: [
					{ type: "tool-quiz", toolCallId: "q_check", state: "output-available", input: {}, output: {} },
					{ type: "text", text: "Here is why Mercury is closest." },
				],
			},
		];
		assert.equal(computePastExchangeKeys(checkStillCurrent).has("q_check"), false, "teacher follow-up prose must not fold check");

		// A new pending probe/quiz arriving in the dock or plan_init running must NEVER auto-fold the prior probe
		const agentActingAfterProbe: LhViewMessage[] = [
			{
				id: "a1",
				role: "assistant",
				parts: [
					{ type: "tool-probe", toolCallId: "p1", state: "output-available", input: {}, output: {} },
					{ type: "tool-probe", toolCallId: "p2", state: "input-available", input: {} },
				],
			},
		];
		assert.equal(computePastExchangeKeys(agentActingAfterProbe).has("p1"), false, "pending next probe arriving must not fold prior probe");

		const agentMappingAfterProbe: LhViewMessage[] = [
			{
				id: "a1",
				role: "assistant",
				parts: [
					{ type: "tool-probe", toolCallId: "p2", state: "output-available", input: {}, output: {} },
					{ type: "tool-probe_done", toolCallId: "pd1", state: "output-available", input: {}, output: { ok: true } },
					{ type: "tool-plan_init", toolCallId: "plan1", state: "output-available", input: {} },
					{ type: "text", text: "Here is our plan." },
				],
			},
		];
		assert.equal(computePastExchangeKeys(agentMappingAfterProbe).has("p2"), false, "probe_done and plan_init must not fold prior probe");

		// Once the learner actually answers p2 (output-available) or sends a message, p1 becomes past exchange
		const learnerAnsweredNextProbe: LhViewMessage[] = [
			{
				id: "a1",
				role: "assistant",
				parts: [
					{ type: "tool-probe", toolCallId: "p1", state: "output-available", input: {}, output: {} },
					{ type: "tool-probe", toolCallId: "p2", state: "output-available", input: {}, output: {} },
				],
			},
		];
		assert.equal(computePastExchangeKeys(learnerAnsweredNextProbe).has("p1"), true, "answering p2 marks p1 as past exchange");
		assert.equal(computePastExchangeKeys(learnerAnsweredNextProbe).has("p2"), false, "p2 itself is still the active exchange");

		const checkAfterReply: LhViewMessage[] = [
			...checkStillCurrent,
			{ id: "u1", role: "user", parts: [{ type: "text", text: "Makes sense, continue." }] },
		];
		assert.equal(computePastExchangeKeys(checkAfterReply).has("q_check"), true, "learner reply marks check as past exchange");

		const practicePause: LhViewMessage[] = [
			{
				id: "a1",
				role: "assistant",
				parts: [
					{ type: "tool-problem", toolCallId: "prob1", state: "output-available", input: {} },
					{ type: "tool-conclude", toolCallId: "conc1", state: "output-available", input: {} },
				],
			},
		];
		assert.equal(computePastExchangeKeys(practicePause).has("conc1"), false, "active pause keeps conclude open");

		const practiceNext: LhViewMessage[] = [
			...practicePause,
			{ id: "u_next", role: "user", parts: [{ type: "data-practice-next", data: {} }] },
		];
		assert.equal(computePastExchangeKeys(practiceNext).has("conc1"), true, "next problem folds prior conclude");
		assert.equal(settledPartKey({ type: "tool-quiz", toolCallId: "t9" }, 0, 1), "t9");
	});
});

describe("Fold, AnsweredCard, ConcludeCard & ProbeDoneCard — smooth board physics", () => {
	it("Fold uses smooth CSS Grid interpolation, inert when folded, overflow-anchor:none, and manual click overrides foldWhen", async () => {
		const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
		const globals = { window, document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true };
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		Object.assign(globalThis, globals);
		const root = createRoot(document.querySelector("#root")!);
		try {
			await act(async () => {
				root.render(<Fold testId="f" summary="Question stem" defaultOpen foldWhen={false}><button type="button">Inside</button></Fold>);
			});
			const wrap = document.querySelector('[data-testid="f"]')!;
			assert.equal(wrap.getAttribute("data-fold"), "open");
			assert.ok(wrap.className.includes("[overflow-anchor:none]"));
			const body = wrap.querySelector('[data-fold-body]')!;
			assert.ok(body.className.includes("grid-rows-[1fr]"));
			assert.ok(body.className.includes("duration-[var(--lh-dur-open)]"));
			assert.equal(body.firstElementChild?.hasAttribute("inert"), false);

			// Event-driven foldWhen closes automatically before any manual click
			await act(async () => {
				root.render(<Fold testId="f" summary="Question stem" defaultOpen foldWhen={true}><button type="button">Inside</button></Fold>);
			});
			assert.equal(wrap.getAttribute("data-fold"), "folded");
			assert.ok(body.className.includes("grid-rows-[0fr]"));
			assert.ok(body.className.includes("duration-[var(--lh-dur-close)]"));
			assert.equal(body.firstElementChild?.hasAttribute("inert"), true);

			// Manual click re-opens and locks against future foldWhen updates
			const summaryBtn = wrap.querySelector<HTMLButtonElement>("[data-fold-summary]")!;
			await act(async () => { summaryBtn.click(); });
			assert.equal(wrap.getAttribute("data-fold"), "open");
			await act(async () => {
				root.render(<Fold testId="f" summary="Question stem" defaultOpen={false} foldWhen={true}><button type="button">Inside</button></Fold>);
			});
			assert.equal(wrap.getAttribute("data-fold"), "open", "manual click overrides event-driven foldWhen");
		} finally {
			await act(async () => root.unmount());
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("Fold lazyBody defers mounting heavy children until first expand and keeps them mounted after closing", async () => {
		const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
		const globals = { window, document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true };
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		Object.assign(globalThis, globals);
		const root = createRoot(document.querySelector("#root")!);
		try {
			await act(async () => {
				root.render(
					<Fold testId="lazy-f" summary="Historical stem" defaultOpen={false} lazyBody>
						<div data-testid="heavy-inner">Heavy math</div>
					</Fold>,
				);
			});
			const wrap = document.querySelector('[data-testid="lazy-f"]')!;
			assert.equal(wrap.getAttribute("data-fold"), "folded");
			assert.equal(wrap.querySelector('[data-testid="heavy-inner"]'), null, "body stays unmounted while cold-folded");
			assert.equal(wrap.querySelector('[data-fold-body]')?.firstElementChild?.hasAttribute("inert"), true);

			// First expand mounts the body
			const btn = wrap.querySelector<HTMLButtonElement>("[data-fold-summary]")!;
			await act(async () => { btn.click(); });
			assert.equal(wrap.getAttribute("data-fold"), "open");
			assert.ok(wrap.querySelector('[data-testid="heavy-inner"]'), "body mounts on first expand");

			// Re-folding keeps body mounted so close/reopen transition stays smooth
			await act(async () => { btn.click(); });
			assert.equal(wrap.getAttribute("data-fold"), "folded");
			assert.ok(wrap.querySelector('[data-testid="heavy-inner"]'), "body remains mounted after first open");
		} finally {
			await act(async () => root.unmount());
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("AnsweredCard keeps wrong answers open live with distilled single verdict header, shows stem in shut-peek, and starts folded on historical load", () => {
		const wrong = buildAnswer(quizQD(), { values: ["Venus"] });
		const liveHtml = renderToStaticMarkup(<AnsweredCard answer={wrong} />);
		assert.match(liveHtml, /data-fold="open"/);
		assert.match(liveHtml, /data-testid="answered-verdict-header"/);
		assert.match(liveHtml, /data-verdict="not-yet"/);
		assert.match(liveHtml, /Which planet is closest to the sun\?/);
		// Outer Fold mark is hidden while open so the verdict mark renders ONCE (no double mark)
		const outerSummary = liveHtml.split("data-fold-body")[0] ?? "";
		assert.doesNotMatch(outerSummary, /data-teacher-mark=/, "outer fold summary hides duplicate mark while open");
		// `<- look here` appears ONLY in the right-hand trailing slot of the correct option row
		assert.match(liveHtml, /data-teacher-mark="look-here"/);
		assert.doesNotMatch(liveHtml, /color-mix\(in_oklab,var\(--miss\)/, "no colored alert-banner fill on plain --board-raised");

		const historicalHtml = renderToStaticMarkup(<AnsweredCard answer={wrong} isHistoricalLoad />);
		assert.match(historicalHtml, /data-fold="folded"/);
		assert.match(historicalHtml, /data-testid="fold-question-stem"/);
		assert.match(historicalHtml, /inert=""/);

		// Free-form Recall / Explain: unified distilled verdict header + hairline-separated key (no nested box)
		const recallAnswer = buildAnswer(
			{
				id: "r1",
				kind: "explain",
				question: "Why does Dijkstra fail with negative edge weights?",
				mode: "text",
				options: [],
				committedAnswer: "Settled vertices can still receive a shorter path via a later negative edge.",
				createdAt: new Date().toISOString(),
			},
			{ text: "Greedy settlement assumes distances never shrink." },
			"recall",
		);
		const recallHtml = renderToStaticMarkup(<AnsweredCard answer={recallAnswer} />);
		assert.match(recallHtml, /data-fold="open"/);
		assert.match(recallHtml, /data-verdict="compare"/);
		assert.match(recallHtml, /Compare with the key/);
		assert.match(recallHtml, /Your answer/);
		assert.match(recallHtml, /data-testid="answered-committed-key"/);
		assert.match(recallHtml, /The answer/);
		assert.doesNotMatch(recallHtml, /bg-\[var\(--board-deep\)\]/, "no nested card-inside-card for committed key");

		const askAnswer = buildAnswer(
			{
				id: "a1",
				kind: "ask",
				question: "What pace feels right?",
				mode: "single-select",
				options: normalizeOptions([{ label: "Brisk" }, { label: "Steady" }]),
				createdAt: new Date().toISOString(),
			},
			{ values: ["Steady"] },
		);
		const askHtml = renderToStaticMarkup(<AnsweredCard answer={askAnswer} />);
		assert.match(askHtml, /data-fold="folded"/, "ask records settle compactly right away");
		assert.match(askHtml, /What pace feels right\?/);
		assert.match(askHtml, /lucide-arrow-right/);
		assert.match(askHtml, /Steady/);
	});

	it("ConcludeCard opens expanded during active pause, folds when past exchange, and includes problem title in shut-peek", () => {
		const part = {
			type: "tool-conclude",
			state: "output-available",
			toolCallId: "c1",
			input: { outcome: "solved", verdict: "Clean invariant argument." },
			problemInput: { title: "Parity of domino tilings", statement: "Prove it." },
			reveal: "Color the board like a chessboard.",
		};
		const activeHtml = renderWithInteractionLayers(<ConcludeCard part={part} isPastExchange={false} />);
		assert.match(activeHtml, /data-fold="open"/);
		assert.match(activeHtml, /data-testid="conclude-problem-title"/);
		assert.match(activeHtml, /Parity of domino tilings/);

		const pastHtml = renderWithInteractionLayers(<ConcludeCard part={part} isPastExchange={true} />);
		assert.match(pastHtml, /data-fold="folded"/);
		assert.match(pastHtml, /inert=""/);
	});

	it("ProbeDoneCard renders as a calm classroom Fold milestone shut by default", () => {
		const html = renderToStaticMarkup(
			<ProbeDoneCard
				part={{
					state: "output-available",
					input: {
						assessment: {
							strands: [
								{ strand: "Invariants", assessment: "Solid floor." },
								{ strand: "Induction", assessment: "Needs practice." },
							],
							summary: "Start from induction.",
						},
					},
					output: { ok: true },
				}}
			/>,
		);
		assert.match(html, /data-testid="probe-done-card"/);
		assert.match(html, /data-fold="folded"/);
		assert.match(html, /Where you stand/);
		assert.match(html, /2 strands mapped/);
		assert.match(html, /inert=""/);
	});
});

describe("Active Dock — manual Tuck button, upward chevron, and dirty-draft Resume indicator", () => {
	it("QuestionDockBar and PracticeDock bar use ChevronUpIcon and switch to Resume with --ink dot when dirty", () => {
		const cleanBar = renderToStaticMarkup(
			<QuestionDockBar toolName="quiz" question="What is $2+2$?" onExpand={() => {}} />,
		);
		assert.match(cleanBar, /lucide-chevron-up/);
		assert.doesNotMatch(cleanBar, /lucide-arrow-down/);
		assert.match(cleanBar, /Answer/);
		assert.doesNotMatch(cleanBar, /dock-draft-dot/);

		const dirtyBar = renderToStaticMarkup(
			<QuestionDockBar toolName="quiz" question="What is $2+2$?" hasDraft onExpand={() => {}} />,
		);
		assert.match(dirtyBar, /dock-draft-dot/);
		assert.match(dirtyBar, /Resume/);
		assert.match(dirtyBar, /lucide-chevron-up/);

		const dirtyPractice = renderWithInteractionLayers(
			<PracticeDock
				problemCallId="p1"
				input={{ statement: "Prove the claim." }}
				expanded={false}
				hasDraft
				onExpand={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(dirtyPractice, /dock-draft-dot/);
		assert.match(dirtyPractice, /Resume/);
		assert.match(dirtyPractice, /lucide-chevron-up/);
		assert.doesNotMatch(dirtyPractice, /lucide-arrow-down/);
	});

	it("open QuestionDock and PracticeDock render the manual Tuck chevron button when onTuck is supplied", () => {
		const qHtml = renderWithInteractionLayers(
			<QuestionDock
				toolName="quiz"
				toolCallId="q1"
				input={{ question: "Which?", options: [{ label: "A" }, { label: "B" }], correctAnswer: "A", explanation: "A." }}
				expanded
				onExpand={() => {}}
				onTuck={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(qHtml, /data-testid="dock-tuck-button"/);
		assert.match(qHtml, /aria-label="Peek at board"/);
		assert.match(qHtml, /lucide-chevron-down/);
		assert.doesNotMatch(qHtml, /probe-verdict-receipt/, "Question N+1 carries zero previous-question baggage");

		const pHtml = renderWithInteractionLayers(
			<PracticeDock
				problemCallId="p1"
				input={{ statement: "Solve it." }}
				expanded
				onExpand={() => {}}
				onTuck={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(pHtml, /data-testid="dock-tuck-button"/);
		assert.match(pHtml, /aria-label="Peek at board"/);
		assert.match(pHtml, /lucide-chevron-down/);
	});

	it("tucked QuestionDockBar invites 'Next question' with Enter hint after a settled answer, and live AnsweredCard animates its chalk mark once", () => {
		const nextBar = renderToStaticMarkup(
			<QuestionDockBar toolName="quiz" question="Next check?" actionLabel="Next question" onExpand={() => {}} />,
		);
		assert.match(nextBar, /Next question/);
		assert.match(nextBar, /<kbd[^>]*>Enter<\/kbd>/);
		assert.match(nextBar, /lucide-chevron-up/);

		const liveAnswer = renderToStaticMarkup(<AnsweredCard answer={buildAnswer(quizQD(), { values: ["Mercury"], confidence: 80 })} />);
		assert.match(liveAnswer, /data-testid="answered-verdict-header"/);
		assert.match(liveAnswer, /Right · 80%/);
		assert.match(liveAnswer, /lh-mark-draw/, "newly settled live mark animates in");

		const historicalAnswer = renderToStaticMarkup(
			<AnsweredCard answer={buildAnswer(quizQD(), { values: ["Mercury"], confidence: 80 })} isHistoricalLoad />,
		);
		assert.doesNotMatch(historicalAnswer, /lh-mark-draw/, "historical loaded marks never replay draw animation");
	});
});
