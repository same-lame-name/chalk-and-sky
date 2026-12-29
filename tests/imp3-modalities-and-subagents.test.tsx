import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { PATHS } from "../config.ts";
import {
	buildSubagentSteer,
	isSubagentFailure,
	newCompactionMarker,
	resolveTheme,
	sideChatLessonDocument,
	type LhMarkerMessage,
	type LhMessage,
	type PluginProblemSnapshot,
	type PluginQuestionSnapshot,
} from "../src/core/index.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { indexCorpusSourceChunks } from "../src/store/corpus-chunks.ts";
import { composeSideChatInstructions } from "../src/agent/side-chat.ts";
import { buildSidePerTurnReference } from "../src/server/side-chat-grounding.ts";
import { formatRunResult } from "../src/agent/subagents/demo-builder.ts";
import { AppearanceProvider } from "../components/settings/appearance.tsx";
import { DemoOutputCard } from "../components/artifacts/demo-card.tsx";
import { normalizeTikzSource } from "../plugins/rich-code-blocks/src/tex-normalize.ts";
import { INSTRUCTIONS as RICH_INSTRUCTIONS } from "../plugins/rich-code-blocks/src/contract.ts";
import {
	instructions as CODING_TEACH_INSTRUCTIONS,
	practiceInstructions as CODING_PRACTICE_INSTRUCTIONS,
	problemDefinition as CODING_PROBLEM_DEF,
} from "../plugins/coding-questions/src/contract.ts";
import {
	buildSafeRunnerEnv,
	runTests,
	submissionFilenameForLanguage,
} from "../plugins/coding-questions/src/runner.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const tempDirs: string[] = [];

function useIsolatedDataDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	(PATHS as { data: string }).data = dir;
	return dir;
}

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("IMP-3 / SLA-4.2: 16-case normalizeTikzSource() golden corpus", () => {
	const cases: Array<{
		readonly name: string;
		readonly input: string;
		readonly expect: readonly RegExp[];
		readonly forbid?: readonly RegExp[];
	}> = [
		{
			name: "1. Standard tikzpicture FBD",
			input: "\\begin{tikzpicture}\n\\draw[->] (0,0) -- (0,-2) node[below] {$mg$};\n\\end{tikzpicture}",
			expect: [/\\usepackage\{tikz\}/, /\\usepackage\{amsmath\}/, /\\begin\{document\}\n\\begin\{tikzpicture\}/],
		},
		{
			name: "2. Bare \\draw/\\node fallback auto-wrapped",
			input: "\\draw[->] (0,0) -- (2,0) node[right] {$F$};\n\\node at (0,1) {Block};",
			expect: [/\\usepackage\{tikz\}/, /\\begin\{document\}\n\\begin\{tikzpicture\}\n\\draw/, /\\end\{tikzpicture\}\n\\end\{document\}$/],
		},
		{
			name: "3. Bare \\fill + \\coordinate primitives auto-wrapped",
			input: "\\coordinate (O) at (0,0);\n\\fill (O) circle (2pt);",
			expect: [/\\usepackage\{tikz\}/, /\\begin\{tikzpicture\}/],
		},
		{
			name: "4. Bare \\begin{axis} PGFPlots plot auto-wrapped",
			input: "\\begin{axis}[xlabel=$t$, ylabel=$x$]\n\\addplot {x^2};\n\\end{axis}",
			expect: [/\\usepackage\{pgfplots\}/, /\\pgfplotsset\{compat=1\.16\}/, /\\begin\{tikzpicture\}\n\\begin\{axis\}/],
		},
		{
			name: "5. Bare \\begin{semilogxaxis} auto-wrapped",
			input: "\\begin{semilogxaxis}\n\\addplot {ln(x)};\n\\end{semilogxaxis}",
			expect: [/\\usepackage\{pgfplots\}/, /\\pgfplotsset\{compat=1\.16\}/, /\\begin\{tikzpicture\}\n\\begin\{semilogxaxis\}/],
		},
		{
			name: "6. Bare \\begin{loglogaxis} auto-wrapped",
			input: "\\begin{loglogaxis}\n\\addplot {x^3};\n\\end{loglogaxis}",
			expect: [/\\usepackage\{pgfplots\}/, /\\begin\{tikzpicture\}\n\\begin\{loglogaxis\}/],
		},
		{
			name: "7. circuitikz schematic",
			input: "\\begin{circuitikz}\n\\draw (0,0) to[R=$R$] (2,0);\n\\end{circuitikz}",
			expect: [/\\usepackage\{circuitikz\}/, /\\begin\{document\}\n\\begin\{circuitikz\}/],
		},
		{
			name: "8. tikzcd commutative diagram",
			input: "\\begin{tikzcd}\nA \\arrow[r, \"f\"] & B\n\\end{tikzcd}",
			expect: [/\\usepackage\{tikz-cd\}/, /\\begin\{document\}\n\\begin\{tikzcd\}/],
		},
		{
			name: "9. Physics coil spring infers decorations.pathmorphing",
			input: "\\begin{tikzpicture}\n\\draw[decorate, decoration={coil, amplitude=4pt}] (0,0) -- (3,0);\n\\end{tikzpicture}",
			expect: [/\\usetikzlibrary\{[^}]*\bdecorations\.pathmorphing\b/],
		},
		{
			name: "10. Physics zigzag/waves infers decorations.pathmorphing",
			input: "\\draw[decorate, decoration={zigzag}] (0,0) -- (2,0);",
			expect: [/\\usepackage\{tikz\}/, /\\usetikzlibrary\{[^}]*\bdecorations\.pathmorphing\b/, /\\begin\{tikzpicture\}/],
		},
		{
			name: "11. Matrix of math nodes infers matrix library",
			input: "\\begin{tikzpicture}\n\\matrix[matrix of math nodes] { 1 & 0 \\\\ 0 & 1 \\\\ };\n\\end{tikzpicture}",
			expect: [/\\usetikzlibrary\{[^}]*\bmatrix\b/],
		},
		{
			name: "12. Unicode θ, °, μ, ≤ replaced safely",
			input: "\\begin{tikzpicture}\n\\node at (0,0) {30° and $μ ≤ θ$};\n\\end{tikzpicture}",
			expect: [/30\$\^\{\\circ\}\$/, /\\mu /, /\\le /, /\\theta /],
			forbid: [/[°μ≤θ]/],
		},
		{
			name: "13. Strips \\documentclass and clamps compat=1.18 to 1.16",
			input: "\\documentclass{standalone}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\n\\begin{tikzpicture}\\begin{axis}\\addplot {x};\\end{axis}\\end{tikzpicture}\n\\end{document}",
			expect: [/compat=1\.16/, /\\begin\{document\}/],
			forbid: [/\\documentclass/, /compat=1\.18/],
		},
		{
			name: "14. Unwraps accidental $$...$$ around tikzpicture",
			input: "$$\n\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n$$",
			expect: [/\\usepackage\{tikz\}/, /\\begin\{document\}\n\\begin\{tikzpicture\}/],
			forbid: [/\$\$/],
		},
		{
			name: "15. Strips accidental outer markdown ```tikz fence",
			input: "```tikz square\n\\begin{tikzpicture}\n\\draw (0,0) rectangle (2,2);\n\\end{tikzpicture}\n```",
			expect: [/\\usepackage\{tikz\}/, /\\begin\{document\}\n\\begin\{tikzpicture\}/],
			forbid: [/```/],
		},
		{
			name: "16. Infers calc + arrows.meta + positioning + quotes + angles",
			input: "\\begin{tikzpicture}\n\\coordinate (A) at (0,0);\n\\coordinate (B) at (2,0);\n\\coordinate (C) at (1,1);\n\\draw[-{Stealth}] (A) -- ($(B)!0.5!(C)$) node[right=2pt of B] {m};\n\\pic[\"\\theta\", draw, angle=B--A--C] {angle};\n\\end{tikzpicture}",
			expect: [
				/\\usetikzlibrary\{[^}]*\bcalc\b/,
				/\\usetikzlibrary\{[^}]*\barrows\.meta\b/,
				/\\usetikzlibrary\{[^}]*\bpositioning\b/,
				/\\usetikzlibrary\{[^}]*\bangles\b/,
				/\\usetikzlibrary\{[^}]*\bquotes\b/,
			],
		},
	];

	for (const tc of cases) {
		it(tc.name, () => {
			const out = normalizeTikzSource(tc.input);
			assert.match(out, /\\begin\{document\}/);
			assert.match(out, /\\end\{document\}$/);
			for (const re of tc.expect) assert.match(out, re);
			for (const re of tc.forbid ?? []) assert.doesNotMatch(out, re);
		});
	}
});

describe("IMP-3 / C-6 + R-4.3: DemoFrame Chalk light-token injection & demo-builder measuredHeight", () => {
	it("injects Paper light tokens into dark-adapted Chalk iframe and switches to dark tokens when toggled off", () => {
		const { window } = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
		const origWindow = globalThis.window;
		const origDocument = globalThis.document;
		const origHTMLElement = globalThis.HTMLElement;
		const origNode = globalThis.Node;
		const origResizeObserver = globalThis.ResizeObserver;
		Object.assign(globalThis, {
			window,
			document: window.document,
			HTMLElement: window.HTMLElement,
			Node: window.Node,
			ResizeObserver: class {
				observe() {}
				unobserve() {}
				disconnect() {}
			},
		});

		const container = window.document.getElementById("root")!;
		const root = createRoot(container);
		const chalkTheme = resolveTheme("default");
		assert.equal(chalkTheme.mode, "dark");

		try {
			act(() => {
				root.render(
					<AppearanceProvider initialAppearance={{ theme: "default" }} initialTheme={chalkTheme}>
						<DemoOutputCard
							output={{
								title: "Oscillator",
								html: "<!doctype html><html><head></head><body><p>Live</p></body></html>",
								tested: true,
							}}
							messageId="msg_demo_chalk"
						/>
					</AppearanceProvider>,
				);
			});

			const iframe = container.querySelector('iframe[data-testid="demo-iframe"]') as (HTMLIFrameElement & { srcdoc?: string }) | null;
			assert.ok(iframe, "Demo iframe should render");
			const readSrcDoc = () => iframe.srcdoc || iframe.getAttribute("srcdoc") || iframe.getAttribute("srcDoc") || "";
			const srcDocDarkAdapted = readSrcDoc();
			assert.match(iframe.className, /\blh-svg-dark-adapt\b/, "Chalk mode defaults to dark-adapted iframe");
			assert.match(srcDocDarkAdapted, /color-scheme:light/, "Dark-adapted Chalk iframe must receive light tokenMode");
			assert.match(srcDocDarkAdapted, /--board:#f7f4ec/i, "Dark-adapted Chalk iframe must receive Paper board token (#f7f4ec)");
			assert.match(srcDocDarkAdapted, /--chalk:#26231e/i, "Dark-adapted Chalk iframe must receive Paper ink token (#26231e)");

			// Toggle "Darken demo" OFF -> useMemo must recompute srcDoc with native dark Chalk tokens (depends on `inverted`).
			const toggle = container.querySelector('[data-testid="toggle-invert-demo-brightness"]') as HTMLButtonElement | null;
			assert.ok(toggle, "Darken demo toggle should be present");
			act(() => {
				toggle.click();
			});

			const srcDocRawDark = readSrcDoc();
			assert.doesNotMatch(iframe.className, /\blh-svg-dark-adapt\b/, "Toggling off removes dark-adapt filter");
			assert.match(srcDocRawDark, /color-scheme:dark/, "Un-inverted Chalk iframe receives dark tokenMode");
			assert.match(srcDocRawDark, /--board:#1d211f/i, "Un-inverted Chalk iframe receives native Chalk board token");
		} finally {
			act(() => {
				root.unmount();
			});
			Object.assign(globalThis, {
				window: origWindow,
				document: origDocument,
				HTMLElement: origHTMLElement,
				Node: origNode,
				ResizeObserver: origResizeObserver,
			});
		}
	});

	it("echoes Measured height on PASSED run_demo results and carries Paper-first PhET contract", () => {
		const passedWithHeight = formatRunResult({
			ok: true,
			consoleErrors: [],
			pageErrors: [],
			failedRequests: [],
			measuredHeight: 412,
			probeResult: 3,
		});
		assert.match(passedWithHeight, /PASSED:/);
		assert.match(passedWithHeight, /Measured height: 412px\./);
		assert.match(passedWithHeight, /Probe result: 3\./);

		const passedNoHeight = formatRunResult({
			ok: true,
			consoleErrors: [],
			pageErrors: [],
			failedRequests: [],
		});
		assert.match(passedNoHeight, /PASSED:/);
		assert.doesNotMatch(passedNoHeight, /Measured height:/);

		const builderSrc = fs.readFileSync(new URL("../src/agent/subagents/demo-builder.ts", import.meta.url), "utf8");
		assert.match(builderSrc, /#faf8f2/);
		assert.match(builderSrc, /#26231e/);
		assert.match(builderSrc, /tabular-nums/);
		assert.match(builderSrc, /Immediate frame-0 living state/);
	});
});

describe("IMP-3 / R-4.1: Side-Chat Discuss, Opaque Editor Notices & Stopword Noise Floor", () => {
	it("injects explicit opaque-editor notices for open/answered plugin questions and coding problems without leaking secrets", () => {
		const at = "2026-12-27T00:00:00.000Z";
		const question: PluginQuestionSnapshot = {
			protocolVersion: 2,
			requiresGrading: true,
			pluginId: "coding-questions",
			typeId: "code",
			label: "Coding question",
			variant: "teach",
			questionId: "q_code_1",
			contractVersion: 1,
			occurrence: { messageId: "pose_1", contentIndex: 0, toolCallId: "call_1", toolName: "coding_question" },
			input: { type: "check", nodeId: "node_1", question: "Write binary search.", payload: { modelSolution: "SECRET-MODEL-SOL" } },
			questionSchema: Type.Object({ modelSolution: Type.String() }),
			answerSchema: Type.String(),
			showThinking: true,
			requiresAnswerRefinement: false,
		};
		const pose = {
			...fauxAssistantMessage([fauxToolCall("coding_question", { question: question.input.question }, { id: "call_1" })], {
				stopReason: "toolUse",
			}),
			id: "pose_1",
			lhQuestions: { "0": question },
		} as LhMessage;
		const answered = {
			id: "ans_1",
			role: "toolResult",
			toolName: "coding_question",
			toolCallId: "call_1",
			content: [{ type: "text", text: "SECRET-TEST-OUT" }],
			isError: false,
			timestamp: 0,
			lhQuestionOccurrence: question.occurrence,
			details: {
				kind: "plugin-question",
				questionId: question.questionId,
				pluginId: question.pluginId,
				typeId: question.typeId,
				contractVersion: 1,
				answer: "SECRET-CODE-BUFFER",
				grading: { result: { stdout: "SECRET-STDOUT" } },
				thinking: "Tried mid = (lo + hi) // 2",
				answeredAt: at,
			},
		} as unknown as LhMessage;

		const openDoc = sideChatLessonDocument([pose]);
		assert.match(openDoc, /Opaque interactive editor/);
		assert.doesNotMatch(openDoc, /SECRET-/);

		const answeredDoc = sideChatLessonDocument([pose, answered]);
		assert.match(answeredDoc, /Opaque interactive submission/);
		assert.match(answeredDoc, /Tried mid = \(lo \+ hi\) \/\/ 2/);
		assert.doesNotMatch(answeredDoc, /SECRET-/);

		const problem: PluginProblemSnapshot = {
			protocolVersion: 1,
			problemId: "prob_code_1",
			pluginId: "coding-questions",
			typeId: "code",
			label: "Coding problem",
			contractVersion: 1,
			input: {
				statement: "Implement merge sort.",
				mode: "composition",
				modelSolution: "SECRET-PROBLEM-SOLUTION",
				payload: { language: "python", tests: { program: "python", args: ["-"], code: "SECRET-TESTS" } },
			},
			problemSchema: Type.Object({ language: Type.String() }),
			submissionSchema: Type.String(),
			requiresSubmissionRefinement: false,
			requiresProcessing: true,
		};
		const problemMsgs: LhMessage[] = [
			{
				...fauxAssistantMessage([fauxToolCall("coding_problem", { ...problem.input }, { id: "prob_call_1" })], {
					stopReason: "toolUse",
				}),
				id: "prob_pose_1",
			} as LhMessage,
			{
				id: "prob_ack_1",
				role: "toolResult",
				toolCallId: "prob_call_1",
				toolName: "coding_problem",
				content: [{ type: "text", text: "SECRET-ACK" }],
				details: { pluginProblem: problem },
				isError: false,
				timestamp: 0,
			} as unknown as LhMessage,
		];
		const probDoc = sideChatLessonDocument(problemMsgs);
		assert.match(probDoc, /Opaque coding editor/);
		assert.doesNotMatch(probDoc, /SECRET-/);

		// Also verify compacted open plugin problem preserves the opaque coding editor notice.
		const retained = { ...fauxAssistantMessage("Keep working on merge sort."), id: "tail_1" } as LhMessage;
		const compMarker = newCompactionMarker("SECRET-SUMMARY", { firstKeptMessageId: retained.id, tokensBefore: 100, at }) as LhMarkerMessage;
		const compactedDoc = sideChatLessonDocument([...problemMsgs, retained, compMarker]);
		assert.match(compactedDoc, /Opaque coding editor/);
		assert.doesNotMatch(compactedDoc, /SECRET-/);
	});

	it("produces 0 off-topic <reference> injections across 12 Discuss and Coding meta queries while retrieving real domain queries", () => {
		useIsolatedDataDir("lh-imp3-side-stopwords-");
		const curr = curriculumStore.createCurriculum({
			title: "Algorithms & Systems",
			goal: "Master algorithms",
			architectChatId: chatStore.createChat("Architect", "curriculum-architect").id,
		});
		const src = curriculumStore.createCorpusSource({
			title: "Algorithms Notes",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: 2048,
			extractedMarkdown: [
				"<!-- page: 1 -->\n# Asymptotic Notation\n\nMaster theorem recurrence relations and binary search invariants for sorted arrays.",
				"<!-- page: 2 -->\n# Graph Bridges and Shortest Path\n\nDijkstra shortest path algorithm uses a priority queue and edge relaxation.",
				"<!-- page: 3 -->\n# Compiler Syntax Trees\n\nAbstract syntax trees represent parsed program buffers, compiler errors, and runtime test cases.",
				"<!-- page: 4 -->\n# Dynamic Programming Roadmap\n\nOptimal substructure and overlapping subproblems form the prerequisite milestone for memoization.",
			].join("\n\n"),
		});
		indexCorpusSourceChunks(src.id, src.title, src.extractedMarkdown);
		curriculumStore.attachSource(curr.id, src.id, "full");
		const snap = curriculumStore.replaceDraftStructure(curr.id, {
			milestones: [],
			units: [
				{
					slug: "binary-search",
					title: "Binary Search",
					summary: "Sorted array invariants",
					milestoneId: null,
					orderIndex: 0,
					prereqIds: [],
					objectives: [{ id: "obj_1", text: "Prove binary search invariants", status: "unassessed" }],
					skyNodeIds: [],
					sourceAnchors: [{ sourceId: src.id, pageStart: 1, pageEnd: 1 }],
				},
			],
		});
		const chat = chatStore.createChat("Algorithms Discuss", "curriculum-architect");
		curriculumStore.linkUnitSession({
			curriculumId: curr.id,
			unitId: snap!.units[0]!.id,
			chatId: chat.id,
			role: "lesson",
		});

		const metaQueries = [
			"Should we patch the curriculum draft roadmap order?",
			"Why is this chapter after the prerequisite milestone step?",
			"Can you revisit the syllabus objectives in this track?",
			"Move this bridge chapter in the curriculum folio?",
			"Discuss the draft steps and prereqs order?",
			"Can you check my syntax error in the editor buffer?",
			"Why is my code failing test case 2 in the runner?",
			"Look at the compiler stderr output from my submitted snippet!",
			"Does the driver pass exit code on passing tests?",
			"Debug my coding program runtime errors and stdout?",
			"Which input cases passed in the coding editor?",
			"Check my submitted code buffer and failing test cases.",
		];
		for (const q of metaQueries) {
			assert.equal(
				buildSidePerTurnReference({ chatId: chat.id, questionText: q }),
				undefined,
				`Expected 0 noise injection for meta query: ${q}`,
			);
		}

		// Substantive domain query MUST still hit!
		const hit = buildSidePerTurnReference({
			chatId: chat.id,
			questionText: "How does Dijkstra priority queue relaxation work?",
		});
		assert.ok(hit, "Domain query should retrieve corpus reference");
		assert.match(hit, /#p2/);
	});

	it("keeps Side-Chat static prompts well under Ruling O-2 ceilings across Lesson and Discuss", () => {
		const lessonPrompt = composeSideChatInstructions({}, undefined, { sideParentKind: "teach", richCodeBlocksEnabled: true });
		const discussPrompt = composeSideChatInstructions({}, undefined, { sideParentKind: "curriculum-architect", richCodeBlocksEnabled: true });
		assert.ok(lessonPrompt.length <= 7_200, `Lesson Side-Chat prompt ${lessonPrompt.length}c > 7,200c`);
		assert.ok(discussPrompt.length <= 7_600, `Discuss Side-Chat prompt ${discussPrompt.length}c > 7,600c`);
	});
});

describe("IMP-3 / SLA-4.1, SLA-4.6 & R-4.5: Wire Mass, Cross-Platform Coding Runner & Subagent Hardening", () => {
	it("enforces SLA-4.1 slimmed wire budgets for rich-code-blocks and coding-questions", () => {
		const rcbTotal = Object.values(RICH_INSTRUCTIONS).reduce((sum, text) => sum + text.length, 0);
		assert.ok(rcbTotal <= 950, `rich-code-blocks INSTRUCTIONS ${rcbTotal}c exceeds 950c ceiling`);

		const cqPracticeTotal = CODING_PRACTICE_INSTRUCTIONS.length + JSON.stringify(CODING_PROBLEM_DEF).length;
		assert.ok(cqPracticeTotal <= 4_100, `coding-questions practice+schemas ${cqPracticeTotal}c exceeds 4,100c ceiling`);
		assert.match(CODING_TEACH_INSTRUCTIONS, /sol\.exe/);
		assert.match(CODING_TEACH_INSTRUCTIONS, /public class Solution/);
		assert.match(CODING_TEACH_INSTRUCTIONS, /Node 24\+/);
	});

	it("executes cross-platform JS & TypeScript drivers cleanly, maps Java public classes, and scrubs secret env vars", async (t) => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-imp3-runner-"));
		t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

		assert.equal(submissionFilenameForLanguage("java", "public class Solution { public static void main(String[] a) {} }"), "Solution.java");
		assert.equal(submissionFilenameForLanguage("java", "class Helper {}"), "Main.java");
		assert.equal(submissionFilenameForLanguage("typescript", "export const x: number = 1;"), "solution.ts");
		assert.equal(submissionFilenameForLanguage("cpp", "int main(){}"), "solution.cpp");

		const safeEnv = buildSafeRunnerEnv({
			baseEnv: {
				PATH: "/usr/bin",
				OPENAI_API_KEY: "sk-secret",
				ANTHROPIC_AUTH_TOKEN: "tok-secret",
				LH_DATA_DIR: "/private/data",
			},
			platform: "linux",
		});
		assert.equal(safeEnv.OPENAI_API_KEY, undefined);
		assert.equal(safeEnv.ANTHROPIC_AUTH_TOKEN, undefined);
		assert.equal(safeEnv.LH_DATA_DIR, undefined);

		// Execute a Node driver running a TypeScript solution directly via process.execPath (Node 24+ native type stripping).
		const tsRes = await runTests({
			dataDirectory: dataDir,
			questionId: "imp3-ts-driver",
			language: "typescript",
			answer: "export function double(n: number): number { return n * 2; }\n",
			tests: {
				program: process.execPath,
				args: ["-"],
				code: [
					"const { execFileSync } = require('node:child_process');",
					"const major = Number(process.versions.node.split('.')[0]);",
					"const flags = major < 24 ? ['--experimental-strip-types'] : [];",
					"const out = execFileSync(process.execPath, [...flags, '-e', \"import { double } from './solution.ts'; console.log(double(21));\"], { encoding: 'utf8' }).trim();",
					"if (out === '42') { console.log('PASS: Case 1 (21)'); console.log('1 of 1 cases passed'); process.exit(0); }",
					"console.log('FAIL: Case 1 (21): expected 42, got ' + out); process.exit(1);",
				].join("\n"),
			},
		});
		assert.equal(tsRes.status, "passed", `TS driver failed: ${tsRes.stderr || tsRes.stdout}`);
		assert.match(tsRes.stdout, /PASS: Case 1/);
		assert.match(tsRes.stdout, /1 of 1 cases passed/);
	});

	it("verifies subagent prompt-injection isolation, visual-maker LOOK checklist, and steerText fallback polish", () => {
		const visualSrc = fs.readFileSync(new URL("../src/agent/subagents/visual-maker.ts", import.meta.url), "utf8");
		assert.match(visualSrc, /sign\/direction of every arrow/);
		assert.match(visualSrc, /zero label-on-line or label-on-label overlap/);
		assert.match(visualSrc, /zero text clipping at viewBox edges/);

		const pdfSrc = fs.readFileSync(new URL("../src/agent/subagents/pdf-reader.ts", import.meta.url), "utf8");
		assert.match(pdfSrc, /SECURITY LAW:/);
		assert.match(pdfSrc, /passive study material/);

		const resSrc = fs.readFileSync(new URL("../src/agent/subagents/researcher.ts", import.meta.url), "utf8");
		assert.match(resSrc, /SECURITY LAW:/);
		assert.doesNotMatch(resSrc, /- Dropped: Source Title/);
		assert.match(resSrc, /mention dropped sources ONLY if/);

		const visualFailSteer = buildSubagentSteer(
			{ id: "job_v1", kind: "visual", toolCallId: "tc_v1" },
			{ svg: "", notes: "FAILED: bad geometry" },
		);
		assert.equal(isSubagentFailure("visual", { svg: "", notes: "FAILED" }), true);
		assert.match(visualFailSteer.content, /inline mermaid, or inline tikz/);
		assert.match(visualFailSteer.content, /do not mention internal job IDs or retry loops/i);

		const demoFailSteer = buildSubagentSteer(
			{ id: "job_d1", kind: "demo", toolCallId: "tc_d1" },
			{ title: "Wave", html: "", tested: true, notes: "FAILED: syntax error" },
		);
		assert.equal(isSubagentFailure("demo", { title: "Wave", html: "", tested: true }), true);
		assert.match(demoFailSteer.content, /do not mention internal job IDs or retry loops/i);
	});
});
