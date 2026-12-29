import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { ANTIGRAVITY_PROVIDER } from "../../core/contracts/antigravity.ts";
import { SEND_TO_USER_TOOL } from "../../core/native-messages.ts";
import { CLAUDE_CODE_PROVIDER } from "../claude-code/constants.ts";
import { serverExecute } from "../tool-execute.ts";

/** Claude models get the output tool (their plain text may be summarized
 *  into thinking). Antigravity ACP separates thought and prose natively so it
 *  is excluded. The side-question agent uses this directly. */
export function needsSendToUser(model: { provider: string; id: string }): boolean {
	if (model.provider === ANTIGRAVITY_PROVIDER) return false;
	return model.provider === CLAUDE_CODE_PROVIDER || model.id.toLowerCase().includes("claude");
}

/** One availability rule for the tool and its teacher-only delivery guard.
 * Practice uses ordinary final prose; explicit registries remain caller-owned. */
export function sendToUserApplies(
	kind: string,
	model: { provider: string; id: string },
	toolsOverridden: boolean,
): boolean {
	return (kind === "prober" || kind === "teacher" || kind === "lesson") && !toolsOverridden && needsSendToUser(model);
}

const sendToUserInput = Type.Object({
	message: Type.String({
		minLength: 1,
		pattern: "\\S",
		description: "Complete learner-facing message (Markdown + LaTeX).",
	}),
});

/** Claude's documented verbatim mid-turn output channel. Availability is
 * model-gated at the shared conversation-agent construction boundary;
 * the native call remains in history, and the view renders its message. */
export const sendToUserTool: AgentTool<typeof sendToUserInput> = {
	name: SEND_TO_USER_TOOL,
	label: SEND_TO_USER_TOOL,
	description:
		"**REQUIRED OUTPUT CHANNEL — ALL learner-facing messages MUST be sent via this tool** (explanations, feedback, hints, final responses — no exception for short messages or turn end). " +
		"Ordinary response text may be hidden as summarized thinking; **never rely on ordinary text to reach the learner** and do not duplicate `message` in plain text. " +
		"Does not pause or end your turn; send accompanying prose before calling a question tool, then end your turn without extra plain text.",
	parameters: sendToUserInput,
	executionMode: "sequential",
	execute: serverExecute(SEND_TO_USER_TOOL, sendToUserInput, () => "Message received for display."),
};
