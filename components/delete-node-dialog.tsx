"use client";

import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { HostDialog } from "@/components/host-dialog";
import {
	ClassroomDialogCard,
	DialogCancelButton,
	DialogConfirmButton,
	DialogInlineError,
} from "@/components/classroom-dialog-card";
import { ClassroomText } from "@/components/classroom-text";
import { VOICE } from "@/components/teacher-voice";

/** The 409 extraction_running line (classroom register). Exported pure for pins. */
export const EXTRACTION_RETRY_LINE = VOICE.deleteIdea.extractionRetry;

/**
 * Node deletion (node interlude, Platform's 50bfcba engine) — the
 * confirm surface, portaled z-50 like the session-delete dialog whose
 * tone it follows. FULL DEATH by owner ruling: the node, every edge
 * touching it, every event naming it, its position.
 *
 * MINIMAL BY OWNER RULING (2026-09-30): NO pre-flight impact read —
 * what full death takes is obvious (the edges die with the node), the
 * fetch flickered the dialog open-closed, and richer facts would only
 * grow more confusing as deletion semantics evolve (rewiring talk is
 * on the table). The screen is: title, names, one permanence line,
 * Cancel / Delete. The 409 extraction_running still gets the dock
 * phrasing with a Try-again — the run is never aborted server-side,
 * it clears on its own; other failures state themselves plainly.
 *
 * WORDING: "node"/"nodes" — THE UI word for graph objects (owner
 * ruling, same day, standardized everywhere in the UI).
 */
/** The dialog's pure body — exported for SSR pins (the settings-dialog
 *  body pattern). The wrapper owns state + effects + the portal. */
export function DeleteNodeBody({
	nodes,
	folders = [],
	busy,
	failure,
	onClose,
	onRun,
	renderFrame,
}: {
	/** One node (the canvas context menu) or many (the chain table's
	 *  selection). One names it alone; many pluralize the title and
	 *  list the names. */
	nodes: { id: string; name: string }[];
	folders?: { id: string; name: string }[];
	busy: boolean;
	failure: { code: string; error: string } | null;
	onClose: () => void;
	onRun: () => void;
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode;
}) {
	const title =
		folders.length > 0
			? nodes.length > 0
				? VOICE.deleteIdea.mixedTitle
				: VOICE.deleteIdea.foldersOnlyTitle
			: nodes.length === 1
				? VOICE.deleteIdea.singleTitle
				: VOICE.deleteIdea.multiTitle(nodes.length);
	const confirmLabel =
		nodes.length === 0 && folders.length > 0
			? VOICE.deleteIdea.confirmFolders
			: nodes.length === 1
				? VOICE.deleteIdea.confirmSingle
				: VOICE.deleteIdea.confirmMulti;

	const frame = (
		<ClassroomDialogCard
			title={title}
			titleTone="destructive"
			dialogTestId="delete-node-dialog"
			footer={
				<>
					<DialogCancelButton testId="node-delete-cancel" onClick={onClose} disabled={busy} />
					<DialogConfirmButton
						testId="node-delete-confirm"
						label={busy ? VOICE.deleteIdea.removing : confirmLabel}
						tone="destructive"
						onClick={onRun}
						disabled={busy}
					/>
				</>
			}
		>
			{nodes.length > 0 && (
				<div>
					{nodes.length === 1 ? (
						<span data-testid="node-name-code" className="block break-words font-ui text-sm font-medium text-[var(--chalk)]">
							<ClassroomText variant="inline">{nodes[0]?.name ?? ""}</ClassroomText>
						</span>
					) : (
						<span data-testid="node-names-code" className="block break-words font-ui text-sm font-medium text-[var(--chalk)]">
							{nodes.slice(0, 8).map((n, idx) => (
								<span key={n.id}>
									{idx > 0 ? ", " : ""}
									<ClassroomText variant="inline">{n.name}</ClassroomText>
								</span>
							))}
							{nodes.length > 8 ? `, and ${nodes.length - 8} more` : ""}
						</span>
					)}
				</div>
			)}
			{folders.length > 0 && (
				<p className="mt-2 font-ui text-sm text-[var(--chalk)]" data-testid="folder-removal-names">
					Empty notebooks: {folders.map((f) => f.name).join(", ")}
				</p>
			)}
			{nodes.length > 0 && (
				<p className="mt-2" data-testid="node-permanence-line">
					{nodes.length === 1
						? VOICE.deleteIdea.singleBody
						: VOICE.deleteIdea.multiBody(nodes.length)}
				</p>
			)}
			<p className="mt-2 font-ui text-xs leading-relaxed text-[var(--dust-faint)]" data-testid="folder-removal-explanation">
				{folders.length > 0 ? VOICE.deleteIdea.onlyEmptyFoldersNote : ""}
				{VOICE.deleteIdea.keepSourcesNote}
			</p>
			{failure && (
				<DialogInlineError
					message={failure.code === "extraction_running" ? EXTRACTION_RETRY_LINE : failure.error}
					onRetry={onRun}
					busy={busy}
					testId="node-delete-failure"
					retryTestId="node-delete-retry"
				/>
			)}
		</ClassroomDialogCard>
	);
	return renderFrame ? renderFrame(frame) : frame;
}

export function DeleteNodeDialog({
	nodes,
	folders = [],
	onRemoveFolder,
	onFoldersDeleted,
	onClose,
	onDeleted,
}: {
	/** The nodes up for deletion; null/empty = closed. One (the canvas
	 *  context menu) or many (the chain table's selection). Names from
	 *  the client's snapshot — what the user sees is what the dialog
	 *  names. */
	nodes: { id: string; name: string }[] | null;
	folders?: { id: string; name: string }[];
	onRemoveFolder?: (id: string) => Promise<void>;
	onFoldersDeleted?: (ids: string[]) => void;
	onClose: () => void;
	/** Success path — the callers announce lh:graph-revision so the
	 *  snapshot refetches. The deleted ids ride along so
	 *  selection-side callers can prune. */
	onDeleted: (nodeIds: string[], graphRevision: number) => void;
}) {
	const [busy, setBusy] = useState(false);
	const hasItems = Boolean(nodes?.length || folders.length);
	const [failure, setFailure] = useState<{ code: string; error: string } | null>(null);

	// Fresh state per dialog: closing resets.
	useEffect(() => {
		if (!hasItems) {
			setBusy(false);
			setFailure(null);
		}
	}, [hasItems]);

	// Sequential full deaths — never parallel (the store's revision
	// counter and the sweep must observe them in order). A failure STOPS
	// the run: what died, died; the failure line names why the rest
	// still stands (extraction_running especially must not be plowed
	// through). onDeleted fires with everything that actually died.
	const run = async () => {
		if (!hasItems || busy) return;
		setBusy(true);
		setFailure(null);
		const dead: string[] = [];
		const removedFolders: string[] = [];
		let revision = 0;
		try {
			for (const n of nodes ?? []) {
				const res = await fetch(`/api/graph/nodes/${encodeURIComponent(n.id)}`, { method: "DELETE" });
				const body = (await res.json()) as {
					error?: string;
					code?: string;
					graphRevision?: number;
				};
				if (!res.ok) {
					setFailure({ code: body.code ?? "error", error: body.error ?? `Delete failed (${res.status})` });
					setBusy(false);
					if (dead.length > 0) onDeleted(dead, revision);
					return;
				}
				dead.push(n.id);
				revision = body.graphRevision ?? revision;
			}
			for (const folder of folders) {
				if (!onRemoveFolder) throw new Error("Folder removal is unavailable.");
				await onRemoveFolder(folder.id);
				removedFolders.push(folder.id);
			}
			if (removedFolders.length > 0) onFoldersDeleted?.(removedFolders);
			onDeleted(dead, revision);
		} catch (error) {
			setFailure({ code: "network", error: folders.length > 0 && error instanceof Error ? error.message : "Delete failed — network error. Try again." });
			if (removedFolders.length > 0) onFoldersDeleted?.(removedFolders);
			setBusy(false);
			if (dead.length > 0) onDeleted(dead, revision);
		}
	};

	if (!hasItems) return null;

	return <DeleteNodeBody
				nodes={nodes ?? []}
				folders={folders}
				busy={busy}
				failure={failure}
				onClose={onClose}
				onRun={() => void run()}
				renderFrame={(frame) => <HostDialog open frame={frame} onClose={() => {
					if (busy) return "blocked";
					onClose(); return "closed";
				}}>{frame.props.children}</HostDialog>}
			/>;
}
