import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { simplifyChains } from "../src/core/graph.ts";
import { incrementalLayout } from "../src/core/layout.ts";
import { compactionCutIndex } from "../src/core/compaction.ts";
import {
	endsInDismissal,
	isNeutralTailMarker,
	needsContinuation,
	newPlanBlockMessage,
	probeHandoffOwed,
	tailIgnoringNeutralMarkers,
	type LhMarkerMessage,
	type LhMessage,
} from "../src/core/native-messages.ts";
import { pdfWasmDir } from "../src/agent/subagents/pdf-ops.ts";
import type { GraphChain } from "../src/core/contracts.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeChain(id: string, premises: string[], conclusion: string, createdAt = "2026-01-01T00:00:00.000Z"): GraphChain {
	return {
		id,
		premises,
		conclusion,
		createdAt,
		provenance: [{ chatId: "c_1", messageId: "" }],
	};
}

function makeAssistant(
	id: string,
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): LhMessage {
	return {
		id,
		role: "assistant",
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4",
		content,
		usage: {
			input: 100,
			output: 50,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 150,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 1_700_000_000_000,
	};
}

function makeUser(id: string, text: string): LhMessage {
	return {
		id,
		role: "user",
		content: text,
		timestamp: 1_700_000_000_000,
	};
}

function makeToolResult(
	id: string,
	toolCallId: string,
	toolName: string,
	details: ToolResultMessage["details"] = null,
	isError = false,
): LhMessage & ToolResultMessage {
	return {
		id,
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text: "ok" }],
		details,
		isError,
		timestamp: 1_700_000_000_000,
	};
}

function makeCompactionMarker(id: string, firstKeptMessageId: string): LhMarkerMessage {
	return {
		id,
		role: "custom",
		customType: "compaction",
		content: "summary",
		display: true,
		details: { firstKeptMessageId, tokensBefore: 5000, model: "anthropic:claude-sonnet-4" },
		timestamp: 1_700_000_000_000,
	};
}

describe("Phase U-1: Core Data, PDF WASM, Compaction & Electron Hardening", () => {
	it("U-1.1: simplifyChains preserves independent chains when alternative requires a missing co-premise, while still dropping genuinely derivable redundant chains", () => {
		// Case 1: [A, B, Z] => X and [X] => Y, plus independent [A, B] => Y.
		// [A, B] cannot derive X (missing co-premise Z), so [A, B] => Y MUST survive!
		const preserved = simplifyChains([
			makeChain("arg_abz_x", ["n_a", "n_b", "n_z"], "n_x", "2026-01-01T00:00:00.000Z"),
			makeChain("arg_x_y", ["n_x"], "n_y", "2026-01-01T00:00:01.000Z"),
			makeChain("arg_ab_y", ["n_a", "n_b"], "n_y", "2026-01-01T00:00:02.000Z"),
		]);
		assert.ok(
			preserved.some((c) => c.id === "arg_ab_y"),
			"independent chain [A,B]=>Y must not be dropped when [A,B,Z]=>X requires missing co-premise Z",
		);
		assert.equal(preserved.length, 3);

		// Case 2: [A, B] => X and [X, C] => Y, plus redundant [A, B, C] => Y.
		// [A, B, C] genuinely derives X and already has C, so [A, B, C] => Y IS redundant and drops!
		const pruned = simplifyChains([
			makeChain("arg_ab_x", ["n_a", "n_b"], "n_x", "2026-01-01T00:00:00.000Z"),
			makeChain("arg_xc_y", ["n_x", "n_c"], "n_y", "2026-01-01T00:00:01.000Z"),
			makeChain("arg_abc_y", ["n_a", "n_b", "n_c"], "n_y", "2026-01-01T00:00:02.000Z"),
		]);
		assert.equal(
			pruned.some((c) => c.id === "arg_abc_y"),
			false,
			"genuinely derivable [A,B,C]=>Y is still pruned via Horn-clause proof",
		);
		assert.equal(pruned.length, 2);
	});

	it("U-1.2: incrementalLayout seeds connected chains of new nodes wave-by-wave near their neighbors rather than stranding them on the orphan rim", () => {
		// Existing anchored core centered near (0, 0) with radius ~180 so rimRadius > 300
		const previous = new Map([
			["n_core_1", { x: -180, y: 0 }],
			["n_core_2", { x: 180, y: 0 }],
			["n_core_3", { x: 0, y: 180 }],
			["n_core_4", { x: 0, y: -180 }],
		]);
		const nodes = [
			{ id: "n_core_1" },
			{ id: "n_core_2" },
			{ id: "n_core_3" },
			{ id: "n_core_4" },
			{ id: "n_wave_1" },
			{ id: "n_wave_2" },
			{ id: "n_orphan" },
		];
		const edges = [
			{ from: "n_core_1", to: "n_core_2" },
			{ from: "n_core_2", to: "n_core_3" },
			{ from: "n_core_3", to: "n_core_4" },
			{ from: "n_core_4", to: "n_core_1" },
			{ from: "n_core_1", to: "n_wave_1" },
			{ from: "n_wave_1", to: "n_wave_2" },
		];
		const out = incrementalLayout(nodes, edges, previous);
		const wave2 = out.get("n_wave_2")!;
		const core1 = out.get("n_core_1")!;
		const orphan = out.get("n_orphan")!;
		const distWave2ToCore1 = Math.hypot(wave2.x - core1.x, wave2.y - core1.y);
		const distOrphanToCenter = Math.hypot(orphan.x, orphan.y);
		assert.ok(
			distWave2ToCore1 < 220,
			`expected wave-2 neighbor n_wave_2 to settle near n_core_1 (dist=${Math.round(distWave2ToCore1)})`,
		);
		assert.ok(
			distOrphanToCenter > 240,
			`expected edgeless orphan to remain anchored on rim (radius=${Math.round(distOrphanToCenter)})`,
		);
	});

	it("U-1.3: compaction skips failed/aborted assistants when cutting and neutral tail markers preserve continuation/dismissal/handoff checks", () => {
		const bigText = "word ".repeat(300);
		const messages: LhMessage[] = [
			makeUser("u1", bigText),
			makeAssistant("a1", [{ type: "text", text: bigText }], "stop"),
			makeUser("u2", "follow-up question"),
			makeAssistant("a2", [{ type: "toolCall", id: "tc_1", name: "read", arguments: { path: "a.md" } }], "toolUse"),
			makeToolResult("tr1", "tc_1", "read"),
			makeAssistant("a_err", [{ type: "text", text: "partial error" }], "error"),
		];
		// Small keepRecentTokens budget forces a cut near the end — must NEVER cut onto a_err!
		const cut = compactionCutIndex(messages, 80);
		assert.notEqual(messages[cut]?.id, "a_err", "compactionCutIndex must never cut onto a failed assistant turn");
		assert.ok(cut <= 3, `expected cut at or before tool-bearing turn a2 (index 3), got ${cut}`);

		// Neutral tail markers: compaction + plan-block between assistant call and tool result, or at tail
		const quizCall = makeAssistant(
			"a_q",
			[{ type: "toolCall", id: "tc_q", name: "quiz", arguments: { question: "Q?" } }],
			"toolUse",
		);
		const planBlock = newPlanBlockMessage("tc_plan", { nodes: [] });
		const quizAnswer = makeToolResult("tr_q", "tc_q", "quiz", { kind: "quiz", answers: [0] });
		const compactionAtTail = makeCompactionMarker("cmp_1", "a_q");

		assert.equal(isNeutralTailMarker(compactionAtTail), true);
		assert.equal(isNeutralTailMarker(planBlock), true);
		assert.equal(tailIgnoringNeutralMarkers([quizCall, quizAnswer, compactionAtTail]).length, 2);

		// Compaction marker landing between call and result OR after result still preserves needsContinuation
		assert.equal(
			needsContinuation([quizCall, planBlock, compactionAtTail, quizAnswer, compactionAtTail]),
			true,
			"needsContinuation survives compaction and plan-block markers",
		);

		// Dismissal followed by compaction marker still registers as endsInDismissal
		const dismissed = makeToolResult("tr_d", "tc_q", "quiz", { dismissed: true });
		assert.equal(endsInDismissal([quizCall, dismissed, compactionAtTail]), true);

		// Probe handoff followed by compaction marker still registers as probeHandoffOwed
		const probeCall = makeAssistant(
			"a_p",
			[{ type: "toolCall", id: "tc_p", name: "probe_done", arguments: {} }],
			"toolUse",
		);
		const probeRes = makeToolResult("tr_p", "tc_p", "probe_done", { ok: true });
		assert.equal(probeHandoffOwed([probeCall, probeRes, compactionAtTail]), true);
	});

	it("U-1.4: pdfWasmDir resolves bundled pdfjs-dist WASM decoders and standalone build traces & verifies them", () => {
		const wasmDir = pdfWasmDir();
		assert.ok(wasmDir.endsWith("/"), "pdfjs requires a trailing slash on wasmUrl even on Windows");
		for (const file of ["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm"]) {
			assert.ok(fs.existsSync(path.join(wasmDir, file)), `missing bundled PDF.js decoder ${file}`);
		}
		const nextConfig = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
		assert.ok(
			nextConfig.includes("node_modules/pdfjs-dist/wasm/**/*"),
			"next.config.ts must trace pdfjs-dist/wasm/**/* into standalone",
		);
		const buildServer = fs.readFileSync(path.join(ROOT, "scripts", "build-server.mjs"), "utf8");
		assert.ok(
			buildServer.includes("jbig2.wasm") && buildServer.includes("openjpeg.wasm") && buildServer.includes("qcms_bg.wasm"),
			"build-server.mjs must verify PDF.js WASM decoders in standalone",
		);
	});

	it("U-1.5: electron/main.cjs observes async stdout EPIPE without recursive logging loop", () => {
		const mainSrc = fs.readFileSync(path.join(ROOT, "electron", "main.cjs"), "utf8");
		assert.ok(mainSrc.includes("stdoutState"), "electron/main.cjs tracks stdoutState");
		assert.ok(mainSrc.includes("stopMirroringStdout"), "electron/main.cjs defines stopMirroringStdout");
		assert.ok(
			mainSrc.includes('process.stdout?.on("error", stopMirroringStdout)'),
			"electron/main.cjs attaches async stdout error listener",
		);
		assert.ok(mainSrc.includes('err?.code !== "EPIPE"'), "EPIPE errors do not recursively re-enter log()");
	});
});
