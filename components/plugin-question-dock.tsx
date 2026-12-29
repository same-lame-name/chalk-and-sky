"use client";

import { VOICE } from "@/components/teacher-voice";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronDownIcon, Maximize2Icon, SkipForwardIcon } from "lucide-react";
import type { ChatInput, PluginPendingAttachment, PluginSurfaceTarget, PluginWorkspacePosture } from "@/src/core";
import { pluginQuestionOccurrenceKey, resolvePluginWorkspacePosture, type PluginQuestionSnapshot } from "@/src/core";
import type { PluginQuestionDraft } from "./session-core";
import type { QuestionRendererRegistration } from "./plugin-manager";
import { usePlugins } from "./plugins";
import { QuestionDockBar } from "./question-dock";
import { AttachFilesButton } from "./attach-files-button";
import { AttachmentTray } from "./attachment-tray";
import { useOptionalAttachmentDraft } from "./platform/attachment-draft-context";
import { DictationMicButton, finishDictation, joinDictation, scopeDictation, usePluginQuestionDictationTarget, type Dictation } from "./dictation";
import { useOptionalInteractionLayers, type InteractionLayersController } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { useEnterSubmits } from "./enter-submits";
import { ownPluginQuestionKeys, composingQuestionKey, pluginQuestionKeySuppressed } from "./plugin-question-keys";
import { createQuestionEditorLease, type QuestionEditorLease } from "./plugin-question-editor";
import { PluginQuestionPresentation, questionMountContext } from "./plugin-question-slots";
import type { PreparePluginQuestionSubmission } from "./plugin-submission-adapters";
import { QuestionNoteInput } from "./room/question-note-input";
import { PluginWorkbench } from "./room/plugin-workbench-surface";
import { Button } from "./ui/button";
import { Hint } from "./ui/hint";
import { Kbd } from "./ui/kbd";
import { StableLabel } from "./ui/stable-label";

const keyOf = (snapshot: PluginQuestionSnapshot) => pluginQuestionOccurrenceKey(snapshot.occurrence);
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
	return value !== null && (typeof value === "object" || typeof value === "function") && typeof (value as { then?: unknown }).then === "function";
}

interface PluginQuestionFooterProps {
	layout: "compact" | "workbench";
	showThinking: boolean;
	thinkingRef: RefObject<HTMLDivElement | null>;
	thinkingValue: string;
	onThinkingChange: (value: string) => void;
	onPasteFiles?: (files: File[]) => void;
	dictation?: Dictation;
	noteTools: ReactNode;
	pluginAttachments: readonly PluginPendingAttachment[];
	unavailable: boolean;
	ready: boolean;
	submitting: boolean;
	stoppingEvaluation: boolean;
	canSubmit: boolean;
	controller: InteractionLayersController | null;
	onSubmit: () => void;
	onDismissUnavailable: () => void;
	onSkip?: () => void;
}

/** Explicit top-level footer for PluginQuestionDock (shared cleanly by Compact Desk and Split Workbench). */
function PluginQuestionFooter({
	layout,
	showThinking,
	thinkingRef,
	thinkingValue,
	onThinkingChange,
	onPasteFiles,
	dictation,
	noteTools,
	pluginAttachments,
	unavailable,
	ready,
	submitting,
	stoppingEvaluation,
	canSubmit,
	controller,
	onSubmit,
	onDismissUnavailable,
	onSkip,
}: PluginQuestionFooterProps) {
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				onSubmit();
			}}
			className={layout === "compact" ? "space-y-2.5 px-5 pb-4 pt-2 sm:px-6 sm:pb-4" : "space-y-2.5 px-4 py-3"}
		>
			{showThinking ? (
				<QuestionNoteInput
					testId="thinking-field"
					inputRef={thinkingRef}
					value={thinkingValue}
					placeholder={VOICE.placeholders.questionNote}
					dictation={dictation}
					trailingTools={noteTools}
					onPasteFiles={onPasteFiles}
					onValueChange={onThinkingChange}
					onKeyDown={(event) => {
						if (composingQuestionKey(event) || pluginQuestionKeySuppressed(event)) return;
						if (!isInteractionScopeEligible(event.currentTarget, controller)) return;
						if (event.key === "Enter" && !event.altKey && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							onSubmit();
						}
					}}
				/>
			) : null}
			{showThinking ? (
				<AttachmentTray pluginAttachments={pluginAttachments} returnFocusRef={thinkingRef} />
			) : null}
			<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
				<div className="flex items-center gap-2">
					{unavailable ? (
						<Button
							type="button"
							variant="quiet"
							size="board"
							disabled={!ready || submitting}
							onClick={onDismissUnavailable}
						>
							Dismiss question
						</Button>
					) : onSkip ? (
						<Button
							type="button"
							variant="quiet"
							size="board"
							data-testid="question-dismiss-button"
							disabled={!ready || submitting || stoppingEvaluation}
							onClick={onSkip}
							className="whitespace-nowrap border-[var(--line)]/80 font-medium text-[var(--dust)] hover:border-[var(--line-strong)] hover:bg-[color-mix(in_oklab,var(--chalk)_5%,transparent)] hover:text-[var(--chalk)] max-sm:px-3 max-sm:text-xs"
						>
							<SkipForwardIcon aria-hidden="true" className="size-4 text-[var(--dust)]" />
							<span>Skip</span>
						</Button>
					) : null}
					{stoppingEvaluation ? (
						<span role="status" className="text-xs text-[var(--dust)]">
							Stopping…
						</span>
					) : null}
				</div>
				<Button type="submit" disabled={!canSubmit} variant="ink" size="board" className="ml-auto whitespace-nowrap">
					<StableLabel
						active={stoppingEvaluation ? "stopping" : "submit"}
						labels={{
							submit: (
								<>
									{VOICE.question.handBack}
									{canSubmit && <Kbd className="max-sm:hidden">Ctrl+Enter</Kbd>}
								</>
							),
							stopping: "Stopping…",
						}}
					/>
				</Button>
			</div>
		</form>
	);
}

interface PluginQuestionDockProps {
	viewReader?: import("./session-view-readers").ViewReaderRef<{ available: boolean }>;
	surfaceTarget?: PluginSurfaceTarget;
	/** Optional fallback posture when the registered plugin renderer omits `workspacePosture`. Defaults to `"compact"`. */
	defaultPosture?: PluginWorkspacePosture;
	snapshot: PluginQuestionSnapshot;
	chatId: string;
	draft: PluginQuestionDraft;
	expanded: boolean;
	reveal: boolean;
	onExpand(): void;
	onTuck?(): void;
	onDismiss?(): void;
	citationAdded?: boolean;
	tuckedActionLabel?: string;
	drawSlot?: ReactNode;
	pluginAttachments?: readonly PluginPendingAttachment[];
	dictation?: Dictation;
	stoppingEvaluation?: boolean;
	prepareSubmission?: PreparePluginQuestionSubmission;
	ready: boolean;
	reconciliation: "ready" | "syncing" | "failed";
	available: boolean;
	readingRef: RefObject<HTMLDivElement | null>;
	onMicAvailable(available: boolean): void;
	send(input: ChatInput): Promise<boolean>;
	dismiss(): Promise<void>;
}

export function PluginQuestionDock(props: PluginQuestionDockProps) {
	const { snapshot: plugins } = usePlugins();
	const registration = plugins.questionRenderers?.find(
		(entry) =>
			entry.pluginId === props.snapshot.pluginId &&
			entry.renderer.id === props.snapshot.typeId &&
			entry.renderer.supportedContractVersions.includes(props.snapshot.contractVersion),
	);
	const rendererLoading = Boolean(
		!registration &&
		(plugins.loading || plugins.plugins.some((p) => p.info.id === props.snapshot.pluginId && p.phase === "loading")),
	);
	return <PluginQuestionDockContent {...props} registration={registration} rendererLoading={rendererLoading} />;
}

/** Host-only component seam for deterministic DOM/capture fixtures, not SDK. */
export function PluginQuestionDockContent({
	viewReader,
	surfaceTarget,
	defaultPosture = "compact",
	snapshot,
	chatId,
	draft,
	expanded,
	reveal,
	onExpand,
	onTuck,
	onDismiss,
	citationAdded = false,
	tuckedActionLabel,
	drawSlot,
	pluginAttachments = [],
	dictation,
	stoppingEvaluation = false,
	ready,
	reconciliation,
	available,
	readingRef,
	onMicAvailable,
	send,
	dismiss,
	registration,
	rendererLoading = false,
	prepareSubmission,
}: PluginQuestionDockProps & { registration?: QuestionRendererRegistration; rendererLoading?: boolean }) {
	const controller = useOptionalInteractionLayers();
	const attachmentDraft = useOptionalAttachmentDraft();
	const canUseAttachments = Boolean(
		snapshot.showThinking && attachmentDraft && attachmentDraft.meta.enabled && !attachmentDraft.meta.dropDisabled,
	);
	const attachmentsBusy = canUseAttachments ? attachmentDraft!.state.busy : false;
	const root = useRef<HTMLDivElement>(null);
	const compactEditorSlot = useRef<HTMLDivElement>(null);
	const splitEditorSlot = useRef<HTMLDivElement>(null);
	const editorContainer = useRef<HTMLDivElement | null>(null);
	const thinking = useRef<HTMLDivElement>(null);
	const lease = useRef<QuestionEditorLease | null>(null);
	const leaseRegistration = useRef(registration);
	const leaseKey = useRef(keyOf(snapshot));
	const [failed, setFailed] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [postureOverride, setPostureOverride] = useState<{ key: string; posture: "compact" | "workbench" } | null>(null);
	const [, render] = useReducer((n) => n + 1, 0);
	const latch = useRef(false);

	const key = pluginQuestionOccurrenceKey(snapshot.occurrence);
	const canonicalReady = reconciliation === "ready";
	const unavailable = canonicalReady && (!available || (!registration && !rendererLoading) || failed);
	const declaredPosture = resolvePluginWorkspacePosture(registration?.renderer.workspacePosture, defaultPosture);
	const supportsWorkbench = declaredPosture !== "compact-only";
	const effectivePosture: "compact" | "workbench" = !supportsWorkbench
		? "compact"
		: postureOverride?.key === key
			? postureOverride.posture
			: declaredPosture;
	const splitActive = Boolean(expanded && !reveal && !unavailable && supportsWorkbench && effectivePosture === "workbench" && surfaceTarget);
	const current = useRef({ snapshot, draft, expanded, reveal, ready, reconciliation, available, registration, failed, stoppingEvaluation, splitActive });
	current.current = { snapshot, draft, expanded, reveal, ready, reconciliation, available, registration, failed, stoppingEvaluation, splitActive };
	const activeScopeEl = () => (current.current.splitActive ? (splitEditorSlot.current ?? editorContainer.current ?? root.current) : root.current);

	useIsoLayoutEffect(() => {
		if (!viewReader) return;
		const read = () => {
			const now = current.current;
			return { available: now.available && !!now.registration && !now.failed };
		};
		viewReader.current = read;
		return () => {
			if (viewReader.current === read) viewReader.current = null;
		};
	}, [viewReader]);
	useIsoLayoutEffect(() => {
		viewReader?.changed?.();
	}, [viewReader, draft.answer, draft.thinking, draft.readingThinking, failed, available, registration]);

	const sameLease = !!lease.current && !!registration && leaseRegistration.current === registration && leaseKey.current === key;
	const mountRegistration =
		!reveal && ((canonicalReady && ready && available) || (sameLease && (!canonicalReady || available))) ? registration : undefined;

	// Synchronous pre-paint editor mount eliminates arrival CLS jank when the editor appears.
	// Falls back to compactEditorSlot if splitEditorSlot hasn't portaled yet so the editor never mounts blank.
	useIsoLayoutEffect(() => {
		setFailed(false);
		const targetSlot = (splitActive ? splitEditorSlot.current : null) ?? compactEditorSlot.current;
		if (!mountRegistration || !targetSlot) return;
		const container = targetSlot.ownerDocument.createElement("div");
		targetSlot.append(container);
		editorContainer.current = container;
		const generation = createQuestionEditorLease({
			props: {
				...questionMountContext(snapshot, chatId, new AbortController().signal),
				answer: draft.answer,
				active: expanded && canonicalReady && ready && !reveal,
				onChange() {},
			},
			publish: (answer) => {
				const now = current.current;
				if (now.registration === registration && keyOf(now.snapshot) === key && now.available) draft.answer = answer;
			},
			changed: render,
			failed: () => setFailed(true),
		});
		lease.current = generation;
		leaseRegistration.current = registration;
		leaseKey.current = key;
		try {
			const result = mountRegistration.renderer.mountAnswerEditor(container, generation.props);
			if (isThenable(result)) {
				result.then(
					(handle) => generation.adopt(handle),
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
		if (lease.current && (leaseRegistration.current !== registration || leaseKey.current !== key || !mountRegistration)) {
			lease.current.dispose();
			lease.current = null;
		}
		lease.current?.update(draft.answer, expanded && canonicalReady && ready && !reveal && !failed);
	});

	const submit = useCallback(async () => {
		const before = current.current;
		const handle = lease.current;
		if (
			latch.current ||
			before.stoppingEvaluation ||
			before.reconciliation !== "ready" ||
			!before.ready ||
			!before.expanded ||
			before.reveal ||
			!before.available ||
			!before.registration ||
			leaseRegistration.current !== before.registration ||
			leaseKey.current !== keyOf(before.snapshot) ||
			before.failed ||
			!handle?.ready ||
			!isInteractionScopeEligible(activeScopeEl(), controller)
		) {
			return;
		}
		latch.current = true;
		setSubmitting(true);
		try {
			const valid = () => {
				const now = current.current;
				return (
					lease.current === handle &&
					handle.ready &&
					!now.stoppingEvaluation &&
					keyOf(now.snapshot) === keyOf(before.snapshot) &&
					now.snapshot.questionId === before.snapshot.questionId &&
					now.reconciliation === "ready" &&
					now.ready &&
					now.expanded &&
					!now.reveal &&
					now.available &&
					!!now.registration &&
					leaseRegistration.current === now.registration &&
					leaseKey.current === keyOf(now.snapshot) &&
					!now.failed &&
					isInteractionScopeEligible(activeScopeEl(), controller) &&
					now.draft.answer.status === "ready"
				);
			};
			const capture = (): Extract<ChatInput, { type: "plugin-question-answer" }> => {
				const now = current.current;
				if (!valid() || now.draft.answer.status !== "ready") throw new Error("Question is no longer ready");
				return {
					type: "plugin-question-answer",
					questionId: now.snapshot.questionId,
					occurrence: now.snapshot.occurrence,
					answer: now.draft.answer.value,
					...(now.snapshot.showThinking && now.draft.thinking.trim() ? { thinking: now.draft.thinking } : {}),
					...(now.snapshot.variant === "teach" &&
					now.snapshot.input.type === "check" &&
					now.draft.readingThinking.trim()
						? { readingThinking: now.draft.readingThinking }
						: {}),
				};
			};
			if (prepareSubmission) await prepareSubmission(capture, valid);
			else {
				await finishDictation();
				if (valid()) await send(capture());
			}
		} catch {
			/* Failed transcript delivery must never submit a stale answer. */
		} finally {
			latch.current = false;
			setSubmitting(false);
		}
	}, [controller, send, prepareSubmission]);

	const latestSubmit = useRef(submit);
	latestSubmit.current = submit;
	useEnterSubmits(() => {
		void latestSubmit.current();
	}, splitActive ? splitEditorSlot : root);

	useEffect(
		() =>
			ownPluginQuestionKeys({
				eligible: (keyName) =>
					current.current.expanded &&
					!current.current.reveal &&
					current.current.reconciliation === "ready" &&
					current.current.ready &&
					isInteractionScopeEligible(activeScopeEl(), controller) &&
					(keyName !== "Escape" ||
						(current.current.available &&
							!current.current.failed &&
							!!current.current.registration &&
							leaseRegistration.current === current.current.registration &&
							leaseKey.current === keyOf(current.current.snapshot) &&
							!!lease.current?.mounted &&
							isInteractionScopeEligible(editorContainer.current, controller))),
				contains: (target) => target instanceof Node && !!editorContainer.current?.contains(target),
				key: (keyName) =>
					current.current.registration &&
					leaseRegistration.current === current.current.registration &&
					leaseKey.current === keyOf(current.current.snapshot)
						? (lease.current?.key(keyName) ?? "pass")
						: "pass",
				submit: () => {
					void latestSubmit.current();
				},
				cycle: (keyName) => {
					const active = document.activeElement;
					const hasReading = current.current.snapshot.variant === "teach" && current.current.snapshot.input.type === "check";
					const chain = [
						...(hasReading && readingRef.current
							? [{ contains: () => readingRef.current === active || !!readingRef.current?.contains(active), focus: () => readingRef.current?.focus() }]
							: []),
						...(current.current.registration &&
						leaseRegistration.current === current.current.registration &&
						leaseKey.current === keyOf(current.current.snapshot) &&
						lease.current?.mounted
							? [{ contains: () => !!editorContainer.current?.contains(active), focus: () => lease.current?.focus() }]
							: []),
						...(current.current.snapshot.showThinking && thinking.current
							? [{ contains: () => thinking.current === active || !!thinking.current?.contains(active), focus: () => thinking.current?.focus() }]
							: []),
					];
					if (!chain.length) return;
					if (keyName === "Escape" && chain.length === 1) {
						if (active instanceof HTMLElement) active.blur();
						return;
					}
					const index = chain.findIndex((field) => field.contains());
					chain[(index + 1) % chain.length]!.focus();
				},
			}),
		[controller, readingRef],
	);

	const speechLease = snapshot.showThinking ? null : lease.current;
	const append = useCallback(
		async (text: string) => {
			const now = current.current;
			if (now.reveal || keyOf(now.snapshot) !== key) return;
			if (snapshot.showThinking) {
				draft.thinking = joinDictation(draft.thinking, text);
				render();
			} else if (!failed && speechLease === lease.current && now.registration && leaseRegistration.current === now.registration && now.available) {
				await speechLease?.append(text);
			}
		},
		[key, snapshot.showThinking, speechLease, reveal, failed, draft],
	);
	usePluginQuestionDictationTarget(append, !reveal);
	const micAvailable =
		reveal ||
		snapshot.showThinking ||
		(!!registration && leaseRegistration.current === registration && !!lease.current?.speech && available && !failed);
	useEffect(() => {
		onMicAvailable(micAvailable);
		return () => onMicAvailable(false);
	}, [micAvailable, onMicAvailable]);

	const scopedDictation =
		dictation && snapshot.showThinking && !reveal
			? scopeDictation(
					dictation,
					{
						id: "main:plugin-question",
						append: (t) => {
							draft.thinking = joinDictation(draft.thinking, t);
							render();
						},
					},
					{ fallbackClaimed: true },
				)
			: undefined;

	const canSubmit =
		canonicalReady &&
		ready &&
		available &&
		!!registration &&
		leaseRegistration.current === registration &&
		leaseKey.current === key &&
		!failed &&
		!!lease.current?.ready &&
		draft.answer.status === "ready" &&
		!submitting &&
		!stoppingEvaluation &&
		!attachmentsBusy;
	const hasDraft =
		draft.answer.status === "ready" ||
		draft.thinking.trim().length > 0 ||
		Boolean(canUseAttachments && attachmentDraft!.state.hasReadyItems);

	const noteTools = (
		<>
			{scopedDictation ? (
				<DictationMicButton dictation={scopedDictation} size="sm" testId="plugin-question-mic" />
			) : null}
			{canUseAttachments ? (
				<AttachFilesButton
					size="sm"
					mode="chat"
					onAttachFiles={(files) => attachmentDraft!.actions.ingestFiles(files)}
					onAttachFolder={(folderPath) => attachmentDraft!.actions.ingestFolderPath(folderPath)}
					disabled={attachmentsBusy}
				/>
			) : null}
			{drawSlot}
		</>
	);

	const framingLabel = snapshot.input.type === "predict" ? VOICE.framing.predict : snapshot.label;

	const handleDismissUnavailable = () => {
		if (latch.current) return;
		latch.current = true;
		void finishDictation()
			.then(dismiss)
			.catch(() => {})
			.finally(() => {
				latch.current = false;
			});
	};

	const footerSharedProps = {
		showThinking: Boolean(snapshot.showThinking),
		thinkingRef: thinking,
		thinkingValue: draft.thinking,
		onThinkingChange: (value: string) => {
			scopedDictation?.clearOutcome?.();
			draft.thinking = value;
			render();
		},
		onPasteFiles: canUseAttachments ? (files: File[]) => attachmentDraft!.actions.ingestFiles(files) : undefined,
		dictation: scopedDictation,
		noteTools,
		pluginAttachments,
		unavailable,
		ready,
		submitting,
		stoppingEvaluation,
		canSubmit,
		controller,
		onSubmit: () => { void submit(); },
		onDismissUnavailable: handleDismissUnavailable,
		onSkip: onDismiss,
	};

	const editorFallback =
		reconciliation === "syncing" || unavailable ? (
			<>
				{reconciliation === "syncing" ? <p role="status" className="text-sm text-[var(--dust)]">Preparing question…</p> : null}
				{unavailable ? <p role="status" className="text-sm text-[var(--dust)]">Question unavailable</p> : null}
			</>
		) : null;

	const promptNode = (
		<PluginQuestionPresentation
			snapshot={snapshot}
			chatId={chatId}
			registration={mountRegistration}
			failed={() => {
				setFailed(true);
				lease.current?.dispose();
			}}
		/>
	);

	return (
		<div ref={root} data-testid="plugin-question-dock">
			{!expanded ? (
				<QuestionDockBar
					toolName="explain"
					question={snapshot.input.question}
					toolLabel={snapshot.label}
					variant={reveal ? "reveal" : "collapsed"}
					hasDraft={hasDraft}
					citationAdded={citationAdded}
					actionLabel={tuckedActionLabel}
					onExpand={() => {
						void finishDictation().then(onExpand);
					}}
				/>
			) : null}
			<div className={expanded && !splitActive ? "rounded-[14px] bg-[var(--board-raised)] text-[var(--chalk)]" : "invisible h-0 overflow-hidden"}>
				<div className="space-y-3 px-5 pb-3 pt-5 sm:px-6 sm:pt-5">
					<div className="flex items-start justify-between gap-2">
						<div className="text-base text-[var(--dust)]">
							{framingLabel}
						</div>
						<div className="flex shrink-0 items-center gap-1.5">
							{surfaceTarget && !unavailable && supportsWorkbench ? (
								<Hint label="Open full-pane split workspace" side="bottom">
									<button
										type="button"
										data-testid="dock-expand-workbench"
										aria-label="Open split workspace"
										onClick={() => setPostureOverride({ key, posture: "workbench" })}
										className="-mt-0.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
									>
										<Maximize2Icon aria-hidden="true" className="size-3" />
										<span className="hidden sm:inline">Expand</span>
									</button>
								</Hint>
							) : null}
							{onTuck ? (
								<Hint label="Tuck to read the board above" binding="escape" side="bottom">
									<button
										type="button"
										data-testid="dock-tuck-button"
										aria-label="Peek at board"
										onClick={onTuck}
										className="-mr-1 -mt-0.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--board)]/70 px-2.5 font-ui text-xs text-[var(--dust)] transition-colors hover:border-[var(--line-strong)] hover:text-[var(--chalk)]"
									>
										<span className="hidden sm:inline">Peek at board</span>
										<ChevronDownIcon aria-hidden="true" className="size-3.5" />
									</button>
								</Hint>
							) : null}
						</div>
					</div>
					{!splitActive ? promptNode : null}
					{unavailable ? <p role="status" className="text-sm text-[var(--dust)]">Question unavailable</p> : null}
					<div className={unavailable || failed ? "hidden" : "relative min-h-[clamp(11rem,26dvh,16rem)]"}>
						{reconciliation === "syncing" && !lease.current?.mounted ? (
							<p role="status" className="pointer-events-none absolute inset-x-0 top-0 py-1 text-sm text-[var(--dust)]">
								Preparing question…
							</p>
						) : null}
						<div ref={compactEditorSlot} className="min-w-0" />
					</div>
				</div>
				{/* Plugin DOM is intentionally outside the footer's native form. */}
				{!splitActive ? <PluginQuestionFooter layout="compact" {...footerSharedProps} /> : null}
			</div>

			<PluginWorkbench.Root
				open={splitActive}
				surfaceTarget={surfaceTarget}
				title={snapshot.label}
				framing={framingLabel}
				hasDraft={hasDraft}
				onBackToBoard={() => onTuck?.()}
				onCompact={() => setPostureOverride({ key, posture: "compact" })}
			>
				<PluginWorkbench.PromptPane>{promptNode}</PluginWorkbench.PromptPane>
				<PluginWorkbench.CodePane
					editorSlotRef={splitEditorSlot}
					editorFallback={editorFallback}
					editorHidden={unavailable || failed}
				>
					<PluginWorkbench.Footer>
						<PluginQuestionFooter layout="workbench" {...footerSharedProps} />
					</PluginWorkbench.Footer>
				</PluginWorkbench.CodePane>
			</PluginWorkbench.Root>
		</div>
	);
}
