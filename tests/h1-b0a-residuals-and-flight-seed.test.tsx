import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { SessionModel } from "../components/room/session-model.ts";
import { serializeSessionSeed, parseSessionSeed, type SessionSeed } from "../components/session-seed.ts";
import { computeMenuPlacement } from "../components/menu-shell.tsx";
import { SideThreadBody } from "../components/side-thread.tsx";
import type { LhMessage } from "../src/core/index.ts";
import * as fs from "node:fs";
import * as path from "node:path";

function userMsg(id: string, text: string): LhMessage {
	return { id, role: "user", content: text, timestamp: 1000 };
}

function asstMsg(id: string, text: string): LhMessage {
	return {
		id,
		role: "assistant",
		api: "openai-completions",
		provider: "openai",
		model: "gpt-4o",
		content: [{ type: "text", text }],
		stopReason: "stop",
		timestamp: 2000,
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	};
}

describe("Stage H-1.3 & H-1.4 — B-0A Residuals & React Flight Seed Boundary", () => {
	it("SessionModel.setMessages preserves windowOldestSeq and hasMore when preserveWindowStart + oldestSeq are provided", () => {
		const metaEvents: Array<{ oldestSeq: number; hasMore: boolean }> = [];
		const model = new SessionModel({
			chatId: "c_win",
			initialMessages: [userMsg("m_1", "Hello")],
			onWindowMetadata: (meta) => metaEvents.push({ oldestSeq: meta.oldestSeq, hasMore: meta.hasMore }),
		});

		model.setMessages(
			[userMsg("m_60", "Anchored message"), asstMsg("m_61", "Reply")],
			undefined,
			undefined,
			undefined,
			{ preserveWindowStart: true, oldestSeq: 60 },
		);

		assert.deepEqual(metaEvents.at(-1), { oldestSeq: 60, hasMore: true });
	});

	it("SessionModel.appendMessages (#1652) defers generated assistant steps while a turn is unsettled/streaming", () => {
		const initial = [userMsg("m_1", "Hi")];
		const model = new SessionModel({ chatId: "c_1652", initialMessages: initial });
		// Simulate an active streaming assistant in tail
		model.applyWireEvent({
			type: "message_start",
			message: { ...asstMsg("m_live", ""), stopReason: "pending", content: [{ type: "thinking", thinking: "Working..." }] },
		});
		const incoming: LhMessage[] = [
			userMsg("m_1", "Hi"),
			userMsg("m_2", "Write-ahead follow-up"),
			asstMsg("m_saved_step", "Persisted assistant step"),
		];
		model.adoptRecord(incoming);
		// Canonical base adopts write-ahead user message m_2, NOT the saved assistant step while live tail is unsettled.
		assert.deepEqual(
			model.getState().canonicalMessages.map((m) => m.id),
			["m_1", "m_2"],
		);
	});

	it("EmbeddedChat SideThreadBody omits Pin to side when onExpand is omitted and Chat.tsx gates EmbeddedChat", () => {
		const html = renderToStaticMarkup(
			React.createElement(SideThreadBody, {
				state: {
					threadId: "side_1",
					segmentId: "m_1",
					messages: [],
					answering: false,
					streamText: "",
					mode: "popover",
					anchor: { kind: "composer" },
				},
				chatId: "c_emb",
				onAsk: async () => true,
				onStop: () => {},
				onExpand: undefined,
				onFloat: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(html.includes("Pin to side"), false, "Embedded popover must not render Pin to side");
		assert.equal(html.includes("Dock side conversation"), false);

		const chatSrc = fs.readFileSync(path.resolve(import.meta.dirname, "../components/chat.tsx"), "utf8");
		assert.match(chatSrc, /allowSideThreadExpand=\{false\}/);
		assert.match(chatSrc, /onExpand=\{allowSideThreadExpand \? m\.citations\.sideThread\.expand : undefined\}/);

		const stageSrc = fs.readFileSync(
			path.resolve(import.meta.dirname, "../components/platform/use-transcript-stage.ts"),
			"utf8",
		);
		assert.match(
			stageSrc,
			/!cur\.expectNewAnchor && !cur\.revealInPlace && !cur\.targetSubmissionAnchor && frames >= 7/,
		);
	});

	it("DockOverlay / dock-height / MenuShell never emit NaN right CSS values", () => {
		const placement = computeMenuPlacement(
			{ top: Number.NaN, bottom: Number.NaN, left: Number.NaN, right: Number.NaN },
			{ width: 1024, height: 768 },
			200,
			"down",
			"right",
		);
		assert.equal(Number.isFinite(placement.style.right), true);
		assert.equal(Number.isFinite(placement.style.top), true);
		assert.equal(Number.isFinite(placement.maxHeight), true);

		const dockOverlaySrc = fs.readFileSync(
			path.resolve(import.meta.dirname, "../components/dock-overlay.tsx"),
			"utf8",
		);
		assert.match(dockOverlaySrc, /Number\.isFinite\(sbInset\) \? sbInset : 0/);
	});

	it("#1662 serializeSessionSeed / parseSessionSeed round-trips unpaired surrogates and chat seed metadata cleanly", () => {
		const unpaired = "Before \uD83D after";
		const seed: SessionSeed = {
			chatId: "chat_flight_1",
			title: `Lesson ${unpaired}`,
			kind: "teach",
			initialPluginDisabled: false,
			initialMessages: [userMsg("m_1", unpaired)],
			initialHasMore: true,
			initialOldestSeq: 40,
			initialTotalMessages: 60,
			initialPrefixPhase: "teach",
			initialPlanFallback: null,
			initialTurns: [],
			initialPricing: { cost: 0, unpriced: 0, turnCosts: {} },
			initialSideChats: [],
			initialJobs: [],
			initialPendingPermissions: [],
			initialConfigured: true,
			initialChatSettingsSeeded: true,
			initiallyInFlight: false,
			initiallyCompacting: false,
			initialCompanionOpen: null,
			initialCompanionWidthPx: null,
		};
		const wire = serializeSessionSeed(seed);
		const parsed = parseSessionSeed(wire);
		assert.equal(parsed.chatId, seed.chatId);
		assert.equal(parsed.title, seed.title);
		assert.equal(parsed.initialOldestSeq, 40);
		assert.equal((parsed.initialMessages[0] as { content: string }).content, unpaired);
	});
});
