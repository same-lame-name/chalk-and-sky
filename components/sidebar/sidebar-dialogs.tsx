"use client";

import type { RefObject } from "react";
import { ChevronRightIcon, DownloadIcon, FolderInputIcon, FolderPlusIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { MenuShell } from "@/components/menu-shell";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/platform/context-menu-item";
import {
	DeleteNotebookDialog,
	DeleteSessionDialog,
	type NotebookDeletionTarget,
} from "@/components/delete-session-dialog";
import { CoverageMenuBlock } from "@/components/extraction-coverage";
import { NotebookPicker } from "@/components/notebook-picker";
import { VOICE } from "@/components/teacher-voice";
import { cn } from "@/lib/utils";
import type { ChatDeleteMode, ChatListItem, SourceDirectory, SourceFolder } from "@/src/core";

export interface SidebarDialogsProps {
	ctxChatId: string | null;
	ctxChat: ChatListItem | null;
	ctxAnchorRef: RefObject<HTMLElement | null>;
	ctxChatCurrentFolderId: string | null;
	movePickerOpen: boolean;
	onToggleMovePicker: () => void;
	onCloseSessionMenu: () => void;
	onStartRenameSession: (chatId: string) => void;
	onMoveSession: (chatId: string, folderId: string | null) => void;
	onRequestCreateNotebookForSession: (chatId: string) => void;
	onRequestDeleteSession: (chat: ChatListItem) => void;
	folderOptions: readonly { folder: SourceFolder }[];

	nbMenu: { folder: SourceFolder; count: number } | null;
	nbAnchorRef: RefObject<HTMLElement | null>;
	nbDeletionTarget: NotebookDeletionTarget | null;
	onCloseNotebookMenu: () => void;
	onRequestNewSubNotebook: (parentId: string) => void;
	onStartRenameNotebook: (folderId: string) => void;
	onRequestDeleteNotebook: (target: NotebookDeletionTarget) => void;

	deleting: ChatListItem | null;
	onCloseDeleteSession: () => void;
	onDeletedSession: (id: string, mode: ChatDeleteMode, graphRevision: number) => void;

	deletingNotebook: NotebookDeletionTarget | null;
	onCloseDeleteNotebook: () => void;
	onDeletedNotebook: (result: { deletedChatIds: string[]; graphRevision: number; directory?: SourceDirectory }) => void;
	onStaleNotebook: (message: string) => void;
}

/**
 * Context menus (session row & notebook folder) and destructive confirmation
 * dialogs owned by the left SessionsSidebar drawer.
 */
export function SidebarDialogs({
	ctxChatId,
	ctxChat,
	ctxAnchorRef,
	ctxChatCurrentFolderId,
	movePickerOpen,
	onToggleMovePicker,
	onCloseSessionMenu,
	onStartRenameSession,
	onMoveSession,
	onRequestCreateNotebookForSession,
	onRequestDeleteSession,
	folderOptions,
	nbMenu,
	nbAnchorRef,
	nbDeletionTarget,
	onCloseNotebookMenu,
	onRequestNewSubNotebook,
	onStartRenameNotebook,
	onRequestDeleteNotebook,
	deleting,
	onCloseDeleteSession,
	onDeletedSession,
	deletingNotebook,
	onCloseDeleteNotebook,
	onDeletedNotebook,
	onStaleNotebook,
}: SidebarDialogsProps) {
	return (
		<>
			{ctxChatId !== null && (
				<MenuShell
					onClose={() => {
						onCloseSessionMenu();
						return "closed";
					}}
					anchorRef={ctxAnchorRef}
					testid="session-context-menu"
					role="menu"
					preferredSide="down"
					menuClass="flex w-56 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 text-xs shadow-xl"
				>
					<ContextMenuItem
						icon={<PencilIcon className="size-3.5" />}
						label="Rename"
						testId="ctx-rename"
						onClick={() => onStartRenameSession(ctxChatId)}
					/>

					<ContextMenuItem
						icon={<FolderInputIcon className="size-3.5" />}
						label={VOICE.notebooks.moveTo}
						testId="ctx-move-notebook"
						ariaExpanded={movePickerOpen}
						trailing={
							<ChevronRightIcon
								aria-hidden="true"
								className={cn("size-3.5 text-[var(--dust-faint)] transition-transform", movePickerOpen && "rotate-90")}
							/>
						}
						onClick={onToggleMovePicker}
					/>

					{movePickerOpen && (
						<NotebookPicker
							folders={folderOptions.map((o) => o.folder)}
							selectedFolderId={ctxChatCurrentFolderId}
							showLooseOption={ctxChatCurrentFolderId !== null}
							looseLabel={VOICE.notebooks.removeFrom}
							checkLooseWhenSelected={false}
							itemTestIdPrefix="ctx-move-to-"
							looseTestId="ctx-move-loose"
							newTestId="ctx-move-new-notebook"
							onSelect={(folderId) => {
								const targetId = ctxChatId;
								onCloseSessionMenu();
								onMoveSession(targetId, folderId);
							}}
							onRequestCreate={() => onRequestCreateNotebookForSession(ctxChatId)}
						/>
					)}

					<ContextMenuItem
						icon={<DownloadIcon className="size-3.5" />}
						label="Download as Markdown"
						testId="ctx-export-md"
						onClick={() => {
							const chatId = ctxChatId;
							onCloseSessionMenu();
							const a = document.createElement("a");
							a.href = `/api/chats/${chatId}/markdown`;
							a.download = "";
							document.body.appendChild(a);
							a.click();
							a.remove();
						}}
					/>
					<ContextMenuSeparator />
					<ContextMenuItem
						icon={<Trash2Icon className="size-3.5" />}
						label="Delete…"
						tone="destructive"
						testId="ctx-delete"
						onClick={() => {
							if (ctxChat) onRequestDeleteSession(ctxChat);
							onCloseSessionMenu();
						}}
					/>
					{(ctxChat?.kind ?? "teach") === "teach" && (
						<>
							<ContextMenuSeparator />
							<CoverageMenuBlock chatId={ctxChatId} />
						</>
					)}
				</MenuShell>
			)}

			{nbMenu !== null && (
				<MenuShell
					onClose={() => {
						onCloseNotebookMenu();
						return "closed";
					}}
					anchorRef={nbAnchorRef}
					testid="notebook-context-menu"
					role="menu"
					preferredSide="down"
					menuClass="flex w-52 flex-col gap-0.5 rounded-xl border border-[var(--line)] bg-[var(--board-raised)] p-1.5 text-xs shadow-xl"
				>
					<ContextMenuItem
						icon={<FolderPlusIcon className="size-3.5" />}
						label="New sub-notebook"
						testId="nb-ctx-new-sub"
						onClick={() => onRequestNewSubNotebook(nbMenu.folder.id)}
					/>
					<ContextMenuItem
						icon={<PencilIcon className="size-3.5" />}
						label={VOICE.notebooks.rename}
						testId="nb-ctx-rename"
						onClick={() => onStartRenameNotebook(nbMenu.folder.id)}
					/>
					<ContextMenuSeparator />
					<ContextMenuItem
						icon={<Trash2Icon className="size-3.5" />}
						label={`${VOICE.notebooks.delete}…`}
						tone="destructive"
						disabled={!nbDeletionTarget}
						testId="nb-ctx-delete"
						onClick={() => {
							if (!nbDeletionTarget) return;
							onRequestDeleteNotebook(nbDeletionTarget);
						}}
					/>
				</MenuShell>
			)}

			<DeleteSessionDialog
				chat={deleting}
				onClose={onCloseDeleteSession}
				onDeleted={onDeletedSession}
			/>
			<DeleteNotebookDialog
				notebook={deletingNotebook}
				onClose={onCloseDeleteNotebook}
				onDeleted={onDeletedNotebook}
				onStale={onStaleNotebook}
			/>
		</>
	);
}
