import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import {
	CONCLUDE_ACK_TEXT,
	PRACTICE_CONCLUDE_TOOL,
	classifyToolPart,
	newUserMessage,
	translateToolActivity,
	type LhMessage,
} from "../src/core/index.ts";
import { createReadTool } from "../src/agent/tools/read.ts";
import {
	createReadMaterialTool,
	type CurriculumMaterialRecord,
} from "../src/agent/tools/curriculum-material.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { deleteChatSession } from "../src/server/chats.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
	startUnitSession,
} from "../src/server/curricula.ts";
import { syncCurriculumFromTurnEvent } from "../src/server/curriculum-sync.ts";

const ORIGINAL_DATA_DIR = PATHS.data;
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

afterEach(() => {
	(PATHS as { data: string }).data = ORIGINAL_DATA_DIR;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		closeWorkbenchDbsUnder(dir);
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

function makeAssistant(id: string, content: AssistantMessage["content"], timestamp: number): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		content,
		usage: {
			input: 10,
			output: 10,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	} as LhMessage;
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	timestamp: number,
): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: CONCLUDE_ACK_TEXT }],
		details: { ok: true },
		isError: false,
		timestamp,
	} as ToolResultMessage & { id: string };
}

describe("Wave 1 — read tool binary document guard (app-wide)", () => {
	it("rejects PDF, DOCX, EPUB, and NUL-byte binaries with actionable guidance while reading UTF-8 text normally", async () => {
		const dir = makeTempDir("lh-read-guard-");
		const pdfPath = path.join(dir, "chapter1.pdf");
		const docxPath = path.join(dir, "syllabus.docx");
		const epubPath = path.join(dir, "book.epub");
		const binPath = path.join(dir, "opaque.dat");
		const mdPath = path.join(dir, "notes.md");

		fs.writeFileSync(pdfPath, Buffer.from("%PDF-1.7\n%binary\x00stream"));
		fs.writeFileSync(docxPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]));
		fs.writeFileSync(epubPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, 0x00, 0x00]));
		fs.writeFileSync(binPath, Buffer.from([0x01, 0x02, 0x00, 0x03, 0x04]));
		fs.writeFileSync(mdPath, "# Parity\nEven and odd integers.\n", "utf8");

		const readTool = createReadTool();
		const call = (p: string) => readTool.execute("tc_read", { path: p }, new AbortController().signal);

		await assert.rejects(() => call(pdfPath), /Cannot read binary PDF.*pdf.*read_material/i);
		await assert.rejects(() => call(docxPath), /Cannot read binary DOCX.*read_material/i);
		await assert.rejects(() => call(epubPath), /Cannot read binary EPUB.*read_material/i);
		await assert.rejects(() => call(binPath), /Cannot read binary file/i);

		const ok = await call(mdPath);
		const text = ok.content.find((c) => c.type === "text")?.text ?? "";
		assert.match(text, /# Parity/);
		assert.match(text, /Even and odd integers\./);
	});
});

describe("Wave 1 — format-agnostic read_material tool & classroom classification", () => {
	const materials: CurriculumMaterialRecord[] = [
		{
			sourceId: "csrc_docx_1",
			title: "Russian Circles Ch 1",
			format: "docx",
			pageCount: null,
			outline: [
				{ title: "§1 Alternations", level: 2 },
				{ title: "§2 Partitioning into Pairs", level: 2 },
			],
			hasExtractedText: true,
			totalLines: 6,
			charCount: 180,
			localPath: null,
			extractedMarkdown: [
				"# Chapter 1: Parity",
				"An even number has even parity.",
				"## §1 Alternations",
				"Eleven gears are arranged in a circle.",
				"## §2 Partitioning into Pairs",
				"If a set splits into pairs, its size is even.",
			].join("\n"),
		},
		{
			sourceId: "csrc_huge_pdf",
			title: "Huge Textbook",
			format: "pdf",
			pageCount: 920,
			outline: [{ title: "Chapter 1", page: 1, level: 1 }],
			hasExtractedText: false,
			totalLines: 0,
			charCount: 0,
			localPath: "C:\\Books\\huge.pdf",
			extractedMarkdown: null,
		},
	];

	const tool = createReadMaterialTool({
		listMaterials: () => materials,
		getMaterial: (id) => materials.find((m) => m.sourceId === id) ?? null,
	});

	it("lists, searches, and slices extracted text across uploaded DOCX and outline-only PDFs", async () => {
		const sig = new AbortController().signal;

		const listed = await tool.execute("tc1", { action: "list" }, sig);
		const listDetails = listed.details as { materials: Array<{ sourceId: string }> };
		assert.equal(listDetails.materials.length, 2);

		const searched = await tool.execute("tc2", { action: "search", query: "Eleven gears" }, sig);
		const searchDetails = searched.details as { hits: Array<{ sourceId: string; lineNumber: number }> };
		assert.equal(searchDetails.hits.length, 1);
		assert.equal(searchDetails.hits[0]?.sourceId, "csrc_docx_1");
		assert.equal(searchDetails.hits[0]?.lineNumber, 4);

		const slice = await tool.execute(
			"tc3",
			{ action: "read", sourceId: "csrc_docx_1", offset: 3, limit: 2 },
			sig,
		);
		const sliceDetails = slice.details as { startLine: number; endLine: number; hasMore: boolean; text: string };
		assert.equal(sliceDetails.startLine, 3);
		assert.equal(sliceDetails.endLine, 4);
		assert.equal(sliceDetails.hasMore, true);
		assert.match(sliceDetails.text, /Eleven gears/);
		assert.match(sliceDetails.text, /offset=5/);

		const huge = await tool.execute("tc4", { action: "read", sourceId: "csrc_huge_pdf" }, sig);
		const hugeDetails = huge.details as { text: string };
		assert.match(hugeDetails.text, /pdf.*csrc_huge_pdf/i);
	});

	it("classifies curriculum lookup and landmark tools cleanly with zero raw JSON leaks", () => {
		assert.equal(classifyToolPart("session_evidence", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("read_material", "output-available"), "activity-rail");
		assert.equal(classifyToolPart("curriculum_propose_draft", "input-streaming"), "activity-rail");
		assert.equal(classifyToolPart("curriculum_propose_draft", "output-available"), "inline-card");
		assert.equal(classifyToolPart("curriculum_patch", "output-available"), "inline-card");
		assert.equal(classifyToolPart("skip_challenge_passed", "output-available"), "inline-card");

		const phrase = translateToolActivity("read_material", { action: "search", query: "gears" });
		assert.equal(phrase.live, "Searching your attached material for “gears”…");
		assert.equal(phrase.settled, "Searched attached material for “gears”");
	});
});

describe("Wave 1 — deleting a linked Lesson or Practice sitting reconciles Curriculum evidence honestly", () => {
	it("reverts a step to not_started when its only sitting is deleted, and recomputes from surviving sessions otherwise", async () => {
		useIsolatedDataDir("lh-wave1-del-reconcile-");
		const created = createDraftCurriculum({ title: "Parity", goal: "Master parity proofs" });
		proposeDraftStructure(created.curriculum.id, {
			title: "Parity",
			goal: "Master parity proofs",
			units: [
				{
					slug: "alternations",
					title: "Alternations",
					objectives: ["Prove alternating chain impossibility"],
				},
			],
		});
		const active = activateDraftCurriculum(created.curriculum.id);
		const u1 = active.units[0]!;

		// 1. Start a lesson -> unit becomes in_progress; delete the lesson -> reverts to not_started
		const l1 = startUnitSession({ curriculumId: created.curriculum.id, unitId: u1.id, role: "lesson" });
		assert.equal(curriculumStore.getUnit(created.curriculum.id, u1.id)!.status, "in_progress");

		const del1 = await deleteChatSession(l1.chat.id, "preserve-graph");
		assert.equal(del1.ok, true);
		const afterDel1 = curriculumStore.getUnit(created.curriculum.id, u1.id)!;
		assert.equal(afterDel1.status, "not_started");
		assert.equal(afterDel1.revisitDueAt, null);

		// 2. Start a practice sitting, solve cleanly -> solid & curriculum completed; delete -> reverts to not_started & active
		const p1 = startUnitSession({ curriculumId: created.curriculum.id, unitId: u1.id, role: "practice" });
		const t1 = Date.parse("2026-06-10T10:00:00.000Z");
		chatStore.saveMessages(p1.chat.id, [
			newUserMessage("Practice alternations"),
			makeAssistant(
				"pa1",
				[
					{
						type: "toolCall",
						id: "tc_p1",
						name: PRACTICE_CONCLUDE_TOOL,
						arguments: { outcome: "solved", rung: "R0", retest: false },
					},
				],
				t1,
			),
			makeToolResult("ptr1", "tc_p1", PRACTICE_CONCLUDE_TOOL, t1 + 1000),
		]);
		syncCurriculumFromTurnEvent({
			chatId: p1.chat.id,
			kind: "practice",
			record: chatStore.getChat(p1.chat.id)!,
			stamped: [],
			isAborted: false,
		});
		assert.equal(curriculumStore.getUnit(created.curriculum.id, u1.id)!.status, "solid");
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)!.status, "completed");

		const del2 = await deleteChatSession(p1.chat.id, "preserve-graph");
		assert.equal(del2.ok, true);
		const afterDel2 = curriculumStore.getUnit(created.curriculum.id, u1.id)!;
		assert.equal(afterDel2.status, "not_started");
		assert.equal(afterDel2.objectives[0]!.status, "unassessed");
		assert.equal(afterDel2.revisitStage, 0);
		assert.equal(afterDel2.revisitDueAt, null);
		assert.equal(curriculumStore.getCurriculum(created.curriculum.id)!.status, "active");
	});
});
