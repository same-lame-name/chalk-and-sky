# Chalk & Sky — Beta-1 SOTA Hardening Execution (Waves 0 → 4)

## 1. Mission & Rationale (Why We Are Doing This)

We have reached Beta-1 on **Chalk & Sky** (`v1.0.0-beta`, `main` @ `0fb3605`, Next.js 16 + React 19 + Electron 44 + SQLite WAL `workbench.db v13`). **New features are completely frozen** (`competitive-arena` and `flashcards` remain benched Labs plugins).

Beta-1 was built top-down to prove the product's soul and end-to-end learning loop ("The Quiet Study Desk": Socratic Inner Loop + source-grounded DAG Curricula + living Your Sky + spoiler-sealed Side Notes). That weave works (`7.7 / 10`), but bottom-up cog craftsmanship averages `6.47 / 10` — carrying unkept contracts (phantom `"tidy room memory"` banner, 6-layer Practice→Sky split-brain, `graph.enabled=false` leaking across 10 surfaces, `71.4%` dead `[sky:]` links in live dogfooding), second-class surfaces (Home/Draft vs in-room, Free Recall vs MCQ, standalone vs Curriculum materials), **12 app-wide typography/font/font-size/appearance-honesty leaks**, a `[63, 2, 2]` runtime circular-import cluster, live subprocess BYOK env leaks, and 4 baseline Windows test failures.

We already ran a 7-track forensic rumination, a Chief Weave synthesis, **and an independent empirical pre-execution audit (`Rev 2`)** backed by read-only `smoke-data/workbench.db` queries, TS AST SCC simulations, live Node v24 benchmarks, and a full `npm test` run. Your job is to **execute Rev 2 cleanly from Wave 0 through Wave 4 and own the delivered engineering quality end to end.**

---

## 2. Authoritative Reading Order (Read Before Writing Code)

1. **Primary Execution Spec (Source of Truth):**
   - `docs/ruminations/polish-beta-1-sota-master-plan.md` (**Rev 2** — overrides all individual Track A–G docs wherever they conflict or were pruned in `NIP-01`–`NIP-19`).
2. **Empirical Baseline, Benchmarks, Missed Bugs & Hard Exit SLOs:**
   - `docs/ruminations/confidence-expectations-and-metrics.md`
3. **Product & Architectural Canon (Protect the Soul):**
   - `docs/vision.md`, `PRODUCT.md`, `DESIGN.md`, `docs/architecture.md`
4. **Per-Track Deep Blueprints (Consult per Wave, strictly subordinate to Master Plan Rev 2):**
   - `docs/ruminations/polish-beta-1-sota-solution-track-A.md` through `track-G.md`
   - `docs/ruminations/polish-beta-1-sota-ruminations.md`
5. **Empirical Dogfooding Fixture (STRICTLY READ-ONLY):**
   - `smoke-data/workbench.db` (`v13`, 18.93 MiB) — **never mutate `smoke-data/` in place**; always copy to a temp directory when testing `v13 → v14` migration or queries.

---

## 3. Non-Negotiable Engineering & Product Guardrails

1. **Zero Feature Creep & Zero Soul Drift:** No new product features, no XP/streaks/gamification, no dev jargon on classroom surfaces, and exclude Labs (`competitive-arena`, `flashcards`) from default Beta-1 bundles (`core-plugins.json` = Core 3 only).
2. **App-Wide Reusable Primitives — Zero Hardcoding, Zero Whack-a-Mole, Zero Wheel-Reinvention:**
   - Honor **every** Settings control (`fontFamily`, `studentFont`, `codeFont`, `titleFont`, `uiFont`, `sketchFont`, `proseFontSize`, `headingWeight`, `boldWeight`, `ligatures`, `reducedMotion`, `curricula.colors`, `graph.enabled`, `embeddings.scopes.*`, tool toggles) **app-wide** — including Settings pickers (`FontMenuList` via `BUNDLED_FONT_VARS`), `.lh-thinking`, `SkyIdeaPanel`, `SketchMap`, `CurriculumStepSheet`, Demo iframes, Sky canvas, and Core 3 plugins.
   - Fix at the shared root primitive/token, never per-component band-aids: ship unified `AppSettingsProvider` (evolving `GeneralPreferencesProvider` — no second root settings provider), `AppearanceProvider` multi-tab SSE, `Z_LAYERS`, `@layer base` pointer law, `<OverflowHint />`, `<ZoomCapsule />`, `<SettingsColorControl />`, `<SegmentedPill />`, Wave-1 `useLiveClockMs()`, shared `assertSkyEnabled()`, and a single material uploader + stub formatter (collapsing the 3 duplicated loops in `start-curriculum.ts`).
   - Respect all 19 anti-overengineering prunes (`NIP-01`–`NIP-19`): **NO** `blob_refs` shadow table in `v14`, **NO** `spatial-grid.ts`/binned KDE, **NO** packed `Float32Array` 4× unrolling, **NO** second duplicate FSRS-6 engine, **NO** `safeStorage` IPC vault in Beta-1.
3. **Pedagogy & KV-Cache Sanctity:**
   - `0` bytes changed across all 8 LearnHarness bedrock prompt files — and **explicitly add SHA-256 hash pins** for them in `tests/p-ws6-prompt-ssot-lint.test.ts`.
   - `0` bumps to `PREFIX_TOKEN_CEILINGS`; `100%` `sha256(systemPrompt + tools)` prefix invariance across transitions.
4. **Architecture, Schema & Compatibility Discipline:**
   - Preserve the 4-layer ESLint import law (`eslint.config.mjs`), dissolve runtime SCCs to **`0` cycles** via the verified 10-cut set locked by `import/no-cycle`, and keep **`0` non-test files `>= 1,000 LOC`** (`<= 750 LOC` target on touched controllers).
   - Exactly **one** additive SQLite migration `v13 → v14` (**3 columns only**: `chat_sources.context_mode`, `chats.title_user_locked`, `sky_node_evidence.confidence` — zero rebuilds, zero backfill).
   - Preserve Plugin SDK v1 backwards compatibility (`writesToSky` / `sessionModeWritesToSky` kept as additive aliases so `npm run plugins:check-sdk` stays green).
   - Preserve Next.js 16 managed marker blocks (`<!-- BEGIN:nextjs-agent-rules -->` / `<!-- BEGIN:nextjs-agent-upgrade -->`) in `AGENTS.md` so `next dev` never dirties `git status`.
   - Keep `graph_positions` GC strictly preserving **both** live `graph_node_lines.id` AND live multi-premise `graph_chain_lines.id` (`arg_*`).

---

## 4. High-Signal Landmines Already Mapped (Do Not Re-Step On These)

- **Electron menu on macOS:** Do **NOT** use `registerAccelerator: false` (it is `linux,win32` only in `electron.d.ts:22985-22992`); omit `accelerator` on `History → Back`/`Forward` in `electron/menu.cjs`.
- **Compaction telemetry tag:** Use hyphen `messageId: "compaction-${marker.id}"` (not colon `:`) to match `src/core/cache-metrics.ts:115`.
- **Skip Challenge loopholes:** Close all **7** (Track D's 4 + #5 `conclude.objectiveIds ⊆ activeProblemObjectiveIds` in `practice.ts:392-398`, #6 `cloneObjectives()` deletion leak in `curriculum-mastery.ts:721-723`, #7 `isCleanPracticeSolve` × `missClass: "structural"` + `bypassed`/pre-reset echo).
- **Blob GC:** Add the missing `side_chat_threads.context_snapshot_json` (`chat-codec.ts:493`) scan to `src/store/sqlite/blobs.ts` and move `sweepOrphanBlobs` to background `maintenance-gc.ts`.
- **Inline Markdown AST:** Add `micromark-extension-gfm-strikethrough` & `mdast-util-gfm-strikethrough` directly to `package.json`; disable block constructs in `fromMarkdown` inline mode; parse inline citations via `parseSingleReferenceToken` (not unified `remarkCitations`).
- **Baseline Windows tests (`W0-B`):** Fix all 4 existing failures first (`themes.test.ts` & `code-ligatures.test.tsx` CRLF + `.gitattributes`, stale `provider-tracing.test.ts` snapshot from `0fb3605`, and `claude-code-refusal-details.test.ts` Windows temp-dir teardown race).
- **Defaults baked into Rev 2** *(proceed with these unless I override before Wave 3/4)*:
  1. Spaced Repetition: **Hardened Cepeda** (`curriculum-revisit.ts`) for Beta-1 (zero duplicate FSRS-6, zero retroactive overdue ambush).
  2. Operate Chrome Scale: lock `--lh-ui-scale: 1` globally (honest steady chrome + fixes `SettingsDialog` `popupRef` escape).
  3. Desktop credential storage: retain `0o600` private JSON for unsigned Beta-1 (`safeStorage` deferred post-Beta-1).

---

## 5. Execution Protocol & Ownership Model

- **Wave-by-Wave Cadence (`Wave 0 → Wave 1 → Wave 2 → Wave 3 → Wave 4`):**
  - Execute one Wave at a time (parallelizing disjoint streams inside a Wave where clean).
  - **Hard Gate Rule:** Never begin Wave `N+1` until Wave `N` clears its full Merge Gate (`npm run typecheck`, per-plugin `tsc --noEmit`, `npm run lint` = 0 errors, `npm run plugins:check-sdk`, `npm run electron:check-deps`, full `npm test` = 0 failures, Wave-specific tests/SLOs, and the Wave's `@impeccable` visual sign-off playbooks on UI waves).
- **You Own the Work and the Result:**
  - Treat yourself as the Principal Engineer owning this codebase. Real codebases always surface surprises during implementation (unexpected callers, hook dependency subtleties, test fixture updates, cleaner factoring seams). **Make sound on-ground engineering decisions autonomously** without asking permission on routine implementation details, as long as you uphold the contracts and guardrails above.
  - **Pause and align with me ONLY when** you hit a genuine product/UX trade-off, an invariant conflict (e.g., bedrock prompt lock, SDK v1 compatibility, schema change beyond `v14`'s 3 columns, or a freeze-boundary question), or a surprise that materially alters a Wave's contract.
  - At the end of each Wave, give me a concise **Wave Sign-Off Report**: what shipped, exact gate numbers (tests/lint/typecheck/LOC/cycles/SLOs), any on-ground judgment calls or deviations you made (and why), and readiness for the next Wave.

**First step:** Read `docs/ruminations/polish-beta-1-sota-master-plan.md` and `docs/ruminations/confidence-expectations-and-metrics.md`, verify `git status` and the current `W0` baseline files, lay out your concrete **Wave 0** execution checklist, and begin implementing Wave 0 (`W0-A`, `W0-B`, `W0-C`).

## **6. Budget, Checkpoints & Operator Stop Protocol (STRICT)**

- **Branch & Per-Stream Checkpoints:** Work strictly on branch `beta1-sota-hardening`. Implement **one stream at a time** (`W0-A`, then `W0-B`, then `W0-C`, etc. — do NOT chain multiple streams without checking in).
- **End-of-Stream Checkpoint (Mandatory Before Moving On):**
    1. Run targeted tests for touched files + `npm run typecheck` + `npm run lint` (never dump full `npm test` logs into context during iteration; run full `npm test > .tmp-test.log 2>&1` only once at each Wave Merge Gate and print only summary/failures).
    2. Update `docs/ruminations/execution-progress.md` with: completed stream, commit hash, verified gate metrics, any on-ground decisions, and exact next stream.
    3. Create one clean commit per completed stream (`git commit -m "hardening(W0-A): ..."`).
    4. **STOP and hand control back to me** with a 5-line checkpoint summary so I can check my remaining credit budget before authorizing the next stream.