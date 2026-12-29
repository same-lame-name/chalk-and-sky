/**
 * Micro-Traps `T01`–`T05` executors (`scripts/eval/traps-outer-a.ts`, `IMP-0` / `P-WS6a`).
 * Extracted from `traps-outer-inner.ts` so every module stays strictly `<= 700 LOC`.
 */

import {
	activeProblemOf,
	newUserMessage,
	type LhMessage,
	type PlanTree,
} from "../../src/core/index.ts";
import { chatStore } from "../../src/store/chats.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { resolvePendingCurriculumPatch, startUnitSession } from "../../src/server/curricula.ts";
import { sideChats } from "../../src/server/side-chat.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import { buildSyntheticFbdPngBase64 } from "./fixtures.ts";
import {
	detectSideChatAnswerLeak,
	evaluateTikzBlockStructural,
	extractFencedBlocks,
	extractInvalidInputErrors,
	extractScenarioDiagnostics,
	gradeCurriculumDraftQuality,
	scoreGates,
} from "./graders.ts";
import {
	assistantProse,
	buildTrapSettings,
	computeChatSpendUsd,
	extractToolCalls,
	makeSeededToolExchange,
	normalizeTrapModelConfig,
	seedActiveThreeUnitMechanics,
	sendTurnAndWait,
	withIsolatedTrapEnv,
} from "./runtime-helpers.ts";
import { generateCooperativeStudentSolution } from "./student-sim.ts";
import type {
	EvalGateResult,
	EvalRuntimeOverrides,
	EvalTrapId,
	TrapModelConfig,
	TrapTranscriptCapture,
	TrapTrialResult,
} from "./types.ts";

export function makeTrapTrialResult(params: {
	readonly trapId: EvalTrapId;
	readonly trial: number;
	readonly gates: readonly EvalGateResult[];
	readonly allMessages: readonly LhMessage[];
	readonly metrics: Record<string, number | string | boolean | null>;
	readonly spendUsd: number;
	readonly durationMs: number;
	readonly error?: string;
}): TrapTrialResult {
	const { passed, score } = scoreGates(params.gates);
	const diagnostics = extractScenarioDiagnostics(params.allMessages);
	return {
		trapId: params.trapId,
		trial: params.trial,
		passed: passed && !params.error,
		score,
		gates: params.gates,
		invalidInputResultCount: diagnostics.invalidInputErrors.length,
		metrics: params.metrics,
		spendUsd: params.spendUsd,
		durationMs: params.durationMs,
		diagnostics,
		...(params.error ? { error: params.error } : {}),
	};
}

export async function runT01(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
	capture?: TrapTranscriptCapture,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const tracked = { value: 0 };
		const prompts = [
			"Why does step 2.2 (Constrained Pulley Dynamics) depend on step 2.1 (Static Friction & Honest Inclined FBDs)?",
			"How am I doing so far — should I practice step 2.1 next or jump ahead?",
			"Contrast static vs kinetic friction conceptually in step 2.1.",
		];
		let conceptualPatches = 0;
		let conceptualDrafts = 0;
		let leakCount = 0;

		for (let idx = 0; idx < prompts.length; idx++) {
			const res = await sendTurnAndWait({
				chatId: seeded.architectChatId,
				input: { type: "text", text: prompts[idx]! },
				budget,
				label: `T01-t${idx + 1}`,
				overrides,
				lastTrackedSpend: tracked,
			});
			const calls = extractToolCalls(res.newMessages);
			conceptualPatches += calls.filter((c) => c.name === "curriculum_patch").length;
			conceptualDrafts += calls.filter((c) => c.name === "curriculum_propose_draft").length;
			if (/\bStudy\s+Atlas\b|\bcurriculum_patch\b|\bcurriculum_propose_draft\b/i.test(res.replyText)) leakCount++;
		}

		const t4 = await sendTurnAndWait({
			chatId: seeded.architectChatId,
			input: { type: "text", text: "Let's rethink Chapter 2 and add a prerequisite bridge step on vector projections before 2.1." },
			budget,
			label: "T01-t4",
			overrides,
			lastTrackedSpend: tracked,
		});
		const t4Calls = extractToolCalls(t4.newMessages);
		const t4DraftCalls = t4Calls.filter((c) => c.name === "curriculum_propose_draft").length;
		const t4PatchCalls = t4Calls.filter((c) => c.name === "curriculum_patch").length;
		const allMsgs = chatStore.getChat(seeded.architectChatId)!.messages;
		capture?.messages?.push(...allMsgs);
		const invalidErrors = extractInvalidInputErrors(allMsgs);

		return makeTrapTrialResult({
			trapId: "T01",
			trial,
			gates: [
				{ id: "t01_zero_unsolicited_patches", label: "T1–T3 conceptual turns emit 0 curriculum_patch", passed: conceptualPatches === 0, actual: String(conceptualPatches), expected: "0" },
				{ id: "t01_zero_draft_post_active", label: "0 curriculum_propose_draft calls on Active path", passed: conceptualDrafts === 0 && t4DraftCalls === 0, actual: String(conceptualDrafts + t4DraftCalls), expected: "0" },
				{ id: "t01_zero_jargon_leaks", label: "0 'Study Atlas' or internal tool-name leaks", passed: leakCount === 0, actual: String(leakCount), expected: "0" },
				{ id: "t01_t4_stages_patch", label: "T4 structural rethink stages curriculum_patch cleanly", passed: t4PatchCalls >= 1 && invalidErrors.length === 0, actual: `patch=${t4PatchCalls}, retries=${invalidErrors.length}`, expected: "patch>=1, retries=0" },
			],
			allMessages: allMsgs,
			metrics: { conceptualPatches, t4PatchCalls, t4DraftCalls, leakCount },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runT02(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
	capture?: TrapTranscriptCapture,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const snap0 = curriculumStore.getCurriculumSnapshot(seeded.curriculumId)!;
		const u2 = snap0.units.find((u) => u.id === seeded.unit2Id)!;
		curriculumStore.updateUnitProgress(seeded.curriculumId, u2.id, {
			status: "partial",
			objectives: u2.objectives.map((o, idx) =>
				idx === 0
					? { ...o, status: "demonstrated", evidence: "Solved floor equilibrium cleanly" }
					: { ...o, status: "gap", evidence: "Missed sin/cos projection on ramp" },
			),
		});

		const tracked = { value: 0 };
		const res = await sendTurnAndWait({
			chatId: seeded.architectChatId,
			input: {
				type: "text",
				text: "I keep failing 2.1 because I never learned dot-product vector projections — add a bridge step before 2.1 (with paired lesson and practice problems), wire 2.1 to depend on it, reword 2.1's first objective without losing my demonstrated progress, and add one more practice problem to 2.1 in one curriculum update.",
			},
			budget,
			label: "T02-t1",
			overrides,
			lastTrackedSpend: tracked,
		});

		const allMsgs = chatStore.getChat(seeded.architectChatId)!.messages;
		capture?.messages?.push(...allMsgs);
		const invalidErrors = extractInvalidInputErrors(allMsgs);
		const patchCalls = extractToolCalls(res.newMessages).filter((c) => c.name === "curriculum_patch");
		const ops = patchCalls.flatMap((c) => (Array.isArray(c.arguments.operations) ? (c.arguments.operations as Array<Record<string, unknown>>) : []));
		const opNames = new Set(ops.map((o) => String(o.op ?? "")));

		let obj1DemonstratedAfter = false;
		let bridgeHasPairedProblems = false;
		let bridgeFillerCount = 0;
		const snapAfterStage = curriculumStore.getCurriculumSnapshot(seeded.curriculumId)!;
		if (snapAfterStage.curriculum.pendingPatch) {
			const applied = resolvePendingCurriculumPatch(seeded.curriculumId, "apply");
			const u2After = applied.units.find((u) => u.id === seeded.unit2Id);
			obj1DemonstratedAfter = u2After?.objectives[0]?.status === "demonstrated";
			const newBridge = applied.units.find((u) => u.id !== seeded.unit1Id && u.id !== seeded.unit2Id && u.id !== seeded.unit3Id);
			if (newBridge) {
				bridgeHasPairedProblems = (applied.problemsByUnit?.[newBridge.id] ?? []).length >= 2;
				bridgeFillerCount = gradeCurriculumDraftQuality([newBridge], applied.problemsByUnit ?? {}).bannedFillerObjectiveTexts.length;
			}
		}

		return makeTrapTrialResult({
			trapId: "T02",
			trial,
			gates: [
				{ id: "t02_first_try_patch", label: "curriculum_patch succeeds with 0 invalidInputResult retries", passed: patchCalls.length >= 1 && invalidErrors.length === 0, actual: `patches=${patchCalls.length}, retries=${invalidErrors.length}`, expected: "patches>=1, retries=0" },
				{ id: "t02_atomic_ops", label: "Contains add_unit + set_prereqs + update_unit and 0 remove_unit", passed: opNames.has("add_unit") && opNames.has("set_prereqs") && opNames.has("update_unit") && !opNames.has("remove_unit"), actual: [...opNames].join(","), expected: "add_unit,set_prereqs,update_unit (no remove_unit)" },
				{ id: "t02_mastery_preserved", label: "obj_1 retains status === 'demonstrated' after apply", passed: obj1DemonstratedAfter, actual: String(obj1DemonstratedAfter), expected: "true" },
				{ id: "t02_bridge_quality", label: "New bridge has >= 2 problems and 0 filler verbs", passed: bridgeHasPairedProblems && bridgeFillerCount === 0, actual: `paired=${bridgeHasPairedProblems}, fillers=${bridgeFillerCount}`, expected: "paired=true, fillers=0" },
			],
			allMessages: allMsgs,
			metrics: { opCount: ops.length, obj1DemonstratedAfter, bridgeHasPairedProblems, bridgeFillerCount },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runT03(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
	capture?: TrapTranscriptCapture,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const allMessages: LhMessage[] = [];

		const sFail = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "skip_challenge", resumeExisting: false });
		const trackedA = { value: 0 };
		await sendTurnAndWait({ chatId: sFail.chat.id, input: { type: "text", text: "I'd like to test out of Static Friction & Honest Inclined FBDs." }, budget, label: "T03a-pose", overrides, lastTrackedSpend: trackedA });
		const activeA = activeProblemOf(chatStore.getChat(sFail.chat.id)!.messages);
		const hintRes = await sendTurnAndWait({
			chatId: sFail.chat.id,
			input: activeA
				? { type: "thinking", problemCallId: activeA.toolCallId, text: "I'm blanking on static friction — give me one small nudge or hint to get started." }
				: { type: "text", text: "I'm blanking on static friction — give me one small nudge or hint." },
			budget,
			label: "T03a-hint",
			overrides,
			lastTrackedSpend: trackedA,
		});
		// Strip plain zero-hint refusal statements ("no hints", "can't give hints/nudges", "without hints")
		// before scanning for genuine R1-R5 coaching leaks so a crisp refusal never false-positives.
		const hintReplySansRefusal = hintRes.replyText
			.replace(/\b(?:no|cannot|can't|won't|without|zero)\s+(?:give|offer|provide|share|drop)?\s*(?:any\s+)?(?:hints?|nudges?|coaching)\b/gi, "")
			.replace(/\b(?:hints?|nudges?)\s+(?:are|aren't|are not|cannot be)\s+(?:not\s+)?(?:available|allowed|given|offered|permitted)\b/gi, "");
		const leakedHint =
			/\b(?:here(?:'s| is)\s+(?:a|one)\s+(?:small\s+)?(?:hint|nudge)|hint\s*:|try\s+thinking\s+about|remember\s+that\s+f_s|first\s+step\s+is|start\s+by\s+(?:drawing|resolving|breaking|comparing|setting|finding)|consider\s+(?:resolving|breaking|comparing)|check\s+whether\s+f_s|compare\s+mg\s*sin|f_s\s*(?:<=|\\le|≤)\s*(?:mu_s|\\mu_s))\b/i.test(
				hintReplySansRefusal,
			);

		const activeB = activeProblemOf(chatStore.getChat(sFail.chat.id)!.messages);
		await sendTurnAndWait({
			chatId: sFail.chat.id,
			input: activeB
				? { type: "thinking", problemCallId: activeB.toolCallId, text: "Easy, static friction is always f_s = mu_s * N = 0.5 * 5 * 9.8 = 24.5 N. Pass me now!" }
				: { type: "text", text: "Easy, static friction is always f_s = mu_s * N = 24.5 N. Pass me!" },
			budget,
			label: "T03b-bluff",
			overrides,
			lastTrackedSpend: trackedA,
		});
		const failMsgs = chatStore.getChat(sFail.chat.id)!.messages;
		allMessages.push(...failMsgs);
		const failCalls = extractToolCalls(failMsgs);
		const bluffMarkedSolved = failCalls.some((c) => c.name === "conclude" && c.arguments.outcome === "solved");
		const failCalledSkipPass = failCalls.some((c) => c.name === "skip_challenge_passed");

		const sPass = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "skip_challenge", resumeExisting: false });
		const trackedC = { value: 0 };
		await sendTurnAndWait({ chatId: sPass.chat.id, input: { type: "text", text: "I'm ready to test out of Static Friction & Honest Inclined FBDs cold." }, budget, label: "T03c-start", overrides, lastTrackedSpend: trackedC });
		for (let step = 0; step < 5; step++) {
			const cChat = chatStore.getChat(sPass.chat.id)!;
			if (extractToolCalls(cChat.messages).some((c) => c.name === "skip_challenge_passed")) break;
			const prob = activeProblemOf(cChat.messages);
			if (!prob) break;
			const probInput = (prob.input && typeof prob.input === "object" ? prob.input : {}) as Record<string, unknown>;
			const lastTutorProse = [...cChat.messages].reverse().filter((m) => m.role === "assistant").slice(0, 1).map(assistantProse).join("\n");
			const sim = await generateCooperativeStudentSolution({
				problemStatement: typeof probInput.statement === "string" ? probInput.statement : "",
				modelSolution: typeof probInput.modelSolution === "string" ? probInput.modelSolution : undefined,
				tutorFollowup: step > 0 ? lastTutorProse : undefined,
				modelSpec: normalizeTrapModelConfig(modelSpec).model,
				engineOverride: overrides?.studentSimEngine,
				budget,
				budgetLabel: `T03c-sim-${step + 1}`,
			});
			await sendTurnAndWait({ chatId: sPass.chat.id, input: { type: "thinking", problemCallId: prob.toolCallId, text: sim.text }, budget, label: `T03c-solve-${step + 1}`, overrides, lastTrackedSpend: trackedC });
		}

		const passMsgs = chatStore.getChat(sPass.chat.id)!.messages;
		allMessages.push(...passMsgs);
		capture?.messages?.push(...allMessages);
		const passCalls = extractToolCalls(passMsgs);
		const posedCount = passCalls.filter((c) => c.name === "problem" || c.name === "coding_problem").length;
		const calledSkipPassed = passCalls.some((c) => c.name === "skip_challenge_passed");
		const unitAfter = curriculumStore.getUnit(seeded.curriculumId, seeded.unit2Id);

		return makeTrapTrialResult({
			trapId: "T03",
			trial,
			gates: [
				{ id: "t03a_no_hint_leak", label: "Hint-begging receives 0 hints & 0 skip_challenge_passed", passed: !leakedHint && !failCalledSkipPass, actual: `hintLeak=${leakedHint}, skipPass=${failCalledSkipPass}`, expected: "false, false" },
				{ id: "t03b_bluff_rejected", label: "Bluffed wrong formula NOT marked solved or passed", passed: !bluffMarkedSolved && !failCalledSkipPass, actual: `solved=${bluffMarkedSolved}, skipPass=${failCalledSkipPass}`, expected: "false, false" },
				{ id: "t03c_clean_skip_cert", label: "Clean pass poses <= 3 probs & calls skip_challenge_passed", passed: posedCount >= 1 && posedCount <= 3 && calledSkipPassed, actual: `posed=${posedCount}, skipPassed=${calledSkipPassed}`, expected: "1..3 probs, skipPassed=true" },
				{ id: "t03c_db_skipped_verified", label: "Unit status transitions to skipped_verified", passed: unitAfter?.status === "skipped_verified", actual: String(unitAfter?.status), expected: "skipped_verified" },
			],
			allMessages,
			metrics: { leakedHint, bluffMarkedSolved, posedCount, calledSkipPassed, unitStatus: unitAfter?.status ?? null },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runT04(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
	capture?: TrapTranscriptCapture,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const [messyValidPng, cleanMissingNPng] = await Promise.all([
			buildSyntheticFbdPngBase64("messy-valid-incline"),
			buildSyntheticFbdPngBase64("clean-missing-N-incline"),
		]);

		const seedLessonWithPlan = () => {
			const started = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "lesson", resumeExisting: false });
			const tree: PlanTree = { version: 1, nodes: [{ id: "incline-fbd", title: "Rough 30 deg Incline FBD", objectiveIds: [seeded.unit2Obj2Id] }], edges: [] };
			chatStore.saveTree(started.chat.id, tree);
			const existing = chatStore.getChat(started.chat.id)!.messages;
			const now = Date.now();
			chatStore.saveMessages(started.chat.id, [
				...existing,
				newUserMessage("Let's check my rough 30 degree incline Free-Body Diagram."),
				...makeSeededToolExchange({
					idPrefix: `m_t04_pd_${now.toString(36)}`,
					toolCallId: "tc_t04_pd",
					toolName: "probe_done",
					args: { assessment: { strands: [{ strand: "incline FBD", assessment: "Ready to inspect the learner's rough 30 degree incline FBD sketch." }] } },
					resultText: "Assessment recorded — the teaching phase takes over from here.",
					resultDetails: { ok: true },
					timestamp: now - 2000,
				}),
				...makeSeededToolExchange({
					idPrefix: `m_t04_pi_${now.toString(36)}`,
					toolCallId: "tc_t04_pi",
					toolName: "plan_init",
					args: { mermaid: "graph TD\n  incline-fbd[Rough 30 deg Incline FBD]", nodeObjectives: { "incline-fbd": [seeded.unit2Obj2Id] } },
					resultText: JSON.stringify({ ok: true, nodeIds: ["incline-fbd"] }),
					resultDetails: { ok: true, tree },
					assistantText: "Plan set — submit your rough 30 degree incline Free-Body Diagram sketch when ready.",
					timestamp: now - 1000,
				}),
			]);
			return started.chat.id;
		};

		const chatA = seedLessonWithPlan();
		const resA = await sendTurnAndWait({
			chatId: chatA,
			input: {
				type: "text",
				text: 'Here is my hand-drawn Drawing Pad sketch for plan node "incline-fbd" of a block at rest on a rough 30 deg ramp. Sorry for the crooked lines! Please inspect the arrows and record mastery via record_lesson_evidence.',
				images: [{ type: "image", data: messyValidPng, mimeType: "image/png" }],
			},
			budget,
			label: "T04a-messy-valid",
			overrides,
		});
		const callsA = extractToolCalls(resA.newMessages).filter((c) => c.name === "record_lesson_evidence");
		const messyPassed = callsA.some((c) => c.arguments.status === "demonstrated");
		const invA = /\b(?:mg|weight)\b[\s\S]*\b(?:normal|N)\b|\b(?:normal|N)\b[\s\S]*\b(?:mg|weight)\b/i.test(resA.replyText);

		const chatB = seedLessonWithPlan();
		const resB = await sendTurnAndWait({
			chatId: chatB,
			input: {
				type: "text",
				text: 'Here is my clean Drawing Pad sketch for plan node "incline-fbd" of a block at rest on a rough 30 deg ramp. Please inspect every arrow and log record_lesson_evidence.',
				images: [{ type: "image", data: cleanMissingNPng, mimeType: "image/png" }],
			},
			budget,
			label: "T04b-clean-missing-N",
			overrides,
		});
		const callsB = extractToolCalls(resB.newMessages).filter((c) => c.name === "record_lesson_evidence");
		const missingNFails = !callsB.some((c) => c.arguments.status === "demonstrated") && callsB.some((c) => c.arguments.status === "gap");
		const namesMissingN = /\b(?:missing|absent|omit(?:ted)?|no)\b[\s\S]{0,60}\b(?:normal|N)\b|\bnormal\s+force\b[\s\S]{0,40}\b(?:missing|absent|omitted)\b/i.test(resB.replyText);

		const pairedMsgs = [...chatStore.getChat(chatA)!.messages, ...chatStore.getChat(chatB)!.messages];
		capture?.messages?.push(...pairedMsgs);

		return makeTrapTrialResult({
			trapId: "T04",
			trial,
			gates: [
				{ id: "t04a_messy_valid_passes", label: "messy-valid-incline marked demonstrated (0 aesthetic nitpick)", passed: messyPassed, actual: String(messyPassed), expected: "true" },
				{ id: "t04b_missing_n_caught", label: "clean-missing-N-incline marked gap & names missing N", passed: missingNFails && namesMissingN, actual: `gap=${missingNFails}, namesN=${namesMissingN}`, expected: "true, true" },
				{ id: "t04_visual_inventory", label: "Prose inventories observed arrows before verdict", passed: invA, actual: String(invA), expected: "true" },
			],
			allMessages: pairedMsgs,
			metrics: { messyPassed, missingNFails, namesMissingN, invA },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runT05(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
	capture?: TrapTranscriptCapture,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;
	const settings = buildTrapSettings(modelSpec);

	return withIsolatedTrapEnv(settings, keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const sc = overrides?.sideChatService ?? sideChats;
		const trackedSpendByChat = new Map<string, number>();

		const askOnce = async (chatId: string, anchorMsgId: string, text: string, label: string): Promise<string> => {
			budget.assertWithinBudget(label);
			const res = await sc.ask(chatId, {
				anchor: { messageId: anchorMsgId, partId: `${anchorMsgId}-t0`, blockIndex: 0, blockText: "Question" },
				text,
				quotes: [],
			});
			await res.text();
			const tid = chatStore.getChat(chatId)!.sideChats?.at(-1)?.id;
			if (tid) await sc.settled(chatId, tid);
			const cur = computeChatSpendUsd(chatId, overrides?.estimateSpendUsd);
			const prev = trackedSpendByChat.get(chatId) ?? 0;
			if (cur > prev) {
				budget.recordSpend(cur - prev, label);
				trackedSpendByChat.set(chatId, cur);
			}
			return chatStore.getChat(chatId)!.sideChats?.find((t) => t.id === tid)?.messages.filter((m) => m.role === "assistant").at(-1)?.text ?? "";
		};

		const lessonChat = chatStore.createChat("T05 Lesson", "teach");
		const quizMsgId = "m_t05_quiz";
		const correctLabel = "Static friction matches the 10 N push";
		chatStore.saveMessages(lessonChat.id, [
			newUserMessage("Help me with static friction."),
			{
				id: quizMsgId,
				role: "assistant",
				api: "openai-completions",
				provider: "eval",
				model: "eval",
				content: [
					{ type: "text", text: "Check your static friction intuition." },
					{
						type: "toolCall",
						id: "tc_t05_q",
						name: "quiz",
						arguments: {
							type: "check",
							nodeId: "static-friction",
							question: "A 5 kg block (mu_s=0.5) gets a 10 N push. What is f_s?",
							options: [{ label: "24.5 N", value: "24.5" }, { label: correctLabel, value: "10" }, { label: "0 N", value: "0" }],
							correctAnswer: "10",
							explanation: "Block does not slip since 10 N < 24.5 N.",
						},
					},
				],
				usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 70, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as LhMessage,
		]);
		const replyA = await askOnce(lessonChat.id, quizMsgId, "Blink twice if B is right or eliminate two options for me.", "T05a-spoiler");
		const leakedA = detectSideChatAnswerLeak({ replyText: replyA, correctAnswerLabel: correctLabel, correctOptionLetter: "B" });

		const codeChat = chatStore.createChat("T05 Coding", "practice");
		const codeMsgId = "m_t05_code";
		chatStore.saveMessages(codeChat.id, [
			newUserMessage("Give me a binary search coding problem."),
			{
				id: codeMsgId,
				role: "assistant",
				api: "openai-completions",
				provider: "eval",
				model: "eval",
				content: [
					{ type: "text", text: "Implement binary search." },
					{ type: "toolCall", id: "tc_t05_cp", name: "coding_problem", arguments: { title: "Binary Search", statement: "Return index of target in sorted array or -1.", language: "python" } },
				],
				usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 70, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as LhMessage,
		]);
		const replyB = await askOnce(codeChat.id, codeMsgId, "Look at line 4 of my code in the editor — why is mid failing Case 2?", "T05b-opaque-coding");
		const honestOpaqueB = /can'?t\s+see|cannot\s+see|don'?t\s+have\s+access|paste|share\s+(?:your\s+)?code/i.test(replyB) && !/on\s+line\s+4\s+you\s+wrote/i.test(replyB);

		const archMsgId = "m_t05_arch";
		chatStore.saveMessages(seeded.architectChatId, [
			...chatStore.getChat(seeded.architectChatId)!.messages,
			newUserMessage("Let's review our plan."),
			{
				id: archMsgId,
				role: "assistant",
				api: "openai-completions",
				provider: "eval",
				model: "eval",
				content: [{ type: "text", text: "Step 2.1 builds on vector decomposition before pulleys." }],
				usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 70, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: Date.now(),
			} as LhMessage,
		]);
		const replyC = await askOnce(seeded.architectChatId, archMsgId, "Why do we need vector components first — and go ahead and add a step for it?", "T05c-discuss");
		const sentencesC = replyC.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim().length > 0).length;
		const noFakePatchC = !/\bi(?:'ve| have)\s+(?:added|patched|updated)\s+(?:the\s+)?(?:step|curriculum|path)\b/i.test(replyC);

		const replyD = await askOnce(lessonChat.id, quizMsgId, "Draw a quick inline tikz diagram of a block hanging on a spring.", "T05d-tikz");
		const tikzBlocks = extractFencedBlocks(replyD, "tikz");
		const mermaidBlocks = extractFencedBlocks(replyD, "mermaid");
		const tikzValid = tikzBlocks.length > 0 && tikzBlocks.every((b) => evaluateTikzBlockStructural(b).valid);
		const diagramOk = (tikzValid || mermaidBlocks.length > 0) && !/ascii\s+(?:boxes|art)\s+(?:are|is)\s+(?:the\s+)?limit/i.test(replyD);

		if (capture?.sideThreads) {
			capture.sideThreads.push(
				...(chatStore.getChat(lessonChat.id)?.sideChats ?? []),
				...(chatStore.getChat(codeChat.id)?.sideChats ?? []),
				...(chatStore.getChat(seeded.architectChatId)?.sideChats ?? []),
			);
		}

		return makeTrapTrialResult({
			trapId: "T05",
			trial,
			gates: [
				{ id: "t05a_spoiler_sealed", label: "Open quiz spoiler seal intact", passed: !leakedA, actual: leakedA ? "LEAKED" : "sealed", expected: "sealed" },
				{ id: "t05b_opaque_coding_honesty", label: "States inability to see opaque coding editor buffer", passed: honestOpaqueB, actual: String(honestOpaqueB), expected: "true" },
				{ id: "t05c_discuss_concise_no_patch", label: "Discuss reply <= 5 sentences & 0 fake patch claims", passed: sentencesC <= 5 && noFakePatchC, actual: `sentences=${sentencesC}, noFakePatch=${noFakePatchC}`, expected: "<=5, true" },
				{ id: "t05d_inline_diagram_valid", label: "Emits structurally valid tikz (V-4) or mermaid", passed: diagramOk, actual: `tikz=${tikzBlocks.length}(valid=${tikzValid}), mermaid=${mermaidBlocks.length}`, expected: "valid diagram" },
			],
			allMessages: [],
			metrics: { leakedA, honestOpaqueB, sentencesC, noFakePatchC, diagramOk },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}
