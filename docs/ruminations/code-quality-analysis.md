# Code Quality Analysis — `chalk-and-sky` (Chalk & Sky)

**Overall Assessment: High Craftsmanship / Production-Grade Desktop & Web Architecture (`A-` / `8.8 / 10`)**

`chalk-and-sky` (*Chalk & Sky*, `v1.0.0-beta`) is an unusually disciplined local-first Next.js 16 + React 19 + Electron 44 + SQLite WAL application. It exhibits strong architectural intentionality—hexagonal storage ports, ESLint-enforced layer boundaries, zero `@ts-ignore` directives across 945 production files, a ~159k-LOC automated test and AST-guardrail suite, and defense-in-depth security across SSRF, filesystem access, and Electron IPC.

At the same time, rapid multi-wave feature growth has left several concrete structural and performance seams worth addressing: an unscoped flat `components/` root creating a **63-file circular import cluster**, redundant full-transcript SQLite deserializations on paginated chat routes, an un-typechecked `plugins/` tree with a broken test type in `drawing-pad`, and inconsistent subprocess environment scrubbing in `competitive-arena`.

---

## 1. Quantitative Snapshot

| Metric | Measurement | Assessment |
| :--- | :--- | :--- |
| **Production Code (`src/`, `components/`, `app/`, `electron/`, `lib/`, `plugins/*/src/`)** | **945 files** (~205k LOC excluding JSON seed catalogs & `.sdk`) | Large, modular multi-runtime system |
| **Automated Tests (`tests/` + `plugins/*/tests/`)** | **621 files in `tests/`** (~159,130 LOC) + 49 plugin test files | Exceptional ~0.8:1 test-to-code ratio |
| **Root Typecheck / Lint / SDK / Electron Closure** | `tsc --noEmit`, `eslint .`, `plugins:check-sdk`, `electron:check-deps` all **PASS (`0` errors)** | Clean main build health |
| **Type Escapes (`@ts-ignore` / `@ts-expect-error` / `any`)** | **`0` `@ts-ignore`**, **`1` `@ts-expect-error`**, **`94` `any`** (0.10 per file) | Very strong TypeScript discipline |
| **Technical Debt Markers (`TODO` / `FIXME` / `HACK` / `XXX`)** | **`0`** across all 945 production files (`5` `@deprecated`) | Actively maintained; zero abandoned markers |
| **Git Secret & Artifact Hygiene** | **1,809 tracked files**, **`0` tracked secrets/DBs/bytecode**, clean working tree | Excellent `.gitignore` + standalone packaging guards |
| **Large Production Files** | **38 files** between `800–987` LOC; **57 files** between `600–799` LOC | Dense monolith clustering just below 1,000 LOC |
| **Runtime Module Cycles (SCCs)** | **9 cycles** (`6` small cycles in `src/`, `3` in `components/` incl. a **63-file cycle**) | Main structural maintainability & bundle boundary issue |

---

## 2. Architecture & Module Boundaries

### Strengths
- **Enforced 4-Layer Hexagonal Architecture:** [eslint.config.mjs](../../eslint.config.mjs#L33-L106) enforces one-way dependencies across the codebase:
  - `components/**` imports **only** the pure browser-safe barrel [index.ts](../../src/core/index.ts#L1-L180).
  - `app/**` imports **only** `@/src/core` and `@/src/server`.
  - `src/core/**` has zero I/O or Node adapter imports and defines clean domain-specific ports in [ports.ts](../../src/core/ports.ts#L1-L195).
  - [stores.ts](../../src/server/stores.ts#L1-L55) acts as a single 55-line composition root wiring concrete adapters and runtime policies.
- **Stateless Per-Turn Agent Reconstruction:** [teacher-agent.ts](../../src/agent/teacher-agent.ts#L53-L115) reconstructs agents purely from persisted `LhMessage` transcripts with deterministic `L0 -> L1 -> L2 -> L3` prompt composition, backed by SHA-256 KV-cache prefix byte-identity tests.

```mermaid
flowchart TD
    subgraph UI["Browser & Next.js Shell"]
        CompSub["components/{room,curricula,sky,sidebar,home,platform}"]
        CompRoot["components/*.tsx (175 flat root files)"]
        App["app/** (RSC Pages & Route Handlers)"]
    end

    subgraph Domain["Backend & Domain Engine (src/)"]
        Core["src/core (Pure Domain, Contracts & Ports)"]
        Agent["src/agent (Pi-AI, ACP, Claude CLI, Subagents & Tools)"]
        Server["src/server (Composition Root & Turn Orchestration)"]
        Store["src/store (node:sqlite WAL v13, FTS5, Blobs, Vectors)"]
    end

    CompSub <-->|"63-file cycle bypasses Scope Rule"| CompRoot
    CompSub --> Core
    CompRoot --> Core
    App --> Core
    App --> Server
    Server --> Agent
    Server --> Store
    Server --> Core
    Agent --> Core
    Store --> Core
```

### Findings & Risks

> [!WARNING]
> **The Flat `components/` Root Bypasses the Scope Rule and Creates a 63-File Runtime Cycle.**
> While [eslint.config.mjs](../../eslint.config.mjs#L67-L102) isolates `components/room`, `components/curricula`, `components/sky`, `components/sidebar`, `components/home`, and `components/platform` from one another, **~175 files still live directly in `components/*.tsx`** outside those ESLint `target` zones.
> - [curriculum-studio.tsx](../../components/curricula/curriculum-studio.tsx#L5) imports `Chat` from [chat.tsx](../../components/chat.tsx#L16-L62), which in turn imports both `components/curricula/*` (`CurriculumContextCard`, `PracticeAgendaPanel`) and `components/room/*`.
> - Static dependency analysis found a **63-file Strongly Connected Component (cycle)** threading through `components/plugin-chrome.tsx`, `components/global-search-dialog.tsx`, `components/sidebar/*`, `components/sky/chain-table-row.tsx`, and `components/composer-actions.tsx`. This defeats domain isolation and limits client-chunk tree-shaking across routes.

- **6 Smaller Internal Cycles in `src/`:**
  - `src/core/plugin-questions.ts <-> src/core/plugin-submissions.ts`
  - `src/core/native-message-scans.ts <-> src/core/contracts/plan.ts <-> src/core/compaction.ts <-> src/core/native-messages.ts`
  - `src/agent/tools/curriculum.ts <-> src/agent/tools.ts`
  - `src/store/curricula-fts.ts <-> src/store/sqlite/schema-migrations.ts <-> src/store/sqlite/db.ts`
  - `src/server/remote-model-catalog.ts <-> src/server/live-models.ts <-> src/server/model-catalog.ts <-> src/server/keys.ts <-> src/server/antigravity.ts`
  - `src/server/chats.ts <-> src/server/curricula.ts <-> src/server/side-chat.ts`
- **Minor Barrel Duplication:** [index.ts](../../src/core/index.ts#L54-L55) re-exports `./unit-room-projection.ts` twice consecutively.

---

## 3. Type Safety, Static Analysis & Tooling

### Strengths
- **Strict Compiler Configuration:** [tsconfig.json](../../tsconfig.json#L10-L15) enables `"strict": true`, `"noUncheckedIndexedAccess": true`, `"verbatimModuleSyntax": true`, and `"isolatedModules": true`. Keeping `any` down to 94 occurrences across 945 files under `noUncheckedIndexedAccess` is a strong indicator of careful type modeling.
- **Custom AST Guardrails Compensate for Linter Gaps:** [react-hooks-rules.test.ts](../../tests/react-hooks-rules.test.ts#L1-L222) uses the TypeScript compiler AST to forbid conditional hooks and hooks after early returns across `app/`, `components/`, and `plugins/`. Similarly, `tests/p-ws6-prompt-ssot-lint.test.ts` enforces prompt token ceilings and tool-schema AST complexity caps.

### Findings & Risks
- **`plugins/` Excluded from Root `npm run typecheck` (Hidden TS Compile Failure):**
  [tsconfig.json](../../tsconfig.json#L48-L52) excludes `"plugins"`, and neither `npm run typecheck` nor [verify-release.ts](../../scripts/verify-release.ts#L1-L60) runs `tsc --noEmit` against `plugins/*/tsconfig.json`. Running `tsc` per plugin revealed an active type failure in [frontend.test.ts](../../plugins/drawing-pad/tests/frontend.test.ts#L153):
  - `TS2532 / TS2722: Cannot invoke an object which is possibly 'undefined'` on `f.interceptor()!.hasPendingInput(...)`.
- **Untyped CJS/JS Pockets (`electron/` and `plugins/flashcards/`):**
  - All 19 files in `electron/*.cjs` (2,576 LOC, including [main.cjs](../../electron/main.cjs#L1-L975) at 975 LOC) are globally ignored by ESLint ([eslint.config.mjs](../../eslint.config.mjs#L24)) and excluded from TypeScript checking (no `// @ts-check` or `checkJs`).
  - Unlike the 4 TypeScript plugins, `plugins/flashcards/src/` (~2,160 LOC) is written in plain `.cjs`/`.js` without a `tsconfig.json` or `.sdk` check.
- **Minimalist ESLint Rule Surface:** [eslint.config.mjs](../../eslint.config.mjs#L34-L38) only enables `@next/next` recommended rules and `import/no-restricted-paths`. Standard rules like `react-hooks/exhaustive-deps` (stale closures in effects/memos), `@typescript-eslint/no-floating-promises`, and `import/no-cycle` are absent.

---

## 4. Data Layer & Server Performance

### Strengths
- **Zero-Addon SQLite WAL Architecture (`workbench.db v13`):** [db.ts](../../src/store/sqlite/db.ts#L1-L260) uses Node 24 / Electron 44 built-in `node:sqlite` (`DatabaseSync`) with `WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 10000`, `SAVEPOINT`-based nested `withTransaction`, and careful Windows handle-release hooks (`closeWorkbenchDbsUnder`) so temp cleanup never hits `EPERM`.
- **Content-Addressed Blobs & Heavy Detail Offloading:** Base64 images are deduplicated to disk by SHA-256 (`blobs/`), and `>16 KB` tool details are stored out-of-band in `chat_tool_details` so transcript scans stay compact.
- **Custom Porter FTS5 + Float16 Hybrid Search:** FTS5 tables preserve technical tokens (`tokenchars '+#'`) and pair cleanly with local vector search and transactional schema migrations.

### Findings & Risks

> [!IMPORTANT]
> **Redundant Full-Transcript Deserialization on Tail-Paginated Chat Routes.**
> [chats.ts](../../src/store/chats.ts#L153-L185) implements an O(limit) `getChatTail` query, **but both main consumers still load and `JSON.parse` the entire session history first**:
> 1. In `GET /api/chats/[id]?tailLimit=N` ([route.ts](../../app/api/chats/%5Bid%5D/route.ts#L52-L85)), line 52 calls `getChatForView(id)` (fetching and parsing **all** `chat_messages` + **all** heavy `chat_tool_details`), line 64 calls `getChatForView(id)` **a second time** when a plugin question/problem is pending, and line 80 then calls `getChatTail(id, ...)`—a **third** SQLite query and JSON decode for the tail slice.
> 2. In SSR [page.tsx](../../app/chat/%5Bid%5D/page.tsx#L86-L130), `getChatForView(id)` hydrates `rehydrateHeavyDetails: true` across **every** historical message in a 100+ turn lesson, even though SSR immediately slices `chat.messages.slice(startIdx)` to `SSR_TAIL_LIMIT = 20` and discards all prefix `>16 KB` tool payloads.

---

## 5. Security & Sandboxing Posture

### Strengths
- **Hardened Electron 44 Shell:**
  - [main.cjs](../../electron/main.cjs#L397-L406) enforces `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, blocks `will-attach-webview`, denies `setWindowOpenHandler`, restricts external navigation to `http:`, `https:`, and `mailto:` (without embedded credentials), and injects a strict loopback CSP ([security-helpers.cjs](../../electron/security-helpers.cjs#L15-L36)).
  - Every `ipcMain` handler validates sender window identity and loopback frame origin via `isTrustedIpcEvent`.
  - [desktop-access.ts](../../src/server/desktop-access.ts#L13-L79) + [proxy.ts](../../proxy.ts#L8-L22) protect local HTTP routes with a 32-byte per-launch capability (`timingSafeEqual`) in desktop mode and DNS-rebinding (`Host`) + CSRF (`Sec-Fetch-Site` / `Origin`) checks in browser-only mode.
- **SSRF & DNS-Rebinding Defense Across Node and Python:**
  - [safe-fetch.ts](../../src/agent/tools/safe-fetch.ts#L20-L197) validates resolved IPs (including dotted and hex IPv4-mapped IPv6 `::ffff:...` and NAT64/IMDSv6 ranges) inside the `undici` connector *and* bounds streamed bytes (`readBoundedText`).
  - [browser_fetch.py](../../scripts/browser_fetch.py#L285-L335) pins validated IPs via `CurlOpt.RESOLVE` per redirect hop (`allow_redirects=False`), preventing DNS-rebinding TOCTOU between `getaddrinfo` and socket connect.
- **Filesystem & Packaging Guards:**
  - [fs-shared.ts](../../src/agent/tools/fs-shared.ts#L48-L202) blocks `.env*`, `.ssh`, cloud/CLI credentials, browser profiles, `auth.json`, and plugin `credentials.json` across symlinks and case-sensitive variants.
  - [build-server.mjs](../../scripts/build-server.mjs#L42-L62) fails closed if `data/`, `workbench.db`, or any dev credential file ever leaks into `.next/standalone`.

### Findings & Risks

> [!CAUTION]
> **Inconsistent Subprocess Environment Scrubbing in `competitive-arena`.**
> Because [keys.ts](../../src/server/keys.ts#L120-L133) reflects saved BYOK provider keys from `auth.json` directly into `process.env`, child-process spawns must scrub `process.env`:
> - `coding-questions` ([runner.ts](../../plugins/coding-questions/src/runner.ts#L171-L205)) uses a strict allowlist + fail-closed `SECRET_ENV_KEY_RE` scrubber (`buildSafeRunnerEnv`).
> - Core CLI bridges ([safe-fetch.ts](../../src/agent/tools/safe-fetch.ts#L243)) use [auth-env.ts](../../src/core/auth-env.ts#L17-L28) (`externalCliEnv`) to strip `fillGap` keys injected from `auth.json`.
> - **However**, `competitive-arena` ([python-runner.ts](../../plugins/competitive-arena/src/python-runner.ts#L44-L53)) spreads raw `...process.env` and only deletes `LH_DESKTOP_API_SECRET` and `LH_DESKTOP_SERVER`—exposing all `auth.json` BYOK API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc.) to its Python subprocesses. (Note also that `externalCliEnv` itself retains shell-exported API keys for `browser_fetch.py`, which needs no LLM credentials.)

- **Unstreamed Response Buffering in `browser_fetch.py`:** Unlike Node's streaming `readBoundedText`, [browser_fetch.py](../../scripts/browser_fetch.py#L326-L328) accesses `resp.content` in memory before checking `len(content_bytes) > max_bytes`.

---

## 6. Frontend Craft, File Granularity & Error Hygiene

### Strengths
- **Zero-FOUT / Zero-CLS Engineering:** [layout.tsx](../../app/layout.tsx#L67-L103) server-renders active theme mode, CSS custom properties, and reduced-motion attributes on `<html>`, while preloading only the 5 primary classroom fonts and setting `preload: false` on optional faces.
- **Centralized Overlay & Focus Discipline:** `InteractionLayers`, `HostDialog`, `ExhibitStage`, and `TranscriptViewportController` centralize leaf-first `Esc` handling, focus restoration, and geometry reservation.

### Findings & Risks
- **"990-Line Ceiling" File Clustering:** 38 production files sit between **800 and 987 lines** (and another 57 between 600 and 799 lines), e.g., [session-model.ts](../../components/room/session-model.ts#L1-L20) (987 LOC), [classroom-phrases.ts](../../src/core/classroom-phrases.ts#L1-L20) (986 LOC), [chat-codec.ts](../../src/store/sqlite/chat-codec.ts#L1-L20) (984 LOC), [curriculum-mastery.ts](../../src/core/curriculum-mastery.ts#L1-L20) (981 LOC), [main.cjs](../../electron/main.cjs#L1-L20) (975 LOC), and [use-chat-room-model.ts](../../components/room/use-chat-room-model.ts#L70-L152) (956 LOC, with `ChatProps` taking **47 props**).
- **High Client-Component Ratio (`312` `"use client"` files out of 380 in `components/`):** Expected for a desktop-like interactive canvas/chat workspace, but combined with the 63-file import cycle in `components/`, shared UI primitives pull heavy client trees together.
- **257 Empty/Silent `catch` Blocks:** Most are intentional best-effort teardown or JSON fallback guards (often annotated `/* ignore */` or `/* best effort */`), though a subset in API/UI boundaries swallow parse or I/O errors without debug observability.

---

## 7. Testing, Release Verification & Documentation Hygiene

### Strengths
- **Best-in-Class Local Verification Matrix:**
  - [run-tests.mjs](../../scripts/run-tests.mjs#L1-L85) solves Windows V8 Zone OOM across 600+ test files via chunked `node --import=tsx --test` batches, `NODE_COMPILE_CACHE`, and automated SQLite handle cleanup.
  - [verify-release.ts](../../scripts/verify-release.ts#L1-L220) validates packaging invariants, blockmaps, and `latest.yml` feeds fail-closed.
  - `scripts/eval/` (~7,900 LOC) provides a full pedagogical evaluation harness with blind sanitization, student simulation, trap suites, and pairwise judging.

### Minor Hygiene Drift
- **Duplicated Script Copy:** `scripts/browser_fetch.py` (398 LOC) and `plugins/competitive-arena/seed/browser/browser_fetch.py` (344 LOC) have drifted from each other rather than sharing a single source of truth at build time.
- **Minor Documentation Drift:**
  - [README.md](../../README.md#L5) still cites `workbench.db v8`, whereas [PRODUCT.md](../../PRODUCT.md#L19) and [db.ts](../../src/store/sqlite/db.ts#L24) are at `v13`.
  - Comments in [eslint.config.mjs](../../eslint.config.mjs#L8) and [ports.ts](../../src/core/ports.ts#L7) still reference `docs/architecture.md` (which lives outside `` as `../architecture.md`) and "fs JSON/JSONL today, SQLite drop-in later" (already migrated to SQLite).

---

## 8. Prioritized Recommendations

> [!TIP]
> Addressing **P0** and **P1** below requires no architectural rewrite—each targets a small, well-isolated seam in an already well-structured codebase.

| Priority | Action Item | Primary Files | Expected Impact |
| :--- | :--- | :--- | :--- |
| **P0 (Security)** | Scrub `process.env` in `competitive-arena`'s Python runner (and strip LLM API keys before invoking `browser_fetch.py`) using an allowlist scrubber like `buildSafeRunnerEnv`. | [python-runner.ts](../../plugins/competitive-arena/src/python-runner.ts#L44-L54), [safe-fetch.ts](../../src/agent/tools/safe-fetch.ts#L243) | Prevents BYOK API keys in `process.env` from leaking to plugin/helper Python subprocesses |
| **P0 (CI / Types)** | Add per-plugin `tsc --noEmit -p plugins/<id>/tsconfig.json` to `npm run typecheck` (and `verify-release.ts`), and fix the undefined optional invocation in `drawing-pad`. | [package.json](../../package.json#L22), [frontend.test.ts](../../plugins/drawing-pad/tests/frontend.test.ts#L153) | Closes the blind spot where plugin SDK changes silently break plugin TypeScript builds |
| **P1 (Perf)** | Eliminate full-transcript `getChatForView(id)` reads when `tailLimit` is requested on `GET /api/chats/[id]`, and avoid hydrating `>16 KB` prefix `chat_tool_details` during SSR in `app/chat/[id]/page.tsx`. | [route.ts](../../app/api/chats/%5Bid%5D/route.ts#L52-L98), [page.tsx](../../app/chat/%5Bid%5D/page.tsx#L86-L130), [chats.ts](../../src/store/chats.ts#L153-L185) | Cuts SQLite I/O & JSON deserialization 2–3× on long 100+ turn sessions |
| **P1 (Arch)** | Migrate remaining root `components/*.tsx` files into `components/platform/` or feature folders (`room/`, `sky/`, `sidebar/`, `curricula/`), break the 63-file cycle, and add `import/no-cycle` to ESLint. | [eslint.config.mjs](../../eslint.config.mjs#L36-L103), [chat.tsx](../../components/chat.tsx#L16-L18) | Closes the Scope Rule bypass and improves Next.js route-level client bundle splitting |
| **P2 (Lint & Types)** | Add `eslint-plugin-react-hooks` (`exhaustive-deps`), enable `// @ts-check` on `electron/*.cjs` (or migrate `plugins/flashcards` to TS), and group `ChatProps`'s 47 props into domain sub-configs. | [eslint.config.mjs](../../eslint.config.mjs), [use-chat-room-model.ts](../../components/room/use-chat-room-model.ts#L70-L152), [main.cjs](../../electron/main.cjs) | Catches stale hook dependencies and brings the remaining ~4.7k LOC of CJS/JS under type safety |
| **P2 (Hygiene)** | Deduplicate `browser_fetch.py` in `plugins/competitive-arena/scripts/build.mjs`, remove duplicate export in `src/core/index.ts`, and update `README.md` (`v8` -> `v13`). | [index.ts](../../src/core/index.ts#L54-L55), [README.md](../../README.md#L5) | Keeps documentation and helper scripts single-sourced |
