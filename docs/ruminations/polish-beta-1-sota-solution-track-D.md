# Chalk & Sky — Beta-1 Bottom-Up SOTA Solution Architecture: Track D (`C11`–`C12`)

**Document Role:** Independent Principal Solution Architect Specification — **Track D (Outer Curriculum Loop: Curriculum Studio, Spatial Path Views, Mastery State Machine & Spaced Repetition)**  
**Date:** 2026-12-29  
**Repository Baseline:** `chalk-and-sky` (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Master Forensic Brief:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) *(Calibration Rubric, §1, §2, §3 Track D, §4 `CW` & 6 Invariants, §5 $N \times N$, §6 Journey 2, §7 Problem Clusters, §8 Curriculum Checklist #1–#7)*  
**Architect Dispatch Brief:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md#prompt-4-of-8--track-d-solution-architect-outer-curriculum-loop--studio-state-machine--spaced-repetition-c11-c12)  
**Owned Cogs:** `C11` (Curriculum Studio & Spatial Path Views — Folio, Syllabus, Path, Discuss, Revisions), `C12` (Curriculum State Machine, Mastery Ledger & Spaced Repetition)  
**Status:** Ready for Chief Weave & Synthesis Adjudication (Architect #8) — **Zero application code modified; `smoke-data/` queried read-only on an ephemeral OS temp copy that was deleted immediately.**

> **Architectural Thesis:**  
> Track D owns the **Outer Epistemic Loop** that differentiates Chalk & Sky from single-session AI tutors. Thanks to `CS-WS1..5` (`workbench.db v13`), its commutative mastery core (`foldUnitMasteryState`, `resolveUnitRoomLifecycle`, `resetAtMs`/`skipValidAfterMs` watermarks, live `UnitRoomSnapshot`) already operates near **`8.8 / 10`**. Yet three deep fractures drag Track D's aggregate down to **`7.25 / 10`** (`C11: 7.2`, `C12: 7.3`, with **Spaced Repetition at `4.5 / 10`**):
> 1. **A 72.5% DAG Visibility Blind Spot:** Independent SQLite forensics across all 6 real curricula in `smoke-data/` reveal that **`95 of 131` (`72.5%`) prerequisite edges are cross-chapter edges** — dropped by `FolioChapterConnectors` and completely omitted from `FolioDeskSlip` — while **`14 of 26` (`53.8%`) chapters** start with a root parallel tier that silently drops `"Take in any order"`, Syllabus flattens parallel structure, and Draft `View full map` is dead/unclickable.
> 2. **Untested Zero-Live-Run State-Machine Holes:** With **`0` live `skip_challenge` sessions** and **`0` live revisit executions** in `smoke-data/`, static code tracing uncovered **four concrete P0/P1 Skip Challenge & mastery defects** (single-problem objective-reuse loophole in `skip_challenge_passed`, LLM-callable `outcome: "dismissed"` bypass, pre-reset & crash-window direct DB writes in `markSkippedVerified`, and `skipped_verified` immunity to subsequent Practice gaps) alongside the headline `bypassed` count contradiction (`"Complete"` beside `"4 of 5 solid"`).
> 3. **An Embryonic, Dark Spaced-Repetition Engine:** Shipping `spacedRevisits: false` atop a fixed Cepeda `[3, 10, 28, 75]` ladder with frozen `nowMs`, flat `+7d` snooze, 1-hop remediation, and zero FSRS/FIRe leaves Chalk & Sky's multi-week retention promise half-unwired.
>
> This specification protects **100% of `CS-WS1..5` invariants**, keeps `workbench.db` cleanly on **`v13` (zero DDL migration)**, introduces **pure TypeScript FSRS-6 + DAG FIRe (Fractional Implicit Repetition)** with calm Quiet-Study-Desk UX, closes every Skip Challenge and revision-history gap, and lifts Track D from **`7.25 → 9.30 / 10`** under strict Beta-1 feature freeze.

---

## Section 1 — Independent Empirical Verification Ledger

Every `file:line` claim in [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) for `C11` and `C12` was independently verified against `main` source files and an ephemeral read-only copy of `smoke-data/workbench.db` (`PRAGMA user_version = 13`).

### 1.1 Independent Temp-Copy `smoke-data/workbench.db` (`v13`) Audit

Queried across all **6 curricula (`86` units, `133` curriculum problems, `131` DAG edges, `8` revision snapshots, `11` linked unit sessions, `480` architect chat messages)**:

| Curriculum (`id`) | Status / Rev | Units | Status Distribution | Total / Cross-Chapter Edges | Root-Parallel Chapters | Problems (`banked` / corpus-bound / blank labels) | Revisions (Bytes) | Arch Msgs | Revisit / Skip / Notes |
|---|---|---:|---|---|---|---|---|---|---|
| **Dynamic Programming from First Principles (CF ≤ 2000)** (`curr_my7pqimz_22de42ec`) | `active` / `r2` | `12` | `1 in_progress`, `11 not_started` | **`17` / `15` (`88.2%`)** | `2 / 4` | `47` (`47` / `47` / `0`) | `2` (`32.8 KB`, `37.3 KB`) | `73` | `0` due · `0` skip · `0` notes |
| **Questions on Weighing (Chapter 3)** (`curr_my6txz8l_32ad8b4b`) | `active` / `r1` | `6` | `2 solid`, `4 not_started` | **`6` / `5` (`83.3%`)** | `2 / 3` | `18` (`18` / `0` / `0`) | `1` (`17.7 KB`) | `65` | `2` due (`12-31`, `01-01`, stage `1`) · `0` skip · `0` notes |
| **Mechanics: Intuition, First Principles & Rigor** (`curr_my2lz7u5_e6c74532`) | `active` / `r2` | `17` | `1 partial`, `1 in_progress`, `15 not_started` | **`22` / `9` (`40.9%`)** | `1 / 5` | `68` (`68` / `39` / `24`) | `2` (`61.6 KB`, `62.5 KB`) | **`173`** | `0` due · `0` skip · `0` notes |
| **Parity: Mathematical Circles** (`curr_my0jjl59_406299fc`) | `active` / `r1` | `13` | `13 not_started` | **`22` / `15` (`68.2%`)** | `1 / 4` | `0` | `1` (`13.9 KB`) | `17` | `0` due · `0` skip · `0` notes |
| **Dynamic Programming: From First Recurrences…** (`curr_my14vlnz_111357d9`) | `active` / `r1` | `20` | `1 in_progress`, `19 not_started` | **`30` / `24` (`80.0%`)** | `4 / 5` | `0` | `1` (`20.8 KB`) | **`119`** | `0` due · `0` skip · `0` notes |
| **Fermi Problems: The Art of Estimation** (`curr_my14isqp_de83a553`) | `active` / `r1` | `18` | `1 in_progress`, `17 not_started` | **`34` / `27` (`79.4%`)** | `4 / 5` | `0` | `1` (`22.5 KB`) | `33` | `0` due · `0` skip · `0` notes |
| **TOTAL (`6` curricula)** | `6 active` (`0 archived`) | **`86`** | `2 solid`, `1 partial`, `4 in_progress`, `79 not_started` | **`131` / `95` (`72.5%` cross-chapter!)** | **`14 / 26` (`53.8%`!)** | **`133` (`133 banked`, `0 generated-drill`)** | **`8` (`269.1 KB` write-only)** | **`480`** | `2` future due · `0` flags · **`0` skips** · `0` resets · `0` notes |

**Additional Empirical Forensics Verified Directly in `smoke-data/`:**
- **DP Architect 11-Call Inspect Loop (`chat_my7pqimy_2db5bb6a`, `73` msgs):**
  - `seq 36`: Architect called `curriculum_propose_draft` on an already-active curriculum → error (`seq 37`).
  - `seq 38`, `seq 44`: Called `curriculum_inspect({ scope: "overview" })` and `curriculum_inspect({ scope: "unit", unitRef: "1.1" })`.
  - **Turn `seq=5` (`chat_turns_usage`, `13` ACP steps, `antigravity:gemini-4-neon`):** Fired **11 sequential `curriculum_inspect({ scope: "unit" })` calls** (`1.2` through `4.1` at `seq 48, 50, 52, 54, 56, 58, 60, 62, 64, 66, 68`) + `curriculum_patch` (`seq 70`) + final reply, burning **`345,267 cacheReadTokens` + `17,446 inputTokens` + `6,557 outputTokens` + `471 reasoningTokens`** in ONE user turn.
- **Practice Concludes (`9` total across all `26` chats — all `9` curriculum-linked):**
  - Outcomes: `7 solved`, `2 solvedWithHints`, `0 surrendered`, `0 movedOn`.
  - Rungs: `7 null`, `2 R0`, `0 R1..R5`.
  - Miss classes: `8 null`, `1 execution`, **`0 structural`**.
  - `curriculum_unit_sessions`: `7 lesson`, `4 practice` (only `1` with `problem_id` set), **`0 skip_challenge`**.
- **Living Sky Attribution & Vectors:**
  - `sky_node_evidence` (`204` rows): `lesson_check:direct = 1`, `lesson_check:segment = 119`, `lesson_check:unit_fallback = 36`, `practice_conclude:direct = 21`, `practice_conclude:unit_fallback = 27` (`63 / 204 = 30.9%` fallback).
  - `vector_embeddings`: `1,344 corpus_chunk`, `86 curriculum_unit`, `117 sky_node`, **`0` root `curriculum` vectors**.
- **`smoke-data/settings.json`:** `curricula: { defaultView: "atlas" }` (`spacedRevisits` unset → resolves to `FACTORY_SETTINGS.curricula.spacedRevisits = false`).

---

### 1.2 `C11` Verification Ledger — Curriculum Studio & Spatial Path Views

| ID | Status | Claim / Finding | Independent Source & Empirical Proof (`main`) |
|---|---|---|---|
| `V-C11-01` | **Confirmed & Amplified** | Folio cross-chapter blind spot: `FolioChapterConnectors` drops inter-chapter edges, secondary cards cap chips at `.slice(0, 2)` on focus only, and **`FolioDeskSlip` NEVER renders cross-chapter prereqs/unlocks**. | `components/curricula/folio-connectors.tsx:53-55` (`if (!localSet.has(fromId)) continue`); `components/curricula/curriculum-atlas-primitives.tsx:664-777` (`showDeskSlip` branch ignores `crossChapterPrereqs` & `crossChapterUnlocks` props completely!), while `:860-877` renders them ONLY on `isHeroFocus` capped at `.slice(0, 2)` with zero `+N` overflow. **Empirical amplification (`V-C11-09`):** `95 / 131` (`72.5%`) of all real edges across `smoke-data/` are cross-chapter! |
| `V-C11-02` | **Confirmed & Quantified** | Root parallel tier drops `"Take in any order"`; `folio-connectors` silently drops edges where `y2 <= y1 + 2`. | `components/curricula/curriculum-atlas.tsx:148`: `{tIdx > 0 && tier.isParallel ? <FolioTierConnector nextIsParallel /> : null}` — drops the cue on **`14 of 26` (`53.8%`) real chapters** in `smoke-data/`! `components/curricula/folio-connectors.tsx:177`: `if (y2 <= y1 + 2) continue;` silently drops connectors whenever cards wrap horizontally or equal-height layouts compress. |
| `V-C11-03` | **Confirmed** | Syllabus flattens tiers, hides chapter summaries, truncates titles, lacks filter/search. | `components/curricula/curriculum-mobile-accordion.tsx:272` (`chapter.tiers.flatMap((t) => t.steps)` erases parallel structure), `:280` (`hideSummary`), `:366` (`truncate` clips long titles), zero filter/search strip, zero cross-chapter coord pills. |
| `V-C11-04` | **Confirmed** | Draft `View full map` is completely non-clickable. | `components/curricula/curriculum-draft-studio.tsx:314-339`: both `CurriculumMobileAccordion` and `CurriculumAtlas` receive `selectedUnitId={null} readOnly onSelectUnit={() => {}}` — impossible to inspect step objectives, summaries, anchors, or banked problems before clicking *Begin this path*. |
| `V-C11-05` | **Confirmed & Expanded** | Write-only `curriculum_revisions` graveyard (`0` UI, `0` rollback) **+ lossy problem snapshot**. | `src/store/curricula.ts:595, 732` writes snapshots (`8` rows / `269 KB` in `smoke-data/`); `app/api/curricula/[id]/revisions/route.ts` serves `GET`; zero UI or rollback route exists. **Newly discovered (`V-C11-10`):** `buildRevisionSnapshotPayload()` (`src/store/curricula.ts:246-254`) stores ONLY `{ id, label, title, corpusProblemId }` per problem — omitting `statement`, `modelSolution`, `usageHint`, `difficulty`, `objectiveIds`, `sourceAnchor`, so restoring a pre-patch snapshot after deleting inline problems would lose them unless enriched! |
| `V-C11-06` | **Confirmed & Expanded** | Discuss bypasses `SSR_TAIL_LIMIT` (`100%` eager hydration) **+ full-transcript client refetch on tab switch**. | `app/curricula/[id]/page.tsx:36, 50-54` calls `getChatForView(architectChatId)` and sets `initialMessages: architectChat.messages, initialHasMore: false` (hydrating all `173` msgs in Mechanics & `119` in DP-v1 eagerly, unlike `app/chat/[id]/page.tsx:46` `SSR_TAIL_LIMIT = 20`). **Also confirmed:** `components/curricula/curriculum-studio.tsx:261` fetches `/api/chats/[architectChatId]` without `?tailLimit=20` after Draft activation! |
| `V-C11-07` | **Confirmed** | Dec 29 DP Architect fired 11 sequential `curriculum_inspect` calls (`345,267` `cacheReadTokens`) in one turn. | Verified directly in `smoke-data/` (`chat_my7pqimy_2db5bb6a`, Turn `seq=5`, `seq 48–68` + `curriculum_patch` at `seq 70`). `src/agent/tools/curriculum-schemas.ts:13-29` allows only single `unitRef` for `scope: "unit"` — zero batch `unitRefs` or `"full"`/`"units"` detail mode. |
| `V-C11-08` | **Confirmed** | Dead/orphaned contracts (`learnerNotes`, `"archived"`), frozen `nowMs` on mount, zero lightweight manual edit. | `learner_notes`: full DB (`db.ts:390`), `PATCH` API (`units/[unitId]/route.ts:91`), delta-hash (`curriculum-sync-delta.ts:173`), context injection (`curricula-context.ts:285`), `curriculum_inspect` (`curriculum-inspect.ts:212`) — **`0` UI and `0/86` populated in `smoke-data/`**. `CurriculumStatus = "archived"`: `contracts/curriculum.ts:6`, `0/6` in `smoke-data/`, unreachable from UI. Frozen `nowMs`: `curriculum-studio.tsx:86`, `curriculum-atlas.tsx:221`, `curriculum-mobile-accordion.tsx:89`, AND `curriculum-step-sheet.tsx:321` (`V-C12-12`). Zero manual typo edit on step title/summary/objectives. |
| `V-C11-09` | **Newly Discovered** | **`72.5%` (`95/131`) of real DAG edges are cross-chapter.** | Direct temp-copy query of `smoke-data/workbench.db` across all 6 curricula (`86` units). Making intra-chapter connectors the only visible edges hides nearly three-quarters of the actual dependency graph. |
| `V-C11-10` | **Newly Discovered** | **`curriculum_revisions` snapshot omits full problem fields (`statement`, `modelSolution`, `objectiveIds`).** | `src/store/curricula.ts:246-254` serializes only 4 summary keys per problem, making lossless rollback impossible for inline problems until expanded. |
| `V-C11-11` | **Newly Discovered** | **`bypassCurriculumUnit` fails to clear `revisitDueAt` / `revisitFlaggedReason`.** | `src/server/curricula.ts:738-743` writes only `{ status: "bypassed" }`. Bypassing a step that had a structural gap flag or due revisit leaves `revisitFlaggedReason` / `revisitDueAt` stuck ON, causing `"Gap flagged"` / `"1 to revisit"` cues to haunt a deliberately set-aside step! |

---

### 1.3 `C12` Verification Ledger — State Machine, Mastery Ledger, Skip Challenge & Spaced Repetition

| ID | Status | Claim / Finding | Independent Source & Empirical Proof (`main`) |
|---|---|---|---|
| `V-C12-01` | **Confirmed** | Headline count contradiction on `bypassed` units (`"Complete"` beside `"4 of 5 solid"`). | Excludes `bypassed`: `src/core/curriculum-layout.ts:435-439` (`trackableCount`) & `src/server/curriculum-sync.ts:62` (`units.filter(u => u.status !== "bypassed")`). Includes `bypassed`: `src/store/curricula.ts:324` (`totalUnits: units.length`) & `components/curricula/curriculum-studio.tsx:669-670` (`totalUnits={units.length}`) → consumed by `CurriculumTopBar`, `CurriculaSidebarList`, and `HomeGreeting`. |
| `V-C12-02` | **Confirmed (Correction on `ts-fsrs`)** | Spaced Repetition (`4.5/10`): `spacedRevisits: false` default, fixed Cepeda `[3, 10, 28, 75]`, flat `+2d` for `R1..R5`, zero FIRe, flat `+7d` snooze, 1-hop remediation, Home capped at 1 cue. **Correction:** `ts-fsrs` is NOT an npm package in `package.json`. | `settings-types.ts:286` (`spacedRevisits: false`); `curriculum-revisit.ts:10, 50-56` (`[3, 10, 28, 75]`, `R1..R5` flat `+2d`); `curricula.ts:792` (`SNOOZE_DAYS = 7`); `curriculum-sync.ts:276-290` (direct `prereqIds` only); `home-greeting.tsx:223-240` (returns 1 candidate). **Correction:** `plugins/flashcards/package.json` has zero `ts-fsrs` dep; `plugins/flashcards/src/scheduler.cjs` ships a **192-line zero-dep pure-JS MIT FSRS-6 implementation** (`W[0..20]` adapted from `ts-fsrs 5.2.3 + 5.3.1`). |
| `V-C12-03` | **Confirmed** | Unprotected manual API `PATCH` overrides silently revert on next turn fold. | `app/api/curricula/[id]/units/[unitId]/route.ts:56-90` accepts arbitrary `status` (`solid`, `skipped_verified`, etc.) and `objectives`, yet `updateUnitManualProgress` (`src/server/curricula.ts:808-829`) only sets `manualStatusFloor: "explored"`. Any manually patched `solid` or objective edit reverts on the very next Lesson/Practice turn (`foldUnitMasteryState` passes `preserveManualWhenNoEvidence: false`). |
| `V-C12-04` | **Confirmed** | Dead `dontKnow` check for `explain` & dead `origin: "generated-drill"`. | `src/core/curriculum-mastery.ts:378` checks `details?.dontKnow === true` for `explain` (unreachable while `question-dock-footer.tsx:167` gates `"Not sure yet"` to `quiz` only). `contracts/curriculum.ts:87` & `db.ts:553` declare `"generated-drill"`, with `0` writers in codebase and `0/133` rows in `smoke-data/`. |
| `V-C12-05` | **Confirmed** | Banked problem smart-resume bypassed on EVERY click (`fresh: true`). | `components/curricula/curriculum-step-sheet.tsx:737` and `components/curricula/practice-agenda-panel.tsx:90` both hardcode `{ problemId: p.id, fresh: true }`, unconditionally skipping `findResumableUnitSession`'s `cleanProblemId` branch (`src/core/curriculum-watermarks.ts:346-352`). |
| `V-C12-06` | **Confirmed** | `0` live Skip Challenge runs and `0` live timed/flagged Revisit runs in `smoke-data/`. | Verified directly in `smoke-data/workbench.db`: `0` rows with `role = 'skip_challenge'`, `0` `revisit_flagged_reason`, `0` `missClass = 'structural'`, `2` Weighing units with future `revisit_due_at` (`2026-12-31`, `2027-01-01`). |
| `V-C12-07` | **Newly Discovered (P0 Skip Bug!)** | **Skip Challenge single-problem objective-reuse loophole.** | In `src/agent/tools/curriculum-skip.ts:31-62`, `findPersistedConclude()` returns `{ toolCallId, outcome, rung, retest, isSyntheticDismissal }` — **dropping `objectiveIds`!** In `createSkipChallengePassedTool` (`:160-200`), the server checks only that `row.concludeToolCallId` was a clean solve, **never verifying that that `conclude` (or its posed `problem`) actually targeted `row.objectiveId`!** An LLM can pose 1 problem testing `obj_1`, conclude cleanly, and pass `evidence: [{ objectiveId: "obj_1", concludeToolCallId: c1 }, { objectiveId: "obj_2", concludeToolCallId: c1 }, { objectiveId: "obj_3", concludeToolCallId: c1 }]` to certify the entire unit! |
| `V-C12-08` | **Newly Discovered (P0 Skip Bug!)** | **LLM-callable `outcome: "dismissed"` bypasses Skip Challenge failure gate.** | `src/agent/tools/practice.ts:334` exposes `Type.Literal("dismissed")` inside `concludeBaseHeadProps.outcome`, and `:405` sets `isSyntheticDismissal: input.outcome === "dismissed"`. If a model calls `conclude({ outcome: "dismissed" })` after a learner struggles in Skip Challenge, `hasAnyNonCleanConcludeInSitting()` (`curriculum-skip.ts:95`) ignores it and allows `skip_challenge_passed` to succeed! |
| `V-C12-09` | **Newly Discovered (P1 Skip Bug!)** | **`markSkippedVerified` ignores `resetAtMs` pre-reset chats, writes directly before `persistTurn`, and drops live intra-turn problem stats.** | `src/server/turn-dispatch.ts:720-781`: (1) `skip_challenge_passed` never checks `isSessionBeforeReset(unitLink.createdAt, unit.resetAtMs)` — calling it inside an archived pre-reset Skip Challenge chat still mutates current unit status to `skipped_verified`! (2) It mutates SQLite immediately inside tool `execute()`, BEFORE `persistTurn` writes the `toolResult` to `chat_messages` (a mid-turn abort/crash leaves `skipped_verified` in `curriculum_units` with no transcript proof, reverting silently on next sync); (3) its ad-hoc `statsByProblemId` loop reads only persisted `chat.messages`, missing any intra-turn `gate.conclusions`! |
| `V-C12-10` | **Newly Discovered (P1 State-Machine Asymmetry!)** | **`skipped_verified` unit stays `skipped_verified` even after a subsequent Practice/Revisit miss creates an active `"gap"`.** | `src/core/curriculum-mastery.ts:679-681`: `if (hasSurvivingSkipVerified) { status = "skipped_verified"; }` runs unconditionally BEFORE checking whether a later Practice sitting (`atMs > skipVerifiedAtMs`) recorded `isObjectivePracticeMiss(c)` and set an objective to `"gap"`! A `solid` unit demotes to `partial`/`explored` on a miss, while a `skipped_verified` unit falsely remains `"Tested out"` with a red gap objective inside! |
| `V-C12-11` | **Newly Discovered (P2 Revisit/Clock Bugs!)** | **`formatRevisitTemporalCue` omits completed-status guard; `CurriculumStepSheetBody` drops parent `nowMs` prop; snooze is fragile across re-folds.** | (1) `curriculum-atlas-primitives.tsx:96-110` omits `isUnitCompletedStatus(unit.status)` (unlike `curriculum-layout.ts:86`); (2) `curriculum-step-sidebar.tsx:125-140` never forwards its `nowMs` prop to `CurriculumStepSheetBody`, which allocates a second frozen `useState(() => Date.now())` at `:321` while `relativeAge()` calls unseeded `Date.now()`; (3) `dismissCurriculumUnitRevisit` (`curricula.ts:792`) writes `revisitDueAt = now + 7d` without recording a durable `snoozedUntilMs`, so `preserveSnooze` fails whenever `stage` advances or a session is deleted. |

---

### 1.4 Full Static End-to-End Trace of Zero-Live-Run Paths (Skip Challenge & Spaced Revisit)

Because `smoke-data/` contains **`0` live Skip Challenge runs** and **`0` live Revisit runs**, we traced every code path statically from UI trigger → API → agent tools → post-turn sync → projection → UI closure:

1. **Skip Challenge Pass Path:** `StepSheet ⋯ → Test out` → `POST .../start-skip-challenge` → `startUnitSession(role: "skip_challenge")` → `buildUnitContextText` lists unverified objective IDs → Practice agent poses `problem` with `objectiveIds` → learner answers cleanly → `conclude({ outcome: "solved", rung: "R0", retest: false })` → `buildLiveStepProgressEcho` (`curriculum-sync.ts:363`) folds `gate.conclusions` and tells LLM `"all remaining objectives passed; call skip_challenge_passed now (concludeToolCallIds: ...)"` → LLM calls `skip_challenge_passed` → `markSkippedVerified` writes `skipped_verified` + `initialSkipVerifiedRevisit` (`+3d`) → `persistTurn` → `syncCurriculumFromTurnEvent` re-folds → `UnitRoomSnapshot.skipOutcome = "passed"` → Lifecycle Cell 13 (`"Tested out"`, `nextActionMode: "disabled"`, CTA `"Next step"`).
   - **Exposed flaws along this path:** `V-C12-07` (objective reuse across 1 conclude), `V-C12-08` (model-callable `"dismissed"`), `V-C12-09` (pre-reset write + pre-`persistTurn` crash window + missing live problem stats), plus zero UI warning when requesting a hint in Skip Challenge that any `R1+` nudge disqualifies zero-hint test-out (Seam `D↔C-3`).
2. **Skip Challenge Partial-Fail / Hint-Fail Path:** Learner solves `obj_1` cleanly (`R0`), then needs `R1` hint or misses `obj_2` → `conclude` records non-clean solve → `buildLiveStepProgressEcho` sees `currentSittingHasFail = true` → emits `"zero-hint test-out cannot pass on this sitting (1/2 demonstrated; gap on obj_2)"` → if LLM still tries `skip_challenge_passed`, `hasAnyNonCleanConcludeInSitting` rejects it (`isError: true`) → `syncCurriculumFromTurnEvent` folds `obj_1 = demonstrated` (preserving partial verified credit!), `obj_2 = gap`, `status = "partial"` → `isPracticeTranscriptEnded` returns `true` (blocking resume on re-click!) → Lifecycle Cell 14 (`"Test-out not passed · 1/2 saved"`, CTA `"Start lesson"`).
   - **Verified invariant preserved:** Clean objectives earned before the miss are honestly saved (`partial`), unit status is capped below `solid` (`foldUnitMasteryState:675`), and clicking *Test out* again starts a fresh sitting (`findResumableUnitSession:326`).
3. **Skip Challenge Dismiss & Abort Paths:**
   - *User clicks Discard problem:* Server injects synthetic `dismiss_conclude_<id>` (`outcome: "dismissed"`). `collectCleanConcludeCalls` marks `isSyntheticDismissal = true`. Neither `hasNonCleanConclude` nor `hasAnyNonCleanConcludeInSitting` triggers; learner stays in sitting and can request another problem.
   - *User aborts mid-turn (`Esc`):* `stopReason === "aborted"` messages are ignored by `collectCleanConcludeCalls` and `auditSkipChallengeTranscript`. **Gap (`V-C12-09`):** If user aborts *after* `skip_challenge_passed` executed `markSkippedVerified()` but *before* `persistTurn` saved the `toolResult`, SQLite briefly shows `skipped_verified` without transcript backing until the next turn reverts it.
4. **Spaced Revisit & Structural Gap Path:**
   - *Timed due (`revisitDueAt <= nowMs`):* Currently dormant (`spacedRevisits: false`). When ON: `isUnitRevisitDue` lights up Home (`home-revisit-cue`, 1 unit max), Sidebar (`N to revisit`), TopBar (`Next revisit in N days` when upcoming), Atlas/Syllabus (`"N to revisit"` jump + ochre cue), `StepSheet` (`"Quick revisit"` primary CTA + `"Not right now"` dismiss), and `buildUnitContextText` injects `[Revisit Context]`. Clicking `"Quick revisit"` launches a **fresh** Practice chat (because `findResumableUnitSession:355` rejects old pre-revisit sittings!). Clean solve advances stage and updates `revisitDueAt`.
   - *Structural gap (`missClass === "structural"`):* `curriculum-sync.ts:276-290` flags direct `solid | skipped_verified` prereqs with `revisitFlaggedReason` + `revisitDueAt = nowIso`. Cleared cleanly on subsequent clean solve (`curriculum-sync.ts:251-258`) or `"Not right now"` (`dismissCurriculumUnitRevisit`).
   - **Exposed flaws along this path:** `V-C12-10` (post-skip miss leaves `skipped_verified` un-demoted), `V-C12-11` (stale `nowMs`, missing status guard in `formatRevisitTemporalCue`, fragile `+7d` snooze), `V-C11-11` (`bypass` doesn't clear revisit flags), and `V-C12-02` (no FSRS difficulty/stability, no FIRe DAG credit, no `R1–R2` vs `R3–R5` separation, no 2-hop transitive escalation).

---

## Section 2 — Explicit Cheque & Accountability Resolution Table

Every Track D broken cheque, orphaned scaffold, checklist item (`Curriculum #1–#7`), and Accountability Question is resolved into one explicit disposition: **Harden to SOTA**, **Simplify / Descope Honestly**, or **Explicitly Defer Post-Beta-1**.

### 2.1 Cheque, Orphaned Scaffold & Checklist Resolution Table

| Item / Cheque | Cog | Disposition | Concrete Architectural Resolution |
|---|---|---|---|
| **Curriculum #1 — Folio** (cross-chapter blind spot on `FolioDeskSlip` & cards, root parallel tier, `y2 <= y1 + 2` drop, frozen `nowMs`) | `C11` | **Harden to SOTA** | Render clickable cross-chapter portal pills (`← 1.2`, `→ 3.1`) on **BOTH `FolioDeskSlip` and `FolioStepCard`** (subtle at rest, expanded on hover/focus/select with `+N` overflow — solving the `72.5%` cross-chapter blind spot without SVG spaghetti); render `"Take in any order"` on `tIdx === 0` parallel tiers too; replace `y2 <= y1 + 2` silent drop with lateral S-curve fallback; drive all cues from shared 60s visibility-aware `useLiveClockMs()`. |
| **Curriculum #2 — Syllabus** (flattened tiers, hidden summaries, truncated titles, no filter/search) | `C11` | **Harden to SOTA** | Group parallel tiers inside a quiet left bracket + `"Parallel · any order"` inline cue; show 1-line summary teaser on desktop (`sm:block`) and allow 2-line wrap (`line-clamp-2`) on long titles; surface cross-chapter coord pills on focus; add a calm shared **Path Filter & Search bar** (`All · Ready · Gaps & Revisits · Unstarted` + instant filter) across both Folio & Syllabus. |
| **Curriculum #3 — Path: Draft `View full map`** (completely unclickable) | `C11` | **Harden to SOTA** | Wire `<CurriculumStepSidebar mode="draft-preview" />` into Draft `View full map` so clicking any drafted step opens a full read-only `StepSheet` (summary, objectives, prerequisites/unlocks, anchors, banked problems) with one calm footer action **`Ask to tweak this step`** returning directly to Shaping with a pre-seeded prompt. |
| **Curriculum #3 — `curriculum_revisions` graveyard** (write-only snapshots, zero UI/rollback) | `C11` | **Harden to SOTA** | Enrich `buildRevisionSnapshotPayload()` to capture full `CurriculumProblem` definitions (`statement`, `modelSolution`, `usageHint`, `difficulty`, `objectiveIds`, `sourceAnchor`, additive JSON — zero DDL migration); add non-destructive forward rollback `POST /api/curricula/[id]/revisions/[revision]/restore` (commits restored structure as `rev N+1` while preserving all learner mastery on matching unit IDs); mount calm **`Revision history…`** `<HostDialog>` in TopBar `⋯` + brief `"Undo"` link in post-apply toast. |
| **Curriculum #3 — `learnerNotes` (`curriculum_units.learner_notes`)** (full backend, zero UI) | `C11` | **Harden to SOTA** | Wire a quiet, borderless autosaving **"Your notes"** disclosure inside `CurriculumStepSheetBody` (`.lh-student-input`, `600ms` debounce + blur flush via existing `PATCH /api/curricula/[id]/units/[unitId] { learnerNotes }`). Already synced into `curriculum-delta`, Turn-0 context, and `curriculum_inspect`! |
| **Curriculum #3 — `CurriculumStatus = "archived"`** (dead enum, `0/6` in `smoke-data/`) | `C11` | **Simplify / Descope Honestly** | Under Beta-1 feature freeze, do **not** invent an Archive shelf. Remove `"archived"` from `PATCH /api/curricula/[id]` writable `VALID_STATUSES` and UI contracts (keep the SQLite `CHECK` value intact for zero DDL churn; treat any legacy `"archived"` row as read-only completed). Revisit cleanly post-Beta-1 only if learners ask for curriculum archiving. |
| **Curriculum #3 — Lightweight manual step/objective typo edit** | `C11` | **Harden to SOTA** | Add **`Edit step text`** under `StepSheet ⋯` allowing direct inline edits to `title`, `summary`, and existing `objectives[].text` via `PATCH /api/curricula/[id]/units/[unitId]/text` (commits a normal structural revision so `curriculum-delta` notifies open rooms, FTS5/embeddings re-index, and Revision History can undo it — zero LLM tokens burned for typos!). Structural DAG/problem-bank edits stay owned by Architect Discuss. |
| **Curriculum #4 — Discuss** (unbounded SSR hydration, tab refetch, 11-call `curriculum_inspect` loop) | `C11` | **Harden to SOTA** | Apply shared `SSR_TAIL_LIMIT = 20` tail slicing in `app/curricula/[id]/page.tsx` AND pass `?tailLimit=20` in `curriculum-studio.tsx:261` (matching `app/chat/[id]/page.tsx`, Seam `D↔F-2`/`D↔G-1`); extend `curriculum_inspect` with batch `scope: "units"` (`unitRefs?: string[]` or `"all"`, bounded compact dossier) ending the 11-call `345k`-token loop in 1 hop (Seam `D↔F-1`). |
| **Curriculum #5 — Statuses** (`bypassed` denominator contradiction `"Complete"` vs `"4 of 5 solid"`; `bypass` leaving revisit flags) | `C12` | **Harden to SOTA** | Introduce single pure `computeCurriculumProgressStats(units)` excluding `bypassed` from `trackableUnits` everywhere (Home, Sidebar, TopBar, Chapter headers, `reconcileCurriculumCompletion`, Seam `D↔B-1`); make `bypassCurriculumUnit()` clear `revisitDueAt = null` and `revisitFlaggedReason = null` (`V-C11-11`). |
| **Curriculum #6 — State Machine & Fidelity** (Skip Challenge loopholes `V-C12-07..10`, unprotected `PATCH`, dead `explain` `dontKnow`, dead `generated-drill`, banked resume `fresh: true`) | `C12` | **Harden to SOTA** + **Simplify / Descope** | (1) Enforce per-objective conclude proof in `skip_challenge_passed` (`V-C12-07`); (2) remove `"dismissed"` from LLM-callable `conclude` schema (`V-C12-08`); (3) guard `markSkippedVerified` against pre-reset chats + commit via unified post-turn fold (`V-C12-09`); (4) demote `skipped_verified` symmetrically on post-skip gaps (`V-C12-10`); (5) restrict manual `PATCH` status writes to honest learner overrides (`explored`, `bypassed`, `reset`) rejecting unbacked `solid`/`skipped_verified` (`V-C12-03`); (6) remove hardcoded `fresh: true` on banked problem clicks in `StepSheet` & `PracticeAgendaPanel` (Seam `D↔C-1`); (7) keep `explain` `dontKnow` check alive via Track C's Free Recall `"Not sure yet"` parity (Seam `D↔C-2`); (8) **Descope `origin: "generated-drill"` honestly** — remove dead `"generated-drill"` branches from active TS logic while keeping the SQLite column `CHECK` untouched (zero DDL churn). |
| **Curriculum #7 — Spaced Repetition** (`4.5/10`, `spacedRevisits: false` default, fixed Cepeda, zero FIRe/FSRS, flat `+7d` snooze, 1-hop remediation, frozen `nowMs`) | `C12` | **Harden to SOTA (Default ON)** | Upgrade `src/core/curriculum-revisit.ts` + new `src/core/curriculum-spaced-rep.ts` to **Calibrated FSRS-6 + DAG FIRe** (zero new npm deps, zero DDL migration on `v13` via `diagnostic_state_json.spacedRep` + synced `revisit_due_at`/`revisit_stage`), flip `FACTORY_SETTINGS.curricula.spacedRevisits` to **`true`** (preserving explicit `false` overrides in existing `settings.json`), differentiate `R0` vs `R1–R2` vs `R3–R5` + Confidence hypercorrection (Seam `D↔C-2`), add 2-hop transitive structural escalation (capped at 2 flags), proportional snooze (`clamp(round(0.35 * S), 2, 14)` days with durable `snoozedUntilMs`), live 60s clock, and calm non-nagging Home/Path cues. |

### 2.2 Explicit Answers to Master Rumination Accountability Questions (`C11` & `C12`)

1. **`C11` Q1 (Cross-chapter deps on `FolioDeskSlip` & 20–40 unit curricula without SVG spaghetti):** Keep SVG cubic Beziers strictly **intra-chapter** (where vertical proximity makes curves legible), and represent **cross-chapter dependencies** via interactive, zero-spaghetti **Portal Chips** (`↗ From 1.2` / `↘ Unlocks 3.1`) on **both `FolioDeskSlip` and `FolioStepCard`** (plus Syllabus rows on hover/focus). Clicking any portal chip smoothly scrolls to and selects the target step, auto-unfolding collapsed chapters. Combined with ego-graph dimming across all chapters, even a 40-unit DAG stays optically calm and 100% traceable.
2. **`C11` Q2 (Fate of `curriculum_revisions`, `learnerNotes`, and `"archived"`):** **Expose `curriculum_revisions`** (enriched snapshots + non-destructive forward rollback + calm History dialog); **Expose `learnerNotes`** (quiet borderless autosaving disclosure in `StepSheet`, completing already-built backend plumbing); **Descope `"archived"`** cleanly from Beta-1 API/UI without breaking SQLite schema compatibility.
3. **`C11` Q3 (Discuss parity on SSR tail pagination & tab-switch latency):** Extract shared `sliceChatTailForSsr(chat, SSR_TAIL_LIMIT = 20)` used by both `app/chat/[id]/page.tsx` and `app/curricula/[id]/page.tsx`, pass `?tailLimit=20` when refreshing Discuss post-activation, and preserve mounted Discuss state in memory across `[Path | Discuss]` switches (zero re-fetch when already mounted!).
4. **`C12` Q1 (`bypassed` unit counts across all surfaces):** One pure `computeCurriculumProgressStats(units)` function excludes `bypassed` from `trackableUnits`. Every surface (Home, Sidebar, TopBar, Chapter header, Completion reconciler) formats against `trackableUnits` (e.g., `"4 of 4 solid · 1 set aside"`, transitioning cleanly to `"Complete"` when `completedUnits === trackableUnits && trackableUnits > 0`).
5. **`C12` Q2 (`spacedRevisits` default & SOTA engine justification):** Default **ON (`true`)** once upgraded to **FSRS-6 + DAG FIRe** because: (a) Chalk & Sky's Outer Epistemic Loop is half-dark while spaced repetition ships OFF; (b) FIRe eliminates redundant review busywork by crediting prerequisite steps automatically when downstream synthesis succeeds; (c) FSRS-6 adapts to actual difficulty, hint rungs (`R0` vs `R1–R2` vs `R3–R5`), and confidence hypercorrection; and (d) the UX remains 100% Quiet Study Desk calm (zero forced modals, zero streaks, 1-click proportional snooze, 1-toggle OFF in `Settings → Curricula` for timeless mode).
6. **`C12` Q3 (Certifying Skip Challenge & Spaced Revisits despite `0` live runs in `smoke-data/`):** Section 6 specifies a **2-tier deterministic verification suite**: (1) exhaustive offline unit + SQLite integration tests covering all 12 Skip Challenge scenarios (pass, partial-fail, hint-fail, dismiss, abort, crash-recovery, pre-reset isolation, objective-reuse attack, `dismissed` attack, post-skip gap demotion, re-attempt, delete-reconcile) and all 10 FSRS-6 + FIRe + Snooze + Transitive Remediation scenarios; PLUS (2) scripted **simulated multi-day live curriculum journeys** (`scripts/eval/curriculum-outer-loop-sim.ts`) running real time-warped SQLite + Playwright Chromium assertions across 30 simulated days.

---

## Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C11`, `C12`)

### 3.1 Cog `C11` — Curriculum Studio & Spatial Path Views

- **Industry Reference Benchmarks:** **Linear Roadmaps** (scannable hierarchy + calm inline filters), **Roadmap.sh** (focus-first DAG inspection), **Notion/Obsidian** (lightweight inline text edits + revision restore without modal bloat).
- **Target SOTA Score:** `7.2 → 9.3 / 10`.

#### A. Folio Cross-Chapter Portals & Parallel Topology (`curriculum-atlas.tsx`, `curriculum-atlas-primitives.tsx`, `folio-connectors.tsx`)

1. **First-Class Cross-Chapter Portal Chips on BOTH `FolioDeskSlip` & `FolioStepCard`:**
   - Extend `FolioStepCard` so **both** the `showDeskSlip` branch (`curriculum-atlas-primitives.tsx:664-777`) and the secondary card branch (`:860-877`) render a shared `<CrossChapterPortals />` primitive.
   - **Data passed per step:** `crossChapterPrereqs: readonly { id: string; stepCode: string; title: string }[]` and `crossChapterUnlocks: readonly { id: string; stepCode: string; title: string }[]` (derived directly from `reducedPrereqs` so redundant transitive shortcuts never clutter the chips!).
   - **Rest vs. Focus Visual Restraint (Zero Visual Noise):**
     - **At rest (unhovered):** On `FolioDeskSlip` and cards with cross-chapter edges, show at most 1 compact muted whisper token (`← 1.2` or `← 1.2, 2.1`) using `--dust-faint` hairline pills (`pointer-events-auto`) so learners see immediately that Chapter II builds on Chapter I — **solving the `72.5%` blind spot on frame 0 without drawing a single long-range SVG line across chapters!**
     - **On hover / keyboard focus / selection (`isHeroFocus`):** Expand cleanly to show up to 3 clickable portal chips per direction (`← From 1.2` / `Unlocks 3.1 →`) + an explicit **`+N more`** badge (which opens `StepSheet` where every prerequisite & unlock is listed in full) — never silently truncating via `.slice(0, 2)`!
     - **Click behavior:** Clicking a portal chip calls `onJumpToUnit(target.id)` (which unfolds the target's chapter if collapsed, scrolls smoothly inside `scrollerRef` via `scrollElementIntoScroller`, applies `.lh-step-arrival` wash, and selects the step).
2. **Root Parallel Tier Fix (`curriculum-atlas.tsx:148`):**
   - Change `{tIdx > 0 && tier.isParallel ? <FolioTierConnector nextIsParallel /> : null}` to **`{tier.isParallel ? <FolioTierConnector nextIsParallel isChapterRoot={tIdx === 0} /> : null}`** (giving `isChapterRoot` clean `mt-0 mb-2` spacing instead of negative `-my-5` overlap against the chapter header!). Fixes all `14/26` root-parallel chapters in `smoke-data/`.
3. **Resilient Intra-Chapter Connector Routing (`folio-connectors.tsx:177`):**
   - Replace `if (y2 <= y1 + 2) continue;` with a clean fallback:
     - When `y2 > y1 + 2` (normal vertical tier): keep exact top-to-bottom cubic Bezier.
     - When `Math.abs(y2 - y1) <= 2` and `x2 !== x1` (same-row wrapped card): render a gentle horizontal/stepped arc between right/left card midpoints (`from.x + from.w` → `to.x`) so no intra-chapter prerequisite edge ever disappears silently.

#### B. Syllabus DAG Preservation & Calm Path Filter Bar (`curriculum-mobile-accordion.tsx`, new `curriculum-path-filter-bar.tsx`)

1. **Tier-Aware Syllabus Without Clutter:**
   - Instead of `chapter.tiers.flatMap((t) => t.steps)`, iterate `chapter.tiers`:
     - Single-step tiers render as today's crisp TOC rows.
     - Parallel tiers (`tier.isParallel === true`) wrap their `<li>` rows inside a subtle `<div data-syllabus-parallel-tier className="border-l-2 border-[var(--line)]/80 pl-2.5 my-1.5">` headed by a single quiet micro-label (`GitForkIcon` + `"Take in any order"` in `var(--lh-ui-micro)` `--dust`).
   - Show chapter summary as a quiet 1-line subtitle under expanded chapter headers on desktop (`hidden sm:block line-clamp-1`).
   - Replace single-line `truncate` on step titles (`curriculum-mobile-accordion.tsx:366`) with `line-clamp-2` so multi-clause mathematical titles stay fully readable.
   - Surface cross-chapter coord pills (`← 1.2`) inline on hovered/selected Syllabus rows (clicking jumps smoothly to that step).
2. **Unified Calm Path Filter Bar (`components/curricula/curriculum-path-filter-bar.tsx`, ~120 LOC):**
   - Mounted directly below `PathOpeningBar` inside **both** Folio and Syllabus whenever `units.length >= 6` (zero clutter on tiny 3-step drafts!).
   - Controls: 4 quiet hairline filter chips (**`All` · `Ready` · `Gaps & Revisits (N)` · `Unstarted`**) + compact `--font-student` text filter (`Filter steps or goals…`, `Esc` clears).
   - Pure filter predicate `filterCurriculumUnits(units, upNextSet, spacedRevisits, nowMs, filter)` in `src/core/curriculum-layout.ts` — matching step titles, summaries, slugs, and objective texts; auto-expanding chapters with matches and dimming/hiding non-matching steps without mutating collapsed prefs.

#### C. Interactive Draft Full Map (`curriculum-draft-studio.tsx`)

- Add local `draftSelectedUnitId` state inside `CurriculumDraftStudio` (cleared on `onCloseFullMap` and `onActivate`).
- Pass `selectedUnitId={draftSelectedUnitId}` and `onSelectUnit={setDraftSelectedUnitId}` into both `CurriculumAtlas` and `CurriculumMobileAccordion` inside `showingFullMap`.
- Mount `<CurriculumStepSidebar readOnlyDraft ... />` alongside the Draft full-map stage:
  - Displays full step summary, objectives (`What this covers` expanded by default in draft review!), source anchors, banked problems (non-launching read-only list showing `Lesson` vs `Practice` split), prerequisites, and unlocks.
  - Hides live Launch (`Start lesson`/`Practice`) and Progress overflow (`Reset`/`Bypass`), replacing the footer with one clean outline button: **`Ask to tweak this step`** (calls `onCloseFullMap()` + `onSeedComposer('About “' + unit.title + '”: ')`).

#### D. Lossless Revision History, Safe Rollback & Inline Step Typo Edit (`src/store/curricula.ts`, `src/server/curricula.ts`, new `curriculum-revision-dialog.tsx`)

1. **Enriched Revision Snapshots (`src/store/curricula.ts:227-263` — Zero DDL Migration):**
   - Extend `CurriculumRevision["snapshot"]["units"][number]["problems"]` additively to persist full problem fields (`id`, `kind`, `label`, `title`, `statement`, `mode`, `difficulty`, `usageHint`, `modelSolution`, `sourceId`, `corpusProblemId`, `sourceAnchor`, `objectiveIds`, `orderIndex`). Backward-compatible readers handle older `v13` 4-field snapshots gracefully (rehydrating from `corpus_extracted_problems` via `corpusProblemId` or matching existing live `curriculum_problems` rows when restoring pre-upgrade revisions!).
2. **Non-Destructive Forward Rollback API (`POST /api/curricula/[id]/revisions/[revision]/restore`):**
   - Never deletes history rows! Reads target revision `R_target`, reconstructs `milestones` + `units` + `problems`, **preserves all earned learner progress (`status`, `objectives[].status/evidence`, `diagnosticState`, `revisit*`, `resetAtMs`, `skipValidAfterMs`, `learnerNotes`, `skyNodeIds`, and problem attempt telemetry)** for every unit matching by `id` (or `slug` fallback), honestly demotes any restored `solid` unit if restored objectives include unassessed items (same rule as `simulateCurriculumPatch`), and commits via `commitAppliedPatch()` as **`currentRevision + 1`** with summary `Restored path to revision ${R_target} ("${targetRev.summary}")`.
   - Cleans up removed-unit vectors, enqueues curriculum embeddings, runs `reconcileCurriculumCompletion`, and emits `"curriculum-changed"`.
3. **Calm Revision History UI (`components/curricula/curriculum-revision-dialog.tsx`, ~220 LOC):**
   - Hosted inside `<HostDialog>` (one authority!). Opened from `CurriculumTopBar` `⋯ → Revision history…` (shown whenever `currentRevision >= 1`).
   - Lists revisions newest-first with human timestamp, revision summary, step/problem delta counts against current revision, and a calm **`Restore this version`** action (with inline confirmation noting *"Your lessons, practice history, and earned progress on kept steps stay safe"*).
   - Also adds a subtle 6-second **`Undo`** action inside a calm status toast right after applying a patch, invoking `restore` on `previousRevision`.
4. **Learner Notes & Lightweight Manual Typo Edit (`CurriculumStepSheetBody` + `PATCH .../units/[unitId]`):**
   - **Learner Notes (`learnerNotes`):** Add a calm collapsible `"Your notes"` section in `CurriculumStepSheetBody` (collapsed when empty with subtle `"Add a note for this step"` trigger; auto-open when non-empty). Uses `.lh-student-input` auto-growing textarea, debounced `600ms` save + flush on blur to existing `PATCH /api/curricula/[id]/units/[unitId] { learnerNotes }`, showing quiet `"Saved"` indicator.
   - **Direct Text Edit (`StepSheet ⋯ → Edit step text`):** Opens a focused inline edit mode (or compact `<HostDialog>`) for `title`, `summary`, and existing `objectives[].text` (preserving `objective.id` and `status` 100%!). Submits to `PATCH /api/curricula/[id]/units/[unitId]` (`action: "edit_text"`), which commits through `commitAppliedPatch()` with summary `Edited wording on "${title}"` so revision history, FTS5, embeddings, and `curriculum-delta` stay 100% synchronized without invoking an LLM!

#### E. Discuss `SSR_TAIL_LIMIT` Parity & Live Clock (`app/curricula/[id]/page.tsx`, `src/core/chat-tail.ts`, `components/platform/use-live-clock.ts`)

1. **Shared SSR Tail Slicer (`src/core/chat-tail.ts`):**
   - Extract `SSR_TAIL_LIMIT = 20` and `chooseTailStartIndex()` from `app/chat/[id]/page.tsx:46-64` into pure `src/core/chat-tail.ts`.
   - Use it in **`app/curricula/[id]/page.tsx`** (`initialHasMore`, `initialOldestSeq`, `initialTotalMessages`) — immediately slashing Mechanics' SSR payload from `173 → 20` messages (`88%` reduction) and DP-v1 from `119 → 20` (`83%` reduction)! (Pairs cleanly with Track G `C21`'s `O(limit)` `getChatTail` SQLite read so prefix heavy details aren't even decoded!)
   - In `components/curricula/curriculum-studio.tsx:261`, fetch `/api/chats/${encodeURIComponent(architectChatId)}?tailLimit=20` instead of the full unbounded transcript when hydrating Discuss after Draft activation, wiring `oldestSeq`, `hasMore`, and `totalMessages` into `discussSeedOverride`.
2. **Visibility-Aware Live Clock (`components/platform/use-live-clock.ts`, ~45 LOC):**
   - Single shared hook seeded from SSR `initialNowMs` (zero hydration mismatch!) ticking every `60_000ms` while `!document.hidden` and refreshing immediately on `visibilitychange → visible`.
   - Consumed once in `CurriculumStudio` and passed down to `CurriculumAtlas`, `CurriculumMobileAccordion`, `CurriculumStepSidebar`, and **`CurriculumStepSheetBody`** (eliminating all 4 frozen `useState(() => Date.now())` islands and fixing `V-C12-12`!).

---

### 3.2 Cog `C12` — Curriculum State Machine, Mastery Ledger & Spaced Repetition

- **Industry Reference Benchmarks:** **Math Academy FIRe** (Fractional Implicit Repetition across prerequisite DAGs), **Open Spaced Repetition FSRS-6** (DSR memory model with empirically trained 21-parameter weights), **Formal Commutative Event-Sourcing** (`CS-WS1..5`).
- **Target SOTA Score:** `7.3 → 9.3 / 10` *(State Machine `8.8 → 9.5`; Spaced Repetition `4.5 → 9.2`)*.

#### A. Single Authoritative Progress Projection — Ending the `bypassed` Contradiction (`src/core/curriculum-dag.ts`)

Add one pure function exported from `src/core/index.ts` and consumed by `curriculumStore.listCurricula()`, `CurriculumStudio`, `CurriculumTopBar`, `CurriculaSidebarList`, `HomeGreeting`, `FolioChapterHeader`, and `reconcileCurriculumCompletion()`:

```ts
export interface CurriculumProgressStats {
  readonly totalUnits: number;          // raw units.length (drafts, structural counts)
  readonly trackableUnits: number;      // units with status !== "bypassed"
  readonly completedUnits: number;      // solid | skipped_verified (excludes bypassed)
  readonly exploredOnlyUnits: number;   // explored (excludes bypassed)
  readonly bypassedUnits: number;       // status === "bypassed"
  readonly isComplete: boolean;         // trackableUnits > 0 && completedUnits === trackableUnits
}

export function computeCurriculumProgressStats(
  units: readonly Pick<CurriculumUnit, "status">[],
): CurriculumProgressStats {
  let trackableUnits = 0;
  let completedUnits = 0;
  let exploredOnlyUnits = 0;
  let bypassedUnits = 0;
  for (const u of units) {
    if (u.status === "bypassed") {
      bypassedUnits++;
      continue;
    }
    trackableUnits++;
    if (isUnitCompletedStatus(u.status)) completedUnits++;
    else if (u.status === "explored") exploredOnlyUnits++;
  }
  return {
    totalUnits: units.length,
    trackableUnits,
    completedUnits,
    exploredOnlyUnits,
    bypassedUnits,
    isComplete: trackableUnits > 0 && completedUnits === trackableUnits,
  };
}
```

**Canonical Progress Formatting (`formatCurriculumProgressCount`):**
- Always displays `completedUnits` over **`trackableUnits`** (never raw `units.length`!):
  - `4 solid + 1 bypassed`: `trackableUnits = 4, completedUnits = 4, bypassedUnits = 1` → `isComplete = true` → TopBar/Home/Sidebar show **`Complete`** (or if explicitly showing breakdown: `"4 of 4 solid · 1 set aside"`).
  - `2 solid + 1 explored + 1 bypassed + 2 not_started`: `trackableUnits = 5` → **`"2 of 5 solid · 1 explored"`** (with optional muted `"· 1 set aside"` in TopBar/Chapter header when `bypassedUnits > 0`).
  - Edge case: if a user bypasses *every* unit (`trackableUnits === 0, bypassedUnits > 0`), `isComplete = false`, displays `"0 active steps · N set aside"` (never falsely `"Complete"`!).

#### B. Closing Every Skip Challenge & State-Machine Edge Bug (`V-C12-07..11`, `V-C11-11`)

1. **Strict Per-Objective Conclude Proof (`src/agent/tools/curriculum-skip.ts` — Fixes `V-C12-07`):**
   - Upgrade `findPersistedConclude(messages, concludeToolCallId)` to inherit `objectiveIds` from the paired preceding `problem` / plugin problem call (reusing `collectCleanConcludeCalls(messages)` directly — **zero duplicated transcript-parsing logic!**).
   - Inside `createSkipChallengePassedTool.execute()`:
     ```ts
     const concludeObjs = conclude.objectiveIds ?? [];
     if (unit.objectives.length > 0 && concludeObjs.length > 0 && !concludeObjs.includes(row.objectiveId)) {
       errors.push(
         `concludeToolCallId "${row.concludeToolCallId}" assessed [${concludeObjs.join(", ")}], not "${row.objectiveId}". Each objective must cite a clean conclude that actually tested it.`,
       );
       continue;
     }
     ```
   - Additionally reject duplicate `objectiveId` entries in `input.evidence` and require `concludeObjs.length > 0` whenever the unit declares objectives (since `admitPracticeProblem` already mandates `objectiveIds` on every curriculum-linked pose!).
2. **Remove `"dismissed"` from LLM-Callable `conclude` Schema (`src/agent/tools/practice.ts` — Fixes `V-C12-08`):**
   - Remove `Type.Literal("dismissed")` from `concludeBaseHeadProps.outcome` (`practice.ts:334`).
   - Inside `concludeTool.execute()`, set `isSyntheticDismissal: false` unconditionally — only server-injected `dismiss_conclude_*` markers created when the learner explicitly clicks *Discard problem* carry `outcome: "dismissed"` and `toolCallId.startsWith("dismiss_conclude_")`!
   - Update `isSyntheticDismissal` check in `collectCleanConcludeCalls` (`curriculum-mastery.ts:152`) to `block.id.startsWith("dismiss_conclude_")` (matching legacy transcripts with `outcome === "dismissed"` only if `block.id.startsWith("dismiss_conclude_")` or `block.id.startsWith("synth_")`).
3. **Pre-Reset Isolation & Atomic Fold for `markSkippedVerified` (`src/server/turn-dispatch.ts` — Fixes `V-C12-09`):**
   - Add `isPreReset?: () => boolean` to `SkipChallengeToolContext`. Before accepting `skip_challenge_passed`, return `invalidInputResult("skip_challenge_passed", ["This test-out sitting predates a step reset and is read-only. Start a fresh test-out from the curriculum path."])`.
   - Keep `gate.skipVerifiedAtMs` + `gate.skipPassedObjectives` on `PracticeGate` and **defer the authoritative SQLite commit** to `syncCurriculumFromTurnEvent` (running synchronously right after `persistTurn` writes `skip_challenge_passed` to `chat_messages`!). Wait — what if the UI refreshes via SSE before `persistTurn`? `syncCurriculumFromTurnEvent` fires in the exact same turn-completion microtask right after `persistTurn`, emitting `"curriculum-changed"` once with 100% transcript-backed durability, `problemStatsById` folded via `foldUnitMasteryState`, and zero mid-turn abort/crash desync!
4. **Symmetric Post-Skip Gap Demotion (`src/core/curriculum-mastery.ts` — Fixes `V-C12-10`):**
   - Track `latestPostSkipMissAtMs` in `foldUnitMasteryState` (any non-clean `isObjectivePracticeMiss(c)` occurring at `c.atMs > (skipVerifiedAtMs ?? 0)`).
   - Change line `679` from:
     ```ts
     if (hasSurvivingSkipVerified) { status = "skipped_verified"; }
     ```
     to:
     ```ts
     if (hasSurvivingSkipVerified && allDemonstrated) { status = "skipped_verified"; }
     ```
   - Now if a `skipped_verified` unit later hits a Practice/Revisit miss that flips an objective to `"gap"`, `allDemonstrated` becomes `false` and the unit demotes honestly to `"partial"` (or `"explored"`/`"in_progress"` if 0 remain demonstrated) — and once the learner cleanly re-demonstrates that objective in Practice, it cleanly ascends to `"solid"`!
5. **Honest Manual Override Boundary (`app/api/curricula/[id]/units/[unitId]/route.ts`, `src/server/curricula.ts` — Fixes `V-C12-03` & `V-C11-11`):**
   - `PATCH /api/curricula/[id]/units/[unitId]` restricts direct `status` writes to honest learner actions: `"explored"` (sets `manualStatusFloor: "explored"`), `"bypassed"` (sets `status: "bypassed"` AND clears `revisitDueAt: null, revisitFlaggedReason: null`), or `"not_started"` (delegating to `resetCurriculumUnitProgress`). Attempting to `PATCH` `status: "solid" | "skipped_verified"` or `objectives[].status: "demonstrated"` returns HTTP `400` (`"Mastery is verified through cold Practice or Test-out."`).
   - `bypassCurriculumUnit()` explicitly clears `revisitDueAt: null, revisitFlaggedReason: null` (`V-C11-11`).
   - Wire `explain` `"Not sure yet"` (`dontKnow: true`) with Track C `C08` so `curriculum-mastery.ts:378` becomes an active, tested path instead of dead code.

---

#### C. Industry-SOTA Spaced Repetition Specification: Calibrated FSRS-6 + DAG FIRe (`src/core/curriculum-spaced-rep.ts`)

##### 1. Schema Decision: Zero DDL Migration (`workbench.db` Stays on `v13`!)
We explicitly evaluated whether `workbench.db v14` DDL is justified:
- **Verdict: Zero DDL migration is needed for Beta-1 (`v13` is sufficient and superior).**
- **Proof:** `curriculum_units` ALREADY persists `revisit_due_at TEXT`, `revisit_stage INTEGER`, `revisit_flagged_reason TEXT`, and **`diagnostic_state_json TEXT NOT NULL DEFAULT '{}'`** (`src/store/sqlite/db.ts:387-395`). Every FSRS-6 + FIRe memory state field fits cleanly into an additive, optional `spacedRep` sub-object on `CurriculumUnitDiagnosticState`:
  ```ts
  export interface CurriculumUnitMemoryState {
    readonly algorithm: "fsrs6-fire";
    readonly stabilityDays: number;          // S: days until R drops to 0.90
    readonly difficulty: number;             // D in [1.0, 10.0]
    readonly reps: number;                   // explicit post-mastery review count
    readonly lapses: number;                 // post-mastery lapses (R3-R5 / miss / retest)
    readonly lastReviewAtMs: number;         // timestamp of last explicit or implicit update
    readonly implicitCreditDays: number;     // total FIRe stability bonus earned since last explicit review
    readonly lastImplicitFromUnitId?: string | null;
    readonly snoozedUntilMs?: number | null; // durable proportional snooze watermark
  }
  ```
- **Why this beats a `v14` migration in Beta-1:**
  1. Zero risk to live `smoke-data/` or early-adopter SQLite files; zero downgrade breakage.
  2. `revisit_due_at` and `revisit_stage` (mapped deterministically from `stabilityDays`: `S < 7 → 1`, `7 ≤ S < 20 → 2`, `20 ≤ S < 55 → 3`, `S ≥ 55 → 4`) stay 100% populated on the indexed SQLite columns so `listCurricula()`, `HomeGreeting`, `CurriculaSidebarList`, and `curriculum_inspect` continue reading in `< 1 ms` with zero JSON parsing on hot list routes!
  3. Because the entire state is **purely folded from surviving transcripts + DAG edges**, `deleteChat` and `resetCurriculumUnitProgress` automatically recompute exact FSRS-6 + FIRe state commutatively!
- **When a `v14` migration WOULD be justified (Post-Beta-1 Horizon):** Only if Chalk & Sky later adds per-objective independent FSRS schedules (4×–5× more rows than units) or cross-curriculum materialized review queues exceeding ~1,000 units.

##### 2. Pure FSRS-6 DSR Core (Zero New npm Dependencies)
Adapted directly from the MIT FSRS-6 21-parameter specification already proven in `plugins/flashcards/src/scheduler.cjs` (`W[0..20]`, `DECAY = -W[20] = -0.1542`, `FACTOR = exp(log(0.9) / DECAY) - 1 ≈ 0.9806`):
- **Retrievability at elapsed $\Delta t$ days:**
  $$R(\Delta t, S) = \left(1 + \text{FACTOR} \cdot \frac{\Delta t}{S}\right)^{\text{DECAY}}$$
- **Target Retention (`CURRICULUM_TARGET_RETENTION = 0.88`):**
  Slightly calmer than Anki's `0.90` fact-card threshold because curriculum revisits test multi-step conceptual synthesis, not 3-second flashcards:
  $$I(S, R_{\text{target}}) = \text{clamp}\!\left(\text{round}\!\left(S \cdot \frac{R_{\text{target}}^{1/\text{DECAY}} - 1}{\text{FACTOR}}\right),\; 1,\; 365\right)$$
  *(At `R = 0.88`, `modifier ≈ 1.24`, giving an initial clean mastery interval of `~3–4 days`, expanding organically across clean reviews: `~3–4d → 10–14d → 26–38d → 65–100d → 160–240d`.)*
- **Logical Study-Day Rollover (`DAY_START_HOUR = 4`):**
  Scheduled `revisitDueAt` snaps to `04:00` local time on the due study day (matching `scheduler.cjs:dayBounds`), so studying at 11:30 PM never flips a step overdue 30 minutes later at midnight.

##### 3. Evidence-to-Rating & Hint-Rung + Confidence Calibration Mapping
Every settled post-completion Practice / Skip Challenge sitting (`atMs >= completionAtMs`) maps deterministically onto an FSRS-6 rating $g \in \{1, 2, 3, 4\}$:

| Settled Evidence (Outcome, Rung, Difficulty, Confidence) | FSRS Rating | Pedagogical Effect on $(D, S)$ |
|---|---|---|
| `solved`, `rung ∈ {null, "R0"}`, `!retest`, AND (`difficulty === "stretch"` OR explicit `confidence >= 80%` with 0 prior misses on problem) | **`4` (Easy)** | Lowers $D$; stronger stability expansion (`* W[16]`). |
| `solved`, `rung ∈ {null, "R0"}`, `!retest` (standard clean cold recall) | **`3` (Good)** | Balanced $D$; standard FSRS-6 recall stability growth. |
| `solvedWithHints` OR `rung ∈ {"R1", "R2"}` (pattern/class nudge — learner still retrieved & ran!) | **`2` (Hard)** | Modest $D$ increase; damped stability growth (`* W[15]`), typically `+2d..+5d` depending on prior $S$. |
| `solvedWithHints` with **`rung ∈ {"R3", "R4", "R5"}`** (proposition or move surrendered — retrieval failed!) | **`1` (Again — Soft Lapse)** | Increments `lapses`, increases $D$, contracts $S \to S_{\text{lapse}}(D, S, R)$ (min `1d`), **without** demoting unit `solid` status unless `missClass === "structural"`. |
| `surrendered` / `movedOn` / `retest: true` | **`1` (Again — Hard Lapse)** | Increments `lapses`, increases $D$ + **Hypercorrection Penalty (`+0.5` to $D$, clamped `≤ 10`)** whenever the learner submitted explicit high confidence (`>= 80%`) on a miss (Seam `D↔C-2`), contracts $S$ (`1d`), and demotes unit if `isObjectivePracticeMiss`. |

- **Same-Sitting Coalescing (`MIN_REVIEW_LAG_MS = 12h`):** Multiple concludes on the same unit within `12 hours` coalesce into ONE review event using `min(rating)` across the sitting's concludes (preventing same-sitting stability inflation while letting a late miss/R3 override an earlier R0 warm-up!).
- **Initial Mastery Seed (`stage 0 → 1`):** Reaching `solid` or `skipped_verified` seeds $S_0$ from the completing sitting's effective rating (`Easy: ~5d`, `Good: ~3d`, ensuring immediate first-revisit familiarity with Cepeda's ~3-day spacing while already encoding unit difficulty $D_0$ from how many hints/misses occurred during acquisition!).

##### 4. DAG FIRe — Fractional Implicit Repetition (`foldCurriculumSpacedRepetition`)
Inspired by Math Academy's FIRe algorithm, adapted cleanly to Chalk & Sky's arbitrary learner-co-designed DAGs (which have `72.5%` cross-chapter edges and variable depth!):

- **Trigger:** Any clean cold solve (`rating >= 3`) on a downstream unit $v$ at timestamp $t_v$ (whether during acquisition of $v$ OR during a later revisit of $v$!).
- **Eligible Ancestors:** Traverse `prereqIds` upstream from $v$ via BFS up to maximum hop distance **$d_{\max} = 3$**. An ancestor $u$ is eligible iff:
  1. $u$ is currently completed (`solid | skipped_verified`) and completed BEFORE $t_v$ (`completionAtMs(u) < t_v`).
  2. $u$ has **NO active `revisitFlaggedReason`** (implicit credit NEVER masks an explicit structural gap!).
  3. Elapsed time since $u$'s last explicit review is $\Delta t = (t_v - t_{\text{last}}(u)) / \text{MS\_PER\_DAY} \ge 0.5$ days (same-day chained work doesn't artificially inflate prereqs).
- **Fractional Credit Weight & Cap:**
  $$\gamma(u, v) = \alpha^{d(u, v)}, \quad \alpha = 0.45 \quad (d=1 \Rightarrow 0.45,\; d=2 \Rightarrow 0.2025,\; d=3 \Rightarrow 0.091)$$
  Cap cumulative implicit credit ratio since $u$'s last explicit review at **`MAX_IMPLICIT_CREDIT_MULTIPLIER = 0.85`** (so solving downstream applications can extend $u$'s stability by up to `+85%` of one full review step — dramatically reducing review friction across a 12-step curriculum — while **guaranteeing** that an ancestor eventually receives an explicit cold check rather than drifting indefinitely!).
- **FSRS Stability Update:**
  Let $S_{\text{explicit}} = \text{reviewStability}(D_u, S_u, g=3, \Delta t)$ be the stability $u$ would gain from an explicit `Good` review at $t_v$. Compute remaining credit budget $\beta = \max(0,\; 0.85 - \text{usedImplicitRatio}_u)$, effective weight $\tilde{\gamma} = \min(\gamma(u,v), \beta)$, and:
  $$S'_u = S_u + \tilde{\gamma} \cdot \max(0,\; S_{\text{explicit}} - S_u)$$
  Recompute `dueAt` from $t_v$ using $I(S'_u, 0.88)$, clamped monotonically so FIRe **never moves `dueAt` earlier** than $u$'s existing `dueAt`. Record `lastImplicitFromUnitId: v.id` so `StepSheet` (and Developer Mode telemetry) can whisper quietly: *"Extended by your clean work in `<v.title>`"*.
- **100% Commutative & Delete-Safe:** `syncCurriculumSpacedRepetition(curriculumId)` runs as a pure deterministic pass over all completed units' chronologically merged explicit + FIRe events whenever any unit in the curriculum completes a Practice/Skip sitting or deletes/resets a session. Deleting downstream unit $v$'s Practice sitting immediately revokes $v$'s implicit credit from ancestor $u$!

##### 5. Transitive Structural Remediation & Proportional Snooze
- **Bounded 2-Hop Structural Remediation (`findStructuralRemediationPrereqs`):**
  - When `missClass === "structural"` lands on unit $v$:
    - Flag direct `solid | skipped_verified` prerequisites (`depth = 1`).
    - If a direct prerequisite $p$ is *already* flagged (`revisitFlaggedReason !== null`) OR recorded a `structural` miss within the last 14 days, also inspect $p$'s direct `solid | skipped_verified` prerequisites (`depth = 2`) and flag the earliest unflagged root candidate — **strictly capped at `MAX_NEW_FLAGS_PER_MISS = 2`** so one difficult problem never paints a whole chapter ochre!
    - Calm classroom copy:
      - Depth 1: `Worth a quick look — a foundational gap came up while practicing “${v.title}”.`
      - Depth 2: `Worth a quick look — recurring gaps downstream in “${v.title}” point back to this earlier foundation.`
- **Proportional Snooze (`dismissCurriculumUnitRevisit`):**
  - Replace hardcoded `SNOOZE_DAYS = 7` (`curricula.ts:792`) with:
    $$\Delta_{\text{snooze}} = \text{clamp}\!\left(\text{round}(0.35 \times S_u),\; 2,\; 14\right) \text{ days}$$
  - Persist `spacedRep.snoozedUntilMs = snoozedMs` inside `diagnostic_state_json` AND set `revisitDueAt = new Date(snoozedMs).toISOString()` + `revisitFlaggedReason = null`.
  - During `foldUnitMasteryState`, if `previousSnoozedUntilMs > foldedDueMs` AND no new explicit review occurred after the snooze was set, **preserve the snooze deterministically** (`V-C12-11` fixed!).

##### 6. Module Boundaries & 1,000-LOC Hygiene Plan
Several Track D files currently sit dangerously close to the 1,000-LOC ceiling (`curriculum-mastery.ts` 981, `store/curricula.ts` 958, `server/curricula.ts` 957, `curriculum-step-sheet.tsx` 941, `curriculum-atlas-primitives.tsx` 907). Track D commits to **strictly lowering** peak file size via clean responsibility splits (zero line-count hacks, 100% 4-layer ESLint clean):
- **New pure Layer-1 modules (`src/core/`):**
  - `src/core/curriculum-spaced-rep.ts` (`~280 LOC` — FSRS-6 DSR math, evidence-to-rating mapper, DAG FIRe propagation, proportional snooze).
  - `src/core/curriculum-transcript-scanners.ts` (`~320 LOC` — extract `collectCleanConcludeCalls`, `collectProbeObjectiveReads`, `collectLessonCheckOutcomes` out of `curriculum-mastery.ts`, dropping `curriculum-mastery.ts` from `981 → ~480 LOC`!).
  - `src/core/chat-tail.ts` (`~50 LOC` — shared `SSR_TAIL_LIMIT` + `chooseTailStartIndex`).
- **Focused server/store modules (`src/server/`, `src/store/`):**
  - `src/server/curriculum-revisions.ts` (`~180 LOC` — revision listing, enriched snapshot hydration, forward-commit restore, and inline step text edit — shrinking `server/curricula.ts` below `820 LOC`!).
  - `src/store/curriculum-revisions.ts` (`~150 LOC` — revision snapshot builder & transactional restore — shrinking `store/curricula.ts` below `820 LOC`!).
- **Focused UI modules (`components/curricula/`):**
  - `components/curricula/curriculum-path-filter-bar.tsx` (`~120 LOC`).
  - `components/curricula/curriculum-revision-dialog.tsx` (`~220 LOC`).
  - `components/curricula/step-sheet-sections.tsx` (`~260 LOC` — extract `StepSheetProblemsSection`, `StepSheetLearnerNotes`, `StepSheetInlineEditor` out of `curriculum-step-sheet.tsx`, dropping it from `941 → ~620 LOC`!).
  - `components/curricula/folio-portal-chips.tsx` (`~110 LOC` — shared cross-chapter portal chips for `FolioDeskSlip` & `FolioStepCard`, dropping `curriculum-atlas-primitives.tsx` from `907 → ~780 LOC`!).
  - `components/platform/use-live-clock.ts` (`~45 LOC` — shared 60s visibility-aware clock across Curricula & Home).

---

## Section 4 — Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

### Contract `D↔B` — With Track B (`C04` Home, `C06` Sidebar, `C07` Settings)
1. **`D↔B-1` (Unified `bypassed`-Aware Progress Counts — Aligns with Track B `B↔D-1`):**
   - Track D exports `computeCurriculumProgressStats(units)` and extends `CurriculumSummary` with `trackableUnits: number` and `bypassedUnits: number`, updating `formatCurriculumProgressCount(completedUnits, trackableUnits, exploredOnlyUnits, bypassedUnits?)`.
   - `HomeGreeting` (`home-greeting.tsx:90-92`) and `CurriculaSidebarList` (`curricula-sidebar-list.tsx:54-58`) pass `item.trackableUnits` instead of `item.totalUnits` — guaranteeing `"Complete"` and `"X of Y solid"` agree across Home, Sidebar, TopBar, and Chapter headers.
2. **`D↔B-2` (`curricula.spacedRevisits` Default `true` & Settings Copy Honesty — Coordinates with Track B `B↔D-2`):**
   - Track D updates `FACTORY_SETTINGS.curricula.spacedRevisits` from `false` to `true` (existing users who explicitly saved `spacedRevisits: false` in `settings.json` stay `false`).
   - Update `components/settings/curricula-section.tsx:168-174` hint copy from *"Quietly suggest timed revisits days after practice."* to *"Quietly schedule adaptive revisits (FSRS-6 with prerequisite credit across your path) after practice. Off keeps the room timeless while still noting structural prerequisite gaps."*
   - Home's `HomeGreeting` keeps its **max-1** calm revisit cue, adding only an optional quiet `(+N more)` muted suffix when multiple curricula have due steps (clicking opens Curricula); shares Track B's 60s visibility-aware clock (`useLiveClockMs`).
3. **`D↔B-3` (Curricula Notebook Posture — Confirms Track B `B↔D-3`):**
   - Track D confirms Curricula stay top-level **Paths** in the Curricula sidebar door during Beta-1 freeze (no new `curriculum_folders` DDL).

### Contract `D↔C` — With Track C (`C08` Lesson/Confidence/Free-Recall, `C10` Practice)
1. **`D↔C-1` (Banked Problem Smart-Resume Parity):**
   - Remove hardcoded `fresh: true` from `curriculum-step-sheet.tsx:737` and `practice-agenda-panel.tsx:90`, passing `{ problemId: p.id }` only.
   - Now `startUnitSession` → `findResumableUnitSession` resumes an open, unconcluded Practice sitting for `p.id` cleanly, and opens a fresh sitting if `p.id` was already concluded or ended! (Learners who explicitly want a fresh sitting still have `StepSheet ⋯ → Start a fresh practice`.)
2. **`D↔C-2` (Confidence Calibration & Free-Recall `dontKnow` Feeds Into Mastery & Spacing):**
   - **Confidence input contract:** Track C distinguishes explicit learner confidence (`confidenceRated: boolean`, `confidence: number | null`) from untouched defaults on `quiz`/`explain` and (if Track C adopts it) optional post-attempt confidence on Practice `problem`. `ConcludeCallRecord` accepts optional `learnerConfidence?: number | null`; Track D's FSRS-6 mapper consumes it directly (`confidence >= 80` on clean stretch solve → Easy `4`; `confidence >= 80` on miss → hypercorrection penalty `ΔD = +0.5`) while degrading gracefully (`null` → standard `R0–R5` rating) when omitted!
   - **Free Recall `dontKnow` parity:** When Track C adds `"Not sure yet"` to `explain` (`question-dock-footer.tsx`), Track D's already-present `details?.dontKnow === true` handler in `curriculum-mastery.ts:378` becomes live and tested!
3. **`D↔C-3` (Calm `R0–R5` Rung & Skip-Challenge Hint Awareness):**
   - Track C surfaces calm, non-gamified hint-rung awareness in Practice; specifically when `unitRoom.role === "skip_challenge"`, requesting a hint displays a single quiet 1-line classroom note before sending: *"Taking a hint ends zero-hint test-out for this sitting — anything you've already solved cleanly stays saved."*
4. **`D↔C-4` (`origin: "generated-drill"` Fate):**
   - Track D and Track C jointly retire `"generated-drill"` from active Beta-1 code paths (keeping the SQLite column `CHECK` harmlessly intact for zero migration churn).

### Contract `D↔E` — With Track E (`C13` Your Sky, `C14` Semantic Search)
1. **`D↔E-1` (`unit.skyNodeIds` ↔ `sky_node_evidence` Attribution Precision):**
   - Fix the Practice `unit_fallback` asymmetry verified in `src/server/sky-evidence-sync.ts:81-84`: cap Practice `unit_fallback` at `MAX_FALLBACK_STARS = 6` (matching Lesson's `sky-evidence-attribution.ts:39`, fixing its `<= 12` docstring too), validate direct `c.targetNodeIds` against `liveGraphNodeIds` (`sky-evidence-sync.ts:91-93`), and honor Track B's `flags.skyEvidenceWriteEnabled` gate.
   - Surface Track D's FSRS-6 memory stability/retrievability signal cleanly on `UnitRoomSnapshot` and `sky_node_evidence` read summaries so Track E's Sky Canvas can render verified cold mastery vs. active gap honestly without gamification!
2. **`D↔E-2` (Root Curriculum Semantic Indexing):**
   - Today `vector_embeddings` indexes `86/86` `curriculum_unit` rows (`smoke-data/`), leaving root curriculum titles & goals lexical-only (`curricula_fts`). Track D proposes adding root curriculum indexing (`entityType: "curriculum"`, `chunkIndex: 0`, `scopeId: curriculumId`, embedding `title + goal + milestone titles`) inside `embeddingService.enqueueCurriculumUnitEmbeddings(id)` (gated by `flags.semanticScopes.curricula`) so `Ctrl+K` semantic queries like *"competitive programming DP"* match the root curriculum directly, not only individual units.

### Contract `D↔F` — With Track F (`C17` Prompt/Tool Harness, `C18` Compaction)
1. **`D↔F-1` (1-Hop Batch `curriculum_inspect` — Ending the 11-Call `345k`-Token Loop):**
   - Extend `curriculumInspectInputSchema` (`src/agent/tools/curriculum-schemas.ts`) additively:
     - `scope`: add **`"units"`** (`"overview" | "unit" | "units" | "progress" | "sources"`).
     - `unitRefs`: optional `Type.Array(Type.String(), { minItems: 1, maxItems: 20 })` (omit or pass `["all"]` to return compact structured dossiers for all units in chapter order — `id`, `slug`, `stepCode`, `status`, `objectives` with IDs, `prereqs`, `problems` summary, `anchors` summary — bounded cleanly to `~400–600 chars/unit`, ~5–7 KB for a 12-unit curriculum!).
   - Also route `curriculum_inspect`, `curriculum_propose_draft`, `curriculum_patch`, and `skip_challenge_passed` through Track F's uniform `serverExecute` 30s abort/timeout guard (`C17`).
   - Add a 1-line tip in `curriculum-architect/20-revision-doctrine.md` (not a bedrock LearnHarness file!) reminding the Architect to use `curriculum_inspect(scope='units')` when reviewing or updating multiple steps at once.
2. **`D↔F-2` (Compaction-Safe `UnitContext` & `curriculum-delta` Watermarks):**
   - `buildLiveCurriculumContextForChat` (`src/server/curriculum-delta.ts`) continues generating fresh Turn-0 / compaction snapshots including the enriched FSRS-6 `[Revisit Context]` (e.g., noting *"Last reviewed 11 days ago · stability ~10d"* rather than generic stage integers) while preserving 0-byte idle deltas (`100%` KV-cache hit).

### Contract `D↔G` — With Track G (`C21` SQLite, Performance & Code Health)
1. **`D↔G-1` (`O(limit)` Discuss Tail Hydration):**
   - Track D's `app/curricula/[id]/page.tsx` adopts `SSR_TAIL_LIMIT = 20` immediately; once Track G's `C21` ships `O(limit)` `getChatTail()` (avoiding full-transcript `getChatForView` decoding on SSR), `app/curricula/[id]/page.tsx` switches straight onto `getChatTail(architectChatId, { limit: 20 })` with zero double deserialization.
2. **`D↔G-2` (File-Size Ceiling & Cycle Cleanliness):**
   - Track D's splits pull all 5 near-ceiling curriculum files well below `850 LOC` (`curriculum-mastery.ts` `981 → ~480`, `store/curricula.ts` `958 → ~820`, `server/curricula.ts` `957 → ~820`, `curriculum-step-sheet.tsx` `941 → ~620`, `curriculum-atlas-primitives.tsx` `907 → ~780`) with zero `components/` circular imports.

---

## Section 5 — Weave-Preservation Proof & Feature-Freeze Audit

### 5.1 Verification Against All 6 Non-Negotiable Weave Invariants (`§4.3`)

| # | Weave Invariant | Track D Compliance Proof |
|---|---|---|
| 1 | **Zero Gamification & Zero Jargon** | FSRS-6 stability ($S$), difficulty ($D$), retrievability ($R$), and FIRe weights ($\gamma$) are **100% internal engine math** — never exposed as XP, streaks, health bars, or raw percentages on the learning canvas! Learners see only calm human classroom cues: *"Worth a quick revisit"*, *"Revisit · due today"*, *"Next revisit in 11 days"*, *"Extended by your clean work in Coupled Inclines"* (optional subtle whisper), and proportional *"Not right now"*. Raw FSRS parameters (`S`, `D`, `reps`, `lapses`, `FIRe credit`) appear strictly behind opt-in **Developer Mode** in `StepSheet`. |
| 2 | **Zero Pedagogy Lobotomy** | Touches **`0`** of the 8 LearnHarness bedrock prompt files (`prompts/practice/10-doctrine.md`, `prompts/prober/*`, `prompts/teacher/*`, `prompts/shared/*`). Preserves `PREFIX_TOKEN_CEILINGS`, `sha256(systemPrompt + tools)` KV-cache invariance, and `curriculum-delta` 0-byte idle turns. |
| 3 | **Epistemic Honesty Over Convenience** | Closes the Skip Challenge 1-problem objective-reuse loophole (`V-C12-07`), closes LLM-callable `"dismissed"` (`V-C12-08`), demotes `skipped_verified` on post-skip gaps (`V-C12-10`), blocks unbacked manual `PATCH` mastery inflation (`V-C12-03`), caps FIRe implicit credit at `0.85` (never infinitely deferring cold verification and never clearing structural gaps), and eliminates `"Complete"` beside `"4 of 5 solid"` (`V-C12-01`). |
| 4 | **One Surface, One Authority** | Revision History uses `<HostDialog>`; Draft Full Map reuses `<CurriculumStepSidebar>` + `<CurriculumStepSheetBody>`; Path filters & live clock (`useLiveClockMs`) share single primitives across Folio, Syllabus, StepSheet, and Home; `computeCurriculumProgressStats` is the sole progress denominator app-wide. |
| 5 | **Strict Hexagonal Discipline (`< 1,000 LOC`, 4-Layer ESLint)** | All FSRS-6, FIRe, DAG progress, and transcript-scanner math lives in zero-I/O Layer-1 `src/core/`; `components/curricula/**` imports strictly from `@/src/core` and `components/platform/` (zero Dagre/`d3-zoom`, zero cycles); peak Track D file drops from `981 → ~820 LOC`. |
| 6 | **Local-First Sovereignty** | 100% local deterministic TypeScript math inside SQLite WAL `workbench.db v13` — zero telemetry, zero cloud sync, zero new npm dependencies. |

### 5.2 `CS-WS1..5` Protection & Beta-1 Feature-Freeze Audit
- **Protected `CS-WS1..5` invariants (`100%` intact):** Commutative `foldUnitMasteryState`, strict chat-level `resetAtMs` cutoff, `skipValidAfterMs` objective-addition invalidation, `manualStatusFloor: "explored"`, server-gated `skip_challenge_passed`, live `< 5 KB` `UnitRoomSnapshot` + 14-cell `resolveUnitRoomLifecycle`, and Jaccard `>= 0.65` objective reconciliation on patches.
- **Zero DDL migration:** `workbench.db` remains cleanly on **`v13`**.
- **Zero net-new features outside Beta-1 freeze:** Revision History activates an already-stored SQLite table + working `GET` API; `learnerNotes` wires an already-built DB/API/delta/prompt field; `"archived"` and `"generated-drill"` are honestly descoped rather than expanded; Spaced Repetition upgrades the already-shipped `curriculum-revisit.ts` engine to industry SOTA without adding flashcard decks or gamified dashboards.

---

## Section 6 — Phased Workstream Blueprint & Verification Matrix

### 6.1 Phased Implementation Blueprint (`D-WS1` → `D-WS4`)

| Workstream | Scope & Deliverables | Primary Target Files | Cross-Track Deps |
|---|---|---|---|
| **`D-WS1` — State Machine Hardening, Skip Challenge Closure & Unified `bypassed` Counts (`C12`)** | 1. Extract `src/core/curriculum-transcript-scanners.ts` from `curriculum-mastery.ts` (`981 → ~480 LOC`).<br>2. Add `computeCurriculumProgressStats()` in `src/core/curriculum-dag.ts`, add `trackableUnits`/`bypassedUnits` to `CurriculumSummary`, wire across `store/curricula.ts`, `curriculum-sync.ts`, `CurriculumStudio`, `CurriculumTopBar`, `CurriculaSidebarList`, `HomeGreeting` (`V-C12-01`).<br>3. Close all 4 Skip Challenge bugs: per-objective conclude proof (`V-C12-07`), strip `"dismissed"` from LLM `conclude` schema (`V-C12-08`), pre-reset check + atomic post-turn fold for `skip_challenge_passed` (`V-C12-09`), symmetric post-skip gap demotion (`V-C12-10`).<br>4. Restrict manual `PATCH` status writes (`V-C12-03`), make `bypassCurriculumUnit` clear revisit flags (`V-C11-11`), remove hardcoded `fresh: true` on banked problem clicks (`V-C12-05`), retire dead `"generated-drill"` & `"archived"` write paths, and cap Practice `unit_fallback` Sky attribution at `6` (`D↔E-1`). | `src/core/{curriculum-dag,curriculum-mastery,curriculum-transcript-scanners,curriculum-watermarks,contracts/curriculum}.ts`, `src/agent/tools/{curriculum-skip,practice}.ts`, `src/server/{curricula,curriculum-sync,turn-dispatch,sky-evidence-sync}.ts`, `src/store/curricula.ts`, `app/api/curricula/[id]/{route,units/[unitId]/route}.ts`, `components/curricula/{curriculum-studio,curriculum-top-bar,curriculum-step-sheet,practice-agenda-panel}.tsx`, `components/{home/home-greeting,sidebar/curricula-sidebar-list}.tsx` | Coordinate `D↔B-1`, `D↔C-1`, `D↔C-4`, `D↔E-1` |
| **`D-WS2` — Industry-SOTA Spaced Repetition: FSRS-6 + DAG FIRe & Live Clock (`C12`)** | 1. Implement pure Layer-1 `src/core/curriculum-spaced-rep.ts` (zero-dep MIT FSRS-6 DSR math, `R_target = 0.88`, `04:00` study-day rollover, `R0`/`R1–R2`/`R3–R5` + Confidence hypercorrection mapping, 12h same-sitting coalescing, DAG FIRe up to depth `3` with $\alpha=0.45$ & `0.85` cap, proportional snooze `clamp(round(0.35*S), 2, 14)` with durable `snoozedUntilMs`).<br>2. Upgrade `findStructuralRemediationPrereqs` to bounded 2-hop transitive escalation (max `2` new flags/miss).<br>3. Wire `foldCurriculumSpacedRepetition` inside `curriculum-sync.ts` storing `diagnosticState.spacedRep` (`v13` zero-DDL!) and keeping `revisit_due_at`/`revisit_stage` synced; update `buildUnitContextText` `[Revisit Context]` with human elapsed/stability context.<br>4. Flip `FACTORY_SETTINGS.curricula.spacedRevisits = true`, update `Settings → Curricula` copy, add `components/platform/use-live-clock.ts` (`60s` visibility-aware) replacing all 4 frozen `nowMs` islands + fixing `formatRevisitTemporalCue` status guard (`V-C12-11/12`). | `src/core/{curriculum-spaced-rep,curriculum-revisit,curriculum-mastery,curriculum-layout,settings-types}.ts`, `src/server/{curriculum-sync,curricula,curricula-context}.ts`, `components/platform/use-live-clock.ts`, `components/curricula/{curriculum-studio,curriculum-atlas,curriculum-atlas-primitives,curriculum-mobile-accordion,curriculum-step-sidebar,curriculum-step-sheet}.tsx`, `components/settings/curricula-section.tsx` | Coordinate `D↔B-2`, `D↔C-2`, `D↔C-3` |
| **`D-WS3` — Folio Cross-Chapter Portals, Tier-Aware Syllabus, Filter Bar & Interactive Draft Map (`C11`)** | 1. Build `components/curricula/folio-portal-chips.tsx` and wire clickable cross-chapter portal pills onto **BOTH `FolioDeskSlip` and `FolioStepCard`** (subtle at rest, expanded on focus with `+N`, solving the `72.5%` edge blind spot) + jump-and-unfold handler.<br>2. Enable `"Take in any order"` on `tIdx === 0` root parallel tiers (`curriculum-atlas.tsx:148`) + horizontal/stepped fallback in `folio-connectors.tsx:177` when `y2 <= y1 + 2`.<br>3. Upgrade Syllabus (`curriculum-mobile-accordion.tsx`) with parallel tier bracket rails, desktop 1-line chapter summaries, `line-clamp-2` step titles, and focus cross-chapter coords.<br>4. Add `components/curricula/curriculum-path-filter-bar.tsx` (`All · Ready · Gaps & Revisits · Unstarted` + instant search) across Folio & Syllabus.<br>5. Make Draft `View full map` fully interactive with read-only `<CurriculumStepSidebar>` + `"Ask to tweak this step"` seed (`curriculum-draft-studio.tsx`). | `src/core/curriculum-layout.ts`, `components/curricula/{curriculum-atlas,curriculum-atlas-primitives,folio-portal-chips,folio-connectors,curriculum-mobile-accordion,curriculum-path-filter-bar,curriculum-draft-studio,curriculum-step-sidebar,curriculum-step-sheet}.tsx` | Pure Track D (zero external deps) |
| **`D-WS4` — Revision History/Rollback, Learner Notes, Inline Edit, Discuss Pagination & Batch Inspect (`C11` + Seams)** | 1. Enrich `buildRevisionSnapshotPayload()` (`src/store/curriculum-revisions.ts`) with full problem fields + backward-compatible legacy rehydration; add `POST /api/curricula/[id]/revisions/[revision]/restore` (`src/server/curriculum-revisions.ts`) and `<CurriculumRevisionHistoryDialog />` in TopBar `⋯` + post-patch Undo toast.<br>2. Wire autosaving `"Your notes"` (`learnerNotes`) + `StepSheet ⋯ → Edit step text` (inline typo edit committing a structural revision) inside extracted `step-sheet-sections.tsx`.<br>3. Extract `src/core/chat-tail.ts` (`SSR_TAIL_LIMIT = 20`) and wire into `app/curricula/[id]/page.tsx` + `curriculum-studio.tsx` (`?tailLimit=20`).<br>4. Add batch `scope: "units"` (`unitRefs?: string[]`) to `curriculum_inspect` (`curriculum-schemas.ts`, `curriculum-inspect.ts`) + 1-line guidance in `curriculum-architect/20-revision-doctrine.md`. | `src/core/chat-tail.ts`, `src/store/{curricula,curriculum-revisions}.ts`, `src/server/{curricula,curriculum-revisions}.ts`, `src/agent/tools/{curriculum-schemas,curriculum-inspect}.ts`, `src/agent/prompts/curriculum-architect/20-revision-doctrine.md`, `app/curricula/[id]/page.tsx`, `app/api/curricula/[id]/revisions/[revision]/restore/route.ts`, `components/curricula/{curriculum-studio,curriculum-top-bar,curriculum-revision-dialog,curriculum-step-sheet,step-sheet-sections}.tsx` | Coordinate `D↔F-1`, `D↔E-2`, `D↔G-1` |

---

### 6.2 Offline + Simulated Live Verification Matrix (Certifying Zero-Live-Run Paths!)

#### A. Offline Deterministic State-Machine, Skip Challenge & FSRS-6/FIRe Suite (`npm test`)

| Test Suite | Scenarios & Hard Invariants Asserted |
|---|---|
| **`tests/d-ws1-skip-challenge-matrix.test.ts`** *(Certifying all 12 zero-live-run Skip paths)* | 1. **Clean multi-objective pass** (2 problems covering 3 objectives → `skip_challenge_passed` succeeds → `skipped_verified` + FSRS-6 seed + `UnitRoomSnapshot` Cell 13).<br>2. **Single-problem objective-reuse attack (`V-C12-07`):** 1 clean conclude for `obj_1` cited for `obj_2` → **rejected** (`isError: true`).<br>3. **LLM-emitted `outcome: "dismissed"` attack (`V-C12-08`):** Rejected at TypeBox validation + never treated as synthetic dismissal.<br>4. **User synthetic dismissal (`dismiss_conclude_*`):** Does NOT poison the sitting; subsequent clean solves still pass.<br>5. **Hint-fail (`R1` on `obj_2` after `R0` on `obj_1`):** `skip_challenge_passed` rejected; `obj_1` saved as `demonstrated` (`status = "partial"`), `isPracticeTranscriptEnded === true`, Cell 14 rendered, clicking *Test out* again spawns a fresh sitting.<br>6. **Partial-fail (`surrendered`/`movedOn`):** Same partial credit preservation + fresh re-attempt.<br>7. **Pre-reset isolation (`V-C12-09`):** `skip_challenge_passed` invoked inside a chat created `<= unit.resetAtMs` → **rejected**; current unit stays `not_started`.<br>8. **Mid-turn abort/crash before `persistTurn` (`V-C12-09`):** SQLite never holds orphaned `skipped_verified` without transcript proof.<br>9. **Post-skip Practice miss (`V-C12-10`):** Miss after `skipVerifiedAtMs` demotes `skipped_verified → partial` with `gap`, then clean re-demo promotes to `solid`.<br>10. **Skip session deletion:** `reconcileUnitAfterSessionDeleted` reverts `skipped_verified` cleanly to `not_started` (or surviving Lesson `explored`).<br>11. **Objective-added patch invalidation (`skipValidAfterMs`):** Adding a new objective demotes `skipped_verified → partial` and blocks old pass from re-promoting on subsequent folds.<br>12. **Smart resume:** Active un-failed Skip Challenge resumes; passed or failed Skip Challenge starts fresh. |
| **`tests/d-ws1-bypassed-and-manual-guard.test.ts`** | 1. `5`-unit curriculum (`4 solid + 1 bypassed`) → `trackableUnits = 4, completedUnits = 4, isComplete = true`; TopBar, Sidebar, Home, Chapter header, and `reconcileCurriculumCompletion` all agree (`0` instances of `"4 of 5 solid"` alongside `"Complete"`).<br>2. All-bypassed curriculum (`0` trackable) → `isComplete === false`.<br>3. `bypassCurriculumUnit` on a gap-flagged unit clears `revisitFlaggedReason` and `revisitDueAt` (`V-C11-11`).<br>4. Manual `PATCH` attempting `status: "solid"` or `objectives[].status = "demonstrated"` returns HTTP `400`; `explored` persists across subsequent turns via `manualStatusFloor`.<br>5. Clicking banked problem in `StepSheet` / `PracticeAgendaPanel` resumes open sitting for `problemId` (no duplicate chat!) and opens fresh sitting once `problemId` is concluded. |
| **`tests/d-ws2-fsrs6-fire-spaced-rep.test.ts`** *(Certifying all 10 Spaced Repetition invariants)* | 1. **FSRS-6 DSR progression:** Clean `R0` solves across simulated days (`d0 → d4 → d16 → d52 → d145`) expand stability monotonically with `04:00` study-day alignment.<br>2. **Hint-rung differentiation:** `R1–R2` (`Hard`) vs `R3–R5` (`Soft Lapse`) produce strictly shorter intervals than `R0`, and `R3–R5` contracts stability without erasing `solid`.<br>3. **Confidence hypercorrection:** Miss at explicit `confidence: 90` increases $D$ by `+0.5` more than miss at `confidence: 30` or `null`.<br>4. **12h same-sitting guard:** 4 clean solves within 30 minutes count as 1 review (no stage/stability explosion).<br>5. **DAG FIRe propagation:** Clean solve on downstream unit $v$ at day `t` extends 1-hop (`γ=0.45`), 2-hop (`γ=0.2025`), and 3-hop (`γ=0.091`) ancestors; never moves `dueAt` earlier; never clears `revisitFlaggedReason`.<br>6. **FIRe cap (`0.85`) & commutativity:** Repeated downstream solves never extend an ancestor past `0.85` cumulative credit without explicit verification; deleting $v$'s Practice chat revokes $v$'s implicit credit from $u$ deterministically!<br>7. **2-hop transitive structural remediation:** First structural miss flags 1-hop prereq; second miss while 1-hop is flagged escalates to 2-hop root prereq (capped at `2` new flags).<br>8. **Proportional snooze durability:** `S=4d → +2d`, `S=20d → +7d`, `S=60d → +14d`; survives subsequent Lesson/Practice folds (`snoozedUntilMs`).<br>9. **`spacedRevisits: false` honesty:** Turning toggle OFF hides timed due cues everywhere while preserving structural gap flags.<br>10. **Live clock crossing midnight/rollover:** `useLiveClockMs` flips due badges cleanly without page reload (`formatRevisitTemporalCue` ignores non-completed units). |
| **`tests/d-ws3-folio-syllabus-draft-ui.test.tsx`** | 1. `FolioDeskSlip` AND `FolioStepCard` both render clickable cross-chapter portal chips (`95/131` edges visible!); clicking unfolds collapsed target chapter & selects step.<br>2. Root parallel tier (`tIdx === 0`) renders `"Take in any order"`.<br>3. `FolioChapterConnectors` renders fallback connector when `y2 <= y1 + 2`.<br>4. Syllabus renders parallel bracket rail, desktop chapter summary, unclipped 2-line titles, and filters cleanly across `All / Ready / Gaps & Revisits / Unstarted` + text query.<br>5. Draft `View full map` opens read-only `StepSheet` on click and seeds Shaping composer on `"Ask to tweak this step"`. |
| **`tests/d-ws4-revisions-notes-discuss.test.tsx`** | 1. Enriched revision snapshot preserves full inline & corpus problem definitions; `POST .../revisions/[rev]/restore` commits `rev N+1` while keeping all learner mastery, sessions, and notes on surviving units.<br>2. `learnerNotes` autosaves on debounce + blur and propagates into `curriculum-delta`.<br>3. Direct `Edit step text` updates `title`/`summary`/`objectives[].text` preserving `objective.id` & `demonstrated` status, bumps structural revision, and is undoable via Revision History.<br>4. `app/curricula/[id]/page.tsx` hydrates `<= 20` tail messages (`initialHasMore: true` on 173-msg Mechanics fixture); `curriculum_inspect({ scope: "units" })` returns all 12 DP units in **1 single tool call**. |

#### B. Simulated Multi-Day Live End-to-End Verification (`scripts/eval/curriculum-outer-loop-sim.ts` + Headless Chromium)

Because real dogfooding takes weeks to cross spaced revisit intervals, Track D pairs offline tests with a **time-warped live integration harness** running against an isolated temp SQLite DB + live Next.js server + headless Chromium:
1. **Day 0:** Clone `smoke-data/` *Questions on Weighing* (6 units) into temp `LH_DATA_DIR`; verify Folio cross-chapter portals (`5/6` edges) and root parallel cue (`2/3` chapters) in Paper & Chalk at `1440×900`, `960×760`, `720×450` (`200%` zoom), and `390×844` touch (`CLS = 0.000`, `0` console errors).
2. **Day 0 (Skip Challenge Live Simulation):** Run simulated Skip Challenge on Unit 3 (`non-uniqueness-sign-flips-and-bounds`): verify (a) partial-fail with `R1` hint saves clean objective `1` and renders Cell 14 (`"Test-out not passed · 1/3 saved"`), then (b) fresh Skip Challenge passes remaining objectives → Cell 13 (`"Tested out"`).
3. **Day 4 (Time-Warped Revisit + FIRe Live Check):** Advance injected test clock `+4 days` → verify Unit 1 & Unit 2 surface calmly on Home (`1` cue + `(+1 more)`), Sidebar (`2 to revisit`), and Folio (`2 to revisit` filter). Solve downstream Unit 3 cleanly → verify FIRe extends Unit 2's due date automatically without requiring a redundant Unit 2 drill!
4. **Day 4 (Bypass + Revision Rollback + Discuss Tail):** Bypass Unit 6 → complete Units 4 & 5 → verify TopBar, Sidebar, and Home all display **`Complete`** with `0` `"5 of 6"` contradictions. Apply a patch adding Unit 7, then click **Revision history → Restore** → verify earned mastery on Units 1–5 survives 100% intact. Open 173-message Mechanics Discuss → verify initial SSR paints `20` tail messages with `"Show earlier messages (153 earlier of 173)"`.

---

### Projected Track D SOTA Elevation

| Cog | Baseline (`main`) | Projected Post-Hardening | Key Lift Drivers |
|---|---:|---:|---|
| **`C11` — Curriculum Studio & Path Views** | `7.2 / 10` | **`9.3 / 10`** | Cross-chapter portal chips on `FolioDeskSlip` & cards (closing the `72.5%` edge blind spot), root parallel tiers (`14/26` chapters), tier-aware Syllabus + Path filter bar, clickable Draft full map, lossless Revision History & forward rollback, autosaving `learnerNotes`, inline typo edit, `SSR_TAIL_LIMIT = 20` Discuss pagination, 1-hop batch `curriculum_inspect`. |
| **`C12` — State Machine, Mastery & Spaced Rep** | `7.3 / 10` *(SM `8.8` / SR `4.5`)* | **`9.3 / 10`** *(SM `9.5` / SR `9.2`)* | Unified `bypassed`-excluding `computeCurriculumProgressStats`, all 4 P0/P1 Skip Challenge & post-skip gap bugs closed, honest manual `PATCH` guard, banked problem smart-resume restored, **zero-DDL FSRS-6 + DAG FIRe** default-ON with `R0`/`R1–R2`/`R3–R5` + Confidence calibration, 2-hop transitive remediation, proportional durable snooze, live 60s clock, and full Skip + Revisit test certification. |
| **Track D Mean** | **`7.25 / 10`** | **`9.30 / 10`** | **+2.05 SOTA lift** with **`0` new DDL migrations (`v13`)**, **`0` new npm dependencies**, and **`100%` `CS-WS1..5` + Weave invariance**. |
