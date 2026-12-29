import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import {
	AttachmentDraftProvider,
	useOptionalAttachmentDraft,
} from "../components/platform/attachment-draft-context.tsx";
import {
	ChatSessionComposer,
	ComposerPrimitives,
	HomeComposer,
	SkyComposer,
} from "../components/platform/composer.tsx";
import { AttachmentTray } from "../components/attachment-tray.tsx";
import { QuestionDock } from "../components/question-dock.tsx";
import { PracticeDock } from "../components/practice-dock.tsx";
import { ReadingThinkingField } from "../components/reading-thinking.tsx";
import type { AttachmentDraftController } from "../components/use-attachment-draft.ts";
import type { StagedAttachment } from "../src/core/index.ts";

const docFor = (node: React.ReactNode) =>
	parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;

function makeController(overrides: Partial<AttachmentDraftController> = {}): AttachmentDraftController {
	const items: StagedAttachment[] = overrides.items ? [...overrides.items] : [
		{
			id: "img1",
			kind: "image",
			name: "graph-sketch.png",
			sizeBytes: 2048,
			status: "ready",
			thumbnailUrl: "blob:preview-1",
			image: { type: "image", mimeType: "image/png", data: "AAAA" },
		},
	];
	const readyItems = items.filter((item) => item.status === "ready");
	return {
		items,
		readyItems,
		busy: items.some((item) => item.status === "preparing"),
		hasReadyItems: readyItems.length > 0,
		notice: "",
		noticeSeq: 0,
		highlightedId: null,
		announcement: "",
		ingestFiles: () => {},
		ingestFolderPath: () => {},
		remove: () => {},
		clear: () => {},
		dismissNotice: () => {},
		replaceAll: () => {},
		...overrides,
	};
}

describe("Phase 2A — AttachmentDraftProvider ({ state, actions, meta })", () => {
	it("lifts staged attachments into AttachmentTray, QuestionDock, PracticeDock, ReadingThinkingField, and ChatSessionComposer without prop drilling", () => {
		const controller = makeController();

		const trayDoc = docFor(
			<AttachmentDraftProvider controller={controller} onPreview={() => {}} onAnnotate={() => {}}>
				<AttachmentTray />
			</AttachmentDraftProvider>,
		);
		assert.ok(trayDoc.querySelector('[data-testid="attachment-tray"]'));
		assert.equal(trayDoc.querySelectorAll('[data-testid="attachment-tray-chip"]').length, 1);
		assert.equal(trayDoc.querySelectorAll('[data-testid="attachment-tray-annotate"]').length, 1);
		assert.match(trayDoc.body.textContent ?? "", /graph-sketch\.png/);

		const questionDoc = docFor(
			<AttachmentDraftProvider controller={controller}>
				<QuestionDock
					toolName="explain"
					toolCallId="tc-ctx-1"
					input={{ question: "Explain the invariant.", details: "", correctAnswer: "Because parity holds." }}
					expanded
					onExpand={() => {}}
					onSubmit={() => {}}
				/>
			</AttachmentDraftProvider>,
		);
		assert.ok(questionDoc.querySelector('[data-testid="attach-files"]'), "QuestionDock reads attach action from provider");
		assert.ok(questionDoc.querySelector('[data-testid="attachment-tray"]'), "QuestionDock renders staged items from provider");
		const questionSubmit = questionDoc.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(questionSubmit.disabled, false, "text-mode QuestionDock enables submit from lifted ready attachment");

		const practiceDoc = docFor(
			<AttachmentDraftProvider controller={controller}>
				<PracticeDock
					problemCallId="prob-ctx-1"
					input={{ statement: "Prove there are infinitely many primes." }}
					expanded
					onExpand={() => {}}
					onSubmit={() => {}}
					attachmentSlot={<AttachmentTray />}
				/>
			</AttachmentDraftProvider>,
		);
		assert.ok(practiceDoc.querySelector('[data-testid="attach-files"]'), "PracticeDock reads attach action from provider");
		assert.ok(practiceDoc.querySelector('[data-testid="attachment-tray"]'), "PracticeDock AttachmentTray reads items from provider");
		const practiceSend = practiceDoc.querySelector<HTMLButtonElement>('[data-testid="practice-send"]')!;
		assert.equal(practiceSend.disabled, false, "PracticeDock enables hand-back from lifted ready attachment");

		const readingDoc = docFor(
			<AttachmentDraftProvider controller={controller}>
				<ReadingThinkingField
					value=""
					revision={0}
					onChange={() => {}}
					claim
					attachmentSlot={<AttachmentTray compact />}
				/>
			</AttachmentDraftProvider>,
		);
		assert.ok(readingDoc.querySelector('[data-testid="attach-files"]'));
		assert.ok(readingDoc.querySelector('[data-testid="attachment-tray"]'));
	});

	it("suppresses attachments cleanly when meta.enabled is false or meta.dropDisabled is true", () => {
		const controller = makeController();
		const disabledDoc = docFor(
			<AttachmentDraftProvider controller={controller} enabled={false} dropDisabledReason="Arena sessions don't accept file attachments.">
				<AttachmentTray />
				<QuestionDock
					toolName="explain"
					toolCallId="tc-ctx-2"
					input={{ question: "Explain.", details: "", correctAnswer: "A" }}
					expanded
					onExpand={() => {}}
					onSubmit={() => {}}
				/>
			</AttachmentDraftProvider>,
		);
		assert.equal(disabledDoc.querySelector('[data-testid="attachment-tray"]'), null);
		assert.equal(disabledDoc.querySelector('[data-testid="attach-files"]'), null);
		const submit = disabledDoc.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(submit.disabled, true);
	});

	it("exposes optional context safely as null outside a provider", () => {
		let seen: unknown = "unset";
		function Probe() {
			seen = useOptionalAttachmentDraft();
			return null;
		}
		renderToStaticMarkup(<Probe />);
		assert.equal(seen, null);
	});
});

describe("Phase 2A — Compound ComposerPrimitives & explicit variants", () => {
	it("composes custom layouts cleanly via ComposerPrimitives without boolean-mode props", () => {
		const editorRef = { current: null };
		const doc = docFor(
			<ComposerPrimitives.Provider
				state={{ value: "Hello", busy: false, submitting: false, canSend: true, nextProblem: false, attachmentsBusy: false }}
				actions={{ onChange: () => {}, onSend: () => {}, onStop: () => {} }}
				meta={{
					editorRef,
					placeholder: "Custom placeholder…",
					submitAriaLabel: "Dispatch",
					defaultDropTarget: false,
					fileInsertion: false,
					singleLine: false,
					attachmentMode: "chat",
					hasLeadingChrome: true,
				}}
			>
				<ComposerPrimitives.Tray>
					<div data-testid="custom-tray">Tray</div>
				</ComposerPrimitives.Tray>
				<ComposerPrimitives.Frame>
					<ComposerPrimitives.Holder />
					<ComposerPrimitives.Input />
					<ComposerPrimitives.Instruments>
						<ComposerPrimitives.Attach />
						<ComposerPrimitives.Submit />
					</ComposerPrimitives.Instruments>
				</ComposerPrimitives.Frame>
			</ComposerPrimitives.Provider>,
		);
		assert.ok(doc.querySelector('[data-testid="custom-tray"]'));
		assert.ok(doc.querySelector('[data-testid="chalk-holder"]'));
		assert.ok(doc.querySelector('[data-testid="composer"]'));
		assert.ok(doc.querySelector('button[aria-label="Dispatch"]'));
	});

	it("ChatSessionComposer reads lifted ready attachments and forwards submitting state", () => {
		const controller = makeController();
		const html = renderToStaticMarkup(
			<AttachmentDraftProvider controller={controller}>
				<ChatSessionComposer
					busy={false}
					submitting
					value=""
					revision={0}
					onChange={() => {}}
					onSend={() => {}}
					onStop={() => {}}
					sendAllowed
					dictationActive={false}
					attachmentSlot={<AttachmentTray />}
				/>
			</AttachmentDraftProvider>,
		);
		assert.ok(html.includes('data-testid="attachment-tray"'));
		assert.ok(html.includes('data-testid="braille-spinner"') || html.includes('aria-busy="true"'));
	});

	it("HomeComposer and SkyComposer render explicit, self-documenting variants", () => {
		const homeDoc = docFor(
			<HomeComposer
				submitting={false}
				value=""
				onChange={() => {}}
				onSend={() => {}}
				canSend={false}
				modeSwitchSlot={<div data-testid="home-modes">Lesson · Practice</div>}
				placeholder="What do you want to explore?"
			/>,
		);
		assert.ok(homeDoc.querySelector('[data-testid="home-modes"]'));
		assert.ok(homeDoc.querySelector('button[aria-label="Start lesson"]'));

		const skyDoc = docFor(
			<SkyComposer
				value=""
				onChange={() => {}}
				onJumpToTopMatch={() => {}}
				canJump={false}
				placeholder="Search your sky…"
				onStageFiles={() => {}}
			/>,
		);
		assert.ok(skyDoc.querySelector('[data-testid="import-notes"]'));
		assert.ok(skyDoc.querySelector('button[aria-label="Jump to idea"]'));
	});
});
