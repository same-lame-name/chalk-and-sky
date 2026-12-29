import React, { act } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { Agent } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, type Api, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import {
	ChatTranscript,
	createStableMessageKeyState,
	reconcileStableMessageKeys,
} from "../components/chat-transcript.tsx";
import { SessionModel } from "../components/room/session-model.ts";
import {
	PendingSubmissionPreviewCard,
	PluginProblemSubmissionFold,
} from "../components/plugin-problem-submitted.tsx";
import { ConcludeCard, ProblemCard, shouldCollapseModelSolution } from "../components/practice-cards.tsx";
import { PracticeDock } from "../components/practice-dock.tsx";
import { MarkdownLink } from "../components/md-blocks.tsx";
import { MarkdownReferenceContext } from "../components/platform/markdown-reference-context.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import {
	findStageAnchorElement,
	resolveReadingAnchorElement,
} from "../components/platform/transcript-viewport-dom.ts";
import { useChatDockState } from "../components/room/use-chat-dock-state.ts";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { JobsContext } from "../components/jobs-context.ts";
import { runPiTurn } from "../src/server/pi/ui-stream.ts";
import { persistTurn } from "../src/server/turn-service.ts";
import {
	buildTurnTimeline,
	countPluginProblemSubmissions,
	type ChatStore,
	type LhMessage,
	type LhViewMessage,
	type PluginProblemSnapshot,
	type PluginProblemSubmission,
} from "../src/core/index.ts";
import type { PluginSnapshot } from "../components/plugin-manager.ts";

let cleanup: (() => Promise<void>) | undefined;
let restore: (() => void) | undefined;

afterEach(async () => {
	await cleanup?.();
	restore?.();
	cleanup = undefined;
	restore = undefined;
});

async function setupDom() {
	const parsed = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React,
		window: parsed.window,
		document: parsed.document,
		Node: parsed.window.Node,
		Element: parsed.window.Element,
		HTMLElement: parsed.window.HTMLElement,
		CustomEvent: parsed.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
		navigator: { userAgent: "", platform: "" },
		ResizeObserver: class {
			observe() {}
			disconnect() {}
		},
		EventSource: class {
			addEventListener() {}
			removeEventListener() {}
			close() {}
		},
		requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
		cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
		fetch: async () => Response.json({}),
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	restore = () => {
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	};
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	cleanup = async () => {
		await act(async () => {
			root.unmount();
		});
	};
	return async (element: React.ReactNode) => {
		await act(async () => {
			root.render(element);
		});
	};
}

const codingProblemSnapshot: PluginProblemSnapshot = {
	protocolVersion: 1,
	problemId: "prob-cpp-1",
	pluginId: "coding-questions",
	typeId: "code",
	label: "Coding problem",
	contractVersion: 1,
	input: {
		statement: "Reverse a string.",
		mode: "composition",
		modelSolution: "```cpp\n// model\n```",
		payload: { language: "C++", starterCode: "int main() {}" },
	},
	problemSchema: { type: "object" },
	submissionSchema: { type: "string" },
	requiresSubmissionRefinement: false,
	requiresProcessing: true,
};

function makePosedProblemMessages(): LhMessage[] {
	return [
		{
			id: "m-pose",
			role: "assistant",
			api: "openai-responses",
			provider: "openai",
			model: "gpt-test",
			stopReason: "toolUse",
			timestamp: 1,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			content: [
				{ type: "text", text: "Try this problem." },
				{
					type: "toolCall",
					id: "tc-prob-1",
					name: "coding_problem",
					arguments: { statement: "Reverse a string.", mode: "composition", payload: { language: "C++" } },
				},
			],
		},
		{
			id: "m-pose-result",
			role: "toolResult",
			toolCallId: "tc-prob-1",
			toolName: "coding_problem",
			isError: false,
			timestamp: 2,
			content: [{ type: "text", text: "Posed" }],
			details: { pluginProblem: codingProblemSnapshot } as unknown as Record<string, never>,
		},
	];
}

function makeSubmission(submittedAt = "2026-12-15T10:00:00.000Z"): PluginProblemSubmission {
	return {
		kind: "plugin-problem-submission",
		problemId: "prob-cpp-1",
		pluginId: "coding-questions",
		typeId: "code",
		contractVersion: 1,
		submission: "int main() { return 0; }",
		thinking: "Simple base case",
		submittedAt,
		processing: { result: { status: "passed", exitCode: 0, stdout: "PASS: Case 1", stderr: "", stdoutTruncated: false, stderrTruncated: false } },
	};
}

test("SessionModel keeps pendingSubmissionPreview alive across POST -> canonical adoption and clears atomically", async () => {
	const initialMessages = makePosedProblemMessages();
	const submittedMarker: LhMessage = {
		id: "m-sub-1",
		role: "custom",
		customType: "plugin-problem-submission",
		content: "",
		display: false,
		timestamp: 3,
		details: makeSubmission(),
	};
	const postCanonicalMessages = [...initialMessages, submittedMarker];

	let resolvePost!: (res: Response) => void;
	let resolveRecord!: (res: Response) => void;
	const postPromise = new Promise<Response>((r) => {
		resolvePost = r;
	});
	const recordPromise = new Promise<Response>((r) => {
		resolveRecord = r;
	});

	const model = new SessionModel({
		chatId: "chat-atomic-preview",
		initialMessages,
		initialPluginProblemAvailability: { problemId: "prob-cpp-1", status: "available" },
		fetch: async (input, init) => {
			const url = String(input);
			if (url.includes("/api/chats/chat-atomic-preview/stream")) {
				return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
			}
			if (init?.method === "POST") return postPromise;
			return recordPromise;
		},
	});

	const sendPromise = model.send({
		type: "plugin-problem-submission",
		problemId: "prob-cpp-1",
		occurrence: { messageId: "m-pose", contentIndex: 1, toolCallId: "tc-prob-1", toolName: "coding_problem" },
		submission: "int main() { return 0; }",
		thinking: "Simple base case",
	});

	// While POST is in flight, both evaluating and pendingSubmissionPreview are set with deterministic attempt/anchor.
	const duringPost = model.getState();
	assert.equal(duringPost.evaluating, true);
	assert.deepEqual(duringPost.pendingSubmissionPreview, {
		kind: "problem",
		label: "Coding problem",
		problemId: "prob-cpp-1",
		attemptNumber: 1,
		anchorKey: "prob-cpp-1:1",
		language: "C++",
		code: "int main() { return 0; }",
		thinking: "Simple base case",
	});

	// Once POST returns 200 (before readRecord resolves), evaluating clears but preview STAYS ALIVE (zero 0-px collapse!).
	resolvePost(new Response("", { status: 200 }));
	await new Promise((r) => setTimeout(r, 15));
	const betweenPostAndAdopt = model.getState();
	assert.equal(betweenPostAndAdopt.evaluating, false);
	assert.equal(betweenPostAndAdopt.pendingSubmissionPreview?.anchorKey, "prob-cpp-1:1");
	assert.equal(countPluginProblemSubmissions(betweenPostAndAdopt.nativeMessages, "prob-cpp-1"), 0);

	// When canonical record arrives, pendingSubmissionPreview clears atomically in the exact same snapshot as adoption.
	resolveRecord(
		Response.json({
			messages: postCanonicalMessages,
			turnInFlight: false,
			pluginProblemAvailability: { problemId: "prob-cpp-1", status: "available" },
		}),
	);
	await sendPromise;

	const afterAdopt = model.getState();
	assert.equal(afterAdopt.pendingSubmissionPreview, null);
	assert.equal(countPluginProblemSubmissions(afterAdopt.nativeMessages, "prob-cpp-1"), 1);
});

test("PendingSubmissionPreviewCard mirrors settled anchor geometry and shares data-submission-anchor for viewport pinning", async () => {
	const render = await setupDom();
	await render(
		<PendingSubmissionPreviewCard
			preview={{
				kind: "problem",
				label: "Coding problem",
				problemId: "prob-cpp-1",
				attemptNumber: 2,
				anchorKey: "prob-cpp-1:2",
				language: "C++",
				code: "int main() { return 0; }",
				thinking: "Testing edge case",
			}}
		/>,
	);

	const previewEl = document.querySelector<HTMLElement>('[data-testid="pending-submission-preview"]');
	assert.ok(previewEl);
	assert.equal(previewEl.dataset.turnStageAnchor, "true");
	assert.equal(previewEl.dataset.submissionAnchor, "prob-cpp-1:2");
	assert.match(previewEl.textContent ?? "", /Attempt 2 · C\+\+/);
	assert.match(previewEl.textContent ?? "", /Running tests…/);
	assert.match(previewEl.textContent ?? "", /Test output/);

	// Viewport DOM resolvers find the pending preview by its deterministic submission anchor.
	assert.equal(findStageAnchorElement(document.body, null, null, "prob-cpp-1:2"), previewEl);

	// Swap to canonical settled card with the exact same `data-submission-anchor`.
	await render(
		<PluginProblemSubmissionFold
			data={makeSubmission()}
			snapshot={codingProblemSnapshot}
			chatId="chat-1"
			attemptNumber={2}
			defaultOpen={true}
			isHistoricalLoad={false}
			foldWhen={false}
			ordinal="2:0"
		/>,
	);

	const settledAnchor = resolveReadingAnchorElement(document.body, {
		element: previewEl, // detached pending preview element!
		sourceMessageId: null,
		turnOrdinal: null,
		toolCallId: null,
		submissionAnchor: "prob-cpp-1:2",
		relTop: 40,
	});
	assert.ok(settledAnchor);
	assert.notEqual(settledAnchor, previewEl);
	assert.equal(settledAnchor.dataset.submissionAnchor, "prob-cpp-1:2");
});

test("PluginProblemSubmissionFold skips mounting heavy body on folded historical loads (lazyBody)", async () => {
	const render = await setupDom();
	await render(
		<PluginProblemSubmissionFold
			data={makeSubmission()}
			snapshot={codingProblemSnapshot}
			chatId="chat-1"
			attemptNumber={1}
			defaultOpen={false}
			isHistoricalLoad={true}
			foldWhen={false}
			ordinal="1:0"
		/>,
	);

	// Folded historical card must NOT mount PluginProblemSubmitted until opened.
	assert.equal(document.querySelector('[data-testid="plugin-problem-submitted"]'), null);

	// Clicking the fold summary mounts it cleanly on demand.
	const trigger = document.querySelector<HTMLButtonElement>("[data-fold-summary]");
	assert.ok(trigger);
	await act(async () => {
		trigger.click();
	});
	assert.ok(document.querySelector('[data-testid="plugin-problem-submitted"]'));
});

test("useChatDockState tucks workbench-posture problems on arrival even with short intro prose while keeping compact problems untucked", async () => {
	const render = await setupDom();
	const nativeMessages = makePosedProblemMessages();
	const viewMessages: LhViewMessage[] = [
		{
			id: "m-pose",
			role: "assistant",
			parts: [{ type: "text", text: "Short intro." }],
		},
	];

	let observedWorkbenchTucked = false;
	let observedCompactTucked = true;

	function Probe({ posture, onResult }: { posture: "workbench" | "compact"; onResult: (tucked: boolean) => void }) {
		const pluginSnapshot: PluginSnapshot = {
			plugins: [],
			toolRenderers: [],
			codeBlocks: [],
			questionRenderers: [],
			problemRenderers: [
				{
					pluginId: "coding-questions",
					renderer: {
						id: "code",
						supportedContractVersions: [1],
						workspacePosture: posture,
						mountSubmissionEditor() {
							return { update() {}, focus() {}, dispose() {} };
						},
					},
				},
			],
			directory: "",
			conflicts: [],
			loading: false,
			refreshing: false,
		};
		const dock = useChatDockState({
			chatId: "chat-tuck-test",
			messages: viewMessages,
			nativeMessages,
			canonicalMessages: nativeMessages,
			status: "ready",
			turnInFlight: false,
			reconciliation: "ready",
			reconcile: async () => undefined,
			pluginSnapshot,
			questionDraft: () => undefined,
			pluginQuestionDraft: () => ({ answer: { status: "empty" }, thinking: "", readingThinking: "" }),
			sessionFindScopeRef: { current: null },
			controller: null,
		});
		onResult(dock.preferTuckedOnArrival);
		return null;
	}

	await render(
		<ServerEventsProvider>
			<Probe posture="workbench" onResult={(v) => { observedWorkbenchTucked = v; }} />
		</ServerEventsProvider>,
	);
	assert.equal(observedWorkbenchTucked, true, "workbench-posture problem must land calmly tucked on arrival");

	await render(
		<ServerEventsProvider>
			<Probe posture="compact" onResult={(v) => { observedCompactTucked = v; }} />
		</ServerEventsProvider>,
	);
	assert.equal(observedCompactTucked, false, "compact-posture problem with short intro stays untucked");
});

test("PendingSubmissionPreviewCard isolates its Test output footer veil so it never floats over DockOverlay", async () => {
	const render = await setupDom();
	await render(
		<PendingSubmissionPreviewCard
			preview={{
				kind: "problem",
				label: "Coding problem",
				problemId: "prob-cpp-1",
				attemptNumber: 1,
				anchorKey: "prob-cpp-1:1",
				language: "C++",
				code: "int main() { return 0; }",
			}}
		/>,
	);
	const card = document.querySelector<HTMLElement>('[data-testid="pending-submission-preview-card"]');
	assert.ok(card);
	const footer = card.lastElementChild as HTMLElement | null;
	assert.ok(footer);
	assert.match(footer.className, /\bisolate\b/, "pending Test output footer must create its own stacking context");
});

test("ConcludeCard renders one consolidated open Verdict Sheet without duplicating sentence 1 and collapses long/code model solutions", async () => {
	assert.equal(shouldCollapseModelSolution("Pair them; each pair is even."), false);
	assert.equal(shouldCollapseModelSolution("```cpp\nint main() { return 0; }\n```"), true);
	assert.equal(shouldCollapseModelSolution("a".repeat(250)), true);

	const render = await setupDom();
	const verdictText = "10 of 10 cases passed, and the O(1) memory constraint is met.";
	await render(
		<InteractionLayersProvider>
			<ConcludeCard
				part={{
					type: "tool-conclude",
					state: "output-available",
					toolCallId: "conc-code-1",
					input: { outcome: "solved", verdict: verdictText },
					problemInput: { title: "Same ridge, tighter budget", statement: "Solve in O(1) memory." },
					reveal: "```cpp\n#include <iostream>\nint main() { return 0; }\n```",
				}}
				isPastExchange={false}
			/>
		</InteractionLayersProvider>,
	);

	const card = document.querySelector<HTMLElement>('[data-testid="conclude-card"]');
	assert.ok(card);
	const fold = card.querySelector<HTMLElement>('[data-testid="conclude-fold"]');
	assert.equal(fold?.dataset.fold, "open");
	// Open fold keeps strictly ONE fold-toggle button (native <details> adds 0 buttons) and does NOT duplicate verdict text in the summary header.
	assert.equal(card.querySelectorAll("[data-fold-summary]").length, 1);
	assert.equal(
		card.querySelector('[data-testid="conclude-model-solution"] > summary')?.tagName,
		"SUMMARY",
	);
	const summaryBtn = card.querySelector<HTMLElement>("[data-fold-summary]");
	assert.doesNotMatch(summaryBtn?.textContent ?? "", /10 of 10 cases passed/, "open summary must not duplicate verdict body");
	assert.match(summaryBtn?.textContent ?? "", /Same ridge, tighter budget/);

	// Verdict appears exactly ONCE inside the consolidated Verdict Sheet.
	const fullText = card.textContent ?? "";
	const occurrences = fullText.split(verdictText).length - 1;
	assert.equal(occurrences, 1, "verdict prose must render once, never duplicated in summary + body");

	// Code-block model solution starts collapsed inside native <details>.
	const details = card.querySelector<HTMLDetailsElement>('[data-testid="conclude-model-solution"]');
	assert.ok(details);
	assert.equal(details.hasAttribute("open"), false, "code-block model solution should start collapsed");

	// Short math solution starts open inline (zero regression for non-coding Practice).
	await render(
		<InteractionLayersProvider>
			<ConcludeCard
				part={{
					type: "tool-conclude",
					state: "output-available",
					toolCallId: "conc-math-1",
					input: { outcome: "solved", verdict: "Clean invariant." },
					problemInput: { title: "Domino parity", statement: "Prove it." },
					reveal: "Color the board like a chessboard.",
				}}
				isPastExchange={false}
			/>
		</InteractionLayersProvider>,
	);
	const mathDetails = document.querySelector<HTMLDetailsElement>('[data-testid="conclude-model-solution"]');
	assert.ok(mathDetails);
	assert.equal(mathDetails.hasAttribute("open"), true, "short math solution stays open inline");
});

test("Chronology Law: buildTurnTimeline emits ProblemCard immediately while active (0 retroactive jump on conclude) and preserves spoiler sealing", async () => {
	const poseMessage: LhViewMessage = {
		id: "m-pose",
		role: "assistant",
		parts: [
			{ type: "reasoning", text: "Secret trap reasoning." },
			{
				type: "tool-coding_problem",
				toolCallId: "tc-prob-1",
				state: "input-available",
				input: codingProblemSnapshot.input,
				pluginProblem: codingProblemSnapshot,
			},
		],
	};

	const activeBlocks = buildTurnTimeline(poseMessage, {
		messageOrdinal: 0,
		showTeacherThinking: true,
		sealedToolCallIds: new Set(["tc-prob-1"]),
		activeProblemToolCallId: "tc-prob-1",
	});
	// Reasoning stays strictly sealed while problem is active...
	const activityBlock = activeBlocks.find((b) => b.type === "activity-run");
	assert.ok(activityBlock && activityBlock.type === "activity-run");
	assert.equal(activityBlock.sealed, true);
	assert.equal(activityBlock.sealReason, "problem");
	// ...AND ProblemCard is emitted IMMEDIATELY at t=0 (never withheld until conclude!).
	const problemBlock = activeBlocks.find((b) => b.type === "pedagogical" && b.kind === "plugin-problem");
	assert.ok(problemBlock, "ProblemCard must land chronologically at t=0 while problem is active");

	// Plugin ProblemCard shows coding-appropriate framing instead of "in your own words".
	const render = await setupDom();
	await render(
		<ProblemCard
			part={{
				type: "tool-coding_problem",
				toolCallId: "tc-prob-1",
				state: "input-available",
				input: { title: "The frog across a long row", statement: "Write C++." },
				pluginProblem: codingProblemSnapshot,
			}}
		/>,
	);
	const cardText = document.querySelector('[data-testid="problem-card"]')?.textContent ?? "";
	assert.match(cardText, /Coding problem/);
	assert.doesNotMatch(cardText, /in your own words/i);

	// PracticeDock with statementOnBoard renders slim header instead of duplicating full statement.
	await render(
		<InteractionLayersProvider>
			<PracticeDock
				problemCallId="tc-prob-1"
				input={{ title: "The frog across a long row", statement: "UNIQUE_MULTI_PARAGRAPH_STATEMENT" }}
				expanded={true}
				statementOnBoard={true}
				onExpand={() => {}}
				onTuck={() => {}}
				onSubmit={() => {}}
			/>
		</InteractionLayersProvider>,
	);
	assert.ok(document.querySelector('[data-testid="practice-dock-compact-header"]'));
	assert.equal(
		(document.querySelector('[data-testid="practice-dock"]')?.textContent ?? "").includes("UNIQUE_MULTI_PARAGRAPH_STATEMENT"),
		false,
		"compact PracticeDock omits duplicate statement when statementOnBoard is true",
	);
});

test("Sky citation pills render the resolved Sky node name with graceful fallback to Sky", async () => {
	const render = await setupDom();
	const labels = new Map<string, string>();
	const listeners = new Set<() => void>();
	const requested: string[] = [];

	const ctxValue = {
		onOpen: () => {},
		getSkyLabel: (id: string) => labels.get(id),
		requestSkyLabel: (id: string) => {
			requested.push(id);
		},
		subscribeSkyLabels: (fn: () => void) => {
			listeners.add(fn);
			return () => {
				listeners.delete(fn);
			};
		},
	};

	await render(
		<MarkdownReferenceContext value={ctxValue}>
			<MarkdownLink href="#ref-sky/n_dp_roll">[Sky]</MarkdownLink>
			<MarkdownLink href="#ref-sky/n_missing">[Sky]</MarkdownLink>
		</MarkdownReferenceContext>,
	);

	assert.deepEqual(requested, ["n_dp_roll", "n_missing"]);
	let pills = [...document.querySelectorAll<HTMLElement>('[data-testid="md-ref-pill"]')];
	assert.equal(pills[0]?.textContent, "Sky");
	assert.equal(pills[1]?.textContent, "Sky");

	// Resolve node name asynchronously via external store notification (zero context churn!).
	await act(async () => {
		labels.set("n_dp_roll", "Rolling-variable DP state");
		for (const listener of listeners) listener();
	});

	pills = [...document.querySelectorAll<HTMLElement>('[data-testid="md-ref-pill"]')];
	assert.equal(pills[0]?.textContent, "Rolling-variable DP state");
	assert.match(pills[0]?.getAttribute("aria-label") ?? "", /Rolling-variable DP state/);
	assert.equal(pills[0]?.getAttribute("title"), null);
	assert.equal(pills[1]?.textContent, "Sky", "unresolved/missing node gracefully falls back to Sky");
});

test("Server canonical ID stamping: runPiTurn stamps msg_... at message_start and preserves exact IDs through message_end and persistTurn", async () => {
	const model: Model<Api> = {
		id: "test-model",
		name: "Test Model",
		api: "openai-completions",
		provider: "custom",
		baseUrl: "http://127.0.0.1:11434/v1",
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		reasoning: false,
		contextWindow: 128_000,
		maxTokens: 4_096,
	};
	const mkAsst = (content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
		role: "assistant",
		api: model.api,
		provider: model.provider,
		model: model.id,
		content,
		stopReason,
		timestamp: Date.now(),
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	});

	let step = 0;
	const userSeed: LhMessage = { id: "msg_user_seed", role: "user", content: "Check this", timestamp: 1 };
	const agent = new Agent({
		initialState: {
			systemPrompt: "test",
			model,
			tools: [
				{
					name: "ping_tool",
					label: "ping_tool",
					description: "Ping",
					parameters: Type.Object({}),
					execute: async () => ({ content: [{ type: "text", text: "pong" }], details: { ok: true } }),
				},
			],
			messages: [userSeed as never],
		},
		streamFn: () => {
			const stream = createAssistantMessageEventStream();
			const currentStep = step++;
			queueMicrotask(() => {
				if (currentStep === 0) {
					const partial = mkAsst([{ type: "toolCall", id: "call_0", name: "ping_tool", arguments: {} }], "toolUse");
					stream.push({ type: "start", partial });
					stream.push({ type: "done", reason: "toolUse", message: partial });
				} else {
					const partial1 = mkAsst([{ type: "text", text: "Verdict: " }], "stop");
					const partial2 = mkAsst([{ type: "text", text: "Verdict: solved." }], "stop");
					stream.push({ type: "start", partial: partial1 });
					stream.push({ type: "text_delta", contentIndex: 0, delta: "solved.", partial: partial2 });
					stream.push({ type: "done", reason: "stop", message: partial2 });
				}
				stream.end();
			});
			return stream;
		},
	});

	let settledMessages: LhMessage[] = [];
	const handle = runPiTurn({
		agent,
		updateFlushMs: 0,
		keepaliveMs: 0,
		onFinish(messages) {
			settledMessages = messages as LhMessage[];
		},
	});

	const wireText = await new Response(handle.subscribe()).text();
	const events = wireText
		.split("\n\n")
		.map((chunk) => chunk.split("\n").find((l) => l.startsWith("data: "))?.slice(6))
		.filter((line): line is string => Boolean(line && line !== "[DONE]"))
		.map((line) => JSON.parse(line) as { type: string; message?: { role?: string; id?: string }; messages?: Array<{ role?: string; id?: string }> });

	const assistantStarts = events.filter((e) => e.type === "message_start" && e.message?.role === "assistant");
	const assistantEnds = events.filter((e) => e.type === "message_end" && e.message?.role === "assistant");
	assert.equal(assistantStarts.length, 2, "two assistant steps in multi-step turn");
	assert.equal(assistantEnds.length, 2);

	const step1Id = assistantStarts[0]!.message!.id;
	const step2Id = assistantStarts[1]!.message!.id;
	assert.match(step1Id ?? "", /^msg_/);
	assert.match(step2Id ?? "", /^msg_/);
	assert.notEqual(step1Id, step2Id, "distinct assistant steps receive distinct canonical IDs");
	assert.equal(assistantEnds[0]!.message!.id, step1Id, "message_end matches message_start id for step 1");
	assert.equal(assistantEnds[1]!.message!.id, step2Id, "message_end matches message_start id for step 2");

	const settledAssistants = settledMessages.filter((m) => m.role === "assistant");
	assert.equal(settledAssistants.length, 2);
	assert.equal(settledAssistants[0]!.id, step1Id, "onFinish preserves step 1 live wire id");
	assert.equal(settledAssistants[1]!.id, step2Id, "onFinish preserves step 2 live wire id");

	// Verify persistTurn stores those EXACT ids without minting replacements.
	const record: { id: string; messages: LhMessage[] } = { id: "chat-id-parity", messages: [userSeed] };
	const store = {
		getChat: () => record,
		saveMessages: (_id: string, msgs: LhMessage[]) => {
			record.messages = msgs;
		},
	} as unknown as ChatStore;
	persistTurn(store, "chat-id-parity", 1, settledMessages, false);
	const persistedAssistants = record.messages.filter((m) => m.role === "assistant");
	assert.deepEqual(
		persistedAssistants.map((m) => m.id),
		[step1Id, step2Id],
		"persisted record preserves exact live wire IDs from message_start",
	);
});

test("reconcileStableMessageKeys: adopts c_... key on canonical swap, stays StrictMode-idempotent, handles prepends/rollbacks/chat switches", () => {
	const state = createStableMessageKeyState("chat-1");
	const mUserOpt: LhViewMessage = { id: "c_opt_1", role: "user", parts: [{ type: "text", text: "Hi" }] };
	const mUserSrv: LhViewMessage = { id: "msg_srv_1", role: "user", parts: [{ type: "text", text: "Hi" }] };

	// Render 1 (optimistic) + StrictMode duplicate pass.
	assert.deepEqual(reconcileStableMessageKeys(state, "chat-1", [mUserOpt], ["10"]), ["c_opt_1"]);
	assert.deepEqual(reconcileStableMessageKeys(state, "chat-1", [mUserOpt], ["10"]), ["c_opt_1"]);

	// Render 2 (settle swap c_opt_1 -> msg_srv_1 at same slot "10") + StrictMode duplicate pass.
	assert.deepEqual(reconcileStableMessageKeys(state, "chat-1", [mUserSrv], ["10"]), ["c_opt_1"]);
	assert.deepEqual(reconcileStableMessageKeys(state, "chat-1", [mUserSrv], ["10"]), ["c_opt_1"]);

	// Render 3 (older history prepended ahead of msg_srv_1): msg_srv_1 keeps its adopted key.
	const mOlder: LhViewMessage = { id: "msg_old_0", role: "user", parts: [{ type: "text", text: "Earlier" }] };
	assert.deepEqual(
		reconcileStableMessageKeys(state, "chat-1", [mOlder, mUserSrv], ["9", "10"]),
		["msg_old_0", "c_opt_1"],
	);

	// Render 4 (optimistic rolled back without replacement): next unrelated message at that slot does NOT steal its key.
	const mRollback: LhViewMessage = { id: "c_rolled_2", role: "user", parts: [{ type: "text", text: "Temp" }] };
	assert.deepEqual(
		reconcileStableMessageKeys(state, "chat-1", [mOlder, mUserSrv, mRollback], ["9", "10", "11"]),
		["msg_old_0", "c_opt_1", "c_rolled_2"],
	);
	assert.deepEqual(
		reconcileStableMessageKeys(state, "chat-1", [mOlder, mUserSrv], ["9", "10"]),
		["msg_old_0", "c_opt_1"],
	);
	const mUnrelated: LhViewMessage = { id: "msg_other_11", role: "user", parts: [{ type: "text", text: "Other" }] };
	assert.deepEqual(
		reconcileStableMessageKeys(state, "chat-1", [mOlder, mUserSrv, mUnrelated], ["9", "10", "11"]),
		["msg_old_0", "c_opt_1", "msg_other_11"],
	);

	// Chat switch resets map cleanly.
	assert.deepEqual(reconcileStableMessageKeys(state, "chat-2", [mUserSrv], ["0"]), ["msg_srv_1"]);
});

test("ChatTranscript preserves DOM node identity and open <details> state across c_... -> server ID settle (0 remount flicker)", async () => {
	const render = await setupDom();
	const makeUserNative = (id: string): LhMessage => ({
		id,
		role: "custom",
		customType: "practice-thinking",
		content: "My DP idea.",
		display: true,
		details: { problemCallId: "tc-prob-1", text: "My DP idea." },
		timestamp: 100,
	});
	const makeAssistantNative = (id: string): LhMessage => ({
		id,
		role: "assistant",
		api: "openai-completions",
		provider: "custom",
		model: "test",
		content: [{ type: "text", text: "Done." }],
		stopReason: "stop",
		timestamp: 200,
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	});
	const makeMessages = (userId: string, asstId: string): LhViewMessage[] => [
		{
			id: userId,
			role: "user",
			parts: [{ type: "data-practice-thinking", data: { problemCallId: "tc-prob-1", text: "My DP idea." } }],
		},
		{
			id: asstId,
			role: "assistant",
			parts: [
				{
					type: "tool-conclude",
					toolCallId: "tc-conclude-flicker",
					state: "output-available",
					input: { outcome: "solved", verdict: "Correct rolling DP." },
					problemInput: { title: "Frog row", statement: "Write C++." },
					reveal: "```cpp\nint main() { return 0; }\n```",
				},
			],
		},
	];

	const renderTranscript = (userId: string, asstId: string) =>
		render(
			<ServerEventsProvider>
				<InteractionLayersProvider>
					<JobsContext value={[]}>
						<ChatTranscript
							messages={makeMessages(userId, asstId)}
							nativeMessages={[makeUserNative(userId), makeAssistantNative(asstId)]}
							oldestSeq={5}
							chatId="chat-flicker-test"
							kind="practice"
							phases={[]}
							liveActive={false}
							busy={false}
							compacting={false}
							hasPending={false}
							activeProblemToolCallId={null}
							sourceTextParts={new Map()}
							sideEntries={new Map()}
							sideThreads={[]}
							pastExchangeKeys={new Set()}
							initialSettledKeys={new Set()}
							pluginActivities={new Map()}
							malformedQuestions={[]}
							assistantIndexByMsgIdx={new Map([[1, 1]])}
							turns={[]}
							pricing={undefined}
							sealedToolCallIds={new Set()}
							onOpenPlan={() => {}}
							onRetryMalformed={() => {}}
							onOpenSideEntry={() => {}}
						/>
					</JobsContext>
				</InteractionLayersProvider>
			</ServerEventsProvider>,
		);

	await renderTranscript("c_user_opt", "c_asst_opt");
	const thinkingBefore = document.querySelector<HTMLElement>('[data-testid="thinking-card"]');
	const concludeBefore = document.querySelector<HTMLElement>('[data-testid="conclude-card"]');
	const detailsBefore = document.querySelector<HTMLDetailsElement>('[data-testid="conclude-model-solution"]');
	assert.ok(thinkingBefore && concludeBefore && detailsBefore);

	// User opens "The model solution" before canonical settle arrives.
	detailsBefore.open = true;
	assert.equal(detailsBefore.open, true);

	// Canonical settle swaps both c_... IDs to server msg_... IDs.
	await renderTranscript("msg_user_srv", "msg_asst_srv");
	const thinkingAfter = document.querySelector<HTMLElement>('[data-testid="thinking-card"]');
	const concludeAfter = document.querySelector<HTMLElement>('[data-testid="conclude-card"]');
	const detailsAfter = document.querySelector<HTMLDetailsElement>('[data-testid="conclude-model-solution"]');

	assert.strictEqual(thinkingAfter, thinkingBefore, "ThinkingCard DOM node must NOT remount on c_ -> server ID settle");
	assert.strictEqual(concludeAfter, concludeBefore, "ConcludeCard DOM node must NOT remount on c_ -> server ID settle");
	assert.strictEqual(detailsAfter, detailsBefore, "Model solution <details> DOM node must NOT remount");
	assert.equal(detailsAfter?.open, true, "User-opened <details> state survives canonical settle intact");
});
