import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MAX_DOCUMENT_BYTES,
	MAX_DOCUMENT_INLINE_CHARS,
	MAX_RAW_IMAGE_BYTES,
	classifyAttachmentCandidate,
	composeTurnWithAttachments,
	formatAttachmentSize,
	formatMixedDropNotice,
	hasExternalFiles,
	splitAttachedFileBlocks,
	type StagedAttachment,
} from "../src/core/attachments.ts";
import { parseSideAskInput, sideChatModelTurns } from "../src/core/side-chat.ts";

describe("core attachment classification", () => {
	it("blocks executables everywhere", () => {
		for (const mode of ["chat", "images-only", "sky"] as const) {
			for (const desktop of [true, false]) {
				const res = classifyAttachmentCandidate({ name: "setup.exe", size: 1024, type: "" }, { mode, desktop });
				assert.equal(res.ok, false);
			}
		}
	});

	it("accepts images in chat and images-only modes across browser and desktop, rejecting >15 MB", () => {
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "shot.png", size: 120_000, type: "image/png" }, { mode: "chat", desktop: false }),
			{ ok: true, kind: "image" },
		);
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "shot.webp", size: 120_000, type: "" }, { mode: "images-only", desktop: true }),
			{ ok: true, kind: "image" },
		);
		const huge = classifyAttachmentCandidate({ name: "huge.jpg", size: MAX_RAW_IMAGE_BYTES + 1, type: "image/jpeg" }, { mode: "chat", desktop: false });
		assert.equal(huge.ok, false);
	});

	it("routes documents to server upload in browser chat and zero-copy paths in desktop chat", () => {
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "notes.pdf", size: 40_000, type: "application/pdf" }, { mode: "chat", desktop: false }),
			{ ok: true, kind: "document" },
		);
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "main.py", size: 2_000, type: "" }, { mode: "chat", desktop: false }),
			{ ok: true, kind: "document" },
		);
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "notes.pdf", size: 40_000, type: "application/pdf" }, { mode: "chat", desktop: true }),
			{ ok: true, kind: "path" },
		);
		const tooBig = classifyAttachmentCandidate({ name: "book.pdf", size: MAX_DOCUMENT_BYTES + 1, type: "application/pdf" }, { mode: "chat", desktop: false });
		assert.equal(tooBig.ok, false);
	});

	it("handles folders honestly per runtime and keeps Sky restricted to notes", () => {
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "folder", size: 0, isDirectory: true }, { mode: "chat", desktop: true }),
			{ ok: true, kind: "folder" },
		);
		assert.equal(
			classifyAttachmentCandidate({ name: "folder", size: 0, isDirectory: true }, { mode: "chat", desktop: false }).ok,
			false,
		);
		assert.deepEqual(
			classifyAttachmentCandidate({ name: "notes", size: 0, isDirectory: true }, { mode: "sky", desktop: false }),
			{ ok: true, kind: "folder" },
		);
		const skyImage = classifyAttachmentCandidate({ name: "diagram.png", size: 1000, type: "image/png" }, { mode: "sky", desktop: false });
		assert.equal(skyImage.ok, false);
		assert.match(skyImage.ok ? "" : skyImage.reason, /attach images in a lesson/i);
	});
});

describe("external drag guard & composition helpers", () => {
	it("ignores internal sidebar and sky drag MIMEs while recognizing OS file drops", () => {
		assert.equal(hasExternalFiles({ types: ["application/x-lh-session", "Files"] }), false);
		assert.equal(hasExternalFiles({ types: ["application/x-lh-source-item", "Files"] }), false);
		assert.equal(hasExternalFiles({ types: ["text/plain"] }), false);
		assert.equal(hasExternalFiles({ types: ["Files"] }), true);
		assert.equal(hasExternalFiles({ types: [], files: [{ name: "a.png" }] }), true);
	});

	it("composes ready images, paths, and attached-file blocks and splits them cleanly for rendering", () => {
		const attachments: StagedAttachment[] = [
			{ id: "1", kind: "image", name: "board.png", status: "ready", image: { type: "image", mimeType: "image/png", data: "AAAA" } },
			{ id: "2", kind: "path", name: "notes.md", status: "ready", localPath: "/course/my notes.md" },
			{ id: "3", kind: "document", name: "proof.txt", status: "ready", extractedText: "Line 1\nLine 2" },
			{ id: "4", kind: "document", name: "pending.pdf", status: "preparing" },
		];
		const composed = composeTurnWithAttachments("Check this proof", attachments);
		assert.equal(composed.images.length, 1);
		assert.match(composed.text, /^`\/course\/my notes\.md`/);
		assert.match(composed.text, /Check this proof/);
		assert.match(composed.text, /<attached-file name="proof\.txt">\nLine 1\nLine 2\n<\/attached-file>/);
		assert.doesNotMatch(composed.text, /pending\.pdf/);

		const split = splitAttachedFileBlocks(composed.text);
		assert.equal(split.attachedFiles.length, 1);
		assert.equal(split.attachedFiles[0]!.name, "proof.txt");
		assert.equal(split.attachedFiles[0]!.content, "Line 1\nLine 2");
		assert.doesNotMatch(split.text, /<attached-file/);
	});

	it("clips overlong extracted document text cleanly at MAX_DOCUMENT_INLINE_CHARS", () => {
		const huge = "x".repeat(MAX_DOCUMENT_INLINE_CHARS + 500);
		const composed = composeTurnWithAttachments("", [
			{ id: "1", kind: "document", name: "big.txt", status: "ready", extractedText: huge },
		]);
		assert.ok(composed.text.length < MAX_DOCUMENT_INLINE_CHARS + 120);
		assert.match(composed.text, /Truncated/);
	});

	it("formats human sizes and mixed-drop notices", () => {
		assert.equal(formatAttachmentSize(512), "512 B");
		assert.equal(formatAttachmentSize(2048), "2 KB");
		assert.equal(formatAttachmentSize(3 * 1024 * 1024), "3.0 MB");
		assert.equal(formatMixedDropNotice([]), null);
		assert.match(formatMixedDropNotice([{ name: "app.exe", reason: "Unsupported executable file." }])!, /Skipped app\.exe/);
		assert.match(formatMixedDropNotice([
			{ name: "a.exe", reason: "Unsupported executable file." },
			{ name: "b.exe", reason: "Unsupported executable file." },
		])!, /Skipped 2 items/);
	});
});

describe("side-chat native image support", () => {
	it("accepts image-only side questions and carries images into model turns", () => {
		const input = parseSideAskInput({
			threadId: "side_m1",
			text: "",
			images: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
		});
		assert.equal(input.images?.length, 1);
		const turns = sideChatModelTurns({
			id: "side_m1",
			anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Some lesson text" },
			open: true,
			createdAt: "2026-11-28T00:00:00Z",
			messages: [{ id: "u1", role: "user", text: "", images: input.images, at: "2026-11-28T00:00:01Z" }],
		}, "Lesson doc");
		assert.equal(turns.length, 1);
		assert.equal(turns[0]!.images?.length, 1);
		assert.match(turns[0]!.text, /See attached image/);
	});
});
