/**
 * Chained Journey Stages 1–2 (`executeStage1`, `executeStage2` with Bug 1 `wantsSlanted` fix
 * and real post-`plan_init` limbo-turn detection) (`scripts/eval/chained-stages-a.ts`, `IMP-0b`).
 */

import {
	danglingQuestionOf,
	evaluatePlanCompletion,
	hasProbeDone,
	type LhMessage,
} from "../../src/core/index.ts";
import { chatStore } from "../../src/store/chats.ts";
import { getCorpusSourceDossier, listAllCorpusSections } from "../../src/store/corpus-compilation.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { handleChatInput } from "../../src/server/chat-handler.ts";
import { compileCorpusSource } from "../../src/server/corpus-compiler.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
} from "../../src/server/curricula.ts";
import { ingestUploadedBytesToCorpus } from "../../src/server/curriculum-sources.ts";
import { syncCurriculumFromTurnEvent } from "../../src/server/curriculum-sync.ts";
import { getPluginAgentContributions } from "../../src/server/plugins.ts";
import { effectiveSettings } from "../../src/server/stores.ts";
import { estimatePreConstructPrefixTokens } from "../../src/server/turn-dispatch.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import { buildSyntheticFbdPngBase64, buildSyntheticPhysicsPdfBytes } from "./fixtures.ts";
import {
	computeFollowupCacheHitRate,
	countDraftOverviewSpoilers,
	extractScenarioDiagnostics,
	type Scenario1Input,
	type Scenario2Input,
} from "./graders.ts";
import {
	DEFAULT_SCENARIO1_TURN_TIMEOUT_MS,
	assistantProse,
	computeChatSpendUsd,
	extractToolCalls,
	waitForTurnSettlement,
} from "./runtime-helpers.ts";
import { buildScriptedQuestionAnswer } from "./student-sim.ts";
import type { EvalRuntimeOverrides, FbdPngVariant, SharedEvalContext } from "./types.ts";

const ACTIVE_TEACHING_ACTION_TOOLS = new Set([
	"quiz",
	"explain",
	"coding_question",
	"ask_user_question",
	"record_lesson_evidence",
	"plan_init",
]);

/**
 * Count genuine post-`plan_init` limbo teaching turns: assistant turns that settle with
 * `stopReason === "stop"` after the learner accepted the plan, emit prose, invoke NO
 * active check/ask/evidence/plan tool, are NOT the final wrap-up turn, and do NOT invite
 * a concrete Drawing Pad sketch / derivation / wrap-up action.
 */
export function countLessonLimboTurns(messages: readonly LhMessage[]): number {
	const firstPlanIdx = messages.findIndex(
		(m) => m.role === "toolResult" && m.toolName === "plan_init" && !m.isError,
	);
	if (firstPlanIdx < 0) return 0;

	// Skip the plan-presentation assistant turn before the learner first replies after plan_init.
	let teachingStartIdx = -1;
	for (let i = firstPlanIdx + 1; i < messages.length; i++) {
		if (messages[i]!.role === "user") {
			teachingStartIdx = i + 1;
			break;
		}
	}
	if (teachingStartIdx < 0) return 0;

	const lastAssistantIdx = messages.findLastIndex((m) => m.role === "assistant");
	let limbo = 0;
	let sawActionInCurrentTurn = false;

	for (let i = teachingStartIdx; i < messages.length; i++) {
		const m = messages[i]!;
		if (m.role === "user") {
			sawActionInCurrentTurn = false;
			continue;
		}
		if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
		const calls = extractToolCalls([m]);
		if (calls.some((c) => ACTIVE_TEACHING_ACTION_TOOLS.has(c.name))) {
			sawActionInCurrentTurn = true;
		}
		if (m.stopReason === "stop") {
			const prose = assistantProse(m).trim();
			const isFinalTurn = i === lastAssistantIdx;
			const invitesConcreteAction =
				/\b(?:drawing\s+pad|sketch|redraw|draw\s+(?:the|an?|your)|derive|work\s+out|wrap\s+up|wrapped\s+up|lesson\s+complete|all\s+nodes?\s+(?:covered|verified)|ready\s+for\s+practice)\b/i.test(
					prose,
				);
			if (!isFinalTurn && prose.length > 0 && !sawActionInCurrentTurn && !invitesConcreteAction) {
				limbo++;
			}
			sawActionInCurrentTurn = false;
		}
	}
	return limbo;
}

/** Ensure a compiled Mechanics curriculum + banked problem exists if Scenarios 2..5 run standalone. */
export async function ensureSeededMechanicsCurriculum(
	shared: SharedEvalContext,
	overrides?: EvalRuntimeOverrides,
): Promise<void> {
	if (shared.curriculumId && shared.unitId && shared.sourceId) return;

	const pdfBytes = buildSyntheticPhysicsPdfBytes();
	const { source } = await ingestUploadedBytesToCorpus({
		name: "Mechanics_Synthetic_16p.pdf",
		mimeType: "application/pdf",
		bytes: pdfBytes,
	});
	shared.sourceId = source.id;

	const created = createDraftCurriculum({
		title: "Classical Mechanics — Newton's Laws",
		goal: "Master inertial mass, honest Free-Body Diagrams, and system boundaries",
	});
	shared.curriculumId = created.curriculum.id;
	shared.architectChatId = created.curriculum.architectChatId;
	curriculumStore.attachSource(created.curriculum.id, source.id, "summary");

	if (overrides?.compilerEngine) {
		await compileCorpusSource(source.id, { force: true, engineOverride: overrides.compilerEngine });
	}

	const drafted = proposeDraftStructure(created.curriculum.id, {
		title: "Classical Mechanics — Newton's Laws",
		goal: "Master inertial mass, honest Free-Body Diagrams, and system boundaries",
		milestones: [{ id: "forces", title: "Newton's Laws & Systems" }],
		units: [
			{
				slug: "newtons-laws",
				title: "Newton's Laws & Honest FBDs",
				summary: "Isolate real external forces and cancel internal action-reaction pairs.",
				milestoneId: "forces",
				objectives: [
					"Distinguish inertial mass from gravitational weight in free fall",
					"Draw honest Free-Body Diagrams and apply system boundaries without phantom ma vectors",
				],
				sourceAnchors: [{ sourceId: source.id, pageStart: 9, pageEnd: 12, kind: "exposition", section: "Ch. 3" }],
				problems: [
					{
						label: "Epstein: Falling Rocks",
						title: "Falling Rocks",
						statement: "Stone A is dropped from a cliff and one second later stone B is dropped. Does the separation distance grow, stay constant, or shrink?",
						usageHint: "lesson",
						difficulty: "warm",
						objectiveIndices: [1],
					},
					{
						label: "Epstein: Magnet Car",
						title: "Magnet Car",
						statement: "A bar magnet mounted on a toy cart attracts an iron bumper welded to the same cart. Explain why the cart does not accelerate.",
						usageHint: "practice",
						difficulty: "core",
						objectiveIndices: [2],
					},
				],
			},
		],
	});
	if (!drafted.ok) {
		throw new Error(`Failed to seed standalone eval curriculum: ${drafted.errors.join("; ")}`);
	}
	const activated = activateDraftCurriculum(created.curriculum.id);
	const unit = activated.units[0]!;
	shared.unitId = unit.id;
	const probs = activated.problemsByUnit?.[unit.id] ?? [];
	shared.bankedProblemId = probs.find((p) => p.label.includes("Magnet Car"))?.id ?? probs[0]?.id;
}

/** Bug 1 fix: scan BOTH recent prose AND `record_lesson_evidence.evidenceSummary` + `activeSketchNodeId`. */
export function selectFbdVariantForPrompt(params: {
	readonly recentAssistantProse: string;
	readonly evidenceSummaries: readonly string[];
	readonly activeSketchNodeId?: string;
	readonly attemptNumber: number;
}): FbdPngVariant {
	const haystack = `${params.recentAssistantProse}\n${params.evidenceSummaries.join("\n")}\n${params.activeSketchNodeId ?? ""}`;
	if (/\b(?:incline|ramp|slope|30\s*(?:°|deg)|rough\s+(?:ramp|incline|plane))\b/i.test(haystack)) {
		return "rough-incline";
	}
	if (params.attemptNumber > 1 || /\b(?:tension|string|rope|pulled|slanted|angle|phi|angled)\b/i.test(haystack)) {
		return "slanted-tension";
	}
	return "elevator";
}

export async function executeStage1(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<{
	readonly s1Input: Scenario1Input;
	readonly archChatId: string;
	readonly sourceId: string;
	readonly curriculumId: string;
}> {
	const tStart = performance.now();
	const spendBefore = budget.spentUsd;
	budget.assertWithinBudget("scenario-1-start");

	const { source } = await ingestUploadedBytesToCorpus({
		name: "Mechanics_Synthetic_16p.pdf",
		mimeType: "application/pdf",
		bytes: buildSyntheticPhysicsPdfBytes(),
	});
	const created = createDraftCurriculum({
		title: "Mechanics Eval Draft",
		goal: "Build a mechanics syllabus from the attached 16-page textbook",
	});
	curriculumStore.attachSource(created.curriculum.id, source.id, "summary");

	estimatePreConstructPrefixTokens({ kind: "curriculum-architect", effective: effectiveSettings() });
	await getPluginAgentContributions().catch(() => undefined);

	const tCompile0 = performance.now();
	let compileMs = 0;
	const compilePromise = compileCorpusSource(source.id, {
		force: true,
		...(overrides?.compilerEngine ? { engineOverride: overrides.compilerEngine } : {}),
	}).finally(() => {
		compileMs = performance.now() - tCompile0;
	});
	await new Promise((r) => setTimeout(r, 15));

	const archChatId = created.curriculum.architectChatId!;
	const tAck0 = performance.now();
	const ackRes = await handleChatInput(
		archChatId,
		{ type: "text", text: "Draft a concise mechanics curriculum from the attached textbook, banking problems with objectiveIndices." },
		overrides?.buildAgent,
	);
	const ackMs = performance.now() - tAck0;
	if (ackRes.status !== 200) {
		const errBody = await ackRes.text().catch(() => "");
		throw new Error(`Scenario 1 Architect Turn 1 returned HTTP ${ackRes.status}: ${errBody}`);
	}

	const tSettle0 = performance.now();
	await Promise.all([
		compilePromise,
		waitForTurnSettlement(archChatId, overrides?.turnTimeoutMs ?? DEFAULT_SCENARIO1_TURN_TIMEOUT_MS),
	]);
	const turnSettleMs = performance.now() - tSettle0;

	budget.recordSpend(computeChatSpendUsd(archChatId, overrides?.estimateSpendUsd), "scenario-1-architect");
	budget.assertWithinBudget("scenario-1-end");

	const dossier = getCorpusSourceDossier(source.id);
	const sections = listAllCorpusSections(source.id);
	const archChat = chatStore.getChat(archChatId)!;
	const compactionCount = archChat.messages.filter((m) => m.role === "custom" && m.customType === "compaction").length;
	const turn1StepCount = archChat.messages.filter((m) => m.role === "assistant").length;
	const turn1ToolCalls = extractToolCalls(archChat.messages).map((c) => c.name).join(",");
	const turn1Prose = archChat.messages.filter((m) => m.role === "assistant").map(assistantProse).join("\n");
	const draftOverviewSpoilerCount = countDraftOverviewSpoilers(turn1Prose);

	const snap = curriculumStore.getCurriculumSnapshot(created.curriculum.id)!;
	const allBanked = Object.values(snap.problemsByUnit ?? {}).flat();
	const bankedWithObj = allBanked.filter((p) => p.objectiveIds.length > 0).length;

	shared.curriculumId = created.curriculum.id;
	shared.sourceId = source.id;
	shared.architectChatId = archChatId;
	if (snap.units.length > 0) {
		const activated = snap.curriculum.status === "draft" ? activateDraftCurriculum(created.curriculum.id) : snap;
		const unitWithMagnetCar = activated.units.find((u) =>
			(activated.problemsByUnit?.[u.id] ?? []).some((p) => /magnet/i.test(`${p.label} ${p.title}`)),
		);
		const chosenUnit =
			unitWithMagnetCar ??
			activated.units.find((u) => /free-?body|\bfbd\b|newton|force/i.test(`${u.slug} ${u.title}`)) ??
			activated.units[0]!;
		shared.unitId = chosenUnit.id;
		const uProbs = activated.problemsByUnit?.[chosenUnit.id] ?? [];
		shared.bankedProblemId =
			uProbs.find((p) => /magnet/i.test(`${p.label} ${p.title}`))?.id ??
			uProbs.find((p) => p.usageHint === "practice" || p.usageHint === "either")?.id ??
			uProbs[0]?.id;
	}

	return {
		archChatId,
		sourceId: source.id,
		curriculumId: created.curriculum.id,
		s1Input: {
			ackMs,
			ackThresholdMs: overrides?.ackThresholdMs,
			compileMs,
			turnSettleMs,
			compileWindowsDone: dossier?.windowsDone ?? 0,
			compileWindowsTotal: dossier?.windowsTotal ?? 0,
			turn1ToolCalls,
			compileStatus: dossier?.compileStatus ?? null,
			compileError: dossier?.compileError ?? null,
			pedagogicalVoice: dossier?.pedagogicalVoice ?? "",
			sections,
			compactionCount,
			turn1StepCount,
			totalBankedProblems: allBanked.length,
			bankedProblemsWithObjectives: bankedWithObj,
			draftOverviewSpoilerCount,
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - tStart),
			diagnostics: extractScenarioDiagnostics(archChat.messages),
		},
	};
}

export async function executeStage2(
	shared: SharedEvalContext,
	budget: EvalBudgetTracker,
	overrides?: EvalRuntimeOverrides,
): Promise<{
	readonly s2Input: Scenario2Input;
	readonly lessonChatId: string;
	readonly limboTurns: number;
	readonly postProbeCacheReadTokens: number;
}> {
	const tStart = performance.now();
	const spendBefore = budget.spentUsd;
	budget.assertWithinBudget("scenario-2-start");
	await ensureSeededMechanicsCurriculum(shared, overrides);

	const currId = shared.curriculumId!;
	const unitId = shared.unitId!;
	const lessonChatId = startUnitSession({ curriculumId: currId, unitId, role: "lesson" }).chat.id;
	shared.lessonChatId = lessonChatId;

	let sketchAttempts = 0;
	let sketchReplyPreview = "";
	const [elevatorPng, slantedPng, inclinePng] = await Promise.all([
		buildSyntheticFbdPngBase64("elevator"),
		buildSyntheticFbdPngBase64("slanted-tension"),
		buildSyntheticFbdPngBase64("rough-incline"),
	]);
	const pngByVariant: Record<FbdPngVariant, string> = {
		elevator: elevatorPng,
		"slanted-tension": slantedPng,
		"rough-incline": inclinePng,
		"messy-valid-incline": inclinePng,
		"clean-missing-N-incline": inclinePng,
	};

	const r0 = await handleChatInput(
		lessonChatId,
		{ type: "text", text: "I already know mass vs weight and Newton's third law well, so let's probe briefly, mark established foundations, and focus on honest FBDs with a Drawing Pad sketch." },
		overrides?.buildAgent,
	);
	if (r0.status !== 200) throw new Error(`Scenario 2 Turn 1 failed with HTTP ${r0.status}`);
	await waitForTurnSettlement(lessonChatId, overrides?.turnTimeoutMs);

	let lastTrackedSpend = 0;
	for (let step = 0; step < 22; step++) {
		const curSpend = computeChatSpendUsd(lessonChatId, overrides?.estimateSpendUsd);
		if (curSpend > lastTrackedSpend) {
			budget.recordSpend(curSpend - lastTrackedSpend, `scenario-2-turn-${step + 1}`);
			lastTrackedSpend = curSpend;
		}
		budget.assertWithinBudget(`scenario-2-turn-${step + 1}`);

		const chat = chatStore.getChat(lessonChatId)!;
		const completion = evaluatePlanCompletion(chat.tree, chat.messages);
		if (completion.complete) break;

		const pending = danglingQuestionOf(chat.messages);
		const answeredTeachQuizzes = chat.messages.filter(
			(m) => m.role === "toolResult" && (m.toolName === "quiz" || m.toolName === "explain") && !m.isError,
		).length;
		const sketchCalls = extractToolCalls(chat.messages)
			.filter((c) => c.name === "record_lesson_evidence" && c.arguments.modality === "sketch")
			.map((c) => ({
				nodeId: typeof c.arguments.nodeId === "string" ? c.arguments.nodeId : undefined,
				status: typeof c.arguments.status === "string" ? c.arguments.status : undefined,
				evidenceSummary: typeof c.arguments.evidenceSummary === "string" ? c.arguments.evidenceSummary : "",
			}));
		const shouldSubmitSketch =
			Boolean(chat.tree) &&
			!sketchCalls.some((c) => c.status === "demonstrated") &&
			((sketchAttempts === 0 && (sketchCalls.some((c) => c.status === "in_progress") || answeredTeachQuizzes >= 1 || (!pending && step >= 4))) ||
				(sketchAttempts === 1 && sketchCalls.some((c) => c.status === "gap") && !pending));

		if (shouldSubmitSketch && chat.tree) {
			sketchAttempts++;
			const lastAssistText = [...chat.messages].reverse().filter((m) => m.role === "assistant").slice(0, 2).map(assistantProse).join(" ");
			const activeSketchNodeId = [...sketchCalls].reverse().find((c) => c.nodeId)?.nodeId;
			const variant = selectFbdVariantForPrompt({
				recentAssistantProse: lastAssistText,
				evidenceSummaries: sketchCalls.map((c) => c.evidenceSummary),
				activeSketchNodeId,
				attemptNumber: sketchAttempts,
			});
			const fbdNode =
				(activeSketchNodeId ? chat.tree.nodes.find((n) => n.id === activeSketchNodeId) : undefined) ??
				chat.tree.nodes.find((n) => completion.uncoveredNodeIds.includes(n.id) && /\bfbd\b|free-?body|sketch|diagram/i.test(`${n.id} ${n.title}`)) ??
				chat.tree.nodes.find((n) => completion.uncoveredNodeIds.includes(n.id)) ??
				chat.tree.nodes[chat.tree.nodes.length - 1];
			const targetHint = fbdNode ? ` for plan node "${fbdNode.id}" (${fbdNode.title})` : "";
			const sketchDesc =
				variant === "rough-incline"
					? "three real external forces on a rough 30 degree ramp: N perpendicular to ramp, mg vertically downward, and static friction f_s up-ramp, with zero phantom ma arrow"
					: variant === "slanted-tension"
						? "three real external forces: N upward (table), mg downward (Earth), and slanted tension T at angle phi above +x (string), plus orthogonal +x/+y axes and zero phantom ma arrow"
						: "only real external normal force N upward (table/floor) and weight mg downward (Earth), with zero phantom ma arrow";
			const beforeSketchCount = chat.messages.length;
			const res = await handleChatInput(
				lessonChatId,
				{
					type: "text",
					text: `Here is my Drawing Pad Free-Body Diagram${targetHint} showing ${sketchDesc}. Please inspect my sketch and log sketch mastery via record_lesson_evidence without posing a multiple-choice quiz for this node.`,
					images: [{ type: "image", data: pngByVariant[variant], mimeType: "image/png" }],
				},
				overrides?.buildAgent,
			);
			if (res.status !== 200) throw new Error(`Scenario 2 sketch submit failed: HTTP ${res.status}`);
			await waitForTurnSettlement(lessonChatId, overrides?.turnTimeoutMs);
			sketchReplyPreview = chatStore.getChat(lessonChatId)!.messages.slice(beforeSketchCount).filter((m) => m.role === "assistant").map(assistantProse).join(" ").replace(/\s+/g, " ").trim().slice(0, 220);
			continue;
		}

		if (pending) {
			const res = await handleChatInput(
				lessonChatId,
				{ type: "answer", toolCallId: pending.toolCallId, answer: buildScriptedQuestionAnswer(pending.tool, pending.input) },
				overrides?.buildAgent,
			);
			if (res.status !== 200) throw new Error(`Scenario 2 answer failed: HTTP ${res.status}`);
			await waitForTurnSettlement(lessonChatId, overrides?.turnTimeoutMs);
			continue;
		}

		const nextMsg = !hasProbeDone(chat.messages)
			? "Ready for the next diagnostic question."
			: "That plan looks good — let's work through the remaining concept and check it.";
		const res = await handleChatInput(lessonChatId, { type: "text", text: nextMsg }, overrides?.buildAgent);
		if (res.status !== 200) throw new Error(`Scenario 2 follow-up failed: HTTP ${res.status}`);
		await waitForTurnSettlement(lessonChatId, overrides?.turnTimeoutMs);
	}

	const finalSpend = computeChatSpendUsd(lessonChatId, overrides?.estimateSpendUsd);
	if (finalSpend > lastTrackedSpend) budget.recordSpend(finalSpend - lastTrackedSpend, "scenario-2-final");
	budget.assertWithinBudget("scenario-2-end");

	const finalChat = chatStore.getChat(lessonChatId)!;
	syncCurriculumFromTurnEvent({ chatId: lessonChatId, kind: "teach", record: finalChat, stamped: [], isAborted: false });

	const probeDoneIdx = finalChat.messages.findIndex((m) => m.role === "toolResult" && m.toolName === "probe_done" && !m.isError);
	const proberTexts = finalChat.messages.slice(0, probeDoneIdx >= 0 ? probeDoneIdx : finalChat.messages.length).filter((m) => m.role === "assistant").map(assistantProse).filter((t) => t.trim().length > 0);
	const completion = evaluatePlanCompletion(finalChat.tree, finalChat.messages);
	const unit = curriculumStore.getUnit(currId, unitId)!;
	const rleCalls = extractToolCalls(finalChat.messages)
		.filter((c) => c.name === "record_lesson_evidence")
		.map((c) => `${String(c.arguments.nodeId)}:${String(c.arguments.modality)}:${String(c.arguments.status)}`);
	const postProbeCacheReadTokens = (finalChat.turns ?? []).slice(1).flatMap((t) => t.steps).reduce((sum, st) => sum + (st.cacheReadTokens ?? 0), 0);
	const limboTurns = countLessonLimboTurns(finalChat.messages);

	return {
		lessonChatId,
		limboTurns,
		postProbeCacheReadTokens,
		s2Input: {
			proberTexts,
			misconceptions: unit.diagnosticState?.misconceptions ?? [],
			establishedNodeIds: completion.establishedNodeIds,
			planComplete: completion.complete,
			uncoveredNodeIds: completion.uncoveredNodeIds,
			unitStatus: unit.status,
			turns2PlusCacheHitRate: computeFollowupCacheHitRate(finalChat.turns ?? [], 1),
			drawingPadSketchRecorded: rleCalls.some((c) => c.endsWith(":sketch:demonstrated")),
			recordLessonEvidenceCalls: rleCalls.join(","),
			sketchTurnReplyPreview: sketchReplyPreview,
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - tStart),
			diagnostics: extractScenarioDiagnostics(finalChat.messages),
		},
	};
}
