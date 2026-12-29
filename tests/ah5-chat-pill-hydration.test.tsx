/**
 * Aftermath Package AH-5 verification:
 * - Lightweight `GET /api/chats/[id]?view=meta` returns `{ id, title, kind, curriculumId, curriculumUnitId }`
 *   with zero message decoding and returns `404` for unknown IDs.
 * - Pure `chatKindDisplayNoun` and `formatChatPillLabel` helpers exported via `@/src/core`
 *   handle Lesson, Practice, and Discuss (`curriculum-architect`) titles and fallbacks.
 * - `resolveMarkdownReferenceOutcome` (`ref.kind === "chat"`) probes `?view=meta` (never `?view=stats`).
 * - `<MarkdownLink>` hydrates `[chat:...]` pills via external store subscription, renders real
 *   Practice / Discuss / Lesson titles with `max-w-[26ch] truncate` and kind-aware tooltips
 *   (never hardcoded `"Lesson"` on a Practice or Discuss chat), and falls back cleanly pre-hydration.
 * - Synchronous inline ```` ```tikz ```` / ```` ```mermaid ```` modal diagram guidance is present in
 *   both `shared/20-question-tools.md` and `prober/10-probe-doctrine.md`.
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";

import {
	chatKindDisplayNoun,
	formatChatPillLabel,
	type ChatPillMeta,
	type ParsedReference,
} from "../src/core/index.ts";
import { MarkdownLink } from "../components/md-blocks.tsx";
import {
	MarkdownReferenceContext,
	resolveMarkdownReferenceOutcome,
} from "../components/platform/markdown-reference-context.tsx";
import { GET as getChatRoute } from "../app/api/chats/[id]/route.ts";
import { PATHS } from "../config.ts";
import { chatStore } from "../src/store/chats.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";

let domCleanup: (() => Promise<void>) | undefined;
let domRestore: (() => void) | undefined;

async function setupDom() {
	const parsed = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React,
		window: parsed.window,
		document: parsed.document,
		Node: parsed.window.Node,
		Element: parsed.window.Element,
		HTMLElement: parsed.window.HTMLElement,
		CustomEvent: parsed.window.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
		navigator: { userAgent: "", platform: "" },
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	domRestore = () => {
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	};
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.getElementById("root")!);
	domCleanup = async () => {
		await act(async () => {
			root.unmount();
		});
	};
	return async (element: React.ReactNode) => {
		await act(async () => {
			root.render(element);
		});
	};
}

describe("AH-5 — GET /api/chats/[id]?view=meta", () => {
	const tempDirs: string[] = [];
	const origDataDir = PATHS.data;

	afterEach(() => {
		(PATHS as { data: string }).data = origDataDir;
		for (const dir of tempDirs.splice(0)) {
			closeWorkbenchDbsUnder(dir);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("returns lightweight { id, title, kind, curriculumId, curriculumUnitId } for Lesson, Practice, and Discuss chats and 404 for unknown IDs", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ah5-meta-"));
		tempDirs.push(dir);
		(PATHS as { data: string }).data = dir;

		const lesson = chatStore.createChat("Unit 4.1 — Inertia & Systems", "teach", {
			curriculumId: "curr_mech",
			curriculumUnitId: "unit_4_1",
		});
		const practice = chatStore.createChat("Unit 4.1 — Magnet Car Practice", "practice", {
			curriculumId: "curr_mech",
			curriculumUnitId: "unit_4_1",
		});
		const discuss = chatStore.createChat("Mechanics Curriculum", "curriculum-architect", {
			curriculumId: "curr_mech",
		});
		const standalone = chatStore.createChat("Standalone Lesson");

		// Persist messages on the Practice chat to verify ?view=meta never returns transcript payloads.
		chatStore.saveMessages(practice.id, [
			{ id: "m_1", role: "user", content: "Ready to practice Newton's laws", timestamp: Date.now() },
		]);

		const fetchMeta = async (id: string) =>
			getChatRoute(new Request(`http://localhost/api/chats/${id}?view=meta`), {
				params: Promise.resolve({ id }),
			});

		const lessonRes = await fetchMeta(lesson.id);
		assert.equal(lessonRes.status, 200);
		assert.deepEqual(await lessonRes.json(), {
			id: lesson.id,
			title: "Unit 4.1 — Inertia & Systems",
			kind: "teach",
			curriculumId: "curr_mech",
			curriculumUnitId: "unit_4_1",
		});

		const practiceRes = await fetchMeta(practice.id);
		assert.equal(practiceRes.status, 200);
		const practiceBody = (await practiceRes.json()) as Record<string, unknown>;
		assert.deepEqual(practiceBody, {
			id: practice.id,
			title: "Unit 4.1 — Magnet Car Practice",
			kind: "practice",
			curriculumId: "curr_mech",
			curriculumUnitId: "unit_4_1",
		});
		assert.equal("messages" in practiceBody, false, "?view=meta must not include decoded messages");
		assert.equal("turns" in practiceBody, false, "?view=meta must not include turn usage");

		const discussRes = await fetchMeta(discuss.id);
		assert.equal(discussRes.status, 200);
		assert.deepEqual(await discussRes.json(), {
			id: discuss.id,
			title: "Mechanics Curriculum",
			kind: "curriculum-architect",
			curriculumId: "curr_mech",
			curriculumUnitId: null,
		});

		const standaloneRes = await fetchMeta(standalone.id);
		assert.equal(standaloneRes.status, 200);
		assert.deepEqual(await standaloneRes.json(), {
			id: standalone.id,
			title: "Standalone Lesson",
			kind: "teach",
			curriculumId: null,
			curriculumUnitId: null,
		});

		const missingRes = await fetchMeta("chat_does_not_exist");
		assert.equal(missingRes.status, 404);
		assert.deepEqual(await missingRes.json(), { error: "Not found" });
	});
});

describe("AH-5 — Pure formatChatPillLabel & chatKindDisplayNoun helpers", () => {
	it("maps session kinds to display nouns and formats hydrated or fallback labels cleanly", () => {
		assert.equal(chatKindDisplayNoun("practice"), "Practice");
		assert.equal(chatKindDisplayNoun("curriculum-architect"), "Discuss");
		assert.equal(chatKindDisplayNoun("teach"), "Lesson");
		assert.equal(chatKindDisplayNoun(undefined), "Lesson");
		assert.equal(chatKindDisplayNoun("custom-mode"), "Lesson");

		assert.equal(formatChatPillLabel(undefined), "Lesson");
		assert.equal(formatChatPillLabel({ kind: "teach" }), "Lesson");
		assert.equal(formatChatPillLabel({ kind: "practice" }), "Practice");
		assert.equal(formatChatPillLabel({ kind: "curriculum-architect" }), "Discuss");
		assert.equal(formatChatPillLabel({ title: "   ", kind: "practice" }), "Practice");
		assert.equal(formatChatPillLabel({ title: "  Magnet Car Drill  ", kind: "practice" }), "Magnet Car Drill");
		assert.equal(formatChatPillLabel({ title: "Mechanics Studio", kind: "curriculum-architect" }), "Mechanics Studio");
		assert.equal(formatChatPillLabel({ title: "Inertia & Systems", kind: "teach" }), "Inertia & Systems");
	});
});

describe("AH-5 — resolveMarkdownReferenceOutcome uses ?view=meta for chat references", () => {
	it("calls /api/chats/[id]?view=meta (not ?view=stats) and handles 200 / 404 / 500", async () => {
		const requestedUrls: string[] = [];
		const chatRef: ParsedReference = {
			kind: "chat",
			chatId: "chat_prac_1",
			messageId: "msg_42",
			raw: "chat:chat_prac_1#msg_42",
		};

		const okOutcome = await resolveMarkdownReferenceOutcome(
			chatRef,
			(async (input: RequestInfo | URL) => {
				requestedUrls.push(String(input));
				return Response.json({ id: "chat_prac_1", title: "Magnet Car", kind: "practice" }, { status: 200 });
			}) as unknown as typeof fetch,
		);
		assert.deepEqual(requestedUrls, ["/api/chats/chat_prac_1?view=meta"]);
		assert.deepEqual(okOutcome, { ok: true, href: "/chat/chat_prac_1#message-msg_42" });

		const missingOutcome = await resolveMarkdownReferenceOutcome(
			chatRef,
			(async () => Response.json({ error: "Not found" }, { status: 404 })) as unknown as typeof fetch,
		);
		assert.equal(missingOutcome.ok, false);
		assert.equal(missingOutcome.kind, "missing");

		const errorOutcome = await resolveMarkdownReferenceOutcome(
			chatRef,
			(async () => Response.json({ error: "SQLITE_BUSY" }, { status: 500 })) as unknown as typeof fetch,
		);
		assert.equal(errorOutcome.ok, false);
		assert.equal(errorOutcome.kind, "error");
	});
});

describe("AH-5 — <MarkdownLink> hydrates [chat:...] pills with real titles and kind-aware tooltips", () => {
	afterEach(async () => {
		await domCleanup?.();
		domRestore?.();
		domCleanup = undefined;
		domRestore = undefined;
	});

	it("falls back cleanly before hydration and renders Practice, Discuss, and Lesson titles after hydration", async () => {
		const render = await setupDom();
		const chatMetas = new Map<string, ChatPillMeta>();
		const listeners = new Set<() => void>();
		const requested: string[] = [];

		const ctxValue = {
			onOpen: () => {},
			getChatMeta: (chatId: string) => chatMetas.get(chatId),
			requestChatLabel: (chatId: string) => {
				requested.push(chatId);
			},
			subscribeChatLabels: (fn: () => void) => {
				listeners.add(fn);
				return () => {
					listeners.delete(fn);
				};
			},
		};

		await render(
			<MarkdownReferenceContext value={ctxValue}>
				<MarkdownLink href="#ref-chat/chat_prac_1/msg_7">[Lesson]</MarkdownLink>
				<MarkdownLink href="#ref-chat/chat_prac_untitled">[Lesson]</MarkdownLink>
				<MarkdownLink href="#ref-chat/chat_discuss_1">[Lesson]</MarkdownLink>
				<MarkdownLink href="#ref-chat/chat_lesson_1">[Lesson]</MarkdownLink>
				<MarkdownLink href="#ref-chat/chat_unresolved">[Lesson]</MarkdownLink>
			</MarkdownReferenceContext>,
		);

		assert.deepEqual(requested, [
			"chat_prac_1",
			"chat_prac_untitled",
			"chat_discuss_1",
			"chat_lesson_1",
			"chat_unresolved",
		]);

		// Pre-hydration fallback stays clean and predictable.
		let pills = [...document.querySelectorAll<HTMLElement>('[data-testid="md-ref-pill"]')];
		assert.equal(pills.length, 5);
		assert.ok(pills.every((el) => el.textContent === "Lesson"));
		assert.ok(pills.every((el) => el.getAttribute("aria-label") === "Preview session"));
		assert.ok(pills.every((el) => el.getAttribute("title") === null));

		// Resolve metadata asynchronously via external store (zero context identity churn).
		await act(async () => {
			chatMetas.set("chat_prac_1", { title: "Unit 4.1 — Magnet Car Practice", kind: "practice" });
			chatMetas.set("chat_prac_untitled", { title: "", kind: "practice" });
			chatMetas.set("chat_discuss_1", { title: "Mechanics Curriculum", kind: "curriculum-architect" });
			chatMetas.set("chat_lesson_1", { title: "Unit 4.1 — Inertia & Systems", kind: "teach" });
			for (const listener of listeners) listener();
		});

		pills = [...document.querySelectorAll<HTMLElement>('[data-testid="md-ref-pill"]')];

		// 1. Hydrated Practice chat: real title + truncation + Practice preview tooltip (never "Lesson").
		assert.equal(pills[0]?.textContent, "Unit 4.1 — Magnet Car Practice");
		assert.notEqual(pills[0]?.textContent, "Lesson");
		assert.equal(pills[0]?.getAttribute("aria-label"), "Unit 4.1 — Magnet Car Practice — Preview practice");
		assert.match(pills[0]?.querySelector("span")?.className ?? "", /max-w-\[26ch\]/);
		assert.match(pills[0]?.querySelector("span")?.className ?? "", /truncate/);

		// 2. Untitled Practice chat: kind-aware fallback "Practice" (never "Lesson").
		assert.equal(pills[1]?.textContent, "Practice");
		assert.equal(pills[1]?.getAttribute("aria-label"), "Preview session");

		// 3. Hydrated Discuss (curriculum-architect) chat: real title + Discuss preview tooltip.
		assert.equal(pills[2]?.textContent, "Mechanics Curriculum");
		assert.equal(pills[2]?.getAttribute("aria-label"), "Mechanics Curriculum — Preview discuss");

		// 4. Hydrated Lesson chat: real title + Lesson preview tooltip.
		assert.equal(pills[3]?.textContent, "Unit 4.1 — Inertia & Systems");
		assert.equal(pills[3]?.getAttribute("aria-label"), "Unit 4.1 — Inertia & Systems — Preview lesson");

		// 5. Unresolved chat gracefully keeps fallback label.
		assert.equal(pills[4]?.textContent, "Lesson");
		assert.equal(pills[4]?.getAttribute("aria-label"), "Preview session");
	});
});

describe("AH-5 — Synchronous modal diagram prompt guidance", () => {
	it("documents synchronous inline diagrams in shared/20-question-tools.md, shared/40-formatting.md, and prober/10-probe-doctrine.md", () => {
		const questionTools = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "shared", "20-question-tools.md"),
			"utf8",
		);
		const formatting = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "shared", "40-formatting.md"),
			"utf8",
		);
		const probeDoctrine = fs.readFileSync(
			path.join(PATHS.root, "src", "agent", "prompts", "prober", "10-probe-doctrine.md"),
			"utf8",
		);

		assert.match(questionTools, /Synchronous inline diagrams/i);
		assert.match(questionTools, /Probing/i);
		assert.match(questionTools, /zero async wait/i);

		assert.match(formatting, /```tikz/);
		assert.match(formatting, /```mermaid/);

		assert.match(probeDoctrine, /Inline diagrams/i);
		assert.match(probeDoctrine, /`mermaid`/);
		assert.match(probeDoctrine, /`tikz`/);
		assert.match(probeDoctrine, /Probing/i);
	});
});
