/**
 * End-to-End SOTA Zero-Dilution Acceptance Suite (Waves 3–6).
 *
 * Empirically verifies:
 *  1. 300-page / 240k+ char textbook corpus chunking & FTS5 retrieval past the old 200k cliff.
 *  2. Synchronous `read_material(action='inspect_page')` on SQLite blob-backed PDFs (no local disk path).
 *  3. Chat document upload indexing into `corpus_chunks` + `chat_sources` (returning a compact stub).
 *  4. Objective-level mastery in `curriculum-sync.ts` (zero rubber-stamping of 5 objectives after 2 solves).
 *  5. `evaluatePlanCompletion` with `record_explanation_grade` + follow-up question guard.
 *  6. Your Sky living mastery evidence (`sky_node_evidence` + `graph_node_aliases` resolution in `sky_inspect`).
 *  7. Lossless compaction: image token estimation, `coding_question` grading preservation, structured invariants.
 *  8. Universal `session_evidence` Draft fallback, settled outcome FTS indexing, and `pending_question` DB accuracy.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder, withDb } from "../src/store/sqlite/db.ts";
import { storeBlobBytes } from "../src/store/sqlite/blobs.ts";
import {
	indexCorpusSourceChunks,
	searchCorpusChunksFts,
	readCorpusChunks,
	listChatSources,
} from "../src/store/corpus-chunks.ts";
import { recordSkyEvidenceBatch, getSkyEvidenceSummaries } from "../src/store/sky-evidence.ts";
import { computeChatMeta, extractPlainText } from "../src/store/sqlite/chat-codec.ts";
import { stores } from "../src/server/stores.ts";
import { createDraftCurriculum, proposeDraftStructure, activateDraftCurriculum } from "../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";
import { convertUploadedDocument } from "../src/server/attachment-documents.ts";
import { createCurriculumMaterialContext, createSessionEvidenceContext } from "../src/server/turn-dispatch.ts";
import { createReadMaterialTool } from "../src/agent/tools/curriculum-material.ts";
import { createSessionEvidenceTool } from "../src/agent/tools/session-evidence.ts";
import { skyTools } from "../src/agent/tools/graph.ts";
import { validateAuditVerdicts } from "../src/agent/subagents/extraction-stages.ts";
import { healStringifiedArrays } from "../src/agent/subagents/submit-agent.ts";
import { evaluatePlanCompletion, type PlanTree } from "../src/core/contracts/plan.ts";
import {
	estimateMessageTokens,
	extractSessionInvariants,
	serializeForSummary,
} from "../src/core/compaction.ts";
import { messageViewLines } from "../src/core/coverage.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
let tempDir: string;

function buildMinimalValidPdfBytes(): Uint8Array {
	const header = "%PDF-1.4\n";
	const objs = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
		"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
		"5 0 obj\n<< /Length 44 >>\nstream\nBT /F1 18 Tf 20 100 Td (Eigenvalue Eq) Tj ET\nendstream\nendobj\n",
	];
	let body = header;
	const offsets: number[] = [0];
	for (const obj of objs) {
		offsets.push(Buffer.byteLength(body, "ascii"));
		body += obj;
	}
	const xrefOffset = Buffer.byteLength(body, "ascii");
	body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i < offsets.length; i++) {
		body += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
	}
	body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return new Uint8Array(Buffer.from(body, "ascii"));
}

beforeEach(() => {
	tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sota-e2e-"));
	(PATHS as { data: string }).data = tempDir;
});

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	closeWorkbenchDbsUnder(tempDir);
	fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("Wave 3 — Unified Study Corpus (300pp textbook, blob PDF inspect_page, chat attachments)", () => {
	it("indexes >240k chars past the old 200k guillotine and retrieves Page 290 with exact citations", async () => {
		const draft = createDraftCurriculum({ title: "Linear Algebra Deep Dive", goal: "Master spectral theory" });
		const pages: string[] = [];
		for (let p = 1; p <= 300; p++) {
			const filler =
				p === 290
					? "### Singular Value Decomposition Theorem\nEvery real $m \\times n$ matrix $A$ factors as $A = U \\Sigma V^T$ where $U$ and $V$ are orthogonal and $\\Sigma$ carries non-negative singular values."
					: p === 291
						? "### Subsequent Exercises\n" + `Standard introductory prose paragraph for page ${p} covering matrix operations, vector spaces, and routine numerical exercises. `.repeat(7)
						: `Standard introductory prose paragraph for page ${p} covering matrix operations, vector spaces, and routine numerical exercises. `.repeat(7);
			pages.push(`--- Page ${p} ---\n${filler}`);
		}
		const fullMarkdown = pages.join("\n\n");
		assert.ok(fullMarkdown.length > 240_000, `Expected >240k chars, got ${fullMarkdown.length}`);

		const src = stores.curriculumStore.createCorpusSource({
			title: "Strang Linear Algebra",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: fullMarkdown.length,
			pageCount: 300,
			extractedMarkdown: fullMarkdown.slice(0, 200_000), // simulates bounded preview column
		});
		stores.curriculumStore.attachSource(draft.curriculum.id, src.id, "summary");
		const chunks = indexCorpusSourceChunks(src.id, src.title, fullMarkdown);
		assert.ok(chunks.length > 50, `Expected >50 chunks, got ${chunks.length}`);

		// FTS5 hits Page 290 even though it lies far beyond the 200k-char preview slice!
		const ftsHits = searchCorpusChunksFts("Singular Value Decomposition orthogonal", { sourceIds: [src.id] });
		assert.ok(ftsHits.length > 0, "Expected FTS hit on page 290");
		assert.equal(ftsHits[0]!.pageStart, 290);

		// read_material tool surfaces search + page-based read with [source:<id>#p290] citation
		const matCtx = createCurriculumMaterialContext(draft.curriculum.id);
		const tool = createReadMaterialTool(matCtx);
		const searchRes = await tool.execute("tc_search", { action: "search", query: "Singular Value Decomposition" });
		const searchText = (searchRes.content[0] as { text: string }).text;
		assert.match(searchText, new RegExp(`\\[source:${src.id}#p290(?:-291)?\\]`));

		const readRes = await tool.execute("tc_read", { action: "read", sourceId: src.id, pageStart: 290, pageEnd: 290 });
		const readText = (readRes.content[0] as { text: string }).text;
		assert.match(readText, /Singular Value Decomposition Theorem/);
		assert.match(readText, new RegExp(`\\[source:${src.id}#p290(?:-291)?\\]`));
	});

	it("renders a SQLite blob-backed PDF page visually via read_material(action='inspect_page')", async () => {
		const draft = createDraftCurriculum({ title: "Blob PDF Study", goal: "Inspect diagrams" });
		const pdfBytes = buildMinimalValidPdfBytes();
		const blobId = withDb((db, dataDir) => storeBlobBytes(db, dataDir, Buffer.from(pdfBytes), "application/pdf"));
		const src = stores.curriculumStore.createCorpusSource({
			title: "Browser Uploaded Lecture",
			format: "pdf",
			storageKind: "blob",
			blobId,
			fileSizeBytes: pdfBytes.byteLength,
			pageCount: 1,
		});
		stores.curriculumStore.attachSource(draft.curriculum.id, src.id, "summary");

		const tool = createReadMaterialTool(createCurriculumMaterialContext(draft.curriculum.id));
		const res = await tool.execute("tc_inspect", { action: "inspect_page", sourceId: src.id, page: 1, dpi: 100 });
		const imageBlock = res.content.find((b) => b.type === "image") as { type: "image"; data: string; mimeType: string } | undefined;
		assert.ok(imageBlock, "Expected rendered ImageContent block from blob-backed PDF");
		assert.ok(imageBlock.data.length > 100, "Expected non-empty base64 image data");
	});

	it("indexes large chat document uploads into corpus_chunks + chat_sources and returns a compact stub", async () => {
		const chat = stores.chatStore.createChat("Standalone Reading");
		const bigDoc = `# Quantum Mechanics Notes\n\n## Wavefunction Collapse\n` + "Schrodinger equation derivation and Hilbert space operators. ".repeat(200);
		const form = new FormData();
		form.append("file", new File([bigDoc], "qm-notes.md", { type: "text/markdown" }));
		form.append("chatId", chat.id);
		const req = new Request(`http://localhost/api/attachments/document?chatId=${chat.id}`, { method: "POST", body: form });

		const res = await convertUploadedDocument(req, new AbortController().signal);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.data.sourceId, "Expected indexed corpus sourceId");
		assert.ok((res.data.chunkCount ?? 0) >= 1, "Expected >=1 indexed chunk");
		assert.ok(res.data.text.length < 1_200, `Expected compact stub, got ${res.data.text.length} chars`);
		assert.match(res.data.text, /read_material/);
		assert.equal(listChatSources(chat.id).length, 1);

		const readChunksRes = readCorpusChunks(res.data.sourceId!, { chunkIndex: 0, span: 2 });
		assert.ok(readChunksRes.chunks.length >= 1);
	});
});

describe("Wave 4 — Objective-Level Mastery, Plan Completion & Lossless Compaction", () => {
	it("never rubber-stamps a 5-objective unit after 2 solves, and promotes to solid only when 5/5 are demonstrated", () => {
		const draft = createDraftCurriculum({ title: "Algorithms", goal: "Master dynamic programming" });
		const proposed = proposeDraftStructure(draft.curriculum.id, {
			title: "Algorithms",
			goal: "Master DP",
			units: [
				{
					slug: "dp-basics",
					title: "DP Foundations",
					objectives: [
						"Define optimal substructure",
						"Identify overlapping subproblems",
						"Formulate state transitions",
						"Choose base cases cleanly",
						"Analyze time and space complexity",
					],
				},
			],
		});
		assert.equal(proposed.ok, true);
		const active = activateDraftCurriculum(draft.curriculum.id);
		const unit = active.units[0]!;
		const [o1, o2, o3, o4, o5] = unit.objectives.map((o) => o.id);

		const practiceChat = stores.chatStore.createChat("DP Practice", "practice");
		stores.curriculumStore.linkUnitSession({
			curriculumId: active.curriculum.id,
			unitId: unit.id,
			chatId: practiceChat.id,
			role: "practice",
		});

		const makeConcludeTurn = (idx: number, opts: {
			objectiveIds: string[];
			outcome: string;
			rung: string | null;
			missClass: string | null;
			misconception?: string;
		}): LhMessage[] => [
			{
				id: `p_msg_${idx}`,
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: `p_tc_${idx}`,
						name: "problem",
						arguments: { title: `Problem ${idx}`, statement: "Solve.", mode: "recall", modelSolution: "Sol.", objectiveIds: opts.objectiveIds },
					},
				],
				stopReason: "toolUse",
				timestamp: 1000 + idx * 100,
			} as unknown as LhMessage,
			{
				id: `c_msg_${idx}`,
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: `c_tc_${idx}`,
						name: "conclude",
						arguments: {
							outcome: opts.outcome,
							verdict: `Verdict ${idx}`,
							rung: opts.rung,
							missClass: opts.missClass,
							retest: false,
							objectiveIds: opts.objectiveIds,
							...(opts.misconception ? { misconception: opts.misconception } : {}),
						},
					},
				],
				stopReason: "stop",
				timestamp: 1050 + idx * 100,
			} as unknown as LhMessage,
			{
				id: `cr_msg_${idx}`,
				role: "toolResult",
				toolCallId: `c_tc_${idx}`,
				toolName: "conclude",
				content: [{ type: "text", text: "ok" }],
				isError: false,
				timestamp: 1060 + idx * 100,
			} as unknown as LhMessage,
		];

		// 2 clean solves on o1 & o2 + 1 structural miss on o3 -> MUST be "partial", NOT "solid"!
		const msgs1 = [
			...makeConcludeTurn(1, { objectiveIds: [o1!], outcome: "solved", rung: null, missClass: null }),
			...makeConcludeTurn(2, { objectiveIds: [o2!], outcome: "solved", rung: "R0", missClass: null }),
			...makeConcludeTurn(3, {
				objectiveIds: [o3!],
				outcome: "surrendered",
				rung: "R3",
				missClass: "structural",
				misconception: "Confused recurrence index order",
			}),
		];
		stores.chatStore.saveMessages(practiceChat.id, msgs1);
		syncCurriculumFromTurnEvent({
			chatId: practiceChat.id,
			kind: "practice",
			stamped: msgs1,
			isAborted: false,
			record: stores.chatStore.getChat(practiceChat.id)!,
		});

		const afterTwo = stores.curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterTwo.status, "partial", "Must NOT rubber-stamp 5-objective unit after 2 solves");
		assert.equal(afterTwo.objectives.find((o) => o.id === o1)!.status, "demonstrated");
		assert.equal(afterTwo.objectives.find((o) => o.id === o2)!.status, "demonstrated");
		assert.equal(afterTwo.objectives.find((o) => o.id === o3)!.status, "gap");
		assert.equal(afterTwo.objectives.find((o) => o.id === o4)!.status, "unassessed");
		assert.ok(afterTwo.diagnosticState?.misconceptions?.includes("Confused recurrence index order"));

		// Now cleanly solve o3, o4, o5 -> MUST promote to "solid" with 5/5 demonstrated!
		const msgs2 = [
			...msgs1,
			...makeConcludeTurn(4, { objectiveIds: [o3!, o4!], outcome: "solved", rung: null, missClass: null }),
			...makeConcludeTurn(5, { objectiveIds: [o5!], outcome: "solved", rung: null, missClass: null }),
		];
		stores.chatStore.saveMessages(practiceChat.id, msgs2);
		syncCurriculumFromTurnEvent({
			chatId: practiceChat.id,
			kind: "practice",
			stamped: msgs2,
			isAborted: false,
			record: stores.chatStore.getChat(practiceChat.id)!,
		});

		const afterAll = stores.curriculumStore.getUnit(active.curriculum.id, unit.id)!;
		assert.equal(afterAll.status, "solid");
		assert.equal(afterAll.objectives.every((o) => o.status === "demonstrated"), true);
	});

	it("rejects failed explain sinks via record_explanation_grade and does not verify on follow-up ask_user_question", () => {
		const tree: PlanTree = { nodes: [{ id: "sink", title: "Sink Concept" }], edges: [], version: 1 };
		const explainCall: LhMessage = {
			id: "m1",
			role: "assistant",
			content: [{ type: "toolCall", id: "ex1", name: "explain", arguments: { nodeId: "sink", prompt: "Explain it." } }],
			stopReason: "toolUse",
			timestamp: 1,
		} as unknown as LhMessage;
		const explainAns: LhMessage = {
			id: "m2",
			role: "toolResult",
			toolCallId: "ex1",
			toolName: "explain",
			content: [{ type: "text", text: "not really sure" }],
			details: { text: "not really sure" },
			isError: false,
			timestamp: 2,
		} as unknown as LhMessage;

		// Follow-up ask_user_question must NOT mark the explain sink verified!
		const followUpAsk: LhMessage = {
			id: "m3",
			role: "assistant",
			content: [{ type: "toolCall", id: "ask1", name: "ask_user_question", arguments: { question: "Want a hint?" } }],
			stopReason: "toolUse",
			timestamp: 3,
		} as unknown as LhMessage;
		const askRes: LhMessage = {
			id: "m4",
			role: "toolResult",
			toolCallId: "ask1",
			toolName: "ask_user_question",
			content: [{ type: "text", text: "yes" }],
			isError: false,
			timestamp: 4,
		} as unknown as LhMessage;
		assert.equal(evaluatePlanCompletion(tree, [explainCall, explainAns, followUpAsk, askRes]).complete, false);

		// Explicit record_explanation_grade(passed: false) blocks verification even with prose reply!
		const failedGradeReply: LhMessage = {
			id: "m5",
			role: "assistant",
			content: [
				{ type: "toolCall", id: "rg1", name: "record_explanation_grade", arguments: { toolCallId: "ex1", passed: false, misconception: "Reversed polarity" } },
				{ type: "text", text: "Not quite — let's revisit polarity." },
			],
			stopReason: "stop",
			timestamp: 5,
		} as unknown as LhMessage;
		assert.equal(evaluatePlanCompletion(tree, [explainCall, explainAns, failedGradeReply]).complete, false);
	});

	it("preserves images in compaction token estimates, coding_question grading status, and structured invariants", () => {
		const thinkingWithSketch: LhMessage = {
			id: "pt1",
			role: "custom",
			customType: "practice-thinking",
			content: "My sketch",
			display: true,
			details: { images: [{ type: "image", mimeType: "image/png", data: "abc" }] },
			timestamp: 1,
		} as unknown as LhMessage;
		assert.ok(estimateMessageTokens(thinkingWithSketch) >= 1200, "Expected >=1200 tokens for attached Drawing Pad sketch");

		const codingResult: LhMessage = {
			id: "tr1",
			role: "toolResult",
			toolCallId: "cq1",
			toolName: "coding_question",
			content: [{ type: "text", text: `${"x".repeat(4000)}\n{"status":"passed"}` }],
			details: { answer: "x".repeat(4000), grading: { result: { status: "passed", summary: "3/3 tests passed" } } },
			isError: false,
			timestamp: 2,
		} as unknown as LhMessage;
		const serialized = serializeForSummary([thinkingWithSketch, codingResult]);
		assert.match(serialized, /\[1 attached image\(s\)\]/);
		assert.match(serialized, /3\/3 tests passed/);

		const inv = extractSessionInvariants([
			{
				id: "u1",
				role: "user",
				content: "Review [sky:node_eigen] and [source:src_book#p42]",
				timestamp: 3,
			} as unknown as LhMessage,
		]);
		assert.ok(inv);
		assert.match(inv!, /\[sky:node_eigen\]/);
		assert.match(inv!, /\[source:src_book#p42\]/);
	});
});

describe("Wave 5 & 6 — Your Sky Living Evidence, Auditor Validation, Universal session_evidence & Codec", () => {
	it("aggregates sky_node_evidence across merged aliases and surfaces mastery inside sky_inspect", async () => {
		const chat = stores.chatStore.createChat("Eigenvalue Practice", "practice");
		stores.graphStore.appendNode({
			id: "n_canon",
			name: "Eigenvalue Definition",
			statement: "$Av = \\lambda v$ for nonzero $v$.",
			aliases: [],
			createdAt: new Date().toISOString(),
			provenance: [{ chatId: chat.id, messageId: "m1" }],
		});
		stores.graphStore.recordNodeAlias?.("n_old_alias", "n_canon");

		recordSkyEvidenceBatch([
			{
				nodeId: "n_old_alias",
				chatId: chat.id,
				toolCallId: "c1",
				sourceKind: "practice_conclude",
				outcome: "surrendered",
				rung: "R3",
				missClass: "structural",
				misconception: "Forgot nonzero eigenvector requirement",
				createdAt: "2026-12-20T10:00:00.000Z",
			},
			{
				nodeId: "n_canon",
				chatId: chat.id,
				toolCallId: "c2",
				sourceKind: "practice_conclude",
				outcome: "solved",
				rung: null,
				missClass: null,
				createdAt: "2026-12-22T10:00:00.000Z",
			},
		]);

		const summaries = getSkyEvidenceSummaries(["n_canon"], (id) => stores.graphStore.resolveCanonicalNodeId?.(id) ?? id);
		const ev = summaries.get("n_canon")!;
		assert.equal(ev.practiceCount, 2);
		assert.equal(ev.cleanSolves, 1);
		assert.equal(ev.misses, 1);

		const tools = skyTools({
			chatStore: stores.chatStore,
			graphStore: stores.graphStore,
			getEvidenceSummaries: (ids) => getSkyEvidenceSummaries(ids, (id) => stores.graphStore.resolveCanonicalNodeId?.(id) ?? id),
		});
		const inspectRes = await tools.sky_inspect!.execute("tc1", { nodeIds: ["n_old_alias"] });
		const text = (inspectRes.content[0] as { text: string }).text;
		assert.match(text, /mastery: practiced 2× \(1 clean, 1 miss/);
	});

	it("validates Auditor verdicts, heals stringified links, and strips oversized tikz blocks from coverage", () => {
		assert.equal(
			validateAuditVerdicts({ links: [{ id: "p1", linkTo: "n_ghost" }] }, new Set(["p1"]), new Set(["n_real"])) !== null,
			true,
		);
		assert.equal(
			validateAuditVerdicts({ links: [{ id: "p1", linkTo: "n_real" }] }, new Set(["p1"]), new Set(["n_real"])),
			null,
		);
		const healed = healStringifiedArrays({ links: '[{"id":"p1","linkTo":"n_real"}]' }) as { links: unknown[] };
		assert.equal(Array.isArray(healed.links), true);

		const bigTikz = "```tikz\n" + "\\draw (0,0) -- (1,1);\n".repeat(40) + "```";
		const lines = messageViewLines(
			{ id: "m_tikz", role: "assistant", content: [{ type: "text", text: `Key theorem.\n${bigTikz}` }], timestamp: 1 } as unknown as LhMessage,
			"m_tikz",
		);
		assert.match(lines[0]!, /\[tikz diagram omitted\]/);
	});

	it("indexes settled conclude verdicts, detects pending coding_question in chat meta, and supports Draft session_evidence", async () => {
		const priorChat = stores.chatStore.createChat("Prior Optics Sitting", "practice");
		const concludeMsg: LhMessage = {
			id: "m_conclude",
			role: "assistant",
			content: [
				{
					type: "toolCall",
					id: "c_opt",
					name: "conclude",
					arguments: {
						outcome: "surrendered",
						verdict: "Snell law refractive index ratio was inverted",
						rung: "R2",
						missClass: "discrimination",
						retest: false,
						misconception: "Swapped n1 and n2",
					},
				},
			],
			stopReason: "stop",
			timestamp: 10,
		} as unknown as LhMessage;
		assert.match(extractPlainText(concludeMsg), /Snell law refractive index ratio/);
		stores.chatStore.saveMessages(priorChat.id, [concludeMsg]);

		// Draft curriculum has 0 linked sessions -> session_evidence must still find Prior Optics Sitting!
		const draft = createDraftCurriculum({ title: "Optics Path", goal: "Master wave optics" });
		const seTool = createSessionEvidenceTool(createSessionEvidenceContext(draft.curriculum.id));
		const seRes = await seTool.execute("tc_se", { action: "search", query: "Snell refractive" });
		assert.match((seRes.content[0] as { text: string }).text, /Prior Optics Sitting/);

		// computeChatMeta detects pending plugin questions too!
		const occurrence = {
			messageId: "m_pq",
			contentIndex: 0,
			toolCallId: "cq_open",
			toolName: "coding_question",
		};
		const pendingPluginMsg: LhMessage = {
			id: "m_pq",
			role: "assistant",
			content: [{ type: "toolCall", id: "cq_open", name: "coding_question", arguments: { question: "Write add(a,b)" } }],
			stopReason: "toolUse",
			timestamp: 20,
			lhQuestions: {
				"0": {
					protocolVersion: 2,
					questionId: "q1",
					pluginId: "coding-questions",
					typeId: "code",
					label: "Coding question",
					contractVersion: 1,
					variant: "teach",
					occurrence,
					showThinking: true,
					input: {
						question: "Write add",
						type: "check",
						nodeId: "n1",
						payload: { language: "python" },
					},
					questionSchema: {
						type: "object",
						properties: { language: { type: "string" } },
						required: ["language"],
						additionalProperties: false,
					},
					answerSchema: { type: "string" },
					requiresAnswerRefinement: false,
					requiresGrading: true,
				},
			},
		} as unknown as LhMessage;
		const meta = computeChatMeta([pendingPluginMsg]);
		assert.equal(meta.pendingQuestion, true);
	});
});
