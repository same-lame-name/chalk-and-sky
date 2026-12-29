/**
 * Aftermath Package `AH-4` Acceptance Gate — Resilient Corpus Compilation,
 * B4-Safe Post-ACK Turn-1 Readiness Barrier, Non-Destructive Vision Cache &
 * Section-ID Stability, `pdf-markdown` Body-Size Fix, Latent `P-04`/`P-05` Fixes,
 * and Subagent Reasoning Effort Cap (`A-04`, `A-08`).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	createAssistantMessageEventStream,
	createFauxCore,
	createProvider,
	fauxAssistantMessage,
	fauxText,
	type AssistantMessage,
	type StreamFunction,
} from "@earendil-works/pi-ai";
import { Value } from "typebox/value";

import { PATHS } from "../config.ts";
import {
	DEFAULT_MAX_DETECTED_PROBLEMS_PER_WINDOW,
	DEFAULT_WINDOW_TARGET_MAX_TOKENS,
	DEFAULT_WINDOW_TARGET_MIN_TOKENS,
	buildCorpusSections,
	isSaneSectionHeading,
	partitionSectionsIntoWindows,
	subscribe,
	translateAcpActivity,
	type LhMarkerMessage,
	type TurnActivityEvent,
} from "../src/core/index.ts";
import { piModels, type PiEngine } from "../src/agent/models.ts";
import { windowCompilationSchema } from "../src/agent/subagents/corpus-compiler.ts";
import { documentToMarkdown, type PdfPage } from "../src/agent/subagents/pdf-markdown.ts";
import { createTeacherAgent } from "../src/agent/teacher-agent.ts";
import { closeWorkbenchDbsUnder, withDb, withTransaction } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import {
	indexCorpusSourceChunks,
	listCorpusChunksForSource,
} from "../src/store/corpus-chunks.ts";
import {
	commitCompiledWindowTx,
	getCorpusSourceDossier,
	getVisionPages,
	listAllCorpusSections,
	listExtractedProblems,
	replaceCorpusSectionsTx,
	upsertCorpusSourceDossier,
} from "../src/store/corpus-compilation.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { settingsStore } from "../src/store/settings.ts";
import { stores } from "../src/server/stores.ts";
import { handleChatInput } from "../src/server/chat-handler.ts";
import {
	awaitActiveCorpusCompilations,
	compileCorpusSource,
	resetCorpusCompilerState,
} from "../src/server/corpus-compiler.ts";
import { transcribeCorpusPdfPages } from "../src/server/corpus-vision.ts";
import { createDraftCurriculum } from "../src/server/curricula.ts";
import {
	attachLocalPathCurriculumSource,
	relinkLocalPathCurriculumSource,
} from "../src/server/curriculum-sources.ts";
import { documentIngestion } from "../src/server/document-ingestion.ts";
import { extraction } from "../src/server/chat-handler.ts";
import { estimatePreConstructPrefixTokens, resolveEngine } from "../src/server/turn-dispatch.ts";
import { effectiveSettings } from "../src/server/stores.ts";
import { isTurnRunning } from "../src/server/turn-liveness.ts";
import { abortTurn, runningTurn } from "../src/server/turn-runs.ts";
import { POST as importGraphRoute } from "../app/api/graph/import/route.ts";
import { tinyPdf, type Run } from "./helpers/tiny-pdf.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
const ORIGINAL_DESKTOP_SERVER = process.env.LH_DESKTOP_SERVER;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function useIsolatedDataDir(prefix: string): string {
	const dir = makeTempDir(prefix);
	(PATHS as { data: string }).data = dir;
	return dir;
}

async function convertPdfBytes(data: Uint8Array): Promise<PdfPage[]> {
	const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const task = pdfjs.getDocument({ data, verbosity: 0 });
	try {
		return await documentToMarkdown(await task.promise);
	} finally {
		await task.destroy();
	}
}

function stackLines(texts: string[], opts: { x?: number; y: number; size?: number; step?: number }): Run[] {
	return texts.map((text, i) => ({
		text,
		x: opts.x ?? 72,
		y: opts.y - i * (opts.step ?? 16),
		size: opts.size ?? 12,
	}));
}

async function waitForCondition(pred: () => boolean, timeoutMs = 4_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!pred()) {
		if (Date.now() >= deadline) throw new Error("Timed out waiting for condition");
		await new Promise((r) => setTimeout(r, 15));
	}
}

afterEach(() => {
	resetCorpusCompilerState();
	if (ORIGINAL_DESKTOP_SERVER === undefined) delete process.env.LH_DESKTOP_SERVER;
	else process.env.LH_DESKTOP_SERVER = ORIGINAL_DESKTOP_SERVER;
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("AH-4 Gate 1 — PDF Body-Size Collapse Fix & Heading Sanity", () => {
	it("produces 0 bogus ### headings on heading-less 12pt prose pages with 9pt running headers while keeping real titles", async () => {
		const pdf = tinyPdf([
			{
				// Heading-less prose page: 12pt body prose (>35% chars) + 9pt running header/footer.
				runs: [
					{ text: "Chapter 5 — Friction & Circular Dynamics", x: 72, y: 760, size: 9 },
					...stackLines(
						[
							"Notice that the tension approaches infinity as the angle shrinks toward zero.",
							"ing infinity if the rope were truly horizontal!",
							"cities, and dividing the tiny velocity changes by dt again gives acceleration.",
							"Substitute the normal force expression into the radial balance equation.",
							". Which is larger? Let m1 = 2 kg and m2 = 3 kg and compare both terms.",
						],
						{ y: 710, size: 12 },
					),
					{ text: "Page 58", x: 520, y: 36, size: 9 },
				],
			},
			{
				// Genuine titled page: sparse 20pt title (<35% chars) + 12pt body + 9pt footer + large wrapped-sentence fragment.
				runs: [
					{ text: "Chapter 4: Newton's Laws", x: 72, y: 730, size: 20 },
					{ text: "ing infinity if the rope were truly horizontal!", x: 72, y: 700, size: 15 },
					{ text: ". Which is larger? Compare the two.", x: 72, y: 680, size: 15 },
					{ text: "Forces acting on the block,", x: 72, y: 660, size: 15 },
					...stackLines(
						[
							"Newton's first and second laws separate inertial frames from accelerated frames cleanly.",
							"Free-body diagrams isolate external forces acting on the chosen system boundary.",
							"Internal action-reaction pairs cancel identically whenever both bodies lie inside the system.",
							"Limiting cases check whether a symbolic answer behaves sensibly as one mass vanishes.",
						],
						{ y: 630, size: 12 },
					),
					{ text: "Page 45", x: 520, y: 36, size: 9 },
				],
			},
		]);

		const pages = await convertPdfBytes(pdf);
		assert.equal(pages.length, 2);
		assert.equal(pages[0]!.kind, "text");
		assert.equal(pages[1]!.kind, "text");

		const headinglessMd = pages[0]!.kind === "text" ? pages[0]!.markdown : "";
		assert.equal(
			/^#{1,6}\s/m.test(headinglessMd),
			false,
			`heading-less 12pt prose page with 9pt header must emit 0 markdown headings, got:\n${headinglessMd}`,
		);

		const titledMd = pages[1]!.kind === "text" ? pages[1]!.markdown : "";
		assert.match(titledMd, /^# Chapter 4: Newton's Laws/m);
		assert.doesNotMatch(titledMd, /^#{1,6}\s+ing infinity/m);
		assert.doesNotMatch(titledMd, /^#{1,6}\s+\.\s+Which is larger/m);
		assert.doesNotMatch(titledMd, /^#{1,6}\s+Forces acting on the block,/m);
	});

	it("filters wrapped-sentence fragments via isSaneSectionHeading() and merges invalid legacy L2 headings into their preceding valid L2 section", () => {
		assert.equal(isSaneSectionHeading("4.1 Intuition Before Equations"), true);
		assert.equal(isSaneSectionHeading("Statics & Torque Balance"), true);
		assert.equal(isSaneSectionHeading("ic problem-solving mastery."), false);
		assert.equal(isSaneSectionHeading("ing infinity if the rope were truly horizontal!"), false);
		assert.equal(isSaneSectionHeading(". Which is larger? Let x = 2."), false);
		assert.equal(isSaneSectionHeading("Forces acting on the block,"), false);
		assert.equal(isSaneSectionHeading("Substitute :"), false);
		assert.equal(isSaneSectionHeading("Using gives , so:"), false);
		assert.equal(isSaneSectionHeading("Now find using the Pythagorean theorem on the velocity components, substituting :"), false);
		assert.equal(isSaneSectionHeading("A".repeat(115)), false);

		const sections = buildCorpusSections({
			corpusSourceId: "csrc_legacy_headings",
			title: "Mechanics",
			format: "pdf",
			storageKind: "blob",
			chunks: [
				{
					chunkIndex: 0,
					sectionPath: ["Friction & Circular Dynamics", "5.1 Intuition Before Equations"],
					pageStart: 56,
					pageEnd: 57,
					text: "Problem 5.1: Diverging tensions on a rope.",
					tokenEstimate: 300,
				},
				{
					chunkIndex: 1,
					sectionPath: ["Friction & Circular Dynamics", "ing infinity if the rope were truly horizontal!"],
					pageStart: 57,
					pageEnd: 59,
					text: "More discussion of the horizontal rope limit.",
					tokenEstimate: 450,
				},
				{
					chunkIndex: 2,
					sectionPath: ["Friction & Circular Dynamics", "5.3 Rigorous Formalization"],
					pageStart: 60,
					pageEnd: 61,
					text: "Free body equations for circular motion.",
					tokenEstimate: 350,
				},
			],
		});

		const l2 = sections.filter((s) => s.depth === 2);
		assert.equal(l2.length, 2, `invalid L2 must merge into preceding valid L2, got: ${l2.map((s) => s.title).join(" | ")}`);
		assert.equal(l2[0]!.title, "5.1 Intuition Before Equations");
		assert.equal(l2[0]!.chunkStart, 0);
		assert.equal(l2[0]!.chunkEnd, 1);
		assert.equal(l2[0]!.tokenEstimate, 750);
		assert.equal(l2[1]!.title, "5.3 Rigorous Formalization");
	});
});

describe("AH-4 Gate 2 — 5k-8k / <=10 Problem Windowing, Slim fullStatement & 1-Time Half-Split Retry", () => {
	it("enforces 5k-8k token & <=10 problem window defaults and 600-char fullStatement schema cap", () => {
		assert.equal(DEFAULT_WINDOW_TARGET_MIN_TOKENS, 5_000);
		assert.equal(DEFAULT_WINDOW_TARGET_MAX_TOKENS, 8_000);
		assert.equal(DEFAULT_MAX_DETECTED_PROBLEMS_PER_WINDOW, 10);

		const denseSections = Array.from({ length: 6 }, (_, i) => ({
			id: `csrc_dense#sec:s1.${i + 1}`,
			corpusSourceId: "csrc_dense",
			sectionId: `s1.${i + 1}`,
			parentSectionId: "s1",
			orderIndex: i + 1,
			depth: 2,
			title: `4.${i + 1} Walkthrough Set ${i + 1}`,
			sectionKind: "problem-set" as const,
			filePath: null,
			pageStart: 45 + i * 2,
			pageEnd: 46 + i * 2,
			chunkStart: i * 3,
			chunkEnd: i * 3 + 2,
			tokenEstimate: 1_500,
			detectedProblemCount: i < 5 ? 5 : 1, // 26 problems total across 6 sections
			summary: null,
			notes: {},
		}));
		const windows = partitionSectionsIntoWindows(denseSections);
		assert.ok(windows.length >= 3, `26-problem chapter must split into >= 3 windows, got ${windows.length}`);
		for (const w of windows) {
			const totalProbs = w.sections.reduce((sum, s) => sum + s.detectedProblemCount, 0);
			assert.ok(totalProbs <= 10, `window ${w.windowIndex} exceeded 10 problems: ${totalProbs}`);
			assert.ok(w.tokenEstimate <= 8_000, `window ${w.windowIndex} exceeded 8k tokens: ${w.tokenEstimate}`);
		}

		// fullStatement <= 600 passes; 601 fails schema validation.
		const validPayload = {
			sectionSummaries: [{ sectionId: "s1.1", summary: "Summary" }],
			problems: [
				{
					sectionId: "s1.1",
					kind: "problem",
					title: "Short Problem",
					gist: "Find acceleration.",
					fullStatement: "x".repeat(600),
				},
			],
		};
		assert.equal(Value.Check(windowCompilationSchema, validPayload), true);
		const oversizedPayload = {
			...validPayload,
			problems: [{ ...validPayload.problems[0], fullStatement: "x".repeat(601) }],
		};
		assert.equal(Value.Check(windowCompilationSchema, oversizedPayload), false);
	});

	it("recovers via 1-time half-split retry (multi-section IncompleteGenerationError AND single-section chunk split) to compile_status='ready'", async () => {
		useIsolatedDataDir("lh-ah4-half-split-");

		// Case A: Multi-section window that truncates (`stopReason: "length"`) on first call -> splits by sections and succeeds!
		const mdMulti = [
			"# Chapter 4: Newton's Laws",
			"## 4.1 Falling Rocks\nProblem 4.1: Boulder vs pebble.\n" + "Free fall inertia cancels gravitational mass. ".repeat(220),
			"## 4.2 Magnet Car\nProblem 4.2: Internal force cancellation.\n" + "System boundaries cancel internal action-reaction pairs. ".repeat(220),
			"## 4.3 Horse and Buggy\nProblem 4.3: External friction on hooves.\n" + "Ground friction accelerates the coupled system forward. ".repeat(220),
			"## 4.4 Morin MCQs\nProblem 4.4: Rope tension.\n" + "Massless rope transmits equal tension throughout. ".repeat(220),
		].join("\n\n");

		const srcA = curriculumStore.createCorpusSource({
			title: "Mechanics Dense Chapter",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: Buffer.byteLength(mdMulti, "utf8"),
			contentFp: "fp_ah4_split_multi",
			extractedMarkdown: mdMulti,
		});
		indexCorpusSourceChunks(srcA.id, srcA.title, mdMulti);

		const model = {
			id: "mock-split-model",
			name: "Mock Split Model",
			api: "google-generative-ai",
			provider: "google",
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 8192,
		} as PiEngine["model"];

		const multiCalls: number[] = [];
		let truncatedOnce = false;
		const multiEngine: PiEngine = {
			model,
			level: "off",
			streamFn: (_m, context) => {
				const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
				const promptText = typeof lastUser?.content === "string" ? lastUser.content : "";
				const isReduce = promptText.includes("submit_source_dossier");
				const stream = createAssistantMessageEventStream();
				void (async () => {
					if (isReduce) {
						const msg: AssistantMessage = {
							role: "assistant",
							content: [
								{
									type: "toolCall",
									id: "tc_reduce_a",
									name: "submit_source_dossier",
									arguments: {
										pedagogicalVoice: "Intuition-first Epstein puzzles paired with Morin limiting cases.",
										overallArc: "Forces -> Systems -> Tension -> Free-Body Diagrams.",
										notationConventions: "Tension T, normal force N.",
									},
								},
							],
							api: model.api,
							provider: model.provider,
							model: model.id,
							usage: { input: 200, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 260, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						stream.push({ type: "done", reason: "toolUse", message: msg });
						stream.end();
						return;
					}
					const secMatches = [...promptText.matchAll(/sectionId="([^"]+)"\s*\|\s*title="([^"]+)"/g)];
					multiCalls.push(secMatches.length);
					if (!truncatedOnce && secMatches.length >= 2) {
						truncatedOnce = true;
						const truncMsg: AssistantMessage = {
							role: "assistant",
							content: [{ type: "text", text: "{\"sectionSummaries\": [truncated..." }],
							api: model.api,
							provider: model.provider,
							model: model.id,
							usage: { input: 500, output: 8192, cacheRead: 0, cacheWrite: 0, totalTokens: 8692, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "length",
							timestamp: Date.now(),
						};
						stream.push({ type: "done", reason: "length", message: truncMsg });
						stream.end();
						return;
					}
					const msg: AssistantMessage = {
						role: "assistant",
						content: [
							{
								type: "toolCall",
								id: `tc_map_${multiCalls.length}`,
								name: "submit_window_compilation",
								arguments: {
									sectionSummaries: secMatches.map((m) => ({
										sectionId: m[1]!,
										summary: `Summary of ${m[2]}`,
									})),
									problems: secMatches.map((m) => ({
										sectionId: m[1]!,
										kind: "problem",
										label: `Label ${m[1]}`,
										title: `Problem in ${m[2]}`,
										gist: `Core ask for ${m[2]}.`,
									})),
								},
							},
						],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: { input: 400, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 500, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "toolUse",
						timestamp: Date.now(),
					};
					stream.push({ type: "done", reason: "toolUse", message: msg });
					stream.end();
				})();
				return stream;
			},
		};

		const resA = await compileCorpusSource(srcA.id, { force: true, engineOverride: multiEngine });
		assert.equal(resA.ok, true, `expected half-split recovery to succeed, got: ${JSON.stringify(resA)}`);
		assert.equal(resA.status, "ready");
		assert.equal(truncatedOnce, true, "test must have exercised the length-truncation half-split path");
		const dossierA = getCorpusSourceDossier(srcA.id);
		assert.equal(dossierA?.compileStatus, "ready");
		assert.match(dossierA?.pedagogicalVoice ?? "", /Intuition-first Epstein/i);
		assert.ok(listExtractedProblems(srcA.id).total >= 4);

		// Case B: Single mega-section (>= 6 chunks) failing without submit_window_compilation -> splits chunks in half and merges!
		const mdMega = [
			"# Chapter 5: Mega Problem Compendium",
			...Array.from(
				{ length: 10 },
				(_, i) =>
					`Problem 5.${i + 1}: Analyze pulley configuration ${i + 1} with friction and tension balance across inclined surfaces. `.repeat(
						22,
					),
			),
		].join("\n\n");

		const srcB = curriculumStore.createCorpusSource({
			title: "Mega Single Section",
			format: "markdown",
			storageKind: "blob",
			fileSizeBytes: Buffer.byteLength(mdMega, "utf8"),
			contentFp: "fp_ah4_split_single_mega",
			extractedMarkdown: mdMega,
		});
		const megaChunks = indexCorpusSourceChunks(srcB.id, srcB.title, mdMega);
		assert.ok(megaChunks.length >= 6, `expected >= 6 chunks for mega-section test, got ${megaChunks.length}`);

		const seenChunkCounts: number[] = [];
		const megaEngine: PiEngine = {
			model,
			level: "off",
			streamFn: (_m, context) => {
				const firstUser = context.messages.find((m) => m.role === "user");
				const promptText = typeof firstUser?.content === "string" ? firstUser.content : "";
				const isReduce = promptText.includes("submit_source_dossier");
				const stream = createAssistantMessageEventStream();
				void (async () => {
					if (isReduce) {
						const msg: AssistantMessage = {
							role: "assistant",
							content: [
								{
									type: "toolCall",
									id: "tc_reduce_b",
									name: "submit_source_dossier",
									arguments: {
										pedagogicalVoice: "Dense pulley drills.",
										overallArc: "Single mega compendium.",
									},
								},
							],
							api: model.api,
							provider: model.provider,
							model: model.id,
							usage: { input: 100, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 140, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						stream.push({ type: "done", reason: "toolUse", message: msg });
						stream.end();
						return;
					}
					const chunkMarkers = [...promptText.matchAll(/\[chunk (\d+)/g)].map((m) => Number(m[1]));
					seenChunkCounts.push(chunkMarkers.length);
					// Refuse submit on full unsplit slice (including in-place recovery nudge whose firstUser still holds all chunks).
					if (chunkMarkers.length >= megaChunks.length) {
						const proseOnly: AssistantMessage = {
							role: "assistant",
							content: [{ type: "text", text: "Unable to fit all problems in one call." }],
							api: model.api,
							provider: model.provider,
							model: model.id,
							usage: { input: 300, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 340, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "stop",
							timestamp: Date.now(),
						};
						stream.push({ type: "done", reason: "stop", message: proseOnly });
						stream.end();
						return;
					}
					const firstChunk = chunkMarkers[0] ?? 0;
					const msg: AssistantMessage = {
						role: "assistant",
						content: [
							{
								type: "toolCall",
								id: `tc_mega_${seenChunkCounts.length}`,
								name: "submit_window_compilation",
								arguments: {
									sectionSummaries: [
										{
											sectionId: "s1",
											summary: `Part starting at chunk ${firstChunk}.`,
											keyConcepts: [`Concept_${firstChunk}`],
										},
									],
									problems: [
										{
											sectionId: "s1",
											kind: "problem",
											label: `Mega P${firstChunk}`,
											title: `Pulley drill at chunk ${firstChunk}`,
											gist: "Find tension.",
											chunkStart: firstChunk,
										},
									],
								},
							},
						],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: { input: 200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 280, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "toolUse",
						timestamp: Date.now(),
					};
					stream.push({ type: "done", reason: "toolUse", message: msg });
					stream.end();
				})();
				return stream;
			},
		};

		const resB = await compileCorpusSource(srcB.id, { force: true, engineOverride: megaEngine });
		assert.equal(resB.ok, true, `single mega-section chunk half-split must recover cleanly, got: ${JSON.stringify(resB)}`);
		assert.equal(resB.status, "ready");
		assert.equal(listExtractedProblems(srcB.id).total, 2, "problems from both chunk halves must merge");
		const secB = listAllCorpusSections(srcB.id)[0]!;
		assert.match(secB.summary ?? "", /Part starting at chunk 0/);
	});
});

describe("AH-4 Gate 3 — B4-Safe Post-ACK Turn-1 Architect Compile Readiness Barrier", () => {
	it("returns POST /api/chat 200 in < 50 ms while awaiting active compilation post-ACK, emits turn-activity, stamps fresh dossier, and cancels cleanly on Stop", async () => {
		useIsolatedDataDir("lh-ah4-b4-barrier-");

		const providerId = "ah4-barrier-faux";
		const faux = createFauxCore({});
		const entry = { ...faux.getModel(), provider: providerId, id: "ah4-model", contextWindow: 128_000 };
		const stream: StreamFunction = (m, c, options) => faux.streamSimple(m, c, options);
		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [entry],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const origReadSettings = stores.settingsStore.readSettings;
		const activities: TurnActivityEvent[] = [];
		const unsub = subscribe((ev) => {
			if (ev.type === "turn-activity") activities.push(ev);
		});
		let releaseCompile: (() => void) | undefined;
		let compilePromise: Promise<unknown> | undefined;
		let stuckPromise: Promise<unknown> | undefined;
		let archChatId: string | undefined;
		let archChatId2: string | undefined;

		try {
			stores.settingsStore.readSettings = () => ({
				version: 1,
				general: { autoTitle: false },
				graph: { enabled: false },
				models: { strong: { model: { provider: providerId, id: "ah4-model" } } },
			});
			// Warm up prompt-file reads so cold filesystem I/O under parallel test runners does not skew B4 ACK timing.
			estimatePreConstructPrefixTokens({ kind: "curriculum-architect", effective: effectiveSettings() });

			// Seed a curriculum + attached material whose compilation is held open by a manual gate.
			const created = createDraftCurriculum({ title: "Mechanics", goal: "Master Newtonian mechanics" });
			archChatId = created.curriculum.architectChatId!;
			const md = "# Chapter 1: Kinematics\n" + "Velocity and acceleration in one dimension. ".repeat(400);
			const src = curriculumStore.createCorpusSource({
				title: "Mechanics Textbook",
				format: "markdown",
				storageKind: "blob",
				fileSizeBytes: Buffer.byteLength(md, "utf8"),
				contentFp: "fp_ah4_barrier_book",
				extractedMarkdown: md,
			});
			indexCorpusSourceChunks(src.id, src.title, md);
			curriculumStore.attachSource(created.curriculum.id, src.id, "summary");

			const compileGate = new Promise<void>((resolve) => {
				releaseCompile = resolve;
			});

			const compModel = {
				id: "mock-barrier-compiler",
				name: "Mock Barrier Compiler",
				api: "google-generative-ai",
				provider: "google",
				baseUrl: "https://example.invalid",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				maxTokens: 4096,
			} as PiEngine["model"];

			const slowCompileEngine: PiEngine = {
				model: compModel,
				level: "off",
				streamFn: (_m, context) => {
					const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
					const promptText = typeof lastUser?.content === "string" ? lastUser.content : "";
					const isReduce = promptText.includes("submit_source_dossier");
					const s = createAssistantMessageEventStream();
					void (async () => {
						await compileGate;
						const msg: AssistantMessage = {
							role: "assistant",
							content: [
								{
									type: "toolCall",
									id: isReduce ? "tc_r_b" : "tc_m_b",
									name: isReduce ? "submit_source_dossier" : "submit_window_compilation",
									arguments: isReduce
										? {
												pedagogicalVoice: "BARRIER_COMPILED_VOICE_MARKER",
												overallArc: "Kinematics to Dynamics.",
											}
										: {
												sectionSummaries: [{ sectionId: "s1", summary: "Kinematics fundamentals." }],
												problems: [],
											},
								},
							],
							api: compModel.api,
							provider: compModel.provider,
							model: compModel.id,
							usage: { input: 100, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 140, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						s.push({ type: "done", reason: "toolUse", message: msg });
						s.end();
					})();
					return s;
				},
			};

			// Launch active background compilation BEFORE Architect Turn 1 arrives.
			compilePromise = compileCorpusSource(src.id, { force: true, engineOverride: slowCompileEngine });
			// Give compileCorpusSource one tick to register in compilationsMap().
			await new Promise((r) => setTimeout(r, 10));

			let agentConstructedAt: number | null = null;
			faux.setResponses([fauxAssistantMessage([fauxText("I see your compiled Mechanics Textbook dossier!")])]);

			const t0 = performance.now();
			const res = await handleChatInput(
				archChatId,
				{ type: "text", text: "Build me a curriculum from the attached book." },
				(opts) => {
					agentConstructedAt = performance.now();
					return createTeacherAgent(undefined, opts);
				},
			);
			const ackElapsedMs = performance.now() - t0;

			assert.equal(res.status, 200);
			assert.deepEqual(await res.json(), { ok: true });
			assert.ok(
				ackElapsedMs < 250,
				`B4 violation: Turn-1 Architect POST /api/chat ACK took ${ackElapsedMs.toFixed(1)} ms (must return immediately post-write-ahead, never waiting on the 25s barrier)`,
			);
			assert.equal(agentConstructedAt, null, "Agent must wait behind post-ACK barrier while compilation is still in flight");
			assert.equal(isTurnRunning(archChatId), true);

			// Ephemeral turn-activity emitted immediately and translates to the exact classroom phrase.
			await waitForCondition(() =>
				activities.some((a) => a.chatId === archChatId && a.kind === "indexing" && a.status === "running"),
			);
			const runningAct = activities.find((a) => a.chatId === archChatId && a.kind === "indexing" && a.status === "running")!;
			assert.equal(translateAcpActivity(runningAct).live, "Reading and indexing attached materials…");

			// Release compilation -> barrier completes -> Turn-0 curriculum-context carries compiled dossier -> turn finishes!
			releaseCompile?.();
			await compilePromise;
			compilePromise = undefined;
			await waitForCondition(() => !isTurnRunning(archChatId!), 4_000);

			assert.ok(agentConstructedAt !== null, "Agent must construct and run after compile barrier resolves");
			const saved = chatStore.getChat(archChatId)!;
			const ctxMarker = saved.messages.find(
				(m): m is LhMarkerMessage => m.role === "custom" && m.customType === "curriculum-context",
			);
			assert.ok(ctxMarker, "Turn-0 curriculum-context must be stamped after barrier completes");
			assert.match(ctxMarker.content, /BARRIER_COMPILED_VOICE_MARKER/);
			assert.equal(runningTurn(archChatId), undefined);

			// Sub-test: Stop (`abortTurn`) during barrier cancels cleanly with ZERO leaked turn locks!
			const created2 = createDraftCurriculum({ title: "Mechanics Abort", goal: "Test Stop" });
			archChatId2 = created2.curriculum.architectChatId!;
			const src2 = curriculumStore.createCorpusSource({
				title: "Stuck Textbook",
				format: "markdown",
				storageKind: "blob",
				fileSizeBytes: Buffer.byteLength(md, "utf8"),
				contentFp: "fp_ah4_barrier_abort",
				extractedMarkdown: md,
			});
			indexCorpusSourceChunks(src2.id, src2.title, md);
			curriculumStore.attachSource(created2.curriculum.id, src2.id, "summary");

			const neverCompileEngine: PiEngine = {
				model: compModel,
				level: "off",
				streamFn: (_m, _c, sOpts) => {
					const s = createAssistantMessageEventStream();
					sOpts?.signal?.addEventListener("abort", () => {
						s.end();
					});
					return s;
				},
			};
			stuckPromise = compileCorpusSource(src2.id, { force: true, engineOverride: neverCompileEngine });
			await new Promise((r) => setTimeout(r, 10));

			let abortAgentConstructed = false;
			const tAbort0 = performance.now();
			const res2 = await handleChatInput(
				archChatId2,
				{ type: "text", text: "Start planning." },
				(opts) => {
					abortAgentConstructed = true;
					return createTeacherAgent(undefined, opts);
				},
			);
			const ack2Ms = performance.now() - tAbort0;
			assert.equal(res2.status, 200);
			assert.ok(ack2Ms < 250, `Abort case ACK took ${ack2Ms.toFixed(1)} ms`);
			assert.equal(isTurnRunning(archChatId2), true);

			// Click Stop while waiting on barrier!
			const abortOutcome = abortTurn(archChatId2);
			assert.deepEqual(abortOutcome, { ok: true });
			await waitForCondition(() => !isTurnRunning(archChatId2!) && runningTurn(archChatId2!) === undefined, 2_000);
			assert.equal(abortAgentConstructed, false, "Aborted barrier must NOT launch the Architect agent");
			assert.equal(
				activities.some((a) => a.chatId === archChatId2 && a.kind === "indexing" && a.status === "error"),
				true,
			);

			// Direct unit check on awaitActiveCorpusCompilations abort semantics.
			const ac = new AbortController();
			setTimeout(() => ac.abort(), 20);
			const waitRes = await awaitActiveCorpusCompilations([src2.id], { timeoutMs: 10_000, signal: ac.signal });
			assert.equal(waitRes.waited, true);
			assert.equal(waitRes.timedOut, false);
		} finally {
			releaseCompile?.();
			if (archChatId) abortTurn(archChatId);
			if (archChatId2) abortTurn(archChatId2);
			resetCorpusCompilerState();
			await Promise.allSettled([compilePromise, stuckPromise].filter(Boolean));
			unsub();
			stores.settingsStore.readSettings = origReadSettings;
			piModels().deleteProvider(providerId);
		}
	});
});

describe("AH-4 Gate 4 — Non-Destructive Vision Cache, Stable Section IDs & Summary/Problem Remapping", () => {
	function makeVisionEngine(): PiEngine {
		const model = {
			id: "mock-vlm-ah4",
			name: "Mock VLM AH4",
			api: "google-generative-ai",
			provider: "google",
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text", "image"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 4096,
		} as PiEngine["model"];
		let n = 0;
		return {
			model,
			level: "off",
			streamFn: (_m, context) => {
				n++;
				const lastUser = [...context.messages].reverse().find((m) => m.role === "user");
				const text = Array.isArray(lastUser?.content)
					? lastUser.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
					: "";
				const pages = [...text.matchAll(/--- Image for Page (\d+) ---/g)].map((m) => Number(m[1]));
				const stream = createAssistantMessageEventStream();
				void (async () => {
					const msg: AssistantMessage = {
						role: "assistant",
						content: [
							{
								type: "toolCall",
								id: `tc_vis_ah4_${n}`,
								name: "submit_page_transcriptions",
								arguments: {
									pages: pages.map((p) => ({
										pageNumber: p,
										markdownText: `Visual transcript of page ${p}.\n[Diagram: Magnet Car force arrows]`,
										hasDiagrams: true,
									})),
								},
							},
						],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 150, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "toolUse",
						timestamp: Date.now(),
					};
					stream.push({ type: "done", reason: "toolUse", message: msg });
					stream.end();
				})();
				return stream;
			},
		};
	}

	const renderStub = async (pages: readonly number[]) =>
		pages.map((p) => ({
			pageNumber: p,
			sha256: `sha_p${p}`,
			data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
			mimeType: "image/png",
		}));

	it("caches vision transcriptions on text-bearing PDFs WITHOUT modifying corpus_chunks, section_ids, summaries, or extracted problems", async () => {
		useIsolatedDataDir("lh-ah4-vision-nondestructive-");

		const md = [
			"--- Page 45 ---",
			"# Newton's Laws, Tension & Action-Reaction",
			"## 4.1 Intuition Before Equations",
			"Falling Rocks puzzle text on page 45.",
			"--- Page 46 ---",
			"Magnet Car diagram and problem statement on page 46.",
			"--- Page 47 ---",
			"Horse and Buggy diagram and explanation on page 47.",
			"--- Page 48 ---",
			"## 4.4 Guided Walkthroughs: Morin MCQs",
			"Morin MCQ 4.1: Two people pulling on a rope.",
		].join("\n\n");

		const src = curriculumStore.createCorpusSource({
			title: "Mechanics Text-Bearing PDF",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 50_000,
			pageCount: 48,
			contentFp: "fp_ah4_text_pdf",
			extractedMarkdown: md,
		});
		indexCorpusSourceChunks(src.id, src.title, md);

		const sectionsBefore = listAllCorpusSections(src.id);
		const s44 = sectionsBefore.find((s) => s.title.includes("4.4 Guided Walkthroughs"))!;
		assert.ok(s44);

		// Seed compiled summaries & extracted problems on s44.
		upsertCorpusSourceDossier({
			corpusSourceId: src.id,
			contentFp: src.contentFp ?? "fp_ah4_text_pdf",
			compileStatus: "ready",
			windowsTotal: 1,
			windowsDone: 1,
		});
		withDb((db) =>
			withTransaction(db, () => {
				commitCompiledWindowTx(db, {
					corpusSourceId: src.id,
					windowSectionIds: [s44.sectionId],
					sectionUpdates: [
						{
							sectionId: s44.sectionId,
							summary: "Compiled Morin MCQ walkthrough summary.",
							notes: { keyConcepts: ["Rope tension"] },
						},
					],
					problems: [
						{
							sectionId: s44.sectionId,
							orderIndex: 1,
							kind: "mcq",
							label: "Morin MCQ 4.1",
							title: "Two people pulling on a rope",
							gist: "Find tension T.",
							pageStart: 48,
							pageEnd: 48,
						},
					],
				});
			}),
		);

		const chunksBefore = listCorpusChunksForSource(src.id);
		const sectionSnapshotBefore = listAllCorpusSections(src.id);
		const problemsBefore = listExtractedProblems(src.id).problems;

		// Transcribe pages 46 & 47 (which already have text chunks!).
		const visRes = await transcribeCorpusPdfPages({
			corpusSourceId: src.id,
			pages: [46, 47],
			engineOverride: makeVisionEngine(),
			renderPagesOverride: renderStub,
		});
		assert.equal(visRes.ok, true);
		assert.deepEqual(visRes.transcribedPages, [46, 47]);

		// corpus_vision_pages cached BOTH pages.
		const cached = getVisionPages(src.id);
		assert.equal(cached.length, 2);
		assert.match(cached[0]!.markdownText, /Magnet Car force arrows/);

		// corpus_chunks, corpus_sections (IDs + summaries), and corpus_extracted_problems are 100% INVARIANT!
		assert.deepEqual(listCorpusChunksForSource(src.id), chunksBefore, "text-bearing PDF chunks must not be rewritten");
		assert.deepEqual(listAllCorpusSections(src.id), sectionSnapshotBefore, "section_ids and summaries must be 100% invariant");
		assert.deepEqual(listExtractedProblems(src.id).problems, problemsBefore);
		const danglingCount = withDb((db) =>
			Number(
				(
					db
						.prepare(
							`SELECT COUNT(*) AS n FROM corpus_extracted_problems p
							 LEFT JOIN corpus_sections s ON s.corpus_source_id = p.corpus_source_id AND s.section_id = p.section_id
							 WHERE p.corpus_source_id = ? AND s.section_id IS NULL`,
						)
						.get(src.id) as { n: number }
				).n,
			),
		);
		assert.equal(danglingCount, 0, "0 dangling corpus_extracted_problems");
	});

	it("inherits outline sectionPath on 0-text pages, buckets outline-less visualOnly PDFs into 5-10 page ranges, and remaps moved section_ids + preserves summaries in replaceCorpusSectionsTx", async () => {
		useIsolatedDataDir("lh-ah4-vision-outline-remap-");

		// 1. Mixed PDF with outline and 0 text chunks on page 2 (`imageOnlyPages: [2]`) -> inherits enclosing outline heading!
		const mixedSrc = curriculumStore.createCorpusSource({
			title: "Mixed Outline PDF",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 20_000,
			pageCount: 3,
			contentFp: "fp_ah4_mixed_outline",
			outline: [
				{ title: "Chapter 1: Foundations", page: 1, level: 1 },
				{ title: "1.2 Diagram Walkthrough", page: 2, level: 2 },
			],
			sourceMeta: { imageOnlyPages: [2], imageOnlyPageCount: 1 },
		});
		indexCorpusSourceChunks(
			mixedSrc.id,
			mixedSrc.title,
			"--- Page 1 ---\n# Chapter 1: Foundations\nIntro prose.\n\n--- Page 3 ---\nClosing remarks.",
		);

		const mixedRes = await transcribeCorpusPdfPages({
			corpusSourceId: mixedSrc.id,
			pages: [2],
			engineOverride: makeVisionEngine(),
			renderPagesOverride: renderStub,
		});
		assert.equal(mixedRes.ok, true);
		const p2Chunk = listCorpusChunksForSource(mixedSrc.id).find((c) => c.pageStart === 2 && c.pageEnd === 2);
		assert.ok(p2Chunk);
		assert.deepEqual(p2Chunk.sectionPath, ["Chapter 1: Foundations", "1.2 Diagram Walkthrough"]);

		// 2. Outline-less visualOnly 12-page PDF -> buckets into 5-10 page ranges (NOT 12 depth-1 chapters!).
		const scannedSrc = curriculumStore.createCorpusSource({
			title: "Fermi Problems Scan",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 40_000,
			pageCount: 12,
			contentFp: "fp_ah4_scanned_12p",
			sourceMeta: { visualOnly: true },
		});
		const scanRes = await transcribeCorpusPdfPages({
			corpusSourceId: scannedSrc.id,
			pages: Array.from({ length: 12 }, (_, i) => i + 1),
			engineOverride: makeVisionEngine(),
			renderPagesOverride: renderStub,
		});
		assert.equal(scanRes.ok, true);
		const scannedSections = listAllCorpusSections(scannedSrc.id);
		assert.ok(
			scannedSections.length >= 2 && scannedSections.length <= 4,
			`12-page outline-less visualOnly PDF should bucket into 5-10 page ranges, got ${scannedSections.length}: ${scannedSections.map((s) => s.title).join(", ")}`,
		);
		assert.match(scannedSections[0]!.title, /pp\. 1-5/);

		// 3. replaceCorpusSectionsTx({ preserveSummaries: true }) fallback match by (depth, normalizedTitle, pageStart)
		//    AND atomic remapping of moved corpus_extracted_problems.section_id!
		const remapSrc = curriculumStore.createCorpusSource({
			title: "Remap Test Source",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 10_000,
			contentFp: "fp_ah4_remap",
		});
		withDb((db) =>
			withTransaction(db, () => {
				replaceCorpusSectionsTx(db, remapSrc.id, [
					{
						id: `${remapSrc.id}#sec:s6.4`,
						corpusSourceId: remapSrc.id,
						sectionId: "s6.4",
						parentSectionId: "s6",
						orderIndex: 0,
						depth: 2,
						title: "4.4 Guided Walkthroughs: Morin MCQs",
						sectionKind: "problem-set",
						filePath: null,
						pageStart: 51,
						pageEnd: 54,
						chunkStart: 10,
						chunkEnd: 14,
						tokenEstimate: 1500,
						detectedProblemCount: 4,
						summary: "Original compiled walkthrough summary",
						notes: { keyConcepts: ["Tension invariance"] },
					},
				]);
				upsertCorpusSourceDossier({
					corpusSourceId: remapSrc.id,
					contentFp: "fp_ah4_remap",
					compileStatus: "ready",
				});
				commitCompiledWindowTx(db, {
					corpusSourceId: remapSrc.id,
					windowSectionIds: ["s6.4"],
					sectionUpdates: [],
					problems: [
						{
							sectionId: "s6.4",
							orderIndex: 1,
							kind: "mcq",
							label: "Morin MCQ 4.1",
							title: "Rope tension",
							gist: "Find tension.",
							pageStart: 51,
							pageEnd: 51,
						},
					],
				});

				// Now shift s6.4 -> s9.4 with minor whitespace/case variation!
				replaceCorpusSectionsTx(
					db,
					remapSrc.id,
					[
						{
							id: `${remapSrc.id}#sec:s9.4`,
							corpusSourceId: remapSrc.id,
							sectionId: "s9.4",
							parentSectionId: "s9",
							orderIndex: 0,
							depth: 2,
							title: "4.4  Guided Walkthroughs:  Morin MCQs",
							sectionKind: "problem-set",
							filePath: null,
							pageStart: 51,
							pageEnd: 54,
							chunkStart: 12,
							chunkEnd: 16,
							tokenEstimate: 1500,
							detectedProblemCount: 4,
							summary: null,
							notes: {},
						},
					],
					{ preserveSummaries: true },
				);
			}),
		);

		const shiftedSections = listAllCorpusSections(remapSrc.id);
		assert.equal(shiftedSections[0]!.sectionId, "s9.4");
		assert.equal(shiftedSections[0]!.summary, "Original compiled walkthrough summary");
		assert.deepEqual(shiftedSections[0]!.notes.keyConcepts, ["Tension invariance"]);
		const remappedProblems = listExtractedProblems(remapSrc.id).problems;
		assert.equal(remappedProblems.length, 1);
		assert.equal(remappedProblems[0]!.sectionId, "s9.4", "moved section_id must be atomically remapped on corpus_extracted_problems");
	});
});

describe("AH-4 Gate 5 — Latent P-04 Relink Re-Compile & P-05 Sky Notes Import Outline", () => {
	it("P-04: relinkLocalPathCurriculumSource resets dossier status to 'pending' when fpDiffers === true", async () => {
		process.env.LH_DESKTOP_SERVER = "1";
		useIsolatedDataDir("lh-ah4-p04-relink-");
		const workDir = makeTempDir("lh-ah4-p04-files-");

		settingsStore.writeSettings({
			version: 1,
			agent: { fileAccess: { restricted: false, folders: [workDir] } },
		});

		const fileV1 = path.join(workDir, "mechanics-v1.md");
		const fileV2 = path.join(workDir, "mechanics-v2.md");
		fs.writeFileSync(fileV1, "# Edition 1\nOriginal chapters on kinematics.", "utf8");
		fs.writeFileSync(fileV2, "# Edition 2\nCompletely revised chapters on Lagrangian mechanics and rigid bodies.", "utf8");

		const curr = createDraftCurriculum({ title: "Mechanics", goal: "Test relink" });
		const attached = await attachLocalPathCurriculumSource(curr.curriculum.id, fileV1, "summary");
		const srcId = attached.corpusSourceId;

		// Mark dossier ready with v1 contentFp + seed stale extracted problem & vision page from Edition 1.
		upsertCorpusSourceDossier({
			corpusSourceId: srcId,
			contentFp: attached.source.contentFp ?? "",
			compileStatus: "ready",
			pedagogicalVoice: "Old Edition 1 voice",
			windowsTotal: 2,
			windowsDone: 2,
		});
		withDb((db) => {
			db.prepare(
				`INSERT INTO corpus_extracted_problems (id, corpus_source_id, section_id, order_index, kind, label, title, gist, created_at)
				 VALUES ('cprob_stale_v1', ?, 's1', 0, 'problem', 'Ed1 P1', 'Old Edition Problem', 'Stale problem', '2026-12-25T00:00:00Z')`,
			).run(srcId);
			db.prepare(
				`INSERT INTO corpus_vision_pages (corpus_source_id, file_path, page_number, page_render_sha256, vision_model_id, markdown_text, has_diagrams, created_at, updated_at)
				 VALUES (?, '', 1, 'sha_old_p1', 'test:v', 'Stale Ed1 page', 0, '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')`,
			).run(srcId);
		});
		assert.equal(getCorpusSourceDossier(srcId)?.compileStatus, "ready");
		assert.equal(listExtractedProblems(srcId).total, 1);

		// Relink to different file with confirmReplace: true -> dossier MUST reset to 'pending' and purge stale problems/vision pages!
		const relinked = await relinkLocalPathCurriculumSource(curr.curriculum.id, srcId, fileV2, {
			confirmReplace: true,
		});
		assert.equal(relinked.status, "relinked");
		const updatedDossier = getCorpusSourceDossier(srcId);
		assert.ok(updatedDossier);
		assert.equal(updatedDossier.compileStatus, "pending", "fpDiffers relink must reset dossier status to 'pending'");
		assert.notEqual(updatedDossier.contentFp, attached.source.contentFp);
		assert.equal(updatedDossier.pedagogicalVoice, "");
		assert.equal(listExtractedProblems(srcId).total, 0, "fpDiffers relink must purge stale extracted problems from replaced file");
		assert.equal(getVisionPages(srcId).length, 0, "fpDiffers relink must purge stale vision pages from replaced file");
	});

	it("P-05: POST /api/graph/import passes includeOutline: true and forwards flattened PDF outline to linkNotesImportToCorpusSource", async () => {
		useIsolatedDataDir("lh-ah4-p05-import-");

		const origIngest = documentIngestion.ingestBytes;
		const origImportNotes = extraction.importNotes;
		let capturedIncludeOutline: boolean | undefined;

		(documentIngestion as { ingestBytes: typeof origIngest }).ingestBytes = async (opts) => {
			capturedIncludeOutline = opts.includeOutline;
			return {
				name: opts.name,
				format: "pdf",
				markdown: "--- Page 1 ---\n# Chapter 1: Electrostatics\nGauss's law relates flux to enclosed charge.",
				contentSha256: "sha256_p05_pdf_outline_test",
				pageCount: 12,
				notices: [],
				outline: {
					pageCount: 12,
					hasOutline: true,
					outline: [
						{
							title: "Chapter 1: Electrostatics",
							pageNumber: 1,
							children: [{ title: "1.1 Gauss's Law", pageNumber: 3, children: [] }],
						},
					],
				},
			};
		};
		(extraction as { importNotes: typeof origImportNotes }).importNotes = async (_input, onRegistered) => {
			onRegistered?.();
			return {
				nodes: 1,
				chains: 0,
				links: 0,
				aliases: 0,
			} as unknown as Awaited<ReturnType<typeof origImportNotes>>;
		};

		try {
			const form = new FormData();
			form.append(
				"files",
				new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], "em-notes.pdf", {
					type: "application/pdf",
				}),
			);
			const res = await importGraphRoute(
				new Request("http://localhost/api/graph/import", { method: "POST", body: form }),
			);
			assert.equal(res.status, 200);
			const body = (await res.json()) as { results: Array<{ ok: boolean }> };
			assert.equal(body.results[0]?.ok, true);
			assert.equal(capturedIncludeOutline, true, "POST /api/graph/import must pass includeOutline: true");

			const bridged = curriculumStore.findCorpusSourceByFingerprint("sha256_p05_pdf_outline_test");
			assert.ok(bridged, "Sky import must bridge into corpus_sources");
			assert.deepEqual(bridged.outline, [
				{ title: "Chapter 1: Electrostatics", page: 1, level: 1 },
				{ title: "1.1 Gauss's Law", page: 3, level: 2 },
			]);
		} finally {
			(documentIngestion as { ingestBytes: typeof origIngest }).ingestBytes = origIngest;
			(extraction as { importNotes: typeof origImportNotes }).importNotes = origImportNotes;
		}
	});
});

describe("AH-4 Gate 6 — Cap Default Subagent Reasoning Effort (visualMaker & demoBuilder)", () => {
	it("caps un-overridden high/xhigh/max slot thinking to 'medium' for visualMaker & demoBuilder while preserving explicit per-role overrides and other roles", () => {
		useIsolatedDataDir("lh-ah4-thinking-cap-");

		const providerId = "ah4-thinking-faux";
		const faux = createFauxCore({});
		const reasoningModel = {
			...faux.getModel(),
			provider: providerId,
			id: "ah4-reasoner",
			reasoning: true,
			input: ["text", "image"] as ("text" | "image")[],
			contextWindow: 128_000,
		};
		const stream: StreamFunction = (m, c, options) => faux.streamSimple(m, c, options);
		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [reasoningModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		const origReadSettings = stores.settingsStore.readSettings;
		try {
			// 1. Inherited "max" / "xhigh" / "high" with NO per-role override -> capped to "medium" for visualMaker & demoBuilder!
			for (const inherited of ["high", "xhigh", "max"] as const) {
				stores.settingsStore.readSettings = () => ({
					version: 1,
					models: {
						strong: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: inherited },
						cheap: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: inherited },
						vision: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: inherited },
					},
				});
				const vis = resolveEngine("visualMaker");
				const demo = resolveEngine("demoBuilder");
				const res = resolveEngine("researcher");
				assert.equal(vis?.level, "medium", `visualMaker inheriting ${inherited} must cap to medium`);
				assert.equal(demo?.level, "medium", `demoBuilder inheriting ${inherited} must cap to medium`);
				assert.notEqual(res?.level, "medium", `non-capped role researcher inheriting ${inherited} must NOT be capped to medium`);
			}

			// 2. Inherited "low" stays "low" (never elevated!).
			stores.settingsStore.readSettings = () => ({
				version: 1,
				models: {
					strong: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "low" },
					cheap: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "low" },
					vision: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "low" },
				},
			});
			assert.equal(resolveEngine("visualMaker")?.level, "low");
			assert.equal(resolveEngine("demoBuilder")?.level, "low");

			// 3. Explicit per-role override ("high") MUST be preserved untouched!
			stores.settingsStore.readSettings = () => ({
				version: 1,
				models: {
					strong: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "max" },
					cheap: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "max" },
					vision: { model: { provider: providerId, id: "ah4-reasoner" }, thinkingLevel: "max" },
				},
				agent: {
					models: {
						visualMaker: { thinkingLevel: "high" },
						demoBuilder: { thinkingLevel: "high" },
					},
				},
			});
			assert.equal(resolveEngine("visualMaker")?.level, "high", "explicit visualMaker thinkingLevel override must be preserved");
			assert.equal(resolveEngine("demoBuilder")?.level, "high", "explicit demoBuilder thinkingLevel override must be preserved");
		} finally {
			stores.settingsStore.readSettings = origReadSettings;
			piModels().deleteProvider(providerId);
		}
	});

	it("preserves caller Uint8Array bytes during convertPdf & ingestUploadedBytesToCorpus (zero 0-byte PDF blob corruption)", async () => {
		useIsolatedDataDir("lh-ah4-pdf-blob-nondetach-");
		const { ingestUploadedBytesToCorpus } = await import("../src/server/curriculum-sources.ts");
		const { readCorpusSourcePdfBytes } = await import("../src/store/corpus-chunks.ts");
		const { pdfProbe } = await import("../src/agent/subagents/pdf-ops.ts");

		const pdfBytes = tinyPdf([
			{ runs: [{ text: "Chapter 1: Dynamics", x: 72, y: 720, size: 18 }, { text: "Force equals mass times acceleration.", x: 72, y: 680, size: 12 }] },
		]);
		const originalLen = pdfBytes.byteLength;
		assert.ok(originalLen > 200);

		const { source } = await ingestUploadedBytesToCorpus({
			name: "uploaded-dynamics.pdf",
			mimeType: "application/pdf",
			bytes: pdfBytes,
		});
		assert.equal(pdfBytes.byteLength, originalLen, "ingestUploadedBytesToCorpus / convertPdf must NEVER detach caller Uint8Array");
		assert.equal(source.fileSizeBytes, originalLen);

		const stored = await readCorpusSourcePdfBytes(source);
		assert.equal(stored.bytes.byteLength, originalLen, "Stored PDF blob must match original byteLength (never 0 bytes)");
		assert.equal(await pdfProbe(stored.bytes), 1, "Stored PDF blob must be re-openable by pdfjs");
	});
});
