/**
 * Workstream 3 Gate 1 — Living KV-Safe `curriculum-delta` Sync, Strict Tool-Result
 * Adjacency, ACP Warm-Reuse Compatibility, and Compaction Context Refresh (`P-06`, `P-31`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createFauxCore,
	createProvider,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
	type StreamFunction,
} from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	CURRICULUM_DELTA_MAX_CHARS,
	latestCurriculumWatermark,
	nativeInputCause,
	newCurriculumDeltaMessage,
	newUserMessage,
	projectView,
	toLlmMessages,
	type CurriculumContextMarkerDetails,
	type CurriculumDeltaMarkerDetails,
	type LhMarkerMessage,
	type LhMessage,
} from "../src/core/index.ts";
import { LiveAcpSession, AntigravityTurn } from "../src/agent/antigravity/acp-session.ts";
import { conversationForReuse } from "../src/agent/antigravity/transcript.ts";
import { piModels } from "../src/agent/models.ts";
import { createTeacherAgent } from "../src/agent/teacher-agent.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { extractPlainText } from "../src/store/sqlite/chat-codec.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { upsertCorpusSourceDossier } from "../src/store/corpus-compilation.ts";
import { writeSettings } from "../src/store/settings.ts";
import { handleChatInput } from "../src/server/chat-handler.ts";
import { ensureCompacted } from "../src/server/compaction.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
	updateUnitManualProgress,
} from "../src/server/curricula.ts";
import { buildLiveCurriculumContextForChat } from "../src/server/curriculum-delta.ts";
import { runningTurn } from "../src/server/turn-runs.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

async function waitTurn(chatId: string): Promise<void> {
	const handle = runningTurn(chatId);
	if (handle) await new Response(handle.subscribe()).text();
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("WS-3 Gate 1 — Living KV-Safe `curriculum-delta` Watermark Sync & Compaction Refresh", () => {
	it("stamps Turn-0 watermark, emits 0 deltas when unchanged, emits 1 bounded delta on patch/notes/compile, preserves answer adjacency & ACP warm reuse, and refreshes on compaction", async () => {
		useIsolatedDataDir("lh-ws3-delta-");

		const providerId = "ws3-delta-faux";
		const faux = createFauxCore({});
		const entry = { ...faux.getModel(), provider: providerId, id: "ws3-model", contextWindow: 128_000 };
		const capturedWireMessages: Message[][] = [];
		const stream: StreamFunction = (m, c, options) => {
			capturedWireMessages.push(structuredClone(c.messages));
			return faux.streamSimple(m, c, options);
		};
		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [entry],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		try {
			writeSettings({
				version: 1,
				general: { autoTitle: false },
				graph: { enabled: false },
				models: { strong: { model: { provider: providerId, id: "ws3-model" } } },
			});

			const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian forces" });
			const currId = created.curriculum.id;
			const src = curriculumStore.createCorpusSource({
				title: "Morin Ch 3",
				format: "markdown",
				storageKind: "blob",
				fileSizeBytes: 800,
				contentFp: "fp_morin_3",
				extractedMarkdown: "# Newton's Laws\nForce equals mass times acceleration.",
			});
			curriculumStore.attachSource(currId, src.id, "summary");

			const drafted = proposeDraftStructure(currId, {
				title: "Mechanics",
				goal: "Master Newtonian forces",
				milestones: [{ id: "forces", title: "Forces" }],
				units: [
					{
						slug: "newtons-laws",
						title: "Newton's Laws",
						milestoneId: "forces",
						objectives: ["Draw honest free-body diagrams", "Apply F = ma in inertial frames"],
					},
				],
			});
			assert.equal(drafted.ok, true);
			const activated = activateDraftCurriculum(currId);
			const unit = activated.units[0]!;
			const obj1 = unit.objectives[0]!;

			// 1. Starting Unit Lesson stamps `curriculum-context` with a populated `CurriculumSyncWatermark`.
			const lesson = startUnitSession({ curriculumId: currId, unitId: unit.id, role: "lesson" });
			const chatId = lesson.chat.id;
			const turn0 = chatStore.getChat(chatId)!.messages;
			assert.equal(turn0.length, 1);
			assert.equal(turn0[0]!.role, "custom");
			const turn0Marker = turn0[0] as LhMarkerMessage;
			assert.equal(turn0Marker.customType, "curriculum-context");
			const turn0Det = turn0Marker.details as CurriculumContextMarkerDetails;
			assert.ok(turn0Det.watermark, "Turn-0 curriculum-context must carry a populated watermark");
			assert.equal(turn0Det.watermark!.curriculumRevision, 1);

			// Turn 1: unchanged -> 0 curriculum-delta markers.
			faux.setResponses([fauxAssistantMessage([fauxText("Welcome to Newton's Laws.")])]);
			const r1 = await handleChatInput(chatId, { type: "text", text: "Let's start." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r1.status, 200);
			await waitTurn(chatId);

			let msgs = chatStore.getChat(chatId)!.messages;
			assert.equal(
				msgs.filter((m) => m.role === "custom" && m.customType === "curriculum-delta").length,
				0,
			);
			const wireTurn1 = capturedWireMessages[0]!;

			// Turn 2: STILL unchanged -> 0 curriculum-delta markers, byte-identical prefix!
			faux.setResponses([fauxAssistantMessage([fauxText("Good question on frames.")])]);
			const r2 = await handleChatInput(chatId, { type: "text", text: "What about non-inertial frames?" }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r2.status, 200);
			await waitTurn(chatId);

			msgs = chatStore.getChat(chatId)!.messages;
			assert.equal(
				msgs.filter((m) => m.role === "custom" && m.customType === "curriculum-delta").length,
				0,
			);
			const wireTurn2 = capturedWireMessages[1]!;
			assert.deepEqual(
				wireTurn2.slice(0, wireTurn1.length),
				wireTurn1,
				"Unchanged curriculum state must preserve byte-identical wire prefix for KV cache",
			);

			// 2. Commit rev-2 patch (reword objective + add banked problem) AND update learnerNotes + compile source.
			const staged = stageCurriculumPatch(currId, {
				expectedRevision: 1,
				summary: "Add Morin spring problem and clarify FBD objective",
				operations: [
					{
						op: "update_unit",
						slug: "newtons-laws",
						objectiveEdits: [
							{ action: "reword", objectiveId: obj1.id, text: "Draw honest free-body diagrams isolating each body" },
						],
					},
					{
						op: "upsert_unit_problems",
						slug: "newtons-laws",
						problems: [
							{
								label: "Morin MCQ 1.1",
								title: "Spring Release",
								statement: "Two blocks hang via string and spring; cut the top string.",
								usageHint: "lesson",
							},
						],
					},
				],
			});
			assert.equal(staged.ok, true);
			resolvePendingCurriculumPatch(currId, "apply");
			updateUnitManualProgress(currId, unit.id, { learnerNotes: "Watch out for massless pulleys." });
			upsertCorpusSourceDossier({
				corpusSourceId: src.id,
				contentFp: "fp_morin_3",
				compileStatus: "ready",
				extractedProblemCount: 3,
			});

			// Turn 3: triggers EXACTLY ONE bounded `curriculum-delta` marker (<= 1,600 chars) ahead of user text.
			faux.setResponses([fauxAssistantMessage([fauxText("Got the rev-2 updates.")])]);
			const r3 = await handleChatInput(chatId, { type: "text", text: "Ready for the spring problem." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r3.status, 200);
			await waitTurn(chatId);

			msgs = chatStore.getChat(chatId)!.messages;
			const deltasAfterT3 = msgs.filter(
				(m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-delta",
			);
			assert.equal(deltasAfterT3.length, 1);
			const delta1 = deltasAfterT3[0]!;
			assert.ok(delta1.content.length <= CURRICULUM_DELTA_MAX_CHARS, "delta must be bounded <= 1,600 chars");
			assert.match(delta1.content, /rev 1 -> 2/);
			assert.match(delta1.content, /Spring Release/);
			assert.match(delta1.content, /Watch out for massless pulleys/);
			assert.match(delta1.content, /Compiled guide ready/);
			const delta1Det = delta1.details as CurriculumDeltaMarkerDetails;
			assert.equal(delta1Det.fromRevision, 1);
			assert.equal(delta1Det.toRevision, 2);
			assert.equal(delta1Det.watermark.curriculumRevision, 2);

			// Verify hidden from learner prose, neutral request cause, and excluded from FTS5 plain text!
			assert.equal(nativeInputCause(delta1, msgs), "neutral");
			assert.equal(extractPlainText(delta1), "");
			const view = projectView(msgs);
			assert.equal(
				view.some((vm) => vm.parts.some((p) => typeof p.text === "string" && p.text.includes("Curriculum update"))),
				false,
				"curriculum-delta must be invisible in learner transcript projection",
			);

			// Verify Antigravity ACP `canContinueUserTurn` accepts the appended `[curriculum-delta, user]` delta!
			const wireBeforeDelta = capturedWireMessages[1]!;
			const assistantAfterT2 = msgs.find((m) => m.role === "assistant" && m.content.some((b) => b.type === "text" && b.text.includes("Good question")))!;
			const prevAcpHistory: Message[] = [...wireBeforeDelta, assistantAfterT2 as unknown as Message];
			const wireTurn3 = capturedWireMessages[2]!;
			const ownerSym = Symbol("test-acp-owner");
			const fakeTurn = new AntigravityTurn({ push() {}, end() {} } as never, entry);
			fakeTurn.finish("stop");
			const acpSession = new LiveAcpSession(
				{} as never,
				false,
				{ toolNames: new Set(), getPendingToolCalls: () => [], hasPendingToolCall: () => false, resolveToolCall: () => true, close: async () => {} } as never,
				fakeTurn,
				ownerSym,
				chatId,
				{ model: "ws3-model" },
				structuredClone(conversationForReuse(prevAcpHistory)),
				new Set(),
				60_000,
				() => "safe_prompt",
			);
			acpSession.acpSessionId = "acp_warm_1";
			const acpDelta = acpSession.canContinueUserTurn(
				ownerSym,
				chatId,
				{ model: "ws3-model" },
				conversationForReuse(wireTurn3),
				wireTurn3,
			);
			assert.ok(acpDelta !== null && acpDelta.length === 2, "ACP warm session must accept [curriculum-delta, user] as deltaUsers");
			assert.ok(acpDelta!.every((m) => m.role === "user"));

			// Turn 4: no further changes -> 0 new curriculum-delta markers!
			faux.setResponses([fauxAssistantMessage([fauxText("Continuing smoothly.")])]);
			const r4 = await handleChatInput(chatId, { type: "text", text: "Let's check limiting cases." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r4.status, 200);
			await waitTurn(chatId);
			msgs = chatStore.getChat(chatId)!.messages;
			assert.equal(
				msgs.filter((m) => m.role === "custom" && m.customType === "curriculum-delta").length,
				1,
				"Turn 4 with no changes must emit 0 new deltas",
			);

			// 3. Tool-result adjacency test: pose a quiz, edit learnerNotes while quiz is open, then answer.
			faux.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall(
							"quiz",
							{
								type: "check",
								nodeId: "n1",
								question: "What is the spring force right after cutting the top string?",
								options: [
									{ label: "Unchanged", value: "unchanged" },
									{ label: "Zero", value: "zero" },
								],
								explanation: "A spring's force depends on its extension, which cannot jump instantaneously.",
								correctAnswer: "unchanged",
							},
							{ id: "tc_q_adj" },
						),
					],
					{ stopReason: "toolUse" },
				),
			]);
			const r5 = await handleChatInput(chatId, { type: "text", text: "Quiz me." }, (opts) =>
				createTeacherAgent(undefined, opts),
			);
			assert.equal(r5.status, 200);
			await waitTurn(chatId);

			// Mutate learnerNotes while question is open
			updateUnitManualProgress(currId, unit.id, { learnerNotes: "Springs cannot change length instantaneously." });

			faux.setResponses([fauxAssistantMessage([fauxText("Spot on! Spring tension is continuous.")])]);
			const r6 = await handleChatInput(
				chatId,
				{
					type: "answer",
					toolCallId: "tc_q_adj",
					answer: {
						kind: "quiz",
						questionText: "What is the spring force right after cutting the top string?",
						dontKnow: false,
						answers: [{ index: 0, label: "Unchanged", value: "unchanged" }],
						correct: true,
						answeredAt: new Date().toISOString(),
					},
				},
				(opts) => createTeacherAgent(undefined, opts),
			);
			assert.equal(r6.status, 200);
			await waitTurn(chatId);

			msgs = chatStore.getChat(chatId)!.messages;
			const trIdx = msgs.findIndex((m) => m.role === "toolResult" && m.toolCallId === "tc_q_adj");
			const prevMsg = msgs[trIdx - 1]!;
			const nextMsg = msgs[trIdx + 1]!;
			assert.equal(prevMsg.role, "assistant", "toolResult must stay immediately adjacent to its assistant toolCall");
			assert.equal(nextMsg.role, "custom");
			assert.equal(
				(nextMsg as LhMarkerMessage).customType,
				"curriculum-delta",
				"on input.type === 'answer', curriculum-delta must land AFTER toolResult",
			);

			// 4. Compaction refreshes `curriculum-context` to live rev-2 state and skips superseded deltas!
			// Seed enough text so compactionCutIndex advances past Turn 1.
			const paddingMsgs: LhMessage[] = [];
			for (let k = 0; k < 20; k++) {
				paddingMsgs.push(newUserMessage(`Padding learner reasoning turn ${k}: ${"x".repeat(4_500)}`));
				paddingMsgs.push({
					...fauxAssistantMessage([fauxText(`Padding tutor response ${k}: ${"y".repeat(4_500)}`)]),
					id: `pad_a_${k}`,
				} as LhMessage);
			}
			const preCompactMsgs = [...msgs, ...paddingMsgs];
			chatStore.saveMessages(chatId, preCompactMsgs);

			const preCompactRecord = chatStore.getChat(chatId)!;
			await ensureCompacted(
				{
					chatStore,
					engine: { model: entry, level: "off", streamFn: stream },
					modelId: `${providerId}:ws3-model`,
					kind: "teach",
					thresholdTokens: 1_000,
					systemPromptTokens: 500,
					buildFreshCurriculumContext: () => buildLiveCurriculumContextForChat(chatId, preCompactRecord),
					summarize: async () => ({
						summary: "## The learner's understanding\nUnderstands continuous spring force.",
						usage: {
							input: 100,
							output: 50,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 150,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
					}),
				},
				chatId,
			);

			const afterCompact = chatStore.getChat(chatId)!.messages;
			const compMarker = afterCompact.find(
				(m): m is LhMarkerMessage => m.role === "custom" && m.customType === "compaction",
			);
			assert.ok(compMarker, "compaction marker must be persisted");
			const compDet = compMarker.details as {
				refreshedCurriculumContext?: { content: string; details: CurriculumContextMarkerDetails };
			};
			assert.ok(compDet.refreshedCurriculumContext, "compaction must store refreshedCurriculumContext");
			assert.equal(compDet.refreshedCurriculumContext!.details.revision, 2);
			assert.match(compDet.refreshedCurriculumContext!.content, /Spring Release/);
			assert.match(compDet.refreshedCurriculumContext!.content, /Springs cannot change length instantaneously/);

			// latestCurriculumWatermark reads the compaction's refreshed watermark -> 0 redundant deltas!
			const wmAfterCompact = latestCurriculumWatermark(afterCompact);
			assert.equal(wmAfterCompact?.curriculumRevision, 2);

			// toLlmMessages pins refreshed rev-2 context ahead of summary AND skips pre-compaction deltas while keeping post-compaction deltas!
			const preCompDelta = newCurriculumDeltaMessage("[Curriculum update — stale pre-compaction]", {
				curriculumId: currId,
				unitId: unit.id,
				role: "lesson",
				fromRevision: 1,
				toRevision: 2,
				changedAreas: ["patch"],
				watermark: wmAfterCompact!,
			});
			preCompDelta.timestamp = compMarker.timestamp - 10;
			const postCompDelta = newCurriculumDeltaMessage("[Curriculum update — fresh post-compaction]", {
				curriculumId: currId,
				unitId: unit.id,
				role: "lesson",
				fromRevision: 2,
				toRevision: 3,
				changedAreas: ["notes"],
				watermark: wmAfterCompact!,
			});
			postCompDelta.timestamp = compMarker.timestamp + 10;

			const llmView = toLlmMessages([...afterCompact, preCompDelta, postCompDelta] as never);
			const headText =
				Array.isArray(llmView[0]?.content) && llmView[0]!.content[0]?.type === "text"
					? llmView[0]!.content[0]!.text
					: "";
			assert.match(headText, /revision: 2/, "compaction head must pin refreshed rev-2 curriculum-context, not stale rev-1");
			assert.match(headText, /Spring Release/);
			const allWireText = llmView
				.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
				.join("\n");
			assert.ok(!allWireText.includes("stale pre-compaction"), "superseded pre-compaction delta must be skipped");
			assert.ok(allWireText.includes("fresh post-compaction"), "post-compaction delta must be preserved");
		} finally {
			piModels().deleteProvider(providerId);
		}
	});
});
