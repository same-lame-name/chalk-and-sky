import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";
import { BUILTIN_ARTIFACT_TOOL_NAMES, reservedToolRendererNames } from "../components/plugin-renderer-meta.ts";
import { artifactRenderers } from "../components/artifacts/index.ts";
import { ToolContentResponse } from "../components/ai-elements/message.tsx";
import { HomeGreeting } from "../components/home/home-greeting.tsx";
import { SessionControlsPopover } from "../components/session-controls-popover.tsx";
import { LiveTeacherPresence } from "../components/teacher-presence.tsx";
import { ChatTranscript } from "../components/chat-transcript.tsx";
import { createWarmMinter } from "../components/dictation.tsx";
import type { ChatListItem, ModelsSettings } from "../src/core/index.ts";

describe("Frontend performance invariants (Item 2)", () => {
	it("keeps BUILTIN_ARTIFACT_TOOL_NAMES in 1:1 parity with artifactRenderers and reservedToolRendererNames()", () => {
		const metaSorted = [...BUILTIN_ARTIFACT_TOOL_NAMES].sort();
		const renderersSorted = Object.keys(artifactRenderers).sort();
		assert.deepEqual(metaSorted, renderersSorted);

		const reserved = new Set(reservedToolRendererNames());
		for (const name of BUILTIN_ARTIFACT_TOOL_NAMES) {
			assert.ok(reserved.has(name), `reservedToolRendererNames() missing ${name}`);
		}
	});

	it("memoizes ToolContentResponse to prevent redundant Markdown/KaTeX work inside ChainTableOverlay", () => {
		assert.equal(
			(ToolContentResponse as unknown as { $$typeof?: symbol }).$$typeof,
			Symbol.for("react.memo"),
		);
	});

	it("renders HomeGreeting immediately from SSR initialRows without returning empty/null", () => {
		const nowMs = Date.parse("2026-11-20T20:30:00Z");
		const initialRows: ChatListItem[] = [
			{
				id: "chat_ssr_1",
				title: "Dijkstra shortest paths",
				kind: "teach",
				createdAt: new Date(nowMs - 3600_000).toISOString(),
				updatedAt: new Date(nowMs - 1800_000).toISOString(),
				messageCount: 12,
				phase: "teach",
				pendingQuestion: false,
				pendingProblem: false,
				busy: false,
				compacting: false,
			},
		];
		const html = renderWithInteractionLayers(
			<HomeGreeting initialRows={initialRows} nowMs={nowMs} greetingOverride="Good evening." />,
		);
		assert.ok(html.length > 0);
		assert.ok(html.includes("Good evening."));
		assert.ok(html.includes("Dijkstra shortest paths"));
	});

	it("renders active model pill immediately on SessionControlsPopover when SSR initialModels is provided (no 'Choose teacher' flash)", () => {
		const initialModels: ModelsSettings = {
			strong: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" },
			cheap: { model: { provider: "anthropic", id: "claude-haiku-3-5" }, thinkingLevel: "minimal" },
		};
		const html = renderWithInteractionLayers(
			<SessionControlsPopover
				chatId="chat_1"
				kind="teach"
				initialModels={initialModels}
				initialChatSettings={{ settings: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinkingLevel: "high" } }}
			/>,
		);
		assert.match(html, /Claude Sonnet 4/);
		assert.doesNotMatch(html, /Choose teacher/);
	});

	it("renders LiveTeacherPresence leaf status when liveActive and submitted", () => {
		const html = renderWithInteractionLayers(
			<LiveTeacherPresence
				liveActive={true}
				turnStartedAt={Date.now() - 1000}
				lastFrameAt={Date.now() - 500}
				status="submitted"
				turnInFlight={true}
				evaluating={false}
				compacting={false}
				kind="teach"
				phase="teach"
				messages={[]}
				nativeActivities={[]}
				waitingPermission={false}
			/>,
		);
		assert.match(html, /data-testid="teacher-presence"/);
	});

	it("memoizes ChatTranscript and reuses warm STT tokens across mounts within TTL", async () => {
		assert.equal(
			(ChatTranscript as unknown as { $$typeof?: symbol }).$$typeof,
			Symbol.for("react.memo"),
		);
		let mintCalls = 0;
		let nowMs = 1_000_000;
		const minter = createWarmMinter(
			async () => `tok_${++mintCalls}`,
			() => nowMs,
			180_000,
		);
		const first = await minter.mint();
		nowMs += 30_000;
		const second = await minter.mint();
		assert.equal(first, "tok_1");
		assert.equal(second, "tok_1");
		assert.equal(mintCalls, 1);
	});
});
