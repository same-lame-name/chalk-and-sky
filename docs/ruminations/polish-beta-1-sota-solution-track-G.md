# Chalk & Sky — Track G SOTA Architecture & Hardening Solution

> **Track:** **Track G — Plugin Platform & Core 3 Extensions (`C20`), Persistence/Performance/Maintainability (`C21`), Desktop Distribution, App Icons, Security & Git Public Readiness (`C22`)**  
> **Role:** Independent Principal Solution Architect (Track G)  
> **Date:** 2026-12-29  
> **Repository Baseline:** `chalk-and-sky` `main` @ `0fb3605` (`v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
> **Governing Rumination:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) *(Calibration Rubric, §1, §2, §3 Track G `C20`–`C22`, §4 `CW` & 6 Invariants, §5 Edges #4/#7/#8/#9, §6 Journeys 1/3/4, §7 Clusters P7–P9, §8 Checklist)*  
> **Architect Handoff Index:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md)  
> **Prior Quality Baseline:** [`code-quality-analysis.md`](./code-quality-analysis.md)  
> **Mode:** Read-only forensic audit & bottom-up SOTA design specification (`0` production files modified; `smoke-data/` untouched).

---

## Executive Summary & Projected SOTA Elevation

Track G owns the **load-bearing substrate** beneath Chalk & Sky's Quiet Study Desk: its Plugin Platform & Core 3 classroom instruments (`C20`), its local-first SQLite/module/build spine (`C21`), and its desktop icons, packaging, uninstaller, updater, security perimeter, and open-source release hygiene (`C22`).

Direct empirical verification against `main` (`0fb3605`) confirms that while commit `b470b4e` + `0fb3605` already closed several Beta-1 public-repo blockers drafted in the rumination (`THIRD-PARTY.md`, `README.md` v13 update, `package.json` metadata, `desktop-access.ts` copy, `drawing-pad` test TS error, and `competitive-arena/src/python-runner.ts` env scrubbing), **major P0/P1 defects remain live on `main` — including three newly discovered issues missed by the rumination**:

1. **P0 BYOK API Key Leak STILL LIVE** in `plugins/competitive-arena/src/external-contract.ts:62-67,71,250-254` (spreading raw `{ ...process.env }` into `probeCommand` and `launchExternalEditor`), plus shell-exported LLM API keys still passed to `scripts/browser_fetch.py` via `src/agent/tools/safe-fetch.ts:242`.
2. **Dead Legacy UserData Migration** in `electron/main.cjs:53-55` (calling `migrateLegacyUserDataDir()` without `legacyNames`, making it an unconditional no-op in addition to missing 3 state/credential files).
3. **`README.md` vs `electron-builder.yml` Platform Overpromise** (`README.md:107-108` documents macOS `.app` and Linux outputs for `dist:app`, while `electron-builder.yml` configures only Windows x64 and `build/` ships zero `.icns` or Linux PNG icons).
4. **Empirical Scale Proof on `smoke-data/workbench.db`:** The two largest chats in the entire database (`173` and `119` messages) are **Curriculum Architect (`Discuss`)** chats, which `app/curricula/[id]/page.tsx` hydrates 100% eagerly with zero `SSR_TAIL_LIMIT` — alongside `48` orphaned `graph_positions` rows (`29%` bloat) and `2–3×` full-transcript deserializations on `GET /api/chats/[id]?tailLimit=N`.

| Cog | Current SOTA (`main`) | Projected Post-Track-G SOTA | Primary Leverage |
|---|---:|---:|---|
| **`C20`** Plugin Platform & Core 3 Extensions (+ Benched Containment) | **5.9 / 10** | **9.2 / 10** | Fix `drawing-pad` hydration race + first-class Home vector drafts + undoable image/discard safety; resilient `rich-code-blocks` WASM worker + IndexedDB SVG cache + `min-band` TikZ + embedded TeX font export; `coding-questions` default-ON editor with 1-time local-exec consent + Windows tree/shim hardening; exclude benched Labs from default Beta-1 bundles + scrub `external-contract.ts`. |
| **`C21`** Persistence, Performance, Code Architecture & Maintainability | **7.4 / 10** | **9.2 / 10** | Strict $O(\text{limit})$ SQLite tail/SSR/Discuss/stats reads; WAL checkpoint + `PRAGMA optimize`; indexed/idle orphan-blob & `graph_positions` GC; dissolve 63-file `components/` SCC & 6 `src/` cycles; group 47-prop `ChatProps`; enforce plugin `tsc`/tests, `// @ts-check` on `electron/*.cjs`, `import/no-cycle`, and `exhaustive-deps` in CI; Windows process-tree shutdown. |
| **`C22`** Desktop Distribution, Icons, Installer/Uninstaller, Security & Git Public | **4.9 / 10** | **9.1 / 10** | Deterministic cross-platform icon pipeline (`.ico`, `.icns`, Linux PNGs, `favicon.ico`, `apple-touch-icon`, Tray, Paper-faithful mark); real GitHub Releases `publish:` feed + honest fallback UI; NSIS custom `.nsh` uninstaller data-retention prompt; Electron `safeStorage` encryption for Desktop BYOK & OAuth secrets; cross-platform macOS/Linux/Windows CI & signing hooks; clean public repo & streaming `browser_fetch.py`. |

---

## Section 1 — Independent Empirical Verification Ledger

Every claim from [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) (`C20`, `C21`, `C22`) was re-verified directly against `main` (`0fb3605`) and a read-only connection to `smoke-data/workbench.db`.

### 1.1 Corrected Claims (Already Fixed or Changed on `main` @ `0fb3605`)

| # | Rumination Claim | Verified Ground Truth on `main` (`0fb3605`) | Implication for Track G |
|---|---|---|---|
| **COR-1** | `plugins/competitive-arena/src/python-runner.ts:42-54` spreads `{ ...process.env }` leaking BYOK keys. | **Already fixed in `b470b4e`/`0fb3605`.** `python-runner.ts:34-59` now implements `buildSafePythonEnv()` with `ALLOWED_PYTHON_ENV_KEYS`, `SECRET_ENV_KEY_RE`, and `HOST_ENV_PREFIX_RE`. | **HOWEVER**, the exact same leak **still survives** in `plugins/competitive-arena/src/external-contract.ts:62-67` (see `NEW-1`). |
| **COR-2** | `plugins/drawing-pad/tests/frontend.test.ts:153` fails `tsc --noEmit` with `TS2532/TS2722`. | **Already fixed on `main`.** Line 153 now reads `f.interceptor()!.hasPendingInput?.(...)`. Direct execution of `node node_modules/typescript/bin/tsc --noEmit -p plugins/<id>/tsconfig.json` exits `0` for all 4 TS plugins (`coding-questions`, `competitive-arena`, `drawing-pad`, `rich-code-blocks`). | **Governance gap remains:** `tsconfig.json:45-50`, `package.json:22`, `scripts/verify-release.ts`, and `.github/workflows/ci.yml` still exclude `plugins/` from typecheck & tests. |
| **COR-3** | Missing consolidated root `THIRD-PARTY.md` / `NOTICE`. | **Already exists on `main`.** Root `THIRD-PARTY.md` (`2,260 bytes`) consolidates AGPL-3.0, upstream LearnHarness, CMU/Google fonts, image worker, built-in plugins, and key runtime packages. | Keep synced automatically via a CI check when plugin/dependency licenses change; audit completeness for `build-icons` / bundled `pdfjs-dist` WASM / `electron-updater`. |
| **COR-4** | Stale `README.md` (`v8`, Arena claim, missing `curl_cffi`); `"chalk-and-sky"` empty `homepage`, missing `repository`/`bugs`; `"Chalk & Sky"` vs legacy HTTP 403 strings in `desktop-access.ts`. | **Mostly fixed on `main`.** `README.md` documents `v13`, `curl_cffi`, `smoke-data/`, `dist:app`, and Core 3 vs Labs; `package.json` has `name: "chalk-and-sky"`, `homepage`, `repository`, and `bugs`; `src/server/desktop-access.ts:57,71` already uses `"Chalk & Sky"`. | **Residual defects:** `README.md:107-108` overpromises macOS/Linux `dist:app` outputs absent from `electron-builder.yml` (see `NEW-4`); `package.json:16` still sets `"private": true` (intentional for non-npm app, should be documented). |
| **COR-5** | `.impeccable/*` tracked at repo root; `scripts/__pycache__/` untracked; `29` `brainworkbench` residual references. | **Already cleaned on `main`.** `git ls-files` confirms `0` tracked `.impeccable/*` files; `scripts/__pycache__/` does not exist; repo-wide search for `brainworkbench` returns `0` matches. | Retain `.gitignore` coverage for `**/__pycache__/` and verify `AGENTS.md` + `/Users/amos` fixture scrub remain tracked below. |
| **COR-6** | `plugins/competitive-arena/seed/browser/browser_fetch.py` (344 LOC) drifted from `scripts/browser_fetch.py` (398 LOC). | **Synced to identical 398-LOC copies on `main`**, but still duplicated as two separate committed files instead of a single build-time copy. | Deduplicate via `plugins/competitive-arena/scripts/build.mjs` AND fix unbounded `resp.content` RAM buffering in the single source of truth. |
| **COR-7** | `45` files `>= 800 LOC`. | **Measured directly on `main`:** `38` files `>= 800 LOC` across `src/`, `components/`, `app/`, `electron/`, `lib/` (`18` in `900–999 LOC`, `0` `>= 1,000 LOC`), plus `2` Python files `> 1,000 LOC` in benched `plugins/competitive-arena/seed/` (`catalog.py` `1,368 LOC`, `arena.py` `1,199 LOC`). | Hard ceiling (`< 1,000 LOC`) holds for all non-benched TS/JS files, but 18 core controllers sit tightly packed at `907–987 LOC` (top: `session-model.ts:987`, `classroom-phrases.ts:986`, `chat-codec.ts:984`, `curriculum-mastery.ts:981`, `electron/main.cjs:975`). |

### 1.2 Newly Discovered Findings (Missed by Rumination)

| # | Severity | Cog | Location | Forensic Finding |
|---|---|---|---|---|
| **NEW-1** | **P0 Security** | `C20` / `C22` | `plugins/competitive-arena/src/external-contract.ts:62-67,71,250-254` | **`sanitizedEnv()` STILL spreads `{ ...process.env }`** and strips only `LH_DESKTOP_API_SECRET` and `LH_DESKTOP_SERVER`, leaking ALL reflected `auth.json` BYOK API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `DEEPGRAM_API_KEY`, etc.) into every `probeCommand()` (`python`, `g++`, `nvim`) and `launchExternalEditor()` (`cmd.exe`/`sh` + editor) child process. |
| **NEW-2** | **P1 Security** | `C22` / `C20` | `src/agent/tools/safe-fetch.ts:242`, `src/core/auth-env.ts:17-28` | `execPythonOnce()` invokes `scripts/browser_fetch.py` with `externalCliEnv(process.env)`. `externalCliEnv` strips `fillGap` keys from `auth.json`, **but preserves `realEnv` shell-exported LLM/cloud API keys** — giving a web-fetching Python subprocess credentials it never needs. |
| **NEW-3** | **P1 Packaging** | `C22` | `electron/main.cjs:53-55`, `electron/security-helpers.cjs:71-104` | **`migrateLegacyUserDataDir()` is an unconditional no-op in production:** `electron/main.cjs:54` calls `migrateLegacyUserDataDir({ appDataDir: appData, productName: PRODUCT_NAME })` without passing `legacyNames`, which defaults to `[]` at `security-helpers.cjs:71`. Even if populated, it omits `plugins-state.json`, `github-copilot-credentials.json`, and `xai-credentials.json`. |
| **NEW-4** | **P1 Honesty** | `C22` | `README.md:107-108` vs `electron-builder.yml:45-64` | `README.md` documents `dist/mac-arm64/Chalk & Sky.app` and `dist/linux-unpacked/chalk-and-sky` as outputs of `npm run dist:app`, while `electron-builder.yml` defines ONLY `win:` (no `mac:` or `linux:` config, no `build/icon.icns`, no Linux multi-size PNGs). |
| **NEW-5** | **P1 UX / Contract** | `C20` | `plugins/rich-code-blocks/manifest.json:14`, `src/main.ts:18` vs `docs/architecture.md:198` | `docs/architecture.md` and `components/plugin-code-block.tsx:159` both state `tikz` uses `min-band` (height-memory LRU for tall diagrams), **yet both `manifest.json:14` and `main.ts:18` still hardcode `"sizing": "fixed-band"`** — shrinking tall TikZ diagrams into the fixed viewport band and bypassing the LRU cache entirely! |
| **NEW-6** | **P2 Craft** | `C20` / `C01` | `plugins/drawing-pad/src/sheet-toolbar.ts:144-273` | 14+ interactive Drawing Pad controls set native HTML `.title = ...` attributes (`doneBtn`, `removeImgBtn`, `makeIconBtn`, swatches, weight buttons, zoom controls, `promptToggleBtn`), producing unstyled OS hover tooltips that clash with `DESIGN.md`. |
| **NEW-7** | **P1 Perf Proof** | `C21` | `smoke-data/workbench.db` (`chats`, `chat_messages`, `chat_tool_details`) | Direct read-only query proves the **two longest chats in real dogfooding** are `curriculum-architect` (`Discuss`) rooms (`173` msgs in *Mechanics*, `119` msgs in *DP*, ahead of the longest Lesson rooms at `109` and `106` msgs), directly amplifying `app/curricula/[id]/page.tsx`'s lack of `SSR_TAIL_LIMIT`. |
| **NEW-8** | **P2 Privacy** | `C22` | `electron/chatgpt.cjs:56-85`, `electron/subscription-store.cjs:30-56` | Plaintext secret storage on Windows is NOT limited to `auth.json`: `chatgpt-credentials.json`, `github-copilot-credentials.json`, and `xai-credentials.json` (all main-process-owned!) also persist raw OAuth `accessToken`/`refreshToken` JSON with POSIX `0o600` (ignored on NTFS). |

### 1.3 Confirmed Live Findings on `main` (`0fb3605`)

- **`C20` Confirmed:**
  - `drawing-pad`: First-stroke overwrite race (`main.ts:174-205` + `sheet.ts:396,449` where in-progress `active` stroke leaves `state.draft.hasInk === false`, allowing async `load-draft` → `sheets.hydrate()` to replace `draft.id`/pan/zoom and cause `flush()` to discard the stroke); silent destructive discard on `X`/`Esc` (`main.ts:294-332`); dead `Mod+Z`/`Mod+Shift+Z`/tools shortcuts on Home & `/chat/new` (`main.ts:431-470` scoped only to `{ sessions: DRAWING_SESSIONS }`); Home Done disposes before async `exportSheet()`, swallowing errors (`main.ts:251-278`) and rasterizing into a non-editable PNG (`home.tsx:351-363`); Home mode-switch throws `"Drawing session kind changed."` (`state.ts:96`); `annotateFromImage()` race on unready `state.draft` + non-undoable `pastedImage` (`main.ts:379-415`, `state.ts:242-250`); `redoStack` not persisted; whole-stroke-only eraser (`strokes.ts:154-174`); DPR capped at 2 with no `matchMedia` resolution listener (`sheet.ts:110,206`).
  - `rich-code-blocks`: `tex-runner.ts:53-57,74` calls `finish(..., true)` → `stopWorker()` → `worker.terminate()` on EVERY TeX syntax error or `checkSvgSize` rejection; `render.ts:6-27` `RenderCache` is in-memory-only (`32` entries / `8 MiB`, zero IndexedDB/disk persistence); `lib/svg-export.ts:24-26` explicitly omits TikZ TeX `@font-face` embedding on download.
  - `coding-questions`: `manifest.json:7` sets `category: "capability"`, so `src/server/plugin-slots.ts:34` (`manifest.category === "instrument"`) leaves it **disabled by default**, contradicting `PRODUCT.md:33`; zero OS sandboxing (`runner.ts:238-255`); Windows `taskkill /T /F` cannot reap orphaned grandchildren if root exits first (`runner.ts:276-282`) and `shell: false` fails on bare `.cmd`/`.bat` shims (`npm`, `npx`, `pytest.cmd`) on Node 20+ despite `runtime-probe.ts:43` already resolving `.CMD`/`.BAT`.
  - Benched Containment: `core-plugins.json` still builds & ships `competitive-arena` (`1,368 LOC` `catalog.py` + `1,199 LOC` `arena.py`) and untyped JS `flashcards` (`12` files, `2,259 LOC`, no `tsconfig.json`) into every packaged installer; `components/sky/sky-merge-dialog.tsx:305` still advertises `"Saved citations and Flashcards linked to either star stay connected."`; `src/server/plugin-host.ts` executes backend CJS directly in-process via `createRequire`.
- **`C21` Confirmed:**
  - `GET /api/chats/[id]?view=stats` (`app/api/chats/[id]/route.ts:45-50`) calls full `getChatForView(id)` just to return `turns` and `sessionCost`.
  - `GET /api/chats/[id]?tailLimit=N` (`route.ts:52-97`) calls `getChatForView(id)` (all messages + all heavy tool details), calls `getChatForView(id)` a **2nd time** when a plugin question/problem is pending, and calls `getChatTail(id)` a **3rd time**.
  - `app/chat/[id]/page.tsx:87,121-158` hydrates `rehydrateHeavyDetails: true` across ALL historical messages before slicing to `SSR_TAIL_LIMIT = 20`; `app/curricula/[id]/page.tsx:36,50-54` ships 100% of `architectChat.messages` with zero tail limit (`173` msgs in `smoke-data`).
  - Zero `PRAGMA wal_checkpoint` or `PRAGMA optimize` anywhere in `src/`.
  - `sweepOrphanBlobs()` (`src/store/sqlite/blobs.ts:450-518`) runs ONLY synchronously inside delete handlers, running 4 full-table `LIKE '%"blobId"%'` scans while its `5m` grace window causes freshly deleted blobs to leak indefinitely.
  - `smoke-data/workbench.db`: `165` `graph_positions` rows vs `117` live Sky nodes = **`48` orphaned rows (`29%`)**; `26` chats, `1,296` messages, `14` heavy tool details (`473,022 B`), `61` blobs (`22,464,409 B`).
  - `178` flat root files in `components/*.{ts,tsx}` (out of `380` total in `components/`), verified `curriculum-studio.tsx:5 → chat.tsx:17-18 → curricula/*` cycle & `src/core/plugin-questions.ts:7 ↔ plugin-submissions.ts:7` cycle (63-file `components/` SCC + 6 `src/` cycles per `code-quality-analysis.md`); `47`-prop `ChatProps` (`use-chat-room-model.ts:69-144`); `src/core/index.ts:54-55` consecutive duplicate `export * from "./unit-room-projection.ts"`.
  - `eslint.config.mjs` globally ignores `electron/**` (`19` files, `2,699 LOC`, zero `// @ts-check`) and lacks `import/no-cycle`, `react-hooks/exhaustive-deps`, and `@typescript-eslint/no-floating-promises`.
  - `electron/main.cjs:364-377` `killServer()` sends `SIGTERM` + 3s `SIGKILL` without Windows `taskkill /PID /T /F` (and its `setTimeout` cannot fire inside `process.on("exit")`).
- **`C22` Confirmed:**
  - Icons: `build/` has ONLY `icon.ico` and `icon.png` (`512px`); missing `build/icon.icns`, `build/icons/{16..512}x*.png`, `public/favicon.ico`, `app/apple-touch-icon.png`, and Electron Tray icon; `scripts/build-icons.mjs:27` uses fragile regex `/<g\b[^>]*>([\s\S]*?)<\/g>/i` and hardcodes a dark Chalk badge (`#242a26 → #181c1a`).
  - Installer/Updater/Uninstaller: `electron-builder.yml` defines ONLY Windows x64 (`nsis` + `dir`), zero signing config, **zero `publish:` block** (permanently disabling bundled `electron-updater` — `main.cjs:617` logs `"no update feed configured — updater disabled"`), and standard NSIS with zero uninstaller prompt/option for `%APPDATA%\Chalk & Sky\`.
  - Git Public & Security: `AGENTS.md` is 17-line Next.js boilerplate; `tests/fixtures/golden-data/chats/chat_mv27rrra_feff23b6.json:3055-3298` and `jobs/job_mv28tfii_2a54290a.json:12` carry `/Users/amos/Downloads/test_session/`; `scripts/browser_fetch.py:326` buffers full `resp.content` before checking `max_bytes`; `electron/security-helpers.cjs:16-24` allows `'unsafe-inline'` in `script-src` and `style-src`; `src/server/desktop-access.ts:68-73` allows browser-only mutating requests when *both* `Origin` and `Sec-Fetch-Site` are absent; `.github/workflows/ci.yml` skips plugin `tsc`, plugin tests, macOS, and Electron packaging smoke.

---

## Section 2 — Explicit Cheque & Accountability Resolution Table

Every broken promise, P0 security seam, Accountability Question (`C20`–`C22`), and Beta-1 Checklist item (`App Experience #11, #14–#17`, `Home #6`) receives an explicit disposition and first-principles engineering decision.

### 2.1 Cog `C20` — Plugin Platform & Core 3 Extensions (+ Benched Containment)

| Item / Accountability Q | Disposition | First-Principles Architecture Decision (Challenging Nudges Where Needed) |
|---|---|---|
| **C20-Q1 (`drawing-pad`):** First-stroke drop, silent `X`/`Esc` discard, dead Home shortcuts, Home PNG flattening & mode-switch crash, `annotateFromImage` race, non-undoable image, DPR blind spot. | **Harden to SOTA** | **1.** Add `state.hasActiveGesture` + `state.touched` flag set synchronously on `pointerdown`/paste/drop/annotate so async `load-draft` NEVER clobbers an active stroke (`hydrateSession` aborts if `touched \|\| hasInk`). **2.** Replace silent destructive `X`/`Esc` discard with **Zero-Loss Closure**: if unmodified vs snapshot, close immediately; if modified, show a calm inline 2-action bar (`Keep sketch` [primary] / `Discard changes` [danger])—never wipe ink silently. **3.** Extend `Mod+Z`/`Mod+Shift+Z`/tool shortcuts to include `draft` surface (`scope: { sessions: DRAWING_SESSIONS, allowDraft: true }`) so Home & `/chat/new` have full Undo/Redo. **4.** Promote Home & `/chat/new` Draw onto the **exact same `PluginPendingAttachment` vector-draft lifecycle** as active rooms (mutably updating `draft:*` sheet `kind` on mode switch instead of throwing `"Drawing session kind changed."`, rasterizing lazily on Send with surfaced error notices). **5.** Unify `UndoEntry` union (`Stroke \| PastedImageOp \| Clear`) so `setPastedImage`/remove/annotate are 100% undoable, queue `annotateFromImage` until draft initializes, add `matchMedia(resolution)` DPR listener (up to `3×`), and replace 14 native `.title=` attrs with styled tooltips. *(Pixel/partial eraser explicitly **Deferred Post-Beta-1**; whole-stroke vector eraser with 120 FPS culling is Excalidraw-idiomatic and preserves clean Undo.)* |
| **C20-Q2 (`rich-code-blocks`):** Killing warm WASM TeX worker on syntax errors; in-memory-only `RenderCache`; TikZ `fixed-band` shrink; TikZ SVG TeX font loss. | **Harden to SOTA** | **1. Worker resilience (challenging naive "never terminate"):** Emscripten WASM heap can corrupt on infinite loops/OOM. Separate *clean* rejections (`checkSource`, `checkSvgSize`, non-fatal TeX syntax errors returning structured `error` with clean exit) from *fatal* traps (`timeout`, `AbortError` mid-compile, `onerror`, `onmessageerror`, WASM `RuntimeError`). Keep the worker alive on clean syntax errors (re-using fetched `BrowserResourceLoader` asset cache & compiled WASM module); terminate & respawn ONLY on timeout/abort/WASM trap. **2. Persistent IndexedDB cache:** Layer a bounded IndexedDB store (`chalk-and-sky-rcb-v1`, 256 entries / 32 MiB LRU, keyed by `sha256(pluginVersion + language + source)`) behind the L1 in-memory `RenderCache`, giving `< 5 ms` instant revisits across reloads. **3. Fix `tikz` sizing contradiction (`NEW-5`):** Change `tikz` in `manifest.json:14` and `main.ts:18` from `fixed-band` to `min-band` (matching `docs/architecture.md:198` and activating the existing 128-entry `rem` height-memory LRU). **4. Exported SVG fonts:** In `lib/svg-export.ts`, detect referenced `rich-code-blocks-font-*` faces and embed base64 `@font-face` WOFF2 rules for ONLY the used faces on download. |
| **C20-Q3a (`coding-questions`):** Disabled by default (`category: "capability"` vs `PRODUCT.md:33`); zero OS sandboxing; Windows process-tree & `.cmd`/`.bat` shims. | **Harden to SOTA** *(Challenge applied)* | **First-principles challenge to naive "just flip to instrument":** Silently auto-enabling unsandboxed local test execution for non-coding learners violates least-privilege security. **Two-tier SOTA posture:** (a) Promote `coding-questions` to **default-enabled (`category: "instrument"`)** so every learner gets rich CodeMirror 6 coding exercises out of the box (100% `PRODUCT.md:33` parity), **AND** gate local test execution behind an explicit 1-time user trust consent (`allowLocalExecution: false` default → calm 1-click *"Run tests locally with your installed tools (unsandboxed)"* consent card persisted in plugin settings; before consent, coding exercises still work cleanly with AI/code review!). (b) Harden `runner.ts`: resolve Windows `.cmd`/`.bat` shims via existing `resolveExecutableOnPath()`, wrapping ONLY validated `.cmd`/`.bat` paths via `cmd.exe /d /s /c` with strict metacharacter rejection (`shellQuoteWin32`), and route process teardown through shared `killProcessTree()` (Win32 Job Object helper or immediate `taskkill /T /F` on spawn-time PID tracking). *(Full container/VM OS sandboxing explicitly **Deferred Post-Beta-1** and honestly disclosed in consent & Settings copy.)* |
| **C20-Q3b (Benched Containment):** `competitive-arena` P0 env key leak (`external-contract.ts` + `python-runner.ts`), `browser_fetch.py` duplication, benched plugins shipping in every installer, `SkyMergeDialog` Flashcards copy leak, host in-process trust boundary. | **Harden + Simplify / Descope Honestly** | **1. Immediate P0 fix:** Replace `sanitizedEnv()` in `plugins/competitive-arena/src/external-contract.ts:62-67` with the shared allowlist + `SECRET_ENV_KEY_RE` scrubber (identical to `buildSafePythonEnv()`), and deduplicate `browser_fetch.py` at build time in `plugins/competitive-arena/scripts/build.mjs`. **2. Packaging containment (Beta-1 Feature Freeze):** Split `core-plugins.json` into **`core`** (`["coding-questions", "drawing-pad", "rich-code-blocks"]` — shipped in all Beta-1 installers) and **`labs`** (`["competitive-arena", "flashcards"]` — excluded from default Beta-1 installers unless built with `LH_INCLUDE_LABS=1` in dev). **3. UI copy purge:** Gate `"and Flashcards"` in `components/sky/sky-merge-dialog.tsx:305` dynamically on whether `flashcards` is enabled (showing `"Saved citations linked to either star stay connected."` by default). **4. Host trust model:** Document honestly that `apiVersion: 1` backend plugins are **trusted local code** (VS Code Extension Host parity is **Deferred Post-Beta-1**), gated behind Developer Mode + `PLUGIN_TRUST_WARNING` for community plugins. |

### 2.2 Cog `C21` — Persistence, Performance, Code Architecture & Maintainability

| Item / Accountability Q | Disposition | First-Principles Architecture Decision |
|---|---|---|
| **C21-Q1 (SQLite O(limit) Perf):** `getChatForView` 2–3× redundant full deserialization on `?tailLimit=N`, `?view=stats`, SSR `/chat/[id]`, and Discuss `/curricula/[id]`. | **Harden to SOTA** | Add 3 purpose-built single-transaction store queries: **`getChatStats(id)`** (reads `chat_turns_usage` + `chats.kind` only, `< 0.3 ms`), **`getChatTailView(id, { limit, beforeSeq })`** (fetches exact tail slice snapped to turn boundary + `chat_tool_details` **ONLY** for tail `tool_call_id`s + cached/lightweight prefix projection metadata without decoding prefix `>16 KB` tool details), and **`getChatPrefixMeta(id, beforeSeq)`** (lightweight SQL projection over `role`, `custom_type`, `body_json` only for non-heavy structural markers). Apply `SSR_TAIL_LIMIT = 20` identically to `app/curricula/[id]/page.tsx` (Discuss), cutting hydration cost on the 173-msg and 119-msg Architect chats by ~85%. |
| **C21-Q2 (Architecture & Cycles):** 63-file `components/` SCC across 178 flat root files; 6 `src/` cycles; 47-prop `ChatProps`; 18 files at `900–987 LOC`; duplicate export `src/core/index.ts:54-55`. | **Harden to SOTA** | **1.** Dissolve the 63-file SCC in 3 deterministic waves: (a) invert `chat.tsx → curricula/*` dependency via slot props (`EmbeddedChat` / `ChatRoomShell` receives `CurriculumContextCard` & `PracticeAgendaPanel` from `app/` or `curricula/` instead of importing them); (b) move shared UI/hooks out of flat `components/*.tsx` into `components/platform/` (`navigation-*`, `plugin-*`, `attachment-*`, `composer-*`, `file-drop-*`, `markdown-*`, `dialogs/`) and feature-local files into `room/`, `sky/`, `sidebar/`, `home/`, `curricula/`, `settings/`; (c) break all 6 `src/` cycles via leaf helper extraction (`src/core/plugin-json.ts`, `src/core/native-message-predicates.ts`, `src/store/sqlite/fts-helpers.ts`, etc.). **2.** Group `ChatProps` (47 flat props) into 6 typed sub-objects (`session`, `initialData`, `chrome`, `curriculum`, `callbacks`, `lifecycle`). **3.** Remove duplicate export at `src/core/index.ts:54-55`. **4.** Refactor top 900–987 LOC controllers to target `<= 650 LOC` (`< 1,000 LOC` hard CI ceiling). |
| **C21-Q3 (Lifecycle, Types & CI):** Missing `wal_checkpoint`/`PRAGMA optimize`; unscheduled `LIKE`-scanning `sweepOrphanBlobs`; 48 orphan `graph_positions`; Windows `killServer()` tree leak; `plugins/` excluded from `tsc`/CI; 19 untyped `electron/*.cjs`; missing ESLint rules (`import/no-cycle`, `exhaustive-deps`, `no-floating-promises`); brittle Turbopack `outputFileTracingIncludes`. | **Harden to SOTA** | **1. SQLite maintenance:** Add idle `PRAGMA wal_checkpoint(PASSIVE)` (every 5 min idle or WAL `> 4 MiB`) + clean shutdown `PRAGMA wal_checkpoint(TRUNCATE)` & `PRAGMA optimize`. **2. Indexed Blob & Position GC:** Introduce `blob_refs` index table (`schema v14` — or scheduled async idle sweeper with `graceMs: 60_000` if schema freezes at `v13`), removing 4 synchronous `LIKE` scans from HTTP `DELETE` hot paths; prune orphaned `graph_positions` inside all node/chat/source delete & merge transactions + one-time startup sweep (clearing all `48` orphans). **3. Shared `killProcessTree()`:** Deterministic Windows `taskkill /PID /T /F` (sync in `process.on("exit")`, async in `before-quit`/`killServerAsync`) + POSIX `-pid` group kill across Electron, `coding-questions`, and Track F bridges. **4. Static & CI gates:** Add `npm run typecheck:plugins` + `npm run test:plugins` + `npm run typecheck:electron` (`tsconfig.electron.json` with `checkJs: true` + `// @ts-check` on all 19 `electron/*.cjs`), enable `import/no-cycle` + `react-hooks/exhaustive-deps` + `@typescript-eslint/no-floating-promises` in `eslint.config.mjs`, and pin a Turbopack trace manifest test verifying every `outputFileTracingIncludes` entry exists. *(Migrating benched `flashcards` to TS is **Deferred Post-Beta-1** while benched.)* |

### 2.3 Cog `C22` — Desktop Distribution, App Icons, Installer/Uninstaller, Security & Git Public Readiness

| Item / Accountability Q | Disposition | First-Principles Architecture Decision |
|---|---|---|
| **C22-Q1a (OS Matrix & Signing):** Windows-only installer; `README.md` overpromising macOS/Linux; unsigned SmartScreen warning. | **Harden to SOTA** *(Honest matrix)* | **Explicit Beta-1 Tiered OS Matrix:** **Tier 1 (CI-built, packaged & smoke-tested):** Windows x64 (`nsis` + `dir`), macOS arm64 + x64 (`dmg` + `zip`, `entitlements.mac.plist`), Linux x64 (`AppImage` + `deb`). **Signing posture:** Wire zero-secret-safe conditional signing/notarization hooks in `electron-builder.yml` + release workflow (Azure Trusted Signing / `CSC_LINK` on Win; Apple Developer ID + `notarize` on macOS when secrets exist), AND publish transparent unsigned-build verification instructions + SHA-256 `SHA256SUMS.txt` in GitHub Releases until org code-signing certificates are provisioned. |
| **C22-Q1b (App Icons):** Missing `.icns`, Linux PNGs, `favicon.ico`, `apple-touch-icon.png`, Tray; dark badge vs Paper default; regex SVG parser. | **Harden to SOTA** | Rewrite `scripts/build-icons.mjs` using deterministic XML/DOM parsing (`linkedom`, already in `package.json`!) over `app/icon.svg` to generate: (a) `build/icon.ico` (`16..256px`), (b) `build/icon.icns` (pure-JS ICNS encoder for `ic07`–`ic10`/`ic13`/`ic14`, zero macOS-only `iconutil` dependency!), (c) `build/icons/{16,24,32,48,64,128,256,512}x*.png`, (d) `build/icon.png` (`512px`), (e) `public/favicon.ico` (`16,32,48px`) + `app/apple-touch-icon.png` (`180px`), (f) `build/trayTemplate.png` (macOS monochrome template) & `build/tray.png`. **Badge aesthetic:** Warm archival Paper-inspired squircle (`#f7f4ec` with `#454fc8` indigo constellation + subtle `#948a77` hairline border) OR high-contrast dual-legible warm slate-indigo mark verified on both light and dark Windows/macOS/Linux taskbars (recommend warm Paper squircle `#f7f4ec` with crisp `#454fc8` mark + `#d8d1c2` border to match Paper default brand!). |
| **C22-Q1c (Auto-Updater & Uninstaller & Migration):** Missing `publish:` disables `electron-updater`; NSIS abandons `%APPDATA%` + plaintext keys; `migrateLegacyUserDataDir` dead & incomplete. | **Harden to SOTA** | **1. Auto-Updater:** Add `publish: [{ provider: "github", owner: "same-lame-name", repo: "chalk-and-sky", releaseType: "release" }]` to `electron-builder.yml` so tagged releases generate `app-update.yml`, `latest.yml`, `latest-mac.yml`, `latest-linux.yml` and `electron-updater` works end-to-end; in unpackaged/local `--dir` builds without `app-update.yml`, keep `updateState = "disabled"` and display calm honest status in Settings → General (*"Manual build — automatic updates apply to official GitHub releases."*). **2. NSIS Custom Uninstaller (`build/installer.nsh`):** Add a clean, unchecked-by-default uninstaller checkbox: *"Also remove my Chalk & Sky study library, Your Sky data, and saved API keys (`%APPDATA%\Chalk & Sky`)"* — keeping learner data safe by default while offering honest 1-click full scrub! **3. Legacy Migration:** Either supply explicit `legacyNames: ["LearnHarness", "brainworkbench"]` in `electron/main.cjs:54` AND add `plugins-state.json`, `github-copilot-credentials.json`, `xai-credentials.json` to `security-helpers.cjs:83`, OR delete `migrateLegacyUserDataDir` cleanly if Beta-1 is a clean-slate public brand launch *(Recommend keeping with complete file list + explicit `["LearnHarness"]` only, so upstream migrators never lose data)*. |
| **C22-Q1d (Security Hardening):** Plaintext `auth.json` + OAuth JSON on Windows; `browser_fetch.py` OOM buffering; loopback CSP `'unsafe-inline'`; browser-only missing `Origin`+`Sec-Fetch-Site` CSRF edge; `safe-fetch.ts` env keys. | **Harden to SOTA** | **1. Electron `safeStorage` Vault:** Encrypt `chatgpt-credentials.json`, `github-copilot-credentials.json`, `xai-credentials.json` directly in Electron main process via `safeStorage` (DPAPI on Windows, Keychain on macOS, Secret Service on Linux), AND add a main-process `electron/auth-vault.cjs` IPC broker for Desktop BYOK `auth.vault.json` (auto-migrating plaintext `auth.json` on first desktop boot; keeping `0o600` `auth.json` strictly for web/dev mode). **2. Streaming `browser_fetch.py`:** Switch `session.get(..., stream=True)` + `iter_content(chunk_size=65536)` enforcing `max_bytes` incrementally before decoding, AND pass a strict allowlist env (`buildSafeHelperEnv()`, zero LLM keys) from `src/agent/tools/safe-fetch.ts`. **3. Loopback CSP:** Add per-request cryptographic nonce in `proxy.ts` (`x-nonce` header) to tighten Desktop `script-src` to `'self' 'nonce-...' 'wasm-unsafe-eval' blob:` (eliminating `script-src 'unsafe-inline'` while retaining `style-src 'self' 'unsafe-inline'` for React/KaTeX). **4. Browser-Only Write Protection:** Require a same-origin custom header (`x-chalk-csrf: 1`, automatically attached by a thin client fetch wrapper or `Origin`/`Sec-Fetch-Site` presence) on browser-only mutating `/api/*` requests — OR explicitly require `Origin` or `Sec-Fetch-Site === "same-origin"` when `Content-Type` is not `application/json` (closing HTML form / `sendBeacon` simple-request CSRF while allowing explicit local `curl` scripting when `LH_ALLOW_HEADLESS_API=1`). |
| **C22-Q2 (`learnharness` Compatibility vs Public Cleanup):** Which `learnharness` identifiers stay vs clean; `/Users/amos` fixture; `AGENTS.md`. | **Simplify & Document Honestly** | **KEEP STABLE for Beta-1 compatibility** (documenting in `docs/compatibility.md` / `CONTRIBUTING.md`): `LH_DATA_DIR`, `LH_AUTH_FILE`, `LH_IGNORE_ENV_KEYS`, `LH_ALLOWED_HOSTS`, `LH_UPDATE_FEED`, `learnharness-plugin-api` (plugin SDK v1 contract), `x-learnharness-*` internal HTTP headers, `mcp__learnharness__*` MCP bridge namespace, `lh-citation://` persisted citation URIs, `__learnharness_custom_provider_binding`. **CLEAN BEFORE PUBLIC BETA-1:** (a) scrub `/Users/amos/Downloads/test_session` in `tests/fixtures/golden-data/**` to `/tmp/sample_session`; (b) replace boilerplate `AGENTS.md` with Chalk & Sky's real 4-layer architecture, commands, and non-negotiable invariants; (c) verify zero user-facing `"LearnHarness"` strings remain anywhere in UI/HTTP/installer copy. |
| **C22-Q3 (CI Regression Enforcement):** CI misses plugin `tsc`, plugin tests, Electron typecheck, macOS, and packaging smoke. | **Harden to SOTA** | Expand `.github/workflows/ci.yml` into 4 parallel jobs: `quality` (root + plugins + Electron `tsc`, `eslint`, `plugins:check-sdk`, `electron:check-deps`, root + plugin unit tests, `verify:release local --skip-smoke`), `standalone` (`windows-2025`, `ubuntu-24.04`, `macos-15` matrix running `build:server`, `smoke:providers`, `smoke:server`), `package-smoke` (`windows-2025`, `macos-15`, `ubuntu-24.04` running `npm run dist:app` and asserting binary/icon/updater manifest integrity), and `release.yml` (tag-triggered signed/checksummed GitHub Release draft + `verify-release.ts verify`). |

---

## Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C20`, `C21`, `C22`)

### 3.1 Cog `C20` — Plugin Platform (`apiVersion: 1`) & Core 3 Extensions (+ Benched Containment)

#### A. `drawing-pad` — Excalidraw-Grade Vector Sketchpad Craft

**Root Cause of the First-Stroke Drop (`plugins/drawing-pad/src/main.ts:174-205` & `sheet.ts:396,449`):**
```
t=0ms   toggle() → mountSurface() creates empty state.draft (id=1, hasInk=false)
        toggle() → hydrateSession() fires async ctx.call("load-draft")
t=30ms  Learner starts drawing first stroke → sheet.ts stores it in closure `active` (activeDraftId=1)
        state.draft.hasInk is STILL false (stroke not committed until pointerup!)
t=65ms  load-draft resolves with old saved draft → main.ts checks `!state.draft?.hasInk` (TRUE!)
        sheets.hydrate() overwrites state.draft (revision++, strokes=saved, pan, zoom)
t=240ms Learner lifts pen → flush() either appends onto overwritten strokes OR drops stroke on id mismatch!
```

**SOTA Architecture (`plugins/drawing-pad/src/`):**
1. **Gesture-Safe Hydration Barrier (`state.ts`, `main.ts`, `sheet.ts`):**
   - Add `activeGesture: boolean` and `userTouched: boolean` flags to `SessionSheet` (set synchronously on `pointerdown`, `paste`, `drop`, or `annotateFromImage`).
   - `Sheets.hydrate()` refuses to overwrite whenever `state.userTouched || state.activeGesture || state.draft?.hasInk` is true.
   - Eagerly trigger `hydrateSession()` on room mount (already partially done via `hasPendingInput`, but now also guarded by an in-flight `Promise` per `sessionId` so `toggle()` awaits a bounded `40ms` fast-path before falling back to empty canvas — eliminating races on local SQLite/disk reads which complete in `< 3ms`).
2. **Zero-Loss Closure (`X`/`Esc` vs `Done`):**
   - Track `isDirty(state, initialDraftSnapshot)` via `sheets.signature(state) !== initialSignature`.
   - Clicking `X` or pressing `Esc`:
     - If `!isDirty`: close immediately (`0ms` friction).
     - If `isDirty`: display a calm, WCO-safe inline confirmation strip anchored top-right inside Drawing Pad (`"Keep your sketch changes?"` with **`Keep sketch`** [primary `--ink`], **`Discard`** [`--miss`], and **`Continue drawing`** [ghost, `Esc`]). No browser `confirm()`, zero silent stroke loss.
3. **First-Class Vector-Editable Draw on Home & `/chat/new` (`main.ts`, `state.ts`, Track B seam):**
   - Relax `SessionSheet.kind` mutation guard (`state.ts:96`): for ephemeral draft sheets (`id.startsWith("draft:")`), allow `state.kind = kind` seamlessly when the learner toggles `[Curriculum | Lesson | Practice]` on Home — never throwing `"Drawing session kind changed."`.
   - Retire immediate async PNG flattening in `close()` (`main.ts:251-278`). Instead, expose Home & `/chat/new` draft sketches through the **exact same `pendingAttachment` / `AttachmentTray` contract** (`onOpen` re-opens the live vector canvas; `onRemove` clears the draft; `onPreview` opens `<AssetFocusStage>`).
   - Rasterize via `exportSheet()` strictly once at Send time (inside `SessionStarter` / `createCurriculumFromDraft`), surfacing any export error explicitly via `lh:file-action-notice` while keeping the vector draft intact.
4. **Universal Draft Shortcuts & Undoable Image Operations:**
   - Extend `PluginActionShortcutScope` additively in `src/core/plugin-shortcuts.ts` with `allowDraft?: boolean` (or `appPaths?: readonly string[]`), and register `undo`, `redo`, `toggle-pen-eraser`, and `hand` with `allowDraft: true` so `Mod+Z`/`Mod+Shift+Z` work identically on Home and `/chat/new`.
   - Replace `strokes: Stroke[]` history with a discriminated `CanvasOp` log (`StrokeOp | SetImageOp | ClearOp`) so `setPastedImage`, `removeImage`, and `annotateFromImage` are 100% undoable/redoable.
   - Fix `annotateFromImage()` race: pass `pendingImageDataUrl` into `mountSurface` / `sheets.create` directly instead of checking `!state.draft` after async `img.decode()`.
   - Add `window.matchMedia(\`(resolution: \${dpr}dppx)\`)` listener in `sheet.ts` (re-binding on change, DPR cap raised to `3` for Retina/HiDPI clarity) and replace all 14 native `.title = ...` attributes in `sheet-toolbar.ts` with clean `[data-tooltip]` / host `<Hint>`-styled hover labels (`C01` parity).

#### B. `rich-code-blocks` — Resilient WASM Worker, IndexedDB Cache, `min-band` TikZ & Font-Complete SVG Export

1. **Two-Class WASM TeX Recovery (`plugins/rich-code-blocks/src/tex-runner.ts` & `tex-worker.ts`):**
   - Classify worker outcomes explicitly in `{ id, svg } | { id, error, fatal: boolean }`:
     - **`fatal: false` (Keep Worker Warm):** Input size/empty validation errors (`checkSource`), `checkSvgSize` limit errors, and clean TeX syntax/package diagnostics caught inside `tex-worker.ts` where the worker remains responsive. After a syntax error, `tex-worker.ts` validates the WASM module is still callable (or re-instantiates from the already-compiled `WebAssembly.Module` + cached `BrowserResourceLoader` memory map in `< 80 ms` without killing the worker thread or re-fetching assets).
     - **`fatal: true` (Terminate & Respawn):** `TEX_TIMEOUT_MS` exceeded (`10s`), mid-compile `AbortError`, `worker.onerror`, `worker.onmessageerror`, or Emscripten `WebAssembly.RuntimeError` (heap OOB/unreachable).
   - Add an idle worker hibernation timer (`5 min` with zero jobs) so long sessions without TikZ release WASM memory cleanly.
2. **Two-Tier Persistent Render Cache (`plugins/rich-code-blocks/src/render.ts`):**
   - Keep L1 in-memory LRU (`64` entries / `12 MiB`) for synchronous hits.
   - Add L2 **IndexedDB** (`chalk-and-sky-rcb-cache-v1`, object store `svgs`, max `256` entries / `32 MiB`, LRU eviction by `lastUsedAt`), keyed by `${PLUGIN_CACHE_VERSION}:${language}:${fnv1a64(source)}`.
   - Security invariant: store **raw SVG output** and still pass every L2 cache hit through `checkSvgSize()` + `sanitizeSvg()` (fast `< 2ms` XML `DOMParser` allowlist) so tampered browser storage can never bypass XSS sanitization.
   - **Performance budget:** Revisiting a lesson with 10 TikZ diagrams drops from `~12–20s` serial WASM recompilation to **`< 40 ms`** total!
3. **Fix TikZ Sizing Contradiction (`manifest.json:14`, `main.ts:18`):**
   - Switch `tikz` from `sizing: "fixed-band"` to `sizing: "min-band"`, restoring natural diagram aspect ratios without forced shrinking and activating `components/plugin-code-block.tsx:161`'s existing 128-entry `rem` height-memory LRU (`0.00px` CLS on revisit).
4. **Authentic TeX Fonts in Exported TikZ SVGs (`lib/svg-export.ts`):**
   - Add an optional `embedReferencedFonts?: boolean` step in `serializeStandaloneSvg()` (enabled for `language === "tikz"`).
   - Scan the cloned SVG for `font-family` values matching `/rich-code-blocks-font-[a-z0-9_-]+/i`, resolve their `CSSFontFaceRule` `src` URLs from `document.styleSheets` (same-origin plugin assets only, bounded `<= 512 KiB` total), fetch & base64-encode ONLY the used WOFF/WOFF2 font subsets into an inline `<style>` inside `<defs>`. External viewers (Edge, Preview, Inkscape, Illustrator) now render crisp Computer Modern math glyphs.

#### C. `coding-questions` — Default-ON Calm Posture, Explicit Local-Execution Consent & Windows Robustness

1. **Default-Enabled with Two-Tier Execution Safety (`manifest.json`, `backend.ts`, `settings.ts`, `main.ts`):**
   - Change `plugins/coding-questions/manifest.json` `"category"` from `"capability"` to `"instrument"` so fresh installs automatically enable `coding-questions` (`PRODUCT.md:33` parity).
   - Add persisted setting `allowLocalTestExecution: boolean` (default **`false`** on fresh installs; preserved as `true` for existing users who already ran tests).
   - **Behavior when `allowLocalTestExecution === false`:** Learners still receive rich CodeMirror 6 syntax-highlighted coding questions & problems, and the teacher grades/discusses their code conceptually; if a question carries automated local `tests`, the test runner panel displays a calm 1-time consent gate: *"Run automated tests locally using your installed tools (Python, Node, C++). Tests run with your user permissions and are not sandboxed."* with **`Allow local test runs`** / **`Skip local tests`**.
   - **KV-cache note:** Keep `coding-questions` prompt instructions stable across consent states (or declare runtime availability cleanly without mid-session invalidation, preserving Phase 2B C-2 KV stability).
2. **Windows `.cmd`/`.bat` Shim & Process-Tree Hardening (`runner.ts`):**
   - Before `spawn(tests.program, tests.args, ...)`, on `win32` resolve `tests.program` via `resolveExecutableOnPath(tests.program, childEnv.PATH, "win32", childEnv.PATHEXT)`.
   - If the resolved target ends in `.cmd` or `.bat`, validate every argument against `cmd.exe` metacharacter injection (`[\r\n\0"&|<>^%!]`) and spawn `process.env.ComSpec || "cmd.exe"` with `["/d", "/s", "/c", quotedLine]` + `windowsVerbatimArguments: true` (matching `external-contract.ts:183` safely without opening arbitrary `shell: true`). Native `.exe` binaries continue spawning directly with `shell: false`.
   - Replace ad-hoc `taskkill` logic with the shared `killProcessTree(child)` utility (calling `taskkill /PID <pid> /T /F` immediately BEFORE closing stdio handles, plus tracking spawned child PIDs in a shutdown registry so app exit never leaves runaway test loops alive).

#### D. Benched Labs Containment (`competitive-arena`, `flashcards`) & Host Platform Hygiene

1. **Immediate P0 Security Fix (`plugins/competitive-arena/src/external-contract.ts:62-67`):**
   - Delete `sanitizedEnv()` and import `buildSafePythonEnv()` (renamed `buildSafeSubprocessEnv()` in a shared `plugins/competitive-arena/src/safe-env.ts` module), adding `EDITOR`/`VISUAL`/`TERM_PROGRAM`/`WT_SESSION`/`XDG_*` for Neovim/terminal launches while strictly blocking `SECRET_ENV_KEY_RE` and `HOST_ENV_PREFIX_RE`.
2. **Exclude Benched Labs from Default Beta-1 Installers (`core-plugins.json`, `scripts/build-core-plugins.mjs`):**
   - Split plugin catalog cleanly:
     - `core-plugins.json`: `["coding-questions", "drawing-pad", "rich-code-blocks"]` (the certified Beta-1 Core 3).
     - `labs-plugins.json`: `["competitive-arena", "flashcards"]` (benched Labs, built ONLY when `LH_INCLUDE_LABS=1` in developer builds, never shipped in default public Beta-1 installers).
   - Update `scripts/build-core-plugins.mjs` and `scripts/build-server.mjs` to validate against the active catalog (3 core plugins in release builds), shrinking packaged installer payload and eliminating uncertified Python/untyped-JS shipping risk.
3. **Deduplicate `browser_fetch.py` (`plugins/competitive-arena/scripts/build.mjs`):**
   - Remove committed duplicate `plugins/competitive-arena/seed/browser/browser_fetch.py` and copy directly from canonical `scripts/browser_fetch.py` during `build.mjs`.
4. **Purge Leaked Labs Copy (`components/sky/sky-merge-dialog.tsx:305`):**
   - Change static `"Saved citations and Flashcards linked to either star stay connected."` to conditionally mention Flashcards ONLY when `snapshot.plugins.some(p => p.info.id === "flashcards" && p.info.enabled)`.

---

### 3.2 Cog `C21` — Persistence, Performance, Code Architecture & Maintainability

#### A. O(limit) SQLite Pagination & Elimination of Redundant Full-Transcript Deserialization

**Current Hot-Path Waste (`smoke-data` worst case: 173-msg Architect chat & 109-msg Lesson chat with 473 KB heavy tool details):**
- `GET /api/chats/[id]?view=stats`: deserializes 100% of `chat_messages` + `chat_tool_details` + `side_chat_*` just to read `chat_turns_usage`.
- `GET /api/chats/[id]?tailLimit=N`: calls `getChatForView(id)` **twice** (if pending plugin question/problem) + `getChatTail(id)` a **third** time.
- SSR `app/chat/[id]/page.tsx`: decodes all heavy `>16 KB` tool details for messages `0..N-21` and immediately throws them away.
- SSR `app/curricula/[id]/page.tsx`: ships all `173` messages eagerly on every curriculum open.

**SOTA Query Architecture (`src/store/chats.ts`, `src/store/sqlite/chat-codec.ts`, `app/api/chats/[id]/route.ts`, `app/chat/[id]/page.tsx`, `app/curricula/[id]/page.tsx`):**

| Query Method | SQLite Tables Touched | Heavy Details Decoded | Target Latency (150-msg chat) |
|---|---|---|---|
| `getChatStats(id)` | `chats` (`kind`), `chat_turns_usage` | **0** | `< 0.5 ms` |
| `getChatTailForView(id, { limit, beforeSeq })` | `chats`, `chat_messages` (tail `limit + 10` lookback for clean turn boundary), `chat_tool_details` (**tail `tool_call_id`s ONLY**), `chat_turns_usage`, `side_chat_*` | **Tail slice only** | `< 3 ms` |
| `getChatPrefixSummary(id, beforeSeq)` | `chat_messages` (`SELECT seq, role, custom_type, body_json WHERE seq < ? AND (role IN ('assistant','toolResult','custom') AND has_heavy_details = 0)` — or compact `body_json` without rehydrating `chat_tool_details` / blobs!) | **0** (`rehydrateHeavyDetails: false, rehydrateBlobs: false`) | `< 4 ms` |
| `sessionCoverageFast(id)` | `chat_messages` (`SELECT id, role, body_json WHERE role = 'assistant'`) + `graph_coverage` — **never** loads `chat_tool_details`, `side_chat_*`, or `blobs`! | **0** | `< 2 ms` |

**Concrete Route Fixes:**
1. **`GET /api/chats/[id]?view=stats`:** Call `getChatStats(id)` directly — **zero message decoding**.
2. **`GET /api/chats/[id]?tailLimit=N`:**
   - Run `reconcilePluginQuestionCompatibility()` only when `chats.pending_question === 1` (indexed boolean already persisted on `chats`!).
   - Call `getChatTailForView(id, { limit: parsedTailLimit })` **ONCE** (snap turn boundary inside SQLite via `chooseTailStartSeqTx()`).
   - Check `pendingPluginQuestionOf(tail.messages)` / `activeProblemOf(tail.messages)` on the already-loaded tail (pending questions/problems are always at the tail!). Re-read ONLY the tail if plugin startup awaited.
   - Compute `coverage` via `sessionCoverageFast(id)` without calling `getChatForView(id)`.
3. **SSR `app/chat/[id]/page.tsx` & `app/curricula/[id]/page.tsx`:**
   - Extract shared helper `loadRoomInitialSeed(chatId, { tailLimit: 20 })` used by **both** `/chat/[id]` and `/curricula/[id]` (giving Discuss 100% parity with Lesson/Practice on `SSR_TAIL_LIMIT = 20`!).
   - Load tail with `rehydrateHeavyDetails: true`, and compute `prefixPhase`, `planFallback`, and `sittingSummary` from `getChatPrefixSummary(id, oldestSeq)` (`rehydrateHeavyDetails: false`) — **0 prefix heavy tool details ever loaded during SSR**.

#### B. SQLite WAL Maintenance, Indexed Blob GC & `graph_positions` Hygiene

1. **Deterministic WAL & Optimizer Lifecycle (`src/store/sqlite/db.ts`):**
   - Add `scheduleWalMaintenance(dataDir)`: debounced timer (`5 min` idle after writes, `timer.unref()` so it never pins Node/test processes) checking `fs.statSync(dbFile + '-wal').size`; when `> 4 MiB` (or every 15 min of active writes), run `PRAGMA wal_checkpoint(PASSIVE)`.
   - Inside `closeWorkbenchDb()` / `closeAllWorkbenchDbs()` (non-test production shutdown only, guarded against busy locks): execute `PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);` before `db.close()`.
2. **Indexed Orphan-Blob Garbage Collection (`src/store/sqlite/blobs.ts`, `schema-migrations.ts`):**
   - **Recommended SOTA Design (Schema `v13 → v14` — subject to Architect #8 schema-version signoff):**
     - Create `blob_refs(sha256 TEXT NOT NULL, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, PRIMARY KEY (sha256, owner_kind, owner_id))` + `CREATE INDEX idx_blob_refs_owner ON blob_refs(owner_kind, owner_id)`.
     - Maintain `blob_refs` transactionally in `writeChatMessagesTx`, `writeSideChatsTx`, `insertImageSnapshotTx`, `corpus_sources` writes, `jobs` writes, and delete rows on `purgeChatRecordTx` / `deleteCorpusSource` / `deleteJob`.
     - Orphan query becomes a single **indexed `LEFT JOIN` (`< 1 ms`)**:
       ```sql
       SELECT b.sha256, b.ext, b.byte_size, b.created_at
       FROM blobs b
       LEFT JOIN blob_refs r ON r.sha256 = b.sha256
       WHERE r.sha256 IS NULL AND b.created_at < ?
       ```
     - **Zero-DDL Fallback (if Beta-1 freezes schema at `v13`):** Keep existing scanner **strictly off the synchronous `DELETE` HTTP path**; instead schedule `sweepOrphanBlobs()` asynchronously via `setTimeout(..., 60_000).unref()` after boot and `setTimeout(..., 310_000).unref()` (just past the `5m` grace window!) after any delete/upload, guaranteeing freshly orphaned blobs are actually reclaimed rather than leaking until an unrelated future delete.
3. **`graph_positions` Orphan Pruning (`src/store/graph.ts`, `src/server/graph.ts`):**
   - Add `pruneOrphanGraphPositionsTx(db)`:
     ```sql
     DELETE FROM graph_positions
     WHERE node_id NOT IN (SELECT DISTINCT id FROM graph_node_lines)
     ```
   - Invoke inside `deleteGraphNode`, `deleteChatTraces`, `deleteSourceTraces`, `mergeGraphNodes`, AND once asynchronously at server startup (`instrumentation.ts`), immediately reclaiming all `48` orphaned rows (`29%`) in `smoke-data/workbench.db`.

#### C. Dissolving the 63-File Component SCC, 6 `src/` Cycles & Giant Monoliths

**Exact Root Cause of the 63-File `components/` SCC:**
1. **The `Chat` ↔ `Curricula` Inversion (`components/curricula/curriculum-studio.tsx:5` → `components/chat.tsx:17-18` → `components/curricula/{curriculum-context-card,practice-agenda-panel}.tsx`):** `chat.tsx` sits in the unscoped flat root and imports Curricula internals while Curricula imports `Chat`.
2. **Flat Root Hub Gravity (`178` files in `components/*.{ts,tsx}`):** Shared infrastructure (`sidebar.tsx`, `plugin-chrome.tsx`, `composer-actions.tsx`, `delete-session-dialog.tsx`, `host-dialog.tsx`, `menu-shell.tsx`) sits beside room-specific widgets in `components/` outside `eslint.config.mjs`'s 6 Scope Rule zones, letting every domain transitively pull every other domain.

**Concrete Acyclic Target Topology (Zero Churn, High Leverage):**

```mermaid
flowchart TD
    App["app/** (RSC Pages & API Routes)"]
    UI["components/ui/** (Leaf atoms: Button, Hint, Input, StableLabel)"]
    Platform["components/platform/** (Shared shell: HostDialog, MenuShell, AssetFocusStage, Composer, Attachments, NavHistory, PluginHost, Markdown)"]
    Features["Isolated Feature Domains: home/ | room/ | curricula/ | sky/ | sidebar/ | settings/"]
    Core["src/core (Pure Acyclic Domain + Ports)"]

    App --> Features
    App --> Platform
    Features --> Platform
    Features --> UI
    Platform --> UI
    Features --> Core
    Platform --> Core
```

1. **Break the `Chat` ↔ `Curricula` Cycle Immediately:**
   - Remove `CurriculumContextCard` and `PracticeAgendaPanel` imports from `components/chat.tsx`. Pass them via `ChatProps.chrome.transcriptTopSlot` and `ChatProps.chrome.extraCompanionPanels` from `app/chat/[id]/page.tsx` (or a thin route wrapper `components/room/lesson-room-shell.tsx` / `app/chat/[id]/chat-route-client.tsx`). `chat.tsx` becomes 100% curriculum-agnostic!
2. **Dissolve the Flat `components/*.tsx` Root (Phased Migration Plan):**
   - **Move to `components/platform/` (~55 files):** `host-dialog`, `menu-shell`, `interaction-layers`, `popover-dismiss`, `focus-hygiene`, `keyboard-shortcuts`, `enter-submits`, `field-cycle`, `motion`, `disclosure-motion`, `braille-spinner`, `classroom-text`, `host-markdown`, `inline-math-text`, `md-blocks`, `md-gap-blanks`, `mermaid-render`, `exhibit-stage`, `chalk-wave-slot`, `chalk-wave-veil`, `file-drop-context`, `file-path-drop-zone`, `file-path-chip`, `file-action-notice`, `attachment-*`, `use-attachment-draft`, `dictation`, `voice-mic-control`, `composer`, `composer-actions`, `plugins`, `plugin-manager`, `plugin-chrome`, `plugin-surfaces`, `plugin-surface-targets`, `plugin-surface-shell`, `plugin-ui-host`, `plugin-code-block*`, `plugin-settings-rows`, `room-loading-shell`, `top-bar`, `server-events`, `navigation-pending`, `model-catalog`, `model-picker`, `setup-cta`.
   - **Move to `components/room/` (~35 files):** `chat`, `chat-transcript`, `session`, `session-core`, `session-seed`, `session-find`, `session-navigation`, `dock-*`, `question-dock*`, `practice-*`, `answered-card`, `fold`, `board-activity-row`, `confidence-rail`, `reading-thinking`, `side-thread`, `selection-toolbar`, `citation-*`, `plan-*`, `teacher-*`, `compaction-divider`, `sky-sync-pill`, `session-controls-popover`, `plugin-question-*`, `plugin-problem-*`.
   - **Move to `components/sidebar/` (~12 files):** `sidebar`, `sidebar-panel`, `sidebar-registry`, `sidebar-virtual`, `companion-sidebar`, `room-rail`, `delete-session-dialog`, `notebook-picker`, `source-folder-tree`, `tree-presentation`.
   - **Move to `components/sky/` (~8 files):** `graph-view`, `chain-table`, `graph-folder-filter`, `graph-context-card`, `delete-node-dialog`, `notes-import`, `use-sky-notes-import`.
   - **Move to `components/home/` (~5 files):** `new-session`, `opening-prompt`, `start-session`, `setup-dialog`, `conversation-empty-state`.
   - **Lock in `eslint.config.mjs`:** Add `import/no-cycle: ["error", { maxDepth: 4, ignoreExternal: true }]` + a zone forbidding cross-domain imports and forbidding any new flat `components/*.{ts,tsx}` files once migration finishes.
3. **Break All 6 Internal `src/` Cycles:**
   - `src/core/plugin-questions.ts ↔ plugin-submissions.ts` → extract `clonePluginQuestionJson` & image validator into `src/core/plugin-json.ts`.
   - `src/core/native-message-scans.ts ↔ contracts/plan.ts ↔ compaction.ts ↔ native-messages.ts` → move shared message predicates (`isFailedAssistant`, `isNeutralTailMarker`) into leaf `src/core/native-message-predicates.ts`.
   - `src/agent/tools/curriculum.ts ↔ tools.ts` → inject `read_material` / shared tool helpers via factory parameter instead of importing barrel `tools.ts`.
   - `src/store/curricula-fts.ts ↔ sqlite/schema-migrations.ts ↔ sqlite/db.ts` → extract pure FTS DDL/row-sync helper (`src/store/sqlite/curricula-fts-sql.ts`) taking `DatabaseSync` parameter without importing `withDb` from `db.ts`.
   - `src/server/{remote-model-catalog,live-models,model-catalog,keys,antigravity}.ts` → extract `src/server/catalog-cache-invalidation.ts` event hook so `keys.ts` never imports `model-catalog.ts` directly.
   - `src/server/{chats,curricula,side-chat}.ts` → route `deleteChat` cleanup notifications through a lightweight callback registry registered in `stores.ts`.
   - Remove duplicate export at `src/core/index.ts:54-55`.
4. **`ChatProps` Decomposition & Top-Monolith Trimming (`< 1,000 LOC` ceiling, `<= 650 LOC` target):**
   - Group `ChatProps` (currently 47 flat fields in `components/room/use-chat-room-model.ts:69-144`) into 6 cohesive interfaces:
     ```ts
     export interface ChatProps {
       identity: { chatId: string; title: string; kind?: ChatKind };
       seed: ChatInitialSeedProps;         // initialMessages, tail meta, turns, pricing, sideChats, jobs, permissions, error, chatSettings, companion
       pluginState?: ChatPluginInitialProps; // disabled, questionAvailability, problemAvailability
       chrome?: ChatChromeSlots;           // breadcrumb, headerSlot, extraCompanionPanels, transcriptTopSlot, aboveComposerExtra, emptyStateOverride, composerPlaceholder, curtainLabel, disableCurtain
       curriculum?: ChatCurriculumProps;   // unitRoom, nextActionMode, launchingUnitAction, onLaunchUnitRole
       callbacks?: ChatHostCallbacks;      // onRenameTitle, onBusyChange, onBeforeSendAttachments, onTelemetryChange, surfaceActive, shortcutPath, composerSeed, autoFocusToken
     }
     ```
   - Split top 900+ LOC controllers along cohesive boundaries (e.g., `electron/main.cjs` `975 LOC` → extract `electron/auto-updater.cjs` & `electron/server-lifecycle.cjs`; `src/store/sqlite/chat-codec.ts` `984 LOC` → split `chat-codec-read.ts` + `chat-codec-write.ts`; `src/core/classroom-phrases.ts` `986 LOC` → split `classroom-phrases-tools.ts` + `classroom-phrases-ui.ts`).

#### D. Static Analysis, Type Coverage & Deterministic Process-Tree Shutdown

1. **ESLint Hardening (`eslint.config.mjs`):**
   - Install `eslint-plugin-react-hooks` + `@typescript-eslint/eslint-plugin` (type-checked subset).
   - Enable: `import/no-cycle` (error), `react-hooks/rules-of-hooks` (error), `react-hooks/exhaustive-deps` (warn → error after wave sweep), and `@typescript-eslint/no-floating-promises` (error on `src/server/**` and `electron/**`).
   - Un-ignore `electron/*.cjs` in ESLint (with a CommonJS `sourceType: "commonjs"` override block).
2. **Full Type Coverage (`plugins/` + `electron/`):**
   - Add `tsconfig.electron.json` (`allowJs: true`, `checkJs: true`, `noEmit: true`, `strict: false`, `noImplicitAny: false` initially → ratchet up) and add `// @ts-check` + JSDoc types across all 19 `electron/*.cjs` files (`2,699 LOC`).
   - Add `npm run typecheck:plugins` running `tsc --noEmit` across every TS plugin in `plugins/*/tsconfig.json` (`coding-questions`, `drawing-pad`, `rich-code-blocks`, `competitive-arena`), and wire it into root `npm run typecheck`, `scripts/verify-release.ts`, and `.github/workflows/ci.yml`.
   - Add `npm run test:plugins` running every core plugin's `npm test` in CI.
3. **Deterministic Cross-Platform Process-Tree Teardown (`electron/server-lifecycle.cjs` & shared `src/core/process-tree.ts`):**
   - **Windows (`win32`):** Use `taskkill /PID <pid> /T /F` via `spawn` in async shutdown (`killServerAsync`, `before-quit`) AND `execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 2000 })` inside synchronous `process.on("exit")` so crashing/closing Electron NEVER orphans the Next.js server or its ACP/Claude/test-runner descendants.
   - **POSIX (`darwin`/`linux`):** Spawn server with `detached: true` (own process group) and signal `-child.pid` (`SIGTERM`, then `SIGKILL` after 2.5s).
   - **Turbopack Trace Verification (`scripts/build-server.mjs`):** Add an explicit assertion verifying every glob in `next.config.ts`'s `outputFileTracingIncludes` matches `>= 1` real file inside `.next/standalone`, catching silent Next.js upgrades before packaging.

---

### 3.3 Cog `C22` — Desktop Distribution, App Icons, Installer/Uninstaller, Security & Git Public Readiness

#### A. Cross-Platform App Icon Pipeline (`scripts/build-icons.mjs`)

- **Eliminate fragile regex (`/<g\b[^>]*>([\s\S]*?)<\/g>/i`):** Parse `app/icon.svg` using `linkedom` (`parseHTML` / `DOMParser`, already a direct dependency!) and extract the `#constellation` `<g>` element cleanly with fail-closed validation.
- **Paper-Aligned High-Contrast Icon Identity:**
  - Generate the primary desktop app icon as a **warm archival Paper squircle** (`#f7f4ec → #eeebe3` subtle gradient, crisp `#d5cdbe` 1.5% border for light-taskbar separation, deep Scholar's Indigo `#454fc8` constellation with calibrated stroke weight `1.9` at `<=24px` and `1.45` at `>=32px`) — visually authentic to Chalk & Sky's Paper-default brand and legible on both dark Windows/Linux taskbars and light macOS/Windows surfaces! *(Alternatively, support a clean dark-indigo variant for macOS dark-mode icons in post-Beta-1 `Assets.car`.)*
- **Complete Generated Asset Matrix (Zero Extra Native Tooling — 100% Pure JS + `@resvg/resvg-js`):**
  1. `build/icon.ico` — multi-resolution Windows icon (`16, 24, 32, 48, 64, 128, 256 px`).
  2. `build/icon.icns` — pure-JS Apple ICNS container packing `ic07` (128), `ic08` (256), `ic09` (512), `ic10` (1024), `ic13` (256@2x), `ic14` (512@2x) PNG chunks with standard macOS squircle safe-area padding (`824/1024` inner canvas per Apple HIG).
  3. `build/icons/{16,24,32,48,64,128,256,512}x*.png` — freedesktop hicolor icon theme set for Linux AppImage/deb (`electron-builder` auto-picks `build/icons/`).
  4. `build/icon.png` (`512px`) — fallback window/Electron icon.
  5. `public/favicon.ico` (`16, 32, 48 px`) & `app/apple-touch-icon.png` (`180px`) — web browser/PWA tab & bookmark parity alongside `app/icon.svg`.
  6. `build/trayTemplate.png` (`16px`) & `build/trayTemplate@2x.png` (`32px`) — macOS monochrome template + Windows/Linux `build/tray.png` (ready whenever tray behavior is opted in).

#### B. Cross-Platform Packaging, Auto-Updater & Honest NSIS Uninstaller

1. **Multi-OS `electron-builder.yml` Configuration:**
   ```yaml
   appId: com.chalkandsky.app
   productName: Chalk & Sky
   publish:
     - provider: github
       owner: same-lame-name
       repo: chalk-and-sky
       releaseType: release
   win:
     target:
       - target: nsis
         arch: [x64]
       - target: dir
         arch: [x64]
     icon: build/icon.ico
     artifactName: "Chalk-and-Sky-Setup-${version}.${ext}"
   nsis:
     oneClick: false
     allowToChangeInstallationDirectory: true
     createDesktopShortcut: true
     createStartMenuShortcut: true
     shortcutName: Chalk & Sky
     uninstallDisplayName: Chalk & Sky
     installerIcon: build/icon.ico
     uninstallerIcon: build/icon.ico
     include: build/installer.nsh
   mac:
     category: public.app-category.education
     icon: build/icon.icns
     hardenedRuntime: true
     gatekeeperAssess: false
     entitlements: build/entitlements.mac.plist
     entitlementsInherit: build/entitlements.mac.plist
     target:
       - target: dmg
         arch: [arm64, x64]
       - target: zip
         arch: [arm64, x64]
     artifactName: "Chalk-and-Sky-${version}-${arch}.${ext}"
   linux:
     category: Education
     icon: build/icons
     executableName: chalk-and-sky
     desktop:
       entry:
         Name: Chalk & Sky
         Comment: Local-first personal learning instrument
         Categories: Education;
     target:
       - target: AppImage
         arch: [x64]
       - target: deb
         arch: [x64]
     artifactName: "Chalk-and-Sky-${version}-${arch}.${ext}"
   ```
   - Add `build/entitlements.mac.plist` (`com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory` for V8/WASM/PDF.js, `com.apple.security.device.audio-input` for mic dictation, `com.apple.security.network.client` & `network.server` for loopback).
   - **Fix `electron/main.cjs:406-407`:** On macOS, `.app` bundle owns the Dock icon via `build/icon.icns` (and in `LH_DEV_URL` dev mode, call `app.dock?.setIcon(path.join(__dirname, "..", "build", "icon.png"))` so dev launches don't show the generic Electron atom!).
2. **Custom NSIS Uninstaller Data-Retention Prompt (`build/installer.nsh`):**
   - Implement an explicit `un.customUnInstall` / `nsDialogs` checkbox page (default **unchecked** = preserve learner's knowledge!):
     - Label: `Also remove my Chalk & Sky study library, Your Sky data, and saved API keys (%APPDATA%\Chalk & Sky)`
     - Warning note beneath checkbox: `Unchecked keeps your lessons, curricula, Your Sky, and settings if you reinstall later.`
     - When checked: cleanly executes `RMDir /r "$APPDATA\Chalk & Sky"` after ensuring no running `Chalk & Sky.exe` lock remains.
   - Update `scripts/verify-release.ts` to validate all target OS feeds (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`) + `SHA256SUMS.txt`.
3. **Honest Auto-Updater Lifecycle (`electron/main.cjs` + `components/settings/update-settings.tsx`):**
   - Because `publish:` is now declared, official tagged builds (`electron-builder --publish never` or CI release builds) automatically embed `app-update.yml`, enabling live GitHub Releases updates via `electron-updater`.
   - When running an unpacked local dev/source build where `app-update.yml` is absent (`status === "disabled"`), Settings → General renders an honest quiet line beneath `Version 1.0.0-beta`: *"Local build — automatic updates apply to official GitHub releases."* (zero broken buttons, zero mystery).
4. **Fix Legacy UserData Migration (`electron/main.cjs:53-55`, `electron/security-helpers.cjs:71-104`):**
   - Pass explicit `legacyNames: ["LearnHarness"]` to `migrateLegacyUserDataDir(...)` and add `"plugins-state.json"`, `"github-copilot-credentials.json"`, and `"xai-credentials.json"` to the copied files list (preserving `0o600` mode on POSIX).

#### C. Defense-in-Depth Security Perimeter

1. **OS-Encrypted Desktop Secrets via Electron `safeStorage`:**
   - **OAuth Subscription Stores (Main-Process Native — Zero IPC Needed):**
     - In `electron/chatgpt.cjs` (`fileStore`) and `electron/subscription-store.cjs` (`fileStore`), wrap writes with an envelope `{ version: 2, encryption: "safeStorage", ciphertext: safeStorage.encryptString(json).toString("base64") }` whenever `safeStorage.isEncryptionAvailable()` is true (always true on Windows DPAPI & macOS Keychain!).
     - Transparently read legacy `version: 1` plaintext files and auto-upgrade them atomically on next write (or immediately on first desktop boot).
   - **Desktop BYOK `auth.json` Vault (`electron/auth-vault.cjs` + `src/store/auth.ts`):**
     - Because the Next.js server runs in `ELECTRON_RUN_AS_NODE=1` (no `safeStorage`), expose a thin synchronous/async IPC vault channel over the existing inherited Node IPC pipe (`process.send` / `process.on("message")`, identical pattern to `chatgpt-ipc.cjs` and `subscription-ipc.cjs`)!
     - Boot flow in Desktop mode: Electron main decrypts `auth.vault.json` via `safeStorage` (migrating plaintext `auth.json` once and securely unlinking it after fsync'd vault commit), sends the initial decrypted map over inherited IPC to the child server (never via `argv` or disk), and handles `auth-vault:set` / `auth-vault:delete` writes over IPC so `auth.json` NEVER sits in plaintext on Windows NTFS!
     - Web/dev mode (`!LH_DESKTOP_SERVER`) continues using atomic `0o600` `auth.json` unchanged (100% web portability preserved).
2. **Streaming Byte-Bounded `scripts/browser_fetch.py` & Zero-Credential Helper Env:**
   - Rewrite `fetch_raw()` in `scripts/browser_fetch.py:296-332` to pass `stream=True` to `session.get()`, check `Content-Length` upfront when present, and iterate `resp.iter_content(chunk_size=65536)` accumulating into a `bytearray` and aborting immediately (closing the socket) the instant `len(buf) > max_bytes`. Never call `resp.content` on untrusted bodies.
   - In `src/agent/tools/safe-fetch.ts:242`, replace `externalCliEnv(process.env)` with a strict `buildSafeWebHelperEnv()` allowlist (`PATH`, `SYSTEMROOT`, `TEMP`, `TMP`, `SSL_CERT_FILE`, `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`, `PYTHON*`, `LANG`, `LC_*` — **zero** LLM/cloud API keys, even shell-exported ones).
3. **Hardened Loopback CSP (`electron/security-helpers.cjs` + `proxy.ts` + `app/layout.tsx`):**
   - Generate a per-request 128-bit cryptographic nonce in `proxy.ts` (`x-nonce` request header), forward it to `app/layout.tsx` (`headers().get("x-nonce")`) for any inline script tags, and emit `script-src 'self' 'nonce-<nonce>' 'wasm-unsafe-eval' blob:` in production Desktop mode — removing `'unsafe-inline'` from `script-src` completely! Keep `style-src 'self' 'unsafe-inline' blob: data:` (required by React inline styles and KaTeX layout positioning, with zero script execution risk).
4. **Close Browser-Only Mutating Request CSRF Gap (`src/server/desktop-access.ts:68-77`):**
   - In browser-only mode, reject mutating requests (`POST`/`PUT`/`PATCH`/`DELETE`) when **both** `Origin` and `Sec-Fetch-Site` are absent AND neither a same-origin custom header (`x-chalk-api: 1`) nor `Content-Type: application/json` is present (and when `LH_ALLOW_HEADLESS_API !== "1"`, reject missing-origin non-JSON form/beacon writes unconditionally). This blocks legacy/sandboxed-iframe cross-site simple requests while preserving explicit JSON/CLI developer automation.

#### D. Git Public Repository Readiness Checklist

| Artifact | Action Required |
|---|---|
| `AGENTS.md` | Replace 17-line Next.js boilerplate with Chalk & Sky's real engineering constitution: 4-layer hexagonal import law, Scope Rule, `npm run typecheck`/`lint`/`test`/`verify:release`, `< 1,000 LOC` ceiling, and pedagogical/KV-cache invariants. |
| `README.md` | Align `dist:app` & installer instructions 1-to-1 with the real `electron-builder.yml` multi-OS targets and document Beta-1 unsigned-build verification (`SHA256SUMS.txt`). |
| `tests/fixtures/golden-data/**` | Scrub all 11 occurrences of `/Users/amos/Downloads/test_session` (`chat_mv27rrra_feff23b6.json`, `job_mv28tfii_2a54290a.json`) to `/tmp/sample_session`. |
| `THIRD-PARTY.md` | Audit & keep synced with `build-icons` (`@resvg/resvg-js`), `pdfjs-dist` WASM codecs, `electron-updater`, and exclude benched `flashcards` notice note (marking clearly as opt-in source Labs). |
| `docs/compatibility.md` | Document explicitly why internal `LH_*` env vars, `learnharness-plugin-api`, `x-learnharness-*`, and `mcp__learnharness__*` remain stable in v1.x for backwards data/plugin compatibility. |

---

## Section 4 — Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

Track G proposes these explicit typed seams with Tracks `A`–`F` so zero duplicate implementations or circular dependencies emerge during implementation:

### 4.1 With Track A (`C01` Theme/Calm, `C02` Rendering, `C03` Keyboard/Input)
- **Seam `G↔A1` (`drawing-pad` Draft Shortcuts & Tooltips):**
  - Extend `PluginActionShortcutScope` (`src/core/plugin-shortcuts.ts`) additively with `allowDraft?: boolean` so Track A's centralized keyboard registry dispatches `Mod+Z`/`Mod+Shift+Z`/`Mod+Shift+E`/`Mod+Shift+H` to Drawing Pad when open on Home (`/`) or `/chat/new`, while respecting `InteractionLayers` modal isolation.
  - Drawing Pad removes all 14 raw `.title=` attributes (`plugins/drawing-pad/src/sheet-toolbar.ts`) and consumes Track A's unified tooltip token styling (or host `data-lh-tooltip` CSS primitive) + WCO clearance variable `--lh-surface-wco-top`.
- **Seam `G↔A2` (`static-block` Plugin Code Blocks):**
  - Update `components/classroom-text.tsx:96` (`variant="static-block"`) to accept optional `allowPluginCodeBlocks?: boolean` (default `true` for read-only classroom peeks/cards like `SourceReferencePeek` and `PluginQuestionPart`, preserving `displayOnly={true}` so copy/expand controls stay calm) so `rich-code-blocks` (`tikz`/`smiles`/`abc`) render uniformly everywhere without Track A reinventing plugin dispatch.
- **Seam `G↔A3` (Plugin Shortcuts in `?` Cheat Sheet):**
  - Replace hardcoded `Drawing pad` (`R`, `G`, `0`) lines inside `components/keyboard-shortcuts.tsx:215-225` with a declarative `shortcutsHelp?: readonly { key: string; label: string }[]` registration on `PluginFrontendContext` so plugins self-describe their local canvas shortcuts cleanly.

### 4.2 With Track B (`C04` Home, `C05` Navigation, `C06` Sidebar, `C07` Settings)
- **Seam `G↔B1` (First-Class Vector-Editable Draw on Home & `/chat/new`):**
  - `Home` (`components/home/home.tsx`) and `NewSession` (`components/new-session.tsx`) query `pluginManager.getPendingSubmissionAttachments(draftTarget)` and render vector sketch cards inside `<AttachmentTray>` with full `onOpen` (re-open vector canvas), `onPreview` (`<AssetFocusStage>`), and `onRemove`. On Send, `SessionStarter` / `createCurriculumFromDraft` invokes `drawing-pad`'s `exportDraft(draftKey)` interceptor once and rolls back cleanly on error.
- **Seam `G↔B2` (Electron History Menu & Typing-Key Sovereignty):**
  - In `electron/menu.cjs`, remove global OS-level `accelerator` hijack on `Alt+Left`/`Alt+Right` and `Command+[`/`Command+]` (or gate via `before-input-event` / renderer IPC `lh:history-state` syncing `{ canGoBack, canGoForward, backTitle, forwardTitle }`) so Electron's History menu displays truthful enabled/disabled state and **never preempts `isTypingSurface(e)` or user key rebinds** (`C03`/`C05`).
- **Seam `G↔B3` (Updater UI Honesty in Settings → General):**
  - `electron/main.cjs` reports `{ status: "disabled", reason: "dev" | "unconfigured-feed" }` in `UpdateState` so Track B's `UpdateSettings` renders crisp, honest copy on local builds while lighting up full `Check for updates` / `Restart` controls on official GitHub Releases builds.
- **Seam `G↔B4` (Breaking `components/` Cycles Across Sidebar/Home/Settings):**
  - Agree with Track B on target directories during flat `components/*.tsx` migration (`components/platform/` for shared dialogs/pickers/attachments; `components/sidebar/`, `components/home/`, `components/settings/` for domain owners) so zero parallel file-move conflicts occur.

### 4.3 With Track C & D (`C08` Lesson, `C10` Practice, `C11` Curricula Views)
- **Seam `G↔CD1` (Shared `SSR_TAIL_LIMIT = 20` Pagination for Discuss & Lesson):**
  - Track G provides `loadRoomInitialSeed(chatId, { tailLimit: 20 })` + `getChatTailForView()` + `getChatPrefixSummary()` in `src/server/chats.ts` / `src/store/chats.ts`. Track D adopts it in `app/curricula/[id]/page.tsx` so `Discuss` gains identical tail pagination, zero prefix heavy-detail hydration, and fast tab switches.
- **Seam `G↔CD2` (`ChatProps` Grouped Interface Refactor):**
  - Coordinate with Tracks C & D on the 6-group `ChatProps` signature (`identity`, `seed`, `pluginState`, `chrome`, `curriculum`, `callbacks`) and removing `chat.tsx`'s direct imports of `CurriculumContextCard` / `PracticeAgendaPanel` (passed via `chrome` slots from the route wrapper).
- **Seam `G↔CD3` (`coding-questions` Default-ON Impact on Lesson & Practice):**
  - Track C/D confirm `coding_question` and `coding_problem` dock layouts & `Lesson`/`Practice` prompt token ceilings (`PREFIX_TOKEN_CEILINGS`) remain green with `coding-questions` default-enabled (`category: "instrument"`) under the 1-time `allowLocalTestExecution` consent gate.

### 4.4 With Track E (`C13` Your Sky, `C14` Vectors/Enquiry, `C15` Corpus/Blobs)
- **Seam `G↔E1` (Indexed Blob GC & `graph_positions` Pruning):**
  - Track E's `corpus-sources` delete/relink paths and `source-deletion.ts` call Track G's transactional `blob_refs` helper (or post-delete async GC scheduler) and `pruneOrphanGraphPositionsTx(db)` so deleting any chat, Sky node, or material leaves **zero** orphaned blobs and **zero** orphaned `graph_positions` (`48 → 0`).
- **Seam `G↔E2` (Flashcards Copy Cleanup in Sky):**
  - Coordinate one-line conditional copy in `components/sky/sky-merge-dialog.tsx:305` so benched Flashcards never leaks into Sky UI when disabled/unbundled.
- **Seam `G↔E3` (Vector Cache & SQLite WAL Memory Coordination):**
  - Coordinate `PRAGMA cache_size = -16000` (16 MiB) + periodic `wal_checkpoint(PASSIVE)` with Track E's packed contiguous `Float32Array` vector cache budget so total Electron + Next.js RSS stays bounded `< 450 MiB` even at 50k material chunks.

### 4.5 With Track F (`C16` Providers, `C17` Harness/Tools)
- **Seam `G↔F1` (Shared `killProcessTree()` Across All Subprocesses):**
  - Track G provides one canonical `src/core/process-tree.ts` (or `src/server/process-tree.ts` + CJS twin `electron/process-tree.cjs`) handling Windows `taskkill /PID /T /F` and POSIX `-pid` process-group termination. Track F adopts it for `antigravity/acp-connection.ts` and `claude-code/live-processes.ts` teardown so quitting Electron or aborting a turn never orphans CLI child trees.
- **Seam `G↔F2` (`browser_fetch.py` Single Source & Zero-Key Env):**
  - Track G owns streaming `scripts/browser_fetch.py` (`stream=True`, incremental `max_bytes` abort) and `buildSafeWebHelperEnv()` in `src/agent/tools/safe-fetch.ts` (stripping all LLM API keys from Python web fetchers), maintaining 100% CLI flag and JSON stdout compatibility with Track F's `web_fetch` / `researcher` subagent.

---

## Section 5 — Weave-Preservation Proof & Feature-Freeze Audit

### 5.1 Verification Against All 6 Non-Negotiable Weave Invariants (`§4.3`)

| Weave Invariant | Track G Compliance Proof |
|---|---|
| **1. Zero Gamification & Zero Jargon** | Zero XP/streaks/confetti introduced; Drawing Pad discard confirmation, `coding-questions` local-execution consent, NSIS uninstaller prompt, and Settings update status all use calm, plain human language matching `VOICE` & `DESIGN.md`. |
| **2. Zero Pedagogy Lobotomy & KV-Cache Invariance** | Zero edits to any of the 8 LearnHarness bedrock prompt files. `coding-questions` preserves Phase 2B C-2 frozen live-session instructions so `sha256(systemPrompt + tools)` remains byte-identical across turns and passes `PREFIX_TOKEN_CEILINGS`. |
| **3. Epistemic Honesty Over Convenience** | `coding-questions` discloses unsandboxed local execution upfront before running user-privilege tests; `UpdateSettings` honestly distinguishes local builds from official GitHub Releases; NSIS uninstaller never silently abandons or silently wipes user data/API keys; `README.md` matches actual packaged OS targets 1-to-1. |
| **4. One Surface, One Authority** | Home & `/chat/new` Draw converge onto the exact same `PluginPendingAttachment` / `<AttachmentTray>` / `<AssetFocusStage>` authority as active rooms; Discuss converges onto the exact same `SSR_TAIL_LIMIT = 20` loader as Lesson/Practice; `browser_fetch.py` converges to a single canonical script. |
| **5. Strict Hexagonal Discipline & `< 1,000 LOC` Ceiling** | Dissolves the 63-file `components/` SCC and all 6 `src/` cycles, migrates flat root `components/*.tsx` into scoped zones, locks `import/no-cycle` in `eslint.config.mjs`, splits top 900+ LOC monoliths down toward `<= 650 LOC`, and enforces `0` non-test files `>= 1,000 LOC`. |
| **6. Local-First Sovereignty** | Closes the P0 `external-contract.ts` BYOK key leak and `safe-fetch.ts` shell-key exposure, encrypts Desktop BYOK & OAuth secrets at rest via OS `safeStorage` (DPAPI/Keychain), removes `'unsafe-inline'` from Desktop `script-src`, streams `browser_fetch.py` with strict byte caps, and adds zero telemetry or cloud lock-in. |

### 5.2 Beta-1 Feature-Freeze Compliance Audit
- **Net-new features added:** **0.** Every Track G workstream strictly hardens, repairs, optimizes, secures, or completes an existing Beta-1 promise (`drawing-pad`, `rich-code-blocks`, `coding-questions`, SQLite pagination/GC, acyclic module graph, Electron icons/installer/uninstaller/updater/security, CI).
- **Benched Labs (`competitive-arena`, `flashcards`):** Zero UX polish, zero promotion, zero new features. Strictly security-patched (`external-contract.ts` P0 env leak), deduplicated (`browser_fetch.py`), stripped of core UI copy leaks (`SkyMergeDialog`), and excluded from default Beta-1 installer bundles via `core-plugins.json` vs `labs-plugins.json`.

---

## Section 6 — Phased Workstream Blueprint & CI / Release-Gate Verification Matrix

Implementation is sequenced into **5 independently verifiable, incrementally branchable workstreams** (`G-WS1` → `G-WS5`), placing P0 security and silent data-loss fixes first and structural refactors/packaging cleanly downstream.

| Workstream | Scope & Primary Files | Concrete Deliverables & Exit Criteria | Dependencies |
|---|---|---|---|
| **`G-WS1` — P0 Security, Containment & CI Guardrails** | `plugins/competitive-arena/src/{external-contract,python-runner,safe-env}.ts`, `plugins/competitive-arena/scripts/build.mjs`, `scripts/browser_fetch.py`, `src/agent/tools/safe-fetch.ts`, `core-plugins.json`, `labs-plugins.json`, `scripts/build-core-plugins.mjs`, `components/sky/sky-merge-dialog.tsx`, `src/core/index.ts`, `package.json`, `tests/fixtures/golden-data/**`, `AGENTS.md` | • Zero BYOK/shell API key leaks across `competitive-arena` & `safe-fetch.ts` (unit tests asserting scrubbed env).<br>• Streaming `browser_fetch.py` (`stream=True`, OOM test with oversized mock stream) + single source of truth.<br>• Benched Labs excluded from default `core-plugins.json` (opt-in `LH_INCLUDE_LABS=1`); `SkyMergeDialog` Flashcards copy gated.<br>• `npm run typecheck:plugins` + `npm run test:plugins` wired into root `typecheck` & `verify-release.ts`.<br>• Remove duplicate export `src/core/index.ts:54-55`; scrub `/Users/amos`; replace boilerplate `AGENTS.md`. | None (lands first) |
| **`G-WS2` — Core 3 Plugins SOTA Hardening (`C20`)** | `plugins/drawing-pad/src/{main,state,sheet,sheet-toolbar,capture,draft-storage}.ts`, `plugins/rich-code-blocks/{manifest.json,src/{main,tex-runner,tex-worker,render,idb-cache}.ts}`, `lib/svg-export.ts`, `plugins/coding-questions/{manifest.json,src/{backend,runner,settings,main}.ts}`, `src/core/{plugin-shortcuts,process-tree}.ts`, `components/home/home.tsx`, `components/new-session.tsx` | • `drawing-pad`: gesture-safe hydration barrier (zero first-stroke drops), zero-loss `X`/`Esc` confirm, `Mod+Z`/`Mod+Shift+Z` on Home/drafts, vector-editable Home sketches (no mode-switch crash), undoable image/annotate ops, `matchMedia` DPR listener, 0 raw `title=` attrs.<br>• `rich-code-blocks`: warm worker survival on syntax errors + IndexedDB 256-entry/32 MiB SVG cache (`< 40ms` revisit) + `tikz` `min-band` + embedded TeX `@font-face` on SVG download.<br>• `coding-questions`: default-enabled (`instrument`) + 1-time local-exec consent gate + Windows `.cmd`/`.bat` shim & process-tree reaping. | `G-WS1`; coordinates `G↔A1`, `G↔B1`, `G↔CD3` |
| **`G-WS3` — SQLite O(limit) Perf, WAL & Indexed GC (`C21`)** | `src/store/chats.ts`, `src/store/sqlite/{db,chat-codec,blobs,schema-migrations}.ts`, `src/store/graph.ts`, `src/server/{chats,graph}.ts`, `app/api/chats/[id]/route.ts`, `app/chat/[id]/page.tsx`, `app/curricula/[id]/page.tsx`, `instrumentation.ts` | • `getChatStats`, `getChatTailForView`, `getChatPrefixSummary`, `sessionCoverageFast` eliminate 2–3× full deserialization on tail/SSR/stats/Discuss.<br>• `app/curricula/[id]/page.tsx` adopts `SSR_TAIL_LIMIT = 20` (benchmark verified on 173-msg `smoke-data` copy).<br>• Idle `PRAGMA wal_checkpoint(PASSIVE)` + shutdown `TRUNCATE` + `PRAGMA optimize`.<br>• Indexed `blob_refs` (or async idle sweeper) removes 4 synchronous `LIKE` scans from delete path; `pruneOrphanGraphPositionsTx` clears all `48` orphans in `smoke-data` copy. | `G-WS1`; coordinates `G↔CD1`, `G↔E1` |
| **`G-WS4` — Acyclic Architecture, Monolith Trim & Type/Lint Gates (`C21`)** | `components/**` (flat root migration + `ChatProps` 6-group refactor + `chat.tsx` ↔ `curricula/` inversion), `src/{core,agent,store,server}/**` (break 6 cycles), `electron/*.cjs` (`// @ts-check` + `tsconfig.electron.json` + `main.cjs` split + `killProcessTree`), `eslint.config.mjs` | • **0 circular imports** in `components/**` (63-file SCC → 0) and `src/**` (6 cycles → 0), enforced by `import/no-cycle` in ESLint.<br>• `react-hooks/exhaustive-deps` and `@typescript-eslint/no-floating-promises` enabled and green.<br>• All 19 `electron/*.cjs` typechecked (`checkJs`) and linted; Windows `killServer()` reaps full process tree via `taskkill /T /F`.<br>• Top 900+ LOC controllers split cleanly; `0` non-test files `>= 1,000 LOC`. | `G-WS3`; coordinates `G↔B4`, `G↔CD2`, `G↔F1` |
| **`G-WS5` — Cross-Platform Icons, Desktop Packaging, SafeStorage Vault, Uninstaller & Release CI (`C22`)** | `scripts/build-icons.mjs`, `build/{icon.*,icons/,installer.nsh,entitlements.mac.plist}`, `public/favicon.ico`, `app/apple-touch-icon.png`, `electron-builder.yml`, `electron/{main,menu,security-helpers,auth-vault,chatgpt,subscription-store}.cjs`, `src/store/auth.ts`, `src/server/desktop-access.ts`, `proxy.ts`, `app/layout.tsx`, `scripts/{build-server,verify-release}.*`, `.github/workflows/{ci,release}.yml`, `README.md`, `THIRD-PARTY.md` | • Pure-JS `linkedom` + `resvg` icon pipeline generating `.ico`, `.icns`, Linux PNGs, `favicon.ico`, `apple-touch-icon.png`, Tray.<br>• Multi-OS `electron-builder.yml` (`win`/`mac`/`linux`) + GitHub Releases `publish:` feed + conditional signing/notarization hooks + custom NSIS `build/installer.nsh` data-retention checkbox.<br>• Electron `safeStorage` encryption for Desktop BYOK `auth.vault.json` & OAuth stores; fixed `migrateLegacyUserDataDir` (`["LearnHarness"]` + all 6 files); nonce-based Desktop `script-src` CSP; tightened browser-only write CSRF.<br>• Expanded 3-OS CI (`quality`, `standalone`, `package-smoke`) + `release.yml` + synced `README.md`. | `G-WS4`; coordinates `G↔B2`, `G↔B3` |

### CI & Release-Gate Verification Matrix (Fail-Closed)

| Gate | Command / Check | Enforced In | Pass Threshold |
|---|---|---|---|
| **Type Safety (Full Stack)** | `npm run typecheck` (root + `plugins/*` + `tsconfig.electron.json`) | Local, PR CI, `verify:release` | `0` TS errors across app, all TS plugins, and 19 `electron/*.cjs` files |
| **Architecture & Cycles** | `npm run lint` (`import/no-restricted-paths`, `import/no-cycle`, `exhaustive-deps`, `no-floating-promises`) | Local, PR CI, `verify:release` | `0` errors, `0` warnings, `0` SCCs in `components/` & `src/` |
| **SDK & Electron Dep Closure** | `npm run plugins:check-sdk && npm run electron:check-deps` | Local, PR CI, `verify:release` | `0` byte drift |
| **Offline Tests (Core + Plugins)** | `npm test && npm run test:plugins` | Local, PR CI, `verify:release` | `100%` pass (incl. `drawing-pad` hydration race, `rich-code-blocks` worker recovery + IDB cache, `coding-questions` env/shim/consent, `safe-fetch`/`external-contract` env scrub, `O(limit)` SQLite tail query count assertions, `safeStorage` vault round-trip) |
| **Standalone & Leak Gate** | `npm run build:server && npm run smoke:providers && npm run smoke:server` | PR CI (`win`, `linux`, `mac`), `verify:release` | `0` leaked data/secrets/benched Labs; every `outputFileTracingIncludes` glob resolves `>= 1` file |
| **Desktop Packaging Smoke** | `npm run dist:app` + asset assertion | PR CI (`win`, `linux`, `mac`) | Unpacked binary boots, icons present (`.ico`/`.icns`/PNGs), `app-update.yml` verified on release builds |
| **File Ceiling & Public Hygiene** | AST/script gate (`scripts/verify-release.ts`) | PR CI, Release CI | `0` non-test files `>= 1,000 LOC`, `0` `/Users/*` fixture paths, `0` user-facing `"LearnHarness"` leaks, `SHA256SUMS.txt` + `latest*.yml` digest parity |
