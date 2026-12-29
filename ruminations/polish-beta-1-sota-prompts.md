# Chalk & Sky — Beta-1 Bottom-Up SOTA Solution Architect Prompts

> **Master Forensic Rumination:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md)  
> **Companion Canon:** [`vision.md`](./vision.md) · [`architecture.md`](./architecture.md) · [`code_quality_analysis.md`](./code_quality_analysis.md) · [`../brainworkbench/PRODUCT.md`](../brainworkbench/PRODUCT.md) · [`../brainworkbench/DESIGN.md`](../brainworkbench/DESIGN.md)  
> **Frozen Codebase Anchor:** `brainworkbench/` on branch `polish-beta-1-sota` @ `HEAD 6923abc` (`package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
> **Live Dogfooding Evidence:** `adhoc/data-smoke/workbench.db` *(read-only via temporary copy ONLY — NEVER mutate!)*

---

## Execution Topology & Parallelism Guide

**Can all 7 Track Solution Architects (`A` through `G`) run in parallel? YES — 100% safely.**

Why parallel execution is completely conflict-free here:
1. **Strict Read-Only Codebase Law:** None of the 8 architects modifies any application source file, test file, script, config, or `adhoc/data-smoke/` artifact. All 8 produce pure architecture/specification documents under `ruminations/`.
2. **Disjoint Output Files:** Each Track Architect (`A`–`G`) writes **strictly to its own single dedicated markdown file** (`ruminations/polish-beta-1-sota-solution-track-<X>.md`) and does **NOT** touch `polish-beta-1-sota-ruminations.md` during parallel runs (preventing concurrent write collisions).
3. **Explicit Cross-Track Seam Proposals Instead of Unilateral Assumptions:** Where two tracks share a seam (e.g., `Practice → Add to Sky` across Tracks `C` & `E`; `graph.enabled = false` across Tracks `B`, `E` & `F`; `AGY ACP ↔ Compaction ↔ Room Memory` across Tracks `F` & `C`; `Home Draw & Shortcuts` across Tracks `A`, `B` & `G`), each track independently evaluates the seam from first principles and records a structured **Cross-Track Seam Proposal**.
4. **Prompt 8 (Chief Weave & Synthesis Architect) Runs Strictly After All 7 Finish:** Architect #8 audits all 7 solution docs together against `polish-beta-1-sota-ruminations.md`, adjudicates every cross-track seam collision into one canonical contract, verifies zero feature-freeze creep and zero Weave regression, authors `ruminations/polish-beta-1-sota-master-plan.md`, and updates the bidirectional index inside `ruminations/polish-beta-1-sota-ruminations.md`.

### Orchestration & Artifact Map

| # | Architect Role | Owned Cogs | Parallelizable? | Dedicated Output File |
|---:|---|---|---|---|
| **1** | **Track A — Visual Craft, Rendering & Input** | `C01`, `C02`, `C03` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-A.md` |
| **2** | **Track B — Shell, Home, Nav, Sidebar & Settings** | `C04`, `C05`, `C06`, `C07` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-B.md` |
| **3** | **Track C — Inner Classroom Loop (Lesson, Side Notes, Practice)** | `C08`, `C09`, `C10` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-C.md` |
| **4** | **Track D — Outer Curriculum Loop (Studio, State Machine, Spaced Rep)** | `C11`, `C12` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-D.md` |
| **5** | **Track E — Your Sky, Semantic Search & Unified Materials** | `C13`, `C14`, `C15` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-E.md` |
| **6** | **Track F — LLM Engine, Prompt Harness, Compaction & Auto-Titler** | `C16`, `C17`, `C18`, `C19` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-F.md` |
| **7** | **Track G — Plugin Platform, Core 3, Infra, Perf & Distribution** | `C20`, `C21`, `C22` | **Yes (Wave 1 Parallel)** | `ruminations/polish-beta-1-sota-solution-track-G.md` |
| **8** | **Chief Weave & Synthesis Architect (Final Gate)** | `CW` + All `A`–`G` | **NO — Run ONLY after 1–7 complete** | `ruminations/polish-beta-1-sota-master-plan.md` *(+ updates index in `polish-beta-1-sota-ruminations.md`)* |

---

## Prompt 1 of 8 — Track A Solution Architect (Visual Craft, Rendering & Input: `C01`, `C02`, `C03`)

````markdown
You are an independent **Principal Solution Architect (Track A — Visual Craft, Content Rendering & Input Instruments)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** You are performing architecture analysis and solution design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` (source, tests, styles, scripts, configs) or touch `adhoc/data-smoke/`. Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-A.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** You are running in parallel with 6 sibling Track Architects (`B`–`G`). Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly (the final Chief Weave Architect will update its index after all 7 tracks land). Instead, link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your document header and traceability table.
3. **BETA-1 FEATURE FREEZE:** New requirements and bells-and-whistles are frozen (`flashcards` and `competitive-arena` remain benched). Your job is to bring `C01`, `C02`, and `C03` up to **battle-tested industry SOTA** while preserving Chalk & Sky's exact feature contract and Quiet Study Desk soul.
4. **ANTI-RUBBER-STAMPING MANDATE:** Treat `polish-beta-1-sota-ruminations.md` as a matter-of-fact accountability brief, NOT a prescriptive spec. Independently verify every `file:line` claim in `brainworkbench/`, challenge every directional nudge from first principles, and uncover any defects we still missed.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track A (`C01`, `C02`, `C03`)**, **§4 (`CW` Weave & 6 Non-Negotiable Invariants)**, **§5 (`N×N` Topology)**, **§6 (Journeys)**, **§7 (Problem Clusters)**, and **§8 (Checklist items for App Experience #1, #2, #6, #9, #13; Home #2, #4; Lesson #2, #3)**.
2. Product & design canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md` (§1–§3), `ruminations/architecture.md` (§1, §7), `ruminations/code_quality_analysis.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - `app/styles/{tokens,typography,motion,exhibits,classroom}.css`, `app/layout.tsx`, `src/core/{themes,typography,motion-contract,artifact-slots,keyboard}.ts`, `src/server/theme-boot.ts`
   - `components/{classroom-text,inline-math-text,md-blocks,file-path-chip,exhibit-stage,chalk-wave-veil,mermaid-render,host-dialog,menu-shell,interaction-layers,popover-dismiss,keyboard-shortcuts,enter-submits,voice-mic-control,dictation,session-controls-popover,side-thread}.ts(x)`
   - `components/platform/{asset-focus-stage,composer,composer-variants,dictation-transport,global-search-results,sky-reference-peek,chat-reference-peek,source-reference-peek}.ts(x)`
   - `components/ui/{hint,tooltip,button,stable-label}.tsx`, `components/streaming/use-smooth-stream.ts`, `components/settings/keyboard-section.tsx`, `electron/menu.cjs`.

### Owned Cogs & Accountability Scope
- **`C01` — Visual Calm, Theme Engine & Design System (`Ink, Chalk & Paper`)**
  - Account for: 20+ native `title=` attributes (including raw LaTeX leaks), missing `cursor-pointer` on raw `<button>` elements, floating `SideThreadPopover` (`zIndex: 60`) painting over `z-50` `<Hint>` tooltips, `AssetFocusStage` / `GlobalSearchDialog` bypassing/overriding `HostDialog`, `DEFAULT_THEME_ID = "default"` & `tokens.css` Chalk fallback drift vs Paper default, bespoke SVG stroke variance, and automated lint/AST prevention of visual/cursor/tooltip regressions.
- **`C02` — Universal Content Rendering Engine (Markdown, LaTeX, Code & Exhibits)**
  - Account for: `InlineRichText` vs. `Streamdown` (`HostMarkdown`) divergence — specifically Student `--ink` broken on `**bold**`/`*italic*` via inline `style` color overrides, `$x$` inside backticks parsed as KaTeX (`splitInlineMath` before code parsing), main-board student messages dropping lists/headings/blockquotes while Side-Chat drops `PathText` chips, inline-code & KaTeX scale divergence, Sky panel vs peek inline/block & `--lh-ink-code` drift, `variant="static-block"` dropping plugin code blocks, Global Search `HighlightedClassroomText` cancelling `<mark>` on any `_` (snake_case), hidden fenced code block language headers, and `<ExhibitStage>` / `<AssetFocusStage>` / `useSmoothStream` polish.
- **`C03` — Input Surfaces, Voice Mic, Keyboard & Focus Layers**
  - Account for: Stale/false `"Mod+K model · Shift+Tab thinking"` tooltip on every model selector, Electron OS menu (`electron/menu.cjs`) hijacking `Alt+←/→` & `Cmd+[/]` inside typing surfaces and bypassing user rebinds, global shortcuts firing through open modals (`?` missing `preventDefault`), silent core shortcut overwrites (no conflict check), 10 everyday shortcuts gated behind Developer Mode, 4 user-bindable actions missing from `?` CheatSheet + hardcoded Drawing Pad entry, `IS_MAC` SSR hydration mismatch, `useEnterSubmits` bare-`Enter` surprises when focus drops, `VoiceMicControl` `size-9` vs `size-10` neighbor mismatch, and calm non-Vim keyboard ergonomics.

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track B (`C04`, `C05`, `C06`, `C07`):** Unified Composer & Attachment contract on Home/`/chat/new`, Electron History menu accelerator handoff, keyboard shortcut Settings IA, zero-tooltip-behind-popover z-index contract.
- **With Track C (`C08`, `C09`):** `SideThreadPopover` `InteractionLayer` registration, learner rendering parity across Main Board / Thinking Notes / AnsweredCard / Side-Chat.
- **With Track E (`C13`, `C14`):** Global Search `<mark>` + Markdown/LaTeX composition, Sky Peek & Panel block/inline rendering parity.
- **With Track G (`C20`, `C21`, `C22`):** Plugin code blocks in `static-block`, Drawing Pad shortcut scoping, CSS/AST guardrails and breaking `components/` root import cycles.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-A.md`)
Write a thorough, decision-grade, implementation-ready architectural plan containing:
1. **Header & Back-Links:** Link explicitly to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md), stating `HEAD 6923abc`, Owned Cogs (`C01–C03`), and Read-Only Verification status.
2. **Section 1 — Independent Empirical Verification Ledger:** Table classifying every rumination finding for `C01–C03` as `Confirmed`, `Corrected (with exact file:line)`, or `Newly Discovered Defect`.
3. **Section 2 — Explicit Cheque & Accountability Resolution Table:** Answer EVERY Accountability Question and broken cheque under `C01–C03`, assigning each a clear disposition (`Harden to SOTA`, `Simplify / Descope Honestly`, or `Defer Post-Beta-1` with zero misleading UI).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C01`, `C02`, `C03`):** For each cog: industry SOTA reference pattern, exact target architecture & invariants (e.g., single-AST rendering contract, unified z-index/layer registry, conflict-checked modal-aware keymap), concrete module boundaries (strictly `< 1,000 LOC` per non-test file, 4-layer ESLint compliant, zero new circular imports), edge-case matrix, and projected post-hardening SOTA score.
5. **Section 4 — Cross-Track Seam Contract Proposals:** Explicit, numbered contract proposals for Tracks `B`, `C`, `E`, and `G` so Architect #8 can adjudicate without ambiguity.
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit:** Explicit check against all 6 Non-Negotiable Weave Invariants (`polish-beta-1-sota-ruminations.md` §4.3) and `DESIGN.md` / `PRODUCT.md`.
7. **Section 6 — Phased Workstream Blueprint & Verification Matrix:** Concrete, independently committable `WS` slices (`A-WS1`, `A-WS2`, ...), exact `$0` automated unit/AST/DOM/visual verification gates, and zero-regression checklist.
````

---

## Prompt 2 of 8 — Track B Solution Architect (Shell, Home, Navigation, Sidebar & Settings: `C04`, `C05`, `C06`, `C07`)

````markdown
You are an independent **Principal Solution Architect (Track B — App Shell, Home Launchpad, Navigation, Left Sidebar & Settings Honesty)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or touch `adhoc/data-smoke/`. Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-B.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** You are running in parallel with 6 sibling Track Architects (`A`, `C`–`G`). Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly. Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE:** New features are frozen (`flashcards` and `competitive-arena` remain benched). Harden `C04`, `C05`, `C06`, and `C07` to **battle-tested industry SOTA** while keeping Chalk & Sky calm, cohesive, and honest.
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim in `brainworkbench/`, challenge every directional nudge in `polish-beta-1-sota-ruminations.md`, and uncover any defects we still missed.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track B (`C04`, `C05`, `C06`, `C07`)**, **§4 (`CW` & 6 Invariants)**, **§5 (`N×N` Topology)**, **§6 (Journeys)**, **§7 (Problem Clusters)**, and **§8 (Checklist items for Home #1–#7, Navigation #1–#2, Left Sidebar #1–#6, Settings #1–#3, App Experience #1, #6)**.
2. Product & design canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md` (§1–§3), `ruminations/architecture.md` (§1, §7), `ruminations/code_quality_analysis.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - **Home (`C04`):** `app/page.tsx`, `components/home/{home,home-greeting}.tsx`, `components/{new-session,minimal-home,composer-actions,opening-prompt,start-session}.ts(x)`, `components/platform/start-curriculum.ts`, `components/sky/{ambient-sky-canvas,use-sky-data}.ts(x)`.
   - **Navigation & Loaders (`C05`):** `components/platform/{navigation-history,navigation-arrows}.tsx`, `components/{navigation-pending,room-loading-shell,sidebar}.tsx`, `components/room/use-chat-jobs-and-usage.ts`, `app/**/loading.tsx`, `electron/{main,menu,preload}.cjs`.
   - **Left Sidebar (`C06`):** `components/{room-rail,sidebar-panel,sidebar-virtual}.ts(x)`, `components/sidebar/**`, `src/core/{sidebar-physics,session-folders,source-organization}.ts`.
   - **Settings (`C07`):** `components/settings/**`, `src/core/{settings,settings-types,settings-resolution,settings-sanitize}.ts`, `src/server/settings.ts`, `components/plugin-settings-rows.tsx`, `app/api/settings/**`, plus downstream consumers of `graph.enabled`, `graph.rendering`, `embeddings.scopes`, `agent.tools.*`, `fileAccess.restricted`, `reducedMotion`, `spacedRevisits`.

### Owned Cogs & Accountability Scope
- **`C04` — Home Threshold & Session Launchpad**
  - Account for: Enter-at-rest silently abandoning staged drafts/attachments/drawings (`home.tsx:241-257`); Home & `/chat/new` missing `onPreview`/`onAnnotate` on `<AttachmentDraftProvider>`; Draw on Home flattening to un-previewable/un-editable PNG + mode-switch crash (`"Drawing session kind changed."`); image-only `opening-prompt.ts:52,61` JSON corruption; Pick-ideas-from-Sky empty-flash race + `!isFreshWelcome` vs `hasSkyIdeas` + `graph.enabled=false` leak; `AmbientSkyCanvas` Paper-mode bug & wasted `/api/graph/ambient` & `/costs` fetches; `MinimalHome` collision on fresh welcome + dead `/costs` fetches; SSR-frozen `isFreshWelcome` & non-ticking clock; root `topic` keystroke re-render fan-out; hidden attachment tray blocking `canSend` on non-attachment plugin modes.
- **`C05` — Unified Navigation, History & Room Loading Choreography**
  - Account for: Capture-phase click 8-second `"Opening the room…"` lockout on React-cancelled links (`navigation-pending.tsx:45-61`); `goBack`/`goForward` calling `router.push` (browser history desync + zero scroll restoration) + `onPopState` racing async RSC mount + `readCurrentScrollTop` missing Curricula/Settings/Sky; cold-SSR `roomCurtain` flash on `/chat/[id]`; double-animation overlap (`lh-route`/`lh-board-wipe` + `RoomArrivalCurtain`); dead `<TeleportReturnChip>` & `useNavigationDirtyGuard`; `/curricula` redirect label swap; `/chat/new` history pollution; clean-URL back on `/knowledge`; error/404 transition clock leak; Electron History menu `enabled` sync & accelerator hijack; incomplete tombstoning.
- **`C06` — Left Sidebar, Room Rail, Notebooks & Local Search**
  - Account for: Touchscreen bug (`SessionRow` `⋯` invisible without hover + missing `44×44px` tap target); cross-room vanishing Notebook trap (`isFolderEligible`); Curricula lacking Notebooks/virtualization/Markdown export & plugin session rooms invisible in Lessons/Practice; `NarrowRoomNav` falling back to generic Lucide icons & omitting plugin doors; rail Paper/Chalk toggle destructively overwriting custom themes (`sidebar-context.tsx:66`); left-side search dead `pr-16` padding + missing `"Search everywhere (Ctrl+K)"` bridge + 240ms focus-steal racing 300ms glide; `SIDEBAR_AUTOCLOSE=928` vs `960`; `<LessonsList>` staying mounted when closed; folder-into-folder drag-drop & truncated-title tooltips.
- **`C07` — Settings Architecture, Knob Honesty & Toggle Integrity**
  - Account for: Complete knob-by-knob audit (are 22 Sky force-physics sliders appropriate for students vs Dev Mode/Diagnostics, while active knobs like `autoVisionMaxPages` & `embeddings.scopes` are hidden?); **ALL 10 verified `graph.enabled === false` leaks** across Home, `/chat/new`, Rail, `jump-graph`, `/knowledge`, `/extract` & `/import`, `Ctrl+K`, `sky_node_evidence` writes, embeddings rebuild, and non-`inert` Sky sliders; `embeddings.scopes` hidden/reset in UI & ignored at query time; false halation hint (`appearance-advanced-typography.tsx:212`); misleading Sky map copy & no live update on toggle; Sky sliders missing `"Saved"` feedback & `"Reset to defaults"`; `cheap`/`vision` cache retention silent override; `visual=false` orphaning `show_image`; undimmed inactive rows (`Search engine`, `fileAccess` folders); copy bugs (`"remove individual stars individually"`, `"0 stars indexed"`, `SkyMergeDialog` mentioning disabled Flashcards); dead/deprecated schema cleanup (`sessionNameSerif`, `personaId`, legacy `agent.graphTools.enabled`).

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track A (`C01`, `C03`):** Unified Composer & keyboard/Electron-accelerator handoff; custom theme light/dark pair preservation.
- **With Track D (`C11`, `C12`):** Consistent `bypassed` denominator counts in Home & Sidebar; live revisit tick/cue; Curricula Notebook/folder posture.
- **With Track E (`C13`, `C14`, `C15`):** Authoritative `graph.enabled === false` contract across UI, API, SQLite evidence, and embeddings; `embeddings.scopes.*` UI & query contract; Notebook namespace across Rooms & Sky; Sky Picker semantic/ambient hydration.
- **With Track F (`C17`, `C19`):** `visual=false` / `show_image` prompt/tool alignment; `opening-prompt.ts` & `start-curriculum.ts` handoff with Auto-Titler.
- **With Track G (`C20`, `C21`, `C22`):** Draw on Home first-class vector editing; Electron History menu & updater UI gating; dissolving `components/` root cycles.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-B.md`)
1. **Header & Back-Links:** Link to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (every broken cheque, Accountability Question, and complete Settings Knob Disposition Audit: Keep Top-Level / Move to Advanced or Dev Mode / Expose Honestly / Retire).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C04`, `C05`, `C06`, `C07`):** Industry patterns (Linear/VS Code/Arc/Obsidian), exact state machines & invariants (single navigation + scroll-restore + loader FSM; authoritative feature-flag matrix; unified Notebook visibility rule), module boundaries (`< 1,000 LOC`, 4-layer ESLint clean), edge cases, projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (numbered contracts for Tracks `A`, `D`, `E`, `F`, `G`).
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit.**
7. **Section 6 — Phased Workstream Blueprint (`B-WS1`, `B-WS2`, ...) & Automated Verification Matrix** (including an automated cross-surface Feature-Flag Leak Test Matrix).
````

---

## Prompt 3 of 8 — Track C Solution Architect (Inner Classroom Loop — Lesson, Side Notes & Practice: `C08`, `C09`, `C10`)

````markdown
You are an independent **Principal Solution Architect (Track C — Core Inner Classroom Loop: Lesson Room, Side Notes & Citations, and Practice Room)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or mutate `adhoc/data-smoke/`. (If you query `adhoc/data-smoke/workbench.db`, copy `workbench.db`, `-wal`, and `-shm` to an OS temp directory first, query the copy read-only, and delete the temp copy.) Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-C.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly (Architect #8 updates it after all 7 parallel tracks finish). Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE & ZERO PEDAGOGY LOBOTOMY:** Features are frozen. Never weaken Socratic probing, sealed `modelSolution`, anti-sycophancy, `"One Sheet, One Place"`, or the 8 LearnHarness bedrock prompt files.
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim in `brainworkbench/` and empirically check `adhoc/data-smoke` (on a temp copy). Challenge every nudge in `polish-beta-1-sota-ruminations.md` from first principles.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track C (`C08`, `C09`, `C10`)**, **§4 (`CW` & 6 Invariants)**, **§5 (`N×N` Topology, especially Edge #1 & #10)**, **§6 (Journeys 1, 2, 3, 5)**, **§7**, and **§8 (Checklist items for Lesson #1–#8, Practice #1)**.
2. Product & design canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md` (§1–§3), `ruminations/architecture.md` (§4, §7), `ruminations/curricula-state-machine-SOTA-ruminations.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - **Lesson (`C08`):** `app/chat/[id]/page.tsx`, `components/chat.tsx`, `components/chat-transcript.tsx`, `components/room/{use-chat-room-model,chat-header,chat-dock-section,chat-transcript-section,session-model,lesson-closure-card}.ts(x)`, `components/{question-dock,question-dock-footer,question-note-input,dock-overlay,dock-morph,answered-card,fold,board-activity-row,confidence-rail,reading-thinking,plugin-question-dock,plugin-problem-dock}.ts(x)`, `components/platform/transcript-viewport-controller.tsx`, `src/core/{transcript-viewport,board-physics,turn-timeline,question-core}.ts`, `src/agent/prompts/shared/{20-question-tools,21-free-recall,25-confidence}.md`.
   - **Side Notes & Citations (`C09`):** `components/{side-thread,selection-toolbar,citation-chip,citation-comment-editor,citation-comment-popover,md-blocks}.tsx`, `components/room/use-chat-citations-and-side-thread.ts`, `components/platform/{markdown-reference-context,sky-reference-peek,chat-reference-peek,source-reference-peek}.tsx`, `src/core/{side-chat-anchor,remark-citations}.ts`, `src/server/{side-chat,side-chat-grounding}.ts`, `src/agent/side-chat.ts`.
   - **Practice & Practice→Sky (`C10`):** `components/{practice-dock,practice-cards,sky-sync-pill,delete-session-dialog}.tsx`, `components/curricula/{practice-agenda-panel,curriculum-step-sheet}.tsx`, `components/sky/chain-table-body.tsx`, `components/sidebar/sidebar-dialogs.tsx`, `src/agent/tools/practice.ts`, `src/core/{practice-problems,session-modes,coverage,source-organization,curriculum-watermarks}.ts`, `src/server/{curricula,curriculum-sync,sky-evidence-sync}.ts`, `app/api/graph/coverage/extract/route.ts`.

### Owned Cogs & Accountability Scope
- **`C08` — Lesson Room & Interactive Assessment Engine**
  - Account for:
    1. **Confidence Meter (`79%` real usage in `data-smoke`!):** Currently 100% cosmetic outside LLM text, untouched `50%` default indistinguishable from deliberate `50%`, MCQ-only. Design an honest, low-friction calibration & deterministic signal contract (without gamification!).
    2. **Free Recall (`explain`/`recall`, `0` real runs in `data-smoke`):** `AnsweredCard` & `Fold` ignore `record_explanation_grade` (staying green on `passed: false`), missing `"Not sure yet"` button despite dead code in `curriculum-mastery.ts:378`, missing confidence rail, no grading tool on probing `recall`, rigid all-or-nothing global toggle.
    3. **Add a Note to Your Thinking (`41%` real usage):** Unreachable half-retired `ReadingThinkingField` (`dock-overlay.tsx:735`) contradicting `20-question-tools.md:10`; `coding_question` compaction dropping `readingThinking`.
    4. **Transcript & Pagination:** Click-only `Show earlier messages`, `Ctrl+F` (`SessionFind`) blind to unloaded pages, and giant 900–990 LOC room controllers (`session-model.ts`, `use-chat-room-model.ts` 47-prop `ChatProps`, `chat.tsx`, `chat-transcript.tsx`, `dock-overlay.tsx`).
- **`C09` — Side Notes, Cite & Cross-App Citation Graph**
  - Account for: Broken `[note:<id>]` citations (clickable buttons that unconditionally fail); silent dead-link styling for deleted `[sky:]`/`[chat:]`/`[source:]` targets; Side-Chat hard-failing with HTTP 400 on context overflow (zero compaction/windowing); Side Notes invisible to Sky extraction (`coverage.ts:52-60`); cross-segment quote rejection HTTP 400 (`side-chat.ts:171-180`); `CSS.highlights` resilience across pagination/rerenders.
- **`C10` — Practice Room & Retrieval Mechanics (CRITICAL: `Practice → Add to Sky`)**
  - Account for:
    1. **The 6-Layer `Practice → Add to Sky` Split-Brain Contradiction:** TopBar `SkySyncPill` & `/api/graph/coverage/extract` permit Practice charting while `writesToSky: false` (`session-modes.ts:74`) blinds `coverage.ts` to `problem.statement`/`modelSolution`/`practice-thinking`/`conclude.verdict`, hides Practice-born chains in Sky `ChainTable`, disables cascade delete in `DeleteSessionDialog` with dishonest `"Your Sky is untouched"` copy (contradicting `getCurriculumDeletionImpact` & `sky_node_evidence` cascade), and omits Sidebar `CoverageMenuBlock`. Propose ONE crystal-clear, end-to-end consistent contract!
    2. **Banked Problem Smart-Resume Bypass:** Both `curriculum-step-sheet.tsx:737` and `practice-agenda-panel.tsx:90` hardcode `{ problemId: p.id, fresh: true }`, completely bypassing `findResumableUnitSession`.
    3. **Invisible `R0–R5` Hint Ladder:** Zero deterministic rung indicator (especially punitive in Skip Challenge where one `R1` nudge fails test-out).
    4. **Dead `origin: "generated-drill"`** schema and absence of confidence rating on Practice.

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track A (`C01`, `C02`):** `SideThreadPopover` z-index layer, unified learner Markdown/LaTeX/`PathText` across Main Board & Side-Chat.
- **With Track D (`C11`, `C12`):** Confidence → mastery/hypercorrection/spacing signal; banked problem smart-resume UX (`StepSheet` + `PracticeAgendaPanel`); Skip Challenge rung transparency; `generated-drill` fate.
- **With Track E (`C13`):** **Authoritative `Practice → Add to Sky` contract** (`canWriteToSky` vs `autoExtractsToSky` OR retirement of Practice charting) + Side Notes → Sky extraction posture.
- **With Track F (`C17`, `C18`):** Compaction pinning active unconcluded `problem`+`modelSolution` & preserving `record_explanation_grade`/quiz calibration/sketches; Side-Chat context overflow windowing; Free Recall prompt/tool parity.
- **With Track G (`C20`, `C21`):** `ChatProps` (47 props) decomposition & breaking `components/` cycles; `coding-questions` default-enable alignment.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-C.md`)
1. **Header & Back-Links** to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`, including your own temp-copy SQLite verification of `adhoc/data-smoke`).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (every Accountability Question & broken promise under `C08–C10` with disposition).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C08`, `C09`, `C10`):** Industry SOTA patterns, exact state transitions & UI/API contracts, module boundaries (`< 1,000 LOC`, 4-layer ESLint clean), edge cases, projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (especially your full architectural recommendation on `Practice → Add to Sky`, Confidence, Free Recall, and Side-Chat overflow).
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit.**
7. **Section 6 — Phased Workstream Blueprint (`C-WS1`, `C-WS2`, ...) & Verification Matrix.**
````

---

## Prompt 4 of 8 — Track D Solution Architect (Outer Curriculum Loop — Studio, State Machine & Spaced Repetition: `C11`, `C12`)

````markdown
You are an independent **Principal Solution Architect (Track D — Outer Curriculum Loop: Curriculum Studio, Spatial Path Views, Mastery State Machine & Spaced Repetition)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or mutate `adhoc/data-smoke/`. (If you query `adhoc/data-smoke/workbench.db`, copy `workbench.db`, `-wal`, and `-shm` to an OS temp directory first, query read-only, and delete the temp copy.) Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-D.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly. Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE & PROTECT `CS-WS1..5`:** Features are frozen. Preserve every invariant won in `curricula-state-machine-SOTA-plan.md` (`v13` commutative folding, server-gated Skip Challenge, `resetAtMs`/`skipValidAfterMs` watermarks, live `UnitRoomSnapshot`) while elevating `C11` and `C12`—especially **Spaced Repetition**—to true industry SOTA.
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim, query a temp copy of `adhoc/data-smoke` across all 6 curricula (`86` units, `133` problems), challenge every nudge, and hunt for edge-case bugs in Skip Challenge and Revisits (`0` live runs exist in `data-smoke`!).

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track D (`C11`, `C12`)**, **§4 (`CW` & 6 Invariants)**, **§5**, **§6 (Journey 2)**, **§7**, and **§8 (Checklist items for Curriculum #1–#7)**.
2. Product & prior curriculum canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md`, `ruminations/architecture.md`, `ruminations/curricula-state-machine-SOTA-ruminations.md`, `ruminations/curricula-state-machine-SOTA-plan.md` (skim summary/invariants).
3. Inspect the actual source files directly in `brainworkbench/`:
   - **Curriculum UI & Discuss (`C11`):** `app/curricula/**`, `components/curricula/**`, `src/core/curriculum-layout.ts`, `src/server/{curricula,curricula-context,curriculum-delta,curriculum-sync-delta}.ts`, `app/api/curricula/**`.
   - **State Machine & Spaced Repetition (`C12`):** `src/core/{contracts/curriculum,curriculum-dag,curriculum-mastery,curriculum-revisit,curriculum-watermarks,unit-room-projection}.ts`, `src/server/{curriculum-sync,curriculum-lesson-evidence}.ts`, `src/agent/tools/{curriculum,curriculum-inspect,curriculum-skip}.ts`, `src/store/{curricula,curriculum-problems}.ts`, `components/home/home-greeting.tsx`, `components/sidebar/curricula-sidebar-list.tsx`.

### Owned Cogs & Accountability Scope
- **`C11` — Curriculum Studio & Spatial Path Views (Folio, Syllabus, Path, Discuss, Revisions)**
  - Account for:
    1. **Folio cross-chapter blind spot:** `FolioChapterConnectors` drops all inter-chapter edges, secondary cards show tiny hover-only chips (`.slice(0,2)`), and **`FolioDeskSlip` (the focal card!) NEVER renders `crossChapterPrereqs` or `crossChapterUnlocks`**; root parallel tier drops `"Take in any order"` (`curriculum-atlas.tsx:148`); silent drop when `y2 <= y1 + 2`.
    2. **Syllabus gaps:** Flattens tiers (erasing parallel topology), hides summaries, truncates titles, lacks calm filter/search (gaps / due revisits / unstarted).
    3. **Draft `View full map` completely non-clickable (`curriculum-draft-studio.tsx:314-339`):** Learners cannot inspect step objectives, summaries, or banked problems before activating a drafted path.
    4. **Write-only `curriculum_revisions` graveyard:** Full structural snapshots stored on activation + every patch + working `GET` route, yet **zero UI and zero rollback/undo**.
    5. **Discuss scaling & thrashing:** `app/curricula/[id]/page.tsx:50-54` bypasses `SSR_TAIL_LIMIT` (eagerly hydrating 100% of architect messages); Dec 29 DP session fired **11 sequential `curriculum_inspect` calls** (`345k` cached tokens in 1 turn) before patching all 12 units.
    6. **Orphaned/dead contracts & stale clock:** `learnerNotes` (full backend, zero UI), `CurriculumStatus = "archived"` (dead), frozen `nowMs` on mount across Atlas/Syllabus/Studio/StepSheet, and zero lightweight manual edit for minor typos.
- **`C12` — Curriculum State Machine, Mastery Ledger & Spaced Repetition**
  - Account for:
    1. **Headline Count Contradiction on `bypassed` Units:** Chapter headers & `reconcileCurriculumCompletion` exclude `bypassed` from the denominator while TopBar, Sidebar, and Home include `bypassed` in `totalUnits` — producing **`"Complete"` alongside `"4 of 5 solid"`**!
    2. **Spaced Repetition (`4.5 / 10` today):** Ships **`spacedRevisits: false` by default**; fixed 4-rung Cepeda ladder `[3, 10, 28, 75]` ignores difficulty, individual forgetting curve, hint-rung granularity (`R1` vs `R4` identical `+2d`), and Confidence calibration; **zero FIRe (Fractional Implicit Repetition)** across DAG prerequisite edges; **zero FSRS/HLR** (even though `ts-fsrs` already exists in the repo for benched flashcards!); frozen `nowMs`; flat `+7d` snooze (`curricula.ts:792`); 1-hop-only structural remediation; Home capped at 1 revisit cue across all curricula.
    3. **State-Machine Edges & Untested Paths:** Unprotected manual API `PATCH` overrides (only `manualStatusFloor: "explored"` survives re-folding); dead `dontKnow` check for `explain` (`curriculum-mastery.ts:378`); dead `origin: "generated-drill"`; thorough static & test-plan audit of **Skip Challenge** (pass, partial-fail, dismiss, abort, re-attempt) and **Revisit** end-to-end given `0` live runs in `adhoc/data-smoke`.

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track B (`C04`, `C06`, `C07`):** Unified `bypassed`-aware summary counts in Home & Sidebar; Settings → Curricula `spacedRevisits` default & knob honesty; Curricula Notebook posture.
- **With Track C (`C08`, `C10`):** Banked problem smart-resume (`StepSheet` + `PracticeAgendaPanel`); Confidence / hint-rung / Free-Recall feeds into mastery & spaced repetition; `generated-drill` fate.
- **With Track E (`C13`, `C14`):** `unit.skyNodeIds` ↔ `sky_node_evidence` attribution precision; root curriculum semantic indexing.
- **With Track F (`C17`, `C18`):** Batch/multi-unit `curriculum_inspect` ergonomics (ending the 11-call loop); Discuss `SSR_TAIL_LIMIT` pagination (`C21`).

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-D.md`)
1. **Header & Back-Links** to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`, including your own temp-copy `adhoc/data-smoke` audit + full Skip Challenge & Revisit code trace).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (including explicit adjudication on `curriculum_revisions`, `learnerNotes`, `"archived"`, `generated-drill`, and `spacedRevisits` default).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C11`, `C12`):** Industry SOTA benchmarks (Math Academy FIRe, FSRS, DAG visualization, revision/rollback UX), exact mathematical/state-machine specs for Spaced Repetition & DAG mastery (note whether zero DDL migration is possible or if a clean `v14` migration is justified!), module boundaries (`< 1,000 LOC`, 4-layer ESLint clean), projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (for Tracks `B`, `C`, `E`, `F`, `G`).
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit** (zero gamification, calm non-nagging revisit UX, zero pedagogy lobotomy).
7. **Section 6 — Phased Workstream Blueprint (`D-WS1`, `D-WS2`, ...) & Offline + Simulated Live Verification Matrix** (specifically certifying Skip Challenge and Spaced Revisits).
````

---

## Prompt 5 of 8 — Track E Solution Architect (Your Sky, Semantic Search & Unified Study Materials: `C13`, `C14`, `C15`)

````markdown
You are an independent **Principal Solution Architect (Track E — Your Sky Knowledge Graph, Semantic Search & Unified Study Materials / Blobs)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or mutate `adhoc/data-smoke/`. (If you query `adhoc/data-smoke/workbench.db`, copy `workbench.db`, `-wal`, and `-shm` to an OS temp directory first, query read-only, and delete the temp copy.) Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-E.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly. Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE:** Features are frozen (`flashcards` and `competitive-arena` remain benched). Bring `C13`, `C14`, and `C15` to **battle-tested industry SOTA** while keeping Chalk & Sky 100% local-first, zero-telemetry, and zero-native-addon (`node:sqlite` WAL).
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim in `brainworkbench/` and query a temp copy of `adhoc/data-smoke` (`117` live Sky nodes, `165` `graph_positions`, `204` `sky_node_evidence`, `1,547` Float16 vectors, `5` corpus sources, `61` PNG blobs). Challenge every nudge from first principles.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track E (`C13`, `C14`, `C15`)**, **§4 (`CW` & 6 Invariants)**, **§5 (`N×N` Topology, especially Edges #1, #3, #8, #10)**, **§6 (Journeys 1, 2, 4, 5)**, **§7**, and **§8 (Checklist items for Sky #1–#5, Semantic Search #1–#3, App Experience #8, Practice #1)**.
2. Product & architecture canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md`, `ruminations/architecture.md` (§3, §6), `ruminations/sky-sanctity-plan.md`, `ruminations/code_quality_analysis.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - **Your Sky (`C13`):** `app/knowledge/**`, `components/{graph-view,chain-table,sky-sync-pill,delete-node-dialog,notes-import,source-folder-tree}.tsx`, `components/sky/**`, `src/core/{graph,layout,layout-settle,graph-merge,graph-deletion,proposition-candidates,sky-evidence-attribution,session-folders,source-organization}.ts`, `src/store/{graph,sky-evidence}.ts`, `src/server/{graph,source-deletion,sky-evidence-sync,source-organization}.ts`, `src/agent/subagents/{extraction,extraction-stages}.ts`, `src/agent/tools/graph.ts`, `app/api/graph/**`.
   - **Semantic Search & Enquiry (`C14`):** `src/core/{embeddings,sky-enquiry}.ts`, `src/store/{vectors,curricula-fts,corpus-chunks,chat-search}.ts`, `src/server/{embeddings,embeddings-helpers,corpus-embeddings,enquiry,enquiry-helpers}.ts`, `app/api/{enquiry,search,embeddings/rebuild}/route.ts`, `components/platform/global-search-*.ts(x)`, `components/settings/{embeddings-section,embedding-model-change-dialog}.tsx`.
   - **Files, Study Materials & Blobs (`C15`):** `src/core/attachments.ts`, `src/server/{document-ingestion,curriculum-sources,corpus-folder-ingest,corpus-compiler,corpus-vision,corpus-refresh,attachment-documents}.ts`, `src/store/{chat-sources,corpus-chunks,corpus-compilation,curriculum-sources-helpers,sqlite/blobs}.ts`, `app/api/{attachments/document,blobs/[hash],corpus/sources/[id]/excerpt,chats/[id]/sources/**,curricula/[id]/sources/**}/route.ts`, `components/platform/{materials-popover,source-reference-peek}.tsx`, `components/{attachment-client,use-attachment-draft,attachment-tray,attach-files-button,file-drop-registry}.ts(x)`.

### Owned Cogs & Accountability Scope
- **`C13` — Your Sky Knowledge Graph (Canvas, Notebooks, Deduplicacy, Honesty & Consultation)**
  - Account for:
    1. **Canvas Performance & Zoom Fidelity:** $O(N)$ `projected[]` allocation per `pointermove` (no spatial index); $O(N^2)$ synchronous `Math.exp` ambient KDE on Home; full LaTeX parse + `ctx.measureText` rebuild on EVERY physics tick; $O(N^2)$ label collision culling per frame; 3-pass CPU `getImageData` box blur during drag; missing `matchMedia(resolution)` DPR listener; `kFit` formula mismatch (`56` vs `40`) & stale `%` on resize; wheel zoom-only (no trackpad pan vs pinch); double-click reset broken when a star is selected; `?highlightChat=` dropping reinforced older stars; Home `AmbientSkyCanvas` Paper-mode bug (`isPaper === false`).
    2. **Notebooks & Notes Import:** `src/server/source-deletion.ts:76-86,240-250` **leaking orphan `sky_node_evidence` rows**; `48` orphaned `graph_positions` rows (`29%` bloat in `data-smoke`); no URL import for Sky Notes; scanned PDFs rejected (`"OCR not supported"`) despite Curricula vision support; path-hashed `src_` ID collisions.
    3. **Deduplicacy & Maintenance:** Zero batch "Tidy Sky" maintenance workflow (duplicate triage, orphan/isolated stars, bulk merge/delete); coarse global extraction lock blocking unrelated edits (`409`); no alias/chain edit or single-chain (`arg_*`) delete UI; `SkyMergeDialog` hardcoding disabled Flashcards copy.
    4. **Epistemic Honesty & Utility:** **Mastery evidence 100% invisible on canvas**; `SkyIdeaPanel:409` hiding `"Part of <unit>"` curriculum linkage on untested stars & omitting explicit `"Exposure only"` cue; `31%` `unit_fallback` evidence in `data-smoke` (uncapped Practice fan-out vs cap 6 in Lesson; direct `targetNodeIds` skipping live-node validation); multi-premise joint chains hidden in `SkyIdeaPanel`; birth-session-only clustering.
    5. **Search & Composer Consultation:** Sky search dropdown capped at 8 items with zero ArrowUp/Down keyboard nav; `ChainTable` picker lexical-only with zero mastery filters; zero mid-session star picking in room composers; Home empty-picker cold-fetch flash; **Practice-born chains hidden in `ChainTable`**.
- **`C14` — Semantic Search, Vector Engine & Unified Enquiry (`Ctrl+K`)**
  - Account for: Broken `Ctrl+K` `"Load more"` pagination (client requests `60..200`, server clamps `MAX_ENQUIRY_LIMIT = 30`); `embeddings.scopes.*` ignored at query time (`enquiry.ts:253`), hidden/reset in UI, and asymmetric on rebuild; `800ms` interactive timeout (docstring says `2,000ms`) tripping a `25s` model blackout; `250ms` fast-lexical swap jumping results & resetting `activeIndex`; uncalibrated global `minScore: 0.35`; cross-target `/ targetMaxScore` inflation; OpenRouter `dimsHint: 768` lie (storing 1536d/3072d); `auto` mode ignoring `ollama_local`; `450`-tok corpus chunks vs `400`-tok embedder double-chunking; 1-chunk-per-book Material collapse; folder `filePath` semantic post-filter starvation; root curriculum & `chat_message`/`side_note` unembedded status; $O(N)$ linear scan + `Math.pow` Float16 decode + full `corpus_chunk` cache flush on any write at 10k–50k vectors; disjoint rebuild locks + zero cancel + `"indexed stars"` miscount in `EmbeddingModelChangeDialog`.
- **`C15` — Unified File Handling, Study Material Corpus & Media Blobs**
  - Account for: **Browser-only `"Retry indexing"` / `"Resume indexing"` ALWAYS returning HTTP 403** (`corpus-refresh.ts:248-259`); missing material Rename, Inspector/Preview/Download from `MaterialsPopover`, URL input UI (and standalone Chat URL route + URL refresh), standalone Chat `"Locate file"` relink & `PATCH`, `contextMode` UI toggle, and browser blob Replace; Desktop vs Browser composer drop divergence & orphaned `chat_sources` on cancelled browser chips; unscheduled `sweepOrphanBlobs` grace-period leak + 4× synchronous `LIKE` full-table scans on delete; silent error masking (`dossier.compileError` hidden, undo-detach swallowing `DELETE` failures); legacy/visual uncompiled sources stranded (`2/5` in `data-smoke`).

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track B (`C04`, `C06`, `C07`):** Authoritative `graph.enabled === false` contract across all 10 surfaces; `embeddings.scopes.*` UI & query honesty; Notebook cross-room namespace; Sky Picker cold-fetch fix.
- **With Track C (`C08`, `C09`, `C10`):** **Authoritative `Practice → Add to Sky` 6-layer resolution** + Side Notes → Sky extraction posture; Sky evidence attribution precision.
- **With Track A (`C02`):** Global Search `<mark>` + Markdown/LaTeX composition; Sky Peek & Panel rendering parity.
- **With Track G (`C21`):** Scheduled indexed orphan-blob & `graph_positions` GC; vector memory/decode scaling; breaking `components/sky` & `global-search` out of the 63-file cycle.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-E.md`)
1. **Header & Back-Links** to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`, backed by temp-copy `adhoc/data-smoke` queries).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (every Accountability Question & broken cheque under `C13–C15`).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C13`, `C14`, `C15`):** Industry SOTA patterns (Obsidian/Heptabase canvas spatial index & mastery encoding, local packed-Float32/LUT vector search & RRF calibration, NotebookLM/Zotero material CRUD & lifecycle GC), exact invariants & scaling budgets (`1,000+` Sky stars @ 60 FPS; `50k` corpus chunks @ `<15ms` search), module boundaries (`< 1,000 LOC`, 4-layer ESLint clean), projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (explicit contracts for Tracks `A`, `B`, `C`, `D`, `G`).
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit.**
7. **Section 6 — Phased Workstream Blueprint (`E-WS1`, `E-WS2`, ...) & Performance/Regression Verification Matrix.**
````

---

## Prompt 6 of 8 — Track F Solution Architect (LLM Engine, Prompt Harness, Compaction & Auto-Titler: `C16`, `C17`, `C18`, `C19`)

````markdown
You are an independent **Principal Solution Architect (Track F — Multi-Provider LLM Engine, KV-Caching, Prompt/Tool Harness, Context Compaction & Auto-Titler)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or mutate `adhoc/data-smoke/`. (If you query `adhoc/data-smoke/workbench.db`, copy `workbench.db`, `-wal`, and `-shm` to an OS temp directory first, query read-only, and delete the temp copy.) Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-F.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly. Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE & PROTECT `prompt-sota-ready`:** Never lobotomize the 8 LearnHarness bedrock prompt files, never merge/rename `read`/`ls`/`find`/`grep`, never break `pdf-reader`/`visual-maker` `[toolResult, user(image)]` shapes on DeepSeek/OpenAI, and keep `PREFIX_TOKEN_CEILINGS` and `sha256(systemPrompt + tools)` KV-cache invariance sacred.
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim in `brainworkbench/` and query a temp copy of `adhoc/data-smoke` (including Dec 28–29 `chat_turns_usage`, `jobs`, and `chat_my7pqimy_2db5bb6a`). Challenge every nudge from first principles.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track F (`C16`, `C17`, `C18`, `C19`)**, **§4 (`CW` & 6 Invariants)**, **§5 (`N×N` Topology, especially Edges #2, #4, #6)**, **§6 (Journeys 1, 2, 3)**, **§7**, and **§8 (Checklist items for App Experience #3, #4, #7, #10, #12)**.
2. Product & prior harness canon: `brainworkbench/PRODUCT.md`, `ruminations/vision.md`, `ruminations/architecture.md` (§4, §5), `ruminations/prompt-harness-sota-ruminations-v2.md`, `ruminations/prompt-SOTA-aftermath.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - **LLM Engine, Providers & Streaming (`C16`):** `src/agent/models.ts`, `src/agent/antigravity/**`, `src/agent/claude-code/**`, `src/agent/{chatgpt-stream,subscription-stream}.ts`, `src/server/{model-catalog,live-models,remote-model-catalog,keys,custom-provider,turn-stream,turn-dispatch,turn-liveness,turn-runs,turn-preparation,dismissal-park,prompt-context,jobs,jobs-recovery,observability,events-stream}.ts`, `src/server/pi/ui-stream.ts`, `src/core/{cache-metrics,provider-errors}.ts`.
   - **Tools, Prompts, Subagents & Eval (`C17`):** `src/core/{tool-registry,argument-heal,personas}.ts`, `src/agent/{teacher-agent,curriculum-architect-agent,tools.ts,tool-execute.ts,prompt-segments.ts,narration-guard.ts,system-prompt.md}`, `src/agent/tools/**`, `src/agent/prompts/**`, `src/agent/subagents/**`, `components/settings/prompt-segment-dialog.tsx`, `scripts/eval/**`, `tests/p-ws6-prompt-ssot-lint.test.ts`.
   - **Compaction & Room Memory (`C18`):** `src/core/{compaction,context-budget,context-usage,native-message-scans}.ts`, `src/server/{compaction,chat-handler,turn-stream}.ts`, `components/{compaction-divider,session-controls-popover}.tsx`, `components/room/turn-error-banner.tsx`.
   - **Auto-Titler (`C19`):** `src/server/auto-title.ts`, `src/agent/prompts/titler/00-base.md`, `src/server/turn-stream.ts`, `components/platform/start-curriculum.ts`, `components/opening-prompt.ts`, `components/room/use-chat-title.ts`, `app/api/chats/[id]/route.ts`.

### Owned Cogs & Accountability Scope
- **`C16` — Multi-Provider LLM Engine, KV-Caching & Real-Time Streaming**
  - Account for:
    1. **Antigravity ACP (`48–74%` zero-token steps in Dec 28–29 `data-smoke`):** Single-process blast radius (`acp-connection.ts`); `usage: 0` on intermediate steps & silent dropped usage on cancel/evict (`acp-session.ts:532,567`); averaged context heuristic (`:589`); missing `downscaleMessagesToImageBudget` on warm Path 1B & Path 2 (`:753,822`); upstream MCP timeout forcing cold replay.
    2. **ChatGPT OAuth:** `chatGPTPayload()` silently stripping `prompt_cache_retention` (`chatgpt-stream.ts:27-39`); `maxRetries: 0`; prefix-busting 30 MB image trimming.
    3. **Claude Code CLI:** Killing process on every `end_turn` (cold replay on normal replies); trailing user/steer beside tool result killing parked process; unbounded `live-processes.ts` pool.
    4. **Anthropic TTL Economics, SSE & Stuck Jobs:** Turn-1 `"short"` → Turn-2 `"long"` triggering full 2.0× cache rewrite; `events-stream.ts:24-92` missing `req.signal.abort` listener; `2` historical `done/pending` jobs permanently stuck in `adhoc/data-smoke` (`job_mxyr4zox`, `job_my2pgmm6`).
- **`C17` — Prompt Harness, Tool Ergonomics, Subagents & Eval Infrastructure**
  - Account for: **11 foreground tools bypassing 30s `serverExecute` abort/timeout guard**; `plan_init` & `probe_done` returning `isError: false` on validation refusal; fail-fast validation on 5 tools; remaining `anyOf`/`patternProperties` seams (`nodeObjectives`, `correctAnswer`, `rung`/`missClass`, `milestoneId`); Dec 29 **11-call sequential `curriculum_inspect` loop** (`345k` cached tokens in 1 turn); `inspect_page` skipping `model.inputLimits.images.resize`; `web_search`/`web_fetch` ignoring `execCtx.signal` + third-party `fetchViaJina` privacy breach (`web.ts:61`); `send_to_user` & `narration-guard` absent from Practice/Skip/Architect/Arena + stale docstring; prompt-vs-tool bijection drift (`00-phase-gate.md:5`, `40-jobs.md`, `55-images.md`, gendered `system-prompt.md`); `pi-run.ts` **dead `transientRetries`** + **KV-busting `synthesisOnCutoff`**; vision subagents skipping TypeBox validation; `PromptSegmentDialog` blind to `titler`/compaction/subagent prompts + non-atomic save/activate; eval blind spots (`k=1`, 0 live Claude/Free-Recall/real-compaction runs).
- **`C18` — Context Compaction & Room Memory Handling**
  - Account for: **CRITICAL phantom `"tidy room memory"` promise (`turn-error-banner.tsx:253`) with ZERO manual compaction UI or API route**; **split-brain `measuredContextTokens()`** ignoring `acpContextTokens` & `acpUsageStepSpan` (blank or falsely 100%-pinned Room Memory bar, disappearing post-compaction); **compaction trigger ignoring Claude Code `cliContextWindow`**; naive `chars / 4` unanchored estimator (`compaction.ts:137`); **7 information-loss seams in `extractSessionInvariants()`** (especially active unconcluded `problem` + `modelSolution` NOT pinned before `compactionCutIndex`, plus `record_explanation_grade`, quiz outcomes/confidence, `probe_done`, side-note anchors, visual sketch content, silent cap eviction); hardcoded summarizer prompt + `role: "researcher" as never` misattribution; broken compaction cache-write telemetry (`cache-metrics.ts:61` vs `server/compaction.ts:297`); Side-Chat HTTP 400 with zero compaction.
- **`C19` — Auto-Titler**
  - Account for: **Architect Turn-1 auto-titler dead** (`start-curriculum.ts` `deriveCurriculumTitle` trips `isArchitectTitleLocked`); image/sketch-only opening stash corruption (`opening-prompt.ts:52,61`) + backend silent abandonment on question-only Turn-1 replies; multi-step Turn-1 `firstReply` truncation (`auto-title.ts:184`); manual rename (`PUT /api/chats/[id]`) not calling `abortAutoTitle` + missing persisted `titleUserLocked` on standalone chats; plugin/Arena `kindLabel` falling through to `"lesson"`; `useChatTitle` fetching full `/api/chats/[id]` instead of `?view=meta` + 1200ms UI delay mismatch; uneditable module-cached `titler/00-base.md`.

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track B (`C04`, `C07`):** `opening-prompt.ts` & `start-curriculum.ts` provisional title vs user-locked title contract; `visual=false` / `show_image` gating; Settings `cacheRetention` honesty for `cheap`/`vision`.
- **With Track C (`C08`, `C09`, `C10`):** Compaction pinning active `problem`+`modelSolution` & preserving `record_explanation_grade`/Confidence/Side Notes; Side-Chat overflow windowing; Free Recall prompt/tool parity.
- **With Track D (`C11`, `C12`):** 1-hop batch `curriculum_inspect` contract; Discuss posture guidance preventing `curriculum_propose_draft` errors after activation.
- **With Track G (`C20`, `C21`, `C22`):** Provider child-process lifecycle & Windows cleanup (`killServer`, Claude/ACP pools); local-first privacy stance on `fetchViaJina`.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-F.md`)
1. **Header & Back-Links** to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`, backed by temp-copy `adhoc/data-smoke` telemetry queries).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (every Accountability Question & broken cheque under `C16–C19`).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C16`, `C17`, `C18`, `C19`):** Industry SOTA patterns (Claude Code `/compact` & invariant pinning, provider capability matrix, uniform tool execution envelope, zero-race auto-titler), exact KV-cache & token-budget proofs, module boundaries (`< 1,000 LOC`, 4-layer ESLint clean), projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (for Tracks `B`, `C`, `D`, `G`).
6. **Section 5 — Weave-Preservation Proof & Zero-Lobotomy / Feature-Freeze Audit.**
7. **Section 6 — Phased Workstream Blueprint (`F-WS1`, `F-WS2`, ...) & Offline + Targeted Live Eval Certification Plan.**
````

---

## Prompt 7 of 8 — Track G Solution Architect (Plugins, Persistence/Perf/Maintainability, Icons, Distribution & Security: `C20`, `C21`, `C22`)

````markdown
You are an independent **Principal Solution Architect (Track G — Plugin Platform & Core 3 Extensions, Persistence/Performance/Maintainability, Desktop Distribution, App Icons, Security & Git Public Readiness)** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO CODE CHANGES:** Perform analysis and architecture design ONLY. Do **NOT** modify, create, or delete any file in `brainworkbench/` or mutate `adhoc/data-smoke/`. Write **ONLY** your single solution document: `ruminations/polish-beta-1-sota-solution-track-G.md`.
2. **NO CONCURRENT EDITS TO SHARED DOCS:** Do **NOT** edit `ruminations/polish-beta-1-sota-ruminations.md` directly. Link back to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) prominently in your header and traceability table.
3. **BETA-1 FEATURE FREEZE:** New features are frozen. `flashcards` and `competitive-arena` remain **benched** — do NOT polish their UX or promote them; instead audit and architect **strict security & packaging containment** (fixing P0 leaks and deciding cleanly whether they ship in default Beta-1 bundles).
4. **ANTI-RUBBER-STAMPING MANDATE:** Independently verify every `file:line` claim, static-analysis metric, packaging config, and security seam directly in `brainworkbench/`. Challenge every directional nudge in `polish-beta-1-sota-ruminations.md` from first principles.

### Mandatory Grounding (Read First)
1. `ruminations/polish-beta-1-sota-ruminations.md` — Read **Calibration Rubric**, **§1**, **§2**, **§3 Track G (`C20`, `C21`, `C22`)**, **§4 (`CW` & 6 Invariants)**, **§5 (`N×N` Topology, especially Edges #4, #7, #8, #9)**, **§6 (Journeys 1, 3, 4)**, **§7 (Clusters P7, P8, P9)**, and **§8 (Checklist items for App Experience #11, #14, #15, #16, #17; Home #6)**.
2. Product, architecture & quality canon: `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/vision.md`, `ruminations/architecture.md` (§1, §2, §3, §8), `ruminations/code_quality_analysis.md`.
3. Inspect the actual source files directly in `brainworkbench/`:
   - **Plugin Platform & Extensions (`C20`):** `core-plugins.json`, `src/server/{plugin-host,plugin-slots}.ts`, `components/{plugins,plugin-manager,plugin-chrome,plugin-surfaces,plugin-code-block,plugin-code-block-cache,plugin-ui-host,plugin-settings-rows}.ts(x)`, `scripts/{build-core-plugins,build-plugin-types,plugin-loader}.mjs/.cjs`, `plugins/drawing-pad/**`, `plugins/rich-code-blocks/**`, `plugins/coding-questions/**`, `plugins/competitive-arena/src/python-runner.ts`, `plugins/competitive-arena/seed/browser/browser_fetch.py`, `plugins/flashcards/manifest.json`.
   - **Persistence, Performance & Maintainability (`C21`):** `src/store/sqlite/{db,schema-migrations,chat-codec,blobs}.ts`, `src/store/chats.ts`, `app/api/chats/[id]/route.ts`, `app/chat/[id]/page.tsx`, `app/curricula/[id]/page.tsx`, `eslint.config.mjs`, `tsconfig.json`, `next.config.ts`, `scripts/{build-server,run-tests,verify-release,sync-electron-deps}.mjs/.ts`, flat `components/*.tsx` cycle boundaries & `components/room/use-chat-room-model.ts`.
   - **Icons, Packaging, Security & Git Public (`C22`):** `electron/**`, `electron-builder.yml`, `scripts/build-icons.mjs`, `scripts/browser_fetch.py`, `app/icon.svg`, `package.json`, `LICENSE`, `README.md`, `AGENTS.md`, `.gitignore`, `.github/workflows/ci.yml`, `src/server/desktop-access.ts`, `proxy.ts`, `src/server/keys.ts`.

### Owned Cogs & Accountability Scope
- **`C20` — Plugin Platform (`apiVersion: 1`) & Core 3 Extensions (+ Benched Containment)**
  - Account for:
    1. **`drawing-pad`:** First-stroke overwrite race (`main.ts:174-205` async `load-draft` clobbering active stroke before `hasInk`); active hidden TS error (`plugins/drawing-pad/tests/frontend.test.ts:153`); silent destructive discard on `X`/`Esc`; dead `Mod+Z`/`Mod+Shift+Z` shortcuts on Home/`/chat/new` draft surfaces; Home Done async export error loss & mode-switch `"Drawing session kind changed."` crash; `annotateFromImage` race & non-undoable `pastedImage`; DPR-change blind spot & eraser/undo fidelity.
    2. **`rich-code-blocks`:** Killing warm WASM TeX worker on ANY single syntax error or timeout (`tex-runner.ts:53-57,74`); in-memory-only 32-entry `RenderCache` (no IndexedDB/disk persistence); TikZ `fixed-band` shrink constraint; exported TikZ SVG TeX font loss.
    3. **`coding-questions`:** **Disabled by default** (`category: "capability"`, contradicting `PRODUCT.md:33`); zero OS sandboxing; Windows process-tree reaping (`taskkill /T /F` missing orphans if root exits first, no Job Object) & `shell: false` breaking bare `.cmd`/`.bat` shims (`npm`/`npx`/`pytest.cmd`) on Node 20+.
    4. **Benched Containment & Security:** **P0 BYOK API key leak** in `competitive-arena/src/python-runner.ts:42-54` (`...process.env`); duplicated & unbounded RAM-buffering `browser_fetch.py`; benched `competitive-arena` & untyped `flashcards` still compiled & packaged into every installer (`core-plugins.json`).
- **`C21` — Persistence, Performance, Code Architecture & Maintainability**
  - Account for:
    1. **SQLite & Route Performance:** `getChatForView` 2–3× redundant full-transcript deserialization on `GET /api/chats/[id]?tailLimit=N`, `?view=stats`, SSR `app/chat/[id]/page.tsx`, and `app/curricula/[id]/page.tsx`; missing periodic `wal_checkpoint` / `PRAGMA optimize`; unscheduled `sweepOrphanBlobs` (grace-period leak + 4× synchronous `LIKE` scans on every delete); orphaned `graph_positions` (`48` in `data-smoke`).
    2. **Architecture & Type Safety:** **63-file circular import cluster** across 178 flat root `components/*.tsx` files + 6 internal `src/` cycles; 45 files ≥800 LOC (18 between 900–999 LOC; 47-prop `ChatProps`); `plugins/` excluded from root `tsc` & CI; 19 untyped `electron/*.cjs` files (2,699 LOC); missing `import/no-cycle`, `react-hooks/exhaustive-deps`, and `no-floating-promises` in ESLint; duplicate export in `src/core/index.ts:54-55`; brittle Turbopack `outputFileTracingIncludes` + symlink flattening; Windows `killServer()` missing `taskkill /T /F` process-tree cleanup.
- **`C22` — Desktop Distribution, App Icons, Installer/Uninstaller, Security & Git Public Readiness**
  - Account for:
    1. **App Icons:** Missing macOS `.icns`, Linux multi-size PNGs, `public/favicon.ico`, `apple-touch-icon.png`, Electron Tray; always-dark icon badge vs Paper default; regex SVG parsing in `build-icons.mjs`.
    2. **Installer, Uninstaller & Auto-Updater:** Windows x64 ONLY (zero `mac:` / `linux:` targets); unsigned installer (SmartScreen warning); **missing `publish:` block permanently disabling bundled `electron-updater`**; NSIS uninstaller silently leaving `%APPDATA%\Chalk & Sky\` (including plaintext `auth.json`!) with zero user choice; `Brain Workbench` migration (`security-helpers.cjs:71-104`) missing `plugins-state.json`, `github-copilot-credentials.json`, and `xai-credentials.json`.
    3. **Git Public Readiness & Security:** Missing consolidated root `THIRD-PARTY.md` / `NOTICE`; stale `README.md` (`v8`, Arena claim, missing `curl_cffi`); boilerplate `AGENTS.md`; `"brain-workbench"` package name / empty `homepage` / missing `repository` & `"Brain Workbench"` user-facing HTTP 403 strings (`desktop-access.ts:62,76`); `50` `learnharness` & `29` `brainworkbench` residual references + fixture path `/Users/amos/...`; plaintext `auth.json` on Windows (no Electron `safeStorage`); loopback CSP `'unsafe-inline'`; browser-only missing `Origin`+`Sec-Fetch-Site` mutation gap; CI missing plugin `tsc`/tests, macOS, and Electron packaging smoke.

### Cross-Track Seams You Must Declare Explicit Proposals For (Adjudicated by Architect #8)
- **With Track A (`C01`, `C02`, `C03`):** `drawing-pad` draft shortcuts, WCO/CSS tokens, and plugin code blocks in `static-block`.
- **With Track B (`C04`, `C05`, `C06`, `C07`):** First-class vector-editable Draw on Home; Electron History menu & updater UI honesty; breaking `components/` cycles cleanly across Sidebar/Home/Settings.
- **With Track D & C (`C08`, `C11`):** Discuss `SSR_TAIL_LIMIT` pagination; `ChatProps` decomposition; `coding-questions` default-enable impact on Lesson/Practice.
- **With Track E (`C13`, `C14`, `C15`):** Background indexed orphan-blob & `graph_positions` GC; vector cache/memory scaling.
- **With Track F (`C16`, `C17`):** Child-process tree teardown across ACP/Claude CLI/test runners; `browser_fetch.py` streaming dedup.

### Required Output Structure (`ruminations/polish-beta-1-sota-solution-track-G.md`)
1. **Header & Back-Links** to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) and [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md).
2. **Section 1 — Independent Empirical Verification Ledger** (`Confirmed` / `Corrected` / `Newly Discovered`).
3. **Section 2 — Explicit Cheque & Accountability Resolution Table** (every Accountability Question, P0 security fix, packaging/OS matrix decision, and public-repo readiness checklist item).
4. **Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C20`, `C21`, `C22`):** Battle-tested industry patterns (Excalidraw/VS Code plugin hygiene, O(limit) SQLite pagination & WAL/GC lifecycle, strict acyclic module boundaries, Electron `safeStorage` / NSIS custom `.nsh` uninstaller / GitHub Releases `publish:` / cross-platform icon pipeline), concrete refactor roadmap (`< 1,000 LOC` per non-test file), projected SOTA scores.
5. **Section 4 — Cross-Track Seam Contract Proposals** (for Tracks `A`, `B`, `C`, `D`, `E`, `F`).
6. **Section 5 — Weave-Preservation Proof & Feature-Freeze Audit.**
7. **Section 6 — Phased Workstream Blueprint (`G-WS1`, `G-WS2`, ...) & CI / Release-Gate Verification Matrix.**
````

---

## Prompt 8 of 8 — Chief Weave & Synthesis Architect (Final Compliance & Master Plan Gate — Run ONLY After Tracks A–G Complete)

````markdown
You are the **Chief Weave & Synthesis Architect** for **Chalk & Sky** (`brainworkbench/` @ `HEAD 6923abc`, SQLite WAL `workbench.db v13`).

All 7 independent Track Solution Architects (`A` through `G`) have completed their independent analyses and authored their solution documents under `ruminations/`. Your mandate is to perform a **ruthless, unbiased, cross-cutting architectural review, seam adjudication, philosophy/freeze compliance audit, and master execution synthesis**.

Use Easy MCP Browser for workspace access. Note per-turn tool limits and handle them gracefully (there is no session-level cap; you can continue across turns). Use `start_job` with log redirection for any long-running command.

### Strict Non-Negotiable Constraints
1. **ZERO APPLICATION CODE CHANGES:** You are performing synthesis, adjudication, and master planning ONLY. Do **NOT** modify, create, or delete any file inside `brainworkbench/` or touch `adhoc/data-smoke/`.
2. **EXACT PERMITTED FILE WRITES (ONLY 2 FILES):**
   - Create `ruminations/polish-beta-1-sota-master-plan.md` (the authoritative, unified, conflict-free Beta-1 SOTA Hardening Master Plan).
   - Update ONLY the **Solution Artifacts & Architect Index** section at the bottom of `ruminations/polish-beta-1-sota-ruminations.md` to link all 7 Track solution documents (`track-A.md` .. `track-G.md`) and `polish-beta-1-sota-master-plan.md` with their adjudicated status.
3. **ZERO RUBBER-STAMPING OF THE 7 ARCHITECTS:** Hold every Track Architect ruthlessly accountable. If a Track Architect rubber-stamped a nudge without verifying code, silently skipped a broken cheque or Accountability Question, introduced scope creep beyond the Beta-1 feature freeze, violated any of the 6 Weave Invariants, proposed a conflicting schema/API with a sibling Track, or risked regressing `prompt-sota-ready` / `ui-ux-sota-ready` / `curricula-state-machine-sota`, **call it out explicitly and override/reconcile it cleanly in the Master Plan!**

### Mandatory Inputs (Read ALL of These Thoroughly)
1. **Master Rumination & Prompts:**
   - `ruminations/polish-beta-1-sota-ruminations.md` (especially `§2` Scorecard, `§3` All 22 Cogs, `§4` Weave `CW` & 6 Non-Negotiable Invariants, `§5` `N×N` Topology & 10 Collision Edges, `§6` 5 User Journeys, `§7` 9 Problem Clusters, `§8` 63-Item Beta-1 Checklist, `§9` Handoff Rules)
   - `ruminations/polish-beta-1-sota-prompts.md`
2. **Product & Architectural North Star:**
   - `ruminations/vision.md` (§1–§3), `ruminations/architecture.md`, `brainworkbench/PRODUCT.md`, `brainworkbench/DESIGN.md`, `ruminations/code_quality_analysis.md`.
3. **ALL 7 Independent Track Solution Documents:**
   - `ruminations/polish-beta-1-sota-solution-track-A.md` (`C01`, `C02`, `C03`)
   - `ruminations/polish-beta-1-sota-solution-track-B.md` (`C04`, `C05`, `C06`, `C07`)
   - `ruminations/polish-beta-1-sota-solution-track-C.md` (`C08`, `C09`, `C10`)
   - `ruminations/polish-beta-1-sota-solution-track-D.md` (`C11`, `C12`)
   - `ruminations/polish-beta-1-sota-solution-track-E.md` (`C13`, `C14`, `C15`)
   - `ruminations/polish-beta-1-sota-solution-track-F.md` (`C16`, `C17`, `C18`, `C19`)
   - `ruminations/polish-beta-1-sota-solution-track-G.md` (`C20`, `C21`, `C22`)
4. **Spot-Verify Contested Claims Directly in `brainworkbench/`:** Whenever two tracks disagree on a `file:line` behavior, SQLite schema need, or runtime invariant, inspect the actual code in `brainworkbench/` directly to adjudicate from ground truth.

### Six Mandatory Audit & Synthesis Gates You MUST Execute

#### Gate 1 — Per-Track Accountability & Quality Audit (`A`–`G`)
Grade each of the 7 Track Solution documents honestly on:
- Empirical rigor (did they independently verify & uncover new truths, or just rephrase the rumination?),
- Completeness (did they answer 100% of their Cog Accountability Questions and broken cheques?),
- Industry SOTA depth (did they bring battle-tested patterns rather than surface band-aids?),
- Philosophy & Feature-Freeze discipline (zero gamification, zero jargon, zero unapproved bells-and-whistles, benched plugins kept benched),
- Flag any omissions, weak hand-waving, or over-engineering and explicitly correct them.

#### Gate 2 — Authoritative Cross-Track Seam Adjudication (All 10 Collision Edges)
Reconcile every overlapping proposal across Tracks `A`–`G` into **ONE binding canonical decision** with clear ownership:
1. **`Practice → Add to Sky` (`C` vs `E` vs `B`):** One single contract across `session-modes.ts`, `coverage.ts`, `SkySyncPill`, `ChainTable`, `DeleteSessionDialog`, and Sidebar menu.
2. **`graph.enabled === false` & `embeddings.scopes.*` (`B` vs `E` vs `F`):** One unambiguous toggle contract closing all 10 Sky-off leaks and query/rebuild scope honesty.
3. **AGY ACP ↔ Compaction ↔ Room Memory ↔ Side-Chat Overflow (`F` vs `C`):** One shared context measurement source of truth, honest manual `"Tidy room memory"` contract, active `problem`+`modelSolution` cut-pinning, and Side-Chat overflow handling.
4. **Home Launchpad ↔ Drawing Pad ↔ Auto-Titler ↔ Attachments (`B` vs `G` vs `F` vs `E`):** First-class Home composer/preview/annotate/vector-Draw, `opening-prompt.ts` image-only fix, Architect provisional vs user-locked titles, unified drop/material indexing.
5. **Universal Rendering (`A` vs `C` vs `E`):** One canonical Markdown/LaTeX/code/`PathText`/`<mark>` rendering contract across Main Board, Side-Chat, Sky Peeks/Panels, and Global Search.
6. **Navigation ↔ Keyboard ↔ Electron Native Menu (`B` vs `A` vs `G`):** One non-hijacking shortcut/accelerator hierarchy, single room-transition/loader FSM, synchronized Back/Forward + scroll restoration.
7. **Curriculum Statuses ↔ Spaced Repetition ↔ Confidence ↔ Free Recall (`D` vs `C` vs `B`):** Single `bypassed`-consistent denominator, decisive Beta-1 Spaced Repetition contract (FIRe/FSRS vs hardened Cepeda, default ON vs OFF), deterministic Confidence & Free Recall parity, banked-problem smart-resume.
8. **Sky Mastery Honesty ↔ Semantic Search Scaling ↔ Blob/Position GC (`E` vs `C` vs `G`):** Non-gamified canvas mastery encoding, vector storage/caching & `Ctrl+K` pagination contract, scheduled indexed GC (`blobs`, `graph_positions`, `sky_node_evidence`).
9. **Component Architecture, SQLite Perf & CI Gate (`G` vs All):** Dissolving the 63-file `components/` SCC and `getChatForView` redundant deserialization without churning unrelated workstreams; per-plugin `tsc`/tests + `electron/*.cjs` checking in CI.
10. **Public Release, Security & Benched Containment (`G` vs `F` vs `B`):** P0 `competitive-arena` env key scrubbing & packaging disposition, `fetchViaJina` privacy ruling, `coding-questions` default-enable ruling, `electron-updater` `publish:` feed, NSIS uninstaller data prompt, Electron `safeStorage`, OS target matrix & icons, Git public hygiene.

#### Gate 3 — Global Invariant & Budget Reconciliation
- **SQLite Schema Budget:** Consolidate every proposed schema change across all 7 tracks into **at most ONE clean transactional migration (`v13 → v14`, or confirm `v13` zero-DDL where possible)** — never allow 4 fragmented ad-hoc schema bumps!
- **Prompt & KV-Cache Budget:** Confirm zero alterations to the 8 LearnHarness bedrock files, confirm `PREFIX_TOKEN_CEILINGS` and `sha256(systemPrompt + tools)` prefix stability stay intact, and identify the minimal set of targeted eval runs (if any) required after execution.
- **Hexagonal & LOC Budget:** Confirm every touched/created module obeys the 4-layer import law (`eslint.config.mjs`), shrinks toward breaking the 63-file SCC, and guarantees `0` non-test files `>= 1,000 LOC`.

#### Gate 4 — 100% Traceability Proof Against the Owner's Beta-1 Checklist
Produce a master sign-off table proving that **all 22 Cogs (`C01–C22`), `CW`, all 9 Problem Clusters (`P1–P9`), all 5 User-Journey Stress Tests, and every single item in `polish-beta-1-sota-ruminations.md` §8** has a binding, non-conflicting disposition and assigned implementation Wave.

#### Gate 5 — Dependency-Ordered Master Execution Roadmap (Waves & Parallelizable Workstreams)
Sequence all workstreams across Tracks `A`–`G` into **clean, dependency-ordered Implementation Waves** (e.g., Wave 0: P0 Security/Data-Loss/Crash Stoppers; Wave 1: Foundational Contracts — SQLite/Pagination/Cycles/Rendering/Context-Truth/Feature-Flags; Wave 2: Core Cogs Bottom-Up SOTA; Wave 3: Outer Loop, Sky & Search SOTA; Wave 4: Distribution, Icons, Public Readiness & Full Certification Gate), explicitly stating:
- Which workstreams inside each Wave can execute in parallel vs. sequentially,
- Exact merge/verification gates per Wave (`tsc`, per-plugin `tsc`, `eslint`, `npm test`, `smoke:providers`, `smoke:server`, `verify:release`, and targeted live/visual checks),
- Projected SOTA Scorecard (`Before @ 6923abc` → `After Master Plan`) across `C01–C22` and `CW` (targeting `>= 9.0/10` across core cogs and `CW`).

#### Gate 6 — Bidirectional Linking & Final Index Update
1. Link `ruminations/polish-beta-1-sota-master-plan.md` cleanly to [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md), [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md), and all 7 Track solution docs (`track-A.md` .. `track-G.md`).
2. Update the **Solution Artifacts & Architect Index** at the bottom of `ruminations/polish-beta-1-sota-ruminations.md` with clickable links and final adjudicated status for all 7 Track docs and the Master Plan.
````
