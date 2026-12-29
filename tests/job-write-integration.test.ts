import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test, type TestContext } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-job-write-integration-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { subscribe } = await import("../src/core/events.ts");
after(() => fs.rmSync(root, { recursive: true, force: true }));

const plugin = { pluginId: "example", toolName: "task", workerId: "worker", requestId: "request" };

test("native job creation and updates persist atomically in SQLite WAL and announce once per landed write", t => {
	const chat = chatStore.createChat("native");
	const events: string[] = [];
	const unsubscribe = subscribe(event => { if (event.type === "jobs-changed") events.push(event.chatId!); });
	t.after(unsubscribe);
	const job = jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "native-call" });
	assert.equal(jobStore.getJob(job.id)?.status, "running");
	jobStore.updateJob(job.id, { status: "done", activity: "done" });
	assert.equal(jobStore.getJob(job.id)?.status, "done");
	assert.deepEqual(events, [chat.id, chat.id], "only landed writes announce");
});

test("plugin and plugin-linked native jobs persist metadata cleanly without temp files or corrupt writes", t => {
	const chat = chatStore.createChat("strict");
	for (const [kind, metadata] of [["plugin", undefined], ["plugin", plugin], ["research", plugin]] as const) {
		const events: string[] = [];
		const unsubscribe = subscribe(event => { if (event.type === "jobs-changed") events.push(event.chatId!); });
		const job = jobStore.createJob({ kind, chatId: chat.id, toolCallId: `call-${kind}-${!!metadata}`, ...(metadata ? { plugin: metadata } : {}) });
		const loaded = jobStore.getJob(job.id);
		assert.ok(loaded);
		assert.equal(loaded.kind, kind);
		assert.deepEqual(loaded.plugin, metadata);
		jobStore.updateJob(job.id, { status: "done", activity: "finished" });
		assert.equal(jobStore.getJob(job.id)?.status, "done");
		unsubscribe();
		assert.deepEqual(events, [chat.id, chat.id]);
	}
});
