/**
 * Item 4 render pins — Lessons drawer list + Home greeting + MinimalHome role tokens.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { LessonsKindFilter, LessonsList } from "../components/sidebar.tsx";
import { RoomRail } from "../components/room-rail.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { KnowledgeSummary } from "../components/home/minimal-home.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import type { ChatListItem } from "../src/core/index.ts";

const T0 = Date.parse("2026-11-20T20:30:00Z");

const rows: ChatListItem[] = [
	{
		id: "c1",
		title: "Bayesian knowledge tracing",
		kind: "teach",
		createdAt: new Date(T0 - 4 * 3600_000).toISOString(),
		updatedAt: new Date(T0 - 2 * 3600_000).toISOString(),
		messageCount: 6,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
	{
		id: "c2",
		title: "Practice · knowledge tracing",
		kind: "practice",
		createdAt: new Date(T0 - 30 * 3600_000).toISOString(),
		updatedAt: new Date(T0 - 26 * 3600_000).toISOString(),
		messageCount: 4,
		phase: "teach",
		pendingQuestion: false,
		pendingProblem: true,
		busy: false,
		compacting: false,
	},
	{
		id: "c3",
		title: "Lacan and the mirror stage",
		kind: "teach",
		createdAt: new Date(T0 - 10 * 86400_000).toISOString(),
		updatedAt: new Date(T0 - 9 * 86400_000).toISOString(),
		messageCount: 8,
		phase: "teach",
		pendingQuestion: true,
		pendingProblem: false,
		busy: false,
		compacting: false,
	},
];

describe("LessonsList (Item 4)", () => {
	it("groups rows by recency and hides E1/E4 construction stands in classroom view by default", () => {
		const html = renderToStaticMarkup(
			<LessonsList shown={rows} activeId="c1" now={new Date(T0)} onOpen={() => {}} />,
		);
		assert.ok(html.includes(">Today<"));
		assert.ok(html.includes(">This week<"));
		assert.ok(html.includes(">Earlier<"));
		assert.equal((html.match(/data-construction="lessons\.where-we-stopped"/g) ?? []).length, 0);
		assert.equal((html.match(/data-construction="lessons\.auto-title"/g) ?? []).length, 0);
		assert.equal((html.match(/data-testid="session-row"/g) ?? []).length, 3);
	});

	it("kind filter renders Teaching, Practice, optional plugin modes, and All", () => {
		const html = renderToStaticMarkup(
			<LessonsKindFilter value="all" onChange={() => {}} extraModes={[{ id: "arena", label: "Arena" }]} />,
		);
		assert.ok(html.includes("Teaching"));
		assert.ok(html.includes("Practice"));
		assert.ok(html.includes("Arena"));
		assert.ok(html.includes("All"));
	});
});

describe("HomeGreeting (Item 4)", () => {
	it("renders clean returning learner greeting with ink Pick it back up CTA (+ Enter kbd) and no Also open clutter", () => {
		const html = renderToStaticMarkup(
			<HomeGreeting initialRows={rows} nowMs={T0} greetingOverride="Good evening." onStartNew={() => {}} />,
		);
		assert.ok(html.includes("Good evening."));
		assert.ok(html.includes("Bayesian knowledge tracing"));
		assert.ok(html.includes('data-variant="ink"'));
		assert.ok(html.includes(VOICE.home.pickBackUp));
		assert.ok(html.includes("<kbd"));
		assert.ok(!html.includes(VOICE.home.startNew));
		assert.ok(!html.includes(VOICE.home.alsoOpen));
		assert.ok(!html.includes('data-construction="home.plan-position"'));
	});

	it("renders first-run voice when no lessons exist yet", () => {
		const html = renderToStaticMarkup(
			<HomeGreeting initialRows={[]} nowMs={T0} onStartNew={() => {}} />,
		);
		assert.ok(html.includes("Hello. I&#x27;m your teacher.") || html.includes(VOICE.home.firstGreeting));
		assert.ok(html.includes(VOICE.home.firstPrompt));
		assert.ok(!html.includes('data-construction="home.plan-position"'));
	});
});

describe("KnowledgeSummary role tokens", () => {
	it("uses --dust role tokens instead of legacy muted-foreground", () => {
		const html = renderToStaticMarkup(
			<KnowledgeSummary propositions={10} chains={4} teachSessions={2} practiceSessions={1} importedNotes={0} />,
		);
		assert.ok(html.includes("var(--dust)"));
		assert.ok(!html.includes("text-muted-foreground"));
	});
});

describe("RoomRail icons & entry points", () => {
	it("renders all doors cleanly (Home, Lessons, Practice, What you know, Arena, lights, settings) without ambiguous +", () => {
		const noop = () => {};
		const html = renderToStaticMarkup(
			<RoomRail
				pathname="/knowledge"
				activeSheet={null}
				sessionRoomDoors={[
					{
						id: "arena",
						label: "Arena",
						href: "/plugins/competitive-arena/arena-dashboard",
						active: false,
						onClick: noop,
					},
				]}
				mode="dark"
				onToggleLessons={noop}
				onTogglePractice={noop}
				onKnowledge={noop}
				onSettings={noop}
				onSwitchLights={noop}
			/>,
		);
		assert.ok(!html.includes('data-testid="rail-new"'), "ambiguous + rail button retired in MVP1");
		for (const id of [
			'data-testid="rail-lessons"',
			'data-testid="rail-practice"',
			'data-testid="rail-knowledge"',
			'data-testid="rail-arena"',
			'data-testid="rail-lights"',
			'data-testid="rail-settings"',
		]) {
			assert.ok(html.includes(id), `${id} present`);
		}
		assert.ok(html.includes("M11.5 3.5 7 10l5 1.5 4 7.5"), "Your Sky constellation path");
		assert.ok(html.includes('cx="12" cy="5.8"') && html.includes("M4 18.8Q12 16.4 20 18.8"), "Chalk & Sky BrandMark present");
		const knowledgeBtn = html.slice(html.indexOf('aria-label="Your Sky"'), html.indexOf('data-testid="rail-knowledge"') + 60);
		assert.ok(knowledgeBtn.includes('aria-current="page"'), "Your Sky active on /knowledge when sheets closed");
	});
});
