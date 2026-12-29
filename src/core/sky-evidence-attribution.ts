/**
 * Pure 3-Tier Provenance Attribution Engine (`Workstream 5 — Pillar 2`).
 *
 * Deterministically maps settled Lesson checks (`quiz`, `explain` +
 * `record_explanation_grade`, `coding_question`, and `record_lesson_evidence`)
 * onto exact canonical Sky stars at $0 LLM cost — working identically for BOTH
 * standalone Lessons and Curriculum Unit Lessons.
 *
 * Attribution priority (per check):
 *  1. `direct`        — explicit `[sky:<id>]` citations in the check's own
 *                       question/summary or in assistant prose within the
 *                       check's teaching segment window.
 *  2. `segment`       — Sky stars whose message-level provenance (`pt.messageId`)
 *                       falls inside the check's teaching segment window.
 *  3. `unit_fallback` — bounded (`<= 12` stars) fallback to `unitSkyNodeIds`
 *                       or chat-level (`messageId === ""`) provenance stars.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { GraphNode } from "./contracts/graph.ts";
import type { LessonCheckOutcome } from "./curriculum-mastery.ts";
import type { LhMessage } from "./native-message-constructors.ts";

export type SkyEvidenceAttributionKind = "direct" | "segment" | "unit_fallback";

export interface AttributedSkyEvidence {
	readonly nodeId: string;
	readonly attributionKind: SkyEvidenceAttributionKind;
	readonly toolCallId: string;
	readonly sourceKind: "lesson_check";
	readonly outcome: "solved" | "missed";
	readonly rung: "R0" | null;
	readonly missClass: "execution" | null;
	readonly misconception: string | null;
	readonly objectiveId: string | null;
	readonly objectiveIds: readonly string[];
	readonly atMs: number;
}

const SKY_TOKEN_RE = /\[sky:([A-Za-z0-9_-]{3,80})\]/g;
export const MAX_FALLBACK_STARS = 6;

function findCheckMessageIndex(messages: readonly LhMessage[], check: LessonCheckOutcome): number {
	if (
		typeof check.msgIndex === "number" &&
		check.msgIndex >= 0 &&
		check.msgIndex < messages.length
	) {
		return check.msgIndex;
	}
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i]!;
		if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
		if (m.content.some((b) => b.type === "toolCall" && b.id === check.toolCallId)) {
			return i;
		}
	}
	return -1;
}

function messageHasPlanInit(message: LhMessage): boolean {
	if (message.role !== "assistant" || !Array.isArray(message.content)) return false;
	return message.content.some((b) => b.type === "toolCall" && b.name === "plan_init");
}

function collectSkyTokens(text: string | undefined, out: Set<string>): void {
	if (!text) return;
	for (const match of text.matchAll(SKY_TOKEN_RE)) {
		if (match[1]) out.add(match[1]);
	}
}

export function attributeLessonChecksToSkyNodes(params: {
	readonly chatId: string;
	readonly messages: readonly LhMessage[];
	readonly checks: readonly LessonCheckOutcome[];
	readonly chatGraphNodes: readonly Pick<GraphNode, "id" | "provenance">[];
	readonly unitSkyNodeIds?: readonly string[];
	readonly resolveCanonicalId?: (id: string) => string;
	/** Optional full set of live canonical Sky node IDs (enables Tier-1 attribution for cross-session `[sky:<id>]` refs). */
	readonly liveGraphNodeIds?: ReadonlySet<string>;
}): AttributedSkyEvidence[] {
	const {
		chatId,
		messages,
		checks,
		chatGraphNodes,
		unitSkyNodeIds = [],
		resolveCanonicalId,
		liveGraphNodeIds,
	} = params;

	if (checks.length === 0) return [];

	const canonicalize = (id: string): string => {
		const trimmed = id.trim();
		return trimmed ? (resolveCanonicalId?.(trimmed) ?? trimmed) : "";
	};

	// Build lookup of known live canonical node IDs for Tier-1 validation.
	const knownLiveIds = new Set<string>(liveGraphNodeIds ?? []);
	for (const node of chatGraphNodes) {
		const cid = canonicalize(node.id);
		if (cid) knownLiveIds.add(cid);
	}
	for (const rawId of unitSkyNodeIds) {
		const cid = canonicalize(rawId);
		if (cid) knownLiveIds.add(cid);
	}

	// Pre-index chatGraphNodes by messageId provenance & chat-level fallback.
	const nodesByMessageId = new Map<string, Set<string>>();
	const chatLevelNodeIds: string[] = [];
	const seenChatLevel = new Set<string>();
	for (const node of chatGraphNodes) {
		const cid = canonicalize(node.id);
		if (!cid) continue;
		for (const pt of node.provenance) {
			if (pt.chatId !== chatId) continue;
			if (pt.messageId) {
				let set = nodesByMessageId.get(pt.messageId);
				if (!set) {
					set = new Set();
					nodesByMessageId.set(pt.messageId, set);
				}
				set.add(cid);
			} else if (!seenChatLevel.has(cid)) {
				seenChatLevel.add(cid);
				chatLevelNodeIds.push(cid);
			}
		}
	}

	const canonicalUnitSkyIds: string[] = [];
	const seenUnitIds = new Set<string>();
	for (const rawId of unitSkyNodeIds) {
		const cid = canonicalize(rawId);
		if (!cid || seenUnitIds.has(cid)) continue;
		seenUnitIds.add(cid);
		canonicalUnitSkyIds.push(cid);
	}

	// Index settled check locations by message index for backward segment boundary stops.
	const checkEntries = checks.map((chk) => ({
		check: chk,
		msgIndex: findCheckMessageIndex(messages, chk),
	}));
	const checksAtMsgIndex = new Map<number, LessonCheckOutcome[]>();
	for (const entry of checkEntries) {
		if (entry.msgIndex < 0) continue;
		const list = checksAtMsgIndex.get(entry.msgIndex) ?? [];
		list.push(entry.check);
		checksAtMsgIndex.set(entry.msgIndex, list);
	}

	const resolvedEntries: Array<{
		readonly check: LessonCheckOutcome;
		chosenIds: string[];
		attributionKind: SkyEvidenceAttributionKind | null;
	}> = [];
	const planNodeIdsWithStrongMatch = new Set<string>();

	for (const { check, msgIndex } of checkEntries) {
		// 1. Determine the check's teaching segment window `[windowStart, msgIndex]`.
		const segmentAssistantMsgIds = new Set<string>();
		const segmentMessages: LhMessage[] = [];

		if (msgIndex >= 0) {
			let windowStart = 0;
			for (let idx = msgIndex - 1; idx >= 0; idx--) {
				const priorChecks = checksAtMsgIndex.get(idx);
				if (priorChecks && priorChecks.length > 0) {
					const hasDifferentBoundary = priorChecks.some((other) => {
						if (other.toolCallId === check.toolCallId) return false;
						if (check.nodeId && other.nodeId) {
							return other.nodeId !== check.nodeId;
						}
						return true;
					});
					if (hasDifferentBoundary) {
						windowStart = idx + 1;
						break;
					}
				}
				if (messageHasPlanInit(messages[idx]!)) {
					windowStart = idx + 1;
					break;
				}
			}

			for (let idx = windowStart; idx <= msgIndex; idx++) {
				const m = messages[idx]!;
				segmentMessages.push(m);
				if (m.role === "assistant") {
					const assistant = m as AssistantMessage;
					if (assistant.stopReason !== "error" && assistant.stopReason !== "aborted") {
						segmentAssistantMsgIds.add(m.id);
					}
				}
			}
		}

		// 2. Tier 1 — Direct `[sky:<id>]` citations in check prompt/summary or segment assistant prose.
		const rawDirectTokens = new Set<string>();
		collectSkyTokens(check.contextText, rawDirectTokens);
		for (const m of segmentMessages) {
			if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
			const assistant = m as AssistantMessage;
			if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
			for (const b of assistant.content) {
				if (b.type === "text") {
					collectSkyTokens(b.text, rawDirectTokens);
				}
			}
		}

		const tier1Ids: string[] = [];
		const seenTier1 = new Set<string>();
		for (const tok of rawDirectTokens) {
			const cid = canonicalize(tok);
			if (!cid || !knownLiveIds.has(cid) || seenTier1.has(cid)) continue;
			seenTier1.add(cid);
			tier1Ids.push(cid);
		}

		let chosenIds: string[] = [];
		let attributionKind: SkyEvidenceAttributionKind | null = null;

		if (tier1Ids.length > 0) {
			chosenIds = tier1Ids;
			attributionKind = "direct";
		} else {
			// 3. Tier 2 — Message-provenance segment match.
			const tier2Ids: string[] = [];
			const seenTier2 = new Set<string>();
			for (const msgId of segmentAssistantMsgIds) {
				const matched = nodesByMessageId.get(msgId);
				if (!matched) continue;
				for (const cid of matched) {
					if (seenTier2.has(cid)) continue;
					seenTier2.add(cid);
					tier2Ids.push(cid);
				}
			}
			if (tier2Ids.length > 0) {
				chosenIds = tier2Ids;
				attributionKind = "segment";
			}
		}

		if (attributionKind !== null && check.nodeId) {
			planNodeIdsWithStrongMatch.add(check.nodeId);
		}
		resolvedEntries.push({ check, chosenIds, attributionKind });
	}

	const results: AttributedSkyEvidence[] = [];
	for (const entry of resolvedEntries) {
		const { check } = entry;
		let chosenIds = entry.chosenIds;
		let attributionKind = entry.attributionKind;

		if (attributionKind === null) {
			// Suppress unit_fallback when the check's plan nodeId already has direct/segment rows (`D6`).
			if (check.nodeId && planNodeIdsWithStrongMatch.has(check.nodeId)) {
				continue;
			}
			if (canonicalUnitSkyIds.length > 0) {
				chosenIds = canonicalUnitSkyIds.slice(0, MAX_FALLBACK_STARS);
				attributionKind = "unit_fallback";
			} else if (chatLevelNodeIds.length > 0) {
				chosenIds = chatLevelNodeIds.slice(0, MAX_FALLBACK_STARS);
				attributionKind = "unit_fallback";
			}
		}

		if (!attributionKind || chosenIds.length === 0) continue;
		const cleanObjectives = [...new Set(check.objectiveIds.map((id) => id.trim()).filter(Boolean))];
		const primaryObjectiveId = cleanObjectives[0] ?? null;
		for (const nodeId of chosenIds) {
			results.push({
				nodeId,
				attributionKind,
				toolCallId: check.toolCallId,
				sourceKind: "lesson_check",
				outcome: check.passed ? "solved" : "missed",
				rung: check.passed ? "R0" : null,
				missClass: check.passed ? null : "execution",
				misconception: check.misconception,
				objectiveId: primaryObjectiveId,
				objectiveIds: cleanObjectives,
				atMs: check.atMs,
			});
		}
	}

	return results;
}
