"use client";

import { useCallback, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { XIcon } from "lucide-react";
import { AttachFilesButton } from "@/components/attach-files-button";
import { StudentSendButton } from "@/components/ui/student-send-button";
import { Textarea } from "@/components/ui/textarea";
import { extractClipboardFiles } from "@/components/attachment-client";
import { markPasteHandled } from "@/components/file-drop-context";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useOptionalAttachmentDraft } from "@/components/platform/attachment-draft-context";
import { Composer } from "@/components/platform/composer";
import { cn } from "@/lib/utils";

/**
 * Explicit variant: Active lesson/practice/room session composer with local
 * keystroke state so typing never rerenders the parent transcript.
 */
export function ChatSessionComposer({
	busy,
	submitting = false,
	value,
	revision,
	onChange,
	onSend,
	onStop,
	sendAllowed,
	dictationActive,
	autoFocus,
	inputRef,
	onEscape,
	placeholder,
	nextProblem,
	onNext,
	showHolder = true,
	drawSlot,
	dictationSlot,
	attachmentSlot,
	pendingInput = false,
	onAttachFiles,
	onAttachFolder,
	onPasteFiles,
	attachmentMode = "chat",
	attachmentsBusy,
	attachmentDisabledReason,
}: {
	busy: boolean;
	submitting?: boolean;
	value: string;
	revision: number;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	dictationActive: boolean;
	autoFocus?: boolean;
	inputRef?: RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
	showHolder?: boolean;
	drawSlot?: ReactNode;
	dictationSlot?: ReactNode;
	attachmentSlot?: ReactNode;
	pendingInput?: boolean;
	onAttachFiles?: (files: FileList) => void;
	onAttachFolder?: (folderPath: string) => void;
	onPasteFiles?: (files: File[]) => void;
	attachmentMode?: "chat" | "images-only";
	attachmentsBusy?: boolean;
	attachmentDisabledReason?: string;
}) {
	const draftCtx = useOptionalAttachmentDraft();
	const [draft, setDraft] = useState(value);
	useLayoutEffect(() => {
		setDraft(value);
	}, [revision, value]);
	const resolvedBusy = attachmentsBusy ?? (draftCtx ? draftCtx.state.busy : false);
	const hasStaged = draftCtx ? draftCtx.state.hasReadyItems : false;
	const canSend = sendAllowed && !resolvedBusy && (draft.trim().length > 0 || dictationActive || pendingInput || hasStaged);
	const applyDraft = useCallback(
		(next: string) => {
			setDraft(next);
			onChange(next);
		},
		[onChange],
	);

	return (
		<Composer
			busy={busy}
			submitting={submitting}
			value={draft}
			onChange={applyDraft}
			onSend={onSend}
			onStop={onStop}
			canSend={canSend}
			autoFocus={autoFocus}
			inputRef={inputRef}
			onEscape={onEscape}
			placeholder={placeholder}
			nextProblem={nextProblem}
			onNext={onNext}
			showHolder={showHolder}
			drawSlot={drawSlot}
			dictationSlot={dictationSlot}
			attachmentSlot={attachmentSlot}
			onAttachFiles={onAttachFiles}
			onAttachFolder={onAttachFolder}
			onPasteFiles={onPasteFiles}
			attachmentMode={attachmentMode}
			attachmentsBusy={resolvedBusy}
			attachmentDisabledReason={attachmentDisabledReason}
		/>
	);
}

const NOOP = () => {};

/**
 * Explicit variant: Home launch composer sharing the unified 2-row prose
 * composer anatomy with `/chat/new`, `/curricula/new`, and active rooms:
 *  - Row 1: 100%-width writing input.
 *  - Row 2: `[Curriculum | Lesson | Practice | …plugins]` left + `[Attach · Mic · Send]` right.
 */
export function HomeComposer({
	submitting,
	value,
	onChange,
	onSend,
	canSend,
	inputRef,
	autoFocus,
	onEscape,
	modeSwitchSlot,
	dictationSlot,
	drawSlot,
	attachmentSlot,
	attachmentsEnabled = true,
	attachmentDisabledReason,
	placeholder,
	inputAriaLabel,
	submitAriaLabel = "Start lesson",
}: {
	submitting: boolean;
	value: string;
	onChange: (value: string) => void;
	onSend: () => void;
	canSend: boolean;
	inputRef?: RefObject<HTMLDivElement | null>;
	autoFocus?: boolean;
	onEscape?: () => void;
	modeSwitchSlot: ReactNode;
	dictationSlot?: ReactNode;
	drawSlot?: ReactNode;
	attachmentSlot?: ReactNode;
	attachmentsEnabled?: boolean;
	attachmentDisabledReason?: string;
	placeholder: string;
	inputAriaLabel?: string;
	submitAriaLabel?: string;
}) {
	return (
		<Composer
			busy={false}
			submitting={submitting}
			value={value}
			onChange={onChange}
			onSend={onSend}
			onStop={NOOP}
			canSend={canSend}
			inputRef={inputRef}
			autoFocus={autoFocus}
			onEscape={onEscape}
			leadingSlot={modeSwitchSlot}
			dictationSlot={dictationSlot}
			drawSlot={attachmentsEnabled ? drawSlot : undefined}
			attachmentSlot={attachmentsEnabled ? attachmentSlot : undefined}
			fileInsertion={attachmentsEnabled}
			attachmentDisabledReason={attachmentsEnabled ? undefined : attachmentDisabledReason}
			placeholder={placeholder}
			inputAriaLabel={inputAriaLabel}
			submitAriaLabel={submitAriaLabel}
		/>
	);
}

/**
 * Explicit variant: 2-row Sky search & notes-import composer sharing exact
 * vertical geometry with Home/Rooms while remaining unmistakably a search +
 * provenance-filter + notes-drop surface.
 */
export function SkyComposer({
	value,
	onChange,
	onJumpToTopMatch,
	canJump,
	inputRef,
	onFocus,
	onEscape,
	placeholder,
	inputAriaLabel,
	onStageFiles,
	leadingSlot,
	dictationSlot,
	importTraySlot,
}: {
	value: string;
	onChange: (value: string) => void;
	onJumpToTopMatch: () => void;
	canJump: boolean;
	inputRef?: RefObject<HTMLDivElement | null>;
	onFocus?: () => void;
	onEscape?: () => void;
	placeholder: string;
	inputAriaLabel?: string;
	onStageFiles: (files: FileList | File[]) => void;
	leadingSlot?: ReactNode;
	dictationSlot?: ReactNode;
	importTraySlot?: ReactNode;
}) {
	return (
		<Composer
			busy={false}
			singleLine
			value={value}
			onChange={onChange}
			onSend={onJumpToTopMatch}
			onStop={() => {}}
			canSend={canJump}
			inputRef={inputRef}
			onInputFocus={onFocus}
			onEscape={onEscape}
			placeholder={placeholder}
			inputAriaLabel={inputAriaLabel}
			submitAriaLabel="Jump to idea"
			fileInsertion={false}
			attachmentMode="sky"
			attachButtonTestId="import-notes"
			onAttachFiles={(files) => onStageFiles(files)}
			onAttachFolderFiles={(files) => onStageFiles(files)}
			onPasteFiles={(files) => onStageFiles(files)}
			attachmentsBusy={false}
			inputTrailingSlot={
				value.trim() !== "" ? (
					<button
						type="button"
						aria-label="Clear search"
						data-testid="sky-search-clear"
						onClick={() => {
							onChange("");
							inputRef?.current?.focus();
						}}
						className="mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--dust)] transition-colors hover:bg-[var(--ink-wash)] hover:text-[var(--chalk)]"
					>
						<XIcon aria-hidden="true" className="size-3.5" />
					</button>
				) : undefined
			}
			leadingSlot={leadingSlot}
			dictationSlot={dictationSlot}
			attachmentSlot={importTraySlot}
		/>
	);
}

/**
 * Explicit variant: Compact Side-Chat composer sharing the unified
 * `[Attach · Mic] + StudentSendButton` contract, image paste handling, and
 * `interaction-layers` Escape/Enter semantics.
 */
export function SideChatComposer({
	value,
	onChange,
	onSend,
	onStop,
	onEscape,
	onAttachImages,
	busy,
	canSend,
	attachmentsBusy,
	inputRef,
	placeholder,
	maxLength,
	dictationState,
	dictationSurfaceClassName,
	dictationSlot,
}: {
	value: string;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	onEscape: () => void;
	onAttachImages: (files: Iterable<File>) => void;
	busy: boolean;
	canSend: boolean;
	attachmentsBusy: boolean;
	inputRef: RefObject<HTMLTextAreaElement | null>;
	placeholder: string;
	maxLength?: number;
	dictationState?: string;
	dictationSurfaceClassName?: string;
	dictationSlot?: ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	return (
		<div className="flex items-end gap-1.5">
			<div
				data-testid="side-composer-surface"
				data-dictation-state={dictationState}
				className={cn(
					"flex min-w-0 flex-1 items-end gap-1 rounded-[10px] border border-[var(--line)] bg-[var(--board)] p-1 transition-colors focus-within:border-[var(--ink)]/50",
					dictationSurfaceClassName,
				)}
			>
				<Textarea
					ref={inputRef}
					aria-label="Side question"
					spellCheck={false}
					data-testid="side-thread-input"
					className="min-h-7 min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-1 lh-student-input text-[length:var(--lh-size-side-student)] shadow-none focus-visible:ring-0 dark:bg-transparent"
					rows={1}
					value={value}
					maxLength={maxLength}
					placeholder={placeholder}
					onChange={(event) => onChange(event.target.value)}
					onPaste={(event) => {
						const { files, text, hasImageFile } = extractClipboardFiles(event.clipboardData);
						if (files.length > 0 && (text === "" || hasImageFile)) {
							event.preventDefault();
							markPasteHandled(event.nativeEvent);
							onAttachImages(files);
						}
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || !isInteractionScopeEligible(inputRef.current, controller)) return;
						if (event.key === "Enter" && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							event.stopPropagation();
							onSend();
						} else if (event.key === "Escape") {
							controller?.claimEscape(event);
							event.preventDefault();
							event.stopPropagation();
							onEscape();
						}
					}}
				/>
				{dictationSlot}
				<AttachFilesButton
					mode="images-only"
					size="sm"
					onAttachFiles={(files) => onAttachImages(files)}
					disabled={attachmentsBusy}
				/>
			</div>
			<StudentSendButton
				type="button"
				size="sm"
				busy={busy}
				canSend={canSend}
				sendAriaLabel="Send side question"
				stopAriaLabel="Stop side answer"
				onClick={busy ? onStop : onSend}
			/>
		</div>
	);
}
