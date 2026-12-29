/**
 * Workstream 6 Gate 3 — Synthetic `v8 → v12` Migration,
 * Persistent Cross-Respawn Job Budgets, Graceful Zero-Tool Cutoff Synthesis,
 * Event-Driven Question-Gate Parking & Research/PDF Brief Corpus Indexing (`P-29`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import {
	createAssistantMessageEventStream,
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type AssistantMessage,
	type SimpleStreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import {
	buildSubagentSteer,
	totalJobTokens,
	type JobRecord,
	type LhMessage,
	type ResearchResult,
	type SteerMessage,
} from "../src/core/index.ts";
import {
	closeWorkbenchDbsUnder,
	CURRENT_DB_SCHEMA_VERSION,
	withDb,
} from "../src/store/sqlite/db.ts";
import { chatStore, onChatQuestionCleared } from "../src/store/chats.ts";
import { jobStore } from "../src/store/jobs.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { listChatSources, searchCorpusChunksFts } from "../src/store/corpus-chunks.ts";
import type { PiEngine } from "../src/agent/models.ts";
import { createJobRunner, researchModelOverride } from "../src/agent/subagents/runner.ts";
import { runResearcherAgent } from "../src/agent/subagents/researcher.ts";
import { runPdfReaderAgent } from "../src/agent/subagents/pdf-reader.ts";
import {
	deliverJobResult,
	discardChatDeliveries,
	recoverStaleJobs,
	setJobRespawn,
	setTurnRunner,
} from "../src/server/jobs.ts";
import { persistJobBriefToChatCorpus } from "../src/server/job-brief-corpus.ts";
import { seedSyntheticV8Fixture } from "./helpers/synthetic-v8-fixture.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function useIsolatedDataDir(prefix: string): string {
	const dir = makeTempDir(prefix);
	(PATHS as { data: string }).data = dir;
	return dir;
}

function resetSweepThrottle(): void {
	const g = globalThis as { __lhWakePipeline?: { lastSweepAt: number } };
	if (g.__lhWakePipeline) g.__lhWakePipeline.lastSweepAt = 0;
}

afterEach(() => {
	researchModelOverride.current = undefined;
	setJobRespawn(() => {});
	setTurnRunner(async () => 200);
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("WS-6 Gate 3 — Synthetic v8→v12 Migration, Job Budgets, Cutoff Synthesis, Question Parking & Brief Corpus (P-29)", () => {
	it("migrates synthetic v8 fixture (v8 -> v13) with 0 FK violations and all 5 new v12 columns", () => {
		const isoDir = makeTempDir("lh-ws6-synth-v12-");
		seedSyntheticV8Fixture(isoDir);

		const before = new DatabaseSync(path.join(isoDir, "workbench.db"));
		const preVer = Number((before.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
		assert.equal(preVer, 8);
		before.close();

		withDb((db) => {
			const postVer = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number })?.user_version ?? 0);
			assert.equal(postVer, CURRENT_DB_SCHEMA_VERSION);
			assert.equal(postVer, 13);

			const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
			assert.equal(fkIssues.length, 0, `Unexpected FK violations: ${JSON.stringify(fkIssues)}`);

			const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string };
			assert.equal(integrity.integrity_check, "ok");

			const jobCols = new Set(
				(db.prepare(`PRAGMA table_info(jobs)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			for (const col of ["attempt_count", "max_attempts", "step_budget", "token_budget"]) {
				assert.ok(jobCols.has(col), `jobs.${col} must exist after v12 migration`);
			}

			const sideCols = new Set(
				(db.prepare(`PRAGMA table_info(side_chat_threads)`).all() as Array<{ name: string }>).map((c) => c.name),
			);
			assert.ok(sideCols.has("lesson_context_json"), "side_chat_threads.lesson_context_json must exist after v12 migration");
		}, isoDir);
	});

	it("preserves pre-crash job.usage across respawn, increments attemptCount, and stops honestly when budget exhausts", async () => {
		useIsolatedDataDir("lh-ws6-job-budget-");
		const chat = chatStore.createChat("Budget Recovery");
		chatStore.saveMessages(chat.id, [{ id: "u1", role: "user", content: "research", timestamp: 1 } as never]);

		// 1. Pre-crash job with 10 steps & 100k tokens already spent
		const job = jobStore.createJob({
			kind: "research",
			chatId: chat.id,
			toolCallId: "tc_bud_1",
			input: { question: "What is B-tree branching factor?" },
			maxAttempts: 2,
			stepBudget: 12,
			tokenBudget: 200_000,
		});
		jobStore.updateJob(job.id, {
			usage: {
				model: "faux:faux-1",
				inputTokens: 80_000,
				outputTokens: 20_000,
				cacheReadTokens: 0,
				cacheWriteTokens: 0,
				reasoningTokens: 0,
				steps: 10,
			},
		});

		const respawned: string[] = [];
		setJobRespawn((id) => respawned.push(id));
		resetSweepThrottle();
		recoverStaleJobs();

		assert.deepEqual(respawned, [job.id]);
		const afterFirstRecover = jobStore.getJob(job.id)!;
		assert.equal(afterFirstRecover.attemptCount, 2, "attemptCount incremented on respawn");
		assert.equal(afterFirstRecover.usage?.steps, 10);

		// Run the respawned job: usageTotals MUST hydrate from saved 10 steps (landing at 11 steps, NOT resetting to 1!)
		const faux = createFauxCore({});
		faux.setResponses([
			fauxAssistantMessage([fauxText("## Summary\nB-tree branching factor depends on page size.\n\n## Findings\n1. Nodes fit inside disk pages. [Docs](https://example.com/btree)\n\n## Sources\n- Kept: Docs (https://example.com/btree) — authoritative\n\n## Gaps\nNone.")]),
		]);
		researchModelOverride.current = { model: faux.getModel(), streamFn: faux.streamSimple };
		const delivered: SteerMessage[] = [];
		const indexedSources: string[] = [];
		const runner = createJobRunner({
			chatStore,
			jobStore,
			deliver: async (s) => {
				delivered.push(s);
			},
			onJobCompleted: (j, r) => {
				const sid = persistJobBriefToChatCorpus(j, r);
				if (sid) indexedSources.push(sid);
			},
		});
		await runner.runJob(job.id);
		const finished = jobStore.getJob(job.id)!;
		assert.equal(finished.status, "done");
		assert.equal(finished.usage?.steps, 11, "Respawned run accumulated atop pre-crash 10 steps instead of resetting to 1");
		assert.ok(totalJobTokens(finished.usage) > 100_000);
		assert.equal(delivered.length, 1);
		assert.equal(indexedSources.length, 1, "Clean research brief >= 200 chars indexed into corpus_sources");

		// 2. Exhausted job (attemptCount >= maxAttempts) MUST NOT respawn — marks error + failure steer!
		const job2 = jobStore.createJob({
			kind: "research",
			chatId: chat.id,
			toolCallId: "tc_bud_2",
			maxAttempts: 2,
			attemptCount: 2,
		});
		const respawned2: string[] = [];
		setJobRespawn((id) => respawned2.push(id));
		const failedSteers: LhMessage[] = [];
		setTurnRunner(async (_cid, input) => {
			if (input.type === "steers") failedSteers.push(...input.steers);
			return 200;
		});
		resetSweepThrottle();
		recoverStaleJobs();

		assert.equal(respawned2.includes(job2.id), false, "Exhausted job must never respawn");
		const exhausted = jobStore.getJob(job2.id)!;
		assert.equal(exhausted.status, "error");
		assert.equal(exhausted.activity, "budget exhausted");
		assert.equal(exhausted.delivery?.kind, "failure");
		assert.match(exhausted.error ?? "", /retry or token budget/i);
		discardChatDeliveries(chat.id);
	});

	it("runs 1 zero-tool synthesis call on the SAME sessionId when researcher or pdf-reader hits maxTurns/tokenBudget", async () => {
		useIsolatedDataDir("lh-ws6-cutoff-synth-");

		// 1. Researcher hits maxSteps: 1 on a tool-calling turn -> triggers zero-tool synthesis on same sessionId!
		const seenSessions: Array<string | undefined> = [];
		const seenToolCounts: number[] = [];
		const faux = createFauxCore({});
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("web_search", { query: "Gauss-Bonnet theorem" }, { id: "ws_1" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxText("## Summary\nSynthesized Gauss-Bonnet brief from gathered evidence.")]),
		]);
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (m, ctx: TranscriptContext, opts?: SimpleStreamOptions) => {
				seenSessions.push(opts?.sessionId);
				const sys = ctx.messages[0] as { toolsAdded?: unknown[] } | undefined;
				seenToolCounts.push(sys?.toolsAdded?.length ?? 0);
				return faux.streamSimple(m, ctx, opts);
			},
		};
		const brief = await runResearcherAgent("Research Gauss-Bonnet", {
			engine,
			maxSteps: 1,
			search: () => ({
				id: "tavily",
				async search() {
					return [{ title: "Gauss-Bonnet", url: "https://example.org/gb", snippet: "Total curvature = 2pi chi" }];
				},
			}),
		});
		assert.match(brief, /Synthesized Gauss-Bonnet brief/);
		assert.equal(seenSessions.length, 2);
		assert.equal(seenSessions[0], seenSessions[1], "Synthesis call MUST reuse exact same sessionId");
		assert.ok(seenToolCounts[0]! > 0, "Initial research step had web tools");
		assert.equal(seenToolCounts[1], 0, "Cutoff synthesis call MUST run with tools: []");

		// 2. PDF reader hits maxIterations: 1 on pdf_extract -> triggers 1 zero-tool synthesis call on same sessionId!
		const pdfFixture = path.join(import.meta.dirname, "fixtures", "sample-3page.pdf");
		const pdfSessions: Array<string | undefined> = [];
		const pdfToolCounts: number[] = [];
		const pdfFaux = createFauxCore({});
		pdfFaux.setResponses([
			fauxAssistantMessage([fauxToolCall("pdf_extract", { pages: "1" }, { id: "pe_1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Synthesized PDF brief citing (p. 1).\n\nPages consulted: 1")]),
		]);
		const pdfEngine: PiEngine = {
			model: pdfFaux.getModel(),
			streamFn: (m, ctx: TranscriptContext, opts?: SimpleStreamOptions) => {
				pdfSessions.push(opts?.sessionId);
				const sys = ctx.messages[0] as { toolsAdded?: unknown[] } | undefined;
				pdfToolCounts.push(sys?.toolsAdded?.length ?? 0);
				return pdfFaux.streamSimple(m, ctx, opts);
			},
		};
		const pdfRes = await runPdfReaderAgent(
			{ path: pdfFixture, question: "Summarize page 1" },
			{ engine: pdfEngine, maxIterations: 1 },
		);
		assert.match(pdfRes.brief, /Synthesized PDF brief citing \(p\. 1\)/);
		assert.deepEqual(pdfRes.pagesRead, [1]);
		assert.equal(pdfSessions.length, 2);
		assert.equal(pdfSessions[0], pdfSessions[1], "PDF cutoff synthesis MUST reuse exact same sessionId");
		assert.ok(pdfToolCounts[0]! > 0);
		assert.equal(pdfToolCounts[1], 0, "PDF cutoff synthesis MUST run with tools: []");
	});

	it("parks pending deliveries cleanly behind pending_question=1 without background sweep churn, and wakes on answer", async () => {
		useIsolatedDataDir("lh-ws6-question-park-");
		const chat = chatStore.createChat("Parked Pending Question");
		chatStore.saveMessages(chat.id, [
			{ id: "u1", role: "user", content: "hi", timestamp: 1 } as never,
			{
				id: "a1",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "q_park",
						name: "quiz",
						arguments: {
							type: "check",
							nodeId: "n1",
							question: "Which value?",
							options: [
								{ label: "A", value: "a" },
								{ label: "B", value: "b" },
							],
							correctAnswer: "a",
							explanation: "A is right",
						},
					},
				],
				api: "openai-completions",
				provider: "openrouter",
				model: "test",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 2,
			} as unknown as LhMessage,
		]);
		assert.equal(chatStore.getChatMeta?.(chat.id)?.pendingQuestion, true);

		const job = jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "tc_park" });
		const res: ResearchResult = { brief: "Ready brief.", sources: [] };
		jobStore.updateJob(job.id, { result: res, status: "done", activity: "finished", delivery: { kind: "result", status: "pending" } });

		let wakeFired = 0;
		setTurnRunner(async (cid, input) => {
			wakeFired++;
			if (input.type === "steers") {
				const cur = chatStore.getChat(cid)!;
				chatStore.saveMessages(cid, [...cur.messages, ...input.steers]);
			}
			return 200;
		});

		// Background sweep skips pumping chats with pendingQuestion=true!
		resetSweepThrottle();
		recoverStaleJobs();
		const delivery = deliverJobResult(buildSubagentSteer(job, res));
		await new Promise((r) => setTimeout(r, 150));
		assert.equal(wakeFired, 0, "No wake while pending_question=1");

		// Learner answers the open quiz -> saveMessages clears pending_question (1 -> 0) and wakes immediately!
		const cur = chatStore.getChat(chat.id)!;
		chatStore.saveMessages(chat.id, [
			...cur.messages,
			{
				id: "r_park",
				role: "toolResult",
				toolCallId: "q_park",
				toolName: "quiz",
				content: [{ type: "text", text: "answered" }],
				details: { answer: "a", correct: true },
				isError: false,
				timestamp: 3,
			} as unknown as LhMessage,
		]);

		await delivery;
		assert.equal(wakeFired, 1, "Event-driven wake fired cleanly after learner answered");
		assert.equal(jobStore.getJob(job.id)?.delivery?.status, "delivered");
	});

	it("indexes clean Research/PDF briefs into corpus_sources + corpus_chunks_fts via chat_sources only (never curriculum_sources) and prunes on chat delete", () => {
		useIsolatedDataDir("lh-ws6-brief-corpus-");
		const chat = chatStore.createChat("Brief Corpus Chat");
		const job: JobRecord = {
			id: "job_brief_1",
			kind: "research",
			chatId: chat.id,
			toolCallId: "tc_b1",
			input: { question: "Symplectic integrators vs RK4" },
			status: "done",
			activity: "finished",
			createdAt: "2026-12-25T00:00:00.000Z",
			updatedAt: "2026-12-25T00:00:00.000Z",
		};
		const result: ResearchResult = {
			brief:
				"## Summary\nSymplectic integrators such as Störmer-Verlet conserve a shadow Hamiltonian over long astronomical timescales, whereas standard RK4 exhibits secular energy drift in Hamiltonian dynamical systems.\n\n## Findings\n1. Velocity Verlet is second-order and time-reversible.",
			sources: [{ title: "Hairer Geometric Numerical Integration", url: "https://example.org/hairer" }],
		};

		const sourceId = persistJobBriefToChatCorpus(job, result);
		assert.ok(sourceId, "Clean research brief >= 200 chars must be indexed");

		// Linked via chat_sources (visible to read_material), NEVER curriculum_sources!
		const chatSources = listChatSources(chat.id);
		assert.equal(chatSources.length, 1);
		assert.equal(chatSources[0]!.id, sourceId);
		assert.equal(chatSources[0]!.sourceMeta?.originJobId, job.id);
		assert.equal(chatSources[0]!.sourceMeta?.originJobKind, "research");

		const currLinks = withDb((db) =>
			Number((db.prepare(`SELECT COUNT(*) AS n FROM curriculum_sources WHERE corpus_source_id = ?`).get(sourceId) as { n: number }).n),
		);
		assert.equal(currLinks, 0, "Research briefs must never pollute curriculum_sources");

		// Immediately searchable via FTS5!
		const hits = searchCorpusChunksFts("shadow Hamiltonian Verlet", { sourceIds: [sourceId] });
		assert.ok(hits.length > 0, "Indexed research brief must be searchable via corpus_chunks_fts");

		// Deleting the chat prunes the unreferenced brief corpus_source cleanly via WS-1 purgeChatRecordTx!
		chatStore.deleteChat(chat.id);
		assert.equal(curriculumStore.getCorpusSource(sourceId), null, "Unreferenced research brief pruned on chat delete");
	});

	it("does not double-count tokenBudget on single steps and still runs cutoff synthesis when a toolUse turn includes a short text preamble", async () => {
		useIsolatedDataDir("lh-ws6-token-budget-preamble-");
		const seenToolCounts: number[] = [];
		const faux = createFauxCore({});
		const makeUsage = (input: number, output: number) => ({
			input,
			output,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: input + output,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		});
		faux.setResponses([
			// Step 1: 210k tokens (< 400k budget — must NOT prematurely cut off if not double-counted!)
			fauxAssistantMessage(
				[fauxText("Searching primary sources..."), fauxToolCall("web_search", { query: "Noether theorem" }, { id: "ws_p1" })],
				{ stopReason: "toolUse" },
			),
			// Step 2: +210k = 420k tokens (>= 400k budget) WITH a brief prose preamble alongside toolUse!
			fauxAssistantMessage(
				[fauxText("Let me check one more reference..."), fauxToolCall("web_search", { query: "Noether symmetry proof" }, { id: "ws_p2" })],
				{ stopReason: "toolUse" },
			),
			// Step 3: Zero-tool cutoff synthesis MUST run instead of returning the 1-line preamble!
			fauxAssistantMessage([fauxText("## Summary\nNoether's theorem pairs continuous symmetries with conserved currents.")]),
		]);
		let callIdx = 0;
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (m, ctx: TranscriptContext, opts?: SimpleStreamOptions) => {
				const stepIndex = callIdx++;
				const sys = ctx.messages[0] as { toolsAdded?: unknown[] } | undefined;
				seenToolCounts.push(sys?.toolsAdded?.length ?? 0);
				const inner = faux.streamSimple(m, ctx, opts);
				if (stepIndex >= 2) return inner;
				const wrapped = createAssistantMessageEventStream();
				void (async () => {
					for await (const ev of inner) {
						if (ev.type === "done") {
							wrapped.push({
								...ev,
								message: { ...ev.message, usage: makeUsage(200_000, 10_000) },
							});
						} else {
							wrapped.push(ev);
						}
					}
					wrapped.end();
				})();
				return wrapped;
			},
		};
		const brief = await runResearcherAgent("Research Noether's theorem", {
			engine,
			maxSteps: 8,
			tokenBudget: 400_000,
			search: () => ({
				id: "tavily",
				async search() {
					return [{ title: "Noether", url: `https:${"//example.org/noether"}`, snippet: "Symmetry implies conservation" }];
				},
			}),
		});
		assert.match(brief, /Noether's theorem pairs continuous symmetries/);
		assert.equal(seenToolCounts.length, 3, "Step 1 (210k) continued to Step 2 (420k), then ran 1 zero-tool synthesis");
		assert.ok(seenToolCounts[0]! > 0 && seenToolCounts[1]! > 0);
		assert.equal(seenToolCounts[2], 0, "Synthesis call ran with tools: [] despite Step 2 preamble text");
	});

	it("fires onChatQuestionCleared only on actual question resolution, not on subsequent ordinary message saves", () => {
		useIsolatedDataDir("lh-ws6-question-cleared-once-");
		const chat = chatStore.createChat("Question Cleared Signal");
		let clearedCount = 0;
		const unsub = onChatQuestionCleared((cid) => {
			if (cid === chat.id) clearedCount++;
		});
		try {
			const qMsg = {
				id: "a_q1",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "q_once",
						name: "quiz",
						arguments: {
							type: "check",
							nodeId: "n1",
							question: "Pick A?",
							options: [
								{ label: "A", value: "a" },
								{ label: "B", value: "b" },
							],
							correctAnswer: "a",
							explanation: "A is right",
						},
					},
				],
				api: "openai-completions",
				provider: "openrouter",
				model: "test",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 2,
			} as unknown as LhMessage;
			const ansMsg = {
				id: "r_q1",
				role: "toolResult",
				toolCallId: "q_once",
				toolName: "quiz",
				content: [{ type: "text", text: "answered" }],
				details: { answer: "a", correct: true },
				isError: false,
				timestamp: 3,
			} as unknown as LhMessage;
			const u1 = { id: "u1", role: "user", content: "hi", timestamp: 1 } as unknown as LhMessage;
			const u2 = { id: "u2", role: "user", content: "next question please", timestamp: 4 } as unknown as LhMessage;

			chatStore.saveMessages(chat.id, [u1, qMsg]);
			assert.equal(clearedCount, 0);
			chatStore.saveMessages(chat.id, [u1, qMsg, ansMsg]);
			assert.equal(clearedCount, 1, "Fires once when pending question resolves");
			chatStore.saveMessages(chat.id, [u1, qMsg, ansMsg, u2]);
			assert.equal(clearedCount, 1, "Does not re-fire on subsequent ordinary message saves");
		} finally {
			unsub();
		}
	});
});
