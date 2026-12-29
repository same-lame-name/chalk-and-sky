/**
 * Core Curriculum Engine (`curricula-shed-dead-weight-core-engine.md` Pass 1) Test Suite.
 *
 * Covers:
 *  1. Pure Cepeda et al. (2008) spaced revisit progression (`+3d`, `+10d`, `+28d`, `+75d`,
 *     hint-hold `+2d`, surrender/retest decay `+1d`).
 *  2. Backward structural remediation (`missClass === "structural"` quietly flags direct
 *     `"solid"` / `"skipped_verified"` prereqs without flagging `"not_started"` prereqs).
 *  3. Post-turn `syncCurriculumFromTurnEvent` persistence of Cepeda revisit fields and
 *     backward structural remediation flags in SQLite (`workbench.db v5`).
 *  4. Native read-only `session_evidence` tool (`search` & `read` bounds, validation,
 *     FTS5 search over saved sessions, strict exclusion of `curriculum-architect` chats).
 *  5. `POST /api/curricula` stamps default strong-slot `ChatSettings` onto the Architect chat.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, JsonObject, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CEPEDA_INTERVAL_DAYS,
	CONCLUDE_ACK_TEXT,
	PRACTICE_CONCLUDE_TOOL,
	computeCepedaRevisit,
	findStructuralRemediationPrereqs,
	newUserMessage,
	structuralRemediationReason,
	type CurriculumUnit,
	type LhMessage,
} from "../src/core/index.ts";
import {
	SESSION_EVIDENCE_MAX_EXCERPT_CHARS,
	SESSION_EVIDENCE_MAX_HITS,
	SESSION_EVIDENCE_MAX_SNIPPET_CHARS,
	createSessionEvidenceTool,
} from "../src/agent/tools/session-evidence.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { createSessionEvidenceContext } from "../src/server/turn-dispatch.ts";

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

function makeAssistantConclude(
	id: string,
	toolCallId: string,
	args: JsonObject,
): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: Date.now(),
		content: [
			{
				type: "toolCall",
				id: toolCallId,
				name: PRACTICE_CONCLUDE_TOOL,
				arguments: args,
			},
		],
	} satisfies AssistantMessage & { id: string };
}

function makeConcludeAck(id: string, toolCallId: string): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName: PRACTICE_CONCLUDE_TOOL,
		content: [{ type: "text", text: CONCLUDE_ACK_TEXT }],
		isError: false,
		timestamp: Date.now(),
	} satisfies ToolResultMessage & { id: string };
}

function makeUnit(partial: Partial<CurriculumUnit> & { id: string; title: string }): CurriculumUnit {
	return {
		curriculumId: "c1",
		slug: partial.id,
		summary: "",
		milestoneId: null,
		orderIndex: 0,
		prereqIds: [],
		objectives: [],
		status: "not_started",
		skyNodeIds: [],
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		learnerNotes: "",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...partial,
	};
}

describe("Core Engine — Pure Cepeda Spaced Revisit & Backward Structural Remediation", () => {
	it("advances across the Cepeda interval ladder on clean solves and caps cleanly at 75 days", () => {
		const baseMs = Date.parse("2026-06-01T00:00:00.000Z");
		const d0 = computeCepedaRevisit(0, { outcome: "solved", rung: "R0", retest: false }, baseMs);
		assert.equal(d0.nextStage, 1);
		assert.equal(d0.intervalDays, CEPEDA_INTERVAL_DAYS[0]); // 3d
		assert.equal(d0.dueAtIso, "2026-06-04T00:00:00.000Z");

		const d1 = computeCepedaRevisit(1, { outcome: "solved", rung: null, retest: false }, baseMs);
		assert.equal(d1.nextStage, 2);
		assert.equal(d1.intervalDays, 10);

		const d2 = computeCepedaRevisit(2, { outcome: "solved", rung: "R0", retest: false }, baseMs);
		assert.equal(d2.nextStage, 3);
		assert.equal(d2.intervalDays, 28);

		const d3 = computeCepedaRevisit(3, { outcome: "solved", rung: "R0", retest: false }, baseMs);
		assert.equal(d3.nextStage, 4);
		assert.equal(d3.intervalDays, 75);

		const d4 = computeCepedaRevisit(4, { outcome: "solved", rung: "R0", retest: false }, baseMs);
		assert.equal(d4.nextStage, 4);
		assert.equal(d4.intervalDays, 75);
	});

	it("holds stage (+2d) on hint-assisted solves and decays stage (+1d) on surrender/retest", () => {
		const baseMs = Date.parse("2026-06-01T00:00:00.000Z");
		const hinted = computeCepedaRevisit(2, { outcome: "solvedWithHints", rung: "R2", retest: false }, baseMs);
		assert.equal(hinted.nextStage, 2);
		assert.equal(hinted.intervalDays, 2);

		const rungAssisted = computeCepedaRevisit(2, { outcome: "solved", rung: "R1", retest: false }, baseMs);
		assert.equal(rungAssisted.nextStage, 2);
		assert.equal(rungAssisted.intervalDays, 2);

		const surrendered = computeCepedaRevisit(2, { outcome: "surrendered", rung: "R4", retest: false }, baseMs);
		assert.equal(surrendered.nextStage, 1);
		assert.equal(surrendered.intervalDays, 1);

		const retest = computeCepedaRevisit(0, { outcome: "solved", rung: "R0", retest: true }, baseMs);
		assert.equal(retest.nextStage, 0);
		assert.equal(retest.intervalDays, 1);
	});

	it("flags only direct solid/skipped_verified prerequisites on structural remediation", () => {
		const uSolid = makeUnit({ id: "u_solid", title: "Vectors", status: "solid" });
		const uSkipped = makeUnit({ id: "u_skip", title: "Matrices", status: "skipped_verified" });
		const uUnstarted = makeUnit({ id: "u_new", title: "Determinants", status: "not_started" });
		const uDownstream = makeUnit({
			id: "u_eigen",
			title: "Eigenvalues",
			prereqIds: ["u_solid", "u_skip", "u_new"],
		});

		const flagged = findStructuralRemediationPrereqs(uDownstream, [uSolid, uSkipped, uUnstarted, uDownstream]);
		assert.deepEqual(
			flagged.map((u) => u.id),
			["u_solid", "u_skip"],
		);
		assert.ok(structuralRemediationReason("Eigenvalues").includes("Eigenvalues"));
	});
});

describe("Core Engine — Post-Turn Cepeda & Backward Structural Sync in SQLite v5", () => {
	it("persists revisit schedule and quietly flags solid prerequisites on missClass='structural'", () => {
		useIsolatedDataDir("bw-core-revisit-");
		const draft = createDraftCurriculum({ title: "Linear Algebra", goal: "SVD" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Linear Algebra",
			goal: "SVD",
			units: [
				{
					slug: "matrices",
					title: "Matrix Multiplication",
					summary: "Linear maps as matrices.",
					objectives: ["Multiply matrices cleanly"],
					prereqSlugs: [],
				},
				{
					slug: "eigenvalues",
					title: "Eigenvalues",
					summary: "Invariant directions.",
					objectives: ["Find eigenvalues"],
					prereqSlugs: ["matrices"],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const matricesUnit = active.units.find((u) => u.slug === "matrices")!;
		const eigenUnit = active.units.find((u) => u.slug === "eigenvalues")!;

		// Mark prerequisite as solid first.
		curriculumStore.updateUnitProgress(active.curriculum.id, matricesUnit.id, { status: "solid" });

		// Start a practice session on Eigenvalues and conclude with a structural miss.
		const started = startUnitSession({
			curriculumId: active.curriculum.id,
			unitId: eigenUnit.id,
			role: "practice",
		});
		const chatId = started.chat.id;
		const chat = chatStore.getChat(chatId)!;
		const msgs: LhMessage[] = [
			...chat.messages,
			makeAssistantConclude("a1", "tc_1", {
				outcome: "surrendered",
				rung: "R3",
				missClass: "structural",
				retest: false,
			}),
			makeConcludeAck("tr_1", "tc_1"),
		];
		chatStore.saveMessages(chatId, msgs);

		syncCurriculumFromTurnEvent({
			chatId,
			kind: "practice",
			record: chatStore.getChat(chatId)!,
			stamped: [],
			isAborted: false,
		});

		const afterMiss = curriculumStore.getCurriculumSnapshot(active.curriculum.id)!;
		const updatedEigen = afterMiss.units.find((u) => u.id === eigenUnit.id)!;
		const updatedMatrices = afterMiss.units.find((u) => u.id === matricesUnit.id)!;

		assert.equal(updatedEigen.status, "in_progress");
		assert.equal(updatedEigen.revisitDueAt, null, "Incomplete in_progress unit must NOT receive a Cepeda timed revisit");
		assert.equal(updatedEigen.revisitStage, 0);
		assert.ok(updatedMatrices.revisitDueAt, "Solid prerequisite should be quietly flagged with revisitDueAt");
		assert.ok(
			updatedMatrices.revisitFlaggedReason?.includes("Eigenvalues"),
			"Flagged reason should calmly cite the downstream step",
		);

		// Now cleanly solve Eigenvalues -> stage advances to 1 (+3d) and status becomes solid.
		const solveTs = Date.now() + 1_000;
		const msgs2: LhMessage[] = [
			...msgs,
			{ ...makeAssistantConclude("a2", "tc_2", {
				outcome: "solved",
				rung: "R0",
				retest: false,
			}), timestamp: solveTs },
			{ ...makeConcludeAck("tr_2", "tc_2"), timestamp: solveTs },
		];
		chatStore.saveMessages(chatId, msgs2);
		syncCurriculumFromTurnEvent({
			chatId,
			kind: "practice",
			record: chatStore.getChat(chatId)!,
			stamped: [],
			isAborted: false,
		});

		const afterSolve = curriculumStore.getCurriculumSnapshot(active.curriculum.id)!;
		const solvedEigen = afterSolve.units.find((u) => u.id === eigenUnit.id)!;
		assert.equal(solvedEigen.status, "solid");
		assert.equal(solvedEigen.revisitStage, 1);
		assert.ok(solvedEigen.revisitDueAt, "Completed solid unit must receive initial +3d Cepeda revisit");
		const dueDeltaDays = (Date.parse(solvedEigen.revisitDueAt) - solveTs) / 86_400_000;
		assert.ok(Math.abs(dueDeltaDays - 3) < 0.05, `Expected +3d revisit, got ${dueDeltaDays.toFixed(2)}d`);
		assert.equal(solvedEigen.revisitFlaggedReason, null);
	});
});

describe("Core Engine — Read-Only session_evidence Tool & FTS5 SQLite Adapter", () => {
	it("enforces input validation, hit/snippet caps, and bounded excerpt character caps", async () => {
		const bigSnippet = "x".repeat(500);
		const bigMessage = "y".repeat(2000);
		const tool = createSessionEvidenceTool({
			search: ({ limit }) =>
				Array.from({ length: 20 }, (_, i) => ({
					chatId: `c_${i}`,
					chatTitle: `Lesson ${i}`,
					messageId: `m_${i}`,
					role: "user",
					snippet: bigSnippet,
				})).slice(0, limit),
			readExcerpt: () => ({
				chatId: "c_0",
				chatTitle: "Lesson 0",
				messages: [
					{ messageId: "m_1", role: "user", text: bigMessage },
					{ messageId: "m_2", role: "assistant", text: bigMessage },
					{ messageId: "m_3", role: "user", text: bigMessage },
				],
			}),
		});

		const missingQuery = await tool.execute("tc_1", { action: "search" });
		assert.ok(JSON.stringify(missingQuery).includes("invalid_input") || JSON.stringify(missingQuery).includes("requires"));

		const searchRes = await tool.execute("tc_2", { action: "search", query: "eigen", limit: 99 });
		const searchPayload = JSON.parse(
			(searchRes.content[0] as { type: "text"; text: string }).text,
		) as { hits: Array<{ snippet: string; ref: string }> };
		assert.ok(searchPayload.hits.length <= SESSION_EVIDENCE_MAX_HITS);
		assert.ok(searchPayload.hits[0]!.snippet.length <= SESSION_EVIDENCE_MAX_SNIPPET_CHARS);
		assert.equal(searchPayload.hits[0]!.ref, "[chat:c_0#m_0]");

		const readRes = await tool.execute("tc_3", { action: "read", chatId: "c_0", window: 6 });
		const readPayload = JSON.parse(
			(readRes.content[0] as { type: "text"; text: string }).text,
		) as { messages: Array<{ text: string }> };
		const totalChars = readPayload.messages.reduce((sum, m) => sum + m.text.length, 0);
		assert.ok(totalChars <= SESSION_EVIDENCE_MAX_EXCERPT_CHARS);
	});

	it("searches real SQLite FTS5 messages for curriculum sessions, includes the active curriculum's Discuss chat, and excludes unrelated curriculum-architect chats", async () => {
		useIsolatedDataDir("bw-core-evidence-");
		const draft = createDraftCurriculum({ title: "Algorithms", goal: "DP" });
		proposeDraftStructure(draft.curriculum.id, {
			title: "Algorithms",
			goal: "DP",
			units: [
				{
					slug: "memoization",
					title: "Memoization",
					summary: "Top-down caching",
					objectives: ["Memoize Fibonacci"],
					prereqSlugs: [],
				},
			],
		});
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const lesson = startUnitSession({
			curriculumId: active.curriculum.id,
			unitId: unit.id,
			role: "lesson",
		});

		const otherDraft = createDraftCurriculum({ title: "Other Curriculum", goal: "Unrelated" });

		// Save a searchable user message in the unit lesson, the active architect chat, and an unrelated architect chat.
		const lessonChat = chatStore.getChat(lesson.chat.id)!;
		chatStore.saveMessages(lesson.chat.id, [
			...lessonChat.messages,
			newUserMessage("I keep confusing topdown memoization with tabulation subproblems."),
		]);
		const archChat = chatStore.getChat(active.curriculum.architectChatId)!;
		chatStore.saveMessages(active.curriculum.architectChatId, [
			...archChat.messages,
			newUserMessage("Architect discuss phrase xylophonequasar"),
		]);
		const otherArchChat = chatStore.getChat(otherDraft.curriculum.architectChatId)!;
		chatStore.saveMessages(otherDraft.curriculum.architectChatId, [
			...otherArchChat.messages,
			newUserMessage("Other architect secret phrase zephyrmosaic"),
		]);

		const ctx = createSessionEvidenceContext(active.curriculum.id);
		const tool = createSessionEvidenceTool(ctx);

		const hitRes = await tool.execute("tc_search", { action: "search", query: "tabulation" });
		const hitText = (hitRes.content[0] as { type: "text"; text: string }).text;
		assert.ok(hitText.includes(lesson.chat.id), "FTS5 search must find matching curriculum unit lesson");

		// Active curriculum's Discuss chat is readable inside its own curriculum (WS-3 P-09).
		const archRead = ctx.readExcerpt({ chatId: active.curriculum.architectChatId, window: 4 });
		assert.ok(archRead, "session_evidence must allow reading the active curriculum's Discuss chat");
		assert.ok(archRead.messages.some((m) => m.role === "learner" && m.text.includes("xylophonequasar")));

		// Unrelated curriculum's architect chat and unscoped reads remain strictly blocked.
		const otherArchRead = ctx.readExcerpt({ chatId: otherDraft.curriculum.architectChatId, window: 4 });
		assert.equal(otherArchRead, null, "session_evidence must never read an unrelated curriculum-architect chat");
		const unscopedCtx = createSessionEvidenceContext();
		assert.equal(
			unscopedCtx.readExcerpt({ chatId: active.curriculum.architectChatId, window: 4 }),
			null,
			"unscoped session_evidence must never read curriculum-architect chats",
		);
	});
});

describe("Core Engine — Strong-Slot ChatSettings Stamping at Birth", () => {
	it("stamps explicit ChatSettings onto the newly created Architect chat at birth", () => {
		useIsolatedDataDir("bw-core-post-stamp-");
		const snap = createDraftCurriculum({
			title: "Compilers",
			chatSettings: {
				model: { provider: "anthropic", id: "claude-sonnet-4-5" },
				thinkingLevel: "medium",
			},
		});
		const archChat = chatStore.getChat(snap.curriculum.architectChatId);
		assert.ok(archChat, "Architect chat must exist");
		assert.deepEqual(archChat.settings?.model, { provider: "anthropic", id: "claude-sonnet-4-5" });
		assert.equal(archChat.settings?.thinkingLevel, "medium");
	});
});
