/**
 * WS-6 Curriculum Phase 0 Rails regression & contract pins:
 * 1. `INTERNAL_SESSION_MODE_IDS` + `isInternalSessionMode()` (`src/core/session-modes.ts`),
 *    `ChatStore.listChats()` default exclusion + `includeInternal` / explicit `kind` / `excludeKinds`,
 *    and `resolveSessionModeGate()` bypass for internal modes.
 * 2. `ARCHITECT_SHARED_FRAGMENTS` rail (`src/agent/prompt-segments.ts`) +
 *    `next.config.ts` runtime prompt markdown standalone tracing.
 * 3. Composable `BoardTitleBlock` `breadcrumb` slot (zero DOM delta when omitted)
 *    and responsive `NarrowRoomNav` (no hardcoded `grid-cols-3`, `h-11` touch targets).
 * 4. Explicit `<EmbeddedChat header={...} />` variant alongside `<Chat />`
 *    (no boolean prop proliferation, `vercel-composition-patterns` compliant).
 * 5. `registerPostTurnHook()` / `dispatchPostTurnHooks()` error isolation (sync & async)
 *    and unsubscribe semantics.
 */

import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import Link from "next/link";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";

import { PATHS } from "../config.ts";
import {
	INTERNAL_SESSION_MODE_IDS,
	isInternalSessionMode,
	isSessionModeActive,
} from "../src/core/session-modes.ts";
import { closeWorkbenchDbsUnder } from "../src/store/sqlite/db.ts";
import { chatStore } from "../src/store/chats.ts";
import { resolveSessionModeGate } from "../src/server/plugins.ts";
import {
	dispatchPostTurnHooks,
	registerPostTurnHook,
	type PostTurnEvent,
} from "../src/server/turn-stream.ts";
import { ARCHITECT_SHARED_FRAGMENTS, listSourceSegments } from "../src/agent/prompt-segments.ts";
import { BoardTitleBlock } from "../components/board/board-header.tsx";
import { NarrowRoomNav } from "../components/sidebar/room-rail-connected.tsx";
import { Chat, EmbeddedChat } from "../components/chat.tsx";

describe("WS-6 — INTERNAL_SESSION_MODE_IDS, listChats filtering & mode gate", () => {
	const tempDirs: string[] = [];
	const origDataDir = PATHS.data;
	const addedInternalIds: string[] = [];

	afterEach(() => {
		for (const id of addedInternalIds.splice(0)) {
			INTERNAL_SESSION_MODE_IDS.delete(id);
		}
		(PATHS as { data: string }).data = origDataDir;
		for (const dir of tempDirs.splice(0)) {
			closeWorkbenchDbsUnder(dir);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("excludes INTERNAL_SESSION_MODE_IDS from listChats() by default and allows opt-in via includeInternal or explicit kind", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ws6-internal-modes-"));
		tempDirs.push(dir);
		(PATHS as { data: string }).data = dir;

		const internalKind = "curriculum-architect";
		INTERNAL_SESSION_MODE_IDS.add(internalKind);
		addedInternalIds.push(internalKind);

		assert.equal(isInternalSessionMode(internalKind), true);
		assert.equal(isInternalSessionMode("teach"), false);
		assert.equal(isSessionModeActive(internalKind, []), true);
		assert.deepEqual(await resolveSessionModeGate(internalKind, "continue"), { allowed: true });

		const teachChat = chatStore.createChat("Linear Algebra", "teach");
		const practiceChat = chatStore.createChat("Eigenvalue Drills", "practice");
		const architectChat = chatStore.createChat("Draft Path Architect", internalKind);

		const defaultList = chatStore.listChats();
		assert.deepEqual(
			new Set(defaultList.map((c) => c.id)),
			new Set([teachChat.id, practiceChat.id]),
			"internal modes never leak into default listChats()",
		);

		const withInternal = chatStore.listChats({ includeInternal: true });
		assert.deepEqual(
			new Set(withInternal.map((c) => c.id)),
			new Set([teachChat.id, practiceChat.id, architectChat.id]),
		);

		const explicitKind = chatStore.listChats({ kind: internalKind });
		assert.deepEqual(
			explicitKind.map((c) => c.id),
			[architectChat.id],
		);

		const excludedPractice = chatStore.listChats({ excludeKinds: ["practice"] });
		assert.deepEqual(
			excludedPractice.map((c) => c.id),
			[teachChat.id],
		);

		// Unscoped message & side-thread searches must also exclude INTERNAL_SESSION_MODE_IDS
		const now = Date.now();
		const nowIso = new Date(now).toISOString();
		chatStore.saveMessages(teachChat.id, [
			{
				id: "m_teach",
				role: "user",
				content: "Spectral theorem uniqueness token xylophone.",
				timestamp: now,
			},
		]);
		chatStore.saveMessages(architectChat.id, [
			{
				id: "m_arch",
				role: "user",
				content: "Internal architect draft token xylophone.",
				timestamp: now,
			},
		]);
		chatStore.updateSideChats(architectChat.id, () => [
			{
				id: "st_arch",
				open: true,
				anchor: {
					messageId: "m_arch",
					partId: "m_arch-t0",
					blockIndex: 0,
					blockText: "draft",
				},
				messages: [
					{
						id: "sm_arch",
						role: "assistant",
						text: "Internal side thread token xylophone.",
						at: nowIso,
					},
				],
				createdAt: nowIso,
			},
		]);

		assert.ok(chatStore.searchAllMessages, "chatStore.searchAllMessages is defined");
		assert.ok(chatStore.searchSideMessages, "chatStore.searchSideMessages is defined");
		const unscopedHits = chatStore.searchAllMessages("xylophone");
		assert.deepEqual(
			unscopedHits.map((h) => h.chatId),
			[teachChat.id],
			"unscoped searchAllMessages excludes internal session modes",
		);
		assert.deepEqual(
			chatStore.searchSideMessages("xylophone"),
			[],
			"unscoped searchSideMessages excludes internal session modes",
		);
		// Explicit chatIds scope still opts in when a caller intentionally queries an internal session
		const scopedHits = chatStore.searchAllMessages("xylophone", { chatIds: [architectChat.id] });
		assert.deepEqual(scopedHits.map((h) => h.chatId), [architectChat.id]);
	});
});

describe("WS-6 — ARCHITECT_SHARED_FRAGMENTS rail & standalone prompt tracing", () => {
	it("composes curated ARCHITECT_SHARED_FRAGMENTS in L1→L2→L3 order for curriculum-architect without altering existing modes", () => {
		const architectSegments = listSourceSegments("curriculum-architect");
		assert.equal(architectSegments[0]?.path, "curriculum-architect/00-posture-gate.md");
		const sharedNames = architectSegments
			.filter((s) => s.shared)
			.map((s) => s.path.replace(/^shared\//, ""));
		const expectedShared: string[] = [...ARCHITECT_SHARED_FRAGMENTS];
		assert.deepEqual(sharedNames, expectedShared);
		assert.ok(sharedNames.includes("29-study-materials.md"));
		assert.ok(sharedNames.includes("30-learner-files.md"));
		assert.ok(!sharedNames.includes("16-mental-model.md"));
		assert.ok(!sharedNames.includes("20-question-tools.md"));
		assert.ok(!sharedNames.includes("22-tool-prerequisites.md"));
		assert.ok(architectSegments.every((s) => s.path !== "system-prompt.md"));

		// Existing teacher/prober/practice prompts stay intact
		const teacherPaths = listSourceSegments("teacher").map((s) => s.path);
		assert.equal(teacherPaths[0], "system-prompt.md");
		const practicePaths = listSourceSegments("practice").map((s) => s.path);
		assert.ok(practicePaths.includes("shared/40-formatting.md"));
	});

	it("traces src/agent/prompts/**/*.md in next.config.ts outputFileTracingIncludes", () => {
		const nextConfigSrc = fs.readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
		assert.ok(
			nextConfigSrc.includes('"src/agent/prompts/**/*.md"'),
			"next.config.ts must trace all runtime prompt markdown directories into standalone builds",
		);
	});
});

describe("WS-6 — Composable BoardTitleBlock breadcrumb, responsive NarrowRoomNav & explicit EmbeddedChat", () => {
	it("BoardTitleBlock omits breadcrumb wrapper when absent and renders it above title when provided", () => {
		const withoutBreadcrumb = renderToStaticMarkup(
			<BoardTitleBlock title={<span>Linear Algebra</span>} phase={<span>Lesson</span>} />,
		);
		assert.ok(!withoutBreadcrumb.includes("data-board-breadcrumb"));

		const withBreadcrumb = renderToStaticMarkup(
			<BoardTitleBlock
				breadcrumb={<Link href="/curricula/c_1">Dynamic Programming › Knapsack</Link>}
				title={<span>Knapsack Lesson</span>}
				phase={<span>Lesson</span>}
			/>,
		);
		const doc = parseHTML(withBreadcrumb).document;
		const crumb = doc.querySelector("[data-board-breadcrumb]");
		assert.ok(crumb, "breadcrumb slot renders when provided");
		assert.equal(crumb.textContent, "Dynamic Programming › Knapsack");
		assert.ok(
			withBreadcrumb.indexOf("data-board-breadcrumb") < withBreadcrumb.indexOf("Knapsack Lesson"),
			"breadcrumb renders above the board title",
		);
	});

	it("NarrowRoomNav uses responsive auto-fit grid without hardcoded grid-cols-3 and keeps 44px touch targets", () => {
		const html = renderToStaticMarkup(
			<NarrowRoomNav
				pathname="/"
				sheet={null}
				activeThemeMode="light"
				onClose={() => {}}
				onNavigate={() => {}}
				onToggleSheet={() => {}}
				onSwitchLights={() => {}}
				onOpenSettings={() => {}}
			/>,
		);
		const nav = parseHTML(html).document.querySelector('[data-testid="narrow-room-nav"]');
		assert.ok(nav);
		const cls = nav.getAttribute("class") ?? "";
		assert.ok(!cls.includes("grid-cols-3"), "hardcoded grid-cols-3 replaced with flexible responsive layout");
		assert.ok(cls.includes("grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]"));
		const buttons = [...nav.querySelectorAll("button")];
		assert.ok(buttons.length >= 6);
		assert.ok(buttons.every((b) => (b.getAttribute("class") ?? "").includes("h-11")), "all mobile buttons keep 44px touch height");
	});

	it("exports explicit EmbeddedChat alongside standalone Chat without boolean embedded prop proliferation", () => {
		assert.equal(typeof Chat, "function");
		assert.equal(typeof EmbeddedChat, "function");
		const chatSrc = fs.readFileSync(new URL("../components/chat.tsx", import.meta.url), "utf8");
		assert.doesNotMatch(chatSrc, /\bembedded\s*\?:/, "no boolean embedded prop on Chat");
		assert.match(chatSrc, /export function EmbeddedChat\(/);
		assert.match(chatSrc, /containerClassName=\{containerClassName \?\? "flex h-dvh"\}/);
		assert.match(chatSrc, /containerClassName=\{cn\("flex h-full min-h-0", className\)\}/);
	});
});

describe("WS-6 — Post-persistTurn lifecycle hook registry", () => {
	it("invokes registered hooks, supports unsubscribe, and isolates sync throws and async rejections", async () => {
		const received: string[] = [];
		const origError = console.error;
		const logged: unknown[][] = [];
		console.error = (...args: unknown[]) => {
			logged.push(args);
		};

		const unsubThrow = registerPostTurnHook(() => {
			throw new Error("sync hook boom");
		});
		const unsubReject = registerPostTurnHook(async () => {
			throw new Error("async hook boom");
		});
		const unsubGood = registerPostTurnHook((ev) => {
			received.push(`${ev.chatId}:${ev.kind ?? "teach"}:${ev.isAborted}`);
		});

		try {
			const event: PostTurnEvent = {
				chatId: "chat_test_hook",
				kind: "practice",
				record: null,
				stamped: [],
				isAborted: false,
			};
			assert.doesNotThrow(() => dispatchPostTurnHooks(event));
			// Allow async rejection handler to flush
			await new Promise((r) => setTimeout(r, 10));

			assert.deepEqual(received, ["chat_test_hook:practice:false"]);
			assert.ok(logged.length >= 2, "isolated hook failures are logged without crashing the turn");

			unsubGood();
			dispatchPostTurnHooks({ ...event, chatId: "chat_after_unsub" });
			await new Promise((r) => setTimeout(r, 10));
			assert.deepEqual(received, ["chat_test_hook:practice:false"], "unsubscribed hook stops receiving events");
		} finally {
			unsubThrow();
			unsubReject();
			unsubGood();
			console.error = origError;
		}
	});
});
