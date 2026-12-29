"use client";

import { Fragment, Suspense, lazy, memo, use, useMemo, useRef } from "react";
import { ArrowRightIcon } from "lucide-react";
import { Message, MessageContent } from "@/components/ai-elements/message";
import {
	ActivityDisclosureProvider,
	BoardActivityGroup,
	BoardActivityRow,
} from "@/components/board-activity-row";
import { ClassroomText } from "@/components/classroom-text";
import { PathText } from "@/components/file-path-chip";
import { SubmittedImages } from "@/components/submitted-images";
import { ToolPartRenderer } from "@/components/plugin-renderers";
import { collectInPlaceSlotToolNames, usePlugins } from "@/components/plugins";
import { AnsweredCard } from "@/components/answered-card";
import { MalformedQuestion } from "@/components/malformed-question";
import { SubagentSteerCard } from "@/components/artifacts/steer-card";
import {
	collectDeliveredVisualArtifacts,
	DeliveredArtifactsContext,
	isDeliveredInPlaceSteer,
} from "@/components/artifacts/delivered-artifacts-context";
import { RETRY_ASIDE } from "@/components/teacher-aside";
import {
	LiveTeacherPresence,
	type LiveTeacherPresenceProps,
} from "@/components/teacher-presence";
import { JobsContext, SavedDispatchReturnsContext, collectSavedDispatchOutcomes } from "@/components/jobs-context";
import { PlanBlock } from "@/components/plan-block-trigger";
import { PhaseDivider } from "@/components/phase-divider";
import { CompactionCutDivider, CompactionMomentDivider, type CompactionDividerData } from "@/components/compaction-divider";
import { SideEntryPill } from "@/components/side-thread";
import {
	ConcludeCard,
	EndOfSittingCard,
	ProblemCard,
	resolveEndOfSittingAnchorIndex,
	sittingMinutes,
	ThinkingCard,
	type PracticeThinkingData,
} from "@/components/practice-cards";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { PluginQuestionPart } from "@/components/plugin-question-part";
import { PendingSubmissionPreviewCard, PluginProblemSubmissionFold } from "@/components/plugin-problem-submitted";
import { extractOutcomeVerdict } from "@/components/room/plugin-board-summary";
import { LessonClosureCard } from "@/components/room/lesson-closure-card";
import type { SittingSummaryRow } from "@/components/session-seed";
import {
	ActivityRunRow,
	createStableMessageKeyState,
	EMPTY_MALFORMED,
	isSubagentSteer,
	reconcileStableMessageKeys,
	RunningBackstageWorkerRow,
	type MalformedQuestionCall,
	type StableMessageKeyState,
} from "@/components/room/chat-transcript-parts";
import type { PendingSubmissionPreview } from "@/components/session-core";
import { useDeveloperMode, useShowTeacherThinking } from "@/components/settings/general-preferences";

export {
	createStableMessageKeyState,
	reconcileStableMessageKeys,
	type MalformedQuestionCall,
	type StableMessageKeyState,
};

const LazyDevTurnTrace = lazy(() =>
	import("@/components/dev-turn-trace").then((m) => ({ default: m.DevTurnTrace })),
);
import {
	activeProblemCoachingStartIndex,
	buildTurnTimeline,
	groupTimelineBlocks,
	isModelsRefusal,
	isProviderKeyRefusal,
	messageAnchorId,
	pluginProblemById,
	readPluginProblemSubmission,
	settledPartKey,
	textPartMessageId,
	type ActivitySealReason,
	type ArtifactPartProps,
	type ChatKind,
	type LhMessage,
	type LhViewMessage,
	type Phase3,
	type PlanBlockData,
	type PluginClassroomActivity,
	type QuestionAnswerData,
	type SessionPricing,
	type SideChatThread,
	type TurnActivityEvent,
	type TurnTimelineBlock,
	type TurnUsage,
	type UnitRoomSnapshot,
} from "@/src/core";

interface TranscriptMessageRowProps {
	message: LhViewMessage;
	messageIndex: number;
	turnOrdinalBase: number;
	chatId: string;
	kind: ChatKind;
	isStreamingMessage: boolean;
	activeMarkdownPartId: string | null;
	livePresenceProps?: LiveTeacherPresenceProps;
	nativeActivities?: readonly TurnActivityEvent[];
	busy: boolean;
	compacting: boolean;
	hasPending: boolean;
	activeProblemToolCallId: string | null;
	activeSealReason?: ActivitySealReason;
	sourceTextParts: ReadonlyMap<string, string>;
	sideEntriesForMessage: ReadonlyMap<number, string> | undefined;
	sideNoteCounts: ReadonlyMap<string, number>;
	pastExchangeKeys: ReadonlySet<string>;
	initialSettledKeys: ReadonlySet<string>;
	pluginActivities: ReadonlyMap<string, PluginClassroomActivity>;
	malformedForMessage: readonly MalformedQuestionCall[];
	refusedDispatchIds: ReadonlySet<string>;
	assistantTurnNum: number;
	matchedTurnUsage: TurnUsage | undefined;
	turnCost: number | null;
	acpContextTokens?: number;
	acpUsageStepSpan?: number;
	sealedToolCallIds: ReadonlySet<string>;
	pluginProblemSnapshots?: ReadonlyMap<number, ReturnType<typeof pluginProblemById>>;
	pluginProblemAttempts?: ReadonlyMap<number, number>;
	onOpenPlan: () => void;
	onRetryMalformed: (call: MalformedQuestionCall) => void;
	onOpenSideEntry: (sourceMessageId: string, element: HTMLElement) => void;
}

const TranscriptMessageRow = memo(function TranscriptMessageRow({
	message: m,
	messageIndex: mi,
	turnOrdinalBase,
	chatId,
	isStreamingMessage,
	activeMarkdownPartId,
	livePresenceProps,
	nativeActivities,
	busy,
	compacting,
	hasPending,
	activeProblemToolCallId,
	activeSealReason,
	sourceTextParts,
	sideEntriesForMessage,
	sideNoteCounts,
	pastExchangeKeys,
	initialSettledKeys,
	pluginActivities,
	malformedForMessage,
	refusedDispatchIds,
	assistantTurnNum,
	matchedTurnUsage,
	turnCost,
	acpContextTokens,
	acpUsageStepSpan,
	sealedToolCallIds,
	pluginProblemSnapshots,
	pluginProblemAttempts,
	onOpenPlan,
	onRetryMalformed,
	onOpenSideEntry,
}: TranscriptMessageRowProps) {
	const showTeacherThinking = useShowTeacherThinking();
	const devMode = useDeveloperMode();

	const timelineBlocks = useMemo(() => {
		if (m.role !== "assistant") return [];
		return buildTurnTimeline(m, {
			messageOrdinal: mi,
			isStreamingMessage,
			showTeacherThinking,
			developerMode: devMode,
			sealedToolCallIds,
			activeProblemToolCallId,
			activeSealReason,
			sideEntriesForMessage,
			pluginActivities,
			nativeActivities: isStreamingMessage ? nativeActivities : undefined,
			isMalformedQuestion: (part) =>
				!busy &&
				malformedForMessage.some(
					(call) =>
						call.messageId === part.sourceMessageId &&
						call.contentIndex === part.sourceContentIndex &&
						call.toolCallId === part.toolCallId,
				),
			isRefusedDispatch: (toolCallId) => refusedDispatchIds.has(toolCallId),
		});
	}, [
		m,
		mi,
		isStreamingMessage,
		showTeacherThinking,
		devMode,
		sealedToolCallIds,
		activeProblemToolCallId,
		activeSealReason,
		sideEntriesForMessage,
		pluginActivities,
		nativeActivities,
		busy,
		malformedForMessage,
		refusedDispatchIds,
	]);

	const timelineGroups = useMemo(() => groupTimelineBlocks(timelineBlocks), [timelineBlocks]);

	const renderSideEntry = (sourceMessageId?: string) => {
		if (!sourceMessageId) return null;
		return (
			<SideEntryPill
				segmentId={sourceMessageId}
				noteCount={sideNoteCounts.get(sourceMessageId) ?? 0}
				onOpen={(element) => onOpenSideEntry(sourceMessageId, element)}
			/>
		);
	};

	if (m.role === "user" && isSubagentSteer(m)) {
		return <SubagentSteerCard message={m} />;
	}

	if (m.role === "user" && m.parts.some((p) => p.type === "data-probe-handoff")) {
		return <PhaseDivider phase="plan" />;
	}

	if (m.role === "user" && m.parts.length > 0 && m.parts.every((p) => p.type.startsWith("data-"))) {
		return (
			<Fragment>
				{m.parts.map((part, pi) => {
					switch (part.type) {
						case "data-graph-context":
							return <GraphContextCard key={pi} data={part.data as GraphContextData} />;
						case "data-compaction":
							return <CompactionMomentDivider key={pi} data={part.data as CompactionDividerData} />;
						case "data-compaction-cut":
							return devMode ? <CompactionCutDivider key={pi} data={part.data as CompactionDividerData} /> : null;
						case "data-plugin-problem-submission": {
							const key = settledPartKey(part, mi, pi);
							const isHistoricalLoad = initialSettledKeys.has(key);
							const submitted = readPluginProblemSubmission(part.data);
							const settledPassed = extractOutcomeVerdict(submitted?.processing)?.markKind === "tick";
							const initialOpen = !isHistoricalLoad && !pastExchangeKeys.has(key) && !settledPassed;
							return (
								<PluginProblemSubmissionFold
									key={pi}
									data={part.data}
									snapshot={pluginProblemSnapshots?.get(pi) ?? null}
									chatId={chatId}
									attemptNumber={pluginProblemAttempts?.get(pi) ?? 1}
									defaultOpen={initialOpen}
									isHistoricalLoad={isHistoricalLoad || settledPassed}
									foldWhen={pastExchangeKeys.has(key)}
									ordinal={`${turnOrdinalBase}:${pi}`}
								/>
							);
						}
						case "data-practice-thinking":
							return (
								<div key={pi} data-transcript-anchor="" data-turn-stage-anchor="true" data-turn-ordinal={`${turnOrdinalBase}:${pi}`}>
									<ThinkingCard data={part.data as PracticeThinkingData} />
								</div>
							);
						case "data-practice-next":
							return (
								<div
									key={pi}
									data-testid="practice-next-line"
									data-transcript-anchor=""
									data-turn-stage-anchor="true"
									data-turn-ordinal={`${turnOrdinalBase}:${pi}`}
									className="my-4 flex items-center justify-center gap-1.5 font-ui text-xs font-medium text-[var(--dust)]"
								>
									<ArrowRightIcon className="size-3" />
									Next problem
								</div>
							);
						default:
							return null;
					}
				})}
			</Fragment>
		);
	}

	if (m.role === "user") {
		return (
			<div
				id={messageAnchorId(m.id)}
				data-testid="user-message"
				data-transcript-anchor=""
				data-turn-stage-anchor="true"
				data-turn-ordinal={String(turnOrdinalBase)}
				className="relative mb-0 mt-[calc(var(--lh-gap-turn)-var(--lh-gap-prose))] w-full font-ui first:mt-0"
			>
				<div className="mb-1 lh-aside text-[var(--ink)]">you</div>
				<div className="whitespace-pre-wrap lh-student">
					<PathText text={m.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n")} />
				</div>
				<SubmittedImages
					images={m.parts
						.filter((part) => part.type === "image")
						.map((part) => {
							const p = part as { blobId?: string; width?: number; height?: number };
							return {
								type: "image" as const,
								data: (part.data as string) ?? "",
								mimeType: part.mimeType as string,
								...(p.blobId ? { blobId: p.blobId } : {}),
								...(typeof p.width === "number" ? { width: p.width } : {}),
								...(typeof p.height === "number" ? { height: p.height } : {}),
							};
						})}
				/>
			</div>
		);
	}

	const renderBlock = (block: TurnTimelineBlock, extraClassName?: string): React.ReactNode => {
		switch (block.type) {
			case "activity-run":
				return <ActivityRunRow key={block.key} run={block} livePresenceProps={livePresenceProps} className={extraClassName} />;
			case "retry-aside":
				return <BoardActivityRow key={block.key} state="note" testId="tool-retry" label={RETRY_ASIDE} className={extraClassName} />;
			case "phase-divider":
				return <PhaseDivider key={block.key} phase={block.phase} />;
			case "side-entry":
				return <Fragment key={block.key}>{renderSideEntry(block.sourceMessageId)}</Fragment>;
			case "prose": {
				const part = block.part;
				const sourceId = textPartMessageId(part.id);
				const anchor = sourceId && sourceTextParts.get(sourceId) === part.id ? messageAnchorId(sourceId) : undefined;
				const isTailStreamingPart = Boolean(isStreamingMessage && activeMarkdownPartId && part.id === activeMarkdownPartId);
				return (
					<div
						key={block.key}
						id={anchor}
						data-source-message-id={sourceId ?? undefined}
						data-transcript-anchor=""
						data-turn-ordinal={`${turnOrdinalBase}:${block.partIndex}`}
						className="lh-source-passage"
					>
						<ClassroomText streaming={isTailStreamingPart}>
							{part.text ?? ""}
						</ClassroomText>
					</div>
				);
			}
			case "exhibit":
				return (
					<div key={block.key} data-transcript-anchor="" data-turn-ordinal={`${turnOrdinalBase}:${block.partIndex}`}>
						<ToolPartRenderer part={block.part} />
					</div>
				);
			case "pedagogical": {
				const part = block.part;
				const pi = block.partIndex;
				switch (block.kind) {
					case "plugin-problem":
						return (
							<ProblemCard
								key={block.key}
								part={{ ...part, state: part.state ?? "input-available", toolCallId: part.toolCallId ?? "" }}
							/>
						);
					case "plugin-question": {
						const key = settledPartKey(part, mi, pi);
						return (
							<div
								key={block.key}
								data-transcript-anchor=""
								data-turn-stage-anchor="true"
								data-stage-anchor-kind="answered-card"
								data-turn-ordinal={`${turnOrdinalBase}:${pi}`}
								data-tool-call-id={part.toolCallId}
							>
								<PluginQuestionPart
									part={part}
									chatId={chatId}
									isPastExchange={pastExchangeKeys.has(key)}
									isHistoricalLoad={initialSettledKeys.has(key)}
								/>
							</div>
						);
					}
					case "plan-block":
						return (
							<div key={block.key} data-transcript-anchor="" data-turn-ordinal={`${turnOrdinalBase}:${pi}`}>
								<PlanBlock data={part.data as PlanBlockData} onOpen={onOpenPlan} />
							</div>
						);
					case "malformed-question": {
						const malformed = malformedForMessage.find(
							(call) =>
								call.messageId === part.sourceMessageId &&
								call.contentIndex === part.sourceContentIndex &&
								call.toolCallId === part.toolCallId,
						);
						if (!malformed) return null;
						return (
							<MalformedQuestion
								key={block.key}
								disabled={hasPending || compacting}
								reason={hasPending ? "Answer or discard the remaining question first." : undefined}
								onRetry={() => onRetryMalformed(malformed)}
							/>
						);
					}
					case "question": {
						const key = settledPartKey(part, mi, pi);
						return (
							<div
								key={block.key}
								data-transcript-anchor=""
								data-turn-stage-anchor="true"
								data-stage-anchor-kind="answered-card"
								data-turn-ordinal={`${turnOrdinalBase}:${pi}`}
								data-tool-call-id={part.toolCallId}
							>
								<AnsweredCard
									answer={part.output as QuestionAnswerData}
									input={part.input}
									isPastExchange={pastExchangeKeys.has(key)}
									isHistoricalLoad={initialSettledKeys.has(key)}
								/>
							</div>
						);
					}
					case "problem":
						return (
							<div key={block.key} data-transcript-anchor="" data-turn-ordinal={`${turnOrdinalBase}:${pi}`}>
								<ToolPartRenderer part={part} />
							</div>
						);
					case "conclude": {
						const key = settledPartKey(part, mi, pi);
						return (
							<div
								key={block.key}
								data-transcript-anchor=""
								data-turn-stage-anchor="true"
								data-stage-anchor-kind="conclude-card"
								data-turn-ordinal={`${turnOrdinalBase}:${pi}`}
							>
								<ConcludeCard
									part={part as ArtifactPartProps["part"]}
									isPastExchange={pastExchangeKeys.has(key)}
								/>
							</div>
						);
					}
					case "probe-done":
						return (
							<div key={block.key} data-transcript-anchor="" data-turn-ordinal={`${turnOrdinalBase}:${pi}`}>
								<ToolPartRenderer part={part} />
							</div>
						);
				}
			}
		}
	};

	let tailSideEntry: React.ReactNode = null;
	const bodyGroups = timelineGroups.slice();
	const lastGroup = bodyGroups.at(-1);
	if (lastGroup?.kind === "block" && lastGroup.block.type === "side-entry" && lastGroup.block.partIndex === m.parts.length) {
		tailSideEntry = renderSideEntry(lastGroup.block.sourceMessageId);
		bodyGroups.pop();
	}

	const renderedGroups: React.ReactNode[] = [];
	for (let idx = 0; idx < bodyGroups.length; idx++) {
		const group = bodyGroups[idx]!;
		if (group.kind === "tier3-group") {
			renderedGroups.push(
				<BoardActivityGroup key={group.key}>
					{group.blocks.map((block) => renderBlock(block))}
				</BoardActivityGroup>,
			);
		} else {
			renderedGroups.push(renderBlock(group.block));
		}
	}

	if (renderedGroups.length === 0 && isStreamingMessage && livePresenceProps) {
		renderedGroups.push(<LiveTeacherPresence key="streaming-fallback-frontier" {...livePresenceProps} />);
	}

	if (renderedGroups.length === 0 && !tailSideEntry && !devMode) {
		return null;
	}

	return (
		<Message
			from="assistant"
			data-streaming-turn={isStreamingMessage ? "true" : undefined}
			className="max-w-full"
		>
			{renderedGroups.length > 0 && (
				<MessageContent className="w-full gap-[var(--lh-gap-prose)]">{renderedGroups}</MessageContent>
			)}
			{tailSideEntry}
			{devMode && m.role === "assistant" && (
				<Suspense fallback={null}>
					<LazyDevTurnTrace
						chatId={chatId}
						message={m}
						turnNumber={assistantTurnNum}
						turnUsage={matchedTurnUsage}
						turnCost={turnCost}
						acpContextTokens={acpContextTokens}
						acpUsageStepSpan={acpUsageStepSpan}
						sealedToolCallIds={sealedToolCallIds}
					/>
				</Suspense>
			)}
		</Message>
	);
});

export interface ChatTranscriptProps {
	messages: readonly LhViewMessage[];
	nativeMessages: readonly LhMessage[];
	oldestSeq?: number;
	chatId: string;
	kind: ChatKind;
	phases: readonly Phase3[];
	liveActive: boolean;
	busy: boolean;
	compacting: boolean;
	hasPending: boolean;
	activeProblemToolCallId: string | null;
	sourceTextParts: ReadonlyMap<string, string>;
	sideEntries: ReadonlyMap<string, ReadonlyMap<number, string>>;
	sideThreads: readonly SideChatThread[];
	pastExchangeKeys: ReadonlySet<string>;
	initialSettledKeys: ReadonlySet<string>;
	pluginActivities: ReadonlyMap<string, PluginClassroomActivity>;
	malformedQuestions: readonly MalformedQuestionCall[];
	assistantIndexByMsgIdx: ReadonlyMap<number, number>;
	turns: readonly TurnUsage[];
	pricing: SessionPricing | undefined;
	sealedToolCallIds: ReadonlySet<string>;
	practiceAgainHref?: string;
	initialSittingSummary?: readonly SittingSummaryRow[];
	unitRoom?: UnitRoomSnapshot | null;
	planComplete?: boolean;
	planTotal?: number;
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
	onFocusComposer?: () => void;
	pendingSubmissionPreview?: PendingSubmissionPreview | null;
	livePresenceProps?: LiveTeacherPresenceProps;
	onOpenPlan: () => void;
	onRetryMalformed: (call: MalformedQuestionCall) => void;
	onOpenSideEntry: (sourceMessageId: string, element: HTMLElement) => void;
}

export const ChatTranscript = memo(function ChatTranscript({
	messages,
	nativeMessages,
	oldestSeq = 0,
	chatId,
	kind,
	phases: _phases,
	liveActive,
	busy,
	compacting,
	hasPending,
	activeProblemToolCallId,
	sourceTextParts,
	sideEntries,
	sideThreads,
	pastExchangeKeys,
	initialSettledKeys,
	pluginActivities,
	malformedQuestions,
	assistantIndexByMsgIdx,
	turns,
	pricing,
	sealedToolCallIds,
	practiceAgainHref,
	initialSittingSummary,
	unitRoom = null,
	planComplete = false,
	planTotal = 0,
	launchingUnitAction = null,
	onLaunchUnitRole,
	onFocusComposer,
	pendingSubmissionPreview,
	livePresenceProps,
	onOpenPlan,
	onRetryMalformed,
	onOpenSideEntry,
}: ChatTranscriptProps) {
	const jobs = use(JobsContext);

	const refusedDispatchIds = useMemo(() => {
		const set = new Set<string>();
		for (const job of jobs) {
			if (job.toolCallId && (isModelsRefusal(job.error) || isProviderKeyRefusal(job.error))) {
				set.add(job.toolCallId);
			}
		}
		return set;
	}, [jobs]);

	const idleRunningBackstageJobs = useMemo(() => {
		if (liveActive || hasPending || compacting || activeProblemToolCallId) return [];
		return jobs.filter((job) => job.status === "running" && (job.kind === "pdf" || job.kind === "research"));
	}, [jobs, liveActive, hasPending, compacting, activeProblemToolCallId]);

	const sideNoteCounts = useMemo(() => {
		const map = new Map<string, number>();
		for (const thread of sideThreads) {
			const userNotes = thread.messages.filter((msg) => msg.role === "user").length;
			const noteCount = userNotes > 0 ? userNotes : thread.messages.length > 0 ? 1 : 0;
			map.set(thread.anchor.messageId, noteCount);
		}
		return map;
	}, [sideThreads]);

	const malformedByMessage = useMemo(() => {
		if (malformedQuestions.length === 0) return null;
		const map = new Map<string, MalformedQuestionCall[]>();
		for (const m of messages) {
			if (m.role !== "assistant") continue;
			const matched: MalformedQuestionCall[] = [];
			for (const part of m.parts) {
				if (
					part.type === "tool-quiz" ||
					part.type === "tool-probe" ||
					part.type === "tool-ask_user_question" ||
					part.type === "tool-explain" ||
					part.type === "tool-recall"
				) {
					const hit = malformedQuestions.find(
						(call) =>
							call.messageId === part.sourceMessageId &&
							call.contentIndex === part.sourceContentIndex &&
							call.toolCallId === part.toolCallId,
					);
					if (hit) matched.push(hit);
				}
			}
			if (matched.length > 0) map.set(m.id, matched);
		}
		return map;
	}, [malformedQuestions, messages]);

	const isCompactionOnlyMessage = (msg: LhViewMessage) =>
		msg.role === "user" &&
		msg.parts.length > 0 &&
		msg.parts.every((p) => p.type === "data-compaction" || p.type === "data-compaction-cut");

	const activeMarkdownPartId = useMemo(() => {
		if (!liveActive) return null;
		const last = messages.at(-1);
		if (!last || last.role !== "assistant") return null;
		for (let i = last.parts.length - 1; i >= 0; i--) {
			const part = last.parts[i]!;
			if (part.type === "text" && typeof part.text === "string" && part.text.trim().length > 0 && part.id) {
				return part.id;
			}
		}
		return null;
	}, [liveActive, messages]);

	const { snapshot: pluginSnapshot, slotManifests } = usePlugins();
	const extraInPlaceTools = useMemo(() => {
		const set = collectInPlaceSlotToolNames(pluginSnapshot, slotManifests);
		return set.size > 0 ? set : undefined;
	}, [pluginSnapshot, slotManifests]);

	const deliveredVisuals = useMemo(
		() => collectDeliveredVisualArtifacts(messages, extraInPlaceTools),
		[messages, extraInPlaceTools],
	);
	const savedDispatchOutcomes = useMemo(
		() => collectSavedDispatchOutcomes(messages),
		[messages],
	);

	const problemAttemptOrdinals = useMemo(() => {
		const counts = new Map<string, number>();
		const ordinals = new Map<string, number>();
		for (let mi = 0; mi < messages.length; mi++) {
			const msg = messages[mi]!;
			if (msg.role !== "user") continue;
			for (let pi = 0; pi < msg.parts.length; pi++) {
				const part = msg.parts[pi]!;
				if (part.type !== "data-plugin-problem-submission") continue;
				const submitted = readPluginProblemSubmission(part.data);
				if (!submitted) continue;
				const next = (counts.get(submitted.problemId) ?? 0) + 1;
				counts.set(submitted.problemId, next);
				ordinals.set(`${mi}:${pi}`, next);
			}
		}
		return ordinals;
	}, [messages]);

	const problemCoachingStartIdx = useMemo(
		() => activeProblemCoachingStartIndex(messages, activeProblemToolCallId),
		[messages, activeProblemToolCallId],
	);

	const nativeIndexById = useMemo(() => {
		const map = new Map<string, number>();
		for (let i = 0; i < nativeMessages.length; i++) {
			const id = nativeMessages[i]!.id;
			if (id) map.set(id, i);
		}
		return map;
	}, [nativeMessages]);

	const turnOrdinalBases = useMemo(() => {
		const out: number[] = new Array(messages.length);
		let lastNativeIdx = 0;
		for (let mi = 0; mi < messages.length; mi++) {
			const id = messages[mi]!.id;
			const nativeIdx = id ? nativeIndexById.get(id) : undefined;
			if (nativeIdx !== undefined) {
				lastNativeIdx = nativeIdx;
			}
			out[mi] = oldestSeq + lastNativeIdx;
		}
		return out;
	}, [messages, nativeIndexById, oldestSeq]);

	// Aggregate native Antigravity ACP telemetry across each merged assistant turn (`D2`, `N7`).
	const acpMetaByViewIdx = useMemo(() => {
		const map = new Map<number, { contextTokens?: number; stepSpan?: number }>();
		for (let mi = 0; mi < messages.length; mi++) {
			const m = messages[mi]!;
			if (m.role !== "assistant" || !m.id) continue;
			const startIdx = nativeIndexById.get(m.id);
			if (startIdx === undefined) continue;
			let endIdx = nativeMessages.length;
			for (let nextMi = mi + 1; nextMi < messages.length; nextMi++) {
				const nextId = messages[nextMi]!.id;
				const nextNative = nextId ? nativeIndexById.get(nextId) : undefined;
				if (nextNative !== undefined && nextNative > startIdx) {
					endIdx = nextNative;
					break;
				}
			}
			let contextTokens: number | undefined;
			let stepSpan: number | undefined;
			for (let ni = startIdx; ni < endIdx; ni++) {
				const nm = nativeMessages[ni]!;
				if (nm.role !== "assistant") continue;
				if (typeof nm.acpContextTokens === "number" && Number.isFinite(nm.acpContextTokens) && nm.acpContextTokens > 0) {
					contextTokens = nm.acpContextTokens;
				}
				if (typeof nm.acpUsageStepSpan === "number" && Number.isFinite(nm.acpUsageStepSpan)) {
					stepSpan = stepSpan === undefined ? nm.acpUsageStepSpan : Math.max(stepSpan, nm.acpUsageStepSpan);
				}
			}
			if (contextTokens !== undefined || stepSpan !== undefined) {
				map.set(mi, { contextTokens, stepSpan });
			}
		}
		return map;
	}, [messages, nativeMessages, nativeIndexById]);

	const stableKeyStateRef = useRef<StableMessageKeyState | null>(null);
	if (stableKeyStateRef.current === null) {
		stableKeyStateRef.current = createStableMessageKeyState(chatId);
	}
	const slotTokens = useMemo(
		() =>
			messages.map((m, mi) =>
				m.id && nativeIndexById.has(m.id) ? String(turnOrdinalBases[mi] ?? oldestSeq) : `view-${mi}`,
			),
		[messages, nativeIndexById, turnOrdinalBases, oldestSeq],
	);
	const rowKeys = reconcileStableMessageKeys(stableKeyStateRef.current, chatId, messages, slotTokens);

	const rowDerived = useMemo(() => {
		const snapshotsByMsg = new Map<number, Map<number, ReturnType<typeof pluginProblemById>>>();
		const attemptsByMsg = new Map<number, Map<number, number>>();
		for (let mi = 0; mi < messages.length; mi++) {
			const m = messages[mi]!;
			if (m.role === "user" && m.parts.some((p) => p.type === "data-plugin-problem-submission")) {
				const snaps = new Map<number, ReturnType<typeof pluginProblemById>>();
				const atts = new Map<number, number>();
				m.parts.forEach((p, pi) => {
					if (p.type === "data-plugin-problem-submission") {
						const submitted = readPluginProblemSubmission(p.data);
						snaps.set(pi, submitted ? pluginProblemById(nativeMessages, submitted.problemId) : null);
						const ordinal = problemAttemptOrdinals.get(`${mi}:${pi}`);
						if (ordinal !== undefined) atts.set(pi, ordinal);
					}
				});
				snapshotsByMsg.set(mi, snaps);
				attemptsByMsg.set(mi, atts);
			}
		}
		return { snapshotsByMsg, attemptsByMsg };
	}, [messages, nativeMessages, problemAttemptOrdinals]);

	// Pure stream-settled EndOfSittingCard anchor (`D13`, `A-6`): strictly outside `user-message`,
	// strictly after the settled closing assistant prose (or immediately after `endUserIdx` if aborted).
	const endSittingAnchor = useMemo(() => {
		if (kind !== "practice") return null;
		const anchorIdx = resolveEndOfSittingAnchorIndex(messages, busy);
		if (anchorIdx === null) return null;
		return {
			anchorIdx,
			parts: messages
				.slice(0, anchorIdx + 1)
				.flatMap((x) => x.parts) as Array<{ type?: string; toolCallId?: string; input?: unknown; problemInput?: unknown }>,
			minutes: sittingMinutes(nativeMessages),
		};
	}, [kind, messages, nativeMessages, busy]);

	const showLessonClosure =
		kind === "teach" && !busy && !hasPending && planComplete === true && !unitRoom?.isPreResetChat;

	const lastMessage = messages.at(-1);
	const hasStreamingAssistantTail = Boolean(liveActive && lastMessage?.role === "assistant");
	const showPreMessageFrontier = Boolean(liveActive && !compacting && livePresenceProps && !hasStreamingAssistantTail);

	return (
		<ActivityDisclosureProvider>
			<SavedDispatchReturnsContext value={savedDispatchOutcomes}>
			<DeliveredArtifactsContext value={deliveredVisuals}>
				{messages.map((m, mi) => {
					if (isDeliveredInPlaceSteer(m, deliveredVisuals)) return null;
					if (isCompactionOnlyMessage(m)) {
						const prev = mi > 0 ? messages[mi - 1] : null;
						if (prev && isCompactionOnlyMessage(prev)) return null;
					}
					const isLast = mi === messages.length - 1;
					const isStreamingMessage = liveActive && isLast && m.role === "assistant";
					const isAssistant = m.role === "assistant";
					const assistantTurnNum = isAssistant ? (assistantIndexByMsgIdx.get(mi) ?? 1) : 1;
					const matchedTurnUsage = isAssistant
						? turns.find((t) => t.messageId && t.messageId === m.id) ?? turns[assistantTurnNum - 1]
						: undefined;
					const turnCost = matchedTurnUsage ? (pricing?.turnCosts[matchedTurnUsage.id] ?? null) : null;

					const pluginProblemSnapshots = rowDerived.snapshotsByMsg.get(mi);
					const pluginProblemAttempts = rowDerived.attemptsByMsg.get(mi);
					const activeSealReason: ActivitySealReason | undefined =
						isAssistant && problemCoachingStartIdx >= 0 && mi >= problemCoachingStartIdx
							? "problem"
							: undefined;

					const turnOrdinalBase = turnOrdinalBases[mi] ?? oldestSeq;

					return (
						<Fragment key={rowKeys[mi]}>
							<TranscriptMessageRow
								message={m}
								messageIndex={mi}
								turnOrdinalBase={turnOrdinalBase}
								chatId={chatId}
								kind={kind}
								isStreamingMessage={isStreamingMessage}
								activeMarkdownPartId={isStreamingMessage ? activeMarkdownPartId : null}
								livePresenceProps={isStreamingMessage ? livePresenceProps : undefined}
								nativeActivities={isStreamingMessage ? livePresenceProps?.nativeActivities : undefined}
								busy={busy}
								compacting={compacting}
								hasPending={hasPending}
								activeProblemToolCallId={activeProblemToolCallId}
								activeSealReason={activeSealReason}
								sourceTextParts={sourceTextParts}
								sideEntriesForMessage={sideEntries.get(m.id)}
								sideNoteCounts={sideNoteCounts}
								pastExchangeKeys={pastExchangeKeys}
								initialSettledKeys={initialSettledKeys}
								pluginActivities={pluginActivities}
								malformedForMessage={malformedByMessage?.get(m.id) ?? EMPTY_MALFORMED}
								refusedDispatchIds={refusedDispatchIds}
								assistantTurnNum={assistantTurnNum}
								matchedTurnUsage={matchedTurnUsage}
								turnCost={turnCost}
								acpContextTokens={acpMetaByViewIdx.get(mi)?.contextTokens}
								acpUsageStepSpan={acpMetaByViewIdx.get(mi)?.stepSpan}
								sealedToolCallIds={sealedToolCallIds}
								pluginProblemSnapshots={pluginProblemSnapshots}
								pluginProblemAttempts={pluginProblemAttempts}
								onOpenPlan={onOpenPlan}
								onRetryMalformed={onRetryMalformed}
								onOpenSideEntry={onOpenSideEntry}
							/>
							{endSittingAnchor && endSittingAnchor.anchorIdx === mi ? (
								<EndOfSittingCard
									parts={endSittingAnchor.parts}
									initialSittingRows={initialSittingSummary}
									minutes={endSittingAnchor.minutes}
									practiceAgainHref={practiceAgainHref}
									unitRoom={unitRoom}
									launchingUnitAction={launchingUnitAction}
									onLaunchUnitRole={onLaunchUnitRole}
									onContinuePracticing={onFocusComposer}
								/>
							) : null}
						</Fragment>
					);
				})}
				{showLessonClosure ? (
					<LessonClosureCard
						unitRoom={unitRoom}
						totalParts={planTotal}
						practiceAgainHref={practiceAgainHref ?? "/chat/new?mode=practice"}
						launchingUnitAction={launchingUnitAction}
						onLaunchPractice={
							onLaunchUnitRole ? (opts) => onLaunchUnitRole("practice", opts) : undefined
						}
						onKeepExploring={onFocusComposer}
					/>
				) : null}
				{pendingSubmissionPreview ? (
					<PendingSubmissionPreviewCard preview={pendingSubmissionPreview} />
				) : null}
				{showPreMessageFrontier && (
					<div data-testid="turn-frontier-presence">
						<LiveTeacherPresence {...livePresenceProps!} />
					</div>
				)}
				{idleRunningBackstageJobs.length > 0 && (
					<BoardActivityGroup testId="idle-backstage-workers">
						{idleRunningBackstageJobs.map((job) => (
							<RunningBackstageWorkerRow key={job.id} job={job} />
						))}
					</BoardActivityGroup>
				)}
			</DeliveredArtifactsContext>
			</SavedDispatchReturnsContext>
		</ActivityDisclosureProvider>
	);
});
