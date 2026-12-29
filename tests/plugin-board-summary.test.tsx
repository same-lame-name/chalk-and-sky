import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	classifyPracticeThinkingLabel,
	extractOutcomeVerdict,
	extractPayloadLanguage,
} from "../components/room/plugin-board-summary.ts";
import { PluginProblemSubmittedContent } from "../components/plugin-problem-submitted.tsx";
import { PluginQuestionPart } from "../components/plugin-question-part.tsx";
import { ThinkingCard } from "../components/practice-cards.tsx";
import type { LhViewPart, PluginProblemSnapshot, PluginQuestionSnapshot } from "../src/core/index.ts";

const problemSnapshot: PluginProblemSnapshot = {
	protocolVersion: 1,
	problemId: "prob-cpp",
	pluginId: "coding-questions",
	typeId: "code",
	label: "Coding problem",
	contractVersion: 1,
	input: {
		statement: "Compute divisor sums.",
		mode: "composition",
		modelSolution: "hidden",
		payload: { language: "C++", starterCode: "" },
	},
	problemSchema: { type: "object" },
	submissionSchema: { type: "string" },
	requiresSubmissionRefinement: false,
	requiresProcessing: true,
};

const questionSnapshot: PluginQuestionSnapshot = {
	protocolVersion: 2,
	requiresGrading: true,
	pluginId: "coding-questions",
	typeId: "code",
	label: "Coding question",
	variant: "teach",
	questionId: "q-py",
	contractVersion: 1,
	occurrence: { messageId: "m1", contentIndex: 0, toolCallId: "tc1", toolName: "coding_question" },
	input: {
		type: "predict",
		nodeId: "n1",
		question: "Implement `two_sum(nums, target)` in O(n) time.",
		payload: { language: "Python", starterCode: "" },
	},
	questionSchema: { type: "object" },
	answerSchema: { type: "string" },
	showThinking: true,
	requiresAnswerRefinement: false,
};

describe("Board-native plugin summary helpers", () => {
	it("extracts language and outcome verdicts cleanly without hardcoding plugin IDs", () => {
		assert.equal(extractPayloadLanguage({ language: "  C++ " }), "C++");
		assert.equal(extractPayloadLanguage({ language: "" }), undefined);
		assert.equal(extractPayloadLanguage(null), undefined);

		assert.deepEqual(extractOutcomeVerdict({ result: { status: "passed" } }), {
			status: "passed",
			markKind: "tick",
			label: "Tests passed",
			toneClass: "text-[var(--tick)]",
		});
		assert.deepEqual(extractOutcomeVerdict({ result: { status: "failed" } }), {
			status: "failed",
			markKind: "not-yet",
			label: "Tests failed",
			toneClass: "text-[var(--miss)]",
		});
		assert.deepEqual(extractOutcomeVerdict({ error: "Runner unavailable" }), {
			status: "error",
			markKind: "set-aside",
			label: "Could not run tests",
			toneClass: "text-[var(--dust)]",
		});
		assert.equal(extractOutcomeVerdict({ result: { score: 100 } }), null);
	});

	it("attributes learner coaching nudges and thinking traces with explicit Student voice", () => {
		assert.equal(
			classifyPracticeThinkingLabel("Can I have a gentle nudge on how to start?"),
			"you · asked for a nudge",
		);
		assert.equal(
			classifyPracticeThinkingLabel("I'm not sure yet — can we take a step back or try a simpler angle?"),
			"you · not sure yet",
		);
		assert.equal(
			classifyPracticeThinkingLabel("Maybe sort by modulus first"),
			"you · your thinking so far",
		);

		const nudgeHtml = renderToStaticMarkup(
			<ThinkingCard data={{ problemCallId: "tc1", text: "Can I have a gentle nudge on how to start?" }} />,
		);
		assert.match(nudgeHtml, /you · asked for a nudge/);

		const traceHtml = renderToStaticMarkup(
			<ThinkingCard data={{ problemCallId: "tc1", text: "Try prefix sums." }} />,
		);
		assert.match(traceHtml, /you · your thinking so far/);
	});
});

describe("Single authoritative embedded header & folded coding question summary", () => {
	it("PluginProblemSubmitted renders a single embedded verdict header with language (no duplicate 'Coding problem')", () => {
		const html = renderToStaticMarkup(
			<PluginProblemSubmittedContent
				data={{
					kind: "plugin-problem-submission",
					problemId: "prob-cpp",
					pluginId: "coding-questions",
					typeId: "code",
					contractVersion: 1,
					submission: "#include <bits/stdc++.h>\nint main() {}",
					thinking: "",
					processing: { result: { status: "failed", exitCode: 1, stdout: "case 1: expected 5 got 3\n", stderr: "", stdoutTruncated: false, stderrTruncated: false } },
					submittedAt: "2026-12-13T00:00:00Z",
				}}
				snapshot={problemSnapshot}
				chatId="c1"
				headerMode="embedded"
			/>,
		);
		assert.match(html, /data-testid="plugin-problem-submitted"[^>]*data-header-mode="embedded"/);
		assert.match(html, /data-testid="plugin-problem-verdict-header"/);
		assert.match(html, />C\+\+</);
		assert.ok(!html.includes("Coding problem"), "embedded card omits redundant outer 'Coding problem' label");

		const standaloneHtml = renderToStaticMarkup(
			<PluginProblemSubmittedContent
				data={{
					kind: "plugin-problem-submission",
					problemId: "prob-cpp",
					pluginId: "coding-questions",
					typeId: "code",
					contractVersion: 1,
					submission: "#include <bits/stdc++.h>\nint main() {}",
					thinking: "",
					submittedAt: "2026-12-13T00:00:00Z",
				}}
				snapshot={problemSnapshot}
				chatId="c1"
			/>,
		);
		assert.match(standaloneHtml, /data-testid="plugin-problem-submitted"[^>]*data-header-mode="standalone"/);
	});

	it("PluginQuestionPart mirrors AnsweredCard with leading TeacherMark, thinking snippet in --ink, and unclipped verdict", () => {
		const part: LhViewPart = {
			type: "tool-coding_question",
			state: "output-available",
			toolCallId: "tc1",
			pluginQuestion: { status: "posed", snapshot: questionSnapshot },
			output: {
				kind: "plugin-question",
				questionId: "q-py",
				pluginId: "coding-questions",
				typeId: "code",
				contractVersion: 1,
				answer: "def two_sum(nums, target): return []",
				thinking: "Check complement before storing.",
				grading: { result: { status: "passed", exitCode: 0, stdout: "3/3 passed\n", stderr: "", stdoutTruncated: false, stderrTruncated: false } },
				answeredAt: "2026-12-13T00:00:00Z",
			},
		};
		const foldedHtml = renderToStaticMarkup(
			<PluginQuestionPart part={part} chatId="c1" isHistoricalLoad />,
		);
		assert.match(foldedHtml, /data-testid="plugin-question-fold"/);
		assert.match(foldedHtml, /Check complement before storing\./);
		assert.match(foldedHtml, /Tests passed/);
		assert.match(foldedHtml, /data-testid="fold-trailing-verdict"/);
	});
});
