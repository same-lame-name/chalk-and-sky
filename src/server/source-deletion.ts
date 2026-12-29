import { emit } from "../core/events.ts";
import { getGraph } from "../core/graph.ts";
import { deleteSourcesTraces, type ChatDeleteMode } from "../core/graph-deletion.ts";
import { folderIsEmpty, type SourceDirectory } from "../core/source-organization.ts";
import { folderDeletionScope, type FolderDeletionScope } from "../core/session-folders.ts";
import { extractionStatuses } from "../agent/subagents/extraction.ts";
import { sweepOrphanBlobs } from "../store/sqlite/blobs.ts";
import { withDb, withTransaction } from "../store/sqlite/db.ts";
import { pruneUnreferencedCorpusSourcesTx } from "../store/curriculum-sources-helpers.ts";
import { invalidateVectorScanCache } from "../store/vectors.ts";
import { stores } from "./stores.ts";
import { sourceDirectory } from "./source-organization.ts";
import { deleteIdleChatRecord, runningWorkBlocker, settleChatsForDeletion } from "./chats.ts";
import { graphRevision, syncSkyVectorsAfterDeletion } from "./graph.ts";

export class SourceDeletionError extends Error {
	constructor(message: string, public status = 400, public code = "invalid_source_deletion") { super(message); }
}
export interface SourceDeletionRequest { sourceIds: string[]; folderIds: string[]; deleteSessions: boolean }
export function parseSourceDeletion(raw: unknown): SourceDeletionRequest {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SourceDeletionError("Invalid source deletion request.");
	const r = raw as Record<string, unknown>;
	const ids = (value: unknown) => {
		if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && id.length > 0)) throw new SourceDeletionError("Source and folder IDs must be arrays of non-empty strings.");
		return [...new Set(value)] as string[];
	};
	if (typeof r.deleteSessions !== "boolean") throw new SourceDeletionError("Session deletion must be explicitly selected or declined.");
	const result = { sourceIds: ids(r.sourceIds), folderIds: ids(r.folderIds), deleteSessions: r.deleteSessions };
	if (!result.sourceIds.length && !result.folderIds.length) throw new SourceDeletionError("Select at least one source or folder.");
	return result;
}

/** A single synchronous deletion stretch, after the same global extraction
 * refusal as the old chains-view deletion. No imports or turns are cancelled.
 * Missing entries are harmless on retry after a partially completed I/O failure. */
export function deleteSources(raw: unknown): SourceDirectory & { graphRevision: number } {
	const request = parseSourceDeletion(raw);
	const directory = sourceDirectory.read(); // validate organization before any destructive write
	const targets = directory.sources.filter((s) => request.sourceIds.includes(s.id));
	if (targets.length && extractionStatuses().length) throw new SourceDeletionError("An extraction is running — try again when the activity dock drains.", 409, "extraction_running");
	if (request.deleteSessions) for (const entry of targets) if (entry.kind === "chat") {
		const blocker = runningWorkBlocker(entry.id);
		if (blocker) throw new SourceDeletionError(blocker.error, blocker.status, blocker.code);
	}
	// 1) Atomic graph ledger + notes-source purge in one SQLite transaction.
	//    Kept chats lose coverage/checkpoints too, so their unchanged messages can be re-extracted.
	const deadNodeIds = new Set<string>();
	const modifiedNodeIds = new Set<string>();
	const removed = new Set(request.sourceIds.filter((id) => !directory.sources.some((s) => s.id === id)));
	const state = structuredClone(directory.organization);
	let graphTouched = false;
	let prunedCorpusSources = 0;
	const noteIds = targets.filter((s) => s.kind === "notes").map((s) => s.id);
	withDb((db, dataDir) => {
		withTransaction(db, () => {
			const traceStats = deleteSourcesTraces(stores.graphStore, new Set(targets.map((s) => s.id)), "delete-nodes", {
				deadNodeIds,
				modifiedNodeIds,
			});
			graphTouched =
				traceStats.nodesRemoved > 0 ||
				traceStats.chainsRemoved > 0 ||
				deadNodeIds.size > 0 ||
				modifiedNodeIds.size > 0;
			stores.graphStore.deleteSources(new Set(noteIds));
			if (noteIds.length > 0) {
				const placeholders = noteIds.map(() => "?").join(", ");
				db.prepare(`UPDATE corpus_sources SET notes_source_id = NULL WHERE notes_source_id IN (${placeholders})`).run(
					...noteIds,
				);
				prunedCorpusSources = pruneUnreferencedCorpusSourcesTx(db);
			}
		});
		if (prunedCorpusSources > 0) {
			invalidateVectorScanCache(dataDir, "corpus_chunk");
			try {
				sweepOrphanBlobs(db, dataDir, { graceMs: 60_000 });
			} catch {
				/* Best-effort orphan blob sweep must never fail deletion. */
			}
		}
	});
	syncSkyVectorsAfterDeletion({ deadNodeIds, modifiedNodeIds });
	if (deadNodeIds.size > 0) {
		const touchedCurricula = stores.curriculumStore.removeSkyNodesFromAllUnits?.(deadNodeIds) ?? [];
		for (const curriculumId of touchedCurricula) emit("curriculum-changed", { curriculumId });
	}
	if (graphTouched || targets.some((t) => t.kind === "notes")) {
		emit("graph-changed", { reason: "source-delete" });
	}
	// 2) Session records + organization update (honest partial-failure retry semantics).
	for (const entry of targets) {
		if (entry.kind === "chat" && request.deleteSessions) {
			const outcome = deleteIdleChatRecord(entry.id);
			if (!outcome.ok) throw new SourceDeletionError(outcome.error, outcome.status, outcome.code);
			removed.add(entry.id);
		} else if (entry.kind !== "chat") {
			removed.add(entry.id);
		}
	}
	state.placements = Object.fromEntries(Object.entries(state.placements).filter(([id]) => !removed.has(id)));
	const remainingSources = new Set(directory.sources.filter((s) => !removed.has(s.id)).map((s) => s.id));
	// Bottom-up fixed point: remove selected empty descendants, then their
	// emptied ancestors. Kept conversations and unselected entries block removal.
	let changed = true;
	while (changed) {
		changed = false;
		for (const id of request.folderIds) {
			if (state.folders.some((f) => f.id === id) && folderIsEmpty(state, id, remainingSources)) {
				state.folders = state.folders.filter((f) => f.id !== id);
				state.placements = Object.fromEntries(Object.entries(state.placements).filter(([, p]) => p.folderId !== id));
				changed = true;
			}
		}
	}
	if (JSON.stringify(state) !== JSON.stringify(directory.organization)) stores.sourceOrganizationStore.write(state);
	const updatedSources = directory.sources.filter((s) => !removed.has(s.id));
	return { sources: updatedSources, organization: state, graphRevision: graphRevision() };
}

function parseFolderDeletionScope(raw: unknown): FolderDeletionScope {
	const invalid = () => new SourceDeletionError("A notebook deletion must include the reviewed scope.", 400, "bad_folder_scope");
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
	const r = raw as Record<string, unknown>;
	const ids = (value: unknown): string[] => {
		if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && id.length > 0)) throw invalid();
		return [...value].sort();
	};
	if (r.parentId !== null && (typeof r.parentId !== "string" || !r.parentId)) throw invalid();
	return { parentId: r.parentId, folderIds: ids(r.folderIds), chatIds: ids(r.chatIds), noteIds: ids(r.noteIds) };
}

function requireFolderDeletionScope(directory: SourceDirectory, folderId: string, expected: FolderDeletionScope) {
	const actual = folderDeletionScope(directory, folderId);
	if (!actual) throw new SourceDeletionError("This notebook no longer exists.", 404, "not_found");
	const equalIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
	if (
		actual.parentId !== expected.parentId ||
		!equalIds(actual.folderIds, expected.folderIds) ||
		!equalIds(actual.chatIds, expected.chatIds) ||
		!equalIds(actual.noteIds, expected.noteIds)
	) {
		throw new SourceDeletionError(
			"This notebook changed. Nothing was deleted. Open Delete again to review its current contents.",
			409,
			"folder_scope_changed",
		);
	}
	return actual;
}

function blockedIn(title: string | null, code: string, error: string): SourceDeletionError {
	const name = `“${title ?? "Untitled"}”`;
	const message =
		code === "turn_in_flight"
			? `A turn is running in ${name} — try again when it finishes`
			: code === "jobs_running"
				? `Background jobs are still running in ${name} — try again when they finish`
				: code === "extraction_winding_down"
					? `The Sky update for ${name} is still winding down — try again in a moment`
					: error;
	return new SourceDeletionError(message, code === "extraction_winding_down" ? 503 : 409, code);
}

/**
 * Sidebar notebook deletion (upstream v0.8+ cherry-pick): removes the notebook,
 * every sub-notebook, and every session inside (teaching, practice, or plugin rooms);
 * imported notes and other non-session placements inside move up to the deleted
 * notebook's parent (top level for a top-level notebook), keeping their Sky
 * contributions intact.
 *
 * Choreography: reviewed-scope guard (409 on drift, nothing touched) -> gates +
 * extraction wind-down across all sessions -> re-verify scope synchronously ->
 * one atomic sync block (Sky ledger rewrite -> chat records -> organization).
 */
export async function deleteFolderWithSessions(
	folderId: string,
	mode: ChatDeleteMode,
	rawScope: unknown,
): Promise<SourceDirectory & { graphRevision: number; deletedChatIds: string[] }> {
	if (mode !== "preserve-graph" && mode !== "delete-nodes") {
		throw new SourceDeletionError('mode must be "preserve-graph" or "delete-nodes"', 400, "bad_mode");
	}
	const expected = parseFolderDeletionScope(rawScope);
	const initial = sourceDirectory.read();
	const before = requireFolderDeletionScope(initial, folderId, expected);
	const settled = await settleChatsForDeletion(before.chatIds);
	if (settled) {
		const title = initial.sources.find((c) => c.id === settled.chatId)?.label ?? null;
		throw blockedIn(title, settled.failure.code, settled.failure.error);
	}

	// THE SYNC BLOCK — no awaits below. Re-read so any change during wind-down
	// refuses cleanly before a single record is touched.
	const directory = sourceDirectory.read();
	const targets = requireFolderDeletionScope(directory, folderId, expected);
	const running = new Set(extractionStatuses().map((run) => run.chatId));
	const labels = new Map(directory.sources.map((source) => [source.id, source.label]));
	for (const id of targets.chatIds) {
		const title = labels.get(id) ?? null;
		const blocker = runningWorkBlocker(id);
		if (blocker) throw blockedIn(title, blocker.code, blocker.error);
		if (running.has(id)) throw blockedIn(title, "extraction_winding_down", "");
	}
	const chatIds = new Set(targets.chatIds);
	const deadNodeIds = new Set<string>();
	const modifiedNodeIds = new Set<string>();
	let graphTouched = false;
	const state = structuredClone(directory.organization);
	const folderIds = new Set(targets.folderIds);
	const parentId = targets.parentId;
	state.folders = state.folders.filter((f) => !folderIds.has(f.id));
	state.placements = Object.fromEntries(
		Object.entries(state.placements).flatMap(([id, placement]) => {
			if (chatIds.has(id)) return [];
			if (placement.folderId !== null && folderIds.has(placement.folderId)) {
				return [[id, { ...placement, folderId: parentId }]];
			}
			return [[id, placement]];
		}),
	);
	withDb((db, dataDir) => {
		withTransaction(db, () => {
			if (chatIds.size > 0) {
				const traceStats = deleteSourcesTraces(stores.graphStore, chatIds, mode, { deadNodeIds, modifiedNodeIds });
				graphTouched =
					traceStats.nodesRemoved > 0 ||
					traceStats.chainsRemoved > 0 ||
					deadNodeIds.size > 0 ||
					modifiedNodeIds.size > 0;
				for (const id of chatIds) {
					const outcome = deleteIdleChatRecord(id);
					if (!outcome.ok) throw new SourceDeletionError(outcome.error, outcome.status, outcome.code);
				}
			}
			stores.sourceOrganizationStore.write(state);
		});
		if (chatIds.size > 0) {
			try {
				sweepOrphanBlobs(db, dataDir);
			} catch {
				/* Best-effort post-commit blob sweep must never fail deletion. */
			}
		}
	});
	if (chatIds.size > 0) {
		syncSkyVectorsAfterDeletion({ deadNodeIds, modifiedNodeIds });
		if (deadNodeIds.size > 0) {
			const touchedCurricula = stores.curriculumStore.removeSkyNodesFromAllUnits?.(deadNodeIds) ?? [];
			for (const curriculumId of touchedCurricula) emit("curriculum-changed", { curriculumId });
		}
	}
	if (graphTouched) {
		emit("graph-changed", { reason: "folder-delete" });
	}
	const updatedSources = directory.sources.filter((s) => !chatIds.has(s.id));
	if (mode === "preserve-graph" && chatIds.size > 0) {
		// Preserved Sky nodes whose originating chat was deleted stay visible as
		// "missing" provenance groups (matching sourceDirectory.read() semantics).
		const retainedMissingIds = new Set<string>();
		for (const node of getGraph(stores.graphStore).nodes) {
			for (const p of node.provenance) {
				if (chatIds.has(p.chatId)) retainedMissingIds.add(p.chatId);
			}
		}
		for (const id of retainedMissingIds) {
			updatedSources.push({ id, kind: "missing", label: null, createdAt: null });
		}
	}
	return { sources: updatedSources, organization: state, graphRevision: graphRevision(), deletedChatIds: [...chatIds] };
}
