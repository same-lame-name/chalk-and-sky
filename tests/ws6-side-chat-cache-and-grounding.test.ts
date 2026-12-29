/**
 * Workstream 6 Gate 2 — Append-Only Side-Chat Prefix Stability, Working Snapshot
 * Persistence, Antigravity ACP Warm Reuse, Per-Thread Session Isolation &
 * Zero-Latency Spoiler-Safe FTS5 Grounding (`P-28`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createFauxCore,
	fauxAssistantMessage,
	type Api,
	type AssistantMessage,
	type Model,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import {
	ANTIGRAVITY_API,
	ANTIGRAVITY_PROVIDER,
	newUserMessage,
	type LhMessage,
	type SideChatAnchor,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { indexCorpusSourceChunks, linkChatSource } from "../src/store/corpus-chunks.ts";
import { extractSideMessagePlainText } from "../src/store/sqlite/chat-codec.ts";
import { createAntigravityStreamFunction, type AcpClient } from "../src/agent/antigravity/stream.ts";
import type { AcpSessionListener } from "../src/agent/antigravity/acp-connection.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { createSideChatService } from "../src/server/side-chat.ts";
import { buildSidePerTurnReference, buildSideTurnZeroGrounding } from "../src/server/side-chat-grounding.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

let seq = 0;
function assistantMsg(content: AssistantMessage["content"]): LhMessage {
	return { ...fauxAssistantMessage("x"), content, stopReason: "stop", id: `msg_a${seq++}` } as LhMessage;
}
const textBlock = (text: string) => ({ type: "text" as const, text });
const callBlock = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({
	type: "toolCall",
	id,
	name,
	arguments: args as ToolCall["arguments"],
});

async function drainNdjson(res: Response): Promise<Array<{ type: string; thread?: unknown }>> {
	const body = await res.text();
	return body
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as { type: string; thread?: unknown });
}

describe("WS-6 Gate 2 — Side-Chat Frozen Turn-0 Prefix, Deltas, Working Snapshot & Zero-Latency Grounding (P-28)", () => {
	it("freezes Turn-0 lesson+grounding in SQLite v12, keeps turns[0] 100% byte-identical across main-chat advances, persists workingSnapshot, and seals open quiz spoilers", async () => {
		useIsolatedDataDir("lh-ws6-side-prefix-");

		const chat = chatStore.createChat("Newtonian Mechanics Lesson");
		// Seed a Sky star and an attached study material referenced inside the anchor passage.
		graphStore.appendNode({
			id: "n_inertia_ws6",
			name: "Law of Inertia",
			statement: "In an inertial frame, zero net force implies constant velocity.",
			aliases: [],
			createdAt: "2026-12-25T00:00:00.000Z",
			provenance: [{ chatId: chat.id, messageId: "m_0" }],
		});
		const mat = curriculumStore.createCorpusSource({
			title: "Morin Classical Mechanics",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 512,
			extractedMarkdown:
				"<!-- page: 1 -->\n# Newton's Laws\n\nTension in an ideal massless frictionless pulley rope is uniform throughout the string.\n\nA free-body diagram isolates one object and lists only external forces acting on it.",
		});
		indexCorpusSourceChunks(mat.id, mat.title, mat.extractedMarkdown);
		linkChatSource(chat.id, mat.id);

		const intro = assistantMsg([
			textBlock(`Consider an ideal pulley [source:${mat.id}#p1] and inertia [sky:n_inertia_ws6].`),
		]);
		chatStore.saveMessages(chat.id, [newUserMessage("Teach me pulley forces"), intro]);

		const capturedContexts: TranscriptContext[] = [];
		const capturedSessionIds: Array<string | undefined> = [];
		const faux = createFauxCore({});
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (m, ctx, opts) => {
				capturedContexts.push(ctx);
				capturedSessionIds.push(opts?.sessionId);
				return faux.streamSimple(m, ctx, opts);
			},
		};
		const service = createSideChatService({
			chatStore,
			engineFor: async () => engine,
			instructions: () => "SIDE-SYS",
		});

		const anchor: SideChatAnchor = {
			messageId: intro.id,
			partId: `${intro.id}-t0`,
			blockIndex: 0,
			blockText: "ignored client text",
		};

		// Turn 1 (with unsubmitted `working` snapshot)
		faux.appendResponses([fauxAssistantMessage("Tension is uniform because the rope is massless.")]);
		await drainNdjson(
			await service.ask(chat.id, {
				anchor,
				text: "Why is pulley tension uniform?",
				quotes: [],
				working: "T_1 - T_2 = m_rope * a",
			}),
		);

		const afterT1 = chatStore.getChat(chat.id)!.sideChats![0]!;
		assert.ok(afterT1.lessonContext, "lessonContext frozen & persisted in SQLite v12");
		assert.match(afterT1.lessonContext!.frozenGrounding ?? "", /Law of Inertia/);
		assert.match(afterT1.lessonContext!.frozenGrounding ?? "", /Morin Classical Mechanics/);
		assert.equal(afterT1.messages[0]!.workingSnapshot, "T_1 - T_2 = m_rope * a");
		// FTS5 plain text must strictly exclude workingSnapshot / lessonDelta / groundingSnippet!
		const plain = extractSideMessagePlainText(afterT1.messages[0]!);
		assert.doesNotMatch(plain, /m_rope/);

		const turn0WireOnCall1 = JSON.stringify(capturedContexts[0]!.messages[1]!.content);
		assert.match(turn0WireOnCall1, /<lesson>/);
		assert.match(turn0WireOnCall1, /<grounding>/);
		assert.match(turn0WireOnCall1, /T_1 - T_2 = m_rope \* a/);
		assert.equal(capturedSessionIds[0], `side:${chat.id}:${afterT1.id}`);

		// Advance the main chat by 3 turns including an OPEN quiz with hidden key/explanation!
		const currentMsgs = chatStore.getChat(chat.id)!.messages;
		const mainNext1 = newUserMessage("Got it, what about friction on an incline?");
		const mainNext2 = assistantMsg([
			textBlock("Static friction opposes impending relative slip."),
			callBlock("q_open_ws6", "quiz", {
				type: "check",
				nodeId: "fric",
				question: "Which way does static friction point on a block held at rest on a ramp?",
				options: [
					{ label: "Up the ramp", value: "up" },
					{ label: "Down the ramp", value: "down" },
				],
				correctAnswer: "up",
				explanation: "SECRET-RAMP-EXPLANATION",
			}),
		]);
		chatStore.saveMessages(chat.id, [...currentMsgs, mainNext1, mainNext2]);

		// Turn 2 in the SAME side thread
		faux.appendResponses([fauxAssistantMessage("Static friction adjusts up to mu_s N.")]);
		await drainNdjson(
			await service.ask(chat.id, {
				threadId: afterT1.id,
				text: "How does massless frictionless pulley relate to free-body diagram isolation?",
				quotes: [],
			}),
		);

		assert.equal(capturedContexts.length, 2);
		// INVARIANT PROOF: Turn 0 user content is 100% BYTE-IDENTICAL across Turn 1 and Turn 2!
		const turn0WireOnCall2 = JSON.stringify(capturedContexts[1]!.messages[1]!.content);
		assert.equal(turn0WireOnCall2, turn0WireOnCall1, "Turn 0 prefix MUST remain 100% byte-identical after main chat advances");

		// Turn 2 user message carries <lesson_update note="..."> (without quiz secrets!), <anchor_reminder>, and local FTS5 <reference>!
		const turn2UserWire = JSON.stringify(capturedContexts[1]!.messages[3]);
		assert.match(turn2UserWire, /<lesson_update note=/);
		assert.match(turn2UserWire, /Static friction opposes impending relative slip/);
		assert.match(turn2UserWire, /Later open question \(answer key hidden — background context only\)/);
		assert.match(turn2UserWire, /<anchor_reminder>/);
		assert.doesNotMatch(turn2UserWire, /SECRET-RAMP-EXPLANATION/, "Spoiler rule must hold inside <lesson_update>");
		assert.match(turn2UserWire, /<reference>/, "Local FTS5 grounding attached on substantive query");
		assert.match(turn2UserWire, /Morin Classical Mechanics/);

		// Direct latency & spoiler check on buildSidePerTurnReference & buildSideTurnZeroGrounding
		const tStart = performance.now();
		const ref = buildSidePerTurnReference({
			chatId: chat.id,
			questionText: "Explain massless frictionless pulley tension and inertia",
		});
		const elapsedMs = performance.now() - tStart;
		assert.ok(ref && ref.length > 0, "Expected FTS5 reference snippet");
		assert.doesNotMatch(ref, /SECRET-RAMP-EXPLANATION/);
		assert.ok(elapsedMs < 50, `Expected fast local SQLite FTS5 lookup, took ${elapsedMs.toFixed(1)}ms`);

		const t0Grounding = buildSideTurnZeroGrounding({
			chatId: chat.id,
			anchorBlockText: `See [sky:n_inertia_ws6] and [source:${mat.id}#p1].`,
		});
		assert.ok(t0Grounding && t0Grounding.includes("Law of Inertia") && t0Grounding.includes("Morin Classical Mechanics"));
	});

	it("reuses warm Antigravity ACP sessions on consecutive side-chat turns and isolates parallel threads by threadId", async () => {
		useIsolatedDataDir("lh-ws6-side-acp-");

		const chat = chatStore.createChat("ACP Side Reuse");
		const seg1 = assistantMsg([textBlock("Segment one prose.")]);
		const seg2 = assistantMsg([textBlock("Segment two prose.")]);
		chatStore.saveMessages(chat.id, [newUserMessage("start"), seg1, newUserMessage("next"), seg2]);

		const listeners = new Map<string, AcpSessionListener>();
		const promptCountsBySid = new Map<string, number>();
		const closedSids: string[] = [];
		let sidCounter = 0;

		const fakeClient: AcpClient = {
			async newSession(opts) {
				const sessionId = `side-acp-${++sidCounter}`;
				listeners.set(sessionId, opts.listener);
				return { sessionId };
			},
			updateListener(sessionId, patch) {
				const l = listeners.get(sessionId);
				if (l) Object.assign(l, patch);
			},
			async setConfig() {},
			async prompt(sessionId) {
				promptCountsBySid.set(sessionId, (promptCountsBySid.get(sessionId) ?? 0) + 1);
				listeners.get(sessionId)?.onDelta?.(`Reply #${promptCountsBySid.get(sessionId)} on ${sessionId}`, false);
				return { stopReason: "end_turn" };
			},
			cancel() {},
			async closeSession(sessionId) {
				closedSids.push(sessionId);
				listeners.delete(sessionId);
			},
		};

		const agyModel: Model<Api> = {
			id: "gemini-4-neon",
			name: "Gemini 4 Neon",
			api: ANTIGRAVITY_API,
			provider: ANTIGRAVITY_PROVIDER,
			baseUrl: "",
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			reasoning: false,
			contextWindow: 1_048_576,
			maxTokens: 16_384,
		};
		const agyStreamFn = createAntigravityStreamFunction({ getConnection: () => fakeClient });
		const engine: PiEngine = { model: agyModel, streamFn: agyStreamFn };
		const service = createSideChatService({
			chatStore,
			engineFor: async () => engine,
			instructions: () => "SIDE-SYS",
		});

		// Thread 1 Turn 1 -> opens side-acp-1
		const r1 = await drainNdjson(
			await service.ask(chat.id, {
				anchor: { messageId: seg1.id, partId: `${seg1.id}-t0`, blockIndex: 0, blockText: "Segment one prose." },
				text: "First question",
				quotes: [],
			}),
		);
		const t1Id = (r1.at(-1)!.thread as { id: string }).id;
		assert.equal(sidCounter, 1);

		// Thread 1 Turn 2 -> REUSES warm side-acp-1 (0 new sessions!)
		await drainNdjson(await service.ask(chat.id, { threadId: t1Id, text: "Follow-up question", quotes: [] }));
		assert.equal(sidCounter, 1, "Consecutive side-chat turn on Antigravity MUST reuse warm ACP session");
		assert.equal(promptCountsBySid.get("side-acp-1"), 2);

		// Thread 2 (parallel thread on segment 2) -> gets its OWN isolated session side-acp-2!
		const r2 = await drainNdjson(
			await service.ask(chat.id, {
				anchor: { messageId: seg2.id, partId: `${seg2.id}-t0`, blockIndex: 0, blockText: "Segment two prose." },
				text: "Parallel thread question",
				quotes: [],
			}),
		);
		const t2Id = (r2.at(-1)!.thread as { id: string }).id;
		assert.notEqual(t2Id, t1Id);
		assert.equal(sidCounter, 2, "Parallel side thread gets its own isolated ACP session");

		// Thread 1 Turn 3 -> STILL reuses side-acp-1 without thrashing!
		await drainNdjson(await service.ask(chat.id, { threadId: t1Id, text: "Third question on T1", quotes: [] }));
		assert.equal(sidCounter, 2);
		assert.equal(promptCountsBySid.get("side-acp-1"), 3);
	});
});
