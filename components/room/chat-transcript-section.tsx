"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import {
	ConversationContent,
	ConversationEmptyState,
	TurnStageRunway,
} from "@/components/ai-elements/conversation";
import { BoardActivityRow } from "@/components/board-activity-row";
import { ChatTranscript, type MalformedQuestionCall } from "@/components/chat-transcript";
import { DevLiveAcpStrip, DevSessionTelemetryBar } from "@/components/dev-turn-trace";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { COLUMN as BOARD_COLUMN } from "@/components/board/layout";
import type { PendingSubmissionPreview } from "@/components/session-core";
import type { SittingSummaryRow } from "@/components/session-seed";
import { TurnErrorBanner } from "@/components/room/turn-error-banner";
import { useChatRoom } from "@/components/room/chat-room-context";
import {
	THINKING_PHRASES,
	type JobRecord,
	type LhMessage,
	type LhViewMessage,
	type Phase3,
	type PluginClassroomActivity,
	type SessionPricing,
	type SideChatThread,
	type TurnActivityEvent,
	type TurnUsage,
	type UnitRoomSnapshot,
} from "@/src/core";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface ChatTranscriptSectionProps {
	phases: readonly Phase3[];
	messages: readonly LhViewMessage[];
	nativeMessages: readonly LhMessage[];
	turns: TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: { model: string; tokens: number } | null;
	pricing?: SessionPricing;
	selectedModel?: string;
	jobs: readonly JobRecord[];
	sealedToolCallIds: ReadonlySet<string>;
	hasMoreHistory: boolean;
	oldestSeq: number;
	totalMessageEstimate: number;
	loadingEarlier: boolean;
	onLoadEarlier: (limit: number) => void;
	viewingEarlierPassage?: boolean;
	onJumpToLatest?: () => void;
	liveActive: boolean;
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
	practiceAgainHref: string;
	initialSittingSummary?: readonly SittingSummaryRow[];
	unitRoom?: UnitRoomSnapshot | null;
	planComplete?: boolean;
	planTotal?: number;
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
	onFocusComposer?: () => void;
	turnStartedAt: number;
	lastFrameAtRef: RefObject<number>;
	status: string;
	turnInFlight: boolean;
	evaluating: boolean;
	pendingSubmissionPreview?: PendingSubmissionPreview | null;
	nativeActivities: readonly TurnActivityEvent[];
	waitingPermission: boolean;
	onRetryMalformed: (malformed: MalformedQuestionCall) => void;
	onOpenSideEntry: (sourceMessageId: string, element: HTMLElement) => void;
	openingError: boolean;
	error: { message: string } | null | undefined;
	retryable: boolean;
	onRetryFailedTurn: () => void;
	switchedErrorModelId?: string | null;
	onDismissError?: () => void;
	errorDetailsOpen: boolean;
	onToggleErrorDetails: () => void;
	dockReserve: number;
	emptyStateOverride?: { readonly title: string; readonly description: string };
	transcriptTopSlot?: ReactNode;
}

/**
 * Scrollable classroom transcript column inside `<Conversation>`: reads shared
 * room identity, lifecycle flags, and refs from `<ChatRoomProvider>`.
 */
export function ChatTranscriptSection({
	phases,
	messages,
	nativeMessages,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	selectedModel,
	jobs,
	sealedToolCallIds,
	hasMoreHistory,
	oldestSeq,
	totalMessageEstimate,
	loadingEarlier,
	onLoadEarlier,
	viewingEarlierPassage = false,
	onJumpToLatest,
	liveActive,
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
	practiceAgainHref,
	initialSittingSummary,
	unitRoom = null,
	planComplete = false,
	planTotal = 0,
	launchingUnitAction = null,
	onLaunchUnitRole,
	onFocusComposer,
	turnStartedAt,
	lastFrameAtRef,
	status,
	turnInFlight,
	evaluating,
	pendingSubmissionPreview,
	nativeActivities,
	waitingPermission,
	onRetryMalformed,
	onOpenSideEntry,
	openingError,
	error,
	retryable,
	onRetryFailedTurn,
	switchedErrorModelId,
	onDismissError,
	errorDetailsOpen,
	onToggleErrorDetails,
	dockReserve,
	emptyStateOverride,
	transcriptTopSlot,
}: ChatTranscriptSectionProps) {
	const {
		state: { chatId, kind, sessionModeSpec, sessionPhase, planTree, busy, compacting },
		actions: { openPlan: onOpenPlan },
		meta: { scrollContextRef, transcriptColumnRef },
	} = useChatRoom();

	const prevPendingAnchorRef = useRef<string | null>(null);
	useIsoLayoutEffect(() => {
		const currentAnchor = pendingSubmissionPreview?.anchorKey ?? null;
		const prevAnchor = prevPendingAnchorRef.current;
		prevPendingAnchorRef.current = currentAnchor;
		if (prevAnchor && !currentAnchor) {
			scrollContextRef.current?.stageUserTurn({
				expectingStream: liveActive,
				revealInPlace: true,
				targetSubmissionAnchor: prevAnchor,
			});
		}
	}, [pendingSubmissionPreview?.anchorKey, liveActive, scrollContextRef]);

	return (
		<ConversationContent className="min-h-full gap-0 p-0">
			<div ref={transcriptColumnRef} data-session-find-root="" className={`lh-board-wipe ${BOARD_COLUMN} flex flex-1 flex-col gap-[var(--lh-gap-prose)] pt-5`}>
				<DevSessionTelemetryBar
					chatId={chatId}
					kind={kind}
					phase={sessionPhase}
					turns={turns}
					contextTokens={contextTokens}
					cliContextWindow={cliContextWindow}
					pricing={pricing}
					selectedModel={selectedModel}
					activeJobsCount={jobs.filter((j) => j.status === "running").length}
					planTree={planTree}
					messages={messages}
					sealedToolCallIds={sealedToolCallIds}
				/>
				{transcriptTopSlot}
				{messages.length === 0 && !busy && (
					<ConversationEmptyState
						title={
							emptyStateOverride?.title ??
							(kind === "practice"
								? "New practice lesson"
								: !sessionModeSpec.builtin
									? (sessionModeSpec.starterTitle ?? `New ${sessionModeSpec.label.toLowerCase()} ${sessionModeSpec.sessionNoun}`)
									: "New lesson")
						}
						description={
							emptyStateOverride?.description ??
							(kind === "practice"
								? "Pick ideas from your sky, describe what you want to practice, or bring your own problem."
								: !sessionModeSpec.builtin
									? (sessionModeSpec.starterDescription ?? `Start a new ${sessionModeSpec.label} ${sessionModeSpec.sessionNoun}.`)
									: "The teacher will open by probing what you already know.")
						}
					/>
				)}

				{hasMoreHistory && oldestSeq > 0 && (
					<div className="flex items-center justify-center py-1" data-testid="load-earlier-bar">
						<button
							type="button"
							data-testid="load-earlier-messages"
							disabled={loadingEarlier}
							onClick={() => onLoadEarlier(24)}
							className="lh-no-drag inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--board-raised)] px-3.5 py-1.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)] disabled:opacity-50"
						>
							{loadingEarlier
								? "Loading earlier part of the lesson…"
								: `Show earlier messages (${oldestSeq} earlier of ${totalMessageEstimate})`}
						</button>
					</div>
				)}

				{viewingEarlierPassage && onJumpToLatest && (
					<div
						className="sticky top-2 z-10 flex items-center justify-center py-1"
						data-testid="viewing-earlier-passage-bar"
					>
						<button
							type="button"
							data-testid="jump-to-latest-button"
							onClick={onJumpToLatest}
							className="lh-no-drag inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] px-3.5 py-1.5 font-ui text-xs text-[var(--chalk)] shadow-sm transition-colors hover:bg-[var(--ink-wash)]"
						>
							<span>Viewing earlier passage</span>
							<span aria-hidden="true">·</span>
							<span className="font-medium underline underline-offset-2">Jump to latest</span>
						</button>
					</div>
				)}

				<ChatTranscript
					messages={messages}
					nativeMessages={nativeMessages}
					oldestSeq={oldestSeq}
					chatId={chatId}
					kind={kind}
					phases={phases}
					liveActive={liveActive}
					busy={busy}
					compacting={compacting}
					hasPending={hasPending}
					activeProblemToolCallId={activeProblemToolCallId}
					sourceTextParts={sourceTextParts}
					sideEntries={sideEntries}
					sideThreads={sideThreads}
					pastExchangeKeys={pastExchangeKeys}
					initialSettledKeys={initialSettledKeys}
					pluginActivities={pluginActivities}
					malformedQuestions={malformedQuestions}
					assistantIndexByMsgIdx={assistantIndexByMsgIdx}
					turns={turns}
					pricing={pricing}
					sealedToolCallIds={sealedToolCallIds}
					practiceAgainHref={practiceAgainHref}
					initialSittingSummary={initialSittingSummary}
					unitRoom={unitRoom}
					planComplete={planComplete}
					planTotal={planTotal}
					launchingUnitAction={launchingUnitAction}
					onLaunchUnitRole={onLaunchUnitRole}
					onFocusComposer={onFocusComposer}
					pendingSubmissionPreview={pendingSubmissionPreview ?? null}
					livePresenceProps={
						liveActive && !compacting
							? {
									liveActive,
									turnStartedAt,
									lastFrameAtRef,
									status,
									turnInFlight,
									evaluating,
									compacting,
									kind,
									phase: phases.at(-1) ?? "probe",
									messages,
									nativeActivities,
									waitingPermission,
									pluginActivities,
								}
							: undefined
					}
					onOpenPlan={onOpenPlan}
					onRetryMalformed={onRetryMalformed}
					onOpenSideEntry={onOpenSideEntry}
				/>

				{compacting && (
					<BoardActivityRow
						state="active"
						testId="compacting-status"
						label={THINKING_PHRASES.compacting}
						ariaLabel="Compacting session memory"
					/>
				)}
				<DevLiveAcpStrip activities={nativeActivities} />
				{openingError ? <p role="alert" className="text-sm text-[var(--miss)]">{OPENING_PROMPT_FAILURE}</p> : null}
				{error ? (
					<TurnErrorBanner
						message={error.message}
						retryable={retryable}
						onRetry={onRetryFailedTurn}
						switchedModelId={switchedErrorModelId}
						onDismiss={onDismissError}
						detailsOpen={errorDetailsOpen}
						onToggleDetails={onToggleErrorDetails}
					/>
				) : null}
				<div data-transcript-tail="" aria-hidden="true" className="-mt-[var(--lh-gap-prose)] h-0 w-full shrink-0" />
			</div>

			<TurnStageRunway />
			<div aria-hidden data-testid="dock-spacer" className="pb-6 sm:pb-0" style={{ height: dockReserve }} />
		</ConversationContent>
	);
}
