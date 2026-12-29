"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import type { AttachmentSurfaceMode, StagedAttachment } from "@/src/core";
import type { AttachmentDraftController } from "@/components/use-attachment-draft";

export interface AttachmentDraftState {
	readonly items: readonly StagedAttachment[];
	readonly readyItems: readonly StagedAttachment[];
	readonly busy: boolean;
	readonly hasReadyItems: boolean;
	readonly notice: string;
	readonly noticeSeq: number;
	readonly highlightedId: string | null;
	readonly announcement: string;
}

export interface AttachmentDraftActions {
	ingestFiles: (files: Iterable<File>, directories?: readonly boolean[]) => void;
	ingestFolderPath: (folderPath: string) => void;
	remove: (id: string) => void;
	clear: () => void;
	dismissNotice: () => void;
	replaceAll: (next: readonly StagedAttachment[]) => void;
	preview?: (item: StagedAttachment) => void;
	annotate?: (item: StagedAttachment) => void;
}

export interface AttachmentDraftMeta {
	readonly mode: Exclude<AttachmentSurfaceMode, "sky">;
	readonly enabled: boolean;
	readonly dropDisabled: boolean;
	readonly dropDisabledLabel?: string;
	readonly dropDisabledReason?: string;
}

export interface AttachmentDraftContextValue {
	readonly state: AttachmentDraftState;
	readonly actions: AttachmentDraftActions;
	readonly meta: AttachmentDraftMeta;
}

export const AttachmentDraftContext = createContext<AttachmentDraftContextValue | null>(null);

/**
 * Lifted `{ state, actions, meta }` provider for staged attachments.
 * Eliminates multi-level prop drilling across Chat -> DockOverlay ->
 * QuestionDock / PracticeDock / ReadingThinkingField / Composer / AttachmentTray.
 */
export function AttachmentDraftProvider({
	controller,
	mode = "chat",
	enabled = true,
	dropDisabled = false,
	dropDisabledLabel,
	dropDisabledReason,
	onPreview,
	onAnnotate,
	children,
}: {
	controller: AttachmentDraftController;
	mode?: Exclude<AttachmentSurfaceMode, "sky">;
	/** False when the active session mode rejects attachments (e.g., Arena). */
	enabled?: boolean;
	/** True when the session surface is temporarily read-only (e.g., disabled room plugin). */
	dropDisabled?: boolean;
	dropDisabledLabel?: string;
	dropDisabledReason?: string;
	onPreview?: (item: StagedAttachment) => void;
	onAnnotate?: (item: StagedAttachment) => void;
	children: ReactNode;
}) {
	const value = useMemo<AttachmentDraftContextValue>(
		() => ({
			state: {
				items: controller.items,
				readyItems: controller.readyItems,
				busy: controller.busy,
				hasReadyItems: controller.hasReadyItems,
				notice: controller.notice,
				noticeSeq: controller.noticeSeq,
				highlightedId: controller.highlightedId,
				announcement: controller.announcement,
			},
			actions: {
				ingestFiles: controller.ingestFiles,
				ingestFolderPath: controller.ingestFolderPath,
				remove: controller.remove,
				clear: controller.clear,
				dismissNotice: controller.dismissNotice,
				replaceAll: controller.replaceAll,
				...(onPreview ? { preview: onPreview } : {}),
				...(onAnnotate ? { annotate: onAnnotate } : {}),
			},
			meta: {
				mode,
				enabled,
				dropDisabled,
				...(dropDisabledLabel ? { dropDisabledLabel } : {}),
				...(dropDisabledReason ? { dropDisabledReason } : {}),
			},
		}),
		[
			controller.items,
			controller.readyItems,
			controller.busy,
			controller.hasReadyItems,
			controller.notice,
			controller.noticeSeq,
			controller.highlightedId,
			controller.announcement,
			controller.ingestFiles,
			controller.ingestFolderPath,
			controller.remove,
			controller.clear,
			controller.dismissNotice,
			controller.replaceAll,
			onPreview,
			onAnnotate,
			mode,
			enabled,
			dropDisabled,
			dropDisabledLabel,
			dropDisabledReason,
		],
	);

	return <AttachmentDraftContext value={value}>{children}</AttachmentDraftContext>;
}

/** Read lifted attachment draft state/actions/meta when mounted inside `<AttachmentDraftProvider>`. */
export function useOptionalAttachmentDraft(): AttachmentDraftContextValue | null {
	return use(AttachmentDraftContext);
}

/** Strict hook requiring an ancestor `<AttachmentDraftProvider>`. */
export function useAttachmentDraftContext(): AttachmentDraftContextValue {
	const value = use(AttachmentDraftContext);
	if (!value) {
		throw new Error("useAttachmentDraftContext must be used inside <AttachmentDraftProvider>.");
	}
	return value;
}
