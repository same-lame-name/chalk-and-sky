import type { PluginProblemTypeDefinition, PluginQuestionTypeDefinition } from "learnharness-plugin-api";
import type { CodingTests } from "./test-result.ts";

export const QUESTION_TYPE_ID = "code";
export const PROBLEM_TYPE_ID = "code";
export type CodingPayload = {
  language: string;
  starterCode?: string;
  tests: CodingTests;
};
export type CodingQuestionPayload = CodingPayload & { modelSolution: string };

const executionInstructions = [
  "- Workspace: code writes to `solution.<ext>` (`solution.py`, `solution.js`, `solution.ts`, `solution.cpp`, `solution.c`, `solution.rs`, `solution.go`, `<PublicClass>.java`/Main.java) AND `answer.txt` in a fresh cwd (30-second limit, 64 KiB cap, no network/installs); `tests.code` goes to `tests.program` standard input.",
  "- Runtimes: use an exact executable + stdin args from `Detected local runtimes` (`python` `['-']`, `py` `['-3','-']`, `node` `['-']`) — never assume python3 or sh on Windows; if pending/timed out, use standard PATH executables.",
  "- Compiled (C++/C/Java/Rust/Go): drive from `python`/`node` `['-']`. Use Windows-safe binaries (`sol.exe` on `os.name == 'nt'`/`win32`, `./sol` on POSIX), compile `solution.cpp`/`solution.c`/`solution.rs`/`solution.go`, print compiler stderr and exit nonzero on compile failure, then run per case. For Java, discover the `.java` file in cwd, compile with `javac`, and run that class (never hardcode `Main` for `public class Solution`).",
  "- TypeScript: `node -` stdin does not strip TS — spawn `process.execPath` on `solution.ts` (`--experimental-strip-types` on Node `< 22.18`/`23.x`; Node 24+ strips natively).",
  "- Output: catch per-case errors (no bare assert); print `PASS: Case 1 (<in>)` or `FAIL: Case 2 (<in>): expected <X>, got <Y>` plus summary (`2 of 3 cases passed`); exit 0 iff all pass.",
  "- Conceptual audit: tests are observations, not proof of correctness. Inspect exact code + thinking for hardcoding, wrong complexity, or missed edge cases.",
].join("\n");

export const instructions =
  "For code checks, use coding_question with language, optional starterCode, tests:{program,args,code}, and Markdown modelSolution (fenced code block + optional explanation, authored with the question, revealed after submission, not executed or automatically checked).\n" +
  executionInstructions;

export const practiceInstructions =
  "For coding practice, use coding_problem with top-level statement, mode, optional metadata, and committed Markdown modelSolution (never put modelSolution inside payload — payload holds ONLY {language, starterCode?, tests}). Never execute the model solution.\n" +
  executionInstructions +
  "\nPractice accepts repeated submissions; test results are observations, not automatic conclusion. Review code, thinking, and tests, allow revisions, and remember: Only the existing conclude tool records your final assessment (never reveal modelSolution before conclusion; keep any post-conclude remark to one brief takeaway without repeating 'Verdict: ...' or tallies).";

export function buildTeacherInstructions(runtimeHeader?: string | null): string {
  const trimmed = runtimeHeader?.trim();
  return trimmed ? `${instructions}\n\n${trimmed}` : instructions;
}

export function buildPracticeInstructions(runtimeHeader?: string | null): string {
  const trimmed = runtimeHeader?.trim();
  return trimmed ? `${practiceInstructions}\n\n${trimmed}` : practiceInstructions;
}

export const definition = {
  id: QUESTION_TYPE_ID,
  label: "Coding question",
  contractVersion: 1,
  showThinking: true,
  questionSchema: {
    type: "object",
    properties: {
      language: {
        type: "string",
        pattern: "\\S",
        description: "Language name or alias (e.g. python, javascript, typescript, c, cpp, java, rust, go, sql). Any language is permitted.",
      },
      starterCode: {
        type: "string",
        description: "Optional starter code for the learner to edit.",
      },
      modelSolution: {
        type: "string",
        pattern: "\\S",
        description: "Required Markdown model solution (fenced code + optional explanation), revealed only after submission.",
      },
      tests: {
        type: "object",
        description: "Required test recipe using installed local tools (no installs or downloads).",
        properties: {
          program: { type: "string", pattern: "\\S", description: "Installed executable on PATH or explicit path (no implicit shell)." },
          args: { type: "array", items: { type: "string" }, description: "Literal argument vector including stdin-reading flag (no shell expansion)." },
          code: { type: "string", pattern: "\\S", description: "Complete driver code sent to program's stdin. Reads/compiles learner's solution.<ext> (answer.txt alias) in cwd; prints per-case PASS/FAIL + summary; exits 0 iff all cases pass; no installs/downloads." },
        },
        required: ["program", "args", "code"],
        additionalProperties: false,
      },
    },
    required: ["language", "tests", "modelSolution"],
    additionalProperties: false,
  },
  answerSchema: { type: "string", pattern: "\\S" },
  teach: {
    toolName: "coding_question",
    description: "Pose a coding check with language, optional starterCode, tests:{program,args,code}, and Markdown modelSolution. Runs tests against solution.<ext> (answer.txt alias) and returns code, thinking, and test observations.",
  },
} satisfies PluginQuestionTypeDefinition;

export const problemDefinition = {
  id: PROBLEM_TYPE_ID,
  label: "Coding problem",
  contractVersion: 1,
  tool: {
    toolName: "coding_problem",
    description: "Pose a coding practice problem. Top-level fields hold statement, mode, optional metadata, and committed Markdown modelSolution; payload accepts ONLY {language, starterCode?, tests} (never put modelSolution inside payload). Runs tests against solution.<ext> (answer.txt alias) and returns observations; conclude via conclude.",
  },
  problemSchema: {
    type: "object",
    properties: {
      language: definition.questionSchema.properties.language,
      starterCode: definition.questionSchema.properties.starterCode,
      tests: definition.questionSchema.properties.tests,
    },
    required: ["language", "tests"],
    additionalProperties: false,
  },
  submissionSchema: definition.answerSchema,
} satisfies PluginProblemTypeDefinition;

/** Extract optional language string from a saved question/problem payload without throwing on unknown shapes. */
export function readLanguage(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const language = (payload as Record<string, unknown>).language;
  return typeof language === "string" && /\S/.test(language) ? language : undefined;
}

/** Narrow the public plain-schema payload without relying on a TypeBox-only static brand. */
export function readTests(payload: unknown): CodingTests {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Coding question payload is unavailable.");
  const tests = (payload as Record<string, unknown>).tests;
  if (tests === null || typeof tests !== "object" || Array.isArray(tests)) throw new Error("Coding question test recipe is unavailable.");
  const recipe = tests as Record<string, unknown>;
  if (typeof recipe.program !== "string" || !/\S/.test(recipe.program) || !Array.isArray(recipe.args) || !recipe.args.every(arg => typeof arg === "string") || typeof recipe.code !== "string" || !/\S/.test(recipe.code)) throw new Error("Coding question test recipe is invalid.");
  return { program: recipe.program, args: recipe.args, code: recipe.code };
}

/** Readiness is not correctness, and must never trim the actual answer. */
export function isReady(code: string): boolean {
  return /\S/.test(code);
}

export function normalizeLineEndings(code: string): string {
  return code.replace(/\r\n?/g, "\n");
}
