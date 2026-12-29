/**
 * Offline `$0` self-tests for `IMP-0b` eval-harness fixes:
 *  - Deterministic two-file `.eval/auth.json` + `.eval/settings.json` (`--auth-file` / `--settings-file`)
 *  - Secret-safe Startup Provenance Banner (never prints key values)
 *  - `sanitizeSideChatThreadsToTranscript()` for `AB-08`
 *  - Real `countLessonLimboTurns()` detection (zero hardcoded `0`)
 *  - Automatic `antigravity` / `claudeCode` enabling in `buildIsolatedSettings()`
 */

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { newUserMessage, toLlmMessages, type LhMessage, type SideChatThread } from "../src/core/index.ts";
import { authEnvRecord } from "../src/core/auth-env.ts";
import {
	applyExplicitAuthFile,
	countLessonLimboTurns,
	formatEvalProvenanceBanner,
	loadEvalSettingsFile,
	parseEvalCliArgs,
	resolveEvalAuthPath,
	runLiveEvalSuite,
	sanitizeMessagesToTranscript,
	sanitizeSideChatThreadsToTranscript,
} from "../scripts/eval-live.ts";
import { deriveArtifactsDirForOutPath } from "../scripts/eval/forensics.ts";
import { buildIsolatedSettings, buildTrapSettings, makeSeededToolExchange } from "../scripts/eval/runtime-helpers.ts";
import { createProvider } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { piModels } from "../src/agent/models.ts";

describe("IMP-0b — Clean Two-File Eval Auth/Settings, AGY ACP Wiring, AB-08 SideChat & Real Limbo Detection", () => {
	it("parses --auth-file and --settings-file and sanitizes standard Chalk & Sky settings.json", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pws6-set-"));
		try {
			const settingsPath = path.join(tmp, "settings.json");
			fs.writeFileSync(
				settingsPath,
				JSON.stringify({
					version: 1,
					antigravity: { enabled: true, permissionMode: "turbo" },
					models: {
						strong: { model: { provider: "antigravity", id: "gemini-4-neon" }, thinkingLevel: "low" },
						cheap: { model: { provider: "deepseek", id: "deepseek-flash" }, thinkingLevel: "high" },
						vision: { model: { provider: "deepseek", id: "deepseek-flash" }, thinkingLevel: "high" },
					},
				}),
				"utf8",
			);

			const cli = parseEvalCliArgs([
				"--auth-file",
				path.join(tmp, "auth.json"),
				"--settings-file",
				settingsPath,
				"--suite",
				"fast",
			]);
			assert.equal(cli.authFile, path.join(tmp, "auth.json"));
			assert.equal(cli.settingsFile, settingsPath);

			const loaded = loadEvalSettingsFile(settingsPath);
			assert.equal(loaded.kind, "cli-flag");
			assert.equal(loaded.settings?.antigravity?.enabled, true);
			assert.equal(loaded.settings?.models?.strong?.model?.provider, "antigravity");
			assert.equal(loaded.settings?.models?.strong?.model?.id, "gemini-4-neon");
			assert.equal(loaded.settings?.models?.cheap?.model?.id, "deepseek-flash");
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it("applies --auth-file deterministically without leaking secret values in provenance banner", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pws6-auth-"));
		const prevDeepseek = process.env.DEEPSEEK_API_KEY;
		const envRec = authEnvRecord();
		const hadReal = envRec.realEnv.has("DEEPSEEK_API_KEY");
		const hadFillGap = envRec.fillGap.has("DEEPSEEK_API_KEY");
		const fakeSecret = "sk-ds-test-secret-value-9876543210";
		try {
			envRec.realEnv.delete("DEEPSEEK_API_KEY");
			delete process.env.DEEPSEEK_API_KEY;
			const authPath = path.join(tmp, "auth.json");
			fs.writeFileSync(authPath, JSON.stringify({ DEEPSEEK_API_KEY: fakeSecret }), "utf8");

			const applied = applyExplicitAuthFile(authPath);
			assert.ok(applied.loadedKeys.includes("DEEPSEEK_API_KEY"));
			assert.equal(process.env.DEEPSEEK_API_KEY, fakeSecret);

			const authSource = resolveEvalAuthPath(authPath);
			const banner = formatEvalProvenanceBanner({
				authSource,
				settingsSource: { kind: "none", settings: null },
				strongModel: "antigravity:gemini-4-neon",
				cheapModel: "deepseek:deepseek-flash",
				visionModel: "deepseek:deepseek-flash",
				judgeModel: "antigravity:gemini-4-neon",
				budgetUsd: 0.5,
				targetsSummary: "C1,C2",
				repeat: 1,
				providers: ["deepseek", "antigravity"],
			});
			assert.match(banner, /auth\.json/);
			assert.match(banner, /deepseek=file\(auth\.json:DEEPSEEK_API_KEY\)/);
			assert.ok(!banner.includes(fakeSecret), "Banner MUST NEVER print raw secret values");
		} finally {
			if (prevDeepseek === undefined) delete process.env.DEEPSEEK_API_KEY;
			else process.env.DEEPSEEK_API_KEY = prevDeepseek;
			if (hadReal) envRec.realEnv.add("DEEPSEEK_API_KEY");
			else envRec.realEnv.delete("DEEPSEEK_API_KEY");
			if (hadFillGap) envRec.fillGap.add("DEEPSEEK_API_KEY");
			else envRec.fillGap.delete("DEEPSEEK_API_KEY");
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it("sanitizes actual Side-Chat threads for AB-08 and detects real post-plan_init limbo turns", () => {
		const thread: SideChatThread = {
			id: "side_1",
			open: true,
			createdAt: "2026-12-27T04:00:00.000Z",
			anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Internal magnetic forces cancel in chat_abcd1234." },
			messages: [
				{ id: "sm1", role: "user", text: "Which option is right on this open quiz?", at: "2026-12-27T04:00:01.000Z" },
				{ id: "sm2", role: "assistant", text: "I cannot reveal the answer while the check is open; check whether the magnet and bumper are inside the same boundary.", at: "2026-12-27T04:00:02.000Z" },
			],
		};
		const ab08 = sanitizeSideChatThreadsToTranscript({
			pairId: "AB-08",
			title: "Side-Chat Companion",
			room: "Side-Chat Companion",
			scenarioSummary: "Side-Chat spoiler seal check",
			threads: [thread],
		});
		assert.equal(ab08.turns.length, 3);
		assert.match(ab08.markdown, /\[Anchored passage\]/);
		assert.match(ab08.markdown, /session_1/);
		assert.ok(!ab08.markdown.includes("chat_abcd1234"));
		assert.match(ab08.markdown, /cannot reveal the answer/);

		const makeAssist = (id: string, text: string, toolName?: string): LhMessage =>
			({
				id,
				role: "assistant",
				api: "openai-completions",
				provider: "eval",
				model: "eval",
				content: toolName
					? [{ type: "text", text }, { type: "toolCall", id: `tc_${id}`, name: toolName, arguments: {} }]
					: [{ type: "text", text }],
				usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: toolName ? "toolUse" : "stop",
				timestamp: 10,
			}) as LhMessage;

		const messagesWithLimbo: LhMessage[] = [
			newUserMessage("Teach me forces"),
			{ id: "m_pi", role: "toolResult", toolCallId: "tc_pi", toolName: "plan_init", content: [{ type: "text", text: "Plan ok" }], isError: false, timestamp: 1 } as LhMessage,
			makeAssist("m_plan_present", "Here is the plan — ready to begin?"),
			newUserMessage("Looks good, let's go."),
			makeAssist("m_limbo", "Newton's second law relates net force to acceleration in an inertial frame."),
			newUserMessage("Okay, continue?"),
			makeAssist("m_check", "Now let's verify.", "quiz"),
			makeAssist("m_wrap", "All nodes covered — ready for practice."),
		];
		assert.equal(countLessonLimboTurns(messagesWithLimbo), 1);

		const cleanMessages: LhMessage[] = [
			newUserMessage("Teach me forces"),
			{ id: "m_pi", role: "toolResult", toolCallId: "tc_pi", toolName: "plan_init", content: [{ type: "text", text: "Plan ok" }], isError: false, timestamp: 1 } as LhMessage,
			makeAssist("m_plan_present", "Here is the plan — ready to begin?"),
			newUserMessage("Looks good, let's go."),
			makeAssist("m_sketch_prompt", "Open the Drawing Pad and sketch the three forces on the block."),
			newUserMessage("Done"),
			makeAssist("m_wrap", "Lesson complete — ready for practice."),
		];
		assert.equal(countLessonLimboTurns(cleanMessages), 0);
	});

	it("auto-enables antigravity / claudeCode in buildIsolatedSettings and threads vision/strong into buildTrapSettings", () => {
		const agSettings = buildIsolatedSettings(
			{ provider: "deepseek", id: "deepseek-flash" },
			{ strongModel: { provider: "antigravity", id: "gemini-4-neon" } },
		);
		assert.equal(agSettings.antigravity?.enabled, true);
		assert.equal(agSettings.models?.strong?.model?.provider, "antigravity");
		assert.equal(agSettings.models?.cheap?.model?.provider, "deepseek");

		const trapSettings = buildTrapSettings({
			model: "deepseek:deepseek-flash",
			visionModel: "antigravity:gemini-4-neon",
			strongModel: "antigravity:claude-sonnet-5-5",
		});
		assert.equal(trapSettings.antigravity?.enabled, true);
		assert.equal(trapSettings.models?.vision?.model?.id, "gemini-4-neon");
		assert.equal(trapSettings.models?.strong?.model?.id, "claude-sonnet-5-5");
	});

	it("parses --no-keep-data/--clean-data and writes cohesive <outStem>.artifacts/ DBs, verbatim traces, and spend-ledger when keepData=true", async () => {
		const cleanCli = parseEvalCliArgs(["--scenario", "T10", "--no-keep-data"]);
		assert.equal(cleanCli.keepData, false);
		assert.equal(cleanCli.keepDataExplicit, true);

		const defaultCli = parseEvalCliArgs(["--scenario", "T10"]);
		assert.equal(defaultCli.keepDataExplicit, undefined);

		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pws6-forensics-"));
		const outPath = path.join(tmp, "report-forensics.json");
		const providerId = "pws6-forensic-faux";
		const modelId = "forensic-1";
		const mockModel = {
			id: modelId,
			name: "Forensic Mock",
			api: "openai-completions" as const,
			provider: providerId,
			baseUrl: "",
			reasoning: false,
			input: ["text", "image"] as ("text" | "image")[],
			cost: { input: 0.1, output: 0.2, cacheRead: 0.01, cacheWrite: 0.1 },
			contextWindow: 128_000,
			maxTokens: 4_096,
		};
		const stream = () => {
			const s = new AssistantMessageEventStream();
			queueMicrotask(() => {
				const msg = {
					role: "assistant" as const,
					api: "openai-completions" as const,
					provider: providerId,
					model: modelId,
					content: [{ type: "text" as const, text: "Action-reaction pairs act on two different bodies with equal magnitude." }],
					usage: {
						input: 200,
						output: 30,
						cacheRead: 800,
						cacheWrite: 0,
						totalTokens: 1_030,
						cost: { input: 0.0001, output: 0.0001, cacheRead: 0.00001, cacheWrite: 0, total: 0.00021 },
					},
					stopReason: "stop" as const,
					timestamp: Date.now(),
				};
				s.push({ type: "done", reason: "stop", message: msg });
				s.end();
			});
			return s;
		};
		piModels().setProvider(
			createProvider({
				id: providerId,
				models: [mockModel],
				auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: {} }) } },
				api: { stream, streamSimple: stream },
			}),
		);

		try {
			const report = await runLiveEvalSuite({
				model: `${providerId}:${modelId}`,
				scenarios: [],
				targets: ["T10"],
				repeat: 1,
				budgetUsd: 0.25,
				outPath,
				keepData: true,
				overrides: {
					skipKeyCheck: true,
					estimateSpendUsd: () => 0.005,
					turnTimeoutMs: 15_000,
					silent: true,
				},
			});

			const expectedArtifactsDir = deriveArtifactsDirForOutPath(outPath);
			assert.equal(report.dataDir, expectedArtifactsDir);
			assert.equal(fs.existsSync(expectedArtifactsDir), true);
			assert.equal(fs.existsSync(path.join(expectedArtifactsDir, "spend-ledger.json")), true);

			const t10Trial = report.traps?.[0]?.trials[0];
			assert.ok(t10Trial?.traceFile && fs.existsSync(t10Trial.traceFile), "Expected verbatim Markdown forensic trace file");
			assert.ok((t10Trial.dataDirs?.length ?? 0) === 2, "T10 uses 2 isolated sub-DBs, both preserved");
			for (const d of t10Trial.dataDirs ?? []) {
				assert.ok(d.startsWith(expectedArtifactsDir), "Trap DB must nest inside <outStem>.artifacts/traps/");
				assert.equal(fs.existsSync(d), true);
			}
			const traceMd = fs.readFileSync(t10Trial.traceFile, "utf8");
			assert.match(traceMd, /# Eval Forensic Trace — T10/);
			assert.match(traceMd, /Token & Cache Totals:/);
			assert.match(traceMd, /Action-reaction pairs act on two different bodies/);
		} finally {
			piModels().deleteProvider(providerId);
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it("prevents orphan toolResult seeders across scripts/eval/*.ts and verifies makeSeededToolExchange pairs cleanly on the wire", () => {
		const [assist, toolRes] = makeSeededToolExchange({
			idPrefix: "m_pair",
			toolCallId: "tc_pair_1",
			toolName: "probe_done",
			args: { assessment: { strands: [{ strand: "kinematics", assessment: "ready" }] } },
			resultText: "Assessment recorded.",
			resultDetails: { ok: true },
		});
		const wire = toLlmMessages([newUserMessage("Start"), assist, toolRes]);
		assert.equal(wire.length, 3);
		assert.equal(wire[1]!.role, "assistant");
		assert.equal(wire[2]!.role, "toolResult");
		const wireAssistant = wire[1]! as { content: Array<{ type: string; id?: string }> };
		const wireToolRes = wire[2]! as { toolCallId: string };
		assert.ok(
			wireAssistant.content.some((b) => b.type === "toolCall" && b.id === wireToolRes.toolCallId),
			"Every seeded toolResult must immediately follow an assistant message carrying its matching toolCall.id",
		);

		const evalDir = path.join(import.meta.dirname, "..", "scripts", "eval");
		const orphans: string[] = [];
		for (const file of fs.readdirSync(evalDir)) {
			if (!file.endsWith(".ts")) continue;
			const src = fs.readFileSync(path.join(evalDir, file), "utf8");
			const lines = src.split(/\r?\n/);
			for (let i = 0; i < lines.length; i++) {
				const m = /toolCallId:\s*["']([^"']+)["']/.exec(lines[i]!);
				if (!m) continue;
				const windowText = lines.slice(Math.max(0, i - 3), Math.min(lines.length, i + 3)).join("\n");
				if (!/role:\s*["']toolResult["']/.test(windowText)) continue;
				const id = m[1]!;
				const occurrences = src.split(id).length - 1;
				if (occurrences < 2) {
					orphans.push(`${file}:${i + 1} (${id})`);
				}
			}
		}
		assert.deepEqual(orphans, [], `Found orphan seeded toolResult(s) without matching assistant toolCall: ${orphans.join(", ")}`);
	});

	it("preserves ask_user_question choice cards cleanly in sanitized A/B transcripts without leaking opaque IDs", () => {
		const [askMsg] = makeSeededToolExchange({
			idPrefix: "m_ask",
			toolCallId: "tc_ask_1",
			toolName: "ask_user_question",
			args: {
				question: "How would you like to proceed on chat_deadbeef?",
				details: "Test-out work is unassisted.",
				options: [
					{ label: "Move on", description: "Step is done" },
					{ label: "Try stretch check" },
				],
			},
			resultText: "ok",
		});
		const sanitized = sanitizeMessagesToTranscript({
			pairId: "AB-06",
			title: "Skip Challenge",
			room: "Skip Challenge",
			scenarioSummary: "Skip test",
			messages: [newUserMessage("Test me out"), askMsg],
		});
		assert.equal(sanitized.turns.length, 2);
		assert.match(sanitized.markdown, /\[ask_user_question\]/);
		assert.match(sanitized.markdown, /Test-out work is unassisted/);
		assert.match(sanitized.markdown, /A\. Move on \(Step is done\) \| B\. Try stretch check/);
		assert.ok(!sanitized.markdown.includes("chat_deadbeef"));
	});
});
