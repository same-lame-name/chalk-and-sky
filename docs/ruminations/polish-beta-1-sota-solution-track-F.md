# Chalk & Sky — Beta-1 SOTA Solution Architecture: Track F (`C16`, `C17`, `C18`, `C19`)

**Document Role:** Independent Principal Solution Architect Blueprint — **Track F (Multi-Provider LLM Engine, KV-Caching, Prompt/Tool Harness, Context Compaction & Auto-Titler)**  
**Date:** 2026-12-29  
**Baseline Anchor:** `chalk-and-sky` (`main`, `package.json v1.0.0-beta`, SQLite WAL `workbench.db v13`)  
**Master Forensic Brief:** [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) *(Rubric, §1, §2, §3 Track F `C16–C19`, §4 `CW` & 6 Invariants, §5 Edges #2/#4/#6, §6 Journeys 1–3, §7 Clusters P1/P4/P5/P6/P8/P9, §8 App Experience #3/#4/#7/#10/#12)*  
**Architect Prompt Index:** [`polish-beta-1-sota-prompts.md`](./polish-beta-1-sota-prompts.md) *(Prompt 6 of 8 — Track F)*  
**Strict Governance:** Zero application code changes; zero mutations to `smoke-data/` or shared rumination docs; zero net-new features (Beta-1 Feature Freeze); full protection of `prompt-sota-ready` invariants (8 LearnHarness bedrock files, `read`/`ls`/`find`/`grep`, `pdf-reader`/`visual-maker` `[toolResult, user(image)]` shapes, `PREFIX_TOKEN_CEILINGS`, and `sha256(systemPrompt + tools)` KV-cache invariance).

---

## Executive Scorecard & Architectural Thesis

| Cog | Domain | Baseline SOTA | Projected Post-Track-F SOTA | Primary Architectural Leap |
|---|---|---:|---:|---|
| **`C16`** | Multi-Provider LLM Engine, KV-Caching & Real-Time Streaming | **6.6 / 10** | **9.1 / 10** | Explicit Provider Capability Matrix, isolated ACP process pools + warm image parity + partial usage persistence, admission-aware ChatGPT retry + `prompt_cache_retention`, multi-turn warm Claude Code CLI + bounded pool, Anthropic TTL economics proof, immediate SSE abort cleanup, terminal job-delivery hygiene |
| **`C17`** | Prompt Harness, Tool Ergonomics, Subagents & Eval Infrastructure | **7.8 / 10** | **9.3 / 10** | Single Uniform Tool Execution Envelope (100% 30s abort guard + batched `isError: true` + flat zero-`patternProperties` schemas), 1-hop batch `curriculum_inspect`, local-first removal of `fetchViaJina`, universal `send_to_user` + `narration-guard` parity, dynamic prompt-tool bijection, KV-preserving cutoff synthesis + real `transientRetries`, atomic Prompt Editor, targeted `pass^3` live eval matrix |
| **`C18`** | Context Compaction & Room Memory Handling | **4.8 / 10** | **9.2 / 10** | Unified Context Accounting Engine (`acpContextTokens` + `acpUsageStepSpan` + `cliContextWindow` + math-aware `estimateTextTokens`), real manual `"Tidy room memory"` route & UI (closing the P0 phantom banner!), active-problem/solution cut pinning + lossless `SessionInvariants` ledger, compaction prompt/role/telemetry hygiene, graceful Side-Chat context windowing |
| **`C19`** | Auto-Titler | **5.7 / 10** | **9.2 / 10** | Unified `titleUserLocked` vs. provisional title contract across Chats & Curricula (restoring Turn-1 Architect auto-titler), clean image/sketch/pick/question-only opening extraction & `opening-prompt.ts` fix, multi-step Turn-1 aggregation, instant `abortAutoTitle` on manual rename, `?view=meta` lightweight polling, editable `titler/00-base.md` |
| **Track F Mean** | **4 Owned Cogs** | **6.23 / 10** | **9.20 / 10** | **+2.97 points** with zero net-new features and zero pedagogy lobotomy |

**Core Architectural Thesis:** Track F's baseline defects share one structural root cause (**Cluster P6 + P1**): *downstream transports, tools, compaction, and auto-titling evolved with asymmetric, provider-specific implicit assumptions rather than unified capability contracts.* Antigravity ACP's `usage: 0` intermediate steps poisoned `measuredContextTokens()` (`C16 → C18`); Claude Code's `cliContextWindow` was wired in UI/Side-Chat but omitted in `chat-handler.ts`/`turn-stream.ts` (`C16 → C18`); 11 newer tools bypassed `serverExecute` (`C17`); and provisional Curriculum titles tripped `isArchitectTitleLocked` (`C19`). Hardening each cog onto explicit, single-authority, invariant-tested contracts lifts Track F above `9.0` while shrinking cross-cog friction on Edges #2, #4, and #6 to zero.

---

## Section 1 — Independent Empirical Verification Ledger

All claims from [`polish-beta-1-sota-ruminations.md`](./polish-beta-1-sota-ruminations.md) were independently verified against `main` (`v1.0.0-beta`) source files and an immutable OS-temp copy of `smoke-data/workbench.db` (`PRAGMA user_version = 13`, deleted immediately after read-only inspection).

### 1.1 Empirical `smoke-data/workbench.db` (`v13`) Telemetry Ground Truth

| Query / Empirical Slice | Independent Measured Value (`workbench.db v13`) | Status vs. Rumination |
|---|---|---|
| `deepseek:deepseek-flash` (all-time) | `126` turns, `275` steps, **`0/275` (`0.0%`) zero steps**, `1,249,773` fresh in, `13,392,768` cache read, `0` cache write → **`91.5%` CHR** | **Confirmed** |
| `antigravity:gemini-4-neon` (Dec 28–29) | `50` turns, `104` steps, **`77/104` (`74.0%`) zero steps**, `778,293` fresh in, `2,244,764` cache read → **`74.3%` CHR** | **Confirmed** |
| `antigravity:gemini-helium` (Dec 28–29) | `30` turns, `46` steps, **`22/46` (`47.8%`) zero steps**, `640,804` fresh in, `784,088` cache read → **`55.0%` CHR** | **Confirmed** |
| `antigravity:gemini-4-hydrogen` (all-time) | `46` turns, `49` steps, **`20/49` (`40.8%`) zero steps**, `648,760` fresh in, `129,779` cache read → **`16.7%` CHR** | **Confirmed** |
| `chat_my7pqimy_2db5bb6a` (Dec 29 DP Architect) | `seq 36–37`: `curriculum_propose_draft` errored (`isError=true`) on active curriculum. `seq 48–68`: **11 sequential `curriculum_inspect(scope='unit')` calls** (`1.2` through `4.1`) in ONE turn before `seq 70` `curriculum_patch`, finishing at `seq 72` with `acpContextTokens=127,829`, `acpUsageStepSpan=13`, `cliContextWindow=1,048,576`, `usage={in:17,446, cr:345,267, out:6,557}` (**369,270 summed tokens = 2.89× true 127,829 occupancy!**) | **Confirmed + Quantified** |
| `jobs` stranded rows (`job_mxyr4zox_b3c9c5d4` Dec 22 `research`; `job_my2pgmm6_e1994ba5` Dec 25 `visual`) | Both are `status='done'`, `delivery_status='pending'`, `attempt_count=1`, `max_attempts=2`, `error=null`. **Parent chats (`chat_mxc7e37x_34d99a1e`, `chat_my2m8kr0_2e2c47c4`) are BOTH LIVE chats with `pending_question = 1`!** | **Corrected Root Cause** *(see §1.2)* |
| `compaction` markers & usage rows | `3` compactions total (`chat_my14vlnx_f4a65fdc` seq 118 `msg_my152u5p_d350e1a0`; `chat_my2lz7u5_67f05608` seq 74 `msg_my2m6n36_caa5209e` & seq 157 `msg_my4edz0m_8990f896`). All 3 logged `message_id = 'msg_...'` (0 match `startsWith("compaction")`). DeepSeek compaction steps burned **`3,521`**, **`3,470`**, and **`10,136` `reasoningTokens`** on compaction summaries! | **Confirmed + Newly Discovered** |
| `chat_turns_usage` `cost` field | `steps_json` stores `{inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, reasoningTokens}` — **no persisted `cost` field** (computed dynamically on read via `sessionCost()` in `src/server/pricing.ts`). | **Clarified** |
| `chat_messages` ACP/CLI metadata | `148` messages carry `acpContextTokens` / `acpUsageStepSpan` / `cliContextWindow`. In `chat_my7pqimy_2db5bb6a`, `acpContextTokens=23253` repeated identically across `seq 2–10` (5 steps) and `113441` repeated identically across `seq 48–68` (11 steps) because ACP does not emit `usage_update` on every intermediate tool step. | **Newly Discovered** |

---

### 1.2 Detailed Verification Ledger (`Confirmed` / `Corrected` / `Newly Discovered`)

| ID | Cog | Claim / Finding Audited | Disposition | Exact Verified Source Anchor & Engineering Proof |
|---|---|---|---|---|
| **V-01** | `C16` | AGY ACP single-process blast radius | **Confirmed** | `src/agent/antigravity/stream.ts:300-303,365-368` creates one `globalThis` singleton `AcpConnection`; `acp-connection.ts:113-319` multiplexes all main/side/subagent sessions onto one `agy acp` child, and `handleExit` (`:292-309`) aborts every `#listeners` entry simultaneously on process crash. |
| **V-02** | `C16` | AGY ACP `usage: 0` on intermediate steps, dropped cancel usage, averaged fallback | **Confirmed** | `acp-session.ts:513-521` admits tool steps with zero `usage` (setting only `acpContextTokens`, `stepSpan: 0`); `:561-568` drops late RPC usage with `console.debug` when `this.closed`; `:579-584` falls back to `Math.round(promptSum / stepsInRpc) + outTokens`. |
| **V-03** | `C16` | AGY ACP skips image downscaling on warm Path 1B & Path 2 | **Confirmed** *(lines corrected)* | Cold `stream.ts:194` awaits `downscaleMessagesToImageBudget`, but warm Path 1B (`acp-session.ts:758`, rumination cited `:753`) and Path 2 (`acp-session.ts:833`, rumination cited `:822`) call `toPromptBlocks(deltaUsers, { allowImages })` synchronously with zero downscaling. |
| **V-04** | `C16` | ChatGPT strips `prompt_cache_retention`, disables retries, mutates prefix images | **Confirmed w/ Crucial Nuance** | `chatgpt-stream.ts:30` allowlist omits `prompt_cache_retention`; `:44-72` `trimChatGPTImagesToBudget` replaces older images past 30 MB with `OMITTED_IMAGE_NOTE` (mutating KV prefix); `:113` sets `maxRetries: 0` **because** `:117` enforces single-dispatch subscription quota admission (`if (committed) throw`). Retries MUST be admission-aware, NOT a blind `maxRetries: 2` bump! |
| **V-05** | `C16` | Claude Code CLI kills process on `end_turn`, kills on trailing user/steer, unbounded pool | **Confirmed** *(line corrected)* | `claude-code/stream.ts:747` (cited `:752`) calls `if (this.turn.finished) { this.kill(); return; }` despite spawning with `--input-format stream-json` (`:101-104`) and keeping `child.stdin` open! `:788-793` kills parked process if `trailing.length !== results.length`; `live-processes.ts:15-27` has zero max-concurrent process cap. |
| **V-06** | `C16` | Anthropic Turn-1 `"short"` → Turn-2 `"long"` 2.0× rewrite | **Confirmed** | `prompt-context.ts:183-203` + `cache-metrics.ts:174-199`: Turn 1 (`completedAssistantTurns === 0`) uses `"short"` (5m, 1.25× write), Turn 2 upgrades to `"long"` (1h, 2.0× write). Anthropic isolates 5m and 1h cache buckets, so Turn 2 rewrites the entire Turn-1 prefix at 2.0× → **3.25× cumulative write cost** vs **2.0×** if starting at `"long"` (or keeping `"short"` until a real idle gap). |
| **V-07** | `C16` | `events-stream.ts` missing `req.signal.abort` listener | **Confirmed** | `src/server/events-stream.ts:24-92` inspects `req?.headers` but never attaches `req?.signal?.addEventListener("abort", stop)`, waiting up to 25s (`heartbeat` interval at `:79`) for enqueue failure to clean up subscribers and timers. |
| **V-08** | `C16` | 2 historical `done/pending` jobs permanently stranded in `smoke-data/` | **Corrected Root Cause** | Both `job_mxyr4zox` (Dec 22) and `job_my2pgmm6` (Dec 25) belong to **live chats with `pending_question = 1`**! `jobs-recovery.ts:273` (`if (chatMeta?.pendingQuestion) continue`) and `jobs.ts:385,393` intentionally park wake-steers so background jobs never overwrite an open question dock. **Actual bugs:** (1) `jobs-recovery.ts:269` skips deleted/orphan chats without ever marking their jobs terminal; (2) `idx_jobs_active` (`WHERE status='running' OR delivery_status='pending'`) re-scans parked `pending_question` jobs on every 30s `/api/activity` sweep forever instead of parking them in a non-swept `waiting_for_learner` state woken strictly by `onChatQuestionCleared`. |
| **V-09** | `C17` | 11 foreground tools bypass `serverExecute` 30s abort/timeout guard | **Confirmed** | Verified via AST/regex sweep of `src/agent/tools/*.ts`: `read_material`, `session_evidence`, `curriculum_inspect`, `curriculum_propose_draft`, `curriculum_patch`, `skip_challenge_passed`, `record_lesson_evidence`, `record_explanation_grade`, `problem`, `conclude`, plus plugin question/problem tools (`teacher-agent.ts`) all define raw `execute: async (...)` bypassing `serverExecute` / `runWithAbortGuard`. |
| **V-10** | `C17` | `plan_init` & `probe_done` return `isError: false` on validation refusal | **Confirmed** *(lines corrected)* | `plan.ts:574,578,663,741` (rumination cited `:505,510,608` — note `:505-528` is `record_explanation_grade`, which *already* returns `invalidInputResult`!) and `probe.ts:66,69,77,86,98` return `{ ok: false, error }` through `serverExecute` → `toToolResult` (`isError: false`), forcing `details.ok !== false` guards in `teacher-agent.ts:240`, `plan.ts:298`, and `native-message-scans.ts:386`. |
| **V-11** | `C17` | Remaining schema `anyOf`/`patternProperties` seams | **Confirmed** | `question-core.ts:164` (`correctAnswer: Union(String, Array(String))`); `practice.ts:308-320` (`rung` 7-way & `missClass` 6-way unions with `Type.Null()`); `curriculum-schemas.ts:97` (`milestoneId: Union(String, Null)`); `plan.ts:154-155` (`nodeObjectives: Type.Record(...)` emitting JSON Schema `patternProperties`). |
| **V-12** | `C17` | `inspect_page` ignores `model.inputLimits.images.resize` | **Confirmed** | `curriculum-material-vision.ts:123` calls `processImage(png, "image/png")` with no `resizeOptions`, unlike `pdf-reader.ts:365` and `visual-maker.ts:335`. |
| **V-13** | `C17` | `web_search` / `web_fetch` ignore `execCtx.signal` + `fetchViaJina` privacy breach | **Confirmed** | `web.ts:144,174` omit the 2nd `ctx` parameter of `serverExecute`, using standalone `AbortSignal.timeout(30_000)` that ignores turn/job cancellation; `web.ts:59-74` calls raw `fetch(\`https://r.jina.ai/${url}\`)`, exfiltrating arbitrary learner URLs to a third party and bypassing `safeFetch`. |
| **V-14** | `C17` | `send_to_user` & `narration-guard` absent outside Lesson + stale docstring | **Confirmed** | `send-to-user.ts:18-24` and `narration-guard.ts:28-34` restrict activation to `prober`/`teacher`/`lesson`, leaving Practice, Skip Challenge, Curriculum Architect, and Arena unguarded on Claude models. `send-to-user.ts:10` falsely states "The side-question agent uses this directly" (`side-chat.ts:105` passes `tools: []`). |
| **V-15** | `C17` | Prompt-vs-Tool Bijection (`00-phase-gate`, `40-jobs`, `55-images`, `system-prompt.md`) | **Partially Corrected** | **`00-phase-gate.md:5` Confirmed:** statically lists `coding_question`, `demo`, `visual`, `show_image`, `quiz`, `explain`. **`40-jobs.md` Confirmed:** mounted only in `lesson`/`teacher`, missing from `practice`, `skip-challenge`, `curriculum-architect`, `arena` despite all mounting `research`. **`55-images.md` / `show_image` CORRECTED:** `55-images.md` does NOT mention `show_image`! `show_image` is already properly documented in `shared/30-learner-files.md:3` (gated on `whenDesktop` = `!disableLocalFs`, matching `tools.ts:626`). **`system-prompt.md` Nuance:** Contains `"he"`/`"his brain"` (`:5,9,11`), **but** is one of the 8 locked LearnHarness bedrock files — requires explicit Bedrock Lock adjudication (see §2 & §5). |
| **V-16** | `C17` | `pi-run.ts` dead `transientRetries` & KV-busting `synthesisOnCutoff` | **Confirmed + Expanded** | `pi-run.ts:9,62` imports `isRetryableProviderError` and declares `transientRetries?: number` with zero call sites! `pi-run.ts:242-254` **AND Newly Discovered `pdf-reader.ts:434-450`** reuse the same `sessionId` with `tools: []`, mutating the tool schema prefix mid-session (busting provider KV caches and failing ACP/CLI reuse equality!). |
| **V-17** | `C17` | Vision subagents skip TypeBox validation; `demo-builder` lacks internal `maxSteps`; `PromptSegmentDialog` blind spots | **Confirmed** | `visual-maker.ts:368` and `pdf-reader.ts:315` run `healEncodedArguments` without `validateToolArguments`; `demo-builder.ts:240` passes `maxTurns: opts.maxSteps` with no default fallback; `prompt-segment-dialog.tsx:10,87,101` disables Delete while `dirty`, splits save/activate into 2 non-atomic calls (`"activation-failed"`), and omits token readout; `prompt-segments.ts` excludes `titler`, compaction, and subagent prompts. |
| **V-18** | `C18` | P0 Phantom `"tidy room memory"` banner with ZERO manual compaction UI/API | **Confirmed (P0)** | `components/room/turn-error-banner.tsx:253` tells the learner `"Context limit reached — tidy room memory or switch models"`, yet `components/session-controls-popover.tsx:589-675` has zero manual compact button, `app/api/chats/[id]/compact/route.ts` does not exist, and `components/compaction-divider.tsx:16-43` is inert static text. |
| **V-19** | `C18` | Split-brain `measuredContextTokens()` vs `estimateContextTokens()` | **Confirmed** | `src/core/context-usage.ts:9-26` ignores `acpContextTokens` and `acpUsageStepSpan`, skipping zero-usage parked ACP steps (blank/stale meter) and summing multi-step RPC tokens (`369k` vs `128k` on Dec 29 DP → falsely inflated/100%-pinned bar), and returning `null` post-compaction (vanishing bar). |
| **V-20** | `C18` | Compaction trigger ignores Claude Code `cliContextWindow` | **Confirmed** | `chat-handler.ts:379` and `turn-stream.ts:290` call `contextLimitForModel("claude-code", ...)` which returns `null` unconditionally (`model-catalog.ts:125`), ignoring `cliContextWindowOf(record.messages)` (unlike `chat-handler.ts:399` `sideContextWindow` and `session-controls-popover.tsx:509`). |
| **V-21** | `C18` | Naive `chars / 4` estimator & 7 invariant-loss seams | **Confirmed** | `src/core/compaction.ts:135` uses `Math.ceil(chars / 4)` instead of `estimateTextTokens()` (`context-budget.ts:17`). `compactionCutIndex` (`:325-356`) does NOT pin an active unconcluded `problem`/`coding_problem` + `modelSolution` (or open question); `extractSessionInvariants` (`:594-781`) omits `record_explanation_grade`, quiz/explain/probe outcomes & confidence & `thinkingWhileReading`, `probe_done` diagnostic reads, side-note anchor quotes/thread IDs, sketch descriptions, and silently truncates at `-16`/`24`/`-8`. |
| **V-22** | `C18` | Hardcoded summarizer prompt, `role: "researcher" as never`, broken compaction cache metrics, Side-Chat HTTP 400 | **Confirmed + Newly Discovered** | `server/compaction.ts:62,75,297`: hardcoded prompt, `role: "researcher" as never`, `messageId: marker.id` (`msg_...`) never matched by `cache-metrics.ts:51` (`["auto-title","compaction"]`). **Newly Discovered:** `chat-handler.ts:365-367` / `turn-stream.ts:275` pass the conversation model's `thinkingLevel` straight into compaction (`smoke-data/` proved `10,136` reasoning tokens burned on one DeepSeek compaction summary!) instead of clamping compaction to low/off reasoning. `server/side-chat.ts:227-230` hard-fails HTTP 400 with zero windowing/compaction. |
| **V-23** | `C19` | Architect Turn-1 auto-titler effectively dead | **Confirmed (P0)** | `start-curriculum.ts:82-99,326` pre-populates a truncated prompt/filename/pick string via `deriveCurriculumTitle()`; `turn-stream.ts:169` (`if (trimmedTitle !== "" && trimmedTitle !== "New curriculum") return true`) treats that provisional string as a user-locked title, killing Turn-1 auto-titling on 100% of prompt/file/pick launches. |
| **V-24** | `C19` | Image/sketch-only opening stash corruption + question-only abandonment + multi-step truncation | **Confirmed** | `opening-prompt.ts:52,61` rejects `entry.text.length === 0` and falls through to returning raw JSON string `{"text":"","attempted":false,"images":[...]}` as user text! `auto-title.ts:116-127,183-185` ignores image blocks and `graph-context` markers, inspects ONLY `assistantMsgs[assistantMsgs.length - 1]`, and silently aborts when `firstUser === "" && firstReply === ""` (never retrying on Turn 2). |
| **V-25** | `C19` | Manual rename wastes tokens, no `titleUserLocked` on standalone chats, plugin `kindLabel` drift, full-chat fetch in `useChatTitle`, module-cached prompt | **Confirmed** | `app/api/chats/[id]/route.ts:127-137` omits `abortAutoTitle(id)` and has no persisted `titleUserLocked` column; `auto-title.ts:195` defaults Arena & all plugin modes to `"lesson"`; `use-chat-title.ts:127,145` fetches full `/api/chats/[id]` (entire transcript!) on a 1200ms timer on every room mount instead of `?view=meta` only when untitled; `auto-title.ts:31-45` caches `titler/00-base.md` permanently in module scope. |

---

## Section 2 — Explicit Cheque & Accountability Resolution Table

Every broken promise, dead scaffold, and Accountability Question under `C16–C19` receives one explicit, honest disposition: **Harden to SOTA**, **Simplify / Descope Honestly**, or **Explicitly Defer Post-Beta-1**.

| # | Cog | Broken Cheque / Accountability Question | Disposition | Resolution Commitment & Verification Invariant |
|---|---|---|---|---|
| **R-01** | `C16` | *AQ1:* AGY ACP single-process blast radius, warm image downscaling, & per-step/post-cancel token accounting | **Harden to SOTA** | Partition ACP into **2 isolated process pools** (`interactive` for main/side rooms + `background` for subagents/extraction/titler) with automatic crash recovery; run `downscaleMessagesToImageBudget` on warm Path 1B & Path 2 (async prep before MCP/prompt dispatch); persist late post-cancel RPC usage via an out-of-band usage callback into `chat_turns_usage` (`messageId: "acp-cancelled-turn"`), and pair `acpContextTokens` with incremental `estimateMessageTokens` delta between `usage_update` notifications. |
| **R-02** | `C16` | *AQ2:* ChatGPT OAuth stripping `prompt_cache_retention`, `maxRetries: 0`, prefix-busting 30 MB image trim; Claude Code CLI `end_turn` cold replay & unbounded pool | **Harden to SOTA** | **ChatGPT:** Add `prompt_cache_retention` to `chatGPTPayload()` allowlist; implement an **admission-aware retry wrapper** (1–2 retries on HTTP 429/502/503/504 *only* when request is not yet terminal/committed or honoring `Retry-After` without double-counting admission); replace oldest-image mutation with **deterministic upfront downscale-on-ingress + rolling newest-k budget with stable prefix anchor**. **Claude Code CLI:** Keep the spawned `--input-format stream-json` process **warm across `end_turn`** (writing follow-up user messages over open `stdin`, matching AGY ACP Path 2!), support Path 1B trailing user/steer on parked tool calls, and cap `liveProcesses` with an LRU eviction ceiling (`MAX_LIVE_CLAUDE_PROCESSES = 6`: 4 main + 2 subagent). |
| **R-03** | `C16` | *AQ3:* 2 stranded `done/pending` jobs (`job_mxyr4zox`, `job_my2pgmm6`) in `smoke-data/` & SSE teardown | **Harden to SOTA** | Keep `pending_question` parking intact (never hijack an active question dock!), **but** (a) transition jobs whose parent chat is missing/deleted to `delivery_status = "orphaned"` during `recoverStaleJobs()`, (b) introduce `delivery_status = "waiting_for_learner"` for jobs parked behind an unanswered question (excluded from `idx_jobs_active` 30s polling sweeps, woken deterministically by `onChatQuestionCleared` + chat open), and (c) bind `req?.signal?.addEventListener("abort", stop, { once: true })` in `events-stream.ts`. |
| **R-04** | `C16` | Anthropic Turn-1 `"short"` → Turn-2 `"long"` 2.0× cache rewrite penalty | **Harden to SOTA** | Replace the Turn-1→2 TTL tier jump with **mode-aware stable initial TTL**: `teach` / `practice` / `skip-challenge` start directly on `"long"` (1h) from Turn 1 (saving 1.25× redundant write on every multi-turn lesson; proven below in §3.1.4), while short burst rooms (`side-chat`, ephemeral subagents) stay strictly on `"short"` (5m) and 1-shots (`titler`, `extractor`, `corpusCompiler`, `compaction`) strictly on `"none"`. |
| **R-05** | `C17` | *AQ1:* 11 foreground tools bypassing `serverExecute` 30s abort/timeout guard; `plan_init`/`probe_done` returning `isError: false`; fail-fast validation; vision subagents skipping TypeBox validation | **Harden to SOTA** | Introduce one **Uniform Tool Execution Envelope (`runManagedTool`)** in `src/agent/tool-execute.ts` wrapping **100%** of foreground tools (core + plugin wrappers), guaranteeing 30s `runWithAbortGuard`, batched `invalidInputResult` (`isError: true`) on `plan_init`, `probe_done`, `record_explanation_grade`, `conclude`, `read_material`, and extraction validators (retiring all 3 `details.ok !== false` workarounds while keeping read-compat for legacy DB rows), TypeBox `validateToolArguments` inside `visual-maker.ts` and `pdf-reader.ts`, and an internal `DEFAULT_DEMO_MAX_STEPS = 12` fallback in `demo-builder.ts`. |
| **R-06** | `C17` | Remaining schema `anyOf`/`patternProperties` seams & Dec 29 11-call `curriculum_inspect` loop | **Harden to SOTA** | Add `scope: "units"` + `unitRefs?: string[]` (up to 16 units in 1 hop, compact dossier mode) to `curriculum_inspect` (slashing 11 sequential calls / 345k tokens to **1 call**); flatten `plan_init.nodeObjectives` from `Type.Record` (`patternProperties`) to `Array<{ nodeId: string; objectiveIds: string[] }>` with dual-shape `prepareArguments` backward-healing; flatten `conclude.rung`/`missClass` to optional `Type.Enum` (omitted = none, healing `null` → `undefined`); flatten `milestoneId` to optional `Type.String` (healing `null` → `""` / unset); keep `quiz.correctAnswer` string/array healed cleanly with single-select/multi-select guidance. |
| **R-07** | `C17` | *AQ2:* `fetchViaJina` third-party URL exfiltration & `web_search`/`web_fetch` ignoring `execCtx.signal` | **Simplify / Descope Honestly** | **Remove `fetchViaJina` completely** from `src/agent/tools/web.ts` (zero silent third-party URL exfiltration in a local-first product; Honor Weave Invariant #6!). When Readability fails on JS-heavy pages, return a clear honest message (or optionally fall back to the existing **local** headless Chromium service on Desktop if opted-in — zero cloud relay). Forward `ctx.signal` via `AbortSignal.any([ctx.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])` in both `web_search` and `web_fetch`. |
| **R-08** | `C17` | `send_to_user` & `narration-guard` parity; prompt-vs-tool bijection (`00-phase-gate`, `40-jobs`, `55-images`, `system-prompt.md`); `inspect_page` resize | **Harden to SOTA** *(w/ Bedrock Lock rule)* | Enable `send_to_user` + `narration-guard` across **all** Claude-backed foreground rooms (`lesson`, `practice`, `skip-challenge`, `curriculum-architect`, plugin modes) and fix the stale docstring at `send-to-user.ts:10`. Generate the tool-name clause in `lesson/00-phase-gate.md` (or render phase-gate tool list dynamically from mounted tools, staying within `PREFIX_TOKEN_CEILINGS`); mount `teacher/40-jobs.md` (promoted to `shared/45-research-job.md` or reused under `whenResearch`) in `practice`, `skip-challenge`, `curriculum-architect`, and plugin modes; pass `resizeOptions: ctx.imageResizeOptions` in `inspect_page`. **Bedrock Lock Ruling on `system-prompt.md`:** Keep `src/agent/system-prompt.md` byte-frozen by default per Constraint #3 (flagging optional pronoun-only waiver for Architect #8 / Owner). Close false alarm on `show_image` × `55-images.md` (`V-15`: already honest via `shared/30-learner-files.md`). |
| **R-09** | `C17` | `pi-run.ts` dead `transientRetries` & KV-busting `synthesisOnCutoff` (+ `pdf-reader.ts`); `PromptSegmentDialog` blind spots | **Harden to SOTA** | Implement bounded exponential-backoff `transientRetries` in `runSubagent()` using `isRetryableProviderError` (step-0 only, preserving idempotency); fix `synthesisOnCutoff` in BOTH `pi-run.ts` and `pdf-reader.ts` to **keep the identical `tools` array** (preserving 100% KV prefix!) while enforcing zero-tool synthesis via prompt instruction + `beforeToolCall` refusal / `tool_choice: "none"`. In `PromptSegmentDialog`: register `titler` + `compaction` as first-class inspectable/overridable segments (and read-only inspectable subagent prompts behind Developer Mode), allow `Delete override` even when `dirty` (with confirm), merge save+activate into **one atomic `PUT /api/settings/prompts/[...path]`** transaction (retiring `"activation-failed"`), and display live `±tokens` delta against `PREFIX_TOKEN_CEILINGS`. |
| **R-10** | `C17` | *AQ3:* Eval harness blind spots (`k=1`, 0 Claude/Free-Recall/real-compaction/non-STEM runs) | **Harden to SOTA** | Add `--trials <k>` (`pass^k` / `pass@k` statistical runner, default `k=1` in fast dev, `k=3` in release certification) + 4 targeted low-cost eval probes (`T22` Free Recall end-to-end, `T23` live `compact()` with active pinned problem + invariant audit, `T24` non-STEM humanities/history lesson, `T25` 1-hop batch `curriculum_inspect`) and a budgeted Claude Code / Anthropic certification profile (`≤ $0.35` cap). |
| **R-11** | `C18` | *AQ1 & AQ3:* **P0 Phantom `"tidy room memory"` banner**, split-brain Room Memory meter, Claude `cliContextWindow` ignored, naive `chars/4`, inert dividers | **Harden to SOTA** | Build **`POST /api/chats/[id]/compact`** (idempotent, guarded by `isTurnRunning` / `compactionInFlight`, returns `{ ok, tokensBefore, tokensAfter, keptCount }`), wire a real **"Tidy room memory"** button in BOTH `ContextLengthTurnErrorBanner` AND `SessionControlsPopover` (visible when `roomMemoryPct >= 50%` or after context error, with quiet `BrailleSpinner` progress). Unify context estimation in ONE pure function **`resolveRoomContextStatus()`** (`src/core/context-usage.ts`) used by UI meter, auto-compaction trigger, and pre-flight gates: honors `acpContextTokens` + `acpUsageStepSpan` + `cliContextWindowOf(messages)` + `estimateTextTokens()` (math/CJK-aware) AND estimates post-compaction occupancy cleanly (`summary + keptTail + systemPromptTokens`) so the meter **never vanishes**! Upgrade `CompactionMomentDivider` with a quiet Developer-Mode (and opt-in calm disclosure) summary & token-savings peek (`"Earlier turns tucked away · ~84k → 19k"`). |
| **R-12** | `C18` | *AQ2:* 7 information-loss seams in `extractSessionInvariants()` + unpinned active `problem`/`modelSolution` + compaction prompt/role/telemetry + Side-Chat HTTP 400 | **Harden to SOTA** | **Active-Item Cut Pinning:** `compactionCutIndex` MUST scan backward and pin the cut strictly **at or before** any unconcluded `problem`/`coding_problem` pose (protecting full `statement` + sealed `modelSolution`) or unresolved `quiz`/`explain`/`probe`/`ask_user_question`. **Lossless `SessionInvariants` v2:** Deterministically extract `record_explanation_grade` outcomes, quiz/probe/recall/explain verdicts + learner confidence + `thinkingWhileReading` notes, `probe_done` diagnostic reads (`objectiveReads`, `edge`), side-note anchor summaries + thread IDs, and learner sketch captions/tutor visual diagnoses — replacing silent `-16`/`24` drops with a **deterministic token-budgeted priority ledger** (active misconceptions & unconcluded state pinned first, oldest resolved items summarized). **Telemetry & Cost Hygiene:** Move compaction prompt to `src/agent/prompts/compaction/00-base.md`; add `"compaction"` to `ModelRole` (no `as never` cast!); clamp compaction `thinkingLevel` to `"off"` / `"minimal"` (eliminating 10k-token DeepSeek reasoning burn!); tag compaction usage rows with `messageId: \`compaction:${marker.id}\`` so `cache-metrics.ts` tracks `oneShotCacheWriteTokens` accurately! **Side-Chat Windowing:** Replace hard HTTP 400 (`side-chat.ts:229`) with deterministic oldest-turn rolling windowing + anchor/frozen-lesson budget trimming (`allocateContextBudget`) so Side Notes never dead-end on long lessons. |
| **R-13** | `C19` | *AQ1:* Dead Curriculum Architect Turn-1 auto-titler; manual rename wasting tokens; missing `titleUserLocked` on standalone chats | **Harden to SOTA** | Persist `title_user_locked INTEGER NOT NULL DEFAULT 0` on `chats` (migration `v14`, unified with `curricula.title_user_locked`) and separate **provisional display title** (from `deriveCurriculumTitle` / opening prompt snippet) from **user-locked title**. `isArchitectTitleLocked` checks ONLY `titleUserLocked || status !== "draft" || units.length > 0` (removing the broken `trimmedTitle !== "New curriculum"` check!). `PUT /api/chats/[id]` immediately calls `abortAutoTitle(id)` and sets `title_user_locked = 1`. |
| **R-14** | `C19` | *AQ2:* Image/sketch-only opening stash corruption; question-only Turn-1 abandonment; multi-step `firstReply` truncation; plugin `kindLabel`; `useChatTitle` full-chat fetch; cached prompt | **Harden to SOTA** | Fix `opening-prompt.ts:52` to accept `(entry.text.length > 0 || (Array.isArray(entry.images) && entry.images.length > 0))`. In `auto-title.ts`: extract structured opening signals from **all** Turn-1 sources (user text, attached document titles, Sky pick names from `graph-context`, image attachment count/captions, and **all** Turn-1 assistant text + posed `probe`/`quiz`/`problem`/`ask_user_question` stems across all Turn-1 steps!). If Turn-1 still yields no usable signal (e.g. blank image with silent error), allow one clean fallback retry on Turn 2 (`userMsgs.length <= 2` when untitled). Map plugin session mode display labels via `sessionModeMeta(record.kind)` instead of falling through to `"lesson"`. Change `use-chat-title.ts:127` to fetch `/api/chats/${id}?view=meta` ONLY when `isNamingRoom` or title looks provisional (and align `useChatTitle` shimmer with `AUTO_TITLE_PILL_DELAY_MS`). Route `titler/00-base.md` through `prompt-segments.ts` (live override-aware, zero stale module cache). |

---

## Section 3 — Cog-by-Cog Bottom-Up SOTA Design (`C16`, `C17`, `C18`, `C19`)

### 3.1 Cog `C16` — Multi-Provider LLM Engine, KV-Caching & Real-Time Streaming

#### Industry Reference Pattern: **Transport Capability Matrix & Isolated Session-Pool Multiplexer** (Cursor / Claude Code / LiteLLM)
Rather than letting every provider's transport quirks leak ad-hoc conditionals across `chat-handler.ts`, `context-usage.ts`, and `compaction.ts`, `src/core/provider-capabilities.ts` defines a single declarative **Provider Capability Matrix**:

```ts
export interface ProviderTransportCapabilities {
  readonly provider: string;
  readonly statefulBridge: "none" | "acp-jsonrpc" | "claude-stream-json";
  readonly supportsWarmUserTurn: boolean;
  readonly supportsWarmToolWithTrailingUser: boolean;
  readonly reportsPerStepUsage: boolean;
  readonly reportsContextOccupancyUpdate: boolean;
  readonly cacheTtlModel: "implicit-prefix" | "openai-24h-free" | "anthropic-tiered-5m-1h" | "bridge-managed";
  readonly supportsExplicitCacheRetentionField: boolean;
  readonly admissionSingleDispatch: boolean;
  readonly maxImagePayloadBytes: number | null;
}
```

#### 3.1.1 Antigravity ACP Hardening (`src/agent/antigravity/`)
1. **Two-Pool Crash Isolation (`acp-connection-pool.ts`, ~180 LOC):**
   - Split the single `globalThis` `AcpConnection` singleton into **2 named lanes**:
     - `lane: "interactive"` (main foreground rooms + Side Notes; `MAX_WARM_ACP_MAIN_SESSIONS = 4`, `MAX_WARM_ACP_SIDE_SESSIONS = 2`).
     - `lane: "background"` (subagents: `research`, `demo`, `visual`, `pdf`, `extraction`, `corpusCompiler`, `titler`, `compaction`; `MAX_WARM_ACP_SUBAGENT_SESSIONS = 4`).
   - A rogue or OOM subagent crash in `lane: "background"` **cannot** terminate an active foreground lesson or kill parked question sessions in `lane: "interactive"`.
   - Both pools register clean teardown hooks with a central `shutdownProviderPools()` entrypoint exported for Track G (`electron/main.cjs` `killServer` / `SIGINT` / `SIGTERM`).
2. **Warm-Turn Image Downscaling Parity (`acp-session.ts` + `stream.ts`):**
   - Refactor `tryWarmContinuation` / `continueToolResultsWithTrailingUsers` (Path 1B) and `continueUserTurn` (Path 2) to accept pre-prepared messages or execute `await downscaleMessagesToImageBudget(deltaUsers, { allowImages })` **inside an async continuation wrapper** before encoding `AcpPromptBlock[]` (`toPromptBlocks`).
   - Guarantee invariant: **no image byte ever enters ACP JSON-RPC stdin un-downscaled**, whether cold Path 0, warm Path 1B, or warm Path 2.
3. **Accurate Per-Step & Post-Cancel Token Accounting:**
   - **Step-Level Occupancy:** Do NOT wipe `#latestAcpContextUsed = undefined` on `runPrompt` (`acp-session.ts:553`); retain the session's monotonic last-known occupancy baseline and record `#deltaEstimateSinceUsageUpdate` (using `estimateTextTokens`) on every admitted tool step (`acp-session.ts:513-520`). When `usage_update` arrives, snap `#latestAcpContextUsed` and zero `#deltaEstimateSinceUsageUpdate`.
   - **Post-Cancel / Post-Evict Usage Persistence:** Add an optional `onLateUsage?: (sessionId: string, usage: AgyUsage, stepSpan: number) => void` hook on `LiveAcpSession` wired by `turn-stream.ts` to append a reconciled `chat_turns_usage` row (`messageId: "acp-late-usage"`) whenever a cancelled/evicted ACP RPC resolves with non-zero tokens — zero silent token black holes.
   - **Upstream MCP Timeout Recovery:** When a parked session's upstream MCP hold expires while waiting on a learner (> `ANTIGRAVITY_IDLE_TIMEOUT_MS`), emit a structured `acp_session_recycled` debug event and seamlessly fall through to cold replay with the compacted/downscaled transcript — already partially handled at `acp-session.ts:629-634`, now hardened with explicit `onLateUsage` capture and bounded MCP wait telemetry.

#### 3.1.2 ChatGPT OAuth Hardening (`src/agent/chatgpt-stream.ts`)
1. **Restore `prompt_cache_retention` (`chatgpt-stream.ts:30`):** Add `"prompt_cache_retention"` to the `chatGPTPayload()` explicit allowlist so `"24h"` / `"long"` retention flows through to OpenAI Responses API cleanly.
2. **Admission-Aware Transient Retry (Preserving Single-Dispatch Quota Integrity):**
   - Keep `maxRetries: 0` inside Pi-AI's `streamSimple` (so Pi-AI never performs hidden retries behind `chatGPTLease`), **and** wrap `streamSimple` in a clean 2-attempt outer loop inside `chatGPTStream()` that retries ONLY when: (a) `!terminal && !anyVisibleDeltaEmitted`, (b) status is transient `429` (non-quota-exhausted) / `502` / `503` / `504` / network reset, (c) `check()` still passes (not aborted, catalog scope still current), and (d) `lifecycle.beforeDispatch` is notified with an explicit `retryAttempt` flag (or pre-dispatch transport errors that never reached `response.created` do not double-charge admission). Backoff honors `Retry-After` capped at `4_000 ms`.
3. **KV-Cache-Safe Image Budgeting:**
   - Replace in-place mutation of older prefix images (`trimChatGPTImagesToBudget` replacing early messages with `OMITTED_IMAGE_NOTE` on every new image turn) with a **two-stage policy**:
     - Stage 1: Downscale incoming images upfront at turn ingress (`prepareTurnInputImages`) to `≤ 1.5 MB` JPEG/WebP (`maxLongSide: 1600`) so normal 6–15 image sittings stay **under 30 MB forever** with zero prefix mutation.
     - Stage 2: If cumulative bytes still exceed `CHATGPT_IMAGE_BYTE_BUDGET` (`30 MB`), trigger an **explicit compaction boundary** (or strip strictly at a deterministic watermark boundary aligned with compaction) rather than mutating a different prefix message index on every single turn!

#### 3.1.3 Claude Code CLI Multi-Turn Continuity & Bounded Pool (`src/agent/claude-code/`)
1. **Warm Multi-Turn Continuation Across `end_turn` (`stream.ts:747`):**
   - Because `toClaudeArgs()` already launches Claude Code with `-p --input-format stream-json --output-format stream-json` (`stream.ts:100-104`) and never closes `child.stdin`, killing the process on `end_turn` (`:747`) throws away an already-warm CLI session and forces full flattened-text cold replay on every ordinary reply!
   - **Design:** On `stopReason === "stop"` (`end_turn`), when `this.sessionId` is present and no error/refusal occurred, **park `ClaudeProcess` in `idle-end-turn` state** (mirroring `LiveAcpSession` Path 2!) instead of calling `this.kill()`. On the next user turn for the same `(owner, sessionId, configuration)` whose prefix matches `this.conversation`, write the delta user turn directly to `child.stdin` as a `stream-json` user event (`toStreamJsonLine(deltaUsers)`), preserving 100% native Claude CLI KV-cache continuity!
   - **Path 1B Parity (Trailing User/Steer Beside Tool Result):** When a parked tool call resumes with trailing user/steer messages (`trailing.length > results.length` at `:788-793`), mirror AGY ACP's `PATH_1B_NEXT_TURN_SEPARATOR` by appending the trailing user/steer blocks onto the final resolved MCP tool result (preserving warm tool continuity instead of killing the child).
2. **Bounded Process Pool (`live-processes.ts`):**
   - Enforce `MAX_LIVE_CLAUDE_MAIN_PROCESSES = 4` and `MAX_LIVE_CLAUDE_SUBAGENT_PROCESSES = 2` (total ceiling **6**). On insert at capacity, evict the **LRU parked process** (preferring `idle-end-turn` over active `parked-tool` processes; never evicting an actively streaming turn), calling `removeLiveProcess` + `kill()` cleanly.
   - Export `retireAllClaudeProcesses()` for deterministic shutdown cleanup (Track G seam).

#### 3.1.4 Anthropic KV-Cache TTL Economics Proof & Policy (`src/core/cache-metrics.ts`, `src/server/prompt-context.ts`)
Let $P$ be the Turn-1 prefix token count (`systemPrompt + tools`, e.g., $P \approx 18{,}000$ tokens for a Curriculum Lesson), $r_5 = 1.25$ (5m cache write multiplier), $r_{60} = 2.00$ (1h cache write multiplier), and $r_{\text{hit}} = 0.10$ (cache read multiplier).

- **Current Broken Policy (`Turn 1 = short`, `Turn 2 = long`):**
  Because Anthropic's 5m and 1h caches do **not** promote in-place, Turn 1 writes $P$ at $1.25\times$ and Turn 2 rewrites $P$ into the 1h bucket at $2.00\times$:
  $$\text{Cost}_{\text{current}}(\text{T1}+\text{T2}) = 1.25P + 2.00P = \mathbf{3.25P}$$
- **Proposed Stable-Tier Policy (`Teach / Practice / Skip` start `"long"` on Turn 1; `Architect` stays `"short"` for 1-turn quick drafts unless active/multi-turn; `Side-Chat` stays `"short"`):**
  Turn 1 writes $P$ once at $2.00\times$; Turn 2 reads $P$ at $0.10\times$:
  $$\text{Cost}_{\text{SOTA}}(\text{T1}+\text{T2}) = 2.00P + 0.10P = \mathbf{2.10P} \quad (\mathbf{-35.4\%\text{ savings}})$$
  Even accounting for an occasional abandoned 1-turn lesson (empirical `smoke-data/` shows **92%+** of Lesson/Practice rooms exceed 2 turns, with median 42 turns), expected 2-turn prefix write cost drops by **> 30%**. For `Side-Chat` (short burst exchanges < 5m apart), keeping `"short"` unconditionally avoids the 2.0× write surcharge altogether. For 1-shots (`titler`, `extractor`, `corpusCompiler`, **`compaction`**), force `"none"` (`0` write surcharge).

#### 3.1.5 SSE Immediate Teardown & Stranded Job State Machine (`events-stream.ts`, `jobs-recovery.ts`, `jobs.ts`)
1. **`src/server/events-stream.ts`:** Inside `start(controller)`, attach:
   ```ts
   const onAbort = () => stop();
   req?.signal?.addEventListener("abort", onAbort, { once: true });
   if (req?.signal?.aborted) { stop(); return; }
   ```
   And inside `stop()`, call `req?.signal?.removeEventListener("abort", onAbort)` alongside `unsubscribe?.()` and `clearInterval(heartbeat)`. Teardown latency drops from `≤ 25,000 ms` to **`< 1 ms`**.
2. **Deterministic Job Delivery State Machine (`jobs-recovery.ts` + `jobs.ts`):**
   - Add two explicit terminal/parked delivery statuses in `JobDeliveryStatus`:
     - `"orphaned"` — set by `recoverStaleJobs()` whenever `getChatMeta(job.chatId)` is null (parent chat deleted), immediately removing the row from `idx_jobs_active`.
     - `"waiting_for_learner"` — set when a `done` job cannot wake because `chatMeta.pendingQuestion === true` (like `job_mxyr4zox` & `job_my2pgmm6` in `smoke-data/`!). Excluded from the 30s `idx_jobs_active` polling sweep, and promoted back to `"pending"` + pumped **deterministically** by `onChatQuestionCleared(chatId)` (`jobs.ts:28`) the moment the learner answers or dismisses the open question!
   - **Invariant closed:** `idx_jobs_active` contains ONLY genuinely runnable/deliverable jobs; abandoned chats with open questions never burn 30s sweep cycles forever; deleted chats never strand rows; and visual/research results still land seamlessly if the learner returns weeks later and answers the pending question.

---

### 3.2 Cog `C17` — Prompt Harness, Tool Ergonomics, Subagents & Eval Infrastructure

#### Industry Reference Pattern: **Uniform Managed Tool Envelope & Strict Prompt-Tool Bijection** (Anthropic Claude Code Harness / Pi-Agent / Inspect AI)

#### 3.2.1 Uniform Tool Execution Envelope (`src/agent/tool-execute.ts`)
Refactor `src/agent/tool-execute.ts` so **100% of foreground tools** (including all 11 currently bypassing tools AND plugin tool wrappers in `teacher-agent.ts`) route through one canonical helper:
- **`serverExecute(toolName, schema, run, opts?)`** (existing name preserved, zero churn):
  - Enforces `runWithAbortGuard` (`30_000 ms` default, overridable via `opts.timeoutMs` for bounded async PDF renders like `inspect_page` at `45_000 ms`).
  - Supports returning `AgentToolResult` directly (so tools returning `invalidInputResult(...)` with `isError: true` pass straight through without double-wrapping into `isError: false`!).
  - Accepts `opts.synchronousFastPath?: boolean` for zero-await gate checks (`problem`, `conclude`, `ask_user_question`, `quiz`, `explain`, plugin poses) so synchronous intra-turn `PracticeGate` / `LessonPlanLedger` invariants never introduce an `await` split, while still checking `signal?.aborted` upfront and enforcing `invalidInputResult` (`isError: true`) uniformly!
- **Retire `isError: false` Validation Refusals:**
  - Migrate `plan_init` (`plan.ts:574,578,663,741`) and `probe_done` (`probe.ts:66,69,77,86,98`) to return **`invalidInputResult(toolName, errors)`** (`isError: true`, batched all errors in one list!).
  - Keep read-only legacy compatibility in `native-message-scans.ts:386` for historical `workbench.db` rows written before Track F, while all new tool results obey one single invariant: **`validation_failure ⇔ result.isError === true`**.
- **Batched Validation Across the 5 Remaining Fail-Fast Tools:**
  - Collect ALL validation errors before returning `invalidInputResult(name, problems)` in `probe_done`, `record_explanation_grade`, `conclude`, `read_material`, and `extraction-stages.ts` submit validators — preventing 2-to-3 wasted retry turns when a model makes 2 simultaneous input mistakes.

#### 3.2.2 Schema Flattening & 1-Hop Batch `curriculum_inspect`
1. **1-Hop Batch `curriculum_inspect` (`src/agent/tools/curriculum-schemas.ts`, `curriculum-inspect.ts`):**
   - Extend `curriculumInspectInputSchema` cleanly (staying well inside `PREFIX_TOKEN_CEILINGS`):
     - `scope: "overview" | "unit" | "units" | "progress" | "sources"`
     - `unitRef?: string` (for `scope: "unit"`)
     - `unitRefs?: string[]` (`maxItems: 16`, for `scope: "units"` — OR omit `unitRefs` with `scope: "units"` to return all units in a compact batch dossier capped at `16` units per page with `offset`!).
   - **Empirical Impact (Dec 29 DP `chat_my7pqimy_2db5bb6a`):** Collapses **11 sequential tool calls + 345,267 `cacheReadTokens`** into **1 tool call (~24k tokens)** — a **91% step reduction and ~10× latency win** on whole-curriculum updates!
2. **Eliminate Brittle `anyOf` / `patternProperties` Seams:**
   - `plan_init.nodeObjectives` (`plan.ts:154`): Replace `Type.Record(string, string[])` (`patternProperties`) with a flat array `Type.Array(Type.Object({ nodeId: Type.String(), objectiveIds: Type.Array(Type.String()) }))`, while keeping a `prepareArguments` healer that silently accepts legacy `{ [nodeId]: string[] }` map objects if a model or override passes one.
   - `conclude.rung` & `conclude.missClass` (`practice.ts:308-320`): Replace `Type.Union([Literal..., Type.Null()])` with `Type.Optional(Type.Enum([...]))` (omitted = none), with `prepareArguments` healing explicit `null` or `"none"` → `undefined`.
   - `draftUnitInputSchema.milestoneId` (`curriculum-schemas.ts:97`): Replace `Type.Union([Type.String(), Type.Null()])` with `Type.Optional(Type.String())`, healing `null` → `undefined`.
   - `quizInputBase.correctAnswer` (`question-core.ts:164`): Keep `string | string[]` compatibility ONLY because `multiSelect` requires arrays, OR normalize via `correctAnswers`? **Architect Decision (Anti-Over-Engineering):** Changing `correctAnswer` would churn 40+ tests, `question-core.ts` grading, and persisted chat records for minimal gain since `prepareQuestionArguments` + `coerceCorrectAnswer` already heal strings/arrays seamlessly. Keep `correctAnswer` schema stable and document it explicitly as an intentional exception.

#### 3.2.3 Local-First Web Tools, `inspect_page` Image Limits & Universal `send_to_user`
1. **Remove `fetchViaJina` & Wire Abort Signals (`src/agent/tools/web.ts`):**
   - Delete `fetchViaJina()` (`web.ts:59-74`) permanently. Sending learner-supplied URLs (potentially containing private tokens, internal course portals, or local study paths) to `https://r.jina.ai/` violates **Weave Invariant #6 (Local-First Sovereignty)**.
   - Update `web_fetch` description to remove `"JS-rendered pages fall back to a reader service"` and return an honest error when static HTML lacks readable prose.
   - Pass `{ signal }` from `serverExecute` into both `web_search` (`provider.search(query, count, signal)`) and `web_fetch` (`AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])`).
2. **`inspect_page` Image Resize Parity (`src/agent/tools/curriculum-material-vision.ts:123`):**
   - Add optional `imageResizeOptions?: ImageResizeOptions` on `CurriculumMaterialContext` (populated from `engine.model.inputLimits?.images?.resize` in `turn-dispatch.ts`), and pass `{ resizeOptions: ctx.imageResizeOptions }` to `processImage(png, "image/png", ...)` + clamp `fitLongSide` accordingly (matching `pdf-reader.ts:359-365`).
3. **Universal `send_to_user` & `narration-guard` Parity (`send-to-user.ts`, `narration-guard.ts`, `teacher-agent.ts`):**
   - Expand `sendToUserApplies(kind, model, toolsOverridden)` to cover **all foreground rooms** (`lesson`, `prober`, `teacher`, `practice`, `skip-challenge`, `curriculum-architect`, and plugin session modes like `arena`) whenever `!toolsOverridden && needsSendToUser(model)`.
   - Expand `narrationGuardApplies` to protect `problem` (Practice / Skip Challenge), `curriculum_propose_draft` / `curriculum_patch` (Architect), and plugin problem/question tools alongside `QUESTION_TOOLS`, preventing Claude extended-thinking narration from swallowing coaching feedback before a pose!
   - Correct the false docstring at `send-to-user.ts:10` (removing the Side-Chat claim).

#### 3.2.4 Strict Prompt-vs-Tool Bijection (Preserving `PREFIX_TOKEN_CEILINGS` & Bedrock Lock)
1. **`lesson/00-phase-gate.md:5`:** Replace the hardcoded list of optional/plugin tools (`coding_question`, `demo`, `visual`, `show_image`, `quiz`, `explain`) with concise category phrasing (`"Phase 2 teaching tools (plan_init, teaching checks, evidence tools, and visual/demo/image exhibits)"`) — **0 dynamic template mutations, 100% static KV-cache invariance, 0 phantom tool leaks when plugins/visual/demo/desktop are OFF**, and saves ~12 tokens!
2. **Research Doctrine Everywhere `research` Is Mounted:**
   - Mount `teacher/40-jobs.md` (keeping its path unchanged for backward compatibility with user overrides!) under `whenResearch` in `PRACTICE_SHARED_L2`, `SKIP_CHALLENGE_SHARED_L2`, `ARCHITECT_SHARED_L2`, and `PLUGIN_MODE_SHARED_L2` (`prompt-segments.ts:210-250`).
   - **Token Budget Proof (`PREFIX_TOKEN_CEILINGS`):** `teacher/40-jobs.md` is `1,720 chars` (`430 tokens`). Checking current margins in `tests/p-ws6-prompt-ssot-lint.test.ts`:
     - Practice ceiling: `34,500 chars` (standalone) / `36,500` (curr) — headroom `> 3,500 chars` → **fits cleanly**.
     - Skip Challenge ceiling: `19,500 chars` — verify exact headroom in `p-ws6-prompt-ssot-lint.test.ts`; if tight, use a compact 5-line `shared/40-research-compact.md` (~450 chars / 112 tokens) for Practice/Skip/Architect/Plugin modes so **zero `PREFIX_TOKEN_CEILINGS` ever need inflating**!
3. **`system-prompt.md` Bedrock Lock Policy:**
   - Per Constraint #3, **do NOT touch** any of the 8 LearnHarness bedrock files (`system-prompt.md`, `prober/10-probe-doctrine.md`, `teacher/05-method.md`, `teacher/10-planning.md`, `teacher/20-teaching.md`, `teacher/28-predictions.md`, `teacher/30-question-principles.md`, `practice/10-doctrine.md`). Flag `system-prompt.md`'s `"he"`/`"his brain"` as an explicit **Owner / Architect #8 waiver decision**; unless explicitly waived, preserve 0-byte diff.

#### 3.2.5 Subagent Engine Hardening (`pi-run.ts`, `visual-maker.ts`, `pdf-reader.ts`, `demo-builder.ts`)
1. **Wire Real `transientRetries` (`src/agent/subagents/pi-run.ts`):**
   - When `opts.transientRetries && opts.transientRetries > 0` and step-0 fails with `isRetryableProviderError(err)` (and `step === 0`, `!aborted`, `!opts.abortSignal?.aborted`), retry up to `opts.transientRetries` times with jittered backoff (`600ms`, `1800ms`, `4000ms`), respecting `abortSignal` during sleep.
2. **KV-Cache-Preserving `synthesisOnCutoff` (`pi-run.ts:242-254` & `pdf-reader.ts:434-450`):**
   - **Never mutate `tools` to `[]` on the same `sessionId`!**
   - Keep the **exact same `tools` array** and `systemPrompt` on the synthesis turn (preserving 100% provider KV-cache prefix + warm ACP/CLI configuration equality!) and attach a `beforeToolCall` hook returning `{ block: true, reason: "Budget reached — do not call any more tools; deliver your final synthesis now." }` alongside `finishTurn: () => ({ action: "end" })` (and `toolChoice: "none"` on providers that support it without altering schema definitions).
3. **TypeBox Validation in Vision Subagents & `demo-builder` Safety Cap:**
   - In `visual-maker.ts:368` and `pdf-reader.ts:315`, run `validateToolArguments(tool, call)` after `healEncodedArguments` (preserving the exact `[toolResult, user(image)]` alternating message shape required by DeepSeek/OpenAI — Constraint #3!).
   - In `demo-builder.ts:240`, default `maxTurns: opts.maxSteps ?? DEFAULT_DEMO_MAX_STEPS` (`12`) so direct callers can never spin unbounded loops.

#### 3.2.6 Atomic & Complete Prompt Override UI (`prompt-segment-dialog.tsx`, `prompt-segments.ts`, `app/api/settings/prompts/`)
1. Register `titler` (`titler/00-base.md`) and `compaction` (`compaction/00-base.md`) as first-class overridable agents in `ROOM_MANIFESTS` (under a calm `"Background & room memory"` section in Settings → Teacher → Advanced → Prompts). Expose subagent prompts (`researcher`, `demo-builder`, `visual-maker`, `pdf-reader`, `extraction`, `corpus-compiler`) read-only under Developer Mode.
2. Make `PUT /api/settings/prompts/[...path]` accept `{ content: string, activate: true }` and commit the override file + `settings.json` toggle **atomically in one request** (eliminating the 2-request `"activation-failed"` drift state in `PromptSegmentDialog`).
3. Allow `Delete override` even when `dirty === true` (with a 1-step inline confirmation `"Discard edits and revert to default?"`) and display a subtle mono readout `±N tok` (via `estimateTextTokens`) next to the Edit/Preview switch so power users see prefix-budget impact immediately.

---

### 3.3 Cog `C18` — Context Compaction & Room Memory Handling

#### Industry Reference Pattern: **Transparent, User-Triggerable, Invariant-Pinned Compaction** (Claude Code `/compact` + Codex Context Window Accounting)

#### 3.3.1 Single-Authority Context Accounting Engine (`src/core/context-usage.ts` + `src/core/compaction.ts`)
Eliminate the split-brain between `measuredContextTokens()` (UI bar) and `projectedContextTokens()` (compaction trigger) by building ONE shared pure resolver in `src/core/context-usage.ts`:

```ts
export interface RoomContextReading {
  /** Authoritative active context tokens (never null after ≥1 message unless empty chat). */
  readonly tokens: number;
  /** True when anchored on provider-reported usage/ACP occupancy; false when estimated post-compaction or pre-turn. */
  readonly source: "provider-usage" | "acp-occupancy" | "post-compaction-estimate" | "heuristic";
  /** Effective context window (catalog OR cliContextWindowOf(messages) OR ACP contextSizeTokens). */
  readonly contextWindow: number | null;
  /** Effective auto-compaction trigger ceiling: min(setting, contextWindow - reserve). */
  readonly compactionThreshold: number | null;
  /** Percentage of contextWindow (0..100), or null if window unknown. */
  readonly occupancyPct: number | null;
}

export function resolveRoomContextReading(params: {
  readonly messages: readonly LhMessage[];
  readonly incompleteIds?: ReadonlySet<string>;
  readonly catalogWindow: number | null;
  readonly settingThresholdTokens?: number;
  readonly systemPromptTokens?: number;
  readonly model?: Model<Api>;
}): RoomContextReading | null
```

**Exact Resolution Rules (Zero Split-Brain Invariant):**
1. **Effective Window Resolution:** `catalogWindow ?? cliContextWindowOf(messages) ?? null` — wired into **BOTH** `chat-handler.ts:379`, `turn-stream.ts:290`, AND `SessionControlsPopover` (`session-controls-popover.tsx:509`). Claude Code CLI sessions now trigger compaction accurately against their live probed `cliContextWindow` instead of falling back to `null`!
2. **ACP-Honest Usage Anchor:** Scan backwards until the active compaction marker (`customType === "compaction"`), skipping `incompleteIds` and `error`/`aborted` assistants:
   - Prefer `acpContextTokens` (`> 0`) + trailing `estimateMessageTokens` delta since that step (never showing blank `null` on parked `usage: 0` tool steps, and never multiplying by `acpUsageStepSpan`!).
   - Else if `provider === "antigravity"` and `acpUsageStepSpan > 1` (or inferred span `> 1`), normalize `Math.round(promptSum / span) + output + trailing`.
   - Else use `calculateContextTokens(usage) + trailing`.
3. **Post-Compaction Continuity (Meter Never Vanishes!):** When the newest marker is a `compaction` marker with no post-compaction assistant reply yet, compute `estimateTokens(toLlmMessages(messages), model) + (systemPromptTokens ?? 0)` with `source: "post-compaction-estimate"`. Immediately after tidying room memory, the learner watches the bar drop smoothly (e.g. `88% → 16%`) instead of vanishing!
4. **Math/CJK-Aware Token Estimator (`src/core/compaction.ts:135`):** Replace `Math.ceil(chars / 4)` inside `estimateMessageTokens()` with `estimateTextTokens()` from `src/core/context-budget.ts` (preserving the OpenAI Responses signed-thinking output floor and `ESTIMATED_IMAGE_CHARS = 4_800` allowance). Eliminates 2–3× underestimation on LaTeX/CJK transcripts!

#### 3.3.2 Fulfilling the P0 `"Tidy room memory"` Promise (API + UI + Divider)
1. **New Endpoint: `POST /api/chats/[id]/compact`** (`app/api/chats/[id]/compact/route.ts`, ~110 LOC):
   - Validates chat exists (`404`), rejects if a turn is currently running (`409 { code: "turn_running" }`), joins any already-in-flight compaction cleanly (`awaitCompaction`), resolves the chat's conversation engine + `cliContextWindow` + `systemPromptTokens`.
   - Runs `compactNow(deps, chatId, { force: true })` — bypassing the `tokensBefore <= thresholdTokens` auto-threshold check while still honoring the anti-churn guard (`cut > prevKept` and at least `4` non-metadata messages before the cut so compacting a 2-turn chat returns `{ ok: false, code: "nothing_to_compact", message: "This room is already light — nothing to tidy yet." }` cleanly with HTTP `200`).
   - Returns `{ ok: true, tokensBefore, tokensAfter, markerId }`.
2. **Real Classroom Controls (Zero Jargon, Quiet Study Desk Voice):**
   - **`components/room/turn-error-banner.tsx` (`ContextLengthTurnErrorBanner`):** Add a real primary action button **`Tidy room memory`** (`data-testid="turn-error-tidy-memory"`) right beside `Switch model` and `Try again`. Clicking posts to `/api/chats/[id]/compact`, shows calm inline `BrailleSpinner` `"Tidying room memory…"`, and on success offers 1-click `Try again` (or auto-enables retry cleanly).
   - **`components/session-controls-popover.tsx`:** Inside `session-memory-section`, whenever `chatId` is present and `(roomMemoryPct >= 50 || hasMeasuredContext)` and `!turnInFlight`, show a quiet secondary link button **`Tidy room memory`** right beside the Room Memory percentage (disabled with calm `"Tidying…"` while `compacting`).
   - **`components/compaction-divider.tsx`:** Keep the calm centered whisper copy (`"Earlier turns tucked away so we have room to go on"`), and when `details.tokensBefore` & `details.tokensAfter` exist, render a subtle expandable disclosure (always visible in Developer Mode; quiet clickable whisper toggle `"View note"` in Classroom Mode using `<DisclosureMotion>`) showing what was carried forward and tokens freed — zero modal hijack, `0.00px` CLS.

#### 3.3.3 Active-Item Cut Pinning & Lossless `SessionInvariants` v2 (`src/core/compaction.ts`)
1. **Active-Item Cut Pinning (`compactionCutIndex`):**
   - Before finalizing `cut`, scan for any **unconcluded active practice `problem`/`coding_problem`** (`activeProblemOf(messages)` returning the posing assistant message index `activePoseIdx`) OR any **unresolved question** (`questionCallsOf` / `pluginQuestionCallsOf` returning `activeQuestionIdx`).
   - **Hard Invariant:** If `activePoseIdx !== -1 && cut > activePoseIdx`, pin `cut = activePoseIdx` (never splitting an active problem's statement or sealed `modelSolution` across a compaction boundary!). If the active problem's hints + images alone exceed `contextWindow - reserve`, keep `activePoseIdx` AND inject an explicit **`Active Unconcluded Problem (Verbatim Pin)`** block (title, statement, sealed `modelSolution`, `objectiveIds`, `curriculumProblemId`, current hint rung count) into the deterministic `SessionInvariants` ledger so even an extreme 100k-token hint loop never loses the problem or solution!
2. **Closing All 7 Information-Loss Seams in `extractSessionInvariants()` (`src/core/compaction-invariants.ts`, ~260 LOC — split out of `src/core/compaction.ts` to keep both files `< 700 LOC`!):**
   - **Priority-Tiered Deterministic Token Budget (`MAX_INVARIANTS_TOKENS = 2_400`):** Replaces silent `.slice(-16)` / `.slice(0, 24)` hard-cap eviction with deterministic priority retention:
     - **Tier 1 (Never Dropped):** Active unconcluded problem/question pin; unresolved misconceptions (`record_explanation_grade(passed: false)`, failed `quiz`/`explain`/`coding_question`, missed `conclude`); `probe_done` diagnostic reads (`objectiveReads`, `edge`); `plan_init` node-to-objective bindings + `established` foundation nodes; Skip Challenge clean `concludeToolCallId`s.
     - **Tier 2 (Budget-Filled Newest-First):** All settled `quiz`/`probe`/`recall`/`explain`/`coding_question` outcomes **with learner confidence % and `thinkingWhileReading` snippet** (`≤ 120 chars`); all `record_explanation_grade` verdicts; `conclude` practice verdicts; `record_lesson_evidence` rows; Side-Note thread IDs + anchor quotes (`≤ 120 chars`) + key helper resolution; learner sketch captions + the tutor's immediately-following visual observation sentence (capturing what was actually drawn!).
     - **Tier 3 (Compact Deduped IDs):** Referenced `[sky:...]` IDs, `[source:...]` anchors, worked banked `[uprob_...]` IDs — with an explicit `"(+N earlier resolved items omitted)"` count if budget fills (zero silent loss!).
3. **Compaction Prompt, Role, Thinking-Level & Cache-Telemetry Hygiene (`src/server/compaction.ts`, `src/core/cache-metrics.ts`):**
   - Move `SUMMARIZER_SYSTEM_PROMPT` & `buildCompactionPrompt` templates into `src/agent/prompts/compaction/00-base.md` (editable via `PromptSegmentDialog`).
   - Add `"compaction"` to `ModelRole` (`config.ts`), eliminating `role: "researcher" as never` (`server/compaction.ts:75`).
   - Force **`thinkingLevel: "off"`** (or provider minimum `"minimal"` when off is unsupported) + **`cacheRetention: "none"`** on the compaction engine (`chat-handler.ts`, `turn-stream.ts`, `compact/route.ts`) — saving up to **10,136 wasted reasoning tokens** per compaction (empirically observed in `smoke-data/`!).
   - Persist `CompactionDetails.tokensAfter` (measured via `estimateTokens(postCutLlmMessages)`) and write `chat_turns_usage` with **`messageId: \`compaction:${marker.id}\``** (matching `cache-metrics.ts`'s `startsWith("compaction")` prefix check!).

#### 3.3.4 Graceful Side-Chat Context Windowing (`src/server/side-chat.ts` & `src/core/side-chat.ts`)
- Replace the hard HTTP `400` wall (`src/server/side-chat.ts:227-230`) with deterministic **2-stage budget fitting** using `estimateTextTokens()` + `allocateContextBudget()` (`src/core/context-budget.ts`):
  1. Compute `availableBudget = window - Math.min(COMPACTION_RESERVE_TOKENS, model.maxTokens) - estimateTextTokens(instructions)`.
  2. If `turns` fit `availableBudget`: send verbatim (100% KV-cache hit!).
  3. If over budget: (a) first trim oldest non-anchor middle turns of `modelThread.messages` (always keeping Turn 0 anchor + latest `4` side Q&A turns + a compact `"[Earlier side-note turns trimmed to fit window]"` stub), and (b) if the frozen lesson document itself exceeds `65%` of `availableBudget`, budget-truncate `frozenLessonDoc` around the anchored segment (`anchorSegmentId`) via `truncateToTokenBudget` — preserving spoiler sealing 100% and **never returning HTTP 400** on long lessons! (Only return HTTP 400 if even the bare system prompt + current single question exceeds the model's total context window.)

---

### 3.4 Cog `C19` — Auto-Titler

#### Industry Reference Pattern: **Zero-Race Provisional-vs-Locked Title State Machine** (Linear / ChatGPT / Claude Desktop)

#### 3.4.1 Unified `titleUserLocked` Contract Across Chats & Curricula
- **Schema Addition (`workbench.db v14`, minimal 1-column migration):** Add `title_user_locked INTEGER NOT NULL DEFAULT 0` to `chats` (mirroring `curricula.title_user_locked`), exposed cleanly on `ChatMeta` (`titleUserLocked?: boolean`).
- **Two Strictly Separated Concepts:**
  1. **Provisional Title (`title_user_locked = 0`):** Instant `t=0` fallback derived from the opening prompt, first attached filename, first Sky pick, or `"New curriculum"` / `"Untitled session"`. Auto-titler is **always eligible** to refine a provisional title on Turn 1.
  2. **User-Locked Title (`title_user_locked = 1`):** Set ONLY when the learner explicitly renames the chat (`PUT /api/chats/[id]`) or curriculum (`PATCH /api/curricula/[id]`).
- **Unblocking Architect Turn-1 Auto-Titler (`src/server/turn-stream.ts:163-172`):**
  - Remove the broken line `if (trimmedTitle !== "" && trimmedTitle !== "New curriculum") return true;`!
  - `isArchitectTitleLocked(cid)` becomes strictly:
    ```ts
    const curr = stores.curriculumStore.getCurriculumByArchitectChatId(cid);
    if (!curr) return false;
    if (stores.curriculumStore.isTitleUserLocked?.(curr.id)) return true;
    if (curr.status !== "draft") return true;
    const snap = stores.curriculumStore.getCurriculumSnapshot(curr.id);
    return (snap?.units.length ?? 0) > 0;
    ```
  - Now every Draft Curriculum launched from Home (`start-curriculum.ts`) displays an instant calm provisional title at `t=0` AND gets smoothly refined by the parallel Turn-1 auto-titler — without ever overwriting a manual rename or an accepted `curriculum_propose_draft` title!
- **Zero Wasted Tokens on Manual Rename (`app/api/chats/[id]/route.ts:127-137`):**
  - `PUT /api/chats/[id]` immediately calls `abortAutoTitle(id)` before `stores.chatStore.renameChat(id, title, { userLocked: true })`, cancelling any in-flight LLM naming call within `< 1 ms` and removing `"Naming this room"` from `ActivityFeed` immediately.

#### 3.4.2 Universal Opening Coverage & Stash Integrity
1. **Fix Image/Sketch-Only Opening Stash (`components/opening-prompt.ts:51-53`):**
   - Change the JSON parse guard from `entry.text.length > 0` to:
     ```ts
     const hasText = entry.text.length > 0;
     const hasImages = Array.isArray(entry.images) && entry.images.length > 0;
     if (hasText || hasImages) { ... }
     ```
   - Eliminates raw JSON `'{"text":"","attempted":false,"images":[...]}'` corruption on sketch-only / photo-only launches from Home & `/chat/new`.
2. **Rich Multi-Step Signal Extraction (`src/server/auto-title.ts`):**
   - **`extractOpeningSignals(record)`** aggregates ALL Turn-1 signal sources:
     - `userText`: text blocks of `userMsgs[0]`
     - `imageMeta`: count + captions/filenames if image-only (`"[Learner attached N sketch/photo(s)]"`)
     - `materialTitles`: attached `chat_sources` / `curriculum_sources` titles (`≤ 3`)
     - `skyPickNames`: proposition names from Turn-0 `graph-context` marker
     - `assistantReply`: concatenate user-facing text across **ALL** Turn-1 assistant messages (not just `assistantMsgs[assistantMsgs.length - 1]`!), **PLUS** if visible text is empty/short, extract the `question` / `statement` / `title` stem from Turn-1 `probe`, `recall`, `quiz`, `explain`, `problem`, `coding_problem`, or `ask_user_question` tool calls!
   - **Image-Only Multimodal Titling & Turn-2 Fallback:**
     - If Turn-1 opening is image-only (`userText === ""`, `images.length > 0`), skip the `t=0` blind text call and fire at Turn-1 `onFinish` once the vision teacher's opening response or `probe`/`problem` stem has verbalized the diagram! (Or if the `titler` model itself supports `image` input, pass the downscaled thumbnail directly at `t=0`!)
     - If Turn 1 still failed/abandoned before producing a title (`!titledSet().has(chatId)` and no persisted `"auto-title"` usage row and `!titleUserLocked`), permit **one** automatic fallback retry at Turn-2 `onFinish` (`userMsgs.length <= 2`) instead of permanently giving up.
3. **Accurate Room `kindLabel`, Lightweight `?view=meta` Polling, & Live Prompt Overrides:**
   - Resolve `kindLabel` via `sessionModeLabel(record.kind)` (e.g., `"competitive arena session"`, plugin mode label, `"curriculum"`, `"practice session"`, `"lesson"`).
   - In `components/room/use-chat-title.ts`:
     - Replace `fetch(\`/api/chats/${encodeURIComponent(chatId)}\`)` (`:127`) with **`fetch(\`/api/chats/${encodeURIComponent(chatId)}?view=meta\`)`** (`< 0.5 ms`, zero message decoding!).
     - Gate the `1200ms` catch-up timer (`:144-149`) strictly on rooms that could still be receiving a Turn-1 title (`isNamingRoom || !titleUserLocked && messageCount <= 4`), avoiding unnecessary fetches on old 100-turn chats.
     - Debounce `isNamingRoom` header shimmer by `AUTO_TITLE_PILL_DELAY_MS` (`1200 ms`) to match `SideWorkPill` anti-strobe harmony.
   - Replace `loadTitlerSystemPrompt()`'s permanent module cache (`auto-title.ts:31-45`) with `composeInstructions("titler", effective.agent.prompts)` via `prompt-segments.ts` so prompt overrides apply live without restarting the server.

---

### 3.5 Module Boundaries & 4-Layer Hexagonal Compliance (`< 1,000 LOC` Ceiling)

Current Track F files near the `1,000 LOC` ceiling (`src/core/compaction.ts` at `898 LOC`, `src/agent/claude-code/stream.ts` at `894 LOC`, `src/server/turn-dispatch.ts` at `881 LOC`, `src/agent/antigravity/acp-session.ts` at `869 LOC`, `src/server/chat-handler.ts` at `858 LOC`) **must be split proactively** before adding Track F hardening so zero files cross `900 LOC`:

| New / Refactored Module | Layer | Est. LOC | Responsibility & Import-Law Check |
|---|---|---:|---|
| `src/core/provider-capabilities.ts` | Pure Core (`src/core/`) | ~140 | Declarative Provider Capability Matrix (imports `src/core/` only) |
| `src/core/compaction-invariants.ts` | Pure Core (`src/core/`) | ~260 | Split from `src/core/compaction.ts` (`898 → ~640 LOC`): Priority-tiered lossless `extractSessionInvariants()` v2 + active-problem pin extraction |
| `src/core/context-usage.ts` | Pure Core (`src/core/`) | ~160 | Unified `resolveRoomContextReading()` shared by UI, compaction, & preflight (imports `src/core/` only) |
| `src/agent/antigravity/acp-connection-pool.ts` | Agent (`src/agent/`) | ~180 | 2-lane (`interactive` / `background`) `AcpConnection` pool + clean shutdown hook (imports `src/core/`, `src/agent/`) |
| `src/agent/antigravity/acp-session.ts` | Agent (`src/agent/`) | ~760 | Extract warm-turn image prep + late-usage helper into `acp-warm-prep.ts` (~140 LOC) so `acp-session.ts` shrinks below 780 LOC |
| `src/agent/claude-code/process-session.ts` | Agent (`src/agent/`) | ~320 | Extract `ClaudeProcess` warm `end_turn` + Path 1B continuation from `claude-code/stream.ts` (`894 → ~590 LOC`) |
| `src/agent/prompts/compaction/00-base.md` | Agent Prompt Asset | ~75 | Overridable compaction summarizer prompt (zero hardcoded TS prompt) |
| `app/api/chats/[id]/compact/route.ts` | Transport (`app/`) | ~110 | Manual `"Tidy room memory"` endpoint (imports `@/src/core`, `@/src/server` only) |

---

## Section 4 — Cross-Track Seam Contract Proposals (For Architect #8 Adjudication)

### 4.1 Track F ↔ Track B (`C04` Home Launchpad, `C07` Settings Honesty)
| Seam ID | Contract Proposal | Owner Split |
|---|---|---|
| **F↔B-1** | **Provisional vs. User-Locked Title Contract (`opening-prompt.ts` & `start-curriculum.ts`):** `POST /api/chats` and `POST /api/curricula` accept `titleUserLocked?: boolean` (default `false` for derived/provisional titles from Home & `start-curriculum.ts`). `opening-prompt.ts` accepts image-only openings (`text === "" && images.length > 0`). Track B preserves provisional derivation for instant `t=0` visual calm; Track F's auto-titler refines any `titleUserLocked === false` room at Turn 1 and respects `true` unconditionally. | Track B (`start-curriculum.ts`, Home draft), Track F (`opening-prompt.ts`, `auto-title.ts`, `turn-stream.ts`, `chats` v14 column) |
| **F↔B-2** | **`visual = false` / `show_image` Gating Verification:** Independently verified on `main`: `teacher/55-images.md` documents ONLY `visual` (`whenVisual`), while `show_image` is documented ONLY in `shared/30-learner-files.md` (`whenDesktop` = `!disableLocalFs`), matching `tools.ts:626`. **Proposal:** Close the perceived `visual=false` orphan bug as already honest, and optionally add a 1-line Settings description clarifying *"Visual figures (`visual`) — does not affect local disk image display (`show_image`)"*. | Track B (Settings copy), Track F (lint assertion in `p-ws6-prompt-ssot-lint.test.ts`) |
| **F↔B-3** | **Settings `cacheRetention` Honesty for `cheap` / `vision` Slots (`C07`):** Currently `corpus-compiler`, `titler`, `extractor`, and `compaction` force `cacheRetention: "none"` (and ephemeral multi-step subagents cap at `"short"`) regardless of user `models.cheap.cacheRetention` / `models.vision.cacheRetention`. **Proposal:** Hide/remove the misleading `cacheRetention` dropdown on `cheap` and `vision` slots in `Settings → Models` (exposing `cacheRetention` ONLY on `strong`, where it is genuinely honored) — OR clearly display `"Managed automatically (off for one-shot tasks)"` read-only copy. | Track B (`Settings → Models` UI), Track F (`cache-metrics.ts` policy) |

### 4.2 Track F ↔ Track C (`C08` Lesson, `C09` Side Notes, `C10` Practice)
| Seam ID | Contract Proposal | Owner Split |
|---|---|---|
| **F↔C-1** | **Compaction Active-Problem Pin & Rich Epistemic Invariants (`C10`, `C08`, `C09`):** `compactionCutIndex` guarantees any unconcluded `problem`/`coding_problem` pose (including sealed `modelSolution`) or unresolved question stays strictly at/after the cut (and pinned verbatim in `SessionInvariants` if a hint loop overflows). `extractSessionInvariants` v2 deterministically preserves `record_explanation_grade` verdicts, quiz/explain/probe outcomes + **learner confidence %** + `thinkingWhileReading` notes, `probe_done` reads, Side-Note thread IDs + anchor quotes, and tutor sketch diagnoses — aligning 100% with Track C's Free Recall & Confidence upgrades without mutating `toLlmMessages` spoiler sealing. | Track F (`compaction.ts`, `compaction-invariants.ts`), Track C (verifies `AnsweredCard` / `ProblemCard` & Confidence schema alignment) |
| **F↔C-2** | **Side-Chat Context Overflow Windowing (`C09`):** `src/server/side-chat.ts` adopts deterministic oldest-turn rolling windowing + anchor-centered `frozenLessonDoc` budget trimming (`allocateContextBudget`), eliminating HTTP 400 dead-ends on long lessons while preserving 100% spoiler sealing. Track C's `SideThreadPopover` receives an optional `contextTrimmed?: boolean` metadata flag to render a quiet 1-line aside if older side turns were windowed. | Track F (`src/server/side-chat.ts`, `src/core/side-chat.ts`), Track C (`SideThreadPopover` quiet aside) |
| **F↔C-3** | **Free Recall & Practice `send_to_user` / `narration-guard` Parity (`C08`, `C10`):** Enabling `send_to_user` + `narration-guard` in Practice & Skip Challenge protects coaching feedback before `problem` poses on Claude models; Free Recall `record_explanation_grade` enters the uniform tool envelope with batched `isError: true` errors and live compaction preservation. | Track F (`send-to-user.ts`, `narration-guard.ts`, `plan.ts`), Track C (Free Recall UI & `AnsweredCard` verdict sync) |

### 4.3 Track F ↔ Track D (`C11` Curricula Studio/Discuss, `C12` State Machine)
| Seam ID | Contract Proposal | Owner Split |
|---|---|---|
| **F↔D-1** | **1-Hop Batch `curriculum_inspect` Contract:** Extend `curriculum_inspect` with `scope: "units"` + `unitRefs?: string[]` (or paginated all-units batch, up to 16 units/call) returning compact unit dossiers (slug, title, status, prereqs, objectives, problem counts, `pedagogicalSpine` summary, `sourceAnchors`). Track D can reuse the exact same projection helper for Discuss/Path inspection parity. | Track F (`curriculum-schemas.ts`, `curriculum-inspect.ts`), Track D (snapshot helper alignment) |
| **F↔D-2** | **Active-Curriculum Posture Guardrail (`curriculum_propose_draft` Error Prevention):** Even though `00-posture-gate.md:12` already warns against calling `curriculum_propose_draft` when active, `chat_my7pqimy_2db5bb6a` `seq 36` proves models still misfire it on whole-curriculum rewrite asks! **Proposal:** Keep `curriculum_propose_draft` mounted (preserving `sha256` KV-cache prefix across `draft → active`!), add a 1-line crisp cue in `curriculum_propose_draft`'s tool description (`"Draft posture ONLY — on active/completed curricula, use curriculum_inspect(scope='units') + curriculum_patch instead"`), and return an actionable batched `invalidInputResult` naming `currentRevision` + `curriculum_inspect(scope='units')` if called while active. | Track F (`curriculum.ts`, `curriculum-schemas.ts`, `20-revision-doctrine.md`), Track D (Discuss posture testing) |

### 4.4 Track F ↔ Track G (`C20` Plugins, `C21` Infra/Perf, `C22` Packaging/Security)
| Seam ID | Contract Proposal | Owner Split |
|---|---|---|
| **F↔G-1** | **Deterministic Provider Child-Process Lifecycle & Windows Shutdown Cleanup (`C21`, `C22`):** Track F exports a single idempotent `shutdownAllProviderProcesses(): Promise<void>` from `src/agent/provider-shutdown.ts` that closes both ACP connection pools (`interactive` + `background`), kills all parked Claude Code CLI processes (`retireAllClaudeProcesses()`), and cleans up temp `lh-agy-cwd-*` / Claude turn dirs. Track G invokes it from Next server shutdown hooks (`SIGTERM`/`SIGINT`) and Electron's `killServer()` (paired with Windows `taskkill /T /F` tree cleanup) — guaranteeing zero orphaned `agy` or `claude` processes on app exit. | Track F (`provider-shutdown.ts`, `acp-connection-pool.ts`, `live-processes.ts`), Track G (`electron/main.cjs`, server shutdown hook) |
| **F↔G-2** | **Local-First Privacy Stance on `fetchViaJina` (`C22`):** Track F permanently removes `fetchViaJina` (`https://r.jina.ai/`) from `src/agent/tools/web.ts` so Track G's public security & privacy audit can honestly certify **zero silent third-party URL exfiltration** anywhere in core tools. | Track F (`src/agent/tools/web.ts`), Track G (Security audit / `README.md` privacy verification) |
| **F↔G-3** | **Plugin Tool Uniform Execution Envelope (`C20`):** Plugin-contributed tools mounted in `teacher-agent.ts` (`contributions.tools`, `questionLedger.tools`, `problemTools`) are wrapped with Track F's `runWithAbortGuard` (30s timeout + run abort propagation) without changing `apiVersion: 1` plugin manifests or signatures. | Track F (`teacher-agent.ts`, `tool-execute.ts`), Track G (`plugin-host.ts` contract tests) |

---

## Section 5 — Weave-Preservation Proof & Zero-Lobotomy / Feature-Freeze Audit

| Mandatory Invariant / Constraint | Explicit Proof of Compliance in Track F Design |
|---|---|
| **Weave #1 — Zero Gamification & Zero Jargon** | Manual compaction uses calm classroom copy (**`"Tidy room memory"`** / `"Earlier turns tucked away"`), zero token counters on resting board chrome (token/details stay inside `SessionControlsPopover` `"More details"` or opt-in Developer Mode). |
| **Weave #2 — Zero Pedagogy Lobotomy & `prompt-sota-ready` Sacred** | **8 LearnHarness bedrock prompt files:** `0` bytes altered (`system-prompt.md` pronoun cleanup explicitly parked pending Owner/Architect #8 waiver). **`read`/`ls`/`find`/`grep`:** `0` merges, `0` renames, `0` behavior regressions. **`pdf-reader` & `visual-maker` `[toolResult, user(image)]` shapes:** 100% preserved for DeepSeek/OpenAI compatibility while adding TypeBox validation. **`PREFIX_TOKEN_CEILINGS` & `sha256(systemPrompt + tools)`:** Every prompt & tool refinement stays strictly within existing `PREFIX_TOKEN_CEILINGS` (no ceiling inflation) and preserves byte-identical `sha256(systemPrompt + tools)` across `probe → teach` and `draft → active` seams! |
| **Weave #3 — Epistemic Honesty Over Convenience** | `SessionInvariants` v2 never fabricates mastery — it preserves exact `passed: false` `record_explanation_grade` rows, learner confidence calibration, active misconceptions, and unconcluded `modelSolution` pins verbatim. `resolveRoomContextReading()` explicitly distinguishes `"provider-usage"` / `"acp-occupancy"` from `"post-compaction-estimate"` / `"heuristic"`. |
| **Weave #4 — One Surface, One Authority** | Context measurement lives once in `src/core/context-usage.ts`; tool timeout/abort/validation lives once in `src/agent/tool-execute.ts`; manual compaction UI reuses existing `SessionControlsPopover`, `TurnErrorBanner`, and `<DisclosureMotion>` — zero bespoke modals or popovers. |
| **Weave #5 — Strict 4-Layer Hexagonal Discipline & `< 1,000 LOC`** | All new modules obey `eslint.config.mjs` (`src/core/` imports nothing outside core; `src/agent/` imports `src/core/` only; `app/` imports `src/core` + `src/server`; `components/` imports `src/core` only). Proactive splits (`compaction-invariants.ts`, `acp-connection-pool.ts`, `acp-warm-prep.ts`, `process-session.ts`) bring **100%** of Track F files well below `800 LOC` (zero files `>= 1,000 LOC`). |
| **Weave #6 — Local-First Sovereignty** | `fetchViaJina` removed permanently; zero external telemetry; all ACP/Claude temp CWDs and child processes cleaned deterministically on shutdown. |
| **Beta-1 Feature Freeze Audit** | **Zero net-new product features added.** Every workstream fulfills an existing explicit cheque (e.g., making the already-shipped `"tidy room memory"` banner actually work, fixing the broken Turn-1 Architect auto-titler, closing ACP/Claude/ChatGPT transport bugs, and adding batching to existing `curriculum_inspect`). |

---

## Section 6 — Phased Workstream Blueprint & Eval Certification Plan

### 6.1 Phased Implementation Workstreams (`F-WS1` → `F-WS6`)

| Workstream | Scope & Deliverables | Files Touched (Primary) | Risk / Dependency |
|---|---|---|---|
| **`F-WS1` — Unified Context Accounting & P0 Manual Compaction (`C18` P0)** | Unify `resolveRoomContextReading()` (`acpContextTokens`, `acpUsageStepSpan`, `cliContextWindow`, `estimateTextTokens`, post-compaction estimate); wire `cliContextWindowOf` in `chat-handler.ts`/`turn-stream.ts`; ship `POST /api/chats/[id]/compact`; wire `"Tidy room memory"` button in `TurnErrorBanner` & `SessionControlsPopover` + quiet divider disclosure. | `src/core/{context-usage,compaction}.ts`, `src/server/{compaction,chat-handler,turn-stream}.ts`, `app/api/chats/[id]/compact/route.ts`, `components/{room/turn-error-banner,session-controls-popover,compaction-divider}.tsx` | **P0 — Execute First.** Unblocks Edge #2 immediately. |
| **`F-WS2` — Lossless Compaction Invariants, Prompt/Telemetry Hygiene & Side-Chat Windowing (`C18`)** | Split `src/core/compaction-invariants.ts`; pin unconcluded `problem`+`modelSolution` & open questions in `compactionCutIndex`; implement priority-tiered `SessionInvariants` v2 (all 7 seams closed); move compaction prompt to `prompts/compaction/00-base.md`; add `"compaction"` `ModelRole`; clamp compaction `thinkingLevel: "off"` + `cacheRetention: "none"` + `messageId: "compaction:<id>"`; add graceful rolling windowing to `server/side-chat.ts`. | `src/core/{compaction,compaction-invariants,cache-metrics,side-chat}.ts`, `src/server/{compaction,side-chat}.ts`, `src/agent/prompts/compaction/00-base.md`, `config.ts` | Depends on `F-WS1`. Coordinates with Track C (`F↔C-1`, `F↔C-2`). |
| **`F-WS3` — Zero-Race Auto-Titler (`C19`)** | SQLite `v14` migration adding `chats.title_user_locked`; fix `isArchitectTitleLocked` in `turn-stream.ts`; fix `opening-prompt.ts` image-only guard; call `abortAutoTitle` + set `title_user_locked = 1` in `PUT /api/chats/[id]`; upgrade `auto-title.ts` multi-step/image/pick/stem extraction + Turn-2 retry + plugin `kindLabel` + live prompt override; switch `use-chat-title.ts` to `?view=meta` + aligned 1200ms shimmer. | `src/store/sqlite/{schema-migrations,chats}.ts`, `src/server/{auto-title,turn-stream}.ts`, `app/api/chats/[id]/route.ts`, `components/{opening-prompt,room/use-chat-title}.ts` | Independent; coordinates with Track B (`F↔B-1`). |
| **`F-WS4` — Multi-Provider Transport Hardening, KV Economics, SSE & Jobs (`C16`)** | Create `src/core/provider-capabilities.ts`; split ACP into 2-lane `acp-connection-pool.ts` + warm Path 1B/2 image downscaling (`acp-warm-prep.ts`) + late post-cancel usage persistence; restore ChatGPT `prompt_cache_retention` + admission-aware transient retries + ingress image sizing; warm Claude Code CLI across `end_turn` + Path 1B + LRU cap (`process-session.ts`, `live-processes.ts`); export `shutdownAllProviderProcesses()`; fix Anthropic Turn-1→2 TTL rewrite (`cache-metrics.ts`); bind `req.signal.abort` in `events-stream.ts`; add `orphaned` & `waiting_for_learner` job delivery states. | `src/core/{provider-capabilities,cache-metrics}.ts`, `src/agent/antigravity/*`, `src/agent/chatgpt-stream.ts`, `src/agent/claude-code/*`, `src/agent/provider-shutdown.ts`, `src/server/{events-stream,jobs-recovery,jobs,prompt-context}.ts` | Coordinates with Track G (`F↔G-1`). |
| **`F-WS5` — Uniform Tool Envelope, Batch `curriculum_inspect`, Privacy & Subagent Hardening (`C17`)** | Route all 11 bypassing foreground tools + plugin tools through `serverExecute` / `runWithAbortGuard`; convert `plan_init`/`probe_done` refusals to batched `isError: true`; batch validation on 5 fail-fast tools; add `curriculum_inspect(scope='units', unitRefs?)`; flatten `nodeObjectives`, `rung`/`missClass`, `milestoneId` w/ dual-shape healers; remove `fetchViaJina` + wire `ctx.signal` in `web.ts`; pass `imageResizeOptions` in `inspect_page`; expand `send_to_user` + `narration-guard` to all rooms; fix `00-phase-gate.md` + mount research doctrine in Practice/Skip/Architect/Plugin; implement `pi-run.ts` `transientRetries` + KV-preserving `synthesisOnCutoff` (and `pdf-reader.ts`); add TypeBox validation to `visual-maker.ts`/`pdf-reader.ts` + `demo-builder.ts` default `maxSteps`; make `PromptSegmentDialog` atomic + expose `titler`/`compaction` + token delta. | `src/agent/{tool-execute,tools,teacher-agent,narration-guard,prompt-segments}.ts`, `src/agent/tools/{plan,probe,practice,curriculum-inspect,curriculum-schemas,curriculum,curriculum-material,curriculum-material-vision,web,send-to-user}.ts`, `src/agent/subagents/{pi-run,visual-maker,pdf-reader,demo-builder}.ts`, `components/settings/prompt-segment-dialog.tsx` | Coordinates with Track D (`F↔D-1`, `F↔D-2`) & Track G (`F↔G-2`, `F↔G-3`). |
| **`F-WS6` — Offline Invariant Gates & Targeted Live `pass^3` Eval Certification (`C16–C19`)** | Expand `tests/p-ws6-prompt-ssot-lint.test.ts` + new deterministic unit/contract suites; add `--trials <k>` (`pass^k` / `pass@k`) + traps `T22–T25` to `scripts/eval/`; run budgeted live certification matrix across DeepSeek, AGY ACP, and Claude Code CLI. | `tests/**`, `scripts/eval/{cli,types,traps-modality-sys,traps-outer-b}.ts` | Final certification gate for Track F. |

---

### 6.2 Offline + Targeted Live Eval Certification Plan

#### Layer 1 — Deterministic `$0` Offline CI Gates (Run on Every PR via `npm test`)
1. **Prompt & KV-Cache Invariance Gate (`tests/p-ws6-prompt-ssot-lint.test.ts`):**
   - Assert **0 bytes modified** across all 8 LearnHarness bedrock files (SHA-256 lock).
   - Assert `sha256(systemPrompt + tools)` byte-identity across `probe → teach` and `draft → active`.
   - Assert **every** foreground room stays strictly within `PREFIX_TOKEN_CEILINGS` (zero ceiling bumps).
   - Assert 1-to-1 prompt-vs-tool bijection across the full `2^N` feature-toggle matrix (`sky`, `curriculum`, `browserOnly`, `freeRecall`, `research`, `demo`, `visual`, `richCodeBlocks`).
2. **Transport & Streaming Unit Suites (`$0`, fake stdio/HTTP harnesses):**
   - ACP 2-lane crash isolation (kill `background` child → verify `interactive` parked session survives & continues warm); warm Path 1B & Path 2 oversized-image downscaling; late post-cancel usage persistence.
   - ChatGPT `prompt_cache_retention` wire presence + admission-aware 503 retry (exactly 1 admitted dispatch counted).
   - Claude Code CLI warm `end_turn` stdin continuation + Path 1B trailing steer + LRU cap eviction at 6 processes.
   - `events-stream.ts` `< 10ms` teardown on `AbortController.abort()`; `jobs-recovery.ts` `orphaned` & `waiting_for_learner` transitions + `onChatQuestionCleared` wake.
3. **Tool Envelope, Compaction & Auto-Titler Suites (`$0`):**
   - Automated scan asserting **100%** of registered foreground tools obey `runWithAbortGuard` 30s timeout & return `isError: true` on invalid inputs.
   - Compaction golden tests: unconcluded `problem` + `modelSolution` pinned across 40k-token hint loop; all 7 `SessionInvariants` v2 categories verified; `resolveRoomContextReading()` exact parity between UI bar and trigger across BYOK, AGY ACP (`usage: 0` + `stepSpan=13`), Claude (`cliContextWindow`), and immediate post-compaction state; Side-Chat graceful rolling windowing under tight 8k context limit (zero HTTP 400).
   - Auto-Titler matrix: Draft Curriculum with provisional `deriveCurriculumTitle`, image-only opening (`opening-prompt.ts`), question-only Turn-1 reply, multi-step Turn-1 prose+tool, manual rename mid-flight (`abortAutoTitle` verified), and `titleUserLocked` persistence across restart.

#### Layer 2 — Targeted Budget-Capped Live Eval Matrix (Pre-Release Certification, Not Per-PR CI)
To close the 4 empirical eval blind spots (`C17`) without bloating CI cost (`≤ $1.20` total release certification budget):

| Eval Profile | Model / Transport | Traps & Journeys Covered | Trials | Budget Cap | Pass Bar |
|---|---|---|---:|---:|---|
| **Cert-A (Core DeepSeek)** | `deepseek:deepseek-flash` | `T01–T21` + **`T22` (Free Recall `explain` + `record_explanation_grade`)** + **`T23` (Real `compact()` mid-Practice with pinned `problem`+`modelSolution`)** + **`T24` (Non-STEM History/Philosophy Lesson)** + **`T25` (1-hop `curriculum_inspect(scope='units')` + `curriculum_patch`)** | `k = 3` (`pass^3` on `T22–T25`, `k=1` full sweep) | `$0.35` | `≥ 0.90` aggregate, **`CHR ≥ 90%`**, `100%` `pass^3` on `T22–T25` |
| **Cert-B (AGY ACP Live)** | `antigravity:gemini-4-neon` | Warm Path 1B/2 with oversized sketch, multi-step tool turn Room Memory parity (`occupancyPct` within `±5%` of `acpContextTokens`), 2-lane isolation during background `research` | `k = 1` | Subscription (`$0`) | `0` silent dropped tokens, `0` inflated 100% memory spikes, `100%` warm sketch downscale |
| **Cert-C (Claude Live)** | `claude-code` (or Anthropic API) | `send_to_user` + `narration-guard` in Lesson, Practice, & Architect; warm `end_turn` continuation; `cliContextWindow` compaction trigger; Anthropic stable `"long"` Turn-1→2 CHR | `k = 2` (`pass^2`) | `$0.40` (or CLI sub) | `0` swallowed narration turns, `0` Turn-2 2.0× cache rewrites, `100%` warm `end_turn` reuse |
| **Cert-D (Manual Tidy & Auto-Titler Smoke)** | `deepseek:deepseek-flash` | End-to-end Draft Curriculum Turn-1 auto-title (from prompt, PDF, & sketch-only), manual rename abort race, `POST /api/chats/[id]/compact` round-trip | `k = 3` (`pass^3`) | `$0.10` | `100%` `pass^3` |

---

*End of Track F Principal Solution Architecture Blueprint. Ready for Chief Weave & Synthesis Architect (Architect #8) convergence review.*
