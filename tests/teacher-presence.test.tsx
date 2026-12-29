import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	deriveLivePresence,
	TeacherPresence,
} from "../components/teacher-presence.tsx";
import { ToolPartRenderer } from "../components/plugin-renderers.tsx";
import { DispatchCard } from "../components/artifacts/dispatch-card.tsx";
import { JobsContext } from "../components/jobs-context.ts";
import {
	buildTurnTimeline,
	PRESENCE_DEEPEN_MS,
	PRESENCE_ELAPSED_SHOW_MS,
	PRESENCE_STALE_MS,
	type ActivityRunBlock,
	type JobRecord,
	type LhViewMessage,
} from "../src/core/index.ts";

function assistantMsg(parts: LhViewMessage["parts"]): LhViewMessage {
	return { id: "a1", role: "assistant", parts };
}

describe("deriveLivePresence — continuous presence across reasoning, tools, ACP, and prose", () => {
	it("returns null when idle or compacting", () => {
		assert.equal(
			deriveLivePresence({
				status: "ready",
				turnInFlight: false,
				evaluating: false,
				compacting: false,
				kind: "teach",
				phase: "teach",
				messages: [],
				nativeActivities: [],
			}),
			null,
		);
		assert.equal(
			deriveLivePresence({
				status: "submitted",
				turnInFlight: false,
				evaluating: false,
				compacting: true,
				kind: "teach",
				phase: "teach",
				messages: [],
				nativeActivities: [],
			}),
			null,
		);
	});

	it("closes the 10-40s reasoning black hole while streaming reasoning tokens", () => {
		const duringReasoning = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "reasoning", text: "Secret chain of thought...", state: "streaming" }])],
			nativeActivities: [],
		});
		assert.ok(duringReasoning);
		assert.equal(duringReasoning.mode, "thinking");
		assert.equal(duringReasoning.label, "Thinking it through…");

		const deepened = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "reasoning", text: "Still reasoning...", state: "streaming" }])],
			nativeActivities: [],
			elapsedMs: PRESENCE_DEEPEN_MS + 1000,
		});
		assert.equal(deepened?.label, "Taking a moment to work through the details…");

		const stale = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "reasoning", text: "", state: "streaming" }])],
			nativeActivities: [],
			elapsedMs: 35_000,
			staleMs: PRESENCE_STALE_MS + 500,
		});
		assert.equal(stale?.label, "Still waiting on the model…");
	});

	it("shows argument-aware live tool copy during input-streaming and dissolves on visible prose or ready question dock", () => {
		const streamingRead = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [
				assistantMsg([
					{ type: "tool-read", toolCallId: "t1", state: "input-streaming", input: { path: "/Users/me/notes.md" } },
				]),
			],
			nativeActivities: [],
		});
		assert.deepEqual(streamingRead, { mode: "tool", label: "Reading notes.md…", ariaLabel: "Working" });

		const streamingQuiz = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "tool-quiz", toolCallId: "q1", state: "input-streaming", input: {} }])],
			nativeActivities: [],
		});
		assert.equal(streamingQuiz?.label, "Putting together a check…");

		// Once question is ready for the dock, presence dissolves
		const readyQuiz = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "tool-quiz", toolCallId: "q1", state: "input-available", input: {} }])],
			nativeActivities: [],
		});
		assert.equal(readyQuiz, null);

		// Once visible prose streams at the tail, presence dissolves
		const streamingProse = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [
				assistantMsg([
					{ type: "reasoning", text: "Done thinking" },
					{ type: "text", text: "Let's look at why this invariant holds." },
				]),
			],
			nativeActivities: [],
		});
		assert.equal(streamingProse, null);
	});

	it("prioritizes waitingPermission and active native ACP tool calls", () => {
		const acpRunning = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [assistantMsg([{ type: "reasoning", text: "" }])],
			nativeActivities: [
				{ chatId: "c1", id: "n1", kind: "read", path: "solution.cpp", status: "running" },
			],
		});
		assert.deepEqual(acpRunning, { mode: "tool", label: "Reading solution.cpp…", ariaLabel: "Working" });

		const waitingPerm = deriveLivePresence({
			status: "streaming",
			turnInFlight: false,
			evaluating: false,
			compacting: false,
			kind: "teach",
			phase: "teach",
			messages: [],
			nativeActivities: [{ chatId: "c1", id: "n2", kind: "execute", status: "running" }],
			waitingPermission: true,
		});
		assert.deepEqual(waitingPerm, {
			mode: "permission",
			label: "Waiting for your go-ahead…",
			ariaLabel: "Waiting for permission",
		});
	});
});

describe("TeacherPresence, SettledWorkTrail & retired LiveToolCard", () => {
	it("TeacherPresence renders spinner + phrase and shows tabular elapsed whisper only at >= 8s", () => {
		const early = renderToStaticMarkup(
			<TeacherPresence label="Thinking it through…" ariaLabel="Thinking" elapsedMs={3_000} />,
		);
		assert.match(early, /data-testid="teacher-presence"/);
		assert.match(early, /data-testid="braille-spinner"/);
		assert.match(early, /Thinking it through…/);
		assert.doesNotMatch(early, /teacher-presence-elapsed/);

		const later = renderToStaticMarkup(
			<TeacherPresence label="Thinking it through…" ariaLabel="Thinking" elapsedMs={PRESENCE_ELAPSED_SHOW_MS + 4_000} />,
		);
		assert.match(later, /teacher-presence-elapsed/);
		assert.match(later, /12s/);
		// Valid inline HTML & single aria-live region (elapsed + decorative spinner excluded)
		assert.doesNotMatch(later, /<p[\s>]/);
		assert.equal((later.match(/role="status"/g) ?? []).length, 1);
		assert.match(later, /data-testid="teacher-presence-elapsed"[^>]*aria-hidden="true"/);
	});

	it("buildTurnTimeline merges contiguous core lookup runs and never swallows plugin tools", () => {
		const parts: LhViewMessage["parts"] = [
			{ type: "tool-list_sessions", toolCallId: "1", state: "output-available", input: {} },
			{ type: "step-start" },
			{ type: "reasoning", text: "checking notes" },
			{ type: "tool-list_propositions", toolCallId: "2", state: "output-available", input: {} },
			{ type: "tool-read", toolCallId: "3", state: "output-available", input: { path: "/tmp/notes.md" } },
			{ type: "text", text: "Here is what we found." },
			{ type: "tool-grep", toolCallId: "4", state: "output-available", input: { pattern: "invariant" } },
			// Plugin / non-core lookup-named tools must pass through to ToolPartRenderer (exhibit)
			{ type: "tool-web_search", toolCallId: "5", state: "output-available", input: { query: "dp" } },
			{ type: "tool-arena_ladder", toolCallId: "6", state: "output-available", input: {} },
			{
				type: "tool-check_sources",
				toolCallId: "7",
				state: "output-available",
				input: {},
				result: { content: [], details: { jobId: "j9", dispatched: true }, isError: false },
			},
		];
		const blocks = buildTurnTimeline(assistantMsg(parts), { showTeacherThinking: true });
		assert.deepEqual(
			blocks.map((b) => b.type),
			["activity-run", "prose", "activity-run", "exhibit", "exhibit", "exhibit"],
		);
		const firstRun = blocks[0] as ActivityRunBlock;
		assert.deepEqual(firstRun.settledItems, [
			"Checked your Sky constellations",
			"Looked up ideas in your Sky",
			"Read notes.md",
		]);
		const secondRun = blocks[2] as ActivityRunBlock;
		assert.deepEqual(secondRun.settledItems, ["Searched files for “invariant”"]);
	});

	it("ToolPartRenderer no longer flashes raw LiveToolCard JSON for built-in input-streaming tools", () => {
		const html = renderToStaticMarkup(
			<ToolPartRenderer part={{ type: "tool-read", toolCallId: "r1", state: "input-streaming", input: { path: "secret.md" } }} />,
		);
		assert.equal(html, "");
	});

	it("DispatchCard renders live spinner + argument-aware phrase + elapsed + Stop button while running, and settles cleanly", () => {
		const runningJob: JobRecord = {
			id: "job_1",
			chatId: "chat_1",
			toolCallId: "call_demo",
			kind: "demo",
			status: "running",
			activity: "",
			input: { title: "Damped oscillator", brief: "simulate" },
			createdAt: new Date(Date.now() - 18_000).toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const runningHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[runningJob]}>
				<DispatchCard toolCallId="call_demo" kind="demo" input={runningJob.input} />
			</JobsContext.Provider>,
		);
		assert.match(runningHtml, /data-testid="dispatch-card"/);
		assert.match(runningHtml, /data-testid="braille-spinner"/);
		assert.match(runningHtml, /Building “Damped oscillator”…/);
		assert.match(runningHtml, /data-testid="dispatch-elapsed"/);
		assert.match(runningHtml, /data-testid="dispatch-elapsed"[^>]*aria-hidden="true"/);
		assert.match(runningHtml, /data-testid="dispatch-stop"/);
		assert.match(runningHtml, /Stop/);
		assert.doesNotMatch(runningHtml, /<p[\s>]/);
		assert.equal((runningHtml.match(/role="status"/g) ?? []).length, 1);

		const doneHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[{ ...runningJob, status: "done" }]}>
				<DispatchCard toolCallId="call_demo" kind="demo" input={runningJob.input} />
			</JobsContext.Provider>,
		);
		assert.match(doneHtml, /data-testid="dispatch-settled"/);
		assert.match(doneHtml, /Built “Damped oscillator”\./);
		assert.doesNotMatch(doneHtml, /dispatch-stop/);
	});
});
