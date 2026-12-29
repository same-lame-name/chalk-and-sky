/**
 * Convenience re-export barrel for the Curriculum Architect agent builder (`Stage B-1`).
 */
export { createCurriculumArchitectAgent, type CurriculumArchitectAgent } from "./teacher-agent.ts";
export {
	createCurriculumArchitectTools,
	createCurriculumPatchTool,
	createCurriculumProposeDraftTool,
	createSkipChallengePassedTool,
	type CurriculumArchitectToolContext,
	type SkipChallengeToolContext,
} from "./tools/curriculum.ts";
