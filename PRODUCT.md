# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Self-directed learners studying technical, mathematical, scientific, and conceptual domains over weeks and months — working locally on desktop (Windows/macOS via Electron 44) or in a local browser, often alongside textbooks, PDFs, code, and notes.

## Product Purpose

**Chalk & Sky** is a local-first, single-user personal learning instrument that pairs a calm, warm classroom tutoring surface (Lessons, Practice, Competitive Arena) with a durable personal knowledge graph (**Your Sky**) and multi-week **Curricula**. Success means the learner builds genuine, tested understanding without surveillance, gamification, developer jargon, or visual fatigue.

## Positioning

A **source-grounded, open-domain, two-loop mastery tutor**:
- **Inner Loop (Lesson & Practice):** Socratic probing before teaching, explicit structured `PlanTree` lessons, sealed-solution Practice with progressive hint rungs (`R0–R5`), and zero-chatter honesty ("A capability without evidence is untested, not absent").
- **Outer Loop (Your Sky, Curricula & Unified Study Materials):** Append-only reasoning chains (premises → conclusion) charting ideas into Your Sky with live mastery evidence (`sky_node_evidence`), user-co-designed DAG curricula grounded in local books, scanned PDFs, and study folders (`corpus_sources` + `corpus_chunks` + `corpus_source_dossiers`) with verified objective-level mastery and Cepeda-spaced revisits, and fair cross-app `Ctrl+K` Enquiry across Curricula, Materials, Your Sky, Lessons, and Side Notes — running 100% locally on SQLite WAL (`workbench.db v13`) + content-addressed blobs with multi-provider freedom (Pi-AI BYOK, Antigravity ACP, Claude Code CLI, ChatGPT/OAuth subscriptions).

## Operating Context

- Desktop-first personal workspace (`LH_DATA_DIR`, Electron 44 wrapping Next.js 16 standalone server on `127.0.0.1`), equally usable in a standard desktop or narrow/mobile browser (`390×844` to `1440×900+`, `200%` zoom, OS/in-app `Reduce motion`).
- Learners frequently switch between long reading sessions, interactive checks/practice problems, visual exhibits (diagrams, interactive demos, sketches, PDF crops), Your Sky graph inspection, and multi-week Curriculum roadmaps.

## Capabilities and Constraints

- **Local-first privacy:** All sessions, SQLite data, blobs, and keys stay on the user's machine; zero telemetry or cloud lock-in.
- **Zero-jargon classroom voice:** All board surfaces use human classroom language (`Your Sky`, `Lessons`, `Practice`, `Curricula`) — never raw tool names, JSON fields, or engineering terminology (Developer Mode is strictly opt-in).
- **Zero-CLS reading calm:** Exhibits, docks, sidebars, and room curtains reserve geometry upfront (`<ExhibitStage>`, `<AssetFocusStage />`, `TranscriptViewportController`, `<RoomLoadingShell>`) so prose never jumps under the reader's eyes.
- **Warm Paper default + evening Chalk:** Fresh installs boot into warm daylight **Paper** (`#f7f4ec`); evening **Chalk** (`#1d211f`) and custom themes stay first-class.
- **Extensible Plugin Platform (`apiVersion: 1`):** Three core classroom plugins (`coding-questions`, `drawing-pad`, `rich-code-blocks`) share host overlays (`<ExhibitStage>`, `<AssetFocusStage />`), `E10` semantic Paper/Chalk tokens, and `MOTION_CONTRACT`; optional Labs plugins (`competitive-arena`, `flashcards`) stay opt-in behind Developer Mode.

## Brand Commitments

- **Name:** Chalk & Sky.
- **Voice:** Quiet craftsmanship, honest feedback, dry clarity, zero hype, zero XP/streaks/confetti/gamification.
- **Typography commitment:** Five intentional voices — **Literata** (Teacher & Titles), **Google Sans** (Interface chrome), **Google Sans Flex** (Student voice), **JetBrains Mono** (Code & math telemetry), and **Shantell Sans** (Hand-drawn sketches & diagrams).

## Evidence on Hand

- Living product philosophy and 11 classroom principles: `docs/vision.md`.
- Living technical architecture and 4-layer import law: `docs/architecture.md`.
- Beta-1 SOTA forensic audit & hardening brief: `docs/ruminations/polish-beta-1-sota-ruminations.md`.
- Working Paper/Chalk CSS token system (`app/styles/tokens.css`, `src/core/themes.ts`) and motion contract (`src/core/motion-contract.ts`).

## Product Principles

1. **Experience is the product:** Calm focus, reading craft, and spatial predictability outrank feature density.
2. **One surface, one authority:** Navigation, dialogs, sheets, dropdowns, exhibits, and sketch maps live once in `components/platform/` and are reused across every room.
3. **Epistemic honesty over false comfort:** Never confuse exposure or imported stars with verified understanding; never rubber-stamp skipped mastery.
4. **Restraint on choices:** Every inspector or action bar holds one clear primary action, at most one secondary action, and an overflow menu (`≤4` visible choices).
5. **Respect the learner's clock:** Never ambush settled verdicts with auto-popping modals; never nag with forced streaks or unsolicited background rewrites.

## Accessibility & Inclusion

- WCAG 2.2 AA target: ≥4.5:1 body contrast, ≥3:1 large text/UI contrast, `44×44px` coarse-pointer (`@media (pointer: coarse)` / `<760px`) hit targets, deterministic leaf-first `Esc` and focus restoration (`InteractionLayers`), `200%` zoom without overflow or clipped controls, and full OS + in-app `Reduce motion` parity (`0ms` programmatic glides).
