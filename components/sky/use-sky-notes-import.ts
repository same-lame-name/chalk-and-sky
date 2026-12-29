"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { groupPipelineRuns, type GroupedPipelineRun, type PipelineRunRow, type SourceFolder } from "@/src/core";
import { postNotesImport, type NotesImportResult } from "@/components/notes-import";
import { notesPath, partitionNotesSelection } from "@/components/notes-import-queue";

export interface StagedNotesFile {
	key: string;
	file: File;
	path: string;
	size: number;
}

export interface QueuedImportFile {
	key: string;
	file: File;
	path: string;
	forceReextract?: boolean;
}

export interface PendingDuplicateImport {
	key: string;
	file: File;
	path: string;
	folderId: string | null;
	existingSourceId?: string;
	existingFilePath?: string;
}

export interface SkyImportDelta {
	id: number;
	totalFiles: number;
	completedFiles: number;
	stoppedFiles: number;
	failedFiles: number;
	duplicateFiles?: number;
	reportedNodes: number;
	reportedChains: number;
	addedNodeIds: string[];
	fileNames: string[];
	notices: string[];
	errors: string[];
}

interface PendingBatch {
	id: number;
	beforeNodeIds: Set<string>;
	totalFiles: number;
	completedFiles: number;
	stoppedFiles: number;
	failedFiles: number;
	duplicateFiles: number;
	reportedNodes: number;
	reportedChains: number;
	fileNames: string[];
	notices: string[];
	errors: string[];
}

function fileKey(file: File): string {
	return `${notesPath(file)}::${file.size}::${file.lastModified}`;
}

export function formatImportFileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function useSkyNotesImport({
	currentNodeIds,
	pipelineRuns,
	onStart,
	onBatchSettled,
	onDeltaHighlight,
}: {
	currentNodeIds: readonly string[];
	pipelineRuns: readonly PipelineRunRow[];
	onStart?: () => void;
	onBatchSettled?: () => void;
	onDeltaHighlight?: (addedNodeIds: string[]) => void;
}) {
	const [stagingOpen, setStagingOpen] = useState(false);
	const [stagedFiles, setStagedFiles] = useState<StagedNotesFile[]>([]);
	const [stagingNotices, setStagingNotices] = useState<string[]>([]);
	const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
	const [availableFolders, setAvailableFolders] = useState<SourceFolder[]>([]);
	const [queuedFiles, setQueuedFiles] = useState<QueuedImportFile[]>([]);
	const [pendingDuplicates, setPendingDuplicates] = useState<PendingDuplicateImport[]>([]);
	const [stoppingChatIds, setStoppingChatIds] = useState<Set<string>>(() => new Set());
	const [delta, setDelta] = useState<SkyImportDelta | null>(null);

	const queuedRef = useRef<QueuedImportFile[]>([]);
	const pendingDuplicatesRef = useRef<PendingDuplicateImport[]>([]);
	pendingDuplicatesRef.current = pendingDuplicates;
	const activeRequestsRef = useRef(0);
	const batchRef = useRef<PendingBatch | null>(null);
	const batchSeqRef = useRef(0);
	const probeSeqRef = useRef(0);
	const currentNodeIdsRef = useRef(currentNodeIds);
	currentNodeIdsRef.current = currentNodeIds;

	const groupedRuns: GroupedPipelineRun[] = useMemo(() => groupPipelineRuns(pipelineRuns), [pipelineRuns]);

	// Fetch Notebooks whenever Staging Sheet opens so the learner can file notes cleanly.
	useEffect(() => {
		if (!stagingOpen) return;
		const controller = new AbortController();
		fetch("/api/graph/sources", { cache: "no-store", signal: controller.signal })
			.then((res) => (res.ok ? (res.json() as Promise<{ organization?: { folders?: SourceFolder[] } }>) : null))
			.then((data) => {
				if (controller.signal.aborted || !data?.organization?.folders) return;
				setAvailableFolders(data.organization.folders);
			})
			.catch(() => {});
		return () => controller.abort();
	}, [stagingOpen]);

	// Track newly arrived proposition IDs as snapshots refresh after a batch settles.
	const lastHighlightedDeltaId = useRef<number>(0);
	useEffect(() => {
		if (!delta) return;
		const before = beforeIdsByDeltaRef.current.get(delta.id);
		if (!before) return;
		const nextAdded = currentNodeIds.filter((id) => !before.has(id));
		if (nextAdded.length !== delta.addedNodeIds.length || nextAdded.some((id, idx) => id !== delta.addedNodeIds[idx])) {
			setDelta((cur) => (cur && cur.id === delta.id ? { ...cur, addedNodeIds: nextAdded } : cur));
		}
		if (nextAdded.length > 0 && lastHighlightedDeltaId.current !== delta.id) {
			lastHighlightedDeltaId.current = delta.id;
			onDeltaHighlight?.(nextAdded);
		}
	}, [currentNodeIds, delta, onDeltaHighlight]);

	const beforeIdsByDeltaRef = useRef<Map<number, Set<string>>>(new Map());

	const finalizeBatchIfIdle = useCallback(() => {
		if (activeRequestsRef.current > 0 || queuedRef.current.length > 0) return;
		const batch = batchRef.current;
		if (!batch) return;
		batchRef.current = null;
		// Pure-duplicate batches surface ONLY the duplicate consent banner, never
		// a redundant "Already in your Sky" delta summary card alongside it.
		if (
			batch.completedFiles === 0 &&
			batch.failedFiles === 0 &&
			batch.stoppedFiles === 0 &&
			batch.duplicateFiles > 0
		) {
			onBatchSettled?.();
			return;
		}
		const addedNodeIds = currentNodeIdsRef.current.filter((id) => !batch.beforeNodeIds.has(id));
		beforeIdsByDeltaRef.current.set(batch.id, batch.beforeNodeIds);
		if (beforeIdsByDeltaRef.current.size > 4) {
			const oldest = beforeIdsByDeltaRef.current.keys().next().value;
			if (oldest !== undefined) beforeIdsByDeltaRef.current.delete(oldest);
		}
		const finished: SkyImportDelta = {
			id: batch.id,
			totalFiles: batch.totalFiles,
			completedFiles: batch.completedFiles,
			stoppedFiles: batch.stoppedFiles,
			failedFiles: batch.failedFiles,
			duplicateFiles: batch.duplicateFiles,
			reportedNodes: batch.reportedNodes,
			reportedChains: batch.reportedChains,
			addedNodeIds,
			fileNames: batch.fileNames,
			notices: batch.notices,
			errors: batch.errors,
		};
		setDelta(finished);
		if (addedNodeIds.length > 0) {
			lastHighlightedDeltaId.current = batch.id;
			onDeltaHighlight?.(addedNodeIds);
		}
		onBatchSettled?.();
	}, [onBatchSettled, onDeltaHighlight]);

	const pumpQueue = useCallback(
		(folderId: string | null) => {
			while (activeRequestsRef.current < 3 && queuedRef.current.length > 0) {
				const next = queuedRef.current.shift()!;
				setQueuedFiles([...queuedRef.current]);
				activeRequestsRef.current += 1;
				const currentProbeSeq = probeSeqRef.current;
				void (async () => {
					try {
						const [result]: NotesImportResult[] = await postNotesImport([next.file], {
							folderId,
							forceReextract: next.forceReextract,
						});
						const batch = batchRef.current;
						if (batch) {
							if (!result) {
								batch.failedFiles += 1;
								batch.errors.push(`${next.path}: Invalid import response. Check the graph before retrying.`);
							} else if (result.outcome === "duplicate") {
								batch.duplicateFiles += 1;
								if (probeSeqRef.current === currentProbeSeq) {
									setPendingDuplicates((prev) => [
										...prev.filter((d) => d.key !== next.key),
										{
											key: next.key,
											file: next.file,
											path: next.path,
											folderId,
											existingSourceId: result.existingSourceId,
											existingFilePath: result.existingFilePath,
										},
									]);
								}
							} else if (result.outcome === "aborted") {
								batch.stoppedFiles += 1;
								if (result.stats) {
									batch.reportedNodes += result.stats.nodes;
									batch.reportedChains += result.stats.chains ?? 0;
								}
							} else if (!result.ok) {
								batch.failedFiles += 1;
								const details = [result.provider, result.missing?.join(", "), result.slots?.join(", ")].filter(Boolean);
								batch.errors.push(
									`${result.filePath}: ${result.error}${result.code ? `\n${[result.code, ...details].join(" — ")}` : ""}`,
								);
								if (result.stats) {
									batch.reportedNodes += result.stats.nodes;
									batch.reportedChains += result.stats.chains ?? 0;
								}
							} else {
								batch.completedFiles += 1;
								batch.reportedNodes += result.stats?.nodes ?? 0;
								batch.reportedChains += result.stats?.chains ?? 0;
								if (result.notice) batch.notices.push(`${result.filePath}: ${result.notice}`);
							}
						}
					} catch (error) {
						const batch = batchRef.current;
						if (batch) {
							batch.failedFiles += 1;
							batch.errors.push(`${next.path}: ${error instanceof Error ? error.message : String(error)}`);
						}
					} finally {
						activeRequestsRef.current -= 1;
						pumpQueue(folderId);
						finalizeBatchIfIdle();
					}
				})();
			}
		},
		[finalizeBatchIfIdle],
	);

	const openStaging = useCallback(() => {
		setStagingOpen(true);
	}, []);

	const closeStaging = useCallback(() => {
		setStagingOpen(false);
		setStagedFiles([]);
		setStagingNotices([]);
	}, []);

	const resetImportState = useCallback(() => {
		probeSeqRef.current += 1;
		queuedRef.current = [];
		batchRef.current = null;
		setStagingOpen(false);
		setStagedFiles([]);
		setStagingNotices([]);
		setQueuedFiles([]);
		setPendingDuplicates([]);
		setDelta(null);
	}, []);

	const stageFiles = useCallback((files: FileList | readonly File[] | null) => {
		if (!files || files.length === 0) return;
		const list = Array.isArray(files) ? files : Array.from(files);
		const { accepted, skipped } = partitionNotesSelection(list, 0);
		setStagedFiles((prev) => {
			const seen = new Set(prev.map((item) => item.key));
			const next = [...prev];
			for (const entry of accepted) {
				const key = fileKey(entry.file);
				if (seen.has(key)) continue;
				seen.add(key);
				next.push({ key, file: entry.file, path: entry.path, size: entry.file.size });
			}
			return next;
		});
		if (skipped.length > 0) {
			setStagingNotices((prev) => [...new Set([...prev, ...skipped.map((s) => s.message)])]);
		}
		setStagingOpen(true);
	}, []);

	const removeStagedFile = useCallback((key: string) => {
		setStagedFiles((prev) => prev.filter((item) => item.key !== key));
	}, []);

	const confirmImport = useCallback(() => {
		if (stagedFiles.length === 0) return;
		const filesToSend = stagedFiles;
		const carriedNotices = stagingNotices;
		const targetFolderId = selectedFolderId;
		setStagingOpen(false);
		setStagedFiles([]);
		setStagingNotices([]);
		setDelta(null);

		if (!batchRef.current) {
			batchRef.current = {
				id: ++batchSeqRef.current,
				beforeNodeIds: new Set(currentNodeIdsRef.current),
				totalFiles: filesToSend.length,
				completedFiles: 0,
				stoppedFiles: 0,
				failedFiles: 0,
				duplicateFiles: 0,
				reportedNodes: 0,
				reportedChains: 0,
				fileNames: filesToSend.map((f) => f.path),
				notices: [...carriedNotices],
				errors: [],
			};
		} else {
			batchRef.current.totalFiles += filesToSend.length;
			batchRef.current.fileNames.push(...filesToSend.map((f) => f.path));
			batchRef.current.notices.push(...carriedNotices);
		}

		for (const item of filesToSend) {
			queuedRef.current.push({ key: `${item.key}-${Date.now()}`, file: item.file, path: item.path });
		}
		setQueuedFiles([...queuedRef.current]);
		onStart?.();
		pumpQueue(targetFolderId);
	}, [stagedFiles, stagingNotices, selectedFolderId, onStart, pumpQueue]);

	const cancelQueuedFile = useCallback(
		(key: string) => {
			const idx = queuedRef.current.findIndex((q) => q.key === key);
			if (idx === -1) return;
			queuedRef.current.splice(idx, 1);
			setQueuedFiles([...queuedRef.current]);
			if (batchRef.current) batchRef.current.stoppedFiles += 1;
			finalizeBatchIfIdle();
		},
		[finalizeBatchIfIdle],
	);

	const stopRun = useCallback(async (chatId: string) => {
		setStoppingChatIds((prev) => {
			const next = new Set(prev);
			next.add(chatId);
			return next;
		});
		try {
			await fetch("/api/activity/abort", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "extraction", id: chatId }),
			});
		} catch {
			// Best-effort abort; status stream clarifies remaining state.
		} finally {
			setStoppingChatIds((prev) => {
				if (!prev.has(chatId)) return prev;
				const next = new Set(prev);
				next.delete(chatId);
				return next;
			});
		}
	}, []);

	const createNotebook = useCallback(async (name: string): Promise<string | void> => {
		const res = await fetch("/api/graph/sources", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ action: "create-folder", name, parentId: null }),
		});
		const body = (await res.json()) as {
			organization?: { folders?: SourceFolder[] };
			createdFolderId?: string;
			error?: string;
		};
		if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not create notebook.");
		if (body.organization?.folders) setAvailableFolders(body.organization.folders);
		if (body.createdFolderId) setSelectedFolderId(body.createdFolderId);
		return body.createdFolderId;
	}, []);

	const dismissDelta = useCallback(() => {
		setDelta(null);
	}, []);

	const skipDuplicate = useCallback((key: string) => {
		setPendingDuplicates((prev) => prev.filter((item) => item.key !== key));
	}, []);

	const reextractDuplicate = useCallback(
		(key: string) => {
			const target = pendingDuplicatesRef.current.find((item) => item.key === key);
			if (!target) return;
			// Keep React state updater strictly pure (StrictMode double-invokes updaters!).
			pendingDuplicatesRef.current = pendingDuplicatesRef.current.filter((item) => item.key !== key);
			setPendingDuplicates((prev) => prev.filter((item) => item.key !== key));
			setDelta(null);
			if (!batchRef.current) {
				batchRef.current = {
					id: ++batchSeqRef.current,
					beforeNodeIds: new Set(currentNodeIdsRef.current),
					totalFiles: 1,
					completedFiles: 0,
					stoppedFiles: 0,
					failedFiles: 0,
					duplicateFiles: 0,
					reportedNodes: 0,
					reportedChains: 0,
					fileNames: [target.path],
					notices: [],
					errors: [],
				};
			} else {
				batchRef.current.totalFiles += 1;
				batchRef.current.fileNames.push(target.path);
			}
			queuedRef.current.push({
				key: `${target.key}-reextract-${Date.now()}`,
				file: target.file,
				path: target.path,
				forceReextract: true,
			});
			setQueuedFiles([...queuedRef.current]);
			onStart?.();
			pumpQueue(target.folderId);
		},
		[onStart, pumpQueue],
	);

	const hasRunningWork = groupedRuns.length > 0 || queuedFiles.length > 0;

	return {
		stagingOpen,
		stagedFiles,
		stagingNotices,
		selectedFolderId,
		setSelectedFolderId,
		availableFolders,
		queuedFiles,
		pendingDuplicates,
		groupedRuns,
		stoppingChatIds,
		delta,
		hasRunningWork,
		openStaging,
		closeStaging,
		resetImportState,
		stageFiles,
		removeStagedFile,
		confirmImport,
		cancelQueuedFile,
		reextractDuplicate,
		skipDuplicate,
		stopRun,
		createNotebook,
		dismissDelta,
	};
}
