import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import {
	ActivityDisclosureProvider,
	BoardActivityDrawer,
	BoardActivityGroup,
	BoardActivityRow,
	BoardActivitySealedDrawer,
	BoardActivityStepList,
} from "../components/board-activity-row.tsx";
import { AnsweredCard } from "../components/answered-card.tsx";
import { ChatTranscript } from "../components/chat-transcript.tsx";
import { PdfBriefCard, ResearchBriefCard } from "../components/artifacts/job-card.tsx";
import { ProbeDoneCard } from "../components/artifacts/probe-done-card.tsx";
import { GraphContextCard } from "../components/graph-context-card.tsx";
import { CITATION_HIGHLIGHT_CSS } from "../components/citation-source.ts";
import { SideEntryPill } from "../components/side-thread.tsx";
import { JobsContext } from "../components/jobs-context.ts";
import { MessageContent } from "../components/ai-elements/message.tsx";
import { Fold } from "../components/fold.tsx";
import {
	buildAnswer,
	buildSubagentSteer,
	normalizeOptions,
	projectView,
	resolveCorrect,
	sideEntryPoints,
	type JobRecord,
	type LhMessage,
	type QuestionData,
} from "../src/core/index.ts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

describe("Initiative 19 Phase 2 — Unified <BoardActivityRow /> primitive", () => {
	it("renders upright --font-ui fluid sizing, pointer-aware min-height, 3-zone flex, zero parentheses, and data-transcript-anchor across all states", () => {
		const activeHtml = renderToStaticMarkup(
			<BoardActivityRow
				state="active"
				label="Thinking about where to start…"
				meta="12s"
				onStop={() => {}}
			/>,
		);
		assert.match(activeHtml, /data-board-activity-row=""/);
		assert.match(activeHtml, /data-activity-state="active"/);
		assert.match(activeHtml, /data-transcript-anchor=""/);
		assert.match(activeHtml, /\[overflow-anchor:none\]/);
		assert.match(activeHtml, /min-h-\[var\(--lh-activity-row-min-h\)\]/);
		assert.match(activeHtml, /text-\[length:var\(--lh-size-activity\)\]/);
		assert.match(activeHtml, /\bfont-ui\b/);
		assert.match(activeHtml, /\bnot-italic\b/);
		assert.doesNotMatch(activeHtml, /(?:^|[\s"])h-[78](?:[\s"]|$)/, "no hardcoded desktop pixel height locks");
		assert.match(activeHtml, /data-testid="braille-spinner"/);
		assert.match(activeHtml, /role="status"/);
		assert.match(activeHtml, /data-testid="board-activity-meta"/);
		assert.match(activeHtml, /12s/);
		assert.match(activeHtml, /data-testid="board-activity-stop"/);
		assert.match(activeHtml, /touch-manipulation/);
		assert.match(activeHtml, /\[@media\(pointer:coarse\)\]:min-h-11/);

		const expandableHtml = renderToStaticMarkup(
			<BoardActivityRow
				state="expandable"
				label="Read Mathematical Circles (Russian Experience).pdf"
				meta="5 pages"
			>
				<div>Full PDF brief</div>
			</BoardActivityRow>,
		);
		assert.match(expandableHtml, /data-activity-state="expandable"/);
		assert.match(expandableHtml, /aria-expanded="false"/);
		assert.match(expandableHtml, /lucide-chevron-right/);
		assert.doesNotMatch(expandableHtml, /-ms-1\.5/, "no negative left margin overhang");
		assert.match(expandableHtml, /text-start/);
		assert.doesNotMatch(expandableHtml, /<details\b/, "uses DisclosureMotion button, never native <details>");
		assert.doesNotMatch(expandableHtml, /\(Read Mathematical/, "no wrapping parentheses");
		assert.match(expandableHtml, /5 pages/);

		const sealedHtml = renderToStaticMarkup(
			<BoardActivityRow state="sealed" label="Thought it through" statusNote="unlocks after you answer" />,
		);
		assert.match(sealedHtml, /data-activity-state="sealed"/);
		assert.match(sealedHtml, /aria-disabled="true"/);
		assert.match(sealedHtml, /lucide-lock/, "sealed row uses calm Lucide LockIcon instead of ambiguous bullet dot");
		assert.match(sealedHtml, /data-testid="board-activity-status-note"/);
		assert.match(sealedHtml, /unlocks after you answer/);
		assert.doesNotMatch(sealedHtml, /\blh-data\b/, "prose statusNote must use upright font-ui, never monospace .lh-data");
		assert.match(sealedHtml, /w-4 shrink-0/, "fixed 1rem leading glyph slot prevents horizontal shift on unlock");

		const sealedDrawerHtml = renderToStaticMarkup(<BoardActivitySealedDrawer />);
		assert.match(sealedDrawerHtml, /data-board-activity-sealed-drawer=""/);
		assert.match(sealedDrawerHtml, /lucide-lock/);
		assert.match(sealedDrawerHtml, /Teacher&#x27;s notes unlock after you answer\./);
		assert.doesNotMatch(sealedDrawerHtml, /border-dashed/);

		const errorHtml = renderToStaticMarkup(
			<BoardActivityRow state="error" label="Couldn't read that PDF" />,
		);
		assert.match(errorHtml, /data-activity-state="error"/);
		assert.match(errorHtml, /text-\[var\(--miss\)\]/);

		const abortedHtml = renderToStaticMarkup(
			<BoardActivityRow state="aborted" label="PDF read stopped" />,
		);
		assert.match(abortedHtml, /data-activity-state="aborted"/);
	});

	it("keeps trailing action/stop controls as siblings outside the expandable toggle button (valid HTML5)", () => {
		const html = renderToStaticMarkup(
			<BoardActivityRow
				state="expandable"
				label="Checked your Sky"
				action={<button type="button" data-testid="extra-action">Action</button>}
			>
				<div>Details</div>
			</BoardActivityRow>,
		);
		const dom = parseHTML(`<html><body>${html}</body></html>`);
		const buttons = dom.document.querySelectorAll("button");
		assert.equal(buttons.length, 2);
		assert.equal(buttons[0]!.contains(buttons[1]!), false, "trailing action must never be nested inside toggle button");
	});

	it("BoardActivityGroup stacks consecutive Tier 3 rows at --lh-gap-activity-group", () => {
		const html = renderToStaticMarkup(
			<BoardActivityGroup testId="t3-group">
				<BoardActivityRow state="note" label="Row 1" />
				<BoardActivityRow state="note" label="Row 2" />
			</BoardActivityGroup>,
		);
		assert.match(html, /data-board-activity-group=""/);
		assert.match(html, /gap-\[var\(--lh-gap-activity-group\)\]/);
	});

	it("ActivityDisclosureProvider preserves expanded state across unmount/remount (c_... -> serverId swap)", async () => {
		const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
		const globals = { window, document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true };
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		Object.assign(globalThis, globals);
		const root = createRoot(document.querySelector("#root")!);
		try {
			await act(async () => {
				root.render(
					<ActivityDisclosureProvider>
						<div key="c_temp_1">
							<BoardActivityRow
								state="expandable"
								disclosureKey="run-1-0"
								buttonTestId="toggle-run"
								label="Thought it through"
							>
								<div data-testid="drawer-body">Reasoning content</div>
							</BoardActivityRow>
						</div>
					</ActivityDisclosureProvider>,
				);
			});

			assert.equal(document.querySelector('[data-testid="drawer-body"]'), null, "starts collapsed and unmounted");
			const btn1 = document.querySelector<HTMLButtonElement>('[data-testid="toggle-run"]')!;
			await act(async () => {
				btn1.click();
			});
			assert.ok(document.querySelector('[data-testid="drawer-body"]'), "expands cleanly on click");

			// Simulate c_temp_1 -> msg_server_1 remount of the message row
			await act(async () => {
				root.render(
					<ActivityDisclosureProvider>
						<div key="msg_server_1">
							<BoardActivityRow
								state="expandable"
								disclosureKey="run-1-0"
								buttonTestId="toggle-run"
								label="Thought it through"
							>
								<div data-testid="drawer-body">Reasoning content</div>
							</BoardActivityRow>
						</div>
					</ActivityDisclosureProvider>,
				);
			});

			const btn2 = document.querySelector<HTMLButtonElement>('[data-testid="toggle-run"]')!;
			assert.equal(btn2.getAttribute("aria-expanded"), "true", "expanded state survives optimistic ID swap");
			assert.ok(document.querySelector('[data-testid="drawer-body"]'), "drawer stays open across sync remount");
		} finally {
			await act(async () => root.unmount());
			for (const key of Object.keys(globals)) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	it("MessageContent drops overflow-hidden (unclipped :focus-visible rings) and Fold uses fluid --lh-activity-row-min-h", () => {
		const mcHtml = renderToStaticMarkup(
			<MessageContent>
				<BoardActivityRow state="note" label="Activity" />
			</MessageContent>,
		);
		assert.doesNotMatch(mcHtml, /\boverflow-hidden\b/, "MessageContent must not clip negative-offset focus rings");

		const foldHtml = renderToStaticMarkup(
			<Fold summary="Question stem">Body</Fold>,
		);
		assert.match(foldHtml, /min-h-\[var\(--lh-activity-row-min-h\)\]/);
		assert.match(foldHtml, /text-start/);
		assert.match(foldHtml, /touch-manipulation/);
	});
});

describe("Initiative 19 Phase 3 — End-to-End ChatTranscript Chronological Contract", () => {
	const noop = () => {};

	it("renders the captured Turn 1 Mathematical Circles trace with zero duplicate PDF rows, zero orphan ?, and chronological arrival brief", () => {
		const userMsg: LhMessage = {
			id: "u1",
			role: "user",
			content: "Let's study Mathematical Circles chapter by chapter.",
			timestamp: 1,
		};
		const turn1Step1: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Extract problems from pages 19-23." } as never,
					fauxToolCall("pdf", { path: "C:\\Users\\me\\Mathematical Circles.pdf", question: "Extract problems" }, { id: "tc_pdf" }),
					fauxToolCall("list_sessions", {}, { id: "tc_sky" }),
				],
				{ stopReason: "toolUse" },
			),
			id: "m1",
		};
		const pdfAck: LhMessage = {
			id: "r_pdf",
			role: "toolResult",
			toolCallId: "tc_pdf",
			toolName: "pdf",
			content: [{ type: "text", text: "Dispatched (job job_pdf_1)." }],
			details: { jobId: "job_pdf_1", dispatched: true },
			isError: false,
			timestamp: 2,
		};
		const skyAck: LhMessage = {
			id: "r_sky",
			role: "toolResult",
			toolCallId: "tc_sky",
			toolName: "list_sessions",
			content: [{ type: "text", text: "2 sessions" }],
			details: {},
			isError: false,
			timestamp: 2,
		};
		const turn1Step2: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Bridge delay by probing math background." } as never,
					fauxToolCall(
						"ask_user_question",
						{
							question: "What is your current experience with proof-based math?",
							options: [{ label: "New to proof-based problem solving", value: "new" }],
						},
						{ id: "tc_ask" },
					),
				],
				{ stopReason: "toolUse" },
			),
			id: "m2",
		};
		const askAnswer: LhMessage = {
			id: "r_ask",
			role: "toolResult",
			toolCallId: "tc_ask",
			toolName: "ask_user_question",
			content: [{ type: "text", text: "New" }],
			details: {
				kind: "ask",
				tool: "ask_user_question",
				questionText: "What is your current experience with proof-based math?",
				options: [{ index: 1, label: "New to proof-based problem solving" }],
				dontKnow: false,
				answers: [{ index: 1, label: "New to proof-based problem solving", value: "new" }],
				answeredAt: "2026-12-08T14:49:30.478Z",
			},
			isError: false,
			timestamp: 3,
		};
		const pdfSteer = buildSubagentSteer(
			{ id: "job_pdf_1", kind: "pdf", toolCallId: "tc_pdf" },
			{
				path: "C:\\Users\\me\\Mathematical Circles.pdf",
				question: "Extract problems",
				brief: "Chapter 0: Parity problems 1 through 10.",
				pagesRead: [19, 20, 21, 22, 23],
				pagesConsulted: [19, 20, 21, 22, 23],
			},
		);
		const wakeTurn: LhMessage = {
			...fauxAssistantMessage("Okay, parity. This is a great place to start."),
			id: "m3",
		};

		const nativeMessages: LhMessage[] = [userMsg, turn1Step1, pdfAck, skyAck, turn1Step2, askAnswer, pdfSteer, wakeTurn];
		const view = projectView(nativeMessages);
		const sideEntries = sideEntryPoints(nativeMessages, view);

		const html = renderToStaticMarkup(
			<ChatTranscript
				messages={view}
				nativeMessages={nativeMessages}
				chatId="chat_1"
				kind="teach"
				phases={view.map(() => "probe")}
				liveActive={false}
				busy={false}
				compacting={false}
				hasPending={false}
				activeProblemToolCallId={null}
				sourceTextParts={new Map()}
				sideEntries={sideEntries}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map([[1, 1], [3, 2]])}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set()}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);

		// 1. Single consolidated Turn 1 activity row with concise 2-part header ("Thought it through" + "2 steps")
		assert.match(html, /Thought it through/);
		assert.match(html, /2 steps/);
		assert.doesNotMatch(html, /Thought it through · Opened Mathematical Circles/, "header stays concise and scalable");
		assert.doesNotMatch(html, /Finished reading Mathematical Circles/, "no duplicate dispatch-settled row");
		assert.doesNotMatch(html, /dispatch-card|dispatch-settled/);

		// 2. Zero orphan `?` SideEntryPill on Turn 1's ask_user_question (only wakeTurn prose gets `?`)
		const sideButtons = html.match(/data-testid="side-conversation-button"/g) ?? [];
		assert.equal(sideButtons.length, 1, "only wakeTurn prose emits SideEntryPill, never ask_user_question");

		// 3. Single canonical PDF arrival brief chronologically AFTER AnsweredCard and BEFORE wakeTurn prose,
		//    using subordinate .lh-brief-prose scale with no redundant "PDF notes" kicker.
		assert.match(html, /data-testid="pdf-complete-badge"/);
		assert.match(html, /Read Mathematical Circles\.pdf/);
		assert.match(html, /5 pages/);
		assert.match(html, /lh-brief-prose/);
		assert.doesNotMatch(html, />PDF notes</, "no redundant eyebrow kicker inside expanded brief card");
		const idxRail = html.indexOf("Thought it through");
		const idxAnswered = html.indexOf("What is your current experience with proof-based math?");
		const idxBrief = html.indexOf('data-testid="pdf-complete-badge"');
		const idxWakeProse = html.indexOf("Okay, parity. This is a great place to start.");
		assert.ok(idxRail < idxAnswered && idxAnswered < idxBrief && idxBrief < idxWakeProse, "strict chronological order on screen");
	});

	it("mounts frame-0 inline frontier on status=submitted before assistant message arrives, and idle running backstage worker row when idle", () => {
		const userMsg: LhMessage = { id: "u1", role: "user", content: "Hello", timestamp: 1 };
		const view = projectView([userMsg]);

		const submittedHtml = renderToStaticMarkup(
			<ChatTranscript
				messages={view}
				nativeMessages={[userMsg]}
				chatId="chat_1"
				kind="teach"
				phases={["probe"]}
				liveActive={true}
				busy={true}
				compacting={false}
				hasPending={false}
				activeProblemToolCallId={null}
				sourceTextParts={new Map()}
				sideEntries={new Map()}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map()}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set()}
				livePresenceProps={{
					liveActive: true,
					turnStartedAt: Date.now(),
					status: "submitted",
					turnInFlight: false,
					evaluating: false,
					compacting: false,
					kind: "teach",
					phase: "probe",
					messages: view,
					nativeActivities: [],
				}}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);
		assert.match(submittedHtml, /data-testid="turn-frontier-presence"/);
		assert.match(submittedHtml, /Thinking about where to start…/);

		const runningPdf: JobRecord = {
			id: "job_pdf_running",
			chatId: "chat_1",
			toolCallId: "tc_pdf",
			kind: "pdf",
			status: "running",
			activity: "",
			input: { path: "/tmp/chapter1.pdf", question: "Extract" },
			createdAt: new Date(Date.now() - 4_000).toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const idleWorkerHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[runningPdf]}>
				<ChatTranscript
					messages={view}
					nativeMessages={[userMsg]}
					chatId="chat_1"
					kind="teach"
					phases={["probe"]}
					liveActive={false}
					busy={false}
					compacting={false}
					hasPending={false}
					activeProblemToolCallId={null}
					sourceTextParts={new Map()}
					sideEntries={new Map()}
					sideThreads={[]}
					pastExchangeKeys={new Set()}
					initialSettledKeys={new Set()}
					pluginActivities={new Map()}
					malformedQuestions={[]}
					assistantIndexByMsgIdx={new Map()}
					turns={[]}
					pricing={undefined}
					sealedToolCallIds={new Set()}
					onOpenPlan={noop}
					onRetryMalformed={noop}
					onOpenSideEntry={noop}
				/>
			</JobsContext.Provider>,
		);
		assert.match(idleWorkerHtml, /data-testid="running-backstage-worker"/);
		assert.match(idleWorkerHtml, /Reading chapter1\.pdf…/);
		assert.match(idleWorkerHtml, /data-testid="board-activity-stop"/);
	});

	it("Polish pass: BoardActivityRow uses flush left-anchored padding and brief cards use subordinate .lh-brief-prose without redundant kickers", () => {
		const rowHtml = renderToStaticMarkup(
			<BoardActivityRow state="expandable" label="Thought it through" meta="2 steps">
				<div>Body</div>
			</BoardActivityRow>,
		);
		assert.match(rowHtml, /\bps-0\.5 pe-2\b/);
		assert.doesNotMatch(rowHtml, /\bml-auto\b/, "settled row metadata anchors cleanly on the left beside label");

		const pdfCardHtml = renderToStaticMarkup(
			<PdfBriefCard
				output={{
					path: "/tmp/book.pdf",
					question: "q",
					brief: "# Chapter 0\n\nParity basics.",
					pagesRead: [1, 2],
					pagesConsulted: [1, 2],
				}}
			/>,
		);
		assert.match(pdfCardHtml, /\blh-brief-prose\b/);
		assert.doesNotMatch(pdfCardHtml, /PDF notes/, "redundant kicker removed");

		const researchCardHtml = renderToStaticMarkup(
			<ResearchBriefCard
				output={{
					brief: "# Summary\n\nFinding.",
					sources: [{ title: "Ref", url: "https://example.invalid" }],
				}}
			/>,
		);
		assert.match(researchCardHtml, /\blh-brief-prose\b/);
		assert.doesNotMatch(researchCardHtml, /Reference notes/, "redundant kicker removed");
	});

	it("Unified Curtain-Drop & Fold Polish: BoardActivityDrawer, vertical step rail, ProbeDoneCard, GraphContextCard, box-free skipped row, unclipped trailing verdict, and calmer side-note highlight", () => {
		// 1. Shared subordinate drawer & vertical-rail step list
		const drawerHtml = renderToStaticMarkup(<BoardActivityDrawer testId="d">Subordinate</BoardActivityDrawer>);
		assert.match(drawerHtml, /\blh-drawer-prose\b/);
		assert.match(drawerHtml, /bg-\[var\(--board-raised\)\]\/65/);
		assert.match(drawerHtml, /text-\[var\(--chalk-soft\)\]/);

		const stepsHtml = renderToStaticMarkup(<BoardActivityStepList items={["Opened book.pdf", "Checked your Sky constellations"]} />);
		assert.match(stepsHtml, /data-testid="board-activity-step-list"/);
		assert.match(stepsHtml, /border-s border-\[var\(--line\)\]/);
		assert.doesNotMatch(stepsHtml, /list-disc/);

		// 2. ProbeDoneCard ("Where you stand") uses shared subordinate drawer instead of full-size Patch
		const probeHtml = renderToStaticMarkup(
			<ProbeDoneCard
				part={{
					state: "output-available",
					input: { assessment: { strands: [{ strand: "Parity", assessment: "Solid floor." }] } },
					output: { ok: true },
				}}
			/>,
		);
		assert.match(probeHtml, /data-board-activity-drawer=""/);
		assert.match(probeHtml, /\blh-drawer-prose\b/);
		assert.doesNotMatch(probeHtml, /data-patch=""/);

		// 3. GraphContextCard ("From your Sky") uses unified BoardActivityRow
		const skyHtml = renderToStaticMarkup(
			<GraphContextCard
				data={{
					propositions: [{ id: "p1", name: "Parity", statement: "Even or odd." }],
					chains: ["Parity → Invariants"],
				}}
			/>,
		);
		assert.match(skyHtml, /data-board-activity-row=""/);
		assert.doesNotMatch(skyHtml, /border-dashed/);

		// 4. Skipped AnsweredCard sits box-free on canvas (no bordered card box)
		const opts = normalizeOptions([{ label: "Mercury" }, { label: "Venus" }]);
		const qd: QuestionData = {
			id: "q1",
			kind: "quiz",
			question: "Which planet is closest to the sun?",
			mode: "single-select",
			options: opts,
			correctIndices: resolveCorrect("Mercury", opts).indices,
			explanation: "Mercury.",
			createdAt: new Date().toISOString(),
		};
		const skippedHtml = renderToStaticMarkup(
			<AnsweredCard answer={{ ...buildAnswer(qd, { dontKnow: true }), dismissed: true }} />,
		);
		assert.match(skippedHtml, /data-testid="answered-skipped"/);
		assert.match(skippedHtml, /skipped/);
		assert.doesNotMatch(skippedHtml, /rounded-\[14px\]|bg-\[var\(--board-raised\)\]/, "skipped row must be box-free");

		// 5. Folded AnsweredCard uses crisp -> separator, softened --chalk-soft stem, optical left-rail -mx-1.5, and unclipped trailing verdict
		const rightHistorical = renderToStaticMarkup(
			<AnsweredCard answer={buildAnswer(qd, { values: ["Mercury"], confidence: 80 })} isHistoricalLoad />,
		);
		assert.match(rightHistorical, /text-\[var\(--chalk-soft\)\]/, "folded stem recedes below active prose");
		assert.match(rightHistorical, /-mx-1\.5.*ps-1\.5 pe-2/, "Fold left spine aligns optically with BoardActivityRow");
		assert.match(rightHistorical, /data-testid="fold-trailing-verdict"/);
		assert.match(rightHistorical, /Right · 80%/);
		assert.doesNotMatch(rightHistorical, /You circled/);

		// 6. Calmer side-note highlight wash & tighter SideEntryPill tether
		assert.match(CITATION_HIGHLIGHT_CSS, /color-mix\(in oklab, var\(--ink-wash\) 42%, transparent\)/);
		assert.match(CITATION_HIGHLIGHT_CSS, /text-decoration-thickness:\s*1px/);
		const pillHtml = renderToStaticMarkup(<SideEntryPill segmentId="m1" noteCount={2} onOpen={() => {}} />);
		assert.match(pillHtml, /-mt-0\.5/);

		// 7. Missed quiz correct option uses dedicated green chalk left-arrow `look-here` mark (not red retry `not-yet`)
		const wrongOpenHtml = renderToStaticMarkup(
			<AnsweredCard answer={buildAnswer(qd, { values: ["Venus"] })} defaultOpen />,
		);
		assert.match(wrongOpenHtml, /data-teacher-mark="look-here"/);
		assert.match(wrongOpenHtml, /look here/);
	});

	it("polishes both locked Thought-it-through states: direct sealed row and multi-step row with locked notes", () => {
		const userMsg: LhMessage = { id: "u_lock", role: "user", content: "Quiz me", timestamp: 1 };
		const directSealedAssistant: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Secret reasoning before quiz." } as never,
					fauxToolCall("quiz", { question: "2+2?", options: [{ label: "4" }, { label: "5" }], correctAnswer: "4" }, { id: "tc_q_direct" }),
				],
				{ stopReason: "toolUse" },
			),
			id: "m_direct",
		};
		const directView = projectView([userMsg, directSealedAssistant]);
		const directHtml = renderToStaticMarkup(
			<ChatTranscript
				messages={directView}
				nativeMessages={[userMsg, directSealedAssistant]}
				chatId="chat_lock"
				kind="teach"
				phases={["probe", "probe"]}
				liveActive={false}
				busy={false}
				compacting={false}
				hasPending={true}
				activeProblemToolCallId={null}
				sourceTextParts={new Map()}
				sideEntries={new Map()}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map([[1, 1]])}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set(["tc_q_direct"])}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);
		assert.match(directHtml, /data-activity-state="sealed"/);
		assert.match(directHtml, /lucide-lock/);
		assert.match(directHtml, /Thought it through/);
		assert.match(directHtml, /unlocks after you answer/);
		assert.ok(!directHtml.includes("Secret reasoning before quiz."), "sealed reasoning must never leak into DOM");

		const multiStepAssistant: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Secret multi-step reasoning." } as never,
					fauxToolCall("list_sessions", {}, { id: "tc_s1" }),
					fauxToolCall("quiz", { question: "3+3?", options: [{ label: "6" }, { label: "7" }], correctAnswer: "6" }, { id: "tc_q_multi" }),
				],
				{ stopReason: "toolUse" },
			),
			id: "m_multi",
		};
		const s1Ack: LhMessage = {
			id: "r_s1",
			role: "toolResult",
			toolCallId: "tc_s1",
			toolName: "list_sessions",
			content: [{ type: "text", text: "1 session" }],
			details: {},
			isError: false,
			timestamp: 2,
		};
		const multiView = projectView([userMsg, multiStepAssistant, s1Ack]);
		const multiHtml = renderToStaticMarkup(
			<ChatTranscript
				messages={multiView}
				nativeMessages={[userMsg, multiStepAssistant, s1Ack]}
				chatId="chat_lock_multi"
				kind="teach"
				phases={["probe", "probe"]}
				liveActive={false}
				busy={false}
				compacting={false}
				hasPending={true}
				activeProblemToolCallId={null}
				sourceTextParts={new Map()}
				sideEntries={new Map()}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map([[1, 1]])}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set(["tc_q_multi"])}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);
		assert.match(multiHtml, /data-activity-state="expandable"/);
		assert.match(multiHtml, /1 step/);
		assert.match(multiHtml, /lucide-lock/, "multi-step header displays quiet inline LockIcon next to step count");
		assert.match(multiHtml, /Notes unlock after you answer/);
		assert.ok(!multiHtml.includes("Secret multi-step reasoning."), "sealed multi-step reasoning must never leak into DOM");
	});

	it("Practice multi-turn sealing locks both the pose turn and intermediate coaching turns with upright font-ui copy, then unlocks all on conclude", () => {
		const poseAssistant: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Secret trap: g = 0 edge case." } as never,
					fauxToolCall("problem", { statement: "Solve modular blocks.", modelSolution: "Use gcd." }, { id: "tc_prob_1" }),
				],
				{ stopReason: "toolUse" },
			),
			id: "m_pose",
		};
		const poseAck: LhMessage = {
			id: "r_prob_1",
			role: "toolResult",
			toolCallId: "tc_prob_1",
			toolName: "problem",
			content: [{ type: "text", text: "Problem posed." }],
			details: null,
			isError: false,
			timestamp: 2,
		};
		const learnerAttempt: LhMessage = {
			id: "u_think_1",
			role: "custom",
			customType: "practice-thinking",
			content: "My attempt: gcd >= 2",
			display: true,
			details: { problemCallId: "tc_prob_1", text: "My attempt: gcd >= 2" },
			timestamp: 3,
		};
		const coachingAssistant: LhMessage = {
			...fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "They missed g = 0 — the exact trap I built in." } as never,
					{ type: "text", text: "The congruence reduction is right." },
				],
				{ stopReason: "stop" },
			),
			id: "m_coach",
		};

		const activeNative: LhMessage[] = [poseAssistant, poseAck, learnerAttempt, coachingAssistant];
		const activeView = projectView(activeNative);

		const lockedHtml = renderToStaticMarkup(
			<ChatTranscript
				messages={activeView}
				nativeMessages={activeNative}
				chatId="chat_practice_lock"
				kind="practice"
				phases={activeView.map(() => "teach")}
				liveActive={false}
				busy={false}
				compacting={false}
				hasPending={false}
				activeProblemToolCallId="tc_prob_1"
				sourceTextParts={new Map()}
				sideEntries={new Map()}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map([[0, 1], [2, 2]])}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set(["tc_prob_1"])}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);

		const sealedMatches = lockedHtml.match(/data-activity-state="sealed"/g) ?? [];
		assert.equal(sealedMatches.length, 2, "both pose turn and coaching turn stay sealed while problem is active");
		const statusNotes = lockedHtml.match(/unlocks after this problem/g) ?? [];
		assert.equal(statusNotes.length, 2, "both sealed rows show honest Practice unlock copy");
		assert.match(lockedHtml, /data-testid="board-activity-status-note"/);
		assert.doesNotMatch(lockedHtml, /data-testid="board-activity-meta"/, "prose unlock note never renders inside .lh-data monospace meta slot");
		assert.ok(!lockedHtml.includes("Secret trap: g = 0"), "pose reasoning never leaks while problem is active");
		assert.ok(!lockedHtml.includes("the exact trap I built in"), "coaching reasoning never leaks while problem is active");

		// Once problem concludes (activeProblemToolCallId=null, sealedToolCallIds empty), both turns unlock together
		const unlockedHtml = renderToStaticMarkup(
			<ChatTranscript
				messages={activeView}
				nativeMessages={activeNative}
				chatId="chat_practice_lock"
				kind="practice"
				phases={activeView.map(() => "teach")}
				liveActive={false}
				busy={false}
				compacting={false}
				hasPending={false}
				activeProblemToolCallId={null}
				sourceTextParts={new Map()}
				sideEntries={new Map()}
				sideThreads={[]}
				pastExchangeKeys={new Set()}
				initialSettledKeys={new Set()}
				pluginActivities={new Map()}
				malformedQuestions={[]}
				assistantIndexByMsgIdx={new Map([[0, 1], [2, 2]])}
				turns={[]}
				pricing={undefined}
				sealedToolCallIds={new Set()}
				onOpenPlan={noop}
				onRetryMalformed={noop}
				onOpenSideEntry={noop}
			/>,
		);

		assert.doesNotMatch(unlockedHtml, /data-activity-state="sealed"/, "all sealed runs unlock once problem concludes");
		const expandableMatches = unlockedHtml.match(/data-activity-state="expandable"/g) ?? [];
		assert.equal(expandableMatches.length, 2, "both pose and coaching turns become expandable together");
	});
});
