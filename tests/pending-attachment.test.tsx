import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { preparePluginSubmissionInterceptor, type PluginPendingAttachment } from "../src/core/index.ts";
import { AttachmentTray } from "../components/attachment-tray.tsx";

describe("AttachmentTray & interceptor contract", () => {
	it("returns null when no attachments exist", () => {
		assert.equal(renderToStaticMarkup(<AttachmentTray pluginAttachments={[]} />), "");
	});

	it("renders miniature thumbnail, label, edit affordance, and remove control", () => {
		const attachments: PluginPendingAttachment[] = [
			{
				id: "drawing-pad:sketch",
				label: "Sketch attached",
				thumbnailDataUrl: "data:image/png;base64,AA==",
				onOpen: () => {},
				onRemove: () => {},
			},
		];
		const html = renderToStaticMarkup(<AttachmentTray pluginAttachments={attachments} />);
		assert.ok(html.includes('data-testid="pending-attachment-strip"'));
		assert.ok(html.includes('data-testid="pending-attachment-chip"'));
		assert.ok(html.includes('data-testid="pending-attachment-open"'));
		assert.ok(html.includes('data-testid="pending-attachment-remove"'));
		assert.ok(html.includes("Sketch attached"));
		assert.ok(html.includes("Edit"));
		assert.ok(html.includes("data:image/png;base64,AA=="));
	});

	it("preserves optional pendingAttachment callback in preparePluginSubmissionInterceptor", () => {
		const prepared = preparePluginSubmissionInterceptor({
			id: "drawing",
			pendingAttachment: () => ({ id: "sketch", label: "Sketch attached" }),
			intercept: () => null,
		});
		assert.equal(typeof prepared.pendingAttachment, "function");
		assert.throws(() =>
			preparePluginSubmissionInterceptor({
				id: "bad",
				pendingAttachment: "not-a-fn" as never,
				intercept: () => null,
			}),
		);
	});
});
