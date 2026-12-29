# Chalk & Sky — Track C Bottom-Up SOTA Architecture Solution
## Core Inner Classroom Loop: Lesson Room (`C08`), Side Notes & Citations (`C09`), and Practice Room (`C10`)

**Document Role:** Independent Principal Solution Architect Specification (Track C)  
**Date:** 2026-12-29  
**Frozen Codebase Anchor:** `chalk-and-sky` repository root (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Owned Cogs:** `C08` (Lesson Room & Interactive Assessment Engine) · `C09` (Side Notes, Cite & Cross-App Citation Graph) · `C10` (Practice Room & Retrieval Mechanics, incl. `Practice → Add to Sky`)  
**Master Rumination Back-Link:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) *(§1, §2, §3 Track C, §4 `CW` & 6 Invariants, §5 `N×N` Topology Edges #1 & #10, §6 Journeys 1–3 & 5, §7 Clusters P1–P8, §8 Lesson #1–#8 & Practice #1)*  
**Architect Prompts Back-Link:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md#prompt-3-of-8--track-c-solution-architect-inner-classroom-loop--lesson-side-notes--practice-c08-c09-c10)  
**Verification Status:** Read-only direct source inspection across all Track C modules at repository root + live temp-copy read-only SQLite forensics against `smoke-data/workbench.db` (`v13`; temp copies created in `os.tmpdir()` and deleted immediately). **Zero application files modified; zero `smoke-data/` mutations; zero edits to shared rumination docs.**

---

## Executive Summary of Architectural Rulings

Track C owns the **heart of Chalk & Sky's daily sitting** — the inner classroom loop where the learner thinks, sketches, tests intuition, asks margin questions, and practices cold retrieval. Empirical forensics on `smoke-data/workbench.db` (`v13`) confirm that the inner loop's core reading/motion physics (`TranscriptViewportController`, `buildTurnTimeline`, `<ExhibitStage>`, `"One Sheet, One Place"`) are near-SOTA, **yet three high-blast-radius systemic faults currently cap Track C (`6.77 / 10` mean across `C08–C10`):**

1. **The 6-Layer `Practice → Add to Sky` Split-Brain (`C10` × `C13` × `C06`):** Practice's TopBar promises on-demand charting while `session-modes.ts:74` (`writesToSky: false`) blinds `coverage.ts` to **`61.8%` of Practice's conceptual content** (`28,113` chars of `problem`/`modelSolution`/`conclude` vs. `17,387` chars of prose in `smoke-data/`), hides Practice-born chains in Sky's `ChainTable`, blocks cascade delete with dishonest *"Your Sky is untouched"* copy, omits Sidebar `CoverageMenuBlock`, and leaves `/api/graph/coverage/extract` unguarded against non-Sky session kinds (`curriculum-architect`, `arena`). **Authoritative Proposal:** Split `writesToSky` into orthogonal **`canWriteToSky`** vs. **`autoExtractsToSky`** (`teach: true/true`, `practice: true/false`, all others `false/false`) and add a **settled-problem-aware** `coverage.ts` projection strictly for `kind === "practice"` (zero fingerprint drift on existing `teach` chats).
2. **Epistemic Signal Drop-Off & Second-Class Assessments (`C08` × `C12` × `C13`):** Learners actively moved the **Confidence Meter** off its resting stop on **`93 / 96` (`96.9%`)** of answered MCQs (`smoke-data/`), yet `0` lines of deterministic code consume it, untouched `50%` is indistinguishable from deliberate `50%`, and **Free Recall (`explain`/`recall`)** has `0` live runs with a permanently green `AnsweredCard` that ignores `record_explanation_grade`, no `"Not sure yet"` button despite dead reducer code, no confidence rail, and no probing `recall` grade support. **Authoritative Proposal:** Make `ChalkConfidenceScale` **explicitly unrated by default** (`0.00px` CLS, `0` extra clicks), feed **overconfident misses** (`>= 80%`) and **fragile rights** (`<= 50%`) deterministically into `curriculum-mastery.ts` + `[Prior Lesson Handover]`, elevate Free Recall to full parity via a pure `projectView()` join on `record_explanation_grade`, and **honestly retire** the half-dead `ReadingThinkingField` (`0 / 113` real uses) while keeping historical read-only rendering intact.
3. **Silent Dead Citations, Side-Chat Hard-400 Overflow & Practice Friction (`C09`, `C10`):** **`779 / 1,080` (`72%`)** of `[sky:...]` citations in `smoke-data/` point to `73` deleted node IDs yet render as live `--ink` pills; `[note:<id>]` renders broken clickable buttons; Side-Chat hits an unrecoverable HTTP `400` on context overflow (longest live thread already has `51,007` chars of `lesson_context_json`) and rejects spoiler-safe cross-segment quotes; banked problem clicks bypass `findResumableUnitSession` via hardcoded `fresh: true`; and Skip Challenge exposes a 1-click `"Give me a nudge"` trap button that instantly fails test-out. **Authoritative Proposal:** Ship tri-state citation resolution (`resolved | missing | error`), disable unshipped `[note:]` parsing, add a **3-tier KV-cache-preserving Side-Chat context budgeter**, permit spoiler-safe earlier-segment quotes, restore banked-problem smart resume, and remove the Skip Challenge nudge trap while adding calm human-language coaching/rung visibility.

---

## Section 1 — Independent Empirical Verification Ledger

### 1.1 Temp-Copy SQLite Forensics (`smoke-data/workbench.db`, `user_version = 13`)

Every count below was independently queried on ephemeral read-only temp copies of `smoke-data/workbench.db` (`26` chats, `1,296` messages, `23` side threads / `128` side messages, `133` `curriculum_problems`, `204` `sky_node_evidence`, `127` `graph_node_lines`):

| Domain | Metric Measured Directly in `smoke-data/` (`v13`) | Architectural Implication |
|---|---|---|
| **Chats by Kind** | `teach: 14` (`676` msgs), `curriculum-architect: 6` (`480` msgs), `practice: 5` (`138` msgs), `arena: 1` (`2` msgs). | Real multi-room corpus with 60-msg Practice sittings and 100+ turn Lessons. |
| **MCQ & Confidence (`C08`)** | `120` posed (`50` `probe` + `70` `quiz`); `113` `toolResult`s (`1` error, `9` dismissed, `7` `dontKnow`, `91` right, `5` wrong). Confidence present on **`96 / 96` (`100%`)** non-dismissed, non-`dontKnow` answers: `0%: 1`, `30%: 5`, `50%: 3`, `70%: 9`, `90%: 16`, `100%: 62`. Moved off resting `50%` on **`93 / 96` (`96.9%`)**. **Calibration events:** `1` high-confidence wrong (`100%`), `5` low-confidence rights (`0%: 1`, `30%: 3`, `50%: 1`). | Learners engage deeply and honestly with Confidence (`96.9%` active adjustment!), and real overconfident-miss & fragile-right events already occur in dogfooding — yet `0` deterministic consumers exist. |
| **Thinking Notes vs. Reading Thinking (`C08`)** | `thinking` (in-dock): **`48 / 96` (`50.0%`)** of answered MCQs (`48 / 113` = `42.5%` of results). `readingThinking` (`ReadingThinkingField`): **`0 / 113` (`0.0%`)**. | Confirms in-dock thinking notes are heavily load-bearing, whereas `ReadingThinkingField` is effectively dead (`0` uses). |
| **Free Recall & Coding (`C08`)** | `explain: 0`, `recall: 0`, `record_explanation_grade: 0`, `coding_question: 5`, `coding_problem: 0`. | Confirms `0` live beta-1 exposure on Free Recall and `coding_problem`. |
| **Side Threads & Context Size (`C09`)** | `23` threads (`128` msgs), 100% in `teach` chats (`108` `side-question` markers). Top thread `side_msg_mxnqjod1_4fd364aa` carries **`51,007` chars** in `lesson_context_json` (`~12.8k–17k` tokens) + `3,081` chars of messages; `side_msg_my2nh5od_4c2d7ff2` has `21,212` chars of messages + `14,802` chars `lesson_context_json`. | Proves real single lessons already push Side-Chat toward smaller/mid-window model caps (`32k–64k`) where `side-chat.ts:249-251` hard-fails with HTTP `400`. |
| **Cross-App Citations (`C09`)** | `[sky:]`: `1,085` raw (`1,080` valid pattern; **`779 / 1,080` = `72.1%` reference `73` deleted/missing node IDs!**); `[chat:]`: `595` (`0` dead); `[source:]`: `1,521`; `[note:]`: **`0`**; backticked citations: `14`. | Massive empirical discovery: `72%` of historical `[sky:]` citations point to deleted/merged-away IDs and silently style as active `--ink` links until clicked! Meanwhile `0` `[note:]` citations exist anywhere. |
| **Practice Content & Extraction Blindness (`C10`)** | Across `5` Practice chats (`10` `problem`, `9` `conclude`, `13` `practice-thinking`): `graph_coverage` = **`0` rows**, `nodeProvByChatKind.practice` = **`0`**. Conceptual text volume: `problem.statement` (`6,977` chars) + `modelSolution` (`16,503` chars) + `conclude.verdict` (`4,635` chars) = **`28,115` chars (`61.8%`)** vs. assistant prose **`17,387` chars (`38.2%`)**! In concise sitting `chat_my7o5f4y_03fbf76e`, prose is only `353` chars vs. `2,308` chars of problem/solution/verdict (**`86.7%` invisible**); in `chat_mxytmmyn_79200c65`, `71` chars prose vs. `2,341` chars (**`97.1%` invisible**). Furthermore, in Dec 28–29 Weighing Practice (`chat_my72y5mf`, `chat_my86urjk`), `6 / 6` `practice-thinking` submissions were **sketch-only (`text: ""` + Drawing Pad PNG)**! | Empirically proves `coverage.ts` is structurally blind to Practice's core knowledge payload. Also highlights that learner Practice submissions are heavily visual/sketch-based. |
| **Practice Concludes, Rungs & Banked Problems (`C10`)** | `9` concludes: `7` `solved` (`rung: null`), **`2` `solvedWithHints` (`rung: "R0"`, one with `missClass: "execution"`)**, `0` `retest`. `curriculum_problems`: **`133 / 133` `origin = "banked"` (`0` `generated-drill`)**, `4` attempts, `3` clean solves. `curriculum_unit_sessions`: `7` `lesson`, `4` `practice` (`1` with `problem_id`), `0` `skip_challenge`. | Newly discovered **`R0` rung semantic drift**: models emit `outcome: "solvedWithHints", rung: "R0"` even though `isCleanPracticeSolve` treats `R0` as clean when paired with `solved`! |

### 1.2 Claim-by-Claim Verification Ledger (`C08`, `C09`, `C10`)

| # | Cog | Rumination / Prompt Claim | Status | Exact Verified Ground Truth (`file:line` & Evidence) |
|---|---|---|---|---|
| **V01** | `C08` | Confidence Meter has `79%` usage (`95/120`), 0 deterministic consumers, untouched `50%` indistinguishable from deliberate `50%`, MCQ-only. | **Corrected & Strengthened** | **Actual usage is `96 / 96` (`100%`) of answered MCQs** (`96/120` posed; `93/96 = 96.9%` moved off `50%`, plus `1` at `0%` omitted by rumination). Confirmed `DEFAULT_CONFIDENCE_INDEX = 2` (`src/core/question-core.ts:442`), MCQ-only (`components/room/question-dock-footer.tsx:136`, `question-core.ts:790`), and `0` deterministic code readers across `src/core/`, `src/server/`, `src/store/`. |
| **V02** | `C08` | Free Recall `AnsweredCard` & `Fold` ignore `record_explanation_grade` (staying green on `passed: false`). | **Confirmed** | `components/answered-card.tsx:318-323` unconditionally renders green `text-[var(--tick)]` `"Compare with the key"` whenever `committedKey` is non-empty; `buildFold` (`:125-127`) returns `{ summary: stemAndChoice }` with zero mark/trailing verdict; `src/core/view.ts` never joins `record_explanation_grade` onto `tool-explain`/`tool-recall`. |
| **V03** | `C08` | Free Recall missing `"Not sure yet"` despite dead code in `curriculum-mastery.ts:378`; missing confidence rail; no grading tool on probing `recall`; rigid global toggle. | **Confirmed + Path Corrected** | **File path correction:** `question-dock-footer.tsx` and `question-note-input.tsx` live at `components/room/question-dock-footer.tsx` (line `167`: `{kind === "quiz" && ...}`) and `components/room/question-note-input.tsx`, NOT root `components/`. Confirmed dead `details?.dontKnow === true` branch at `src/core/curriculum-mastery.ts:378`, `record_explanation_grade` gated behind `blockIfProbing` at `src/agent/tools.ts:602` + `validExplainToolCallIds` checking only `block.name === "explain"` (`src/agent/tools/plan.ts:266`), and binary `quizMechanics(enabled)` (`src/agent/tools.ts:487`). |
| **V04** | `C08` | `ReadingThinkingField` gated unreachable at `dock-overlay.tsx:735` contradicting `20-question-tools.md:10`; `coding_question` compaction drops `readingThinking`. | **Confirmed** | Verified `components/dock-overlay.tsx:732-736` (`readingThinking.trim().length > 0 || Boolean(dictation?.active)`), `src/agent/prompts/shared/20-question-tools.md:10` (promises `thinkingWhileReading`), `src/core/compaction.ts:512-523` (extracts `rec.thinking` only, dropping `rec.readingThinking`), and `0 / 113` real uses in `smoke-data/`. |
| **V05** | `C08` | Transcript pagination click-only; `Ctrl+F` (`SessionFind`) blind to unloaded pages. | **Corrected (Nuanced Defect Found!)** | Click-only `Show earlier messages` confirmed (`components/room/chat-transcript-section.tsx:218-230`). **Correction on `SessionFind`:** `components/session-find.tsx:167-197` *already* queries `/api/chats/[id]/search` (FTS5) and renders `"N in earlier history · Load"`. **Two real bugs discovered instead:** (1) `components/chat.tsx:182` wires `onEnsureMessageLoaded={m.runtime.ensureEarlierHistoryLoaded}`, ignoring `messageId` and loading ALL history rather than `ensureMessageLoaded(messageId)`; (2) `remoteHits` does NOT filter by `hit.seq < oldestSeq`, falsely reporting hits already in the loaded DOM as `"in earlier history"`. Also `session-find.tsx:266,270,274` retain 3 raw `title=` attributes. |
| **V06** | `C08` | Giant 900–990 LOC room controllers & 47-prop `ChatProps`. | **Corrected (54 Props!)** | Exact LOC verified: `session-model.ts` (`987`), `use-chat-room-model.ts` (`956`), `chat-transcript.tsx` (`944`), `chat.tsx` (`940`), `dock-overlay.tsx` (`917`). **Correction:** `ChatProps` (`components/room/use-chat-room-model.ts:83-155`) actually has **54 props**, not 47! |
| **V07** | `C09` | Broken `[note:<id>]` citations unconditionally fail. | **Confirmed** | `src/core/remark-citations.ts:445`, `components/md-blocks.tsx:487,589` render clickable `StickyNoteIcon` `"Preview note"` buttons, while `components/platform/markdown-reference-context.tsx:167-172` unconditionally returns `"This study note isn't available in this view."` (`0` `[note:]` citations in `smoke-data/`). |
| **V08** | `C09` | Silent dead-link styling for deleted `[sky:]`/`[chat:]`/`[source:]` targets. | **Confirmed & Quantified** | `markdown-reference-context.tsx:210-354` caches `null` on `404` and returns `undefined` from `getSkyLabel`/`getSourceLabel`/`getChatMeta`, making deleted targets indistinguishable from loading state; `md-blocks.tsx:549-556` falls back to active `--ink` pills. **`779 / 1,080` (`72.1%`)** of `[sky:]` citations in `smoke-data/` hit this defect! |
| **V09** | `C09` | Side-Chat hard-fails with HTTP `400` on context overflow (zero compaction/windowing). | **Confirmed** | `src/server/side-chat.ts:248-251` estimates `chars / 4` (ignoring `context-budget.ts`!) and returns HTTP `400` with zero trimming/windowing. Longest live thread already has `51,007` chars in `lesson_context_json`. |
| **V10** | `C09` | Side Notes invisible to Sky extraction (`coverage.ts:52-60`); cross-segment quote rejection HTTP `400` (`side-chat.ts:171-180`). | **Confirmed** | Verified `src/core/coverage.ts:52-60` (assistant prose only) and `src/server/side-chat.ts:171-180` (`sideSegmentId(record.messages, source.id) !== target.anchor.messageId` → HTTP `400`). |
| **V11** | `C09` | `SideThreadPopover` `zIndex: 60` over tooltips; Side-Chat skips `PathText`; `CSS.highlights` fragility. | **Confirmed** | `components/side-thread.tsx:548` hardcodes `zIndex: 60` outside `InteractionLayers`; `:336` renders learner text with `ClassroomText` directly (bypassing `PathText`); `components/room/use-chat-citations-and-side-thread.ts:242-279` re-syncs highlights only on `[transcriptElement, sideCitations, busy, nativeMessages.length]`, dropping highlights across `<Fold>` expansion, `oldestSeq` window jumps, and async DOM settles. Also `components/citation-chip.tsx:81` retains a raw `title={citation.text}`. |
| **V12** | `C10` | 6-layer `Practice → Add to Sky` split-brain contradiction. | **Confirmed + Layer 7 Defect Found!** | Verified all 6 layers: (1) `chat-header.tsx:474`, `sky-sync-pill.tsx:79,354`, `extract/route.ts:9,40`; (2) `session-modes.ts:74` (`writesToSky: false`); (3) `source-organization.ts:40` & `chain-table-body.tsx:114-130` hide Practice chains; (4) `coverage.ts:52-60` ignores `problem`/`modelSolution`/`conclude` (`61.8%` invisible in `smoke-data/`); (5) `delete-session-dialog.tsx:85,154,258` hides Sky checkbox & claims `"Your Sky is untouched"` (contradicting `curricula.ts:835-845` & SQLite `sky_node_evidence` cascade); (6) `sidebar-dialogs.tsx:161` gates `CoverageMenuBlock` to `kind === "teach"`. **Newly Discovered (Layer 7):** `app/api/graph/coverage/extract/route.ts` never checks session mode eligibility at all — allowing manual extraction of `curriculum-architect` and `arena` chats! |
| **V13** | `C10` | Banked problem smart-resume bypassed via hardcoded `fresh: true`. | **Confirmed** | Verified both `components/curricula/curriculum-step-sheet.tsx:737` and `components/curricula/practice-agenda-panel.tsx:90` hardcode `{ problemId: p.id, fresh: true }`, completely bypassing `findResumableUnitSession` (`src/core/curriculum-watermarks.ts:346-352`). |
| **V14** | `C10` | Invisible `R0–R5` hint ladder (especially punitive in Skip Challenge); dead `origin: "generated-drill"`; no Practice confidence. | **Confirmed + Newly Discovered Bugs** | Confirmed `133/133` `"banked"` (`0` `"generated-drill"`). **Newly Discovered Defect #1:** `components/practice-dock.tsx:581` and `components/plugin-problem-dock.tsx:157` mount the 1-click `"Give me a nudge"` preset button **even inside Skip Challenge**, tempting learners to click a button that immediately fails test-out! **Newly Discovered Defect #2:** `smoke-data/` shows models recording `outcome: "solvedWithHints", rung: "R0"`, conflicting with `isCleanPracticeSolve` (`curriculum-mastery.ts:464`) and `10-doctrine.md` (`R0` = free attention redirect). |
| **V15** | `C10` | *(Newly Discovered)* `SkySyncPill` ignores `graph.enabled === false` until async fetch settles & lacks `Practice` evidence-only clarification on delete. | **Newly Discovered** | `components/sky-sync-pill.tsx:108` checks `graphRead?.enabled === false`, which is `undefined` until `/api/settings` resolves, causing a brief flash on Practice/Lesson headers when Sky is disabled (intersects Track B `C07`). |

---

## Section 2 — Explicit Cheque & Accountability Resolution Table

Every Accountability Question, broken cheque, and dead scaffold under `C08–C10` is resolved below with an explicit Beta-1 disposition (`Harden to SOTA` | `Simplify / Descope Honestly` | `Defer Post-Beta-1`):

| ID | Cog | Broken Promise / Accountability Question | Disposition | Binding Resolution |
|---|---|---|---|---|
| **C-Q1** | `C08` | **Confidence Meter:** What deterministic value should Confidence furnish across mastery, spacing, and calibration — and how do we separate "unrated" from "50%" without adding friction? | **Harden to SOTA** | Make `ChalkConfidenceScale` **unrated by default** (`confidenceTouched: false`, hollow resting thumb, `"—"` readout, `0.00px` CLS); clicking/dragging/arrowing *any* stop (including `50%`) marks it rated; untouched submits `confidence: undefined`. Propagate `confidence` onto `LessonCheckOutcome` and classify **overconfident miss (`>= 80%`)** (prioritized misconception + Practice discrimination handover + shorter revisit signal) and **fragile right (`<= 50%`)** (does NOT clear Lesson-origin gap + flagged in handover for cold Practice verification). Zero gamification scores/gauges. |
| **C-Q2** | `C08` | **Free Recall (`explain`/`recall`):** Global switch vs. mixed mode, and full parity for `AnsweredCard`, `Fold`, `"Not sure yet"`, Confidence, and probing `recall`? | **Harden to SOTA** *(Mixed mode: Defer Post-Beta-1)* | Achieve **100% parity** on Free Recall: (1) `projectView()` joins `record_explanation_grade` onto `tool-explain`/`tool-recall` so `AnsweredCard` & `Fold` render real `Right` (`--tick`, Law 2 fold) / `Not yet` (`--miss`, Law 1 stay-open) / neutral `"Compare with the key"` (pending); (2) enable `"Not sure yet"` on `explain`/`recall`, reviving `curriculum-mastery.ts:378`; (3) mount unrated-by-default `ChalkConfidenceScale` on `explain`/`recall`; (4) unlock `record_explanation_grade` during Probing for `recall` (`0` new tools). Keep global `choice`/`free` switch in Beta-1 to stay within `PREFIX_TOKEN_CEILINGS.lesson.toolCount = 19`; defer `"Mixed"` mode post-Beta-1. |
| **C-Q3** | `C08` | **`ReadingThinkingField` (`thinkingWhileReading`):** Fully remove or cleanly surface? | **Simplify / Descope Honestly** | **Retire cleanly** from live UI and prompts (`0 / 113` real uses; already intentionally hidden on fresh checks at `dock-overlay.tsx:735`; Side-Chat owns mid-reading questions and in-dock `"Add a note to your thinking"` has `50%` usage). Remove dead mount in `dock-overlay.tsx` + contradictory bullet in `20-question-tools.md:10`. Retain read-only legacy replay in `AnsweredCard`, `side-chat.ts`, and `compaction.ts` (`coding_question`) so historical records never lose data. |
| **C-Q4** | `C08` | **Transcript Pagination & `Ctrl+F` (`SessionFind`):** Click-only loading and unloaded-page search bugs. | **Harden to SOTA** | Add anchor-locked top-sentinel `IntersectionObserver` auto-load (preserving the manual button as accessible fallback) with `preserveAnchor()` (`0.00px` drift). Fix `SessionFind`: filter `remoteHits` strictly to `seq < oldestSeq`, wire `chat.tsx:182` to `m.runtime.ensureMessageLoaded(messageId)` (instead of loading all history blindly), enable seamless step-into-earlier-history when wrapping past match `0`, and replace 3 raw `title=` attrs with `<Hint>`. |
| **C-Q5** | `C08` | **Giant 900–990 LOC room controllers & 54-prop `ChatProps`.** | **Harden to SOTA** | Group `ChatProps` from `54` flat props into `6` cohesive typed sub-objects; extract `ChatFromSeed`, `TranscriptMessageRow`, `useDockFoldController`, and `session-stream-driver.ts` so every Track C file lands cleanly at `<= 700 LOC` with zero circular imports. |
| **C-Q6** | `C09` | **Side-Chat Context Overflow:** How to handle long lessons/threads exceeding context window without breaking spoiler seals or KV-cache stability? | **Harden to SOTA** | Ship a **3-tier pure request-time context budgeter (`fitSideChatTurnsToContextBudget`)** using `estimateTextTokens()` (not `chars / 4`): (0) exact untouched replay when within budget (**100% KV-cache invariant**); (1) anchor-preserving `<lesson>` window (`anchor ± 2 segments` + open sealed prompts verbatim, oldest pre-anchor trimmed); (2) collapse older `<lesson_update>` deltas; (3) sliding window on ultra-long side threads keeping Turn-0 anchor + newest `K` exchanges. Zero SQLite loss; eliminates HTTP `400` brick walls. |
| **C-Q7** | `C09` | **Citations (`[note:]` & deleted `[sky:]/[chat:]/[source:]`):** How should deleted/broken targets render, and should `[note:]` be gated off? | **Harden to SOTA** (`[note:]`: **Simplify / Descope Honestly**) | Gate `[note:<id>]` parsing **OFF** in `remark-citations.ts` until Study Notes ship post-Beta-1 (zero clickable buttons that unconditionally fail). Upgrade `MarkdownReferenceProvider` to tri-state (`resolved | missing | error`) + SSE invalidation; render confirmed-`404` targets (`779` live hits in `smoke-data/`) as calm muted dashed pills (`Removed star` / `Removed session` / `Removed source`, non-interactive with explanatory `<Hint>`). |
| **C-Q8** | `C09` | **Side Notes → Sky Extraction:** Should Side Notes feed Sky extraction or stay margin-only? | **Simplify / Descope Honestly** | **Keep Side Notes margin-only by explicit design** in Beta-1. Preserves `coverage.ts` SHA-256 parity across all existing `teach` chats, avoids unverified tangent pollution and broken Sky deep-links, and honors the `"main board = durable curriculum/Sky, side notes = colleague at next desk"` mental model. Clarify this calmly in `SkySyncPill` popover copy (`"Charts ideas from the main board"`). |
| **C-Q9** | `C09` | **Cross-segment quotes (HTTP `400`), `CSS.highlights` resilience, `SideThreadPopover` z-index, and Side-Chat `PathText`.** | **Harden to SOTA** | Relax `side-chat.ts:171-180` from same-segment equality to **spoiler-safe temporal causality** (allow quoting any settled non-future assistant message in the same chat, rejecting only messages in later unanswered open checks/problems). Add debounced `MutationObserver` (paused while `busy`) + `oldestSeq` dep for `CSS.highlights`. Register `SideThreadPopover` in `InteractionLayers` (no hardcoded `zIndex: 60`) and unify learner prose onto Track A's `PathText` + block Markdown renderer. |
| **C-Q10** | `C10` | **`Practice → Add to Sky` 6-Layer Split-Brain:** Chart legitimately across all 6 layers OR retire Practice charting cleanly? | **Harden to SOTA** *(Option A Primary Proposal)* | **Split `writesToSky` into `canWriteToSky` + `autoExtractsToSky`** (`teach: true/true`, `practice: true/false`, others `false/false`) and fix **all 7 layers**: (1) `session-modes.ts`; (2) settled-problem-aware `coverage.ts` for `practice` (`problem.statement` + `modelSolution` + `conclude.verdict` + assistant debrief prose, strictly excluding active unconcluded problems); (3) `extract/route.ts` enforces `sessionModeCanWriteToSky(record.kind)` + `extractionEnabled`; (4) `source-organization.ts` & `chain-table-body.tsx` show Practice-born chains; (5) `delete-session-dialog.tsx` exposes Sky cascade checkbox whenever `canWriteToSky` is true AND accurately states that mastery evidence is updated; (6) `sidebar-dialogs.tsx` mounts `CoverageMenuBlock` for Practice; (7) post-merge hook reconciles `sky_node_evidence`. |
| **C-Q11** | `C10` | **Banked Problem Smart-Resume Bypass:** Why `fresh: true` on `StepSheet` & `PracticeAgendaPanel`, and what is the intended UX? | **Harden to SOTA** | Remove hardcoded `fresh: true` from `curriculum-step-sheet.tsx:737` and `practice-agenda-panel.tsx:90` so clicks invoke `findResumableUnitSession({ problemId })` (resuming open unfinished sittings on that problem, starting fresh if concluded or unstarted). Surface `"Resume"` vs. `"Practice"` affordance label on banked problem rows when an open sitting for that `problemId` already exists; keep `"Start fresh sitting"` in `StepSheet`'s `⋯` overflow menu. |
| **C-Q12** | `C10` | **`R0–R5` Hint Ladder Transparency & Skip Challenge Trap.** | **Harden to SOTA** | (1) Remove the 1-click `"Give me a nudge"` trap button from `PracticeDock` / `PluginProblemDock` whenever `unitRoom.role === "skip_challenge"`, replacing it with a calm hairline note (*"Independent test-out — hints end test-out"*). (2) Surface calm non-gamified hint labels on `ConcludeCard` & `Fold` (`R1–R2`: *"with a light nudge"*, `R3–R5`: *"with guided steps"*; raw `R0–R5` + `missClass` strictly in Developer Mode) and a quiet `"Working with coaching"` indicator on active `ProblemCard` once coaching exchanges begin. (3) Normalize `R0` semantics: `solvedWithHints` requires `rung ∈ R1–R5` (never `R0`); `R0` stays strictly for zero-cost attention redirects on `solved`. |
| **C-Q13** | `C10` | **Dead `origin: "generated-drill"` & Practice Confidence Rating.** | **Simplify / Descope Honestly** | Keep `origin: "generated-drill"` DB `CHECK` constraint forward-compatible (zero DDL churn) and annotate `@internal Reserved post-Beta-1` in `contracts/curriculum.ts` (no net-new drill-capture feature under Beta-1 freeze). **Explicitly descope Confidence slider on Practice** — Practice is an iterative multi-submission working trace where cold-retrieval rung (`R0–R5`) and outcome are the true epistemic signals; slapping a slider on every working trace adds friction without signal. |

---

## Section 3 — Cog-by-Cog Bottom-Up SOTA Design

---

### 3.1 Cog `C08` — Lesson Room & Interactive Assessment Engine

**Current SOTA:** `7.4 / 10` → **Projected Post-Hardening SOTA:** **`9.2 / 10`**  
**Industry SOTA Reference Patterns:**
- **Gardner-Medwin Confidence-Based Assessment (CBM) & Butterfield–Metcalfe (2001) Hypercorrection Effect:** Metacognitive confidence is only valid when **unrated by default** (eliminating anchor bias on `50%`) and only useful when high-confidence errors and low-confidence guesses trigger distinct pedagogical follow-ups without gamified point penalties.
- **Unidirectional View Projection Join (Redux/Elm/Linear Pattern):** Derived UI state (`explain` verdict from `record_explanation_grade`) is joined deterministically in the pure projection layer (`src/core/view.ts`), never via imperative component-level transcript scanning.
- **Anchor-Locked Infinite Scroll + Server-Filtered Find (VS Code / Linear / Slack Pattern):** Prepending earlier history uses `IntersectionObserver` + pre-paint `preserveAnchor()` (`0.00px` drift), while `Ctrl+F` partitions loaded DOM matches (`seq >= oldestSeq`) cleanly from server FTS5 matches (`seq < oldestSeq`).

#### 3.1.1 Honest Confidence Contract (`Unrated-by-Default` + Deterministic Calibration)

**UI & State Machine Contract (`components/confidence-rail.tsx`, `components/room/question-dock-form.tsx`, `src/core/question-core.ts`):**
1. **`QuestionFormDraft` & `ChalkConfidenceScale`:**
   - Extend `QuestionFormDraft` with `confidenceTouched: boolean` (default `false`; `confidenceIndex` stays `DEFAULT_CONFIDENCE_INDEX = 2` strictly for initial thumb resting geometry).
   - Add `rated?: boolean` prop to `ChalkConfidenceScale` (defaults to `true` when `interactive === false` so historical static records render unchanged):
     - When `interactive && !rated && !disabled`: render the resting chalk track + stop notches + a **hollow subtle `--line-strong` resting ring** centered at `50%`, **zero `--ink` sweep fill** (`opacity-0`), and readout **`"—"`** in `--dust` (identical fixed `w-10` width → **`0.00px` CLS**).
     - `onChange(pct)` fires on pointer click/drag OR `ArrowLeft`/`ArrowRight`/`Home`/`End` — **even if the learner clicks directly on the `50%` stop** (bind `onPointerDown` / `onClick` on the `<input type="range">` so clicking `50%` when `value === 50` still commits `rated = true`!).
     - Clicking `Reset` is unnecessary; clearing selection or toggling `"Not sure yet"` resets `disabled = true`.
   - `captureRequest()` sends `confidence: confidenceTouched ? CONFIDENCE_STOPS[ci] : undefined`.
   - **Availability:** Mount `ChalkConfidenceScale` for BOTH `kind === "quiz"` AND `kind === "explain"` (disabled when `sel.dontKnow` or, for `explain`, when `text.trim().length === 0 && readyAttachments === 0`). Update `buildAnswer()` (`src/core/question-core.ts:790`) to accept `req.confidence` on both `quiz` and `explain` whenever `!base.dontKnow && req.confidence !== undefined`.
   - **Backward compatibility:** Existing persisted `QuestionAnswerData` rows with `confidence: 50` still render `"50%"` cleanly. In `25-confidence.md` (which is **NOT** altered in any bedrock file — keep LearnHarness's `25-confidence.md` intact, or coordinate with Track F if a 1-line note on omitted/unrated confidence is needed), note that `compactAnswerForModel` already omits `confidence` when `undefined`, so LLMs already handle absent `confidence` cleanly!

2. **Deterministic Epistemic Calibration (`src/core/curriculum-mastery.ts` & `src/core/curriculum-handover.ts`):**
   - Extend `LessonCheckOutcome` (`src/core/curriculum-mastery.ts:43`) with:
     ```ts
     readonly confidence?: number | null;
     readonly calibration?: "overconfident_miss" | "fragile_correct" | "calibrated" | null;
     ```
   - Pure helper `classifyCheckCalibration(passed: boolean, confidence: number | null | undefined)`:
     - If `confidence == null`: returns `null`.
     - If `!passed && confidence >= 80`: returns `"overconfident_miss"` *(Butterfield–Metcalfe hypercorrection priority)*.
     - If `passed && confidence <= 50`: returns `"fragile_correct"` *(lucky/hesitant guess — not sturdy ground)*.
     - Otherwise: returns `"calibrated"`.
   - **Deterministic effects inside `foldUnitMasteryState()` (`src/core/curriculum-mastery.ts:547-580`):**
     1. **Overconfident Miss (`!passed && confidence >= 80`):** Prepends `[high-confidence miss]` tag onto the objective's recorded `misconception` (bounded cleanly) and sorts overconfident misses ahead of ordinary misses in `diagnosticState.misconceptions` (within the existing 6-item cap) so `[Prior Lesson Handover]` surfaces them first to Practice (prompting a `discrimination` demand).
     2. **Fragile Correct (`passed && confidence <= 50`):** Does **NOT** clear an existing Lesson-origin `gap` on that objective (only a confident or unrated pass clears a Lesson-origin `gap` back to `unassessed`!). Still records `evidenceRefs` and `lastAssessedAt`, and flags the objective in `[Prior Lesson Handover]` as *"passed hesitantly (`<=50%` confidence) — verify cold"*.
   - **Zero SQLite DDL required:** `LessonCheckOutcome` is folded live from persisted `chat_messages` (`toolResult.details.confidence`), and `diagnosticState` is already JSON-serialized in `curriculum_units.diagnostic_state_json`. *(Optional `confidence INTEGER` column on `sky_node_evidence` is proposed to Track D/E in §4 if a `v14` migration is consolidated by Architect #8.)*

#### 3.1.2 First-Class Free Recall (`explain` / `recall`) Parity

| Layer | File | Exact Contract Change |
|---|---|---|
| **Projection Join** | `src/core/view.ts` | Inside `projectView()`, collect a `Map<string, { passed: boolean; misconception?: string }>` of every non-error `record_explanation_grade` tool call (using the latest grade per target `toolCallId`). Attach `part.explanationGrade = grade` onto the matching `tool-explain` / `tool-recall` `LhViewPart`. *(Mirrors the existing `part.reveal = modelSolutionForConclude(...)` pattern at `view.ts:251` — zero UI transcript scanning!)* |
| **Disclosure Policy** | `src/core/board-physics.ts` | Extend `SettledDisclosureInput` with `explanationPassed?: boolean`. When `kind === "explain" || kind === "recall"` and `explanationPassed === true`, obey **Law 2** (auto-fold on learner's next action, matching right-answered MCQ); when `explanationPassed === false` or `undefined` or `dontKnow`, obey **Law 1** (stay open until manually folded). |
| **Card & Fold UI** | `components/answered-card.tsx` | Read `explanationGrade?: { passed: boolean; misconception?: string }` prop passed from `TranscriptMessageRow`. In `buildFold()` & verdict header: (a) `dontKnow` → `TeacherMark kind="set-aside"` + `"Not sure yet"`; (b) `explanationGrade?.passed === true` → `TeacherMark kind="tick"` + `"Right"` (plus `· 90%` if rated); (c) `explanationGrade?.passed === false` → `TeacherMark kind="not-yet"` + `"Not yet"` in `--miss` (plus subtle misconception line inside expanded card if present); (d) ungraded/pending → neutral `--dust` `"Compare with the key"` (retiring the misleading green `--tick` dot!). |
| **Dock Footer** | `components/room/question-dock-footer.tsx` & `question-dock-form.tsx` | Enable `"Not sure yet"` button for `kind === "quiz" || kind === "explain"` (currently gated at `:167` to `kind === "quiz"`). When `sel.dontKnow` is toggled ON for `explain`/`recall`, `canSubmit` becomes `true` even with empty `text`, `ChalkConfidenceScale` disables cleanly, and `buildAnswer()` emits `{ kind: "explain", dontKnow: true }` — activating the existing `curriculum-mastery.ts:378` reducer branch! |
| **Probing `recall` Grading** | `src/agent/tools.ts`, `src/agent/tools/plan.ts`, `src/core/input-events.ts` | (1) Remove `blockIfProbing` wrapper from `record_explanation_grade` in `createLessonTools` (`tools.ts:602`) and mount it in `createProberTools` when `mechanics === "free"`. (2) Update `validExplainToolCallIds()` (`plan.ts:266`) to accept `block.name === "explain" || block.name === "recall"` (and skip `livePlanStatusLine` when no `tree` exists yet). (3) Update `input-events.ts:321` trailer to emit for both `pending.tool === "explain"` and `pending.tool === "recall"` whenever `!dismissed && !dontKnow`. **Net new tools: `0`** (`PREFIX_TOKEN_CEILINGS` untouched!). |

#### 3.1.3 Clean Retirement of `ReadingThinkingField`
1. **Remove unreachable mount:** Delete the conditional `<ReadingThinkingField ... />` block from `components/dock-overlay.tsx:732-763` and simplify `useChatDockState` / `ChatDockSection` / `PluginQuestionDock` to drop active `readingThinking` draft-capture props. Archive/delete `components/reading-thinking.tsx` (once tests referencing live input are updated to legacy read-only replay).
2. **Prompt bijection fix:** Remove the 1-line `- **Reading channel (thinkingWhileReading).** ...` bullet from `src/agent/prompts/shared/20-question-tools.md:10` (reducing Lesson static prefix by ~35 tokens; `20-question-tools.md` is not an immutable LearnHarness bedrock file).
3. **100% Legacy Read-Only Compatibility:** Keep `QuestionAnswerData.readingThinking` typed as `@deprecated readonly readingThinking?: string`, keep `AnsweredCard` (`answered-card.tsx:271`) and `side-chat.ts` rendering it if present on historical transcripts, and add `rec.readingThinking` preservation to `compaction.ts:512-523` so legacy `coding_question` records never lose data.

#### 3.1.4 Seamless Pagination, Fixed `SessionFind` & Modular Room Decomposition
1. **Anchor-Locked Top-Sentinel Pagination (`components/room/chat-transcript-section.tsx`):**
   - Keep the existing `Show earlier messages (N earlier of M)` button as the accessible/explicit trigger and attach a passive `IntersectionObserver` (`root: scrollRef.current, rootMargin: "400px 0px 0px 0px"`) to its container.
   - Fire `onLoadEarlier(24)` automatically ONLY when `hasMoreHistory && !loadingEarlier && viewportState.phase === "settled-reading" && !viewingEarlierPassage`. Because `loadEarlierMessages` already wraps `prependMessages` in `scrollContextRef.current?.preserveAnchor(...)`, upward scrolling through a 100-turn lesson becomes continuous with `0.00px` text jump.
2. **`SessionFind` (`Ctrl+F`) Unloaded-History Parity (`components/session-find.tsx`, `components/chat.tsx`):**
   - Pass `oldestSeq={m.runtime.oldestSeq}` and `onEnsureMessageLoaded={m.runtime.ensureMessageLoaded}` (fixing `components/chat.tsx:182` which passed `ensureEarlierHistoryLoaded` ignoring `messageId`!).
   - Filter `remoteHits` strictly to `hit.seq < oldestSeq` (`earlierHits`) so hits already rendered in the loaded DOM never inflate the `"N in earlier history"` pill.
   - When the learner clicks `"N in earlier history · Load"` (or presses `Shift+Enter` at match `1/M` when `earlierHits.length > 0`), call `onEnsureMessageLoaded(earlierHits[0].messageId)`, wait for DOM commit, and land directly on the loaded match!
   - Replace native `title=` attributes at `session-find.tsx:266,270,274` with `<Hint>` (Track A compliance).
3. **Room Controller & `ChatProps` Decomposition (All Files `<= 700 LOC`, Zero Cycles):**
   - Group `ChatProps` (`54` flat props → `6` cohesive sub-objects) in `components/room/chat-props.ts`:
     - `identity`: `{ chatId, title, kind, initialError }`
     - `hydration`: `{ initialMessages, initialHasMore, initialOldestSeq, initialTotalMessages, initialPrefixPhase, initialPlanFallback, initialTurns, initialPricing, initialSideChats, initialJobs, initialPendingPermissions, initialSittingSummary }`
     - `runtimeBoot`: `{ initialPrompt, initialSideThreadId, initiallyInFlight, initiallyCompacting, initialConfigured, initialModels, initialChatSettings, initialChatSettingsSeeded, initialPluginDisabled, initialPluginQuestionAvailability, initialPluginProblemAvailability }`
     - `layoutSlots`: `{ initialCompanionOpen, initialCompanionWidthPx, breadcrumb, extraCompanionPanels, headerPhaseOverride, headerSubtitleExtra, headerRightExtra, headerSlot, containerClassName, emptyStateOverride, transcriptTopSlot, aboveComposerExtra, curtainLabel, disableCurtain }`
     - `curriculum`: `{ unitRoom, nextActionMode, launchingUnitAction, onLaunchUnitRole }`
     - `hostHooks`: `{ composerSeed, composerPlaceholder, surfaceActive, shortcutPath, autoFocusToken, onRenameTitle, onBusyChange, onBeforeSendAttachments, onTelemetryChange }`
   - Extract 4 cohesive sub-modules to eliminate the 900–990 LOC ceiling cluster:
     - `components/chat.tsx` (`940 LOC`) → extract `ChatFromSeed` to `components/room/chat-from-seed.tsx` (`~300 LOC`), leaving `chat.tsx` at `~630 LOC`.
     - `components/chat-transcript.tsx` (`944 LOC`) → extract `TranscriptMessageRow` to `components/room/transcript-message-row.tsx` (`~350 LOC`), leaving `chat-transcript.tsx` at `~590 LOC`.
     - `components/dock-overlay.tsx` (`917 LOC`) → extract fold/arrival state & scroll subscriptions to `components/room/use-dock-fold-controller.ts` (`~230 LOC`), leaving `dock-overlay.tsx` at `~680 LOC`.
     - `components/room/session-model.ts` (`987 LOC`) → extract SSE consume/reattach/send-retry transport into `components/room/session-stream-driver.ts` (`~310 LOC`), leaving `session-model.ts` at `~670 LOC`.

---

### 3.2 Cog `C09` — Side Notes, Cite & Cross-App Citation Graph

**Current SOTA:** `7.3 / 10` → **Projected Post-Hardening SOTA:** **`9.1 / 10`**  
**Industry SOTA Reference Patterns:**
- **Obsidian / Notion Unresolved-Link Honesty:** Broken internal backlinks are visually distinct at rest (muted dashed/strikethrough affordance) rather than masquerading as healthy primary links that fail on click.
- **Anchor-Pinned Sliding Context Budgeter (Cursor / Claude Code Pattern):** When a margin helper thread outgrows a model's context window, degrade gracefully in request-time tiers — pinning the active anchor verbatim and shedding oldest non-anchor prose — while remaining 100% byte-identical (KV-cache warm) whenever within budget.
- **Observer-Driven Non-Mutating Highlights (Browser Custom Highlight API):** Pair `CSS.highlights` with an idle-debounced DOM `MutationObserver` (paused during streaming) so highlights survive pagination, `<Fold>` toggles, and KaTeX async layout without ever mutating React DOM.

#### 3.2.1 Citation Graph Honesty (`[note:]` Gating + Tri-State Dead-Link Resolution)

1. **Disable Unshipped `[note:<id>]` Syntax (`src/core/remark-citations.ts`):**
   - In `parseSingleReferenceToken()` (`remark-citations.ts:276`), return `null` when `kind === "note"` (gated behind `const ENABLE_STUDY_NOTE_REFERENCES = false;`), and drop `note:nt_...` from `OPAQUE_INLINE_CODE_CITATION_RE`.
   - Literal `[note:...]` text remains harmless prose until Study Notes actually ship post-Beta-1 — eliminating clickable buttons that unconditionally fail.
2. **Tri-State Reference Resolution Cache (`components/platform/markdown-reference-context.tsx`, `components/md-blocks.tsx`):**
   - Replace nullable label maps with explicit discriminated state:
     ```ts
     export type ReferenceTargetState<T> =
       | { readonly status: "resolved"; readonly value: T }
       | { readonly status: "missing" }
       | { readonly status: "error" };
     ```
   - On HTTP `404`: cache `{ status: "missing" }`. On HTTP `5xx` or network error: cache `{ status: "error" }` (or retryable transient — never poison permanently on network blip, only mark `"missing"` on explicit HTTP `404`!).
   - Subscribe `MarkdownReferenceProvider` to `useServerEvent("graph-changed")`, `useServerEvent("chats-changed")`, and `useServerEvent("sources-changed")` to evict invalidated entries automatically so deleting a star/chat/source degrades live citations in open tabs immediately.
   - **Batching optimization (bonus hygiene):** Because a single transcript can contain 20+ `[sky:]` pills (`1,080` across 26 chats in `smoke-data/`), coalesce `requestSkyLabel` calls within a microtask (`16ms` batch window) or keep deduplicated fetches bounded to visible/mounted pills.
   - **Visual Grammar for `status === "missing"` (`components/md-blocks.tsx`):**
     - Render a non-clickable `<span>` (`data-testid="md-ref-pill"`, `data-ref-missing="true"`, `aria-disabled="true"`) styled with calm quiet classroom restraint:
       - `border-dashed border-[var(--line)] bg-transparent text-[var(--dust)]` (zero `--ink` wash, zero hover fill)
       - Label: `"Removed star"` (for `sky`), `"Removed session"` (for `chat`), `"Removed source"` (for `source`) with subtle muted icon
       - Wrapped in `<Hint label="This idea is no longer in Your Sky" side="top">` (adapted per kind).
     - Eliminates the `779` silent dead-link traps verified in `smoke-data/` while keeping the board visually calm!
3. **Raw `title=` Cleanup:** Replace `title={citation.text}` in `components/citation-chip.tsx:81` with `<Hint>` (and add `cursor-pointer` to the `<button>`s at `:76,92` — coordinating with Track A `C01`).

#### 3.2.2 Side-Chat 3-Tier Context Window Budgeter (`src/core/side-chat-budget.ts`)

Replace the rigid `chars / 4` → HTTP `400` wall at `src/server/side-chat.ts:248-251` with a pure, deterministic, KV-cache-preserving budgeter in `src/core/side-chat-budget.ts`:

- **Token estimation:** Use `estimateTextTokens()` from `src/core/context-budget.ts` (CJK/LaTeX-aware, not naive `chars / 4`) + `1,200` tokens per attached image (`ESTIMATED_IMAGE_CHARS / 4`).
- **Budget ceiling:** `availableTokens = Math.max(2_048, contextWindow - Math.min(COMPACTION_RESERVE_TOKENS, maxTokens))`.
- **Execution tiers (strictly non-mutating on SQLite `SideChatThread`):**
  - **Tier 0 — Fast Path (`estimated <= availableTokens`):** Return `turns` **byte-identically untouched**. Zero KV-cache prefix invalidation on 99% of turns.
  - **Tier 1 — Anchor-Centered `<lesson>` Window:** Rebuild the Turn-0 `<lesson>` block from `record.messages` keeping:
    1. Any open spoiler-sealed check/problem statement verbatim,
    2. The anchored segment (`target.anchor.messageId`) + its `±2` neighboring segments verbatim,
    3. Current Plan Map & Unit status summary,
    4. Oldest pre-anchor segments trimmed first with `"[Earlier lesson turns omitted to fit model context]"` until `estimated <= availableTokens`.
  - **Tier 2 — Delta Compaction:** If still over budget, collapse all older `lessonDelta` blocks on turns `0..N-2` into a single bounded summary delta (`<= 4,000` chars) on the latest turn, preserving Turn-0's `<passage>` and `<grounding>` verbatim.
  - **Tier 3 — Side-Thread Sliding Window:** If still over budget (ultra-long side thread), retain Turn 0 (with budgeted `<lesson>` + `<passage>`) + the most recent `K` complete user/assistant side exchanges (`K >= 1` + current unanswered question), inserting a calm marker `"[Earlier side-thread exchanges omitted to fit model context]"`.
  - **Hard Safety Floor:** Only return HTTP `400` if even `instructions + Turn 0 anchor + latest question` exceeds `availableTokens` (practically unreachable on any model with `>= 8k` context).
- **Antigravity ACP cache safety:** When Tier 1–3 activates (mutating the prefix relative to an earlier warm ACP side session), call `retireAntigravitySession("side:" + chatId + ":" + threadId)` before dispatching so ACP starts a clean fresh session with the windowed context rather than throwing a prefix-mismatch error.

#### 3.2.3 Spoiler-Safe Cross-Segment Quotes, `CSS.highlights` Resilience & Popover Layering

1. **Cross-Segment Quote Validation (`src/server/side-chat.ts:171-180`):**
   - Current check: `sideSegmentId(record.messages, source.id) !== target.anchor.messageId` → HTTP `400`.
   - **New Spoiler-Safe Rule (`isSafeSideQuoteSource(messages, sourceId, anchorSegmentId)` in `src/core/side-chat-anchor.ts`):**
     - Require `citation.chatId === chatId` and `source` exists as a non-failed `assistant` message in `record.messages`.
     - Identify all currently open/unanswered assessment tool calls (`openQuestions` + `activeProblem`) and their owning segments.
     - Allow quoting `source` if:
       - `source` is in `target.anchor.messageId`, **OR**
       - `source` precedes `target.anchor.messageId` in the transcript, **OR**
       - `source` is already settled (not part of a later *unanswered* assessment's hidden context — note that the learner could only highlight visible rendered prose anyway, never hidden `modelSolution`/`correctAnswer`!).
     - This eliminates the artificial HTTP `400` whenever a learner quotes an earlier theorem or definition inside an active side thread, while keeping 100% spoiler integrity.
2. **`CSS.highlights` Resilience (`components/room/use-chat-citations-and-side-thread.ts`):**
   - Add `oldestSeq` to the sync effect dependencies so loading earlier history or jumping via `aroundMessageId` immediately re-resolves side-note highlights in newly mounted passages.
   - Attach a lightweight `MutationObserver` (`childList: true, subtree: true`) on `transcriptElement` strictly when `!busy && sideCitations.length > 0`, debounced (`150ms` + `requestIdleCallback`), triggering `syncSideNoteHighlights` whenever a lazy `<Fold>` opens or async KaTeX/Streamdown block finishes mounting.
3. **Popover Z-Index & `PathText` Parity (Seam with Track A `C01`/`C02`):**
   - Register `SideThreadPopover` (`components/side-thread.tsx:548`) with `useInteractionLayer` (`freezeTranscript: false`, `modal: false`) and compute `zIndex: INTERACTION_LAYER_Z_BASE + layer.order` instead of hardcoded `zIndex: 60` (and coordinate with Track A so `<Hint>` tooltips render in a dedicated tooltip portal layer above floating non-modal popovers!).
   - Replace bare `<ClassroomText mode="static">` on learner side-thread messages (`components/side-thread.tsx:336`) with Track A's unified learner renderer combining safe block Markdown + `PathText` file/citation chips + strict `--ink` voice preservation.

---

### 3.3 Cog `C10` — Practice Room & Retrieval Mechanics (`Practice → Add to Sky`)

**Current SOTA:** `5.6 / 10` → **Projected Post-Hardening SOTA:** **`9.1 / 10`**  
**Industry SOTA Reference Patterns:**
- **Orthogonal Capability Flags (`canWriteToSky` vs. `autoExtractsToSky`):** Never overload one boolean to mean both *"triggers background auto-jobs"* and *"is a valid provenance source for the knowledge graph."*
- **Spoiler-Safe Settled-Artifact Extraction:** Only concluded problems (`problem.statement` + committed `modelSolution` + `conclude.verdict`) and assistant debrief prose enter Practice coverage/extraction — active unconcluded problems stay 100% invisible so neither coverage meters nor extractors touch unsolved work.
- **Zero-Trap Assessment Affordances (Math Academy / Exercism Pattern):** High-stakes test-out rooms (Skip Challenge) must never surface 1-click hint buttons that silently fail the assessment; smart session resume must be the default on problem clicks, with fresh sitting explicit in overflow.

#### 3.3.1 Authoritative Resolution of the 6-Layer (+ Layer 7) `Practice → Add to Sky` Contradiction

**Core Capability Split (`src/core/session-modes.ts`):**
Replace the overloaded `writesToSky: boolean` with two explicit, orthogonal flags (keeping `sessionModeWritesToSky` as a deprecated alias ONLY during migration or replacing all 5 callers atomically in one commit):

| Session Mode | `canWriteToSky` (Eligible for Sky charting, ChainTable visibility, Delete cascade, Sidebar `CoverageMenuBlock`) | `autoExtractsToSky` (Triggers automatic threshold extraction on turn settle in `turn-stream.ts:249`) |
|---|---|---|
| **`teach` (Lesson)** | **`true`** | **`true`** |
| **`practice` (Practice)** | **`true`** | **`false`** *(manual on-demand via `SkySyncPill` / Sidebar only)* |
| **`curriculum-architect` (Discuss)** | **`false`** | **`false`** |
| **Plugin Modes (e.g., `arena`, default)** | `decl.canWriteToSky ?? decl.writesToSky ?? false` | `decl.autoExtractsToSky ?? false` |

**Exact End-to-End Fixes Across All 7 Layers:**

1. **Layer 1 — Mode Registry & Auto-Trigger (`src/core/session-modes.ts`, `src/server/turn-stream.ts:249`):**
   - `sessionModeAutoExtractsToSky(kind)` gates automatic background threshold extraction at `turn-stream.ts:249` (`teach` = `true`, `practice` = `false`).
   - `sessionModeCanWriteToSky(kind)` governs eligibility everywhere else (`teach` = `true`, `practice` = `true`).
2. **Layer 2 — API Admission Guard (`app/api/graph/coverage/extract/route.ts`):**
   - Reject ineligible session kinds (`!sessionModeCanWriteToSky(record.kind)`) with HTTP `400` (*"This room type doesn't chart directly to Your Sky"*) — closing the newly discovered Layer 7 bug where `curriculum-architect` and `arena` chats were accepted!
   - Also reject when `!extractionEnabled(effectiveSettings().graph)` with HTTP `409` (closing Track B `C07` Leak #6).
3. **Layer 3 — Settled-Problem-Aware Coverage & Extraction (`src/core/coverage.ts`, `src/agent/subagents/extraction-stages.ts`, `src/agent/subagents/extraction.ts`):**
   - Extend `messageViewLines(message, mid, failedOutputCalls, options?: { chatKind?: ChatKind; concludedProblemCallIds?: ReadonlySet<string>; problemInputsByCallId?: ReadonlyMap<string, { title?: string; statement?: string; modelSolution?: string }> })` and `coverageOf(messages, entries, chatId, options?: { chatKind?: ChatKind })`:
     - **When `chatKind !== "practice"` (`teach`, default):** 100% **bit-identical** to today (`TEACHER [mid] <prose>`). Zero SHA-256 fingerprint changes on any existing `teach` lesson in `workbench.db`!
     - **When `chatKind === "practice"`:**
       - **Assistant debrief/coaching prose:** Included as `TEACHER [mid] <prose>` **strictly AFTER the problem is concluded** (or outside any active unconcluded problem), preventing mid-problem coaching banter/hints from polluting Sky extraction!
       - **Settled `conclude` tool calls (non-error, `outcome !== "dismissed"`):** Emit one cohesive structured block anchored to the `conclude` message's `mid`:
         ```
         TEACHER [<mid>] Problem: <title?>
         <problem.statement>

         Solution:
         <problem.modelSolution>

         Key takeaway (<outcome>):
         <conclude.verdict>
         ```
       - **Active unconcluded `problem` calls:** Strictly **excluded** (`0` tokens, invisible to coverage) until `conclude` settles — preserving spoiler sealing and preventing half-solved problems from being charted prematurely!
       - **Learner raw `practice-thinking` / sketches:** Kept out of primary extracted world-truths (the settled `problem` + `modelSolution` + `conclude.verdict` + debrief prose already capture the verified mathematics/concepts cleanly, honoring `EXTRACTION_CORE.knowledge`).
   - **Extraction Prompt Framing (`extraction-stages.ts`):** When `chatKind === "practice"`, prepend a 2-sentence Practice preamble note instructing the extractor to extract the load-bearing definitions, theorems, techniques, and reasoning chains used in the solved problems & debriefs (still referencing existing `THE GRAPH SO FAR` IDs and producing `messageId` anchors that jump directly back into the Practice sitting!).
   - **Post-Merge Evidence Sync:** After `mergeFindings` succeeds for a `practice` chat, invoke `reconcileSkyEvidenceForChat(chatId)` so any newly charted stars inherit the sitting's cold-practice `sky_node_evidence` immediately.
4. **Layer 4 — Sky Index & ChainTable Visibility (`src/core/source-organization.ts:40`, `components/sky/chain-table-body.tsx:114-130`):**
   - Switch `chainSourceDirectory()` (`source-organization.ts:40`) and `hiddenSourceIds` (`chain-table-body.tsx:115`) from `sessionModeWritesToSky` to `sessionModeCanWriteToSky` (and ensure any source that *already* owns live Sky nodes is never hidden!).
   - Render a quiet `TargetIcon` / `Practice` badge beside Practice-sourced clusters in `ChainClusterRow` so learners distinguish Lesson-born vs. Practice-born constellations effortlessly.
5. **Layer 5 — Honest Deletion Cascade & Copy (`components/delete-session-dialog.tsx`, `components/teacher-voice.ts`):**
   - Switch `canTouchSky` (`delete-session-dialog.tsx:85,154,258`) from `sessionModeWritesToSky` to `sessionModeCanWriteToSky`.
   - Update `VOICE.deleteDialog.practiceBody` to be **100% epistemically honest**:
     - *"Deletes this practice sitting and updates your Sky mastery record for its problems. Any stars you charted from this sitting stay in your Sky unless you check below."*
     - Mount the `Also remove what it added to your Sky` checkbox (`DialogCheckboxRow`) on Practice deletion (and in `DeleteNotebookDialog` when a notebook contains Practice sittings) — matching `getCurriculumDeletionImpact` (`curricula.ts:835-845`) and `finishChatDeletion` (`src/server/chats.ts:181`), which ALREADY handle `delete-nodes` for Practice chats!
6. **Layer 6 — Sidebar Context Menu Parity (`components/sidebar/sidebar-dialogs.tsx:161-166`):**
   - Change `(ctxChat?.kind ?? "teach") === "teach"` to `sessionModeCanWriteToSky(ctxChat?.kind)` so Practice sittings expose the exact same `<CoverageMenuBlock>` in the left sidebar context menu.
7. **Layer 7 — `SkySyncPill` Frame-0 Honesty (`components/sky-sync-pill.tsx`):**
   - Gate `eligible = sessionModeCanWriteToSky(kind)`.
   - When `kind === "practice"` and `hasUncovered === false && !hasChartedStars`: show quiet helper copy *"Conclude a problem to chart breakthroughs from this sitting into your Sky"* (so learners immediately understand why `"Chart stars now"` unlocks once a problem concludes!).
   - Hydrate `initialGraphEnabled` from SSR/Settings context so `SkySyncPill` never flashes on frame 0 when `graph.enabled === false` (Track B `C07` alignment).

#### 3.3.2 Banked Problem Smart-Resume Restoration

- **Remove `fresh: true` hardcoding** in BOTH:
  - `components/curricula/curriculum-step-sheet.tsx:737`: change `onLaunch("practice", { problemId: p.id, fresh: true })` → `onLaunch("practice", { problemId: p.id })`.
  - `components/curricula/practice-agenda-panel.tsx:90`: change `body: JSON.stringify({ problemId: p.id, fresh: true })` → `body: JSON.stringify({ problemId: p.id })`.
- **Transparent Pre-Click Label (`UnitRoomProblemItem` & `StepSheet`):**
  - Extend `UnitRoomProblemItem` (`src/core/unit-room-projection.ts`) with optional `activeChatId?: string | null` (derived from `snapshot.sessions` where `link.role === "practice" && link.problemId === p.id && !isSessionBeforeReset(...) && !link.practiceSummary?.ended` and problem not yet concluded).
  - When `activeChatId` is present: display `"Resume"` (or `"In progress · Resume"`) on the problem row instead of `"Practice"`, so clicking behaves with 100% spatial predictability.
  - Clicking a different banked problem `p2` while inside `p1`'s sitting checks `findResumableUnitSession({ problemId: p2.id })` → resumes `p2`'s sitting if open, otherwise starts a fresh focused sitting for `p2`.
  - Explicit `"Start fresh practice sitting"` remains available in `StepSheet`'s `⋯` overflow menu (`step-menu-fresh-practice`).

#### 3.3.3 Calm, Non-Gamified `R0–R5` Hint Transparency & Skip Challenge Safety

1. **Eliminate the Skip Challenge Nudge Trap (`components/practice-dock.tsx`, `components/plugin-problem-dock.tsx`, `components/room/chat-dock-section.tsx`):**
   - Thread `isSkipChallenge={unitRoom?.role === "skip_challenge"}` into `PracticeDock` and `PluginProblemDock`.
   - When `isSkipChallenge === true`:
     - **Do NOT render** the `"Give me a nudge"` preset button!
     - Render a quiet hairline inline note in the secondary action slot: `"Independent test-out — hints aren't used here"` in `--dust` (`font-ui text-xs`).
     - Rename the `"I'm not sure yet"` preset text from `"can we take a step back or try a simpler angle?"` to `"I'm not sure yet — I'd like to stop this test-out and learn this step."` with a calm `<Hint label="Ends test-out cleanly without penalty so you can take the lesson">`.
2. **Normal Practice Calm Hint Affordance & Post-Conclude Visibility:**
   - Wrap `"Give me a nudge"` in `<Hint label="Ask for a minimal hint (counted as guided, not a cold solve)" side="top">`.
   - **Live mid-problem indicator (`ProblemCard`):** Pass `coachingExchangesCount` (deterministic count of `practice-thinking` markers after the active `problem` pose before `conclude`). When `coachingExchangesCount > 0` and `!isSkipChallenge`, display a quiet secondary dot in the card framing line: `· Working with coaching` in `--dust` (zero health bars, zero speculative rung guessing!).
   - **Settled `ConcludeCard` & `Fold` (`components/practice-cards.tsx`):**
     - Add a pure classroom helper `formatRungLabel(rung: string | null, outcome: string, devMode: boolean)`:
       - `outcome === "solved"` and `(rung === null || rung === "R0")`: no extra rung tag (clean cold solve).
       - `rung === "R1" || rung === "R2"`: `"light nudge"` (Dev Mode: `"R1"` / `"R2"`).
       - `rung === "R3" || rung === "R4" || rung === "R5"`: `"guided steps"` (Dev Mode: `"R3"`..`"R5"`).
     - Render quietly in `--dust` next to `mark.word` inside `conclude-verdict-header` and collapsed `Fold` trailing metadata.
3. **Fix the `R0` Semantic Drift (`src/agent/tools/practice.ts`):**
   - In `concludeTool` (`practice.ts:323`), add deterministic validation: if `input.outcome === "solvedWithHints"` and `(input.rung === null || input.rung === "R0")`, return a crisp batched `invalidInputResult` (*"outcome='solvedWithHints' requires a real hint rung R1–R5; if only an R0 attention redirect or zero hints were given, use outcome='solved'."*). Conversely, if `input.outcome === "solved"` and `input.rung ∈ {R1..R5}`, reject (*"outcome='solved' requires rung=null or 'R0'; use outcome='solvedWithHints' when hints R1–R5 were given."*).
   - This eliminates the empirical contradiction observed in `smoke-data/` (`solvedWithHints` + `rung: "R0"`) with **zero static prompt tokens added**.

---

## Section 4 — Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

| Seam ID | Partner Track(s) | Contract Topic | Track C Authoritative Proposal |
|---|---|---|---|
| **SEAM-C1** | **Track E (`C13`)**, **Track B (`C06`, `C07`)** | **`Practice → Add to Sky` 7-Layer Contract** | Adopt **Option A (`canWriteToSky` vs. `autoExtractsToSky`)** across `session-modes.ts`, `turn-stream.ts`, `extract/route.ts`, settled-only `coverage.ts` for `practice`, `source-organization.ts`, `chain-table-body.tsx`, `delete-session-dialog.tsx`, `sidebar-dialogs.tsx`, and `sky-sync-pill.tsx`. *(Fallback Option B: If Track E + Architect #8 strictly decree Lesson-only Sky charting, retire `SkySyncPill` from Practice, reject `practice` with `400` in `/extract`, and fix `DeleteSessionDialog` copy to explicitly state mastery evidence is removed.)* Also gate `/extract` on `extractionEnabled(effective.graph)` (`C07` Leak #6) and seed `initialGraphEnabled` into `SkySyncPill` to prevent frame-0 flash. |
| **SEAM-C2** | **Track E (`C13`)** | **Side Notes → Sky Extraction Posture** | Keep **Side Notes margin-only** in Beta-1 (excluded from `coverage.ts` to protect `teach` SHA-256 fingerprints, Sky deep-links, and signal purity). Reflect this honestly in `SkySyncPill` copy. Keep Side Notes indexed in `Ctrl+K` and `session_evidence`. |
| **SEAM-C3** | **Track D (`C11`, `C12`)** | **Confidence → Mastery & Spaced Repetition Signal** | Track C delivers `confidence?: number | null` (strictly explicit/rated, never fake `50%`) and `calibration: "overconfident_miss" | "fragile_correct" | "calibrated" | null` on `LessonCheckOutcome` (`curriculum-mastery.ts`). Track D's `C12` spaced-repetition engine may consume `overconfident_miss` (shorter verification interval / elevated remediation weight) and `fragile_correct` (prevent Lesson gap clearing + cold-practice handover priority). Optional `confidence INTEGER` column on `sky_node_evidence` if Architect #8 consolidates a `v14` migration; otherwise `0` DDL needed. |
| **SEAM-C4** | **Track D (`C11`, `C12`)** | **Banked Problem Smart-Resume & `generated-drill`** | Remove hardcoded `fresh: true` in `StepSheet` and `PracticeAgendaPanel`; add `activeChatId` onto `UnitRoomProblemItem` so rows show `"Resume"` vs. `"Practice"`. Keep `origin: "generated-drill"` reserved in SQLite `CHECK` constraint (`@internal` post-Beta-1, zero feature creep). |
| **SEAM-C5** | **Track A (`C01`, `C02`)** | **`SideThreadPopover` Z-Index, Unified Learner Renderer & `title=` Sweep** | Register `SideThreadPopover` (`side-thread.tsx:548`) in `InteractionLayers` (`INTERACTION_LAYER_Z_BASE + layer.order`) and place Track A's `<Tooltip>` portal above floating non-modal popovers. Route `SideThreadBody` learner turns (`side-thread.tsx:336`) through Track A's unified learner Markdown + `PathText` + `--ink` renderer. Replace remaining raw `title=` attrs in `session-find.tsx:266,270,274` and `citation-chip.tsx:81` with `<Hint>`, and add `cursor-pointer` to raw `<button>`s in `side-thread.tsx:346,371` and `citation-chip.tsx:76,92`. |
| **SEAM-C6** | **Track F (`C17`, `C18`)** | **Compaction Invariants, Side-Chat Windowing & Free Recall Parity** | (1) **Compaction (`C18`):** Track F pins any active unconcluded `problem` + `modelSolution` (and active unanswered `quiz`/`explain`/`recall`) across `compactionCutIndex`, adds `record_explanation_grade` + quiz outcomes/confidence + `probe_done` reads to `extractSessionInvariants()`, and keeps `readingThinking` preserved on legacy `coding_question` records (`compaction.ts:512-523`). (2) **Side-Chat (`C09`/`C18`):** Track C owns `src/core/side-chat-budget.ts` (3-tier request-time windowing using Track F's `estimateTextTokens()`) and coordinates ACP session retirement on Tier 1–3 overflow. (3) **Free Recall (`C08`/`C17`):** Unlock `record_explanation_grade` during Probing for `recall` (`0` new tools, `0` bedrock prompt edits); remove the 1-line obsolete `thinkingWhileReading` bullet from `20-question-tools.md:10`. |
| **SEAM-C7** | **Track G (`C20`, `C21`)** | **`ChatProps` Decomposition, Component Cycles & `coding-questions` Default** | Group 54-prop `ChatProps` into 6 cohesive objects and split 4 `900–990 LOC` Track C files (`chat.tsx`, `chat-transcript.tsx`, `dock-overlay.tsx`, `session-model.ts`) into `components/room/*` modules (`<= 700 LOC`), avoiding any new root `components/*.tsx` files or cross-domain cycles. Track C's `PluginQuestionDock` / `PluginProblemDock` (including Skip Challenge nudge-trap removal) will work seamlessly once Track G enables `coding-questions` by default. |

---

## Section 5 — Weave-Preservation Proof & Feature-Freeze Audit

### 5.1 Verification Against All 6 Non-Negotiable Weave Invariants (`polish-beta-1-sota-ruminations.md` §4.3)

| Weave Invariant | Track C Compliance Proof |
|---|---|
| **1. Zero Gamification & Zero Jargon** | Confidence calibration never renders XP, accuracy scores, streaks, or colored alert banners — it silently improves misconception ordering, Lesson-gap honesty, and Practice handovers. Practice rung cues use calm classroom phrases (*"light nudge"*, *"guided steps"*, *"Working with coaching"*); raw `R0–R5` / `missClass` stay strictly behind opt-in Developer Mode. Deleted citations render as quiet dashed pills (*"Removed star"*), never error toasts. |
| **2. Zero Pedagogy Lobotomy** | **0 tokens altered** in all 8 LearnHarness bedrock prompt files (`prober/10-probe-doctrine.md`, `teacher/05-method.md`, `teacher/10-planning.md`, `practice/10-doctrine.md`, `shared/10-voice.md`, `shared/25-confidence.md`, `side-chat/90-style.md`, `system-prompt.md`). Socratic probing, sealed `modelSolution`, anti-sycophancy, `"One Sheet, One Place"`, `PREFIX_TOKEN_CEILINGS`, and `sha256(systemPrompt + tools)` KV-cache byte-identity remain 100% intact. (Only 1 obsolete line removed from `shared/20-question-tools.md`, reducing tokens.) |
| **3. Epistemic Honesty Over Convenience** | Untouched Confidence is now honestly `"—"` (`undefined`), never fabricated `"50%"`; fragile guesses (`<= 50%`) never silently clear Lesson gaps; Free Recall `AnsweredCard` stops showing green `"Compare with the key"` on failed explanations; `conclude` rejects contradictory `solvedWithHints + R0`; `DeleteSessionDialog` stops claiming *"Your Sky is untouched"* when Practice mastery evidence or charted stars exist; `[note:]` stops promising an unshipped feature. |
| **4. One Surface, One Authority** | Reuses `<ChalkConfidenceScale>`, `<Fold>`, `<Patch>`, `<Hint>`, `<InteractionLayers>`, `<CoverageMenuBlock>`, `<SkySyncPill>`, `<DeleteSessionDialog>`, and `TranscriptViewportController.preserveAnchor()` — zero cog-local modals, dropdowns, scroll controllers, or duplicate markdown renderers. |
| **5. Strict Hexagonal Discipline & `< 1,000 LOC`** | Pure domain logic (`side-chat-budget.ts`, `classifyCheckCalibration`, `coverage.ts` Practice view, `session-modes.ts` capability split, `view.ts` `explanationGrade` join) lives 100% in `src/core/` (Layer 1, zero Node/React/DB imports). All 4 giant Track C controllers (`917–987 LOC`) drop cleanly below `700 LOC` inside `components/room/`. |
| **6. Local-First Sovereignty** | Zero telemetry, zero external API calls, zero SQLite DDL migrations required for core Track C fixes (`workbench.db v13` stays intact; optional `confidence` column on `sky_node_evidence` deferred to Architect #8's unified `v14` decision). |

### 5.2 Beta-1 Feature-Freeze Compliance Audit
- **Zero net-new features introduced:** Every change closes a verified broken cheque, silent contradiction, or second-class parity gap documented in `polish-beta-1-sota-ruminations.md` §3 Track C & §8.
- **Explicitly frozen / descoped items honored:** Mixed MCQ+Free-Recall mode deferred post-Beta-1; Study Notes `[note:]` disabled cleanly until post-Beta-1; `generated-drill` capture not invented; Practice confidence slider explicitly descoped; Side Notes kept margin-only; `flashcards` and `competitive-arena` untouched.

---

## Section 6 — Phased Workstream Blueprint & Verification Matrix

Each workstream is independently committable, strictly `< 1,000 LOC` per non-test file, 4-layer ESLint clean, and backed by `$0` deterministic automated tests.

| Workstream | Scope & Target Modules | Dependencies | `$0` Automated Verification & Live Check Gates |
|---|---|---|---|
| **`C-WS1` — `Practice → Add to Sky` 7-Layer Unification (`C10`)** | Split `canWriteToSky` / `autoExtractsToSky` in `src/core/session-modes.ts`; settled-problem-aware `coverage.ts` for `practice`; guard `app/api/graph/coverage/extract/route.ts`; update `turn-stream.ts`, `extraction-stages.ts`, `extraction.ts`, `source-organization.ts`, `chain-table-body.tsx`, `delete-session-dialog.tsx`, `sidebar-dialogs.tsx`, `sky-sync-pill.tsx`. | Adjudication of `SEAM-C1` with Track E & B | Unit tests: (a) `teach` SHA-256 fingerprint invariance pin (bit-identical before/after); (b) `practice` active unconcluded problem = `0` tokens vs. settled `conclude` = includes `statement + modelSolution + verdict`; (c) `/extract` rejects `curriculum-architect`/`arena` (`400`) & `graph.enabled=false` (`409`); (d) `ChainTable` renders Practice-born chains; (e) `DeleteSessionDialog` cascades Practice stars (`delete-nodes`) + honest copy; (f) `CoverageMenuBlock` mounts on Practice. |
| **`C-WS2` — Honest Confidence & First-Class Free Recall (`C08`)** | Unrated-by-default `ChalkConfidenceScale` (`0.00px` CLS); `classifyCheckCalibration` in `curriculum-mastery.ts` + handover propagation; `projectView()` `explanationGrade` join; `AnsweredCard` & `Fold` pass/fail/pending verdicts; `"Not sure yet"` & Confidence on `explain`/`recall`; probing `recall` grading in `tools.ts`/`plan.ts`/`input-events.ts`; clean `ReadingThinkingField` retirement (`dock-overlay.tsx`, `20-question-tools.md:10`). | `SEAM-C3` (Track D), `SEAM-C6` (Track F) | Unit + render tests: (a) clicking `50%` sets `confidence: 50`, untouched submits `undefined`; (b) `overconfident_miss` sorts first in misconceptions & `fragile_correct` preserves Lesson gap; (c) Free Recall `passed: false` renders `--miss` `"Not yet"` (Law 1 open), `passed: true` renders `--tick` `"Right"` (Law 2 fold), `"Not sure yet"` triggers `curriculum-mastery.ts:378`; (d) `p-ws6-prompt-ssot-lint.test.ts` green (`0` prefix ceiling / sha256 regressions); (e) **1 targeted live Free Recall eval run** (`explain` + `recall` + `record_explanation_grade`) closing the `0` live runs blind spot. |
| **`C-WS3` — Practice Ergonomics: Smart Resume, Skip Challenge Safety & `R0–R5` Clarity (`C10`)** | Remove hardcoded `fresh: true` in `curriculum-step-sheet.tsx:737` & `practice-agenda-panel.tsx:90`; add `activeChatId` `"Resume"` cue on `UnitRoomProblemItem`; remove Skip Challenge `"Give me a nudge"` trap in `practice-dock.tsx` & `plugin-problem-dock.tsx`; add calm `ConcludeCard`/`Fold` hint labels & `ProblemCard` coaching cue; enforce `solvedWithHints` ↔ `R1–R5` invariant in `src/agent/tools/practice.ts`. | `SEAM-C4` (Track D) | Unit + render tests: (a) clicking an open banked problem resumes instead of duplicating; clicking a concluded banked problem starts fresh; (b) Skip Challenge dock omits `"Give me a nudge"` and renders hairline notice; (c) `concludeTool` rejects `solvedWithHints + R0` and `solved + R2`; (d) `ConcludeCard` renders classroom hint labels & raw `R1–R5` only in Dev Mode. |
| **`C-WS4` — Side-Chat Overflow Budgeter, Citation Graph Honesty & Highlight Resilience (`C09`)** | Implement `src/core/side-chat-budget.ts` (3-tier KV-safe windowing using `estimateTextTokens`) + ACP session retirement on Tier 1–3; spoiler-safe cross-segment quote validator in `side-chat-anchor.ts` / `side-chat.ts`; gate off `[note:]` in `remark-citations.ts`; tri-state `resolved | missing | error` + SSE eviction in `markdown-reference-context.tsx` & muted dead-link pill in `md-blocks.tsx`; `MutationObserver` + `oldestSeq` `CSS.highlights` sync; `SideThreadPopover` `InteractionLayers` z-index + `PathText` parity. | `SEAM-C5` (Track A), `SEAM-C6` (Track F) | Unit + DOM tests: (a) Tier 0 byte-identity proof (100% unchanged turns when under budget); (b) Tier 1–3 stress test on 60k-char lesson + 20-turn thread fits 16k window while preserving `<passage>` and spoiler sealing; (c) earlier-segment quote returns `200`, later-open-check quote returns `400`; (d) `[note:nt_1]` renders literal text, `404` `[sky:dead]` renders muted dashed non-clickable pill; (e) `CSS.highlights` survives `Load earlier` & `<Fold>` toggle; (f) `<Hint>` renders visibly above floating `SideThreadPopover`. |
| **`C-WS5` — Transcript Auto-Pagination, `SessionFind` Fixes & Room Controller Decomposition (`C08`)** | Anchor-locked `IntersectionObserver` top-sentinel auto-load in `chat-transcript-section.tsx`; filter `SessionFind` `remoteHits` by `seq < oldestSeq`, wire `ensureMessageLoaded(messageId)`, replace `title=` with `<Hint>`; group 54-prop `ChatProps` into 6 sub-objects; extract `chat-from-seed.tsx`, `transcript-message-row.tsx`, `use-dock-fold-controller.ts`, `session-stream-driver.ts`. | `SEAM-C7` (Track G) | Unit + live Chromium verification: (a) `0.00px` anchor drift on top-sentinel auto-prepend; (b) `SessionFind` reports `0` earlier hits when all matches are in loaded tail, and jumps cleanly to earlier message when `seq < oldestSeq`; (c) `0` Track C files `>= 750 LOC`, `npm run typecheck`, `npm run lint`, `npm test`, and `build:server` green. |

### Projected Track C SOTA Score Uplift

| Cog | Baseline (`main` `v1.0.0-beta`) | Projected Post-`C-WS1..5` | Primary Drivers of Uplift |
|---|---:|---:|---|
| **`C08` — Lesson & Interactive Assessments** | `7.4 / 10` | **`9.2 / 10`** | Load-bearing unrated-by-default Confidence, 1st-class Free Recall parity, retired zombie `ReadingThinkingField`, fixed `SessionFind` + auto-pagination, decomposed `< 700 LOC` controllers. |
| **`C09` — Side Notes & Citations** | `7.3 / 10` | **`9.1 / 10`** | Zero broken `[note:]` pills, tri-state dead-link honesty (`779` live dead Sky refs cured), KV-safe 3-tier Side-Chat budgeter, spoiler-safe cross-segment quotes, resilient `CSS.highlights`, fixed popover z-index. |
| **`C10` — Practice & `Practice → Sky`** | `5.6 / 10` | **`9.1 / 10`** | All 7 layers of `Practice → Add to Sky` unified cleanly, banked-problem smart resume restored, Skip Challenge nudge trap removed, honest `R0–R5` classroom visibility & tool validation. |
| **Track C Mean** | **`6.77 / 10`** | **`9.13 / 10`** | **`+2.36` uplift with zero new features, zero SQLite DDL churn, and zero pedagogy lobotomy.** |
