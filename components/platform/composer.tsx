"use client";

import {
	createContext,
	use,
	useMemo,
	useRef,
	type ReactNode,
	type RefObject,
} from "react";
import { PencilLineIcon } from "lucide-react";
import { type AttachmentSurfaceMode } from "@/src/core";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import { PathInput } from "@/components/path-input";
import { AttachFilesButton } from "@/components/attach-files-button";
import { StudentSendButton } from "@/components/ui/student-send-button";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";

export {
	ChatSessionComposer,
	HomeComposer,
	SideChatComposer,
	SkyComposer,
} from "@/components/platform/composer-variants";

/** Shared outer shell classes for the rounded classroom composer container. */
export const COMPOSER_SHELL =
	"overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--board-deep)] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--chalk)_7%,transparent),0_18px_40px_-20px_rgb(0_0_0/0.65)] transition-colors focus-within:border-[var(--line-strong)]";

/**
 * What one Enter press does, in precedence order: stop a busy stream,
 * otherwise send the message, otherwise — practice sessions only — fire
 * the next-problem signal while the between-problems pause is live.
 */
export function enterAction(state: {
	busy: boolean;
	canSend: boolean;
	nextProblem?: boolean;
}): "stop" | "send" | "next" | "none" {
	if (state.busy) return state.canSend ? "send" : "stop";
	if (state.canSend) return "send";
	if (state.nextProblem) return "next";
	return "none";
}

// ─── Generic Compound Composer Context ({ state, actions, meta }) ────────────

export interface ComposerState {
	readonly value: string;
	readonly busy: boolean;
	readonly submitting: boolean;
	readonly canSend: boolean;
	readonly nextProblem: boolean;
	readonly attachmentsBusy: boolean;
}

export interface ComposerActions {
	readonly onChange: (value: string) => void;
	readonly onSend: () => void;
	readonly onStop: () => void;
	readonly onNext?: () => void;
	readonly onEscape?: () => void;
	readonly onInputFocus?: () => void;
	readonly onAttachFiles?: (files: FileList) => void;
	readonly onAttachFolder?: (folderPath: string) => void;
	readonly onAttachFolderFiles?: (files: FileList) => void;
	readonly onPasteFiles?: (files: File[]) => void;
}

export interface ComposerMeta {
	readonly editorRef: RefObject<HTMLDivElement | null>;
	readonly placeholder: string;
	readonly autoFocus?: boolean;
	readonly submitAriaLabel: string;
	readonly inputAriaLabel?: string;
	readonly defaultDropTarget: boolean;
	readonly fileInsertion: boolean;
	readonly singleLine: boolean;
	readonly attachmentMode: AttachmentSurfaceMode;
	readonly attachmentDisabledReason?: string;
	readonly attachButtonTestId?: string;
	readonly hasLeadingChrome: boolean;
}

export interface ComposerContextValue {
	readonly state: ComposerState;
	readonly actions: ComposerActions;
	readonly meta: ComposerMeta;
}

export const ComposerContext = createContext<ComposerContextValue | null>(null);

function useComposerContext(): ComposerContextValue {
	const value = use(ComposerContext);
	if (!value) {
		throw new Error("Composer compound subcomponents must render inside <ComposerPrimitives.Provider>.");
	}
	return value;
}

function ComposerProvider({
	state,
	actions,
	meta,
	children,
}: ComposerContextValue & { children: ReactNode }) {
	const value = useMemo<ComposerContextValue>(
		() => ({ state, actions, meta }),
		[state, actions, meta],
	);
	return <ComposerContext value={value}>{children}</ComposerContext>;
}

function ComposerTray({ children }: { children?: ReactNode }) {
	if (!children) return null;
	return <>{children}</>;
}

function ComposerFrame({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	const { state, actions, meta } = useComposerContext();
	const runSubmit = () => {
		const action = enterAction({
			busy: state.busy,
			canSend: state.canSend,
			nextProblem: state.nextProblem,
		});
		if (action === "stop") actions.onStop();
		else if (action === "send") actions.onSend();
		else if (action === "next") actions.onNext?.();
	};
	return (
		<form
			data-testid="composer"
			className={cn(
				"flex items-end gap-1.5 p-1.5",
				meta.hasLeadingChrome && "flex-wrap sm:flex-nowrap",
				className,
			)}
			onSubmit={(e) => {
				e.preventDefault();
				runSubmit();
			}}
		>
			{children}
		</form>
	);
}

/** P3 chalk-holder status indicator: quiet inline cue showing whether the learner or teacher currently holds the chalk (non-interactive). */
function ComposerHolder({ className }: { className?: string }) {
	const { state } = useComposerContext();
	return (
		<span
			data-testid="chalk-holder"
			data-holder={state.busy ? "teacher" : "learner"}
			className={cn(
				"ml-1 inline-flex h-8 shrink-0 select-none items-center gap-1.5 px-1.5 font-ui text-xs font-medium whitespace-nowrap",
				state.busy ? "text-[var(--dust)]" : "text-[var(--chalk-soft)]",
				className,
			)}
		>
			<PencilLineIcon aria-hidden className={cn("size-3.5 shrink-0", state.busy ? "text-[var(--dust)]" : "text-[var(--ink)]")} />
			{state.busy ? VOICE.ledge.teacherWriting : VOICE.ledge.learnerHolds}
		</span>
	);
}

function ComposerInput({ className }: { className?: string }) {
	const { state, actions, meta } = useComposerContext();
	const controller = useOptionalInteractionLayers();
	const runEnter = () => {
		const action = enterAction({
			busy: state.busy,
			canSend: state.canSend,
			nextProblem: state.nextProblem,
		});
		if (action === "stop") actions.onStop();
		else if (action === "send") actions.onSend();
		else if (action === "next") actions.onNext?.();
	};
	return (
		<PathInput
			ref={meta.editorRef}
			value={state.value}
			onValueChange={actions.onChange}
			defaultDropTarget={meta.defaultDropTarget}
			fileInsertion={meta.fileInsertion}
			singleLine={meta.singleLine}
			onFocus={actions.onInputFocus}
			onPasteFiles={actions.onPasteFiles}
			onKeyDown={(e) => {
				if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
				if (e.key === "Escape" && actions.onEscape) {
					controller?.claimEscape(e);
					e.preventDefault();
					e.stopPropagation();
					actions.onEscape();
					return;
				}
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
					e.preventDefault();
					runEnter();
				}
			}}
			placeholder={meta.placeholder}
			autoFocus={meta.autoFocus}
			aria-label={meta.inputAriaLabel}
			className={cn(
				"field-sizing-content lh-student-input max-h-48 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2 outline-none placeholder:text-[var(--dust-faint)]",
				meta.hasLeadingChrome && "max-sm:order-first max-sm:basis-full",
				className,
			)}
		/>
	);
}

function ComposerInstruments({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	const { meta } = useComposerContext();
	return (
		<div className={cn("flex shrink-0 items-end gap-1.5", meta.hasLeadingChrome && "max-sm:ml-auto", className)}>
			{children}
		</div>
	);
}

function ComposerAttach() {
	const { state, actions, meta } = useComposerContext();
	return (
		<AttachFilesButton
			editorRef={meta.editorRef}
			onAttachFiles={actions.onAttachFiles}
			onAttachFolder={actions.onAttachFolder}
			onAttachFolderFiles={actions.onAttachFolderFiles}
			mode={meta.attachmentMode}
			disabled={state.attachmentsBusy}
			disabledReason={meta.attachmentDisabledReason}
			buttonTestId={meta.attachButtonTestId}
		/>
	);
}

function ComposerSubmit() {
	const { state, meta } = useComposerContext();
	return (
		<StudentSendButton
			type="submit"
			size="md"
			busy={state.busy}
			submitting={state.submitting}
			canSend={state.canSend && !state.attachmentsBusy}
			sendAriaLabel={meta.submitAriaLabel}
			stopAriaLabel="Stop"
		/>
	);
}

/** Compound primitives for building self-documenting composer variants. */
export const ComposerPrimitives = {
	Context: ComposerContext,
	Provider: ComposerProvider,
	Tray: ComposerTray,
	Frame: ComposerFrame,
	Holder: ComposerHolder,
	Input: ComposerInput,
	Instruments: ComposerInstruments,
	Attach: ComposerAttach,
	Submit: ComposerSubmit,
};

export interface ComposerProps {
	busy: boolean;
	submitting?: boolean;
	value: string;
	onChange: (v: string) => void;
	onSend: () => void;
	onStop: () => void;
	canSend: boolean;
	autoFocus?: boolean;
	inputRef?: RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
	leadingSlot?: ReactNode;
	inputLeadingSlot?: ReactNode;
	inputTrailingSlot?: ReactNode;
	showHolder?: boolean;
	drawSlot?: ReactNode;
	dictationSlot?: ReactNode;
	attachmentSlot?: ReactNode;
	submitAriaLabel?: string;
	inputAriaLabel?: string;
	defaultDropTarget?: boolean;
	fileInsertion?: boolean;
	singleLine?: boolean;
	onInputFocus?: () => void;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onAttachFolderFiles?: (files: FileList) => void;
	onPasteFiles?: (files: File[]) => void;
	attachmentMode?: AttachmentSurfaceMode;
	attachmentsBusy?: boolean;
	attachmentDisabledReason?: string;
	attachButtonTestId?: string;
}

/**
 * General composer built on `ComposerPrimitives`.
 * Automatically picks up `<AttachmentDraftProvider>` handlers when mounted
 * inside a lifted draft provider, while preserving explicit prop overrides.
 */
export function Composer({
	busy,
	submitting = false,
	value,
	onChange,
	onSend,
	onStop,
	canSend,
	autoFocus,
	inputRef,
	onEscape,
	placeholder = VOICE.ledge.placeholder,
	nextProblem = false,
	onNext,
	leadingSlot,
	inputLeadingSlot,
	inputTrailingSlot,
	showHolder = false,
	drawSlot,
	dictationSlot,
	attachmentSlot,
	submitAriaLabel = "Send",
	inputAriaLabel,
	defaultDropTarget = true,
	fileInsertion = true,
	singleLine = false,
	onInputFocus,
	onAttachFiles,
	onAttachFolder,
	onAttachFolderFiles,
	onPasteFiles,
	attachmentMode = "chat",
	attachmentsBusy,
	attachmentDisabledReason,
	attachButtonTestId,
}: ComposerProps) {
	const ownInputRef = useRef<HTMLDivElement>(null);
	const editorRef = inputRef ?? ownInputRef;
	const draftCtx = useOptionalAttachmentDraft();
	const canUseDraft = Boolean(draftCtx && draftCtx.meta.enabled && !draftCtx.meta.dropDisabled && fileInsertion);

	const resolvedAttachFiles = onAttachFiles ?? (canUseDraft ? (files) => draftCtx!.actions.ingestFiles(files) : undefined);
	const resolvedAttachFolder = onAttachFolder ?? (canUseDraft ? (folderPath) => draftCtx!.actions.ingestFolderPath(folderPath) : undefined);
	const resolvedPasteFiles = onPasteFiles ?? (canUseDraft ? (files) => draftCtx!.actions.ingestFiles(files) : undefined);
	const resolvedAttachmentsBusy = attachmentsBusy ?? (draftCtx ? draftCtx.state.busy : false);
	const resolvedDisabledReason = attachmentDisabledReason ?? (draftCtx && !draftCtx.meta.enabled ? draftCtx.meta.dropDisabledReason : undefined);
	const hasLeadingChrome = false;

	const providerState = useMemo<ComposerState>(
		() => ({ value, busy, submitting, canSend, nextProblem, attachmentsBusy: resolvedAttachmentsBusy }),
		[value, busy, submitting, canSend, nextProblem, resolvedAttachmentsBusy],
	);
	const providerActions = useMemo<ComposerActions>(
		() => ({
			onChange,
			onSend,
			onStop,
			onNext,
			onEscape,
			onInputFocus,
			onAttachFiles: resolvedAttachFiles,
			onAttachFolder: resolvedAttachFolder,
			onAttachFolderFiles,
			onPasteFiles: resolvedPasteFiles,
		}),
		[onChange, onSend, onStop, onNext, onEscape, onInputFocus, resolvedAttachFiles, resolvedAttachFolder, onAttachFolderFiles, resolvedPasteFiles],
	);
	const providerMeta = useMemo<ComposerMeta>(
		() => ({
			editorRef,
			placeholder,
			autoFocus,
			submitAriaLabel,
			inputAriaLabel,
			defaultDropTarget,
			fileInsertion,
			singleLine,
			attachmentMode,
			attachmentDisabledReason: resolvedDisabledReason,
			attachButtonTestId,
			hasLeadingChrome,
		}),
		[editorRef, placeholder, autoFocus, submitAriaLabel, inputAriaLabel, defaultDropTarget, fileInsertion, singleLine, attachmentMode, resolvedDisabledReason, attachButtonTestId, hasLeadingChrome],
	);

	return (
		<ComposerPrimitives.Provider state={providerState} actions={providerActions} meta={providerMeta}>
			<ComposerPrimitives.Tray>{attachmentSlot}</ComposerPrimitives.Tray>
			<ComposerPrimitives.Frame className="flex-col items-stretch gap-1.5 p-2">
				<div className="flex min-w-0 items-center gap-1.5">
					{inputLeadingSlot}
					<ComposerPrimitives.Input
						className={cn(
							"w-full min-h-11 pt-2 pb-1",
							inputLeadingSlot ? "pl-1" : "pl-2.5",
							inputTrailingSlot ? "pr-1" : "pr-2.5",
						)}
					/>
					{inputTrailingSlot}
				</div>
				<div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-0.5">
					<div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
						{leadingSlot}
						{showHolder ? <ComposerPrimitives.Holder /> : null}
					</div>
					<div aria-hidden="true" className="hidden min-w-1 flex-1 sm:block" />
					<ComposerPrimitives.Instruments className="ml-auto shrink-0 items-center">
						{dictationSlot}
						<ComposerPrimitives.Attach />
						{drawSlot}
						<ComposerPrimitives.Submit />
					</ComposerPrimitives.Instruments>
				</div>
			</ComposerPrimitives.Frame>
		</ComposerPrimitives.Provider>
	);
}
