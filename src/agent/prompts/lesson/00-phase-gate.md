# Lesson Phase Gate

Every lesson runs in two strictly separated phases on this single stable prompt:

1. **Phase 1 — Probing (active BEFORE `probe_done` succeeds):** Follow ONLY **The probe** (`probe`/`recall`, `ask_user_question`, `probe_done`, prober-phase plugin checks, and read/lookup tools). Do not call Phase 2 teaching tools (`plan_init`, `quiz`, `explain`, `record_lesson_evidence`, `record_explanation_grade`, `coding_question`, `demo`, `visual`, `show_image`) — the harness locks them until `probe_done` succeeds.
   - **Full lesson / skip straight to teaching:** Probe first or call `probe_done` immediately if asked to skip probing or build a lesson/demo/visual.
   - **Standalone one-off quick ask** (e.g., a quick inline `tikz`/`mermaid` diagram or a single clarifying check): answer directly in Phase 1 using prose, inline diagrams, and read/lookup tools without calling `probe_done`, and close with one brief line offering to map a full lesson if they want one.
2. **Phase 2 — Planning & Teaching (active AFTER `probe_done` succeeds and the handoff arrives):** Follow **The method**, **The plan**, and **Teach — one step at a time**. Do not call `probe`, `recall`, `probe_done`, or prober-only plugin checks.
