"use client";

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import {
	clonePluginQuestionJson,
	freezePluginQuestionValue,
	pluginQuestionOccurrenceKey,
	resolvePluginWorkspacePosture,
	resolvePracticeProblemHeading,
	type ChatInput,
	type PluginProblemSnapshot,
	type PluginProblemMountContext,
	type PluginSubmissionOccurrence,
	type PluginSurfaceTarget,
	type PluginWorkspacePosture,
} from "@/src/core";
import { ClassroomText } from "./classroom-text";
import { Prompt } from "./board/prompt";
import { PracticeDock } from "./practice-dock";
import type { PluginProblemDraft } from "./session-core";
import type { ProblemRendererRegistration } from "./plugin-manager";
import { createProblemEditorLease, type ProblemEditorLease } from "./plugin-question-editor";
import { ownPluginQuestionKeys } from "./plugin-question-keys";
import { useOptionalInteractionLayers, type InteractionLayersController } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { usePlugins } from "./plugins";
import { AttachFilesButton } from "./attach-files-button";
import { useOptionalAttachmentDraft } from "./platform/attachment-draft-context";
import { DictationMicButton, finishDictation, joinDictation, scopeDictation, useDictationTarget, type Dictation } from "./dictation";
import type { PreparePluginProblemSubmission, PrepareThinkingSubmission } from "./plugin-submission-adapters";
import { QuestionNoteInput } from "./room/question-note-input";
import { PluginWorkbench } from "./room/plugin-workbench-surface";
import { TeacherMark } from "./teacher-mark";
import { VOICE } from "./teacher-voice";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { StableLabel } from "./ui/stable-label";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
	return value !== null && (typeof value === "object" || typeof value === "function") && typeof (value as { then?: unknown }).then === "function";
}

interface PluginProblemWorkbenchFooterProps {
	thinkingInputRef: RefObject<HTMLDivElement | null>;
	thinkingValue: string;
	onThinkingChange: (value: string) => void;
	dictation?: Dictation;
	canUseDraft: boolean;
	attachmentsBusy: boolean;
	hasReadyAttachments: boolean;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onPasteFiles?: (files: File[]) => void;
	drawSlot?: ReactNode;
	attachmentSlot?: ReactNode;
	controller: InteractionLayersController | null;
	onEscape?: () => void;
	busyOrLocked: boolean;
	canSubmit: boolean;
	hasCoachingNoteHandler: boolean;
	stoppingEvaluation?: boolean;
	compactionRunning?: boolean;
	onSendPreset: (preset: string) => void;
	onSubmit: () => void;
	onDismiss?: () => void;
}

type PracticeSubmitAction = "submit" | "note" | "stopping";

/** Explicit top-level workbench footer for practice coding problems. */
function PluginProblemWorkbenchFooter({
	thinkingInputRef,
	thinkingValue,
	onThinkingChange,
	dictation,
	canUseDraft,
	attachmentsBusy,
	hasReadyAttachments,
	onAttachFiles,
	onAttachFolder,
	onPasteFiles,
	drawSlot,
	attachmentSlot,
	controller,
	onEscape,
	busyOrLocked,
	canSubmit,
	hasCoachingNoteHandler,
	stoppingEvaluation,
	compactionRunning,
	onSendPreset,
	onSubmit,
	onDismiss,
}: PluginProblemWorkbenchFooterProps) {
	const isCoachingNoteMode =
		!canSubmit &&
		Boolean(hasCoachingNoteHandler && (thinkingValue.trim().length > 0 || hasReadyAttachments));
	const submitAction: PracticeSubmitAction = stoppingEvaluation
		? "stopping"
		: isCoachingNoteMode
			? "note"
			: "submit";

	const submitDisabled = (!canSubmit && !isCoachingNoteMode) || busyOrLocked || attachmentsBusy;

	return (
		<div className="space-y-2.5 px-4 py-3">
			<QuestionNoteInput
				testId="practice-thinking-field"
				inputRef={thinkingInputRef}
				value={thinkingValue}
				placeholder={VOICE.placeholders.questionNote}
				dictation={dictation}
				onPasteFiles={onPasteFiles}
				onValueChange={onThinkingChange}
				onKeyDown={(e) => {
					if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
					if (e.key === "Escape" && onEscape) {
						controller?.claimEscape(e);
						e.preventDefault();
						e.stopPropagation();
						onEscape();
						return;
					}
					if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						onSubmit();
					}
				}}
				trailingTools={
					<>
						{dictation ? (
							<DictationMicButton dictation={dictation} size="sm" testId="practice-field-mic" />
						) : null}
						{canUseDraft && onAttachFiles ? (
							<AttachFilesButton
								size="sm"
								mode="chat"
								onAttachFiles={onAttachFiles}
								onAttachFolder={onAttachFolder}
								disabled={attachmentsBusy}
							/>
						) : null}
						{drawSlot}
					</>
				}
			/>
			{attachmentSlot}
			<div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="quiet"
						size="board"
						disabled={busyOrLocked || (!hasCoachingNoteHandler && !canSubmit)}
						onClick={() => onSendPreset("I'm not sure yet — can we take a step back or try a simpler angle?")}
						className="whitespace-nowrap px-3.5 text-sm"
					>
						{VOICE.question.notSure}
					</Button>
					<Button
						type="button"
						variant="quiet"
						size="board"
						disabled={busyOrLocked || (!hasCoachingNoteHandler && !canSubmit)}
						onClick={() => onSendPreset("Can I have a gentle nudge on how to start?")}
						className="whitespace-nowrap px-3.5 text-sm"
					>
						{VOICE.question.nudge}
					</Button>
					{onDismiss ? (
						<Button
							type="button"
							variant="quiet"
							size="board"
							data-testid="practice-dismiss-button"
							disabled={busyOrLocked}
							onClick={onDismiss}
							className="whitespace-nowrap border-[var(--line)]/80 px-3.5 text-sm font-medium text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)]"
						>
							<TeacherMark kind="set-aside" size="sm" srText="" />
							<span>Set aside</span>
						</Button>
					) : null}
					{compactionRunning ? (
						<span aria-hidden className="text-xs text-[var(--dust)]">
							Gathering our notes…
						</span>
					) : null}
				</div>
				<Button
					type="button"
					data-testid="practice-send"
					variant="ink"
					size="board"
					disabled={submitDisabled}
					onClick={onSubmit}
					className="ml-auto whitespace-nowrap px-4 text-sm sm:text-[length:var(--lh-ui-group)]"
				>
					<StableLabel
						active={submitAction}
						labels={{
							submit: (
								<>
									{VOICE.question.handBack}
									{!submitDisabled && <>{" "}<Kbd className="max-sm:hidden">Enter</Kbd></>}
								</>
							),
							note: (
								<>
									Send note
									{!submitDisabled && <>{" "}<Kbd className="max-sm:hidden">Enter</Kbd></>}
								</>
							),
							stopping: "Stopping…",
						}}
					/>
				</Button>
			</div>
		</div>
	);
}

export function problemMountContext(snapshot: PluginProblemSnapshot, chatId: string, signal: AbortSignal): PluginProblemMountContext {
	return Object.freeze({
		chatId,
		problemId: snapshot.problemId,
		contractVersion: snapshot.contractVersion,
		input: freezePluginQuestionValue(clonePluginQuestionJson(snapshot.input)) as unknown as PluginProblemSnapshot["input"],
		signal,
	});
}

export interface PluginProblemDockProps {
	viewReader?: import("./session-view-readers").ViewReaderRef<{ available: boolean }>;
	surfaceTarget?: PluginSurfaceTarget;
	/** Optional fallback posture when the registered plugin renderer omits `workspacePosture`. Defaults to `"compact"`. */
	defaultPosture?: PluginWorkspacePosture;
	snapshot: PluginProblemSnapshot;
	occurrence: PluginSubmissionOccurrence;
	chatId: string;
	draft: PluginProblemDraft;
	expanded: boolean;
	onExpand(): void;
	onTuck?(): void;
	onDismiss?(): void;
	ready: boolean;
	available: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	preparing?: boolean;
	stoppingEvaluation?: boolean;
	compactionRunning?: boolean;
	hasPendingInput?: boolean;
	onEscape?: () => void;
	drawSlot?: ReactNode;
	attachmentSlot?: ReactNode;
	dictation?: Dictation;
	onSendCoachingNote?: PrepareThinkingSubmission;
	prepareSubmission?: PreparePluginProblemSubmission;
	statementOnBoard?: boolean;
	send(input: ChatInput): Promise<boolean>;
}

export function PluginProblemDock(props: PluginProblemDockProps) {
	const { snapshot } = usePlugins();
	const registration = snapshot.problemRenderers?.find(
		entry =>
			entry.pluginId === props.snapshot.pluginId &&
			entry.renderer.id === props.snapshot.typeId &&
			entry.renderer.supportedContractVersions.includes(props.snapshot.contractVersion),
	);
	const rendererLoading = Boolean(
		!registration &&
		(snapshot.loading || snapshot.plugins.some(p => p.info.id === props.snapshot.pluginId && p.phase === "loading")),
	);
	return <PluginProblemDockContent {...props} registration={registration} rendererLoading={rendererLoading} />;
}

/** Native practice chrome with one alternative editor; lifts cleanly into Split Workbench when expanded in a live room. */
export function PluginProblemDockContent(props: PluginProblemDockProps & { registration?: ProblemRendererRegistration; rendererLoading?: boolean }) {
	const {
		snapshot,
		occurrence,
		chatId,
		draft,
		expanded,
		ready,
		available,
		reconciliation,
		registration,
		rendererLoading = false,
		surfaceTarget,
		defaultPosture = "compact",
	} = props;
	const controller = useOptionalInteractionLayers();
	const attachmentDraft = useOptionalAttachmentDraft();
	const canUseDraft = Boolean(attachmentDraft && attachmentDraft.meta.enabled && !attachmentDraft.meta.dropDisabled);
	const attachmentsBusy = attachmentDraft ? attachmentDraft.state.busy : false;
	const hasReadyAttachments = Boolean(canUseDraft && attachmentDraft!.state.hasReadyItems);

	const root = useRef<HTMLDivElement>(null);
	const compactEditorSlot = useRef<HTMLDivElement>(null);
	const splitEditorSlot = useRef<HTMLDivElement>(null);
	const editorContainer = useRef<HTMLDivElement | null>(null);
	const splitThinkingInputRef = useRef<HTMLDivElement>(null);
	const lease = useRef<ProblemEditorLease | null>(null);
	const owner = useRef(registration);
	const key = `${snapshot.problemId}:${pluginQuestionOccurrenceKey(occurrence)}`;
	const ownerKey = useRef(key);

	const [failed, setFailed] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [postureOverride, setPostureOverride] = useState<{ key: string; posture: "compact" | "workbench" } | null>(null);
	const [, render] = useReducer(value => value + 1, 0);
	const latch = useRef(false);
	const thinkingRevision = useRef(0);

	const unavailable = reconciliation === "ready" && (!available || (!registration && !rendererLoading) || failed);
	const declaredPosture = resolvePluginWorkspacePosture(registration?.renderer.workspacePosture, defaultPosture);
	const supportsWorkbench = declaredPosture !== "compact-only";
	const effectivePosture: "compact" | "workbench" = !supportsWorkbench
		? "compact"
		: postureOverride?.key === key
			? postureOverride.posture
			: declaredPosture;
	const wantsWorkbench = Boolean(expanded && !unavailable && supportsWorkbench && effectivePosture === "workbench");
	const splitActive = Boolean(wantsWorkbench && surfaceTarget);
	const hideCompactForWorkbench = splitActive;
	const current = useRef({ ...props, key, splitActive });
	current.current = { ...props, key, splitActive };
	const activeScopeEl = () => (current.current.splitActive ? (splitEditorSlot.current ?? editorContainer.current ?? root.current) : root.current);

	useIsoLayoutEffect(() => {
		if (!props.viewReader) return;
		const viewOwner = props.viewReader;
		const read = () => ({ available: current.current.available && !!current.current.registration && !failed });
		viewOwner.current = read;
		return () => { if (viewOwner.current === read) viewOwner.current = null; };
	});
	useIsoLayoutEffect(() => {
		props.viewReader?.changed?.();
	}, [props.viewReader, draft.submission, draft.thinking, failed, available, registration]);

	const sameLease = !!lease.current && !!registration && owner.current === registration && ownerKey.current === key;
	const mountRegistration =
		(reconciliation === "ready" && ready && available) || (sameLease && (reconciliation !== "ready" || available))
			? registration
			: undefined;

	// Synchronous pre-paint editor mount eliminates arrival CLS jank.
	// Falls back to compactEditorSlot if splitEditorSlot hasn't portaled yet so the editor never mounts blank.
	useIsoLayoutEffect(() => {
		setFailed(false);
		const targetSlot = (splitActive ? splitEditorSlot.current : null) ?? compactEditorSlot.current;
		if (!mountRegistration || !targetSlot) return;
		const container = targetSlot.ownerDocument.createElement("div");
		targetSlot.append(container);
		editorContainer.current = container;
		const generation = createProblemEditorLease({
			props: {
				...problemMountContext(snapshot, chatId, new AbortController().signal),
				submission: draft.submission,
				active: expanded && ready && reconciliation === "ready",
				onChange() {},
			},
			publish(value) {
				const now = current.current;
				if (now.key === key && now.registration === mountRegistration && now.available) draft.submission = value;
			},
			changed: render,
			failed: () => setFailed(true),
		});
		lease.current = generation;
		owner.current = mountRegistration;
		ownerKey.current = key;
		try {
			const result = mountRegistration.renderer.mountSubmissionEditor(container, generation.props);
			if (isThenable(result)) {
				result.then(
					handle => generation.adopt(handle),
					() => generation.fail(),
				);
			} else {
				generation.adopt(result);
			}
		} catch {
			generation.fail();
		}
		return () => {
			if (lease.current === generation) lease.current = null;
			if (editorContainer.current === container) editorContainer.current = null;
			generation.dispose();
			container.remove();
		};
	}, [key, chatId, mountRegistration]);

	// Re-parent the single live imperative editor node between compact desk and split workbench
	// without ever destroying CodeMirror's EditorView, undo stack, or cursor state.
	useIsoLayoutEffect(() => {
		const container = editorContainer.current;
		const slot = (splitActive ? splitEditorSlot.current : null) ?? compactEditorSlot.current;
		if (container && slot && container.parentElement !== slot) {
			slot.append(container);
		}
	}, [splitActive, expanded, surfaceTarget]);

	useIsoLayoutEffect(() => {
		if (lease.current && (owner.current !== registration || ownerKey.current !== key || !mountRegistration)) {
			lease.current.dispose();
			lease.current = null;
		}
		lease.current?.update(draft.submission, expanded && ready && reconciliation === "ready" && available && !failed);
	});

	const submit = useCallback(async (readThinking?: () => string, clearThinking?: (captured: string) => void) => {
		const before = current.current;
		const handle = lease.current;
		const valid = () => {
			const now = current.current;
			return (
				now.key === before.key &&
				lease.current === handle &&
				!!handle?.ready &&
				owner.current === now.registration &&
				ownerKey.current === now.key &&
				now.ready &&
				now.available &&
				now.reconciliation === "ready" &&
				now.expanded &&
				!now.compactionRunning &&
				!now.stoppingEvaluation &&
				!!now.registration &&
				!failed &&
				now.draft.submission.status === "ready" &&
				isInteractionScopeEligible(activeScopeEl(), controller)
			);
		};
		if (latch.current || before.preparing || before.stoppingEvaluation || !valid()) return;
		latch.current = true;
		setSubmitting(true);
		let captured = "";
		let revision = 0;
		const capture = (): Extract<ChatInput, { type: "plugin-problem-submission" }> => {
			const now = current.current;
			if (!valid() || now.draft.submission.status !== "ready") throw new Error("Problem is no longer ready");
			captured = readThinking ? readThinking() : now.draft.thinking;
			revision = thinkingRevision.current;
			return {
				type: "plugin-problem-submission",
				problemId: now.snapshot.problemId,
				occurrence: now.occurrence,
				submission: now.draft.submission.value,
				thinking: captured,
			};
		};
		const accepted = () => {
			if (current.current.key === before.key && thinkingRevision.current === revision && before.draft.thinking === captured) {
				if (clearThinking) clearThinking(captured);
				else {
					before.draft.thinking = "";
					render();
				}
			}
		};
		try {
			if (before.prepareSubmission) await before.prepareSubmission(capture, valid, accepted);
			else {
				await finishDictation();
				if (valid() && await before.send(capture())) accepted();
			}
		} catch {
			/* Invalid/cancelled preparation preserves every draft channel. */
		} finally {
			latch.current = false;
			setSubmitting(false);
		}
	}, [controller, failed]);

	const latestSubmit = useRef(submit);
	latestSubmit.current = submit;

	useEffect(
		() =>
			ownPluginQuestionKeys({
				eligible: () => {
					const now = current.current;
					return (
						now.ready &&
						now.reconciliation === "ready" &&
						now.expanded &&
						now.available &&
						!!lease.current?.mounted &&
						owner.current === now.registration &&
						ownerKey.current === now.key &&
						isInteractionScopeEligible(activeScopeEl(), controller)
					);
				},
				contains: target => target instanceof Node && !!editorContainer.current?.contains(target),
				key: keyName => lease.current?.key(keyName) ?? "pass",
				submit: () => { void latestSubmit.current(); },
				cycle() {
					const thinking = current.current.splitActive
						? splitThinkingInputRef.current
						: root.current?.querySelector<HTMLElement>('[data-testid="practice-thinking-field"] [data-file-path-input]');
					if (editorContainer.current?.contains(document.activeElement)) thinking?.focus();
					else lease.current?.focus();
				},
			}),
		[controller],
	);

	// Dictation target when Split Workbench is open (PracticeDock is hidden in split mode).
	useDictationTarget(
		useCallback(
			(t: string) => {
				draft.thinking = joinDictation(draft.thinking, t);
				thinkingRevision.current++;
				render();
			},
			[draft],
		),
		splitActive,
	);

	const scopedDictation =
		props.dictation && splitActive
			? scopeDictation(
					props.dictation,
					{
						id: "main:practice-workbench",
						append: (t) => {
							draft.thinking = joinDictation(draft.thinking, t);
							thinkingRevision.current++;
							render();
						},
					},
					{ fallbackClaimed: true },
				)
			: undefined;

	const canSubmit =
		ready &&
		reconciliation === "ready" &&
		available &&
		!!registration &&
		owner.current === registration &&
		ownerKey.current === key &&
		!failed &&
		!!lease.current?.ready &&
		draft.submission.status === "ready" &&
		!submitting &&
		!props.stoppingEvaluation &&
		!attachmentsBusy;

	const hasPendingCoachingMedia = hasReadyAttachments || Boolean(props.hasPendingInput);
	const hasDraft = draft.submission.status === "ready" || draft.thinking.trim().length > 0 || hasPendingCoachingMedia;
	const busyOrLocked = Boolean(props.compactionRunning || props.preparing || submitting || !ready || props.stoppingEvaluation);

	const sendSplitCoaching = (preset?: string) => {
		if (busyOrLocked || !props.onSendCoachingNote) return;
		if (preset !== undefined) {
			props.onSendCoachingNote(() => preset, () => {});
			return;
		}
		if (!draft.thinking.trim() && !hasPendingCoachingMedia) return;
		const rev = thinkingRevision.current;
		props.onSendCoachingNote(
			() => draft.thinking.trim(),
			(captured) => {
				if (thinkingRevision.current === rev && draft.thinking.trim() === captured) {
					draft.thinking = "";
					render();
				}
			},
		);
	};

	const handleSplitSubmit = () => {
		if (busyOrLocked || attachmentsBusy) return;
		if (!canSubmit && props.onSendCoachingNote) {
			sendSplitCoaching();
			return;
		}
		if (!canSubmit) return;
		void latestSubmit.current();
	};

	const { title, body: statement } = resolvePracticeProblemHeading(snapshot.input as { title?: unknown; statement?: unknown });

	const editorFallback =
		reconciliation === "syncing" || unavailable ? (
			<>
				{reconciliation === "syncing" ? <p role="status" className="text-sm text-[var(--dust)]">Preparing problem…</p> : null}
				{unavailable ? <p role="status" className="text-sm text-[var(--dust)]">Problem unavailable</p> : null}
			</>
		) : null;

	const splitFraming = `${snapshot.label} · I'll mark it when you hand it back.`;
	const splitPrompt = title ? (
		<>
			<Prompt framing={splitFraming}>
				<ClassroomText variant="inline">{title}</ClassroomText>
			</Prompt>
			<div className="lh-prose mt-4 border-t border-[var(--line)]/60 pt-4 text-[var(--chalk-soft)]">
				<ClassroomText className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
					{statement}
				</ClassroomText>
			</div>
		</>
	) : (
		<>
			<div className="lh-prose text-[var(--chalk)]">
				<ClassroomText className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
					{statement}
				</ClassroomText>
			</div>
			<p data-framing="" className="lh-aside m-0 mt-3">{splitFraming}</p>
		</>
	);

	return (
		<div ref={root} data-testid="plugin-problem-dock">
			<div className={hideCompactForWorkbench ? "invisible h-0 overflow-hidden" : undefined}>
				<PracticeDock
					problemCallId={occurrence.toolCallId}
					input={snapshot.input}
					expanded={expanded && !hideCompactForWorkbench}
					statementOnBoard={props.statementOnBoard}
					onExpand={props.onExpand}
					onTuck={props.onTuck}
					onExpandWorkbench={surfaceTarget && !unavailable && supportsWorkbench ? () => setPostureOverride({ key, posture: "workbench" }) : undefined}
					onDismiss={props.onDismiss}
					hasDraft={hasDraft}
					hasPendingInput={props.hasPendingInput}
					onSubmit={() => {}}
					preparing={props.preparing || submitting || !ready}
					stoppingEvaluation={props.stoppingEvaluation}
					compactionRunning={props.compactionRunning}
					onEscape={props.onEscape}
					drawSlot={props.drawSlot}
					attachmentSlot={props.attachmentSlot}
					dictation={hideCompactForWorkbench ? undefined : props.dictation}
					customInput={{
						thinking: draft.thinking,
						onThinkingChange(value) {
							draft.thinking = value;
							thinkingRevision.current++;
							render();
						},
						ready: canSubmit,
						editor: (
							<div className="px-4 py-2">
								{unavailable ? <p role="status" className="text-sm text-[var(--dust)]">Problem unavailable</p> : null}
								<div className={unavailable || failed ? "hidden" : "relative min-h-[clamp(11rem,26dvh,16rem)]"}>
									{reconciliation === "syncing" && !lease.current?.mounted ? (
										<p role="status" className="pointer-events-none absolute inset-x-0 top-0 py-1 text-sm text-[var(--dust)]">
											Preparing problem…
										</p>
									) : null}
									<div ref={compactEditorSlot} hidden={unavailable || failed} className="min-w-0" />
								</div>
							</div>
						),
						prepare: (captureThinking, clearThinking) => { void latestSubmit.current(captureThinking, clearThinking); },
						onSendCoachingNote: props.onSendCoachingNote,
					}}
				/>
			</div>

			<PluginWorkbench.Root
				open={splitActive}
				surfaceTarget={surfaceTarget}
				title={snapshot.label}
				framing={snapshot.label}
				hasDraft={hasDraft}
				onBackToBoard={() => props.onTuck?.()}
				onCompact={() => setPostureOverride({ key, posture: "compact" })}
			>
				<PluginWorkbench.PromptPane>{splitPrompt}</PluginWorkbench.PromptPane>
				<PluginWorkbench.CodePane
					editorSlotRef={splitEditorSlot}
					editorFallback={editorFallback}
					editorHidden={unavailable || failed}
				>
					<PluginWorkbench.Footer>
						<PluginProblemWorkbenchFooter
							thinkingInputRef={splitThinkingInputRef}
							thinkingValue={draft.thinking}
							onThinkingChange={(value) => {
								scopedDictation?.clearOutcome?.();
								draft.thinking = value;
								thinkingRevision.current++;
								render();
							}}
							dictation={scopedDictation}
							canUseDraft={canUseDraft}
							attachmentsBusy={attachmentsBusy}
							hasReadyAttachments={hasPendingCoachingMedia}
							onAttachFiles={canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined}
							onAttachFolder={canUseDraft ? (folderPath) => attachmentDraft!.actions.ingestFolderPath(folderPath) : undefined}
							onPasteFiles={canUseDraft ? (files) => attachmentDraft!.actions.ingestFiles(files) : undefined}
							drawSlot={props.drawSlot}
							attachmentSlot={props.attachmentSlot}
							controller={controller}
							onEscape={props.onEscape}
							busyOrLocked={busyOrLocked}
							canSubmit={canSubmit}
							hasCoachingNoteHandler={Boolean(props.onSendCoachingNote)}
							stoppingEvaluation={props.stoppingEvaluation}
							compactionRunning={props.compactionRunning}
							onSendPreset={(preset) => sendSplitCoaching(preset)}
							onSubmit={handleSplitSubmit}
							onDismiss={props.onDismiss}
						/>
					</PluginWorkbench.Footer>
				</PluginWorkbench.CodePane>
			</PluginWorkbench.Root>
		</div>
	);
}
