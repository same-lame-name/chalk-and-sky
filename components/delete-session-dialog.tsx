"use client";

import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { ClassroomText } from "@/components/classroom-text";
import { HostDialog } from "@/components/host-dialog";
import {
	ClassroomDialogCard,
	DialogCancelButton,
	DialogCheckboxRow,
	DialogConfirmButton,
	DialogInlineError,
} from "@/components/classroom-dialog-card";
import { VOICE } from "@/components/teacher-voice";
import {
	isBuiltinSessionMode,
	resolveSessionMode,
	sessionModeWritesToSky,
	type ChatDeleteMode,
	type ChatListItem,
	type FolderDeletionScope,
	type SourceDirectory,
} from "@/src/core";

/** The Sky-traces checkbox copy (humanized classroom register).
 *  Exported pure for render pins: the copy is design, not implementation. */
export const TRACES_COPY = {
	testid: "delete-traces",
	checkbox: "delete-traces-checkbox",
	title: VOICE.deleteDialog.skyCheckboxTitle,
	body: VOICE.deleteDialog.skyCheckboxBody,
};

/** Translate server retryable failure codes into classroom-voice messages. */
export function humanDeleteError(code: string | undefined, fallback: string): string {
	switch (code) {
		case "turn_in_flight":
			return VOICE.deleteDialog.errors.turn_in_flight;
		case "jobs_running":
			return VOICE.deleteDialog.errors.jobs_running;
		case "extraction_winding_down":
			return VOICE.deleteDialog.errors.extraction_winding_down;
		case "network":
			return VOICE.deleteDialog.errors.network;
		default:
			return fallback;
	}
}

/**
 * Lesson / sitting deletion confirmation dialog — preserves node-dialog
 * geometry with honest, classroom-language consequences and Practice isolation
 * (Practice sittings and Arena rounds never write to Sky).
 */
export function DeleteSessionDialog({
	chat,
	onClose,
	onDeleted,
}: {
	/** The lesson or sitting up for deletion; null = closed. */
	chat: (Pick<ChatListItem, "id" | "title"> & { kind?: ChatListItem["kind"]; curriculumId?: string }) | null;
	onClose: () => void;
	/** Success path — the sidebar owns navigation + list patching. */
	onDeleted: (id: string, mode: ChatDeleteMode, graphRevision: number) => void;
}) {
	const [traces, setTraces] = useState(false);
	const [busy, setBusy] = useState(false);
	// Retry IS pressing Delete again: the mode always derives from the
	// checkbox's current state (a toggle between failure and retry is a
	// change of intent, honored as such — the checkbox is disabled while
	// busy, so no mid-flight switches).
	const [failure, setFailure] = useState<{ code: string; error: string } | null>(null);

	// Fresh state per session: closing resets, opening a new chat starts clean.
	useEffect(() => {
		if (!chat) {
			setTraces(false);
			setBusy(false);
			setFailure(null);
		}
	}, [chat]);

	const run = async () => {
		if (!chat || busy) return;
		const kind = chat.kind ?? "teach";
		const canTouchSky = sessionModeWritesToSky(kind);
		const mode: ChatDeleteMode = canTouchSky && traces ? "delete-nodes" : "preserve-graph";
		setBusy(true);
		setFailure(null);
		try {
			const res = await fetch(`/api/chats/${chat.id}?mode=${mode}`, { method: "DELETE" });
			const body = (await res.json()) as {
				ok?: boolean;
				error?: string;
				code?: string;
				graphRevision?: number;
			};
			if (!res.ok) {
				// 409 (turn/jobs running) and 503 (extraction winding down) are
				// both retryable — keep the dialog open with classroom-voice copy.
				const code = body.code ?? "error";
				setFailure({
					code,
					error: humanDeleteError(body.code, body.error ?? `Couldn't delete right now (${res.status}).`),
				});
				setBusy(false);
				return;
			}
			onDeleted(chat.id, mode, body.graphRevision ?? 0);
		} catch {
			setFailure({ code: "network", error: VOICE.deleteDialog.errors.network });
			setBusy(false);
		}
	};

	if (!chat) return null;

	return <DeleteSessionBody
				chat={chat}
				traces={traces}
				busy={busy}
				failure={failure}
				onTraces={(next) => setTraces(next)}
				onClose={onClose}
				onRun={() => void run()}
				renderFrame={(frame) => <HostDialog open frame={frame} onClose={() => {
					if (busy) return "blocked";
					onClose(); return "closed";
				}}>{frame.props.children}</HostDialog>}
			/>;
}

/** The dialog's pure body — exported for SSR pins. */
export function DeleteSessionBody({
	chat,
	traces,
	busy,
	failure,
	onTraces,
	onClose,
	onRun,
	renderFrame,
}: {
	chat: Pick<ChatListItem, "id" | "title"> & { kind?: ChatListItem["kind"]; curriculumId?: string };
	/** The Sky-traces checkbox — unchecked by default (preserve-graph). */
	traces: boolean;
	busy: boolean;
	failure: { code: string; error: string } | null;
	onTraces: (next: boolean) => void;
	onClose: () => void;
	onRun: () => void;
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode;
}) {
	const kind = chat.kind ?? "teach";
	const canTouchSky = sessionModeWritesToSky(kind);
	const modeSpec = resolveSessionMode(kind);
	const title =
		kind === "practice"
			? VOICE.deleteDialog.practiceTitle
			: !isBuiltinSessionMode(kind)
				? `Delete ${modeSpec.label.toLowerCase()} ${modeSpec.sessionNoun}?`
				: VOICE.deleteDialog.lessonTitle;
	const body =
		kind === "practice"
			? VOICE.deleteDialog.practiceBody
			: !isBuiltinSessionMode(kind)
				? `Removes this ${modeSpec.label} ${modeSpec.sessionNoun} transcript permanently. Your Sky is untouched.`
				: VOICE.deleteDialog.lessonBody;
	const confirmLabel =
		kind === "practice"
			? VOICE.deleteDialog.confirmPractice
			: !isBuiltinSessionMode(kind)
				? `Delete ${modeSpec.sessionNoun}`
				: VOICE.deleteDialog.confirmLesson;

	const frame = (
		<ClassroomDialogCard
			title={title}
			titleTone="destructive"
			dialogTestId="delete-session-dialog"
			footer={
				<>
					<DialogCancelButton testId="delete-cancel" onClick={onClose} disabled={busy} />
					<DialogConfirmButton
						testId="delete-confirm"
						label={busy ? VOICE.deleteDialog.deleting : confirmLabel}
						tone="destructive"
						onClick={onRun}
						disabled={busy}
					/>
				</>
			}
		>
			<div>
				<span data-testid="session-name-code" className="block break-words font-ui text-sm font-medium text-[var(--chalk)]">
					<ClassroomText variant="inline">{chat.title}</ClassroomText>
				</span>
			</div>
			<p className="mt-2">{body}</p>
			{chat.curriculumId && (
				<p className="mt-2 text-xs text-[var(--dust)]">
					Your curriculum step’s progress will update to match its remaining sittings.
				</p>
			)}
			{canTouchSky && (
				<DialogCheckboxRow
					className="mt-4"
					testId={TRACES_COPY.testid}
					checkboxTestId={TRACES_COPY.checkbox}
					checked={traces}
					disabled={busy}
					onChange={onTraces}
					title={TRACES_COPY.title}
					description={TRACES_COPY.body}
				/>
			)}
			{failure && (
				<DialogInlineError
					message={failure.error}
					onRetry={onRun}
					busy={busy}
					testId="delete-failure"
					retryTestId="delete-retry"
				/>
			)}
		</ClassroomDialogCard>
	);
	return renderFrame ? renderFrame(frame) : frame;
}

export interface NotebookDeletionTarget {
	id: string;
	name: string;
	scope: FolderDeletionScope;
	/** True when at least one session inside writes to Your Sky (e.g. Teaching lessons).
	 *  False when the notebook holds only Practice sittings / non-Sky rooms / sub-notebooks. */
	hasSkyWritingSessions: boolean;
	/** Human counts for honest confirmation copy. */
	lessonCount: number;
	otherSessionCount: number;
	subNotebookCount: number;
	noteCount: number;
	parentName: string | null;
}

/** Build the pure confirmation description for a notebook deletion scope. */
export function buildNotebookDeletionTarget(
	directory: SourceDirectory,
	folderId: string,
	scope: FolderDeletionScope,
): NotebookDeletionTarget | null {
	const folder = directory.organization.folders.find((f) => f.id === folderId);
	if (!folder) return null;
	const chatIdSet = new Set(scope.chatIds);
	let lessonCount = 0;
	let otherSessionCount = 0;
	for (const source of directory.sources) {
		if (source.kind !== "chat" || !chatIdSet.has(source.id)) continue;
		if (sessionModeWritesToSky(source.chatKind)) lessonCount++;
		else otherSessionCount++;
	}
	const parentName = scope.parentId
		? directory.organization.folders.find((f) => f.id === scope.parentId)?.name ?? null
		: null;
	return {
		id: folder.id,
		name: folder.name,
		scope,
		hasSkyWritingSessions: lessonCount > 0,
		lessonCount,
		otherSessionCount,
		subNotebookCount: Math.max(0, scope.folderIds.length - 1),
		noteCount: scope.noteIds.length,
		parentName,
	};
}

/** Classroom-voice summary of what deleting a notebook removes and preserves. */
export function describeNotebookDeletion(target: NotebookDeletionTarget): string {
	const parts: string[] = [];
	if (target.subNotebookCount > 0) {
		parts.push(
			target.subNotebookCount === 1
				? "1 sub-notebook"
				: `${target.subNotebookCount} sub-notebooks`,
		);
	}
	if (target.lessonCount > 0) {
		parts.push(target.lessonCount === 1 ? "1 lesson" : `${target.lessonCount} lessons`);
	}
	if (target.otherSessionCount > 0) {
		parts.push(
			target.otherSessionCount === 1
				? "1 practice sitting"
				: `${target.otherSessionCount} practice sittings`,
		);
	}
	const removes =
		parts.length > 0
			? `This permanently removes this notebook along with ${parts.join(", ")}.`
			: "This removes this notebook permanently.";
	const skyNote = target.hasSkyWritingSessions
		? " Anything its lessons added to your Sky stays unless you check below."
		: " Your Sky isn't affected.";
	const notesNote =
		target.noteCount > 0
			? ` ${target.noteCount === 1 ? "1 imported note" : `${target.noteCount} imported notes`} inside will move safely to ${target.parentName ? `“${target.parentName}”` : "top level"}.`
			: "";
	return `${removes}${skyNote}${notesNote}`;
}

/** Pure body for notebook deletion — exported for SSR pins. */
export function DeleteNotebookBody({
	notebook,
	traces,
	busy,
	failure,
	onTraces,
	onClose,
	onRun,
	renderFrame,
}: {
	notebook: NotebookDeletionTarget;
	traces: boolean;
	busy: boolean;
	failure: { code: string; error: string } | null;
	onTraces: (next: boolean) => void;
	onClose: () => void;
	onRun: () => void;
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode;
}) {
	const body = describeNotebookDeletion(notebook);
	const frame = (
		<ClassroomDialogCard
			title={VOICE.deleteDialog.notebookTitle}
			titleTone="destructive"
			dialogTestId="delete-notebook-dialog"
			footer={
				<>
					<DialogCancelButton testId="delete-cancel" onClick={onClose} disabled={busy} />
					<DialogConfirmButton
						testId="delete-confirm"
						label={busy ? VOICE.deleteDialog.deleting : VOICE.deleteDialog.confirmNotebook}
						tone="destructive"
						onClick={onRun}
						disabled={busy}
					/>
				</>
			}
		>
			<div>
				<span data-testid="notebook-name-code" className="block break-words font-ui text-sm font-medium text-[var(--chalk)]">
					<ClassroomText variant="inline">{notebook.name}</ClassroomText>
				</span>
			</div>
			<p className="mt-2">{body}</p>
			{notebook.hasSkyWritingSessions && (
				<DialogCheckboxRow
					className="mt-4"
					testId={TRACES_COPY.testid}
					checkboxTestId={TRACES_COPY.checkbox}
					checked={traces}
					disabled={busy}
					onChange={onTraces}
					title={VOICE.deleteDialog.notebookSkyCheckboxTitle}
					description={VOICE.deleteDialog.notebookSkyCheckboxBody}
				/>
			)}
			{failure && (
				<DialogInlineError
					message={failure.error}
					onRetry={onRun}
					busy={busy}
					testId="delete-failure"
					retryTestId="delete-retry"
				/>
			)}
		</ClassroomDialogCard>
	);
	return renderFrame ? renderFrame(frame) : frame;
}

/** Sidebar notebook Delete dialog — deletes a notebook, sub-notebooks, and all
 *  sessions inside with the server's 409 stale-scope guard. */
export function DeleteNotebookDialog({
	notebook,
	onClose,
	onDeleted,
	onStale,
}: {
	notebook: NotebookDeletionTarget | null;
	onClose: () => void;
	onDeleted: (result: { deletedChatIds: string[]; graphRevision: number; directory?: SourceDirectory }) => void;
	onStale: (message: string) => void;
}) {
	const [traces, setTraces] = useState(false);
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState<{ code: string; error: string } | null>(null);

	useEffect(() => {
		if (!notebook) {
			setTraces(false);
			setBusy(false);
			setFailure(null);
		}
	}, [notebook]);

	const run = async () => {
		if (!notebook || busy) return;
		const mode: ChatDeleteMode = notebook.hasSkyWritingSessions && traces ? "delete-nodes" : "preserve-graph";
		setBusy(true);
		setFailure(null);
		try {
			const res = await fetch(`/api/graph/sources/folders/${encodeURIComponent(notebook.id)}?mode=${mode}`, {
				method: "DELETE",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(notebook.scope),
			});
			const body = (await res.json()) as {
				ok?: boolean;
				error?: string;
				code?: string;
				graphRevision?: number;
				deletedChatIds?: string[];
				organization?: SourceDirectory["organization"];
				sources?: SourceDirectory["sources"];
			};
			if (body.code === "folder_scope_changed" || body.code === "not_found") {
				onStale(body.error ?? VOICE.deleteDialog.notebookStale);
				return;
			}
			if (!res.ok) {
				const code = body.code ?? "error";
				setFailure({
					code,
					error: humanDeleteError(body.code, body.error ?? `Couldn't delete right now (${res.status}).`),
				});
				setBusy(false);
				return;
			}
			const nextDirectory =
				body.organization && body.sources
					? { organization: body.organization, sources: body.sources }
					: undefined;
			onDeleted({
				deletedChatIds: body.deletedChatIds ?? [],
				graphRevision: body.graphRevision ?? 0,
				directory: nextDirectory,
			});
		} catch {
			setFailure({ code: "network", error: VOICE.deleteDialog.errors.network });
			setBusy(false);
		}
	};

	if (!notebook) return null;

	return (
		<DeleteNotebookBody
			notebook={notebook}
			traces={traces}
			busy={busy}
			failure={failure}
			onTraces={setTraces}
			onClose={onClose}
			onRun={() => void run()}
			renderFrame={(frame) => (
				<HostDialog
					open
					frame={frame}
					onClose={() => {
						if (busy) return "blocked";
						onClose();
						return "closed";
					}}
				>
					{frame.props.children}
				</HostDialog>
			)}
		/>
	);
}