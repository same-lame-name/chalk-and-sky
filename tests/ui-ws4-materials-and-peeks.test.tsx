import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { PATHS } from "../config.ts";
import { closeWorkbenchDb, closeWorkbenchDbsUnder, withDb } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { curriculumStore } from "../src/store/curricula.ts";
import { detachChatSource, linkChatSource, listChatSourceAttachments } from "../src/store/chat-sources.ts";
import { GET as chatSourcesGET } from "../app/api/chats/[id]/sources/route.ts";
import { DELETE as chatSourceDELETE } from "../app/api/chats/[id]/sources/[sourceId]/route.ts";
import { GET as chatMetaGET } from "../app/api/chats/[id]/route.ts";
import { toBlobs } from "../components/activity-dock.tsx";
import { humanSideWorkCopy } from "../components/session-controls-popover.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { MaterialsPopover } from "../components/platform/materials-popover.tsx";
import { resolveChatPeekTarget } from "../components/platform/chat-reference-peek.tsx";
import { MarkdownLink } from "../components/md-blocks.tsx";
import { MarkdownReferenceContext } from "../components/platform/markdown-reference-context.tsx";
import type { CurriculumSourceAttachment } from "../src/core/contracts/curriculum.ts";

let tmpDir: string | null = null;
const originalDataDir = PATHS.data;

function useTempWorkbench(): string {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ws4-materials-"));
	(PATHS as { data: string }).data = tmpDir;
	closeWorkbenchDb();
	return tmpDir;
}

afterEach(() => {
	closeWorkbenchDb();
	(PATHS as { data: string }).data = originalDataDir;
	if (tmpDir) {
		closeWorkbenchDbsUnder(tmpDir);
		fs.rmSync(tmpDir, { recursive: true, force: true });
		tmpDir = null;
	}
});

describe("UI-WS4 Pillars 3–4 — Live corpusCompilations, Dossier/Chat Sources & Unified Citation Peeks", () => {
	it("maps corpusCompilations into ActivityBlobs and human SideWorkPill copy", () => {
		const blobs = toBlobs({
			jobs: [],
			extractions: [],
			corpusCompilations: [
				{
					sourceId: "csrc_1",
					title: "Mechanics Notes",
					phase: "indexing",
					done: 2,
					total: 4,
					startedAt: 1000,
					model: "deepseek:flash",
				},
			],
		});
		assert.equal(blobs.length, 1);
		assert.equal(blobs[0]!.process, "corpus-compilation");
		assert.equal(blobs[0]!.id, "csrc_1");
		assert.equal(blobs[0]!.activity, "Indexing sections (2/4)");

		const copy = humanSideWorkCopy(blobs[0]!);
		assert.equal(copy.pill, "Indexing material");
		assert.ok(copy.title.includes("Mechanics Notes"));
		assert.equal(copy.detail, "Indexing sections (2/4)");
	});

	it("joins corpus_source_dossiers + vision pages and serves GET/DELETE /api/chats/[id]/sources", async () => {
		useTempWorkbench();
		const chat = chatStore.createChat("Standalone Physics", "teach");
		const src = curriculumStore.createCorpusSource({
			title: "Taylor Mechanics.pdf",
			format: "pdf",
			storageKind: "blob",
			fileSizeBytes: 1234,
			contentFp: "fp_taylor_1",
			pageCount: 89,
		});
		assert.equal(linkChatSource(chat.id, src.id), true);

		// Seed dossier + vision page directly on v12 tables.
		const now = new Date().toISOString();
		withDb((db) => {
			db.prepare(
				`INSERT INTO corpus_source_dossiers
				 (corpus_source_id, content_fp, compiler_version, compile_status, windows_total, windows_done, extracted_problem_count, updated_at)
				 VALUES (?, ?, 1, 'ready', 4, 4, 12, ?)`,
			).run(src.id, "fp_taylor_1", now);
			db.prepare(
				`INSERT INTO corpus_vision_pages
				 (corpus_source_id, file_path, page_number, page_render_sha256, vision_model_id, markdown_text, has_diagrams, created_at, updated_at)
				 VALUES (?, '', 1, 'sha1', 'vision:1', 'Page 1 text', 1, ?, ?)`,
			).run(src.id, now, now);
		});

		const list = listChatSourceAttachments(chat.id);
		assert.equal(list.length, 1);
		assert.equal(list[0]!.dossier?.compileStatus, "ready");
		assert.equal(list[0]!.dossier?.extractedProblemCount, 12);
		assert.equal(list[0]!.dossier?.transcribedPageCount, 1);

		const getRes = await chatSourcesGET(new Request(`http://localhost/api/chats/${chat.id}/sources`), {
			params: Promise.resolve({ id: chat.id }),
		});
		assert.equal(getRes.status, 200);
		const getBody = (await getRes.json()) as { sources: CurriculumSourceAttachment[] };
		assert.equal(getBody.sources.length, 1);
		assert.equal(getBody.sources[0]!.dossier?.extractedProblemCount, 12);

		const delRes = await chatSourceDELETE(
			new Request(`http://localhost/api/chats/${chat.id}/sources/${src.id}`, { method: "DELETE" }),
			{ params: Promise.resolve({ id: chat.id, sourceId: src.id }) },
		);
		assert.equal(delRes.status, 200);
		const delBody = (await delRes.json()) as { detached: boolean; deletedCorpusSource: boolean };
		assert.equal(delBody.detached, true);
		assert.equal(delBody.deletedCorpusSource, true);
		assert.equal(listChatSourceAttachments(chat.id).length, 0);
		assert.equal(detachChatSource(chat.id, src.id).detached, false);
	});

	it("renders tabular Materials · N count badge in shared MaterialsPopover", () => {
		const att: CurriculumSourceAttachment = {
			curriculumId: "",
			corpusSourceId: "csrc_1",
			contextMode: "summary",
			addedAt: "2026-04-01T00:00:00.000Z",
			source: {
				id: "csrc_1",
				title: "Linear Algebra Notes.pdf",
				format: "pdf",
				storageKind: "local_path",
				localPath: "/tmp/la.pdf",
				fileSizeBytes: 512,
				outline: [],
				pageCount: 24,
				createdAt: "2026-04-01T00:00:00.000Z",
				updatedAt: "2026-04-01T00:00:00.000Z",
			},
			dossier: {
				compileStatus: "ready",
				windowsTotal: 2,
				windowsDone: 2,
				extractedProblemCount: 5,
				transcribedPageCount: 0,
			},
		};
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<MaterialsPopover scope={{ kind: "chat", chatId: "chat_1" }} sources={[att]} onChanged={() => {}} />
			</InteractionLayersProvider>,
		);
		const doc = parseHTML(html).document;
		const badge = doc.querySelector('[data-testid="materials-count-badge"]');
		assert.ok(badge, "MaterialsPopover must show explicit count badge");
		assert.ok(badge.textContent?.includes("1"));
	});

	it("extends GET /api/chats/[id]?view=meta&peek=1 with scrubbed excerpt & resolves honest peek action labels", async () => {
		useTempWorkbench();
		const chat = chatStore.createChat("Newton Practice", "practice");
		chatStore.saveMessages(chat.id, [
			{
				id: "m_1",
				role: "assistant",
				content: [{ type: "text", text: "Remember that $F = ma$ holds in inertial frames." }],
				api: "openai-responses",
				provider: "openai",
				model: "gpt-4o",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: Date.now(),
			},
		]);

		const res = await chatMetaGET(
			new Request(`http://localhost/api/chats/${chat.id}?view=meta&peek=1&messageId=m_1`),
			{ params: Promise.resolve({ id: chat.id }) },
		);
		assert.equal(res.status, 200);
		const body = (await res.json()) as {
			id: string;
			kind: string;
			excerpt: string | null;
			matchedMessage: boolean;
			messageCount: number;
		};
		assert.equal(body.id, chat.id);
		assert.equal(body.kind, "practice");
		assert.equal(body.matchedMessage, true);
		assert.equal(body.messageCount, 1);
		assert.ok(body.excerpt?.includes("F = ma"));

		assert.deepEqual(
			resolveChatPeekTarget({ id: "arch_1", kind: "curriculum-architect", curriculumId: "curr_1" }, "m_7"),
			{ href: "/curricula/curr_1?tab=discuss#message-m_7", actionLabel: "Open Discuss" },
		);
		assert.deepEqual(
			resolveChatPeekTarget({ id: "p_1", kind: "practice", curriculumId: null }),
			{ href: "/chat/p_1", actionLabel: "Open Practice" },
		);
		assert.deepEqual(
			resolveChatPeekTarget({ id: "l_1", kind: "teach", curriculumId: null }),
			{ href: "/chat/l_1", actionLabel: "Open Lesson" },
		);
	});

	it("routes all 3 citation peeks through InteractionLayers z-index (zero z-[110]) and uses truthful tooltips", () => {
		for (const file of [
			"components/platform/sky-reference-peek.tsx",
			"components/platform/source-reference-peek.tsx",
			"components/platform/chat-reference-peek.tsx",
		]) {
			const src = fs.readFileSync(path.resolve(file), "utf8");
			assert.equal(src.includes("z-[110]"), false, `${file} must not hardcode z-[110]`);
			assert.ok(src.includes("INTERACTION_LAYER_Z_BASE + layer.order"), `${file} must route z-index via InteractionLayers`);
		}

		const ctxValue = {
			onOpen: () => {},
			getSkyLabel: () => "Eigenvalues",
			getChatMeta: () => ({ title: "Mechanics", kind: "practice" }),
			getSourceLabel: () => "Taylor Ch.1",
		};
		const skyHtml = renderToStaticMarkup(
			<MarkdownReferenceContext value={ctxValue}>
				<MarkdownLink href="#ref-sky/node_1">Eigenvalues</MarkdownLink>
			</MarkdownReferenceContext>,
		);
		const chatHtml = renderToStaticMarkup(
			<MarkdownReferenceContext value={ctxValue}>
				<MarkdownLink href="#ref-chat/chat_1">Mechanics</MarkdownLink>
			</MarkdownReferenceContext>,
		);
		const srcHtml = renderToStaticMarkup(
			<MarkdownReferenceContext value={ctxValue}>
				<MarkdownLink href="#ref-source/csrc_1">Taylor</MarkdownLink>
			</MarkdownReferenceContext>,
		);
		assert.ok(skyHtml.includes("Preview star"), "sky pill tooltip must say Preview star");
		assert.equal(skyHtml.includes("Open in Your Sky"), false, "sky pill tooltip must not lie");
		assert.ok(chatHtml.includes("Preview session"), "chat pill tooltip must say Preview session");
		assert.ok(srcHtml.includes("Preview source"), "source pill tooltip must say Preview source");
	});
});
