/**
 * Stage B-0C Curriculum LLM-Harness & Multi-Provider Pre-Flight regression suite.
 *
 * Pins all 5 B-0C seams before any Curriculum DB schema or UI lands:
 *  1. `curriculum-context` marker, strict leading-`user` coalescing, compaction
 *     pinning, `serializeForSummary`, Architect compaction prompt, neutral-tail
 *     & subscription-cause neutrality, view omission, and FTS5 `extractPlainText`
 *     exclusion.
 *  2. `ARCHITECT_SHARED_FRAGMENTS` (`17-learning-evidence.md` + `20-question-tools.md`),
 *     `PluginHost` `allowedAgentKinds` for `"curriculum-architect"` (zero unintended
 *     tool leakage), `kickAutoTitle` skip for `"curriculum-architect"` & internal modes,
 *     and post-turn hook dispatch on synchronous + parked dismissals.
 *  3. Subagent `finally` retirement of Antigravity ACP & Claude Code warm sessions
 *     in `pdf-reader.ts` and `visual-maker.ts`.
 *  4. Airtight multi-sink `evaluatePlanCompletion()` across quiz, explain (text &
 *     image-only), plugin teach questions (`coding_question`), predict exclusion,
 *     unresolved-question guard, and retry invalidation.
 *  5. Untagged practice poses & `curriculumProblemId` plumbing across both native
 *     `problem` and plugin problem definitions.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import type { AssistantMessage, ImageContent, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	asAgentMessages,
	buildCompactionPrompt,
	compactionCutIndex,
	endsInFailedTurn,
	evaluatePlanCompletion,
	failedResponseAtEnd,
	INTERNAL_SESSION_MODE_IDS,
	isNeutralTailMarker,
	nativeInputCause,
	newCompactionMarker,
	newCurriculumContextMessage,
	newGraphContextMessage,
	newUserMessage,
	preparePluginProblemType,
	problemInputForConclude,
	projectView,
	retryDrops,
	serializeForSummary,
	toLlmMessages,
	validatePluginProblemInput,
	type LhMessage,
	type PlanTree,
	type PluginProblemSnapshot,
	type PluginQuestionAnswer,
	type PluginQuestionSnapshot,
} from "../src/core/index.ts";
import { ARCHITECT_SHARED_FRAGMENTS, listSourceSegments } from "../src/agent/prompt-segments.ts";
import { createPracticeGate, problemTool } from "../src/agent/tools/practice.ts";
import { extractPlainText } from "../src/store/sqlite/chat-codec.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { createPluginHost } from "../src/server/plugin-host.ts";
import { kickAutoTitle } from "../src/server/auto-title.ts";
import { applyParkedDismissal, parkDismissal } from "../src/server/dismissal-park.ts";
import { registerPostTurnHook, type PostTurnEvent } from "../src/server/post-turn-hooks.ts";
import { POST as dismissRoutePost } from "../app/api/chats/[id]/dismiss/route.ts";

function makeAssistant(
	id: string,
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
	extra?: Partial<LhMessage>,
): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		content,
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: Date.now(),
		...extra,
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: unknown,
	extra?: Partial<LhMessage & ToolResultMessage>,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details,
		isError: false,
		timestamp: Date.now(),
		...extra,
	} as LhMessage;
}

describe("B-0C Seam 1 — curriculum-context coalescing, compaction pinning & neutrality", () => {
	it("coalesces [curriculum-context, graph-context, Turn 1 (with ImageContent)] into strictly ONE leading user turn and keeps prefix byte-identical across turns", () => {
		const curriculumCtx = newCurriculumContextMessage(
			"[Curriculum context] Unit 2: Eigenvalues — Objectives: compute characteristic polynomial.",
			{ curriculumId: "curr_1", unitId: "unit_2", role: "lesson", revision: 1 },
		);
		const graphCtx = newGraphContextMessage(
			[{ id: "n_det", name: "Determinant", statement: "Scaling factor of a linear map." }],
			[],
		);
		const img: ImageContent = { type: "image", data: "AAAA", mimeType: "image/png" };
		const turn1 = newUserMessage("Walk me through eigenvalues from this figure.", [img]);

		const wireTurn1 = toLlmMessages(asAgentMessages([curriculumCtx, graphCtx, turn1]));
		assert.equal(wireTurn1.length, 1, "leading synthetic context + Turn 1 must fold into one user message");
		assert.equal(wireTurn1[0]!.role, "user");
		assert.ok(Array.isArray(wireTurn1[0]!.content));
		const blocks1 = wireTurn1[0]!.content as Array<{ type: string; text?: string; data?: string }>;
		assert.equal(blocks1.length, 3, "combined prefix text + user text + preserved ImageContent");
		assert.ok(blocks1[0]!.text?.includes("[Curriculum context]"));
		assert.ok(blocks1[0]!.text?.includes("[Session context]"));
		assert.equal(blocks1[1]!.text, "Walk me through eigenvalues from this figure.");
		assert.equal(blocks1[2]!.type, "image");
		assert.equal(blocks1[2]!.data, "AAAA");

		// Turn 2 and Turn 3: Turn 1's projected leading message MUST stay byte-identical (KV-cache & ACP/CLI parity)
		const reply1 = makeAssistant("a1", [{ type: "text", text: "Let us look at Av = lambda v." }]);
		const turn2 = newUserMessage("Why subtract lambda I?");
		const reply2 = makeAssistant("a2", [{ type: "text", text: "So we get (A - lambda I)v = 0." }]);
		const turn3 = newUserMessage("Got it, det must be zero!");

		const wireTurn2 = toLlmMessages(asAgentMessages([curriculumCtx, graphCtx, turn1, reply1, turn2]));
		const wireTurn3 = toLlmMessages(asAgentMessages([curriculumCtx, graphCtx, turn1, reply1, turn2, reply2, turn3]));
		assert.deepEqual(wireTurn2[0], wireTurn1[0]);
		assert.deepEqual(wireTurn3[0], wireTurn1[0]);
		assert.equal(wireTurn3.length, 5, "strict user/assistant alternation: u1, a1, u2, a2, u3");
		assert.deepEqual(
			wireTurn3.map((m) => m.role),
			["user", "assistant", "user", "assistant", "user"],
		);
	});

	it("pins curriculum-context ahead of compaction summary across cuts and omits bulk text from serializeForSummary", () => {
		const curriculumCtx = newCurriculumContextMessage(
			"[Curriculum context] Unit 3: Spectral Theorem — Objectives: prove real symmetric matrices have real eigenvalues.",
			{ curriculumId: "curr_1", unitId: "unit_3", role: "lesson", revision: 2 },
		);
		const earlyUser = newUserMessage("First question " + "x".repeat(400));
		const earlyAsst = makeAssistant("a_early", [{ type: "text", text: "Early explanation " + "y".repeat(400) }]);
		const keptUser = newUserMessage("Kept recent turn");
		const keptAsst = makeAssistant("a_kept", [{ type: "text", text: "Kept recent answer" }]);

		// cutMessage treats curriculum-context as non-cut-candidate; cut never lands on index 0
		const cutIdx = compactionCutIndex([curriculumCtx, earlyUser, earlyAsst, keptUser, keptAsst], 20);
		assert.ok(cutIdx > 0, `expected cut past curriculum-context, got ${cutIdx}`);

		const summaryMarker = newCompactionMarker("Compacted summary of early exchange.", {
			firstKeptMessageId: keptUser.id,
			tokensBefore: 120_000,
			at: new Date().toISOString(),
		});

		const wire = toLlmMessages(
			asAgentMessages([curriculumCtx, earlyUser, earlyAsst, keptUser, keptAsst, summaryMarker]),
		);
		assert.equal(wire[0]!.role, "user");
		const headText = (wire[0]!.content as Array<{ type: string; text?: string }>)[0]!.text ?? "";
		assert.ok(headText.includes("[Curriculum context] Unit 3: Spectral Theorem"), "pinned curriculum-context must lead");
		assert.ok(headText.includes("Compacted summary of early exchange."), "compaction summary must follow pinned context");
		assert.ok(
			headText.indexOf("[Curriculum context]") < headText.indexOf("Compacted summary of early exchange."),
			"pinned curriculum-context must precede compaction summary",
		);
		assert.ok(!JSON.stringify(wire).includes("Early explanation"), "dropped span stays omitted");

		const summaryInput = serializeForSummary([curriculumCtx, earlyUser, earlyAsst]);
		assert.ok(summaryInput.includes("[Curriculum context pinned automatically]"));
		assert.ok(!summaryInput.includes("Spectral Theorem"), "bulk syllabus text must not bloat summarizer input");
	});

	it("builds an Architect-specific compaction prompt when kind === 'curriculum-architect'", () => {
		const prompt = buildCompactionPrompt({
			spanText: "[LEARNER] I want to master convex optimization in 6 weeks.",
			planTreeText: null,
			kind: "curriculum-architect",
		});
		assert.ok(prompt.includes("curriculum design session"));
		assert.ok(prompt.includes("## The learner's goal & profile"));
		assert.ok(prompt.includes("## Attached sources & Sky context"));
		assert.ok(prompt.includes("## Curriculum design & decisions"));
		assert.ok(prompt.includes("## The current moment"));
		assert.ok(!prompt.includes("plan dependency tree"));
	});

	it("classifies curriculum-context as neutral across subscription cause, failure tail, view projection, and FTS5 plain text", () => {
		const curriculumCtx = newCurriculumContextMessage(
			"SECRET_SYLLABUS_TOKEN_DO_NOT_INDEX_IN_FTS5",
			{ curriculumId: "curr_1", role: "architect", revision: 0 },
		);
		const graphCtx = newGraphContextMessage(
			[{ id: "n1", name: "Idea", statement: "GRAPH_CONTEXT_DO_NOT_INDEX" }],
			[],
		);
		const compMarker = newCompactionMarker("COMPACTION_DO_NOT_INDEX", {
			firstKeptMessageId: "m1",
			tokensBefore: 1000,
			at: "2026-01-01T00:00:00Z",
		});

		assert.equal(nativeInputCause(curriculumCtx, []), "neutral");
		assert.equal(isNeutralTailMarker(curriculumCtx), true);

		const failedTurn = makeAssistant("a_err", [{ type: "text", text: "partial" }], "error");
		const historyWithTrailingMarker = [newUserMessage("hi"), failedTurn, curriculumCtx];
		assert.equal(failedResponseAtEnd(historyWithTrailingMarker)?.id, "a_err");
		assert.equal(endsInFailedTurn(historyWithTrailingMarker), true);
		assert.deepEqual([...retryDrops(historyWithTrailingMarker)], ["a_err"]);

		assert.deepEqual(projectView([curriculumCtx]), [], "curriculum-context must never render as learner board prose");

		assert.equal(extractPlainText(curriculumCtx), "");
		assert.equal(extractPlainText(graphCtx), "");
		assert.equal(extractPlainText(compMarker), "");
	});
});

describe("B-0C Seam 2 & Seam 3 — Architect fragments, PluginHost, auto-title, subagent retirement & dismiss hooks", () => {
	const tempDirs: string[] = [];
	const origDataDir = PATHS.data;
	const addedInternal: string[] = [];

	afterEach(() => {
		for (const id of addedInternal.splice(0)) INTERNAL_SESSION_MODE_IDS.delete(id);
		(PATHS as { data: string }).data = origDataDir;
		for (const dir of tempDirs.splice(0)) {
			closeWorkbenchDbsUnder(dir);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("includes 17-learning-evidence.md, 29-study-materials.md, and 30-learner-files.md (and omits dead 16/20/22) in ARCHITECT_SHARED_FRAGMENTS", () => {
		assert.ok((ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("17-learning-evidence.md"));
		assert.ok((ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("29-study-materials.md"));
		assert.ok((ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("30-learner-files.md"));
		assert.ok(!(ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("16-mental-model.md"));
		assert.ok(!(ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("20-question-tools.md"));
		assert.ok(!(ARCHITECT_SHARED_FRAGMENTS as readonly string[]).includes("22-tool-prerequisites.md"));
		const segs = listSourceSegments("curriculum-architect").map((s) => s.path);
		assert.equal(segs[0], "curriculum-architect/00-posture-gate.md");
		assert.ok(segs.includes("shared/17-learning-evidence.md"));
		assert.ok(segs.includes("shared/29-study-materials.md"));
		assert.ok(segs.includes("shared/30-learner-files.md"));
		assert.ok(!segs.includes("shared/16-mental-model.md"));
		assert.ok(!segs.includes("shared/20-question-tools.md"));
		assert.ok(!segs.includes("shared/22-tool-prerequisites.md"));
	});

	it("allows 'curriculum-architect' in PluginHost.agentContributions without leaking teacher/practice plugin tools", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-b0c-plugins-"));
		tempDirs.push(dir);
		const pluginsDir = path.join(dir, "plugins");
		fs.mkdirSync(pluginsDir, { recursive: true });
		const host = createPluginHost({
			directory: pluginsDir,
			appVersion: "1.0.0",
			createServices: () => ({
				learning: {} as never,
				inference: {} as never,
				agents: {} as never,
				workers: {} as never,
				createBackgroundTool: () => ({}) as never,
			}),
		});
		await host.initialize();
		try {
			const contributions = host.agentContributions({ chatId: "chat_arch_1", agent: "curriculum-architect" }, []);
			assert.deepEqual(contributions.tools, []);
			assert.deepEqual(contributions.instructions, []);
			assert.equal(contributions.questionTypes, undefined);
			assert.equal(contributions.problemTypes, undefined);
		} finally {
			await host.dispose();
		}
	});

	it("skips auto-titling for curriculum-architect and INTERNAL_SESSION_MODE_IDS chats", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-b0c-autotitle-"));
		tempDirs.push(dir);
		(PATHS as { data: string }).data = dir;

		const archChat = chatStore.createChat("Linear Algebra Curriculum", "curriculum-architect");
		chatStore.saveMessages(archChat.id, [
			newUserMessage("Design a 4-week linear algebra path"),
			makeAssistant("a1", [{ type: "text", text: "Let's scope it." }]),
		]);

		let streamCalled = false;
		const fakeEngine = {
			model: { provider: "openai", id: "gpt-test" },
			level: "off",
			streamFn: () => {
				streamCalled = true;
				throw new Error("should not call streamFn for curriculum-architect");
			},
		} as never;

		kickAutoTitle(archChat.id, archChat.title, () => ({ chatStore, engine: fakeEngine }));
		assert.equal(streamCalled, false);

		INTERNAL_SESSION_MODE_IDS.add("custom-internal-mode");
		addedInternal.push("custom-internal-mode");
		const internalChat = chatStore.createChat("Internal Room", "custom-internal-mode");
		chatStore.saveMessages(internalChat.id, [
			newUserMessage("Hello"),
			makeAssistant("a2", [{ type: "text", text: "Hi" }]),
		]);
		kickAutoTitle(internalChat.id, internalChat.title, () => ({ chatStore, engine: fakeEngine }));
		assert.equal(streamCalled, false);
	});

	it("pins Seam 3: pdf-reader.ts and visual-maker.ts retire Antigravity & Claude Code sessions in finally", () => {
		const pdfSrc = fs.readFileSync(new URL("../src/agent/subagents/pdf-reader.ts", import.meta.url), "utf8");
		const visSrc = fs.readFileSync(new URL("../src/agent/subagents/visual-maker.ts", import.meta.url), "utf8");
		for (const [name, src] of [
			["pdf-reader.ts", pdfSrc],
			["visual-maker.ts", visSrc],
		] as const) {
			const finallyBlock = src.slice(src.lastIndexOf("finally {"));
			assert.ok(finallyBlock.includes("retireAntigravitySession(sessionId)"), `${name} must retire Antigravity session in finally`);
			assert.ok(finallyBlock.includes("retireClaudeCodeSession(sessionId)"), `${name} must retire Claude Code session in finally`);
		}
	});

	it("dispatches post-turn hooks on both synchronous /api/chats/[id]/dismiss and applyParkedDismissal", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-b0c-dismiss-"));
		tempDirs.push(dir);
		(PATHS as { data: string }).data = dir;

		const events: PostTurnEvent[] = [];
		const unsub = registerPostTurnHook((ev) => {
			events.push(ev);
		});
		try {
			// 1. Synchronous dismiss route
			const chat1 = chatStore.createChat("Unit 1 Lesson", "teach");
			const quizPose = makeAssistant("a_q1", [
				{
					type: "toolCall",
					id: "call_q1",
					name: "quiz",
					arguments: {
						type: "check",
						nodeId: "n1",
						question: "What is 2+2?",
						options: [
							{ label: "3", value: "3" },
							{ label: "4", value: "4" },
						],
						explanation: "2+2=4",
						correctAnswer: "4",
					},
				},
			]);
			chatStore.saveMessages(chat1.id, [newUserMessage("Teach me"), quizPose]);

			const req = new Request(`http://localhost/api/chats/${chat1.id}/dismiss`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					input: {
						type: "dismiss",
						toolCallId: "call_q1",
						tool: "quiz",
						answer: {
							kind: "quiz",
							questionText: "What is 2+2?",
							dontKnow: false,
							dismissed: true,
							answers: [],
							answeredAt: new Date().toISOString(),
						},
					},
				}),
			});
			const res = await dismissRoutePost(req, { params: Promise.resolve({ id: chat1.id }) });
			assert.equal(res.status, 200);
			assert.equal(events.length, 1);
			assert.equal(events[0]!.chatId, chat1.id);
			assert.equal(events[0]!.stamped.length, 1);

			// 2. Parked dismissal drain
			const chat2 = chatStore.createChat("Unit 1 Practice", "practice");
			const problemPose = makeAssistant("a_p1", [
				{
					type: "toolCall",
					id: "call_p1",
					name: "problem",
					arguments: {
						statement: "Prove sqrt(2) is irrational.",
						mode: "recall",
						modelSolution: "Assume p/q in lowest terms...",
					},
				},
			]);
			const problemAck = makeToolResult("tr_p1", "call_p1", "problem", null);
			chatStore.saveMessages(chat2.id, [newUserMessage("Give me a problem"), problemPose, problemAck]);

			parkDismissal(chat2.id, { type: "dismiss-problem", problemCallId: "call_p1" });
			applyParkedDismissal(chatStore, chat2.id);
			assert.equal(events.length, 2);
			assert.equal(events[1]!.chatId, chat2.id);
			assert.equal(events[1]!.kind, "practice");
			assert.equal(events[1]!.stamped.length, 1);
		} finally {
			unsub();
		}
	});
});

describe("B-0C Seam 4 — evaluatePlanCompletion() airtight multi-sink verification", () => {
	const linearTree: PlanTree = {
		version: 1,
		nodes: [
			{ id: "n1", title: "Step 1" },
			{ id: "n2", title: "Step 2" },
		],
		edges: [{ from: "n1", to: "n2" }],
	};

	const multiSinkTree: PlanTree = {
		version: 1,
		nodes: [
			{ id: "root", title: "Foundation" },
			{ id: "left", title: "Left Sink" },
			{ id: "right", title: "Right Sink" },
		],
		edges: [
			{ from: "root", to: "left" },
			{ from: "root", to: "right" },
		],
	};

	const quizCall = (id: string, nodeId: string, type: "predict" | "check" = "check") => ({
		type: "toolCall" as const,
		id,
		name: "quiz",
		arguments: {
			type,
			nodeId,
			question: `Question for ${nodeId}`,
			options: [
				{ label: "A", value: "a" },
				{ label: "B", value: "b" },
			],
			explanation: "Because A.",
			correctAnswer: "a",
		},
	});

	const explainCall = (id: string, nodeId: string, type: "predict" | "check" = "check") => ({
		type: "toolCall" as const,
		id,
		name: "explain",
		arguments: {
			type,
			nodeId,
			question: `Explain ${nodeId}`,
			rubric: "Mention key idea.",
		},
	});

	it("(a) returns false when node coverage is incomplete", () => {
		const msgs: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1")]),
			makeToolResult("r1", "c1", "quiz", { correct: true, dismissed: false, dontKnow: false }),
		];
		const res = evaluatePlanCompletion(linearTree, msgs);
		assert.equal(res.complete, false);
		assert.deepEqual(res.coveredNodeIds, ["n1"]);
		assert.deepEqual(res.unverifiedSinkNodeIds, ["n2"]);
	});

	it("(b) returns false when an unresolved question is pending even if all nodes are covered", () => {
		const msgs: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			makeAssistant("a2", [quizCall("c2", "n2")]),
			// Unanswered!
		];
		const res = evaluatePlanCompletion(linearTree, msgs);
		assert.equal(res.complete, false);
		assert.equal(res.hasPendingQuestion, true);
	});

	it("(c & d) requires ALL sinks in a multi-sink DAG to be verified", () => {
		const partialMsgs: LhMessage[] = [
			makeAssistant("a0", [quizCall("c0", "root")]),
			makeToolResult("r0", "c0", "quiz", { correct: true }),
			makeAssistant("a1", [quizCall("c1", "left")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			makeAssistant("a2", [quizCall("c2", "right")]),
			makeToolResult("r2", "c2", "quiz", { correct: false }),
		];
		const partial = evaluatePlanCompletion(multiSinkTree, partialMsgs);
		assert.equal(partial.complete, false);
		assert.deepEqual(partial.verifiedSinkNodeIds, ["left"]);
		assert.deepEqual(partial.unverifiedSinkNodeIds, ["right"]);

		const fullMsgs: LhMessage[] = [
			...partialMsgs,
			makeAssistant("a3", [quizCall("c3", "right")]),
			makeToolResult("r3", "c3", "quiz", { correct: true }),
		];
		const full = evaluatePlanCompletion(multiSinkTree, fullMsgs);
		assert.equal(full.complete, true);
		assert.deepEqual(full.verifiedSinkNodeIds, ["left", "right"]);
		assert.deepEqual(full.unverifiedSinkNodeIds, []);
	});

	it("(e) accepts explain with image-only answer + settled follow-up, and invalidates if teacher re-asks on that sink", () => {
		const baseMsgs: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			makeAssistant("a2", [explainCall("c2", "n2")]),
			makeToolResult("r2", "c2", "explain", {
				text: "",
				images: { answer: [{ type: "image", data: "BBB", mimeType: "image/png" }] },
				dismissed: false,
				dontKnow: false,
			}),
		];
		// Before teacher settles follow-up: not complete yet
		assert.equal(evaluatePlanCompletion(linearTree, baseMsgs).complete, false);

		// After teacher replies cleanly without re-asking: complete!
		const settledMsgs = [...baseMsgs, makeAssistant("a3", [{ type: "text", text: "Solid derivation!" }])];
		assert.equal(evaluatePlanCompletion(linearTree, settledMsgs).complete, true);

		// If teacher re-asks on n2 (retry!) instead of settling: not complete!
		const retryMsgs = [
			...baseMsgs,
			makeAssistant("a3", [
				{ type: "text", text: "Almost — let's try one more check on Step 2." },
				explainCall("c3", "n2"),
			]),
			makeToolResult("r3", "c3", "explain", { text: "Second try", dismissed: false, dontKnow: false }),
		];
		assert.equal(evaluatePlanCompletion(linearTree, retryMsgs).complete, false);
	});

	it("(f) matches plugin teach questions (coding_question) via pluginQuestionResultMatches and checks grading.result.status === 'passed'", () => {
		const occurrence = {
			messageId: "a_code",
			contentIndex: 0,
			toolCallId: "call_code_1",
			toolName: "coding_question",
		};
		const snapshot: PluginQuestionSnapshot = {
			protocolVersion: 2,
			requiresGrading: true,
			questionId: "q_code_1",
			pluginId: "coding-questions",
			typeId: "coding",
			label: "Coding check",
			variant: "teach",
			occurrence,
			contractVersion: 1,
			input: {
				question: "Implement sum()",
				type: "check",
				nodeId: "n2",
				payload: { language: "python" },
			},
			questionSchema: {
				type: "object",
				properties: { language: { type: "string" } },
				required: ["language"],
				additionalProperties: false,
			},
			answerSchema: {
				type: "object",
				properties: { code: { type: "string" } },
				required: ["code"],
				additionalProperties: false,
			},
			showThinking: true,
			requiresAnswerRefinement: false,
		};

		const pose = makeAssistant(
			"a_code",
			[{ type: "toolCall", id: "call_code_1", name: "coding_question", arguments: snapshot.input as never }],
			"toolUse",
			{ lhQuestions: { "0": snapshot } },
		);

		const makeCodeResult = (grading?: PluginQuestionAnswer["grading"]): LhMessage => {
			const details: PluginQuestionAnswer = {
				kind: "plugin-question",
				questionId: "q_code_1",
				pluginId: "coding-questions",
				typeId: "coding",
				contractVersion: 1,
				answer: { code: "def sum(a, b): return a + b" },
				...(grading !== undefined ? { grading } : {}),
				answeredAt: new Date().toISOString(),
			};
			return makeToolResult("r_code", "call_code_1", "coding_question", details, {
				lhQuestionOccurrence: occurrence,
			});
		};

		const prefix: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			pose,
		];

		// Failed grading -> false
		assert.equal(
			evaluatePlanCompletion(linearTree, [...prefix, makeCodeResult({ result: { status: "failed" } })]).complete,
			false,
		);
		// Missing grading when requiresGrading === true -> false
		assert.equal(evaluatePlanCompletion(linearTree, [...prefix, makeCodeResult(undefined)]).complete, false);
		// Passed grading -> true!
		assert.equal(
			evaluatePlanCompletion(linearTree, [...prefix, makeCodeResult({ result: { status: "passed" } })]).complete,
			true,
		);
	});

	it("(g & h) ignores pre-teaching predict checks and invalidates sink if a later retry check fails", () => {
		const predictOnly: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1", "check")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			makeAssistant("a2", [quizCall("c2", "n2", "predict")]),
			makeToolResult("r2", "c2", "quiz", { correct: true }),
		];
		assert.equal(
			evaluatePlanCompletion(linearTree, predictOnly).complete,
			false,
			"predict check before teaching must not count as post-teaching verification",
		);

		const verifiedThenRetriedFailed: LhMessage[] = [
			makeAssistant("a1", [quizCall("c1", "n1", "check")]),
			makeToolResult("r1", "c1", "quiz", { correct: true }),
			makeAssistant("a2", [quizCall("c2", "n2", "check")]),
			makeToolResult("r2", "c2", "quiz", { correct: true }),
			makeAssistant("a3", [quizCall("c3", "n2", "check")]),
			makeToolResult("r3", "c3", "quiz", { correct: false }),
		];
		assert.equal(
			evaluatePlanCompletion(linearTree, verifiedThenRetriedFailed).complete,
			false,
			"subsequent failed check on sink must invalidate prior verification",
		);
	});
});

describe("B-0C Seam 5 — curriculumProblemId plumbing & untagged practice poses", () => {
	it("extracts curriculumProblemId via problemInputForConclude for both native and plugin practice poses", () => {
		// 1. Native problem pose
		const nativePose = makeAssistant("a_p1", [
			{
				type: "toolCall",
				id: "call_p1",
				name: "problem",
				arguments: {
					statement: "Compute the trace of A^2.",
					mode: "recall",
					modelSolution: "tr(A^2) = sum lambda_i^2",
					curriculumProblemId: "cprob_trace_01",
				},
			},
		]);
		const nativeAck = makeToolResult("tr_p1", "call_p1", "problem", null);
		const nativeConclude = makeAssistant("a_c1", [
			{
				type: "toolCall",
				id: "call_c1",
				name: "conclude",
				arguments: { outcome: "solved", verdict: "Clean.", rung: null, missClass: null, retest: false },
			},
		]);
		const nativeInput = problemInputForConclude([nativePose, nativeAck, nativeConclude], "call_c1");
		assert.equal(nativeInput?.curriculumProblemId, "cprob_trace_01");

		// 2. Plugin problem pose
		const def = preparePluginProblemType({
			id: "coding-drill",
			label: "Coding drill",
			contractVersion: 1,
			tool: { toolName: "coding_problem", description: "Pose a coding problem" },
			problemSchema: Type.Object({ language: Type.String() }),
			submissionSchema: Type.Object({ code: Type.String() }),
		});
		const validated = validatePluginProblemInput(def, {
			chatId: "chat_1",
			input: {
				statement: "Write binary search",
				mode: "composition",
				modelSolution: "Maintain [lo, hi]",
				curriculumProblemId: "cprob_bsearch_02",
				payload: { language: "ts" },
			},
		});
		assert.equal(validated.ok, true);
		assert.equal(validated.ok && validated.value.curriculumProblemId, "cprob_bsearch_02");

		const snapshot: PluginProblemSnapshot = {
			protocolVersion: 1,
			problemId: "prob_plug_1",
			pluginId: "coding-questions",
			typeId: def.id,
			label: def.label,
			contractVersion: def.contractVersion,
			input: validated.ok ? validated.value : (null as never),
			problemSchema: def.problemSchema,
			submissionSchema: def.submissionSchema,
			requiresSubmissionRefinement: false,
			requiresProcessing: false,
		};
		const pluginPose = makeAssistant("a_pp1", [
			{ type: "toolCall", id: "call_pp1", name: "coding_problem", arguments: snapshot.input as never },
		]);
		const pluginAck = makeToolResult("tr_pp1", "call_pp1", "coding_problem", { pluginProblem: snapshot });
		const pluginConclude = makeAssistant("a_pc1", [
			{
				type: "toolCall",
				id: "call_pc1",
				name: "conclude",
				arguments: { outcome: "solved", verdict: "Passed.", rung: null, missClass: null, retest: false },
			},
		]);
		const pluginInput = problemInputForConclude([pluginPose, pluginAck, pluginConclude], "call_pc1");
		assert.equal(pluginInput?.curriculumProblemId, "cprob_bsearch_02");
	});

	it("permits untagged practice poses (target omitted or empty) even when Sky graphNodes are populated", async () => {
		const graphNodes = () => [{ id: "n_existing", name: "Existing Sky Node" }];
		const gate1 = createPracticeGate({ chatId: "c1", chatStore: { getChat: () => null } });
		const tool1 = problemTool(gate1, graphNodes);
		const prepared1 = tool1.prepareArguments!({
			statement: "Brand-new curriculum concept problem",
			mode: "recall",
			modelSolution: "Solution",
			curriculumProblemId: "cprob_untagged_1",
		}) as Record<string, unknown>;
		const res1 = await tool1.execute("call_1", prepared1 as never);
		assert.equal((res1 as { isError?: boolean }).isError, undefined);

		const gate2 = createPracticeGate({ chatId: "c2", chatStore: { getChat: () => null } });
		const tool2 = problemTool(gate2, graphNodes);
		const prepared2 = tool2.prepareArguments!({
			statement: "Empty target array healed to untagged",
			mode: "recall",
			target: [],
			modelSolution: "Solution",
		}) as Record<string, unknown>;
		assert.equal(prepared2.target, undefined);
		const res2 = await tool2.execute("call_2", prepared2 as never);
		assert.equal((res2 as { isError?: boolean }).isError, undefined);
	});
});
