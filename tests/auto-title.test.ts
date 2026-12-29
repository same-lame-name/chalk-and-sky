import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { PATHS } from "../config.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore as realChatStore } from "../src/store/chats.ts";
import { curriculumStore as realCurriculumStore } from "../src/store/curricula.ts";
import {
	createDraftCurriculum,
	proposeDraftStructure,
	updateCurriculumMetadata,
} from "../src/server/curricula.ts";
import {
	abortAutoTitle,
	autoTitleStatuses,
	cleanGeneratedTitle,
	kickAutoTitle,
	loadTitlerSystemPrompt,
	resetAutoTitleState,
} from "../src/server/auto-title.ts";
import { parseGeneralSettingsBody } from "../src/server/settings-body.ts";
import { resolveSettings } from "../src/core/settings-resolution.ts";
import { toBlobs } from "../components/activity-dock.tsx";
import { humanSideWorkCopy } from "../components/session-controls-popover.tsx";
import type { ChatRecord } from "../src/core/contracts.ts";
import type { ChatStore } from "../src/core/ports.ts";
import type { PiEngine } from "../src/agent/models.ts";

afterEach(() => {
	resetAutoTitleState();
});

function makeChatStore(initialTitle: string): { store: ChatStore; renamed: string[] } {
	let currentTitle = initialTitle;
	const renamed: string[] = [];
	const record = (): ChatRecord => ({
		id: "chat-titler-1",
		kind: "teach",
		title: currentTitle,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
		messages: [
			{ id: "m1", role: "user", content: "Can you explain relative velocity and acceleration from first principles?", timestamp: 1 },
			{
				id: "m2",
				role: "assistant",
				content: [{ type: "text", text: "Let's look at two cars moving along a highway." }],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-haiku-4-5",
				usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: 2,
			},
		],
	});
	const store = {
		getChat: () => record(),
		renameChat: (_id: string, next: string) => {
			currentTitle = next;
			renamed.push(next);
		},
	} as unknown as ChatStore;
	return { store, renamed };
}

function makeFakeEngine(onStream: (signal?: AbortSignal) => Promise<string>): PiEngine {
	const model = {
		id: "gemini-2.5-flash",
		name: "Gemini 2.5 Flash",
		api: "google-generative-ai",
		provider: "google",
		baseUrl: "https://generativelanguage.googleapis.com",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_000_000,
		maxTokens: 8192,
	} as PiEngine["model"];
	return {
		model,
		level: "off",
		streamFn: (_model, _context, options) => {
			const stream = createAssistantMessageEventStream();
			void (async () => {
				try {
					const text = await onStream(options?.signal);
					if (options?.signal?.aborted) {
						const abortedMsg: AssistantMessage = {
							role: "assistant",
							content: [],
							api: model.api,
							provider: model.provider,
							model: model.id,
							usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
							stopReason: "aborted",
							timestamp: Date.now(),
						};
						stream.push({ type: "error", reason: "aborted", error: abortedMsg });
						stream.end();
						return;
					}
					const msg: AssistantMessage = {
						role: "assistant",
						content: [{ type: "text", text }],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: { input: 20, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 25, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "stop",
						timestamp: Date.now(),
					};
					stream.push({ type: "done", reason: "stop", message: msg });
					stream.end();
				} catch {
					const errMsg: AssistantMessage = {
						role: "assistant",
						content: [],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "error",
						timestamp: Date.now(),
					};
					stream.push({ type: "error", reason: "error", error: errMsg });
					stream.end();
				}
			})();
			return stream;
		},
	};
}

describe("titler role, ActivityFeed visibility, abortability, and settings contract", () => {
	it("loads the prompt from src/agent/prompts/titler/00-base.md and parses general.autoTitle", () => {
		const prompt = loadTitlerSystemPrompt();
		assert.match(prompt, /2 to 6 word title/i);
		assert.equal(cleanGeneratedTitle('"Lesson: Relative Velocity & Acceleration."'), "Relative Velocity & Acceleration");
		assert.equal(cleanGeneratedTitle("**Guestimate Mastery**"), "Guestimate Mastery");

		assert.deepEqual(parseGeneralSettingsBody({ autoTitle: false }), { ok: true, settings: { autoTitle: false } });
		assert.equal(parseGeneralSettingsBody({ autoTitle: "no" }).ok, false);
		assert.equal(resolveSettings({ version: 1, general: { autoTitle: false } }).general.autoTitle, false);
		assert.equal(resolveSettings(null).general.autoTitle, true);
		assert.equal(resolveSettings({ version: 1, models: { cheap: { model: { provider: "google", id: "gemini-2.5-flash" } } } }).agent.models.titler?.id, "gemini-2.5-flash");
	});

	it("announces live activity in ActivityFeed / SideWorkPill and clears cleanly on completion", async () => {
		const initial = "Can you explain relative velocity and acceleration";
		const { store, renamed } = makeChatStore(initial);
		let release!: () => void;
		const gate = new Promise<void>((r) => { release = r; });

		kickAutoTitle("chat-titler-1", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => {
				await gate;
				return "Relative Velocity & Acceleration";
			}),
		}));

		const active = autoTitleStatuses();
		assert.equal(active.length, 1);
		assert.equal(active[0]!.chatId, "chat-titler-1");

		const blobs = toBlobs({ jobs: [], extractions: [], autoTitles: active });
		assert.equal(blobs.length, 1);
		assert.equal(blobs[0]!.process, "auto-title");
		assert.equal(humanSideWorkCopy(blobs[0]!).pill, "Naming this room");

		release();
		for (let i = 0; i < 40 && autoTitleStatuses().length > 0; i++) {
			await new Promise((r) => setTimeout(r, 15));
		}
		assert.equal(autoTitleStatuses().length, 0);
		assert.deepEqual(renamed, ["Relative Velocity & Acceleration"]);
	});

	it("aborts cleanly via abortAutoTitle without renaming the session", async () => {
		const initial = "Can you explain relative velocity";
		const { store, renamed } = makeChatStore(initial);
		let release!: () => void;
		const gate = new Promise<void>((r) => { release = r; });

		kickAutoTitle("chat-titler-1", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => {
				await gate;
				return "Should Never Land";
			}),
		}));

		assert.equal(autoTitleStatuses().length, 1);
		assert.equal(abortAutoTitle("chat-titler-1"), true);
		assert.equal(autoTitleStatuses().length, 0);
		release();
		await new Promise((r) => setTimeout(r, 40));
		assert.deepEqual(renamed, []);
	});

	it("never re-runs after restart when persisted auto-title usage exists or after a probe/quiz answer", async () => {
		const initial = "Manual User Title";
		const { store, renamed } = makeChatStore(initial);
		const origGet = store.getChat.bind(store);
		// Simulate persisted auto-title usage from before a server restart
		store.getChat = (id: string) => {
			const rec = origGet(id);
			if (!rec) return null;
			return {
				...rec,
				turns: [{ id: "u1", messageId: "auto-title", at: new Date().toISOString(), model: "google:gemini-2.5-flash", steps: [] }],
			};
		};
		kickAutoTitle("chat-titler-1", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => "Should Never Clobber"),
		}));
		assert.equal(autoTitleStatuses().length, 0);
		assert.deepEqual(renamed, []);

		// Simulate Turn 2 after answering a probe question (still 1 user msg, plus toolResult)
		resetAutoTitleState();
		store.getChat = (id: string) => {
			const rec = origGet(id);
			if (!rec) return null;
			return {
				...rec,
				messages: [
					...rec.messages,
					{
						id: "m3",
						role: "toolResult",
						toolCallId: "tc1",
						toolName: "probe",
						content: [{ type: "text", text: "A" }],
						isError: false,
						timestamp: 3,
					} as never,
				],
			};
		};
		kickAutoTitle("chat-titler-1", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => "Should Never Run On Turn 2"),
		}));
		assert.equal(autoTitleStatuses().length, 0);
		assert.deepEqual(renamed, []);
	});

	it("runs immediately at t=0 (before any assistant reply) and falls back cleanly without poisoning the auto-title tombstone on unusable primary output", async () => {
		const initial = "I want to get better at guestimates";
		let currentTitle = initial;
		const renamed: string[] = [];
		const usageLog: Array<{ messageId?: string; model: string }> = [];
		const store = {
			getChat: () => ({
				id: "chat-t0",
				kind: "teach",
				title: currentTitle,
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
				messages: [{ id: "m1", role: "user", content: initial, timestamp: 1 }],
				turns: usageLog.map((u, idx) => ({ id: `u${idx}`, messageId: u.messageId, at: new Date().toISOString(), model: u.model, steps: [] })),
			}),
			getChatMeta: () => ({ title: currentTitle }),
			renameChat: (_id: string, next: string) => {
				currentTitle = next;
				renamed.push(next);
			},
			appendTurnUsage: (_id: string, entry: { messageId?: string; model: string }) => {
				usageLog.push({ messageId: entry.messageId, model: entry.model });
			},
		} as unknown as ChatStore;

		kickAutoTitle("chat-t0", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => ""), // unusable primary output
			fallbackEngine: makeFakeEngine(async () => "Guestimate Problem Solving"),
		}));

		for (let i = 0; i < 40 && autoTitleStatuses().length > 0; i++) {
			await new Promise((r) => setTimeout(r, 15));
		}
		assert.deepEqual(renamed, ["Guestimate Problem Solving"]);
		assert.deepEqual(
			usageLog.map((u) => u.messageId),
			["auto-title-attempt", "auto-title"],
			"failed primary attempt logs usage without poisoning the terminal auto-title marker",
		);
	});

	it("names attachment-only sessions once the opening reply arrives", async () => {
		const initial = "Untitled session";
		let currentTitle = initial;
		const renamed: string[] = [];
		const store = {
			getChat: () => ({
				id: "chat-img-only",
				kind: "teach",
				title: currentTitle,
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
				messages: [
					{ id: "m1", role: "user", content: [{ type: "image", mimeType: "image/png", data: "AA==" }], timestamp: 1 },
					{
						id: "m2",
						role: "assistant",
						content: [{ type: "text", text: "Let's solve this integral by parts." }],
						api: "anthropic-messages",
						provider: "anthropic",
						model: "claude-haiku-4-5",
						usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
						stopReason: "stop",
						timestamp: 2,
					},
				],
			}),
			getChatMeta: () => ({ title: currentTitle }),
			renameChat: (_id: string, next: string) => {
				currentTitle = next;
				renamed.push(next);
			},
		} as unknown as ChatStore;

		kickAutoTitle("chat-img-only", initial, () => ({
			chatStore: store,
			engine: makeFakeEngine(async () => "Integration by Parts"),
		}));
		for (let i = 0; i < 40 && autoTitleStatuses().length > 0; i++) {
			await new Promise((r) => setTimeout(r, 15));
		}
		assert.deepEqual(renamed, ["Integration by Parts"]);
	});

	it("auto-titles curriculum-architect Turn 1 across both chats.title and curricula.title, and respects manual rename locks", async () => {
		const prevData = PATHS.data;
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-autotitle-cur-"));
		(PATHS as { data: string }).data = dir;
		try {
			const created = createDraftCurriculum({
				title: "Can we plan a study path on Fourier transforms and signal processing?",
				goal: "Signals",
			});
			const chatId = created.curriculum.architectChatId;
			const initialTitle = created.curriculum.title;
			realChatStore.saveMessages(chatId, [
				{ id: "m1", role: "user", content: initialTitle, timestamp: 1 },
				{
					id: "m2",
					role: "assistant",
					content: [{ type: "text", text: "Let's shape a focused path on Fourier analysis." }],
					api: "anthropic-messages",
					provider: "anthropic",
					model: "claude-haiku-4-5",
					usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					stopReason: "stop",
					timestamp: 2,
				},
			]);

			kickAutoTitle(chatId, initialTitle, () => ({
				chatStore: realChatStore,
				engine: makeFakeEngine(async () => "Fourier Analysis & Signals"),
				isTitleLocked: (cid) => {
					const cur = realCurriculumStore.getCurriculumByArchitectChatId(cid);
					return cur ? (realCurriculumStore.isTitleUserLocked?.(cur.id) ?? false) : false;
				},
				onRenamed: (cid, next) => {
					const cur = realCurriculumStore.getCurriculumByArchitectChatId(cid);
					if (cur && !realCurriculumStore.isTitleUserLocked?.(cur.id)) {
						realCurriculumStore.updateCurriculumMeta(cur.id, { title: next });
					}
				},
			}));
			for (let i = 0; i < 40 && autoTitleStatuses().length > 0; i++) {
				await new Promise((r) => setTimeout(r, 15));
			}
			assert.equal(realChatStore.getChat(chatId)?.title, "Fourier Analysis & Signals");
			assert.equal(realCurriculumStore.getCurriculum(created.curriculum.id)?.title, "Fourier Analysis & Signals");

			// Manual rename sets persistent user title lock, blocking both proposeDraftStructure and auto-title
			updateCurriculumMetadata(created.curriculum.id, { title: "My Custom Signals Path" });
			assert.equal(realCurriculumStore.isTitleUserLocked?.(created.curriculum.id), true);

			proposeDraftStructure(created.curriculum.id, {
				title: "Model Suggested Title That Must Not Overwrite",
				goal: "Signals",
				units: [{ slug: "fourier-series", title: "Fourier Series", objectives: ["Compute coefficients"] }],
			});
			assert.equal(
				realCurriculumStore.getCurriculum(created.curriculum.id)?.title,
				"My Custom Signals Path",
				"User rename lock must block curriculum_propose_draft from overwriting manual title",
			);

			resetAutoTitleState();
			kickAutoTitle(chatId, "My Custom Signals Path", () => ({
				chatStore: realChatStore,
				engine: makeFakeEngine(async () => "Should Never Apply"),
				isTitleLocked: (cid) => {
					const cur = realCurriculumStore.getCurriculumByArchitectChatId(cid);
					return cur ? (realCurriculumStore.isTitleUserLocked?.(cur.id) ?? false) : false;
				},
			}));
			for (let i = 0; i < 20 && autoTitleStatuses().length > 0; i++) {
				await new Promise((r) => setTimeout(r, 15));
			}
			assert.equal(realCurriculumStore.getCurriculum(created.curriculum.id)?.title, "My Custom Signals Path");
		} finally {
			closeWorkbenchDbsUnder(dir);
			(PATHS as { data: string }).data = prevData;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
