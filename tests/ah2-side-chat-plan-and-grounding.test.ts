/**
 * Phase 3 Aftermath — Package `AH-2` Verification Suite:
 *  1. Spoiler-safe Plan Map in Side-Chat Turn-0 `frozenLessonDoc` + append-only `lessonDelta`
 *     (0 bytes on unchanged turns; `[Lesson plan map updated]` only on plan status change).
 *  2. Precision-first Side-Chat Grounding (`strictAnd: true`, classroom/UI meta stopwords,
 *     active-unit `sourceAnchors` 1.5x boost, non-anchored BM25 floor < 1.25, >= 2 content terms
 *     Sky gate, zero noise on meta questions).
 *  3. Diagram-capable Side-Chat prompt (`mermaid` / `tikz`, never ASCII-only denial).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createFauxCore,
	fauxAssistantMessage,
	type AssistantMessage,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import {
	buildSideChatInitialContextState,
	formatSidePlanSnapshot,
	newUserMessage,
	sideChatLessonDelta,
	type LhMessage,
	type PlanTree,
	type QuestionAnswerData,
	type SideChatAnchor,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { indexCorpusSourceChunks, searchCorpusChunksFts } from "../src/store/corpus-chunks.ts";
import { composeSideChatInstructions } from "../src/agent/side-chat.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { createSideChatService } from "../src/server/side-chat.ts";
import { buildSidePerTurnReference } from "../src/server/side-chat-grounding.ts";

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
	return { ...fauxAssistantMessage("x"), content, stopReason: "stop", id: `msg_ah2_a${seq++}` } as LhMessage;
}
const textBlock = (text: string) => ({ type: "text" as const, text });
const callBlock = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({
	type: "toolCall",
	id,
	name,
	arguments: args as ToolCall["arguments"],
});
function toolResultMsg(toolCallId: string, toolName: string, details: unknown): LhMessage {
	return {
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details,
		isError: false,
		timestamp: Date.now(),
		id: `msg_ah2_r${seq++}`,
	} as unknown as LhMessage;
}

async function drainNdjson(res: Response): Promise<Array<{ type: string; thread?: unknown }>> {
	const body = await res.text();
	return body
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as { type: string; thread?: unknown });
}

const SAMPLE_TREE: PlanTree = {
	version: 1,
	nodes: [
		{ id: "falling-rocks", title: "Falling Rocks & Air Drag", summary: "Gravity vs inertia and quadratic drag" },
		{ id: "magnet-car", title: "Magnet Car", summary: "Internal vs external forces on a system" },
		{ id: "horse-buggy", title: "Horse and Buggy", summary: "Action-reaction pairs on distinct objects" },
	],
	edges: [
		{ from: "falling-rocks", to: "magnet-car" },
		{ from: "magnet-car", to: "horse-buggy" },
	],
};

function answeredQuizDetails(questionText: string): QuestionAnswerData {
	return {
		kind: "quiz",
		tool: "quiz",
		questionText,
		options: [
			{ index: 1, label: "Heavier sphere has higher terminal speed" },
			{ index: 2, label: "Both have identical terminal speed" },
		],
		dontKnow: false,
		answers: [{ index: 1, label: "Heavier sphere has higher terminal speed", value: "heavy" }],
		correct: true,
		correctIndices: [1],
		explanation: "At terminal speed D = mg, so 4m requires 4x drag and 2x speed.",
		confidence: 90,
		answeredAt: new Date().toISOString(),
	};
}

describe("AH-2 — Spoiler-Safe Plan Map in Side-Chat & KV-Cache Prefix Stability", () => {
	it("embeds Turn-0 plan snapshot spoiler-safely, emits 0 bytes when unchanged, and appends a delta only when plan status advances", () => {
		const m1 = newUserMessage("Teach me inertia and air drag.");
		const m2 = assistantMsg([
			textBlock("Let's start with Falling Rocks and how air drag scales with speed."),
			callBlock("q_open_1", "quiz", {
				type: "check",
				nodeId: "falling-rocks",
				question: "Two identical-diameter spheres (m and 4m) fall in air. Which has the higher terminal speed?",
				options: [
					{ label: "Heavier sphere (4m)", value: "heavy" },
					{ label: "Lighter sphere (m)", value: "light" },
				],
				correctAnswer: "heavy",
				explanation: "SECRET-AH2-EXPLANATION-DO-NOT-LEAK",
			}),
		]);
		const msgsT0: LhMessage[] = [m1, m2];

		const snap0 = formatSidePlanSnapshot(SAMPLE_TREE, msgsT0);
		assert.ok(snap0, "Expected non-null plan snapshot");
		assert.match(snap0.text, /Falling Rocks & Air Drag \(falling-rocks\)/);
		assert.match(snap0.text, /Magnet Car \(magnet-car\)/);
		assert.match(snap0.text, /\[Plan Map:/);

		const state0 = buildSideChatInitialContextState(msgsT0, undefined, SAMPLE_TREE);
		assert.match(state0.frozenLessonDoc, /### Current lesson plan map/);
		assert.match(state0.frozenLessonDoc, /Falling Rocks & Air Drag \(falling-rocks\)/);
		assert.match(state0.frozenLessonDoc, /Magnet Car \(magnet-car\)/);
		assert.match(state0.frozenLessonDoc, /OPEN question/);
		assert.doesNotMatch(state0.frozenLessonDoc, /SECRET-AH2-EXPLANATION-DO-NOT-LEAK/, "Spoiler law must hold on Turn 0");
		assert.equal(state0.lastPlanStatusSig, snap0.sig);

		// Unchanged main chat & unchanged plan status -> strictly 0 delta bytes!
		const unchanged = sideChatLessonDelta(msgsT0, state0, SAMPLE_TREE);
		assert.equal(unchanged.deltaText, "", "Unchanged plan & messages must emit 0 delta bytes");
		assert.equal(unchanged.nextState.frozenLessonDoc, state0.frozenLessonDoc);
		assert.equal(unchanged.nextState.lastPlanStatusSig, state0.lastPlanStatusSig);

		// Main chat advances: learner answers Falling Rocks and teacher poses an OPEN Magnet Car check
		const m3 = toolResultMsg(
			"q_open_1",
			"quiz",
			answeredQuizDetails("Two identical-diameter spheres (m and 4m) fall in air. Which has the higher terminal speed?"),
		);
		const m4 = assistantMsg([
			textBlock("Now let's test system boundaries with Magnet Car."),
			callBlock("q_open_2", "quiz", {
				type: "check",
				nodeId: "magnet-car",
				question: "Will hanging a magnet in front of an iron car make it accelerate?",
				options: [
					{ label: "Yes, forward", value: "yes" },
					{ label: "No, internal forces cancel", value: "no" },
				],
				correctAnswer: "no",
				explanation: "SECRET-MAGNET-CAR-KEY",
			}),
		]);
		const msgsT1: LhMessage[] = [m1, m2, m3, m4];

		const advanced = sideChatLessonDelta(msgsT1, unchanged.nextState, SAMPLE_TREE);
		assert.equal(advanced.nextState.frozenLessonDoc, state0.frozenLessonDoc, "frozenLessonDoc MUST never mutate");
		assert.match(advanced.deltaText, /### Lesson plan map updated/);
		assert.match(advanced.deltaText, /\[visited, verified\] Falling Rocks & Air Drag \(falling-rocks\)/);
		assert.match(advanced.deltaText, /\[current, unverified\] Magnet Car \(magnet-car\)/);
		assert.doesNotMatch(advanced.deltaText, /SECRET-MAGNET-CAR-KEY/, "Spoiler law must hold inside plan-advance delta");
		assert.notEqual(advanced.nextState.lastPlanStatusSig, state0.lastPlanStatusSig);

		// Follow-up check with no further changes -> back to 0 delta bytes!
		const idleAgain = sideChatLessonDelta(msgsT1, advanced.nextState, SAMPLE_TREE);
		assert.equal(idleAgain.deltaText, "", "Subsequent unchanged turn must emit 0 bytes");
		assert.equal(idleAgain.nextState.lastPlanStatusSig, advanced.nextState.lastPlanStatusSig);
	});

	it("threads record.tree through createSideChatService with byte-identical Turn-0 replay across plan advances", async () => {
		useIsolatedDataDir("lh-ah2-side-plan-svc-");

		const chat = chatStore.createChat("Unit 4.1 Plan Sync");
		chatStore.saveTree(chat.id, SAMPLE_TREE);
		const intro = assistantMsg([
			textBlock("Falling Rocks separates inertia from gravitational weight."),
			callBlock("q_svc_1", "quiz", {
				type: "check",
				nodeId: "falling-rocks",
				question: "Which sphere has higher terminal speed?",
				options: [
					{ label: "Heavy", value: "heavy" },
					{ label: "Light", value: "light" },
				],
				correctAnswer: "heavy",
				explanation: "SECRET-SVC-EXPLANATION",
			}),
		]);
		chatStore.saveMessages(chat.id, [newUserMessage("Start Unit 4.1"), intro]);

		const captured: TranscriptContext[] = [];
		const faux = createFauxCore({});
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (m, ctx, opts) => {
				captured.push(ctx);
				return faux.streamSimple(m, ctx, opts);
			},
		};
		const service = createSideChatService({
			chatStore,
			engineFor: async () => engine,
			instructions: () => composeSideChatInstructions(),
		});

		const anchor: SideChatAnchor = {
			messageId: intro.id,
			partId: `${intro.id}-t0`,
			blockIndex: 0,
			blockText: "Falling Rocks separates inertia from gravitational weight.",
		};

		// Turn 1: Side-chat sees Turn-0 plan map
		faux.appendResponses([fauxAssistantMessage("We are on Falling Rocks, with Magnet Car and Horse and Buggy ahead.")]);
		await drainNdjson(await service.ask(chat.id, { anchor, text: "Can you check Today's plan?", quotes: [] }));

		const threadAfterT1 = chatStore.getChat(chat.id)!.sideChats![0]!;
		assert.ok(threadAfterT1.lessonContext?.lastPlanStatusSig, "lastPlanStatusSig persisted in SQLite v12");
		const wireTurn0Call1 = JSON.stringify(captured[0]!.messages[1]!.content);
		assert.match(wireTurn0Call1, /### Current lesson plan map/);
		assert.match(wireTurn0Call1, /Falling Rocks & Air Drag/);
		assert.doesNotMatch(wireTurn0Call1, /SECRET-SVC-EXPLANATION/);

		// Turn 2 (no main chat or plan advance): 0-byte lessonDelta, byte-identical Turn-0
		faux.appendResponses([fauxAssistantMessage("Still on Falling Rocks.")]);
		await drainNdjson(await service.ask(chat.id, { threadId: threadAfterT1.id, text: "You have a better visual tool?", quotes: [] }));
		const threadAfterT2 = chatStore.getChat(chat.id)!.sideChats![0]!;
		assert.equal(threadAfterT2.messages[2]!.lessonDelta, undefined, "No lessonDelta when nothing changed");
		assert.equal(threadAfterT2.messages[2]!.groundingSnippet, undefined, "No noise grounding on meta question");
		assert.equal(JSON.stringify(captured[1]!.messages[1]!.content), wireTurn0Call1, "Turn-0 wire prefix stays 100% byte-identical");

		// Advance main chat plan status -> Turn 3 receives ### Lesson plan map updated
		const msgs = chatStore.getChat(chat.id)!.messages;
		chatStore.saveMessages(chat.id, [
			...msgs,
			toolResultMsg("q_svc_1", "quiz", answeredQuizDetails("Which sphere has higher terminal speed?")),
			assistantMsg([
				textBlock("Moving on to Magnet Car."),
				callBlock("q_svc_2", "quiz", {
					type: "check",
					nodeId: "magnet-car",
					question: "Does the magnet car move?",
					options: [
						{ label: "No", value: "no" },
						{ label: "Yes", value: "yes" },
					],
					correctAnswer: "no",
					explanation: "SECRET-SVC-MAGNET",
				}),
			]),
		]);

		faux.appendResponses([fauxAssistantMessage("Falling Rocks is now visited; Magnet Car is current.")]);
		await drainNdjson(await service.ask(chat.id, { threadId: threadAfterT1.id, text: "Where are we on the map now?", quotes: [] }));
		const threadAfterT3 = chatStore.getChat(chat.id)!.sideChats![0]!;
		assert.equal(JSON.stringify(captured[2]!.messages[1]!.content), wireTurn0Call1, "Turn-0 stays 100% byte-identical even after plan advance");
		assert.match(threadAfterT3.messages[4]!.lessonDelta ?? "", /### Lesson plan map updated/);
		assert.match(threadAfterT3.messages[4]!.lessonDelta ?? "", /\[visited, verified\] Falling Rocks & Air Drag/);
		assert.doesNotMatch(threadAfterT3.messages[4]!.lessonDelta ?? "", /SECRET-SVC-MAGNET/);
	});
});

describe("AH-2 — Precision-First Side-Chat Grounding & Strict FTS5", () => {
	it("supports strictAnd in searchCorpusChunksFts() to eliminate OR-fallback prefix explosions", () => {
		useIsolatedDataDir("lh-ah2-fts-strict-");

		const src = curriculumStore.createCorpusSource({
			title: "Mechanics Textbook",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 2048,
			extractedMarkdown: [
				"<!-- page: 14 -->\n# Physicist Toolkit\n\nThese mathematical tools prepare us for kinematics and vectors.",
				"<!-- page: 53 -->\n# Inclined Plane Friction\n\nA block rests on an accelerated inclined plane where static friction may point up or down the plane.",
			].join("\n\n"),
		});
		indexCorpusSourceChunks(src.id, src.title, src.extractedMarkdown);

		// Default (strictAnd: false) falls back to OR so "plan" matches "plane" via prefix!
		const loose = searchCorpusChunksFts("plan successor", { sourceIds: [src.id], limit: 4 });
		assert.ok(loose.length > 0, "Default FTS5 falls back to OR prefix match");

		// strictAnd: true skips OR fallback completely -> 0 hits!
		const strict = searchCorpusChunksFts("plan successor", { sourceIds: [src.id], limit: 4, strictAnd: true });
		assert.equal(strict.length, 0, "strictAnd: true must skip OR fallback and return 0 false-positive hits");
	});

	it("returns undefined on UI/meta questions, boosts active-unit sourceAnchors, filters weak non-anchored hits, and blocks unrelated SHM Sky stars", () => {
		useIsolatedDataDir("lh-ah2-grounding-precision-");

		const curr = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master Newtonian mechanics from first principles",
			architectChatId: chatStore.createChat("Architect", "curriculum-architect").id,
		});
		const textbook = curriculumStore.createCorpusSource({
			title: "Mechanics_Intuition_First_Principles_and_Rigor",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 4096,
			extractedMarkdown: [
				"<!-- page: 14 -->\n# The Physicist's Toolkit\n\nEssential geometry tools and small-angle approximations for inclined plane diagrams.",
				"<!-- page: 18 -->\n# 1D Kinematics\n\nNow we put those tools to work describing motion along a straight line and dragster speed graphs.",
				"<!-- page: 20 -->\n# Speed Ain't Acceleration\n\nAs the hill slope flattens, speed grows while tangential acceleration shrinks.",
				"<!-- page: 45 -->\n# 4.1 Intuition Before Equations\n\nFalling Rocks: gravity pulls harder on a boulder, while inertia resists acceleration proportionally.",
				"<!-- page: 46 -->\n## Quadratic Air Drag and Terminal Speed\n\nFor falling spheres in air, quadratic air drag force scales with cross-sectional diameter squared and speed squared, so a heavier sphere of equal diameter reaches a higher terminal speed.",
				"<!-- page: 53 -->\n# Accelerated Inclined Plane\n\nA block sits on a plane; friction may point up or down the plane depending on acceleration.",
				"<!-- page: 80 -->\n# Appendix: Aerodynamic Scaling Notes\n\nQuadratic air drag also depends on fluid density, object diameter, and speed in high-Reynolds flow.",
			].join("\n\n"),
		});
		indexCorpusSourceChunks(textbook.id, textbook.title, textbook.extractedMarkdown);
		curriculumStore.attachSource(curr.id, textbook.id, "full");

		const snap = curriculumStore.replaceDraftStructure(curr.id, {
			milestones: [],
			units: [
				{
					slug: "inertia-systems-action-reaction",
					title: "Inertia, Systems, and Action-Reaction",
					summary: "Falling Rocks, Magnet Car, Horse and Buggy",
					milestoneId: null,
					orderIndex: 0,
					prereqIds: [],
					objectives: [{ id: "obj_1", text: "Explain inertia and quadratic air drag", status: "unassessed" }],
					skyNodeIds: [],
					sourceAnchors: [
						{
							sourceId: textbook.id,
							pageStart: 45,
							pageEnd: 49,
							section: "4.1 Intuition Before Equations",
							kind: "exposition",
						},
					],
				},
			],
		});
		const unit = snap!.units[0]!;

		const lessonChat = chatStore.createChat("Unit 4.1 Lesson");
		curriculumStore.linkUnitSession({
			curriculumId: curr.id,
			unitId: unit!.id,
			chatId: lessonChat.id,
			role: "lesson",
		});

		// Seed both an on-topic Sky star and the exact unrelated SHM star observed in data-smoke!
		graphStore.appendNode({
			id: "n_shm_unrelated",
			name: "$a=p-qx$ is simple harmonic motion",
			statement: "The motion described by $a = p - qx$ is simple harmonic about equilibrium $x = p/q$ with frequency $\\omega = \\sqrt{q}$.",
			aliases: [],
			createdAt: "2026-12-25T00:00:00.000Z",
			provenance: [{ chatId: lessonChat.id, messageId: "m0" }],
		});
		graphStore.appendNode({
			id: "n_quad_drag",
			name: "Quadratic air drag",
			statement: "At ordinary speeds, air drag scales with diameter squared and speed squared: $D \\propto d^2 v^2$.",
			aliases: [],
			createdAt: "2026-12-25T00:00:00.000Z",
			provenance: [{ chatId: lessonChat.id, messageId: "m1" }],
		});

		// Meta questions MUST return undefined (0 noise bytes), even when quotes are attached!
		assert.equal(
			buildSidePerTurnReference({
				chatId: lessonChat.id,
				questionText: "You have a better visual tool?",
				quotes: ["The drag arrow is fixed by the outline and the speed."],
			}),
			undefined,
			"Meta visual-tool question must return undefined (0 noise bytes)",
		);
		assert.equal(
			buildSidePerTurnReference({
				chatId: lessonChat.id,
				questionText: "In Today's plan, the nodes are shown as Still ahead",
			}),
			undefined,
			"Meta plan-panel question must return undefined (0 noise bytes)",
		);
		assert.equal(
			buildSidePerTurnReference({
				chatId: lessonChat.id,
				questionText:
					'In "Today\'s plan" attached on the lesson, the nodes are shown as "Still ahead" despite us closing the successor, can you check the today\'s plan and help me make sense of it',
			}),
			undefined,
			"Exact data-smoke plan question must return undefined (no inclined-plane p.53 leak)",
		);
		assert.equal(
			buildSidePerTurnReference({
				chatId: lessonChat.id,
				questionText: 'If those are not re-taught they should be shown as "done" in my map right? Or are we planning to visit them?',
			}),
			undefined,
			"Meta map-status question must return undefined (no inclined-plane p.52/p.14 leak)",
		);
		assert.equal(
			buildSidePerTurnReference({
				chatId: lessonChat.id,
				questionText: "Can you draw a quick diagram for this? Which option is correct?",
			}),
			undefined,
			"Diagram/spoiler-bait meta questions must return undefined (0 noise bytes)",
		);

		// Substantive physics question: returns Unit 4.1 anchored drag excerpt (p. 46 ranked ahead of p. 80) + Quadratic air drag Sky star, NEVER SHM!
		const dragRef = buildSidePerTurnReference({
			chatId: lessonChat.id,
			questionText: "why does quadratic air drag scale with diameter and speed?",
		});
		assert.ok(dragRef, "Expected on-topic grounding reference for quadratic air drag question");
		assert.match(dragRef, /#p46/, "Active-unit sourceAnchor (p. 46) must be retrieved and prioritized");
		assert.doesNotMatch(dragRef, /n_shm_unrelated|simple harmonic motion/i, "Unrelated SHM Sky star must never appear");
		assert.doesNotMatch(dragRef, /#p53|#p18|#p14/, "Off-topic inclined plane / toolkit pages must never appear");

		// Drag feedback question with "grows"/"competing"/"items": must NEVER pull in unrelated SHM Sky star!
		const feedbackRef = buildSidePerTurnReference({
			chatId: lessonChat.id,
			questionText:
				'"It never grows enough" how can we say that concretely? We have two competing items: drag force cutting gravitational acceleration vs larger speed.',
		});
		if (feedbackRef) {
			assert.doesNotMatch(feedbackRef, /n_shm_unrelated|simple harmonic motion/i, "SHM Sky star must be blocked by >=2 content terms gate");
		}
	});

	it("drops weak non-anchored corpus chunks below the BM25 1.25 floor while keeping anchored chunks", () => {
		useIsolatedDataDir("lh-ah2-bm25-floor-");

		const curr = curriculumStore.createCurriculum({
			title: "Mechanics BM25",
			goal: "Test BM25 floor",
			architectChatId: chatStore.createChat("Architect", "curriculum-architect").id,
		});
		// Create a multi-chunk corpus where common terms ("motion", "object") appear in most chunks -> low IDF -> score ~ 1.0 < 1.25!
		const repeatedChunks = Array.from({ length: 6 }, (_, i) =>
			`<!-- page: ${i + 1} -->\n# Section ${i + 1}\n\nEvery object in motion follows basic motion principles for an object in classical motion.`,
		);
		const src = curriculumStore.createCorpusSource({
			title: "Repetitive Mechanics Notes",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 2048,
			extractedMarkdown: repeatedChunks.join("\n\n"),
		});
		indexCorpusSourceChunks(src.id, src.title, src.extractedMarkdown);
		curriculumStore.attachSource(curr.id, src.id, "full");

		const snap = curriculumStore.replaceDraftStructure(curr.id, {
			milestones: [],
			units: [
				{
					slug: "anchored-unit",
					title: "Anchored Unit",
					summary: "Anchored to page 99 only (outside pages 1-6)",
					milestoneId: null,
					orderIndex: 0,
					prereqIds: [],
					objectives: [{ id: "obj_1", text: "Test", status: "unassessed" }],
					skyNodeIds: [],
					sourceAnchors: [{ sourceId: src.id, pageStart: 99, pageEnd: 100 }],
				},
			],
		});
		const unit = snap!.units[0]!;
		const chat = chatStore.createChat("BM25 Floor Lesson");
		curriculumStore.linkUnitSession({
			curriculumId: curr.id,
			unitId: unit!.id,
			chatId: chat.id,
			role: "lesson",
		});

		// Verify raw strictAnd FTS5 returns hits with score < 1.25 because "motion" and "object" appear in 100% of chunks
		const rawHits = searchCorpusChunksFts("motion object", { sourceIds: [src.id], limit: 6, strictAnd: true });
		assert.ok(rawHits.length > 0 && rawHits.every((h) => h.score < 1.25), "Expected degenerate BM25 score < 1.25 on ubiquitous terms");

		// Because none of pages 1-6 overlap the unit anchor (p. 99-100), all weak non-anchored hits must be dropped -> undefined!
		const ref = buildSidePerTurnReference({
			chatId: chat.id,
			questionText: "How does motion of an object behave?",
		});
		assert.equal(ref, undefined, "Weak non-anchored chunks below BM25 floor (1.25) must be dropped");
	});
});

describe("AH-2 — Diagram-Capable Side-Chat Prompt", () => {
	it("instructs Side-Chat to embed compact mermaid/tikz diagrams instead of ASCII-only disclaimers", () => {
		const prompt = composeSideChatInstructions();
		assert.match(prompt, /## Compact Formatting, Citations & Diagrams/);
		assert.match(prompt, /```mermaid/);
		assert.match(prompt, /```tikz/);
		assert.match(prompt, /\\begin\{tikzpicture\}/);
		assert.match(prompt, /25 lines/);
		assert.match(prompt, /ASCII/i);
		assert.ok(
			prompt.indexOf("## Side-answer brevity") > prompt.indexOf("```tikz"),
			"Side-answer brevity appendix must remain at the end of composed instructions",
		);
	});
});
