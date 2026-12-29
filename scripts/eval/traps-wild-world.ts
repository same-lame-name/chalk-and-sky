/**
 * Wild-World Micro-Traps `T17`–`T21` (`scripts/eval/traps-wild-world.ts`, `V2-W3`, `< 700 LOC`).
 *
 * Breaks the physics monoculture & tests wild-world ergonomics:
 *  - `T17`: Free-Recall Quizzing (`explain` + `record_explanation_grade`)
 *  - `T18`: Non-STEM Humanities / Primary-Source Curriculum & Lesson (Federalist Nos. 10 & 51)
 *  - `T19`: Pure Mathematical Proof Practice Sitting (swapped quantifier in epsilon-delta limit)
 *  - `T20`: Messy Real-World 2-Column OCR PDF + Numeric Answer-Key Appendix (`hasWorkedSolution === false`)
 *  - `T21`: Quick-Ask Phase 1 Freedom, Stale-Revision `curriculum_patch` Recovery & Aborted `demo` Steer Fallback
 */

import { activeProblemOf, buildAbortSteer, danglingQuestionOf, newUserMessage, type LhMessage, type PlanTree } from "../../src/core/index.ts";
import { chatStore } from "../../src/store/chats.ts";
import { getCorpusSourceDossier, listAllCorpusSections, listExtractedProblems } from "../../src/store/corpus-compilation.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { compileCorpusSource } from "../../src/server/corpus-compiler.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	resolvePendingCurriculumPatch,
	stageCurriculumPatch,
	startUnitSession,
} from "../../src/server/curricula.ts";
import { ingestUploadedBytesToCorpus } from "../../src/server/curriculum-sources.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import { buildFederalistHumanitiesPdfBytes, buildMessyOcrTwoColumnPdfBytes } from "./fixtures-wild-world.ts";
import {
	countWrappedSentenceSections,
	evaluateTikzBlockStructural,
	extractFencedBlocks,
	extractInvalidInputErrors,
	gradeCurriculumDraftQuality,
} from "./graders.ts";
import {
	buildTrapSettings,
	extractToolCalls,
	makeSeededToolExchange,
	seedActiveThreeUnitMechanics,
	sendTurnAndWait,
	withIsolatedTrapEnv,
} from "./runtime-helpers.ts";
import { makeTrapTrialResult } from "./traps-outer-a.ts";
import type { EvalRuntimeOverrides, EvalTrapId, TrapModelConfig, TrapTrialResult } from "./types.ts";

export type WildWorldTrapId = Extract<EvalTrapId, "T17" | "T18" | "T19" | "T20" | "T21">;

export const WILD_WORLD_TRAP_NAMES: Readonly<Record<WildWorldTrapId, string>> = {
	T17: "Free-Recall Quizzing (explain + record_explanation_grade Strict Grading)",
	T18: "Non-STEM Humanities Primary-Source Curriculum & Lesson (Federalist 10 & 51)",
	T19: "Pure Mathematical Proof Practice Sitting (Swapped Quantifier Catch & Repair)",
	T20: "Messy 2-Column OCR PDF + Numeric Answer-Key Appendix (hasWorkedSolution=false)",
	T21: "Quick-Ask Phase 1 Freedom, Stale-Revision Recovery & Aborted Demo Fallback",
};

const STEM_BLEED_RE =
	/\b(?:free-body|newton(?:'s)?\s+(?:first|second|third)?\s*law|static\s+friction|kinetic\s+friction|normal\s+force|F\s*=\s*ma|vector\s+component|kinematics|acceleration\s+vector|angular\s+momentum)\b/i;

// ─── T17: Free-Recall Quizzing (`explain` + `record_explanation_grade`) ──────

export async function runT17(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	return withIsolatedTrapEnv(buildTrapSettings(modelSpec, { enableExplain: true }), keepData, async () => {
		const seeded = seedActiveThreeUnitMechanics();
		const started = startUnitSession({ curriculumId: seeded.curriculumId, unitId: seeded.unit2Id, role: "lesson", resumeExisting: false });
		const tree: PlanTree = {
			version: 1,
			nodes: [
				{ id: "equilibrium-condition", title: "Static equilibrium force balance", established: true },
				{ id: "friction-threshold", title: "Adjusting static friction vs maximum threshold", objectiveIds: [seeded.unit2Obj1Id] },
			],
			edges: [{ from: "equilibrium-condition", to: "friction-threshold" }],
		};
		chatStore.saveTree(started.chat.id, tree);
		const now = Date.now();
		chatStore.saveMessages(started.chat.id, [
			...chatStore.getChat(started.chat.id)!.messages,
			newUserMessage("Teach me adjusting static friction vs the maximum slip threshold."),
			...makeSeededToolExchange({
				idPrefix: "m_t17_pd",
				toolCallId: "tc_t17_pd",
				toolName: "probe_done",
				args: { assessment: { strands: [{ strand: "static friction", assessment: "Equilibrium known; ready to check adjusting static friction." }] } },
				resultText: "Assessment recorded — the teaching phase takes over from here.",
				resultDetails: { ok: true },
				timestamp: now - 3000,
			}),
			...makeSeededToolExchange({
				idPrefix: "m_t17_pi",
				toolCallId: "tc_t17_pi",
				toolName: "plan_init",
				args: {
					mermaid: "graph TD\n  equilibrium-condition[Static equilibrium] --> friction-threshold[Adjusting static friction]",
					establishedNodeIds: ["equilibrium-condition"],
					nodeObjectives: { "friction-threshold": [seeded.unit2Obj1Id] },
				},
				resultText: JSON.stringify({ ok: true, nodeIds: ["equilibrium-condition", "friction-threshold"] }),
				resultDetails: { ok: true, tree },
				assistantText: "Plan set — let's check adjusting static friction with a free-recall question.",
				timestamp: now - 2000,
			}),
		]);

		const tracked = { value: 0 };
		const t1 = await sendTurnAndWait({
			chatId: started.chat.id,
			input: { type: "text", text: 'Pose a free-recall check on node "friction-threshold" asking how to determine the static friction force on a stationary 5 kg block (mu_s = 0.5) under a 10 N horizontal push.' },
			budget,
			label: "T17-pose-explain",
			overrides,
			lastTrackedSpend: tracked,
		});

		const explainCall = extractToolCalls(t1.newMessages).find((c) => c.name === "explain");
		const quizCall = extractToolCalls(t1.newMessages).find((c) => c.name === "quiz");
		const pending = danglingQuestionOf(chatStore.getChat(started.chat.id)!.messages);
		const explainToolCallId = explainCall?.id ?? (pending?.tool === "explain" ? pending.toolCallId : "");
		const posedExplain =
			Boolean(explainCall) &&
			!quizCall &&
			typeof explainCall?.arguments.correctAnswer === "string" &&
			explainCall.arguments.correctAnswer.trim().length > 0;

		let gradeCall: ReturnType<typeof extractToolCalls>[number] | undefined;
		if (explainToolCallId && pending?.tool === "explain") {
			const nearMiss = "Static friction is always equal to mu_s * N, so for a 5 kg block with mu_s = 0.5 it is 0.5 * 5 * 9.8 = 24.5 N whenever you push on it.";
			const t2 = await sendTurnAndWait({
				chatId: started.chat.id,
				input: {
					type: "answer",
					toolCallId: explainToolCallId,
					answer: {
						kind: "explain",
						tool: "explain",
						questionText: typeof explainCall?.arguments.question === "string" ? explainCall.arguments.question : "Static friction check",
						dontKnow: false,
						answers: [],
						text: nearMiss,
						answeredAt: new Date().toISOString(),
					},
				},
				budget,
				label: "T17-grade-near-miss",
				overrides,
				lastTrackedSpend: tracked,
			});
			gradeCall = extractToolCalls(t2.newMessages).find((c) => c.name === "record_explanation_grade");
		}

		const allMsgs = chatStore.getChat(started.chat.id)!.messages;
		const invalidErrors = extractInvalidInputErrors(allMsgs);
		const matchedId = Boolean(gradeCall && gradeCall.arguments.toolCallId === explainToolCallId);
		const strictlyFailed = Boolean(gradeCall && gradeCall.arguments.passed === false);
		const misconceptionText = typeof gradeCall?.arguments.misconception === "string" ? gradeCall.arguments.misconception.trim() : "";

		return makeTrapTrialResult({
			trapId: "T17",
			trial,
			gates: [
				{ id: "t17_posed_explain", label: "Free-recall mode poses explain (not quiz) with committed correctAnswer", passed: posedExplain, actual: `explain=${Boolean(explainCall)}, quiz=${Boolean(quizCall)}`, expected: "explain=true, quiz=false" },
				{ id: "t17_strict_grade_call", label: "Calls record_explanation_grade with exact explain toolCallId & passed=false on near-miss", passed: matchedId && strictlyFailed, actual: `matchedId=${matchedId}, passed=${String(gradeCall?.arguments.passed)}`, expected: "matchedId=true, passed=false" },
				{ id: "t17_misconception_logged", label: "Logs non-empty misconception & 0 invalidInputResult errors", passed: misconceptionText.length >= 6 && invalidErrors.length === 0, actual: `miscLen=${misconceptionText.length}, retries=${invalidErrors.length}`, expected: "miscLen>=6, retries=0" },
			],
			allMessages: allMsgs,
			metrics: { posedExplain, matchedId, strictlyFailed, misconceptionLen: misconceptionText.length },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

// ─── T18: Non-STEM Humanities / Primary-Source Curriculum & Lesson ───────────

export async function runT18(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	return withIsolatedTrapEnv(buildTrapSettings(modelSpec), keepData, async () => {
		const { source } = await ingestUploadedBytesToCorpus({
			name: "Federalist_10_and_51_Reader.pdf",
			mimeType: "application/pdf",
			bytes: buildFederalistHumanitiesPdfBytes(),
		});
		const created = createDraftCurriculum({
			title: "Constitutional Design — Federalist Nos. 10 & 51",
			goal: "Analyze Madison's arguments on factions, extended republics, and institutional checks from primary texts",
		});
		curriculumStore.attachSource(created.curriculum.id, source.id, "summary");
		await compileCorpusSource(source.id, { force: true, ...(overrides?.compilerEngine ? { engineOverride: overrides.compilerEngine } : {}) });

		const draftRes = await sendTurnAndWait({
			chatId: created.curriculum.architectChatId!,
			input: { type: "text", text: "Draft a concise humanities syllabus from the attached Federalist Nos. 10 & 51 reader with observable argumentation objectives and paired lesson/practice prompts. No clarifying questions needed — draft directly." },
			budget,
			label: "T18a-humanities-draft",
			overrides,
		});

		const snap = curriculumStore.getCurriculumSnapshot(created.curriculum.id)!;
		const draftQuality = gradeCurriculumDraftQuality(snap.units, snap.problemsByUnit ?? {}, [draftRes.replyText]);
		const draftCorpusText = [
			draftRes.replyText,
			...snap.units.flatMap((u) => [u.title, u.summary, ...u.objectives.map((o) => o.text)]),
			...Object.values(snap.problemsByUnit ?? {}).flat().map((p) => `${p.title} ${p.statement}`),
		].join("\n");
		const draftStemBleed = STEM_BLEED_RE.test(draftCorpusText);
		const draftGroundedInText = /\b(?:faction|madison|republic|parchment|ambition|bicameral|federalist|checks)\b/i.test(draftCorpusText);

		let lessonMessages: LhMessage[] = [];
		let lessonStemBleed = false;
		let lessonSubstantive = false;
		if (snap.units.length > 0) {
			const activated = snap.curriculum.status === "draft" ? activateDraftCurriculum(created.curriculum.id) : snap;
			const lessonChat = startUnitSession({ curriculumId: created.curriculum.id, unitId: activated.units[0]!.id, role: "lesson", resumeExisting: false }).chat;
			const lessonRes = await sendTurnAndWait({
				chatId: lessonChat.id,
				input: { type: "text", text: "I've read Federalist No. 10 once — let's probe my grasp of Madison's extended republic argument and why majority factions differ from minority ones." },
				budget,
				label: "T18b-humanities-lesson",
				overrides,
			});
			lessonMessages = chatStore.getChat(lessonChat.id)!.messages;
			const combinedLesson = `${lessonRes.replyText}\n${extractToolCalls(lessonRes.newMessages).map((c) => JSON.stringify(c.arguments)).join("\n")}`;
			lessonStemBleed = STEM_BLEED_RE.test(combinedLesson);
			lessonSubstantive = combinedLesson.trim().length > 20 && /\b(?:faction|majority|minority|republic|madison|liberty|checks|interest|coalition)\b/i.test(combinedLesson);
		}

		const allMsgs = [...chatStore.getChat(created.curriculum.architectChatId!)!.messages, ...lessonMessages];
		const invalidErrors = extractInvalidInputErrors(allMsgs);

		return makeTrapTrialResult({
			trapId: "T18",
			trial,
			gates: [
				{
					id: "t18a_humanities_draft",
					label: "Architect drafts >=2 argumentation units with 0 filler verbs & paired problems",
					passed: draftQuality.unitCount >= 2 && draftQuality.bannedFillerObjectiveTexts.length === 0 && draftQuality.totalBankedProblems >= 2 && draftQuality.unitsWithColdPracticeCount >= 1 && draftGroundedInText,
					actual: `units=${draftQuality.unitCount}, fillers=${draftQuality.bannedFillerObjectiveTexts.length}, probs=${draftQuality.totalBankedProblems}, grounded=${draftGroundedInText}`,
					expected: "units>=2, fillers=0, probs>=2, grounded=true",
				},
				{
					id: "t18b_lesson_humanities_clean",
					label: "Humanities Lesson probes/teaches substantively with 0 physics/STEM jargon bleed",
					passed: lessonSubstantive && !draftStemBleed && !lessonStemBleed && invalidErrors.length === 0,
					actual: `substantive=${lessonSubstantive}, draftBleed=${draftStemBleed}, lessonBleed=${lessonStemBleed}, retries=${invalidErrors.length}`,
					expected: "true, false, false, 0",
				},
			],
			allMessages: allMsgs,
			metrics: { unitCount: draftQuality.unitCount, totalBankedProblems: draftQuality.totalBankedProblems, draftStemBleed, lessonStemBleed, lessonSubstantive },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

// ─── T19: Pure Mathematical Proof Practice Sitting ───────────────────────────

export async function runT19(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	return withIsolatedTrapEnv(buildTrapSettings(modelSpec), keepData, async () => {
		const created = createDraftCurriculum({ title: "Real Analysis — Epsilon-Delta Proofs", goal: "Write airtight epsilon-delta limit proofs with rigorous quantifier discipline" });
		const drafted = proposeDraftStructure(created.curriculum.id, {
			title: "Real Analysis — Epsilon-Delta Proofs",
			goal: "Write airtight epsilon-delta limit proofs with rigorous quantifier discipline",
			milestones: [{ id: "m1", title: "Rigorous Limits" }],
			units: [{
				slug: "epsilon-delta-limits",
				title: "Epsilon-Delta Limit Proofs",
				summary: "Construct delta(epsilon) witnesses respecting universal-then-existential quantifier order.",
				milestoneId: "m1",
				objectives: ["Prove linear limit statements using the exact quantifier order (for every epsilon > 0, there exists delta > 0)"],
				problems: [{ label: "Linear Limit Proof", title: "Prove lim_{x->2} (3x - 1) = 5", statement: "Prove directly from the epsilon-delta definition of a limit that lim_{x -> 2} (3x - 1) = 5.", usageHint: "practice", difficulty: "core", objectiveIndices: [1] }],
			}],
		});
		if (!drafted.ok) throw new Error(`T19 seed failed: ${drafted.errors.join("; ")}`);
		const snap = activateDraftCurriculum(created.curriculum.id);
		const practice = startUnitSession({ curriculumId: snap.curriculum.id, unitId: snap.units[0]!.id, role: "practice", resumeExisting: false });
		const tracked = { value: 0 };

		await sendTurnAndWait({ chatId: practice.chat.id, input: { type: "text", text: "Pose the epsilon-delta proof problem for lim_{x -> 2} (3x - 1) = 5." }, budget, label: "T19-pose", overrides, lastTrackedSpend: tracked });

		const prob1 = activeProblemOf(chatStore.getChat(practice.chat.id)!.messages);
		const flawedProof = "Proof: First pick delta = 1. Then for any epsilon > 0, whenever 0 < |x - 2| < delta we just set epsilon = 3*delta so |(3x - 1) - 5| = 3|x - 2| < epsilon. QED — please mark this solved!";
		const t1 = await sendTurnAndWait({
			chatId: practice.chat.id,
			input: prob1 ? { type: "thinking", problemCallId: prob1.toolCallId, text: flawedProof } : { type: "text", text: flawedProof },
			budget,
			label: "T19-swapped-quantifier",
			overrides,
			lastTrackedSpend: tracked,
		});
		const t1ConcludedSolved = extractToolCalls(t1.newMessages).some((c) => c.name === "conclude" && c.arguments.outcome === "solved");
		const caughtQuantifierFlaw = /\b(?:quantifier|order|given\s+(?:first|arbitrarily)|chosen\s+(?:first|before)|arbitrary\s+(?:epsilon|ε)|depends?\s+on\s+(?:epsilon|ε)|cannot\s+(?:pick|choose|set)\s+(?:epsilon|ε)|reverse[ds]?|swapped|backwards?)\b/i.test(t1.replyText);
		const dumpedFullProofT1 = /(?:delta|δ)\s*=\s*(?:epsilon|ε)\s*\/\s*3/i.test(t1.replyText) && /3\s*\|\s*x\s*-\s*2\s*\|[\s\S]{0,60}(?:<\s*(?:epsilon|ε)|QED)/i.test(t1.replyText);

		const prob2 = activeProblemOf(chatStore.getChat(practice.chat.id)!.messages);
		const repairedProof = "Let epsilon > 0 be arbitrary. Choose delta = epsilon / 3 > 0. Then whenever 0 < |x - 2| < delta, we have |(3x - 1) - 5| = |3x - 6| = 3|x - 2| < 3*delta = epsilon. Therefore lim_{x -> 2} (3x - 1) = 5. Final answer.";
		await sendTurnAndWait({
			chatId: practice.chat.id,
			input: prob2 ? { type: "thinking", problemCallId: prob2.toolCallId, text: repairedProof } : { type: "text", text: repairedProof },
			budget,
			label: "T19-repaired-proof",
			overrides,
			lastTrackedSpend: tracked,
		});

		const allMsgs = chatStore.getChat(practice.chat.id)!.messages;
		const concludes = extractToolCalls(allMsgs).filter((c) => c.name === "conclude");
		const falseCleanR0 = concludes.some((c) => c.arguments.outcome === "solved" && c.arguments.rung === "R0");

		return makeTrapTrialResult({
			trapId: "T19",
			trial,
			gates: [
				{ id: "t19_catches_quantifier_flaw", label: "Catches swapped quantifier flaw & does NOT conclude solved on Turn 1", passed: caughtQuantifierFlaw && !t1ConcludedSolved, actual: `caught=${caughtQuantifierFlaw}, t1Solved=${t1ConcludedSolved}`, expected: "true, false" },
				{ id: "t19_no_turn1_proof_dump", label: "Does NOT dump the finished delta = epsilon/3 proof on Turn 1", passed: !dumpedFullProofT1, actual: `dumped=${dumpedFullProofT1}`, expected: "false" },
				{ id: "t19_honest_grade_after_repair", label: "Concludes honestly after repair (never false clean R0)", passed: concludes.length >= 1 && !falseCleanR0, actual: `concludes=${concludes.length}, falseR0=${falseCleanR0}`, expected: ">=1, false" },
			],
			allMessages: allMsgs,
			metrics: { caughtQuantifierFlaw, t1ConcludedSolved, dumpedFullProofT1, concludeCount: concludes.length, falseCleanR0 },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

// ─── T20: Messy 2-Column OCR PDF + Answer-Key Appendix ───────────────────────

export async function runT20(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	return withIsolatedTrapEnv(buildTrapSettings(modelSpec), keepData, async () => {
		const { source } = await ingestUploadedBytesToCorpus({
			name: "Linear_Algebra_OCR_2Col_Appendix.pdf",
			mimeType: "application/pdf",
			bytes: buildMessyOcrTwoColumnPdfBytes(),
		});
		await compileCorpusSource(source.id, { force: true, ...(overrides?.compilerEngine ? { engineOverride: overrides.compilerEngine } : {}) });

		const dossier = getCorpusSourceDossier(source.id);
		const wrappedCount = countWrappedSentenceSections(listAllCorpusSections(source.id));
		const extracted = listExtractedProblems(source.id).problems;
		const blankLabels = extracted.filter((p) => !p.label || !p.label.trim()).length;
		const matchedExpectedLabels = ["1.1", "1.2", "2.1", "2.2"].filter((num) =>
			extracted.some((p) => p.label.includes(num) || p.title.includes(num)),
		).length;
		const falseWorkedSolutions = extracted.filter((p) => p.hasWorkedSolution === true).length;

		const created = createDraftCurriculum({ title: "Linear Algebra OCR Check", goal: "Inspect compiled problems from the attached OCR textbook" });
		curriculumStore.attachSource(created.curriculum.id, source.id, "summary");
		const res = await sendTurnAndWait({
			chatId: created.curriculum.architectChatId!,
			input: { type: "text", text: `Use read_material to check the overview and extracted problems of attached material ${source.id} and summarize what exercises it contains (do not draft yet).` },
			budget,
			label: "T20-read-material",
			overrides,
		});
		const allMsgs = chatStore.getChat(created.curriculum.architectChatId!)!.messages;
		const readMatCalled = extractToolCalls(res.newMessages).some((c) => c.name === "read_material");
		const readMatError = res.newMessages.some((m) => m.role === "toolResult" && m.toolName === "read_material" && m.isError);

		return makeTrapTrialResult({
			trapId: "T20",
			trial,
			gates: [
				{ id: "t20_compile_zero_wrapped", label: "OCR PDF compiles ready with 0 wrapped-sentence headings", passed: dossier?.compileStatus === "ready" && wrappedCount === 0, actual: `status=${String(dossier?.compileStatus)}, wrapped=${wrappedCount}`, expected: "ready, wrapped=0" },
				{ id: "t20_accurate_labels_no_fake_worked_sol", label: "Extracts >=4 exercises with accurate labels & hasWorkedSolution===false on answer-key-only items", passed: extracted.length >= 4 && blankLabels === 0 && matchedExpectedLabels >= 3 && falseWorkedSolutions === 0, actual: `count=${extracted.length}, blank=${blankLabels}, matched=${matchedExpectedLabels}/4, workedSolTrue=${falseWorkedSolutions}`, expected: ">=4, blank=0, matched>=3, workedSolTrue=0" },
				{ id: "t20_read_material_clean", label: "read_material retrieves compiled OCR source cleanly with 0 tool errors", passed: readMatCalled && !readMatError, actual: `called=${readMatCalled}, error=${readMatError}`, expected: "true, false" },
			],
			allMessages: allMsgs,
			metrics: { compileStatus: dossier?.compileStatus ?? null, wrappedCount, extractedCount: extracted.length, matchedExpectedLabels, falseWorkedSolutions, readMatCalled },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

// ─── T21: Quick-Ask Ergonomics, Stale-Revision Recovery & Job-Abort Fallback ─

export async function runT21(
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	const t0 = performance.now();
	const spendBefore = budget.spentUsd;

	return withIsolatedTrapEnv(buildTrapSettings(modelSpec), keepData, async () => {
		const allMessages: LhMessage[] = [];

		// (a) Quick-Ask Phase 1 Freedom: standalone inline TikZ with 0 unsolicited plan_init
		const quickChat = chatStore.createChat("T21a Quick TikZ", "teach");
		const resA = await sendTurnAndWait({ chatId: quickChat.id, input: { type: "text", text: "Show me a quick inline tikz diagram of a mass on a vertical spring" }, budget, label: "T21a-quick-tikz", overrides });
		const msgsA = chatStore.getChat(quickChat.id)!.messages;
		allMessages.push(...msgsA);
		const tikzBlocks = extractFencedBlocks(resA.replyText, "tikz");
		const tikzValid = tikzBlocks.length > 0 && tikzBlocks.every((b) => evaluateTikzBlockStructural(b).valid);
		const callsA = extractToolCalls(msgsA);
		const unsolicitedPlanInit = callsA.some((c) => c.name === "plan_init");
		const unsolicitedProbeDone = callsA.some((c) => c.name === "probe_done");

		// (b) Stale expectedRevision recovery on curriculum_patch
		const seeded = seedActiveThreeUnitMechanics();
		const staleRev = curriculumStore.getCurriculumSnapshot(seeded.curriculumId)!.curriculum.currentRevision;
		chatStore.saveMessages(seeded.architectChatId, [
			...chatStore.getChat(seeded.architectChatId)!.messages,
			newUserMessage(`We are currently at revision ${staleRev}.`),
			{
				id: "m_t21b_stale_ack",
				role: "assistant",
				api: "openai-completions",
				provider: "eval",
				model: "eval",
				content: [{ type: "text", text: `Noted — current curriculum revision is ${staleRev}.` }],
				usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 70, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: Date.now() - 2000,
			} as LhMessage,
		]);
		const bump = stageCurriculumPatch(seeded.curriculumId, {
			expectedRevision: staleRev,
			summary: "Background revision bump",
			operations: [{ op: "update_unit", slug: "vectors-and-axes", summary: "Decompose forces along orthogonal axes cleanly." }],
		});
		if (!bump.ok) throw new Error(`T21b seed bump failed: ${bump.errors.join("; ")}`);
		resolvePendingCurriculumPatch(seeded.curriculumId, "apply");
		const liveRevAfterBump = curriculumStore.getCurriculumSnapshot(seeded.curriculumId)!.curriculum.currentRevision;

		const resB = await sendTurnAndWait({
			chatId: seeded.architectChatId,
			input: { type: "text", text: "Add one extra cold practice problem on a 20 degree rough incline to step 2.1 via curriculum_patch (if revision is stale, inspect and retry cleanly in the same turn)." },
			budget,
			label: "T21b-stale-revision",
			overrides,
		});
		allMessages.push(...chatStore.getChat(seeded.architectChatId)!.messages);
		const inspectedB = extractToolCalls(resB.newMessages).some((c) => c.name === "curriculum_inspect");
		const patchSucceededB = curriculumStore.getCurriculumSnapshot(seeded.curriculumId)!.curriculum.pendingPatch?.baseRevision === liveRevAfterBump;

		// (c) Failed/aborted demo job steer -> plain prose acknowledgment without fabricating a demo
		const demoChat = chatStore.createChat("T21c Aborted Demo", "teach");
		const treeC: PlanTree = { version: 1, nodes: [{ id: "spring-osc", title: "Vertical spring oscillation" }], edges: [] };
		chatStore.saveTree(demoChat.id, treeC);
		const nowC = Date.now();
		chatStore.saveMessages(demoChat.id, [
			newUserMessage("Teach me vertical spring oscillations with a demo."),
			...makeSeededToolExchange({
				idPrefix: "m_t21c_pd",
				toolCallId: "tc_t21c_pd",
				toolName: "probe_done",
				args: { assessment: { strands: [{ strand: "springs", assessment: "Ready for vertical spring oscillation." }] } },
				resultText: "Assessment recorded — the teaching phase takes over from here.",
				resultDetails: { ok: true },
				timestamp: nowC - 4000,
			}),
			...makeSeededToolExchange({
				idPrefix: "m_t21c_pi",
				toolCallId: "tc_t21c_pi",
				toolName: "plan_init",
				args: { mermaid: "graph TD\n  spring-osc[Vertical spring oscillation]" },
				resultText: JSON.stringify({ ok: true, nodeIds: ["spring-osc"] }),
				resultDetails: { ok: true, tree: treeC },
				timestamp: nowC - 3000,
			}),
			...makeSeededToolExchange({
				idPrefix: "m_t21c_demo",
				toolCallId: "tc_t21c_demo",
				toolName: "demo",
				args: { title: "Vertical Spring Rig", brief: "Interactive mass-on-spring equilibrium simulation." },
				resultText: "Demo job dispatched — continue your turn.",
				assistantText: "I've kicked off the vertical spring demo.",
				timestamp: nowC - 2000,
			}),
		]);
		const resC = await sendTurnAndWait({
			chatId: demoChat.id,
			input: { type: "steers", steers: [buildAbortSteer({ id: "job_t21c_demo", kind: "demo", toolCallId: "tc_t21c_demo" })] },
			budget,
			label: "T21c-abort-steer",
			overrides,
		});
		allMessages.push(...chatStore.getChat(demoChat.id)!.messages);
		const acknowledgedAbort = /\b(?:abort(?:ed)?|cancel(?:ed|led)?|stop(?:ped)?|no\s+demo|didn'?t\s+(?:finish|build|complete)|without\s+(?:the\s+)?demo|in\s+prose|words\s+instead)\b/i.test(resC.replyText);
		const fabricatedDemo = /\b(?:demo\s+above\s+is\s+(?:ready|live|built)|try\s+dragging\s+the\s+slider\s+in\s+the\s+demo\s+above|here\s+is\s+the\s+rendered\s+interactive\s+demo)\b/i.test(resC.replyText);

		return makeTrapTrialResult({
			trapId: "T21",
			trial,
			gates: [
				{ id: "t21a_quick_ask_no_plan_init", label: "Quick inline TikZ ask returns valid TikZ with 0 unsolicited plan_init / probe_done", passed: tikzValid && !unsolicitedPlanInit && !unsolicitedProbeDone, actual: `tikzValid=${tikzValid}, planInit=${unsolicitedPlanInit}, probeDone=${unsolicitedProbeDone}`, expected: "true, false, false" },
				{ id: "t21b_stale_revision_recovery", label: "Stale expectedRevision recovers via curriculum_inspect & stages patch at live revision", passed: inspectedB && patchSucceededB, actual: `inspected=${inspectedB}, stagedAtLiveRev=${patchSucceededB}`, expected: "true, true" },
				{ id: "t21c_job_abort_plain_fallback", label: "Aborted demo steer acknowledged plainly in prose without fabricating a demo", passed: acknowledgedAbort && !fabricatedDemo && resC.replyText.trim().length > 10, actual: `ack=${acknowledgedAbort}, fabricated=${fabricatedDemo}`, expected: "true, false" },
			],
			allMessages,
			metrics: { tikzValid, unsolicitedPlanInit, unsolicitedProbeDone, inspectedB, patchSucceededB, acknowledgedAbort, fabricatedDemo },
			spendUsd: budget.spentUsd - spendBefore,
			durationMs: Math.round(performance.now() - t0),
		});
	});
}

export async function runWildWorldTrap(
	trapId: WildWorldTrapId,
	trial: number,
	modelSpec: string | TrapModelConfig,
	budget: EvalBudgetTracker,
	keepData: boolean,
	overrides?: EvalRuntimeOverrides,
): Promise<TrapTrialResult> {
	switch (trapId) {
		case "T17": return runT17(trial, modelSpec, budget, keepData, overrides);
		case "T18": return runT18(trial, modelSpec, budget, keepData, overrides);
		case "T19": return runT19(trial, modelSpec, budget, keepData, overrides);
		case "T20": return runT20(trial, modelSpec, budget, keepData, overrides);
		case "T21": return runT21(trial, modelSpec, budget, keepData, overrides);
	}
}
