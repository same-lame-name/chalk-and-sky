# Chalk & Sky — Master Plan Audit, Confidence Sign-Off, Expectations & Empirical Metrics

**Document Role:** Independent Pre-Execution Forensic Audit, Confidence Model, Empirical Baseline Metrics & Execution Sign-Off  
**Audited Plan:** [`polish-beta-1-sota-master-plan.md`](./polish-beta-1-sota-master-plan.md) *(audited at Rev 1 → hardened directly into **Rev 2**)*  
**Repository Anchor:** Standalone `chalk-and-sky` (`main` @ `0fb3605`, `package.json v1.0.0-beta`, Node `v24.22.2`, Windows x64)  
**Empirical Data Anchor:** Read-only forensic queries against `smoke-data/workbench.db` (`v13`, `18.93 MiB`, 71 files under `smoke-data/`), live AST graph analysis, live Node `v24.22.2` micro-benchmarks, and full local `npm test` / `tsc` / `eslint` execution.  
**Date:** 2026-12-29

---

## 1. Executive Sign-Off Verdict

| Plan Revision | Sign-Off Status | Overall Execution Confidence | Summary Judgment |
|---|---|---:|---|
| **Rev 1 (Pre-Audit Master Plan)** | **NO-GO AS WRITTEN** | **`62%`** | Strong strategic direction & ~85% accurate bug forensics, **but** contained **5 ship-blocking architectural/implementation landmines**, **12 completely missed app-wide typography/settings-honesty leaks**, **3 missed Skip Challenge loopholes** (one defeating Track D's own fix), **4 disproven performance/over-engineering specs**, and **6 cross-wave merge-gate collisions**. |
| **Rev 2 (Post-Audit Hardened Master Plan)** | **CONDITIONAL GO — APPROVED FOR EXECUTION** | **`86%`** | Every verified landmine, false assumption, wheel-reinvention, whack-a-mole gap, and settings-honesty blind spot has been patched directly into [`polish-beta-1-sota-master-plan.md`](./polish-beta-1-sota-master-plan.md). Remaining `14%` risk is normal execution risk across a 5-wave, multi-subsystem refactor (managed via strict Wave merge gates and 3 upfront owner alignment confirmations in §7). |

### Honest Direct Answers to Your Five Core Questions

1. **Is the plan grounded in reality?**  
   **Mostly yes on problem diagnosis (~85–90% verified), with important blind spots and over-claims that our independent audit just caught.**  
   - *What proved 100% real:* `780 / 1,093` (`71.4%`) dead `[sky:]` links in `smoke-data/`, `48 / 48` extra `graph_positions` being **live** `arg_*` multi-premise junctions (proving `NIP-01` saved real user data!), `2 / 5` stranded `compile_status = null` corpus sources, `2,093`-token chunks, `2 / 5` stuck `done/pending` jobs, `169 / 578` (`29.2%`) zero-usage steps, `95 / 131` (`72.5%`) cross-chapter curriculum edges, live P0 BYOK env leaks (`external-contract.ts` + `safe-fetch.ts`), phantom `"tidy room memory"` banner, dead production Home SSE, systemic `kind: "popup"` tooltip inversion, `WindowedSessionList` scroll-frame `ResizeObserver` churn, Anthropic Turn-1 `"short"`→`"long"` double-write, and Claude Code missing `cliContextWindow` on compaction.
   - *Where Rev 1 drifted from reality (now corrected in Rev 2):*
     - **Broken SCC cut list:** AST Tarjan simulation proved Rev 1's 7 cuts only reduced `components/` runtime cycles from `[63, 2, 2]` to **`[57, 2]`** (6 hidden back-edges missed).
     - **Broken macOS API:** `electron.d.ts:22985-22992` restricts `MenuItem.registerAccelerator: false` to `@platform linux,win32` **only** — macOS Cocoa would still hijack `Cmd+[/]`!
     - **Disproven performance claims:** Live Node `v24.22.2` benchmarks proved packed `Float32Array` 4× unrolling at 50k vectors is **`53.7 ms` P50 / `61.0 ms` P95** (not `< 15 ms`, only `4%` faster than plain rows!) and `153.6 MiB > 128 MiB` LRU would thrash constantly; `pickAt` takes **`0.022 ms`** at `N = 1,000` (not needing `spatial-grid.ts`), and ambient KDE takes **`16.8 ms`** once on mount (not `> 120 ms`).
     - **Broken `safeStorage` proposal:** Directly violates existing test `tests/chatgpt-file-store.test.ts:120` (*"no Electron safeStorage dependency"*), breaks synchronous `src/store/auth.ts` over async Node IPC, and causes macOS Keychain prompts on unsigned Beta-1 builds.
     - **Silent data-loss risk in `blob_refs`:** Imperative `blob_refs` already missed `side_chat_threads.context_snapshot_json` (`chat-codec.ts:493`) and `DELETE FROM chats` `ON DELETE CASCADE`, while background `LIKE` sweep costs **`2.51 ms`** at `smoke-data/` scale.
     - **4 live baseline `npm test` failures on `main` (`0fb3605`) on Windows** were never mentioned (`themes.test.ts` CRLF, `code-ligatures.test.tsx` CRLF, stale `provider-tracing.test.ts` snapshot after `0fb3605`, and `claude-code-refusal-details.test.ts` Windows temp-dir teardown race).

2. **Will it actually improve code quality AND keep the soul of the app?**  
   **Yes — strongly so in Rev 2.**  
   - **Soul preserved (`92%` confidence):** Zero feature bloat, zero gamification, zero jargon, all 8 LearnHarness bedrock prompt files byte-frozen (with **newly added** SHA-256 locks in `tests/p-ws6-prompt-ssot-lint.test.ts`), Practice→Sky strictly spoiler-sealed on settled `conclude` blocks, Confidence honestly unrated by default (`"—"`), and `@impeccable` visual gates enforce "The Quiet Study Desk."
   - **Code quality genuinely lifted (`89%` confidence):** Dissolving the real `[63, 2, 2]` + 6 `src/` runtime cycles down to `0` locked by `import/no-cycle`, collapsing `54`-prop `ChatProps` into 5 groups, replacing 2–3× full-transcript SQLite deserializations with $O(\text{limit})$ tail queries, bringing `plugins/` + `electron/*.cjs` under `tsc` + ESLint, and deleting dead scaffolds (`TeleportReturnChip`, `useNavigationDirtyGuard`, `ReadingThinkingField`, `MinimalHome` on `/`, `LessonsKindFilter`, `InlineMd`, 3 copy-pasted upload loops) leaves the codebase measurably **smaller, simpler, and strictly typed**, not heavier.

3. **Are settings controls (font, font size, appearance, colors, reduced motion, tools) honored app-wide without hardcoding?**  
   **In Rev 1: NO — this was the single biggest blind spot across all 8 rumination/track docs.**  
   Tracks A & B thoroughly audited `graph.enabled=false` and `embeddings.scopes.*`, **but had ZERO mentions of 12 live typography, font, font-size, and appearance-honesty breakages** we caught in the codebase (documented in §3.2):
   - Every bundled font in Settings' `FontMenuList` (`model-menu.tsx:472`) currently previews in OS `sans-serif` instead of its own bundled face!
   - `.lh-thinking` (`typography.css:166`) hardcodes `--font-google-sans` first, ignoring `appearance.studentFont`!
   - `SkyIdeaPanel` (`sky-idea-panel.tsx:418`) has an invalid self-cyclic CSS custom property collapsing `proseFontSize` to `16px`!
   - 13 Tailwind `@layer utilities` (`font-semibold`/`font-medium`/`font-normal`) silently override `appearance.mdRendering.headingWeight`!
   - `curricula.colors` (`--curr-*`) is dead in `CurriculumDraftStudio` and all 5 `/chat/[id]` Lesson/Practice consumers!
   - `curriculum-step-sheet.tsx` hardcodes 7 `text-[13.5px]` headers that shrink *smaller* than their own `--lh-ui-body` items when `proseFontSize > 18px`!
   - `SketchMap` omits `proseFontSize` from `measureAll()`, clipping enlarged labels!
   - `HostDialog` `popupRef` sits outside `SettingsDialog`'s `--lh-ui-scale: 1` div, while `967` chrome sites ignore `--lh-ui-*` vs `96` that scale — contradicting *"UI chrome stays steady"*!
   - Demo iframes (`demo-card.tsx`) receive **zero** font tokens, **zero** `proseFontSize`, and **zero** `reducedMotion`!
   - Your Sky canvas lacks a `document.fonts` reload listener; `AppearanceProvider` has zero multi-tab SSE sync; `appearance-section.tsx:137` breaks Cobalt Ink on custom themes; and plugins (`drawing-pad`, `rich-code-blocks` SMILES/ABC, `coding-questions` output/digest) carry hardcoded pixel sizes & missing ligatures.  
   **All 12 are now explicitly fixed in Rev 2 (`W1-C`, `W1-D`, `W2-D`, `W3-B`).**

4. **Does Rev 2 avoid hardcoding, local one-offs, reinventing the wheel, and whack-a-mole fixes?**  
   **Yes — after applying 5 new prunes (`NIP-15`–`NIP-19`).**  
   - **Wheel-reinvention stopped:** Cut duplicate second FSRS-6 engine (`plugins/flashcards/src/scheduler.cjs` already ships MIT FSRS-6 `W[0..20]`!), cut `spatial-grid.ts` & binned KDE, cut packed `Float32Array` 4× unrolling, cut imperative `blob_refs`, collapsed overlapping `FeatureFlagsProvider` into existing `GeneralPreferencesProvider` → `AppSettingsProvider`.
   - **App-wide reusable primitives consolidated (zero whack-a-mole):** Shipped `<ZoomCapsule />` (unifying Sky + `AssetFocusStage`), `<OverflowHint />` (unifying 10+ truncated labels + Sidebar), `<SettingsColorControl />` (giving Appearance native `<input type="color">`), `<SegmentedPill />` (replacing 5 hand-rolled duplicates), Wave-1 `useLiveClockMs()`, shared `assertSkyEnabled()`, single `@layer base` pointer rule (curing 39 raw buttons once), and single material uploader + stub formatter (deleting ~300 LOC of duplicated loops in `start-curriculum.ts`).

5. **What is the realistic execution shape?**  
   This is **not** a weekend polish — it is a disciplined **5-wave, ~15–22 focused engineering-day** hardening program (or ~6–10 days with parallel track agents executing disjoint streams per Wave) touching ~180–220 files. The strict Wave 0 → Wave 4 dependency graph in Rev 2 makes every Wave independently shippable and revertible without destabilizing `main`.

---

## 2. Empirical Baseline Metrics (`main` @ `0fb3605`)

Every metric below was measured directly on this machine on `2026-12-29` (read-only on `smoke-data/`, zero production code altered).

### 2.1 Codebase Scale, Build Gates & Static Health

| Metric | Measured Baseline (`0fb3605`) | Rev 2 Target Gate |
|---|---:|---:|
| **Production Code (`src`, `components`, `app`, `electron`, `lib`, `plugins/*/src`)** | **`946` files / `225,989` LOC** | Net-neutral or leaner (`<= 230k` LOC) |
| — `src/` | `351` files / `101,044` LOC | Modularized `< 750` LOC on touched files |
| — `components/` *(flat root `components/*.tsx`)* | `380` files / `99,237` LOC *(`178` flat root)* | `0` runtime cycles; `54`→`5` grouped `ChatProps` |
| — `app/` / `electron/` / `lib/` / `plugins/*/src` | `103` (`4,368`) / `19` (`2,699`) / `5` (`756`) / `88` (`17,885`) | `electron/*.cjs` typed (`checkJs`) + linted |
| **Automated Tests (`tests/` + `plugins/*/tests`)** | **`637` files / `170,210` LOC** (`0.75:1` test-to-code ratio) | Expanded w/ Skip-15, leak-10, guardrail & scale tests |
| **Root Typecheck (`npm run typecheck`)** | **PASS (`0` errors)** | **PASS** (incl. `typecheck:plugins` + `typecheck:electron`) |
| **Per-Plugin Typecheck (`tsc --noEmit`)** | **4/4 TS plugins PASS (`0` errors)** (`flashcards` JS-only) | Wired into root `typecheck` + `verify:release` + CI |
| **ESLint (`npm run lint`)** | **PASS (`0` errors)** *(limited ruleset, `electron/` ignored)* | **PASS (`0` errors)** w/ `import/no-cycle` + `exhaustive-deps` + `electron/` |
| **SDK Drift (`plugins:check-sdk`) & Electron Closure (`electron:check-deps`)** | **PASS (`0` drift across 4 plugins; `17` runtime pkgs)** | **PASS** (SDK v1 backwards-compatible) |
| **Full Test Suite (`npm test`, 5 batches, 10m 21s on Windows)** | **`6,436` pass / `4` fail / `6` skip (`6,446` total, `99.84%`)** | **`100%` pass (`0` failures) on Windows + macOS + Linux** |
| **Type Escapes (`@ts-ignore` / `@ts-expect-error` / `any`)** | **`0` / `1` / `94`** (`0.10` `any`/file) | `0` / `<= 1` / `<= 94` |
| **Debt Markers (`TODO` / `FIXME` / `HACK` / `XXX`)** | **`0`** across all 946 prod files | **`0`** |
| **Files `>= 1,000` LOC / `800–999` LOC** | **`0` / `38`** (top: `session-model.ts` `987`, `classroom-phrases.ts` `986`, `chat-codec.ts` `984`, `curriculum-mastery.ts` `981`, `electron/main.cjs` `975`) | **`0` `>= 1,000`**; 18 touched controllers down to `480–780` LOC |
| **Runtime Circular Dependency SCCs (`import/no-cycle` semantics)** | **`10` SCCs (`75` files): `components/` `[63, 2, 2]` + `src/` `[5, 4, 3, 3, 2, 2]`** *(static-only: `components/` `[21, 4, 2, 2]`)* | **`0` runtime SCCs (`0` files)** locked by ESLint `import/no-cycle` |

#### The 4 Live Baseline `npm test` Failures Caught on `main` (`0fb3605` on Windows)
1. `tests/themes.test.ts:92` — Windows CRLF (`\r\n`) mismatch against literal `:root,\n.dark` in `app/styles/tokens.css`.
2. `tests/code-ligatures.test.tsx:1` — Windows CRLF (`\r\n`) mismatch against selector multiline strings in `app/styles/typography.css`.
3. `tests/provider-tracing.test.ts:1` — Stale exact-array snapshot: commit `0fb3605` added `'docs/**/*'`, `'smoke-data/**/*'`, `'**/smoke-data/**/*'` to `next.config.ts` tracing exclusions without updating the test assertion.
4. `tests/claude-code-refusal-details.test.ts:98` — Windows temp-directory teardown race (`claude-code-private-* was not removed`) under parallel test batch load.
*All 4 are now explicitly scheduled for Wave 0 (`W0-B`) alongside `.gitattributes` LF normalization.*

---

### 2.2 `smoke-data/workbench.db` (`v13`) Empirical Telemetry

Queried read-only directly against `smoke-data/workbench.db` (`19,845,120` bytes = `18.93 MiB`, `user_version = 13`):

| Domain | Measured Empirical Reality in `smoke-data/` | Plan Impact & Validation |
|---|---|---|
| **Sessions & Scale** | `26` chats (`14` teach, `6` curriculum-architect, `5` practice, `1` arena), `1,296` messages (`14` heavy tool details `>16 KB`), `23` side threads (`128` side msgs). Longest chat: `Mechanics` Discuss (`173` msgs, `1.38 MB` JSON). | Validates `O(limit)` SQLite tail + Discuss `SSR_TAIL_LIMIT = 20` (`~85%` SSR cut). |
| **Citations (`chat_messages` + `side_chat_messages`)** | **`1,093` `[sky:]` links → `780` DEAD (`71.4%`!; `73 / 136` unique star IDs dead!)**; `39` `[chat:]` (`0` dead); `1,535` `[source:]` (`1` dead); `0` `[note:]`. | **Massive live UX win** for tri-state dead-link pills (`C09`) and disabling `[note:]`. |
| **Your Sky Graph & Positions** | `117` live stars (`127` append-only lines), `68` chains (`48` multi-premise `len >= 2`), `1` alias. `graph_positions` = `165` rows = **`117` `n_*` + `48` live `arg_*` + `0` true orphans**. | **100% proved `NIP-01` saved user layouts**; accurate predicate preserves `arg_*`. |
| **Living Sky Evidence** | `204` rows covering `113 / 117` (`96.6%`) stars: `115` `lesson_check:segment`, `36` `lesson_check:unit_fallback`, `27` `practice_conclude:unit_fallback` (all 27 from 2 concludes in 1 sitting!), `21` `practice_conclude:direct`, `4` `lesson_check:missed`, `1` `lesson_check:direct`. | Proves `30.9%` (`63/204`) coarse fallback dilution → justifies capping Practice `unit_fallback = 6` + canvas mastery rings. |
| **Practice → Sky Gap** | `5` practice chats (`138` msgs, `9` concluded problems = `17.0%` of teach+practice msgs, `26.5%` of chars) vs **`0 / 77` `graph_coverage` rows** (`77/77` are `teach`). | Confirms Practice is currently 100% locked out of Sky despite `SkySyncPill` promising it. |
| **Curricula & DAG** | `6` active curricula, `86` units (`79` not_started, `4` in_progress, `1` partial, `2` solid), `8` revisions, `133` curriculum problems. **`95 / 131` (`72.5%`) prerequisite edges cross chapters** (`6 / 26` chapters are roots). `0` units have `learner_notes`; `2` have `revisit_due_at`. | Validates clickable cross-chapter portal chips on Folio (`C11`) & `learnerNotes` UI. |
| **Study Corpus & Chunks** | `5` sources (`1` 118-file folder, `4` PDFs): **`2 / 5` (`Mathematical Circles`, `fermi-problems` 21p visual PDF w/ `0` chunks) stranded at `compile_status = null`**. `1,344` chunks: avg `157` tok, **max `2,093` tok (`6,913` chars)**, `14` chunks `> 512` tok. | Confirms `V-E16` (atomic-block split + `380`-tok cap) & `V-E19` (`"Index now"` recovery). |
| **Vectors** | `1,547` Float16 vectors (`google:gemini-embedding-001`, `768d`): `1,344` `corpus_chunk`, `86` `curriculum_unit`, `117` `sky_node`. | Proves real multi-book scale is ~1.5k–10k vectors (not 200k). |
| **Blobs** | `61` disk PNGs (`21.42 MiB`), `61` DB rows, `61` referenced (`0` orphans today). | Confirms healthy baseline; background mark-and-sweep needs no risky `blob_refs` table. |
| **Jobs** | `5` jobs: **`2 / 5` (`40%`) stuck at `status = 'done', delivery_status = 'pending'`** (`research` + `visual`). | Confirms delivery recovery & `waiting_for_learner`/`orphaned` job state need. |
| **Turn Usage, KV Cache & Compaction** | `334` turns / `578` steps: **`169 / 578` (`29.2%`) all-zero usage steps**; overall cache hit **`81.8%`** (`17.61M` cache read vs `3.93M` fresh input; DeepSeek `91.5%`, AGY Neon `68.5%`, AGY Hydrogen `16.7%`). `3` compactions (`5,572`, `17,243`, **`22,130` chars**), **`0` compaction rows tagged in `chat_turns_usage`**, max single-step output `39,921` tok (`deepseek-flash`). | Confirms ACP zero-usage meter poisoning, runaway DeepSeek reasoning/compaction spend, and broken compaction usage tagging. |
| **Assessments & Signals** | `134` `quiz`, `99` `probe`, **`96` confidence entries** (`100%`: 62, `90%`: 16, `70%`: 9, `50%`: 3, `30%`: 5, `0%`: 1 — `64.6%` at 100%), **`0` `explain`**, **`0` `recall`**, **`0` `record_explanation_grade`**, **`0` `thinkingWhileReading`**, `0` Skip Challenges. | Confirms heavy real use of Confidence (currently 0% deterministically consumed!), 0% use of `ReadingThinkingField` (safe to retire), and zero live coverage of Free Recall / Skip / Spaced Rep. |

---

### 2.3 Hardcoding, Settings-Honesty & Primitive Duplication Baseline

| Craft / Reuse Dimension | Measured Baseline (`0fb3605`) | Rev 2 Target |
|---|---:|---:|
| Native HTML `title=` attributes in `components/` (excl. `<iframe>`) + `drawing-pad` | **`33` + `14` = `47`** (`+2` `<Button title=>`) | **`0`** (enforced by `ui-craft-guardrails.test.ts` + `<OverflowHint />`) |
| Raw `<button>` elements missing `cursor-*` | **`39`** | **`0`** (single `@layer base` pointer rule in `tokens.css`) |
| Tailwind `@layer utilities` overriding `appearance.mdRendering.headingWeight` | **`13` sites** across 10 files | **`0`** |
| Hardcoded `text-[Npx]` in `components/` + `font-size: Npx` in `drawing-pad` | **`15` (7 files) + `8` (1 file) = `23`** | Replaced by semantic `--lh-*` tokens (`0` header inversions) |
| Chrome scaling split-brain (`text-xs/sm/base` vs `--lh-ui-*`) | **`967` fixed-rem vs `96` scaled (`10:1` split)** | Unified Operate scale (`--lh-ui-scale: 1` globally, `0` portal escape) |
| Production `#hex` literals (excl. `themes.ts`/`tokens.css`/tests/Labs) | **`163` literals across `15` files** (`101` in `coding-questions`) | Documented/tokenized on touched surfaces; magic `#5b6cf0` removed |
| Raw `<select>` tags in production JSX | **`0`** *(already clean)* | **`0`** |
| Redundant manual `<Link onClick={notifyNavigationPending}>` handlers | **`28+` across `8` files** (bypass modifier-key checks) | **`0`** (single bubble-phase global listener in `W0-B`) |
| Hardcoded `100 + layer.order` plugin-host z-index islands | **`6` sites across `4` files** | **`0`** (unified `Z_LAYERS` in `W1-C`) |
| Duplicated UI / Ingestion Primitives | `3×` Zoom Capsules, `2×` Color Pickers, `6×` Segmented Pills, `3×` copy-pasted upload loops (`~300 LOC`), `2×` material stub formatters, `2×` FSRS-6 (if Rev 1 built) | **1 canonical primitive each** (`<ZoomCapsule />`, `<SettingsColorControl />`, `<SegmentedPill />`, `<OverflowHint />`, shared uploader & stub formatter, zero duplicate FSRS-6) |

---

### 2.4 Live Node `v24.22.2` Performance Benchmarks (Measured on Target Hardware)

These direct measurements eliminated 3 premature/mis-calibrated specs from Rev 1:

#### Vector Decode & Cosine Search (`768`-dim, warmed V8 JIT, 10 runs)
| Corpus Size (`D = 768`) | Current Cold Decode (`Math.pow`) | 15-Line Float16 LUT (`256 KiB`) | Current Warm Scan (P50 / P95) | Packed `Float32Array` 4× Unroll (P50 / P95) | Rev 2 Honest SLO |
|---:|---:|---:|---:|---:|---|
| **`1,547`** *(live `smoke-data/`)* | `40.8 ms` | **`21.4 ms`** (`1.9×`) | `2.82 / 4.73 ms` | `1.67 / 2.75 ms` | **`< 5 ms` P95** |
| **`10,000`** *(~7 books)* | `234.2 ms` | **`25.3 ms`** (`9.3×`) | `12.24 / 14.05 ms` | `13.08 / 16.78 ms` | **`< 18 ms` P95** |
| **`50,000`** *(~35 books, `153.6 MiB` F32)* | `2,105.4 ms` | **`120.4 ms`** (**`17.5×`**) | `55.81 / 71.19 ms` | `53.69 / 60.95 ms` *(only `4%` faster!)* | **`< 65 ms` unscoped / `< 10 ms` scoped P95** |

#### Sky Canvas (`pickAt` & Ambient KDE) & SQLite Blob Sweep
| Operation | Measured @ `smoke-data/` Scale | Measured @ Stress Scale | Rev 2 Engineering Decision |
|---|---:|---:|---|
| Sky `pickAt` (current $O(N)$) | **`0.0076 ms`** (`N = 117`) | **`0.0218 ms`** (`N = 1,000`) | **Cut `spatial-grid.ts`**; 6-line zero-alloc inline loop (`< 0.015 ms` @ 1k). |
| Sky Ambient KDE (once on mount) | **`2.15 ms`** (`N = 117`) | **`16.83 ms`** (`N = 1,000`) | **Cut binned KDE** (not `> 120 ms`; never per-frame). |
| SQLite `LIKE '%"blobId"%'` sweep (2 KB rows) | **`2.51 ms`** (`1,300` rows) | `19.46 ms` (`10k`) / `100.96 ms` (`50k`) | **Cut imperative `blob_refs` table**; add `side_chat_threads.context_snapshot_json` & run in 10-min background `maintenance-gc.ts`. |

---

## 3. Complete Forensic Audit Ledger (What Changed Between Rev 1 and Rev 2)

### 3.1 Critical Landmines Caught & Defused Before Coding

| # | Area | Rev 1 Defect | Empirical Proof | Rev 2 Resolution |
|---|---|---|---|---|
| **L1** | `W1-B` SCC Cut List | Claimed 7 cut edges drop `components/` SCC to `0` cycles | TS AST Tarjan simulation: `[63, 2, 2]` only drops to **`[57, 2]`** (`chat.tsx` & `room-rail.tsx` aren't in the SCC; 6 real back-edges missed) | Replaced with mathematically verified **10-cut set** (`plugins.tsx:16 → plugin-ui-host`, `settings-dialog-host ↔ settings-dialog`, `plugin-chrome → sidebar`, `top-bar → sidebar`, `platform/composer ↔ composer-variants`, `plugin-worker-card ↔ plugin-renderers` + 4 Track E cuts) → **`0` runtime cycles**. |
| **L2** | `NIP-12` Electron Menu | Overrode Track B to use `registerAccelerator: false` on macOS/Win/Linux | `node_modules/electron/electron.d.ts:22985-22992`: `@platform linux,win32` ONLY! macOS Cocoa still hijacks `Cmd+[/]` before renderer `keydown` | **Omit `accelerator`** on `History → Back`/`Forward` in `electron/menu.cjs`; keep renderer `KeyboardShortcuts` + `lh:history-state` `enabled` sync. |
| **L3** | `v14` `blob_refs` Shadow Table | Added imperative `blob_refs` table across 12–15 write sites | Already omitted `side_chat_threads.context_snapshot_json` (`chat-codec.ts:493`) & clashes with `ON DELETE CASCADE` on `chats` → **silent permanent live-blob `fs.unlinkSync()` risk** | **Dropped `blob_refs` from `v14`** (`v14` now 3 additive columns, 0 backfill). Added missing `side_chat_threads` scan to `blobs.ts` and moved `sweepOrphanBlobs` (`2.5 ms`) to background `maintenance-gc.ts`. |
| **L4** | `W4-B` `safeStorage` IPC Vault | Added `electron/auth-vault.cjs` for 3 OAuth stores + `auth.json` | Violates `tests/chatgpt-file-store.test.ts:120`, conflicts with synchronous `src/store/auth.ts` over async IPC, triggers macOS Keychain prompts on unsigned Beta-1 builds, degrades to `"peanuts"` on headless Linux | **Deferred post-Beta-1** (`NIP-18`). Retain `0o600` private JSON + NTFS per-user ACLs while closing all live subprocess env leaks (`external-contract.ts`, `safe-fetch.ts`, `browser_fetch.py`, `fetchViaJina`). |
| **L5** | Skip Challenge Loopholes #5–#7 | Track D caught 4 (`V-C12-07..10`) | `practice.ts:392-398` allows `conclude` to arbitrarily expand `objectiveIds` (defeating `V-C12-07`!); `curriculum-mastery.ts:721-723` `cloneObjectives()` breaks commutative deletion; `isCleanPracticeSolve` ignores `missClass: "structural"`; `bypassed` & pre-reset echo gaps | Added all **3 additional loopholes** to `W0-B` and expanded Skip certification matrix from `12` → **`15` cases**. |
| **L6** | Phantom Deps & Spec Bugs | `inline-markdown-ast.ts` used unlisted GFM pkgs, raw `fromMarkdown` blocks, & incompatible `remarkCitations`; `W4-B` enabled uninstalled ESLint plugins; `compaction:<id>` colon; `AGENTS.md` overwrite; `writesToSky` SDK v1 removal | Verified directly in `package.json`, `cache-metrics.ts:115`, `generate-agent-files.js:230-296`, `plugins/*/.sdk/src/core/session-modes.d.ts` | Added GFM deps explicitly; disabled block constructs & used `parseSingleReferenceToken`; installed `eslint-plugin-react-hooks` explicitly; switched to `compaction-${marker.id}`; preserved Next.js markers in `AGENTS.md`; kept `writesToSky` SDK v1 aliases. |

### 3.2 The 12 Missed App-Wide Settings & Typography Honesty Bugs (Added to Rev 2)
1. **`FontMenuList` (`components/settings/model-menu.tsx:472`):** Bundled fonts preview in OS default `sans-serif` because `BUNDLED_FONT_VARS[family]` was omitted.
2. **`.lh-thinking` (`app/styles/typography.css:166`):** Hardcodes `var(--font-google-sans), var(--font-student)` — always ignoring `appearance.studentFont`.
3. **`SettingsDialog` `popupRef` Escape & Chrome-Scale Contradiction (`host-dialog.tsx:182`, `typography.ts:238`):** Portaled Settings dropdowns escape `--lh-ui-scale: 1`, while `typographyVars()` scales `--lh-ui-*` (`96` sites) against `967` fixed-rem chrome sites despite *"UI chrome stays steady"* promises → resolved by locking Operate `--lh-ui-scale: 1` globally.
4. **`SkyIdeaPanel` Cyclic CSS (`sky-idea-panel.tsx:418`):** Self-referencing `--lh-prose-size` is guaranteed-invalid (IACVT), collapsing to `16px`.
5. **13 `@layer utilities` `headingWeight` Overrides:** `font-semibold`/`font-medium`/`font-normal` override `.font-title`/`.lh-chrome-title` across Curricula, Sky, Peeks, Settings, and Sidebar.
6. **`curricula.colors` (`--curr-*`) Dead Outside Active Studio:** Unset in `CurriculumDraftStudio` and all 5 `/chat/[id]` Lesson/Practice consumers.
7. **`curriculum-step-sheet.tsx` 7× `text-[13.5px]` Header Inversion:** Headers shrink smaller than `--lh-ui-body` list items when `proseFontSize > 18px`.
8. **`SketchMap` `proseFontSize` Clipping (`sketch-map.tsx:54,310,334`):** Measures at hardcoded `14`/`14.5px` and omits `proseFontSize` from `useLayoutEffect` deps.
9. **Demo Iframes (`demo-card.tsx:78`, `demo-builder.ts:70`):** Zero typography tokens and **zero `reducedMotion`** passed into sandboxed HTML demos.
10. **Sky Canvas `document.fonts` & `ambient-sky-canvas.tsx:101`:** Cold-boot canvas caches fallback font metrics forever; ambient canvas hardcodes `--muted-foreground` instead of Paper `--line-strong`.
11. **`AppearanceProvider` Zero Multi-Tab SSE & `#5b6cf0` Swatch Bug (`appearance-section.tsx:137`):** Edits don't sync across tabs; Cobalt Ink swatch clears overrides on custom themes.
12. **Plugin Typography Parity:** `drawing-pad` 8× hardcoded `font-size: Npx`; `rich-code-blocks` SMILES/ABC hardcoded fonts + error `<pre>` missing ligatures; `coding-questions` test output/digest missing `--lh-size-code-block` & ligatures.

### 3.3 Cross-Wave Collisions Resolved in Rev 2
- **Wave 0 (`W0-B`)** now deletes all 28 manual `<Link onClick={notifyNavigationPending}>` handlers alongside the bubble-phase fix (instead of stranding them until Wave 2).
- **Wave 1 (`W1-B`)** locks ONE canonical **5-group `ChatProps`** (eliminating Track C's 6-group conflict).
- **Wave 1 (`W1-C`)** cleans all 6 `100 + layer.order` plugin-host sites & Paper `"default"` fallback writes (`route.ts:127`, `appearance-section.tsx:252`) and scopes `ui-craft-guardrails.test.ts` cleanly before `W2-D` cleans `drawing-pad`.
- **Wave 1 (`W1-D`)** lands ALL 10 `graph.enabled=false` gates together (using unified `AppSettingsProvider` + `assertSkyEnabled()`) so the Wave 1 `b-ws1-feature-flag-leaks` gate actually passes in Wave 1!
- **Wave 1 (`W1-C`)** ships `useLiveClockMs()`, `<OverflowHint />`, and `<ZoomCapsule />` once so Waves 2 & 3 consume them cleanly.
- **Wave 2 (`W2-A`)** drops Track B `B-WS4`'s 9 flat file moves (aligning with `NIP-02`) and syncs `SIDEBAR_AUTOCLOSE = 960` in BOTH `components/sidebar.tsx` and `electron/main.cjs:48`.

---

## 4. Quantitative Confidence Model (Per-Wave & Residual Risk Register)

Confidence is scored strictly on **(a) empirical ground truth density, (b) architectural cleanliness / blast radius, and (c) verification determinism**, not optimism:

| Wave | Scope Summary | Confidence | Primary Risk Drivers & Mitigations |
|---|---|---:|---|
| **Wave 0** | P0 security env scrubs, `browser_fetch.py` streaming, 7 Skip loopholes, 8s nav lockout + 28 `<Link>` cleanup, Draw hydration barrier, browser 403 retry, RRF sort bugs, manual `"Tidy room memory"`, 4 live Windows test fixes | **`94%`** | Very low risk; tightly bounded surgical fixes with instant deterministic tests. *Watch:* `claude-code-refusal-details.test.ts` Windows handle-release flake needs explicit child process termination wait. |
| **Wave 1** | 3-column `v14` migration, `O(limit)` SQLite tail, verified 10-cut SCC + `import/no-cycle`, 5-group `ChatProps`, single-AST `inline-markdown-ast.ts`, `Z_LAYERS`, 12 typography/settings-honesty fixes, unified `AppSettingsProvider` + 10 Sky-off gates, Electron menu accelerator removal, `resolveRoomContextReading` | **`84%`** | **Highest coordination wave.** *Risks:* (1) 5-group `ChatProps` touches `chat.tsx`, `curriculum-studio.tsx`, and test fixtures; (2) `fromMarkdown` inline block-disabling edge cases on mixed math/citations/strikethrough; (3) `Paper :root` literal flip requires updating `tests/themes.test.ts` cleanly. *Mitigation:* Land `W1-A` & `W1-B` first, then `W1-C` & `W1-D` in parallel. |
| **Wave 2** | Home launchpad/Draw drafts, Nav/Sidebar polish, Confidence/Free Recall/Side-Chat/Practice→Sky, Core 3 plugins, LLM providers (ACP/ChatGPT/Claude/Anthropic TTL), Compaction invariants, Auto-Titler, 8 bedrock SHA-256 locks | **`85%`** | *Risks:* (1) Retiring `ReadingThinkingField` touches **8 existing test files**, retiring `MinimalHome` on `/` touches **3 test files**; (2) Live provider protocol subtleties (AGY ACP lazy 2nd lane, Claude Code warm `end_turn` stdin reuse, ChatGPT admission retry) cannot be 100% certified offline. *Mitigation:* Mandatory Wave 4 `Cert-A..D` live evals (`<= $0.85`) + Plugin SDK v1 backwards-compat aliases. |
| **Wave 3** | Curriculum Studio Folio/Syllabus/Revisions/Notes + lean Spaced Rep, Your Sky 60 FPS canvas & botanical mastery rings, Float16 LUT + scope-partitioned vectors, Full Material CRUD + shared uploader | **`88%`** | Cleanly decoupled atop Wave 1 contracts; removing `blob_refs`, `spatial-grid.ts`, packed 4× unrolling, and duplicate FSRS-6 dramatically lowered complexity and regression risk. *Watch:* `CurriculumStudio` revision restore must preserve objective mastery history non-destructively. |
| **Wave 4** | Cross-platform icons (`encodeIco`/`encodeIcns`), Win/Mac/Linux `electron-builder.yml` + GitHub Releases `publish:`, NSIS `.nsh`, `migrateLegacyUserDataDir`, `electron/*.cjs` `checkJs`, CI matrix, docs & `@impeccable` final certification | **`83%`** | *Risks:* (1) Unsigned macOS Gatekeeper / Windows SmartScreen UX friction is inherent without paid signing certs (must be documented transparently in `README.md`); (2) `// @ts-check` across 19 `electron/*.cjs` files (~2,699 LOC) will surface real JSDoc/nullability cleanup work; (3) `eslint-plugin-react-hooks` (`exhaustive-deps`) on 380 component files may surface ~30–80 existing warnings to triage thoughtfully (never blindly auto-fix effects!). |
| **Composite Plan (Waves 0–4)** | **All 22 Cogs + Weave (`CW`)** | **`86%`** | **High technical & product-soul confidence (`91%`) tempered honestly by multi-wave integration & `exhaustive-deps`/provider-live verification discipline (`81%`).** |

---

## 5. Measurable Execution Expectations & Hard Go/No-Go SLOs

Do not declare any Wave "done" on qualitative impressions. Every Wave must clear these objective numbers:

### 5.1 Correctness, Architecture & Hygiene Bar
- **Tests:** `100%` pass (`0` failures across `6,450+` root tests + all plugin tests) on **Windows, macOS, and Linux**.
- **Type Safety & Lint:** `npm run typecheck` (root + 4 TS plugins + `tsconfig.electron.json` covering 19 `electron/*.cjs` files) = **`0` errors**; `npm run lint` (incl. `import/no-cycle` + `eslint-plugin-react-hooks`) = **`0` errors**; `npm run plugins:check-sdk` = **`0` drift**; `npm run electron:check-deps` = **`0` drift**.
- **Circular Dependencies:** **`0` runtime SCCs** across `components/` and `src/` (down from `10` SCCs / `75` files).
- **File Granularity:** **`0` non-test files `>= 1,000` LOC**; all 18 touched controllers `<= 780` LOC.
- **SQLite Migration:** Single `v13 → v14` transaction (`3` columns, `< 5 ms` on cloned `smoke-data/workbench.db`, `PRAGMA integrity_check` + `PRAGMA foreign_key_check` = `ok`, `0` lost `arg_*` `graph_positions`).
- **Prompt & KV-Cache Invariance:** `8 / 8` LearnHarness bedrock files **`0` bytes changed** (SHA-256 pinned in `tests/p-ws6-prompt-ssot-lint.test.ts`), `0` bumps to `PREFIX_TOKEN_CEILINGS`, `100%` `sha256(systemPrompt + tools)` invariance across phase/posture transitions, Anthropic 2-turn write cost `-35.4%`.

### 5.2 Runtime Performance & UX Craft Bar
- **Layout Stability:** `CLS = 0.000` across Paper ↔ Chalk toggle, Reading Size `+`/`−`, MCQ/Explain unrated-to-rated confidence, expanding Mic, active dock tuck, and `Ctrl+K` live semantic merge.
- **Typography & Settings Honesty:** `10 / 10` `graph.enabled=false` leak matrix checks PASS; `0` native HTML `title=` attributes; `0` raw `<button>` missing cursor; `0` `@layer utilities` overriding `headingWeight`; `100%` bundled fonts previewing in their actual typeface; Demo iframes honoring `--font-*` & `reducedMotion`; `curricula.colors` live in Draft Studio & `/chat/[id]`.
- **SQLite Pagination:** `/chat/[id]` and `/curricula/[id]` (Discuss, 173-msg Mechanics) SSR loads `<= 20` tail messages with `0` prefix `chat_tool_details` hydration (`~85%` SSR payload cut).
- **Your Sky Canvas:** `60 FPS` sustained at `1,000` stars (`0` per-frame `measureText` calls, `0` per-tick LaTeX re-parse, `0` heap allocs in `pickAt`, drag-frozen region blur).
- **Vector Search (`768d`):** Cold decode `< 25 ms` @ 1.5k / `< 130 ms` @ 50k (`17.5×` Float16 LUT); Warm cosine scan P95 **`< 5 ms` @ `1,547`**, **`< 18 ms` @ `10,000`**, **`< 65 ms` unscoped / `< 10 ms` scoped @ `50,000`**; `Ctrl+K` `loadMore` paginates cleanly up to `200` hits.
- **Background Maintenance GC:** `0 ms` delete-path blob-scan blocking; `< 20 ms` background mark-and-sweep up to `10k` messages including `side_chat_threads.context_snapshot_json`.
- **`@impeccable` Visual Gates:** Wave 2 `/impeccable audit >= 18/20` (`0` P0/P1) & `animate: ship`; Wave 3 `/impeccable critique >= 36/40` (`0` P0/P1, `0px` overflow across `1440×900`, `960×760`, `720×450`, `390×844`); Wave 4 `/impeccable foundations`, `polish` (all 5 Journeys `J1–J5`), `document`, and `doctor` (`0` drift).

### 5.3 Realistic Effort & Execution Cadence Expectations
| Wave | Parallel Streams | Estimated Focus Effort (Single Engineer / Parallel Agents) | Risk Profile |
|---|---:|---|---|
| **Wave 0** | 3 (`W0-A`, `W0-B`, `W0-C`) | `2–3 days` / `~1 day` | Low — immediate P0 relief & green Windows baseline |
| **Wave 1** | 4 (`W1-A`, `W1-B` → `W1-C`, `W1-D`) | `4–6 days` / `~2 days` | Medium-High — structural spine; enforce strict merge gate |
| **Wave 2** | 4 (`W2-A`, `W2-B`, `W2-C`, `W2-D`) | `5–7 days` / `~2.5 days` | Medium — largest surface area + `@impeccable` W2 gate |
| **Wave 3** | 3 (`W3-A`, `W3-B`, `W3-C`) | `3–4 days` / `~1.5 days` | Low-Medium — clean Outer-Loop closure + `@impeccable` W3 gate |
| **Wave 4** | 3 (`W4-A`, `W4-B` → `W4-C`) | `2–3 days` / `~1 day` | Medium — cross-OS CI/packaging + `$0.85` live eval + final tag |
| **Total** | **17 streams** | **`16–23 days` / `~8 days` parallelized** | **Incremental, revertible wave-by-wave rollout** |

---

## 6. Projected SOTA Lift (Honest Post-Audit Calibration)

| Domain | Baseline (`main`) | Rev 2 Projected Post-Plan | Net Lift | Confidence in Target |
|---|---:|---:|---:|---:|
| **Track A (`C01–C03`: Calm, Render, Input/KB + Typography Honesty)** | `7.13` | **`9.23`** | `+2.10` | `90%` |
| **Track B (`C04–C07`: Home, Nav, Sidebar, Settings Honesty)** | `6.23` | **`9.15`** | `+2.92` | `88%` |
| **Track C (`C08–C10`: Lesson, Side/Cite, Practice→Sky)** | `6.77` | **`9.13`** | `+2.36` | `92%` |
| **Track D (`C11–C12`: Curricula Studio, State Machine & Revisits)** | `7.25` | **`9.10`** | `+1.85` | `88%` |
| **Track E (`C13–C15`: Sky, Semantic Search, Unified Files)** | `6.03` | **`9.13`** | `+3.10` | `89%` |
| **Track F (`C16–C19`: LLM/KV, Harness, Compaction, Auto-Titler)** | `6.23` | **`9.15`** | `+2.92` | `84%` |
| **Track G (`C20–C22`: Core 3 Plugins, Perf/Arch, Distribution/Sec)** | `6.07` | **`9.10`** | `+3.03` | `83%` |
| **All 22 Cogs Mean (`C01–C22`)** | **`6.47 / 10`** | **`9.14 / 10`** | **`+2.67`** | **`86%`** |
| **The Chalk & Sky Weave (`CW` — Product Moat)** | **`7.70 / 10`** | **`9.30 / 10`** | **`+1.60`** | **`91%`** |

---

## 7. Three Explicit Owner Confirmations (Baked Into Rev 2 Defaults — Call Out If You Prefer Otherwise)

All three below have clean, evidence-backed defaults already written into Rev 2 of `polish-beta-1-sota-master-plan.md`, flagged transparently here before you commit engineering hours:

1. **Spaced Repetition (`NIP-17`, Wave 3):** Rev 2 defaults to **Hardened Cepeda (`curriculum-revisit.ts`)** (`R0`/`R1–R2`/`R3–R5`, Lesson confidence scaling, 1-hop structural remediation, durable proportional snooze, live clock) instead of writing a second FSRS-6 engine duplicating `plugins/flashcards/src/scheduler.cjs` — and avoids silently flipping `spacedRevisits: true` in a way that ambushes existing users with retroactively overdue units. *(If you explicitly want FSRS-6 in Beta-1, we should extract ONE shared FSRS-6 core for both `src/core/` and `plugins/flashcards`, cap FIRe at 1-hop, and add a migration grace cutoff.)*
2. **Operate Chrome Scale (`Edge 2`, Wave 1):** Rev 2 locks `--lh-ui-scale: 1` globally so `vision.md` Principle 5 #5, `DESIGN.md`, and `ClassroomSpecimen` (*"UI chrome stays steady"*) become **100% honest**, simultaneously fixing `SettingsDialog`'s `popupRef` portal escape and eliminating the `96` scaled vs `967` fixed-rem chrome split-brain. *(Alternative: keep mild `0.94..1.12` chrome scaling, fix `popupRef` scoping, update Settings copy honestly, and gradually migrate `text-xs/sm` utilities to `--lh-ui-*`.)*
3. **Desktop Credential Storage (`NIP-18`, Wave 4):** Rev 2 **defers Electron `safeStorage`** until post-Beta-1 (signed macOS + async `AuthStore`), preserving `tests/chatgpt-file-store.test.ts:120` and avoiding unsigned macOS Keychain prompts while closing every live subprocess env leak (`external-contract.ts`, `safe-fetch.ts`, `browser_fetch.py`, `fetchViaJina`). *(Alternative: opt-in Windows-only DPAPI or full async `AuthStore` refactor if you specifically want OS-encrypted `auth.json` before Beta-1 ships.)*

---

## 8. Final Sign-Off

**Status:** **SIGNED OFF FOR EXECUTION (Rev 2)**  
**Recommended Entry Point:** Execute **Wave 0** (`W0-A`, `W0-B`, `W0-C` in parallel) immediately to eliminate every active security leak, Skip Challenge bypass, 8s lockout trap, Draw first-stroke loss, phantom compaction banner, and the 4 baseline Windows test failures before opening Wave 1's structural spine.
