import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
	activeProblemCoachingStartIndex,
	buildTurnTimeline,
	classifyToolPart,
	CORE_PLUGIN_TOOL_PHRASES,
	CORE_TOOL_PHRASES,
	FALLBACK_ACTIVITY_PHRASES,
	formatActivityRunHeader,
	formatActivityRunSummary,
	groupTimelineBlocks,
	projectView,
	sideEntryPoints,
	SUBAGENT_PHRASES,
	timelineBlockTier,
	translateToolActivity,
	typographyVars,
	type ActivityRunBlock,
	type LhMessage,
	type LhViewMessage,
	type TypographyInput,
} from "../src/core/index.ts";

function assistantView(parts: LhViewMessage["parts"], id = "a1"): LhViewMessage {
	return { id, role: "assistant", parts };
}

describe("Initiative 19 Phase 1 — Pure Chronological Turn Timeline (buildTurnTimeline)", () => {
	it("Case 1: Multi-step turn (Think -> Tool -> Prose -> Think -> Tool -> Prose) interleaves per-step runs without mutating Step 1", () => {
		const msg = assistantView([
			{ type: "step-start", sourceMessageId: "m1" },
			{ type: "reasoning", text: "Plan step 1." },
			{ type: "tool-read", toolCallId: "t1", state: "output-available", input: { path: "/notes/a.md" } },
			{ type: "text", id: "m1-t0", text: "First explanation." },
			{ type: "step-start", sourceMessageId: "m2" },
			{ type: "reasoning", text: "Plan step 2." },
			{ type: "tool-list_sessions", toolCallId: "t2", state: "output-available", input: {} },
			{ type: "text", id: "m2-t0", text: "Second explanation." },
		]);

		const blocks = buildTurnTimeline(msg, { messageOrdinal: 1, showTeacherThinking: true });
		assert.deepEqual(
			blocks.map((b) => b.type),
			["activity-run", "prose", "activity-run", "prose"],
		);

		const run1 = blocks[0] as ActivityRunBlock;
		const run2 = blocks[2] as ActivityRunBlock;
		assert.equal(run1.key, "run-1-0");
		assert.equal(run1.thinkingText, "Plan step 1.");
		assert.deepEqual(run1.settledItems, ["Read a.md"]);
		assert.deepEqual(formatActivityRunHeader(run1), { label: "Thought it through", meta: "1 step" });
		assert.equal(formatActivityRunSummary(run1), "Thought it through · 1 step");

		assert.equal(run2.key, "run-1-1");
		assert.equal(run2.thinkingText, "Plan step 2.");
		assert.deepEqual(run2.settledItems, ["Checked your Sky constellations"]);
		assert.deepEqual(formatActivityRunHeader(run2), { label: "Thought it through", meta: "1 step" });
		assert.equal(formatActivityRunSummary(run2), "Thought it through · 1 step");
	});

	it("Case 2: Captured Turn 1 trace (reasoning + pdf + list_sessions + step-start + reasoning + ask_user_question) holds constant geometry across sealed -> answered", () => {
		const baseParts: LhViewMessage["parts"] = [
			{ type: "step-start", sourceMessageId: "m1" },
			{ type: "reasoning", text: "Extract problem text from attached pages." },
			{
				type: "tool-pdf",
				toolCallId: "tc_pdf",
				state: "output-available",
				input: { path: "C:\\Users\\me\\Mathematical Circles.pdf" },
			},
			{ type: "tool-list_sessions", toolCallId: "tc_sky", state: "output-available", input: {} },
			{ type: "step-start", sourceMessageId: "m2" },
			{ type: "reasoning", text: "Bridge delay by probing math background." },
		];

		// While question is open on dock (sealed)
		const sealedMsg = assistantView([
			...baseParts,
			{ type: "tool-ask_user_question", toolCallId: "tc_ask", state: "input-available", input: { question: "Experience?" } },
		]);
		const sealedBlocks = buildTurnTimeline(sealedMsg, {
			messageOrdinal: 1,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["tc_ask"]),
		});

		assert.equal(sealedBlocks.length, 1, "contiguous reasoning + pdf + list_sessions bridge into ONE ActivityRunBlock");
		const sealedRun = sealedBlocks[0] as ActivityRunBlock;
		assert.equal(sealedRun.type, "activity-run");
		assert.equal(sealedRun.key, "run-1-0");
		assert.equal(sealedRun.active, false, "open question on dock owns handoff — no spinner");
		assert.equal(sealedRun.sealed, true);
		assert.equal(sealedRun.sealReason, "question");
		assert.equal(sealedRun.hasThinking, true);
		assert.deepEqual(sealedRun.settledItems, ["Opened Mathematical Circles.pdf", "Checked your Sky constellations"]);
		const sealedSummary = formatActivityRunSummary(sealedRun);

		// Once learner answers the question
		const answeredMsg = assistantView([
			...baseParts,
			{
				type: "tool-ask_user_question",
				toolCallId: "tc_ask",
				state: "output-available",
				input: { question: "Experience?" },
				output: { kind: "ask", questionText: "Experience?", answers: [{ index: 1, label: "New" }], dontKnow: false },
			},
		]);
		const answeredBlocks = buildTurnTimeline(answeredMsg, {
			messageOrdinal: 1,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(),
		});

		assert.deepEqual(
			answeredBlocks.map((b) => b.type),
			["activity-run", "pedagogical"],
		);
		const unlockedRun = answeredBlocks[0] as ActivityRunBlock;
		assert.equal(unlockedRun.key, sealedRun.key, "identical React key across sealed -> answered");
		assert.equal(unlockedRun.sealed, false);
		assert.equal(unlockedRun.sealReason, null);
		assert.equal(
			formatActivityRunSummary(unlockedRun),
			sealedSummary,
			"0.00px horizontal/vertical header shift when unsealing",
		);
		assert.equal(
			unlockedRun.thinkingText,
			"Extract problem text from attached pages.\n\nBridge delay by probing math background.",
		);
	});

	it("Case 3 & 4: Binary async contract folds pdf/research into activity-rail, keeps visual/demo as exhibits, and surfaces BYOK refusals inline", () => {
		assert.equal(classifyToolPart("visual", "output-available"), "inline-card");
		assert.equal(classifyToolPart("demo", "output-available"), "inline-card");
		assert.equal(classifyToolPart("pdf", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("research", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("pdf", "output-available", { isRefusedDispatch: true }), "inline-card");
		assert.equal(classifyToolPart("research", "output-available", { isRefusedDispatch: true }), "inline-card");

		const refusedMsg = assistantView([
			{ type: "step-start", sourceMessageId: "m1" },
			{ type: "tool-research", toolCallId: "tc_refused", state: "output-available", input: { question: "Euler" } },
		]);
		const refusedBlocks = buildTurnTimeline(refusedMsg, {
			isRefusedDispatch: (id) => id === "tc_refused",
		});
		assert.deepEqual(
			refusedBlocks.map((b) => b.type),
			["exhibit"],
			"BYOK model/key refusal mounts inline so Setup CTA remains reachable",
		);
	});

	it("Case 6: GLM-style trailing reasoning preserves arrival order below prose and never retroactively hoists", () => {
		const trailing: LhMessage = {
			...fauxAssistantMessage([
				{ type: "text", text: "Answer prose first." },
				{ type: "thinking", thinking: "Late trailing check." },
			] as never),
			id: "m_glm",
		};
		const view = projectView([trailing]);
		const blocks = buildTurnTimeline(view[0]!, { showTeacherThinking: true });
		assert.deepEqual(
			blocks.map((b) => b.type),
			["prose", "activity-run"],
		);
		assert.equal((blocks[1] as ActivityRunBlock).thinkingText, "Late trailing check.");
	});

	it("Case 9: Non-reasoning fast turn drops ephemeral frontier placeholder in place when prose arrives (0px collapse)", () => {
		// Frame 1: streaming message arrived with empty reasoning placeholder
		const streamingEmpty = assistantView([
			{ type: "step-start", sourceMessageId: "c_1" },
			{ type: "reasoning", text: "" },
		]);
		const frame1 = buildTurnTimeline(streamingEmpty, {
			messageOrdinal: 1,
			isStreamingMessage: true,
			showTeacherThinking: true,
		});
		assert.equal(frame1.length, 1);
		assert.equal(frame1[0]!.type, "activity-run");
		assert.equal((frame1[0] as ActivityRunBlock).active, true);
		assert.equal((frame1[0] as ActivityRunBlock).hasDurableWork, false);

		// Frame 2: prose arrives with zero durable thinking or lookups -> ephemeral row replaced at y = 0
		const streamingProse = assistantView([
			{ type: "step-start", sourceMessageId: "c_1" },
			{ type: "reasoning", text: "" },
			{ type: "text", id: "c_1-t0", text: "Here is the direct answer." },
		]);
		const frame2 = buildTurnTimeline(streamingProse, {
			messageOrdinal: 1,
			isStreamingMessage: true,
			showTeacherThinking: true,
		});
		assert.deepEqual(
			frame2.map((b) => b.type),
			["prose"],
			"ephemeral frontier vanishes cleanly when prose lands with zero durable work",
		);
	});

	it("Case 9b: When showTeacherThinking is OFF, reasoning-only stream shows ephemeral frontier and is replaced cleanly by prose", () => {
		const streamingThinking = assistantView([
			{ type: "step-start", sourceMessageId: "c_1" },
			{ type: "reasoning", text: "Private thought" },
		]);
		const frame1 = buildTurnTimeline(streamingThinking, {
			isStreamingMessage: true,
			showTeacherThinking: false,
		});
		assert.equal(frame1.length, 1);
		assert.equal((frame1[0] as ActivityRunBlock).active, true);
		assert.equal((frame1[0] as ActivityRunBlock).hasThinking, false);
		assert.equal((frame1[0] as ActivityRunBlock).hasDurableWork, false);

		const settledWithProse = assistantView([
			{ type: "step-start", sourceMessageId: "m_1" },
			{ type: "reasoning", text: "Private thought" },
			{ type: "text", id: "m_1-t0", text: "Hello!" },
		]);
		const frame2 = buildTurnTimeline(settledWithProse, {
			isStreamingMessage: false,
			showTeacherThinking: false,
		});
		assert.deepEqual(
			frame2.map((b) => b.type),
			["prose"],
		);
	});

	it("Case 9c: When showTeacherThinking is OFF, streaming lookup keeps live frontier alive while settled routine lookups fold cleanly unless developerMode is ON", () => {
		const streamingLookup = assistantView([
			{ type: "tool-sky_search", toolCallId: "s1", state: "input-available", input: { query: "Gauss law" } },
		]);
		const liveBlocks = buildTurnTimeline(streamingLookup, {
			isStreamingMessage: true,
			showTeacherThinking: false,
			developerMode: false,
		});
		assert.equal(liveBlocks.length, 1);
		assert.equal(liveBlocks[0]!.type, "activity-run");
		assert.equal((liveBlocks[0] as ActivityRunBlock).active, true);
		assert.ok((liveBlocks[0] as ActivityRunBlock).activeLabel, "live frontier remains active while lookup runs");

		const settledLookup = assistantView([
			{ type: "tool-sky_search", toolCallId: "s1", state: "output-available", input: { query: "Gauss law" }, output: {} },
			{ type: "text", id: "a1-t0", text: "Let's connect flux to enclosed charge." },
		]);
		const classroomSettled = buildTurnTimeline(settledLookup, {
			isStreamingMessage: false,
			showTeacherThinking: false,
			developerMode: false,
		});
		assert.deepEqual(
			classroomSettled.map((b) => b.type),
			["prose"],
			"settled routine lookups fold away cleanly when showTeacherThinking=OFF and developerMode=OFF",
		);

		const devSettled = buildTurnTimeline(settledLookup, {
			isStreamingMessage: false,
			showTeacherThinking: false,
			developerMode: true,
		});
		assert.deepEqual(
			devSettled.map((b) => b.type),
			["activity-run", "prose"],
			"Developer Mode retains settled lookup trace",
		);

		const thinkingOnSettled = buildTurnTimeline(settledLookup, {
			isStreamingMessage: false,
			showTeacherThinking: true,
			developerMode: false,
		});
		assert.deepEqual(
			thinkingOnSettled.map((b) => b.type),
			["activity-run", "prose"],
			"showTeacherThinking=ON retains settled lookup trace",
		);
	});

	it("Case 10: Per-segment spoiler sealing keeps Quiz 1 reasoning unlocked when Quiz 2 opens in the same grouped LhViewMessage", () => {
		const grouped = assistantView([
			{ type: "step-start", sourceMessageId: "m1" },
			{ type: "reasoning", text: "Secret for quiz 1." },
			{ type: "text", id: "m1-t0", text: "Intro 1." },
			{ type: "tool-quiz", toolCallId: "q1", state: "output-available", input: { question: "Q1?" }, output: { kind: "quiz" } },
			{ type: "step-start", sourceMessageId: "m2" },
			{ type: "reasoning", text: "Secret for quiz 2." },
			{ type: "text", id: "m2-t0", text: "Intro 2." },
			{ type: "tool-quiz", toolCallId: "q2", state: "input-available", input: { question: "Q2?" } },
		]);

		const blocks = buildTurnTimeline(grouped, {
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["q2"]),
		});

		const runs = blocks.filter((b): b is ActivityRunBlock => b.type === "activity-run");
		assert.equal(runs.length, 2);
		assert.equal(runs[0]!.sealed, false, "already-answered Quiz 1 reasoning must NOT be retroactively re-sealed");
		assert.equal(runs[0]!.sealReason, null);
		assert.equal(runs[1]!.sealed, true, "open Quiz 2 reasoning (even across preceding prose in its segment) stays sealed");
		assert.equal(runs[1]!.sealReason, "question");
	});

	it("Case 10b: Multi-turn Practice problem seals pose + intermediate coaching turns with sealReason='problem', preserves concluded problems, and unlocks all on conclude", () => {
		const concludedMsg = assistantView([
			{ type: "reasoning", text: "Concluded problem 1 reasoning." },
			{ type: "tool-problem", toolCallId: "p1", state: "output-available", input: { statement: "Problem 1" } },
			{ type: "tool-conclude", toolCallId: "c1", state: "output-available", input: { outcome: "solved" } },
		], "a0");
		const poseMsg = assistantView([
			{ type: "reasoning", text: "Secret trap planned for Problem 2." },
			{ type: "tool-problem", toolCallId: "p2", state: "output-available", input: { statement: "Problem 2" } },
		], "a1");
		const attemptMsg: LhViewMessage = { id: "u2", role: "user", parts: [{ type: "data-practice-thinking", data: { text: "my attempt" } }] };
		const coachingMsg = assistantView([
			{ type: "reasoning", text: "They missed the g = 0 edge case I built in." },
			{ type: "text", id: "a2-t0", text: "The congruence reduction is right." },
		], "a2");

		const activeMessages: LhViewMessage[] = [concludedMsg, poseMsg, attemptMsg, coachingMsg];
		const startIdx = activeProblemCoachingStartIndex(activeMessages, "p2");
		assert.equal(startIdx, 2, "coaching turns start strictly after the pose message");

		// Prior concluded problem remains unlocked
		const concludedBlocks = buildTurnTimeline(concludedMsg, {
			messageOrdinal: 0,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["p2"]),
			activeProblemToolCallId: "p2",
		});
		assert.equal((concludedBlocks[0] as ActivityRunBlock).sealed, false);
		assert.equal((concludedBlocks[0] as ActivityRunBlock).sealReason, null);

		// Pose message seals its own segment with sealReason="problem"
		const poseBlocks = buildTurnTimeline(poseMsg, {
			messageOrdinal: 1,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["p2"]),
			activeProblemToolCallId: "p2",
		});
		assert.equal((poseBlocks[0] as ActivityRunBlock).sealed, true);
		assert.equal((poseBlocks[0] as ActivityRunBlock).sealReason, "problem");

		// Coaching turn after learner's attempt receives activeSealReason="problem"
		const coachingBlocks = buildTurnTimeline(coachingMsg, {
			messageOrdinal: 3,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["p2"]),
			activeProblemToolCallId: "p2",
			activeSealReason: "problem",
		});
		const coachingRun = coachingBlocks[0] as ActivityRunBlock;
		assert.equal(coachingRun.sealed, true);
		assert.equal(coachingRun.sealReason, "problem");

		// Paginated window (pose message scrolled above loaded history) still seals coaching turns
		assert.equal(activeProblemCoachingStartIndex([attemptMsg, coachingMsg], "p2"), 0);

		// Once problem concludes/dismisses (activeProblemToolCallId === null), everything unlocks together
		assert.equal(activeProblemCoachingStartIndex(activeMessages, null), -1);
		const unlockedPose = buildTurnTimeline(poseMsg, {
			messageOrdinal: 1,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(),
			activeProblemToolCallId: null,
		});
		const unlockedCoaching = buildTurnTimeline(coachingMsg, {
			messageOrdinal: 3,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(),
			activeProblemToolCallId: null,
		});
		assert.equal((unlockedPose[0] as ActivityRunBlock).sealed, false);
		assert.equal((unlockedPose[0] as ActivityRunBlock).sealReason, null);
		assert.equal((unlockedCoaching[0] as ActivityRunBlock).sealed, false);
		assert.equal((unlockedCoaching[0] as ActivityRunBlock).sealReason, null);
	});

	it("Case 11: sideEntryPoints omits orphan ? on ask_user_question and pending zero-prose questions, while honoring saved notes and answered conceptual checks", () => {
		const askPose: LhMessage = {
			...fauxAssistantMessage([fauxToolCall("ask_user_question", { question: "Experience?" }, { id: "a1" })], { stopReason: "toolUse" }),
			id: "m_ask",
		};
		const askAnswer: LhMessage = {
			id: "res_a1",
			role: "toolResult",
			toolName: "ask_user_question",
			toolCallId: "a1",
			content: [{ type: "text", text: "New" }],
			details: { kind: "ask", questionText: "Experience?", answers: [{ index: 1, label: "New" }], dontKnow: false },
			isError: false,
			timestamp: 1,
		};
		const askView = projectView([askPose, askAnswer]);
		assert.deepEqual([...sideEntryPoints([askPose, askAnswer], askView).get("m_ask")!.values()], []);

		// Pending zero-prose quiz (open on dock) emits zero floating `?`
		const openQuiz: LhMessage = {
			...fauxAssistantMessage([fauxToolCall("quiz", { question: "Open check?" }, { id: "q_open" })], { stopReason: "toolUse" }),
			id: "m_q_open",
		};
		assert.deepEqual([...sideEntryPoints([openQuiz], projectView([openQuiz])).get("m_q_open")!.values()], []);

		// Answered conceptual quiz emits a side entry
		const quizAnswer: LhMessage = {
			id: "res_q",
			role: "toolResult",
			toolName: "quiz",
			toolCallId: "q_open",
			content: [{ type: "text", text: "A" }],
			details: { kind: "quiz", questionText: "Open check?", answers: [{ index: 1, label: "A" }], dontKnow: false },
			isError: false,
			timestamp: 2,
		};
		const answeredQuizView = projectView([openQuiz, quizAnswer]);
		assert.deepEqual([...sideEntryPoints([openQuiz, quizAnswer], answeredQuizView).get("m_q_open")!.values()], ["m_q_open"]);

		// Existing saved side notes preserve entry even on an ask-only segment
		assert.deepEqual(
			[...sideEntryPoints([askPose, askAnswer], askView, new Set(["m_ask"])).get("m_ask")!.values()],
			["m_ask"],
		);

		// Subagent steer splitting one segment across two assistant view messages emits ONE `?` at the segment's end
		const mBefore: LhMessage = { ...fauxAssistantMessage("Part 1 prose."), id: "m_seg_a" };
		const steerMarker: LhMessage = {
			id: "steer_job_1",
			role: "custom",
			customType: "subagent-steer",
			content: "Research brief",
			display: true,
			details: { jobId: "job_1", kind: "research", toolCallId: "tc_r", result: { brief: "Brief", sources: [] } },
			timestamp: 3,
		};
		const mAfter: LhMessage = { ...fauxAssistantMessage("Part 2 prose."), id: "m_seg_b" };
		const splitNative = [mBefore, steerMarker, mAfter];
		const splitView = projectView(splitNative);
		const splitEntries = sideEntryPoints(splitNative, splitView);
		const emitted = [...splitEntries.values()].flatMap((m) => [...m.values()]);
		assert.deepEqual(emitted, ["m_seg_a"], "steer-split segment emits exactly one SideEntryPill at its final view message");
		assert.equal(splitEntries.get("m_seg_a")!.size, 0);
		assert.equal(splitEntries.get("m_seg_b")!.size, 1);
	});

	it("groups consecutive Tier 3 rows into tight proximity groups while separating Tiers 1 and 2", () => {
		const msg = assistantView([
			{ type: "step-start", sourceMessageId: "m1" },
			{ type: "reasoning", text: "Thinking." },
			{ type: "tool-read", toolCallId: "err1", state: "output-error", errorText: "ENOENT" },
			{ type: "text", id: "m1-t0", text: "Recovered prose." },
		]);
		const blocks = buildTurnTimeline(msg, { showTeacherThinking: true });
		// AF-2 coalesces retry into the active run before prose
		assert.deepEqual(blocks.map(timelineBlockTier), [3, 1]);
		// And groupTimelineBlocks still groups any adjacent Tier 3 blocks tightly
		const syntheticBlocks = [
			blocks[0]!,
			{ type: "retry-aside" as const, key: "retry-synthetic", partIndex: 99, part: { type: "tool-read", state: "output-error" } as unknown as LhViewMessage["parts"][number] },
			blocks[1]!,
		];
		const groups = groupTimelineBlocks(syntheticBlocks);
		assert.equal(groups.length, 2);
		assert.equal(groups[0]!.kind, "tier3-group");
		assert.equal(groups[0]!.kind === "tier3-group" ? groups[0]!.blocks.length : 0, 2);
		assert.equal(groups[1]!.kind, "block");
	});

	it("emits bounded fluid --lh-size-activity and --lh-gap-activity-group tokens from typographyVars", () => {
		const input: TypographyInput = {
			fontFamily: null,
			studentFont: null,
			codeFont: null,
			titleFont: "match-teacher",
			asideFont: "match-teacher",
			uiFont: null,
			sketchFont: null,
			proseFontSize: 18,
			readingWidth: "comfortable",
			lineRhythm: "balanced",
			codeLigatures: true,
			proseLigatures: true,
			headingWeight: 600,
			boldWeight: 650,
		};
		const vars18 = typographyVars(input, "light");
		assert.equal(vars18["--lh-size-activity"], "clamp(0.8125rem, calc(18px * 0.76), 0.9375rem)");
		assert.equal(vars18["--lh-gap-activity-group"], "0.25rem");
		const vars24 = typographyVars({ ...input, proseFontSize: 24 }, "dark");
		assert.equal(vars24["--lh-size-activity"], "clamp(0.8125rem, calc(24px * 0.76), 0.9375rem)");
	});

	it("Classroom Phrase Contract: formatActivityRunHeader uses bounded 2-part grammar and Tier 4 never leaks raw tool names", () => {
		// 1. Thinking only
		assert.deepEqual(formatActivityRunHeader({ hasThinking: true, settledItems: [] }), {
			label: "Thought it through",
		});
		// 2. Thinking + 1 / N steps
		assert.deepEqual(formatActivityRunHeader({ hasThinking: true, settledItems: ["Read a.md"] }), {
			label: "Thought it through",
			meta: "1 step",
		});
		assert.deepEqual(
			formatActivityRunHeader({ hasThinking: true, settledItems: ["Opened Math.pdf", "Checked your Sky constellations"] }),
			{ label: "Thought it through", meta: "2 steps" },
		);
		// 3. Backstage steps only (no visible thinking)
		assert.deepEqual(formatActivityRunHeader({ hasThinking: false, settledItems: ["Checked your Sky constellations"] }), {
			label: "Checked your Sky constellations",
		});
		assert.deepEqual(
			formatActivityRunHeader({ hasThinking: false, settledItems: ["Read a.md", "Checked your Sky constellations"] }),
			{ label: "Checked a few things", meta: "2 steps" },
		);

		// 4. Leak-proof Tier 4 fallback: unknown MCP tool never leaks its raw stem onto the board
		const unknown = translateToolActivity("mcp__acme__frobnicate_9000");
		assert.equal(unknown.live, FALLBACK_ACTIVITY_PHRASES.generic.live);
		assert.equal(unknown.settled, FALLBACK_ACTIVITY_PHRASES.generic.settled);
		assert.equal(unknown.live.toLowerCase().includes("frobnicate"), false);
		assert.equal((unknown.settled ?? "").toLowerCase().includes("frobnicate"), false);

		// 5. Core, subagent, and core-plugin registries stay populated
		assert.ok("visual" in CORE_TOOL_PHRASES);
		assert.ok("find_candidates" in CORE_TOOL_PHRASES);
		assert.ok("arena_run" in CORE_PLUGIN_TOOL_PHRASES);
		assert.ok("bridge_to_teaching" in CORE_PLUGIN_TOOL_PHRASES);
		for (const kind of ["research", "demo", "visual", "pdf", "plugin"] as const) {
			assert.ok(SUBAGENT_PHRASES[kind].running.endsWith("…"));
			assert.ok(SUBAGENT_PHRASES[kind].aborted.length > 0);
		}
	});

	it("Posed pending plugin question suppresses inline Preparing-question spinner while keeping spoiler sealing, and renders once answered or unreadable", () => {
		const posedPart = {
			type: "tool-coding_question",
			toolCallId: "tc_code_1",
			state: "input-available",
			input: { question: "Implement upper_bound" },
			pluginQuestion: {
				status: "posed",
				snapshot: {
					protocolVersion: 1,
					pluginId: "coding-questions",
					typeId: "coding",
					label: "Coding question",
					variant: "teach",
					questionId: "q_code_1",
					contractVersion: 1,
					occurrence: { messageId: "m1", contentIndex: 0, toolCallId: "tc_code_1", toolName: "coding_question" },
					input: { question: "Implement upper_bound", payload: { language: "cpp" } },
					questionSchema: { type: "object" },
					answerSchema: { type: "string" },
					showThinking: true,
					requiresAnswerRefinement: false,
				},
			},
		} as unknown as LhViewMessage["parts"][number];

		const pendingMsg = assistantView([
			{ type: "reasoning", text: "Planned edge cases." },
			{ type: "text", id: "m1-t0", text: "Here is a coding check." },
			posedPart,
		]);
		const pendingBlocks = buildTurnTimeline(pendingMsg, {
			isStreamingMessage: false,
			showTeacherThinking: true,
			sealedToolCallIds: new Set(["tc_code_1"]),
		});
		assert.deepEqual(pendingBlocks.map((b) => b.type), ["activity-run", "prose"]);
		assert.equal((pendingBlocks[0] as ActivityRunBlock).sealed, true);
		assert.equal((pendingBlocks[0] as ActivityRunBlock).sealReason, "question");

		// Unreadable plugin question surfaces inline immediately
		const unreadableMsg = assistantView([
			{ ...posedPart, pluginQuestion: { status: "unreadable" } } as unknown as LhViewMessage["parts"][number],
		]);
		const unreadableBlocks = buildTurnTimeline(unreadableMsg, { isStreamingMessage: false });
		assert.deepEqual(unreadableBlocks.map((b) => b.type), ["pedagogical"]);

		// Answered plugin question renders inline
		const answeredMsg = assistantView([
			{ ...posedPart, state: "output-available", output: { kind: "plugin-question" } } as unknown as LhViewMessage["parts"][number],
		]);
		const answeredBlocks = buildTurnTimeline(answeredMsg, { isStreamingMessage: false });
		assert.deepEqual(answeredBlocks.map((b) => b.type), ["pedagogical"]);
	});

	it("AF-2: coalesces consecutive [thinking -> tool error retry -> thinking] chains into ONE activity-run before prose", () => {
		const retryMsg = assistantView([
			{ type: "reasoning", text: "First attempt." },
			{ type: "tool-read_material", toolCallId: "tc_err_1", state: "output-error", errorText: "Timeout" },
			{ type: "reasoning", text: "Second attempt succeeded." },
			{ type: "text", id: "m_retry-t0", text: "Here is the answer." },
		]);
		const blocks = buildTurnTimeline(retryMsg, { isStreamingMessage: false, showTeacherThinking: true });
		assert.deepEqual(blocks.map((b) => b.type), ["activity-run", "prose"]);
		const run = blocks[0] as ActivityRunBlock;
		assert.equal(run.hasThinking, true);
		assert.match(run.thinkingText, /First attempt/);
		assert.match(run.thinkingText, /Second attempt succeeded/);
		assert.equal(run.settledItems.length, 1);
	});
});
