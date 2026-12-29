/**
 * Deletes clear crash leftovers (#403) on flat-file stores and cascade cleanly
 * across SQLite tables (sessions, messages, FTS5, jobs, sources).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-delete-leftovers-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { PROMPTS_OVERRIDE_DIR } = await import("../config.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { graphStore } = await import("../src/store/graph.ts");
const { promptOverrides } = await import("../src/store/prompt-overrides.ts");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

/** Stand in for crashes: leftover temp copies beside `file`. */
function leaveCrashCopy(file: string): void {
	fs.copyFileSync(file, `${file}.tmp-crash`);
}
const leftovers = (dir: string) => fs.readdirSync(dir).filter((f) => f.includes(".tmp-"));

describe("deleting records removes data and crash leftovers cleanly", () => {
	it("sessions (SQLite cascade removes messages and FTS entries)", () => {
		const chat = chatStore.createChat("doomed");
		chatStore.saveMessages(chat.id, [{ id: "m1", role: "user", content: "secret token alpha", timestamp: 1 }] as never);
		const keep = chatStore.createChat("kept");
		assert.equal(chatStore.deleteChat(chat.id), true);
		assert.equal(chatStore.getChat(chat.id), null);
		assert.deepEqual(chatStore.searchMessages!(chat.id, "secret"), []);
		assert.ok(chatStore.getChat(keep.id));
	});

	it("session jobs (SQLite)", () => {
		const chat = chatStore.createChat("with jobs");
		const job = jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "tc_leftover" });
		assert.equal(jobStore.deleteJobsForChat(chat.id), 1);
		assert.equal(jobStore.getJob(job.id), null);
	});

	it("notes sources (SQLite)", () => {
		graphStore.upsertSource({ id: "src_doomed", filePath: "/notes/doomed.md", importedAt: "2026-10-31T00:00:00.000Z" });
		assert.equal(graphStore.deleteSources(new Set(["src_doomed"])), 1);
		assert.equal(graphStore.readSources().some((s) => s.id === "src_doomed"), false);
	});

	it("prompt edits (flat file crash leftovers)", () => {
		promptOverrides.writeOverride("system-prompt.md", "custom base");
		leaveCrashCopy(path.join(PROMPTS_OVERRIDE_DIR, "system-prompt.md"));
		promptOverrides.deleteOverride("system-prompt.md");
		assert.deepEqual(leftovers(PROMPTS_OVERRIDE_DIR), []);
	});
});
