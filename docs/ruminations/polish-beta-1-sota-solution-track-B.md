# Chalk & Sky — Beta-1 Bottom-Up SOTA Solution Architecture: Track B (`C04`–`C07`)

**Document Role:** Independent Principal Solution Architect Specification — **Track B (App Shell, Home Launchpad, Unified Navigation, Left Sidebar & Settings Honesty)**  
**Date:** 2026-12-29  
**Repository Baseline:** `chalk-and-sky` (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Master Forensic Brief:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) *(Calibration Rubric, §1, §2, §3 Track B, §4 `CW` & 6 Invariants, §5 $N \times N$, §6 Journeys, §7 Problem Clusters, §8 Checklist)*  
**Architect Dispatch Brief:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md#prompt-2-of-8--track-b-solution-architect-shell-home-navigation-sidebar--settings-c04-c05-c06-c07)  
**Owned Cogs:** `C04` (Home Threshold & Session Launchpad), `C05` (Unified Navigation, History & Room Loading Choreography), `C06` (Left Sidebar, Room Rail, Notebooks & Local Search), `C07` (Settings Architecture, Knob Honesty & Toggle Integrity)  
**Status:** Ready for Chief Weave & Synthesis Adjudication (Architect #8) — **Zero application code modified.**

> **Architectural Thesis:**  
> Track B is the **front door, spine, and control surface** of Chalk & Sky. Today its 4 cogs average **`6.23 / 10`** (`C04: 6.4`, `C05: 5.8`, `C06: 6.8`, `C07: 5.9`) because rapid top-down waves left four classic shell pathologies behind: (1) **second-class draft surfaces** (Home & `/chat/new` diverging from in-room composers and Draw), (2) **three uncoordinated navigation/loader clocks** fighting over DOM click capture, `window.history`, and room curtains, (3) **asymmetric sidebar/Notebook/touch ergonomics**, and (4) **declarative settings toggles whose downstream contracts were never centralized or tested** (`graph.enabled === false` leaking across 10 surfaces; `embeddings.scopes` ignored at query time; 22 unresettable physics sliders drowning core learner controls).  
>
> This specification replaces every ad-hoc patch with **four battle-tested industry patterns** (Arc/Perplexity isolated launchpad, VS Code/Linear single navigation-and-transition FSM, Obsidian/Notion unified Notebook & touch-first rail, Zed/Raycast schema-driven feature-flag & settings honesty) — lifting Track B from **`6.23 → 9.18 / 10`** under strict Beta-1 feature freeze.

---

## Section 1 — Independent Empirical Verification Ledger

Every `file:line` claim in [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) for `C04`–`C07` was independently verified directly against `main` source files. Entries are categorized as **Confirmed**, **Corrected** (line drift, wrong file path, or inaccurate root cause), or **Newly Discovered** (defects missed by the master rumination).

### 1.1 `C04` — Home Threshold & Session Launchpad

| ID | Status | Claim / Finding | Independent Source Proof (`main`) |
|---|---|---|---|
| `V-C04-01` | **Confirmed** | Enter-at-rest silently abandons staged drops, drawings, typed topic, or active dictation. | `components/home/home.tsx:239-255`: guard checks only `setupOpen || chainSelectOpen || activePicks.length > 0`; ignores `topicRef.current.trim()`, `attachments.hasReadyItems`, `attachments.busy`, and `dictation.active`. Also `showEnterCue` (`home.tsx:463`) stays lit when text/attachments/dictation are present. |
| `V-C04-02` | **Confirmed (Line Corrected)** | Home & `/chat/new` `<AttachmentDraftProvider>` omit `onPreview` and `onAnnotate`. | Actual lines: `components/home/home.tsx:518-522` (rumination cited `:491`) and `components/new-session.tsx:573-577` (rumination cited `:591`), vs. `components/room/chat-dock-section.tsx:490` (rumination cited `:480-484`). Confirmed missing in both draft launchpads. |
| `V-C04-03` | **Confirmed** | Draw on Home flattens immediately to un-previewable/un-editable PNG, silently drops export failures, crashes on mode switch (`"Drawing session kind changed."`), and loses `Mod+Z`/`Mod+Shift+Z`. | `components/home/home.tsx:342-355`, `plugins/drawing-pad/src/main.ts:248-276, 421-462`, `plugins/drawing-pad/src/state.ts:96`. Specifically: `onCommitDraft` deletes `draft:home` on Done and exports async PNG; `editingPad()` (`main.ts:421-431`) checks `context.surface === "app"` yet `undoAction`/`redoAction`/`toggleToolsAction`/`handAction` register `shortcut.scope = { sessions: DRAWING_SESSIONS }` (never `"app"`). Switching `teach` ↔ `practice` while `draft:home` is open hits `state.ts:96`. |
| `V-C04-04` | **Confirmed** | Image/sketch-only opening prompt stash corrupts `text` into raw JSON string. | `components/opening-prompt.ts:52-61`: `entry.text.length > 0` rejects valid `{ text: "", attempted: false, images: [...] }` and falls through to line `61`, returning `{ text: value, attempted: true }` where `value` is the raw JSON string. |
| `V-C04-05` | **Confirmed** | Pick-ideas-from-Sky ignores `graph.enabled`, gates on `!isFreshWelcome` instead of `hasSkyIdeas`, flashes empty while upgrading from `/api/graph/ambient`, and leaks raw LaTeX in native `title=`. | `components/home/home.tsx:486-492`, `components/sky/use-sky-data.ts:44`, `components/sky/ambient-sky-canvas.tsx:136-156`, `components/composer-actions.tsx:82`. Also `app/chat/new/page.tsx:26` passes `hasSkyIdeas = hasAnyGraphNodes()` without checking `resolved.graph.enabled`. |
| `V-C04-06` | **Confirmed** | `AmbientSkyCanvas` Paper-mode bug & wasted `/api/graph/ambient` & `/api/graph/costs` fetches. | `components/sky/ambient-sky-canvas.tsx:100-110` passes `colors` object **without `resolvedMode`**, so `components/sky/canvas-draw.ts:77` (`data.colors.resolvedMode === "light"`) is always `false` on Home. `ambient-sky-canvas.tsx` mounts unconditionally even on `isFreshWelcome` or `graph.enabled === false`; `use-sky-data.ts:109` calls `refreshCosts()` on `lh:graph-revision` even when `isAmbient === true`. |
| `V-C04-07` | **Confirmed (Path Corrected)** | `MinimalHome` visual collision on fresh welcome + header overlap + unused `/api/graph/costs` fetch. | File lives at `components/home/minimal-home.tsx` (not `components/minimal-home.tsx`). `minimal-home.tsx:103, 112-115` fetches and stores `costs` without ever reading `costs`; `:166-174` centers `KnowledgeSummary` directly behind `HomeGreeting` on fresh welcome (`home.tsx:424`); `:185` floats `top-14 right-2` chrome under Home's header (`home.tsx:654`). |
| `V-C04-08` | **Confirmed** | `isFreshWelcome` frozen to SSR props; `partOfDay` and relative `ago()` timestamps never tick. | `components/home/home.tsx:105` computes `isFreshWelcome` solely from `initialChats`/`initialCurricula`; `components/home/home-greeting.tsx:26, 31, 146` initializes `now` once with no interval ticker. |
| `V-C04-09` | **Confirmed (Nuance Refined)** | Root `topic` state re-renders entire `Home` tree on every keystroke; hidden attachment tray behavior on non-attachment plugin mode. | `components/home/home.tsx:91` owns `topic` at root, triggering re-renders of `AmbientSkyCanvas`, `HomeGreeting`, mode switcher, and header per keystroke. Nuance on `:534`: `canSend` already guards `(activeModeSpec.supportsAttachments && attachments.hasReadyItems)`, **but** `!attachments.busy` is unguarded by `supportsAttachments` (so an in-flight upload blocks `canSend` after switching to a non-attachment mode), and staged items remain hidden in memory and resurface if switching back. |
| `V-C04-10` | **Confirmed** | Fresh welcome leaks `"Or seed Your Sky from notes"` → `/knowledge` when `graph.enabled === false`. | `components/home/home-greeting.tsx:329-337` renders unconditionally when `!last && !needsSetup`. |
| `V-C04-11` | **Newly Discovered** | **Production Home SSE live-refresh is 100% disabled!** | `app/page.tsx:42` passes `initialNowMs={Date.now()}` to `Home`, which passes `nowMs={initialNowMs}` to `HomeGreeting` (`home.tsx:429, 461`). Inside `components/home/home-greeting.tsx:179-201`, `useSettingsSaved("curricula")`, `chats-changed`, and `curriculum-changed` ALL check **`if (nowMs === undefined)`** before refreshing! Because `nowMs` is ALWAYS defined in production SSR, Home **never** refreshes on SSE chat creation/deletion, curriculum updates, or toggling `spacedRevisits` in Settings. |
| `V-C04-12` | **Newly Discovered** | **`DraftShell` dictation drops rapid finals via stale state closure & `NewSession` never tracks live model switches.** | `components/new-session.tsx:201-203` defines `useDictation({ append: (t) => onChange(joinDictation(text, t)) })` closing over React state `text` instead of a ref mirror (unlike `home.tsx:108-116`), losing rapid back-to-back dictation chunks. Additionally, `NewSession` (`new-session.tsx:531-535`) never passes `onModelChange` to `DraftShell`, so checking `selectedModelUnavailable` only inspects the catalog strong slot, not a newly switched session control state. |
| `V-C04-13` | **Newly Discovered** | **`SettingsRouteView` embeds `<Home>` without `initialCurricula`.** | `components/settings/settings-route-view.tsx:45-53` passes `initialChats` to `<Home>` but omits `initialCurricula`, causing a curriculum-only user visiting `/settings` to render the fresh-welcome constellation behind the dialog. |

### 1.2 `C05` — Unified Navigation, History & Room Loading Choreography

| ID | Status | Claim / Finding | Independent Source Proof (`main`) |
|---|---|---|---|
| `V-C05-01` | **Confirmed** | Capture-phase click handler triggers 8-second `"Opening the room…"` lockout on React-cancelled links. | `components/navigation-pending.tsx:45-62, 73` binds `document.addEventListener("click", onClick, true)`. React 19 listeners execute at the root during bubble/delegated dispatch *after* document capture, so `event.defaultPrevented` is still `false` during capture. `RoomPendingOverlay` (`room-loading-shell.tsx:293-315`) arms `ROOM_TRANSITION_STALE_MS = 8000` and paints an opaque `z-[25]` overlay at `150ms` for the full 8 seconds if navigation is prevented. |
| `V-C05-02` | **Confirmed** | `goBack`/`goForward` call `router.push` (desyncing browser history + zero scroll restore); `onPopState` races async RSC mount; `readCurrentScrollTop` misses Curricula/Settings/Sky. | `components/platform/navigation-history.tsx:431` calls `router.push(target.href)` instead of `window.history.go(delta)` or reconciled history stepping, never restoring `target.scrollTop`. `:335-340` runs a single immediate `requestAnimationFrame` in `onPopState` before async RSC routes mount. `:143-148` queries only `[data-transcript-scroll], [data-plugin-view-scroll]` or `window.scrollY`. |
| `V-C05-03` | **Confirmed** | Cold-SSR `roomCurtain` flash on `/chat/[id]`. | `components/room/use-chat-jobs-and-usage.ts:59-64` initializes `roomCurtain` to `"holding"` whenever `initialMessagesCount > 0`, even when `peekRoomTransitionClock().active === false` (direct reload / cold SSR), blanking already-rendered SSR prose until `dockMeasured` + RAF + `180ms` fade. |
| `V-C05-04` | **Confirmed** | Double-animation overlap (`lh-route` / `lh-board-wipe` + `RoomArrivalCurtain`). | `components/sidebar.tsx:125-145` sets `data-lh-wipe="on"` (`360ms`) or `data-lh-route="on"` (`180ms`) on `<html>`, animating `[data-lh-route-stage]` (`components/file-path-drop-zone.tsx:96`, `app/styles/motion.css:334-340`) concurrently with `RoomArrivalCurtain` (`180ms` opacity dissolve) and `Chat`'s curtain. |
| `V-C05-05` | **Confirmed** | Dead `<TeleportReturnChip>` & `useNavigationDirtyGuard`. | `search_files` confirms `TeleportReturnChip` (`navigation-arrows.tsx:57`) has **0 mounts** across `components/` and `app/`; `useNavigationDirtyGuard` (`navigation-history.tsx:667`) has **0 callers** across the repo. |
| `V-C05-06` | **Confirmed** | `/curricula` server redirect swaps loader label mid-flight. | `app/curricula/loading.tsx:4` renders `"Opening your curricula…"`, `app/curricula/page.tsx:14-18` server-redirects to `/curricula/[id]` or `/curricula/new`, swapping label to `"Opening the curriculum…"` or `"Opening the board…"` mid-load. |
| `V-C05-07` | **Confirmed** | `/chat/new` pollutes history on session launch. | `components/new-session.tsx:557` calls `router.replace(target)` directly instead of `nav?.navigate(target, { replace: true })`, leaving `/chat/new` as an entry in `NavigationHistoryProvider`'s stack (same bug on `settings-route-view.tsx:40` and `sessions-sidebar.tsx:249,264`). |
| `V-C05-08` | **Confirmed** | Clean-URL back on `/knowledge` fails to close Sky inspector; 404/error routes leak transition clock; tombstoning incomplete. | `navigation-history.tsx:182-186` only dispatches `lh:sky-focus-node` when `focus` query param is truthy, never dispatching a clear/deselect when stepping back from `/knowledge?focus=n1` to `/knowledge`. `app/not-found.tsx` and `app/error.tsx` never call `resetRoomTransitionClock()`. Cross-tab SSE `chats-changed` / `curriculum-changed` deletions and Sky node deletions never invoke `nav.tombstone()`. |
| `V-C05-09` | **Confirmed** | Electron History menu `enabled` state never syncs and OS accelerators hijack typing keys. | `electron/menu.cjs:44-55` registers static `Back` (`Alt+Left` / `Command+[`) and `Forward` (`Alt+Right` / `Command+]`) with no `enabled` synchronization and no IPC back from renderer; accelerators execute in Electron main process before renderer `isTypingSurface()` checks. |
| `V-C05-10` | **Newly Discovered** | **`navigate()` skips `runWithDirtyCheck()`, and `onPopState` falls through onto tombstoned entries when `fallbackIdx < 0`.** | `components/platform/navigation-history.tsx:349-401` (`navigate`) never calls `runWithDirtyCheck()`; `:323-332` (`onPopState`) checks `if (fallbackIdx >= 0) { router.replace(...); return; }` — if NO live entry exists in that direction (`fallbackIdx === -1`), execution **falls through to line 333** and activates the tombstoned deleted room! |

### 1.3 `C06` — Left Sidebar, Room Rail, Notebooks & Local Search

| ID | Status | Claim / Finding | Independent Source Proof (`main`) |
|---|---|---|---|
| `V-C06-01` | **Confirmed** | Touchscreen bug: `SessionRow` `⋯` invisible without hover and missing `44×44px` tap target. | `components/sidebar/sidebar-session-row.tsx:197`: `size-6 ... opacity-0 ... group-hover:opacity-100 focus-visible:opacity-100` — lacks BOTH `[@media(hover:none)]:opacity-100` and `[@media(pointer:coarse)]:size-11`. |
| `V-C06-02` | **Confirmed** | Cross-room vanishing Notebook trap (`isFolderEligible`). | `src/core/sidebar-physics.ts:247-250`: `(roomSubtreeCount > 0 || globalSubtreeCount === 0)`. Placing 1 Practice sitting inside an empty Notebook raises `globalSubtreeCount` to 1 while `roomSubtreeCount` in Lessons stays 0 — making the Notebook vanish from Lessons immediately. |
| `V-C06-03` | **Confirmed** | Curricula lack Notebooks, virtualization, and Markdown export; plugin session rooms invisible in Lessons/Practice; virtual curriculum groups non-droppable. | `components/sidebar/curricula-sidebar-list.tsx` renders a flat unvirtualized `<ul>` with only Rename + Delete; `sessions-sidebar.tsx:128-132` filters strictly to `practice` or `teach`, hiding plugin session kinds; `sidebar-notebook-tree.tsx:396-447` renders `CurriculumSessionGroup` with no drop handlers or menu. |
| `V-C06-04` | **Confirmed** | `NarrowRoomNav` falls back to generic Lucide icons and omits `sessionRoomDoors` and `pluginDoors`. | `components/sidebar/room-rail-connected.tsx:30-162` uses `HomeIcon`/`SunIcon`/`MoonIcon`/`SettingsIcon` instead of `BrandMark`/`PaperLampIcon`/`ChalkEveningIcon`/`RoomControlsIcon`, and never receives or renders `sessionRoomDoors` or `pluginDoors`. |
| `V-C06-05` | **Confirmed** | Rail Paper/Chalk toggle destructively overwrites custom themes. | `components/sidebar/sidebar-context.tsx:66`: `const theme = activeTheme.mode === "dark" ? "paper" : "default"` overwrites any custom light/dark theme ID without remembering the user's preferred pair. |
| `V-C06-06` | **Confirmed** | Left-side search dead `pr-16` padding, missing `"Search everywhere (Ctrl+K)"` bridge, and `240ms` focus-steal racing `300ms` glide. | `components/sidebar/sessions-sidebar.tsx:558` applies `pr-16` whenever `!query`, even when `searchShortcutLabel === ""` (unbound default); `:346-364` calls `searchRef.current?.focus()` after `240ms` while `SIDEBAR_PHYSICS.motion.openMs = 300ms` (`MOTION_CONTRACT.durationMs.panel`), without checking if focus already moved into an input/dialog. Neither `LessonsList` nor `CurriculaSidebarList` offers a 0-hit bridge to `Ctrl+K`. |
| `V-C06-07` | **Confirmed** | `SIDEBAR_AUTOCLOSE = 928` vs `960`; `<LessonsList>` stays mounted when closed; minor icon/label/scrim polish; no folder-into-folder DnD; no truncated-title tooltips; dead `LessonsKindFilter`. | `sidebar-context.tsx:21` & `electron/main.cjs:49` use `928` vs `SIDEBAR_PHYSICS.desktopPushMinWidthPx = 960`; `sessions-sidebar.tsx:79-84` keeps `listHydrated = true` permanently after close; `room-rail.tsx:287` uses `text-xs` on Home vs `text-[length:var(--lh-ui-meta)]`; `room-rail.tsx:148-149` hardcodes `fill="var(--board-deep)"`; `sidebar-panel.tsx:381` hardcodes `bg-black/28`; `use-sidebar-dnd.ts` only carries `SESSION_DRAG_MIME`; `LessonsKindFilter` (`sidebar-session-row.tsx:248`) has 0 live callers. |
| `V-C06-08` | **Newly Discovered** | **`WindowedSessionList` tears down and recreates a `ResizeObserver` on EVERY scroll frame!** | `components/sidebar/sidebar-notebook-tree.tsx:132-148`: the `useEffect` that constructs `new ResizeObserver(measure)` includes **`scrollTop`** in its dependency array (`[shouldVirtualize, scrollElRef, list.length, scrollTop]`), causing synchronous `getBoundingClientRect()` + `ResizeObserver` disconnect/reconnect on every rAF scroll tick past 60 sessions! |
| `V-C06-09` | **Newly Discovered** | **`useSidebarData` 600ms idle pre-warm forces hidden `<LessonsList>` mount even if the user NEVER opens the sidebar.** | `components/sidebar/use-sidebar-data.ts:137-143` fetches `/api/chats` 600ms after boot → sets `chats` non-null → triggers `sessions-sidebar.tsx:80-84` (`if (!listHydrated && (open || chats !== null)) setListHydrated(true)`), mounting `<LessonsList>` permanently while closed and subscribing it to `useActivity()` re-renders on every turn. |
| `V-C06-10` | **Newly Discovered** | **`CurriculumSidebarRow` `⋯` button still lacks `44×44px` coarse touch target, and `sidebar-context.tsx` maintains dead `setNarrow` state.** | `components/sidebar/curricula-sidebar-list.tsx:161` has `[@media(hover:none)]:opacity-100` but only `size-6` (missing `[@media(pointer:coarse)]:size-11`). `components/sidebar/sidebar-context.tsx:99, 128-133` attaches a `window.resize` listener strictly to update an unread `[, setNarrow]` state. |

### 1.4 `C07` — Settings Architecture, Knob Honesty & Toggle Integrity

| ID | Status | Claim / Finding | Independent Source Proof (`main`) |
|---|---|---|---|
| `V-C07-01` | **Confirmed (Path Corrected)** | Server settings file path correction. | `src/server/settings.ts` does **not** exist; server settings validation/persistence lives in `src/server/settings-body.ts`, `src/store/settings.ts`, and `app/api/settings/**`. |
| `V-C07-02` | **Confirmed (All 10 Leaks)** | **`graph.enabled === false` leaks across all 10 verified surfaces.** | Verified empirically (`search_files` confirmed ONLY `extraction-coverage.tsx`, `turn-stream.ts`, `curricula.ts`, `prompt-context.ts`, `side-chat-grounding.ts`, and `turn-dispatch.ts` check `graph.enabled` / `extractionEnabled` / `graphToolsEnabled`): (1) `app/page.tsx` + `home.tsx:380,486` + `home-greeting.tsx:329`; (2) `app/chat/new/page.tsx:26` + `new-session.tsx:631`; (3) `room-rail.tsx:326` + `room-rail-connected.tsx:114`; (4) `keyboard-shortcuts.tsx:143`; (5) `app/knowledge/page.tsx:26-42`; (6) `app/api/graph/coverage/extract/route.ts` & `app/api/graph/import/route.ts`; (7) `src/server/enquiry.ts:212-363`; (8) `src/server/chat-handler.ts:176` & `curriculum-sync.ts:336` (`reconcileSkyEvidenceForChat` in `sky-evidence-sync.ts:32`); (9) `graph-section.tsx:110` (`opacity-40` without `inert`/`disabled`); (10) `src/server/embeddings.ts:385,460,697` (checks `embeddingScopes().sky`, never `graph.enabled`). |
| `V-C07-03` | **Confirmed** | `embeddings.scopes.*` hidden from UI, silently reset on toggle-ON, and ignored at query time. | `components/settings/embeddings-section.tsx:216-225` deletes `scopes` when toggling ON; `src/server/enquiry.ts` has `0` references to `scopes` (`search_files` confirmed 0 matches). |
| `V-C07-04` | **Corrected!** | **Claim:** *"`agent.tools.visual === false` drops `teacher/55-images.md` (which also teaches `show_image`), leaving `show_image` orphaned."* | **Empirical Correction:** `src/agent/prompts/teacher/55-images.md` teaches **ONLY** `visual` (from-scratch SVG, learner image annotation, PDF crops) and does **NOT** mention `show_image`! `show_image` is documented in `src/agent/prompts/shared/30-learner-files.md:3` (gated on `!disableLocalFs`, matching `src/agent/tools.ts:518,626` — not `:639`). Therefore `visual === false` does **NOT** orphan `show_image`! The *real* remaining drift is strictly in `src/agent/prompts/lesson/00-phase-gate.md:5`, which statically names `visual`, `demo`, `show_image`, and `coding_question` even when disabled (seam handed to Track F `C17`). |
| `V-C07-05` | **Confirmed** | False halation hint on `Line rhythm`. | `components/settings/appearance-advanced-typography.tsx:212` claims *"Dark Chalk automatically adds subtle halation relief"*, directly contradicted by `src/core/typography.ts:95, 207` (`LINE_LEADING` is theme-invariant and `tracking = "0em"` for 0.00px Paper↔Chalk shift). |
| `V-C07-06` | **Confirmed** | Misleading `Sky map` copy & no live update on toggle. | `components/settings/graph-section.tsx:99` promises *"Off shows a simple list of ideas instead of the star map"*, whereas `MinimalHome` (`minimal-home.tsx:50-85`) shows a 5-stat counter card (and only opens `ChainTableOverlay` behind an `"All ideas"` button). Neither `Home` nor `/knowledge` listens to `settings-saved("graph")` to switch live without reload. |
| `V-C07-07` | **Confirmed** | 22 Sky sliders lack `"Saved"` feedback, `"Reset to defaults"`, and `inert` gating. | `components/sky/graph-render-advanced.tsx:56-63` calls `fetch("/api/graph/render-settings")` directly without calling `notifySettingsSaved("graph")` and offers no reset button. |
| `V-C07-08` | **Confirmed & Expanded (Newly Discovered Deeper Bug!)** | `cheap`/`vision` `cacheRetention` silent override. | Beyond `corpus-compiler.ts:134` and `corpus-vision.ts:6` hardcoding `"none"`, **`src/core/cache-metrics.ts:196-205` (`resolveBackgroundRoleCacheRetention`) silently clamps EVERY `cheap` and `vision` slot `cacheRetention: "long"` to `"short"` (and forces `"none"` on `titler`/`extractor`/`corpusCompiler`)!** Selecting `"long"` on `Fast helpers` or `Diagrams & PDFs` in `agent-advanced-drawer.tsx:167-213` can **never** take effect anywhere. Moreover, `cache-retention-menu.tsx:7-22` leaks internal engine jargon (`"Pi default"`, `"Pass Pi's native..."`). |
| `V-C07-09` | **Confirmed** | Undimmed inactive rows (`Search engine` when `research === false`; `fileAccess` folder inputs when `restricted === false`). | `components/settings/agent-section.tsx:466` dims `Search engine` only on `!anySearchKey`, ignoring `agent?.tools?.research === false`. `:409-464` keeps folder input/Browse/list at full opacity even when `restricted === false` (where listed folders have zero effect). |
| `V-C07-10` | **Confirmed** | Copy bugs (`"remove individual stars individually"`, `"0 stars indexed"`, `EmbeddingModelChangeDialog` `"indexed stars"`, `SkyMergeDialog` citing disabled Flashcards). | Verified at `your-sky-disable-dialog.tsx:50`, `embeddings-section.tsx:167`, `embedding-model-change-dialog.tsx:52`, and `sky-merge-dialog.tsx:303`. |
| `V-C07-11` | **Confirmed** | Unexposed live knobs & dead/deprecated schema fields. | `agent.materials.autoVisionMaxPages` (`settings-types.ts:43`, actively read in `corpus-compiler.ts:459`) has zero UI; `agent.models` (7 per-role overrides) has zero UI; `agent.personaId` (`@deprecated`, `settings-types.ts:82`) is still actively read in 3 server files (`chat-handler.ts:684`, `prompt-context.ts:102`, `side-chat.ts:405`); `appearance.sessionNameSerif` (`settings-types.ts:111`) has **zero** runtime consumers (`typography.ts:187` declares it unused); legacy `agent.graphTools.enabled` stays `false` until Sky is toggled off→on (`graph-section.tsx:35-38`). |
| `V-C07-12` | **Newly Discovered** | **`AppearanceSection` `"Fine-tune palette colors"` and `ThemeCards` custom theme removal fall back to `"default"` (Chalk) instead of `"paper"`, and `AppearanceSection` Room Light buttons clobber custom themes identically to the Rail.** | `components/settings/appearance-section.tsx:252`: removing the active custom theme sets `theme: "default"` (Chalk) instead of the shipped `"paper"` default (also `app/api/settings/[section]/route.ts:127`). `appearance-section.tsx:86-99` shows Paper/Chalk buttons active by `activeTheme.mode` while clicking them overwrites custom themes with `"paper"` / `"default"`. |
| `V-C07-13` | **Newly Discovered** | **Zero `"settings-changed"` SSE broadcast on save, AND `rebuildAllEmbeddings` wipes paused-scope vectors!** | (1) `app/api/settings/[section]/route.ts` never emits a `"settings-changed"` SSE event (`search_files` confirmed `0` matches across `src/` and `app/`), so multi-tab/multi-window sync never happens on Settings writes. (2) `src/server/embeddings.ts:697-705, 837-842` sets `nodes = []` when `scopes.sky === false` and then runs `vectorStore.pruneOrphanEntities("sky_node", new Set())`, **silently wiping all saved `sky_node` vectors** whenever Sync Index runs while Sky or its scope is paused (while leaving `corpus_chunk` untouched at `:841`). |

---

## Section 2 — Explicit Cheque, Accountability & Settings Knob Disposition Tables

### 2.1 Track B Cheque & Checklist Resolution Table

Every broken promise and checklist item owned by Track B (`Home #1–#7`, `Navigation #1–#2`, `Left Sidebar #1–#6`, `Settings #1–#3`, `App Experience #1, #6`) is resolved into one of three honest dispositions: **Harden to SOTA**, **Simplify / Descope Honestly**, or **Explicitly Defer Post-Beta-1**.

| Checklist / Cheque | Cog | Disposition | Concrete Resolution |
|---|---|---|---|
| **Home #1** Model selector (`strong`/`curricula` slot + tooltip) | `C04` | **Harden to SOTA** | Keep `strong`/`curricula` slot switch; pair with Track A (`C03`) dynamic shortcut lookup to kill false `"Mod+K · Shift+Tab"` tooltip; wire `onModelChange` in `NewSession` too (`V-C04-12`). |
| **Home #2** Home composer (preview/annotate, Enter-at-rest, keystroke perf, hidden tray) | `C04` | **Harden to SOTA** | Extract isolated `<HomeLaunchpadComposer />` (zero root re-render on keystrokes); wire `<AssetFocusStage />` image preview + Drawing Pad `onAnnotate` on both Home and `/chat/new`; guard Enter-at-rest against non-empty topic, attachments, busy uploads, and active dictation; scope `attachments.busy` check to `supportsAttachments`. |
| **Home #3** Pick-ideas-from-Sky selector (Sky-off leak, empty flash, `hasSkyIdeas`, LaTeX `title=`) | `C04` | **Harden to SOTA** | Gate strictly on `graphEnabled && hasSkyIdeas` (live-updated via SSE); show calm loading shell inside `ChainTableOverlay` until `/api/graph` hydrates (zero empty flash); replace native `title=` in `SelectedSkyPicks` with `<Hint>` rendering `<ClassroomText variant="inline">`. |
| **Home #4** Mic (`VoiceMicControl` size parity + `DraftShell` closure) | `C04` | **Harden to SOTA** | Align trigger sizing (`size-10` / `40×40px` matching Attach/Draw/Send via Seam `B↔A-1`); fix `DraftShell` dictation ref mirror (`V-C04-12`). |
| **Home #5** File selector (preview/annotate parity + native `title=` cleanup) | `C04` | **Harden to SOTA** | Wire shared `<DraftAttachmentPreviewStage />` (built on `<AssetFocusStage />`) across Home and `/chat/new`; replace 4 native `title=` attributes in `AttachmentTray` with `<Hint>` (Seam `B↔A-2`). |
| **Home #6** Draw on Home (vector re-edit, mode-switch crash, shortcuts, first-stroke race) | `C04` | **Harden to SOTA** | Upgrade Home & `/chat/new` Draw from flatten-and-dispose PNG to **first-class `PluginPendingAttachment` vector draft** (click chip to reopen & re-edit, rasterized only on Send with explicit error rollback); key draft storage by `draftKey` independently of `mode` (eliminating `"Drawing session kind changed."`); extend Drawing Pad editing shortcuts to `"app"` scope when a draft surface is open (Seam `B↔G-1`). |
| **Home #7** Greetings (`isFreshWelcome`, live SSE, ticking clock, `MinimalHome`, Sky-off link) | `C04` | **Harden to SOTA** | Decouple `initialNowMs` SSR hydration seed from showcase `pinnedNowMs` so production SSE (`chats-changed`, `curriculum-changed`, `settings-saved`) actually fires (`V-C04-11`); derive `isFreshWelcome` dynamically from live counts; add 60s visibility-aware clock ticker (`partOfDay`, `ago()`, revisit dates); gate Sky welcome link on `graphEnabled`; fix `AmbientSkyCanvas` `resolvedMode` Paper bug + skip fetches when `isFreshWelcome || !graphEnabled`; redesign `MinimalHome` cleanly (no collision with `HomeGreeting`, zero dead `/costs` fetch). |
| **Navigation #1** Unified navigation experience (history sync, scroll restore, `/chat/new`, `/knowledge`, Electron menu, dead primitives) | `C05` | **Harden to SOTA** + **Simplify / Descope** | Reconcile `NavigationHistoryProvider` with `window.history.go(delta)` + unified `ScrollTargetRegistry` across all rooms (Chat, Curricula, Sky, Settings, Plugins) with mount-aware restoration; route `/chat/new`, `/settings`, and delete redirects through `nav.navigate(..., { replace: true })`; dispatch `lh:sky-focus-node` with `{ nodeId: null }` on clean-URL back; tombstone deleted chats/curricula/Sky nodes via SSE; fix `onPopState` tombstone fallthrough (`V-C05-10`); sync Electron History menu `enabled` state and remove OS typing-key hijack (`Seam B↔A/G`); **Retire `<TeleportReturnChip />` cleanly** (redundant with context-aware `"Back to <Title>"` arrows per Initiative 27) and **wire `useNavigationDirtyGuard` into `navigate()` + `stepHistory()` + `<Link>` for genuinely dirty inline editors (or retire if unused — see §2.2 Q2)**. |
| **Navigation #2** Room loaders & spinners (8s capture lockout, cold-SSR curtain, double animation, `/curricula` label swap, error clock leak) | `C05` | **Harden to SOTA** | Move anchor intent listener to **bubble phase** (honoring React `e.defaultPrevented` — killing the 8s lockout trap permanently); remove `initialMessagesCount > 0` from cold-SSR `roomCurtain` initialization (instant visible SSR, zero post-SSR curtain flash); retire overlapping `data-lh-route` / `data-lh-wipe` CSS animations in favor of **one** unified `RoomTransitionFSM` opacity crossfade; unify `/curricula` + `/curricula/[id]` loader copy (`"Opening the curriculum…"`); call `resetRoomTransitionClock()` in `app/not-found.tsx` and `app/error.tsx`. |
| **Left Sidebar #1** Icons (`NarrowRoomNav` parity, `Home` label scale, `RoomControlsIcon` knob fill) | `C06` | **Harden to SOTA** | Share one `RAIL_DOOR_SPECS` + bespoke classroom icon set across `RoomRail` and `NarrowRoomNav`, including `sessionRoomDoors` and `pluginDoors`; align `Home` label to `var(--lh-ui-meta)`; use `fill="currentColor"` / `fill="var(--board-raised)"` token cleanly in `RoomControlsIcon`. |
| **Left Sidebar #2** Dark & light theme (custom theme destruction, Paper scrim) | `C06` | **Harden to SOTA** | Persist `lastLightThemeId` and `lastDarkThemeId` client prefs so Paper ↔ Chalk toggle (both Rail and Settings Room Light) switches between the user's preferred light/dark custom themes without clobbering them; replace hardcoded `bg-black/28` scrim with theme-aware `color-mix(in oklab, var(--chalk) 18%, transparent)` on Paper / `28%` on Chalk. |
| **Left Sidebar #3** Motion of opening & closing (`928` vs `960`, 240ms focus-steal, hidden mount, virtualizer `ResizeObserver`) | `C06` | **Harden to SOTA** | Align `SIDEBAR_AUTOCLOSE` and `desktopPushMinWidthPx` to one shared constant **`960`** (removing dead `setNarrow` state); cancel focus-on-open if pointer/focus moved elsewhere and wait for `transitionend` (or `310ms` fallback) rather than racing the `300ms` glide at `240ms`; unmount `<LessonsList>` after close glide finishes (`mountedWhileVisible`) while preserving SWR cache in `useSidebarData`; remove `scrollTop` from `WindowedSessionList`'s `ResizeObserver` deps (`V-C06-08`). |
| **Left Sidebar #4** Search on left side (dead `pr-16`, `Ctrl+K` bridge) | `C06` | **Harden to SOTA** | Apply `pr-16` only when `searchShortcutLabel` is non-empty (else `pr-3`); add a calm 1-click `"Search everywhere (Ctrl+K)"` footer link in `LessonsList` and `CurriculaSidebarList` whenever a non-empty local filter yields `0` hits (or at bottom of filtered results) pre-seeding `GlobalSearchDialog` with `query`. |
| **Left Sidebar #5** QoL features (touch `⋯`, `44×44px` tap targets, folder-into-folder DnD, truncated tooltips, Curricula virtualization/export) | `C06` | **Harden to SOTA** | Add `[@media(hover:none)]:opacity-100` + `[@media(pointer:coarse)]:size-11` to `SessionRow` and `size-11` to `CurriculumSidebarRow`; wire folder-into-folder HTML5 DnD (`NOTEBOOK_DRAG_MIME`, backed by already-supported `move { kind: "folder" }` + cycle check `canMoveFolder`); add overflow-aware `<Hint>` on truncated titles; reuse `WindowedSessionList` pattern for `CurriculaSidebarList` past 60 items; delete dead `LessonsKindFilter` export. *(Curriculum Markdown export deferred cleanly — see §3.3.)* |
| **Left Sidebar #6** Folders & namespaces (vanishing Notebook trap, Curricula Notebooks, plugin rooms) | `C06` | **Harden to SOTA** | Replace vanishing `isFolderEligible` rule with **Unified Notebook Visibility** (show all user-created Notebooks in Lessons & Practice, dimming 0-in-this-room notebooks quietly with subtle cross-room count hint so drag-drop never loses a Notebook); surface active non-benched plugin session rooms in their own dedicated rail door or unified Sessions view; keep Curricula as top-level paths without adding a new DB schema for Curriculum-in-Notebook during Beta-1 feature freeze (documenting the clean mental model: *Curricula are multi-week Paths; Notebooks organize standalone Lessons, Practice sittings, and Sky notes*). |
| **Settings #1** Exposed knobs — less or more? | `C07` | **Harden to SOTA** | Move 22 force-physics/bitmap Sky display controls out of default student view into **Developer Mode** (retaining only 2 calm student display controls: `Show cluster regions` + `Show cluster labels`, plus `"Reset to defaults"` and `"Saved"` feedback); expose `autoVisionMaxPages` under Study Materials and `embeddings.scopes.{sky,curricula,materials}` under Semantic Search. |
| **Settings #2** Are all knobs functional & honest? | `C07` | **Harden to SOTA** | Fix false halation copy (`appearance-advanced-typography.tsx:212`); fix `Sky map` copy & add live reactivity on toggle; align `cacheRetention` UI to actual runtime contract (remove `"long"` from `cheap`/`vision` or honestly label `strong` as the only long-retention slot + scrub `"Pi"` jargon); fix `"remove individual stars individually"`, `"0 items indexed"`, `EmbeddingModelChangeDialog` count copy, and `SkyMergeDialog` Flashcards reference; retire `sessionNameSerif`, legacy `agent.graphTools` split, and read-only `personaId` deprecation cleanly. |
| **Settings #3** Conditional toggles off — promises kept? | `C07` | **Harden to SOTA** | Enforce one authoritative **`FeatureFlagSnapshot`** contract across all **10 `graph.enabled === false` surfaces**, query-time + rebuild-time `embeddings.scopes.*`, dimming `Search engine` when `research === false` and folder list when `fileAccess.restricted === false`, and ship an automated **Cross-Surface Feature-Flag Leak Test Matrix** in CI (`§6.2`). |
| **App Experience #1 & #6** Zero jank & no second-class citizens (Track B share) | `C04`–`C07` | **Harden to SOTA** | Zero cold-SSR flash, zero double route animation, zero 8s click trap, zero empty Sky picker flash, zero touch-hidden menus, full Home/Draft attachment & Draw parity, zero custom theme clobbering. |

### 2.2 Accountability Questions Resolved Directly

1. **`C04` Q1 (Unifying Home, `/chat/new`, and active rooms on preview/annotate, Draw, and draft isolation):**  
   Extract one shared `<DraftLaunchpadController>` + `<DraftImagePreviewHost>` (wrapping `<AssetFocusStage />`) used identically by Home, `/chat/new`, and `/curricula/new`. Promote Draft Draw to the exact same `PluginPendingAttachment` vector-draft lifecycle as in-room Draw (with `draftKey` decoupled from `mode`), and isolate typed `topic` state inside `<HomeLaunchpadComposer />` so keystrokes never touch `AmbientSkyCanvas` or `HomeGreeting`.
2. **`C04` Q2 (`AmbientSkyCanvas` & `MinimalHome` across Paper, Chalk, Fresh Welcome, and `graph.enabled === false`):**  
   Pass `resolvedMode` into `AmbientSkyCanvas` colors; short-circuit mounting and network fetches whenever `!graphEnabled || isFreshWelcome`; replace `MinimalHome`'s colliding 5-stat counter with a clean **non-canvas quiet threshold** on Home (rendering only `HomeGreeting` + clean `"Browse Sky ideas"` action when `graphEnabled && !rendering` and `!isFreshWelcome`) while reserving `/knowledge`'s `rendering === false` view for the full `ChainTableOverlay` list (matching Settings' *"Off shows a simple list of ideas"* promise truthfully!).
3. **`C05` Q1 (Reconciling `NavigationHistoryProvider` with `window.history`, scroll restoration, clean-URL pops, and Electron History):**  
   Make `window.history` the **authoritative linear timeline** stamped with monotonic `__lhNavIdx` + `__lhNavKey` state. `goBack()` / `goForward()` compute the exact `historyDelta` (skipping tombstoned entries) and call `window.history.go(historyDelta)` when matched in the same tab session (falling back to `router.replace` only across hard reloads), eliminating duplicate push entries. Attach a unified `ScrollContainerRegistry` (`data-nav-scroll-root="<routeKey>"`) across Chat, Curricula, Settings, Sky, and Plugins, restoring scroll via a bounded `MutationObserver` + double-rAF readiness waiter (`max 600ms`). Dispatch explicit `{ nodeId: null }` on clean-URL `/knowledge` returns. Sync `canGoBack`/`canGoForward` + top 5 recent items to Electron via `lh:history-state` IPC while removing raw typing-hijack OS accelerators from `electron/menu.cjs`.
4. **`C05` Q2 (Single non-overlapping room transition choreography):**  
   One `RoomTransitionFSM` (`idle → pending-hidden → pending-visible → arriving-holding → unfurling → idle`). Bubble-phase click detection respects `event.defaultPrevented`; cold SSR boots directly in `idle` (0ms curtain, 0ms flash); `/curricula` uses `"Opening the curriculum…"` matching `/curricula/[id]`; `data-lh-route` and `data-lh-wipe` CSS animations are retired; `app/not-found.tsx` and `app/error.tsx` call `resetRoomTransitionClock()` on mount.
5. **`C06` Q1 (Unified Notebook namespace model across rooms):**  
   Notebooks (`SourceOrganization`) are **workspace-wide containers** shared across standalone Lessons, Practice sittings, and Your Sky notes. Cross-room Notebooks **never vanish**: every user Notebook remains visible in both Lessons and Practice (with `0`-in-this-room Notebooks rendered muted at the bottom of the Notebook list with an honest count like `0 here · 2 in Practice`, remaining live drop targets!). Curricula stay first-class top-level **Paths** in their own rail door (keeping their virtual curriculum groups in Lessons/Practice read-only for curriculum-linked sittings, while clarifying `"Remove from notebook"` returns a curriculum session to its Curriculum group).
6. **`C06` Q2 (`NarrowRoomNav`, `SessionRow` touch parity, and closed-drawer mounting):**  
   Generate both `RoomRail` and `NarrowRoomNav` from one `useRailDoors()` hook (identical bespoke icons + `sessionRoomDoors` + `pluginDoors`). Enforce `[@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:size-11` on `SessionRow`, `CurriculumSidebarRow`, and `NotebookGroup` `⋯` buttons. Unmount `<LessonsList>` after the `240ms` close transition completes (`open || closing`) while keeping SWR data warm in `useSidebarData` (so closed drawers cost `0` DOM nodes and `0` `useActivity()` renders).
7. **`C07` Q1 (Complete Settings Knob Disposition Audit):**  
   Delivered exhaustively in **§2.3** below covering all 85+ settings knobs across `settings-types.ts`, `GraphRenderSettings`, and `SettingsDialog`.
8. **`C07` Q2 (Exact `graph.enabled === false` contract across all 10 surfaces):**  
   Commit cleanly to **"Your Sky Paused & Hidden — Saved Data Preserved"**: when `graph.enabled === false`, Your Sky is **completely paused and hidden from active study surfaces** (zero canvas/ambient/picker/Rail door/`Ctrl+K` tab/shortcuts/manual extraction/Notes Import/SQLite `sky_node_evidence` writes/Sky vector embeddings, and `/knowledge` shows a calm *"Your Sky is turned off"* empty threshold with a 1-click *"Turn on in Settings"* button — **never** deleting existing stars so turning it back ON restores everything intact).

---

### 2.3 Complete Settings Knob Disposition Audit (Every Schema & UI Knob)

| Tab / Schema Path | Knob | Current State | Disposition | Rationale & Concrete Action |
|---|---|---|---|---|
| **Appearance** `appearance.theme` | Room light (Paper / Chalk) + Custom themes | Exposed (Rail/Room Light clobbers custom) | **Keep Top-Level** | Preserve `lastLightThemeId`/`lastDarkThemeId`; fix custom-delete fallback from `"default"` → `"paper"`. |
| **Appearance** `appearance.colors.accent` | Student ink swatches | Exposed top-level | **Keep Top-Level** | Signature Chalk & Sky identity (`deriveInk` hue guard). |
| **Appearance** `appearance.proseFontSize` | Reading size (`12–24px`, 75%–135%) | Exposed top-level | **Keep Top-Level** | Single golden-ratio reading scale; zero-shift controls. |
| **Appearance** `appearance.readingWidth` | Reading width (`focused/comfortable/wide`) | Exposed top-level | **Keep Top-Level** | Core reading ergonomics. |
| **Appearance** `appearance.reducedMotion` | Reduce motion | Exposed top-level | **Keep Top-Level** | WCAG / SSR frame-0 parity verified. |
| **Appearance** `appearance.{fontFamily,studentFont,codeFont,titleFont,asideFont,uiFont,sketchFont}` | 7 voice font pickers | Collapsed `Advanced typography & fonts` | **Keep in Advanced** | Safe bundled defaults up front, full control when asked. |
| **Appearance** `appearance.lineRhythm` | Line rhythm (`compact/balanced/airy`) | Collapsed Advanced (false halation hint) | **Keep in Advanced** | Fix hint copy to `"Adjusts vertical line spacing across teacher prose and math (identical in Paper and Chalk)."` |
| **Appearance** `appearance.mdRendering.{headingWeight,boldWeight}` | Heading & Bold weights | Collapsed Advanced | **Keep in Advanced** | Functional and low clutter. |
| **Appearance** `appearance.mdRendering.{boldColor,italicColor}` | Bold/Italic color overrides | Schema-only (unexposed) | **Retire from UI / Read-Compat Only** | Conflicts with `--ink` student voice invariance (`C02`); keep sanitizer pass-through for legacy `settings.json`, never expose. |
| **Appearance** `appearance.{codeLigatures,proseLigatures}` | Code & Reading ligatures | Collapsed Advanced | **Keep in Advanced** | Functional; default ON. |
| **Appearance** `appearance.background`, `appearance.colors.*` | Fine-tune 12 palette colors | Collapsed `Fine-tune palette colors` | **Keep in Advanced** | Cleanly tucked behind disclosure with `"Reset all"`. |
| **Appearance** `appearance.sessionNameSerif` | Legacy serif boolean | `@deprecated`, 0 runtime readers | **Retire** | Remove from `FactorySettings`, `resolveSettings`, `TypographyInput`, and `settings-body.ts` (drop silently on sanitize). |
| **Teacher** `models.{strong,cheap,vision}.{model,thinkingLevel}` | 3 canonical model slots | Exposed top-level | **Keep Top-Level** | Core BYOK architecture. |
| **Teacher** `agent.tools.explain` | Quizzing (`Multiple choice` / `Free recall`) | Exposed top-level | **Keep Top-Level** | Core pedagogical preference (paired with Track C `C08` Free Recall parity). |
| **Teacher** `agent.tools.{research,demo,visual}` | Web research, Interactive demos, Visual figures | Exposed top-level | **Keep Top-Level** | Core tool switches; dim `Search engine` row when `research === false`. |
| **Teacher** `agent.fileAccess.{restricted,folders}` | File access + allowed folders | Exposed top-level (folders undimmed) | **Keep Top-Level** | Dim & `inert` folder add/browse/list when `restricted === false`, showing clear inline note *"Restriction is off — listed folders apply only when enabled."* |
| **Teacher** `agent.search.engine` | Search engine (`auto` / Tavily / Exa / Brave / Perplexity) | Exposed top-level (not dimmed when `research=false`) | **Keep Top-Level** | Dim & disable whenever `!anySearchKey || agent?.tools?.research === false`. |
| **Teacher** `models.{strong,cheap,vision}.cacheRetention` | Prompt cache retention | Collapsed `Advanced engine` (broken for `cheap`/`vision`) | **Keep in Advanced (Honest Contract)** | Keep full selector (`Auto / None / Short / Long`) ONLY for **Main teacher (`strong`)**; for `Fast helpers (cheap)` and `Diagrams & PDFs (vision)`, offer strictly **`Auto (Short)` / `Don't request caching`** (matching `resolveBackgroundRoleCacheRetention`!) and note honestly that 1-shot helpers (`Auto-naming`, `Extraction`, `Dossier compilation`) never request caching. Scrub `"Pi"` jargon from `cache-retention-menu.tsx`. |
| **Teacher** `agent.workerRequestConcurrency` | Concurrent worker requests | Collapsed `Advanced engine` | **Keep in Advanced** | Honest runtime throttle. |
| **Teacher** `compaction.{thresholdTokens,includeReasoning}` | Context compaction threshold & reasoning estimate | Collapsed `Advanced engine` | **Keep in Advanced** | Functional; pairs with Track F `C18`. |
| **Teacher** `agent.materials.{maxFolderFiles,maxFolderTextMb}` | Study folder caps | Collapsed `Advanced engine` | **Keep in Advanced** | Functional and clamped. |
| **Teacher** `agent.materials.autoVisionMaxPages` | Visual-only PDF auto-OCR page cap (default `30`, `0–200`) | **Hidden in UI** (live in `corpus-compiler.ts:459`) | **Expose Honestly (in Advanced → Study materials)** | Directly controls vision-token spend on scanned books (`0` = manual inspect only). Learners deserve transparent control! |
| **Teacher** `graph.extractionChunkTokens` | Sky extraction chunk budget | Collapsed `Advanced engine` | **Keep in Advanced** | Dim/disable when `graph.enabled === false`. |
| **Teacher** `agent.prompts.*` | System prompt segment overrides | Collapsed `System prompts` | **Keep in Advanced** | Deep-linkable from Curricula; coordinate with Track F `C17`. |
| **Teacher** `agent.models.*` (7 per-role overrides) | `researcher`, `demoBuilder`, `visualMaker`, `extractor`, `auditor`, `sideQuestion`, `titler` | **Hidden in UI** (live in `settings-resolution.ts`) | **Move to Developer Mode (Advanced engine)** | Power users & eval debugging benefit; hide from normal learners so the 3-slot mental model stays crisp, and expose a collapsed `"Per-role model overrides"` disclosure strictly when `developerMode === true`. |
| **Teacher** `agent.personaId` | Legacy persona ID | `@deprecated`, **still actively read in 3 server files** | **Retire Cleanly (Seam `B↔F-2`)** | Never expose in UI; in Beta-1 either drop active reads (always `DEFAULT_PERSONA_ID` while keeping `src/core/personas.ts` seam intact for post-Beta-1) or confirm it only exists as an internal constant so stale `settings.json` values cannot silently alter prompts. |
| **Teacher** `agent.graphTools.enabled` | Legacy prober graph-tools toggle | Hidden legacy key (stuck `false` until Sky toggled) | **Retire** | Supersede unconditionally by `graph.enabled` (`graphToolsEnabled` reads `effective.graph.enabled` only; migrate/drop `agent.graphTools` on settings read/write so legacy `false` can never silently break Sky recall). |
| **Curricula** `curricula.model` | Curriculum path model + thinking | Exposed top-level | **Keep Top-Level** | Clean fallback to Main teacher. |
| **Curricula** `curricula.spacedRevisits` | Spaced revisits toggle | Exposed top-level | **Keep Top-Level** | Coordinated with Track D `C12` on default value (`false` vs `true`) and live Home/Sidebar tick. |
| **Curricula** `curricula.defaultView` | Path view (`Folio` / `Syllabus`) | Exposed top-level | **Keep Top-Level** | Clear desktop preference. |
| **Curricula** `curricula.colors.*` (5 roles) | Step & lineage inks | Collapsed disclosure | **Keep in Advanced** | Well-structured with `"Reset all"`. |
| **Your Sky** `graph.enabled` | Master Your Sky toggle | Exposed top-level (leaks in 10 places) | **Keep Top-Level (Enforce 10-Surface Lock)** | Fix typo in `YourSkyDisableDialog` (`"remove individual stars"`), enforce authoritative contract across all 10 surfaces (`§3.4`). |
| **Your Sky** `graph.rendering` | Sky map (`Star map` vs `List`) | Exposed top-level (misleading copy, no live update) | **Keep Top-Level** | Update copy to *"Off replaces the interactive star map with a calm searchable list of ideas and turns off the Home starfield."* Broadcast live via `settings-saved("graph")` so Home and `/knowledge` switch without reload. |
| **Your Sky** `GraphRenderSettings` — `regions.enabled`, `clusterLabels` (2 toggles) | Show cluster regions & cluster labels | Buried inside 22-slider drawer | **Keep in Collapsed `Sky map display` (Student-Facing)** | Legible, high-value visual declutter toggles for learners; gate with `inert` + `disabled` when `!graphOn || !rendering`, fire `notifySettingsSaved("graph")`, and add `"Reset to defaults"`. |
| **Your Sky** `GraphRenderSettings` — remaining **20 sliders/selects** (`nodeSize`, `edgeWidth`, `arrowLength`, `labelSize`, `labelZoom`, `dilation`, `blur`, `edgeAlpha`, `bitmap`, `clusterLabelSize`, `chargeStrength`, `linkStrength`, `linkDistance`, `gravity`, `clusterPull`, `velocityDecay`, `depthMode`, `depthStrength`, `depthSpacing`, `depthBaseRadius`) | 20 force-physics & bitmap tuning controls | Exposed to all students, no Reset, no `"Saved"`, not `inert` | **Move to Developer Mode (`Sky physics & geometry` disclosure)** | No learner studying calculus or algorithms needs `velocityDecay`, `bitmap resolution`, or `depthBaseRadius`. Gate behind `developerMode === true`, add `"Reset to defaults"` button, fire `notifySettingsSaved("graph")`, and enforce `inert` when `!graphOn || !rendering`. |
| **Your Sky** `embeddings.enabled`, `provider`, `model`, `baseUrl` | Semantic search master + model + local URL | Exposed under Your Sky | **Keep Top-Level (in Your Sky tab)** | Fix `"0 items indexed"` and `EmbeddingModelChangeDialog` `"indexed items"` copy (instead of `"stars"`). |
| **Your Sky** `embeddings.scopes.{sky,curricula,materials}` | Per-target semantic index scopes | **Hidden in UI**, reset on toggle-ON, ignored at query time | **Expose Honestly (under Semantic Search)** | Render 3 clean checkboxes (`Your Sky`, `Curricula`, `Study materials`) when `embeddings.enabled === true` (dim/lock `Your Sky` unchecked when `graph.enabled === false`), stop resetting them on toggle-ON, and honor them at **both** query time (`enquiry.ts`) and rebuild time (`embeddings.ts`) (Seam `B↔E-2`). |
| **Rooms & Extensions** Core / Labs / Community plugins | Plugin enable/disable + per-plugin settings | Exposed (Labs/Community behind Dev Mode) | **Keep Top-Level** | Keep Labs (`competitive-arena`, `flashcards`) and Community behind Dev Mode; coordinate `coding-questions` default-ON with Track G `C20`. |
| **Providers** `keys`, `customProvider`, `claudeCode`, `antigravity`, `dictation.language` | API keys, CLI bridges, OAuth, custom endpoint, Deepgram | Exposed top-level | **Keep Top-Level** | Functional; minor pointer-cursor fix on `custom-endpoint-editor.tsx:551` (Track A `C01`). |
| **Keyboard** Core & plugin shortcuts | Shortcut bindings | Exposed (10 everyday shortcuts trapped in Dev Mode) | **Keep Top-Level (Coordinate with Track A `C03`)** | Promote everyday classroom shortcuts (Dictate, New Lesson, Open Sky, Model Picker, Companion) out of Dev Mode; add core conflict warnings. |
| **General** `general.autoUpdate` + Update row | Version, Check for updates, Auto-update | Exposed (shown only when `state.status !== "disabled"`) | **Keep Top-Level (Gate Honestly with Track G `C22`)** | Already hides controls cleanly when Electron reports `status: "disabled"`; verify `electron/menu.cjs` `"Check for Updates…"` hides/disables symmetrically when unconfigured (Seam `B↔G-2`). |
| **General** `general.{autoTitle,showTeacherThinking,developerMode}` | Auto-name, Teacher thinking fold, Developer mode | Exposed top-level | **Keep Top-Level** | All 3 are honest, SSR-seeded, and load-bearing. |

---

## Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C04`–`C07`)

### 3.1 Cog `C04` — Home Threshold & Session Launchpad

- **Industry Reference Pattern:** **Arc / Perplexity / Claude Desktop Isolated Launchpad** — the ambient backdrop and greeting are completely decoupled from the composer input state, and launching from Home supports 100% of the multimodal affordances available inside an active room (preview, annotate, vector sketch edit, file attach, voice dictation, knowledge picks).
- **Target SOTA Score:** `6.4 → 9.1 / 10`.

#### Architecture & Module Boundaries (`components/home/` & `components/platform/`)

Split `components/home/home.tsx` (currently `694 LOC` mixing backdrop, greeting, composer state, Enter-at-rest, and session creation) into cohesive, cycle-free modules:

1. **`components/home/home-launchpad-composer.tsx` (`~260 LOC`):**
   - Owns `topic`, `topicRef`, `composerFocused`, `dictation`, `attachments`, `practiceProps`, `startError`, and `busy` **locally** — typing in the composer produces **0 re-renders** of `Home`, `AmbientSkyCanvas`, `HomeGreeting`, or the top header!
   - Communicates strictly via two lightweight callbacks/signals up to `Home`: `onHasDraftActivityChange(active: boolean)` (a boolean flipped only when transitioning between empty-at-rest and non-empty/focused/dictating/attached/picked — **never** per keystroke!) and `onModeChange(mode)` (to switch the header `SessionControlsPopover` between `strong` and `curricula` slots).
   - **Enter-at-rest Invariant:** `hasDraftActivity` is strictly:
     ```ts
     const hasDraftActivity =
       composerFocused ||
       topicTrimmedLength > 0 ||
       activePicks.length > 0 ||
       attachments.items.length > 0 ||
       attachments.busy ||
       hasPendingPluginDraft ||
       dictation.active;
     ```
     `Enter` at rest clicks `[data-pick-back-up]` **if and only if** `hasRecent && !hasDraftActivity && !setupOpen && !chainSelectOpen`. `showEnterCue` on `HomeGreeting` binds to the exact same `!hasDraftActivity && !setupOpen && !chainSelectOpen` predicate, so the `Enter` keycap badge never lies!
   - **Mode-Switch Attachment Invariant:** When switching to a plugin mode where `!activeModeSpec.supportsAttachments`, `canSend` evaluates `(topic.trim().length > 0 || dictation.active || activePicks.length > 0)` without reading `attachments.busy` or `attachments.hasReadyItems`, AND displays a subtle non-blocking inline whisper (`"Staged files are paused in <Mode> mode"`) so attachments are neither lost nor silently blocking submission.

2. **`components/platform/draft-attachment-host.tsx` (`~140 LOC` — shared by Home, `/chat/new`, and `/curricula/new`):**
   - Wraps `<AttachmentDraftProvider>` with first-class **`onPreview`** (opening `<AssetFocusStage mode="pan-zoom" />` with full zoom/download parity for staged images/sketches) and **`onAnnotate`** (invoking Drawing Pad's `registerImageAnnotator` with the draft `surfaceTarget` and `draftKey`).
   - Eliminates the second-class gap between Home (`home.tsx`), New Session (`new-session.tsx`), and active rooms (`chat-dock-section.tsx`).

3. **First-Class Vector Draw on Home & `/chat/new` (Contract `B↔G-1`):**
   - Replace `onAttachImage: (file: File) => ...` PNG flattening with **Draft Submission Interception** (`PluginPendingAttachment`):
     - Drawing Pad keys draft sheets by `draft:${draftKey}` with `kind: "draft"` (mode-agnostic! Switching `teach` ↔ `practice` ↔ `curriculum-architect` on Home NEVER throws `"Drawing session kind changed."`).
     - Clicking **Done** on Home/Draft saves the live vector sheet in memory and surfaces a standard `PluginPendingAttachment` chip in `<AttachmentTray pluginAttachments={draftPluginAttachments} />` with live thumbnail, **`Edit`** (click to re-open full vector canvas with Undo/Redo intact), and **`×`** remove.
     - Clicking **Send** runs `exportDraftSketch()` synchronously/awaited inside `begin()` (displaying `submitting` state), attaches the rasterized PNG `StagedImageData` cleanly, and **retains the vector draft intact if creation/upload fails** (clearing only after navigation commit).
     - `DraftShell` (`components/new-session.tsx`) adopts the ref-mirror pattern (`textRef`) for `useDictation` (`V-C04-12`) and wires `onModelChange` through to `NewSession`.

4. **Atomic Image-Only Opening Stash (`components/opening-prompt.ts`):**
   - Fix `readOpeningPromptEntry`: accept any valid parsed JSON object where `typeof entry.text === "string" && typeof entry.attempted === "boolean"` **and** `(entry.text.length > 0 || (Array.isArray(entry.images) && entry.images.length > 0) || Boolean(fallbackImages?.length))`.
   - Zero raw JSON fallback leakage on sketch-only or screenshot-only session starts (paired with Track F `C19` Auto-Titler contract `B↔F-1`).

5. **Live Reactive Home (`app/page.tsx`, `components/home/home.tsx`, `components/home/home-greeting.tsx`):**
   - **Fix Dead Production SSE (`V-C04-11`):** Rename `nowMs` prop on `HomeGreeting` into two unambiguous props:
     - `initialNowMs?: number` (SSR frame-0 hydration seed — NEVER freezes SSE!)
     - `pinnedNowMs?: number` (strictly for deterministic Storybook/showcase/unit tests — freezes SSE & clock ticker ONLY when set).
   - **Live `isFreshWelcome`:** Lift `chats` & `curricula` live counts from one lightweight `useHomePresence()` hook (seeded from SSR `initialChats` / `initialCurricula` and updated on `chats-changed`, `curriculum-changed`, and `settings-saved` for `"curricula"` / `"graph"`). Deleting the last session immediately transitions Home cleanly to the centered fresh-welcome threshold; creating a session transitions cleanly out.
   - **Calm 60s Visibility-Aware Clock Ticker:** When `pinnedNowMs === undefined`, tick `now` every `60_000ms` (paused when `document.hidden`, ticking immediately on `visibilitychange` → visible) so `"Good evening."`, `"5 minutes ago"`, and midnight revisit dates stay fresh without per-second CPU churn.
   - **Sky-Enabled & `hasSkyIdeas` Honesty:** `app/page.tsx` passes `initialGraphEnabled={resolved.graph.enabled}`, `initialGraphRendering={resolved.graph.rendering}`, and `initialHasSkyIdeas={resolved.graph.enabled && hasAnyGraphNodes()}` (subscribing live to `settings-saved("graph")` and `graph-changed` SSE).
     - `NodePickerControl` renders iff `activeModeSpec.supportsSkyPicks && graphEnabled && hasSkyIdeas`.
     - Fresh welcome `"Or seed Your Sky from notes"` renders iff `graphEnabled`.
     - Opening the Sky picker on Home sets `pickerLoading = !fullSnapshotReady`; `ChainTableOverlay` renders a calm centered `<BrailleSpinner /> "Loading your Sky…"` until `/api/graph` arrives (zero empty-list flash!).
     - Replace `title={pick.statement || pick.name}` in `SelectedSkyPicks` (`composer-actions.tsx:82`) with `<Hint label={<ClassroomText variant="inline">{pick.statement || pick.name}</ClassroomText>} />`.

6. **Clean `AmbientSkyCanvas` & `MinimalHome` Posture:**
   - Pass `resolvedMode` into `AmbientSkyCanvas`'s `colors` payload (`V-C04-06`) so Paper daylight mode renders calibrated Paper edge alphas (`0.30`) and label halos (`0.90`).
   - Do **NOT** mount `AmbientSkyCanvas` (or fetch `/api/graph/ambient`) when `!graphEnabled || isFreshWelcome || !graphRendering`. Inside `useSkyData`, guard `lh:graph-revision` so `refreshCosts()` NEVER runs when `isAmbient === true`.
   - **Retire `MinimalHome` from Home (`/`):** When `graphEnabled && !graphRendering`, Home simply renders the calm `--board` canvas behind `HomeGreeting` + `<HomeLaunchpadComposer />` (zero colliding 5-stat counter, zero floating top-right buttons fighting Home's header, zero dead `/api/graph/costs` fetch). Meanwhile on `/knowledge`, `graph.rendering === false` renders `ChainTableOverlay` directly in-page (the searchable list of ideas + Notes Import), making Settings' copy *"Off shows a simple list of ideas instead of the star map"* 100% truthful!
   - Fix `SettingsRouteView` (`V-C04-13`) to pass `initialCurricula`, `initialGraphEnabled`, and `initialHasSkyIdeas` symmetrically with `app/page.tsx`.

---

### 3.2 Cog `C05` — Unified Navigation, History & Room Loading Choreography

- **Industry Reference Pattern:** **VS Code / Linear Desktop Unified Navigation & Transition Controller** — browser `window.history` is the single chronological truth, click intent is observed strictly *after* component cancellation (bubble phase), cold SSR paints immediately with zero curtain flash, and every room transition executes **one** single-owner opacity curve.
- **Target SOTA Score:** `5.8 → 9.2 / 10`.

#### Exact State Machine: `RoomTransitionFSM` (`src/core/room-transition.ts` + `components/room-loading-shell.tsx`)

```mermaid
stateDiagram-v2
    [*] --> idle: Cold SSR / Direct URL load (ZERO curtain!)
    idle --> pending_hidden: Bubble-phase Link click (not defaultPrevented)\nOR programmatic nav.navigate() to different pathname
    pending_hidden --> arriving_holding: Pathname committed < 150ms (badge stays hidden)
    pending_hidden --> pending_visible: 150ms elapsed before commit\n(mark shownAtMs, paint RoomPendingOverlay)
    pending_visible --> arriving_holding: Pathname committed (inherit shownAtMs)
    pending_visible --> idle: 8000ms stale safety timeout OR error/404 mount
    pending_hidden --> idle: 8000ms stale safety timeout OR error/404 mount
    arriving_holding --> unfurling: Room ready (dockMeasured / mount)\n+ min-dwell (240ms if badge shown; 0ms if hidden)
    unfurling --> idle: 180ms single opacity dissolve complete
```

#### Hard Invariants Enforced by `C05`

1. **Bubble-Phase Intent Law (Kills 8s Lockout Trap Permanently):**
   - Change `components/navigation-pending.tsx:73` from `document.addEventListener("click", onClick, true)` to **`document.addEventListener("click", onClick, false)`** (bubble phase).
   - Now every React 19 `onClick={(e) => e.preventDefault()}` runs *before* the document bubble listener, so `if (event.defaultPrevented) return;` reliably skips intercepted links (`[sky:]`, `[source:]`, `[chat:]`, disabled rows, confirmation dialogs).
   - Remove redundant manual `onClick={notifyNavigationPending}` handlers on standard `<Link>` elements that already bubble, keeping `notifyNavigationPending(href)` strictly for programmatic `router.push`/`replace` calls (which should route through `nav.navigate()`).

2. **Zero Cold-SSR Curtain Flash (`use-chat-jobs-and-usage.ts`):**
   - Change `use-chat-jobs-and-usage.ts:59-64` from:
     ```ts
     initialMessagesCount > 0 || peekRoomTransitionClock().active ? "holding" : "gone"
     ```
     to:
     ```ts
     disableCurtain ? "gone" : (typeof window !== "undefined" && peekRoomTransitionClock().active ? "holding" : "gone")
     ```
   - Cold SSR of `/chat/[id]` already ships SSR-seeded prose + SSR cookie-hydrated `CompanionSidebar` + `208px` dock reserve — hiding it behind an opaque curtain on direct load was pure self-inflicted flash. On in-app client navigation, `peekRoomTransitionClock().active` is `true`, so the seamless `RoomPendingOverlay → loading.tsx → Chat curtain` handoff still holds until `dockMeasured` settles before unfurling!

3. **Single Non-Overlapping Animation Law:**
   - **Retire `data-lh-route` and `data-lh-wipe`** from `components/sidebar.tsx:125-145` and `app/styles/motion.css:329-340`.
   - `RoomArrivalCurtain` (and `Chat`'s matching curtain) is now the **sole** `180ms` opacity dissolve (`120ms` under OS or in-app Reduce Motion). Zero competing fade/wipe stacking.

4. **Uniform `/curricula` Redirect Copy & Error/404 Reset:**
   - Change `roomLoaderLabelForPath("/curricula")` (`room-loading-shell.tsx:83-85`) and `app/curricula/loading.tsx:4` to **`"Opening the curriculum…"`** — matching `/curricula/[id]/loading.tsx` so the server redirect produces `0` label flicker.
   - Call `resetRoomTransitionClock()` in a client effect inside `app/error.tsx` and a tiny `<ResetRoomTransitionClock />` client leaf inside `app/not-found.tsx` so 404/error destinations never leak an armed transition clock onto the next navigation.

5. **Unified `window.history` Synchronization & Cross-Room Scroll Restoration (`components/platform/navigation-history.tsx`):**
   - **History Index Pairing:** Every entry stores `{ key, historySeq, href, pathname, title, scrollTop, tombstoned }`. Each browser history state stores `{ ...nextState, __lhNavKey: key, __lhNavSeq: historySeq }`.
   - **Real `window.history.go(delta)` Stepping:**
     - `stepHistory(delta)` finds `targetIdx = findNextLiveIndex(entries, cursor, delta)`.
     - If `target` belongs to the current tab's live browser history (`historyDelta = target.historySeq - current.historySeq`, non-zero, same session epoch), call **`window.history.go(historyDelta)`** after saving departing `scrollTop` and arming `pendingStepRef = { key: target.key, scrollTop: target.scrollTop, href: target.href }`! Native browser Back/Forward, `<NavigationArrows />`, keyboard `Alt+←/→`, mouse side buttons, macOS swipes, and Electron History menu now share **one 100% synchronized browser history stack** with zero duplicate `router.push` entries!
     - Only when crossing a restored `sessionStorage` epoch where `window.history` has no corresponding entry does `stepHistory` fall back to `router.replace(target.href)` (re-stamping `historySeq`).
   - **Fix `onPopState` Tombstone Fallthrough (`V-C05-10`):** When landing on a tombstoned entry and `findNextLiveIndex` returns `-1` in the travel direction, try the opposite direction; if still `-1`, replace cleanly to `/` (`Home`) instead of falling through into a deleted room!
   - **Universal `ScrollContainerRegistry`:** Define one attribute contract `data-nav-scroll-root` placed on every scrollable room stage:
     - Chat/Practice/Discuss transcript (`[data-transcript-scroll]`, already present — add `data-nav-scroll-root`)
     - Curricula Atlas & Syllabus scroll viewport (`CurriculumStudio`)
     - Settings content column (`settings-content`)
     - Plugin views (`[data-plugin-view-scroll]`)
     - Fallback: `window.scrollY`.
     - **Mount-Aware Restoration:** After `pathname` + `search` commit on a Back/Forward step (`pendingScrollRestoreRef`), poll via `MutationObserver` + `requestAnimationFrame` (bounded to `600ms`, cancelling immediately on any user `wheel`/`pointerdown`/`keydown` input so user sovereignty per Principle 9 is never violated) until the target `[data-nav-scroll-root]` exists and `scrollHeight > clientHeight`, then apply `scrollTop` once.
   - **Same-Pathname Clean-URL Pop (`/knowledge?focus=n1` → `/knowledge`):**
     - Extend `dispatchSamePageAnchor` so stepping onto `/knowledge` with **no** `focus` param dispatches `new CustomEvent("lh:sky-focus-node", { detail: { nodeId: null } })`, and `components/graph-view.tsx` closes `SkyIdeaPanel` cleanly when `detail.nodeId === null`.
     - Route `/chat/new` (`new-session.tsx:557`), `/settings` (`settings-route-view.tsx:40`), and post-delete redirects (`sessions-sidebar.tsx:249,264`, `curricula-sidebar-list.tsx:314`) through `nav?.navigate(target, { replace: true })` so transient drafts/deleted routes never strand in history.
   - **SSE-Driven Cross-Tab Tombstoning:** Subscribe `NavigationHistoryProvider` to `chats-changed` (deleted chat IDs), `curriculum-changed` (deleted curriculum IDs), and `graph-changed` (tombstoning `/knowledge?focus=<deadNodeId>` entries when a focused star is removed).

6. **Honest Disposition of Dead Scaffolds (`TeleportReturnChip` & `useNavigationDirtyGuard`):**
   - **Retire `<TeleportReturnChip />` and `teleportedFrom` plumbing (`navigation-arrows.tsx:57-88`, `navigation-history.tsx`):** Initiative 27 deliberately replaced the floating chip with context-aware `"Back to <Title>"` tooltips on `<NavigationArrows />` to avoid top-center chrome clutter. Remove the unmounted component and dead `teleportedFrom` state cleanly.
   - **Harden & Wire `useNavigationDirtyGuard`:** Wire `runWithDirtyCheck()` into **both** `navigate()` and `stepHistory()` (plus an optional `beforeunload` warning when dirty) and connect it to the 2 genuinely unsaved inline-editing surfaces in Track B/E: `SkyIdeaPanel` inline proposition editing and `PromptSegmentDialog` unsaved prompt edits (note: normal chat/Home drafts are transient thoughts and must NEVER nag with confirm dialogs).

7. **Electron History Menu Sync & Accelerator Cleanup (`electron/menu.cjs`, `electron/preload.cjs`, `electron/main.cjs` — Seam `B↔G-2` & `B↔A-3`):**
   - Remove static `accelerator: isMac ? "Command+[" : "Alt+Left"` / `Command+]` / `Alt+Right` from `electron/menu.cjs:45-55` (keeping the menu items clickable, and displaying shortcut hints without hijacking renderer typing keys — renderer `KeyboardShortcuts` owns `Alt+←/→` & `Cmd+[/]` strictly after `isTypingSurface(e)` checks and respects user rebinds in Settings!).
   - Expose `window.lh.setHistoryState({ canGoBack, canGoForward, recent })` → IPC `lh:history-state` updating the Electron `History` menu item `enabled` flags dynamically (plus up to 5 recent rooms in the History submenu).

---

### 3.3 Cog `C06` — Left Sidebar, Room Rail, Notebooks & Local Search

- **Industry Reference Pattern:** **Obsidian / Notion / Arc Touch-Safe Workspace Rail & Unified Folder Tree** — desktop and narrow viewports share one single door registry and icon language, touchscreens expose every action natively at `44×44px`, Notebooks never vanish across sibling rooms, and local filtering bridges seamlessly to global search.
- **Target SOTA Score:** `6.8 → 9.2 / 10`.

#### Architectural Design & Invariants

1. **Touchscreen & Coarse-Pointer First-Class Parity (`sidebar-session-row.tsx`, `curricula-sidebar-list.tsx`):**
   - Update `SessionRow`'s `⋯` button (`sidebar-session-row.tsx:197`) to:
     `size-6 [@media(pointer:coarse)]:size-11 ... opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 focus-visible:opacity-100`
     (increasing right padding on the `<Link>` under coarse pointers to `[@media(pointer:coarse)]:pr-12` so titles never collide with the `44×44px` tap target).
   - Add `[@media(pointer:coarse)]:size-11` to `CurriculumSidebarRow`'s `⋯` button (`curricula-sidebar-list.tsx:161`).

2. **Unified Notebook Visibility Rule & Namespace Clarity (`src/core/sidebar-physics.ts`, `sidebar-notebook-tree.tsx`, `use-sidebar-dnd.ts`):**
   - **End the Cross-Room Vanishing Notebook Trap:** Replace `isFolderEligible` (`sidebar-physics.ts:247-250`) so **every user-created Notebook in `SourceOrganization` stays visible in both Lessons and Practice** (never vanishing just because a Practice sitting or Sky note was filed into it!).
     - Ordering rule (calm, zero clutter): Notebooks with `roomSubtreeCount > 0` or `globalSubtreeCount === 0` sort first alphabetically; Notebooks that currently have `0` items in *this* room but `> 0` items in *other* rooms (`otherRoomCount = globalSubtreeCount - roomSubtreeCount > 0`) render quietly right below them in `--dust` with a muted count badge (`0` with `<Hint label="N items in Practice / Your Sky">`) and stay **active drop targets** so learners can always drag Lessons or Practice sittings into any Notebook!
   - **Folder-into-Folder Drag & Drop:** Extend `use-sidebar-dnd.ts` with `NOTEBOOK_DRAG_MIME = "application/x-lh-notebook"`:
     - Notebook header rows set `draggable`, validate drops client-side via `canMoveFolder(organization, draggedFolderId, targetFolderId)` (preventing self/descendant cycles), and dispatch `mutateOrganization({ action: "move", kind: "folder", id, parentId })`.
     - Add a subtle top-level drop zone (`"Move to top level"`) appearing strictly while dragging a nested sub-notebook.
   - **Plugin Session Modes & Virtual Curriculum Groups:**
     - Active non-benched plugin session modes (`activePluginSessionModes`) without a dedicated dashboard view appear under their own sheet or in `RoomRail` / `NarrowRoomNav`; `Curricula` stay first-class Paths (no new DB table for Curriculum-in-Notebook during Beta-1 freeze, keeping `SourceOrganization` focused on Lessons, Practice sittings, and Sky notes).
     - On `CurriculumSessionGroup` sessions (`chat.curriculumId` present), clarify context menu `"Remove from notebook"` label to **`"Return to <Curriculum title>"`** when removing a curriculum-linked chat from a user Notebook so its destination is never a surprise!

3. **Single Door Registry for `RoomRail` & `NarrowRoomNav` (`components/sidebar/room-rail-connected.tsx`, `components/room-rail.tsx`):**
   - Export `PaperLampIcon`, `ChalkEveningIcon`, and `RoomControlsIcon` from `room-rail.tsx` (fixing `RoomControlsIcon` knob fill to `fill="var(--board-deep)"` inside `RoomRail` and `fill="var(--board)"` inside `NarrowRoomNav` via `fill="var(--lh-icon-well, var(--board-deep))"`).
   - `NarrowRoomNav` consumes the exact same `useRailDoors()` output as `RoomRail`: bespoke `BrandMark`, `CurriculaPathIcon`, `BookOpenIcon`, `TargetIcon`, `KnowledgeConstellationIcon` (gated on `graphEnabled`!), `SearchIcon`, **`sessionRoomDoors`**, **`pluginDoors`**, `PaperLampIcon`/`ChalkEveningIcon`, and `RoomControlsIcon`.
   - Fix `Home` rail label (`room-rail.tsx:287`) from `text-xs` to `text-[length:var(--lh-ui-meta)]` for exact typographic symmetry.

4. **Custom-Theme-Safe Light/Dark Pair Memory (`components/sidebar/sidebar-context.tsx`, `components/settings/appearance-section.tsx` — Seam `B↔A-4`):**
   - Persist `lh:last-theme-light` and `lh:last-theme-dark` in `client-prefs.ts` whenever the active theme changes (`AppearanceProvider` records `activeTheme.id` under its `mode`).
   - Clicking the Rail `Paper` / `Chalk` button (or Settings Room Light cards) resolves target theme as:
     ```ts
     const targetMode = activeTheme.mode === "dark" ? "light" : "dark";
     const remembered = readLastThemeForMode(targetMode);
     const candidate = remembered && themes.some((t) => t.id === remembered && t.mode === targetMode)
       ? remembered
       : targetMode === "light" ? "paper" : "default";
     ```
   - Custom themes survive Paper ↔ Chalk switching 100% intact.
   - Replace hardcoded `bg-black/28` overlay scrim (`sidebar-panel.tsx:381`) with semantic `bg-[color-mix(in_oklab,var(--chalk)_18%,transparent)] dark:bg-black/32`.

5. **Deterministic Open/Close Motion, Unmount-When-Closed & Virtualizer Perf (`sidebar-context.tsx`, `sessions-sidebar.tsx`, `sidebar-notebook-tree.tsx`, `curricula-sidebar-list.tsx`):**
   - **Unify Breakpoint (`960px`):** Align `SIDEBAR_AUTOCLOSE` in `electron/main.cjs:49` and `sidebar-context.tsx:21` to `SIDEBAR_PHYSICS.desktopPushMinWidthPx` (`960`), and delete the unused `[, setNarrow]` state + resize listener in `sidebar-context.tsx:99, 128-133`.
   - **Unmount Closed Drawer Content (`V-C06-09`):** Track `drawerMounted` as `open || closing` (keeping content mounted strictly during the `240ms` close glide so `lastActiveSheetRef` preserves visuals, then unmounting `<LessonsList>` and `<CurriculaSidebarList>` completely when closed!). Keep SWR caches in `useSidebarData` / module cache so reopening is instant with zero loading flash and zero idle `useActivity()` re-renders while closed.
   - **Eliminate `ResizeObserver` Scroll-Frame Churn (`V-C06-08`):** Remove `scrollTop` from `WindowedSessionList`'s `ResizeObserver` `useEffect` dependency array (`sidebar-notebook-tree.tsx:148`). Re-measure `containerOffsetTop` only on `ResizeObserver` firing or `list.length` / collapsed-set changes.
   - **Virtualize `CurriculaSidebarList`:** Apply the same `WindowedSessionList` helper (`SIDEBAR_VIRTUALIZE_THRESHOLD = 60`) to `CurriculaSidebarList` for heavy multi-semester workspaces.
   - **Fix `240ms` Focus-Steal Race:** Replace the hardcoded `240ms` timer in `sessions-sidebar.tsx:346-364` with a `310ms` (post-`300ms` glide) guard that cancels immediately on any `pointerdown` or `focusin` outside the drawer and checks `isInteractionScopeEligible(searchRef.current, interactions)` before focusing.

6. **Left-Side Search Ergonomics & `Ctrl+K` Bridge:**
   - Remove dead `pr-16` padding when `searchShortcutLabel === ""` (`query ? "pr-8" : searchShortcutLabel ? "pr-16" : "pr-3"`).
   - Add a calm 1-click footer button inside `LessonsList` and `CurriculaSidebarList` whenever `query.trim().length > 0` (prominent on 0 local hits, subtle below results): **`Search everywhere for “<query>”`** (with live `formatBinding(bindingForAction("global-search"))` badge) dispatching `lh:kbd-global-search` with `{ detail: { initialQuery: query.trim() } }`.
   - Add overflow-aware `<Hint>` on truncated session & curriculum titles (activating only when `el.scrollWidth > el.clientWidth` on pointer/focus, zero native `title=`).
   - Delete dead `LessonsKindFilter` export (`sidebar-session-row.tsx:248`, `sidebar.tsx:26,46`).

---

### 3.4 Cog `C07` — Settings Architecture, Knob Honesty & Toggle Integrity

- **Industry Reference Pattern:** **Zed / Raycast / VS Code Authoritative Feature-Flag & Schema-Honest Settings** — every toggle compiles down to one pure predicate read by every UI, API, SQLite writer, and background worker, verified end-to-end by an automated leak matrix.
- **Target SOTA Score:** `5.9 → 9.2 / 10`.

#### The Authoritative Feature-Flag Contract (`src/core/feature-flags.ts` — Pure Single Source of Truth)

Introduce one pure browser-and-server-safe module `src/core/feature-flags.ts` (exported from `src/core/index.ts`) consumed by every UI surface, SSR page, API route, SQLite reconciler, and embedding worker:

```ts
export interface FeatureFlagSnapshot {
  readonly skyEnabled: boolean;              // effective.graph.enabled
  readonly skyMapCanvasEnabled: boolean;     // effective.graph.enabled && effective.graph.rendering
  readonly skyExtractionEnabled: boolean;    // effective.graph.enabled
  readonly skyEvidenceWriteEnabled: boolean; // effective.graph.enabled
  readonly skyEnquiryEnabled: boolean;       // effective.graph.enabled
  readonly semanticEnabled: boolean;         // effective.embeddings.enabled
  readonly semanticScopes: {
    readonly sky: boolean;                   // effective.embeddings.enabled && effective.graph.enabled && effective.embeddings.scopes.sky
    readonly curricula: boolean;             // effective.embeddings.enabled && effective.embeddings.scopes.curricula
    readonly materials: boolean;             // effective.embeddings.enabled && effective.embeddings.scopes.materials
  };
  readonly tools: {
    readonly research: boolean;              // effective.agent.tools.research !== false
    readonly demo: boolean;                  // effective.agent.tools.demo !== false
    readonly visual: boolean;                // effective.agent.tools.visual !== false
    readonly freeRecall: boolean;            // effective.agent.tools.explain === true
  };
  readonly spacedRevisits: boolean;          // effective.curricula.spacedRevisits
  readonly developerMode: boolean;           // effective.general.developerMode
}
```

#### Closing All 10 `graph.enabled === false` Leaks Deterministically

| # | Surface / Endpoint | Current Leak | Authoritative Fix via `resolveFeatureFlags(effective)` |
|---|---|---|---|
| 1 | **Home (`/`)** | Mounts `AmbientSkyCanvas`, shows `"Pick ideas from your sky"`, shows `"Or seed Your Sky from notes"`. | Pass `initialGraphEnabled` from `app/page.tsx` + live-sync via `GeneralPreferences`/new `FeatureFlagsProvider` (`settings-saved("graph")`). Hide canvas, picker chip, and Sky welcome link whenever `!flags.skyEnabled`. |
| 2 | **`/chat/new`** | Shows `"Pick ideas from your sky"` & fetches `/api/graph`. | `app/chat/new/page.tsx` sets `hasSkyIdeas = flags.skyEnabled && hasAnyGraphNodes()`; `NewSession` also gates `showSkyPicker` on live `flags.skyEnabled` and ignores `?seed=` when `!flags.skyEnabled`. |
| 3 | **`RoomRail` & `NarrowRoomNav`** | Always renders `"Sky"` door. | Read `flags.skyEnabled` in `RoomRailConnected`; omit the `Sky` door cleanly when `!flags.skyEnabled`. |
| 4 | **`jump-graph` shortcut** | Always navigates to `/knowledge`. | Guard `case "jump-graph"` in `keyboard-shortcuts.tsx` on `flags.skyEnabled` (and omit from `?` CheatSheet when `!flags.skyEnabled`). |
| 5 | **`/knowledge` route** | Renders full interactive Sky map & Notes Import. | When `!flags.skyEnabled`, `app/knowledge/page.tsx` (and live client view on toggle) renders a calm `<SkyPausedEmptyState />` (*"Your Sky is turned off. Existing stars remain safely saved."* + primary button `"Open Your Sky settings"`), mounting **zero** canvas, **zero** `/api/graph` fetch, and **zero** Notes Import drop zone. |
| 6 | **`POST /api/graph/coverage/extract` & `POST /api/graph/import`** | Never check `extractionEnabled`. | Gate both routes upfront with `if (!resolveFeatureFlags(effectiveSettings()).skyExtractionEnabled) return Response.json({ error: "Your Sky is turned off in Settings.", code: "sky_disabled" }, { status: 409 });` (also hide `SkySyncPill` & `CoverageMenuBlock` in UI when `!flags.skyEnabled`). |
| 7 | **`Ctrl+K` Global Search (`enquiry.ts` + `GlobalSearchDialog`)** | Returns Sky hits & shows `"Your Sky"` tab. | `enquiry.ts` strips `"sky"` from requested targets when `!flags.skyEnquiryEnabled`; `GlobalSearchDialog` hides the `"Your Sky"` tab when `!flags.skyEnabled`. |
| 8 | **`reconcileSkyEvidenceForChat` (`sky-evidence-sync.ts`)** | Writes `sky_node_evidence` rows into SQLite on every turn/sync. | Gate line 33 of `reconcileSkyEvidenceForChat` (and `reconcileSkyEvidenceForUnit`) on `if (!resolveFeatureFlags(effectiveSettings()).skyEvidenceWriteEnabled) return 0;`. |
| 9 | **Settings `Sky map display`** | Sets `opacity-40` only — all 22 sliders stay interactive. | Apply `disabled` / `inert` (via `useLayoutEffect` ref or `fieldset disabled`) whenever `!graphOn || !rendering`, move the 20 physics/bitmap sliders under `developerMode`, wire `notifySettingsSaved("graph")` on save, and add a `"Reset to defaults"` action. |
| 10 | **Semantic Rebuild & Query (`embeddings.ts` & `enquiry.ts`)** | Embeds Sky stars while Sky is OFF; ignores `scopes.*` at query time; rebuild wipes saved vectors for disabled `sky`/`curricula` scopes (`V-C07-13`). | `embeddings.ts` reads `flags.semanticScopes.{sky,curricula,materials}` (which automatically evaluates `sky: false` when `!flags.skyEnabled`), skips embedding paused scopes **without** wiping their existing saved vectors (`pruneOrphanEntities` must pass real live entity IDs or skip paused scopes), AND `enquiry.ts` gates each target's semantic vector query on `flags.semanticScopes[target]` (Seam `B↔E-2`). |

#### Settings UI Honesty & Live Sync Upgrades

1. **`FeatureFlagsProvider` + Server `"settings-changed"` SSE Broadcast (Lightweight Root Context alongside `GeneralPreferencesProvider`):**
   - Add `"settings-changed"` to `src/core/events.ts` and call `emit("settings-changed", { section })` in `app/api/settings/[section]/route.ts` after durable write (`V-C07-13`).
   - Seed `FeatureFlagsProvider` synchronously on frame 0 in `app/layout.tsx` from `resolveFeatureFlags(effective)` (zero extra fetch, zero hydration mismatch).
   - Listen to `useSettingsSaved` (`"graph"`, `"agent"`, `"curricula"`, `"embeddings"`, `"general"`) and SSE `"settings-changed"` so toggling `Your Sky`, `Sky map`, `Spaced revisits`, or `Developer mode` updates Home, `RoomRail`, `NarrowRoomNav`, `/knowledge`, `/chat/new`, and `GlobalSearchDialog` **immediately across all tabs without a page reload**.
2. **Inactive Row Dimming & `inert` Hygiene (`agent-section.tsx`):**
   - `Search engine` row: `dimmed={!anySearchKey || agent?.tools?.research === false}` and disabled trigger with clear hint `"Enable Web research above to choose a search engine."` when `research === false`.
   - `File access` allowed-folder editor (`agent-section.tsx:409-464`): wrap inside `<fieldset disabled={!restricted} className={cn(!restricted && "opacity-45")}>` with inline note when unrestricted.
3. **Copy & Honesty Sweep:**
   - `your-sky-disable-dialog.tsx:50`: `"edit or remove individual stars anytime."` (removes `"individually"` stutter).
   - `appearance-advanced-typography.tsx:212`: `"Adjusts vertical line spacing across teacher prose and math (identical in Paper and Chalk)."` (removes false halation claim).
   - `embeddings-section.tsx:167`: `"0 items indexed"` (never `"0 stars indexed"` when indexing Sky + Curricula + Materials); `embedding-model-change-dialog.tsx:52`: `"N indexed items"` (with parenthetical breakdown if helpful).
   - `sky-merge-dialog.tsx:303`: `"Saved citations linked to either star stay connected."` (removes reference to benched/disabled Flashcards unless Flashcards plugin is actually enabled!).
   - `cache-retention-menu.tsx`: replace `"Pi default"` / `"Pass Pi's native..."` with classroom-clean `"Automatic (recommended)"` / `"Controls how long your model provider keeps the conversation prefix warm."`
   - Expose `autoVisionMaxPages` (`0–200`, default `30`, `"Auto-read scanned PDF pages"`, hint `"Pages auto-transcribed with your Diagrams & PDFs model when attaching an image-only PDF (0 = on-demand only)."`) inside `Advanced engine → Study materials`.
   - Expose `embeddings.scopes.{sky,curricula,materials}` checkboxes under `Semantic search`, preserving user scope preferences across off→on toggles.
   - Retire dead `appearance.sessionNameSerif` and legacy `agent.graphTools` split cleanly (`settings-types.ts`, `settings-resolution.ts`, `settings-sanitize.ts`, `settings-body.ts`).

---

## Section 4 — Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

Track B deliberately avoids touching other tracks' internal domains while declaring explicit, typed, testable interface contracts across every shared boundary:

### Contract `B↔A` — With Track A (`C01` Theme, `C02` Render, `C03` Input/Keyboard)
1. **`B↔A-1` (Unified Input Instrument Sizing & Dynamic Shortcut Tooltips):**  
   Track A aligns `VoiceMicControl` default height to `size-10` (`40×40px`, matching Attach/Draw/Send on Home and `/chat/new`) and replaces the hardcoded `"Mod+K model · Shift+Tab thinking"` string in `SessionControlsPopover` with dynamic `bindingForAction(...)` lookup. Track B consumes `SessionControlsPopover` and `VoiceMicControl` unmodified on Home and `/chat/new`.
2. **`B↔A-2` (Zero Native `title=` on Draft Chrome & Overflow-Aware `<Hint>`):**  
   Track B removes all native `title=` attributes from `SelectedSkyPicks` (`composer-actions.tsx:82`) and `AttachmentTray` (`attachment-tray.tsx:134,164,177,220`), migrating them to Track A's `<Hint>` primitive (supporting ReactNode `<ClassroomText variant="inline">` content for LaTeX propositions).
3. **`B↔A-3` (Modal-Safe Keyboard Dispatch & Electron Accelerator Handoff):**  
   Track B removes `Alt+Left`/`Alt+Right` and `Command+[`/`Command+]` native accelerators from `electron/menu.cjs` so OS menus never bypass `isTypingSurface()`. Track A owns renderer `keydown` modal-isolation (`isInteractionScopeEligible` across all global shortcuts including `jump-graph`, `navigate-back`, `navigate-forward`, `open-settings`, `toggle-sidebar`) and promotes everyday non-Vim shortcuts out of Dev Mode.
4. **`B↔A-4` (Light/Dark Custom Theme Pair Preservation):**  
   Track B persists `lastLightThemeId`/`lastDarkThemeId` inside `AppearanceProvider` and `useLightSwitch()` so toggling Paper ↔ Chalk preserves custom themes; Track A aligns `DEFAULT_THEME_ID` and `tokens.css` unbooted fallbacks to Paper (`#f7f4ec`) so deleting a custom theme falls back to `"paper"`, never `"default"` (Chalk).

### Contract `B↔D` — With Track D (`C11` Curricula Studio, `C12` State Machine & Spaced Rep)
1. **`B↔D-1` (Single Authoritative `bypassed` Progress Denominator):**  
   Track D exports one pure helper `formatCurriculumTrackableProgress(summary)` (or updates `CurriculumSummary.trackableUnits` / `formatCurriculumProgressCount`) excluding `bypassed` units consistently. Track B consumes it verbatim in `HomeGreeting` (`home-greeting.tsx:90-92`) and `CurriculaSidebarList` (`curricula-sidebar-list.tsx:54-58`) so Home, Sidebar, TopBar, and Chapter headers never contradict each other (`"Complete"` never sits beside `"4 of 5 solid"`).
2. **`B↔D-2` (Live Revisit Clock & `spacedRevisits` Default Parity):**  
   Track B's 60s visibility-aware clock ticker on Home (`HomeGreeting`) + SSE `settings-saved("curricula")` live refresh (`V-C04-11` fix) guarantees revisit badges and due cues stay live across midnight and settings toggles, regardless of whether Track D ships `spacedRevisits` default-ON or opt-in.
3. **`B↔D-3` (Curricula Organization Posture):**  
   Under Beta-1 feature freeze, Curricula remain top-level **Paths** in the `Curricula` sidebar sheet (virtualized past 60 items, touch-accessible `44×44px` `⋯` menu), while Notebooks (`SourceOrganization`) organize standalone Lessons, Practice sittings, and Sky notes. No new `curriculum_folders` DB table is added in Beta-1.

### Contract `B↔E` — With Track E (`C13` Sky, `C14` Semantic Search, `C15` Files/Corpus)
1. **`B↔E-1` (Authoritative `graph.enabled === false` 10-Surface Contract):**  
   Track B owns `src/core/feature-flags.ts` (`resolveFeatureFlags`) and wires all UI/route/API/Settings gates; Track E honors `flags.skyEnquiryEnabled` in `src/server/enquiry.ts`, `flags.skyEvidenceWriteEnabled` in `src/server/sky-evidence-sync.ts`, `flags.semanticScopes.sky` in `src/server/embeddings.ts`, and closes `SkyIdeaPanel` cleanly on `lh:sky-focus-node` with `{ detail: { nodeId: null } }` in `components/graph-view.tsx`.
2. **`B↔E-2` (`embeddings.scopes.*` Query + Rebuild + UI Contract):**  
   Track B exposes the 3 scope toggles (`sky`, `curricula`, `materials`) in `EmbeddingsSection` and stops resetting them on toggle-ON; Track E honors `flags.semanticScopes.{sky,curricula,materials}` inside **both** `src/server/enquiry.ts` (zero paid query embeddings on disabled scopes) and `src/server/embeddings.ts` (symmetric rebuild & pruning across all 3 scopes).
3. **`B↔E-3` (Unified Notebook Visibility & Sky Picker Hydration):**  
   Track B's Unified Notebook Visibility rule keeps all user Notebooks visible across Lessons and Practice (`0` items here + muted cross-room hint) without altering `SourceOrganization` schema (`version: 1`); Track E's `ChainTableOverlay` accepts a `loading?: boolean` prop so Home's cold upgrade from `/api/graph/ambient` → `/api/graph` renders a calm spinner instead of flashing `"0 ideas"`. Track E also updates `SkyMergeDialog:303` to omit the benched Flashcards copy unless Flashcards is enabled.
4. **`B↔E-4` (`Ctrl+K` Pre-Seeded Query Handoff):**  
   `GlobalSearchDialog` accepts optional `initialQuery` from `lh:kbd-global-search` `CustomEvent.detail` so Track B's left-sidebar `"Search everywhere"` bridge drops learners straight into live cross-app results without retyping.

### Contract `B↔F` — With Track F (`C17` Prompt/Tool Harness, `C19` Auto-Titler)
1. **`B↔F-1` (Image/Sketch-Only Opening & Provisional Curriculum Title Handoff):**  
   Track B fixes `opening-prompt.ts:52` so image-only openings pass `{ text: "", attempted: false, images: [...] }` cleanly (never raw JSON) and updates `start-curriculum.ts` (`createCurriculumFromDraft`) to pass `{ title: derivedTitle, titleProvisional: true }` (or empty title with provisional fallback display) so Track F's Turn-1 Architect Auto-Titler (`turn-stream.ts:163-171`) is no longer permanently locked out by `deriveCurriculumTitle()`.
2. **`B↔F-2` (`visual === false` Correction & `personaId` Retirement):**  
   Independent verification (`V-C07-04`) confirmed `teacher/55-images.md` does **not** document `show_image` (`shared/30-learner-files.md` does), so `visual === false` does not orphan `show_image`. Track F handles the remaining static mention of disabled tools inside `lesson/00-phase-gate.md:5` and confirms whether `agent.personaId` server reads can collapse cleanly to `DEFAULT_PERSONA_ID` for Beta-1.
3. **`B↔F-3` (Honest Background `cacheRetention` Alignment):**  
   Track B narrows `cheap`/`vision` cache retention UI to `Auto (Short)` / `Don't request caching` matching `src/core/cache-metrics.ts:196-205` (Track F confirms whether `corpus-compiler`/`corpus-vision` remain `"none"` permanently).

### Contract `B↔G` — With Track G (`C20` Plugins, `C21` Code Health, `C22` Electron/Packaging)
1. **`B↔G-1` (First-Class Vector Draw on Home & `/chat/new`):**  
   Track G updates `plugins/drawing-pad/src/{main,state}.ts` to: (a) allow `kind: "draft"` in `Sheets.session()` (eliminating `"Drawing session kind changed."` on Home mode switches); (b) expose `PluginPendingAttachment` + draft submission export for `draft:*` sessions instead of immediate PNG flattening; and (c) include `"app"` scope in `undoAction`/`redoAction`/`toggleToolsAction`/`handAction` when a draft surface is active. Track B mounts `draftPluginAttachments` inside `<AttachmentTray>` on Home & `/chat/new` and calls `exportDraftSketch()` inside `begin()`/`send()`.
2. **`B↔G-2` (Electron History Menu & Updater Honesty):**  
   Track G wires `lh:history-state` IPC in `electron/{preload,main,menu}.cjs` to dynamically enable/disable `History → Back/Forward` + recent rooms, aligns `electron/main.cjs:49` `SIDEBAR_AUTOCLOSE = 960`, and hides/disables `menu.cjs`'s `"Check for Updates…"` item symmetrically when `electron-updater` is unconfigured (`status: "disabled"`).
3. **`B↔G-3` (Dissolving the 63-File `components/` Import Cycle — Track B's Share):**  
   Track B moves its remaining flat root files out of `components/*.tsx` into scoped directories (`components/platform/navigation-pending.tsx`, `components/platform/room-loading-shell.tsx`, `components/platform/opening-prompt.ts`, `components/platform/start-session.ts`, `components/platform/composer-actions.tsx`, `components/sidebar/sidebar-panel.tsx`, `components/sidebar/sidebar-virtual.ts`, `components/sidebar/room-rail.tsx`, `components/home/new-session.tsx`) with thin temporary re-export barrels only where tests import root paths, breaking the `sidebar/* ↔ composer-actions ↔ sky/* ↔ plugin-chrome` edges in the 63-file SCC.

---

## Section 5 — Weave-Preservation Proof & Feature-Freeze Audit

### 5.1 Verification Against All 6 Non-Negotiable Weave Invariants (`§4.3`)

| # | Weave Invariant | Track B Compliance Proof |
|---|---|---|
| 1 | **Zero Gamification & Zero Jargon** | Removes internal `"Pi"` engine jargon from `cache-retention-menu.tsx`; hides 20 raw D3/force-physics sliders (`velocityDecay`, `chargeStrength`, `bitmap`) behind Developer Mode; zero badges/streaks/counters added to Home or Sidebar. |
| 2 | **Zero Pedagogy Lobotomy** | Touches `0` of the 8 LearnHarness bedrock prompt files and preserves 100% of `PREFIX_TOKEN_CEILINGS` / `sha256(systemPrompt + tools)` KV-cache invariance. |
| 3 | **Epistemic Honesty Over Convenience** | Turning `Your Sky` OFF genuinely stops extraction, SQLite `sky_node_evidence` writes, Sky search, and Sky embeddings across all 10 surfaces; `cacheRetention` UI stops offering impossible `"Long"` options on `cheap`/`vision`; `Line rhythm` stops claiming non-existent halation relief; `Embeddings` counts items accurately; `SkyMergeDialog` stops referencing benched Flashcards. |
| 4 | **One Surface, One Authority** | Home & `/chat/new` inherit `<AssetFocusStage />` image preview, Drawing Pad `PluginPendingAttachment`, and `<Hint>` tooltips; `NarrowRoomNav` and `RoomRail` share one door registry & bespoke icon set; one `RoomTransitionFSM` replaces 3 stacked animations; one `FeatureFlagSnapshot` governs every toggle. |
| 5 | **Strict Hexagonal Discipline (`< 1,000 LOC`, 4-Layer ESLint)** | All new pure logic (`src/core/feature-flags.ts`, `src/core/room-transition.ts`) lives in zero-I/O `src/core/`; `home.tsx` shrinks from `694 → ~260 LOC` via `<HomeLaunchpadComposer />`; `settings-dialog.tsx` stays well under ceiling; Track B relocates 9 flat `components/*.tsx` files into `platform/`/`sidebar/`/`home/` to help dissolve the 63-file SCC. |
| 6 | **Local-First Sovereignty** | Zero telemetry, zero external requests; eliminates wasted local `/api/graph/ambient` and `/api/graph/costs` fetches on fresh welcome and Sky-off states; preserves all user data non-destructively when toggling `Your Sky` OFF. |

### 5.2 Beta-1 Feature-Freeze Audit
- **Net-new features added:** **0**. (`flashcards` and `competitive-arena` remain strictly benched behind Developer Mode; Curricula stay without a new folder DB table; `TeleportReturnChip` is retired rather than expanded.)
- **Schema migrations required:** **0** (`workbench.db` stays cleanly on `v13`; `settings.json` stays delta-shaped `version: 1` with backward-compatible sanitization).
- **Every workstream item** directly resolves a verified broken cheque, accessibility defect, race condition, or dishonest knob documented in Section 1.

---

## Section 6 — Phased Workstream Blueprint & Automated Verification Matrix

### 6.1 Phased Implementation Blueprint (`B-WS1` → `B-WS4`)

Workstreams are ordered by **blast radius and dependency order** so every phase ships green (`typecheck`, `eslint`, unit/render tests, live Chromium Paper/Chalk + `390×844` touch + Reduce Motion).

| Workstream | Scope & Deliverables | Target Files (Primary) | Dependencies |
|---|---|---|---|
| **`B-WS1` — Authoritative Feature-Flag & Settings Honesty (`C07`)** | 1. Add pure `src/core/feature-flags.ts`, `"settings-changed"` SSE event (`src/core/events.ts` + `app/api/settings/[section]/route.ts`), and `FeatureFlagsProvider` (SSR-seeded in `app/layout.tsx`, live-synced across tabs).<br>2. Close all **10 `graph.enabled === false` leaks** (Home, `/chat/new`, Rail/NarrowNav, `jump-graph`, `/knowledge` paused state, `/extract` & `/import` 409 gates, `enquiry.ts` + `GlobalSearchDialog`, `sky-evidence-sync.ts`, `inert` Sky sliders, `embeddings.ts` without wiping paused-scope vectors).<br>3. Rebalance Settings UI: move 20 Sky physics/bitmap sliders to Dev Mode + add `"Reset to defaults"` + `notifySettingsSaved("graph")`; expose `autoVisionMaxPages` & `embeddings.scopes.*`; fix `cacheRetention` honesty + scrub `"Pi"`; dim inactive `Search engine` & `fileAccess` rows; fix 5 copy bugs (`your-sky-disable-dialog`, `appearance-advanced-typography`, `embeddings-section`, `embedding-model-change-dialog`, `sky-merge-dialog`); retire `sessionNameSerif` & legacy `agent.graphTools` split; live-update `graph.rendering`. | `src/core/{feature-flags,events,settings-types,settings-resolution,settings-sanitize}.ts`, `src/server/{settings-body,sky-evidence-sync,enquiry,embeddings}.ts`, `app/{layout,knowledge/page}.tsx`, `app/api/{settings/[section],graph/coverage/extract,graph/import}/route.ts`, `components/settings/{graph-section,embeddings-section,embedding-model-change-dialog,your-sky-disable-dialog,agent-section,agent-advanced-drawer,cache-retention-menu,appearance-advanced-typography,appearance-section}.tsx`, `components/sky/{graph-render-advanced,sky-merge-dialog}.tsx` | Coordinate `B↔E-1/2` with Track E (`enquiry.ts`, `embeddings.ts`) |
| **`B-WS2` — Single Navigation, History & Room-Transition FSM (`C05`)** | 1. Add `src/core/room-transition.ts` and move `navigation-pending.tsx` click listener to **bubble phase** (ending 8s lockout).<br>2. Remove cold-SSR `roomCurtain` flash (`use-chat-jobs-and-usage.ts`); retire overlapping `data-lh-route`/`data-lh-wipe`; unify `/curricula` loader label; reset clock in `app/not-found.tsx` & `app/error.tsx`.<br>3. Reconcile `NavigationHistoryProvider` with `window.history.go(delta)`, fix `onPopState` tombstone fallthrough, add `data-nav-scroll-root` + mount-aware scroll restoration across all rooms, handle clean-URL `/knowledge` deselect (`nodeId: null`), route `/chat/new` & `/settings` & deletes via `nav.navigate(..., { replace: true })`, add SSE tombstoning.<br>4. Retire dead `<TeleportReturnChip />` & wire `useNavigationDirtyGuard` into `navigate()` + `stepHistory()`.<br>5. Remove typing-hijack accelerators from `electron/menu.cjs` & add `lh:history-state` IPC sync. | `src/core/room-transition.ts`, `components/{navigation-pending,room-loading-shell,sidebar}.tsx`, `components/platform/{navigation-history,navigation-arrows}.tsx`, `components/room/use-chat-jobs-and-usage.ts`, `components/graph-view.tsx`, `components/new-session.tsx`, `components/settings/settings-route-view.tsx`, `app/{not-found,error,curricula/loading}.tsx`, `app/styles/motion.css`, `electron/{menu,preload,main}.cjs` | Coordinate `B↔A-3`, `B↔G-2` |
| **`B-WS3` — First-Class Home & Draft Launchpad (`C04`)** | 1. Extract `<HomeLaunchpadComposer />` (isolating `topic` keystrokes) + fix Enter-at-rest draft-activity guard + `supportsAttachments` busy guard.<br>2. Add `<DraftAttachmentHost />` wiring `onPreview` (`<AssetFocusStage />`) and `onAnnotate` on Home, `/chat/new`, and `/curricula/new`; fix `DraftShell` dictation ref mirror & `onModelChange`.<br>3. Upgrade Home & `/chat/new` Draw to vector `PluginPendingAttachment` (with Track G `B↔G-1`); fix `opening-prompt.ts` image-only JSON corruption.<br>4. Fix dead production SSE in `HomeGreeting` (`initialNowMs` vs `pinnedNowMs`), live `isFreshWelcome`, 60s visibility clock ticker, `SettingsRouteView` `initialCurricula`.<br>5. Fix `AmbientSkyCanvas` Paper `resolvedMode`, skip fetches on fresh welcome/Sky-off, eliminate Sky picker empty flash, replace `MinimalHome` collision on Home with clean non-canvas threshold (moving list mode cleanly to `/knowledge`), replace native `title=` in `SelectedSkyPicks` & `AttachmentTray`. | `app/{page,chat/new/page}.tsx`, `components/home/{home,home-launchpad-composer,home-greeting,minimal-home}.tsx`, `components/platform/{draft-attachment-host,start-curriculum}.ts(x)`, `components/{new-session,opening-prompt,composer-actions,attachment-tray}.ts(x)`, `components/sky/{ambient-sky-canvas,use-sky-data}.ts(x)` | Depends on `B-WS1`, `B-WS2`; coordinate `B↔A-1/2`, `B↔F-1`, `B↔G-1` |
| **`B-WS4` — Left Sidebar Parity, Unified Notebooks & Cycle Dissolution (`C06`)** | 1. Touch parity: `[@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:size-11` on `SessionRow` & `CurriculumSidebarRow`.<br>2. Unified Notebook visibility (`sidebar-physics.ts`) + folder-into-folder DnD (`use-sidebar-dnd.ts`) + `"Return to <Curriculum>"` menu copy.<br>3. Unified `useRailDoors()` across `RoomRail` and `NarrowRoomNav` (bespoke icons + plugin doors + `Home` label scale + `RoomControlsIcon` token).<br>4. Custom theme light/dark pair memory (`useLightSwitch`, `AppearanceProvider`, `AppearanceSection`) + semantic Paper scrim.<br>5. Unify `SIDEBAR_AUTOCLOSE = 960`, unmount closed `<LessonsList>`/`<CurriculaSidebarList>`, fix `WindowedSessionList` `ResizeObserver` scroll-churn bug, virtualize `CurriculaSidebarList`, fix focus-steal timer, remove dead `pr-16` & add `"Search everywhere (Ctrl+K)"` bridge + overflow title `<Hint>`s + remove dead `LessonsKindFilter`.<br>6. Relocate Track B flat root files into `platform/`/`sidebar/`/`home/` (`B↔G-3`). | `src/core/sidebar-physics.ts`, `components/{room-rail,sidebar-panel,sidebar-virtual}.ts(x)`, `components/sidebar/{sidebar-context,room-rail-connected,sessions-sidebar,sidebar-session-row,sidebar-notebook-tree,curricula-sidebar-list,sidebar-dialogs,use-sidebar-data,use-sidebar-dnd}.ts(x)`, `components/settings/appearance.tsx`, `electron/main.cjs` | Depends on `B-WS1`, `B-WS2`; coordinate `B↔A-4`, `B↔D-1`, `B↔E-4`, `B↔G-3` |

---

### 6.2 Automated Verification Matrix (Incl. Cross-Surface Feature-Flag Leak Test Suite)

#### A. Mandatory Cross-Surface Feature-Flag Leak Test Matrix (`tests/b-ws1-feature-flag-leaks.test.ts(x)`)

Every row below MUST execute automatically in `npm test` (zero manual-only promises):

| Flag / Setting | Asserted Off-State Invariant Across Surfaces | Failure Mode Prevented |
|---|---|---|
| `graph.enabled = false` | **Home (`/`):** `AmbientSkyCanvas` unmounted (0 calls to `/api/graph/ambient` & `/api/graph/costs`); `[data-testid="practice-props-chip"]` absent; fresh welcome Sky link absent. | Leaks #1, #6 (`V-C04-06`, `V-C04-10`) |
| `graph.enabled = false` | **`/chat/new`:** `[data-testid="practice-props-chip"]` absent; `?seed=n1` ignored; 0 calls to `/api/graph`. | Leak #2 |
| `graph.enabled = false` | **`RoomRail` & `NarrowRoomNav`:** `[data-testid="rail-knowledge"]` & narrow Sky button absent. | Leak #3 |
| `graph.enabled = false` | **`KeyboardShortcuts`:** Pressing `jump-graph` binding performs 0 navigation; `?` CheatSheet omits `Open Your Sky`. | Leak #4 |
| `graph.enabled = false` | **`/knowledge`:** Renders `[data-testid="sky-paused-state"]`; 0 canvas mount; 0 `/api/graph` fetch; file drop rejected. | Leak #5 |
| `graph.enabled = false` | **`POST /api/graph/coverage/extract` & `POST /api/graph/import`:** Both return HTTP `409` `{ code: "sky_disabled" }` with 0 DB mutations. | Leak #6 |
| `graph.enabled = false` | **`enquiryService.search()` & `GlobalSearchDialog`:** `sky` hits always `[]` even if `targets: ["sky"]` requested; `"Your Sky"` tab hidden in `Ctrl+K`. | Leak #7 |
| `graph.enabled = false` | **`reconcileSkyEvidenceForChat()` & `reconcileSkyEvidenceForUnit()`:** Return `0` and insert `0` rows into `sky_node_evidence`. | Leak #8 |
| `graph.enabled = false` | **`Settings → Your Sky`:** `Sky map` row disabled; `Sky map display` controls `inert`/disabled; `embeddings.scopes.sky` locked off. | Leak #9 |
| `graph.enabled = false` | **`embeddings.rebuild()`:** Embeds `0` `sky_node` rows AND preserves pre-existing saved `sky_node` vectors untouched (while `curricula` & `materials` remain indexable if enabled). | Leak #10, `V-C07-13` |
| `embeddings.scopes.{sky\|curricula\|materials} = false` | **`enquiryService.search()` & `embeddings.rebuild()`:** Disabled scope makes `0` embedding API calls at query time and `0` index writes during rebuild; toggling `embeddings.enabled` OFF→ON preserves saved `scopes` verbatim. | `V-C07-03` |
| `graph.rendering = false` (`graph.enabled = true`) | **Home (`/`):** Renders `HomeGreeting` with 0 `AmbientSkyCanvas`, 0 `KnowledgeSummary` collision, 0 `/api/graph/costs` fetch; **`/knowledge`:** Renders searchable `ChainTableOverlay` list immediately; toggling in Settings updates mounted route live without reload. | `V-C04-07`, `V-C07-06` |
| `agent.tools.research = false` | **`Settings → Teacher`:** `Search engine` row dimmed & trigger disabled. | `V-C07-09` |
| `agent.fileAccess.restricted = false` | **`Settings → Teacher`:** Allowed-folder input, Add, Browse, and Remove buttons disabled/dimmed inside `fieldset`. | `V-C07-09` |
| `general.developerMode = false` | **`Settings → Your Sky`:** 20 force-physics/bitmap sliders hidden (only 2 calm display toggles visible); **`Settings → Teacher`:** Per-role model overrides hidden. | Knob restraint (`§2.3`) |

#### B. Cog Behavioral & Visual Regression Verification Suite

| Cog | Automated Test File(s) | Key Assertions Verified |
|---|---|---|
| **`C04`** | `tests/b-ws3-home-launchpad.test.tsx` | (1) Typing in Home composer does NOT re-render `HomeGreeting` or `AmbientSkyCanvas` (render-count spy = `1`); (2) Enter-at-rest does NOT click `data-pick-back-up` when topic, staged file, busy upload, pending Draw draft, Sky pick, or dictation is active; (3) `opening-prompt.ts` round-trips `{ text: "", images: [...] }` without JSON corruption; (4) `HomeGreeting` responds live to `chats-changed` / `curriculum-changed` even when `initialNowMs` is passed; (5) `AmbientSkyCanvas` passes `resolvedMode: "light"` in Paper mode; (6) Home & `/chat/new` staged images open `<AssetFocusStage />` preview and trigger `onAnnotate`; (7) Home mode switch with pending Draw draft never throws. |
| **`C05`** | `tests/b-ws2-navigation-fsm.test.tsx` | (1) React `onClick={(e) => e.preventDefault()}` on `<a href="/chat/x">` never arms `RoomPendingOverlay` (0ms overlay, never 8s lockout); (2) Cold SSR `/chat/[id]` with `initialMessagesCount: 25` mounts with `roomCurtain === "gone"` (0ms curtain flash); (3) `goBack()`/`goForward()` call `window.history.go(delta)` with 0 duplicate `router.push` entries and restore `scrollTop` after async mount; (4) `onPopState` on tombstoned entry with `fallbackIdx === -1` redirects to `/` instead of rendering deleted route; (5) Back from `/knowledge?focus=n1` to `/knowledge` dispatches `lh:sky-focus-node` `{ nodeId: null }`; (6) `not-found.tsx` and `error.tsx` call `resetRoomTransitionClock()`; (7) `data-lh-route` / `data-lh-wipe` never fire concurrently with `RoomArrivalCurtain`. |
| **`C06`** | `tests/b-ws4-sidebar-notebooks.test.tsx` | (1) `SessionRow` and `CurriculumSidebarRow` `⋯` buttons include `[@media(hover:none)]:opacity-100` and `[@media(pointer:coarse)]:size-11`; (2) Placing a Practice sitting in a Notebook keeps that Notebook visible (muted) and droppable in Lessons; (3) Folder-into-folder DnD dispatches `move { kind: "folder" }` and rejects cycles; (4) `NarrowRoomNav` renders bespoke classroom icons + `sessionRoomDoors` + `pluginDoors`; (5) Rail `Paper ↔ Chalk` toggle preserves custom light/dark theme pair; (6) Closed sidebar unmounts `<LessonsList>` after `240ms` close glide (`0` DOM nodes while closed); (7) `WindowedSessionList` does NOT recreate `ResizeObserver` on `scrollTop` updates (`constructCount === 1` across 50 scroll ticks); (8) Left search 0-hit `"Search everywhere"` opens `GlobalSearchDialog` pre-seeded with `query`. |
| **`C07`** | `tests/b-ws1-settings-honesty.test.tsx` | (1) `GraphRenderAdvancedControls` fires `notifySettingsSaved("graph")` and resets cleanly via `"Reset to defaults"`; (2) `cheap`/`vision` cache retention menu offers only `Auto (Short)` / `Don't request caching` with zero `"Pi"` strings; (3) `autoVisionMaxPages` edits round-trip `0..200` via `PUT /api/settings/agent`; (4) `sessionNameSerif` and legacy `agent.graphTools` dropped cleanly on sanitize; (5) `AppearanceSection` custom theme removal falls back to `"paper"`; (6) Zero occurrences of `"individually"`, `"halation relief"`, `"0 stars indexed"`, or disabled `"Flashcards"` in `SkyMergeDialog`. |

#### C. Live Chromium & Build Gates (Post-Implementation Sign-Off)
1. `npm run typecheck` (plus per-plugin `tsc` per Seam `B↔G-1`), `npm run lint` (`0` errors, `0` warnings, `import/no-restricted-paths` clean), `npm run plugins:check-sdk`, `npm run electron:check-deps`, and full `npm test`.
2. Live headless Chromium verification at `1440×900` (Paper & Chalk), `960×760`, `720×450` (`200%` zoom), `390×844` (coarse touch emulation), and `Reduce motion` (`0` console errors, `CLS = 0.000`, `0` horizontal overflow, `0` stuck overlays).

---

### Projected Track B SOTA Elevation

| Cog | Baseline (`main`) | Projected Post-Hardening | Key Lift Drivers |
|---|---:|---:|---|
| **`C04` — Home Launchpad** | `6.4 / 10` | **`9.1 / 10`** | Isolated zero-fanout composer, first-class preview/annotate/vector-Draw parity, fixed live SSE, Paper-accurate Ambient Sky, non-colliding threshold. |
| **`C05` — Navigation & Loaders** | `5.8 / 10` | **`9.2 / 10`** | Bubble-phase click guard (0ms lockout), single `RoomTransitionFSM` (zero cold-SSR flash & zero double animation), synchronized `window.history.go` + cross-room scroll restore, clean Electron History sync. |
| **`C06` — Left Sidebar & Notebooks** | `6.8 / 10` | **`9.2 / 10`** | Touch-first `44×44px` actions, non-vanishing Unified Notebooks + folder DnD, 100% `NarrowRoomNav` parity, custom theme pair memory, unmounted closed drawers + fixed virtualizer `ResizeObserver`, `Ctrl+K` bridge. |
| **`C07` — Settings & Toggle Integrity** | `5.9 / 10` | **`9.2 / 10`** | Single `FeatureFlagSnapshot` closing all 10 `graph.enabled` leaks + query-time `embeddings.scopes`, honest student vs. Dev Mode knob split, truthful copy & cache controls, automated leak-matrix CI gate. |
| **Track B Mean** | **`6.23 / 10`** | **`9.18 / 10`** | **+2.95 SOTA lift** with **0 new features** and **0 schema migrations**. |
