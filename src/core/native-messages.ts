/**
 * THE NATIVE MESSAGE RECORD (Wave B): model-facing `toLlmMessages` seam +
 * canonical re-exports of constructors (`native-message-constructors.ts`) and
 * transcript scans (`native-message-scans.ts`).
 */
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ImageContent, Message, UserMessage } from "@earendil-works/pi-ai";
import { activeCompactionOf, keptIndexFor } from "./compaction.ts";
import { expandCitationsForModel } from "./citations.ts";
import { readPluginProblemSubmission } from "./plugin-problems.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import {
	failedOutputCallIds,
	INTERRUPTED_TEXT,
	nativeAnswerContent,
	SEND_TO_USER_TOOL,
	sendToUserText,
	type LhMarkerMessage,
	type LhMessage,
} from "./native-message-constructors.ts";
import { pluginQuestionResultMatches, resultIdsFrom } from "./native-message-scans.ts";

export {
	asAgentMessages,
	cliContextWindowOf,
	concludedByDismissalPair,
	DISMISSED_ANSWER_JIT_NOTE,
	failedOutputCallIds,
	INTERRUPTED_TEXT,
	isNeutralTailMarker,
	isSideQuestionMarker,
	nativeAnswerContent,
	tailIgnoringNeutralMarkers,
	tailIgnoringSideQuestions,
	nativeInlineImageContent,
	newAnswerResult,
	newCurriculumContextMessage,
	newCurriculumDeltaMessage,
	newGraphContextMessage,
	newHandoffMessage,
	newMessageId,
	newNextMessage,
	newPlanBlockMessage,
	newProblemDismissedMarker,
	newThinkingMessage,
	newUserMessage,
	newUserSteer,
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	SEND_TO_USER_TOOL,
	sendToUserText,
	userFacingTextOf,
	type CurriculumContextMarkerDetails,
	type CurriculumDeltaArea,
	type CurriculumDeltaMarkerDetails,
	type CurriculumSyncWatermark,
	type GraphContextPick,
	type LhMarkerMessage,
	type LhMessage,
} from "./native-message-constructors.ts";

export {
	activeProblemOccurrenceOf,
	activeProblemOf,
	answeredCallIds,
	danglingPluginQuestionOf,
	danglingQuestionOf,
	endsInDismissal,
	endsInQuestionRecovery,
	hasProbeDone,
	hasUnresolvedQuestion,
	malformedQuestionsOf,
	modelSolutionForConclude,
	nativeInputCause,
	needsContinuation,
	pendingPluginQuestionOf,
	pendingProblemDismissalOf,
	pendingQuestionOf,
	pluginQuestionCallsOf,
	pluginQuestionResultMatches,
	practiceProblemForCall,
	probeDoneResultIds,
	probeHandoffOwed,
	problemInputForConclude,
	questionCallsOf,
	reconstructRequestCause,
	writeAheadDismissalConcludeIndex,
	type NativeInputCause,
	type PluginQuestionCall,
	type QuestionCall,
	type ReconstructedCause,
	type RequestCause,
} from "./native-message-scans.ts";

function expandUserCitations(message: UserMessage): UserMessage {
	if (typeof message.content === "string") return { ...message, content: expandCitationsForModel(message.content) };
	return {
		...message,
		content: message.content.map((block) => (block.type === "text" ? { ...block, text: expandCitationsForModel(block.text) } : block)),
	};
}

function isLeadingSyntheticContextMarker(m: AgentMessage | undefined): m is LhMarkerMessage {
	if (!m || (m as { role?: string }).role !== "custom") return false;
	const type = (m as LhMarkerMessage).customType;
	return type === "curriculum-context" || type === "graph-context";
}

function isSkippedNonWireMarker(
	m: AgentMessage | undefined,
	hasCompactionHead: boolean,
	supersededCurriculumDeltaBeforeTs: number | null = null,
): boolean {
	if (!m || (m as { role?: string }).role !== "custom") return false;
	const marker = m as LhMarkerMessage;
	if (marker.customType === "plan-block" || marker.customType === "problem-dismissed") return true;
	if (marker.customType === "side-question" && !marker.content) return true;
	if (marker.customType === "curriculum-delta") {
		if (!marker.content.trim()) return true;
		if (supersededCurriculumDeltaBeforeTs !== null && marker.timestamp <= supersededCurriculumDeltaBeforeTs) {
			return true;
		}
	}
	if (marker.customType === "compaction" && hasCompactionHead) return true;
	return false;
}

function latestCurriculumContextBefore(messages: readonly LhMessage[], endExclusive: number): LhMarkerMessage | null {
	for (let i = Math.min(endExclusive, messages.length) - 1; i >= 0; i--) {
		const m = messages[i];
		if (m && (m as { role?: string }).role === "custom" && (m as LhMarkerMessage).customType === "curriculum-context") {
			const marker = m as LhMarkerMessage;
			if (marker.content.trim()) return marker;
		}
	}
	return null;
}

function latestGraphContextBefore(messages: readonly LhMessage[], endExclusive: number): LhMarkerMessage | null {
	for (let i = Math.min(endExclusive, messages.length) - 1; i >= 0; i--) {
		const m = messages[i];
		if (m && (m as { role?: string }).role === "custom" && (m as LhMarkerMessage).customType === "graph-context") {
			const marker = m as LhMarkerMessage;
			if (marker.content.trim()) return marker;
		}
	}
	return null;
}

function foldSyntheticPrefixIntoUserMessage(prefixText: string, user: UserMessage): UserMessage {
	const expanded = expandUserCitations(user);
	const existing =
		typeof expanded.content === "string"
			? (expanded.content ? [{ type: "text" as const, text: expanded.content }] : [])
			: [...expanded.content];
	return {
		...expanded,
		content: [{ type: "text" as const, text: prefixText }, ...existing],
	};
}

export interface ToLlmMessagesOptions {
	/**
	 * When true (non-Claude model or room without `send_to_user` mounted), project
	 * prior settled `send_to_user` calls as plain assistant text blocks on the wire
	 * and drop their synthetic ack `toolResult`s (0 SQLite mutations; 100% byte-identical
	 * when false/omitted for Claude → Claude continuity).
	 */
	readonly inlineSendToUser?: boolean;
}

/**
 * AgentMessage[] → provider wire (`convertToLlm` for pi-agent-core):
 * strips app-only metadata, flattens custom markers, applies active compaction
 * cut (pinning prior `curriculum-context` ahead of the summary), coalesces
 * leading synthetic context markers with the opening user turn so strict
 * role-alternation templates never see consecutive leading `user` turns,
 * expands learner citations, optionally projects prior `send_to_user` calls
 * into plain assistant text when switching Claude → non-Claude, and synthesizes
 * interrupted results for unanswered calls in completed generations.
 */
export function toLlmMessages(messages: readonly AgentMessage[], options?: ToLlmMessagesOptions): Message[] {
	const inlineSendToUser = options?.inlineSendToUser === true;
	const lhMessages = messages as readonly LhMessage[];
	const failedSendToUserCalls = inlineSendToUser ? failedOutputCallIds(lhMessages) : null;
	const active = activeCompactionOf(lhMessages);
	let start = 0;
	let head: Message | null = null;
	let pinnedCurriculumText: string | null = null;
	let pinnedGraphText: string | null = null;
	let supersededCurriculumDeltaBeforeTs: number | null = null;
	if (active) {
		const kept = keptIndexFor(lhMessages, active);
		if (kept > 0) {
			start = kept;
			const refreshedCurriculum = active.details.refreshedCurriculumContext;
			const pinnedCurriculum = refreshedCurriculum ? null : latestCurriculumContextBefore(lhMessages, kept);
			pinnedCurriculumText = refreshedCurriculum?.content ?? pinnedCurriculum?.content ?? null;
			if (refreshedCurriculum) {
				supersededCurriculumDeltaBeforeTs = active.timestamp;
			}
			const refreshedGraph =
				typeof active.details.refreshedGraphContext === "string" && active.details.refreshedGraphContext.trim()
					? active.details.refreshedGraphContext
					: null;
			const pinnedGraph = refreshedGraph ? null : latestGraphContextBefore(lhMessages, kept);
			pinnedGraphText = refreshedGraph ?? pinnedGraph?.content ?? null;
			const headText = [pinnedCurriculumText, pinnedGraphText, active.content]
				.filter((part): part is string => Boolean(part && part.trim()))
				.join("\n\n---\n\n");
			head = {
				role: "user",
				content: [{ type: "text", text: headText }],
				timestamp: active.timestamp,
			};
		}
	}
	const leading =
		(messages[0] as { role?: string } | undefined)?.role === "system" ? (messages[0] as Message) : null;
	const out: Message[] = [];
	if (leading) out.push(leading);

	let i = leading ? Math.max(start, 1) : start;
	if (head) {
		// Fold any leading synthetic context markers immediately at the cut
		// boundary into the compaction head (avoiding consecutive synthetic user turns
		// while leaving the kept conversation tail verbatim).
		const extraLeading: string[] = [];
		while (i < messages.length) {
			const candidate = messages[i];
			if (isSkippedNonWireMarker(candidate, true, supersededCurriculumDeltaBeforeTs)) {
				i++;
				continue;
			}
			if (isLeadingSyntheticContextMarker(candidate)) {
				if (
					candidate.content.trim() &&
					candidate.content !== pinnedCurriculumText &&
					candidate.content !== pinnedGraphText &&
					!(candidate.customType === "graph-context" && active?.details.refreshedGraphContext)
				) {
					extraLeading.push(candidate.content);
				}
				i++;
				continue;
			}
			break;
		}
		if (extraLeading.length > 0 && Array.isArray(head.content) && head.content[0]?.type === "text") {
			head = {
				...head,
				content: [{ type: "text", text: `${head.content[0].text}\n\n---\n\n${extraLeading.join("\n\n---\n\n")}` }],
			};
		}
		out.push(head);
	} else {
		// Coalesce leading synthetic context markers (`curriculum-context`,
		// `graph-context`) and fold them into an immediately following leading
		// `role: "user"` turn so Turn 1..N emits strictly ONE leading `user`
		// message (preventing HTTP 400 on strict templates while preserving
		// byte-identical Turn 1 prefixes for KV caches and ACP/CLI reuse).
		const syntheticTexts: string[] = [];
		let syntheticTs: number | undefined;
		let scan = i;
		while (scan < messages.length) {
			const candidate = messages[scan];
			if (isSkippedNonWireMarker(candidate, false, null)) {
				scan++;
				continue;
			}
			if (isLeadingSyntheticContextMarker(candidate)) {
				if (candidate.content.trim()) {
					syntheticTexts.push(candidate.content);
					syntheticTs ??= candidate.timestamp;
				}
				scan++;
				continue;
			}
			break;
		}
		if (syntheticTexts.length > 0) {
			i = scan;
			const combined = syntheticTexts.join("\n\n---\n\n");
			const next = messages[i];
			if (next && (next as { role?: string }).role === "user") {
				const {
					id: _id,
					cliContextWindow: _cliContextWindow,
					acpContextTokens: _acpContextTokens,
					acpUsageStepSpan: _acpUsageStepSpan,
					lhQuestions: _lhQuestions,
					lhQuestionOccurrence: _lhQuestionOccurrence,
					...native
				} = next as LhMessage;
				out.push(foldSyntheticPrefixIntoUserMessage(combined, native as UserMessage));
				i++;
			} else {
				out.push({
					role: "user",
					content: [{ type: "text", text: combined }],
					timestamp: syntheticTs ?? Date.now(),
				});
			}
		}
	}

	for (; i < messages.length; i++) {
		const m = messages[i]!;
		const role = (m as { role?: string }).role;
		if (role === "custom") {
			const marker = m as LhMarkerMessage;
			if (isSkippedNonWireMarker(marker, head !== null, supersededCurriculumDeltaBeforeTs)) continue;
			const problemSubmission = marker.customType === "plugin-problem-submission" ? readPluginProblemSubmission(marker.details) : null;
			out.push({
				role: "user",
				content: problemSubmission
					? nativeAnswerContent(marker.content, { answer: problemSubmission.images?.submission, thinking: problemSubmission.images?.thinking })
					: [
							{
								type: "text",
								text: marker.customType === "practice-thinking" || marker.customType === "side-question"
									? expandCitationsForModel(marker.content)
									: marker.content,
							},
							...(marker.customType === "practice-thinking"
								? (marker.details as { images?: ImageContent[] } | null)?.images ?? []
								: []),
						],
				timestamp: marker.timestamp,
			});
			continue;
		}
		if (inlineSendToUser && role === "toolResult") {
			const tr = m as { toolName?: string };
			if (tr.toolName === SEND_TO_USER_TOOL) continue;
		}
		const {
			id: _id,
			cliContextWindow: _cliContextWindow,
			acpContextTokens: _acpContextTokens,
			acpUsageStepSpan: _acpUsageStepSpan,
			lhQuestions: _lhQuestions,
			lhQuestionOccurrence: _lhQuestionOccurrence,
			...native
		} = m as LhMessage;
		if (role === "assistant" && inlineSendToUser) {
			const assistant = native as AssistantMessage;
			const hasSendToUser = assistant.content.some(
				(b) => b.type === "toolCall" && b.name === SEND_TO_USER_TOOL,
			);
			if (hasSendToUser) {
				const isSettled = assistant.stopReason !== "error" && assistant.stopReason !== "aborted";
				const projectedContent: AssistantMessage["content"] = [];
				for (const block of assistant.content) {
					if (block.type === "toolCall" && block.name === SEND_TO_USER_TOOL) {
						if (isSettled && !failedSendToUserCalls?.has(block.id)) {
							const text = sendToUserText(block);
							if (typeof text === "string" && text.length > 0) {
								projectedContent.push({ type: "text", text });
							}
						}
						continue;
					}
					projectedContent.push(block);
				}
				if (projectedContent.length === 0) continue;
				const projectedAssistant: AssistantMessage = { ...assistant, content: projectedContent };
				out.push(projectedAssistant);
				if (isSettled) {
					const remainingCalls = projectedContent.filter((b) => b.type === "toolCall");
					if (remainingCalls.length > 0) {
						const answered = resultIdsFrom(messages.slice(i + 1));
						for (const call of remainingCalls) {
							const origContentIndex = (m as AssistantMessage).content.indexOf(call);
							const annotation = readPluginQuestionMessageAnnotation(m, origContentIndex);
							const occurrence = {
								messageId: (m as LhMessage).id,
								contentIndex: origContentIndex,
								toolCallId: call.id,
								toolName: call.name,
							};
							if (
								annotation.status === "absent" || annotation.status === "attempt"
									? answered.has(call.id)
									: messages.slice(i + 1).some((result) => pluginQuestionResultMatches(result as LhMessage, occurrence, annotation))
							) continue;
							out.push({
								role: "toolResult",
								toolCallId: call.id,
								toolName: call.name,
								content: [{ type: "text", text: INTERRUPTED_TEXT }],
								isError: false,
								timestamp: assistant.timestamp,
							});
						}
					}
				}
				continue;
			}
		}
		out.push(role === "user" ? expandUserCitations(native as UserMessage) : (native as Message));
		if (role === "assistant") {
			const assistant = m as AssistantMessage;
			if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
			const calls = assistant.content.filter((b) => b.type === "toolCall");
			if (calls.length === 0) continue;
			const answered = resultIdsFrom(messages.slice(i + 1));
			for (const call of calls) {
				const contentIndex = assistant.content.indexOf(call);
				const annotation = readPluginQuestionMessageAnnotation(m, contentIndex);
				const occurrence = { messageId: (m as LhMessage).id, contentIndex, toolCallId: call.id, toolName: call.name };
				if (
					annotation.status === "absent" || annotation.status === "attempt"
						? answered.has(call.id)
						: messages.slice(i + 1).some((result) => pluginQuestionResultMatches(result as LhMessage, occurrence, annotation))
				) continue;
				out.push({
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					content: [{ type: "text", text: INTERRUPTED_TEXT }],
					isError: false,
					timestamp: assistant.timestamp,
				});
			}
		}
	}
	return out;
}
