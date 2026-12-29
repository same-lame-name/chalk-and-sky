# Chalk & Sky

**Chalk & Sky** (`v1.0.0-beta`) is a local-first, single-user personal learning instrument built for deep technical, mathematical, scientific, and conceptual study over weeks and months.

It pairs a calm, warm classroom desk (**Paper** daylight default + evening **Chalk**) with structured Socratic tutoring (**Lessons**), cold-retrieval **Practice** (with sealed solutions and progressive hint rungs), multi-week source-grounded **Curricula**, a durable personal knowledge graph (**Your Sky**) enriched with living mastery evidence, and unified cross-app `Ctrl+K` **Enquiry** — running 100% locally on SQLite WAL (`workbench.db v13`) and content-addressed blobs via **Next.js 16**, **React 19**, and **Electron 44**.

Built on top of upstream [LearnHarness](https://github.com/amosblomqvist/learnharness).

---

## Core Capabilities

- **Inner Classroom Loop (Lessons & Practice):**
  - KV-cache-stable Unified Lesson (**Prober → PlanTree → Teacher**) with zero-chatter diagnostic probing, inline interactive checks (MCQ & Free Recall), confidence rails, thinking notes, voice dictation, and spoiler-sealed margin **Side Notes**.
  - Sealed-solution **Practice** with progressive hint rungs (`R0–R5`), objective validation, live step agenda, and zero-hint **Skip Challenges**.
- **Outer Mastery Loop (Curricula & Unified Study Materials):**
  - Learner-co-designed DAG curricula (**Folio** spatial map, **Syllabus** TOC, **Ghost Patch** previews, and **Discuss** advisor) grounded in local PDFs (including scanned/visual-only PDFs), DOCX, EPUB, HTML, Markdown, and Desktop study folders.
  - Background dossier & problem-bank compilation, verified cold-retrieval mastery folding, and Cepeda-spaced revisits.
- **Your Sky & Cross-App `Ctrl+K` Enquiry:**
  - Append-only reasoning chains (premises → conclusion) charting ideas into Your Sky with two-plane mastery evidence (`sky_node_evidence`), unified Notebooks, and hybrid Porter+`+#` FTS5 + Float16 semantic search across Sky, Curricula, Materials, Lessons, and Side Notes.
- **Built-In Plugins (`plugins/`):**
  - *Core classroom instruments & tools:* `drawing-pad` (vector scratchpad & image annotation), `rich-code-blocks` (TikZ, SMILES chemistry, ABC music), `coding-questions` (CodeMirror 6 workbench & local test runners).
  - *Opt-in Labs (gated behind Settings → General → Developer mode):* `flashcards` (FSRS-6 recall) and `competitive-arena` (ThemeCP ladders).
- **Multi-Provider Freedom & Local-First Privacy:**
  - BYOK across 36+ API providers + custom OpenAI-compatible endpoints via `@earendil-works/pi-ai`, plus **Antigravity ACP (`agy acp`)**, **Claude Code CLI**, ChatGPT/OAuth subscriptions, and local Ollama embeddings.
  - Zero telemetry and zero cloud lock-in; all chats, SQLite data, blobs, and keys remain strictly on your machine.

---

## Prerequisites

- **Node.js 24+** (uses Node 24's built-in `node:sqlite` WAL engine — no native SQLite C++ compilation required)
- **npm 10+**
- **Git**
- *Optional:*
  - **Python 3.10+** + `curl_cffi` (`pip install curl_cffi`) for enhanced web fetching (`scripts/browser_fetch.py`)
  - **Antigravity CLI (`agy acp`)**, **Claude Code CLI (`claude`)**, or **Ollama** if using local CLI/embedding providers

---

## Quick Start (Compile & Run in Web Mode)

```bash
git clone https://github.com/same-lame-name/chalk-and-sky.git
cd chalk-and-sky

npm ci
npm run plugins:setup
npm run dev
```

Open **http://localhost:3000** in your browser.

### Production Web Build

```bash
npm run build
npm start
```

---

## Running with the Included Sample Smoke Data (`smoke-data/`)

This repository ships a sanitized real-world Beta-1 sample workspace in [`smoke-data/`](./smoke-data/) containing multi-week **Curricula** (*Dynamic Programming*, *Questions on Weighing*, *Mechanics*, *Parity*, *Fermi Problems*), **Lessons** (with sketches, diagrams, and Side Notes), **Practice** sittings, **Your Sky** (`117` stars, `67` reasoning chains, `204` mastery evidence records), compiled study dossiers, and `1,547` semantic embeddings (`workbench.db v13`, zero personal credentials or local user paths).

To explore the sample workspace **without modifying tracked files in git**, copy `smoke-data/` to the gitignored `.smoke-run/` scratch directory and point `LH_DATA_DIR` at it:

### Windows (PowerShell)

```powershell
# 1. Make a disposable copy so git stays clean
Copy-Item -Recurse -Force .\smoke-data .\.smoke-run

# 2. Launch web dev mode against the sample data
$env:LH_DATA_DIR = (Resolve-Path .\.smoke-run).Path
npm run dev
```

### macOS / Linux (Bash / Zsh)

```bash
# 1. Make a disposable copy so git stays clean
cp -R ./smoke-data ./.smoke-run

# 2. Launch web dev mode against the sample data
LH_DATA_DIR="$(pwd)/.smoke-run" npm run dev
```

> **Tip:** To simulate a completely clean fresh install ignoring shell environment keys, run `npm run dev:fresh` (Bash) or set `LH_DATA_DIR=.fresh-data` and `LH_IGNORE_ENV_KEYS=1`.

---

## Building & Running as a Packaged Desktop App (`dist:app`)

Chalk & Sky wraps its Next.js 16 standalone server inside an **Electron 44** desktop shell (`127.0.0.1` loopback with per-launch desktop capability auth).

### 1. Build the Unpacked Runnable Desktop App (`npm run dist:app`)

```bash
npm ci
npm run plugins:setup
npm run dist:app
```

`npm run dist:app` (alias for `npm run desktop:pack`) verifies Electron runtime dependencies, generates app icons, builds the curated Next.js standalone payload (`npm run build:server`, verifying zero data/secret leakage), and outputs a ready-to-run desktop bundle under `dist/`:

- **Windows:** `dist\win-unpacked\Chalk & Sky.exe`
- **macOS:** `dist/mac-arm64/Chalk & Sky.app` *(or `dist/mac/Chalk & Sky.app`)*
- **Linux:** `dist/linux-unpacked/chalk-and-sky`

### 2. Launch the Packaged Desktop App

**Normal launch** (stores your data in your OS user-data folder, e.g., `%APPDATA%\Chalk & Sky\data` on Windows):

```powershell
# Windows PowerShell
& ".\dist\win-unpacked\Chalk & Sky.exe"
```

**Launch packaged `dist:app` against the included `smoke-data/`:**

```powershell
# Windows PowerShell
Copy-Item -Recurse -Force .\smoke-data .\.smoke-run
$env:LH_DATA_DIR = (Resolve-Path .\.smoke-run).Path
& ".\dist\win-unpacked\Chalk & Sky.exe"
```

### 3. Build the Windows Installer (`desktop:dist`) or Run Desktop Dev Mode

- **Windows NSIS Installer** (`dist\Chalk-and-Sky-Setup-1.0.0-beta.exe` + `dist\win-unpacked\`):
  ```bash
  npm run desktop:dist
  ```
- **Live Desktop Development** (hot-reloading Next.js + Electron window):
  ```bash
  npm run desktop:dev
  ```

---

## Configuring Providers & API Keys

Once the app is running, open **Settings → Providers** (or `Ctrl+,` / `⌘,`):

1. **BYOK API Providers:** Add keys for OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, or any custom OpenAI-compatible endpoint (stored locally in `auth.json`, never committed).
2. **Local CLI & Subscription Bridges:** Enable **Antigravity ACP** (`agy acp`), **Claude Code CLI** (`claude`), or native browser subscriptions under **Settings → Providers**.
3. **Model Slots:** Configure **Main teacher** (`strong`), **Fast helper** (`cheap`), and **Vision** slots under **Settings → Teacher**.
4. **Semantic Search (Optional):** Configure OpenAI, Google, OpenRouter, custom, or local **Ollama** embeddings under **Settings → Your Sky**.
5. **Voice Dictation (Optional):** Add a **Deepgram** API key under **Settings → Providers → Dictation**.

---

## Development, Testing & Verification Commands

| Command | What It Does |
|---|---|
| `npm run dev` | Sync plugin SDK, build core plugins, start Next.js dev server (`http://localhost:3000`) |
| `npm run build` | Build core plugins + Next.js production bundle |
| `npm run build:server` | Assemble & validate `.next/standalone` server payload (fail-closed asset & leak checks) |
| `npm run dist:app` | Build runnable unpacked Electron 44 desktop app in `dist/` |
| `npm run desktop:dist` | Build Windows NSIS installer + unpacked app in `dist/` |
| `npm run desktop:dev` | Run Next.js dev server + Electron shell concurrently |
| `npm run typecheck` | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` | Enforce 4-layer hexagonal import boundaries (`eslint .`) |
| `npm test` | Run the full offline unit, render, contract, and SQLite test suite |
| `npm run plugins:check-sdk` | Verify plugin SDK v1 type definitions are in sync |
| `npm run electron:check-deps` | Verify `electron-builder.yml` main-process dependency closure |
| `npm run smoke:providers` | Offline verification of Pi-AI / OAuth provider runtime closure |
| `npm run smoke:server` | Live loopback smoke test of the built standalone server |
| `npm run verify:release` | Run the local pre-release verification gate (`tsx scripts/verify-release.ts local`) |

---

## Runtime Environment Variables

| Variable | Purpose |
|---|---|
| `LH_DATA_DIR` | Overrides the mutable data directory (`workbench.db`, `blobs/`, `settings.json`, `graph/`, `core-plugin-data/`). Defaults to `<repo>/data` in web mode and `%APPDATA%\Chalk & Sky\data` in packaged desktop mode. |
| `LH_AUTH_FILE` | Overrides the BYOK key store path (defaults to `<repo>/auth.json` in web mode and `%APPDATA%\Chalk & Sky\auth.json` in desktop mode). |
| `LH_IGNORE_ENV_KEYS` | Set to `1` to ignore shell-exported LLM API keys and read only from `LH_AUTH_FILE` (useful for fresh-user testing). |

---

## Repository Structure

```text
app/             Next.js 16 App Router pages, SSR shells, styles, and REST/SSE API routes
components/      React 19 classroom UI, platform primitives, Curricula, Sky, Sidebar, Settings
src/core/        Pure browser-safe domain logic, contracts, mastery/DAG/layout/typography math
src/agent/       Stateless per-turn agents, L0–L3 prompt engine, 27 core tools, subagents, provider bridges
src/server/      Composition root, turn orchestration, compaction, corpus compiler, embeddings, plugin host
src/store/       SQLite WAL (v13) engine, FTS5 indexes, Float16 vectors, content-addressed blob store
docs/            Living vision, system architecture, and Beta-1 SOTA rumination & architect plans
electron/        Hardened Electron 44 desktop wrapper, IPC, menus, auto-updater, security helpers
plugins/         Built-in plugin sources (drawing-pad, rich-code-blocks, coding-questions + Labs)
scripts/         Build, packaging, SDK sync, smoke verification, test runner, and eval harness
smoke-data/      Sanitized Beta-1 sample workspace (workbench.db v13 + blobs + settings)
tests/           620+ automated unit, render, contract, and SQLite test suites
PRODUCT.md       Product positioning, principles, and accessibility commitments
DESIGN.md        Quiet Study Desk visual design system and token specification
THIRD-PARTY.md   Consolidated third-party license and attribution notices
```

---

## License & Credits

Licensed under **[AGPL-3.0-only](./LICENSE)**. See **[THIRD-PARTY.md](./THIRD-PARTY.md)** for full upstream and bundled dependency notices.
