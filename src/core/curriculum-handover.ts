/**
 * Deterministic `$0`-LLM Lesson -> Practice Pedagogical Handover (`Workstream 3 — Pillar 6`, `P-21`).
 *
 * Pure, browser-safe extractor distilling a curriculum unit's linked Lesson
 * sitting(s) — probe floor/ceiling, Plan Map progress, settled Lesson check
 * outcomes & misconceptions, worked-vs-fresh banked problem partitioning,
 * linked Sky stars, learner notes, and lesson recency — into a bounded
 * (`<= 1,800` chars) handover block honoring Practice's inactivity constraint.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { CurriculumProblem, CurriculumUnit } from "./contracts/curriculum.ts";
import { evaluatePlanCompletion, type PlanTree } from "./contracts/plan.ts";
import type { LhMessage } from "./native-message-constructors.ts";
import { pluginQuestionResultMatches } from "./native-message-scans.ts";
import { readPluginQuestionAnswer, readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { normalizeQuizType } from "./question-core.ts";

export const LESSON_HANDOVER_MAX_CHARS = 1_800;

export interface LessonHandoverChatInput {
	readonly chatId: string;
	readonly tree?: PlanTree;
	readonly messages: readonly LhMessage[];
	readonly updatedAt?: string;
}

export interface UnitLessonHandover {
	readonly lessonCount: number;
	readonly latestLessonChatId: string | null;
	readonly probeSummary: string | null;
	readonly probeStrands: readonly { readonly strand: string; readonly edge: string }[];
	readonly planProgress: {
		readonly totalNodes: number;
		readonly coveredCount: number;
		readonly complete: boolean;
		readonly coveredTitles: readonly string[];
		readonly unverifiedSinkTitles: readonly string[];
	} | null;
	readonly checkStats: {
		readonly passed: number;
		readonly missed: number;
		readonly unresolvedGaps: readonly string[];
	};
	readonly workedProblemLabels: readonly string[];
	readonly freshProblemRefs: readonly {
		readonly id: string;
		readonly label: string;
		readonly title: string;
		readonly difficulty: string | null;
		readonly usageHint?: CurriculumProblem["usageHint"];
	}[];
	readonly skyRefs: readonly { readonly id: string; readonly name: string }[];
	readonly learnerNotes: string | null;
	readonly lessonAgeMinutes: number | null;
}

export interface ExtractUnitLessonHandoverInput {
	readonly unit: CurriculumUnit;
	readonly lessonChats: readonly LessonHandoverChatInput[];
	readonly unitProblems?: readonly CurriculumProblem[];
	readonly skyNodeNames?: Readonly<Record<string, string>>;
	readonly nowMs?: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clampInline(text: string, maxChars: number): string {
	const cleaned = text.replace(/\s+/g, " ").trim();
	if (cleaned.length <= maxChars) return cleaned;
	return `${cleaned.slice(0, maxChars - 1)}…`;
}

function extractProbeSnapshot(messages: readonly LhMessage[]): {
	summary: string | null;
	strands: Array<{ strand: string; edge: string }>;
} {
	const errorIds = new Set<string>();
	for (const m of messages) {
		if (m.role === "toolResult" && m.toolName === "probe_done" && m.isError) {
			errorIds.add(m.toolCallId);
		}
	}
	let summary: string | null = null;
	let strands: Array<{ strand: string; edge: string }> = [];
	for (const m of messages) {
		if (m.role !== "assistant" || m.stopReason === "error" || m.stopReason === "aborted") continue;
		if (!Array.isArray(m.content)) continue;
		for (const block of m.content) {
			if (block.type !== "toolCall" || block.name !== "probe_done" || errorIds.has(block.id)) continue;
			const assessment = (block.arguments as { assessment?: unknown } | undefined)?.assessment;
			if (!isPlainRecord(assessment)) continue;
			if (typeof assessment.summary === "string" && assessment.summary.trim()) {
				summary = clampInline(assessment.summary, 220);
			}
			if (Array.isArray(assessment.strands)) {
				const parsed: Array<{ strand: string; edge: string }> = [];
				for (const item of assessment.strands) {
					if (!isPlainRecord(item)) continue;
					const strand = typeof item.strand === "string" ? item.strand.trim() : "";
					const edge =
						typeof item.assessment === "string"
							? item.assessment.trim()
							: typeof item.edge === "string"
								? item.edge.trim()
								: "";
					if (strand && edge) {
						parsed.push({ strand: clampInline(strand, 80), edge: clampInline(edge, 140) });
					}
					if (parsed.length >= 5) break;
				}
				if (parsed.length > 0) strands = parsed;
			}
		}
	}
	return { summary, strands };
}

function scanLessonCheckTally(messages: readonly LhMessage[]): {
	passed: number;
	missed: number;
	gaps: string[];
} {
	const explanationGrades = new Map<string, { passed: boolean; misconception: string | null }>();
	const gradeErrorIds = new Set<string>();
	for (const msg of messages) {
		if (msg.role === "toolResult" && msg.toolName === "record_explanation_grade" && msg.isError) {
			gradeErrorIds.add(msg.toolCallId);
		}
	}
	for (const msg of messages) {
		if (msg.role !== "assistant" || msg.stopReason === "error" || msg.stopReason === "aborted") continue;
		if (!Array.isArray(msg.content)) continue;
		for (const block of msg.content) {
			if (block.type !== "toolCall" || block.name !== "record_explanation_grade") continue;
			if (gradeErrorIds.has(block.id)) continue;
			const args = block.arguments as { toolCallId?: unknown; passed?: unknown; misconception?: unknown } | undefined;
			if (typeof args?.toolCallId === "string" && typeof args?.passed === "boolean") {
				const misc =
					typeof args.misconception === "string" && args.misconception.trim() ? args.misconception.trim() : null;
				explanationGrades.set(args.toolCallId, { passed: args.passed, misconception: misc });
			}
		}
	}

	let passed = 0;
	let missed = 0;
	const gaps: string[] = [];

	for (let mi = 0; mi < messages.length; mi++) {
		const message = messages[mi]!;
		if (message.role !== "assistant") continue;
		const assistant = message as AssistantMessage;
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		if (!Array.isArray(assistant.content)) continue;

		for (const [contentIndex, block] of assistant.content.entries()) {
			if (block.type !== "toolCall") continue;
			const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);

			if (annotation.status === "absent") {
				if (block.name !== "quiz" && block.name !== "explain") continue;
				const args = block.arguments as { type?: unknown; question?: unknown } | undefined;
				if (normalizeQuizType(args?.type) === "predict") continue;

				let matched: LhMessage | undefined;
				for (let ri = mi + 1; ri < messages.length; ri++) {
					const cand = messages[ri]!;
					if (cand.role === "toolResult" && !cand.isError && cand.toolCallId === block.id && cand.toolName === block.name) {
						matched = cand;
						break;
					}
				}
				if (!matched || matched.role !== "toolResult") continue;
				const details = isPlainRecord(matched.details) ? matched.details : undefined;
				if (details?.dismissed === true) continue;

				if (block.name === "quiz") {
					if (details?.correct === true && details.dontKnow !== true) {
						passed++;
					} else if (details?.correct === false || details?.dontKnow === true) {
						missed++;
						const qText = typeof args?.question === "string" ? clampInline(args.question, 120) : "";
						if (qText) gaps.push(`Missed check: ${qText}`);
					}
				} else {
					const explicitGrade = explanationGrades.get(block.id);
					if (explicitGrade) {
						if (explicitGrade.passed) passed++;
						else {
							missed++;
							if (explicitGrade.misconception) gaps.push(clampInline(explicitGrade.misconception, 140));
						}
					} else if (details?.dontKnow === true) {
						missed++;
						const qText = typeof args?.question === "string" ? clampInline(args.question, 120) : "";
						gaps.push(qText ? `Gap on recall: ${qText}` : "Signaled gap on free-recall check");
					}
				}
				continue;
			}

			if (annotation.status !== "posed" || annotation.snapshot.variant !== "teach") continue;
			const input = annotation.snapshot.input as { type?: unknown } | undefined;
			if (normalizeQuizType(input?.type) === "predict") continue;

			const occurrence = {
				messageId: message.id,
				contentIndex,
				toolCallId: block.id,
				toolName: block.name,
			};
			let matched: LhMessage | undefined;
			for (let ri = mi + 1; ri < messages.length; ri++) {
				if (pluginQuestionResultMatches(messages[ri]!, occurrence, annotation)) {
					matched = messages[ri]!;
					break;
				}
			}
			if (!matched || matched.role !== "toolResult") continue;
			const answer = readPluginQuestionAnswer(matched.details, annotation.snapshot);
			if (!answer?.grading || !("result" in answer.grading) || !isPlainRecord(answer.grading.result)) continue;
			const status = answer.grading.result.status;
			if (status === "passed") {
				passed++;
			} else if (status === "failed") {
				missed++;
				const summary =
					typeof answer.grading.result.summary === "string" && answer.grading.result.summary.trim()
						? clampInline(answer.grading.result.summary, 140)
						: `Failed ${block.name} check`;
				gaps.push(summary);
			}
		}
	}

	return { passed, missed, gaps };
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordBoundaryMatch(normalizedText: string, stem: string): boolean {
	if (!normalizedText || !stem) return false;
	const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(stem)}(?:$|[^a-z0-9])`);
	return re.test(normalizedText);
}

function extractProblemMatchStems(problem: CurriculumProblem): string[] {
	const stems = new Set<string>();
	const addCandidate = (raw: string | undefined): void => {
		if (!raw) return;
		const base = raw.trim().toLowerCase().replace(/\s+/g, " ");
		if (base.length >= 6) stems.add(base);
		// Strip leading author/source prefix (e.g. "Epstein: Falling Rocks" -> "falling rocks", "Morin: MCQ 1.1" -> "mcq 1.1")
		const noPrefix = base.replace(/^[^:]{2,32}:\s*/, "").trim();
		if (noPrefix.length >= 6) stems.add(noPrefix);
		// Strip trailing explanatory gloss (e.g. "Falling Rocks — why a boulder..." -> "falling rocks")
		const noGloss = noPrefix.replace(/\s+[—–-]\s+.*$/, "").trim();
		if (noGloss.length >= 6) stems.add(noGloss);
		const baseNoGloss = base.replace(/\s+[—–-]\s+.*$/, "").trim();
		if (baseNoGloss.length >= 6) stems.add(baseNoGloss);
	};
	addCandidate(problem.label);
	addCandidate(problem.title);
	return [...stems];
}

function assistantHasTeachingCheck(message: LhMessage): boolean {
	if (message.role !== "assistant") return false;
	const assistant = message as AssistantMessage;
	if (!Array.isArray(assistant.content)) return false;
	for (const [contentIndex, block] of assistant.content.entries()) {
		if (block.type !== "toolCall") continue;
		if (block.name === "quiz" || block.name === "explain" || block.name === "record_lesson_evidence") {
			return true;
		}
		const ann = readPluginQuestionMessageAnnotation(message, contentIndex);
		if (ann.status === "posed" && ann.snapshot.variant === "teach") return true;
	}
	return false;
}

function assistantCallsPlanningOrProbeBoundary(message: LhMessage): boolean {
	if (message.role !== "assistant") return false;
	const assistant = message as AssistantMessage;
	if (!Array.isArray(assistant.content)) return false;
	return assistant.content.some(
		(b) => b.type === "toolCall" && (b.name === "plan_init" || b.name === "probe_done"),
	);
}

function hasSubsequentLearnerReply(messages: readonly LhMessage[], fromIdx: number): boolean {
	for (let i = fromIdx + 1; i < messages.length; i++) {
		const m = messages[i]!;
		if (m.role === "user") return true;
		if (m.role === "toolResult" && !m.isError) {
			const details = isPlainRecord(m.details) ? m.details : undefined;
			if (details?.dismissed !== true) return true;
		}
	}
	return false;
}

/**
 * Pure, false-positive-free detector of banked curriculum problems worked in a
 * unit's surviving Lesson chat(s) (`AH-1`).
 *
 *  - **Pass 1 (Authoritative explicit tags):** Collects `curriculumProblemId` from
 *    settled (non-error, non-dismissed) `quiz`, `explain`, `record_lesson_evidence`,
 *    and plugin teach question calls.
 *  - **Pass 2 (Post-`plan_init` teaching-beat fallback):** Scans ONLY post-`plan_init`
 *    teaching turns (explicitly skipping the `plan_init` call & plan-presentation turn
 *    before learner acceptance) using normalized word-boundary core stems (`>= 6` chars,
 *    stripping leading `Author:` prefix and trailing `— gloss`).
 */
export function detectLessonWorkedProblemIds(
	lessonChats: readonly LessonHandoverChatInput[],
	unitProblems: readonly CurriculumProblem[],
): Set<string> {
	const workedIds = new Set<string>();
	if (lessonChats.length === 0 || unitProblems.length === 0) return workedIds;

	const validProblemIds = new Set(unitProblems.map((p) => p.id));
	const teachingBeatChunks: string[] = [];

	for (const chat of lessonChats) {
		const messages = chat.messages;

		// Pass 1: Authoritative explicit `curriculumProblemId` on settled checks & `record_lesson_evidence`.
		for (let mi = 0; mi < messages.length; mi++) {
			const message = messages[mi]!;
			if (message.role !== "assistant") continue;
			const assistant = message as AssistantMessage;
			if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
			if (!Array.isArray(assistant.content)) continue;

			for (const [contentIndex, block] of assistant.content.entries()) {
				if (block.type !== "toolCall") continue;
				const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);

				if (annotation.status === "absent") {
					if (block.name !== "quiz" && block.name !== "explain" && block.name !== "record_lesson_evidence") {
						continue;
					}
					const args = block.arguments as { curriculumProblemId?: unknown } | undefined;
					const rawPid = typeof args?.curriculumProblemId === "string" ? args.curriculumProblemId.trim() : "";
					if (!rawPid || !validProblemIds.has(rawPid)) continue;

					for (let ri = mi + 1; ri < messages.length; ri++) {
						const cand = messages[ri]!;
						if (cand.role !== "toolResult" || cand.toolCallId !== block.id || cand.toolName !== block.name) {
							continue;
						}
						if (cand.isError) break;
						const det = isPlainRecord(cand.details) ? cand.details : undefined;
						if (block.name === "record_lesson_evidence") {
							if (det?.ok !== false) workedIds.add(rawPid);
						} else if (det?.dismissed !== true) {
							workedIds.add(rawPid);
						}
						break;
					}
					continue;
				}

				if (annotation.status !== "posed" || annotation.snapshot.variant !== "teach") continue;
				const input = annotation.snapshot.input as { curriculumProblemId?: unknown } | undefined;
				const rawPid = typeof input?.curriculumProblemId === "string" ? input.curriculumProblemId.trim() : "";
				if (!rawPid || !validProblemIds.has(rawPid)) continue;

				const occurrence = {
					messageId: message.id,
					contentIndex,
					toolCallId: block.id,
					toolName: block.name,
				};
				for (let ri = mi + 1; ri < messages.length; ri++) {
					const cand = messages[ri]!;
					if (!pluginQuestionResultMatches(cand, occurrence, annotation)) continue;
					if (cand.role === "toolResult" && !cand.isError) {
						const det = isPlainRecord(cand.details) ? cand.details : undefined;
						if (det?.dismissed !== true) workedIds.add(rawPid);
					}
					break;
				}
			}
		}

		// Pass 2: Post-`plan_init` teaching-beat corpus (never scanning `plan_init` or its overview presentation turn).
		// Scan FORWARD to the FIRST clean `plan_init` so mid-lesson `plan_init` rewrites never erase earlier worked problems.
		let planInitResultIdx = -1;
		for (let i = 0; i < messages.length; i++) {
			const m = messages[i]!;
			if (
				m.role === "toolResult" &&
				m.toolName === "plan_init" &&
				!m.isError &&
				!(isPlainRecord(m.details) && m.details.ok === false)
			) {
				planInitResultIdx = i;
				break;
			}
		}

		let startIdx = 0;
		let seenPostPlanLearnerMessage = false;
		if (planInitResultIdx >= 0) {
			startIdx = planInitResultIdx + 1;
		} else {
			// Legacy / synthetic fixtures without a `plan_init` toolResult: start strictly after the first clean `probe_done`.
			let probeDoneResultIdx = -1;
			for (let i = 0; i < messages.length; i++) {
				const m = messages[i]!;
				if (
					m.role === "toolResult" &&
					m.toolName === "probe_done" &&
					!m.isError &&
					!(isPlainRecord(m.details) && m.details.ok === false)
				) {
					probeDoneResultIdx = i;
					break;
				}
			}
			if (probeDoneResultIdx >= 0) {
				startIdx = probeDoneResultIdx + 1;
				seenPostPlanLearnerMessage = true;
			}
		}

		for (let i = startIdx; i < messages.length; i++) {
			const m = messages[i]!;
			if (m.role === "user") {
				seenPostPlanLearnerMessage = true;
				continue;
			}
			if (m.role !== "assistant") continue;
			const assistant = m as AssistantMessage;
			if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
			if (assistantCallsPlanningOrProbeBoundary(m)) continue;

			const posesCheck = assistantHasTeachingCheck(m);
			// Skip the `plan_init` presentation assistant turn itself (no check, before learner replies to plan).
			if (planInitResultIdx >= 0 && !posesCheck && !seenPostPlanLearnerMessage) continue;
			if (!posesCheck && !hasSubsequentLearnerReply(messages, i)) continue;

			for (const b of assistant.content) {
				if (b.type === "text" && b.text) {
					teachingBeatChunks.push(b.text);
				} else if (b.type === "toolCall") {
					if (
						b.name === "quiz" ||
						b.name === "explain" ||
						b.name === "record_lesson_evidence" ||
						b.name === "coding_question"
					) {
						const args = (b.arguments ?? {}) as Record<string, unknown>;
						for (const field of ["question", "details", "evidenceSummary"] as const) {
							if (typeof args[field] === "string" && args[field].trim()) {
								teachingBeatChunks.push(args[field]);
							}
						}
					}
				}
			}
		}
	}

	const normalizedCorpus = teachingBeatChunks.join("\n").toLowerCase().replace(/\s+/g, " ");
	if (normalizedCorpus) {
		for (const p of unitProblems) {
			if (workedIds.has(p.id)) continue;
			const stems = extractProblemMatchStems(p);
			if (stems.some((stem) => hasWordBoundaryMatch(normalizedCorpus, stem))) {
				workedIds.add(p.id);
			}
		}
	}

	return workedIds;
}

export function extractUnitLessonHandover(input: ExtractUnitLessonHandoverInput): UnitLessonHandover {
	const { unit, lessonChats, unitProblems = [], skyNodeNames, nowMs = Date.now() } = input;
	if (lessonChats.length === 0) {
		return {
			lessonCount: 0,
			latestLessonChatId: null,
			probeSummary: null,
			probeStrands: [],
			planProgress: null,
			checkStats: { passed: 0, missed: 0, unresolvedGaps: [] },
			workedProblemLabels: [],
			freshProblemRefs: [],
			skyRefs: [],
			learnerNotes: unit.learnerNotes.trim() || null,
			lessonAgeMinutes: null,
		};
	}

	// Sort lessons oldest -> newest by updatedAt so latest wins cleanly.
	const sorted = [...lessonChats].sort((a, b) => (a.updatedAt ?? "").localeCompare(b.updatedAt ?? ""));
	const latest = sorted[sorted.length - 1]!;

	// 1. Latest probe_done assessment
	let probeSummary: string | null = null;
	let probeStrands: Array<{ strand: string; edge: string }> = [];
	for (const chat of sorted) {
		const snap = extractProbeSnapshot(chat.messages);
		if (snap.summary) probeSummary = snap.summary;
		if (snap.strands.length > 0) probeStrands = snap.strands;
	}

	// 2. Plan Map progress from the newest lesson carrying a PlanTree
	let planProgress: UnitLessonHandover["planProgress"] = null;
	for (let i = sorted.length - 1; i >= 0; i--) {
		const chat = sorted[i]!;
		if (!chat.tree || chat.tree.nodes.length === 0) continue;
		const completion = evaluatePlanCompletion(chat.tree, chat.messages);
		const titleById = new Map(chat.tree.nodes.map((n) => [n.id, n.title]));
		planProgress = {
			totalNodes: completion.totalNodes,
			coveredCount: completion.coveredNodeIds.length,
			complete: completion.complete,
			coveredTitles: completion.coveredNodeIds.map((id) => titleById.get(id) ?? id),
			unverifiedSinkTitles: completion.unverifiedSinkNodeIds.map((id) => titleById.get(id) ?? id),
		};
		break;
	}

	// 3. Aggregate Lesson check stats + unresolved gaps
	let totalPassed = 0;
	let totalMissed = 0;
	const gapSet = new Set<string>();
	for (const chat of sorted) {
		const tally = scanLessonCheckTally(chat.messages);
		totalPassed += tally.passed;
		totalMissed += tally.missed;
		for (const g of tally.gaps) gapSet.add(g);
	}
	for (const o of unit.objectives) {
		if (o.status === "gap" && o.misconception?.trim()) {
			gapSet.add(clampInline(o.misconception, 140));
		}
	}
	for (const m of unit.diagnosticState?.misconceptions ?? []) {
		if (m.trim()) gapSet.add(clampInline(m, 140));
	}

	// 4. Worked vs. fresh banked problem partition (anti-parroting)
	const detectedWorkedIds = detectLessonWorkedProblemIds(sorted, unitProblems);
	const workedProblemLabels: string[] = [];
	const freshNonLesson: Array<{
		id: string;
		label: string;
		title: string;
		difficulty: string | null;
		usageHint: CurriculumProblem["usageHint"];
	}> = [];
	const freshLesson: Array<{
		id: string;
		label: string;
		title: string;
		difficulty: string | null;
		usageHint: CurriculumProblem["usageHint"];
	}> = [];
	const orderedProblems = [...unitProblems].sort(
		(a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id),
	);
	for (const p of orderedProblems) {
		const display = p.label ? `[${p.id}] ${p.label} — ${p.title}` : `[${p.id}] ${p.title}`;
		if (p.usedInLesson || detectedWorkedIds.has(p.id)) {
			workedProblemLabels.push(display);
		} else if (p.solvedCleanCount === 0) {
			const entry = {
				id: p.id,
				label: p.label,
				title: p.title,
				difficulty: p.difficulty,
				usageHint: p.usageHint,
			};
			if (p.usageHint !== "lesson") freshNonLesson.push(entry);
			else freshLesson.push(entry);
		}
	}
	const freshProblemRefs = [...freshNonLesson, ...freshLesson];

	// 5. Linked Sky stars
	const skyRefs = unit.skyNodeIds.slice(0, 10).map((id) => ({
		id,
		name: skyNodeNames?.[id] ?? id,
	}));

	// 6. Lesson recency for Practice's inactivity constraint
	let lessonAgeMinutes: number | null = null;
	if (latest.updatedAt) {
		const ts = Date.parse(latest.updatedAt);
		if (Number.isFinite(ts)) {
			lessonAgeMinutes = Math.max(0, Math.round((nowMs - ts) / 60_000));
		}
	}

	return {
		lessonCount: sorted.length,
		latestLessonChatId: latest.chatId,
		probeSummary,
		probeStrands,
		planProgress,
		checkStats: {
			passed: totalPassed,
			missed: totalMissed,
			unresolvedGaps: [...gapSet].slice(0, 5),
		},
		workedProblemLabels,
		freshProblemRefs,
		skyRefs,
		learnerNotes: unit.learnerNotes.trim() || null,
		lessonAgeMinutes,
	};
}

/**
 * Format a `UnitLessonHandover` into a bounded (`<= 1,800` chars) context block
 * for Unit Practice & Skip Challenge sittings.
 */
export function formatLessonHandoverForContext(handover: UnitLessonHandover): string {
	if (handover.lessonCount === 0) return "";

	const lines: string[] = [
		`[Prior Lesson Handover] (${handover.lessonCount} linked lesson sitting${handover.lessonCount === 1 ? "" : "s"}${handover.latestLessonChatId ? `, latest: [chat:${handover.latestLessonChatId}]` : ""})`,
	];

	if (handover.planProgress) {
		const pp = handover.planProgress;
		const statusStr = pp.complete
			? "complete"
			: pp.unverifiedSinkTitles.length > 0
				? `unverified sinks: ${pp.unverifiedSinkTitles.join(", ")}`
				: "in progress";
		lines.push(`- Lesson Plan Map: ${pp.coveredCount}/${pp.totalNodes} nodes covered (${statusStr}).`);
	}

	if (handover.probeSummary) {
		lines.push(`- Probe baseline: ${handover.probeSummary}`);
	}
	if (handover.probeStrands.length > 0) {
		for (const s of handover.probeStrands.slice(0, 4)) {
			lines.push(`  - Strand "${s.strand}": ${s.edge}`);
		}
	}

	if (handover.checkStats.passed > 0 || handover.checkStats.missed > 0 || handover.checkStats.unresolvedGaps.length > 0) {
		lines.push(
			`- Lesson checks: ${handover.checkStats.passed} passed, ${handover.checkStats.missed} missed.`,
		);
		for (const gap of handover.checkStats.unresolvedGaps.slice(0, 4)) {
			lines.push(`  - Gap / miss: ${gap}`);
		}
	}

	if (handover.workedProblemLabels.length > 0) {
		lines.push(
			`- Already worked in Lesson (DO NOT re-ask verbatim): ${handover.workedProblemLabels.slice(0, 8).join("; ")}${handover.workedProblemLabels.length > 8 ? ` (+${handover.workedProblemLabels.length - 8} more)` : ""}`,
		);
	}
	if (handover.freshProblemRefs.length > 0) {
		const formatted = handover.freshProblemRefs
			.slice(0, 8)
			.map((p) => {
				const head = p.label ? `${p.label} — ${p.title}` : p.title;
				const tags: string[] = [];
				if (p.difficulty) tags.push(p.difficulty);
				if (p.usageHint === "lesson") tags.push("unworked lesson puzzle");
				return `[${p.id}] ${head}${tags.length ? ` (${tags.join(", ")})` : ""}`;
			})
			.join("; ");
		lines.push(
			`- Fresh banked problems for Practice (prioritize these or novel transfer surfaces): ${formatted}${handover.freshProblemRefs.length > 8 ? ` (+${handover.freshProblemRefs.length - 8} more)` : ""}`,
		);
	}

	if (handover.lessonAgeMinutes !== null && handover.lessonAgeMinutes < 30) {
		lines.push(
			`- Inactivity constraint: Lesson ended ${handover.lessonAgeMinutes} min ago (concepts are still semi-active) — lean toward discrimination, reverse, or premise-probe variations rather than fresh recall of Lesson examples.`,
		);
	}

	if (handover.skyRefs.length > 0) {
		lines.push(
			`- Linked Sky stars: ${handover.skyRefs.map((s) => `${s.name} (id: ${s.id}; cite: [sky:${s.id}])`).join(", ")}`,
		);
	}

	if (handover.learnerNotes) {
		lines.push(`- Learner's own notes: ${clampInline(handover.learnerNotes, 220)}`);
	}

	const joined = lines.join("\n");
	if (joined.length <= LESSON_HANDOVER_MAX_CHARS) return joined;

	const suffix = "\n… (use session_evidence or curriculum_inspect for full Lesson history)";
	const budget = LESSON_HANDOVER_MAX_CHARS - suffix.length;
	const kept: string[] = [];
	let used = 0;
	for (const line of lines) {
		const sep = kept.length > 0 ? 1 : 0;
		if (used + sep + line.length <= budget) {
			kept.push(line);
			used += sep + line.length;
		} else {
			break;
		}
	}
	return `${kept.join("\n")}${suffix}`;
}
