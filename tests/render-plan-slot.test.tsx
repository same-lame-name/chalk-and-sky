/**
 * Item 5 render pins — corner PlanSlot, narrow PlanOneLine, PlanChip, and PlanPopup legend/roles.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { planCornerModel, PlanOneLine, PlanSlot } from "../components/board/plan-slot.tsx";
import { PlanPopup, type PopupMessage } from "../components/plan-block.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import type { PlanTree } from "../src/core/contracts.ts";

const TREE: PlanTree = {
	nodes: [
		{ id: "s1", title: "Mastery is never seen" },
		{ id: "s2", title: "Evidence is noisy" },
		{ id: "s3", title: "Predict, then correct" },
		{ id: "s4", title: "The full recursion" },
		{ id: "s5", title: "Why one number is enough" },
	],
	edges: [
		{ from: "s1", to: "s2" },
		{ from: "s2", to: "s3" },
		{ from: "s3", to: "s4" },
		{ from: "s4", to: "s5" },
	],
	version: 1,
};

const MESSAGES: PopupMessage[] = [
	{ parts: [{ type: "tool-plan_init", state: "output-available", output: { ok: true, tree: TREE } }] },
	{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "s1" }, output: { correct: true } }] },
	{ parts: [{ type: "tool-quiz", state: "output-available", input: { nodeId: "s2" }, output: { correct: true } }] },
	{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "s3" } }] },
];

describe("planCornerModel & PlanSlot (Item 5)", () => {
	it("returns null without a plan tree", () => {
		assert.equal(planCornerModel([]), null);
		assert.equal(renderToStaticMarkup(<PlanSlot messages={[]} alwaysVisible />), "");
		assert.equal(renderToStaticMarkup(<PlanOneLine messages={[]} />), "");
	});

	it("partitions visited / current / upcoming in topological order", () => {
		const model = planCornerModel(MESSAGES);
		assert.ok(model);
		assert.deepEqual(model.visited.map((n) => n.id), ["s1", "s2"]);
		assert.equal(model.current?.id, "s3");
		assert.equal(model.currentIndex, 3);
		assert.equal(model.total, 5);
		assert.deepEqual(model.upcoming.map((n) => n.id), ["s4", "s5"]);
	});

	it("renders expandable visited row (dot, never tick), current step in ink, upcoming rows, sketching aside, step action buttons, and no percentages", () => {
		const html = renderToStaticMarkup(
			<PlanSlot
				messages={MESSAGES}
				alwaysVisible
				sketchingIds={new Set(["s4"])}
				onJumpToStep={() => {}}
				onSteerStep={() => {}}
			/>,
		);
		assert.ok(html.includes("Today&#x27;s plan") || html.includes(VOICE.plan.title));
		// LP4: 1-2 visited steps render inline on the rail (collapsible toggle kicks in at >= 3).
		assert.ok(!html.includes('data-testid="plan-visited-toggle"'));
		assert.ok(html.includes("Mastery is never seen"));
		assert.ok(html.includes("Evidence is noisy"));
		assert.ok(html.includes('data-teacher-mark="plan-visited"'));
		assert.ok(!/data-teacher-mark="tick"|✓|✔/.test(html), "visited step uses dot, never a tick");
		assert.ok(html.includes('aria-current="step"'));
		assert.ok(html.includes("Predict, then correct"));
		assert.ok(html.includes(VOICE.plan.youAreHere));
		assert.ok(html.includes('data-teacher-mark="plan-current"'));
		assert.ok(html.includes("The full recursion"));
		assert.ok(html.includes("Why one number is enough"));
		assert.ok(html.includes("sketching a figure"));
		assert.ok(html.includes('data-teacher-mark="plan-upcoming"'));
		const visibleText = html.replace(/<[^>]+>/g, " ");
		assert.ok(!/\d+%/.test(visibleText), "no mastery percentages anywhere");
	});

	it("renders PlanOneLine with Step N of M and zero percentages", () => {
		const oneLine = renderToStaticMarkup(<PlanOneLine messages={MESSAGES} />);
		assert.ok(oneLine.includes("Step 3 of 5"));
		assert.ok(oneLine.includes("Predict, then correct"));
		assert.ok(oneLine.includes('data-teacher-mark="plan-current"'));
		assert.ok(!/\d+%/.test(oneLine.replace(/<[^>]+>/g, " ")));
	});

	it("accepts steerAvailability without breaking resting calm", () => {
		const blockedHtml = renderToStaticMarkup(
			<PlanSlot
				messages={MESSAGES}
				alwaysVisible
				onJumpToStep={() => {}}
				onSteerStep={() => {}}
				steerAvailability={{ allowed: false, reason: VOICE.plan.steerBlockedQuestion }}
			/>,
		);
		assert.ok(blockedHtml.includes("Predict, then correct"));
		assert.ok(blockedHtml.includes("Generalizing") || blockedHtml.includes("The full recursion"));
	});

	it("renders PlanPopup with Today's plan header, TeacherMark legend, and role tokens", () => {
		const popup = renderToStaticMarkup(<PlanPopup messages={MESSAGES} onClose={() => {}} />);
		assert.ok(popup.includes("Today&#x27;s plan") || popup.includes(VOICE.plan.title));
		assert.ok(popup.includes('data-testid="plan-legend"'));
		assert.ok(popup.includes('data-teacher-mark="plan-visited"'));
		assert.ok(popup.includes('data-teacher-mark="plan-current"'));
		assert.ok(popup.includes('data-teacher-mark="plan-upcoming"'));
		assert.ok(popup.includes(VOICE.plan.visited));
		assert.ok(popup.includes(VOICE.plan.current));
		assert.ok(popup.includes(VOICE.plan.upcoming));
		assert.ok(popup.includes("fill-[var(--ink-wash)]"), "uses role tokens on current node");
	});
});
