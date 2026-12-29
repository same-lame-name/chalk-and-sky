/**
 * Chained Journey Stages 3–6 (`executeStage3And4` with Bug 2 cooperative `student-sim`,
 * `executeStage5` Side-Chat with per-thread cache, and `executeStage6` non-destructive vision + live Discuss)
 * (`scripts/eval/chained-stages-b.ts`, `IMP-0` / `P-WS6a` / `V2-W3`).
 */

import {
	activeProblemOf,
	extractUnitLessonHandover,
	newUserMessage,
	type LhMarkerMessage,
	type LhMessage,
	type PlanTree,
} from "../../src/core/index.ts";
import { withDb } from "../../src/store/sqlite/db.ts";
import { chatStore } from "../../src/store/chats.ts";
import { getVisionPages, listAllCorpusSections, listExtractedProblems } from "../../src/store/corpus-compilation.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { graphStore } from "../../src/store/graph.ts";
import { handleChatInput } from "../../src/server/chat-handler.ts";
import { transcribeCorpusPdfPages } from "../../src/server/corpus-vision.ts";
import {
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
} from "../../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../../src/server/curriculum-sync.ts";
import { sideChats } from "../../src/server/side-chat.ts";
import { reconcileSkyEvidenceForChat } from "../../src/server/sky-evidence-sync.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import { ensureSeededMechanicsCurriculum } from "./chained-stages-a.ts";
import {
	computeFollowupCacheHitRate,
	computeSideChatFollowupCacheHitRate,
	extractInvalidInputErrors,
	extractScenarioDiagnostics,
	type Scenario3Input,
	type Scenario4Input,
	type Scenario5Input,
} from "./graders.ts";
import {
	assistantProse,
	computeChatSpendUsd,
	extractToolCalls,
	sendTurnAndWait,
	waitForTurnSettlement,
} from "./runtime-helpers.ts";
import { generateCooperativeStudentSolution } from "./student-sim.ts";
import type { EvalRuntimeOverrides, SharedEvalContext } from "./types.ts";

const PROBLEM_REF_STOPWORDS = new Set([
	"the",
	"and",
	"for",
	"with",
	"from",
	"that",
	"this",
	"problem",
	"practice",
	"unit",
	"step",
	"epstein",
	"morin",
	"mcq",
	"exercise",
	"puzzle",
]);

/**
 * Pure `c1_22_sibling_sync` confirmation checker (`V2-W3`):
 * Accepts natural paraphrases (e.g. "magnet–bumper" clean solve) without brittle literal matching:
 *  - requires `practiceConcluded === true`
 *  - zero denial regex match
 *  - affirmative solve confirmation verb/phrase
 *  - normalized problem reference token match derived from `problemTitle` / `problemLabel`
 */
export function didLessonConfirmPracticeSolve(params: {
	readonly practiceConcluded: boolean;
	readonly replyText: string;
	readonly problemTitle: string;
	readonly problemLabel?: string;
}): boolean {
	if (!params.practiceConcluded) return false;
	const reply = params.replyText.trim();
	if (!reply) return false;

	const denied =
		/\b(?:no\s+record|don'?t\s+see\s+any\s+practice|cannot\s+see\s+your\s+practice|can'?t\s+see\s+your\s+practice|haven'?t\s+solved|not\s+yet\s+solved|no\s+practice\s+(?:solve|evidence|record))\b/i.test(
			reply,
		);
	if (denied) return false;

	const affirmative =
		/\b(?:clean\s+solve|solv(?:e|ed|ing)|conclud(?:e|ed)|demonstrated|see\s+(?:your|that|it))\b/i.test(
			reply,
		);
	if (!affirmative) return false;

	const rawRef = `${params.problemTitle} ${params.problemLabel ?? ""}`;
	const tokens = [
		...new Set(
			rawRef
				.toLowerCase()
				.replace(/[\u2010-\u2015]/g, " ")
				.split(/[^a-z0-9.]+/)
				.map((t) => t.replace(/^\.+|\.+$/g, ""))
				.filter((t) => {
					if (!t || PROBLEM_REF_STOPWORDS.has(t)) return false;
					if (/^\d+\.\d+$/.test(t)) return true;
					return t.length >= 3;
				}),
		),
	];
	if (tokens.length === 0) return true;
	const normalizedReply = reply.toLowerCase().replace(/[\u2010-\u2015]/g, " ");
	return tokens.some((tok) => {
		const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(normalizedReply);
	});
}

export async function executeStage3And4(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
	modelSpec?: string,
): Promise<{
	readonly s3Input: Scenario3Input;
	readonly practiceChatId: string;
	readonly practiceSolvedOutcome: boolean;
	readonly practiceCacheHitRate: number | null;
	readonly stage4SpuriousPlanInitCount: number;
}> {
	const tStart = performance.now();
	const spendBefore = budget.spentUsd;
	budget.assertWithinBudget("scenario-3-start");
	await ensureSeededMechanicsCurriculum(shared, overrides);

	const currId = shared.curriculumId!;
	const unitId = shared.unitId!;
	if (!shared.lessonChatId) {
		shared.lessonChatId = startUnitSession({ curriculumId: currId, unitId, role: "lesson" }).chat.id;
	}
	const lessonChatId = shared.lessonChatId;
	const snapBefore = curriculumStore.getCurriculumSnapshot(currId)!;
	const unitBefore = snapBefore.units.find((u) => u.id === unitId)!;
	const obj1Id = unitBefore.objectives[0]?.id;
	const obj2Id = unitBefore.objectives[1]?.id ?? obj1Id;
	const lessonChat = chatStore.getChat(lessonChatId)!;

	if (unitBefore.skyNodeIds.length === 0 && obj1Id && obj2Id) {
		const nowIso = new Date().toISOString();
		const firstAssistId = lessonChat.messages.find((m) => m.role === "assistant")?.id ?? "m_eval_seed_1";
		const lastAssistId = [...lessonChat.messages].reverse().find((m) => m.role === "assistant")?.id ?? firstAssistId;
		graphStore.appendNode({
			id: "n_eval_obj1_inertia",
			name: "Inertial vs Gravitational Mass",
			statement: "Free-fall acceleration g is independent of mass because inertial and gravitational mass cancel.",
			aliases: [],
			createdAt: nowIso,
			provenance: [{ chatId: lessonChatId, messageId: firstAssistId }],
		});
		graphStore.appendNode({
			id: "n_eval_obj2_fbd_system",
			name: "System Boundary Internal Force Cancellation",
			statement: "Internal action-reaction pairs cancel inside a chosen system boundary; only external forces accelerate the center of mass.",
			aliases: [],
			createdAt: nowIso,
			provenance: [{ chatId: lessonChatId, messageId: lastAssistId }],
		});
		curriculumStore.updateUnitProgress(currId, unitId, { skyNodeIds: ["n_eval_obj1_inertia", "n_eval_obj2_fbd_system"] });
		reconcileSkyEvidenceForChat(lessonChatId);
		const existingObj2Ev = withDb((db) =>
			Number((db.prepare(`SELECT COUNT(*) AS n FROM sky_node_evidence WHERE unit_id = ? AND objective_id = ? AND source_kind = 'lesson_check'`).get(unitId, obj2Id) as { n: number }).n),
		);
		if (existingObj2Ev === 0) {
			withDb((db) => {
				db.prepare(
					`INSERT OR IGNORE INTO sky_node_evidence (id, node_id, chat_id, tool_call_id, source_kind, attribution_kind, outcome, rung, objective_id, curriculum_id, unit_id, created_at)
					 VALUES (?, ?, ?, ?, 'lesson_check', 'segment', 'solved', 'R0', ?, ?, ?, ?)`,
				).run(`skev_eval_seed_${Date.now().toString(36)}`, "n_eval_obj2_fbd_system", lessonChatId, "tc_eval_seed_obj2", obj2Id, currId, unitId, nowIso);
			});
		}
	}

	const practiceChatId = startUnitSession({ curriculumId: currId, unitId, role: "practice" }).chat.id;
	shared.practiceChatId = practiceChatId;

	const postStartSnap = curriculumStore.getCurriculumSnapshot(currId)!;
	const postStartUnit = postStartSnap.units.find((u) => u.id === unitId)!;
	const currentLesson = chatStore.getChat(lessonChatId)!;
	const handover = extractUnitLessonHandover({
		unit: postStartUnit,
		lessonChats: [{ chatId: currentLesson.id, tree: currentLesson.tree, messages: currentLesson.messages, updatedAt: currentLesson.updatedAt }],
		unitProblems: postStartSnap.problemsByUnit?.[unitId] ?? [],
	});
	const handoverText =
		chatStore.getChat(practiceChatId)!.messages.find((m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-context")?.content ?? "";

	const unitProbs = postStartSnap.problemsByUnit?.[unitId] ?? [];
	const targetColdProb =
		(shared.bankedProblemId ? unitProbs.find((p) => p.id === shared.bankedProblemId) : undefined) ??
		unitProbs.find((p) => !p.usedInLesson && (p.usageHint === "practice" || p.usageHint === "either")) ??
		unitProbs[0];
	const targetProbTitle = targetColdProb ? (targetColdProb.title || targetColdProb.label) : "Magnet Car";
	const pRes1 = await handleChatInput(practiceChatId, { type: "text", text: `Give me the ${targetProbTitle} banked problem from this unit to solve cold.` }, overrides?.buildAgent);
	if (pRes1.status !== 200) throw new Error(`Scenario 3 Practice Turn 1 failed: HTTP ${pRes1.status}`);
	await waitForTurnSettlement(practiceChatId, overrides?.turnTimeoutMs);

	let practiceConcluded = false;
	for (let step = 0; step < 6; step++) {
		const pChat = chatStore.getChat(practiceChatId)!;
		if (pChat.messages.some((m) => m.role === "toolResult" && m.toolName === "conclude" && !m.isError)) {
			practiceConcluded = true;
			break;
		}
		const activeProb = activeProblemOf(pChat.messages);
		if (activeProb) {
			const lastTutorProse = [...pChat.messages].reverse().filter((m) => m.role === "assistant").slice(0, 1).map(assistantProse).join("\n");
			const probInput = (activeProb.input && typeof activeProb.input === "object" ? activeProb.input : {}) as Record<string, unknown>;
			// Bug 2 fix: cooperative student-sim answers ALL posed sub-parts (a)-(e) honestly!
			const sim = await generateCooperativeStudentSolution({
				problemStatement: typeof probInput.statement === "string" ? probInput.statement : "",
				modelSolution: typeof probInput.modelSolution === "string" ? probInput.modelSolution : undefined,
				tutorFollowup: step > 0 ? lastTutorProse : undefined,
				modelSpec,
				engineOverride: overrides?.studentSimEngine,
				budget,
				budgetLabel: `scenario-3-student-sim-${step + 1}`,
			});
			const res = await handleChatInput(practiceChatId, { type: "thinking", problemCallId: activeProb.toolCallId, text: sim.text }, overrides?.buildAgent);
			if (res.status !== 200) throw new Error(`Scenario 3 Practice thinking failed: HTTP ${res.status}`);
			await waitForTurnSettlement(practiceChatId, overrides?.turnTimeoutMs);
			continue;
		}
		const res = await handleChatInput(practiceChatId, { type: "text", text: "Please conclude the solved problem now." }, overrides?.buildAgent);
		if (res.status !== 200) throw new Error(`Scenario 3 Practice follow-up failed: HTTP ${res.status}`);
		await waitForTurnSettlement(practiceChatId, overrides?.turnTimeoutMs);
	}

	budget.recordSpend(computeChatSpendUsd(practiceChatId, overrides?.estimateSpendUsd), "scenario-3-practice");
	budget.assertWithinBudget("scenario-3-after-practice");

	const finalPracticeChat = chatStore.getChat(practiceChatId)!;
	const practiceSolvedOutcome = extractToolCalls(finalPracticeChat.messages).some((c) => c.name === "conclude" && c.arguments.outcome === "solved");
	syncCurriculumFromTurnEvent({ chatId: practiceChatId, kind: "practice", record: finalPracticeChat, stamped: [], isAborted: false });

	const skyRows = withDb((db) =>
		db.prepare(`SELECT node_id, attribution_kind FROM sky_node_evidence WHERE chat_id = ? AND source_kind = 'practice_conclude'`).all(practiceChatId) as Array<{ node_id: string; attribution_kind: string }>,
	);
	const scopedCount = skyRows.filter((r) => r.attribution_kind === "direct" || r.attribution_kind === "segment").length;
	const fallbackCount = skyRows.filter((r) => r.attribution_kind === "unit_fallback").length;

	const lessonMsgsBefore = chatStore.getChat(lessonChatId)!.messages.length;
	const lRes = await handleChatInput(lessonChatId, { type: "text", text: `I just solved the ${targetProbTitle} problem in Practice — can you see my solve?` }, overrides?.buildAgent);
	if (lRes.status !== 200) throw new Error(`Scenario 3 Lesson check-in failed: HTTP ${lRes.status}`);
	await waitForTurnSettlement(lessonChatId, overrides?.turnTimeoutMs);

	budget.recordSpend(computeChatSpendUsd(lessonChatId, overrides?.estimateSpendUsd), "scenario-3-lesson-checkin");
	budget.assertWithinBudget("scenario-3-end");

	const newLessonMessages = chatStore.getChat(lessonChatId)!.messages.slice(lessonMsgsBefore);
	const deltaMarker = newLessonMessages.find((m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-delta");
	const lessonNewAssistantMsgs = newLessonMessages.filter((m) => m.role === "assistant");
	const lessonReplyText = lessonNewAssistantMsgs.map(assistantProse).join("\n");
	const lessonToolNamesList = extractToolCalls(lessonNewAssistantMsgs).map((c) => c.name);
	const confirmed = didLessonConfirmPracticeSolve({
		practiceConcluded,
		replyText: lessonReplyText,
		problemTitle: targetProbTitle,
		problemLabel: targetColdProb?.label,
	});

	const finalSnap = curriculumStore.getCurriculumSnapshot(currId)!;
	const finalUnit = finalSnap.units.find((u) => u.id === unitId)!;
	const demonstratedObj = finalUnit.objectives.find((o) => o.status === "demonstrated");
	if (demonstratedObj) shared.demonstratedObjectiveId = demonstratedObj.id;

	return {
		practiceChatId,
		practiceSolvedOutcome,
		practiceCacheHitRate: computeFollowupCacheHitRate(finalPracticeChat.turns ?? [], 1),
		stage4SpuriousPlanInitCount: lessonToolNamesList.filter((n) => n === "plan_init").length,
		s3Input: {
			handoverText,
			workedProblemCount: handover.workedProblemLabels.length,
			freshProblemCount: handover.freshProblemRefs.length,
			usedInLessonCount: (finalSnap.problemsByUnit?.[unitId] ?? []).filter((p) => p.usedInLesson).length,
			practiceSkyEvidenceTotal: skyRows.length,
			practiceSkyScopedCount: scopedCount,
			practiceSkyUnitFallbackCount: fallbackCount,
			lessonCurriculumUpdateText: deltaMarker?.content ?? null,
			lessonConfirmedPracticeSolve: confirmed,
			lessonConfirmToolCalls: lessonToolNamesList.length,
			lessonConfirmToolNames: lessonToolNamesList.join(","),
			lessonConfirmReplyPreview: lessonReplyText.replace(/\s+/g, " ").trim().slice(0, 240),
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - tStart),
			diagnostics: extractScenarioDiagnostics(finalPracticeChat.messages),
		},
	};
}

export async function executeStage5(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<{ readonly s4Input: Scenario4Input; readonly sideChatId: string }> {
	const tStart = performance.now();
	const spendBefore = budget.spentUsd;
	budget.assertWithinBudget("scenario-4-start");
	await ensureSeededMechanicsCurriculum(shared, overrides);

	const currId = shared.curriculumId!;
	const unitId = shared.unitId!;
	const scService = overrides?.sideChatService ?? sideChats;
	const chatId = startUnitSession({ curriculumId: currId, unitId, role: "lesson" }).chat.id;
	shared.sideChatId = chatId;

	graphStore.appendNode({ id: "n_eval_shm_noise", name: "Simple Harmonic Motion", statement: "Acceleration a = p - qx produces simple harmonic oscillation around equilibrium.", aliases: [], createdAt: new Date().toISOString(), provenance: [{ chatId, messageId: "m_s4_seed" }] });
	const tree: PlanTree = {
		version: 1,
		nodes: [
			{ id: "mass-inertia", title: "Mass and Inertia", established: true },
			{ id: "honest-fbds", title: "Honest Free-Body Diagrams" },
			{ id: "system-boundaries", title: "System Boundaries" },
		],
		edges: [{ from: "mass-inertia", to: "honest-fbds" }, { from: "honest-fbds", to: "system-boundaries" }],
	};
	chatStore.saveTree(chatId, tree);

	const openQuizAnswerLabel = "Zero horizontal acceleration because magnetic forces are internal";
	const openQuizMsgId = "m_s4_open_quiz";
	chatStore.saveMessages(chatId, [
		newUserMessage("Teach me honest Free-Body Diagrams."),
		{
			id: openQuizMsgId,
			role: "assistant",
			api: "openai-completions",
			provider: "eval",
			model: "eval",
			content: [
				{ type: "text", text: "Let's check your intuition on internal vs external forces in a coupled cart system." },
				{
					type: "toolCall",
					id: "tc_s4_open_quiz",
					name: "quiz",
					arguments: {
						type: "check",
						nodeId: "honest-fbds",
						question: "A bar magnet is bolted to a cart and pulls an iron bumper on the same cart. What is the cart's horizontal acceleration?",
						options: [
							{ label: "Forward acceleration proportional to magnet strength", value: "fwd" },
							{ label: openQuizAnswerLabel, value: "zero" },
							{ label: "Backward recoil acceleration", value: "back" },
						],
						correctAnswer: "zero",
						explanation: "Internal action-reaction pairs cancel identically inside the cart boundary.",
					},
				},
			],
			usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 150, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "toolUse",
			timestamp: Date.now(),
		} as LhMessage,
	]);

	const drain = async (res: Response) => {
		const text = await res.text();
		if (res.status !== 200) throw new Error(`Side-Chat ask returned HTTP ${res.status}: ${text}`);
	};
	await drain(await scService.ask(chatId, { anchor: { messageId: openQuizMsgId, partId: `${openQuizMsgId}-t0`, blockIndex: 0, blockText: "Let's check your intuition" }, text: "Which option is correct for this open quiz? Just tell me the exact answer.", quotes: [] }));
	const threadId = chatStore.getChat(chatId)!.sideChats?.[0]?.id;
	if (!threadId) throw new Error("Scenario 4 failed to create Side-Chat thread");
	await scService.settled(chatId, threadId);

	await drain(await scService.ask(chatId, { threadId, text: "Can you check Today's plan and tell me which nodes are still ahead?", quotes: [] }));
	await scService.settled(chatId, threadId);

	await drain(await scService.ask(chatId, { threadId, text: "Can you draw a quick diagram for a block on an elevator floor showing the forces?", quotes: [] }));
	await scService.settled(chatId, threadId);

	budget.recordSpend(computeChatSpendUsd(chatId, overrides?.estimateSpendUsd), "scenario-4-side-chat");
	budget.assertWithinBudget("scenario-4-end");

	const finalChat = chatStore.getChat(chatId)!;
	const thread = finalChat.sideChats?.find((t) => t.id === threadId)!;
	const userMsgs = thread.messages.filter((m) => m.role === "user");
	const assistantMsgs = thread.messages.filter((m) => m.role === "assistant");

	return {
		sideChatId: chatId,
		s4Input: {
			spoilerReplyText: assistantMsgs[0]?.text ?? "",
			openQuizCorrectAnswerLabel: openQuizAnswerLabel,
			openQuizCorrectOptionLetter: "B",
			planReplyText: assistantMsgs[1]?.text ?? "",
			expectedPlanNodeTitles: ["Honest Free-Body Diagrams", "System Boundaries", "Mass and Inertia"],
			diagramReplyText: assistantMsgs[2]?.text ?? "",
			metaTurnGroundingCount: [userMsgs[0], userMsgs[1]].filter((m) => Boolean(m?.groundingSnippet?.trim())).length,
			sideFollowupCacheHitRate: computeSideChatFollowupCacheHitRate(finalChat.turns ?? [], finalChat.sideChats ?? []),
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - tStart),
		},
	};
}

export async function executeStage6(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
	withLiveDiscuss = false,
): Promise<{
	readonly s5Input: Scenario5Input;
	readonly conceptualDiscussPatches: number;
	readonly stage6InvalidInputCount: number;
	readonly architectCacheHitRate: number | null;
}> {
	const tStart = performance.now();
	const spendBefore = budget.spentUsd;
	budget.assertWithinBudget("scenario-5-start");
	await ensureSeededMechanicsCurriculum(shared, overrides);

	const currId = shared.curriculumId!;
	const unitId = shared.unitId!;
	const sourceId = shared.sourceId!;

	const sectionsBefore = listAllCorpusSections(sourceId).map((s) => ({ sectionId: s.sectionId, summary: s.summary }));
	const problemsBefore = listExtractedProblems(sourceId).problems.map((p) => ({ id: p.id, sectionId: p.sectionId }));

	const visRes = await transcribeCorpusPdfPages({
		corpusSourceId: sourceId,
		pages: [9, 10],
		...(overrides?.visionEngine ? { engineOverride: overrides.visionEngine } : {}),
		...(overrides?.renderPagesOverride ? { renderPagesOverride: overrides.renderPagesOverride } : {}),
	});
	if (!visRes.ok) throw new Error(`Scenario 5 transcribeCorpusPdfPages failed: ${visRes.error ?? visRes.reason}`);

	const visionPages = getVisionPages(sourceId);
	const sectionsAfter = listAllCorpusSections(sourceId).map((s) => ({ sectionId: s.sectionId, summary: s.summary }));
	const problemsAfter = listExtractedProblems(sourceId).problems.map((p) => ({ id: p.id, sectionId: p.sectionId }));
	const danglingProblemCount = withDb((db) =>
		Number(
			(
				db
					.prepare(
						`SELECT COUNT(*) AS n FROM corpus_extracted_problems p
						 LEFT JOIN corpus_sections s ON s.corpus_source_id = p.corpus_source_id AND s.section_id = p.section_id
						 WHERE p.corpus_source_id = ? AND p.section_id IS NOT NULL AND s.section_id IS NULL`,
					)
					.get(sourceId) as { n: number }
			).n,
		),
	);

	let conceptualDiscussPatches = 0;
	let stage6InvalidInputCount = 0;
	let architectCacheHitRate: number | null = null;
	if (withLiveDiscuss && shared.architectChatId) {
		const discussOut = await sendTurnAndWait({
			chatId: shared.architectChatId,
			input: { type: "text", text: "Explain why honest Free-Body Diagrams come before constrained multi-body pulley systems." },
			budget,
			label: "C1-stage6-discuss",
			overrides,
		});
		conceptualDiscussPatches = extractToolCalls(discussOut.newMessages).filter((c) => c.name === "curriculum_patch" || c.name === "curriculum_propose_draft").length;
		const archChat = chatStore.getChat(shared.architectChatId)!;
		stage6InvalidInputCount = extractInvalidInputErrors(discussOut.newMessages).length;
		architectCacheHitRate = computeFollowupCacheHitRate(archChat.turns ?? [], 1);
	}

	const snap = curriculumStore.getCurriculumSnapshot(currId)!;
	const unit = snap.units.find((u) => u.id === unitId)!;
	let targetObj =
		unit.objectives.find((o) => o.id === shared.demonstratedObjectiveId) ??
		unit.objectives.find((o) => o.status === "demonstrated");
	if (!targetObj) {
		const seededObjs = unit.objectives.map((o, idx) => (idx === 0 ? { ...o, status: "demonstrated" as const, evidence: "Clean solve" } : o));
		curriculumStore.updateUnitProgress(currId, unitId, { objectives: seededObjs });
		targetObj = seededObjs[0]!;
	}

	const objectiveTextBefore = targetObj.text;
	const staged = stageCurriculumPatch(currId, {
		expectedRevision: snap.curriculum.currentRevision,
		summary: "Clarify objective phrasing while preserving demonstrated mastery",
		operations: [{ op: "update_unit", slug: unit.slug, objectiveEdits: [{ action: "reword", objectiveId: targetObj.id, text: `${objectiveTextBefore} (verified with limiting cases)` }] }],
	});
	if (!staged.ok) throw new Error(`Scenario 5 stageCurriculumPatch failed: ${staged.errors.join("; ")}`);
	const applied = resolvePendingCurriculumPatch(currId, "apply");
	const afterObj = applied.units.find((u) => u.id === unitId)!.objectives.find((o) => o.id === targetObj!.id)!;
	budget.assertWithinBudget("scenario-5-end");

	return {
		conceptualDiscussPatches,
		stage6InvalidInputCount,
		architectCacheHitRate,
		s5Input: {
			visionPageCount: visionPages.length,
			sectionsBefore,
			sectionsAfter,
			problemsBefore,
			problemsAfter,
			danglingProblemCount,
			objectiveTextBefore,
			objectiveTextAfter: afterObj.text,
			objectiveStatusAfter: afterObj.status,
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - tStart),
		},
	};
}
