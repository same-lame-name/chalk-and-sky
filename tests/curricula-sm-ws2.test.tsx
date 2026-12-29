/**
 * Chalk & Sky — `CS-WS2` SOTA Verification Suite (`$0` Offline CI)
 *
 * Covers all 5 test groups from `curricula-state-machine-SOTA-plan-CS-WS2.md` §4:
 *  1. `buildUnitRoomSnapshot()`, `resolveUnitRoomLifecycle()` (all 14 cells of Master Plan §5.1,
 *     `A-1`, `A-2`, 0-problem curricula, `nextStep` resolution) + `GET .../room` (`SSR === live SSE`).
 *  2. Live reactive `"From your path"` (`Obs. #7`) inside `ChatFromSeed` on `curriculum-changed`
 *     & `record-changed` SSE without remounting, including 4-state non-color-only marks + `sr-only`.
 *  3. Lesson `explored -> solid` non-vanishing transition (`Obs. #8`) & `A-2` pre-reset read-only banner.
 *  4. `CurriculumStepSheet` & `CurriculumStudio` (`N8`, `D16`, `A-1`, `A-8`): `Quick revisit` on
 *     structural gap with `spacedRevisits=false`, clickable banked problem POSTing `{ problemId, fresh: true }`,
 *     sibling launch disable while in-flight, `"Start new practice sitting"` POSTing `{ fresh: true }`,
 *     quiet `solid` vs `worked in lesson` bridge caption, O(1) `Past sittings` tallies + `Before reset`,
 *     `Resume practice (k/N)` primary CTA, and walkable `Next step` link.
 *  5. Headline counts (`Obs. #3`), dual-tone `FolioChapterHeader` rule, active `explored` whispers,
 *     SQL `LEFT JOIN` in `listChats()` + `SessionRow` `[1.1]` / `HomeGreeting` `Plan complete`,
 *     and `CurriculumDraftStudio` compiling indicator + dismissible post-compile composer-seed chip (`D10`).
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";

import { PATHS } from "../config.ts";
import {
	buildUnitRoomSnapshot,
	computeCurriculumFolioLayout,
	deriveObjectiveVisualState,
	formatConcludeProgressEcho,
	formatCurriculumProgressCount,
	formatSideUnitStatusLine,
	resolveUnitRoomLifecycle,
	type ChatListItem,
	type CurriculumMilestone,
	type CurriculumProblem,
	type CurriculumSnapshot,
	type CurriculumSummary,
	type CurriculumUnit,
	type CurriculumUnitSessionLink,
	type UnitRoomSnapshot,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	getUnitRoomSnapshot,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import { GET as getUnitRoomRoute } from "../app/api/curricula/[id]/units/[unitId]/room/route.ts";
import { ActivityProvider } from "../components/activity-dock.tsx";
import { ChatFromSeed } from "../components/chat.tsx";
import { serializeSessionSeed } from "../components/session-seed.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ServerEventsProvider, type NotifySource } from "../components/server-events.tsx";
import { CurriculumContextCard } from "../components/curricula/curriculum-context-card.tsx";
import { CurriculumStepSheetBody } from "../components/curricula/curriculum-step-sheet.tsx";
import { CurriculumStudio } from "../components/curricula/curriculum-studio.tsx";
import { CurriculumDraftStudio } from "../components/curricula/curriculum-draft-studio.tsx";
import { CurriculumTopBar } from "../components/curricula/curriculum-top-bar.tsx";
import {
	FolioChapterHeader,
	restingStatusWhisper,
} from "../components/curricula/curriculum-atlas-primitives.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { SessionRow, sessionMeta } from "../components/sidebar/sidebar-session-row.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

const NOW = "2026-06-15T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);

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

function createFakeNotifySource() {
	const listeners = new Map<string, Set<(raw: string) => void>>();
	const src: NotifySource & { push(name: string, payload: unknown): void } = {
		close() {},
		onOpen() {},
		onEvent(name, cb) {
			let set = listeners.get(name);
			if (!set) {
				set = new Set();
				listeners.set(name, set);
			}
			set.add(cb);
		},
		push(name, payload) {
			const raw = JSON.stringify(payload);
			for (const cb of listeners.get(name) ?? []) cb(raw);
		},
	};
	return src;
}

function makeUnit(
	overrides: Partial<CurriculumUnit> & Pick<CurriculumUnit, "id" | "slug" | "title">,
): CurriculumUnit {
	return {
		curriculumId: "c_ws2",
		summary: "Understand the core invariants.",
		milestoneId: "m1",
		orderIndex: 0,
		prereqIds: [],
		objectives: [
			{ id: `obj_${overrides.id}_1`, text: "Goal one", status: "unassessed" },
			{ id: `obj_${overrides.id}_2`, text: "Goal two", status: "unassessed" },
			{ id: `obj_${overrides.id}_3`, text: "Goal three", status: "unassessed" },
		],
		status: "not_started",
		skyNodeIds: [],
		revisitDueAt: null,
		revisitStage: 0,
		revisitFlaggedReason: null,
		learnerNotes: "",
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

function makeProblem(overrides: Partial<CurriculumProblem> & Pick<CurriculumProblem, "id" | "unitId">): CurriculumProblem {
	return {
		curriculumId: "c_ws2",
		origin: "banked",
		kind: "problem",
		label: "Exercise 1.1",
		title: "Balance scale weighing",
		statement: "Find the counterfeit coin in 3 weighings.",
		mode: "composition",
		difficulty: "core",
		usageHint: "practice",
		modelSolution: "Split into 3 groups of 4.",
		sourceId: null,
		corpusProblemId: null,
		objectiveIds: [],
		orderIndex: 0,
		usedInLesson: false,
		attemptsCount: 0,
		solvedCleanCount: 0,
		lastOutcome: null,
		lastRung: null,
		lastMissClass: null,
		lastAttemptedAt: null,
		createdAt: NOW,
		updatedAt: NOW,
		...overrides,
	};
}

function makeSnapshot(overrides?: Partial<CurriculumSnapshot>): CurriculumSnapshot {
	const u1 = makeUnit({ id: "u1", slug: "step-1", title: "Balance Basics", orderIndex: 0, status: "explored" });
	const u2 = makeUnit({
		id: "u2",
		slug: "step-2",
		title: "Information Bounds",
		orderIndex: 1,
		prereqIds: ["u1"],
		status: "not_started",
	});
	const milestone: CurriculumMilestone = { id: "m1", title: "Foundations", orderIndex: 0 };
	return {
		curriculum: {
			id: "c_ws2",
			title: "Weighing Puzzles",
			goal: "Master information-theoretic weighing strategies.",
			status: "active",
			architectChatId: "chat_arch_ws2",
			currentRevision: 2,
			milestones: [milestone],
			pendingPatch: null,
			createdAt: NOW,
			updatedAt: NOW,
		},
		units: [u1, u2],
		sessions: [
			{
				curriculumId: "c_ws2",
				unitId: "u1",
				chatId: "chat_lesson_1",
				role: "lesson",
				createdAt: NOW,
				chatTitle: "Balance Basics",
				chatUpdatedAt: NOW,
				planComplete: true,
			},
		],
		sources: [],
		upNextUnitIds: ["u2"],
		problemsByUnit: {},
		skyNodeNames: {},
		...overrides,
	};
}

function prepareChatDom(dom: ReturnType<typeof parseHTML>, url: string) {
	const prototype = dom.window.HTMLElement.prototype;
	const saved = [
		[dom.window, "location"],
		[dom.window, "localStorage"],
		[dom.window, "scrollTo"],
		[prototype, "scrollTo"],
		[prototype, "getAnimations"],
		[prototype, "offsetWidth"],
	].map(([object, key]) => ({
		object: object as object,
		key: key as string,
		descriptor: Object.getOwnPropertyDescriptor(object, key as string),
	}));
	const values = new Map<string, string>();
	Object.defineProperty(dom.window, "location", {
		configurable: true,
		value: new URL(url),
	});
	Object.defineProperty(dom.window, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
			removeItem: (key: string) => values.delete(key),
		},
	});
	Object.defineProperty(dom.window, "scrollTo", { configurable: true, value: () => {} });
	Object.defineProperty(prototype, "scrollTo", { configurable: true, value: () => {} });
	Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
	Object.defineProperty(prototype, "offsetWidth", {
		configurable: true,
		get() {
			return this.clientWidth;
		},
	});
	return () => {
		for (const { object, key, descriptor } of saved) {
			if (descriptor) Object.defineProperty(object, key, descriptor);
			else Reflect.deleteProperty(object, key);
		}
	};
}

// ─── Group 1: UnitRoomSnapshot, all 14 cells of §5.1, A-1, A-2 & GET /room ──

describe("CS-WS2 Group 1 — buildUnitRoomSnapshot(), 14-Cell resolveUnitRoomLifecycle() & GET /room", () => {
	it("derives honest 4-state ObjectiveVisualState without inflating ObjectiveStatus", () => {
		assert.equal(deriveObjectiveVisualState({ status: "demonstrated" }, "partial"), "solid");
		assert.equal(deriveObjectiveVisualState({ status: "gap" }, "explored"), "gap");
		assert.equal(
			deriveObjectiveVisualState({ status: "unassessed", evidenceRefs: ["ev_1"] }, "in_progress"),
			"lesson_covered",
		);
		assert.equal(deriveObjectiveVisualState({ status: "unassessed" }, "explored"), "lesson_covered");
		assert.equal(deriveObjectiveVisualState({ status: "unassessed" }, "in_progress"), "unseen");
	});

	it("covers all 14 cells of Master Plan §5.1 plus A-1 (explored + 0<k<N), A-2 (isPreResetChat), 0-problem curricula & nextStep", () => {
		// Row 1: Solo Lesson incomplete
		const r1 = resolveUnitRoomLifecycle(null, { chatKind: "teach", planComplete: false });
		assert.equal(r1.cell, 1);
		assert.equal(r1.headerPhase, undefined);
		assert.equal(r1.stripKind, "none");

		// Row 2: Solo Lesson complete
		const r2 = resolveUnitRoomLifecycle(null, { chatKind: "teach", planComplete: true });
		assert.equal(r2.cell, 2);
		assert.equal(r2.headerPhase, "Lesson · Complete");
		assert.equal(r2.stripKind, "lesson_solo_complete");
		assert.equal(r2.primaryCta, "practice_these_ideas");

		// Row 7: Solo Practice open & ended
		const r7Open = resolveUnitRoomLifecycle(null, { chatKind: "practice", practiceEnded: false });
		assert.equal(r7Open.cell, 7);
		assert.equal(r7Open.nextActionMode, "armed");
		const r7Ended = resolveUnitRoomLifecycle(null, { chatKind: "practice", practiceEnded: true });
		assert.equal(r7Ended.cell, 7);
		assert.equal(r7Ended.nextActionMode, "disabled");

		// Row 3: Curriculum Lesson in_progress (0/3) and partial incomplete (1/3)
		const baseSnap = makeSnapshot();
		const u1InProgress = makeUnit({ id: "u1", slug: "step-1", title: "Balance Basics", status: "in_progress" });
		const roomR3 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1InProgress, baseSnap.units[1]!] },
			unitId: "u1",
			chatId: "chat_lesson_1",
			nowMs: NOW_MS,
		})!;
		assert.equal(roomR3.bankedProblems.length, 0, "0-problem curriculum cleanly produces empty bankedProblems");
		const r3 = resolveUnitRoomLifecycle(roomR3, { planComplete: false });
		assert.equal(r3.cell, 3);
		assert.equal(r3.headerPhase, undefined);
		assert.equal(r3.stripKind, "none");

		// Row 4: Curriculum Lesson explored (0/3 cold)
		const roomR4 = buildUnitRoomSnapshot({ snapshot: baseSnap, unitId: "u1", chatId: "chat_lesson_1", nowMs: NOW_MS })!;
		assert.equal(roomR4.stepCode, "1.1");
		assert.equal(roomR4.objectives.every((o) => o.visualState === "lesson_covered"), true);
		const r4 = resolveUnitRoomLifecycle(roomR4, { planComplete: true });
		assert.equal(r4.cell, 4);
		assert.equal(r4.headerPhase, "Lesson · Step explored");
		assert.equal(r4.primaryCta, "start_practice");

		// Row 5 (A-1): Curriculum Lesson explored with 1/3 cold solves + active practice chat
		const u1ExploredPartial = makeUnit({
			id: "u1",
			slug: "step-1",
			title: "Balance Basics",
			status: "explored",
			objectives: [
				{ id: "o1", text: "G1", status: "demonstrated" },
				{ id: "o2", text: "G2", status: "unassessed" },
				{ id: "o3", text: "G3", status: "unassessed" },
			],
		});
		const roomR5 = buildUnitRoomSnapshot({
			snapshot: {
				...baseSnap,
				units: [u1ExploredPartial, baseSnap.units[1]!],
				sessions: [
					...baseSnap.sessions,
					{
						curriculumId: "c_ws2",
						unitId: "u1",
						chatId: "chat_prac_open",
						role: "practice",
						createdAt: "2026-06-15T12:10:00.000Z",
						practiceSummary: { concludedCount: 1, cleanCount: 1, ended: false },
					},
				],
			},
			unitId: "u1",
			chatId: "chat_lesson_1",
			nowMs: NOW_MS,
		})!;
		assert.equal(roomR5.activePracticeChat?.chatId, "chat_prac_open");
		const r5 = resolveUnitRoomLifecycle(roomR5, { planComplete: true });
		assert.equal(r5.cell, 5);
		assert.equal(r5.headerPhase, "Lesson · Step explored · 1/3 solid");
		assert.equal(r5.primaryCta, "resume_practice");

		// Row 6 (Obs. #8): Curriculum Lesson after step becomes solid — resolves nextStep (1.2)
		const u1Solid = makeUnit({
			id: "u1",
			slug: "step-1",
			title: "Balance Basics",
			status: "solid",
			objectives: [
				{ id: "o1", text: "G1", status: "demonstrated" },
				{ id: "o2", text: "G2", status: "demonstrated" },
				{ id: "o3", text: "G3", status: "demonstrated" },
			],
		});
		const roomR6 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Solid, baseSnap.units[1]!] },
			unitId: "u1",
			chatId: "chat_lesson_1",
			nowMs: NOW_MS,
		})!;
		assert.equal(roomR6.nextStep?.unitId, "u2");
		assert.equal(roomR6.nextStep?.stepCode, "1.2");
		const r6 = resolveUnitRoomLifecycle(roomR6, { planComplete: true });
		assert.equal(r6.cell, 6);
		assert.equal(r6.headerPhase, "Lesson · Step solid");
		assert.equal(r6.stripKind, "lesson_solid");
		assert.equal(r6.primaryCta, "next_step");

		// Row 8: Curriculum Practice unmet (1/3)
		const roomR8 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1ExploredPartial, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "practice",
			nowMs: NOW_MS,
		})!;
		const r8 = resolveUnitRoomLifecycle(roomR8);
		assert.equal(r8.cell, 8);
		assert.equal(r8.headerPhase, "Practice · 1/3 solid");
		assert.equal(r8.nextActionMode, "armed");

		// Row 9: Curriculum Practice solid (no revisit due) -> click-only
		const roomR9 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Solid, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "practice",
			nowMs: NOW_MS,
		})!;
		const r9 = resolveUnitRoomLifecycle(roomR9);
		assert.equal(r9.cell, 9);
		assert.equal(r9.headerPhase, "Practice · Step solid");
		assert.equal(r9.nextActionMode, "click-only");
		assert.equal(r9.primaryCta, "next_step");

		// Row 10: Curriculum Practice revisit (flagged gap or timed due)
		const u1Flagged = { ...u1Solid, revisitFlaggedReason: "Gap spotted downstream" };
		const roomR10 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Flagged, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "practice",
			nowMs: NOW_MS,
		})!;
		const r10 = resolveUnitRoomLifecycle(roomR10);
		assert.equal(r10.cell, 10);
		assert.equal(r10.headerPhase, "Practice · Revisit");
		assert.equal(r10.nextActionMode, "armed");

		// Row 11: Curriculum Practice bypassed
		const u1Bypassed = { ...u1InProgress, status: "bypassed" as const };
		const roomR11 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Bypassed, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "practice",
			nowMs: NOW_MS,
		})!;
		const r11 = resolveUnitRoomLifecycle(roomR11);
		assert.equal(r11.cell, 11);
		assert.equal(r11.headerPhase, "Practice · Skipped");
		assert.equal(r11.nextActionMode, "armed");

		// Row 12: Skip Challenge in-flight
		const roomR12 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1ExploredPartial, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "skip_challenge",
			nowMs: NOW_MS,
		})!;
		const r12 = resolveUnitRoomLifecycle(roomR12);
		assert.equal(r12.cell, 12);
		assert.equal(r12.headerPhase, "Test out · 1/3 verified");
		assert.equal(r12.nextActionMode, "armed");

		// Row 13: Skip Challenge passed
		const u1Skipped = { ...u1Solid, status: "skipped_verified" as const };
		const roomR13 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Skipped, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "skip_challenge",
			skipAudit: { passed: true, failed: false },
			nowMs: NOW_MS,
		})!;
		const r13 = resolveUnitRoomLifecycle(roomR13);
		assert.equal(r13.cell, 13);
		assert.equal(r13.headerPhase, "Tested out");
		assert.equal(r13.nextActionMode, "disabled");
		assert.equal(r13.primaryCta, "next_step");

		// Row 14: Skip Challenge failed
		const roomR14 = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1ExploredPartial, baseSnap.units[1]!] },
			unitId: "u1",
			roleOverride: "skip_challenge",
			skipAudit: { passed: false, failed: true },
			nowMs: NOW_MS,
		})!;
		const r14 = resolveUnitRoomLifecycle(roomR14);
		assert.equal(r14.cell, 14);
		assert.equal(r14.headerPhase, "Test out · Not passed yet");
		assert.equal(r14.nextActionMode, "disabled");
		assert.equal(r14.primaryCta, "start_lesson");

		// A-2: Pre-reset archived sitting
		const u1Reset = { ...u1InProgress, resetAtMs: Date.parse("2026-06-15T13:00:00.000Z") };
		const roomPreReset = buildUnitRoomSnapshot({
			snapshot: { ...baseSnap, units: [u1Reset, baseSnap.units[1]!] },
			unitId: "u1",
			chatId: "chat_lesson_1",
			nowMs: NOW_MS,
		})!;
		assert.equal(roomPreReset.isPreResetChat, true);
		const rPreReset = resolveUnitRoomLifecycle(roomPreReset);
		assert.equal(rPreReset.cell, 0);
		assert.equal(rPreReset.isPreResetReadOnly, true);
		assert.equal(rPreReset.stripKind, "pre_reset");
		assert.equal(rPreReset.nextActionMode, "disabled");

		// Shared CS-WS5 helper skeletons produce clean deterministic strings
		assert.ok(
			formatConcludeProgressEcho({
				role: "practice",
				demonstratedCount: 3,
				totalObjectives: 3,
				remainingObjectiveIds: [],
			}).includes("3/3 solid"),
		);
		assert.ok(formatSideUnitStatusLine(roomR6).includes("[1.1] Balance Basics"));
	});

	it("returns byte-identical lean (< 5 KB) UnitRoomSnapshot from SSR getUnitRoomSnapshot() and GET /api/.../room", async () => {
		useIsolatedDataDir("lh-ws2-room-route-");
		const created = createDraftCurriculum({ title: "Parity", goal: "Master parity" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Parity",
			goal: "Master parity",
			units: [
				{ slug: "odd-even", title: "Odd & Even", objectives: ["Check sum parity", "Prove gear loop"] },
				{ slug: "coloring", title: "Checkerboard Coloring", prereqSlugs: ["odd-even"], objectives: ["Prove domino tiling"] },
			],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;
		const launched = startUnitSession({ curriculumId: created.curriculum.id, unitId: u1.id, role: "lesson" });

		const ssrSnap = getUnitRoomSnapshot(created.curriculum.id, u1.id, launched.chat.id);
		assert.ok(ssrSnap);

		const res = await getUnitRoomRoute(
			new Request(`http://localhost/api/curricula/${created.curriculum.id}/units/${u1.id}/room?chatId=${launched.chat.id}`),
			{ params: Promise.resolve({ id: created.curriculum.id, unitId: u1.id }) },
		);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("cache-control"), "no-store");
		const rawText = await res.text();
		assert.ok(Buffer.byteLength(rawText, "utf8") < 5 * 1024, "UnitRoomSnapshot payload must stay < 5 KB");
		assert.deepEqual(JSON.parse(rawText), ssrSnap, "SSR getUnitRoomSnapshot() must equal GET .../room identically");
	});
});

// ─── Group 2 & 3: Live Reactive Room Windscreen (Obs. #7, Obs. #8, A-2) ─────

describe("CS-WS2 Groups 2 & 3 — Live CurriculumContextCard (Obs. #7), Lesson solid Non-Vanishing (Obs. #8) & A-2", () => {
	it("updates CurriculumContextCard live on curriculum-changed & record-changed SSE and transitions Lesson explored -> solid without vanishing CTAs", async () => {
		const initialRoom: UnitRoomSnapshot = {
			curriculumId: "c_live_room",
			curriculumTitle: "Weighing Puzzles",
			unitId: "u_1",
			stepCode: "1.1",
			unitTitle: "Twelve Coins",
			unitSummary: "Find the counterfeit coin in three weighings.",
			role: "lesson",
			unitStatus: "explored",
			isPreResetChat: false,
			objectives: [
				{ id: "o1", text: "Partition into equal groups", status: "unassessed", visualState: "lesson_covered" },
				{ id: "o2", text: "Count 3^k outcomes", status: "unassessed", visualState: "lesson_covered" },
				{ id: "o3", text: "Handle unknown weight", status: "unassessed", visualState: "unseen" },
			],
			demonstratedCount: 0,
			totalObjectives: 3,
			prereqTitles: [],
			materialCount: 1,
			revisitFlaggedReason: null,
			revisitDueNow: false,
			revisitStage: 0,
			bankedProblems: [],
			activePracticeChat: null,
			latestLessonChatId: "chat_lesson_live",
			skipOutcome: null,
			nextStep: null,
			curriculumHref: "/curricula/c_live_room?unit=u_1",
		};

		const updatedPartialRoom: UnitRoomSnapshot = {
			...initialRoom,
			unitStatus: "explored",
			objectives: [
				{ id: "o1", text: "Partition into equal groups", status: "demonstrated", visualState: "solid" },
				{ id: "o2", text: "Count 3^k outcomes", status: "demonstrated", visualState: "solid" },
				{ id: "o3", text: "Handle unknown weight", status: "gap", visualState: "gap" },
			],
			demonstratedCount: 2,
			activePracticeChat: { chatId: "chat_p_1", concludedCount: 2, cleanCount: 2 },
		};

		const updatedSolidRoom: UnitRoomSnapshot = {
			...initialRoom,
			unitStatus: "solid",
			objectives: [
				{ id: "o1", text: "Partition into equal groups", status: "demonstrated", visualState: "solid" },
				{ id: "o2", text: "Count 3^k outcomes", status: "demonstrated", visualState: "solid" },
				{ id: "o3", text: "Handle unknown weight", status: "demonstrated", visualState: "solid" },
			],
			demonstratedCount: 3,
			nextStep: {
				unitId: "u_2",
				stepCode: "1.2",
				title: "Ternary Coding",
				href: "/curricula/c_live_room?unit=u_2",
			},
		};

		let currentServerRoom = initialRoom;
		let roomFetchCount = 0;
		const sse = createFakeNotifySource();

		const seedJson = serializeSessionSeed({
			chatId: "chat_lesson_live",
			title: "Twelve Coins",
			kind: "teach",
			initialPluginDisabled: false,
			initialMessages: [
				{ id: "m_u1", role: "user", content: "Let's learn twelve coins", timestamp: NOW_MS },
			],
			initialHasMore: false,
			initialOldestSeq: 0,
			initialTotalMessages: 1,
			initialPrefixPhase: "teach",
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialConfigured: true,
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: false,
			initialCompanionWidthPx: 320,
			curriculumBreadcrumb: {
				curriculumId: "c_live_room",
				curriculumTitle: "Weighing Puzzles",
				unitId: "u_1",
				unitTitle: "Twelve Coins",
				unitSummary: "Find the counterfeit coin in three weighings.",
				unitStatus: "explored",
				role: "lesson",
			},
			initialUnitRoomSnapshot: initialRoom,
		});

		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<ServerEventsProvider connect={() => sse}>
					<ChatFromSeed seedJson={seedJson} />
				</ServerEventsProvider>,
				{
					pathname: "/chat/chat_lesson_live",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_lesson_live"),
					fetch: async (input) => {
						const url = String(input);
						if (url.startsWith("/api/curricula/c_live_room/units/u_1/room")) {
							roomFetchCount++;
							return Response.json(currentServerRoom);
						}
						if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
						if (url === "/api/settings") return Response.json({});
						if (url.includes("/side-chats")) return Response.json({ threads: [] });
						if (url.startsWith("/api/jobs")) return Response.json({ jobs: [], turnInFlight: false });
						if (url.includes("/coverage")) return Response.json({ covered: true, pendingCount: 0 });
						return Response.json({});
					},
				},
			);

			const cardBefore = fixture.document.querySelector('[data-testid="curriculum-context-card"]');
			assert.ok(cardBefore, "From your path card must render at SSR");
			assert.ok(cardBefore.textContent?.includes("0 of 3 solid"), "Initial collapsed header shows 0 of 3 solid");
			assert.ok(
				fixture.document.body.textContent?.includes("Lesson · Step explored"),
				"Initial explored lesson header renders Lesson · Step explored",
			);

			// Emit `curriculum-changed` moving to 2/3 solid + 1 gap (`Obs. #7` live update without remounting)
			currentServerRoom = updatedPartialRoom;
			await act(async () => {
				sse.push("curriculum-changed", { curriculumId: "c_live_room" });
				await new Promise((r) => setTimeout(r, 30));
			});
			assert.equal(roomFetchCount, 1);
			const cardMid = fixture.document.querySelector('[data-testid="curriculum-context-card"]');
			assert.equal(cardMid, cardBefore, "CurriculumContextCard must update live in place without remounting");
			assert.ok(cardMid?.textContent?.includes("2 of 3 solid"), "Header fraction updates live to 2 of 3 solid");
			assert.ok(
				fixture.document.body.textContent?.includes("Lesson · Step explored · 2/3 solid"),
				"A-1 explored + 2/3 solid updates ChatHeader phase",
			);
			// Expand "From your path" drawer to inspect live 4-state marks + sr-only labels
			const ctxToggle = fixture.document.querySelector<HTMLButtonElement>('[data-testid="curriculum-context-toggle"]');
			assert.ok(ctxToggle, "From your path toggle must exist");
			await fixture.click(ctxToggle);
			assert.equal(
				fixture.document.querySelector('[data-objective-id="o1"]')?.getAttribute("data-objective-visual-state"),
				"solid",
				"Solid visualState renders live",
			);
			assert.equal(
				fixture.document.querySelector('[data-objective-id="o3"]')?.getAttribute("data-objective-visual-state"),
				"gap",
				"4-state gap visualState renders live",
			);
			assert.ok(
				fixture.document.querySelector('[data-testid="context-goal-mark-o3"]')?.textContent?.includes(VOICE.curricula.objectiveStates.gap),
				"Gap mark includes sr-only accessibility label",
			);

			// Emit `record-changed` moving Lesson unit explored -> solid (`Obs. #8` non-vanishing!)
			currentServerRoom = updatedSolidRoom;
			await act(async () => {
				sse.push("record-changed", { chatId: "chat_lesson_live" });
				await new Promise((r) => setTimeout(r, 30));
			});
			assert.equal(roomFetchCount, 2);
			assert.ok(
				fixture.document.body.textContent?.includes("Lesson · Step solid"),
				"Obs. #8: Lesson header transitions cleanly to Lesson · Step solid (never reverts to Teaching)",
			);
			const strip = fixture.document.querySelector('[data-testid="unit-completion-return-strip"]');
			assert.ok(strip, "Obs. #8: Return/next-step strip must remain visible when step turns solid");
			assert.ok(
				strip.querySelector('[data-testid="unit-completion-next-step"]')?.textContent?.includes("1.2 Ternary Coding"),
				"Next step CTA renders cleanly",
			);
			assert.ok(
				strip.querySelector('[data-testid="unit-completion-back-link"]'),
				"Back to curriculum link remains present",
			);
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});

	it("renders all 4 non-color-only objective states with sr-only labels in CurriculumContextCard and pre-reset read-only banner (A-2)", async () => {
		const roomWithAll4: UnitRoomSnapshot = {
			curriculumId: "c_4",
			curriculumTitle: "Logic",
			unitId: "u_4",
			stepCode: "1.1",
			unitTitle: "Quantifiers",
			unitSummary: "Work with universal and existential quantifiers.",
			role: "lesson",
			unitStatus: "explored",
			isPreResetChat: true,
			objectives: [
				{ id: "o_solid", text: "Solid goal", status: "demonstrated", visualState: "solid" },
				{ id: "o_gap", text: "Gap goal", status: "gap", visualState: "gap" },
				{ id: "o_cov", text: "Covered goal", status: "unassessed", visualState: "lesson_covered" },
				{ id: "o_unseen", text: "Unseen goal", status: "unassessed", visualState: "unseen" },
			],
			demonstratedCount: 1,
			totalObjectives: 4,
			prereqTitles: [],
			materialCount: 0,
			revisitFlaggedReason: null,
			revisitDueNow: false,
			revisitStage: 0,
			bankedProblems: [],
			activePracticeChat: null,
			latestLessonChatId: null,
			skipOutcome: null,
			nextStep: null,
			curriculumHref: "/curricula/c_4?unit=u_4",
		};
		const cardHtml = renderToStaticMarkup(<CurriculumContextCard unitRoom={roomWithAll4} />);
		assert.ok(cardHtml.includes("1 of 4 solid"));

		// Pre-reset read-only notice & expanded 4-state marks inside ChatFromSeed (`A-2`)
		const seedJson = serializeSessionSeed({
			chatId: "chat_pre_reset",
			title: "Quantifiers",
			kind: "teach",
			initialPluginDisabled: false,
			initialMessages: [],
			initialHasMore: false,
			initialOldestSeq: 0,
			initialTotalMessages: 0,
			initialPrefixPhase: "teach",
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialConfigured: true,
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: false,
			initialCompanionWidthPx: 320,
			initialUnitRoomSnapshot: roomWithAll4,
		});
		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<ChatFromSeed seedJson={seedJson} />,
				{
					pathname: "/chat/chat_pre_reset",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/chat/chat_pre_reset"),
					fetch: async () => Response.json({ providers: [], models: [], slots: {}, threads: [], jobs: [] }),
				},
			);
			const toggle = fixture.document.querySelector<HTMLButtonElement>('[data-testid="curriculum-context-toggle"]');
			assert.ok(toggle, "Must find From your path toggle");
			await fixture.click(toggle);
			const bodyText = fixture.document.querySelector('[data-testid="curriculum-context-body"]')?.textContent ?? "";
			assert.ok(bodyText.includes(VOICE.curricula.objectiveStates.solid), "Solid sr-only label renders");
			assert.ok(bodyText.includes(VOICE.curricula.objectiveStates.gap), "Gap sr-only label renders");
			assert.ok(bodyText.includes(VOICE.curricula.objectiveStates.lesson_covered), "Lesson-covered sr-only label renders");
			assert.ok(bodyText.includes(VOICE.curricula.objectiveStates.unseen), "Unseen sr-only label renders");
			const notice = fixture.document.querySelector('[data-testid="pre-reset-chat-notice"]');
			assert.ok(notice, "A-2: Pre-reset sitting must render quiet read-only notice banner");
			assert.ok(notice.textContent?.includes(VOICE.curricula.preResetChatNotice));
			assert.ok(fixture.document.querySelector('[data-testid="pre-reset-back-link"]'));
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});

// ─── Group 4: CurriculumStepSheet & Studio (N8, D16, A-1, A-8) ──────────────

describe("CS-WS2 Group 4 — CurriculumStepSheet (N8, D16, A-1, A-8) & Wire Contract { problemId, fresh: true }", () => {
	it("shows Quick revisit on structural gap with spacedRevisits=false (N8), solid worked-in-lesson bridge, Next step link, Resume practice (k/N) & O(1) Past sittings tallies", () => {
		const u1Flagged = makeUnit({
			id: "u1",
			slug: "step-1",
			title: "Balance Basics",
			status: "solid",
			revisitFlaggedReason: "Gap spotted while practicing step 1.2.",
			resetAtMs: Date.parse("2026-06-14T00:00:00.000Z"),
			objectives: [
				{ id: "o1", text: "Goal 1", status: "demonstrated" },
				{ id: "o2", text: "Goal 2", status: "demonstrated" },
			],
		});
		const u2Next = makeUnit({ id: "u2", slug: "step-2", title: "Ternary Bounds", orderIndex: 1, prereqIds: ["u1"] });
		const workedProblem = makeProblem({
			id: "prob_worked",
			unitId: "u1",
			label: "Exercise 1",
			usedInLesson: true,
			solvedCleanCount: 0,
		});
		const sessions: CurriculumUnitSessionLink[] = [
			{
				curriculumId: "c_ws2",
				unitId: "u1",
				chatId: "chat_old",
				role: "lesson",
				createdAt: "2026-06-13T10:00:00.000Z",
				chatTitle: "Old Attempt",
				planComplete: true,
			},
			{
				curriculumId: "c_ws2",
				unitId: "u1",
				chatId: "chat_lesson_done",
				role: "lesson",
				createdAt: "2026-06-15T09:00:00.000Z",
				chatTitle: "Balance Basics",
				planComplete: true,
			},
			{
				curriculumId: "c_ws2",
				unitId: "u1",
				chatId: "chat_prac_active",
				role: "practice",
				createdAt: "2026-06-15T10:00:00.000Z",
				chatTitle: "Practice: Balance Basics",
				practiceSummary: { concludedCount: 3, cleanCount: 1, ended: false },
			},
			{
				curriculumId: "c_ws2",
				unitId: "u1",
				chatId: "chat_prac_done",
				role: "practice",
				createdAt: "2026-06-15T11:00:00.000Z",
				chatTitle: "Practice: Final",
				practiceSummary: { concludedCount: 3, cleanCount: 3, ended: true },
			},
		];

		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={2}
					milestones={[{ id: "m1", title: "Foundations", orderIndex: 0 }]}
					unit={u1Flagged}
					allUnits={[u1Flagged, u2Next]}
					upNextUnitIds={["u2"]}
					sessions={sessions}
					unitProblems={[workedProblem]}
					spacedRevisitsEnabled={false}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;

		// N8: Structural gap switches primary CTA to Quick revisit even when spacedRevisitsEnabled=false
		const primaryBtn = doc.querySelector('[data-testid="step-primary-action"]');
		assert.ok(primaryBtn?.textContent?.includes(VOICE.curricula.quickRevisit), "N8: structural gap must render Quick revisit primary CTA");

		// Quiet bridge caption for solid + 0 solved banked + usedInLesson=true
		const bridge = doc.querySelector('[data-testid="step-solid-worked-bridge"]');
		assert.ok(bridge?.textContent?.includes(VOICE.curricula.solidWorkedInLessonBridge));

		// Walkable Next step link
		const nextLink = doc.querySelector('[data-testid="step-next-step-link"]');
		assert.ok(nextLink?.textContent?.includes("1.2"));
		assert.ok(nextLink?.textContent?.includes("Ternary Bounds"));

		// O(1) Past sittings tallies + Before reset badge
		assert.equal(doc.querySelector('[data-testid="step-sitting-tally-chat_old"]')?.textContent, "Before reset");
		assert.equal(doc.querySelector('[data-testid="step-sitting-tally-chat_lesson_done"]')?.textContent, "Plan complete");
		assert.equal(
			doc.querySelector('[data-testid="step-sitting-tally-chat_prac_active"]')?.textContent,
			"1 of 3 solved · active",
		);
		assert.equal(
			doc.querySelector('[data-testid="step-sitting-tally-chat_prac_done"]')?.textContent,
			"3 solved · finished",
		);

		// Resume practice (k/N) primary CTA when unfinished post-reset Practice sitting exists
		const uExplored = makeUnit({
			id: "u1",
			slug: "step-1",
			title: "Balance Basics",
			status: "explored",
			objectives: [
				{ id: "o1", text: "G1", status: "demonstrated" },
				{ id: "o2", text: "G2", status: "unassessed" },
				{ id: "o3", text: "G3", status: "unassessed" },
			],
		});
		const resumeHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumStepSheetBody
					currentRevision={2}
					unit={uExplored}
					allUnits={[uExplored]}
					upNextUnitIds={[]}
					sessions={[
						{
							curriculumId: "c_ws2",
							unitId: "u1",
							chatId: "chat_prac_active",
							role: "practice",
							createdAt: NOW,
							practiceSummary: { concludedCount: 1, cleanCount: 1, ended: false },
						},
					]}
					spacedRevisitsEnabled={false}
					launchingAction={null}
					onLaunch={() => {}}
					onDismissRevisit={() => {}}
					onSelectUnit={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const resumeDoc = parseHTML(resumeHtml).document;
		assert.ok(
			resumeDoc.querySelector('[data-testid="step-primary-action"]')?.textContent?.includes("Resume practice (1/3)"),
			"Unfinished post-reset practice sitting must surface Resume practice (1/3) primary CTA",
		);
	});

	it("wires clickable banked problems to POST /start-practice { problemId, fresh: true } and disables sibling launches while in-flight (D16, A-8)", async () => {
		const p1 = makeProblem({ id: "prob_1", unitId: "u1", label: "Ex. 1", title: "Nine coins" });
		const p2 = makeProblem({ id: "prob_2", unitId: "u1", label: "Ex. 2", title: "Twelve coins" });
		const snap = makeSnapshot({
			sessions: [
				{
					curriculumId: "c_ws2",
					unitId: "u1",
					chatId: "chat_prac_open",
					role: "practice",
					createdAt: NOW,
					practiceSummary: { concludedCount: 1, cleanCount: 1, ended: false },
				},
			],
			problemsByUnit: { u1: [p1, p2] },
		});
		const archSeed = serializeSessionSeed({
			chatId: "chat_arch_ws2",
			title: "Weighing Puzzles",
			kind: "curriculum-architect",
			initialPluginDisabled: false,
			initialMessages: [],
			initialHasMore: false,
			initialOldestSeq: 0,
			initialTotalMessages: 0,
			initialPrefixPhase: "probe",
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialConfigured: true,
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: false,
			initialCompanionWidthPx: 320,
		});

		const postedBodies: Array<{ url: string; body: unknown }> = [];
		let releaseFetch!: () => void;
		const inFlightPromise = new Promise<void>((resolve) => {
			releaseFetch = resolve;
		});

		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			fixture = await mountPluginChrome(
				{ activate() {} },
				<SearchParamsContext.Provider value={new URLSearchParams()}>
					<CurriculumStudio initialSnapshot={snap} architectSeedJson={archSeed} />
				</SearchParamsContext.Provider>,
				{
					pathname: "/curricula/c_ws2",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/curricula/c_ws2"),
					fetch: async (input, init) => {
						const url = String(input);
						if (url.endsWith("/start-practice") && init?.method === "POST") {
							const parsed = init.body ? JSON.parse(String(init.body)) : {};
							postedBodies.push({ url, body: parsed });
							if (postedBodies.length === 1) {
								await inFlightPromise;
							}
							return Response.json({
								chatId: `chat_new_${postedBodies.length}`,
								resumed: false,
								suggestedOpeningPrompt: "Let's practice Ex. 2.",
							});
						}
						return Response.json({ providers: [], models: [], slots: {} });
					},
				},
			);

			// Open StepSheet for u1
			const stepBtn = fixture.document.querySelector<HTMLButtonElement>('[data-testid="atlas-step-step-1"]');
			assert.ok(stepBtn, "Must find step 1 card");
			await fixture.click(stepBtn);

			// Expand Practice problems disclosure
			const probToggle = fixture.document.querySelector<HTMLButtonElement>('[data-testid="step-problems-toggle"]');
			assert.ok(probToggle, "Must render Practice problems disclosure");
			await fixture.click(probToggle);

			const btn1 = fixture.document.querySelector<HTMLButtonElement>('[data-testid="step-problem-launch-prob_1"]');
			const btn2 = fixture.document.querySelector<HTMLButtonElement>('[data-testid="step-problem-launch-prob_2"]');
			assert.ok(btn1 && btn2, "Both banked problems must render as semantic buttons");
			assert.equal(btn2.getAttribute("aria-label"), "Practice Ex. 2");
			assert.ok(btn2.className.includes("[@media(pointer:coarse)]:min-h-11"), "A-8 coarse-pointer 44px target");

			// Click problem 2 — keep POST in-flight and verify sibling button disables immediately
			await fixture.click(btn2);
			assert.equal(btn1.disabled, true, "Sibling banked problem must disable while launch is in-flight");
			assert.equal(btn2.disabled, true, "Clicked banked problem must disable while launch is in-flight");

			releaseFetch();
			await act(async () => {
				await new Promise((r) => setTimeout(r, 25));
			});

			assert.equal(postedBodies.length, 1);
			assert.equal(postedBodies[0]!.url, "/api/curricula/c_ws2/units/u1/start-practice");
			assert.deepEqual(
				postedBodies[0]!.body,
				{ problemId: "prob_2", fresh: true },
				"CRITICAL WIRE CONTRACT: clickable banked problem MUST POST { problemId, fresh: true }",
			);

			// Open ⋯ overflow menu and trigger "Start new practice sitting" -> MUST POST { fresh: true }
			const moreBtn = fixture.document.querySelector<HTMLButtonElement>('[data-testid="step-sheet-more"]');
			assert.ok(moreBtn, "Must find StepSheet ⋯ menu button");
			await fixture.click(moreBtn);
			const freshPracticeItem = fixture.document.querySelector<HTMLButtonElement>('[data-testid="step-menu-fresh-practice"]');
			assert.ok(freshPracticeItem, "⋯ menu must expose Start new practice sitting when an active practice exists");
			await fixture.click(freshPracticeItem);
			await act(async () => {
				await new Promise((r) => setTimeout(r, 25));
			});
			assert.equal(postedBodies.length, 2);
			assert.deepEqual(
				postedBodies[1]!.body,
				{ fresh: true },
				"Start new practice sitting MUST POST { fresh: true }",
			);
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});

// ─── Group 5: Headline Counts, Dual-Tone Rule, Sidebar Groups & DraftStudio ──

describe("CS-WS2 Group 5 — Headline Counts (Obs. #3), Dual-Tone Rule, Sidebar JOIN & DraftStudio (D10)", () => {
	it("formats exploredOnly counts cleanly across TopBar, FolioChapterHeader dual-tone rule, active explored whispers & HomeGreeting", () => {
		assert.equal(formatCurriculumProgressCount(0, 6, 0), "0 of 6 solid");
		assert.equal(formatCurriculumProgressCount(0, 6, 1), "0 of 6 solid · 1 explored");
		assert.equal(formatCurriculumProgressCount(2, 6, 1), "2 of 6 solid · 1 explored");

		const snap = makeSnapshot();
		const topBarHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CurriculumTopBar
					curriculum={snap.curriculum}
					completedCount={0}
					totalUnits={6}
					exploredOnlyCount={1}
					nextUpcomingRevisitLabel={null}
					activeView="path"
					pathView="atlas"
					isNarrow={false}
					sources={[]}
					turns={[]}
					contextTokens={null}
					cliContextWindow={null}
					onSelectView={() => {}}
					onChangePathView={() => {}}
					onCommitRename={() => {}}
					onRequestDelete={() => {}}
					onRefreshSnapshot={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.ok(topBarHtml.includes("0 of 6 solid · 1 explored"), "CurriculumTopBar must show explored count");

		// Dual-tone 1.5px rule in FolioChapterHeader + active ink explored whispers
		const uSolid = makeUnit({ id: "us", slug: "s", title: "Solid Step", orderIndex: 0, status: "solid" });
		const uExplored0 = makeUnit({ id: "ue0", slug: "e0", title: "Explored Cold", orderIndex: 1, status: "explored" });
		const uExplored1 = makeUnit({
			id: "ue1",
			slug: "e1",
			title: "Explored Partial",
			orderIndex: 2,
			status: "explored",
			objectives: [
				{ id: "a", text: "A", status: "demonstrated" },
				{ id: "b", text: "B", status: "unassessed" },
				{ id: "c", text: "C", status: "unassessed" },
			],
		});
		const layout = computeCurriculumFolioLayout({
			milestones: snap.curriculum.milestones,
			units: [uSolid, uExplored0, uExplored1],
		});
		const chHtml = renderToStaticMarkup(
			<FolioChapterHeader chapter={layout.chapters[0]!} collapsed={false} onToggle={() => {}} />,
		);
		const chDoc = parseHTML(chHtml).document;
		assert.ok(chHtml.includes("1 of 3 solid · 2 explored"));
		assert.ok(chDoc.querySelector('[data-testid="chapter-rule-solid-m1"]'), "Dual-tone rule renders solid segment");
		assert.ok(chDoc.querySelector('[data-testid="chapter-rule-explored-m1"]'), "Dual-tone rule renders muted explored segment");

		const whisper0 = restingStatusWhisper(uExplored0, false, false, null, "unchanged");
		assert.deepEqual(whisper0, { text: "Explored · 3 to check", tone: "active" });
		const whisper1 = restingStatusWhisper(uExplored1, false, false, null, "unchanged");
		assert.deepEqual(whisper1, { text: "Explored · 1/3 solid", tone: "active" });

		// HomeGreeting formats exploredOnlyUnits and Plan complete
		const currSummary: CurriculumSummary = {
			id: "c_1",
			title: "Weighing",
			goal: "Puzzles",
			status: "active",
			architectChatId: "arch",
			currentRevision: 1,
			totalUnits: 6,
			completedUnits: 0,
			exploredUnits: 1,
			exploredOnlyUnits: 1,
			hasPendingPatch: false,
			nextUnit: null,
			createdAt: NOW,
			updatedAt: NOW,
		};
		const homeCurrHtml = renderToStaticMarkup(
			<HomeGreeting initialRows={[]} initialCurricula={[currSummary]} nowMs={NOW_MS} />,
		);
		assert.ok(homeCurrHtml.includes("0 of 6 solid · 1 explored"));

		const completeLessonRow: ChatListItem = {
			id: "chat_done",
			title: "Twelve Coins",
			createdAt: NOW,
			updatedAt: NOW,
			kind: "teach",
			messageCount: 10,
			phase: "teach",
			pendingQuestion: false,
			pendingProblem: false,
			planComplete: true,
			busy: false,
			compacting: false,
		};
		const homeChatHtml = renderToStaticMarkup(
			<HomeGreeting initialRows={[completeLessonRow]} initialCurricula={[]} nowMs={NOW_MS} />,
		);
		assert.ok(homeChatHtml.includes("Plan complete"), "HomeGreeting must render Plan complete cleanly");
	});

	it("joins step code [1.1], unitStatus, planComplete & O(1) practice tallies in listChats() and renders them in SessionRow", () => {
		useIsolatedDataDir("lh-ws2-sidebar-join-");
		const created = createDraftCurriculum({ title: "Weighing", goal: "Balance" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Weighing",
			goal: "Balance",
			units: [{ slug: "coins", title: "Twelve Coins", objectives: ["Solve 12 coins"] }],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;
		const prac = startUnitSession({ curriculumId: created.curriculum.id, unitId: u1.id, role: "practice" });

		const listed = chatStore.listChats({ kind: "practice" });
		const row = listed.find((c) => c.id === prac.chat.id);
		assert.ok(row, "Linked practice chat must appear in listChats");
		assert.equal(row.curriculumStepCode, "1.1", "SQL LEFT JOIN + batched coord resolution populates [1.1]");
		assert.equal(row.curriculumUnitStatus, "not_started");
		assert.equal(row.curriculumRole, "practice");

		const item: ChatListItem = {
			...row,
			practiceConcludedCount: 3,
			practiceCleanCount: 1,
			practiceEnded: false,
			busy: false,
			compacting: false,
		};
		assert.ok(sessionMeta(item, new Date(NOW_MS)).includes("1/3 solved"));
		const rowHtml = renderToStaticMarkup(<SessionRow chat={item} active={false} onOpen={() => {}} now={new Date(NOW_MS)} />);
		assert.ok(rowHtml.includes("[1.1]"), "SessionRow renders [1.1] step code badge");
		assert.ok(rowHtml.includes("1/3 solved"), "SessionRow renders O(1) sitting tally");
	});

	it("shows compiling indicator while indexing materials and dismissible post-compile composer-seed chip in CurriculumDraftStudio (D10)", async () => {
		const draftSnap = makeSnapshot({
			curriculum: {
				...makeSnapshot().curriculum,
				status: "draft",
			},
			sources: [
				{
					curriculumId: "c_ws2",
					corpusSourceId: "src_book",
					contextMode: "full",
					addedAt: NOW,
					source: {
						id: "src_book",
						title: "Puzzle Book.pdf",
						format: "pdf",
						storageKind: "blob",
						fileSizeBytes: 50_000,
						outline: [],
						createdAt: NOW,
						updatedAt: NOW,
					},
					dossier: {
						compileStatus: "running",
						windowsTotal: 4,
						windowsDone: 2,
						extractedProblemCount: 0,
						transcribedPageCount: 0,
					},
				},
			],
			problemsByUnit: {},
		});

		const draftSeed = {
			chatId: "chat_arch_ws2",
			title: "Weighing Puzzles",
			kind: "curriculum-architect" as const,
			initialPluginDisabled: false,
			initialMessages: [],
			initialHasMore: false,
			initialOldestSeq: 0,
			initialTotalMessages: 0,
			initialPrefixPhase: "probe" as const,
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialConfigured: true,
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: false,
			initialCompanionWidthPx: 320,
		};

		const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
		Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

		const seededPrompts: string[] = [];
		let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
		try {
			// 1. While compiling: quiet Indexing materials (2/4)… pill renders, post-compile chip hidden.
			fixture = await mountPluginChrome(
				{ activate() {} },
				<ActivityProvider>
					<CurriculumDraftStudio
						initialSeed={draftSeed}
						curriculum={draftSnap.curriculum}
						units={draftSnap.units}
						sources={draftSnap.sources}
						problemsByUnit={draftSnap.problemsByUnit}
						upNextUnitIds={draftSnap.upNextUnitIds}
						shapingFullMapOpen={false}
						activating={false}
						architectBusy={false}
						shapingCompanionPanels={[]}
						composerSeed={null}
						onSeedComposer={(text) => seededPrompts.push(text)}
						onCloseFullMap={() => {}}
						onActivate={() => {}}
						onRefreshSnapshot={() => {}}
						onRenameTitle={() => {}}
						onBusyChange={() => {}}
						onBeforeSendAttachments={async () => {}}
					/>
				</ActivityProvider>,
				{
					pathname: "/curricula/c_ws2",
					prepareDom: (dom) => prepareChatDom(dom, "http://fixture/curricula/c_ws2"),
					fetch: async () => Response.json({ jobs: [], extractions: [], corpusCompilations: [], providers: [], models: [], slots: {} }),
				},
			);

			const pill = fixture.document.querySelector('[data-testid="draft-compiling-indicator"]');
			assert.ok(pill, "DraftStudio must show quiet compiling indicator while dossier is running");
			assert.ok(pill.textContent?.includes("Indexing materials (2/4)…"));
			assert.equal(fixture.document.querySelector('[data-testid="draft-material-index-ready"]'), null);

			// 2. After compilation finishes with 12 extracted problems & 0 linked: show dismissible composer-seed chip.
			const readySources = [
				{
					...draftSnap.sources[0]!,
					dossier: {
						compileStatus: "ready" as const,
						windowsTotal: 4,
						windowsDone: 4,
						extractedProblemCount: 12,
						transcribedPageCount: 0,
					},
				},
			];
			await fixture.render(
				<ActivityProvider>
					<CurriculumDraftStudio
						initialSeed={draftSeed}
						curriculum={draftSnap.curriculum}
						units={draftSnap.units}
						sources={readySources}
						problemsByUnit={{}}
						upNextUnitIds={draftSnap.upNextUnitIds}
						shapingFullMapOpen={false}
						activating={false}
						architectBusy={false}
						shapingCompanionPanels={[]}
						composerSeed={null}
						onSeedComposer={(text) => seededPrompts.push(text)}
						onCloseFullMap={() => {}}
						onActivate={() => {}}
						onRefreshSnapshot={() => {}}
						onRenameTitle={() => {}}
						onBusyChange={() => {}}
						onBeforeSendAttachments={async () => {}}
					/>
				</ActivityProvider>,
			);

			assert.equal(fixture.document.querySelector('[data-testid="draft-compiling-indicator"]'), null);
			const seedChip = fixture.document.querySelector<HTMLButtonElement>('[data-testid="draft-material-index-seed-chip"]');
			assert.ok(seedChip, "Post-compile chip must appear when extracted problems > 0 and linked === 0");
			assert.ok(seedChip.textContent?.includes("Material index ready (12 problems) · Ask architect to link them"));

			// Clicking seeds composer draft without auto-submitting
			await fixture.click(seedChip);
			assert.equal(seededPrompts.length, 1);
			assert.ok(seededPrompts[0]!.includes("12 extracted problems"));

			// Dismiss button hides the chip cleanly
			const dismissBtn = fixture.document.querySelector<HTMLButtonElement>('[data-testid="draft-material-index-dismiss"]');
			assert.ok(dismissBtn);
			await fixture.click(dismissBtn);
			assert.equal(fixture.document.querySelector('[data-testid="draft-material-index-ready"]'), null);
		} finally {
			await fixture?.close();
			if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver);
			else Reflect.deleteProperty(globalThis, "ResizeObserver");
		}
	});
});
