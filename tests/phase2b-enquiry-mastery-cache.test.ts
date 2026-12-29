/**
 * Phase 2B — Global Enquiry Fairness & Curricula FTS5 (Track 2),
 * Airtight Mastery Handovers & Living Sky (Track 3), and
 * Study-Cadence KV-Cache Economics & Surgical Prompt Alignment (Track 4).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { LhMessage } from "../src/core/native-messages.ts";
import type { PlanTree } from "../src/core/contracts/plan.ts";

// Isolate LH_DATA_DIR before importing config/stores so tests never touch repo data/.
const isolatedRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-phase2b-suite-")));
const prevDataDirEnv = process.env.LH_DATA_DIR;
const prevPiCacheRetention = process.env.PI_CACHE_RETENTION;
process.env.LH_DATA_DIR = isolatedRoot;

const { PATHS, SETTINGS_FILE } = await import("../config.ts");
const { closeWorkbenchDb, CURRENT_DB_SCHEMA_VERSION, withDb } = await import("../src/store/sqlite/db.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { curriculumStore } = await import("../src/store/curricula.ts");
const { vectorStore } = await import("../src/store/vectors.ts");
const { indexCorpusSourceChunks } = await import("../src/store/corpus-chunks.ts");
const { searchCurriculaFts } = await import("../src/store/curricula-fts.ts");
const { getSkyEvidenceSummaries } = await import("../src/store/sky-evidence.ts");
const { settingsStore } = await import("../src/store/settings.ts");
const { createEnquiryService } = await import("../src/server/enquiry.ts");
const { createDraftCurriculum, proposeDraftStructure, activateDraftCurriculum, startUnitSession } = await import(
	"../src/server/curricula.ts"
);
const { syncCurriculumFromTurnEvent } = await import("../src/server/curriculum-sync.ts");
const { createSessionEvidenceContext, foregroundStrongRetention } = await import("../src/server/turn-dispatch.ts");
const { createSessionEvidenceTool } = await import("../src/agent/tools/session-evidence.ts");
const { createPracticeGate, problemTool, concludeTool, practiceTools } = await import("../src/agent/tools/practice.ts");
const { planTools } = await import("../src/agent/tools/plan.ts");
const { createLessonTools } = await import("../src/agent/tools.ts");
const { buildExtractionPedagogyNote } = await import("../src/agent/subagents/extraction-stages.ts");
const { evaluatePlanCompletion } = await import("../src/core/contracts/plan.ts");
const { extractSessionInvariants, serializeForSummary } = await import("../src/core/compaction.ts");

beforeEach(() => {
	fs.rmSync(SETTINGS_FILE, { force: true });
	delete process.env.PI_CACHE_RETENTION;
});

after(() => {
	closeWorkbenchDb(isolatedRoot);
	if (prevDataDirEnv === undefined) delete process.env.LH_DATA_DIR;
	else process.env.LH_DATA_DIR = prevDataDirEnv;
	if (prevPiCacheRetention === undefined) delete process.env.PI_CACHE_RETENTION;
	else process.env.PI_CACHE_RETENTION = prevPiCacheRetention;
	fs.rmSync(isolatedRoot, { recursive: true, force: true });
});

async function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-p2b-"));
	const prev = PATHS.data;
	(PATHS as { data: string }).data = dir;
	try {
		return await fn(dir);
	} finally {
		closeWorkbenchDb(dir);
		(PATHS as { data: string }).data = prev;
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

describe("Phase 2B Track 2 — Global Enquiry Fairness, Curricula FTS5, Material Target & Side-Note Evidence", () => {
	it("stems curricula_fts (v8), prevents Sky hybrid scores from starving Curricula in All mode, indexes Materials, and searches Side Notes in session_evidence", async () => {
		await withTempDir(async (dir) => {
			withDb((db) => {
				const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
				assert.equal(ver, CURRENT_DB_SCHEMA_VERSION);
				assert.equal(ver, 13);
			}, dir);

			// Create a curriculum with plural "Eigenvalues" and verify singular "eigenvalue" stems cleanly via curricula_fts!
			const draft = createDraftCurriculum({ title: "Spectral Linear Algebra", goal: "Master eigenvalues and eigenvectors" });
			proposeDraftStructure(draft.curriculum.id, {
				title: "Spectral Linear Algebra",
				goal: "Master eigenvalues and eigenvectors",
				units: [
					{
						slug: "eigenvalues-intro",
						title: "Eigenvalues & Characteristic Polynomials",
						summary: "Compute eigenvalues from det(A - lambda I) = 0.",
						objectives: ["Compute eigenvalues for 2x2 matrices", "Interpret eigenvectors geometrically"],
					},
				],
			});
			const active = activateDraftCurriculum(draft.curriculum.id);

			const stemmedHits = searchCurriculaFts("eigenvalue");
			assert.ok(stemmedHits.length >= 2, "Porter FTS5 stems 'eigenvalue' to match 'eigenvalues'");

			// Attach an indexed study material mentioning eigenvalues.
			const mat = curriculumStore.createCorpusSource({
				title: "Axler Ch 5",
				format: "markdown",
				storageKind: "blob",
				fileSizeBytes: 512,
				extractedMarkdown: "# Eigenvalues and Invariant Subspaces\n\nAn eigenvalue scales an invariant vector.",
			});
			curriculumStore.attachSource(active.curriculum.id, mat.id, "summary");
			indexCorpusSourceChunks(mat.id, mat.title, mat.extractedMarkdown);

			// Flood Sky with 20 dual-list (lexical + semantic) hybrid hits so naive global RRF would starve Curricula!
			const floodChat = chatStore.createChat("Eigenvalue Lecture");
			chatStore.saveMessages(floodChat.id, [
				{
					id: "m_eig_1",
					role: "user",
					content: [{ type: "text", text: "Discuss eigenvalue multiplicity." }],
					timestamp: 1000,
				} as unknown as LhMessage,
			]);
			chatStore.updateSideChats(floodChat.id, () => [
				{
					id: "st_eig",
					open: true,
					createdAt: "2026-01-01T00:00:00.000Z",
					anchor: { messageId: "m_eig_1", partId: "m_eig_1-t0", blockIndex: 0, blockText: "multiplicity" },
					messages: [
						{
							id: "sm_eig_1",
							role: "user",
							text: "Wait: does algebraic multiplicity always exceed geometric multiplicity for an eigenvalue?",
							at: "2026-01-01T00:00:05.000Z",
						},
					],
				},
			]);

			for (let i = 0; i < 20; i++) {
				const nid = `n_eig_${String(i).padStart(2, "0")}`;
				graphStore.appendNode({
					id: nid,
					name: `Eigenvalue Fact ${i}`,
					statement: `An eigenvalue property #${i} in finite-dimensional vector spaces.`,
					aliases: [],
					createdAt: `2026-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
					provenance: [{ chatId: floodChat.id, messageId: "m_eig_1" }],
				});
				vectorStore.upsertEntityVectors("sky_node", nid, null, "mock:embed", [
					{ chunkIndex: 0, contentSha256: `sha_${i}`, vector: [1, 0, 0, 0] },
				]);
			}

			const svc = createEnquiryService({
				embedQuery: async () => ({
					modelId: "mock:embed",
					dims: 4,
					vector: new Float32Array([1, 0, 0, 0]),
				}),
			});

			const allRes = await svc.enquire({
				query: "eigenvalue",
				targets: ["curriculum", "material", "sky", "chat", "side_note"],
				limit: 15,
			});

			assert.ok(allRes.hits.some((h) => h.target === "curriculum"), "Curricula must NEVER be starved in All mode");
			assert.ok(allRes.hits.some((h) => h.target === "material"), "Attached Materials appear in Global Enquiry");
			assert.ok(allRes.hits.some((h) => h.target === "sky"), "Sky hits present");
			assert.ok(allRes.hits.some((h) => h.target === "chat"), "Chat hits present");
			assert.ok(allRes.hits.some((h) => h.target === "side_note"), "Side Note hits present");
			assert.ok((allRes.totalCountsByTarget?.sky ?? 0) >= 20, "totalCountsByTarget reports pre-slice counts");
			assert.ok((allRes.totalCountsByTarget?.curriculum ?? 0) >= 2);

			// session_evidence now finds side-question notes via enquiryService!
			const seTool = createSessionEvidenceTool(createSessionEvidenceContext());
			const seRes = await seTool.execute("tc_se_side", {
				action: "search",
				query: "algebraic geometric multiplicity",
				scope: "all",
			});
			const seText = (seRes.content[0] as { text: string }).text;
			assert.match(seText, /side_note/i);
			assert.match(seText, /multiplicity/i);
		});
	});
});

describe("Phase 2B Track 3 — Airtight Mastery Handovers, Live Inspect, Living Sky & Sketch Compaction", () => {
	it("validates objectiveIds on problem/conclude/plan_init, closes the 2-solve untagged rubber-stamp loophole, and mounts read-only curriculum_inspect", async () => {
		await withTempDir(async () => {
			const draft = createDraftCurriculum({ title: "Real Analysis", goal: "Master epsilon-delta proofs" });
			proposeDraftStructure(draft.curriculum.id, {
				title: "Real Analysis",
				goal: "Master epsilon-delta proofs",
				units: [
					{
						slug: "limits",
						title: "Epsilon-Delta Limits",
						objectives: [
							"State epsilon-delta definition",
							"Prove linear limit via delta choice",
							"Prove quadratic limit with delta cap",
							"Disprove limit using two sequences",
							"Combine limits via triangle inequality",
						],
					},
				],
			});
			const active = activateDraftCurriculum(draft.curriculum.id);
			const unit = active.units[0]!;
			const validObjId = unit.objectives[0]!.id;

			// 1. Validate objectiveIds on problem & conclude tools
			const practiceChat = chatStore.createChat("Limits Practice", "practice");
			curriculumStore.linkUnitSession({
				curriculumId: active.curriculum.id,
				unitId: unit.id,
				chatId: practiceChat.id,
				role: "practice",
			});
			const gate = createPracticeGate({ chatId: practiceChat.id, chatStore });
			const unitObjectives = () => curriculumStore.getUnit(active.curriculum.id, unit.id)?.objectives ?? [];
			const pTool = problemTool(gate, undefined, unitObjectives);
			const cTool = concludeTool(gate, { unitObjectives });

			const badPose = await pTool.execute("tc_bad_p", {
				statement: "Prove lim x->2 (3x) = 6.",
				mode: "recall",
				modelSolution: "Take delta = eps/3.",
				objectiveIds: ["obj_typo_999"],
			});
			assert.equal((badPose as { isError?: boolean }).isError, true, "Invalid objectiveId on problem must be rejected");
			assert.equal(gate.problemActive, false);

			const goodPose = await pTool.execute("tc_good_p", {
				statement: "Prove lim x->2 (3x) = 6.",
				mode: "recall",
				modelSolution: "Take delta = eps/3.",
				objectiveIds: [validObjId],
			});
			assert.equal((goodPose as { isError?: boolean }).isError, undefined);

			const badConclude = await cTool.execute("tc_bad_c", {
				outcome: "solved",
				verdict: "Clean.",
				rung: null,
				missClass: null,
				retest: false,
				objectiveIds: ["obj_fake_1"],
			});
			assert.equal((badConclude as { isError?: boolean }).isError, true, "Invalid objectiveId on conclude must be rejected");
			assert.equal(gate.problemActive, true);

			// 2. Untagged 2-solve rubber-stamp loophole is CLOSED on 5-objective units!
			const makeUntaggedSolve = (idx: number): LhMessage[] => [
				{
					id: `ap_${idx}`,
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: `tc_up_${idx}`,
							name: "conclude",
							arguments: { outcome: "solved", verdict: "Good", rung: "R0", missClass: null, retest: false },
						},
					],
					stopReason: "stop",
					timestamp: 1000 + idx * 100,
				} as unknown as LhMessage,
				{
					id: `tr_${idx}`,
					role: "toolResult",
					toolCallId: `tc_up_${idx}`,
					toolName: "conclude",
					content: [{ type: "text", text: "ok" }],
					isError: false,
					timestamp: 1050 + idx * 100,
				} as unknown as LhMessage,
			];
			const twoUntagged = [...makeUntaggedSolve(1), ...makeUntaggedSolve(2)];
			chatStore.saveMessages(practiceChat.id, twoUntagged);
			syncCurriculumFromTurnEvent({
				chatId: practiceChat.id,
				kind: "practice",
				record: chatStore.getChat(practiceChat.id)!,
				stamped: twoUntagged,
				isAborted: false,
			});
			assert.equal(
				curriculumStore.getUnit(active.curriculum.id, unit.id)!.status,
				"partial",
				"2 untagged solves on a 5-objective unit must stay 'partial', NEVER rubber-stamp to 'solid'",
			);

			// 3. plan_init validates nodeObjectives and curriculum_inspect mounts in Lesson & Practice
			const lessonChat = chatStore.createChat("Limits Lesson", "teach");
			const pTools = planTools({ chatId: lessonChat.id, chatStore, unitObjectives });
			const badPlan = await pTools.plan_init!.execute("tc_plan_bad", {
				mermaid: "graph TD\n  def[Definition]",
				nodeObjectives: { def: ["obj_nonexistent"] },
			});
			const badPlanDetails = badPlan.details as { ok?: boolean; error?: string };
			assert.equal(badPlanDetails.ok, false);
			assert.match(badPlanDetails.error ?? "", /obj_nonexistent/);

			const inspectCtx = { getSnapshot: () => curriculumStore.getCurriculumSnapshot(active.curriculum.id) };
			const pReg = practiceTools({ chatId: practiceChat.id, chatStore, curriculumInspect: inspectCtx });
			assert.ok("curriculum_inspect" in pReg, "curriculum_inspect mounted in curriculum Practice");
			const lReg = createLessonTools({
				chatId: lessonChat.id,
				chatStore,
				deliver: () => {},
				jobStore: {} as never,
				spawn: () => {},
				curriculumInspect: inspectCtx,
			});
			assert.ok("curriculum_inspect" in lReg, "curriculum_inspect mounted in curriculum Lesson");
		});
	});

	it("wires Lesson checks + nodeObjectives + untagged Curriculum Practice into unit diagnostics & Sky evidence, and guards failed ungraded explain sinks", async () => {
		await withTempDir(async () => {
			const draft = createDraftCurriculum({ title: "Linear Maps", goal: "Understand rank-nullity" });
			proposeDraftStructure(draft.curriculum.id, {
				title: "Linear Maps",
				goal: "Understand rank-nullity",
				units: [
					{
						slug: "rank-nullity",
						title: "Rank-Nullity",
						objectives: ["Compute kernel dimension", "Apply rank-nullity theorem"],
					},
				],
			});
			const active = activateDraftCurriculum(draft.curriculum.id);
			const unit = active.units[0]!;
			const [obj1] = unit.objectives;

			// Link a Sky star to this unit
			graphStore.appendNode({
				id: "n_rank_nullity",
				name: "Rank-Nullity Theorem",
				statement: "$\\dim(\\ker T) + \\dim(\\operatorname{im} T) = \\dim V$.",
				aliases: [],
				createdAt: new Date().toISOString(),
				provenance: [],
			});
			curriculumStore.updateUnitProgress(active.curriculum.id, unit.id, {
				skyNodeIds: ["n_rank_nullity"],
			});

			// Lesson sitting with nodeObjectives mapped to obj1 + failed explain check graded via record_explanation_grade
			const lesson = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "lesson" });
			const tree: PlanTree = {
				version: 1,
				nodes: [{ id: "kernel", title: "Kernel", objectiveIds: [obj1!.id] }],
				edges: [],
			};
			chatStore.saveTree(lesson.chat.id, tree);
			const lessonMsgs: LhMessage[] = [
				{
					id: "lm1",
					role: "assistant",
					content: [
						{ type: "toolCall", id: "ex_k", name: "explain", arguments: { type: "check", nodeId: "kernel", question: "What is ker(T)?" } },
					],
					stopReason: "toolUse",
					timestamp: 1000,
				} as unknown as LhMessage,
				{
					id: "lm2",
					role: "toolResult",
					toolCallId: "ex_k",
					toolName: "explain",
					content: [{ type: "text", text: "All vectors that map to 1" }],
					details: { text: "All vectors that map to 1" },
					isError: false,
					timestamp: 1100,
				} as unknown as LhMessage,
				{
					id: "lm3",
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: "rg_k",
							name: "record_explanation_grade",
							arguments: { toolCallId: "ex_k", passed: false, misconception: "Confused kernel (maps to 0) with fixed points (maps to 1)" },
						},
						{ type: "text", text: "Not quite — the kernel consists of vectors mapping to the zero vector." },
					],
					stopReason: "stop",
					timestamp: 1200,
				} as unknown as LhMessage,
			];
			chatStore.saveMessages(lesson.chat.id, lessonMsgs);
			syncCurriculumFromTurnEvent({
				chatId: lesson.chat.id,
				kind: "teach",
				record: chatStore.getChat(lesson.chat.id)!,
				stamped: lessonMsgs,
				isAborted: false,
			});

			const afterLesson = curriculumStore.getUnit(active.curriculum.id, unit.id)!;
			assert.equal(afterLesson.objectives[0]!.status, "gap", "Failed Lesson check marks mapped objective as gap");
			assert.ok(afterLesson.diagnosticState?.misconceptions?.some((m) => /Confused kernel/i.test(m)));

			// Sky evidence populated from Lesson check on Plane 2 (active checks NEVER inflate Plane 1 practice counts)!
			const skyAfterLesson = getSkyEvidenceSummaries(["n_rank_nullity"]).get("n_rank_nullity");
			assert.ok(
				skyAfterLesson && skyAfterLesson.lessonChecksMissed === 1 && skyAfterLesson.practiceCount === 0,
				"Lesson check miss flows into sky_node_evidence Plane 2 without inflating practiceCount",
			);

			// Even if teacher FORGOT record_explanation_grade, a corrective reply must NOT verify the explain sink!
			const ungradedFailedReply: LhMessage[] = [
				lessonMsgs[0]!,
				lessonMsgs[1]!,
				{
					id: "lm3_ungraded",
					role: "assistant",
					content: [{ type: "text", text: "Not quite — let's revisit what the kernel maps to." }],
					stopReason: "stop",
					timestamp: 1200,
				} as unknown as LhMessage,
			];
			assert.equal(evaluatePlanCompletion(tree, ungradedFailedReply).complete, false);

			// Untagged Curriculum Practice also flows into unit.skyNodeIds!
			const practice = startUnitSession({ curriculumId: active.curriculum.id, unitId: unit.id, role: "practice" });
			const pMsgs: LhMessage[] = [
				{
					id: "pm1",
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: "pc_1",
							name: "conclude",
							arguments: { outcome: "solved", verdict: "Clean rank-nullity proof", rung: null, missClass: null, retest: false },
						},
					],
					stopReason: "stop",
					timestamp: 2000,
				} as unknown as LhMessage,
				{
					id: "pm2",
					role: "toolResult",
					toolCallId: "pc_1",
					toolName: "conclude",
					content: [{ type: "text", text: "ok" }],
					isError: false,
					timestamp: 2100,
				} as unknown as LhMessage,
			];
			chatStore.saveMessages(practice.chat.id, pMsgs);
			syncCurriculumFromTurnEvent({
				chatId: practice.chat.id,
				kind: "practice",
				record: chatStore.getChat(practice.chat.id)!,
				stamped: pMsgs,
				isAborted: false,
			});
			const skyAfterPractice = getSkyEvidenceSummaries(["n_rank_nullity"]).get("n_rank_nullity");
			assert.ok(skyAfterPractice && skyAfterPractice.cleanSolves === 1, "Untagged Curriculum Practice populates unit.skyNodeIds");

			// buildExtractionPedagogyNote captures diagnostics & Sky refs beyond 10 header lines
			const note = buildExtractionPedagogyNote(lessonMsgs);
			assert.match(note, /Confused kernel/);
		});
	});

	it("preserves learner drawing-pad / sketch context in compaction summary and structured invariants", () => {
		const userWithSketch: LhMessage = {
			id: "u_sk",
			role: "user",
			content: [
				{ type: "text", text: "Here is my free-body diagram." },
				{ type: "image", data: "AAAA", mimeType: "image/png" },
			],
			timestamp: 100,
		} as unknown as LhMessage;
		const serialized = serializeForSummary([userWithSketch]);
		assert.match(serialized, /Learner sketch\/image #1 \(image\/png\)/);

		const inv = extractSessionInvariants([userWithSketch]);
		assert.ok(inv);
		assert.match(inv!, /Submitted visual sketches:/);
		assert.match(inv!, /free-body diagram/);
	});
});

describe("Phase 2B Track 4 — Study-Cadence Cache Retention & Surgical 5-Line Prompt Alignment", () => {
	it("defaults foreground strong cacheRetention to 'long' while honoring explicit settings and PI_CACHE_RETENTION", () => {
		const getRetention = foregroundStrongRetention();
		assert.equal(getRetention(), "long");

		process.env.PI_CACHE_RETENTION = "short";
		assert.equal(getRetention(), undefined, "PI_CACHE_RETENTION defers to Pi native env override");
		delete process.env.PI_CACHE_RETENTION;

		settingsStore.writeSettings({
			version: 1,
			models: { strong: { model: { provider: "anthropic", id: "claude-sonnet-4-6" }, cacheRetention: "short" } },
		});
		assert.equal(getRetention(), "short", "Explicit user setting overrides smart 'long' default");
	});

	it("pins the 5 surgical prompt alignments without altering pedagogical doctrine", () => {
		const root = path.join(import.meta.dirname, "..", "src", "agent", "prompts");
		assert.match(fs.readFileSync(path.join(root, "shared", "29-study-materials.md"), "utf8"), /read_material/);
		assert.match(fs.readFileSync(path.join(root, "teacher", "55-images.md"), "utf8"), /sourceId/);
		assert.match(
			fs.readFileSync(path.join(root, "curriculum-architect", "20-revision-doctrine.md"), "utf8"),
			/curriculum_inspect/,
		);
		assert.match(
			fs.readFileSync(path.join(root, "shared", "18-saved-session-evidence.md"), "utf8"),
			/side-question notes/i,
		);
		assert.match(fs.readFileSync(path.join(root, "shared", "17-learning-evidence.md"), "utf8"), /mastery:/);
	});
});
