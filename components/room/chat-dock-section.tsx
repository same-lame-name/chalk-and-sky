"use client";

import Link from "next/link";
import type { MutableRefObject, ReactNode, RefObject } from "react";
import { AlertCircleIcon, ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, TargetIcon } from "lucide-react";
import { AttachmentDraftProvider } from "@/components/platform/attachment-draft-context";
import { ClassroomText } from "@/components/classroom-text";
import { DockOverlay } from "@/components/dock-overlay";
import { ChatSessionComposer } from "@/components/composer";
import { AttachmentTray } from "@/components/attachment-tray";
import { DictationMicButton, DictationStatusPill, type Dictation } from "@/components/dictation";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { PluginInputInstruments } from "@/components/plugin-chrome";
import { ModelSetupPill, ZeroKeysPill } from "@/components/setup-cta";
import { TeacherMark } from "@/components/teacher-mark";
import { Button } from "@/components/ui/button";
import { VOICE } from "@/components/teacher-voice";
import type { PluginFrontendManager } from "@/components/plugin-manager";
import type {
	PluginProblemAvailability,
	PluginProblemDraft,
	PluginQuestionAvailability,
	PluginQuestionDraft,
} from "@/components/session-core";
import { visibleQueuedSteers } from "@/components/session-core";
import type { SessionInputViewReader } from "@/components/session-view-readers";
import type { useChatSubmissions } from "@/components/room/use-chat-submissions";
import { useChatRoom } from "@/components/room/chat-room-context";
import {
	activeProblemOf,
	pendingQuestionOf,
	type AntigravityPermissionPrompt,
	type ChatInput,
	type LhMessage,
	type Phase3,
	type PluginActionContext,
	type PluginPendingAttachment,
	type PluginProblemSnapshot,
	type PluginQuestionCall,
	type PluginQuestionSnapshot,
	type PluginSubmissionOccurrence,
	type PluginSurfaceTarget,
	type QuestionAnswerData,
	type QuestionDraft,
	type QuestionFormDraft,
	type UnitRoomSnapshot,
} from "@/src/core";

export interface ChatDockSectionProps {
	surfaceTarget?: PluginSurfaceTarget;
	pluginManager: PluginFrontendManager | null;
	inputViewReader: SessionInputViewReader;
	submissions: ReturnType<typeof useChatSubmissions>;
	liveActive: boolean;
	stoppingEvaluation?: boolean;
	dockHoldingRelease: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	onReconcile: () => Promise<unknown>;
	pending: ReturnType<typeof pendingQuestionOf>;
	pendingPlugin?: PluginQuestionSnapshot;
	unreadablePlugin?: PluginQuestionCall;
	pluginOwnsDock: boolean;
	pluginMicAvailable: boolean;
	onPluginMicAvailable: (available: boolean) => void;
	pluginQuestionAvailability?: PluginQuestionAvailability | null;
	pluginQuestionDraft: (snapshot: PluginQuestionSnapshot) => PluginQuestionDraft;
	onDismissPluginQuestion: (occurrence: PluginSubmissionOccurrence, questionId?: string) => Promise<void>;
	activeProblem: ReturnType<typeof activeProblemOf>;
	activeProblemOccurrence: PluginSubmissionOccurrence | null;
	pluginProblemAvailability?: PluginProblemAvailability | null;
	pluginProblemDraft: (snapshot: PluginProblemSnapshot) => PluginProblemDraft;
	canonicalMessages: readonly LhMessage[];
	nativeMessages: readonly LhMessage[];
	steerQueue: Parameters<typeof visibleQueuedSteers>[0];
	questionDraft: (key: string) => QuestionDraft | undefined;
	saveQuestionDraft: (key: string, patch: { form?: QuestionFormDraft; readingThinking?: string }) => void;
	workingRef: MutableRefObject<string>;
	dockCitationAdded: boolean;
	onSubmitThinking: (text: string) => void;
	onDismissQuestion: () => void;
	onDismissProblem: () => void;
	initialPendingPermissions?: AntigravityPermissionPrompt[];
	onWaitingPermissionChange: (waiting: boolean) => void;
	hasOpenSettledAnswer: boolean;
	requiresReveal: boolean;
	preferTuckedOnArrival: boolean;
	readingThinkingSeed: { questionId: string | null; value: string; revision: number };
	readingThinkingRef: RefObject<string>;
	onApplyReadingThinking: (value: string) => void;
	phase: Phase3;
	onReserve: (next: number) => void;
	dictation: Dictation;
	dockControlRef: MutableRefObject<{ expanded: boolean; tuck: () => void }>;
	zeroKeys: boolean;
	configured: boolean;
	textRef: RefObject<string>;
	composerDraftRevision: number;
	onRecordComposerText: (v: string) => void;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	pendingTextInput: boolean;
	pendingTextAttachments: readonly PluginPendingAttachment[];
	pendingThinkingInput: boolean;
	pendingThinkingAttachments: readonly PluginPendingAttachment[];
	inputBarActionContext: () => Extract<PluginActionContext, { placement: "input-bar"; surface: "session" }> | undefined;
	captureInputBarActionContext: () => PluginActionContext | undefined;
	nextReady: boolean;
	nextActionMode?: "armed" | "click-only" | "disabled";
	unitRoom?: UnitRoomSnapshot | null;
	suppressAboveComposer?: boolean;
	launchingUnitAction?: "lesson" | "practice" | null;
	onLaunchUnitRole?: (role: "lesson" | "practice", opts?: { fresh?: boolean }) => void;
	onSendNext: () => void;
	onSendEndSitting: () => void;
	onSendPlugin: (input: ChatInput) => Promise<boolean>;
	onSubmitAnswer: (tool: string, toolCallId: string, output: QuestionAnswerData, pendingKey?: string) => void;
	composerPlaceholder?: string;
	aboveComposerExtra?: ReactNode;
}

/**
 * Room Dock & Composer assembly wrapped in `<AttachmentDraftProvider>` and
 * consuming `<ChatRoomProvider>` for shared room state, actions, and refs.
 */
export function ChatDockSection({
	surfaceTarget,
	pluginManager,
	inputViewReader,
	submissions,
	liveActive,
	stoppingEvaluation = false,
	dockHoldingRelease,
	reconciliation,
	onReconcile,
	pending,
	pendingPlugin,
	unreadablePlugin,
	pluginOwnsDock,
	pluginMicAvailable,
	onPluginMicAvailable,
	pluginQuestionAvailability,
	pluginQuestionDraft,
	onDismissPluginQuestion,
	activeProblem,
	activeProblemOccurrence,
	pluginProblemAvailability,
	pluginProblemDraft,
	canonicalMessages,
	nativeMessages,
	steerQueue,
	questionDraft,
	saveQuestionDraft,
	workingRef,
	dockCitationAdded,
	onSubmitThinking,
	onDismissQuestion,
	onDismissProblem,
	initialPendingPermissions,
	onWaitingPermissionChange,
	hasOpenSettledAnswer,
	requiresReveal,
	preferTuckedOnArrival,
	readingThinkingSeed,
	readingThinkingRef,
	onApplyReadingThinking,
	phase,
	onReserve,
	dictation,
	dockControlRef,
	zeroKeys,
	configured,
	textRef,
	composerDraftRevision,
	onRecordComposerText,
	onSend,
	onStop,
	sendAllowed,
	pendingTextInput,
	pendingTextAttachments,
	pendingThinkingInput,
	pendingThinkingAttachments,
	inputBarActionContext,
	captureInputBarActionContext,
	nextReady,
	nextActionMode = "armed",
	unitRoom = null,
	suppressAboveComposer = false,
	launchingUnitAction = null,
	onLaunchUnitRole,
	onSendNext,
	onSendEndSitting,
	onSendPlugin,
	onSubmitAnswer,
	composerPlaceholder,
	aboveComposerExtra,
}: ChatDockSectionProps) {
	const {
		state: { chatId, kind, sessionModeSpec, modeReadOnly, busy, compacting, practiceEnded },
		actions: { openSetup: onOpenSetup, openSettingsRooms: onOpenSettingsRooms },
		meta: { composerInputRef, scrollContextRef },
	} = useChatRoom();
	const pluginQuestionTargetNow = submissions.pluginQuestionTarget();
	const pendingPluginQuestionAttachments =
		pluginQuestionTargetNow && pluginManager ? pluginManager.getPendingSubmissionAttachments(pluginQuestionTargetNow) : [];
	const pluginProblemTargetNow = submissions.pluginProblemTarget();
	const pendingPluginProblemAttachments =
		pluginProblemTargetNow && pluginManager ? pluginManager.getPendingSubmissionAttachments(pluginProblemTargetNow) : [];

	const composerNextArmed = nextReady && nextActionMode === "armed";

	const aboveComposerSlot = (() => {
		// Single-Authority Closure Law (`OD-4`): never stack a dock strip when
		// `EndOfSittingCard` or `LessonClosureCard` is rendered at transcript tail.
		if (suppressAboveComposer) return undefined;
		if (unitRoom?.isPreResetChat) {
			return aboveComposerExtra ? <div className="mb-2">{aboveComposerExtra}</div> : undefined;
		}

		// Curriculum Practice & Skip Challenge unified between-problems / terminal row (`D13`, `A-5`, `A-8`)
		if (unitRoom && (unitRoom.role === "practice" || unitRoom.role === "skip_challenge")) {
			const k = unitRoom.demonstratedCount;
			const n = unitRoom.totalObjectives;
			const isSkip = unitRoom.role === "skip_challenge";
			const isRevisit = Boolean(unitRoom.revisitFlaggedReason) || unitRoom.revisitDueNow;

			if (!busy && !activeProblem && nextActionMode === "disabled" && isSkip) {
				if (unitRoom.skipOutcome === "passed" || unitRoom.unitStatus === "skipped_verified") {
					const nextStep = unitRoom.nextStep;
					return (
						<div
							data-testid="practice-between-row"
							data-next-action-mode="disabled"
							className="pointer-events-auto mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3.5 py-2 font-ui text-xs"
						>
							<span className="inline-flex items-center gap-1.5 font-medium text-[var(--chalk)]">
								<TeacherMark kind="tick" size="sm" />
								<span>{VOICE.practice.testedOut}</span>
							</span>
							<div className="flex flex-wrap items-center gap-2">
								{nextStep ? (
									<>
										<Button asChild variant="ink" size="sm" className="[@media(pointer:coarse)]:min-h-11">
											<Link
												href={nextStep.href}
												data-testid="skip-passed-next-step"
												onClick={() => notifyNavigationPending(nextStep.href)}
											>
												<span>
													{VOICE.curricula.nextStep}
													{nextStep.stepCode ? ` · ${nextStep.stepCode}` : ""}
												</span>
												<ArrowRightIcon aria-hidden="true" className="size-3.5" />
											</Link>
										</Button>
										<Button asChild variant="quiet" size="sm" className="[@media(pointer:coarse)]:min-h-11">
											<Link
												href={unitRoom.curriculumHref}
												data-testid="skip-passed-back-curriculum"
												onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
											>
												<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
												<span>
													Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
												</span>
											</Link>
										</Button>
									</>
								) : (
									<Button asChild variant="ink" size="sm" className="[@media(pointer:coarse)]:min-h-11">
										<Link
											href={unitRoom.curriculumHref}
											data-testid="skip-passed-back-curriculum"
											onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
										>
											<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
											<span>
												Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
											</span>
										</Link>
									</Button>
								)}
							</div>
						</div>
					);
				}

				if (unitRoom.skipOutcome === "failed") {
					return (
						<div
							data-testid="practice-between-row"
							data-next-action-mode="disabled"
							className="pointer-events-auto mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3.5 py-2 font-ui text-xs"
						>
							<span className="inline-flex items-center gap-1.5 font-medium text-[var(--chalk)]">
								<AlertCircleIcon aria-hidden="true" className="size-3.5 text-[var(--curr-revisit,var(--caution))]" />
								<span className="tabular-nums">{VOICE.practice.testOutNotPassed(k, n)}</span>
							</span>
							<div className="flex flex-wrap items-center gap-2">
								<Button
									type="button"
									variant="ink"
									size="sm"
									disabled={launchingUnitAction !== null}
									data-testid="skip-recovery-start-lesson"
									onClick={() => onLaunchUnitRole?.("lesson")}
									className="[@media(pointer:coarse)]:min-h-11"
								>
									<BookOpenIcon aria-hidden="true" className="size-3.5" />
									<span>
										{launchingUnitAction === "lesson" ? VOICE.curricula.creating : VOICE.curricula.startLesson}
									</span>
								</Button>
								<Button
									type="button"
									variant="quiet"
									size="sm"
									disabled={launchingUnitAction !== null}
									data-testid="skip-recovery-practice-step"
									onClick={() => onLaunchUnitRole?.("practice", { fresh: false })}
									className="[@media(pointer:coarse)]:min-h-11"
								>
									<TargetIcon aria-hidden="true" className="size-3.5" />
									<span>
										{launchingUnitAction === "practice" ? VOICE.curricula.creating : VOICE.curricula.practiceThisStep}
									</span>
								</Button>
								<Link
									href={unitRoom.curriculumHref}
									data-testid="skip-recovery-back-curriculum"
									onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
									className="inline-flex min-h-8 items-center gap-1 px-1 text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11"
								>
									<span>
										Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
									</span>
								</Link>
							</div>
						</div>
					);
				}
			}

			if (nextReady && !busy && nextActionMode === "click-only") {
				const nextStep = unitRoom.nextStep;
				return (
					<div
						data-testid="practice-between-row"
						data-next-action-mode="click-only"
						className="pointer-events-auto mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--board-raised)]/95 px-3.5 py-2 font-ui text-xs"
					>
						<span className="inline-flex items-center gap-1.5 font-medium text-[var(--chalk)]">
							<TeacherMark kind="tick" size="sm" />
							<span className="tabular-nums">{VOICE.practice.stepSolidCount(k, n)}</span>
						</span>
						<div className="flex flex-wrap items-center gap-2">
							{nextStep ? (
								<Button asChild variant="ink" size="sm" className="[@media(pointer:coarse)]:min-h-11">
									<Link
										href={nextStep.href}
										data-testid="practice-solid-next-step"
										onClick={() => notifyNavigationPending(nextStep.href)}
									>
										<span>{VOICE.curricula.nextStep}</span>
										<ArrowRightIcon aria-hidden="true" className="size-3.5" />
									</Link>
								</Button>
							) : (
								<Button asChild variant="ink" size="sm" className="[@media(pointer:coarse)]:min-h-11">
									<Link
										href={unitRoom.curriculumHref}
										data-testid="practice-solid-back-curriculum"
										onClick={() => notifyNavigationPending(unitRoom.curriculumHref)}
									>
										<ArrowLeftIcon aria-hidden="true" className="size-3.5" />
										<span>
											Back to <ClassroomText variant="inline">{unitRoom.curriculumTitle}</ClassroomText>
										</span>
									</Link>
								</Button>
							)}
							<Button
								type="button"
								variant="quiet"
								size="sm"
								data-testid="next-problem-button"
								onClick={onSendNext}
								className="[@media(pointer:coarse)]:min-h-11"
							>
								{VOICE.practice.oneMoreProblem}
							</Button>
							<button
								type="button"
								data-testid="end-sitting-button"
								onClick={onSendEndSitting}
								className="inline-flex min-h-8 cursor-pointer items-center px-1 text-xs text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11"
							>
								{VOICE.practice.endForTonight}
							</button>
						</div>
					</div>
				);
			}

			if (nextReady && !busy && nextActionMode === "armed") {
				const leftCount = Math.max(0, n - k);
				const statusNote = isSkip
					? n > 0
						? VOICE.practice.remainingGoals(leftCount)
						: null
					: isRevisit
						? VOICE.practice.revisitActive
						: unitRoom.unitStatus === "bypassed"
							? VOICE.practice.stepSkippedOptional
							: n > 0
								? VOICE.practice.leftForSolid(leftCount)
								: null;
				return (
					<div
						data-testid="practice-between-row"
						data-next-action-mode="armed"
						className="mb-2 flex flex-wrap items-center justify-between gap-2"
					>
						<span className="font-ui text-xs tabular-nums text-[var(--dust)]">
							{statusNote}
						</span>
						<div className="ml-auto flex flex-wrap items-center gap-3">
							<button
								type="button"
								data-testid="end-sitting-button"
								onClick={onSendEndSitting}
								className="cursor-pointer text-sm text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11"
							>
								{VOICE.practice.endForTonight}
							</button>
							<button
								type="button"
								data-testid="next-problem-button"
								aria-label="Next problem"
								onClick={onSendNext}
								className="inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] px-3.5 font-ui text-xs font-semibold text-[var(--chalk)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
							>
								{VOICE.practice.nextProblem}
								<ArrowRightIcon className="size-3.5" />
							</button>
						</div>
					</div>
				);
			}

			return undefined;
		}

		// Standalone Practice & Lesson rooms
		if (nextReady && !busy && nextActionMode !== "disabled") {
			return (
				<div className="mb-2 flex flex-col gap-2">
					{aboveComposerExtra}
					<div className="flex items-center justify-end gap-4">
						<button
							type="button"
							data-testid="end-sitting-button"
							onClick={onSendEndSitting}
							className="cursor-pointer text-sm text-[var(--dust)] underline decoration-[var(--line-strong)] underline-offset-4 transition-colors hover:text-[var(--chalk)] [@media(pointer:coarse)]:min-h-11"
						>
							{VOICE.practice.endForTonight}
						</button>
						<button
							type="button"
							data-testid="next-problem-button"
							aria-label="Next problem"
							onClick={onSendNext}
							className="inline-flex min-h-8 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--board-raised)] px-3.5 font-ui text-xs font-semibold text-[var(--chalk)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
						>
							{VOICE.practice.nextProblem}
							<ArrowRightIcon className="size-3.5" />
						</button>
					</div>
				</div>
			);
		}

		return aboveComposerExtra ? <div className="mb-2">{aboveComposerExtra}</div> : undefined;
	})();

	return (
		<AttachmentDraftProvider
			controller={submissions.attachments}
			onPreview={submissions.previewStagedAttachment}
			onAnnotate={submissions.hasImageAnnotator ? submissions.annotateStagedAttachment : undefined}
			dropDisabled={modeReadOnly}
			dropDisabledLabel={modeReadOnly ? `This ${sessionModeSpec.label} session is read-only` : undefined}
			dropDisabledReason={
				modeReadOnly
					? `This ${sessionModeSpec.label} session is read-only while ${sessionModeSpec.pluginName ?? sessionModeSpec.label} is disabled.`
					: undefined
			}
		>
			<DockOverlay
				viewReader={inputViewReader}
				surfaceTarget={surfaceTarget}
				viewTargets={
					surfaceTarget
						? {
								text: submissions.textTarget()!,
								answer: submissions.builtinTarget,
								thinking: submissions.thinkingTarget(),
								pluginQuestion: submissions.pluginQuestionTarget(),
								pluginProblem: submissions.pluginProblemTarget(),
							}
						: undefined
				}
				pending={liveActive || dockHoldingRelease ? null : pending}
				onPrepareBuiltin={submissions.prepareBuiltin}
				onBuiltinPendingInput={(question) => {
					const target = submissions.builtinTarget(question);
					return !!target && !!pluginManager?.hasPendingSubmissionInput(target);
				}}
				onBuiltinPendingAttachments={(question) => {
					const target = submissions.builtinTarget(question);
					return target && pluginManager ? pluginManager.getPendingSubmissionAttachments(target) : [];
				}}
				onPrepareThinking={submissions.prepareThinking}
				pendingThinkingInput={pendingThinkingInput || submissions.attachments.hasReadyItems}
				pendingThinkingAttachments={pendingThinkingAttachments}
				dockInstrumentsSlot={
					<PluginInputInstruments
						context={inputBarActionContext()}
						captureContext={captureInputBarActionContext}
						size="sm"
					/>
				}
				onPreparePluginQuestion={submissions.preparePluginQuestion}
				pendingPluginQuestionAttachments={pendingPluginQuestionAttachments}
				pendingPluginProblemAttachments={pendingPluginProblemAttachments}
				preparing={submissions.submissionRunner.occupied}
				stoppingEvaluation={stoppingEvaluation}
				preparationStatus={
					<>
						{submissions.preparationError && (
							<p role="alert" className="px-4 py-2 text-sm text-destructive">{submissions.preparationError}</p>
						)}
					</>
				}
				pluginQuestion={liveActive || dockHoldingRelease ? undefined : pendingPlugin}
				pluginDraft={!liveActive && !dockHoldingRelease && pendingPlugin ? pluginQuestionDraft(pendingPlugin) : undefined}
				pluginAvailable={
					!liveActive &&
					!dockHoldingRelease &&
					!!pendingPlugin &&
					pluginQuestionAvailability?.questionId === pendingPlugin.questionId &&
					pluginQuestionAvailability.status === "available"
				}
				pluginReady={!busy && !compacting && reconciliation === "ready"}
				onPluginMicAvailable={onPluginMicAvailable}
				onPluginSend={onSendPlugin}
				onPluginDismiss={() =>
					pendingPlugin
						? onDismissPluginQuestion(pendingPlugin.occurrence, pendingPlugin.questionId)
						: unreadablePlugin
							? onDismissPluginQuestion(
									unreadablePlugin.occurrence,
									unreadablePlugin.annotation.status === "unreadable"
										? unreadablePlugin.annotation.identity?.questionId
										: undefined,
								)
							: Promise.resolve()
				}
				unreadablePlugin={!liveActive && !dockHoldingRelease && !!unreadablePlugin}
				unavailableOccurrence={!liveActive && !dockHoldingRelease ? unreadablePlugin?.occurrence : undefined}
				reconciliation={reconciliation}
				onRetrySync={() => { void onReconcile(); }}
				initialQuestionDraft={pending ? questionDraft(pending.key)?.form : undefined}
				onSaveQuestionDraft={(form) => { if (pending) saveQuestionDraft(pending.key, { form }); }}
				workingRef={workingRef}
				practice={liveActive || dockHoldingRelease ? null : activeProblem}
				pluginPractice={
					!liveActive && !dockHoldingRelease && activeProblem?.pluginProblem && activeProblemOccurrence
						? {
								snapshot: activeProblem.pluginProblem,
								occurrence: activeProblemOccurrence,
								chatId,
								draft: pluginProblemDraft(activeProblem.pluginProblem),
								available:
									pluginProblemAvailability?.problemId === activeProblem.pluginProblem.problemId &&
									pluginProblemAvailability.status === "available",
								ready: !busy && !compacting && reconciliation === "ready",
								reconciliation:
									activeProblemOf(canonicalMessages)?.pluginProblem?.problemId === activeProblem.pluginProblem.problemId
										? reconciliation
										: "syncing",
								prepareSubmission: submissions.preparePluginProblem,
								send: onSendPlugin,
								preparing: submissions.submissionRunner.occupied,
								compactionRunning: compacting,
								onEscape: dictation.cancel,
							}
						: undefined
				}
				compactionRunning={compacting}
				citationAdded={dockCitationAdded}
				onSubmitThinking={onSubmitThinking}
				onDismissQuestion={onDismissQuestion}
				onDismissProblem={onDismissProblem}
				chatId={chatId}
				initialPendingPermissions={initialPendingPermissions}
				onWaitingPermissionChange={onWaitingPermissionChange}
				hasOpenSettledAnswer={hasOpenSettledAnswer}
				requiresReveal={requiresReveal}
				preferTuckedOnArrival={preferTuckedOnArrival}
				readingThinking={readingThinkingSeed.value}
				readingThinkingRevision={readingThinkingSeed.revision}
				onReadingThinking={(value) => {
					onApplyReadingThinking(value);
					if (pendingPlugin) pluginQuestionDraft(pendingPlugin).readingThinking = value;
				}}
				phase={phase}
				onReserve={onReserve}
				dictationSlot={<DictationStatusPill dictation={dictation} />}
				dictation={dictation}
				dictationCancel={dictation.cancel}
				dockControlRef={dockControlRef}
				queuedSteers={visibleQueuedSteers(steerQueue, nativeMessages)}
				setupCta={
					zeroKeys ? (
						<ZeroKeysPill onOpen={onOpenSetup} />
					) : (
						!configured && <ModelSetupPill onOpen={onOpenSetup} />
					)
				}
				composer={
					modeReadOnly ? (
						<div
							role="status"
							data-testid={`${kind}-plugin-disabled-banner`}
							className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-sm text-muted-foreground shadow-lg"
						>
							<span>
								This {sessionModeSpec.label} session is read-only while the {sessionModeSpec.pluginName ?? sessionModeSpec.label} plugin is disabled.
							</span>
							<Button type="button" size="sm" variant="outline" onClick={onOpenSettingsRooms}>
								Open Settings
							</Button>
						</div>
					) : (
						<ChatSessionComposer
							busy={busy}
							value={textRef.current}
							pendingInput={pendingTextInput || submissions.attachments.hasReadyItems}
							revision={composerDraftRevision}
							onChange={onRecordComposerText}
							inputRef={composerInputRef}
							onSend={onSend}
							onStop={onStop}
							sendAllowed={sendAllowed}
							drawSlot={
								<PluginInputInstruments
									context={inputBarActionContext()}
									captureContext={captureInputBarActionContext}
									size="md"
								/>
							}
							dictationActive={dictation.active}
							dictationSlot={<DictationMicButton dictation={dictation} disabled={pluginOwnsDock && !pluginMicAvailable} />}
							attachmentSlot={
								<AttachmentTray
									pluginAttachments={pendingTextAttachments}
									returnFocusRef={composerInputRef}
									className="px-2.5 pt-2"
								/>
							}
							onEscape={dictation.active ? dictation.cancel : undefined}
							nextProblem={composerNextArmed}
							onNext={onSendNext}
							showHolder
							placeholder={
								practiceEnded
									? VOICE.placeholders.activePracticeEnded
									: composerNextArmed
										? VOICE.placeholders.activePracticeNext
										: composerPlaceholder
											? composerPlaceholder
											: kind === "practice"
												? VOICE.placeholders.activePracticeIdle
												: VOICE.placeholders.activeLesson
							}
						/>
					)
				}
				aboveComposerSlot={aboveComposerSlot}
				onSubmitAnswer={(output) => {
					if (!pending) return;
					saveQuestionDraft(pending.key, { readingThinking: readingThinkingRef.current });
					const reading = readingThinkingRef.current.trim() || undefined;
					onSubmitAnswer(
						pending.tool,
						pending.toolCallId,
						reading ? { ...output, readingThinking: reading } : output,
						pending.key,
					);
					if (!output.dismissed) {
						scrollContextRef.current?.stageUserTurn({
							expectingStream: true,
							revealInPlace: true,
							targetToolCallId: pending.toolCallId,
						});
					}
				}}
			/>
		</AttachmentDraftProvider>
	);
}
