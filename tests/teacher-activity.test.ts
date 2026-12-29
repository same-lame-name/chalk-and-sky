import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	collapseSettledSteps,
	normalizeToolStem,
	phaseThinkingLabel,
	PRESENCE_DEEPEN_MS,
	PRESENCE_STALE_MS,
	safeBasename,
	safeQuerySnippet,
	SERVER_EVENT_TYPES,
	subscribe,
	translateAcpActivity,
	translateToolActivity,
	type TurnActivityEvent,
} from "../src/core/index.ts";
import {
	createAcpToolActivityTracker,
	createAntigravityStreamFunction,
	extractAcpToolActivity,
	type AcpClient,
} from "../src/agent/antigravity/stream.ts";
import type { AcpSessionListener } from "../src/agent/antigravity/acp-connection.ts";

describe("safeBasename & safeQuerySnippet", () => {
	it("extracts only the filename from Windows and POSIX paths and never leaks directories", () => {
		assert.equal(safeBasename("C:\\Users\\shashank\\Desktop\\notes.md"), "notes.md");
		assert.equal(safeBasename("/home/learner/docs/chapter4.pdf"), "chapter4.pdf");
		assert.equal(safeBasename("folder/subfolder/"), "subfolder");
		assert.equal(safeBasename("."), null);
		assert.equal(safeBasename(".."), null);
		assert.equal(safeBasename("~"), null);
		assert.equal(safeBasename("  "), null);
		const longName = "a".repeat(60) + ".md";
		const trimmed = safeBasename(`/tmp/${longName}`)!;
		assert.ok(trimmed.length <= 42);
		assert.ok(trimmed.endsWith("…"));
	});

	it("keeps readable grep snippets and drops regex machinery", () => {
		assert.equal(safeQuerySnippet("monotonicity"), "monotonicity");
		assert.equal(safeQuerySnippet("  dynamic   programming  "), "dynamic programming");
		assert.equal(safeQuerySnippet("^.*$"), null);
		assert.equal(safeQuerySnippet("\\d+\\s+foo"), null);
		assert.equal(safeQuerySnippet("(?<=foo)bar"), null);
		const longQuery = "very long concept search phrase that exceeds twenty eight characters";
		const trimmed = safeQuerySnippet(longQuery)!;
		assert.ok(trimmed.length <= 28);
		assert.ok(trimmed.endsWith("…"));
	});
});

describe("translateToolActivity — 4-tier deterministic translator", () => {
	it("Tier 1: built-in core tools use argument-aware human copy and supersede artifacts/questions", () => {
		const readWithPath = translateToolActivity("tool-read", { path: "C:\\Users\\me\\notes.md" });
		assert.equal(readWithPath.live, "Reading notes.md…");
		assert.equal(readWithPath.settled, "Read notes.md");
		assert.equal(readWithPath.category, "lookup");
		assert.equal(readWithPath.live.includes("Users"), false);

		const readNoPath = translateToolActivity("read", {});
		assert.equal(readNoPath.live, "Reading your file…");
		assert.equal(readNoPath.settled, "Read a file");

		const grepWithWord = translateToolActivity("grep", { pattern: "invariant" });
		assert.equal(grepWithWord.live, "Searching files for “invariant”…");
		assert.equal(grepWithWord.settled, "Searched files for “invariant”");

		const sessions = translateToolActivity("list_sessions");
		const props = translateToolActivity("list_propositions");
		assert.equal(sessions.live, "Checking your Sky constellations…");
		assert.equal(sessions.settled, "Checked your Sky constellations");
		assert.equal(props.live, "Looking up ideas in your Sky…");
		assert.equal(props.settled, "Looked up ideas in your Sky");

		const demo = translateToolActivity("demo", { title: "Damped oscillator" });
		assert.equal(demo.live, "Starting “Damped oscillator”…");
		assert.equal(demo.settled, null);
		assert.equal(demo.category, "job");

		const pdf = translateToolActivity("pdf", { path: "/docs/chapter4.pdf" });
		assert.equal(pdf.live, "Opening chapter4.pdf…");
		assert.equal(pdf.settled, "Opened chapter4.pdf");

		for (const tool of ["quiz", "probe", "ask_user_question", "explain", "recall", "problem", "plan_init", "probe_done", "conclude"]) {
			const res = translateToolActivity(tool);
			assert.equal(res.settled, null, `${tool} supersedes its live line with the board artifact/prompt`);
			assert.ok(res.live.endsWith("…"));
		}

		const send = translateToolActivity("send_to_user", { text: "Hello" });
		assert.equal(send.silent, true);
		assert.equal(send.live, "");
		assert.equal(send.settled, null);
	});

	it("Tier 2: honors plugin classroomActivity declarations and built-in Arena defaults", () => {
		const custom = translateToolActivity("chess_engine", {}, {
			pluginActivity: { running: "Analysing the position…", done: "Analysed the position" },
		});
		assert.equal(custom.live, "Analysing the position…");
		assert.equal(custom.settled, "Analysed the position");

		const lab = translateToolActivity("lab");
		assert.equal(lab.live, "Preparing hidden tests…");
		assert.equal(lab.settled, "Prepared hidden tests");

		const ladder = translateToolActivity("arena_ladder");
		assert.equal(ladder.live, "Checking your ladder…");

		const codingQ = translateToolActivity("coding_question");
		assert.equal(codingQ.live, "Putting together a coding check…");
		assert.equal(codingQ.settled, null);

		const codingP = translateToolActivity("coding_problem");
		assert.equal(codingP.live, "Picking a coding problem…");
		assert.equal(codingP.settled, null);
	});

	it("Tier 3: translates native Antigravity ACP kinds with safe basenames", () => {
		const read = translateAcpActivity({ kind: "read", path: "/secret/work/solution.cpp" });
		assert.equal(read.live, "Reading solution.cpp…");
		assert.equal(read.settled, "Read solution.cpp");
		assert.equal(read.live.includes("secret"), false);

		assert.equal(translateAcpActivity({ kind: "search" }).live, "Searching through files…");
		assert.equal(translateAcpActivity({ kind: "fetch" }).live, "Looking something up online…");
		assert.equal(translateAcpActivity({ kind: "execute" }).live, "Running a check on your machine…");
		assert.equal(translateAcpActivity({ kind: "edit", path: "main.py" }).live, "Updating main.py…");
		assert.equal(translateAcpActivity({ kind: "think" }).settled, null);
	});

	it("Tier 4: classifies ad-hoc/unknown MCP tools by verb stem and never leaks raw tool names", () => {
		const cases: Array<[string, string, string]> = [
			["mcp__notion__search_pages", "Searching through your material…", "Searched through your material"],
			["mcp__docs__fetchPageContent", "Looking something up…", "Looked something up"],
			["custom_pytest_runner_exec", "Testing something out…", "Tested something out"],
			["diagram_patch_generator", "Preparing some material…", "Prepared some material"],
			["mystery_frobnicate_9000", "Working on a background step…", "Completed a background step"],
		];
		for (const [raw, expectedLive, expectedSettled] of cases) {
			const res = translateToolActivity(raw);
			assert.equal(res.live, expectedLive);
			assert.equal(res.settled, expectedSettled);
			const stem = normalizeToolStem(raw);
			assert.equal(res.live.toLowerCase().includes(stem), false, `must never leak ${stem}`);
			assert.equal((res.settled ?? "").toLowerCase().includes(stem), false);
		}
	});
});

describe("phaseThinkingLabel & collapseSettledSteps", () => {
	it("produces honest phase-aware, elapsed-deepening, stale, and permission labels", () => {
		assert.equal(phaseThinkingLabel({ waitingPermission: true, evaluating: true }), "Waiting for your go-ahead…");
		assert.equal(phaseThinkingLabel({ evaluating: true }), "Checking your answer…");
		assert.equal(phaseThinkingLabel({ phase: "probe", isFirstTurn: true }), "Thinking about where to start…");
		assert.equal(phaseThinkingLabel({ phase: "probe", isFirstTurn: false }), "Thinking about what to ask next…");
		assert.equal(phaseThinkingLabel({ phase: "plan" }), "Planning out our path…");
		assert.equal(phaseThinkingLabel({ phase: "teach" }), "Thinking it through…");
		assert.equal(phaseThinkingLabel({ kind: "practice" }), "Working through the problem…");
		assert.equal(phaseThinkingLabel({ kind: "arena" }), "Working on the round…");
		assert.equal(
			phaseThinkingLabel({ phase: "teach", elapsedMs: PRESENCE_DEEPEN_MS }),
			"Taking a moment to work through the details…",
		);
		assert.equal(
			phaseThinkingLabel({ phase: "teach", elapsedMs: 35_000, staleMs: PRESENCE_STALE_MS }),
			"Still waiting on the model…",
		);
	});

	it("deduplicates settled steps by groupKey while preserving chronological order", () => {
		const collapsed = collapseSettledSteps([
			translateToolActivity("list_sessions"),
			translateToolActivity("list_propositions"),
			translateToolActivity("read", { path: "/tmp/notes.md" }),
			translateToolActivity("read", { path: "/other/notes.md" }),
			translateToolActivity("quiz"),
			translateToolActivity("mystery_a"),
			translateToolActivity("mystery_b"),
		]);
		assert.deepEqual(collapsed.items, [
			"Checked your Sky constellations",
			"Looked up ideas in your Sky",
			"Read notes.md",
			"Completed a background step",
		]);
		assert.equal(collapsed.summary, "Checked your Sky constellations · Looked up ideas in your Sky · Read notes.md · Completed a background step");
		assert.equal(collapseSettledSteps([translateToolActivity("quiz")]).summary, null);
	});
});

describe("Antigravity ACP native tool-activity wiring", () => {
	it("registers turn-activity in SERVER_EVENT_TYPES", () => {
		assert.ok((SERVER_EVENT_TYPES as readonly string[]).includes("turn-activity"));
	});

	it("extractAcpToolActivity skips bridged LearnHarness tools and preserves safe metadata across updates", () => {
		const bridged = new Set(["read", "quiz"]);
		const tracker = createAcpToolActivityTracker();

		// Bridged MCP call is ignored (including its subsequent status-only update)
		assert.equal(
			extractAcpToolActivity(
				"chat_1",
				{ sessionUpdate: "tool_call", toolCallId: "b1", name: "mcp_learnharness_deadbeef_read", kind: "read", status: "in_progress" },
				bridged,
				tracker,
			),
			null,
		);
		assert.equal(
			extractAcpToolActivity(
				"chat_1",
				{ sessionUpdate: "tool_call_update", toolCallId: "b1", status: "completed" },
				bridged,
				tracker,
			),
			null,
		);

		// Native ACP call emits running with basename-only path, then done inheriting kind & path
		const start = extractAcpToolActivity(
			"chat_1",
			{
				sessionUpdate: "tool_call",
				toolCallId: "n1",
				name: "read_file",
				kind: "read",
				status: "in_progress",
				locations: [{ path: "C:\\Users\\shashank\\project\\solution.cpp" }],
			},
			bridged,
			tracker,
		);
		assert.deepEqual(start, {
			chatId: "chat_1",
			id: "n1",
			kind: "read",
			name: "read_file",
			path: "solution.cpp",
			status: "running",
		});

		const finish = extractAcpToolActivity(
			"chat_1",
			{ sessionUpdate: "tool_call_update", toolCallId: "n1", status: "completed" },
			bridged,
			tracker,
		);
		assert.deepEqual(finish, {
			chatId: "chat_1",
			id: "n1",
			kind: "read",
			name: "read_file",
			path: "solution.cpp",
			status: "done",
		});
	});

	it("LiveAcpSession emits turn-activity events on the shared bus for native ACP calls", async () => {
		const received: TurnActivityEvent[] = [];
		const off = subscribe((ev) => {
			if (ev.type === "turn-activity") received.push(ev);
		});
		let capturedListener: AcpSessionListener | undefined;
		const fakeClient: AcpClient = {
			async newSession(opts) {
				capturedListener = opts.listener;
				return { sessionId: "acp_sid_1" };
			},
			updateListener(_sid, patch) {
				if (capturedListener) Object.assign(capturedListener, patch);
			},
			async setConfig() {},
			async prompt() {
				// Simulate a bridged call (must be suppressed) + a native call (must emit running -> done)
				capturedListener?.onToolCall?.({
					sessionUpdate: "tool_call",
					toolCallId: "bridged_1",
					name: "mcp_learnharness_12345678_quiz",
					kind: "other",
					status: "in_progress",
				});
				capturedListener?.onToolCall?.({
					sessionUpdate: "tool_call",
					toolCallId: "native_1",
					name: "grep_search",
					kind: "search",
					status: "in_progress",
				});
				capturedListener?.onToolCall?.({
					sessionUpdate: "tool_call_update",
					toolCallId: "native_1",
					status: "completed",
				});
				capturedListener?.onDelta?.("Here is what I found.", false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession() {},
		};
		try {
			const streamFn = createAntigravityStreamFunction({
				getConnection: () => fakeClient,
				createBridge: async () => ({
					mcpServer: { name: "learnharness", type: "http", url: "mcp://test", headers: [] },
					toolNames: new Set(["quiz"]),
					hasPendingToolCall: () => false,
					getPendingToolCalls: () => [],
					resolveToolCall: () => false,
					close: async () => {},
				}),
			});
			const stream = streamFn(
				{ id: "gemini-2.5-pro", name: "Gemini", api: "antigravity-acp", provider: "antigravity", baseUrl: "", reasoning: true, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 8192 },
				{ messages: [{ role: "user", content: "Check my file", timestamp: Date.now() }] } as never,
				{ sessionId: "chat_acp_live" },
			);
			for await (const _ev of stream) {
				// drain
			}
			const nativeEvents = received.filter((ev) => ev.id === "native_1");
			assert.equal(nativeEvents.length, 2);
			assert.equal(nativeEvents[0]!.chatId, "chat_acp_live");
			assert.equal(nativeEvents[0]!.id, "native_1");
			assert.equal(nativeEvents[0]!.kind, "search");
			assert.equal(nativeEvents[0]!.status, "running");
			assert.equal(nativeEvents[1]!.id, "native_1");
			assert.equal(nativeEvents[1]!.status, "done");
		} finally {
			off();
		}
	});
});
