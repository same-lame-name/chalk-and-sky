/**
 * Layer 1 Offline Suite 1A — Prompt SSOT, Ruling O-2 Bloat Guardrails,
 * Exhaustive 2^N Leak Matrix, Zero-Contradiction Linter, KV-Cache Byte-Identity
 * & Layer 3 Persona Immutability (`IMP-5` / `P-WS6b`, `$0`).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import { appendAcpToolOrientation } from "../src/agent/antigravity/stream.ts";
import { listActiveSegments, listCatalogSegments, ROOM_MANIFESTS } from "../src/agent/prompt-segments.ts";
import { composeSideChatInstructions } from "../src/agent/side-chat.ts";
import {
	composeInstructions,
	createCurriculumArchitectAgent,
	createLessonAgent,
} from "../src/agent/teacher-agent.ts";
import { createLessonTools } from "../src/agent/tools.ts";
import {
	createCurriculumArchitectTools,
	createSkipChallengePassedTool,
	patchOpSchema,
} from "../src/agent/tools/curriculum.ts";
import { jobTools } from "../src/agent/tools/jobs.ts";
import { practiceTools } from "../src/agent/tools/practice.ts";
import type { CurriculumSnapshot } from "../src/core/contracts/curriculum.ts";
import type { GraphNode } from "../src/core/contracts/graph.ts";
import { hasProbeDone, newUserMessage, type LhMessage } from "../src/core/native-messages.ts";
import {
	classifyPromptSegmentLayer,
	PERSONA_INVARIANT_HEADER,
	VOICE_SEGMENT_PATH,
	type PersonaDefinition,
} from "../src/core/personas.ts";
import type { PromptCompositionContext } from "../src/core/prompt-segments.ts";
import { INSTRUCTIONS as RICH_CODE_INSTRUCTIONS } from "../plugins/rich-code-blocks/src/contract.ts";
import {
	instructions as CODING_TEACH_INSTRUCTIONS,
	practiceInstructions as CODING_PRACTICE_INSTRUCTIONS,
	problemDefinition as CODING_PROBLEM_DEF,
} from "../plugins/coding-questions/src/contract.ts";

/**
 * Single canonical bloat-guardrail ceiling table pinned to
 * `prompt-no-lobotomize-ruminations.md` §11.8 Ruling O-2 (+15% headroom;
 * Desktop, Sky ON, non-Claude, `ceil(chars / 4)`).
 */
export const PREFIX_TOKEN_CEILINGS = {
	lesson: {
		standalone: { promptChars: 58_000, promptTokens: 14_500, toolCount: 19, toolTokens: 5_800, totalWireTokens: 21_500 },
		curriculum: { promptChars: 60_000, promptTokens: 15_000, toolCount: 20, toolTokens: 6_300, totalWireTokens: 22_500 },
		freeStandalone: { promptChars: 56_000, promptTokens: 14_000, toolCount: 20, toolTokens: 5_400, totalWireTokens: 20_800 },
	},
	practice: {
		standalone: { promptChars: 34_500, promptTokens: 8_625, toolCount: 14, toolTokens: 3_400, totalWireTokens: 13_200 },
		curriculum: { promptChars: 36_500, promptTokens: 9_125, toolCount: 15, toolTokens: 3_900, totalWireTokens: 14_100 },
	},
	skipChallenge: {
		promptChars: 19_500,
		promptTokens: 4_875,
		toolCount: 16,
		toolTokens: 4_100,
		totalWireTokensWithPlugins: 10_100,
	},
	architect: {
		promptChars: 25_500,
		promptTokens: 6_375,
		toolCount: 14,
		toolTokens: 4_800,
		totalWireTokens: 12_400,
	},
	sideChat: {
		lessonOrPracticeChars: 7_200,
		lessonOrPracticeTokens: 1_800,
		discussChars: 7_600,
		discussTokens: 1_900,
		toolCount: 0,
		toolTokens: 0,
	},
	schemas: {
		curriculumPatchChars: 4_200,
		curriculumProposeDraftChars: 3_500,
		quizChars: 3_400,
		readMaterialChars: 2_500,
		visualChars: 1_600,
		richCodeBlocksChars: 950,
		codingQuestionsChars: 4_100,
		jobsDescriptionsChars: 1_300,
	},
} as const;

const ROOT = PATHS.root;
const FAUX_ENGINE = {
	model: { api: "faux", provider: "deepseek", id: "deepseek-flash", contextWindow: 128_000, input: ["text"] } as never,
	level: "off" as const,
	streamFn: (() => { throw new Error("offline test — streamFn unused"); }) as never,
};
const STAMPS = {
	api: "faux",
	provider: "deepseek",
	model: "deepseek-flash",
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
} as const;

const ceilTokens = (chars: number) => Math.ceil(chars / 4);
const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const serializeTool = (t: { name: string; description: string; parameters: unknown }) =>
	JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters });
const serializeToolSet = (tools: ReadonlyArray<{ name: string; description: string; parameters: unknown }>) =>
	JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));

function makeStubHarness(status: CurriculumSnapshot["curriculum"]["status"] = "active") {
	const nodes: GraphNode[] = [{
		id: "n_newton2", name: "Newton's Second Law", statement: "F = ma.", aliases: ["F=ma"],
		createdAt: "2026-10-01T00:00:00Z", provenance: [{ chatId: "chat_1", messageId: "m1" }],
	}];
	let materialCount = 0;
	const chatStore = {
		getChat: () => null,
		getChatMeta: () => ({ id: "chat_1", title: "Mechanics", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" }),
		listChats: () => [], saveImageSnapshot: () => {}, saveTree: () => {},
	} as never;
	const graphStore = {
		readNodes: () => nodes, readChains: () => [], readCheckpoints: () => [], readCoverage: () => [],
		readSources: () => [], readPositions: () => ({}), writePositions: () => {}, readClusterLabels: () => [],
		appendClusterLabel: () => {}, appendNamingRun: () => {}, resolveCanonicalNodeId: (id: string) => id,
	} as never;
	const jobStore = {
		createJob: (() => ({ id: "j1" })) as never, getJob: () => undefined,
		findJobByToolCallId: () => undefined, listJobs: () => [], updateJob: () => undefined,
	} as never;
	const snap: CurriculumSnapshot = {
		curriculum: {
			id: "curr_1", title: "Mechanics", goal: "Master Newtonian dynamics", status, currentRevision: 1,
			architectChatId: "arch_1", milestones: [{ id: "m1", title: "Forces", orderIndex: 0 }],
			pendingPatch: null, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
		},
		units: [{
			id: "u1", curriculumId: "curr_1", slug: "fbd", title: "Free-Body Diagrams", summary: "Isolate bodies.",
			milestoneId: "m1", orderIndex: 0, prereqIds: [], status: "in_progress",
			objectives: [{ id: "obj_1", text: "Draw complete free-body diagrams", status: "unassessed" }],
			skyNodeIds: ["n_newton2"], revisitDueAt: null, revisitStage: 0, revisitFlaggedReason: null,
			learnerNotes: "", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
		}],
		sessions: [], sources: [], problemsByUnit: {}, upNextUnitIds: ["u1"],
	};
	const curriculumMaterials = {
		listMaterials: () =>
			Array.from({ length: materialCount }, (_, i) => ({
				sourceId: `csrc_${i}`,
				title: `Source ${i}`,
				format: "pdf" as const,
				pageCount: 10,
				outline: [],
				chunkCount: 10,
				hasExtractedText: true,
				extractedMarkdown: "stub",
				totalLines: 1,
				charCount: 4,
			})),
		getMaterial: () => null,
	};
	const inspectCtx = { curriculumId: "curr_1", getSnapshot: () => snap };
	const sessionEvidence = { defaultCurriculumId: "curr_1", search: () => [], readExcerpt: () => null };
	const standaloneEvidence = { search: () => [], readExcerpt: () => null };
	return {
		chatStore, graphStore, jobStore, snap, inspectCtx, curriculumMaterials, sessionEvidence, standaloneEvidence,
		attachMaterial: () => { materialCount++; },
	};
}

function buildForegroundRegistries(h: ReturnType<typeof makeStubHarness>) {
	const baseLesson = {
		chatId: "c1", chatStore: h.chatStore, deliver: () => {}, jobStore: h.jobStore,
		spawn: () => {}, graphStore: h.graphStore, curriculumMaterials: h.curriculumMaterials,
	};
	const basePractice = {
		chatId: "c4", chatStore: h.chatStore,
		graph: { chatStore: h.chatStore, graphStore: h.graphStore },
		jobs: { chatId: "c4", jobStore: h.jobStore, spawn: () => {} },
		curriculumMaterials: h.curriculumMaterials,
	};
	return {
		lessonSolo: createLessonTools({ ...baseLesson, sessionEvidence: h.standaloneEvidence }),
		lessonCurr: createLessonTools({
			...baseLesson, chatId: "c2", curriculumInspect: h.inspectCtx, sessionEvidence: h.sessionEvidence,
			unitObjectives: () => h.snap.units[0]!.objectives,
			validateUnitProblemId: () => ({ ok: true }), markProblemUsedInLesson: () => ({ ok: true }),
		}),
		lessonFree: createLessonTools({ ...baseLesson, chatId: "c3", sessionEvidence: h.standaloneEvidence }, { explain: true }),
		practiceSolo: practiceTools({ ...basePractice, sessionEvidence: h.standaloneEvidence }),
		practiceCurr: practiceTools({
			...basePractice, chatId: "c5", curriculumInspect: h.inspectCtx, sessionEvidence: h.sessionEvidence,
			unitObjectives: () => h.snap.units[0]!.objectives,
			resolveBankedProblem: () => ({ id: "uprob_1", objectiveIds: ["obj_1"] }),
		}),
		skip: practiceTools({
			...basePractice, chatId: "c6", curriculumInspect: h.inspectCtx, sessionEvidence: h.sessionEvidence,
			unitObjectives: () => h.snap.units[0]!.objectives,
			resolveBankedProblem: () => ({ id: "uprob_1", objectiveIds: ["obj_1"] }),
			skipChallengeMode: true,
			extraTools: (gate) => ({
				skip_challenge_passed: createSkipChallengePassedTool({
					chatId: "c6", curriculumId: "curr_1", unitId: "u1",
					getMessages: () => [], getUnit: () => h.snap.units[0]!, markSkippedVerified: () => {},
				}, gate),
			}),
		}),
		architect: createCurriculumArchitectTools({
			curriculumId: "curr_1", getSnapshot: () => h.snap,
			proposeDraft: () => ({ ok: true, snapshot: h.snap }), stagePatch: () => ({ ok: false, errors: [] }),
			graph: { chatStore: h.chatStore, graphStore: h.graphStore },
			jobs: { chatId: "c7", jobStore: h.jobStore, spawn: () => {} },
			curriculumMaterials: h.curriculumMaterials, sessionEvidence: h.sessionEvidence,
		}),
	};
}

function collectFiles(dir: string, exts: readonly string[]): string[] {
	if (!fs.existsSync(dir)) return [];
	const out: string[] = [];
	const walk = (cur: string) => {
		for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
			if (ent.name === "node_modules" || ent.name === "dist" || ent.name === ".sdk") continue;
			const full = path.join(cur, ent.name);
			if (ent.isDirectory()) walk(full);
			else if (exts.some((ext) => ent.name.endsWith(ext))) out.push(full);
		}
	};
	walk(dir);
	return out.sort();
}

/** Detect any nested object-discriminated `anyOf` union (excluding simple nullable scalar leaves). */
function findNestedObjectAnyOfPaths(node: unknown, curPath = "$"): string[] {
	if (!node || typeof node !== "object") return [];
	if (Array.isArray(node)) return node.flatMap((item, idx) => findNestedObjectAnyOfPaths(item, `${curPath}[${idx}]`));
	const rec = node as Record<string, unknown>;
	const hits: string[] = [];
	if (Array.isArray(rec.anyOf)) {
		const isNullableScalar =
			rec.anyOf.length === 2 &&
			rec.anyOf.every((b) => b && typeof b === "object" && ["string", "number", "integer", "boolean", "null"].includes(String((b as { type?: unknown }).type)));
		if (!isNullableScalar) hits.push(curPath);
	}
	for (const [k, v] of Object.entries(rec)) hits.push(...findNestedObjectAnyOfPaths(v, `${curPath}.${k}`));
	return hits;
}

describe("P-WS6b Layer 1 — Ruling O-2 PREFIX_TOKEN_CEILINGS & Schema AST Guardrails", () => {
	it("enforces Ruling O-2 (+15% bloat guardrails) across all 8 foreground room configurations", () => {
		const h = makeStubHarness();
		const regs = buildForegroundRegistries(h);
		const rcbTokens = ceilTokens(Object.values(RICH_CODE_INSTRUCTIONS).join("\n\n").length);
		const cqTokens = ceilTokens(CODING_PRACTICE_INSTRUCTIONS.length + JSON.stringify(CODING_PROBLEM_DEF).length);

		const failures: string[] = [];
		const checkRoom = (
			name: string,
			prompt: string,
			reg: Record<string, { name: string; description: string; parameters: unknown }>,
			pluginTokens: number,
			cap: { promptChars: number; promptTokens: number; toolCount: number; toolTokens: number; totalWireTokens: number },
		) => {
			const tools = Object.values(reg);
			const pTok = ceilTokens(prompt.length);
			const tTok = tools.length > 0 ? ceilTokens(serializeToolSet(tools).length) : 0;
			const wire = pTok + pluginTokens + tTok;
			if (prompt.length > cap.promptChars) failures.push(`${name}: promptChars ${prompt.length} > ${cap.promptChars}`);
			if (pTok > cap.promptTokens) failures.push(`${name}: promptTokens ${pTok} > ${cap.promptTokens}`);
			if (tools.length > cap.toolCount) failures.push(`${name}: toolCount ${tools.length} > ${cap.toolCount}`);
			if (tTok > cap.toolTokens) failures.push(`${name}: toolTokens ${tTok} > ${cap.toolTokens}`);
			if (wire > cap.totalWireTokens) failures.push(`${name}: totalWireTokens ${wire} > ${cap.totalWireTokens}`);
		};

		checkRoom("lesson.standalone", composeInstructions("lesson", undefined, undefined, { promptContext: { curriculumLinked: false, browserOnly: false, skyEnabled: true, quizzingMechanic: "choice" } }), regs.lessonSolo, rcbTokens, PREFIX_TOKEN_CEILINGS.lesson.standalone);
		checkRoom("lesson.curriculum", composeInstructions("lesson", undefined, undefined, { promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true, quizzingMechanic: "choice" } }), regs.lessonCurr, rcbTokens, PREFIX_TOKEN_CEILINGS.lesson.curriculum);
		checkRoom("lesson.freeStandalone", composeInstructions("lesson", undefined, undefined, { promptContext: { curriculumLinked: false, browserOnly: false, skyEnabled: true, quizzingMechanic: "free" } }), regs.lessonFree, rcbTokens, PREFIX_TOKEN_CEILINGS.lesson.freeStandalone);
		checkRoom("practice.standalone", composeInstructions("practice", undefined, undefined, { promptContext: { curriculumLinked: false, browserOnly: false, skyEnabled: true } }), regs.practiceSolo, rcbTokens, PREFIX_TOKEN_CEILINGS.practice.standalone);
		checkRoom("practice.curriculum", composeInstructions("practice", undefined, undefined, { promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true } }), regs.practiceCurr, rcbTokens, PREFIX_TOKEN_CEILINGS.practice.curriculum);
		checkRoom("skipChallenge", composeInstructions("skip-challenge", undefined, undefined, { promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true } }), regs.skip, rcbTokens + cqTokens, {
			...PREFIX_TOKEN_CEILINGS.skipChallenge,
			totalWireTokens: PREFIX_TOKEN_CEILINGS.skipChallenge.totalWireTokensWithPlugins,
		});
		checkRoom("architect", composeInstructions("curriculum-architect", undefined, undefined, { promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true } }), regs.architect, rcbTokens, PREFIX_TOKEN_CEILINGS.architect);

		const pSideLesson = composeSideChatInstructions({}, undefined, { sideParentKind: "teach", richCodeBlocksEnabled: true });
		const pSideDiscuss = composeSideChatInstructions({}, undefined, { sideParentKind: "curriculum-architect", richCodeBlocksEnabled: true });
		assert.ok(pSideLesson.length <= PREFIX_TOKEN_CEILINGS.sideChat.lessonOrPracticeChars);
		assert.ok(ceilTokens(pSideLesson.length) <= PREFIX_TOKEN_CEILINGS.sideChat.lessonOrPracticeTokens);
		assert.ok(pSideDiscuss.length <= PREFIX_TOKEN_CEILINGS.sideChat.discussChars);
		assert.ok(ceilTokens(pSideDiscuss.length) <= PREFIX_TOKEN_CEILINGS.sideChat.discussTokens);
		assert.deepEqual(failures, [], failures.join("\n"));
	});

	it("enforces top-heavy schema AST caps and 0 nested object anyOf unions in patchOpSchema", () => {
		const h = makeStubHarness();
		const regs = buildForegroundRegistries(h);
		const jobs = jobTools({ chatId: "c1", jobStore: h.jobStore, spawn: () => {} });

		assert.equal(patchOpSchema.type, "object");
		assert.equal("anyOf" in patchOpSchema, false, "patchOpSchema must not use top-level anyOf");
		assert.deepEqual(findNestedObjectAnyOfPaths(patchOpSchema), [], "patchOpSchema must contain 0 nested object anyOf unions");

		assert.ok(serializeTool(regs.architect.curriculum_patch!).length <= PREFIX_TOKEN_CEILINGS.schemas.curriculumPatchChars);
		assert.ok(serializeTool(regs.architect.curriculum_propose_draft!).length <= PREFIX_TOKEN_CEILINGS.schemas.curriculumProposeDraftChars);
		assert.ok(serializeTool(regs.lessonCurr.quiz!).length <= PREFIX_TOKEN_CEILINGS.schemas.quizChars);
		assert.ok(serializeTool(regs.lessonCurr.read_material!).length <= PREFIX_TOKEN_CEILINGS.schemas.readMaterialChars);
		assert.ok(serializeTool(regs.lessonCurr.visual!).length <= PREFIX_TOKEN_CEILINGS.schemas.visualChars);

		const rcbChars = Object.values(RICH_CODE_INSTRUCTIONS).reduce((sum, s) => sum + s.length, 0);
		assert.ok(rcbChars <= PREFIX_TOKEN_CEILINGS.schemas.richCodeBlocksChars, `rich-code-blocks=${rcbChars}c`);
		const cqChars = CODING_PRACTICE_INSTRUCTIONS.length + JSON.stringify(CODING_PROBLEM_DEF).length;
		assert.ok(cqChars <= PREFIX_TOKEN_CEILINGS.schemas.codingQuestionsChars, `coding-questions=${cqChars}c`);
		assert.ok(CODING_TEACH_INSTRUCTIONS.length <= PREFIX_TOKEN_CEILINGS.schemas.codingQuestionsChars);
		const jobsDescChars = Object.values(jobs).reduce((sum, t) => sum + t.description.length, 0);
		assert.ok(jobsDescChars <= PREFIX_TOKEN_CEILINGS.schemas.jobsDescriptionsChars, `jobs.ts desc=${jobsDescChars}c`);
	});
});

describe("P-WS6b Layer 1 — Exhaustive 2^N PromptCompositionContext Leak Matrix", () => {
	it("produces 0 leaked fragments across all room/context combinations", () => {
		const bools = [false, true] as const;
		const mechanics = ["choice", "free"] as const;
		const mainRooms = ["lesson", "practice", "skip-challenge", "curriculum-architect"] as const;
		let totalCombos = 0;

		for (const room of mainRooms) {
			for (const curriculumLinked of bools) {
				for (const browserOnly of bools) {
					for (const skyEnabled of bools) {
						for (const quizzingMechanic of mechanics) {
							for (const research of bools) {
								for (const demo of bools) {
									for (const visual of bools) {
										totalCombos++;
										const ctx: PromptCompositionContext = {
											curriculumLinked, browserOnly, skyEnabled, quizzingMechanic,
											enabledJobTools: { research, demo, visual },
										};
										const paths = new Set(listActiveSegments(room, ctx).map((s) => s.path));
										assert.equal(paths.has("shared/17-learning-evidence.md"), skyEnabled);
										assert.equal(paths.has("shared/30-learner-files.md"), !browserOnly);

										if (room === "lesson") {
											assert.equal(paths.has("shared/19-curriculum-room.md"), curriculumLinked);
											assert.equal(paths.has("lesson/19-curriculum-lesson.md"), curriculumLinked);
											assert.equal(paths.has("shared/21-choice-craft.md"), quizzingMechanic === "choice");
											assert.equal(paths.has("shared/25-confidence.md"), quizzingMechanic === "choice");
											assert.equal(paths.has("shared/21-free-recall.md"), quizzingMechanic === "free");
											assert.equal(paths.has("teacher/40-jobs.md"), research);
											assert.equal(paths.has("teacher/50-demos.md"), demo);
											assert.equal(paths.has("teacher/55-images.md"), visual);
										} else if (room === "practice") {
											assert.equal(paths.has("shared/19-curriculum-room.md"), curriculumLinked);
											assert.equal(paths.has("lesson/19-curriculum-lesson.md"), false);
											assert.equal(paths.has("shared/20-question-tools.md"), false);
											assert.equal(paths.has("shared/25-confidence.md"), false);
										} else if (room === "skip-challenge") {
											assert.equal(paths.has("lesson/19-curriculum-lesson.md"), false);
											assert.equal(paths.has("practice/10-doctrine.md"), false);
											assert.equal(paths.has("practice/00-base.md"), false);
											assert.equal(paths.has("skip-challenge/10-verification-doctrine.md"), true);
										} else if (room === "curriculum-architect") {
											assert.equal(paths.has("lesson/19-curriculum-lesson.md"), false);
											assert.equal(paths.has("shared/16-mental-model.md"), false);
											assert.equal(paths.has("shared/20-question-tools.md"), false);
											assert.equal(paths.has("shared/22-tool-prerequisites.md"), false);
											assert.equal(paths.has("shared/25-confidence.md"), false);
										}
									}
								}
							}
						}
					}
				}
			}
		}

		for (const sideParentKind of ["teach", "practice", "curriculum-architect"] as const) {
			for (const richCodeBlocksEnabled of bools) {
				for (const skyEnabled of bools) {
					for (const browserOnly of bools) {
						totalCombos++;
						const paths = new Set(listActiveSegments("side-chat", { sideParentKind, richCodeBlocksEnabled, skyEnabled, browserOnly }).map((s) => s.path));
						assert.equal(paths.has("side-chat/10-discuss-context.md"), sideParentKind === "curriculum-architect");
						assert.equal(paths.has("side-chat/25-inline-tikz.md"), richCodeBlocksEnabled);
						assert.equal(paths.has("side-chat/90-style.md"), true);
					}
				}
			}
		}
		assert.ok(totalCombos >= 536);

		const soloLesson = composeInstructions("lesson", undefined, undefined, {
			promptContext: { curriculumLinked: false, skyEnabled: false, browserOnly: true, quizzingMechanic: "choice" },
		});
		for (const banned of ["objectiveReads", "nodeObjectives", "pedagogicalSpine", "curriculum_inspect"]) {
			assert.equal(soloLesson.includes(banned), false, `Standalone lesson leaked "${banned}"`);
		}
		const skipPrompt = composeInstructions("skip-challenge");
		for (const banned of ["Not an exam", "Open warm", "minimal, surgical nudges"]) {
			assert.equal(skipPrompt.includes(banned), false, `Skip Challenge leaked "${banned}"`);
		}

		const defaultActive = new Set(listActiveSegments("lesson").map((s) => s.path));
		assert.equal(defaultActive.has("shared/21-choice-craft.md") && defaultActive.has("shared/21-free-recall.md"), false);
		const catalogLesson = listCatalogSegments("lesson");
		assert.ok(catalogLesson.some((s) => s.path === "shared/21-choice-craft.md" && Boolean(s.conditionHint)));
		assert.ok(catalogLesson.some((s) => s.path === "shared/21-free-recall.md" && Boolean(s.conditionHint)));

		// Cross-room bijection assertions (M1-M3)
		for (const room of ["practice", "skip-challenge"] as const) {
			const composed = composeInstructions(room, undefined, undefined, {
				promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true },
			});
			for (const banned of ["probe_done", "plan_init", "nodeObjectives", "objectiveReads"]) {
				assert.equal(composed.includes(banned), false, `Curriculum ${room} leaked Lesson symbol "${banned}"`);
			}
		}

		const currLesson = composeInstructions("lesson", undefined, undefined, {
			promptContext: { curriculumLinked: true, browserOnly: false, skyEnabled: true, quizzingMechanic: "choice" },
		});
		assert.equal(currLesson.includes("problem.target"), false, 'Curriculum lesson leaked "problem.target"');
		assert.equal(/\bconclude\b/.test(currLesson), false, 'Curriculum lesson leaked "conclude"');

		const demoOnlyLesson = composeInstructions("lesson", undefined, undefined, {
			promptContext: {
				curriculumLinked: false,
				browserOnly: false,
				skyEnabled: true,
				quizzingMechanic: "choice",
				enabledJobTools: { research: true, demo: true, visual: false },
			},
		});
		assert.ok(demoOnlyLesson.includes("## Interactive demos"), "demo-only lesson includes 50-demos.md");
		assert.equal(demoOnlyLesson.includes("## Precision static figures"), false, "demo-only lesson must not include 55-images.md");
		assert.equal(demoOnlyLesson.includes("visual({ image })"), false, "demo-only lesson must not leak visual tool sections");
		assert.equal(demoOnlyLesson.includes("visual({ pdf:"), false, "demo-only lesson must not leak visual PDF cropping");

		const visualOnlyLesson = composeInstructions("lesson", undefined, undefined, {
			promptContext: {
				curriculumLinked: false,
				browserOnly: false,
				skyEnabled: true,
				quizzingMechanic: "choice",
				enabledJobTools: { research: true, demo: false, visual: true },
			},
		});
		assert.ok(visualOnlyLesson.includes("## Precision static figures"), "visual-only lesson includes 55-images.md");
		assert.equal(visualOnlyLesson.includes("## Interactive demos"), false, "visual-only lesson must not include 50-demos.md");
		assert.equal(visualOnlyLesson.includes("### `demo` — interactive teaching instruments"), false, "visual-only lesson must not leak demo tool sections");
	});
});

describe("P-WS6b Layer 1 — Global Zero-Contradiction & Zero-Stale-Term Linter", () => {
	it("enforces 0 stale refs, 0 contradictions, 0 LearnHarness tool leaks, and restored LearnHarness bedrock", () => {
		const promptFiles = collectFiles(path.join(ROOT, "src", "agent", "prompts"), [".md"]);
		const pluginFiles = [
			...collectFiles(path.join(ROOT, "plugins", "rich-code-blocks", "src"), [".ts", ".tsx"]),
			...collectFiles(path.join(ROOT, "plugins", "coding-questions", "src"), [".ts", ".tsx"]),
		];
		const toolFiles = collectFiles(path.join(ROOT, "src", "agent", "tools"), [".ts"]);
		const curriculaCtxFile = path.join(ROOT, "src", "server", "curricula-context.ts");
		const acpStreamFile = path.join(ROOT, "src", "agent", "antigravity", "stream.ts");
		const jobsToolFile = path.join(ROOT, "src", "agent", "tools", "jobs.ts");

		for (const f of [...promptFiles, ...pluginFiles, ...toolFiles, curriculaCtxFile, acpStreamFile]) {
			const src = fs.readFileSync(f, "utf8");
			assert.doesNotMatch(src, /Study Atlas/i, `Stale "Study Atlas" in ${path.relative(ROOT, f)}`);
		}
		for (const f of [...promptFiles, ...toolFiles, curriculaCtxFile]) {
			const src = fs.readFileSync(f, "utf8");
			if (/\blist\b.*\bsearch\b.*\bread\b.*\binspect_page\b/i.test(src)) {
				assert.ok(/\boverview\b/i.test(src) && /\bproblems\b/i.test(src), `Obsolete 4-action read_material in ${path.relative(ROOT, f)}`);
			}
		}
		for (const f of [...promptFiles, ...pluginFiles]) {
			const src = fs.readFileSync(f, "utf8");
			assert.doesNotMatch(src, /omit\s+`?\\begin\{tikzpicture\}`?|bare\s+`?\\draw`?\s+only|raw\s+`?\\draw`?\s+without\s+`?\\begin\{tikzpicture\}`?/i, `TikZ conflict in ${path.relative(ROOT, f)}`);
		}
		for (const f of promptFiles) {
			const rel = path.relative(ROOT, f).replace(/\\/g, "/");
			if (rel.endsWith("/README.md")) continue;
			const src = fs.readFileSync(f, "utf8");
			assert.doesNotMatch(src, /\b(?:list_sessions|list_propositions)\b/, `Retired Sky tool leaked in ${rel}`);
			assert.doesNotMatch(src, /Drawing Pad/i, `Core prompt coupled to optional Drawing Pad plugin in ${rel}`);
			assert.doesNotMatch(src, /inspect_page[^.\n]*1[–-]3\s*(?:PDF\s+)?pages/i, `inspect_page page-cap mismatch (max is 2) in ${rel}`);
		}

		const curriculaCtxSrc = fs.readFileSync(curriculaCtxFile, "utf8");
		assert.doesNotMatch(curriculaCtxSrc, /Board Self-Containment Rule/);
		assert.doesNotMatch(curriculaCtxSrc, /Do NOT teach or give hints before concluding/);
		assert.doesNotMatch(curriculaCtxSrc, /target\s+`?\[sky:<id>\]`?\s+IDs/i);
		assert.doesNotMatch(fs.readFileSync(jobsToolFile, "utf8"), /PLACEMENT CONTRACT/i);

		const acpSrc = fs.readFileSync(acpStreamFile, "utf8");
		assert.doesNotMatch(acpSrc, /catalog,\s*lab,\s*or\s*arena|and\s+arena\s+tools/i);
		const acpOriented = appendAcpToolOrientation("Base", [
			{ name: "read", description: "r", parameters: {} as never },
			{ name: "pdf", description: "p", parameters: {} as never },
			{ name: "read_material", description: "m", parameters: {} as never },
			{ name: "sky_search", description: "s", parameters: {} as never },
		]);
		assert.doesNotMatch(acpOriented, /\b(?:catalog|lab|arena)\b/i);

		const regs = buildForegroundRegistries(makeStubHarness());
		for (const reg of Object.values(regs)) {
			for (const tool of Object.values(reg)) {
				assert.doesNotMatch(tool.description, /learnharness/i, `Tool "${tool.name}" leaked "LearnHarness"`);
			}
		}

		assert.match(fs.readFileSync(path.join(ROOT, "src", "agent", "prompts", "practice", "10-doctrine.md"), "utf8"), /Prior attempts can show where a fresh demand would be useful/);
		assert.match(fs.readFileSync(path.join(ROOT, "src", "agent", "prompts", "teacher", "10-planning.md"), "utf8"), /The probe, relevant past attempts, and reasoning during the lesson/);
		assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "src", "agent", "prompts", "shared", "17-learning-evidence.md"), "utf8"), /\b(?:list_sessions|list_propositions)\b/);
	});
});

describe("P-WS6b Layer 1 — KV-Cache sha256 Byte-Identity & Layer 3 Persona Immutability", () => {
	it("maintains 100% sha256 static prefix byte-identity across probe->plan->teach, mid-session attach/sketch, and draft->active->completed", () => {
		const h = makeStubHarness("draft");
		const lessonCtx: PromptCompositionContext = { curriculumLinked: true, browserOnly: false, skyEnabled: true, quizzingMechanic: "choice" };
		const buildLessonHash = (messages: LhMessage[]) => {
			const agent = createLessonAgent(
				{
					chatId: "c_kv", chatStore: h.chatStore, deliver: () => {}, jobStore: h.jobStore,
					spawn: () => {}, graphStore: h.graphStore, curriculumInspect: h.inspectCtx,
					curriculumMaterials: h.curriculumMaterials, sessionEvidence: h.sessionEvidence,
					unitObjectives: () => h.snap.units[0]!.objectives,
				},
				{ engine: FAUX_ENGINE, messages, promptContext: lessonCtx },
			);
			return sha256(agent.state.systemPrompt + serializeToolSet(agent.state.tools));
		};

		const probeDoneMsgs: LhMessage[] = [
			newUserMessage("Teach me FBDs"),
			{ id: "m_pd_a", role: "assistant", content: [{ type: "toolCall", id: "tc_pd", name: "probe_done", arguments: { summary: "ok" } }], stopReason: "toolUse", timestamp: 2, ...STAMPS } as AssistantMessage & { id: string },
			{ id: "m_pd_r", role: "toolResult", toolCallId: "tc_pd", toolName: "probe_done", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 3 } as ToolResultMessage & { id: string },
		];
		assert.equal(hasProbeDone(probeDoneMsgs), true);
		const planInitMsgs: LhMessage[] = [
			...probeDoneMsgs,
			{ id: "m_pi_a", role: "assistant", content: [{ type: "toolCall", id: "tc_pi", name: "plan_init", arguments: { mermaid: "graph TD\n a[A] --> b[B]" } }], stopReason: "toolUse", timestamp: 4, ...STAMPS } as AssistantMessage & { id: string },
			{ id: "m_pi_r", role: "toolResult", toolCallId: "tc_pi", toolName: "plan_init", content: [{ type: "text", text: "{\"ok\":true}" }], isError: false, timestamp: 5 } as ToolResultMessage & { id: string },
		];

		const hashProbe = buildLessonHash([newUserMessage("Teach me FBDs")]);
		const hashPlan = buildLessonHash(probeDoneMsgs);
		const hashTeach = buildLessonHash(planInitMsgs);
		h.attachMaterial();
		const hashAttachAndSketch = buildLessonHash([
			...planInitMsgs,
			newUserMessage("Here is my sketch", [{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }]),
		]);
		assert.equal(hashPlan, hashProbe, "Lesson prefix drifted across probe -> plan");
		assert.equal(hashTeach, hashProbe, "Lesson prefix drifted across plan -> teach");
		assert.equal(hashAttachAndSketch, hashProbe, "Lesson prefix drifted on mid-session attach/sketch");

		const archCtx: PromptCompositionContext = { curriculumLinked: true, browserOnly: false, skyEnabled: true };
		const buildArchHash = (status: CurriculumSnapshot["curriculum"]["status"]) => {
			const hs = makeStubHarness(status);
			const agent = createCurriculumArchitectAgent(
				{
					curriculumId: "curr_1", getSnapshot: () => hs.snap,
					proposeDraft: () => ({ ok: true, snapshot: hs.snap }), stagePatch: () => ({ ok: false, errors: [] }),
					graph: { chatStore: hs.chatStore, graphStore: hs.graphStore },
					jobs: { chatId: "c_arch", jobStore: hs.jobStore, spawn: () => {} },
					curriculumMaterials: hs.curriculumMaterials, sessionEvidence: hs.sessionEvidence,
				},
				{ engine: FAUX_ENGINE, promptContext: archCtx },
			);
			return sha256(agent.state.systemPrompt + serializeToolSet(agent.state.tools));
		};
		const hashDraft = buildArchHash("draft");
		assert.equal(buildArchHash("active"), hashDraft, "Architect prefix drifted across draft -> active");
		assert.equal(buildArchHash("completed"), hashDraft, "Architect prefix drifted across active -> completed");
	});

	it("preserves >= 90% Layer 0-2 prefix byte-sharing across personas and never overwrites side-chat/90-style.md", () => {
		const warmPersona: PersonaDefinition = {
			id: "warm-mentor", name: "Warm Mentor", description: "Warm phrasing test persona",
			voicePrompt: "Speak with calm, unhurried warmth while preserving exact diagnostic rigor.",
		};
		for (const room of ["lesson", "practice", "curriculum-architect"] as const) {
			const base = composeInstructions(room);
			const custom = composeInstructions(room, undefined, warmPersona);
			let common = 0;
			const minLen = Math.min(base.length, custom.length);
			while (common < minLen && base.charCodeAt(common) === custom.charCodeAt(common)) common++;
			assert.ok(common / base.length >= 0.9, `${room}: persona prefix sharing < 90%`);
			assert.ok(custom.includes(PERSONA_INVARIANT_HEADER));
			assert.ok(custom.includes(warmPersona.voicePrompt!));
		}

		assert.equal(classifyPromptSegmentLayer(VOICE_SEGMENT_PATH), "voice");
		assert.equal(classifyPromptSegmentLayer("side-chat/90-style.md"), "mechanics");
		const sideStyleText = fs.readFileSync(path.join(ROOT, "src", "agent", "prompts", "side-chat", "90-style.md"), "utf8").trim();
		assert.equal(ROOM_MANIFESTS["side-chat"]!.at(-1)?.path, "side-chat/90-style.md");
		const customSide = composeSideChatInstructions({}, warmPersona, { sideParentKind: "curriculum-architect", richCodeBlocksEnabled: true });
		assert.ok(customSide.includes(PERSONA_INVARIANT_HEADER));
		assert.ok(customSide.includes(warmPersona.voicePrompt!));
		assert.ok(customSide.endsWith(sideStyleText), "side-chat/90-style.md must stay intact and pinned at tail");
	});
});
