import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ChalkWaveVeil } from "@/components/chalk-wave-slot";
import { JobsContext } from "@/components/jobs-context";
import { VisualCard } from "@/components/artifacts/visual-card";
import { DemoCard } from "@/components/artifacts/demo-card";
import {
	collectDeliveredVisualArtifacts,
	DeliveredArtifactsContext,
	isDeliveredInPlaceSteer,
} from "@/components/artifacts/delivered-artifacts-context";
import { AbortTurnBody } from "@/components/abort-turn-dialog";
import {
	ClassroomDialogCard,
	DialogCancelButton,
	DialogConfirmButton,
} from "@/components/classroom-dialog-card";
import {
	buildPracticeAgainHref,
	END_SITTING_REQUEST,
	EndOfSittingCard,
	isPracticeSittingEnded,
} from "@/components/practice-cards";
import type { JobRecord, LhViewMessage } from "@/src/core";

const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><circle cx="160" cy="100" r="60"/></svg>`;

function makeVisualDispatchAndSteer(): [LhViewMessage, LhViewMessage] {
	const assistant: LhViewMessage = {
		id: "msg_a1",
		role: "assistant",
		parts: [
			{ type: "tool-visual", toolCallId: "tc_vis_1", state: "output-available", input: { brief: "circle" }, output: { jobId: "j1" } } as never,
		],
	};
	const steer: LhViewMessage = {
		id: "msg_steer_1",
		role: "user",
		metadata: { subagentResult: { toolCallId: "tc_vis_1", kind: "visual" } } as never,
		parts: [
			{
				type: "data-subagent-artifact",
				data: { kind: "visual", result: { svg: sampleSvg }, ui: { inverted: false } },
			} as never,
		],
	};
	return [assistant, steer];
}

describe("Streaming Artifact Placeholder & In-Place Crossfade", () => {
	it("collects visual/demo steers paired with visible dispatches and ignores unpaired steers", () => {
		const [assistant, steer] = makeVisualDispatchAndSteer();
		const unpairedSteer: LhViewMessage = {
			id: "msg_steer_old",
			role: "user",
			metadata: { subagentResult: { toolCallId: "tc_pruned_off_tail", kind: "visual" } } as never,
			parts: [
				{ type: "data-subagent-artifact", data: { kind: "visual", result: { svg: sampleSvg } } } as never,
			],
		};
		const delivered = collectDeliveredVisualArtifacts([assistant, steer, unpairedSteer]);
		assert.equal(delivered.size, 1);
		assert.equal(delivered.get("tc_vis_1")?.messageId, "msg_steer_1");
		assert.equal(isDeliveredInPlaceSteer(steer, delivered), true);
		assert.equal(isDeliveredInPlaceSteer(unpairedSteer, delivered), false);
	});

	it("holds a shimmering reserved ExhibitStage while visual is running, then crossfades in-place once delivered", () => {
		const runningJob: JobRecord = {
			id: "job_vis",
			chatId: "c1",
			toolCallId: "tc_vis_1",
			kind: "visual",
			status: "running",
			activity: "",
			input: { brief: "unit circle" },
			createdAt: new Date(Date.now() - 8_000).toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const part = { type: "tool-visual", toolCallId: "tc_vis_1", state: "output-available", input: {}, output: {} } as never;

		const runningHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[runningJob]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<VisualCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(runningHtml, /data-testid="dispatch-card"/);
		assert.match(runningHtml, /data-exhibit-stage=""/);
		assert.match(runningHtml, /data-exhibit-kind="figure"/);
		assert.match(runningHtml, /data-stage-band="standard"/);
		assert.match(runningHtml, /data-stage-sizing="fixed-band"/);
		assert.match(runningHtml, /data-loaded="false"/);
		assert.match(runningHtml, /Sketching a figure/);
		assert.match(runningHtml, /data-testid="dispatch-stop"/);

		const [assistant, steer] = makeVisualDispatchAndSteer();
		const delivered = collectDeliveredVisualArtifacts([assistant, steer]);
		const landedHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[{ ...runningJob, status: "done" }]}>
				<DeliveredArtifactsContext.Provider value={delivered}>
					<VisualCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(landedHtml, /data-testid="dispatch-visual-slot"/);
		assert.match(landedHtml, /data-exhibit-stage=""/);
		assert.match(landedHtml, /data-loaded="true"/);
		assert.match(landedHtml, /data-testid="visual-svg"/);
		assert.doesNotMatch(landedHtml, /data-testid="dispatch-stop"/);
	});

	it("holds a shimmering full-reading-width ExhibitStage while demo is running (zero -mx-[160px] wide-bleed)", () => {
		const runningJob: JobRecord = {
			id: "job_demo",
			chatId: "c1",
			toolCallId: "tc_demo_1",
			kind: "demo",
			status: "running",
			activity: "",
			input: { title: "Fourier Epicycles" },
			createdAt: new Date(Date.now() - 5_000).toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const part = { type: "tool-demo", toolCallId: "tc_demo_1", state: "output-available", input: { title: "Fourier Epicycles" }, output: {} } as never;
		const html = renderToStaticMarkup(
			<JobsContext.Provider value={[runningJob]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<DemoCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(html, /data-testid="dispatch-card"/);
		assert.match(html, /data-exhibit-stage=""/);
		assert.match(html, /data-exhibit-kind="demo"/);
		assert.match(html, /data-stage-band="standard"/);
		assert.match(html, /data-loaded="false"/);
		assert.match(html, /Building “Fourier Epicycles”…/);
		assert.match(html, /\bw-full\b/);
		assert.doesNotMatch(html, /-mx-\[160px\]/, "pending demo stays flush with reading column width");
	});

	it("holds a calmly paused ExhibitStage indefinitely while done + delivery.status === pending (Turn-5 chess regression)", () => {
		const finishedMinutesAgo: JobRecord = {
			id: "job_vis_held",
			chatId: "c1",
			toolCallId: "tc_vis_held",
			kind: "visual",
			status: "done",
			delivery: { kind: "result", status: "pending" },
			activity: "finished",
			input: { brief: "8x8 chessboard", aspect: "square" },
			createdAt: new Date(Date.now() - 600_000).toISOString(),
			updatedAt: new Date(Date.now() - 540_000).toISOString(),
		};
		const part = {
			type: "tool-visual",
			toolCallId: "tc_vis_held",
			state: "output-available",
			input: { brief: "8x8 chessboard", aspect: "square" },
			output: {},
		} as never;

		const heldHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[finishedMinutesAgo]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<VisualCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(heldHtml, /data-testid="dispatch-card-held"/);
		assert.match(heldHtml, /data-exhibit-stage=""/);
		assert.match(heldHtml, /data-paused="true"/);
		assert.match(heldHtml, /data-stage-band="standard"/);
		assert.match(heldHtml, /data-loaded="false"/);
		assert.match(heldHtml, /Figure ready — we&#x27;ll look at it right after this check\./);
		assert.doesNotMatch(heldHtml, /ready below/i);
		assert.doesNotMatch(heldHtml, /dispatch-settled/);
		assert.doesNotMatch(heldHtml, /dispatch-stop/);

		// Even during the brief sync handoff (delivery flipped to "delivered" moments
		// before syncFromServer updates messages), hold the paused slot instead of collapsing.
		const syncingHtml = renderToStaticMarkup(
			<JobsContext.Provider value={[{ ...finishedMinutesAgo, delivery: { kind: "result", status: "delivered" } }]}>
				<DeliveredArtifactsContext.Provider value={new Map()}>
					<VisualCard part={part} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(syncingHtml, /data-testid="dispatch-card-held"/);
		assert.match(syncingHtml, /data-paused="true"/);
		assert.doesNotMatch(syncingHtml, /dispatch-settled/);
	});

	it("deduplicates aborted and delivery-failed in-place steers so DispatchCard owns the single settled aside", () => {
		const assistant: LhViewMessage = {
			id: "msg_a2",
			role: "assistant",
			parts: [
				{ type: "tool-visual", toolCallId: "tc_abort_1", state: "output-available", input: { brief: "grid" }, output: {} } as never,
			],
		};
		const abortSteer: LhViewMessage = {
			id: "msg_abort_1",
			role: "user",
			metadata: { subagentResult: { toolCallId: "tc_abort_1", kind: "visual", aborted: true } } as never,
			parts: [{ type: "data-subagent-aborted", data: { kind: "visual", aborted: true } } as never],
		};
		const delivered = collectDeliveredVisualArtifacts([assistant, abortSteer]);
		assert.equal(delivered.get("tc_abort_1")?.aborted, true);
		assert.equal(isDeliveredInPlaceSteer(abortSteer, delivered), true);

		const abortedJob: JobRecord = {
			id: "job_abort_1",
			chatId: "c1",
			toolCallId: "tc_abort_1",
			kind: "visual",
			status: "error",
			error: "Aborted by learner",
			delivery: { kind: "abort", status: "delivered" },
			activity: "aborted",
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const html = renderToStaticMarkup(
			<JobsContext.Provider value={[abortedJob]}>
				<DeliveredArtifactsContext.Provider value={delivered}>
					<VisualCard part={assistant.parts[0] as never} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(html, /data-testid="dispatch-aborted"/);
		assert.match(html, /Figure stopped/);
	});

	it("renders DemoCard delivered inside DispatchCard with exactly one ExhibitStage (no double nesting)", () => {
		const assistant: LhViewMessage = {
			id: "msg_demo_a",
			role: "assistant",
			parts: [
				{ type: "tool-demo", toolCallId: "tc_demo_embed", state: "output-available", input: { title: "Wave" }, output: {} } as never,
			],
		};
		const steer: LhViewMessage = {
			id: "msg_demo_s",
			role: "user",
			metadata: { subagentResult: { toolCallId: "tc_demo_embed", kind: "demo" } } as never,
			parts: [
				{
					type: "data-subagent-artifact",
					data: { kind: "demo", result: { title: "Wave", html: "<!doctype html><body>Hi</body>", tested: true } },
				} as never,
			],
		};
		const delivered = collectDeliveredVisualArtifacts([assistant, steer]);
		const doneJob: JobRecord = {
			id: "job_demo_embed",
			chatId: "c1",
			toolCallId: "tc_demo_embed",
			kind: "demo",
			status: "done",
			delivery: { kind: "result", status: "delivered" },
			activity: "finished",
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		};
		const html = renderToStaticMarkup(
			<JobsContext.Provider value={[doneJob]}>
				<DeliveredArtifactsContext.Provider value={delivered}>
					<DemoCard part={assistant.parts[0] as never} />
				</DeliveredArtifactsContext.Provider>
			</JobsContext.Provider>,
		);
		assert.match(html, /data-testid="dispatch-demo-slot"/);
		assert.match(html, /data-testid="demo-iframe"/);
		assert.doesNotMatch(html, /data-testid="demo-wave-slot"/, "embedded DemoCard must not nest a second slot");
		assert.equal((html.match(/data-exhibit-stage=""/g) ?? []).length, 1);
	});

	it("ChalkWaveVeil renders 0 blur nodes on cold settled mount (loaded={true}) while still mounting mist when pending (loaded={false})", () => {
		const coldHtml = renderToStaticMarkup(<ChalkWaveVeil loaded={true} label="Sketching…" />);
		assert.equal(coldHtml, "", "cold settled ChalkWaveVeil must short-circuit to null on initial mount");

		const pendingHtml = renderToStaticMarkup(<ChalkWaveVeil loaded={false} label="Sketching…" />);
		assert.match(pendingHtml, /lh-wave-veil/);
		assert.match(pendingHtml, /lh-wave-cloud-1/);
	});
});

describe("Centralized ClassroomDialogCard consistency", () => {
	it("ClassroomDialogCard and AbortTurnBody share lh-chrome-title text-lg, text-sm body, and h-9 footer actions", () => {
		const samples = [
			renderToStaticMarkup(<AbortTurnBody mode="turn" onConfirm={() => {}} onClose={() => {}} />),
			renderToStaticMarkup(
				<ClassroomDialogCard
					dialogTestId="sample-dialog"
					title="Remove this lesson?"
					footer={
						<>
							<DialogCancelButton testId="sample-cancel" label="Cancel" onClick={() => {}} />
							<DialogConfirmButton testId="sample-confirm" label="Remove" tone="destructive" onClick={() => {}} />
						</>
					}
				>
					The lesson transcript will be deleted.
				</ClassroomDialogCard>,
			),
		];
		for (const html of samples) {
			assert.match(html, /lh-chrome-title text-lg/);
			assert.match(html, /font-ui text-sm leading-relaxed/);
			assert.match(html, /\bh-9\b/);
		}
	});
});

describe("Practice end-of-sitting resume & practice-again href", () => {
	it("stays ended during follow-up prose, and cleanly resumes if a new problem is posed after End sitting", () => {
		const endedMessages = [
			{ role: "assistant", parts: [{ type: "tool-problem" }] },
			{ role: "user", parts: [{ type: "text", text: END_SITTING_REQUEST }] },
			{ role: "assistant", parts: [{ type: "text", text: "Good stopping point." }] },
		];
		assert.equal(isPracticeSittingEnded("practice", endedMessages), true);

		// Follow-up prose question after ending keeps sitting in ended state
		const followUpMessages = [
			...endedMessages,
			{ role: "user", parts: [{ type: "text", text: "Why did step 2 work?" }] },
			{ role: "assistant", parts: [{ type: "text", text: "Because the invariant held." }] },
		];
		assert.equal(isPracticeSittingEnded("practice", followUpMessages), true);

		// Learner explicitly asks for another problem and teacher poses one -> resumed!
		const resumedMessages = [
			...followUpMessages,
			{ role: "user", parts: [{ type: "text", text: "Let's proceed with next problem" }] },
			{ role: "assistant", parts: [{ type: "tool-problem" }] },
		];
		assert.equal(isPracticeSittingEnded("practice", resumedMessages), false);
	});

	it("carries picked Sky seeds or sitting topic into Practice these ideas again href", () => {
		const seededHref = buildPracticeAgainHref(
			[
				{
					parts: [
						{
							type: "data-graph-context",
							data: {
								propositions: [
									{ id: "prop_a", name: "Triangle inequality", statement: "..." },
									{ id: "prop_b", name: "Shortest path", statement: "..." },
								],
							},
						},
					],
				},
			],
			"Dijkstra Practice",
		);
		assert.equal(seededHref, "/chat/new?mode=practice&seed=prop_a%2Cprop_b");

		const topicHref = buildPracticeAgainHref([], "Dijkstra negative weights");
		assert.equal(topicHref, "/chat/new?mode=practice&topic=Dijkstra%20negative%20weights");

		const fallbackHref = buildPracticeAgainHref([], "Practice");
		assert.equal(fallbackHref, "/chat/new?mode=practice");

		const html = renderToStaticMarkup(
			<EndOfSittingCard parts={[]} minutes={12} practiceAgainHref={seededHref} />,
		);
		assert.match(html, /href="\/chat\/new\?mode=practice&amp;seed=prop_a%2Cprop_b"/);
	});
});
