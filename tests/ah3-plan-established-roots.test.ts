/**
 * Phase 3 Aftermath — Package `AH-3` Verification Suite:
 *  Anti-Rubber-Stamp Probe-Established `PlanTree` Roots (`A-03`).
 *
 *  Covers:
 *  1. Unit `4.1` exact 11-node physics DAG with `establishedNodeIds: ["mass-inertia", "weight-mg", "third-law"]`.
 *  2. All 5 negative anti-rubber-stamp guards on `plan_init` (unknown slug, probe proof across
 *     `probe`/`recall`/plugin-probe, sink + downward-closed bottom cut, target unit-objective lock,
 *     non-empty teaching frontier).
 *  3. Pure core semantics: `derivePlanStatuses`, `derivePlanStatusesLh`, `evaluatePlanCompletion`,
 *     `formatPlanMapStatusLine`, `planTreeToText`, Side-Chat `formatSidePlanSnapshot`, and
 *     defensive protection against an illegal `established: true` on a sink node.
 *  4. Backward compatibility on legacy trees without `established`.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { Type } from "typebox";
import type { AssistantMessage, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";

import { PATHS } from "../config.ts";
import {
	derivedNodeStatus,
	derivePlanStatuses,
	derivePlanStatusesLh,
	evaluatePlanCompletion,
	formatPlanMapStatusLine,
	formatSidePlanSnapshot,
	newUserMessage,
	planTreeToText,
	preparePluginQuestionType,
	type LhMessage,
	type PlanToolResult,
	type PlanTree,
} from "../src/core/index.ts";
import { createLessonPlanLedger, planTools } from "../src/agent/tools/plan.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";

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

function makeAssistant(
	content: AssistantMessage["content"],
	extra?: Partial<LhMessage>,
): LhMessage {
	return {
		id: `msg_ah3_a_${++seq}`,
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
		stopReason: "toolUse",
		timestamp: Date.now() + seq,
		...extra,
	} as LhMessage;
}

function makeToolResult(
	toolCallId: string,
	toolName: string,
	details: unknown,
	isError = false,
	extra?: Partial<LhMessage>,
): LhMessage {
	return {
		id: `msg_ah3_tr_${++seq}`,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: isError ? "error" : "ok" }],
		details,
		isError,
		timestamp: Date.now() + seq,
		...extra,
	} as ToolResultMessage & { id: string };
}

function probeExchange(toolName: "probe" | "recall" = "probe", opts?: { dismissed?: boolean; isError?: boolean }): LhMessage[] {
	const callId = `tc_${toolName}_${++seq}`;
	return [
		makeAssistant([{ type: "toolCall", id: callId, name: toolName, arguments: { question: "Probe Q" } }]),
		makeToolResult(
			callId,
			toolName,
			{
				kind: toolName === "probe" ? "quiz" : "explain",
				questionText: "Probe Q",
				answers: [{ index: 1, label: "Correct" }],
				dontKnow: false,
				dismissed: opts?.dismissed === true,
				answeredAt: new Date().toISOString(),
			},
			opts?.isError === true,
		),
	];
}

function probeDonePair(): LhMessage[] {
	const callId = `tc_pd_${++seq}`;
	return [
		makeAssistant([
			{
				type: "toolCall",
				id: callId,
				name: "probe_done",
				arguments: { assessment: { strands: [{ strand: "Foundations", assessment: "Holds inertia, mg, 3rd law" }] } },
			},
		]),
		makeToolResult(callId, "probe_done", { ok: true }),
	];
}

function quizCheckPair(nodeId: string, correct = true): LhMessage[] {
	const callId = `tc_q_${nodeId}_${++seq}`;
	return [
		makeAssistant([
			{
				type: "toolCall",
				id: callId,
				name: "quiz",
				arguments: { type: "check", nodeId, question: `Check ${nodeId}` },
			},
		]),
		makeToolResult(callId, "quiz", {
			kind: "quiz",
			questionText: `Check ${nodeId}`,
			answers: [{ index: 1, label: "A" }],
			correct,
			dontKnow: false,
			dismissed: false,
			answeredAt: new Date().toISOString(),
		}),
	];
}

function pluginProbeExchange(opts?: { variant?: "probe" | "teach"; cancelled?: boolean }): LhMessage[] {
	const variant = opts?.variant ?? "probe";
	const toolName = variant === "probe" ? "probe_coding_question" : "coding_question";
	const def = preparePluginQuestionType({
		id: "coding",
		label: "Coding check",
		contractVersion: 1,
		showThinking: false,
		...(variant === "probe"
			? { probe: { toolName, description: "Probe coding" } }
			: { teach: { toolName, description: "Teach coding" } }),
		questionSchema: Type.Object({ language: Type.String() }),
		answerSchema: Type.Object({ code: Type.String() }),
	});
	const msgId = `msg_ah3_pq_${++seq}`;
	const callId = `tc_pq_${seq}`;
	const questionId = `q_pq_${seq}`;
	const occurrence = { messageId: msgId, contentIndex: 0, toolCallId: callId, toolName };
	const input =
		variant === "probe"
			? { question: "Trace Newton's 3rd law", payload: { language: "python" } }
			: { type: "check" as const, nodeId: "free-fall", question: "Compute a", payload: { language: "python" } };
	const pose = makeAssistant(
		[{ type: "toolCall", id: callId, name: toolName, arguments: input as unknown as ToolCall["arguments"] }],
		{
			id: msgId,
			lhQuestions: {
				"0": {
					protocolVersion: 1,
					pluginId: "coding-questions",
					typeId: "coding",
					label: "Coding check",
					variant,
					questionId,
					occurrence,
					contractVersion: 1,
					input,
					questionSchema: def.questionSchema,
					answerSchema: def.answerSchema,
					showThinking: false,
					requiresAnswerRefinement: false,
				},
			},
		},
	);
	const details = opts?.cancelled
		? {
				kind: "plugin-question-cancelled",
				questionId,
				occurrence,
				reason: "dismissed",
			}
		: {
				kind: "plugin-question",
				questionId,
				pluginId: "coding-questions",
				typeId: "coding",
				contractVersion: 1,
				answer: { code: "return 'equal and opposite'" },
				answeredAt: new Date().toISOString(),
			};
	const result = makeToolResult(callId, toolName, details, false, { lhQuestionOccurrence: occurrence });
	return [pose, result];
}

/** Exact 11-node Unit 4.1 DAG from data-smoke/workbench.db (`chat_my2m8kr0_2e2c47c4`). */
const UNIT_4_1_MERMAID = `graph TD
  mass-inertia["Mass = inertia: a = F/m"] --> free-fall["Falling rocks: a = mg/m = g"]
  weight-mg["Weight = mg: same g for every mass"] --> free-fall
  free-fall --> drag-ratio["With drag: a = g - D/m, D blind to mass"]
  weight-mg --> drag-ratio
  third-law["Third law: equal, opposite, on two objects"] --> boundary["System boundary: internal pairs cancel"]
  boundary --> magnet-car["Magnet car: it goes nowhere"]
  boundary --> horse-buggy["Horse and buggy: the Earth does the pushing"]
  mass-inertia --> delta-v["dv = (F/m)t: the four scalings"]
  delta-v --> gravity-horizontal["Doubling g: horizontal speed gain unchanged"]
  weight-mg --> gravity-horizontal
  delta-v --> what-changes-speed["What changes a block's speed"]
  gravity-horizontal --> what-changes-speed
  boundary --> what-changes-speed
`;

const UNIT_4_1_OBJECTIVES = [
	{ id: "obj_inertia-systems-action-reaction_1", text: "Falling rocks and air drag ratio" },
	{ id: "obj_inertia-systems-action-reaction_2", text: "System boundary and internal force cancellation" },
	{ id: "obj_inertia-systems-action-reaction_3", text: "External traction in horse and buggy" },
	{ id: "obj_inertia-systems-action-reaction_4", text: "Impulse/velocity scaling and horizontal independence" },
] as const;

const UNIT_4_1_NODE_OBJECTIVES: Record<string, string[]> = {
	"free-fall": ["obj_inertia-systems-action-reaction_1"],
	"drag-ratio": ["obj_inertia-systems-action-reaction_1"],
	boundary: ["obj_inertia-systems-action-reaction_2"],
	"magnet-car": ["obj_inertia-systems-action-reaction_2"],
	"horse-buggy": ["obj_inertia-systems-action-reaction_3"],
	"delta-v": ["obj_inertia-systems-action-reaction_4"],
	"gravity-horizontal": ["obj_inertia-systems-action-reaction_4"],
	"what-changes-speed": ["obj_inertia-systems-action-reaction_4"],
};

const ESTABLISHED_ROOTS = ["mass-inertia", "weight-mg", "third-law"] as const;

describe("AH-3 — Unit 4.1 11-Node DAG with Probe-Established Roots", () => {
	it("persists established roots, renders them visited immediately, tracks taught coverage separately, and unlocks completion + explored without re-teaching roots", async () => {
		useIsolatedDataDir("lh-ah3-unit41-");

		const archChat = chatStore.createChat("Mechanics Architect", "curriculum-architect");
		const curriculum = curriculumStore.createCurriculum({
			title: "Mechanics",
			goal: "Master Newtonian mechanics",
			architectChatId: archChat.id,
		});
		curriculumStore.replaceDraftStructure(curriculum.id, {
			title: "Mechanics",
			milestones: [{ id: "m4", title: "Newton's Laws", orderIndex: 0 }],
			units: [
				{
					id: "unit_4_1",
					slug: "inertia-systems-action-reaction",
					milestoneId: "m4",
					title: "Inertia, Systems, and Action–Reaction",
					summary: "Falling rocks, magnet car, horse and buggy, and speed changes",
					orderIndex: 0,
					objectives: UNIT_4_1_OBJECTIVES.map((o) => ({ id: o.id, text: o.text, status: "unassessed" as const })),
					prereqIds: [],
				},
			],
		});
		curriculumStore.activateCurriculum(curriculum.id, "Activated");

		const lessonChat = chatStore.createChat("Unit 4.1 Lesson", "teach");
		curriculumStore.linkUnitSession({
			curriculumId: curriculum.id,
			unitId: "unit_4_1",
			chatId: lessonChat.id,
			role: "lesson",
		});

		const probeTranscript: LhMessage[] = [
			newUserMessage("Let's work through Unit 4.1."),
			...probeExchange("probe"),
			...probeDonePair(),
		];
		chatStore.saveMessages(lessonChat.id, probeTranscript);

		const ledger = createLessonPlanLedger();
		const tools = planTools(
			{
				chatId: lessonChat.id,
				chatStore,
				unitObjectives: () => UNIT_4_1_OBJECTIVES,
			},
			ledger,
		);

		const initRes = await tools.plan_init!.execute("tc_pi_u41", {
			mermaid: UNIT_4_1_MERMAID,
			nodeObjectives: UNIT_4_1_NODE_OBJECTIVES,
			establishedNodeIds: [...ESTABLISHED_ROOTS],
		});
		const details = initRes.details as PlanToolResult;
		assert.equal(details.ok, true);
		const tree = details.tree!;
		assert.equal(tree.nodes.length, 11);
		assert.equal(tree.edges.length, 13);

		// Established flag persisted ONLY on the 3 foundation roots
		for (const node of tree.nodes) {
			if ((ESTABLISHED_ROOTS as readonly string[]).includes(node.id)) {
				assert.equal(node.established, true, `${node.id} should be persisted with established: true`);
			} else {
				assert.equal(node.established, undefined, `${node.id} must not be marked established`);
			}
		}

		// Tool result status line separates pre-known vs taught nodes
		const initText = (initRes.content[0] as { type: "text"; text: string }).text;
		assert.match(initText, /\[Plan Map: 3 pre-known · 0\/8 taught covered · uncovered: free-fall/);
		assert.match(initText, /sinks verified: 0\/4/);
		assert.match(initText, /lesson incomplete\]/);

		// Derive statuses right after plan_init (0 quiz calls): roots are established, taught nodes upcoming!
		const lhAtInit = derivePlanStatusesLh(tree, probeTranscript);
		const uiAtInit = derivePlanStatuses(tree, []);
		assert.equal(lhAtInit.current, null);
		assert.equal(uiAtInit.current, null);
		for (const rootId of ESTABLISHED_ROOTS) {
			assert.equal(derivedNodeStatus(lhAtInit, rootId), "established");
			assert.equal(derivedNodeStatus(uiAtInit, rootId), "established");
		}
		assert.equal(derivedNodeStatus(lhAtInit, "free-fall"), "upcoming");
		assert.equal(derivedNodeStatus(uiAtInit, "free-fall"), "upcoming");

		// If an established root IS explicitly tagged later, `current` still wins!
		const revisitedRootUi = derivePlanStatuses(tree, [
			{ parts: [{ type: "tool-quiz", state: "input-available", input: { nodeId: "mass-inertia" } }] },
		]);
		const revisitedRootLh = derivePlanStatusesLh(tree, [...probeTranscript, ...quizCheckPair("mass-inertia", true)]);
		assert.equal(derivedNodeStatus(revisitedRootUi, "mass-inertia"), "current");
		assert.equal(derivedNodeStatus(revisitedRootLh, "mass-inertia"), "current");
		assert.equal(derivedNodeStatus(revisitedRootLh, "weight-mg"), "established");

		// planTreeToText (used by both Compaction and AH-2 Side-Chat!) tags roots as [pre-known]
		const treeTextAtInit = planTreeToText(tree, probeTranscript)!;
		assert.match(treeTextAtInit, /- \[pre-known\] Mass = inertia: a = F\/m \(mass-inertia\)/);
		assert.match(treeTextAtInit, /- \[pre-known\] Weight = mg: same g for every mass \(weight-mg\)/);
		assert.match(treeTextAtInit, /- \[pre-known\] Third law: equal, opposite, on two objects \(third-law\)/);
		assert.match(treeTextAtInit, /- \[upcoming, unverified\] Falling rocks: a = mg\/m = g \(free-fall\)/);
		const sideSnap = formatSidePlanSnapshot(tree, probeTranscript)!;
		assert.match(sideSnap.text, /\[pre-known\].*\(mass-inertia\)/);
		assert.match(sideSnap.text, /\[Plan Map: 3 pre-known · 0\/8 taught covered/);

		// Mid-lesson: 3 taught nodes covered (free-fall, boundary, magnet-car verified) -> 3 pre-known · 3/8 taught covered
		const midLessonMessages: LhMessage[] = [
			...probeTranscript,
			...quizCheckPair("free-fall", true),
			...quizCheckPair("boundary", true),
			...quizCheckPair("magnet-car", true),
		];
		const midCompletion = evaluatePlanCompletion(tree, midLessonMessages);
		assert.equal(midCompletion.complete, false);
		assert.deepEqual(midCompletion.establishedNodeIds, ["mass-inertia", "weight-mg", "third-law"]);
		assert.equal(midCompletion.coveredNodeIds.length, 6);
		assert.equal(midCompletion.uncoveredNodeIds.length, 5);
		assert.deepEqual(midCompletion.verifiedSinkNodeIds, ["magnet-car"]);
		const midLine = formatPlanMapStatusLine(tree, midLessonMessages)!;
		assert.match(
			midLine,
			/^\[Plan Map: 3 pre-known · 3\/8 taught covered · current: magnet-car · uncovered: .* · sinks verified: 1\/4 .* · lesson incomplete\]$/,
		);

		// Complete all 8 taught nodes + all 4 sinks WITHOUT ever touching the 3 established roots!
		const fullLessonMessages: LhMessage[] = [
			...midLessonMessages,
			...quizCheckPair("drag-ratio", true),
			...quizCheckPair("horse-buggy", true),
			...quizCheckPair("delta-v", true),
			...quizCheckPair("gravity-horizontal", true),
			...quizCheckPair("what-changes-speed", true),
		];
		const fullCompletion = evaluatePlanCompletion(tree, fullLessonMessages);
		assert.equal(fullCompletion.complete, true, "Established roots must never deadlock completion");
		assert.deepEqual(fullCompletion.establishedNodeIds, ["mass-inertia", "weight-mg", "third-law"]);
		assert.equal(fullCompletion.coveredNodeIds.length, 11);
		assert.deepEqual(fullCompletion.uncoveredNodeIds, []);
		assert.deepEqual(
			[...fullCompletion.verifiedSinkNodeIds].sort(),
			["drag-ratio", "horse-buggy", "magnet-car", "what-changes-speed"],
		);
		assert.deepEqual(fullCompletion.unverifiedSinkNodeIds, []);

		const fullLine = formatPlanMapStatusLine(tree, fullLessonMessages)!;
		assert.equal(
			fullLine,
			"[Plan Map: 3 pre-known · 8/8 taught covered · current: what-changes-speed · sinks verified: 4/4 · lesson ready to wrap up]",
		);

		// Curriculum sync transitions Unit 4.1 cleanly to `explored`!
		chatStore.saveMessages(lessonChat.id, fullLessonMessages);
		syncCurriculumFromTurnEvent({
			chatId: lessonChat.id,
			kind: "teach",
			record: chatStore.getChat(lessonChat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(curriculum.id, "unit_4_1")!.status, "explored");
	});
});

describe("AH-3 — 5 Anti-Rubber-Stamp Guards on `plan_init.establishedNodeIds`", () => {
	it("Guard 1: rejects unknown slug in establishedNodeIds without persisting", async () => {
		useIsolatedDataDir("lh-ah3-guard1-");
		const chat = chatStore.createChat("Guard 1", "teach");
		chatStore.saveMessages(chat.id, [...probeExchange("probe"), ...probeDonePair()]);
		const tools = planTools({ chatId: chat.id, chatStore });

		const res = (await tools.plan_init!.execute("tc_g1", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia", "nonexistent-root"],
		})).details as PlanToolResult;
		assert.equal(res.ok, false);
		assert.match(res.error!, /unknown node slug/i);
		assert.match(res.error!, /nonexistent-root/);
		assert.equal(chatStore.getChat(chat.id)!.tree, undefined);
	});

	it("Guard 2: rejects without probe_done OR without non-error, non-dismissed learner-answered probe/recall/plugin-probe", async () => {
		useIsolatedDataDir("lh-ah3-guard2-");
		const chat = chatStore.createChat("Guard 2", "teach");
		const tools = planTools({ chatId: chat.id, chatStore });

		// 2a: Answered probe exists, but probe_done has NOT concluded yet
		chatStore.saveMessages(chat.id, [...probeExchange("probe")]);
		const noProbeDone = (await tools.plan_init!.execute("tc_g2a", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia"],
		})).details as PlanToolResult;
		assert.equal(noProbeDone.ok, false);
		assert.match(noProbeDone.error!, /probe_done/i);

		// 2b: probe_done concluded with ZERO probe questions
		chatStore.saveMessages(chat.id, [...probeDonePair()]);
		const zeroProbes = (await tools.plan_init!.execute("tc_g2b", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia"],
		})).details as PlanToolResult;
		assert.equal(zeroProbes.ok, false);
		assert.match(zeroProbes.error!, /learner-answered probe/i);

		// 2c: probe_done + ONLY dismissed probe & errored probe -> still rejected!
		chatStore.saveMessages(chat.id, [
			...probeExchange("probe", { dismissed: true }),
			...probeExchange("probe", { isError: true }),
			...pluginProbeExchange({ variant: "probe", cancelled: true }),
			...pluginProbeExchange({ variant: "teach", cancelled: false }),
			...probeDonePair(),
		]);
		const invalidProbes = (await tools.plan_init!.execute("tc_g2c", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia"],
		})).details as PlanToolResult;
		assert.equal(invalidProbes.ok, false);
		assert.match(invalidProbes.error!, /learner-answered probe/i);
		assert.equal(chatStore.getChat(chat.id)!.tree, undefined);

		// 2d: Positive — answered `recall` + probe_done succeeds
		chatStore.saveMessages(chat.id, [...probeExchange("recall"), ...probeDonePair()]);
		const okRecall = (await tools.plan_init!.execute("tc_g2d", {
			mermaid: "graph TD\n  root[Root] --> goal[Goal]\n",
			establishedNodeIds: ["root"],
		})).details as PlanToolResult;
		assert.equal(okRecall.ok, true);
		assert.equal(okRecall.tree!.nodes[0]!.established, true);

		// 2e: Positive — answered plugin probe (`variant: "probe"`) + probe_done succeeds
		chatStore.saveMessages(chat.id, [...pluginProbeExchange({ variant: "probe" }), ...probeDonePair()]);
		const okPluginProbe = (await tools.plan_init!.execute("tc_g2e", {
			mermaid: "graph TD\n  root[Root] --> goal[Goal]\n",
			establishedNodeIds: ["root"],
		})).details as PlanToolResult;
		assert.equal(okPluginProbe.ok, true);
		assert.equal(okPluginProbe.tree!.nodes[0]!.established, true);
	});

	it("Guard 3: rejects sink nodes (outDegree === 0) AND non-downward-closed cuts, while accepting multi-level bottom cuts", async () => {
		useIsolatedDataDir("lh-ah3-guard3-");
		const chat = chatStore.createChat("Guard 3", "teach");
		chatStore.saveMessages(chat.id, [...probeExchange("probe"), ...probeDonePair()]);
		const tools = planTools({ chatId: chat.id, chatStore });

		// 3a: Sink node rejected
		const sinkRes = (await tools.plan_init!.execute("tc_g3a", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia", "drag-ratio"],
		})).details as PlanToolResult;
		assert.equal(sinkRes.ok, false);
		assert.match(sinkRes.error!, /sink/i);
		assert.match(sinkRes.error!, /drag-ratio/);

		// 3b: Non-root node missing a prerequisite (free-fall depends on mass-inertia AND weight-mg)
		const nonBottomRes = (await tools.plan_init!.execute("tc_g3b", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia", "free-fall"],
		})).details as PlanToolResult;
		assert.equal(nonBottomRes.ok, false);
		assert.match(nonBottomRes.error!, /downward-closed/i);
		assert.match(nonBottomRes.error!, /free-fall/);
		assert.equal(chatStore.getChat(chat.id)!.tree, undefined);

		// 3c: Valid multi-level downward-closed bottom cut (free-fall without objectiveIds, both prereqs included)
		const multiLevelRes = (await tools.plan_init!.execute("tc_g3c", {
			mermaid: UNIT_4_1_MERMAID,
			establishedNodeIds: ["mass-inertia", "weight-mg", "free-fall"],
		})).details as PlanToolResult;
		assert.equal(multiLevelRes.ok, true);
		assert.deepEqual(
			multiLevelRes.tree!.nodes.filter((n) => n.established).map((n) => n.id).sort(),
			["free-fall", "mass-inertia", "weight-mg"],
		);
	});

	it("Guard 4: rejects established slugs that carry target unit objectives in nodeObjectives", async () => {
		useIsolatedDataDir("lh-ah3-guard4-");
		const chat = chatStore.createChat("Guard 4", "teach");
		chatStore.saveMessages(chat.id, [...probeExchange("probe"), ...probeDonePair()]);
		const tools = planTools({
			chatId: chat.id,
			chatStore,
			unitObjectives: () => UNIT_4_1_OBJECTIVES,
		});

		const objRes = (await tools.plan_init!.execute("tc_g4", {
			mermaid: UNIT_4_1_MERMAID,
			nodeObjectives: {
				...UNIT_4_1_NODE_OBJECTIVES,
				"mass-inertia": ["obj_inertia-systems-action-reaction_1"],
			},
			establishedNodeIds: ["mass-inertia", "weight-mg", "third-law"],
		})).details as PlanToolResult;
		assert.equal(objRes.ok, false);
		assert.match(objRes.error!, /objective/i);
		assert.match(objRes.error!, /mass-inertia/);
		assert.equal(chatStore.getChat(chat.id)!.tree, undefined);
	});

	it("Guard 5: rejects establishedNodeIds leaving fewer than 1 non-established node in the tree", async () => {
		useIsolatedDataDir("lh-ah3-guard5-");
		const chat = chatStore.createChat("Guard 5", "teach");
		chatStore.saveMessages(chat.id, [...probeExchange("probe"), ...probeDonePair()]);
		const tools = planTools({ chatId: chat.id, chatStore });

		const allNodesRes = (await tools.plan_init!.execute("tc_g5", {
			mermaid: "graph TD\n  a[Root] --> b[Goal]\n",
			establishedNodeIds: ["a", "b"],
		})).details as PlanToolResult;
		assert.equal(allNodesRes.ok, false);
		assert.match(allNodesRes.error!, /at least 1 non-established node/i);
		assert.equal(chatStore.getChat(chat.id)!.tree, undefined);
	});
});

describe("AH-3 — Defensive Sink Protection & Legacy Tree Backward Compatibility", () => {
	it("never lets a hand-crafted established:true on a sink node spoof coverage or verification in evaluatePlanCompletion", () => {
		const tamperedTree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "root", title: "Root", established: true },
				{ id: "sink", title: "Goal Sink", established: true },
			],
			edges: [{ from: "root", to: "sink" }],
		};

		const result = evaluatePlanCompletion(tamperedTree, []);
		assert.equal(result.complete, false);
		assert.deepEqual(result.establishedNodeIds, ["root"]);
		assert.deepEqual(result.coveredNodeIds, ["root"]);
		assert.deepEqual(result.uncoveredNodeIds, ["sink"]);
		assert.deepEqual(result.verifiedSinkNodeIds, []);
		assert.deepEqual(result.unverifiedSinkNodeIds, ["sink"]);
	});

	it("preserves 100% legacy behavior on PlanTrees without `established` fields", async () => {
		useIsolatedDataDir("lh-ah3-legacy-");

		const legacyTree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "step-1", title: "Step 1" },
				{ id: "step-2", title: "Step 2" },
			],
			edges: [{ from: "step-1", to: "step-2" }],
		};

		const emptyEval = evaluatePlanCompletion(legacyTree, []);
		assert.equal(emptyEval.complete, false);
		assert.deepEqual(emptyEval.establishedNodeIds, []);
		assert.deepEqual(emptyEval.coveredNodeIds, []);
		assert.deepEqual(emptyEval.uncoveredNodeIds, ["step-1", "step-2"]);

		const statusAtStart = formatPlanMapStatusLine(legacyTree, [])!;
		assert.equal(
			statusAtStart,
			"[Plan Map: 0/2 covered · uncovered: step-1, step-2 · sinks verified: 0/1 (unverified: step-2) · lesson incomplete]",
		);
		assert.doesNotMatch(statusAtStart, /pre-known|taught covered/);

		const textAtStart = planTreeToText(legacyTree, [])!;
		assert.match(textAtStart, /- \[upcoming, unverified\] Step 1 \(step-1\)/);
		assert.match(textAtStart, /- \[upcoming, unverified\] Step 2 \(step-2\)/);
		assert.doesNotMatch(textAtStart, /pre-known/);

		// Legacy plan_init without establishedNodeIds (or empty array) still works without prior probe
		const chat = chatStore.createChat("Legacy plan_init", "teach");
		const tools = planTools({ chatId: chat.id, chatStore });
		const res = (await tools.plan_init!.execute("tc_leg", {
			mermaid: "graph TD\n  step-1[Step 1] --> step-2[Step 2]\n",
			establishedNodeIds: [],
		})).details as PlanToolResult;
		assert.equal(res.ok, true);
		assert.equal(res.tree!.nodes.every((n) => n.established === undefined), true);
	});

	it("retires superseded probe-handoff steers once learner/teacher advances past probe_done (zero zombie wake)", async () => {
		useIsolatedDataDir("lh-ah3-zombie-probe-handoff-");
		const { buildProbeHandoffSteer, newUserMessage, resolveTargetId } = await import("../src/core/index.ts");
		const { deliverJobResult, discardChatDeliveries, noteSteersDurable, setTurnRunner } = await import("../src/server/jobs.ts");

		// Polish #6: optional sky: / [sky:...] prefixes normalize cleanly to canonical node IDs
		const sampleNodes = [{ id: "n_eval_obj2_fbd_system", name: "System Boundary Cancellation" }];
		assert.equal(resolveTargetId("sky:n_eval_obj2_fbd_system", sampleNodes), "n_eval_obj2_fbd_system");
		assert.equal(resolveTargetId("[sky:n_eval_obj2_fbd_system]", sampleNodes), "n_eval_obj2_fbd_system");
		assert.equal(resolveTargetId("sky:n_nonexistent", sampleNodes), null);

		const chat = chatStore.createChat("Fast Learner Lesson", "teach");
		const probeDoneMsgs: LhMessage[] = [
			newUserMessage("I know basics, let's probe."),
			makeAssistant([
				{ type: "toolCall", id: "tc_pd", name: "probe_done", arguments: { assessment: { summary: "Strong basics" } } },
			]),
			makeToolResult("tc_pd", "probe_done", { ok: true }),
		];
		chatStore.saveMessages(chat.id, probeDoneMsgs);

		let wakeFired = 0;
		setTurnRunner(async () => {
			wakeFired++;
			return 200;
		});
		try {
			const handoffPromise = deliverJobResult(buildProbeHandoffSteer(chat.id));

			// Fast learner sends a message before the 750ms idle wake fires.
			const afterLearner = [...probeDoneMsgs, newUserMessage("Let's jump right into FBDs.")];
			chatStore.saveMessages(chat.id, afterLearner);
			noteSteersDurable(chat.id, afterLearner);

			await handoffPromise;
			await new Promise((r) => setTimeout(r, 850));
			assert.equal(wakeFired, 0, "Superseded probe-handoff steer must NEVER wake late after learner advanced");
		} finally {
			discardChatDeliveries(chat.id);
		}
	});
});
