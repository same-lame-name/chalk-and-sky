/**
 * Workstream 5 Gates 4 & 5 — Lossless `graph-context` Compaction Pinning (`P-20`),
 * Rewritten `buildExtractionPedagogyNote` (`P-24`), Boundary-Triggered Extraction
 * Flush & Honest Failure Logging (`P-25`), and Extractor/Auditor Cache Retention +
 * In-Place Same-`sessionId` `submit-agent` Recovery (`P-26`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import {
	createAssistantMessageEventStream,
	type AssistantMessage,
	type Model,
	type StreamFunction,
} from "@earendil-works/pi-ai";

import { PATHS, SETTINGS_FILE } from "../config.ts";
import {
	newCurriculumContextMessage,
	newCurriculumDeltaMessage,
	newGraphContextMessage,
	newUserMessage,
	serializeForSummary,
	toLlmMessages,
	type LhMessage,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { graphStore } from "../src/store/graph.ts";
import { settingsStore } from "../src/store/settings.ts";
import { piModels, type PiEngine } from "../src/agent/models.ts";
import { buildExtractionPedagogyNote } from "../src/agent/subagents/extraction-stages.ts";
import { createExtractionPipeline } from "../src/agent/subagents/extraction.ts";
import { runSubmitAgent } from "../src/agent/subagents/submit-agent.ts";
import { ensureCompacted } from "../src/server/compaction.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	setLessonExtractionFlusher,
	startUnitSession,
} from "../src/server/curricula.ts";
import { buildFreshGraphContext, mergeGraphNodes } from "../src/server/graph.ts";
import { resolveEngine } from "../src/server/turn-dispatch.ts";
import {
	EXTRACTION_FLUSH_MIN_TOKENS,
	triggerExtraction,
} from "../src/server/turn-service.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	setLessonExtractionFlusher(undefined);
	fs.rmSync(SETTINGS_FILE, { force: true });
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

const TEST_MODEL: Model<"anthropic-messages"> = {
	id: "claude-sonnet-4-6",
	name: "Claude Sonnet 4.6",
	api: "anthropic-messages",
	provider: "anthropic",
	baseUrl: "https://api.anthropic.com",
	reasoning: false,
	input: ["text"],
	cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
	contextWindow: 200_000,
	maxTokens: 8192,
};

function makeAssistantText(id: string, text: string, timestamp: number): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-6",
		content: [{ type: "text", text }],
		usage: {
			input: 100,
			output: 50,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 150,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	} as LhMessage;
}

describe("WS-5 Gate 4 — Lossless graph-context Compaction Pinning (P-20)", () => {
	it("pins graph-context ahead of compaction summary, canonicalizes merged aliases via refreshedGraphContext, and emits pinned placeholder in serializeForSummary", async () => {
		useIsolatedDataDir("lh-ws5-p20-");

		graphStore.appendNode({
			id: "n_old_star",
			name: "Old Energy Conservation",
			statement: "Old statement.",
			aliases: [],
			createdAt: "2026-12-20T00:00:00.000Z",
			provenance: [],
		});
		graphStore.appendNode({
			id: "n_canon_star",
			name: "Mechanical Energy Conservation",
			statement: "$K + U = \\text{const}$ when only conservative forces do work.",
			aliases: [],
			createdAt: "2026-12-20T00:00:01.000Z",
			provenance: [],
		});

		const chat = chatStore.createChat("Energy Practice", "practice");
		const graphMarker = newGraphContextMessage(
			[{ id: "n_old_star", name: "Old Energy Conservation", statement: "Old statement." }],
			[],
		);

		assert.match(
			serializeForSummary([graphMarker]),
			/\[SYSTEM NOTE\] \[Selected Sky context pinned automatically\]/,
		);

		// Build a long transcript (> KEEP_RECENT_TOKENS) so compaction cuts cleanly past message 0 (graphMarker).
		const msgs: LhMessage[] = [graphMarker];
		const bigBody = "Detailed physics problem derivation and analysis. ".repeat(400);
		for (let i = 0; i < 12; i++) {
			msgs.push(newUserMessage(`Problem ${i}: ${bigBody}`));
			const aMsg = makeAssistantText(`a_${i}`, `Feedback ${i}: ${bigBody}`, 10_000 + i * 1000) as AssistantMessage & { id: string };
			aMsg.usage = {
				input: 45_000,
				output: 5_000,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 50_000,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			};
			msgs.push(aMsg as LhMessage);
		}
		chatStore.saveMessages(chat.id, msgs);

		// Merge n_old_star -> n_canon_star BEFORE compaction runs!
		const merged = mergeGraphNodes("n_old_star", "n_canon_star");
		assert.equal(merged.ok, true);

		const dummyEngine: PiEngine = {
			model: TEST_MODEL,
			level: "off",
			streamFn: (() => {
				throw new Error("should not call streamFn when summarize is injected");
			}) as unknown as StreamFunction,
		};

		await ensureCompacted(
			{
				chatStore,
				engine: dummyEngine,
				modelId: "anthropic:claude-sonnet-4-6",
				kind: "practice",
				thresholdTokens: 1_000,
				systemPromptTokens: 200,
				buildFreshGraphContext: (m) => buildFreshGraphContext(m),
				summarize: async () => ({
					summary: "## The learner's understanding\nPracticed energy conservation.",
					usage: {
						input: 500,
						output: 80,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 580,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
				}),
			},
			chat.id,
		);

		const after = chatStore.getChat(chat.id)!;
		const wire = toLlmMessages(after.messages as never);
		const headText =
			Array.isArray(wire[0]?.content) && wire[0]!.content[0]?.type === "text"
				? wire[0]!.content[0].text
				: "";

		assert.match(headText, /\[n_canon_star\] Mechanical Energy Conservation/, "Compaction head must pin canonicalized Sky star ID & live statement");
		assert.ok(!headText.includes("[n_old_star]"), "Merged alias ID must be replaced by canonical ID");
		assert.match(headText, /\[SESSION HISTORY COMPACTED\]/);
	});
});

describe("WS-5 Gate 5 — Extraction Pedagogy Context (P-24), Boundary Flush & Failure Logging (P-25), and Cache/Recovery Hygiene (P-26)", () => {
	it("extracts real buildUnitContextText headers, pedagogical spine, curriculum-delta, graph-context IDs, and record_lesson_evidence gaps under 2,800 chars (P-24)", () => {
		const ctxMsg = newCurriculumContextMessage(
			[
				"[Curriculum context] Curriculum: \"Classical Mechanics\" (id: curr_1, revision: 2)",
				"Active step: [3.1] \"Newton's Laws\" (unitId: u1, slug: newtons-laws, status: in_progress)",
				"Step summary: Isolate forces honestly on free-body diagrams.",
				"Prerequisites:",
				"- [2.1] Kinematics (solid) — Sky stars: Acceleration ([sky:n_accel_01])",
				"Verifiable objectives for this step:",
				"- [obj_nl_1] (unassessed) Draw honest free-body diagrams",
				"Pedagogical spine for this step:",
				"- Author lens: Check limiting cases before trusting algebra.",
				"- Key derivations:\n  - Coupled block tension jump",
				"- Notation conventions: T for tension, N for normal",
				"Grounded source anchors for this step:",
				"- [source:csrc_morin#p45-51] pp. 45-51 [exposition]",
			].join("\n"),
			{ curriculumId: "curr_1", unitId: "u1", role: "lesson", revision: 2 },
		);

		const deltaMsg = newCurriculumDeltaMessage(
			[
				"[Curriculum update] Step updated (rev 2 -> rev 3)",
				"- [obj_nl_2] (unassessed) Resolve inclined plane components",
				"Linked Sky stars: [sky:n_delta_star]",
			].join("\n"),
			{
				curriculumId: "curr_1",
				unitId: "u1",
				role: "lesson",
				fromRevision: 2,
				toRevision: 3,
				changedAreas: ["objectives", "sky"],
				watermark: { curriculumRevision: 3, sourcesFingerprint: "s1" },
			},
		);

		const graphMsg = newGraphContextMessage(
			[{ id: "n_pick_01", name: "Inertia", statement: "Zero net force implies constant velocity." }],
			[],
		);

		const evidenceMsg: LhMessage = {
			id: "m_ev",
			role: "assistant",
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-sonnet-4-6",
			content: [
				{
					type: "toolCall",
					id: "tc_rle",
					name: "record_lesson_evidence",
					arguments: {
						nodeId: "fbds",
						modality: "drawing",
						status: "gap",
						evidenceSummary: "Missing normal force on incline",
						misconception: "Drew normal force vertically instead of perpendicular to the ramp",
					},
				},
			],
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "stop",
			timestamp: 1000,
		} as LhMessage;

		const note = buildExtractionPedagogyNote([ctxMsg, deltaMsg, graphMsg, evidenceMsg]);
		assert.ok(note.length <= 2_800, `Pedagogy note exceeded 2,800 chars: ${note.length}`);
		assert.match(note, /Verifiable objectives for this step:/);
		assert.match(note, /obj_nl_1/);
		assert.match(note, /obj_nl_2/);
		assert.match(note, /Grounded source anchors for this step:/);
		assert.match(note, /Pedagogical spine for this step:/);
		assert.match(note, /Author lens:/);
		assert.match(note, /n_accel_01/);
		assert.match(note, /n_delta_star/);
		assert.match(note, /n_pick_01/);
		assert.match(note, /Drew normal force vertically instead of perpendicular to the ramp/);
	});

	it("fires boundary-triggered extraction flush on concise completed Lessons and on Practice launch, and records real stage models/errors without ghost rows (P-25)", async () => {
		useIsolatedDataDir("lh-ws5-p25-");

		// 1. Concise ~1,500-token lesson (below 4,096 default chunkTokens, above 400 minTokens)
		const lessonChat = chatStore.createChat("Concise Lesson", "teach");
		const prose = "Binary search maintains an invariant over a sorted interval and halves the search space each iteration. ".repeat(60);
		chatStore.saveMessages(lessonChat.id, [
			newUserMessage("Teach me binary search"),
			makeAssistantText("a1", prose, 1000),
		]);

		const triggeredIds: string[] = [];
		const fakeExtraction = {
			startExtraction: async () => ({ status: "nothing_uncovered" as const }),
			runExtraction: async (id: string) => {
				triggeredIds.push(id);
				return { nodes: 1, chains: 0 };
			},
			importNotes: async () => ({ nodes: 0, chains: 0 }),
		};

		// Normal mid-lesson trigger (< 4096 tokens) does NOT fire
		assert.equal(
			triggerExtraction({ chatStore, graphStore }, fakeExtraction, lessonChat.id, 4096, {
				flush: false,
				allowInTest: true,
			}),
			false,
		);
		// Boundary flush (>= 400 tokens) DOES fire!
		assert.equal(EXTRACTION_FLUSH_MIN_TOKENS, 400);
		assert.equal(
			triggerExtraction({ chatStore, graphStore }, fakeExtraction, lessonChat.id, 4096, {
				flush: true,
				allowInTest: true,
			}),
			true,
		);
		assert.deepEqual(triggeredIds, [lessonChat.id]);

		// Trivial < 400-token chat does NOT fire even on flush
		const tinyChat = chatStore.createChat("Tiny", "teach");
		chatStore.saveMessages(tinyChat.id, [makeAssistantText("t1", "Hello there.", 1000)]);
		assert.equal(
			triggerExtraction({ chatStore, graphStore }, fakeExtraction, tinyChat.id, 4096, {
				flush: true,
				allowInTest: true,
			}),
			false,
		);

		// 2. Launching Unit Practice flushes unextracted linked Unit Lessons non-blockingly!
		const curr = createDraftCurriculum({ title: "Search", goal: "Binary Search" });
		proposeDraftStructure(curr.curriculum.id, {
			title: "Search",
			goal: "Binary Search",
			units: [{ slug: "bs", title: "Binary Search", objectives: ["Prove invariant"] }],
		});
		const act = activateDraftCurriculum(curr.curriculum.id);
		const unit = act.units[0]!;
		const uLesson = startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "lesson" });
		const flushedLessons: string[] = [];
		setLessonExtractionFlusher((cid) => flushedLessons.push(cid));
		startUnitSession({ curriculumId: act.curriculum.id, unitId: unit.id, role: "practice" });
		assert.deepEqual(flushedLessons, [uLesson.chat.id]);

		// 3. Step-1 provider failure persists real model ID + outcome: "failed" + sanitized error (NEVER model: "unknown")
		const failingEngine: PiEngine = {
			model: TEST_MODEL,
			level: "off",
			streamFn: (() => {
				const s = createAssistantMessageEventStream();
				queueMicrotask(() => {
					s.push({
						type: "error",
						reason: "error",
						error: {
							role: "assistant",
							api: TEST_MODEL.api,
							provider: TEST_MODEL.provider,
							model: TEST_MODEL.id,
							content: [],
							usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "error",
							errorMessage: "401 unauthorized invalid api key",
							timestamp: Date.now(),
						},
					});
					s.end();
				});
				return s;
			}) as unknown as StreamFunction,
		};

		const pipeline = createExtractionPipeline({
			chatStore,
			graphStore,
			extractor: failingEngine,
			auditor: failingEngine,
		});
		const failedRunStats = await pipeline.runExtraction(lessonChat.id);
		assert.deepEqual(failedRunStats, { nodes: 0, chains: 0 });
		const reloaded = chatStore.getChat(lessonChat.id)!;
		assert.equal(reloaded.extractions?.length, 1);
		const usageRow = reloaded.extractions![0]!;
		assert.equal(usageRow.outcome, "failed");
		assert.ok(usageRow.error && usageRow.error.length > 0, "Failed run must persist sanitized error message");
		assert.equal(usageRow.stages.extractor.model, "anthropic:claude-sonnet-4-6");
		assert.equal(usageRow.stages.auditor.model, "anthropic:claude-sonnet-4-6");

		// 4. Mid-run AbortError records outcome: "aborted" with real stage model IDs (never "unknown"),
		// while pre-dispatch config refusal (ModelsNotConfiguredError) writes ZERO ghost rows!
		const abortChat = chatStore.createChat("Aborted Chat", "teach");
		chatStore.saveMessages(abortChat.id, [makeAssistantText("ab1", prose, 1000)]);
		const abortEngine: PiEngine = {
			model: TEST_MODEL,
			level: "off",
			streamFn: (() => {
				const s = createAssistantMessageEventStream();
				queueMicrotask(() => {
					s.push({
						type: "error",
						reason: "aborted",
						error: {
							role: "assistant",
							api: TEST_MODEL.api,
							provider: TEST_MODEL.provider,
							model: TEST_MODEL.id,
							content: [],
							usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "aborted",
							timestamp: Date.now(),
						},
					});
					s.end();
				});
				return s;
			}) as unknown as StreamFunction,
		};
		const abortPipeline = createExtractionPipeline({
			chatStore,
			graphStore,
			extractor: abortEngine,
			auditor: abortEngine,
		});
		await abortPipeline.runExtraction(abortChat.id);
		const abortRec = chatStore.getChat(abortChat.id)!;
		assert.equal(abortRec.extractions?.length, 1);
		assert.equal(abortRec.extractions![0]!.outcome, "aborted");
		assert.equal(abortRec.extractions![0]!.stages.extractor.model, "anthropic:claude-sonnet-4-6");
		assert.equal(abortRec.extractions![0]!.stages.auditor.model, "anthropic:claude-sonnet-4-6");

		const unconfiguredChat = chatStore.createChat("Unconfigured Chat", "teach");
		chatStore.saveMessages(unconfiguredChat.id, [makeAssistantText("uc1", prose, 1000)]);
		const unconfiguredPipeline = createExtractionPipeline({
			chatStore,
			graphStore,
			engineFor: () => undefined,
		});
		await assert.rejects(() => unconfiguredPipeline.runExtraction(unconfiguredChat.id));
		assert.equal(
			chatStore.getChat(unconfiguredChat.id)?.extractions,
			undefined,
			"Pre-dispatch unconfigured model refusal must write 0 ghost rows",
		);
	});

	it("sets extractor/corpusCompiler retention to 'none', auditor to 'short', and reuses sessionId + message prefix on submit-agent recovery (P-26)", async () => {
		useIsolatedDataDir("lh-ws5-p26-");

		// 1. Verify resolveEngine retention rules across extractor, auditor, and corpusCompiler
		settingsStore.writeSettings({
			version: 1,
			models: {
				strong: { model: { provider: "anthropic", id: "claude-sonnet-4-6" }, cacheRetention: "long" },
				cheap: { model: { provider: "anthropic", id: "claude-haiku-4-5" }, cacheRetention: "long" },
			},
		});

		const models = piModels();
		const origStreamSimple = models.streamSimple.bind(models);
		const capturedRetentions = new Map<string, string | undefined>();
		(models as { streamSimple: typeof models.streamSimple }).streamSimple = ((
			model: Model<any>,
			_context: unknown,
			options?: { cacheRetention?: string },
		) => {
			capturedRetentions.set(activeRole, options?.cacheRetention);
			const s = createAssistantMessageEventStream();
			s.end();
			return s;
		}) as typeof models.streamSimple;
		let activeRole = "";
		try {
			for (const role of ["extractor", "auditor", "corpusCompiler"] as const) {
				activeRole = role;
				const eng = resolveEngine(role);
				assert.ok(eng, `Expected resolved engine for ${role}`);
				eng.streamFn(eng.model, { messages: [] } as never, {});
			}
		} finally {
			(models as { streamSimple: typeof models.streamSimple }).streamSimple = origStreamSimple;
		}
		assert.equal(capturedRetentions.get("extractor"), "none", "1-step extractor must force cacheRetention: 'none'");
		assert.equal(capturedRetentions.get("corpusCompiler"), "none", "WS-2 corpusCompiler must preserve cacheRetention: 'none'");
		assert.equal(capturedRetentions.get("auditor"), "short", "2-step auditor must force cacheRetention: 'short' (never 'long')");

		// 2. Verify submit-agent in-place recovery reuses the EXACT same sessionId and preserves Turn-1 prompt prefix!
		const seenSessionIds: Array<string | undefined> = [];
		const seenMessageCounts: number[] = [];
		const seenFirstUserContents: string[] = [];
		let callIdx = 0;

		const recoveryEngine: PiEngine = {
			model: TEST_MODEL,
			level: "off",
			streamFn: ((_model, context, options) => {
				callIdx++;
				seenSessionIds.push(options?.sessionId);
				const nonSystemMsgs = context.messages.filter((m) => m.role !== "system");
				seenMessageCounts.push(nonSystemMsgs.length);
				const firstMsg = nonSystemMsgs[0];
				const firstText =
					typeof firstMsg?.content === "string"
						? firstMsg.content
						: Array.isArray(firstMsg?.content) && firstMsg.content[0]?.type === "text"
							? firstMsg.content[0].text
							: "";
				seenFirstUserContents.push(firstText);

				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const msg: AssistantMessage =
						callIdx === 1
							? {
									role: "assistant",
									api: TEST_MODEL.api,
									provider: TEST_MODEL.provider,
									model: TEST_MODEL.id,
									content: [{ type: "text", text: '{"items":["printed as text instead of calling tool"]}' }],
									usage: { input: 200, output: 30, cacheRead: 0, cacheWrite: 0, totalTokens: 230, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
									stopReason: "stop",
									timestamp: Date.now(),
								}
							: {
									role: "assistant",
									api: TEST_MODEL.api,
									provider: TEST_MODEL.provider,
									model: TEST_MODEL.id,
									content: [{ type: "toolCall", id: "tc_sub_1", name: "submit_test", arguments: { ok: true } }],
									usage: { input: 20, output: 20, cacheRead: 200, cacheWrite: 0, totalTokens: 240, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
									stopReason: "toolUse",
									timestamp: Date.now(),
								};
					stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
					stream.end(msg);
				});
				return stream;
			}) as StreamFunction,
		};

		const submitted = await runSubmitAgent<{ ok: boolean }>({
			role: "extractor",
			toolName: "submit_test",
			toolDescription: "Submit test payload",
			parameters: Type.Object({ ok: Type.Boolean() }),
			fill: (v) => v as { ok: boolean },
			systemPrompt: "Test system prompt",
			prompt: "ORIGINAL_PREFIX_PAYLOAD",
			engine: recoveryEngine,
			signal: undefined,
			onStep: () => {},
			neverSubmitted: "never submitted",
		});

		assert.deepEqual(submitted, { ok: true });
		assert.equal(callIdx, 2, "Expected 1st text-only turn + 2nd in-place recovery turn");
		assert.ok(seenSessionIds[0], "sessionId must be assigned");
		assert.equal(seenSessionIds[1], seenSessionIds[0], "Recovery turn MUST reuse the exact same sessionId");
		assert.equal(seenFirstUserContents[0], "ORIGINAL_PREFIX_PAYLOAD");
		assert.equal(
			seenFirstUserContents[1],
			"ORIGINAL_PREFIX_PAYLOAD",
			"Recovery turn MUST preserve exact Turn-1 prompt prefix (append-only continuation, zero mutation)",
		);
		assert.equal(seenMessageCounts[0], 1);
		assert.equal(seenMessageCounts[1], 3, "Continuation carries [original user, assistant text, recovery user nudge]");
	});
});
