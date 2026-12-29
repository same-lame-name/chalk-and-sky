# Chalk & Sky — Beta-1 Checkpoint Hardening & Bottom-Up SOTA Ruminations

**Document Role:** Master Forensic Rumination & Solution-Architect Accountability Brief  
**Date:** 2026-12-29  
**Application:** **Chalk & Sky** (standalone repository `chalk-and-sky`, `https://github.com/same-lame-name/chalk-and-sky`, forked from LearnHarness)  
**Frozen Baseline Anchor:** Standalone `chalk-and-sky` repository (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Solution Architect Prompts:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md) *(8 copy-paste prompts: 7 parallel Track Architects `A`–`G` + 1 sequential Chief Weave & Synthesis Architect)*  
**Primary Empirical Evidence:**
1. Direct read-only source audit across **1,052 production/script files (~251k LOC)** + **670 test files (~159k LOC)** at the repository root.
2. Sanitized live multi-week Beta-1 dogfooding database in `smoke-data/workbench.db` (`18.93 MB` vacuumed SQLite **v13**, distilled from the `20.1 MB + 4.4 MB WAL` dogfooding corpus updated `2026-12-29 14:03` spanning historical migrated versions from Dec 6–29).
3. Prior architectural & quality canon: `docs/vision.md`, `docs/architecture.md`, `PRODUCT.md`, `DESIGN.md`, `docs/ruminations/code-quality-analysis.md`, and prior prompt/state-machine SOTA design baselines.

**Scope Freeze Law:** **New product requirements and net-new features are completely frozen.** Previously anticipated expansions (`flashcards`, `competitive-arena`) remain explicitly **benched** behind Developer Mode Labs (audited here strictly where they leak security, packaging, or UI-copy risk into the core product). Our sole objective is hardening and elevating every existing cog—and the weave binding them—to **battle-tested, industry state-of-the-art (SOTA) engineering craftsmanship** before a single bell or whistle is ever added.

> **Mandate to Independent Solution Architects (Read Carefully Before Touching Code):**  
> This document is a **forensic rumination, NOT a prescriptive technical solution**. It profiles the entire application at Beta-1 freeze, exposes every explicit and implicit cheque Chalk & Sky writes to its learners, audits every cog against industry SOTA standards, and surfaces directional **nudges** informed by whole-app vision.  
>
> **Your obligation as Cog Architect:**  
> 1. **Verify independently** — re-check every `file:line` claim and query `smoke-data/` (read-only on a copy) yourself; hunt for flaws we still missed.  
> 2. **Do not treat Nudges as specs** — nudges express *what the whole app desires*, not an itch to rubber-stamp. Challenge every nudge from first principles and bring battle-tested industry patterns to your cog.  
> 3. **Account for every cheque** — you are held accountable for responding explicitly to every broken promise, second-class seam, and Accountability Question under your cog(s).  
> 4. **Honor the Weave (`CW`)** — never locally optimize a cog in a way that violates Chalk & Sky's epistemic honesty, Quiet Study Desk calm, zero-gamification voice, 4-layer hexagonal import law, or `prompt-sota-ready` / `curricula-state-machine-sota` invariants.

---

## Calibration Rubric (SOTA Rating & Confidence Scale)

Every cog (`C01`–`C22`) and the Weave (`CW`) is scored on two independent axes so architects know both *how far a cog is from industry SOTA* and *how much empirical runtime proof backs our assessment*:

| SOTA Rating | Band Meaning | Industry Reference Bar |
|---|---|---|
| **9.0 – 10.0** | **Industry SOTA / Engineering Masterpiece** | Battle-tested under scale & edge cases; invariant-tight; zero broken cheques; reference-grade craft (Linear, Obsidian, VS Code, Cursor, Math Academy, Claude harness). |
| **7.5 – 8.9** | **Strong Beta / Near-SOTA with Concrete Seams** | Sound core architecture and genuine craft, but identifiable empirical defects, scaling cliffs, or incomplete edges block SOTA certification. |
| **6.0 – 7.4** | **Working Top-Down Weave / Structural Debt** | Delivers the happy path in Beta-1, yet carries split-brain state, second-class citizen surfaces, inconsistent contracts, or missing table-stakes ergonomics. |
| **4.0 – 5.9** | **Fragile / Contradicted Contract** | Broken explicit promises, phantom UI controls, systemic cross-layer contradictions, or P0 bugs / security leaks. |
| **< 4.0** | **Stub / Unshippable** | Fundamentally incomplete for target platforms or core promise. |

* **Confidence (`%`):** Reflects **evidence density**, not optimism. `90–95%` means directly verified in both `main` (`v1.0.0-beta`) source *and* live `smoke-data/` usage; `80–89%` means verified in source with partial live runtime exposure; `< 80%` explicitly flags paths with zero live dogfooding in `smoke-data/` (e.g., Skip Challenge, timed Spaced Revisits, Free Recall `explain`, Claude Code live runs).

---

## 1. First-Principles Rumination: From Top-Down Beta-1 Weave to Bottom-Up SOTA Craft

### 1.1 The Epistemic Niche & Non-Negotiable Product Promise

Chalk & Sky is not a "study chatbot," not a flashcard grinder, and not a developer console wrapped in serif fonts. It occupies a rare, demanding epistemic niche:

> **A local-first, source-grounded, open-domain, two-loop personal learning instrument that absorbs all logistics so 100% of the learner's cognitive bandwidth goes into wrestling honestly with the subject.**

That promise breaks into two interlocking loops held inside one calm physical surface (**"The Quiet Study Desk"**):
1. **Inner Loop (Single-Sitting Craft):** Measure before teaching (Prober → PlanTree → Teacher), Socratic before reveal, sealed Practice with progressive hint rungs (`R0–R5`), spoiler-sealed margin Side Notes, multimodal thinking (text, voice dictation, Drawing Pad sketches, code workbench), and anti-sycophantic honesty (*"A capability without evidence is untested, not absent"*).
2. **Outer Loop (Multi-Week Durability):** User-co-designed DAG **Curricula** grounded in local books, scanned PDFs, and study folders (`corpus_sources` + dossiers + extracted problems), verified cold-retrieval objective mastery, spaced revisits, an append-only reasoning-chain Knowledge Graph (**Your Sky**) enriched with two-plane mastery evidence (`sky_node_evidence`), and unified cross-app retrieval (**`Ctrl+K` Enquiry**) — running 100% locally on SQLite WAL (`workbench.db v13`) with multi-provider freedom (Pi-AI BYOK, Antigravity ACP, Claude Code CLI, ChatGPT/OAuth).

### 1.2 Why Top-Down Weaving Hit Its Structural Ceiling

To get from upstream LearnHarness `v0.6` to a working Beta-1 with Curricula, Unified Materials, Living Sky, Semantic Search, Desktop Packaging, and 3 Core Plugins across 30+ rapid waves (`UI-WS1..6`, `P-WS1..6`, `CS-WS1..5`), the engineering strategy was necessarily **top-down**: *keep the cross-room weave strong enough to walk a learner through a real study sitting end-to-end.*

That top-down approach succeeded brilliantly in proving the product's soul—a 6-hour real dogfooding session on *Questions on Weighing* and *Dynamic Programming* genuinely felt like sitting across from a great teacher. **Yet top-down weaving is inherently myopic**, and five structural pathologies of top-down development are now plainly visible across the codebase at `main` (`v1.0.0-beta`):

1. **Phantom & Contradicted Cheques ("The Left Hand Promises What the Right Hand Refuses"):**  
   Because features were stitched top-down across rooms, one cog frequently writes a promise that another cog silently voids. Examples verified on `main` (`v1.0.0-beta`):
   - `turn-error-banner.tsx:253` instructs the learner *"Context limit reached — tidy room memory or switch models"*, yet **no manual compaction button or API route exists anywhere**.
   - Practice's TopBar renders `<SkySyncPill>` promising *"Chart breakthroughs from this sitting into your Sky anytime"*, yet `practice.writesToSky = false` causes Sky's Chain Table to **hide Practice-born chains**, `coverage.ts` to **ignore problems/solutions/verdicts**, and `DeleteSessionDialog` to **block cascade deletion while claiming "Your Sky is untouched."**
   - `Settings → Your Sky` offers a master `graph.enabled` OFF switch that **leaks across 10 live surfaces** (Home, `/chat/new`, Rail, `/knowledge`, Notes Import, `Ctrl+K`, SQLite evidence sync, embeddings rebuild, keyboard shortcut, and non-`inert` Settings sliders).
   - `electron-builder.yml` bundles `electron-updater` and Settings UI exposes auto-updates, yet defines **no `publish:` block**, permanently disabling the updater on every packaged build.
2. **Second-Class Citizen Surfaces ("Adopted Children"):**  
   Identical concepts behave differently depending on which room you stand in: Home & `/chat/new` composers lack image preview/annotate and flatten Drawing Pad sketches into non-editable PNGs; Free Recall (`explain`/`recall`) lacks verdict updates on `AnsweredCard`, `"Not sure yet"`, and confidence rails that MCQ enjoys; Standalone chat materials lack `"Locate file"` relink and URL import that Curricula have; `NarrowRoomNav` drops plugin rooms; `Discuss` lacks `SSR_TAIL_LIMIT` pagination; `SessionRow` on touchscreens hides its `⋯` menu unlike `CurriculumSidebarRow`.
3. **Half-Built / Write-Only Scaffolding Left Behind by Wave Cuts:**  
   Rapid waves left fully-wired backend or UI primitives stranded with zero callers or dead endpoints: `curriculum_revisions` stores complete snapshots + `GET` API with zero UI/rollback; `curriculum_units.learner_notes` has full DB/API/prompt plumbing and zero UI; `TeleportReturnChip` & `useNavigationDirtyGuard` are implemented and unmounted; `[note:<id>]` citations render clickable buttons that unconditionally fail; `curriculum_problems.origin = "generated-drill"` and `CurriculumStatus = "archived"` are dead schema; `ReadingThinkingField` is unreachable on fresh checks while still promised in prompts.
4. **Local Complexity Concentrating at Layer Boundaries:**  
   Even with a disciplined 4-layer ESLint import law, **178 flat files in `components/*.tsx`** bypass domain isolation and form a **63-file circular import cluster**; **45 files exceed 800 LOC** (18 clustered between 900–999 LOC against a 1,000-line ceiling); `getChatForView()` deserializes entire chat transcripts 2–3× on paginated routes; and `plugins/` + `electron/*.cjs` sit outside root `tsc` and CI enforcement.
5. **Industry-Solved Cogs Still Hand-Rolled Below SOTA:**  
   Almost every individual cog—Markdown/LaTeX parsing, vector search & pagination, canvas spatial indexing, browser history & scroll restoration, spaced repetition (FSRS/FIRe), context compaction, desktop packaging/signing/uninstallation, subprocess sandboxing—is a **solved industry problem** with battle-tested patterns. Bringing each cog up to industry SOTA from the bottom up will multiply the power of Chalk & Sky's unique Weave without adding a single new feature.

### 1.3 Empirical Ground Truth: `smoke-data/` (`workbench.db v13`, Dec 29) Forensics

Querying an immutable copy of `smoke-data/workbench.db` (`2026-12-29 14:03` — containing live **v13** sessions run *after* `CS-WS1..5`) against prior v13 baseline snapshots (`2026-12-28 21:24`) and older migrated runs (Dec 6–26) reveals exact empirical realities that static code reading alone misses:

| Empirical Dimension | Measured Truth in `smoke-data/` (v13) | Epoch & Architectural Meaning |
|---|---|---|
| **Database Footprint** | `26` chats (`1,296` messages, `14` heavy tool details), `6` curricula (`86` units, `133` curriculum problems), `5` corpus sources (`1,344` chunks, `3` compiled dossiers, `292` extracted problems, `7` vision pages), `117` live Sky stars (`127` append-only node lines, `67` unique chains, `1` alias), `204` `sky_node_evidence`, `1,547` Float16 vectors (`768d`, `google:gemini-embedding-001`), `61` PNG blobs (`21.42 MB`, `0` disk/DB mismatch), `23` side threads (`128` msgs), `5` jobs. | Real multi-week scale, already exercising folders (`118` files / `1,158` chunks), scanned PDFs (`5` vision pages), 89-page books (`155` chunks), and long 100+ turn lessons. |
| **v13 Leap Confirmed (Dec 29 DP & Weighing Unit 2)** | New Dec 29 curriculum **`Dynamic Programming from First Principles (CF ≤ 2000)`** (`curr_my7pqimz_22de42ec`): **`47/47` problems corpus-bound** (`0` blank labels) vs. Dec 28 Weighing (`0/18` bound) and Dec 25 Mechanics (`24` blank labels). Weighing PDF `ext_probs` now has `40/40` `page_start > 1` (v13 fixed `page_start = 1`). Weighing Unit 2 (`chat_my856ul0` + `chat_my86urjk`) cleanly reached `solid` (`2/6 solid`, `revisit_due_at` set to `2027-01-01`). | Proves v12→v13 state machine & corpus compiler upgrades landed real quality jumps—**and** highlights which failures still persist *on* v13. |
| **Live v13 Failure #1: Architect 11-Call Inspect Loop** | On Dec 29 (`chat_my7pqimy_2db5bb6a`, 73 msgs), updating all 12 steps forced the Architect to call **`curriculum_inspect` 11 times sequentially in ONE turn** (`seq 48–68`) before `curriculum_patch`, burning **345,267 `cacheReadTokens`** across 12 intermediate ACP steps! Earlier at `seq 36`, it errored calling `curriculum_propose_draft` on an already-active curriculum. | `curriculum_inspect` lacks a batch/multi-unit detail mode; posture switching still confuses active-curriculum full-update asks. |
| **Live v13 Failure #2: AGY ACP Zero-Token Steps & Cache Volatility** | Across Dec 28–29 v12/v13 runs: `antigravity:gemini-4-neon` logged **`77/104` (74%) zero-token steps** (`74.3%` cache hit); `antigravity:gemini-helium` logged **`22/46` (48%) zero-token steps** (`55.0%` cache hit); all-time `gemini-4-hydrogen` logged `16.7%` cache hit. Contrast `deepseek:deepseek-flash`: `0/275` zero steps, **`91.5%` cache hit**. Also `cost` logged as `0` across rows. | Confirms ACP intermediate-tool `usage: 0` + cancelled-turn usage loss directly poisons Room Memory meters and telemetry. |
| **Live v13 Failure #3: Backticked Citations Persist** | Dec 29 Lesson `chat_my856ul0_8cc45649` still emitted **`3` backticked citations** (`backtickedCites=3`); Weighing Architect emitted `2`. | Validates why minted-citation unwrapping exists, and shows models still emit backticked citations in the wild. |
| **Live Failure #4: Orphaned Sky Positions & Coarse Evidence** | `graph_positions` has **`165` rows for `117` live Sky nodes = `48` orphaned rows (29% bloat)**. `sky_node_evidence` covers `113/117` (`97%`) live nodes, **but `63/204` (31%) is coarse `unit_fallback`** and `115/204` (56%) is in-lesson `lesson_check:segment`—only **`21/204` (10%) is direct cold-practice attribution**. | Deletion paths leak `graph_positions` (and `source-deletion.ts` leaks `sky_node_evidence`); Living Sky evidence is heavily diluted by fallback fan-out. |
| **Live Failure #5: Stuck Historical Jobs & Uncompiled Sources** | `2` of `5` jobs (`job_mxyr4zox` research Dec 22, `job_my2pgmm6` visual Dec 25) remain permanently stuck at `status = "done", delivery_status = "pending"`. `2` of `5` `corpus_sources` (`fermi-problems` 21p visual PDF with `0` chunks; `Mathematical Circles` 9 chunks) have `compile_status = null`. | Shows delivery recovery and legacy/visual source indexing have dead-end states. |
| **Live Usage Distribution (What Students Actually Use vs. Dark Paths)** | Across all 26 sessions: **`120` MCQ `quiz`/`probe`** vs. **`0` Free Recall (`explain`/`recall`)**; **`95` confidence entries (`79%` of quizzes!)** (`100%`: 62, `90%`: 16, `70%`: 9, `50%`: 3, `30%`: 5); **`49` thinking notes (`41%`!)**; **`54` uploaded/drawn images**; `5` `coding_question` vs. **`0` `coding_problem`**; `10` `problem`; `7` `ask_user_question`; `3` compactions; **`0` `skip_challenge` sessions**; **`0` active `revisit_flagged_reason`** (`spacedRevisits` is `false` in `settings.json`). | Massive product signal: learners *heavily* use Confidence (`79%`), Thinking Notes (`41%`), and Sketches (`54`), yet Confidence has **0 deterministic use**! Meanwhile Free Recall, `coding_problem`, Skip Challenge, and Spaced Revisits have **0 live beta-1 dogfooding**. |

---

## 2. Master Forensic Map & SOTA Scorecard (`C01`–`C22` + `CW`)

### 2.1 System Architecture & Solution-Architect Track Topology

```mermaid
flowchart TD
    CW["CW: The Chalk & Sky Weave (Product Moat)"]

    subgraph TA["Track A — Visual Craft, Rendering & Input"]
        C01["C01 Theme, Calm & Design System"]
        C02["C02 Content Rendering & Exhibits"]
        C03["C03 Composers, Mic & Keyboard"]
    end

    subgraph TB["Track B — Shell, Nav, Sidebar & Settings"]
        C04["C04 Home Launchpad"]
        C05["C05 Navigation & Loaders"]
        C06["C06 Left Sidebar & Notebooks"]
        C07["C07 Settings & Toggle Honesty"]
    end

    subgraph TC["Track C — Inner Classroom Loop"]
        C08["C08 Lesson & Assessments"]
        C09["C09 Side Notes & Citations"]
        C10["C10 Practice & Practice→Sky"]
    end

    subgraph TD["Track D — Outer Curriculum Loop"]
        C11["C11 Curricula Views & Discuss"]
        C12["C12 State Machine & Spaced Rep"]
    end

    subgraph TE["Track E — Knowledge, Materials & Search"]
        C13["C13 Your Sky Graph"]
        C14["C14 Semantic Search & Ctrl+K"]
        C15["C15 Files, Corpus & Blobs"]
    end

    subgraph TF["Track F — LLM Engine, Harness & Memory"]
        C16["C16 Providers, KV Cache & SSE"]
        C17["C17 Tools, Prompts & Eval"]
        C18["C18 Compaction & Room Memory"]
        C19["C19 Auto-Titler"]
    end

    subgraph TG["Track G — Plugins, Infra & Distribution"]
        C20["C20 Plugin Platform & Core 3"]
        C21["C21 SQLite, Perf & Code Health"]
        C22["C22 Icons, Packaging, Sec & Git"]
    end

    CW --- TA & TB & TC & TD & TE & TF & TG
    TC <--> TF
    TD <--> TC
    TD <--> TE
    TE <--> TF
    TB <--> TE
    TA <--> TC
    TG <--> TA & TF & TE
```

### 2.2 Master Cog SOTA Scorecard (22 Cogs + The Weave)

| Cog | Track | Name | Current SOTA | Confidence | Industry Reference Bar | Headline Broken Cheques / Structural Debt |
|---|---|---|---:|---:|---|---|
| **`C01`** | A | Visual Calm, Theme & Design System (`Ink, Chalk & Paper`) | **7.6 / 10** | 90% | Linear / Things / iA Writer | 20+ native `title=` leaks; raw buttons missing `cursor-pointer`; `SideThreadPopover` z-index paints behind tooltips; Chalk fallback drift; second-class surface mismatches |
| **`C02`** | A | Universal Content Rendering (Markdown, LaTeX, Code & Exhibits) | **7.1 / 10** | 90% | Obsidian / Typora / Jupyter | `InlineRichText` vs Streamdown split breaks Student `--ink` on bold/italic, parses `$x$` inside backticks, drops lists in main student turns, cancels Search `<mark>` on `_` |
| **`C03`** | A | Input Surfaces, Voice Mic, Keyboard & Focus Layers | **6.7 / 10** | 88% | Raycast / Linear / Notion | Stale `"Mod+K · Shift+Tab"` tooltip app-wide; Electron menu hijacks typing keys; modal shortcut leaks; no core conflict check; 10 everyday shortcuts trapped in Dev Mode |
| **`C04`** | B | Home Threshold & Session Launchpad | **6.4 / 10** | 92% | Arc / Perplexity / Claude Desktop | Enter-at-rest abandons staged drops/drawings; missing image preview/annotate & editable Draw on Home; `isFreshWelcome` stale; `AmbientSkyCanvas` Paper bug; `MinimalHome` overlap |
| **`C05`** | B | Unified Navigation, History & Room Loading Choreography | **5.8 / 10** | 90% | VS Code / Linear Desktop | Capture-phase click 8s overlay trap; `goBack`/`goForward` browser desync + zero scroll restore; cold-SSR curtain flash; double-animation overlap; dead `TeleportReturnChip` & dirty guard |
| **`C06`** | B | Left Sidebar, Room Rail, Notebooks & Local Search | **6.8 / 10** | 90% | Notion / Obsidian / Arc | Invisible touchscreen `⋯` on `SessionRow`; cross-room vanishing Notebook trap; Curricula excluded from Notebooks; `NarrowRoomNav` drops plugin rooms; custom theme overwrite |
| **`C07`** | B | Settings Architecture, Knob Honesty & Toggle Integrity | **5.9 / 10** | 94% | VS Code / Raycast / Zed | **`graph.enabled=false` leaks across 10 surfaces**; `embeddings.scopes` ignored at query time & hidden/reset; 22 unresettable non-`inert` Sky sliders; false halation hint |
| **`C08`** | C | Lesson Room & Interactive Assessment Engine | **7.4 / 10** | 85% | Khanmigo / Brilliant / Math Academy | Second-class Free Recall (`0` runs, stale green `AnsweredCard`, no `"Not sure yet"`); **100% cosmetic Confidence Meter** (`79%` real usage wasted); unreachable `ReadingThinkingField` |
| **`C09`** | C | Side Notes, Cite & Cross-App Citation Graph | **7.3 / 10** | 88% | Readwise / Obsidian / MarginNote | Broken `[note:<id>]` citations unconditionally fail; silent dead-link styling; Side Notes invisible to Sky extraction; HTTP 400 context overflow (zero compaction) |
| **`C10`** | C | Practice Room & Retrieval Mechanics (incl. Practice → Sky) | **5.6 / 10** | 92% | Math Academy / Exercism / LeetCode | **6-layer Practice → Add to Sky split-brain contradiction**; banked problem clicks pass `fresh: true` bypassing smart resume; invisible `R0–R5` hint rung; dead `generated-drill` |
| **`C11`** | D | Curriculum Studio & Spatial Path Views (Folio, Syllabus, Discuss) | **7.2 / 10** | 90% | Roadmap.sh / Linear / Miro | `FolioDeskSlip` hides cross-chapter deps; read-only dead Draft full map; write-only `curriculum_revisions` graveyard (zero UI/rollback); Discuss missing SSR tail limit; 11-call inspect thrash |
| **`C12`** | D | Curriculum State Machine, Mastery Ledger & Spaced Repetition | **7.3 / 10** | 82% | Math Academy (FIRe) / FSRS-6 | `bypassed` denominator drift (`"Complete"` at `"4 of 5 solid"`); Spaced Repetition (`4.5/10` standalone): OFF by default, fixed Cepeda ladder, frozen `nowMs`, flat +7d snooze, zero FIRe/FSRS |
| **`C13`** | E | Your Sky Knowledge Graph (Canvas, Notebooks, Maintenance, Consultation) | **6.1 / 10** | 90% | Obsidian Graph / Heptabase / Roam | **Mastery 100% invisible on canvas**; no Tidy Sky / batch dedup; 48 orphan `graph_positions` (29%); `source-deletion.ts` orphan evidence leak; $O(N^2)$ KDE + per-tick `measureText`; no mid-session consult |
| **`C14`** | E | Semantic Search, Vector Engine & Unified Enquiry (`Ctrl+K`) | **5.5 / 10** | 92% | Raycast / Algolia / sqlite-vec | **Broken `Ctrl+K` `loadMore`** (`MAX_ENQUIRY_LIMIT=30`); `scopes` ignored at query time; OpenRouter `dimsHint` lie; 450-vs-400 double-chunk; 800ms timeout→25s blackout; uncalibrated `0.35`; $O(N)$ cache churn |
| **`C15`** | E | Unified File Handling, Study Material Corpus & Blobs | **6.5 / 10** | 90% | NotebookLM / Zotero / Notion | **Browser-only `"Retry indexing"` HTTP 403 bug**; no Rename/Inspect/URL-UI/standalone-relink/`contextMode`; desktop-vs-browser drop divergence & orphan `chat_sources`; unscheduled blob GC |
| **`C16`** | F | Multi-Provider LLM Engine, KV-Caching & Real-Time Streaming | **6.6 / 10** | 84% | Claude Code / Cursor / LiteLLM | AGY ACP single-process blast radius + `48–74%` zero-token steps + dropped cancel usage + un-downscaled warm images; ChatGPT strips `prompt_cache_retention`; Claude Code cold-replays `end_turn`; 2 stuck jobs |
| **`C17`** | F | Prompt Harness, Tool Ergonomics, Subagents & Eval | **7.8 / 10** | 85% | Anthropic / Pi-Agent / Inspect AI | 11 tools bypass 30s timeout; `plan_init`/`probe_done` return `isError: false`; `pi-run.ts` dead `transientRetries` & KV-busting cutoff; `send_to_user` absent outside Lesson; `00-phase-gate` / `40-jobs` drift |
| **`C18`** | F | Context Compaction & Room Memory Handling | **4.8 / 10** | 86% | Claude Code / Codex / Cursor | **Phantom `"tidy room memory"` banner (zero manual UI/API)**; split-brain AGY ACP Room Memory meter; Claude `cliContextWindow` ignored; 7 invariant-loss seams (active `problem` unpinned!); naive `chars/4` |
| **`C19`** | F | Auto-Titler | **5.7 / 10** | 90% | ChatGPT / Claude / Linear | **Architect Turn-1 auto-titler dead** (`deriveCurriculumTitle` locks it); image-only stash corruption + silent abandonment; multi-step `firstReply` truncation; manual rename wastes tokens |
| **`C20`** | G | Plugin Platform (`v1`) & Core 3 Extensions (+ Benched Containment) | **5.9 / 10** | 90% | VS Code / Obsidian / Excalidraw | `drawing-pad` first-stroke `load-draft` race + silent discard + TS error; `rich-code-blocks` kills WASM worker on syntax error + no disk cache; `coding-questions` OFF by default + unsandboxed; **benched `competitive-arena` leaks `process.env` BYOK keys & still ships** |
| **`C21`** | G | Persistence, Performance, Code Architecture & Maintainability | **7.4 / 10** | 93% | Linear / Local-First SQLite Apps | **63-file component import cycle** (178 flat root components); `getChatForView` 2–3× full deserialization on tail/SSR/stats/Discuss; 45 files ≥800 LOC; `plugins/` excluded from `tsc`/CI; untyped `electron/*.cjs`; Windows `killServer` tree leak |
| **`C22`** | G | Desktop Distribution, App Icons, Installer/Uninstaller, Security & Git Public | **4.9 / 10** | 95% | Obsidian / VS Code / Notion Desktop | Windows-only unsigned installer; **no `publish:` block permanently disables `electron-updater`**; uninstaller silently leaves `%APPDATA%` + plaintext `auth.json`; missing `.icns`/Linux/favicon/Tray; missing `THIRD-PARTY.md`; stale `README.md`; `"Chalk & Sky"` 403 strings |
| **`CW`** | All | **The Chalk & Sky Weave (Product Moat Cog)** | **7.7 / 10** | 88% | Category-Defining Craft | Exceptional epistemic soul & inner-loop feel, undermined at cross-cog seams (Practice→Sky, Sky-off leaks, cosmetic Confidence, invisible Sky mastery, dark Spaced Rep, second-class Home/Free-Recall) |

*Aggregate Mean across 22 Independent Cogs: **`6.47 / 10`** (Median: **`6.65 / 10`**) — vs. **`7.7 / 10`** for the Top-Down Weave.*  
That single delta (`7.7` Weave sitting atop a `6.47` Cog Mean, with 7 cogs below `6.0`) quantitatively validates the owner's intuition: **the top-down weave has been carrying under-hardened cogs on its shoulders, and bottom-up SOTA hardening is now the highest-leverage investment in the product.**

---

## 3. Deep Bottom-Up Cog Dossiers (`C01` – `C22`)

---

### Track A — Visual Craft, Design System, Rendering & Input Instruments

#### Cog `C01` — Visual Calm, Theme Engine & Design System (`Ink, Chalk & Paper`)
- **Footprint & Actors:** `app/styles/{tokens,typography,motion,exhibits,classroom}.css`, `src/core/{themes,typography,motion-contract}.ts`, `src/server/theme-boot.ts`, `app/layout.tsx`, `DESIGN.md`, `PRODUCT.md`, `components/ui/{hint,tooltip,button,stable-label}.tsx`, `components/host-dialog.tsx`, `components/menu-shell.tsx`.
- **Explicit & Implicit Cheques:**
  1. *Zero jank, zero layout shift:* Paper ↔ Chalk switches, hover states, buttons, conditional chrome, and text zoom never disturb calm reading (`0.00px` theme shift, zero FOUC/FOUT).
  2. *One soil, one potter:* No second-class surfaces, no native browser `<select>` or raw `title=` tooltips, consistent `cursor-pointer` on enabled triggers, consistent `1.75` icon stroke, portal-and-WCO-safe overlays.
  3. *Ink, Chalk & Paper identity:* Warm daylight Paper default (`#f7f4ec`), evening Chalk (`#1d211f`), OKLCH student `--ink` guaranteed distinct from grading marks (`--tick`, `--miss`, `--caution`), five intentional font voices (`Literata`, `Google Sans`, `Google Sans Flex`, `JetBrains Mono`, `Shantell Sans`).
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Genuine strengths:* Frame-0 SSR boot (`readThemeBoot`) eliminates FOUC/FOUT; Paper↔Chalk prose leading and tracking are strictly identical (`typography.ts:95, 207`); `deriveInk()` enforces `>=40°` OKLCH hue separation from grading colors (`themes.ts:342-353`); zero raw `<select>` elements remain across `app/` and `components/`; global Lucide stroke pinned to `1.75` (`tokens.css:278-281`).
  - *Verified seams:*
    1. **20+ native HTML `title=` attributes** survive across `components/` (`composer-actions.tsx:82` leaking raw LaTeX from `pick.statement`, `attachment-tray.tsx:134,164,177,220`, `session-find.tsx:266,270,274`, `plugin-workbench-surface.tsx:479,531,543,566`, `chat-header.tsx:260`, `activity-dock.tsx:462,543,562,583`, `citation-chip.tsx:81`, `file-path-chip.tsx:45,61`, `chain-table-row.tsx:225,267`, `sky-import-panel.tsx:217,345,446`, `demo-card.tsx:463`, `custom-endpoint-editor.tsx:477`, `model-menu.tsx:100`, `md-blocks.tsx:597`, `malformed-question.tsx:17`, `queued-steers.tsx:28`, `source-folder-tree.tsx:93`), causing unstyled OS hover tooltips that violate `DESIGN.md`.
    2. **Z-index layering inversion on floating `SideThreadPopover` (`side-thread.tsx:548`):** Hardcodes `zIndex: 60` without registering an `InteractionLayer`/`portalRef`; `<Hint>` tooltips portal at `z-50` (`tooltip.tsx:365`) and paint **behind** the popover.
    3. **Non-`HostDialog` overlay drift:** `AssetFocusStage` (`asset-focus-stage.tsx:442-457`) hand-rolls `fixed inset-0 role="dialog"` outside `HostDialog`; `GlobalSearchDialog` overrides `HostDialog` backdrop z-index (`z-[60]`).
    4. **Missing `cursor-pointer` on raw `<button>` elements** (Tailwind v4 defaults `<button>` to `cursor: default` and `tokens.css` sets no base rule): `side-thread.tsx:346,371`, `activity-dock.tsx:533,557`, `citation-chip.tsx:76,92`, `tree-presentation.tsx:54`, `custom-endpoint-editor.tsx:551`.
    5. **Default theme constant drift:** `FACTORY_SETTINGS.appearance.theme = "paper"` (`settings-types.ts:261`), while `DEFAULT_THEME_ID = "default"` (Chalk, `themes.ts:76`) and `tokens.css:35` ship Chalk fallback literals—creating silent Paper-vs-Chalk mismatch for any unbooted/isolated surface (cf. `AmbientSkyCanvas` in `C13`).
    6. **Bespoke SVG stroke variance:** `lh-mark.tsx:12` (`1.55`), `confidence-rail.tsx:105-167` (`1.5–2.5`), `teacher-mark.tsx:119` (`1.8`) sit outside the `1.75` standard (chalk marks intentionally organic, UI marks drifting).
- **SOTA Rating:** **7.6 / 10** · **Confidence:** **90%** *(directly verified in CSS/TS + visual canon)*.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Consider static/AST lint invariants enforcing zero native `title=` on interactive controls, universal pointer cursor affordance, and a single z-index layer registry (`InteractionLayers`) covering tooltips, popovers, dialogs, and stages with zero hardcoded `z-[60]` islands.
  - Ensure unbooted/default CSS fallbacks match the shipped Paper default so isolated embeds, error screens, and canvas bridges cannot silently fall back to Chalk.
- **Architect Accountability Questions:**
  1. How will you guarantee zero z-index inversions between floating popovers, `HostDialog`, `AssetFocusStage`, `<Hint>`, and Electron WCO across all viewport sizes and zoom levels?
  2. Which remaining surfaces violate "no second-class citizens" visually or structurally, and how do we prevent future regressions via automated checks rather than manual sweeps?

---

#### Cog `C02` — Universal Content Rendering Engine (Markdown, LaTeX, Code & Exhibits)
- **Footprint & Actors:** `components/classroom-text.tsx`, `components/inline-math-text.tsx`, `components/md-blocks.tsx`, `components/file-path-chip.tsx`, `components/exhibit-stage.tsx`, `components/platform/asset-focus-stage.tsx`, `components/chalk-wave-veil.tsx`, `components/mermaid-render.ts`, `components/streaming/use-smooth-stream.ts`, `components/artifacts/{demo-card,visual-card,submitted-images}.tsx`, `src/core/artifact-slots.ts`, `lib/{svg-export,svg-image-source}.ts`.
- **Explicit & Implicit Cheques:**
  1. *Markdown & LaTeX everywhere:* Every content surface—teacher prose, student turns, thinking notes, Practice cards, Side-Chat, Sky cards/chains, Curricula Folio/Syllabus/StepSheet/ContextCard, Global Search snippets, Citation Peeks, and Plugins—renders Markdown, KaTeX math, and code cleanly and consistently.
  2. *Zero-CLS Exhibits & Silky Streaming:* Exhibits reserve geometry on frame 0 (`<ExhibitStage>`), expand cleanly in `<AssetFocusStage>`, export standalone SVGs faithfully, and stream prose smoothly without KaTeX/Shiki remount cliffs.
  3. *Voice integrity:* Student prose stays strictly in `--ink`; Teacher prose stays in `--chalk`; inline code stays optically distinct (`--lh-ink-code`).
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Genuine strengths:* `<ExhibitStage>` zero-CLS height bands, `<AssetFocusStage>` unified pan-zoom/export/dark-adapted HTML demo shell, synchronous SSR-safe Pele+Temml Mermaid rendering, and `useSmoothStream` (~26Hz phrase pour with bounded 650ms LaTeX/link holdback) are genuinely near-SOTA.
  - *Verified broken cheques (Root Cause: Two Divergent Parsers — `InlineRichText` vs. `Streamdown` / `HostMarkdown`):*
    1. **Student `--ink` broken on `**bold**` and `*italic*` (`inline-math-text.tsx:169-214`):** `InlineRichText` attaches inline `style={{ color: "var(--lh-ink-strong, inherit)" }}` / `--lh-ink-italic`, which overrides `typography.css:202-207` (`.lh-student :where(strong,b,em,i) { color: inherit }`). Main-board student turns (`chat-transcript.tsx:314`), thinking notes (`thinking-block.tsx:105`), and answered free-text (`answered-card.tsx:424`) snap bold/italic words back to **Teacher black/chalk**.
    2. **Code-vs-math precedence bug (`inline-math-text.tsx:264`):** `splitInlineMath` executes *before* backtick code parsing, so `` `$foo + $bar` `` inside inline code is mangled as KaTeX math instead of literal code.
    3. **Main-board vs. Side-Chat learner rendering split:** Main-board `PathText` (`file-path-chip.tsx:83-98`) only upgrades learner text to block Streamdown on ```` ``` ````, `$$`, or `\[` (`inline-math-text.tsx:62-64`) — rendering bullet lists, numbered lists, headings, and blockquotes as raw unformatted text! Meanwhile `SideThreadBody` (`side-thread.tsx:336`) renders full Streamdown (so lists work and `--ink` holds) **but bypasses `PathText`**, losing file-path chips and tutor citation chips!
    4. **Visual & typographic mismatch between `InlineRichText` and `Streamdown`:** Inline `<code>` is `0.88em` borderless in `InlineRichText` (`inline-math-text.tsx:153`) vs `0.86em` bordered tinted plate in Streamdown (`typography.css:281-294`); KaTeX scales `0.95em` (`inline-math-text.tsx:277`) vs `1.04em` (`typography.css:256`); `#ref-` citation pills are stripped in `variant="inline"` (`classroom-text.tsx:95`).
    5. **Sky & Peek rendering drift:** `sky-idea-panel.tsx:65,255,414` and `chain-table-row.tsx:334` strip `--lh-ink-code` amber syntax tint via `[&_[data-streamdown=inline-code]]:[color:inherit]`; `sky-reference-peek.tsx:267`, `graph-context-card.tsx:43`, and `chat-reference-peek.tsx:308` render multi-line statements as `variant="inline"` (breaking lists/display math/code blocks), whereas `sky-idea-panel.tsx` and `source-reference-peek.tsx` use block mode.
    6. **`variant="static-block"` drops plugin code blocks (`classroom-text.tsx:106-116`):** `HostMarkdown` defaults `allowPluginCodeBlocks = false`, so `SourceReferencePeek` and `PluginQuestionPart` cannot render TikZ/SMILES/ABC fences, unlike `PluginQuestionSlots` and `mountMarkdown`.
    7. **Global Search highlight cancellation bug (`global-search-results.tsx:68-73`):** `HighlightedClassroomText` checks `hasInlineFormatting(seg.value)` — which matches ANY `_`, `*`, `` ` ``, `~~`, or `](` — and drops `<mark>` highlighting for the entire segment. Searching code identifiers with `snake_case` silently loses all match highlights.
    8. **Hidden fenced code language headers (`typography.css:302`):** `[data-streamdown="code-block-header"] { display: none; }` removes language badges on every code block across the app.
- **SOTA Rating:** **7.1 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Industry SOTA (Obsidian, Linear, Typora) converges on **one single AST/tokenization pipeline** (or strict dialect subset of the same parser) with token-priority parity (`code > math > links/citations > emphasis`) and CSS-variable voice inheritance rather than inline `style` color overrides.
  - Examine whether learner messages on the main board and Side-Chat should share one unified renderer combining safe block Markdown + `PathText` chips + strict `--ink` voice preservation.
- **Architect Accountability Questions:**
  1. Why do two distinct Markdown/LaTeX parsers (`InlineRichText` and `Streamdown`) disagree on precedence, KaTeX size, code-plate chrome, citation rendering, and `--ink` inheritance—and what is the canonical contract across every surface?
  2. How should Global Search `<mark>` highlighting compose cleanly with Markdown/LaTeX/code tokens without breaking on underscores or math delimiters?
  3. Should fenced code blocks expose subtle language labels (matching Quiet Study Desk restraint), and should `static-block` honor plugin code blocks uniformly?

---

#### Cog `C03` — Input Surfaces, Voice Mic, Keyboard & Focus Layers
- **Footprint & Actors:** `components/platform/{composer,composer-variants,dictation-transport}.ts(x)`, `components/{voice-mic-control,dictation,keyboard-shortcuts,enter-submits,interaction-layers,popover-dismiss}.ts(x)`, `src/core/keyboard.ts`, `app/api/stt/token/route.ts`, `public/worklets/`, `electron/menu.cjs`.
- **Explicit & Implicit Cheques:**
  1. *Bolted universal composer instrument:* Identical Row-2 geometry `[Left] <flex-1> [Mic ← expands left] [Attach] [Draw] [Send]` across Home, `/chat/new`, Lessons, Practice, Curricula Discuss, Question/Practice Docks, and Side-Chat.
  2. *Honest voice dictation:* Real AudioWorklet RMS meter, Deepgram WebSocket STT scoped per destination, zero text loss on flush timeout, clean `Esc` cancellation.
  3. *Calm SOTA keyboard ergonomics (NOT Vim):* Predictable desktop shortcuts, leaf-first `Esc`, focus restoration, zero surprising hijack of normal typing or modal focus.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Genuine strengths:* `InteractionLayers` leaf-first `Esc` architecture, `VoiceMicControl` destination scoping + Deepgram flush-timeout text retention (`VOICE.mic.flushTimeoutKeep`), and zero-drift leftward mic expansion are thoughtfully built.
  - *Verified broken cheques & seams:*
    1. **False keyboard hint on EVERY model selector in the entire app (`session-controls-popover.tsx:427-432`):** Hardcodes `"Mod+K model · Shift+Tab thinking"`! `Mod+K` actually opens **Global Search**, `Shift+Tab` is browser reverse focus navigation (`isReservedCoreShortcutBinding("shift+tab") === true`), and both `open-model-picker` and `cycle-thinking` are **unbound by default**.
    2. **Electron OS Menu hijacks typing keys (`electron/menu.cjs:45-55`, `electron/main.cjs:514-521`):** Registers `Alt+Left`/`Alt+Right` (Win/Linux) and `Cmd+[`/`Cmd+]` (macOS) as native OS menu accelerators firing *before* renderer `keydown` — bypassing `isTypingSurface(e)` (breaking word navigation / brackets in editors) and ignoring user rebinds in Settings → Keyboard.
    3. **Modal/dialog scope leak on global shortcuts (`keyboard-shortcuts.tsx:118-167`):** Only `toggle-dictation` checks `isInteractionScopeEligible`. Pressing `?`, `Mod+B`, `Mod+K`, `Mod+,`, or `Alt+Left/Right` fires even while another modal/dialog is open (`?` also omits `e.preventDefault()`).
    4. **Silent overwrite on core shortcut rebinds (`settings/keyboard-section.tsx:119-138`):** Unlike plugin shortcuts (which pass through conflict resolution), rebinding a core action to an already-bound core key silently steals/overwrites the earlier binding with zero warning.
    5. **10 everyday non-Vim shortcuts trapped behind Developer Mode (`settings/keyboard-section.tsx:227`):** Ordinary learners cannot bind Dictate (`toggle-dictation`), New Lesson, Open Your Sky, Model Picker, or Companion toggle without turning on Developer Mode.
    6. **`?` Cheat Sheet omits 4 user-bindable actions (`keyboard-shortcuts.tsx:191-214`):** `toggle-companion`, `sessions-search`, `rename-session`, and `toggle-user-thinking` never display even when bound; conversely, `Drawing pad` (`R`, `G`, `0`) is hardcoded inside the host Cheat Sheet (`lines 215-225`) instead of plugin-contributed.
    7. **SSR/macOS shortcut label hydration mismatch risk (`src/core/keyboard.ts:266`):** `IS_MAC` evaluates at module import (`Ctrl+` on SSR vs `⌘` on macOS client).
    8. **Unexpected `Enter` submit when focus drops (`enter-submits.ts:29-50`):** `useEnterSubmits` triggers on bare `Enter` whenever focus isn't in a typing element or button—can surprise non-power users after clicking static prose or dismissing a popover.
    9. **Toolbar height/sizing inconsistency:** `VoiceMicControl` default trigger is `size-9` (`36×36px`, `voice-mic-control.tsx:419`) sitting directly beside `size-10` (`40×40px`) `AttachFilesButton`, `PluginInputInstruments`, and `StudentSendButton`.
    10. **Dead comments & guards:** `keyboard-shortcuts.tsx:11` says `"Tab is DEAD"` (contradicting `keyboard.ts:14`); line 117 keeps a dead `Shift+Tab` guard.
- **SOTA Rating:** **6.7 / 10** · **Confidence:** **88%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Treat keyboard shortcuts as one centralized, conflict-checked, modal-aware registry shared cleanly between renderer, Cheat Sheet, tooltips (dynamic hint lookup, never hardcoded strings!), and Electron native menus (never letting OS menu accelerators preempt active text editors).
  - Keep shortcuts calm and approachable (never Vim-like), while exposing natural learner ergonomics (like Dictate or New Lesson) without requiring Developer Mode.
- **Architect Accountability Questions:**
  1. How should Electron menu accelerators, renderer `keydown`, `InteractionLayers` modal isolation, and `isTypingSurface` coordinate so zero typing keys are ever hijacked and zero shortcuts leak through open modals?
  2. Which shortcuts belong in the core calm desktop set for everyday students vs. optional customization, and how will dynamic tooltip/CheatSheet parity be guaranteed?

---

### Track B — Shell, Entry, Navigation, Organization & Settings

#### Cog `C04` — Home Threshold & Session Launchpad
- **Footprint & Actors:** `app/page.tsx`, `components/home/{home,home-greeting}.tsx`, `components/new-session.tsx`, `components/minimal-home.tsx`, `components/composer-actions.tsx` (`SelectedSkyPicks`), `components/opening-prompt.ts`, `components/platform/start-curriculum.ts`, `components/start-session.ts`, `components/sky/ambient-sky-canvas.tsx`.
- **Explicit & Implicit Cheques:**
  1. *Calm, welcoming front door:* Personalized greeting, resume strip (latest curriculum/lesson + at most 1 revisit cue), subtle ambient Sky starfield backdrop.
  2. *Zero-friction 3-path launch:* `[Curriculum | Lesson | Practice]` mode switch, model selector (`strong` vs `curricula` slot), Home composer, Pick-ideas-from-Sky selector, Mic, File selector, and Draw on Home—all matching in-room first-class quality.
  3. *Zero lost drafts:* Opening prompts, sketches, attachments, and Sky picks hand off cleanly into the newly created room on frame 0.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Verified second-class gaps & broken cheques:*
    1. **Enter-at-rest silently abandons staged drafts (`home.tsx:241-257`):** Pressing `Enter` outside the textarea clicks `[data-pick-back-up]` unless `setupOpen || chainSelectOpen || activePicks.length > 0`. It **ignores `topicRef.current.trim()`, `attachments.hasReadyItems`, and `dictation.active`**—so drag-dropping a PDF/image or finishing a Drawing Pad sketch on Home and hitting `Enter` navigates away and **discards staged work**!
    2. **Home & `/chat/new` attachments are second-class (`home.tsx:491`, `new-session.tsx:591` vs `chat-dock-section.tsx:480-484`):** Neither passes `onPreview` or `onAnnotate` to `<AttachmentDraftProvider>`. Clicking a staged image/sketch on Home does nothing, and no Annotate trigger exists.
    3. **Draw on Home is second-class (`home.tsx:351-363`, `plugins/drawing-pad/src/main.ts:251-278`):** Clicking Done immediately disposes the surface, rasterizes asynchronously to a static PNG `File` (errors logged and silently dropped!), and offers **zero way to click to preview or re-open the vector canvas to edit** (unlike in-room `PluginPendingAttachment`!). Worse: switching Home's mode pill (`teach` ↔ `practice` ↔ `curriculum-architect`) while a `draft:home` entry exists throws `"Drawing session kind changed."` (`plugins/drawing-pad/src/state.ts:96`), and `Mod+Z`/`Mod+Shift+Z` are dead in Home draft mode (`C20`).
    4. **Image/sketch-only opening prompt stash corruption (`opening-prompt.ts:52, 61`):** `readOpeningPromptEntry` checks `entry.text.length > 0`; when a learner launches a session with ONLY a sketch/image (`text === ""`), it falls through and returns the raw JSON string `'{"text":"","attempted":false,"images":[...]}'` as `text`!
    5. **Pick-ideas-from-Sky empty-flash race & bad guard (`home.tsx:464-472`, `use-sky-data.ts:44`, `ambient-sky-canvas.tsx:140`):** (a) Ignores `graph.enabled === false`; (b) checks `!isFreshWelcome` instead of `hasSkyIdeas`, offering an empty picker when a user has chats but 0 Sky stars; (c) Home loads slim `/api/graph/ambient` (`propositions: []`), so opening the picker mounts `ChainTableOverlay` with 0 nodes while `/api/graph` fetches (`<Suspense fallback={null}>`), flashing empty before hydrating; (d) `SelectedSkyPicks` (`composer-actions.tsx:82`) leaks raw LaTeX in a native `title=`.
    6. **`AmbientSkyCanvas` Paper-mode bug & wasted fetches (`ambient-sky-canvas.tsx:100-108`, `use-sky-data.ts:109`):** Omits `resolvedMode` from colors, causing `canvas-draw.ts:77` (`isPaper`) to evaluate `false` on Home even in Paper light mode (wrong dark-mode edge alphas & halos!). Also fetches `/api/graph/ambient` on fresh welcome / `graph.enabled === false` and calls `/api/graph/costs` on `lh:graph-revision` even in ambient mode.
    7. **`MinimalHome` (`graph.rendering === false`) visual overlap & dead fetch (`minimal-home.tsx:96, 106-109, 160`):** Centers `KnowledgeSummary` directly on top of `HomeGreeting` on fresh welcome, floats controls under Home's header, and fetches `/api/graph/costs` repeatedly without rendering `costs`.
    8. **Stale `isFreshWelcome` & clock (`home.tsx:108`, `home-greeting.tsx:26, 152`):** `isFreshWelcome` is frozen to SSR props—deleting the last session from the sidebar leaves Home in a split returning/fresh state. `partOfDay` and relative `"ago"` timestamps never tick on open tabs.
    9. **Keystroke re-render fan-out & plugin mode leak (`home.tsx:96, 505`):** Storing `topic` state at `Home` root re-renders `AmbientSkyCanvas`, `HomeGreeting`, header, and mode switcher on every keystroke; switching to an attachment-disallowing plugin mode hides `AttachmentTray` while keeping staged items and blocking `canSend`.
    10. **Fresh welcome Sky link leak (`home-greeting.tsx:327`):** Renders `"Or seed Your Sky from notes"` → `/knowledge` unconditionally even when `graph.enabled === false`.
- **SOTA Rating:** **6.4 / 10** · **Confidence:** **92%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Make Home and `/chat/new` **strictly first-class** consumers of the exact same attachment preview/annotate, vector-editable Draw, and localized-draft composer contracts as active rooms.
  - Ensure Home reacts cleanly to live SSE state (session count, `graph.enabled`, `graph.rendering`), respects staged drafts before firing shortcut jumps, and eliminates cold-fetch flashes when opening the Sky picker.
- **Architect Accountability Questions:**
  1. Why do Home, `/chat/new`, and active rooms diverge on attachment preview/annotate, Draw editability, and draft state isolation—and how do we collapse them onto one unified launch/composer contract?
  2. How should `AmbientSkyCanvas` and `MinimalHome` behave cleanly across Paper, Chalk, Fresh Welcome, and `graph.enabled === false` with zero wasted fetches and zero layout collisions?

---

#### Cog `C05` — Unified Navigation, History & Room Loading Choreography
- **Footprint & Actors:** `components/platform/{navigation-history,navigation-arrows}.tsx`, `components/{navigation-pending,room-loading-shell,sidebar}.tsx`, `components/room/use-chat-jobs-and-usage.ts`, `app/**/loading.tsx`, `electron/{main,menu,preload}.cjs`.
- **Explicit & Implicit Cheques:**
  1. *Unified desktop-grade navigation:* Predictable Back/Forward (`← →`, `Alt+←/→`, macOS swipe, mouse buttons) with context-aware titles, scroll restoration, deleted-room tombstones, dirty-edit protection, and honest deep links.
  2. *Serene room loading:* Immediate intent registration (`< 16ms`), zero layout flashes, one unified calm loader/curtain handoff—never double-animating or stranding the user under a stuck overlay.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Verified broken cheques & structural defects:*
    1. **Capture-phase click 8-second lockout trap (`navigation-pending.tsx:45-61, 73`):** `document.addEventListener("click", onClick, true)` fires in CAPTURE phase *before* React bubble-phase handlers can call `e.preventDefault()`. Any React-intercepted `<a href>` arms `RoomPendingOverlay`, blanking the entire stage with `"Opening the room…"` for **`8,000ms`** (`ROOM_TRANSITION_STALE_MS`).
    2. **Browser history desync & broken scroll restoration (`navigation-history.tsx:354-359, 414-441`):**
       - `stepHistory` (`goBack`/`goForward`) calls `router.push(target.href)` instead of driving browser history, pushing duplicate entries and desynchronizing native browser Back/Forward from the in-app stack.
       - `stepHistory` **never restores `scrollTop` at all!** Scroll restoration runs *only* in `onPopState` via a single immediate `requestAnimationFrame` (which fires before Next.js async RSC routes mount).
       - `readCurrentScrollTop()` (`lines 142-146`) checks only `[data-transcript-scroll], [data-plugin-view-scroll]` or `window.scrollY`—ignoring Curricula, Settings, and Sky containers.
    3. **Cold-load SSR curtain flash on `/chat/[id]` (`use-chat-jobs-and-usage.ts:59-64`):** Whenever `initialMessagesCount > 0`, `roomCurtain` initializes to `"holding"` even on a cold initial SSR load (no active navigation clock), hiding already-SSR'd prose behind an opaque curtain until hydration + `dockMeasured` + RAF + `180ms` fade (flashing a spinner if hydration > `150ms`).
    4. **Double-animation overlap (`sidebar.tsx:125-145`, `motion.css:334-340`, `file-path-drop-zone.tsx:96`):** `AppShell` triggers `data-lh-route="on"` (`160ms`) and `data-lh-wipe="on"` (`320ms`) *simultaneously* with `RoomArrivalCurtain`'s `180ms` dissolve—stacking two/three competing fade/wipe curves on one navigation.
    5. **Dead engineered primitives:** `<TeleportReturnChip />` (`navigation-arrows.tsx:57-88`) is fed by 6 live callers (`teleportedFrom`) yet **mounted nowhere**; `useNavigationDirtyGuard` (`navigation-history.tsx:537-676`) has **zero callers** and doesn't even guard `navigate()`/`<Link>`/`popstate`!
    6. **Mid-flight loader label swap on `/curricula` redirect:** `/curricula` renders `"Opening your curricula…"` (`app/curricula/loading.tsx`), then server-redirects to `/curricula/[id]`, mounting `<RoomArrivalCurtain label="Opening the curriculum…" />` and visibly swapping text mid-load.
    7. **Draft `/chat/new` pollutes history (`new-session.tsx:558`):** Calls `router.replace(target)` directly instead of `nav.navigate(target, { replace: true })`, stranding `/chat/new` in the in-app history stack.
    8. **Same-pathname clean-URL back gap & error-route clock leak:** Stepping back from `/knowledge?focus=n1` to `/knowledge` fails to close the Sky inspector; `not-found.tsx` / `error.tsx` never call `resetRoomTransitionClock()`; Sky node deletions and cross-tab SSE deletions are never tombstoned.
    9. **Electron History menu drift (`electron/menu.cjs:45-55`):** Menu Back/Forward items never sync `enabled` state with `canGoBack`/`canGoForward`, expose no recent-history submenu, and hijack typing keys (`C03`).
- **SOTA Rating:** **5.8 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Industry SOTA (Next.js App Router + Electron apps like Linear/VS Code) relies on **one single navigation state machine** where intent registration respects `defaultPrevented` (bubble phase or explicit router wrapper), cold SSR renders visible immediately (zero post-SSR opaque curtain), route transitions fire **one** unified opacity transition (not stacked `route` + `wipe` + `curtain`), and scroll restoration waits deterministically for target DOM mount.
  - Decide honestly whether `TeleportReturnChip` and `useNavigationDirtyGuard` belong in the Beta-1 contract—either wire them cleanly or delete the dead scaffolding.
- **Architect Accountability Questions:**
  1. How should in-app history (`NavigationHistoryProvider`) reconcile with browser `window.history` / Next.js App Router so Back/Forward, scroll restoration across every room, clean-URL query pops, and Electron History menus stay 100% synchronized?
  2. What is the single, non-overlapping room-transition choreography from click → pending → arrival → settled across direct SSR loads, client navigations, server redirects (`/curricula`), and 404/error routes?

---

#### Cog `C06` — Left Sidebar, Room Rail, Notebooks & Local Search
- **Footprint & Actors:** `components/{room-rail,sidebar,sidebar-panel,sidebar-virtual}.ts(x)`, `components/sidebar/{sidebar-context,room-rail-connected,sessions-sidebar,sidebar-session-row,sidebar-notebook-tree,sidebar-dialogs,curricula-sidebar-list,use-sidebar-data}.ts(x)`, `src/core/{sidebar-physics,session-folders,source-organization}.ts`.
- **Explicit & Implicit Cheques:**
  1. *Consistent Rail & Responsive Parity:* Calm icon rail with Paper/Chalk light switch, Settings, and room doors across desktop (`>=760px`) and narrow (`<760px`) viewports.
  2. *Silky open/close motion:* Inline push on desktop (`>=960px`), overlay drawer below `960px`, persisted resize width, zero border overhang or text reflow.
  3. *Fast local filtering & rich sidebar QoL:* Search distinct from `Ctrl+K`, rename/delete/export/move, O(viewport) virtualization for large histories.
  4. *Unified Notebooks & Namespaces:* Coherent organization across Lessons, Practice, Curricula, and Sky without trapping or hiding rooms.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Genuine strengths:* Synchronized desktop width-push glide (`300ms`/`240ms`, `contain: layout style paint`), `lastActiveSheetRef` close-glide preservation, persisted resize width, and `WindowedSessionList` (`O(viewport)` DOM past 60 sessions) work smoothly.
  - *Verified broken cheques & seams:*
    1. **Touchscreen accessibility bug (`sidebar-session-row.tsx:197`):** `SessionRow`'s `⋯` button uses `opacity-0 group-hover:opacity-100` **without** `[@media(hover:none)]:opacity-100` and **without** a `44×44px` (`size-11`) coarse tap target (unlike `CurriculumSidebarRow` and `NotebookGroup`). On touch devices, session actions are invisible!
    2. **Cross-room vanishing Notebook trap (`src/core/sidebar-physics.ts:247-250`):** `isFolderEligible` hides any Notebook that has `0` items in the current room and `>0` items in another room. Dropping 1 Practice sitting into a Notebook makes it **vanish** from Lessons (blocking drag-drop into it from Lessons; reachable only via `⋯ → Move to notebook`), and vice versa.
    3. **Namespace silos:** `Curricula` have **zero Notebook/folder support** (nor Markdown export, nor list virtualization), and plugin session modes (e.g., Arena when enabled) are invisible in both Lessons and Practice sheets (`sessions-sidebar.tsx:128-132`). Virtual curriculum groups cannot accept drops or context menus; `"Remove from notebook"` on a curriculum session sends it back to the curriculum group rather than Loose.
    4. **`NarrowRoomNav` (`<760px`) is a second-class citizen (`room-rail-connected.tsx:30-162`):** Substitutes generic Lucide `HomeIcon`/`SunIcon`/`MoonIcon`/`SettingsIcon` for bespoke classroom icons AND **omits `sessionRoomDoors` and `pluginDoors`** completely.
    5. **Custom theme destruction (`sidebar-context.tsx:66`):** Clicking the Paper/Chalk toggle on `RoomRail` hardcodes `theme = dark ? "paper" : "default"`, silently clobbering any selected custom/imported theme without remembering it.
    6. **Left-side search limits & dead padding (`sessions-sidebar.tsx:535-611`, `curricula-sidebar-list.tsx:266`):** Filter-only title/folder/goal match with zero `"Search everywhere (Ctrl+K)"` escape hatch on 0 hits; `<Input className={query ? "pr-8" : "pr-16"}>` reserves 64px for `<kbd>` even though `sessions-search` is unbound (`""`) by default; `focus-steal` hardcoded `240ms` timer (`sessions-sidebar.tsx:346-364`) races the `300ms` open glide and steals focus if the user clicked elsewhere.
    7. **Minor polish & architectural leaks:** `SIDEBAR_AUTOCLOSE = 928` (`sidebar-context.tsx:100`) mismatches `desktopPushMinWidthPx = 960`; `<LessonsList>` stays mounted after first open re-rendering on SSE while hidden; `Home` rail label uses fixed `text-xs` while sibling labels use `var(--lh-ui-meta)` (`room-rail.tsx:287`); `RoomControlsIcon` hardcodes `fill="var(--board-deep)"` inside knobs; overlay scrim hardcodes `bg-black/28` on Paper (`sidebar-panel.tsx:381`); no folder-into-folder drag-drop (though backend supports it), no truncated-title tooltips, dead export `LessonsKindFilter`.
- **SOTA Rating:** **6.8 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Clarify the **mental model of Notebooks vs. Curricula vs. Rooms** so notebooks never mysteriously disappear across rooms, touch devices get first-class action visibility, and the left-side filter offers a 1-click bridge into `Ctrl+K` when local title filtering comes up empty.
  - Preserve the user's last light/dark custom themes on rail toggle rather than destructively resetting to `"default"`/`"paper"`.
- **Architect Accountability Questions:**
  1. What is the single coherent namespace/organization model for Notebooks across Lessons, Practice, Curricula, Sky, and future plugin rooms—and should cross-room notebooks stay visible (e.g., muted/empty or unified) instead of vanishing?
  2. How should `NarrowRoomNav`, `SessionRow` touch affordances, and closed-drawer mounting achieve 100% parity with desktop `RoomRail`?

---

#### Cog `C07` — Settings Architecture, Knob Honesty & Toggle Integrity
- **Footprint & Actors:** `components/settings/**`, `src/core/{settings,settings-types,settings-resolution,settings-sanitize}.ts`, `src/server/settings.ts`, `components/plugin-settings-rows.tsx`, `app/api/settings/**`.
- **Explicit & Implicit Cheques:**
  1. *Restrained, honest knob surface:* Safe defaults up front, full control when asked; every visible knob is truthful, wired end-to-end, and visually legible.
  2. *Toggle promises are kept everywhere:* When a learner turns off Your Sky, a tool (`research`/`demo`/`visual`), semantic search scopes, or a plugin, that feature genuinely stops running, stops mutating data, and stops leaking UI/prompts across the entire app.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Complete 8-Tab Inventory:* `Classroom` (Appearance, Teacher, Curricula, Your Sky [incl. 22 Sky map display sliders + Semantic Search]) + `System` (Rooms & Extensions, Providers, Keyboard, General) — totaling ~75+ user-facing knobs (22 in Sky physics alone!).
  - *Verified Broken Toggle Promises (Smoking Guns):*
    1. **`graph.enabled === false` (Your Sky OFF) leaks across 10 surfaces:**
       1. Home (`app/page.tsx`, `home.tsx:394,465`, `home-greeting.tsx:327`) still mounts `AmbientSkyCanvas`, still shows `"Pick ideas from your sky"`, and still shows `"Or seed Your Sky from notes"` → `/knowledge`.
       2. `/chat/new` (`new-session.tsx:644`) still shows `"Pick ideas from your sky"` & fetches `/api/graph`.
       3. `RoomRail` (`room-rail.tsx:326`) & `NarrowRoomNav` (`room-rail-connected.tsx:114`) still render the `"Sky"` door.
       4. `jump-graph` keyboard shortcut (`keyboard-shortcuts.tsx:143`) still navigates to `/knowledge`.
       5. `/knowledge` (`app/knowledge/page.tsx`, `graph-view.tsx`) renders the full Sky map & Notes Import with zero *"Your Sky is paused"* state.
       6. `POST /api/graph/coverage/extract` & `POST /api/graph/import` never check `extractionEnabled(effective.graph)` — manual extraction & Notes Import still extract stars when Sky is OFF.
       7. `Ctrl+K` Global Search (`enquiry.ts:214-230,316-363`) ignores `graph.enabled` — still shows the `"Your Sky"` tab and returns Sky stars.
       8. `reconcileSkyEvidenceForChat` (`chat-handler.ts:176`, `curriculum-sync.ts:336`) ignores `graph.enabled` — still writes `sky_node_evidence` rows into SQLite!
       9. Settings `Sky map display` (`graph-section.tsx:110`) sets only `opacity-40` without `disabled`/`inert` — all 22 sliders remain clickable!
       10. `src/server/embeddings.ts:378-385,699` checks `embeddingScopes().sky`, NOT `effective.graph.enabled`, so semantic rebuild still embeds Sky stars while Sky is OFF!
    2. **`embeddings.scopes.{sky,curricula,materials}` broken & hidden (`enquiry.ts:253-256`, `embeddings-section.tsx:216,251-263`):** Zero UI toggles exist; toggling "Search by meaning" ON silently resets any `false` scope back to `true`; AND `enquiry.ts` ignores `scopes` completely at query time (still running paid query embeddings against existing vectors in disabled scopes).
    3. **`agent.tools.visual === false` orphans `show_image`:** Drops `teacher/55-images.md` (which also teaches `show_image`), leaving `show_image` mounted in `tools.ts:518,639` with zero prompt guidance.
    4. **`agent.tools.research === false` leaves `Search engine` row undimmed/unlinked** (`agent-section.tsx:466`); `fileAccess.restricted === false` leaves allowed-folder editor undimmed (`agent-section.tsx:443-478`).
    5. **`graph.rendering === false`:** Misleading copy (*"Off shows a simple list of ideas"*, actually shows a 5-stat summary card colliding on Home, `graph-section.tsx:99`), and toggling does not live-update mounted routes.
    6. **Dishonest / stale copy & dead knobs:**
       - `appearance-advanced-typography.tsx:212` falsely claims *"Dark Chalk automatically adds subtle halation relief"* (contradicted by theme-invariant `typography.ts:95,207`).
       - `agent-advanced-drawer.tsx:167-213` exposes `cheap`/`vision` `cacheRetention`, yet `corpus-compiler.ts:134` and `corpus-vision.ts:6` hardcode `"none"`.
       - `GraphRenderAdvancedControls` (22 sliders) bypasses `notifySettingsSaved` (never shows `"Saved"`) and has **zero `"Reset to defaults"`** button.
       - `your-sky-disable-dialog.tsx:50` typo: `"remove individual stars individually."`; `embeddings-section.tsx:167` says `"0 stars indexed"` despite indexing stars + curriculum units + study materials.
       - **Unexposed live schema knobs:** `agent.materials.autoVisionMaxPages` (default 30, actively read!), `agent.models` (7 per-role overrides), `agent.personaId` (`@deprecated` yet actively read!), legacy `agent.graphTools.enabled` (stuck `false` until Sky toggled off→on), and 100% dead `appearance.sessionNameSerif`.
- **SOTA Rating:** **5.9 / 10** · **Confidence:** **94%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Ruthlessly audit **knob count vs. learner value**: does a student really need 22 force-directed graph physics sliders (or should deep physics live behind Developer Mode or a collapsed Diagnostics section, while `autoVisionMaxPages` or Semantic Search scope toggles earn honest visibility)?
  - Define one explicit, testable **Feature-Flag Contract** for every toggle (`graph.enabled`, `graph.rendering`, `embeddings.*`, `agent.tools.*`, `curricula.spacedRevisits`, `plugins.*`) enforced by an automated cross-surface matrix test so zero leaks survive.
- **Architect Accountability Questions:**
  1. For EVERY knob currently in `settings-types.ts` (both exposed and hidden): should it stay top-level, move to Advanced/Dev Mode, become honestly exposed, or be deleted?
  2. What is the exact intended contract when `graph.enabled === false` ("Pause new charting while keeping existing Sky readable" vs. "Fully hide and disable Your Sky everywhere")—and how will all 10 surfaces honor that single definition consistently?

---

### Track C — Core Inner-Loop Classroom (Lesson, Side Notes & Practice)

#### Cog `C08` — Lesson Room & Interactive Assessment Engine
- **Footprint & Actors:** `app/chat/[id]/page.tsx`, `components/chat.tsx`, `components/chat-transcript.tsx`, `components/room/{use-chat-room-model,chat-header,chat-dock-section,chat-transcript-section,session-model,lesson-closure-card}.ts(x)`, `components/{question-dock,question-dock-footer,question-note-input,dock-overlay,dock-morph,answered-card,fold,board-activity-row,confidence-rail,reading-thinking,plugin-question-dock,plugin-problem-dock}.ts(x)`, `components/platform/transcript-viewport-controller.tsx`, `src/core/{transcript-viewport,board-physics,turn-timeline,question-core}.ts`.
- **Explicit & Implicit Cheques:**
  1. *Zero-jank structured classroom:* Single-owner 16×5 viewport FSM, zero-CLS exhibits, WAAPI dock morph, `"One Sheet, One Place"` verdict landing, 2-law fold disclosure, seamless CodeMirror re-parenting (`coding_question`/`coding_problem`), calm `LessonClosureCard`.
  2. *Metacognitive & multimodal learner expression:* **Confidence Meter** (`ChalkConfidenceScale`), **Add a note to your thinking** (text + voice + images + sketches), and first-class **Free Recall (`explain`/`recall`)** alongside **Quiz (`quiz`/`probe`)**.
  3. *Add to Sky:* Transparent token-progress pill (`SkySyncPill`) with auto-threshold charting, manual flush, spotlight link, and clean deletion cascade.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Genuine strengths:* `TranscriptViewportController`, append-only `buildTurnTimeline`, `<BoardActivityRow>` (`0.00px` parity), WAAPI `dock-morph`, imperative CodeMirror re-parenting, and Lesson → Sky extraction pipeline (SHA-256 coverage watermarks + atomic delete cascade) are high-craft engineering.
  - *Empirical usage truth (`smoke-data/`, 26 real sittings):*
    - Learners used **Confidence Meter on `95 / 120` quizzes (`79%`!)** (`100%`: 62, `90%`: 16, `70%`: 9, `50%`: 3, `30%`: 5) and **"Add a note to your thinking" on `49 / 120` quizzes (`41%`!)**, plus **`54` visual images/sketches**.
    - Conversely: **`0` Free Recall (`explain`/`recall`) calls** and **`0` `coding_problem` calls** (5 `coding_question`) occurred across all 26 sessions!
  - *Verified broken cheques & second-class seams:*
    1. **Confidence Meter is 100% cosmetic outside LLM text (`confidence-rail.tsx`, `question-core.ts:401,790`):** Zero deterministic code anywhere reads `confidence`—NOT `curriculum-mastery.ts`, NOT `curriculum-revisit.ts`, NOT `sky-evidence-sync.ts`, NOT any calibration tracker (despite `question-core.ts:401` promising *"later calibration splits"*). Moreover, the untouched default sits at stop `2` (`50%`), making "didn't touch the slider" **indistinguishable from deliberate 50% uncertainty**, and confidence is absent on `explain`/`recall`, `coding_question`, and Practice `problem`.
    2. **Free Recall (`explain`/`recall`) is demonstrably second-class:**
       - `AnsweredCard` (`answered-card.tsx:318-323`) never reads the subsequent `record_explanation_grade` verdict—permanently rendering a green-tinted `"Compare with the key"` badge even when the teacher graded **`passed: false`**! Collapsed `Fold` (`:125`) shows no pass/gap mark either.
       - **No `"Not sure yet"` button** (`question-dock-footer.tsx:167` gates it strictly to `kind === "quiz"`), forcing blanked-out learners to type `"I don't know"` manually—even though `curriculum-mastery.ts:378` has dead code checking `details?.dontKnow === true` for `explain`!
       - **No Confidence Meter** on `explain`/`recall`; **no grading tool** for probing `recall`; global all-or-nothing toggle prevents mixing MCQ discrimination with free-recall synthesis in one lesson.
    3. **Half-retired `"Add a note to your thinking"` split (`dock-overlay.tsx:735`):** `ReadingThinkingField` (`thinkingWhileReading`) is still wired through input events, prompts (`20-question-tools.md:10`), Side-Chat, Markdown export, and `AnsweredCard`, **yet `dock-overlay.tsx:735` hides it unless `readingThinking.trim().length > 0 || dictation?.active`**, making it completely unreachable for fresh keyboard/mouse checks! Meanwhile `coding_question` compaction (`compaction.ts:512-523`) drops `readingThinking`, and sketch visual content vanishes past compaction cuts.
    4. **Transcript pagination & search gaps:** Loading earlier messages past `SSR_TAIL_LIMIT = 20` is manual click-only (`Show earlier messages`); `Ctrl+F` (`SessionFind`) cannot find matches in unloaded earlier pages; `Lesson` Sky extraction (`coverage.ts:52-60`) ignores Side Notes and learner sketches.
    5. **Giant prop/file surface (`use-chat-room-model.ts` 956 LOC, `ChatProps` 47 props, `session-model.ts` 987 LOC, `chat.tsx` 940 LOC, `chat-transcript.tsx` 944 LOC, `dock-overlay.tsx` 917 LOC):** Every inner-loop file sits right against the 1,000-line ceiling, creating fragile maintenance coupling.
- **SOTA Rating:** **7.4 / 10** · **Confidence:** **85%** *(high on MCQ/transcript; low live exposure on Free Recall & `coding_question`)*.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Since learners actively engage with Confidence (`79%`) and Thinking Notes (`41%`), make those signals **epistemically honest and load-bearing**: distinguish untouched vs. chosen confidence, feed hypercorrection (high-confidence miss) into mastery/revisit telemetry, and retire or honestly restore `ReadingThinkingField` so prompts and UI never disagree.
  - Elevate Free Recall (`explain`/`recall`) to true 1st-class parity with MCQ (`record_explanation_grade` verdict reflection on `AnsweredCard`/`Fold`, `"Not sure yet"`, confidence rail, live eval coverage).
- **Architect Accountability Questions:**
  1. Should Free Recall remain a global binary switch or become first-class alongside MCQ—and how will `AnsweredCard`, `Fold`, `"Not sure yet"`, and probing `recall` reach full parity?
  2. What deterministic value (if any) should Confidence furnish across mastery, spacing, and calibration—and how do we separate "unrated" from "50%" without adding friction?
  3. Should `ReadingThinkingField` (`thinkingWhileReading`) be fully removed or cleanly surfaced?

---

#### Cog `C09` — Side Notes, Cite & Cross-App Citation Graph
- **Footprint & Actors:** `components/{side-thread,selection-toolbar,citation-chip,citation-comment-editor,citation-comment-popover,md-blocks}.tsx`, `components/room/use-chat-citations-and-side-thread.ts`, `components/platform/{markdown-reference-context,sky-reference-peek,chat-reference-peek,source-reference-peek}.tsx`, `src/core/{side-chat-anchor,remark-citations}.ts`, `src/server/{side-chat,side-chat-grounding}.ts`, `src/agent/side-chat.ts`.
- **Explicit & Implicit Cheques:**
  1. *Spoiler-sealed margin dialogue:* Highlight any passage to `Cite` into your reply or `Ask` a margin helper without derailing the lesson, leaking open answers/solutions, or mutating React DOM (`CSS.highlights`).
  2. *Live, clickable cross-app citations:* `[sky:<id>]`, `[chat:<id>#msg]`, `[source:<id>#pN]`, and `[note:<id>]` resolve human labels, survive accidental model backticking, and open calm non-navigating Peek lenses.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical usage:* `23` side threads (`128` side messages) in `smoke-data/`; Dec 29 v13 Lesson `chat_my856ul0` still produced `3` backticked citations (confirming minted inline-code unwrapping is actively load-bearing).
  - *Genuine strengths:* Zero-DOM-mutation `CSS.highlights`, deterministic spoiler sealing (`buildSideAnchorBlockText`, `stripFutureOpenMarkers`), `<10ms` local FTS5 grounding (`side-chat-grounding.ts`), minted opaque-ID citation unwrapping, and neighbor-walkable `SkyReferencePeek` are genuinely distinctive craft.
  - *Verified broken cheques & seams:*
    1. **Broken `[note:<id>]` citation kind (`remark-citations.ts`, `md-blocks.tsx:487,589`, `markdown-reference-context.tsx:167-172`):** Parses `[note:...]`, renders a `StickyNoteIcon` button with tooltip `"Preview note"`, and on click **unconditionally fails with `"This study note isn't available in this view."`** (Study Notes are not shipped in Beta-1!).
    2. **Silent dead-link degradation (`md-blocks.tsx:549-556`, `markdown-reference-context.tsx`):** When a cited star, source, or chat has been deleted (404), `MarkdownLink` silently falls back to generic active `--ink` pills (`Sky`, `Lesson`, `Source`) with zero visual cue that the target is gone until the learner clicks and hits an error inside the Peek.
    3. **Side-Chat hard-fails with HTTP 400 on context overflow (`src/server/side-chat.ts:249-251`):** Zero compaction or graceful history windowing exists for long lessons or long side threads—the learner simply hits a wall.
    4. **Side Notes are invisible to Sky extraction (`src/core/coverage.ts:52-60`):** `messageViewLines()` ignores `side-question` markers and `chat.sideChats`; genuine insights developed in margin discussions can never chart into Your Sky unless restated by the main assistant.
    5. **Cross-segment quote rejection (`side-chat.ts:171-180`):** Quoting a passage from an earlier teaching segment inside an active side thread returns HTTP 400 (`"The quoted source is not in this teaching segment"`).
    6. **`SideThreadPopover` z-index bug & `PathText` gap:** Floating popover at `zIndex: 60` paints over `z-50` `<Hint>` tooltips (`C01`); Side-Chat learner turns bypass `PathText`, losing file-path and citation chips (`C02`); `CSS.highlights` silently drop when passages live in unloaded pagination pages or shift across re-renders.
- **SOTA Rating:** **7.3 / 10** · **Confidence:** **88%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Never render active clickable affordances for unshipped features (`[note:<id>]`), and distinguish deleted/missing citation targets gracefully before click.
  - Give Side-Chat graceful context-window budgeting (summary/sliding tail fallback instead of a hard HTTP 400 brick wall) and consider whether Side Notes should participate in Sky extraction or remain explicitly bounded with honest UX copy.
- **Architect Accountability Questions:**
  1. How should Side-Chat handle lessons exceeding the side model's context window without breaking spoiler seals or KV-cache stability?
  2. How should deleted/broken `[sky:]`, `[chat:]`, `[source:]` citations render visually, and should `[note:]` syntax be gated off until Study Notes exist?
  3. Should Side Notes feed Sky extraction—or stay margin-only by explicit design?

---

#### Cog `C10` — Practice Room & Retrieval Mechanics (Including `Practice → Add to Sky`)
- **Footprint & Actors:** `components/{practice-dock,practice-cards,sky-sync-pill,delete-session-dialog}.tsx`, `components/curricula/practice-agenda-panel.tsx`, `components/room/chat-header.tsx`, `src/agent/tools/practice.ts`, `src/core/{practice-problems,session-modes,coverage,source-organization}.ts`, `src/server/{curricula,curriculum-sync,sky-evidence-sync}.ts`, `app/api/graph/coverage/extract/route.ts`, `components/sky/chain-table-body.tsx`.
- **Explicit & Implicit Cheques:**
  1. *Honest cold-retrieval training:* Problem posed on board with sealed `modelSolution`, progressive hint ladder (`R0–R5`), live Curriculum Step Agenda, honest `ConcludeCard` verdict + verbatim solution reveal, clean `EndOfSittingCard` handoff.
  2. *Smart banked-problem focus:* Clicking a banked problem in StepSheet or PracticeAgenda launches or resumes focused practice cleanly.
  3. *Explicit `Practice → Add to Sky` contract:* Practice's TopBar mounts `<SkySyncPill>` promising *"Practice sittings add stars only when you ask. Chart breakthroughs from this sitting into your Sky anytime."*
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Genuine strengths:* `ProblemCard` + `IntersectionObserver` slim sticky dock + verbatim committed `modelSolution` + `PracticeGate` + `PracticeAgendaPanel` + curriculum-aware `EndOfSittingCard` (`CS-WS3`) work crisply on v13 (verified in Dec 29 Weighing Unit 2 `chat_my86urjk`).
  - *Verified P0 Broken Cheque — The 6-Layer `Practice → Add to Sky` Split-Brain Contradiction:*
    1. **TopBar & API explicitly promise and run extraction:** `ChatHeader` (`chat-header.tsx:474`) mounts `<SkySyncPill>`, `SkySyncPill` (`sky-sync-pill.tsx:79,346-355`) explicitly advertises manual charting for Practice, and `POST /api/graph/coverage/extract` (`route.ts:9,40`) explicitly permits `practice` and writes stars/chains into SQLite!
    2. **Mode capability flag disagrees (`src/core/session-modes.ts:74`):** `BUILTIN_SESSION_MODES.practice.writesToSky = false`. Auto-extraction stays off as intended, **but every other consumer treats `writesToSky === false` as "Practice can NEVER produce Sky stars!"**
    3. **Sky's own Chain Table & Source Directory HIDE Practice-born stars (`source-organization.ts:40`, `chain-table-body.tsx:114-130`):** Filters out every source where `!sessionModeWritesToSky(s.chatKind)` and strips every reasoning chain whose conclusion came from a Practice chat! After clicking *"Chart stars now"* and *"View in Sky"*, Sky hides the charted Practice chains!
    4. **Extractor is blind to Practice's actual content (`src/core/coverage.ts:52-60`):** `messageViewLines()` reads **ONLY** `assistant` prose blocks—ignoring `problem.statement`, `problem.modelSolution`, `practice-thinking`, and full `conclude.verdict`! Crisp Practice sittings compute `uncoveredTokens === 0` (disabling `"Chart stars now"` or silently returning `{ started: false }`), or extract coaching banter detached from the problem and solution!
    5. **Broken deletion cascade & dishonest copy (`delete-session-dialog.tsx:85,154,258` vs `curricula.ts:835-845`):** `DeleteSessionDialog` hides `"Also remove stars from Your Sky"`, forces `mode="preserve-graph"`, and tells the learner *"Your Sky is untouched"* — stranding Practice-born stars permanently (while `getCurriculumDeletionImpact` DOES count them, and SQLite cascade DOES delete Practice's `sky_node_evidence` rows!).
    6. **Sidebar context menu omits `<CoverageMenuBlock>` for Practice (`sidebar-dialogs.tsx:161-166`).**
  - *Additional Practice Room Seams:*
    1. **Smart Resume bypassed on EVERY banked problem click (`curriculum-step-sheet.tsx:737`, `practice-agenda-panel.tsx:90`):** Both hardcode `{ problemId: p.id, fresh: true }`, completely bypassing the `problemId` smart-resume logic implemented in `findResumableUnitSession` (`curriculum-watermarks.ts:346-352`) and spawning a fresh duplicate Practice chat on every click!
    2. **Invisible `R0–R5` hint ladder:** Purely prompt-governed with zero deterministic UI cue showing current hint rung or warning that requesting a nudge forfeits an `R0` clean solve (especially punitive in Skip Challenge, where one `R1` nudge fails the entire test-out!).
    3. **Dead `origin: "generated-drill"` (`contracts/curriculum.ts:87`, `db.ts:553`):** Ad-hoc Practice problems generated by the tutor are never banked; only `"banked"` rows are ever written.
    4. **Zero confidence collection** on Practice attempts/concludes.
- **SOTA Rating:** **5.6 / 10** *(inner Practice UX ~7.8; dragged sharply down by the 6-layer Practice → Sky contradiction & smart-resume bypass)* · **Confidence:** **92%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Separate **automatic extraction policy** (`autoExtractsToSky: boolean`) from **Sky-write capability** (`canWriteToSky: boolean`) so Lesson (`auto: true, can: true`) and Practice (`auto: false, can: true` — OR honestly remove Practice → Sky entirely if product philosophy forbids it, never half-both!). If Practice → Sky stays, `coverage.ts` must serialize `problem.statement`, `modelSolution`, learner `practice-thinking`, and `conclude.verdict` honestly, and Sky Index + Deletion must treat Practice-born stars as first-class.
  - Surface calm, non-gamified rung awareness (especially when a nudge forfeits cold credit or Skip Challenge eligibility).
- **Architect Accountability Questions:**
  1. Should Practice legitimately chart breakthroughs to Sky (fixing all 6 layers: `canWriteToSky`, `coverage.ts` problem/solution extraction, `ChainTable`, `DeleteSessionDialog`, Sidebar menu) OR should Practice strictly update `sky_node_evidence` only (retiring Practice's `SkySyncPill` and `/extract` allowance)? Own one crystal-clear, contradiction-free contract!
  2. Why do both `StepSheet` and `PracticeAgendaPanel` pass `fresh: true` on banked problem clicks, and what is the intended resume vs. fresh-sitting UX?
  3. How should `R0–R5` rung state be made transparent to the learner without turning Practice into a video-game health bar?

---

### Track D — Outer-Loop Pedagogy (Curricula, State Machine & Spaced Repetition)

#### Cog `C11` — Curriculum Studio & Spatial Path Views (Folio, Syllabus, Path, Discuss, Revisions)
- **Footprint & Actors:** `app/curricula/**`, `components/curricula/{curriculum-studio,curriculum-top-bar,curriculum-atlas,curriculum-atlas-primitives,folio-connectors,curriculum-mobile-accordion,curriculum-draft-studio,curriculum-shaping-outline,curriculum-patch-banner,curriculum-step-sheet,curriculum-step-sidebar,curriculum-context-card}.tsx`, `src/core/curriculum-layout.ts`, `src/server/{curricula,curricula-context,curriculum-delta}.ts`, `app/api/curricula/**`.
- **Explicit & Implicit Cheques:**
  1. *True DAG clarity in two views:* **Folio** (visual spatial roadmap with single elevated `FolioDeskSlip`, transitive-reduced Bezier connectors, hover lineage) and **Syllabus** (compact scan-first Oxford TOC), seamlessly toggleable.
  2. *Safe iterative Path authoring & Discuss:* Centered-then-Split Draft Studio, full-map preview before activation, Ghost Patch diff preview, persistent `curriculum_revisions` history, live delta-synced Discuss room (`?tab=discuss`).
  3. *Complete Step Inspection (`StepSheet`):* Live objectives, misconceptions, clickable banked problems, walkable `Builds on`/`Unlocks`, Sky stars, and Past Sittings tallies.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Genuine strengths:* Pure deterministic `computeCurriculumFolioLayout` with transitive reduction & ego-graph lineage, `"One Desk Slip"` focus hierarchy, Ghost Patch with Jaccard objective reconciliation (`>= 0.65`), live reactive `UnitRoomSnapshot` (`CS-WS2`), and KV-cache-safe `curriculum-delta` watermarks are legitimately original engineering.
  - *Empirical truth (`smoke-data/` Dec 29 v13):* `curr_my7pqimz_22de42ec` (*Dynamic Programming*, 12 units) achieved **`47/47` corpus-bound problems** with `0` blank labels — **yet** in `chat_my7pqimy_2db5bb6a` (73 msgs), updating all 12 units forced the Architect to call **`curriculum_inspect` 11 times sequentially in ONE turn (`seq 48–68`, burning `345,267` `cacheReadTokens`)**, and at `seq 36` the Architect erred attempting `curriculum_propose_draft` on an already-active curriculum!
  - *Verified broken cheques & seams:*
    1. **Cross-chapter DAG edges vanish on the focal card (`folio-connectors.tsx:46-70`, `curriculum-atlas-primitives.tsx:664-777, 860-877`):** `FolioChapterConnectors` drops all inter-chapter edges; cross-chapter dependencies appear ONLY as tiny hover chips (capped at `.slice(0, 2)`) on secondary `FolioStepCard`s, and **`FolioDeskSlip` (the single most prominent step on screen!) NEVER renders `crossChapterPrereqs` or `crossChapterUnlocks` at all**.
    2. **Root parallel tier drops `"Take in any order"` (`curriculum-atlas.tsx:148`):** Gated on `tIdx > 0 && tier.isParallel`, so chapters starting with parallel root steps omit the cue. `folio-connectors.tsx:177` silently drops edges where `y2 <= y1 + 2`.
    3. **Syllabus erases DAG topology (`curriculum-mobile-accordion.tsx:272, 287, 366`):** Flattens tiers with zero parallel indicator, zero cross-chapter chips, stripped chapter summaries, truncated step titles, and zero filter/search bar ("show gaps / due revisits / unstarted").
    4. **Draft `View full map` is completely non-clickable (`curriculum-draft-studio.tsx:314-339`):** Passes `readOnly selectedUnitId={null} onSelectUnit={() => {}}` — learners reviewing a newly drafted 12-unit path before clicking *Begin this path* **cannot inspect ANY step's objectives, summary, or banked problems**!
    5. **Write-only `curriculum_revisions` graveyard (`store/curricula.ts:595,732`, `app/api/curricula/[id]/revisions/route.ts`):** Full JSON structural snapshots are persisted on activation and every patch with a working `GET` API, **yet zero UI renders revision history and zero rollback/undo API or button exists anywhere**.
    6. **Discuss bypasses `SSR_TAIL_LIMIT` (`app/curricula/[id]/page.tsx:50-54`):** Ships 100% of `architectChat.messages` eagerly (`initialHasMore: false`), causing unbounded SSR/hydration payloads on multi-month curricula (contrast `app/chat/[id]/page.tsx`'s `SSR_TAIL_LIMIT = 20`); switching `?tab=discuss` also refetches lazily without sharing clean tail state.
    7. **Orphaned & dead contracts:** `curriculum_units.learner_notes` has complete DB, `PATCH` API, delta-hash, handover, and prompt injection plumbing with **zero UI**; `CurriculumStatus = "archived"` (`contracts/curriculum.ts:6`) is declared but never settable or rendered; `nowMs` is frozen at mount (`useState(() => Date.now())` across Atlas/Syllabus/Studio/StepSheet), so overdue/due-today badges go stale on long-open tabs.
    8. **Zero direct manual step/objective editing:** Every minor typo or rewording in a curriculum step forces an LLM Architect round-trip and patch cycle.
- **SOTA Rating:** **7.2 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Make Draft full-map inspection interactive (read-only StepSheet!), expose cross-chapter lineage cleanly on `FolioDeskSlip` and Syllabus, add a minimal Revision History / Undo-last-patch safety net using the already-stored `curriculum_revisions` table, and apply the same `SSR_TAIL_LIMIT` pagination contract to Discuss as Lesson/Practice.
  - Pair with `C17` so `curriculum_inspect` supports batch/full-curriculum inspection in 1 hop instead of 11 sequential calls.
- **Architect Accountability Questions:**
  1. How will Folio and Syllabus communicate cross-chapter prerequisites/unlocks cleanly (especially on `FolioDeskSlip` and dense 20–40 unit curricula) without turning into SVG spaghetti?
  2. What is the honest fate of `curriculum_revisions` (expose diff + rollback vs. keep internal), `learnerNotes` (wire UI vs. delete dead plumbing), and `"archived"` status?
  3. How will Discuss achieve parity with Lesson/Practice on SSR tail pagination and tab-switch latency?

---

#### Cog `C12` — Curriculum State Machine, Mastery Ledger & Spaced Repetition
- **Footprint & Actors:** `src/core/{curriculum-dag,curriculum-mastery,curriculum-revisit,curriculum-watermarks,unit-room-projection}.ts`, `src/server/{curriculum-sync,curriculum-lesson-evidence,curricula}.ts`, `src/agent/tools/curriculum-skip.ts`, `src/store/{curricula,curriculum-problems}.ts`.
- **Explicit & Implicit Cheques:**
  1. *Tamper-resistant epistemic mastery:* Cold-retrieval Practice or zero-hint Skip Challenge strictly gates `solid`/`skipped_verified` (Lesson checks never inflate mastery); delete-safe commutative folding; durable `resetAtMs`/`skipValidAfterMs`/`manualStatusFloor` watermarks.
  2. *Numerically consistent statuses everywhere:* `not_started | in_progress | partial | explored | solid | skipped_verified | bypassed` + orthogonal revisit cues match 100% across Home, Sidebar, TopBar, Chapter headers, StepSheet, and Room banners.
  3. *Science-backed Spaced Repetition:* Cepeda-spaced revisits + backward structural remediation surfaced calmly across Home, Sidebar, Folio, Syllabus, StepSheet, and Practice.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Genuine strengths:* `foldUnitMasteryState` (pure commutative reducer), `resolveUnitRoomLifecycle` (14-cell matrix), `resetAtMs`/`skipValidAfterMs` watermarks, and server-gated `skip_challenge_passed` are among the strongest state-machine engineering in the repo (**~8.8/10** on their own).
  - *Empirical blind spot (`smoke-data/`):* Across all `86` units in `6` curricula, **`0` `skip_challenge` sessions** and **`0` active `revisit_flagged_reason` rows** have ever been run live (`spacedRevisits` is `false` in `settings.json`); `2` Weighing units have `revisit_due_at` timestamps (`2026-12-31`, `2027-01-01`) set on Dec 28–29 but not yet crossed.
  - *Verified broken cheques & SOTA gaps:*
    1. **Headline Count Contradiction on `bypassed` Units (`curriculum-layout.ts:435-439`, `curriculum-sync.ts:62` vs `curriculum-studio.tsx:669-670`, `store/curricula.ts:324`):** Chapter headers and `reconcileCurriculumCompletion` **exclude** `bypassed` units from the trackable denominator, while TopBar, Sidebar, and Home **include** `bypassed` in `totalUnits` (`units.length`)! A 5-unit curriculum with 4 `solid` + 1 `bypassed` literally flips to `"Complete"` while displaying **`"4 of 5 solid"`** on Home, Sidebar, and TopBar!
    2. **Spaced Repetition is embryonic and ships dark (`4.5 / 10` standalone):**
       - Ships **`curricula.spacedRevisits = false`** by default (`settings-types.ts:286`) — hidden unless discovered in Settings → Curricula.
       - Fixed 4-rung Cepeda ladder `[3, 10, 28, 75]` days (`curriculum-revisit.ts:10`) ignores item difficulty, individual forgetting curve, response latency, hint rung granularity (`R1` vs `R4` both get flat `+2d`), and Confidence calibration.
       - **Zero FIRe (Fractional Implicit Repetition):** Solving/mastering advanced dependent units never credits/extends prerequisite revisit timers in the DAG (huge SOTA gap for DAG curricula compared to Math Academy).
       - **Zero FSRS/HLR integration** (ironically, benched `plugins/flashcards` already ships `ts-fsrs@5.3.1` completely disconnected from Curricula!).
       - Frozen `nowMs` on mount (stale overdue badges across midnight); hardcoded flat `+7d` snooze (`curricula.ts:792`); 1-hop structural remediation only (`curriculum-sync.ts:276-290`, never flags transitive root prerequisites); no cross-curriculum "Today's Reviews" view (Home caps at 1 revisit cue across all curricula).
    3. **Unprotected manual API overrides (`app/api/curricula/[id]/units/[unitId]/route.ts`):** `PATCH` accepts direct `status`/`objectives` edits, yet only `manualStatusFloor: "explored"` survives subsequent turn folding—any other manual API override silently reverts on the next turn.
    4. **Binary mastery plane & dead `dontKnow` check:** Objectives are coarse ternary (`unassessed | gap | demonstrated`) with no probabilistic mastery/decay; `curriculum-mastery.ts:378` checks dead `details?.dontKnow === true` for `explain` (`C08`).
- **SOTA Rating:** **7.3 / 10** *(State machine ~8.8; Spaced Repetition ~4.5)* · **Confidence:** **82%** *(bounded by `0` live Skip Challenge & `0` live timed Revisit runs in `data-smoke`)*.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Unify the `bypassed` denominator into ONE pure projection helper consumed by Home, Sidebar, TopBar, Chapter headers, and completion logic.
  - Rethink Spaced Repetition from first principles: decide whether Beta-1 should ship a calibrated **FSRS-lite + DAG FIRe** (implicit credit propagation along prerequisite edges) turned ON thoughtfully with calm non-nagging UX, or explicitly scope Cepeda v1 honestly with live clock ticks and proportional snooze.
- **Architect Accountability Questions:**
  1. How will `bypassed` units be counted and displayed identically across every single summary surface (Home, Sidebar, TopBar, Chapter header, Completion state)?
  2. Why does `curricula.spacedRevisits` default to `false`—and what makes Spaced Repetition worthy of being an honest, calm, default-ON (or cleanly opt-in) SOTA engine (FIRe? FSRS? transitive structural remediation? hint-rung sensitivity? Confidence hypercorrection)?
  3. How will Skip Challenge (pass, partial-fail, abort, dismiss) and Revisit workflows be empirically stress-tested given `0` live runs exist in `smoke-data/` today?

---

### Track E — Personal Knowledge Graph, Unified Materials & Semantic Retrieval

#### Cog `C13` — Your Sky Knowledge Graph (Canvas, Notebooks, Deduplicacy, Honesty & Consultation)
- **Footprint & Actors:** `app/knowledge/**`, `components/{graph-view,chain-table,sky-sync-pill,delete-node-dialog,notes-import,source-folder-tree}.tsx`, `components/sky/{graph-canvas-renderer,canvas-draw,canvas-layout,canvas-camera,canvas-labels,canvas-types,use-sky-canvas-lifecycle,use-sky-data,sky-header,sky-command-bar,sky-idea-panel,sky-merge-dialog,sky-import-panel,chain-table-body,chain-table-row,graph-folder-filter,ambient-sky-canvas}.ts(x)`, `src/core/{graph,layout,layout-settle,graph-merge,graph-deletion,proposition-candidates,sky-evidence-attribution}.ts`, `src/store/{graph,sky-evidence}.ts`, `src/server/{graph,source-deletion,sky-evidence-sync,source-organization}.ts`, `src/agent/subagents/{extraction,extraction-stages}.ts`, `src/agent/tools/graph.ts`.
- **Explicit & Implicit Cheques:**
  1. *Calm, responsive visual star map:* Smooth pan/zoom (`[ − | % | + ]` + `0/+/-`), room spotlight (`?highlightChat=`), DPR-crisp canvas scaling to hundreds/thousands of stars.
  2. *Notebooks & Notes Import:* Shared folder hierarchy + multi-format import (`PDF`, `DOCX`, `EPUB`, `HTML`, `MD`, `TXT`) bridging cleanly with `corpus_sources`.
  3. *Living, Honest Knowledge Graph:* Chains as truth; clear visual and semantic honesty separating passive exposure from cold-verified mastery (`sky_node_evidence`); low duplication and clean maintenance.
  4. *Active Consultation:* Fast search in Sky and seamless star picking into Composers and agent tools (`sky_search` / `sky_inspect`).
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical truth (`smoke-data/` v13):* `117` live stars (`127` append-only lines, `117` FTS rows, `117` vectors, `0` vector orphans!), `67` unique chains (`0` dangling chains, `13` isolated stars = `11%`), `1` merged alias, `53` LaTeX stars (`45%`), **`165` `graph_positions` rows → `48` orphaned rows (`29%` bloat!)**. `204` `sky_node_evidence` rows cover `113/117` (`97%`) live stars, **but `63/204` (`31%`) is coarse `unit_fallback` and `115/204` (`56%`) is in-lesson checks—only `21/204` (`10%`) is direct cold practice**.
  - *Verified broken cheques & SOTA gaps across all 5 sub-areas:*
    1. **Zoom & Canvas Scaling/Correctness Seams:**
       - **$O(N)$ array allocation per `pointermove`** (`graph-canvas-renderer.ts:695-706`, no spatial quadtree/grid).
       - **$O(N^2)$ synchronous `Math.exp` kernel density peak** on Home ambient frame (`canvas-layout.ts:163-177`: $10^6$ `Math.exp` calls at $N=1000$).
       - **Full geometry + LaTeX parse + `ctx.measureText` rebuild on EVERY physics tick** (`graph-canvas-renderer.ts:765,873-885`, `canvas-layout.ts:316-332`) + **$O(N^2)$ label collision culling every frame** (`canvas-labels.ts:44-57`) + **3-pass CPU Float32 `getImageData` box blur** during drag (`canvas-layout.ts:523-552`).
       - **DPR monitor-change blind spot** (`graph-canvas-renderer.ts:858-871`: `ResizeObserver` only, no `matchMedia(resolution)` listener → blurry/misaligned canvas when dragging Electron between 1× and 2× monitors).
       - **`kFit` formula mismatch** (`fit()` outlier-trimmed pad `56` vs `refreshFitZoom()` raw bbox pad `40`; `resizeCommitTimer` omits `kFit` leaving `%` readout stale); wheel maps ALL wheel events to zoom (no trackpad 2-finger pan vs pinch); double-click reset silently fails while any node is selected (`graph-view.tsx:565-568` contradicting `"Reset view: Double-click sky"` in `sky-header.tsx:88`); room spotlight `?highlightChat=` drops reinforced older stars (`use-sky-canvas-lifecycle.ts:216-226`); Home `AmbientSkyCanvas` Paper-mode bug (`C04`).
    2. **Notebooks & Notes Import Seams:**
       - **Orphan `sky_node_evidence` leak (`src/server/source-deletion.ts:76-86, 240-250`):** Unlike `deleteGraphNode` and `finishChatDeletion`, `source-deletion.ts` **never calls `deleteSkyEvidenceForNodes(deadNodeIds)`**! Deleting Sky traces from a chat or deleting a notes source permanently orphans `sky_node_evidence` rows. (And deletions across the board leave orphaned `graph_positions` rows — `48` verified in `data-smoke`!)
       - **No URL import** for Sky Notes (`app/api/graph/import/route.ts` accepts multipart files only); **scanned/image-only PDFs rejected** with `"OCR not supported yet."` (`route.ts:86-88`), contradicting Curricula's visual PDF support; path-hashed `src_<sha256(filePath)>` IDs overwrite on same path and duplicate on rename.
    3. **Deduplicacy & Maintenance Gaps:**
       - **Zero "Tidy Sky" / batch maintenance workflow:** No batch near-duplicate scanner, no orphan/isolated-star triage, no bulk merge/delete of arbitrary stars (only 1-by-1 merge when clicking a star).
       - **Coarse global extraction lock (`src/server/graph.ts:189,236,463`):** Any active extraction anywhere returns `409 extraction_running` for editing, merging, or deleting any unrelated star.
       - **Missing chain/alias CRUD:** Users cannot inspect/prune noisy `aliases`, cannot add/edit reasoning chains, and cannot delete a single chain (`arg_*`) from UI even though `deleteNodeTraces()` supports it (`graph-deletion.ts:368-378`). `SkyMergeDialog:303` hardcodes `"Flashcards linked to either star stay connected"` even when Flashcards is benched/disabled.
    4. **Honesty & Utility of the Knowledge Graph (Critical Epistemic Gap):**
       - **Mastery evidence is 100% invisible on the Sky canvas (`canvas-draw.ts`):** Visual encoding shows ONLY origin (lesson disc vs notes ring) and recency (top-25 recent glow). A star merely read in passing looks **identical** to a star mastered 3× cold in Practice AND **identical** to a star with an unresolved misconception!
       - **`SkyIdeaPanel` hides curriculum linkage on untested stars (`sky-idea-panel.tsx:409`):** Omits the entire `Understanding` section—including `"Part of <unit>"`—whenever `practiceCount === 0 && lessonCheckCount === 0`, and never surfaces `"Exposure only — untested"` explicitly (unlike agent `sky_search`/`sky_inspect`).
       - **Attribution asymmetry:** Standalone Practice without `conclude.target` writes `0` evidence; Practice `unit_fallback` fans out to ALL `unit.skyNodeIds` with **no cap** (`sky-evidence-sync.ts:81-84`), while Lesson `unit_fallback` caps at `6` (`sky-evidence-attribution.ts:39`, docstring wrongly says `<= 12`); direct `c.targetNodeIds` skips `liveGraphNodeIds` validation (`sky-evidence-sync.ts:91-93`).
       - **Chains hidden in inspector & birth-session clusters:** `SkyIdeaPanel` flattens joint multi-premise chains into 1-hop `Builds on`/`Leads to` chips; clusters partition strictly by *birth session* (`graph.ts:681-708`), never by topical/semantic proximity.
    5. **Search & Consultation Seams:**
       - Sky search dropdown hard-caps at **8 items** (`sky-command-bar.tsx:163`) with **no ArrowUp/ArrowDown keyboard nav** (only Enter → item 0); `ChainTable` picker on Home/`/chat/new` is **lexical-only** with zero mastery filters (cannot pick *"ideas with misses"* or *"unpracticed stars"* to practice!); **zero mid-session Sky star picking** inside an active Lesson/Practice composer; `ChainTable` actively hides Practice-born chains (`C10`).
- **SOTA Rating:** **6.1 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Make **living mastery honestly legible on the Sky canvas and inspector** (without gamified neon—quiet botanical/ochre/terracotta craft encodings separating exposure, verified cold mastery, and active gaps), and make Sky actionable as a study launchpad (filter picker by mastery/gaps/untested + semantic search).
  - Bring canvas rendering up to industry 2D graph SOTA (spatial index for hit-testing, cached label metrics outside physics ticks, DPR `matchMedia` tracking, trackpad pan vs pinch) and close every deletion cascade (`graph_positions`, `sky_node_evidence`) plus provide a calm batch "Tidy Sky" maintenance lens.
- **Architect Accountability Questions:**
  1. How should Your Sky visually encode *exposure vs. checked-in-lesson vs. cold-mastered vs. misconception/gap* on the canvas and in `SkyIdeaPanel` while preserving Chalk & Sky's serene, non-gamified aesthetic?
  2. What makes Sky **genuinely useful** in week 4 of study (not just a pretty starfield)—covering Tidy Sky maintenance, chain readability, semantic/mastery-filtered picking, and mid-session consultation?
  3. How will canvas performance stay locked at 60 FPS at 1,000+ stars and across multi-DPI monitors?

---

#### Cog `C14` — Semantic Search, Vector Engine & Unified Enquiry (`Ctrl+K`)
- **Footprint & Actors:** `src/core/{embeddings,sky-enquiry}.ts`, `src/store/{vectors,curricula-fts,corpus-chunks,chat-search}.ts`, `src/server/{embeddings,embeddings-helpers,corpus-embeddings,enquiry,enquiry-helpers}.ts`, `app/api/{enquiry,search,embeddings/rebuild}/route.ts`, `components/platform/{global-search-dialog,global-search-state,global-search-results,global-search-empty}.ts(x)`, `components/settings/{embeddings-section,embedding-model-change-dialog}.tsx`.
- **Explicit & Implicit Cheques:**
  1. *Fair hybrid retrieval across 3 semantic targets + 2 lexical targets:* Semantic + FTS5 RRF over **Sky**, **Curricula**, and **Materials**, plus fast Porter+`+#` FTS5 over **Lessons/Practice** and **Side Notes**, reachable via `Ctrl+K` and agent tools (`sky_search`, `read_material`, `session_evidence`).
  2. *Transparent provider freedom & honest controls:* OpenAI, Google, OpenRouter, custom OpenAI-compatible, and local Ollama (`ollama_local`), zero native binaries, accurate progress/rebuild/scope controls.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical truth (`smoke-data/` v13):* `1,547` Float16 `768d` vectors (`google:gemini-embedding-001`) — `1,344` `corpus_chunk`, `86` `curriculum_unit`, `117` `sky_node`, `0` vector orphans! (`chat_message` and `side_note` have `0` vectors — declared in `src/core/embeddings.ts:15-16` with zero writers.)
  - *Verified broken cheques & scaling defects:*
    1. **Broken `Ctrl+K` `"Load more results"` pagination (`global-search-state.ts:61-64` vs `enquiry.ts:48, 114`):** Client advances `limit = 60, 120, 180, 200`, **but server hard-clamps `MAX_ENQUIRY_LIMIT = 30`**! Clicking `"Load more"` when `remainingCount > 0` silently fetches the exact same 30 hits over and over.
    2. **`embeddings.scopes.*` ignored at query time, hidden in UI, and asymmetric on rebuild (`enquiry.ts:253-256`, `embeddings-section.tsx:216,251-263`, `embeddings.ts:699-705,837-842`):** Querying checks only `hasVectorsForEntityType`, ignoring `scopes.*`; Settings hides scope toggles and resets `scopes.*` to `true` when turning semantic search ON; rebuild wipes `sky_node`/`curriculum_unit` vectors when disabled but leaves `corpus_chunk` untouched.
    3. **800 ms interactive semantic timeout → 25-second blackout (`enquiry.ts:49` vs `:95`, `embeddings-helpers.ts:22`):** `DEFAULT_SEMANTIC_TIMEOUT_MS = 800` ms (docstring erroneously claims `2,000 ms`, contradicting `INTERACTIVE_QUERY_TIMEOUT_MS = 2,000`) frequently trips on cold cloud APIs or CPU Ollama, triggering a **25-second per-model blackout** (`queryCooldownUntil`).
    4. **250 ms fast-lexical swap jumps results & resets selection (`global-search-state.ts:226-274`):** Renders lexical hits at 250 ms, then reorders the list and resets `activeIndex` to `0` when semantic results arrive up to 550 ms later.
    5. **Uncalibrated global `minScore: 0.35` & cross-target score distortion (`enquiry.ts:316,376,446`, `enquiry-helpers.ts:206-278`):** Single hardcoded cosine cutoff `0.35` across models with completely different similarity distributions (`nomic-embed-text`/`bge-m3` vs `text-embedding-3-small`); dividing each target by `targetMaxScore` inflates a weak loose OR-hit in one target to `1.0` beside a strong hybrid match in another.
    6. **OpenRouter `dimsHint: 768` lie & `auto` Ollama blind spot (`core/embeddings.ts:77-94`, `embeddings-helpers.ts:227-232`, `embeddings.ts:242-246`):** OpenRouter advertises `768d` in UI yet omits `supportsCustomDims: true`, storing 2–4× larger 1536d/3072d vectors; `auto` mode never falls back to running `ollama_local`.
    7. **450-tok corpus chunk vs 400-tok embedder double-chunking (`corpus-chunks.ts:27` vs `embeddings-helpers.ts:17`):** Every 401–450 token material chunk is re-split and mean-pooled into extra embedding API calls!
    8. **Material 1-chunk-per-book collapse & folder `filePath` post-filter starvation (`enquiry.ts:479-504`, `corpus-embeddings.ts:166,189-192`):** `Ctrl+K` collapses each `corpusSourceId` to at most ONE chunk (a 500-page textbook can return only 1 hit); folder `read_material` semantic search fetches global top-120 chunks then post-filters by `filePath`, starving hits inside specific files of large folders.
    9. **Curricula root & Chats/Side Notes semantic gaps:** Only `curriculum_unit` is embedded (root curriculum title/goal is lexical-only); `chat_message` and `side_note` remain lexical-only despite declared entity types.
    10. **Scaling cliff at 10k–50k vectors (`store/vectors.ts:52-70, 212, 275, 472-511`):** Linear JS `dotProductNormalized` over per-row `Float32Array`s + `Math.pow` Float16 decode (~1–2+ s cold decode & ~150 MB RAM at 50k chunks), and **every single chunk upsert/delete flushes the entire `corpus_chunk` cache**, forcing a full cold re-decode; `scopeIds` filtering runs in JS *after* decoding the entire partition.
    11. **Disjoint rebuild locks, zero cancel, misleading dialog copy:** Disjoint lock keys across full vs targeted rebuilds; background rebuilds cannot be cancelled once started; `EmbeddingModelChangeDialog:52` labels all 1,547 vectors (including 1,344 book chunks) as `"indexed stars"`.
- **SOTA Rating:** **5.5 / 10** · **Confidence:** **92%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Treat retrieval as a classic, solved local search problem: honest cursor/limit pagination, packed contiguous `Float32Array` matrix + LUT-based Float16 decode (or SQLite vector extension / per-scope incremental cache invalidation), aligned chunking token ceilings (`corpus-chunks` ≤ embedder single-chunk cap), per-model calibrated similarity floors, and clean scope-gated query + rebuild semantics.
  - Eliminate the 250ms list-jump / active-selection reset in `Ctrl+K` and fix the `HighlightedClassroomText` underscore skip (`C02`).
- **Architect Accountability Questions:**
  1. What is the real target scale (e.g., 5k vs. 50k vs. 200k chunks across multi-book study folders) and what local vector representation/caching keeps queries `< 15ms` with zero full-partition re-decode stalls?
  2. How should `Ctrl+K` pagination, multi-target ranking (without weak-target `1.0` inflation), multi-hit-per-book presentation, and semantic timeout/fallback work smoothly without jumping the user's selection?
  3. Should `chat_message` and `side_note` remain intentionally lexical-only in Beta-1 (cleaning up unused enum declarations), or earn opt-in semantic indexing?

---

#### Cog `C15` — Unified File Handling, Study Material Corpus & Media Blobs (CRUD & Compilation)
- **Footprint & Actors:** `src/core/attachments.ts`, `src/server/{document-ingestion,curriculum-sources,corpus-folder-ingest,corpus-compiler,corpus-vision,corpus-refresh,attachment-documents}.ts`, `src/store/{chat-sources,corpus-chunks,corpus-compilation,curriculum-sources-helpers,sqlite/blobs}.ts`, `app/api/{attachments/document,blobs/[hash],corpus/sources/[id]/excerpt,chats/[id]/sources/**,curricula/[id]/sources/**}/route.ts`, `components/platform/{materials-popover,source-reference-peek}.tsx`, `components/{attachment-client,use-attachment-draft,attachment-tray,attach-files-button,file-drop-registry}.ts(x)`.
- **Explicit & Implicit Cheques:**
  1. *Single Attachment Invariant:* Bring images, sketches, PDFs (including scanned/visual PDFs), DOCX, EPUB, HTML, Markdown, code, URLs, or Desktop Folders onto the desk cleanly via attach, drag/drop, or paste—zero silent drops, strong security (ZIP-bomb, symlink, sandboxed blob CSP).
  2. *Full Material CRUD & Parity:* Add, inspect, refresh/retry, relink moved local files, delete cleanly (cascading chunks, dossiers, vectors, and orphan blobs) identically across Curricula and standalone Lessons/Practice, in both Desktop and Browser modes.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical truth (`smoke-data/` v13):* `5` corpus sources (including a `118`-file / `1,158`-chunk Desktop folder and a `5`-page visual-only PDF with `5` vision pages and `40` extracted problems), `61` PNG blobs (`21.42 MB`, `0` disk/DB drift) — **yet `2` of `5` sources** (`fermi-problems` 21p visual PDF with `0` chunks; `Mathematical Circles` 9 chunks) sit with `compile_status = null` and zero user-visible recovery path!
  - *Verified broken cheques & CRUD gaps:*
    1. **BUG — Browser-Only `"Retry indexing"` / `"Resume indexing"` ALWAYS fails with HTTP 403 (`src/server/corpus-refresh.ts:248-259`):** `MaterialsPopover:771` shows `"Retry indexing"` for failed/partial blob compilations, calling `POST .../refresh` → `refreshLocalCorpusSource()`. Line `248` returns `{ ok: false, skipped: "browser_only" }` **BEFORE** reaching the `storageKind === "blob"` resume branch at line `258`!
    2. **NO Rename (`corpus_sources.title`):** Zero API or UI support to rename a material (e.g., `"sources"` folder in `data-smoke` is permanently titled `"sources"`!).
    3. **NO Material Inspector / Preview / Download from `MaterialsPopover`:** Clicking a row in `MaterialsPopover` does nothing—learners cannot inspect the extracted outline, compiled dossier, extracted problem count/list, folder file manifest, or open/download the PDF/blob (`<SourceReferencePeek>` is only reachable by clicking an agent citation!).
    4. **URL Import & Refresh broken/asymmetric:** Curricula backend supports `{ url }` (`app/api/curricula/[id]/sources/route.ts:48`), standalone Chats do **NOT** (`app/api/chats/[id]/sources/route.ts:62`), `MaterialsPopover` has **zero URL input UI** for either, and `refreshLocalCorpusSource` returns `unsupported_storage` for URL sources.
    5. **Standalone Chat vs. Curriculum CRUD parity gaps:** `app/api/chats/[id]/sources/[sourceId]/route.ts` implements ONLY `DELETE` (no `PATCH` for `relinkLocalPath` or `contextMode`); `MaterialsPopover:796` hides `"Locate file"` whenever `scope.kind !== "curriculum"` (stranding moved files in standalone Lessons/Practice); `contextMode` (`off`/`summary`/`full`) is supported in Curriculum backend but hardcoded `"summary"` with zero UI; browser blob sources have no Replace/Re-upload action.
    6. **Desktop vs. Browser Composer Drop Divergence & Orphan `chat_sources` (`use-attachment-draft.ts:171-190`):** Desktop composer drop stages raw quoted path strings (unindexed, no dossier!), whereas `MaterialsPopover` indexes + compiles a dossier; browser composer drop uploads immediately during draft staging into `corpus_sources` + `chat_sources`, and **removing the chip before sending never detaches that `chat_sources` row**!
    7. **Unscheduled Orphan Blob GC (`src/store/sqlite/blobs.ts:450-518`):** `sweepOrphanBlobs()` NEVER runs on startup, timer, or idle—only synchronously inside delete handlers, where its `graceMs` window (`5m`/`60s`) causes freshly deleted or abandoned upload blobs to skip GC and leak indefinitely until some unrelated future delete runs (at which point every delete pays 4 synchronous full-table `LIKE '%"blobId"%'` scans!).
    8. **Silent error masking (`materials-popover.tsx:125, 180, 224`):** Shows generic `"Indexing incomplete"` without surfacing `dossier.compileError`; 6-second undo-detach swallows `DELETE` errors silently.
- **SOTA Rating:** **6.5 / 10** *(Ingestion/security/compiler core ~8.0; CRUD UX, browser parity & GC ~5.0)* · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Deliver complete, boring, predictable **CRUD parity** across Curricula and standalone Chats, Desktop and Browser: Add (File / Folder / URL), Inspect (outline + dossier + problems + raw open/download), Rename, Refresh/Retry (fixing the browser-only 403 gate!), Relink/Replace, and Delete (with honest error reporting and background idle orphan-blob sweeping instead of synchronous `LIKE` scans on delete).
  - Unify Composer file drops with `MaterialsPopover` indexing so a PDF dropped onto the composer isn't a second-class citizen compared to one added via the popover (and cancelled drafts never orphan server rows).
- **Architect Accountability Questions:**
  1. What is the single unified lifecycle for an attached document/folder/URL across Composer drops, Home launch, `MaterialsPopover`, standalone Chats, Curricula, and Sky Notes?
  2. How should `sweepOrphanBlobs()` transition from a synchronous `LIKE`-scanning delete hook with a grace-window leak into a reliable, indexed, low-overhead lifecycle cleaner?

---

### Track F — LLM Engine, Prompt Harness, Compaction & Auto-Titler

#### Cog `C16` — Multi-Provider LLM Engine, KV-Caching & Real-Time Streaming
- **Footprint & Actors:** `src/agent/models.ts`, `src/agent/antigravity/*`, `src/agent/claude-code/*`, `src/agent/{chatgpt-stream,subscription-stream}.ts`, `src/server/{model-catalog,live-models,remote-model-catalog,keys,custom-provider,turn-stream,turn-dispatch,turn-liveness,turn-runs,turn-preparation,dismissal-park,prompt-context,jobs,jobs-recovery,observability,events-stream}.ts`, `src/server/pi/ui-stream.ts`, `src/core/{cache-metrics,provider-errors}.ts`, `app/api/{chat,models,keys,events,activity}/**`.
- **Explicit & Implicit Cheques:**
  1. *Multi-provider freedom:* Seamless BYOK (36+ providers + custom OpenAI-compatible), Antigravity ACP, Claude Code CLI, and ChatGPT/OAuth subscriptions with honest model discovery, thinking-level clamping, and clean error classification.
  2. *SOTA KV-cache economics:* Study-cadence `long` retention on foreground turns, strict `none` retention on one-shots, warm session continuity on ACP/CLI bridges, accurate cache/cost telemetry.
  3. *Rock-solid detached streaming & background jobs:* View disconnects never abort turns; reconnects replay cleanly; mid-turn `Esc` dismissals park safely; crashed background jobs recover cleanly without stuck rows.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical truth (`smoke-data/` Dec 28–29 v12/v13):*
    - `deepseek:deepseek-flash`: `0/275` zero steps, **`91.5%` all-time cache hit** (`96.8%–99.5%` in evals!).
    - `antigravity:gemini-4-neon` (Dec 28–29): **`77/104` (`74%`) zero-token steps**, `74.3%` cache hit.
    - `antigravity:gemini-helium` (Dec 28–29): **`22/46` (`48%`) zero-token steps**, `55.0%` cache hit.
    - `antigravity:gemini-4-hydrogen` (all-time): `20/49` zero steps, `16.7%` cache hit.
    - `jobs` table: **`2` historical jobs** (`job_mxyr4zox` research Dec 22, `job_my2pgmm6` visual Dec 25) permanently stranded in `status = "done", delivery_status = "pending"`.
  - *Verified broken cheques & SOTA seams:*
    1. **Antigravity ACP (`src/agent/antigravity/*`) — 5 structural vulnerabilities:**
       - **Single-process blast radius (`acp-connection.ts`):** All main, side, and subagent sessions multiplex over ONE child process (`agy acp`); one crash kills every active & parked session simultaneously.
       - **Usage-0 on intermediate steps & silent usage loss on cancel/evict (`acp-session.ts:532, 567`):** Parked/intermediate tool steps emit `usage: 0`; if a parked session expires, gets evicted, or cancels before `end_turn`, late RPC usage is dropped (0 tokens recorded).
       - **Averaged context heuristic (`acp-session.ts:589`):** Divides summed RPC prompt tokens by `#promptRpcSteps` when `usage_update` is absent.
       - **Missing image downscaling on warm turns (`acp-session.ts:753, 822` vs `stream.ts:183`):** Path 1B (`continueToolResultsWithTrailingUsers`) and Path 2 (`continueUserTurn`) skip `downscaleMessagesToImageBudget`, silently omitting oversized sketches instead of resizing them!
       - **Upstream MCP timeout kills warm cache (`acp-session.ts:469`):** Long learner pauses exceeding upstream MCP hold force flattened cold replay.
    2. **ChatGPT OAuth (`src/agent/chatgpt-stream.ts:27-69`):** `chatGPTPayload()` allowlist **silently strips `prompt_cache_retention`** (24h `"long"` retention never reaches the API!); `maxRetries: 0` on transient 429/5xx; `trimChatGPTImagesToBudget()` mutates prefix images past 30 MB, busting KV cache.
    3. **Claude Code CLI (`src/agent/claude-code/stream.ts:752, 785-789`, `live-processes.ts`):** Kills the CLI process on every `end_turn` (cold-replaying flattened text on every normal reply!); any trailing user/steer beside a tool result also kills the parked process; `live-processes.ts` has **no max-concurrent parked-process cap** (unbounded process leak risk). Zero live end-to-end Claude eval runs exist on current prompts.
    4. **Anthropic Turn-1→2 TTL rewrite (`prompt-context.ts:183-203`):** Starting Turn 1 on `"short"` (5m, 1.25×) then upgrading Turn 2 to `"long"` (1h, 2.0×) triggers a full 2.0× 1h cache rewrite of Turn 1's entire prefix rather than extending the 5m entry.
    5. **SSE teardown & stuck job recovery gaps:** `src/server/events-stream.ts:24-92` omits `req.signal.addEventListener("abort", stop)`, waiting up to 25s for heartbeat failure to clean up listeners/timers; `jobs-recovery.ts` left 2 historical `done/pending` jobs permanently undelivered in `data-smoke`; `computeSessionCacheBreakdown` (`cache-metrics.ts:61`) misses compaction cache writes (`C18`).
- **SOTA Rating:** **6.6 / 10** *(Stateless BYOK/SSE ~8.5; ACP/Claude-CLI/ChatGPT bridges ~5.5)* · **Confidence:** **84%** *(strong on DeepSeek/ACP; zero live Claude/ChatGPT runs in `data-smoke`)*.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Treat each provider transport as an explicit **Capability Matrix** (honest cache TTL economics, warm image downscaling parity, bounded process pools, transient retry policy, honest partial-usage attribution) rather than letting one transport's quirks corrupt upstream UI meters and compaction triggers.
  - Ensure `events-stream.ts` aborts immediately on disconnect and `jobs-recovery.ts` has a deterministic terminal resolution for stranded `done/pending` jobs (e.g., dead/deleted chats or exhausted wakes).
- **Architect Accountability Questions:**
  1. How should AGY ACP handle single-process crash isolation, warm-turn image downscaling, and accurate per-step/post-cancel token accounting?
  2. Why does ChatGPT OAuth strip `prompt_cache_retention` and disable transient retries, and how should Claude Code CLI cap parked processes and handle multi-turn continuity?
  3. Why did two `done/pending` jobs from Dec 22 and Dec 25 remain stranded forever in `smoke-data/`, and what invariant closes that state machine?

---

#### Cog `C17` — Prompt Harness, Tool Ergonomics, Subagents & Eval Infrastructure
- **Footprint & Actors:** `src/core/{tool-registry,argument-heal,personas}.ts`, `src/agent/{teacher-agent,curriculum-architect-agent,tools.ts,tool-execute.ts,prompt-segments.ts,narration-guard.ts,system-prompt.md}`, `src/agent/tools/**` (27 core tools), `src/agent/prompts/**` (44 `.md` files), `src/agent/subagents/**` (`pi-run`, `runner`, `researcher`, `demo-builder`, `visual-maker`, `pdf-reader`, `corpus-compiler`, `extraction`), `components/settings/prompt-segment-dialog.tsx`, `scripts/eval/**`, `tests/p-ws6-prompt-ssot-lint.test.ts`.
- **Explicit & Implicit Cheques:**
  1. *Make the LLM happy & effortless:* Flat, zero-footgun tool schemas, universal argument healing, batched actionable errors, clean stop-on-question semantics, 1-to-1 prompt-vs-tool bijection.
  2. *Pedagogical bedrock preserved without lobotomy:* `L0 → L1 → L2 → L3` attention geometry, LearnHarness Socratic craft intact, inspectable/overridable prompt segments, trustworthy multi-domain evaluation harness.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Genuine strengths:* One of the most disciplined areas in the codebase — `L0–L3` composition, byte-identical Unified Lesson toolset with CI sha256 + `PREFIX_TOKEN_CEILINGS` enforcement, `withArgumentHeal`, flat `patchOpSchema`/`readMaterialInputSchema`/`pdfInputSchema`, and LearnHarness bedrock preservation (**0 tokens altered** in 8 core pedagogical files).
  - *Verified defects & LLM-ergonomics seams:*
    1. **11 foreground tools bypass the 30s `serverExecute` abort/timeout guard (`tool-execute.ts`):** `read_material` (async PDF render + hybrid search!), `session_evidence`, `curriculum_inspect`, `curriculum_propose_draft`, `curriculum_patch`, `skip_challenge_passed`, `record_lesson_evidence`, `record_explanation_grade`, `problem`, `conclude`, and plugin question/problem tools execute with **no 30s `runWithAbortGuard` timeout**!
    2. **Validation failures returning `isError: false` (`tools/plan.ts:505,510,608`, `tools/probe.ts:64-105`):** `plan_init` and `probe_done` return `{ ok: false, error }` with `isError: false`, forcing brittle `details.ok !== false` workarounds across 3 downstream files (`teacher-agent.ts:230`, `plan.ts:212`, `native-message-scans.ts:370`). Error batching is still fail-fast (1st error only) on `probe_done`, `record_explanation_grade`, `conclude`, `read_material`, and extraction validators.
    3. **Remaining schema `anyOf`/`patternProperties` seams:** `quizInputBase.correctAnswer` (`string | string[]`), `conclude.rung`/`missClass` (6–7 branch unions), `milestoneId` (`string | null`), and `planInitInput.nodeObjectives` (`Type.Record` emitting `patternProperties`, notoriously brittle on strict structured decoders).
    4. **Dec 29 live `curriculum_inspect` 11-call loop (`chat_my7pqimy_2db5bb6a`):** No batch/all-units detail mode forces the Architect to fire 11 sequential tool turns before a whole-curriculum patch (`345k` cacheReadTokens in one turn!).
    5. **`inspect_page` ignores model image limits (`curriculum-material-vision.ts:124`) & `web.ts` abort/Jina leaks:** `inspect_page` skips `model?.inputLimits?.images?.resize` (unlike `read.ts:157`); `web_search`/`web_fetch` (`web.ts:144,174`) fail to forward `execCtx.signal` and silently leak arbitrary user URLs to third-party `https://r.jina.ai/` (`web.ts:61`) when Readability fails.
    6. **`send_to_user` & `narration-guard` gaps (`send-to-user.ts`, `narration-guard.ts`):** Active ONLY in Lesson (`prober`/`teacher`/`lesson`), absent in Practice, Skip Challenge, Curriculum Architect, and Arena—leaving Claude extended-thinking narration unguarded in those 4 rooms! Stale docstring at `send-to-user.ts:10` falsely claims Side-Chat uses it.
    7. **Prompt-vs-Tool Bijection Drift:**
       - `lesson/00-phase-gate.md:5` statically names `coding_question`, `demo`, `visual`, `show_image`, `quiz`, and `explain` even when those tools/plugins are disabled or browser-only!
       - `teacher/40-jobs.md` (research/job doctrine) is mounted ONLY in Lesson, NOT Practice, Skip Challenge, Architect, or Arena—even though ALL mount `research`!
       - `system-prompt.md` retains gendered `"he"`/`"his brain"` pronouns conflicting with neutral `"the learner"` elsewhere.
    8. **Subagent Engine Seams (`subagents/pi-run.ts`, `visual-maker.ts`, `pdf-reader.ts`, `demo-builder.ts`):**
       - **Dead retry contract (`pi-run.ts:9,62`):** Declares `transientRetries` and imports `isRetryableProviderError`, yet **never implements retries** anywhere in `runSubagent()`!
       - **KV-busting cutoff synthesis (`pi-run.ts:255-261`):** `synthesisOnCutoff` reuses the same `sessionId` with `tools: []`, mutating schemas mid-session (busting provider KV prefix and triggering ACP/CLI mismatch).
       - `visual-maker.ts` and `pdf-reader.ts` run hand-rolled loops calling `healEncodedArguments` **without TypeBox schema validation**; `demo-builder.ts` lacks an internal `maxSteps` default outside `runner.ts`.
    9. **Prompt Override UI Blind Spots (`prompt-segment-dialog.tsx`):** Excludes `titler` AND all TS-hardcoded prompts (compaction, vision transcription, all 6 subagents); disables `Delete override` when `dirty === true`; uses a non-atomic 2-request save+activate flow permitting `"activation-failed"` drift; lacks token-budget readout.
    10. **Eval Harness Blind Spots (`scripts/eval/`):** `k=1` only (no statistical `pass^3` certification yet), zero live Claude runs, zero live Free Recall (`explain`) runs, zero live `compact()` runs (`data-smoke` confirms real-world gaps mirror eval gaps!).
- **SOTA Rating:** **7.8 / 10** · **Confidence:** **85%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Route 100% of foreground tools through ONE uniform execution envelope (consistent 30s abort/timeout guard, batched `isError: true` validation, TypeBox validation on vision subagents, flat zero-`patternProperties` schemas, and batch/summary ergonomics on `curriculum_inspect`).
  - Close the prompt-vs-tool bijection gaps dynamically (`00-phase-gate.md`, `40-jobs.md`, `55-images.md`), wire `pi-run.ts`'s declared `transientRetries`, and isolate cutoff synthesis from active `sessionId` caches.
- **Architect Accountability Questions:**
  1. Why do 11 foreground tools bypass `serverExecute`'s abort/timeout guard and why do `plan_init`/`probe_done` return `isError: false` on validation errors—and how do we enforce one uniform tool-execution law across core and subagent tools?
  2. Should `fetchViaJina` (sending user URLs to a third-party service) stay in a local-first privacy product, or be strictly opt-in / removed?
  3. How do we close the eval certification blind spots (Claude live, Free Recall live, non-STEM domains, real compaction, `pass^3`) without bloating CI cost?

#### Cog `C18` — Context Compaction & Room Memory Handling
- **Footprint & Actors:** `src/core/{compaction,context-budget,context-usage,native-message-scans}.ts`, `src/server/{compaction,chat-handler,turn-stream}.ts`, `components/{compaction-divider,session-controls-popover}.tsx`, `components/room/turn-error-banner.tsx`.
- **Explicit & Implicit Cheques:**
  1. *Lossless multi-hour sitting continuity:* Automatically compacts long transcripts cleanly between turns (`min(thresholdTokens, contextWindow - 16384)`, keeping `20k` tail) while preserving critical pedagogical invariants, citations, plan bindings, practice verdicts, and curriculum state.
  2. *Honest, controllable Room Memory:* Accurate live context gauge in Board Header + ability to **"tidy room memory"** when approaching limits + visible history marker showing what was tucked away.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `smoke-data/`):**
  - *Empirical truth (`smoke-data/`):* Only `3` compactions occurred across all 26 chats; `0` live end-to-end eval runs have exercised `compact()`.
  - *Verified P0 Broken Cheques & Information-Loss Seams:*
    1. **CRITICAL — Phantom `"tidy room memory"` Promise (Zero Manual Compaction Anywhere):**
       - `components/room/turn-error-banner.tsx:253` explicitly instructs the learner: **`"Context limit reached — tidy room memory or switch models"`**.
       - **NO manual compaction API route** (`POST /api/chats/[id]/compact` does not exist) and **NO "Tidy room memory" button** exists in `SessionControlsPopover` (`session-controls-popover.tsx:565-670`) or anywhere in the app!
       - `CompactionMomentDivider` / `CompactionCutDivider` (`compaction-divider.tsx:16-43`) render inert static text—learners cannot inspect what was summarized, see tokens freed, or manually trigger compaction!
    2. **Split-Brain Room Memory Meter vs. Compaction Trigger (`src/core/context-usage.ts:9-26`):**
       - `measuredContextTokens()` (powering the Room Memory bar in `SessionControlsPopover`) **ignores both `acpContextTokens` and `acpUsageStepSpan`**.
       - On Antigravity ACP: (a) parked tool-call turns with `usage: 0` + `acpContextTokens > 0` are skipped → blank/stale meter; (b) multi-step RPC turns with summed prompt tokens (`acpUsageStepSpan > 1`, e.g., `345k` across 12 steps on Dec 29 DP!) are NOT divided → wildly inflated meter falsely pinned at 100%!
       - Immediately after compaction, `measuredContextTokens()` returns `null`, making the Room Memory bar **vanish** until the next turn completes!
    3. **Compaction Trigger Ignores Claude Code `cliContextWindow` (`chat-handler.ts:397`, `turn-stream.ts:288`):** Passes `contextLimitForModel("claude-code", ...)` which is **always `null`** (`model-catalog.ts:122`), ignoring `cliContextWindowOf(record.messages)` even though Side-Chat and `SessionControlsPopover` DO read it!
    4. **Naive `chars / 4` Unanchored Estimator (`src/core/compaction.ts:137`):** Uses raw `Math.ceil(chars / 4)` instead of `src/core/context-budget.ts`'s CJK/LaTeX-aware `estimateTextTokens()`, underestimating dense math/LaTeX/CJK transcripts by 2–3× whenever usage is unanchored (0-usage ACP turns or post-compaction).
    5. **7 Verified Information-Loss Seams in `extractSessionInvariants()` (`compaction.ts:323-358, 575-781`):**
       - **Active unconcluded Practice `problem` + hidden `modelSolution` are NOT pinned by `compactionCutIndex`:** If `>20k` tokens of hints/images/tool outputs accumulate before `conclude`, the problem statement and sealed `modelSolution` fall before the cut and are absent from `extractSessionInvariants`!
       - **`record_explanation_grade`** pass/fail verdicts & misconceptions are NOT extracted.
       - **`quiz`/`probe`/`recall`/`explain`/`coding_question`** outcomes, confidence calibration, and `thinkingWhileReading` are NOT extracted.
       - **`probe_done`** diagnostic reads (`objectiveReads`, edge) are NOT extracted.
       - **Side-note anchor quotes / thread IDs** are truncated at 3,000 chars in summary input and absent from `extractSessionInvariants`.
       - **Learner visual sketch content** becomes `[Learner sketch/image #1]`—any un-verbalized detail is lost.
       - **Silent hard-cap eviction** (`-16` concludes/evidence, `24` Sky/source/banked IDs, `-8` sketches; 1,600-char tool args / 2,000-char tool results) silently drops older records.
    6. **Hardcoded prompt, misattributed traces & broken cache telemetry:** Summarizer prompt is hardcoded in `compaction.ts:819-897` + `server/compaction.ts:62` (invisible to `PromptSegmentDialog`); `subagentSummarizer` (`server/compaction.ts:75`) passes `role: "researcher" as never` (misattributing traces to `researcher`); `computeSessionCacheBreakdown` (`cache-metrics.ts:61`) looks for `messageId.startsWith("compaction")`, while `server/compaction.ts:297` writes `marker.id` (`msg_...`), so compaction cache writes are **never counted**!
    7. **Side-Chat has zero compaction (`C09`):** Hard-fails with HTTP 400 on context overflow.
- **SOTA Rating:** **4.8 / 10** · **Confidence:** **86%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Industry SOTA (Claude Code `/compact`, Codex, Cursor) treats context management as a **first-class, transparent, user-triggerable + invariant-safe system**: one shared context estimator (`acpContextTokens`, `acpUsageStepSpan`, `cliContextWindow`, math-aware token fallback) feeding BOTH the Room Memory bar and the compaction trigger, an honest manual `"Tidy room memory"` action (backed by a real route + abort/race guard), inspectable compaction dividers, and strict cut-pinning of any active unconcluded `problem`/`question` + `modelSolution`.
- **Architect Accountability Questions:**
  1. How will you unify context measurement across BYOK, AGY ACP, and Claude Code so the Room Memory meter and the compaction trigger NEVER disagree—and survive post-compaction cleanly?
  2. What belongs in the deterministic `SessionInvariants` ledger vs. LLM narrative summary (specifically: active unconcluded `problem`+`modelSolution`, `record_explanation_grade`, quiz calibration, Side Notes, and sketches)?
  3. Should `"Tidy room memory"` become a real manual button + API route (fulfilling `turn-error-banner.tsx:253`), and should learners be able to inspect the tucked summary cleanly?

---

#### Cog `C19` — Auto-Titler
- **Footprint & Actors:** `src/server/auto-title.ts`, `src/agent/prompts/titler/00-base.md`, `src/server/turn-stream.ts:116-190, 303-314`, `components/platform/start-curriculum.ts`, `components/opening-prompt.ts`, `components/room/use-chat-title.ts`, `components/session-controls-popover.tsx`, `app/api/chats/[id]/route.ts`.
- **Explicit & Implicit Cheques:**
  1. *Instant, quiet room naming:* Parallel `t=0` Turn-1 naming (with `onFinish` fallback) using the cheap slot (`cacheRetention: "none"`, `thinkingLevel: "off"`), surfacing calmly as `"Naming this room"` with 1-click Stop, respecting manual learner renames and `general.autoTitle` toggle.
  2. *Universal opening coverage:* Works across text, attachment-only, image/sketch-only, and Sky-picks-only openings in Lessons, Practice, Curricula Drafts, and plugin rooms.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Verified broken cheques & race conditions:*
    1. **BUG — Curriculum Architect Auto-Titler Effectively Dead (`start-curriculum.ts:82-100,322-332` vs `turn-stream.ts:163-171`):** `createCurriculumFromDraft` pre-populates a naive truncated string via `deriveCurriculumTitle(...)` (never `"New curriculum"` whenever any prompt/file/pick exists). On Turn 1, `isArchitectTitleLocked` sees `trimmedTitle !== "" && trimmedTitle !== "New curriculum"` → returns `true`, **permanently bypassing Turn-1 auto-titling** and leaving raw truncated prompt/filename strings as the curriculum title until `curriculum_propose_draft` fires!
    2. **BUG — Image/Sketch-Only Openings Broken in Two Layers (`opening-prompt.ts:52,61` + `auto-title.ts:116-127,183-184`):**
       - Frontend `readOpeningPromptEntry` requires `entry.text.length > 0`; empty-text sketch/image openings fall through to line `61` and return raw JSON `'{"text":"","attempted":false,"images":[...]}'` as user text!
       - Backend `extractText` ignores `{ type: "image" }` blocks and `graph-context` markers; if Turn 1 responds with a question-only tool call (`probe`/`problem` with zero visible text prose), BOTH `firstUser` and `firstReply` are `""`, auto-titler silently gives up, and Turn 2 can never retry!
    3. **Multi-step Turn-1 `firstReply` truncation (`auto-title.ts:184`):** Reads ONLY `assistantMsgs[assistantMsgs.length - 1]`. If Step 1 wrote prose + tool call and Step 2 posed a text-less `probe`, `firstReply` becomes `""`.
    4. **Manual rename wastes tokens (`app/api/chats/[id]/route.ts:127-137`):** `PUT /api/chats/[id]` never calls `abortAutoTitle(id)`—in-flight naming keeps burning tokens and displaying `"Naming this room"` until completion before discarding the output. Standalone chats also lack a persisted `titleUserLocked` flag (unlike curricula).
    5. **Plugin/Arena `kindLabel` drift (`auto-title.ts:195`):** Only recognizes `"curriculum-architect"` and `"practice"`; Arena and all plugin session modes fall through to `"lesson"`.
    6. **Full-transcript fetch overhead & UI pill delay mismatch (`use-chat-title.ts:44`, `session-controls-popover.tsx:135,163`):** `SideWorkPill` delays `"Naming this room"` by `1200ms` (anti-strobe), while `useChatTitle` flips `isNamingRoom` immediately AND fires a 1200ms catch-up fetching the **entire `/api/chats/[id]` payload** instead of `?view=meta`!
    7. **Uneditable module-cached prompt (`auto-title.ts:52`):** `titler/00-base.md` is cached permanently in module memory and hidden from `PromptSegmentDialog`.
- **SOTA Rating:** **5.7 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Separate **provisional fallback title** from **explicit user rename** (`titleUserLocked` flag across both chats and curricula!), cancel in-flight auto-titling immediately on manual rename, handle image/pick/question-only Turn-1 openings cleanly (aggregating all Turn-1 assistant text + question stems + Sky pick names), and fetch `?view=meta` instead of full chat transcripts.
- **Architect Accountability Questions:**
  1. How should provisional draft titles vs. user-locked titles work uniformly across Chats and Curricula so Turn-1 auto-titling fires honestly without clobbering manual renames or burning wasted tokens?
  2. How should image-only, attachment-only, Sky-picks-only, and question-only Turn-1 openings produce crisp, honest room titles without silent abandonment?

---

### Track G — Plugin Platform, Core Extensions, Infra, Maintainability & Distribution

#### Cog `C20` — Plugin Platform (`apiVersion: 1`) & Core Classroom Extensions (+ Benched Containment)
- **Footprint & Actors:** `src/server/{plugin-host,plugin-slots}.ts`, `components/{plugins,plugin-manager,plugin-chrome,plugin-surfaces,plugin-code-block,plugin-code-block-cache,plugin-ui-host,plugin-settings-rows}.ts(x)`, `core-plugins.json`, `scripts/{build-core-plugins,build-plugin-types,plugin-loader}.mjs/.cjs`, `plugins/drawing-pad/**`, `plugins/rich-code-blocks/**`, `plugins/coding-questions/**`, plus benched `plugins/flashcards/**` and `plugins/competitive-arena/**`.
- **Explicit & Implicit Cheques:**
  1. *First-class core classroom trio (`PRODUCT.md:33`):* `drawing-pad`, `rich-code-blocks`, and `coding-questions` work seamlessly on Paper & Chalk, inherit `<ExhibitStage>`/`<AssetFocusStage>`/`MOTION_CONTRACT`, and pass strict TypeScript & runtime checks.
  2. *Clean benched containment:* Optional Labs plugins (`competitive-arena`, `flashcards`) stay cleanly isolated behind Developer Mode without leaking security vulnerabilities, bloat, or UI copy into the core app.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Verified P0/P1 Bugs & Architectural Seams:*
    1. **`drawing-pad` (`plugins/drawing-pad/**`) — 6 Verified Bugs (Including Root Cause of Owner's First-Stroke Drop!):**
       - **First-stroke drop/revert root cause (`src/main.ts:174-205, 374-375`):** `toggle()` mounts synchronously then fires async `ctx.call("load-draft")`. While the learner draws their first stroke, `active` stroke is NOT yet committed to `state.draft.strokes` (`hasInk === false`). When `load-draft` resolves mid-stroke, `sheets.hydrate()` **overwrites `state.draft`, `pan`, `zoom`, and `initialDraftSnapshot` underneath the active pen gesture!**
       - **Active TypeScript compile failure invisible to root `npm run typecheck`:** `npx tsc --noEmit -p plugins/drawing-pad/tsconfig.json` fails with `TS2532 / TS2722` at `plugins/drawing-pad/tests/frontend.test.ts:153` (`f.interceptor()!.hasPendingInput(...)`).
       - **Silent destructive discard on `X` / `Esc` (`main.ts:294-332`):** Surface `onClose` calls `close(pad, { discard: true })` → `restoreDraftSnapshot()`, silently wiping all strokes drawn since opening with zero confirmation (only `"Done"` saves).
       - **Dead keyboard shortcuts in Draft mode (`main.ts:431-470`):** `Mod+Z`, `Mod+Shift+Z`, `toggleToolsAction`, and `handAction` scope strictly to `{ sessions: DRAWING_SESSIONS }` (no `"app"` scope), breaking Undo/Redo on Home (`draft:home`) and `/chat/new` (`draft:chat-new`)!
       - **Home draft silent failure & kind-collision crash (`home.tsx:332-343`, `main.ts:251-278`, `state.ts:96`):** Clicking Done on Home disposes immediately then exports async (dropping failures silently); switching Home mode pill while `draft:home` exists throws `"Drawing session kind changed."`.
       - **Annotation & undo gaps:** `annotateFromImage()` (`main.ts:379-415`) silently drops if `state.draft` isn't ready and overwrites `pastedImage` with no undo; `setPastedImage` excluded from Undo/Redo; `redoStack` not persisted; eraser is whole-stroke only (`strokes.ts:154-174`); canvas DPR capped at 2 with no DPR-change listener.
    2. **`rich-code-blocks` (`plugins/rich-code-blocks/**`) — 4 Perf/UX Seams:**
       - *(Security strength: XML `DOMParser` allowlist + 2 MiB `<use>` bomb check + same-origin `tex-worker` are genuinely strong.)*
       - **Kills warm WASM TeX worker on ANY syntax error or timeout (`tex-runner.ts:53-57, 74`):** Single serial worker (`TEX_QUEUE_LIMIT = 16`, `10s` timeout) calls `worker.terminate()` on every TeX error, forcing full WASM cold boot for subsequent blocks!
       - **In-memory-only 32-entry / 8 MiB `RenderCache` (`render.ts:6-27`):** Zero IndexedDB/disk persistence—revisiting a math/physics lesson recompiles every TikZ block serially!
       - **TikZ locked to `fixed-band` (`manifest.json:14`, `plugin-code-block.tsx:159-165`):** Tall diagrams shrink into the fixed height band unless maximized.
       - **Exported TikZ SVGs lose TeX fonts (`lib/svg-export.ts:24-26`):** External viewers fall back to system serif because `rich-code-blocks-font-cm*` `@font-face` / path-outlines aren't embedded.
    3. **`coding-questions` (`plugins/coding-questions/**`) — 3 Seams:**
       - *(Strengths: 20-language lazy CM6 + static Lezer viewer + strong `buildSafeRunnerEnv` secret allowlist + 24h cached runtime probe.)*
       - **DISABLED by default on fresh installs (`plugin-slots.ts:25-41` vs `manifest.json:7`):** Only `category === "instrument"` auto-enables; `coding-questions` has `category: "capability"`, contradicting `PRODUCT.md:33`!
       - **Zero OS sandboxing (`runner.ts:238-255`):** Executes teacher-generated test commands directly under user OS privileges (30s timeout, 64 KiB output cap only).
       - **Windows process-tree & `.cmd`/`.bat` fragility (`runner.ts:247-285`):** `detached: false`, `taskkill /T /F` misses orphaned descendants if root exits early (no Windows Job Object); `shell: false` breaks bare Windows `.cmd`/`.bat` shims (`npm`, `npx`, `pytest.cmd`) on Node 20+.
    4. **Benched Plugin Containment Failure (`core-plugins.json`, `competitive-arena`, `flashcards`):**
       - **P0 Security Leak in `competitive-arena` (`plugins/competitive-arena/src/python-runner.ts:42-54`):** Spreads raw `{ ...process.env }`, stripping only `LH_DESKTOP_API_SECRET` and `LH_DESKTOP_SERVER` — **leaking ALL BYOK API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, etc.) and `LH_AUTH_FILE`** into Python subprocesses! Also duplicates `scripts/browser_fetch.py` (398 LOC, with unbounded `session.get` RAM buffering before `max_bytes` check!).
       - **Benched plugins STILL compiled & packaged into every installer (`core-plugins.json`):** Both `competitive-arena` (with 1,368-LOC `catalog.py` & 1,199-LOC `arena.py`) and completely untyped `.js`/`.cjs` `flashcards` ship inside every Electron build; `SkyMergeDialog:303` even advertises Flashcards in core UI copy!
    5. **Host Plugin Platform Trust Boundary (`plugin-host.ts`):** Zero process/worker isolation for backend plugins (loaded via `createRequire` directly into Next.js server process); root `tsconfig.json` and CI skip all plugins completely.
- **SOTA Rating:** **5.9 / 10** · **Confidence:** **90%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Fix the `drawing-pad` hydration/first-stroke race, discard-confirmation ergonomics, draft-mode shortcuts, and TS error immediately—Drawing Pad is one of Chalk & Sky's signature instruments (`54` images in `data-smoke`!).
  - Give `rich-code-blocks` resilient worker error recovery + persistent content-hashed render caching (IndexedDB/disk) so TikZ feels instant on revisit.
  - Decide cleanly whether `coding-questions` auto-enables on fresh install (`PRODUCT.md` alignment), harden Windows process-tree termination/shims, scrub `competitive-arena`'s `process.env` immediately (P0!), and determine whether benched plugins should be excluded from default Beta-1 installer bundles until unbenched.
- **Architect Accountability Questions:**
  1. How will `drawing-pad` guarantee zero lost strokes on open (`hydrateSession`), zero accidental silent loss on `X`/`Esc`, full Undo/Redo across Home & Room drafts, and first-class vector re-editing on Home?
  2. How can `rich-code-blocks` avoid destroying the warm WASM TeX worker on single syntax errors and cache compiled SVGs across reloads?
  3. How should `coding-questions` execution safety (timeout reaping, Windows `.cmd` shims, opt-in/sandbox posture) and benched-plugin containment (`competitive-arena` P0 key leak + packaging boundary) be enforced?

---

#### Cog `C21` — Persistence, Performance, Code Architecture & Maintainability
- **Footprint & Actors:** `src/store/sqlite/{db,schema-migrations,chat-codec,blobs}.ts`, `src/store/{chats,curricula,graph,vectors,jobs}.ts`, `app/api/chats/[id]/route.ts`, `app/chat/[id]/page.tsx`, `app/curricula/[id]/page.tsx`, `components/*.tsx` (178 flat root files), `eslint.config.mjs`, `tsconfig.json`, `next.config.ts`, `scripts/{build-server,run-tests,verify-release}.mjs/.ts`, `electron/*.cjs`.
- **Explicit & Implicit Cheques:**
  1. *Snappy local-first performance:* Indexed `<1ms` SQLite reads, O(limit) tail pagination on long 100+ turn sessions, clean Next.js route bundle splitting, zero memory/process leaks.
  2. *Long-term engineering maintainability:* Strict 4-layer hexagonal architecture, full static type safety across app + plugins + Electron, fast reliable CI and release verification.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`) + `code_quality_analysis.md`):**
  - *Genuine strengths:* `node:sqlite` WAL `v13` (zero native C++ addon builds), 4-layer ESLint import law on `src/` & scoped `components/`, `0` `@ts-ignore`, `0` `TODO`/`FIXME`/`HACK`, `94` `any` across 945+ files under `strict` + `noUncheckedIndexedAccess`, `670` test files (`~159k` LOC) with Windows V8 OOM-safe chunked runner (`run-tests.mjs`).
  - *Verified Performance, Architecture & Maintainability Seams:*
    1. **2–3× Redundant Full-Transcript SQLite Deserialization (`store/chats.ts:162-177`, `app/api/chats/[id]/route.ts:45,51,63,81`, `app/chat/[id]/page.tsx:87,121-158`, `app/curricula/[id]/page.tsx:36`):**
       - `GET /api/chats/[id]?view=stats` calls `getChatForView(id)` (decoding every message + every `>16 KB` heavy tool detail!) just to return `turns` and `sessionCost`.
       - `GET /api/chats/[id]?tailLimit=N` calls `getChatForView(id)` (full history!), calls `getChatForView(id)` a **second time** if a plugin question/problem is pending, and calls `getChatTail(id)` a **third time**!
       - `app/chat/[id]/page.tsx` SSR hydrates `rehydrateHeavyDetails: true` across ALL historical messages of a 100+ turn lesson before slicing to `SSR_TAIL_LIMIT = 20` and discarding prefix payloads; `app/curricula/[id]/page.tsx` loads 100% of the architect chat with zero tail limit.
    2. **63-File Circular Import Cluster & 178 Flat Root Components (`components/*.tsx`, `eslint.config.mjs:67-102`):**
       - **178 files** sit directly in `components/*.{ts,tsx}` outside ESLint's 6-domain Scope Rule zones (`room/`, `curricula/`, `sky/`, `sidebar/`, `home/`, `platform/`).
       - Tarjan SCC analysis confirms **4 cycles in `components/**`**, dominated by a **63-file Strongly Connected Component** (entangling `plugin-chrome`, `composer-actions`, `global-search-*`, `sidebar/*`, `sky/chain-table-row`, `delete-*-dialog`, etc.) plus **6 internal cycles in `src/`**, defeating domain isolation and route-level tree-shaking! (`import/no-cycle`, `react-hooks/exhaustive-deps`, and `@typescript-eslint/no-floating-promises` are all absent from `eslint.config.mjs`.)
    3. **1,000-Line Ceiling Clustering (45 Files ≥ 800 LOC, 18 Files 900–999 LOC):** Core controllers (`session-model.ts` 987, `classroom-phrases.ts` 986, `chat-codec.ts` 984, `curriculum-mastery.ts` 981, `electron/main.cjs` 975, `corpus-compilation.ts` 966, `graph-canvas-renderer.ts` 965, `store/curricula.ts` 958, `server/curricula.ts` 957, `use-chat-room-model.ts` 956 with 47-prop `ChatProps`, `embeddings.ts` 951, `chat-transcript.tsx` 944, `curriculum-step-sheet.tsx` 941, `chat.tsx` 940, `store/chats.ts` 922, `schema-migrations.ts` 917, `dock-overlay.tsx` 917, `curriculum-atlas-primitives.tsx` 907) sit packed right below 1,000 LOC—indicating file-splitting by line count rather than cohesive responsibility.
    4. **Type-Safety & CI Blind Spots:** Root `tsconfig.json:47-51` and `.github/workflows/ci.yml` exclude `plugins/` (hiding the broken `drawing-pad` TS error and all plugin unit tests); **19 `electron/*.cjs` files (2,699 LOC)** are ignored by both ESLint and TypeScript (`no // @ts-check`); `plugins/flashcards` (~2.1k LOC) is untyped JS.
    5. **SQLite WAL, Orphan Blob GC & Process Cleanup Seams:**
       - No periodic `PRAGMA wal_checkpoint(PASSIVE/TRUNCATE)` or `PRAGMA optimize` (in `smoke-data/`, WAL reached `4.4 MB` beside a `20.1 MB` DB).
       - `sweepOrphanBlobs()` (`C15`) is unscheduled and runs 4 synchronous full-table `LIKE` scans on every delete; `graph_positions` leaks orphans (`48` rows in `data-smoke`).
       - `electron/main.cjs:364-377` (`killServer()`) sends `SIGTERM` + 3s `SIGKILL` **without `taskkill /PID /T /F` on Windows**, risking orphaned server descendants (ACP/CLI/test runners/browser-service) on exit, and its 3s timer cannot fire inside `process.on("exit")`.
       - `next.config.ts:44-144` & `scripts/build-server.mjs:83-163` depend on fragile manual `outputFileTracingIncludes` lists and post-trace symlink flattening for Windows NSIS 7za.
       - Minor hygiene: duplicate re-export `./unit-room-projection.ts` (`src/core/index.ts:54-55`); 257 empty/silent `catch` blocks across the codebase.
- **SOTA Rating:** **7.4 / 10** · **Confidence:** **93%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Eliminate full-transcript `getChatForView` calls on tail, SSR, stats, and Discuss paths first (huge immediate win for 100+ turn lessons).
  - Systematically break the 63-file component SCC and 6 `src/` cycles, fold the 178 flat `components/*.tsx` files into explicit `platform/` vs. feature scopes, turn on `import/no-cycle` + `react-hooks/exhaustive-deps` + per-plugin `tsc`/tests + `// @ts-check` on `electron/*.cjs` in CI.
  - Add clean SQLite WAL maintenance, scheduled indexed blob GC, and deterministic Windows process-tree shutdown.
- **Architect Accountability Questions:**
  1. How should `ChatStore` serve SSR tail hydration, `?tailLimit=N`, `?view=stats`, and Discuss pagination in strict $O(\text{limit})$ SQLite I/O without ever decoding prefix heavy details?
  2. What clean architectural refactor breaks the 63-file `components/` SCC and shrinks 47-prop `ChatProps` without churn for churn's sake?
  3. How will Windows process-tree teardown (`killServer`), WAL checkpointing, and CI coverage of `plugins/` + `electron/` be made fail-closed?

---

#### Cog `C22` — Desktop Distribution, App Icons, Installer/Uninstaller, Security & Git Public Readiness
- **Footprint & Actors:** `electron/{main,preload,menu,context-menu,security-helpers,appearance-chrome,owned-temp-file,window-expansion,server-title-guard}.cjs`, `electron-builder.yml`, `scripts/{build-icons,build-server,sync-electron-deps,verify-release}.mjs/.ts`, `app/icon.svg`, `build/`, `package.json`, `LICENSE`, `README.md`, `AGENTS.md`, `.gitignore`, `.github/workflows/ci.yml`, `src/server/desktop-access.ts`, `proxy.ts`, `scripts/browser_fetch.py`.
- **Explicit & Implicit Cheques:**
  1. *Polished cross-platform App Icons:* Crisp, brand-faithful icons across browser tab, Windows taskbar/installer/uninstaller, macOS dock/DMG, Linux desktop entry, and notifications/tray.
  2. *Trustworthy Install, Update, Migrate & Uninstall:* Clean installer without scary unsigned warnings (or transparent open-source guidance), working auto-updater, lossless userData migration where applicable, and honest uninstaller handling user data (`%APPDATA%\Chalk & Sky\`).
  3. *Git Public Readiness & Defense-in-Depth Security:* Clean open-source repo (`AGPL-3.0`), accurate README & third-party notices, zero leaked secrets/local paths/legacy branding, hardened subprocesses & local auth.
- **Current Forensic State & Empirical Truth (`main` (`v1.0.0-beta`)):**
  - *Genuine strengths:* Hardened Electron `BrowserWindow` (`contextIsolation`, `sandbox`, `!nodeIntegration`, `webSecurity`, `<webview>` blocked, IPC sender/origin validation), 256-bit per-launch `x-learnharness-desktop` capability, SSRF DNS-pinning across Node & Python, fail-closed `build-server.mjs` secret/DB refusal gates, and clean `.gitignore` (0 tracked secrets/DBs).
  - *Verified P0/P1 Gaps Blocking Public Beta-1 Distribution:*
    1. **App Icons (`scripts/build-icons.mjs`, `app/icon.svg`, `build/`):**
       - Ships ONLY `app/icon.svg`, Windows `build/icon.ico`, and single `build/icon.png` (`512px`).
       - **Zero macOS `build/icon.icns`** (`electron/main.cjs:406-407` skips `icon` on `darwin` → default Electron logo!).
       - **Zero Linux multi-size PNGs** (`build/icons/{16..512}x*.png`), **zero `public/favicon.ico` / `apple-touch-icon.png`**, **zero Electron Tray icon**.
       - Hardcodes a dark Chalk badge (`#242a26 → #181c1a`) regardless of Paper default brand, and parses `app/icon.svg` with fragile regex `/<g\b[^>]*>([\s\S]*?)<\/g>/i`.
    2. **Installer, Uninstaller & Auto-Updater (`electron-builder.yml`, `electron/main.cjs:506-662`):**
       - **Windows x64 ONLY:** Zero `mac:` config (no DMG/notarization/entitlements), zero `linux:` config (no AppImage/deb despite `"desktopName": "chalk-and-sky.desktop"` in `package.json:9`).
       - **Unsigned binary:** Zero code-signing config → Windows SmartScreen warning on every fresh install.
       - **Auto-updater permanently disabled in every packaged build:** Full `electron-updater` IPC/UI/logging is wired and shipped in `app.asar`, **yet `electron-builder.yml` has NO `publish:` block**—so `app-update.yml` is never generated and `setupAutoUpdater()` (`main.cjs:617`) logs `"no update feed configured — updater disabled"` on every boot!
       - **Uninstaller silently abandons user data & plaintext secrets:** Standard NSIS with no `deleteAppDataOnUninstall` and no custom `.nsh` prompt—uninstalling leaves `%APPDATA%\Chalk & Sky\` (`workbench.db`, blobs, logs, **plaintext `auth.json`**, OAuth credentials) behind on disk with zero user choice or notice!
       - **Incomplete legacy userData migration helper (`electron/security-helpers.cjs:71-104`):** Copies `data/`, `auth.json`, `chatgpt-credentials.json`, `window-state.json`, **but omits `plugins-state.json`, `github-copilot-credentials.json`, and `xai-credentials.json`!**
    3. **Git Public Readiness:**
       - **Missing consolidated root `THIRD-PARTY.md` / `NOTICE`** (notices scattered across 6 subdirectories while shipping AGPL-3.0 + bundled fonts/WASM/FSRS).
       - **Stale `README.md`:** Still reads `"Chalk & Sky (Personal Workspace Build)"`, claims `workbench.db v8` (actual `v13`), claims "5 core plugins including Competitive Arena (with Neovim bridge)" (contradicting `PRODUCT.md`), omits `curl_cffi` Python dep. `AGENTS.md` is 17-line Next.js boilerplate.
       - **Package & user-facing naming leaks:** `package.json` still has `"name": "chalk-and-sky"`, `"homepage": ""`, `"private": true`, missing `"repository"`/`"bugs"` (`verify-release.ts:53` hardcodes `"chalk-and-sky"`). **User-facing HTTP 403 error strings** in `src/server/desktop-access.ts:62,76` still read `"Chalk & Sky"`! `50` hits for `learnharness` and `29` hits for `chalk-and-sky`/`chalk-and-sky` remain; one fixture carries `/Users/amos/Downloads/...` (`tests/fixtures/golden-data/...:3055`). Internal planning files (`.impeccable/*`) sit tracked at repo root.
       - **CI blind spots (`.github/workflows/ci.yml`):** Never runs plugin `tsc`, never runs plugin unit tests, never runs macOS, never builds/smokes `electron-builder` packaging.
    4. **Security Hardening Gaps:**
       - **P0 BYOK key leak in `competitive-arena/src/python-runner.ts:42-54`** (`C20`) + **OOM buffering in `scripts/browser_fetch.py:298-323`** (duplicated in `competitive-arena`, buffers full body in RAM before checking 5 MiB limit; plus untracked `scripts/__pycache__/`).
       - **Plaintext `auth.json` on Windows:** Windows ignores POSIX `0o600` file modes; BYOK API keys sit in plaintext JSON without Electron `safeStorage` / OS Credential Manager encryption.
       - **Loopback CSP allows `'unsafe-inline'`** for `script-src` and `style-src` (`electron/security-helpers.cjs:16-24`).
       - **Browser-only CSRF edge (`desktop-access.ts:68-77`):** Mutating API requests lacking *both* `Origin` and `Sec-Fetch-Site` headers are permitted in browser-only mode.
- **SOTA Rating:** **4.9 / 10** *(Electron sandbox/IPC ~8.5; Packaging, Updater, Uninstaller, Icons & Public Readiness ~3.5)* · **Confidence:** **95%**.
- **Directional Nudges *(Non-Prescriptive)*:**
  - Make **public release honesty** non-negotiable: either wire a real GitHub Releases `publish:` feed so `electron-updater` works (or hide update UI cleanly when unconfigured), add an explicit NSIS uninstaller prompt (*"Keep my study library & Sky data"* vs *"Remove everything including saved API keys"*), decide explicit Beta-1 OS matrix (Windows-first documented honestly vs. macOS/Linux `.icns`/DMG/AppImage parity), and consider Electron `safeStorage` for BYOK keys in desktop mode.
  - Scrub every user-facing `"Chalk & Sky"` string, update `README.md` to match `v13` reality, consolidate `THIRD-PARTY.md`, deduplicate `browser_fetch.py` with streaming byte limits, and expand CI to cover plugins & packaging.
- **Architect Accountability Questions:**
  1. What is the exact Beta-1 public distribution contract (OS targets, signing/SmartScreen posture, update channel, uninstaller data-retention prompt, and Electron `safeStorage` for `auth.json`)?
  2. Which internal `learnharness` identifiers (`LH_*`, `learnharness-plugin-api`) must stay stable for data/plugin compatibility vs. which MUST be cleaned before opening the Git repository publicly?
  3. How will CI enforce zero regressions across core + all plugins + Electron packaging?

---

## 4. Cog `CW` — The Weave Itself (Chalk & Sky's Epistemic Product Moat)

> *Every individual cog `C01`–`C22` is a largely solved industry problem. The **Weave (`CW`)**—how those 22 cogs interlock to create an honest, calm, two-loop human study instrument—is Chalk & Sky's irreplaceable product moat. Yet the Weave itself must be audited as ruthlessly as any cog.*

### 4.1 What Makes Chalk & Sky Unmistakably Chalk & Sky (Our Genuine Moat)

Across the competitive landscape (ChatGPT/Claude wrappers, NotebookLM, Obsidian, Anki, Math Academy, Khanmigo), **no single product unites these seven intertwined signatures**:

1. **The Quiet Study Desk Aesthetic (`C01` × `C02` × `C08`):** Warm cotton Paper + quiet evening Chalk, five typographic voices separating Teacher (`Literata`), Student (`Google Sans Flex` in OKLCH `--ink` immune from grading hue collision), Chrome (`Google Sans`), Code (`JetBrains Mono`), and Hand-Drawn Maps (`Shantell Sans`), with **zero XP, zero streaks, zero confetti, zero developer jargon on the learning canvas**.
2. **Epistemic Honesty as Architecture (`C08` × `C10` × `C12` × `C13`):** The core doctrine *"A capability without evidence is untested, not absent"* is enforced in **code**, not merely prompted—cold-retrieval Practice and zero-hint Skip Challenge strictly gate `solid` mastery; Lesson checks never rubber-stamp mastery; `modelSolution` stays sealed until verdict; `"One Sheet, One Place"` protects settled verdicts from modal ambush; two-plane `sky_node_evidence` distinguishes passive exposure from active comprehension and cold retrieval.
3. **Socratic Inner Loop Preserved at SOTA Cache Efficiency (`C08` × `C16` × `C17`):** Unified Lesson keeps Prober → PlanTree → Teacher inside one byte-identical `L0–L3` prefix achieving `91.5%–99.5%` follow-up KV-cache hits on stateless APIs while preserving LearnHarness's uncompromising anti-sycophantic craft (`0` tokens altered across 8 bedrock files).
4. **Source-Grounded, Learner-Co-Designed DAG Curricula (`C11` × `C12` × `C15`):** Unlike fixed walled-garden curricula (Math Academy) or shallow PDF chatbots (NotebookLM), learners drop *any* textbook, scanned PDF, or 118-file study folder onto the desk, co-shape a DAG with a live Architect, inspect Ghost Patches with objective-preserving Jaccard reconciliation, and study across weeks with live handover packets (`[Prior Lesson Handover]`, `[Curriculum update]`).
5. **Spoiler-Sealed Margin Dialogue (`C09`):** Anchored Side Notes with zero-DOM-mutation `CSS.highlights`, deterministic solution/answer stripping, `<10ms` local FTS5 grounding, and automatic main-board whisper sync—giving learners a "colleague at the next desk" without derailing the lesson or spoiling open problems.
6. **Multimodal Hands-On Desk (`C02` × `C03` × `C20`):** Voice dictation with live RMS meter, Drawing Pad vector sketches graded directly by vision models (`54` real images in `data-smoke`!), live TikZ/SMILES/ABC/Mermaid/interactive HTML exhibits, and re-parentable CodeMirror coding workbenches—all sharing one desk.
7. **100% Local-First Sovereignty & Multi-Provider Freedom (`C16` × `C21` × `C22`):** Single relocatable `LH_DATA_DIR`, zero cloud lock-in, zero telemetry, zero native SQLite compilation (`node:sqlite` WAL `v13`), and freedom to mix BYOK APIs, Antigravity ACP, Claude Code CLI, ChatGPT/OAuth, and local Ollama embeddings.

### 4.2 Where the Top-Down Weave Is Currently Fraying (Honest Critique of `CW`)

Measuring the Weave not by its **intent** (`9.5/10`) or **inner-loop prose feel** (`8.8/10`), but by its **delivered cross-cog coherence at `main` (`v1.0.0-beta`)**:

1. **The Outer Epistemic Loop Is Only Half-Closed:**
   - The learner puts **high-signal epistemic inputs** into the Inner Loop (`79%` Confidence ratings, `41%` Thinking Notes, `54` Sketches, `23` Side Note threads, `10` Practice sittings).
   - **Yet the Outer Loop silently drops half of them:** Confidence has `0` deterministic consumers (`C08`); Side Notes and Practice problem/solution statements are invisible to Sky extraction (`C09`, `C10`); Sky canvas renders mastery **100% invisibly** (`C13`); Practice → Add to Sky breaks across 6 layers (`C10`); Spaced Repetition ships **OFF by default** with zero FIRe/FSRS (`C12`). The Two-Loop promise is therefore ~65% connected today.
2. **Trust Fractures From Unkept Local Promises:**
   - A learner's deep trust in a calm instrument shatters fast when small promises break: `"Context limit reached — tidy room memory"` with no button (`C18`); `"Mod+K model · Shift+Tab thinking"` tooltip that lies (`C03`); `"Retry indexing"` returning HTTP 403 (`C15`); `"Load more"` fetching the same 30 items (`C14`); turning Your Sky OFF and seeing it leak in 10 places (`C07`); clicking `"Complete"` curriculum reading `"4 of 5 solid"` (`C12`); drawing a first stroke and watching it vanish (`C20`).
3. **Asymmetry Between Rooms Breaks "One Soil, One Potter":**
   - Home ≠ In-Room Composer (`C04` vs `C03`/`C08`); Standalone Chat Materials ≠ Curriculum Materials (`C15`); Free Recall ≠ MCQ (`C08`); Discuss ≠ Lesson SSR pagination (`C11` vs `C21`); `InlineRichText` ≠ `Streamdown` (`C02`); `NarrowRoomNav` ≠ `RoomRail` (`C06`). Every asymmetry makes the app feel *assembled in waves* rather than *carved from one block*.
4. **Top-Down Patching Induced Structural Coupling:**
   - The 63-file component SCC across 178 flat `components/*.tsx` files (`C21`) and 18 core files jammed at 900–999 LOC are direct scars of top-down weaving without bottom-up modular interfaces.

### 4.3 Weave Rating & Guardrails for Independent Cog Architects
- **Current Weave (`CW`) SOTA Rating:** **7.7 / 10** *(Vision & Inner-Loop Soul: ~9.0; Cross-Cog Contract Coherence & Outer-Loop Closure: ~6.4)* · **Confidence:** **88%**.
- **Six Non-Negotiable Weave Invariants (Every Cog Architect MUST Preserve):**
  1. **Zero Gamification & Zero Jargon:** Never solve visibility/mastery/spacing with XP, streaks, confetti, loud colored alert banners, or raw internal slugs/tool names/JSON on the classroom canvas.
  2. **Zero Pedagogy Lobotomy:** Never alter the 8 LearnHarness bedrock prompt files, soften Socratic probing/anti-sycophancy, or break `PREFIX_TOKEN_CEILINGS` / `sha256(systemPrompt + tools)` KV-cache invariance.
  3. **Epistemic Honesty Over Convenience:** Exposure ≠ Comprehension ≠ Cold-Retrieval Mastery; never rubber-stamp skipped/hinted mastery or hide real uncertainty.
  4. **One Surface, One Authority:** Shared primitives live once in `components/platform/` and `src/core/`—no architect may invent a cog-local modal, dropdown, markdown renderer, or focus trap.
  5. **Strict Hexagonal Discipline:** Respect the 4-layer ESLint import law (and tighten it by dissolving the flat `components/` root, never bypassing it).
  6. **Local-First Sovereignty:** Zero telemetry, zero silent third-party data exfiltration (explicitly adjudicate `fetchViaJina` in `C17`!), zero cloud lock-in.

---

## 5. $N \times N$ Interaction Topology

Real Beta-1 failures rarely stay inside one cog; they erupt at **inter-cog edges** where Cog A writes an implicit assumption that Cog B quietly breaks.

### 5.1 Critical Cross-Cog Interaction Matrix (Domain × Domain)

*Legend: **H** = Hard runtime/data coupling · **F** = Active friction / verified seam · **S** = Shared primitive/token contract · **·** = Minimal/none*

| Producer ↓ / Consumer → | `C01` Theme | `C02` Render | `C03` Input/KB | `C04` Home | `C05` Nav | `C06` Sidebar | `C07` Settings | `C08` Lesson | `C09` Side/Cite | `C10` Practice | `C11` CurrUI | `C12` CurrSM | `C13` Sky | `C14` Search | `C15` Files | `C16` LLM/KV | `C17` Harness | `C18` Compact | `C19` Titler | `C20` Plugins | `C21` DB/Perf | `C22` Pkg/Sec |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **`C01` Theme/Calm** | — | **F** | S | **F** | S | **F** | **F** | S | **F** | S | S | · | **F** | S | S | · | · | S | · | **F** | · | **F** |
| **`C02` Render/Exhibits** | S | — | · | S | · | · | · | **F** | **F** | S | S | · | **F** | **F** | **F** | H | · | · | · | **F** | · | · |
| **`C03` Input/Mic/KB** | S | · | — | **F** | **F** | **F** | **F** | **F** | **F** | S | S | · | **F** | S | S | · | · | · | **F** | **F** | · | **F** |
| **`C04` Home** | S | · | **F** | — | **F** | **F** | **F** | H | · | H | H | S | **F** | · | **F** | S | · | · | **F** | **F** | S | · |
| **`C05` Nav/Loaders** | S | · | **F** | **F** | — | S | S | **F** | S | S | **F** | · | **F** | **F** | · | · | · | · | · | S | S | **F** |
| **`C06` Sidebar/Notebooks** | **F** | · | S | **F** | **F** | — | S | S | · | **F** | **F** | **F** | **F** | S | · | · | · | · | **F** | **F** | **F** | · |
| **`C07` Settings/Flags** | **F** | S | **F** | **F** | · | **F** | — | S | **F** | S | S | **F** | **F** | **F** | S | **F** | **F** | **F** | S | **F** | · | **F** |
| **`C08` Lesson** | S | **F** | **F** | S | **F** | S | S | — | **F** | H | H | **F** | **F** | S | **F** | H | H | **F** | **F** | **F** | **F** | · |
| **`C09` Side/Citations** | **F** | **F** | **F** | · | **F** | · | S | **F** | — | H | H | S | **F** | S | S | H | S | **F** | · | · | S | · |
| **`C10` Practice** | S | S | S | S | S | **F** | S | H | H | — | **F** | **F** | **F** | S | **F** | H | H | **F** | S | **F** | S | · |
| **`C11` Curr UI/Discuss** | S | S | S | S | **F** | **F** | S | H | H | **F** | — | **F** | S | S | **F** | H | **F** | H | **F** | · | **F** | · |
| **`C12` Curr SM/Rep** | · | · | · | **F** | · | **F** | **F** | **F** | S | **F** | **F** | — | **F** | S | H | · | H | H | · | · | H | · |
| **`C13` Your Sky** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | S | **F** | — | **F** | **F** | · | H | H | · | **F** | **F** | · |
| **`C14` Search/Vectors** | · | **F** | · | · | **F** | S | **F** | · | S | · | S | S | **F** | — | **F** | · | H | · | · | · | **F** | · |
| **`C15` Files/Corpus** | · | **F** | S | **F** | · | · | **F** | **F** | S | **F** | **F** | H | **F** | **F** | — | H | **F** | · | **F** | · | **F** | S |
| **`C16` LLM/KV/SSE** | · | H | · | S | · | S | **F** | H | **F** | H | H | · | H | · | H | — | **F** | **F** | **F** | S | **F** | **F** |
| **`C17` Harness/Tools** | · | S | · | · | · | · | **F** | **F** | S | **F** | **F** | H | H | H | **F** | **F** | — | **F** | S | **F** | S | **F** |
| **`C18` Compaction** | · | · | · | · | · | · | **F** | **F** | **F** | **F** | H | H | H | · | · | **F** | **F** | — | · | **F** | H | · |
| **`C19` Auto-Titler** | · | · | · | **F** | · | **F** | S | **F** | · | S | **F** | · | · | · | **F** | H | **F** | · | — | **F** | **F** | · |
| **`C20` Plugins** | **F** | **F** | **F** | **F** | S | **F** | **F** | **F** | · | **F** | · | · | **F** | · | S | S | **F** | **F** | **F** | — | **F** | **F** |
| **`C21` DB/Perf/Arch** | · | · | · | S | S | **F** | · | **F** | S | S | **F** | H | **F** | **F** | **F** | **F** | S | H | **F** | **F** | — | **F** |
| **`C22` Pkg/Icons/Sec** | **F** | · | **F** | · | **F** | · | **F** | · | · | · | · | · | · | · | S | **F** | **F** | · | · | **F** | **F** | — |

### 5.2 The 10 Highest-Blast-Radius Cross-Cog Collision Edges

```mermaid
flowchart LR
    E1["C10 Practice ↔ C13 Sky ↔ C06 Sidebar"] ---|"6-layer Practice→Sky split-brain"| R1["Hidden chains, blind extractor, broken delete"]
    E2["C16 AGY ACP ↔ C18 Compaction ↔ C08 Header"] ---|"usage:0 + summed stepSpan"| R2["Blank/100%-pinned memory bar + phantom Tidy button"]
    E3["C07 Settings ↔ 10 Surfaces (C04/C06/C13/C14)"] ---|"graph.enabled & scopes ignored"| R3["Toggled-off features keep running & writing SQLite"]
    E4["C04 Home ↔ C20 Drawing Pad ↔ C19 Titler"] ---|"Draft stash + async load-draft + deriveTitle"| R4["First stroke dropped, raw JSON opening, dead Architect titler"]
    E5["C02 Render ↔ C08 Lesson ↔ C09 Side ↔ C14 Search"] ---|"InlineRichText vs Streamdown"| R5["Student ink breaks on bold, $x$ in code, Search drops highlights"]
    E6["C12 State Machine ↔ C11 Folio ↔ C06 Sidebar"] ---|"bypassed denominator + frozen nowMs"| R6["'Complete' at '4 of 5 solid' + stale revisit badges"]
    E7["C05 Nav ↔ C03 Keyboard ↔ C22 Electron Menu"] ---|"Capture click + OS accelerators + router.push"| R7["8s lockout trap, typing keys hijacked, zero scroll restore"]
    E8["C15 Files ↔ C14 Vectors ↔ C21 SQLite Blobs"] ---|"450v400 chunks + 403 refresh + unscheduled GC"| R8["Double-chunking, browser retry 403, full-cache flush, blob leaks"]
    E9["C20 Plugins ↔ C22 Security/Packaging ↔ C21 CI"] ---|"Benched Arena in bundle + plugins excluded from tsc"| R9["BYOK API keys leaked via process.env + broken drawing-pad TS"]
    E10["C08 Confidence/Recall ↔ C12 Mastery ↔ C13 Sky"] ---|"Cosmetic confidence + stale explain card + invisible canvas"| R10["Outer epistemic loop drops 79% confidence & hides mastery"]
```

1. **`C10` × `C13` × `C06` (Practice → Sky 6-Way Split-Brain):** `ChatHeader`/`SkySyncPill` & `/extract` allow Practice charting while `session-modes.ts` (`writesToSky: false`) blinds `coverage.ts`, hides chains in `ChainTable`, disables cascade delete in `DeleteSessionDialog` with false copy, and omits Sidebar `CoverageMenuBlock`.
2. **`C16` × `C18` × `C08` (AGY ACP × Room Memory × Compaction):** ACP's `usage: 0` intermediate steps and summed multi-step RPC tokens (`acpUsageStepSpan`) collide with `measuredContextTokens()` ignoring both fields—creating either a blank or falsely 100%-pinned Room Memory bar, while `turn-error-banner` tells the learner to click a non-existent `"tidy room memory"` button.
3. **`C07` × `{C04, C06, C13, C14, C17}` (Feature-Flag Leakage):** `graph.enabled = false` leaks across 10 surfaces (including SQLite writes and embedding rebuilds); `embeddings.scopes.*` is ignored by `enquiry.ts`; `visual = false` strips `show_image` guidance while keeping `show_image` mounted.
4. **`C04` × `C20` × `C19` × `C15` (Home Draft Launch Pipeline):** Home's Enter-at-rest discards dropped files/drawings; Drawing Pad's async `load-draft` wipes first strokes and Home flattens sketches into un-previewable/un-editable PNGs; `opening-prompt.ts` corrupts image-only launches into raw JSON text; `deriveCurriculumTitle` kills Architect Turn-1 auto-titling; cancelled browser composer drops orphan `chat_sources`.
5. **`C02` × `{C01, C08, C09, C13, C14}` (Two-Parser Rendering Fault Line):** `InlineRichText` vs. `Streamdown` causes Student `--ink` breakage on bold/italic, `$x$` inside backticks parsed as KaTeX, missing lists in main student messages vs. missing `PathText` chips in Side-Chat, inline-vs-block Sky peek drift, and `HighlightedClassroomText` dropping `<mark>` on underscores.
6. **`C12` × `{C11, C04, C06}` (Status & Temporal Synchronization):** `bypassed` denominator divergence (`"Complete"` vs `"4 of 5 solid"`), frozen `nowMs` on mount across 4 views, `FolioDeskSlip` hiding cross-chapter dependencies, and banked problem clicks bypassing `findResumableUnitSession` via hardcoded `fresh: true`.
7. **`C05` × `C03` × `C22` (Navigation, Focus & Electron Input Hijacking):** Electron menu accelerators preempt `isTypingSurface` and user rebinds; capture-phase `navigation-pending` arms an 8s overlay on React-cancelled links; `goBack`/`goForward` push duplicate history with zero scroll restore; cold SSR flashes an opaque curtain on `/chat/[id]`; `SideThreadPopover` (`zIndex: 60`) paints over `z-50` tooltips.
8. **`C15` × `C14` × `C21` (Corpus Ingestion → Vector Scaling → Blob GC):** Browser-only `"Retry indexing"` hits HTTP 403; 450-token chunks hit 400-token embedder splitting; every chunk write flushes the entire `corpus_chunk` vector cache; `Ctrl+K` `loadMore` clamps at 30; `sweepOrphanBlobs` skips recent deletes and scans 4 tables via `LIKE` synchronously on every delete.
9. **`C20` × `C22` × `C21` (Plugin Governance, Security & Release Gate):** Benched `competitive-arena` ships inside every installer while leaking full `process.env` BYOK keys to Python; `coding-questions` is disabled by default despite `PRODUCT.md`; `plugins/` are excluded from root `tsc` and CI, hiding an active TS compile error in `drawing-pad`.
10. **`C08` × `C09` × `C12` × `C13` (Epistemic Signal Drop-Off):** Learners provide 79% Confidence ratings, 41% Thinking Notes, 54 Sketches, and 23 Side Threads, yet Confidence is 0% deterministically consumed, Free Recall `AnsweredCard` ignores `record_explanation_grade`, Side Notes can't reach Sky, Sky canvas hides mastery, and Spaced Repetition ships OFF with zero FIRe/FSRS.

---

## 6. End-to-End User-Journey Stress Tests

Tracing five realistic journeys end-to-end across `main` (`v1.0.0-beta`) exposes where serenity, trust, and continuity actually break in the learner's hands.

### Journey 1 — Fresh Desktop Learner: First Lesson with Sketch, Confidence, Side Notes, Sky & Delete
1. **Install & Boot (`C22` → `C04`):** Downloads Windows NSIS installer → hits unsigned **SmartScreen warning**. Opens Paper Home → `coding-questions` is **silently disabled** despite `PRODUCT.md`; updater logs *"disabled — no update feed configured."*
2. **Compose with Sketch (`C04` → `C20` → `C19`):** Opens Draw on Home, immediately draws a free-body diagram → **async `load-draft` overwrites the first stroke!** Presses `Ctrl+Z` → **dead** in Home draft mode. Clicks Done → Home flattens to static PNG that **cannot be clicked to preview or reopened to edit**. Accidentally taps `Enter` while focus is outside textarea → **Home clicks "Pick it back up" or abandons draft!** If launched sketch-only (`text === ""`), `opening-prompt.ts` **corrupts `text` into raw JSON**, and Auto-Titler silently abandons if Turn 1 is a text-less `probe`.
3. **Interactive Lesson (`C08` → `C02` → `C09`):** Answers MCQ with `90%` Confidence and types `**bold**` insight + bullet list in Thinking Note → **`**bold**` snaps from Student `--ink` to Teacher black** and bullet list renders as raw text; Confidence is never tracked deterministically. Opens Side Note in floating popover → hovering `<Hint>` triggers **paints tooltips behind the popover (`z-50 < z-60`)**; quoting an earlier segment fails with HTTP 400.
4. **Add to Sky & Search (`C13` → `C14` → `C02`):** Clicks `"Chart stars now"` → opens `/knowledge` → stars appear, **but mastery is visually invisible on the canvas**; drags Electron window to external 2× monitor → canvas stays at stale DPR. Presses `Ctrl+K` to search a `snake_case` term → **`HighlightedClassroomText` cancels `<mark>` highlighting**; clicks `"Load more"` past 30 hits → **fetches the exact same 30 hits forever**.
5. **Delete (`C13` → `C21` → `C15`):** Deletes the lesson → `graph_positions` leaks orphaned coordinates; freshly deleted blobs within 5m grace window skip `sweepOrphanBlobs` and remain on disk indefinitely.

### Journey 2 — Multi-Week Self-Directed Learner: Visual PDF / Study Folder Curriculum (`v13` Live Echo)
1. **Attach & Draft (`C15` → `C19` → `C11`):** Drops a 118-file folder or visual PDF on Home Curriculum mode → `deriveCurriculumTitle` sets a truncated filename, **killing Turn-1 Architect auto-titler**. Clicks `View full map` before activation → **every step card is dead/unclickable**, impossible to review objectives before committing!
2. **Study Path & Cross-Chapter Navigation (`C11` → `C12` → `C06`):** Enters Folio → `FolioDeskSlip` **hides cross-chapter prerequisites/unlocks**; bypasses 1 known unit → later finishes the remaining units and sees **`"Complete"` alongside `"4 of 5 solid"`** on Home, Sidebar, and TopBar! Tries to organize Curricula into Notebooks → **unsupported**.
3. **Practice, Banked Problems & Practice → Sky (`C10` → `C13`):** Clicks a banked problem in `StepSheet` → hardcoded `fresh: true` **spawns a duplicate Practice chat** instead of resuming! Needs a hint during Skip Challenge → **no UI cue shows current `R0–R5` rung** or warns that 1 nudge invalidates the whole test-out. Has a breakthrough in Practice, clicks `SkySyncPill` `"Chart stars now"` → extractor is **blind to `problem`/`modelSolution`/`practice-thinking`**, Sky's **Chain Table hides Practice-born chains**, and deleting the sitting later **refuses to remove those stars while claiming "Your Sky is untouched."**
4. **Spaced Revisit & Discuss Surgery (`C12` → `C11` → `C17`):** Unless the learner hunted down Settings → Curricula and flipped `spacedRevisits` ON, **zero timed revisits ever appear** (and leaving the tab open across midnight never refreshes `nowMs`). Opens Discuss to adjust all 12 steps → `app/curricula/[id]` eagerly loads 100% of messages with no `SSR_TAIL_LIMIT`; Architect fires **11 sequential `curriculum_inspect` calls** burning `345k` cached tokens; after approving a patch, learner wants to revert → **`curriculum_revisions` has zero UI and zero rollback**.

### Journey 3 — Power Sitting (60+ Turns): Compaction, AGY ACP, Model Switching & History Navigation
1. **Long Lesson Hydration (`C21` → `C05`):** Reopens a 100-turn lesson → `app/chat/[id]/page.tsx` hydrates **all 100 turns + heavy tool details** before slicing to `20`, while cold SSR flashes an opaque `roomCurtain` over already-rendered prose.
2. **AGY ACP & Context Pressure (`C16` → `C18` → `C03`):** Hovering the model pill shows **false `"Mod+K model · Shift+Tab thinking"`**. During multi-step tool turns, AGY ACP logs `usage: 0` on parked steps and summed tokens across steps → **Room Memory meter goes blank or falsely pins at 100%**. Sends an oversized sketch on warm Path 2 → **skipped instead of downscaled**. Context limit hits → banner says **"tidy room memory or switch models"**, but **no manual compaction button exists!** Auto-compaction runs → if an active Practice `problem` has accumulated >20k tokens of coaching, the **unconcluded problem & `modelSolution` fall before the cut** and vanish from `extractSessionInvariants()`.
3. **Cross-Room Navigation (`C05` → `C03`):** Clicks Back (`Alt+←`) while editing text in Electron → **OS menu accelerator hijacks cursor navigation inside the input!** Clicking Back calls `router.push` → **desyncs browser history and drops scroll position back to the top**.

### Journey 4 — Browser-Only Deployment vs. Desktop Uninstall & Migration
1. **Browser-Only Study (`C15` → `C22`):** Uploads a PDF whose compilation partially fails; clicks `"Retry indexing"` in `MaterialsPopover` → **HTTP 403 (`browser_only`)** because `corpus-refresh.ts:248` rejects browser-only before the blob-resume branch! Cancels a drafted browser PDF upload chip → **orphans `chat_sources` row on server**. Wants to import a URL or rename/inspect a material → **no UI**.
2. **Desktop Migration & Uninstall (`C22` → `C21`):** Legacy userData migration helper **drops `plugins-state.json` and Copilot/xAI OAuth creds**. User quits on Windows → `killServer()` sends `SIGTERM` without `taskkill /T /F`, risking orphaned child processes. User uninstalls via Windows Apps → NSIS **silently leaves `%APPDATA%\Chalk & Sky\` including plaintext `auth.json` API keys on disk** with zero warning or option.

### Journey 5 — Restraint & Honesty Torture Test (Toggles OFF, Free Recall, Narrow/Touch)
1. **Turn Your Sky OFF (`C07` → `C04` → `C06` → `C13` → `C14`):** Learner disables Your Sky in Settings → Home still shows Ambient Sky & `"Pick ideas from your sky"` & `"Or seed Your Sky from notes"`, Rail still shows `Sky`, `/knowledge` still works & imports stars, `Ctrl+K` still searches Sky, SQLite keeps writing `sky_node_evidence`, semantic rebuild keeps embedding Sky stars, and all 22 Sky sliders remain clickable!
2. **Switch to Free Recall (`C08`):** Switches Settings → Quizzing to `"Free recall"` → blanks out on a question and finds **no `"Not sure yet"` button**; submits a wrong explanation graded `passed: false` by `record_explanation_grade`, yet **`AnsweredCard` stays permanently green `"Compare with the key"`**!
3. **Narrow / Touch Viewport (`C06` → `C01`):** Opens app on a touchscreen or narrow window (`<760px`) → `NarrowRoomNav` drops plugin rooms, and **`SessionRow`'s `⋯` menu is 100% invisible** because it lacks `[@media(hover:none)]:opacity-100`.

---

## 7. Unbiased Problem-Cluster Framing (9 Systemic Root Causes)

Rather than handing Solution Architects a flat bag of 100+ disconnected bug tickets, these **9 systemic clusters** reveal the underlying architectural diseases shared across multiple cogs:

| Cluster | Systemic Disease | Cogs Implicated | Concrete Symptoms Explained by One Root Cause |
|---|---|---|---|
| **P1 — Unkept Contracts & Phantom Promises** | UI, copy, or APIs promise capabilities that downstream layers refuse, ignore, or never implemented. | `C03`, `C07`, `C09`, `C10`, `C14`, `C15`, `C18`, `C19`, `C22` | Phantom `"tidy room memory"` button; Practice→Sky 6-way split; `graph.enabled=false` 10-way leak; `embeddings.scopes` ignored; browser `"Retry indexing"` 403; broken `Ctrl+K` `loadMore`; `[note:]` always fails; false `"Mod+K · Shift+Tab"` tooltip; disabled `electron-updater`; dead Architect auto-titler; unclickable Draft full map. |
| **P2 — Second-Class Citizen Surfaces** | One concept is implemented cleanly in the flagship room (Lesson / Curriculum / Desktop) and degraded or forked in sibling rooms. | `C02`, `C04`, `C06`, `C08`, `C11`, `C15`, `C20` | Home vs In-Room Composer (no preview/annotate, flattened non-editable Draw); Free Recall vs MCQ (no verdict card, no `"Not sure yet"`, no confidence); Standalone Chat vs Curriculum Materials (no relink/URL); Discuss vs Lesson SSR pagination; `NarrowRoomNav` vs `RoomRail`; `SessionRow` vs `CurriculumSidebarRow` on touch; `InlineRichText` vs `Streamdown`. |
| **P3 — Closed-Loop Epistemic Signal Drop-Off** | High-value learner signals collected in the Inner Loop fail to propagate honestly into Outer-Loop mastery, spacing, and visualization. | `C08`, `C09`, `C10`, `C12`, `C13` | `79%`-used Confidence Meter has `0` deterministic consumers; Sky canvas hides mastery completely; `31%` of `sky_node_evidence` is coarse `unit_fallback`; Side Notes & Practice problem/solutions invisible to Sky extraction; Spaced Repetition OFF by default with zero FIRe/FSRS; `bypassed` denominator breaks numeric honesty. |
| **P4 — Write-Only & Orphaned Scaffolding** | Rapid feature waves built database tables, APIs, or React primitives that were never wired into complete user workflows (or never retired). | `C05`, `C07`, `C08`, `C10`, `C11`, `C14`, `C17` | `curriculum_revisions` (no UI/rollback); `learnerNotes` (no UI); `TeleportReturnChip` & `useNavigationDirtyGuard` (0 callers); `ReadingThinkingField` (gated invisible); `origin="generated-drill"` & `status="archived"`; `chat_message`/`side_note`/`study_note` unused vector types; `pi-run.ts` unused `transientRetries`; dead `appearance.sessionNameSerif`. |
| **P5 — Async Lifecycle, Hydration & Race Conditions** | Non-atomic async transitions, unguarded timers, or stale mount snapshots corrupt live interaction and visual calm. | `C04`, `C05`, `C06`, `C11`, `C12`, `C16`, `C19`, `C20` | `drawing-pad` async `load-draft` wiping active first stroke; capture-phase click 8s overlay lockout; cold-SSR curtain flash; double route+curtain animations; `AmbientSkyCanvas` empty picker flash; `Home` `isFreshWelcome` & Curricula `nowMs` frozen on mount; `sessions-sidebar` 240ms focus-steal; `opening-prompt` image-only JSON corruption; 2 stuck `done/pending` jobs. |
| **P6 — Multi-Provider Transport & Context-Accounting Skew** | Provider transports diverge on usage reporting, image budgets, cache TTLs, and process lifecycles—poisoning shared telemetry and compaction. | `C16`, `C17`, `C18` | AGY ACP 48–74% zero-token steps + dropped cancel usage + un-downscaled warm images + single-process blast radius; `measuredContextTokens()` ignoring ACP fields; Claude Code `cliContextWindow` ignored by compaction trigger + cold `end_turn` replay + unbounded process pool; ChatGPT stripping `prompt_cache_retention` & 0 retries; 11 foreground tools lacking 30s timeout; 11-call `curriculum_inspect` loop. |
| **P7 — Local Scale, Cache-Churn & Rendering Ceilings** | Algorithms that feel snappy at 20 items degrade quadratically or thrash full caches at real multi-book / multi-month scale. | `C13`, `C14`, `C15`, `C20`, `C21` | `getChatForView` 2–3× full deserialization on tail/SSR/stats/Discuss; Sky $O(N^2)$ ambient KDE, per-tick `measureText`, $O(N)$ hover alloc, $O(N^2)$ label culling, DPR blind spot; Vectors linear scan + full `corpus_chunk` cache flush on any write + 450v400 double-chunk; `rich-code-blocks` killing WASM TeX worker on syntax error + no persistent cache; unscheduled `sweepOrphanBlobs` doing 4× full-table `LIKE` scans; 48 orphan `graph_positions`; no periodic WAL checkpoint. |
| **P8 — Structural Coupling & Verification Blind Spots** | Top-down iteration bypassed architectural boundaries and left plugins, Electron, and untried product paths outside automated gates. | `C12`, `C17`, `C20`, `C21`, `C22` | 63-file circular import SCC across 178 flat `components/*.tsx` files + 6 `src/` cycles; 45 files ≥800 LOC (47-prop `ChatProps`); `plugins/` excluded from root `tsc` & CI (hiding `drawing-pad` TS break); 19 untyped `electron/*.cjs` files & untyped `flashcards`; missing `exhaustive-deps` & `import/no-cycle`; `0` live runs of Skip Challenge, Revisit, Free Recall, Claude, and real `compact()`. |
| **P9 — Public Release, Packaging & Security Readiness Gap** | Desktop-dev ergonomics have not yet crossed the bar for trustworthy public open-source distribution. | `C20`, `C22`, `C17` | P0 `competitive-arena` `process.env` BYOK key leak while still packaged in installers; `browser_fetch.py` OOM buffering + duplication; `fetchViaJina` third-party URL leak; Windows-only unsigned installer; missing `publish:` block disabling `electron-updater`; uninstaller silently leaving `%APPDATA%` + plaintext `auth.json`; missing `.icns`/Linux/favicon/Tray; missing root `THIRD-PARTY.md`; stale `README.md` (`v8`); user-facing `"Chalk & Sky"` 403 strings; Windows `killServer` tree leak. |

---

## 8. Complete 1-to-1 Traceability Matrix — Beta-1 Checkpoint Hardening Checklist

Every single item from the owner's Beta-1 Checkpoint Hardening list is mapped below to its owning Cog(s), Architect Track, verified status at `main` (`v1.0.0-beta`), and primary finding so no Solution Architect can sidestep any requirement.

| User Checklist Section & Item | Owning Cog(s) | Track | Verified Status (`main`) | Key Forensic Finding / Accountability Anchor |
|---|---|---|---|---|
| **APP EXPERIENCE** | | | | |
| 1. No jank anywhere (icons, texts, boxes, scrolls, buttons, cursors, conditional elements) | `C01`, `C05`, `C08` | A, B, C | **Partial** | 0.00px Paper↔Chalk & `BoardActivityRow` landed, **but** 20+ native `title=`, missing `cursor-pointer` buttons, `SideThreadPopover` z-60 tooltip bug, cold-SSR curtain flash, double route+curtain animation, capture-click 8s overlay trap, Search 250ms list jump. |
| 2. Text rendering, Markdown, LaTeX supported everywhere | `C02` | A | **Partial** | `InlineRichText` vs `Streamdown` split breaks Student `--ink` on bold/italic, parses `$x$` inside backticks, drops lists in main student messages, cancels Search `<mark>` on `_`, splits Sky peek vs panel inline/block, strips plugin blocks in `static-block`. |
| 3. LLM happiness, ease of use & tool fidelity | `C17` | F | **Strong w/ Seams** | Strong `withArgumentHeal` & flat schemas, **but** 11 tools lack 30s timeout, `plan_init`/`probe_done` return `isError: false`, `curriculum_inspect` lacks batch mode (11 calls on Dec 29 DP), remaining `anyOf`/`patternProperties`, fail-fast validation on 5 tools. |
| 4. SOTA KV caching & LLM interaction experiences | `C16` | F | **Mixed** | DeepSeek `91.5–99.5%` cache hit is SOTA; **but** AGY ACP single-process blast radius + `48–74%` zero steps + dropped cancel usage + un-downscaled warm images; ChatGPT strips `prompt_cache_retention`; Claude Code cold-replays `end_turn`; Anthropic Turn-1→2 2× rewrite. |
| 6. Seamless single experience, no second-class citizens / adopted children | `C01`, `C04`, `C06`, `C08`, `C15`, `CW` | A, B, C, E | **Gaps Confirmed** | Home/Draft composers lack preview/annotate/editable Draw; Free Recall lacks verdict card/`"Not sure yet"`/confidence; Standalone chat materials lack relink/URL; `NarrowRoomNav` drops plugin rooms; `SessionRow` hides `⋯` on touch; Discuss lacks SSR tail limit. |
| 7. Compaction & room memory handling | `C18` | F | **Fragile (4.8)** | **Phantom `"tidy room memory"` banner (zero manual UI/API)**; split-brain AGY ACP Room Memory meter; Claude `cliContextWindow` ignored; naive `chars/4`; 7 invariant loss seams (unconcluded `problem`+`modelSolution` unpinned!); Side-Chat HTTP 400. |
| 8. File handling, material upload & CRUD | `C15` | E | **Partial (6.5)** | Strong blob/ZIP/streaming-PDF ingestion, **but** browser-only `"Retry indexing"` returns HTTP 403; no Rename/Inspect/URL-UI/standalone-relink/`contextMode`; desktop-vs-browser drop divergence & orphan `chat_sources`; unscheduled `sweepOrphanBlobs`. |
| 9. Keyboard controls & SOTA support (non-Vim) | `C03` | A | **Partial (6.7)** | False `"Mod+K · Shift+Tab"` tooltip app-wide; Electron menu hijacks typing keys (`Alt+←/→`, `Cmd+[/]`); modal shortcut leaks; no core conflict checks; 10 everyday shortcuts locked behind Dev Mode; 4 actions missing from CheatSheet. |
| 10. Auto-Titler | `C19` | F | **Fragile (5.7)** | **Architect Turn-1 auto-titler dead** (`deriveCurriculumTitle` locks it); image-only stash JSON corruption + question-only abandonment; multi-step `firstReply` truncation; manual rename doesn't abort; plugin modes fall through to `"lesson"`. |
| 11. Drawing pad, rich code blocks, coding questions | `C20` | G | **Fragile (5.9)** | `drawing-pad`: first-stroke `load-draft` overwrite race, silent `X`/`Esc` discard, dead Home shortcuts, TS error `frontend.test.ts:153`; `rich-code-blocks`: kills warm WASM worker on syntax error, no disk cache, SVG font loss; `coding-questions`: OFF by default, unsandboxed, Windows `.cmd`/tree fragility. |
| 12. All LLM tools & prompts provided by the harness | `C17` | F | **Strong w/ Seams** | 27 core tools + 44 `.md` files + TS-hardcoded subagent/compaction prompts; `00-phase-gate.md` & `40-jobs.md` & `55-images.md` bijection drift; `send_to_user`/narration guard absent outside Lesson; `pi-run.ts` dead `transientRetries` & KV-busting cutoff; `PromptSegmentDialog` hides TS prompts. |
| 13. Ink, Chalk & Sky identity | `C01`, `C13`, `CW` | A, E | **Strong w/ Seams** | Warm Paper/Chalk & OKLCH `--ink` identity is distinctive; seams in Student `--ink` bold/italic override (`C02`), Chalk literal fallback drift (`C01`), Home `AmbientSkyCanvas` Paper-mode bug (`C04`/`C13`), invisible Sky mastery (`C13`). |
| 14. App Icons | `C22` | G | **Incomplete** | Windows `.ico` & 512px `.png` only; missing macOS `.icns`, Linux multi-size PNGs, `favicon.ico`, `apple-touch-icon`, Electron Tray; always-dark badge; regex SVG extraction. |
| 15. Git Public Readiness | `C22`, `C20` | G | **Not Ready** | Missing root `THIRD-PARTY.md`; stale `README.md` (`v8`, Arena claim); `"chalk-and-sky"` package name & `"Chalk & Sky"` user-facing 403 strings; P0 `competitive-arena` env key leak + `browser_fetch.py` OOM/duplication; plaintext `auth.json` on Windows; CI skips plugins & Electron packaging. |
| 16. Installer & Uninstallers | `C22` | G | **Not Ready** | Windows x64 unsigned NSIS only (SmartScreen warning); **no `publish:` block permanently disables bundled `electron-updater`**; uninstaller silently leaves `%APPDATA%` + plaintext `auth.json`; zero macOS/Linux targets; legacy userData migration misses `plugins-state.json` & Copilot/xAI creds. |
| 17. App Performance & Maintainability | `C21` | G | **Strong w/ Debt** | Clean 4-layer ESLint & `6,200+` tests, **but** `getChatForView` 2–3× redundant full deserialization on tail/SSR/stats/Discuss, **63-file component import cycle** (178 flat root components), 45 files ≥800 LOC, `plugins/` excluded from `tsc`/CI, untyped `electron/*.cjs`, no periodic WAL checkpoint, Windows `killServer` tree leak. |
| **HOME PAGE** | | | | |
| 1. Model selector | `C04`, `C03` | B, A | **Partial** | Clean `strong`/`curricula` slot switching; carries false `"Mod+K · Shift+Tab"` tooltip; hidden alongside `SideWorkPill` when unconfigured fresh welcome. |
| 2. Home composer | `C04`, `C03` | B, A | **Second-Class** | Missing `onPreview`/`onAnnotate`; Enter-at-rest abandons staged drops/drawings; root `topic` state re-renders whole Home per keystroke; hidden tray on non-attachment plugin mode still blocks `canSend`. |
| 3. Pick-ideas-from-Sky selector | `C04`, `C13` | B, E | **Partial** | Ignores `graph.enabled=false`; checks `!isFreshWelcome` instead of `hasSkyIdeas`; empty-flash race loading `/api/graph` over ambient; lexical-only picker with zero mastery filters; native `title=` leaks raw LaTeX. |
| 4. Mic | `C03`, `C04` | A, B | **Strong w/ Seam** | Solid `VoiceMicControl` + flush-before-send; `size-9` (36px) mismatches neighboring `size-10` (40px) controls. |
| 5. File selector | `C04`, `C15` | B, E | **Partial** | Desktop offers Files/Folder, browser files-only (no folder picker unlike Sky); 4 native `title=` attrs in `AttachmentTray`; missing preview/annotate on Home. |
| 6. Draw | `C04`, `C20` | B, G | **Broken/2nd-Class** | Async `load-draft` wipes first stroke; `Mod+Z`/`Mod+Shift+Z` dead on Home; Done flattens to non-previewable/non-editable PNG & drops errors silently; Home mode switch throws `"Drawing session kind changed."` |
| 7. Greetings | `C04` | B | **Partial** | `isFreshWelcome` frozen to SSR (doesn't react to SSE delete); `partOfDay`/`ago` never tick; fresh welcome leaks Sky link when `graph.enabled=false`; `MinimalHome` collides with `HomeGreeting` on `graph.rendering=false`. |
| **NAVIGATION** | | | | |
| 1. Unified navigation experience | `C05`, `C03` | B, A | **Fragile (5.8)** | `goBack`/`goForward` call `router.push` (desyncing browser history & zero scroll restoration); dead `TeleportReturnChip` & `useNavigationDirtyGuard`; `/chat/new` pollutes stack; clean-URL back fails on `/knowledge`; Electron menu hijacks typing keys & ignores `canGoBack/Forward`. |
| 2. Room loaders & spinners experience | `C05` | B | **Fragile** | Capture-phase click locks screen under 8s `"Opening the room…"` overlay on React-cancelled links; cold-SSR curtain flash on `/chat/[id]`; double `lh-board-wipe` + `RoomArrivalCurtain` overlap; `/curricula` redirect swaps label mid-flight; 404/error leaks transition clock. |
| **LEFT SIDEBAR** | | | | |
| 1. Icons | `C06`, `C01` | B, A | **Partial** | Desktop `RoomRail` bespoke icons clean; `NarrowRoomNav` falls back to generic Lucide & drops plugin doors; `RoomControlsIcon` hardcodes knob fill; `Home` label uses fixed `text-xs`. |
| 2. Dark & light theme | `C06`, `C01` | B, A | **Strong w/ Seam** | Strong 3-plane elevation; **rail Paper/Chalk toggle destroys custom themes** (`sidebar-context.tsx:66`); overlay scrim hardcodes `bg-black/28` on Paper. |
| 3. Motion of opening & closing | `C06` | B | **Strong w/ Seams** | Smooth desktop push & close-retention; `SIDEBAR_AUTOCLOSE=928` mismatches `960`; 240ms search focus-steal races 300ms glide; `<LessonsList>` stays mounted after close; resize `<Hint>` edge noise. |
| 4. Search on the left side (vs `Ctrl+K`) | `C06` | B | **Partial** | Client-side fuzzy title/folder/goal filter only; zero `"Search everywhere (Ctrl+K)"` bridge on 0 hits; 64px dead right padding when `sessions-search` unbound. |
| 5. QoL features on opened sidebar | `C06` | B | **Partial** | **Touchscreen bug: `SessionRow` `⋯` invisible without hover**; no folder-into-folder drag-drop (backend supports it), no truncated-title tooltips, no bulk actions, no Curricula virtualization/export. |
| 6. Folders & namespaces | `C06`, `C13` | B, E | **Gaps Confirmed** | **Cross-room vanishing Notebook trap** (`isFolderEligible`); Curricula have zero Notebook support; plugin rooms invisible in Lessons/Practice sheets; virtual curriculum groups non-droppable. |
| **SETTINGS** | | | | |
| 1. Exposed knobs — less or more? | `C07` | B | **Unbalanced** | 22 unresettable Sky force-physics sliders exposed to students while live active knobs (`autoVisionMaxPages`, `embeddings.scopes`, per-role models) are hidden. |
| 2. Are all knobs functional & honest? | `C07` | B | **Broken Seams** | False halation-relief copy on Line rhythm; misleading Sky map copy; `cheap`/`vision` cache retention silently overridden to `"none"` in compiler/vision; Sky sliders bypass `"Saved"` feedback & lack `inert`; dead `sessionNameSerif`; `"0 stars indexed"` miscounts chunks. |
| 3. Conditional tools/features toggled off — promises kept? | `C07`, `C14`, `C17` | B, E, F | **Broken** | `reducedMotion`, `spacedRevisits`, `showTeacherThinking`, `fileAccess` are honest; **`graph.enabled=false` leaks across 10 surfaces**; `embeddings.scopes` ignored at query time; `visual=false` orphans `show_image`; `SkyMergeDialog` cites disabled Flashcards. |
| **CURRICULUM** | | | | |
| 1. Folio | `C11` | D | **Strong w/ Seams** | Clean deterministic DAG + Beziers, **but `FolioDeskSlip` hides cross-chapter deps**, root parallel tier drops `"Take in any order"`, frozen `nowMs`, silent drop on `y2 <= y1 + 2`. |
| 2. Syllabus | `C11` | D | **Partial** | Clean compact TOC, **but erases parallel/DAG structure**, strips summaries, truncates titles, lacks filter/search bar, frozen `nowMs`. |
| 3. Path | `C11` | D | **Partial** | Ghost Patch & Jaccard reconciliation are SOTA; **but Draft `View full map` is completely unclickable**, `curriculum_revisions` is write-only (zero UI/rollback), `learnerNotes` has zero UI, `"archived"` status is dead, no direct inline step editing. |
| 4. Discuss | `C11`, `C17` | D, F | **Partial** | Clean KV-safe `curriculum-delta`; **but bypasses `SSR_TAIL_LIMIT`** (unbounded hydration), refetches lazily on tab switch, and suffered 11-call sequential `curriculum_inspect` thrashing on Dec 29. |
| 5. Statuses | `C12` | D | **Broken Count** | 4-state objective visual projection is honest, **but `bypassed` denominator drifts across surfaces** (`"Complete"` while TopBar/Sidebar/Home read `"4 of 5 solid"`). |
| 6. Curriculum state machine & fidelity | `C12` | D | **Near-SOTA (8.8)** | Pure commutative `foldUnitMasteryState`, server Skip gate, `resetAtMs`/`skipValidAfterMs` watermarks; minor gaps: unprotected non-`explored` `PATCH` overrides, dead `generated-drill`, `0` live Skip runs in `data-smoke`. |
| 7. Spaced repetition | `C12` | D | **Embryonic (4.5)** | Ships **OFF by default** (`spacedRevisits: false`), fixed Cepeda `[3,10,28,75]` ladder, frozen `nowMs`, flat +7d snooze, 1-hop remediation only, **zero FIRe, zero FSRS/HLR**, `0` live runs in `data-smoke`. |
| **LESSON** | | | | |
| 1. Question modal (quiz, ask-user, coding-problem, coding-question, explain, probe) | `C08`, `C20` | C, G | **Strong w/ Seams** | WAAPI dock morph & CodeMirror re-parenting are high craft; `explain`/`recall` missing verdict card & `"Not sure yet"`; `coding-questions` disabled by default. |
| 2. Transcript | `C08`, `C02`, `C21` | C, A, G | **Near-SOTA** | `TranscriptViewportController`, `BoardActivityRow`, `<ExhibitStage>`, `useSmoothStream`, `LessonClosureCard` strong; click-only pagination, `Ctrl+F` misses unloaded pages, `getChatForView` SSR over-hydration. |
| 3. Side note & Cite | `C09`, `C01` | C, A | **Strong w/ Seams** | Spoiler sealing, `CSS.highlights`, <10ms FTS5 grounding are standout; HTTP 400 on context overflow (zero compaction), invisible to Sky extraction, cross-segment quote 400, floating popover `z-60` hides tooltips, learner turns skip `PathText`. |
| 4. Citations `[sky:]`, `[chat:]`, `[source:]`, `[note:]` | `C09` | C | **Partial** | Minted backtick unwrapping & Sky/Chat/Source peeks work well; **`[note:<id>]` renders clickable buttons that always fail**; deleted targets render identically to live `--ink` links until clicked. |
| 5. Confidence meter | `C08`, `C12` | C, D | **Cosmetic** | Heavily used (`79%` in `data-smoke`!), **yet 0 deterministic code reads it**; untouched default `50%` indistinguishable from deliberate `50%`; MCQ-only. |
| 6. Add a note to your thinking | `C08`, `C18` | C, F | **Partial** | Heavily used (`41%` in `data-smoke`!), multimodal (voice+sketch); **but `ReadingThinkingField` (`thinkingWhileReading`) is gated unreachable (`dock-overlay.tsx:735`)** while still promised in prompts; sketch visual content drops on compaction. |
| 7. Free recall & Quiz mode | `C08` | C | **Second-Class** | `0` real beta-1 runs; `AnsweredCard` & `Fold` ignore `record_explanation_grade` (staying green on fail!); missing `"Not sure yet"` (despite dead reducer code); missing confidence; no probing `recall` grade tool; rigid global toggle. |
| 8. Add to Sky (Lesson) | `C08`, `C13` | C, E | **Strong w/ Seams** | Token-progress pill, auto-threshold, spotlight, and atomic delete cascade work well for `teach`; misses Side Notes & learner sketches; no pre-commit preview. |
| **PRACTICE** | | | | |
| 1. Add to Sky (+ Practice room integrity) | `C10`, `C13` | C, E | **BROKEN (6-Way Split)** | **`SkySyncPill` & `/extract` allow Practice charting while `writesToSky: false` blinds `coverage.ts` to problems/solutions, hides Practice chains in Sky ChainTable, blocks cascade delete with false `"Sky is untouched"` copy, and omits Sidebar coverage.** Also banked problem clicks pass `fresh: true` bypassing smart resume; invisible `R0–R5` hint rung. |
| **SKY** | | | | |
| 1. Zoom | `C13` | E | **Partial** | Unified `[ − | % | + ]` + `0/+/-` & room spotlight; **but `kFit` mismatch, stale `%` on resize, DPR monitor-change blind spot, no trackpad pan vs pinch, double-click reset broken when node selected, $O(N^2)$ ambient KDE, per-tick `measureText`, $O(N)$ hover alloc.** |
| 2. Notebooks | `C13`, `C06` | E, B | **Partial** | Shared folders + multi-format Notes Import; **but `source-deletion.ts` leaks orphan `sky_node_evidence`**, no URL import, scanned PDFs refused (`"OCR not supported"`), path-hashed `src_` collisions. |
| 3. Deduplicacy & maintenance | `C13` | E | **Partial** | Hybrid Auditor + transitive `graph_node_aliases` + Horn-clause `simplifyChains`; **but zero Tidy Sky / batch dedup**, `48` orphan `graph_positions` (`29%`), global extraction lock blocks unrelated edits, no alias/chain edit/delete UI. |
| 4. Honesty & utility of Knowledge Graph | `C13` | E | **Gaps Confirmed** | **Mastery 100% invisible on canvas**; `SkyIdeaPanel` hides curriculum linkage on untested stars & omits explicit `"Exposure only"` badge; `31%` `unit_fallback` evidence (uncapped on Practice vs 6 on Lesson); multi-premise chains hidden in inspector; birth-session-only clustering. |
| 5. Search & consultations through Composer | `C13`, `C04`, `C14` | E, B | **Partial** | Sky search dropdown caps at 8 with no arrow keys; `ChainTable` picker is lexical-only with zero mastery filters; zero mid-session star attach in room composers; Home cold-fetch empty flash. |
| **SEMANTIC SEARCH** | | | | |
| 1. Over Sky | `C14`, `C13` | E | **Partial** | `117/117` indexed in `data-smoke` (`0` orphans); **but `scopes.sky` ignored at query time, `graph.enabled=false` still embeds Sky, uncalibrated `0.35` threshold, 800ms timeout → 25s blackout.** |
| 2. Over Curriculum | `C14`, `C11` | E, D | **Partial** | `86/86` units indexed; **but root curriculum titles/goals lexical-only, `scopes.curricula` ignored at query time, cross-target score distortion in `Ctrl+K`.** |
| 3. Over Material | `C14`, `C15` | E | **Fragile** | `1,344` chunks indexed; **but broken `Ctrl+K` `loadMore` (clamped at 30), 450-vs-400 token double-chunking, 1-chunk-per-book collapse, folder `filePath` post-filter starvation, full `corpus_chunk` cache flush on any write, $O(N)$ scaling cliff at 50k chunks, OpenRouter `dimsHint` lie.** |
| **UX, UI, SIGNATURE, QUIRKS & MOAT** | | | | |
| 11. User experience, look & feel, signature, quirks & product moat | `CW`, `C01` | All | **7.7 / 10** | Rare, defensible Quiet Study Desk + Two-Loop Epistemic Honesty moat (`9.0` vision) currently capped by top-down seams, unclosed epistemic feedback loops, second-class sibling rooms, and Beta-rough plumbing cogs. |

---

## 9. Solution Architect Handoff Protocol & Convergence Rules

This document is designed to fan out to **7 Independent Solution Architects** (one per Track `A`–`G`, plus a cross-cutting **Weave Review** over `CW` before implementation begins).

### 9.1 Recommended Architect Track Assignment & Shared Seam Contracts

| Architect Track | Owned Cogs | Must Coordinate Explicitly With |
|---|---|---|
| **Architect A — Craft, Render & Input** | `C01`, `C02`, `C03` | Track B (Home/Nav/Electron accelerators), Track C (`SideThreadPopover`, `AnsweredCard`), Track E (Search `<mark>` & Sky peeks), Track G (`drawing-pad` shortcuts & CSS) |
| **Architect B — Shell, Nav, Sidebar & Settings** | `C04`, `C05`, `C06`, `C07` | Track A (Composer/Input/Tooltips), Track D (`bypassed` counts, Discuss routing), Track E (`graph.enabled` 10-way contract, `embeddings.scopes`, Notebooks), Track G (Electron History menu & `drawing-pad` Home draft) |
| **Architect C — Inner Classroom Loop** | `C08`, `C09`, `C10` | Track A (`InlineRichText`/Streamdown, `SideThreadPopover`), Track D (Confidence/Free-Recall/Practice→Mastery & banked resume), Track E (**Practice → Sky 6-way resolution** & Side Notes → Sky), Track F (Compaction cut-pinning & Side-Chat overflow) |
| **Architect D — Outer Curriculum Loop** | `C11`, `C12` | Track B (`bypassed` headline projection, Sidebar/Home revisit cues), Track C (Banked problem resume, Practice/Skip rung feedback, Confidence→Spacing), Track F (`curriculum_inspect` batching, Discuss SSR pagination) |
| **Architect E — Sky, Semantic Search & Materials** | `C13`, `C14`, `C15` | Track B (`graph.enabled` & `embeddings.scopes` honesty, Notebooks), Track C (**Practice → Sky 6-way resolution** & Side Notes), Track G (`sweepOrphanBlobs`, `graph_positions` GC, vector memory/perf) |
| **Architect F — LLM Engine, Harness, Memory & Titler** | `C16`, `C17`, `C18`, `C19` | Track B (Home image-only opening & Architect draft titles), Track C (Compaction invariant preservation, Side-Chat overflow, `show_image` gating), Track D (`curriculum_inspect` 1-hop batch), Track G (Subprocess/ACP process cleanup) |
| **Architect G — Plugins, Infra, Perf & Distribution** | `C20`, `C21`, `C22` | Track A (Shortcuts/Tokens), Track B (Home Draw, Electron Menu, Update UI), Track E (Blob/position GC, vector perf), Track F (Provider process cleanup, `plugins/` CI/evals) |

### 9.2 Required Deliverable From Each Solution Architect

Each Solution Architect's response to this rumination must contain:
1. **Independent Empirical Verification:** Confirm, correct, or expand every finding for their cog(s) directly against `main` (`v1.0.0-beta`) and `smoke-data/` (never blindly accept our claims or nudges).
2. **Explicit Cheque Resolution Table:** For every broken promise, dead scaffold, and Accountability Question under their cog(s), commit cleanly to one of three honest dispositions: **Harden to SOTA**, **Simplify / Descope Honestly** (removing the false promise cleanly), or **Explicitly Defer Post-Beta-1** (with zero misleading UI left visible).
3. **Industry-SOTA Design Contract:** Name the battle-tested industry pattern adopted for each cog, define hard invariants/budgets (latency, memory, zero-CLS, security, type-safety, cache hit rate), and declare exact cross-track interface changes.
4. **Weave-Preservation Proof:** Explicitly verify compliance with all 6 Non-Negotiable Weave Invariants (`§4.3`), `0` non-test files `>= 1,000 LOC`, strict 4-layer hexagonal boundaries (including dissolving the 63-file component cycle), and zero unapproved feature creep beyond the Beta-1 freeze.

### 9.3 Convergence Principle — Bottom-Up Excellence Without Losing the Soul

Chalk & Sky already crossed the hardest desert in educational software: **it has a real soul, a real pedagogical spine, and an unmistakably serene human voice.** What separates Beta-1 today (`6.47` cog mean / `7.7` weave) from a timeless, category-defining engineering masterpiece (`9.0+` across every cog and weave) is **not** a single new feature—it is **ruthless bottom-up honesty, architectural hygiene, and industry-SOTA craft inside every cog that carries the machine.**

### 9.4 Solution Artifacts & Architect Index

> **Concurrency Rule:** Track Architects `A`–`G` run **in parallel** and write ONLY to their own dedicated files below (each linking back to this document). The **Chief Weave & Synthesis Architect** (Prompt 8 in [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md)) updates this index once all 7 tracks complete and are adjudicated.

| Track / Role | Owned Cogs | Prompt | Solution Document | Status |
|---|---|---|---|---|
| **Track A** — Craft, Render & Input | `C01`, `C02`, `C03` | [`Prompts §1`](./polish-beta-1-sota-prompts.md#prompt-1-of-8--track-a-solution-architect-visual-craft-rendering--input-c01-c02-c03) | [`polish-beta-1-sota-solution-track-A.md`](./polish-beta-1-sota-solution-track-A.md) | **Adjudicated — Approved w/ Minor Nips (`A+`, 9.5/10)** |
| **Track B** — Shell, Home, Nav, Sidebar & Settings | `C04`, `C05`, `C06`, `C07` | [`Prompts §2`](./polish-beta-1-sota-prompts.md#prompt-2-of-8--track-b-solution-architect-shell-home-navigation-sidebar--settings-c04-c05-c06-c07) | [`polish-beta-1-sota-solution-track-B.md`](./polish-beta-1-sota-solution-track-B.md) | **Adjudicated — Approved w/ Amendments (`A`, 9.2/10)** |
| **Track C** — Inner Classroom Loop | `C08`, `C09`, `C10` | [`Prompts §3`](./polish-beta-1-sota-prompts.md#prompt-3-of-8--track-c-solution-architect-inner-classroom-loop--lesson-side-notes--practice-c08-c09-c10) | [`polish-beta-1-sota-solution-track-C.md`](./polish-beta-1-sota-solution-track-C.md) | **Adjudicated — Approved (Gold Standard, `A+`, 9.6/10)** |
| **Track D** — Outer Curriculum Loop | `C11`, `C12` | [`Prompts §4`](./polish-beta-1-sota-prompts.md#prompt-4-of-8--track-d-solution-architect-outer-curriculum-loop--studio-state-machine--spaced-repetition-c11-c12) | [`polish-beta-1-sota-solution-track-D.md`](./polish-beta-1-sota-solution-track-D.md) | **Adjudicated — Approved w/ Scope Cuts (`A-`, 8.8/10)** |
| **Track E** — Sky, Semantic Search & Materials | `C13`, `C14`, `C15` | [`Prompts §5`](./polish-beta-1-sota-prompts.md#prompt-5-of-8--track-e-solution-architect-your-sky-semantic-search--unified-study-materials-c13-c14-c15) | [`polish-beta-1-sota-solution-track-E.md`](./polish-beta-1-sota-solution-track-E.md) | **Adjudicated — Approved w/ Scope Cuts (`A-`, 8.9/10)** |
| **Track F** — LLM Engine, Harness, Memory & Titler | `C16`, `C17`, `C18`, `C19` | [`Prompts §6`](./polish-beta-1-sota-prompts.md#prompt-6-of-8--track-f-solution-architect-llm-engine-prompt-harness-compaction--auto-titler-c16-c17-c18-c19) | [`polish-beta-1-sota-solution-track-F.md`](./polish-beta-1-sota-solution-track-F.md) | **Adjudicated — Approved w/ Amendments (`A-`, 8.9/10)** |
| **Track G** — Plugins, Infra, Perf & Distribution | `C20`, `C21`, `C22` | [`Prompts §7`](./polish-beta-1-sota-prompts.md#prompt-7-of-8--track-g-solution-architect-plugins-persistenceperfmaintainability-icons-distribution--security-c20-c21-c22) | [`polish-beta-1-sota-solution-track-G.md`](./polish-beta-1-sota-solution-track-G.md) | **Adjudicated — Approved w/ Critical Override & Scope Cuts (`B+`, 8.4/10)** |
| **Chief Weave & Synthesis** (Final Gate) | `CW` + All `A`–`G` | [`Prompts §8`](./polish-beta-1-sota-prompts.md#prompt-8-of-8--chief-weave--synthesis-architect-final-compliance--master-plan-gate--run-only-after-tracks-ag-complete) | [`polish-beta-1-sota-master-plan.md`](./polish-beta-1-sota-master-plan.md) | **Complete — Authoritative Beta-1 Master Plan Ratified** |
