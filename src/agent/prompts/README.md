# Prompt Composition — 4-Layer Architecture

Chalk & Sky composes every foreground room prompt declaratively through [`ROOM_MANIFESTS`](../prompt-segments.ts) in strict **4-layer attention-geometry order** (`L0 → L1 → L2 → L3`), optimizing primacy for posture/phase gates, recency for voice/anti-sycophancy, and cross-persona KV-cache prefix reuse. Non-fragment documentation such as this README never enters any prompt.

## The 4 Orthogonal Layers

| Layer | Name (`PromptLayer`) | Role | Examples |
|---|---|---|---|
| **L0** | `posture` | Room posture & phase exclusivity gates (primacy anchor) | `lesson/00-phase-gate.md`, `curriculum-architect/00-posture-gate.md` |
| **L1** | `doctrine` | Immutable pedagogical & epistemic doctrine | `system-prompt.md`, `prober/10`, `teacher/{05..30}`, `practice/{00,10}`, `skip-challenge/{00,10}`, `curriculum-architect/{00,10,20}`, `side-chat/00`, `shared/15-accuracy.md`, `shared/16-mental-model.md` |
| **L2** | `mechanics` | Session-invariant & tool-aligned operational mechanics | `lesson/19-curriculum-lesson.md`, `teacher/{40,50,55}`, `shared/{17,18,19,20,21*,22,25,29,30,35,40}`, `side-chat/{10,20,25,90}` |
| **L3** | `voice` | Swappable voice & anti-sycophancy (recency anchor) | `shared/10-voice.md` (strictly sole target of Layer 3 Persona swap) |

## Canonical Foreground Rooms (`discoverPromptAgents()`)

| Room (`PromptAgent`) | L0 Posture Gate | L1 Doctrine | L2 Mechanics (Static & Conditional) | L3 Voice |
|---|---|---|---|---|
| **Lesson** (`lesson`) | `lesson/00-phase-gate.md` | `system-prompt.md` → `prober/10` → `teacher/{05..30}` → `shared/{15,16}` | `teacher/40` (`research`) → `teacher/50` (`demo`) → `teacher/55` (`visual`) → `shared/{17 (Sky), 18, 19 (curriculum)}` → `lesson/19` (`curriculum`) → `shared/{20, 21-choice+25 (choice) OR 21-free (free), 22, 29, 30 (desktop), 35, 40}` | `shared/10-voice.md` |
| **Practice** (`practice`) | *(Single posture)* | `practice/{00,10}` → `shared/{15,16}` | `shared/{17 (Sky), 18, 19 (curriculum), 22, 29, 30 (desktop), 35, 40}` | `shared/10-voice.md` |
| **Skip Challenge** (`skip-challenge`) | *(Single posture)* | `skip-challenge/{00,10}` → `shared/{15,16}` | `shared/{17 (Sky), 18, 19, 22, 29, 30 (desktop), 35, 40}` | `shared/10-voice.md` |
| **Curriculum** (`curriculum-architect`) | `curriculum-architect/00-posture-gate.md` | `curriculum-architect/{00,10,20}` → `shared/15` | `shared/{17 (Sky), 18, 29, 30 (desktop), 35, 40}` | `shared/10-voice.md` |
| **Side Notes** (`side-chat`) | *(Single posture)* | `side-chat/00` → `shared/15` | `side-chat/10` (Discuss parent) → `side-chat/20` → `side-chat/25` (`rich-code-blocks` active) | `shared/10-voice.md` → tail-pinned `side-chat/90-style.md` (`mechanics`) |
| **Plugin Modes** *(e.g. `arena`)* | *(Mode `00-base.md`)* | `<mode>/*.md` → `shared/{15,16}` | `shared/{17 (Sky), 18, 22, 29, 30 (desktop), 35, 40}` | `shared/10-voice.md` |
| **Titler** (`titler`) | *(Internal background role — not listed in Settings)* | `titler/00-base.md` | — | — |

Legacy split aliases (`prober`, `teacher`) remain supported in `ROOM_MANIFESTS` for unit tests and backward compatibility; production Lesson sessions always compose unified `lesson`.

## Catalog vs. Active Composition (`PromptCompositionContext`)

[`src/agent/prompt-segments.ts`](../prompt-segments.ts) cleanly separates two views:
- **`listCatalogSegments(agent)` / `effectiveCatalogPromptSegments(agent, switches)`:** Returns ALL overridable segments for a room (including mutually exclusive and conditional fragments with their `conditionHint`) for `GET /api/settings/prompts` and `allSegmentPaths()`.
- **`listActiveSegments(agent, ctx?)` / `effectivePromptSegments(agent, switches, ctx?)`:** Evaluates session-invariant and tool-aligned predicates from `PromptCompositionContext` (`curriculumLinked`, `browserOnly`, `skyEnabled`, `quizzingMechanic`, `enabledJobTools`, `sideParentKind`, `richCodeBlocksEnabled`). When `ctx` is omitted, defaults to desktop `choice` standalone runtime so `shared/21-choice-craft.md` and `shared/21-free-recall.md` never co-compose.

### KV-Cache Prefix Invariance Law
Only strictly session-invariant or tool-array-aligned predicates may gate static segments. Mid-session transitions (`probe → plan → teach` across `probe_done`, `draft → active` across *"Begin this path"*, mid-sitting material attachment, side notes, and sketches) NEVER mutate the static prompt or tool array — they flow exclusively through append-only message deltas and tool-result ACKs.

## Overrides and Defaults

User override files mirror segment keys under [`PROMPTS_OVERRIDE_DIR`](../../../config.ts) (normally `data/prompts/`, relocated by `LH_DATA_DIR`). Existing override paths (`system-prompt.md`, `prober/*`, `teacher/*`, `practice/*`, `curriculum-architect/*`, `shared/*`) remain 100% preserved and valid.

An override takes effect only when **both** `settings.json` → `agent.prompts[segmentPath] === true` **and** the override file exists on disk. An enabled empty override contributes no text after trimming. Path grammar is validated in [`src/core/prompt-segments.ts`](../../core/prompt-segments.ts); CRUD lives in [`src/store/prompt-overrides.ts`](../../store/prompt-overrides.ts).

## Single-Source Fragment Ownership

Each cross-cutting concern lives in exactly one fragment:
- Voice, anti-sycophancy, `"your Sky"` naming, zero internal machinery → `shared/10-voice.md`
- Thinking fields, `TRANSCRIBED SPEECH` leniency, 3-step visual/sketch rubric → `shared/16-mental-model.md`
- Two-plane Sky mastery (`practiced N×` vs. `lesson checks X/Y`) → `shared/17-learning-evidence.md`
- Curriculum step cross-room laws (lookup hierarchy, `[Curriculum update]`, authorial fidelity) → `shared/19-curriculum-room.md`
- Lesson-only curriculum wiring (`probe_done.assessment.objectiveReads`, `plan_init.nodeObjectives`, `curriculumProblemId`, local detours) → `lesson/19-curriculum-lesson.md`
- Interactive HTML demos (`demo`, gated strictly on `enabledJobTools.demo`) → `teacher/50-demos.md`
- Precision static SVG figures, learner image annotation, and PDF figure crops (`visual`, gated strictly on `enabledJobTools.visual`) → `teacher/55-images.md`
- Graded question common craft + `ask_user_question` → `shared/20-question-tools.md` (+ `21-choice-craft.md` / `25-confidence.md` OR `21-free-recall.md`)
- Attached study materials (6 `read_material` actions) + Board Self-Containment → `shared/29-study-materials.md`
- Unattached desktop local files (`find`/`ls`/`grep`/`read`/`pdf`/`show_image`) → `shared/30-learner-files.md`
- Markdown, LaTeX, callouts, 4-tier visual routing, clickable citations → `shared/40-formatting.md`
