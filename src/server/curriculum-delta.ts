/**
 * Server-side Living Curriculum Sync & Live Session Summary Builder (`Workstream 3`).
 *
 * Bridges pure `src/core/curriculum-sync-delta.ts` with SQLite WAL stores so:
 *  - Turn-0 `curriculum-context` stamps an accurate `CurriculumSyncWatermark`.
 *  - Each turn computes a `< 1 ms` diff and emits a bounded `curriculum-delta`
 *    ONLY when external state changed (0 bytes when idle -> 100% KV-cache hit).
 *  - Compaction computes a fresh `refreshedCurriculumContext` carrying the latest
 *    live state + watermark, superseding stale Turn-0 snapshots and older deltas.
 *  - `curriculum_inspect` gets 1-hop live Lesson Plan Map & Practice progress across
 *    all three rooms (`curriculum-architect`, `lesson`, `practice`).
 */
import type { UnitSessionInspectSummary } from "../agent/tools/curriculum.ts";
import type { ChatRecord } from "../core/contracts/chat.ts";
import type { CurriculumSnapshot } from "../core/contracts/curriculum.ts";
import { derivePlanStatusesLh, evaluatePlanCompletion } from "../core/contracts/plan.ts";
import { computeUnitDisplayCoords } from "../core/curriculum-layout.ts";
import {
	buildCurriculumWatermark,
	computeCurriculumDelta,
	latestCurriculumWatermark,
	type CurriculumSourceSyncState,
	type SiblingProgressSyncState,
} from "../core/curriculum-sync-delta.ts";
import {
	newCurriculumDeltaMessage,
	type CurriculumContextMarkerDetails,
	type LhMarkerMessage,
} from "../core/native-messages.ts";
import { phaseAt3Lh } from "../core/phases.ts";
import {
	countExtractedProblems,
	countTranscribedVisionPages,
	getCorpusSourceDossier,
} from "../store/corpus-compilation.ts";
import { buildArchitectContextText, buildUnitContextText } from "./curricula-context.ts";
import { isCleanPracticeSolve } from "../core/curriculum-mastery.ts";
import { collectLessonCheckOutcomes } from "./curriculum-lesson-evidence.ts";
import { collectCleanConcludeCalls } from "./curriculum-sync.ts";
import { effectiveSettings, stores } from "./stores.ts";

export function readSourcesSyncState(snapshot: CurriculumSnapshot): CurriculumSourceSyncState[] {
	return snapshot.sources.map((att) => {
		const src = att.source;
		const dossier = getCorpusSourceDossier(src.id);
		const extractedProblemCount = dossier?.extractedProblemCount ?? countExtractedProblems(src.id);
		const transcribedPageCount =
			src.sourceMeta?.transcribedPageCount ?? countTranscribedVisionPages(src.id);
		return {
			sourceId: src.id,
			title: src.title,
			contextMode: att.contextMode,
			contentFp: src.contentFp ?? null,
			compileStatus: dossier?.compileStatus ?? "not_needed",
			extractedProblemCount,
			transcribedPageCount,
		};
	});
}

/**
 * Build live 1-hop session telemetry (Plan Map + check tallies for Lessons;
 * clean/hinted/missed concludes for Practice/Skip Challenge) for a unit.
 */
export function readUnitSessionInspectSummaries(
	curriculumId: string,
	unitId: string,
): UnitSessionInspectSummary[] {
	const snap = stores.curriculumStore.getCurriculumSnapshot(curriculumId);
	if (!snap) return [];
	const unitLinks = snap.sessions.filter((s) => s.unitId === unitId);
	const summaries: UnitSessionInspectSummary[] = [];

	for (const link of unitLinks) {
		const chat = stores.chatStore.getChat(link.chatId);
		if (!chat) continue;

		if (link.role === "lesson") {
			const phase = phaseAt3Lh(chat.messages);
			const tree = chat.tree;
			const completion = evaluatePlanCompletion(tree, chat.messages);
			const titleById = new Map((tree?.nodes ?? []).map((n) => [n.id, n.title]));
			const statuses = tree && tree.nodes.length > 0 ? derivePlanStatusesLh(tree, chat.messages) : null;
			const currentNodeTitle = statuses?.current ? (titleById.get(statuses.current) ?? statuses.current) : null;
			const unverifiedSinkTitles = completion.unverifiedSinkNodeIds.map((id) => titleById.get(id) ?? id);
			const checks = collectLessonCheckOutcomes(tree, chat.messages, Date.parse(chat.updatedAt) || Date.now());
			const checksPassed = checks.filter((c) => c.passed).length;
			const checksMissed = checks.length - checksPassed;

			summaries.push({
				chatId: chat.id,
				role: link.role,
				chatTitle: chat.title,
				updatedAt: chat.updatedAt,
				messageCount: chat.messages.length,
				lessonPlan: {
					phase,
					totalNodes: completion.totalNodes,
					coveredCount: completion.coveredNodeIds.length,
					currentNodeTitle,
					complete: completion.complete,
					unverifiedSinkTitles,
					checksPassed,
					checksMissed,
				},
			});
		} else {
			const concludes = collectCleanConcludeCalls(
				chat.messages,
				Date.parse(chat.updatedAt) || Date.now(),
			).filter((c) => !c.isSyntheticDismissal);
			let cleanSolves = 0;
			let hintedSolves = 0;
			let misses = 0;
			for (const c of concludes) {
				if (c.outcome === "solved" && (c.rung === null || c.rung === "R0") && !c.retest) {
					cleanSolves++;
				} else if (c.outcome === "solved" || c.outcome === "solvedWithHints") {
					hintedSolves++;
				} else {
					misses++;
				}
			}
			summaries.push({
				chatId: chat.id,
				role: link.role,
				chatTitle: chat.title,
				updatedAt: chat.updatedAt,
				messageCount: chat.messages.length,
				practiceSummary: {
					concludedCount: concludes.length,
					cleanSolves,
					hintedSolves,
					misses,
				},
			});
		}
	}

	return summaries;
}

function buildArchitectSiblingProgress(snapshot: CurriculumSnapshot): SiblingProgressSyncState[] {
	const coords = computeUnitDisplayCoords(snapshot.curriculum.milestones, snapshot.units);
	return snapshot.units.map((u) => {
		const coord = coords.get(u.id);
		const done = u.objectives.filter((o) => o.status === "demonstrated").length;
		const gaps = u.objectives.filter((o) => o.status === "gap").length;
		return {
			unitSlug: u.slug,
			stepCode: coord?.stepCode ?? u.slug,
			status: u.status,
			objectivesDemonstrated: done,
			objectivesTotal: u.objectives.length,
			gapsCount: gaps,
		};
	});
}

function buildUnitSiblingSittingProgress(
	snapshot: CurriculumSnapshot,
	unitId: string,
	role: "lesson" | "practice" | "skip_challenge",
	currentChatId?: string,
): SiblingProgressSyncState[] {
	const unit = snapshot.units.find((u) => u.id === unitId);
	if (!unit) return [];
	const coords = computeUnitDisplayCoords(snapshot.curriculum.milestones, snapshot.units);
	const stepCode = coords.get(unit.id)?.stepCode ?? unit.slug;
	const doneCount = unit.objectives.filter((o) => o.status === "demonstrated").length;
	const gapsCount = unit.objectives.filter((o) => o.status === "gap").length;
	const unitProblems = snapshot.problemsByUnit?.[unit.id] ?? [];
	const problemById = new Map(unitProblems.map((p) => [p.id, p]));
	const validObjectiveIds = new Set(unit.objectives.map((o) => o.id));
	const allSummaries = readUnitSessionInspectSummaries(snapshot.curriculum.id, unitId).filter(
		(s) => !currentChatId || s.chatId !== currentChatId,
	);

	if (role === "lesson") {
		const siblingPractice = allSummaries.filter(
			(s) =>
				(s.role === "practice" || s.role === "skip_challenge") &&
				s.practiceSummary &&
				s.practiceSummary.concludedCount > 0,
		);
		if (siblingPractice.length === 0) return [];
		const out: SiblingProgressSyncState[] = [];
		for (const s of siblingPractice) {
			const ps = s.practiceSummary!;
			const chat = stores.chatStore.getChat(s.chatId);
			const concludes = chat
				? collectCleanConcludeCalls(chat.messages, Date.parse(chat.updatedAt) || Date.now()).filter(
						(c) => !c.isSyntheticDismissal,
					)
				: [];
			const solvedProblemTags: string[] = [];
			const attemptedProblemTags: string[] = [];
			const seenSolvedProb = new Set<string>();
			const seenAttemptedProb = new Set<string>();
			const demonstratedObjIds: string[] = [];
			const seenDemoObj = new Set<string>();
			for (const c of concludes) {
				const clean = isCleanPracticeSolve(c);
				if (c.curriculumProblemId) {
					const prob = problemById.get(c.curriculumProblemId);
					const probLabel = prob ? (prob.label || prob.title) : c.curriculumProblemId;
					const tag = `[${c.curriculumProblemId}] ${probLabel}`;
					if (clean && !seenSolvedProb.has(c.curriculumProblemId)) {
						seenSolvedProb.add(c.curriculumProblemId);
						solvedProblemTags.push(tag);
					} else if (!seenAttemptedProb.has(c.curriculumProblemId)) {
						seenAttemptedProb.add(c.curriculumProblemId);
						attemptedProblemTags.push(tag);
					}
				}
				if (clean) {
					for (const oid of c.objectiveIds) {
						if (validObjectiveIds.has(oid) && !seenDemoObj.has(oid)) {
							seenDemoObj.add(oid);
							demonstratedObjIds.push(oid);
						}
					}
				}
			}
			const roleLabel = s.role === "skip_challenge" ? "Sibling Skip Challenge" : "Sibling Practice";
			const tallyBits = [`${ps.cleanSolves} clean`];
			if (ps.hintedSolves > 0) tallyBits.push(`${ps.hintedSolves} hinted`);
			if (ps.misses > 0) tallyBits.push(`${ps.misses} missed`);
			const clauses: string[] = [
				`${roleLabel} ([chat:${s.chatId}]): ${ps.concludedCount} concluded (${tallyBits.join(", ")})`,
			];
			if (solvedProblemTags.length > 0) {
				clauses.push(`solved ${solvedProblemTags.slice(0, 4).join(", ")}`);
			} else if (attemptedProblemTags.length > 0) {
				clauses.push(`attempted ${attemptedProblemTags.slice(0, 4).join(", ")}`);
			}
			if (demonstratedObjIds.length > 0) {
				clauses.push(`demonstrated ${demonstratedObjIds.slice(0, 4).map((id) => `[${id}]`).join(", ")}`);
			}
			out.push({
				unitSlug: unit.slug,
				stepCode,
				status: unit.status,
				objectivesDemonstrated: doneCount,
				objectivesTotal: unit.objectives.length,
				gapsCount,
				detailLine: `${clauses.join("; ")}.`,
			});
		}
		return out;
	}

	const siblingLessons = allSummaries.filter(
		(s) => s.role === "lesson" && s.lessonPlan && s.lessonPlan.totalNodes > 0,
	);
	if (siblingLessons.length === 0) return [];
	const latest = siblingLessons[0]!;
	const lp = latest.lessonPlan!;
	const workedIds = unitProblems.filter((p) => p.usedInLesson).map((p) => `[${p.id}] ${p.label || p.title}`);
	const workedSuffix = workedIds.length > 0 ? `; worked ${workedIds.slice(0, 4).join(", ")}` : "";
	const detailLine = `Lesson "[chat:${latest.chatId}]": Plan Map ${lp.coveredCount}/${lp.totalNodes} covered${lp.complete ? " (complete)" : ""}, checks ${lp.checksPassed} passed / ${lp.checksMissed} missed${workedSuffix}`;
	return [
		{
			unitSlug: unit.slug,
			stepCode,
			status: unit.status,
			objectivesDemonstrated: doneCount,
			objectivesTotal: unit.objectives.length,
			gapsCount,
			detailLine,
		},
	];
}

/**
 * Build a fresh, live `{ content, details }` payload (including a populated
 * `CurriculumSyncWatermark`) for Turn-0 stamping or compaction-time refresh.
 */
export function buildLiveCurriculumContextForChat(
	chatId: string,
	record: Pick<ChatRecord, "kind" | "curriculumId" | "curriculumUnitId">,
): { content: string; details: CurriculumContextMarkerDetails } | null {
	if (record.kind === "curriculum-architect") {
		const curr =
			stores.curriculumStore.getCurriculumByArchitectChatId(chatId) ??
			(record.curriculumId ? stores.curriculumStore.getCurriculum(record.curriculumId) : null);
		if (!curr) return null;
		const snapshot = stores.curriculumStore.getCurriculumSnapshot(curr.id);
		if (!snapshot) return null;
		const sourcesState = readSourcesSyncState(snapshot);
		const siblingProgress = buildArchitectSiblingProgress(snapshot);
		const watermark = buildCurriculumWatermark({
			role: "architect",
			currentChatId: chatId,
			snapshot,
			sourcesState,
			siblingProgress,
		});
		const spacedRevisitsEnabled = effectiveSettings().curricula.spacedRevisits;
		return {
			content: buildArchitectContextText(snapshot, { spacedRevisitsEnabled }),
			details: {
				curriculumId: snapshot.curriculum.id,
				role: "architect",
				revision: snapshot.curriculum.currentRevision,
				watermark,
			},
		};
	}

	const link = stores.curriculumStore.getUnitSessionByChatId(chatId);
	if (!link) return null;
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(link.curriculumId);
	if (!snapshot) return null;
	const unit = snapshot.units.find((u) => u.id === link.unitId);
	if (!unit) return null;

	const sourcesState = readSourcesSyncState(snapshot);
	const unitProblems = snapshot.problemsByUnit?.[unit.id] ?? [];
	const siblingProgress = buildUnitSiblingSittingProgress(snapshot, unit.id, link.role, chatId);
	const watermark = buildCurriculumWatermark({
		role: link.role,
		currentChatId: chatId,
		snapshot,
		unit,
		unitProblems,
		sourcesState,
		siblingProgress,
	});
	return {
		content: buildUnitContextText(snapshot, unit, link.role, {
			requestedProblemId: link.problemId,
			spacedRevisitsEnabled: effectiveSettings().curricula.spacedRevisits,
		}),
		details: {
			curriculumId: snapshot.curriculum.id,
			unitId: unit.id,
			role: link.role,
			revision: snapshot.curriculum.currentRevision,
			watermark,
		},
	};
}

/**
 * Compute a live append-only `curriculum-delta` marker for `chatId` if external
 * curriculum state changed since the chat's last watermark. Returns `null` on
 * unchanged state (`< 1 ms`, 0 bytes appended, 100% KV-cache hit).
 */
export function computeLiveCurriculumDeltaForChat(
	chatId: string,
	record: Pick<ChatRecord, "kind" | "curriculumId" | "curriculumUnitId" | "messages">,
): LhMarkerMessage | null {
	const previous = latestCurriculumWatermark(record.messages);
	if (!previous) return null;

	if (record.kind === "curriculum-architect") {
		const curr =
			stores.curriculumStore.getCurriculumByArchitectChatId(chatId) ??
			(record.curriculumId ? stores.curriculumStore.getCurriculum(record.curriculumId) : null);
		if (!curr) return null;
		const snapshot = stores.curriculumStore.getCurriculumSnapshot(curr.id);
		if (!snapshot) return null;
		const sourcesState = readSourcesSyncState(snapshot);
		const siblingProgress = buildArchitectSiblingProgress(snapshot);
		const latestRev =
			snapshot.curriculum.currentRevision !== previous.curriculumRevision
				? stores.curriculumStore.listRevisions(snapshot.curriculum.id)[0]?.summary ?? null
				: null;
		const delta = computeCurriculumDelta({
			role: "architect",
			currentChatId: chatId,
			previous,
			snapshot,
			sourcesState,
			siblingProgress,
			latestRevisionSummary: latestRev,
		});
		return delta ? newCurriculumDeltaMessage(delta.content, delta.details) : null;
	}

	const link = stores.curriculumStore.getUnitSessionByChatId(chatId);
	if (!link) return null;
	const snapshot = stores.curriculumStore.getCurriculumSnapshot(link.curriculumId);
	if (!snapshot) return null;
	const unit = snapshot.units.find((u) => u.id === link.unitId);
	if (!unit) return null;

	const sourcesState = readSourcesSyncState(snapshot);
	const unitProblems = snapshot.problemsByUnit?.[unit.id] ?? [];
	const siblingProgress = buildUnitSiblingSittingProgress(snapshot, unit.id, link.role, chatId);
	const latestRev =
		snapshot.curriculum.currentRevision !== previous.curriculumRevision
			? stores.curriculumStore.listRevisions(snapshot.curriculum.id)[0]?.summary ?? null
			: null;
	const delta = computeCurriculumDelta({
		role: link.role,
		currentChatId: chatId,
		previous,
		snapshot,
		unit,
		unitProblems,
		sourcesState,
		siblingProgress,
		latestRevisionSummary: latestRev,
		skyNodeNames: snapshot.skyNodeNames,
	});
	return delta ? newCurriculumDeltaMessage(delta.content, delta.details) : null;
}
