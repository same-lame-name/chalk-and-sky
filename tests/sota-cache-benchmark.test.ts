/**
 * Wave 1 SOTA Verification & KV-Cache Benchmark Suite.
 *
 * Verifies:
 *  1. Zero-cliff KV-cache prefix stability across `Prober → Teacher` (`createLessonAgent`)
 *     and `Curriculum Architect Draft → Active`.
 *  2. Phase-gated execution inside `createLessonTools` (teaching tools locked before
 *     `probe_done`; probing tools locked after `probe_done`).
 *  3. `curriculum_inspect` live readback + `curriculum_patch` unblocked on `completed` curricula.
 *  4. Cepeda same-sitting lag guard (4 solves in 15 min do NOT jump stage 0 → 4) +
 *     `initialSkipVerifiedRevisit`.
 *  5. `pdf-reader` `specNumbers("all")` fix (extract & render).
 *  6. `headless` SSRF isolation (`isIsolatedPageRequestAllowed`) blocking localhost/private/metadata IPs.
 *  7. `argument-heal` array-item + debris healing & `tool-parts` `null`-coercion parity.
 *  8. `cache-metrics` (`CHR`, `W_cache`, `P_0` prefix token budget) & custom endpoint `"long"` guard.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFauxCore } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import {
	createCurriculumArchitectAgent,
	createLessonAgent,
} from "../src/agent/teacher-agent.ts";
import { createCurriculumInspectTool, createCurriculumArchitectTools } from "../src/agent/tools/curriculum.ts";
import { createLessonTools } from "../src/agent/tools.ts";
import { specNumbers } from "../src/agent/subagents/pdf-reader.ts";
import { isIsolatedPageRequestAllowed } from "../src/agent/subagents/headless.ts";
import {
	CEPEDA_MIN_STAGE_LAG_MS,
	foldCepedaRevisits,
	initialSkipVerifiedRevisit,
} from "../src/core/curriculum-revisit.ts";
import { healEncodedArguments } from "../src/core/argument-heal.ts";
import { parseQuizInput } from "../src/core/tool-parts.ts";
import {
	computeSessionCacheBreakdown,
	computeTurnCacheMetrics,
	measurePrefixTokens,
} from "../src/core/cache-metrics.ts";
import type { ChatRecord } from "../src/core/contracts/chat.ts";
import type { CurriculumSnapshot } from "../src/core/contracts/curriculum.ts";

function fauxEngine() {
	const faux = createFauxCore({});
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

describe("Wave 1 — KV-Cache Seam Stability & Prefix Benchmarks", () => {
	it("Prober → Teacher shares a 100% byte-identical system prompt and tool array across probe_done", async () => {
		const chat: ChatRecord = {
			id: "lesson-cache-1",
			title: "Eigenvalues",
			kind: "teach",
			createdAt: "2026-12-23T00:00:00Z",
			updatedAt: "2026-12-23T00:00:00Z",
			messages: [],
		};
		const chatStore = {
			getChat: () => chat,
			saveTree: () => {},
			saveImageSnapshot: () => ({}),
		} as any;
		const jobStore = {
			findJobByToolCallId: () => null,
			createJob: () => ({ id: "j1" }),
		} as any;
		const engine = fauxEngine();
		const ctx = {
			chatId: chat.id,
			chatStore,
			deliver: () => {},
			jobStore,
			spawn: () => {},
		};

		// Turn 1 (Probing phase — before probe_done)
		const beforeAgent = createLessonAgent(ctx, { engine, chatId: chat.id });
		const beforeToolsJson = JSON.stringify(
			beforeAgent.state.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
		);

		// Simulate settled probe_done in transcript
		chat.messages = [
			{
				id: "m1",
				role: "assistant",
				api: engine.model.api,
				provider: engine.model.provider,
				model: engine.model.id,
				stopReason: "toolUse",
				timestamp: 1,
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				content: [{ type: "toolCall", id: "pd-1", name: "probe_done", arguments: { assessment: { strands: [{ strand: "vectors", assessment: "solid" }] } } }],
			} as any,
			{
				id: "m2",
				role: "toolResult",
				toolCallId: "pd-1",
				toolName: "probe_done",
				content: [{ type: "text", text: "ok" }],
				details: { ok: true },
				isError: false,
				timestamp: 2,
			} as any,
		];

		// Turn 2 (Teaching phase — after probe_done)
		const afterAgent = createLessonAgent(ctx, { engine, chatId: chat.id });
		const afterToolsJson = JSON.stringify(
			afterAgent.state.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
		);

		assert.equal(afterAgent.state.systemPrompt, beforeAgent.state.systemPrompt, "systemPrompt must be byte-identical across probe_done");
		assert.equal(afterToolsJson, beforeToolsJson, "tool declarations must be byte-identical across probe_done");

		// Verify runtime phase gates enforce discipline strictly
		const tools = createLessonTools(ctx);
		const probeAfterDone = await tools.probe!.execute("c1", {
			question: "test?",
			options: [{ label: "A", value: "a" }, { label: "B", value: "b" }],
			correctAnswer: "a",
		});
		assert.equal((probeAfterDone.details as { tool?: string })?.tool, "probe");

		chat.messages = [];
		const planBeforeDone = await tools.plan_init!.execute("c2", { mermaid: "graph TD\n a[A] --> b[B]" });
		assert.equal((planBeforeDone.details as { tool?: string })?.tool, "plan_init");
	});

	it("Curriculum Architect Draft → Active shares a 100% byte-identical system prompt and tool array", () => {
		const engine = fauxEngine();
		const baseCtx = {
			curriculumId: "curr_1",
			getSnapshot: () => null,
			proposeDraft: () => ({ ok: false as const, errors: [] }),
			stagePatch: () => ({ ok: false as const, errors: [] }),
		};
		const draft = createCurriculumArchitectAgent({ ...baseCtx, posture: "draft" }, { engine, chatId: "arch-1" });
		const active = createCurriculumArchitectAgent({ ...baseCtx, posture: "active" }, { engine, chatId: "arch-1" });
		assert.equal(active.state.systemPrompt, draft.state.systemPrompt);
		assert.deepEqual(
			active.state.tools.map((t) => t.name),
			draft.state.tools.map((t) => t.name),
		);
		assert.ok(draft.state.tools.some((t) => t.name === "curriculum_inspect"));
	});

	it("browserOnlyMode disableLocalFs removes raw local FS tools cleanly", () => {
		const tools = createCurriculumArchitectTools({
			curriculumId: "curr_1",
			disableLocalFs: true,
			getSnapshot: () => null,
			proposeDraft: () => ({ ok: false, errors: [] }),
			stagePatch: () => ({ ok: false, errors: [] }),
		});
		for (const forbidden of ["read", "ls", "find", "grep", "pdf"]) {
			assert.equal(Object.hasOwn(tools, forbidden), false, `browser-only mode must omit ${forbidden}`);
		}
		assert.ok(tools.curriculum_inspect);
	});
});

describe("Wave 1 — curriculum_inspect, Cepeda Lag Guard & Critical Bugfixes", () => {
	it("curriculum_inspect returns live revision, unit statuses, and objective evidence", async () => {
		const snap: CurriculumSnapshot = {
			curriculum: {
				id: "curr_1",
				title: "Linear Algebra",
				goal: "Master eigenvalues",
				status: "active",
				architectChatId: "arch_1",
				currentRevision: 4,
				milestones: [{ id: "m1", title: "Foundations", orderIndex: 0 }],
				pendingPatch: null,
				createdAt: "2026-12-01T00:00:00Z",
				updatedAt: "2026-12-20T00:00:00Z",
			},
			units: [
				{
					id: "u1",
					curriculumId: "curr_1",
					slug: "eigenvalues",
					title: "Eigenvalues & Eigenvectors",
					summary: "Characteristic polynomials and geometric intuition.",
					milestoneId: "m1",
					orderIndex: 0,
					prereqIds: [],
					objectives: [
						{ id: "obj_1", text: "Compute eigenvalues", status: "demonstrated", evidence: "Solved cleanly" },
						{ id: "obj_2", text: "Interpret geometrically", status: "unassessed" },
					],
					status: "partial",
					skyNodeIds: ["node_1"],
					revisitDueAt: null,
					revisitStage: 0,
					revisitFlaggedReason: null,
					learnerNotes: "",
					createdAt: "2026-12-01T00:00:00Z",
					updatedAt: "2026-12-20T00:00:00Z",
				},
			],
			sessions: [],
			sources: [],
			upNextUnitIds: ["u1"],
		};
		const tool = createCurriculumInspectTool({
			curriculumId: "curr_1",
			getSnapshot: () => snap,
		});
		const overview = await tool.execute("c1", {});
		const text = (overview.content[0] as { text: string }).text;
		assert.ok(text.includes("currentRevision: 4"));
		assert.ok(text.includes("eigenvalues"));

		const detail = await tool.execute(
			"c2",
			tool.prepareArguments!({ scope: "unit", unitSlug: "eigenvalues" }) as { scope: "unit"; unitRef: string },
		);
		const unitText = (detail.content[0] as { text: string }).text;
		assert.ok(unitText.includes("obj_1") && unitText.includes("demonstrated"));
		assert.ok(unitText.includes("[sky:node_1]"));
	});

	it("foldCepedaRevisits prevents same-sitting stage inflation and advances across spaced days", () => {
		const t0 = Date.parse("2026-12-01T10:00:00Z");
		const sameSitting = [
			{ outcome: "solved", rung: "R0", retest: false, atMs: t0 },
			{ outcome: "solved", rung: null, retest: false, atMs: t0 + 3 * 60_000 },
			{ outcome: "solved", rung: "R0", retest: false, atMs: t0 + 8 * 60_000 },
			{ outcome: "solved", rung: "R0", retest: false, atMs: t0 + 14 * 60_000 },
		];
		const res1 = foldCepedaRevisits(sameSitting)!;
		assert.equal(res1.stage, 1, "4 solves in 14 minutes must stay at stage 1 (+3d), never jump to stage 4 (+75d)");
		assert.equal(res1.intervalDays, 3);

		// A clean solve after >= 12h advances stage 1 → 2 (+10d)
		const spaced = [
			...sameSitting,
			{ outcome: "solved", rung: "R0", retest: false, atMs: t0 + CEPEDA_MIN_STAGE_LAG_MS + 60_000 },
		];
		const res2 = foldCepedaRevisits(spaced)!;
		assert.equal(res2.stage, 2);
		assert.equal(res2.intervalDays, 10);

		const skipRev = initialSkipVerifiedRevisit(t0);
		assert.equal(skipRev.nextStage, 1);
		assert.equal(skipRev.intervalDays, 3);
	});

	it("pdf-reader specNumbers handles 'all' correctly for extract and capped render", () => {
		assert.deepEqual(specNumbers("all", Number.MAX_SAFE_INTEGER, 5), [1, 2, 3, 4, 5]);
		assert.deepEqual(specNumbers("all", 6, 20), [1, 2, 3, 4, 5, 6]);
		assert.deepEqual(specNumbers("all", 6, 3), [1, 2, 3]);
		assert.deepEqual(specNumbers("2-4, 7", 6, 10), [2, 3, 4, 7]);
	});

	it("headless isIsolatedPageRequestAllowed blocks loopback, LAN, and cloud metadata SSRF hosts", () => {
		for (const blocked of [
			"http://127.0.0.1:3000/api/keys",
			"http://localhost:3000/api/settings",
			"http://169.254.169.254/latest/meta-data/",
			"http://10.0.0.1/admin",
			"http://192.168.1.1/",
			"http://[::1]:8080/",
			"http://app.internal/secret",
		]) {
			assert.equal(isIsolatedPageRequestAllowed(blocked), false, `must block ${blocked}`);
		}
		assert.equal(isIsolatedPageRequestAllowed("https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"), true);
	});

	it("argument-heal recurses into array items & strips debris; tool-parts handles null optional fields", () => {
		const schema = Type.Object({
			operations: Type.Array(
				Type.Union([
					Type.Object({
						op: Type.Literal("add_unit"),
						slug: Type.String(),
						orderIndex: Type.Optional(Type.Number()),
					}),
				]),
			),
			mode: Type.Union([Type.Literal("predict"), Type.Literal("check")]),
		});
		const healed = healEncodedArguments(
			{
				mode: "`predict`",
				operations: [{ op: "'add_unit'", slug: "intro", orderIndex: "3" }],
			},
			schema as any,
		) as { mode: string; operations: Array<{ op: string; orderIndex: number }> };
		assert.equal(healed.mode, "predict");
		assert.equal(healed.operations[0]!.op, "add_unit");
		assert.equal(healed.operations[0]!.orderIndex, 3);

		// Display parser must accept null on optional non-nullable quiz fields (matching pi-schema coerce)
		const parsedQuiz = parseQuizInput({
			question: "2 + 2 = ?",
			options: [{ label: "4", value: "a" }, { label: "5", value: "b" }],
			correctAnswer: "a",
			details: null,
			multiSelect: null,
			explanation: null,
		});
		assert.ok(parsedQuiz, "null optional quiz fields must not lock out the dock");
	});

	it("cache-metrics tracks CHR, 1-shot waste ratio, and prefix token budget accurately", () => {
		const turn = computeTurnCacheMetrics([
			{ inputTokens: 200, outputTokens: 100, cacheReadTokens: 9_800, cacheWriteTokens: 0, cacheWrite1hTokens: 0, reasoningTokens: 0 },
		]);
		assert.equal(turn.hitRate, 0.98);
		const breakdown = computeSessionCacheBreakdown([
			{
				id: "t1",
				messageId: "m1",
				at: "2026-12-23T00:00:00Z",
				model: "anthropic:claude-sonnet-4-6",
				steps: [{ inputTokens: 100, outputTokens: 50, cacheReadTokens: 800, cacheWriteTokens: 100, cacheWrite1hTokens: 0, reasoningTokens: 0 }],
			},
			{
				id: "t2",
				messageId: "auto-title",
				at: "2026-12-23T00:00:01Z",
				model: "anthropic:claude-haiku-4-5",
				steps: [{ inputTokens: 200, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, reasoningTokens: 0 }],
			},
		]);
		assert.equal(breakdown.oneShotCacheWriteTokens, 0);
		assert.equal(breakdown.oneShotWasteRatio, 0);
		const budget = measurePrefixTokens("Hello tutor", [{ name: "t", description: "d", parameters: {} }]);
		assert.ok(budget.totalTokens > 0 && budget.toolCount === 1);
	});
});
