import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PermissionCardView } from "../components/acp-permission-prompt.tsx";
import { VOICE } from "../components/teacher-voice.ts";
import type { AntigravityPermissionPrompt } from "../src/core/index.ts";

const runPrompt: AntigravityPermissionPrompt = {
	id: "perm-run",
	chatId: "c1",
	toolName: "run_command",
	rawToolName: "run_command",
	title: "Compile your solution and run it against the brute force",
	argsPreview: "g++ -std=c++17 sol.cpp && ./sol",
	createdAt: 1,
};

const readPrompt: AntigravityPermissionPrompt = {
	id: "perm-read",
	chatId: "c1",
	toolName: "read_file",
	rawToolName: "read_file",
	title: "Look through your notes on probability",
	argsPreview: "~/notes/probability/",
	createdAt: 1,
};

describe("PermissionCardView (Item 2)", () => {
	it("orders buttons No · Allow for this lesson · Allow once (ink rightmost)", () => {
		const html = renderToStaticMarkup(<PermissionCardView prompt={runPrompt} autoFocus={false} onDecide={() => {}} />);
		const noIdx = html.indexOf('data-testid="acp-permission-deny"');
		const sessionIdx = html.indexOf('data-testid="acp-permission-allow-session"');
		const onceIdx = html.indexOf('data-testid="acp-permission-allow-once"');
		assert.ok(noIdx !== -1 && sessionIdx !== -1 && onceIdx !== -1);
		assert.ok(noIdx < sessionIdx && sessionIdx < onceIdx, "No < Allow for this lesson < Allow once");
		assert.ok(html.includes('data-testid="acp-permission-allow-once" data-slot="button" data-variant="ink"') || /data-variant="ink"[^>]*data-testid="acp-permission-allow-once"|data-testid="acp-permission-allow-once"[^>]*data-variant="ink"/.test(html));
	});

	it("shows caution underline + risky focus hint for run_command, and read-only line + hint for read_file", () => {
		const runHtml = renderToStaticMarkup(<PermissionCardView prompt={runPrompt} autoFocus={false} onDecide={() => {}} />);
		assert.ok(runHtml.includes('data-teacher-mark="caution"'));
		assert.ok(runHtml.includes(VOICE.permission.hintRisky));
		assert.ok(!runHtml.includes(VOICE.permission.readOnly));

		const readHtml = renderToStaticMarkup(<PermissionCardView prompt={readPrompt} autoFocus={false} onDecide={() => {}} />);
		assert.ok(readHtml.includes('data-testid="acp-permission-readonly"'));
		assert.ok(readHtml.includes(VOICE.permission.readOnly));
		assert.ok(readHtml.includes(VOICE.permission.hintRead));
		assert.ok(!readHtml.includes('data-teacher-mark="caution"'));
	});

	it("renders prompt.title as the reason when present and omits it when absent", () => {
		const withTitle = renderToStaticMarkup(<PermissionCardView prompt={runPrompt} autoFocus={false} onDecide={() => {}} />);
		assert.ok(withTitle.includes('data-testid="acp-permission-reason"'));
		assert.ok(withTitle.includes(runPrompt.title!));

		const withoutTitle = renderToStaticMarkup(
			<PermissionCardView prompt={{ ...runPrompt, title: undefined }} autoFocus={false} onDecide={() => {}} />,
		);
		assert.ok(!withoutTitle.includes('data-testid="acp-permission-reason"'));
	});
});
