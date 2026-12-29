# Chalk & Sky — Beta-1 Bottom-Up SOTA Solution: Track A (Visual Craft, Content Rendering & Input Instruments)

**Document Role:** Independent Principal Solution Architect Specification — Track A (`C01`, `C02`, `C03`)  
**Date:** 2026-12-29  
**Baseline Anchor:** Standalone `chalk-and-sky` repository (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Owned Cogs:**
- **`C01`** — Visual Calm, Theme Engine & Design System (`Ink, Chalk & Paper`)
- **`C02`** — Universal Content Rendering Engine (Markdown, LaTeX, Code & Exhibits)
- **`C03`** — Input Surfaces, Voice Mic, Keyboard & Focus Layers

**Master Back-Links:**
- Master Forensic Rumination & Accountability Brief: [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md)
- Solution Architect Prompts & Concurrency Topology: [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md)
- Code Quality Baseline: [`code-quality-analysis.md`](./code-quality-analysis.md)
- Product & Design Canon: [`PRODUCT.md`](../../PRODUCT.md) · [`DESIGN.md`](../../DESIGN.md) · [`docs/vision.md`](../vision.md) · [`docs/architecture.md`](../architecture.md)

**Verification & Constraint Status:**
- **Read-Only Empirical Verification:** 100% of `file:line` claims across `C01–C03` were independently verified directly against source files on `main` (`v1.0.0-beta`). **Zero** application files, tests, styles, configs, scripts, `smoke-data/`, or shared rumination indices were modified.
- **Beta-1 Feature Freeze:** Strictly honored. Zero net-new features; `flashcards` and `competitive-arena` remain benched.

---

## 1. Independent Empirical Verification Ledger

Every finding reported for `C01–C03` in [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) §3 was audited line-by-line against the repository root. This ledger records exact confirmations, line-number/mechanism corrections, and **11 newly discovered defects** missed by the initial rumination.

| ID | Cog | Classification | Finding & Verified `file:line` Evidence | Architectural Significance |
|---|---|---|---|---|
| **A-01** | `C01` | **Confirmed + Expanded** | **Native HTML `title=` leaks exceed 20 sites (33+ real DOM `title=` occurrences verified):** `composer-actions.tsx:82` (raw LaTeX `pick.statement`), `attachment-tray.tsx:134,164,177,220`, `session-find.tsx:266,270,274`, `room/plugin-workbench-surface.tsx:479,531,543,566`, `room/chat-header.tsx:260` (on rename `<input>`), `activity-dock.tsx:462,543,562,583`, `citation-chip.tsx:81` (raw `citation.text` LaTeX!), `file-path-chip.tsx:45,61`, `sky/chain-table-row.tsx:225,267`, `sky/sky-import-panel.tsx:217,345,446`, `artifacts/demo-card.tsx:463`, `settings/custom-endpoint-editor.tsx:477`, `settings/model-menu.tsx:100`, `md-blocks.tsx:597` (disabled ref pill), `malformed-question.tsx:17`, `queued-steers.tsx:28` (raw `s.text` LaTeX!), `source-folder-tree.tsx:93`, **plus missed:** `session-controls-popover.tsx:254` (`SideWorkPill` `title={leadCopy.title}`), `question-preview.tsx:92`, `plugin-ui-host.tsx:256` (pass-through `title={props.title}` onto `<Button>`). *(Note: `<iframe title=...>` at `asset-focus-stage.tsx:662` and React component `title=` props are valid non-tooltip usages.)* | Unstyled OS tooltips clash with Quiet Study Desk, leak raw TeX (`$...$`), and violate `DESIGN.md` ("Zero native `title=` attributes on interactive tooltip triggers"). |
| **A-02** | `C01` | **Newly Discovered Defect (P1 — Systemic)** | **EVERY `kind: "popup"` layer paints OVER `<Hint>` tooltips — not just `SideThreadPopover`!** `components/ui/tooltip.tsx:359` hardcodes `z-50` (`z-index: 50`) and portals via `controller.getPortalContainer()` (`:383`). In `components/interaction-layers.tsx:348-358`, `getPortalContainer` ONLY returns an owner's `portalRef` for `kind === "modal"` or `kind === "view"` — **never `kind === "popup"`**. Every `popup` (`SkyReferencePeek:206`, `ChatReferencePeek:254`, `SourceReferencePeek:211`, `SessionControlsPopover:544`, `SideWorkPill:277`, `SkySyncPill:263`, `MenuShell:306`, `GraphFolderFilter:149`, `AttachFilesButton:80`) renders at `zIndex: INTERACTION_LAYER_Z_BASE + order` (`101+`) while `<Hint>` inside them portals to `document.body` at **`z-50` (`50 < 101`)**. Verified live example: `<Hint label="Previous idea">` at `sky-reference-peek.tsx:222` paints behind `SkyReferencePeek` (`zIndex: 101`). | Fixing only `SideThreadPopover` would leave tooltip z-index inversions broken across 10+ popovers. Requires a real unified elevation contract in `InteractionLayers` + `TooltipContent`. |
| **A-03** | `C01` | **Corrected (`file:line`) + Expanded** | **`SideThreadPopover` (`side-thread.tsx:549`, not `:548`) AND `AttachFilesButton` (`attach-files-button.tsx:285`) hardcode `zIndex: 60`:** `SideThreadPopover` never calls `useInteractionLayer` and lacks `portalRef`/`<InteractionLayerOwner>`. `AttachFilesButton` registers an `InteractionLayer` inside `AttachmentPopup` (`:72`) which overrides `zIndex` via `cloneElement` (`:80`), leaving dead `zIndex: 60` at `:285`. Furthermore, `SkyReferencePeek`, `ChatReferencePeek`, and `SourceReferencePeek` omit `<InteractionLayerOwner value={layer.id}>` around their portaled cards (`sky-reference-peek.tsx:199`, `chat-reference-peek.tsx:247`, `source-reference-peek.tsx:204`), breaking descendant ownership tracking. | Unregistered floating layers break Escape layering, shortcut eligibility, and tooltip stacking. |
| **A-04** | `C01` | **Confirmed + Clarified** | **`AssetFocusStage` & `GlobalSearchDialog` overlay drift:** `AssetFocusStage` (`components/platform/asset-focus-stage.tsx:436-467`) hand-rolls its own `createPortal` + `RemoveScroll` + `FocusScope` + `hideOthers` + `fixed inset-0` backdrop with `kind: "view"` (`:203`) instead of `"modal"` (so `controller.getActiveModal()` returns `null` while `AssetFocusStage` is open!). `GlobalSearchDialog` (`components/platform/global-search-dialog.tsx:50`) uses `HostDialog` but overrides `backdropProps.className` with hardcoded `z-[60]` (redundant inside `HostDialog`'s `isolation: isolate` wrapper at `host-dialog.tsx:182` and divergent from `HOST_DIALOG_BACKDROP_CLASS`). | Fragmented modal infrastructure risks divergent focus-trap, `aria-modal`, WCO clearance, and shortcut-gating behavior. |
| **A-05** | `C01` | **Corrected (`file:line`) + Expanded** | **Missing `cursor-pointer` on raw `<button>` elements is broader than listed:** Confirmed on `side-thread.tsx:346,371`, `activity-dock.tsx:533,557`, `citation-chip.tsx:76,92`, `tree-presentation.tsx:52` *(not `:54`)*, `custom-endpoint-editor.tsx:551`. **Also missed:** `custom-endpoint-editor.tsx:66,566`, `session-find.tsx:266,270,274`, `settings/model-menu.tsx:136,227,341,357,374,394`, `plugin-chrome.tsx:134,149,150,273` (`ActionButton`, `TOP_BUTTON`, `SIDEBAR_BUTTON`, overflow ellipsis), `plugin-surface-shell.tsx:114`, `plugin-ui-host.tsx:459,514`. Tailwind v4 Preflight resets `<button>` to `cursor: default` and `tokens.css` defines no base pointer rule. | Whack-a-mole per-file `cursor-pointer` patching fails at scale. A single `@layer base` pointer rule for enabled buttons eliminates the entire defect class permanently. |
| **A-06** | `C01` | **Corrected (`file:line` & Constraint)** | **Default theme constant & CSS fallback drift:** `FACTORY_SETTINGS.appearance.theme = "paper"` (`src/core/settings-types.ts:261`), while `DEFAULT_THEME_ID = "default"` (Chalk) is at `src/core/themes.ts:81` *(not `:76`)*, and `app/styles/tokens.css:40-169` *(not `:35`)* declares Chalk dark literals on `:root, .dark`. **Critical constraint uncovered:** `tests/themes.test.ts:103` explicitly asserts `:root, .dark` equals `themeVars(DEFAULT_THEME.colors, "dark")`, and existing user `settings.json` files with `"theme": "default"` rely on `"default"` resolving to Chalk (`themes.ts:153`). | Must NOT break `"theme": "default"` → Chalk persistence! Separate `:root` (Paper light defaults) from `.dark` (Chalk dark literals) and distinguish `FACTORY_THEME_ID = "paper"` from `LEGACY_DARK_THEME_ID = "default"`. |
| **A-07** | `C01` | **Corrected (`file:line`) + Nuanced** | **Bespoke SVG stroke variance:** Verified `tokens.css:307-311` *(not `:278-281`)* pins `svg.lucide { stroke-width: var(--lh-icon-stroke, 1.75); }`; all 6 `room-rail.tsx` bespoke icons (`:70,91,114,135,145,155`) and `invert-disc.tsx:13` use `1.75`. Verified deviations: `lh-mark.tsx:12` (`1.55`), `teacher-mark.tsx:119` (`plan-established` checkmark `1.8`, while hand-drawn chalk marks at `:76,133,167,178` intentionally use `1.8–2.4` organic chalk strokes), and `confidence-rail.tsx:105,124,145,167` (`1.7 / 2.5 / 1.5 / 2.2` — intentionally hand-drawn chalk track/ink sweep/ticks/ring). | Distinguish **UI Chrome Icons** (strict `1.75` via `var(--lh-icon-stroke, 1.75)`) from **Hand-Drawn Chalk Marks / Diagrams** (`TeacherMark`, `ChalkConfidenceScale`, `SketchMap`, `FolioConnectors`), which intentionally vary stroke weight like physical chalk. Only `lh-mark.tsx:12` (`1.55 → 1.75`) and `teacher-mark.tsx:119` (`1.8 → 1.75`) are genuine UI icon drift. |
| **A-08** | `C02` | **Corrected (`file:line`)** | **Student `--ink` broken on `**bold**` and `*italic*`:** Confirmed. `components/inline-math-text.tsx:188-212` *(not `:169-214`)* sets inline `style={{ color: "var(--lh-ink-strong, inherit)" }}` and `style={{ color: "var(--lh-ink-italic, inherit)" }}`. Inline styles outrank `app/styles/typography.css:222-228` *(not `:202-207`)* (`.lh-student :where(strong, b, em, i) { color: inherit; }`), snapping bold/italic words in `chat-transcript.tsx:305` *(not `:314`)*, `thinking-block.tsx:107` *(not `:105`)*, and `answered-card.tsx:430` *(not `:424`)* back to Teacher `--chalk`! | Breaks Chalk & Sky's signature Student `--ink` voice law (`docs/vision.md` §2.5). |
| **A-09** | `C02` | **Confirmed + Newly Discovered Root Cause** | **Code-vs-math precedence bug & existing unused parser (`src/core/content-reader.ts`):** Confirmed `inline-math-text.tsx:267` *(not `:264`)* calls `splitInlineMath(text)` BEFORE backtick code parsing, mangling `` `$foo + $bar` `` into KaTeX. **Newly Discovered:** (1) `src/core/content-reader.ts:103` ALREADY implements `readContentSpans(text)` backed by `fromMarkdown` + `micromark-extension-math` with exact CommonMark code-before-math precedence, yet `inline-math-text.tsx` ignores it! (2) `unwrapBacktickedMath()` in `src/core/math-delims.ts:163` blindly strips single backticks around ANY `` `$...$` `` outside fences — corrupting literal inline code like `` `$x$` `` or `` `$10 to $20` `` into math! (3) Splitting math before inline Markdown in `InlineRichText` also breaks **`**bold $x > 0$**`** (emitting literal `**` around math). | Eliminating the hand-rolled regex splitter in favor of `fromMarkdown` + `micromark-extension-math` (same AST family as Streamdown) fixes all three bugs structurally. |
| **A-10** | `C02` | **Confirmed (`file:line`)** | **Main-board vs. Side-Chat learner rendering split:** Main-board `PathText` (`file-path-chip.tsx:83-98`) checks `hasBlockMarkdown(part.text)` (`inline-math-text.tsx:62-64`), which ONLY detects fences (` ``` `), `$$`, and `\[` — dropping bullet lists (`- `), numbered lists (`1. `), headings (`# `), blockquotes (`> `), and tables in student messages to raw unformatted text! Meanwhile `SideThreadBody` (`side-thread.tsx:336`) renders full `<ClassroomText mode="static">` (block Streamdown) **bypassing `PathText`**, losing `FilePathChip`, `AttachedFilePill`, and `CitationChip` rendering! | Second-class rendering asymmetry between Main Board and Side-Chat learner turns. |
| **A-11** | `C02` | **Corrected (`file:line`)** | **Inline-code & KaTeX scale divergence + `variant="inline"` citation stripping:** Verified `inline-math-text.tsx:155` renders inline `<code>` at `text-[0.88em]` borderless with inline styles vs. Streamdown `typography.css:300-330` *(not `:281-294`)* (`var(--lh-code-inline-scale, 0.86em)` + hairline border + subtle recessed tint). Verified `inline-math-text.tsx:281` *(not `:277`)* overrides KaTeX to `[&_.katex]:text-[0.95em]` vs. `typography.css:277-280` *(not `:256`)* (`var(--lh-math-inline-scale, 1.04em)`). Verified `classroom-text.tsx:95` calls `compactReferenceMarkers()` on `variant="inline"`, stripping `[sky:]`/`[chat:]`/`[source:]` markers completely instead of optionally rendering chips. | Visually jarring scale jumps between inline surfaces and block prose. |
| **A-12** | `C02` | **Corrected (`file:line`)** | **Sky panel vs. Peek inline/block & `--lh-ink-code` drift:** Verified `sky-idea-panel.tsx:64-65` (`PROSE_CODE_CLASS`, applied at `:255` and `:402`, *not `:414`*) and `chain-table-row.tsx:322` *(not `:334`)* force `[&_[data-streamdown=inline-code]]:[color:inherit]`, stripping amber `--lh-ink-code` syntax color. Verified `sky-reference-peek.tsx:266` *(not `:267`)*, `graph-context-card.tsx:43`, and `chat-reference-peek.tsx:310` *(not `:308`)* render multi-line statements/excerpts via `variant="inline"`, breaking lists/fences/display math — whereas `sky-idea-panel.tsx:399` and `source-reference-peek.tsx:270` use block mode. | Identical proposition statements render inconsistently across Sky Panel, Chain Table, Context Card, and Citation Peeks. |
| **A-13** | `C02` | **Confirmed (`file:line`)** | **`variant="static-block"` drops plugin code blocks:** `classroom-text.tsx:107-116` renders `<HostMarkdown text={text} />` whose default `allowPluginCodeBlocks = false` (`host-markdown.tsx:56`) causes `md-blocks.tsx:275` (`displayOnly && !allowPluginCodeBlocks`) to fall back to raw code blocks in `SourceReferencePeek` (`source-reference-peek.tsx:270`) and dismissed `PluginQuestionPart` (`plugin-question-part.tsx:113`), unlike `plugin-ui-host.tsx:276,282` (`allowPluginCodeBlocks` true). | TikZ/SMILES/ABC excerpts in Study Material Peeks and dismissed plugin questions degrade to raw source code. |
| **A-14** | `C02` | **Confirmed (`file:line`)** | **Global Search `<mark>` highlight cancellation on `_` (`snake_case`):** `global-search-results.tsx:68-73` checks `hasInlineFormatting(seg.value)` (`inline-math-text.tsx:47-55`, which matches ANY `_`, `*`, `` ` ``, `~~`, or `](`). Any snippet containing `sky_node_evidence` or `max_tokens` bypasses `splitHighlightSegments` and silently drops **all** `<mark>` highlights for the entire segment! | Breaks code/identifier search highlighting across Materials, Lessons, and Sky. |
| **A-15** | `C02` | **Corrected (`file:line`)** | **Hidden fenced code block language headers:** Confirmed at `app/styles/typography.css:330-332` *(not `:302`)*: `[data-streamdown="code-block-header"] { display: none; }`. | Learners studying multi-language coding/math lessons lose quiet language cues (`python`, `sql`, `ts`) on every fenced code block. |
| **A-16** | `C02` | **Newly Discovered Defect** | **Third Markdown dialect in `AnsweredCard` (`answered-card.tsx:24-35`):** `InlineMd` mounts full block `<ClassroomText>` (`Streamdown`) forced inline via `[&>*]:inline` for Fold summaries and option rows, diverging from `variant="inline"` and paying full Streamdown mount cost per option row! | Consolidating `variant="inline"` onto the unified single-AST inline renderer retires this hack cleanly. |
| **A-17** | `C02` | **Confirmed (Near-SOTA w/ 2 Polish Seams)** | **`<ExhibitStage>`, `<AssetFocusStage>`, `useSmoothStream` audit:** Core architecture is strong (`0.00px` band locks, 38ms phrase pour, 650ms holdback timeout, `StableStreamdownBlock` zero-remount). **2 subtle seams discovered:** (1) `use-smooth-stream.ts:104-119` `snapSafeRevealIndex` does not ignore `$` inside inline backticks (e.g., `` `$foo` `` triggers a spurious 650ms holdback stall while streaming!). (2) `asset-focus-stage.tsx:315-326` maps ALL `wheel` events to zoom (no trackpad 2-finger pan vs. pinch `ctrlKey` distinction, matching Sky's wheel issue). | Clean, low-risk polish items elevating `C02` exhibits/streaming from near-SOTA to true 9.2+ SOTA. |
| **A-18** | `C03` | **Corrected (`file:line`)** | **False `"Mod+K model · Shift+Tab thinking"` tooltip app-wide:** Confirmed at `components/session-controls-popover.tsx:430-435` *(not `:427-432`)* and `:691`. Hardcodes `formatBinding("mod+k")` (which is Global Search!) and `Shift+Tab` (which is reserved browser reverse-Tab!) while both `open-model-picker` and `cycle-thinking` default to `""` (`src/core/keyboard.ts:77-78`). | Direct broken cheque on every model selector in Home, Lessons, Practice, and Curricula. |
| **A-19** | `C03` | **Confirmed (`file:line`)** | **Electron OS Menu hijacks typing keys & ignores user rebinds:** `electron/menu.cjs:45-55` registers native `accelerator: isMac ? "Command+[" : "Alt+Left"` and `"Command+]"` / `"Alt+Right"` firing `win.webContents.send("lh:navigate", direction)` directly into `navigation-history.tsx:417-420`, preempting renderer `keydown` (breaking `Alt+Left/Right` word-jumping in Windows/Linux inputs and `Cmd+[/]` editor indentation on macOS) and bypassing Settings → Keyboard rebinds. | Classic Electron desktop input-hijack bug; breaks calm non-Vim typing ergonomics. |
| **A-20** | `C03` | **Confirmed + Expanded** | **Modal/dialog scope leak on global shortcuts & `?` missing `preventDefault`:** Confirmed at `components/keyboard-shortcuts.tsx:121-175`: ONLY `toggle-dictation` (`:173`) checks `isInteractionScopeEligible(document.body, controller)`. Pressing `?`, `Mod+B`, `Mod+K`, `Mod+,`, `Alt+Left/Right`, `Mod+F`, `new-session`, or `jump-graph` fires while a `HostDialog` or `AssetFocusStage` is open! Confirmed `?` (`:156-158`) omits `e.preventDefault()`. **Newly Discovered:** `:107-109` unconditionally maps `mod+[` / `mod+]` to `navigate-back`/`navigate-forward` even when the user explicitly **cleared** those bindings in Settings! | Shortcuts bleed behind modals and defy user explicit Clear actions. |
| **A-21** | `C03` | **Confirmed + Expanded** | **Silent overwrite on core shortcut rebinds (plus core-vs-plugin blind spot):** Confirmed at `components/settings/keyboard-section.tsx:119-138`: rebinding a core action to an already-bound core key calls `saveOverrides(next)` with zero conflict check, silently stealing the earlier core action's binding (and `effectiveKeymap()` at `keyboard.ts:163-177` silently drops the earlier entry in `Map.set`). It also does NOT warn when a core rebind collides with an active plugin shortcut. | Violates basic desktop keymap hygiene; plugin rebinds already enforce conflict checks (`resolvePluginShortcuts`), creating a glaring inconsistency. |
| **A-22** | `C03` | **Confirmed (`file:line`)** | **10 everyday non-Vim shortcuts trapped behind Developer Mode:** `components/settings/keyboard-section.tsx:227` hides all actions with `a.binding === ""` unless `devMode === true` — trapping `toggle-dictation`, `open-model-picker`, `cycle-thinking`, `toggle-companion`, `sessions-search`, `jump-graph`, `new-session`, `rename-session`, `toggle-user-thinking`, and `toggle-question-thread` behind Developer Mode. | Ordinary learners wanting a Dictate or New Lesson keybind shouldn't have to turn on Developer Mode telemetry on the learning canvas! |
| **A-23** | `C03` | **Confirmed (`file:line`)** | **`?` CheatSheet omits 4 user-bindable actions & hardcodes Drawing Pad:** `keyboard-shortcuts.tsx:192-212` omits `toggle-companion`, `sessions-search`, `rename-session`, and `toggle-user-thinking` even when bound; `:219-230` hardcodes Drawing Pad (`R`, `G`, `0`) inside host code instead of reading plugin-contributed shortcut descriptors. | Violates single-source-of-truth registry and domain-agnostic Plugin SDK v1 (`docs/vision.md` §4 Initiative 22). |
| **A-24** | `C03` | **Corrected (`file:line`) + Newly Discovered Impact** | **`IS_MAC` SSR hydration mismatch:** `src/core/keyboard.ts:253-258` *(not `:266`)* evaluates `IS_MAC`, `MOD_GLYPH`, `ALT_GLYPH`, `SHIFT_GLYPH` once at module import (`Ctrl+` on Node SSR vs `⌘` on macOS browser). Every SSR-rendered caller of `formatBinding()` (`sessions-sidebar.tsx:389`, `keyboard-section.tsx:188`, `hint.tsx:40`) risks hydration mismatch on macOS. | Must format platform glyphs hydration-safely (defaulting SSR to neutral/post-mount resolved platform via a shared `usePlatform()` hook or `<html data-lh-platform>` SSR boot signal). |
| **A-25** | `C03` | **Newly Discovered Defect** | **`<Hint>` NEVER re-renders when user rebinds shortcuts (`lh:keymap-changed`):** `components/ui/hint.tsx:47-61` computes `hintText(label, action, binding)` during render without subscribing to `KEYMAP_CHANGED_EVENT` (`useKeymapRevision()`). Rebinding `Mod+B`, `Mod+K`, or `toggle-dictation` leaves every mounted tooltip showing stale key labels until page reload! | Directly contradicts `hint.tsx:14` comment ("a user rebind in Settings → Keyboard changes the suffix live"). |
| **A-26** | `C03` | **Confirmed + Expanded** | **`useEnterSubmits` bare-`Enter` surprises + misses non-`<button>` interactive elements:** `components/enter-submits.ts:27-50` fires on bare `Enter` whenever focus isn't in a typing element or `buttonKeepsNativeEnter(button)`. **Newly Discovered:** `:43` checks `target?.tagName === "BUTTON"` ONLY — completely ignoring `<a href>`, `<summary>`, `[role="button"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="link"]`! Tabbing to a link/citation/disclosure and pressing `Enter` while a dock is armed hijacks `Enter` to submit the dock! Furthermore, `isTypingSurface` (`keyboard.ts:244-250`) treats `<input type="checkbox">` / `radio` / `range` identically to text inputs. | Dangerous keyboard trap for both pointer users (clicking static prose then pressing Enter) and keyboard-only WCAG users activating links/disclosures. |
| **A-27** | `C03` | **Confirmed (`file:line`)** | **`VoiceMicControl` `size-9` vs. `size-10` neighbor mismatch:** `components/platform/voice-mic-control.tsx:419` renders idle default mic button at `size-9` (`36×36px`) and active capsule at `h-9` (`36px`, `:381`), sitting directly beside `size-10` (`40×40px`) `AttachFilesButton` (`attach-files-button.tsx:274`), `PluginInputInstruments` (`plugin-chrome.tsx:107`), and `StudentSendButton` (`student-send-button.tsx:54`). | Visible 4px vertical step mismatch in Row 2 of every Composer across Home, `/chat/new`, Lessons, Practice, and Curricula. |
| **A-28** | `C03` | **Corrected (`file:line`)** | **Dead comments & guards:** `keyboard-shortcuts.tsx:7` *(not `:11`)* still reads `"Tab is DEAD"` (contradicting `keyboard.ts:12` native Tab traversal); `:117` keeps dead `(e.key === "Tab" && e.shiftKey)` guard despite `isReservedCoreShortcutBinding("shift+tab") === true`. | Misleading engineering comments invite future regressions. |

---

## 2. Explicit Cheque & Accountability Resolution Table

Every Accountability Question and broken cheque under `C01–C03` in [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) §3 and §8 is resolved below with an explicit disposition.

| # | Cog & Ref | Broken Cheque / Accountability Question | Disposition | Decision & Concrete Resolution |
|---|---|---|---|---|
| **1** | `C01` Q1 | *How will you guarantee zero z-index inversions between floating popovers, `HostDialog`, `AssetFocusStage`, `<Hint>`, and Electron WCO across all viewport sizes and zoom levels?* | **Harden to SOTA** | Replace scattered `z-50` / `zIndex: 60` / `z-[60]` with a **Single Elevation & Portal Contract** in `src/core/z-layers.ts` + `InteractionLayers`: (a) `TooltipContent` computes its `zIndex` dynamically above the topmost active `InteractionLayer` (`INTERACTION_LAYER_Z_BASE + topOrder + 50`, or portals into the active layer's `portalRef`); (b) extend `InteractionLayers` so `kind: "popup"` AND `SideThreadPopover` (`kind: "floating"` / `"popup"` with non-modal pass-through) register cleanly and participate in the same integer order; (c) promote `AssetFocusStage` to `kind: "modal"` (or unify its shell with `HostDialog` `layout="stage"` variant) and remove `GlobalSearchDialog`'s `z-[60]` override; (d) enforce `--lh-focus-stage-top` / `--lh-wco-right` WCO clearance on every top-anchored overlay. |
| **2** | `C01` Q2 | *Which remaining surfaces violate "no second-class citizens" visually or structurally, and how do we prevent future regressions via automated checks rather than manual sweeps?* | **Harden to SOTA** | (a) Eliminate all 33+ native `title=` attributes (replace interactive triggers with `<Hint>`, replace truncated-path/text spans with `<Hint>` or clean accessible labels, strip raw LaTeX from every `title=`); (b) add a global `@layer base` pointer-cursor law in `tokens.css` for all enabled buttons + fix raw `<button>` classes; (c) align `:root` CSS fallback tokens to Paper (`#f7f4ec`) while keeping `.dark` pinned to Chalk (`#1d211f`) and preserving `"theme": "default"` backwards compatibility; (d) normalize `BrandMark` (`1.55 → 1.75`) and `plan-established` (`1.8 → 1.75`) UI icons to `var(--lh-icon-stroke, 1.75)` while formally documenting hand-drawn chalk marks as a separate organic tier; (e) ship **`tests/ui-craft-guardrails.test.ts`** (TS AST + CSS static audit, mirroring `tests/react-hooks-rules.test.ts`) blocking future `title=`, hardcoded `zIndex: <number>` / `z-[\d+]`, and non-token icon strokes in CI. |
| **3** | `C02` Q1 | *Why do two distinct Markdown/LaTeX parsers (`InlineRichText` and `Streamdown`) disagree on precedence, KaTeX size, code-plate chrome, citation rendering, and `--ink` inheritance—and what is the canonical contract across every surface?* | **Harden to SOTA** | **Single-AST Rendering Contract (`fromMarkdown` + `micromark-extension-math`):** Both block (`Streamdown`) and inline (`InlineRichText`) share the exact same CommonMark+math grammar (already bundled via `mdast-util-from-markdown` + `micromark-extension-math` in `src/core/content-reader.ts`!). Precedence is strictly **`code > math > links/citations > emphasis`** everywhere. Remove inline `style={{ color }}` from `InlineRichText` so CSS cascade rules (`.lh-prose` vs `.lh-student` / `.lh-thinking` `color: inherit`) govern color identically; align inline `<code>` to `data-streamdown="inline-code"` (`0.86em`, hairline plate, `--lh-ink-code`); align KaTeX inline scale to `var(--lh-math-inline-scale, 1.04em)`; upgrade `PathText` to full safe block Markdown + chips and adopt `PathText` inside `SideThreadBody` so Main Board, Thinking Notes, AnsweredCard, and Side-Chat share **one** learner renderer. Retire `AnsweredCard`'s `InlineMd` Streamdown hack in favor of the upgraded `variant="inline"`. |
| **4** | `C02` Q2 | *How should Global Search `<mark>` highlighting compose cleanly with Markdown/LaTeX/code tokens without breaking on underscores or math delimiters?* | **Harden to SOTA** | Replace the brittle `hasInlineFormatting(seg.value)` bailout (`global-search-results.tsx:68`) with an **AST-level text-node highlighter** inside `InlineRichText` (`highlightQuery?: string` prop on `<ClassroomText variant="inline">`): walk the parsed `mdast` tree, apply `splitHighlightSegments` strictly to `text` and `inlineCode` leaf nodes (preserving `snake_case` underscores and highlighting matched identifiers inside `` `code` ``!), while passing `inlineMath` nodes verbatim to KaTeX untouched. Zero regex collisions with `_`, `*`, or `$`. |
| **5** | `C02` Q3 | *Should fenced code blocks expose subtle language labels (matching Quiet Study Desk restraint), and should `static-block` honor plugin code blocks uniformly?* | **Harden to SOTA** | (1) **Yes — quiet language label:** Keep Streamdown's bulky default header bar hidden (`typography.css:330`), and instead render a whisper-quiet, non-shifting `11px` `--dust-faint` uppercase/mono language tag (`python`, `ts`, `sql`) inside `MarkdownCode` top-right beside `CopyCorner` (fading out smoothly on hover when `CopyCorner` fades in, or sitting calmly left of `CopyCorner` with `pointer-events-none`) — zero extra vertical height, zero box chrome, 100% Quiet Study Desk restraint. (2) **Yes — `static-block` enables plugin code blocks by default:** Change `HostMarkdown`'s default (or pass `allowPluginCodeBlocks` in `ClassroomText` `variant="static-block"`, with an explicit opt-out `allowPluginCodeBlocks={false}` strictly for raw prompt-override preview in `settings/prompt-text.tsx`!). (3) **Sky & Peek Parity:** Upgrade `SkyReferencePeek`, `ChatReferencePeek`, and `GraphContextCard` statements/excerpts to block-capable compact mode (`variant="static-block"` or block `ClassroomText` with `.lh-drawer-prose`), and delete `[&_[data-streamdown=inline-code]]:[color:inherit]` overrides in `sky-idea-panel.tsx` and `chain-table-row.tsx` so `--lh-ink-code` stays uniform across the app. |
| **6** | `C03` Q1 | *How should Electron menu accelerators, renderer `keydown`, `InteractionLayers` modal isolation, and `isTypingSurface` coordinate so zero typing keys are ever hijacked and zero shortcuts leak through open modals?* | **Harden to SOTA** | (1) **Renderer-First History Chords:** Remove native OS menu `accelerator` strings from `History → Back` and `History → Forward` in `electron/menu.cjs` (keeping clickable menu items + synced `enabled` state + optional display-only hint or `registerAccelerator: false` — Electron 44 supports **`registerAccelerator: false`** on `MenuItem`!). That displays the shortcut in the native menu while letting renderer `KeyboardShortcuts` own 100% of `Alt+Left/Right` & `Cmd+[/]` dispatch, honoring `isTypingSurface(e)`, open modals, and user rebinds! (2) **Modal-Aware Central Dispatcher:** Gate ALL `KeyboardShortcuts` global actions through `InteractionLayers` using an explicit `modalPolicy: "blocked" | "toggle-self" | "always"` per action (`open-settings` / `global-search` / `cheat-sheet` can toggle themselves closed when they are the active modal, while blocked behind any *other* modal; all other actions blocked whenever `activeModal() !== null` or an overlay `view` owns focus). Add `e.preventDefault()` to `cheat-sheet`. Honor explicit user `""` Clear on `navigate-back`/`navigate-forward` (no hardcoded `mod+[/]` bypass when cleared). (3) **Exact `isTypingSurface` & `useEnterSubmits`:** Narrow `isTypingSurface` to true text-entry elements (including `.closest("[contenteditable], [role='textbox']")`) and expand `useEnterSubmits` guard to protect ALL interactive elements (`a[href], button, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"]`), plus require the active dock to be the foreground eligible scope (never firing bare `Enter` to submit after clicking arbitrary static transcript text unless `nextActionMode === "armed"` or focus is inside the dock). |
| **7** | `C03` Q2 | *Which shortcuts belong in the core calm desktop set for everyday students vs. optional customization, and how will dynamic tooltip/CheatSheet parity be guaranteed?* | **Harden to SOTA** | **Calm Non-Vim Default Set stays minimal (7 universal chords):** `Mod+K` (Global Search), `Mod+F` (Find), `Mod+B` (Sidebar), `Mod+,` (Settings), `Alt+←` / `Alt+→` (Back/Forward; plus `Cmd+[/]` on macOS unless cleared), `?` (Shortcut reference). **Ungate all 10 everyday optional actions from Developer Mode** inside the collapsed `Customize shortcuts` drawer in `Settings → Keyboard` (keeping the resting Settings tab just as serene!). Add **core-vs-core AND core-vs-plugin conflict checking** in `src/core/keyboard.ts` with inline resolution feedback. Drive **100% of tooltips (`<Hint>`), `SessionControlsPopover`, `Settings → Keyboard`, and `?` `CheatSheet`** from ONE reactive `useActionBinding(action)` hook subscribed to `KEYMAP_CHANGED_EVENT` + hydration-safe `useIsMac()` (fixing SSR mismatch, stale tooltips, false `"Mod+K · Shift+Tab"` copy, and the 4 missing CheatSheet rows). Migrate Drawing Pad's `R`/`G`/`0` out of hardcoded host `CheatSheet` into plugin-declared reference hints (`PluginUi` metadata). Align `VoiceMicControl` default size from `size-9` → `size-10` (`h-10` active capsule) to match `Attach`, `Draw`, and `Send` (`0.00px` step). |

### Beta-1 Checklist Traceability (`polish-beta-1-sota-ruminations.md` §8)
- **App Experience #1 (No jank anywhere):** Resolved by `A-01`, `A-02`, `A-03`, `A-05`, `A-17`, `A-27` (zero native `title=`, zero tooltip-behind-popover, universal `cursor-pointer`, `size-10` mic parity, smooth streaming without backtick-`$` stalls).
- **App Experience #2 (Markdown & LaTeX everywhere):** Resolved by `A-08` through `A-16` (single-AST inline+block parity, Student `--ink` preserved on bold/italic, code-before-math, learner lists + `PathText` parity, Sky peek/panel parity, `static-block` plugins, `_`-safe Search `<mark>`, subtle code language tags).
- **App Experience #6 (No second-class citizens):** Resolved by unifying Main Board vs. Side-Chat learner rendering, Sky Panel vs. Citation Peeks, `HostDialog` vs. `AssetFocusStage`, and core vs. plugin conflict checking.
- **App Experience #9 (Calm non-Vim keyboard SOTA):** Resolved by `A-18` through `A-28` (honest dynamic tooltips, `registerAccelerator: false` Electron menu, modal-isolated dispatcher, conflict checking, ungated everyday rebinds, complete CheatSheet, hydration-safe platform glyphs, safe `useEnterSubmits`).
- **App Experience #13 (Ink, Chalk & Sky identity):** Resolved by `A-06`, `A-07`, `A-08` (Paper-first CSS fallback, strict Student `--ink` bold/italic inheritance, `1.75` UI icon consistency).
- **Home #2 & #4 (Home Composer & Mic):** Resolved via `VoiceMicControl` `size-10` parity + unified `Composer` tooltip/attachment seam with Track B (`C04`).
- **Lesson #2 & #3 (Transcript & Side Note):** Resolved via `PathText` block Markdown + Side-Chat `PathText` parity + `SideThreadPopover` `InteractionLayer` registration and z-index elevation.

---

## 3. Cog-by-Cog Bottom-Up SOTA Design (`C01`, `C02`, `C03`)

---

### 3.1 Cog `C01` — Visual Calm, Theme Engine & Design System (`Ink, Chalk & Paper`)

#### Industry SOTA Reference Pattern
**Linear / Radix UI / Primer Layered Elevation & Static Design-System Governance:**
- Semantic CSS variables as the single runtime source of truth, with `:root` matching the shipped default theme (`Paper`) and `.dark` overriding cleanly for `Chalk`.
- Strict declarative z-index tier architecture (`src/core/z-layers.ts`) paired with portal-aware overlay stacking so passive tooltips can never paint beneath any active popover, drawer, or modal.
- Zero-trust compile-time AST guardrails in CI (`tests/ui-craft-guardrails.test.ts`), matching the repo's existing `tests/react-hooks-rules.test.ts` pattern.

#### Target Architecture & Hard Invariants

```mermaid
flowchart TB
    subgraph ZStack["Unified Elevation & Layer Architecture (src/core/z-layers.ts)"]
        L0["Z_BASE (0–10): Board canvas, transcript, exhibits"]
        L1["Z_CHROME (20–45): RoomLoader (25), Overlay Scrim (30), TopBar & Overlay Sidebar (40), AppNavigationBar (45), RoomRail (50)"]
        L2["Z_INTERACTION_BASE (100 + layer.order): All InteractionLayers (floating, popup, view, modal)"]
        L3["Z_TOOLTIP (Z_INTERACTION_BASE + maxLayerOrder + 50, floor 180): <Hint> / <TooltipContent> always paints above active popovers & dialogs"]
        L4["Z_SYSTEM_NOTICE (240–250): FileDropHalo (240), FileActionNotice (250)"]
    end
    L0 --> L1 --> L2 --> L3 --> L4
```

1. **Invariant C01-1 — Single Elevation Registry & Zero Tooltip Inversion:**
   - Create pure `src/core/z-layers.ts` exporting named integer bands:
     - `Z_LAYERS = { roomCurtain: 25, sidebarScrim: 30, topBar: 40, navBar: 45, roomRail: 50, interactionBase: 100, tooltipOffset: 50, tooltipFloor: 180, fileDropHalo: 240, fileActionNotice: 250 } as const`.
   - Update `components/ui/tooltip.tsx`:
     - Replace hardcoded `z-50` (`:359`) with dynamic `zIndex` computed from `InteractionLayers`:
       - When portaled inside an owning `modal`/`view` `portalRef`, use `zIndex: Z_LAYERS.tooltipFloor` inside that isolated popup host (already above the modal frame).
       - When portaled to `document.body` (e.g., from a `kind: "popup"` or `kind: "floating"` trigger like `SkyReferencePeek`, `SessionControlsPopover`, `SideThreadPopover`, `MenuShell`), compute `zIndex = Math.max(Z_LAYERS.tooltipFloor, Z_LAYERS.interactionBase + maxActiveOrder + Z_LAYERS.tooltipOffset)`.
     - Result: **Structurally impossible for any `<Hint>` to paint behind any popover, floating card, menu, or modal.**
   - Extend `LayerKind` in `components/interaction-layers.tsx` to `"modal" | "popup" | "view" | "floating"` (where `"floating"` is non-modal, draggable/persistent like `SideThreadPopover` — does NOT block clicks on the main board, registers an integer `order`, wraps its tree in `<InteractionLayerOwner value={layer.id}>`, and closes on `Esc` only when it is the top eligible layer or focus is inside it).
   - Wrap `SkyReferencePeek`, `ChatReferencePeek`, and `SourceReferencePeek` portaled cards in `<InteractionLayerOwner value={layer.id}>`.
   - Remove hardcoded `zIndex: 60` from `side-thread.tsx:549` and `attach-files-button.tsx:285`, and remove `z-[60]` from `global-search-dialog.tsx:50` (use `HOST_DIALOG_BACKDROP_CLASS` with alignment override `items-start pt-[8vh]`).

2. **Invariant C01-2 — `HostDialog` & `AssetFocusStage` Modal Parity:**
   - Do **not** blindly force `AssetFocusStage` to drop its lockstep exit animation (`lh-focus-stage-out`, `180ms`) or `paddingTop: var(--lh-focus-stage-top)` WCO clearance — those are genuine `DESIGN.md` craft wins.
   - Instead, close the two real structural seams:
     1. Register `AssetFocusStage` (`asset-focus-stage.tsx:203`) as **`kind: "modal"`** (with `rootRef: boundaryRef` and `portalRef: popupHostRef`), so `controller.getActiveModal()` accurately reports `AssetFocusStage` as an active modal — preventing background global shortcuts (`C03`) and background focus escapes while an exhibit/demo/PlanPopup is maximized.
     2. Extract shared modal plumbing (`useModalLifecycle`: `openerRef` capture, `hideOthers`, focus restoration generation guard, `useFileDropTarget` rejection) into a lightweight `components/platform/modal-lifecycle.ts` (~85 LOC) consumed by both `HostDialog` and `AssetFocusStage` so zero modal accessibility logic diverges.

3. **Invariant C01-3 — Paper-First Fallback Symmetry Without Breaking Saved Configs:**
   - In `src/core/themes.ts`:
     - Export `FACTORY_THEME_ID = "paper"` and `FACTORY_THEME` (`Paper`, light `#f7f4ec`).
     - Keep `DEFAULT_THEME_ID = "default"` (Chalk, dark `#1d211f`) strictly for resolving persisted `"default"` records and `tests/themes.test.ts` backwards compatibility.
     - Update `resolveTheme(id, customs)`: when `id === undefined || id === null`, resolve to `FACTORY_THEME` (`Paper`), matching `FACTORY_SETTINGS.appearance.theme = "paper"`! When `id === "default"`, resolve to `Chalk`. When an unknown/deleted custom id is passed, resolve to `FACTORY_THEME` (`Paper`) (or `DEFAULT_THEME` only if explicitly requested). *(Update the single unit assertion in `tests/themes.test.ts:82` accordingly.)*
   - In `app/styles/tokens.css`:
     - Declare **Paper light tokens** on `:root` (`color-scheme: light; --board: #f7f4ec; --board-raised: #fdfbf6; --chalk: #26231e; ...`) and **Chalk dark tokens** on `.dark` (`color-scheme: dark; --board: #1d211f; ...`).
     - Pin BOTH `:root` (Paper) and `.dark` (Chalk) against `themeVars(...)` in `tests/themes.test.ts`!
     - Result: Any isolated error boundary, SSR fallback, iframe, or unbooted surface defaults cleanly to warm daylight **Paper** with `0` dark-flash drift.

4. **Invariant C01-4 — Universal Pointer Affordance & Zero Native `title=`:**
   - In `app/styles/tokens.css` inside `@layer base`:
     ```css
     button:not(:disabled):not([aria-disabled="true"]),
     [role="button"]:not([aria-disabled="true"]),
     summary {
       cursor: pointer;
     }
     button:disabled,
     button[aria-disabled="true"],
     [role="button"][aria-disabled="true"] {
       cursor: default;
     }
     ```
     Because this lives in `@layer base`, any explicit Tailwind utility (`cursor-text` on rename title button, `cursor-zoom-in` on image previews, `cursor-not-allowed`, `cursor-grab`) overrides it cleanly with zero `!important`.
   - Sweep all 33+ native `title=` attributes across `components/`:
     - Interactive buttons (`session-find.tsx`, `attachment-tray.tsx`, `plugin-workbench-surface.tsx`, `activity-dock.tsx`, `session-controls-popover.tsx`, `malformed-question.tsx`, `source-folder-tree.tsx`, `chain-table-row.tsx`) → wrap in `<Hint>` (with live `action`/`binding` where applicable).
     - Truncated non-interactive labels & chips (`composer-actions.tsx:82`, `citation-chip.tsx:81`, `file-path-chip.tsx:45,61`, `queued-steers.tsx:28`, `sky-import-panel.tsx`, `custom-endpoint-editor.tsx:477`, `model-menu.tsx:100`, `demo-card.tsx:463`, `md-blocks.tsx:597`) → replace raw `title=` with `<Hint>` rendering either plain readable text (stripping/formatting LaTeX or rendering `<ClassroomText variant="inline">` inside a rich `<Hint>` variant when math is present, e.g., `SelectedSkyPicks`!) or remove redundant `title=` where `aria-label` + visible text already suffice.
     - Strip `title` prop forwarding from `plugin-ui-host.tsx:256` `<Button>` (convert to `<Hint>` wrapper when provided by a plugin).

5. **Invariant C01-5 — Two-Tier SVG Stroke Discipline:**
   - **Tier 1 (UI Chrome & Navigation Icons):** Strict `strokeWidth={1.75}` (inheriting `var(--lh-icon-stroke, 1.75)`). Fix `lh-mark.tsx:12` (`1.55 → 1.75`) and `teacher-mark.tsx:119` (`plan-established` checkmark `1.8 → 1.75`).
   - **Tier 2 (Organic Chalk Marks & Spatial Diagrams):** `TeacherMark` chalk paths (`2.0–2.4`), `ChalkConfidenceScale` (`1.5–2.5`), `SketchMap`, `FolioConnectors` carry an explicit `data-organic-svg=""` attribute so AST guardrails exempt organic drawings while strictly policing all UI chrome icons.

6. **Invariant C01-6 — Automated `$0` AST & CSS Guardrail (`tests/ui-craft-guardrails.test.ts`):**
   - Uses TypeScript compiler AST (same fast zero-dep engine as `tests/react-hooks-rules.test.ts`) to fail CI on:
     1. Any JSX `title=` attribute on intrinsic HTML elements (`<button>`, `<span>`, `<div>`, `<a>`, `<p>`, `<input>`, `<li>`) in `components/` and `app/` (allowlisting `<iframe title=...>` and `<svg><title>`).
     2. Any hardcoded `zIndex: <number>` or `z-[<number>]` class outside `src/core/z-layers.ts` and `components/platform/` layer primitives (allowlisting local stacking `z-[1..5]` inside non-fixed positioned elements).
     3. Any UI `<svg>` missing `data-organic-svg` with a numeric `strokeWidth` other than `1.75`.
     4. Any CSS drift between `tokens.css` (`:root` / `.dark`) and `themeVars(Paper / Chalk)`.

#### Module Boundaries & Edge-Case Matrix (`C01`)
- **New/Modified Files (all `< 300 LOC`, 4-layer compliant):**
  - `src/core/z-layers.ts` (~45 LOC, pure constants, re-exported via `src/core/index.ts`)
  - `components/platform/modal-lifecycle.ts` (~85 LOC, shared by `HostDialog` & `AssetFocusStage`)
  - `components/ui/tooltip.tsx` (dynamic layer-aware `zIndex`)
  - `app/styles/tokens.css` (Paper `:root` + Chalk `.dark` + `@layer base` pointer rule)
  - `tests/ui-craft-guardrails.test.ts` (~180 LOC, AST guardrail)
- **Edge Cases Covered:**
  - `<Hint>` hovered inside `SkyReferencePeek` opened from inside `SkySyncPill` opened from inside `ChatHeader` → `layer.order` stacks `101 < 102`, tooltip renders at `100 + 2 + 50 = 152` (floored at `180`), cleanly above both.
  - `<Hint>` hovered inside `SideThreadPopover` (`floating`) while `SessionControlsPopover` opens → `SideThreadPopover` stays below active modal/popup cleanly; tooltip renders above topmost layer.
  - Browser zoom `200%` + Electron Windows `titleBarOverlay` (`138×36px`) → `AssetFocusStage` keeps `paddingTop: var(--lh-focus-stage-top)` while holding `kind: "modal"`.
  - Existing `settings.json` with `"theme": "default"` → still boots Chalk cleanly; fresh install or unbooted fallback → boots Paper cleanly.

- **Projected Post-Hardening SOTA Score (`C01`):** **`7.6 → 9.3 / 10`**

---

### 3.2 Cog `C02` — Universal Content Rendering Engine (Markdown, LaTeX, Code & Exhibits)

#### Industry SOTA Reference Pattern
**Obsidian / Linear / Jupyter Single-AST Content Pipeline:**
- One CommonMark + Math AST parser (`mdast-util-from-markdown` + `micromark-extension-math` + `micromark-extension-gfm-strikethrough`) powering both full block Markdown (`Streamdown`) and lightweight inline rich text (`InlineRichText`), guaranteeing **100% token-precedence parity** (`code > math > links/citations > emphasis`).
- Zero inline `style={{ color }}` overrides on semantic elements; voice colors (`--chalk`, `--ink`, `--lh-ink-code`) cascade exclusively through CSS variables and semantic voice classes.
- AST-level text-node search highlighting so `<mark>` never breaks Markdown punctuation (`_`, `*`) or KaTeX math trees.

#### Target Architecture & Hard Invariants

```mermaid
flowchart LR
    Raw["Raw Content String"] --> Mode{"Surface Profile"}
    Mode -->|"block / streaming"| SD["Streamdown (MessageResponse / ToolContentResponse)\nremark-gfm → remark-breaks → remarkCitations → remark-math → rehype-katex"]
    Mode -->|"static-block"| HM["HostMarkdown (displayOnly=true,\nallowPluginCodeBlocks=true by default)"]
    Mode -->|"inline / preview"| AST["Unified Inline AST Renderer (src/core/inline-markdown-ast.ts)\nfromMarkdown + math(singleDollar) + gfmStrikethrough + remarkCitations\n(LRU cached, O(1) plain-text fast path)"]
    Mode -->|"learner (Main & Side-Chat)"| PT["Unified LearnerText (PathText v2)\nSplits FilePathChip / CitationChip / AttachedFilePill\nRoutes multi-block OR inline through single contract + strict .lh-student --ink"]
    AST -->|"optional highlightQuery"| Mark["Leaf-Node <mark> Highlighter\n(text + inlineCode leaves ONLY; math verbatim)"]
```

1. **Invariant C02-1 — Single-AST Inline Parser (`src/core/inline-markdown-ast.ts`):**
   - Replace the regex-based `splitInlineMath` + `INLINE_MD_RE` pipeline in `components/inline-math-text.tsx` with a pure, browser-safe, LRU-cached (`500` entries) `parseInlineMarkdownAst(text: string)` in `src/core/inline-markdown-ast.ts` (~160 LOC):
     - **O(1) fast path:** If `!/[$\\`*_~[\]]/.test(text)` and no `highlightQuery`, return raw string directly with zero AST allocation (preserving `InlineRichText`'s zero-overhead promise for plain labels).
     - **Parser:** Calls `fromMarkdown(prepared, { extensions: [math({ singleDollarTextMath: true }), gfmStrikethrough()], mdastExtensions: [mathFromMarkdown(), gfmStrikethroughFromMarkdown()] })` — the **exact same CommonMark + math tokenizer** already used by `src/core/content-reader.ts` and `Streamdown`!
     - **Precedence guaranteed by CommonMark grammar:**
       1. `` `$foo + $bar` `` → `inlineCode` node (`$foo + $bar` rendered literally as code, NEVER KaTeX!).
       2. `**let $x > 0$**` → `strong` node containing `text("let ")` + `inlineMath("x > 0")` (renders bold text + math cleanly without broken `**`!).
       3. `sky_node_evidence` → single `text` node (CommonMark intraword underscores are NOT emphasis!).
       4. `[label](https://...)` with `$x$` inside `label` → `link` containing `inlineMath`.
       5. Legacy `\(...\)` / `\[...\]` supported via `transformMathDelimiters` (which uses `readContentSpans` and already protects code spans!).
   - **Tighten `unwrapBacktickedMath()` (`src/core/math-delims.ts:154-170`):**
     - Currently strips backticks around ANY `` `$...$` `` outside fences, which breaks literal inline code examples like `` `$x$` `` or `` `$10 to $20` ``!
     - Restrict `unwrapBacktickedMath()` strictly to **obvious accidental model-wrapped LaTeX** (e.g., contains a backslash TeX command `\\[A-Za-z]+`, or math operators/subscripts/superscripts like `^`/`_`/`\frac` AND is NOT inside a programming/shell context like `$PATH`, `$HOME`, `${...}`), OR apply it **only** inside `ToolContentResponse` (never on learner-typed `PathText` or inline code displays). Better yet: keep `unwrapBacktickedMath` strictly in `repairMathForDisplay` with a strict TeX-evidence predicate (`/^\\[A-Za-z]+|[\\^_{}]|^[A-Za-z0-9\s+\-*/=<>(),.?]+$/` excluding shell vars `/\$[A-Z_][A-Z0-9_]*/` and spaces-around-words) AND never run `repairMathForDisplay` on learner-authored text!

2. **Invariant C02-2 — Zero Inline Color Overrides & 100% Typographic Parity:**
   - In `components/inline-math-text.tsx`:
     - Remove `style={{ color: "var(--lh-ink-strong, inherit)" }}` from `<strong>` and `style={{ color: "var(--lh-ink-italic, inherit)" }}` from `<em>`. Render semantic `<strong data-streamdown="strong">` and `<em>` so `app/styles/typography.css:210-228` governs colors uniformly:
       - Inside `.lh-prose` → `--lh-ink-strong` / `--lh-ink-italic` / `--lh-bold-weight`.
       - Inside `.lh-student` / `.lh-thinking` / `[class*="text-[var(--ink)]"]` → `color: inherit` (strict Student `--ink`!).
     - Render inline `<code>` using the **exact same class/attribute** as `MarkdownCode` (`data-streamdown="inline-code"`, `className="rounded px-1.5 py-0.5 font-mono text-(--lh-ink-code)"`), picking up `typography.css:300-330` (`0.86em`, hairline plate, subtle tint, ligatures) identically everywhere!
     - Remove `[&_.katex]:text-[0.95em]` from `InlineRichText` (`inline-math-text.tsx:281`) so inline KaTeX inherits the unified `var(--lh-math-inline-scale, 1.04em)` from `typography.css:277` everywhere!
   - In `components/sky/sky-idea-panel.tsx:64-65` and `components/sky/chain-table-row.tsx:322`:
     - Remove `[&_[data-streamdown=inline-code]]:[color:inherit]` so amber `--lh-ink-code` syntax highlighting renders identically in Sky as on the main classroom board.
   - Retire `InlineMd` in `components/answered-card.tsx:24-35` — replace with `<ClassroomText variant="inline">` (which now has full AST parity at a fraction of the render cost!).

3. **Invariant C02-3 — Unified Learner Rendering Across Main Board, Thinking Notes, AnsweredCard & Side-Chat:**
   - Expand `hasBlockMarkdown(text)` (`src/core/inline-markdown-ast.ts`, re-exported from `inline-math-text.tsx`) to detect ALL block Markdown constructs:
     - Fenced code blocks (` ``` ` / `~~~`)
     - Display math (`$$` / `\[`)
     - Unordered lists (`/^[ \t]*[-*+][ \t]+\S/m`)
     - Ordered lists (`/^[ \t]*\d+[.)][ \t]+\S/m`)
     - ATX headings (`/^[ \t]*#{1,6}[ \t]+\S/m`)
     - Blockquotes (`/^[ \t]*>[ \t]?\S/m`)
     - GFM tables (pipe header + separator row `/^\|?[^\n]+\|\n[ \t]*\|?[ \t]*:?-{2,}:?/m`)
   - Upgrade `PathText` (`components/file-path-chip.tsx`):
     - When `hasBlockMarkdown(part.text)` is true, render `<ClassroomText variant="block" mode="static" className="lh-student text-[length:inherit]! leading-[inherit]! whitespace-normal [&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_blockquote]:my-1.5 [&_pre]:my-2">`.
     - Otherwise render `<ClassroomText variant="inline">` (which preserves Student `--ink` on bold/italic and handles `**bold $x$**` and `` `$code$` `` cleanly!).
   - Update `SideThreadBody` (`components/side-thread.tsx:336`) to render learner messages through `<PathText text={message.text} />` (wrapped in `lh-student`) instead of raw `<ClassroomText mode="static">` — giving Side-Chat 100% parity on `FilePathChip`, `AttachedFilePill`, and `CitationChip` while keeping full list/heading/blockquote support!

4. **Invariant C02-4 — Sky Peek & `static-block` Parity:**
   - Update `SkyReferencePeek` (`sky-reference-peek.tsx:266`), `ChatReferencePeek` (`chat-reference-peek.tsx:310`), and `GraphContextCard` (`graph-context-card.tsx:43`) to render multi-line statements/excerpts via `<ClassroomText variant="static-block">` inside `.lh-drawer-prose` (matching `SourceReferencePeek:270` and `SkyIdeaPanel:399`!). Keep short single-line titles/names/chips on `variant="inline"`.
   - Update `ClassroomText` (`classroom-text.tsx:107-116`) so `variant="static-block"` passes `allowPluginCodeBlocks` (default `true`, optional prop `allowPluginCodeBlocks?: boolean` defaulting to `true`). Keep `settings/prompt-text.tsx:65` explicitly passing `allowPluginCodeBlocks={false}` so raw prompt inspection never mounts TikZ/SMILES widgets.
   - Add optional `preserveCitations?: boolean` on `ClassroomText` `variant="inline"` (default `false` for compact single-line previews/titles where `compactReferenceMarkers` strips raw `[sky:...]`, `true` when rendering interactive inline prose that should display citation pills).

5. **Invariant C02-5 — Composable AST `<mark>` Search Highlighting:**
   - Add optional `highlightQuery?: string` prop to `InlineRichText` and `ClassroomText` (`variant="inline"`).
   - When `highlightQuery` is provided, the unified AST renderer walks `mdast` children and applies `splitHighlightSegments(node.value, highlightQuery)` to every **`text`** and **`inlineCode`** leaf node — while leaving **`inlineMath`** nodes untouched for KaTeX!
   - Simplify `HighlightedClassroomText` (`components/platform/global-search-results.tsx:52-91`) to:
     ```tsx
     export function HighlightedClassroomText({ text, query }: { text: string; query: string }) {
       if (!text) return null;
       const safeText = sanitizeUnmatchedMathDelimiters(text);
       return <ClassroomText variant="inline" highlightQuery={query.trim() || undefined}>{safeText}</ClassroomText>;
     }
     ```
   - Result: Searching `sky_node_evidence`, `max_tokens`, or `O(n log n)` highlights matches cleanly inside prose, `**bold**`, `*italic*`, and `` `inline_code` `` without ever breaking `_` or corrupting `$...$` math!

6. **Invariant C02-6 — Subtle Fenced Code Language Labels & Exhibit/Streaming Polish:**
   - In `components/md-blocks.tsx` `MarkdownCode` (`:262-274`):
     - Keep `[data-streamdown="code-block-header"] { display: none; }` (preserving Chalk & Sky's melted zero-box aesthetic!).
     - When `language` is non-empty and not `"text"`/`"plaintext"`, render a quiet, non-interactive `pointer-events-none` mono badge positioned top-right (`absolute top-2 right-2.5 font-code text-[11px] tracking-wide text-[var(--dust-faint)] select-none transition-opacity group-hover/md:opacity-0` when `!displayOnly`, staying visible when `displayOnly`!).
     - Why this beats restoring Streamdown's header bar: **0px added vertical height**, zero boxed header bar clutter, zero layout shift, and zero overlap with `CopyCorner` (which smoothly crossfades in on hover at the exact same corner!).
   - In `components/streaming/use-smooth-stream.ts` `snapSafeRevealIndex` (`:63-77`):
     - Skip backtick-wrapped inline code spans (`\`...\``) when scanning for unclosed `$` math delimiters so streaming `` `$foo` `` never triggers a 650ms false holdback stall.
   - In `components/platform/asset-focus-stage.tsx` `onWheel` (`:315-326`):
     - Distinguish trackpad pinch (`e.ctrlKey === true`) vs. two-finger scroll pan (`e.ctrlKey === false && Math.abs(e.deltaX) > 0 || (e.deltaMode === 0 && !isLikelyMouseWheel)` when zoomed above floor), matching modern Figma/Obsidian desktop canvas ergonomics (coordinated with Track E's Sky canvas wheel contract).

#### Module Boundaries & Edge-Case Matrix (`C02`)
- **New/Modified Files (all `< 700 LOC`, 4-layer compliant):**
  - `src/core/inline-markdown-ast.ts` (~160 LOC, pure browser-safe mdast inline parser + `hasBlockMarkdown`, re-exported via `src/core/index.ts`)
  - `src/core/math-delims.ts` (tighten `unwrapBacktickedMath`)
  - `components/inline-math-text.tsx` (~210 LOC, AST renderer + `highlightQuery` support, zero inline color styles)
  - `components/classroom-text.tsx` (~135 LOC, `allowPluginCodeBlocks` default `true` on `static-block`, `highlightQuery` pass-through)
  - `components/file-path-chip.tsx` (expanded `hasBlockMarkdown` block parity)
  - `components/md-blocks.tsx` (whisper language badge in `MarkdownCode`)
  - `components/streaming/use-smooth-stream.ts` (backtick-aware `$` scan)
  - `components/side-thread.tsx`, `components/platform/{global-search-results,sky-reference-peek,chat-reference-peek}.tsx`, `components/graph-context-card.tsx`, `components/sky/{sky-idea-panel,chain-table-row}.tsx`, `components/answered-card.tsx`
- **Edge Cases Covered:**
  - `` `$foo + $bar` `` in inline, block, student turn, and search snippet → renders literal code `$foo + $bar`, never KaTeX.
  - `**If $x > 0$, then $x^2 > 0$**` in student message → renders bold Student `--ink` with inline KaTeX at `1.04em`.
  - Searching `snake_case_id` in `Ctrl+K` → highlights inside plain text, bold, and `` `snake_case_id` `` while leaving `$a_1 + a_2$` math intact.
  - Student typing a 3-item bullet list + quoted file path in Main Board OR Side-Chat → renders real `<ul>` list in Student `--ink` + `FilePathChip` identically in both rooms.
  - Unclosed `` `$foo `` mid-stream → pours smoothly at 38ms with zero 650ms stall.

- **Projected Post-Hardening SOTA Score (`C02`):** **`7.1 → 9.2 / 10`**

---

### 3.3 Cog `C03` — Input Surfaces, Voice Mic, Keyboard & Focus Layers

#### Industry SOTA Reference Pattern
**Raycast / Linear / VS Code Declarative Keymap Registry + Renderer-First Electron Accelerators:**
- One pure keymap registry (`src/core/keyboard.ts`) owning action metadata, defaults, conflict checks, modal isolation policy, and display labels — consumed reactively by every tooltip (`<Hint>`), `?` CheatSheet, Settings UI, and dispatcher.
- Native Electron menus display shortcuts via `registerAccelerator: false` (macOS/Win/Linux) so OS menus **never** preempt active text inputs, CodeMirror editors, or user-customized keybinds.
- Hydration-safe platform detection (`useIsMac` / server-passed platform) ensuring zero SSR ↔ client mismatch on macOS.

#### Target Architecture & Hard Invariants

```mermaid
flowchart TD
    Reg["Single Pure Keymap Registry (src/core/keyboard.ts)\n• KEYBOARD_ACTIONS (label, group, modalPolicy, defaultBinding)\n• checkKeymapConflict(action, binding, overrides, pluginCandidates)\n• formatBindingForPlatform(binding, isMac)"]
    Rev["Reactive Hook (components/platform/use-keymap.ts)\n• useKeymapRevision() + useIsMac() (SSR-safe)\n• useActionBinding(action) → live formatted glyph"]

    Reg --> Rev
    Rev --> Hint["<Hint action=...> & SessionControlsPopover\n(100% live dynamic tooltips, zero hardcoded strings)"]
    Rev --> Cheat["? CheatSheet (auto-derived from ALL bound core + plugin actions)"]
    Rev --> Settings["Settings → Keyboard\n(Essentials + ungated Customize drawer + conflict guard)"]
    Reg --> Dispatch["KeyboardShortcuts Dispatcher\n(modalPolicy gate + isTypingSurface + preventDefault)"]
    Elec["electron/menu.cjs\n(registerAccelerator: false + IPC enabled sync)"] -.->|"Click only; keys flow to renderer"| Dispatch
```

1. **Invariant C03-1 — Single Reactive Keymap Source of Truth & Zero Hardcoded Hints:**
   - Enrich `KeyActionDef` in `src/core/keyboard.ts` with:
     - `friendlyLabel: string` (eliminating duplicate label maps across `keyboard.ts`, `keyboard-shortcuts.tsx`, and `keyboard-section.tsx`!),
     - `cheatGroup: "everywhere" | "lesson" | "hidden"`,
     - `modalPolicy: "blocked" | "toggle-self" | "always"` (explicit per-action modal gating).
   - Add pure **`findKeymapConflict(targetAction: KeymapAction, binding: string, overrides: KeymapOverrides, pluginCandidates?: readonly PluginShortcutCandidate[]): { ownerLabel: string; ownerId: KeymapAction } | null`** in `src/core/keyboard.ts`:
     - Checks reserved core keys (`isReservedCoreShortcutBinding`),
     - Checks ALL other core actions (preventing silent overwrites!),
     - Checks active plugin shortcuts (warning cleanly when a core rebind collides with an enabled plugin shortcut like Drawing Pad's `Mod+Shift+D`, and offering an explicit "Replace" or blocking cleanly — recommended: **block with clear conflict message naming the conflicting action** matching plugin conflict UX, plus a 1-click "Clear conflicting shortcut" or clear instruction!).
   - Fix `SessionControlsPopover` (`session-controls-popover.tsx:430-435, 691`):
     - Delete the hardcoded `"Mod+K model · Shift+Tab thinking"` state and `useEffect` completely!
     - Derive dynamic suffix from `useActionBinding("open-model-picker")` and `useActionBinding("cycle-thinking")`:
       - When both are unbound (default): tooltip reads cleanly `"Claude Sonnet 4 (medium thinking)"` — zero fake shortcut noise!
       - When user binds either (e.g., `open-model-picker` → `Mod+M`): tooltip automatically appends `" · ⌘M model"` live!
   - Wire `components/ui/hint.tsx` to `useActionBinding(action)` (subscribed to `KEYMAP_CHANGED_EVENT` and `useIsMac()`) so rebinding ANY shortcut in Settings updates every mounted `<Hint>` immediately!

2. **Invariant C03-2 — Hydration-Safe Platform Formatting (`IS_MAC` Fix):**
   - In `src/core/keyboard.ts`:
     - Replace module-level `MOD_GLYPH` / `ALT_GLYPH` / `SHIFT_GLYPH` lookups inside `formatBinding()` with **`formatBinding(binding: string, isMac?: boolean): string`** (keeping the 1-arg signature backwards-compatible by defaulting `isMac` to `false` on SSR and live `detectIsMac()` only inside browser event/effect paths, OR passing `isMac` from `useIsMac()`).
     - Add `useIsMac()` in `components/platform/use-keymap.ts` using `useSyncExternalStore(noSubscribe, detectIsMac, () => false)` (the exact hydration-safe pattern already proven by `useDesktopPaths()` in `attach-files-button.tsx:53`!).
     - Result: SSR and initial client hydration render identical text (`Ctrl+K`) on frame 0 and reconcile cleanly to `⌘K` on macOS post-mount with **zero React #418 hydration errors**. *(Bonus: Electron already sets `data-lh-platform="darwin"` — in browser mode `useSyncExternalStore` handles hydration cleanly too.)*

3. **Invariant C03-3 — Modal-Aware Global Dispatcher & Electron Menu Handoff:**
   - In `electron/menu.cjs:45-55`:
     - Add **`registerAccelerator: false`** to `History → Back` and `History → Forward` menu items (Electron 44 standard option: keeps the accelerator label visible in the OS menu bar on macOS/Windows/Linux, while **never intercepting** `Alt+Left/Right` or `Cmd+[/]` before Chromium's renderer `keydown`!).
     - Keep mouse `app-command` (`browser-backward`/`browser-forward`) and macOS trackpad `swipe` in `electron/main.cjs:514-521` firing `lh:navigate` as-is (mouse side buttons and trackpad swipes never collide with text editing!).
     - Coordinate with Track B (`C05`) to sync `canGoBack`/`canGoForward` `enabled` state to the History menu items via lightweight IPC.
   - In `components/keyboard-shortcuts.tsx`:
     - Remove the dead `"Tab is DEAD"` comment (`:7`) and dead `Shift+Tab` guard (`:117`).
     - Respect explicit user Clear on `navigate-back`/`navigate-forward`: only treat `mod+[` / `mod+]` as macOS secondary aliases when `overrides["navigate-back"] === undefined` (i.e., user did not explicitly clear or rebind `navigate-back`), and never inside `isTypingSurface(e)`.
     - Enforce **`modalPolicy`** before dispatching any action:
       - Query `const activeModal = controller?.getActiveModal() ?? null` and `const topLayer = controller?.getTopLayer() ?? null`.
       - If `activeModal !== null` (which now includes `HostDialog` AND `AssetFocusStage`!) or `topLayer?.kind === "view"` (e.g., Drawing Pad, Split Coding Workbench):
         - Only allow `action` if `def.modalPolicy === "toggle-self"` AND the active modal IS that action's own dialog (e.g., pressing `Mod+K` while `GlobalSearchDialog` is open toggles it closed; pressing `?` while `CheatSheet` is open toggles it closed; pressing `Mod+,` while `SettingsDialog` is open toggles it closed).
         - Block ALL other global actions (`Mod+B`, `Alt+Left/Right`, `Mod+F`, `new-session`, `jump-graph`, `toggle-dictation`, etc.)!
       - Call `e.preventDefault()` on `cheat-sheet` (`?`) when handled so `?` never leaks.

4. **Invariant C03-4 — Complete, Calm, Ungated Customization & Plugin-Driven CheatSheet:**
   - **Settings → Keyboard (`components/settings/keyboard-section.tsx`):**
     - Keep the resting **Essentials** card serene (7 default shortcuts — zero Vim clutter).
     - Inside the collapsed **`Customize shortcuts`** drawer, remove the `devMode` gate (`:227`) so ALL 17 bindable core actions (including the 10 everyday actions: Dictate, Start a new lesson, Open Your Sky, Choose teacher model, Cycle thinking depth, Toggle side panel, Search lessons, Rename lesson, Expand/fold your notes, Ask a side question) are discoverable and bindable by everyday learners without enabling Developer Mode! Remove the misleading `"Turn on Developer mode in General..."` cross-link (`:365-376`).
     - Show inline conflict errors via `findKeymapConflict(...)` for BOTH core and plugin rebinds.
   - **`?` CheatSheet (`components/keyboard-shortcuts.tsx:185-292`):**
     - Generate `"Everywhere"` and `"In a lesson"` groups directly from `KEYBOARD_ACTIONS` (filtering `!def.displayOnly && binding !== ""`), automatically surfacing all 4 previously missing actions (`toggle-companion`, `sessions-search`, `rename-session`, `toggle-user-thinking`) whenever bound!
     - Remove the hardcoded Drawing Pad block (`lines 219-230`). Instead, extend `PluginAction` / plugin manifest shortcut metadata additively (coordinating with Track G `C20`) with optional `referenceShortcuts?: ReadonlyArray<{ label: string; binding: string }>` (surface-local display-only reference keys like `R`, `G`, `0` on Drawing Pad), so the host `?` CheatSheet renders plugin reference hints generically with zero hardcoded plugin IDs!

5. **Invariant C03-5 — Safe `isTypingSurface`, Safe `useEnterSubmits`, and Bolted `size-10` Mic Parity:**
   - Refine `isTypingSurface(e)` (`src/core/keyboard.ts:244-250`):
     - Return `true` for `<textarea>`, `<select>`, text-entry `<input>` (excluding `button`, `submit`, `reset`, `checkbox`, `radio`, `range`, `color`, `file`), and any element inside `target.isContentEditable || Boolean(target.closest?.('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]'))`.
   - Harden `useEnterSubmits` (`components/enter-submits.ts`):
     - Replace `target?.tagName === "BUTTON" && buttonKeepsNativeEnter(target)` with a comprehensive **`elementKeepsNativeEnter(target)`** check covering:
       - `a[href]`, `summary`, `[role="link"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="option"]`, `[role="checkbox"]`, `[role="radio"]`, `[role="switch"]`, `input[type="checkbox"]`, `input[type="radio"]` (ALWAYS keep native Enter!),
       - `button` / `[role="button"]` (keeps native Enter on `:focus-visible` or inside `OVERLAY_ROOTS` — existing rule preserved).
     - Add an explicit `requireScopeFocus?: boolean` option (default `false` for `nextActionMode === "armed"` explicit `"Press Enter for next problem"` flow where a visible `[Next ↵]` cue is shown; `true` for active `QuestionDock` / `PracticeDock` / `PluginQuestionDock` unless an option was already chosen or focus is within the dock root!) so clicking static transcript prose above a dock and hitting `Enter` never surprises the learner with an accidental submission!
   - Align `VoiceMicControl` (`components/platform/voice-mic-control.tsx:381, 419, 439, 480`):
     - Upgrade default density (`size="default"`) from `size-9` / `h-9` (`36px`) → **`size-10` / `h-10` (`40px`)** (matching `AttachFilesButton` `size-10`, `PluginInputInstruments` `size-10`, and `StudentSendButton` `size-10` in `Composer` Row 2 with `0.00px` height variance!).
     - Keep `size="sm"` (`size-7` / `h-7`, `28px`) and `size="compact"` (`h-7`) aligned with `AttachFilesButton size="sm"` (`size-7`) inside compact docks and `SideChatComposer`.

#### Module Boundaries & Edge-Case Matrix (`C03`)
- **New/Modified Files (all `< 500 LOC`, 4-layer compliant):**
  - `src/core/keyboard.ts` (~340 LOC: `friendlyLabel`, `cheatGroup`, `modalPolicy`, `findKeymapConflict`, `formatBinding(binding, isMac)`, hardened `isTypingSurface`)
  - `components/platform/use-keymap.ts` (~55 LOC: `useKeymapRevision`, `useIsMac`, `useActionBinding`)
  - `components/ui/hint.tsx` (subscribes to `useActionBinding` — live updates on rebind!)
  - `components/keyboard-shortcuts.tsx` (modal-aware dispatch, dynamic CheatSheet, zero hardcoded Drawing Pad)
  - `components/session-controls-popover.tsx` (deletes false `"Mod+K · Shift+Tab"` tooltip; uses `useActionBinding`)
  - `components/settings/keyboard-section.tsx` (ungates 10 everyday actions inside Customize drawer, core+plugin conflict check)
  - `components/enter-submits.ts` (protects links/summaries/tabs/roles + dock focus safety)
  - `components/platform/voice-mic-control.tsx` (`size-10` / `h-10` default density parity)
  - `electron/menu.cjs` (`registerAccelerator: false` on History Back/Forward)
- **Edge Cases Covered:**
  - User presses `Alt+Left` inside `PathInput`, `CodeMirror`, `Settings` text field, or `GlobalSearchInput` in Electron Windows → cursor jumps word-left; History Back does NOT fire!
  - User clears `navigate-back` in Settings → neither `Alt+Left` nor `Cmd+[` navigates back.
  - User rebinds `toggle-dictation` to `Mod+B` → blocked inline with `"Conflicts with Curricula, Lessons, and Practice sidebar (Ctrl+B)"`; `Mod+B` is NOT silently stolen.
  - User rebinds `toggle-sidebar` to `Mod+Shift+L` → `RoomRail` `"Lessons"` tooltip and `?` CheatSheet update live without reload.
  - User opens `AssetFocusStage` (maximized diagram) and presses `?` or `Mod+B` → blocked cleanly; `0` / `+` / `-` / `Esc` stay owned by `AssetFocusStage`.
  - User opens `GlobalSearchDialog` (`Mod+K`) and presses `Mod+K` again → `toggle-self` cleanly closes search; pressing `?` while search input is unfocused does NOT open CheatSheet on top of search.
  - macOS SSR → renders `Ctrl+K` cleanly during SSR + hydration pass, upgrades to `⌘K` immediately on client mount with zero hydration warning.

- **Projected Post-Hardening SOTA Score (`C03`):** **`6.7 → 9.2 / 10`**

---

## 4. Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

Each proposal below specifies exact owning tracks, contract interfaces, and zero-ambiguity handoff boundaries.

### Seam A ↔ B (`C01`/`C03` × `C04`/`C05`/`C06`/`C07`)
- **Contract `AB-1` — Unified Composer & Attachment Surface Geometry (`C03` × `C04`):**
  - Track A guarantees Row 2 right-side instruments share exact `size-10` (`40×40px`, `rounded-[10px]`) geometry (`VoiceMicControl size="default"`, `AttachFilesButton size="md"`, `PluginInputInstruments size="md"`, `StudentSendButton size="md"`) with `0.00px` leftward mic-expansion drift.
  - Track B ensures Home (`home.tsx`) and `/chat/new` (`new-session.tsx`) mount `Composer` + `<AttachmentDraftProvider>` with `onPreview` and `onAnnotate` (matching `chat-dock-section.tsx`) and guards Home's Enter-at-rest against staged drafts/dictation.
- **Contract `AB-2` — Electron History Menu Accelerator Handoff (`C03` × `C05` × `C22`):**
  - Track A owns setting `registerAccelerator: false` on `History → Back` / `History → Forward` in `electron/menu.cjs` and gating `navigate-back` / `navigate-forward` in `KeyboardShortcuts` via `isTypingSurface(e)` + `modalPolicy` + user override respect.
  - Track B owns `NavigationHistoryProvider` browser-history sync, scroll restoration, and emitting `window.lh?.setHistoryNavState?.({ canGoBack, canGoForward })` so Track G (`electron/menu.cjs`) dynamically updates menu item `enabled` state.
- **Contract `AB-3` — Settings → Keyboard IA & Toggle Honesty (`C03` × `C07`):**
  - Track A ungates the 10 everyday optional shortcuts inside the collapsed `Customize shortcuts` drawer in `components/settings/keyboard-section.tsx` (zero increase in resting Settings density) and enforces `findKeymapConflict`.
  - Track B (`C07`) coordinates `jump-graph` action visibility/gating when `graph.enabled === false` (`KeyboardShortcuts` checks `graphEnabled` from Settings context and omits `jump-graph` from `CheatSheet` / `KeyboardSection` when Your Sky is disabled).
- **Contract `AB-4` — Global Elevation & Theme-Switch Contract (`C01` × `C05`/`C06`):**
  - Track A exports `Z_LAYERS` (`src/core/z-layers.ts`); Track B's `SidebarPanel` overlay (`z-30`/`z-40`), `AppNavigationBar` (`z-[45]`), `RoomLoadingShell` (`z-[25]`), and `RoomRail` (`z-50`) reference `Z_LAYERS` constants directly (zero magic numbers), guaranteeing `<Hint>` tooltips (`>= 180`) always paint above all shell chrome and popovers.
  - Track A's Paper-first `:root` + `.dark` separation aligns cleanly with Track B's `C06` fix for preserving custom light/dark themes on `RoomRail` toggle.

### Seam A ↔ C (`C01`/`C02` × `C08`/`C09`)
- **Contract `AC-1` — `SideThreadPopover` `InteractionLayer` Registration (`C01` × `C09`):**
  - Track A adds `kind: "floating"` to `InteractionLayers` and registers `SideThreadPopover` (`side-thread.tsx:549`) with `zIndex: Z_LAYERS.interactionBase + layer.order` + `<InteractionLayerOwner value={layer.id}>`, replacing hardcoded `zIndex: 60`.
  - Track C retains `SideThreadPopover`'s non-modal, draggable, persistent-under-whole-session-overlays semantics (`side-thread.tsx:476` — whole-session surfaces like `AssetFocusStage` stack above it via higher `layer.order` without closing it or losing its draft!).
- **Contract `AC-2` — Unified Learner Rendering Parity (`C02` × `C08`/`C09`):**
  - Main Board (`chat-transcript.tsx:305`), Thinking Notes (`thinking-block.tsx:107`), `AnsweredCard` (`answered-card.tsx:114,418,430`), and Side-Chat (`side-thread.tsx:336`) ALL render learner text through Track A's upgraded `<PathText>` + single-AST `InlineRichText` — delivering identical Student `--ink` bold/italic, code-before-math, lists/headings/blockquotes, and `FilePathChip`/`CitationChip` support across every learner surface.
  - Track C adopts `<ClassroomText variant="inline">` in `AnsweredCard` (retiring local `InlineMd`).
- **Contract `AC-3` — `[note:<id>]` & Dead Citation Pill Styling (`C02` × `C09`):**
  - Track C decides `[note:<id>]` gating and deleted-target status metadata (`resolvedStatus: "live" | "missing"` in `MarkdownReferenceContext`); Track A's `MarkdownLink` (`md-blocks.tsx:541-636`) renders missing targets in muted `--dust` non-interactive/honest styling with zero native `title=` attribute (`<Hint>` only).

### Seam A ↔ E (`C02` × `C13`/`C14`)
- **Contract `AE-1` — Composable Global Search `<mark>` + Rich Text (`C02` × `C14`):**
  - Track A owns the AST leaf-node `highlightQuery` pipeline in `InlineRichText` / `ClassroomText` and wires `HighlightedClassroomText` (`global-search-results.tsx:52`) to it — eliminating the underscore/`snake_case` highlight wipeout while keeping KaTeX math 100% intact.
  - Track E (`C14`) continues supplying clean `EnquiryHit.title` and `EnquiryHit.snippet` strings without stripping `_` or pre-injecting HTML `<mark>` tags.
- **Contract `AE-2` — Sky Peek, Panel & Chain Table Rendering Parity (`C02` × `C13`):**
  - Track A upgrades `SkyReferencePeek`, `ChatReferencePeek`, and `GraphContextCard` statements/excerpts to `variant="static-block"` inside `.lh-drawer-prose`, and removes `[&_[data-streamdown=inline-code]]:[color:inherit]` from `SkyIdeaPanel` and `ChainTableRow`.
  - Track A's `AssetFocusStage` trackpad pan-vs-pinch wheel helper (`src/core/wheel-gesture.ts`, ~45 LOC pure) is offered as a shared primitive for Track E's Your Sky canvas (`C13`) so zoom/pan feel is identical across maximized exhibits and Your Sky!

### Seam A ↔ G (`C01`/`C02`/`C03` × `C20`/`C21`/`C22`)
- **Contract `AG-1` — Plugin Code Blocks in `variant="static-block"` (`C02` × `C20`):**
  - Track A defaults `ClassroomText` `variant="static-block"` to `allowPluginCodeBlocks={true}` (opt-out strictly for `settings/prompt-text.tsx`), so `SourceReferencePeek` and dismissed `PluginQuestionPart` render `rich-code-blocks` (`tikz`/`smiles`/`abc`) identically to the main board without any plugin SDK breaking change.
- **Contract `AG-2` — Drawing Pad Shortcut Scoping & Reference Hints (`C03` × `C20`):**
  - Track A removes the hardcoded Drawing Pad `R`/`G`/`0` block from `components/keyboard-shortcuts.tsx:219-230` and adds an optional, backwards-compatible `referenceShortcuts?: readonly { label: string; binding: string }[]` field on plugin manifests (`apiVersion: 1` additive).
  - Track G (`C20`) updates `plugins/drawing-pad/manifest.json` to declare `R`/`G`/`0` via `referenceShortcuts` AND widens `undoAction`/`redoAction`/`toggleToolsAction`/`handAction` scope in `plugins/drawing-pad/src/main.ts:431-470` to include `"app"` (or `"draft"`) so Undo/Redo work on Home and `/chat/new`!
- **Contract `AG-3` — AST Guardrails & Breaking the 63-File `components/` Root Cycle (`C01`/`C02`/`C03` × `C21`):**
  - Track A places all new pure contracts (`z-layers.ts`, `inline-markdown-ast.ts`, `wheel-gesture.ts`) strictly in `src/core/` and new shared client hooks (`use-keymap.ts`, `modal-lifecycle.ts`) in `components/platform/` (zero imports from `components/room|sky|sidebar|home|curricula` or root cycle hubs!).
  - Track A explicitly **breaks 3 root-cycle edges** inside its owned files:
    1. Extract `KnowledgeConstellationIcon` / `CurriculaPathIcon` out of `components/room-rail.tsx` into leaf `components/ui/classroom-icons.tsx` (currently `md-blocks.tsx:32`, `global-search-results.tsx:21`, `sky-reference-peek.tsx:10`, `composer-actions.tsx:5` all import `components/room-rail.tsx`, dragging the entire rail/sidebar tree into the 63-file SCC!).
    2. Move `useKeymapRevision` out of `components/plugin-shortcuts.tsx` (which imports `usePlugins` → `plugin-manager`) into leaf `components/platform/use-keymap.ts` (zero plugin imports!).
    3. Keep `HostMarkdown` (`host-markdown.tsx:40` explicitly notes the existing cycle!) decoupled from plugin host internals via context injection only.
  - Track G (`C21`) wires `tests/ui-craft-guardrails.test.ts` into CI alongside `tests/react-hooks-rules.test.ts`.

---

## 5. Weave-Preservation Proof & Feature-Freeze Audit

### 5.1 Verification Against All 6 Non-Negotiable Weave Invariants (`§4.3`)

| # | Weave Invariant (`polish-beta-1-sota-ruminations.md` §4.3) | Track A Compliance Proof |
|---|---|---|
| **1** | **Zero Gamification & Zero Jargon** | Zero XP, streaks, confetti, loud colored banners, or developer terminology introduced. Whisper language tags on fenced code blocks use muted `--dust-faint` 11px mono text that yields on hover; `SessionControlsPopover` drops bogus shortcut jargon when unbound; `Settings → Keyboard` keeps resting Essentials minimal. |
| **2** | **Zero Pedagogy Lobotomy** | **0 prompt files touched**, **0 tool schemas altered**, `PREFIX_TOKEN_CEILINGS` and `sha256(systemPrompt + tools)` KV-cache invariance remain 100% untouched. |
| **3** | **Epistemic Honesty Over Convenience** | Eliminating false tooltips (`"Mod+K · Shift+Tab"`), eliminating raw LaTeX `title=` leaks, fixing `` `$foo` `` code-vs-math corruption, and restoring Student `--ink` on bold/italic directly strengthen visual & epistemic honesty on the classroom board. |
| **4** | **One Surface, One Authority** | Collapses two divergent Markdown/LaTeX parsers (`InlineRichText` vs `Streamdown`) + `AnsweredCard`'s 3rd `InlineMd` hack onto ONE CommonMark+math AST; collapses z-index islands onto ONE `Z_LAYERS` + `InteractionLayers` authority; collapses hardcoded shortcut labels onto ONE reactive `src/core/keyboard.ts` registry; shares `modal-lifecycle.ts` between `HostDialog` and `AssetFocusStage`. |
| **5** | **Strict Hexagonal Discipline (`eslint.config.mjs`, `< 1,000 LOC`)** | All new domain logic (`z-layers.ts`, `inline-markdown-ast.ts`, `wheel-gesture.ts`, `keyboard.ts` conflict checker) lives in pure `src/core/` (zero Node/DOM imports). All touched/created files stay strictly `< 700 LOC` (well below the 1,000-line ceiling). Actively severs 2 major edges (`room-rail.tsx` icon imports & `plugin-shortcuts.tsx` revision hook) contributing to the 63-file `components/` SCC. |
| **6** | **Local-First Sovereignty** | Zero new external network dependencies, zero telemetry, zero remote fonts/CDN links; uses `mdast-util-from-markdown` + `micromark-extension-math` already bundled locally in `package.json`. |

### 5.2 Feature-Freeze & Design Canon Compliance (`DESIGN.md` & `PRODUCT.md`)
- **Zero unapproved features:** No new rooms, no new settings knobs (only ungating existing core actions already in `KEYBOARD_ACTIONS` inside the existing `Customize shortcuts` drawer), no changes to benched `flashcards` or `competitive-arena`.
- **`DESIGN.md` zero-CLS & voice preservation:** Paper ↔ Chalk `0.00px` prose shift remains untouched; `0.00px` leftward mic expansion is preserved at the unified `size-10` height; `No-Kicker`, `One Primary Ink`, `Portal/WCO/No-Drag`, and `MOTION_CONTRACT` (`arrive`/`glide`/`exit` + dual OS/in-app Reduce Motion) are 100% preserved.

---

## 6. Phased Workstream Blueprint & `$0` Verification Matrix

All workstreams below are independently committable, strictly ordered by dependency, and certified by `$0` offline unit/AST/DOM/visual verification gates.

### Workstream Sequence

| Slice | Owning Cog(s) | Scope & Concrete Deliverables | Dependencies |
|---|---|---|---|
| **`A-WS1`** | `C01` + `G` seam | **Elevation Registry, Tooltip Stacking, Modal Parity & Icon Leaf Split:** Add `src/core/z-layers.ts`; extract `components/ui/classroom-icons.tsx` (breaking `room-rail.tsx` cycle); add `kind: "floating"` to `InteractionLayers`; update `TooltipContent` to compute dynamic `zIndex` above active popovers/floating layers; register `SideThreadPopover` (`floating`) & wrap `Sky/Chat/SourceReferencePeek` in `<InteractionLayerOwner>`; register `AssetFocusStage` as `kind: "modal"` + extract shared `components/platform/modal-lifecycle.ts`; strip `z-[60]` from `GlobalSearchDialog` and dead `zIndex: 60` from `AttachFilesButton`. | None (foundational) |
| **`A-WS2`** | `C01` | **Paper Fallback Symmetry, Pointer Law, Native `title=` Purge & AST Guardrails:** Split `tokens.css` into Paper `:root` + Chalk `.dark` (updating `resolveTheme(undefined)` → `Paper` while keeping `"default"` → Chalk); add `@layer base` enabled-button `cursor: pointer`; replace all 33+ native `title=` attributes with `<Hint>` (zero raw LaTeX leaks); align `BrandMark` & `plan-established` stroke to `1.75` and tag organic chalk SVGs with `data-organic-svg`; ship `tests/ui-craft-guardrails.test.ts`. | `A-WS1` |
| **`A-WS3`** | `C02` | **Single-AST Content Engine, Student `--ink` Fix & Universal Rendering Parity:** Build `src/core/inline-markdown-ast.ts` (`fromMarkdown` + `micromark-extension-math` + `gfmStrikethrough`, LRU cached, O(1) plain fast path); rewrite `InlineRichText` to consume it (removing inline color styles, matching `0.86em` `inline-code` plate + `1.04em` KaTeX, adding `highlightQuery` leaf-node `<mark>` support); tighten `unwrapBacktickedMath`; expand `hasBlockMarkdown` & wire `PathText` into `SideThreadBody`; retire `AnsweredCard`'s `InlineMd`; upgrade `Sky/ChatReferencePeek` & `GraphContextCard` to `static-block` + remove `--lh-ink-code` overrides in `SkyIdeaPanel`/`ChainTableRow`; enable `allowPluginCodeBlocks` by default in `variant="static-block"` (opt-out in `prompt-text.tsx`); add whisper code-language badge in `MarkdownCode`; fix `useSmoothStream` backtick-`$` holdback & `AssetFocusStage` trackpad pan-vs-pinch. | `A-WS1` |
| **`A-WS4`** | `C03` | **Single Reactive Keymap, Modal Gating, Electron Menu Handoff & Mic Parity:** Enrich `src/core/keyboard.ts` (`friendlyLabel`, `cheatGroup`, `modalPolicy`, `findKeymapConflict`, hydration-safe `formatBinding(b, isMac)`, refined `isTypingSurface`); create `components/platform/use-keymap.ts` (`useKeymapRevision`, `useIsMac`, `useActionBinding`); wire `<Hint>` to `useActionBinding`; delete false `"Mod+K · Shift+Tab"` tooltip in `SessionControlsPopover`; enforce `modalPolicy` + `?` `preventDefault()` + explicit-Clear respect in `KeyboardShortcuts`; auto-generate `?` `CheatSheet` from `KEYBOARD_ACTIONS` + plugin `referenceShortcuts` (removing hardcoded Drawing Pad); ungate 10 everyday shortcuts + add conflict checking in `Settings → Keyboard`; add `registerAccelerator: false` in `electron/menu.cjs`; harden `useEnterSubmits` for all interactive roles & dock focus; upgrade `VoiceMicControl` default size from `size-9` → `size-10`. | `A-WS1` (needs `AssetFocusStage` `kind: "modal"`) |

### `$0` Automated Verification Gates & Zero-Regression Checklist

| Gate Category | Automated Test / Command | Exact Assertions Verified |
|---|---|---|
| **Static Type & Boundary Gates** | `npm run typecheck`, `npx eslint .`, `npm run plugins:check-sdk` | `0` TS errors; `0` ESLint 4-layer / Scope Rule violations; `0` new circular imports (and confirmed reduction of `components/` root SCC); `0` non-test files `>= 1,000 LOC`. |
| **AST & CSS Guardrails (`C01`)** | `tests/ui-craft-guardrails.test.ts`, `tests/themes.test.ts` | `0` raw JSX `title=` on non-iframe HTML tags; `0` hardcoded `zIndex: <N>` / `z-[<N>]` outside `z-layers.ts`; `0` non-organic UI `<svg>` stroke drift; `:root` byte-identical to `themeVars(Paper, "light")` AND `.dark` byte-identical to `themeVars(Chalk, "dark")`; `resolveTheme("default") === Chalk` & `resolveTheme(undefined) === Paper`. |
| **Z-Index & Layering DOM Suite (`C01`)** | `tests/tooltip-mechanism.test.tsx`, `tests/interaction-layers.test.tsx`, `tests/asset-focus-stage.test.tsx` | Computed `zIndex` of `<Hint>` inside `SkyReferencePeek`, `SessionControlsPopover`, `MenuShell`, and `SideThreadPopover` strictly `>` container `zIndex`; `AssetFocusStage` sets `controller.getActiveModal() !== null`; `SideThreadPopover` stays persistent beneath `AssetFocusStage` and closes cleanly on leaf `Esc`. |
| **Single-AST Rendering & Highlight Suite (`C02`)** | `tests/classroom-text-contract.test.tsx`, `tests/render-md-blocks.test.tsx`, `tests/global-search-highlight.test.tsx`, `tests/cadenced-streaming.test.ts` | `` `$foo + $bar` `` renders `<code>`, never `.katex`; `**bold $x > 0$**` renders `<strong>` + `.katex` with NO inline `style.color` (inheriting Student `--ink` inside `.lh-student`); `PathText` renders `<ul>`/`<ol>`/`<blockquote>`/`<h1>` + `FilePathChip` identically on Main Board and Side-Chat; `HighlightedClassroomText` wraps `<mark>` on `snake_case_var` inside prose and `<code>` while leaving `$a_1$` KaTeX untouched; `variant="static-block"` mounts `PluginCodeBlock` (`allowPluginCodeBlocks !== false`); `MarkdownCode` renders whisper language label (`python`) without shifting height; `snapSafeRevealIndex` does not stall on `` `$foo` ``. |
| **Keymap, Hydration, Electron & Focus Suite (`C03`)** | `tests/keyboard-shortcuts.test.tsx`, `tests/keyboard-section.test.tsx`, `tests/enter-submits.test.tsx`, `tests/electron-menu.test.ts` | `SessionControlsPopover` renders zero `"Mod+K"` / `"Shift+Tab"` text under defaults and updates live on rebind; `<Hint action="toggle-sidebar">` updates DOM label immediately upon `KEYMAP_CHANGED_EVENT`; SSR `renderToString` matches initial client mount on simulated macOS (`navigator.platform = "MacIntel"`); global shortcuts blocked when `HostDialog` or `AssetFocusStage` is open; `?` calls `preventDefault()`; core rebind to bound core/plugin chord returns conflict error and refuses silent overwrite; all 10 everyday shortcuts visible in `Customize shortcuts` with `developerMode = false`; all 4 previously missing actions appear in `?` `CheatSheet` when bound; `electron/menu.cjs` History Back/Forward carry `registerAccelerator: false`; `useEnterSubmits` does not hijack `Enter` on focused `<a href>`, `<summary>`, or `[role="tab"]`; `VoiceMicControl` default button has `size-10` / `h-10` matching `AttachFilesButton` & `StudentSendButton`. |
| **Live Visual Smoke (`localhost:3000`)** | Chromium visual pass across Paper & Chalk, Desktop (`1440×900`), Split (`960×760`), Mobile (`390×844`), `200%` zoom, Reduce Motion | `0.00px` Paper ↔ Chalk shift; `0.00px` Composer Row 2 instrument alignment (`Mic`/`Attach`/`Draw`/`Send` all 40px); `<Hint>` visible cleanly above `SideThreadPopover` & `SkyReferencePeek`; Student `--ink` preserved on `**bold**` & lists in Lesson + Side-Chat; `0` console/hydration errors. |
