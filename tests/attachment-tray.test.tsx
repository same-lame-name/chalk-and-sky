import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { AttachmentTray } from "../components/attachment-tray.tsx";
import { AttachFilesButton } from "../components/attach-files-button.tsx";
import { PathText } from "../components/file-path-chip.tsx";
import { QuestionDock } from "../components/question-dock.tsx";
import { ReadingThinkingField } from "../components/reading-thinking.tsx";
import type { PluginPendingAttachment, StagedAttachment } from "../src/core/index.ts";

const docFor = (node: React.ReactNode) => parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;

describe("AttachmentTray", () => {
	it("renders null when empty", () => {
		assert.equal(renderToStaticMarkup(<AttachmentTray />), "");
	});

	it("renders staged images (with annotate & remove), documents, preparing spinners, errors, and plugin sketches together", () => {
		const staged: StagedAttachment[] = [
			{ id: "i1", kind: "image", name: "diagram.png", sizeBytes: 42_000, status: "ready", thumbnailUrl: "blob:preview", image: { type: "image", mimeType: "image/png", data: "AAAA" } },
			{ id: "d1", kind: "document", name: "notes.pdf", sizeBytes: 120_000, status: "ready", extractedText: "hello" },
			{ id: "p1", kind: "document", name: "uploading.pdf", status: "preparing", statusLabel: "Reading PDF…" },
			{ id: "e1", kind: "document", name: "bad.exe", status: "error", error: "Unsupported executable file." },
		];
		const plugin: PluginPendingAttachment[] = [
			{ id: "sketch", label: "Sketch attached", thumbnailDataUrl: "data:image/png;base64,AA==", onOpen() {}, onRemove() {} },
		];
		const doc = docFor(
			<AttachmentTray
				stagedItems={staged}
				pluginAttachments={plugin}
				notice="Skipped bad.exe — Unsupported executable file."
				onRemoveStaged={() => {}}
				onPreview={() => {}}
				onAnnotate={() => {}}
				onDismissNotice={() => {}}
			/>,
		);

		assert.ok(doc.querySelector('[data-testid="attachment-tray"]'));
		assert.equal(doc.querySelectorAll('[data-testid="attachment-tray-chip"]').length, 4);
		assert.equal(doc.querySelectorAll('[data-testid="pending-attachment-chip"]').length, 1);
		assert.equal(doc.querySelectorAll('[data-testid="attachment-tray-annotate"]').length, 1);
		assert.match(doc.body.textContent ?? "", /Reading PDF/);
		const noticeEl = doc.querySelector('[data-testid="attachment-tray-notice"]')!;
		assert.match(noticeEl.textContent ?? "", /Skipped bad\.exe/);
		assert.equal(noticeEl.getAttribute("aria-live"), "assertive");
		assert.ok(noticeEl.className.includes("lh-notice-arrive"));
		assert.ok(noticeEl.querySelector("span")?.className.includes("break-words"));
		assert.equal(noticeEl.querySelector("span")?.className.includes("truncate"), false);
		const errorChip = Array.from(doc.querySelectorAll('[data-testid="attachment-tray-chip"]')).find((el) =>
			el.textContent?.includes("bad.exe"),
		);
		assert.ok(errorChip?.className.includes("lh-notice-arrive"));
	});

	it("keeps AttachFilesButton active in browser mode when unified handler is provided", () => {
		const doc = docFor(<AttachFilesButton mode="chat" onAttachFiles={() => {}} />);
		const btn = doc.querySelector('[data-testid="attach-files"]')!;
		assert.equal(btn.getAttribute("aria-disabled"), "false");
	});

	it("renders <attached-file> blocks inside PathText as classroom pills without leaking raw content", () => {
		const doc = docFor(<PathText text={'Check this out\n\n<attached-file name="proof.pdf">\nRaw PDF body text\n</attached-file>'} />);
		const pill = doc.querySelector('[data-testid="attached-file-pill"]');
		assert.ok(pill);
		assert.equal(pill.textContent, "proof.pdf");
		assert.doesNotMatch(doc.body.textContent ?? "", /Raw PDF body text/);
	});

	it("QuestionDock forwards attachment props to QuestionDockForm in text and quiz modes", () => {
		const staged: StagedAttachment[] = [
			{ id: "img1", kind: "image", name: "work.png", sizeBytes: 1024, status: "ready", thumbnailUrl: "blob:work", image: { type: "image", mimeType: "image/png", data: "AAAA" } },
		];
		const textDoc = docFor(
			<QuestionDock
				toolName="explain"
				toolCallId="tc-explain"
				input={{ question: "Explain why this works.", details: "", correctAnswer: "Because the invariant holds." }}
				expanded={true}
				onExpand={() => {}}
				onSubmit={() => {}}
				stagedAttachments={staged}
				onAttachFiles={() => {}}
				onPasteFiles={() => {}}
			/>,
		);
		assert.ok(textDoc.querySelector('[data-testid="attach-files"]'), "QuestionDock renders the paperclip button");
		assert.ok(textDoc.querySelector('[data-testid="attachment-tray"]'), "QuestionDock renders AttachmentTray");
		const textSubmit = textDoc.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(textSubmit.disabled, false, "text-mode question accepts attachment-only submission");

		const quizDoc = docFor(
			<QuestionDock
				toolName="quiz"
				toolCallId="tc-quiz"
				input={{ question: "Pick one", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], correctAnswer: "a", explanation: "Because A" } as never}
				expanded={true}
				onExpand={() => {}}
				onSubmit={() => {}}
				stagedAttachments={staged}
				onAttachFiles={() => {}}
				onPasteFiles={() => {}}
			/>,
		);
		assert.ok(quizDoc.querySelector('[data-testid="attach-files"]'));
		assert.ok(quizDoc.querySelector('[data-testid="attachment-tray"]'));
		const quizSubmit = quizDoc.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(quizSubmit.disabled, true, "quiz still requires an option choice even when an attachment is staged");
	});

	it("ReadingThinkingField renders AttachFilesButton and its attachmentSlot while checks wait behind reveal", () => {
		const staged: StagedAttachment[] = [
			{ id: "doc1", kind: "document", name: "notes.md", sizeBytes: 512, status: "ready", extractedText: "hi" },
		];
		const doc = docFor(
			<ReadingThinkingField
				value=""
				revision={0}
				onChange={() => {}}
				claim={true}
				onAttachFiles={() => {}}
				onPasteFiles={() => {}}
				attachmentSlot={<AttachmentTray compact stagedItems={staged} />}
			/>,
		);
		assert.ok(doc.querySelector('[data-testid="attach-files"]'));
		assert.ok(doc.querySelector('[data-testid="attachment-tray"]'));
		assert.match(doc.body.textContent ?? "", /notes\.md/);
	});
});
