---
name: Chalk & Sky
description: Warm daylight Paper and quiet evening Chalk desktop personal learning instrument.
colors:
  paper-board: "#f7f4ec"
  paper-surface: "#fdfbf6"
  paper-deep: "#eeebe3"
  paper-ink-text: "#26231e"
  paper-dust: "#5e584e"
  paper-border: "#948a77"
  paper-code: "#7a4e12"
  paper-success: "#2a6f45"
  paper-warning: "#8f5d0f"
  paper-error: "#b3372b"
  chalk-board: "#1d211f"
  chalk-surface: "#242a26"
  chalk-deep: "#151917"
  chalk-text: "#ece8df"
  chalk-dust: "#aba79e"
  chalk-line: "#343936"
  chalk-line-strong: "#6e7771"
  chalk-code: "#e2d3a4"
  chalk-success: "#8fd3a4"
  chalk-warning: "#e7c273"
  chalk-error: "#f08a7e"
  accent-ink-source: "#5b6cf0"
  chalk-ink: "#aabafa"
  map-preset-plum: "#7c5ce6"
  map-preset-teal: "#2a7d96"
typography:
  display:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "2.53rem"
    fontWeight: 600
    lineHeight: 1.18
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.8rem"
    fontWeight: 600
    lineHeight: 1.24
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.325rem"
    fontWeight: 600
    lineHeight: 1.32
  chrome-title:
    fontFamily: "Literata, lh-cmu, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
  chrome-group:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "0.96875rem"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.64
    letterSpacing: "0em"
  student:
    fontFamily: "Google Sans Flex, Google Sans, system-ui, sans-serif"
    fontSize: "1.08rem"
    fontWeight: 400
    lineHeight: 1.56
  ui-label:
    fontFamily: "Google Sans, system-ui, sans-serif"
    fontSize: "0.84375rem"
    fontWeight: 500
    lineHeight: 1.4
  ui-meta:
    fontFamily: "Google Sans, system-ui, sans-serif"
    fontSize: "0.78125rem"
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.944rem"
    fontWeight: 400
    lineHeight: 1.55
  sketch:
    fontFamily: "Shantell Sans, cursive"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.35
rounded:
  sm: "4px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  pill: "9999px"
spacing:
  tight: "9px"
  activity-to-prose: "8px"
  prose: "15.3px"
  aside: "13.5px"
  turn: "27px"
components:
  button-primary:
    backgroundColor: "{colors.accent-ink-source}"
    textColor: "{colors.paper-surface}"
    typography: "{typography.ui-label}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-primary-disabled:
    backgroundColor: "{colors.paper-deep}"
    textColor: "{colors.paper-dust}"
    typography: "{typography.ui-label}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.paper-dust}"
    typography: "{typography.ui-label}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  surface-panel:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.paper-ink-text}"
    rounded: "{rounded.lg}"
    padding: "16px"
  nav-arrow:
    backgroundColor: "transparent"
    textColor: "{colors.paper-dust}"
    rounded: "{rounded.md}"
    size: "28px"
  dialog-frame:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.paper-ink-text}"
    rounded: "{rounded.xl}"
    padding: "20px"
  asset-focus-stage:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.paper-ink-text}"
    rounded: "{rounded.xl}"
    padding: "16px"
---

# Design System: Chalk & Sky

## Overview

**Creative North Star: "The Quiet Study Desk"**

Chalk & Sky is a tactile, daylight-first desktop learning instrument modeled after warm cotton notebook paper and a quiet slate chalkboard at dusk. Every surface recedes behind the learner's thinking: prose owns the center of the room at a calm 65–75ch reading measure, secondary chrome stays upright and hairline-separated, and motion behaves like physical paper and gliding lenses rather than bouncy UI widgets.

The visual system explicitly rejects loud neon dashboards, decorative glassmorphism, arbitrary colored alert banners, stacked card grids, eyebrow kickers above headings, and gamified progress chrome.

**Key Characteristics:**
- Warm Paper default light with full evening Chalk symmetry driven from one 12-color semantic token map (`themeVars`) and theme-invariant prose metrics (`0.00px` Paper ↔ Chalk shift).
- Five distinct typographic voices separating Teacher prose (`Literata`), Learner voice (`Google Sans Flex`), Chrome (`Google Sans`), Code (`JetBrains Mono`), and Hand-drawn Maps (`Shantell Sans`), plus an optional bundled CMU Serif (`lh-cmu`) title face.
- Flat tonal layering (`--board` → `--board-raised` → `--board-deep`) separated by 1px `--line` hairlines; soft ambient shadows reserved strictly for floating popovers, sheets, dialogs, and `<AssetFocusStage />`.
- Single-owner physical contracts for transcript scrolling, docks, sidebars, overlays (`<HostDialog>`, `<HostSheet>`, `<AssetFocusStage />`), dropdowns (`ThinSelect`), exhibits (`<ExhibitStage>`), and hand-drawn maps (`<SketchMap>`).

## Colors

A warm archival neutral ground paired with one restrained indigo ink accent (`--ink`) and muted botanical/clay status inks (`--tick`, `--caution`, `--miss`), plus two optional user-selectable curriculum map presets (Deep Plum and Slate Teal).

### Primary
- **Scholar's Indigo (`--ink`)**: Reserved for the single primary action per view, active focus outlines (`58%` oklab mix), selection washes (`--ink-wash`), caret color, and current-node emphasis. Disabled primary `--ink` buttons step cleanly to `--board-deep` fill with `--dust` ink (`≥4.5:1` contrast in both Paper and Chalk) and drop keyboard `[Enter]` hints.

### Neutral
- **Warm Paper Ground (`--board` / Chalk)**: Full-room reading canvas and default backdrop.
- **Raised Sheet (`--board-raised`)**: Docks, side panels, dialogs, drawers, sidebar `"Start a new X"` buttons (with `--ink`-tinted `+` icon), and interactive controls.
- **Recessed Well (`--board-deep`)**: Subtle inset wells, search inputs, code plates, and map viewport backdrops.
- **Primary Ink (`--chalk`)**: Reading prose, headings, active labels.
- **Chalk Dust (`--dust`)**: Subordinate chrome, timestamps, step headers, inactive arrows.
- **Hairline (`--line` / `--line-strong`)**: Crisp structural dividers, interactive outlines, and disabled `NavigationArrows` (`disabled:opacity-100 disabled:text-[var(--line-strong)]`, `≥3.0:1` contrast in both themes).

### Semantic Status
- **Botanical Tick (`--tick`)**: Verified mastery, solid units, right answers, look-here arrows.
- **Ochre Caution (`--caution`)**: Due-for-revisit cues, partial progress, soft warnings.
- **Terracotta Miss (`--miss`)**: Destructive actions, errors, missed checks, structural gaps.

### Named Rules
**The One Primary Ink Rule.** At most one primary `--ink`-filled button appears per visible region (header, inspector, dialog). Every neighboring action steps down to subtle hairline, raised surface, or ghost treatment so the eye immediately knows the next step.

## Typography

**Display & Teacher Prose Font:** `Literata` (fallback `Georgia, serif`; optional bundled `lh-cmu` CMU Serif for titles)
**Student Voice Font:** `Google Sans Flex` (fallback `Google Sans, system-ui, sans-serif`)
**UI Chrome Font:** `Google Sans` (fallback `system-ui, sans-serif`)
**Code & Telemetry Font:** `JetBrains Mono` (fallback `ui-monospace, monospace`)
**Hand-Drawn Map & Diagram Font:** `Shantell Sans` (fallback `cursive`)

**Character:** Literary warmth meets crisp utility. Serif prose invites sustained reading without fatigue; clean sans chrome never competes with the lesson; sketchy lettering distinguishes spatial maps from authoritative text.

### Hierarchy & Layered Cascade
- **Layered Cascade (`app/styles/typography.css`):** `.lh-*` classroom voices live inside `@layer components` so Tailwind utility overrides compose predictably while KaTeX (`1.04em` inline / `1.12em` display) and Streamdown overrides stay intact.
- **Modular `rem` Ladder & Chrome Hierarchy (`tokens.css`):** `--text-xs` (`0.75rem`) through `--text-3xl` (`2.25rem`) plus explicit chrome scale roles (`--lh-ui-group` `15.5px` `600` `--chalk` > `--lh-ui-body` `13.5px` > `--lh-ui-meta` `12.5px` `--dust` > `--lh-ui-micro` `11.5px`) enforce **`Group-Name > Group-Member`** across Settings and sidebars, while `SettingsDialog` pins `--lh-ui-scale: 1` internally so clicking Reading Size `+`/`−` scales the Specimen without shifting controls under the cursor.
- **Hero / Room Title (`<h1>`):** Every room (`Home`, `Your Sky`, `Curricula`, `Lesson`, `Practice`) renders a semantic `<h1>` (`clamp(22px, 27.4px, 34px)` room titles; `20px` `1.25rem` modal/sidebar panel titles; `1.28×` Literata chapter mastheads shared between folded Folio and Syllabus).
- **Body Prose (`18px` default `--lh-prose-size`, `1.64` leading):** Calibrated Comfortable reading measure **`39×`** (`min(92%, calc(var(--lh-prose-size) * 39))`, ~68–75ch true Latin advance; Focused `36×`, Wide `58×`), with Curricula aside and step-summary copy capped at `max-w-[58ch]`.
- **Unified Icon Stroke:** Standard `--lh-icon-stroke: 1.75` across navigation, toolbar, and custom SVGs.

### Named Rules
**The No-Kicker Rule.** Headings carry their own weight. Never stack uppercase eyebrow/kicker labels above room titles, inspector headings, or modal headers.

## Layout

- **Desktop-First Precision:** Verified with `0px` horizontal overflow and `0px` right-edge header clipping across `1440×900`, `1180×800`, `960×760`, `720×450` (`200%` desktop zoom), and Windows `125%`/`150%` fractional DPI.
- **Unified Sidebar Shell (`SidebarPanel`):** Inline-push at `≥960px` (`≥1180px` for dual-pane), overlay scrim below `960px`, unified `--lh-ease-glide` (`300ms` open / `240ms` close) across inline and overlay modes; closed sidebars collapse cleanly to `0px` with zero border overhang or `.lh-drag` leakage.
- **Bolted Composer Instrument Order:** Every composer and dock shares Row 2 **`[Left Slot] <flex-1 spacer> [Mic ← expands left] [Attach] [Draw] [Send]`**, so starting dictation expands the mic capsule leftward into empty space with `0.00px` horizontal drift on `[Attach]`, `[Draw]`, and `[Send]`.
- **Predictable Dock Contract (`Q4`):** Zero auto-expanding docks and zero special-case exhibit/dock geometry overrides; `<ExhibitStage />` keeps one deterministic zero-CLS height band and active Checks obey one uniform arrival/tuck flow (`resolveActiveDockArrival`).
- **Sticky Board Header Veil (`<TopBar board bottomFade />`):** A `24px` pointer-events-none gradient fade (`from-[var(--board)] via-[var(--board)]/75 to-transparent`) sits beneath sticky room headers so scrolled prose dissolves gently instead of clipping mid-letter.
- **Global Header Spine (`<AppNavigationBar>`):** Left-anchored `[SidebarToggle · ← → NavigationArrows]` mounted once in `AppShell` with context-aware `"Back to <Title>"` / `"Forward to <Title>"` tooltips.

## Elevation & Depth

Chalk & Sky is **flat and tonally layered by default**. Structural regions sit flush on `--board` and `--board-raised` separated by `1px solid var(--line)` hairlines (and nested exhibits inside Practice `<Patch>` cards step down cleanly to `--board` with concentric `10px` radius). Ambient elevation shadows appear strictly on portaled floating layers (`<HostDialog>`, `<AssetFocusStage />`, `<HostSheet>`, `ThinSelect` popups, Citation Peeks, `<SideThreadPopover>`).

### Named Rules
**The Portal, WCO & No-Drag Rule.** Every modal (`<HostDialog>`), maximized exhibit (`<AssetFocusStage />`), full-viewport surface (Draw on Home via `--lh-surface-wco-top`), and floating popover portals to `document.body`, registers with `InteractionLayers`, carries `lh-no-drag`, clears Electron 44's top-right `138×36px` `titleBarOverlay` (`--lh-focus-stage-top`), and keeps `.lh-drag` strictly confined to the empty middle `RoomRail` spacer and non-interactive `<TopBar>` spine.

## Shapes

- **Controls & Inputs:** Gently curved (`8px` `--radius`) rectangles with `cursor-pointer` on all enabled buttons (`disabled:cursor-default`).
- **Containers, Docks, Sheets & Focus Stage:** Soft corners (`12px–16px`), never pill-bloat on large panels; concentric `10px` inner radius for exhibits inside `14px` `<Patch>` containers.
- **Status Chips & Segmented Pills:** Full pill (`9999px`) reserved strictly for compact inline chips (`SkySyncPill`, mode/filter pills, side-note entry pills with `min-h-7` desktop hit target).
- **Hand-Drawn Maps (`<SketchMap>`):** Rough/organic double-stroke outlines, curved Bezier connectors, and `group-focus-visible` ink halos using semantic Paper/Chalk tokens and `--font-sketch`.

## Components

### `<AssetFocusStage />` (Unified Maximized Asset Frame)
- Centered, viewport-clamped, Electron-WCO-safe (`top: var(--lh-focus-stage-top)`) modal frame in `components/platform/asset-focus-stage.tsx` replacing retired `<HostSheet variant="drawer-right">` and `SessionPanZoomOverlay` for all 9 exhibit/asset types (`Figure / SVG`, `Image`, `SubmittedImages`, `Mermaid`, `TikZ`, `SMILES`, `ABC`, `Interactive Demo`, and `PlanPopup`).
- **Header:** Left title + caption (`ClassroomText`) and canonical right capability bar **`[Plate Toggle? · Copy Source? · Download? · Close ×]`**; HTML demos default dark-adapted in evening Chalk mode with 1-click toggle.
- **Motion:** Lockstep backdrop + stage arrival (`300ms` `--lh-ease-arrive`) and faster exit (`180ms` `--lh-ease-exit`), degrading to `120ms linear` opacity-only crossfades under OS and in-app Reduce Motion.

### Unified Zoom Capsule (`[ − | 100% | + ]`)
- Shared calm bottom-right floating capsule + `0` (fit/reset), `+`/`=`, `-` keyboard shortcuts across `<AssetFocusStage mode="pan-zoom" />`, **Your Sky** (which intentionally omits a permanent canvas legend), and **Drawing Pad**. Your Sky glides smoothly via exponential rAF camera fit in normal mode and snaps instantaneously (`0ms`) under OS or in-app Reduce Motion.

### Citation Peek Triad
- In-place portaled previews (`InteractionLayers` z-order): `<SkyReferencePeek />` (`[sky:]`), `<SourceReferencePeek />` (`[source:]`), and `<ChatReferencePeek />` (`[chat:]`, jumping cleanly to Curricula `Discuss` with zero reload when already on that curriculum).

### Tooltips (`<Hint>` & Root `<TooltipProvider>`)
- Single root `<TooltipProvider>` in `AppShell` with keyboard-only `:focus-visible` activation, unconditional pending-timer cancellation on pointer down, and instant dismissal on `window.blur`, `visibilitychange`, `pointercancel`, and route changes. Zero native `title=` attributes on interactive tooltip triggers.

### Unified Controls, CRUD & 8-Tab Settings IA
- **Dialogs & Menus:** All 5 delete dialogs share `HostDialog frame={ClassroomDialogCard}` (reserved impact height, `size-4` checkboxes, inline retry error); all menus use `<MenuShell>` + `<ContextMenuItem>` (`role="menuitem"`); inline renames share `<InlineRenameInput>`.
- **Pickers & Materials:** Hardened `ThinSelect` (`matchAnchorWidth`, zero raw `<select>`), shared `<ModelSlotPicker />` (Model + Thinking + Reset), native Electron `<PathPickerControl />`, and shared `<MaterialsPopover />` across Curricula and standalone Lessons/Practice.
- **Settings IA:** 8 top-level tabs grouped 4 + 4 (`Classroom`: Appearance, Teacher, Curricula, Your Sky; `System`: Rooms & Extensions, Providers, Keyboard, General) with Labs/Community gated behind Developer Mode and active-first masked Providers rows.

### Core Plugins (`coding-questions`, `drawing-pad`, `rich-code-blocks`)
- All 3 in-scope core plugins consume semantic Paper/Chalk tokens (`≥4.5:1` contrast), `MOTION_CONTRACT`, OS + in-app `Reduce motion`, and host overlays (`<ExhibitStage />`, `<AssetFocusStage />`, `data-full-viewport-surface="true"` WCO drop on Draw on Home). Labs plugins (`competitive-arena`, `flashcards`) remain opt-in outside the core desktop certification scope.

## Do's and Don'ts

### Do:
- **Do** use semantic CSS variables (`--board`, `--board-raised`, `--board-deep`, `--chalk`, `--dust`, `--line`, `--line-strong`, `--ink`, `--tick`, `--caution`, `--miss`) across all native UI, `<SketchMap>`, and core plugins.
- **Do** reuse `<HostDialog>`, `<AssetFocusStage />`, `<HostSheet>`, `ThinSelect`, `<ModelSlotPicker />`, `<MaterialsPopover />`, `<StableLabel>`, `<Hint>`, `<DisclosureMotion />`, and `NavigationHistoryProvider` instead of creating feature-local equivalents.
- **Do** honor `MOTION_CONTRACT` (`arrive: cubic-bezier(0.16, 1, 0.3, 1)`, `glide: cubic-bezier(0.38, 0, 0.22, 1)`, `exit: cubic-bezier(0.2, 0.8, 0.2, 1)`) and dual OS + in-app `Reduce motion` (`html[data-lh-reduced-motion="true"]`).
- **Do** preserve `0.00px` shift on theme toggle, MCQ confidence rail, sidebar CTA/counts, Settings Reading Size, active `BoardActivityRow`, Curricula `[Path | Discuss]` toggle, and expanding Mic dictation.

### Don't:
- **Don't** render raw HTML `<select>` elements, hand-rolled `fixed inset-0` modals, `<HostSheet variant="drawer-right">`, or retired `SessionPanZoomOverlay`.
- **Don't** put `--pele-*` tokens on `<SketchMap>` or import `dagre-d3-es` / `d3-zoom` into `components/curricula/**` or outside lazy dynamic imports.
- **Don't** add eyebrow kickers above headings, hard offset shadows, decorative blurs, permanent `will-change` layers at rest, or XP/streak gamification chrome.
- **Don't** nest interactive elements (e.g. `<a>` inside `<button>`) or emit native `title=` tooltips alongside `<Hint>`.
