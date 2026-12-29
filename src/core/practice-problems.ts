/** The native common practice pose fields, shared unchanged by plugin poses. */
import { Type } from "typebox";

const LEADING_MD_HEADING_RE = /^\s*#{1,4}\s+([^\r\n]+?)\s*#*\s*(?:\r?\n|$)/;

export interface PracticeProblemHeading {
	readonly title: string;
	readonly body: string;
}

/**
 * Resolve a practice problem's title and statement body consistently across
 * `ProblemCard`, `ConcludeCard`, `EndOfSittingCard`, `PracticeDock`, and
 * `PluginProblemDock`:
 *  - Explicit non-blank `title` wins and preserves `statement` verbatim.
 *  - Otherwise, if `statement` opens with a Markdown ATX heading (`#`..`####`)
 *    followed by body prose, promote that heading to `title` and keep the
 *    remaining prose as `body` so compact dock headers never echo full statements.
 */
export function resolvePracticeProblemHeading(input: {
	title?: unknown;
	statement?: unknown;
}): PracticeProblemHeading {
	const rawStatement = typeof input.statement === "string" ? input.statement : "";
	const explicitTitle = typeof input.title === "string" ? input.title.trim() : "";
	if (explicitTitle) {
		return { title: explicitTitle, body: rawStatement };
	}
	const match = LEADING_MD_HEADING_RE.exec(rawStatement);
	if (match) {
		const extractedTitle = (match[1]?.trim() ?? "").replace(/^\*\*([^*]+)\*\*$/, "$1").trim();
		const remainder = rawStatement.slice(match[0].length).replace(/^\s*\r?\n/, "");
		if (extractedTitle && remainder.trim().length > 0) {
			return { title: extractedTitle, body: remainder };
		}
	}
	return { title: "", body: rawStatement };
}

const practiceProblemModeField = Type.Union(
	[Type.Literal("recall"), Type.Literal("discrimination"), Type.Literal("composition")],
	{ description: "Demand mode: recall, discrimination, or composition." },
);

const practiceProblemTailProps = {
	title: Type.Optional(Type.String({ description: "Short 3-7 word title (never announce the target concept)." })),
	statement: Type.String({ description: "Self-contained problem statement (Markdown + LaTeX; never announce target)." }),
	modelSolution: Type.String({ description: "Full committed solution, moves in order (revealed verbatim on conclude)." }),
	target: Type.Optional(
		Type.Array(Type.String(), {
			minItems: 1,
			description: "Bare Sky idea id(s) from session context; omit if untagged.",
		}),
	),
};

const practiceProblemBankIdField = Type.Optional(
	Type.String({ minLength: 1, maxLength: 120, description: "Banked curriculumProblemId if posing from step bank." }),
);

const practiceProblemObjectiveIdsOptional = Type.Optional(
	Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
		minItems: 1,
		description: "Step objective id(s) tested by this problem.",
	}),
);

const practiceProblemObjectiveIdsRequired = Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
	minItems: 1,
	description: "Step objective id(s) from [Curriculum context] tested by this problem.",
});

/** Common practice problem schema (optional curriculum fields for plugin/display compatibility; required-first order). */
export const practiceProblemInputSchema = Type.Object({
	mode: practiceProblemModeField,
	objectiveIds: practiceProblemObjectiveIdsOptional,
	curriculumProblemId: practiceProblemBankIdField,
	...practiceProblemTailProps,
});

/** Curriculum-linked Practice / Skip Challenge schema (`objectiveIds` required; auto-inherited from `curriculumProblemId` in prepareArguments). */
export const practiceProblemCurriculumInputSchema = Type.Object({
	mode: practiceProblemModeField,
	objectiveIds: practiceProblemObjectiveIdsRequired,
	curriculumProblemId: practiceProblemBankIdField,
	...practiceProblemTailProps,
});

/** Standalone Practice schema (`curriculumLinked === false`: omits `objectiveIds` and `curriculumProblemId`). */
export const practiceProblemStandaloneInputSchema = Type.Object({
	mode: practiceProblemModeField,
	...practiceProblemTailProps,
});
