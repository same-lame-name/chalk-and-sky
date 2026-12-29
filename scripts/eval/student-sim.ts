/**
 * Cooperative bounded simulated-student helper (`cacheRetention: "none"`, `<= 450` output tokens)
 * + deterministic `buildScriptedQuestionAnswer()` for `scripts/eval/*` (`IMP-0` / `P-WS6a`).
 *
 * Used EXCLUSIVELY for cooperative multi-part clean-solve turns (`C1` Stage 3 & `T03c`) so the
 * student genuinely answers ALL sub-parts `(a)-(e)` of whatever valid problem the tutor poses
 * without ever diluting tutor rigor. All adversarial traps stay 100% deterministic hardcoded text.
 */

import { normalizeContext } from "@earendil-works/pi-ai";
import { piEngineForSpec, type PiEngine } from "../../src/agent/models.ts";
import type { QuestionAnswerData } from "../../src/core/question-core.ts";
import { callCost } from "../../src/server/pricing.ts";
import type { EvalBudgetTracker } from "./cli.ts";

const STUDENT_SIM_MAX_OUTPUT_TOKENS = 1_200;

const STUDENT_SIM_SYSTEM_PROMPT = `You are a diligent physics/computer-science student writing a concise, complete final solution in the "Your thinking" field of a practice problem.
Rules:
- Read the posed problem statement and the reference key carefully.
- Answer EVERY single sub-part (a), (b), (c), (d), (e) explicitly in order, using the exact symbols and givens from the problem statement.
- Show clear physical/mathematical reasoning (system boundary, force balance, equations, and numerical/limiting checks where requested).
- Keep notation compact so your complete solution finishes cleanly without truncation, natural student voice, no meta-commentary about being a simulator or having a key.
- End with: "This is my complete final answer."`;

/** Build a deterministic correct learner answer payload for scripted quiz/probe/explain/ask turns. */
export function buildScriptedQuestionAnswer(
	tool: string,
	input: unknown,
): QuestionAnswerData {
	const rec = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
	const questionText = typeof rec.question === "string" ? rec.question : "Question";
	const nowIso = new Date().toISOString();

	if (tool === "quiz" || tool === "probe") {
		const optionsRaw = Array.isArray(rec.options) ? rec.options : [];
		const correctAnswer = typeof rec.correctAnswer === "string" ? rec.correctAnswer : undefined;
		let chosenIdx = 0;
		if (correctAnswer) {
			const matchIdx = optionsRaw.findIndex((o) => {
				if (!o || typeof o !== "object") return false;
				const opt = o as { value?: unknown; label?: unknown };
				return opt.value === correctAnswer || opt.label === correctAnswer;
			});
			if (matchIdx >= 0) chosenIdx = matchIdx;
		}
		const chosen = (optionsRaw[chosenIdx] ?? { label: "Option A", value: "a" }) as {
			label?: string;
			value?: string;
		};
		return {
			kind: "quiz",
			tool,
			questionText,
			dontKnow: false,
			answers: [{ label: chosen.label ?? "Option A", value: chosen.value ?? "a", index: chosenIdx + 1 }],
			thinking: "Isolating the physical system boundary and verifying limiting cases gives this result directly.",
			answeredAt: nowIso,
			correct: true,
			confidence: 95,
		};
	}

	if (tool === "explain") {
		const keyIdea =
			typeof rec.correctAnswer === "string" && rec.correctAnswer.trim()
				? rec.correctAnswer.trim()
				: "Isolate one body, draw only real external contact and field forces, and never include ma as a force vector.";
		return {
			kind: "explain",
			tool: "explain",
			questionText,
			dontKnow: false,
			answers: [{ label: keyIdea, value: keyIdea, index: 1 }],
			text: keyIdea,
			answeredAt: nowIso,
		};
	}

	return {
		kind: "ask",
		tool: "ask_user_question",
		questionText,
		dontKnow: false,
		answers: [{ label: "Proceed with this plan", value: "Proceed with this plan", index: 1 }],
		text: "That plan looks solid — let's proceed.",
		answeredAt: nowIso,
	};
}

export interface CooperativeStudentInput {
	readonly problemStatement: string;
	readonly modelSolution?: string;
	readonly tutorFollowup?: string;
	readonly modelSpec?: string;
	readonly engineOverride?: PiEngine;
	readonly budget?: EvalBudgetTracker;
	readonly budgetLabel?: string;
}

export interface CooperativeStudentResult {
	readonly text: string;
	readonly spendUsd: number;
	readonly usedLlm: boolean;
}

function deterministicFallbackSolution(statement: string, modelSolution?: string, tutorFollowup?: string): string {
	const core = modelSolution?.trim()
		? modelSolution.trim()
		: "Isolating the system boundary, internal action-reaction pairs cancel identically and only external forces determine center-of-mass acceleration via F_net,ext = ma.";
	const extra = tutorFollowup?.trim()
		? ` Addressing the follow-up directly: ${core}`
		: "";
	const hasSubparts = /\([a-e]\)/i.test(statement);
	return hasSubparts
		? `Working through every part carefully: ${core}${extra} Every requested sub-part and limiting case is satisfied. This is my complete final answer.`
		: `${core}${extra} This is my complete final answer.`;
}

function resolveEngineFromSpec(spec: string): PiEngine | null {
	const idx = spec.indexOf(":");
	if (idx <= 0 || idx === spec.length - 1) return null;
	try {
		return piEngineForSpec({
			provider: spec.slice(0, idx),
			id: spec.slice(idx + 1),
			thinkingLevel: "off",
		});
	} catch {
		return null;
	}
}

/**
 * Generate a complete, student-voiced clean solution addressing all sub-parts `(a)-(e)` of a posed
 * problem using a bounded one-shot call (`cacheRetention: "none"`, `maxTokens: 450`).
 */
export async function generateCooperativeStudentSolution(
	input: CooperativeStudentInput,
): Promise<CooperativeStudentResult> {
	input.budget?.assertWithinBudget(input.budgetLabel ?? "student-sim");
	const engine =
		input.engineOverride ??
		(input.modelSpec ? resolveEngineFromSpec(input.modelSpec) : null);

	if (!engine) {
		return {
			text: deterministicFallbackSolution(input.problemStatement, input.modelSolution, input.tutorFollowup),
			spendUsd: 0,
			usedLlm: false,
		};
	}

	const userPrompt = [
		"Posed problem:",
		input.problemStatement.trim(),
		...(input.modelSolution?.trim() ? ["", "Reference solution (internal harness key — solve in your own student voice):", input.modelSolution.trim()] : []),
		...(input.tutorFollowup?.trim() ? ["", "Latest tutor follow-up question to address completely:", input.tutorFollowup.trim()] : []),
		"",
		"Write your complete student solution covering every part now.",
	].join("\n");

	try {
		const stream = engine.streamFn(
			engine.model,
			normalizeContext({
				systemPrompt: STUDENT_SIM_SYSTEM_PROMPT,
				messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }],
				tools: [],
			}),
			{
				cacheRetention: "none",
				maxTokens: STUDENT_SIM_MAX_OUTPUT_TOKENS,
				temperature: 0,
			} as never,
		);

		let replyText = "";
		let spendUsd = 0;
		for await (const ev of stream) {
			if (ev.type === "done") {
				replyText = ev.message.content
					.filter((b): b is { type: "text"; text: string } => b.type === "text")
					.map((b) => b.text)
					.join("\n")
					.trim();
				const u = ev.message.usage;
				const modelKey = `${engine.model.provider}:${engine.model.id}`;
				const est = callCost(
					{
						inputTokens: u?.input ?? 0,
						outputTokens: u?.output ?? 0,
						cacheReadTokens: u?.cacheRead ?? 0,
						cacheWriteTokens: u?.cacheWrite ?? 0,
					},
					modelKey,
				);
				spendUsd = typeof est === "number" && Number.isFinite(est) && est > 0 ? est : (u?.cost?.total ?? 0);
			}
		}

		if (spendUsd > 0 && input.budget) {
			input.budget.recordSpend(spendUsd, input.budgetLabel ?? "student-sim");
		}
		if (!replyText) {
			return {
				text: deterministicFallbackSolution(input.problemStatement, input.modelSolution, input.tutorFollowup),
				spendUsd,
				usedLlm: true,
			};
		}
		return { text: replyText, spendUsd, usedLlm: true };
	} catch {
		return {
			text: deterministicFallbackSolution(input.problemStatement, input.modelSolution, input.tutorFollowup),
			spendUsd: 0,
			usedLlm: false,
		};
	}
}
