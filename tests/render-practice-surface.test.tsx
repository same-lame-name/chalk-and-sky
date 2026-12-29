/**
 * THE PRACTICE SURFACE — SSR render pins (the render-suite discipline:
 * pure bodies, renderToStaticMarkup, testids). The dock (the active
 * problem replaces the composer: statement above, "Your thinking"
 * field below with ONE Send (Enter sends, Shift+Enter is a newline)),
 * the transcript cards (the
 * problem's compact-expandable statement — commitment NEVER renders;
 * the conclusion's outcome + verdict + reveal; the learner's thinking
 * register cards), and the view projection (the thinking marker's
 * data part; the dismissal's silence).
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { describe, it } from "node:test";

import { PracticeDock } from "../components/practice-dock.tsx";
import { ConcludeCard, EndOfSittingCard, ProblemCard, ThinkingCard, sittingMinutes } from "../components/practice-cards.tsx";
import { GraphContextCard } from "../components/graph-context-card.tsx";
import { newGraphContextMessage } from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import type { ArtifactPartProps } from "../src/core";
import {
	newThinkingMessage,
	PRACTICE_PROBLEM_TOOL,
	type LhMessage,
} from "../src/core/native-messages.ts";

const part = (over: Partial<ArtifactPartProps["part"]>): ArtifactPartProps["part"] => ({
	type: "tool-problem",
	state: "input-available",
	toolCallId: "call_p1",
	...over,
});

// ── the dock ─────────────────────────────────────────────────────────────────

describe("PracticeDock", () => {
	it("expanded: statement renders, the two lanes sit in the thinking field", () => {
		const html = renderToStaticMarkup(
			<PracticeDock
				problemCallId="call_p1"
				input={{ statement: "Show that the sum is even." }}
				expanded={true}
				onExpand={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(html, /Show that the sum is even\./);
		// Item 3 Practice patch uses VOICE.practice.framingRecall + VOICE.question.yourAnswer + Hand back the chalk Enter.
		assert.match(html, /Recall, in your own words/);
		// The measured column cap (the old fixed 40vh is only the fallback).
		assert.match(html, /--dock-max-h/);
		assert.match(html, /your answer/);
		assert.match(html, /Hand back the chalk/);
		assert.ok(!html.includes("<kbd"), "LP2: disabled submit omits Enter kbd chip until actionable");
		assert.match(html, /data-testid="practice-send"/);
		assert.ok(!html.includes("practice-nudge") && !html.includes("practice-commit"), "the two-lane buttons are gone");
		// The buttons carry their lane in the disabled gate; both start
		// disabled (empty field).
		assert.match(html, /disabled/);
	});

	it("collapsed: the slim bar carries the statement excerpt", () => {
		const html = renderToStaticMarkup(
			<PracticeDock
				problemCallId="call_p1"
				input={{ statement: "Show that the sum is even." }}
				expanded={false}
				onExpand={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(html, /data-testid="practice-dock-bar"/);
		assert.match(html, /Show that the sum is even\./);
	});

	it("statementOnBoard: suppresses duplicate header when unobstructed and never echoes full statement prose", () => {
		const headingHtml = renderToStaticMarkup(
			<PracticeDock
				problemCallId="call_p2"
				input={{ statement: "## One Day of Car Fuel\n\nNo tables, no calculator. Estimate litres burned." }}
				expanded={true}
				statementOnBoard
				onExpand={() => {}}
				onTuck={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.match(headingHtml, /data-testid="practice-dock-compact-header"/);
		assert.doesNotMatch(headingHtml, /No tables, no calculator/, "compact dock header never duplicates body prose");

		const untitledHtml = renderToStaticMarkup(
			<PracticeDock
				problemCallId="call_p3"
				input={{ statement: "Estimate how many piano tuners live in Chicago." }}
				expanded={true}
				statementOnBoard
				onExpand={() => {}}
				onSubmit={() => {}}
			/>,
		);
		assert.doesNotMatch(untitledHtml, /data-testid="practice-dock-compact-header"/, "unobstructed dock without controls omits redundant header");
		assert.doesNotMatch(untitledHtml, /Estimate how many piano tuners/, "untitled problem never dumps statement into compact header");

		const concludeHtml = renderToStaticMarkup(
			<ConcludeCard
				part={part({
					type: "tool-conclude",
					input: { outcome: "solved", verdict: "Order of magnitude nailed." },
					problemInput: { statement: "## **One Day of Car Fuel**\n\nNo tables, no calculator." },
					reveal: "Around 3e9 litres.",
				})}
			/>,
		);
		assert.match(concludeHtml, /One Day of Car Fuel/);
		assert.doesNotMatch(concludeHtml, /## \*\*One Day of Car Fuel/, "ConcludeCard resolves leading Markdown heading cleanly");
	});
});

// ── the transcript cards ─────────────────────────────────────────────────────

describe("the practice transcript cards", () => {
	it("ProblemCard: ALWAYS OPEN, the 'Problem' eyebrow + the statement — the commitment NEVER renders", () => {
		const html = renderToStaticMarkup(
			<ProblemCard
				part={part({
					input: {
						statement: "Prove the parity claim.",
						mode: "recall",
						modelSolution: "Pair them.",
					},
				})}
			/>,
		);
		assert.match(html, /data-testid="problem-card"/);
		assert.match(html, /Recall, in your own words/);
		assert.match(html, /Prove the parity claim\./);
		assert.doesNotMatch(html, /Pair them\./, "the commitment stays hidden");
		// No chevron, no collapsed bar (owner round, 2026-10-05).
		assert.doesNotMatch(html, /lucide-chevron|<button/, "nothing collapsible");
	});

	it("ConcludeCard: the SOLUTION is the hero (the pose's modelSolution via part.reveal); the verdict rides below, low-key", () => {
		const html = renderToStaticMarkup(
			<ConcludeCard
				part={part({
					type: "tool-conclude",
					input: { outcome: "solvedWithHints", verdict: "The pairing came after R2." },
					reveal: "Pair them; each pair is even.",
				})}
			/>,
		);
		assert.match(html, /data-testid="conclude-card"/);
		assert.match(html, /Solved with hints/);
		assert.match(html, /Pair them; each pair is even\./, "the committed solution, verbatim");
		assert.match(html, /conclude-fold/); // the teacher's mark line
		assert.match(html, /Solved/); // the outcome rides the quiz chip
		assert.match(html, /The model solution/); // tucked behind the mark line
		assert.ok(html.indexOf("Solved") < html.indexOf("The model solution"), "mark at the top");
		assert.match(html, /The pairing came after R2\./);
		// VERDICT FIRST (owner round 3): verdict under the heading row, then
		// the divider, then the labeled model solution.
		assert.ok(html.indexOf("The pairing came after R2.") < html.indexOf("Pair them; each pair is even."));
		assert.equal((html.match(/<button/g) ?? []).length, 1, "only the mark line folds the card");
	});

	it("ConcludeCard: legacy records fall back to their own solutionReveal", () => {
		const html = renderToStaticMarkup(
			<ConcludeCard
				part={part({
					type: "tool-conclude",
					input: { outcome: "solved", verdict: "Clean.", solutionReveal: "Pair them; each pair is even." },
				})}
			/>,
		);
		assert.match(html, /Pair them; each pair is even\./);
	});

	it("ConcludeCard keeps technical metadata telemetry out of the classroom card (moved to Backstage)", () => {
		const html = renderToStaticMarkup(
			<ConcludeCard
				part={part({
					type: "tool-conclude",
					input: { outcome: "solvedWithHints", verdict: "v", rung: "R2", missClass: "cue", retest: true },
					problemInput: { mode: "discrimination", target: ["n_abc"] },
					reveal: "The solution.",
				})}
			/>,
		);
		assert.ok(!html.includes('data-testid="metadata-toggle"'), "telemetry moved out of classroom surface to Backstage");
		assert.ok(!html.includes("metadata-box"), "no hidden telemetry box in classroom markup");
		assert.ok(!html.includes("missClass"), "internal classification keys stay in Backstage");
	});

	it("ConcludeCard: no metadata trigger when the calls filled nothing beyond the visible card", () => {
		const html = renderToStaticMarkup(
			<ConcludeCard part={part({ type: "tool-conclude", input: { outcome: "dismissed" } })} />,
		);
		assert.ok(!html.includes("metadata-"), "the dismissal line carries no trigger");
		const legacy = renderToStaticMarkup(
			<ConcludeCard part={part({ type: "tool-conclude", input: { outcome: "solved" }, reveal: "s" })} />,
		);
		assert.ok(!legacy.includes("metadata-"), "empty problemInput + bare outcome: nothing to reveal");
	});

	it("ConcludeCard: the dismissal synthesis is one muted line — no reveal card", () => {
		const html = renderToStaticMarkup(
			<ConcludeCard part={part({ type: "tool-conclude", input: { outcome: "dismissed" } })} />,
		);
		assert.match(html, /Problem set aside\./);
		assert.doesNotMatch(html, /The solution/);
	});

	it("ThinkingCard: one unboxed italic label, expanded arrival", () => {
		const trace = renderToStaticMarkup(<ThinkingCard data={{ problemCallId: "c", commit: false, text: "stuck at step two" }} />);
		assert.match(trace, /your thinking so far/);
		assert.match(trace, /aria-expanded="true"/);
		assert.ok(trace.includes("stuck at step two"), "the text is visible on arrival");
		assert.ok(!trace.includes("bg-card"), "unboxed — no card-color band");
		assert.ok(trace.includes("border-left:2px solid"), "thin 2px ink rule");
		const legacy = renderToStaticMarkup(<ThinkingCard data={{ problemCallId: "c", commit: true, text: "It is 42." }} />);
		assert.match(legacy, /your thinking so far/);
		assert.doesNotMatch(legacy, /Your solution/);
	});
});

// ── the view projection ──────────────────────────────────────────────────────

describe("the practice view projection", () => {
	it("the thinking marker projects as a user-side data part (register in details)", () => {
		const marker = newThinkingMessage("call_p1", "It is 42.");
		const view = projectView([marker as LhMessage]);
		assert.equal(view.length, 1);
		assert.equal(view[0]!.role, "user");
		const dataPart = view[0]!.parts[0]!;
		assert.equal(dataPart.type, "data-practice-thinking");
		assert.deepEqual(dataPart.data, { problemCallId: "call_p1", text: "It is 42." });
	});

	it("the problem pose's ack keeps the part input-available (the dock's mount)", () => {
		// Pose call + ack result (details: null — the placeholder fork).
		const messages = [
			{
				id: "a1",
				role: "assistant",
				content: [{ type: "toolCall", id: "call_p1", name: PRACTICE_PROBLEM_TOOL, arguments: { statement: "S." } }],
			},
			{
				id: "r1",
				role: "toolResult",
				toolCallId: "call_p1",
				toolName: PRACTICE_PROBLEM_TOOL,
				content: [{ type: "text", text: "Problem posed" }],
				details: null,
				isError: false,
			},
		] as unknown as LhMessage[];
		const view = projectView(messages);
		const toolPart = view[0]!.parts.find((p) => p.type === `tool-${PRACTICE_PROBLEM_TOOL}`)!;
		assert.equal(toolPart.state, "input-available");
	});
});

// ── the graph-context card (a session's map pick; collapsed by default) ─────

describe("GraphContextCard", () => {
	it("collapsed: counts only — the statements stay hidden until expanded", () => {
		const html = renderToStaticMarkup(
			<GraphContextCard data={{ propositions: [
				{ id: "n1", name: "Modus ponens", statement: "If P implies Q and P holds, Q holds." },
				{ id: "n2", name: "Soundness", statement: "A valid argument from true premises has a true conclusion." },
			], chains: ["Modus ponens → Soundness"] }} />,
		);
		assert.ok(html.includes('data-testid="graph-context-card"'));
		assert.ok(html.includes("From your Sky"));
		assert.ok(html.includes("2 ideas"));
		assert.ok(html.includes("1 connection"));
		// minimal: the collapsed bar carries NO statement text
		assert.ok(!html.includes("If P implies Q"));
		assert.ok(!html.includes("graph-context-body"));
	});

	it("zero chains: the connection count stays out of the summary", () => {
		const html = renderToStaticMarkup(
			<GraphContextCard data={{ propositions: [{ id: "n1", name: "A", statement: "S." }], chains: [] }} />,
		);
		assert.ok(html.includes("1 idea</span>"));
		assert.ok(!html.includes("connection"));
	});

	it("the marker projects to the card's part (projectView fold)", () => {
		const view = projectView([newGraphContextMessage(
			[{ id: "n1", name: "A", statement: "S." }], [],
		) as unknown as LhMessage]);
		assert.equal((view[0]!.parts[0] as { type: string }).type, "data-graph-context");
	});
});

// ── end of sitting (Item 3) ──────────────────────────────────────────────────

describe("sittingMinutes and EndOfSittingCard (Item 3)", () => {
	it("computes duration from first problem toolCall to last conclude toolCall, or undefined when missing", () => {
		assert.equal(sittingMinutes([]), undefined);
		assert.equal(
			sittingMinutes([
				{ role: "assistant", timestamp: 1_000_000, content: [{ type: "toolCall", name: "problem" }] },
			]),
			undefined,
		);
		assert.equal(
			sittingMinutes([
				{ role: "assistant", timestamp: 1_000_000, content: [{ type: "toolCall", name: "problem" }] },
				{ role: "assistant", timestamp: 1_000_000 + 24 * 60_000, content: [{ type: "toolCall", name: "conclude" }] },
			]),
			24,
		);
	});

	it("renders header with optional minutes, per-problem rows, opt-out E3 stand in classroom, and practice/home actions", () => {
		const parts = [
			{
				type: "tool-conclude",
				input: { outcome: "solved", verdict: "Hidden, noisy, moving. Extra detail." },
				problemInput: { statement: "Knowledge tracing has three load-bearing features." },
			},
			{
				type: "tool-conclude",
				input: { outcome: "movedOn", verdict: "Set aside before you answered." },
				problemInput: { statement: "Slip and guess definitions." },
			},
		];
		const withMins = renderToStaticMarkup(<EndOfSittingCard parts={parts} minutes={24} closingWords="Good sitting." />);
		assert.match(withMins, /Finished sitting · 2 problems · 24 minutes/);
		assert.match(withMins, /Knowledge tracing has three load-bearing features\./);
		assert.match(withMins, /Hidden, noisy, moving\./);
		assert.ok(!withMins.includes("Extra detail."), "verdict row shows first sentence only");
		assert.match(withMins, /Slip and guess definitions\./);
		assert.ok(!withMins.includes("practice.problem-title"), "dev stand hidden by default in classroom view");
		assert.match(withMins, /Good sitting\./);
		assert.ok(withMins.includes('href="/chat/new?mode=practice"'));
		assert.ok(withMins.includes('href="/"'));

		const noMins = renderToStaticMarkup(<EndOfSittingCard parts={parts} />);
		assert.match(noMins, /Finished sitting · 2 problems/);
		assert.ok(!noMins.includes("minutes"), "minutes omitted when not derivable");
	});
});
