import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { LhMessage, SideChatThread } from "../src/core/index.ts";
import {
	buildSideAnchorBlockText,
	buildSideChatInitialContextState,
	formatSideAnchorSnippet,
	newSideQuestion,
	newSideThread,
	PRACTICE_PROBLEM_TOOL,
	sideChatLessonDelta,
	sideChatLessonDocument,
	sideChatModelTurns,
	stripFutureOpenMarkers,
} from "../src/core/index.ts";

function assistantMsg(id: string, content: AssistantMessage["content"], timestamp = 1): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4",
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		content,
		timestamp,
	};
}

function problemPosePair(
	assistantId: string,
	resultId: string,
	callId: string,
	opts: { intro: string; title: string; statement: string; modelSolution: string },
	ts: number,
): LhMessage[] {
	return [
		assistantMsg(
			assistantId,
			[
				{ type: "text", text: opts.intro },
				{
					type: "toolCall",
					id: callId,
					name: PRACTICE_PROBLEM_TOOL,
					arguments: {
						title: opts.title,
						statement: opts.statement,
						modelSolution: opts.modelSolution,
					},
				},
			],
			ts,
		),
		{
			id: resultId,
			role: "toolResult",
			toolCallId: callId,
			toolName: PRACTICE_PROBLEM_TOOL,
			content: [{ type: "text", text: "Problem posed." }],
			isError: false,
			timestamp: ts + 1,
		},
	];
}

describe("UI-WS3 Pillar 1 — Side-Chat Anchor Integrity & KV-Cache Prefix Identity (LP1)", () => {
	it("Turn 10 -> Turn 15 regression: captures full spoiler-free Turn 10 statement, strips Turn 15 active open markers, and appends anchor_reminder", () => {
		const turn10 = problemPosePair(
			"a_turn10",
			"r_turn10",
			"call_p10",
			{
				intro: "Let's try an optics problem.",
				title: "Thin Lens Magnification",
				statement: "An object sits $30\\,\\text{cm}$ from a converging lens of focal length $f = 10\\,\\text{cm}$. Find the image distance.",
				modelSolution: "SECRET_TURN10_SOLUTION_15CM",
			},
			100,
		);

		const blockText = buildSideAnchorBlockText(turn10, "a_turn10");
		assert.match(blockText, /Let's try an optics problem\./);
		assert.match(blockText, /Thin Lens Magnification/);
		assert.match(blockText, /converging lens of focal length/);
		assert.doesNotMatch(blockText, /SECRET_TURN10_SOLUTION_15CM/);

		// Open side thread on Turn 10 with Turn 0 frozen context.
		const initialCtx = buildSideChatInitialContextState(turn10);
		let thread: SideChatThread = {
			...newSideThread({
				messageId: "a_turn10",
				partId: "a_turn10-t0",
				blockIndex: 0,
				blockText,
			}),
			lessonContext: initialCtx,
			messages: [
				newSideQuestion("Why is focal length positive here?", [], "2026-12-26T00:00:01.000Z"),
				{
					id: "s_ans_1",
					role: "assistant",
					text: "Converging lenses have $f > 0$ by sign convention.",
					at: "2026-12-26T00:00:02.000Z",
				},
			],
		};

		// Main session advances to Turn 15 with a new OPEN problem.
		const turn15Messages: LhMessage[] = [
			...turn10,
			{
				id: "u_turn11",
				role: "user",
				content: "Got 15 cm, ready for the next one.",
				timestamp: 200,
			},
			...problemPosePair(
				"a_turn15",
				"r_turn15",
				"call_p15",
				{
					intro: "Next up, circuits.",
					title: "RC Time Constant",
					statement: "A $2\\,\\text{k}\\Omega$ resistor charges a $5\\,\\mu\\text{F}$ capacitor. Find $\\tau$.",
					modelSolution: "SECRET_TURN15_SOLUTION_10MS",
				},
				300,
			),
		];

		const { deltaText, nextState } = sideChatLessonDelta(turn15Messages, thread.lessonContext!, undefined, {
			anchorSegmentId: thread.anchor.messageId,
		});

		assert.doesNotMatch(deltaText, /the learner is working on it now/);
		assert.match(deltaText, /### Later open problem \(solution hidden — background context only\)/);
		assert.match(deltaText, /resistor charges a/);
		assert.doesNotMatch(deltaText, /SECRET_TURN15_SOLUTION_10MS/);

		// Append Turn 2 follow-up carrying lessonDelta.
		const q2 = newSideQuestion("What if the lens were diverging instead?", [], "2026-12-26T00:01:00.000Z");
		q2.lessonDelta = deltaText;
		thread = {
			...thread,
			lessonContext: nextState,
			messages: [...thread.messages, q2],
		};

		const turns = sideChatModelTurns(thread, sideChatLessonDocument(turn15Messages));
		assert.equal(turns.length, 3);
		const turn2Text = turns[2]!.text;
		assert.match(
			turn2Text,
			/<lesson_update note="Later main-session context \(background only — keep answering about the anchored passage unless the learner explicitly asks about a later turn\)">/,
		);
		assert.match(turn2Text, /<anchor_reminder>\nThis side thread is pinned to the earlier passage:/);
		assert.match(turn2Text, /Thin Lens Magnification/);
		assert.doesNotMatch(turn2Text, /SECRET_TURN15_SOLUTION_10MS/);
	});

	it("KV-cache prefix byte-identity gate: prior turns 0..k-1 remain 100% byte-identical across follow-ups with <lesson_update>", () => {
		const turn10 = problemPosePair(
			"a_turn10",
			"r_turn10",
			"call_p10",
			{
				intro: "Start here.",
				title: "Hooke's Law",
				statement: "Compute $F = -kx$ for $k = 50\\,\\text{N/m}$ and $x = 0.2\\,\\text{m}$.",
				modelSolution: "SECRET_10N",
			},
			100,
		);
		const blockText = buildSideAnchorBlockText(turn10, "a_turn10");
		const initialCtx = buildSideChatInitialContextState(turn10);
		const q1 = newSideQuestion("Why the minus sign?", [], "2026-12-26T00:00:01.000Z");
		const threadAtT1: SideChatThread = {
			...newSideThread({
				messageId: "a_turn10",
				partId: "a_turn10-t0",
				blockIndex: 0,
				blockText,
			}),
			lessonContext: initialCtx,
			messages: [q1],
		};

		const fallbackDoc = sideChatLessonDocument(turn10);
		const turnsT1 = sideChatModelTurns(threadAtT1, fallbackDoc);

		// Advance main session & append assistant reply + Turn 2 user message with lessonDelta.
		const laterMain: LhMessage[] = [
			...turn10,
			{ id: "u_later", role: "user", content: "Next topic please.", timestamp: 200 },
			assistantMsg("a_later", [{ type: "text", text: "Now let's examine damped oscillation." }], 201),
		];
		const { deltaText, nextState } = sideChatLessonDelta(laterMain, initialCtx, undefined, {
			anchorSegmentId: "a_turn10",
		});
		const q2 = newSideQuestion("Does x measure from equilibrium?", [], "2026-12-26T00:00:10.000Z");
		q2.lessonDelta = deltaText;

		const threadAtT2: SideChatThread = {
			...threadAtT1,
			lessonContext: nextState,
			messages: [
				...threadAtT1.messages,
				{ id: "a_side_1", role: "assistant", text: "The restoring force opposes displacement.", at: "2026-12-26T00:00:03.000Z" },
				q2,
			],
		};

		const turnsT2 = sideChatModelTurns(threadAtT2, sideChatLessonDocument(laterMain));
		assert.deepEqual(
			turnsT2.slice(0, turnsT1.length),
			turnsT1,
			"Prior turns 0..k-1 MUST remain 100% byte-identical for KV-cache prefix hits",
		);

		// Add Turn 3 without a new delta and verify turns 0..2 are ALSO byte-identical.
		const q3 = newSideQuestion("And units of k?", [], "2026-12-26T00:00:20.000Z");
		const threadAtT3: SideChatThread = {
			...threadAtT2,
			messages: [
				...threadAtT2.messages,
				{ id: "a_side_2", role: "assistant", text: "Yes, equilibrium is $x = 0$.", at: "2026-12-26T00:00:12.000Z" },
				q3,
			],
		};
		const turnsT3 = sideChatModelTurns(threadAtT3, sideChatLessonDocument(laterMain));
		assert.deepEqual(turnsT3.slice(0, turnsT2.length), turnsT2);
		assert.doesNotMatch(turnsT3.at(-1)!.text, /<lesson_update|<anchor_reminder/);
	});

	it("formatSideAnchorSnippet strips markdown headings and never splits inline math delimiters", () => {
		const raw = "### Kinetic Energy\n\nFor a particle of mass $m$, its kinetic energy is $K = \\frac{1}{2} m v^2$ in classical mechanics.";
		const snippet = formatSideAnchorSnippet(raw, 70);
		assert.ok(!snippet.startsWith("#"), "leading heading hashes must be stripped");
		const unescapedDollars = (snippet.match(/(?<!\\)\$/g) ?? []).length;
		assert.equal(unescapedDollars % 2, 0, `math delimiters must stay balanced in snippet: ${snippet}`);
		assert.ok(snippet.endsWith("…"));
	});

	it("stripFutureOpenMarkers neutralizes both open problem and open question headings", () => {
		const input = [
			"### OPEN problem — the learner is working on it now (its solution is hidden from you)",
			"### OPEN question — the learner has not answered it yet (its answer key is hidden from you)",
		].join("\n\n");
		const out = stripFutureOpenMarkers(input);
		assert.match(out, /### Later open problem \(solution hidden — background context only\)/);
		assert.match(out, /### Later open question \(answer key hidden — background context only\)/);
		assert.doesNotMatch(out, /working on it now|has not answered it yet/);
	});
});
