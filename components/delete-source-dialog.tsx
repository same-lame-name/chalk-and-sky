"use client";

import { Fragment, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { HostDialog } from "./host-dialog";
import {
	ClassroomDialogCard,
	DialogCancelButton,
	DialogCheckboxRow,
	DialogConfirmButton,
	DialogInlineError,
} from "@/components/classroom-dialog-card";
import { ClassroomText } from "@/components/classroom-text";
import type { SourceEntry, SourceFolder } from "@/src/core";

export function DeleteSourceBody({ sources, folders, deleteSessions, onDeleteSessions, busy, failure, onClose, onRun, renderFrame }: {
	sources: SourceEntry[]; folders: SourceFolder[]; deleteSessions: boolean; onDeleteSessions: (checked: boolean) => void;
	busy: boolean; failure: string; onClose: () => void; onRun: () => void;
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode;
}) {
	const chats = sources.filter((s) => s.kind === "chat");
	const names = [...sources.map((s) => s.label ?? s.id), ...folders.map((f) => f.name)];
	const title =
		folders.length > 0 && sources.length === 0
			? "Remove selected notebooks?"
			: "Remove from your Sky?";
	const frame = (
		<ClassroomDialogCard
			title={title}
			titleTone="destructive"
			dialogTestId="delete-source-dialog"
			footer={
				<>
					<DialogCancelButton testId="source-delete-cancel" onClick={onClose} disabled={busy} />
					<DialogConfirmButton
						testId="source-delete-confirm"
						label={busy ? "Removing…" : "Remove"}
						tone="destructive"
						onClick={onRun}
						disabled={busy}
					/>
				</>
			}
		>
			<p className="break-words font-medium text-[var(--chalk)]" data-testid="source-deletion-names">
				{names.slice(0, 8).map((name, idx) => (
					<Fragment key={`${name}-${idx}`}>
						{idx > 0 ? ", " : ""}
						<ClassroomText variant="inline">{name}</ClassroomText>
					</Fragment>
				))}
				{names.length > 8 ? `, and ${names.length - 8} more` : ""}
			</p>
			{sources.length > 0 && (
				<p className="mt-2" data-testid="source-deletion-contributions">
					Ideas and connections that came only from these items will be removed from your Sky. Anything also covered by other lessons or notes stays.
				</p>
			)}
			<p className="mt-2 text-xs leading-relaxed text-[var(--dust-faint)]">
				Original files on your computer are never touched. Selected notebooks are removed only when empty.
			</p>
			{chats.length > 0 && (
				<DialogCheckboxRow
					className="mt-4"
					checkboxTestId="delete-source-sessions"
					checked={deleteSessions}
					disabled={busy}
					onChange={onDeleteSessions}
					title={`Also delete the ${chats.length} selected ${chats.length === 1 ? "lesson" : "lessons"}`}
					description="Left unchecked, your lessons stay in their notebooks and can be added back to your Sky anytime. Checking this permanently deletes those conversations."
				/>
			)}
			{failure && (
				<DialogInlineError
					message={failure}
					onRetry={onRun}
					busy={busy}
					testId="source-delete-failure"
					retryTestId="source-delete-retry"
				/>
			)}
		</ClassroomDialogCard>
	);
	return renderFrame ? renderFrame(frame) : frame;
}

export function DeleteSourceDialog({ open, sources, folders, onDelete, onClose }: {
	open: boolean; sources: SourceEntry[]; folders: SourceFolder[]; onDelete: (deleteSessions: boolean) => Promise<void>; onClose: () => void;
}) {
	const [deleteSessions, setDeleteSessions] = useState(false), [busy, setBusy] = useState(false), [failure, setFailure] = useState("");
	useEffect(() => { if (!open) { setDeleteSessions(false); setBusy(false); setFailure(""); } }, [open]);

	if (!open) return null;
	const run = async () => {
		if (busy) return;
		setBusy(true); setFailure("");
		try { await onDelete(deleteSessions); onClose(); }
		catch (error) { setFailure(error instanceof Error ? error.message : String(error)); }
		finally { setBusy(false); }
	};
	return <DeleteSourceBody sources={sources} folders={folders} deleteSessions={deleteSessions} onDeleteSessions={setDeleteSessions}
		busy={busy} failure={failure} onClose={onClose} onRun={() => { void run(); }}
		renderFrame={(frame) => <HostDialog open frame={frame} onClose={() => {
			if (busy) return "blocked";
			onClose(); return "closed";
		}}>{frame.props.children}</HostDialog>} />;
}
