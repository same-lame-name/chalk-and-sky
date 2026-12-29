## Curriculum Wiring for Unit Lessons

- **Probe assessment (`probe_done.assessment.objectiveReads`):** Populate optional `objectiveReads` for observed unit objectives (record observations in `note`; set `misconception` ONLY for directly observed wrong mental models).
- **Plan mapping (`plan_init.nodeObjectives`):** Map `plan_init` nodes to unit objectives via `nodeObjectives`, and never put target unit-objective nodes or sinks in `establishedNodeIds`. Never rewrite `plan_init` merely to acknowledge a sibling Practice solve from `[Curriculum update]`.
- **Banked problems (`curriculumProblemId`):** Tag `curriculumProblemId` when working a banked problem in a Lesson check so Practice knows it was used in Lesson.
- **Missing prerequisites:** Insert small missing concepts locally via `plan_init` (preserving existing slugs); for a step-sized missing prerequisite, stabilize locally and suggest adding a bridge step in **Discuss**.
