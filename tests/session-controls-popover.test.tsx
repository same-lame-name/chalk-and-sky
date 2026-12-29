import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";
import {
	formatSessionPillLabel,
	humanSideWorkCopy,
	SessionControlsPopover,
	SideWorkPill,
} from "../components/session-controls-popover.tsx";
import {
	DevLiveAcpStrip,
	DevSessionTelemetryBar,
	DevTurnTrace,
	redactSpoilerFields,
} from "../components/dev-turn-trace.tsx";
import { RoomRail } from "../components/room-rail.tsx";
import type { ActivityFeed } from "../components/activity-dock.tsx";
import type { LhViewMessage } from "../src/core/index.ts";

describe("formatSessionPillLabel & SessionControlsPopover (Iteration 4)", () => {
	it("formats calm human model names in Classroom mode and raw Model · effort in Developer mode (Q2)", () => {
		assert.equal(formatSessionPillLabel("anthropic/claude-sonnet-4", "high"), "Claude Sonnet 4");
		assert.equal(formatSessionPillLabel("deepseek/deepseek-flash", "max"), "DeepSeek Flash");
		assert.equal(formatSessionPillLabel("gemini-2.5-pro", "xhigh"), "Gemini 2.5 Pro");
		assert.equal(formatSessionPillLabel("gpt-5", "minimal"), "GPT-5");
		assert.equal(formatSessionPillLabel("gpt-5", undefined), "GPT-5");
		assert.equal(formatSessionPillLabel(undefined, undefined), "Choose teacher");

		assert.equal(
			formatSessionPillLabel("anthropic/claude-sonnet-4", "high", { developerMode: true }),
			"claude-sonnet-4 · high",
		);
		assert.equal(
			formatSessionPillLabel("gemini-2.5-pro", "xhigh", { developerMode: true }),
			"gemini-2.5-pro · xhigh",
		);
		assert.equal(
			formatSessionPillLabel("gpt-5", "minimal", { developerMode: true }),
			"gpt-5 · minimal",
		);
		assert.equal(
			formatSessionPillLabel("gpt-5", undefined, { developerMode: true }),
			"gpt-5",
		);
	});

	it("renders Model & Thinking and Room memory without dev-speak or duplicated Sky controls", () => {
		const html = renderWithInteractionLayers(
			<SessionControlsPopover
				chatId="chat_1"
				kind="teach"
				defaultOpen
				initialModelSummary={{ modelId: "claude-sonnet-4", level: "high" }}
				initialGraphRead={{ enabled: true, chunkTokens: 8192 }}
				initialCoverage={{
					totalMessages: 12,
					coveredCount: 8,
					uncoveredCount: 4,
					coveredTokens: 4000,
					uncoveredTokens: 1800,
					running: false,
					lastFoldedAt: null,
				}}
				contextTokens={42_000}
				cliContextWindow={{ model: "claude-code:claude-sonnet-4", tokens: 200_000 }}
				turns={[]}
			/>,
		);
		assert.match(html, /data-testid="session-controls-trigger"/);
		assert.match(html, /Claude Sonnet 4/);
		assert.doesNotMatch(html, /claude-sonnet-4 · high/);
		assert.match(html, /data-testid="session-controls-popover"/);
		assert.match(html, /Teacher &amp; thinking/);
		assert.match(html, /data-testid="model-control"/);
		assert.doesNotMatch(html, /data-testid="session-sky-section"/);
		assert.match(html, /data-testid="session-more-details-toggle"/);
		assert.doesNotMatch(html, /Backstage|uncoveredTokens|chunkTokens|sub-agent/i);
	});

	it("keeps Sky charting out of the Model dropdown across both Teaching and Practice rooms", () => {
		const teach = renderWithInteractionLayers(
			<SessionControlsPopover
				chatId="chat_1"
				kind="teach"
				defaultOpen
				initialGraphRead={{ enabled: true, chunkTokens: 8192 }}
				initialCoverage={{
					totalMessages: 8,
					coveredCount: 8,
					uncoveredCount: 0,
					coveredTokens: 4000,
					uncoveredTokens: 0,
					running: false,
					lastFoldedAt: null,
				}}
			/>,
		);
		assert.doesNotMatch(teach, /session-sky-section|session-add-to-sky/);

		const practice = renderWithInteractionLayers(
			<SessionControlsPopover chatId="chat_p" kind="practice" defaultOpen />,
		);
		assert.doesNotMatch(practice, /session-sky-section/);
	});
});

describe("SideWorkPill — human background progress & inline Stop", () => {
	it("renders nothing when no background workers or extractions are running", () => {
		const html = renderWithInteractionLayers(
			<SideWorkPill feed={{ jobs: [], pluginWorkers: [], extractions: [] }} />,
		);
		assert.equal(html, "");
	});

	it("renders calm human pill + popover with Stop button per active item and sanitizes raw machinery", () => {
		const now = Date.now();
		const feed: ActivityFeed = {
			jobs: [
				{
					id: "job_raw_999",
					chatId: "chat_1",
					toolCallId: "t1",
					kind: "demo",
					status: "running",
					title: "Damped oscillator",
					activity: '{"raw":"json"}',
					createdAt: new Date(now - 18_000).toISOString(),
					updatedAt: new Date(now).toISOString(),
					contextLimit: null,
				},
			],
			pluginWorkers: [],
			extractions: [
				{
					id: "ext_1",
					chatId: "chat_1",
					title: "Pythagoras",
					phase: "extracting",
					startedAt: now - 5_000,
				},
			],
		};
		const html = renderWithInteractionLayers(<SideWorkPill feed={feed} defaultOpen />);
		assert.match(html, /data-testid="side-work-pill"/);
		assert.match(html, /data-testid="braille-spinner"/);
		assert.match(html, /2 working on the side/);
		assert.match(html, /data-testid="side-work-popover"/);
		assert.match(html, /Building demo · Damped oscillator/);
		assert.match(html, /Adding “Pythagoras” to your Sky/);
		assert.equal((html.match(/data-testid="side-work-stop"/g) ?? []).length, 2);
		assert.doesNotMatch(html, /job_raw_999|\{"raw":"json"\}/, "never leaks raw job IDs or JSON");

		const singleCopy = humanSideWorkCopy({
			id: "e1",
			process: "extraction",
			phase: "auditing",
			title: "Bayes",
			startedAt: now,
			cost: null,
			context: null,
			activity: "",
		});
		assert.equal(singleCopy.pill, "Updating your Sky");
		assert.match(html, /bg-\[color-mix\(in_oklab,var\(--ink\)_14%,var\(--board-raised\)\)\]/);

		const filtered = renderWithInteractionLayers(
			<SideWorkPill feed={feed} excludeProcesses={["extraction"]} defaultOpen />,
		);
		assert.match(filtered, /Building demo/);
		assert.doesNotMatch(filtered, /Adding “Pythagoras” to your Sky/);
		assert.equal((filtered.match(/data-testid="side-work-stop"/g) ?? []).length, 1);

		const extractionOnly: ActivityFeed = { jobs: [], pluginWorkers: [], extractions: feed.extractions };
		assert.equal(
			renderWithInteractionLayers(<SideWorkPill feed={extractionOnly} excludeProcesses={["extraction"]} />),
			"",
		);
	});
});

describe("On-canvas Developer Mode traces & retired Backstage door", () => {
	const sampleMsg: LhViewMessage = {
		id: "msg_a1",
		role: "assistant",
		parts: [
			{ type: "reasoning", text: "Let's test whether they know the invariant." },
			{
				type: "tool-quiz",
				toolCallId: "q_sealed",
				state: "input-available",
				input: {
					question: "Which holds?",
					correctAnswer: "Option A",
					explanation: "Because of parity.",
				},
			},
			{
				type: "tool-conclude",
				toolCallId: "c_done",
				state: "output-available",
				input: { outcome: "solvedWithHints", rung: "R2", missClass: "cue", retest: false },
				problemInput: { mode: "recall", target: ["n_1"] },
			},
		],
	};

	it("returns nothing when Developer Mode is OFF (default classroom)", () => {
		assert.equal(
			renderWithInteractionLayers(
				<DevSessionTelemetryBar
					chatId="c1"
					kind="teach"
					phase="teach"
					turns={[]}
					contextTokens={12_000}
					cliContextWindow={null}
					activeJobsCount={0}
				/>,
			),
			"",
		);
		assert.equal(renderWithInteractionLayers(<DevTurnTrace message={sampleMsg} turnNumber={1} />), "");
		assert.equal(
			renderWithInteractionLayers(
				<DevLiveAcpStrip
					activities={[{ chatId: "c1", id: "a1", kind: "read", name: "read_file", path: "sol.cpp", status: "running" }]}
				/>,
			),
			"",
		);
	});

	it("lays open real telemetry, tool details, practice metadata, and masks active spoilers when Developer Mode is ON", () => {
		const bar = renderWithInteractionLayers(
			<DevSessionTelemetryBar
				chatId="chat_dev_1"
				kind="teach"
				phase="teach"
				turns={[
					{
						id: "t1",
						messageId: "msg_a1",
						model: "anthropic:claude-sonnet-4",
						steps: [{ inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }],
						at: new Date().toISOString(),
					},
				]}
				contextTokens={42_000}
				cliContextWindow={null}
				activeJobsCount={1}
				planTree={{
					nodes: [{ id: "n1", title: "Observation update", summary: "Update belief after an observation" }],
					edges: [],
					version: 1,
				}}
				forceShow
				defaultOpen
			/>,
		);
		assert.match(bar, /data-testid="dev-session-telemetry"/);
		assert.match(bar, /data-testid="dev-session-copy-json"/);
		assert.match(bar, /data-testid="dev-session-details-body"/);
		assert.match(bar, /chat_dev_1/);
		assert.match(bar, /ctx 42k/);
		assert.match(bar, /1 active jobs/);
		assert.match(bar, /Per-turn ledger \(1\)/);
		assert.match(bar, /Plan tree \(1 nodes · 0 edges\)/);
		assert.match(bar, /Observation update/);

		const trace = renderWithInteractionLayers(
			<DevTurnTrace
				message={sampleMsg}
				turnNumber={2}
				sealedToolCallIds={new Set(["q_sealed"])}
				forceShow
				defaultOpen
			/>,
		);
		assert.match(trace, /data-testid="dev-turn-trace"/);
		assert.match(trace, /turn #2/);
		assert.match(trace, /data-testid="dev-reveal-spoilers"/);
		assert.match(trace, /\[sealed until answered\]/);
		assert.doesNotMatch(trace, /Option A|Because of parity/, "active prompt spoilers stay masked until Reveal clicked");
		assert.match(trace, /rung: R2/);
		assert.match(trace, /miss: cue/);
		assert.match(trace, /data-testid="dev-turn-copy-json"/);

		const acp = renderWithInteractionLayers(
			<DevLiveAcpStrip
				activities={[{ chatId: "c1", id: "a1", kind: "read", name: "read_file", path: "sol.cpp", status: "running" }]}
				forceShow
			/>,
		);
		assert.match(acp, /data-testid="dev-live-acp"/);
		assert.match(acp, /read:read_file\(sol\.cpp\) · running/);

		assert.deepEqual(redactSpoilerFields({ question: "Q?", correctAnswer: "A", nested: { modelSolution: "S" } }), {
			question: "Q?",
			correctAnswer: "[sealed until answered]",
			nested: { modelSolution: "[sealed until answered]" },
		});
	});

	it("RoomRail no longer renders a Backstage door", () => {
		const html = renderWithInteractionLayers(
			<RoomRail
				pathname="/chat/c1"
				activeSheet={null}
				sessionRoomDoors={[
					{
						id: "arena",
						label: "Arena",
						href: "/plugins/competitive-arena/arena-dashboard",
						active: false,
						onClick: () => {},
					},
				]}
				mode="dark"
				onToggleLessons={() => {}}
				onTogglePractice={() => {}}
				onSettings={() => {}}
				onSwitchLights={() => {}}
			/>,
		);
		assert.doesNotMatch(html, /rail-backstage|Backstage/);
	});
});
