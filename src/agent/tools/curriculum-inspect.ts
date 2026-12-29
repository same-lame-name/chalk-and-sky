/**
 * Read-only `curriculum_inspect` tool (`Stage B-1`, split `W-04`).
 *
 * Pure agent-layer module (zero imports from `src/server` or `src/store`).
 * Enforces Ruling O-1 strict `curricula.spacedRevisits` opt-in for timed `revisitDueAt`
 * while always surfacing structural prerequisite gap flags (`revisitFlaggedReason`).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type {
	CurriculumSessionRole,
	CurriculumSnapshot,
	CurriculumSourceAnchor,
} from "../../core/contracts/curriculum.ts";
import {
	computeCurriculumFolioLayout,
	computeUnitDisplayCoords,
	isUnitRevisitDue,
	resolveUnitReference,
} from "../../core/curriculum-layout.ts";
import { invalidInputResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";
import { curriculumInspectInputSchema } from "./curriculum-schemas.ts";

function textToolResult<T>(text: string, details: T) {
	return {
		content: [{ type: "text" as const, text }],
		details,
	};
}

export interface UnitSessionInspectSummary {
	readonly chatId: string;
	readonly role: CurriculumSessionRole;
	readonly chatTitle: string;
	readonly updatedAt: string;
	readonly messageCount: number;
	readonly lessonPlan?: {
		readonly phase: "probe" | "plan" | "teach";
		readonly totalNodes: number;
		readonly coveredCount: number;
		readonly currentNodeTitle: string | null;
		readonly complete: boolean;
		readonly unverifiedSinkTitles: readonly string[];
		readonly checksPassed: number;
		readonly checksMissed: number;
	};
	readonly practiceSummary?: {
		readonly concludedCount: number;
		readonly cleanSolves: number;
		readonly hintedSolves: number;
		readonly misses: number;
	};
}

export interface SkyNodeEvidenceSummaryView {
	readonly practiceCount: number;
	readonly cleanSolves: number;
	readonly hintedSolves: number;
	readonly misses: number;
	readonly recentMisconception?: string | null;
	readonly lessonCheckCount?: number;
	readonly lessonChecksPassed?: number;
	readonly lessonChecksMissed?: number;
	readonly recentLessonGap?: string | null;
}

export interface CurriculumSourceMetaInspectSummary {
	readonly compileStatus?: string;
	readonly extractedProblemCount?: number;
	readonly transcribedPageCount?: number;
}

export interface CurriculumInspectContext {
	readonly curriculumId?: string;
	readonly getSnapshot: () => CurriculumSnapshot | null;
	readonly getUnitSessionSummaries?: (unitId: string) => readonly UnitSessionInspectSummary[];
	readonly getSkyEvidenceSummaries?: (nodeIds: readonly string[]) => ReadonlyMap<string, SkyNodeEvidenceSummaryView>;
	readonly getSourceMetaSummaries?: (sourceIds: readonly string[]) => ReadonlyMap<string, CurriculumSourceMetaInspectSummary>;
	readonly spacedRevisitsEnabled?: () => boolean;
}

function formatInspectAnchor(a: CurriculumSourceAnchor): string {
	const suffix =
		a.pageStart !== undefined
			? a.pageEnd && a.pageEnd !== a.pageStart
				? `#p${a.pageStart}-${a.pageEnd}`
				: `#p${a.pageStart}`
			: a.chunkStart !== undefined
				? `#c${a.chunkStart}`
				: "";
	const bits: string[] = [];
	if (a.filePath) bits.push(a.filePath);
	if (a.sectionId) bits.push(`sec:${a.sectionId}`);
	if (a.section) bits.push(a.section);
	if (a.pageStart !== undefined) {
		bits.push(a.pageEnd && a.pageEnd !== a.pageStart ? `pp. ${a.pageStart}-${a.pageEnd}` : `p. ${a.pageStart}`);
	}
	if (a.chunkStart !== undefined) {
		bits.push(
			a.chunkEnd !== undefined && a.chunkEnd !== a.chunkStart
				? `chunks ${a.chunkStart}-${a.chunkEnd}`
				: `chunk ${a.chunkStart}`,
		);
	}
	if (a.lineStart !== undefined) {
		bits.push(
			a.lineEnd !== undefined && a.lineEnd !== a.lineStart
				? `lines ${a.lineStart}-${a.lineEnd}`
				: `line ${a.lineStart}`,
		);
	}
	if (a.kind) bits.push(`[${a.kind}]`);
	return `[source:${a.sourceId}${suffix}]${bits.length ? ` ${bits.join(", ")}` : ""}${a.note ? ` — ${a.note}` : ""}`;
}

function formatCurriculumProblemLedger(
	problemsByUnit: CurriculumSnapshot["problemsByUnit"],
	sources: CurriculumSnapshot["sources"],
	metaMap?: ReadonlyMap<string, CurriculumSourceMetaInspectSummary>,
): string | null {
	const allProblems = Object.values(problemsByUnit ?? {}).flat();
	const totalBanked = allProblems.length;
	const totalWorked = allProblems.filter((p) => p.usedInLesson).length;
	const totalSolvedCold = allProblems.filter((p) => p.solvedCleanCount > 0).length;
	let totalExtracted = 0;
	let readySources = 0;
	for (const att of sources) {
		const meta = metaMap?.get(att.source.id);
		const count = meta?.extractedProblemCount ?? att.dossier?.extractedProblemCount ?? 0;
		const status = meta?.compileStatus ?? att.dossier?.compileStatus;
		totalExtracted += count;
		if (status === "ready") readySources++;
	}
	if (totalBanked === 0 && totalExtracted === 0) return null;
	return `Curriculum problems: ${totalBanked} banked (${totalWorked} worked in lesson · ${totalSolvedCold} solved cold) · Compiled source index: ${totalExtracted} extracted across ${readySources}/${sources.length} sources`;
}

function formatCompactSessionBadge(summaries: readonly UnitSessionInspectSummary[]): string {
	if (summaries.length === 0) return "";
	const parts: string[] = [];
	const latestLesson = summaries.find((s) => s.role === "lesson");
	if (latestLesson?.lessonPlan && latestLesson.lessonPlan.totalNodes > 0) {
		const lp = latestLesson.lessonPlan;
		parts.push(`Lesson plan ${lp.coveredCount}/${lp.totalNodes} nodes${lp.complete ? " (complete)" : ""}`);
	}
	const latestPractice = summaries.find((s) => s.role === "practice" || s.role === "skip_challenge");
	if (latestPractice?.practiceSummary && latestPractice.practiceSummary.concludedCount > 0) {
		const ps = latestPractice.practiceSummary;
		parts.push(`Practice ${ps.concludedCount} concluded (${ps.cleanSolves} clean)`);
	}
	return parts.length > 0 ? ` · ${parts.join("; ")}` : "";
}

/** Map legacy `unitSlug` wire alias silently into `unitRef` before TypeBox validation (`W-03`). */
function prepareCurriculumInspectArgs(args: unknown): unknown {
	const healed = healEncodedArguments(args, curriculumInspectInputSchema);
	if (!healed || typeof healed !== "object" || Array.isArray(healed)) return healed;
	const rec = healed as Record<string, unknown>;
	if (typeof rec.unitSlug === "string") {
		const next: Record<string, unknown> = { ...rec };
		if (!next.unitRef && rec.unitSlug.trim().length > 0) {
			next.unitRef = rec.unitSlug.trim();
		}
		delete next.unitSlug;
		return next;
	}
	return healed;
}

export function createCurriculumInspectTool(
	ctx: CurriculumInspectContext,
): AgentTool<typeof curriculumInspectInputSchema> {
	return {
		name: "curriculum_inspect",
		label: "Inspect path state",
		description:
			"Read live curriculum state: currentRevision (check before retrying stale curriculum_patch), chapters, UI step codes ([3.1]), live Lesson/Practice progress, notes, anchors, spine, banked problems, objectives, gaps, Sky stars, and sources.",
		parameters: curriculumInspectInputSchema,
		prepareArguments: (args: unknown) => prepareCurriculumInspectArgs(args) as never,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const snap = ctx.getSnapshot();
			if (!snap) return invalidInputResult("curriculum_inspect", ["Curriculum no longer exists."]);
			const scope = input.scope ?? "overview";
			const { curriculum, units, sessions, sources, skyNodeNames, problemsByUnit } = snap;
			const byId = new Map(units.map((u) => [u.id, u]));
			const coords = computeUnitDisplayCoords(curriculum.milestones, units);
			const layout = computeCurriculumFolioLayout({ milestones: curriculum.milestones, units });
			const sessionsByUnit = new Map<string, number>();
			for (const s of sessions) sessionsByUnit.set(s.unitId, (sessionsByUnit.get(s.unitId) ?? 0) + 1);
			const spacedOn = ctx.spacedRevisitsEnabled?.() ?? false;
			const nowMs = Date.now();

			if (scope === "unit") {
				const rawRef =
					input.unitRef?.trim() ||
					((input as { unitSlug?: string }).unitSlug?.trim() ?? "");
				if (!rawRef) {
					const known = units
						.map((u) => {
							const c = coords.get(u.id);
							return c ? `[${c.stepCode}] ${u.slug}` : u.slug;
						})
						.join(", ");
					return invalidInputResult("curriculum_inspect", [
						`scope 'unit' requires unitRef (e.g. '3.1', 'III.1', or slug). Known steps: ${known || "(none)"}`,
					]);
				}
				const resolved = resolveUnitReference(rawRef, curriculum.milestones, units);
				if (!resolved.ok) {
					if (resolved.reason === "ambiguous") {
						const opts = resolved.candidates
							.map((c) => `[${c.coord.stepCode}] ${c.unit.slug} — "${c.unit.title}"`)
							.join("; ");
						return invalidInputResult("curriculum_inspect", [
							`Ambiguous step reference "${rawRef}". Matches: ${opts}. Pass the exact step number (e.g. "${resolved.candidates[0]!.coord.stepCode}") or slug.`,
						]);
					}
					const known = units
						.map((u) => {
							const c = coords.get(u.id);
							return c ? `[${c.stepCode}] ${u.slug}` : u.slug;
						})
						.join(", ");
					return invalidInputResult("curriculum_inspect", [
						`Unknown step "${rawRef}". Known steps: ${known || "(none)"}`,
					]);
				}

				const { unit, coord } = resolved;
				const prereqLabels = unit.prereqIds.map((pid) => {
					const p = byId.get(pid);
					if (!p) return pid;
					const pc = coords.get(p.id);
					return pc ? `[${pc.stepCode}] ${p.slug}` : p.slug;
				});
				const unitProblems = problemsByUnit?.[unit.id] ?? [];
				const skyEvidence =
					unit.skyNodeIds.length > 0 && ctx.getSkyEvidenceSummaries
						? ctx.getSkyEvidenceSummaries(unit.skyNodeIds)
						: new Map<string, SkyNodeEvidenceSummaryView>();
				const sessionSummaries = ctx.getUnitSessionSummaries?.(unit.id);
				const unitSessions = sessions.filter((s) => s.unitId === unit.id);

				// Ruling O-1: Always surface structural FLAG; surface timed due date ONLY when spacedRevisits opt-in is true.
				const revisitParts: string[] = [];
				if (unit.revisitFlaggedReason) revisitParts.push(`FLAG: ${unit.revisitFlaggedReason}`);
				if (
					spacedOn &&
					isUnitRevisitDue({ revisitFlaggedReason: null, revisitDueAt: unit.revisitDueAt }, true, nowMs)
				) {
					revisitParts.push(`due ${unit.revisitDueAt} (stage ${unit.revisitStage})`);
				}

				const lines: string[] = [
					`[${coord.stepCode}] Unit "${unit.title}" (slug: ${unit.slug}, id: ${unit.id}, Chapter ${coord.chapterRoman}: ${coord.chapterTitle})`,
					`Status: ${unit.status} | Curriculum: ${curriculum.status} (rev ${curriculum.currentRevision})${revisitParts.length ? ` | Revisit: ${revisitParts.join("; ")}` : ""}`,
				];
				if (unit.summary) lines.push(`Summary: ${unit.summary}`);
				if (prereqLabels.length) lines.push(`Prerequisites: ${prereqLabels.join(", ")}`);
				if (unit.learnerNotes.trim()) lines.push(`Learner notes: ${unit.learnerNotes.trim()}`);

				if (unit.pedagogicalSpine) {
					const sp = unit.pedagogicalSpine;
					const spLines: string[] = [];
					if (sp.authorLens) spLines.push(`  - Author lens: ${sp.authorLens}`);
					if (sp.notationConventions) spLines.push(`  - Notation: ${sp.notationConventions}`);
					if (sp.keyDerivations?.length) spLines.push(`  - Key derivations: ${sp.keyDerivations.join("; ")}`);
					if (sp.commonPitfalls?.length) spLines.push(`  - Common pitfalls: ${sp.commonPitfalls.join("; ")}`);
					if (sp.teachingNotes) spLines.push(`  - Teaching notes: ${sp.teachingNotes}`);
					if (spLines.length > 0) lines.push("Pedagogical spine:", ...spLines);
				}

				if (unit.sourceAnchors && unit.sourceAnchors.length > 0) {
					lines.push(
						`Source anchors (${unit.sourceAnchors.length}):`,
						...unit.sourceAnchors.map((a) => `  - ${formatInspectAnchor(a)}`),
					);
				}

				lines.push(
					`Objectives (${unit.objectives.length}):`,
					...unit.objectives.map((o) => {
						const extras: string[] = [];
						if (o.evidence) extras.push(`evidence: ${o.evidence}`);
						if (o.misconception) extras.push(`misconception: ${o.misconception}`);
						if (o.lastAssessedAt) extras.push(`assessed: ${o.lastAssessedAt}`);
						return `  - [${o.id}] (${o.status}) ${o.text}${extras.length ? ` — ${extras.join(" | ")}` : ""}`;
					}),
				);

				if (unit.diagnosticState) {
					const ds = unit.diagnosticState;
					const diagBits: string[] = [];
					if (ds.lastOutcome) diagBits.push(`lastOutcome: ${ds.lastOutcome}`);
					if (ds.lastAssessedAt) diagBits.push(`lastAssessedAt: ${ds.lastAssessedAt}`);
					if (ds.weakObjectiveIds?.length) diagBits.push(`weakObjectiveIds: ${ds.weakObjectiveIds.join(", ")}`);
					if (ds.misconceptions?.length) diagBits.push(`misconceptions: ${ds.misconceptions.join("; ")}`);
					if (diagBits.length > 0) lines.push(`Diagnostic state: ${diagBits.join(" | ")}`);
				}

				if (unitProblems.length > 0) {
					const workedInLesson = unitProblems.filter((p) => p.usedInLesson).length;
					const solvedCold = unitProblems.filter((p) => p.solvedCleanCount > 0).length;
					const freshBanked = unitProblems.filter((p) => !p.usedInLesson && p.solvedCleanCount === 0).length;
					const corpusBound = unitProblems.filter((p) => Boolean(p.corpusProblemId)).length;
					lines.push(
						`Problems: ${unitProblems.length} banked (${workedInLesson} worked in lesson · ${solvedCold} solved cold · ${freshBanked} fresh for practice${corpusBound > 0 ? ` · ${corpusBound} corpus-bound` : ""})`,
						`Banked problems (${unitProblems.length}):`,
						...unitProblems.map((p) => {
							const head = p.label ? `${p.label} — ${p.title}` : p.title;
							const flags: string[] = [p.usageHint];
							if (p.difficulty) flags.push(p.difficulty);
							if (p.usedInLesson) flags.push("used in lesson");
							if (p.solvedCleanCount > 0) flags.push(`${p.solvedCleanCount} clean solves`);
							else if (p.attemptsCount > 0) flags.push(`${p.attemptsCount} attempts (${p.lastOutcome ?? "in progress"})`);
							return `  - [${p.id}] ${head} [${flags.join(", ")}]`;
						}),
					);
				}

				if (unit.skyNodeIds.length > 0) {
					lines.push(
						`Linked Sky stars (${unit.skyNodeIds.length}):`,
						...unit.skyNodeIds.map((nid) => {
							const name = skyNodeNames?.[nid];
							const ev = skyEvidence.get(nid);
							let mastery = "";
							if (ev && ev.practiceCount > 0) {
								const lessonSuffix =
									ev.lessonCheckCount && ev.lessonCheckCount > 0
										? ` · lesson checks ${ev.lessonChecksPassed ?? 0}/${ev.lessonCheckCount} passed`
										: "";
								const gapSuffix = ev.recentMisconception
									? `; active practice gap: ${ev.recentMisconception}`
									: ev.recentLessonGap
										? `; lesson gap: ${ev.recentLessonGap}`
										: "";
								mastery = ` — mastery: practiced ${ev.practiceCount}x (${ev.cleanSolves} clean${ev.hintedSolves ? `, ${ev.hintedSolves} hinted` : ""}${ev.misses ? `, ${ev.misses} missed` : ""}${gapSuffix})${lessonSuffix}`;
							} else if (ev && ev.lessonCheckCount && ev.lessonCheckCount > 0) {
								const gapSuffix = ev.recentLessonGap ? ` · lesson gap: ${ev.recentLessonGap}` : "";
								mastery = ` — mastery: not yet practiced cold · lesson checks ${ev.lessonChecksPassed ?? 0}/${ev.lessonCheckCount} passed${gapSuffix}`;
							}
							return `  - [sky:${nid}]${name ? ` ${name}` : ""}${mastery}`;
						}),
					);
				}

				if (sessionSummaries && sessionSummaries.length > 0) {
					lines.push(
						`Linked sessions & live progress (${sessionSummaries.length}):`,
						...sessionSummaries.map((s) => {
							if (s.lessonPlan) {
								const lp = s.lessonPlan;
								const planBits =
									lp.totalNodes > 0
										? `Plan Map ${lp.coveredCount}/${lp.totalNodes} covered${lp.currentNodeTitle ? ` (current: "${lp.currentNodeTitle}"` : " ("}${lp.unverifiedSinkTitles.length > 0 ? `, unverified sinks: "${lp.unverifiedSinkTitles.join('", "')}"` : lp.complete ? ", complete" : ""})`
										: "no plan map yet";
								const checkBits =
									lp.checksPassed > 0 || lp.checksMissed > 0
										? `, checks: ${lp.checksPassed} passed / ${lp.checksMissed} missed`
										: "";
								return `  - [chat:${s.chatId}] (${s.role}) ${s.chatTitle} — phase: ${lp.phase}, ${planBits}${checkBits}`;
							}
							if (s.practiceSummary) {
								const ps = s.practiceSummary;
								return `  - [chat:${s.chatId}] (${s.role}) ${s.chatTitle} — ${ps.concludedCount} concluded (${ps.cleanSolves} clean, ${ps.hintedSolves} hinted, ${ps.misses} missed)`;
							}
							return `  - [chat:${s.chatId}] (${s.role}) ${s.chatTitle} (${s.messageCount} messages)`;
						}),
					);
				} else if (unitSessions.length > 0) {
					lines.push(
						`Linked sessions (${unitSessions.length}):`,
						...unitSessions.map((s) => `  - [chat:${s.chatId}] (${s.role}) ${s.chatTitle ?? s.chatId}`),
					);
				} else {
					lines.push("Linked sessions: none");
				}

				return textToolResult(lines.join("\n"), {
					curriculumId: curriculum.id,
					currentRevision: curriculum.currentRevision,
					unitId: unit.id,
					slug: unit.slug,
					stepCode: coord.stepCode,
					romanCode: coord.romanCode,
				});
			}

			if (scope === "sources") {
				const metaMap = ctx.getSourceMetaSummaries?.(sources.map((att) => att.source.id));
				const lines = [
					`Curriculum "${curriculum.title}" (${curriculum.status}, revision ${curriculum.currentRevision})`,
					sources.length === 0
						? "Attached materials: none."
						: `Attached materials (${sources.length}):\n` +
							sources
								.map((att) => {
									const s = att.source;
									const meta = metaMap?.get(s.id);
									const bits: string[] = [s.format];
									if (s.pageCount) bits.push(`${s.pageCount} pp.`);
									if (s.sourceMeta?.fileCount) bits.push(`${s.sourceMeta.fileCount} files`);
									bits.push(`mode: ${att.contextMode}`);
									if (meta?.compileStatus && meta.compileStatus !== "not_needed") {
										bits.push(`index: ${meta.compileStatus}`);
									}
									if (meta?.extractedProblemCount && meta.extractedProblemCount > 0) {
										bits.push(`${meta.extractedProblemCount} extracted problems`);
									}
									const transcribed = meta?.transcribedPageCount ?? s.sourceMeta?.transcribedPageCount ?? 0;
									if (transcribed > 0) bits.push(`${transcribed} visual pp. transcribed`);
									if (att.pathMissing) bits.push("local file missing");
									return `- [source:${s.id}] ${s.title} (${bits.join(", ")})`;
								})
								.join("\n"),
				];
				return textToolResult(lines.join("\n"), {
					curriculumId: curriculum.id,
					currentRevision: curriculum.currentRevision,
					sourceCount: sources.length,
				});
			}

			if (scope === "progress") {
				const metaMap = ctx.getSourceMetaSummaries?.(sources.map((att) => att.source.id));
				const ledgerLine = formatCurriculumProblemLedger(problemsByUnit, sources, metaMap);
				const lines = [
					`Curriculum "${curriculum.title}" (${curriculum.status}, revision ${curriculum.currentRevision})`,
					...(ledgerLine ? [ledgerLine] : []),
				];
				for (const chapter of layout.chapters) {
					lines.push(`Chapter ${chapter.roman}: ${chapter.title}`);
					for (const tier of chapter.tiers) {
						for (const step of tier.steps) {
							const u = step.unit;
							const c = coords.get(u.id);
							const code = c ? `[${c.stepCode}] ` : "";
							const done = u.objectives.filter((o) => o.status === "demonstrated").length;
							const gaps = u.objectives.filter((o) => o.status === "gap").length;
							const flag = u.revisitFlaggedReason ? ` | FLAG: ${u.revisitFlaggedReason}` : "";
							const timedDue =
								spacedOn &&
								isUnitRevisitDue({ revisitFlaggedReason: null, revisitDueAt: u.revisitDueAt }, true, nowMs)
									? ` | due ${u.revisitDueAt}`
									: "";
							const sess = sessionsByUnit.get(u.id) ?? 0;
							const summaries = ctx.getUnitSessionSummaries?.(u.id) ?? [];
							const liveBadge = formatCompactSessionBadge(summaries);
							lines.push(
								`- ${code}${u.slug} [${u.status}] (${done}/${u.objectives.length} demonstrated${gaps ? `, ${gaps} gap` : ""}, ${sess} sitting${sess === 1 ? "" : "s"}${liveBadge})${flag}${timedDue}`,
							);
						}
					}
				}
				return textToolResult(lines.join("\n"), {
					curriculumId: curriculum.id,
					currentRevision: curriculum.currentRevision,
					unitCount: units.length,
				});
			}

			// Default: "overview"
			const overviewMetaMap = ctx.getSourceMetaSummaries?.(sources.map((att) => att.source.id));
			const overviewLedgerLine = formatCurriculumProblemLedger(problemsByUnit, sources, overviewMetaMap);
			const lines: string[] = [
				`Curriculum "${curriculum.title}" (id: ${curriculum.id})`,
				`Status: ${curriculum.status} | currentRevision: ${curriculum.currentRevision} | Pending patch: ${curriculum.pendingPatch ? `yes ("${curriculum.pendingPatch.summary}")` : "none"}`,
				...(overviewLedgerLine ? [overviewLedgerLine] : []),
			];
			if (curriculum.goal) lines.push(`Goal: ${curriculum.goal}`);
			if (layout.chapters.length > 0) {
				lines.push(`Units (${units.length}) by Chapter:`);
				for (const chapter of layout.chapters) {
					lines.push(`Chapter ${chapter.roman}: ${chapter.title} (id: ${chapter.id})`);
					for (const tier of chapter.tiers) {
						for (const step of tier.steps) {
							const u = step.unit;
							const c = coords.get(u.id);
							const code = c ? `[${c.stepCode}] ` : "";
							const prereqs = u.prereqIds
								.map((pid) => {
									const p = byId.get(pid);
									if (!p) return null;
									const pc = coords.get(p.id);
									return pc ? `[${pc.stepCode}] ${p.slug}` : p.slug;
								})
								.filter(Boolean)
								.join(", ");
							const done = u.objectives.filter((o) => o.status === "demonstrated").length;
							const sess = sessionsByUnit.get(u.id) ?? 0;
							const summaries = ctx.getUnitSessionSummaries?.(u.id) ?? [];
							const liveBadge = formatCompactSessionBadge(summaries);
							const dueTag =
								spacedOn &&
								isUnitRevisitDue({ revisitFlaggedReason: null, revisitDueAt: u.revisitDueAt }, true, nowMs)
									? " [revisit due]"
									: "";
							lines.push(
								`- ${code}${u.slug}: "${u.title}" [${u.status}, ${done}/${u.objectives.length} obj, ${sess} sitting${sess === 1 ? "" : "s"}${liveBadge}]${prereqs ? ` (after: ${prereqs})` : ""}${u.revisitFlaggedReason ? " [flagged]" : ""}${dueTag}`,
							);
						}
					}
				}
			} else {
				lines.push("Units (0): none drafted yet.");
			}
			lines.push(
				sources.length
					? `Attached materials: ${sources.map((s) => `[source:${s.source.id}] ${s.source.title}`).join("; ")}`
					: "Attached materials: none",
			);
			return textToolResult(lines.join("\n"), {
				curriculumId: curriculum.id,
				status: curriculum.status,
				currentRevision: curriculum.currentRevision,
				unitCount: units.length,
				sourceCount: sources.length,
			});
		},
	};
}
