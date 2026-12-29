import type { ToolCallHooks } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { QUESTION_TOOLS } from "../core/pending.ts";
import { SEND_TO_USER_TOOL, sendToUserText } from "../core/native-messages.ts";
import { rejectedSendToUserReason } from "./claude-code/rejected-output.ts";
import { sendToUserApplies } from "./tools/send-to-user.ts";

export const NARRATION_GUARD_MAX_BLOCKS = 2;

export const NARRATION_BLOCK_REASON =
	"This response contains narration but no delivered learner-facing prose. Write the explanation or commentary the learner needs through `send_to_user`, then retry this question. Deliver learner-facing content, not internal reasoning.";

export const BARE_SEND_TO_USER_BLOCK_REASON =
	"Your `send_to_user` call used the bare tool name, so it was rejected and the learner has not seen that message. Resend it through `send_to_user` (exposed as `mcp__learnharness__send_to_user`), then retry this question.";

export const INVALID_JSON_SEND_TO_USER_BLOCK_REASON =
	"Your `send_to_user` call had invalid JSON input, so the learner has not seen that message. Resend it through `send_to_user` (exposed as `mcp__learnharness__send_to_user`) with valid JSON input, then retry this question.";

export const SEND_TO_USER_DELIVERY_RULE =
	"## Delivering your prose\n\n" +
	"Deliver learner-facing prose through `send_to_user`; ordinary response text may be converted into summarized thinking instead of reaching the learner. " +
	"Send the complete explanation, example, or commentary before calling the accompanying question tool. " +
	"Question-only turns do not require an extra message. " +
	"A question whose response contains narration but no delivered prose may be rejected so you can deliver the missing explanation and retry.";

export function narrationGuardApplies(
	kind: string,
	model: { provider: string; id: string },
	toolsOverridden: boolean,
): boolean {
	return (kind === "teacher" || kind === "lesson") && sendToUserApplies(kind, model, toolsOverridden);
}

export function isNarrationBlock(block: { type: string; thinkingSignature?: string }): boolean {
	if (block.type !== "thinking" || typeof block.thinkingSignature !== "string") return false;
	try {
		return Buffer.from(block.thinkingSignature, "base64").subarray(0, 60).includes("narration");
	} catch {
		return false;
	}
}

function isGuardedQuestionTool(toolName: string, extraQuestionTools?: ReadonlySet<string>): boolean {
	return (QUESTION_TOOLS as readonly string[]).includes(toolName) || Boolean(extraQuestionTools?.has(toolName));
}

export function questionLacksDeliveredProse(
	message: AssistantMessage,
	toolName: string,
	delivered = false,
	extraQuestionTools?: ReadonlySet<string>,
): boolean {
	if (!isGuardedQuestionTool(toolName, extraQuestionTools)) return false;
	if (!message.content.some(isNarrationBlock as (b: AssistantMessage["content"][number]) => boolean)) return false;
	return !delivered && !message.content.some((b) => b.type === "text" && b.text.trim().length > 0);
}

/** A question in a response whose learner-facing output was rejected by the CLI. */
function rejectedOutputBlockReason(
	message: AssistantMessage,
	toolName: string,
	delivered: boolean,
	extraQuestionTools?: ReadonlySet<string>,
): string | undefined {
	if (delivered || !isGuardedQuestionTool(toolName, extraQuestionTools)) return undefined;
	switch (rejectedSendToUserReason(message)) {
		case "bare-name": return BARE_SEND_TO_USER_BLOCK_REASON;
		case "invalid-json": return INVALID_JSON_SEND_TO_USER_BLOCK_REASON;
		default: return undefined;
	}
}

export function questionFollowsRejectedOutput(
	message: AssistantMessage,
	toolName: string,
	delivered = false,
	extraQuestionTools?: ReadonlySet<string>,
): boolean {
	return rejectedOutputBlockReason(message, toolName, delivered, extraQuestionTools) !== undefined;
}

export function makeNarrationGuard(extraQuestionTools?: ReadonlySet<string>): ToolCallHooks {
	let blocked = 0;
	// The sequential output/question tools run in call order. Credit only a
	// successful output already executed for THIS response, never a later
	// call, an older lesson, or a failed/aborted output. State is run-local.
	const delivered = new WeakSet<AssistantMessage>();
	return {
		beforeToolCall: async ({ assistantMessage, toolCall }) => {
			if (blocked >= NARRATION_GUARD_MAX_BLOCKS) return undefined;
			const wasDelivered = delivered.has(assistantMessage);
			const reason = rejectedOutputBlockReason(assistantMessage, toolCall.name, wasDelivered, extraQuestionTools)
				?? (questionLacksDeliveredProse(assistantMessage, toolCall.name, wasDelivered, extraQuestionTools) ? NARRATION_BLOCK_REASON : undefined);
			if (!reason) return undefined;
			blocked++;
			return { block: true, reason };
		},
		afterToolCall: async ({ assistantMessage, toolCall, result, isError }) => {
			if (toolCall.name === SEND_TO_USER_TOOL && !isError && !result.isError && sendToUserText(toolCall) !== undefined) {
				delivered.add(assistantMessage);
			}
			return undefined;
		},
	};
}
