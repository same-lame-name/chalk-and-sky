/**
 * PURE CHRONOLOGICAL TURN TIMELINE PLANNER (Initiative 19 — chronological-contract.md).
 *
 * Single pure source of truth (browser-safe, zero React/DOM/Node deps) mapping
 * a projected assistant `LhViewMessage` into a strictly append-only sequence of
 * typed transcript blocks:
 *
 *   - `activity-run`  (Tier 3): contiguous backstage work (`reasoning`, lookups,
 *     `pdf`/`research` dispatches, streaming tool args, native ACP steps) merged
 *     across `step-start` boundaries whenever no visible Tier 1/2 block intervenes.
 *   - `prose`         (Tier 1): non-empty learner-facing teacher text.
 *   - `exhibit`       (Tier 1): in-place visual/demo/image slots & plugin tools.
 *   - `pedagogical`   (Tier 2): answered questions, problems, conclude, plan-block,
 *     probe-done, and malformed-question recovery.
 *   - `retry-aside`   (Tier 3): non-aborted tool execution error retry notice.
 *   - `phase-divider` (Tier 2): Probe -> Teach divider at a step boundary.
 *   - `side-entry`    (Tier 2): segment-end `?` / `N side notes` pill.
 *
 * Guarantees:
 *   1. Zero retroactive insertion above already-painted blocks.
 *   2. Ephemeral frontier runs (empty streaming placeholder before any durable
 *      reasoning/lookup) are replaced in place by prose at y = 0 (zero 32px
 *      collapse on non-reasoning models), whereas durable backstage work promotes
 *      the frontier in place so prose starts at its final y coordinate.
 *   3. Per-segment spoiler sealing: an unanswered question/problem seals ONLY
 *      preceding `activity-run` blocks in its own segment, stopping backward at
 *      any earlier resolved pedagogical exchange or phase boundary.
 *   4. Stable monotonic run keys (`run-${messageOrdinal}-${runOrdinal}`) survive
 *      streaming growth and optimistic `c_... -> serverId` adoption without remounting.
 */

import type { TurnActivityEvent } from "./events.ts";
import { THINKING_PHRASES, type ActivitySealReason } from "./classroom-phrases.ts";
import { QUESTION_TOOLS } from "./pending.ts";
import {
	BACKSTAGE_WORKER_DISPATCH_TOOLS,
	classifyToolPart,
	collapseSettledSteps,
	normalizeToolStem,
	translateAcpActivity,
	translateToolActivity,
	type PluginClassroomActivity,
} from "./teacher-activity.ts";
import type { LhViewMessage, LhViewPart } from "./view.ts";

export type TimelineDisplayTier = 1 | 2 | 3;

export interface ActivityRunBlock {
	type: "activity-run";
	/** Monotonic key invariant across streaming chunks and `c_... -> serverId` syncs. */
	key: string;
	/** True when this run is the live streaming frontier at the tail of an in-flight turn. */
	active: boolean;
	/** True when this run carries non-empty reasoning AND `showTeacherThinking` is enabled. */
	hasThinking: boolean;
	/** Joined reasoning text belonging strictly to this run (never aggregated across barriers). */
	thinkingText: string;
	/** True when an unanswered question or active practice problem seals this run. */
	sealed: boolean;
	/** Discriminated reason this run is sealed (`"question"` vs `"problem"`), or `null` when unlocked. */
	sealReason: ActivitySealReason | null;
	/** Deduplicated chronological settled step phrases (lookups + backstage worker dispatches). */
	settledItems: string[];
	/** `" · "`-joined `settledItems`, or null when none. */
	settledSummary: string | null;
	/** Present-tense label of a currently streaming/executing tool or native ACP step in this run. */
	activeLabel: string | null;
	/** True when the run has durable content (visible thinking or settled backstage work).
	 *  False means ephemeral frontier placeholder only (replaced in place if prose arrives first). */
	hasDurableWork: boolean;
	/** Raw indices inside `message.parts` covered by this run. */
	partIndices: number[];
}

export type PedagogicalBlockKind =
	| "question"
	| "plugin-question"
	| "problem"
	| "plugin-problem"
	| "conclude"
	| "plan-block"
	| "probe-done"
	| "malformed-question";

export type TurnTimelineBlock =
	| ActivityRunBlock
	| { type: "prose"; key: string; partIndex: number; part: LhViewPart }
	| { type: "exhibit"; key: string; partIndex: number; part: LhViewPart }
	| { type: "pedagogical"; kind: PedagogicalBlockKind; key: string; partIndex: number; part: LhViewPart }
	| { type: "retry-aside"; key: string; partIndex: number; part: LhViewPart }
	| { type: "phase-divider"; key: string; phase: "teach"; partIndex: number }
	| { type: "side-entry"; key: string; sourceMessageId: string; partIndex: number };

export interface BuildTurnTimelineOptions {
	/** Ordinal of this message in the transcript (keeps run keys stable across ID swaps). */
	messageOrdinal?: number;
	/** True while this assistant message is actively streaming in the current turn. */
	isStreamingMessage?: boolean;
	/** Whether teacher reasoning traces are visible in Classroom mode. */
	showTeacherThinking?: boolean;
	/** Whether Developer Mode is enabled (retains settled lookup traces even when thinking is off). */
	developerMode?: boolean;
	/** Open/unanswered question or active practice problem `toolCallId`s. */
	sealedToolCallIds?: ReadonlySet<string>;
	/** Active practice problem `toolCallId` currently owned by PracticeDock (hidden inline). */
	activeProblemToolCallId?: string | null;
	/** Optional message-wide seal reason when this entire turn belongs to an
	 *  already-posed active Practice problem (intermediate coaching turns before `conclude`). */
	activeSealReason?: ActivitySealReason;
	/** Part index of the `step-start` carrying the Probe -> Teach divider, or `-1`. */
	teachBoundaryStepIndex?: number;
	/** Segment side-note entry points keyed by part index (plus `parts.length` for tail). */
	sideEntriesForMessage?: ReadonlyMap<number, string>;
	/** Plugin-declared `classroomActivity` copy keyed by tool name. */
	pluginActivities?: ReadonlyMap<string, PluginClassroomActivity>;
	/** Ephemeral native Antigravity ACP events for the currently running turn. */
	nativeActivities?: readonly TurnActivityEvent[];
	/** Predicate identifying malformed unanswered built-in questions needing inline recovery. */
	isMalformedQuestion?: (part: LhViewPart) => boolean;
	/** Predicate identifying backstage dispatches (`pdf`/`research`) refused synchronously for BYOK setup. */
	isRefusedDispatch?: (toolCallId: string) => boolean;
}

/** Visual hierarchy tier for proximity grouping (Tier 3 rows stack tightly at `--lh-gap-activity-group`). */
export function timelineBlockTier(block: TurnTimelineBlock): TimelineDisplayTier {
	switch (block.type) {
		case "prose":
		case "exhibit":
			return 1;
		case "pedagogical":
		case "phase-divider":
		case "side-entry":
			return 2;
		case "activity-run":
		case "retry-aside":
			return 3;
	}
}

/** Group consecutive Tier 3 timeline blocks together so adjacent activity/retry
 *  rows stack tightly (`--lh-gap-activity-group`) while keeping full `--lh-gap-prose`
 *  separation from Tier 1 prose/exhibits and Tier 2 pedagogical exchanges. */
export type TimelineRenderGroup =
	| { kind: "block"; key: string; block: TurnTimelineBlock }
	| { kind: "tier3-group"; key: string; blocks: TurnTimelineBlock[] };

export function groupTimelineBlocks(blocks: readonly TurnTimelineBlock[]): TimelineRenderGroup[] {
	const groups: TimelineRenderGroup[] = [];
	let pendingTier3: TurnTimelineBlock[] = [];

	const flushTier3 = () => {
		if (pendingTier3.length === 0) return;
		if (pendingTier3.length === 1) {
			const single = pendingTier3[0]!;
			groups.push({ kind: "block", key: single.key, block: single });
		} else {
			groups.push({
				kind: "tier3-group",
				key: `t3-${pendingTier3[0]!.key}`,
				blocks: pendingTier3,
			});
		}
		pendingTier3 = [];
	};

	for (const block of blocks) {
		if (timelineBlockTier(block) === 3) {
			pendingTier3.push(block);
		} else {
			flushTier3();
			groups.push({ kind: "block", key: block.key, block });
		}
	}
	flushTier3();
	return groups;
}

export interface ActivityRunHeader {
	/** Concise, bounded primary label (Zone 2) — never concatenates arbitrary tool lists. */
	label: string;
	/** Optional trailing tabular step count (Zone 3), e.g., `"1 step"` or `"3 steps"`. */
	meta?: string;
}

/**
 * Format the collapsed header for an `ActivityRunBlock` using the unified 2-part
 * grammar (`label` + optional tabular `meta`) matching `Read <file> · 5 pages`:
 *   - Thinking only           -> `{ label: "Thought it through" }`
 *   - Thinking + N steps      -> `{ label: "Thought it through", meta: "N steps" }`
 *   - 1 step, no thinking     -> `{ label: "<that clean step>" }` (plain note, zero click)
 *   - 2+ steps, no thinking   -> `{ label: "Checked a few things", meta: "N steps" }`
 *
 * Identical while sealed and after unlocking so unsealing produces 0.00px shift.
 */
export function formatActivityRunHeader(
	run: Pick<ActivityRunBlock, "hasThinking" | "settledItems">,
): ActivityRunHeader | null {
	const count = run.settledItems.length;
	if (run.hasThinking) {
		return {
			label: THINKING_PHRASES.thoughtThrough,
			...(count > 0 ? { meta: THINKING_PHRASES.stepCount(count) } : {}),
		};
	}
	if (count === 1) {
		return { label: run.settledItems[0]! };
	}
	if (count > 1) {
		return {
			label: THINKING_PHRASES.multiStepNoThinking,
			meta: THINKING_PHRASES.stepCount(count),
		};
	}
	return null;
}

/** Flat string summary helper (retains backwards compatibility for tests/logging). */
export function formatActivityRunSummary(
	run: Pick<ActivityRunBlock, "hasThinking" | "settledSummary" | "settledItems">,
): string | null {
	const header = formatActivityRunHeader(run);
	if (!header) return null;
	return header.meta ? `${header.label} · ${header.meta}` : header.label;
}

interface MutableRun {
	runOrdinal: number;
	thinkingChunks: string[];
	hasThinking: boolean;
	sealReason: ActivitySealReason | null;
	settledSteps: Array<{ settled: string | null; groupKey: string | null }>;
	activeLabel: string | null;
	hasLiveTool: boolean;
	sawReasoningPlaceholder: boolean;
	hasDurableWork: boolean;
	partIndices: number[];
}

function isBuiltinQuestionTool(name: string): boolean {
	return (QUESTION_TOOLS as readonly string[]).includes(name);
}

/**
 * Return the first view-message index whose ENTIRE assistant timeline belongs
 * to an already-posed active Practice problem (coaching turns strictly after
 * the pose message, or all loaded messages after the last `conclude` if the
 * pose message is paginated above the current window). Returns `-1` when no
 * problem is active.
 */
export function activeProblemCoachingStartIndex(
	messages: readonly LhViewMessage[],
	activeProblemToolCallId: string | null,
): number {
	if (!activeProblemToolCallId) return -1;
	for (let mi = messages.length - 1; mi >= 0; mi--) {
		const m = messages[mi]!;
		if (m.role !== "assistant") continue;
		for (let pi = m.parts.length - 1; pi >= 0; pi--) {
			const part = m.parts[pi]!;
			if (part.toolCallId === activeProblemToolCallId) {
				return mi + 1;
			}
			if (part.type === "tool-conclude" && part.state === "output-available") {
				return mi + 1;
			}
		}
	}
	return 0;
}

/** Seal all `activity-run` blocks belonging strictly to the current unresolved segment,
 *  walking backward from `openRun` / `blocks` and stopping at any prior resolved
 *  exchange (`pedagogical`, `phase-divider`, or `side-entry`). */
function sealCurrentSegment(
	blocks: TurnTimelineBlock[],
	openRun: MutableRun | null,
	reason: ActivitySealReason,
): void {
	if (openRun) {
		openRun.sealReason = reason;
	}
	for (let i = blocks.length - 1; i >= 0; i--) {
		const b = blocks[i]!;
		if (b.type === "pedagogical" || b.type === "phase-divider" || b.type === "side-entry") {
			break;
		}
		if (b.type === "activity-run") {
			b.sealed = true;
			b.sealReason = reason;
		}
	}
}

/** Pure chronological timeline planner for one projected assistant `LhViewMessage`. */
export function buildTurnTimeline(
	message: Pick<LhViewMessage, "id" | "role" | "parts">,
	opts: BuildTurnTimelineOptions = {},
): TurnTimelineBlock[] {
	if (message.role !== "assistant") return [];

	const {
		messageOrdinal = 0,
		isStreamingMessage = false,
		showTeacherThinking = true,
		developerMode = false,
		sealedToolCallIds,
		activeProblemToolCallId = null,
		activeSealReason,
		teachBoundaryStepIndex = -1,
		sideEntriesForMessage,
		pluginActivities,
		nativeActivities,
		isMalformedQuestion,
		isRefusedDispatch,
	} = opts;

	const blocks: TurnTimelineBlock[] = [];
	let openRun: MutableRun | null = null;
	let nextRunOrdinal = 0;
	let tailIsPendingQuestion = false;
	let seenActiveProblemInMessage = false;

	const ensureRun = (): MutableRun => {
		if (!openRun) {
			openRun = {
				runOrdinal: nextRunOrdinal++,
				thinkingChunks: [],
				hasThinking: false,
				sealReason: activeSealReason ?? (seenActiveProblemInMessage ? "problem" : null),
				settledSteps: [],
				activeLabel: null,
				hasLiveTool: false,
				sawReasoningPlaceholder: false,
				hasDurableWork: false,
				partIndices: [],
			};
		}
		return openRun;
	};

	const flushRun = (atTail: boolean) => {
		if (!openRun) return;
		const run = openRun;
		openRun = null;

		const collapsed = collapseSettledSteps(run.settledSteps);
		const isLiveFrontier = Boolean(atTail && isStreamingMessage && !tailIsPendingQuestion);
		const hasVisibleEphemeral = isLiveFrontier && (run.hasLiveTool || run.sawReasoningPlaceholder);
		const shouldEmit = run.hasDurableWork || hasVisibleEphemeral;
		if (!shouldEmit) return;

		const sealReason = run.sealReason ?? activeSealReason ?? (seenActiveProblemInMessage ? "problem" : null);

		blocks.push({
			type: "activity-run",
			key: `run-${messageOrdinal}-${run.runOrdinal}`,
			active: isLiveFrontier,
			hasThinking: run.hasThinking,
			thinkingText: run.thinkingChunks.join("\n\n"),
			sealed: sealReason !== null,
			sealReason,
			settledItems: collapsed.items,
			settledSummary: collapsed.summary,
			activeLabel: isLiveFrontier ? run.activeLabel : null,
			hasDurableWork: run.hasDurableWork,
			partIndices: run.partIndices,
		});
	};

	for (let pi = 0; pi < message.parts.length; pi++) {
		const part = message.parts[pi]!;

		// 1. Plugin practice problem
		// Chronological Utterance Law: emit ProblemCard immediately at t=0 once posed
		// (never suppressed behind `activeProblemToolCallId` to materialize retroactively
		// above attempts/verdicts on `conclude`). Spoiler sealing (`sealedToolCallIds`)
		// remains strictly intact until conclusion.
		if (part.pluginProblem) {
			const isSealed = typeof part.toolCallId === "string" && Boolean(sealedToolCallIds?.has(part.toolCallId));
			if (isSealed) {
				seenActiveProblemInMessage = true;
				sealCurrentSegment(blocks, openRun, "problem");
			}
			if (part.state === "input-streaming" && isStreamingMessage) {
				tailIsPendingQuestion = false;
				const run = ensureRun();
				run.partIndices.push(pi);
				const toolName = part.type.startsWith("tool-") ? part.type.slice("tool-".length) : part.type;
				const translated = translateToolActivity(toolName, part.input, {
					pluginActivity: pluginActivities?.get(toolName),
				});
				if (!translated.silent && translated.live) {
					run.activeLabel = translated.live;
					run.hasLiveTool = true;
				}
				continue;
			}
			tailIsPendingQuestion = Boolean(activeProblemToolCallId && part.toolCallId === activeProblemToolCallId);
			flushRun(false);
			blocks.push({
				type: "pedagogical",
				kind: "plugin-problem",
				key: part.toolCallId ? `plugin-problem-${part.toolCallId}` : `plugin-problem-${pi}`,
				partIndex: pi,
				part,
			});
			continue;
		}

		// 2. Plugin question
		if (part.pluginQuestion) {
			const isSealed = typeof part.toolCallId === "string" && Boolean(sealedToolCallIds?.has(part.toolCallId));
			if (isSealed) sealCurrentSegment(blocks, openRun, "question");
			const isUnreadable = part.pluginQuestion.status === "unreadable";
			if (part.state === "output-available" || part.state === "output-error" || isUnreadable) {
				tailIsPendingQuestion = false;
				flushRun(false);
				blocks.push({
					type: "pedagogical",
					kind: "plugin-question",
					key: part.toolCallId ? `plugin-q-${part.toolCallId}` : `plugin-q-${pi}`,
					partIndex: pi,
					part,
				});
				continue;
			}
			if (part.state === "input-streaming" && isStreamingMessage) {
				tailIsPendingQuestion = false;
				const run = ensureRun();
				run.partIndices.push(pi);
				const toolName = part.type.startsWith("tool-") ? part.type.slice("tool-".length) : part.type;
				const translated = translateToolActivity(toolName, part.input, {
					pluginActivity: pluginActivities?.get(toolName),
				});
				if (!translated.silent && translated.live) {
					run.activeLabel = translated.live;
					run.hasLiveTool = true;
				}
				continue;
			}
			// `input-available` (posed & owned by PluginQuestionDock): suppress any
			// inline "Preparing question…" spinner while the learner is answering.
			tailIsPendingQuestion = true;
			continue;
		}

		// 3. Tool execution error retry aside (excluding user abort):
		// Fold cleanly into the contiguous activity run so consecutive
		// [Thought it through -> retry -> Thought it through] chains coalesce
		// into ONE calm chronological row instead of jagged stacked strips.
		if (
			part.state === "output-error" &&
			part.type.startsWith("tool-") &&
			part.errorText !== "Operation aborted"
		) {
			tailIsPendingQuestion = false;
			const run = ensureRun();
			run.partIndices.push(pi);
			run.settledSteps.push({ settled: THINKING_PHRASES.retryAside, groupKey: "retry" });
			run.hasDurableWork = true;
			continue;
		}

		// 4. Step boundary (`step-start`)
		if (part.type === "step-start") {
			const sideSource = sideEntriesForMessage?.get(pi);
			const isTeachBoundary = teachBoundaryStepIndex === pi;
			if (!sideSource && !isTeachBoundary) {
				// Contiguous backstage bridging: keep openRun alive across invisible step seams.
				continue;
			}
			tailIsPendingQuestion = false;
			flushRun(false);
			if (sideSource) {
				blocks.push({
					type: "side-entry",
					key: `side-${sideSource}-${pi}`,
					sourceMessageId: sideSource,
					partIndex: pi,
				});
			}
			if (isTeachBoundary) {
				blocks.push({
					type: "phase-divider",
					key: `phase-teach-${pi}`,
					phase: "teach",
					partIndex: pi,
				});
			}
			continue;
		}

		// 5. Reasoning block
		if (part.type === "reasoning") {
			tailIsPendingQuestion = false;
			const run = ensureRun();
			run.partIndices.push(pi);
			const trimmed = typeof part.text === "string" ? part.text.trim() : "";
			if (trimmed.length > 0) {
				if (showTeacherThinking) {
					run.thinkingChunks.push(trimmed);
					run.hasThinking = true;
					run.hasDurableWork = true;
				} else if (isStreamingMessage) {
					// Thinking is hidden in settings, but while streaming at the frontier
					// keep the ephemeral live indicator alive until prose replaces it.
					run.sawReasoningPlaceholder = true;
				}
			} else if (isStreamingMessage) {
				run.sawReasoningPlaceholder = true;
			}
			continue;
		}

		// 6. Teacher prose
		if (part.type === "text") {
			if (!part.text || !part.text.trim()) continue;
			tailIsPendingQuestion = false;
			flushRun(false);
			blocks.push({
				type: "prose",
				key: part.id || `prose-${pi}`,
				partIndex: pi,
				part,
			});
			continue;
		}

		// 7. Plan block
		if (part.type === "data-plan-block") {
			tailIsPendingQuestion = false;
			flushRun(false);
			const planCallId = typeof part.planCallId === "string" && part.planCallId ? part.planCallId : null;
			blocks.push({
				type: "pedagogical",
				kind: "plan-block",
				key: planCallId ? `plan-${planCallId}` : part.id || `plan-${pi}`,
				partIndex: pi,
				part,
			});
			continue;
		}

		// 8. Built-in tools
		if (part.type.startsWith("tool-")) {
			const toolName = part.type.slice("tool-".length);

			// 8a. Built-in question tools (quiz, probe, ask_user_question, explain, recall)
			if (isBuiltinQuestionTool(toolName)) {
				const isSealed = typeof part.toolCallId === "string" && Boolean(sealedToolCallIds?.has(part.toolCallId));
				if (isSealed) sealCurrentSegment(blocks, openRun, "question");

				if (isMalformedQuestion?.(part)) {
					tailIsPendingQuestion = false;
					flushRun(false);
					blocks.push({
						type: "pedagogical",
						kind: "malformed-question",
						key: part.toolCallId ? `malformed-${part.toolCallId}` : `malformed-${pi}`,
						partIndex: pi,
						part,
					});
					continue;
				}

				if (part.state === "output-available") {
					tailIsPendingQuestion = false;
					flushRun(false);
					blocks.push({
						type: "pedagogical",
						kind: "question",
						key: part.toolCallId ? `question-${part.toolCallId}` : `question-${pi}`,
						partIndex: pi,
						part,
					});
					continue;
				}

				if (part.state === "input-streaming" && isStreamingMessage) {
					tailIsPendingQuestion = false;
					const run = ensureRun();
					run.partIndices.push(pi);
					const translated = translateToolActivity(toolName, part.input);
					if (!translated.silent && translated.live) {
						run.activeLabel = translated.live;
						run.hasLiveTool = true;
					}
					continue;
				}

				// `input-available`: question is posed and owned by QuestionDock (never show spinner).
				tailIsPendingQuestion = true;
				continue;
			}

			// 8b. Built-in practice problem
			// Chronological Utterance Law: emit ProblemCard immediately at t=0 once posed
			// (never suppressed while active) while keeping pose/coaching reasoning sealed.
			if (toolName === "problem") {
				const isSealed = typeof part.toolCallId === "string" && Boolean(sealedToolCallIds?.has(part.toolCallId));
				if (isSealed) {
					seenActiveProblemInMessage = true;
					sealCurrentSegment(blocks, openRun, "problem");
				}

				if (part.state === "input-streaming" && isStreamingMessage) {
					tailIsPendingQuestion = false;
					const run = ensureRun();
					run.partIndices.push(pi);
					const translated = translateToolActivity("problem", part.input);
					if (!translated.silent && translated.live) {
						run.activeLabel = translated.live;
						run.hasLiveTool = true;
					}
					continue;
				}

				tailIsPendingQuestion = Boolean(activeProblemToolCallId && part.toolCallId === activeProblemToolCallId);
				flushRun(false);
				blocks.push({
					type: "pedagogical",
					kind: "problem",
					key: part.toolCallId ? `problem-${part.toolCallId}` : `problem-${pi}`,
					partIndex: pi,
					part,
				});
				continue;
			}

			// 8c. Practice conclude
			if (toolName === "conclude") {
				if (part.state === "output-available" || part.state === "input-available") {
					tailIsPendingQuestion = false;
					flushRun(false);
					blocks.push({
						type: "pedagogical",
						kind: "conclude",
						key: part.toolCallId ? `conclude-${part.toolCallId}` : `conclude-${pi}`,
						partIndex: pi,
						part,
					});
				} else if (isStreamingMessage) {
					tailIsPendingQuestion = false;
					const run = ensureRun();
					run.partIndices.push(pi);
					const translated = translateToolActivity("conclude", part.input);
					if (!translated.silent && translated.live) {
						run.activeLabel = translated.live;
						run.hasLiveTool = true;
					}
				}
				continue;
			}

			// 8d. All other core & plugin tools (lookups, pdf/research, visual/demo/show_image, probe_done, silent, plugins)
			const isRefused = typeof part.toolCallId === "string" && isRefusedDispatch?.(part.toolCallId) === true;
			const surface = classifyToolPart(toolName, part.state, {
				isStreamingMessage,
				isRefusedDispatch: isRefused,
			});

			if (surface === "silent") {
				continue;
			}

			if (surface === "activity-rail") {
				tailIsPendingQuestion = false;
				const run = ensureRun();
				run.partIndices.push(pi);
				const translated = translateToolActivity(toolName, part.input, {
					pluginActivity: pluginActivities?.get(toolName),
				});
				if (!translated.silent) {
					if (part.state === "output-available") {
						if (translated.settled) {
							const keepSettled =
								showTeacherThinking ||
								developerMode ||
								BACKSTAGE_WORKER_DISPATCH_TOOLS.has(normalizeToolStem(toolName));
							if (keepSettled) {
								run.settledSteps.push({ settled: translated.settled, groupKey: translated.groupKey });
								run.hasDurableWork = true;
							} else if (isStreamingMessage) {
								// Keep live turn presence alive until prose arrives, then drop cleanly on settle.
								run.sawReasoningPlaceholder = true;
							}
						}
					} else if (part.state === "input-streaming" || part.state === "input-available") {
						if (translated.live) {
							run.activeLabel = translated.live;
							run.hasLiveTool = true;
						}
					}
				}
				continue;
			}

			// `surface === "inline-card"`
			tailIsPendingQuestion = false;
			flushRun(false);
			if (toolName === "probe_done") {
				blocks.push({
					type: "pedagogical",
					kind: "probe-done",
					key: part.toolCallId ? `probe-done-${part.toolCallId}` : `probe-done-${pi}`,
					partIndex: pi,
					part,
				});
			} else {
				blocks.push({
					type: "exhibit",
					key: part.toolCallId ? `exhibit-${part.toolCallId}` : `exhibit-${pi}`,
					partIndex: pi,
					part,
				});
			}
		}
	}

	// Native ACP live execution (Tier 3) attaches to the active tail run when
	// streaming prose is not already superseding it at the tail.
	if (isStreamingMessage && !tailIsPendingQuestion && nativeActivities && nativeActivities.length > 0) {
		const tailIsProse = !openRun && blocks.at(-1)?.type === "prose";
		if (!tailIsProse) {
			for (let i = nativeActivities.length - 1; i >= 0; i--) {
				const act = nativeActivities[i]!;
				if (act.status !== "running") continue;
				const translated = translateAcpActivity(act);
				if (!translated.silent && translated.live) {
					const run = ensureRun();
					run.activeLabel = translated.live;
					run.hasLiveTool = true;
					break;
				}
			}
		}
	}

	flushRun(true);

	const tailSideSource = sideEntriesForMessage?.get(message.parts.length);
	if (tailSideSource) {
		blocks.push({
			type: "side-entry",
			key: `side-${tailSideSource}-tail`,
			sourceMessageId: tailSideSource,
			partIndex: message.parts.length,
		});
	}

	// Coalesce any directly adjacent activity-run blocks (e.g. separated only by
	// silent or suppressed tool outputs) into a single calm chronological run.
	const merged: TurnTimelineBlock[] = [];
	for (const block of blocks) {
		const prev = merged.at(-1);
		if (block.type === "activity-run" && prev?.type === "activity-run") {
			const combinedItems = [...prev.settledItems, ...block.settledItems];
			const thinkingParts = [prev.thinkingText, block.thinkingText].filter((t) => t.trim().length > 0);
			merged[merged.length - 1] = {
				...prev,
				active: prev.active || block.active,
				hasThinking: prev.hasThinking || block.hasThinking,
				thinkingText: thinkingParts.join("\n\n"),
				sealed: prev.sealed || block.sealed,
				sealReason: block.sealReason ?? prev.sealReason,
				settledItems: combinedItems,
				settledSummary: combinedItems.length > 0 ? (block.settledSummary ?? prev.settledSummary) : null,
				activeLabel: block.active ? block.activeLabel : prev.activeLabel,
				hasDurableWork: prev.hasDurableWork || block.hasDurableWork,
				partIndices: [...prev.partIndices, ...block.partIndices],
			};
			continue;
		}
		merged.push(block);
	}

	return merged;
}
