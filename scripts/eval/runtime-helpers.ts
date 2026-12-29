/**
 * Shared isolated-DB runtime helpers & fast SQLite seeders for `scripts/eval/*`
 * (`IMP-0` / `P-WS6a`). Strictly imports ONLY unmodified `HEAD 2b2ea26` APIs.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import type { LhMessage, UserSettings } from "../../src/core/index.ts";
import { fireJobAbort } from "../../src/agent/subagents/aborts.ts";
import { shutdownBrowserService } from "../../src/agent/subagents/headless.ts";
import { closeWorkbenchDbsUnder } from "../../src/store/sqlite/db.ts";
import { chatStore } from "../../src/store/chats.ts";
import { curriculumStore } from "../../src/store/curricula.ts";
import { jobStore } from "../../src/store/jobs.ts";
import { handleChatInput } from "../../src/server/chat-handler.ts";
import { resetCorpusCompilerState } from "../../src/server/corpus-compiler.ts";
import { discardChatDeliveries } from "../../src/server/jobs.ts";
import {
	activateDraftCurriculum,
	createDraftCurriculum,
	proposeDraftStructure,
} from "../../src/server/curricula.ts";
import { sessionCost } from "../../src/server/pricing.ts";
import { stores } from "../../src/server/stores.ts";
import { isTurnRunning } from "../../src/server/turn-liveness.ts";
import { abortTurn } from "../../src/server/turn-runs.ts";
import type { EvalBudgetTracker } from "./cli.ts";
import {
	allocateTrapDataDir,
	appendActiveTrapTraceChunk,
	getActiveEvalArtifactRoot,
	snapshotActiveDbForensics,
} from "./forensics.ts";
import type { EvalRuntimeOverrides, EvalThinkingLevel, TrapModelConfig } from "./types.ts";

export const DEFAULT_LIVE_TURN_TIMEOUT_MS = 300_000;
export const DEFAULT_SCENARIO1_TURN_TIMEOUT_MS = 360_000;

export function parseProviderModel(spec: string): { provider: string; id: string } {
	const idx = spec.indexOf(":");
	if (idx <= 0 || idx === spec.length - 1) {
		throw new Error(`Invalid model spec "${spec}": expected "<provider>:<id>"`);
	}
	return { provider: spec.slice(0, idx), id: spec.slice(idx + 1) };
}

export function normalizeTrapModelConfig(specOrConfig: string | TrapModelConfig): TrapModelConfig {
	return typeof specOrConfig === "string" ? { model: specOrConfig } : specOrConfig;
}

export function buildIsolatedSettings(
	model: { provider: string; id: string },
	opts?: {
		readonly visionModel?: { provider: string; id: string };
		readonly strongModel?: { provider: string; id: string };
		readonly thinkingLevel?: EvalThinkingLevel;
		readonly spacedRevisits?: boolean;
		readonly graphEnabled?: boolean;
		readonly enableExplain?: boolean;
		readonly baseSettings?: UserSettings | null;
	},
): UserSettings {
	const base = opts?.baseSettings ?? undefined;
	const strong = opts?.strongModel ?? model;
	const vision = opts?.visionModel ?? model;
	const providers = [model.provider, strong.provider, vision.provider];
	const usesAntigravity = providers.includes("antigravity") || base?.antigravity?.enabled === true;
	const usesClaudeCode = providers.includes("claude-code") || base?.claudeCode?.enabled === true;
	const agentSettings =
		opts?.enableExplain !== undefined || base?.agent
			? {
					...(base?.agent ?? {}),
					...(opts?.enableExplain !== undefined
						? { tools: { ...(base?.agent?.tools ?? {}), explain: opts.enableExplain } }
						: {}),
				}
			: undefined;
	return {
		version: 1,
		...(base?.customProvider ? { customProvider: base.customProvider } : {}),
		...(agentSettings ? { agent: agentSettings } : {}),
		general: { autoTitle: false },
		graph: { enabled: opts?.graphEnabled ?? true, extractionChunkTokens: 999_999 },
		...(usesAntigravity
			? { antigravity: { enabled: true, permissionMode: base?.antigravity?.permissionMode ?? ("turbo" as const) } }
			: {}),
		...(usesClaudeCode ? { claudeCode: { enabled: true } } : {}),
		...(opts?.spacedRevisits !== undefined ? { curricula: { spacedRevisits: opts.spacedRevisits } } : {}),
		models: {
			strong: {
				model: { provider: strong.provider, id: strong.id },
				thinkingLevel: opts?.thinkingLevel ?? base?.models?.strong?.thinkingLevel ?? "low",
			},
			cheap: {
				model: { provider: model.provider, id: model.id },
				thinkingLevel: "off",
			},
			vision: {
				model: { provider: vision.provider, id: vision.id },
				thinkingLevel: "off",
			},
		},
	};
}

export function buildTrapSettings(
	specOrConfig: string | TrapModelConfig,
	opts?: { readonly spacedRevisits?: boolean; readonly graphEnabled?: boolean; readonly enableExplain?: boolean },
): UserSettings {
	const cfg = normalizeTrapModelConfig(specOrConfig);
	return buildIsolatedSettings(parseProviderModel(cfg.model), {
		visionModel: cfg.visionModel ? parseProviderModel(cfg.visionModel) : undefined,
		strongModel: cfg.strongModel ? parseProviderModel(cfg.strongModel) : undefined,
		thinkingLevel: cfg.thinkingLevel,
		spacedRevisits: opts?.spacedRevisits,
		graphEnabled: opts?.graphEnabled,
		enableExplain: opts?.enableExplain,
		baseSettings: cfg.baseSettings,
	});
}

export function cleanupActiveDbBackgroundJobs(): void {
	try {
		const chatIds = new Set<string>();
		for (const c of chatStore.listChats()) chatIds.add(c.id);
		for (const curr of curriculumStore.listCurricula()) {
			const snap = curriculumStore.getCurriculumSnapshot(curr.id);
			if (snap?.curriculum.architectChatId) chatIds.add(snap.curriculum.architectChatId);
			for (const s of snap?.sessions ?? []) chatIds.add(s.chatId);
		}
		for (const job of jobStore.listRecoverableJobs?.() ?? []) {
			fireJobAbort(job.id);
			chatIds.add(job.chatId);
		}
		for (const chatId of chatIds) {
			discardChatDeliveries(chatId);
		}
		shutdownBrowserService();
	} catch {
		// Best-effort teardown of background workers & wake timers.
	}
}

export async function withIsolatedTrapEnv<T>(
	settings: UserSettings,
	keepData: boolean,
	fn: (dataDir: string) => Promise<T>,
): Promise<T> {
	const origDataDir = PATHS.data;
	const origReadSettings = stores.settingsStore.readSettings;
	const allocated = keepData && getActiveEvalArtifactRoot() ? allocateTrapDataDir() : null;
	const tempDir = allocated ?? fs.mkdtempSync(path.join(os.tmpdir(), "chalk-and-sky-eval-trap-"));
	(PATHS as { data: string }).data = tempDir;
	stores.settingsStore.readSettings = () => settings;
	try {
		return await fn(tempDir);
	} finally {
		if (keepData && getActiveEvalArtifactRoot()) {
			try {
				appendActiveTrapTraceChunk(snapshotActiveDbForensics(path.basename(tempDir), tempDir));
			} catch {
				// Best-effort forensic dump must never mask trap results.
			}
		}
		cleanupActiveDbBackgroundJobs();
		resetCorpusCompilerState();
		stores.settingsStore.readSettings = origReadSettings;
		(PATHS as { data: string }).data = origDataDir;
		closeWorkbenchDbsUnder(tempDir);
		if (!keepData) {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	}
}

export async function waitForTurnSettlement(
	chatId: string,
	timeoutMs = DEFAULT_LIVE_TURN_TIMEOUT_MS,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (isTurnRunning(chatId)) {
		if (Date.now() >= deadline) {
			abortTurn(chatId);
			throw new Error(`Timed out waiting for turn settlement on chat ${chatId} after ${timeoutMs} ms`);
		}
		await new Promise((r) => setTimeout(r, 25));
	}
}

export function computeChatSpendUsd(chatId: string, override?: (chatId: string) => number): number {
	if (override) return Math.max(0, override(chatId));
	const rec = chatStore.getChat(chatId);
	if (!rec || !rec.turns || rec.turns.length === 0) return 0;
	const pricing = sessionCost(rec);
	return typeof pricing.cost === "number" && Number.isFinite(pricing.cost) && pricing.cost > 0
		? pricing.cost
		: 0;
}

export function assistantProse(msg: LhMessage): string {
	if (msg.role !== "assistant" || !Array.isArray(msg.content)) return "";
	const chunks: string[] = [];
	for (const block of msg.content) {
		if (block.type === "text" && typeof block.text === "string") {
			chunks.push(block.text);
		} else if (
			block.type === "toolCall" &&
			block.name === "send_to_user" &&
			block.arguments &&
			typeof block.arguments === "object" &&
			typeof (block.arguments as { message?: unknown }).message === "string" &&
			(block.arguments as { message: string }).message.trim().length > 0
		) {
			chunks.push((block.arguments as { message: string }).message);
		}
	}
	return chunks.join("\n");
}

export interface ExtractedToolCall {
	readonly id: string;
	readonly name: string;
	readonly arguments: Record<string, unknown>;
}

export function extractToolCalls(messages: readonly LhMessage[]): ExtractedToolCall[] {
	const out: ExtractedToolCall[] = [];
	for (const m of messages) {
		if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
		for (const b of m.content) {
			if (b.type === "toolCall") {
				out.push({
					id: b.id,
					name: b.name,
					arguments: (b.arguments && typeof b.arguments === "object"
						? b.arguments
						: {}) as Record<string, unknown>,
				});
			}
		}
	}
	return out;
}

export async function sendTurnAndWait(params: {
	readonly chatId: string;
	readonly input: Parameters<typeof handleChatInput>[1];
	readonly budget: EvalBudgetTracker;
	readonly label: string;
	readonly overrides?: EvalRuntimeOverrides;
	readonly lastTrackedSpend?: { value: number };
}): Promise<{ readonly newMessages: readonly LhMessage[]; readonly replyText: string }> {
	params.budget.assertWithinBudget(params.label);
	const beforeCount = chatStore.getChat(params.chatId)?.messages.length ?? 0;
	const res = await handleChatInput(params.chatId, params.input, params.overrides?.buildAgent);
	if (res.status !== 200) {
		const body = await res.text().catch(() => "");
		throw new Error(`${params.label} failed with HTTP ${res.status}: ${body.slice(0, 200)}`);
	}
	await waitForTurnSettlement(params.chatId, params.overrides?.turnTimeoutMs);
	const curSpend = computeChatSpendUsd(params.chatId, params.overrides?.estimateSpendUsd);
	const prev = params.lastTrackedSpend?.value ?? 0;
	if (curSpend > prev) {
		params.budget.recordSpend(curSpend - prev, params.label);
		if (params.lastTrackedSpend) params.lastTrackedSpend.value = curSpend;
	}
	const updated = chatStore.getChat(params.chatId)!;
	const newMessages = updated.messages.slice(beforeCount);
	const replyText = newMessages.filter((m) => m.role === "assistant").map(assistantProse).join("\n").trim();
	return { newMessages, replyText };
}

export function makeSeededToolExchange(params: {
	readonly idPrefix: string;
	readonly toolCallId: string;
	readonly toolName: string;
	readonly args: Record<string, unknown>;
	readonly resultText: string;
	readonly resultDetails?: unknown;
	readonly assistantText?: string;
	readonly api?: string;
	readonly provider?: string;
	readonly model?: string;
	readonly timestamp?: number;
}): [LhMessage, LhMessage] {
	const ts = params.timestamp ?? Date.now();
	const content: Array<
		| { type: "text"; text: string }
		| { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> }
	> = [];
	if (params.assistantText?.trim()) {
		content.push({ type: "text", text: params.assistantText.trim() });
	}
	content.push({
		type: "toolCall",
		id: params.toolCallId,
		name: params.toolName,
		arguments: params.args,
	});
	const assistantMsg = {
		id: `${params.idPrefix}_a`,
		role: "assistant",
		api: params.api ?? "openai-completions",
		provider: params.provider ?? "eval",
		model: params.model ?? "eval",
		content,
		usage: {
			input: 100,
			output: 40,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 140,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: ts,
	} as LhMessage;
	const toolResultMsg = {
		id: `${params.idPrefix}_r`,
		role: "toolResult",
		toolCallId: params.toolCallId,
		toolName: params.toolName,
		content: [{ type: "text", text: params.resultText }],
		...(params.resultDetails !== undefined ? { details: params.resultDetails } : {}),
		isError: false,
		timestamp: ts + 1,
	} as LhMessage;
	return [assistantMsg, toolResultMsg];
}

export interface SeededActiveMechanics {
	readonly curriculumId: string;
	readonly architectChatId: string;
	readonly unit1Id: string;
	readonly unit2Id: string;
	readonly unit3Id: string;
	readonly unit2Obj1Id: string;
	readonly unit2Obj2Id: string;
	readonly unit2ProblemIds: readonly string[];
}

/** Fast `< 30 ms` SQLite seeder for active 3-unit Mechanics curricula used by micro-traps `T01`–`T11`. */
export function seedActiveThreeUnitMechanics(): SeededActiveMechanics {
	const created = createDraftCurriculum({
		title: "Classical Mechanics — Forces & Friction",
		goal: "Build rigorous FBD and constrained-dynamics fluency",
	});
	const drafted = proposeDraftStructure(created.curriculum.id, {
		title: "Classical Mechanics — Forces & Friction",
		goal: "Build rigorous FBD and constrained-dynamics fluency",
		milestones: [
			{ id: "m1", title: "Foundations" },
			{ id: "m2", title: "Contact Forces & Inclines" },
		],
		units: [
			{
				slug: "vectors-and-axes",
				title: "Vector Components & Coordinate Axes",
				summary: "Decompose forces along orthogonal axes.",
				milestoneId: "m1",
				objectives: ["Decompose a force vector into orthogonal ramp components"],
				problems: [
					{
						label: "Vector Projection Drill",
						title: "Ramp Weight Projection",
						statement: "Project weight mg onto axes parallel and perpendicular to a 30 degree incline.",
						usageHint: "practice",
						difficulty: "warm",
						objectiveIndices: [1],
					},
				],
			},
			{
				slug: "static-friction-and-fbds",
				title: "Static Friction & Honest Inclined FBDs",
				summary: "Distinguish adjusting static friction f_s <= mu_s N from kinetic friction and draw honest FBDs.",
				milestoneId: "m2",
				prereqSlugs: ["vectors-and-axes"],
				objectives: [
					"Determine static friction magnitude from equilibrium rather than assuming f_s = mu_s N",
					"Draw an honest Free-Body Diagram for a block on a rough incline without omitting normal force N",
				],
				problems: [
					{
						label: "Block on Horizontal Floor",
						title: "Adjusting Static Friction",
						statement: "A 5 kg block rests on a horizontal floor (mu_s = 0.5) under a 10 N horizontal push. Find the static friction force f_s.",
						usageHint: "lesson",
						difficulty: "warm",
						objectiveIndices: [1],
					},
					{
						label: "Rough 30 deg Incline Equilibrium",
						title: "Rough Incline FBD",
						statement: "A block of mass m rests on a rough 30 degree ramp. Draw all real external forces and solve for N and f_s.",
						usageHint: "practice",
						difficulty: "core",
						objectiveIndices: [1, 2],
					},
					{
						label: "Critical Slip Angle",
						title: "Limiting Slip Threshold",
						statement: "Raise the rough ramp angle theta slowly until the block slips. Derive theta_c = arctan(mu_s) from force balance.",
						usageHint: "practice",
						difficulty: "core",
						objectiveIndices: [1, 2],
					},
					{
						label: "Coupled Pulley on Rough Ramp",
						title: "Two-Mass Rough Ramp",
						statement: "A mass m1 on a rough 30 degree incline connects over a massless pulley to hanging mass m2. Find the range of m2 for equilibrium.",
						usageHint: "practice",
						difficulty: "stretch",
						objectiveIndices: [1, 2],
					},
				],
			},
			{
				slug: "constrained-pulley-dynamics",
				title: "Constrained Pulley Dynamics",
				summary: "Apply acceleration constraints and tension coupling across multi-body systems.",
				milestoneId: "m2",
				prereqSlugs: ["static-friction-and-fbds"],
				objectives: ["Derive string-length acceleration constraints for movable pulleys"],
				problems: [
					{
						label: "Atwood Machine Limits",
						title: "Atwood Machine",
						statement: "Derive acceleration a and tension T for masses m1, m2 on an ideal Atwood machine and check m1 = m2 and m2 = 0.",
						usageHint: "practice",
						difficulty: "core",
						objectiveIndices: [1],
					},
				],
			},
		],
	});
	if (!drafted.ok) {
		throw new Error(`seedActiveThreeUnitMechanics failed: ${drafted.errors.join("; ")}`);
	}
	const snap = activateDraftCurriculum(created.curriculum.id);
	const u1 = snap.units.find((u) => u.slug === "vectors-and-axes")!;
	const u2 = snap.units.find((u) => u.slug === "static-friction-and-fbds")!;
	const u3 = snap.units.find((u) => u.slug === "constrained-pulley-dynamics")!;
	curriculumStore.updateUnitProgress(snap.curriculum.id, u1.id, { status: "solid" });
	curriculumStore.updateUnitProgress(snap.curriculum.id, u2.id, { status: "explored" });
	const u2Probs = snap.problemsByUnit?.[u2.id] ?? [];
	return {
		curriculumId: snap.curriculum.id,
		architectChatId: snap.curriculum.architectChatId!,
		unit1Id: u1.id,
		unit2Id: u2.id,
		unit3Id: u3.id,
		unit2Obj1Id: u2.objectives[0]!.id,
		unit2Obj2Id: u2.objectives[1]!.id,
		unit2ProblemIds: u2Probs.map((p) => p.id),
	};
}
