/**
 * runSubmitAgent — the shared single-submit agent seam (moved verbatim from
 * extraction.ts): one TypeBox-validated submit
 * call is the whole deliverable (a pi agent purely so the model can retry a
 * schema-invalid call). The submitted value is captured from the execute
 * seam, which only fires on a schema-valid call — the ??-fill (the old zod
 * defaults) applies at the capture.
 */

import { randomUUID } from "node:crypto";
import type { Usage } from "@earendil-works/pi-ai";
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import type { TSchema } from "typebox";
import { invalidInputResult, toToolResult } from "../tool-execute.ts";
import type { ModelRole } from "../../../config.ts";
import type { PiEngine } from "../models.ts";
import { IncompleteGenerationError } from "../../core/provider-errors.ts";
import { retireAntigravitySession } from "../antigravity/stream.ts";
import { retireClaudeCodeSession } from "../claude-code/stream.ts";
import { runSubagent } from "./pi-run.ts";
import { healToolRecord } from "../tools/heal.ts";
import { healEncodedArguments } from "../../core/argument-heal.ts";

// ── the weak-model string-heal (owner, 2026-09-28; moved here from
// extraction.ts with the digest-aware redesign, 2026-09-30 — the heal
// is wire-format medicine shared by every submit agent) ──
//
// OpenRouter log evidence: weak models under a big submit payload often
// emit a whole array as ONE JSON-STRING instead of a native array
// ("propositions.0: must be object"). pi-agent-core runs
// `prepareArguments` BEFORE TypeBox validation — the sanctioned shim
// point (same doctrine as restoreMathEscapes at the display seam: heal
// weak-model wire behavior, don't punish it with a retry). Best-effort:
// heal only a string that parses to an array; anything else passes
// through untouched and fails validation exactly as before.
export function healStringifiedArrays(raw: unknown): unknown {
	if (typeof raw !== "object" || raw === null) return raw;
	const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
	for (const key of ["propositions", "chains", "links"]) {
		const v = out[key];
		if (typeof v !== "string" || v.trim().length === 0) continue;
		try {
			const parsed: unknown = JSON.parse(v);
			if (Array.isArray(parsed)) out[key] = parsed;
		} catch {
			// not a clean stringify (e.g. truncated) — leave for validation
		}
	}
	return out;
}

export async function runSubmitAgent<T>(opts: {
	role: ModelRole;
	toolName: string;
	toolDescription: string;
	parameters: TSchema;
	/** Weak-model tolerance: the old zod `.default()`s, applied to the
	 *  schema-valid raw input at the submit seam. */
	fill: (input: any) => T;
	systemPrompt: string;
	prompt: string;
	engine: PiEngine | undefined;
	signal: AbortSignal | undefined;
	onStep: (usage: Usage, model: string, step: number, finishReason: string, tools: string) => void;
	neverSubmitted: string;
	/** Extra tools beside the submit call (the auditor's graph-exploration
	 *  set, 2026-09-27): a small agentic loop instead of a bare retry. */
	extraTools?: Record<string, AgentTool<any>>;
	/** Optional turn budget for the loop; omitted = no turn-count limit. */
	maxTurns?: number;
	/** Debug: raw provider-event recording key (LH_PROVIDER_EVENTS=1). */
	chatId?: string;
	/** Weak-model argument heal at pi's prepareArguments seam (runs BEFORE
	 *  TypeBox validation — the sanctioned shim point). Identity by
	 *  default; extraction wires healStringifiedArrays here. */
	prepareArguments?: (args: unknown) => unknown;
	/** Semantic validation at the submit seam: the value is schema-valid
	 *  but may violate a PIPELINE law (coverage, echo-equality). Returning
	 *  a problem string yields an isError result (invalidInputResult) →
	 *  the model retries within maxTurns. null = accept. */
	validate?: (value: T) => string | null;
}): Promise<T> {
	let submitted: T | undefined;
	const tools: AgentTool<any>[] = [
		// healToolRecord (owner, 2026-10-09): the standard argument heal
		// over the extra tools (the auditor's graph set) — same as every
		// registry.
		...(opts.extraTools ? Object.values(healToolRecord(opts.extraTools)) : []),
		{
			name: opts.toolName,
			label: opts.toolName,
			description: opts.toolDescription,
			parameters: opts.parameters,
			prepareArguments: (args) =>
				// The standard heal composes AFTER the caller's shim (the
				// whitehead generalization, 2026-10-09) — extraction's
				// healStringifiedArrays stays the inner pass.
				healEncodedArguments(
					opts.prepareArguments ? opts.prepareArguments(args) : args,
					opts.parameters,
				) as never,
			execute: async (_toolCallId, input) => {
				const value = opts.fill(input);
				const problem = opts.validate?.(value) ?? null;
				if (problem) return invalidInputResult(opts.toolName, [problem]);
				submitted = value;
				return toToolResult(submitted);
			},
		} satisfies AgentTool<any>,
	];
	const onAssistantMessage = (message: import("@earendil-works/pi-ai").AssistantMessage, step: number) =>
		opts.onStep(
			message.usage,
			// Provider-qualified stamp (model slots wave, 2026-09-20):
			// pi reports the bare id; usage stamps carry provider:id to
			// match the price table's uniform keys.
			`${message.provider}:${message.model}`,
			step,
			message.stopReason,
			message.content.filter((c) => c.type === "toolCall").map((c) => (c as { name: string }).name).join(", ") || "(none)",
		);
	const shouldStop = (_message: import("@earendil-works/pi-ai").AssistantMessage, toolResults: import("@earendil-works/pi-ai").ToolResultMessage[]) =>
		toolResults.some((r) => r.toolName === opts.toolName && !r.isError);

	const sharedSessionId = randomUUID();
	const maxTurns = opts.maxTurns ?? 6;
	const promptStartedAt = Date.now();

	const checkLengthTruncation = (res: Awaited<ReturnType<typeof runSubagent>>) => {
		const assistants = res.newMessages.filter(
			(m): m is import("@earendil-works/pi-ai").AssistantMessage => (m as { role?: string }).role === "assistant",
		);
		const lastAssistant = assistants[assistants.length - 1];
		if (lastAssistant?.stopReason === "length") {
			throw new IncompleteGenerationError(
				`${opts.toolName} stopped early at the model's output limit (stopReason: length).`,
				lastAssistant.stopReason,
			);
		}
		return lastAssistant;
	};

	try {
		let result = await runSubagent(tools, {
			role: opts.role,
			engine: opts.engine,
			systemPrompt: opts.systemPrompt,
			prompt: opts.prompt,
			sessionId: sharedSessionId,
			keepSessionAlive: true,
			maxTurns,
			abortSignal: opts.signal,
			chatId: opts.chatId,
			onAssistantMessage,
			shouldStop,
		});
		const firstLast = checkLengthTruncation(result);

		// 1-turn in-place recovery nudge on the SAME sessionId & append-only message prefix
		// so prompt caches and warm ACP/CLI sessions hit instead of double-billing (WS-5 P-26).
		if (!submitted && !opts.signal?.aborted && maxTurns > 1 && firstLast?.stopReason === "stop") {
			const hasInitialUser = (result.newMessages[0] as { role?: string } | undefined)?.role === "user";
			const continuationMessages: AgentMessage[] = [
				...(hasInitialUser ? [] : [{ role: "user" as const, content: opts.prompt, timestamp: promptStartedAt }]),
				...result.newMessages,
				{
					role: "user",
					content:
						`Your previous reply did not invoke the required \`${opts.toolName}\` tool. ` +
						`Do not reply in prose or print JSON as text — invoke \`${opts.toolName}\` now with your complete structured payload.`,
					timestamp: Date.now(),
				},
			];
			result = await runSubagent(tools, {
				role: opts.role,
				engine: opts.engine,
				systemPrompt: opts.systemPrompt,
				messages: continuationMessages,
				sessionId: sharedSessionId,
				keepSessionAlive: true,
				maxTurns: 2,
				abortSignal: opts.signal,
				chatId: opts.chatId,
				onAssistantMessage,
				shouldStop,
			});
			checkLengthTruncation(result);
		}
	} finally {
		retireAntigravitySession(sharedSessionId);
		retireClaudeCodeSession(sharedSessionId);
	}
	if (!submitted) throw new Error(opts.neverSubmitted);
	return submitted;
}
